// @ts-check
// OpenAI's own API on `wireApi = auto` (GitHub issue #3): its current models refuse function tools beside
// `reasoning_effort` on Chat Completions, and `max_tokens` there, with a 400 that names /v1/responses — which the 404/405
// detour never read. Filament asks OpenAI's own API on Responses first; any other OpenAI-style server starts on Chat
// Completions as before, and a 400 there that names the Responses API sends that request to Responses, remembered for the
// model that asked. Pinned to Chat Completions, OpenAI's own API is asked its length as `max_completion_tokens`.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, fakeUpstream } from "./helpers/app.js";

/** OpenAI's own words for the refusal, as issue #3 quoted them. */
const NEEDS_RESPONSES =
  "Function tools with reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.";
/** @param {string} message */
const refuse = (message) => ({ status: 400, json: { error: { message, type: "invalid_request_error", param: null, code: null } } });
/** @param {any} b */
const carriesTools = (b) => Array.isArray(b?.tools) && b.tools.length > 0;
const TOOLS = [{ type: "function", function: { name: "Read", description: "read a file", parameters: { type: "object", properties: { path: { type: "string" } } } } }];

/** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
let up;
/** @type {Awaited<ReturnType<typeof startApp>>} */
let s;

before(async () => {
  up = await fakeUpstream((call) => {
    const b = call.body || {};
    // OpenAI's current model: tools on Chat Completions are refused, with words that name the Responses API.
    if (call.kind === "openai" && b.model === "gpt-6-luna" && carriesTools(b)) return refuse(NEEDS_RESPONSES);
    // A 400 about a field, which names no endpoint.
    if (call.kind === "openai" && b.model === "gpt-old-field") return refuse("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.");
    return undefined;
  });
  s = await startApp({
    configure: (cfg) => {
      cfg.upstreams = [
        // OpenAI's own API, by its type and its address: never asked here, only planned (discovery off, no network).
        { id: "oa", name: "oa", type: "openai", baseUrl: "https://api.openai.com", apiKey: "sk-test", discoverModels: false },
        { id: "oav1", name: "oav1", type: "openai", baseUrl: "https://API.openai.com/v1/", apiKey: "sk-test", discoverModels: false },
        // OpenAI's own API with Chat Completions chosen by hand: the person's word stands.
        { id: "oapin", name: "oapin", type: "openai", baseUrl: "https://api.openai.com", apiKey: "sk-test", discoverModels: false, wireApi: "chat-completions" },
        // The openai type at another address (a gateway, a proxy), and another type at OpenAI's: as before.
        { id: "gw", name: "gw", type: "openai", baseUrl: "https://gateway.example.com/v1", apiKey: "sk-test", discoverModels: false },
        { id: "oc", name: "oc", type: "openai-compatible", baseUrl: "https://api.openai.com/v1", apiKey: "sk-test", discoverModels: false },
        // The length field named by hand: on OpenAI's own API pinned to Chat Completions, and on a gateway.
        { id: "oapinmt", name: "oapinmt", type: "openai", baseUrl: "https://api.openai.com", apiKey: "sk-test", discoverModels: false, wireApi: "chat-completions", rules: { translate: { openaiMaxTokensField: "max_tokens" } } },
        { id: "gwmc", name: "gwmc", type: "openai", baseUrl: "https://gateway.example.com/v1", apiKey: "sk-test", discoverModels: false, rules: { translate: { openaiMaxTokensField: "max_completion_tokens" } } },
        // A server that forwards OpenAI's refusals, on auto; and one pinned to Chat Completions.
        { id: "compat", name: "compat", type: "openai-compatible", baseUrl: up.url, apiKey: "x" },
        { id: "pinned", name: "pinned", type: "openai-compatible", baseUrl: up.url, apiKey: "x", wireApi: "chat-completions" },
        // Another server asked on Responses by hand.
        { id: "rx", name: "rx", type: "openai-compatible", baseUrl: up.url, apiKey: "x", wireApi: "responses" },
      ];
      cfg.routes = ["oa", "oav1", "oapin", "gw", "oc", "oapinmt", "gwmc", "compat", "pinned", "rx"].map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}" }));
    },
  });
});
after(async () => {
  await s?.stop();
  await up?.close();
});

/** The dry-run of the native loop's request, in the Anthropic shape, tools and all; `more` over its body.
 *  @param {string} model @param {any} [more] */
const dryRun = async (model, more = {}) => {
  const r = await s.api("/api/dry-run", {
    method: "POST",
    body: {
      format: "anthropic",
      body: { model, max_tokens: 1000, tools: [{ name: "Read", description: "read a file", input_schema: { type: "object", properties: {} } }], messages: [{ role: "user", content: "hi" }], ...more },
    },
  });
  assert.equal(r.status, 200);
  const dry = /** @type {any} */ (await r.json());
  assert.equal(dry.ok, true, JSON.stringify(dry));
  return dry;
};
/** A chat request through the front door. @param {string} model @param {any} [extra] */
const ask = (model, extra = {}) => s.post("/v1/chat/completions", { model, messages: [{ role: "user", content: "hello" }], ...extra });
const lastRecord = () => /** @type {any} */ (s.app.usage.list(1)[0]);

// (fails before: yes — OpenAI's own API was planned on /v1/chat/completions with `max_tokens`, the two 400s of issue #3)
test("OpenAI's own API on wireApi = auto is asked on Responses, its length as max_output_tokens", async () => {
  // The address as the person wrote it, its case kept: the host matched OpenAI's all the same.
  for (const [id, url] of [["oa", "https://api.openai.com/v1/responses"], ["oav1", "https://API.openai.com/v1/responses"]]) {
    const dry = await dryRun(`${id}/gpt-6-luna`);
    assert.equal(dry.url, url, id);
    assert.equal(dry.wireApi, "responses", id);
    assert.equal(dry.body.max_output_tokens, 1000, id);
    assert.equal("max_tokens" in dry.body, false, id);
    assert.equal(dry.body.tools?.[0]?.name, "Read", `${id}: the tools in the Responses shape`);
    assert.ok(dry.changes.some((/** @type {string} */ c) => c.includes("wire API: sent to /v1/responses") && c.includes("wireApi = auto asks OpenAI's own API on Responses")), dry.changes.join(" | "));
  }
});

// (fails before: yes — the system prompt went as top-level `instructions`, which OpenAI's models from GPT-6.2 on append
// after the input, past every cache breakpoint, and bill uncached on every request: its prompt caching guide)
test("OpenAI's own API takes the system prompt as a developer message at the start of its input, never as instructions; another Responses server as before", async () => {
  // As the loop sends it (agent/system.js `systemSent`): its blocks carry their own separator.
  const system = [{ type: "text", text: "Standing guidance." }, { type: "text", text: "\n\nWhat memory holds." }];
  const own = await dryRun("oa/gpt-6-luna", { system });
  const other = await dryRun("rx/gpt-6-luna", { system });
  assert.equal(other.wireApi, "responses");
  assert.equal(other.body.instructions, "Standing guidance.\n\nWhat memory holds.");
  assert.ok(other.body.input.every((/** @type {any} */ i) => i.role !== "developer"), JSON.stringify(other.body.input));
  assert.equal("instructions" in own.body, false, JSON.stringify(own.body).slice(0, 300));
  assert.deepEqual(own.body.input[0], { role: "developer", content: [{ type: "input_text", text: other.body.instructions }] });
  assert.deepEqual(own.body.input.slice(1).map((/** @type {any} */ i) => i.role), ["user"]);
});

// (fails before: no — every one of them was planned on Chat Completions already; this pins that only OpenAI's own API,
// by its type and its address, moved)
test("any other OpenAI-style server, and OpenAI's own API pinned to Chat Completions, stay on Chat Completions", async () => {
  for (const [id, url] of [["oapin", "https://api.openai.com/v1/chat/completions"], ["gw", "https://gateway.example.com/v1/chat/completions"], ["oc", "https://api.openai.com/v1/chat/completions"]]) {
    const dry = await dryRun(`${id}/gpt-6-luna`);
    assert.equal(dry.url, url, id);
    assert.equal(dry.wireApi, "chat-completions", id);
  }
});

// (fails before: yes — the 400 reached the client: only a 404 or a 405 sent a request to Responses)
test("a 400 on Chat Completions that names /v1/responses sends the request there, and the model is remembered", async () => {
  up.reset();
  const r = await ask("compat/gpt-6-luna", { tools: TOOLS, reasoning_effort: "high" });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal((await r.json()).choices[0].message.content, "MODEL ANSWER");
  assert.deepEqual(up.received.map((c) => c.kind), ["openai", "responses"]);
  const sent = up.received[1].body;
  assert.equal(sent.tools?.[0]?.name, "Read", "the client's tools went with it");
  const changes = lastRecord().changes.join(" | ");
  assert.match(changes, /wire API: compat answered HTTP 400 on Chat Completions .*naming the Responses API for gpt-6-luna; the same request was sent to Responses/);
  assert.match(changes, /wire API: gpt-6-luna at compat takes the request on Responses — Responses served it/);
  // Remembered for that model: its next request goes straight to Responses.
  up.reset();
  const again = await ask("compat/gpt-6-luna", { tools: TOOLS });
  assert.equal(again.status, 200, await again.clone().text());
  await again.json();
  assert.deepEqual(up.received.map((c) => c.kind), ["responses"]);
  // (fails before: no — added for the mutant that remembered the server whole) another model there starts on Chat
  // Completions still: the 400 was the model's word, not the server's
  up.reset();
  const other = await ask("compat/another-model");
  assert.equal(other.status, 200, await other.clone().text());
  await other.json();
  assert.deepEqual(up.received.map((c) => c.kind), ["openai"]);
});

// (fails before: no — a 400 was always handed on in one call; this pins that the retry is narrow)
test("a 400 that names no Responses endpoint, or one at a server pinned to Chat Completions, reaches the client in one call", async () => {
  up.reset();
  const r = await ask("compat/gpt-old-field", { max_tokens: 10 });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /max_completion_tokens/);
  assert.deepEqual(up.received.map((c) => c.kind), ["openai"]);
  up.reset();
  const pinned = await ask("pinned/gpt-6-luna", { tools: TOOLS });
  assert.equal(pinned.status, 400);
  assert.match(await pinned.text(), /use \/v1\/responses/);
  assert.deepEqual(up.received.map((c) => c.kind), ["openai"]);
  assert.doesNotMatch(lastRecord().changes.join(" | "), /wire API:/);
});

// (fails before: yes — OpenAI's own API pinned to Chat Completions was asked `max_tokens`, which its current models
// refuse: issue #3's first 400)
test("OpenAI's own API pinned to Chat Completions is asked its length as max_completion_tokens", async () => {
  const dry = await dryRun("oapin/gpt-6-luna");
  assert.equal(dry.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(dry.body.max_completion_tokens, 1000);
  assert.equal("max_tokens" in dry.body, false);
});

// (fails before: no — every other server was asked `max_tokens`, and a field named by hand was always sent; this pins
// that only OpenAI's own API, by its type and its address, moved, and that the person's word still wins)
test("any other server is asked max_tokens, and a length field named by hand wins everywhere", async () => {
  for (const id of ["gw", "oc"]) {
    const dry = await dryRun(`${id}/gpt-6-luna`);
    assert.equal(dry.body.max_tokens, 1000, id);
    assert.equal("max_completion_tokens" in dry.body, false, id);
  }
  const named = await dryRun("oapinmt/gpt-6-luna");
  assert.equal(named.body.max_tokens, 1000, "max_tokens named on OpenAI's own API");
  assert.equal("max_completion_tokens" in named.body, false);
  const gateway = await dryRun("gwmc/gpt-6-luna");
  assert.equal(gateway.body.max_completion_tokens, 1000, "max_completion_tokens named on a gateway");
  assert.equal("max_tokens" in gateway.body, false);
});

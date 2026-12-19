// @ts-check
// A tool's optional fields stay optional on the Responses wire (the P0 handoff of 12-19, item 7). A function tool that
// says nothing of `strict` is non-strict on Chat Completions and on Anthropic's API, but on Responses OpenAI normalizes
// it to strict where it can, and the model must then fill every field: chat aiu7zreo's agent calls came with
// "check":[""] and an overlap enum, its tasks calls with from:0 and text:"", each refused, 28 of 28. A body Filament
// translates to Responses says what its source meant: `strict: false` unless the tool set it. A Responses client's own
// body passes through as it was sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chatToResponsesRequest } from "../src/core/wire/responses.js";
import { anthropicToOpenaiRequest } from "../src/core/wire/translate.js";
import { startApp, fakeUpstream, openaiReply } from "./helpers/app.js";

const PARAMS = { type: "object", properties: { path: { type: "string" }, from: { type: "integer" } } };

// (fails before: yes — the tool without strict crossed without it, and OpenAI normalized it)
test("a Chat function tool crosses to Responses non-strict unless it says otherwise; an Anthropic tool's own strict carries", () => {
  const r = chatToResponsesRequest({
    model: "m", messages: [{ role: "user", content: "hi" }],
    tools: [
      { type: "function", function: { name: "plain", parameters: PARAMS } },
      { type: "function", function: { name: "strict", parameters: PARAMS, strict: true } },
      { type: "function", function: { name: "loose", parameters: PARAMS, strict: false } },
    ],
  });
  assert.deepEqual(r.tools.map((/** @type {any} */ t) => [t.name, t.strict]), [["plain", false], ["strict", true], ["loose", false]]);
  const { body } = anthropicToOpenaiRequest({
    model: "m", max_tokens: 10, messages: [{ role: "user", content: "hi" }],
    tools: [{ name: "plain", input_schema: PARAMS }, { name: "strict", input_schema: PARAMS, strict: true }],
  });
  // On Chat Completions an absent strict already means non-strict: those bytes stay as they were.
  assert.deepEqual(body.tools.map((/** @type {any} */ t) => [t.function.name, t.function.strict]), [["plain", undefined], ["strict", true]]);
  assert.deepEqual(chatToResponsesRequest(body).tools.map((/** @type {any} */ t) => t.strict), [false, true]);
});

// (fails before: yes — the loop's tools reached a Responses server without strict)
for (const wireApi of ["responses", "chat-completions"]) test(`Filament's own loop on ${wireApi}: its tools ${wireApi === "responses" ? "say strict:false, each" : "as they were, no strict"}`, async () => {
  const model = "brain-model";
  const up = await fakeUpstream(async ({ kind }) => {
    if (kind === "responses") return { json: {
      id: "resp_fake", object: "response", status: "completed", model,
      output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "answer" }] }],
      usage: { input_tokens: 900, output_tokens: 1 },
    } };
    return openaiReply("answer", { model });
  });
  const shim = await startApp({
    memory: true,
    configure(cfg, { dataDir }) {
      cfg.upstreams = [{ id: "m", name: "m", type: "openai-compatible", baseUrl: up.url, apiKey: "s", enabled: true, wireApi, pricing: { [model]: { input: 1, output: 1, contextTokens: 300000 } } }];
      cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [dataDir], readerModel: "" };
    },
  });
  try {
    const { id } = await (await shim.post("/api/sessions", { cwd: shim.dataDir, model })).json();
    const r = await shim.post("/api/sessions/" + id + "/turns", { content: "Hello", stream: false });
    assert.equal(r.status, 200, await r.text());
    const sent = up.received.find((c) => c.kind === (wireApi === "responses" ? "responses" : "openai"));
    const tools = /** @type {any[]} */ (sent?.body?.tools || []);
    const names = tools.map((t) => t.name ?? t.function?.name);
    assert.ok(names.includes("tasks") && names.includes("agent"), names.join(", "));
    if (wireApi === "responses") assert.deepEqual(tools.filter((t) => t.type === "function" && t.strict !== false).map((t) => t.name), []);
    else assert.deepEqual(tools.filter((t) => "strict" in (t.function || {})).map((t) => t.function.name), []);
  } finally {
    await shim.stop();
    await up.close();
  }
});

// (fails before: yes, its Anthropic half — a client's strict was dropped; the passthrough half is a guard: the client's
// own body is not Filament's to reword)
test("a Responses client's own tools pass through to a Responses server as sent; an Anthropic client's strict reaches it", async () => {
  const up = await fakeUpstream(async ({ kind }) =>
    kind === "responses"
      ? { json: { id: "resp_1", object: "response", status: "completed", model: "m", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] }], usage: { input_tokens: 5, output_tokens: 1 } } }
      : undefined);
  const shim = await startApp({
    configure(cfg) {
      cfg.upstreams = [{ id: "r", name: "r", type: "openai-compatible", baseUrl: up.url, apiKey: "s", enabled: true, wireApi: "responses" }];
      cfg.routes = [{ match: "m", upstream: "r", upstreamModel: "m", enabled: true }];
    },
  });
  try {
    const a = await shim.post("/v1/responses", { model: "m", input: "hi", tools: [{ type: "function", name: "plain", parameters: PARAMS }] });
    assert.equal(a.status, 200, await a.text());
    assert.equal("strict" in up.received.at(-1)?.body.tools[0], false, "passed through as the client sent it");
    const b = await shim.post("/v1/messages", { model: "m", max_tokens: 10, messages: [{ role: "user", content: "hi" }], tools: [{ name: "plain", input_schema: PARAMS }, { name: "strict", input_schema: PARAMS, strict: true }] });
    assert.equal(b.status, 200, await b.text());
    assert.deepEqual(up.received.at(-1)?.body.tools.map((/** @type {any} */ t) => [t.name, t.strict]), [["plain", false], ["strict", true]]);
  } finally {
    await shim.stop();
    await up.close();
  }
});

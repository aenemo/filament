// @ts-check
// The calibration sample on the OpenAI Responses wire (the P0 handoff's `count`). A reply's count of its request is
// read against Filament's estimate of that request; on the Responses wire the estimator read the repacked body's tools
// alone, and each upstream that sends that shape learned the whole request over its tools (the owner's ×2.27 of
// 12-19). The estimator reads a Responses body as the Chat Completions body it stands for, and a body that names state
// its provider keeps is no sample.
import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateBodyTokens, estimateBodyParts } from "../src/core/tokens.js";
import { chatToResponsesRequest, responseObjectToSse } from "../src/core/wire/responses.js";
import { sampleable } from "../src/services/token-calib.js";
import { startApp, fakeUpstream } from "./helpers/app.js";
import { answer, seedCalibration } from "./helpers/response-rounds.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeDirs } from "./helpers/wait.js";

const TOOLS = ["read", "write", "search"].map((name) => ({
  type: "function",
  function: { name, description: `The ${name} tool: ${"what it does, said at length. ".repeat(20)}`, parameters: { type: "object", properties: { path: { type: "string", description: "Where." } }, required: ["path"] } },
}));
/** A data URL of an image some 200 KB long. */
const IMAGE = `data:image/png;base64,${"iVBORw0KGgo".repeat(18000)}`;

/** A conversation in Chat Completions' shape: instructions, words, calls and their results, an image. @param {{ image?: boolean }} [o] */
const chatBody = ({ image = false } = {}) => ({
  model: "m",
  messages: [
    { role: "system", content: `You are careful. ${"Follow the house rules, every one of them. ".repeat(60)}` },
    { role: "user", content: `Read the notes. ${"Here is why they matter. ".repeat(40)}` },
    { role: "assistant", content: "Reading them.", tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: JSON.stringify({ path: "notes.txt" }) } }, { id: "c2", type: "function", function: { name: "read", arguments: JSON.stringify({ path: "more.txt" }) } }] },
    { role: "tool", tool_call_id: "c1", content: `notes: ${"a line of the notes. ".repeat(200)}` },
    { role: "tool", tool_call_id: "c2", content: `more: ${"another line. ".repeat(100)}` },
    { role: "user", content: [{ type: "text", text: "And this picture?" }, ...(image ? [{ type: "image_url", image_url: { url: IMAGE } }] : [])] },
  ],
  tools: TOOLS,
  tool_choice: "auto",
});

/** @param {number} a @param {number} b */
const near = (a, b, within = 0.03) => Math.abs(a - b) / b < within;

// (fails before: yes — a Responses body weighed its tools alone: no `messages`, no `system`)
test("a Responses body weighs as the Chat Completions body it stands for", () => {
  for (const image of [false, true]) {
    const chat = chatBody({ image });
    const responses = chatToResponsesRequest(chat);
    const [c, r] = [estimateBodyTokens(chat, "request"), estimateBodyTokens(responses, "request")];
    assert.ok(near(r, c), `${image ? "with" : "without"} the image: ${r} against ${c}`);
  }
  // The picture weighs as one, never as its base64 read as words.
  const without = estimateBodyParts(chatToResponsesRequest(chatBody()), "request");
  const withImage = estimateBodyParts(chatToResponsesRequest(chatBody({ image: true })), "request");
  assert.equal(withImage.text, without.text);
  assert.equal(withImage.fixed - without.fixed, 1500);
  // A file by its size, an input as one string, a reasoning item by its summary alone.
  const file = { type: "input_file", filename: "a.pdf", file_data: `data:application/pdf;base64,${"JVBERi0".repeat(4000)}` };
  assert.equal(estimateBodyParts({ input: [{ role: "user", content: [file] }] }, "request").text, 0);
  const said = `Hello there. ${"Some words to weigh. ".repeat(50)}`;
  assert.equal(estimateBodyTokens({ instructions: "Be brief.", input: said }, "request"), estimateBodyTokens({ messages: [{ role: "system", content: "Be brief." }, { role: "user", content: said }] }, "request") - 4);
  const reasoning = { type: "reasoning", summary: [{ type: "summary_text", text: "Thought it through." }], encrypted_content: "gAAAA".repeat(20000) };
  assert.ok(estimateBodyTokens({ input: [reasoning] }, "request") < 20);
  // A call's output by its words, as the tool message it stands for.
  const output = `result: ${"a line of it. ".repeat(50)}`;
  assert.equal(estimateBodyParts({ input: [{ type: "function_call_output", call_id: "call_abcdef", output }] }, "request").text, estimateBodyParts({ input: [{ role: "user", content: output }] }, "request").text);
  // A screenshot a call answered with, and a picture the model made, each weigh as a picture.
  for (const item of [
    { type: "computer_call_output", call_id: "cu_1", output: { type: "computer_screenshot", image_url: IMAGE } },
    { type: "image_generation_call", id: "ig_1", status: "completed", result: "iVBORw0KGgo".repeat(18000) },
  ]) {
    const parts = estimateBodyParts({ input: [item] }, "request");
    assert.ok(parts.text === 0 && parts.fixed >= 1500 && parts.fixed < 1520, `${item.type}: ${JSON.stringify(parts)}`);
  }
});

test("a body that names state its provider keeps, or carries encrypted reasoning, is no sample", () => {
  assert.equal(sampleable(chatBody()), true);
  assert.equal(sampleable(chatToResponsesRequest(chatBody())), true);
  assert.equal(sampleable({ model: "m", previous_response_id: "resp_1", input: "go on" }), false);
  assert.equal(sampleable({ model: "m", prompt: { id: "pmpt_1" }, input: "go on" }), false);
  assert.equal(sampleable({ model: "m", input: [{ type: "item_reference", id: "msg_1" }] }), false);
  assert.equal(sampleable({ model: "m", input: [{ type: "reasoning", summary: [], encrypted_content: "gAAAA" }, { role: "user", content: "next" }] }), false);
  assert.equal(sampleable({ model: "m", input: [{ type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "Thought." }] }, { role: "user", content: "next" }] }), false, "one stored by its id");
  // A tool its provider runs adds words the body never shows; a function's, or a client's own tool, does not.
  assert.equal(sampleable({ model: "m", input: "go", tools: [{ type: "web_search" }] }), false);
  assert.equal(sampleable({ model: "m", messages: [{ role: "user", content: "go" }], tools: [{ type: "web_search_20250305", name: "web_search" }] }), false);
  assert.equal(sampleable({ model: "m", input: "go", tools: [{ type: "function", name: "read", parameters: {} }, { type: "custom", name: "patch" }] }), true);
  assert.equal(sampleable({ model: "m", messages: [{ role: "user", content: "go" }], tools: [{ name: "read", input_schema: {} }] }), true);
  assert.equal(sampleable({ model: "m", messages: [{ role: "user", content: [{ type: "document", source: { type: "file", file_id: "file_1" } }] }] }), false);
  assert.equal(sampleable(null), false);
});

// (fails before: yes — the factor learned on the Responses wire was the request over its tools, ×1.9 and more, where
// Chat Completions learned the provider's own density)
test("through the gateway, each wire learns the provider's density: Chat Completions translated, streamed or not, and a Responses client passed through", async () => {
  const density = 1.3;
  /** How each request is answered: `usage: false` says no count, `incomplete` stops at the output's ceiling. @type {{ usage?: boolean, incomplete?: boolean }} */
  let next = {};
  const up = await fakeUpstream(({ body, kind }) => {
    if (kind !== "responses") return undefined;
    const r = answer(body, { density, text: "ok" });
    if (next.usage === false) delete r.json.usage;
    if (next.incomplete) Object.assign(r.json, { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } });
    return body.stream ? { text: responseObjectToSse(r.json), headers: { "content-type": "text/event-stream" } } : r;
  });
  const shim = await startApp({
    configure(cfg) {
      cfg.upstreams = [
        { id: "rs", name: "rs", type: "openai-compatible", baseUrl: up.url, apiKey: "s", enabled: true, wireApi: "responses" },
        { id: "rp", name: "rp", type: "openai-compatible", baseUrl: up.url, apiKey: "s", enabled: true, wireApi: "responses" },
      ];
      cfg.routes = [
        { match: "cal-translated", upstream: "rs", upstreamModel: "{model}", enabled: true },
        { match: "cal-passed", upstream: "rp", upstreamModel: "{model}", enabled: true },
      ];
    },
  });
  const row = async (/** @type {string} */ key) => (/** @type {any[]} */ (await (await shim.api("/api/token-calib")).json())).find((x) => x.key === key) || null;
  try {
    // The same tools each time; instructions and input that differ by tenfold.
    const sizes = [1, 4, 10];
    for (const stream of [false, true])
      for (const n of sizes) {
        const r = await shim.post("/v1/chat/completions", {
          model: "cal-translated",
          stream,
          tools: TOOLS,
          messages: [{ role: "system", content: "Rules. ".repeat(60 * n) }, { role: "user", content: `Question ${n}: ${"words of the question ".repeat(80 * n)}` }],
        });
        assert.equal(r.status, 200, await r.text());
      }
    const translated = await row("rs::cal-translated");
    assert.ok(translated && translated.n === 6 && Math.abs(translated.f - density) < 0.06, `Chat Completions in, Responses out: ${JSON.stringify(translated)}`);

    // A reply that states no count teaches nothing; one cut at its output's ceiling counted its whole input, and does.
    next = { usage: false };
    assert.equal((await shim.post("/v1/chat/completions", { model: "cal-translated", tools: TOOLS, messages: [{ role: "user", content: "words ".repeat(400) }] })).status, 200);
    assert.equal((await row("rs::cal-translated"))?.n, 6, "no count, no sample");
    next = { incomplete: true };
    await shim.post("/v1/chat/completions", { model: "cal-translated", tools: TOOLS, messages: [{ role: "user", content: "words ".repeat(400) }] });
    assert.equal((await row("rs::cal-translated"))?.n, 7, "a reply cut short counted its input whole");
    next = {};

    for (const n of sizes) {
      const r = await shim.post("/v1/responses", {
        model: "cal-passed",
        instructions: "Rules. ".repeat(60 * n),
        input: [{ role: "user", content: [{ type: "input_text", text: `Question ${n}: ${"words of the question ".repeat(80 * n)}` }] }],
        tools: TOOLS.map((t) => ({ type: "function", name: t.function.name, description: t.function.description, parameters: t.function.parameters })),
      });
      assert.equal(r.status, 200, await r.text());
    }
    const passed = await row("rp::cal-passed");
    assert.ok(passed && passed.n === 3 && Math.abs(passed.f - density) < 0.06, `a Responses client passed through: ${JSON.stringify(passed)}`);
    // One that names a prompt its provider keeps sends words the body never shows: no sample, streamed or not.
    for (const stream of [false, true]) {
      const r = await shim.post("/v1/responses", { model: "cal-passed", stream, prompt: { id: "pmpt_1" }, input: [{ role: "user", content: [{ type: "input_text", text: "words ".repeat(400) }] }] });
      const said = await r.text();
      assert.equal(r.status, 200, said);
    }
    assert.equal((await row("rp::cal-passed"))?.n, 3, "a stored prompt's request teaches nothing");
  } finally {
    await shim.stop();
    await up.close();
  }
});

// (fails before: yes — a factor learned on the Responses wire before its bodies were read whole was served after the
// update, ×2.27 on every estimate of the chats that use it)
test("after the update, a factor from before is held where the upstream sends or may send Responses bodies", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "filament-held-"));
  seedCalibration(dataDir, { "rs::m": { f: 2.27, n: 18 }, "auto::m": { f: 1.6, n: 9 }, "gone::m": { f: 1.4, n: 9 }, "cc::m": { f: 1.1, n: 9 }, "an::m": { f: 0.9, n: 9 } }, { before: true });
  const shim = await startApp({
    dataDir,
    configure(cfg) {
      cfg.upstreams = [
        { id: "rs", name: "rs", type: "openai", baseUrl: "http://127.0.0.1:9/v1", apiKey: "s", enabled: true, wireApi: "responses" },
        { id: "auto", name: "auto", type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", apiKey: "s", enabled: true },
        { id: "cc", name: "cc", type: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", apiKey: "s", enabled: true, wireApi: "chat-completions" },
        { id: "an", name: "an", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: "s", enabled: true },
      ];
    },
  });
  try {
    const rows = /** @type {any[]} */ (await (await shim.api("/api/token-calib")).json());
    const held = Object.fromEntries(rows.filter((r) => r.key.endsWith("::m")).map((r) => [r.key, !!r.held]));
    assert.deepEqual(held, { "rs::m": true, "auto::m": true, "gone::m": true, "cc::m": false, "an::m": false }, "Responses, auto and an upstream no longer known are held; Chat Completions set and Anthropic's are not");
  } finally {
    await shim.stop();
    await removeDirs(dataDir);
  }
});

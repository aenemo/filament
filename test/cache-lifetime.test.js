// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { estimateBodyTokens, estimateTokens } from "../src/core/tokens.js";
import { fakeUpstream, anthropicReply, startApp } from "./helpers/app.js";
import { gate, until } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const hour = (/** @type {any} */ call) => {
  const marks = JSON.stringify(call.body).match(/"cache_control":\{[^}]*\}/g) || [];
  assert.ok(marks.length);
  const kinds = new Set(marks.map(m => m.includes('"ttl":"1h"')));
  assert.equal(kinds.size, 1);
  return kinds.has(true);
};

/** @param {import("node:test").TestContext} t @param {Parameters<typeof fakeUpstream>[0]} reply */
async function lifetimeApp(t, reply) {
  const cwd = mkdtempSync(join(tmpdir(), "filament-lifetime-"));
  writeFileSync(join(cwd, "sample.txt"), "test file content\n".repeat(600));
  const origin = "https://api.anthropic.com";
  const real = globalThis.fetch;
  const up = await fakeUpstream(reply);
  let stop = async () => {};
  t.after(async () => {
    try { await stop(); }
    finally {
      globalThis.fetch = real;
      await up.close();
      removeTreeSync(cwd);
    }
  });
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === origin) return real(up.url + url.pathname + url.search, init);
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), url.hostname);
    return real(input, init);
  };
  const app = await startApp({ memory: true, configure: cfg => {
    cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: origin, apiKey: "s", enabled: true }];
    cfg.routes = [{ match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
    cfg.agentLoop = { enabled: true, permissions: "edit", roots: [cwd], readerModel: "" };
  } });
  stop = () => app.stop();
  const open = async () => {
    const session = await app.post("/api/sessions", { cwd, model: "m-1" });
    assert.equal(session.status, 200, await session.clone().text());
    return "/api/sessions/" + (await session.json()).id;
  };
  const choose = async (/** @type {string} */ path, /** @type {any} */ model) => {
    const r = await app.api(path + "/settings", { method: "PATCH", body: { patch: { model } } });
    assert.equal(r.status, 200, await r.clone().text());
    return (await r.json()).cache;
  };
  return { app, up, cwd, open, choose };
}

test("an Anthropic chat and its fork ask for an hour, an independent worker for five minutes", async t => {
  let fork = false, plain = false;
  let beforeReply = async () => {};
  const { app, up, open, choose } = await lifetimeApp(t, async call => {
    const { messages, system, model } = call.body;
    const worker = JSON.stringify(system).includes("You are a sub-agent run by Filament");
    const copied = JSON.stringify(messages).includes("from here on you are a sub-agent");
    const done = worker || copied || JSON.stringify(messages.at(-1)).includes("tool_result");
    if (!done && !plain) await beforeReply();
    return anthropicReply("", { model, stop: done ? "end_turn" : "tool_use",
      blocks: done ? [{ type: "text", text: "Done." }] : plain
        ? [{ type: "tool_use", id: "toolu_read" + messages.length, name: "read", input: { path: "sample.txt" } }]
        : [{ type: "tool_use", id: "toolu_one", name: "agent",
        input: { run_in_background: false, description: "Map the folder", prompt: "Report on the folder.", ...(fork ? { context: "fork" } : {}) } }],
      usage: { input_tokens: Math.max(0, estimateBodyTokens(call.body, "request") - 100), cache_read_input_tokens: 100, output_tokens: 3 } });
  });
  const turn = async (/** @type {string} */ path) => {
    const mark = up.received.length;
    const r = await app.post(path + "/turns", { content: "Map it.", stream: false });
    assert.equal(r.status, 200, await r.clone().text());
    return up.received.slice(mark).map(hour);
  };
  for (fork of [false, true]) {
    const path = await open();
    assert.deepEqual(await turn(path), [true, fork, true]);
    const view = await (await app.api(path + "/settings")).json();
    assert.equal(view.usage.last.ttlMs, 3_600_000);
    assert.equal(view.cache.ttl, "1h");
  }
  const running = await open();
  await choose(running, { cacheTtl: "5m" });
  fork = true;
  beforeReply = async () => { await choose(running, { cacheTtl: "1h" }); };
  assert.deepEqual(await turn(running), [false, false, true], "a fork inherits the request already sent and Now reaches the next round");
  plain = true;
  const warm = await open();
  await choose(warm, { defaultCacheTtl: "5m" });
  assert.deepEqual(await turn(warm), [false, false]);
  const kept = await choose(warm, { defaultCacheTtl: "1h" });
  assert.deepEqual([kept.ttl, kept.from], ["5m", "warm"]);
  assert.deepEqual(await turn(warm), [false, false]);
  const waiting = await choose(warm, { cacheTtl: "1h-after" });
  assert.deepEqual([waiting.ttl, waiting.pending], ["5m", "1h"]);
  assert.deepEqual(await turn(warm), [false, false]);
  const compact = await app.post(warm + "/compact", { method: "fold" });
  assert.equal(compact.status, 200, await compact.clone().text());
  assert.deepEqual(await turn(warm), [true, true]);
});

for (const earlier of [false, true]) test(`a warm lifetime follows the history when folding ${earlier ? "earlier turns" : "only this turn's rounds"}`, async t => {
  let round = 0;
  const hold = gate();
  const { app, up, cwd, open, choose } = await lifetimeApp(t, call => {
    const b = call.body;
    const answer = (/** @type {string} */ text) => anthropicReply(text, { model: b.model,
      usage: { input_tokens: estimateBodyTokens(b, "request") - 100, cache_read_input_tokens: 100, output_tokens: estimateTokens(text) } });
    if (JSON.stringify(b.system).includes("compaction summaries") || JSON.stringify(b.messages.at(-1)).includes("the developer asked to compact this turn now"))
      return answer("<summary>Read two files and checked their contents.</summary>");
    if (++round === 1) return answer("EARLIER " + "history ".repeat(8500));
    if (earlier && round === 2)
      return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 99999 tokens > 50000 maximum" } } };
    if (earlier || round > 4) return answer("Done.");
    const read = anthropicReply("", { model: b.model, stop: "tool_use",
      blocks: [{ type: "tool_use", id: "toolu_" + round, name: "read", input: { path: round + ".txt" } }],
      usage: { input_tokens: estimateBodyTokens(b, "request") - 100, cache_read_input_tokens: 100, output_tokens: 3 } });
    return round === 4 ? hold.promise.then(() => read) : read;
  });
  for (const i of [2, 3, 4]) writeFileSync(join(cwd, i + ".txt"), "FILE-" + i + " words".repeat(900));
  const path = await open();
  await choose(path, { defaultCacheTtl: "5m" });
  const seed = await app.post(path + "/turns", { content: "Start.", stream: false });
  assert.equal(seed.status, 200, await seed.text());
  await choose(path, earlier ? { cacheTtl: "1h-after" } : { defaultCacheTtl: "1h" });
  const res = await app.post(path + "/turns", { content: "Continue.", stream: true });
  const run = "/api/runs/" + res.headers.get("x-filament-request-id");
  const body = res.text();
  try {
    if (!earlier) {
      await until(() => round === 4, "third round in flight");
      const steer = await app.post(run + "/steer", { kind: "compact", text: "", from: "harness" });
      assert.equal(steer.status, 200, await steer.text());
    }
  } finally { hold.open(); }
  assert.match(await body, /Done\./);
  const events = (await (await app.api(run + "/events?since=0&limit=500")).json()).events;
  const fold = events.find((/** @type {any} */ e) => e.type === "compaction");
  assert.equal(earlier ? fold?.toTurn : fold?.toRound, earlier ? 1 : 2);
  const before = up.received[1], after = up.received.at(-1);
  assert.equal(hour(before), false);
  assert.ok(JSON.stringify(before.body.messages).includes("EARLIER"));
  assert.equal(JSON.stringify(after?.body.messages).includes("EARLIER"), !earlier);
  assert.equal(hour(after), earlier);
  if (!earlier) {
    const prefix = (/** @type {any} */ call) => call.body.messages.slice(0, before.body.messages.length);
    assert.deepEqual(prefix(after), prefix(up.received[3]));
    assert.ok(up.received.every(call => !hour(call)));
  }
});

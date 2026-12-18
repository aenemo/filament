// @ts-check
// What a turn of Filament's loop sends, built in one place (agent/profile.js; the owner's of 12-05: "i should be able
// to switch models and efforts in a running turn"): the profile a turn's start builds from its model, what a fork of
// its conversation is sent with, and the loop reading the profile as each round begins, so one that moved reaches the
// next round whole. Driven directly with a scripted model call; no network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { forkBaseOf, profileFor } from "../src/app/agent/profile.js";
import { estimateTokens } from "../src/core/tokens.js";
import { calibFactor, initTokenCalib, observeRatio } from "../src/services/token-calib.js";
import { cacheLifetime } from "../src/app/sessions/cache-clock.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const dir = mkdtempSync(join(tmpdir(), "filament-turn-profile-"));
after(() => {
  initTokenCalib();
  removeTreeSync(dir);
});

const CFG = {
  rules: {},
  upstreams: [
    { id: "a", name: "a", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: "k", enabled: true, rules: { cache: { ttl: "1h" } } },
    { id: "o", name: "o", type: "openai", baseUrl: "http://127.0.0.1:9", apiKey: "k", enabled: true },
  ],
  routes: [
    { match: "brain-*", upstream: "a", upstreamModel: "vendor-{model}", enabled: true },
    { match: "gpt-*", upstream: "o", upstreamModel: "{model}", enabled: true },
  ],
};

test("default cache lifetime follows the actual Anthropic provider, with a short independent worker cache", () => {
  const cfg = { ...CFG, routes: structuredClone(CFG.routes), rules: { cache: { ttl: "5m" } }, upstreams: [{ ...CFG.upstreams[0], rules: {}, baseUrl: "https://api.anthropic.com" }] };
  const name = "brain-model";
  const p = profileFor(cfg, { model: name, tools: [], maxTokens: 1, thinking: null, window: { tokens: 1, source: null }, chatTtl: null });
  assert.equal(p.cacheTtlMs, 3_600_000);
  const resolve = (/** @type {any} */ o = {}) => cacheLifetime(cfg, name, o);
  for (const base of ["api.anthropic.com", "aws-external-anthropic.us-west-2.api.aws", "bedrock-runtime.us-west-2.amazonaws.com/anthropic", "bedrock-mantle.us-east-1.api.aws/anthropic/v1", "project.services.ai.azure.com/anthropic/v1/messages"]) {
    cfg.upstreams[0].baseUrl = "https://" + base;
    assert.deepEqual(resolve(), { ttl: "1h", from: "default" }, base);
    assert.deepEqual(resolve({ worker: true }), { ttl: "5m", from: "worker" });
    assert.deepEqual(resolve({ worker: true, forkMs: 3600000 }), { ttl: "1h", from: "fork" });
  }
  assert.equal(resolve({ defaultTtl: "5m" }).ttl, "5m");
  assert.deepEqual(resolve({ warmMs: 300000 }), { ttl: "5m", from: "warm" });
  assert.deepEqual(resolve({ warmMs: 300000, choice: "1h" }), { ttl: "1h", from: "chat" });
  assert.deepEqual(resolve({ warmMs: 300000, choice: "1h-after" }), { ttl: "5m", from: "warm", pending: "1h" });
  assert.deepEqual(resolve({ choice: "1h-after" }), { ttl: "1h", from: "chat" });
  cfg.rules.cache.ttl = "1h";
  assert.deepEqual(resolve({ defaultTtl: "5m" }), { ttl: "1h", from: "rules" });
  assert.deepEqual(resolve({ worker: true }), { ttl: "1h", from: "rules" });
  cfg.upstreams[0].rules = { cache: { ttl: "5m" } };
  assert.deepEqual(resolve({ worker: true }), { ttl: "5m", from: "rules" });
  assert.deepEqual(resolve(), { ttl: "5m", from: "rules" });
  assert.deepEqual(resolve({ warmMs: 3600000 }), { ttl: "1h", from: "warm" });
  Object.assign(cfg.routes[0], { rules: { cache: { ttl: "1h" } } });
  assert.deepEqual(resolve({ worker: true }), { ttl: "1h", from: "rules" });
  assert.equal(resolve({ worker: true, forkMs: 300000, choice: "1h" }).ttl, "5m");
  assert.equal(resolve({ choice: "5m" }).ttl, "5m");
  for (const baseUrl of ["https://example.org/anthropic", "https://api.anthropic.com.example.org", "http://api.anthropic.com", "invalid",
    "https://us-east5-aiplatform.googleapis.com", "https://aiplatform.googleapis.com", "https://bedrock-runtime.us-west-2.amazonaws.com", "https://project.services.ai.azure.com/other"]) {
    const local = { ...CFG, upstreams: [{ ...CFG.upstreams[0], baseUrl, rules: {} }], routes: [{ ...CFG.routes[0], rules: {} }] };
    assert.equal(cacheLifetime(local, name).ttl, "5m", baseUrl);
    assert.equal(cacheLifetime(local, name, { choice: "1h" }).ttl, "1h");
  }
});
const TOOLS = toolSetFor({ delegateRead: false });
const THINK = { type: "enabled", budget_tokens: 1024 };

// (fails before: yes — no agent/profile.js: the turn's start computed each of these on its own, and nothing could
// build them again for another model mid-turn)
test("profileFor: what the rounds send as given, the window and where it came from, the prompt and tools in tokens, the wire's thinking, its media and the cache's lifetime", () => {
  const p = profileFor(CFG, { model: "brain-model", system: "the prompt", tools: TOOLS, maxTokens: 4000, thinking: THINK, window: { tokens: 200000, source: "endpoint" }, chatTtl: null });
  assert.deepEqual([p.model, p.system, p.tools, p.maxTokens, p.thinking], ["brain-model", "the prompt", TOOLS, 4000, THINK], "what the rounds send, untouched");
  assert.deepEqual([p.window, p.windowSource], [200000, "endpoint"]);
  assert.equal(p.fixed, estimateTokens("the prompt") + estimateTokens(JSON.stringify(TOOLS)));
  assert.equal(p.wireThinking, "signed", "an Anthropic wire takes the signed thinking blocks");
  assert.equal(typeof p.media, "function", "a model on a route weighs its media as its send decides");
  assert.equal(p.cacheTtlMs, 3_600_000, "the route's rules ask for an hour");
  assert.ok(Object.isFrozen(p), "a profile is never edited: a switch builds another");
  const gpt = profileFor(CFG, { model: "gpt-model", system: "the prompt", tools: [], maxTokens: 4000, thinking: null, window: { tokens: null, source: null }, chatTtl: null });
  assert.deepEqual([gpt.window, gpt.wireThinking, gpt.cacheTtlMs, gpt.fixed], [0, "none", 300_000, estimateTokens("the prompt") + estimateTokens("[]")], "no window known is 0; an OpenAI wire takes no thinking; five minutes where nothing asks for more");
  assert.equal(profileFor(CFG, { model: "gpt-model", tools: [], maxTokens: 1, thinking: null, window: { tokens: 1, source: null }, chatTtl: "1h" }).cacheTtlMs, 3_600_000, "the chat's choice over the route's");
  assert.equal(profileFor(CFG, { model: "brain-model", tools: [], maxTokens: 1, thinking: null, window: { tokens: 1, source: null }, chatTtl: "5m" }).cacheTtlMs, 300_000, "the chat's five minutes over the route's hour");
  const nowhere = profileFor(CFG, { model: "lost-model", tools: [], maxTokens: 1, thinking: null, window: { tokens: 1, source: null }, chatTtl: null });
  assert.deepEqual([nowhere.factor, nowhere.wireThinking, nowhere.media], [null, "all", null], "a model on no route: no factor, every thinking block, no media weighing");
});

// (fails before: yes — no agent/profile.js; the factor's keying is the turn's start's, moved here)
test("profileFor: the learned estimate factor keyed by the model's name as its route renders it on the wire", () => {
  initTokenCalib({ file: join(dir, "calib.json") });
  for (let i = 0; i < 3; i++) observeRatio("a", "vendor-brain-model", () => 1000, 1250);
  const learned = calibFactor("a", "vendor-brain-model");
  assert.ok(learned && learned > 1, `three replies taught a factor: ${learned}`);
  const p = profileFor(CFG, { model: "brain-model", tools: [], maxTokens: 1, thinking: null, window: { tokens: 1, source: null }, chatTtl: null });
  assert.equal(p.factor, learned, "keyed by vendor-brain-model, the name the provider was sent");
  assert.equal(calibFactor("a", "brain-model"), null, "the name as asked teaches nothing of its own");
});

// (fails before: yes — no forkBaseOf: the turn wrote its fork's base once, from its start's values)
test("forkBaseOf: a fork's request is the profile's model, reply room, thinking, prompt and tools, in the order the rounds send them", () => {
  const p = profileFor(CFG, { model: "brain-model", system: "the prompt", tools: TOOLS, maxTokens: 4000, thinking: THINK, window: { tokens: 1, source: null }, chatTtl: null });
  const base = forkBaseOf(p);
  assert.deepEqual(Object.keys(base), ["model", "max_tokens", "thinking", "system", "tools"]);
  assert.deepEqual(base, { model: "brain-model", max_tokens: 4000, thinking: THINK, system: "the prompt", tools: TOOLS });
  assert.deepEqual(Object.keys(forkBaseOf({ ...p, thinking: null, tools: [] })), ["model", "max_tokens", "system"], "no thinking and no tools: neither key");
});

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const reply = (/** @type {any[]} */ content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 10, output_tokens: 5 } }, id: null });
const sink = { blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } };
/** @param {Partial<import("../src/app/agent/loop.js").LoopArgs>} over */
const args = (over) =>
  /** @type {import("../src/app/agent/loop.js").LoopArgs} */ ({
    messages: [{ role: "user", content: "go" }],
    modeNow: () => "auto",
    root: tmpdir(),
    readerModel: "",
    call: async () => reply([{ type: "text", text: "Done." }]),
    costOf: () => 0,
    runHand: async (/** @type {string} */ name) => `${name} ran`,
    delegateRead: null,
    mailbox: { read: () => [] },
    permissions: null,
    tree: null,
    onEvent: () => {},
    previewChars: 0,
    sink,
    signal: null,
    resume: null,
    ...over,
  });
/** A turn of three rounds that calls glob in its first two, the bodies it sent, the hands it ran and what came back. @param {Partial<import("../src/app/agent/loop.js").LoopArgs>} over @param {() => void} [afterFirst] */
const threeRounds = async (over, afterFirst) => {
  /** @type {any[]} */
  const bodies = [];
  /** @type {string[]} */
  const ran = [];
  const out = await runAgentTurn(args({
    call: async ({ body }) => {
      bodies.push(structuredClone(body));
      if (bodies.length === 1) afterFirst?.();
      return bodies.length <= 2 ? reply([toolUse(`g${bodies.length}`, "glob", { pattern: "*" })]) : reply([{ type: "text", text: "Done." }]);
    },
    runHand: async (/** @type {string} */ name) => (ran.push(name), `${name} ran`),
    ...over,
  }));
  assert.equal(out.status, "done");
  const results = out.work.filter((m) => m.role === "user").flatMap((m) => m.content.filter((/** @type {any} */ c) => c.type === "tool_result"));
  return { bodies, ran, results: results.map((/** @type {any} */ r) => String(Array.isArray(r.content) ? r.content.map((/** @type {any} */ c) => c.text).join("") : r.content)) };
};

// (fails before: yes — the loop took its model, prompt, tools, reply room and thinking once from its arguments, and a
// profile was none of them: a turn handed one alone failed at its start)
test("the loop reads the profile as each round begins: one that moved reaches the next round whole, and its tools are offered from that round on", async () => {
  const one = { model: "m-one", system: "prompt one", tools: toolSetFor({ delegateRead: false, disabled: ["glob"] }), maxTokens: 100, thinking: null };
  const two = { model: "m-two", system: "prompt two", tools: TOOLS, maxTokens: 200, thinking: { type: "enabled", budget_tokens: 50 } };
  /** @type {import("../src/app/agent/profile.js").RoundProfile} */
  let now = one;
  const { bodies, ran, results } = await threeRounds({ profile: () => now }, () => (now = two));
  const sent = bodies.map((b) => ({ model: b.model, system: b.system, max_tokens: b.max_tokens, thinking: b.thinking ?? null, tools: b.tools.map((/** @type {any} */ t) => t.name).includes("glob") }));
  assert.deepEqual(sent, [
    { model: "m-one", system: "prompt one", max_tokens: 100, thinking: null, tools: false },
    { model: "m-two", system: "prompt two", max_tokens: 200, thinking: two.thinking, tools: true },
    { model: "m-two", system: "prompt two", max_tokens: 200, thinking: two.thinking, tools: true },
  ]);
  assert.equal(bodies[1].tools.length, TOOLS.length);
  assert.match(results[0], /not available here/, "the first round's call is judged by the toolset that round was sent with");
  assert.deepEqual([ran, results[1]], [["glob"], "glob ran"], "the second round's, by the one it was sent with");
});

// (fails before: no — the fields a caller passes were every round's before; pinned for the direct callers that pass no profile)
test("without a profile, the model, prompt, tools, reply room and thinking passed are every round's", async () => {
  const { bodies } = await threeRounds({ model: "m", system: "s", tools: TOOLS, maxTokens: 4000, thinking: THINK });
  const sent = bodies.map((b) => JSON.stringify([b.model, b.system, b.max_tokens, b.thinking, b.tools.length]));
  assert.deepEqual(sent, Array(3).fill(JSON.stringify(["m", "s", 4000, THINK, TOOLS.length])));
  const bare = await threeRounds({ model: "m", system: "s", tools: TOOLS, maxTokens: 4000 });
  assert.ok(bare.bodies.every((b) => !("thinking" in b)), "no thinking passed: none sent");
});

// @ts-check
// A coding agent's call of one of Filament's own tools is heard by its turn as it is answered, refused in its words or
// not (core/drift.js, d-refused; the P0 handoff of 12-19, item 8): over Filament's MCP server where it runs as it came
// in — no door, no clock to hand it back on — as where it is handed back, which coder-nudges.test.js's Claude is; and as
// Cursor's SDK calls it, in-process.
import "./helpers/clean-env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { McpToolServer } from "../src/http/mcp.js";
import { CursorSdkBridge } from "../src/adapters/agents/cursor-sdk.js";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
/** Filament's tasks tool, refusing a pause that names no task. */
const TASKS = {
  memoryOn: () => false,
  list: () => [{ name: "tasks", description: "Plan.", inputSchema: { type: "object" } }],
  has: (/** @type {string} */ n) => n === "tasks",
  call: async (/** @type {string} */ _n, /** @type {any} */ args) => (args.id ? { text: "paused t1" } : { text: "pause needs id", isError: true }),
};

/** One JSON-RPC request to the server, its answer read whole. @param {McpToolServer} srv @param {any} msg */
const ask = async (srv, msg) => {
  const out = { body: "" };
  const res = { writeHead() {}, end(/** @type {any} */ b) { out.body += b || ""; } };
  await srv.handle(/** @type {any} */ ({ method: "POST" }), /** @type {any} */ (res), "tok", JSON.stringify({ jsonrpc: "2.0", id: 1, ...msg }));
  return JSON.parse(out.body);
};

// (fails before: yes — a turn heard nothing of its agent's calls of Filament's own tools)
test("a call of Filament's own tools answered as it came in: its turn hears the tool, the call and the refusal's words, or none; a turn that ended hears nothing", async () => {
  /** @type {any[]} */
  const ended = [];
  const turn = { done: false, over: new AbortController(), toolsAt: { ownEnded: (/** @type {any[]} */ ...a) => void ended.push(a) } };
  const ctx = { conv: null, turn, cwd: "C:/p", upstream: { id: "coder", acp: {} }, native: false, chain: "c1", graph: true };
  const srv = new McpToolServer({ bridge: /** @type {any} */ ({ contextForMcpToken: () => ctx }), tools: /** @type {any} */ (TASKS), redactOf: null });
  const call = async (/** @type {any} */ args) => (await ask(srv, { method: "tools/call", params: { name: "tasks", arguments: args } })).result;
  assert.equal((await call({ action: "pause" })).isError, true);
  assert.notEqual((await call({ action: "pause", id: "t1" })).isError, true);
  assert.deepEqual(ended, [["tasks", { action: "pause" }, "pause needs id"], ["tasks", { action: "pause", id: "t1" }, null]]);
  turn.done = true;
  await call({ action: "pause" });
  assert.equal(ended.length, 2, "its turn over");
});

// (fails before: yes — the same, as Cursor's SDK calls Filament's tools)
test("Cursor's call of Filament's own tools: its turn hears the tool, the call and the refusal's words, or none", async () => {
  const bridge = new CursorSdkBridge(/** @type {any} */ ({ log: () => {}, loader: () => import(pathToFileURL(join(FIXTURES, "fake-cursor-sdk.mjs")).href) }));
  bridge.agentTools = /** @type {any} */ (TASKS);
  /** @type {any[]} */
  const ended = [];
  const upstream = { id: "cur-own", name: "cur-own", type: "cursor-sdk", apiKey: "ck-test", acp: { cwdDefault: tmpdir(), permissions: "allow-all" } };
  const content = `~ctool tasks ${JSON.stringify({ action: "pause" })}\n~ctool tasks ${JSON.stringify({ action: "pause", id: "t1" })}`;
  try {
    const out = await bridge.run({ upstream, modelId: "grok-4.6", format: "anthropic", body: { model: "m", max_tokens: 100, messages: [{ role: "user", content }] }, conversationId: "own", toolsAt: { ownEnded: (/** @type {any[]} */ ...a) => void ended.push(a) }, onEvent: () => {} });
    assert.match(out.text, /ctool:pause needs id ctool:paused t1/);
    assert.deepEqual(ended, [["tasks", { action: "pause" }, "pause needs id"], ["tasks", { action: "pause", id: "t1" }, null]]);
  } finally {
    bridge.shutdown();
  }
});

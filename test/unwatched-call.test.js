// @ts-check
// A turn nobody watches still ends (t-unattended-deadline): in a turn the person did not begin, a call of an MCP server
// with no clock of its own ends once its server falls silent past the turn's clock (core/call-clock.js
// `unwatchedClock`, shortened for the test), in words that say it was ended and why — Filament's own loop's call (a
// wake's turn here), and a coding agent's through Filament's MCP door (fixtures/fake-acp-agent.mjs `~servercall`). The
// person's own turn keeps no clock but their stop.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { removeDirs, until } from "./helpers/wait.js";
import { FAKE_ACP_AGENT, startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { tellLater } from "../src/adapters/tools/hands.js";
import { NODE } from "./helpers/runtime.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));
/** The chat's server, with no clock of its own: its `slow` answers after `ms`. */
const STAND = { name: "stand", command: NODE, args: [FIXTURE], load: "core" };
/** @param {string} file @returns {any[]} */
const linesOf = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** The turn's clock on a silent call, as this test's app keeps it. */
const SILENT_MS = 800;
const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const reply = (/** @type {any[]} */ blocks, stop = "end_turn") => anthropicReply("", { model: "brain-model", stop, blocks, usage: { input_tokens: 30, output_tokens: 7 } });
/** The tool results the newest message of a request carries. @param {any[]} msgs */
const lastResults = (msgs) => {
  const m = msgs.at(-1);
  return Array.isArray(m?.content) ? m.content.filter((/** @type {any} */ c) => c?.type === "tool_result") : [];
};
/** A result's words. @param {any} r */
const wordsOf = (r) => (typeof r?.content === "string" ? r.content : (r?.content || []).map((/** @type {any} */ c) => c?.text ?? "").join(""));

describe("an MCP call in a turn nobody watches", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** What the fake coding agent's program was handed: each answer of a chat server's tool (`served-answer`). @type {string} */
  let seen;
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-unwatched-"));
    seen = join(root, "seen.jsonl");
    up = await fakeUpstream(async (call) => brain(call));
    shim = await startApp({
      memory: true,
      keep: true,
      overrides: { unwatchedCallMs: SILENT_MS },
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "coder", name: "coder", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_SEEN: seen, FAKE_ACP_MCP_CAPS: "http", FILAMENT_AGENT_ONLY: "1" }, cwdDefault: root, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = [
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "coder/*", upstream: "coder", upstreamModel: "{1}", enabled: true },
        ];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(shim.dataDir, root);
  });

  /**
   * One turn of a chat with the stand-in server, whose model calls its `slow` with `input` and then ends: the call's
   * result as the model read it, and how long the turn took. A wake's turn wakes the chat for a background command's
   * end, told as the shell tells one (hands.js `tellLater`) and not yet sent.
   * @param {any} body  the turn's own (`by` for one the person did not begin) @param {any} input
   */
  const turnCalling = async (body, input) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { plugins: { mcp: [STAND] } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    if (body.by === "wake") tellLater({ session: id, agent: null }, { id: "bg_t1", command: "npm test", code: 0, text: "[Filament: background shell bg_t1 (npm test) exited with code 0.]" }, { now: false });
    /** @type {any} */
    let result = null;
    let round = 0;
    brain = (call) => {
      // A request of Filament's own beside the turn (a title's, say) offers no tools: it is not the turn's.
      if (!call.body?.tools?.length) return reply([{ type: "text", text: "A title" }]);
      if (++round === 1) return reply([toolUse("s1", "mcp__stand__slow", input)], "tool_use");
      result = lastResults(call.body.messages)[0];
      return reply([{ type: "text", text: "Done." }]);
    };
    up.reset();
    const at = Date.now();
    const t = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, ...body } });
    assert.equal(t.status, 200, await t.clone().text());
    await t.json();
    return { result, ms: Date.now() - at };
  };

  // (fails before: yes — a wake's turn whose server never answered held the chat until someone stopped it)
  test("a wake's turn ends a call its server falls silent on, in words that say it was ended and why; the person's own turn waits it out", async () => {
    const woken = await turnCalling({ by: "wake" }, { ms: 30_000 });
    assert.ok(woken.result?.is_error, JSON.stringify(woken.result));
    assert.match(wordsOf(woken.result), /stand: slow was ended after 1 s with no answer or progress from its server: the wake goes on by itself, so a call that falls silent that long is ended rather than left to hold it\. A time limit on the server's sheet holds in its place\./);
    assert.ok(woken.ms < 20_000, `at the turn's clock, never the server's 30 s: ${woken.ms} ms`);
    // The person's own turn: the same call, silent past that clock, answers.
    const theirs = await turnCalling({ content: "wait for the slow one" }, { ms: SILENT_MS * 3 });
    assert.ok(!theirs.result?.is_error, JSON.stringify(theirs.result));
    assert.match(wordsOf(theirs.result), /slow done/);
  });

  /**
   * A coding agent's turn in a chat with the stand-in server, ended: what its program was handed of its own call of the
   * server's `slow` through Filament's door (the fake's `served-answer`). @param {string} id @param {any} body
   */
  const agentTurn = async (id, body) => {
    const before = linesOf(seen).filter((l) => l.what === "served-answer").length;
    const t = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, ...body } });
    assert.equal(t.status, 200, await t.clone().text());
    await t.json();
    return until(async () => linesOf(seen).filter((l) => l.what === "served-answer")[before] ?? null, "the fake's served-answer");
  };

  // (fails before: yes — a coding agent's call through Filament's door had no clock but its program's, which Filament's
  // beats hold off for Claude Code, whoever began its turn)
  test("a coding agent's call through Filament's door, in a turn the person did not begin, ends the same; in the person's own it waits", { timeout: 90_000 }, async () => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "coder/fake-a", preset: "plain", settings: { plugins: { mcp: [STAND] } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    // A turn of Filament's own whose words the test chooses: a flow's line (core/turn-by.js `flow`).
    const flow = await agentTurn(id, { by: "flow", content: '~servercall stand slow {"ms":30000}' });
    assert.match(String(flow.error), /stand: slow was ended after 1 s with no answer or progress from its server: the workflow's line goes on by itself/, JSON.stringify(flow));
    const theirs = await agentTurn(id, { content: `~servercall stand slow {"ms":${SILENT_MS * 3}}` });
    assert.equal(theirs.error, null, JSON.stringify(theirs));
    assert.match(String(theirs.text), /slow done/);
  });
});

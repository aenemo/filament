// @ts-check
// The hook door (k1): every Claude session Filament opens carries HTTP hooks at its own MCP address, token-checked
// (`/mcp/<token>/hooks/<Event>`); each hook reaches the session's running turn, whose handle answers `{}` (carry on) for
// now and counts it on the turn's record; a hook never holds the agent — Filament answers `{}` on any fault of its own
// and says it once on the turn's record. The hooks are kept off the session's record on disk, as their addresses carry
// the token, and given again at the new token when the session opens again.
// (fails before: yes — there was no door: Filament's words reached Claude mid-turn only as queued prompts, which it
// reads as the person's)
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, anthropicReply, fakeUpstream, parseSse, startApp } from "./helpers/app.js";
import { gate, removeDirs, until } from "./helpers/wait.js";
import { SLEEP_REFUSAL } from "../src/app/agent/tools.js";
import { objectionPictures } from "../src/core/refusal-words.js";
import { createAgentHookDoor, HOOK_ANSWER_MS, PRE_COMPACT_ANSWER } from "../src/http/agent-hooks.js";
import { SUMMARY_KEEPS, SUMMARY_SHAPE } from "../src/app/sessions/compaction.js";
import { pathShown } from "../src/http/front-door.js";
import { CLAUDE_HOOK_EVENTS, CONNECTOR_PATH, HOOK_EVENTS, HOOK_TIMEOUT_S, HOOK_WORK_S, LiveTurn, hookAddress, hookTimeoutS } from "../src/adapters/agents/turn-bridge.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { SessionMap, kept, keptConversations } from "../src/adapters/agents/acp/sessions.js";
import { HOOKS_FROM, readProfile } from "../src/adapters/agents/acp/profile.js";
import { CLAUDE_HEADERS_VAR, CLAUDE_IDLE_OFF, CLAUDE_LIFT, CLAUDE_OFF, claudeHookCall, claudeSessionDefaults, claudeHooks, claudeHooksRefused, claudeManagedSettings, planToolset, withSettingsHeaders, withSettingsHooks, withSettingsIdle } from "../src/adapters/agents/acp/toolset.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { createAgentPermits } from "../src/app/agent-permits.js";

/** @type {(() => Promise<void>)[]} */
const closing = [];
after(async () => {
  for (const close of closing.reverse()) await close();
});

/** JSON lines of a file, oldest first. @param {string} file */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

// The answer claude-agent-acp gives `initialize`, as far as the profile reads it.
/** @param {string} version */
const claudeInit = (version) => ({
  protocolVersion: 1,
  agentCapabilities: {
    _meta: { claudeCode: { promptQueueing: true }, authStatus: {} },
    promptCapabilities: { image: true, embeddedContext: true },
    mcpCapabilities: { http: true, sse: true },
    loadSession: true,
    sessionCapabilities: { close: {}, fork: {}, list: {}, resume: {} },
  },
  agentInfo: { name: "@agentclientprotocol/claude-agent-acp", title: "Claude Agent", version },
});
const CLAUDE = { id: "claude-code", name: "Claude Code", type: "acp", acp: { command: "claude-agent-acp" } };

describe("the door, over HTTP", () => {
  const TOKEN = "0123456789abcdef01234567";
  const IDLE = "fedcba9876543210fedcba98";
  /** What reached the live turn's handle, and the faults said on its record. */
  const heard = /** @type {{ event: string, payload: any }[]} */ ([]);
  const faults = /** @type {string[]} */ ([]);
  /** The live turn's handle: answers `{}`, or as `answer` says. @type {(event: string, payload: any) => Promise<any>} */
  let answer = async () => ({});

  test("an unknown token is refused before its body is read; a known one with a live turn reaches its handle and is answered {}; with none, {}; a page of another site is refused; a bad event is refused", async () => {
    const t = await startApp({ configure: (cfg) => void (cfg.server.maxBodyBytes = 2000) });
    closing.push(() => t.stop());
    const mcp = /** @type {any} */ (t.app).mcp;
    const known = mcp.contextFor;
    mcp.contextFor = (/** @type {string} */ token) =>
      token === TOKEN
        ? { turn: { done: false }, hookAnswer: async (/** @type {string} */ event, /** @type {any} */ payload) => (heard.push({ event, payload }), answer(event, payload)), hookFault: (/** @type {string} */ why) => void faults.push(why) }
        : token === IDLE
          ? { turn: { done: true }, hookAnswer: null, hookFault: null }
          : known(token);
    /** @param {string} token @param {string} event @param {string} body @param {Record<string, string>} [headers] */
    const post = (token, event, body, headers = {}) => fetch(`${t.url}/mcp/${token}/hooks/${event}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
    const payload = JSON.stringify({ session_id: "s1", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } });

    const gone = await post("0123abcd", "PreToolUse", JSON.stringify({ pad: "x".repeat(5000) }));
    assert.deepEqual([gone.status, (await gone.json()).error], [404, "unknown Filament MCP token (the conversation is gone)"], "its token is looked at before its body");

    const ok = await post(TOKEN, "PreToolUse", payload);
    assert.deepEqual([ok.status, await ok.json()], [200, {}], "carry on");
    assert.deepEqual(heard, [{ event: "PreToolUse", payload: JSON.parse(payload) }], "the live turn's handle heard it, its event and payload as they came");

    const idle = await post(IDLE, "Stop", "{}");
    assert.deepEqual([idle.status, await idle.json()], [200, {}], "no turn running: carry on");
    assert.equal(heard.length, 1);

    const page = await post(TOKEN, "PreToolUse", payload, { Origin: "http://evil.example" });
    assert.equal(page.status, 403, "a page of another site reaches no hook");
    const bad = await post(TOKEN, "Notification", payload);
    assert.equal(bad.status, 404, "an event Filament takes no hook at");
    assert.match((await bad.json()).error, /PreToolUse, PostToolUse, UserPromptSubmit, PreInvocation, Stop, PreCompact/);
    const get = await fetch(`${t.url}/mcp/${TOKEN}/hooks/PreToolUse`);
    assert.equal(get.status, 405);
    const big = await post(TOKEN, "PostToolUse", JSON.stringify({ tool_response: "x".repeat(5000) }));
    assert.equal(big.status, 413, "past the cap");
    const notJson = await post(TOKEN, "Stop", "{ not json");
    assert.equal(notJson.status, 400);
    assert.equal(heard.length, 1, "none of those reached the turn");
    assert.equal(faults.length, 1, "the one past the cap is said on the turn's record");
    assert.match(faults[0], /^the agent's PostToolUse hook was answered 413 \(carry on\): its payload was past/);

    // A handle that throws, or answers no object: carry on, said on the turn's record.
    answer = async () => {
      throw new Error("boom");
    };
    const threw = await post(TOKEN, "UserPromptSubmit", JSON.stringify({ prompt: "hi" }));
    assert.deepEqual([threw.status, await threw.json()], [200, {}]);
    answer = async () => /** @type {any} */ ("words");
    const wrong = await post(TOKEN, "PostToolUse", "{}");
    assert.deepEqual([wrong.status, await wrong.json()], [200, {}]);
    assert.deepEqual(faults.slice(1), ["the agent's UserPromptSubmit hook was answered {} (carry on): Filament's answer failed (boom)", "the agent's PostToolUse hook was answered {} (carry on): Filament's answer was no object"]);
    mcp.contextFor = known;
  });

  test("a handle that takes past its deadline is answered {} within the hook's own time, said once", async () => {
    assert.ok(HOOK_ANSWER_MS < HOOK_TIMEOUT_S * 1000, "the door answers before the agent's hook gives up");
    const said = /** @type {string[]} */ ([]);
    const door = createAgentHookDoor({
      contextFor: () => ({ conv: null, turn: { done: false }, cwd: "", upstream: null, native: false, chain: null, turnId: null, graph: false, emit: null, hookAnswer: () => new Promise(() => {}), hookFault: (why) => void said.push(why) }),
      server: () => ({ maxBodyBytes: 1_000_000 }),
      answerMs: 50,
    });
    const server = http.createServer((req, res) => void door(req, res, "tok", "Stop"));
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    closing.push(() => new Promise((r) => server.close(() => r(undefined))));
    const r = await fetch(`http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}/`, { method: "POST", body: "{}" });
    assert.deepEqual([r.status, await r.json()], [200, {}]);
    assert.deepEqual(said, ["the agent's Stop hook was answered {} (carry on): Filament's answer took past 0.05 s"]);
  });

  // Claude Code takes the body of an HTTP hook's answer to PreCompact, whole, as its summary's added instructions
  // (claude-agent-sdk 0.3.300's `newCustomInstructions`): every answer to one carries what every summary of Filament's
  // keeps — the turn's, the door's own where no turn runs (an agent that compacts while idle), and on a fault.
  // (fails before: yes — PreCompact was answered {}, so Claude's own summary was asked "{}" and none of Filament's asks,
  // k7)
  test("a PreCompact hook is answered with the summary's asks: from a running turn, with none running, and on a fault; other events still carry on with {}", async () => {
    const said = /** @type {string[]} */ ([]);
    /** @type {any} */
    let ctx = null;
    const door = createAgentHookDoor({ contextFor: () => ctx, server: () => ({ maxBodyBytes: 1_000_000 }), answerMs: 50 });
    const server = http.createServer((req, res) => void door(req, res, "tok", String(req.url).slice(1)));
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    closing.push(() => new Promise((r) => server.close(() => r(undefined))));
    const at = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
    const post = async (/** @type {string} */ event) => {
      const r = await fetch(`${at}/${event}`, { method: "POST", body: JSON.stringify({ hook_event_name: event, trigger: "auto", custom_instructions: null }) });
      return /** @type {[number, string]} */ ([r.status, await r.text()]);
    };
    const asks = JSON.stringify(PRE_COMPACT_ANSWER);
    assert.equal(PRE_COMPACT_ANSWER.reason, SUMMARY_KEEPS);
    assert.match(SUMMARY_KEEPS, /every rule, constraint, preference and correction the user gave on how to work, word for word/);
    assert.match(SUMMARY_KEEPS, /with that request quoted word for word/);
    const base = { conv: null, cwd: "", upstream: null, native: false, chain: null, turnId: null, graph: false, emit: null, hookFault: (/** @type {string} */ why) => void said.push(why) };
    ctx = { ...base, turn: { done: false }, hookAnswer: async () => ({}) };
    assert.deepEqual(await post("PreCompact"), [200, asks], "the turn ran the person's hooks and said nothing: the asks");
    assert.deepEqual(await post("Stop"), [200, "{}"], "another event: carry on");
    ctx = { ...base, turn: { done: true }, hookAnswer: null };
    assert.deepEqual(await post("PreCompact"), [200, asks], "no turn running: the asks all the same");
    ctx = { ...base, turn: { done: false }, hookAnswer: () => new Promise(() => {}) };
    assert.deepEqual(await post("PreCompact"), [200, asks], "a handle past its time: the asks");
    assert.deepEqual(said, ["the agent's PreCompact hook was answered with the summary's asks alone (carry on): Filament's answer took past 0.05 s"]);
    // The summary's own shape says both in the same words, its text as it was before they were shared.
    const lines = SUMMARY_SHAPE.split("\n");
    assert.equal(lines[7], "6. The user's messages: every message the user wrote, tool results aside, each in a line or two and in order. They show how the request moved. Then every rule, constraint, preference and correction the user gave on how to work, word for word: a later model keeps to them.");
    assert.equal(lines[10], "9. Next step: the step that follows directly from the current work, if the user's newest request calls for one, with that request quoted word for word so the work does not drift from it. With nothing left to do, say so.");
  });

  // (fails before: yes — the door answered `{}` where Filament had nothing to say, which Grok Build reads as its own
  // rules: what they run unasked ran judged by nobody, and an address no conversation holds was a 404, which fails open)
  test("a door with a fallback answers with it where Filament has nothing to say: an address no conversation holds, no turn running, a fault, a handle past its time; said as such", async () => {
    const said = /** @type {string[]} */ ([]);
    /** @type {any} */
    let ctx = null;
    const fallback = { answer: { decision: "ask", reason: "the switch decides" }, said: "with its ask" };
    const door = createAgentHookDoor({ contextFor: () => ctx, server: () => ({ maxBodyBytes: 1_000_000 }), answerMs: 50, fallback });
    const server = http.createServer((req, res) => void door(req, res, String(req.url).slice(1), "PreToolUse"));
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    closing.push(() => new Promise((r) => server.close(() => r(undefined))));
    const at = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
    const post = async (/** @type {string} */ token, body = "{}") => {
      const r = await fetch(`${at}/${token}`, { method: "POST", body });
      return /** @type {[number, any]} */ ([r.status, await r.json()]);
    };
    assert.deepEqual(await post("nobody"), [200, fallback.answer], "no conversation holds it");
    const base = { conv: null, cwd: "", upstream: null, native: false, chain: null, turnId: null, graph: false, emit: null, hookFault: (/** @type {string} */ why) => void said.push(why) };
    ctx = { ...base, turn: { done: true }, hookAnswer: null };
    assert.deepEqual(await post("tok"), [200, fallback.answer], "no turn running");
    ctx = { ...base, turn: { done: false }, hookAnswer: async () => ({ decision: "deny", reason: "no" }) };
    assert.deepEqual(await post("tok"), [200, { decision: "deny", reason: "no" }], "the turn's own answer");
    ctx = { ...base, turn: { done: false }, hookAnswer: async () => ({}) };
    assert.deepEqual(await post("tok"), [200, {}], "the turn's `{}` stands: its own rules");
    ctx = { ...base, turn: { done: false }, hookAnswer: async () => {
      throw new Error("boom");
    } };
    assert.deepEqual(await post("tok"), [200, fallback.answer], "a fault");
    // Past its time, the handle hears it as a hang-up: no card goes up for an answer nobody will send.
    /** @type {AbortSignal | null} */
    let heard = null;
    ctx = { ...base, turn: { done: false }, hookAnswer: (/** @type {string} */ _e, /** @type {any} */ _p, /** @type {any} */ o) => ((heard = o.signal), new Promise(() => {})) };
    assert.deepEqual(await post("tok"), [200, fallback.answer], "past its time");
    assert.equal(/** @type {AbortSignal | null} */ (heard)?.aborted, true, "its handle let go");
    // (fails before: yes — a body past its size, or no JSON, was a 413 or a 400, which Grok reads as its own rules)
    assert.deepEqual(await post("tok", "not json"), [200, fallback.answer], "a body that is no JSON");
    const small = createAgentHookDoor({ contextFor: () => ctx, server: () => ({ maxBodyBytes: 2048 }), answerMs: 50, fallback });
    const tight = http.createServer((req, res) => void small(req, res, String(req.url).slice(1), "PreToolUse"));
    await new Promise((r) => tight.listen(0, "127.0.0.1", () => r(undefined)));
    closing.push(() => new Promise((r) => tight.close(() => r(undefined))));
    const big = await fetch(`http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (tight.address()).port}/tok`, { method: "POST", body: JSON.stringify({ tool_input: { content: "x".repeat(5000) } }) });
    assert.deepEqual([big.status, await big.json()], [200, fallback.answer], "a body past its size");
    assert.deepEqual(said, [
      "the agent's PreToolUse hook was answered with its ask: Filament's answer failed (boom)",
      "the agent's PreToolUse hook was answered with its ask: Filament's answer took past 0.05 s",
      "the agent's PreToolUse hook was answered with its ask: its body was no JSON",
      "the agent's PreToolUse hook was answered with its ask: its payload was past 2 KB, so it never reached the turn",
    ]);
  });

  test("the log says a hook's path by its door, never by its token", () => {
    assert.equal(pathShown(`/mcp/${TOKEN}/hooks/PreToolUse`), "/mcp/…");
    assert.equal(pathShown(`/mcp/ask/${TOKEN}`), "/mcp/…");
  });
});

describe("the token's live turn", () => {
  test("the bridge hands the door the running turn's own handle, none between turns, and says a fault once on that turn's record", async () => {
    const bridge = new AcpBridge({ log: () => {} });
    try {
      const answered = /** @type {string[]} */ ([]);
      const turn = new LiveTurn({ toolsAt: { chain: null, turn: null, graph: false, hookAnswer: async (event) => (answered.push(event), {}) } });
      // The turn's record's notes, as the bridge lays them on a turn it runs.
      const notes = /** @type {string[]} */ ([]);
      /** @type {any} */ (turn).notes = notes;
      bridge.convs.set("k", /** @type {any} */ ({ sessionId: "s1", cwd: "/w", upstreamId: "cc", mcpToken: "tok1" }));
      bridge.turns.set("s1", turn);
      const ctx = bridge.contextForMcpToken("tok1");
      assert.equal(typeof ctx?.hookAnswer, "function");
      assert.deepEqual(await ctx?.hookAnswer?.("PreToolUse", {}), {});
      assert.deepEqual(answered, ["PreToolUse"]);
      ctx?.hookFault?.("first");
      ctx?.hookFault?.("second");
      assert.deepEqual(notes, ["acp: first"], "once a turn");
      turn.finish({}, null);
      assert.equal(turn.toolsAt?.hookAnswer, undefined, "an ended turn keeps no handle");
      const later = bridge.contextForMcpToken("tok1");
      assert.deepEqual([later?.hookAnswer, later?.hookFault], [null, null], "between turns: none");
    } finally {
      bridge.shutdown();
    }
  });
});

describe("the session's options", () => {
  /**
   * One turn's plan for a Claude session at `version`. @param {string} version
   * @param {{ memoryWanted?: boolean, token?: string | null, mcpBase?: string | null, hooksRefused?: (url: string) => string | null, ownLifts?: Record<string, string>, ownTtl?: boolean, prior?: any, purpose?: string, toolsAt?: Record<string, any> }} [o]
   */
  const plan = (version, { memoryWanted = true, token = "tok", mcpBase = "http://127.0.0.1:20399", hooksRefused, ownLifts, ownTtl, prior, purpose, toolsAt = {} } = {}) => {
    const init = claudeInit(version);
    /** @type {string[]} */
    const notes = [];
    const p = planToolset({ acp: CLAUDE.acp, upstream: CLAUDE, proc: { initResult: init }, profile: readProfile(init, confirmedOf(CLAUDE)), turn: { bridge: "prompts", toolsAt, sessionPurpose: purpose }, prior, ownTtl, fullBridge: false, cwd: "/w", mcpBase, memoryWanted, existingToken: token, notes, ...(hooksRefused ? { hooksRefused } : {}), ...(ownLifts ? { ownLifts } : {}) });
    return { p, notes, settings: /** @type {any} */ (p.sessionMeta)._meta?.claudeCode?.options?.settings };
  };

  test("Claude cache preferences come from the launch, project, user and managed settings", () => {
    const env = { CLAUDE_CONFIG_DIR: "/home/me/.claude" };
    for (const name of ["CLAUDE_CODE_PROMPT_CACHE_TTL", "CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL", "FORCE_PROMPT_CACHING_5M", "ENABLE_PROMPT_CACHING_1H"]) {
      assert.equal(claudeSessionDefaults({ env: { ...env, [name]: "1" }, read: () => "{}" }).ownTtl, true);
    }
    for (const path of ["/p/.claude/settings.local.json", "/p/.claude/settings.json", "/home/me/.claude/settings.json", "/etc/claude-code/managed-settings.json"]) {
      for (const value of [{ promptCacheTtl: "1h" }, { subagentPromptCacheTtl: "5m" }, { env: { CLAUDE_CODE_PROMPT_CACHE_TTL: "1h" } }]) {
        const read = (/** @type {string} */ f) => JSON.stringify(f.replaceAll("\\", "/") === path ? value : {});
        assert.equal(claudeSessionDefaults({ cwd: "/p", env, platform: "linux", read }).ownTtl, true, path);
        assert.equal(claudeSessionDefaults({ cwd: "/p", env, platform: "linux", read, user: false }).ownTtl, !path.startsWith("/home/"));
      }
    }
  });

  test("Claude session cache defaults preserve warm choices and leave explicit preferences alone", () => {
    const ttl = (/** @type {any} */ options, version = "0.117.1") =>
      /** @type {any} */ (plan(version, options).p.sessionMeta)._meta?.claudeCode?.options?.env?.CLAUDE_CODE_PROMPT_CACHE_TTL;
    assert.equal(ttl({}), "1h");
    assert.equal(ttl({ purpose: "worker" }), "5m");
    assert.equal(ttl({ toolsAt: { by: { id: "sa_1" } } }), "5m");
    assert.equal(ttl({ purpose: "job" }), "5m");
    assert.equal(ttl({ ownTtl: true }), undefined);
    assert.equal(ttl({}, "0.92.0"), undefined);
    const prior = { lastUsed: Date.now(), opened: { sessionMeta: plan("0.117.1", { purpose: "worker" }).p.sessionMeta } };
    assert.equal(ttl({ prior }), "5m");
    const saved = kept({ ...prior, sessionId: "chat", upstreamId: "cc", turns: 2, cwd: "/w" });
    const restored = keptConversations(JSON.parse(JSON.stringify({ conversations: { chat: saved } }))).chat;
    assert.equal(ttl({ prior: restored }), "5m", "a resumed warm conversation retains its lifetime");
    assert.equal(ttl({ prior: { lastUsed: Date.now(), opened: { sessionMeta: {} } } }), undefined);
    assert.equal(ttl({ prior: { ...prior, lastUsed: Date.now() - 301000 } }), "1h");
  });

  test("a Claude session offered Filament's server carries a hook at each event under its MCP address; without the server, or on an adapter before the one read, none", () => {
    const { p, settings, notes } = plan(HOOKS_FROM);
    assert.equal(p.wantMcp, true);
    // (fails before: yes — t-agy-turn-hooks gave the door Antigravity's PreInvocation, and every Claude session's settings
    // a hook at that event, which Claude Code has none of)
    assert.deepEqual(Object.keys(settings.hooks), ["PreToolUse", "PostToolUse", "UserPromptSubmit", "Stop", "PreCompact"]);
    for (const event of CLAUDE_HOOK_EVENTS)
      assert.deepEqual(settings.hooks[event], [{ hooks: [{ type: "http", url: `http://127.0.0.1:20399/mcp/tok/hooks/${event}`, timeout: hookTimeoutS(event) }] }], "no matcher: every tool's calls");
    // (fails before: yes — every hook had HOOK_TIMEOUT_S, so a call waiting for the person's answer outran its hook)
    // (fails before: yes — k8: the person's own hooks after a call, as its turn would end and before a compaction ran
    // within the door's 10 s, where theirs may take 30 s and a plugin's a minute)
    assert.deepEqual(HOOK_EVENTS.map((e) => [e, hookTimeoutS(e)]), HOOK_EVENTS.map((e) => [e, e === "PreToolUse" ? 86_400 : e === "UserPromptSubmit" ? HOOK_TIMEOUT_S : HOOK_WORK_S]), "a day before a call, which may wait for the person; ten minutes where the person's own hooks run");
    assert.ok(!notes.some((n) => /hooks/.test(n)), notes.join("\n"));
    assert.equal(plan(HOOKS_FROM, { memoryWanted: false }).settings.hooks, undefined, "no server of Filament's offered: no token, no hooks");
    assert.equal(plan(HOOKS_FROM, { mcpBase: null, memoryWanted: false }).settings.hooks, undefined);
    const older = plan("0.92.0");
    assert.equal(older.settings.hooks, undefined);
    assert.ok(older.notes.includes(`acp: Claude Code's adapter is given none of Filament's hooks: it is older than ${HOOKS_FROM}, the one read taking them in a session's settings`), older.notes.join("\n"));
  });

  // (fails before: yes — k10: Claude Code 2.1.300 tells every model but Haiku of a stretch of steps with no words to the
  // person by itself, and Filament said its own beside it from t-coder-quiet on, so the model was told twice)
  test("a Claude session opens with Claude Code's own quiet-stretch reminder off, Filament's line reaching it by hook or steer; on an adapter before the one probed, its own stays", () => {
    const [name, off] = CLAUDE_OFF.quiet;
    const env = (/** @type {any} */ p) => p.sessionMeta._meta?.claudeCode?.options?.env || {};
    assert.equal(env(plan(HOOKS_FROM).p)[name], off);
    // (fails before: yes — the review of k10: the switch went only with Filament's hooks, and a session without them was
    // told by Claude Code and by Filament's line steered in)
    assert.equal(env(plan(HOOKS_FROM, { memoryWanted: false }).p)[name], off, "no server of Filament's offered: its line goes in as a queued prompt");
    assert.equal(env(plan(HOOKS_FROM, { mcpBase: null }).p)[name], off);
    assert.equal(env(plan("0.92.0").p)[name], undefined, "an adapter before the one probed");
    assert.deepEqual([readProfile(claudeInit("0.92.0"), confirmedOf(CLAUDE)).ownQuiet, readProfile(claudeInit("0.93.0"), confirmedOf(CLAUDE)).ownQuiet], [false, true]);
    assert.equal(readProfile(claudeInit("0.93.0"), confirmedOf({ type: "acp", acp: { command: "some-agent" } })).ownQuiet, false, "an agent the catalogue does not know: nothing was probed of it");
  });

  // (fails before: yes — u3-claude-idle: Claude's adapter from 0.101.0 compacts a session idle 54 minutes by itself, and
  // no session told it not to, so Filament held its updates below 0.101.0)
  test("a Claude session opens with its adapter's idle compaction off, from the version probed taking the setting; before it, no such setting", () => {
    assert.deepEqual(CLAUDE_IDLE_OFF, { idleCompaction: false });
    for (const version of ["0.106.0", "0.113.0"]) {
      assert.equal(plan(version).settings.idleCompaction, false, version);
      assert.equal(plan(version, { mcpBase: null, memoryWanted: false }).settings.idleCompaction, false, `${version}: with no server of Filament's too`);
    }
    assert.equal(plan("0.105.0").settings.idleCompaction, undefined, "an adapter that compacts whatever its settings say is handed none");
    assert.deepEqual(["0.105.0", "0.106.0"].map((v) => readProfile(claudeInit(v), confirmedOf(CLAUDE)).idleOff), [false, true]);
    assert.equal(readProfile(claudeInit("0.113.0"), confirmedOf({ type: "acp", acp: { command: "some-agent" } })).idleOff, false, "an agent the catalogue does not know");
  });

  // (fails before: yes — s6 g-claude: no Claude session was opened with the variable that lifts its cap on a tool's
  // description, and its tools were shaped to that cap)
  test("a Claude session opens with its description's caps lifted, the shape it is served by naming the lift; on an adapter before the one that takes a session's variables, neither", () => {
    const [name, value] = CLAUDE_LIFT.description;
    const env = (/** @type {any} */ p) => p.sessionMeta._meta?.claudeCode?.options?.env || {};
    const now = plan(HOOKS_FROM).p;
    assert.equal(env(now)[name], value);
    assert.deepEqual([now.shape, /** @type {any} */ (now.pending).shape], ["claude-code@0.93.0!description:env", "claude-code@0.93.0!description:env"], "the door shapes its tools as its session is opened");
    // The chat's servers at Filament's MCP door, each reached at an address naming the same shape, and the door's own.
    const chat = plan(HOOKS_FROM, { toolsAt: { mcp: [{ name: "notes", type: "http", url: `http://127.0.0.1:20399${CONNECTOR_PATH}notes` }], door: "c1" } }).p;
    const url = new URL(String(/** @type {any} */ (chat.mcpServers.find((/** @type {any} */ s) => s.name === "notes"))?.url));
    assert.deepEqual([url.searchParams.get("shape"), chat.door?.shape], ["claude-code@0.93.0!description:env", "claude-code@0.93.0!description:env"]);
    assert.equal(env(plan(HOOKS_FROM, { memoryWanted: false }).p)[name], value, "no server of Filament's offered: its own servers' tools are lifted too");
    const older = plan("0.92.0").p;
    assert.deepEqual([env(older)[name], older.shape], [undefined, "claude-code@0.93.0"], "an adapter whose session takes no variables: its tools held to the cap");
    // (fails before: yes — the review of g-claude: Claude Code lays its own settings' variables over a session's, so one
    // the person set stood over Filament's lift while its tools were shaped as lifted)
    const theirs = plan(HOOKS_FROM, { ownLifts: { [name]: "8000" } });
    assert.deepEqual([env(theirs.p)[name], theirs.p.shape], [undefined, "claude-code@0.93.0"], "the person's own value stands: its tools shaped to the cut its program makes without the lift");
    assert.ok(theirs.notes.includes(`acp: Claude Code's own settings set ${name}, which Claude Code lays over the variables Filament opens its session with: its tools are shaped to the cut its program makes without Filament's lift, the rest of a long description at Filament's door`), theirs.notes.join("\n"));
    assert.ok(!plan(HOOKS_FROM).notes.some((n) => n.includes(name)), "none set: nothing said");
    /** @param {Record<string, any>} files */
    const at = (files) => (/** @type {string} */ f) => {
      const k = f.replace(/\\/g, "/");
      if (!(k in files)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return JSON.stringify(files[k]);
    };
    const home = { CLAUDE_CONFIG_DIR: "/home/me/.claude" };
    const read = at({ "/p/.claude/settings.local.json": { env: { [name]: "8000" } }, "/home/me/.claude/settings.json": { env: { OTHER: "1" } } });
    assert.deepEqual(claudeSessionDefaults({ cwd: "/p", env: home, read, platform: "linux" }).ownLifts, { [name]: "8000" }, "read where Claude Code reads its settings");
    assert.deepEqual(claudeSessionDefaults({ cwd: "/q", env: home, read, platform: "linux" }).ownLifts, {});
    const own = at({ "/home/me/.claude/settings.json": { env: { [name]: 8000 } } });
    assert.deepEqual(claudeSessionDefaults({ cwd: "/q", env: home, read: own, platform: "linux" }).ownLifts, { [name]: "8000" }, "a value that is no string counts");
    assert.deepEqual(claudeSessionDefaults({ cwd: "/q", env: home, read: own, platform: "linux", user: false }).ownLifts, {}, "a session opened without the person's own settings reads none of theirs");
    assert.deepEqual(claudeSessionDefaults({ cwd: "/q", env: home, read: at({ "/etc/claude-code/managed-settings.json": { env: { [name]: "2000" } } }), platform: "linux", user: false }).ownLifts, { [name]: "2000" }, "their organization's managed file");
  });

  test("its options, the session's fingerprint, stay the same across turns at the same token, and move with a new one", () => {
    const optionsOf = (/** @type {any} */ p) => JSON.stringify(p.sessionMeta._meta.claudeCode.options);
    assert.equal(optionsOf(plan(HOOKS_FROM).p), optionsOf(plan(HOOKS_FROM).p));
    assert.notEqual(optionsOf(plan(HOOKS_FROM).p), optionsOf(plan(HOOKS_FROM, { token: "other" }).p));
  });

  test("where the person's own settings may keep the hooks from Claude Code, the record says why, naming no address", () => {
    const at = (/** @type {Record<string, any>} */ files, platform = "linux") =>
      claudeHooksRefused({ cwd: "/p", env: { CLAUDE_CONFIG_DIR: "/home/me/.claude" }, platform, read: (f) => {
        const k = f.replace(/\\/g, "/");
        if (!(k in files)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        return JSON.stringify(files[k]);
      } });
    const url = hookAddress("http://127.0.0.1:20399/mcp/tok", "PreToolUse");
    assert.equal(at({})(url), null, "nothing set: nothing refuses them");
    assert.equal(at({ "/home/me/.claude/settings.json": { disableAllHooks: true } })(url), "/home/me/.claude/settings.json sets disableAllHooks".replace(/\//g, process.platform === "win32" ? "\\" : "/"));
    assert.equal(at({ "/etc/claude-code/managed-settings.json": { allowManagedHooksOnly: true } })(url), `the organization's managed settings (${claudeManagedSettings("linux")}) allow only managed hooks (allowManagedHooksOnly)`);
    assert.equal(at({ "/home/me/.claude/settings.json": { allowManagedHooksOnly: true } })(url), null, "only managed settings say it");
    assert.match(String(at({ "/p/.claude/settings.json": { allowedHttpHookUrls: ["https://hooks.example.com/*"] } })(url)), /^allowedHttpHookUrls \(.*settings\.json\) names no address of Filament's hooks$/);
    assert.equal(at({ "/p/.claude/settings.json": { allowedHttpHookUrls: ["https://hooks.example.com/*"] }, "/home/me/.claude/settings.json": { allowedHttpHookUrls: ["http://127.0.0.1:*/mcp/*"] } })(url), null, "merged across the files");
    assert.equal(at({ "/p/.claude/settings.local.json": { allowedHttpHookUrls: ["*"] } })(url), null);
    assert.equal(claudeManagedSettings("win32"), "C:\\Program Files\\ClaudeCode\\managed-settings.json");
    assert.equal(claudeManagedSettings("darwin"), "/Library/Application Support/ClaudeCode/managed-settings.json");
    const { p, notes } = plan(HOOKS_FROM, { hooksRefused: () => "/p/.claude/settings.json sets disableAllHooks" });
    const said = notes.filter((n) => n.includes("may keep Filament's hooks"));
    assert.deepEqual(said, ["acp: Claude Code's own settings may keep Filament's hooks from reaching it: /p/.claude/settings.json sets disableAllHooks"]);
    assert.ok(!said[0].includes("tok"), "no token in the record");
    // (fails before: yes — the reviewer's of k2: only the record heard it; the person's objection was offered all the same)
    assert.equal(p.hooksOut, "/p/.claude/settings.json sets disableAllHooks", "the turn's steer offers no objection then");
    assert.equal(plan(HOOKS_FROM).p.hooksOut, null);
    assert.equal(plan(HOOKS_FROM, { memoryWanted: false, hooksRefused: () => "x" }).p.hooksOut, null, "no hooks given: none kept out");
  });

  test("the session's record on disk keeps no hook, as their addresses carry its token; opened again it is given them at its new token, the person's headers still last", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-hooks-kept-"));
    try {
      const stateFile = join(dir, "acp-sessions.json");
      const map = new SessionMap({ stateFile, log: () => {} });
      const settings = { attribution: { commit: "" }, hooks: claudeHooks("http://127.0.0.1:20399/mcp/secret0token"), env: { [CLAUDE_HEADERS_VAR]: "X-Mine: 1" } };
      map.set("one", /** @type {any} */ ({ sessionId: "s-one", upstreamId: "cc", cwd: dir, turns: 1, lastUsed: Date.now(), opened: { modelId: "m", mcpServers: [{ type: "http", name: "filament", url: "http://127.0.0.1:20399/mcp/secret0token", headers: [] }], sessionMeta: { _meta: { claudeCode: { options: { settings } } } } } }));
      await map.flush();
      assert.ok(!readFileSync(stateFile, "utf8").includes("secret0token"), "no token on disk");
      const again = new SessionMap({ stateFile, log: () => {} });
      again.load();
      const meta = /** @type {any} */ (again.get("one")).opened.sessionMeta;
      assert.deepEqual(meta._meta.claudeCode.options.settings, { attribution: { commit: "" } });
      // As the bridge's #openAgain gives them again: the hooks at the address its own server is given now, then the
      // person's headers as they stand.
      const opened = withSettingsHeaders(withSettingsHooks(meta, "http://127.0.0.1:20399/mcp/newtoken"), "X-Mine: 1");
      assert.deepEqual(Object.keys(opened._meta.claudeCode.options.settings), ["attribution", "hooks", "env"], "as a turn lays them, so its fingerprint is a turn's");
      assert.equal(opened._meta.claudeCode.options.settings.hooks.Stop[0].hooks[0].url, "http://127.0.0.1:20399/mcp/newtoken/hooks/Stop");
      assert.deepEqual(withSettingsHooks({ _meta: { claudeCode: { options: {} } } }, "http://x/mcp/t"), { _meta: { claudeCode: { options: {} } } }, "a session that takes no settings takes none");
    } finally {
      await removeDirs(dir);
    }
  });

  // (fails before: yes — the review of u3-claude-idle: a session whose record an adapter before 0.106.0 wrote was opened
  // again on a later one, for Filament's own compaction of it, with its idle compaction on)
  test("a session opened again from its record is given its adapter's idle compaction off where the adapter opening it takes that, in a turn's order", () => {
    const url = "http://127.0.0.1:20399/mcp/newtoken";
    const written = { _meta: { claudeCode: { options: { settings: { attribution: { commit: "" } } } } } };
    const opened = withSettingsHooks(withSettingsIdle(written, true), url);
    const turn = plan("0.113.0").settings;
    assert.deepEqual([Object.keys(opened._meta.claudeCode.options.settings), Object.keys(turn)], [["attribution", "idleCompaction", "hooks"], ["attribution", "idleCompaction", "hooks"]]);
    assert.equal(opened._meta.claudeCode.options.settings.idleCompaction, false);
    const headed = withSettingsHeaders(withSettingsHooks(withSettingsIdle(written, true), url), "X-Mine: 1");
    assert.deepEqual(Object.keys(headed._meta.claudeCode.options.settings), ["attribution", "idleCompaction", "hooks", "env"]);
    const back = withSettingsIdle(headed, false);
    assert.deepEqual(Object.keys(back._meta.claudeCode.options.settings), ["attribution", "hooks", "env"], "an adapter put back before 0.106.0 is handed none, as a turn hands it none");
    assert.deepEqual(withSettingsIdle({ _meta: { claudeCode: { options: {} } } }, true), { _meta: { claudeCode: { options: {} } } }, "a session that takes no settings takes none");
  });
});

describe("end to end, with Claude's fake adapter", () => {
  test("each hook a turn's Claude POSTs reaches the turn, is answered {}, and is counted on its record; the next turn at the same token opens nothing again", async () => {
    let calls = "";
    const t = await startApp({
      configure: (cfg, { dataDir }) => {
        calls = join(dataDir, "calls.jsonl");
        // Steering offers Filament's server to an outside client's turn: the session holds a token of Filament's.
        cfg.upstreams = [{ id: "cc", name: "cc", type: "acp", acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_CALLS: calls, FAKE_ACP_SESSION_CAPS: "resume,close" }, cwdDefault: dataDir, permissions: "allow-all", steering: true } }];
        cfg.routes = [{ match: "cc/*", upstream: "cc", upstreamModel: "{1}", enabled: true }];
      },
    });
    closing.push(() => t.stop());
    const conv = { "x-filament-conversation": "hooked" };
    /** @param {any[]} messages */
    const ask = async (messages) => {
      const seen = new Set((await t.records(20)).map((/** @type {any} */ x) => x.id));
      const r = await t.post("/v1/messages", { model: "cc/fake-a", max_tokens: 100, messages }, conv);
      assert.equal(r.status, 200, await r.clone().text());
      await r.text();
      return until(() => t.records(20).then((rs) => rs.find((/** @type {any} */ x) => !seen.has(x.id) && x.status !== "pending")), "the turn's record");
    };
    const rec = await ask([{ role: "user", content: "~hooked" }]);
    const hooks = lines(calls).filter((c) => c.method === "hook");
    assert.deepEqual(hooks.map((h) => [h.event, h.status, h.answer]), ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"].map((e) => [e, 200, "{}"]), JSON.stringify(hooks));
    assert.deepEqual(rec.acp?.hooks, { UserPromptSubmit: 1, PreToolUse: 1, PostToolUse: 1, Stop: 1 }, "each reached the turn");
    const [open] = lines(calls).filter((c) => c.method === "session/new");
    const token = String(open.mcpUrl).split("/").pop();
    assert.equal(open.settings?.hooks?.PreToolUse?.[0]?.hooks?.[0]?.url, `${open.mcpUrl}/hooks/PreToolUse`, "at the session's own MCP address");
    const second = await ask([{ role: "user", content: "~hooked" }, { role: "assistant", content: "Hooked." }, { role: "user", content: "~hooked again" }]);
    assert.deepEqual(lines(calls).filter((c) => /^session\/(new|resume|load)$/.test(c.method)).map((c) => c.method), ["session/new"], "the same options: nothing opened again");
    assert.deepEqual(second.acp?.hooks, { UserPromptSubmit: 1, PreToolUse: 1, PostToolUse: 1, Stop: 1 }, "the second turn's own");
    assert.ok(lines(calls).filter((c) => c.method === "hook").slice(4).every((h) => h.status === 200), "at the same token");
    assert.ok(!JSON.stringify(rec).includes(String(token)), "no token on the record");
  });

  test("a session opened again after a restart, outside a turn, is given its hooks at its new token", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-hooks-restart-"));
    const stateFile = join(dir, "acp-sessions.json");
    const calls = join(dir, "calls.jsonl");
    const up = { id: "cc", name: "cc", type: "acp", acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_CALLS: calls, FAKE_ACP_OWN_COMPACT: "1", FAKE_ACP_SESSION_CAPS: "resume,close" }, cwdDefault: dir, permissions: "allow-all", steering: true } };
    const MCP = "http://127.0.0.1:9";
    /** @param {AcpBridge} b @param {string} text */
    const say = (b, text) => b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: { model: "m", max_tokens: 100, messages: [{ role: "user", content: text }] }, conversationId: "chat", onEvent: () => {}, mcpBase: MCP, toolsAt: { chain: null, turn: null, graph: false } });
    const one = new AcpBridge(/** @type {any} */ ({ log: () => {}, stateFile }));
    /** @type {AcpBridge | null} */
    let two = null;
    try {
      const first = await say(one, "hello");
      await until(() => existsSync(stateFile) && readFileSync(stateFile, "utf8").includes(String(first.sessionId)), "the chat saved, for a restart to read");
      await one.shutdown();
      assert.ok(!readFileSync(stateFile, "utf8").includes("/hooks/"), "no hook on disk");
      two = new AcpBridge(/** @type {any} */ ({ log: () => {}, stateFile }));
      await two.compactOwn({ upstream: up, conversationId: "chat", keep: "", fork: false, record: () => 1 });
      const [open] = lines(calls).filter((c) => c.method === "session/new");
      const reopened = lines(calls).filter((c) => c.method === "session/resume").at(-1);
      assert.ok(reopened, "opened again outside a turn");
      const url = String(reopened.mcpUrl);
      assert.notEqual(url, open.mcpUrl, "at a new token");
      for (const event of CLAUDE_HOOK_EVENTS) assert.equal(reopened.settings?.hooks?.[event]?.[0]?.hooks?.[0]?.url, `${url}/hooks/${event}`, event);
      assert.equal(two.contextForMcpToken(url.split("/").pop())?.conv?.sessionId, first.sessionId, "the new token finds the session");
    } finally {
      one.shutdown();
      two?.shutdown();
      await removeDirs(dir);
    }
  });
});

// The hook before a call (k2): Claude Code's PreToolUse hook answered by the session's switch, the same judge its own ask
// meets, and by the turn — the person's objection, a sleep while a sub-agent of its own runs —, so Filament's words for
// what it decides reach Claude's model as the loop's reach its own: where Claude's ask carries none (its adapter says
// "User refused permission to run tool" whatever Filament answers, the trait `refusal.metaReachesModel`).
describe("the hook before a call, answered as Filament's loop answers its own calls (k2)", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */ let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */ let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-pre-tool-"));
  const folder = join(root, "project");
  const calls = join(root, "calls.jsonl");
  const gates = join(root, "gates");
  /** Where a cycle of the agent's own waits for its turn (`~hookopen`, the fake's FAKE_ACP_WAKE_GATE). */
  const wakeGates = join(root, "wake-gates");
  /** Where Filament's sub-agents hold: their model answers once it opens. */
  const sub = gate();
  /** Where a sub-agent launched by the agent with no hooks holds (`HOLDASK`): its own, so no test before opens it. */
  const subAsked = gate();
  /** What the agent with no hooks was prompted with. */
  const plainPrompts = join(root, "plain-prompts.jsonl");
  /** The door's held wait here, so a card left unanswered is handed over within a test (`overrides.agentHookHeldMs`). */
  const HELD_MS = 4000;
  before(async () => {
    mkdirSync(folder);
    mkdirSync(gates);
    mkdirSync(wakeGates);
    writeFileSync(join(folder, "README.md"), "hello agent\n");
    up = await fakeUpstream(async (call) => {
      const b = call.body || {};
      const said = (/** @type {string} */ text) => anthropicReply("", { model: String(b.model || ""), stop: "end_turn", blocks: [{ type: "text", text }], usage: { input_tokens: 5, output_tokens: 3 } });
      const asked = JSON.stringify(b.messages || []);
      if (asked.includes("HOLDASK")) await subAsked.promise;
      else if (asked.includes("HOLD")) await sub.promise;
      return said("SUB REPORT: a.txt");
    });
    shim = await startApp({
      memory: true,
      overrides: { agentHookHeldMs: HELD_MS },
      configure: (cfg) => {
        const env = { FAKE_ACP_CLAUDE: "1", FAKE_ACP_PRE_HOOK: "1", FAKE_ACP_CALLS: calls, FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SESSION_CAPS: "resume,close", FAKE_ACP_QUEUE_GATE: gates, FAKE_ACP_WAKE_GATE: wakeGates };
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "m-1": { input: 1, output: 1, contextTokens: 200000 } } },
          { id: "cc", name: "cc", type: "acp", acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env, cwdDefault: folder, permissions: "allow-all", hints: false } },
          // An ACP agent with no hooks, which asks before a command it runs (`~askbash`).
          { id: "plain", name: "plain", type: "acp", acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_LOG: plainPrompts }, cwdDefault: folder, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = [
          { match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "cc/*", upstream: "cc", upstreamModel: "{1}", enabled: true },
          { match: "plain/*", upstream: "plain", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
        cfg.memory.autopilot = { enabled: false };
      },
    });
  });
  after(async () => {
    sub.open();
    subAsked.open();
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  /**
   * A harness session on Claude — or `model` —, its switch at `mode`, in `cwd` (the project, else).
   * @param {string} mode @param {{ rules?: any[], more?: Record<string, unknown>, cwd?: string, model?: string }} [o]
   */
  const session = async (mode, { rules, more = {}, cwd = folder, model = "cc/fake-a" } = {}) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd, model, preset: "plain", settings: { loop: { permissions: mode, ...(rules ? { rules } : {}) }, ...more } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** The session's switch moved, as the page moves it. @param {string} id @param {string} mode */
  const setMode = async (id, mode) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { loop: { permissions: mode } } } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  /** `~queue`'s gates closed again: each test's steps wait for their own. */
  const fresh = () => {
    for (const g of ["q1", "q2", "q3", "end"]) rmSync(join(gates, g), { force: true });
  };
  /** @param {string} runId @param {Record<string, unknown>} body */
  const steer = (runId, body) => shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body });
  /** The run's meta. @param {string} runId */
  const runOf = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}`)).json()).run;
  /** A call's end on the run. @param {string} runId @param {string} id */
  const endOf = async (runId, id) => (await runEvents(runId)).find((e) => e.type === "tool-end" && e.id === id);
  /** What Filament answered the agents about their calls, newest first (`/api/acp/status`). */
  const permissionsSaid = async () => /** @type {any[]} */ ((await (await shim.api("/api/acp/status")).json()).permissions || []);
  /** `~queue`'s first step under way. @param {string} runId */
  const q1Began = (runId) => until(async () => (await runEvents(runId)).some((e) => e.type === "tool-start" && e.id === "q1"), "q1 to begin");
  /** A harness turn, as the page sends one. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { res, runId: String(res.headers.get("x-filament-request-id")) };
  };
  /** @param {string} runId @returns {Promise<any[]>} */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** The run's question, once it waits. @param {string} runId */
  const asked = (runId) => until(async () => (await runEvents(runId)).find((e) => e.type === "ask") || null, "the card");
  /** The page's Allow or Deny. @param {string} runId @param {string} ask @param {"allow" | "deny"} chosen @param {string} [words] */
  const permit = async (runId, ask, chosen, words = "") => {
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask, outcome: "answered", answers: { permission: { chosen: [chosen], ...(words ? { words } : {}) } } } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  /** The reply's words. @param {Response} res */
  const words = async (res) => {
    let said = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") said += data.delta?.text ?? "";
    return said;
  };
  /** Claude's hooks before a call since `from`, each answer read. @param {number} from */
  const preHooks = (from) => lines(calls).slice(from).filter((c) => c.method === "hook" && c.event === "PreToolUse").map((c) => ({ ...c, out: c.answer ? JSON.parse(c.answer)?.hookSpecificOutput ?? null : null }));
  /** The turn's record, once written. @param {string} runId */
  const record = (runId) => until(async () => ((await shim.record(runId))?.acp?.run ? shim.record(runId) : null), "the record");

  // (fails before: yes — the hook was answered {} and Claude asked as ever: its model read "User refused permission to
  // run tool", never why nor what to do instead)
  test("Read-only and a deny rule: Claude's model reads the loop's own refusal, its hook's deny, and its own ask never comes", async () => {
    let from = lines(calls).length;
    const ro = await turn(await session("read-only"), "~permbash");
    assert.match(await words(ro.res), /permbash: hook-deny/, "refused at its hook, never asked");
    const [hook] = preHooks(from);
    assert.equal(hook.out?.permissionDecision, "deny");
    assert.match(hook.out.permissionDecisionReason, /^Not run: this session is read-only\b/);
    assert.equal((await runEvents(ro.runId)).some((e) => e.type === "ask"), false, "nobody was asked");
    // (fails before: yes — the reviewer's of k2: the call ended as a plain failure, its refusal in no log, where one its
    // ask's answer kept from running ends as not run, with its reason, said in the permission log)
    const end = await endOf(ro.runId, "cb1");
    assert.equal(end?.refused, true, JSON.stringify(end));
    assert.match(String(end.reason), /read-only/);
    assert.ok((await permissionsSaid()).some((p) => p.upstream === "cc" && p.decision === "deny" && /^the session's switch \(read-only\): refused, at its pre-tool hook$/.test(p.policy) && p.kind === "execute"), JSON.stringify(await permissionsSaid()));
    from = lines(calls).length;
    const ruled = await turn(await session("auto", { rules: [{ tool: "bash", pattern: "rm *", verdict: "deny" }] }), "~permbash");
    assert.match(await words(ruled.res), /permbash: hook-deny/);
    const [byRule] = preHooks(from);
    assert.equal(byRule.out?.permissionDecision, "deny");
    assert.match(byRule.out.permissionDecisionReason, /^Not run: .*bash\(rm \*\)/, byRule.out.permissionDecisionReason);
    from = lines(calls).length;
    const reads = await turn(await session("read-only"), "~permbash ls");
    assert.match(await words(reads.res), /permbash: allow-once/, "a command that only reads stays Claude's to run, as before");
    assert.deepEqual(preHooks(from).map((h) => h.answer), ["{}"]);
  });

  // (fails before: yes — the card came from Claude's own ask, and a Deny reached its model as "User refused permission to
  // run tool" while the page sent the person's words after it as their next message)
  test("the person's Deny on the card the hook holds reaches Claude's model in their words; Allow is left to Claude's own ask, which the same card answers", async () => {
    const id = await session("ask");
    let from = lines(calls).length;
    const no = await turn(id, "~permbash");
    const ask = await asked(no.runId);
    assert.equal(ask.form.judged.hears, true, "the agent hears the answer's words with its refusal: the page sends them nowhere else");
    await permit(no.runId, ask.id, "deny", "keep the build");
    assert.match(await words(no.res), /permbash: hook-deny/);
    assert.equal(preHooks(from)[0].out?.permissionDecisionReason, 'Not run: the developer declined — "keep the build". Weigh that before proposing it again.');
    assert.equal((await endOf(no.runId, "cb1"))?.declined, true, "not run: the person declined it");
    from = lines(calls).length;
    const yes = await turn(id, "~permbash");
    await permit(yes.runId, (await asked(yes.runId)).id, "allow");
    assert.match(await words(yes.res), /permbash: allow-once/, "Claude's own ask, answered by the person's yes at its hook");
    // (fails before: yes — the reviewer's of k2: a yes was the hook's allow, which may overrule the person's own Claude
    // settings, their deny rules among them)
    assert.deepEqual(preHooks(from).map((h) => h.answer), ["{}"], "nothing decided at the hook: Claude's own settings judge it");
    assert.equal((await runEvents(yes.runId)).filter((e) => e.type === "ask").length, 1, "asked once");
  });

  // (fails before: yes — the reviewer's of k2: the switch's run was the hook's allow)
  test("a call the switch runs is left to Claude's own settings at its hook; its own ask takes the switch's run, with no card", async () => {
    const from = lines(calls).length;
    const t = await turn(await session("auto"), "~permbash");
    assert.match(await words(t.res), /permbash: allow-once/);
    assert.deepEqual(preHooks(from).map((h) => h.answer), ["{}"]);
    assert.equal((await runEvents(t.runId)).some((e) => e.type === "ask"), false, "nobody was asked");
  });

  // (fails before: yes — nobody's no went to Claude's ask as a bare reject, its words lost)
  test("a turn sent with nobody to ask: the call is refused in the loop's words for it", async () => {
    const from = lines(calls).length;
    // Sent as a replay sends one: unattended, with no page following its run.
    const r = await shim.api(`/api/sessions/${encodeURIComponent(await session("ask"))}/turns`, { method: "POST", body: { content: "~permbash", stream: false, unattended: true } });
    assert.equal(r.status, 200);
    assert.match((await r.json()).content.map((/** @type {any} */ b) => b.text || "").join(""), /permbash: hook-deny/);
    assert.match(preHooks(from)[0].out?.permissionDecisionReason, /^Not run: bash needs the developer's approval in this session, and this turn was sent with nobody at the page to ask\./);
  });

  // (fails before: yes — a coding agent's turn took no veto: the objection was refused at the mailbox, and Claude ran
  // the calls it had proposed)
  test("the person's objection refuses Claude's next call in their words, and the turn goes on", async () => {
    fresh();
    const id = await session("auto");
    const from = lines(calls).length;
    const t = await turn(id, "~queue3");
    await q1Began(t.runId);
    const steered = await steer(t.runId, { kind: "veto", text: "not that file", from: "chat", images: [{ name: "shot.png", mediaType: "image/png", data: "iVBORw0KGgo=" }] });
    assert.equal(steered.status, 200, await steered.clone().text());
    const veto = String((await steered.json()).message.id);
    writeFileSync(join(gates, "q1"), "");
    await until(() => preHooks(from).length >= 3, "q3's hook");
    writeFileSync(join(gates, "q3"), "");
    writeFileSync(join(gates, "end"), "");
    assert.match(await words(t.res), /done/, "the turn went on");
    const [first, second, third] = preHooks(from);
    assert.notEqual(first.out?.permissionDecision, "deny", "the call that ran before it stands");
    // (fails before: yes — the reviewer's of k2: its pictures were dropped, the words saying nothing of them)
    assert.equal(second.out?.permissionDecisionReason, 'Not run: the developer objected before it ran — "not that file", with a picture, which follows in a message of their own. Weigh that before proposing it again.');
    // (fails before: no — a guard: an objection is done with once the model moved on, a call of its next message runs)
    assert.equal(third.answer, "{}", "q3 came in the model's next message");
    // (fails before: yes — the reviewer's of k2: the veto was read as the hook took it, before its answer went; handed now,
    // it is read once the refusal reached Claude)
    const evs = await runEvents(t.runId);
    const sentAt = evs.findIndex((e) => e.type === "steer-sent" && e.ids?.includes(veto));
    const readAt = evs.findIndex((e) => e.type === "steer-read" && e.ids?.includes(veto));
    assert.ok(sentAt >= 0 && readAt > sentAt, JSON.stringify(evs.filter((e) => String(e.type).startsWith("steer"))));
    // (fails before: yes — the same: its pictures reached Claude nowhere)
    assert.ok(lines(calls).some((c) => c.method === "queued prompt" && c.images === 1 && c.words === objectionPictures(1)), "its picture followed, as a note's go");
    const rec = await record(t.runId);
    assert.ok((rec.priorChanges || []).some((/** @type {string} */ c) => /the developer objected to .* before they ran/.test(c)), JSON.stringify(rec.priorChanges));
  });

  // (fails before: yes — the reviewer's of k2: the veto was read as its hook took it, so one whose refusal never reached
  // Claude was lost — neither heard nor sent again)
  test("an objection whose refusal never reached Claude stays unread, for the turn's end to send it on", async () => {
    fresh();
    const id = await session("auto");
    const from = lines(calls).length;
    const t = await turn(id, "~queue ~hooklate q2");
    await q1Began(t.runId);
    const steered = await steer(t.runId, { kind: "veto", text: "not that file", from: "chat" });
    assert.equal(steered.status, 200, await steered.clone().text());
    const veto = String((await steered.json()).message.id);
    writeFileSync(join(gates, "q1"), "");
    await until(() => preHooks(from).length >= 2, "q2's hook");
    writeFileSync(join(gates, "q2"), "");
    writeFileSync(join(gates, "end"), "");
    await words(t.res);
    assert.ok(preHooks(from)[1].error, "q2's hook was hung up unanswered");
    await until(async () => (await runEvents(t.runId)).some((x) => x.type === "run-end"), "the run's end");
    const evs = await runEvents(t.runId);
    assert.ok(!evs.some((e) => e.type === "steer-read" && e.ids?.includes(veto)), "never read");
    assert.ok(evs.some((e) => e.type === "steer-unread" && e.ids?.includes(veto)), "unread at the run's end, for the page to send as the next message");
  });

  // (fails before: yes — the reviewer's of k2: the hook took the veto however the person's settings kept it from Claude;
  // s4r-ask: none was taken, though its asks and its turn's end could carry it)
  test("where the person's own Claude settings keep its hooks out, an objection waits for its asks instead, and one none took goes as its turn would end", async () => {
    fresh();
    const held = join(root, "held");
    mkdirSync(join(held, ".claude"), { recursive: true });
    writeFileSync(join(held, ".claude", "settings.json"), JSON.stringify({ disableAllHooks: true }));
    const from = lines(calls).length;
    const t = await turn(await session("auto", { cwd: held }), "~queue");
    let veto = "";
    try {
      await q1Began(t.runId);
      assert.equal((await runOf(t.runId)).meta.vetoes, true);
      const r = await steer(t.runId, { kind: "veto", text: "not that file", from: "chat" });
      assert.equal(r.status, 200, await r.clone().text());
      veto = String((await r.json()).message.id);
    } finally {
      // Its steps end whatever was found, so no step of its waits on the next test's gates.
      for (const g of ["q1", "q2", "end"]) writeFileSync(join(gates, g), "");
      await words(t.res);
    }
    assert.equal(preHooks(from).length, 0, "no hook of Filament's reached it");
    const evs = await runEvents(t.runId);
    assert.ok(evs.some((e) => e.type === "steer-read" && e.ids?.includes(veto)), "read once the prompt its turn's end sent reached it");
  });

  // (fails before: yes — the reviewer's of k2: the look at the hook took the switch's move, which no verdict then said)
  test("a move of the switch first seen at the hook is on the turn's record", async () => {
    fresh();
    const id = await session("auto");
    const from = lines(calls).length;
    const t = await turn(id, "~queue");
    await q1Began(t.runId);
    await setMode(id, "read-only");
    writeFileSync(join(gates, "q1"), "");
    await until(() => preHooks(from).length >= 2, "q2's hook");
    writeFileSync(join(gates, "end"), "");
    await words(t.res);
    assert.match(String(preHooks(from)[1].out?.permissionDecisionReason), /^Not run: this session is read-only\b/);
    const rec = await record(t.runId);
    assert.ok((rec.changes || []).includes("permission: the permission mode is read-only now (it was auto)"), JSON.stringify(rec.changes));
  });

  // (fails before: yes — Claude's shell sleep ran while the sub-agent it launched worked, delaying its report)
  test("a shell sleep while a sub-agent Claude launched runs is refused in the loop's words", async () => {
    const id = await session("auto", { more: { subagents: { pool: [{ model: "m-1", seats: 4 }] } } });
    const from = lines(calls).length;
    const t = await turn(id, `~mcpcall agent ${JSON.stringify({ description: "Map it", prompt: "HOLD: list the files", run_in_background: true })}`);
    await until(async () => (await runEvents(t.runId)).some((e) => e.type === "subagent-start"), "the launch");
    const steered = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "note", text: "~permbash sleep 30", from: "harness" } });
    assert.equal(steered.status, 200, await steered.clone().text());
    await until(() => preHooks(from).length >= 1, "the sleep's hook");
    sub.open();
    await words(t.res);
    assert.equal(preHooks(from)[0].out?.permissionDecisionReason, SLEEP_REFUSAL);
  });

  // (fails before: yes — s4r-ask: the turn's rules met the asks of Antigravity's alone; another agent's sleep ran while
  // the sub-agent it launched worked)
  test("an agent with no hook of Filament's before its calls: a shell sleep it asks to run while its sub-agent works is refused at its ask, its turn going on with the loop's words", async () => {
    const id = await session("auto", { model: "plain/fake-a", more: { subagents: { pool: [{ model: "m-1", seats: 4 }] } } });
    const from = lines(plainPrompts).length;
    const t = await turn(id, `~askbash sleep 30 ~mcpcall agent ${JSON.stringify({ description: "Map it", prompt: "HOLDASK: list the files", run_in_background: true })}`);
    await until(() => lines(plainPrompts).length - from >= 2, "the prompt that carried its turn on");
    subAsked.open();
    assert.match(await words(t.res), /askbash: reject-once/);
    const said = lines(plainPrompts).slice(from).map((l) => String(l.text));
    assert.ok(said[1].startsWith("[Filament: a call of yours was not run. Your tool said only that the user denied it;"), said[1]);
    assert.ok(said[1].includes(`: ${SLEEP_REFUSAL}\n`), said[1]);
  });

  // (fails before: yes — the review of s4r-ask: the turn's rules met a call at its ask save where the session's prompt
  // turn was given Filament's hook before a call, whichever turn that hook reached: a cycle of Claude's own whose hook
  // reached its turn met them again at its ask; one that took the prompt turn's flag met them nowhere where its hook came
  // before its turn opened)
  test("a cycle of Claude's own meets the turn's rules once a call: at its hook where that reached the cycle's turn, else at its ask", async () => {
    const acp = /** @type {any} */ (shim.app).acp;
    const upstream = /** @type {any} */ (shim.app).config.upstreams.find((/** @type {any} */ u) => u.id === "cc");
    const real = acp.onOwnCycle;
    /** The cycles Claude began by itself, taken here: the test opens their turns. @type {any[]} */
    const cycles = [];
    acp.onOwnCycle = (/** @type {any} */ c) => void cycles.push(c);
    /** A cycle's turn, whose rules say each call that reached them, at its hook or at its ask. @param {any} c */
    const listen = (c) => {
      const met = { hook: /** @type {string[]} */ ([]), ask: /** @type {string[]} */ ([]) };
      let open = false;
      const toolsAt = {
        hookAnswer: async (/** @type {string} */ event, /** @type {any} */ p) => {
          if (event === "PreToolUse") met.hook.push(String(p?.tool_name));
          return {};
        },
        askAnswer: async (/** @type {any} */ p) => {
          met.ask.push(String(p?.tool_name));
          return null;
        },
      };
      const permits = createAgentPermits({ rules: [], modeNow: () => /** @type {const} */ ("auto"), learned: null });
      const out = acp.listen({ upstream, sessionId: c.sessionId, onEvent: (/** @type {any} */ ev) => void (ev?.type === "session" && (open = true)), toolsAt, permits });
      return { met, out, opened: () => until(() => open || null, "the cycle's turn open") };
    };
    try {
      // Its hook comes before its turn opened: the door answers it, and its ask meets the rules.
      let from = lines(calls).length;
      await words((await turn(await session("auto"), "~wake-perm please")).res);
      const begun = await until(() => cycles.shift() || null, "the cycle");
      await until(() => preHooks(from).some((h) => h.tool === "Bash") || null, "its hook");
      const early = listen(begun);
      await early.out;
      assert.deepEqual(early.met, { hook: [], ask: ["Bash"] });
      // Its hook comes once its turn runs: the rules meet it there, and its ask is the switch's alone.
      from = lines(calls).length;
      await words((await turn(await session("auto"), "~wake-perm ~hookopen please")).res);
      const cycle = await until(() => cycles.shift() || null, "the cycle");
      const late = listen(cycle);
      await late.opened();
      writeFileSync(join(wakeGates, String(cycle.sessionId)), "");
      await late.out;
      assert.deepEqual(late.met, { hook: ["Bash"], ask: [] });
    } finally {
      acp.onOwnCycle = real;
    }
  });

  // (fails before: yes — there was no hold: the hook was answered {} at once, and a card left standing was never the
  // one Claude's own ask met)
  test("a card left unanswered as the hook's time runs out goes to Claude's own ask as it stands: asked once, its answer decides", async () => {
    const from = lines(calls).length;
    const t = await turn(await session("ask"), "~permbash");
    const ask = await asked(t.runId);
    await until(() => preHooks(from).some((h) => h.answer === "{}"), "the hook handed over", { timeoutMs: HELD_MS + 5000 });
    assert.deepEqual((await runEvents(t.runId)).filter((e) => e.type === "ask-handed").map((e) => [e.id, e.why]), [[ask.id, "ran out"]], "the run says the card was handed over");
    await permit(t.runId, ask.id, "allow");
    assert.match(await words(t.res), /permbash: allow-once/);
    assert.equal((await runEvents(t.runId)).filter((e) => e.type === "ask").length, 1, "never a second card");
    const rec = await record(t.runId);
    assert.ok((rec.changes || []).some((/** @type {string} */ c) => c.includes("was not answered within the pre-tool hook's")), JSON.stringify(rec.changes));
  });

  // (fails before: yes — the reviewer's of k2: the card went with the hook Claude hung up, and its own ask that followed
  // put a second card up, the answer to the first refused)
  test("a hook Claude hangs up while its card waits hands the card to Claude's own ask: asked once, answered by the same card", async () => {
    const from = lines(calls).length;
    const t = await turn(await session("ask"), "~permbash ~hangup");
    const ask = await asked(t.runId);
    await until(() => preHooks(from).some((h) => h.error), "the hook hung up");
    // Answered only once Filament heard the hang-up too, as its run says: answered before, the hook's own answer settles
    // it, as it should, and nothing was handed over (agent-hooks' race of 11-26 under load).
    const handed = await until(async () => (await runEvents(t.runId)).find((e) => e.type === "ask-handed" && e.id === ask.id), "Filament to hand the card over");
    assert.equal(handed.why, "hung up");
    await permit(t.runId, ask.id, "allow");
    assert.match(await words(t.res), /permbash: allow-once/);
    assert.equal((await runEvents(t.runId)).filter((e) => e.type === "ask").length, 1, "never a second card");
    const rec = await record(t.runId);
    assert.ok((rec.changes || []).some((/** @type {string} */ c) => c.includes("was not answered before cc hung its pre-tool hook up")), JSON.stringify(rec.changes));
  });

  // (fails before: yes — the reviewer's of k2: Claude's own ask took the Deny without its words, and the page, its card
  // saying the agent hears them, sent them nowhere)
  test("a Deny with words on a card the hook handed over goes to Claude as the person's next words", async () => {
    const from = lines(calls).length;
    const t = await turn(await session("ask"), "~permbash");
    const ask = await asked(t.runId);
    await until(() => preHooks(from).some((h) => h.answer === "{}"), "the hook handed over", { timeoutMs: HELD_MS + 5000 });
    // (fails before: yes — the second read of k2's fixes: the hand-over changed the card the run keeps, so a page opened
    // since read it as one whose agent hears no words and sent them too, beside the server)
    const shown = (await runEvents(t.runId)).find((e) => e.type === "ask");
    assert.equal(shown?.form?.judged?.hears, true, "a page reading the card now sends no words of its own");
    await permit(t.runId, ask.id, "deny", "keep the build");
    assert.match(await words(t.res), /permbash: reject/, "Claude's own ask took the Deny");
    const evs = await runEvents(t.runId);
    const told = evs.filter((e) => e.type === "steer" && e.kind === "note" && e.text === "keep the build");
    assert.deepEqual(told.map((e) => e.from), ["chat"], JSON.stringify(evs.filter((e) => String(e.type).startsWith("steer"))));
    assert.equal(evs.filter((e) => e.type === "ask").length, 1);
  });
});

describe("the door's held wait (k2)", () => {
  /** A door at `handle`, served, and a POST to it. @param {any} handle @param {{ answerMs?: number, heldMs?: number }} [o] */
  const served = async (handle, { answerMs = 50, heldMs = 400 } = {}) => {
    const said = /** @type {string[]} */ ([]);
    const door = createAgentHookDoor({
      contextFor: () => /** @type {any} */ ({ turn: { done: false }, hookAnswer: handle, hookFault: (/** @type {string} */ why) => void said.push(why) }),
      server: () => ({ maxBodyBytes: 1_000_000 }),
      answerMs,
      heldMs: () => heldMs,
    });
    const server = http.createServer((req, res) => void door(req, res, "tok", "PreToolUse"));
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    closing.push(() => new Promise((r) => server.close(() => r(undefined))));
    const url = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}/`;
    return { said, post: (/** @type {AbortSignal | undefined} */ signal = undefined) => fetch(url, { method: "POST", body: "{}", ...(signal ? { signal } : {}) }) };
  };

  // (fails before: yes — every answer had HOOK_ANSWER_MS, so a card waiting for the person was cut off and said a fault)
  test("a handle that holds the hook for the person has the held wait from then, and its answer goes back", async () => {
    const d = await served(async (/** @type {string} */ _e, /** @type {any} */ _p, /** @type {any} */ o) => (o.holding(), new Promise((r) => setTimeout(() => r({ ok: 1 }), 200))));
    assert.deepEqual(await (await d.post()).json(), { ok: 1 });
    assert.deepEqual(d.said, []);
    const late = await served(async (/** @type {string} */ _e, /** @type {any} */ _p, /** @type {any} */ o) => (o.holding(), new Promise(() => {})), { heldMs: 100 });
    assert.deepEqual(await (await late.post()).json(), {}, "never past the held wait: fail open");
    assert.deepEqual(late.said, ["the agent's PreToolUse hook was answered {} (carry on): Filament's answer took past 0.1 s"]);
  });

  // (fails before: yes — the handle never heard the agent hang up, and a card stayed up for a call Claude had let go of)
  test("the agent hanging the hook up reaches the handle, which takes its card down", async () => {
    let downs = 0;
    const d = await served(async (/** @type {string} */ _e, /** @type {any} */ _p, /** @type {any} */ o) => (o.holding(), new Promise((r) => o.signal.addEventListener("abort", () => (downs++, r({}))))), { heldMs: 10_000 });
    const hang = new AbortController();
    const posted = d.post(hang.signal).catch(() => null);
    await new Promise((r) => setTimeout(r, 100));
    hang.abort();
    await posted;
    await until(() => downs === 1, "the hang-up heard");
  });

  // (fails before: yes — the reviewer's of k2: the handle never heard whether its answer went, so what it marked done for
  // it — the person's objection read — was done for an answer the agent never had)
  test("the handle hears whether its own answer reached the agent: yes once written; no for a hang-up, or {} said in its place", async () => {
    /** @type {boolean[]} */
    const heard = [];
    const hears = (/** @type {any} */ o) => void o.sent.then((/** @type {boolean} */ ok) => heard.push(ok));
    const d = await served(async (/** @type {string} */ _e, /** @type {any} */ _p, /** @type {any} */ o) => (hears(o), { ok: 1 }));
    assert.deepEqual(await (await d.post()).json(), { ok: 1 });
    await until(() => heard.length === 1, "written");
    const h = await served(async (/** @type {string} */ _e, /** @type {any} */ _p, /** @type {any} */ o) => (hears(o), o.holding(), new Promise((r) => o.signal.addEventListener("abort", () => setTimeout(() => r({ late: 1 }), 20)))), { heldMs: 10_000 });
    const hang = new AbortController();
    const posted = h.post(hang.signal).catch(() => null);
    await new Promise((r) => setTimeout(r, 100));
    hang.abort();
    await posted;
    await until(() => heard.length === 2, "hung up");
    const late = await served(async (/** @type {string} */ _e, /** @type {any} */ _p, /** @type {any} */ o) => (hears(o), new Promise(() => {})));
    assert.deepEqual(await (await late.post()).json(), {});
    await until(() => heard.length === 3, "{} in its place");
    assert.deepEqual(heard, [true, false, false]);
  });

  // (fails before: no — a guard: the held wait keeps the door's fail-open on a fault)
  test("a handle that fails while it holds the hook is answered {}, said once", async () => {
    const d = await served(async (/** @type {string} */ _e, /** @type {any} */ _p, /** @type {any} */ o) => {
      o.holding();
      throw new Error("boom");
    });
    assert.deepEqual(await (await d.post()).json(), {});
    assert.deepEqual(d.said, ["the agent's PreToolUse hook was answered {} (carry on): Filament's answer failed (boom)"]);
  });
});

describe("Claude's call as its hook before it names it (k2)", () => {
  // (fails before: yes — nothing read a hook's payload as the call Claude's ask names)
  test("each tool's call as its adapter announces it; none for what its adapter answers itself", () => {
    const of = (/** @type {string} */ tool_name, /** @type {any} */ tool_input) => claudeHookCall({ tool_name, tool_input, tool_use_id: "t1" });
    assert.deepEqual(of("Bash", { command: "rm -rf build", description: "Clean" }), { toolCallId: "t1", name: "Bash", kind: "execute", title: "Clean", rawInput: { command: "rm -rf build", description: "Clean" }, locations: [], content: [] });
    assert.deepEqual(of("Edit", { file_path: "/w/a.txt", old_string: "a", new_string: "b" })?.content, [{ type: "diff", path: "/w/a.txt", oldText: "a", newText: "b" }]);
    assert.deepEqual(of("Write", { file_path: "/w/n.md", content: "x" })?.content, [{ type: "diff", path: "/w/n.md", oldText: null, newText: "x" }]);
    assert.deepEqual([of("Read", { file_path: "/w/a.txt" })?.kind, of("Grep", { pattern: "x" })?.kind, of("WebFetch", { url: "u" })?.kind, of("mcp__s__t", {})?.kind], ["read", "search", "fetch", "other"]);
    assert.deepEqual([of("AskUserQuestion", {}), of("ExitPlanMode", {}), of("Task", {}), claudeHookCall({ tool_name: "Bash" })], [null, null, null, null]);
  });
});

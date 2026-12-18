// @ts-check
// The tools the person switched off for a chat (`loop.tools`), for a coding agent as for the loop (k13, the parity
// contract's SS-28): Claude Code's own that a switch stands for are held back as its session opens (`disallowedTools`),
// Filament's checklist goes with the loop's plan, and the agent's standing context names what its session is opened
// without — only that, never one it still has. A flip that opens the session again asks first, as a server connected
// does: no prompt cache is written anew unasked.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, startApp } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { CLAUDE_HELD_FOR, planToolset, toolsetMode } from "../src/adapters/agents/acp/toolset.js";
import { SessionMap } from "../src/adapters/agents/acp/sessions.js";
import { SESSION_ENV_FROM, readProfile } from "../src/adapters/agents/acp/profile.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { TOOLS_OFF_WORDS, handOffWords } from "../src/core/tools-off.js";
import { UPDATE_HEAD } from "../src/adapters/agents/context.js";
import { NODE } from "./helpers/runtime.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

// The answer an agent gives `initialize`, as far as the profile reads it: Claude's adapter, which takes Filament's
// session options (`_meta.claudeCode`), or another agent.
/** @param {boolean} claude */
const initOf = (claude) => ({
  protocolVersion: 1,
  agentCapabilities: {
    ...(claude ? { _meta: { claudeCode: { promptQueueing: true }, authStatus: {} } } : {}),
    promptCapabilities: { image: true, embeddedContext: true },
    mcpCapabilities: { http: true, sse: true },
    loadSession: true,
    sessionCapabilities: { close: {}, fork: {}, list: {}, resume: {} },
  },
  agentInfo: claude ? { name: "@agentclientprotocol/claude-agent-acp", title: "Claude Agent", version: SESSION_ENV_FROM } : { name: "other", title: "Other", version: "1.0.0" },
});

/** What a turn whose chat switched `off` off opens with. @param {boolean} claude @param {string[]} off @param {any} [acp] @param {string} [bridge] */
const planned = (claude, off, acp = {}, bridge = "prompts") => {
  const upstream = claude ? { id: "claude-code", acp: { command: "claude-agent-acp", ...acp } } : { id: "other", acp: { command: "other-agent", ...acp } };
  const init = initOf(claude);
  /** @type {string[]} */
  const notes = [];
  const p = planToolset({ acp: upstream.acp, upstream, proc: { initResult: init }, profile: readProfile(init, confirmedOf(upstream)), turn: { bridge, toolsAt: off.length ? { off } : {} }, fullBridge: false, cwd: "/w", mcpBase: "http://127.0.0.1:9", memoryWanted: false, graphWanted: true, existingToken: "tok", notes, relay: true });
  const options = /** @type {any} */ (p.sessionMeta)._meta?.claudeCode?.options || {};
  return { held: options.disallowedTools || [], env: options.env || {}, named: p.offNamed, pending: /** @type {any} */ (p.pending) };
};

describe("what a switched-off tool holds back as the session opens", () => {
  // (fails before: yes — k13: Claude Code kept its own Bash, Glob and TodoWrite whatever the chat switched off, and
  // Filament's checklist stood with the graph)
  test("Claude Code goes without its own tools the switches stand for, its background shells by their variable, and Filament's checklist with the plan; its context names them", () => {
    const off = planned(true, ["bash", "glob", "plan", "bash_output", "bash_kill"]);
    for (const t of ["Bash", "Glob", "TodoWrite", "TaskCreate", "TaskUpdate"]) assert.ok(off.held.includes(t), `${t}: ${off.held.join(", ")}`);
    assert.deepEqual(off.named, ["Bash", "Glob", "TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "Filament's checklist"], "named as the agent knows each, in the switches' order: its plan is its todo list and its task tools both");
    assert.equal(off.pending?.checklist, false, "its tool list goes without the checklist");
    // A shell's output and its end hold nothing back: Claude Code names those tools otherwise from one release to the next.
    assert.ok(!off.held.some((/** @type {string} */ t) => /Output|Kill|TaskStop/.test(t)), off.held.join(", "));
    const background = planned(true, ["bash_background"]);
    assert.equal(background.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, "1");
    assert.deepEqual(background.named, ["Bash's run_in_background (its background shells)"]);
    // Steering gives Filament's file tools beside Claude Code's: its own Edit and NotebookEdit go, and Filament's Edit is
    // kept from its list too (k18) — one name for both.
    const steering = planned(true, ["edit"], { steering: true });
    assert.ok(steering.held.includes("Edit") && steering.held.includes("NotebookEdit"), steering.held.join(", "));
    assert.deepEqual([steering.named, steering.pending?.handsOff], [["Edit", "NotebookEdit"], ["Edit"]]);
    // (fails before: yes — k18) Native mode: its own tools are off already, so nothing of them is held back for a switch;
    // Filament's hands are kept from its list, and named. Its question to the person, which it keeps, is held back.
    const native = planned(true, ["bash", "web_fetch", "ask"], { clientBridge: "native", nativeTools: true }, "native");
    assert.ok(!native.held.some((/** @type {string} */ t) => ["Bash", "WebFetch"].includes(t)) && native.held.includes("AskUserQuestion"), native.held.join(", "));
    assert.deepEqual([native.named, native.pending?.handsOff], [["AskUserQuestion", "Bash"], ["Bash"]]);
    assert.deepEqual(Object.keys(CLAUDE_HELD_FOR), ["read", "write", "edit", "bash", "powershell", "grep", "glob", "ask", "plan", "web_fetch", "web_search"]);
  });

  // (fails before: yes — the k18 review's finding 1: the record on disk forgot Filament's file tools kept from a session,
  // so after a restart its next turn read them as switched since, and opened it again asking nobody)
  test("Filament's file tools kept from a session are kept with its record across a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-hands-kept-"));
    try {
      const stateFile = join(dir, "acp-sessions.json");
      const map = new SessionMap({ stateFile, log: () => {} });
      map.set("one", /** @type {any} */ ({ sessionId: "s-one", upstreamId: "cc", cwd: dir, turns: 1, lastUsed: Date.now(), mcpNative: true, toolsHandsOff: "Bash,Grep", toolsOffNamed: ["Bash", "Grep"] }));
      map.set("two", /** @type {any} */ ({ sessionId: "s-two", upstreamId: "cc", cwd: dir, turns: 1, lastUsed: Date.now(), mcpNative: true, toolsHandsOff: "" }));
      await map.flush();
      const again = new SessionMap({ stateFile, log: () => {} });
      again.load();
      assert.deepEqual([again.get("one")?.toolsHandsOff, again.get("two")?.toolsHandsOff], ["Bash,Grep", undefined]);
    } finally {
      removeTreeSync(dir);
    }
  });

  // (fails before: yes — the k18 review's finding 2: the bridge read the session's old mode and the print the agent's
  // settings now) One reading of the mode for the plan, the bridge's flips and the print.
  test("the toolset's mode: native where the agent can switch its own tools off, steering beside them but never under off, either only where Filament's server reaches it", () => {
    const claude = { id: "claude-code", acp: { command: "claude-agent-acp" } };
    const other = { id: "other", acp: { command: "other-agent" } };
    const mode = (/** @type {any} */ u, /** @type {any} */ acp, /** @type {string} */ bridge, mcpHttpOk = true, relay = true) => {
      const m = toolsetMode({ acp: { ...u.acp, ...acp }, upstream: u, bridge, mcpHttpOk, relay });
      return [m.native, m.steering, m.hands];
    };
    assert.deepEqual(mode(claude, {}, "native"), [true, false, true]);
    assert.deepEqual(mode(other, {}, "native"), [false, false, false], "an agent that cannot switch its own off gets none in their place");
    assert.deepEqual(mode(other, { steering: true }, "prompts"), [false, true, true]);
    assert.deepEqual(mode(other, { steering: true }, "off"), [false, false, false], "off wins");
    assert.deepEqual(mode(claude, { steering: true }, "native"), [true, false, true], "native over steering");
    assert.deepEqual(mode(claude, {}, "native", false, false), [false, false, false], "no way to Filament's server: its own tools stay");
    assert.deepEqual(mode(claude, {}, "native", false, true), [true, false, true], "over stdio, through the relay");
  });

  // (fails before: no — held: what no switch asks moves nothing)
  test("nothing switched off holds nothing back and names nothing; another agent, which holds none of its own back, is told only of Filament's checklist", () => {
    const none = planned(true, []);
    assert.ok(!none.held.some((/** @type {string} */ t) => ["Bash", "Glob", "TodoWrite", "Read"].includes(t)), none.held.join(", "));
    assert.deepEqual([none.named, none.pending?.checklist], [[], undefined]);
    const other = planned(false, ["bash", "plan"]);
    assert.deepEqual([other.held, other.named, other.pending?.checklist], [[], ["Filament's checklist"], false], "its own Bash stays, so it is never named");
  });
});

describe("a Claude Code chat with tools switched off", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-tools-off-"));
  const projDir = join(root, "project");
  const calls = join(root, "calls.jsonl");
  const prompts = join(root, "prompts.jsonl");
  const seen = join(root, "seen.jsonl");
  before(async () => {
    mkdirSync(projDir);
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_CLAUDE: "1", FAKE_ACP_CLAUDE_VERSION: SESSION_ENV_FROM, FAKE_ACP_CALLS: calls, FAKE_ACP_LOG: prompts, FAKE_ACP_SESSION_CAPS: "resume,close" };
        cfg.upstreams = [
          { id: "own", name: "own", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          // Claude Code in native mode: its own tools off, Filament's file tools in their place.
          { id: "nat", name: "nat", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { ...env, FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SEEN: seen }, cwdDefault: projDir, permissions: "allow-all", hints: false, clientBridge: "native", nativeTools: true } },
        ];
        cfg.routes = [
          { match: "own/*", upstream: "own", upstreamModel: "{1}", enabled: true },
          { match: "nat/*", upstream: "nat", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });
  /** @param {string} id @param {string} content @param {boolean} [sendAsIs] */
  const send = async (id, content, sendAsIs = false) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, content, ...(sendAsIs ? { sendAsIs: true } : {}) } });
    return { status: r.status, body: /** @type {any} */ (await r.json().catch(() => null)) };
  };
  /** The session opens the fake was sent, oldest first. */
  const opens = () =>
    readFileSync(calls, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((c) => c.method === "session/new" || c.method === "session/resume" || c.method === "session/load");

  // (fails before: yes — k13: Claude Code's own Bash stood whatever the chat switched off, and nothing named it; a flip
  // would have opened the session again, its cache written anew, asking nobody)
  test("its session opens without Claude Code's Bash, its context names it; switching Glob off too asks first, and Send as it is opens it again without both, said ahead of the prompt", async () => {
    // The agent has started here before, as Claude Code's adapter: it said it holds its own tools back by name. (Before
    // that, its program's name says so; this one's, the fake's, is node's.)
    const first = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "own/fake-a", preset: "plain" } });
    assert.equal((await send(String((await first.json()).id), "hello")).status, 200);
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "own/fake-a", preset: "plain", settings: { loop: { tools: { bash: false } } } } });
    assert.equal(created.status, 200, await created.clone().text());
    const id = String((await created.json()).id);
    const before = opens().length;
    assert.equal((await send(id, "one")).status, 200);
    const [opened] = opens().slice(before);
    assert.equal(opened?.method, "session/new");
    assert.ok(opened.disallowed?.includes("Bash"), JSON.stringify(opened.disallowed));
    assert.ok(String(opened.system).includes(`${TOOLS_OFF_WORDS} Bash.`), opened.system);
    // The chat grew past what the agent brings of its own (its first count, the share no way removes): making room first
    // would leave less, so the next message asks (X11).
    assert.equal((await send(id, "grew ~holds 40000")).status, 200);
    const patched = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { loop: { tools: { bash: false, glob: false } } } } });
    assert.equal(patched.status, 200, await patched.clone().text());
    const asked = await send(id, "two");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion;
    assert.deepEqual([q?.why, q?.changes], ["changed", ["tools switched off: glob"]]);
    assert.equal((await send(id, "two", true)).status, 200, "Send as it is goes");
    const again = opens().at(-1);
    assert.equal(again?.method, "session/resume", "the same session, opened again with its new options");
    assert.ok(again.disallowed?.includes("Bash") && again.disallowed?.includes("Glob"), JSON.stringify(again.disallowed));
    const said = readFileSync(prompts, "utf8");
    assert.ok(said.includes(UPDATE_HEAD) && said.includes(`${TOOLS_OFF_WORDS} Bash, Glob.`), said.slice(-2000));
    assert.equal((await send(id, "three")).status, 200, "nothing changed since: no question");
  });

  // (fails before: yes — the background shells' switch asked before the next message, with nothing to open again:
  // Filament's agent tool keeps Claude Code's background shells off already)
  test("its background shells switched off move none of its options: no question, the session stays, and the agent is told ahead of the prompt", async () => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "own/fake-a", preset: "plain" } });
    const id = String((await created.json()).id);
    assert.equal((await send(id, "shells on")).status, 200);
    const opened = opens().length;
    const patched = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { loop: { tools: { bash_background: false } } } } });
    assert.equal(patched.status, 200, await patched.clone().text());
    const r = await send(id, "shells off");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(opens().length, opened, "the session stays as it was opened");
    const told = String(readFileSync(prompts, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((p) => String(p.text).includes("shells off"))?.prompt);
    assert.ok(told.includes(UPDATE_HEAD) && told.includes(`${TOOLS_OFF_WORDS} Bash's run_in_background (its background shells).`), told.slice(0, 2000));
  });

  // (fails before: yes — k18: in native mode Filament's own Bash stood in the list and ran whatever the chat switched off,
  // and nothing named it; Claude Code's own Bash, off already, was held back for nothing)
  test("in native mode its session lists no Filament Bash, a call to it is refused, and its context names it; switching it on again asks first, and Send as it is opens it again with Bash", async () => {
    /** What the fake saw, of `what`. @param {string} what */
    const saw = (what) =>
      readFileSync(seen, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
        .filter((x) => x.what === what);
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "nat/fake-a", preset: "plain", settings: { loop: { permissions: "auto", tools: { bash: false } } } } });
    assert.equal(created.status, 200, await created.clone().text());
    const id = String((await created.json()).id);
    assert.equal((await send(id, `~mcpcall Bash ${JSON.stringify({ command: "echo hi" })}`)).status, 200);
    const opened = saw("open").at(-1);
    assert.equal(opened?.disableBuiltInTools, true, "native: its own tools are off");
    const listed = (opened?.tools || []).map((/** @type {any} */ t) => t.name);
    assert.ok(listed.includes("Read") && !listed.includes("Bash"), listed.join(", "));
    assert.ok(!opened?.claude?.disallowedTools.includes("Bash"), `its own Bash is off already: ${opened?.claude?.disallowedTools}`);
    assert.ok(String(opened?.system).includes(`${TOOLS_OFF_WORDS} Bash.`), opened?.system);
    const refused = saw("answer").at(-1);
    assert.deepEqual([refused?.tool, refused?.text], ["Bash", handOffWords("Bash")]);
    // Switched on again: its tool list moves, so the session is opened again, asking first — where making room first
    // would leave less (X11): the agent holds enough.
    assert.equal((await send(id, "holding ~holds 40000")).status, 200);
    const patched = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { loop: { tools: { bash: true } } } } });
    assert.equal(patched.status, 200, await patched.clone().text());
    const asked = await send(id, "two");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion;
    assert.deepEqual(q?.changes, ["tools switched on: bash"]);
    const before = opens().length;
    assert.equal((await send(id, `~mcpcall Bash ${JSON.stringify({ command: "echo hi" })}`, true)).status, 200, "Send as it is goes");
    assert.equal(opens().slice(before)[0]?.method, "session/resume", "the same session, opened again with Filament's Bash");
    const ran = saw("answer").at(-1);
    assert.equal(ran?.tool, "Bash");
    assert.match(String(ran?.text), /hi/, ran?.text);
  });
});

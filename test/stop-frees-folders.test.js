// @ts-check
// Filament's stop ends what it started before it says it is done (t-idle-eperm). On Windows a folder stays held while a
// process works in it: a stop that returned while a command or an agent's own command was still being ended left the
// folder it ran in unremovable for a moment, and whoever stopped Filament (a test's cleanup, the person deleting the
// folder) failed with EPERM.
// (fails before: yes — a command whose stop a chat's delete began had left the background shells' list, and Filament's
// stop waited on none such: under load idle-wake-live's cleanup failed with EPERM, 2 runs in 8, on the folder its
// Claude chat's command had run in. And the bridges' shutdown dropped their kills' promises, so an agent's own command
// in the chat's folder could outlive the stop.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AcpBridge } from "../src/acp.js";
import { disposeBackgroundShells, endChatShells, startCommandShell } from "../src/adapters/tools/hands.js";
import { KILL_MS, endsCarriedOut } from "../src/adapters/tools/kill-tree.js";
import { spawnTerminal } from "../src/adapters/terminal/pty.js";
import { runHook } from "../src/app/agent/hooks.js";
import { createTerminalService } from "../src/services/terminal.js";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const FAKE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-acp-agent.mjs");
/** An agent that works in `dir`. @param {string} dir */
const agentIn = (dir) => ({ id: "fake", name: "fake", type: "acp", acp: { command: NODE, args: [FAKE], modelSelection: "none", cwdDefault: dir, permissions: "allow-all" } });
const WAITS = `node -e "setTimeout(() => {}, 60000)"`;

test("a bridge's shutdown settles once its agents have ended: the folder one left a command running in is removable at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-agent-"));
  const bridge = new AcpBridge({ log: () => {} });
  try {
    const out = await bridge.run({ upstream: agentIn(dir), modelId: "auto", format: "anthropic", body: { model: "m", max_tokens: 50, messages: [{ role: "user", content: "~holdcmd" }] }, conversationId: "stop", onEvent: () => {} });
    assert.equal(out.stopReason, "end_turn");
    assert.equal(bridge.procs.size, 1, "its agent runs on after the turn");
    const ended = bridge.shutdown();
    assert.ok(ended instanceof Promise, "a stop has something to wait on");
    await ended;
    // No retries: a held folder throws.
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    await removeDirs(dir);
  }
});

test("Filament's stop ends the agents it ran before it returns: the chat's folder their command ran in is removable at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-chat-"));
  const up = await fakeUpstream(async () => anthropicReply("A title", { model: "m-1" }));
  const shim = await startApp({
    configure: (cfg) => {
      cfg.upstreams = [
        { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
        { id: "claude", name: "Claude Code", type: "acp", acp: { command: NODE, args: [FAKE], env: { FAKE_ACP_CLAUDE: "1" }, cwdDefault: dir, permissions: "allow-all", hints: false } },
      ];
      cfg.routes = [
        { match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true },
        { match: "claude/*", upstream: "claude", upstreamModel: "{1}", enabled: true },
      ];
      cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "auto", roots: [dir], readerModel: "" };
    },
  });
  let stopped = false;
  try {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: dir, model: "claude/haiku", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const r = await shim.api(`/api/sessions/${id}/turns`, { method: "POST", body: { content: "~holdcmd", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.ok(/** @type {any} */ (shim.app).acp.procs.size >= 1, "its agent runs on after the turn");
    stopped = true;
    await shim.stop();
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    if (!stopped) await shim.stop();
    await up.close();
    await removeDirs(dir);
  }
});

test("a command whose stop began before Filament's — its chat deleted — is waited for by it: its folder is removable at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-shell-"));
  try {
    startCommandShell(WAITS, dir, { session: "chat-gone", agent: null }, { onEnd: () => {} });
    // As the server's delete of a chat does: its stop begins, and nobody waits for it.
    void endChatShells("chat-gone");
    await disposeBackgroundShells();
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    await removeDirs(dir);
  }
});

test("a terminal Filament runs for an agent ends with the bridge's shutdown, which waits for it: the folder it ran in is removable at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-term-"));
  const bridge = new AcpBridge({ log: () => {} });
  try {
    const out = await bridge.run({ upstream: agentIn(dir), modelId: "auto", format: "anthropic", body: { model: "m", max_tokens: 50, messages: [{ role: "user", content: "~holdterm" }] }, conversationId: "term", onEvent: () => {} });
    assert.equal(out.stopReason, "end_turn");
    const [p] = /** @type {any[]} */ ([...bridge.procs.values()]);
    assert.equal(p.terminals.size, 1, "its terminal runs on after the turn");
    await bridge.shutdown();
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    await removeDirs(dir);
  }
});

test("a terminal an agent asked for is not started once the agent has ended while it was judged: nobody would be left to end it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-term-late-"));
  const bridge = new AcpBridge({ log: () => {} });
  const b = /** @type {any} */ (bridge);
  let started = 0;
  const runTerminal = b.hands.runTerminal.bind(b.hands);
  b.hands.runTerminal = (/** @type {any[]} */ ...a) => (started++, runTerminal(...a));
  // As the agent ends while the person is asked about its command: the answer comes after its end.
  /** @type {Promise<void> | null} */
  let judged = null;
  b.permitLocal = () =>
    (judged = (async () => {
      const [p] = /** @type {any[]} */ ([...bridge.procs.values()]);
      await p.kill();
    })());
  try {
    await bridge.run({ upstream: agentIn(dir), modelId: "auto", format: "anthropic", body: { model: "m", max_tokens: 50, messages: [{ role: "user", content: "~holdterm" }] }, conversationId: "term-late", onEvent: () => {} }).catch(() => null);
    await until(() => (judged ? true : null), "its command judged");
    await judged;
    // What follows the judgement runs at once.
    await new Promise((r) => setImmediate(r));
    assert.equal(started, 0, "no terminal started for an agent that has ended");
    await bridge.shutdown();
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    await removeDirs(dir);
  }
});

test("an agent let go of while a turn runs on it is killed with the bridge's shutdown, which waits for it: the folder its command ran in is removable at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-letgo-"));
  const bridge = new AcpBridge({ log: () => {} });
  const upstream = agentIn(dir);
  /** @param {string} content */
  const turn = (content) => bridge.run({ upstream, modelId: "auto", format: "anthropic", body: { model: "m", max_tokens: 50, messages: [{ role: "user", content }] }, conversationId: "letgo", onEvent: () => {} });
  try {
    assert.equal((await turn("~holdcmd")).stopReason, "end_turn");
    const [p] = /** @type {any[]} */ ([...bridge.procs.values()]);
    const hung = turn("hang").catch(() => null);
    await until(() => bridge.runsOn(p) || null, "the second turn runs on it");
    // As a sign-in elsewhere lets it go: off the list, killed once its turn ends.
    bridge.letGo(upstream.id);
    assert.equal(p.retire, true);
    assert.equal(bridge.procs.size, 0);
    await bridge.shutdown();
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
    await hung;
  } finally {
    await removeDirs(dir);
  }
});

/** A program that waits a minute, as the terminal pane runs one. */
const PANE_PROGRAM = { file: NODE, args: ["-e", "setTimeout(() => {}, 60000)"], env: /** @type {Record<string, string>} */ ({ ...process.env }) };
/** The terminal service over the real PTY, its closing terminals' ends kept in `ends`. @param {Promise<void>[]} ends */
const paneService = (ends) =>
  createTerminalService({
    spawn: (o) => {
      const r = spawnTerminal(o);
      if (!r.ok) throw new Error(r.error);
      return r.pty;
    },
    ending: (end) => void ends.push(end),
    endMs: 5_000,
  });

test("the terminal pane's shells end with Filament's stop, which waits for them: the folder one ran in is removable at once", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-pane-"));
  /** @type {Promise<void>[]} */
  const ends = [];
  const terminal = paneService(ends);
  try {
    try {
      terminal.create({ cwd: dir, program: PANE_PROGRAM });
    } catch (/** @type {any} */ e) {
      return t.skip(`no PTY here: ${e?.message || e}`);
    }
    await new Promise((r) => setTimeout(r, 500));
    await terminal.stopAll();
    assert.equal(ends.length, 1, "its end was handed on");
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    await removeDirs(dir);
  }
});

test("a terminal the person closes hands its end on, for Filament's stop to wait on: once it settles, the folder it ran in is removable at once", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-closed-"));
  /** @type {Promise<void>[]} */
  const ends = [];
  const terminal = paneService(ends);
  try {
    /** @type {any} */
    let made;
    try {
      made = terminal.create({ cwd: dir, program: PANE_PROGRAM });
    } catch (/** @type {any} */ e) {
      return t.skip(`no PTY here: ${e?.message || e}`);
    }
    await new Promise((r) => setTimeout(r, 500));
    terminal.kill(made.id);
    assert.equal(ends.length, 1, "its end was handed on");
    await Promise.all(ends);
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    await removeDirs(dir);
  }
});

test("a hook past its time answers once its kill is carried out, not as its pipes close: the folder what it started ran in is removable at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-hook-"));
  // What it starts holds none of its pipes, so their close comes before the kill reaches it.
  const command = `node -e "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); setTimeout(() => {}, 60000)"`;
  try {
    const slow = await runHook({ on: "pre-tool", command, timeoutMs: 800 }, { event: "pre-tool", tool: "bash", input: { command: "ls" }, cwd: dir });
    assert.equal(slow.timedOut, true);
    // Its kill is no longer under way as it answers: what Filament began ending is all carried out by then, so the
    // wait settles before anything else runs. Its pipes' close, which comes first, answered while taskkill still ran.
    const idle = await Promise.race([endsCarriedOut(KILL_MS).then(() => true), new Promise((r) => setImmediate(() => r(false)))]);
    assert.equal(idle, true, "no end under way as the hook answers");
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    await removeDirs(dir);
  }
});

test("an agent whose kill began before the bridge's shutdown is waited for by it: the folder its command ran in is removable at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-again-"));
  const bridge = new AcpBridge({ log: () => {} });
  try {
    const out = await bridge.run({ upstream: agentIn(dir), modelId: "auto", format: "anthropic", body: { model: "m", max_tokens: 50, messages: [{ role: "user", content: "~holdcmd" }] }, conversationId: "again", onEvent: () => {} });
    assert.equal(out.stopReason, "end_turn");
    const [p] = /** @type {any[]} */ ([...bridge.procs.values()]);
    // As an idle sweep's or a turn's end's kill begins it, and nobody waits.
    void p.kill();
    await bridge.shutdown();
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    await removeDirs(dir);
  }
});

test("a kill begun before Filament's stop, of an agent off the bridge's list, is waited for by the stop: the chat's folder is removable at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-swept-"));
  const up = await fakeUpstream(async () => anthropicReply("A title", { model: "m-1" }));
  const shim = await startApp({
    configure: (cfg) => {
      cfg.upstreams = [
        { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
        { id: "claude", name: "Claude Code", type: "acp", acp: { command: NODE, args: [FAKE], env: { FAKE_ACP_CLAUDE: "1" }, cwdDefault: dir, permissions: "allow-all", hints: false } },
      ];
      cfg.routes = [
        { match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true },
        { match: "claude/*", upstream: "claude", upstreamModel: "{1}", enabled: true },
      ];
      cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "auto", roots: [dir], readerModel: "" };
    },
  });
  let stopped = false;
  try {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: dir, model: "claude/haiku", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const r = await shim.api(`/api/sessions/${id}/turns`, { method: "POST", body: { content: "~holdcmd", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    const acp = /** @type {any} */ (shim.app).acp;
    const [[key, p]] = /** @type {[string, any][]} */ ([...acp.procs]);
    // As the bridge's idle sweep does: off its list, its kill begun, nobody waiting.
    acp.procs.delete(key);
    void p.kill();
    stopped = true;
    await shim.stop();
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    if (!stopped) await shim.stop();
    await up.close();
    await removeDirs(dir);
  }
});

test("a shell of the terminal pane is among the ends Filament's stop waits for last: the folder it ran in is removable at once", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-panes-"));
  const shim = await startApp({ configure: (cfg) => void (cfg.agentLoop = { ...cfg.agentLoop, enabled: true, roots: [dir] }) });
  let stopped = false;
  try {
    const made = await shim.api("/api/terminal", { method: "POST", body: { cwd: dir } });
    if (made.status !== 200 && /PTY|node-pty/i.test(await made.clone().text())) return t.skip("no PTY here");
    assert.equal(made.status, 200, await made.clone().text());
    await new Promise((r) => setTimeout(r, 1000));
    stopped = true;
    await shim.stop();
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    if (!stopped) await shim.stop();
    await removeDirs(dir);
  }
});

// (fails before: yes — t-stop-loop: nothing cut a native turn's foreground command at Filament's stop, which only its
// turn's signal stops: it ran on past the stop, its folder held, until Filament's process ended)
test("a command the native loop runs as Filament stops ends with it: the chat's folder is removable at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-stop-loop-"));
  const started = join(dir, "started.txt");
  const command = `node -e "require('fs').writeFileSync('started.txt', '1'); setTimeout(() => {}, 60000)"`;
  const up = await fakeUpstream(async (call) => {
    if (call.kind !== "anthropic" || !call.body?.tools?.length) return anthropicReply("A title", { model: "m-1" });
    return anthropicReply("", { model: "m-1", stop: "tool_use", blocks: [{ type: "tool_use", id: "b-1", name: "bash", input: { command } }] });
  });
  const shim = await startApp({
    configure: (cfg) => {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
      cfg.routes = [{ match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "auto", roots: [dir], readerModel: "" };
    },
  });
  let stopped = false;
  try {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: dir, model: "m-1", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const r = await shim.api(`/api/sessions/${id}/turns`, { method: "POST", body: { content: "run it", stream: true, runEvents: true } });
    assert.equal(r.status, 200);
    void r.text().catch(() => {});
    await until(() => existsSync(started) || null, "its command runs", { timeoutMs: 30_000 });
    stopped = true;
    await shim.stop({ drainMs: 500 });
    rmSync(dir, { recursive: true, force: true });
    assert.equal(existsSync(dir), false);
  } finally {
    if (!stopped) await shim.stop();
    await up.close();
    await removeDirs(dir);
  }
});

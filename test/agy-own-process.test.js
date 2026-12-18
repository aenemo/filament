// @ts-check
// Antigravity's sessions share what their agy process holds, as probed offline on agy 1.5.22 (scripts/parity-probe.mjs
// `agySessions`, test/fixtures/agent-traits/antigravity-acp@1.5.22.json): before a call of any session every session's
// hooks folder runs, each judged by its own session's turn, and each session's system prompt names every other's
// folders. So each conversation of an agent the catalogue marks so (`sessionsShareProcess`) runs in a process of its
// own (acp/bridge.js `#procKey`), opened again there outside a turn too, and the idle sweep lets it go once its
// conversation holds no session there; any other agent's conversations share one, as before. But one agy session lives
// in one agy process: a conversation that goes on in a session another holds open — a `#id`, a `/resume`, a summary —
// goes to the process that holds it (`#homeOf`), as each process's copy would go on without the other's turns and save
// over them; and one that goes on in another session leaves it there, for a process of its own that holds no other
// conversation's session (`#procKey`'s `nth`). The fake plays the agent through a program named agy.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { COMPACTION_HEADER } from "../src/adapters/agents/compactions.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { FAKE_ACP_AGENT, copyFakeAcp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const quiet = () => {};
/** @param {string} text */
const bodyOf = (text) => ({ model: "m", max_tokens: 100, messages: [{ role: "user", content: text }] });
/** @param {string} file @returns {any[]} */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** The fake in `root` beside a program named `name`, as the catalogue knows the agent by it (an npm shim on Windows). @param {string} root @param {string} name */
const programNamed = (root, name) => {
  const at = join(root, name);
  mkdirSync(at, { recursive: true });
  if (process.platform === "win32") {
    copyFakeAcp(at);
    writeFileSync(join(at, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(at, `${name}.cmd`);
  }
  writeFileSync(join(at, name), `#!/bin/sh\nexec "${NODE}" "${FAKE_ACP_AGENT}" "$@"\n`);
  chmodSync(join(at, name), 0o755);
  return join(at, name);
};

// (fails before: yes — the catalogue said nothing of it, and every conversation of an upstream shared one process)
test("the catalogue marks Antigravity's sessions as sharing what its process holds, whichever of its programs runs; no other agent's", () => {
  for (const command of ["agy", "C:\\f\\agy.exe", "/f/antigravity", "C:\\f\\agy_acp_server.exe"]) assert.equal(confirmedOf({ type: "acp", acp: { command } }).sessionsShareProcess, true, command);
  for (const command of ["claude-agent-acp", "agent", "grok", "qodercli", "some-agent"]) assert.equal(confirmedOf({ type: "acp", acp: { command } }).sessionsShareProcess, false, command);
  assert.equal(confirmedOf({ type: "codex", acp: { command: "codex" } }).sessionsShareProcess, false);
});

describe("each conversation of Antigravity runs in an agy process of its own", () => {
  /** @type {string} */ let dir;
  /** @type {string} */ let agy;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "filament-agy-own-process-"));
    agy = programNamed(dir, "agy");
  });
  after(() => removeDirs(dir));

  /** Its sessions' capabilities as agy 1.5.22 declares them (the parity probe's `init`). */
  const CAPS = "additionalDirectories,close,list,load,resume";
  /** An upstream on the fake as agy, its calls in `<id>-calls.jsonl`. @param {string} id @param {Record<string, string>} [env] */
  const agyUpstream = (id, env = {}) => ({ id, name: "Antigravity", type: "acp", acp: { command: agy, args: [], env: { FAKE_ACP_CALLS: join(dir, `${id}-calls.jsonl`), FAKE_ACP_SESSION_CAPS: CAPS, ...env }, cwdDefault: dir, permissions: "allow-all" } });
  /** An upstream on the fake by its own name, which the catalogue knows no agent by. @param {string} id */
  const plainUpstream = (id) => ({ id, name: id, type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CALLS: join(dir, `${id}-calls.jsonl`), FAKE_ACP_SESSION_CAPS: CAPS }, cwdDefault: dir, permissions: "allow-all" } });
  /** A turn of conversation `chat`. @param {AcpBridge} b @param {any} upstream @param {string} chat @param {string} text */
  const say = (b, upstream, chat, text) => b.run({ upstream, modelId: "fake-a", format: "anthropic", body: bodyOf(text), conversationId: chat, signal: null, onEvent: () => {} });
  /** The conversation that holds a session. @param {AcpBridge} b @param {string} sessionId @returns {any} */
  const convOf = (b, sessionId) => [...b.convs.values()].find((c) => c.sessionId === sessionId);
  /** The process a conversation's session is open in. @param {AcpBridge} b @param {string} sessionId @returns {any} */
  const procOf = (b, sessionId) => b.procs.get(convOf(b, sessionId)?.procKey);
  const SUB = "subagent:sa_00000001";

  // (fails before: yes — the chat and its sub-agent opened their sessions in the one process of their upstream, where
  // agy ran both sessions' hooks before either's calls and named each one's folders to the other)
  test("a chat and a sub-agent run in two agy processes, keyed by no words of the chat's; the chat's next turn goes on in its own; a sign-in's let-go reaches both", async () => {
    const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
    const up = agyUpstream("agy-two");
    const calls = join(dir, "agy-two-calls.jsonl");
    try {
      const chat = await say(b, up, "chat", "hello");
      const sub = await say(b, up, SUB, "look into it");
      const opened = lines(calls).filter((c) => c.method === "session/new");
      assert.deepEqual(opened.map((c) => c.sessionId), [chat.sessionId, sub.sessionId]);
      assert.notEqual(opened[0].pid, opened[1].pid, "each session opened in an agy process of its own");
      assert.equal(b.procs.size, 2);
      const [mine, its] = [procOf(b, chat.sessionId), procOf(b, sub.sessionId)];
      assert.ok(mine && its && mine !== its, "each conversation holds its session in its own");
      for (const key of b.procs.keys()) assert.ok(key.startsWith("agy-two|") && !key.includes("chat") && !key.includes("sa_00000001"), `${key}: the upstream's, and the conversation by a hash alone`);
      const mark = lines(calls).length;
      const again = await say(b, up, "chat", "and again");
      assert.equal(again.sessionId, chat.sessionId);
      assert.deepEqual(lines(calls).slice(mark).filter((c) => /^session\/(new|resume|load|close)$/.test(c.method)), [], "neither opened again nor closed");
      assert.deepEqual([b.procs.size, procOf(b, chat.sessionId), mine.exited], [2, mine, false], "on in its own process");
      b.letGo(up.id);
      assert.equal(b.procs.size, 0);
      await until(() => mine.exited && its.exited, "both processes to end");
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: no — a guard: an agent the catalogue does not mark keeps one process for its upstream's conversations)
  test("an agent not so marked: two chats share its one process", async () => {
    const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
    const up = plainUpstream("plain-two");
    try {
      const one = await say(b, up, "chat", "hello");
      const two = await say(b, up, SUB, "look into it");
      const opened = lines(join(dir, "plain-two-calls.jsonl")).filter((c) => c.method === "session/new");
      assert.deepEqual(opened.map((c) => c.sessionId), [one.sessionId, two.sessionId]);
      assert.equal(opened[0].pid, opened[1].pid, "one process");
      assert.equal(b.procs.size, 1);
      assert.equal(procOf(b, one.sessionId), procOf(b, two.sessionId));
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the session a sub-agent's end let go of was opened again for a summary in the one process
  // every conversation of the upstream shared, beside the other chat's session)
  test("a session opened again outside a turn, for a summary, opens in its conversation's own process, beside no other's", async () => {
    const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
    const up = agyUpstream("agy-again");
    const calls = join(dir, "agy-again-calls.jsonl");
    try {
      const chat = await say(b, up, "chat", "hello");
      const other = await say(b, up, "other", "hello there");
      const [mine, its] = lines(calls).filter((c) => c.method === "session/new");
      const own = procOf(b, chat.sessionId);
      await b.restByRequest({ upstream: up, format: "anthropic", body: bodyOf("hello"), cwdHint: null, conversationId: "chat" });
      assert.equal(convOf(b, chat.sessionId).procKey, null, "let go of: no process holds it");
      await b.summarize({ upstream: up, conversationId: "chat", instruction: "Summarize the conversation." });
      const reopened = lines(calls).filter((c) => c.method === "session/resume" && c.sessionId === chat.sessionId);
      assert.equal(reopened.length, 1, JSON.stringify(lines(calls)));
      assert.equal(reopened[0].pid, mine.pid, "in the process its session was first opened in");
      assert.notEqual(reopened[0].pid, its.pid, "not in the other conversation's");
      assert.deepEqual([procOf(b, chat.sessionId), b.procs.size], [own, 2], "its own, and no other started");
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: yes — the sub-agent's session closed as its exchange ended, and its process, the chat's too, ran on)
  test("the idle sweep lets a conversation's own process go once it holds no session there; the chat's stays, and the sub-agent's follow-up opens its session again in a new one", async () => {
    const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
    const up = agyUpstream("agy-sweep");
    const calls = join(dir, "agy-sweep-calls.jsonl");
    try {
      const chat = await say(b, up, "chat", "hello");
      const sub = await say(b, up, SUB, "look into it");
      const [mine, its] = [procOf(b, chat.sessionId), procOf(b, sub.sessionId)];
      const key = convOf(b, sub.sessionId).procKey;
      b.sweep();
      assert.deepEqual([mine.exited, its.exited], [false, false], "each holds its conversation's session");
      await b.restByRequest({ upstream: up, format: "anthropic", body: bodyOf("look into it"), cwdHint: null, conversationId: SUB });
      assert.ok(lines(calls).some((c) => c.method === "session/close" && c.sessionId === sub.sessionId), "its session closed");
      b.sweep();
      assert.equal(its.exited, false, "not while it may still be saving the session it closed");
      b.sweep(Date.now() + 10_000);
      await until(() => its.exited, "the sub-agent's process to end");
      assert.deepEqual([mine.exited, b.procs.has(key), b.procs.size], [false, false, 1], "the chat's runs on");
      const next = await say(b, up, SUB, "and the rest");
      assert.equal(next.sessionId, sub.sessionId, "its session, opened again");
      const fresh = procOf(b, sub.sessionId);
      assert.ok(fresh && fresh !== its && fresh !== mine && fresh.key === key, "in a new process of its own, under its key");
    } finally {
      await b.shutdown();
    }
  });

  // (fails before: no — a guard: a process of a conversation's own holds nothing until its session opens, and a sweep
  // meanwhile must leave it to the turn that started it)
  test("a sweep while a conversation's first session opens leaves its process to the turn", async () => {
    const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
    const up = agyUpstream("agy-opening", { FAKE_ACP_SLOW_NEW_MS: "400" });
    try {
      const running = say(b, up, "chat", "hello");
      const p = await until(() => [...b.procs.values()][0], "its process to start");
      await until(() => p.initResult, "its handshake, its session asked for after it");
      b.sweep();
      assert.equal(p.exited, false);
      const out = await running;
      assert.equal(procOf(b, out.sessionId), p, "its session opened there");
    } finally {
      await b.shutdown();
    }
  });

  describe("one agy session lives in one agy process", () => {
    /** The agent as agy, with the sessions it lists to resume (the fake's `sess_old1`, `sess_old2`). @param {string} id */
    const listing = (id) => agyUpstream(id, { FAKE_ACP_ALLOW_LOAD: "1" });
    /**
     * A turn of conversation `chat` naming a session of the agent's by its id (`#id`).
     * @param {AcpBridge} b @param {any} upstream @param {string} chat @param {string} text @param {string} id
     */
    const resume = (b, upstream, chat, text, id) => b.run({ upstream, modelId: "fake-a", format: "anthropic", body: bodyOf(text), conversationId: chat, resumeSessionId: id, signal: null, onEvent: () => {} });
    /** Each open of a session, by its method and the pid that took it. @param {string} calls @param {string} id */
    const opensOf = (calls, id) => lines(calls).filter((c) => /^session\/(new|resume|load)$/.test(c.method) && c.sessionId === id);
    /** A conversation's record. @param {AcpBridge} b @param {any} upstream @param {string} chat @returns {any} */
    const chatOf = (b, upstream, chat) => b.peekByRequest({ upstream, format: "anthropic", body: bodyOf(""), cwdHint: null, conversationId: chat });
    /** @param {AcpBridge} b @param {any} upstream @param {string} chat */
    const rest = (b, upstream, chat) => b.restByRequest({ upstream, format: "anthropic", body: bodyOf(""), cwdHint: null, conversationId: chat });
    /** The agent as agy listing its sessions, whose resume fails for those `gate` names once it is there. @param {string} id @param {string} gate */
    const failing = (id, gate) => agyUpstream(id, { FAKE_ACP_ALLOW_LOAD: "1", FAKE_ACP_RESUME_FAIL_GATE: gate });
    /** What a turn opened, closed or opened again since `mark`. @param {string} calls @param {number} mark */
    const opensSince = (calls, mark) => lines(calls).slice(mark).filter((c) => /^session\/(new|resume|load|close)$/.test(c.method));

    // (a guard the mutation pass of rv9 asked for: a `#id` naming a session the chat left chose the turn's process for
    // that session, another chat's, which the turn held while its own session went back to its process)
    test("a #id naming a session the chat left, open now in another chat's process: the chat's turn goes on in its own, as chosen", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-left");
      /** A turn of `chat` naming `sess_old1`, on compaction `base`. @param {string} chat @param {string} text @param {number} base */
      const named = (chat, text, base) => b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf(text), headers: { [COMPACTION_HEADER]: String(base) }, conversationId: chat, resumeSessionId: "sess_old1", signal: null, onEvent: () => {} });
      try {
        await named("chat", "hello", 0);
        // Compacted, the chat goes on in a fresh session, leaving sess_old1, which another chat takes in.
        const fresh = await named("chat", "after the compaction", 1);
        await resume(b, up, "other", "hello", "sess_old1");
        assert.notEqual(procOf(b, "sess_old1")?.key, procOf(b, fresh.sessionId)?.key);
        const on = await named("chat", "and on", 1);
        assert.equal(on.sessionId, fresh.sessionId);
        assert.ok(on.notes.some((n) => n.includes("which this chat left for another")), on.notes.join("\n"));
        assert.ok(!on.notes.some((n) => /in the process chosen for it, not in the one chosen for/.test(n)), on.notes.join("\n"));
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the second conversation resumed the session in an agy process of its own, beside the first's
    // copy of it: each process's turns went on from its own copy and saved over the other's)
    test("a second conversation that resumes the first's session by its id resumes it in the first's process, and both go on there", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-same");
      const calls = join(dir, "agy-same-calls.jsonl");
      try {
        const one = await resume(b, up, "chat", "hello", "sess_old1");
        const two = await resume(b, up, "other", "hello there", "sess_old1");
        assert.deepEqual([one.sessionId, two.sessionId], ["sess_old1", "sess_old1"]);
        const opened = opensOf(calls, "sess_old1");
        assert.deepEqual(opened.map((c) => c.method), ["session/resume", "session/resume"]);
        assert.equal(opened[1].pid, opened[0].pid, "the second resumed it where the first holds it");
        assert.equal(b.procs.size, 1, "no process of the second's own");
        const p = procOf(b, "sess_old1");
        assert.deepEqual([chatOf(b, up, "chat").procKey, chatOf(b, up, "other").procKey], [p.key, p.key]);
        const mark = lines(calls).length;
        await say(b, up, "chat", "and on");
        await say(b, up, "other", "and on too");
        assert.deepEqual(lines(calls).slice(mark).filter((c) => /^session\/(new|resume|load|close)$/.test(c.method)), [], "each goes on in it as it stands");
        assert.deepEqual([b.procs.size, p.exited], [1, false]);
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the attach looked at the session in the upstream's process, a second copy of it, and the
    // chat's next turn resumed it in a third, its own)
    test("a `/resume` of a session another chat holds opens no copy of it to look at, and the chat's next turn goes on in it where that chat holds it", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-attach");
      const calls = join(dir, "agy-attach-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        const at = await b.attach({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf("hello there"), cwdHint: null, conversationId: "other", sessionId: "sess_old1" });
        assert.equal(at.ok, true, JSON.stringify(at));
        assert.equal(opensOf(calls, "sess_old1").length, 1, "not opened to look at");
        const two = await say(b, up, "other", "go on");
        assert.equal(two.sessionId, "sess_old1");
        const opened = opensOf(calls, "sess_old1");
        assert.equal(opened.length, 2);
        assert.equal(opened[1].pid, opened[0].pid, "opened in the one process that holds it");
        assert.equal(procOf(b, "sess_old1"), b.procs.get(chatOf(b, up, "other").procKey));
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the session a conversation let go of was opened again for its summary in that
    // conversation's own process, while the other held it open in its own)
    test("a summary of a conversation that let go of the session opens it where the other conversation still holds it", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-summary");
      const calls = join(dir, "agy-summary-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        await resume(b, up, "other", "hello there", "sess_old1");
        const p = procOf(b, "sess_old1");
        await rest(b, up, "other");
        assert.equal(chatOf(b, up, "other").procKey, null, "let go of by the one");
        assert.equal(lines(calls).filter((c) => c.method === "session/close").length, 0, "and still open for the other");
        const mark = lines(calls).length;
        await b.summarize({ upstream: up, conversationId: "other", instruction: "Summarize the conversation." });
        const reopened = lines(calls).slice(mark).filter((c) => /^session\/(new|resume|load)$/.test(c.method));
        assert.deepEqual(reopened.map((c) => [c.method, c.sessionId, c.pid]), [["session/resume", "sess_old1", opensOf(calls, "sess_old1")[0].pid]]);
        assert.deepEqual([b.procs.size, chatOf(b, up, "other").procKey], [1, p.key], "no process of its own");
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the second conversation held the session in a process of its own, so the first's process,
    // let go of, held nothing and went at the next sweep)
    test("the idle sweep keeps the process while another conversation holds the session there, and lets it go once none does", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-held");
      const calls = join(dir, "agy-held-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        await resume(b, up, "other", "hello there", "sess_old1");
        const p = procOf(b, "sess_old1");
        await rest(b, up, "chat");
        b.sweep(Date.now() + 10_000);
        assert.equal(p.exited, false, "the other holds the session there");
        await rest(b, up, "other");
        assert.ok(lines(calls).some((c) => c.method === "session/close" && c.sessionId === "sess_old1"), "closed once none holds it");
        b.sweep(Date.now() + 10_000);
        await until(() => p.exited, "the process to end");
        assert.equal(b.procs.size, 0);
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the chat's new session opened in its own process beside the other's session, whose hooks
    // agy ran before each of the chat's calls, until the other's next turn took its session away)
    test("the conversation whose own process holds the shared session goes on in another in a process of its own; the other goes on in the shared one where it is", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-leave");
      const calls = join(dir, "agy-leave-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        await resume(b, up, "other", "hello there", "sess_old1");
        assert.equal(new Set(opensOf(calls, "sess_old1").map((c) => c.pid)).size, 1, "one process holds it");
        const p = procOf(b, "sess_old1");
        const left = await resume(b, up, "chat", "on another", "sess_old2");
        assert.equal(left.sessionId, "sess_old2");
        assert.notEqual(opensOf(calls, "sess_old2")[0].pid, opensOf(calls, "sess_old1")[0].pid, "a pid of its own");
        assert.equal(lines(calls).filter((c) => c.method === "session/close").length, 0, "the shared one still open for the other");
        const its = b.procs.get(chatOf(b, up, "chat").procKey);
        assert.ok(its && its !== p && !its.exited);
        assert.equal(its.convKey, p.convKey, "the next of the chat's own: the one it leaves stays the other's");
        assert.deepEqual([chatOf(b, up, "other").procKey, b.procs.size], [p.key, 2]);
        const mark = lines(calls).length;
        await say(b, up, "other", "go on");
        await say(b, up, "chat", "and on");
        assert.deepEqual(lines(calls).slice(mark).filter((c) => /^session\/(new|resume|load|close)$/.test(c.method)), [], "each goes on where it is");
        assert.deepEqual([b.procs.size, procOf(b, "sess_old1"), procOf(b, "sess_old2")], [2, p, its]);
        await rest(b, up, "other");
        const after = lines(calls).length;
        await say(b, up, "chat", "and still");
        assert.deepEqual(lines(calls).slice(after).filter((c) => /^session\/(new|resume|load|close)$/.test(c.method)), [], "the chat's stays in its own, not the one the other left empty");
        b.sweep(Date.now() + 10_000);
        await until(() => p.exited, "the shared one's process to end once none holds it");
        assert.deepEqual([b.procs.size, its.exited], [1, false]);
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the second conversation held the session in a process of its own, and closed it there as
    // it left it)
    test("a conversation that leaves a session it shares in another's process opens the next in a process of its own, and the shared one stays open where it is", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-guest");
      const calls = join(dir, "agy-guest-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        await resume(b, up, "other", "hello there", "sess_old1");
        const p = procOf(b, "sess_old1");
        const left = await resume(b, up, "other", "on another", "sess_old2");
        assert.equal(left.sessionId, "sess_old2");
        assert.equal(lines(calls).filter((c) => c.method === "session/close").length, 0, "the shared one still open for the chat");
        assert.notEqual(opensOf(calls, "sess_old2")[0].pid, opensOf(calls, "sess_old1")[0].pid, "not beside the shared one");
        assert.deepEqual([chatOf(b, up, "chat").procKey, b.procs.size], [p.key, 2]);
        assert.equal(procOf(b, "sess_old2"), b.procs.get(chatOf(b, up, "other").procKey));
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the second conversation resumed the session in an agy process of its own)
    test("a `#id` that names the session by the title its agent gave it resumes it where another conversation holds it", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-titled");
      const calls = join(dir, "agy-titled-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        const two = await resume(b, up, "other", "hello there", "old chat");
        assert.equal(two.sessionId, "sess_old1");
        const opened = opensOf(calls, "sess_old1");
        assert.equal(opened.length, 2);
        assert.equal(opened[1].pid, opened[0].pid, "the second resumed it where the first holds it");
        assert.equal(b.procs.size, 1);
      } finally {
        await b.shutdown();
      }
    });

    /**
     * A harness turn of conversation `chat`, standing on the chat's compaction `base`, naming a session by its id where
     * `id` is given. @param {AcpBridge} b @param {any} upstream @param {string} chat @param {string} text @param {number} base @param {string} [id]
     */
    const standing = (b, upstream, chat, text, base, id) => b.run({ upstream, modelId: "fake-a", format: "anthropic", body: bodyOf(text), conversationId: chat, headers: { "x-filament-compaction": String(base) }, ...(id ? { resumeSessionId: id } : {}), signal: null, onEvent: () => {} });

    // (fails before: yes — its process was chosen for the session it had, where the other holds it: the fresh one opened
    // there, beside the other's, and moved to one of its own at the chat's next turn, its prompt written again)
    test("a conversation compacted since it went on in a session another holds opens its fresh session in a process of its own, where it goes on", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-fresh");
      const calls = join(dir, "agy-fresh-calls.jsonl");
      try {
        await standing(b, up, "chat", "hello", 0, "sess_old1");
        await standing(b, up, "other", "hello there", 0, "sess_old1");
        const p = procOf(b, "sess_old1");
        const fresh = await standing(b, up, "other", "after its compaction", 7);
        assert.notEqual(fresh.sessionId, "sess_old1");
        assert.notEqual(opensOf(calls, fresh.sessionId)[0]?.pid, opensOf(calls, "sess_old1")[0].pid, "not beside the other's");
        assert.deepEqual([chatOf(b, up, "chat").procKey, b.procs.size], [p.key, 2]);
        const mark = lines(calls).length;
        await standing(b, up, "other", "and on", 7);
        assert.deepEqual(lines(calls).slice(mark).filter((c) => /^session\/(new|resume|load|close)$/.test(c.method)), [], "it goes on where it opened");
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the `#id` chose a process of the chat's own, where the chat's session would have opened as a
    // second copy beside the one the other holds open; the chat let its session go for a new one instead)
    test("a `#id` its agent has none of leaves a chat in a session another holds open elsewhere going on in it there, never a second copy", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-nosuch");
      const calls = join(dir, "agy-nosuch-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        await resume(b, up, "other", "hello there", "sess_old1");
        const p = procOf(b, "sess_old1");
        const mark = lines(calls).length;
        const r = await resume(b, up, "other", "go on", "sess_nosuch");
        assert.equal(r.sessionId, "sess_old1", r.notes.join("\n"));
        assert.deepEqual(opensSince(calls, mark), [], "neither opened again nor closed: one copy of it");
        assert.ok(r.notes.some((/** @type {string} */ n) => n.startsWith("acp: session sess_old goes on in the process chosen for it")), r.notes.join("\n"));
        assert.deepEqual([chatOf(b, up, "chat").procKey, chatOf(b, up, "other").procKey], [p.key, p.key], "both go on in it where it is");
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the review sa_cbb3649e's: the session let go of, its process was chosen for a new one, and
    // the turn's `#id` resumed the session there, a second copy beside the one the other holds)
    test("a chat whose session is let go of after a refusal, its `#id` still naming it, goes on in it where the other holds it", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-refused");
      const calls = join(dir, "agy-refused-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        await resume(b, up, "other", "hello there", "sess_old1");
        // As the model's provider refusing its last turn leaves it: the chat's next turn lets the session go.
        chatOf(b, up, "other").refused = true;
        const r = await resume(b, up, "other", "go on", "sess_old1");
        assert.equal(r.sessionId, "sess_old1");
        assert.equal(new Set(opensOf(calls, "sess_old1").map((c) => c.pid)).size, 1, "one copy of it");
        assert.equal(b.procs.size, 1);
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the review sa_cbb3649e's: the words matched no title of Filament's records, so the process
    // was chosen as for a session no chat holds, and the agent's list found the other's session by its own title there:
    // a second copy)
    test("a `#id` that names the session by the title its agent's list gives it, which the record holding it names otherwise, resumes it where it is held", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-listed");
      const calls = join(dir, "agy-listed-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        // As a chat that named its session itself holds it: by a title of its own.
        chatOf(b, up, "chat").title = "the chat's own name for it";
        const two = await resume(b, up, "other", "hello there", "old chat");
        assert.equal(two.sessionId, "sess_old1", two.notes.join("\n"));
        assert.equal(new Set(opensOf(calls, "sess_old1").map((c) => c.pid)).size, 1, "one copy of it");
        assert.equal(b.procs.size, 1);
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the `#id` chose the process the other chat holds its session in, the resume failed there, and
    // the new session the chat started instead opened beside the other's, whose hooks agy ran before each of its calls)
    test("a `#id` whose session cannot be opened where another chat holds it starts the chat's new session in a process of its own", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const gate = join(dir, "agy-fallback-gate");
      const up = failing("agy-fallback", gate);
      const calls = join(dir, "agy-fallback-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        const p = procOf(b, "sess_old1");
        writeFileSync(gate, "sess_old1");
        const r = await resume(b, up, "other", "hello there", "sess_old1");
        assert.notEqual(r.sessionId, "sess_old1");
        assert.ok(r.notes.some((/** @type {string} */ n) => /^acp: could not resume session "sess_old1"/.test(n)), r.notes.join("\n"));
        assert.ok(r.notes.some((/** @type {string} */ n) => n.startsWith("acp: the new session opens in the process chosen for it, not in the one chosen for session sess_old as the turn began")), r.notes.join("\n"));
        assert.notEqual(opensOf(calls, r.sessionId)[0].pid, opensOf(calls, "sess_old1")[0].pid, "not beside the other's");
        assert.ok(procOf(b, r.sessionId) && procOf(b, r.sessionId) !== p);
        assert.deepEqual([chatOf(b, up, "chat").procKey, chatOf(b, up, "chat").sessionId, b.procs.size], [p.key, "sess_old1", 2], "the other's stays where it is");
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the chat's own session, open in its own process, was opened again in the one chosen for the
    // `#id`, beside the other chat's session, and closed where it lived)
    test("a `#id` whose session cannot be opened where another chat holds it leaves the chat going on in its own session where it lives", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const gate = join(dir, "agy-stays-gate");
      const up = failing("agy-stays", gate);
      const calls = join(dir, "agy-stays-calls.jsonl");
      try {
        const own = await say(b, up, "other", "hello");
        const q = procOf(b, own.sessionId);
        await resume(b, up, "chat", "hello", "sess_old1");
        const p = procOf(b, "sess_old1");
        assert.notEqual(p, q);
        writeFileSync(gate, "sess_old1");
        const mark = lines(calls).length;
        const r = await resume(b, up, "other", "go on there", "sess_old1");
        assert.equal(r.sessionId, own.sessionId, r.notes.join("\n"));
        assert.deepEqual(opensSince(calls, mark).map((c) => [c.method, c.sessionId]), [["session/resume", "sess_old1"]], "the resume that failed alone: its own goes on as it stands");
        assert.ok(r.notes.some((/** @type {string} */ n) => n.startsWith(`acp: session ${own.sessionId.slice(0, 8)} goes on in the process chosen for it`)), r.notes.join("\n"));
        assert.deepEqual([procOf(b, own.sessionId), procOf(b, "sess_old1"), b.procs.size], [q, p, 2]);
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the review sa_82f4e460's: the chat's own session, which another chat shares in the chat's
    // process, was taken for one open elsewhere as the `#id`'s process was not that one: the chat let it go for a new one)
    test("a `#id` that fails, or names nothing, leaves the chat going on in its own session where another chat shares it", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const gate = join(dir, "agy-shared-gate");
      const up = failing("agy-shared", gate);
      const calls = join(dir, "agy-shared-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old2");
        await resume(b, up, "other", "join it", "sess_old2");
        const q = procOf(b, "sess_old2");
        await resume(b, up, "third", "hello", "sess_old1");
        assert.notEqual(procOf(b, "sess_old1"), q);
        writeFileSync(gate, "sess_old1");
        const mark = lines(calls).length;
        const failed = await resume(b, up, "chat", "go on", "sess_old1");
        assert.equal(failed.sessionId, "sess_old2", failed.notes.join("\n"));
        const none = await resume(b, up, "chat", "and on", "sess_nosuch");
        assert.equal(none.sessionId, "sess_old2", none.notes.join("\n"));
        assert.deepEqual(opensSince(calls, mark).map((c) => [c.method, c.sessionId]), [["session/resume", "sess_old1"]], "the resume that failed alone: the shared one goes on as it stands");
        assert.deepEqual([chatOf(b, up, "chat").procKey, chatOf(b, up, "other").procKey, procOf(b, "sess_old2")], [q.key, q.key, q]);
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the review sa_82f4e460's: the turn left the process it was given, let go of by a sign-in as it
    // ran, for its own session's home, and nothing ended it: no turn ran on it any more, and none would)
    test("a process let go of while a turn ran on it ends once the turn's session opens in another", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const gate = join(dir, "agy-retire-gate");
      const hold = join(dir, "agy-retire-hold");
      mkdirSync(hold, { recursive: true });
      const up = agyUpstream("agy-retire", { FAKE_ACP_ALLOW_LOAD: "1", FAKE_ACP_RESUME_FAIL_GATE: gate, FAKE_ACP_HOLD_GATE: hold });
      try {
        const own = await say(b, up, "other", "hello");
        await resume(b, up, "chat", "hello", "sess_old1");
        const p = procOf(b, "sess_old1");
        writeFileSync(gate, "sess_old1");
        const held = say(b, up, "chat", "~slowstart and on");
        await until(() => b.sessionLocks.has("sess_old1"), "the chat's turn to hold its session");
        let resuming = false;
        const two = b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf("go on there"), conversationId: "other", resumeSessionId: "sess_old1", signal: null, onEvent: (/** @type {any} */ e) => void (e.type === "step" && e.step === "resuming" && (resuming = true)) });
        await until(() => resuming, "the other's `#id` to be resuming in the chat's process");
        b.letGo(up.id);
        assert.equal(p.retire, true, "let go of with turns on it");
        writeFileSync(join(hold, "slowstart"), "");
        await held;
        const r = await two;
        assert.equal(r.sessionId, own.sessionId, r.notes.join("\n"));
        await until(() => p.exited, "the process let go of to end once nothing runs on it");
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — what changed since its session opened was weighed against the process chosen for the `#id`:
    // its own session, staying where it lives, was not opened again for the folder the chat added that turn)
    test("a folder the chat adds as its `#id` fails reaches its own session where it lives, opened again with it there", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const gate = join(dir, "agy-added-gate");
      const up = failing("agy-added", gate);
      const calls = join(dir, "agy-added-calls.jsonl");
      const added = join(dir, "agy-added-folder");
      mkdirSync(added, { recursive: true });
      try {
        const own = await say(b, up, "other", "hello");
        const q = procOf(b, own.sessionId);
        await resume(b, up, "chat", "hello", "sess_old1");
        writeFileSync(gate, "sess_old1");
        const mark = lines(calls).length;
        const r = await b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf("read that too"), conversationId: "other", resumeSessionId: "sess_old1", toolsAt: { dirs: [added] }, signal: null, onEvent: () => {} });
        assert.equal(r.sessionId, own.sessionId, r.notes.join("\n"));
        const opened = opensSince(calls, mark);
        assert.deepEqual(opened.map((c) => [c.method, c.sessionId]), [["session/resume", "sess_old1"], ["session/resume", own.sessionId]]);
        assert.equal(opened[1].pid, opensOf(calls, own.sessionId)[0].pid, "opened again where it lives");
        assert.ok(opened[1].dirs?.includes(added), JSON.stringify(opened[1]));
        assert.equal(procOf(b, own.sessionId), q);
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the session the `#id` resumed, opened with the folder already, was opened a second time for
    // what changed since the chat's own session opened)
    test("a `#id` resumed as the chat adds a folder opens its session once, with the folder", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = listing("agy-once");
      const calls = join(dir, "agy-once-calls.jsonl");
      const added = join(dir, "agy-once-folder");
      mkdirSync(added, { recursive: true });
      try {
        await say(b, up, "chat", "hello");
        const mark = lines(calls).length;
        const r = await b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf("read that too"), conversationId: "chat", resumeSessionId: "sess_old1", toolsAt: { dirs: [added] }, signal: null, onEvent: () => {} });
        assert.equal(r.sessionId, "sess_old1", r.notes.join("\n"));
        const opened = opensSince(calls, mark).filter((c) => c.method !== "session/close");
        assert.deepEqual(opened.map((c) => [c.method, c.sessionId]), [["session/resume", "sess_old1"]]);
        assert.ok(opened[0].dirs?.includes(added), JSON.stringify(opened[0]));
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: yes — the chat's new session opened in its own process, which the other's session was last sent to;
    // until the chat's record said so that process held nothing, and the other's `#id` resumed its session there too)
    test("a turn opening a session in a process holds it before its record says so: another chat's `#id` opens beside it no session", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const up = agyUpstream("agy-opening", { FAKE_ACP_ALLOW_LOAD: "1", FAKE_ACP_SLOW_NEW_MS: "1500" });
      const calls = join(dir, "agy-opening-calls.jsonl");
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        const p = procOf(b, "sess_old1");
        b.forgetByRequest({ upstream: up, format: "anthropic", body: bodyOf(""), cwdHint: null, conversationId: "chat" });
        const mark = lines(calls).length;
        const fresh = say(b, up, "chat", "start again");
        await until(() => lines(calls).slice(mark).some((c) => c.method === "session/new"), "the chat's new session to be opening");
        const r = await resume(b, up, "other", "hello there", "sess_old1");
        const f = await fresh;
        assert.equal(r.sessionId, "sess_old1", r.notes.join("\n"));
        const made = opensOf(calls, f.sessionId)[0];
        assert.equal(made.pid, opensOf(calls, "sess_old1")[0].pid, "the chat's new session in its own process");
        assert.notEqual(opensOf(calls, "sess_old1").at(-1).pid, made.pid, "the other's not beside it");
        assert.deepEqual([chatOf(b, up, "chat").procKey, b.procs.size], [p.key, 2]);
      } finally {
        await b.shutdown();
      }
    });

    // (fails before: no — it guards `#opening`: a turn opening the very session another chat's `#id` names shares it, so
    // the `#id` resumes it in that process, not as a second copy in one of its own)
    test("two chats opening one session at once open it in one process", async () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
      const gate = join(dir, "agy-together-gate");
      writeFileSync(gate, "");
      const up = agyUpstream("agy-together", { FAKE_ACP_ALLOW_LOAD: "1", FAKE_ACP_INIT_GATE: gate });
      const calls = join(dir, "agy-together-calls.jsonl");
      /** A turn whose process is chosen once it says it is starting. @param {string} chat @param {string} text @param {string} [id] */
      const starting = (chat, text, id) => {
        let started = false;
        const done = b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf(text), conversationId: chat, ...(id ? { resumeSessionId: id } : {}), signal: null, onEvent: (/** @type {any} */ e) => void (e.type === "step" && e.step === "starting" && (started = true)) });
        return { done, chosen: () => until(() => started, `${chat}'s process to be chosen`) };
      };
      try {
        await resume(b, up, "chat", "hello", "sess_old1");
        const p = procOf(b, "sess_old1");
        await rest(b, up, "chat");
        b.sweep(Date.now() + 10_000);
        await until(() => p.exited, "its process to end once it holds nothing");
        rmSync(gate);
        const mark = lines(calls).length;
        const again = starting("chat", "go on");
        await again.chosen();
        const two = starting("other", "hello there", "sess_old1");
        await two.chosen();
        writeFileSync(gate, "");
        const [a, r] = await Promise.all([again.done, two.done]);
        assert.deepEqual([a.sessionId, r.sessionId], ["sess_old1", "sess_old1"], r.notes.join("\n"));
        const opened = opensSince(calls, mark).filter((c) => c.method !== "session/close");
        assert.deepEqual(opened.map((c) => c.method), ["session/resume", "session/resume"]);
        assert.equal(new Set(opened.map((c) => c.pid)).size, 1, "one copy of it");
        assert.equal(b.procs.size, 1);
      } finally {
        await b.shutdown();
      }
    });

    describe("an open outside a turn holds its process as a turn's does", () => {
      /** The agent as agy listing its sessions, whose resumes are answered once `gate` is there. @param {string} id @param {string} gate */
      const gated = (id, gate) => agyUpstream(id, { FAKE_ACP_ALLOW_LOAD: "1", FAKE_ACP_RESUME_GATE: gate });
      /** Until the agent was asked to resume `sid` since `mark`. @param {string} calls @param {number} mark @param {string} sid */
      const asked = (calls, mark, sid) => until(() => lines(calls).slice(mark).some((c) => c.method === "session/resume" && c.sessionId === sid) || null, `${sid}'s resume to be asked`);

      // (fails before: yes — the look registered nothing: the process it opened the session in held none by any record, so
      // the other chat's `#id` resumed its session there, beside the one being looked at)
      test("a `/resume`'s look at a session: another chat's `#id` opens beside it no session", async () => {
        const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
        const gate = join(dir, "agy-look-gate");
        writeFileSync(gate, "");
        const up = gated("agy-look", gate);
        const calls = join(dir, "agy-look-calls.jsonl");
        try {
          await resume(b, up, "chat", "hello", "sess_old1");
          const where = opensOf(calls, "sess_old1")[0].pid;
          b.forgetByRequest({ upstream: up, format: "anthropic", body: bodyOf(""), cwdHint: null, conversationId: "chat" });
          rmSync(gate);
          const mark = lines(calls).length;
          const look = b.attach({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf("hello"), cwdHint: null, conversationId: "chat", sessionId: "sess_old2" });
          await asked(calls, mark, "sess_old2");
          const two = resume(b, up, "other", "hello there", "sess_old1");
          await asked(calls, mark, "sess_old1");
          writeFileSync(gate, "");
          const [at, r] = await Promise.all([look, two]);
          assert.equal(at.ok, true, JSON.stringify(at));
          assert.equal(r.sessionId, "sess_old1", r.notes.join("\n"));
          assert.equal(opensOf(calls, "sess_old2").at(-1).pid, where, "looked at in the chat's own process");
          assert.notEqual(opensOf(calls, "sess_old1").at(-1).pid, where, "the other's not beside it");
          assert.equal(b.procs.size, 2);
        } finally {
          await b.shutdown();
        }
      });

      // (fails before: yes — the open for the summary registered nothing: the chat's record said no process as it rested,
      // so the other chat's `#id` resumed its session in the process the summary was opening the chat's in)
      test("a summary's open of a chat's session: another chat's `#id` opens beside it no session", async () => {
        const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
        const gate = join(dir, "agy-reopen-gate");
        writeFileSync(gate, "");
        const up = gated("agy-reopen", gate);
        const calls = join(dir, "agy-reopen-calls.jsonl");
        try {
          await resume(b, up, "chat", "hello", "sess_old1");
          const p = procOf(b, "sess_old1");
          const where = opensOf(calls, "sess_old1")[0].pid;
          await resume(b, up, "chat", "go on in the other", "sess_old2");
          assert.equal(procOf(b, "sess_old2"), p);
          await rest(b, up, "chat");
          rmSync(gate);
          const mark = lines(calls).length;
          const summary = b.summarize({ upstream: up, conversationId: "chat", instruction: "Summarize the conversation." });
          await asked(calls, mark, "sess_old2");
          const two = resume(b, up, "other", "hello there", "sess_old1");
          await asked(calls, mark, "sess_old1");
          writeFileSync(gate, "");
          const [, r] = await Promise.all([summary, two]);
          assert.equal(r.sessionId, "sess_old1", r.notes.join("\n"));
          assert.equal(opensOf(calls, "sess_old2").at(-1).pid, where, "the chat's opened again in its own process");
          assert.notEqual(opensOf(calls, "sess_old1").at(-1).pid, where, "the other's not beside it");
        } finally {
          await b.shutdown();
        }
      });

      // (fails before: yes — the close counted the records alone: the chat that let the session go was its last, and the
      // other's turn, resuming it there, had no record yet, so it was closed under that resume)
      test("a chat that lets go of a session another chat's turn is opening there leaves it open for that turn", async () => {
        const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
        const gate = join(dir, "agy-closing-gate");
        writeFileSync(gate, "");
        const up = gated("agy-closing", gate);
        const calls = join(dir, "agy-closing-calls.jsonl");
        try {
          await resume(b, up, "chat", "hello", "sess_old1");
          const p = procOf(b, "sess_old1");
          rmSync(gate);
          const mark = lines(calls).length;
          const two = resume(b, up, "other", "hello there", "sess_old1");
          await asked(calls, mark, "sess_old1");
          b.forgetByRequest({ upstream: up, format: "anthropic", body: bodyOf(""), cwdHint: null, conversationId: "chat" });
          writeFileSync(gate, "");
          const r = await two;
          assert.equal(r.sessionId, "sess_old1", r.notes.join("\n"));
          assert.deepEqual(opensSince(calls, mark).map((c) => [c.method, c.sessionId]), [["session/resume", "sess_old1"]], "never closed under the other's open");
          assert.equal(procOf(b, "sess_old1"), p);
        } finally {
          await b.shutdown();
        }
      });

      // (fails before: yes — the first chat's record still named its old session in its process, so that process held
      // another's session for the second chat, which resumed the same one as a second copy in a process of its own)
      test("two chats naming one session no chat holds, at once: the second goes on in it where the first is opening it, as the first's open stands for its record there", async () => {
        const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
        const gate = join(dir, "agy-named-gate");
        const up = gated("agy-named", gate);
        const calls = join(dir, "agy-named-calls.jsonl");
        try {
          const own = await say(b, up, "chat", "hello");
          const where = opensOf(calls, own.sessionId)[0].pid;
          const mark = lines(calls).length;
          const one = resume(b, up, "chat", "go on there", "sess_old1");
          await asked(calls, mark, "sess_old1");
          // Its process chosen, it waits for the first's open, under the session's lock.
          let resuming = false;
          const two = b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf("hello there"), conversationId: "other", resumeSessionId: "sess_old1", signal: null, onEvent: (/** @type {any} */ e) => void (e.type === "step" && e.step === "resuming" && (resuming = true)) });
          await until(() => resuming, "the other's `#id` to be resuming");
          writeFileSync(gate, "");
          const [a, r] = await Promise.all([one, two]);
          assert.deepEqual([a.sessionId, r.sessionId], ["sess_old1", "sess_old1"], r.notes.join("\n"));
          assert.deepEqual([...new Set(opensOf(calls, "sess_old1").map((c) => c.pid))], [where], "one copy of it, in the first's process");
          assert.equal(b.procs.size, 1);
        } finally {
          await b.shutdown();
        }
      });

      // (fails before: yes — the second's process was chosen as the first was opening the session there, and kept once
      // that open was stopped: it resumed the session beside the first chat's own, still open there)
      test("two chats naming one session no chat holds, the first's open stopped: the second opens it in a process of its own, beside none of the first's", async () => {
        const b = new AcpBridge(/** @type {any} */ ({ log: quiet }));
        const gate = join(dir, "agy-named-stopped-gate");
        const up = gated("agy-named-stopped", gate);
        const calls = join(dir, "agy-named-stopped-calls.jsonl");
        try {
          const own = await say(b, up, "chat", "hello");
          const where = opensOf(calls, own.sessionId)[0].pid;
          const mark = lines(calls).length;
          const stop = new AbortController();
          const one = b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf("go on there"), conversationId: "chat", resumeSessionId: "sess_old1", signal: stop.signal, onEvent: () => {} });
          await asked(calls, mark, "sess_old1");
          let resuming = false;
          const two = b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf("hello there"), conversationId: "other", resumeSessionId: "sess_old1", signal: null, onEvent: (/** @type {any} */ e) => void (e.type === "step" && e.step === "resuming" && (resuming = true)) });
          await until(() => resuming, "the other's `#id` to be resuming");
          stop.abort();
          const a = await one;
          assert.equal(a.stopReason, "cancelled");
          writeFileSync(gate, "");
          const r = await two;
          assert.equal(r.sessionId, "sess_old1", r.notes.join("\n"));
          assert.notEqual(opensOf(calls, "sess_old1").at(-1).pid, where, "not beside the first chat's own session");
          assert.ok(r.notes.some((/** @type {string} */ n) => /chosen for it again/.test(n)), r.notes.join("\n"));
          assert.deepEqual([chatOf(b, up, "chat").sessionId, chatOf(b, up, "chat").procKey === chatOf(b, up, "other").procKey], [own.sessionId, false]);
          assert.equal(b.procs.size, 2);
        } finally {
          await b.shutdown();
        }
      });

      // (fails before: yes — the second chat's process was chosen as the first's `#id` was to open the session there, and
      // the second opened it first: beside the first chat's own session, which the first's open had not left yet)
      test("a chat whose open of a session comes before another chat's `#id` that was to open it in its own process opens it in a process of its own; the `#id` finds it open there", async () => {
        const stateFile = join(dir, "agy-first-state.json");
        const gate = join(dir, "agy-first-gate");
        writeFileSync(gate, "");
        const up = agyUpstream("agy-first", { FAKE_ACP_ALLOW_LOAD: "1", FAKE_ACP_LIST_GATE: gate });
        const calls = join(dir, "agy-first-calls.jsonl");
        const first = new AcpBridge(/** @type {any} */ ({ log: quiet, stateFile }));
        try {
          await resume(first, up, "other", "hello", "sess_old1");
          await first.convs.flush();
        } finally {
          await first.shutdown();
        }
        const b = new AcpBridge(/** @type {any} */ ({ log: quiet, stateFile }));
        try {
          const own = await say(b, up, "chat", "hello");
          const where = opensOf(calls, own.sessionId)[0].pid;
          rmSync(gate);
          const mark = lines(calls).length;
          const one = resume(b, up, "chat", "go on there", "sess_old1");
          await until(() => lines(calls).slice(mark).some((c) => c.method === "session/list") || null, "the `#id`'s list to be asked");
          const r = await say(b, up, "other", "on after the restart");
          assert.equal(r.sessionId, "sess_old1", r.notes.join("\n"));
          assert.ok(r.notes.some((/** @type {string} */ n) => /chosen for it again/.test(n)), r.notes.join("\n"));
          writeFileSync(gate, "");
          const a = await one;
          assert.equal(a.sessionId, own.sessionId, a.notes.join("\n"));
          assert.ok(a.notes.some((/** @type {string} */ n) => /is open for another chat in another/.test(n)), a.notes.join("\n"));
          const since = lines(calls).slice(mark);
          assert.ok(since.some((c) => c.method === "session/resume" && c.sessionId === "sess_old1"), "opened");
          assert.ok(since.every((c) => c.sessionId !== "sess_old1" || c.pid !== where), "never beside the first chat's own session");
          assert.equal(b.procs.size, 2);
        } finally {
          await b.shutdown();
        }
      });
    });

    // (fails before: yes — the words matched no record, and the agent's list was not read since the restart, so the
    // turn's process was chosen as for a session no chat holds; its list found the chat's own session, open for the other
    // chat elsewhere, and the turn said it went on without it as it went on in it there)
    test("a `#id` that names the chat's own session by the title its agent's list gives it, after a restart, goes on in it where another chat holds it, and says nothing of going without it", async () => {
      const stateFile = join(dir, "agy-own-title-state.json");
      const up = listing("agy-own-title");
      const calls = join(dir, "agy-own-title-calls.jsonl");
      const first = new AcpBridge(/** @type {any} */ ({ log: quiet, stateFile }));
      try {
        await resume(first, up, "chat", "hello", "sess_old1");
        await resume(first, up, "other", "hello there", "sess_old1");
        for (const chat of ["chat", "other"]) chatOf(first, up, chat).title = `${chat}'s own name for it`;
        await first.convs.flush();
      } finally {
        await first.shutdown();
      }
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet, stateFile }));
      try {
        await say(b, up, "other", "on after the restart");
        const q = b.procs.get(chatOf(b, up, "other").procKey);
        assert.ok(q);
        /** @type {string[]} */
        const said = [];
        const r = await b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body: bodyOf("go on"), conversationId: "chat", resumeSessionId: "old chat", signal: null, onEvent: (/** @type {any} */ e) => void (e.type === "text" && said.push(e.text)) });
        assert.equal(r.sessionId, "sess_old1", r.notes.join("\n"));
        assert.ok(!said.some((t) => /goes on without it/.test(t)), said.join("\n"));
        assert.ok(!r.notes.some((/** @type {string} */ n) => /is open for another chat in another/.test(n)), r.notes.join("\n"));
        assert.deepEqual([chatOf(b, up, "chat").procKey, chatOf(b, up, "other").procKey], [q.key, q.key], "both go on in it where it is");
        assert.equal(new Set(opensOf(calls, "sess_old1").slice(-2).map((c) => c.pid)).size, 1, "one copy of it since the restart");
      } finally {
        await b.shutdown();
      }
    });
  });
});

// @ts-check
// A chat whose newest turn ended — failed, at its coding agent's 5-hour limit or its provider's, or finished — with
// nothing of it open is never under the left bar's Now › Working (GitHub issue #13: three chats stood there, a spinning
// mark and "working", three hours and more after their turns failed at the limit, their teams and agents empty). A wake
// whose turn failed before its model did any work waits out its wait before its next try — a minute, or the plan's reset
// hours away (wake.js `ended`) —: what it carried is owed still, and nothing of the chat's is at work meanwhile, so its
// work stretch (stretch.js) ends with the turn, and Now reads the chat by its turn's end — under Needs you until it is
// read, then nowhere. Each test reads what the page's Now reads: the runs list, the holders read (its holders, commands,
// come-backs, idle check-ins and stretches) and the chat's threads.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, fakeUpstream, anthropicReply, FAKE_ACP_AGENT } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { PROMPT } from "../src/app/agent/prompt.js";
import { isWakeMessage } from "../src/app/sessions/wake.js";
import * as nowLib from "../src/ui/harness/lib/now.js";
import { wakeAgainFact } from "../src/ui/harness/lib/come-back.js";
import { holdersOf, stretchesOf } from "../src/ui/tray-card.js";
import { NODE } from "./helpers/runtime.js";

const said = (/** @type {string} */ t) => anthropicReply("", { model: "brain-model", stop: "end_turn", blocks: [{ type: "text", text: t }], usage: { input_tokens: 30, output_tokens: 7 } });
const lastOf = (/** @type {any} */ call) => call.body?.messages?.at(-1);
const isSub = (/** @type {any} */ call) => JSON.stringify(call.body?.system ?? "").includes(PROMPT.subagentRole);
/** Claude's plan's limit as its provider says it, its reset in epoch seconds an hour away: the chat's model held until then. */
const LIMIT = () => ({ status: 429, json: { type: "error", error: { type: "rate_limit_error", message: `Claude AI usage limit reached|${Math.ceil((Date.now() + 3_600_000) / 1000)}` } } });
/** A failure that holds nothing: the waker's own first wait, a minute, before it tries again. */
const NOT_NOW = { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "not now" } } };

/**
 * What the page's Now reads of a Filament, for one chat, and its rows from it — `read`: the person has seen the chat's
 * newest turn (it is not in the unread set).
 * @param {Awaited<ReturnType<typeof startApp>>} shim @param {string} id @param {{ read: boolean }} o
 */
const nowOf = async (shim, id, { read }) => {
  const runs = ((await (await shim.api("/api/runs?limit=100")).json()).runs || []).filter((/** @type {any} */ r) => r.meta?.chain === id);
  const h = await (await shim.api("/api/sessions/holders")).json();
  const threads = (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json()).subagents || [];
  const rows = nowLib.nowRows({
    runs, folds: new Map(), threads: new Map([[id, threads]]), unread: new Set(read ? [] : [id]), now: Date.now(),
    chats: (c) => (c === id ? { title: "the chat", project: "p", when: Date.now(), unread: !read } : null),
    holders: holdersOf(h),
    commands: new Map((h.commands || []).map((/** @type {any} */ x) => [x.chainId, x.commands])),
    comeBacks: new Map((h.comeBacks || []).map((/** @type {any} */ x) => [x.chainId, x.comeBack])),
    idleWakes: new Map((h.idleWakes || []).map((/** @type {any} */ x) => [x.chainId, x.idleWake])),
    wakesAgain: new Map((h.wakesAgain || []).map((/** @type {any} */ x) => [x.chainId, x.wakeAgain])),
    stretches: stretchesOf(h),
    flows: new Map((h.flows || []).map((/** @type {any} */ x) => [x.chainId, [x]])),
  });
  const mine = (/** @type {any[]} */ list) => list.filter((x) => x.chainId === id);
  return {
    runs, threads, rows,
    held: { holders: mine(h.holders || []), commands: mine(h.commands || []).filter((x) => x.commands?.length), comeBacks: mine(h.comeBacks || []), idleWakes: mine(h.idleWakes || []), stretches: mine(h.stretches || []), flows: mine(h.flows || []) },
    /** Filament's try again at its failed woken turn, as the read says it: nothing it holds open. */
    again: mine(h.wakesAgain || []),
  };
};
/** The chat's rows in each group. @param {Awaited<ReturnType<typeof nowOf>>} n @param {string} id */
const placed = (n, id) => ({ needs: n.rows.needs.filter((r) => r.chain === id).map((r) => [r.tone, r.fact]), works: n.rows.works.filter((r) => r.chain === id).map((r) => r.fact), done: n.rows.done.filter((r) => r.chain === id).map((r) => r.fact) });

/**
 * The claim, read after the chat's newest turn ended: every input of Now's says so — its run ended, nobody holds its
 * turn, no command, come-back, idle check-in, flow or thread of it runs, and no stretch of it goes —; Now has it under
 * Needs you while unread, as `unreadFact` says, and nowhere once read.
 * @param {Awaited<ReturnType<typeof startApp>>} shim @param {string} id @param {{ status: string, unreadAs: "needs" | "done" }} o
 */
const endedWithNothingOpen = async (shim, id, { status, unreadAs }) => {
  const unread = await nowOf(shim, id, { read: false });
  const newest = unread.runs.find((r) => r.kind === "agent-turn" || r.kind === "coding-agent");
  assert.deepEqual([newest?.status, newest?.endedAt != null], [status, true], `the runs list has the newest turn ended: ${JSON.stringify(newest)}`);
  assert.deepEqual(unread.threads.filter((/** @type {any} */ t) => t.status === "running").map((/** @type {any} */ t) => t.id), [], "no thread of it runs");
  const read = await nowOf(shim, id, { read: true });
  assert.deepEqual(placed(read, id), { needs: [], works: [], done: [] }, `read: nothing of it stands in Now — what the server holds of it: ${JSON.stringify(read.held)}`);
  const u = placed(unread, id);
  assert.deepEqual(u.works, [], `unread: not under Working: ${JSON.stringify(u)}`);
  assert.equal(unreadAs === "needs" ? u.needs[0]?.[0] : u.done.length, unreadAs === "needs" ? "error" : 1, `unread: its end said where it belongs: ${JSON.stringify(u)}`);
  assert.deepEqual(unread.held, { holders: [], commands: [], comeBacks: [], idleWakes: [], stretches: [], flows: [] }, "nothing of it is held open");
};

describe("a chat on a coding agent: the turn a report wakes it with hits the 5-hour limit", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-now-ended-acp-"));
  const projDir = join(root, "project");
  before(async () => {
    mkdirSync(projDir);
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        // Claude Max's login, whose 5-hour window rejects every prompt that holds the report's mark: the wake's alone.
        const env = { FAKE_ACP_CLAUDE: "1", FAKE_ACP_AUTH: "max", FAKE_ACP_SPENT_ON: "REPORT-LIMIT" };
        cfg.upstreams = [{ id: "claude", name: "Claude Code", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env, cwdDefault: projDir, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "claude/*", upstream: "claude", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  // (fails before: yes — the waker held the wake for the plan's reset, an hour away, and said it on its way all the
  // while: the stretch went on past the failed turn with nothing it waits for, and Now said the read chat "working")
  test("the wake's turn fails at the limit: nothing of the chat is open, and Now has it under Needs you, then nowhere — the report still owed", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "claude/haiku", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const first = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "hello", stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    const app = /** @type {any} */ (shim.app);
    // A sub-agent's report for the main agent, as the registry delivers one that ended while no turn ran: it wakes the chat.
    app.subagents.tell(id, { text: "[Filament: sa_1 reports: REPORT-LIMIT]", from: "", description: "Audit", spends: [], wrote: false, wakes: true });
    await until(async () => {
      const t = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json();
      return (t.turns || []).length >= 2 && !app.sessions.running().includes(id) ? true : null;
    }, "the wake's turn to fail", { timeoutMs: 30_000 });
    assert.equal(app.subagents.queued(id), 1, "what it carried waits again: the waker tries once the plan is free");
    // The plan spent until its reset, an hour away: the waker's next try waits for it (server.js `wakeHold`).
    const account = ((await (await shim.api("/api/agent-accounts")).json()).agents || []).find((/** @type {any} */ r) => r.upstream === "claude")?.account;
    assert.equal(account?.spent, true, JSON.stringify(account));
    assert.ok(Number(account?.freeAt) > Date.now() + 50 * 60_000, `free again in about an hour: ${account?.freeAt}`);
    await endedWithNothingOpen(shim, id, { status: "error", unreadAs: "needs" });
  });
});

describe("a chat on Filament's loop", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  const root = mkdtempSync(join(tmpdir(), "filament-now-ended-loop-"));
  /** The main agent's model as the test at hand scripts it; a sub-agent reports once `subHeld` lets it. @type {(call: any) => any} */
  let brain = () => said("HI");
  /** @type {Promise<unknown>} */
  let subHeld = Promise.resolve();
  before(async () => {
    up = await fakeUpstream(async (call) => {
      if (call.kind !== "anthropic") return undefined;
      if (!call.body?.tools?.length) return said("A title");
      if (isSub(call)) return subHeld.then(() => said("SUB REPORT: the folder is clean."));
      return brain(call);
    });
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(shim.dataDir, root);
  });
  const create = async () => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { subagents: { worktree: false } } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** @param {string} id @param {string} content */
  const send = (id, content) => shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
  /** Until the chat has `n` turns and none of it runs. @param {string} id @param {number} n */
  const rests = (id, n) =>
    until(async () => {
      const t = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json();
      return (t.turns || []).length >= n && !(/** @type {any} */ (shim.app).sessions.running().includes(id)) ? true : null;
    }, `the chat's turn ${n} to end`, { timeoutMs: 30_000 });

  // (fails before: yes — the developer's own sub-agent reported, its report woke the chat, and the wake's turn met the
  // provider's limit: the waker held the wake until the reset and said it on its way, and the stretch kept the chat
  // under Working, "working", with its sub-agent done)
  test("a sub-agent's report wakes the chat into its provider's limit: nothing of it is open, its thread done, and Now reads its failure", async () => {
    const id = await create();
    brain = () => said("HI");
    assert.equal((await send(id, "hello")).status, 200);
    brain = (call) => (isWakeMessage(lastOf(call)) ? LIMIT() : said("HI"));
    const launched = await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`, { method: "POST", body: { prompt: "audit the folder", description: "Audit" } });
    assert.equal(launched.status, 200, await launched.clone().text());
    await rests(id, 2);
    assert.equal(/** @type {any} */ (shim.app).subagents.queued(id), 1, "the report waits again, for the try at the reset");
    await endedWithNothingOpen(shim, id, { status: "error", unreadAs: "needs" });
  });

  // (fails before: yes — the same: the sub-agent its failed turn left working kept the stretch while it worked, rightly,
  // and the wake its report sent into the limit kept it on after, "working", with the sub-agent done)
  test("the turn launches a sub-agent and fails at the limit; the sub-agent reports after, and its wake meets the limit too: nothing of the chat is open", async () => {
    const id = await create();
    /** @type {() => void} */
    let release = () => {};
    subHeld = new Promise((r) => (release = () => r(undefined)));
    brain = (call) => {
      const last = JSON.stringify(lastOf(call));
      if (isWakeMessage(lastOf(call)) || last.includes("tool_result")) return LIMIT();
      return anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [{ type: "tool_use", id: "toolu_sub", name: "agent", input: { run_in_background: true, description: "Audit", prompt: "audit the folder" } }], usage: { input_tokens: 30, output_tokens: 7 } });
    };
    try {
      assert.ok((await send(id, "audit it in the background")).status >= 400, "the turn fails at the limit");
      await rests(id, 1);
      const working = await nowOf(shim, id, { read: true });
      assert.deepEqual([working.threads.filter((/** @type {any} */ t) => t.status === "running").length, working.held.stretches[0]?.waits?.agents], [1, 1], "its sub-agent works on: the stretch waits for it");
      assert.match(String(placed(working, id).works[0]), /^waiting for 1 agent/, "under Working, saying what it waits for");
      release();
      await rests(id, 2);
    } finally {
      release();
      subHeld = Promise.resolve();
    }
    assert.equal(/** @type {any} */ (shim.app).subagents.queued(id), 1, "the report waits again, for the try at the reset");
    await endedWithNothingOpen(shim, id, { status: "error", unreadAs: "needs" });
  });

  // (fails before: yes — the waker's first wait after a failure, a minute, kept the stretch the same way)
  test("a wake's turn that fails with nothing held: nothing of the chat is open while the waker waits to try again", async () => {
    const id = await create();
    brain = () => said("HI");
    assert.equal((await send(id, "hello")).status, 200);
    brain = (call) => (isWakeMessage(lastOf(call)) ? NOT_NOW : said("HI"));
    /** @type {any} */ (shim.app).subagents.tell(id, { text: "[Filament: t1 is done]", from: "", description: "the task graph", spends: [], wrote: false, wakes: true });
    await rests(id, 2);
    await endedWithNothingOpen(shim, id, { status: "error", unreadAs: "needs" });
  });

  // (fails before: no — nothing tries the person's own turn again, so nothing kept its stretch; this pins that a turn
  // of theirs that fails at the limit, or finishes, leaves nothing open)
  test("the person's own turn fails at the limit, or finishes: nothing of the chat is open", async () => {
    const id = await create();
    brain = () => LIMIT();
    assert.ok((await send(id, "hello")).status >= 400);
    await rests(id, 1);
    await endedWithNothingOpen(shim, id, { status: "error", unreadAs: "needs" });
    const done = await create();
    brain = () => said("HI");
    assert.equal((await send(done, "hello")).status, 200);
    await endedWithNothingOpen(shim, done, { status: "done", unreadAs: "done" });
  });
});

describe("a chat on Filament's loop: the wake after its wait", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  const root = mkdtempSync(join(tmpdir(), "filament-now-ended-again-"));
  /** How many wakes' requests failed: the first does. */
  let failed = 0;
  /** Each stretch's move the feed said: its chat, its start, null at its end. @type {[string, number | null][]} */
  const moves = [];
  /** @type {() => void} */
  let unhear = () => {};
  before(async () => {
    up = await fakeUpstream(async (call) => {
      if (call.kind !== "anthropic") return undefined;
      if (!call.body?.tools?.length) return said("A title");
      if (!isWakeMessage(lastOf(call))) return said("HI");
      return failed++ === 0 ? NOT_NOW : said("WEIGHED");
    });
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
      // Its wait, long enough for the reads of what Now reads inside it.
      overrides: { wakeAgainMs: [3000] },
    });
    unhear = /** @type {any} */ (shim.app).events.subscribe("compactions", (/** @type {any} */ m) => {
      if (m?.type === "stretch") moves.push([String(m.chainId), m.since ?? null]);
    });
  });
  after(async () => {
    unhear();
    await shim.stop();
    await up.close();
    await removeDirs(shim.dataDir, root);
  });

  // (fails before: yes — the stretch the failed wake's turn began went on through the wait, said past that turn's end
  // with nothing it waits for, and the try's turn went on with it)
  test("its stretch ends with the failed turn; the try at the wait's end carries what was owed, in a stretch of its own", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { subagents: { worktree: false } } } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const first = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "hello", stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    const app = /** @type {any} */ (shim.app);
    app.subagents.tell(id, { text: "[Filament: t1 is done: REPORT-AGAIN]", from: "", description: "the task graph", spends: [], wrote: false, wakes: true });
    await until(async () => {
      const t = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json();
      return (t.turns || []).length >= 2 && !app.sessions.running().includes(id) ? true : null;
    }, "the wake's turn to fail", { timeoutMs: 20_000 });
    await endedWithNothingOpen(shim, id, { status: "error", unreadAs: "needs" });
    const tr = await until(async () => {
      const t = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json();
      return (t.turns || []).some((/** @type {any} */ x) => x.woke && x.final) && !app.sessions.running().includes(id) ? t : null;
    }, "the try's turn, answered", { timeoutMs: 20_000 });
    assert.match(JSON.stringify(tr.turns.find((/** @type {any} */ x) => x.woke && x.final).final), /WEIGHED/);
    assert.equal(app.subagents.queued(id), 0, "the try carried what was owed");
    const mine = moves.filter(([c]) => c === id).map(([, s]) => s);
    assert.equal(mine.length, 6, `the person's turn, the failed wake's, the try's — each begun and ended: ${JSON.stringify(mine)}`);
    assert.deepEqual([mine[1], mine[3], mine[5]], [null, null, null], `each ended with its turn: ${JSON.stringify(mine)}`);
    assert.ok(Number(mine[4]) > Number(mine[2]), `the try's turn began a stretch of its own: ${JSON.stringify(mine)}`);
    await endedWithNothingOpen(shim, id, { status: "done", unreadAs: "done" });
  });
});

// While Filament waits to try a woken turn that failed, the chat says when: the `turns` topic's `wake-again` and the
// holders read's `wakesAgain`, which the page reads already, and Now's row for the failure from them. The wait is over —
// said so at once — as the try begins, as a turn of the person's carries what waited, at the chat's stop, and when what
// held its model lifts before its time.
describe("a chat on Filament's loop: while Filament waits to try its turn again", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  const root = mkdtempSync(join(tmpdir(), "filament-now-wake-again-"));
  /** The waker's own wait: long enough for the reads inside it. */
  const WAIT = 5000;
  /** The main agent's model as the test at hand scripts it. @type {(call: any) => any} */
  let brain = () => said("HI");
  /** While set, every call to the model's provider meets its plan's limit (`wokenIntoFailure`'s `walled`). */
  let limited = false;
  /** The agent's requests whose newest message is a wake's: when each came, and its words. @type {{ at: number, words: string }[]} */
  const wakes = [];
  /** Each wait the feed said: its chat, its time (null: over) and when it was heard. @type {{ chain: string, at: number | null, heard: number }[]} */
  const heard = [];
  /** @type {() => void} */
  let unhear = () => {};
  before(async () => {
    up = await fakeUpstream(async (call) => {
      if (call.kind !== "anthropic") return undefined;
      if (!call.body?.tools?.length) return limited ? LIMIT() : said("A title");
      if (isWakeMessage(lastOf(call))) wakes.push({ at: Date.now(), words: JSON.stringify(lastOf(call)) });
      const answer = brain(call);
      return limited ? LIMIT() : answer;
    });
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
      overrides: { wakeAgainMs: [WAIT, WAIT, WAIT] },
    });
    unhear = /** @type {any} */ (shim.app).events.subscribe("turns", (/** @type {any} */ m) => {
      if (m?.type === "wake-again") heard.push({ chain: String(m.chainId), at: m.wakeAgain?.at ?? null, heard: Date.now() });
    });
  });
  after(async () => {
    unhear();
    await shim.stop();
    await up.close();
    await removeDirs(shim.dataDir, root);
  });
  /** @param {string} id */
  const at = (id) => `/api/sessions/${encodeURIComponent(id)}`;
  /** @param {string} id @param {string} content */
  const send = (id, content) => shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: false } });
  /** Until the chat has `n` turns and none of it runs. @param {string} id @param {number} n */
  const rests = (id, n) =>
    until(async () => {
      const t = await (await shim.api(`${at(id)}/transcript`)).json();
      return (t.turns || []).length >= n && !(/** @type {any} */ (shim.app).sessions.running().includes(id)) ? true : null;
    }, `the chat's turn ${n} to end`, { timeoutMs: 30_000 });
  /** Until a turn Filament woke the chat with answered, and none of it runs. @param {string} id */
  const answered = (id) =>
    until(async () => {
      const t = await (await shim.api(`${at(id)}/transcript`)).json();
      return (t.turns || []).some((/** @type {any} */ x) => x.woke && x.final) && !(/** @type {any} */ (shim.app).sessions.running().includes(id)) ? true : null;
    }, "the try's turn, answered", { timeoutMs: 30_000 });
  /** The wakes whose message says `mark`. @param {string} mark */
  const wakesOf = (mark) => wakes.filter((w) => w.words.includes(mark));
  /** The waits the feed said of the chat. @param {string} id */
  const said_ = (id) => heard.filter((x) => x.chain === id);
  /**
   * A chat whose turn of Filament's, woken by a report that says `mark`, failed as `fail` answers its first request; the
   * model answers every other request with `then`. `walled`: the plan's limit answers every call to the model's
   * provider from then on — a chat's title too, whose success there would lift it — until the test lets it go.
   * → the chat, once that turn ended.
   * @param {string} mark @param {() => any} fail @param {(call: any) => any} then @param {{ walled?: boolean }} [o]
   */
  const wokenIntoFailure = async (mark, fail, then, { walled = false } = {}) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { subagents: { worktree: false } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    brain = () => said("HI");
    limited = false;
    assert.equal((await send(id, "hello")).status, 200);
    limited = walled;
    let failed = false;
    brain = (call) => (isWakeMessage(lastOf(call)) && !failed ? ((failed = true), fail()) : then(call));
    /** @type {any} */ (shim.app).subagents.tell(id, { text: `[Filament: t1 is done: ${mark}]`, from: "", description: "the task graph", spends: [], wrote: false, wakes: true });
    await rests(id, 2);
    assert.equal(/** @type {any} */ (shim.app).subagents.queued(id), 1, "what the turn carried waits again");
    return id;
  };

  // (fails before: yes — nothing said the wait: the holders read and the feed had no word of it, and Now's row for the
  // failure said the failure alone)
  test("its wait is said while it lasts — the feed, the holders read, Now's row for the failure: in a minute —; read, the chat leaves Now; the try's start says it over", async () => {
    /** @type {() => void} */
    let answer = () => {};
    const held = new Promise((r) => (answer = () => r(undefined)));
    const id = await wokenIntoFailure("REPORT-SAID", () => NOT_NOW, (call) => (isWakeMessage(lastOf(call)) ? held.then(() => said("WEIGHED")) : said("HI")));
    try {
      const waiting = await nowOf(shim, id, { read: false });
      const until_ = Number(waiting.again[0]?.wakeAgain?.at);
      assert.ok(until_ > Date.now() && until_ - Date.now() <= WAIT, `the read says when, within the wait: ${until_ - Date.now()} ms on`);
      assert.deepEqual(said_(id).map((x) => x.at), [until_], "the feed said it, the same time");
      const rows = placed(waiting, id);
      assert.deepEqual([rows.needs.length, rows.needs[0]?.[0], rows.works, rows.done], [1, "error", [], []], `under Needs you alone: ${JSON.stringify(rows)}`);
      assert.match(String(rows.needs[0]?.[1]), /^failed: .*not now.* · tries again in a minute$/, "its row for the failure says when");
      assert.deepEqual(placed(await nowOf(shim, id, { read: true }), id), { needs: [], works: [], done: [] }, "read: it leaves Now");
      // The try begins: said over before its request goes.
      const tried = await until(() => wakesOf("REPORT-SAID")[1] || null, "the try's request", { timeoutMs: 20_000 });
      const over = said_(id).at(-1);
      assert.deepEqual([said_(id).length, over?.at], [2, null], `said over once: ${JSON.stringify(said_(id))}`);
      assert.ok(Number(over?.heard) <= tried.at, "before the try's request came");
      const trying = await nowOf(shim, id, { read: true });
      assert.deepEqual(trying.again, [], "the holders read lists it no more");
      assert.ok(placed(trying, id).works.every((f) => !/tries again/.test(String(f))), `the try at work says no wait: ${JSON.stringify(placed(trying, id))}`);
    } finally {
      answer();
    }
    await answered(id);
    assert.equal(/** @type {any} */ (shim.app).subagents.queued(id), 0, "the try carried what waited");
  });

  // (fails before: yes — nothing said the wait, and the Providers page's Reset left the wake waiting out the hour)
  test("a limit's reset: said by its time; Reset on the Providers page lifts it early, and the try comes at its own wait's end, said over as it begins", async () => {
    const id = await wokenIntoFailure("REPORT-RESET", () => LIMIT(), () => said("WEIGHED"), { walled: true });
    const waiting = await nowOf(shim, id, { read: false });
    const until_ = Number(waiting.again[0]?.wakeAgain?.at);
    assert.ok(until_ > Date.now() + 50 * 60_000, `until the reset, about an hour away: ${until_ - Date.now()} ms on`);
    assert.deepEqual(placed(waiting, id).needs.map(([tone, fact]) => [tone, String(fact).endsWith(` · ${wakeAgainFact({ at: until_ })}`)]), [["error", true]], `by its time: ${JSON.stringify(placed(waiting, id))}`);
    assert.match(wakeAgainFact({ at: until_ }), /^tries again at /);
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(said_(id).map((x) => x.at), [until_], "nothing lifted it meanwhile");
    // The person presses Reset on the Providers page, the plan having room again.
    limited = false;
    const reset = await shim.api("/api/health/m/reset", { method: "POST", body: {} });
    assert.equal(reset.status, 200, await reset.clone().text());
    const tried = await until(() => wakesOf("REPORT-RESET")[1] || null, "the try after the Reset", { timeoutMs: 20_000 });
    assert.ok(tried.at < until_ - 50 * 60_000, "not at the reset an hour away");
    const told = said_(id);
    assert.deepEqual([told[0]?.at, told.at(-1)?.at], [until_, null], `said by the reset's time, then over: ${JSON.stringify(told)}`);
    assert.ok(told.slice(1, -1).every((x) => Number(x.at) < until_ - 50 * 60_000), `brought to its own wait's end between: ${JSON.stringify(told)}`);
    assert.ok(Number(told.at(-1)?.heard) <= tried.at, "said over before the try's request came");
    await answered(id);
    assert.equal(/** @type {any} */ (shim.app).subagents.queued(id), 0, "the try carried what waited");
  });

  // (fails before: yes — nothing said the wait, nor its end with the person's turn)
  test("a message of the person's carries what waited: its row says no wait while their turn runs, the wait is said over as it ends, and no try comes", async () => {
    /** @type {() => void} */
    let answer = () => {};
    const held = new Promise((r) => (answer = () => r(undefined)));
    const id = await wokenIntoFailure("REPORT-YOURS", () => NOT_NOW, () => held.then(() => said("HI")));
    const until_ = Number((await nowOf(shim, id, { read: true })).again[0]?.wakeAgain?.at);
    assert.ok(until_ > Date.now(), "it waits");
    const sent = send(id, "go on");
    try {
      await until(() => (/** @type {any} */ (shim.app).sessions.running().includes(id) ? true : null), "their turn to run");
      const running = await nowOf(shim, id, { read: true });
      assert.ok(placed(running, id).works.length === 1 && placed(running, id).works.every((f) => !/tries again/.test(String(f))), `their turn at work says no wait: ${JSON.stringify(placed(running, id))}`);
    } finally {
      answer();
    }
    assert.equal((await sent).status, 200);
    const over = await until(() => (said_(id).at(-1)?.at === null ? said_(id).at(-1) : null), "the wait said over");
    assert.ok(Number(over?.heard) < until_, "as their turn ended, before the wait's own end");
    assert.deepEqual((await nowOf(shim, id, { read: false })).again, [], "the holders read lists it no more");
    assert.equal(/** @type {any} */ (shim.app).subagents.queued(id), 0, "their message carried what waited");
    await new Promise((r) => setTimeout(r, Math.max(0, until_ - Date.now()) + 1500));
    assert.equal(wakesOf("REPORT-YOURS").length, 1, "no try comes");
  });

  // (fails before: yes — the stop refused the try when it came, but nothing said the wait, nor its end at the stop)
  test("the chat's stop drops it: said over at once, the holders read and Now's row say no wait, no try comes, and what waited is kept for the person's next message", async () => {
    const id = await wokenIntoFailure("REPORT-STOP", () => NOT_NOW, () => NOT_NOW);
    const until_ = Number((await nowOf(shim, id, { read: false })).again[0]?.wakeAgain?.at);
    assert.ok(until_ > Date.now(), "it waits");
    const stop = await shim.api(`${at(id)}/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    assert.deepEqual(said_(id).map((x) => x.at), [until_, null], "said over at once");
    const stopped = await nowOf(shim, id, { read: false });
    assert.deepEqual(stopped.again, [], "no wait listed");
    assert.deepEqual(placed(stopped, id).needs.map(([tone, fact]) => [tone, /not now/.test(String(fact)), /tries again/.test(String(fact))]), [["error", true, false]], `the failure alone: ${JSON.stringify(placed(stopped, id))}`);
    await new Promise((r) => setTimeout(r, Math.max(0, until_ - Date.now()) + 1500));
    assert.deepEqual([wakesOf("REPORT-STOP").length, /** @type {any} */ (shim.app).subagents.queued(id)], [1, 1], "no try; what waited is kept for their next message");
  });
});

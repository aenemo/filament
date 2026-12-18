// @ts-check
// A permission card nobody answers stops holding the turn (core/card-wait.js, the owner's of 11-30: a link guard's card
// held an overnight turn six hours in Full access, for a yes nobody was there to give). Past the chat's `loop.cardWait`
// Filament says no for the person: the call is not run, its agent hears why and goes on, the card says it went
// unanswered, and Now keeps a line saying so. "Until I answer" (0) waits as before, and a question always does.
// (fails before: yes, each — no card had a wait: Filament's loop paused until the person's answer or its six-hour lapse,
// and a coding agent's card held its turn as long)
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CARD_WAIT_MAX_MINUTES, CARD_WAIT_MINUTES, cardWaitMs, unansweredLine, unansweredText, unansweredWhy, waitedWords } from "../src/core/card-wait.js";
import { createEventBus } from "../src/services/events.js";
import { createRunLog } from "../src/services/runs.js";
import { KNOBS } from "../src/services/session-settings.js";
import { answeredByPerson, answerWords, lapsedAnswer } from "../src/adapters/agents/asks.js";
import { thereReply } from "../src/app/agent/remote-commands.js";
import { remoteAsked } from "../src/app/agent/subagents.js";
import { pauseOf } from "../src/ui/harness/lib/labels.js";
import { queuedAnswer } from "../src/ui/harness/composer/queue.js";
import { TURN_BY } from "../src/core/turn-by.js";
import { blankFold, foldEvents, nowRows, unansweredWords } from "../src/ui/harness/lib/now.js";
import { startApp, fakeUpstream, anthropicReply, parseSse } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const FAKE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-acp-agent.mjs");
const MINUTE = 60_000;

describe("a card's wait, in ms and in words", () => {
  test("ten minutes where nothing sets one; 0 and what is no wait wait until the person answers", () => {
    assert.equal(CARD_WAIT_MINUTES, 10);
    assert.equal(KNOBS["loop.cardWait"].default, CARD_WAIT_MINUTES, "the setting's default is the module's");
    assert.deepEqual([cardWaitMs(null), cardWaitMs({}), cardWaitMs({ loop: {} }), cardWaitMs({ loop: { cardWait: null } })], [10 * MINUTE, 10 * MINUTE, 10 * MINUTE, 10 * MINUTE]);
    assert.deepEqual([cardWaitMs({ loop: { cardWait: 30 } }), cardWaitMs({ loop: { cardWait: 0.01 } }), cardWaitMs({ loop: { cardWait: "60" } })], [30 * MINUTE, 600, 60 * MINUTE]);
    assert.deepEqual([0, -5, "soon", Infinity, NaN].map((cardWait) => cardWaitMs({ loop: { cardWait } })), [null, null, null, null, null]);
  });

  // (fails before: yes — no ceiling: a wait past Node's longest timer, ~24.8 days, fired at once, and the loop's watch
  // armed itself again every millisecond)
  test("six hours at most, as long as the loop keeps a paused card: the setting refuses more, and a wait past it is read as six hours", () => {
    assert.equal(CARD_WAIT_MAX_MINUTES, 360);
    assert.equal(KNOBS["loop.cardWait"].max, CARD_WAIT_MAX_MINUTES);
    assert.deepEqual([360, 361, 50_000].map((cardWait) => cardWaitMs({ loop: { cardWait } })), [360 * MINUTE, 360 * MINUTE, 360 * MINUTE]);
  });

  test("its words: seconds under a minute, then minutes, then hours", () => {
    assert.deepEqual([600, 1, 45_000, 59_400, 59_600, 10 * MINUTE, 60 * MINUTE, 90 * MINUTE, 120 * MINUTE].map(waitedWords), ["1 s", "1 s", "45 s", "59 s", "1 min", "10 min", "1 h", "1 h 30 min", "2 h"]);
    assert.equal(unansweredWhy(10 * MINUTE), "nobody answered its card in 10 min");
    assert.match(unansweredLine(10 * MINUTE), /^\[Filament: nobody answered the permission card in 10 min, so Filament said no for you/);
    const told = unansweredText(10 * MINUTE);
    assert.match(told, /^Not run: it needs the developer's yes, and nobody answered its card in 10 min/);
    assert.match(told, /Don't do the same thing another way\. Go on with the rest of your work/, "the agent goes on, and never steps around what asked");
  });
});

describe("Filament's no for a card nobody answered, as each asker takes it", () => {
  const judged = { kind: "permission", judged: { tool: "bash", command: "rm -rf build" }, questions: [{ id: "permission", choices: [{ id: "allow" }, { id: "deny" }] }] };

  test("a permission's card takes a refusal in Filament's words; a question none", () => {
    const a = /** @type {any} */ (lapsedAnswer(/** @type {any} */ (judged), 600));
    assert.deepEqual({ ...a }, { outcome: "answered", answers: { permission: { chosen: ["deny"], words: unansweredText(600) } }, reason: unansweredWhy(600), lapsed: 600 });
    assert.equal(lapsedAnswer(/** @type {any} */ ({ kind: "question", questions: [] }), 600), null, "only the person answers a question");
    assert.deepEqual(answerWords(/** @type {any} */ (judged), a), ["Not answered in 1 s: Filament said no for you, and the agent went on without it"]);
    assert.equal(answeredByPerson(/** @type {any} */ (judged), a), false, "never the person's word: the loop's quiet stretch goes on");
    assert.equal(answeredByPerson(/** @type {any} */ (judged), { outcome: "answered", answers: { permission: { chosen: ["deny"] } } }), true, "the person's own no is theirs");
  });

  test("a card for another machine's command reads as nobody's no, its wait with it", () => {
    assert.deepEqual(thereReply(/** @type {any} */ (lapsedAnswer(/** @type {any} */ (judged), 10 * MINUTE))), { allow: false, words: "", lapsed: 10 * MINUTE });
    assert.deepEqual(thereReply(/** @type {any} */ ({ outcome: "answered", answers: { permission: { chosen: ["deny"], words: " not now " } } })), { allow: false, words: "not now" });
  });

  // (fails before: yes — this machine said no for the person to a card of another machine's chat, which reached that
  // machine as the person's own words, though that machine waits its own card out)
  test("an ask that waits on another machine is that machine's to end: its card here takes no wait of this machine's", () => {
    assert.equal(remoteAsked("Box", /** @type {any} */ ({ kind: "permission", from: "chat", tool: "bash", command: "ls" })).waitsThere, true);
    assert.equal(remoteAsked("Box", /** @type {any} */ ({ kind: "question", from: "chat", question: "Which?" })).waitsThere, true);
  });

  // (fails before: yes — a press named no card: an Allow queued behind Filament's no ran the next card's call)
  test("the page's card names the call it waits on, and a press keeps it wherever it waits", () => {
    assert.equal(pauseOf({ kind: "permission", question: "May I?", call: "b1" }).call, "b1", "from the live ask, or the transcript's pause");
    assert.equal("call" in pauseOf({ kind: "question", question: "Which?", call: "q1" }), false, "a question is no press's");
    assert.deepEqual(queuedAnswer({ allow: true, card: "b1" }), { allow: true, card: "b1" });
    assert.deepEqual(queuedAnswer({ card: "b1" }), {}, "a card alone is no press");
  });

  test("Filament's turn past the card is a line of Filament's, which wakes the chat and takes no input of the person's", () => {
    const k = /** @type {any} */ (TURN_BY).unanswered;
    assert.deepEqual([k.person, k.line, k.woken], [false, true, true]);
  });
});

describe("the run counts the cards nobody answered", () => {
  test("each lapsed ask-end, its own or a worker's, is counted as it runs and said in its end's summary", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-card-wait-runs-"));
    const bus = createEventBus();
    const runs = createRunLog({ events: bus, dataDir: dir, config: () => ({ observability: { runEvents: { persist: false } } }), ops: { record: () => {} } });
    try {
      runs.startRun({ id: "r", kind: "agent-turn", meta: { chain: "c1" } });
      bus.publish("run:r", { type: "ask-end", round: 1, id: "q1", outcome: "answered", words: ["Deny"] });
      assert.equal(runs.listRuns().find((m) => m.id === "r")?.unanswered, undefined, "the person's answer counts nothing");
      bus.publish("run:r", { type: "ask-end", round: 1, id: "q2", outcome: "answered", words: [], lapsed: 600 });
      bus.publish("run:r", { type: "subagent-ask-end", round: 1, parent: "r", agentId: "sa_1", answered: true, by: "filament", allowed: false, lapsed: 600 });
      assert.equal(runs.listRuns().find((m) => m.id === "r")?.unanswered, 2, "the live list carries the count");
      runs.endRun("r", { status: "done" });
      assert.equal(/** @type {any} */ (runs.listRuns().find((m) => m.id === "r")?.summary)?.unanswered, 2);
    } finally {
      runs.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a wait settles with its lapse unless an answer comes first", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-card-wait-runs-"));
    const runs = createRunLog({ events: createEventBus(), dataDir: dir, config: () => ({ observability: { runEvents: { persist: false } } }), ops: { record: () => {} } });
    try {
      runs.startRun({ id: "w", kind: "coding-agent" });
      assert.deepEqual(await runs.awaitAnswer("w", "q1", { within: 30 }), { lapsed: 30 });
      assert.equal(runs.answer("w", "q1", { outcome: "answered" }).ok, false, "a lapsed card waits no more");
      const waiting = runs.awaitAnswer("w", "q2", { within: 60_000 });
      assert.deepEqual(runs.answer("w", "q2", { outcome: "answered" }), { ok: true });
      assert.deepEqual(await waiting, { outcome: "answered" });
      const forever = runs.awaitAnswer("w", "q3", { within: null });
      runs.endRun("w", { status: "stopped" });
      assert.equal(await forever, null, "no wait: until the person answers, or the run ends");
    } finally {
      runs.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Now says a turn went on past a card nobody answered", () => {
  test("its fold counts the lapsed ask-ends; its row says so at work and once done", () => {
    const f = blankFold();
    foldEvents(f, [
      { n: 1, type: "ask", round: 1, id: "q1", kind: "permission", question: "May I run this command?" },
      { n: 2, type: "ask-end", round: 1, id: "q1", outcome: "answered", words: [], lapsed: 600 },
      { n: 3, type: "ask", round: 1, id: "q2", kind: "permission", question: "May I?" },
      { n: 4, type: "ask-end", round: 1, id: "q2", outcome: "answered", words: ["Allow"] },
    ]);
    assert.deepEqual([f.unanswered, f.ask], [1, null]);
    assert.deepEqual([unansweredWords(1), unansweredWords(3)], ["went on past a card you didn't answer", "went on past 3 cards you didn't answer"]);
    const t = Date.now();
    const base = { kind: "agent-turn", startedAt: t - 60_000, events: 4, meta: { chain: "c1", model: "opus" } };
    const rows = (/** @type {any} */ r, /** @type {Map<string, any>} */ folds) =>
      nowRows({ runs: [r], folds, threads: new Map(), holders: new Map(), now: t, chats: () => ({ title: "Ship it", project: "app", when: t, unread: true }), unread: new Set(["c1"]) });
    const working = rows({ ...base, id: "r1", status: "running", endedAt: null }, new Map([["r1", f]]));
    assert.match(String(working.works[0]?.fact), /went on past a card you didn't answer$/, JSON.stringify(working));
    const done = rows({ ...base, id: "r2", status: "done", endedAt: t - 1_000, summary: { unanswered: 2 } }, new Map());
    assert.equal(done.done[0]?.fact, "finished · went on past 2 cards you didn't answer");
    const plain = rows({ ...base, id: "r3", status: "done", endedAt: t - 1_000 }, new Map());
    assert.equal(plain.done[0]?.fact, "finished");
  });
});

describe("cards nobody answers, through a running Filament", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** What Filament's loop sent its model. @type {any[]} */
  const sent = [];
  const PUSH = { type: "tool_use", id: "b1", name: "bash", input: { command: "git push --force origin main" } };
  /** @param {any[]} blocks @param {string} [stop] */
  const reply = (blocks, stop = "end_turn") => anthropicReply("", { model: "brain-model", stop, blocks, usage: { input_tokens: 30, output_tokens: 7 } });
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-card-wait-"));
    mkdirSync(join(root, "project"));
    writeFileSync(join(root, "project", "README.md"), "hello\n");
    up = await fakeUpstream(async (call) => {
      if (call.kind !== "anthropic") return undefined;
      sent.push(call.body);
      return /push it/.test(JSON.stringify(call.body?.messages?.at(-1) ?? "")) ? reply([PUSH], "tool_use") : reply([{ type: "text", text: "Went on without it." }]);
    });
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "coder", name: "coder", type: "acp", acp: { command: NODE, args: [FAKE], cwdDefault: join(root, "project"), permissions: "allow-all", hints: false } },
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
   * A chat of Filament's loop on `loop`, whose turn paused on the push's card. @param {Record<string, unknown>} loop
   * @param {string} [cwd]
   */
  const paused = async (loop, cwd = join(root, "project")) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd, model: "agent/brain-model", preset: "plain", settings: { loop } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    const t = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "push it", stream: false } });
    assert.equal(t.status, 200, await t.clone().text());
    assert.equal((await transcript(id)).paused?.kind, "permission", "the push waits for a yes");
    return id;
  };
  /** @param {string} id */
  const transcript = async (id) => /** @type {any} */ (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript?limit=10&work=0`)).json());
  /** The chat's turns, once `n` are over. @param {string} id @param {number} n */
  const turnsOver = (id, n) =>
    until(async () => {
      const t = await transcript(id);
      return (t.turns || []).length >= n && t.turns.slice(0, n).every((/** @type {any} */ x) => x.final) ? t : null;
    }, `the chat's turn ${n}`, { timeoutMs: 20_000 });
  /** What the model read of the push's call. @returns {string} */
  const pushResult = () => {
    const block = sent.flatMap((b) => b?.messages || []).flatMap((m) => (Array.isArray(m?.content) ? m.content : [])).findLast((c) => c?.type === "tool_result" && c.tool_use_id === "b1");
    return JSON.stringify(block?.content ?? "");
  };
  /** Filament's own turn past the card, as it asks for it. @param {string} id */
  const filamentsNo = (id) => shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { by: "unanswered", stream: false } });
  /** @param {string} id @param {number} n */
  const keptAsked = (id, n) => {
    const archive = /** @type {any} */ (shim.app).memory.archive;
    const stored = archive.metaOf(id, ["paused"]).paused;
    archive.mergeMeta(id, { paused: { ...stored, at: Date.now() - n } });
  };

  test("Filament's loop: past the chat's wait Filament says no for the person, and the turn goes on past the call", async () => {
    sent.length = 0;
    const id = await paused({ cardWait: 0.01 });
    const t = await turnsOver(id, 2);
    const own = t.turns[1];
    assert.equal(own.by, "unanswered", JSON.stringify(own));
    assert.ok(JSON.stringify(own.user).includes(unansweredLine(600)), JSON.stringify(own.user));
    assert.match(JSON.stringify(own.final), /Went on without it\./);
    assert.equal(t.paused ?? null, null, "the card waits no more");
    assert.ok(pushResult().includes(JSON.stringify(unansweredText(600)).slice(1, -1)), pushResult());
    const run = shim.app.runs.listRuns({ limit: 50 }).find((m) => m.meta?.chain === id && m.unanswered);
    assert.equal(run?.unanswered, 1, "its run counts the card");
    const ended = /** @type {any} */ (await (await shim.api(`/api/runs/${encodeURIComponent(String(run?.id))}/events?since=0&limit=5000`)).json()).events.find((/** @type {any} */ e) => e.type === "ask-end");
    assert.deepEqual([ended?.lapsed, ended?.words], [600, ["Not answered in 1 s: Filament said no for you, and the agent went on without it"]]);
  });

  test("a card whose wait went by while Filament was stopped is answered as Filament starts; one still in its wait is not", async () => {
    sent.length = 0;
    const id = await paused({});
    const early = await filamentsNo(id);
    assert.deepEqual([early.status, (await early.json()).unanswered], [409, "waiting"], "ten minutes are not over");
    assert.equal((await transcript(id)).paused?.kind, "permission");
    keptAsked(id, 11 * MINUTE);
    assert.ok(shim.app.sessions.watchCardWaits() >= 1, "watched again");
    const t = await turnsOver(id, 2);
    assert.equal(t.turns[1].by, "unanswered");
    assert.ok(JSON.stringify(t.turns[1].user).includes(unansweredLine(10 * MINUTE)), JSON.stringify(t.turns[1].user));
    assert.ok(pushResult().includes("nobody answered its card in 10 min"), pushResult());
  });

  test("Until I answer: the card waits for the person however long it has", async () => {
    const id = await paused({ cardWait: 0 });
    keptAsked(id, 60 * MINUTE);
    shim.app.sessions.watchCardWaits();
    const refused = await filamentsNo(id);
    assert.deepEqual([refused.status, (await refused.json()).unanswered], [409, "waiting"]);
    await new Promise((r) => setTimeout(r, 800));
    const t = await transcript(id);
    assert.deepEqual([t.turns.length, t.paused?.kind], [1, "permission"], "no turn of Filament's: the card still waits");
  });

  /** @param {number} ms */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // (fails before: yes — the turn refused Filament's no, its folder gone; its end watched the card again at once, and
  // Filament said no again and again until the card's six hours were out; and, under load, the folder could not be
  // removed while Still open's read of it ran on, or was removed only after Filament's no had gone)
  test("a no the turn refuses — the chat's folder gone — is said once: the card waits for the person", async () => {
    const folder = join(root, "gone-soon");
    mkdirSync(folder);
    // The card waits its ten minutes: the folder goes before Filament's no can come.
    const id = await paused({}, folder);
    // Still open's read of the chat's folder, which its turn began and did not wait for, has landed: on Windows a folder
    // a process works in cannot be removed, and its git works there.
    await shim.app.stillOpen.refresh(id);
    rmSync(folder, { recursive: true, force: true });
    keptAsked(id, 11 * MINUTE);
    assert.ok(shim.app.sessions.watchCardWaits() >= 1, "its wait is over");
    const nos = async () => ((await transcript(id)).turns || []).filter((/** @type {any} */ x) => x.by === "unanswered").length;
    await until(async () => (await nos()) > 0 || null, "Filament's no", { timeoutMs: 10_000 });
    await sleep(1500);
    assert.equal(await nos(), 1, "said once");
    assert.equal((await transcript(id)).paused?.kind, "permission", "the card waits for the person");
  });

  // (fails before: yes — Filament said no for the person in a chat they had stopped, and the agent worked on)
  test("a chat the person stopped keeps its card for them", async () => {
    const id = await paused({});
    const s = await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    assert.equal(s.status, 200, await s.clone().text());
    keptAsked(id, 11 * MINUTE);
    shim.app.sessions.watchCardWaits();
    const refused = await filamentsNo(id);
    assert.deepEqual([refused.status, (await refused.json()).unanswered], [409, "stopped"]);
    await sleep(800);
    const t = await transcript(id);
    assert.deepEqual([t.turns.length, t.paused?.kind], [1, "permission"], "no turn of Filament's: the card waits");
  });

  // (fails before: yes — a press named no card: an Allow queued behind Filament's no ran the next card's call)
  test("a press answers the card it was pressed on, or nothing", async () => {
    const id = await paused({});
    assert.equal((await transcript(id)).paused?.call, "b1", "the transcript's card names its call");
    const run = shim.app.runs.listRuns({ limit: 50 }).find((m) => m.meta?.chain === id);
    const ask = /** @type {any[]} */ ((await (await shim.api(`/api/runs/${encodeURIComponent(String(run?.id))}/events?since=0&limit=5000`)).json()).events).find((e) => e.type === "ask");
    assert.equal(ask?.call, "b1", "so does the live ask");
    const at = `/api/sessions/${encodeURIComponent(id)}/turns`;
    const stale = await shim.api(at, { method: "POST", body: { content: "Deny", allow: false, card: "toolu_gone", stream: false } });
    assert.deepEqual([stale.status, (await stale.json()).card], [409, "gone"]);
    assert.equal((await transcript(id)).paused?.kind, "permission", "the card still waits");
    const own = await shim.api(at, { method: "POST", body: { content: "not now", allow: false, card: "b1", stream: false } });
    assert.equal(own.status, 200, await own.clone().text());
    assert.equal((await turnsOver(id, 2)).paused ?? null, null, "its own card it answers");
  });

  // (fails before: yes — a card already waiting kept the wait it was first watched for: one left to Until I answer
  // waited on after a wait was set)
  test("a wait set anew reaches the card already waiting; more than six hours is refused", async () => {
    const id = await paused({ cardWait: 0 });
    keptAsked(id, 11 * MINUTE);
    shim.app.sessions.watchCardWaits();
    await sleep(300);
    assert.equal((await transcript(id)).turns.length, 1, "Until I answer: it waits");
    const settings = `/api/sessions/${encodeURIComponent(id)}/settings`;
    const over = await shim.api(settings, { method: "PATCH", body: { patch: { loop: { cardWait: 361 } } } });
    assert.equal(over.status, 400, await over.clone().text());
    const set = await shim.api(settings, { method: "PATCH", body: { patch: { loop: { cardWait: 10 } } } });
    assert.equal(set.status, 200, await set.clone().text());
    const t = await turnsOver(id, 2);
    assert.equal(t.turns[1].by, "unanswered", "ten minutes are over: Filament said no for the person");
  });

  test("a coding agent: past the chat's wait its request is refused in Filament's words, and its turn goes on", async () => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: join(root, "project"), model: "coder/fake-a", preset: "plain", settings: { loop: { permissions: "ask", cardWait: 0.01 } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "~permbash", stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    const runId = String(res.headers.get("x-filament-request-id"));
    let said = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") said += data.delta?.text ?? "";
    assert.match(said, /permbash: reject/, "the agent heard no, and its turn went on to its end");
    const events = /** @type {any[]} */ ((await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events);
    const end = events.find((e) => e.type === "ask-end");
    assert.deepEqual([end?.outcome, end?.lapsed, end?.words], ["answered", 600, ["Not answered in 1 s: Filament said no for you, and the agent went on without it"]]);
    const record = await until(async () => {
      const x = await shim.record(runId);
      return x?.acp?.run ? x : null;
    }, "the record");
    assert.ok((record.changes || []).includes("permission: coder's request to run `rm -rf build` — refused: nobody answered its card in 1 s (ask mode)"), JSON.stringify(record.changes));
    assert.equal(shim.app.runs.listRuns({ limit: 50 }).find((m) => m.id === runId)?.unanswered, 1);
  });
});

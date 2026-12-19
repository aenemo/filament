// @ts-check
// A lead chat's Threads pane (the owner's design of 11-30, "Left bar, limits and threads", screen 6; the owner's answers
// of 12-02): its threads in words (lib/threads-pane.js) — Needs you, then Working, then Done, each thread's own under it,
// an archived one left out —, each card's facts, its request answered in place with Allow once or Deny, its Archive where
// nothing is left to merge; the pane on the stub document (panes/threads-pane.js); and the header's Threads button,
// shown while the chat has threads and marked while one needs you (panes/pane-buttons.js), as the page wires it (app.js),
// and the Agents tab's line on the same threads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stubDocument } from "./helpers/dom-stub.js";
import { RETRY_MS, readAsks } from "../src/ui/harness/desk-inbox.js";
import {
  ALLOW_ONCE, DENY, NO_THREADS, OPEN_ON_NEEDS, THREADS_FOOT, THREADS_LINE_OPENS, askShown, broughtWords, holdArchived, lastLetterFrom, mergedOf, nothingToMerge, thereRowWords, thereState, threadCardFacts, threadsLine, threadsMark,
  threadsUnder,
} from "../src/ui/harness/lib/threads-pane.js";
import { runnerWords } from "../src/ui/harness/lib/thread-letters.js";
import { refreshThreadsPane, renderThreadsPane, threadCardsHeard } from "../src/ui/harness/panes/threads-pane.js";
import { createPaneHost } from "../src/ui/harness/panes/pane-host.js";
import { createPaneButtons } from "../src/ui/harness/panes/pane-buttons.js";

/** @typedef {import("../src/ui/harness/lib/threads-pane.js").ChatNow} ChatNow */

/** A chat as the page knows it: these facts over a done one's in the lead's folder. @param {Partial<ChatNow>} [o] @returns {ChatNow} */
const chatNow = (o = {}) => ({ listed: true, archived: false, title: "", on: null, state: "done", fact: "", cwd: "H:\\repo", place: null, agents: [], threads: [], at: 0, ...o });
/** The lead's place: on its base. */
const LEAD_PLACE = { ok: true, place: "H:/repo", base: "main", onBase: true, branch: "main", head: "a1b2c3d", ahead: 0, behind: 0, fresh: false, uncommitted: { files: 0 } };
/** A thread's place apart from its base: a branch with commits of its own, all of them in main, unless `o` says else. @param {any} [o] */
const apart = (o = {}) => ({ ok: true, place: "H:/repo-threads/x", base: "main", onBase: false, branch: "th/x", head: "d4e5f6a", ahead: 0, behind: 3, fresh: false, uncommitted: { files: 0 }, ...o });
const CODEX = { model: "gpt-5.5", agent: "codex", upstream: "cx" };
const KNOWN = { accounts: [{ upstream: "cx", agentName: "Codex" }], models: [], upstreams: [] };
/** A permission a thread waits on, as its machine lists it. @param {string} id @param {string} command */
const permission = (id, command) => ({ id, kind: "permission", from: "chat", command, options: [{ id: "allow", label: "Allow" }, { id: "deny", label: "Deny" }], at: 1 });
/**
 * A thread on another machine as its stand-in here says it (`ChatNow.there`, app/remote-threads.js `standInOf`): on the
 * Mac, at rest, its work coming back onto thread/hello, none come yet, unless `o` says else.
 * @param {Partial<import("../src/ui/harness/lib/threads-pane.js").StandIn>} [o] @returns {import("../src/ui/harness/lib/threads-pane.js").StandIn}
 */
const standIn = (o = {}) => ({ machine: { id: "m-mac", name: "Mac" }, chat: "c-there", branch: "thread/hello", state: "rests", why: null, came: false, back: null, ...o });
/** Its facts as the page knows them: its state ranked from its state there (sidebar.js `chatNow`). @param {Partial<import("../src/ui/harness/lib/threads-pane.js").StandIn>} [o] @param {Partial<ChatNow>} [more] */
const thereNow = (o = {}, more = {}) => {
  const there = standIn(o);
  return chatNow({ title: "Hello", state: thereState(there.state), there, cwd: "H:\\repo", ...more });
};

// (fails before: yes — lib/threads-pane.js did not exist: nothing ordered a lead's threads)
test("a lead's threads: Needs you, then Working, then Done (a failed one among them), newest first; each thread's own under it; an archived one left out; a loop cut", () => {
  const world = new Map(Object.entries({
    L: chatNow({ threads: ["t-list", "t-done-old"] }),
    "t-needs": chatNow({ state: "needs", at: 10 }),
    "t-works": chatNow({ state: "works", at: 20 }),
    "t-done-old": chatNow({ at: 30 }),
    "t-done-new": chatNow({ at: 40, threads: ["t-grand"] }),
    "t-grand": chatNow({ at: 35, threads: ["t-done-new", "L"] }),
    "t-failed": chatNow({ state: "failed", at: 45 }),
    "t-list": chatNow({ state: "works", at: 50 }),
    "t-arch": chatNow({ at: 60 }),
    "t-gone": chatNow({ at: 70, archived: true }),
  }));
  const now = (/** @type {string} */ id) => world.get(id) || null;
  /** @type {{ id: string, archived?: boolean }[]} */
  const started = ["t-done-old", "t-works", "t-needs", "t-done-new", "t-failed", "t-gone"].map((id) => ({ id }));
  const read = { started: [...started, { id: "t-arch", archived: true }] };
  const order = () => threadsUnder("L", read, now).map((t) => `${t.id}:${t.step}:${t.parent}`);
  assert.deepEqual(order(), [
    "t-needs:1:L",
    "t-list:1:L",
    "t-works:1:L",
    "t-failed:1:L",
    "t-done-new:1:L",
    "t-grand:2:t-done-new",
    "t-done-old:1:L",
  ], "the list's thread with the transcript's; the transcript's archived one, and the list's, left out; a link back to the lead or up cut");
  // A done thread whose own thread now needs you stands with those that need you, newest first among them.
  world.set("t-grand", chatNow({ state: "needs", at: 35 }));
  assert.deepEqual(order().slice(0, 3), ["t-done-new:1:L", "t-grand:2:t-done-new", "t-needs:1:L"]);
  assert.deepEqual(threadsUnder("L", null, () => null), [], "a chat with no threads");
});

// (fails before: yes — an archived thread was left out with every thread under it, so its own, unarchived — Only this
// chat — left the pane too; nothing said whose thread a card was)
test("a thread archived alone leaves its own on the pane, where it stood: under the nearest chat above it not archived, its starter still named for its letters, its card saying whose thread it is", () => {
  const world = new Map(Object.entries({
    L: chatNow({ title: "Ship remote access v2", threads: ["mid"] }),
    mid: chatNow({ title: "Pairing", archived: true, threads: ["kid", "deep"] }),
    kid: chatNow({ title: "Pairing tests", threadOf: "mid", ofWords: "Thread of Pairing", at: 2, threads: ["grand"] }),
    grand: chatNow({ title: "Pairing fixtures", threadOf: "kid", at: 1 }),
    deep: chatNow({ title: "Pairing icons", archived: true, threads: ["leaf"] }),
    leaf: chatNow({ title: "Icon sizes", threadOf: "deep", ofWords: "Thread of Pairing icons", at: 3 }),
    other: chatNow({ title: "Docs", at: 4 }),
  }));
  const now = (/** @type {string} */ id) => world.get(id) || null;
  const at = threadsUnder("L", { started: [{ id: "mid", archived: true }, { id: "other" }] }, now);
  assert.deepEqual(at.map((t) => `${t.id}:${t.step}:${t.parent}:${t.under}`), [
    "other:1:L:L",
    "leaf:1:deep:L",
    "kid:1:mid:L",
    "grand:2:kid:kid",
  ], "archived ones passed through, two deep; their own hung under the lead, each in the pane's order");
  /** @param {string} id */
  const card = (id) => {
    const t = /** @type {import("../src/ui/harness/lib/threads-pane.js").ThreadAt} */ (at.find((x) => x.id === id));
    return threadCardFacts({ at: t, now: /** @type {ChatNow} */ (now(id)), lead: now(t.parent), started: null, letter: null, asks: [], runner: "" });
  };
  assert.deepEqual(["other", "leaf", "kid", "grand"].map((id) => card(id).of), ["", "Thread of Pairing icons", "Thread of Pairing", ""], "only one drawn away from its starter says whose it is");
  world.set("kid", chatNow({ title: "Pairing tests", threadOf: "mid", at: 2 }));
  assert.equal(card("kid").of, "Thread of Pairing", "no byline read: its starter's name");
});

// (fails before: yes — the card of a last letter whose words were not there said one of the chats was private, which
// neither is)
test("a thread's card: its maker and name, model · effort · runner, its branch merged or not, its state, its last letter, how many agents it runs", () => {
  const letters = [
    { way: "in", with: { id: "t1", title: "Docs" }, at: 5, words: true, subject: "", text: "First draft.", chars: 12 },
    { way: "in", with: { id: "t1", title: "Docs" }, at: 9, words: true, subject: "", text: "Docs updated: GUIDE.md and the skill.", chars: 37 },
    { way: "out", with: { id: "t1", title: "Docs" }, at: 11, words: true, subject: "", text: "Thanks.", chars: 7 },
    { way: "in", with: { id: "t2", title: "Tests" }, at: 12, words: true, subject: "", text: "Not mine.", chars: 9 },
  ];
  const letter = lastLetterFrom(/** @type {any} */ (letters), "t1");
  assert.equal(letter?.text, "Docs updated: GUIDE.md and the skill.", "its own newest letter in, never one the lead wrote it, nor another's");
  const t = chatNow({ title: "Docs", on: CODEX, place: apart({ branch: "th/docs" }), agents: [{ model: "claude-opus-5-5" }, null] });
  const f = threadCardFacts({ at: { id: "t1", step: 1, parent: "L" }, now: t, lead: chatNow({ place: LEAD_PLACE }), started: { on: CODEX, effort: "high" }, letter, asks: [], runner: runnerWords(CODEX, KNOWN) });
  assert.equal(f.title, "Docs");
  assert.equal(f.maker.key, "openai");
  assert.equal(f.sub, "GPT-5.5 · high · Codex");
  assert.equal(f.branch, "th/docs");
  assert.equal(f.merged, true);
  assert.deepEqual([f.state, f.stateWords], ["done", "Done"]);
  assert.equal(f.letter, "Docs updated: GUIDE.md and the skill.");
  assert.equal(f.ask, null);
  assert.equal(f.agentsWords, "2 agents");
  assert.deepEqual(f.agents.map((m) => m.key), ["anthropic", "other"]);
  // One whose kept words could not be opened: the card says so instead.
  const hidden = threadCardFacts({ at: { id: "t1", step: 1, parent: "L" }, now: t, lead: null, started: null, letter: /** @type {any} */ ({ way: "in", with: { id: "t1" }, at: 1, words: false, text: "", chars: 0 }), asks: [], runner: "" });
  assert.deepEqual([hidden.letter, hidden.letterNote], ["", "Its words could not be read here."]);
  // Waiting on you, the request shows instead of the letter.
  const waits = threadCardFacts({ at: { id: "t1", step: 2, parent: "t0" }, now: { ...t, state: "needs" }, lead: null, started: null, letter, asks: readAsks({ asks: [permission("ask-1", "npm test")] }), runner: "" });
  assert.deepEqual([waits.stateWords, waits.letter, waits.ask?.command, waits.ask?.answerable, waits.step], ["Needs you", "", "npm test", true, 2]);
  assert.equal(threadCardFacts({ at: { id: "t1", step: 1, parent: "L" }, now: { ...t, state: "works" }, lead: null, started: null, letter, asks: [], runner: "" }).stateWords, "Working");
});

// (fails before: yes — merged was said of no thread)
test("merged: a branch apart from its base with commits of its own, all in its base, nothing uncommitted; nothing to merge: the lead's folder or place, or no commits off its base", () => {
  assert.equal(mergedOf(apart()), true);
  assert.equal(mergedOf(apart({ ahead: 2 })), false, "commits not in main yet");
  assert.equal(mergedOf(apart({ fresh: true })), false, "a branch never moved has nothing merged: it has nothing to merge");
  assert.equal(mergedOf(apart({ uncommitted: { files: 3 } })), false, "work not committed");
  assert.equal(mergedOf(LEAD_PLACE), false, "on the base itself");
  assert.equal(mergedOf(apart({ ok: false })), false);
  assert.equal(mergedOf(null), false, "not read yet");

  const lead = chatNow({ cwd: "H:\\repo", place: LEAD_PLACE });
  assert.equal(nothingToMerge(chatNow({ cwd: "h:/Repo/" }), lead), true, "the lead's folder, however its path is spelled");
  assert.equal(nothingToMerge(chatNow({ cwd: "H:\\repo\\sub", place: { ...LEAD_PLACE } }), lead), true, "the place git names the lead's");
  assert.equal(nothingToMerge(chatNow({ cwd: "H:\\wt", place: apart({ fresh: true }) }), lead), true, "a branch made and never moved");
  assert.equal(nothingToMerge(chatNow({ cwd: "H:\\wt", place: { ...LEAD_PLACE, place: "H:/wt" } }), lead), true, "its own folder on the base");
  assert.equal(nothingToMerge(chatNow({ cwd: "H:\\wt", place: apart({ fresh: true, uncommitted: { files: 1 } }) }), lead), false, "work not committed");
  assert.equal(nothingToMerge(chatNow({ cwd: "H:\\wt", place: apart({ ahead: 2 }) }), lead), false);
  assert.equal(nothingToMerge(chatNow({ cwd: "H:\\wt" }), lead), false, "not read yet");
});

// (fails before: yes — the owner's addition of 12-02: no card had Archive)
test("Archive stands on a done thread alone, merged or with nothing to merge", () => {
  const lead = chatNow({ cwd: "H:\\repo", place: LEAD_PLACE });
  /** @param {Partial<ChatNow>} o */
  const archivable = (o) => threadCardFacts({ at: { id: "t", step: 1, parent: "L" }, now: chatNow({ cwd: "H:\\wt", ...o }), lead, started: null, letter: null, asks: [], runner: "" }).archivable;
  assert.equal(archivable({ place: apart() }), true, "merged");
  assert.equal(archivable({ place: apart({ fresh: true }) }), true, "no commits off its base");
  assert.equal(archivable({ cwd: "H:\\repo" }), true, "the lead's folder");
  assert.equal(archivable({ place: apart({ ahead: 1 }) }), false, "something left to merge");
  assert.equal(archivable({ place: apart(), state: "works" }), false, "at work");
  assert.equal(archivable({ place: apart(), state: "needs" }), false, "waiting on you");
  assert.equal(archivable({ place: apart(), state: "failed" }), false, "its last run failed");
  assert.equal(archivable({}), false, "its place not read");
});

// (fails before: yes — the remote threads plan's rt3a: a thread on another machine's card said nothing of where it ran,
// its state there or its branch here, and offered neither Bring back nor Open on its machine)
test("a thread on another machine's card: on its machine, its state there in its pill, the branch its work comes onto here, no request read; Bring back where it rests with a branch, Archive where nothing came onto it", () => {
  const lead = chatNow({ cwd: "H:\\repo", place: LEAD_PLACE });
  const asks = readAsks({ asks: [permission("p1", "npm test")] });
  /** @param {Partial<import("../src/ui/harness/lib/threads-pane.js").StandIn>} [o] */
  const card = (o) => threadCardFacts({ at: { id: "t", step: 1, parent: "L" }, now: thereNow(o), lead, started: null, letter: null, asks, runner: "" });
  const rests = card();
  assert.deepEqual([rests.state, rests.stateWords, rests.branch, rests.merged, rests.ask, rests.archivable], ["done", "Done", "thread/hello", false, null, true]);
  assert.deepEqual(rests.there, { machine: { id: "m-mac", name: "Mac" }, chat: "c-there", state: "rests", line: "On Mac", bring: true });
  assert.deepEqual([card({ came: true }).archivable, card({ came: true }).there?.bring], [false, true], "its work came onto its branch: something to look at before it goes, so no Archive here");
  assert.deepEqual([card({ branch: null }).branch, card({ branch: null }).there?.bring, card({ branch: null }).archivable], ["", false, true], "no branch kept here: nothing to bring, nothing come");
  const asking = card({ state: "asks" });
  assert.deepEqual([asking.state, asking.stateWords, asking.ask, asking.there?.line, asking.there?.bring, asking.archivable], ["needs", "Needs you", null, "On Mac · it asks you there", false, false], "its questions are answered there: none read or shown here");
  const works = card({ state: "works" });
  assert.deepEqual([works.state, works.stateWords, works.there?.bring, works.archivable], ["works", "Working", false, false]);
  assert.deepEqual(
    [card({ state: "away", why: "connection refused" }), card({ state: "ended", why: "this device was revoked there" }), card({ state: "archived" })].map((c) => [c.state, c.stateWords, c.there?.line, c.there?.bring, c.archivable]),
    [
      // (fails before: yes — rt5's second read: Archive stood on a thread whose machine was away, though it may still work there)
      ["done", "Away", "On Mac · does not answer now (connection refused)", false, false],
      ["done", "Out of reach", "On Mac · out of reach: this device was revoked there", false, true],
      ["done", "Archived", "On Mac", false, true],
    ],
    "no read says it moves now: among the done, its pill saying why; Archive where it rests, is out of reach or archived there, not while its machine is away");
  assert.equal(card({ back: "the branch moved meanwhile" }).there?.line, "On Mac · its work did not come back: the branch moved meanwhile");
  assert.equal(card({ state: "ended", why: "gone", back: "the branch moved meanwhile" }).there?.line, "On Mac · out of reach: gone", "out of reach: nothing more comes, so no word on its last");
  // The left bar's line under its name: its machine, and whether that answers.
  assert.deepEqual([standIn(), standIn({ state: "away" }), standIn({ state: "ended" }), standIn({ state: "works" })].map(thereRowWords), ["On Mac", "On Mac · does not answer now", "On Mac · out of reach", "On Mac"]);
  assert.deepEqual(["asks", "works", "rests", "away", "ended", "archived"].map((s) => thereState(/** @type {any} */ (s))), ["needs", "works", "done", "done", "done", "done"]);
});

test("a thread card identifies the branch in every workspace repository", () => {
  for (const moved of [true, false]) {
    const r = broughtWords({ ok: true, moved, branch: "thread/w", tips: [{ prefix: "game" }, { prefix: "tools" }], left: [{ path: "game/held" }] });
    assert.match(r.words, /thread\/w in 2 repositories/);
    assert.match(r.words, /1 file/);
  }
});

// (fails before: yes — rt3a: no Bring back on the page said what came)
test("what a Bring back came to: nothing new, its work onto its branch with the files git's conflict markers hold and those kept off it, or why not and whether it is asked for again", () => {
  assert.deepEqual(broughtWords({ ok: true, moved: false, tip: "abc", marked: [], left: [], branch: "thread/hello" }), { words: "Nothing new came: thread/hello holds what it changed there.", ok: true });
  assert.deepEqual(broughtWords({ ok: true, moved: true, tip: "abc", marked: [], left: [], branch: "thread/hello" }), { words: "Its work came onto thread/hello. Look at it before you merge it.", ok: true });
  assert.deepEqual(broughtWords({ ok: true, moved: true, tip: "abc", marked: ["a.js"], left: [{ path: "b.bin", why: "too big" }, { path: "c.bin", why: "too big" }], branch: "thread/hello" }).words,
    "Its work came onto thread/hello; git's conflict markers in 1 file; 2 files stay off it, as the branch holds them. Look at it before you merge it.");
  assert.deepEqual(broughtWords({ ok: true, moved: true, tip: "abc", marked: ["a.js", "b.js"], left: [{ path: "c.bin", why: "too big" }] }).words,
    "Its work came onto its branch; git's conflict markers in 2 files; 1 file stays off it, as the branch holds it. Look at it before you merge it.");
  assert.deepEqual(broughtWords({ ok: false, error: "Mac does not answer", again: true }), { words: "Not brought back: Mac does not answer. Filament retries pending work when the thread is idle.", ok: false });
  assert.deepEqual(broughtWords({ ok: false, error: "it keeps no branch here: what it changes stays on its machine", again: false }).words, "Not brought back: it keeps no branch here: what it changes stays on its machine.");
});

// (fails before: yes — no card showed a thread's request)
test("the request a card shows: the first permission answered here, else the first ask, said in its chat", () => {
  const asks = readAsks({ asks: [{ id: "q1", kind: "question", from: "chat", question: "Which port?", options: [], words: true, at: 1 }, permission("p1", "npm test")] });
  assert.deepEqual(askShown(asks), { id: "p1", head: "Asks to run", command: "npm test", answerable: true, apart: "" });
  assert.deepEqual(askShown(asks.slice(0, 1)), { id: "q1", head: "Which port?", command: "", answerable: false, apart: "Answer it in its chat" });
  const edit = readAsks({ asks: [{ ...permission("e1", ""), form: { judged: { changes: [{ path: "a.js" }] } } }] });
  assert.deepEqual(askShown(edit), { id: "e1", head: "Asks your leave", command: "", answerable: false, apart: "Its changes are shown in its chat" });
  assert.equal(askShown([]), null);
});

// (fails before: yes — nothing said which thread needed you)
test("the Threads button's dot: the thread that needs you by its name, or how many; none while none does", () => {
  assert.equal(threadsMark([{ title: "Docs", state: "done" }, { title: "Tests", state: "works" }]), null);
  assert.equal(threadsMark([{ title: "Docs", state: "done" }, { title: "Tests", state: "needs" }]), "Tests needs you");
  assert.equal(threadsMark([{ title: "Docs", state: "needs" }, { title: "Tests", state: "needs" }]), "2 threads need you");
});

// (fails before: yes — the owner's of 12-02: the Agents tab said nothing of the threads the chat started; threadsLine did
// not exist)
test("the Agents tab's line on a chat's threads: how many, and how many need you; its tip says what it opens and names the one that waits; none while it has none", () => {
  assert.equal(threadsLine([]), null);
  assert.deepEqual(threadsLine([{ title: "Docs", state: "done" }]), { words: "This chat also has 1 thread", title: THREADS_LINE_OPENS });
  assert.deepEqual(threadsLine([{ title: "Docs", state: "done" }, { title: "Tests", state: "needs" }, { title: "Pairing", state: "works" }]),
    { words: "This chat also has 3 threads · 1 needs you", title: `${THREADS_LINE_OPENS}. Tests needs you` });
  assert.deepEqual(threadsLine([{ title: "Docs", state: "needs" }, { title: "Tests", state: "needs" }, { title: "Pairing", state: "failed" }]),
    { words: "This chat also has 3 threads · 2 need you", title: `${THREADS_LINE_OPENS}. 2 threads need you` });
  assert.match(THREADS_LINE_OPENS, /^The Threads pane beside the chat/, "its tip says what it opens");
});

/** A promise and its two hands. */
function hold() {
  /** @type {(v?: any) => void} */
  let resolve = () => {};
  /** @type {(e?: any) => void} */
  let reject = () => {};
  /** @type {Promise<any>} */
  const p = new Promise((y, n) => { resolve = y; reject = n; });
  return { p, resolve, reject };
}
/** What the page's promises settle to. */
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
/** A refusal as the page's api throws one: its words, and its body's. @param {number} status @param {string} error @param {any} [more] */
const refused = (status, error, more = {}) => Object.assign(new Error(error), { status, body: { error, ...more } });

/**
 * A lead with four threads on the stub document: Tests waits on you to run `npm test`, Pairing works with two agents and
 * has a thread of its own, Docs is done and merged. Its replies are the test's own (`reply`).
 */
function leadWorld() {
  const doc = stubDocument();
  const world = new Map(Object.entries({
    L: chatNow({ title: "Ship remote access v2", state: "works", place: LEAD_PLACE }),
    "t-needs": chatNow({ title: "Tests", state: "needs", fact: "Asks to run npm test", on: CODEX, at: 30, cwd: "H:\\wt\\tests", place: apart({ branch: "th/tests", ahead: 2 }) }),
    "t-works": chatNow({ title: "Pairing", state: "works", on: { model: "glm-5.3" }, at: 20, cwd: "H:\\wt\\pair", agents: [{ model: "claude-opus-5-5" }, { model: "gpt-5.5" }], threads: ["t-grand"] }),
    "t-grand": chatNow({ title: "Pairing tests", at: 10, cwd: "H:\\wt\\pair2", place: apart({ branch: "th/pairing-tests", ahead: 1 }) }),
    "t-done": chatNow({ title: "Docs", at: 40, cwd: "H:\\wt\\docs", place: apart({ branch: "th/docs" }) }),
  }));
  /** @type {{ path: string, init: any }[]} */
  const calls = [];
  /** @type {{ fn: () => void, ms: number }[]} */
  const timers = [];
  /** @type {string[]} */
  const opened = [];
  /** @type {string[]} */
  const archived = [];
  /** @type {string[]} */
  const toasts = [];
  let badge = -1;
  /** The test's replies, by what was asked. @type {Record<string, (path: string) => Promise<any>>} */
  const reply = {
    cards: async (path) => (path === "/sessions/L/thread-cards"
      ? { letters: [{ way: "in", with: { id: "t-done", title: "Docs" }, at: 9, words: true, subject: "", text: "Docs updated: GUIDE.md and the skill.", chars: 37 }], started: [{ threads: [{ id: "t-needs", title: "Tests", on: CODEX, effort: "high" }] }] }
      : { letters: [], started: [] }),
    asks: async () => ({ asks: [permission("ask-1", "npm test")] }),
    answer: () => new Promise(() => {}),
    plan: async (path) => ({ lead: { id: path.split("/")[2], title: "", branch: null, base: null, ahead: null, folder: null }, threads: [] }),
    archive: async (path) => ({ archived: [path.split("/")[2]], folders: [] }),
    bring: async () => ({ ok: true, moved: false, tip: "a1b2c3d", marked: [], left: [], branch: "thread/hello" }),
  };
  const chat = { id: "p1", chainId: "L", threads: { from: null, started: [{ id: "t-needs", title: "Tests" }, { id: "t-works", title: "Pairing" }, { id: "t-done", title: "Docs" }] } };
  /** @type {import("../src/ui/harness/panes/threads-pane.js").ThreadsCtx} */
  const ctx = {
    chat,
    setBadge: (n) => { badge = n; },
    api: (path, init) => {
      calls.push({ path, init });
      if (path.endsWith("/thread-cards")) return reply.cards(path);
      if (path.endsWith("/asks")) return reply.asks(path);
      if (path.endsWith("/answer")) return reply.answer(path);
      if (path.endsWith("/archive")) return init?.method === "POST" ? reply.archive(path) : reply.plan(path);
      if (path.endsWith("/bring-back")) return reply.bring(path);
      return Promise.reject(new Error(`nothing answers ${path}`));
    },
    now: (id) => world.get(id) || chatNow({ listed: false }),
    known: () => KNOWN,
    open: (id) => void opened.push(id),
    archived: (chains) => void archived.push(...chains),
    onToast: (msg) => void toasts.push(msg),
    later: (fn, ms) => void timers.push({ fn, ms }),
  };
  const body = /** @type {any} */ (doc.document.createElement("div"));
  doc.document.body.append(body);
  /** @param {string} id @returns {any} */
  const card = (id) => body.querySelector(`[data-key='thread:${id}']`);
  return {
    doc, world, calls, timers, opened, archived, toasts, reply, ctx, chat, body, card,
    badge: () => badge,
    /** The cards in the pane's order, by their threads. */
    order: () => body.querySelectorAll(".thp-card").map((/** @type {any} */ c) => String(c.getAttribute("data-key")).replace(/^thread:/, "")),
    /** A card's buttons, by their words. @param {string} id @returns {string[]} */
    buttons: (id) => card(id).querySelectorAll("button").map((/** @type {any} */ b) => b.textContent),
    /** @param {string} id @param {string} key @returns {any} */
    press: (id, key) => card(id).querySelector(`button[data-key='${key}']`).dispatch("click"),
    /** @param {string} id @param {string} sel */
    text: (id, sel) => String(card(id)?.querySelector(sel)?.textContent ?? ""),
  };
}

// (fails before: yes — panes/threads-pane.js did not exist: no pane listed a lead's threads)
test("the pane lists a lead's threads, a card each with its facts, its thread's own under it, and Open showing its chat", async () => {
  const w = leadWorld();
  try {
    renderThreadsPane(w.body, w.ctx);
    await settle();
    assert.deepEqual(w.order(), ["t-needs", "t-works", "t-grand", "t-done"]);
    assert.ok(w.card("t-grand").classList.contains("is-under"), "a thread's own, a step in");
    assert.equal(w.badge(), 4);

    assert.equal(w.text("t-needs", ".thp-name"), "Tests");
    assert.equal(w.text("t-needs", ".thp-line"), "GPT-5.5 · high · Codex", "model · effort (its start card's) · runner");
    assert.ok(w.card("t-needs").querySelector(".now-tile.t-maker"), "its maker's mark");
    assert.equal(w.text("t-needs", ".thp-branch"), "th/tests", "not merged: commits ahead");
    assert.equal(w.text("t-needs", ".thp-state"), "Needs you");
    assert.equal(w.text("t-needs", ".thp-ask-head"), "Asks to run");
    assert.equal(w.text("t-needs", ".thp-cmd"), "npm test");
    assert.deepEqual(w.buttons("t-needs"), [ALLOW_ONCE, DENY, "Open"]);
    assert.ok(w.calls.some((c) => c.path === "/sessions/t-needs/asks"), "its asks read, as it needs you");
    assert.ok(!w.calls.some((c) => c.path === "/sessions/t-done/asks"), "a done thread's asks are never read");

    assert.equal(w.text("t-works", ".thp-state"), "Working");
    assert.ok(w.card("t-works").querySelector(".thp-ring"), "a ring turning while it works");
    assert.equal(w.text("t-works", ".thp-line"), "GLM-5.3 · Filament's agent");
    assert.equal(w.text("t-works", ".thp-agents-n"), "2 agents");
    assert.equal(w.card("t-works").querySelectorAll(".thp-agents .mk").length, 2, "their makers' marks");
    assert.deepEqual(w.buttons("t-works"), ["Open"]);

    assert.equal(w.text("t-done", ".thp-branch"), "th/docs · merged");
    assert.equal(w.text("t-done", ".thp-state"), "Done");
    assert.equal(w.text("t-done", ".thp-letter-text"), "Docs updated: GUIDE.md and the skill.", "its last letter");
    assert.deepEqual(w.buttons("t-done"), ["Archive", "Open"]);
    assert.deepEqual(w.buttons("t-grand"), ["Open"], "done, its branch not merged: no Archive");
    assert.ok(w.calls.some((c) => c.path === "/sessions/t-works/thread-cards"), "a thread's own's letters read from its starter");

    w.press("t-done", "open");
    assert.deepEqual(w.opened, ["t-done"]);

    // Drawn again in place: the same cards stand; the feed's word on the lead's letters reads them again.
    const before = w.card("t-needs");
    w.world.set("t-works", { .../** @type {ChatNow} */ (w.world.get("t-works")), state: "done" });
    refreshThreadsPane(w.body, w.ctx);
    assert.equal(w.card("t-needs"), before);
    assert.equal(w.text("t-works", ".thp-state"), "Done");
    const read = w.calls.filter((c) => c.path === "/sessions/L/thread-cards").length;
    threadCardsHeard(["L"]);
    await settle();
    assert.equal(w.calls.filter((c) => c.path === "/sessions/L/thread-cards").length, read + 1);
  } finally {
    w.doc.restore();
  }
});

// (fails before: yes — the outside review's Low: the feed's word on a lead's cards that came while their first read was
// on its way was dropped, the letter it told of missing from the card until the next word)
test("the feed's word on a lead's cards as their first read is on its way reads them again once it answers", async () => {
  const w = leadWorld();
  try {
    const first = hold();
    const cards = w.reply.cards;
    w.reply.cards = (path) => (path === "/sessions/L/thread-cards" && w.calls.filter((c) => c.path === path).length === 1 ? first.p : cards(path));
    renderThreadsPane(w.body, w.ctx);
    await settle();
    threadCardsHeard(["L"]);
    first.resolve({ letters: [], started: [] });
    await settle();
    assert.equal(w.calls.filter((c) => c.path === "/sessions/L/thread-cards").length, 2, "read again");
    assert.equal(w.text("t-done", ".thp-letter-text"), "Docs updated: GUIDE.md and the skill.", "the letter the word told of");
  } finally {
    w.doc.restore();
  }
});

// (fails before: yes — no pane answered a thread's request)
test("Allow once posts to that thread's asks route and is let be — its turn runs inside the reply —, the card saying it went; its asks read again a moment on", async () => {
  const w = leadWorld();
  try {
    renderThreadsPane(w.body, w.ctx);
    await settle();
    w.press("t-needs", "allow");
    const sent = w.calls.filter((c) => c.path.endsWith("/answer"));
    assert.deepEqual(sent, [{ path: "/sessions/t-needs/asks/ask-1/answer", init: { method: "POST", body: { allow: true }, take: false } }]);
    // Its reply never comes (the thread's turn runs on inside it): the card says it went all the same.
    assert.equal(w.text("t-needs", ".thp-went"), "Allowed once: it goes on.");
    assert.deepEqual(w.buttons("t-needs"), ["Open"], "no second press");
    w.press("t-needs", "open");
    assert.equal(w.timers.length, 1);
    const reads = w.calls.filter((c) => c.path === "/sessions/t-needs/asks").length;
    w.reply.asks = async () => ({ asks: [] });
    w.timers[0].fn();
    await settle();
    assert.equal(w.calls.filter((c) => c.path === "/sessions/t-needs/asks").length, reads + 1, "read again");
  } finally {
    w.doc.restore();
  }
});

// (fails before: yes — as above; and a 409 for a page that does not write the thread must reach the person in words)
test("Deny posts allow: false; a refusal — the thread written in another window — comes back to the card in the server's words, its request answerable again", async () => {
  const w = leadWorld();
  try {
    renderThreadsPane(w.body, w.ctx);
    await settle();
    const words = "Another window writes this chat: take it over there to answer";
    w.reply.answer = async () => { throw refused(409, words, { readOnly: true }); };
    w.press("t-needs", "deny");
    assert.deepEqual(w.calls.filter((c) => c.path.endsWith("/answer")).map((c) => c.init.body), [{ allow: false }]);
    assert.equal(w.text("t-needs", ".thp-went"), "Denied: it is told so.");
    await settle();
    assert.equal(w.text("t-needs", ".thp-said"), `Not answered: ${words}`);
    assert.deepEqual(w.buttons("t-needs"), [ALLOW_ONCE, DENY, "Open"], "its asks read again: still waiting, answerable");
  } finally {
    w.doc.restore();
  }
});

// (fails before: yes — a refused read was read again as one that never reached the server: a view-only device's page
// asked a waiting thread's asks every few seconds, refused each time, for as long as the pane stood)
test("a thread's asks refused are not read again on the clock, only as Now's words on it move; one that did not reach the server is, a few seconds on", async () => {
  const w = leadWorld();
  const realNow = Date.now;
  let t = realNow();
  Date.now = () => t;
  try {
    const reads = () => w.calls.filter((c) => c.path === "/sessions/t-needs/asks").length;
    w.reply.asks = async () => { throw refused(403, "a view-only device reads; GET /sessions/t-needs/asks is more than that"); };
    renderThreadsPane(w.body, w.ctx);
    await settle();
    assert.equal(reads(), 1);
    for (let i = 0; i < 3; i++) {
      t += RETRY_MS + 1;
      refreshThreadsPane(w.body, w.ctx);
      await settle();
    }
    assert.equal(reads(), 1, "the server's answer stands");
    w.world.set("t-needs", { .../** @type {ChatNow} */ (w.world.get("t-needs")), fact: "Asks to run npm run lint" });
    refreshThreadsPane(w.body, w.ctx);
    await settle();
    assert.equal(reads(), 2, "another request: read again");
    // Unreached: no status, no answer of the server's.
    w.reply.asks = async () => { throw new TypeError("fetch failed"); };
    w.world.set("t-needs", { .../** @type {ChatNow} */ (w.world.get("t-needs")), fact: "Asks to run npm run build" });
    refreshThreadsPane(w.body, w.ctx);
    await settle();
    assert.equal(reads(), 3);
    refreshThreadsPane(w.body, w.ctx);
    await settle();
    assert.equal(reads(), 3, "not before its time");
    t += RETRY_MS + 1;
    refreshThreadsPane(w.body, w.ctx);
    await settle();
    assert.equal(reads(), 4, "read again once its time came");
  } finally {
    Date.now = realNow;
    w.doc.restore();
  }
});

// (fails before: yes — the pane's Archive wrote the thread's display.archived through the settings PATCH, not the
// archive route th-archive answers with what became of its folder; no toast said what stayed, and the feed's word that
// it was archived, held by the page, took its card off mid-call. And again before the ask: it posted Only this chat
// straight away, its plan never read)
test("Archive on a done, merged thread archives that thread alone through the archive route, Archiving… until it answers whatever the feed says meanwhile; the card leaves and the toast says what stayed; a refusal stays on the card in words", async () => {
  const w = leadWorld();
  try {
    renderThreadsPane(w.body, w.ctx);
    await settle();
    const done = hold();
    w.reply.archive = () => done.p;
    w.press("t-done", "archive");
    await settle();
    assert.deepEqual(w.calls.filter((c) => c.path.endsWith("/archive")), [
      { path: "/sessions/t-done/archive", init: undefined },
      { path: "/sessions/t-done/archive", init: { method: "POST", body: { threads: false } } },
    ], "its plan read, as the left bar's Archive reads it; no thread of its own: no dialog, that thread alone");
    assert.ok(!w.calls.some((c) => c.path.endsWith("/settings")), "never the settings patch");
    const btn = () => w.card("t-done")?.querySelector("button[data-key='archive']");
    assert.equal(btn().textContent, "Archiving…");
    assert.ok(btn().hasAttribute("disabled"), "no second press");
    // The feed says it is archived as the server writes it, before its folder is put away, and the page holds it so:
    // its card stands, Archiving…, until the call answers.
    assert.equal(holdArchived([w.chat], "t-done", true), true);
    refreshThreadsPane(w.body, w.ctx);
    assert.equal(btn()?.textContent, "Archiving…", "its card stands while the call runs");
    assert.ok(btn().hasAttribute("disabled"));
    done.resolve({ archived: ["t-done"], folders: [{ id: "t-done", branch: "th/docs", away: false, why: "git lists no worktree there", uncommitted: false }] });
    await settle();
    assert.equal(w.card("t-done"), null, "archived: it leaves the pane");
    assert.deepEqual(w.archived, ["t-done"], "the page told: it reads its list again");
    assert.deepEqual(w.toasts, ["Chat archived. The archive keeps it. th/docs's folder is kept: git lists no worktree there"], "what stayed, as the left bar's Archive says it");
    assert.equal(w.badge(), 3);

    // Refused: the card stays, saying why, its Archive pressable again, and no toast.
    w.world.set("t-grand", { .../** @type {ChatNow} */ (w.world.get("t-grand")), place: apart({ branch: "th/pairing-tests", fresh: true }) });
    refreshThreadsPane(w.body, w.ctx);
    w.reply.archive = async () => { throw refused(409, "Another window writes this chat"); };
    w.press("t-grand", "archive");
    await settle();
    assert.equal(w.text("t-grand", ".thp-said"), "Not archived: Another window writes this chat");
    assert.deepEqual(w.buttons("t-grand"), ["Archive", "Open"]);
    assert.deepEqual(w.archived, ["t-done"]);
    assert.equal(w.toasts.length, 1);
  } finally {
    w.doc.restore();
  }
});

// (fails before: yes — the remote threads plan's rt3a: a thread on another machine's card had no Bring back and no Open
// on its machine, and its questions were read here, where none are)
test("a thread on another machine on the pane: on its machine, Bring back saying what came or why not, Open on its machine in the app and greyed saying why in a browser, its questions never read here", async () => {
  const w = leadWorld();
  try {
    w.world.set("t-mac", thereNow({}, { at: 50 }));
    w.chat.threads.started.push({ id: "t-mac", title: "Hello" });
    renderThreadsPane(w.body, w.ctx);
    await settle();
    assert.deepEqual(w.order(), ["t-needs", "t-works", "t-grand", "t-mac", "t-done"]);
    assert.deepEqual([w.text("t-mac", ".thp-there"), w.text("t-mac", ".thp-state"), w.text("t-mac", ".thp-branch")], ["On Mac", "Done", "thread/hello"]);
    assert.deepEqual(w.buttons("t-mac"), ["Bring back", "Archive", "Open on Mac", "Open"]);

    // In a browser: Open on greyed, saying why on hover and on a press.
    const openOn = () => w.card("t-mac").querySelector("button[data-key='open-on']");
    assert.deepEqual([openOn().getAttribute("aria-disabled"), openOn().classList.contains("is-off"), openOn().getAttribute("title")], ["true", true, `Open on Mac ${OPEN_ON_NEEDS}`]);
    w.press("t-mac", "open-on");
    assert.deepEqual(w.toasts, [`Open on Mac ${OPEN_ON_NEEDS}`]);
    w.press("t-mac", "open");
    assert.deepEqual(w.opened, ["t-mac"], "Open: its stand-in here");

    // Bring back: Bringing back… until the server answers, then what came.
    const went = hold();
    w.reply.bring = () => went.p;
    w.press("t-mac", "bring");
    await settle();
    const brings = () => w.calls.filter((c) => c.path.endsWith("/bring-back"));
    assert.deepEqual(brings(), [{ path: "/sessions/t-mac/bring-back", init: { method: "POST", body: {} } }]);
    const bringBtn = () => w.card("t-mac").querySelector("button[data-key='bring']");
    assert.deepEqual([bringBtn().textContent, bringBtn().hasAttribute("disabled")], ["Bringing back…", true]);
    w.press("t-mac", "bring");
    assert.equal(brings().length, 1, "no second while one runs");
    went.resolve({ ok: true, moved: true, tip: "d4e5f6a", marked: ["src/a.js"], left: [], branch: "thread/hello" });
    await settle();
    assert.equal(w.text("t-mac", ".thp-brought"), "Its work came onto thread/hello; git's conflict markers in 1 file. Look at it before you merge it.");
    assert.deepEqual([bringBtn().textContent, bringBtn().hasAttribute("disabled")], ["Bring back", false]);
    // A temporary interruption can be retried even if no new turn starts.
    w.reply.bring = async () => { throw refused(409, "Mac does not answer", { ok: false, why: "Mac does not answer", again: true }); };
    w.press("t-mac", "bring");
    await settle();
    assert.equal(w.text("t-mac", ".thp-said"), "Not brought back: Mac does not answer. Filament retries pending work when the thread is idle.");
    assert.equal(w.card("t-mac").querySelector(".thp-brought"), null, "what came before is said no more");

    /** @type {string[][]} */
    const watched = [];
    w.ctx.watch = (id, there) => void watched.push([id, there.machine.name, there.chat]);
    refreshThreadsPane(w.body, w.ctx);
    await settle();
    w.press("t-mac", "watch");
    assert.deepEqual(watched, [["t-mac", "Mac", "c-there"]]);
    assert.deepEqual(w.opened, ["t-mac"]);

    // In the desktop app: Open on shows its chat there in place.
    /** @type {string[][]} */
    const shown = [];
    w.ctx.openOn = (machine, chat, title) => void shown.push([machine.name, chat, String(title)]);
    refreshThreadsPane(w.body, w.ctx);
    assert.deepEqual([openOn().getAttribute("aria-disabled"), openOn().classList.contains("is-off")], [null, false]);
    w.press("t-mac", "open-on");
    assert.deepEqual(shown, [["Mac", "c-there", "Hello"]], "its chat there, named as the page that opens it says");
    assert.equal(w.toasts.length, 1);

    // (fails before: yes — rt5's second read: what the last Bring back came to stood on the card for the pane's life)
    // A new turn there: what the last Bring back came to is said no more.
    w.world.set("t-mac", thereNow({ state: "works" }, { at: 50 }));
    refreshThreadsPane(w.body, w.ctx);
    assert.equal(w.card("t-mac").querySelector(".thp-said"), null, "its turn there moved on");
    w.world.set("t-mac", thereNow({}, { at: 50 }));
    refreshThreadsPane(w.body, w.ctx);
    assert.equal(w.card("t-mac").querySelector(".thp-said"), null, "nor back once it rests again");

    // Its work came onto its branch: no Archive here, something to look at first.
    w.world.set("t-mac", thereNow({ came: true }, { at: 50 }));
    refreshThreadsPane(w.body, w.ctx);
    assert.deepEqual(w.buttons("t-mac"), ["Bring back", "Watch", "Open on Mac", "Open"]);
    // It asks you there: Needs you, newest first, its questions never read here, nothing to press but its ways there.
    w.world.set("t-mac", thereNow({ state: "asks" }, { at: 50 }));
    refreshThreadsPane(w.body, w.ctx);
    await settle();
    assert.deepEqual(w.order(), ["t-mac", "t-needs", "t-works", "t-grand", "t-done"]);
    assert.deepEqual([w.text("t-mac", ".thp-state"), w.text("t-mac", ".thp-there")], ["Needs you", "On Mac · it asks you there"]);
    assert.deepEqual(w.buttons("t-mac"), ["Watch", "Open on Mac", "Open"]);
    assert.ok(!w.calls.some((c) => c.path === "/sessions/t-mac/asks"), "its questions are answered there");
    // Its machine away: among the done, its pill marked off.
    w.world.set("t-mac", thereNow({ state: "away", why: "connection refused" }, { at: 50 }));
    refreshThreadsPane(w.body, w.ctx);
    const pill = w.card("t-mac").querySelector(".thp-state");
    assert.deepEqual([pill.textContent, pill.classList.contains("is-off"), w.text("t-mac", ".thp-there")], ["Away", true, "On Mac · does not answer now (connection refused)"]);
    // No Archive while its machine is away: it may still work there, and its chat there is not reached to archive it.
    assert.deepEqual(w.buttons("t-mac"), ["Watch", "Open on Mac", "Open"]);
  } finally {
    w.doc.restore();
  }
});

// (fails before: yes — a thread archived from the pane stayed off it for the pane's life: brought back after, however it
// was, it came back only once the pane was drawn anew for another chat)
test("a thread archived from the pane comes back to it once brought back: the pane leaves it out on its own word only until the page's reads do", async () => {
  const w = leadWorld();
  try {
    renderThreadsPane(w.body, w.ctx);
    await settle();
    w.press("t-done", "archive");
    await settle();
    assert.equal(w.card("t-done"), null, "archived: off the pane at once");
    refreshThreadsPane(w.body, w.ctx);
    assert.equal(w.card("t-done"), null, "while the list still holds it and the transcript's mark has not come");
    // The page's reads catch up: the feed's word marks it on the lead's transcript, the list no longer holds it.
    holdArchived([w.chat], "t-done", true);
    w.world.set("t-done", { .../** @type {ChatNow} */ (w.world.get("t-done")), listed: false });
    refreshThreadsPane(w.body, w.ctx);
    assert.equal(w.card("t-done"), null, "left out by the page's reads now");
    // Brought back — Settings › Archived, say —: the feed's word takes the mark off, the list holds it again.
    holdArchived([w.chat], "t-done", false);
    w.world.set("t-done", { .../** @type {ChatNow} */ (w.world.get("t-done")), listed: true });
    refreshThreadsPane(w.body, w.ctx);
    assert.ok(w.card("t-done"), "back on the pane");
    assert.deepEqual(w.buttons("t-done"), ["Archive", "Open"]);
  } finally {
    w.doc.restore();
  }
});

// (fails before: yes — the pane's Archive posted Only this chat for a thread with threads of its own, with no dialog, and
// those threads left the pane with it, though they stayed unarchived)
test("Archive on a thread with threads of its own asks first, as the left bar's does: closed, nothing goes; Only this chat leaves its own on the pane, under the lead, saying whose thread each is; Archive all takes them with it", async () => {
  const g = /** @type {any} */ (globalThis);
  const had = { HTMLElement: g.HTMLElement, raf: g.requestAnimationFrame };
  // The dialog asks what had the focus; nothing in the stub page is an element of the browser's.
  g.HTMLElement = class {};
  g.requestAnimationFrame = (/** @type {(t: number) => void} */ f) => setTimeout(() => f(0), 0);
  /** Pairing done and merged, its own Pairing tests at work; Pairing's plan names it. */
  const world = () => {
    const w = leadWorld();
    w.world.set("t-works", { .../** @type {ChatNow} */ (w.world.get("t-works")), state: "done", agents: [], place: apart({ branch: "th/pairing" }) });
    w.world.set("t-grand", { .../** @type {ChatNow} */ (w.world.get("t-grand")), state: "works", threadOf: "t-works", ofWords: "Thread of Pairing" });
    const plain = w.reply.plan;
    w.reply.plan = async (path) => (path === "/sessions/t-works/archive"
      ? { lead: { id: "t-works", title: "Pairing", branch: "th/pairing", base: "main", ahead: 0, folder: { away: true } }, threads: [{ id: "t-grand", title: "Pairing tests", branch: "th/pairing-tests", base: "main", ahead: 1, folder: { away: true } }] }
      : plain(path));
    const body = w.doc.document.body;
    return {
      ...w,
      posts: () => w.calls.filter((c) => c.init?.method === "POST" && c.path.endsWith("/archive")).map((c) => [c.path, c.init.body]),
      /** The dialog's title and its choices; null while none asks. */
      ask: () => {
        const d = body.querySelector(".zc-dialog");
        return d ? [String(d.querySelector(".zc-dialog-title")?.textContent), ...d.querySelectorAll(".zc-dialog-foot button").map((/** @type {any} */ b) => b.textContent)] : null;
      },
      /** @param {string} label */
      choose: (label) => /** @type {any} */ (body.querySelectorAll(".zc-dialog-foot button").find((/** @type {any} */ b) => b.textContent === label)).dispatch("click"),
      shut: () => body.querySelector(".zc-dialog-x").dispatch("click"),
    };
  };
  let w = world();
  try {
    renderThreadsPane(w.body, w.ctx);
    await settle();
    assert.deepEqual(w.order(), ["t-needs", "t-works", "t-grand", "t-done"], "Pairing stands with those at work, as its own thread works");
    assert.deepEqual(w.buttons("t-works"), ["Archive", "Open"]);
    assert.equal(w.text("t-grand", ".thp-of"), "", "under its own starter: no byline");

    w.press("t-works", "archive");
    await settle();
    assert.deepEqual(w.ask(), ["Archive Pairing?", "Only this chat", "Archive all 2"], "the left bar's ask, in its words");
    w.shut();
    await settle();
    assert.equal(w.ask(), null);
    assert.deepEqual(w.posts(), [], "closed: nothing goes");
    assert.deepEqual(w.buttons("t-works"), ["Archive", "Open"], "the card as it was");

    w.press("t-works", "archive");
    await settle();
    w.choose("Only this chat");
    await settle();
    assert.deepEqual(w.posts(), [["/sessions/t-works/archive", { threads: false }]]);
    assert.equal(w.card("t-works"), null, "it leaves the pane");
    assert.deepEqual(w.archived, ["t-works"]);
    assert.deepEqual(w.order(), ["t-needs", "t-grand", "t-done"], "its own stays, hung under the lead, in the lead's order");
    assert.equal(w.card("t-grand").classList.contains("is-under"), false, "a step up: under the lead itself");
    assert.equal(w.text("t-grand", ".thp-of-words"), "Thread of Pairing", "whose thread it is, as the left bar says it");
    // The page's reads catch up: the list holds Pairing no more and hangs its thread under the lead (labels.js
    // `threadParent`), the feed's word marks it on the lead's transcript.
    w.world.delete("t-works");
    w.world.set("L", { .../** @type {ChatNow} */ (w.world.get("L")), threads: ["t-grand"] });
    holdArchived([w.chat], "t-works", true);
    refreshThreadsPane(w.body, w.ctx);
    assert.deepEqual(w.order(), ["t-needs", "t-grand", "t-done"]);
    assert.equal(w.text("t-grand", ".thp-of-words"), "Thread of Pairing");
    assert.ok(w.calls.some((c) => c.path === "/sessions/t-works/thread-cards"), "its letters still read from its starter");
    w.doc.restore();

    w = world();
    renderThreadsPane(w.body, w.ctx);
    await settle();
    w.reply.archive = async () => ({ archived: ["t-works", "t-grand"], folders: [] });
    w.press("t-works", "archive");
    await settle();
    w.choose("Archive all 2");
    await settle();
    assert.deepEqual(w.posts(), [["/sessions/t-works/archive", { threads: true }]]);
    assert.deepEqual([w.card("t-works"), w.card("t-grand")], [null, null], "both leave the pane");
    assert.deepEqual(w.archived, ["t-works", "t-grand"], "the page told of both");
    assert.deepEqual(w.toasts, ["2 chats archived. The archive keeps them"]);
  } finally {
    w.doc.restore();
    for (const [k, v] of Object.entries({ HTMLElement: had.HTMLElement, requestAnimationFrame: had.raf })) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  }
});

// (fails before: yes — nothing held a thread archived or brought back elsewhere — the left bar, Settings › Archived, its
// lead brought back, another window —: the feed's word said no more than a hash, and the lead's pane and button listed
// it, or left it out, until the lead's transcript was read again)
test("a thread archived or brought back, as the feed says it: the chats naming it hold it so, the pane's list follows, and the page wires it to the feed", () => {
  const lead = { threads: { from: null, started: [{ id: "t1", title: "Docs" }, { id: "t2", title: "Tests" }] } };
  const other = { threads: { from: { id: "x", title: "X" }, started: [{ id: "t1", title: "Docs" }] } };
  const listed = () => threadsUnder("L", lead.threads, () => chatNow()).map((t) => t.id);
  assert.deepEqual(listed(), ["t1", "t2"]);
  assert.equal(holdArchived([lead, other, { threads: null }, null], "t1", true), true);
  assert.deepEqual(listed(), ["t2"], "archived: off the pane");
  assert.equal(/** @type {any} */ (other.threads.started[0]).archived, true, "every chat that names it");
  assert.equal(holdArchived([lead, other], "t1", false), true);
  assert.deepEqual(listed(), ["t1", "t2"], "brought back: listed again");
  assert.deepEqual(lead.threads.started[0], { id: "t1", title: "Docs" }, "as the server names one not archived: no mark at all");
  assert.equal(holdArchived([lead], "t9", true), false, "a chat none names: nothing to paint");

  const app = readFileSync("src/ui/harness/app.js", "utf8");
  assert.match(app, /\n  if \(msg\?\.type === "settings" && msg\.chainId && \(msg\.archived === true \|\| msg\.unarchived === true\)\) \{\n    threadArchivedNow\(String\(msg\.chainId\), msg\.archived === true\);\n    const shown = chatByChain\(String\(msg\.chainId\)\);\n    if \(shown\) shown\.archived = msg\.archived === true;\n  \}\n/, "the chats naming it hold it so, and the chat itself, whose header's menu offers Archive or Unarchive by it");
  assert.match(app, /\nfunction threadArchivedNow\(chain, archived\) \{\n  if \(holdArchived\(\/\*\* @type \{any\} \*\/ \(state\.chats\.values\(\)\), chain, archived\)\) paintThreads\(chatOf\(state\.currentId\)\);\n\}/, "the header's chip, the Threads button and pane painted again");
  assert.match(app, /\nfunction paintThreads\(chat\) \{\n[^]*?\n  threadsSoon\(\);\n\}/, "the button and pane with the chip");
  assert.match(app, /\nfunction threadArchived\(chains\) \{\n  for \(const chain of chains\) threadArchivedNow\(chain, true\);\n  void sidebar\.load\(\);\n\}/, "the pane's own Archive, one or one with its own: held so at once, the list read again");
  assert.match(app, /\n    onToast: toast,\n  \};\n\}\n/, "the pane's toasts are the page's");
});

// (fails before: yes — no pane drew the design's foot)
test("the pane's foot says threads run with this chat's permissions, write here as letters, and that archiving this chat asks about them; with none, the pane says so", async () => {
  assert.equal(THREADS_FOOT, "Threads run with this chat's permissions and write here as letters. Archiving this chat asks whether to archive them too.");
  const w = leadWorld();
  try {
    w.ctx.chat = { id: "p2", chainId: "lone", threads: { from: null, started: [] } };
    renderThreadsPane(w.body, w.ctx);
    await settle();
    assert.equal(String(w.body.querySelector(".thp-foot")?.textContent), THREADS_FOOT);
    assert.equal(String(w.body.querySelector(".thp-empty")?.textContent), NO_THREADS);
    assert.equal(w.badge(), 0);
  } finally {
    w.doc.restore();
  }
});

/** The header's buttons over a real pane host on the stub document, Threads among its panes as the page has it (`byChat`). */
function header() {
  const { document, restore } = stubDocument();
  const g = /** @type {any} */ (globalThis);
  const saved = { local: g.localStorage, session: g.sessionStorage };
  /** @param {Map<string, string>} kept */
  const storage = (kept) => ({ getItem: (/** @type {string} */ k) => kept.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => void kept.set(k, String(v)), removeItem: (/** @type {string} */ k) => void kept.delete(k) });
  g.localStorage = storage(new Map());
  g.sessionStorage = storage(new Map());
  const frame = document.createElement("aside");
  document.body.append(frame);
  const pane = (/** @type {string} */ id, /** @type {string} */ label, byChat = false) => ({ id, label, icon: "globe", byChat, render: (/** @type {any} */ body) => void body.append(document.createElement("div")) });
  /** @type {any} */
  let buttons = null;
  const host = createPaneHost(/** @type {any} */ (frame), {
    panes: [pane("changes", "Changes"), pane("terminal", "Terminal"), pane("plan", "Plan"), pane("threads", "Threads", true)],
    room: () => ({ row: 1600, win: 1920, height: 900 }),
    paint: () => {},
    onChange: () => buttons?.paint(),
  });
  host.setChat({ id: "p1", chainId: "c1" });
  const slot = document.createElement("span");
  const head = document.createElement("header");
  document.body.append(slot, head);
  buttons = createPaneButtons({ host, slot: /** @type {any} */ (slot), layoutSlot: /** @type {any} */ (document.createElement("span")), header: /** @type {any} */ (head) });
  /** @returns {any[]} */
  const all = () => slot.querySelectorAll(".pbtn");
  /** The rows of the last menu opened, by their words. */
  const lastMenu = () => {
    const menus = document.querySelectorAll(".zc-menu");
    return menus[menus.length - 1].querySelectorAll(".zc-menu-text").map((/** @type {any} */ t) => t.textContent);
  };
  return {
    host, buttons,
    shown: () => all().map((b) => b.getAttribute("data-pane")),
    /** @param {string} id @returns {any} */
    button: (id) => all().find((b) => b.getAttribute("data-pane") === id) || null,
    /** ⋯'s rows, by their words. */
    more: () => {
      const more = slot.querySelector(".pbtn-more");
      more.dispatch("click");
      const words = lastMenu();
      more.dispatch("click");
      return words;
    },
    /** The header's right-click menu: the buttons the person picks. */
    picks: () => {
      head.dispatch("contextmenu");
      return lastMenu();
    },
    restore: () => {
      g.localStorage = saved.local;
      g.sessionStorage = saved.session;
      restore();
    },
  };
}

// (fails before: yes — the owner's answer of 12-02: the pane opens from its own header button, shown only while the chat
// has threads, never in ⋯, marked while a thread needs you)
test("the Threads button shows first while the chat has threads, marked while one needs you; never in ⋯ nor among the buttons the person picks", () => {
  const at = header();
  try {
    assert.deepEqual(at.shown(), ["changes", "terminal"], "no threads: no button");
    assert.ok(!at.more().includes("Threads"), "nor in ⋯");
    at.buttons.shows("threads", true);
    assert.deepEqual(at.shown(), ["threads", "changes", "terminal"], "first: the kept buttons stay where they stand");
    assert.ok(!at.more().includes("Threads"));
    assert.ok(at.more().includes("Plan"), "⋯ keeps the other panes");
    assert.ok(!at.picks().includes("Threads"), "the person picks no button for it: the chat shows it");
    assert.equal(at.button("threads").querySelector(".pbtn-dot"), null, "no thread needs you");
    at.buttons.mark("threads", "Tests needs you");
    assert.equal(at.button("threads").querySelector(".pbtn-dot")?.getAttribute("title"), "Tests needs you");
    at.button("threads").dispatch("click");
    assert.equal(at.host.whereIs("threads"), "front", "its press opens the pane");
    assert.ok(at.button("threads").classList.contains("on"));
    at.buttons.mark("threads", null);
    assert.equal(at.button("threads").querySelector(".pbtn-dot"), null);
    at.buttons.shows("threads", false);
    assert.deepEqual(at.shown(), ["changes", "terminal"], "its threads gone: no button");
    assert.equal(at.buttons.offers("threads"), false);
  } finally {
    at.restore();
  }
});

// (fails before: yes — the page had no Threads pane and painted no button for it)
test("the page wires the pane and its button: a chat-shown pane, painted with the chat, the left bar's moves and the feed's word on thread cards", () => {
  const app = readFileSync("src/ui/harness/app.js", "utf8");
  assert.match(app, /\{ id: "threads", label: "Threads", icon: "messagesSquare", [^\n]*byChat: true,/);
  assert.match(app, /\n  paneButtons\?\.shows\("threads", under\.length > 0\);\n  paneButtons\?\.mark\("threads", words\);\n/);
  assert.match(app, /\n  const under = lead \? threadsUnder\(lead, chat\?\.threads, now\) : \[\];\n  const words = threadsMark\(under\.map\(\(t\) => now\(t\.id\)\)\);\n/, "the button counts what the pane lists: an archived thread not");
  assert.match(app, /\n  onNow: \(\) => threadsSoon\(\),\n/, "the left bar's word that a chat moved");
  assert.match(app, /threadCardsHeard\(msg\.chainIds\.map\(String\)\)/);
  assert.match(app, /!p\.byChat \|\| !!paneButtons\?\.offers\(p\.id\)/, "the command center offers it while its button shows");
  const bar = readFileSync("src/ui/harness/sidebar.js", "utf8");
  assert.match(bar, /\n    chatNow: \(chain\) => \{\n/);
  // (fails before: yes — rt3a) Open on <machine>: the desktop app's, none in a browser. A thread on another machine's move
  // there, as the feed says it: its stand-in's page and the pane drawn again.
  assert.match(app, /\n    openOn: chipActions\.openOnMachine,\n/);
  // (fails before: yes — rt5's second read: it was the desktop app's main page's alone, greyed on another machine's page
  // in the app, and a machine not paired with this one said a wrong toast) The page's own way to another machine's chat
  // (lib/chat-open.js `openChatThere`), wherever the page has one.
  assert.match(app, /\nconst thereWay = thereWayOf\(globalThis\);\nsetThereWay\(thereWay\);\n/);
  assert.match(app, /\nchipActions\.openOnMachine = thereWay \? \(m, chat, title = "its chat"\) => void openChatThere\(m, chat, title\) : null;\n/);
  // (fails before: yes — rt5's second read: each paint made its stand-in bar's buttons anew, a press or focus on them lost)
  // Its bar drawn again only where what it says moved.
  assert.match(app, /\n  const shown = JSON\.stringify\(\[chain, name, words, !!openOn, bringable && t\.branch, bringing, viewerHost, t\.machine\.id, t\.chat\]\);\n  if \(shown === standInShown\) return;\n  standInShown = shown;\n/);
  assert.match(app, /if \(msg\?\.type === "there" && msg\.chainId\) thereHeard\(String\(msg\.chainId\), msg\.there \|\| null\);/);
  assert.match(app, /\n  if \(chat\) chat\.remote = there;\n  if \(chat && chat === chatOf\(state\.currentId\)\) paintThreadHead\(chat\);\n  threadsSoon\(\);\n/);
  assert.match(bar, /if \(msg\?\.type === "there" && msg\.chainId\) \{/, "the left bar's row holds it, which the pane reads");
  // (fails before: yes — the outside review's #14: a thread on another machine not on the left bar's list was read by its
  // record alone, Done and offered Archive while it ran or asked there) Its state there as its page's chat holds it too.
  assert.match(bar, /\n      const there = s\?\.there \|\| chat\?\.remote \|\| null;\n/);
});

// (fails before: yes — the owner's of 12-02: the page handed the Agents tab nothing of the chat's threads)
test("the page hands the Agents tab the threads its Threads button counts, paints the tab again as they move, and the tab's line opens the Threads pane", () => {
  const app = readFileSync("src/ui/harness/app.js", "utf8");
  const at = app.indexOf("\nfunction paintThreadsButton() {");
  const paint = app.slice(at, app.indexOf("\n}\n", at) + 3);
  assert.match(paint, /\n  const line = threadsLine\(under\.map\(\(t\) => now\(t\.id\)\)\);\n/, "the same threads the button counts, by the same chat's facts");
  assert.match(paint, /\n  if \(lead !== threadsLineOn\.chain \|\| JSON\.stringify\(line\) !== JSON\.stringify\(threadsLineOn\.line\)\) \{\n    threadsLineOn = \{ chain: lead, line \};\n    views\.side\.paint\(\);\n  \}\n/,
    "painted again where what it says moved, on the signals the button rides (`threadsSoon`): a thread started, archived, brought back, waiting");
  assert.match(app, /\n    chatThreads: \(\) => \(threadsLineOn\.chain && threadsLineOn\.chain === String\(chatOf\(state\.currentId\)\?\.chainId \|\| ""\) \? threadsLineOn\.line : null\),\n/,
    "the chat shown's alone: another chat's line never stands in it");
  assert.match(app, /\n    openChatThreads: \(\) => rail\.openTab\("threads"\),\n/);
});

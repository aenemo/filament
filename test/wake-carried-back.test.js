// @ts-check
// What a turn Filament starts by itself carries is not lost when that turn fails (the owner's of 11-11: "delivery is at
// least once"). A turn's message carries what waited untold for the chat's agent — the queued reports and notices, the
// background commands' ends, a come-back's note, the letters its start takes as told — and each was marked told before
// the model was asked. A turn that failed before its model did any work leaves the model's history (shapes.js
// `modelTurnsOf`), so what it carried was told to no one: it goes back to where it waited, untold, for the chat's next
// turn and for a restart's sweep, and the waker wakes the chat again after 1, 5 and 15 minutes — three tries, no more.
// A turn that did work and then failed stays in the history: nothing of it goes back, and nothing is told twice. A turn
// the person stopped is not tried again. On Filament's loop and on a coding agent.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, fakeUpstream, anthropicReply, FAKE_ACP_AGENT, TEST_ENVIRONMENT } from "./helpers/app.js";
import { estimateBodyTokens } from "../src/core/tokens.js";
import { gate, removeDirs, until } from "./helpers/wait.js";
import * as hands from "../src/adapters/tools/hands.js";
import * as wakes from "../src/app/sessions/wake.js";
import { createSubagentRegistry } from "../src/app/agent/subagents.js";
import { sealedReminder } from "../src/app/agent/envelopes.js";
import { transcriptTurns } from "../src/ui/harness/conversation/history.js";
import { wokeRow } from "../src/ui/harness/conversation/turn.js";
import { stubDocument } from "./helpers/dom-stub.js";
import { NODE } from "./helpers/runtime.js";

const { createWaker, isWakeMessage } = wakes;
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

describe("the waker tries a failed wake again", () => {
  /**
   * A waker whose posts are taken (200) unless `answer` says otherwise, with what it posted and when, what it said, which
   * chats it let go of and each wait it said (`moves`: the chat, its time, null at its end).
   * @param {{ againMs?: number[], answer?: (session: string) => Promise<{ status: number, body: any }> | { status: number, body: any }, words?: any }} [o]
   */
  const made = (o = {}) => {
    /** @type {{ session: string, at: number }[]} */
    const posts = [];
    /** @type {string[]} */
    const said = [];
    /** @type {[string, boolean | undefined][]} */
    const idle = [];
    /** @type {[string, number | null][]} */
    const moves = [];
    const state = { due: true };
    const waker = createWaker(/** @type {any} */ ({
      post: async (/** @type {string} */ s) => {
        posts.push({ session: s, at: Date.now() });
        return o.answer ? o.answer(s) : { status: 200, body: null };
      },
      due: () => state.due,
      attended: () => false,
      idle: (/** @type {string} */ s, /** @type {boolean | undefined} */ gaveUp) => void idle.push([s, gaveUp]),
      moved: (/** @type {string} */ s, /** @type {number | null} */ until) => void moves.push([s, until]),
      log: (/** @type {string} */ _level, /** @type {string} */ msg) => void said.push(msg),
      settleMs: 1,
      retryMs: 1,
      tries: 3,
      againMs: o.againMs || [60, 120, 180],
      ...(o.words ? { words: o.words } : {}),
    }));
    return { waker: /** @type {any} */ (waker), posts, said, idle, moves, state };
  };
  /** Until no wake of the waker's is on its way. @param {{ waker: any }} m @param {string} what */
  const settled = (m, what) => until(() => (m.waker.pending() === 0 ? true : null), what);
  /** Until the waker posted `n` times. @param {{ posts: unknown[] }} m @param {number} n */
  const posted = (m, n) => until(() => (m.posts.length >= n ? true : null), `post ${n}`, { timeoutMs: 5000 });

  // (fails before: yes — a wake whose turn failed was never sent again: the waker knew only that its post was taken)
  test("the constants: three tries, after 1, 5 and 15 minutes", () => {
    assert.deepEqual([.../** @type {any} */ (wakes).WAKE_AGAIN_MS], [60_000, 5 * 60_000, 15 * 60_000]);
  });

  // (fails before: yes — the same)
  test("a turn that failed before any work is tried again at its time, each wait longer, and no more past the bound", async () => {
    const m = made();
    m.waker.wake("A");
    await posted(m, 1);
    for (const [i, wait] of [60, 120, 180].entries()) {
      m.waker.ended("A", false);
      assert.equal(m.waker.coming("A"), true, "a wake is on its way while it waits");
      await posted(m, i + 2);
      const gap = m.posts[i + 1].at - m.posts[i].at;
      assert.ok(gap >= wait - 5, `try ${i + 1} waits ${wait} ms: ${gap}`);
    }
    assert.equal(m.said.filter((s) => /wakes the chat again in/.test(s)).length, 3, m.said.join("\n"));
    assert.match(m.said.find((s) => /try 1 of 3/.test(s)) || "", /failed before its model did any work; what it carried waits untold again, and Filament wakes the chat again in /);
    // The third try failed too: the bound.
    m.waker.ended("A", false);
    await sleep(400);
    assert.equal(m.posts.length, 4, "the first wake and three tries: no fifth");
    assert.equal(m.waker.coming("A"), false);
    assert.match(m.said.at(-1) || "", /what it carried waits untold for the chat's next turn/, "the log says what is owed waits");
    // Something new that comes still wakes the chat once; its failure starts no tries again.
    m.waker.wake("A");
    await posted(m, 5);
    m.waker.ended("A", false);
    await sleep(400);
    assert.equal(m.posts.length, 5);
    // A turn the history keeps ends the row of failures: the next failure is tried again from the first wait.
    m.waker.ended("A", true);
    m.waker.wake("A");
    await posted(m, 6);
    m.waker.ended("A", false);
    await posted(m, 7);
    assert.ok(m.posts[6].at - m.posts[5].at >= 55, "from the first wait again");
    m.waker.stop();
  });

  // (fails before: yes — the same)
  test("what comes meanwhile does not go ahead of the wait; a kept turn ends the wait at once; nothing owed, no try", async () => {
    const m = made({ againMs: [300] });
    m.waker.wake("A");
    await posted(m, 1);
    m.waker.ended("A", false);
    m.waker.wake("A");
    await sleep(100);
    m.waker.wake("A");
    assert.equal(m.posts.length, 1, "the chat is not woken before its wait is over, whatever came");
    await posted(m, 2);
    assert.ok(m.posts[1].at - m.posts[0].at >= 295, `after the wait: ${m.posts[1].at - m.posts[0].at}`);
    // The person's message carried what waited, and its turn is kept: the wait ends, and nothing is sent.
    const k = made({ againMs: [60_000] });
    k.waker.wake("B");
    await posted(k, 1);
    k.waker.ended("B", false);
    assert.equal(k.waker.coming("B"), true);
    k.state.due = false;
    k.waker.ended("B", true);
    await until(() => (k.waker.pending() === 0 ? true : null), "the wait to end");
    assert.equal(k.posts.length, 1, "nothing waits untold: no wake");
    assert.deepEqual(k.idle, [["B", false]], "the chat is let go of, nothing given up");
    // Nothing that wakes the chat went back: there is no wake to try again.
    const n = made({ againMs: [20] });
    n.state.due = false;
    n.waker.ended("C", false);
    await sleep(120);
    assert.deepEqual([n.posts.length, n.waker.coming("C")], [0, false]);
    for (const x of [m, k, n]) x.waker.stop();
  });

  // (fails before: yes — a chat's letter sealed while a turn was on its way, before it opened, was only listed in it, and
  // once that turn ended nothing woke the chat for it)
  test("a kept turn's end wakes the chat for what still waits for a wake, and for nothing where nothing does", async () => {
    const m = made();
    m.waker.ended("A", true);
    await posted(m, 1);
    await settled(m, "the wake sent");
    m.state.due = false;
    m.waker.ended("A", true);
    await sleep(60);
    assert.equal(m.posts.length, 1, "nothing owed: no wake");
    m.waker.stop();
  });

  // (fails before: yes — the turn's failure reached the waker as its post's answer, a 502, and was final)
  test("a failure heard while the wake's post is still on its way (a 502 at the head) is tried again after its wait all the same", async () => {
    const held = gate();
    let n = 0;
    const m = made({ againMs: [80], answer: async () => (++n === 1 ? (await held.promise, { status: 502, body: { error: "agent loop failed: not now" } }) : { status: 200, body: null }) });
    m.waker.wake("A");
    await posted(m, 1);
    m.waker.ended("A", false);
    held.open();
    await posted(m, 2);
    assert.ok(m.posts[1].at - m.posts[0].at >= 75, `after the wait: ${m.posts[1].at - m.posts[0].at}`);
    assert.deepEqual(m.idle, [], "the chat is not let go of between the failure and its try");
    assert.match(m.said.find((s) => /did not go on/.test(s)) || "", /the chat did not go on \(agent loop failed: not now\), and its next turn carries the end$/);
    m.waker.stop();
  });

  // (fails before: yes — the chat it let go of was told nothing of why: a round owed stayed owed when the waker gave up)
  test("the chat it lets go of hears whether the wake was given up: a refusal that is final, a post that threw, a turn that held it throughout — not nothing owed, nor room being made", async () => {
    /** @param {(s: string) => any} answer @param {boolean} [due] */
    const let_go = async (answer, due = true) => {
      const m = made({ answer });
      m.state.due = due;
      m.waker.wake("A");
      await until(() => (m.waker.pending() === 0 ? true : null), "the wake to end");
      m.waker.stop();
      return { idle: m.idle, said: m.said };
    };
    assert.deepEqual((await let_go(() => ({ status: 409, body: { error: "a question waits", wake: "asking" } }))).idle, [["A", true]], "a final refusal");
    assert.deepEqual((await let_go(() => { throw new Error("the door is shut"); })).idle, [["A", true]], "the post threw");
    assert.deepEqual((await let_go(() => ({ status: 409, body: { wake: "held" } }))).idle, [["A", true]], "held throughout");
    assert.deepEqual((await let_go(() => ({ status: 200, body: null }), false)).idle, [["A", false]], "nothing owed");
    const room = await let_go(() => ({ status: 409, body: { error: wakes.WAKE_ROOM, wake: "room" } }));
    assert.deepEqual(room.idle, [["A", false]], "room is being made: its end asks again, nothing is given up");
    assert.ok(!room.said.some((s) => /next turn carries the end/.test(s)), `the room's refusal says only itself: ${room.said.join("\n")}`);
  });

  // (fails before: yes — t-wake-wall, found by eb-subs-open's: a chat whose provider was held for an hour was woken
  // again a minute later, then five, then fifteen, each into the same hold, and given up before it lifted)
  test("a wake into a held provider waits for the hold's end, never less than its own wait; one held until it is fixed is not tried again by itself", async () => {
    const WHY = "m cannot serve now: this account's allowance is used up — for 60 min more, or until a call there succeeds";
    const h = made({ againMs: [40, 40] });
    h.waker.wake("A");
    await posted(h, 1);
    h.waker.ended("A", false, { until: Date.now() + 300, why: WHY });
    await posted(h, 2);
    assert.ok(h.posts[1].at - h.posts[0].at >= 295, `at the hold's end, not after 40 ms: ${h.posts[1].at - h.posts[0].at}`);
    assert.match(h.said.find((s) => /try 1 of 2/.test(s)) || "", /wakes the chat again once its hold ends, in 0\.\d s \(m cannot serve now: .+\) \(try 1 of 2\)$/);
    // A hold that ends before the try's own wait: the wait.
    h.waker.ended("A", false, { until: Date.now() + 5, why: WHY });
    await posted(h, 3);
    assert.ok(h.posts[2].at - h.posts[1].at >= 35, `its own wait: ${h.posts[2].at - h.posts[1].at}`);
    assert.match(h.said.find((s) => /try 2 of 2/.test(s)) || "", /wakes the chat again in 0 s \(try 2 of 2\)|wakes the chat again in 0\.\d s \(try 2 of 2\)/);
    h.waker.stop();
    // An account refused holds until it is fixed: what it carried waits for the chat's next turn.
    const f = made({ againMs: [40] });
    f.waker.wake("B");
    await posted(f, 1);
    f.waker.ended("B", false, { until: null, why: "m refuses this account or its key — until it is fixed in Settings, or Reset on the Providers page" });
    await sleep(200);
    assert.deepEqual([f.posts.length, f.waker.coming("B")], [1, false]);
    assert.match(f.said.at(-1) || "", /failed before its model did any work, and m refuses this account or its key — until it is fixed in Settings, or Reset on the Providers page; what it carried waits untold for the chat's next turn, and Filament wakes the chat for it no more by itself$/);
    f.waker.stop();
    // A hold past a timer's reach (a weekly limit's reset, days away) waits: no timer fires at once.
    const w = made({ againMs: [40] });
    w.waker.wake("C");
    await posted(w, 1);
    w.waker.ended("C", false, { until: Date.now() + 30 * 86_400_000, why: WHY });
    await sleep(200);
    assert.deepEqual([w.posts.length, w.waker.coming("C")], [1, true], "still waiting, untried");
    w.waker.stop();
  });

  // (fails before: yes — issue #13: a wake that waited out its failed turn's wait was on its way by every reading, and
  // the chat's work stretch, which asks so, went on through a plan's reset hours away with nothing of the chat at work)
  test("a wake that waits out its failed turn's wait is on its way, owed — but not asked with `held: false`; a kept turn ending the wait, it is", async () => {
    const WHY = "m cannot serve now: this account's allowance is used up — for 60 min more, or until a call there succeeds";
    const both = (/** @type {any} */ m, /** @type {string} */ s) => [m.waker.coming(s), m.waker.coming(s, { held: false })];
    const m = made({ againMs: [150, 150] });
    m.waker.wake("A");
    assert.deepEqual(both(m, "A"), [true, true], "no failure before it: on its way either way");
    await posted(m, 1);
    await until(() => (m.waker.pending() === 0 ? true : null), "the wake sent");
    assert.deepEqual(both(m, "A"), [false, false], "sent: none on its way");
    m.waker.ended("A", false);
    assert.deepEqual(both(m, "A"), [true, false], "its wait: owed, and no turn goes to the chat until it is over");
    await posted(m, 2);
    await until(() => (m.waker.pending() === 0 ? true : null), "the try sent");
    // A plan's reset hours away: the same.
    m.waker.ended("A", false, { until: Date.now() + 5 * 3_600_000, why: WHY });
    assert.deepEqual(both(m, "A"), [true, false]);
    // The person's message carried what was owed, its turn kept: the wait ends, and the wake goes at once.
    m.waker.ended("A", true);
    assert.deepEqual(both(m, "A"), [true, true], "the wait over: on its way");
    await posted(m, 3);
    m.waker.stop();
  });

  // (fails before: yes — the waker said nothing of its wait, nor listed it: the page could not say when the chat is
  // tried again)
  test("its wait is said as it begins and as the try begins, and listed meanwhile; a kept turn's end says it over at once", async () => {
    const m = made({ againMs: [150, 150] });
    m.waker.wake("A");
    await posted(m, 1);
    await settled(m, "the wake sent");
    assert.deepEqual([m.moves, m.waker.waiting()], [[], []], "no wait: nothing said, nothing listed");
    const before = Date.now();
    m.waker.ended("A", false);
    const at = Number(m.moves[0]?.[1]);
    assert.deepEqual(m.moves.map(([s]) => s), ["A"], "said as it begins");
    assert.ok(at >= before + 150 && at <= Date.now() + 150, `its time, the wait's end: ${at - before} ms on`);
    assert.deepEqual(m.waker.waiting(), [{ session: "A", until: at }], "listed while it waits");
    await posted(m, 2);
    assert.deepEqual(m.moves, [["A", at], ["A", null]], "said over as the try begins, before its post: once each");
    assert.deepEqual(m.waker.waiting(), []);
    await settled(m, "the try sent");
    // The try failed too; the person's message carried what was owed, its turn kept: the wait is over at once.
    m.waker.ended("A", false);
    assert.equal(m.moves.length, 3);
    m.state.due = false;
    m.waker.ended("A", true);
    assert.deepEqual([m.moves.length, m.moves[3]], [4, ["A", null]], "said over as the kept turn ends");
    assert.deepEqual(m.waker.waiting(), []);
    await settled(m, "the wake let go");
    assert.equal(m.posts.length, 2, "nothing owed any more: no try");
    m.waker.stop();
  });

  // (fails before: yes — the waker had no word of the person's Stop: a wake that waited out its wait slept on, said to
  // come at its time, until the stop's refusal met it a minute or hours on)
  test("the person's Stop lets go of the wake that waits at once: said over, unlisted, nothing posted, the chat let go of as given up", async () => {
    const m = made({ againMs: [60_000, 60_000] });
    m.waker.wake("A");
    await posted(m, 1);
    await settled(m, "the wake sent");
    m.waker.ended("A", false);
    assert.equal(m.waker.waiting().length, 1);
    m.waker.letGo("A");
    assert.deepEqual([m.moves.at(-1), m.waker.waiting()], [["A", null], []], "said over at once");
    await settled(m, "the wake let go");
    assert.deepEqual([m.posts.length, m.idle], [1, [["A", true]]], "no try; its work stretch weighed, the wake given up");
    // Its failures in a row ended with it: the next failure waits the first wait again, not the second.
    m.waker.wake("A");
    await posted(m, 2);
    await settled(m, "the wake sent");
    m.waker.ended("A", false);
    assert.match(m.said.at(-1) || "", /\(try 1 of 2\)$/);
    // A Stop with no wake on its way says nothing.
    m.waker.letGo("A");
    const said = m.moves.length;
    m.waker.letGo("A");
    m.waker.letGo("B");
    assert.equal(m.moves.length, said);
    m.waker.stop();
  });

  // (fails before: yes — a wake waited out the hold it was given whatever lifted it: a plan with room again, or a
  // provider's wall lifted by a success there, Reset or a fix, still kept the chat until the reset hours away)
  test("a hold that lifts before its time brings the try to its own wait's end, or to now; a later hold, or one until it is fixed, moves nothing", async () => {
    const WHY = "m cannot serve now: this account's allowance is used up — for 60 min more, or until a call there succeeds";
    const m = made({ againMs: [300, 300, 300] });
    m.waker.wake("A");
    await posted(m, 1);
    await settled(m, "the wake sent");
    const failedAt = Date.now();
    m.waker.ended("A", false, { until: Date.now() + 3_600_000, why: WHY });
    const held = Number(m.moves.at(-1)?.[1]);
    assert.ok(held >= failedAt + 3_600_000, "until the hold's end");
    m.waker.eased("A", { until: Date.now() + 7_200_000, why: WHY });
    m.waker.eased("A", { until: null, why: "m refuses this account or its key" });
    assert.deepEqual([m.moves.length, m.waker.waiting()[0]?.until], [1, held], "a later hold, or one until it is fixed, moves nothing");
    // Lifted while its own wait still runs: at that wait's end.
    m.waker.eased("A", null);
    const eased = Number(m.moves.at(-1)?.[1]);
    assert.ok(eased > Date.now() && eased <= failedAt + 300 + 50, `at its own wait's end: ${eased - failedAt} ms after the failure`);
    assert.match(m.said.at(-1) || "", /^sessions: what held the model of A back lifted before its time; Filament wakes the chat again in 0\.\d s$/);
    await posted(m, 2);
    assert.ok(m.posts[1].at - failedAt < 1000, `the try came long before the hour: ${m.posts[1].at - failedAt} ms`);
    assert.deepEqual(m.moves.at(-1), ["A", null]);
    await settled(m, "the try sent");
    // Lifted once its own wait is over: the try goes now.
    m.waker.ended("A", false, { until: Date.now() + 3_600_000, why: WHY });
    await sleep(400);
    const now = Date.now();
    m.waker.eased("A", null);
    assert.deepEqual(m.moves.at(-1), ["A", null], "said over at once");
    assert.match(m.said.at(-1) || "", /Filament wakes the chat again now$/);
    await posted(m, 3);
    assert.ok(m.posts[2].at - now < 300, `at once: ${m.posts[2].at - now} ms`);
    m.waker.stop();
  });

  // (fails before: yes — a goal's round was logged as "what the agent waited on came … its next turn carries the end")
  test("its log lines say what is so: a turn sent is a turn begun, and a waker of another kind says its own", async () => {
    const m = made();
    m.waker.wake("A");
    await posted(m, 1);
    await until(() => (m.said.length ? true : null), "its line");
    assert.equal(m.said[0], "sessions: what the agent waited on came in A; Filament sent the chat its turn");
    const g = made({ words: { came: (/** @type {string} */ s) => `a goal's next round is owed to ${s}`, waits: "the end of its next turn decides the round again" }, answer: () => ({ status: 409, body: { error: "lost the race", wake: undefined } }) });
    g.waker.wake("B");
    await until(() => (g.waker.pending() === 0 ? true : null), "the wake to end");
    assert.equal(g.said[0], "sessions: a goal's next round is owed to B; the chat did not go on (lost the race), and the end of its next turn decides the round again");
    for (const x of [m, g]) x.waker.stop();
  });
});

describe("what a turn told goes back untold", () => {
  const h = /** @type {any} */ (hands);
  // (fails before: yes — an end told with a turn was gone for good, whatever became of the turn)
  test("the shells' ends, a come-back's note: back ahead of what came since, each once, with what the cap had let go", () => {
    const owner = { session: `carried-${Math.random().toString(36).slice(2, 8)}`, agent: null };
    /** @type {string[]} */
    const heard = [];
    const stop = hands.onUntoldChange((s) => void heard.push(s));
    try {
      hands.tellLater(owner, { id: "e1", command: "npm test", code: 1, text: "[end one]" }, { wake: false });
      hands.tellLater(owner, { id: "w1", command: "", code: null, text: "[the note]", kind: "wake" }, { wake: false });
      const due = hands.peekShellExits(owner);
      const told = hands.tellShellExits(owner, due.map((x) => x.id));
      assert.deepEqual(hands.untoldOf(owner.session), [], "told");
      assert.deepEqual(/** @type {any} */ (told)?.items.map((/** @type {any} */ x) => [x.id, x.kind]), [["e1", "exit"], ["w1", "wake"]], "what it took, as it waited");
      hands.tellLater(owner, { id: "e2", command: "npm run build", code: 0, text: "[end two]" }, { wake: false });
      heard.length = 0;
      h.untellShellExits(owner, told);
      assert.deepEqual(hands.peekShellExits(owner).map((x) => x.text), ["[end one]", "[the note]", "[end two]"], "ahead of what came since");
      assert.deepEqual(heard, [owner.session], "the chat's keeper hears it: a restart knows it owed");
      h.untellShellExits(owner, told);
      assert.equal(hands.untoldOf(owner.session).length, 3, "each once");
      // What the cap had let go, said ahead of the first: said again.
      const many = { session: `${owner.session}-many`, agent: null };
      for (let i = 0; i < 22; i++) hands.tellLater(many, { id: `m${i}`, command: "c", code: 0, text: `[m${i}]` }, { wake: false });
      const first = hands.peekShellExits(many);
      assert.match(first[0].text, /^\[Filament: 2 earlier background items/);
      const all = hands.tellShellExits(many, first.map((x) => x.id));
      assert.equal(/** @type {any} */ (all)?.lost, 2);
      h.untellShellExits(many, all);
      assert.match(hands.peekShellExits(many)[0].text, /^\[Filament: 2 earlier background items/, "what went untold is said again");
      hands.tellShellExits(many, hands.peekShellExits(many).map((x) => x.id));
    } finally {
      stop();
      hands.tellShellExits(owner, hands.peekShellExits(owner).map((x) => x.id));
    }
  });

  /** A registry with no launches (as test/wake-says-what-came.test.js makes one). @param {{ saved?: any[] }} [o] */
  const registryOf = (o = {}) => {
    /** @type {string[]} */
    const woken = [];
    /** @type {{ saved: any[] }} */
    const kept = { saved: o.saved || [] };
    const registry = createSubagentRegistry(/** @type {any} */ ({
      config: () => ({ agentLoop: {} }),
      log: () => {},
      events: { publish: () => {} },
      runs: null,
      now: Date.now,
      context: {
        settings: () => ({ subagents: { pool: [{ model: "", seats: 4 }] }, loop: { permissions: "edit" } }),
        session: () => ({ cwd: tmpdir(), model: "m", projectId: "p1" }),
        view: async () => ({ text: "", turns: 0 }),
        brief: async () => null,
        modelProblem: () => null,
        mark: (/** @type {string} */ _c, /** @type {any} */ m) => ({ ...m, afterTurn: 1 }),
        reportWaits: (/** @type {string} */ chain) => void woken.push(chain),
        saveQueue: (/** @type {string} */ _c, /** @type {any[]} */ q) => void (kept.saved = q),
        loadQueue: () => kept.saved,
      },
      call: async () => {
        throw new Error("no launch here");
      },
    }));
    return { registry: /** @type {any} */ (registry), woken, kept };
  };
  const word = (/** @type {string} */ text, /** @type {any} */ about = null) => ({ text, from: "", description: "the task graph", spends: [], wrote: false, wakes: true, ...(about ? { about } : {}) });

  // (fails before: yes — a message its turn took left the queue for good)
  test("the queued messages: back ahead of what came since, with the wake each owed, kept for a restart; a worker's question is not asked again", () => {
    const { registry, woken, kept } = registryOf();
    registry.tell("c", word("[Filament: t1's check failed]", "check"));
    registry.tell("c", word("[Filament: t2 is done]"));
    const sent = registry.peekQueued("c");
    registry.ackQueued("c", sent);
    assert.deepEqual([registry.queued("c"), registry.reportsDue("c"), kept.saved.length], [0, false, 0], "told");
    registry.tell("c", word("[Filament: t3 merged]", "merge"));
    woken.length = 0;
    registry.backQueued("c", [...sent, { text: "which way?", from: "sa_1", description: "Worker", kind: "ask", ask: 1, spends: [], wrote: false }]);
    assert.deepEqual(registry.peekQueued("c").map((/** @type {any} */ d) => d.text), ["[Filament: t1's check failed]", "[Filament: t2 is done]", "[Filament: t3 merged]"], "ahead of what came since; the question went with its turn");
    assert.deepEqual([registry.reportsDue("c"), registry.dueKinds("c")], [true, ["check", "report", "merge"]], "each wakes the chat as it did");
    assert.deepEqual(kept.saved.map((d) => [d.wakes, d.about]), [[true, "check"], [true, undefined], [true, "merge"]], "kept for a restart");
    assert.deepEqual(woken, [], "it wakes nothing by itself: the waker tries again at its time");
    registry.backQueued("c", sent);
    assert.equal(registry.queued("c"), 3, "each once");
  });

  // (fails before: yes — a letter's wake went as its turn began, whatever became of the turn; and the lead's of 12-16: a
  // sub-agent's letter a turn only listed lost its wake there, and its chat rested on it unread.) A turn's start that
  // lists a letter tells it, and takes none of its wake: a wake carries it open (the tests below).
  test("a letter the turn's start lists is told and keeps its wake; a turn that failed before any work tells it as new again", () => {
    const { registry } = registryOf();
    assert.deepEqual(registry.letter("c", { text: "The letter.", from: "sa_1", description: "Worker", sender: "your sub-agent sa_1", subject: "A question", via: "agent" }), { ok: true, at: "sealed" });
    assert.equal(registry.lettersDue("c"), true);
    const owed = registry.lettersOwed("c");
    assert.deepEqual(owed, [{ n: 1, wakes: true, fresh: true }]);
    const door = registry.openTurn({ chainId: "c", runId: "turn-1", cwd: tmpdir(), mode: "edit", model: "m", thinking: null, fork: null });
    assert.equal(door.inbox.fresh([1]).length, 1, "the turn's start lists it");
    door.close();
    assert.deepEqual([registry.lettersDue("c"), registry.lettersOwed("c")], [true, [{ n: 1, wakes: true, fresh: false }]], "told, and still owed its wake: listed is not read");
    registry.backQueued("c", [], owed);
    assert.deepEqual([registry.lettersDue("c"), registry.lettersOwed("c")], [true, owed], "owed its wake and its telling again");
    assert.deepEqual(registry.envelopes("c").map((/** @type {any} */ e) => e.n), [1], "still sealed, in its place");
  });

  // (fails before: yes — a chat's letter woke its chat only to wait sealed, and the woken agent could leave it unread;
  // the owner's of 12-16: "if a thread woke you up then you fucking wake up"; and the lead's of 12-16: a steering fork's
  // letter, and a sub-agent's, still woke the chat sealed)
  test("the letters a wake carries open, every kind's, leave the envelopes; a wake that fails before any work seals them again in their places, still owed their wake — once —, and the queue's messages stay the queue's", () => {
    const { registry } = registryOf();
    registry.letter("c", { text: "First.", from: "chat-b", description: "Chat B", sender: 'the chat "B"', subject: "One" });
    registry.tell("c", word("[Filament: t1 is done]"));
    registry.letter("c", { text: "Second.", from: "chat-d", description: "Chat D", sender: 'the chat "D"', subject: "Two" });
    registry.letter("c", { text: "Your fork's verdict.", from: "fork", description: "Fork", sender: "your fork", subject: "Weighed", via: "steer" });
    const wake = registry.wakeLetters("c");
    assert.deepEqual(wake.map((/** @type {any} */ l) => [l.view.n, l.view.subject]), [[1, "One"], [2, "Two"], [3, "Weighed"]], "a chat's letters and a steering fork's");
    assert.match(wake[0].text, /^\[Filament: envelope 1, opened — from the chat "B"\]\nSubject: One\n\nFirst\.$/);
    const queued = registry.peekQueued("c");
    const opened = wake.map((/** @type {any} */ l) => l.delivery);
    registry.ackQueued("c", queued, opened);
    assert.deepEqual([registry.envelopes("c").map((/** @type {any} */ e) => e.n), registry.queued("c")], [[], 0], "carried: nothing waits sealed");
    registry.letter("c", { text: "Third.", from: "chat-b", description: "Chat B", sender: 'the chat "B"', subject: "Three" });
    registry.backQueued("c", queued, [], opened);
    assert.deepEqual(registry.envelopes("c").map((/** @type {any} */ e) => e.n), [1, 2, 3, 4], "sealed again in their places, the one that came since after them");
    assert.deepEqual(registry.wakeLetters("c").map((/** @type {any} */ l) => l.view.n), [1, 2, 3, 4], "each still owes its wake");
    assert.deepEqual(registry.peekQueued("c").map((/** @type {any} */ d) => d.text), ["[Filament: t1 is done]"], "the queue's message back in the queue");
    registry.backQueued("c", queued, [], opened);
    assert.deepEqual([registry.envelopes("c").length, registry.queued("c")], [4, 1], "each once");
  });

  // (fails before: yes — the lead's carry budget (lt_bbfca196 1(b)): what a turn's budget left had no mark, no time it
  // came, and the turn's running inbox took it)
  test("what a turn's budget leaves is marked owed — exactly it —, kept with when it came across a restart, taken by no running turn, and carried once", () => {
    const { registry, kept } = registryOf();
    registry.tell("c", word("[Filament: one]"));
    registry.tell("c", word("[Filament: two]"));
    registry.letter("c", { text: "A letter.", from: "chat-b", description: "Chat B", sender: 'the chat "B"', subject: "One" });
    const [one, two] = registry.peekQueued("c");
    const [letter] = registry.wakeLetters("c");
    assert.ok([one, two, letter.delivery].every((d) => Number(d.at) > 0), "each says when it came");
    registry.ackQueued("c", [one], [], [two, letter.delivery]);
    assert.deepEqual(kept.saved.map((d) => [d.text, d.owed, Number(d.at) > 0]), [["[Filament: two]", true, true], ["A letter.", true, true]], "kept for a restart");
    assert.deepEqual(registry.envelopes("c").map((/** @type {any} */ e) => [e.n, e.owed]), [[1, true]], "the letter still sealed, said owed");
    // A restart: the registry reads what was kept.
    const after = registryOf({ saved: kept.saved }).registry;
    const back = after.peekQueued("c");
    assert.deepEqual(back.map((/** @type {any} */ d) => [d.text, d.owed, d.at]), [["[Filament: two]", true, two.at]], "owed, and when it came");
    assert.deepEqual([after.reportsDue("c"), after.lettersDue("c"), after.envelopes("c").map((/** @type {any} */ e) => e.owed)], [true, true, [true]], "each still owes its wake");
    // A turn that carries nothing (a command's, an answer's) runs meanwhile: its inbox takes none of them, sealed or not.
    after.tell("c", word("[Filament: three, while it runs]"));
    const door = after.openTurn({ chainId: "c", runId: "turn-1", cwd: tmpdir(), mode: "edit", model: "m", thinking: null, fork: null });
    assert.deepEqual(door.inbox.take({ end: true }).map((/** @type {any} */ t) => t.text), ["[Filament: three, while it runs]"], "only what came unweighed");
    door.close();
    // Nor one whose agent opens no envelopes, which takes every other sealed one whole (EN-D10).
    const blind = after.openTurn({ chainId: "c", runId: "turn-blind", cwd: tmpdir(), mode: "edit", model: "m", thinking: null, fork: null, opens: () => false });
    assert.deepEqual(blind.inbox.take({ end: true }), [], "the letter stays sealed for the wake that carries it");
    blind.close();
    assert.deepEqual([after.peekQueued("c").map((/** @type {any} */ d) => d.text), after.envelopes("c").length], [["[Filament: two]"], 1]);
    // The next turn that carries them takes both: the marks go with them, and nothing is carried twice.
    after.ackQueued("c", after.peekQueued("c"), after.wakeLetters("c").map((/** @type {any} */ l) => l.delivery), []);
    assert.deepEqual([after.queued("c"), after.envelopes("c").length], [0, 0]);
    // A turn that owes nothing takes back a mark an earlier turn left: owed is what its own message says.
    after.tell("c", word("[Filament: four]"));
    const [four] = after.peekQueued("c");
    after.ackQueued("c", [], [], [four]);
    after.ackQueued("c", [], [], []);
    assert.equal(after.peekQueued("c")[0].owed, undefined);
  });

  // (fails before: yes — the review of 12-16: a chat's letter that came after the wake chose what to carry, before its
  // turn opened, lost its wake there and was only listed sealed; a paused agent could leave it unread for good — and a
  // sub-agent's always did, the lead's of 12-16)
  test("a letter a turn only lists still owes its wake, a chat's and a sub-agent's: the next wake carries each open", () => {
    const { registry } = registryOf();
    registry.letter("c", { text: "First.", from: "chat-b", description: "Chat B", sender: 'the chat "B"', subject: "One" });
    const wake = registry.wakeLetters("c");
    registry.ackQueued("c", [], wake.map((/** @type {any} */ l) => l.delivery));
    registry.letter("c", { text: "Second.", from: "chat-d", description: "Chat D", sender: 'the chat "D"', subject: "Two" });
    registry.letter("c", { text: "Done.", from: "sa_1", description: "Worker", sender: "your sub-agent sa_1", subject: "Done", via: "agent" });
    const door = registry.openTurn({ chainId: "c", runId: "turn-1", cwd: tmpdir(), mode: "edit", model: "m", thinking: null, fork: null, wakeEnvelopes: wake.map((/** @type {any} */ l) => l.view) });
    assert.deepEqual(door.inbox.fresh([2, 3]).map((/** @type {any} */ e) => e.n), [2, 3], "the turn's start lists both");
    door.close();
    assert.deepEqual(registry.wakeLetters("c").map((/** @type {any} */ l) => [l.view.n, l.view.subject]), [[2, "Two"], [3, "Done"]], "each still owes its wake");
    assert.deepEqual(registry.lettersOwed("c").map((/** @type {any} */ l) => [l.n, l.wakes, l.fresh]), [[2, true, false], [3, true, false]], "told, and owed");
  });

  // (fails before: yes — the lead's of 12-16: a letter that came while a turn ran, taken sealed, owed no wake as the turn
  // ended, and its chat rested on it unread until the person wrote)
  test("a turn's kept end makes each letter still sealed owe a wake — not a report, not one whose wake its provider refused —, and says how many", () => {
    const { registry } = registryOf();
    const door = registry.openTurn({ chainId: "c", runId: "turn-1", cwd: tmpdir(), mode: "edit", model: "m", thinking: null, fork: null, opens: () => true });
    registry.letter("c", { text: "Mid-turn.", from: "chat-b", description: "Chat B", sender: 'the chat "B"', subject: "One" });
    registry.letter("c", { text: "Worker's.", from: "sa_1", description: "Worker", sender: "your sub-agent sa_1", subject: "Two", via: "agent" });
    assert.deepEqual(door.inbox.take({ seal: true }).map((/** @type {any} */ t) => [t.kind, t.envelope]), [["envelope", 1], ["envelope", 2]], "taken sealed at its next step");
    door.close();
    assert.deepEqual([registry.lettersDue("c"), registry.wakeLetters("c").length], [false, 0], "sealed in the turn: no wake owed yet");
    assert.equal(registry.oweLetters("c"), 2);
    assert.deepEqual(registry.wakeLetters("c").map((/** @type {any} */ l) => l.view.subject), ["One", "Two"], "each owes its wake now");
    assert.equal(registry.oweLetters("c"), 0, "once");
    const opened = registry.wakeLetters("c").map((/** @type {any} */ l) => l.delivery);
    registry.ackQueued("c", [], opened);
    registry.backQueued("c", [], [], opened.map(({ wakes: _wakes, ...d }) => ({ ...d, fresh: true, refused: true })));
    assert.deepEqual([registry.oweLetters("c"), registry.lettersDue("c")], [0, false], "a refused letter owes no wake, at a later end either");
    assert.deepEqual(registry.envelopes("c").map((/** @type {any} */ e) => [e.n, e.refused]), [[1, true], [2, true]], "listed, and known as refused");
  });

  // (fails before: yes — the lead's of 12-16: a letter an older build left sealed and owing no wake owed one at the next
  // turn's end, days old, and woke the chat for it)
  test("a letter settled before this build, kept so across a restart, owes no wake: no end makes it owe one, no wake carries it, and the turn's end says it waits", () => {
    const old = { text: "Old.", from: "chat-b", description: "Chat B", kind: "result", seal: true, subject: "Old", sender: 'the chat "B"', via: "chat", envelope: 1 };
    const { registry, kept } = registryOf({ saved: [{ ...old, settled: true }, { ...old, text: "Owed.", subject: "Owed", envelope: 2, wakes: true }] });
    assert.deepEqual(registry.wakeLetters("c").map((/** @type {any} */ l) => l.view.n), [2], "the one that owed its wake rides open in it");
    registry.ackQueued("c", [], registry.wakeLetters("c").map((/** @type {any} */ l) => l.delivery));
    assert.deepEqual([registry.oweLetters("c"), registry.lettersDue("c"), registry.wakeLetters("c").length], [0, false, 0], "the settled one owes none, at any end");
    const view = registry.envelopes("c")[0];
    assert.deepEqual([view.n, view.settled], [1, true], "listed");
    assert.match(sealedReminder([view]), /or end your turn and it waits for your next one\.\]$/);
    assert.deepEqual(kept.saved.map((/** @type {any} */ d) => [d.envelope, d.settled === true]), [[1, true]], "kept settled for the next restart");
  });

  // (fails before: yes, with oweLetters keeping nothing for a restart — the lead's N25)
  test("a letter a kept end made owe its wake is kept so: Filament restarts with no other write between, and the chat's wake carries it open", () => {
    const before = registryOf();
    const door = before.registry.openTurn({ chainId: "c", runId: "turn-1", cwd: tmpdir(), mode: "edit", model: "m", thinking: null, fork: null, opens: () => true });
    before.registry.letter("c", { text: "Mid-turn.", from: "chat-b", description: "Chat B", sender: 'the chat "B"', subject: "One" });
    assert.deepEqual(door.inbox.take({ seal: true }).map((/** @type {any} */ t) => t.kind), ["envelope"], "taken sealed at its next step");
    door.close();
    assert.equal(before.registry.oweLetters("c"), 1);
    const { registry } = registryOf({ saved: before.kept.saved });
    assert.equal(registry.lettersDue("c"), true, "it still owes its wake");
    assert.deepEqual(registry.wakeLetters("c").map((/** @type {any} */ l) => l.view.subject), ["One"], "the wake carries it open");
  });

  // (fails before: yes, with a refused letter kept for a restart as any other — the lead's N26)
  test("a letter whose wake its provider refused is kept so: after a restart it still owes no wake, at any end", () => {
    const before = registryOf();
    before.registry.letter("c", { text: "Refused.", from: "chat-b", description: "Chat B", sender: 'the chat "B"', subject: "One" });
    const opened = before.registry.wakeLetters("c").map((/** @type {any} */ l) => l.delivery);
    before.registry.ackQueued("c", [], opened);
    before.registry.backQueued("c", [], [], opened.map(({ wakes: _wakes, ...d }) => ({ ...d, fresh: true, refused: true })));
    const { registry } = registryOf({ saved: before.kept.saved });
    assert.deepEqual([registry.lettersDue("c"), registry.oweLetters("c"), registry.wakeLetters("c").length], [false, 0, 0], "no wake, and no end makes it owe one");
    assert.deepEqual(registry.envelopes("c").map((/** @type {any} */ e) => [e.n, e.refused]), [[1, true]], "listed, and known as refused");
  });
});

const NOT_NOW = { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "not now" } } };
const said = (/** @type {string} */ t) => anthropicReply("", { model: "brain-model", stop: "end_turn", blocks: [{ type: "text", text: t }], usage: { input_tokens: 30, output_tokens: 7 } });
const lastOf = (/** @type {any} */ call) => call.body?.messages?.at(-1);
const wordsOf = (/** @type {any} */ m) => JSON.stringify(m ?? "");

/**
 * A Filament whose chats run its loop on a fake model the test scripts (`brain`), with what waits for a chat and how it
 * stands. `againMs`: the waker's waits, the app's own (1, 5 and 15 minutes) where none is given. `window`: the model's
 * window, its own where none is given.
 * @param {{ againMs?: number[], window?: number }} [o]
 */
const loopApp = async ({ againMs, window } = {}) => {
  const root = mkdtempSync(join(tmpdir(), "filament-wake-back-"));
  writeFileSync(join(root, "note.txt"), "a note\n");
  const state = {
    /** The model, as the test at hand scripts it. @type {(call: any) => any} */
    brain: (_call) => said("HI"),
    /** The agent's requests whose newest message is a wake's, when each came. @type {{ at: number, words: string }[]} */
    wakes: /** @type {{ at: number, words: string }[]} */ ([]),
    /** This machine as the loop reads it when a chat's first turn starts, which the test at hand may hold. @type {(root: string) => Promise<any>} */
    environment: TEST_ENVIRONMENT,
  };
  const up = await fakeUpstream(async (call) => {
    if (call.kind !== "anthropic") return undefined;
    if (!call.body?.tools?.length) return said("A title");
    if (isWakeMessage(lastOf(call))) state.wakes.push({ at: Date.now(), words: wordsOf(lastOf(call)) });
    return state.brain(call);
  });
  /** @type {NonNullable<Parameters<typeof startApp>[0]>} */
  const options = {
    memory: true,
    keep: true,
    environment: (root) => state.environment(root),
    configure: (cfg) => {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, ...(window ? { pricing: { "brain-model": { input: 1, output: 1, contextTokens: window } } } : {}) }];
      cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.memory.autopilot = { enabled: false };
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
    },
    ...(againMs ? { overrides: { wakeAgainMs: againMs } } : {}),
  };
  let shim = await startApp(options);
  const at = (/** @type {string} */ id) => `/api/sessions/${encodeURIComponent(id)}`;
  return {
    state,
    up,
    get shim() {
      return shim;
    },
    root,
    /** Filament stopped, and started again on the same data folder. */
    restart: async () => {
      await shim.stop();
      shim = await startApp({ ...options, dataDir: shim.dataDir });
    },
    /**
     * A chat, its sub-agents' settings `subagents` beside Filament's own for the test, and its other settings `settings`.
     * @param {Record<string, unknown>} [subagents] @param {Record<string, unknown>} [settings]
     */
    create: async (subagents = {}, settings = {}) => {
      const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { ...settings, subagents: { worktree: false, ...subagents } } } });
      if (r.status !== 200) assert.fail(`HTTP ${r.status}: ${await r.text()}`);
      return String((await r.json()).id);
    },
    /** @param {string} id @param {string} content */
    send: (id, content) => shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: false } }),
    /** @param {string} id */
    transcript: async (id) => /** @type {any} */ (await (await shim.api(`${at(id)}/transcript`)).json()),
    /** How many messages wait for the chat's next turn. @param {string} id */
    queued: async (id) => Number((await (await shim.api(`${at(id)}/subagents`)).json()).queued),
    /** A graph's word told the chat's agent while no turn runs, as the graph runner tells it: it wakes the chat. @param {string} id @param {string} text */
    report: (id, text) => /** @type {any} */ (shim.app).subagents.tell(id, { text, from: "", description: "the task graph", spends: [], wrote: false, wakes: true }),
    /** Until no turn of the chat runs. @param {string} id */
    rests: (id) => until(() => (/** @type {any} */ (shim.app).sessions.running().includes(id) ? null : true), "the chat's turn to end", { timeoutMs: 20_000 }),
    /** The wakes whose message says `mark`. @param {string} mark */
    wakesOf: (mark) => state.wakes.filter((w) => w.words.includes(mark)),
    stop: async () => {
      await shim.stop();
      await up.close();
      await removeDirs(shim.dataDir, root);
    },
  };
};

describe("a chat on Filament's loop: a wake's turn that fails", () => {
  /** @type {Awaited<ReturnType<typeof loopApp>>} */
  let app;
  before(async () => {
    app = await loopApp();
  });
  after(() => app.stop());

  // (fails before: yes — the review of 11-11: the report left the queue before the model was asked, the failed turn left
  // the model's history, and no later turn carried it: the agent never read it)
  test("its first model request fails: the report waits again, untold, kept for a restart, and the chat's next message holds it — once", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    let fails = 1;
    app.state.brain = (call) => (isWakeMessage(lastOf(call)) && fails-- > 0 ? NOT_NOW : said(wordsOf(lastOf(call)).includes("REPORT-ONE") ? "READ IT" : "HI"));
    app.report(id, "[Filament: t1 is done: REPORT-ONE]");
    await until(() => (app.wakesOf("REPORT-ONE").length === 1 ? true : null), "the wake's request", { timeoutMs: 20_000 });
    await app.rests(id);
    assert.equal(await app.queued(id), 1, "the report waits again for the chat's next turn");
    const kept = /** @type {any} */ (app.shim.app).sessions.loadSubagentQueue(id);
    assert.deepEqual(kept.map((/** @type {any} */ d) => [d.text.includes("REPORT-ONE"), d.wakes]), [[true, true]], "kept with the chat, its wake owed: a restart's sweep knows it");
    const r = await app.send(id, "what came?");
    assert.equal(r.status, 200, await r.clone().text());
    assert.match(wordsOf(await r.json()), /READ IT/);
    const turn = (await app.transcript(id)).turns.at(-1);
    const user = wordsOf(turn.user);
    assert.ok(user.includes("REPORT-ONE") && user.indexOf("REPORT-ONE") < user.indexOf("what came?"), `the next turn's message holds the report, ahead of the person's words: ${user}`);
    assert.equal(await app.queued(id), 0, "told now");
    const heard = app.up.received.filter((c) => c.kind === "anthropic" && c.body?.tools?.length && wordsOf(lastOf(c)).includes("what came?")).at(-1);
    assert.equal(wordsOf(heard?.body.messages).split("REPORT-ONE").length - 1, 1, "the model reads it once");
    await sleep(1200);
    assert.equal(app.wakesOf("REPORT-ONE").length, 1, "the person's message carried it: the chat is not woken for it again");
  });

  // (fails before: no — a turn the person stops stays in the history, Filament's line its reply, and what it carried
  // with it; this pins that nothing of such a turn goes back, and that the chat is not woken again after their Stop)
  test("the person stops the wake's turn before its model answers: the history keeps the turn and what it carried — nothing goes back, the chat is not woken again, and their next message's request holds the report once", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    const reached = gate();
    const go = gate();
    app.state.brain = async (call) => {
      if (!isWakeMessage(lastOf(call))) return said("HI");
      reached.open();
      await go.promise;
      return said("TOO LATE");
    };
    hands.tellLater({ session: id, agent: null }, { id: `cb_${id}`, command: "", code: null, kind: "wake", text: "[Filament: the time you set has come. Your note: NOTE-TWO]" });
    app.report(id, "[Filament: t1 is done: REPORT-TWO]");
    await reached.promise;
    const stop = await app.shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    await app.rests(id);
    go.open();
    const stopped = (await app.transcript(id)).turns.at(-1);
    assert.deepEqual([stopped.woke, !!stopped.stopped, !!stopped.final], [true, true, true], "the stopped turn is kept, Filament's line its reply");
    assert.equal(await app.queued(id), 0, "the history holds the report: nothing goes back");
    assert.deepEqual(hands.untoldOf(id), [], "nor the come-back's note");
    app.state.brain = () => said("HI");
    await sleep(1500);
    assert.equal(app.wakesOf("REPORT-TWO").length, 1, "a turn the person stopped is not tried again");
    const r = await app.send(id, "go on");
    assert.equal(r.status, 200, await r.clone().text());
    const heard = app.up.received.filter((c) => c.kind === "anthropic" && c.body?.tools?.length && wordsOf(lastOf(c)).includes("go on")).at(-1);
    assert.deepEqual(["REPORT-TWO", "NOTE-TWO"].map((w) => wordsOf(heard?.body.messages).split(w).length - 1), [1, 1], "their next message's request holds each once, in the stopped turn's message");
  });
});

describe("a chat on Filament's loop: the wake is tried again", () => {
  const AGAIN = [400, 800, 1200];
  /** @type {Awaited<ReturnType<typeof loopApp>>} */
  let app;
  before(async () => {
    app = await loopApp({ againMs: AGAIN });
  });
  after(() => app.stop());

  // (fails before: yes — a wake whose turn failed was sent once, and the chat sat until the person wrote)
  test("each try at its time, the waits growing; past the third the chat is woken no more, and its next message holds the report", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => (isWakeMessage(lastOf(call)) ? NOT_NOW : said(wordsOf(lastOf(call)).includes("REPORT-3") ? "READ IT" : "HI"));
    app.report(id, "[Filament: t1 is done: REPORT-3]");
    await until(() => (app.wakesOf("REPORT-3").length === 4 ? true : null), "the wake and its three tries", { timeoutMs: 30_000 });
    const at = app.wakesOf("REPORT-3").map((w) => w.at);
    const gaps = [at[1] - at[0], at[2] - at[1], at[3] - at[2]];
    for (const [i, wait] of AGAIN.entries()) assert.ok(gaps[i] >= wait - 20, `try ${i + 1} comes ${wait} ms after the failure before it, not sooner: ${gaps.join(", ")}`);
    await app.rests(id);
    await sleep(AGAIN[2] + 1200);
    assert.equal(app.wakesOf("REPORT-3").length, 4, "the bound: no fourth try");
    assert.equal(await app.queued(id), 1, "what is owed waits for the chat's next turn");
    const r = await app.send(id, "what came?");
    assert.equal(r.status, 200, await r.clone().text());
    const user = wordsOf((await app.transcript(id)).turns.at(-1).user);
    assert.ok(user.includes("REPORT-3"), user);
    assert.equal(await app.queued(id), 0);
  });

  // (fails before: yes — the same)
  test("a try that goes through carries the report: the agent reads it once, and nothing waits", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    let fails = 1;
    app.state.brain = (call) => (isWakeMessage(lastOf(call)) && wordsOf(lastOf(call)).includes("REPORT-4") && fails-- > 0 ? NOT_NOW : said(wordsOf(lastOf(call)).includes("REPORT-4") ? "WEIGHED" : "HI"));
    app.report(id, "[Filament: t1 is done: REPORT-4]");
    const tr = await until(async () => {
      const t = await app.transcript(id);
      const woke = (t.turns || []).filter((/** @type {any} */ x) => x.woke && x.final);
      return woke.length ? t : null;
    }, "the try's turn to answer", { timeoutMs: 30_000 });
    assert.equal(app.wakesOf("REPORT-4").length, 2, "the wake that failed, and one try");
    const carried = tr.turns.filter((/** @type {any} */ t) => wordsOf(t.user).includes("REPORT-4") && t.final);
    assert.deepEqual(carried.map((/** @type {any} */ t) => [t.woke, /WEIGHED/.test(wordsOf(t.final))]), [[true, true]], "one answered turn of the chat holds it, Filament's own, and the agent read it");
    assert.equal(await app.queued(id), 0, "nothing waits any more");
    const heard = app.up.received.filter((c) => c.kind === "anthropic" && c.body?.tools?.length && wordsOf(lastOf(c)).includes("REPORT-4")).at(-1);
    assert.equal(wordsOf(heard?.body.messages).split("REPORT-4").length - 1, 1, "the model reads it once");
  });

  // (fails before: no — a turn that failed after doing work kept its message, and nothing of it came back; this pins
  // that what went back for a turn that did none does not go back for one that did)
  test("a wake's turn that did work and then failed keeps the report in the history: it does not go back, the chat is not woken again, and no later request holds it twice", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => {
      const last = wordsOf(lastOf(call));
      if (isWakeMessage(lastOf(call))) return anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [{ type: "tool_use", id: "r1", name: "read", input: { path: "note.txt" } }], usage: { input_tokens: 30, output_tokens: 7 } });
      if (last.includes("tool_result")) return NOT_NOW;
      return said("HI");
    };
    app.report(id, "[Filament: t1 is done: REPORT-5]");
    await until(() => (app.up.received.some((c) => wordsOf(lastOf(c)).includes("tool_result") && wordsOf(c.body.messages).includes("REPORT-5")) ? true : null), "the request that fails after the turn's call", { timeoutMs: 20_000 });
    await app.rests(id);
    const failed = (await app.transcript(id)).turns.at(-1);
    assert.ok(failed.woke && failed.failed && failed.work.length > 0, `the turn failed after doing work: ${wordsOf(failed).slice(0, 400)}`);
    assert.equal(await app.queued(id), 0, "the history keeps the turn, and its report with it: nothing goes back");
    await sleep(AGAIN[0] + 1000);
    assert.equal(app.wakesOf("REPORT-5").length, 1, "and the chat is not woken again for it");
    app.state.brain = () => said("HI");
    const r = await app.send(id, "and now?");
    assert.equal(r.status, 200, await r.clone().text());
    const heard = app.up.received.filter((c) => c.kind === "anthropic" && c.body?.tools?.length && wordsOf(lastOf(c)).includes("and now?")).at(-1);
    assert.equal(wordsOf(heard?.body.messages).split("REPORT-5").length - 1, 1, "the report is in the history once: no second copy rides the next message");
  });

  // (fails before: yes — a Stop that comes before the loop's run began cancels the turn, and nothing of it is kept: the
  // report was gone with it)
  test("their Stop cancels the wake's turn before its agent's run began: nothing of the turn is kept, so the report waits for their next message — the come-back's note goes with their Stop —, and the chat is not woken again", async () => {
    const id = await app.create();
    const reached = gate();
    const go = gate();
    let held = false;
    hands.tellLater({ session: id, agent: null }, { id: `cb_${id}`, command: "", code: null, kind: "wake", text: "[Filament: the time you set has come. Your note: NOTE-SIX]" });
    app.report(id, "[Filament: t1 is done: REPORT-SIX]");
    // The loop reads this machine as the chat's first turn starts: after the turn took what waited, before its run is
    // there for a Stop to reach.
    app.state.environment = async (root) => {
      if (!held && /** @type {any} */ (app.shim.app).subagents.queued(id) === 0) {
        held = true;
        reached.open();
        await go.promise;
      }
      return TEST_ENVIRONMENT(root);
    };
    try {
      await reached.promise;
      const stop = await app.shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
      assert.equal(stop.status, 200, await stop.clone().text());
      assert.equal((await stop.json()).stopped, "cancelled", "no run yet: the session's stop cancels the turn");
      go.open();
      await app.rests(id);
      assert.equal(((await app.transcript(id)).turns || []).filter((/** @type {any} */ t) => t.final).length, 0, "nothing of the turn is kept");
      assert.equal(await app.queued(id), 1, "the report waits for their next message");
      assert.deepEqual(hands.untoldOf(id), [], "their Stop dropped the come-back: its note does not come back");
      await sleep(AGAIN[0] + 1000);
      assert.deepEqual([app.wakesOf("REPORT-SIX").length, await app.queued(id)], [0, 1], "the model was asked nothing, and a turn the person stopped is not tried again");
    } finally {
      go.open();
      app.state.environment = TEST_ENVIRONMENT;
    }
    app.state.brain = () => said("HI");
    const r = await app.send(id, "go on");
    assert.equal(r.status, 200, await r.clone().text());
    const user = wordsOf((await app.transcript(id)).turns.at(-1).user);
    assert.ok(user.includes("REPORT-SIX") && !user.includes("NOTE-SIX"), `their next message carries the report, not the come-back's note: ${user}`);
    assert.equal(await app.queued(id), 0, "told now");
  });

  // (fails before: yes — t-wake-wall, found by eb-subs-open's: the try came at the waker's own wait, into the provider's
  // hold, and a provider held for an hour met all three tries inside it)
  test("a wake whose provider is held until its reset is tried again once the reset comes, not at its own wait", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    // Claude's plan's limit, its reset in epoch seconds: an out, held on m until then.
    const reset = Math.ceil((Date.now() + 2500) / 1000);
    let fails = 1;
    app.state.brain = (call) =>
      isWakeMessage(lastOf(call)) && fails-- > 0
        ? { status: 429, json: { type: "error", error: { type: "rate_limit_error", message: `Claude AI usage limit reached|${reset}` } } }
        : said(wordsOf(lastOf(call)).includes("REPORT-WALL") ? "READ IT" : "HI");
    app.report(id, "[Filament: t1 is done: REPORT-WALL]");
    await until(() => (app.wakesOf("REPORT-WALL").length === 2 ? true : null), "the try after the reset", { timeoutMs: 20_000 });
    const [first, again] = app.wakesOf("REPORT-WALL").map((w) => w.at);
    assert.ok(again >= reset * 1000 - 20, `at the reset (${reset * 1000}), not ${AGAIN[0]} ms after the failure: ${again} (the first at ${first})`);
    await app.rests(id);
    assert.equal(await app.queued(id), 0, "the try carried the report");
  });
});

// A chat never rests on an unread letter (the lead's of 12-16; the owner's of 12-16: "if a thread woke you up then you
// fucking wake up"): every letter that wakes it — another chat's, a sub-agent's, a steering fork's — rides open in the
// wake, and one its agent left sealed as its turn ended wakes it too. What becomes of a letter a wake carried where the
// wake's turn is refused, fails, or is stopped. Through a running Filament, the letters handed in as app/letters.js hands
// them (subagents.js `letter`).
describe("a chat on Filament's loop: no letter left unread", () => {
  const AGAIN = [1500, 2000, 2500];
  /** @type {Awaited<ReturnType<typeof loopApp>>} */
  let app;
  before(async () => {
    app = await loopApp({ againMs: AGAIN });
  });
  after(() => app.stop());
  /**
   * A letter for the chat, another chat's unless `via` says whose.
   * @param {string} id @param {{ text: string, subject: string, via?: "agent" | "steer", from?: string, sender?: string }} l
   */
  const letterTo = (id, l) =>
    /** @type {any} */ (app.shim.app).subagents.letter(id, { text: l.text, subject: l.subject, from: l.from || "chat-b", description: "Chat B", sender: l.sender || 'the chat "B"', ...(l.via ? { via: l.via } : {}) });
  /** The numbers of the chat's sealed envelopes, as the page lists them. @param {string} id */
  const sealedOf = async (id) => /** @type {any[]} */ ((await (await app.shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json()).envelopes || []).map((e) => e.n);
  /** A message's text blocks. @param {any} m @returns {string[]} */
  const textsOf = (m) => (Array.isArray(m?.content) ? m.content : [{ type: "text", text: String(m?.content ?? "") }]).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => String(b.text));
  /** The page's line over a turn Filament began by itself. @param {any} turn */
  const wokeLabel = (turn) => {
    const dom = stubDocument();
    try {
      return wokeRow(/** @type {any} */ (transcriptTurns({ turns: [turn] })[0])).querySelector(".boundary-label").textContent;
    } finally {
      dom.restore();
    }
  };
  const refused = () => anthropicReply("", { model: "brain-model", stop: "refusal", blocks: [{ type: "text", text: "No." }], usage: { input_tokens: 30, output_tokens: 3 } });

  // (fails before: yes — the lead's of 12-16: a sub-agent's letter to its lead and a steering fork's woke the chat with
  // "it waits sealed … open it when you choose", and an agent asked to pause left them unread)
  test("a sub-agent's letter and a steering fork's wake a resting chat and ride open in that wake, under one line for both; the page's list drops them, and the page says two letters came", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "Pause until you hear back.")).status, 200);
    app.state.brain = (call) => said(isWakeMessage(lastOf(call)) ? "HANDLED" : "HI");
    /** @type {number[]} */
    const moved = [];
    const off = /** @type {any} */ (app.shim.app).events.subscribe("subagents", (/** @type {any} */ p) => p?.type === "subagent-envelopes" && p.chainId === id && moved.push(Date.now()));
    try {
      letterTo(id, { text: "LETTER-A1: the config is done.", subject: "Done", via: "agent", from: "sa_1", sender: "your sub-agent sa_1" });
      letterTo(id, { text: "LETTER-A2: weigh it later.", subject: "Weighed", via: "steer", from: "fork", sender: "your fork" });
      const shelved = moved.length;
      await until(() => (app.wakesOf("LETTER-A1").length ? true : null), "the wake", { timeoutMs: 20_000 });
      await app.rests(id);
      const wake = app.wakesOf("LETTER-A1");
      assert.equal(wake.length, 1, "one wake");
      assert.ok(moved.slice(shelved).some((at) => at <= wake[0].at), "the page heard its envelopes moved as the wake took them, before the model was asked");
    } finally {
      off();
    }
    const turn = (await app.transcript(id)).turns.at(-1);
    assert.equal(turn.woke, true);
    assert.match(JSON.stringify(turn.final), /HANDLED/);
    const texts = textsOf(turn.user);
    const at = (/** @type {string} */ w) => texts.findIndex((t) => t.includes(w));
    assert.match(texts[at("LETTER-A1")], /^\[Filament: envelope \d+, opened — from your sub-agent sa_1\]\nSubject: Done\n\nLETTER-A1/);
    assert.match(texts[at("LETTER-A2")], /^\[Filament: envelope \d+, opened — from your fork\]\nSubject: Weighed\n\nLETTER-A2/);
    assert.deepEqual(texts.slice(at("LETTER-A2") + 1), [wakes.LETTERS_WAKE_LINE], "both open, in their order, then the line for several and no other");
    assert.ok(at("LETTER-A1") < at("LETTER-A2"));
    assert.deepEqual(await sealedOf(id), [], "nothing waits sealed");
    assert.equal(wokeLabel(turn), "Filament went on by itself — 2 letters came");
  });

  // (fails before: yes — F4 of the lead's of 12-16: the line said "a letter … it is open above" of several)
  test("two letters and a report in one wake: each letter open, the report, then the report's line and the letters' — in that order", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => said(isWakeMessage(lastOf(call)) ? "HANDLED" : "HI");
    app.report(id, "[Filament: t1 is done: REPORT-H]");
    letterTo(id, { text: "LETTER-H1: one.", subject: "One" });
    letterTo(id, { text: "LETTER-H2: two.", subject: "Two", via: "agent", from: "sa_2", sender: "your sub-agent sa_2" });
    await until(() => (app.wakesOf("REPORT-H").length ? true : null), "the wake", { timeoutMs: 20_000 });
    await app.rests(id);
    assert.equal(app.wakesOf("REPORT-H").length, 1, "one wake for all three");
    const turn = (await app.transcript(id)).turns.at(-1);
    const texts = textsOf(turn.user);
    const at = (/** @type {string} */ w) => texts.findIndex((t) => t.includes(w));
    const order = [at("LETTER-H1"), at("LETTER-H2"), at("REPORT-H"), texts.indexOf(wakes.REPORT_WAKE_LINE), texts.indexOf(wakes.LETTERS_WAKE_LINE)];
    assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), `what the agent reads, in order: ${JSON.stringify(texts)}`);
    assert.equal(texts.at(-1), wakes.LETTERS_WAKE_LINE);
    assert.equal(wokeLabel(turn), "Filament went on by itself — what the agent waited on came", "several kinds came");
  });

  // (fails before: yes — F2 of the lead's of 12-16: a letter that came while a turn ran, sealed in it and left sealed as
  // it ended, owed no wake, and the chat rested on it until the person wrote)
  test("a letter that came while the turn ran, left sealed as it ended, wakes the chat with it open; the turn's end told the agent so", async () => {
    const id = await app.create();
    let sent = false;
    app.state.brain = (call) => {
      const words = wordsOf(lastOf(call));
      if (isWakeMessage(lastOf(call))) return said(words.includes("LETTER-B") ? "READ IT" : "HI");
      if (words.includes("WORK A WHILE") && !sent) {
        sent = true;
        letterTo(id, { text: "LETTER-B: are you there?", subject: "Mid-turn" });
        return anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [{ type: "tool_use", id: "r1", name: "read", input: { path: "note.txt" } }], usage: { input_tokens: 30, output_tokens: 7 } });
      }
      return said("DONE");
    };
    assert.equal((await app.send(id, "WORK A WHILE")).status, 200);
    const reminded = app.up.received.filter((c) => c.kind === "anthropic" && c.body?.tools?.length && wordsOf(lastOf(c)).includes("Mid-turn): open it now"));
    assert.equal(reminded.length, 1, "the turn's end said the letter was still sealed");
    assert.match(wordsOf(lastOf(reminded[0])), /Mid-turn\): open it now with Filament's envelope tool, or end your turn and Filament wakes you with it open\./);
    await until(() => (app.wakesOf("LETTER-B").length ? true : null), "the wake its end brings", { timeoutMs: 20_000 });
    await app.rests(id);
    const turn = (await app.transcript(id)).turns.at(-1);
    assert.equal(turn.woke, true);
    assert.match(JSON.stringify(turn.final), /READ IT/);
    assert.match(wordsOf(turn.user), /envelope 1, opened — from the chat \\"B\\"/);
    assert.equal(textsOf(turn.user).at(-1), wakes.LETTER_WAKE_LINE);
    assert.deepEqual(await sealedOf(id), []);
    await sleep(1200);
    assert.equal(app.wakesOf("LETTER-B").length, 1, "once");
  });

  // (fails before: yes — F3 of the lead's of 12-16: a refused wake's letter could be resealed still owing its wake, and a
  // later wake for anything else carried it open into the same refusal)
  test("a wake its provider refused seals its letter again: never woken for, listed at the next turn's start, and carried by no later wake — a report's or another letter's", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => (isWakeMessage(lastOf(call)) && wordsOf(lastOf(call)).includes("REFUSED-LETTER") ? refused() : said("HI"));
    letterTo(id, { text: "REFUSED-LETTER: something.", subject: "Refused one" });
    await until(() => (app.wakesOf("REFUSED-LETTER").length ? true : null), "the wake", { timeoutMs: 20_000 });
    await app.rests(id);
    const asked = app.wakesOf("REFUSED-LETTER").length;
    assert.deepEqual(await sealedOf(id), [1], "sealed again");
    await sleep(AGAIN[0] + 1000);
    assert.equal(app.wakesOf("REFUSED-LETTER").length, asked, "the chat is not woken for it again");
    // The refusal cools the route down for a while: the next wake goes once it is over. A message that lists the sealed
    // letter does so below Filament's line, so each request is found by what woke it.
    const askedWith = (/** @type {string} */ mark) => app.up.received.filter((c) => c.kind === "anthropic" && c.body?.tools?.length && wordsOf(lastOf(c)).includes(mark));
    app.report(id, "[Filament: t1 is done: REPORT-C]");
    await until(() => (askedWith("REPORT-C").length ? true : null), "a wake for a report", { timeoutMs: 30_000 });
    await app.rests(id);
    const heard = askedWith("REPORT-C")[0];
    assert.ok(!wordsOf(heard.body.messages).includes("REFUSED-LETTER: something"), "the report's wake does not carry it open");
    assert.ok(wordsOf(heard.body.messages).includes("Refused one"), "it lists it, sealed, at its start");
    letterTo(id, { text: "OTHER-LETTER: another.", subject: "Another one" });
    await until(() => (askedWith("OTHER-LETTER").length ? true : null), "a wake for another letter", { timeoutMs: 30_000 });
    await app.rests(id);
    assert.ok(!wordsOf(askedWith("OTHER-LETTER")[0].body.messages).includes("REFUSED-LETTER: something"), "nor another letter's wake, which carries that one open");
    await sleep(AGAIN[0] + 1000);
    assert.equal(app.wakesOf("REFUSED-LETTER").length, asked, "those turns' kept ends wake the chat for it no more either");
    assert.deepEqual(await sealedOf(id), [1], "it waits for its agent to open it");
  });

  // (fails before: yes — F3 of the lead's of 12-16: a wake's turn that failed before its model worked lost the letters it
  // had carried open)
  test("a wake's turn that fails before its model works seals its letter again; the waker tries again, and its wake carries it open — once", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    let fails = 1;
    app.state.brain = (call) => (isWakeMessage(lastOf(call)) && fails-- > 0 ? NOT_NOW : said(wordsOf(lastOf(call)).includes("LETTER-D") ? "READ IT" : "HI"));
    letterTo(id, { text: "LETTER-D: hello.", subject: "Again" });
    await until(() => (app.wakesOf("LETTER-D").length ? true : null), "the first wake", { timeoutMs: 20_000 });
    await app.rests(id);
    assert.deepEqual(await sealedOf(id), [1], "sealed again, before the waker's next try");
    await until(() => (app.wakesOf("LETTER-D").length === 2 ? true : null), "the try again", { timeoutMs: 20_000 });
    await app.rests(id);
    const turn = (await app.transcript(id)).turns.at(-1);
    assert.match(JSON.stringify(turn.final), /READ IT/);
    assert.equal(wordsOf(turn.user).split("LETTER-D: hello.").length - 1, 1, "open in its message, once");
    assert.deepEqual(await sealedOf(id), []);
    await sleep(AGAIN[1] + 1000);
    assert.equal(app.wakesOf("LETTER-D").length, 2, "no third wake");
  });

  // (fails before: yes — the same, with the person's Stop: the letter the stopped wake carried was gone)
  test("the person's Stop before the wake's run began seals its letter again; no wake until their next message, whose turn's end wakes the chat with it open", async () => {
    const id = await app.create();
    // A command's turn: the chat has had a turn, and its loop has not read this machine yet — its first run is the wake's.
    assert.equal((await app.send(id, "/status")).status, 200);
    const reached = gate();
    const go = gate();
    let held = false;
    // Read as the loop's first run starts: held once the wake took the letter out of the sealed ones, before the run is
    // there for a Stop to reach.
    app.state.environment = async (root) => {
      if (!held && /** @type {any} */ (app.shim.app).subagents.envelopes(id).length === 0) {
        held = true;
        reached.open();
        await go.promise;
      }
      return TEST_ENVIRONMENT(root);
    };
    try {
      letterTo(id, { text: "LETTER-E: after the stop.", subject: "Stopped" });
      await reached.promise;
      const stop = await app.shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
      assert.equal(stop.status, 200, await stop.clone().text());
      assert.equal((await stop.json()).stopped, "cancelled", "no run yet: the session's stop cancels the turn");
      go.open();
      await app.rests(id);
      assert.deepEqual(await sealedOf(id), [1], "sealed again");
      await sleep(AGAIN[0] + 1000);
      assert.equal(app.wakesOf("LETTER-E").length, 0, "the model was asked nothing, and their Stop holds the wake back");
    } finally {
      go.open();
      app.state.environment = TEST_ENVIRONMENT;
    }
    app.state.brain = (call) => said(isWakeMessage(lastOf(call)) && wordsOf(lastOf(call)).includes("LETTER-E") ? "READ IT" : "HI");
    const r = await app.send(id, "go on");
    assert.equal(r.status, 200, await r.clone().text());
    await until(() => (app.wakesOf("LETTER-E").length ? true : null), "the wake their turn's end brings", { timeoutMs: 20_000 });
    await app.rests(id);
    const turn = (await app.transcript(id)).turns.at(-1);
    assert.match(JSON.stringify(turn.final), /READ IT/);
    assert.deepEqual(await sealedOf(id), []);
  });

  /**
   * A letter a turn's step took sealed and the turn left so, as a take leaves one: it owes no wake until a turn's end.
   * @param {string} id @param {string} text @param {string} subject
   */
  const sealedOwingNone = (id, text, subject) => {
    const registry = /** @type {any} */ (app.shim.app).subagents;
    const door = registry.openTurn({ chainId: id, runId: `sealing ${subject}`, cwd: app.root, mode: "edit", model: "brain-model", thinking: null, fork: null, opens: () => true });
    letterTo(id, { text, subject });
    assert.deepEqual(door.inbox.take({ seal: true }).map((/** @type {any} */ t) => t.kind), ["envelope"]);
    door.close();
    assert.equal(registry.lettersDue(id), false, "sealed, owing no wake yet");
  };

  // (fails before: yes — the lead's of 12-16: a turn its provider refused ended owing no letter a wake, and the chat rested
  // on the one it left sealed)
  test("a turn its provider refused leaves no letter unread: one it left sealed wakes the chat with it open", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    sealedOwingNone(id, "REFUSED-END-LETTER: here.", "Beside a refusal");
    app.state.brain = (call) => (wordsOf(lastOf(call)).includes("REFUSE THIS") ? refused() : said(isWakeMessage(lastOf(call)) ? "READ IT" : "HI"));
    await app.send(id, "REFUSE THIS");
    await app.rests(id);
    assert.equal(/** @type {any} */ ((await app.transcript(id)).turns.at(-1)).woke ?? false, false, "the refused turn is the person's");
    // The refusal cools the route down for a while: the wake goes once it is over.
    await until(() => (app.wakesOf("REFUSED-END-LETTER").length ? true : null), "the wake the refused end brings", { timeoutMs: 30_000 });
    await app.rests(id);
    assert.match(JSON.stringify((await app.transcript(id)).turns.at(-1).final), /READ IT/);
    assert.deepEqual(await sealedOf(id), []);
  });

  // (fails before: yes — the same for a turn that failed before its model did any work. The waker's rule for a turn of
  // Filament's that failed bounds the tries (wake.js `ended`, WAKE_AGAIN_MS): three, each after its wait, then none until
  // a turn the history keeps — the person's failed turn counted with them)
  test("a turn that fails before its model works leaves no letter unread: while the provider fails, the waker tries the chat three times at its waits, then no more; the next turn kept carries it", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    sealedOwingNone(id, "FAILED-END-LETTER: here.", "Beside a failure");
    app.state.brain = () => NOT_NOW;
    const failed = await app.send(id, "fail now");
    assert.ok(failed.status >= 400, `the turn failed: HTTP ${failed.status}`);
    await app.rests(id);
    await until(() => (app.wakesOf("FAILED-END-LETTER").length === 3 ? true : null), "three tries", { timeoutMs: 30_000 });
    const at = app.wakesOf("FAILED-END-LETTER").map((w) => w.at);
    assert.ok(at[1] - at[0] >= AGAIN[1] - 50 && at[2] - at[1] >= AGAIN[2] - 50, `each try after its wait: ${at[1] - at[0]}, ${at[2] - at[1]}`);
    await app.rests(id);
    await sleep(AGAIN[2] + 1500);
    assert.equal(app.wakesOf("FAILED-END-LETTER").length, 3, "the bound: no fourth try");
    assert.deepEqual(await sealedOf(id), [1], "still sealed, owed");
    app.state.brain = (call) => said(isWakeMessage(lastOf(call)) && wordsOf(lastOf(call)).includes("FAILED-END-LETTER") ? "READ IT" : "HI");
    assert.equal((await app.send(id, "go on")).status, 200);
    await until(() => (app.wakesOf("FAILED-END-LETTER").length === 4 ? true : null), "the wake the kept turn's end brings", { timeoutMs: 20_000 });
    await app.rests(id);
    assert.match(JSON.stringify((await app.transcript(id)).turns.at(-1).final), /READ IT/);
    assert.deepEqual(await sealedOf(id), []);
  });

  // (fails before: yes — F3 of the lead's of 12-16: nothing pinned what a chat that takes letters whole is woken with)
  test("a chat that takes letters whole is woken with the letter whole and the letter's line, not a report's; with a report beside it, both lines", async () => {
    const id = await app.create({ envelopes: "whole" });
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => said(isWakeMessage(lastOf(call)) ? "HANDLED" : "HI");
    letterTo(id, { text: "LETTER-F1: whole.", subject: "Whole" });
    await until(() => (app.wakesOf("LETTER-F1").length ? true : null), "the wake", { timeoutMs: 20_000 });
    await app.rests(id);
    const alone = textsOf((await app.transcript(id)).turns.at(-1).user);
    assert.ok(alone.some((t) => t.includes("LETTER-F1: whole.")), "the letter whole");
    assert.deepEqual(alone.slice(alone.findIndex((t) => t.includes("LETTER-F1")) + 1), [wakes.LETTER_WAKE_LINE], "the letter's line alone");
    app.report(id, "[Filament: t1 is done: REPORT-F]");
    letterTo(id, { text: "LETTER-F2: whole too.", subject: "Beside" });
    await until(() => (app.wakesOf("LETTER-F2").length ? true : null), "the wake", { timeoutMs: 20_000 });
    await app.rests(id);
    const both = textsOf((await app.transcript(id)).turns.at(-1).user);
    assert.ok(both.some((t) => t.includes("REPORT-F")) && both.some((t) => t.includes("LETTER-F2: whole too.")));
    assert.deepEqual(both.slice(-2), [wakes.REPORT_WAKE_LINE, wakes.LETTER_WAKE_LINE], "the report's line, then the letter's");
  });

  /** The chat's newest turn's text blocks, once its wake for `mark` came and its turn ended. @param {string} id @param {string} mark */
  const wokenWith = async (id, mark) => {
    await until(() => (app.wakesOf(mark).length ? true : null), "the wake", { timeoutMs: 20_000 });
    await app.rests(id);
    assert.equal(app.wakesOf(mark).length, 1, "one wake");
    const turn = (await app.transcript(id)).turns.at(-1);
    assert.equal(turn.woke, true);
    return { turn, texts: textsOf(turn.user) };
  };

  // (fails before: yes, with the wake's count of the letters a chat takes whole as 1 whatever the queue holds — the
  // lead's N7b)
  test("two letters a chat takes whole wake it under the line for several", async () => {
    const id = await app.create({ envelopes: "whole" });
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => said(isWakeMessage(lastOf(call)) ? "HANDLED" : "HI");
    letterTo(id, { text: "LETTER-N7A: one.", subject: "One" });
    letterTo(id, { text: "LETTER-N7B: two.", subject: "Two" });
    const { texts } = await wokenWith(id, "LETTER-N7A");
    const at = (/** @type {string} */ w) => texts.findIndex((t) => t.includes(w));
    assert.ok(at("LETTER-N7A") >= 0 && at("LETTER-N7A") < at("LETTER-N7B"), `both whole, in their order: ${JSON.stringify(texts)}`);
    assert.deepEqual(texts.slice(at("LETTER-N7B") + 1), [wakes.LETTERS_WAKE_LINE], "the line for several alone");
  });

  // (fails before: yes, with the row counting only the letters the wake carried open — the lead's N13)
  test("the letters a chat takes whole ride its wake from the queue, and the turn's row counts them: the page says how many came", async () => {
    const id = await app.create({ envelopes: "whole" });
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => said(isWakeMessage(lastOf(call)) ? "HANDLED" : "HI");
    letterTo(id, { text: "LETTER-N13A: one.", subject: "One" });
    letterTo(id, { text: "LETTER-N13B: two.", subject: "Two" });
    const { turn } = await wokenWith(id, "LETTER-N13A");
    assert.equal(turn.letters, 2, "both, carried whole from the queue");
    assert.equal(wokeLabel(turn), "Filament went on by itself — 2 letters came");
  });

  // (fails before: yes, with the send's `x-filament-letters` left out — the lead's N14)
  test("the person's message that carries the letters a chat took whole answers with their count, the row's", async () => {
    const id = await app.create({ envelopes: "whole" });
    assert.equal((await app.send(id, "hello")).status, 200);
    // Their Stop: no turn of Filament's own goes until their next message, which carries what came.
    const stop = await app.shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    letterTo(id, { text: "LETTER-N14A: one.", subject: "One" });
    letterTo(id, { text: "LETTER-N14B: two.", subject: "Two" });
    assert.equal(await app.queued(id), 2, "both wait whole");
    app.state.brain = () => said("HI");
    const r = await app.send(id, "go on");
    assert.equal(r.status, 200, await r.clone().text());
    await app.rests(id);
    const turn = (await app.transcript(id)).turns.at(-1);
    assert.ok(!turn.woke, "the person's turn");
    assert.ok(["LETTER-N14A", "LETTER-N14B"].every((w) => wordsOf(turn.user).includes(w)), "both whole in their message");
    assert.equal(turn.letters, 2);
    assert.equal(r.headers.get("x-filament-letters"), "2", "the page counts them as the row does");
    assert.equal(app.wakesOf("LETTER-N14").length, 0, "no wake went");
  });

  // (fails before: yes, with only another chat's letter counted as one in the queue — the lead's N22b)
  test("a sub-agent's letter and a steering fork's, which a chat takes whole, wake it as letters: the letters' line, not a report's", async () => {
    const id = await app.create({ envelopes: "whole" });
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => said(isWakeMessage(lastOf(call)) ? "HANDLED" : "HI");
    letterTo(id, { text: "LETTER-N22A: the config is done.", subject: "Done", via: "agent", from: "sa_1", sender: "your sub-agent sa_1" });
    letterTo(id, { text: "LETTER-N22B: weigh it later.", subject: "Weighed", via: "steer", from: "fork", sender: "your fork" });
    const { turn, texts } = await wokenWith(id, "LETTER-N22A");
    assert.ok(texts.some((t) => t.includes("LETTER-N22B")), "both whole");
    assert.equal(texts.at(-1), wakes.LETTERS_WAKE_LINE);
    assert.ok(!texts.includes(wakes.REPORT_WAKE_LINE), `no report's line: ${JSON.stringify(texts)}`);
    assert.equal(wokeLabel(turn), "Filament went on by itself — 2 letters came");
  });

  // (fails before: yes, with the refused end weighed as a failed one — the lead's O8c: the waker counted a failure, and
  // what came during the turn waited out WAKE_AGAIN_MS' first wait)
  test("a turn its provider refused counts no failure: a report that came during it wakes the chat at once, and no wait to try again is said", async () => {
    const id = await app.create();
    assert.equal((await app.send(id, "hello")).status, 200);
    /** @type {(number | null)[]} */
    const waits = [];
    const off = /** @type {any} */ (app.shim.app).events.subscribe("turns", (/** @type {any} */ p) => p?.type === "wake-again" && p.chainId === id && waits.push(p.wakeAgain?.at ?? null));
    try {
      app.state.brain = (call) => {
        const words = wordsOf(lastOf(call));
        if (words.includes("REFUSE THIS")) {
          app.report(id, "[Filament: t1 is done: REPORT-O8C]");
          return refused();
        }
        return said(isWakeMessage(lastOf(call)) ? "READ IT" : "HI");
      };
      await app.send(id, "REFUSE THIS");
      await app.rests(id);
      assert.equal(/** @type {any} */ ((await app.transcript(id)).turns.at(-1)).woke ?? false, false, "the refused turn is the person's");
      const { turn } = await wokenWith(id, "REPORT-O8C");
      assert.match(JSON.stringify(turn.final), /READ IT/);
    } finally {
      off();
    }
    assert.deepEqual(waits, [], "the waker never waited to try the chat again");
  });
});

// One budget for what one turn's message carries (carry-budget.js; the lead's lt_bbfca196 1(b)): what waited rides
// oldest first in half the room under the line, the oldest whole up to what the window holds, room made for it first,
// else its head and a pointer; the rest waits for the next turn, said in Filament's line, carried exactly once.
describe("a chat on Filament's loop: what waited rides within one budget", () => {
  const WINDOW = 100_000;
  /** @type {Awaited<ReturnType<typeof loopApp>>} */
  let app;
  before(async () => {
    app = await loopApp({ window: WINDOW });
  });
  after(() => app.stop());
  /** Words of about `tokens` tokens, `mark` on each line. @param {string} mark @param {number} tokens */
  const big = (mark, tokens) => Array.from({ length: Math.ceil(tokens / 11) }, (_, i) => `${mark} line ${i}: ${"abcdefghij".repeat(3)}`).join("\n");
  /** A report of the task graph's, as it tells the chat. @param {string} mark @param {number} tokens */
  const reportOf = (mark, tokens) => `[Filament: ${mark} is done]\n${big(mark, tokens)}`;
  /** A message's text blocks. @param {any} m @returns {string[]} */
  const textsOf = (m) => (Array.isArray(m?.content) ? m.content : [{ type: "text", text: String(m?.content ?? "") }]).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => String(b.text));
  /** The agent's requests, in order, the newest message of each as its text blocks. */
  const asked = () => app.up.received.filter((c) => c.kind === "anthropic" && c.body?.tools?.length).map((c) => ({ call: c, texts: textsOf(lastOf(c)) }));
  /** Which of `marks` a message carries, each by its report's first line. @param {string[]} texts @param {string[]} marks */
  const carriedIn = (texts, marks) => marks.filter((k) => texts.some((t) => t.startsWith(`[Filament: ${k} is done]`)));
  /** A report told the chat's agent while no turn runs, waking the chat or not. @param {string} id @param {string} text @param {boolean} wakes */
  const tell = (id, text, wakes) => /** @type {any} */ (app.shim.app).subagents.tell(id, { text, from: "", description: "the task graph", spends: [], wrote: false, wakes });
  /**
   * The model's reply `t`, its provider counting the request as Filament weighs it: the next composition stands on
   * that count (compose.js `countedHistory`). @param {any} call @param {string} t
   */
  const counted = (call, t) => anthropicReply("", { model: "brain-model", stop: "end_turn", blocks: [{ type: "text", text: t }], usage: { input_tokens: estimateBodyTokens(call.body, "request"), output_tokens: 7 } });
  /** Filament makes room at the line by itself, with no card. */
  const AUTO = { context: { compaction: { mode: "auto" } } };

  // The loop's request holds about 16,000 tokens before any message, its line at 85,000 of the 100,000 window. A report
  // here weighs about 19,700: two pass the first message's budget (about 34,000), and each turn's history leaves less.

  // (fails before: yes — one wake carried every report that waited, whatever it weighed)
  test("three reports past its budget: each wake carries the oldest that fit, says in Filament's line what waits, and the next wake carries it — each once, in order", async () => {
    const id = await app.create();
    app.state.brain = (call) => counted(call, "HI");
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => counted(call, "HANDLED");
    const from = asked().length;
    for (const k of ["KA", "KB", "KC"]) tell(id, reportOf(k, 17_000), true);
    await until(() => (app.wakesOf("KC line 0:").length ? true : null), "the wake that carries the third", { timeoutMs: 30_000 });
    await app.rests(id);
    const lasts = asked().slice(from).map((a) => a.texts);
    assert.equal(lasts.length, 3, "a wake each");
    assert.deepEqual(lasts.map((t) => carriedIn(t, ["KA", "KB", "KC"])), [["KA"], ["KB"], ["KC"]], "oldest first, each once");
    assert.equal(lasts[0].at(-2), "[Filament: 2 more reports wait; your next turn carries them.]");
    assert.equal(lasts[1].at(-2), "[Filament: 1 more report waits; your next turn carries it.]");
    assert.ok(!lasts[2].some((t) => /more reports? wait/.test(t)), "nothing waits after the last");
    assert.ok(lasts.every((t) => t.at(-1) === wakes.REPORT_WAKE_LINE), "the wake's own line last");
    assert.ok(!lasts[2].some((t) => t.includes("more characters of this answer")), "the last rides whole past its budget: the window holds it");
    assert.equal(await app.queued(id), 0);
  });

  // (fails before: yes — the same; and nothing said when a report waited past a turn)
  test("a restart between turns keeps what the budget left: the person's next message carries it, Filament's line ahead of their words, nothing twice", async () => {
    const id = await app.create();
    app.state.brain = (call) => counted(call, "HI");
    for (const k of ["PA", "PB", "PC"]) tell(id, reportOf(k, 17_000), false);
    const from = asked().length;
    assert.equal((await app.send(id, "first")).status, 200);
    assert.equal(await app.queued(id), 2, "two wait");
    const owedNow = () => /** @type {any} */ (app.shim.app).subagents.peekQueued(id).map((/** @type {any} */ d) => [d.owed, d.at]);
    const kept = owedNow();
    assert.ok(kept.every(([owed, at]) => owed === true && at > 0), JSON.stringify(kept));
    await app.restart();
    assert.equal(await app.queued(id), 2, "and still wait after the restart");
    assert.deepEqual(owedNow(), kept, "owed, and when each came, as kept");
    assert.equal((await app.send(id, "second")).status, 200);
    assert.equal((await app.send(id, "third")).status, 200);
    const lasts = asked().slice(from).map((a) => a.texts);
    assert.deepEqual(lasts.map((t) => carriedIn(t, ["PA", "PB", "PC"])), [["PA"], ["PB"], ["PC"]], "oldest first, each once");
    assert.deepEqual(lasts.map((t) => t.slice(-2)), [
      ["[Filament: 2 more reports wait; your next turn carries them.]", "first"],
      ["[Filament: 1 more report waits; your next turn carries it.]", "second"],
      [`[Filament: PC is done]\n${big("PC", 17_000)}`, "third"],
    ]);
    assert.equal(await app.queued(id), 0);
  });

  // (fails before: yes — one wake opened every letter that waited, whatever they weighed)
  test("three letters past its budget: a wake opens the oldest that fit, the rest stay sealed owing their wake, and the next wakes open them — each once", async () => {
    const id = await app.create();
    app.state.brain = (call) => counted(call, "HI");
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => counted(call, "HANDLED");
    const from = asked().length;
    for (const k of ["LA", "LB", "LC"]) /** @type {any} */ (app.shim.app).subagents.letter(id, { text: big(k, 17_000), subject: k, from: "chat-b", description: "Chat B", sender: 'the chat "B"' });
    await until(() => (app.wakesOf("LC line 0:").length ? true : null), "the wake that opens the third", { timeoutMs: 30_000 });
    await app.rests(id);
    const lasts = asked().slice(from).map((a) => a.texts);
    const opened = (/** @type {string[]} */ t, /** @type {string} */ k) => t.some((x) => /^\[Filament: envelope \d+, opened/.test(x) && x.includes(`${k} line 0:`));
    assert.deepEqual(lasts.map((t) => ["LA", "LB", "LC"].filter((k) => opened(t, k))), [["LA"], ["LB"], ["LC"]], "oldest first, each once");
    assert.deepEqual(lasts.map((t) => t.slice(-2)), [
      ["[Filament: 2 more letters wait; your next turn carries them.]", wakes.LETTER_WAKE_LINE],
      ["[Filament: 1 more letter waits; your next turn carries it.]", wakes.LETTER_WAKE_LINE],
      [lasts[2].at(-2), wakes.LETTER_WAKE_LINE],
    ], "said once, in Filament's line: no list of them as sealed, no reminder at the turn's end");
    assert.ok(opened([lasts[2].at(-2) || ""], "LC"), "nothing waits after the last");
    assert.equal((await (await app.shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json()).envelopes.length, 0, "none left sealed");
  });

  // (fails before: yes — the letters a wake opened went ahead of the queue, whenever each came)
  test("what came first rides first, a report ahead of a letter after it; Filament's line names each kind that waits", async () => {
    const id = await app.create();
    app.state.brain = (call) => counted(call, "HI");
    assert.equal((await app.send(id, "hello")).status, 200);
    app.state.brain = (call) => counted(call, "HANDLED");
    const from = asked().length;
    tell(id, reportOf("RA", 17_000), false);
    tell(id, reportOf("RB", 17_000), false);
    await sleep(20);
    /** @type {any} */ (app.shim.app).subagents.letter(id, { text: big("LZ", 17_000), subject: "LZ", from: "chat-b", description: "Chat B", sender: 'the chat "B"' });
    await until(() => (app.wakesOf("LZ line 0:").length ? true : null), "the wake that opens the letter", { timeoutMs: 30_000 });
    await app.rests(id);
    const [first] = asked().slice(from).map((a) => a.texts);
    assert.deepEqual(carriedIn(first, ["RA", "RB"]), ["RA"], "the oldest");
    assert.ok(!first.some((x) => x.includes("LZ line 0:")), "the letter waits behind the report");
    assert.equal(first.at(-2), "[Filament: 1 more letter and 1 report wait; your next turn carries them.]");
  });

  // (fails before: yes — the same: an item the window could not hold went whole, though nothing made room for it)
  test("a report the window holds only once the history gives way, where no way gives room: its head and Filament's pointer, after the line tried", async () => {
    const id = await app.create({}, { context: { compaction: { mode: "auto", method: "fold" } } });
    app.state.brain = (call) => counted(call, "HI");
    assert.equal((await app.send(id, big("F1", 20_000))).status, 200);
    assert.equal((await app.send(id, big("F2", 20_000))).status, 200);
    tell(id, reportOf("NOROOM", 43_000), false);
    const from = asked().length;
    assert.equal((await app.send(id, "go")).status, 200);
    const last = asked().slice(from).at(-1);
    const carried = last?.texts.find((t) => t.startsWith("[Filament: NOROOM is done]")) || "";
    assert.match(carried, /\n…\[Filament: [\d,]+ more characters of this answer \([\d,]+ in all\) are kept whole; filament_recall/, "the fold keeps the person's words: no room, so it is paged");
    assert.ok(wordsOf(last?.call.body.messages).includes("F1 line 500:"), "the history as it stands");
    assert.equal(await app.queued(id), 0);
  });

  // (fails before: yes — a report the window could not hold went whole, and the request failed at its provider)
  test("a report past what the window can hold rides as its head and Filament's pointer to it whole, kept for the chat", async () => {
    const id = await app.create({}, AUTO);
    app.state.brain = (call) => counted(call, "HI");
    const text = reportOf("HUGE", 80_000);
    tell(id, text, false);
    const from = asked().length;
    assert.equal((await app.send(id, "go")).status, 200);
    const [carried] = asked().slice(from).map((a) => a.texts.find((t) => t.startsWith("[Filament: HUGE is done]")) || "");
    const pointer = carried.match(/\n…\[Filament: [\d,]+ more characters of this answer \([\d,]+ in all\) are kept whole; filament_recall\(\{ result: "r:([0-9a-f]{8})", from: (\d+) \}\) reads on from here, a part at a time\]$/);
    assert.ok(pointer, carried.slice(-300));
    assert.equal(text.slice(0, Number(pointer[2])), carried.slice(0, Number(pointer[2])), "its head, byte for byte");
    assert.equal(await /** @type {any} */ (app.shim.app).memory.results.get(`chain:${id}`, pointer[1]), text, "kept whole for its pointer");
    assert.equal(await app.queued(id), 0, "carried, not dropped");
  });

  // (fails before: yes — the same)
  test("a report bigger than the room under the line but within the window's room rides whole", async () => {
    const id = await app.create({}, AUTO);
    app.state.brain = (call) => counted(call, "HI");
    tell(id, reportOf("WIDE", 62_000), false);
    const from = asked().length;
    assert.equal((await app.send(id, "go")).status, 200);
    const texts = asked().slice(from).at(-1)?.texts || [];
    assert.equal(texts.find((t) => t.startsWith("[Filament: WIDE is done]")), reportOf("WIDE", 62_000), "whole");
    assert.equal(await app.queued(id), 0);
  });

  // (fails before: yes — the same)
  test("a report the window holds only once the history gives way: the line makes room first, then it rides whole", async () => {
    const id = await app.create({}, AUTO);
    app.state.brain = (call) => counted(call, "HI");
    assert.equal((await app.send(id, big("H1", 20_000))).status, 200);
    assert.equal((await app.send(id, big("H2", 20_000))).status, 200);
    tell(id, reportOf("ROOM", 43_000), false);
    const from = asked().length;
    assert.equal((await app.send(id, "go")).status, 200);
    const last = asked().slice(from).at(-1);
    assert.equal(last?.texts.find((t) => t.startsWith("[Filament: ROOM is done]")), reportOf("ROOM", 43_000), "whole");
    assert.equal(last?.texts.at(-1), "go");
    assert.equal(/** @type {any} */ (app.shim.app).memory.archive.getCompactions(id).length, 1, "room was made first");
    assert.ok(!wordsOf(last?.call.body.messages).includes("H1 line 500:"), "the history gave way before it went");
  });
});

// What the loop itself takes as it builds a turn's first request (agent/turn.js `shellNews`, `fileNews`): the ends that
// came for its agent since the sessions service told its own, and the files it read that changed since. A first request
// no reply comes to — a usage wall, a sign-in, a 4xx — told the model nothing: the ends wait again, and no sighting moved.
describe("a chat on Filament's loop: what the loop took for a first request that fails", () => {
  /** @type {Awaited<ReturnType<typeof loopApp>>} */
  let app;
  before(async () => {
    app = await loopApp();
  });
  after(() => app.stop());
  /** The agent's requests whose newest message says `mark`. @param {string} mark */
  const requestsOf = (mark) => app.up.received.filter((c) => c.kind === "anthropic" && c.body?.tools?.length && wordsOf(lastOf(c)).includes(mark));

  // (fails before: yes — the loop took the end as told while it built the request, the request was refused, the failed
  // turn left the model's history, and no later turn carried the end: the agent never heard its command ended)
  test("a command's end that came between the service's telling and the loop's first request waits again, untold, and the next message carries it — once", async () => {
    const id = await app.create();
    const owner = { session: id, agent: null };
    let came = false;
    // The loop reads this machine as the chat's first turn starts: after the service told what waited, before the loop
    // builds its first request.
    app.state.environment = async (root) => {
      if (!came) {
        came = true;
        hands.tellLater(owner, { id: `bg_${id}`, command: "npm run build", code: 0, text: "[Filament: background shell END-IN-THE-GAP exited with code 0]" }, { wake: false });
      }
      return TEST_ENVIRONMENT(root);
    };
    try {
      app.state.brain = () => NOT_NOW;
      const failed = await app.send(id, "first message");
      assert.ok(failed.status >= 400, `the turn failed: HTTP ${failed.status}`);
      await app.rests(id);
      assert.equal(came, true);
      assert.equal(requestsOf("first message").length, 1, "one request, refused");
      assert.ok(wordsOf(lastOf(requestsOf("first message")[0])).includes("END-IN-THE-GAP"), "the refused request carried the end");
      assert.deepEqual(hands.untoldOf(id).map((x) => x.id), [`bg_${id}`], "no reply came to it: the end waits again, untold");
    } finally {
      app.state.environment = TEST_ENVIRONMENT;
    }
    app.state.brain = () => said("HI");
    const r = await app.send(id, "second message");
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal(wordsOf(lastOf(requestsOf("second message")[0])).split("END-IN-THE-GAP").length - 1, 1, "the next message's request carries it once");
    assert.deepEqual(hands.untoldOf(id), [], "told now");
    // A reply came to that request: the end is told, and nothing brings it back.
    const again = await app.send(id, "third message");
    assert.equal(again.status, 200, await again.clone().text());
    assert.equal(wordsOf(requestsOf("third message")[0].body.messages).split("END-IN-THE-GAP").length - 1, 1, "once in the history, never a second time");
    assert.deepEqual(hands.untoldOf(id), []);
  });

  // (fails before: yes — the same: the end the loop took was gone with a turn the person stopped before its model answered,
  // whose kept message holds only what the service put on it)
  test("the person stops the turn before its model answers: the end the loop took waits again for their next message; a come-back's note it took goes with their Stop", async () => {
    const id = await app.create();
    const owner = { session: id, agent: null };
    const reached = gate();
    const go = gate();
    let came = false;
    app.state.environment = async (root) => {
      if (!came) {
        came = true;
        hands.tellLater(owner, { id: `bg_${id}`, command: "npm test", code: 1, text: "[Filament: background shell END-BEFORE-STOP exited with code 1]" }, { wake: false });
        hands.tellLater(owner, { id: `cb_${id}`, command: "", code: null, kind: "wake", text: "[Filament: the time you set has come. Your note: NOTE-BEFORE-STOP]" }, { wake: false });
      }
      return TEST_ENVIRONMENT(root);
    };
    try {
      app.state.brain = async () => {
        reached.open();
        await go.promise;
        return said("TOO LATE");
      };
      const sent = app.send(id, "seventh message").then((r) => r.text()).catch(() => "");
      await reached.promise;
      assert.ok(wordsOf(lastOf(requestsOf("seventh message")[0])).includes("END-BEFORE-STOP"), "the request carried the end");
      const stop = await app.shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
      assert.equal(stop.status, 200, await stop.clone().text());
      await app.rests(id);
      go.open();
      await sent;
      assert.deepEqual(hands.untoldOf(id).map((x) => x.id), [`bg_${id}`], "the end waits again; the come-back's note went with their Stop");
    } finally {
      go.open();
      app.state.environment = TEST_ENVIRONMENT;
    }
    app.state.brain = () => said("HI");
    const r = await app.send(id, "eighth message");
    assert.equal(r.status, 200, await r.clone().text());
    const heard = wordsOf(requestsOf("eighth message")[0].body.messages);
    assert.deepEqual(["END-BEFORE-STOP", "NOTE-BEFORE-STOP"].map((w) => heard.split(w).length - 1), [1, 0], "their next message's request holds the end once, and no note");
    assert.deepEqual(hands.untoldOf(id), [], "told now");
  });

  // (fails before: yes — the loop moved the file's sighting as it built the request: the refused request was the only
  // one that named the change, and the agent's next write of the file went over the person's edit unasked)
  test("a file the agent read that changed since: a first request that fails moves no sighting, and the next turn's request says the change", async () => {
    const id = await app.create();
    app.state.brain = (call) =>
      wordsOf(lastOf(call)).includes("tool_result") ? said("READ") : anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [{ type: "tool_use", id: "r1", name: "read", input: { path: "note.txt" } }], usage: { input_tokens: 30, output_tokens: 7 } });
    const read = await app.send(id, "read the note");
    assert.equal(read.status, 200, await read.clone().text());
    writeFileSync(join(app.root, "note.txt"), "a note, CHANGED-BY-HAND\n");
    try {
      app.state.brain = () => NOT_NOW;
      const failed = await app.send(id, "fourth message");
      assert.ok(failed.status >= 400, `the turn failed: HTTP ${failed.status}`);
      await app.rests(id);
      assert.ok(wordsOf(lastOf(requestsOf("fourth message")[0])).includes("CHANGED-BY-HAND"), "the refused request named the change");
      app.state.brain = () => said("HI");
      const r = await app.send(id, "fifth message");
      assert.equal(r.status, 200, await r.clone().text());
      const heard = wordsOf(lastOf(requestsOf("fifth message")[0]));
      assert.ok(heard.includes("you read changed since") && heard.includes("CHANGED-BY-HAND"), `the next turn's request says the change: ${heard}`);
      // A reply came to that one: the change is told, and the turn after says none.
      const after = await app.send(id, "sixth message");
      assert.equal(after.status, 200, await after.clone().text());
      assert.equal(wordsOf(lastOf(requestsOf("sixth message")[0])).includes("you read changed since"), false, "told once");
    } finally {
      writeFileSync(join(app.root, "note.txt"), "a note\n");
    }
  });
});

describe("a chat on a coding agent: a wake's turn that fails", () => {
  const AGAIN = [400, 800, 1200];
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-wake-back-agent-"));
  const projDir = join(root, "project");
  /** The session methods the slow agent is sent, and the prompts, a line each. */
  const slowCalls = join(root, "slow-calls.jsonl");
  const slowPrompts = join(root, "slow-prompts.jsonl");
  const linesOf = (/** @type {string} */ file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  before(async () => {
    mkdirSync(projDir);
    /** @param {Record<string, string>} env */
    const acp = (env) => ({ command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", ...env }, cwdDefault: projDir, permissions: "allow-all", hints: false });
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "claude", name: "claude", type: "acp", acp: acp({}) },
          // An agent that takes a while to open a session, so a Stop can come before any prompt of the turn.
          { id: "slow", name: "slow", type: "acp", acp: acp({ FAKE_ACP_LOG: slowPrompts, FAKE_ACP_CALLS: slowCalls, FAKE_ACP_SLOW_NEW_MS: "1500" }) },
        ];
        cfg.routes = [
          { match: "claude/*", upstream: "claude", upstreamModel: "{1}", enabled: true },
          { match: "slow/*", upstream: "slow", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
      overrides: { wakeAgainMs: AGAIN },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });
  const at = (/** @type {string} */ id) => `/api/sessions/${encodeURIComponent(id)}`;
  /** @param {string} id */
  const transcript = async (id) => /** @type {any} */ (await (await shim.api(`${at(id)}/transcript`)).json());

  // (fails before: yes — the coding agents' turns take the same path: the report left the queue before the agent was
  // prompted, its failed prompt left Filament's copy of the chat, and nothing carried it again)
  test("the agent fails the wake's prompt before it does anything: the report waits again, and the try that follows carries it — one turn of the chat, read once", async () => {
    const s = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "claude/haiku", preset: "plain" } });
    assert.equal(s.status, 200, await s.clone().text());
    const id = String((await s.json()).id);
    // `~failsecond`: the agent's session fails its next prompt, overloaded, before any output (fixtures/fake-acp-agent.mjs).
    const first = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "~failsecond hello", stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    const app = /** @type {any} */ (shim.app);
    app.subagents.tell(id, { text: "[Filament: t1 is done: REPORT-ACP]", from: "", description: "the task graph", spends: [], wrote: false, wakes: true });
    // The failed prompt's turn: the chat's second, open, with no work — out of the history.
    const failed = await until(async () => {
      const t = await transcript(id);
      return (t.turns || []).length >= 2 && !app.sessions.running().includes(id) ? t.turns.at(-1) : null;
    }, "the wake's turn to fail", { timeoutMs: 30_000 });
    assert.deepEqual([failed.woke, !!failed.final, (failed.work || []).length], [true, false, 0], "the agent did nothing in it");
    assert.equal(app.subagents.queued(id), 1, "the report waits again, untold");
    const tr = await until(async () => {
      const t = await transcript(id);
      return (t.turns || []).some((/** @type {any} */ x) => x.woke && x.final) ? t : null;
    }, "the try's turn to answer", { timeoutMs: 30_000 });
    const carried = tr.turns.filter((/** @type {any} */ t) => JSON.stringify(t.user).includes("REPORT-ACP") && t.final);
    assert.deepEqual(carried.map((/** @type {any} */ t) => t.woke), [true], "one answered turn of the chat holds the report, Filament's own");
    assert.equal(app.subagents.queued(id), 0, "nothing waits any more");
  });

  // (fails before: yes — the lead's carry budget (lt_bbfca196 1(b)): one message carried all that waited, whatever it weighed)
  test("Claude Code: what waits past one message's budget rides the next message, Filament's line ahead of the person's words saying so", async () => {
    const s = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "claude/haiku", preset: "plain", settings: { context: { compaction: { thresholdPercent: 10 } } } } });
    assert.equal(s.status, 200, await s.clone().text());
    const id = String((await s.json()).id);
    const app = /** @type {any} */ (shim.app);
    const big = (/** @type {string} */ k) => `[Filament: ${k} is done]\n${Array.from({ length: 600 }, (_, i) => `${k} line ${i}: ${"abcdefghij".repeat(3)}`).join("\n")}`;
    for (const k of ["CA", "CB"]) app.subagents.tell(id, { text: big(k), from: "", description: "the task graph", spends: [], wrote: false, wakes: false });
    const send = (/** @type {string} */ content) => shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: false } });
    const first = await send("first");
    assert.equal(first.status, 200, await first.clone().text());
    assert.equal(app.subagents.queued(id), 1, "one waits");
    const second = await send("second");
    assert.equal(second.status, 200, await second.clone().text());
    const textsOf = (/** @type {any} */ t) => (t.user.content || []).filter((/** @type {any} */ b) => b.type === "text").map((/** @type {any} */ b) => String(b.text));
    const [one, two] = (await transcript(id)).turns.slice(-2).map(textsOf);
    assert.deepEqual(one.slice(-3), [big("CA"), "[Filament: 1 more report waits; your next turn carries it.]", "first"]);
    assert.deepEqual(two.slice(-2), [big("CB"), "second"]);
    assert.equal(app.subagents.queued(id), 0);
  });

  // (fails before: no — as on the loop: a turn the person stops stays in the history with what it carried)
  test("the person stops the wake's turn while the agent works on it: the history keeps the turn and what it carried, nothing goes back, and the chat is not woken again", async () => {
    const s = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "claude/haiku", preset: "plain" } });
    assert.equal(s.status, 200, await s.clone().text());
    const id = String((await s.json()).id);
    const first = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "hello", stream: false } });
    assert.equal(first.status, 200, await first.clone().text());
    const app = /** @type {any} */ (shim.app);
    hands.tellLater({ session: id, agent: null }, { id: `cb_${id}`, command: "", code: null, kind: "wake", text: "[Filament: the time you set has come. Your note: NOTE-STOP]" });
    // `~waitfor <file>`: the agent's prompt waits for a file that never comes, until it is cancelled.
    app.subagents.tell(id, { text: `[Filament: t1 is done: REPORT-STOP ~waitfor ${join(root, "never")}]`, from: "", description: "the task graph", spends: [], wrote: false, wakes: true });
    await until(() => (app.sessions.running().includes(id) ? true : null), "the wake's turn", { timeoutMs: 20_000 });
    await sleep(500);
    const stop = await shim.api(`${at(id)}/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    await until(() => (app.sessions.running().includes(id) ? null : true), "the turn to end", { timeoutMs: 20_000 });
    const turns = (await transcript(id)).turns;
    const stopped = turns.at(-1);
    assert.deepEqual([turns.length, stopped.woke, !!stopped.stopped, !!stopped.final], [2, true, true, true], "the stopped turn is kept, Filament's line its reply");
    assert.ok(["REPORT-STOP", "NOTE-STOP"].every((w) => JSON.stringify(stopped.user).includes(w)), "with what it carried");
    assert.deepEqual([app.subagents.queued(id), hands.untoldOf(id)], [0, []], "nothing goes back");
    await sleep(AGAIN[0] + 1000);
    assert.equal((await transcript(id)).turns.length, 2, "a turn the person stopped is not tried again");
  });

  // (fails before: no — a Stop that comes before the agent was prompted keeps the turn too, Filament's line its reply:
  // the agent never read what it carried, and this pins that its next prompt brings it)
  test("their Stop comes while the agent's session is still being readied: the history keeps the turn and what it carried, the chat is not woken again, and the agent reads the report with their next message — once", async () => {
    const s = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "slow/haiku", preset: "plain" } });
    assert.equal(s.status, 200, await s.clone().text());
    const id = String((await s.json()).id);
    const app = /** @type {any} */ (shim.app);
    hands.tellLater({ session: id, agent: null }, { id: `cb_${id}`, command: "", code: null, kind: "wake", text: "[Filament: the time you set has come. Your note: NOTE-EARLY]" });
    app.subagents.tell(id, { text: "[Filament: t1 is done: REPORT-EARLY]", from: "", description: "the task graph", spends: [], wrote: false, wakes: true });
    await until(() => (linesOf(slowCalls).some((c) => c.method === "session/new") ? true : null), "the agent to be readying the session", { timeoutMs: 20_000 });
    const stop = await shim.api(`${at(id)}/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    assert.equal((await stop.json()).stopped, "cancelled", "no run yet: the session's stop cancels the turn");
    await until(() => (app.sessions.running().includes(id) ? null : true), "the turn to end", { timeoutMs: 20_000 });
    const stopped = (await transcript(id)).turns.at(-1);
    assert.deepEqual([stopped.woke, !!stopped.final, JSON.stringify(stopped.user).includes("REPORT-EARLY")], [true, true, true], "the stopped turn is kept, Filament's line its reply, with what it carried");
    assert.deepEqual([app.subagents.queued(id), hands.untoldOf(id)], [0, []], "nothing goes back");
    await sleep(AGAIN[0] + 1000);
    assert.deepEqual([(await transcript(id)).turns.length, linesOf(slowPrompts).length], [1, 0], "a turn the person stopped is not tried again: the agent was sent no prompt");
    const next = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "go on", stream: false } });
    assert.equal(next.status, 200, await next.clone().text());
    const sent = linesOf(slowPrompts).map((p) => String(p.text));
    assert.deepEqual([sent.length, sent.join("\n").split("REPORT-EARLY").length - 1], [1, 1], `the agent's one prompt holds the report once: ${sent.join("\n---\n")}`);
  });
});

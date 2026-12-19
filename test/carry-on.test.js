// @ts-check
// One order for what a chat carries into a reader's session where nobody is asked (app/sessions/switch-question.js
// `carryOn`; the lead's X12 B, B6, Q1 and Q2): the way the switch's card recommends, its room made first, struck where it
// could not be made, the next taken. Filament pays for at most one summary per transfer by itself: after one that was paid
// for and failed, or one the person stopped, no other summary is made — the fold where it fits, else the copy as it
// stands or the smallest form. Each case counts the ways made: a summary nobody may pay for is never asked for.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { carryOn, lineRoomBy, nextMoveOf } from "../src/app/sessions/switch-question.js";

const WARM = { state: "warm", idleMs: 1000, ttlMs: 300_000, leftMs: 299_000 };
/** Into Filament's loop: the copy past m2's line, the handoff by m warm, the side model's summary, a fold past the instant line that fits. */
const LOOP = { loop: true, to: { name: "m2" }, usable: 10_000, held: 12_000, handoff: { way: "summary", by: "m", cache: WARM }, side: { way: "side", by: "side-1", cache: null }, fold: { after: 6000, turns: 2, instant: false } };
/** Into a coding agent's fresh session: Folded fits, Whole does not. */
const AGENT = { loop: false, to: { name: "Codex" }, usable: 10_000, suggested: "fold", handoff: { way: "summary", by: "m", cache: WARM }, side: { way: "side", by: "side-1", cache: null }, fold: null };
const FORMS = { plain: { tokens: 20_000, fixed: 0 }, "fold+2": { tokens: 12_000, fixed: 0 }, fold: { tokens: 8000, fixed: 0 }, words: { tokens: 3000, fixed: 0 } };

/**
 * `carryOn` with the ways made answered from `answers`, in order of the way asked: each way's answer, or true.
 * @param {any} q @param {Record<string, any>} answers @param {{ forms?: any, stops?: boolean, struck?: any[] }} [o]
 */
const run = async (q, answers, { forms = null, stops = false, struck = [] } = {}) => {
  /** @type {string[]} */
  const made = [];
  /** @type {string[]} */
  const chose = [];
  /** @type {string[]} */
  const said = [];
  const went = await carryOn(q, {
    forms, noun: "switch", to: String(q.to.name), struck, chose, stops,
    said: (w) => said.push(w),
    make: async (way) => {
      made.push(way);
      return way in answers ? answers[way] : true;
    },
  });
  return { went, made, chose, said, struck };
};

describe("carryOn: one order, one paid summary per transfer", () => {
  // (fails before: yes — the lead's Q1: after a paid handoff failed, the side model's summary was the next way, a second
  // paid summary nobody chose; or the transfer's error card stopped the message)
  test("a paid handoff that failed strikes the side model's summary with its words, and the fold that fits goes, no other call", async () => {
    const r = await run(LOOP, { handoff: { why: "writer refused", paid: true } });
    assert.deepEqual(r.made, ["handoff", "fold"], "never the side model's");
    assert.deepEqual(r.went, { made: "fold" });
    assert.deepEqual(r.struck, [
      { way: "handoff", by: "a summary by m", why: "writer refused" },
      { way: "side", by: "a summary by side-1", why: "a summary was already attempted for this switch" },
    ]);
    assert.deepEqual(r.chose, ["asked: a summary by m first could not be made (writer refused)", "asked: a summary by side-1 was not made: a summary was already attempted for this switch"]);
    assert.deepEqual(r.said, ["the switch to m2 went from Filament's instant fold"]);
  });

  test("paid and failed with nothing to fold: the copy goes as it stands, its line's room left to the card or a fold", async () => {
    const r = await run({ ...LOOP, fold: null }, { handoff: { why: "empty summary", paid: true } });
    assert.deepEqual([r.made, r.went], [["handoff"], { sent: true }]);
    assert.deepEqual(r.struck.map((s) => s.way), ["handoff", "side"]);
  });

  test("into a coding agent: paid and failed, the fullest form that fits; none fits, the smallest", async () => {
    const fits = await run(AGENT, { handoff: { why: "writer refused", paid: true } }, { forms: FORMS });
    assert.deepEqual([fits.made, fits.went], [["handoff"], { carry: "fold" }]);
    assert.deepEqual(fits.said, ["Codex's fresh session carries the chat as Folded"]);
    const tight = await run(AGENT, { handoff: { why: "writer refused", paid: true } }, { forms: { ...FORMS, fold: { tokens: 11_000, fixed: 0 }, words: { tokens: 10_500, fixed: 0 } } });
    assert.deepEqual([tight.made, tight.went], [["handoff"], { carry: "words" }], "no side summary: the smallest form");
  });

  // (fails before: yes — g5's S4: back on Claude Code, whose session of the chat was still up, the note said its "fresh
  // session carries the chat as Folded" while it went on in the session it had, handed the turns it missed)
  test("into a coding agent that still has its session: the note says it goes on in it, handed the turns it missed", async () => {
    const r = await run({ ...AGENT, resumes: true, handoff: null, side: null }, {}, { forms: FORMS });
    assert.deepEqual([r.made, r.went], [[], { carry: "fold" }]);
    assert.deepEqual(r.said, ["Codex goes on in its session, handed the turns it missed as Folded"]);
  });

  // (fails before: no — it pins Q1's other half: a handoff that never ran a paid pass leaves the side model's the next way)
  test("a handoff that could not start, nothing paid, leaves the side model's summary the next way", async () => {
    const r = await run({ ...LOOP, fold: null }, { handoff: { why: "no route reaches m", paid: false } });
    assert.deepEqual([r.made, r.went], [["handoff", "side"], { made: "side" }]);
    assert.deepEqual(r.struck, [{ way: "handoff", by: "a summary by m", why: "no route reaches m" }]);
  });

  // (fails before: yes — the lead's Q2: a Stop struck the fold with the summaries, and the copy went as it stood)
  test("the person's Stop: the fold where it fits, with no call; where none does, the copy as it stands, room the card's", async () => {
    const fits = await run(LOOP, { handoff: "stopped" });
    assert.deepEqual([fits.made, fits.went], [["handoff", "fold"], { made: "fold" }]);
    assert.deepEqual(fits.struck.map((s) => [s.way, s.why]), [["handoff", "stopped"], ["side", "Stop was pressed on the way before it"]]);
    assert.deepEqual(fits.chose[0], "asked: a summary by m first was stopped");
    const none = await run({ ...LOOP, fold: { ...LOOP.fold, after: 11_000 } }, { handoff: "stopped" });
    assert.deepEqual([none.made, none.went], [["handoff"], { sent: true }], "a fold that does not fit is not made");
    const agent = await run(AGENT, { handoff: "stopped" }, { forms: FORMS });
    assert.deepEqual([agent.made, agent.went], [["handoff"], { carry: "fold" }], "into an agent, the fullest form that fits goes as is");
    const stoppedFold = await run({ ...LOOP, handoff: null, fold: { ...LOOP.fold, instant: true } }, { fold: "stopped" });
    assert.deepEqual([stoppedFold.made, stoppedFold.went], [["fold"], { sent: true }], "a stopped fold is not made again, nor any summary");
  });

  test("a move's Stop ends it: no turn goes on", async () => {
    const r = await run(LOOP, { handoff: "stopped" }, { stops: true });
    assert.deepEqual([r.made, r.went], [["handoff"], "stopped"]);
  });

  // The owner's order of 12-19: the summary from the warm cache before the instant fold.
  test("within the instant line the warm summary goes first, else the fold, with no summary asked; nobody waiting ends it", async () => {
    const instant = { ...LOOP.fold, instant: true };
    const warm = await run({ ...LOOP, fold: instant }, {});
    assert.deepEqual([warm.made, warm.went], [["handoff"], { made: "handoff" }]);
    const r = await run({ ...LOOP, handoff: null, fold: instant }, {});
    assert.deepEqual([r.made, r.went], [["fold"], { made: "fold" }]);
    const gone = await run(LOOP, { handoff: null });
    assert.deepEqual([gone.made, gone.went], [["handoff"], null]);
  });

  // (fails before: yes — after a summary was attempted no room was made at the line at all: a move's turn was refused
  // past it, and no turn went on)
  test("at the line after a summary was attempted: the card's for the person, a fold for a turn nobody attends", () => {
    assert.equal(lineRoomBy({ attempted: false, attended: true }), "method");
    assert.equal(lineRoomBy({ attempted: false, attended: false }), "method");
    assert.equal(lineRoomBy({ attempted: true, attended: true }), null);
    assert.equal(lineRoomBy({ attempted: true, attended: false }), "fold");
  });

  test("ways struck before it are none from the start: a way the person chose that could not be made", async () => {
    const struck = [{ way: "handoff", by: "a summary by the model that answered last", why: "writer refused" }];
    const r = await run(LOOP, {}, { struck });
    assert.deepEqual([r.made, r.went], [["side"], { made: "side" }], "the warm handoff, struck, is not made: the side model's summary goes before a fold past the instant line");
  });
});

// The lead's X12 D2 (T24): the move the meter says beside its figure is the one `carryOn` takes first.
describe("nextMoveOf: the move the next turn makes, as the meter says it", () => {
  const from = { name: "m" };
  /** The forms' weights, as the server's sweep types them. */
  const forms = /** @type {any} */ (FORMS);
  test("the way switchPick takes, its writer where a summary, and what the new session starts with in its window", async () => {
    const loop = { ...LOOP, from, window: 20_000 };
    assert.deepEqual(nextMoveOf(/** @type {any} */ (loop), null, false), { from: "m", to: "m2", loop: true, fromAgent: false, way: "handoff", by: "m", starts: null, window: 20_000, usable: 10_000 });
    const cold = { ...loop, handoff: null };
    assert.deepEqual([nextMoveOf(/** @type {any} */ (cold), null, false).way, nextMoveOf(/** @type {any} */ (cold), null, false).starts], ["side", null], "the side model's summary before a fold past the instant line");
    const unfolded = { ...cold, side: null };
    assert.deepEqual([nextMoveOf(/** @type {any} */ (unfolded), null, false).way, nextMoveOf(/** @type {any} */ (unfolded), null, false).starts], ["fold", 6000], "the fold: what the copy weighs after it");
    assert.deepEqual([nextMoveOf(/** @type {any} */ ({ ...cold, fold: null }), null, false).by], ["side-1"]);
    const none = { ...cold, fold: null, side: null };
    assert.deepEqual([nextMoveOf(/** @type {any} */ (none), null, false).way, nextMoveOf(/** @type {any} */ (none), null, false).starts], ["send", 12_000], "as it stands: what it weighs");
    const agent = { ...AGENT, from, window: 20_000, own: 1000, handoff: null };
    assert.deepEqual([nextMoveOf(/** @type {any} */ (agent), forms, true).way, nextMoveOf(/** @type {any} */ (agent), forms, true).starts], ["side", null], "the side model's summary before a form past the instant line");
    const agentForm = { ...agent, side: null };
    assert.deepEqual([nextMoveOf(/** @type {any} */ (agentForm), forms, true).way, nextMoveOf(/** @type {any} */ (agentForm), forms, true).starts], ["fold", 9000], "the form, with the agent's own prompt and tools");
    assert.deepEqual(nextMoveOf(/** @type {any} */ ({ ...agent, resumes: true }), forms, true).way, "resume");
    assert.equal(nextMoveOf(/** @type {any} */ ({ ...agent, resumes: true }), forms, true).starts, null, "the turns it missed are not weighed");
    // The way is carryOn's first: the two never part.
    for (const [q, weighed] of /** @type {[any, any][]} */ ([[loop, null], [cold, null], [unfolded, null], [none, null], [agent, forms], [agentForm, forms]])) {
      const r = await run(q, {}, { forms: weighed });
      const went = /** @type {any} */ (r.went);
      assert.equal(nextMoveOf(q, weighed, false).way, r.made[0] ?? (went.sent ? "send" : went.carry), JSON.stringify(q.to));
    }
  });
});

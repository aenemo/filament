// @ts-check
// The one rule a card's Recommended and Filament's own answer share (the owner's of 12-07: "an automatic handoff
// strategy which does not need an input", Settings › Experimental's Ask before a handoff and Ask before compacting
// off): what each switch carries and how each card makes room, the page's copy held equal to the server's.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { askPick, carryPick, chosenKind, fullestFitting, roomLastResort, roomPick, switchPick, switchWay } from "../src/core/card-picks.js";

const warm = { state: "warm", idleMs: 1000, ttlMs: 300_000, leftMs: 299_000 };
const cold = { state: "cold", idleMs: 900_000, ttlMs: 300_000, leftMs: 0 };

describe("card picks", () => {
  // (fails before: yes — the page's copy is new with the server's)
  test("the page's copy is the server's, word for word past its head", () => {
    const body = (/** @type {string} */ f) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/^(\/\/.*\r?\n)+/, "");
    assert.equal(body("../src/ui/lib/card-picks.js"), body("../src/core/card-picks.js"));
  });

  // (fails before: yes — the lead's X12 B8: into the loop a copy that fit went as it stood, the window whole, where the
  // reader's warm cache or the instant fold could start it from less; a fold past the instant line was never taken)
  test("into Filament's loop, one order: the instant fold that fits, a warm handoff, the fold past its line that fits, the side model, the copy as it stands", () => {
    const q = { loop: true, usable: 100_000, held: 80_000, handoff: { way: "summary", by: "m-1", cache: warm }, side: { way: "side", by: "side-1", cache: null }, fold: { after: 30_000, turns: 4, now: 150_000, instant: true } };
    assert.equal(switchPick(q), "fold", "B1: within the instant line, no model call, though the copy fits");
    assert.equal(switchPick({ ...q, usable: null }), "fold", "no window known: the fold counts as fitting");
    const past = { ...q, fold: { ...q.fold, instant: false } };
    assert.equal(switchPick(past), "handoff", "B2: past the instant line, the summary from the warm cache, though the copy fits");
    assert.equal(switchPick({ ...q, fold: { ...q.fold, after: q.usable } }), "handoff", "an instant fold right at the line does not fit: B2");
    assert.equal(switchPick({ ...past, handoff: { ...q.handoff, cache: cold } }), "fold", "B3: a cold cache reads it all again; the copy folded, no model call");
    assert.equal(switchPick({ ...past, handoff: null }), "fold", "B3: no handoff listed");
    assert.equal(switchPick({ ...past, handoff: null, fold: { ...q.fold, after: 120_000 } }), "side", "B4: a fold that would not fit");
    assert.equal(switchPick({ ...past, handoff: null, fold: null }), "side", "B4: nothing to fold");
    assert.equal(switchPick({ ...q, handoff: null, fold: null, side: null }), "send", "B5: a short chat, nothing that would shrink it, goes as it stands");
    assert.equal(switchPick({ ...q, held: 150_000, handoff: null, fold: null, side: null }), "send", "B5: past the line, the loop makes room at its own line");
  });

  // (fails before: yes — the lead's X12 B: a form that fit went before a warm summary, the window whole; Words where no
  // layer chose a form; and the chat's form where nothing could write one)
  test("into a coding agent, the same order: within the instant line its form, a warm handoff, the fullest form that fits from Folded, the side model, Words", () => {
    const forms = { plain: { tokens: 90_000 }, "fold+2": { tokens: 60_000 }, fold: { tokens: 40_000 }, words: { tokens: 10_000 } };
    const q = { usable: 100_000, own: 5_000, suggested: "fold", account: false, handoff: { way: "self", by: "Claude Code", cache: warm }, side: { way: "side", by: "side-1", cache: null }, fold: { after: 8_000, turns: 3, now: 60_000, instant: true } };
    assert.equal(switchPick(q, { forms }), "fold", "B1: within the instant line, the form that fits, no model call");
    assert.equal(switchPick({ ...q, suggested: "plain" }, { forms }), "plain", "B1: a layer chose Whole, and it fits with the agent's own prompt");
    assert.equal(switchPick({ ...q, suggested: "plain", own: 15_000 }, { forms }), "fold+2", "Whole past the line with the agent's own prompt: the next that fits");
    assert.equal(switchPick({ ...q, account: true, usable: 50_000 }, { forms }), "fold", "another login of the same agent: from Whole, the fullest that fits");
    const past = { ...q, fold: { ...q.fold, instant: false } };
    assert.equal(switchPick(past, { forms }), "handoff", "B2: past the instant line, the agent that answered last writes the summary from its warm cache");
    assert.equal(switchPick({ ...past, fold: null }, { forms }), "handoff", "B2: nothing to fold first");
    assert.equal(switchPick({ ...past, handoff: { ...q.handoff, cache: cold } }, { forms }), "fold", "B3: its cache cold, Folded, the turns to one line per call");
    assert.equal(switchPick({ ...past, handoff: null, account: true }, { forms }), "plain", "B3: Whole on another login of the same agent");
    assert.equal(switchPick({ ...past, handoff: null, suggested: "words" }, { forms }), "words", "B3: the form a layer chose");
    const none = { plain: { tokens: 300_000 }, "fold+2": { tokens: 250_000 }, fold: { tokens: 200_000 }, words: { tokens: 150_000 } };
    assert.equal(switchPick(q, { forms: none }), "handoff", "within the instant line but no form fits: B2");
    assert.equal(switchPick({ ...past, handoff: null }, { forms: none }), "side", "B4: no form fits and no handoff listed");
    assert.equal(switchPick({ ...past, handoff: { ...q.handoff, cache: cold } }, { forms: none }), "side", "B4: its cache cold");
    assert.equal(switchPick({ ...past, handoff: null, side: null, account: true }, { forms: none }), "words", "B5: the smallest form, its fresh session making room at its line");
    assert.equal(switchPick({ ...q, resumes: true, account: true }, { forms: none }), "plain", "B0: back in its own session, the turns it missed, nothing weighed");
    assert.equal(switchPick({ ...past, handoff: null, suggested: "nothing" }, { forms }), "fold", "a form nobody knows reads as Folded");
    assert.equal(switchPick({ ...past, handoff: null }), "fold", "no figures: the form it starts from");
  });

  // (fails before: yes — the lead's reply to lt_bdb559f7: the instant fold, a form or the side model went first, each
  // leaving the turns the copy's pointer left out sealed in the agent's session that alone held them)
  test("first, where the copy starts at a pointer: the summary by the session that holds what it left out, into the loop or a coding agent, its cache warm or cold", () => {
    const holds = { way: "self", by: "Codex", cache: cold, holds: true };
    const loop = { loop: true, usable: 100_000, held: 1_000, handoff: holds, side: { way: "side", by: "side-1", cache: null }, fold: { after: 900, turns: 1, now: 1_000, instant: true } };
    assert.equal(switchPick(loop), "handoff", "before the instant fold that fits");
    assert.equal(switchPick({ ...loop, handoff: { ...holds, holds: undefined } }), "fold", "a handoff that holds nothing of the pointer's goes by the order");
    const forms = { plain: { tokens: 9_000 }, "fold+2": { tokens: 6_000 }, fold: { tokens: 4_000 }, words: { tokens: 1_000 } };
    const agent = { usable: 100_000, own: 5_000, suggested: "fold", account: false, handoff: holds, side: null, fold: { after: 800, instant: true } };
    assert.equal(switchPick(agent, { forms }), "handoff", "before a form within the instant line");
    assert.equal(switchPick({ ...agent, resumes: true }, { forms }), "fold", "back in its own session, which holds them: the turns it missed");
    assert.deepEqual(switchWay(switchPick(loop), loop), { room: "handoff" });
  });

  // (fails before: yes — the review of 12-07: Filament's answer made an instant-fold compaction of an agent's Folded,
  // which the card's press sends as the form the fresh session carries)
  test("switchWay: room first for a handoff, the side model's summary and, into the loop alone, the fold; else as it is, or the form", () => {
    const loop = { loop: true, handoff: { way: "summary", by: "m" }, side: { way: "side", by: "s" }, fold: { instant: true, after: 10 } };
    assert.deepEqual(["handoff", "side", "fold", "send"].map((p) => switchWay(p, loop)), [{ room: "handoff" }, { room: "side" }, { room: "fold" }, { send: true }]);
    const agent = { loop: false, handoff: { way: "self", by: "Claude Code" }, side: { way: "side", by: "s" } };
    assert.deepEqual(switchWay("fold", agent), { carry: "fold" }, "into an agent, Folded is a form");
    assert.deepEqual(["plain", "fold+2", "words"].map((p) => switchWay(p, agent)), [{ carry: "plain" }, { carry: "fold+2" }, { carry: "words" }]);
    assert.deepEqual(switchWay("fold", { ...loop, fold: null }), { carry: "fold" }, "no fold to make: nothing made first");
    assert.deepEqual(switchWay("handoff", { ...agent, handoff: null }), { carry: "handoff" }, "none listed: the server refuses it in words");
    // What Filament answers on an account switch where Folded is the fullest form that fits: that form, carried.
    const forms = { plain: { tokens: 90_000 }, "fold+2": { tokens: 60_000 }, fold: { tokens: 40_000 }, words: { tokens: 10_000 } };
    const q = { usable: 50_000, own: 5_000, suggested: "fold", account: true, handoff: null, side: null };
    assert.deepEqual(switchWay(switchPick(q, { forms }), q), { carry: "fold" });
  });

  test("fullestFitting: from where it starts, down; a form nobody weighed fits", () => {
    const forms = { plain: { tokens: 90 }, "fold+2": { tokens: 60 }, fold: { tokens: 40 }, words: { tokens: 10 } };
    assert.equal(fullestFitting(forms, { start: "plain", usable: 50 }), "fold");
    for (const [usable, expected] of [[99, "fold+2"], [100, "fold+2"], [101, "plain"]]) {
      assert.equal(fullestFitting(forms, { start: "plain", usable: Number(usable), own: 10 }), expected);
    }
    assert.equal(fullestFitting(forms, { start: "fold+2", usable: 50, own: 20 }), "words");
    assert.equal(fullestFitting(forms, { start: "plain", usable: 5 }), null);
    assert.equal(fullestFitting({}, { start: "plain", usable: 5 }), "plain");
  });

  // (fails before: yes — the owner's of 12-07: a lost session's card chose the chat's own form, past the line or not)
  test("carryPick: a lost session starts its new one in the fullest form that fits, each weighed with what the question weighed beyond its own", () => {
    const sweep = { plain: { whole: 90 }, "fold+2": { tokens: 50, fixed: 10 }, fold: { whole: 40 }, words: { whole: 20 } };
    assert.equal(carryPick(sweep, { carry: "words", tokens: 20, usable: 100 }), "plain");
    assert.equal(carryPick(sweep, { carry: "words", tokens: 31, usable: 100 }), "fold+2", "the message weighs 11 more than the preview's Words: Whole no longer fits");
    assert.equal(carryPick(sweep, { carry: "words", tokens: 20, usable: 10 }), "words", "none fits: the server's own, which makes room first");
    assert.equal(carryPick(null, { carry: null, tokens: null, usable: 10 }), "plain", "nothing weighed: Whole");
  });

  test("chosenKind: the fold, else the writer the chat chose", () => {
    assert.equal(chosenKind({ method: "fold", writer: "model" }), "fold");
    assert.equal(chosenKind({ method: "summary", writer: "session" }), "same");
    assert.equal(chosenKind({ writer: "model" }), "side");
    assert.equal(chosenKind({ method: "summary", writer: null }), null);
    assert.equal(chosenKind(null), null);
  });

  // (fails before: yes — what Filament answers with no card is what the card marked Recommended)
  test("roomPick: an agent's own way it takes now, the kind chosen, by the cache, the fold within its line; after a change the fold, else the side model", () => {
    const plan = (/** @type {any} */ o = {}) => ({
      native: true,
      recommended: "model",
      instantTokens: 20_000,
      methods: { fold: { possible: true, instant: true, after: 10_000, earlier: 15_000 }, summary: { possible: true } },
      writers: { session: { possible: true, fork: false }, side: { possible: true } },
      ...o,
    });
    assert.equal(roomPick({ plan: plan(), agent: false, now: 0 }), "side", "a cold cache: the side model");
    assert.equal(roomPick({ plan: plan({ recommended: "session" }), agent: false, now: 0 }), "same", "a warm cache: the same model");
    assert.equal(roomPick({ plan: plan(), agent: false, now: 0, chosen: "same" }), "same", "the kind the chat chose first");
    assert.equal(roomPick({ plan: plan({ recommended: null, writers: { session: null, side: null } }), agent: false, now: 0 }), "fold", "no writer: the fold");
    assert.equal(roomPick({ plan: plan({ recommended: null, writers: {}, methods: { fold: { possible: true, instant: false } } }), agent: false, now: 0 }), null, "a fold past the instant line is never chosen for you");
    assert.equal(roomPick({ plan: plan(), agent: false, now: 0, chosen: "fold", changed: true }), "fold");
    assert.equal(roomPick({ plan: plan({ methods: { fold: { possible: true, instant: false } } }), agent: false, now: 0, changed: true }), "side", "after a change: the side model where the fold is past its line");
    assert.equal(roomPick({ plan: { native: false }, agent: false, now: 0 }), null, "a client's chat: no plan of Filament's");
    const agent = { way: "self", suggested: true, warmUntil: 1000, own: "live", self: "live" };
    assert.equal(roomPick({ plan: plan({ agent }), agent: true, now: 500 }), "way:self", "the agent's own way it takes now");
    assert.equal(roomPick({ plan: plan({ agent }), agent: true, now: 1500 }), "side", "its cache gone cold since: Filament's way, by the cache");
    assert.equal(roomPick({ plan: plan({ agent: { ...agent, way: "own" }, recommended: "session" }), agent: true, now: 500, changed: true }), "fold", "after a change: never the agent's own, and no same model's kind of Filament's");
  });

  test("askPick: after a break and for a lost session Send it as it is; after a change a way, else Send it as it is; past the line a way or none", () => {
    const plan = { native: true, recommended: null, instantTokens: 20_000, methods: { fold: { possible: false } }, writers: {} };
    assert.equal(askPick("cold", { plan, agent: false, now: 0 }), "send");
    assert.equal(askPick("lost", { plan, agent: true, now: 0 }), "send");
    assert.equal(askPick("changed", { plan, agent: false, now: 0 }), "send");
    assert.equal(askPick("size", { plan, agent: false, now: 0 }), null);
    assert.equal(askPick("size", { plan: { ...plan, recommended: "model", writers: { side: { possible: true } } }, agent: false, now: 0 }), "side");
  });

  // (fails before: yes — the owner's of 12-07: with no card, a chat whose recommended ways all failed or could not be
  // chosen for the person waited on a card nobody was asked to show)
  test("roomLastResort: any way that can run, an agent's own first, a summary on a cold cache, the side model's, the fold past its line; never a fold switched off", () => {
    const plan = (/** @type {any} */ o = {}) => ({ native: true, recommended: null, instantTokens: 20_000, methods: { fold: { possible: true, instant: false } }, writers: {}, ...o });
    assert.equal(roomLastResort({ plan: plan(), agent: false }), "fold", "the fold past its instant line, which roomPick never gives");
    assert.equal(roomLastResort({ plan: plan({ instantTokens: 0 }), agent: false }), null, "the instant fold switched off: none");
    assert.equal(roomLastResort({ plan: plan({ writers: { session: { possible: true }, side: { possible: true } } }), agent: false }), "same", "the same model's summary, its cache cold");
    assert.equal(roomLastResort({ plan: plan({ writers: { session: null, side: { possible: true } } }), agent: false }), "side");
    const agent = { own: "live", self: "live" };
    assert.equal(roomLastResort({ plan: plan({ agent, writers: { session: { possible: true } } }), agent: true }), "way:own");
    assert.equal(roomLastResort({ plan: plan({ agent }), agent: true, changed: true }), "way:self", "after a change, never the agent's own");
    assert.equal(roomLastResort({ plan: plan({ agent: { own: null, self: null }, writers: { session: { possible: true } } }), agent: true }), "fold", "an agent's chat has no same model's kind of Filament's");
    assert.equal(roomLastResort({ plan: { native: false }, agent: false }), null);
  });
});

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

  // (fails before: yes — the owner's of 12-07: a switch carried nothing without the person's answer on its card)
  test("into Filament's loop: send if it fits, then a fitting instant fold, warm handoff or side model", () => {
    const q = { loop: true, usable: 100_000, held: 80_000, handoff: { way: "summary", by: "m-1", cache: warm }, side: { way: "side", by: "side-1", cache: null }, fold: { after: 30_000, turns: 4, now: 150_000, instant: true } };
    assert.equal(switchPick(q), "send", "it fits under the line");
    assert.equal(switchPick({ ...q, usable: null }), "send", "no window known: it counts as fitting");
    const past = { ...q, held: 150_000 };
    assert.equal(switchPick(past), "fold", "a fitting instant fold needs no writer");
    assert.equal(switchPick({ ...past, fold: { ...q.fold, after: q.usable } }), "handoff", "a fold right at the line still needs room");
    assert.equal(switchPick({ ...past, handoff: { ...q.handoff, cache: cold } }), "fold", "a cold cache reads it all again: not chosen for you");
    assert.equal(switchPick({ ...past, handoff: null, fold: { ...q.fold, instant: false } }), "side", "a fold past the instant line is never chosen for you");
    assert.equal(switchPick({ ...past, handoff: null, fold: { ...q.fold, after: 120_000 } }), "side", "a fold that would not fit either");
    assert.equal(switchPick({ ...past, handoff: null, fold: null, side: null }), "send", "no way first: the side switched to makes room at its own line");
  });

  // (fails before: yes — as above, into a coding agent's fresh session)
  test("into a coding agent: the chat's form, Whole on another login of the same agent, stepping down to the fullest that fits; none fits, a summary first", () => {
    const forms = { plain: { tokens: 90_000 }, "fold+2": { tokens: 60_000 }, fold: { tokens: 40_000 }, words: { tokens: 10_000 } };
    const q = { usable: 100_000, own: 5_000, suggested: "words", account: false, handoff: { way: "self", by: "Claude Code", cache: warm }, side: { way: "side", by: "side-1", cache: null } };
    assert.equal(switchPick(q, { forms }), "words", "another agent: the chat's own form");
    assert.equal(switchPick({ ...q, suggested: "plain" }, { forms }), "plain", "Whole as the chat's form, where it fits with the agent's own prompt");
    assert.equal(switchPick({ ...q, suggested: "plain", own: 15_000 }, { forms }), "fold+2", "Whole past the line with the agent's own prompt: the next that fits");
    assert.equal(switchPick({ ...q, account: true }, { forms }), "plain", "another login of the same agent: Whole");
    assert.equal(switchPick({ ...q, account: true, usable: 50_000 }, { forms }), "fold", "the fullest that fits");
    const none = { plain: { tokens: 300_000 }, "fold+2": { tokens: 250_000 }, fold: { tokens: 200_000 }, words: { tokens: 150_000 } };
    assert.equal(switchPick(q, { forms: none }), "handoff", "none fits: the side that answered last writes a summary from its warm cache");
    assert.equal(switchPick({ ...q, handoff: null }, { forms: none }), "side", "the side that answered last can write none now (its question lists none): the side model");
    assert.equal(switchPick({ ...q, handoff: { ...q.handoff, cache: cold } }, { forms: none }), "side", "its cache cold: the side model");
    assert.equal(switchPick({ ...q, handoff: null, side: null }, { forms: none }), "words", "nothing writes one: the chat's form, its fresh session making room at its line");
    assert.equal(switchPick({ ...q, resumes: true, account: true }, { forms: none }), "plain", "back in its own session: the turns it missed, the forms' figures of the whole copy not weighed");
    assert.equal(switchPick({ ...q, suggested: "nothing" }, { forms }), "words", "a form nobody knows reads as Words");
    assert.equal(switchPick(q), "words", "no figures: the chat's form");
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
    const q = { usable: 50_000, own: 5_000, suggested: "words", account: true, handoff: null, side: null };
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

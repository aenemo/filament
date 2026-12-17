// @ts-check
// One budget for what one turn's message carries (carry-budget.js; the lead's lt_bbfca196 1(b)): oldest first, in half
// the room under the reader's line; the oldest whole up to what the window has free, past it its head and a pointer;
// the rest owed, in order, and said in Filament's line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CARRY_SHARE, carryWithin, owedLine } from "../src/app/sessions/carry-budget.js";

const tokens = (/** @type {number} */ n) => n;

test("half the room under the line: items ride oldest first while they fit, the rest owed in order", () => {
  assert.equal(CARRY_SHARE, 0.5);
  const r = carryWithin([300, 400, 200, 100], tokens, { room: 1600, free: 5000 });
  assert.deepEqual(r, { taken: [300, 400], paged: null, owed: [200, 100] }, "the third would pass 800: it and all after it wait, in their order");
  assert.deepEqual(carryWithin([500, 500], tokens, { room: 2000, free: 5000 }).taken, [500, 500], "up to the budget exactly");
  assert.deepEqual(carryWithin([1, 2], tokens, { room: 2000, free: 5000 }).owed, [], "all fit: nothing owed");
  assert.deepEqual(carryWithin([], tokens, { room: 2000, free: 5000 }), { taken: [], paged: null, owed: [] });
});

test("the oldest rides whole past the budget while the window has it free; past the window's room it is paged", () => {
  assert.deepEqual(carryWithin([3000, 10], tokens, { room: 2000, free: 5000 }), { taken: [3000], paged: null, owed: [10] }, "bigger than the room under the line, within the window: whole");
  assert.deepEqual(carryWithin([5000], tokens, { room: 2000, free: 5000 }).taken, [5000], "up to what the window has free exactly");
  assert.deepEqual(carryWithin([6000, 10], tokens, { room: 2000, free: 5000 }), { taken: [], paged: 6000, owed: [10] }, "past the window: paged, never dropped");
  assert.deepEqual(carryWithin([10], tokens, { room: -50, free: -10 }), { taken: [], paged: 10, owed: [] }, "no room at all: the oldest is still carried, as its head");
});

test("Filament's line says how many of each kind wait, and that the next turn carries them", () => {
  assert.equal(owedLine([]), "");
  assert.equal(owedLine(["letter"]), "[Filament: 1 more letter waits; your next turn carries it.]");
  assert.equal(owedLine(["report", "letter", "letter"]), "[Filament: 2 more letters and 1 report wait; your next turn carries them.]");
  assert.equal(owedLine(["report", "letter"]), "[Filament: 1 more letter and 1 report wait; your next turn carries them.]");
  assert.equal(owedLine(["report", "report"]), "[Filament: 2 more reports wait; your next turn carries them.]");
  assert.equal(owedLine(["report"]), "[Filament: 1 more report waits; your next turn carries it.]");
});

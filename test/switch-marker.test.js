// @ts-check
// A turn shows where it switched (the owner's of 12-05: "i should be able to switch models and efforts in a running
// turn"). A change of the chat's model or effort Filament's loop took between two rounds is a quiet line after the round
// before it, in the work, folded with it under "Worked for", never splitting the answer; the turn Filament starts where
// the chat moved to another engine while a turn ran is Filament's row, not a message of the person's; and the turn that
// moved ends on a closing note as a stop's does. The footer's models are test/switch-records.test.js's.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { stubDocument } from "./helpers/dom-stub.js";
import * as labels from "../src/ui/harness/lib/labels.js";
import { movedLine, movedOnLine } from "../src/app/sessions/switch-question.js";

const T0 = 1_800_000_000_000;
/** A call's start and end, as a run says them. @param {number} round @param {string} id */
const shell = (round, id) => {
  const card = { kind: "shell", title: "Run", subject: "npm test" };
  return [
    { type: "tool-start", round, name: "Bash", args: card.subject, id, card },
    { type: "tool-end", round, name: "Bash", ok: true, ms: 5, id, card, chars: 2, preview: "ok" },
  ];
};
/** The loop's mark of a switch it took before `round`'s call (agent/loop.js). @param {number} round @param {any} [more] */
const switched = (round, more = {}) => ({ type: "switched", round, kind: "model", changed: ["model"], model: "claude-sonnet-5-5", words: "the model from claude-opus-5-5 to claude-sonnet-5-5", ...more });

// (fails before: yes — the run's `switched` mark aligned to nothing: no round said the switch)
describe("the switch in the run's rounds", () => {
  test("a line after the round before the one it reaches; none for one taken before the turn's first call", () => {
    const al = labels.alignEvents([
      { type: "run-start", kind: "agent-turn", meta: { model: "claude-opus-5-5" } },
      switched(1, { model: "claude-opus-5-5", words: "the effort from high to low", changed: ["effort"], kind: "effort" }),
      { type: "round-start", round: 1, blocksBefore: 0 },
      ...shell(1, "t1"),
      switched(2),
      { type: "round-start", round: 2, blocksBefore: 0 },
      ...shell(2, "t2"),
    ]);
    assert.deepEqual(al.byRound.get(1).switches, [{ changed: ["model"], model: "claude-sonnet-5-5", words: "the model from claude-opus-5-5 to claude-sonnet-5-5" }]);
    assert.deepEqual([...al.byRound.values()].flatMap((c) => c.switches).length, 1, "the one before round 1 ran nothing on the old side: no line");
    assert.equal(labels.roundNotes(al.byRound.get(1), false), true, "it ends its round's box, so the next round's calls stand after it");
    assert.equal(labels.roundNotes(al.byRound.get(2), false), false);
  });

  test("its words: another model by the page's name for it; any other change as the agent read it", () => {
    assert.equal(labels.switchedWords({ changed: ["model"], model: "claude-sonnet-5-5", words: "the model from claude-opus-5-5 to claude-sonnet-5-5" }), "Switched to Claude Sonnet 5.5");
    assert.equal(labels.switchedWords({ changed: ["model", "effort"], model: "claude-sonnet-5-5-low", words: "" }), "Switched to Claude Sonnet 5.5 Low", "the name carries its level");
    assert.equal(labels.switchedWords({ changed: ["effort"], model: "claude-opus-5-5-low", words: "the effort from high to low" }), "Switched the effort from high to low");
    assert.equal(labels.switchedWords({ changed: ["upstream"], model: "claude-opus-5-5", words: "the provider from anth to anth2" }), "Switched the provider from anth to anth2");
    assert.equal(labels.switchedWords({ changed: ["window"], model: "claude-opus-5-5", words: "the context window from 200,000 tokens to 1,000,000 tokens" }), "Switched the context window from 200,000 tokens to 1,000,000 tokens");
  });

  test("a round that only kept the turn's record stays one with a switch after it: the switch is the person's, no work", () => {
    const tick = { name: "checklist", card: { kind: "todo", title: "Plan", subject: "7 items" } };
    const sw = [{ changed: ["model"], model: "m", words: "" }];
    assert.equal(labels.recordsOnly({ order: ["t0"], tools: new Map([["t0", tick]]), switches: sw }), true);
    assert.equal(labels.recordsOnly({ order: [], tools: new Map(), switches: sw }), true, "no call, the switch's line alone");
    assert.equal(labels.recordsOnly({ order: [], tools: new Map(), switches: [] }), false, "no call, nothing drawn");
    assert.equal(labels.recordsOnly({ order: [], tools: new Map(), switches: sw, compactions: [{}] }), false, "a compaction beside it is work");
  });
});

// (fails before: yes — the turn Filament starts where the chat moved was drawn as a message of the person's, with Copy
// and Rewind, its words Filament's line to the agent)
describe("the turn Filament starts where the chat moved", () => {
  test("its words: where it went on and where from, as the line names them; the line on hover; other words said plainly", () => {
    const w = labels.movedOnWords(movedOnLine("claude-opus-5-5", "Claude Code"));
    assert.equal(w.words, "Filament went on by itself on Claude Code — you moved this chat there from Claude Opus 5.5 while the turn above ran");
    assert.match(w.title, /^No message of yours began this turn\. What the agent read: The person moved this chat to you \(Claude Code\) from claude-opus-5-5 while claude-opus-5-5's turn ran\./);
    assert.equal(labels.movedOnWords(movedOnLine("Codex (work)", "brain-model")).words, "Filament went on by itself on Brain Model — you moved this chat there from Codex (work) while the turn above ran");
    assert.equal(labels.movedOnWords("[Filament: something else]").words, "Filament went on by itself where you moved this chat while the turn above ran");
  });

  test("the turn that moved closes on a note as a stop's turn does: in parentheses, naming where it went", () => {
    assert.match(movedLine("Claude Code"), /^\(Filament: the chat moved to Claude Code here, while this turn ran: Claude Code goes on from this point in the next turn\.\)$/);
  });
});

describe("the timeline", () => {
  /** @type {any} */
  let dom;
  /** @type {any} */
  let tl;
  /** @type {any} */
  let host;
  /** @type {any} */
  let turnMod;
  const g = /** @type {any} */ (globalThis);
  const ADDED = ["requestAnimationFrame", "cancelAnimationFrame", "IntersectionObserver", "ResizeObserver", "getComputedStyle", "localStorage", "sessionStorage"].filter((k) => !(k in g));
  before(async () => {
    dom = stubDocument();
    g.requestAnimationFrame ||= () => 0;
    g.cancelAnimationFrame ||= () => {};
    g.IntersectionObserver ||= class { observe() {} unobserve() {} disconnect() {} };
    g.ResizeObserver ||= class { observe() {} unobserve() {} disconnect() {} };
    g.getComputedStyle ||= () => ({});
    g.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
    g.sessionStorage ||= g.localStorage;
    Object.assign(g.window, { setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {}, getSelection: () => ({ toString: () => "", removeAllRanges() {}, rangeCount: 0 }) });
    const d = /** @type {any} */ (dom.document);
    d.addEventListener ||= () => {};
    d.removeEventListener ||= () => {};
    const { createTimeline } = await import("../src/ui/harness/conversation/timeline.js");
    turnMod = await import("../src/ui/harness/conversation/turn.js");
    host = document.createElement("div");
    tl = createTimeline(host, /** @type {any} */ ({ onPauseChange() {} }));
  });
  after(() => {
    for (const k of ADDED) delete g[k];
    dom.restore();
  });

  /** Every node under `n`, in the order they stand. @param {any} n @returns {any[]} */
  const walk = (n) => [n, ...[...(n.children || [])].flatMap(walk)];
  /** @param {any} n @param {string} c */
  const has = (n, c) => !!n.classList?.contains(c);

  /**
   * A turn drawn as it ran, then settled as the app keeps it: what stood live, and where each text and line stands after.
   * @param {any[]} evs @param {string} runId @param {string[]} texts @param {Record<string, any>} [more]
   */
  const settle = async (evs, runId, texts, more = {}) => {
    const turn = /** @type {any} */ ({ n: 1, status: "streaming", past: false, blocks: [], steers: [], segments: [], runId, startedAt: T0, ...more });
    turn.aligned = labels.alignEvents(evs);
    turn.steers = [...turn.aligned.steers.values()];
    const blocks = texts.map((text) => ({ type: "text", text }));
    const live = /** @type {any} */ ({ turn, reply: { blocks, tailClosed: false }, blockHandles: [] });
    const chat = /** @type {any} */ ({ turns: [turn], live });
    live.chat = chat;
    tl.render(chat);
    tl.startLive(live);
    tl.drawBlocks(live);
    const lineLive = walk(host).filter((n) => has(n, "switch-note")).map((n) => n.textContent);
    await tl.finish(live, "done");
    turn.endedAt = T0 + 64_000;
    turn.blocks = blocks;
    chat.live = null;
    tl.render(chat);
    const turnEl = host.querySelector(".transcript").querySelectorAll(".assistant-turn").at(-1);
    const elOf = (/** @type {string} */ t) => turn.segments.find((/** @type {any} */ x) => x.block?.text === t)?.el;
    const final = [...turnEl.children].find((n) => n.classList?.contains("a-final"));
    const folds = turnEl.querySelectorAll("details.work-fold");
    const inFold = (/** @type {any} */ el) => folds.some((/** @type {any} */ f) => walk(f).includes(el));
    return {
      lineLive,
      /** Where a text stands: "answer", "fold", or "elsewhere". @param {string} t */
      where: (t) => (walk(final).includes(elOf(t)) ? "answer" : inFold(elOf(t)) ? "fold" : "elsewhere"),
      lines: () => walk(turnEl).filter((n) => has(n, "switch-note")),
      inFold,
      nodes: () => walk(turnEl),
      folds,
    };
  };

  // (fails before: yes — the switch drew nothing: the work of two models read as one)
  test("the line stands between the two rounds' work, in the fold, live and settled; the answer stands", async () => {
    const TEXTS = ["Running the tests on Opus.", "Done: both ran."];
    const t = await settle([
      { type: "run-start", kind: "agent-turn", meta: { model: "claude-opus-5-5" }, ts: T0 },
      { type: "round-start", round: 1, blocksBefore: 0, ts: T0 + 1_000 },
      { type: "round-text", round: 1, text: TEXTS[0] },
      ...shell(1, "t1"),
      switched(2),
      { type: "round-start", round: 2, blocksBefore: 1, ts: T0 + 60_000 },
      ...shell(2, "t2"),
      { type: "round-start", round: 3, blocksBefore: 1, ts: T0 + 61_000 },
      { type: "round-text", round: 3, text: TEXTS[1] },
    ], "r-switch", TEXTS);
    assert.deepEqual(t.lineLive, ["Switched to Claude Sonnet 5.5"], "drawn as the turn runs");
    const lines = t.lines();
    assert.deepEqual(lines.map((n) => n.textContent), ["Switched to Claude Sonnet 5.5"], "once, settled");
    assert.equal(lines[0].getAttribute("title"), "From the next step, as you chose while the turn ran, its calls went to claude-sonnet-5-5");
    assert.equal(t.inFold(lines[0]), true, "folded with the work");
    assert.deepEqual(TEXTS.map(t.where), ["fold", "answer"]);
    // Its round's box ends at it: the next round's call stands in a box after it.
    const nodes = t.nodes();
    const boxes = nodes.filter((n) => has(n, "cards"));
    assert.equal(boxes.length, 2, "a box for each side of the switch");
    assert.equal(boxes[0].children.at(-1), lines[0], "the line closes the first round's box");
    assert.ok(nodes.indexOf(lines[0]) < nodes.indexOf(boxes[1]));
    assert.equal(t.folds.length, 1, "one fold for the work of both");
  });

  // (fails before: yes — no line; and with the switch taken for work, the report would fold)
  test("a switch right before the last words leaves the report standing with them", async () => {
    const TEXTS = ["Running the tests.", "Here is the report.", "Done."];
    const tick = { kind: "todo", title: "Plan", subject: "7 items" };
    const t = await settle([
      { type: "run-start", kind: "agent-turn", meta: { model: "claude-opus-5-5" }, ts: T0 },
      { type: "round-start", round: 1, blocksBefore: 0, ts: T0 + 1_000 },
      { type: "round-text", round: 1, text: TEXTS[0] },
      ...shell(1, "t1"),
      { type: "round-start", round: 2, blocksBefore: 1, ts: T0 + 60_000 },
      { type: "round-text", round: 2, text: TEXTS[1] },
      { type: "tool-start", round: 2, name: "checklist", args: "", id: "t2", card: tick },
      { type: "tool-end", round: 2, name: "checklist", ok: true, ms: 5, id: "t2", card: tick, chars: 2, preview: "ok" },
      switched(3, { kind: "effort", changed: ["effort"], model: "claude-opus-5-5-low", words: "the effort from high to low" }),
      { type: "round-start", round: 3, blocksBefore: 2, ts: T0 + 61_000 },
      { type: "round-text", round: 3, text: TEXTS[2] },
    ], "r-switch-last", TEXTS);
    assert.deepEqual(TEXTS.map(t.where), ["fold", "answer", "answer"]);
    assert.deepEqual(t.lines().map((n) => n.textContent), ["Switched the effort from high to low"]);
    assert.equal(t.inFold(t.lines()[0]), true);
  });

  // (fails before: yes — a round that called nothing drew no box, so the line had nowhere to stand; and as work it
  // would fold the words before it)
  test("a round that said words alone, then the switch: the line stands between them, and both words are the answer's", async () => {
    const TEXTS = ["Here is the plan.", "Done."];
    const t = await settle([
      { type: "run-start", kind: "agent-turn", meta: { model: "claude-opus-5-5" }, ts: T0 },
      { type: "round-start", round: 1, blocksBefore: 0, ts: T0 + 1_000 },
      { type: "round-text", round: 1, text: TEXTS[0] },
      switched(2),
      { type: "round-start", round: 2, blocksBefore: 1, ts: T0 + 2_000 },
      { type: "round-text", round: 2, text: TEXTS[1] },
    ], "r-switch-words", TEXTS);
    const lines = t.lines();
    assert.deepEqual(lines.map((n) => n.textContent), ["Switched to Claude Sonnet 5.5"]);
    assert.deepEqual(TEXTS.map(t.where), ["answer", "answer"]);
    assert.equal(t.inFold(lines[0]), true);
  });

  // (fails before: no — a guard: a run with no switch draws as it did)
  test("a run with no switch draws no line", async () => {
    const TEXTS = ["Running.", "Done."];
    const t = await settle([
      { type: "run-start", kind: "agent-turn", meta: { model: "claude-opus-5-5" }, ts: T0 },
      { type: "round-start", round: 1, blocksBefore: 0, ts: T0 + 1_000 },
      { type: "round-text", round: 1, text: TEXTS[0] },
      ...shell(1, "t1"),
      { type: "round-start", round: 2, blocksBefore: 1, ts: T0 + 2_000 },
      { type: "round-text", round: 2, text: TEXTS[1] },
    ], "r-plain", TEXTS);
    assert.deepEqual(t.lines(), []);
  });

  // (fails before: yes — a user bubble with Copy and Rewind)
  test("Filament's turn where the chat moved: its row, no Copy, no Rewind", async () => {
    const received = turnMod.movedOnRow({ userText: "steering words", receivedSteers: ["s1"] });
    assert.match(received.querySelector(".boundary-label").textContent, /1 held message/);
    assert.doesNotMatch(received.textContent, /steering words/);
    const continued = turnMod.movedOnRow({ userText: "private question", switchFrom: 48, receivedSteers: ["s1"] });
    assert.match(continued.textContent, /turn 48.*1 held message/);
    assert.doesNotMatch(continued.querySelector(".boundary-row").title + continued.textContent, /private question/);
    const row = turnMod.movedOnRow({ userText: movedOnLine("claude-opus-5-5", "Claude Code") });
    assert.equal(row.querySelector(".boundary-label").textContent, labels.movedOnWords(movedOnLine("claude-opus-5-5", "Claude Code")).words);
    assert.equal(walk(row).some((n) => has(n, "u-act")), false);
    // Drawn through the timeline in the message's place.
    const before = walk(host).filter((n) => has(n, "own-turn")).length;
    await settle([
      { type: "run-start", kind: "coding-agent", meta: { agent: "Claude Code" }, ts: T0 },
      { type: "round-start", round: 1, blocksBefore: 0, ts: T0 + 1_000 },
      { type: "round-text", round: 1, text: "Going on from there." },
    ], "r-moved-on", ["Going on from there."], { by: "switch", userText: movedOnLine("claude-opus-5-5", "Claude Code") });
    const own = walk(host).filter((n) => has(n, "own-turn"));
    assert.equal(own.length, before + 1);
    assert.match(own.at(-1).textContent, /^Filament went on by itself on Claude Code/);
    const section = walk(host).find((n) => has(n, "turn") && walk(n).includes(own.at(-1)));
    assert.ok(section, "the turn holds the row");
    assert.equal(walk(section).some((n) => has(n, "u-bubble") || has(n, "u-rewind") || has(n, "u-act")), false, "no message of the person's: nothing to copy or rewind");
  });
});

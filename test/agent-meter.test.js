// @ts-check
// HarnessV3-ACP AC3-5, with HarnessV3-AtHome AH-S1: the meter and the speed while a coding agent works. The agent's
// own count of its context becomes the run's `held` each time it moves — Claude's usage update, Codex's newest model
// call, the Cursor SDK's estimate at each call's end — and the meter's figure until the turn's record lands; the record
// keeps the agent's count and the window it named, with no verdict of Filament's; the widgets read them so, against the
// session's line on the agent's window (AC5-3), and itemise nothing the agent holds; after a compaction, what the
// agent holds then (AC5-8); the speed gauge reads every model's stream. Through the app, in acp-run.test.js; Codex's
// reader, in codex.test.js.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createAgentRun } from "../src/app/agent-run.js";
import { heldFigure, windowFacts, windowFace, contextSources, windowParts, factsAfterCompaction, factsAfterBoundary, factsOfFreshStart } from "../src/ui/harness/widgets/context.js";
import { predictNextRead } from "../src/ui/harness/widgets/cache.js";
import { WIDGETS } from "../src/ui/harness/widgets/registry.js";
import { createSpeedMeter, createSpeedWindow, speedNumber, speedWords, LEAST_MS, EASE_MS, PAUSE_MS, SLICE_MS, STEADY_MS, pausesWriting } from "../src/ui/harness/lib/speed.js";
import { fakeH, fakeDrawIn, textOf, buttonsOf } from "./helpers/fake-dom.js";
import { stubDocument } from "./helpers/dom-stub.js";
import { createComposer } from "../src/ui/harness/composer/composer.js";

/** @param {string} p */
const source = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("the agent's count as it works (AC3-5)", () => {
  test("a count the agent reports is the run's `held` once each time it moves: the window it named, an estimate said so", () => {
    /** @type {any[]} */
    const events = [];
    const run = createAgentRun({ publish: (e) => events.push(e), sink: { breakBlock: () => 0 } });
    run.take({ type: "text", text: "Reading.", messageId: "m1" });
    run.take({ type: "usage", usage: { used: 12000, size: 200000 } });
    run.take({ type: "usage", usage: { used: 12000, size: 200000 } });
    run.take({ type: "usage", usage: { used: 0, size: 200000 } });
    run.take({ type: "usage", usage: { size: 200000 } });
    run.take({ type: "text", text: "Going on.", messageId: "m2" });
    run.take({ type: "usage", usage: { used: 15500.4 } });
    run.take({ type: "usage", usage: { used: 15500 }, estimated: true });
    assert.deepEqual(events.filter((e) => e.type === "held"), [
      { type: "held", round: 1, tokens: 12000, window: 200000, exact: true },
      { type: "held", round: 2, tokens: 15500, window: null, exact: true },
      { type: "held", round: 2, tokens: 15500, window: null, exact: false },
    ], "the same count again is nothing new; a count of nothing is no figure");
  });

  // (fails before: yes — the owner's report of 10-26: the Cache said the last turn's whole sum all through a running
  // turn, since nothing said a model call's own prompt before the turn's record landed)
  test("each model call of the agent's own is the run's `round-cache` once — Claude's raw message, Codex's report; a sub-agent's never — and the newest is the turn's", () => {
    /** @type {any[]} */
    const events = [];
    const run = createAgentRun({ publish: (e) => events.push(e), sink: { breakBlock: () => 0 }, rawMessages: true });
    const said = (/** @type {string} */ id, /** @type {any[]} */ content, /** @type {number[]} */ [input, read, wrote], parent = /** @type {string | null} */ (null)) =>
      run.take({ type: "raw", message: { type: "assistant", parent_tool_use_id: parent, message: { id, content, usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: wrote, output_tokens: 1 } } } });
    said("m1", [{ type: "thinking", thinking: "Where to start." }], [3, 0, 20_000]);
    said("m1", [{ type: "text", text: "Reading." }], [3, 0, 20_000]);
    said("s1", [{ type: "text", text: "A sub-agent's words." }], [5, 0, 9000], "toolu_task");
    said("m2", [{ type: "text", text: "Going on." }], [8, 20_000, 400]);
    assert.deepEqual(events.filter((e) => e.type === "round-cache"), [
      { type: "round-cache", round: 1, input: 3, cacheRead: 0, cacheWrite: 20_000 },
      { type: "round-cache", round: 2, input: 8, cacheRead: 20_000, cacheWrite: 400 },
    ], "each block of a call repeats its usage: said once; a sub-agent's call is its own");
    assert.deepEqual(run.lastModelCall(), { input: 8, cacheRead: 20_000, cacheWrite: 400 }, "the turn's newest call, for its record");
    /** @type {any[]} */
    const codexSaid = [];
    const codex = createAgentRun({ publish: (e) => codexSaid.push(e), sink: { breakBlock: () => 0 } });
    codex.take({ type: "text", text: "Looking." });
    codex.take({ type: "usage", usage: { used: 1240, size: 400_000 }, call: { input: 200, cacheRead: 1000, cacheWrite: 0 } });
    codex.take({ type: "usage", usage: { used: 1240, size: 400_000 }, call: { input: 200, cacheRead: 1000, cacheWrite: 0 } });
    assert.deepEqual(codexSaid.filter((e) => e.type === "round-cache"), [{ type: "round-cache", round: 1, input: 200, cacheRead: 1000, cacheWrite: 0 }], "Codex's report again is nothing new");
    assert.equal(createAgentRun({ publish: () => {}, sink: { breakBlock: () => 0 } }).lastModelCall(), null, "an agent that counts no call by itself: none");
  });

  // (fails before: yes — the owner's words of 10-29: Claude Code on a subscription writes an hour's cache, and the Cache
  // said five minutes, since nothing read the lifetime its own markers asked for)
  test("the lifetime the agent's own markers asked for rides on `round-cache`, as its provider split the call's writes; a call that only reads keeps the last one said", () => {
    /** @type {any[]} */
    const events = [];
    const run = createAgentRun({ publish: (e) => events.push(e), sink: { breakBlock: () => 0 }, rawMessages: true });
    const said = (/** @type {string} */ id, /** @type {any} */ usage) => run.take({ type: "raw", message: { type: "assistant", parent_tool_use_id: null, message: { id, content: [{ type: "text", text: id }], usage: { input_tokens: 3, output_tokens: 1, ...usage } } } });
    said("m0", { cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
    said("m1", { cache_read_input_tokens: 0, cache_creation_input_tokens: 20_000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 20_000 } });
    said("m2", { cache_read_input_tokens: 20_000, cache_creation_input_tokens: 0 });
    said("m3", { cache_read_input_tokens: 20_000, cache_creation_input_tokens: 50, cache_creation: { ephemeral_5m_input_tokens: 50, ephemeral_1h_input_tokens: 0 } });
    assert.deepEqual(events.filter((e) => e.type === "round-cache").map((e) => e.ttlMs ?? null), [null, 3_600_000, 3_600_000, 300_000]);
  });

  // (fails before: yes — the owner's report of 12-17: in a Claude Code chat the Speed pill said 168 tok/s and hardly
  // moved; no call of the agent's said its count, so the gauge measured the words alone, a few bursts between thinking
  // and calls)
  test("each model call of the agent's own says what it wrote and for how long (`round-written`): Claude's as its round closes, Codex's as its report comes; a sub-agent's never", () => {
    let clock = 0;
    /** @type {any[]} */
    const events = [];
    const run = createAgentRun({ publish: (e) => events.push(e), sink: { breakBlock: () => 0 }, rawMessages: true, now: () => clock });
    const at = (/** @type {number} */ t, /** @type {any} */ ev) => {
      clock = t;
      run.take(ev);
    };
    const raw = (/** @type {string} */ id, /** @type {any[]} */ content, /** @type {number} */ output, parent = /** @type {string | null} */ (null)) =>
      ({ type: "raw", message: { type: "assistant", parent_tool_use_id: parent, message: { id, content, usage: { input_tokens: 3, output_tokens: output } } } });
    // Call 1 thinks where the stream shows nothing yet (Claude's estimate), then its summary, then a read it makes.
    at(500, { type: "raw", message: { type: "system", subtype: "thinking_tokens", estimated_tokens: 80 } });
    at(2000, { type: "thought", text: "Where to look.", messageId: "m1" });
    at(3000, { type: "raw", message: { type: "system", subtype: "thinking_tokens", estimated_tokens: 120 } });
    at(4000, raw("m1", [{ type: "thinking", thinking: "Where to look." }, { type: "tool_use", id: "c1", name: "Read", input: { file_path: "a.txt" } }], 300));
    at(4100, { type: "tool", id: "c1", title: "Read a.txt", kind: "read", status: "pending", rawInput: { file_path: "a.txt" } });
    at(4200, { type: "raw", message: { type: "system", subtype: "thinking_tokens", estimated_tokens: 20 } });
    at(6000, { type: "tool", id: "c1", status: "completed", content: [{ type: "content", content: { type: "text", text: "a" } }] });
    // Call 2: its thinking estimate comes once the read ended, its words later; a sub-agent's call between is its own.
    at(7000, { type: "raw", message: { type: "system", subtype: "thinking_tokens", estimated_tokens: 40 } });
    at(8000, raw("s1", [{ type: "text", text: "A sub-agent's words." }], 999, "toolu_task"));
    assert.deepEqual(events.filter((e) => e.type === "round-written"), [], "nothing is said before the call's round closes");
    at(9000, { type: "text", text: "Done.", messageId: "m2" });
    at(10_000, raw("m2", [{ type: "text", text: "Done." }], 200));
    clock = 11_000;
    run.close({ status: "done" });
    assert.deepEqual(events.filter((e) => e.type === "round-written"), [
      { type: "round-written", round: 1, output: 300, ms: 3500 },
      { type: "round-written", round: 2, output: 200, ms: 3000 },
    ], "from each call's first sign of writing to its last block: an estimate inside the call is its own, and one while its read ran is no writing");
    // Codex: its report comes as each call ends, its thread's output since the report before.
    clock = 0;
    /** @type {any[]} */
    const codexSaid = [];
    const codex = createAgentRun({ publish: (e) => codexSaid.push(e), sink: { breakBlock: () => 0 }, now: () => clock });
    const step = (/** @type {number} */ t, /** @type {any} */ ev) => {
      clock = t;
      codex.take(ev);
    };
    step(1000, { type: "thought", text: "Looking.", messageId: "r1" });
    step(1500, { type: "tool", id: "t1", title: "ls", kind: "execute", status: "pending", rawInput: { command: "ls" } });
    step(1600, { type: "usage", usage: { used: 1240, size: 400_000 }, wrote: 90 });
    step(1700, { type: "usage", usage: { used: 1240, size: 400_000 }, wrote: 0 });
    step(2000, { type: "tool", id: "st1", subagent: "s1", title: "ls", kind: "execute", status: "pending", rawInput: { command: "ls" } });
    step(3000, { type: "tool", id: "t1", status: "completed" });
    step(3100, { type: "text", text: "There.", messageId: "a1" });
    step(3250, { type: "text", text: " It is.", messageId: "a1" });
    step(3300, { type: "usage", usage: { used: 1300, size: 400_000 }, wrote: 10 });
    assert.deepEqual(codexSaid.filter((e) => e.type === "round-written"), [
      { type: "round-written", round: 1, output: 90, ms: 500 },
      { type: "round-written", round: 2, output: 10, ms: null },
    ], "a report said again wrote nothing; a sub-agent's call is none of the turn's writing; a call written in under a fifth of a second is too short to rate");
    // Claude's own message in the model's place (an API error's words) is no writing of a call's.
    clock = 0;
    /** @type {any[]} */
    const apart = [];
    const claude = createAgentRun({ publish: (e) => apart.push(e), sink: { breakBlock: () => 0 }, rawMessages: true, now: () => clock });
    for (const [t, ev] of /** @type {[number, any][]} */ ([
      [1000, { type: "thought", text: "Hm.", messageId: "m1" }],
      [2000, raw("m1", [{ type: "text", text: "One." }], 100)],
      [2500, { type: "raw", message: { type: "assistant", parent_tool_use_id: null, message: { id: "e1", model: "<synthetic>", content: [{ type: "text", text: "API Error: 529" }], usage: { input_tokens: 0, output_tokens: 0 } } } }],
      [5000, { type: "thought", text: "Again.", messageId: "m2" }],
      [6000, raw("m2", [{ type: "text", text: "Two." }], 50)],
    ])) {
      clock = t;
      claude.take(ev);
    }
    claude.close({ status: "done" });
    assert.deepEqual(apart.filter((e) => e.type === "round-written").map((e) => [e.output, e.ms]), [[100, 1000], [50, 1000]]);
  });

  // (fails before: yes — the review of 12-18: Claude Code sends each block as it ends, before the call's message_delta,
  // so its usage may hold the count the call started with; claude-agent-acp's own usage_update at that delta is the
  // call's final count, which the gauge never read)
  test("Claude's call whose blocks carry the count it started with: what it wrote is what the agent holds rose by across the call, as its count at the call's end says it — never a figure heard once its steps ran", () => {
    let clock = 0;
    /** @type {any[]} */
    const events = [];
    const run = createAgentRun({ publish: (e) => events.push(e), sink: { breakBlock: () => 0 }, rawMessages: true, now: () => clock });
    const at = (/** @type {number} */ t, /** @type {any} */ ev) => {
      clock = t;
      run.take(ev);
    };
    const raw = (/** @type {string} */ id, /** @type {any[]} */ content, /** @type {number} */ output) =>
      ({ type: "raw", message: { type: "assistant", parent_tool_use_id: null, message: { id, content, usage: { input_tokens: 3, output_tokens: output } } } });
    const held = (/** @type {number} */ used) => ({ type: "usage", usage: { used, size: 200_000 } });
    // Call 1: its start's count, its blocks with the count it started with (2), its end's; then its read runs.
    at(1000, held(50_002));
    at(1500, { type: "thought", text: "Where.", messageId: "m1" });
    at(3000, raw("m1", [{ type: "thinking", thinking: "Where." }, { type: "tool_use", id: "c1", name: "Read", input: { file_path: "a.txt" } }], 2));
    at(3100, { type: "tool", id: "c1", title: "Read a.txt", kind: "read", status: "pending", rawInput: { file_path: "a.txt" } });
    at(3200, held(50_302));
    at(5000, { type: "tool", id: "c1", status: "completed", content: [{ type: "content", content: { type: "text", text: "a" } }] });
    // Call 2 starts with the read's result in it; its blocks again carry its start's count, and its end comes.
    at(5100, held(50_902));
    at(6000, { type: "text", text: "Done.", messageId: "m2" });
    at(7000, raw("m2", [{ type: "text", text: "Done." }], 2));
    at(7100, held(51_052));
    clock = 8000;
    run.close({ status: "done" });
    assert.deepEqual(events.filter((e) => e.type === "round-written").map((e) => [e.output, e.ms]), [[300, 1500], [150, 1000]]);

    // Blocks that carry the call's own count, and no figure at its end (claude-agent-acp says none where nothing moved):
    // the next call's start, heard once the read ended, is none of this call's.
    clock = 0;
    events.length = 0;
    const whole = createAgentRun({ publish: (e) => events.push(e), sink: { breakBlock: () => 0 }, rawMessages: true, now: () => clock });
    for (const [t, ev] of /** @type {[number, any][]} */ ([
      [1000, held(50_002)],
      [1500, { type: "thought", text: "Where.", messageId: "m1" }],
      [3000, raw("m1", [{ type: "tool_use", id: "c1", name: "Read", input: { file_path: "a.txt" } }], 300)],
      [3100, { type: "tool", id: "c1", title: "Read a.txt", kind: "read", status: "pending", rawInput: { file_path: "a.txt" } }],
      [5000, { type: "tool", id: "c1", status: "completed", content: [{ type: "content", content: { type: "text", text: "a" } }] }],
      [5100, held(50_902)],
      [6000, { type: "text", text: "Done.", messageId: "m2" }],
      [7000, raw("m2", [{ type: "text", text: "Done." }], 150)],
    ])) {
      clock = t;
      whole.take(ev);
    }
    whole.close({ status: "done" });
    assert.deepEqual(events.filter((e) => e.type === "round-written").map((e) => [e.output, e.ms]), [[300, 1500], [150, 1000]]);
  });
});

describe("the meter in a coding agent's session (AC3-5)", () => {
  // Filament reads a window from the model's name; the agent names its own.
  const view = { settings: { window: { tokens: 1_000_000, source: "catalog", model: "haiku" }, flat: { "context.compaction.thresholdPercent": 85 } } };
  const idle = { rec: null, usage: null, facts: null, liveOut: 0, estimate: 5000, streaming: false, agent: true, liveHeld: 0, liveOutBase: 0, liveWindow: null, liveExact: true };
  const working = { ...idle, streaming: true, liveOut: 900, liveHeld: 50_000, liveOutBase: 600, liveWindow: 200_000 };

  test("while the agent works its count is the figure, with what it wrote since; its window, and the session's line on it", () => {
    assert.deepEqual(heldFigure(working), { tokens: 50_300, known: true });
    assert.deepEqual(windowFacts(view, working), { window: 200_000, source: "agent", usable: null, verdict: null }, "the agent's window, not the one read from the name");
    const face = windowFace(view, working);
    assert.deepEqual([face.tokens, face.window, face.line, face.tone, face.text], [50_300, 200_000, { f: 0.85, tokens: 170_000, percent: 85 }, "", "≈25%"], "the line: 85% of the agent's window (AC5-3)");
    assert.deepEqual([120_000, 145_000, 170_000].map((liveHeld) => windowFace(view, { ...working, liveHeld }).tone), ["", "warn", "error"], "nearing the line warns; past it is an error, as in the loop's session");
    assert.notEqual(windowFace(view, { ...working, agent: false }).line, null, "the loop's session keeps its line");
    // (fails before: no — a guard the mutation pass asked for: no loop session's meter met a window an agent named)
    const moved = { ...idle, agent: false, rec: { context: { window: 200_000, source: "agent", usable: null, verdict: null, last: { held: 31_000 } } } };
    assert.deepEqual(windowFacts(view, moved), { window: 1_000_000, source: "catalog", usable: null, verdict: null }, "a session moved to the loop's model: its window, not the one the agent named");
    // Cursor's figure is Filament's estimate: ≈ as it works and after.
    assert.deepEqual(heldFigure({ ...working, liveExact: false }), { tokens: 50_300, known: true, estimated: true });
  });

  test("the turn's end: the record's count, not its billed sum; an estimate stays ≈; a window not named is Filament's", () => {
    const rec = { acp: { sessionId: "s" }, tokens: { input: 9000, cacheRead: 80_000, cacheWrite: 1000 }, context: { window: 200_000, source: "agent", usable: null, verdict: null, last: { held: 31_000 } } };
    assert.deepEqual(heldFigure({ ...idle, rec }), { tokens: 31_000, known: true }, "what the agent holds; the record's columns add up every call it made");
    assert.equal(windowFace(view, { ...idle, rec }).text, "16%");
    const cursor = { ...rec, context: { usable: null, verdict: null, last: { held: 4060, estimated: true } } };
    assert.deepEqual(heldFigure({ ...idle, rec: cursor }), { tokens: 4060, known: true, estimated: true });
    assert.deepEqual(windowFacts(view, { ...idle, rec: cursor }), { window: 1_000_000, source: "catalog", usable: null, verdict: null }, "no window named: the one Filament knows the model by");
    // (fails before: no — a guard the mutation pass asked for: no agent's record kept a window Filament had read)
    const read = { ...cursor, context: { ...cursor.context, window: 128_000, source: "catalog" } };
    assert.deepEqual(windowFacts(view, { ...idle, rec: read }), { window: 1_000_000, source: "catalog", usable: null, verdict: null }, "a window Filament read for the turn is not one the agent named");
    // "<1%" is a bound already: no "≈" in front of it (V4-D212).
    assert.equal(windowFace(view, { ...idle, rec: cursor }).text, "<1%");
    // After a reload the turn's facts say the same.
    const facts = { held: 90_000, context: { held: 4060, estimated: true, window: null, source: null, usable: null, verdict: null } };
    assert.deepEqual(heldFigure({ ...idle, facts }), { tokens: 4060, known: true, estimated: true });
  });

  test("after a compaction since its newest turn: its own, what the agent said it holds after, in its window; one of Filament's, the composition its fresh session starts from, an estimate (AC5-8)", () => {
    const own = factsAfterCompaction({ compactedSince: true, whole: 60_000, window: 1_000_000, usable: 850_000, agentHeld: { held: 18_000, window: 200_000 } });
    assert.deepEqual(own, { held: 18_000, context: { window: 200_000, usable: null, verdict: null, source: "agent" }, afterCompaction: true });
    assert.deepEqual([heldFigure({ ...idle, facts: own }), windowFacts(view, { ...idle, facts: own }).window], [{ tokens: 18_000, known: true }, 200_000]);
    const fresh = factsAfterCompaction({ compactedSince: true, whole: 60_000, window: 1_000_000, usable: 850_000, agentHeld: null });
    assert.deepEqual(fresh, { held: 60_000, context: { window: 1_000_000, usable: 850_000, verdict: null, source: null, estimated: true }, afterCompaction: true });
    assert.deepEqual(heldFigure({ ...idle, facts: fresh }), { tokens: 60_000, known: true, estimated: true });
    assert.deepEqual(factsAfterCompaction({ compactedSince: true, whole: 60_000, window: 1_000_000, usable: 850_000 })?.context, { window: 1_000_000, usable: 850_000, verdict: null, source: null }, "the loop's session: exact");
    assert.equal(factsAfterCompaction({ compactedSince: false, whole: 60_000, agentHeld: { held: 18_000 } }), null, "nothing compacted since");
  });

  // (fails before: yes — the lead's X14b: the agent's own figure after its compaction, which leaves out its prompt and
  // tools, read as exact on the ring)
  test("after the agent's own compaction: about what its session holds (≈) until a request after it counts it", () => {
    const about = factsAfterCompaction({ compactedSince: true, whole: 60_000, agentHeld: { held: 38_743, window: 200_000, estimated: true } });
    assert.deepEqual(heldFigure({ ...idle, facts: about }), { tokens: 38_743, known: true, estimated: true });
    /** @param {boolean} exact */
    const row = (exact) => ({ method: "own", detail: { after: 141_981, agentAfter: 29_743, exact } });
    assert.deepEqual(heldFigure({ ...idle, facts: factsAfterBoundary(row(false), view) }), { tokens: 141_981, known: true, estimated: true }, "its row, still about");
    assert.deepEqual(heldFigure({ ...idle, facts: factsAfterBoundary(row(true), view) }), { tokens: 141_981, known: true }, "once counted");
  });

  // The lead's X12 D1–D3 (T22, T23); U3-10's figure after a switch, Filament's copy weighed in the new reader's window as
  // if that reader held it, is gone: a switch is a move, said beside the meter.
  test("after a turn that filled the agent's context: Filament's copy, which its fresh session starts from — an estimate, in its window", () => {
    const fresh = factsOfFreshStart({ freshStart: { why: "full" }, whole: 42_000, window: 400_000, usable: 340_000 });
    assert.deepEqual(fresh, { held: 42_000, context: { window: 400_000, usable: 340_000, verdict: null, source: null, estimated: true }, freshStart: "full" });
    assert.deepEqual(heldFigure({ ...idle, facts: fresh }), { tokens: 42_000, known: true, estimated: true });
    assert.equal(factsOfFreshStart({ whole: 42_000, window: 400_000 }), null, "none filled: the newest turn's count stands");
    assert.equal(factsOfFreshStart({ freshStart: { why: "full" }, whole: 0 }), null, "nothing weighed is no figure");
    assert.equal(factsOfFreshStart(null), null);
  });

  // (fails before: yes for D3 — the lead's X12 D1–D3: between turns the window was the settings' next model's, under the
  // count the side that answered last took in its own)
  test("the meter is the reader's, its count in its window, whatever the settings name next (D1 while a turn runs, D3 between turns)", () => {
    const loopFacts = { held: 64_000, context: { window: 200_000, usable: 170_000, verdict: null, source: "operator" } };
    // D1: the loop's turn runs in 200K while the settings already name a 1M model.
    const running = { ...idle, agent: false, streaming: true, liveHeld: 64_000, liveOut: 100, liveOutBase: 100, runWindow: { window: 200_000, source: "operator", usable: 170_000 } };
    assert.deepEqual([windowFacts(view, running).window, heldFigure(running).tokens], [200_000, 64_000]);
    assert.equal(windowFace(view, running).fill, 0.32);
    // …and a move waiting changes nothing while it runs.
    assert.equal(windowFacts(view, { ...running, move: { fromAgent: false, to: "Codex", way: "fold" } }).window, 200_000);
    // D3: between turns, a move waiting holds the window the count was taken in.
    const after = { ...idle, agent: false, facts: loopFacts };
    assert.equal(windowFacts(view, after).window, 1_000_000, "no move: the window of the model in force");
    for (const move of [{ pending: true }, { fromAgent: false }, { fromAgent: false, from: "opus", to: "Codex", way: "fold", starts: 30_500, window: 400_000 }]) {
      const face = windowFace(view, { ...after, move });
      assert.deepEqual([face.window, face.tokens, face.fill], [200_000, 64_000, 0.32], JSON.stringify(move));
    }
    // An agent that answered last: its own window and count, the window it named.
    const agentFacts = { held: 90_000, context: { window: 400_000, usable: null, verdict: null, source: "agent" } };
    assert.deepEqual([windowFacts(view, { ...idle, facts: agentFacts, move: { fromAgent: true } }).window, windowFacts(view, { ...idle, agent: false, facts: agentFacts, move: { pending: true } }).window], [400_000, 400_000]);
  });

  // (fails before: yes — the lead's X12 D3: between turns the composer's meter read as the model the settings name next,
  // a coding agent's count that answered last read as the loop's)
  test("while a move waits the composer's meter reads as the side that answered last, and as the model picked once none does", () => {
    const doc = stubDocument();
    const g = /** @type {any} */ (globalThis);
    g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
    try {
      const c = createComposer(/** @type {any} */ (doc.document.createElement("div")), { onSend: () => true, onStop: () => {}, getChat: () => ({ chainId: "c1", turns: [] }) });
      assert.equal(c.live().agent, false, "the loop's model picked");
      c.setMove({ fromAgent: true });
      assert.deepEqual([c.live().agent, c.live().move], [true, { fromAgent: true }], "a coding agent answered last");
      c.setMove({ pending: true });
      assert.equal(c.live().agent, false, "not yet known whether the chat moves: the model picked");
      c.setMove(null);
      assert.deepEqual([c.live().agent, c.live().move], [false, null]);
    } finally {
      delete g.localStorage;
      doc.restore();
    }
  });

  test("nothing counted yet is no figure: a draft is no measure of what the agent holds", () => {
    assert.deepEqual(heldFigure(idle), { tokens: 0, known: false });
    const face = windowFace(view, idle);
    assert.deepEqual([face.fill, face.text], [null, ""], "the hollow ring alone");
    assert.deepEqual(heldFigure({ ...idle, agent: false }), { tokens: 5000, known: false }, "the loop's draft is its estimate");
  });

  test("a coding agent's turn is not itemised: what Filament composed for it is not what the agent holds", () => {
    const composition = { userText: 8000, assistantText: 8000, toolUse: 0, toolResult: 0, thinking: 0, subagents: 0, system: 4000, tools: 30000 };
    const composed = { tokens: { input: 1000, cacheRead: 60000, cacheWrite: 3000 }, view: { historyTokens: 40000, shapedTokens: 40000, fixedTokens: 9000, composition } };
    assert.ok(contextSources(composed).rows.length > 0, "the loop's turn is itemised");
    const agentTurn = { ...composed, acp: { sessionId: "s" } };
    assert.deepEqual(contextSources(agentTurn), { rows: [], measured: false, reconciled: false, sysItemised: false, mismatch: null });
    assert.deepEqual(windowParts(agentTurn).parts, []);
    assert.match(source("src/ui/harness/panes/last-reply.js"), /r\.acp\n\s+\? "A coding agent's turn — the agent keeps its own context and reports it whole, so there are no parts to name\."/, "Run › Calls' record says why");
  });

  /** The popover's figure: the number and the tokens under it, how it is counted in its title. @param {any} el @returns {any} */
  const headOf = (el) => {
    if (!el || typeof el !== "object") return null;
    if (String(el.attrs?.class || "").split(/\s+/).includes("inst-meter-head")) return el;
    for (const k of el.kids || []) {
      const r = headOf(k);
      if (r) return r;
    }
    return null;
  };

  /** A widget context over live figures the test sets. @param {{ live: any }} state @param {string[]} [did] */
  const contextOf = (state, did = []) => /** @type {any} */ ({
    view: () => view,
    hasSession: () => true,
    live: () => state.live,
    turns: () => [],
    openPane: (/** @type {string} */ p) => did.push(`pane ${p}`),
    summon: () => did.push("summon"),
    openHow: () => did.push("how"),
    stopAndCompact: () => did.push("stop and compact"),
    dryRun: () => did.push("dry run"),
    scrollToTurn: () => true,
  });

  test("the Context popover in an agent's session: the whole as one fill, what the figure is, the room to its line; Compact now… waits while its turn runs (U3-2)", () => {
    const state = { live: /** @type {any} */ (working) };
    /** @type {string[]} */
    const did = [];
    const spec = WIDGETS.context(contextOf(state, did), { h: fakeH, drawIn: fakeDrawIn });
    const body = spec.panel?.(fakeH, () => did.push("closed"));
    let text = textOf(body);
    for (const bit of ["Haiku · 200K window", "50.3K of 200K", "Your line|170K · 85%", "120K before your line (170K). Your line acts between turns. The agent compacts by itself at its own point."])
      assert.ok(text.includes(bit), `${bit} — in ${text}`);
    // How the figure is counted is the figure's title (V4-D212).
    assert.equal(headOf(body).attrs.title, "The agent's own count as of its newest model call, and what it has written since. Its count at the turn's end replaces it.");
    // (fails before: yes — the donut's legend said the room to the line and that the whole is not itemised; the legend is
    // Filament's sessions' alone now, UX-7)
    assert.doesNotMatch(text, /Room to (the|your) line|reports its context whole/, "no legend in an agent's session");
    assert.equal(spec.title?.(), "Context: 50,300 of 200,000 tokens — 120K of room before compaction at 85%. — the agent's count as it works; its count at the turn's end replaces it");
    // The dry run and the map weigh Filament's composition, which the agent never reads. Its turn runs: it compacts its
    // own context as it works, so the card waits for the turn's end (U5 phase 3).
    // Beside your line, Makes room by names the session's way; Change… stands at the foot, hidden unless the person
    // may say the model's window (the design pass of 10-24).
    // Stop and compact beside it while the turn runs (the owner's of 11-09: the composer's ⌄ menu had it).
    assert.deepEqual(buttonsOf(body).map(textOf), ["170K · 85%", "Suggested", "Compact now…", "Stop and compact", "How earlier turns are kept", "Change…"]);
    buttonsOf(body)[2].dispatch("click");
    assert.deepEqual(did, [], "nothing while the agent's turn runs");
    // Past its line mid-turn, with no line handed: the line acts between turns, so Stop and compact (U2).
    state.live = { ...working, liveHeld: 175_000 };
    const past = spec.panel?.(fakeH, () => {});
    assert.ok(textOf(past).includes("Past your line (170K) mid-turn. It acts between turns; the agent compacts by itself at its own point."), textOf(past));
    assert.deepEqual(buttonsOf(past).map(textOf), ["170K · 85%", "Suggested", "Stop and compact", "How earlier turns are kept", "Change…"]);
    state.live = { ...working, agent: false };
    assert.deepEqual(buttonsOf(spec.panel?.(fakeH, () => {})).map(textOf), ["850K · 85%", "Same model", "Compact now…", "Stop and compact", "How earlier turns are kept", "Dry run", "Next request", "Change…"], "the loop's session keeps the dry run and the map");
    // The turn has begun, the agent has counted nothing of it yet: where its last turn ended.
    const rec = { acp: { sessionId: "s" }, tokens: { input: 9000, cacheRead: 80_000, cacheWrite: 1000 }, context: { window: 200_000, source: "agent", usable: null, verdict: null, last: { held: 31_000 } } };
    state.live = { ...working, rec, liveHeld: 0, liveWindow: null, liveOut: 300, liveOutBase: 0 };
    assert.equal(headOf(spec.panel?.(fakeH, () => {})).attrs.title, "Where the agent's last turn ended, and what it has written since — its count for this turn arrives as it works.");
    assert.match(String(spec.title?.()), / — where its last turn ended; its count for this turn arrives as it works$/);
    // Cursor's, the turn ended: an estimate, said so; the window Filament knows the model by.
    state.live = { ...idle, rec: { ...rec, context: { usable: null, verdict: null, last: { held: 4060, estimated: true } } } };
    assert.equal(headOf(spec.panel?.(fakeH, () => {})).attrs.title, "An estimate — this agent doesn't report its context, so Filament counts it from what it saw go in.");
    assert.match(String(spec.title?.()), /^Context: 4,060 of 1,000,000 tokens \(estimate\) — /);
    // Nothing counted: no figure, and the popover says when one comes.
    state.live = idle;
    text = textOf(spec.panel?.(fakeH, () => {}));
    for (const bit of ["Not counted yet|", "The agent counts its context after its first model call."]) assert.ok(text.includes(bit), `${bit} — in ${text}`);
    assert.doesNotMatch(text, /\|%\||0 of 1M|Room to (the|your) line/, "no share of the window to say, nor room to the line");
    // (fails before: no — a guard the mutation pass asked for: the popover's room words were never read before a count)
    assert.doesNotMatch(text, /left in the window/, "nor any room in it");
    assert.deepEqual([spec.marks?.().hollow, spec.state()], [true, ""], "the pill's ring hollow, no figure");
    assert.equal(spec.title?.(), "Context: nothing counted yet — the agent counts its context after its first model call");
  });

  // (fails before: yes — after Codex's own compaction, which names no figure after it, the meter read Filament's
  // composition as an estimate of a fresh session the agent never starts)
  test("after its own compaction that named no figure after it (a Codex that says none): no figure, in its window; it counts again at its next turn", () => {
    const unsaid = factsAfterCompaction({ compactedSince: true, whole: 60_000, window: 1_000_000, usable: 850_000, agentHeld: { held: null, window: 380_000 } });
    assert.deepEqual(unsaid, { held: 0, context: { window: 380_000, usable: null, verdict: null, source: "agent" }, afterCompaction: true, unsaid: true });
    const live = { ...idle, facts: unsaid };
    assert.deepEqual([heldFigure(live), windowFacts(view, live).window], [{ tokens: 0, known: false }, 380_000]);
    const spec = WIDGETS.context(contextOf({ live }), { h: fakeH, drawIn: fakeDrawIn });
    const text = textOf(spec.panel?.(fakeH, () => {}));
    for (const bit of ["Not counted yet|", "The agent compacted its context and didn't say what it holds now — it counts again at its next turn."]) assert.ok(text.includes(bit), `${bit} — in ${text}`);
    assert.equal(spec.title?.(), "Context: not counted since the agent's compaction — it counts again at its next turn");
  });

  test("the cache in an agent's session: what it holds carries over; Filament's compaction line never speaks for the agent", async () => {
    assert.deepEqual(predictNextRead({ carried: 0.9, agent: true }), { share: 0.9, words: "The agent keeps its conversation whole between turns, so what the cache holds now carries over — unless the agent compacts first." });
    assert.equal(predictNextRead({ carried: 0.9, cold: true, agent: true }).share, 0, "an expired cache is expired for an agent too");
    // The agent's newest call as its run said it, its writes' lifetime with it (`round-cache`'s `ttlMs`): the cache
    // has a clock, and so a prediction.
    const live = { agent: true, streaming: false, rec: { tokens: { input: 2000, cacheRead: 45_000, cacheWrite: 3000 } }, call: { input: 2000, cacheRead: 45_000, cacheWrite: 3000, at: Date.now() - 60_000, ttlMs: 300_000 } };
    const pv = { current: { wouldCompact: true }, compaction: { agent: { over: false } } };
    const ctx = /** @type {any} */ ({
      view: () => ({ settings: { usage: null } }),
      hasSession: () => true,
      live: () => live,
      turns: () => [],
      preview: async () => pv,
      subagents: { cache: () => ({ state: "warm", leftMs: 240_000, ttlMs: 300_000, tokens: 0 }) },
    });
    const drawn = async () => {
      const body = WIDGETS.cache(ctx, { h: fakeH, drawIn: fakeDrawIn }).panel?.(fakeH, () => {});
      await new Promise((r) => setImmediate(r));
      return textOf(body);
    };
    const text = await drawn();
    assert.ok(text.includes("unless the agent compacts first"), text);
    assert.doesNotMatch(text, /crosses the compaction line/, "Filament's composition past its line is not the agent's");
    pv.compaction.agent.over = true;
    assert.match(await drawn(), /crosses the compaction line/, "the agent past its own line (AC5-3)");
    live.agent = false;
    assert.match(await drawn(), /crosses the compaction line/, "the loop's session: the compose preview's line speaks");
  });
});

describe("the speed gauge (AH-S1)", () => {
  test("the figure is the average over the writing so far, measured on the stream where no round says a count; a pause is no writing", () => {
    const m = createSpeedMeter();
    /** The figures, the eased one aside (its own test below). @param {number} now */
    const fig = (now) => { const { shown: _, ...r } = m.read(now); return r; };
    // 40 characters every 100 ms: 100 tokens a second.
    for (let t = 0; t <= 1000; t += 100) m.sample(t, 40 * (t / 100 + 1));
    assert.deepEqual(fig(1000), { live: true, steady: 100, overMs: 1000, counted: false, average: 100, tokens: 110, writingMs: 1000, settled: false });
    // (fails before: yes — the owner's of 12-14: the pill was the last three seconds' rate, 200 here, and jumped with each burst)
    for (let t = 1100; t <= 4000; t += 100) m.sample(t, 440 + 80 * ((t - 1000) / 100));
    assert.deepEqual(fig(4000), { live: true, steady: 175, overMs: 4000, counted: false, average: 175, tokens: 710, writingMs: 4000, settled: false }, "twice as fast for three seconds moves the average, never takes its place");
    // The stream stops: moving for a pause's length — a provider's next burst may come — then not; the figure stands.
    assert.deepEqual([fig(4000 + PAUSE_MS).live, fig(4001 + PAUSE_MS).live, fig(4001 + PAUSE_MS).steady], [true, false, 175]);
    // A tool ran for five seconds: no writing time, and the words after it start a stretch of their own.
    m.sample(9000, 3240);
    assert.deepEqual(fig(9000), { live: true, steady: 175, overMs: 4000, counted: false, average: 175, tokens: 810, writingMs: 4000, settled: false }, "one sample is no writing time yet");
    for (let t = 9100; t <= 9500; t += 100) m.sample(t, 3240 + 40 * ((t - 9000) / 100));
    const at = fig(9500);
    assert.deepEqual([at.live, Math.round(/** @type {number} */ (at.steady)), at.tokens, at.writingMs], [true, 167, 860, 4500]);
    m.sample(9600, 3440);
    assert.equal(fig(9600).writingMs, 4500, "a redraw of the same words is nothing new");
    const end = /** @type {any} */ (m.settle());
    assert.deepEqual([end.live, end.shown, end.settled], [false, end.steady, true], "the reply ended: its figure, shown whole");
  });

  // (fails before: yes — a gap past 1.5 s was a pause, so a provider's bursts some two seconds apart were never
  // writing: the gauge said no figure for GLM 5.3 from its first word to its last; HarnessV4_Artifacts_Plan AFC-158)
  test("words sent in bursts some two seconds apart are writing; where the run says its tools start, the writing stops", () => {
    const m = createSpeedMeter();
    // Z.AI's GLM, as measured: about 380 characters (95 tokens) at once, every 2.2 seconds.
    for (let i = 0; i < 5; i++) m.sample(i * 2200, 380 * (i + 1));
    const r = m.read(4 * 2200);
    assert.deepEqual([r.live, Math.round(/** @type {number} */ (r.steady)), Math.round(/** @type {number} */ (r.average)), r.writingMs], [true, 43, 43, 4 * 2200]);
    const between = m.read(4 * 2200 + 1500);
    assert.deepEqual([between.live, Math.round(/** @type {number} */ (between.steady)), Math.round(/** @type {number} */ (between.shown))], [true, 43, 43], "between bursts, the reply is still writing, its figure unmoved");
    // The round's tools start: the time they take, and the next round's wait for its first word, are no writing.
    m.pause();
    assert.deepEqual([m.read(9000).live, Math.round(/** @type {number} */ (m.read(9000).steady))], [false, 43]);
    m.sample(11000, 2300);
    assert.equal(m.read(11000).writingMs, 4 * 2200, "the words after it start a stretch of their own");
    m.sample(13200, 2680);
    assert.equal(m.read(13200).writingMs, 5 * 2200);
    // A gap longer than four seconds inside a reply is a pause all the same.
    m.sample(17300, 3000);
    assert.equal(m.read(17300).writingMs, 5 * 2200);
    m.sample(17500, 3080);
    assert.equal(m.read(17500).writingMs, 5 * 2200 + 200);
    m.pause();
    m.sample(17600, 3080);
    m.sample(18000, 3160);
    assert.equal(m.read(18000).writingMs, 5 * 2200 + 200, "a redraw after a pause is nothing new: the words after it start");
  });

  // (fails before: yes — the owner's report of 10-27: on an Anthropic key the gauge hardly moved while the turn ran, its
  // rounds thinking where the stream shows none of it and writing calls, never words; the meter had no round's count)
  test("each round's own count is the measure from the first one on; the round still writing is measured on its stream, scaled to the counts", () => {
    const m = createSpeedMeter();
    // Round 1 streams 400 characters (about 100 tokens) over a second, then its count says it wrote 300 in 2 s.
    for (let t = 0; t <= 1000; t += 100) m.sample(t, 40 * (t / 100 + 1));
    assert.deepEqual([m.read(1000).steady, m.read(1000).counted], [100, false], "the stream's, until a round says its count");
    m.wrote(300, 2000);
    assert.deepEqual([m.read(1000).steady, m.read(1000).counted, m.read(1000).tokens, m.read(1000).writingMs], [150, true, 300, 2000]);
    // Round 2 streams nothing at all (thinking, a call): its count alone moves the figure.
    m.pause();
    m.pause(true);
    m.wrote(500, 2000);
    assert.deepEqual([m.read(5000).live, m.read(5000).steady, m.read(5000).tokens, m.read(5000).writingMs], [false, 200, 800, 4000]);
    // Round 3 streams 100 tokens a second. Round 1's count said half as much again as the stream measured of it (150 to
    // 100), so this half second reads as 75 tokens beside the rounds' counts: the figure moves while the round writes.
    // (fails before: yes — the owner's of 12-14: the stream's 100 took the pill from the rounds' 200 while it ran)
    m.pause();
    m.pause(true);
    for (let t = 6000; t <= 6500; t += 100) m.sample(t, 440 + 40 * ((t - 6000) / 100 + 1));
    assert.deepEqual([m.read(6500).live, m.read(6500).steady, m.read(6500).overMs, m.read(6500).tokens], [true, 875 / 4.5, 4500, 860]);
    // Its own count lands, and is its measure from then on.
    m.wrote(120, 500);
    assert.deepEqual([m.read(6500).steady, m.read(6500).overMs, m.read(6500).tokens], [920 / 4.5, 4500, 920]);
    // A count too short to time adds its tokens, not to the figure.
    m.wrote(60, null);
    assert.deepEqual([m.read(7000).steady, m.read(7000).tokens], [920 / 4.5, 980]);
    assert.deepEqual(m.settle(), { live: false, steady: 920 / 4.5, overMs: 4500, counted: true, shown: 920 / 4.5, average: 920 / 4.5, tokens: 980, writingMs: 4500, settled: true });
  });

  test("the round still writing is scaled by the rounds both measured alone: none measured, the counts stand; a round cut short is no count's", () => {
    // No counted round streamed anything to measure: the stream has nothing to be scaled by.
    const bare = createSpeedMeter();
    bare.wrote(400, 4000);
    bare.pause(true);
    for (let t = 0; t <= 1000; t += 100) bare.sample(t, 80 * (t / 100 + 1));
    assert.deepEqual([bare.read(1000).steady, bare.read(1000).overMs, bare.read(1000).live], [100, 4000, true]);
    // Nor one the stream measured for less than LEAST_MS: 1,000 tokens a second over a fifth of one is noise.
    const brief = createSpeedMeter();
    brief.sample(0, 100);
    brief.sample(LEAST_MS - 50, 900);
    brief.wrote(400, 4000);
    brief.pause(true);
    for (let t = 5000; t <= 6000; t += 100) brief.sample(t, 900 + 40 * ((t - 5000) / 100 + 1));
    assert.deepEqual([brief.read(6000).steady, brief.read(6000).overMs], [100, 4000]);
    // A round that streamed 100 tokens a second and was cut short, then one the stream measured at 200 and its count
    // at 400: twice the stream, whatever the round before it streamed.
    const cut = createSpeedMeter();
    for (let t = 0; t <= 1000; t += 100) cut.sample(t, 40 * (t / 100 + 1));
    cut.pause(true);
    for (let t = 2000; t <= 3000; t += 100) cut.sample(t, 440 + 80 * ((t - 2000) / 100 + 1));
    cut.wrote(400, 1000);
    cut.pause(true);
    for (let t = 4000; t <= 5000; t += 100) cut.sample(t, 1320 + 40 * ((t - 4000) / 100 + 1));
    assert.deepEqual([cut.read(5000).steady, cut.read(5000).overMs], [300, 2000], "its second at 100 on the stream reads as 200, beside the count's 400");
    // The reply stopped there: the round says no count, and the chat's figure is what its rounds counted.
    assert.deepEqual([cut.settle()?.steady, cut.settle()?.overMs], [400, 1000]);
  });

  test("the stream's measure is kept in slices: inside one long stretch the figure is its newest minute's", () => {
    const m = createSpeedMeter();
    // A hundred seconds at 100 tokens a second, then a minute at 50, with no pause between.
    for (let t = 0; t <= 100_000; t += 500) m.sample(t, 200 + 200 * (t / 500));
    assert.deepEqual([m.read(100_000).steady, m.read(100_000).overMs], [100, STEADY_MS]);
    for (let t = 100_500; t <= 160_000; t += 500) m.sample(t, 40_200 + 100 * ((t - 100_000) / 500));
    const r = m.read(160_000);
    assert.deepEqual([r.steady, r.overMs, r.average, r.writingMs], [50, STEADY_MS, 81.25, 160_000], "the reply's own average is over all it wrote");
    assert.ok(SLICE_MS * 4 <= STEADY_MS, "several slices to a minute");
  });

  // (fails before: yes — the owner's of 12-14: a thinking summary's few characters every half second read as 10 tok/s)
  test("the thinking a stream shows is written, never measured: a summary's pace says nothing of the model's", () => {
    const m = createSpeedMeter();
    // Three seconds of a thinking summary, 20 characters every 500 ms, then the words: 400 characters in a second.
    for (let t = 0; t <= 3000; t += 500) m.sample(t, 20 * (t / 500 + 1), 0);
    assert.deepEqual([m.read(3000).live, m.read(3000).steady, m.read(3000).tokens], [true, null, 35], "the stream moves, and no figure is said for it");
    for (let t = 3100; t <= 4100; t += 100) m.sample(t, 140 + 40 * ((t - 3000) / 100), 40 * ((t - 3000) / 100));
    assert.deepEqual([m.read(4100).steady, m.read(4100).writingMs, m.read(4100).tokens], [100, 1000, 145]);
  });

  // (fails before: yes — the owner's of 12-14: each reply's figure began anew, and the pill fell to the reply's average
  // at every pause: "sometimes it is 200 tok/s sometimes it's 30")
  test("the figure averages over the chat's last minute of writing, across its rounds and replies, for one model", () => {
    const window = createSpeedWindow();
    window.on("a/m-1");
    const first = createSpeedMeter(window);
    first.wrote(1000, 40_000);
    first.wrote(4000, 40_000);
    assert.deepEqual([first.read(0).steady, first.read(0).overMs, first.read(0).average], [75, STEADY_MS, 62.5], "the newest minute: the older round for the 20 s of it inside");
    const left = /** @type {any} */ (first.settle());
    // The next reply starts from the figure the last one left, and each of its rounds moves it a little.
    const next = createSpeedMeter(window);
    assert.deepEqual([next.read(0).steady, next.read(0).shown, next.read(0).average, next.read(0).tokens], [left.steady, left.steady, null, 0]);
    next.wrote(600, 4000);
    assert.equal(next.read(0).steady, (600 + 4000 + 1000 * (16 / 40)) / 60);
    // Rounds past the minute are let go, whatever they wrote.
    next.wrote(6000, 60_000);
    assert.deepEqual([next.read(0).steady, next.read(0).overMs], [100, STEADY_MS]);
    // Another model's writing says nothing of this one's.
    window.on("a/m-2");
    assert.deepEqual([next.read(0).steady, createSpeedMeter(window).settle()], [null, null]);
    window.on("a/m-2");
    next.wrote(500, 5000);
    assert.equal(next.read(0).steady, 100, "the same model named again keeps what it wrote");
  });

  // (fails before: yes — the owner's report of 10-27: "it rarely updates … not like some jerky snapping numbers"; the
  // figure jumped to each new reading, and only when a piece of the stream came)
  test("the figure shown eases toward the measure as time passes, never snapping; a reply's end shows it whole", () => {
    const m = createSpeedMeter();
    m.wrote(400, 4000);
    assert.equal(m.read(1000).shown, 100, "the first figure is the measure itself");
    // A round four times as fast: the measure steps, the figure follows it over time.
    m.wrote(1600, 4000);
    const at = (/** @type {number} */ now) => /** @type {number} */ (m.read(now).shown);
    const steady = /** @type {number} */ (m.read(1000).steady);
    assert.equal(steady, 250);
    const steps = [at(1000 + 100), at(1000 + 300), at(1000 + EASE_MS + 300), at(1000 + 5 * EASE_MS)];
    assert.ok(steps.every((v, i) => v > 100 && v < steady && (i === 0 || v > steps[i - 1])), "climbing, never there at once: " + steps.join(", "));
    assert.ok(steady - steps[3] < 10, "and close after a few eases: " + steps[3]);
    assert.equal(at(1000 + 5 * EASE_MS), steps[3], "read again at the same moment, it holds");
    assert.equal(m.settle()?.shown, 250);
  });

  test("too little writing says no figure; the number reads whole, to a tenth below ten", () => {
    const m = createSpeedMeter();
    m.sample(0, 100);
    m.sample(LEAST_MS - 50, 200);
    const r = m.read(LEAST_MS - 50);
    assert.deepEqual([r.steady, r.average, m.settle()], [null, null, null]);
    assert.deepEqual([0.04, 3.14, 9.96, 10, 42.4, 120.6].map(speedNumber), ["0", "3.1", "10", "10", "42", "121"]);
    assert.equal(speedWords(42.4), "42 tok/s");
  });

  test("the Speed pill: one figure, the average over the last minute of writing — while the model writes, between words and after the reply", () => {
    const state = /** @type {any} */ ({ live: { streaming: false, speed: null } });
    const spec = WIDGETS.speed(/** @type {any} */ ({ live: () => state.live }), { h: fakeH, drawIn: fakeDrawIn });
    assert.deepEqual([spec.visible?.(), spec.state(), spec.title?.()], [false, "", "Speed: no reply yet"], "nothing before a reply has streamed");
    const fig = { live: true, steady: 52.3, overMs: 23_000, counted: true, shown: 52.3, average: 48.2, tokens: 300, writingMs: 2400, settled: false };
    state.live = { streaming: true, speed: fig };
    assert.deepEqual([spec.visible?.(), spec.state(), spec.marks?.().still, spec.title?.()], [true, "52 tok/s", false, "Speed: 52 tok/s, the average over the last 23 s of writing — the model is writing"]);
    let text = textOf(spec.panel?.(fakeH, () => {}));
    for (const bit of ["Speed", "Writing now", "52", "tok/s", "Average over the last 23 s of writing", "Written", "This reply so far", "300 tokens", "Its own average", "Over 2.4 s of writing", "48 tok/s", "Each round's own count as its provider gives it", "the round being written is measured on its stream until its count lands", "Averaged over the last minute of writing", "a gap longer than 4 s isn't writing time"])
      assert.ok(text.includes(bit), `${bit} — in ${text}`);
    // (fails before: yes — the owner's of 12-14: between words the pill fell from the stream's rate to the reply's average)
    state.live = { streaming: true, speed: { ...fig, live: false } };
    assert.deepEqual([spec.state(), spec.marks?.().still, spec.title?.()], ["52 tok/s", true, "Speed: 52 tok/s, the average over the last 23 s of writing — it isn't writing this moment"]);
    text = textOf(spec.panel?.(fakeH, () => {}));
    for (const bit of ["This reply, between words", "This reply so far"]) assert.ok(text.includes(bit), `${bit} — in ${text}`);
    // The reply over: the figure it left, over a whole minute by now, here an agent's that says no count of its own.
    state.live = { streaming: false, speed: { ...fig, live: false, overMs: STEADY_MS, counted: false, settled: true } };
    assert.deepEqual([spec.state(), spec.marks?.().still, spec.title?.()], ["52 tok/s", true, "Speed: 52 tok/s, the average over the last minute of writing"]);
    text = textOf(spec.panel?.(fakeH, () => {}));
    for (const bit of ["As the last reply left it", "Average over the last minute of writing", "The last reply", "Measured on the words and the calls the stream shows"]) assert.ok(text.includes(bit), `${bit} — in ${text}`);
    // The eased figure is the one drawn.
    state.live = { streaming: true, speed: { ...fig, shown: 50.6 } };
    assert.equal(spec.state(), "51 tok/s");
    // (fails before: no — a guard the mutation pass asked for: no figure kept writing once its stream had ended)
    state.live = { streaming: false, speed: { ...fig, settled: true } };
    assert.deepEqual([spec.state(), spec.marks?.().still], ["52 tok/s", true], "the stream over, a figure still marked live is no writing");
  });

  test("the page: each turn keeps its own figures; the meter and the gauge are the shown chat's; a command keeps the speed before it", () => {
    const app = source("src/ui/harness/app.js");
    assert.match(app, /else if \(e\?\.type === "held" && Number\(e\.tokens\) > 0\) live\.meter = \{ tokens: Number\(e\.tokens\), window: e\.window \?\? null, exact: e\.exact !== false, base: live\.out \|\| 0 \};/);
    assert.doesNotMatch(app, /\blive\.held = /, "the meter's figure never takes the place of the messages the turn holds (`live.held`)");
    assert.match(app, /paintMeter\(chat\);\n {2}paintSpeed\(chat\);/, "a chat shown again: its meter and its gauge");
    const meter = app.slice(app.indexOf("function paintMeter(chat)"), app.indexOf("function meterBack(live)"));
    assert.match(meter, /composer\.setUsedAt\(chat\.live\?\.usedAt \|\| null\);\n {2}if \(chat\.live\) meterBack\(chat\.live\);/, "every meter repaint restores the running turn's own figures");
    // Each model call's prompt is kept on its chat, past the turn's end, and is the Cache's last request where it shows.
    assert.match(app, /if \(e\?\.type === "round-cache"\) \{\n\s+const call = callOf\(e\);\n\s+if \(!call\) return;\n\s+chat\.lastCall = call;\n\s+if \(chatOf\(state\.currentId\) === chat\) composer\.setCall\(call\);\n\s+return;\n\s+\}/);
    assert.match(app, /composer\.setRecord\(rec, [^\n]+\);\n {2}composer\.setCall\(chat\.lastCall \|\| null\);/, "a chat shown again: its own newest call, never another chat's");
    // Each round's own count reaches the gauge as it comes, after the words it streamed are measured.
    assert.match(app, /if \(e\?\.type === "round-written"\) \{\n[^\n]+\n\s+measureNow\(chat, live\);\n\s+live\.speed\.wrote\(Number\(e\.output\) \|\| 0, [^\n]+\);\n\s+paintSpeed\(chat\);/);
    assert.equal((app.match(/measureReply\(chat, live\);/g) || []).length, 3, "the sending page's stream and a followed turn's alike, and the calls a round writes");
    // (fails before: yes — the owner's report of 10-27: the gauge stood still while an agent wrote a file — a call's input
    // never reached the page — and was drawn only when a piece of the stream came)
    assert.match(app, /if \(e\?\.type === "round-writing"\) \{\n\s+\(live\.callChars \|\|= \{\}\)\[String\(e\.round\)\] = Number\(e\.chars\) \|\| 0;\n\s+measureReply\(chat, live\);/);
    assert.match(app, /const words = calls \+ said\(false\);\n\s+const chars = words \+ said\(true\);/, "the calls' input counts with the words; the thinking as written, never as speed");
    assert.match(app, /speedOf\(chat, live\)\.sample\(at, chars, words\);/);
    assert.match(app, /const window = \(chat\.speedWindow \|\|= createSpeedWindow\(\)\);\n\s+if \(live\.runKind\) window\.on\(`\$\{live\.upstream \|\| ""\}\/\$\{live\.model \|\| ""\}`\);\n\s+return \(live\.speed \|\|= createSpeedMeter\(window\)\);/, "the chat's writing on the model that runs the reply stands behind its figure");
    assert.match(app, /live\.speedTick = setTimeout\(\(\) => \{\n\s+live\.speedTick = 0;\n\s+if \(chat\.live === live\) paintSpeed\(chat\);\n\s+\}, SPEED_TICK_MS\);/, "drawn again on its own while the reply runs");
    assert.match(app, /if \(pausesWriting\(e\)\) live\.speed\?\.pause\(e\.type === "round-start"\);/, "a round's start says so: what the stream measured of the round before it is no count's any more");
    assert.match(app, /settleSpeed\(chat, live, !turn\.command\);/);
    assert.match(app, /settleSpeed\(chat, live, !newestOnRecord\(chat\.turns\)\?\.command\);/);
    assert.match(app, /if \(chatOf\(state\.currentId\) !== chat\) return;\n {2}const live = chat\.live;\n {2}const now = live\?\.speed\?\.read\(Date\.now\(\)\) \|\| null;/, "only the shown chat's gauge is painted");
    // A model the catalogue does not list (an alias, a name set by a command): a coding agent's by the server's answer.
    const composer = source("src/ui/harness/composer/composer.js");
    assert.match(composer, /const coder = !!viewSettings\?\.engine\?\.coder && !!inForce && \(effortLane\(inForce\)\?\.base \|\| inForce\) === raw;\n\s+modelIsAgent = coder \|\| modelRows\.some/);
  });
});

// (fails before: yes — the Hunter's find of 10-27: only a round's tools and its next round stopped the writing, so the
// wait before a try asked again counted as writing time: 500 characters after a one-second wait read as 125 tok/s)
test("a wait between a call's tries is no writing: the gauge's next words start a stretch of their own", () => {
  const waiting = { type: "turn-state", from: "calling", to: "waiting", why: "502 — trying again in 1 s", retry: { status: 502, waitMs: 1000 } };
  assert.equal(pausesWriting(waiting), true);
  assert.equal(pausesWriting({ type: "turn-state", from: "waiting", to: "calling" }), false, "the next try writes again");
  assert.equal(pausesWriting({ type: "tool-start" }), true);
  assert.equal(pausesWriting({ type: "round-start" }), true);
  assert.equal(pausesWriting({ type: "round-writing", chars: 10 }), false);
  /** The page's meter through one broken try and the next. @param {boolean} heard */
  const through = (heard) => {
    const m = createSpeedMeter();
    m.sample(10_000, 3000);
    m.sample(10_300, 3200);
    if (heard && pausesWriting(waiting)) m.pause();
    m.sample(11_300, 3700);
    return m.read(11_300);
  };
  assert.equal(through(true).writingMs, 300, "the second's wait is not writing");
  assert.equal(through(false).writingMs, 1300, "unheard, it was");
});

// HarnessV3 Compaction methods (the vault's HarnessV3-Compaction.md §5), as the owner's rules of 10-31 leave them: the
// compactor — the three kinds (the same model's summary, a side model's, an instant fold), weighed before anything is
// written, the writer and its fork of the warm cache, how a writer reads the turns (whole, folded first, slices last);
// the compaction marks the composer honors in every form, Whole included; the archive's row with a method and no text.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs, { mkdtempSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SummaryRefusal } from "../src/core/failure.js";
import { sameModel, sideAfterRefusal, summaryCallRoom, summaryMemory } from "../src/app/sessions/compactor.js";
import { createCompactor, chooseWriter, cheaperOf, pricedOf, compactionSettingsOf, summaryEstimate, filler, SUMMARY_ESTIMATE_PAST, writerWindow, roundsForkInstruction, ASSUMED_WINDOW, FORK_SUMMARY_INSTRUCTION, FORK_MIN_TOKENS, FORK_INSTRUCTION_TOKENS } from "../src/app/sessions/compactor.js";
import { compose } from "../src/app/sessions/compose.js";
import { DEFAULT_OUTPUT_TOKENS, fittedMaxTokens, messageDigest, replyHeadroom } from "../src/core/tokens.js";
import { shapePlan, compactedShapeOf } from "../src/app/sessions/shapes.js";
import { compactionHead, copyTurns, pointedOf, summaryPieces, summaryRequest, transcriptOf, SUMMARY_ESTIMATE_CEILING } from "../src/app/sessions/compaction.js";
import { resolveSettings, KNOBS } from "../src/services/session-settings.js";
import { Archive } from "../src/services/memory/archive.js";
import { compactionFacts, compactionWords } from "../src/ui/harness/lib/labels.js";
import { joinSlices } from "../src/core/trim.js";
import { estimateBodyTokens, estimateTokens } from "../src/core/tokens.js";
import { goThrough } from "../src/app/agent/still-open.js";
import { pointerLine } from "../src/core/pointer.js";
import { removeTreeSync } from "../src/files/remove-tree.js";
import { removeDirs } from "./helpers/wait.js";

/** A completed turn with one tool round: read a file, answer. `big` pads the result, `finalBig` the answer. */
const turn = (n, { big = 6000, finalBig = 0, meta = {} } = {}) => ({
  turnId: 100 + n,
  n,
  user: { role: "user", content: [{ type: "text", text: `turn ${n}: look at f${n}.txt` }] },
  work: [
    { role: "assistant", content: [{ type: "text", text: "Reading." }, { type: "tool_use", id: `t${n}`, name: "read", input: { path: `f${n}.txt` } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: `t${n}`, content: `contents of file ${n}` + (big ? " " + "x".repeat(big) : "") }] },
  ],
  final: { role: "assistant", content: [{ type: "text", text: `Turn ${n} done: f${n}.txt read.` + (finalBig ? " " + "y".repeat(finalBig) : "") }] },
  meta: { ...meta },
});
const turnsOf = (count, o = {}) => Array.from({ length: count }, (_, i) => turn(i + 1, o));
const NEW = { role: "user", content: [{ type: "text", text: "next" }] };
const settingsFor = (session) => resolveSettings({ session }).effective;
const CHAIN = { id: "c1", key: "n:c1" };
/** The composer as the service binds it: the request each way of making room would leave. */
const measureFor = (doc, window, native = null) => async ({ turns, compactions }) => {
  const c = await compose({ turns, compactions, settings: doc, newUser: NEW, model: "m", window, native });
  return { sent: c.report.sentTokens, earlier: c.report.earlierTokens, perTurn: c.report.turns.map((t) => ({ n: t.n, tokens: t.tokens })), ...(c.report.receipt ? { counted: true } : {}) };
};

/**
 * The compactor over an in-memory archive and a model that answers from the test. `turns` are mutated in place by a
 * fold compaction's marks, as the archive's rows would be. `agent`: claude/* reaches a coding agent.
 */
const written = "The user asked to compare the files. The first file was read and the rest still need checking. ".repeat(4).trim();

function rig({ turns = [], answer = async () => written, summarizer = "house-cheap", sliceConfig = {}, sliceSummarize = null, pricing = {}, subagents = null, compacted = null, agent = false, speedOf = null, timeOf = null, stillOpen = null, calibFactorFor = null } = {}) {
  const calls = [];
  const rows = [];
  const recorded = [];
  const logs = [];
  const meta = {};
  const archive = {
    metaOf: () => ({ ...meta }),
    mergeMeta: (_id, patch) => Object.assign(meta, patch),
    addCompaction(chainId, o) {
      const id = rows.length + 1;
      rows.push({ id, chainId, ...o });
      return { id, hash: o.summaryText == null ? null : "h" };
    },
    getCompactions: (/** @type {string} */ chainId) => rows.filter((r) => r.chainId === chainId),
    compactTurns(chainId, { turnIds = [], shape = "fold", marks = null, kind, method, fromTurn, toTurn, window, detail }) {
      const { id } = this.addCompaction(chainId, { fromTurn, toTurn, summaryText: null, kind, window, method, detail });
      const list = marks || turnIds.map((/** @type {number} */ turnId) => ({ turnId, shape }));
      for (const m of list) for (const t of turns) if (t.turnId === m.turnId) t.meta = { ...(t.meta || {}), compacted: { shape: m.shape, id, at: 1, ...(m.cutAfter != null ? { cutAfter: m.cutAfter } : {}) } };
      return { id, marked: list.length };
    },
    turnBodies: () => turns,
  };
  const memory = {
    archive,
    callModel: async (a) => {
      calls.push(a);
      return answer(a);
    },
    summarizerModel: () => summarizer,
    sliceConfig: () => sliceConfig,
    ...(sliceSummarize ? { sliceSummarize } : {}),
    ...(compacted ? { compacted } : {}),
  };
  // Each priced model goes to one upstream whose card prices it, as an operator would set it.
  const config = {
    get: () => ({
      rules: {},
      routes: [...Object.keys(pricing).map((match) => ({ match, upstream: "u" })), ...(agent ? [{ match: "claude/*", upstream: "claude", upstreamModel: "{1}" }] : [])],
      upstreams: [{ id: "u", type: "openai-compatible", baseUrl: "http://u", pricing }, ...(agent ? [{ id: "claude", type: "acp", acp: { command: "claude-agent-acp" } }] : [])],
    }),
  };
  const compactor = createCompactor({ memory, config, ops: { record: (...a) => recorded.push(a) }, log: (_l, m) => logs.push(m), subagents, speedOf, timeOf, stillOpen, calibFactorFor, now: () => 1000 });
  return { compactor, calls, rows, recorded, logs, meta };
}
/** One run of the compactor at the manual door, the session's own document and window. */
const runWith = (r, { doc, turns, compactions = [], window = 20000, method = null, sessionModel = "m", trigger = "manual", guard = null, signal = null, onStep = null }) =>
  r.compactor.run({ chain: CHAIN, doc, turns, compactions, sessionModel, window, measure: measureFor(doc, window), trigger, method, guard, signal, onStep });

// (the guard Phase 1's M6 checked: since Phase 2 every caller hands a part-of-the-window summary a writer that cannot
// fork, so the guard is out of reach through them — it is writeSummary's own rule, tested on its own)
test("writeSummary forks the warm cache only when the summary stands for the whole window, whatever writer it is handed", async () => {
  /** @type {any[]} */
  const forks = [];
  const subagents = { forkCall: async (/** @type {any[]} */ ...a) => (forks.push(a), { ok: true, text: "FORKED" }) };
  const r = rig({ subagents });
  const list = turnsOf(3);
  const writer = { model: "m", fork: true, why: "", cost: null };
  const part = await r.compactor.writeSummary({ chain: CHAIN, list, lead: null, whole: false, writer });
  assert.equal(part.how, "call");
  assert.equal(forks.length, 0, "a summary of part of the window never forks: the cache holds the whole of it");
  const whole = await r.compactor.writeSummary({ chain: CHAIN, list, lead: null, whole: true, writer });
  assert.equal(whole.how, "fork");
  assert.equal(forks.length, 1);
});

test("before the turn's first round both the saved fork and the transcript fallback get an idle limit", async () => {
  const forks = [];
  const subagents = { forkCall: async (_id, _prompt, options) => { forks.push(options); return null; } };
  const r = rig({ subagents, speedOf: () => ({ ttftMs: 62000, tps: 25, calls: 5 }) });
  const writer = { model: "m", fork: true, why: "", cost: null };
  const result = await r.compactor.writeSummary({ chain: CHAIN, list: turnsOf(2), lead: null, whole: true, writer, inTurn: true });
  assert.equal(forks[0].idleMs, 124000);
  assert.equal(result.how, "call");
  assert.equal(r.calls[0].inTurn, true);
});

async function readWithWindow({ turns, window = 500_000, policy = {}, factor = 1, answer = "word ".repeat(1600), ceiling = DEFAULT_OUTPUT_TOKENS }) {
  const doc = settingsFor({ context: { compaction: { writer: "model", instantTokens: 0 } } });
  const sliced = [], steps = [];
  const r = rig({
    turns, sliceConfig: policy, pricing: { "house-cheap": { contextTokens: window, maxOutputTokens: ceiling } },
    calibFactorFor: (_cfg, model) => model === "house-cheap" ? factor : null,
    answer: async ({ system, user, maxTokens }) => {
      const input = estimateBodyTokens({ system, messages: [{ role: "user", content: user }] }, "conversation", factor);
      if (input + maxTokens > window || maxTokens > ceiling) throw new Error("request exceeds the writer's limits");
      return answer;
    },
    sliceSummarize: async (o) => {
      sliced.push(o);
      o.onProgress({ message: "first slice", percent: 0 });
      return { text: "Slices landed", calls: 2 };
    },
  });
  const on = { chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 1_000_000, measure: measureFor(doc, 1_000_000) };
  const plan = (await r.compactor.plan(on)).methods.summary;
  const out = await r.compactor.run({ ...on, trigger: "manual", method: "summary", onStep: (s) => steps.push(s) });
  assert.ok(out.ok, out.error);
  assert.equal(sliced.length, Number(out.how === "slices"));
  if (plan.reads === "slices") {
    assert.equal(sliced[0].windowTokens, window);
    assert.equal(steps.find(s => s.message === "first slice").planned, plan.slices);
    assert.equal(plan.slices, Math.ceil(plan.transcriptTokens / plan.sliceBudget));
  }
  return { ...r, plan, out, sliced, steps };
}

test("a 500K writer reads 230K folded in one call independent of its slice ceiling", async () => {
  for (const maxSliceTokens of [100_000, 50_000]) {
    const { plan, calls, out } = await readWithWindow({ turns: turnsOf(4, { big: 125_000, finalBig: 201_000 }), policy: { maxSliceTokens } });
    assert.ok(plan.transcriptTokens > 229_000 && plan.transcriptTokens < 231_000, String(plan.transcriptTokens));
    assert.deepEqual([plan.reads, plan.slices, plan.sliceBudget, out.how, calls.length], ["folded", 1, maxSliceTokens, "call", 1]);
    assert.doesNotMatch(calls[0].user, /contents of file/);
    assert.equal(calls[0].maxTokens, DEFAULT_OUTPUT_TOKENS);
  }
});

test("the slice ceiling changes counts only after a folded reading outgrows the writer", async () => {
  for (const [window, finalBig, maxSliceTokens, count] of [[500_000, 347_000, 100_000, 4], [500_000, 347_000, 50_000, 8], [128_000, 131_000, 100_000, 2]]) {
    const { plan, calls, out } = await readWithWindow({ window, turns: turnsOf(4, { finalBig }), policy: { maxSliceTokens } });
    assert.deepEqual([plan.reads, plan.slices, out.how, calls.length], ["slices", count, "slices", 0]);
  }
});

test("the writer's calibrated request fits at the edge with room for its full reply", async () => {
  const window = 128_000, policy = { sliceBudgetFraction: 0.95 }, factor = 1.25;
  const edge = summaryCallRoom({ window, policy, ceiling: DEFAULT_OUTPUT_TOKENS }).request;
  const turns = turnsOf(1, { big: 0 });
  const request = () => estimateBodyTokens(summaryRequest(transcriptOf(summaryPieces(null, turns))), "conversation", factor);
  turns[0].final.content[0].text += " w".repeat(Math.floor((edge - request()) / factor));
  const sent = request();
  assert.ok(sent <= edge && sent >= edge - 2, String(sent - edge));
  const { plan, calls } = await readWithWindow({ turns, window, factor, policy });
  assert.equal(plan.reads, "whole");
  const [a] = calls;
  const weighed = estimateBodyTokens({ system: a.system, messages: [{ role: "user", content: a.user }] }, "conversation", factor);
  assert.equal(weighed, sent);
  assert.equal(a.maxTokens, window - sent - replyHeadroom(window));
  turns[0].final.content[0].text += " w".repeat(100);
  const over = await readWithWindow({ turns, window, factor, policy });
  assert.equal(over.out.how, "slices");
  assert.equal(over.plan.reads, "slices");
});

test("the compaction row explains a last measurement that changed one call to slices", () => {
  const detail = { model: "writer", how: "slices", calls: 2 };
  assert.doesNotMatch(compactionFacts({ detail }), /one call/);
  assert.match(compactionFacts({ detail: { ...detail, slicedBecause: "size" } }), /in 2 slices.*too large for one call/);
});

test("an empty or hollow single reply falls back to slices without saving the short answer", async () => {
  for (const answer of ["x ".repeat(51), ""]) {
    const { rows, calls, out, plan } = await readWithWindow({ turns: turnsOf(4, { finalBig: 260_000 }), answer, policy: { maxSliceTokens: 0 } });
    assert.deepEqual([plan.reads, calls.length, out.how, rows[0].summaryText], ["whole", 1, "slices", "Slices landed"]);
    assert.match(compactionFacts(rows[0]), /in 2 slices.*first reply was too short/);
    assert.match(out.note, /first reply was too short/);
  }
  const off = await readWithWindow({ turns: turnsOf(4, { finalBig: 260_000 }), answer: "concise", policy: { minSummaryPercent: 0 } });
  assert.equal(off.out.how, "call");
});

test("a writer's output ceiling can limit a single reading even inside a large window", async () => {
  const options = { window: 500_000, ceiling: 8192 };
  const small = await readWithWindow({ ...options, turns: turnsOf(4, { finalBig: 90_000 }) });
  assert.deepEqual([small.plan.reads, small.calls[0].maxTokens], ["whole", 8192]);
  const big = await readWithWindow({ ...options, turns: turnsOf(4, { finalBig: 150_000 }) });
  assert.deepEqual([big.plan.reads, big.out.how, big.calls.length], ["slices", "slices", 0]);
});

test("one transfer pass can write multiple slices", async () => {
  const turns = turnsOf(4, { finalBig: 3800 });
  const doc = settingsFor({ context: { compaction: { instantTokens: 0 } } });
  const order = [];
  const r = rig({ turns, pricing: { m: { contextTokens: 6500 } }, sliceConfig: { maxSliceTokens: 2000 }, sliceSummarize: async () => {
    order.push("slices");
    return { text: "SLICED SUMMARY", calls: 3 };
  } });
  const out = await r.compactor.run({
    chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000), trigger: "line",
    transfer: (model) => { order.push(model); return { message: "Making room" }; },
  });
  assert.equal(out.ok, true);
  assert.deepEqual(order, ["m", "slices"]);
  assert.match(out.note, /in 3 slices/);
  assert.equal(r.calls.length, 0);
});

test("a spent transfer can still fold locally but cannot write after the destination changes", async () => {
  const doc = settingsFor({ context: { compaction: { instantTokens: 0 } } });
  const turns = turnsOf(4, { big: 12000 });
  const r = rig();
  const opts = { chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000),
    trigger: /** @type {const} */ ("line"), transfer: () => "a writer already started", fallback: true };
  const stale = await r.compactor.run({ ...opts, guard: () => "destination changed" });
  assert.equal(stale.ok, false);
  const local = await r.compactor.run(opts);
  assert.equal(local.ok, true);
  assert.equal(local.method, "fold");
  assert.equal(r.calls.length, 0);
});

test("a transfer fork that really started cannot be retried or charged again over the transcript", async () => {
  const writer = { model: "m", fork: true, why: "", cost: null };
  let retry;
  const r = rig({ subagents: { forkCall: async (/** @type {any[]} */ ...a) => {
    retry = a[2].retry;
    return { ok: false, error: "writer failed" };
  } } });
  await assert.rejects(r.compactor.writeSummary({ chain: CHAIN, list: turnsOf(2), lead: null, whole: true, writer, transfer: true }), /writer failed/);
  assert.equal(retry, false);
  assert.equal(r.calls.length, 0);
});

// (fails before: yes — the range read for 0.9.94: a transfer's fork of the running turn that went out and failed was
// summarized again over the transcript, a second paid pass in one transfer)
test("a transfer's fork of the running turn that went out is not charged again over the transcript", async () => {
  const writer = { model: "m", fork: true, why: "", cost: null };
  const r = rig();
  const cache = /** @type {any} */ ({ state: "warm", leftMs: 100_000, tokens: 3000, model: "m" });
  /** @param {any} answer */
  const write = (answer) => r.compactor.writeSummary({ chain: CHAIN, list: turnsOf(2), lead: null, whole: true, writer, transfer: true, live: { cache, write: async () => answer } });
  await assert.rejects(write({ error: "writer failed" }), /writer failed/);
  await assert.rejects(write({ text: "" }), /the fork returned no summary/);
  assert.equal(r.calls.length, 0);
});

// (fails before: yes — a compaction said nothing of where it was, and its calls named no job, so its progress could not
// be told from the session's other calls; HarnessV3-FailurePoints §5.1 item 3)
test("each writer says its step, and its calls carry the compaction's job", async () => {
  /** @type {any[]} */
  const steps = [];
  /** @type {any[]} */
  const forks = [];
  /** @type {any[]} */
  const sliced = [];
  const onStep = (/** @type {any} */ s) => steps.push(s);
  const subagents = { forkCall: async (/** @type {any[]} */ ...a) => (forks.push(a), { ok: true, text: "FORKED" }) };
  const r = rig({
    subagents, pricing: { m: { contextTokens: 6500 } },
    sliceConfig: { maxSliceTokens: 2000 },
    sliceSummarize: async (/** @type {any} */ o) => {
      sliced.push(o);
      o.onProgress({ step: "trim", message: "summarizing slice 1", percent: 40 });
      return { text: "SLICED", calls: 1 };
    },
  });
  const writer = { model: "m", fork: true, why: "", cost: null };
  await r.compactor.writeSummary({ chain: CHAIN, list: turnsOf(3), lead: null, whole: true, writer, job: "job-1", onStep });
  assert.equal(forks[0][2].job, "job-1", "the fork");
  await r.compactor.writeSummary({ chain: CHAIN, list: turnsOf(3, { big: 400 }), lead: null, whole: false, writer, job: "job-1", onStep });
  assert.equal(r.calls.at(-1).jobId, "job-1", "the one call");
  await r.compactor.writeSummary({ chain: CHAIN, list: turnsOf(4, { finalBig: 3800 }), lead: null, whole: false, writer, job: "job-1", onStep });
  assert.equal(sliced[0].jobId, "job-1", "the slice pass");
  assert.deepEqual(steps, [
    { message: "a fork of the session's own request writes the summary (m)" },
    { message: "m writes the summary in one call" },
    { message: "summarizing slice 1", percent: 40, planned: 3 },
  ]);
  // A run hands its job and its sink to the writer.
  steps.length = 0;
  const doc = settingsFor({});
  const turns = turnsOf(3);
  const out = await r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000), trigger: "manual", method: "summary", job: "job-2", onStep });
  assert.equal(out.ok, true, out.ok ? "" : out.error);
  assert.ok(steps.length > 0 && [...forks.slice(1).map((f) => f[2].job), ...r.calls.slice(1).map((c) => c.jobId)].includes("job-2"), "the run's writer carried its job");
});

// ---- the marks: compaction's shapes ---------------------------------------------------------------------------------

// (fails before: yes — shapePlan had no marks; plain kept every turn raw, so a fold compaction could never make room there)
test("shapePlan: a compaction mark holds under Whole; in the other forms it is a floor", () => {
  assert.deepEqual(shapePlan(3, "plain", ["fold", null, null]), ["fold", "raw", "raw"], "Whole renders the mark");
  assert.deepEqual(shapePlan(4, "fold+2", [null, null, "fold", null]), ["fold", "fold", "fold", "raw"], "a mark below the plan takes the turn down");
  assert.deepEqual(shapePlan(3, "fold", ["raw", null, null]), ["fold", "fold", "fold"], "a mark above the plan holds nothing up");
  assert.equal(compactedShapeOf({ meta: { compacted: { shape: "fold", id: 1 } } }), "fold");
  assert.equal(compactedShapeOf({ meta: {} }), null, "no mark");
});

// (fails before: yes — a mark of a shape no turn takes any more read as no mark, so the turns a digest compaction had
// marked `summary` went whole again under Whole, every tool result back in the request)
test("a compaction's mark of a shape no turn takes any more folds the turn: it was compacted, and it never goes whole again", async () => {
  assert.deepEqual(shapePlan(3, "plain", ["summary", "summary", null]), ["fold", "fold", "raw"]);
  assert.equal(compactedShapeOf({ meta: { compacted: { shape: "summary", id: 4 } } }), "fold");
  const turns = turnsOf(3);
  const marked = turns.map((t, i) => (i < 2 ? { ...t, meta: { ...t.meta, compacted: { shape: "summary", id: 4, at: 1 } } } : t));
  const c = await compose({ turns: marked, settings: settingsFor({}), newUser: NEW, model: "m" });
  assert.deepEqual(c.report.turns.map((t) => [t.shape, t.compacted]), [["fold", true], ["fold", true], ["raw", false]]);
});

// (fails before: yes — compose read no marks, and the freeze recorded whatever rendered)
test("compose: marked turns render at their mark under Whole and are reported as compacted; a form folds what is not marked", async () => {
  const marked = (t, shape) => ({ ...t, meta: { ...t.meta, compacted: { shape, id: 9, at: 1 } } });
  const turns = turnsOf(3);
  const plain = await compose({ turns: [marked(turns[0], "fold"), marked(turns[1], "fold"), turns[2]], settings: settingsFor({}), newUser: NEW, model: "m" });
  assert.deepEqual(plain.report.turns.map((t) => [t.shape, t.compacted]), [["fold", true], ["fold", true], ["raw", false]]);
  const whole = await compose({ turns, settings: settingsFor({}), newUser: NEW, model: "m" });
  assert.ok(plain.report.sentTokens < whole.report.sentTokens / 2, "the folds made room under Whole");
  // A fresh agent session's Folded, newest 2 whole, with a fold mark on a turn it keeps whole: rendered folded.
  const f2 = await compose({ turns: [turns[0], marked(turns[1], "fold"), turns[2]], settings: settingsFor({}), form: "fold+2", newUser: NEW, model: "m" });
  assert.deepEqual(f2.report.turns.map((t) => [t.shape, t.compacted]), [["fold", false], ["fold", true], ["raw", false]]);
});

// ---- the plan: every way weighed, nothing written -----------------------------------------------------------------

// (fails before: yes — the owner's of 12-07: "the instant fold should not keep last three turns as full. every tool call
// should just be folded out"; the newest turn was kept whole)
test("plan: fold and summary weighed by composing each; the fold folds every turn, the newest too; it says what it leaves of the earlier turns", async () => {
  const turns = turnsOf(5);
  const doc = settingsFor({});
  const r = rig({ turns });
  const p = await r.compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) });
  assert.equal(p.method, "summary", "the default method is one summary");
  assert.equal(p.instantTokens, 20000);
  assert.equal(p.methods.fold.turns, 5, "turns 1–5: none kept whole");
  assert.ok(p.methods.fold.after < p.now && p.methods.fold.possible, `${p.methods.fold.after} of ${p.now}`);
  assert.equal(p.methods.fold.calls, 0);
  const folded = await measureFor(doc, 20000)({ turns: turns.map((t) => ({ ...t, meta: { compacted: { shape: "fold", id: 0, at: 0 } } })), compactions: [] });
  // Changed in the open (the lead's X12 C2): the turns it folds alone, each as the composer weighs it.
  assert.equal(p.methods.fold.earlier, folded.perTurn.reduce((s, t) => s + t.tokens, 0), "what the fold leaves of the turns it folds, as the composer weighs them");
  assert.ok(p.methods.fold.earlier < p.methods.fold.after, "the earlier turns alone: no system prompt, no new message");
  assert.equal(p.methods.summary.headTurns, 5); assert.equal(p.methods.summary.model, "m", "no writer chosen: the session's model");
  assert.deepEqual(Object.keys(p.methods), ["fold", "summary"], "no tail, no least lossy, no newest");
  assert.equal(r.calls.length, 0, "a plan calls no model");
  assert.equal(r.rows.length, 0, "and writes nothing");
  assert.equal(turns[1].meta.compacted, undefined, "the turns it weighed are untouched");
});

// (fails before: no — the lead's X12 C1, pinned: the destination's prompt and tools are counted once beside the history,
// and are never part of what a fold leaves, what the instant line counts or what a writer reads)
test("the destination's prompt and tools are counted once beside the turns: never folded, never read by a writer", async () => {
  const turns = turnsOf(3);
  const doc = settingsFor({});
  const composed = (/** @type {number} */ fixed, /** @type {any[]} */ ts = turns, /** @type {any[]} */ compactions = []) => compose({ turns: ts, compactions, settings: doc, newUser: NEW, model: "m", window: 200000, fixed });
  const [bare, heavy] = [(await composed(0)).report, (await composed(30000)).report];
  assert.equal(heavy.fixedTokens, 30000);
  assert.equal(heavy.sentTokens, bare.sentTokens, "the history's figure holds none of it");
  assert.equal(heavy.earlierTokens, bare.earlierTokens);
  /** @param {number} fixed */
  const measure = (fixed) => async (/** @type {any} */ { turns: ts, compactions }) => {
    const c = (await composed(fixed, ts, compactions)).report;
    return { sent: c.sentTokens + c.fixedTokens, earlier: c.earlierTokens, perTurn: c.turns.map((t) => ({ n: t.n, tokens: t.tokens })) };
  };
  const plan = (/** @type {number} */ fixed) => rig({ turns }).compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 200000, measure: measure(fixed) });
  const [p0, p1] = [await plan(0), await plan(30000)];
  assert.equal(p1.now - p0.now, 30000, "counted once in what the session holds");
  assert.equal(p1.methods.fold.after - p0.methods.fold.after, 30000, "and once after a fold: never folded");
  assert.equal(p1.methods.fold.earlier, p0.methods.fold.earlier, "nor in what the instant line counts");
  assert.equal(p1.methods.summary.transcriptTokens, p0.methods.summary.transcriptTokens, "nor in what a writer reads");
});

// (fails before: yes — the lead's X12 C2: the instant line counted the summary before the turns, so right after a
// compaction a long summary over a few small turns was never folded at once: the owner's chat read 17,715 earlier tokens
// with no turn in its window)
test("plan: the instant line counts the turns a fold folds alone, never the summary before them", async () => {
  const turns = turnsOf(3, { big: 200 });
  const head = { id: 1, from_turn: 1, to_turn: 1, kind: "plain", method: "summary", text: `EARLIER: ${"the work so far. ".repeat(1500)}` };
  const plan = async (/** @type {number} */ line) => {
    const doc = settingsFor({ context: { compaction: { instantTokens: line } } });
    return { doc, p: await rig({ turns }).compactor.plan({ chain: CHAIN, doc, turns, compactions: [head], sessionModel: "m", window: 200000, measure: measureFor(doc, 200000) }) };
  };
  const { doc, p } = await plan(2000);
  const marks = turns.map((t) => (t.n > 1 ? { ...t, meta: { compacted: { shape: "fold", id: 0, at: 0 } } } : t));
  const folded = await measureFor(doc, 200000)({ turns: marks, compactions: [head] });
  assert.ok(folded.earlier > 2000, `the summary and the turns weigh ${folded.earlier}, over the line`);
  assert.equal(p.methods.fold.earlier, folded.perTurn.filter((t) => t.n > 1).reduce((s, t) => s + t.tokens, 0), "the turns it folds, as they go folded");
  assert.ok(p.methods.fold.earlier <= 2000, String(p.methods.fold.earlier));
  assert.equal(p.methods.fold.instant, true, "within the line: an instant fold");
  const over = (await plan(Math.max(1, p.methods.fold.earlier - 1))).p.methods.fold;
  assert.equal(over.instant, false, "the turns it folds over the line: not instant");
  assert.match(String(over.instantWhy), /of the turns it folds, over the/);
});

// (fails before: yes — the plan had no line, no settings, no summary size or slice budget, no writer windows, and a
// warm cache too full to fork was quoted at the fork's price)
test("plan, the preview's figures: the line and the settings, the summary's size and slice budget, each writer's window, and prices for what would really run", async () => {
  const turns = turnsOf(4, { finalBig: 400 });
  const doc = settingsFor({ context: { compaction: { writer: "model", thresholdPercent: 80 } } });
  const pricing = { m: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }, "house-cheap": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 } };
  const warm = (tokens) => ({ cacheOf: () => ({ state: "warm", leftMs: 120_000, tokens, model: "m", thinking: null }), forkCall: async () => null });
  const planWith = (sub, d = doc) => rig({ turns, pricing, subagents: sub }).compactor.plan({ chain: CHAIN, doc: d, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(d, 20000) });
  const p = await planWith(warm(2000));
  assert.deepEqual([p.line, p.mode, p.method, p.writer], [16000, "ask", "summary", "model"]);
  assert.ok(p.methods.summary.summaryTokens >= 1000, "a summary's size, ≈ (6% of what it reads, at least 1,000)");
  assert.ok(p.methods.summary.sliceBudget > 0 && p.methods.summary.slices === 1, "one call fits the writer's window");
  assert.equal(p.methods.summary.model, "house-cheap", "writer model: memory's model, none named");
  assert.deepEqual([p.writers.side.model, p.writers.side.window, p.writers.side.windowSource], ["house-cheap", ASSUMED_WINDOW, "assumed"], "nobody states the side model's window: 128K assumed, and said");
  assert.equal(p.writers.session.window, 20000);
  // Metered (Providers P4): what each pays is its list price, said beside it.
  assert.equal(p.methods.summary.listCost, p.methods.summary.cost);
  assert.deepEqual([p.methods.fold.cost, p.methods.fold.listCost], [0, 0], "a fold is free at any price");
  assert.deepEqual([p.writers.session.listCost, p.writers.side.listCost], [p.writers.session.cost, p.writers.side.cost]);
  assert.equal(p.writers.side.cost, Math.round(((p.writers.side.transcriptTokens * 1 + p.writers.side.summaryTokens * 5) / 1e6) * 1e6) / 1e6, "the side model is priced as the transcript's plain input");
  // Warm with room: the same model can fork, and is priced as a cache read.
  assert.ok(p.writers.cache.forkRoom >= FORK_MIN_TOKENS, `room for a summary: ${p.writers.cache.forkRoom}`);
  assert.deepEqual([p.writers.session.fork, p.writers.session.reads], [true, "fork"]);
  assert.equal(p.writers.session.cost, Math.round(((2000 * 0.5 + FORK_INSTRUCTION_TOKENS * 6.25 + p.writers.session.summaryTokens * 25) / 1e6) * 1e6) / 1e6, "the kept conversation read from the cache, the instruction written, the summary out");
  assert.deepEqual([p.methods.fold.exact, p.methods.summary.exact], [true, false], "what is composed as it would be, and what is weighed with a stand-in (≈)");
  // Warm but full: the kept request leaves no summary's room under the window — no fork, priced as the transcript call.
  const full = await planWith(warm(19_000));
  assert.equal(full.writers.cache.state, "warm");
  assert.equal(full.writers.cache.forkRoom, null, "too full to fork");
  assert.deepEqual([full.writers.session.fork, full.writers.session.reads], [false, "whole"]);
  const tight = await planWith(warm(2000 + p.writers.cache.forkRoom - 3000));
  assert.equal(tight.writers.cache.forkRoom, 3000, "room for the summary alone");
  const short = await planWith(warm(2000 + p.writers.cache.forkRoom - 2047));
  assert.equal(short.writers.cache.forkRoom, null, "below the minimum for a short summary");
  // Room under the window, but not above the kept thinking budget: the fork would have to change it and miss the cache.
  const thinking = await planWith({ cacheOf: () => ({ state: "warm", leftMs: 120_000, tokens: 2000, model: "m", thinking: 17_000 }), forkCall: async () => null });
  assert.equal(thinking.writers.cache.forkRoom, null);
  assert.equal(thinking.writers.session.fork, false);
  // (fails before: yes — the preview held the fork to the kept request's max_tokens, or to nothing: a fork is Filament's
  // own call and asks for the most the model can write, as forkCall does; HarnessV3-FailurePoints §13)
  const roomy = await rig({ turns, pricing, subagents: warm(2000) }).compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 1_000_000, measure: measureFor(doc, 1_000_000) });
  assert.equal(roomy.writers.cache.forkRoom, DEFAULT_OUTPUT_TOKENS, "a roomy window: the most the model can write (no ceiling stated here)");
});

// (fails before: yes — marking turns the strategy already folds was "possible" and wrote a compaction that freed nothing)
test("plan: a mark that renders no smaller than the turns already go frees nothing, and says so", async () => {
  // Turns of words alone: a fold of one is its own words.
  const turns = turnsOf(4).map((t) => ({ ...t, work: [] }));
  const doc = settingsFor({});
  const r = rig({ turns });
  const p = await r.compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) });
  assert.equal(p.methods.fold.turns, 4, "turns 1–4 would be marked…");
  assert.equal(p.methods.fold.possible, false, "…but a turn of words alone folds to the same words");
  assert.match(p.methods.fold.why, /folding frees nothing/);
  const out = await runWith(r, { doc, turns, method: "fold" });
  assert.deepEqual({ ok: out.ok, status: out.status }, { ok: false, status: 409 });
  assert.equal(r.rows.length, 0, "nothing written");
});

// ---- the local methods ----------------------------------------------------------------------------------------------

// (fails before: yes — the owner's of 12-07: the newest turn was kept whole, and a second fold found its last rounds)
test("run fold: every turn marked fold in one row with no text, the newest too; no model; the next request composes them folded", async () => {
  const turns = turnsOf(4);
  const doc = settingsFor({});
  const r = rig({ turns });
  const before = (await measureFor(doc, 20000)({ turns, compactions: [] })).sent;
  const out = await runWith(r, { doc, turns, method: "fold", trigger: "line" });
  assert.equal(out.ok, true);
  assert.deepEqual({ method: out.method, kind: out.kind, fromTurn: out.fromTurn, toTurn: out.toTurn, chars: out.chars, how: out.how }, { method: "fold", kind: "plain", fromTurn: 1, toTurn: 4, chars: 0, how: "local" });
  assert.equal(r.calls.length, 0, "a fold calls no model");
  assert.deepEqual(r.rows.map((x) => ({ summaryText: x.summaryText, method: x.method, kind: x.kind })), [{ summaryText: null, method: "fold", kind: "plain" }]);
  assert.deepEqual(turns.map((t) => compactedShapeOf(t)), ["fold", "fold", "fold", "fold"], "the newest turn folded too");
  const after = (await measureFor(doc, 20000)({ turns, compactions: [] })).sent;
  assert.ok(after < before / 2, `${before} → ${after}`);
  assert.equal(out.after, after, "the preview's figure is the composition's own");
  assert.match(out.note, /turns 1–4 folded at the compaction line/);
  assert.equal(r.recorded[0][0], "compaction");
  // A second fold has nothing left to do.
  const again = await runWith(r, { doc, turns, method: "fold" });
  assert.deepEqual({ ok: again.ok, status: again.status }, { ok: false, status: 409 });
  assert.match(again.error, /every turn is folded already/);
});

// (fails before: yes — the figure before a compaction read as counted where it was Filament's estimate alone, as the
// owner's 612k of 12-19 did)
test("a compaction's figure before it says ≈ unless the provider's count of the history stands behind it", async () => {
  const doc = settingsFor({});
  const native = { model: "m", upstream: "u" };
  for (const counted of [false, true]) {
    const turns = turnsOf(4);
    if (counted) {
      const { body } = await compose({ turns, compactions: [], settings: doc, newUser: NEW, model: "m", window: 20000, native });
      turns[3].meta = { facts: { context: { receipt: { ...native, input: 9000, output: 0, prefix: messageDigest(body.messages.slice(0, -2)), reply: messageDigest([turns[3].final]) } } } };
    }
    const r = rig({ turns });
    const out = await r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000, native), trigger: "manual", method: "fold" });
    assert.equal(out.ok, true, out.error);
    assert.equal(r.rows[0].detail.beforeEstimated, counted ? undefined : true);
    assert.match(compactionFacts(r.rows[0]), counted ? /^ · 9[\d.]*k → / : /^ · ≈\d/);
  }
});

// ---- the summaries: who writes them, and how ------------------------------------------------------------------------

// (fails before: yes — a summary row carried the summary alone, and the preview weighed nothing after it)
test("after a summary the files its turns used come back as they are on disk, less what kept turns show; the preview weighs them (HarnessV3-AtHome AH-D9 b)", async () => {
  const root = mkdtempSync(join(tmpdir(), "filament-compactor-back-"));
  const empty = mkdtempSync(join(tmpdir(), "filament-compactor-empty-"));
  try {
    for (const n of [1, 2, 3, 4]) writeFileSync(join(root, `f${n}.txt`), `file ${n} as it is now\n`);
    const doc = settingsFor({});
    const go = (/** @type {any[]} */ turns, /** @type {string} */ method, /** @type {string} */ where) => {
      const r = rig({ turns });
      return r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 200_000, measure: measureFor(doc, 200_000), trigger: "manual", method, root: where }).then((out) => ({ out, r }));
    };
    const s = await go(turnsOf(4), "summary", root);
    assert.equal(s.out.ok, true, s.out.error);
    const back = s.r.rows[0].attached;
    assert.deepEqual(back.files.map((/** @type {any} */ f) => f.path), ["f4.txt", "f3.txt", "f2.txt", "f1.txt"], "newest first");
    assert.ok(back.text.includes('<file path="f4.txt">\n     1\tfile 4 as it is now\n</file>'), back.text);
    const turns = turnsOf(4);
    // Nothing on disk to bring back: no file in the row's block, its last reply alone.
    const none = await go(turnsOf(4), "summary", empty);
    assert.deepEqual(none.r.rows[0].attached.files, []);
    assert.ok(!none.r.rows[0].attached.text.includes("<file"), none.r.rows[0].attached.text);
    // The preview weighs the block the summary would bring back.
    const weigh = (/** @type {string} */ where) => rig({ turns }).compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 200_000, measure: measureFor(doc, 200_000), root: where });
    const [withBack, without] = [await weigh(root), await weigh(empty)];
    assert.ok(withBack.methods.summary.after > without.methods.summary.after, `${withBack.methods.summary.after} > ${without.methods.summary.after}`);
  } finally {
    removeTreeSync(root);
    removeTreeSync(empty);
  }
});

// (fails before: yes — the owner's plan of 11-02, Phase 4: a summary kept what the conversation said of the dev server
// its agent had started, or left it out, and the agent after it started it again)
test("after a summary what is still open in the chat comes back last, as it stood when the summary was written; nothing open, no block", async () => {
  const doc = settingsFor({});
  const line = "- background command bg_k2: `npm run dev` in /p, running for 12 min";
  /** @type {string[]} */
  const asked = [];
  /** @type {string[]} */
  const told = [];
  const go = async (/** @type {string[]} */ open) => {
    const turns = turnsOf(4);
    const r = rig({ turns, stillOpen: { lines: (/** @type {string} */ chainId) => (asked.push(chainId), open), told: (/** @type {string} */ chainId) => void told.push(chainId), untold: () => assert.fail("no own compaction here") } });
    const out = await r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 200_000, measure: measureFor(doc, 200_000), trigger: "manual", method: "summary", root: "" });
    assert.equal(out.ok, true, out.error);
    return r.rows[0].attached;
  };
  const back = await go([line]);
  // The row keeps no word of filament_recall: the composer says it to a reader that has it (the owner's of 11-09, D6).
  assert.equal(back.text, `[Filament brought these back after the summary: what was still open as the summary was written, and your reply that ended turn 4, which the person's message after the summary answers. What was open still is unless a later message says it ended: read a command's output or stop it by its id rather than starting it again. ${goThrough("what was open")}]\n\n<open>\n${line}\n</open>\n\n<last-reply turn="4">\nTurn 4 done: f4.txt read.\n</last-reply>`);
  assert.ok(asked.every((c) => c === "c1") && asked.length > 0, "the chat's own");
  // (fails before: yes — the owner's plan of 11-02, Phase 4b: nothing kept that the chat's agent heard the list, so a
  // turn's start could not tell what changed since)
  assert.deepEqual(told, ["c1"], "its main agent heard the list once the summary landed");
  assert.ok(!(await go([])).text.includes("<open>"), "nothing open: no list");
  assert.deepEqual(told, ["c1", "c1"], "a summary with nothing open: the agent heard that too");
});

// (fails before: yes — the owner's plan of 11-02, Phase 4b: the agent compacting its own session on request said nothing
// of what was still open, and nothing after it did)
test("the agent's own compaction of its session: its row once the agent says it compacted, and its next turn's first prompt says what is still open; one that failed, nothing", async () => {
  const turns = turnsOf(3);
  /** @type {string[]} */
  const untold = [];
  const r = rig({ turns, stillOpen: { lines: () => [], told: () => assert.fail("no summary of Filament's here"), untold: (/** @type {string} */ chainId) => void untold.push(chainId) } });
  const out = await r.compactor.own({ chain: CHAIN, turns, compactions: [], model: "claude/sonnet", trigger: "manual", fork: false, agent: async ({ record }) => (record({ summary: "MINE", tokensBefore: 900, tokensAfter: 100, ms: 5, forked: false, instructed: true }), { summary: "MINE", tokensBefore: 900, tokensAfter: 100, ms: 5, forked: false, instructed: true }) });
  assert.equal(out.ok, true, /** @type {any} */ (out).error);
  assert.deepEqual(untold, ["c1"]);
  const failed = await r.compactor.own({ chain: CHAIN, turns: turnsOf(4), compactions: [], model: "claude/sonnet", trigger: "manual", fork: false, agent: async () => { throw new Error("no session"); } });
  assert.equal(failed.ok, false);
  assert.deepEqual(untold, ["c1"], "an own compaction that never happened tells nothing");
  // (fails before: yes — asked again with no turn since, its refusal did not say the room was made already, so a card's
  // Compact and send held the message back)
  const again = /** @type {any} */ (await r.compactor.own({ chain: CHAIN, turns, compactions: [{ id: 1, method: "own", from_turn: 1, to_turn: 3 }], model: "claude/sonnet", trigger: "manual", fork: false, agent: async () => assert.fail("not asked: no turn has finished since") }));
  assert.deepEqual([again.ok, again.status, again.covered], [false, 409, true]);
});

// (fails before: yes — the lead's X14a: the agent's compaction the chat keeps a row of already, heard again, was a
// second row)
test("the agent's own compaction it names, heard again: the chat's row of it stands, no second row; its figure about the agent's own", async () => {
  const turns = turnsOf(3);
  const r = rig({ turns, stillOpen: { lines: () => [], told: () => {}, untold: () => {} } });
  const facts = { summary: "MINE", tokensBefore: 900, tokensAfter: 100, ms: 5, forked: false, instructed: true, compactionId: "u_9", bare: true };
  const o = { chain: CHAIN, turns, compactions: [], model: "claude/sonnet", upstream: "claude", share: 40, trigger: /** @type {const} */ ("manual"), fork: false, agent: async (/** @type {any} */ { record }) => (record(facts), facts) };
  const first = /** @type {any} */ (await r.compactor.own(o));
  assert.deepEqual([first.ok, first.after, first.estimated, r.rows[0].detail.compactionId, r.rows[0].detail.agentAfter], [true, 140, true, "u_9", 100]);
  assert.match(first.note, / — 900 → about 140 tokens;/);
  const again = /** @type {any} */ (await r.compactor.own(o));
  assert.deepEqual([again.ok, again.id, r.rows.length], [true, first.id, 1]);
});

// (fails before: yes — the row stood for all of the newest turn, so the copy started after it: the answer Claude Code
// keeps whole outside the summary it writes without it was in neither, and what started from the copy did not know
// what the agent had last said; and its place was read from the bridge's memory of the session, gone after a restart)
test("the agent's own compaction that kept the newest turn's end outside its summary: its row says from which call on, by the turn's record; the block after it is of the turns before; its note says so", async () => {
  /** The newest turn's record of its messages' marks (agent-run.js `ends`). */
  const marks = [{ after: null, uuids: ["p3", "w3"] }, { after: "t3", uuids: ["ans3"] }];
  /** The row, the block's ask and the note, of a compaction whose agent said these facts. @param {any} more @param {any} [held] @param {any} [two] turn 2's record */
  const compacted = async (more, held = marks, two = {}) => {
    const turns = [turn(1), turn(2, { meta: two }), turn(3, { meta: held ? { keptMarks: held } : {} })];
    const r = rig({ turns, stillOpen: { lines: () => [], told: () => {}, untold: () => {} } });
    /** @type {any[]} */
    const asked = [];
    const facts = { summary: "MINE", tokensBefore: 900, tokensAfter: 100, ms: 5, forked: false, instructed: true, usage: null, ...more };
    const out = await r.compactor.own({ chain: CHAIN, turns, compactions: [], model: "claude/sonnet", trigger: "manual", fork: false, blockAfter: (to, cut) => (asked.push([to, cut]), null), agent: async ({ record }) => (record(facts), facts) });
    assert.equal(out.ok, true, /** @type {any} */ (out).error);
    return { detail: r.rows[0].detail, toTurn: r.rows[0].toTurn, asked, note: /** @type {any} */ (out).note };
  };
  const placed = await compacted({ kept: ["ans3"] });
  assert.deepEqual([placed.toTurn, placed.detail.kept, placed.asked], [3, { turn: 3, cutAfter: "t3" }, [[2, { during: 3, cutAfter: "t3" }]]]);
  assert.match(placed.note, /; Filament's copy of the chat starts from its summary, then what it kept whole of turn 3$/);
  assert.deepEqual((await compacted({ kept: ["w3", "ans3"] })).detail.kept, { turn: 3, cutAfter: null }, "kept from the turn's first model call on");
  for (const [more, held] of [[{ kept: ["x9"] }, marks], [{ kept: ["ans3"] }, null]]) {
    const unplaced = await compacted(more, held);
    assert.deepEqual([unplaced.detail.kept, unplaced.asked], [{ turn: 3, cutAfter: null, placed: false }, [[2, { during: 3, cutAfter: null }]]], "none of the turn's, or a turn whose record keeps no marks: the turn whole");
    assert.match(unplaced.note, /then what it kept whole of turn 3 \(all of that turn: what it kept could not be placed in it\)$/);
  }
  // (fails before: yes — what it kept was looked for in the newest turn alone: kept from the turn before's answer on,
  // the summary stood for all of that turn, and its answer was in neither)
  const back = await compacted({ kept: ["ans2", "p3", "w3", "ans3"] }, marks, { keptMarks: [{ after: null, uuids: ["p2"] }, { after: "t2", uuids: ["ans2"] }] });
  assert.deepEqual([back.detail.kept, back.asked], [{ turn: 2, cutAfter: "t2" }, [[1, { during: 2, cutAfter: "t2" }]]], "from the turn before's answer on: the turn whose record holds it");
  assert.match(back.note, /then what it kept whole from turn 2 on$/);
  const none = await compacted({});
  assert.deepEqual([none.detail.kept, none.asked], [undefined, [[3, null]]], "it kept none: the summary stands for all of turn 3");
  const unsaid = await compacted({ summary: undefined, kept: ["ans3"] });
  // (fails before: yes — the lead's X12 A2: the copy kept every turn where the agent handed no summary over)
  assert.deepEqual([unsaid.detail.kept, unsaid.detail.pointer, unsaid.asked], [undefined, true, [[3, { pointer: true }]]], "no summary handed over: a pointer after the turns it compacted, the block after them with it; nothing kept of a summary");
});

// (fails before: yes — each cut the plan weighed read back every file its turns used again: a long chat's files, most of
// them since gone, took the plan over a minute)
test("the plan reads back each file its turns used once; the summary, once written, reads them again", async () => {
  const root = mkdtempSync(join(tmpdir(), "filament-compactor-once-"));
  /** Twelve turns, each read three files since deleted. */
  const turns = Array.from({ length: 12 }, (_, i) => {
    const n = i + 1;
    const paths = [`gone-${n}-a.txt`, `gone-${n}-b.txt`, `gone-${n}-c.txt`];
    return {
      ...turn(n, { big: 0 }),
      work: paths.flatMap((p, k) => [
        { role: "assistant", content: [{ type: "tool_use", id: `t${n}-${k}`, name: "read", input: { path: p } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: `t${n}-${k}`, content: `contents of ${p} ${"x".repeat(2000)}` }] },
      ]),
    };
  });
  const doc = settingsFor({});
  /** @type {string[]} */
  const stats = [];
  const realStat = fs.statSync;
  fs.statSync = /** @type {any} */ ((/** @type {any[]} */ ...a) => {
    if (String(a[0]).startsWith(root)) stats.push(String(a[0]));
    return realStat(.../** @type {[any]} */ (a));
  });
  syncBuiltinESMExports();
  try {
    const p = await rig({ turns }).compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000), root });
    assert.equal(p.methods.summary.headTurns, 12);
    assert.equal(stats.length, new Set(stats).size, `each file stat'd once: ${stats.length} stats of ${new Set(stats).size} files`);
    assert.equal(new Set(stats).size, 36, "every file the summarized turns used was looked for");
    // The summary takes its time, and what it brings back is the disk as it lands: a file back since the plan is shown.
    stats.length = 0;
    const r = rig({ turns, answer: async () => (writeFileSync(join(root, "gone-12-c.txt"), "back again\n"), written + " " + written) });
    const out = await r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000), trigger: "manual", method: "summary", root });
    assert.equal(out.ok, true, out.error);
    assert.deepEqual(r.rows[0].attached.files, [{ path: "gone-12-c.txt", shown: true }]);
    assert.ok(stats.filter((s) => s.endsWith("gone-12-c.txt")).length >= 2, "read once for the plan and again once the summary was written");
  } finally {
    fs.statSync = realStat;
    syncBuiltinESMExports();
    removeTreeSync(root);
  }
});

test("run summary: today's rule — every finished turn since the head, the head's summary read first, one row with the method; the kind says who asked", async () => {
  const turns = turnsOf(4);
  const doc = settingsFor({});
  const r = rig({ turns });
  const head = { id: 1, from_turn: 1, to_turn: 2, kind: "plain", method: "summary", text: "EARLIER: turns one and two" };
  const out = await runWith(r, { doc, turns, compactions: [head] });
  assert.equal(out.ok, true, out.error);
  assert.deepEqual({ method: out.method, kind: out.kind, fromTurn: out.fromTurn, toTurn: out.toTurn, model: out.model, how: out.how }, { method: "summary", kind: "manual", fromTurn: 1, toTurn: 4, model: "m", how: "call" });
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].model, "m"); assert.equal(r.calls[0].purpose, "compact"); assert.equal(r.calls[0].chainId, "c1");
  assert.match(r.calls[0].user, /\[The summary an earlier compaction wrote of turns 1–2\]\nEARLIER: turns one and two/, "the head's summary leads the transcript");
  // Said for what it is: not the lead the continuing model reads, which says to carry on without recapping (AH-D9 c).
  // (fails before: yes — the transcript carried the lead itself)
  assert.doesNotMatch(r.calls[0].user, /without recapping/);
  assert.match(r.calls[0].user, /## Turn 3/); assert.match(r.calls[0].user, /## Turn 4/);
  assert.doesNotMatch(r.calls[0].user, /## Turn 1\b/, "turns under the head are its summary's");
  assert.deepEqual(r.rows.map((x) => ({ fromTurn: x.fromTurn, toTurn: x.toTurn, summaryText: x.summaryText, method: x.method, kind: x.kind })), [{ fromTurn: 1, toTurn: 4, summaryText: written, method: "summary", kind: "manual" }]);
  assert.match(out.note, /turns 1–4 summarized on request by m$/);
});

// (fails before: yes — writer model with no model named refused, where memory's cheap model is the side model; and auto
// weighed the two by the moment's prices, a way the owner's rules of 10-31 take away)
test("the writer: null keeps today's rule; session is the same model; model is the side model — the one named, else memory's model; with neither it refuses", () => {
  const pricing = {
    "house-big": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
    "house-cheap": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  };
  const r = rig({ pricing });
  const w = (compaction, cache = null) => r.compactor.writerFor({ doc: settingsFor({ context: { compaction } }), sessionModel: "house-big", cache, transcriptTokens: 100_000, outTokens: 6000 });
  assert.deepEqual([w({}).chosen.model, w({}).chosen.fork], ["house-big", false], "null: the session's model");
  assert.equal(w({ model: "house-other" }).chosen.model, "house-other", "null with a named model: the named one (today's rule)");
  assert.equal(w({ writer: "session", model: "house-other" }).chosen.model, "house-big");
  assert.equal(w({ writer: "model", model: "house-other" }).chosen.model, "house-other");
  assert.deepEqual([w({ writer: "model" }).chosen.model, w({ writer: "model" }).chosen.why], ["house-cheap", "memory's model (writer: model)"], "none named: memory's model is the side model");
  const none = rig({ summarizer: "" }).compactor.writerFor({ doc: settingsFor({ context: { compaction: { writer: "model" } } }), sessionModel: "house-big", cache: null, transcriptTokens: 1000, outTokens: 1000 });
  assert.equal(none.chosen, null); assert.match(none.error, /^no side model to summarize with: name one in context\.compaction\.model, or set memory's model \(Settings › Memory › Model\)/);
  // A writer value no layer holds any more reads as none: the session's model.
  assert.equal(w({ writer: "auto", model: "house-other" }).chosen.model, "house-other", "an old auto is no choice: today's rule");
  // Warm on the session's model: the same model forks; a warm cache of another model is nothing to fork.
  const warm = w({ writer: "session" }, { state: "warm", leftMs: 200_000, tokens: 100_000, model: "agent/house-big" });
  assert.deepEqual([warm.chosen.model, warm.chosen.fork], ["house-big", true]);
  assert.equal(w({}, { state: "warm", leftMs: 1, tokens: 1, model: "other" }).chosen.fork, false);
  assert.equal(w({}, { state: "cold", leftMs: 0, tokens: 1, model: "house-big" }).chosen.fork, false);
});

// (fails before: yes — every compaction summary re-read the whole conversation as plain input, whatever the cache held)
test("the fork writer: a warm cache on the session's model writes the summary from the conversation itself, guarded by the turn it must end on; cold, failed or trimmed, the transcript path", async () => {
  const turns = turnsOf(3);
  const doc = settingsFor({});
  const forks = [];
  // The fork thinks in notes first (AH-D9 a); only the summary is stored. (fails before: yes — the notes were stored too)
  let answer = { ok: true, text: "<analysis>\nNOTES ON TURNS 1–3\n</analysis>\n<summary>\nFORKED SUMMARY\n</summary>" };
  const subagents = {
    // A kept request that leaves a summary room under the 20,000-token window (a fuller one is not forked: the preview test).
    cacheOf: () => ({ state: "warm", leftMs: 100_000, tokens: 3000, model: "m" }),
    forkCall: async (chainId, instruction, o) => {
      forks.push({ chainId, instruction, ...o });
      return answer;
    },
  };
  const r = rig({ turns, subagents });
  const out = await runWith(r, { doc, turns });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.how, "fork");
  assert.equal(r.calls.length, 0, "no transcript call");
  assert.equal(forks.length, 1);
  assert.equal(forks[0].instruction, FORK_SUMMARY_INSTRUCTION);
  assert.equal(forks[0].model, "m");
  assert.equal(forks[0].endsWith, "Turn 3 done: f3.txt read.", "the fork must hold the conversation through the newest turn");
  // (fails before: yes — the fork was tried once: a busy provider sent the summary to the transcript path; AH-F4)
  assert.deepEqual([forks[0].window, forks[0].minTokens, forks[0].stream, forks[0].textOnly, forks[0].retry], [20000, FORK_MIN_TOKENS, true, true, true], "the reply fitted to the session's window, streamed, a tool call is no summary, and a busy provider is tried again");
  // (fails before: yes — the fork's summary was capped at 20,000 tokens: HarnessV3-FailurePoints §13)
  assert.ok(!("maxTokens" in forks[0]), "no cap of its own: the kept request's allowance, fitted to the window");
  assert.equal(r.rows[0].summaryText, "FORKED SUMMARY");
  assert.match(out.note, /by m, from its warm cache/);
  // The kept request no longer ends on that turn (null) — the transcript path.
  answer = null;
  const cold = await runWith(r, { doc, turns });
  assert.equal(cold.how, "call"); assert.equal(r.calls.length, 1);
  // The fork failed — logged, and the transcript path still writes the summary.
  answer = { ok: false, error: "HTTP 529" };
  const failed = await runWith(r, { doc, turns });
  assert.equal(failed.how, "call");
  assert.ok(r.logs.some((l) => /compaction fork failed \(HTTP 529\); summarizing the transcript instead/.test(l)));
  // A stop ended the fork: nothing more is called and no failure is logged of it. (fails before: yes — the look of
  // HarnessV4_Tasks U3-5: every Stop wrote "compaction fork failed (This operation was aborted); summarizing the
  // transcript instead", and the transcript path was entered with a dead signal)
  const stop = new AbortController();
  const [calls, lines] = [r.calls.length, r.logs.length];
  subagents.forkCall = async () => (stop.abort(), { ok: false, error: "This operation was aborted" });
  const stopped = await runWith(r, { doc, turns, signal: stop.signal });
  assert.deepEqual([stopped.ok, stopped.status, stopped.error], [false, 409, "stopped before anything was written"]);
  assert.deepEqual([r.calls.length, r.logs.length], [calls, lines], "no transcript call, no line in the log");
  subagents.forkCall = async (chainId, instruction, o) => (forks.push({ chainId, instruction, ...o }), answer);
  // A fork whose notes ran out of room wrote no summary: the transcript path. (fails before: yes — the notes were the summary)
  answer = { ok: true, text: "<analysis>\nNOTES THAT NEVER END" };
  const notesOnly = await runWith(r, { doc, turns });
  assert.equal(notesOnly.how, "call");
});

// (fails before: yes — the slices read the turns whole, every call and its result, where their folds were the last resort's
// reading: the owner's rules of 10-31)
test("turns too big for one call even with their tool calls folded are summarized in the slice pass's sequential slices of the folds, sized to the writer's window (assumed when nobody states one)", async () => {
  const turns = turnsOf(4, { finalBig: 110_000 });
  const doc = settingsFor({});
  const sliced = [];
  /** @type {any[]} */
  const steps = [];
  const r = rig({ turns, sliceConfig: { maxSliceTokens: 35_000 }, sliceSummarize: async (o) => { sliced.push(o); o.onProgress({ step: "trim", message: "summarizing slice 1", percent: 0 }); return { text: "SLICED SUMMARY", calls: 3 }; } });
  const head = { id: 1, from_turn: 1, to_turn: 1, kind: "plain", text: "EARLIER" };
  const out = await runWith(r, { doc, turns, compactions: [head], onStep: (s) => steps.push(s) });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.how, "slices");
  // (fails before: yes — HarnessV4_Tasks C27: a slice pass said nothing of how many calls it expects, so the page made
  // a total of the calls begun so far)
  const planned = (await r.compactor.plan({ chain: CHAIN, doc, turns, compactions: [head], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) })).methods.summary.slices;
  assert.ok(planned > 1, `the plan counts more than one slice: ${planned}`);
  assert.deepEqual(steps.find((s) => s.message === "summarizing slice 1"), { message: "summarizing slice 1", percent: 0, planned }, "each step of the pass carries the total the plan counted");
  assert.equal(r.calls.length, 0, "no single call over the budget");
  assert.equal(sliced.length, 1);
  assert.equal(sliced[0].model, "m"); assert.equal(sliced[0].windowTokens, ASSUMED_WINDOW); assert.equal(sliced[0].chainId, "c1");
  assert.match(sliced[0].messages[0].content[0].text, /^\[The summary an earlier compaction wrote of turn 1\]\nEARLIER/, "the head's summary is the first message the slices read");
  assert.equal(sliced[0].messages.length, 2 + 3 * 2, "the head's pair, then turns 2–4 folded, two messages a turn");
  assert.ok(sliced[0].messages.every((m) => (Array.isArray(m.content) ? m.content : []).every((b) => b.type === "text")), "words alone: no call, no result");
  assert.equal(r.rows[0].summaryText, "SLICED SUMMARY");
  assert.equal(r.rows[0].detail.folded, true, "the row says the turns were read folded");
  assert.match(out.note, /by m, in 3 slices, from the turns with their tool calls folded \(too big whole for one call\)/);
  assert.equal(writerWindow({ routes: [], upstreams: [] }, "anything").source, "assumed");
});

// (fails before: yes — HarnessV4_Tasks C33: the time was the writer's first byte and its rate, which leaves out what it
// thinks before it writes: 21 s said, 57 s taken)
test("plan: a way's time is how long that writer's summaries have taken, whole, a call each; its speed stands in where it has written none", async () => {
  const turns = turnsOf(4, { finalBig: 400 });
  const doc = settingsFor({});
  const speedOf = () => ({ ttftMs: 2000, tps: 50, calls: 12 });
  /** @type {[string, string][]} */
  const asked = [];
  const timeOf = (/** @type {string} */ model, /** @type {string} */ kind) => { asked.push([model, kind]); return kind === "compact" ? { ms: 57_000, calls: 3 } : null; };
  const p = await rig({ turns, speedOf, timeOf }).compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) });
  assert.deepEqual([p.methods.summary.slices, p.methods.summary.aboutMs], [1, 57_000], "one call: one past summary's time");
  assert.ok(asked.some(([model, kind]) => model === "m" && kind === "compact"));
  assert.ok(asked.every(([, kind]) => kind === "compact"));
  const bySpeed = await rig({ turns, speedOf, timeOf: () => null }).compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) });
  assert.equal(bySpeed.methods.summary.aboutMs, Math.round(2000 + (bySpeed.methods.summary.summaryTokens / 50) * 1000), "no summary of its in the log: its first byte, then its rate");
  const big = turnsOf(8, { finalBig: 3000 });
  const sliced = await rig({ turns: big, pricing: { m: { contextTokens: 6500 } }, sliceConfig: { maxSliceTokens: 2000 }, speedOf, timeOf }).compactor.plan({ chain: CHAIN, doc, turns: big, compactions: [], sessionModel: "m", window: 200000, measure: measureFor(doc, 200000) });
  assert.ok(sliced.methods.summary.slices > 1);
  assert.equal(sliced.methods.summary.aboutMs, sliced.methods.summary.slices * 57_000, "its slices, one after another");
});

// (fails before: yes — HarnessV4_Tasks C26: a way said its cost and its calls, and nothing of how long they take)
test("plan: about how long each way takes, by its writer's measured speed in the request log — its calls one after another; no finished call of the writer, no time said", async () => {
  const turns = turnsOf(4, { finalBig: 400 });
  const doc = settingsFor({});
  const planWith = (/** @type {any} */ speedOf, /** @type {any} */ o = {}) => rig({ turns, speedOf, ...o }).compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) });
  /** @type {string[]} */
  const asked = [];
  const p = await planWith((/** @type {string} */ model) => { asked.push(model); return model === "m" ? { ttftMs: 2000, tps: 50, calls: 12 } : null; });
  const sum = p.methods.summary;
  assert.deepEqual([sum.slices, sum.model], [1, "m"]);
  assert.equal(sum.aboutMs, Math.round(2000 + (sum.summaryTokens / 50) * 1000), "one call: its first byte, then the summary at the writer's rate");
  assert.ok(asked.includes("m"));
  assert.equal(p.methods.fold.aboutMs, undefined, "a fold calls no model: no time to say");
  assert.deepEqual([(await planWith(null)).methods.summary.aboutMs, (await planWith(() => null)).methods.summary.aboutMs], [null, null]);
  // Sliced: each call writes a slice's summary, and they go one after another.
  const big = turnsOf(4, { finalBig: 3800 });
  const sliced = await rig({ turns: big, pricing: { m: { contextTokens: 6500 } }, sliceConfig: { maxSliceTokens: 2000 }, speedOf: () => ({ ttftMs: 1000, tps: 100, calls: 3 }) }).compactor.plan({ chain: CHAIN, doc, turns: big, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) });
  assert.ok(sliced.methods.summary.slices > 1, String(sliced.methods.summary.slices));
  assert.ok(sliced.methods.summary.aboutMs >= sliced.methods.summary.slices * 1000, "at least each call's first byte");
  assert.equal(sliced.methods.summary.aboutMs % sliced.methods.summary.slices, 0, "the same for every call, added up");
});

// (fails before: yes — neither existed: a fork carried the kept request's whole max_tokens, and the loop's fold chose
// its writer by the compaction model alone)
test("the fit rule a fork's reply obeys, and the one writer rule the loop's fold asks with its own cache", () => {
  assert.equal(replyHeadroom(20_000), 1536); assert.equal(replyHeadroom(200_000), 4000);
  assert.equal(fittedMaxTokens({ window: 200_000, request: 170_000, cap: 20_000 }), 20_000, "room enough: the cap");
  assert.equal(fittedMaxTokens({ window: 200_000, request: 190_000, cap: 20_000 }), 6000, "the window less the request and the headroom");
  assert.equal(fittedMaxTokens({ window: 200_000, request: 190_000, cap: 20_000, floor: 8000 }), null, "under the floor: none");
  assert.equal(fittedMaxTokens({ window: 200_000, request: 190_000, cap: 20_000, thinking: 6000 }), null, "not above the thinking budget: none");
  assert.equal(fittedMaxTokens({ window: 0, request: 190_000, cap: 20_000 }), 20_000, "no window known: the cap, and the provider judges");
  const cfg = { rules: {}, routes: [], upstreams: [] };
  const warm = { state: /** @type {const} */ ("warm"), leftMs: 60_000, tokens: 90_000, model: "m" };
  const pick = (/** @type {any} */ compaction, cache = warm) => chooseWriter({ cfg, doc: settingsFor({ context: { compaction } }), sessionModel: "m", cheapModel: "cheap", cache, transcriptTokens: 20_000, outTokens: 1200 }).chosen;
  assert.deepEqual([pick({}).model, pick({}).fork], ["m", true], "today's rule, warm: the loop's own model forks");
  assert.deepEqual([pick({}, null).model, pick({}, null).fork], ["m", false]);
  assert.deepEqual([pick({ model: "cheap" }).model, pick({ model: "cheap" }).fork], ["cheap", false], "a named compaction model writes it — no fork of another model's cache");
  assert.match(roundsForkInstruction(3), /except your last 3 rounds of tool calls and their results/);
  assert.match(roundsForkInstruction(1), /except your last 1 round of tool calls/);
  // Who asked is in the first words: the line, or the developer's own Compact (HarnessV3-FixRound F1 item 9).
  assert.match(roundsForkInstruction(2), /^\[Filament: this turn has reached the compaction line\. Write the summary/);
  assert.match(roundsForkInstruction(2, "line"), /^\[Filament: this turn has reached the compaction line\./);
  assert.match(roundsForkInstruction(2, "manual"), /^\[Filament: the developer asked to compact this turn now\. Write the summary/);
  assert.doesNotMatch(roundsForkInstruction(2, "manual"), /compaction line/);
  assert.match(roundsForkInstruction(2, "manual"), /except your last 2 rounds of tool calls/, "the same cut either way");
});

// (fails before: yes — HarnessV4_Tasks C33: a named model that reached a coding agent was refused, and memory's that
// did was passed over)
test("a session on a coding agent is summarised by the model named, else memory's, never in its warm session (HarnessV3-ACP AC5-2); a coding agent's model the person named, or gave memory, writes as any model does, marked as an agent's", () => {
  const cfg = {
    rules: {},
    upstreams: [
      { id: "claude", type: "acp", acp: { command: "claude-agent-acp" } },
      { id: "api", type: "openai-compatible", baseUrl: "http://x", pricing: { cheap: { input: 1, output: 5 }, big: { input: 5, output: 25 } } },
    ],
    routes: [{ match: "claude/*", upstream: "claude", upstreamModel: "{1}" }, { match: "cheap", upstream: "api" }, { match: "big", upstream: "api" }],
  };
  const warm = { state: /** @type {const} */ ("warm"), leftMs: 60_000, tokens: 90_000, model: "claude/sonnet" };
  /** @param {any} compaction @param {string} [cheapModel] @param {string} [sessionModel] */
  const pick = (compaction, cheapModel = "cheap", sessionModel = "claude/sonnet") => chooseWriter({ cfg, doc: settingsFor({ context: { compaction } }), sessionModel, cheapModel, cache: { ...warm, model: sessionModel }, transcriptTokens: 20_000, outTokens: 1200 });
  const own = pick({});
  assert.deepEqual([own.chosen?.model, own.chosen?.fork, own.chosen?.why, own.session], ["cheap", false, "memory's model (the session's is a coding agent)", null], "never the agent's warm session");
  for (const writer of ["session", "model"]) assert.equal(pick({ writer }).chosen?.model, "cheap", `whatever the writer choice (${writer})`);
  assert.deepEqual([pick({ model: "big" }).chosen?.model, pick({ model: "big" }).chosen?.why], ["big", "context.compaction.model (the session's is a coding agent)"]);
  assert.deepEqual([pick({}, "").chosen, pick({}, "").error], [null, "no model to summarize with: name one in context.compaction.model (a coding agent's model writes it too, in a session of its own), or set memory's model (Settings › Memory › Model)"], "its own agent stands in for no model nobody named");
  assert.equal(own.chosen?.agent, undefined, "a model Filament calls carries no mark");
  // Memory's model that reaches an agent: that agent writes, in a session of its own, on its plan.
  const memorys = pick({}, "claude/haiku");
  assert.deepEqual([memorys.chosen?.model, memorys.chosen?.fork, memorys.chosen?.agent, memorys.chosen?.cost, memorys.side?.agent, memorys.session], ["claude/haiku", false, true, 0, true, null]);
  // A named one, whatever the session runs on: an API model's session too, where the writer choice still decides.
  const named = pick({ model: "claude/haiku" }, "cheap", "big");
  assert.deepEqual([named.chosen?.model, named.chosen?.fork, named.chosen?.agent, named.chosen?.why, named.error], ["claude/haiku", false, true, "context.compaction.model", undefined]);
  assert.deepEqual([pick({ model: "claude/haiku", writer: "session" }, "cheap", "big").chosen?.model, pick({ model: "claude/haiku", writer: "session" }, "cheap", "big").chosen?.agent], ["big", undefined]);
  assert.equal(pick({ model: "claude/haiku", writer: "model" }, "cheap", "big").chosen?.model, "claude/haiku", "model: the side model named");
  // The session's own agent's model, named: it reads the transcript in a session of its own, never the chat's.
  const same = pick({ model: "claude/sonnet" });
  assert.deepEqual([same.chosen?.model, same.chosen?.fork, same.chosen?.agent, same.session], ["claude/sonnet", false, true, null]);
  assert.deepEqual([pick({}, "cheap", "big").chosen?.model, pick({}, "cheap", "big").chosen?.fork], ["big", true], "an API session: its own model, forked from its warm cache, as before");
});

// (fails before: yes — the hunt of 11-08: a route that falls back on a coding agent made the loop's session on it an
// agent's here, though its turns go to the route's first upstream, a model (agentSessionOf): its summary was written
// cold by the side model, never from its warm cache, and by none where no side model was set)
test("a session on a model whose route falls back on a coding agent is the model's: its summary is written from its warm cache, as any model's session", () => {
  const cfg = {
    rules: {},
    upstreams: [
      { id: "claude", type: "acp", acp: { command: "claude-agent-acp" } },
      { id: "api", type: "openai-compatible", baseUrl: "http://x", pricing: { big: { input: 5, output: 25 } } },
    ],
    routes: [{ match: "big", upstream: "api", fallbacks: [{ upstream: "claude" }] }],
  };
  const warm = { state: /** @type {const} */ ("warm"), leftMs: 60_000, tokens: 90_000, model: "big" };
  const w = chooseWriter({ cfg, doc: settingsFor({ context: { compaction: {} } }), sessionModel: "big", cheapModel: "", cache: warm, transcriptTokens: 20_000, outTokens: 1200 });
  assert.deepEqual([w.chosen?.model, w.chosen?.fork, w.chosen?.why, w.chosen?.agent, w.error], ["big", true, "the session's model", undefined, undefined]);
});

test("the agent writes the summary of its own session (HarnessV3-ACP AC5-4): the summary method whatever the session's, no model of Filament's needed, a fork's instruction, what it cost in the op", async () => {
  const turns = turnsOf(3);
  const doc = settingsFor({ context: { compaction: { method: "fold" } } });
  const r = rig({ turns, summarizer: "", agent: true });
  /** @type {string[]} */
  const asked = [];
  const self = {
    model: "claude/sonnet",
    write: async (/** @type {string} */ instruction) => (asked.push(instruction), { text: "<analysis>Went through it.</analysis>\n<summary>THE AGENT'S</summary>", how: /** @type {const} */ ("fork"), usage: { input: 5, output: 40, cacheRead: 900, cacheWrite: 0, total: 945 } }),
  };
  /** @param {any} [o] */
  const run = (o = {}) => r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "claude/sonnet", window: 20000, measure: measureFor(doc, 20000), trigger: "line", ...o });
  const without = await run({ method: "summary" });
  assert.deepEqual([without.ok, /** @type {any} */ (without).status], [false, 400], "Filament has no model to write with");
  /** @type {any[]} */
  const steps = [];
  const out = await run({ self, onStep: (/** @type {any} */ s) => steps.push(s.message) });
  assert.equal(out.ok, true, /** @type {any} */ (out).error);
  assert.deepEqual([out.method, out.fromTurn, out.toTurn, out.how, out.model], ["summary", 1, 3, "agent-fork", "claude/sonnet"]);
  assert.deepEqual(steps, ["claude/sonnet writes the summary of its own session"], "its step, for the compaction's progress (HarnessV3-FailurePoints §5.1 item 3)");
  assert.equal(r.calls.length, 0);
  assert.deepEqual(asked, [FORK_SUMMARY_INSTRUCTION]);
  assert.equal(r.rows[0].summaryText, "THE AGENT'S", "its analysis dropped");
  assert.equal(/** @type {any} */ (out).note, "compaction: turns 1–3 summarized at the compaction line by claude/sonnet, the agent itself, in a fork of its session");
  const d = r.recorded.at(-1)[2].detail;
  assert.deepEqual([d.how, d.inputTokens, d.outputTokens, d.cacheReadTokens, d.cacheWriteTokens], ["agent-fork", 5, 40, 900, 0]);
  const inPlace = await run({ self: { ...self, write: async () => ({ text: "<summary>IN PLACE</summary>", how: /** @type {const} */ ("session"), usage: null }) } });
  assert.match(/** @type {any} */ (inPlace).note, /by claude\/sonnet, the agent itself, in its session$/);
  assert.equal("inputTokens" in r.recorded.at(-1)[2].detail, false, "no figures the agent did not give");
});

test("an agent's summary that fails, comes back empty or is stopped writes nothing, and says whose it was", async () => {
  const doc = settingsFor({});
  const turns = turnsOf(3);
  const r = rig({ turns });
  /** @param {() => Promise<any>} write @param {AbortSignal | null} [signal] */
  const run = (write, signal = null) => r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "claude/sonnet", window: 20000, measure: measureFor(doc, 20000), trigger: "manual", signal, self: { model: "claude/sonnet", write } });
  const failed = await run(async () => { throw new Error("Internal error: Overloaded"); });
  assert.deepEqual([failed.ok, /** @type {any} */ (failed).status, /** @type {any} */ (failed).error], [false, 502, "the agent (claude/sonnet) failed: Internal error: Overloaded"]);
  const empty = await run(async () => ({ text: "<analysis>Nothing to say.</analysis>", how: "fork", usage: null }));
  assert.deepEqual([/** @type {any} */ (empty).status, /** @type {any} */ (empty).error], [502, "the agent (claude/sonnet) returned an empty summary"]);
  const stop = new AbortController();
  const stopped = await run(async () => {
    stop.abort();
    throw new Error("stopped while the agent wrote the summary");
  }, stop.signal);
  assert.deepEqual([/** @type {any} */ (stopped).status, /** @type {any} */ (stopped).error], [409, "stopped before anything was written"]);
  assert.deepEqual([r.rows.length, r.calls.length], [0, 0], "nothing written, and no model of Filament's asked instead: that is the session's to decide");
});

// (fails before: yes — a summary that failed at the line wrote nothing and the turn went out past its line, and one the
// person tired of could only be stopped with the turn: the filament-agent plan's D6)
for (const source of ["fork", "call", "live"]) {
  test(`a refusal in a ${source} summary asks a different writer once and keeps the charge`, async () => {
    const doc = settingsFor({ context: { compaction: { instantTokens: 0 } } });
    const turns = turnsOf(3);
    const requests = /** @type {string[]} */ ([]);
    const decline = async () => {
      requests.push("m");
      throw new SummaryRefusal({ category: "declined", explanation: null }, "r1", 0.08);
    };
    const cache = { state: "warm", leftMs: 100_000, tokens: 3000, model: "m" };
    const r = rig({
      turns, summarizer: "other",
      subagents: source === "fork" ? { cacheOf: () => cache, forkCall: decline } : null,
      answer: async ({ model }) => {
        if (model === "m") return decline();
        requests.push(model);
        return "FROM THE OTHER MODEL: " + written;
      },
    });
    const out = await r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000),
      trigger: "line", method: "summary", fallback: true, ...(source === "live" ? { live: { cache, write: decline } } : {}) });
    assert.deepEqual(requests, ["m", "other"]);
    assert.deepEqual([out.ok, out.method, out.model], [true, "summary", "other"]);
    assert.equal(r.rows.length, 1);
    assert.equal(r.rows[0].summaryText, "FROM THE OTHER MODEL: " + written);
    assert.equal(r.rows[0].detail.refusal.cost, 0.08);
    assert.equal(r.rows[0].detail.refusal.model, "m");
    assert.match(compactionWords(r.rows[0]), /by other.*m declined the summary \(declined\), billed \$0\.08/);
    assert.match(out.note, /by other.*Nothing is wrong with the chat/);
    assert.equal(r.calls.at(-1).inTurn === true, source === "live");
  });
}

test("the resolved upstream model identifies a writer through prefixes, aliases and variants", () => {
  const cfg = { rules: {}, upstreams: [{ id: "a" }, { id: "b" }], routes: [
    { match: "alias", upstream: "b", upstreamModel: "claude-opus-5-5" },
    { match: "anthropic/*", upstream: "a", upstreamModel: "{1}" },
    { match: "alias-other", upstream: "a", upstreamModel: "claude-opus-5-6" },
  ] };
  const model = "claude-opus-5-5";
  for (const name of ["anthropic/" + model, "agent/alias", model + "-thinking", model + "-high"]) {
    assert.ok(sameModel(cfg, name, model), name);
    assert.equal(sideAfterRefusal(cfg, {}, { summarizerModel: () => name }, model), "");
  }
  assert.ok(!sameModel(cfg, "alias", "alias-other"));
  const warm = { state: "warm", leftMs: 10000, tokens: 20000, model: "alias" };
  const pick = (sessionModel, model) => chooseWriter({
    cfg, doc: settingsFor({ context: { compaction: { model } } }), sessionModel, cache: warm, transcriptTokens: 20000, outTokens: 500,
  });
  assert.equal(pick("alias", "alias").chosen.fork, true);
  assert.equal(pick("anthropic/" + model, "anthropic/" + model).chosen.fork, false, "the other route does not own this cache");
  assert.equal(pick("alias", "anthropic/" + model).chosen.fork, false, "a side writer on another route uses its own account");
});

for (const choice of ["model", "named", "agent"]) test("a side writer that declines first stays out of the next compaction: " + choice, async () => {
  const turns = turnsOf(3);
  const doc = settingsFor({ context: { compaction: { instantTokens: 0, ...(choice === "model" ? { writer: "model" } : { model: "other" }) } } });
  const r = rig({ turns, agent: choice === "agent", summarizer: "other", answer: async () => {
    throw new SummaryRefusal({ category: "declined" }, "r1");
  } });
  const opts = { chain: CHAIN, doc, turns, compactions: [], sessionModel: choice === "agent" ? "claude/sonnet" : "m", window: 20000, measure: measureFor(doc, 20000) };
  const ask = () => r.compactor.run({ ...opts, trigger: "line", method: "summary" });
  assert.equal((await ask()).method, "fold");
  turns.push(turnsOf(4)[3]);
  const next = await ask();
  assert.deepEqual(r.calls.map(c => c.model), ["other"]);
  assert.equal(next.method, "fold");
  const plan = await r.compactor.plan(opts);
  assert.equal(plan.writers.refused.model, "other");
  assert.equal(plan.writers.chosen, null);
  assert.equal(plan.writers.side.possible, false);
  assert.equal(r.compactor.refusedBy(CHAIN.id, "other").model, "other");
  if (choice !== "agent") assert.equal(plan.writers.session.possible, true);
  r.compactor.resetWriter(CHAIN.id);
  assert.equal(r.meta.summaryRefused, undefined);
  assert.equal((await r.compactor.plan(opts)).writers.chosen.model, "other");
});

test("older refusal records still block both writers and a session switch leaves side refusals alone", () => {
  const cfg = { routes: [{ match: "alias", upstream: "api", upstreamModel: "m" }], upstreams: [] };
  const meta = { summaryRefused: { model: "m", category: "declined", at: 1, second: "other" } };
  const saved = summaryMemory({ metaOf: () => meta, mergeMeta: (_, patch) => Object.assign(meta, patch) }, cfg, "c1");
  saved.onModel("alias");
  assert.equal(saved.forModel("alias").model, "m");
  assert.equal(saved.forModel("other").model, "other");
  saved.onModel("new");
  assert.equal(saved.forModel("m"), null);
  saved.remember("new", { model: "third", category: "declined" });
  assert.deepEqual(saved.all().map(w => w.model), ["other", "third"]);
  assert.equal(sideAfterRefusal(cfg, {}, { summarizerModel: () => "other" }, "new", saved.all()), "");
  saved.reset();
  assert.deepEqual(saved.all(), []);
});

test("a partial history summary shares declined writers with the chat", async () => {
  const turns = turnsOf(3);
  const doc = settingsFor({ context: { compaction: { writer: "model" } } });
  const r = rig({ turns, summarizer: "other", answer: async () => { throw new SummaryRefusal({ category: "declined" }, "part"); } });
  const pick = () => r.compactor.writerFor({ chainId: CHAIN.id, sessionModel: "m", doc, cache: null, transcriptTokens: 5000, outTokens: 600 });
  await assert.rejects(r.compactor.writeSummary({ chain: CHAIN, sessionModel: "m", list: turns, lead: null, whole: false, writer: pick().chosen }), SummaryRefusal);
  assert.equal(pick().chosen, null);
  const plan = await r.compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) });
  assert.equal(plan.writers.side.possible, false);
});

test("after a refusal, later plans and summaries use the other writer until reset or a different model", async () => {
  const turns = turnsOf(3);
  const doc = settingsFor({ context: { compaction: { instantTokens: 0 } } });
  const requests = /** @type {string[]} */ ([]);
  const r = rig({ turns, summarizer: "other", pricing: { other: { input: 4, output: 15 } }, answer: async ({ model }) => {
    requests.push(model);
    if (model === "m") throw new SummaryRefusal({ category: "declined" }, "r1", 0.07);
    return "WROTE";
  } });
  const opts = { chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) };
  const ask = () => r.compactor.run({ ...opts, trigger: "manual", method: "summary" });
  await ask();
  assert.deepEqual(requests, ["m", "other"]);
  assert.deepEqual(r.meta.summaryRefused, [{ model: "m", base: "m", session: true, category: "declined", at: 1000 }]);
  const plan = await r.compactor.plan(opts);
  assert.equal(plan.recommended, "model");
  assert.equal(plan.writers.chosen.model, "other");
  assert.match(plan.writers.chosen.why, /m declined a summary in this chat/);
  assert.equal(plan.writers.session.possible, false);
  assert.ok(plan.methods.summary.cost > 0);
  assert.equal(plan.methods.summary.cost, plan.writers.side.cost);
  await ask();
  assert.deepEqual(requests, ["m", "other", "other"]);
  r.compactor.resetWriter(CHAIN.id);
  await ask();
  assert.deepEqual(requests, ["m", "other", "other", "m", "other"]);
  await r.compactor.plan({ ...opts, sessionModel: "new" });
  assert.ok(r.meta.summaryRefused, "preview alone changes nothing");
  r.compactor.onModel(CHAIN.id, "agent/m");
  assert.ok(r.meta.summaryRefused, "the same base still declined");
  r.compactor.onModel(CHAIN.id, "new");
  assert.equal(r.meta.summaryRefused, undefined);
});

test("a side writer that declines on a later compaction stays out until reset", async () => {
  const turns = turnsOf(3);
  const doc = settingsFor({ context: { compaction: { instantTokens: 0 } } });
  const requests = /** @type {string[]} */ ([]);
  const r = rig({ turns, summarizer: "other", answer: async ({ model }) => {
    requests.push(model);
    if (requests.length === 2) return written;
    throw new SummaryRefusal({ category: "declined" }, "r" + requests.length);
  } });
  const opts = { chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) };
  const ask = () => r.compactor.run({ ...opts, trigger: "line", method: "summary" });
  assert.equal((await ask()).method, "summary");
  assert.equal((await ask()).method, "fold");
  turns.push(turnsOf(4)[3]);
  const next = await ask();
  assert.deepEqual(requests, ["m", "other", "other"]);
  assert.equal(next.method, "fold", JSON.stringify(next));
  assert.deepEqual(r.meta.summaryRefused.map(w => w.model), ["m", "other"]);
  assert.equal((await r.compactor.plan(opts)).writers.chosen, null);
  r.compactor.resetWriter(CHAIN.id);
  assert.equal((await r.compactor.plan(opts)).writers.chosen.model, "m");
});

test("both writers decline once, with one local fold and a record of both requests", async () => {
  const doc = settingsFor({ context: { compaction: { instantTokens: 0 } } });
  const turns = turnsOf(3);
  const r = rig({ turns, summarizer: "other", answer: async ({ model }) => {
    throw new SummaryRefusal({ category: "declined" }, model, model === "m" ? 0.07 : 0.02);
  } });
  const out = await r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000), trigger: "line", method: "summary" });
  assert.deepEqual(r.calls.map((c) => c.model), ["m", "other"]);
  assert.deepEqual([out.ok, out.method, r.rows.length], [true, "fold", 1]);
  const { refusal } = r.rows[0].detail;
  assert.deepEqual([refusal.requestId, refusal.cost, refusal.second.requestId, refusal.second.cost], ["m", 0.07, "other", 0.02]);
});

for (const [side, choice] of [["", null], ["agent/m", null], ["other", "session"]]) {
  test(`a refusal folds locally with side ${side || "unset"} and writer ${choice || "automatic"}`, async () => {
    const doc = settingsFor({ context: { compaction: { instantTokens: 0, writer: choice } } });
    const turns = turnsOf(3);
    const r = rig({ turns, summarizer: side, answer: async () => { throw new SummaryRefusal({ category: "declined" }, "r1", 0.07); } });
    const out = await r.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000), trigger: "manual", method: "summary" });
    assert.deepEqual(r.calls.map((c) => c.model), ["m"]);
    assert.deepEqual([out.ok, out.method], [true, "fold"]);
    assert.equal(r.rows[0].detail.refusal.cost, 0.07);
  });
}

test("a turn's summary gives way to fold: one that fails, comes back empty or is let go; let go without the fallback, or with nothing to fold, nothing is written", async () => {
  const doc = settingsFor({});
  /** @param {(a: any) => Promise<string>} answer @param {any} [o] @param {any[]} [turns] */
  const runAt = async (answer, o = {}, turns = turnsOf(3)) => {
    const d = doc;
    const r = rig({ turns, answer, summarizer: "" });
    const out = /** @type {any} */ (await r.compactor.run({ chain: CHAIN, doc: d, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(d, 20000), trigger: "line", method: "summary", ...o }));
    return { out, r, rows: r.rows.map((x) => [x.method, x.summaryText, x.fromTurn, x.toTurn]) };
  };
  const down = async () => {
    throw new Error("the model is down");
  };
  const refusal = { category: "reasoning_extraction", explanation: null };
  const cache = { state: "warm", leftMs: 100_000, tokens: 3000, model: "m" };
  let forks = 0;
  const refused = await runAt(down, { fallback: true, live: { cache, write: async () => {
    forks++;
    throw new SummaryRefusal(refusal, "refused", 0.15);
  } } });
  assert.deepEqual([forks, refused.r.calls.length], [1, 0], "no second call for the same summary");
  assert.equal(refused.out.method, "fold");
  assert.match(refused.out.note, /m declined the summary \(reasoning_extraction\)/);
  assert.equal(refused.r.rows[0].detail.refusal.cost, 0.15);
  assert.equal(refused.r.rows[0].detail.refusal.requestId, "refused");
  const failed = await runAt(down, { fallback: true });
  assert.deepEqual([failed.out.ok, failed.out.method, failed.out.how, failed.out.model], [true, "fold", "local", null]);
  assert.match(failed.out.note, /^compaction: turns 1–3 folded at the compaction line \(the compaction model \(m\) failed: the model is down, so folding made the room; it calls no model\) — /);
  assert.deepEqual(failed.rows, [["fold", null, 1, 3]], "the fold's row, no summary's");
  assert.equal(failed.r.calls.length, 1, "the summary was asked once, then fold asked nothing");

  const without = await runAt(down);
  assert.deepEqual([without.out.ok, without.out.status, without.out.error, without.rows], [false, 502, "the compaction model (m) failed: the model is down", []], "no fallback: the failure, as before");

  const empty = await runAt(async () => "  ", { fallback: true });
  assert.match(empty.out.note, /folded at the compaction line \(the compaction model \(m\) returned an empty summary, so folding made the room; it calls no model\)/);

  // Let go while it writes: the writer hears it, and fold makes the room.
  /** @param {AbortController} skip */
  const waitsFor = (skip) => (/** @type {any} */ a) =>
    new Promise((_, rej) => {
      a.signal?.addEventListener("abort", () => rej(new Error("aborted")), { once: true });
      queueMicrotask(() => skip.abort());
    });
  let skip = new AbortController();
  const letGo = await runAt(waitsFor(skip), { fallback: true, skip: skip.signal });
  assert.ok(letGo.r.calls[0].signal?.aborted, "the writer was stopped");
  assert.deepEqual([letGo.out.ok, letGo.out.method], [true, "fold"]);
  assert.match(letGo.out.note, /^compaction: turns 1–3 folded at the compaction line \(you sent it on without the summary; folding calls no model\) — /);
  // A writer that ends early with what it has (a slice pass) is no summary the person waited for.
  skip = new AbortController();
  const ref = skip;
  const partial = await runAt(async () => (ref.abort(), "PART OF IT"), { fallback: true, skip: skip.signal });
  assert.deepEqual(partial.rows, [["fold", null, 1, 3]], "fold, not the part");

  // An agent's session goes on as it is (no fallback): nothing is written.
  skip = new AbortController();
  const agent = await runAt(waitsFor(skip), { skip: skip.signal });
  assert.deepEqual([agent.out.ok, agent.out.status, agent.out.error, agent.rows], [false, 409, "sent on without the summary", []]);
  // Turns of words alone: a fold of one is its own words, so fold has nothing to make room with, and the failure stands.
  const whole = () => turnsOf(3).map((t) => ({ ...t, work: [] }));
  const none = await runAt(down, { fallback: true }, whole());
  assert.deepEqual([none.out.ok, none.out.status, none.out.error, none.rows], [false, 502, "the compaction model (m) failed: the model is down", []]);
  skip = new AbortController();
  const noneLetGo = await runAt(waitsFor(skip), { fallback: true, skip: skip.signal }, whole());
  assert.equal(noneLetGo.out.status, 409);
  assert.match(noneLetGo.out.error, /^sent on without the summary, and fold has no room to make: /);
  // The turn's own stop is a stop, whatever else was asked.
  const stop = new AbortController();
  skip = new AbortController();
  const stopped = await runAt(waitsFor(stop), { fallback: true, skip: skip.signal, signal: stop.signal });
  assert.deepEqual([stopped.out.ok, stopped.out.status, stopped.out.error, stopped.rows], [false, 409, "stopped before anything was written", []]);
});

test("on a subscription plan (Providers P4) a writer pays $0, its list price said beside it; two priced models are ordered by what is paid, the list price breaking a tie", () => {
  const cfg = {
    rules: {},
    upstreams: [
      { id: "sub", type: "openai-compatible", baseUrl: "http://x", billing: "plan", pricing: { big: { input: 5, output: 25 }, small: { input: 1, output: 5 } } },
      { id: "meter", type: "openai-compatible", baseUrl: "http://y", pricing: { cheap: { input: 0.5, output: 2 } } },
    ],
    routes: [{ match: "big", upstream: "sub" }, { match: "small", upstream: "sub" }, { match: "bare", upstream: "sub" }, { match: "cheap", upstream: "meter" }],
  };
  const pick = (/** @type {string} */ sessionModel, /** @type {string} */ cheapModel) => chooseWriter({ cfg, doc: settingsFor({ context: { compaction: { writer: "model" } } }), sessionModel, cheapModel, cache: null, transcriptTokens: 20_000, outTokens: 1200 });
  const w = pick("small", "big");
  assert.deepEqual([w.chosen?.model, w.chosen?.cost, w.chosen?.listCost], ["big", 0, 0.13], "paid nothing; 20K in, and the 1.2K summary out, at the card beside it");
  assert.deepEqual([pick("big", "cheap").side?.cost, pick("big", "cheap").side?.listCost], [0.0124, 0.0124], "metered: what is paid is the list price");
  assert.equal(pick("small", "bare").session?.cost, 0, "a plan model nobody prices still pays $0");
  assert.deepEqual(pricedOf(cfg, "small", { input: 1e6 }), { cost: 0, listCost: 1 });
  assert.deepEqual(pricedOf(cfg, "cheap", { input: 1e6 }), { cost: 0.5, listCost: 0.5 });
  assert.equal(cheaperOf({ cost: null, listCost: null }, { cost: null, listCost: null }), false, "neither priced: the second by its name");
  assert.equal(cheaperOf({ cost: 0, listCost: null }, { cost: 0, listCost: null }), true, "an even tie keeps the first");
  assert.equal(cheaperOf({ cost: 0.2, listCost: 0.2 }, { cost: null, listCost: null }), true);
  assert.equal(cheaperOf({ cost: 0.2, listCost: 0.2 }, { cost: 0.1, listCost: 0.1 }), false);
  assert.equal(cheaperOf({ cost: 0, listCost: 0.3 }, { cost: 0, listCost: 0.3 }), true, "equal on both: the first");
});

// (fails before: yes — every session's summary read each call's result, 800 characters of it: a coding agent's turns
// read at many times what Filament's copy of them holds, and the loop's too big for one call took slices where their
// folds take one)
test("a coding agent's session is summarized from its turns' folds, and the loop's too big whole for one call from theirs: one call each, no tool output read", async () => {
  const doc = settingsFor({});
  const turns = turnsOf(12);
  const measure = measureFor(doc, 200000);
  /** @type {any[]} */
  const sliced = [];
  const make = () => rig({ turns, agent: true, pricing: { m: { contextTokens: 6500 }, "house-cheap": { contextTokens: 6500 } }, sliceConfig: { maxSliceTokens: 2000 }, sliceSummarize: async (/** @type {any} */ o) => { sliced.push(o); return { text: "SLICED", calls: 2 }; } });
  const on = (/** @type {string} */ sessionModel) => ({ chain: CHAIN, doc, turns, compactions: [], sessionModel, window: 200000, measure });
  const loop = make(), agent = make();
  const lp = await loop.compactor.plan(on("m"));
  const ap = await agent.compactor.plan(on("claude/sonnet"));
  assert.deepEqual([lp.methods.summary.reads, lp.methods.summary.slices], ["folded", 1], `the loop's turns, too big whole, fold first: ${lp.methods.summary.transcriptTokens}`);
  assert.deepEqual([ap.methods.summary.reads, ap.methods.summary.slices], ["whole", 1], `a coding agent's copy is its folds: ${ap.methods.summary.transcriptTokens}`);
  const out = await agent.compactor.run({ ...on("claude/sonnet"), trigger: "manual", method: "summary" });
  assert.equal(out.ok, true, out.error);
  assert.deepEqual([out.how, out.model, sliced.length], ["call", "house-cheap", 0]);
  const read = String(agent.calls[0].user);
  assert.ok(read.includes("⚙ read f1.txt") && read.includes("Turn 12 done: f12.txt read."), "each call on a line, and the agent's words");
  assert.ok(!read.includes("contents of file"), "no tool output");
  const folded = await loop.compactor.run({ ...on("m"), trigger: "manual", method: "summary" });
  assert.deepEqual([folded.ok, folded.ok && folded.how, sliced.length], [true, "call", 0], "one call, no slices");
  assert.ok(!String(loop.calls[0].user).includes("contents of file"), "the loop's turns read folded");
  assert.match(String(folded.ok && folded.note), /from the turns with their tool calls folded/);
});

// (fails before: yes — the slices read a coding agent's turns whole: every call and every result)
test("a coding agent's session too long for one call goes to the slice pass as its folds, the head's summary first", async () => {
  // No instant fold: the side model's folded turns would be one here (the owner's rules of 10-31).
  const doc = settingsFor({ context: { compaction: { instantTokens: 0 } } });
  const turns = turnsOf(61);
  /** @type {any[]} */
  const sliced = [];
  const r = rig({ turns, agent: true, pricing: { m: { contextTokens: 6500 }, "house-cheap": { contextTokens: 6500 } }, sliceConfig: { maxSliceTokens: 2000 }, sliceSummarize: async (/** @type {any} */ o) => { sliced.push(o); return { text: "SLICED", calls: 2 }; } });
  const head = { id: 1, from_turn: 1, to_turn: 1, kind: "plain", text: "EARLIER" };
  const out = await r.compactor.run({ chain: CHAIN, doc, turns, compactions: [head], sessionModel: "claude/sonnet", window: 200000, measure: measureFor(doc, 200000), trigger: "manual", method: "summary" });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.how, "slices");
  const ms = sliced[0].messages;
  assert.match(ms[0].content[0].text, /^\[The summary an earlier compaction wrote of turn 1\]\nEARLIER/);
  assert.equal(ms.length, 2 + 60 * 2, "the head's pair, then two messages a turn");
  assert.ok(ms.every((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : []).every((/** @type {any} */ b) => b.type === "text")), "words alone: no call, no result");
  assert.match(ms[3].content[0].text, /⚙ read f2\.txt/);
});

test("legacy follow settings never enable a second writer for agent history", () => {
  for (const follow of [undefined, true, false]) {
    const doc = { context: { compaction: { follow } } };
    assert.deepEqual(compactionSettingsOf(doc), compactionSettingsOf(null));
  }
});

// ---- refusals: nothing half-written -------------------------------------------------------------------------------

// (fails before: yes — the look of HarnessV4_Tasks U3-5: a summary's row kept the figure weighed before it was written,
// with a stand-in of at least 1,000 tokens — a short summary of a small session read "7.3k → ≈8.0k")
test("a fold or summary of Filament's copy stays an estimate even without a prior agent count", async () => {
  for (const method of ["fold", "summary"]) {
    const turns = turnsOf(3);
    const r = rig({ turns, agent: true });
    const out = await runWith(r, { doc: settingsFor({}), turns, sessionModel: "claude/sonnet", method });
    assert.equal(out.ok, true, out.error);
    assert.ok(r.rows[0].detail.after > 0);
    assert.equal(r.rows[0].detail.exact, false, method);
  }
});

test("a written summary's row says what the next request weighs with it, measured; in a coding agent's session it stays an estimate", async () => {
  const doc = settingsFor({});
  const turns = turnsOf(3);
  const measure = measureFor(doc, 20000);
  const r = rig({ turns, answer: async () => written });
  const planned = (await r.compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure })).methods.summary.after;
  const out = await runWith(r, { doc, turns, method: "summary" });
  assert.equal(out.ok, true, out.error);
  const weighed = (await measure({ turns, compactions: [{ from_turn: 1, to_turn: 3, kind: "pending", text: written, attached: r.rows[0].attached?.text || null }] })).sent;
  assert.ok(weighed < planned, `the summary as written (${weighed}) weighs less than its stand-in (${planned})`);
  assert.deepEqual([out.after, r.rows[0].detail.after, r.rows[0].detail.exact], [weighed, weighed, true]);
  // What a coding agent holds is not Filament's composition: the figure is the better one, and still said as an estimate.
  const r2 = rig({ turns, answer: async () => written });
  const agents = await r2.compactor.run({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure, trigger: "manual", method: "summary", held: 15_000 });
  assert.equal(agents.ok, true, agents.error);
  assert.deepEqual([r2.rows[0].detail.before, r2.rows[0].detail.after, r2.rows[0].detail.exact], [15_000, weighed, false]);
});

// (fails before: yes — X12 A's L12d: over a pointer, the summary as written was weighed without the line that says the
// pointer's turns are not in the copy, which its lead carries)
test("over a pointer, the summary as written is weighed with what the pointer stood for, as its lead carries it", async () => {
  const doc = settingsFor({});
  const turns = turnsOf(4);
  const head = { id: 1, method: "own", kind: "plain", from_turn: 1, to_turn: 1, text: pointerLine({ by: "Codex", from: 1, to: 1, during: 2 }), detail: { during: 2, cutAfter: null, by: "Codex", how: "agent-own", pointer: true } };
  const r = rig({ turns, answer: async () => written });
  const out = await runWith(r, { doc, turns, compactions: [head], method: "summary" });
  assert.equal(out.ok, true, out.error);
  const row = r.rows[0];
  assert.deepEqual([row.fromTurn, row.detail.pointed], [2, { by: "Codex", from: 1, to: 1 }]);
  const weighed = (await measureFor(doc, 20000)({ turns, compactions: [head, { from_turn: 2, to_turn: 4, kind: "pending", text: written, attached: row.attached?.text || null, detail: { pointed: row.detail.pointed } }] })).sent;
  assert.equal(row.detail.after, weighed);
});

// (fails before: yes — the review of pmove: after the agent declined, the side model wrote from the turns since alone, and
// its row stood for the pointer's turns as the agent's would, the line that says they are not in the copy dropped)
test("over a pointer, the session that holds its turns writes for them too; a writer that takes over after it declines stands for the turns since, the pointer's still said gone", async () => {
  const doc = settingsFor({ context: { compaction: { instantTokens: 0 } } });
  const turns = turnsOf(4);
  const head = { id: 1, method: "own", kind: "plain", from_turn: 1, to_turn: 1, text: pointerLine({ by: "Codex", from: 1, to: 1, during: 2 }), detail: { during: 2, cutAfter: null, by: "Codex", how: "agent-own", pointer: true } };
  /** @param {any} r @param {any} write @param {any} [over] @param {any} [o] */
  const run = (r, write, over = head, o = {}) => r.compactor.run({ chain: CHAIN, doc, turns, compactions: [over], sessionModel: "cx/gpt", window: 20000, measure: measureFor(doc, 20000), trigger: "line", held: o.held ?? null, self: { model: "cx/gpt", sealed: pointedOf(over), write, budget: o.budget ?? null } });
  const decline = async () => { throw new SummaryRefusal({ category: "declined" }, "r1", 0.07); };
  const own = rig({ turns, summarizer: "other" });
  const by = await run(own, async () => ({ text: "<summary>THE AGENT'S</summary>", how: "fork", usage: null }));
  assert.equal(by.ok, true, by.ok ? "" : by.error);
  assert.deepEqual([own.rows[0].fromTurn, own.rows[0].toTurn, own.rows[0].detail.pointed, own.calls.length], [1, 4, undefined, 0]);
  const declined = rig({ turns, summarizer: "other" });
  const taken = await run(declined, decline);
  assert.equal(taken.ok, true, taken.ok ? "" : taken.error);
  assert.deepEqual(declined.calls.map((c) => c.model), ["other"]);
  assert.deepEqual([declined.rows[0].fromTurn, declined.rows[0].toTurn, declined.rows[0].detail.pointed, declined.rows[0].detail.model], [2, 4, { by: "Codex", from: 1, to: 1 }, "other"]);
  assert.doesNotMatch(String(taken.ok && taken.note), /handed no summary of/);
  // With no turn since the pointer, no other writer has anything to stand for: the refusal stands.
  const whole = { ...head, to_turn: 4, text: pointerLine({ by: "Codex", from: 1, to: 4 }), detail: { by: "Codex", how: "agent-own", pointer: true } };
  const alone = rig({ turns, summarizer: "other" });
  const refused = await run(alone, decline, whole);
  assert.deepEqual([refused.ok, alone.calls.length, alone.rows.length], [false, 0, 0]);
  assert.match(String(!refused.ok && refused.error), /declined the summary/);
  // At the line, a summary bigger than what the agent holds makes no room, and is not written; only a move's, asked
  // within the room the side moved to has (`budget`), is written whatever the copy weighed.
  const long = async () => ({ text: `<summary>${"a long account of the turns. ".repeat(600)}</summary>`, how: "fork", usage: null });
  const atLine = rig({ turns, summarizer: "other" });
  const bigger = await run(atLine, long, head, { held: 500 });
  assert.deepEqual([bigger.ok, !bigger.ok && bigger.status, atLine.rows.length], [false, 409, 0]);
  const moving = rig({ turns, summarizer: "other" });
  const moved = await run(moving, long, head, { held: 500, budget: 8000 });
  assert.equal(moved.ok, true, moved.ok ? "" : moved.error);
  assert.equal(moving.rows[0].fromTurn, 1);
});

// (fails before: yes — HarnessV4_Tasks C30 item 7: Compact now on a short chat wrote a summary longer than its turns,
// and the chat grew by it)
test("a summary that would leave the chat no smaller is not written, said by its figures; a turn that waits on it folds instead", async () => {
  const doc = settingsFor({});
  const long = async () => `THE SUMMARY ${"a long account of very little happening. ".repeat(400)}`;
  const turns = turnsOf(2, { big: 0 });
  const r = rig({ turns, answer: long });
  const out = await runWith(r, { doc, turns, method: "summary" });
  assert.deepEqual([out.ok, out.status], [false, 409]);
  assert.match(String(out.error), /^the compaction model \(m\) wrote a summary that leaves the chat no smaller — ≈[\d,]+ tokens with it, ≈[\d,]+ as it is — so nothing was written$/);
  assert.equal(r.calls.length, 1, "the summary was written…");
  assert.equal(r.rows.length, 0, "…and not kept");
  // A turn waiting on it at the line: folding makes the room, at once and with no model.
  const three = turnsOf(3, { big: 2000 });
  const r2 = rig({ turns: three, answer: long });
  const folded = await r2.compactor.run({ chain: CHAIN, doc, turns: three, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000), trigger: "line", method: "summary", fallback: true });
  assert.equal(folded.ok, true, folded.ok ? "" : folded.error);
  assert.equal(folded.method, "fold");
  assert.match(String(folded.ok && folded.note), /wrote a summary that leaves the chat no smaller .*; folding calls no model\)/);
  assert.deepEqual(r2.rows.map((x) => x.method), ["fold"], "the fold's row alone");
});

test("the guard and the stop are asked right before the write; a failed or empty summary writes nothing; an unknown method is refused", async () => {
  const doc = settingsFor({});
  let turns = turnsOf(3);
  let r = rig({ turns });
  const busy = await runWith(r, { doc, turns, guard: () => "a turn started meanwhile" });
  assert.deepEqual({ ok: busy.ok, status: busy.status, error: busy.error }, { ok: false, status: 409, error: "a turn started meanwhile" });
  assert.equal(r.calls.length, 1, "the summary was written…"); assert.equal(r.rows.length, 0, "…and not stored");
  const foldBusy = await runWith(r, { doc, turns, method: "fold", guard: () => "busy" });
  assert.equal(foldBusy.status, 409); assert.equal(r.rows.length, 0); assert.equal(turns[0].meta.compacted, undefined, "no mark either");
  const stop = new AbortController();
  r = rig({ turns, answer: async () => { stop.abort(); return "LATE"; } });
  const stopped = await runWith(r, { doc, turns, signal: stop.signal });
  assert.deepEqual({ status: stopped.status, error: stopped.error }, { status: 409, error: "stopped before anything was written" });
  assert.equal(r.rows.length, 0);
  r = rig({ turns, answer: async () => { throw new Error("the model is down"); } });
  const down = await runWith(r, { doc, turns });
  assert.equal(down.status, 502); assert.match(down.error, /the compaction model \(m\) failed: the model is down/);
  r = rig({ turns, answer: async () => "   " });
  const empty = await runWith(r, { doc, turns });
  assert.equal(empty.status, 502); assert.match(empty.error, /returned an empty summary/);
  assert.equal(r.rows.length, 0);
  for (const gone of ["squash", "auto", "trim", "newest"]) assert.equal((await runWith(r, { doc, turns, method: gone })).status, 400, `${gone} is no method`);
  turns = [];
  const nothing = await runWith(rig({ turns }), { doc, turns, method: "summary" });
  assert.deepEqual([nothing.status, nothing.error], [409, "summary: no finished turn to summarize"]);
});

// (fails before: yes — a compaction started no learning: its turns waited for the session to go idle)
test("each compaction written starts its learning run through memory, named by its trigger; the note and the op say what memory answered; nothing written, nothing learned (HarnessV3-Memory M7-D27)", async () => {
  const doc = settingsFor({});
  /** @type {any[]} */
  const asked = [];
  /** @type {any} */
  let answer = { learning: true, model: "house-cheap" };
  const compacted = (/** @type {string} */ chainId, /** @type {any} */ o) => (asked.push([chainId, o]), answer);
  const compactionOps = (/** @type {any} */ r) => r.recorded.filter((/** @type {any[]} */ x) => x[0] === "compaction");
  let turns = turnsOf(4);
  let r = rig({ turns, compacted });
  const fold = await runWith(r, { doc, turns, method: "fold", trigger: "line" });
  assert.deepEqual(asked, [["c1", { door: "line" }]], "the fold at the line: one run, by the line's door");
  assert.deepEqual(fold.learning, answer);
  assert.ok(fold.note.endsWith("; learning from them now on house-cheap"), fold.note);
  assert.equal(compactionOps(r)[0][2].detail.learning, "started");
  // A summary by hand, and memory saying why not.
  answer = { learning: false, why: "the session opted out of learning (memory.learn or privacy.learn is off)" };
  turns = turnsOf(3);
  r = rig({ turns, compacted });
  const summary = await runWith(r, { doc, turns, trigger: "manual" });
  assert.equal(summary.ok, true, summary.error);
  assert.deepEqual(asked.at(-1), ["c1", { door: "manual" }]);
  assert.deepEqual(summary.learning, answer);
  assert.ok(summary.note.endsWith(`; nothing learned from them now: ${answer.why}`), summary.note);
  assert.equal(compactionOps(r)[0][2].detail.learning, answer.why);
  // Nothing written: the summary failed, or a turn started meanwhile.
  const before = asked.length;
  r = rig({ turns, compacted, answer: async () => { throw new Error("the model is down"); } });
  assert.equal((await runWith(r, { doc, turns })).status, 502);
  r = rig({ turns, compacted });
  assert.equal((await runWith(r, { doc, turns, method: "fold", guard: () => "busy" })).status, 409);
  assert.equal((await runWith(r, { doc, turns, guard: () => "busy" })).status, 409);
  assert.equal(asked.length, before, "nothing written, nothing learned");
  // A memory with no learner door: no words, no detail.
  turns = turnsOf(3);
  r = rig({ turns });
  const plain = await runWith(r, { doc, turns, method: "fold" });
  assert.equal(plain.learning, null);
  assert.ok(!/learn/.test(plain.note), plain.note);
  assert.equal("learning" in compactionOps(r)[0][2].detail, false);
});

test("the settings read with their defaults and bounds; a summary's size is guessed from the session's own past summaries", () => {
  assert.deepEqual(compactionSettingsOf(null), { method: "summary", writer: null, instantTokens: 20000, agent: "suggested", resumeQuestion: true, changeQuestion: true });
  // A retired keepWhole an older layer keeps is read as nothing (core/retired-knobs.js).
  assert.deepEqual(compactionSettingsOf({ context: { compaction: { method: "fold", keepWhole: 99, writer: "model", instantTokens: -5, agent: "own", resumeQuestion: false, changeQuestion: false, follow: false } } }), { method: "fold", writer: "model", instantTokens: 0, agent: "own", resumeQuestion: false, changeQuestion: false });
  // Values no layer holds any more read as their defaults, with no conversion (the owner's rules of 10-31).
  const gone = compactionSettingsOf({ context: { compaction: { method: "trim", writer: "auto", target: 30 } } });
  assert.deepEqual([gone.method, gone.writer, "target" in gone, "tailPercent" in gone], ["summary", null, false, false]);
  assert.equal(compactionSettingsOf({ context: { compaction: { method: "auto" } } }).method, "summary");
  const odd = compactionSettingsOf({ context: { compaction: { method: "squash", writer: "nobody", agent: "nobody", resumeQuestion: "no" } } });
  assert.deepEqual([odd.method, odd.agent, odd.resumeQuestion], ["summary", "suggested", true]);
  assert.equal(summaryEstimate(100_000, []), 6000, "6% of what it condenses");
  assert.equal(summaryEstimate(1000, []), 1000, "never under 1,000");
  assert.equal(summaryEstimate(10_000_000, []), SUMMARY_ESTIMATE_CEILING, "never guessed over the estimate's ceiling");
  assert.equal(summaryEstimate(100_000, [{ text: "a ".repeat(400) }, { text: "b ".repeat(4000) }, { text: "c ".repeat(40) }]) > 0, true);
  // (fails before: yes — the owner's look of 10-24: the stand-in "summary " counted 1.5 tokens where 2 were meant, so a
  // guess of 6.5K weighed 4.9K in the plan)
  assert.deepEqual([6500, 1000].map((n) => estimateTokens(filler(n))), [6500, 1000], "a summary not yet written weighs what it is guessed at");
  // (fails before: yes — HarnessV4_Tasks C30 item 6: every summary the session ever had was opened for the guess) The
  // newest five with text say it, their median; an older one is never opened, a fold's row holds none.
  const opened = () => { throw new Error("an older summary was opened"); };
  const rows = [{ get text() { return opened(); } }, ...[400, 800, 1200, 1600, 2000].map((n) => ({ text: "w".repeat(n * 4) })), { text: null }];
  assert.equal(SUMMARY_ESTIMATE_PAST, 5);
  assert.equal(summaryEstimate(100_000, rows), estimateTokens("w".repeat(1200 * 4)), "the median of the newest five");
});

// ---- the three kinds (the owner's rules of 10-31) ---------------------------------------------------------------------

/** @param {{ window: number, instant?: number, writer?: string, sliceSummarize?: any, subagents?: any }} o */
const sideRun = async ({ window, instant, writer = "model", sliceSummarize = null, subagents = null }) => {
  const turns = turnsOf(4);
  const doc = settingsFor({ context: { compaction: { writer, ...(instant != null ? { instantTokens: instant } : {}) } } });
  const pricing = { m: { contextTokens: window }, "house-cheap": { contextTokens: window } };
  const r = rig({ turns, pricing, sliceConfig: { maxSliceTokens: 200 }, sliceSummarize, subagents });
  const on = { chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 200_000, measure: measureFor(doc, 200_000) };
  const p = await r.compactor.plan(on);
  const out = await r.compactor.run({ ...on, trigger: "manual" });
  return { p, out: /** @type {any} */ (out), r, read: r.calls.map((c) => String(c.user)) };
};

// (fails before: yes — the side model's reading had no name in the plan, `reads` undefined)
test("the side model reads the turns whole where they fit one call of its window: their calls and results, one call", async () => {
  const { p, out, r, read } = await sideRun({ window: 20_000 });
  assert.deepEqual([p.methods.summary.model, p.methods.summary.reads, p.methods.summary.slices], ["house-cheap", "whole", 1]);
  assert.deepEqual([out.ok, out.method, out.how, out.model], [true, "summary", "call", "house-cheap"]);
  assert.equal(read.length, 1);
  assert.ok(read[0].includes("contents of file 1"), "the tool results are read");
  assert.equal(r.rows[0].detail.folded, undefined);
});

// (fails before: yes — a side model whose turns did not fit one call read them whole all the same, in one call or in
// slices, and a fold that left the earlier turns small was never made in its place)
test("too big whole for the side model: the tool calls fold first, and folded turns at the instant line or under are an instant fold — no model call", async () => {
  const { p, out, r } = await sideRun({ window: 4000 });
  assert.equal(p.methods.fold.instant, true, `the fold leaves ≈${p.methods.fold.earlier} of the earlier turns, under 20,000`);
  assert.deepEqual([p.methods.summary.reads, p.methods.summary.calls, p.methods.summary.cost, p.methods.summary.after], ["instant", 0, 0, p.methods.fold.after], "the plan says the fold's figures");
  assert.deepEqual([out.ok, out.method, out.how, out.model], [true, "fold", "local", null]);
  assert.equal(r.calls.length, 0, "no model called");
  assert.deepEqual(r.rows.map((x) => [x.method, x.summaryText, x.fromTurn, x.toTurn]), [["fold", null, 1, 4]], "the fold's row: turns 1–4, the newest too");
  assert.match(out.note, /^compaction: turns 1–4 folded on request \(the side model's reading: the turns, their tool calls folded, leave ≈[\d,]+ tokens, within the 20,000 of an instant fold, so no model call\) — /);
});

// (fails before: yes — the side model read the turns whole, every result in its transcript)
test("over the instant line, the side model summarizes the folded copy in one call where it fits", async () => {
  // The fold leaves ≈300 tokens of these earlier turns, the newest folded too: the line stands under it.
  const { p, out, r, read } = await sideRun({ window: 4000, instant: 200 });
  assert.equal(p.methods.fold.instant, false);
  assert.match(p.methods.fold.instantWhy, /^it leaves ≈[\d,]+ tokens of the turns it folds, over the 200 an instant fold may leave$/);
  assert.equal(p.methods.fold.possible, true, "a fold still runs where it is asked for by name: the line is the offer's");
  assert.deepEqual([p.methods.summary.reads, p.methods.summary.slices], ["folded", 1]);
  assert.ok(p.methods.summary.transcriptTokens < 1000, `the folded copy: ${p.methods.summary.transcriptTokens}`);
  assert.deepEqual([out.ok, out.how, out.model], [true, "call", "house-cheap"]);
  assert.equal(read.length, 1);
  assert.ok(read[0].includes("⚙ read f1.txt") && !read[0].includes("contents of file"), "one line per call, no tool output");
  assert.equal(r.rows[0].detail.folded, true);
  assert.match(out.note, /by house-cheap, from the turns with their tool calls folded \(too big whole for one call\)/);
});

// (fails before: yes — the slices read the turns whole)
test("still too big folded: the side model's last resort is slices, of the folded copy", async () => {
  /** @type {any[]} */
  const sliced = [];
  const { p, out } = await sideRun({ window: 3000, instant: 200, sliceSummarize: async (/** @type {any} */ o) => (sliced.push(o), { text: "SLICED", calls: 2 }) });
  assert.equal(p.methods.summary.reads, "slices");
  assert.ok(p.methods.summary.slices > 1, String(p.methods.summary.slices));
  assert.deepEqual([out.ok, out.how], [true, "slices"]);
  assert.equal(sliced.length, 1);
  assert.ok(sliced[0].messages.every((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : []).every((/** @type {any} */ b) => b.type === "text")), "words alone: no call, no result");
});

// (fails before: yes — the plan had no instant line; `instant` undefined)
test("the instant line is a setting: 20,000 tokens of the earlier turns by default, 0 for never; the same model never takes it", async () => {
  assert.equal(KNOBS["context.compaction.instantTokens"].default, 20000);
  const off = await sideRun({ window: 4000, instant: 0 });
  assert.deepEqual([off.p.methods.fold.instant, off.p.methods.summary.reads, off.out.how], [false, "folded", "call"]);
  assert.match(off.p.methods.fold.instantWhy, /instant fold is off/);
  // The same model, too big whole: it reads the folded copy, and writes the summary — no fold in its place.
  const same = await sideRun({ window: 4000, writer: "session" });
  assert.deepEqual([same.p.methods.fold.instant, same.p.methods.summary.model, same.p.methods.summary.reads], [true, "m", "folded"]);
  assert.deepEqual([same.out.method, same.out.how, same.out.model], ["summary", "call", "m"]);
  assert.ok(!same.read[0].includes("contents of file"));
});

// (fails before: yes — no recommendation: the plan named no kind for a warm cache or a cold one)
test("the plan weighs both writers side by side and recommends by the cache: the same model while it is warm and a fork has room, else the side model", async () => {
  const warm = { cacheOf: () => ({ state: "warm", leftMs: 120_000, tokens: 2000, model: "m", thinking: null }), forkCall: async () => ({ ok: true, text: "FORKED" }) };
  const hot = await sideRun({ window: 20_000, writer: "session", subagents: warm });
  assert.equal(hot.p.recommended, "session");
  assert.deepEqual([hot.p.writers.session.model, hot.p.writers.session.reads, hot.p.writers.side.model, hot.p.writers.side.reads], ["m", "fork", "house-cheap", "whole"]);
  assert.equal(hot.out.how, "fork");
  const cold = await sideRun({ window: 20_000, writer: "session" });
  assert.equal(cold.p.recommended, "model", "cold: the side model");
  assert.deepEqual([cold.p.writers.session.reads, cold.p.writers.session.possible], ["whole", true], "the same model can still write, reading it all again");
  // No side model to write: the same model, whatever the cache.
  const turns = turnsOf(3);
  const doc = settingsFor({});
  const alone = await rig({ turns, summarizer: "" }).compactor.plan({ chain: CHAIN, doc, turns, compactions: [], sessionModel: "m", window: 20000, measure: measureFor(doc, 20000) });
  assert.deepEqual([alone.recommended, alone.writers.side], ["session", null]);
});

// (fails before: yes — the refusal named Newest turns only, a way the owner's rules of 10-31 take away)
test("a summary refused for want of a model names the instant fold, which needs none, where it can run", async () => {
  const turns = turnsOf(4);
  const doc = settingsFor({ context: { compaction: { writer: "model" } } });
  const r = rig({ turns, summarizer: "" });
  const out = /** @type {any} */ (await runWith(r, { doc, turns, method: "summary" }));
  assert.deepEqual([out.ok, out.status], [false, 400]);
  assert.match(out.error, /^summary: no side model to summarize with: .* — Instant fold makes room with no model call$/);
});

// ---- the stored side: the head, the row's method, the words ----------------------------------------------------------

test("the head is the newest row with text; a fold row heads nothing; a compaction's words by its method", () => {
  const rows = [
    { from_turn: 1, to_turn: 4, kind: "plain", text: "S1" },
    { from_turn: 1, to_turn: 9, kind: "manual", method: "fold", text: null },
  ];
  assert.equal(compactionHead(rows).text, "S1");
  assert.equal(compactionHead([rows[1]]), null);
  assert.equal(compactionWords({ fromTurn: 1, toTurn: 4, method: "fold" }), "turns 1–4 folded");
  // (fails before: yes — the owner's rules of 10-31 took /trim: an old row of its reads as any summary does)
  assert.equal(compactionWords({ fromTurn: 1, toTurn: 4, method: "trim" }), "turns 1–4 compacted into one summary");
  assert.equal(compactionWords({ fromTurn: 1, toTurn: 4 }), "turns 1–4 compacted into one summary");
  // The slice pass as one summary text: no verbatim tail — the turns kept are real turns beside it.
  const joined = joinSlices({ digest: "D", slices: [{ n: 1, from: 1, to: 4, text: "A" }, { n: 2, from: 5, to: 9, text: "B", hollow: true }], missing: "2 turn group(s) could not be summarized." });
  assert.equal(joined, "## Earlier, condensed\nD\n\n## Part 1 — messages 1 to 4\nA\n\n## Part 2 — messages 5 to 9 (unusually short for its size — treat this part as incomplete; the originals are in Filament's archive)\nB\n\n## Not represented\n2 turn group(s) could not be summarized.");
  assert.equal(joinSlices({ digest: null, slices: [{ n: 1, from: 1, to: 2, text: "A" }] }), "## Part 1 — messages 1 to 2\nA");
});

const dir = mkdtempSync(join(tmpdir(), "filament-compactor-"));
const opened = [];
after(async () => {
  for (const a of opened) a.close();
  await removeDirs(dir);
});
let clock = 1_759_000_000_000;
const openArchive = (file) => {
  const a = new Archive({ file, now: () => (clock += 1000) });
  opened.push(a);
  return a;
};
const archivedTurn = (a, chainId, n) => {
  const { turnId } = a.beginTurn(chainId, { requestId: `r${n}`, model: "m", upstream: "u", userMessage: { role: "user", content: [{ type: "text", text: `turn ${n}` }] } });
  a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [{ type: "text", text: `done ${n}` }] }, requestId: `r${n}c` });
  return turnId;
};

// (fails before: yes — the compactions table had no method, and every row carried a summary message)
// (and fails before: yes — a row added without a method was written, its method null, for the readers to guess at)
test("compactions: every row names its method (one without is refused), a fold row with no text that marks its turns, a fork copies the method", () => {
  const b = openArchive(join(dir, "methods.db"));
  const chain = b.chainForKey("n:methods", { cwd: dir, client: "harness", model: "m" });
  assert.throws(() => b.addCompaction(chain.id, { fromTurn: 1, toTurn: 1, summaryText: "OLD", kind: "plain", window: "harness" }), /names its method/);
  assert.deepEqual(b.getCompactions(chain.id), [], "and nothing was written");
  b.addCompaction(chain.id, { fromTurn: 1, toTurn: 1, summaryText: "OLD", kind: "plain", window: "harness", method: "summary" });
  assert.deepEqual(b.getCompactions(chain.id).map((c) => [c.kind, c.method]), [["plain", "summary"]]);
  const ids = [1, 2, 3].map((n) => archivedTurn(b, chain.id, n));
  const { id, marked } = b.compactTurns(chain.id, { turnIds: ids.slice(0, 2), shape: "fold", kind: "manual", method: "fold", fromTurn: 1, toTurn: 2, window: "harness" });
  assert.equal(marked, 2);
  const row = b.getCompactions(chain.id).find((c) => c.id === id);
  assert.deepEqual({ method: row.method, kind: row.kind, summary_hash: row.summary_hash }, { method: "fold", kind: "manual", summary_hash: null });
  const bodies = b.turnBodies(chain.id);
  assert.deepEqual(bodies[0].meta.compacted, { shape: "fold", id, at: bodies[0].meta.compacted.at });
  assert.equal(bodies[2].meta.compacted, undefined);
  const s = b.addCompaction(chain.id, { fromTurn: 1, toTurn: 3, summaryText: "NEW", kind: "plain", window: "harness", method: "summary" });
  assert.ok(s.hash, "a summary row still carries its message");
  const fork = b.forkChain(chain.id, { atTurn: 3, key: "n:methods-fork" });
  assert.deepEqual(b.getCompactions(fork.id).map((c) => c.method), ["summary", "fold", "summary"]);
});

// (fails before: yes — rows had no detail, nothing could undo a compaction, and a fork kept marks naming its source's
// rows and dropped a fold row its cut ran through)
test("compactions: a row's detail; undo takes the row and its marks (a summary stays); a fork renames its marks and keeps the fold row the cut runs through", () => {
  const a = openArchive(join(dir, "detail.db"));
  const chain = a.chainForKey("n:detail", { cwd: dir, client: "harness", model: "m" });
  const ids = [1, 2, 3, 4, 5].map((n) => archivedTurn(a, chain.id, n));
  const fold = a.compactTurns(chain.id, { turnIds: ids.slice(0, 4), shape: "fold", kind: "manual", method: "fold", fromTurn: 1, toTurn: 4, window: "harness", detail: { before: 9000, after: 3000, model: null, how: "local" } });
  assert.deepEqual(a.getCompactions(chain.id)[0].detail, { before: 9000, after: 3000, model: null, how: "local" });
  assert.equal("detail_json" in a.getCompactions(chain.id)[0], false, "the stored JSON is read, not handed out raw");
  // The fork at turn 2 runs through the 1–4 fold: the row comes along clamped, and the marks name the fork's copy.
  const fork = a.forkChain(chain.id, { atTurn: 2, key: "n:detail-fork" });
  const frows = a.getCompactions(fork.id);
  assert.deepEqual(frows.map((c) => [c.from_turn, c.to_turn, c.method]), [[1, 2, "fold"]]);
  assert.deepEqual(a.turnBodies(fork.id).map((t) => t.meta.compacted?.id), [frows[0].id, frows[0].id]);
  assert.notEqual(frows[0].id, fold.id);
  // Undo in the source: the row and its four marks go; the learner's summary the turn carries stays.
  a.setTurnSummary(ids[0], "asked: 1");
  const undone = a.undoCompaction(chain.id, fold.id);
  assert.equal(undone.unmarked, 4);
  assert.equal(a.getCompactions(chain.id).length, 0);
  const after = a.turnBodies(chain.id);
  assert.deepEqual(after.map((t) => t.meta.compacted), [undefined, undefined, undefined, undefined, undefined]);
  assert.equal(after[0].summary, "asked: 1", "the summary is the turn's own");
  assert.equal(a.undoCompaction(chain.id, fold.id), null, "nothing left to undo");
  assert.deepEqual(a.turnBodies(fork.id).map((t) => t.meta.compacted?.shape), ["fold", "fold"], "the fork's marks are its own: untouched");
});

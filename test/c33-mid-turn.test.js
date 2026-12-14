// @ts-check
// HarnessV4_Tasks C33 step 4, room in the whole chat in the middle of a running turn. Filament's own loop made room in
// a running turn by folding that turn's own steps; the earlier turns were out of its reach. A turn that began near its
// line on a long history therefore folded the work it was doing while the old history stayed whole, or stood down.
// Where the earlier turns are the bigger part, they give way first — by the session's own method, once a turn — and
// the loop swaps the start of its conversation for the session composed again. The loop is driven directly here, with
// a scripted model call and no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { SummaryRefusal } from "../src/core/failure.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { trajectoryProblem } from "../src/app/sessions/shapes.js";
import { roundCompactionWords, roundCompactingWords } from "../src/ui/harness/lib/labels.js";
import { compactionWords } from "../src/ui/harness/panes/run.js";
import { metaContextText } from "../src/core/meta-words.js";
import { READ_ONLY_TEXT } from "../src/core/mode-words.js";

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const reply = (/** @type {any[]} */ content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 0, output_tokens: 5 } }, id: null });
const sink = () => ({ blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } });
const text = (/** @type {any} */ m) => (typeof m?.content === "string" ? m.content : (m?.content || []).map((/** @type {any} */ b) => b?.text ?? (typeof b?.content === "string" ? b.content : "")).join("\n"));

// A long history: three earlier turns, each a big reply, then this turn's message.
const OLD = "old history ".repeat(2000);
const history = () => [
  { role: "user", content: [{ type: "text", text: "turn 1" }] },
  { role: "assistant", content: [{ type: "text", text: `ONE ${OLD}` }] },
  { role: "user", content: [{ type: "text", text: "turn 2" }] },
  { role: "assistant", content: [{ type: "text", text: `TWO ${OLD}` }] },
  { role: "user", content: [{ type: "text", text: "turn 3" }] },
  { role: "assistant", content: [{ type: "text", text: `THREE ${OLD}` }] },
  { role: "user", content: [{ type: "text", text: "this turn's message" }] },
];
/** The session composed again after its earlier turns gave way: a summary and its acknowledgment. */
const COMPOSED = [
  { role: "user", content: [{ type: "text", text: "[Filament compacted turns 1–3 into the summary below.]\nSUMMARY-OF-THE-EARLIER-TURNS" }] },
  { role: "assistant", content: [{ type: "text", text: "Understood." }] },
];

/**
 * One turn of the loop over the long history: `reads` tool rounds, then its closing words.
 * @param {{ usable: number, window?: number, earlier?: any, reads?: number, resume?: any, summarize?: any, messages?: any[], more?: any }} o
 */
async function run({ usable, window = 200_000, earlier = undefined, reads = 2, resume = null, summarize = null, messages = history(), more = {} }) {
  /** @type {any[]} */
  const bodies = [];
  /** @type {any[]} */
  const events = [];
  let n = 0;
  let summaries = 0;
  const out = await runAgentTurn(/** @type {any} */ ({
    model: "m",
    messages,
    system: "s",
    tools: toolSetFor({ delegateRead: false }),
    modeNow: () => "edit",
    root: tmpdir(),
    readerModel: "",
    maxTokens: 100,
    call: async (/** @type {any} */ c) => {
      bodies.push(structuredClone(c.body));
      return ++n <= reads ? reply([{ type: "text", text: `Reading ${n}.` }, toolUse(`r${n}`, "read", { path: `f${n}.txt` })]) : reply([{ type: "text", text: "Done." }]);
    },
    costOf: () => 0,
    runHand: async () => "the file's few words",
    delegateRead: null,
    mailbox: { read: () => [] },
    permissions: null,
    tree: null,
    onEvent: (/** @type {any} */ e) => events.push(e),
    previewChars: 0,
    sink: sink(),
    signal: null,
    resume,
    compact: {
      usable, window, target: Math.floor(usable / 2), source: "operator", fixed: 0, factor: null,
      summarize: summarize || (async () => { summaries++; return { text: "SUMMARY-OF-THIS-TURN'S-STEPS", by: "m" }; }),
      ...(earlier !== undefined ? { earlier } : {}),
    },
    ...more,
  }));
  return { out, bodies, events, summaries: () => summaries };
}
/** The compaction rows of a run, by kind. @param {any[]} events */
const marks = (events) => events.filter((e) => e.type === "compaction").map((e) => (e.earlier ? (e.result ? "earlier:none" : "earlier") : e.stoodDown ? "down" : e.toRound ? "fold" : "other"));

// (fails before: yes — the loop folded this turn's own steps, the smaller part, and stood down: the earlier turns
// stayed whole for the rest of the turn)
test("at the line with the earlier turns the bigger part: they give way first, the turn's message and its steps stay whole, and nothing of the turn is folded", async () => {
  let asked = 0;
  const { out, bodies, events, summaries } = await run({
    usable: 12_000,
    earlier: async () => { asked++; return { history: COMPOSED, fromTurn: 1, toTurn: 3, method: "summary", note: "compaction: turns 1–3 summarized at the compaction line — ≈18,000 → ≈900 tokens" }; },
  });
  assert.equal(out.status, "done");
  assert.equal(asked, 1, "once a turn");
  assert.deepEqual(marks(events), ["earlier"]);
  assert.equal(summaries(), 0, "no fold of the turn's own steps");
  // The first request went out before the line was weighed? No: the line is weighed before every round, the first too.
  const first = bodies[0].messages;
  assert.deepEqual(first.map((/** @type {any} */ m) => m.role), ["user", "assistant", "user"]);
  assert.match(text(first[0]), /SUMMARY-OF-THE-EARLIER-TURNS/);
  assert.equal(text(first[2]), "this turn's message", "the turn's own message, as it was sent");
  assert.ok(!JSON.stringify(first).includes("old history"), "the earlier turns' words are gone from the request");
  // Every later round carries the same start and the turn's steps whole.
  const last = bodies.at(-1).messages;
  assert.match(text(last[0]), /SUMMARY-OF-THE-EARLIER-TURNS/);
  assert.deepEqual(last.slice(3).map((/** @type {any} */ m) => m.role), ["assistant", "user", "assistant", "user"]);
  assert.ok(JSON.stringify(last).includes("the file's few words"));
  // What the archive takes as the turn's work is the turn's own, from after its message.
  assert.deepEqual(out.work.map((/** @type {any} */ m) => m.role), ["assistant", "user", "assistant", "user"]);
  assert.equal(trajectoryProblem({ turnId: 4, n: 4, user: { role: "user", content: "this turn's message" }, work: out.work, final: { role: "assistant", content: out.final }, meta: {} }), null);
  const ev = events.find((e) => e.type === "compaction");
  assert.deepEqual([ev.fromTurn, ev.toTurn, ev.method], [1, 3, "summary"]);
  assert.ok(ev.tokensBefore > ev.tokensAfter && ev.tokensAfter < 12_000, JSON.stringify(ev));
  assert.ok(events.some((e) => e.type === "compacting" && e.earlier), "said while it runs");
  assert.match(out.notes.join("\n"), /agent: turns 1–3 summarized at the compaction line — ≈18,000 → ≈900 tokens — in the middle of this turn, whose own steps stay whole/);
});

// The owner's of 12-11: an orchestrator's words, and a Custom agent's, ride the top of a turn, never the system prompt,
// said where the request last said otherwise; the chat's mode too. Earlier turns that give way take them with them.
// (fails before: yes — the turn ran on without them, only its next start saying them again)
test("the earlier turns gave way with the persona's words and the chat's mode in them: said again on the turn's own message, kept as its start's words are", async () => {
  const persona = metaContextText({ meta: true, name: "Lead", goodFor: "plans" });
  const messages = history();
  messages[2].content.push({ type: "text", text: READ_ONLY_TEXT }, { type: "text", text: persona });
  /** @type {[string, string][]} */
  const kept = [];
  const { out, bodies } = await run({
    usable: 12_000,
    messages,
    earlier: async () => ({ history: COMPOSED, fromTurn: 1, toTurn: 3, method: "summary", note: "compaction: turns 1–3 summarized at the compaction line" }),
    more: { metaContext: persona, modeNow: () => "read-only", saidAt: (/** @type {string} */ where, /** @type {string} */ t) => void kept.push([where, t]) },
  });
  assert.equal(out.status, "done");
  // The turn's start said neither: the request held both, as the earlier turn's start said them.
  assert.deepEqual(bodies[0].messages.at(-1).content.map((/** @type {any} */ b) => b.text), ["this turn's message", READ_ONLY_TEXT, persona]);
  assert.deepEqual(kept, [["tail", READ_ONLY_TEXT], ["tail", persona]], "kept with the turn's message, so the next turn finds them there");
  // Every later request carries them where they were said, once.
  assert.equal(JSON.stringify(bodies.at(-1).messages).split("the Lead orchestrator").length - 1, 1);
  assert.match(out.notes.join("\n"), /agent: the compaction took the chat's mode and the persona's instructions from the request — said again with its next request/);
});

test("where the turn's own message cannot keep what is put on it (a resume, a sub-agent's run), they go on its first step's results", async () => {
  const persona = metaContextText({ meta: true, name: "Lead", goodFor: "plans" });
  const messages = history();
  messages[2].content.push({ type: "text", text: persona });
  const { out, bodies } = await run({
    usable: 12_000,
    messages,
    earlier: async () => ({ history: COMPOSED, fromTurn: 1, toTurn: 3, method: "summary", note: "compaction: turns 1–3 summarized at the compaction line" }),
    more: { metaContext: persona },
  });
  assert.equal(out.status, "done");
  assert.ok(!JSON.stringify(bodies[0].messages).includes("the Lead orchestrator"), "the first request goes without them");
  const results = bodies[1].messages.at(-1);
  assert.equal(results.content.at(-1).text, persona);
  assert.ok(out.work.some((/** @type {any} */ m) => JSON.stringify(m).includes("the Lead orchestrator")), "the turn's work keeps them as sent");
  assert.match(out.notes.join("\n"), /the persona's instructions from the request — said again on its next step's results/);
});

// A sub-agent's hand summarizes what gives way itself, and keeps the conversation it sends on to its next follow-up.
// (fails before: yes — the hand was given nothing, and the turn's result did not say where its conversation starts now)
test("the hand is given the messages ahead of the turn's own and the door that asked; the result says where the conversation starts now", async () => {
  /** @type {any} */
  let asked = null;
  const { out } = await run({
    usable: 12_000,
    earlier: async (/** @type {any} */ o) => { asked = o; return { history: COMPOSED, fromTurn: 1, toTurn: 3, method: "summary", note: "compaction: turns 1–3 summarized at the compaction line" }; },
  });
  assert.equal(out.status, "done");
  assert.deepEqual(asked.ahead, history().slice(0, -1), "every message ahead of the turn's own");
  assert.deepEqual(asked.liveUser, history().at(-1));
  assert.equal(asked.door, "line");
  assert.ok(asked.signal === null || asked.signal instanceof AbortSignal);
  assert.deepEqual(out.history, COMPOSED);
  // Without a hand, nothing gave way and the result names no start.
  const { out: plain } = await run({ usable: 12_000, reads: 5 });
  assert.equal(plain.history, undefined);
});

test("resuming covers the original request and finished tools, up to the call awaiting an answer", async () => {
  const before = [...history(), { role: "assistant", content: [toolUse("check", "read", { path: "a" })] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "check", content: "original finding" }] }];
  const pending = toolUse("question", "ask", { question: "Now?" });
  const parked = { role: "assistant", content: [pending] };
  const requests = /** @type {import("../src/app/agent/loop.js").EarlierAsk[]} */ ([]);
  const { out, bodies } = await run({
    usable: 12000, reads: 1,
    resume: { answer: "yes", paused: { kind: "ask", convo: [...before, parked], results: [], pending, remaining: [],
      round: 2, root: tmpdir(), plan: null, readerModel: "", heard: [], baseLen: history().length, workFrom: before.length } },
    earlier: async (/** @type {any} */ o) => {
      requests.push(o);
      return { ahead: COMPOSED, history: [], fromTurn: 1, toTurn: 4, method: "summary", note: "finished" };
    },
  });
  assert.equal(out.status, "done");
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].ahead, before);
  assert.equal(requests[0].liveUser, null);
  assert.deepEqual(bodies[0].messages.slice(0, 3), [...COMPOSED, parked]);
  assert.equal(bodies[0].messages[3].content[0].content, "yes");
});

test("a local fold names its reason and keeps the figures on the row", () => {
  const e = { method: "fold", fromRound: 2, toRound: 16, reason: "the writer failed twice", tokensBefore: 127000, tokensAfter: 50000 };
  assert.match(roundCompactingWords(e), /Folding older rounds without a model/);
  assert.match(roundCompactionWords({ why: "overflow-refusal", folded: true, local: true }), /folded without a model before the retry/);
  for (const show of [roundCompactionWords, compactionWords]) assert.match(show(e), /rounds 2–16 folded without a model: the writer failed twice · 127k → 50k/);
  for (const show of [roundCompactionWords, compactionWords]) {
    assert.match(show({ ...e, saved: true, costUsd: 0 }), /originals saved · fold cost \$0/);
    assert.match(show({ ...e, saved: false, costUsd: 0 }), /originals not saved · fold cost \$0/);
    assert.doesNotMatch(show(e), /originals|fold cost/);
  }
});

for (const decline of ["earlier", "rounds"]) test(`one combined step keeps the ${decline} refusal beside the successful summary`, async () => {
  const refused = new SummaryRefusal({ category: "declined" }, "writer", 0.09);
  const work = [1, 2, 3].flatMap(n => [
    { role: "assistant", content: [toolUse("r" + n, "read", { path: "f" })] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "r" + n, content: "detail ".repeat(900) }] },
  ]);
  const { out, events } = await run({
    usable: 12000, reads: 0, more: { goesOn: { work, round: 3 } },
    earlier: async () => decline === "earlier" ? { error: refused.message, refusal: refused.refusal }
      : { history: COMPOSED, fromTurn: 1, toTurn: 3, method: "summary", note: "summarized" },
    summarize: async () => {
      if (decline === "rounds") throw refused;
      return { text: "Progress.", by: "m" };
    },
  });
  assert.equal(out.status, "done");
  assert.equal(events.filter(e => e.type === "compacting" && e.together).length, 1);
  const steps = events.filter(e => e.type === "compaction" && !e.result);
  assert.equal(steps.length, 1);
  const [step] = steps;
  assert.equal(!!step.earlier, decline === "rounds");
  assert.equal(!!step.otherFailure.earlier, decline === "earlier");
  assert.equal(step.otherFailure.refusal.cost, 0.09);
  assert.ok(step.tokensBefore > step.tokensAfter);
  assert.match(roundCompactionWords(step), /provider declined the summary/);
});

test("a refusal ends automatic attempts for those rounds and earlier turns, even while the line stays crossed", async () => {
  let earlier = 0, rounds = 0;
  const refused = new SummaryRefusal({ category: "reasoning_extraction" }, "declined", 0.09);
  const { events, bodies, out } = await run({
    usable: 800, reads: 8,
    earlier: async () => { earlier++; return { error: refused.message, refusal: refused.refusal }; },
    summarize: async () => { rounds++; throw refused; },
  });
  assert.equal(out.status, "done");
  assert.deepEqual([earlier, rounds, bodies.length], [1, 1, 9]);
  const failed = events.filter(e => e.type === "compaction" && e.refusal);
  assert.deepEqual(failed.map(e => e.refusal.cost), [0.09, 0.09]);
  for (const e of failed) assert.match(roundCompactionWords(e), /provider declined the summary/);
  assert.match(roundCompactionWords({ earlier: true, method: "fold", refusal: refused.refusal }), /folded .* because the provider declined the summary/);
});

test("a stop while the hand writes its summary: the hand hears it, the turn ends stopped, nothing gave way and no call went out", async () => {
  const stop = new AbortController();
  /** @type {any[]} */
  let box = [];
  const mailbox = { stopSignal: stop.signal, read: (/** @type {any} */ f) => { const got = box.filter(f || (() => true)); box = box.filter((m) => !got.includes(m)); return got; } };
  /** @type {any[]} */
  const bodies = [];
  /** @type {any} */
  let heard = null;
  const out = await runAgentTurn(/** @type {any} */ ({
    model: "m", messages: history(), system: "s", tools: toolSetFor({ delegateRead: false }), modeNow: () => "edit", root: tmpdir(), readerModel: "", maxTokens: 100,
    call: async (/** @type {any} */ c) => { bodies.push(c.body); return reply([{ type: "text", text: "Done." }]); },
    costOf: () => 0, runHand: async () => "few words", delegateRead: null, mailbox, permissions: null, tree: null,
    onEvent: () => {}, previewChars: 0, sink: sink(), signal: null, resume: null,
    compact: {
      usable: 12_000, window: 200_000, target: 6_000, source: "operator", fixed: 0, factor: null, summarize: async () => ({ text: "S", by: "m" }),
      earlier: async (/** @type {any} */ o) => {
        box.push({ kind: "stop", text: "", from: "harness" });
        stop.abort();
        heard = o.signal?.aborted;
        return { history: COMPOSED, fromTurn: 1, toTurn: 3, method: "summary", note: "compaction: turns 1–3 summarized" };
      },
    },
  }));
  assert.equal(heard, true, "the hand's signal is the turn's cut");
  assert.equal(out.status, "stopped");
  assert.equal(bodies.length, 0);
  assert.equal(out.history, undefined);
});

test("the steps the bigger part: they fold as ever, and the earlier turns are not asked", async () => {
  let asked = 0;
  const big = "a long note ".repeat(4000);
  const bodies = [];
  const events = [];
  let n = 0;
  const out = await runAgentTurn(/** @type {any} */ ({
    model: "m", messages: [{ role: "user", content: "a short chat" }, { role: "assistant", content: "yes" }, { role: "user", content: "read the notes" }], system: "s",
    tools: toolSetFor({ delegateRead: false }), modeNow: () => "edit", root: tmpdir(), readerModel: "", maxTokens: 100,
    call: async (/** @type {any} */ c) => { bodies.push(c.body); return ++n <= 5 ? reply([toolUse(`r${n}`, "read", { path: `f${n}.txt` })]) : reply([{ type: "text", text: "Done." }]); },
    costOf: () => 0, runHand: async () => big, delegateRead: null, mailbox: { read: () => [] }, permissions: null, tree: null,
    onEvent: (/** @type {any} */ e) => events.push(e), previewChars: 0, sink: sink(), signal: null, resume: null,
    compact: { usable: 30_000, window: 200_000, target: 12_000, source: "operator", fixed: 0, factor: null, summarize: async () => ({ text: "SUMMARY-OF-THE-STEPS", by: "m" }), earlier: async () => { asked++; return { error: "never asked" }; } },
  }));
  assert.equal(out.status, "done");
  assert.equal(asked, 0);
  assert.ok(marks(events).includes("fold"), JSON.stringify(marks(events)));
  assert.ok(!marks(events).some((m) => m.startsWith("earlier")));
});

test("the earlier turns cannot give way (all under a summary already, or the method failed): said, and the turn's own steps fold instead, as before", async () => {
  const { out, events, summaries } = await run({ usable: 12_000, reads: 5, more: { runHand: async () => "the file contents ".repeat(100) }, earlier: async () => ({ covered: true, error: "summary: every completed turn is already under the summary of turns 1–3" }) });
  assert.equal(out.status, "done");
  assert.equal(marks(events)[0], "earlier:none");
  assert.ok(marks(events).includes("fold"), `the steps folded after it: ${JSON.stringify(marks(events))}`);
  assert.ok(summaries() >= 1);
  assert.equal(marks(events).filter((m) => m.startsWith("earlier")).length, 1, "asked once, not again every round");
  assert.match(out.notes.join("\n"), /the earlier turns could not give way \(summary: every completed turn is already under the summary of turns 1–3\)/);
});

test("a hand that throws is a way that failed, not a turn that failed", async () => {
  const { out, events } = await run({ usable: 12_000, earlier: async () => { throw new Error("the archive is closed"); } });
  assert.equal(out.status, "done");
  assert.equal(events.find((e) => e.type === "compaction" && e.earlier)?.error, "the archive is closed");
  assert.deepEqual(events.filter(e => e.type === "compaction" && e.earlier).map(e => e.round), [0, 1]);
});

test("a rejected advisory PreCompact hook leaves the history writer available", async () => {
  const none = async () => [];
  const { out, events } = await run({
    usable: 12000, reads: 0,
    earlier: async () => ({ history: COMPOSED, fromTurn: 1, toTurn: 3, method: "summary", note: "summarized" }),
    more: { hooks: {
      pre: none, post: none, turnEnd: none, sessionStart: none, promptSubmit: none, subagentEnd: none, readBackBeforeDone: false,
      preCompact: async () => { throw new Error("hook unavailable"); },
    } },
  });
  assert.equal(out.status, "done");
  assert.deepEqual(marks(events), ["earlier"]);
  assert.equal(out.notes.filter(s => s.includes("hook unavailable")).length, 1);
});

test("with no hand (a sub-agent's launch, a request at the front door) the loop is as it was: the steps fold and the line is checked again", async () => {
  const { out, events } = await run({ usable: 12_000, reads: 5, more: { runHand: async () => "the file contents ".repeat(100) } });
  assert.equal(out.status, "done");
  assert.ok(!marks(events).some((m) => m.startsWith("earlier")));
  assert.ok(marks(events).includes("fold"));
  assert.equal(events.filter(e => e.type === "compaction" && e.result === "held").length, 1);
  assert.ok(!events.some(e => e.type === "compaction" && e.result === "cleared"), "the earlier history alone exceeds the line");
});

test("a turn that pauses after the earlier turns gave way remembers its new start", async () => {
  let n = 0;
  /** @type {any[]} */
  const events = [];
  const out = await runAgentTurn(/** @type {any} */ ({
    model: "m", messages: history(), system: "s", tools: toolSetFor({ delegateRead: false }), modeNow: () => "edit", root: tmpdir(), readerModel: "", maxTokens: 100,
    call: async () => (++n === 1 ? reply([toolUse("r1", "read", { path: "a.txt" })]) : reply([toolUse("q1", "ask", { question: "Which one?", options: ["a", "b"] })])),
    costOf: () => 0, runHand: async () => "few words", delegateRead: null, mailbox: { read: () => [] }, permissions: null, tree: null,
    onEvent: (/** @type {any} */ e) => events.push(e), previewChars: 0, sink: sink(), signal: null, resume: null,
    compact: { usable: 12_000, window: 200_000, target: 6_000, source: "operator", fixed: 0, factor: null, summarize: async () => ({ text: "S", by: "m" }), earlier: async () => ({ history: COMPOSED, fromTurn: 1, toTurn: 3, method: "fold", note: "compaction: turns 1–3 folded at the compaction line" }) },
  }));
  assert.equal(out.status, "paused", JSON.stringify(out.error || out.notes));
  // Two messages of history and the turn's own message: the turn's work starts at the fourth.
  const pause = /** @type {any} */ (out.pause);
  assert.equal(pause.baseLen, 3);
  assert.equal(text(pause.convo[2]), "this turn's message");
  assert.ok(pause.workFrom >= 3);
});

test("the page's words for it", () => {
  assert.match(roundCompactingWords({ earlier: true, together: true }), /earlier turns and older rounds/);
  const combined = roundCompactionWords({ earlier: true, together: true, fromTurn: 1, toTurn: 3, method: "summary" });
  assert.match(combined, /older rounds/);
  assert.doesNotMatch(combined, /kept whole/);
  assert.match(roundCompactionWords({ result: "cleared", cleared: 2 }), /2 older tool results/);
  assert.match(roundCompactionWords({ result: "held", reason: "the newest work" }), /the newest work/);
  assert.match(roundCompactionWords({ result: "empty", error: "max_tokens" }), /max_tokens/);
  assert.equal(roundCompactingWords({ earlier: true }), "⌁ Making room in the whole chat: the earlier turns give way first, this turn's own steps stay whole…");
  assert.equal(
    roundCompactionWords({ earlier: true, fromTurn: 1, toTurn: 3, method: "summary", tokensBefore: 180_000, tokensAfter: 40_000 }),
    "⌁ Room made in the whole chat: turns 1–3 summarized, this turn's own steps kept whole · 180k → 40k",
  );
  assert.match(roundCompactionWords({ earlier: true, fromTurn: 2, toTurn: 2, method: "fold" }), /^⌁ Room made in the whole chat: turn 2 folded, /);
  assert.equal(
    roundCompactionWords({ earlier: true, result: "none", error: "no model to summarize with" }),
    "⌁ The earlier turns could not give way (no model to summarize with)",
  );
  // A sub-agent's thread: what gave way is its earlier exchanges, to its own summary.
  // (fails before: yes — its thread said "Room made in the whole chat: turns 1–2 summarized")
  assert.equal(roundCompactingWords({ earlier: true, exchanges: true }), "⌁ Making room in its conversation: its earlier exchanges give way first, summarized by itself; this exchange's own steps stay whole…");
  assert.equal(
    roundCompactionWords({ earlier: true, exchanges: true, fromTurn: 1, toTurn: 2, method: "summary", tokensBefore: 175_000, tokensAfter: 21_000 }),
    "⌁ Room made in its conversation: its 2 earlier exchanges summarized by itself, this exchange's own steps kept whole · 175k → 21k",
  );
  assert.match(roundCompactionWords({ earlier: true, exchanges: true, fromTurn: 1, toTurn: 1, method: "summary" }), /^⌁ Room made in its conversation: its earlier exchange summarized by itself, /);
  assert.equal(
    roundCompactionWords({ earlier: true, exchanges: true, result: "none", error: "m-1 wrote no summary of them" }),
    "⌁ Its earlier exchanges could not give way (m-1 wrote no summary of them)",
  );
});

// @ts-check
// The owner's GLM chat of 11-26 (eb-compact): a native-loop turn ran past its 400,000-token line to ≈508,000 and the
// next message brought the compaction card. Read from its records by numbers alone, the turns that ran past their line
// went on after a pause: the paused half's work stood ahead of the resumed turn's own, where neither the line's fold
// (this turn's rounds only) nor the earlier turns giving way (refused on a resume) could reach it; and a fold that
// landed under the line held the next one back until the conversation had grown by half the line again. The loop is
// driven directly here, with a scripted model call and no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { requestHistory } from "../src/app/agent/request-history.js";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { heldOf, sameCalls } from "../src/app/agent/turn.js";
import { compose } from "../src/app/sessions/compose.js";
import { resolveSettings } from "../src/services/session-settings.js";
import { estimateTokens } from "../src/core/tokens.js";
import { roundCompactingWords, roundCompactionWords } from "../src/ui/harness/lib/labels.js";

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const reply = (/** @type {any[]} */ content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 0, output_tokens: 5 } }, id: null });
const sink = () => ({ blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } });
const text = (/** @type {any} */ m) => (typeof m?.content === "string" ? m.content : (m?.content || []).map((/** @type {any} */ b) => b?.text ?? (typeof b?.content === "string" ? b.content : "")).join("\n"));

/** Words of about `n` tokens, marked so a request shows whether they went. @param {string} mark @param {number} n */
const wordsOf = (mark, n) => {
  const unit = "lorem ipsum dolor sit amet consectetur ";
  return `${mark} ${unit.repeat(Math.ceil(n / estimateTokens(unit)))}`;
};

const history = () => [
  { role: "user", content: [{ type: "text", text: "turn 1" }] },
  { role: "assistant", content: [{ type: "text", text: wordsOf("EARLIER-ONE", 4_000) }] },
  { role: "user", content: [{ type: "text", text: "turn 2" }] },
  { role: "assistant", content: [{ type: "text", text: wordsOf("EARLIER-TWO", 4_000) }] },
  { role: "user", content: [{ type: "text", text: "the paused turn's message" }] },
];
/** A loop's arguments, the scripted call and what it was sent kept. @param {Record<string, any>} o */
const argsOf = (o) => ({
  model: "m", system: "s", tools: toolSetFor({ delegateRead: false }), modeNow: () => "edit", root: tmpdir(), readerModel: "", maxTokens: 100,
  costOf: () => 0, delegateRead: null, mailbox: { read: () => [] }, permissions: null, tree: null, previewChars: 0, sink: sink(), signal: null, resume: null,
  ...o,
});

/**
 * The paused half: four reads whose results weigh `each` tokens, then an ask — its reply thinking first where `thinks`
 * (GLM's replies do). Run with no line in reach.
 * @param {number} each @param {boolean} [thinks]
 */
async function pausedHalf(each, thinks = false) {
  let n = 0;
  const thought = thinks ? [{ type: "thinking", thinking: "which of the two", signature: "sig-1" }] : [];
  const out = await runAgentTurn(/** @type {any} */ (argsOf({
    messages: history(),
    call: async () => (++n <= 4 ? reply([toolUse(`p${n}`, "read", { path: `p${n}.txt` })]) : reply([...thought, { type: "text", text: "Which one?" }, toolUse("q1", "ask", { question: "Which one?", options: ["a", "b"] })])),
    runHand: async () => wordsOf("PAUSED-HALF-WORK", each),
    onEvent: () => {},
    compact: { usable: 10_000_000, window: 20_000_000, target: 5_000_000, source: "operator", fixed: 0, factor: null, summarize: async () => ({ text: "S", by: "m" }) },
  })));
  assert.equal(out.status, "paused", JSON.stringify(out.error || out.notes));
  return /** @type {any} */ (out.pause);
}

// (fails before: yes — a resumed turn never gave way (`a.resume` refused it), and its fold reached only its own rounds:
// the paused half's work went on in every request, past the line)
test("a turn that answers a pause at its line: the earlier turns and the paused half give way together, and the turn goes on from the reply that asked", async () => {
  const paused = await pausedHalf(3_000);
  const asking = paused.convo[paused.workFrom];
  assert.ok(asking.content.some((/** @type {any} */ b) => b.type === "tool_use" && b.name === "ask"), "the reply that asked opens the resumed turn's work");
  /** The session's start once they gave way: its summary, its acknowledgment and the answer as the turn's message. */
  const AHEAD = [
    { role: "user", content: [{ type: "text", text: "[Filament compacted turns 1–3 into the summary below.]\nSUMMARY-OF-THE-EARLIER-TURNS-AND-THE-PAUSED-HALF" }] },
    { role: "assistant", content: [{ type: "text", text: "Understood." }] },
    { role: "user", content: [{ type: "text", text: "a" }] },
  ];
  /** @type {any[]} */
  const asked = [];
  /** @type {any[]} */
  const bodies = [];
  /** @type {any[]} */
  const events = [];
  let n = 0;
  let summaries = 0;
  const out = await runAgentTurn(/** @type {any} */ (argsOf({
    messages: history(),
    resume: { paused, answer: "a", allow: false, modeSwitch: false },
    call: async (/** @type {any} */ c) => {
      bodies.push(structuredClone(c.body));
      return ++n <= 1 ? reply([toolUse("r1", "read", { path: "f1.txt" })]) : reply([{ type: "text", text: "Done." }]);
    },
    runHand: async () => "the file's few words",
    onEvent: (/** @type {any} */ e) => events.push(e),
    compact: {
      usable: 12_000, window: 200_000, target: 6_000, source: "operator", fixed: 0, factor: null,
      summarize: async () => { summaries++; return { text: "SUMMARY-OF-THIS-TURN'S-STEPS", by: "m" }; },
      earlier: async (/** @type {any} */ o) => { asked.push(o); return { history: AHEAD.slice(0, 2), ahead: AHEAD, fromTurn: 1, toTurn: 3, method: "summary", note: "compaction: turns 1–3 summarized at the compaction line" }; },
    },
  })));
  assert.equal(out.status, "done", JSON.stringify(out.error || out.notes));
  assert.equal(asked.length, 1, "once a turn");
  assert.equal(asked[0].door, "line");
  assert.equal(summaries, 0, "nothing of the turn's own steps folded: the bigger part gave way");
  const first = bodies[0].messages;
  assert.deepEqual(first.slice(0, 3).map(text), AHEAD.map(text), "the request starts from the session's start");
  assert.ok(first[3].content.some((/** @type {any} */ b) => b.type === "tool_use" && b.id === "q1"), "then the reply that asked");
  assert.ok(first[4].content.some((/** @type {any} */ b) => b.type === "tool_result" && b.tool_use_id === "q1"), "and its answer as its call's result");
  for (const body of bodies) {
    assert.ok(!JSON.stringify(body).includes("PAUSED-HALF-WORK"), "the paused half's work is gone from every request");
    assert.ok(!JSON.stringify(body).includes("EARLIER-ONE"), "so are the earlier turns");
  }
  // What the archive takes as the turn's work opens with the reply that asked: the composer joins it as it ran.
  assert.equal(out.work[0], asking, "the work opens with the reply that asked, as it was");
  assert.ok(events.some((e) => e.type === "compaction" && e.earlier && e.toTurn === 3));
  assert.match(out.notes.join("\n"), /in the middle of this turn, whose own steps stay whole/);
});

// The reply that asked thought first: its thinking was bound to what gave way and goes, and the reply is a new object —
// the turn is still the one that resumes it, by its calls, so the composer joins the two as the loop sent them.
// (fails before: yes — `resumes` was kept by the reply's identity, which the unbinding replaced: the next message sent
// the asking turn's note and the answer between the two halves, a second rewrite of the cache)
test("the reply that asked thought first: its thinking goes with what gave way, and the turn still resumes it, by its calls", async () => {
  const paused = await pausedHalf(3_000, true);
  const asking = paused.convo[paused.workFrom];
  const AHEAD = [
    { role: "user", content: [{ type: "text", text: "SUMMARY" }] },
    { role: "assistant", content: [{ type: "text", text: "Understood." }] },
    { role: "user", content: [{ type: "text", text: "a" }] },
  ];
  /** @type {any[]} */
  const bodies = [];
  let n = 0;
  const out = await runAgentTurn(/** @type {any} */ (argsOf({
    messages: history(),
    resume: { paused, answer: "a", allow: false, modeSwitch: false },
    call: async (/** @type {any} */ c) => { bodies.push(structuredClone(c.body)); return ++n <= 1 ? reply([toolUse("r1", "read", { path: "f1.txt" })]) : reply([{ type: "text", text: "Done." }]); },
    runHand: async () => "few words",
    onEvent: () => {},
    compact: {
      usable: 12_000, window: 200_000, target: 6_000, source: "operator", fixed: 0, factor: null, summarize: async () => ({ text: "S", by: "m" }),
      earlier: async () => ({ history: AHEAD.slice(0, 2), ahead: AHEAD, fromTurn: 1, toTurn: 3, method: "summary", note: "compaction: turns 1–3 summarized" }),
    },
  })));
  assert.equal(out.status, "done", JSON.stringify(out.error || out.notes));
  assert.notEqual(out.work[0], asking, "a new object: its thinking left out");
  assert.ok(!out.work[0].content.some((/** @type {any} */ b) => b.type === "thinking"), "the thinking bound to what gave way is not sent behind the new start");
  assert.ok(!JSON.stringify(bodies[0]).includes("sig-1"));
  assert.equal(sameCalls(out.work[0], asking), true, "the same reply, by its calls");
  assert.equal(sameCalls(asking, { role: "assistant", content: [toolUse("q2", "ask", {})] }), false);
  assert.equal(sameCalls({ role: "assistant", content: [{ type: "text", text: "a" }] }, { role: "assistant", content: [{ type: "text", text: "a" }] }), false, "a reply that calls nothing is matched by nothing");
});

// The composition of a message that answers the loop's pause renders the asking turn as the next message's will once
// both turns are kept: shaped, without Filament's note — what a resumed turn goes on from.
// (fails before: yes — the asking turn went shaped with its note, which the next composition leaves out)
test("a message that answers the loop's pause: the asking turn shaped goes without Filament's note, as it will beside its answer", async () => {
  const NOTE = "Waiting for your answer: which one?";
  const asking = {
    turnId: 102, n: 2,
    user: { role: "user", content: [{ type: "text", text: "turn 2: pick one" }] },
    work: [
      { role: "assistant", content: [{ type: "text", text: "Reading." }, toolUse("t2", "read", { path: "f2.txt" })] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: "contents" }] },
    ],
    final: { role: "assistant", content: [{ type: "text", text: NOTE }] },
    meta: { notice: { kind: "question", text: NOTE } },
  };
  const first = { turnId: 101, n: 1, user: { role: "user", content: [{ type: "text", text: "turn 1" }] }, work: [], final: { role: "assistant", content: [{ type: "text", text: "ok" }] }, meta: {} };
  const settings = resolveSettings({ session: {} }).effective;
  const args = { turns: [first, asking], settings, form: "fold", newUser: { role: "user", content: [{ type: "text", text: "a" }] }, model: "m" };
  const plain = await compose(args);
  const answered = await compose({ ...args, answers: true });
  assert.ok(JSON.stringify(plain.body.messages).includes(NOTE), "a message that answers nothing: the turn says its note");
  assert.ok(!JSON.stringify(answered.body.messages).includes(NOTE), "one that answers it: left out, as beside its answer");
  // Raw, the asking turn is the same bytes either way: the join is the caller's (`aheadOf`).
  const raw = await compose({ ...args, form: "plain" });
  const rawAnswered = await compose({ ...args, form: "plain", answers: true });
  assert.deepEqual(rawAnswered.body.messages, raw.body.messages);
});

// A hand that gives no start for a resumed turn makes nothing: the conversation stays as it was, and says why.
test("a hand that gives no start for a turn that answers a pause: nothing gave way, and the record says why", async () => {
  const paused = await pausedHalf(3_000);
  /** @type {any[]} */
  const bodies = [];
  let n = 0;
  const out = await runAgentTurn(/** @type {any} */ (argsOf({
    messages: history(),
    resume: { paused, answer: "a", allow: false, modeSwitch: false },
    call: async (/** @type {any} */ c) => { bodies.push(structuredClone(c.body)); return ++n <= 1 ? reply([toolUse("r1", "read", { path: "f1.txt" })]) : reply([{ type: "text", text: "Done." }]); },
    runHand: async () => "few words",
    onEvent: () => {},
    compact: {
      usable: 12_000, window: 200_000, target: 6_000, source: "operator", fixed: 0, factor: null, summarize: async () => ({ text: "S", by: "m" }),
      earlier: async () => ({ history: [{ role: "user", content: "S" }, { role: "assistant", content: "ok" }], fromTurn: 1, toTurn: 3, method: "summary", note: "compaction: x" }),
    },
  })));
  assert.equal(out.status, "done");
  assert.ok(JSON.stringify(bodies[0]).includes("PAUSED-HALF-WORK"), "the conversation as it was");
  assert.match(out.notes.join("\n"), /could not give way \(the hand gave no start for a turn that answers a pause\)/);
});

// (fails before: yes — the earlier turns giving way set where the next fold measured growth from: the turn's first fold
// waited until the conversation had grown by half the line past where they landed, and the turn ran past its line)
test("after the earlier turns gave way, the turn's first fold comes at the line: no growth from where they landed holds it back", async () => {
  const usable = 20_000;
  /** The start the earlier turns gave way to: a long summary, landing past the line less the room a fold is for. */
  const START = [
    { role: "user", content: [{ type: "text", text: wordsOf("SUMMARY", 12_500) }] },
    { role: "assistant", content: [{ type: "text", text: "Understood." }] },
  ];
  const big = [
    { role: "user", content: [{ type: "text", text: "turn 1" }] },
    { role: "assistant", content: [{ type: "text", text: wordsOf("OLD-ONE", 9_000) }] },
    { role: "user", content: [{ type: "text", text: "turn 2" }] },
    { role: "assistant", content: [{ type: "text", text: wordsOf("OLD-TWO", 9_000) }] },
    { role: "user", content: [{ type: "text", text: "this turn's message" }] },
  ];
  /** @type {any[]} */
  const events = [];
  let n = 0;
  let summaries = 0;
  const out = await runAgentTurn(/** @type {any} */ (argsOf({
    messages: big,
    call: async () => (++n <= 5 ? reply([toolUse(`r${n}`, "read", { path: `f${n}.txt` })]) : reply([{ type: "text", text: "Done." }])),
    runHand: async () => wordsOf("RESULT", 2_000),
    onEvent: (/** @type {any} */ e) => events.push(e),
    compact: {
      usable, window: 200_000, target: usable / 2, source: "operator", fixed: 0, factor: null,
      summarize: async () => { summaries++; return { text: "SUMMARY-OF-THIS-TURN'S-STEPS", by: "m" }; },
      earlier: async () => ({ history: START, fromTurn: 1, toTurn: 2, method: "summary", note: "compaction: turns 1–2 summarized at the compaction line" }),
    },
  })));
  assert.equal(out.status, "done", JSON.stringify(out.error || out.notes));
  const starts = events.filter((e) => e.type === "round-start").map((e) => Number(e.context) || 0);
  assert.ok(starts.length >= 4, JSON.stringify(starts));
  const folds = events.filter((e) => e.type === "compaction" && e.toRound);
  assert.equal(summaries, 2, "one alongside the earlier turns, one when the line is reached again");
  assert.deepEqual(folds.map(e => [e.round, e.fromRound, e.toRound]), [[2, 1, 1], [5, 2, 4]]);
  assert.ok(folds.every(e => e.tokensBefore >= usable && e.tokensAfter < usable));
  assert.ok(starts.every(t => t < usable), `every request under the line: ${starts.join(", ")}`);
});

test("a worker counts signed answers from both the summarized and retained rounds", async () => {
  const promptHistory = requestHistory({ parent: {}, worker: { expected: false, keep() {} } });
  const rows = [];
  let n = 0;
  const out = await runAgentTurn(/** @type {any} */ (argsOf({
    promptHistory, messages: [{ role: "user", content: [{ type: "text", text: "read" }] }],
    call: async ({ body }) => {
      const id = "request" + ++n;
      promptHistory.sending(body, 0)({ id, upstream: "local", upstreamModel: "m" }, body, "anthropic", JSON.stringify(body));
      for (const row of promptHistory.accepted(id)) if (row.event === "rounds") rows.push([n, row.removed]);
      return n <= 5 ? reply([{ type: "thinking", thinking: "checking", signature: "sig-" + n },
        toolUse("read" + n, "read", { path: "f" + n + ".txt" })]) : reply([{ type: "text", text: "Done." }]);
    },
    runHand: async () => wordsOf("RESULT", 2_000),
    compact: {
      usable: 9_000, window: 200_000, target: 4_500, source: "operator", fixed: 0, factor: null,
      summarize: async () => ({ text: "Earlier rounds summarized", by: "m" }),
    },
  })));
  assert.equal(out.status, "done");
  assert.equal(rows.length, 1);
  assert.ok(rows[0][0] > 2);
  assert.equal(rows[0][1], rows[0][0] - 1);
});

// The run says a summary moves while it is written, and says its end when it came back empty.
// (fails before: yes — the fork's stream went to a no-op, and an empty summary at the line left its row saying it
// summarized still)
test("a fold's summary says what it has written as it streams, and its end where it came back empty", async () => {
  /** @type {any[]} */
  const events = [];
  let n = 0;
  const out = await runAgentTurn(/** @type {any} */ (argsOf({
    messages: [{ role: "user", content: [{ type: "text", text: "go" }] }],
    call: async () => (++n <= 6 ? reply([toolUse(`r${n}`, "read", { path: `f${n}.txt` })]) : reply([{ type: "text", text: "Done." }])),
    runHand: async () => wordsOf("RESULT", 2_000),
    onEvent: (/** @type {any} */ e) => events.push(e),
    compact: {
      usable: 9_000, window: 200_000, target: 4_500, source: "operator", fixed: 0, factor: null,
      summarize: async (/** @type {any} */ _t, /** @type {any} */ o) => { o.onWrote?.(400); o.onWrote?.(800); return { text: "", by: "", error: "writer stopped (max_tokens)" }; },
    },
  })));
  assert.equal(out.status, "done");
  const said = events.filter((e) => e.type === "compacting" || e.type === "compaction").map((e) => `${e.type}${e.chars ? `:${e.chars}` : ""}${e.result ? `:${e.result}` : ""}`);
  assert.deepEqual(said.slice(0, 3), ["compacting", "compacting:400", "compaction:empty"], "its start, what it wrote (the next said seconds later), its end");
  assert.equal(events.find(e => e.result === "empty").error, "writer stopped (max_tokens)");
  assert.match(out.notes.join("\n"), /writer stopped \(max_tokens\)/);
  assert.ok(events.some(e => e.result === "cleared" && e.cleared > 0));
  assert.ok(events.filter(e => e.type === "round-start").every(e => e.context < 9000));
  assert.match(roundCompactingWords({ chars: 4_000 }), /^⌁ Compacting: the older rounds are being summarized into one… ≈[\d,]+ tokens written so far$/);
  assert.equal(roundCompactingWords({}), "⌁ Compacting: the older rounds are being summarized into one…");
  assert.equal(roundCompactionWords({ result: "empty" }), "⌁ Compacting at the line — the summarizer came back empty, so nothing was summarized and the turn went on as it was");
});

// Compact now in the middle of a turn: it compacts, and the turn goes on.
test("Compact now while the turn runs: its older rounds fold, the row ends, and the turn goes on to its end", async () => {
  /** @type {any[]} */
  let box = [];
  const mailbox = { read: (/** @type {any} */ f) => { const got = box.filter(f || (() => true)); box = box.filter((m) => !got.includes(m)); return got; } };
  /** @type {any[]} */
  const events = [];
  /** @type {any[]} */
  const bodies = [];
  let n = 0;
  const out = await runAgentTurn(/** @type {any} */ (argsOf({
    messages: [{ role: "user", content: [{ type: "text", text: "go" }] }],
    mailbox,
    call: async (/** @type {any} */ c) => {
      bodies.push(structuredClone(c.body));
      n++;
      if (n === 5) box.push({ id: "s1", kind: "compact", text: "", at: Date.now() });
      return n <= 8 ? reply([toolUse(`r${n}`, "read", { path: `f${n}.txt` })]) : reply([{ type: "text", text: "Done." }]);
    },
    runHand: async () => wordsOf("RESULT", 500),
    onEvent: (/** @type {any} */ e) => events.push(e),
    compact: { usable: 1_000_000, window: 2_000_000, target: 500_000, source: "operator", fixed: 0, factor: null, summarize: async () => ({ text: "SUMMARY-ON-REQUEST", by: "m" }) },
  })));
  assert.equal(out.status, "done", JSON.stringify(out.error || out.notes));
  const manual = events.find((e) => e.type === "compaction" && e.manual);
  assert.ok(manual && manual.toRound > 0 && !manual.result, JSON.stringify(manual));
  const after = events.filter((e) => e.type === "round-start" && events.indexOf(e) > events.indexOf(manual));
  assert.ok(after.length >= 2, "rounds went on after it");
  assert.ok(JSON.stringify(bodies.at(-1)).includes("SUMMARY-ON-REQUEST"), "and carried its summary");
});

// The window a turn reports at its end is its newest request's own prompt.
// (fails before: yes — it was the newest call's record's tokens, which add up every round of memory's tools answered
// inside the call: 1,578,775 for a request of ≈338,000 in the owner's chat)
test("a call's own prompt is its reply's usage: what it sent, read and wrote of the cache", () => {
  assert.equal(heldOf({ input_tokens: 1_200, cache_read_input_tokens: 330_000, cache_creation_input_tokens: 6_800, output_tokens: 900 }), 338_000);
  assert.equal(heldOf({ input_tokens: 5 }), 5);
  assert.equal(heldOf(null), null);
  assert.equal(heldOf({ output_tokens: 9 }), null, "a reply that says no prompt says none");
});

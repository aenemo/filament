// @ts-check
// Filament's copy of a chat starts at every compaction a coding agent makes of its own context, a summary handed over
// or none (the lead's X12 A of 12-16): where the agent hands none, the copy's head is a pointer — the line that says the
// turns before the cut are not in the copy — and no model is called. The archive keeps every turn whole. Marks of such a
// compaction written before the copy followed them are adopted once, where the records show the session goes on.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FIXTURES, FAKE_ACP_AGENT, startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { ownCompactionKey, ownRangeWords, pointedLine, pointerLeadOf, pointerLine, sealedWords } from "../src/core/pointer.js";
import { resumeWords } from "../src/app/sessions/cache-clock.js";
import { switchWords } from "../src/app/sessions/switch-question.js";
import { askFacts, askOf } from "../src/ui/harness/conversation/interaction.js";
import { MISSING_SUMMARY, POINTER_ACK, ROUNDS_LINE, SUMMARY_ACK, activeCompactions, afterOwnCompaction, compactionBases, compactionHead, compactionsInForce, earlierOf, isPointer, leadOf, ownCompactionMark, ownWriter, sessionsWentOn, summaryStart } from "../src/app/sessions/compaction.js";
import { adoptOwnMark, readThread } from "../src/app/sessions/agent-copy.js";
import { sessionSince } from "../src/app/sessions/agent-line.js";
import { summaryEstimate } from "../src/app/sessions/compactor.js";
import { compactionWords } from "../src/ui/harness/lib/labels.js";
import { Archive } from "../src/services/memory/archive.js";
import { createUpdateReader } from "../src/adapters/agents/acp/updates.js";
import { createAgentRun } from "../src/app/agent-run.js";
import { conversationKey } from "../src/core/conversation.js";
import { textOfMessage } from "../src/core/messages.js";
import { EARLIER_WORDS, marksSure } from "../src/adapters/agents/compactions.js";
import { blockPlan, reattachBlock, withRecall } from "../src/app/sessions/reattach.js";
import { rollout, tagged } from "./helpers/codex-rollout.js";
import { besidePrompt, filamentMessage } from "../src/adapters/agents/context.js";
import { REFUSED_USER } from "../src/app/sessions/shapes.js";
import { NODE } from "./helpers/runtime.js";
import { estimateTokens } from "../src/core/tokens.js";

/** A pointer row: Codex compacted during turn 8 after call c3, turns 1–7 before it. */
const POINTER = { id: 5, method: "own", kind: "plain", from_turn: 1, to_turn: 7, created_at: 800, text: pointerLine({ by: "Codex", from: 1, to: 7, during: 8, cutKnown: true }), detail: { during: 8, cutAfter: "c3", by: "Codex", how: "agent-own", pointer: true } };

// (fails before: yes — the lead's X12 D4: nothing said which turns the active window holds after an agent's own
// compaction, nor that the turns before it are in the archive)
test("the range where the copy starts at an agent's own compaction: chats context's, and the switch's, cold and Compact cards' words", () => {
  const unknown = { ...POINTER, detail: { ...POINTER.detail, during: null, cutAfter: null } };
  assert.equal(ownRangeWords(unknown, 12), "turns 8–12, since Codex compacted its own context; turns 1–7 are in the archive");
  assert.equal(ownRangeWords(POINTER, 12), "turns 8–12, since Codex compacted its own context during turn 8; turns 1–7 are in the archive");
  const summary = { ...unknown, detail: { by: "Claude Code", how: "agent-own" } };
  assert.equal(ownRangeWords(summary, 8), "turn 8, since Claude Code compacted its own context; turns 1–7 are in its summary and in the archive");
  assert.equal(ownRangeWords(summary, 7), "no turn yet since Claude Code compacted its own context; turns 1–7 are in its summary and in the archive");
  assert.equal(ownRangeWords({ ...POINTER, to_turn: 0, detail: { ...POINTER.detail, during: 1 } }, 3), "turns 1–3, since Codex compacted its own context during turn 1");
  assert.equal(ownRangeWords({ ...unknown, to_turn: 1 }, 4), "turns 2–4, since Codex compacted its own context; turn 1 is in the archive");
  assert.equal(ownRangeWords({ method: "summary", to_turn: 7, detail: {} }, 12), null, "Filament's own summary: the copy says its own range");
  assert.equal(ownRangeWords(null, 12), null);
  const range = /** @type {string} */ (ownRangeWords(unknown, 12));
  const reads = /** @type {const} */ ({ kind: "agent", name: "Codex", from: "session" });
  assert.match(resumeWords({ why: "cold", range, idleMs: 3_600_000, held: 90_000, estimated: false, window: 200_000, usable: 170_000, reads, cache: null }), /Filament's copy holds turns 8–12, since Codex compacted its own context; turns 1–7 are in the archive\. Send it as it is, or make room first\?$/);
  const q = /** @type {any} */ ({ from: { upstream: "cx", name: "Codex", model: null }, to: { upstream: "agent-loop", name: "m-1", model: "m-1" }, account: false, sameModel: false, resumes: false, loop: true, fromAgent: true, compacted: true, pointer: true, range, suggested: "send", session: "fold", window: 200_000, usable: 170_000, own: null, held: 9000 });
  assert.match(switchWords(q), /it reads the conversation from Filament's copy: every turn since its agent compacted its own context, which handed no summary over, Codex's tool calls in its own tools\. Codex's thinking stays behind\. Filament's copy holds turns 8–12, since Codex compacted its own context; turns 1–7 are in the archive\. /);
  const into = { ...q, loop: false, fromAgent: false, to: { upstream: "cc", name: "Claude Code", model: null }, pointer: false, range: ownRangeWords(summary, 8) };
  assert.match(switchWords(into), /from its own copy: the summary of the newest compaction, then every turn since, in the form you choose below\. Filament's copy holds turn 8, since Claude Code compacted its own context; turns 1–7 are in its summary and in the archive\. The agent's thinking/);
  assert.match(switchWords({ ...into, resumes: true }), /the turns it missed from its own copy, in the form you choose below\. Filament's copy holds turn 8, since Claude Code compacted its own context; turns 1–7 are in its summary and in the archive\.( |$)/);
  assert.ok(askFacts(/** @type {any} */ (askOf({ switchQuestion: q }, null))).includes(`The copy holds ${range}`));
  assert.ok(askFacts(/** @type {any} */ (askOf({ resumeQuestion: { why: "cold", range, reads, cache: null, held: 9000 } }, null))).includes(`The copy holds ${range}`));
});

describe("the pointer's words and what reads it", () => {
  // (fails before: yes — the line did not exist: an agent's compaction that handed no summary over moved nothing)
  test("the line: which turns are not in the copy, and whose; the mark in the turn; no summary is read into it", () => {
    assert.equal(POINTER.text, "[Codex compacted its own context during turn 8 and handed Filament no summary: turns 1–7 and the work of turn 8 up to then are not in this copy. Carry on from where the conversation stands.]");
    assert.equal(pointerLine({ by: "Codex", from: 1, to: 0, during: 1, cutKnown: true }), "[Codex compacted its own context during turn 1 and handed Filament no summary: the work of turn 1 up to then is not in this copy. Carry on from where the conversation stands.]");
    assert.equal(pointerLine({ by: null, from: 3, to: 3 }), "[The agent compacted its own context and handed Filament no summary: turn 3 is not in this copy. Carry on from where the conversation stands.]");
    // (fails before: yes — X12 A's L11: where the cut is not known the copy keeps its turn whole, and the line said that
    // turn's work was gone; in turn 1 it said "turns 1–0")
    const unknown = { ...POINTER, detail: { ...POINTER.detail, cutAfter: null } };
    assert.equal(leadOf(unknown), "[Codex compacted its own context during turn 8 and handed Filament no summary: turns 1–7 are not in this copy. Carry on from where the conversation stands.]");
    assert.equal(pointerLine({ by: "Codex", from: 1, to: 0, during: 1 }), "[Codex compacted its own context during turn 1 and handed Filament no summary: nothing of the conversation is missing from this copy. Carry on from where the conversation stands.]", "turn 1, its cut not known: the turn whole");
    for (const line of [POINTER.text, leadOf(unknown), pointerLine({ by: null, from: 3, to: 3 }), pointerLine({ by: "Codex", from: 1, to: 0, during: 1 })]) assert.ok(pointerLeadOf(line), line);
    assert.deepEqual(pointerLeadOf(POINTER.text), { by: "Codex", during: 8 });
    assert.equal(pointerLeadOf(ownCompactionMark("Codex", true)), null, "the mark in a turn leads nothing");
    assert.equal(pointedLine({ by: "Codex", from: 1, to: 7 }), "[Of the turns before it, turns 1–7 are not in this copy: Codex compacted them in its own session and handed Filament no summary.]");
    assert.ok(isPointer(POINTER));
    assert.equal(ownWriter(POINTER), null, "no summary of the agent's: none is said to be one");
    assert.equal(sessionsWentOn(POINTER), true, "the session that compacted goes on");
    assert.equal(leadOf(POINTER), POINTER.text);
    assert.equal(earlierOf(POINTER), POINTER.text, "a writer reading from it is told the same");
    assert.equal(ownCompactionMark("Codex", true), "[Codex compacted its own context at this point of the turn and handed Filament no summary: the work before it is not in this copy.]");
    assert.equal(summaryEstimate(10_000, [POINTER, { text: MISSING_SUMMARY }]), summaryEstimate(10_000, []), "neither is a summary whose length says how long one comes back");
    assert.equal(compactionWords({ fromTurn: 1, toTurn: 7, method: "own", chars: 0, detail: POINTER.detail }), "Codex compacted its own context during turn 8 and handed no summary over: Filament's copy starts from that point, the turns before it in the archive");
    assert.equal(compactionWords({ fromTurn: 1, toTurn: 7, method: "own", chars: 0, detail: { ...POINTER.detail, cutAfter: null } }), "Codex compacted its own context during turn 8 and handed no summary over: Filament's copy starts with turn 8 whole, the turns before it in the archive");
    assert.equal(compactionWords({ fromTurn: 1, toTurn: 5, method: "own", chars: 0, detail: { by: "Codex", pointer: true } }), "turns 1–5 compacted by Codex, in its own session, with no summary handed over: Filament's copy starts after them, the turns in the archive");
  });

  // (fails before: yes — the copy kept the turn whole and every turn before it)
  test("the turn it fell in: from the cut on, the mark in the work's place; where the cut is not known, the turn whole", () => {
    const t = { n: 8, work: [
      { role: "assistant", content: [{ type: "tool_use", id: "c3", name: "bash", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "c3", content: "ok" }] },
      { role: "assistant", content: [{ type: "text", text: "Going on." }] },
    ] };
    const cut = afterOwnCompaction(t, POINTER);
    assert.deepEqual(cut.work.map((m) => m.content.map((/** @type {any} */ b) => b.text || b.type).join("|")), [ROUNDS_LINE, ownCompactionMark("Codex", true), "Going on."]);
    const unknown = { ...POINTER, detail: { ...POINTER.detail, cutAfter: null } };
    assert.equal(afterOwnCompaction(t, unknown), t, "nothing cut on a guess");
  });

  // (fails before: yes — the lead's X12 A11: a summary written over the copy's head stood for the head's turns too)
  test("A11: a summary of Filament's written over a pointer stands for the turns from its cut on, and keeps the pointer's turns to say", () => {
    assert.deepEqual(summaryStart(POINTER, 1), { fromTurn: 8, pointed: { by: "Codex", from: 1, to: 7, during: 8 } });
    const between = { ...POINTER, to_turn: 5, detail: { by: "Codex", how: "agent-own", pointer: true } };
    assert.deepEqual(summaryStart(between, 1), { fromTurn: 6, pointed: { by: "Codex", from: 1, to: 5 } });
    const over = { method: "summary", from_turn: 8, to_turn: 11, text: "S", detail: { pointed: { by: "Codex", from: 1, to: 7 } } };
    assert.deepEqual(summaryStart(over, 1), { fromTurn: 8, pointed: { by: "Codex", from: 1, to: 7 } }, "and the next over it keeps it");
    assert.equal(leadOf(over), `[Filament compacted turns 8–11 into the summary below. Carry on from it where the conversation stands, without recapping it.]\n${pointedLine({ by: "Codex", from: 1, to: 7 })}\nS`);
    assert.deepEqual(summaryStart(null, 3), { fromTurn: 3, pointed: null });
    // (fails before: yes — X12 A's M10: a pointer of turn 1 stood for "turns 1–0", and the cut a pointer knew was dropped:
    // the summary over it said nothing of the work of the turn up to the cut)
    const first = { ...POINTER, to_turn: 0, detail: { ...POINTER.detail, during: 1 } };
    assert.deepEqual(summaryStart(first, 1), { fromTurn: 1, pointed: { by: "Codex", from: 1, to: 0, during: 1 } });
    assert.deepEqual(summaryStart({ ...first, detail: { ...first.detail, cutAfter: null } }, 1), { fromTurn: 1, pointed: null }, "its cut not known: the turn whole, nothing gone");
    assert.equal(pointedLine({ by: "Codex", from: 1, to: 7, during: 8 }), "[Before it, turns 1–7 and the work of turn 8 up to then are not in this copy: Codex compacted its own context during turn 8 and handed Filament no summary.]");
    assert.equal(pointedLine({ by: "Codex", from: 1, to: 0, during: 1 }), "[Before it, the work of turn 1 up to then is not in this copy: Codex compacted its own context during turn 1 and handed Filament no summary.]");
    const kept = { method: "summary", from_turn: 1, to_turn: 3, text: "S", detail: { pointed: { by: "Codex", from: 1, to: 0 } } };
    assert.deepEqual([summaryStart(kept, 1).pointed, leadOf(kept).includes("Of the turns")], [null, false], "a row kept before the fix, of a pointer that left nothing out, says nothing of it");
  });

  // (fails before: yes — the lead's reply to lt_bdb559f7: a move that carried the pointer never said its turns stay in the
  // agent's session, nor did a card whose handoff would write them)
  test("pmove: what a move that carries the pointer leaves sealed, in words: the card's, with and without the summary that holds it", () => {
    assert.equal(sealedWords({ by: "Codex", from: 1, to: 7 }), "turns 1–7 stay sealed in Codex's session and can only be recalled");
    assert.equal(sealedWords({ by: "Codex", from: 1, to: 7, during: 8 }), "turns 1–7 and the work of turn 8 up to then stay sealed in Codex's session and can only be recalled");
    assert.equal(sealedWords({ by: "Cursor", from: 1, to: 1 }), "turn 1 stays sealed in Cursor's session and can only be recalled");
    assert.equal(sealedWords({ by: null, from: 1, to: 0, during: 1 }), "the work of turn 1 up to then stays sealed in the agent's session and can only be recalled");
    assert.equal(sealedWords({ by: "Codex", from: 1, to: 0 }), null, "nothing left out");
    const sealed = sealedWords({ by: "Codex", from: 1, to: 7 });
    const q = /** @type {any} */ ({ from: { upstream: "cx", name: "Codex", model: null }, to: { upstream: "agent-loop", name: "m-1", model: "m-1" }, account: false, sameModel: false, resumes: false, loop: true, fromAgent: true, compacted: true, pointer: true, sealed, suggested: "handoff", session: "fold", window: 200_000, usable: 170_000, own: null, held: 900 });
    const holds = { way: "self", by: "Codex", cache: null, holds: true };
    assert.match(switchWords({ ...q, handoff: holds }), /\. Codex can write a summary of it first, the turns only its session holds among them, for m-1 to start from\. Without it, m-1 reads only the turns since: turns 1–7 stay sealed in Codex's session and can only be recalled\.$/);
    assert.match(switchWords({ ...q, handoff: null }), /\. m-1 reads only the turns since: turns 1–7 stay sealed in Codex's session and can only be recalled\. Nothing of the chat is cached on m-1 yet\.$/, "rule 5: the move carries the pointer, said once");
    const into = { ...q, loop: false, to: { upstream: "cc", name: "Claude Code", model: null } };
    assert.match(switchWords({ ...into, handoff: holds }), /for Claude Code to start from\. Without it, Claude Code reads only the turns since: turns 1–7 stay sealed in Codex's session and can only be recalled\.$/);
    assert.equal(switchWords({ ...q, sealed: undefined, handoff: null }).includes("sealed"), false);
  });

  // (fails before: yes — another agent's session was handed the copy as if it held what the pointer took)
  test("T8: the session that compacted goes on; another agent's, behind the cut, starts fresh from the copy", () => {
    const turns = [
      { n: 1, startedAt: 100, meta: { facts: { upstream: "cc" } } },
      { n: 2, startedAt: 200, meta: { facts: { upstream: "cx" } } },
      { n: 8, startedAt: 700, meta: { facts: { upstream: "cx" } } },
    ];
    const { base, rows } = compactionBases([POINTER], turns);
    assert.equal(base, 0);
    assert.deepEqual([...rows], [["", 5], ["cx", 0]], "cc moves to the pointer; cx, which compacted, stands where it stood");
  });

  // (fails before: yes — the lead's H1: the turn the agent compacted in failed having done nothing else, and the model's
  // turns leave such a turn out, or a restart cut it before any figure named its agent: the row moved the agent that wrote
  // it, whose session was let go with its own compaction)
  test("H1: the agent that wrote the row goes on, whether its turn is among the model's turns or not", () => {
    const own = { ...POINTER, detail: { ...POINTER.detail, upstream: "cx" } };
    const before = [
      { n: 1, startedAt: 100, meta: { facts: { upstream: "cc" } } },
      { n: 2, startedAt: 200, meta: { facts: { upstream: "cx" } } },
    ];
    assert.deepEqual([...compactionBases([own], before).rows], [["", 5], ["cx", 0]], "its turn left out as failed with no work");
    const cut = [...before, { n: 8, startedAt: 700, meta: { cutOff: true, cut: {} } }];
    assert.deepEqual([...compactionBases([own], cut).rows], [["", 5], ["cx", 0]], "its turn cut by a restart before any figure named its agent");
    assert.deepEqual([...compactionBases([own], [before[0]]).rows], [["", 5], ["cx", 0]], "an agent with no other turn of the chat");
  });

  // (fails before: no — a row's rewind is the row's own; pinned for the pointer: the lead's X12 A8)
  // (fails before: no — no block rode after a pointer; pinned: one that says no summary is still read as a block)
  test("the block after it says no summary, and is read as any block: its plan, and what recall brings back", () => {
    const block = reattachBlock({ files: [], plan: [{ text: "Fix the cut", status: "doing" }], root: "", rules: [], redact: null, window: 200000, pointer: true }).text;
    assert.equal(block, "[Filament brought these back after the compaction: the plan as it stood.]\n\n<plan>\n- [doing] Fix the cut\n</plan>");
    assert.deepEqual(blockPlan(block), [{ status: "doing", text: "Fix the cut" }]);
    assert.match(withRecall(block, { from: 1, to: 7 }), /^\[Filament brought these back after the compaction: the plan as it stood\. Any of turns 1–7 comes back word for word with filament_recall/);
  });

  test("T6: a rewind of the turn it fell in, or of one before, takes it away; of a turn after, leaves it", () => {
    assert.deepEqual(activeCompactions([POINTER], [{ n: 8, at: 900 }]), []);
    assert.deepEqual(activeCompactions([POINTER], [{ n: 6, at: 900 }]), []);
    assert.deepEqual(activeCompactions([POINTER], [{ n: 9, at: 900 }]), [POINTER]);
    assert.deepEqual(activeCompactions([POINTER], [{ n: 8, at: 700 }]), [POINTER], "one before it was written is not its");
  });
});

describe("I2: a head whose summary the archive no longer holds", () => {
  let dir = "";
  after(() => removeDirs(dir));
  // (fails before: yes — the head fell back to the older row with a summary, the turns between back in the copy)
  test("still marks where the copy starts, saying its summary is missing; no older head is taken", () => {
    dir = mkdtempSync(join(tmpdir(), "filament-i2-"));
    /** @type {any} */
    const a = new Archive({ file: join(dir, "archive.db") });
    try {
      const chain = a.chainForKey("h:i2", { cwd: dir, client: "harness", model: "m-1" }).id;
      a.addCompaction(chain, { fromTurn: 1, toTurn: 2, summaryText: "older", kind: "plain", window: "harness", method: "summary", detail: {} });
      const { id } = a.addCompaction(chain, { fromTurn: 1, toTurn: 5, summaryText: "newer, gone", kind: "plain", window: "harness", method: "summary", detail: {} });
      const hash = a.getCompactions(chain).find((/** @type {any} */ c) => c.id === id).summary_hash;
      a.db.prepare("DELETE FROM messages WHERE hash = ?").run(hash);
      const head = compactionHead(compactionsInForce(a, chain));
      assert.deepEqual([head?.id, head?.to_turn, head?.text], [id, 5, MISSING_SUMMARY]);
    } finally {
      a.close();
    }
  });
});

describe("A10: memory reads the turns a pointer stands for whole", () => {
  let dir = "";
  after(() => removeDirs(dir));
  // (fails before: no — no pointer was written; pinned: the archive's view would take its line for a summary and read
  // the chat from its cut on)
  test("the archive's view of the chat names no summary for them and keeps every turn", () => {
    dir = mkdtempSync(join(tmpdir(), "filament-a10-"));
    /** @type {any} */
    const a = new Archive({ file: join(dir, "archive.db") });
    try {
      const chain = a.chainForKey("h:a10", { cwd: dir, client: "harness", model: "m-1" }).id;
      for (const w of ["one", "two", "three"]) {
        const { turnId } = a.beginTurn(chain, { requestId: w, userMessage: { role: "user", content: [{ type: "text", text: w }] } });
        a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [{ type: "text", text: `Echo: ${w}` }] } });
      }
      a.addCompaction(chain, { fromTurn: 1, toTurn: 1, summaryText: pointerLine({ by: "Codex", from: 1, to: 1, during: 2 }), kind: "plain", window: "harness", method: "own", detail: { during: 2, cutAfter: null, by: "Codex", how: "agent-own", pointer: true } });
      // The view from the newest compaction on (memory's `compact`): a pointer starts none of it.
      const seen = a.render(chain, { view: "compact", budgetTokens: 100000 });
      assert.deepEqual([seen.from, seen.to, /### Summary/.test(seen.text), seen.text.includes("Echo: one")], [1, 3, false, true], seen.text);
    } finally {
      a.close();
    }
  });

  // (fails before: yes — X12 A's A10: over a summary of Filament's written over the pointer, the view started after that
  // summary, and the turns the pointer stood for were read neither whole nor summarized)
  test("over a summary of Filament's written over it, the turns the pointer stood for are read whole ahead of that summary", () => {
    /** @type {any} */
    const a = new Archive({ file: join(dir, "over.db") });
    try {
      const chain = a.chainForKey("h:a10-over", { cwd: dir, client: "harness", model: "m-1" }).id;
      for (const w of ["one", "two", "three", "four"]) {
        const { turnId } = a.beginTurn(chain, { requestId: `over-${w}`, userMessage: { role: "user", content: [{ type: "text", text: w }] } });
        a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [{ type: "text", text: `Echo: ${w}` }] } });
      }
      a.addCompaction(chain, { fromTurn: 1, toTurn: 2, summaryText: pointerLine({ by: "Codex", from: 1, to: 2, during: 3, cutKnown: true }), kind: "plain", window: "harness", method: "own", detail: { during: 3, cutAfter: "c1", by: "Codex", how: "agent-own", pointer: true } });
      a.addCompaction(chain, { fromTurn: 3, toTurn: 4, summaryText: "THE SUMMARY", kind: "plain", window: "harness", method: "summary", detail: { pointed: { by: "Codex", from: 1, to: 2, during: 3 } } });
      const seen = a.render(chain, { view: "compact", budgetTokens: 100000 });
      const at = (/** @type {string} */ s) => seen.text.indexOf(s);
      assert.deepEqual([seen.from, seen.to], [1, 3], seen.text);
      assert.ok(at("Echo: one") >= 0 && at("Echo: three") < at("### Summary") && at("THE SUMMARY") > 0 && at("Echo: four") < 0, seen.text);
    } finally {
      a.close();
    }
  });
});

describe("A9: a mark written before the copy followed it", () => {
  /** A finished turn on `up`, its number `n`, begun at `n * 100` and ended 50 after. @param {number} n @param {string} up @param {any} [meta] */
  const turn = (n, up, meta = {}) => ({ n, turnId: n, startedAt: n * 100, endedAt: n * 100 + 50, finished: true, meta: { facts: { upstream: up }, ...meta } });
  const OLD = { ownCompaction: { by: "Codex", left: "unsaid" } };
  /** An archive that keeps the row a pointer writes. */
  const archiveOf = () => {
    /** @type {any[]} */
    const written = [];
    return {
      written,
      getTurn: (/** @type {number} */ id) => ({ n: id }),
      getCompactions: () => [],
      keptMarksAt: () => null,
      addCompaction: (/** @type {string} */ _c, /** @type {any} */ f) => (written.push(f), { id: 9 }),
    };
  };
  /** What Codex's record of a thread that compacted in the marked turn, the chat whole, shows (D1). */
  const SHOWS = { compacted: true, held: true, turn: true, since: true };
  /**
   * @param {any[]} turns
   * @param {{ compactions?: any[], bootAt?: number, sure?: boolean, moved?: boolean, holds?: boolean | null, thread?: (upstream: string, ask: any) => any }} [o]
   *   `thread`: what the record of the session shows of what the mark asks (null while it is read), else `SHOWS`
   */
  const decide = (turns, { compactions = [], bootAt = 0, sure = true, moved = false, holds = true, thread = () => SHOWS } = {}) => {
    const archive = archiveOf();
    /** @type {any} */
    const d = adoptOwnMark({ archive, chainId: "c", turns, compactions, bootAt, sure: () => sure, moved: () => moved, holds: () => holds, thread });
    return { d, written: archive.written };
  };
  const chat = () => [turn(1, "cx"), turn(2, "cx", OLD), turn(3, "cx"), turn(4, "cx")];

  // (fails before: yes — such a mark moved nothing: 14tbsaqw's copy weighed 1,459,347 tokens beside Codex's 166,627)
  test("T9: the newest mark is adopted where every turn since ran on in the agent's session it compacted, as the pointer its turn's end writes now, the turn whole", () => {
    const { d, written } = decide([...chat(), turn(5, "cx", OLD), turn(6, "cx")]);
    assert.deepEqual(d, { turn: 5, adopted: true, row: 9 });
    assert.equal(written.length, 1);
    const [row] = written;
    assert.deepEqual([row.fromTurn, row.toTurn, row.method, row.detail.during, row.detail.cutAfter, row.detail.pointer, row.detail.by], [1, 4, "own", 5, null, true, "Codex"]);
    // (fails before: yes — the lead's H1: the adopted row named no agent, so one whose marked turn the model's turns leave
    // out was moved by its own row) It names the agent the turns since ran on.
    assert.equal(row.detail.upstream, "cx");
    assert.equal(row.summaryText, pointerLine({ by: "Codex", from: 1, to: 4, during: 5 }));
    assert.deepEqual(decide([turn(1, "cx")]).d, null, "no such mark: nothing to decide");
    const kept = { ownCompaction: { by: "Codex", left: "unsaid", cutAfter: null } };
    assert.deepEqual(decide([turn(1, "cx"), turn(2, "cx", kept)]).d, null, "a mark that names its cut was followed as it was made");
    const inferred = { ownCompaction: { by: "Codex", left: "unsaid", inferred: true } };
    assert.deepEqual(decide([turn(1, "cx"), turn(2, "cx", inferred)]).d, null, "one Filament only inferred moves nothing");
  });

  // (fails before: yes — the same)
  test("T9: in doubt nothing is adopted, and why is kept", () => {
    const no = (/** @type {any[]} */ turns, /** @type {any} */ o = {}) => {
      const { d, written } = decide(turns, o);
      assert.equal(written.length, 0);
      return d?.adopted === false ? d.why : d;
    };
    assert.equal(no([turn(1, "cx"), { ...turn(2, "cx", OLD), meta: OLD }]), "turn 2 names no agent it ran on", "an imported turn");
    assert.equal(no([turn(1, "cx"), turn(2, "cx", { ...OLD, facts: { upstream: "cx", stopReason: "refusal" } })]), "turn 2 was refused");
    assert.equal(no([...chat(), turn(5, "cc")]), "turn 5 did not run on the agent that compacted in turn 2");
    assert.equal(no([...chat(), turn(5, "cx", { facts: { upstream: "cx", stopReason: "refusal" } })]), "turn 5 was refused");
    assert.equal(no([...chat(), turn(5, "cx", { facts: { upstream: "cx", full: true } })]), "turn 5 found the agent's session full");
    assert.equal(no([...chat(), turn(5, "cx", { facts: { upstream: "cx", context: { own: 9000 } } })]), "turn 5 began a session new to the agent");
    assert.equal(no(chat(), { compactions: [{ id: 3, method: "summary", created_at: 250, detail: {} }] }), "Filament compacted the chat since turn 2 began");
    assert.equal(no(chat(), { compactions: [{ id: 3, method: "own", created_at: 350, detail: { during: 3, by: "Codex" } }] }), "Filament's copy of the chat moved since turn 2 began");
    // (fails before: no — a guard for the lead's X14a) A compaction of the agent's that the chat keeps a row of since,
    // asked between turns, is never adopted as a second.
    assert.equal(no(chat(), { compactions: [{ id: 3, method: "own", created_at: 250, detail: { by: "Codex", upstream: "cx", compactionId: "cmp_9", after: 18_000, exact: false } }] }), "Filament compacted the chat since turn 2 began");
    // (reviewer sa_52479cae: an ACP agent's fall in what it held, or a session that held less than the chat, left the
    // same mark as Codex's said compaction)
    assert.equal(no(chat(), { sure: false }), "the mark in turn 2 may be of a fall in what the agent held, or of a session that held less than the chat: its records do not say which");
    const codex = { type: "codex", acp: {} };
    assert.deepEqual(
      [codex, { ...codex, acp: { catchUp: false } }, { ...codex, acp: { seedHistory: false } }, { type: "acp", acp: {} }, { type: "cursor-sdk" }, null].map(marksSure),
      [true, false, false, false, false, false],
      "Codex's alone, its seed and catch-up on: an ACP bridge infers some, and a session that skipped turns or began without them owes the chat",
    );
    assert.equal(no(chat(), { moved: true }), "the chat moved to another folder since turn 2");
    assert.equal(no(chat(), { holds: false }), "the agent no longer holds the session it compacted in turn 2");
    assert.equal(no(chat(), { holds: null }), "nothing can say whether the agent still holds the session it compacted in turn 2");
    // What it never weighs: another agent's own turn reporting back, a command, a rewound turn.
    const aside = [...chat(), turn(5, "cc", { facts: { upstream: "cc" }, own: true }), turn(6, "cc", { command: true }), turn(7, "cc", { rewound: { at: 1 } })];
    assert.equal(decide(aside).d?.adopted, true);
    assert.deepEqual(sessionSince({ turns: chat(), compactions: [], k: chat()[1], bootAt: 0 }), { upstream: "cx" });
  });

  // (fails before: no — the lead's survivors X5–X7 on a97f6f363: each rule held, and no test failed without it)
  test("X5–X7: only a mark that handed nothing over is one; a rewound turn's and a command's are never adopted, the mark before them is", () => {
    const partial = { ownCompaction: { by: "Codex", left: "partial" } };
    assert.deepEqual(decide([turn(1, "cx"), turn(2, "cx", partial), turn(3, "cx")]), { d: null, written: [] }, "a mark that handed part over is followed as it was made");
    for (const aside of [{ rewound: { at: 1 } }, { command: true }]) {
      const { d, written } = decide([...chat(), turn(5, "cx", { ...OLD, ...aside }), turn(6, "cx")]);
      assert.deepEqual([d, written.length], [{ turn: 2, adopted: true, row: 9 }, 1], JSON.stringify(aside));
    }
  });

  // (fails before: yes — the lead's M6: a turn that ran as the chat was read named no agent yet, and "turn 5 did not run
  // on the agent that compacted in turn 2" was kept for good)
  test("M6: while a turn from the marked one on runs, nothing is decided or kept: the answer waits for its end", () => {
    const running = { n: 5, turnId: 5, startedAt: 500, endedAt: null, meta: { running: 500 } };
    assert.deepEqual(decide([...chat(), running]), { d: { turn: 2, wait: 5 }, written: [] });
    const again = { ...turn(2, "cx", OLD), endedAt: null, finished: false };
    assert.deepEqual(decide([turn(1, "cx"), again, turn(3, "cx")]).d, { turn: 2, wait: 2 }, "the marked turn tried again");
    // A restart cut it off: the archive keeps it open, its running mark from before this Filament started.
    assert.deepEqual(decide([...chat(), running], { bootAt: 600 }).d, { turn: 2, adopted: false, why: "turn 5 did not run on the agent that compacted in turn 2" }, "one a restart cut off is no turn that runs");
    assert.deepEqual(decide([turn(1, "cx"), { ...turn(2, "cx", OLD), endedAt: null, finished: false }, turn(3, "cx")], { compactions: [{ id: 3, method: "summary", created_at: 250, detail: {} }] }).d, { turn: 2, wait: 2 });
  });

  describe("D1: adopted only where Codex's record of the thread shows it compacted in the marked turn, the chat whole", () => {
    let home = "";
    before(() => {
      home = mkdtempSync(join(tmpdir(), "filament-d1-"));
    });
    after(() => removeDirs(home));
    const sessions = () => join(home, "sessions");
    /** The rollout where Codex keeps it, in its dated folder. @param {ReturnType<typeof rollout>} r */
    const write = (r) => {
      const day = join(sessions(), "2026", "09", "02");
      mkdirSync(day, { recursive: true });
      writeFileSync(join(day, `rollout-2026-09-02T08-00-00-${r.id}.jsonl`), r.text());
    };
    let seq = 0;
    /** When the chat's newest turn ended: every chat's turns follow it. */
    let last = 0;
    /** A thread of Filament's; `fork`: forked from another's lines so far. @param {{ fork?: ReturnType<typeof rollout> }} [o] */
    const thread = ({ fork } = {}) =>
      rollout(`0199bbbb-0000-7000-8000-${String(++seq).padStart(12, "0")}`, { originator: "filament", ...(fork ? { fork: { from: fork.id, at: fork.ordinal } } : {}) });
    /** The person's words in turn `n`. @param {number} n */
    const words = (n) => `Words of turn ${n}.`;
    /** Filament's words given beside a turn, as its bridge gives them: a developer item under the prompt's head. @param {ReturnType<typeof rollout>} r @param {string} text @param {boolean} wake */
    const beside = (r, text, wake) =>
      r.add("response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: besidePrompt(null, [{ id: "filament", text: filamentMessage([text]) }], wake) }] });
    /**
     * Turn `n` of the chat, run in the thread `r` (elsewhere where null): begun just before Codex wrote its first line of
     * it, ended once its task did. `says`: the person's words. `compact`: Codex compacted in it after a call; `first`: as
     * it began, before the person's words; `mark`: the turn keeps the mark a build before wrote (where Codex compacted in
     * it, else). `fails`: a first try did some work and failed, and the same words were sent again. `wake`: a wake of
     * Filament's with these words began it, given beside it, and Codex was woken with "Continue."; `letter`: a letter
     * delivered ahead of the person's words, given beside them. `steer`: the person's next words, which reached it
     * before Codex compacted in it. `seed`: writes the history the thread was handed as it began; `sent`: what Codex was
     * sent as its message, where not the words alone; `content`: the message as the archive keeps it, where not the words.
     * @param {ReturnType<typeof rollout> | null} r @param {number} n
     * @param {{ says?: string, compact?: boolean, first?: boolean, mark?: boolean, fails?: boolean, up?: string, wake?: string, letter?: string, steer?: string,
     *   seed?: ((r: ReturnType<typeof rollout>) => unknown) | null, sent?: string, content?: any[] | null }} [o]
     */
    const ran = (r, n, { says = words(n), compact = false, first = false, mark = compact || first, fails = false, up = "cx", wake = "", letter = "", steer = "", seed = null, sent = "", content: blocks = null } = {}) => {
      const startedAt = Math.max(last, r?.at ?? 0) + 500;
      const typed = sent || (wake ? "Continue." : says);
      if (r) {
        r.when(startedAt + 1);
        // What the bridge hands the thread goes in before the turn starts: the history, then what goes beside it.
        seed?.(r);
        if (wake || letter) beside(r, wake || letter, !!wake);
        if (fails) r.ask(typed).think("Reading the files first").fail("stream disconnected");
        if (first) r.compact("", { alone: true });
        r.ask(typed).think();
        if (steer) r.add("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: steer }] });
        if (compact) r.exec(`c${n}`, "ls").out(`c${n}`, "ok").compact("", { alone: false });
        r.say(`Answer ${n}.`, "final_answer").done();
      }
      last = (r ? r.at : startedAt) + 1;
      const content = blocks ?? (wake ? [{ type: "text", text: wake }] : [...(letter ? [{ type: "text", text: letter }] : []), { type: "text", text: says }]);
      const by = wake ? { by: "wake" } : letter ? { deliveries: 1 } : {};
      return { n, turnId: n, startedAt, endedAt: last, finished: true, user: { role: "user", content }, meta: { facts: { upstream: up }, ...by, ...(mark ? OLD : {}) } };
    };
    /** Turns of the chat handed to a new thread as its history: each one's words, then its answer. @param {ReturnType<typeof rollout>} r @param {number[]} ns */
    const seeded = (r, ns) => {
      for (const n of ns)
        r.add("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: words(n) }] }).add("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: `Answer ${n}.` }] });
      return r;
    };
    /**
     * A summary of Filament's handed to a new thread as the head of its history, as the composition writes it: its
     * own message, Filament's (compaction.js `summaryHead`), then the model's line after it.
     * @param {ReturnType<typeof rollout>} r @param {any} row
     */
    const headed = (r, row) =>
      r.add("response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: filamentMessage([leadOf(row)]) }] }).add("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: SUMMARY_ACK }] });
    /** A block of Filament's given to a thread, quoting turns of the chat: no turn the thread was given. @param {ReturnType<typeof rollout>} r @param {number[]} ns */
    const quoted = (r, ns) => r.add("response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: `<filament-memory>${ns.map(words).join(" ")}</filament-memory>` }] });
    /**
     * The decision on the chat's turns as Filament comes to it: asked for the record of thread `r`, then given what it shows.
     * @param {any[]} turns @param {ReturnType<typeof rollout>} r @param {{ compactions?: any[], partial?: boolean }} [o]
     */
    const proved = async (turns, r, { compactions = [], partial = false } = {}) => {
      write(r);
      /** @type {any} */
      let asked = null;
      const first = decide(turns, { compactions, thread: (_, ask) => ((asked = ask), null) });
      assert.deepEqual([first.d?.reads, first.written.length], [true, 0], "nothing is decided or kept while the record is read");
      const shown = await readThread({ session: r.id, folder: sessions(), partial }, asked);
      return decide(turns, { compactions, thread: () => shown });
    };
    /** Why nothing was adopted: nothing was written. @param {any[]} turns @param {ReturnType<typeof rollout>} r @param {{ compactions?: any[], partial?: boolean }} [o] */
    const why = async (turns, r, o) => {
      const { d, written } = await proved(turns, r, o);
      assert.equal(written.length, 0);
      return d?.why;
    };

    // (fails before: yes — the lead's H5: no record of a turn's session was read, so a mark was adopted wherever the turns'
    // records looked alike, whichever session compacted)
    test("the thread that ran the chat compacted in the marked turn: adopted — a try sent again, and a turn Codex began by itself, change nothing", async () => {
      const a = thread();
      const one = ran(a, 1);
      a.when(last + 100).say("The background check finished.", "final_answer").done();
      const own = { ...ran(null, 2), user: { role: "user", content: [{ type: "text", text: "[Codex began this turn by itself]" }] }, meta: { own: { agent: "Codex" }, facts: { upstream: "cx" } } };
      const chat = [one, own, ran(a, 3, { fails: true }), ran(a, 4, { compact: true }), ran(a, 5)];
      assert.deepEqual((await proved(chat, a)).d, { turn: 4, adopted: true, row: 9 });
    });

    // (fails before: yes — g4's probe on a copy of the owner's data: a turn whose words ran past what a regular expression
    // may hold — a summary handed over, tens of thousands of characters — left Codex's record unread, the mark never decided)
    test("a turn whose words run past what a regular expression may hold is found all the same", async () => {
      const a = thread();
      const long = Array.from({ length: 3000 }, (_, i) => `${i + 1}. Step (${i}) of the plan: fix [it] *now* — café ✓.`).join("\n");
      const chat = [ran(a, 1), ran(a, 2, { says: long, compact: true }), ran(a, 3)];
      assert.deepEqual((await proved(chat, a)).d, { turn: 2, adopted: true, row: 9 });
    });

    // (fails before: no — the reviewer sa_7615f86f's finding 2 on a count of turns: each was left for good)
    test("a thread given turns of the chat as its history holds them: after a summary of Filament's, after another agent's turns, a compaction as the turn began, a fork", async () => {
      // Filament summed up turns 1–7; the new thread Codex began at turn 9 was given the copy: the summary, then turn 8.
      const old = thread();
      const before = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ran(old, n));
      const summary = { id: 3, method: "summary", kind: "plain", from_turn: 1, to_turn: 7, created_at: last + 100, text: "Turns 1–7, summed up.", detail: {} };
      last += 200;
      const t = seeded(headed(thread(), summary), [8]);
      assert.deepEqual((await proved([...before, ran(t, 9), ran(t, 10, { compact: true }), ran(t, 11)], t, { compactions: [summary] })).d, { turn: 10, adopted: true, row: 9 });
      // Turns 1–2 ran on another agent; the thread Codex began at turn 3 was seeded with them from the archive.
      const s = thread();
      const theirs = [ran(null, 1, { up: "cc" }), ran(null, 2, { up: "cc" })];
      s.add("response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: `${EARLIER_WORDS}:\n\n### User\n${words(1)}\n\n### Assistant\nAnswer 1.\n\n### User\n${words(2)}\n\n### Assistant\nAnswer 2.` }] });
      assert.deepEqual((await proved([...theirs, ran(s, 3), ran(s, 4, { compact: true }), ran(s, 5)], s)).d, { turn: 4, adopted: true, row: 9 });
      // Codex compacted as turn 3 began, before the person's words reached it.
      const b = thread();
      assert.deepEqual((await proved([ran(b, 1), ran(b, 2), ran(b, 3, { first: true }), ran(b, 4)], b)).d, { turn: 3, adopted: true, row: 9 });
      // The chat goes on in a fork of its thread, whose file holds its own lines alone.
      const from = thread();
      const two = [ran(from, 1), ran(from, 2)];
      write(from);
      const fork = thread({ fork: from });
      assert.deepEqual((await proved([...two, ran(fork, 3, { compact: true }), ran(fork, 4)], fork)).d, { turn: 3, adopted: true, row: 9 });
    });

    // (fails before: yes — the reviewer sa_7615f86f's second finding 1: the whole message of a turn was looked for in the
    // user role, where Codex is given the person's words alone, Filament's beside them; a turn none of the person's words
    // began was never found, nor one a letter came with)
    test("a turn Filament began, one a letter came with, and one refused after its work, are found where the bridge gave them", async () => {
      const a = thread();
      // Turns 1–2 ran on another agent, which refused turn 2 after it did some work. The thread Codex began at turn 3 was
      // handed the copy: turn 1's words, and turn 2 as the copy has a refused turn, Filament's line in its place
      // (the reviewer sa_21c6a6aa's finding 2: its words were asked for, which no Codex thread is given).
      const one = ran(null, 1, { up: "cc" });
      const refused = ran(null, 2, { up: "cc" });
      Object.assign(refused.meta.facts, { stopReason: "refusal" });
      const copy = (/** @type {ReturnType<typeof rollout>} */ r) =>
        seeded(r, [1])
          .add("response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: filamentMessage([REFUSED_USER]) }] })
          .add("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "Filament's line on what it wrote." }] });
      const chat = [
        one,
        { ...refused, work: [{ role: "assistant", content: [{ type: "text", text: "Looking at it." }] }] },
        ran(a, 3, { wake: tagged("filament-wake", "The background command c3 finished."), seed: copy }),
        ran(a, 4, { letter: tagged("letter", "From the worker: the build passed.") }),
        ran(a, 5, { wake: tagged("filament-wake", "The sub-agent sa_5 reported."), compact: true }),
        ran(a, 6, { letter: tagged("letter", "From the worker: the tests passed.") }),
        ran(a, 7, { wake: tagged("filament-wake", "The come-back came.") }),
      ];
      assert.deepEqual((await proved(chat, a)).d, { turn: 5, adopted: true, row: 9 });
      // The marked turn is Filament's, and Codex was never woken for it: its words were never given.
      const w = thread();
      const unwoken = [ran(w, 1), ran(w, 2, { compact: true, says: "" })];
      unwoken[1].user.content = [{ type: "text", text: tagged("filament-wake", "Never given.") }];
      Object.assign(unwoken[1].meta, { by: "wake" });
      assert.equal(await why([...unwoken, ran(w, 3)], w), "the thread Codex holds now was not given turn 2 as it ran");
      // The marked turn ran elsewhere, as the thread that holds its words from an earlier turn compacted.
      const v = thread();
      const two = [ran(v, 1, { says: "Same words." }), ran(null, 2, { says: "Same words.", mark: true })];
      v.when(two[1].startedAt + 1).compact("", { alone: true });
      last = two[1].endedAt = v.at + 1;
      assert.equal(await why([...two, ran(v, 3, { says: "Same words." })], v), "the thread Codex holds now was not given turn 2 as it ran");
    });

    // (fails before: yes — the reviewer sa_7615f86f's second finding 2: what came since counted from the compaction on)
    test("the person's next words, which reached the marked turn before Codex compacted in it, count as given since", async () => {
      const s = thread();
      const one = ran(s, 1);
      const k = ran(s, 2, { compact: true, steer: words(3) });
      // The archive keeps them as the turn after, begun as the marked turn ran.
      const steered = { ...ran(null, 3), startedAt: k.startedAt + 2, endedAt: k.endedAt };
      assert.deepEqual((await proved([one, k, steered, ran(s, 4)], s)).d, { turn: 2, adopted: true, row: 9 });
      // A marked turn with no words: what came since counts from its compaction on.
      const e = thread();
      assert.deepEqual((await proved([ran(e, 1), ran(e, 2, { says: "", compact: true }), ran(e, 3)], e)).d, { turn: 2, adopted: true, row: 9 });
    });

    // (fails before: yes — the same finding 3: no message of the marked turn's was looked for)
    test("the marked turn's words are its own message, the last place of them in it: never the history it was handed", async () => {
      const same = "Same words again.";
      const history = `${EARLIER_WORDS}:\n\n### User\n${same}\n\n### Assistant\nAnswer 1.`;
      // Codex began a thread as turn 2 did, seeded with turn 1, whose words were the same.
      const a = thread();
      const archived = (/** @type {ReturnType<typeof rollout>} */ r) => r.add("response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: history }] });
      assert.deepEqual((await proved([ran(null, 1, { says: same }), ran(a, 2, { says: same, seed: archived, compact: true }), ran(a, 3)], a)).d, { turn: 2, adopted: true, row: 9 });
      // Codex refused that history as items: it came in the user role, the marked turn's words after it.
      const b = thread();
      const sent = `${history}\n\n---\nLatest user message:\n\n${same}`;
      assert.deepEqual((await proved([ran(null, 1, { says: same }), ran(b, 2, { says: same, sent, compact: true }), ran(b, 3)], b)).d, { turn: 2, adopted: true, row: 9 });
      // (fails before: yes — the reviewer sa_21c6a6aa's finding 1) Codex began a thread as turn 3 did, handed the copy,
      // whose turn 1 holds the marked turn's words.
      const c = thread();
      const copied = (/** @type {ReturnType<typeof rollout>} */ r) =>
        r.add("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Read the parser and continue" }] }).add("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "Answer 1." }] });
      const read = ran(null, 1, { says: "Read the parser and continue", up: "cc" });
      assert.deepEqual((await proved([read, ran(c, 2, { says: "continue", seed: copied, compact: true }), ran(c, 3)], c)).d, { turn: 2, adopted: true, row: 9 });
      // A turn Filament began the same way as one handed over: its words beside it, given last before its task began.
      const d = thread();
      const wake = tagged("filament-wake", "The come-back came.");
      const woke = ran(null, 1, { wake, up: "cc" });
      const handed = (/** @type {ReturnType<typeof rollout>} */ r) =>
        r.add("response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: filamentMessage([wake]) }] }).add("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "Answer 1." }] });
      assert.deepEqual((await proved([woke, ran(d, 2, { wake, seed: handed, compact: true }), ran(d, 3)], d)).d, { turn: 2, adopted: true, row: 9 });
      // (fails before: no — a guard the mutation pass asked for) Its words given where a place of them begins inside an
      // earlier one: the last place is the one that begins last, the turn before given ahead of it.
      const e = thread();
      assert.deepEqual((await proved([ran(null, 1, { says: "Yes." }), ran(e, 2, { says: "Yes. Yes.", sent: "Yes. Yes. Yes.", compact: true }), ran(e, 3)], e)).d, { turn: 2, adopted: true, row: 9 });
    });

    // (fails before: yes — the reviewer sa_21c6a6aa's finding 3: the copy folds a file as `[document]`, the turn's own
    // words name it `[file: …]`, and the turn was never found)
    test("a message's pictures and files aside, its words are found as any reader of the copy words them", async () => {
      const f = thread();
      const pdf = [{ type: "document", title: "spec.pdf", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" } }, { type: "text", text: "Read this spec." }];
      const picture = [{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0=" } }, { type: "text", text: words(2) }];
      const folded = (/** @type {ReturnType<typeof rollout>} */ r) =>
        r.add("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "[document]\nRead this spec." }] }).add("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "Answer 1." }] });
      const chat = [ran(null, 1, { up: "cc", content: pdf }), ran(f, 2, { content: picture, sent: `[image]\n${words(2)}`, seed: folded, compact: true }), ran(f, 3)];
      assert.deepEqual((await proved(chat, f)).d, { turn: 2, adopted: true, row: 9 });
    });

    // (fails before: yes — the reviewer sa_21c6a6aa: a summary Filament wrote for its copy alone moved no session, so a
    // new thread begun from it was asked for the turns it stands for)
    test("a thread begun from any summary in force, then given every turn since, held the chat", async () => {
      const old = thread();
      const four = [1, 2, 3, 4].map((n) => ran(old, n));
      const copy = { id: 4, method: "summary", kind: "plain", from_turn: 1, to_turn: 3, created_at: last + 100, text: "Turns 1–3, for the copy alone.", detail: { copy: "line" } };
      last += 200;
      const t = thread();
      assert.deepEqual((await proved([...four, ran(t, 5, { seed: (r) => seeded(headed(r, copy), [4]), compact: true }), ran(t, 6)], t, { compactions: [copy] })).d, { turn: 5, adopted: true, row: 9 });
    });

    // (fails before: yes — each was adopted on the turns' records alone)
    test("threads that do not show it: each left, its why kept", async () => {
      // /resume took in thread B of Codex's own, with turns of its own and a block of Filament's quoting the chat; Codex
      // compacted in turn 5, which ran in it.
      const b = rollout(`0199bbbb-0000-7000-8000-${String(++seq).padStart(12, "0")}`);
      const ab = [ran(null, 1), ran(null, 2), { ...ran(null, 3), meta: { command: true } }];
      b.when(last - 50_000).ask("A question of B's own.").say("B's own answer.", "final_answer").done();
      quoted(b, [1, 2]);
      assert.equal(await why([...ab, ran(b, 4), ran(b, 5, { compact: true })], b), "the thread Codex holds now was not given every turn of the chat before turn 5");
      // Turn 3's first try overflowed, and its retry went on in a bare new thread C, which compacted in it.
      const c = thread();
      assert.equal(await why([ran(null, 1), ran(null, 2), ran(c, 3, { compact: true }), ran(c, 4)], c), "the thread Codex holds now was not given every turn of the chat before turn 3");
      // The seed was off as thread S began at turn 2, and on since: turn 1 never reached it.
      const s = thread();
      assert.equal(await why([ran(null, 1), ran(s, 2), ran(s, 3, { compact: true }), ran(s, 4)], s), "the thread Codex holds now was not given every turn of the chat before turn 3");
      // A new thread D opened as turn 4's first try failed, and every turn went on in it since: it began after turn 3,
      // and compacted in turn 5.
      const d = thread();
      const three = [ran(null, 1), ran(null, 2), { ...ran(null, 3), meta: { facts: { upstream: "cx" }, ...OLD } }];
      assert.equal(await why([...three, ran(d, 4, { fails: true }), ran(d, 5, { compact: true, mark: false })], d), "the thread Codex holds now shows no compaction in turn 3");
      // Thread W compacted in turn 2, not in turn 3, which keeps the mark.
      const w = thread();
      assert.equal(await why([ran(w, 1), ran(w, 2, { compact: true, mark: false }), ran(w, 3, { mark: true }), ran(w, 4)], w), "the thread Codex holds now shows no compaction in turn 3");
      // Thread E compacted in turn 3, but turn 5 went to a fresh session the count of what was sent took for E; what E
      // holds after turn 4 is a turn Codex began by itself.
      const e = thread();
      const chatE = [ran(e, 1), ran(e, 2), ran(e, 3, { compact: true }), ran(e, 4)];
      e.when(last + 100).say("The background check finished.", "final_answer").done();
      assert.equal(await why([...chatE, ran(null, 5)], e), "the thread Codex holds now was not given every turn of the chat since turn 3");
      // A fork holds what its thread G had before the fork alone: G compacted after it, as turn 3 ran in the fork.
      const g = thread();
      const g2 = [ran(g, 1), ran(g, 2)];
      const forked = thread({ fork: g });
      const k3 = ran(forked, 3, { mark: true });
      g.when(k3.startedAt + 2).compact("", { alone: true });
      write(g);
      assert.equal(await why([...g2, k3, ran(forked, 4)], forked), "the thread Codex holds now shows no compaction in turn 3");
      // The bridge keeps that the thread holds less than the chat, for good.
      const p = thread();
      assert.equal(await why([ran(p, 1), ran(p, 2, { compact: true }), ran(p, 3)], p, { partial: true }), "the thread Codex holds now holds less than the chat");
      // (fails before: yes — the reviewer sa_7615f86f's second finding 3) Threads given none of the chat before the
      // marked turn: X holds a word of turn 1's inside a longer one of its own; Y the words of turn 1 in the marked
      // turn's own message alone; Z, which Codex began as turn 4 did, never the summary of Filament's the chat stood on.
      const x = thread();
      x.when(last + 100).ask("Is the logo going well?").say("Yes.", "final_answer").done();
      assert.equal(await why([ran(null, 1, { says: "go" }), ran(x, 2, { compact: true }), ran(x, 3)], x), "the thread Codex holds now was not given every turn of the chat before turn 2");
      // Q was given turn 1's words only as Filament's message beside a turn quoted them.
      const q = thread();
      const quote = ran(null, 1);
      beside(q.when(last + 100), `From the worker, on what you asked: ${words(1)}`, false);
      assert.equal(await why([quote, ran(q, 2, { compact: true }), ran(q, 3)], q), "the thread Codex holds now was not given every turn of the chat before turn 2");
      // P was given turn 1's words up to its picture alone.
      const p2 = thread();
      const parted = [{ type: "text", text: "First part." }, { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0=" } }, { type: "text", text: "Second part." }];
      const part = ran(null, 1, { content: parted });
      p2.when(last + 100).ask("First part.").say("Yes.", "final_answer").done();
      assert.equal(await why([part, ran(p2, 2, { compact: true }), ran(p2, 3)], p2), "the thread Codex holds now was not given every turn of the chat before turn 2");
      const y = thread();
      assert.equal(await why([ran(null, 1, { says: "yes" }), ran(y, 2, { says: "yes, build it", compact: true }), ran(y, 3)], y), "the thread Codex holds now was not given every turn of the chat before turn 2");
      const z = thread();
      const elsewhere = [ran(null, 1), ran(null, 2), ran(null, 3)];
      const summary = { id: 3, method: "summary", kind: "plain", from_turn: 1, to_turn: 3, created_at: last + 100, text: "Turns 1–3, summed up.", detail: {} };
      last += 200;
      assert.equal(await why([...elsewhere, ran(z, 4, { compact: true }), ran(z, 5)], z, { compactions: [summary] }), "the thread Codex holds now was not given every turn of the chat before turn 4");
    });

    // (fails before: yes — no record was read; the reviewer sa_21c6a6aa's finding 4: one that could not be read was a
    // no, kept for good)
    test("no record to read, or one that cannot be: never a guess, and read again at the next start", async () => {
      const ask = { from: 0, to: 0, before: [], turn: null, after: [] };
      assert.deepEqual(await readThread(null, ask), { why: "the agent keeps no record of its session that Filament can read", again: true });
      const gone = `0199cccc-0000-7000-8000-${"9".repeat(12)}`;
      assert.deepEqual(await readThread({ session: gone, folder: sessions(), partial: false }, ask), { why: `Codex keeps no record of thread ${gone} under ${sessions()}`, again: true });
      assert.deepEqual(await readThread({ session: gone, folder: join(home, "nowhere"), partial: false }, ask), { why: `Codex keeps no record of thread ${gone} under ${join(home, "nowhere")}`, again: true });
      const file = join(home, "a-file");
      writeFileSync(file, "");
      const unreadable = /** @type {any} */ (await readThread({ session: gone, folder: file, partial: false }, ask));
      assert.match(String(unreadable.why), new RegExp(`^Codex's record of thread ${gone} could not be read: `));
      assert.equal(unreadable.again, true);
      // Nothing is decided on it, nor kept: the chat keeps no answer, and its next start reads the record again.
      assert.deepEqual(decide(chat(), { thread: () => unreadable }), { d: { turn: 2, unread: unreadable.why }, written: [] });
    });
  });
});

describe("H4: a mark in a turn tried again after Filament compacted the chat", () => {
  let dir = "";
  after(() => removeDirs(dir));
  // (fails before: yes — the lead's H4: the window started at the turn's newest try, after the summary, so the mark of the
  // first try's session was adopted over a summary that started a fresh one, and a pointer was written past it)
  test("is never adopted: since its first try began, Filament compacted the chat; no row is written and the summary stays the head", () => {
    dir = mkdtempSync(join(tmpdir(), "filament-h4-"));
    let clock = Date.now();
    /** @type {any} */
    const a = new Archive({ file: join(dir, "archive.db"), now: () => (clock += 10) });
    try {
      const chain = a.chainForKey("h:h4", { cwd: dir, client: "harness", model: "cx/gpt" }).id;
      /** @type {number[]} */
      const ids = [];
      for (const w of ["one", "two", "three"]) {
        const { turnId } = a.beginTurn(chain, { requestId: w, userMessage: { role: "user", content: [{ type: "text", text: w }] } });
        a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [{ type: "text", text: `Echo: ${w}` }] } });
        a.mergeTurnMeta(turnId, { facts: { upstream: "cx" } });
        ids.push(turnId);
      }
      a.mergeTurnMeta(ids[1], { ownCompaction: { by: "Codex", left: "unsaid" } });
      const { id: summary } = a.addCompaction(chain, { fromTurn: 1, toTurn: 1, summaryText: "Turn one, summed up", kind: "plain", window: "harness", method: "summary", detail: {} });
      // Turn 2 tried again after the summary: it last started after it.
      a.mergeTurnMeta(ids[1], { lastStart: clock + 1000 });
      const turns = a.turnBodies(chain);
      const rows = compactionsInForce(a, chain);
      const d = adoptOwnMark({ archive: a, chainId: chain, turns, compactions: rows, bootAt: clock, sure: () => true, moved: () => false, holds: () => true, thread: () => null });
      assert.deepEqual(d, { turn: 2, adopted: false, why: "Filament compacted the chat since turn 2 began" });
      assert.equal(a.getCompactions(chain).length, 1);
      assert.equal(compactionHead(compactionsInForce(a, chain))?.id, summary);
    } finally {
      a.close();
    }
  });
});

describe("through the app, on Codex", () => {
  const CODEX = join(FIXTURES, "fake-codex-app-server.mjs");
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  let heard = "";
  /** Where a test says Codex's next call comes (FAKE_CODEX_TICK_DIR). */
  let ticks = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-own-pointer-"));
    projDir = join(root, "project");
    heard = join(root, "codex-calls.jsonl");
    ticks = join(root, "ticks");
    mkdirSync(projDir);
    mkdirSync(ticks);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: projDir, stdio: "ignore" });
    git("init", "-q");
    git("add", ".");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init");
    // Each request counted as what it carries, so a loop chat's meter reads its history as it is.
    up = await fakeUpstream((call) => anthropicReply("Loop here.", { model: "m-1", usage: { input_tokens: Math.ceil(JSON.stringify(call.body ?? "").length / 4), output_tokens: 5 } }));
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "cx", name: "Codex", type: "codex", acp: { command: NODE, args: [CODEX], env: { FAKE_CODEX_CALLS: heard, FAKE_CODEX_TICK_DIR: ticks }, cwdDefault: projDir, permissions: "allow-all" } },
          { id: "cc", name: "Claude Code (agent via ACP)", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          // An agent that says none of its compactions, as Gemini CLI compressed its history.
          { id: "qt", name: "Quiet (agent via ACP)", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_SESSION_CAPS: "resume,close" }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "cu", name: "Cursor", type: "cursor-sdk", apiKey: "ck-test", acp: { cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "m-1": { input: 1, output: 1, contextTokens: 200000 } } },
        ];
        cfg.routes = [
          { match: "cx/*", upstream: "cx", upstreamModel: "{1}", enabled: true },
          { match: "cc/*", upstream: "cc", upstreamModel: "{1}", enabled: true },
          { match: "qt/*", upstream: "qt", upstreamModel: "{1}", enabled: true },
          { match: "cu/*", upstream: "cu", upstreamModel: "{1}", enabled: true },
          { match: "m-1", upstream: "m", upstreamModel: "{model}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
      overrides: { cursorSdkLoader: () => import(pathToFileURL(join(FIXTURES, "fake-cursor-sdk.mjs")).href) },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });
  /** @param {string} path @param {any} [init] */
  const json = async (path, init) => (await shim.api(path, init)).json();
  /** @param {string} id */
  const at = (id) => `/api/sessions/${encodeURIComponent(id)}`;
  /** A session on `model`. @param {string} model */
  const open = async (model) => String((await json("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain", settings: { context: { compaction: { model: "m-1" } } } } })).id);
  /** The turn's record, once its run's account is on it. @param {string} id */
  const recordOf = (id) =>
    until(async () => {
      const rec = await shim.record(id);
      return rec?.acp?.run || rec?.status ? rec : null;
    }, `${id}'s record`);
  /** A turn as the page sends one: its record's notes. @param {string} id @param {string} content @param {any} [more] */
  const say = async (id, content, more = {}) => {
    const res = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true, ...more } });
    assert.equal(res.status, 200, await res.clone().text());
    await res.text();
    const rec = await recordOf(String(res.headers.get("x-filament-request-id")));
    return { notes: /** @type {string[]} */ ([...(rec.priorChanges || []), ...(rec.changes || [])]) };
  };
  /** The session's compaction rows, as the archive keeps them. @param {string} id */
  const rows = (id) => /** @type {any} */ (shim.app.memory.archive).getCompactions(id);
  /** A message as `role:words|[call name]|=result`. @param {any} m */
  const shown = (m) => `${m.role}:${(Array.isArray(m.content) ? m.content : [{ type: "text", text: m.content }]).map((/** @type {any} */ b) => (b.type === "text" ? b.text : b.type === "tool_use" ? `[${b.name}]` : `=${typeof b.content === "string" ? b.content : JSON.stringify(b.content)}`)).join("|")}`;
  /** The preview as the next request would carry it, with `text` as the message. @param {string} id @param {string} text @param {string} [more] */
  const preview = (id, text, more = "") => json(`${at(id)}/compose?dry=1&prompt=1&text=${encodeURIComponent(text)}${more}`);
  /** The turns a preview's composition holds, by number. @param {any} c */
  const held = (c) => c.perTurn.map((/** @type {any} */ t) => t.n);
  /** What Codex was sent as each turn's prompt, oldest first. */
  const prompts = () =>
    (existsSync(heard) ? readFileSync(heard, "utf8") : "").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.method === "turn/start").map((c) => (c.params?.input || []).map((/** @type {any} */ i) => i.text || "").join(""));
  /** The config as the app started with it, taken at the first change. @type {any} */
  let started = null;
  /** Upstream `id` as `change` makes it, for one test; none puts the config back as the app started. @param {string} id @param {((u: any) => any) | null} change */
  const upstreamAs = async (id, change) => {
    started ??= (await (await shim.api("/api/state")).json()).config;
    const upstreams = started.upstreams.map((/** @type {any} */ u) => (u.id === id && change ? change(u) : u));
    const put = await shim.api("/api/config", { method: "PUT", body: { ...started, upstreams } });
    assert.equal(put.status, 200, await put.text());
  };
  /** Codex's upstream as `change` makes it, for one test. @param {((u: any) => any) | null} change */
  const codexAs = (change) => upstreamAs("cx", change);
  /** Codex's model with a window of `tokens`, as its upstream prices it: a chat chooses only among the windows its model offers. @param {number} tokens */
  const windowOf = (tokens) => (/** @type {any} */ u) => ({ ...u, pricing: { "gpt-6-astra": { input: 1, output: 1, contextTokens: tokens } } });
  const WORDS = ["one", "two", "three", "four", "five", "six", "seven"];
  /** What makes each of the turns before the cut weigh some 1,500 tokens: what the copy would carry without the pointer. */
  const PAD = "and the words around them ".repeat(300).trim();
  const POINTED = "acp: Codex compacted its own context during the turn and handed no summary over: Filament's copy of the chat starts at that point all the same, this turn from there on; the turns before it are in the archive";
  const LEAD_8 = "[Codex compacted its own context during turn 8 and handed Filament no summary: turns 1–7 and the work of turn 8 up to then are not in this copy. Carry on from where the conversation stands.]";
  /** What a pointer made after a call in turn 3 stands for, as a summary written over it keeps it. */
  const POINTED_3 = { by: "Codex", from: 1, to: 2, during: 3 };
  /** A chat of twelve turns whose eighth Codex compacted in, after a call, handing no summary over. */
  const twelve = async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of WORDS) await say(id, `${w} ${PAD}`);
    const eight = await say(id, "~compact ~aftercall eight");
    const later = [];
    for (const w of ["nine", "ten", "eleven", "twelve"]) later.push(await say(id, w));
    return { id, eight, later };
  };

  // (fails before: yes — 14tbsaqw: no row was written, and the copy was every turn from the first: 1,459,347 tokens
  // composed beside the 166,627 Codex held)
  test("T1: Codex compacts after a call in turn 8 and hands no summary over: one pointer row; every reader's copy starts at its cut; the archive keeps turn 3 whole", async () => {
    const sentBefore = prompts().length;
    const { id, eight, later } = await twelve();
    assert.ok(eight.notes.includes(POINTED), eight.notes.join("\n"));
    const [row, ...more] = rows(id);
    assert.deepEqual(more, []);
    assert.deepEqual([row.method, row.kind, row.from_turn, row.to_turn], ["own", "plain", 1, 7]);
    // The row names the agent that wrote it, which goes on past it whatever its turn became (the lead's H1).
    const { compactionId, session, ...detail } = row.detail;
    assert.deepEqual(detail, { during: 8, cutAfter: "cmd_c1", by: "Codex", upstream: "cx", exact: true, model: "gpt-6-astra", how: "agent-own", pointer: true });
    // And Codex's own id for it (the lead's X14a): one compaction, one row.
    assert.match(String(compactionId), /^cmp_1_/);
    assert.ok(session, "the thread it compacted in");
    // The turn's mark names its cut: one that names none is from before the copy followed it, and is adopted (A9).
    const mark = /** @type {any} */ (shim.app.memory.archive).turnBodies(id).find((/** @type {any} */ t) => t.n === 8)?.meta.ownCompaction;
    assert.deepEqual(mark, { by: "Codex", left: "unsaid", cutAfter: "cmd_c1" });
    const pv = await preview(id, "thirteen", "&compaction=1&form=words,fold,plain");
    assert.deepEqual(pv.current.prompt.messages.map(shown), [
      `user:${LEAD_8}|[Filament: Any of turns 1–8 comes back word for word with filament_recall({ turn: n }), and filament_recall with no arguments lists them, newest first, with how each answer ended.]`,
      "assistant:Understood — I continue from where the conversation stands.",
      "user:~compact ~aftercall eight",
      `assistant:⚙ [Filament left this turn's 1 tool call out: bash — filament_recall({ turn: 8 }) brings its output back]\n${ROUNDS_LINE}\n${ownCompactionMark("Codex", true)}\nCompacted.`,
      "user:nine", "assistant:Echo: nine", "user:ten", "assistant:Echo: ten", "user:eleven", "assistant:Echo: eleven", "user:twelve", "assistant:Echo: twelve",
      "user:thirteen",
    ]);
    // What it left out, for every pane that says it (X12 A's M10): turns 1–7 and turn 8's work up to the cut.
    assert.deepEqual(pv.current.head, { fromTurn: 1, toTurn: 7, kind: "plain", during: 8, pointer: true, by: "Codex", pointed: { by: "Codex", from: 1, to: 7, during: 8 } });
    for (const form of ["words", "fold", "plain"]) assert.deepEqual(held(pv.forms[form]), [8, 9, 10, 11, 12], form);
    assert.deepEqual([pv.compaction.fromTurn, pv.compaction.turns, pv.compaction.methods.fold.turns], [8, 5, 5], "the plan weighs the copy from the cut");
    // A model change weighed before any send: the switch question's forms are of the same copy.
    const asked = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "thirteen", stream: true, settingsPatch: { model: { name: "cc/haiku" } } } });
    const card = JSON.parse(await asked.text());
    assert.equal(asked.status, 409, JSON.stringify(card));
    // (changed in the open: the lead's X12 D4 — the card says the range the copy holds, and that the turns before it are
    // in the archive, where it said "every turn since"; then the lead's reply to lt_bdb559f7 — Codex's thread still holds
    // them, so the card offers its summary first, and says once, in the range's place, what stays sealed without it)
    assert.match(card.error, /Filament hands it the conversation from its own copy: every turn since its agent compacted its own context, which handed no summary over, in the form you choose below\. The agent's thinking stays behind, and nothing of the chat is cached on Claude Code yet\. Codex can write a summary of it first, the turns only its session holds among them, for Claude Code to start from\. Without it, Claude Code reads only the turns since: turns 1–7 and the work of turn 8 up to then stay sealed in Codex's session and can only be recalled\.$/);
    assert.deepEqual([card.switchQuestion?.handoff?.way, card.switchQuestion?.handoff?.holds], ["self", true]);
    assert.deepEqual(Object.keys(card.forms || {}).sort(), ["fold", "fold+2", "plain", "words"]);
    for (const [form, f] of Object.entries(card.forms)) assert.ok(f.tokens < 1500, `${form} of the switch question weighs the copy from the cut: ${f.tokens}`);
    // The archive keeps every turn whole: turn 3's words, for recall, search and the page.
    const tr = await json(`${at(id)}/transcript`);
    const three = tr.turns.find((/** @type {any} */ t) => t.n === 3);
    assert.match(JSON.stringify(three), /three/);
    // Its row on the page has no summary to count or show: its words are the row's own (labels.js).
    const b = tr.boundaries.find((/** @type {any} */ x) => x.type === "compaction");
    assert.deepEqual([b.chars, b.text, b.detail.pointer], [0, undefined, true]);
    // The thread that compacted goes on: each later turn's prompt as typed, the same thread, nothing handed back.
    assert.deepEqual(prompts().slice(sentBefore + 8), ["nine", "ten", "eleven", "twelve"]);
    for (const { notes } of later) {
      assert.ok(notes.some((n) => /^codex: thread \w+ reused/.test(n)), notes.join("\n"));
      assert.ok(!notes.some((n) => /fresh|another assistant|turns it missed|seeded/.test(n)), notes.join("\n"));
    }
  });

  // (fails before: yes — the same)
  test("T2: two in one turn: the newest one's cut", async () => {
    const id = await open("cx/gpt-6-astra");
    await say(id, "one");
    await say(id, "~compact ~aftercall ~twice two");
    const [row, ...more] = rows(id);
    assert.deepEqual(more, []);
    assert.deepEqual([row.from_turn, row.to_turn, row.detail.during, row.detail.cutAfter, row.detail.pointer], [1, 1, 2, "cmd_c2", true]);
    const copy = (await preview(id, "three")).current.prompt.messages.map(shown);
    assert.match(copy[3], /^assistant:⚙ \[Filament left this turn's 1 tool call out: bash/, copy.join("\n"));
  });

  // (fails before: yes — reviewer sa_52479cae: a turn that failed having done nothing but compact wrote no row, so the
  // copy kept the turns its agent's session had left)
  test("T5: a turn that fails having done nothing but compact: the copy starts where its session does", async () => {
    const id = await open("cx/gpt-6-astra");
    await say(id, "one");
    await (await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "~fail-compact two", stream: false } })).text();
    const [row, ...more] = await until(() => (rows(id).length ? rows(id) : null), "the pointer row");
    assert.deepEqual(more, []);
    assert.deepEqual([row.from_turn, row.to_turn, row.detail.during, row.detail.cutAfter, row.detail.pointer], [1, 1, 2, null, true]);
    const copy = (await preview(id, "three")).current.prompt.messages.map(shown);
    // Its cut names no call: the pointer says only turn 1 is gone (X12 A's L11); the failed turn is no model turn.
    assert.deepEqual(copy.map((m) => m.split("|")[0]), [
      "user:[Codex compacted its own context during turn 2 and handed Filament no summary: turn 1 is not in this copy. Carry on from where the conversation stands.]",
      "assistant:Understood — I continue from where the conversation stands.",
      "user:three",
    ]);
    // (fails before: yes — the lead's H1: the failed turn is not among the model's turns, so the row moved Codex too, and
    // its next turn let the thread that compacted go) The thread goes on: the next turn reuses it, its prompt as typed.
    const three = await say(id, "three");
    assert.ok(three.notes.some((n) => /^codex: thread \w+ reused/.test(n)), three.notes.join("\n"));
    assert.ok(!three.notes.some((n) => /fresh|let go|another assistant|turns it missed|seeded/.test(n)), three.notes.join("\n"));
    assert.equal(prompts().at(-1), "three");
  });

  // (fails before: yes — the row Compact wrote kept no text, so the copy kept every turn)
  test("T3: Compact, the agent's own way, between turns: a pointer after the turns it compacted; the copy starts after them", async () => {
    const id = await open("cx/gpt-6-astra");
    await say(id, "one");
    await say(id, "two");
    const res = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "own" } });
    const done = await res.json();
    assert.equal(res.status, 200, JSON.stringify(done));
    assert.deepEqual([done.compaction.method, done.compaction.fromTurn, done.compaction.toTurn, done.compaction.detail.pointer], ["own", 1, 2, true]);
    assert.match(done.note, /it handed no summary over: Filament's copy starts after turn 2 all the same, the turns before it in the archive/);
    assert.deepEqual([done.boundary.chars, done.boundary.text], [0, undefined], "the row that lands has no summary to show");
    // Asked again with no turn since: refused in words of the agent's compaction, not of a summary.
    const again = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "own" } });
    assert.equal(again.status, 409, await again.clone().text());
    assert.match((await again.json()).error, /^nothing to compact: the agent compacted its own context after turn 2, and no turn has finished since/);
    const copy = (await preview(id, "three")).current.prompt.messages.map(shown);
    assert.equal(copy[0].split("|")[0], "user:[Codex compacted its own context and handed Filament no summary: turns 1–2 are not in this copy. Carry on from where the conversation stands.]");
    assert.deepEqual(copy.slice(1), ["assistant:Understood — I continue from where the conversation stands.", "user:three"]);
    // A fork briefed from here would be briefed from the pointer's line alone: refused, with the ways that carry turns.
    const briefed = await shim.api(`${at(id)}/fork`, { method: "POST", body: { atTurn: 2, strategy: "brief" } });
    assert.equal(briefed.status, 409, await briefed.clone().text());
    assert.match((await briefed.json()).error, /the copy holds nothing to brief the fork from: fork it As it was, or Folded/);
  });

  // (fails before: yes — reviewer sa_52479cae: /autofit over a pointer with no turn since said the turns were already
  // under a summary of them, which no one wrote)
  test("T13: /autofit over the target right after the agent's own Compact: nothing to compact, in words of its compaction", async () => {
    const id = await open("cx/gpt-6-astra");
    await say(id, "one");
    await say(id, "two");
    const res = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "own" } });
    assert.equal(res.status, 200, await res.clone().text());
    // The loop's model reads the copy next, its own part weighed with it. Its window is placed so the target falls
    // between that part and the copy, as autofit.test.js places its scenarios: over the target, no turn since the pointer.
    const set = await shim.api(`${at(id)}/settings`, { method: "PATCH", body: { patch: { model: { name: "m-1" } } } });
    assert.equal(set.status, 200, await set.clone().text());
    /** /autofit at a 30% margin, the model's window `window`. @param {number} window @param {boolean} [status] */
    const fitAt = async (window, status = false) => {
      await upstreamAs("m", (u) => ({ ...u, pricing: { "m-1": { input: 1, output: 1, contextTokens: window } } }));
      return json(`${at(id)}/autofit`, { method: "POST", body: { margin: 0.3, status } });
    };
    try {
      const seen = await fitAt(200000, true);
      assert.ok(seen.fixed > 0 && seen.now > seen.fixed, JSON.stringify(seen));
      const fit = await fitAt(Math.round(((seen.fixed + seen.now) / 2 / 0.3) * (seen.window / seen.usable)));
      assert.equal(fit.action, "none", fit.note);
      assert.match(fit.note, /^over the target but no turn has finished since Codex compacted its own context, and the turns before it are not in the copy: there is nothing to compact/);
    } finally {
      await upstreamAs("m", null);
    }
  });

  // (fails before: yes — the stop wrote no row: the copy kept every turn)
  test("T4, T10: a turn stopped after Codex compacted in it: weighed while it runs as its end will write it, and written at the stop", async () => {
    const id = await open("cx/gpt-6-astra");
    await say(id, "one");
    const going = shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "~steer ~compactfirst ~aftercall two", stream: false } });
    try {
      await until(async () => (await json(`${at(id)}/switch`)).switch?.on?.upstream === "cx", "turn 2 running");
      const set = await shim.api(`${at(id)}/settings`, { method: "PATCH", body: { patch: { model: { name: "m-1" } } } });
      assert.equal(set.status, 200, await set.clone().text());
      const w = await until(async () => {
        const now = (await json(`${at(id)}/switch/weights`)).weights;
        return now?.running && now.question?.compacted ? now : null;
      }, "the weights of the running turn, after its compaction");
      // The loop would read the copy from the running turn's cut: the pointer, then that turn alone.
      assert.deepEqual([w.question.compacted, w.question.pointer, w.question.fold?.turns], [true, true, 1], JSON.stringify(w.question));
      assert.deepEqual(rows(id), [], "nothing written while it runs");
      // (fails before: yes — X12 A's L12b: the agent's window holds none of the finished turns after its own compaction,
      // a summary handed over or none, and the window's view still counted one)
      assert.equal((await shim.app.sessions.windowView(id)).turns, 0);
    } finally {
      assert.equal((await shim.api(`${at(id)}/stop`, { method: "POST", body: {} })).status, 200);
      await going;
    }
    const [row] = await until(() => (rows(id).length ? rows(id) : null), "the row the stop writes");
    assert.deepEqual([row.from_turn, row.to_turn, row.detail.during, row.detail.cutAfter, row.detail.pointer], [1, 1, 2, "cmd_s1", true]);
  });

  // (fails before: yes — a rewind left a summary of what it took standing; the pointer is a row like it)
  test("T6: a rewind of turn 8 takes the pointer away, the copy back from turn 1; Undo brings it back; one of turn 10 leaves it", async () => {
    const { id } = await twelve();
    const from = async () => held((await preview(id, "x")).current)[0];
    assert.equal(await from(), 8);
    assert.equal((await shim.api(`${at(id)}/rewind`, { method: "POST", body: { turn: 8, what: "conversation" } })).status, 200);
    assert.equal(await from(), 1);
    assert.equal((await shim.api(`${at(id)}/rewind/undo`, { method: "POST" })).status, 200);
    assert.equal(await from(), 8);
    assert.equal((await shim.api(`${at(id)}/rewind`, { method: "POST", body: { turn: 10, what: "conversation" } })).status, 200);
    assert.equal(await from(), 8);
  });

  /**
   * The archive's messages opened while `run` runs, by the chat's turn each is of (the lead's X12 I3): what the archive
   * opens is what was read. @param {string} id @param {() => Promise<void>} run
   */
  const opened = async (id, run) => {
    const a = /** @type {any} */ (shim.app.memory.archive);
    /** @type {Map<string, number>} */
    const turnOf = new Map();
    for (const t of a.getTurns(id)) for (const h of [t.user_hash, t.final_hash, ...(t.work || [])]) if (h) turnOf.set(String(h), Number(t.n));
    /** @type {Set<number>} */
    const read = new Set();
    const note = (/** @type {any} */ h) => turnOf.has(String(h)) && read.add(/** @type {number} */ (turnOf.get(String(h))));
    const { getMessage, messageTexts } = a;
    a.getMessage = (/** @type {any} */ h) => (note(h), getMessage.call(a, h));
    a.messageTexts = (/** @type {any[]} */ hs) => (hs.forEach(note), messageTexts.call(a, hs));
    try {
      await run();
    } finally {
      delete a.getMessage;
      delete a.messageTexts;
    }
    return [...read].sort((x, y) => x - y);
  };
  /**
   * Every reader of the copy after a compaction landed: the preview with its forms, the plan and the gauge; the switch
   * question a change of model asks; the next message, sent as it is on that model, which starts its session from the
   * copy. @param {string} id @param {string} other  the model it changes to
   */
  const readers = async (id, other) => {
    await preview(id, "next", "&compaction=1&form=words,fold,plain");
    const asked = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "the next one", stream: true, settingsPatch: { model: { name: other } } } });
    const said = await asked.text();
    // Where the change asks first (its card's figures), the message goes as it is after; where it does not, it went.
    if (asked.status === 409) await say(id, "the next one", { sendAsIs: true });
    else assert.equal(asked.status, 200, said);
  };

  // (fails before: yes, for the pointer — the copy was every turn from the first, and each reader opened them all)
  test("I3: once a compaction lands, no reader opens a turn before the copy's start — a loop chat after Filament's summary, a coding agent's after the summary it handed over, after a pointer, after the summary it wrote for Filament", async () => {
    const loop = await open("m-1");
    for (const w of ["alpha", "bravo", "charlie"]) await say(loop, `${w} ${PAD}`);
    const summary = await shim.api(`${at(loop)}/compact`, { method: "POST", body: { method: "summary" } });
    assert.equal(summary.status, 200, await summary.clone().text());
    assert.deepEqual((await opened(loop, () => readers(loop, "cx/gpt-6-astra"))).filter((n) => n <= 3), [], "the loop's");

    const claude = await open("cc/haiku");
    await say(claude, `delta ${PAD}`);
    await say(claude, "~midcompact echo");
    assert.equal(rows(claude).length, 1);
    assert.deepEqual((await opened(claude, () => readers(claude, "m-1"))).filter((n) => n < 2), [], "Claude Code's");

    const { id: pointed } = await twelve();
    assert.deepEqual((await opened(pointed, () => readers(pointed, "cc/haiku"))).filter((n) => n < 8), [], "Codex's pointer");

    const handed = await open("cx/gpt-6-astra");
    for (const w of ["foxtrot", "golf", `hotel ~holds 50000`]) await say(handed, `${w} ${PAD}`);
    const self = await shim.api(`${at(handed)}/compact`, { method: "POST", body: { way: "self" } });
    assert.equal(self.status, 200, await self.clone().text());
    assert.deepEqual((await opened(handed, () => readers(handed, "cc/haiku"))).filter((n) => n <= 3), [], "Codex's own summary for Filament");
  });

  // (fails before: no — pinned for the lead's X12 A5: nothing is cut on a guess)
  test("A5: a compaction Filament only inferred from a fall in what the agent held writes nothing; the turn keeps that it was inferred", async () => {
    const id = await open("qt/haiku");
    await say(id, "one");
    const two = await say(id, "~fell two");
    assert.ok(two.notes.includes("acp: what Quiet held fell during the turn, with no compaction it said: Filament's copy keeps the turns as they were"), two.notes.join("\n"));
    assert.deepEqual(rows(id), []);
    const t = /** @type {any} */ (shim.app.memory.archive).turnBodies(id).at(-1);
    assert.deepEqual([t.meta.ownCompaction?.left, t.meta.ownCompaction?.inferred], ["unsaid", true]);
    // (fails before: yes — the lead's X14a) Claude's adapter says each compaction of its own: a fall there is none.
    const cc = await open("cc/haiku");
    await say(cc, "one");
    const fell = await say(cc, "~fell two");
    assert.ok(!fell.notes.some((/** @type {string} */ n) => n.includes("fell")), fell.notes.join("\n"));
    assert.equal(/** @type {any} */ (shim.app.memory.archive).turnBodies(cc).at(-1).meta.ownCompaction, undefined);
  });

  // (fails before: yes — the lead's X12 A11: a summary written over the copy's head stood for the head's turns too)
  test("T11: a summary of Filament's written over the pointer stands for the turns from its cut on; its lead still says the turns before it are not in the copy", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    await say(id, "~compact ~aftercall three");
    await say(id, `four ${PAD} ~holds 50000`);
    const asked = up.received.length;
    const res = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "ours", method: "summary" } });
    const done = await res.json();
    assert.equal(res.status, 200, JSON.stringify(done));
    assert.deepEqual([done.compaction.fromTurn, done.compaction.toTurn, done.compaction.detail.pointed], [3, 4, POINTED_3]);
    // Its writer read the pointer's line as the copy does, with the answer to it, never a summary's.
    const read = up.received.slice(asked).map((c) => JSON.stringify(c.body?.messages ?? []));
    assert.ok(read.some((m) => m.includes(POINTER_ACK)) && !read.some((m) => m.includes(SUMMARY_ACK)), read.join("\n"));
    const copy = (await preview(id, "five")).current.prompt.messages.map(shown);
    assert.ok(copy[0].startsWith(`user:[Filament compacted turns 3–4 into the summary below. Carry on from it where the conversation stands, without recapping it.]\n${pointedLine(POINTED_3)}\n`), copy[0]);
  });

  // (fails before: yes — reviewer sa_52479cae: /autofit wrote its summary as one of turns 1 on, which only the pointer's
  // line stood for)
  test("T11: /autofit over the pointer: its summary stands for the turns from the cut on, and keeps the pointer's turns to say", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    await say(id, "~compact ~aftercall three");
    for (const w of ["four", "five", "six"]) await say(id, `${w} ${PAD}`);
    await codexAs(windowOf(16000));
    try {
      const fit = await json(`${at(id)}/autofit`, { method: "POST", body: { margin: 0.3 } });
      assert.equal(fit.action, "compacted", fit.note);
      assert.doesNotMatch(fit.note, /with the summary of/, "a pointer had no summary to take in");
      const row = rows(id).find((/** @type {any} */ c) => c.kind === "autofit");
      assert.deepEqual([row.from_turn, row.detail.pointed], [3, POINTED_3]);
      // (fails before: yes — X12 A's L12e: the boundary the answer carries was built before the pointer's turns were added)
      assert.deepEqual(fit.boundary.detail.pointed, POINTED_3);
    } finally {
      await codexAs(null);
    }
  });

  // (fails before: yes — X12 A's M8: a fork's brief, written over the pointer or kept from a summary written over it, said
  // it stood for every turn from the first, and its lead never said the pointer's turns were not in it)
  test("M8: a fork's brief over the pointer, or kept from a summary written over it, stands for the turns from its cut on, and keeps the pointer's turns to say", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    await say(id, "~compact ~aftercall three");
    await say(id, `four ${PAD} ~holds 50000`);
    const briefOf = async () => {
      const f = await json(`${at(id)}/fork`, { method: "POST", body: { atTurn: 4, strategy: "brief" } });
      const row = rows(String(f.chainId)).find((/** @type {any} */ c) => c.kind === "brief");
      return [row.from_turn, row.to_turn, row.detail.how === "kept", row.detail.pointed];
    };
    assert.deepEqual(await briefOf(), [3, 4, false, POINTED_3], "written over the pointer");
    const res = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "ours", method: "summary" } });
    assert.equal(res.status, 200, await res.clone().text());
    assert.deepEqual(await briefOf(), [3, 4, true, POINTED_3], "kept from the summary written over it");
  });

  // (fails before: yes — a Codex thread was never said to hold less than the chat: with its seed or its catch-up off it
  // went on without turns of the chat, and its compaction moved the copy past them all the same)
  test("T12: a Codex thread left without turns of the chat — its seed off, or its catch-up — moves nothing as it compacts, in a turn or asked", async () => {
    /** Codex's upstream with `acp` over its own settings. @param {Record<string, boolean>} acp */
    const codexWith = (acp) => codexAs((u) => ({ ...u, acp: { ...u.acp, ...acp } }));
    /** @param {string} id @param {string} name */
    const onModel = async (id, name) => {
      const set = await shim.api(`${at(id)}/settings`, { method: "PATCH", body: { patch: { model: { name } } } });
      assert.equal(set.status, 200, await set.clone().text());
    };
    /** Turn `n`'s mark of its agent's own compaction. @param {string} id @param {number} n */
    const markOf = (id, n) => /** @type {any} */ (shim.app.memory.archive).getTurns(id).find((/** @type {any} */ t) => t.n === n)?.meta?.ownCompaction;
    try {
      await codexWith({ seedHistory: false });
      const unseeded = await open("m-1");
      await say(unseeded, "one");
      await onModel(unseeded, "cx/gpt-6-astra");
      await say(unseeded, "~compact ~aftercall two", { carry: "plain" });
      await codexWith({ catchUp: false });
      const behind = await open("cx/gpt-6-astra");
      await say(behind, "one");
      await onModel(behind, "m-1");
      await say(behind, "two", { carry: "plain" });
      await onModel(behind, "cx/gpt-6-astra");
      await say(behind, "~compact ~aftercall three", { carry: "plain" });
      for (const [id, n] of /** @type {const} */ ([[unseeded, 2], [behind, 3]])) {
        assert.deepEqual([rows(id), markOf(id, n)?.left], [[], "partial"], `turn ${n}`);
        assert.deepEqual(held((await preview(id, "next")).current), [...Array(n).keys()].map((i) => i + 1), "the copy keeps every turn");
      }
      // Asked to compact its own way, the same thread: a row with no text, the copy as it was.
      const res = await shim.api(`${at(behind)}/compact`, { method: "POST", body: { way: "own" } });
      const done = await res.json();
      assert.equal(res.status, 200, JSON.stringify(done));
      assert.match(done.note, /its session held less than the whole chat, so Filament's copy keeps the turns as they were/);
      assert.deepEqual([done.compaction.detail.pointer, rows(behind).length, rows(behind)[0].summary_hash], [undefined, 1, null]);
      assert.deepEqual(held((await preview(behind, "next")).current), [1, 2, 3]);
    } finally {
      await codexAs(null);
    }
  });

  // (fails before: yes — the lead's H2: a Codex thread taken into a chat that had turns, by /resume or by a model that
  // names it, was never said to hold less than the chat: its compaction moved the copy past turns it never held)
  test("H2: a Codex thread taken in from elsewhere — by /resume, or by a turn that names it — moves nothing as it compacts", async () => {
    /** The newest turn's mark of its agent's own compaction. @param {string} id */
    const markOf = (id) => /** @type {any} */ (shim.app.memory.archive).getTurns(id).at(-1)?.meta?.ownCompaction;
    /** A thread of another chat's: its id as the chat's note shortens it. */
    const threadOf = async () => {
      const { notes } = await say(await open("cx/gpt-6-astra"), "elsewhere");
      const thread = /^codex: new Codex thread (\S+)$/.exec(notes.find((n) => n.startsWith("codex: new Codex thread")) || "")?.[1];
      assert.ok(thread, notes.join("\n"));
      return thread;
    };
    const attached = await open("cx/gpt-6-astra");
    await say(attached, "one");
    await say(attached, "two");
    await say(attached, `/resume ${await threadOf()}`);
    await say(attached, "~compact ~aftercall three");
    assert.deepEqual([rows(attached), markOf(attached)?.left], [[], "partial"], "/resume");
    const named = await open("cx/gpt-6-astra");
    await say(named, "one");
    await say(named, "two");
    const set = await shim.api(`${at(named)}/settings`, { method: "PATCH", body: { patch: { model: { name: `cx/gpt-6-astra#${await threadOf()}` } } } });
    assert.equal(set.status, 200, await set.clone().text());
    await say(named, "~compact ~aftercall three");
    assert.deepEqual([rows(named), markOf(named)?.left], [[], "partial"], "#id");
  });

  // (fails before: yes — a fork carried no pointer: its copy began at turn 1)
  test("T7: a fork before the turn it fell in has none; one at it or after carries it", async () => {
    const { id } = await twelve();
    /** The compactions of a fork at `atTurn`. @param {number} atTurn */
    const forked = async (atTurn) => {
      const f = await json(`${at(id)}/fork`, { method: "POST", body: { atTurn } });
      return rows(String(f.chainId)).filter((/** @type {any} */ c) => c.kind !== "fork");
    };
    assert.deepEqual(await forked(7), []);
    for (const n of [8, 10]) {
      const [p, ...more] = await forked(n);
      assert.deepEqual([more.length, p?.detail?.pointer, p?.detail?.during, p?.to_turn], [0, true, 8, 7], `at ${n}`);
    }
  });

  // The lead's reply to lt_bdb559f7 (P0): a move after an agent's own compaction that handed no summary over. The
  // session that holds what the pointer left out writes the summary (rule 1), weighed by the side it is for, not by
  // shrinking (2), standing for the pointer's turns too (3), by the one transfer order (4); where it cannot, the move
  // carries the pointer and says so once (5).
  /** The chat's model set to `name`, as the page's picker sets it. @param {string} id @param {string} name */
  const pick = async (id, name) => {
    const set = await shim.api(`${at(id)}/settings`, { method: "PATCH", body: { patch: { model: { name } } } });
    assert.equal(set.status, 200, await set.clone().text());
  };
  /** A message as the page sends it, its answer read whole. @param {string} id @param {string} content @param {any} [more] */
  const send = async (id, content, more = {}) => {
    const res = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: false, ...more } });
    const text = await res.text();
    return { status: res.status, text, body: /** @type {any} */ (/^\s*\{/.test(text) ? JSON.parse(text) : null) };
  };
  /** Codex compacts its own way between turns, handing no summary over: its pointer row, which names its thread. @param {string} id */
  const ownCompact = async (id) => {
    const res = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "own" } });
    assert.equal(res.status, 200, await res.clone().text());
    const head = rows(id).at(-1);
    assert.ok(head.detail.pointer && head.detail.session, JSON.stringify(head.detail));
    return head;
  };
  /** Settings › Experimental › Ask before a handoff, for one test. @param {boolean} on */
  const askHandoff = async (on) => {
    const set = await shim.api("/api/config/fields", { method: "PATCH", body: { set: { "experimental.askHandoff": on } } });
    assert.equal(set.status, 200, await set.clone().text());
  };
  const SEALED_2 = "turns 1–2 stay sealed in Codex's session and can only be recalled";
  /** The lead a summary of Filament's says over turns `from`–`to`. @param {number} from @param {number} to */
  const leadOver = (from, to) => `user:[Filament compacted turns ${from}–${to} into the summary below. Carry on from it where the conversation stands, without recapping it.]`;

  // (fails before: yes — the move offered no handoff over an empty window, and the loop read the pointer's line alone:
  // turns 1–2 were in no copy any reader had)
  test("pmove 1, Ask on: Codex compacted its own way with no summary and no turn since; the move to the loop's card recommends Codex's summary of the turns only its session holds — pressed, it lands over the pointer for turns 1–2, and the loop's first request opens with it", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    const pointer = await ownCompact(id);
    const key = ownCompactionKey(pointer);
    await pick(id, "m-1");
    const asked = await send(id, "three");
    assert.equal(asked.status, 409, asked.text);
    const q = asked.body.switchQuestion;
    assert.deepEqual([q.handoff?.way, q.handoff?.holds, q.suggested, q.sealed], ["self", true, "handoff", SEALED_2]);
    assert.match(asked.body.error, /Codex can write a summary of it first, the turns only its session holds among them, for m-1 to start from\. Without it, m-1 reads only the turns since: turns 1–2 stay sealed in Codex's session and can only be recalled\./);
    const made = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "self", by: "last" } });
    const done = await made.json();
    assert.equal(made.status, 200, JSON.stringify(done));
    assert.deepEqual([done.compaction.method, done.compaction.fromTurn, done.compaction.toTurn, done.compaction.detail.pointed], ["summary", 1, 2, undefined]);
    assert.match(done.note, /turns 1–2 summarized on request by cx\/gpt-6-astra, the agent itself, in a fork of its session, the turns its own compaction handed no summary of among them/);
    // Asked within the room the loop has for it; written from what only Codex's thread held.
    assert.match(prompts().at(-1), /Keep it within about [\d,]+ tokens: the model it is for has room for that much\./);
    // The pointer stays as history, one row of its compaction, as its key tells it (X14a).
    assert.deepEqual(rows(id).map((/** @type {any} */ c) => [c.id, c.method]), [[pointer.id, "own"], [done.compaction.id, "summary"]]);
    assert.equal(ownCompactionKey(rows(id)[0]), key);
    const first = shown((await preview(id, "three")).current.prompt.messages[0]);
    assert.ok(first.startsWith(`${leadOver(1, 2)}\n`), first);
    // (The fake thread holds turns 1–2 only inside its own compaction.)
    assert.match(first, /The thread heard: \[compacted: one and the words around them/);
    assert.doesNotMatch(first, /not in this copy/, "no lead says the turns are gone");
    const asked1 = up.received.length;
    const sent = await send(id, "three", { sendAsIs: true });
    assert.equal(sent.status, 200, sent.text);
    const req = up.received.slice(asked1).find((c) => Array.isArray(c.body?.messages));
    assert.ok(shown(req?.body.messages[0]).startsWith(leadOver(1, 2)), JSON.stringify(req?.body.messages[0]).slice(0, 300));
  });

  // (fails before: yes — with Ask before a handoff off, nothing was taken: the loop read the pointer's line alone)
  test("pmove 2, Ask off: the move takes Codex's summary by itself, one paid summary, and says so", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    await ownCompact(id);
    await pick(id, "m-1");
    await askHandoff(false);
    try {
      const { notes } = await say(id, "three");
      assert.ok(notes.includes("compose: asked: the switch to m-1 went from a summary by Codex, as its card recommends: Settings › Experimental › Ask before a handoff is off"), notes.join("\n"));
      assert.ok(!notes.some((n) => n.includes("stay sealed")), notes.join("\n"));
      assert.deepEqual(rows(id).map((/** @type {any} */ c) => [c.method, c.from_turn, c.to_turn]), [["own", 1, 2], ["summary", 1, 2]]);
    } finally {
      await askHandoff(true);
    }
  });

  // (fails before: yes — a summary written over the pointer stood for the turns since alone, its lead saying turns 1–2
  // were not in the copy, though the session that wrote it held them)
  test("pmove 3: two turns since on the same thread: the summary stands for turns 1–4; a rewind of turn 4 brings the pointer back, and its undo the summary", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    await ownCompact(id);
    for (const w of ["three", "four"]) await say(id, `${w} ${PAD}`);
    await pick(id, "m-1");
    const asked = await send(id, "five");
    assert.equal(asked.status, 409, asked.text);
    assert.deepEqual([asked.body.switchQuestion.handoff?.holds, asked.body.switchQuestion.suggested], [true, "handoff"]);
    const made = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "self", by: "last" } });
    const done = await made.json();
    assert.equal(made.status, 200, JSON.stringify(done));
    assert.deepEqual([done.compaction.fromTurn, done.compaction.toTurn, done.compaction.detail.pointed], [1, 4, undefined]);
    const firstOf = async () => shown((await preview(id, "five")).current.prompt.messages[0]);
    assert.ok((await firstOf()).startsWith(`${leadOver(1, 4)}\n`), await firstOf());
    assert.equal((await shim.api(`${at(id)}/rewind`, { method: "POST", body: { turn: 4, what: "conversation" } })).status, 200);
    assert.ok((await firstOf()).startsWith("user:[Codex compacted its own context and handed Filament no summary: turns 1–2 are not in this copy."), await firstOf());
    assert.equal((await shim.api(`${at(id)}/rewind/undo`, { method: "POST" })).status, 200);
    assert.ok((await firstOf()).startsWith(`${leadOver(1, 4)}\n`), await firstOf());
    // Undo takes the summary away: the pointer is the head again.
    assert.equal((await shim.api(`${at(id)}/compactions/${done.compaction.id}/undo`, { method: "POST" })).status, 200);
    assert.ok((await firstOf()).startsWith("user:[Codex compacted its own context and handed Filament no summary: turns 1–2 are not in this copy."), await firstOf());
  });

  // (fails before: yes — the move said nothing of the turns it left in Codex's session)
  test("pmove 4: a fresh Codex thread seeded after the pointer holds its line alone: no handoff of those turns; the move carries the pointer and its turn says so once", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    const pointer = await ownCompact(id);
    await say(id, "/new");
    const three = await say(id, "three");
    assert.ok(three.notes.some((n) => /^codex: new Codex thread/.test(n)), three.notes.join("\n"));
    await pick(id, "m-1");
    const { notes } = await say(id, "four");
    // (A turn's record keeps each of its notes twice: `changes` is taken from `priorChanges` as the turn ends.)
    assert.deepEqual([...new Set(notes.filter((n) => n.includes("stay sealed")))], [`compose: agent: the chat moved from Codex, and no summary was written of what an agent's own compaction left out of Filament's copy: ${SEALED_2}`]);
    assert.deepEqual(rows(id).map((/** @type {any} */ c) => c.id), [pointer.id], "nothing written over the pointer");
    const five = await say(id, "five");
    assert.ok(!five.notes.some((n) => n.includes("stay sealed")), "said once");
  });

  // (fails before: yes — the same: Cursor's summary failed, and nothing said what the move left behind)
  test("pmove 5: Cursor compacted with no summary in a turn; its summary fails: struck, the next way taken, and the move says what stays in Cursor's session", async () => {
    const id = await open("cu/composer-2.5");
    await say(id, "one");
    await say(id, "~compact ~nextfails two");
    const [pointer, ...more] = rows(id);
    assert.deepEqual([more.length, pointer.detail.pointer, pointer.detail.upstream, !!pointer.detail.session], [0, true, "cu", true]);
    await pick(id, "m-1");
    const asked = await send(id, "three");
    assert.equal(asked.status, 409, asked.text);
    const q = asked.body.switchQuestion;
    assert.deepEqual([q.handoff?.way, q.handoff?.holds, q.suggested, q.sealed], ["self", true, "handoff", "turn 1 stays sealed in Cursor's session and can only be recalled"]);
    await askHandoff(false);
    try {
      const { notes } = await say(id, "three");
      assert.ok(notes.includes("compose: asked: a summary by Cursor first could not be made (the agent (cu/composer-2.5) failed: model overloaded)"), notes.join("\n"));
      assert.ok(notes.includes("compose: asked: the switch to m-1 went as the chat stands, as its card recommends: Settings › Experimental › Ask before a handoff is off"), notes.join("\n"));
      assert.deepEqual([...new Set(notes.filter((n) => n.includes("stays sealed")))], ["compose: agent: the chat moved from Cursor, and no summary was written of what an agent's own compaction left out of Filament's copy: turn 1 stays sealed in Cursor's session and can only be recalled"]);
      assert.deepEqual(rows(id).map((/** @type {any} */ c) => c.id), [pointer.id]);
      // (fails before: no — a guard the mutation pass asked for) Back on Cursor, in the session that holds turn 1: nothing
      // is said to stay sealed.
      await pick(id, "cu/composer-2.5");
      const back = await say(id, "four");
      assert.ok(!back.notes.some((n) => /stays? sealed/.test(n)), back.notes.join("\n"));
    } finally {
      await askHandoff(true);
    }
  });

  // (fails before: yes — the fresh thread's pointer named turns 1–5 as its own, and its summary stood for them all with
  // no word that turns 1–2 were never in that thread: the decision of turn 1 was lost — the P0 review of 12-18, R-1)
  test("pmove 6: a fresh Codex thread that compacts its own way holds only the turns since it started: its summary stands for those, and turns 1–2 are still said to be out of the copy", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    const first = await ownCompact(id);
    await say(id, "/new");
    for (const w of ["three", "four"]) await say(id, `${w} ${PAD}`);
    const second = await ownCompact(id);
    assert.notEqual(second.detail.session, first.detail.session);
    const before = { by: first.detail.by, from: 1, to: 2 };
    assert.deepEqual([second.from_turn, second.to_turn, second.detail.pointed], [3, 5, before]);
    const line = shown((await preview(id, "five")).current.prompt.messages[0]);
    assert.ok(line.startsWith("user:[Codex compacted its own context and handed Filament no summary: turns 1–5 are not in this copy."), line);
    await pick(id, "m-1");
    const asked = await send(id, "five");
    assert.equal(asked.status, 409, asked.text);
    const q = asked.body.switchQuestion;
    assert.deepEqual([q.handoff?.holds, q.suggested, q.sealed], [true, "handoff", "turns 1–5 stay sealed in Codex's session and can only be recalled"]);
    const made = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "self", by: "last" } });
    const done = await made.json();
    assert.equal(made.status, 200, JSON.stringify(done));
    assert.deepEqual([done.compaction.fromTurn, done.compaction.toTurn, done.compaction.detail.pointed], [3, 5, before]);
    const lead = shown((await preview(id, "five")).current.prompt.messages[0]);
    assert.ok(lead.startsWith(`${leadOver(3, 5)}\n[Of the turns before it, turns 1–2 are not in this copy: `), lead);
  });

  // (fails before: no — a guard the mutation pass asked for: no test compacted the same thread twice)
  test("pmove 6b: the thread that compacted its own way compacts again: its row stands for every turn it holds, from turn 1", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    const first = await ownCompact(id);
    for (const w of ["three", "four"]) await say(id, `${w} ${PAD}`);
    const second = await ownCompact(id);
    assert.equal(second.detail.session, first.detail.session);
    assert.deepEqual([second.from_turn, second.to_turn, second.detail.pointed], [1, 4, undefined]);
  });

  // (fails before: yes — the P0 review of 12-18, R-2: a move made while Codex's turn ran refused Codex's own summary, as
  // its session held the unanswered message too, though it alone held turns 1–2: the move carried the pointer)
  test("pmove 7, Ask off: a move made while a Codex turn runs, after Codex compacted its own way: Codex writes the summary of the turns only its session holds, the unanswered message left out, and that message goes on whole after it", async () => {
    const id = await open("cx/gpt-6-astra");
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    const pointer = await ownCompact(id);
    await askHandoff(false);
    try {
      const switchOf = async () => (await json(`${at(id)}/switch`)).switch;
      const going = shim.api(`${at(id)}/turns`, { method: "POST", body: { content: "~steer three", stream: false } });
      await until(async () => (await switchOf())?.on?.upstream === "cx" || null, "Codex's turn running");
      const asked1 = up.received.length;
      await pick(id, "m-1");
      await until(async () => (await switchOf())?.pending || null, "the move waiting for Codex's next step");
      writeFileSync(join(ticks, "tick"), "");
      const r = await going;
      assert.equal(r.status, 200, await r.clone().text());
      const archive = /** @type {any} */ (shim.app.memory.archive);
      const on = await until(() => archive.turnBodies(id).find((/** @type {any} */ t) => t.meta?.by === "switch" && t.finished) || null, "the turn on m-1");
      const [, made, ...more] = rows(id);
      assert.deepEqual([rows(id)[0].id, made?.method, made?.from_turn, made?.to_turn, made?.detail?.pointed, more.length], [pointer.id, "summary", 1, 2, undefined, 0]);
      // Codex was told to leave the message it had not answered out of its summary.
      assert.match(prompts().at(-1), /The person's newest message and the work done on it so far go on after your summary as they are: leave them out entirely/);
      const req = up.received.slice(asked1).find((c) => Array.isArray(c.body?.messages) && c.body.messages.some((/** @type {any} */ m) => JSON.stringify(m).includes("~steer three")));
      const sent = (req?.body.messages || []).map(shown);
      assert.ok(sent[0]?.startsWith(leadOver(1, 2)), JSON.stringify(sent).slice(0, 400));
      assert.ok(sent.at(-1)?.includes("~steer three"), "the unanswered message goes on whole after it");
      assert.equal(on.model, "m-1");
    } finally {
      await askHandoff(true);
    }
  });

  // (fails before: yes — the P0 review of 12-18, R-5: the room Codex's summary may take was weighed with an empty
  // message, so a long one took the summary's room past the line)
  test("pmove 8, Ask off: the room Codex's summary of what only its session holds may take is weighed with the message the move is for", async () => {
    /** The room Codex is told its summary has, where a move to m-1 is for `message`. @param {string} message */
    const roomFor = async (message) => {
      const id = await open("cx/gpt-6-astra");
      for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
      await ownCompact(id);
      const line = await shim.api(`${at(id)}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { thresholdPercent: 20 } } } } });
      assert.equal(line.status, 200, await line.clone().text());
      await pick(id, "m-1");
      await say(id, message);
      assert.deepEqual(rows(id).map((/** @type {any} */ c) => c.method), ["own", "summary"]);
      return Number(/Keep it within about ([\d,]+) tokens/.exec(prompts().at(-1))?.[1].replace(/,/g, ""));
    };
    await askHandoff(false);
    try {
      const small = await roomFor("three");
      const long = `three ${"word ".repeat(4000)}`;
      const big = await roomFor(long);
      // Weighed as the chat's calibration weighs it, which earlier turns may have moved: before, it took nothing off.
      assert.ok(big > 0 && small - big >= estimateTokens(long) / 2, `${small} → ${big}`);
    } finally {
      await askHandoff(true);
    }
  });

  // (fails before: no — a guard the mutation pass asked for: the card's Compact and send was not held to it)
  test("pmove 8b, Ask on: the card's Compact and send weighs the room of Codex's summary with the message it sends", async () => {
    /** The room Codex is told its summary has, where the card's press sends `message` to m-1. @param {string} message */
    const roomFor = async (message) => {
      const id = await open("cx/gpt-6-astra");
      for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
      await ownCompact(id);
      const line = await shim.api(`${at(id)}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { thresholdPercent: 20 } } } } });
      assert.equal(line.status, 200, await line.clone().text());
      await pick(id, "m-1");
      const asked = await send(id, message);
      assert.equal(asked.status, 409, asked.text);
      const made = await shim.api(`${at(id)}/compact`, { method: "POST", body: { way: "self", by: "last", sending: true, message: [{ type: "text", text: message }] } });
      assert.equal(made.status, 200, await made.clone().text());
      return Number(/Keep it within about ([\d,]+) tokens/.exec(prompts().at(-1))?.[1].replace(/,/g, ""));
    };
    const small = await roomFor("three");
    const long = `three ${"word ".repeat(4000)}`;
    const big = await roomFor(long);
    assert.ok(big > 0 && small - big >= estimateTokens(long) / 2, `${small} → ${big}`);
  });

  // (fails before: no — a guard the mutation pass asked for: no card was asked for a message that took the room)
  test("pmove 8c, Ask on: a message that leaves no room under the side's line for Codex's summary: the card offers none, into the loop or another agent", async () => {
    /** The handoff the card offers for a move to `to` with `message`. @param {string} to @param {string} message */
    const offered = async (to, message) => {
      const id = await open("cx/gpt-6-astra");
      for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
      await ownCompact(id);
      const line = await shim.api(`${at(id)}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { thresholdPercent: 20 } } } } });
      assert.equal(line.status, 200, await line.clone().text());
      await pick(id, to);
      const asked = await send(id, message);
      return asked.body?.switchQuestion?.handoff ?? null;
    };
    const long = `three ${"word ".repeat(50000)}`;
    // Cursor's window as m-1's, so its line is where m-1's is.
    await upstreamAs("cu", (u) => ({ ...u, pricing: { "composer-2.5": { input: 1, output: 1, contextTokens: 200000 } } }));
    try {
      for (const to of ["m-1", "cu/composer-2.5"]) {
        assert.equal((await offered(to, "three"))?.holds, true, to);
        assert.equal(await offered(to, long), null, to);
      }
    } finally {
      await upstreamAs("cu", null);
    }
  });

  /** Every turn and compaction of the chat came `minutes` earlier: its cache by the clock. @param {string} id @param {number} minutes */
  const age = (id, minutes) => {
    const db = /** @type {any} */ (shim.app.memory.archive).db;
    db.prepare("UPDATE turns SET started_at = started_at - ?, ended_at = ended_at - ? WHERE chain_id = ?").run(minutes * 60_000, minutes * 60_000, id);
    db.prepare("UPDATE compactions SET created_at = created_at - ? WHERE chain_id = ?").run(minutes * 60_000, id);
  };
  /** The thread each of Codex's turns went to, oldest first. */
  const threads = () =>
    (existsSync(heard) ? readFileSync(heard, "utf8") : "").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.method === "turn/start").map((c) => String(c.params?.threadId || ""));
  /** Settings › Experimental › Ask before compacting, for one test. @param {boolean} on */
  const askCompaction = async (on) => {
    const set = await shim.api("/api/config/fields", { method: "PATCH", body: { set: { "experimental.askCompaction": on } } });
    assert.equal(set.status, 200, await set.clone().text());
  };
  /** A Codex chat whose two turns Codex compacted its own way with no summary, and two turns since: its thread.
   *  `instantTokens`, its instant line, where not the default. @param {number} [instantTokens] */
  const sealedChat = async (instantTokens) => {
    const compaction = { model: "m-1", ...(instantTokens ? { instantTokens } : {}) };
    const id = String((await json("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cx/gpt-6-astra", preset: "plain", settings: { context: { compaction } } } })).id);
    for (const w of ["one", "two"]) await say(id, `${w} ${PAD}`);
    await ownCompact(id);
    await say(id, `three ${PAD}`);
    await say(id, `four ${PAD}`);
    return { id, thread: threads().at(-1) };
  };

  // (fails before: yes — the P0 handoff's nativeguard: its cache cold, the message started a fresh thread from Filament's
  // copy, whose head is Codex's pointer, and what Codex's thread kept of turns 1–2 was lost)
  test("cold after Codex compacted its own way with no summary: the message goes on in Codex's thread, which keeps what the copy has only a pointer to", async () => {
    // Codex's thread holds 40,000 tokens and the turns since weigh past the chat's instant line: room made on the copy
    // would leave it smaller, so the question asks.
    const { id, thread } = await sealedChat(500);
    await say(id, "held ~holds 40000");
    age(id, 61);
    const asked = await send(id, "five");
    const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion ?? null;
    assert.deepEqual([asked.status, q?.why, q?.fresh, q?.sealed], [409, "cold", undefined, true], asked.text);
    await askCompaction(false);
    try {
      const { notes } = await say(id, "five");
      assert.ok(notes.includes("compose: asked: the session went on as it stands after its cache went cold: it holds turns Filament's copy has only a pointer to, which a fresh session would lose, as its card recommends: Settings › Experimental › Ask before compacting is off"), notes.join("\n"));
      assert.equal(threads().at(-1), thread, "the same thread");
    } finally {
      await askCompaction(true);
    }
  });

  // (fails before: yes — the P0 handoff's nativeguard and the owner's (b) of 12-20: back on Codex after its cache went
  // cold, the switch started a fresh thread from the copy's pointer)
  test("back on Codex after its cache went cold, its thread holding turns the copy has only a pointer to: the switch goes on in that thread", async () => {
    // The turn Codex misses weighs past the chat's instant line too: a session that holds no pointer's turns would start fresh.
    const { id, thread } = await sealedChat(500);
    await pick(id, "m-1");
    assert.equal((await send(id, `on the loop ${PAD}`, { sendAsIs: true })).status, 200);
    age(id, 61);
    await pick(id, "cx/gpt-6-astra");
    const next = /** @type {any} */ (await json(`${at(id)}/switch/next`)).move;
    assert.equal(next?.way, "resume", JSON.stringify(next));
    const back = await send(id, "back on Codex", { sendAsIs: true });
    assert.equal(back.status, 200, back.text);
    assert.equal(threads().at(-1), thread, "the same thread");
  });

  // (fails before: yes — the P0 handoff's nativeguard: a thread Codex could not resume was replaced by one seeded from the
  // copy's pointer, with nothing said of what it lost)
  test("Codex cannot resume its thread after compacting its own way with no summary: the new thread starts from the copy, and the turn says what it lacks", async () => {
    const { id, thread } = await sealedChat();
    await codexAs((u) => ({ ...u, acp: { ...u.acp, env: { ...u.acp.env, FAKE_CODEX_RESUME_FAIL: "1" } } }));
    // Its app-server let go of, as a restart of Filament's would: the next turn opens the thread again.
    shim.app.codex.letGo("cx");
    try {
      const { notes } = await say(id, "five");
      assert.notEqual(threads().at(-1), thread, "a new thread");
      assert.ok(notes.some((n) => /codex: could not resume thread .*; starting a new one/.test(n)), notes.join("\n"));
      assert.ok(notes.some((n) => n.includes("the new thread starts from Filament's copy, which begins where Codex compacted its own context and handed no summary over: the turns before it are not in the new thread (the archive keeps them whole)")), notes.join("\n"));
    } finally {
      await codexAs(null);
    }
  });
});

describe("A6: a session that holds less than the whole chat", () => {
  // (fails before: yes — only a summary of such a session was said for it: one that handed none over read as the
  // chat's, and its cut would have moved the copy past turns the session never held)
  test("its compaction is said for it, a summary handed over or none; the run keeps why, and the cut, and writes nothing for the copy", () => {
    /** @type {any[]} */
    const events = [];
    const read = createUpdateReader({ out: { tools: [] }, conv: { partial: true }, turn: {}, onEvent: (/** @type {any} */ e) => events.push(e), notes: [] });
    read({ sessionUpdate: "compaction_update", compactionId: "k1", status: "completed" });
    assert.deepEqual(events.filter((e) => e.type === "compaction").map((e) => [e.state, e.partial]), [["completed", true]]);
    const run = createAgentRun({ publish: () => {}, sink: { breakBlock: () => 0 }, now: () => 1000 });
    run.take({ type: "tool", id: "c1", title: "ls", kind: "execute", status: "pending", rawInput: { command: "ls" } });
    run.take({ type: "tool", id: "c1", terminalOutput: { output: "a" }, status: "completed" });
    run.take({ type: "compaction", id: "k1", state: "completed", partial: true });
    const own = run.archive();
    assert.deepEqual([own.compacted, own.left, own.cut?.cutAfter], [null, "partial", "c1"]);
  });
});

describe("an update over marks written before the copy followed them (A9, I4)", () => {
  const CODEX = join(FIXTURES, "fake-codex-app-server.mjs");
  let root = "";
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-own-marks-"));
    up = await fakeUpstream(() => anthropicReply("Loop here.", { model: "m-1", usage: { input_tokens: 10, output_tokens: 5 } }));
  });
  after(async () => {
    await up.close();
    await removeDirs(root);
  });
  /** @param {any} cfg */
  const configure = (cfg) => {
    cfg.upstreams = [
      { id: "cx", name: "Codex", type: "codex", acp: { command: NODE, args: [CODEX], env: { CODEX_HOME: join(root, "codex-home") }, cwdDefault: root, permissions: "allow-all" } },
      { id: "ac", name: "Gemini (agent via ACP)", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_SESSION_CAPS: "resume,close" }, cwdDefault: root, permissions: "allow-all", hints: false } },
      { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "m-1": { input: 1, output: 1, contextTokens: 200000 } } },
    ];
    cfg.routes = [
      { match: "cx/*", upstream: "cx", upstreamModel: "{1}", enabled: true },
      { match: "ac/*", upstream: "ac", upstreamModel: "{1}", enabled: true },
      { match: "m-1", upstream: "m", upstreamModel: "{model}", enabled: true },
    ];
    cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
  };
  const PAD = "and the words around them ".repeat(300).trim();
  /** The probe over a data folder: its exit and what it said. @param {string} dataDir */
  const probe = (dataDir) => {
    const r = spawnSync(NODE, [fileURLToPath(new URL("../scripts/own-marks-probe.mjs", import.meta.url)), "--data-dir", dataDir, "--scratch", root], { encoding: "utf8" });
    return { status: r.status, out: r.stdout, err: r.stderr };
  };

  // (fails before: yes — the owner's find of 12-16: after the update, the gauge read 1.5M for a Codex chat once its
  // model was set to another, before any send; the marks moved nothing)
  test("adopted once at the first read after the update, before any send — the preview with the model changed weighs the copy from the newest mark; the probe says it of the folder first, writing nothing there; in doubt nothing", async () => {
    let shim = await startApp({ configure, keep: true });
    const { dataDir } = shim;
    /** @param {string} path @param {any} [init] */
    const json = async (path, init) => (await shim.api(path, init)).json();
    /** @param {string} id */
    const at = (id) => `/api/sessions/${encodeURIComponent(id)}`;
    const open = async (model = "cx/gpt-6-astra") => String((await json("/api/sessions", { method: "POST", body: { cwd: root, model, preset: "plain", settings: { context: { compaction: { model: "m-1" } } } } })).id);
    /** @param {string} id @param {string[]} words */
    const talk = async (id, words) => {
      for (const w of words) {
        const r = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content: `${w} ${PAD}`, stream: false } });
        assert.equal(r.status, 200, await r.clone().text());
      }
    };
    /** Marks as a build before this one wrote them: who compacted, and that it handed no summary over. @param {string} id @param {number[]} ns */
    const marked = (id, ns, by = "Codex") => {
      const a = /** @type {any} */ (shim.app.memory.archive);
      for (const t of a.turnBodies(id)) if (ns.includes(t.n)) a.mergeTurnMeta(t.turnId, { ownCompaction: { by, left: "unsaid" } });
    };
    // Turn 3, the adopted mark's, loads a skill with Filament's tool.
    const adopted = await open();
    await talk(adopted, ["one", "two", `three ~mcpcall skill ${JSON.stringify({ name: "filament-setup" })}`, "four", "five"]);
    marked(adopted, [2, 3]);
    // When each of its turns ran, for Codex's record of its thread (D1).
    const ran = /** @type {any} */ (shim.app.memory.archive).turnBodies(adopted).map((/** @type {any} */ t) => ({ startedAt: Number(t.startedAt), endedAt: Number(t.endedAt), words: textOfMessage(t.user) }));
    const summarized = await open();
    await talk(summarized, ["one", "two", "three", "four ~holds 50000"]);
    marked(summarized, [2]);
    const done = await shim.api(`${at(summarized)}/compact`, { method: "POST", body: { way: "ours", method: "summary" } });
    assert.equal(done.status, 200, await done.clone().text());
    const none = await open();
    await talk(none, ["one", "two"]);
    const gone = await open();
    await talk(gone, ["one", "two", "three"]);
    marked(gone, [2]);
    // An ACP agent's mark: a fall in what it held that Filament only took for a compaction left the same one.
    const acp = await open("ac/gemini-3");
    await talk(acp, ["one", "two", "three"]);
    marked(acp, [2], "Gemini");
    // A Filament that runs on the folder: the probe refuses it.
    const held = probe(dataDir);
    assert.deepEqual([held.status, /refusing: a Filament holds/.test(held.err)], [2, true], held.err);
    await shim.stop();
    // The thread Codex held for one chat let go of, as a bridge that lost its map would have it.
    const state = join(dataDir, "codex-sessions.json");
    const j = JSON.parse(readFileSync(state, "utf8"));
    const before = Object.keys(j.conversations).length;
    for (const [k, c] of Object.entries(j.conversations)) if (conversationKey("cx", String(/** @type {any} */ (c).cwd), [], `chain:${gone}`) === k) delete j.conversations[k];
    assert.equal(Object.keys(j.conversations).length, before - 1, "the chat's thread found in the map");
    writeFileSync(state, JSON.stringify(j));
    // Codex's record of the adopted chat's thread: it was given every turn, compacted in turn 3 after a call, and runs the
    // turn to come. (fails before: yes — the lead's H5: no record was read)
    const conv = /** @type {any} */ (Object.entries(j.conversations).find(([k, c]) => conversationKey("cx", String(/** @type {any} */ (c).cwd), [], `chain:${adopted}`) === k)?.[1]);
    const record = rollout(String(conv.sessionId), { originator: "filament", step: 0 });
    ran.forEach((t, i) => {
      record.when(t.startedAt + 1).ask(t.words).think();
      if (i === 2) record.exec("c3", "ls").out("c3", "ok").compact("", { alone: false });
      record.say(`answer ${i + 1}`, "final_answer").done();
    });
    record.when(ran.at(-1).endedAt + 1000).ask("six").say("Echo: six", "final_answer").done();
    const day = join(root, "codex-home", "sessions", "2026", "12", "17");
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, `rollout-2026-12-17T08-00-00-${record.id}.jsonl`), record.text());

    const archiveFile = join(dataDir, "memory", "archive.db");
    const was = readFileSync(archiveFile);
    const p = probe(dataDir);
    assert.equal(p.status, 0, p.err);
    assert.deepEqual(readFileSync(archiveFile), was, "the probe wrote nothing in the folder");
    const said = p.out;
    assert.match(said, new RegExp(`${adopted}: 2 marks[^\\n]*\\n  decided: adopted turn 3\\n  before:  head none, from turn 1, 5 turns[^\\n]*\\n  after:   head pointer by Codex, from turn 3, 3 turns`), said);
    assert.match(said, new RegExp(`${summarized}: 1 mark[^\\n]*\\n  decided: left, turn 2: Filament compacted the chat since turn 2 began`), said);
    assert.match(said, new RegExp(`${gone}: 1 mark[^\\n]*\\n  decided: left, turn 2: the agent no longer holds the session it compacted in turn 2`), said);
    assert.match(said, new RegExp(`${acp}: 1 mark[^\\n]*\\n  decided: left, turn 2: the mark in turn 2 may be of a fall in what the agent held`), said);
    assert.ok(!said.includes(none), said);
    assert.match(said, /4 chats: 1 adopted, 3 left as they were, 0 with no such mark, 0 decided before/);

    shim = await startApp({ configure, dataDir, keep: true });
    try {
      // (fails before: yes — the lead's M6: a turn that ran as the chat was first read named no agent yet, and that was
      // kept as why nothing was adopted) Nothing is decided until it ends; then the mark is.
      const store = /** @type {any} */ (shim.app.memory.archive);
      const { turnId: runs } = store.beginTurn(adopted, { requestId: "m6", userMessage: { role: "user", content: [{ type: "text", text: "six" }] }, running: true });
      await json(`${at(adopted)}/compose?dry=1`);
      assert.deepEqual([store.getChain(adopted).meta.ownMarkUpgrade, store.getCompactions(adopted).length], [undefined, 0]);
      store.finishTurn(runs, { finalMessage: { role: "assistant", content: [{ type: "text", text: "Echo: six" }] } });
      store.mergeTurnMeta(runs, { facts: { upstream: "cx" } });
      // The record of its thread is read as the chat is next read, and decided once it lands: its row goes to the page.
      /** @type {any[]} */
      const landed = [];
      const off = shim.app.events.subscribe("*", (/** @type {any} */ p) => void (p?.type === "compaction-landed" && landed.push(p)));
      try {
        await json(`${at(adopted)}/compose?dry=1`);
        await until(() => store.getChain(adopted).meta.ownMarkUpgrade != null, "the record of its thread read");
      } finally {
        off();
      }
      assert.deepEqual(landed.map((p) => [p.boundary?.type, p.boundary?.id, p.boundary?.afterTurn]), [["compaction", store.getChain(adopted).meta.ownMarkUpgrade.row, 3]]);
      // The model changed before any send: what the gauge shows is the copy from the newest mark, turn 3 whole.
      const set = await shim.api(`${at(adopted)}/settings`, { method: "PATCH", body: { patch: { model: { name: "m-1" } } } });
      assert.equal(set.status, 200, await set.clone().text());
      const pv = (await json(`${at(adopted)}/compose?dry=1`)).current;
      assert.deepEqual([pv.perTurn.map((/** @type {any} */ t) => t.n), pv.head?.pointer, pv.head?.during], [[3, 4, 5, 6], true, 3]);
      // (the lead's X12 D4) The range it holds, for chats context and the cards.
      assert.equal(pv.range, "turns 3–6, since Codex compacted its own context during turn 3; turns 1–2 are in the archive");
      // Recall names the turns before it alone: where in turn 3 Codex compacted is not known, and the copy keeps it whole.
      const lead = JSON.stringify((await json(`${at(adopted)}/compose?dry=1&prompt=1&text=next`)).current.prompt.messages[0].content);
      assert.match(lead, /Any of turns 1–2 comes back word for word with filament_recall/, lead);
      const a = /** @type {any} */ (shim.app.memory.archive);
      const rowsOf = (/** @type {string} */ id) => a.getCompactions(id);
      const [row, ...more] = rowsOf(adopted);
      assert.deepEqual([more.length, row.from_turn, row.to_turn, row.detail.during, row.detail.cutAfter, row.detail.pointer], [0, 1, 2, 3, null, true]);
      // Turn 3 is the copy's whole: the skill it loaded is no block's to name.
      assert.equal(row.detail.attached, undefined, JSON.stringify(row.detail.attached));
      const metaOf = (/** @type {string} */ id) => a.getChain(id).meta.ownMarkUpgrade;
      assert.deepEqual(metaOf(adopted), { turn: 3, adopted: true, row: row.id });
      await json(`${at(summarized)}/compose?dry=1`);
      await json(`${at(gone)}/compose?dry=1`);
      await json(`${at(none)}/compose?dry=1`);
      await json(`${at(acp)}/compose?dry=1`);
      assert.deepEqual(metaOf(summarized), { turn: 2, adopted: false, why: "Filament compacted the chat since turn 2 began" });
      assert.deepEqual(metaOf(gone), { turn: 2, adopted: false, why: "the agent no longer holds the session it compacted in turn 2" });
      assert.match(metaOf(acp)?.why || "", /^the mark in turn 2 may be of a fall in what the agent held/);
      assert.equal(rowsOf(acp).length, 0);
      assert.equal(metaOf(none), undefined, "nothing to decide: nothing kept");
      assert.equal(rowsOf(gone).length, 0);
      await json(`${at(adopted)}/compose?dry=1`);
      assert.equal(rowsOf(adopted).length, 1, "once");
      const forked = await shim.api(`${at(adopted)}/fork`, { method: "POST", body: { atTurn: 5 } });
      assert.equal(forked.status, 200, await forked.clone().text());
      const { chainId: fork } = await forked.json();
      // (fails before: no — a guard the lead's map asked for: a fork keeps no decision of its chat's) A fork carries the
      // pointer its chat adopted, and its own first read adopts no second.
      await json(`${at(fork)}/compose?dry=1`);
      assert.deepEqual(metaOf(fork), { turn: 3, adopted: false, why: "Filament's copy of the chat moved since turn 3 began" });
      assert.deepEqual(rowsOf(fork).map((/** @type {any} */ r) => [r.method, r.from_turn, r.to_turn, r.detail?.pointer]), [["own", 1, 2, true]]);
    } finally {
      await shim.stop();
    }
    // The next start: what was decided stands, and nothing is weighed again.
    shim = await startApp({ configure, dataDir });
    try {
      await json(`${at(adopted)}/compose?dry=1`);
      await json(`${at(gone)}/compose?dry=1`);
      const a = /** @type {any} */ (shim.app.memory.archive);
      assert.deepEqual([a.getCompactions(adopted).length, a.getChain(adopted).meta.ownMarkUpgrade?.adopted, a.getChain(gone).meta.ownMarkUpgrade?.why], [1, true, "the agent no longer holds the session it compacted in turn 2"]);
    } finally {
      await shim.stop();
    }
  });
});

// The lead's letter on pmove: restarts come with every update, and Codex's thread still holds what it sealed after one.
describe("after a restart cut the turn Codex compacted its own context in", () => {
  const CODEX = join(FIXTURES, "fake-codex-app-server.mjs");
  const PAD = "and the words around them ".repeat(300).trim();
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-own-pointer-restart-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: projDir, stdio: "ignore" });
    git("init", "-q");
    git("add", ".");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init");
    up = await fakeUpstream(() => anthropicReply("Loop here.", { model: "m-1", usage: { input_tokens: 10, output_tokens: 5 } }));
  });
  after(async () => {
    await up.close();
    await removeDirs(root);
  });
  /** @param {any} cfg */
  const configure = (cfg) => {
    cfg.upstreams = [
      { id: "cx", name: "Codex", type: "codex", acp: { command: NODE, args: [CODEX], cwdDefault: projDir, permissions: "allow-all" } },
      { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "m-1": { input: 1, output: 1, contextTokens: 200000 } } },
    ];
    cfg.routes = [
      { match: "cx/*", upstream: "cx", upstreamModel: "{1}", enabled: true },
      { match: "m-1", upstream: "m", upstreamModel: "{model}", enabled: true },
    ];
    cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
    // The cut turn is not gone on with by itself: the move is the next message's.
    cfg.sessions = { ...(cfg.sessions || {}), resumeAfterRestart: false };
  };

  // (fails before: yes — the run log named no session, so the pointer the start wrote of the cut turn named none, and the
  // move never asked the thread that holds turns 1–2)
  test("the pointer the start writes of it names Codex's thread, and a move to the loop is offered Codex's summary from that thread", async () => {
    const first = await startApp({ configure, keep: true });
    let firstUp = true;
    /** @type {Awaited<ReturnType<typeof startApp>> | null} */
    let second = null;
    try {
      const id = String((await (await first.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cx/gpt-6-astra", preset: "plain", settings: { context: { compaction: { model: "m-1" } } } } })).json()).id);
      const turns = `/api/sessions/${encodeURIComponent(id)}/turns`;
      let rid = "";
      for (const w of ["one", "two"]) {
        const r = await first.api(turns, { method: "POST", body: { content: `${w} ${PAD}`, stream: false } });
        assert.equal(r.status, 200, await r.clone().text());
        rid = String(r.headers.get("x-filament-request-id"));
      }
      const thread = String((await first.record(rid))?.acp?.sessionId || "");
      assert.ok(thread, "turns 1–2 ran on Codex's thread");
      // The process dies in turn 3, after Codex compacted its own context there and handed no summary over: the archive
      // keeps the turn running and its run log open, its compaction's mark naming the thread (agent-run.js).
      /** @type {any} */ (first.app).memory.archive.beginTurn(id, { requestId: "r-cut", model: "cx/gpt-6-astra", upstream: "cx", client: "harness", window: "harness", running: true, userMessage: { role: "user", content: "three" } });
      /** @type {any} */ (first.app).runs.startRun({ id: "r-cut", kind: "coding-agent", meta: { engine: "codex", upstream: "cx", model: "gpt-6-astra", chain: id } });
      for (const e of [
        { type: "round-start", round: 1 },
        { type: "tool-start", round: 1, id: "c1", name: "Bash", args: "ls" },
        { type: "tool-end", round: 1, id: "c1", name: "Bash", ok: true, preview: "a b" },
        { type: "compaction", round: 1, own: true, by: "Codex", cutAfter: "c1", session: thread },
      ])
        /** @type {any} */ (first.app).events.publish("run:r-cut", e);
      await first.stop();
      firstUp = false;
      second = await startApp({ configure, dataDir: first.dataDir });
      const archive = /** @type {any} */ (second.app).memory.archive;
      const head = archive.getCompactions(id).at(-1);
      assert.deepEqual([head?.method, head?.detail.pointer, head?.detail.during, head?.detail.cutAfter, head?.detail.session], ["own", true, 3, "c1", thread], JSON.stringify(archive.getCompactions(id)));
      assert.ok(archive.turnBodies(id).at(-1)?.meta.cut, "the start gave the cut turn its work: the pointer is the start's");
      const set = await second.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { model: { name: "m-1" } } } });
      assert.equal(set.status, 200, await set.clone().text());
      const asked = await second.api(turns, { method: "POST", body: { content: "four", stream: false } });
      const body = /** @type {any} */ (await asked.json());
      assert.equal(asked.status, 409, JSON.stringify(body));
      assert.deepEqual([body.switchQuestion?.handoff?.way, body.switchQuestion?.handoff?.holds, body.switchQuestion?.suggested], ["self", true, "handoff"]);
    } finally {
      if (firstUp) await first.stop();
      if (second) await second.stop();
      else await removeDirs(first.dataDir);
    }
  });
});

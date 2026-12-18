// eb-fold (the owner's of 11-27: "on filament agent loop when a turn ends and a cache get's cold and when a message is
// sent to continue the session the compaction card is shown but i always see that instant fold is not available, it's
// probably a bug"). A native turn crosses the line by itself, so the summary at the line — the earlier turns giving
// way in the middle of a turn, or a send past it — leaves one finished turn past it, which the fold kept whole: it had
// nothing to fold. A fold then kept a long turn's newest rounds whole and folded its earlier ones (the `rounds` shape);
// since the owner's of 12-07 ("every tool call should just be folded out") it folds every turn whole, the newest too.
// The `rounds` marks older folds wrote still render as they did.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCompactor, foldedWords, nothingToFold } from "../src/app/sessions/compactor.js";
import { compose } from "../src/app/sessions/compose.js";
import { compactedShapeOf, renderTurn, shapePlan } from "../src/app/sessions/shapes.js";
import { resolveSettings } from "../src/services/session-settings.js";
import { Archive } from "../src/services/memory/archive.js";
import { compactionWords } from "../src/ui/harness/lib/labels.js";
import { askChoices, historyLabel } from "../src/ui/harness/widgets/compaction.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** A finished turn of `rounds` tool rounds, each a reply that thinks, says a word and reads a file, then its result. */
const longTurn = (n, rounds, { big = 3000, meta = {} } = {}) => ({
  turnId: 100 + n,
  n,
  user: { role: "user", content: [{ type: "text", text: `turn ${n}: work through the files` }] },
  work: Array.from({ length: rounds }, (_, i) => [
    { role: "assistant", content: [{ type: "thinking", thinking: `round ${i + 1} thought`, signature: "sig" }, { type: "text", text: `Round ${i + 1}.` }, { type: "tool_use", id: `t${n}_${i + 1}`, name: "read", input: { path: `f${i + 1}.txt` } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: `t${n}_${i + 1}`, content: `file ${i + 1} ${"x".repeat(big)}` }] },
  ]).flat(),
  final: { role: "assistant", content: [{ type: "text", text: `Turn ${n} done.` }] },
  meta: { ...meta },
});
const NEW = { role: "user", content: [{ type: "text", text: "go on" }] };
const CHAIN = { id: "c1", key: "n:c1" };
/** The summary the line wrote of turn 1: the head every turn after it starts from. */
const HEAD = { id: 1, from_turn: 1, to_turn: 1, text: "THE SUMMARY OF TURN 1", kind: "plain", method: "summary" };
const docOf = (session = {}) => resolveSettings({ session }).effective;
const measureFor = (doc, window) => async ({ turns, compactions }) => {
  const c = await compose({ turns, compactions, settings: doc, newUser: NEW, model: "m", window });
  return { sent: c.report.sentTokens, earlier: c.report.earlierTokens, perTurn: c.report.turns.map((t) => ({ n: t.n, tokens: t.tokens })) };
};

/** The compactor over turns held here, its archive's marks written onto them as the archive's rows would be. */
function rig(turns) {
  const rows = [];
  const archive = {
    addCompaction(_chainId, o) {
      // Ids after the head's, 1.
      const id = rows.length + 2;
      rows.push({ id, ...o });
      return { id, hash: null };
    },
    compactTurns(chainId, { marks, kind, method, fromTurn, toTurn, window, detail }) {
      const { id } = this.addCompaction(chainId, { fromTurn, toTurn, summaryText: null, kind, window, method, detail });
      for (const m of marks) for (const t of turns) if (t.turnId === m.turnId) t.meta = { ...t.meta, compacted: { shape: m.shape, id, at: 1, ...(m.cutAfter != null ? { cutAfter: m.cutAfter } : {}) } };
      return { id, marked: marks.length };
    },
    turnBodies: () => turns,
  };
  const memory = { archive, callModel: async () => "A SUMMARY", summarizerModel: () => "house-cheap", sliceConfig: () => ({}) };
  const config = { get: () => ({ rules: {}, routes: [], upstreams: [] }) };
  const compactor = createCompactor({ memory, config, ops: { record: () => {} }, log: () => {}, now: () => 1000 });
  const go = (doc, compactions, o = {}) => ({ chain: CHAIN, doc, turns, compactions, sessionModel: "m", window: 200_000, measure: measureFor(doc, 200_000), ...o });
  return { compactor, rows, plan: (doc, compactions) => compactor.plan(go(doc, compactions)), run: (doc, compactions, o = {}) => compactor.run(go(doc, compactions, { trigger: "manual", method: "fold", ...o })) };
}

// (fails before: yes — the plan said "every older turn is already folded or kept whole" and the card turned the fold off;
// then, the owner's of 12-07, it kept the turn's newest three rounds whole)
test("the owner's chat: one long turn past the summary the line wrote — the fold folds it whole, and the card offers it", async () => {
  const turns = [longTurn(1, 2), longTurn(2, 6)];
  const doc = docOf();
  const r = rig(turns);
  const p = await r.plan(doc, [HEAD]);
  const fold = p.methods.fold;
  assert.equal(p.turns, 1, "one finished turn past the head");
  assert.equal(fold.possible, true, fold.why || fold.instantWhy || "");
  assert.equal(fold.why, undefined);
  assert.equal("rounds" in fold, false, "no round kept whole");
  assert.equal(fold.turns, 1);
  assert.ok(fold.after < p.now, `${fold.after} of ${p.now}`);
  assert.equal(fold.instant, true, "what it leaves is under the 20K instant line: the instant fold");
  // The cold card offers it, keeping nothing.
  const ways = askChoices({ plan: { ...p, native: true }, agent: false, agentName: "", now: 0 });
  const row = ways.find((w) => w.id === "fold");
  assert.ok(row && !row.disabled, JSON.stringify(row));
  assert.doesNotMatch(row.note, /whole/);
});

// (fails before: yes — the owner's of 12-07: the newest turn was marked rounds, its last three rounds sent whole)
test("a fold run: every turn marked fold whole, the newest and one that paused too; nothing is left to fold after it", async () => {
  const turns = [longTurn(1, 2), longTurn(2, 6)];
  const doc = docOf();
  const r = rig(turns);
  const out = await r.run(doc, [HEAD]);
  assert.equal(out.ok, true, out.ok ? "" : out.error);
  assert.match(out.note, /^compaction: turn 2 folded on request/);
  assert.deepEqual(r.rows.map((x) => [x.method, x.fromTurn, x.toTurn, x.detail?.rounds]), [["fold", 2, 2, undefined]]);
  assert.deepEqual(turns[1].meta.compacted, { shape: "fold", id: out.id, at: 1 });
  const c = await compose({ turns, compactions: [HEAD], settings: doc, newUser: NEW, model: "m", window: 200_000 });
  assert.equal(out.after, c.report.sentTokens, "the run's figure is the composition's own");
  assert.deepEqual(c.report.turns.map((t) => [t.n, t.shape, t.compacted]), [[2, "fold", true]]);
  const again = await r.run(doc, [HEAD]);
  assert.deepEqual({ ok: again.ok, status: again.status, error: again.error }, { ok: false, status: 409, error: "fold: every turn is folded already" });
  // The newest paused for an answer: it folds as any other; the turn that answers it goes on from the compaction.
  turns.push(longTurn(3, 6, { meta: { notice: { kind: "permission", text: "May I?" } } }));
  const paused = await r.run(doc, [HEAD]);
  assert.equal(paused.ok, true, paused.ok ? "" : paused.error);
  assert.equal(compactedShapeOf(turns[2]), "fold");
});

// (fails before: yes — there was no shape between whole and folded, so nothing could keep a turn's newest rounds)
test("a turn an older fold marked rounds: the next request folds its earlier rounds and sends its newest whole, their thinking out", async () => {
  const turns = [longTurn(1, 2), longTurn(2, 6)];
  // The chat keeps its thinking: the kept rounds' goes all the same, bound to a conversation that is folded now.
  const doc = docOf({ model: { thinking: { keepInHistory: true } } });
  const before = (await measureFor(doc, 200_000)({ turns, compactions: [HEAD] })).sent;
  // The mark as an older fold wrote it: cut after the call of the round before the newest three.
  turns[1].meta = { compacted: { shape: "rounds", id: 2, at: 1, cutAfter: "t2_3" } };
  assert.equal(compactedShapeOf(turns[1]), "rounds");
  const c = await compose({ turns, compactions: [HEAD], settings: doc, newUser: NEW, model: "m", window: 200_000 });
  assert.ok(c.report.sentTokens < before, `${before} → ${c.report.sentTokens}`);
  assert.deepEqual(c.report.turns.map((t) => [t.n, t.shape, t.compacted]), [[2, "rounds", true]]);
  assert.equal(c.report.foldedTurns, 1, "a turn partly folded counts among the folded");
  // The summary's pair, then the turn: its message, then its earlier rounds as a fold's lines opening the first kept
  // round's reply, the rest raw — no message added, so the turn holds as many of the person's as it did (a coding
  // agent's session counts its place by them).
  const msgs = c.body.messages.slice(2, -1);
  assert.deepEqual(msgs.map((m) => m.role), ["user", "assistant", "user", "assistant", "user", "assistant", "user", "assistant"]);
  assert.equal(msgs[0].content[0].text, "turn 2: work through the files");
  assert.deepEqual(msgs[1].content.map((b) => b.type), ["text", "text", "tool_use"], "the lines, then the kept round's own words and call, its thinking out");
  const lines = msgs[1].content[0].text;
  assert.match(lines, /^\[Filament folded this turn's earlier rounds: 3 tool calls shown one line each — filament_recall\(\{ turn: 2 \}\) brings its output back\]/);
  assert.match(lines, /Round 1\.[\s\S]*Round 3\./);
  assert.doesNotMatch(lines, /Round 4\./);
  assert.deepEqual([msgs[1].content[1].text, msgs[1].content[2].id], ["Round 4.", "t2_4"]);
  assert.match(msgs[2].content[0].content, /^file 4 x{3000}$/, "its result whole");
  assert.deepEqual(msgs.at(-1), turns[1].final);
  assert.ok(!JSON.stringify(msgs).includes('"thinking"'), "no thinking block anywhere in the turn");
  const persons = (/** @type {any[]} */ list) => list.filter((m) => m.role === "user" && !m.content.every((b) => b.type === "tool_result")).length;
  assert.equal(persons(msgs), persons([turns[1].user, ...turns[1].work]), "the person's messages, as many as the turn holds raw");
  // A fold now folds it whole.
  const out = await rig(turns).run(doc, [HEAD]);
  assert.equal(out.ok, true, out.ok ? "" : out.error);
  assert.equal(compactedShapeOf(turns[1]), "fold");
});

test("an older fold's rounds mark: one whose call the work no longer holds folds whole; under the forms it is a floor", () => {
  // A mark whose call the work no longer holds (the adapter folded the turn into text): the turn folds whole.
  const gone = { ...longTurn(1, 6), meta: { compacted: { shape: "rounds", id: 3, at: 1, cutAfter: "elsewhere" } } };
  assert.equal(renderTurn(gone, "rounds").kind, "fold");
  const kept = { ...longTurn(1, 6), meta: { compacted: { shape: "rounds", id: 3, at: 1, cutAfter: "t1_3" } } };
  assert.equal(renderTurn(kept, "rounds").kind, "rounds");
  // A whole fold is the bytes it was: the prefix of every chat folded before keeps its cache.
  assert.match(renderTurn(longTurn(1, 6), "fold").messages[1].content[0].text, /^\[Filament folded this turn: 6 tool calls shown one line each/);
  // The mark under the forms: Whole and Folded, newest 2 whole send it at the mark; Folded and Words fold it.
  assert.deepEqual(shapePlan(2, "plain", [null, "rounds"]), ["raw", "rounds"]);
  assert.deepEqual(shapePlan(3, "fold+2", ["rounds", "rounds", null]), ["fold", "rounds", "raw"]);
  assert.deepEqual(shapePlan(1, "fold", ["rounds"]), ["fold"]);
  assert.deepEqual(shapePlan(1, "words", ["rounds"]), ["fold"]);
});

const dir = mkdtempSync(join(tmpdir(), "filament-fold-rounds-"));
const opened = [];
after(() => {
  for (const a of opened) a.close();
  removeTreeSync(dir);
});
let clock = 1_759_000_000_000;

// (fails before: yes — the archive wrote one shape for every turn and an undo left the turn with no mark at all)
test("the archive: each turn its own mark, a fold over a kept turn's mark keeps it under, and the undo of the newer puts it back; a fork renames both", () => {
  const a = new Archive({ file: join(dir, "marks.db"), now: () => (clock += 1000) });
  opened.push(a);
  const chain = a.chainForKey("n:marks", { cwd: dir, client: "harness", model: "m" });
  const ids = [1, 2, 3].map((n) => {
    const { turnId } = a.beginTurn(chain.id, { requestId: `r${n}`, model: "m", upstream: "u", userMessage: { role: "user", content: [{ type: "text", text: `turn ${n}` }] } });
    a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [{ type: "text", text: `done ${n}` }] }, requestId: `r${n}c` });
    return turnId;
  });
  const first = a.compactTurns(chain.id, { marks: [{ turnId: ids[0], shape: "fold" }, { turnId: ids[1], shape: "rounds", cutAfter: "c9" }], kind: "manual", method: "fold", fromTurn: 1, toTurn: 2, window: "harness" });
  assert.equal(first.marked, 2);
  const marks = () => a.turnBodies(chain.id).map((t) => t.meta.compacted ?? null);
  const [m1, m2] = marks();
  assert.deepEqual([m1.shape, m1.cutAfter, m1.under], ["fold", undefined, undefined]);
  assert.deepEqual([m2.shape, m2.id, m2.cutAfter, m2.under], ["rounds", first.id, "c9", undefined]);
  const second = a.compactTurns(chain.id, { marks: [{ turnId: ids[1], shape: "fold" }, { turnId: ids[2], shape: "rounds", cutAfter: "c12" }], kind: "manual", method: "fold", fromTurn: 2, toTurn: 3, window: "harness" });
  const covered = marks()[1];
  assert.deepEqual([covered.shape, covered.id, covered.under], ["fold", second.id, { shape: "rounds", id: first.id, at: m2.at, cutAfter: "c9" }]);
  // A fork at turn 3: each mark, and the one under it, names the fork's own row.
  const fork = a.forkChain(chain.id, { atTurn: 3, key: "n:marks-fork" });
  const frows = new Set(a.getCompactions(fork.id).map((c) => c.id));
  const fm = a.turnBodies(fork.id)[1].meta.compacted;
  assert.ok(frows.has(fm.id) && frows.has(fm.under.id) && fm.id !== second.id && fm.under.id !== first.id, JSON.stringify(fm));
  // Undo the newer: the kept turn's mark comes back, the turn it newly kept goes whole.
  const undone = a.undoCompaction(chain.id, second.id);
  assert.equal(undone.unmarked, 2);
  const back = marks();
  assert.deepEqual([back[1].shape, back[1].id, back[1].cutAfter, back[1].under], ["rounds", first.id, "c9", undefined]);
  assert.equal(back[2], null);
  a.undoCompaction(chain.id, first.id);
  assert.deepEqual(marks(), [null, null, null]);
});

test("the words: why nothing folds, what a fold folded, an older fold's row in the transcript and the card's history", () => {
  assert.equal(nothingToFold(0), "no finished turn to fold");
  assert.equal(nothingToFold(3), "every turn is folded already");
  const t = (n) => ({ turnId: n, n });
  assert.equal(foldedWords([{ turn: t(1), shape: "fold" }, { turn: t(2), shape: "fold" }, { turn: t(3), shape: "fold" }]), "turns 1–3");
  assert.equal(foldedWords([{ turn: t(4), shape: "fold" }]), "turn 4");
  // The rows older folds wrote, which kept a turn's newest rounds whole, still say so.
  assert.equal(compactionWords({ fromTurn: 1, toTurn: 13, method: "fold", detail: { rounds: [13], foldedTo: 12 } }), "turns 1–12 folded, and the earlier rounds of turn 13");
  assert.equal(compactionWords({ fromTurn: 13, toTurn: 13, method: "fold", detail: { rounds: [13] } }), "the earlier rounds of turn 13 folded");
  // Keep whole 2, the older kept turn short: the turns folded whole end where the fold said, not at the kept ones.
  assert.equal(compactionWords({ fromTurn: 4, toTurn: 6, method: "fold", detail: { rounds: [6], foldedTo: 4 } }), "turn 4 folded, and the earlier rounds of turn 6");
  assert.equal(compactionWords({ fromTurn: 1, toTurn: 3, method: "fold", detail: {} }), "turns 1–3 folded", "a fold of whole turns as it was");
  assert.equal(historyLabel({ fromTurn: 13, toTurn: 13, method: "fold", detail: { rounds: [13] } }), "The earlier rounds of turn 13 folded", "the card's history says it as the transcript does");
  assert.equal(historyLabel({ fromTurn: 2, toTurn: 3, method: "fold" }), "Turns 2–3 folded");
});

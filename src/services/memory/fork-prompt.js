// @ts-check
// Each cut records [turn, draft position, wire position, joined answer (0 or 1)]. A join starts with the call that asked.
/** @param {any} parent @param {Map<number, number>} turns @param {Map<number, number>} compactions @param {boolean} [line] */
export function forkPrompt(parent, turns, compactions, line = false) {
  if (!parent?.scope || !Array.isArray(parent.messages) || !parent.messages.every(Array.isArray) ||
      !Array.isArray(parent.tools?.blocks) || !Array.isArray(parent.system?.blocks)) return null;
  const { scope } = parent;
  const head = compactions.get(parent.head) ?? parent.head;
  const cuts = [];
  let end = parent.messages.length, draftEnd = Infinity, splitAt = parent.splitAt;
  const starts = parent.cuts;
  if (!Array.isArray(starts)) return null;
  for (const start of starts) {
    if (!Array.isArray(start) || start.length !== 4 || !start.every(Number.isSafeInteger) || (start[3] !== 0 && start[3] !== 1)) return null;
    const [turn, draft, sent, joined] = start;
    const last = cuts.at(-1);
    if (turn <= 0 || draft < 0 || sent < 0 || sent > parent.messages.length || (last && (draft <= last[1] || sent < last[2]))) return null;
    const id = turns.get(turn);
    if (!id) {
      // Keep the fingerprint of the question for comparison, never the answer or its results.
      splitAt = joined && sent < parent.messages.length ? sent : undefined;
      draftEnd = draft + Number(splitAt != null);
      end = sent + Number(splitAt != null);
      break;
    }
    cuts.push([id, ...start.slice(1)]);
  }
  // The live line shows the note instead of the question. The old line resumes just before that reply.
  const restored = line && parent.answerNotes?.find(n => turns.has(n.answer) && turns.has(n.ask));
  const rejoined = restored && cuts.at(-1)?.[0] === turns.get(restored.ask) && restored.at < end;
  if (rejoined) {
    end = restored.at;
    draftEnd = restored.draft;
    splitAt = undefined;
  }
  const [turn, draft, sent, joined] = cuts.at(-1) ?? [null, -1, -1];
  const retained = !joined && turn && turns.get(scope.turn) === turn && scope.turnUser > draft && scope.sentUser < end;
  const turnUser = retained ? scope.turnUser : draft;
  const sentUser = retained ? scope.sentUser : sent;
  const prompt = {
    ...parent, head, cuts, splitAt, inherited: true, beforeSummary: !!parent.head && !compactions.has(parent.head), messages: parent.messages.slice(0, end),
    unverifiedAnswer: rejoined ? !restored.bound : end === parent.messages.length && parent.unverifiedAnswer,
    scope: { ...scope, head, turn, turnUser, sentUser },
  };
  if (parent.answerNotes) prompt.answerNotes = parent.answerNotes.flatMap(n =>
    n.at < end && turns.has(n.ask) && turns.has(n.answer) ? [{ ...n, ask: turns.get(n.ask), answer: turns.get(n.answer) }] : []);
  if (parent.omitted) prompt.omitted = parent.omitted.filter(o => o.at < (parent.wire === "anthropic" ? end : draftEnd));
  if (parent.gaps) prompt.gaps = parent.gaps.filter(g => g.at < draftEnd);
  if (parent.media) prompt.media = parent.media.filter(([i]) => i < draftEnd);
  if (parent.effortAfter) prompt.effortAfter = parent.effortAfter.filter((at, i) => at + i + 1 < end);
  return prompt;
}

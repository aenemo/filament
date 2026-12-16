// @ts-check
// Each cut records [turn, draft position, wire position, joined answer?]. A join starts with the call that asked.
/** @param {any} parent @param {Map<number, number>} turns @param {Map<number, number>} compactions */
export function forkPrompt(parent, turns, compactions) {
  if (!parent?.scope || !Array.isArray(parent.messages) || !parent.messages.every(Array.isArray) ||
      !Array.isArray(parent.tools?.blocks) || !Array.isArray(parent.system?.blocks)) return null;
  const { scope } = parent;
  const head = compactions.get(parent.head) ?? parent.head;
  const cuts = [];
  let end = parent.messages.length, draftEnd = Infinity, splitAt = parent.splitAt;
  const starts = parent.cuts ?? [[scope.turn, scope.turnUser, scope.sentUser]];
  if (!Array.isArray(starts)) return null;
  for (const start of starts) {
    if (!Array.isArray(start) || (start.length !== 3 && !(start.length === 4 && start[3] === 1)) || !start.every(Number.isSafeInteger)) return null;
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
  const [turn, turnUser, sentUser] = cuts.at(-1) ?? [null, -1, -1];
  const prompt = {
    ...parent, head, cuts, splitAt, inherited: true, beforeSummary: !!parent.head && !compactions.has(parent.head), messages: parent.messages.slice(0, end),
    scope: { ...scope, head, turn, turnUser, sentUser },
  };
  if (parent.omitted) prompt.omitted = parent.omitted.filter(o => o.at < (parent.wire === "anthropic" ? end : draftEnd));
  if (parent.gaps) prompt.gaps = parent.gaps.filter(g => g.at < draftEnd);
  if (parent.media) prompt.media = parent.media.filter(([i]) => i < draftEnd);
  if (parent.effortAfter) prompt.effortAfter = parent.effortAfter.filter((at, i) => at + i + 1 < end);
  return prompt;
}

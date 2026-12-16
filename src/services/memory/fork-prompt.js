// @ts-check
// Each start records [turn id, position in the loop, position on the wire]. A fork ends before the first omitted turn.
/** @param {any} parent @param {Map<number, number>} turns @param {Map<number, number>} compactions @param {unknown} project */
export function forkPrompt(parent, turns, compactions, project) {
  if (!parent?.scope || !Array.isArray(parent.messages) || !parent.messages.every(Array.isArray) ||
      !Array.isArray(parent.tools?.blocks) || !Array.isArray(parent.system?.blocks)) return null;
  const { scope } = parent;
  const head = compactions.get(parent.head) ?? parent.head;
  const cuts = [];
  let end = parent.messages.length, draftEnd = Infinity;
  const starts = parent.cuts ?? [[scope.turn, scope.turnUser, scope.sentUser]];
  if (!Array.isArray(starts)) return null;
  for (const start of starts) {
    if (!Array.isArray(start) || start.length !== 3 || !start.every(Number.isSafeInteger)) return null;
    const [turn, draft, sent] = start;
    const last = cuts.at(-1);
    if (turn <= 0 || draft < 0 || sent < 0 || sent > parent.messages.length || (last && (draft <= last[1] || sent < last[2]))) return null;
    const id = turns.get(turn);
    if (!id) {
      draftEnd = draft;
      end = sent;
      break;
    }
    cuts.push([id, draft, sent]);
  }
  const [turn, turnUser, sentUser] = cuts.at(-1) ?? [null, -1, -1];
  const prompt = {
    ...parent, head, cuts, inherited: true, beforeSummary: !!parent.head && !compactions.has(parent.head), messages: parent.messages.slice(0, end),
    scope: { ...scope, head, turn, turnUser, sentUser, project: scope.project === project ? null : scope.project },
  };
  if (parent.omitted) prompt.omitted = parent.omitted.filter(o => o.at < (parent.wire === "anthropic" ? end : draftEnd));
  if (parent.gaps) prompt.gaps = parent.gaps.filter(g => g.at < draftEnd);
  if (parent.media) prompt.media = parent.media.filter(([i]) => i < draftEnd);
  if (parent.effortAfter) prompt.effortAfter = parent.effortAfter.filter((at, i) => at + i + 1 < end);
  return prompt;
}

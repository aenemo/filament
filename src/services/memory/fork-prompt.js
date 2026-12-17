// @ts-check
// Each cut records [turn, draft position, wire position, joined answer (0 or 1)]. A join starts with the call that asked.

/**
 * Where an asking turn's pause goes on in a prompt, read from its cuts: the call that asked, where the next turn answers
 * it, else the pause's note, one message before the next turn's. An answer note names its turns alone, since an effort
 * entry or another wire moves these places between requests. Null where no turn follows the ask's.
 * @param {any[] | undefined} cuts @param {any} ask @returns {{ draft: number, sent: number, joined: boolean } | null}
 */
export function pauseAt(cuts, ask) {
  const i = cuts?.findIndex(c => c[0] === ask) ?? -1;
  const next = i >= 0 ? cuts?.[i + 1] : undefined;
  if (!next) return null;
  const joined = next[3] === 1;
  return { draft: joined ? next[1] : next[1] - 1, sent: joined ? next[2] : next[2] - 1, joined };
}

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
  // The live line shows the note instead of the question. The old line resumes just before that note.
  const asked = starts[cuts.length - 1]?.[0];
  const restored = line && parent.answerNotes?.find(n => n.ask === asked && turns.has(n.answer));
  const pause = restored ? pauseAt(starts, restored.ask) : null;
  const rejoined = !!pause && !pause.joined;
  if (rejoined) {
    end = pause.sent;
    draftEnd = pause.draft;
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
  // A note goes on where its pause stands inside what the fork keeps; the one it rejoined stands at its end.
  if (parent.answerNotes) prompt.answerNotes = parent.answerNotes.flatMap(n =>
    turns.has(n.ask) && turns.has(n.answer) && (pauseAt(starts, n.ask)?.sent ?? end) < end
      ? [{ ask: turns.get(n.ask), answer: turns.get(n.answer), bound: n.bound }] : []);
  if (parent.omitted) prompt.omitted = parent.omitted.filter(o => o.at < (parent.wire === "anthropic" ? end : draftEnd));
  if (parent.gaps) prompt.gaps = parent.gaps.filter(g => g.at < draftEnd);
  if (parent.media) prompt.media = parent.media.filter(([i]) => i < draftEnd);
  if (parent.effortAfter) prompt.effortAfter = parent.effortAfter.filter((at, i) => at + i + 1 < end);
  return prompt;
}

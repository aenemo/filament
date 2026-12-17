// @ts-check
// The compaction rows a chat stands on, as every layer reads them: which are in force, the turn one was made in the
// middle of, and the summary a history starts from. app/sessions/compaction.js re-exports them; the archive's and
// memory's own reads take them from here, so no layer works the head or the rows in force out on its own.

/**
 * The turn a coding agent compacted its own context in the middle of, where Filament's copy follows that compaction
 * (`detail.during`); null for every other row. The agent's summary stands for the turns before that one (the row's
 * span, none where it is the session's first) and for that turn's work up to the compaction: the last tool call before
 * it is `detail.cutAfter`, none where it fell before any. Such a row describes the agent's session and moves none, so
 * the chat's sessions do not follow it as they follow Filament's compactions, and it is not one to undo.
 * @param {{ detail?: any, [k: string]: any } | null | undefined} c
 * @returns {number | null}
 */
export const madeDuring = (c) => {
  const n = c?.detail?.during;
  return Number.isInteger(n) && n > 0 ? Number(n) : null;
};

/** A rewind invalidates an older summary of the removed turns. Undo brings it back.
 * @template {{id: number, kind: string, detail?: any, from_turn: number, to_turn: number, created_at: number, [k: string]: any}} R
 * @param {readonly R[]} records
 * @param {readonly {n: number, at: number}[]} rewound
 * @returns {R[]} */
export function activeCompactions(records, rewound) {
  return records.filter(c => {
    if (c.detail?.door === "now") return false;
    const from = Number(c.from_turn) || 1;
    const to = Math.max(Number(c.to_turn) || 0, madeDuring(c) ?? 0);
    return !rewound.some(r => r.n >= from && r.n <= to && r.at >= (Number(c.created_at) || 0));
  });
}

/**
 * The summary a history starts from: the compaction with text that covers the most of the front (its `to_turn` the
 * highest), the newest of two that cover the same — the turns up to it are gone from the window, the summary stands
 * for them. A row with no text (a fold compaction that reshaped turns instead, an agent's that moved nothing) stands
 * for nothing — one whose summary's message is gone still marks the start (service.js `compactionsOf`,
 * `MISSING_SUMMARY`); one a coding agent made in the session's first turn stands for no whole turn, and for that turn's start
 * (`madeDuring`). A row with no id is one being weighed, the newest there is. Null when no row does. The rows are
 * ranked before any text is asked for, and the first in rank that has one is the head: where a row's text is opened
 * on first read (service.js `compactionsOf`), no summary behind the head is opened to find it.
 * @template {{ id?: any, to_turn?: any, text?: string | null, detail?: any }} C
 * @param {readonly C[]} compactions
 * @returns {C | null}
 */
export function compactionHead(compactions) {
  const age = (/** @type {C} */ c) => (c.id == null ? Infinity : Number(c.id) || 0);
  return (
    [...(compactions || [])]
      .filter((c) => c && (Number(c.to_turn) > 0 || madeDuring(c) != null))
      .sort((a, b) => Number(b.to_turn) - Number(a.to_turn) || (age(b) > age(a) ? 1 : age(b) < age(a) ? -1 : 0))
      .find((c) => c.text != null) || null
  );
}

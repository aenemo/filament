// @ts-check
// The words a pointer says (the lead's X12 A of 12-16): where a coding agent compacted its own context and handed
// Filament no summary, the copy of the chat starts there all the same, and this line stands in the summary's place —
// which turns are not in the copy, and whose they are. The session's composer writes it (app/sessions/compaction.js)
// and so does an import of the agent's own files (services/memory/import/codex.js): one line for both.

/** A span of turns in words. @param {number} from @param {number} to */
const spanOf = (from, to) => (from === to ? `turn ${from}` : `turns ${from}–${to}`);

/**
 * What a pointer stands for, in words, with the verb that agrees: its turns, and the work of the turn it was made in
 * up to then. @param {number} from @param {number} to @param {number | null} during
 */
const gonePart = (from, to, during) => {
  if (during == null) return `${spanOf(from, to)} ${from === to ? "is" : "are"}`;
  return to >= from ? `${spanOf(from, to)} and the work of turn ${during} up to then are` : `the work of turn ${during} up to then is`;
};

/**
 * The line that stands at the copy's start in a summary's place where a coding agent compacted its own context and
 * handed none over: which turns are not in the copy, and whose they are. It names no filament_recall: the composer
 * says that to a reader that has it (app/sessions/reattach.js `withRecall`).
 * @param {{ by?: string | null, from: number, to: number, during?: number | null }} o
 */
export const pointerLine = ({ by, from, to, during = null }) =>
  `[${by || "The agent"} compacted its own context${during == null ? "" : ` during turn ${during}`} and handed Filament no summary: ${gonePart(from, to, during)} not in this copy. Carry on from where the conversation stands.]`;

/**
 * The line a summary of Filament's says after its lead where it was written over a pointer (`pointed`: the turns that
 * pointer stood for, as the summary's row keeps them): those turns are still not in the copy, and whose they are.
 * @param {{ by?: string | null, from: number, to: number }} p
 */
export const pointedLine = (p) => `[Of the turns before it, ${gonePart(Number(p.from) || 1, Number(p.to) || 0, null)} not in this copy: ${p.by || "the agent"} compacted them in its own session and handed Filament no summary.]`;

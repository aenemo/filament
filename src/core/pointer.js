// @ts-check
// The words a pointer says (the lead's X12 A of 12-16): where a coding agent compacted its own context and handed
// Filament no summary, the copy of the chat starts there all the same, and this line stands in the summary's place —
// which turns are not in the copy, and whose they are. The session's composer writes it (app/sessions/compaction.js)
// and so does an import of the agent's own files (services/memory/import/codex.js): one line for both, and one key
// that tells one of the agent's own compactions from another (`ownCompactionKey`), by the agent's own id where a row
// keeps it.

/** A span of turns in words. @param {number} from @param {number} to */
const spanOf = (from, to) => (from === to ? `turn ${from}` : `turns ${from}–${to}`);

/**
 * What a pointer stands for, in words, and whether they take a plural verb: its turns, and the work of the turn its cut
 * fell in up to then (`during`, where that cut is known). Null where it stands for nothing.
 * @param {number} from @param {number} to @param {number | null} during
 * @returns {{ what: string, many: boolean } | null}
 */
const goneOf = (from, to, during) => {
  if (during == null) return to >= from ? { what: spanOf(from, to), many: from !== to } : null;
  return to >= from ? { what: `${spanOf(from, to)} and the work of turn ${during} up to then`, many: true } : { what: `the work of turn ${during} up to then`, many: false };
};

/** `goneOf` with the verb that agrees. @param {number} from @param {number} to @param {number | null} during */
const gonePart = (from, to, during) => {
  const g = goneOf(from, to, during);
  return g ? `${g.what} ${g.many ? "are" : "is"}` : null;
};

/**
 * The line that stands at the copy's start in a summary's place where a coding agent compacted its own context and
 * handed none over: which turns are not in the copy, and whose they are. The work of the turn it was made in (`during`)
 * is gone up to the cut only where the cut is known (`cutKnown`): else the copy keeps that turn whole. It names no
 * filament_recall: the composer says that to a reader that has it (app/sessions/reattach.js `withRecall`).
 * @param {{ by?: string | null, from: number, to: number, during?: number | null, cutKnown?: boolean }} o
 */
export const pointerLine = ({ by, from, to, during = null, cutKnown = false }) => {
  const gone = gonePart(from, to, cutKnown ? during : null);
  return `[${by || "The agent"} compacted its own context${during == null ? "" : ` during turn ${during}`} and handed Filament no summary: ${gone ? `${gone} not in this copy` : "nothing of the conversation is missing from this copy"}. Carry on from where the conversation stands.]`;
};

/**
 * A pointer's line read back (`pointerLine`): who compacted, and the turn it was made in. Null for any other text — the
 * place a pointer leads a conversation is where a reader that keeps no compaction row knows it by these words.
 * @param {string | null | undefined} text
 * @returns {{ by: string, during: number | null } | null}
 */
export const pointerLeadOf = (text) => {
  const m = /^\[(.+?) compacted its own context(?: during turn (\d+))? and handed Filament no summary: (?:.+ (?:is|are) not in this copy|nothing of the conversation is missing from this copy)\. Carry on from where the conversation stands\.\]$/.exec(String(text ?? ""));
  return m ? { by: m[1], during: m[2] ? Number(m[2]) : null } : null;
};

/**
 * What tells a coding agent's own compaction (a row of `method: "own"`) from the chat's others, however often the agent's
 * files are read (the lead's X12 A M9): where it fell — the turns it stands for, the turn it was made in (`detail.during`)
 * and the call it cut after — and the summary it handed over, where it handed one. A pointer's words are Filament's
 * (`pointerLine`), so a row kept of it with none, or with older ones, is the same compaction. A row that keeps the
 * agent's own id for it (`detail.compactionId`, as a live turn or `/compact` heard it) is told by that id and the agent
 * that named it alone (the lead's X14a). An import keeps no id, so its rows are told by where they fell. Null for any
 * other row.
 * @param {{ method?: string | null, to_turn?: any, summary_hash?: string | null, detail?: any } | null | undefined} c
 */
export const ownCompactionKey = (c) => {
  if (c?.method !== "own") return null;
  if (c.detail?.compactionId) return JSON.stringify(["id", c.detail.upstream ?? null, String(c.detail.compactionId)]);
  const during = Number.isInteger(c.detail?.during) && c.detail.during > 0 ? c.detail.during : null;
  return JSON.stringify([Number(c.to_turn) || 0, during, c.detail?.cutAfter ?? null, c.detail?.pointer === true ? null : (c.summary_hash ?? null)]);
};

/**
 * Where Filament's copy starts at a coding agent's own compaction, as a card and `filament chats context` say it (the
 * lead's X12 D4): the turns its active window holds, since whom, and the turns before it — "turns 8–12, since Codex
 * compacted its own context; turns 1–7 are in the archive", or in its summary too where it handed one over. The turn
 * it was made in (`during`) opens the window. `last`: the newest turn the copy holds. Null where the head is none of an
 * agent's own.
 * @param {{ method?: string | null, to_turn?: any, detail?: any } | null | undefined} head  the copy's head row
 *   (compaction.js `compactionHead`)
 * @param {number} last
 */
export const ownRangeWords = (head, last) => {
  if (head?.method !== "own") return null;
  const during = Number.isInteger(head.detail?.during) && head.detail.during > 0 ? head.detail.during : null;
  const from = during ?? (Number(head.to_turn) || 0) + 1;
  const by = `${head.detail?.by || "the agent"} compacted its own context${during == null ? "" : ` during turn ${during}`}`;
  const held = Number(last) >= from ? `${spanOf(from, Number(last))}, since ${by}` : `no turn yet since ${by}`;
  const where = head.detail?.pointer === true ? "in the archive" : "in its summary and in the archive";
  return from > 1 ? `${held}; ${spanOf(1, from - 1)} ${from - 1 === 1 ? "is" : "are"} ${where}` : held;
};

/**
 * The line a summary of Filament's says after its lead where it was written over a pointer (`pointed`: what that
 * pointer stood for, as the summary's row keeps it): those turns, and the work of the turn its cut fell in up to then
 * where the cut was known (`during`), are still not in the copy, and whose they are.
 * @param {{ by?: string | null, from: number, to: number, during?: number | null }} p
 */
export const pointedLine = (p) => {
  const from = Number(p.from) || 1, to = Number(p.to) || 0;
  if (p.during == null) return `[Of the turns before it, ${gonePart(from, to, null)} not in this copy: ${p.by || "the agent"} compacted them in its own session and handed Filament no summary.]`;
  return `[Before it, ${gonePart(from, to, Number(p.during))} not in this copy: ${p.by || "the agent"} compacted its own context during turn ${p.during} and handed Filament no summary.]`;
};

/**
 * What a move that carries a pointer leaves behind (the lead's reply to lt_bdb559f7): the turns it stood for stay in the
 * session of the agent that compacted them, which alone holds them, and the side moved to can only recall them from the
 * archive — as a switch's card and its turn's notes say it. Null where the pointer left nothing out.
 * @param {{ by?: string | null, from: number, to: number, during?: number | null }} p  what it left out (`pointedOf`)
 */
export const sealedWords = (p) => {
  const g = goneOf(Number(p.from) || 1, Number(p.to) || 0, p.during ?? null);
  return g ? `${g.what} stay${g.many ? "" : "s"} sealed in ${p.by || "the agent"}'s session and can only be recalled` : null;
};

// @ts-check
// Filament's copy of a coding agent's session follows the agent's own compactions (HarnessV4_Tasks C28). The agent
// holds its conversation in a session of its own and compacts it itself; Filament's copy of the chat is what a fresh
// agent session, or another model, starts from. Left alone, the copy keeps every turn while the agent's context starts
// over from a summary many times: the copy outgrows any window the agent ever filled. So where the agent hands its
// summary over as it compacts, the copy starts from that summary too — a compaction of the chat's, written with no
// model call: the summary as the copy's head, and the turn it fell in from the compaction on (`copyTurns`,
// compaction.js). Where it hands none over, the copy starts at its cut all the same, with a pointer in the summary's
// place (the lead's X12 A). The archive keeps every turn whole, for the page, the search and memory.
import { placeKeptIn } from "../../core/kept-marks.js";
import { sessionSince } from "./agent-line.js";
import { activeCompactions, compactionHead, headFrom, pointerLine } from "./compaction.js";

/**
 * A coding agent compacted its own context in the middle of a turn and handed its summary over (`compacted`, as the
 * run kept it: app/agent-run.js): the chat's compaction that says so, its row's id. The summary stands for the turns
 * before this one, from where the copy started, and for this turn's work up to the compaction. The row moves no
 * session and is not one to undo (`madeDuring`). Null where there is no summary, or no such turn.
 * What the agent kept whole outside its summary from an earlier turn on (`compacted.earlier`: Claude compacting at a
 * turn's first request keeps the turn before's answer) is placed by the newest turn before this one whose record holds
 * its first message (`meta.keptMarks`, archive.js `keptMarksAt`; core/kept-marks.js `placeKeptIn`), the turn before
 * whole where none does: the row keeps it (`detail.kept`), the summary stands for the turns before that one
 * and its work up to there, and the copy keeps the rest (compaction.js `keptTurn`); `kept` in the answer says which.
 * `blockAfter`: what comes back after it, as after a summary of Filament's (sessions/reattach.js `backAfterSummary`), of
 * the turns it stands for — kept with the row, for what starts from the copy: another model, or a
 * fresh session of the agent (the owner's of 11-08: after Claude's own summary none came back, its files, plan, task
 * graph and what was still open lost to the model the chat moved to).
 * `pointer`: it handed no summary over (the lead's X12 A of 12-16): the copy's start moves to its cut all the same, the
 * row's text the line that says so (compaction.js `pointerLine`, `isPointer`) — where its cut is not known, the turn
 * stays whole (`afterOwnCompaction`).
 * `upstream`: the agent that compacted, as a turn's facts name it, kept on the row (`detail.upstream`): its session holds
 * all the row stands for, whatever became of the turn it compacted in (the lead's H1; compaction.js `compactionBases`).
 * @param {{ archive: any, chainId: string, turnId: number, by: string, upstream?: string | null, model?: string | null, pointer?: boolean,
 *   compacted: { summary: string, cutAfter: string | null, earlier?: readonly string[], manual?: boolean, before?: number, after?: number, ms?: number },
 *   blockAfter?: ((toTurn: number, cut: { during: number, cutAfter: string | null, by: string, pointer?: boolean }) => { text: string, files: readonly { shown: boolean }[], plan: boolean, graph?: boolean, tokens: number } | null) | null }} o
 * @returns {{ id: number, kept?: number } | null}
 */
export function followOwnCompaction({ archive, chainId, turnId, by, upstream = null, model = null, pointer = false, compacted, blockAfter = null }) {
  const text = String(compacted?.summary || "").trim();
  const turn = text || pointer ? archive?.getTurn?.(turnId) : null;
  const row = ownCompactionRow({ archive, chainId, during: Number(turn?.n) || 0, by, upstream, model, pointer, compacted, blockAfter });
  if (!row) return null;
  const { kept, ...fields } = row;
  const { id } = archive.addCompaction(chainId, fields);
  return { id, ...(kept ? { kept } : {}) };
}

/**
 * The chat's compaction a coding agent's own in the middle of turn `during` makes (`followOwnCompaction`), as the
 * archive's row would be written, written nowhere: what a change of the chat's model made while that turn runs weighs
 * the copy at (sessions/service.js `switchWeights`), as the turn's end will write it. `kept`: the turn the agent kept
 * whole from, where it kept one. Null where there is neither a summary nor a pointer (`pointer`), or no such turn.
 * @param {{ archive: any, chainId: string, during: number, by: string, upstream?: string | null, model?: string | null, pointer?: boolean,
 *   compacted: Parameters<typeof followOwnCompaction>[0]["compacted"], blockAfter?: Parameters<typeof followOwnCompaction>[0]["blockAfter"] }} o
 */
export function ownCompactionRow({ archive, chainId, during, by, upstream = null, model = null, pointer = false, compacted, blockAfter = null }) {
  const summary = String(compacted?.summary || "").trim();
  if ((!summary && !pointer) || !(during >= 1)) return null;
  // Where the copy started: the head it stood on, of the compactions in force (`activeCompactions`: a preview no window
  // adopted, door `now`, and a summary a rewind took are none), a row with a summary.
  /** @type {{ [k: string]: any, text: string | null }[]} */
  const rows = activeCompactions(archive.getCompactions(chainId), archive.rewoundOf?.(chainId) || [])
    .map((/** @type {any} */ c) => ({ ...c, text: c.summary_hash ? "" : null }));
  const head = compactionHead(rows);
  const { before = 0, after = 0, ms = 0 } = compacted;
  /**
   * The turns before this one, the newest first, each read as it is asked for: back past where the copy starts, whose
   * head may be a summary Filament wrote for the copy alone while the agent's session went on holding those turns.
   */
  const earlier = function* () {
    for (let n = during - 1; n >= 1; n--) yield { n, marks: archive.keptMarksAt(chainId, n) };
  };
  const kept = compacted.earlier?.length ? placeKeptIn(earlier(), compacted.earlier) : null;
  // Of the turns it stands for, as the row: the turn its cut falls in up to the cut; from it on the copy keeps it, and
  // it says its own.
  const cut = kept ? { during: kept.turn, cutAfter: kept.cutAfter } : { during, cutAfter: compacted.cutAfter ?? null };
  const back = blockAfter ? blockAfter(cut.during - 1, { ...cut, by, ...(summary ? {} : { pointer: true }) }) : null;
  const from = head ? headFrom(head) : 1;
  const text = summary || pointerLine({ by, from, to: cut.during - 1, during: cut.during, cutKnown: cut.cutAfter != null });
  const detail = {
    during, cutAfter: compacted.cutAfter ?? null, by, ...(upstream ? { upstream: String(upstream) } : {}), ...(before ? { before } : {}), ...(after ? { after } : {}), exact: true, ...(model ? { model } : {}), how: "agent-own", ...(ms ? { ms } : {}),
    ...(summary ? {} : { pointer: true }),
    ...(kept ? { kept: { turn: kept.turn, cutAfter: kept.cutAfter, ...(kept.placed ? {} : { placed: false }) } } : {}),
  };
  return {
    fromTurn: from,
    toTurn: during - 1,
    summaryText: text,
    kind: compacted.manual ? "manual" : "plain",
    window: "harness",
    method: "own",
    detail,
    attached: back?.text ? back : null,
    ...(kept ? { kept: kept.turn } : {}),
  };
}

/**
 * Whether a mark of a coding agent's own compaction in a turn (`meta.ownCompaction`) is one written before Filament's
 * copy followed one that handed no summary over: it handed none, and it names no cut — every mark since names one
 * (`cutAfter`, null where it is not known), and one Filament only inferred says so.
 * @param {any} mark
 */
const cutUnkept = (mark) => mark?.left === "unsaid" && !mark.inferred && !Object.hasOwn(mark, "cutAfter");

/**
 * The newest turn whose mark of its agent's own compaction is one of those (`cutUnkept`), rewound and command turns aside;
 * null where none is. @param {readonly any[]} turns
 */
export const markUnkept = (turns) => turns.findLast((t) => !t.meta?.command && !t.meta?.rewound && cutUnkept(t.meta?.ownCompaction)) ?? null;

/**
 * The newest mark of a coding agent's own compaction written before Filament's copy followed one that handed no summary
 * over (`cutUnkept`): the copy kept every turn past it whole. Adopted once (the lead's X12 A9) as the pointer that
 * turn's end writes now (`followOwnCompaction`), the turn itself whole — where in it the agent compacted is not known,
 * and nothing is cut on a guess. Only where the records show the chat's present session of that agent is the one that
 * compacted (agent-line.js `sessionSince`), the mark is sure to be of a compaction the agent said, in a session that held
 * the whole chat (`sure`: adapters/agents/compactions.js `marksSure`), the chat did not move to another folder since
 * (`moved`: a coding agent's sessions are by folder), and the agent's bridge still holds that session (`holds`: false
 * where its next turn starts a new one, null where nothing can say). In doubt, nothing is adopted.
 * @param {{ archive: any, chainId: string, turns: readonly any[], compactions: readonly any[], sure: (upstream: string) => boolean,
 *   moved: (n: number) => boolean, holds: (upstream: string) => boolean | null, blockAfter?: Parameters<typeof followOwnCompaction>[0]["blockAfter"] }} o
 *   `turns`: the chat's every turn, as the archive keeps them; `compactions`: those in force
 * @returns {{ turn: number, adopted: true, row: number } | { turn: number, adopted: false, why: string } | null}
 *   what was decided, for the chat to keep; null where no such mark stands
 */
export function adoptOwnMark({ archive, chainId, turns, compactions, sure, moved, holds, blockAfter = null }) {
  const k = markUnkept(turns);
  if (!k) return null;
  const turn = Number(k.n);
  const since = sessionSince({ turns, compactions, k });
  if ("why" in since) return { turn, adopted: false, why: since.why };
  if (!sure(since.upstream))
    return { turn, adopted: false, why: `the mark in turn ${turn} may be of a fall in what the agent held, or of a session that held less than the chat: its records do not say which` };
  if (moved(turn)) return { turn, adopted: false, why: `the chat moved to another folder since turn ${turn}` };
  const held = holds(since.upstream);
  if (held !== true)
    return { turn, adopted: false, why: held === false ? `the agent no longer holds the session it compacted in turn ${turn}` : `nothing can say whether the agent still holds the session it compacted in turn ${turn}` };
  const mark = k.meta.ownCompaction;
  const row = followOwnCompaction({ archive, chainId, turnId: k.turnId, by: String(mark.by || "The agent"), upstream: since.upstream, model: k.meta?.facts?.model || null, pointer: true, compacted: { summary: "", cutAfter: null }, blockAfter });
  return row ? { turn, adopted: true, row: row.id } : { turn, adopted: false, why: `turn ${turn} is no longer in the archive` };
}

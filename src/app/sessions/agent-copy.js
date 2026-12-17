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
import { ownCompactionKey } from "../../core/pointer.js";
import { ownAfter, sessionSince } from "./agent-line.js";
import { activeCompactions, compactionHead, headFrom, ofCopyAlone, pointerLine } from "./compaction.js";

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
 * `compacted.compactionId`: the agent's own id for it, kept on the row: a compaction the chat keeps a row of by that id
 * already is not written again (the lead's X14a; core/pointer.js `ownCompactionKey`) — null then. `share`: the agent's own
 * share of its context, for what its session held after it where no request in the turn counted that (`ownAfter`, where
 * its figure is `bare`). `session`: the agent's session it compacted, kept on the row: its next turn alone counts what
 * it held after it (`ownCounted`).
 * @param {{ archive: any, chainId: string, turnId: number, by: string, upstream?: string | null, model?: string | null, pointer?: boolean, share?: number | null, session?: string | null,
 *   compacted: { summary: string, cutAfter: string | null, earlier?: readonly string[], manual?: boolean, before?: number, after?: number, ms?: number, compactionId?: string, bare?: boolean, next?: { held: number, read: number } },
 *   blockAfter?: ((toTurn: number, cut: { during: number, cutAfter: string | null, by: string, pointer?: boolean }) => { text: string, files: readonly { shown: boolean }[], plan: boolean, graph?: boolean, tokens: number } | null) | null }} o
 * @returns {{ id: number, kept?: number } | null}
 */
export function followOwnCompaction({ archive, chainId, turnId, by, upstream = null, model = null, pointer = false, share = null, session = null, compacted, blockAfter = null }) {
  const text = String(compacted?.summary || "").trim();
  const turn = text || pointer ? archive?.getTurn?.(turnId) : null;
  const row = ownCompactionRow({ archive, chainId, during: Number(turn?.n) || 0, by, upstream, model, pointer, share, session, compacted, blockAfter });
  if (!row) return null;
  const { kept, ...fields } = row;
  const key = fields.detail.compactionId ? ownCompactionKey({ method: "own", detail: fields.detail }) : null;
  if (key && archive.getCompactions(chainId).some((/** @type {any} */ c) => ownCompactionKey(c) === key)) return null;
  const { id } = archive.addCompaction(chainId, fields);
  return { id, ...(kept ? { kept } : {}) };
}

/**
 * The chat's compaction a coding agent's own in the middle of turn `during` makes (`followOwnCompaction`), as the
 * archive's row would be written, written nowhere: what a change of the chat's model made while that turn runs weighs
 * the copy at (sessions/service.js `switchWeights`), as the turn's end will write it. `kept`: the turn the agent kept
 * whole from, where it kept one. Null where there is neither a summary nor a pointer (`pointer`), or no such turn.
 * What its session held after it (`detail.after`) is what the first request after it counted where one came in the turn
 * (`compacted.next`), the agent's own figure kept beside it (`agentAfter`); else about that figure (`exact` false,
 * `ownAfter`) until the next turn's first request counts it (`ownCounted`).
 * @param {{ archive: any, chainId: string, during: number, by: string, upstream?: string | null, model?: string | null, pointer?: boolean, share?: number | null, session?: string | null,
 *   compacted: Parameters<typeof followOwnCompaction>[0]["compacted"], blockAfter?: Parameters<typeof followOwnCompaction>[0]["blockAfter"] }} o
 */
export function ownCompactionRow({ archive, chainId, during, by, upstream = null, model = null, pointer = false, share = null, session = null, compacted, blockAfter = null }) {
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
  const next = Number(compacted.next?.held) > 0 ? /** @type {{ held: number, read: number }} */ (compacted.next) : null;
  const about = next ? null : ownAfter({ rows, upstream, said: after, share, bare: !!compacted.bare });
  const figure = next
    ? { after: next.held, ...(after ? { agentAfter: after } : {}), ...(next.read > 0 ? { firstRead: next.read } : {}), exact: true }
    : about ? { ...about, exact: false } : { exact: true };
  const detail = {
    during, cutAfter: compacted.cutAfter ?? null, by, ...(upstream ? { upstream: String(upstream) } : {}), ...(before ? { before } : {}), ...figure, ...(model ? { model } : {}), how: "agent-own", ...(ms ? { ms } : {}),
    ...(summary ? {} : { pointer: true }),
    ...(kept ? { kept: { turn: kept.turn, cutAfter: kept.cutAfter, ...(kept.placed ? {} : { placed: false }) } } : {}),
    ...(compacted.compactionId ? { compactionId: String(compacted.compactionId) } : {}), ...(session ? { session: String(session) } : {}),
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
 * where its next turn starts a new one, null where nothing can say). In doubt, nothing is adopted. While a turn from the
 * marked one on runs, nothing is decided (`wait`: that turn's id).
 * @param {{ archive: any, chainId: string, turns: readonly any[], compactions: readonly any[], bootAt: number, sure: (upstream: string) => boolean,
 *   moved: (n: number) => boolean, holds: (upstream: string) => boolean | null, blockAfter?: Parameters<typeof followOwnCompaction>[0]["blockAfter"] }} o
 *   `turns`: the chat's every turn, as the archive keeps them; `compactions`: those in force; `bootAt`: when this
 *   Filament started
 * @returns {{ turn: number, adopted: true, row: number } | { turn: number, adopted: false, why: string } | { turn: number, wait: number } | null}
 *   what was decided, for the chat to keep, or the turn it waits for; null where no such mark stands
 */
export function adoptOwnMark({ archive, chainId, turns, compactions, bootAt, sure, moved, holds, blockAfter = null }) {
  const k = markUnkept(turns);
  if (!k) return null;
  const turn = Number(k.n);
  const since = sessionSince({ turns, compactions, k, bootAt });
  if ("wait" in since) return { turn, wait: since.wait };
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

/**
 * The first request after a coding agent's own compaction, counted (the lead's X14b): what its session held after it
 * replaces the estimate its row says (`ownCompactionRow`, sessions/compactor.js `own`), so the meter, the line and the
 * agent's next compaction read it. The row is the chat's newest compaction in force but a summary Filament wrote for its
 * copy alone, made by this agent in the session
 * turn `turn` ran in (`session`) and still an estimate, and no turn ran in between but a command's; `call` is that
 * turn's first model call, before any compaction of the agent's in it (app/agent-run.js `firstCall`). A session another
 * turn worked in since, or another session, holds what the row says nothing of. True where it was replaced.
 * @param {{ archive: any, chainId: string, upstream: string, session: string | null, turn: number, call: { held: number, read: number } | null }} o
 */
export function ownCounted({ archive, chainId, upstream, session, turn, call }) {
  if (!(Number(call?.held) > 0)) return false;
  // A summary Filament wrote for its copy alone after it changed nothing the session holds (`ofCopyAlone`).
  const row = activeCompactions(archive.getCompactions(chainId), archive.rewoundOf?.(chainId) || []).findLast((c) => c.method === "own" || !ofCopyAlone(c));
  if (row?.method !== "own" || row.detail?.upstream !== upstream || row.detail?.exact !== false || row.detail?.session !== session) return false;
  // The turn it compacted in, or the newest it stands for where it compacted between turns.
  const base = Number(row.detail.during ?? row.to_turn);
  if (!(turn > base) || archive.getTurns(chainId, { after: base, to: turn - 1 }).some((/** @type {any} */ t) => !t.meta?.command)) return false;
  const { held, read } = /** @type {{ held: number, read: number }} */ (call);
  return archive.mergeCompactionDetail(row.id, { after: held, ...(read > 0 ? { firstRead: read } : {}), exact: true });
}

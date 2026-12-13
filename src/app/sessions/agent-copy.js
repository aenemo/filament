// @ts-check
// Filament's copy of a coding agent's session follows the agent's own compactions (HarnessV4_Tasks C28). The agent
// holds its conversation in a session of its own and compacts it itself; Filament's copy of the chat is what a fresh
// agent session, or another model, starts from. Left alone, the copy keeps every turn while the agent's context starts
// over from a summary many times: the copy outgrows any window the agent ever filled. So where the agent hands its
// summary over as it compacts, the copy starts from that summary too — a compaction of the chat's, written with no
// model call: the summary as the copy's head, and the turn it fell in from the compaction on (`copyTurns`,
// compaction.js). The archive keeps every turn whole, for the page, the search and memory.
// Without a usable summary the archive remains the source for any later recovery.
import { placeKeptIn } from "../../core/kept-marks.js";
import { compactionHead } from "./compaction.js";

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
 * @param {{ archive: any, chainId: string, turnId: number, by: string, model?: string | null,
 *   compacted: { summary: string, cutAfter: string | null, earlier?: readonly string[], manual?: boolean, before?: number, after?: number, ms?: number },
 *   blockAfter?: ((toTurn: number, cut: { during: number, cutAfter: string | null, by: string }) => { text: string, files: readonly { shown: boolean }[], plan: boolean, graph?: boolean, tokens: number } | null) | null }} o
 * @returns {{ id: number, kept?: number } | null}
 */
export function followOwnCompaction({ archive, chainId, turnId, by, model = null, compacted, blockAfter = null }) {
  const text = String(compacted?.summary || "").trim();
  const turn = text ? archive?.getTurn?.(turnId) : null;
  const row = ownCompactionRow({ archive, chainId, during: Number(turn?.n) || 0, by, model, compacted, blockAfter });
  if (!row) return null;
  const { kept, ...fields } = row;
  const { id } = archive.addCompaction(chainId, fields);
  return { id, ...(kept ? { kept } : {}) };
}

/**
 * The chat's compaction a coding agent's own in the middle of turn `during` makes (`followOwnCompaction`), as the
 * archive's row would be written, written nowhere: what a change of the chat's model made while that turn runs weighs
 * the copy at (sessions/service.js `switchWeights`), as the turn's end will write it. `kept`: the turn the agent kept
 * whole from, where it kept one. Null where there is no summary, or no such turn.
 * @param {{ archive: any, chainId: string, during: number, by: string, model?: string | null,
 *   compacted: Parameters<typeof followOwnCompaction>[0]["compacted"], blockAfter?: Parameters<typeof followOwnCompaction>[0]["blockAfter"] }} o
 */
export function ownCompactionRow({ archive, chainId, during, by, model = null, compacted, blockAfter = null }) {
  const text = String(compacted?.summary || "").trim();
  if (!text || !(during >= 1)) return null;
  // Where the copy started: the head it stood on (a row with a summary; a preview no window adopted, door `now`, is none).
  /** @type {{ [k: string]: any, text: string | null }[]} */
  const rows = archive
    .getCompactions(chainId)
    .filter((/** @type {any} */ c) => c.detail?.door !== "now")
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
  const back = blockAfter ? blockAfter(cut.during - 1, { ...cut, by }) : null;
  const detail = {
    during, cutAfter: compacted.cutAfter ?? null, by, ...(before ? { before } : {}), ...(after ? { after } : {}), exact: true, ...(model ? { model } : {}), how: "agent-own", ...(ms ? { ms } : {}),
    ...(kept ? { kept: { turn: kept.turn, cutAfter: kept.cutAfter, ...(kept.placed ? {} : { placed: false }) } } : {}),
  };
  return {
    fromTurn: head ? Number(head.from_turn) || 1 : 1,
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

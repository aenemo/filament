// @ts-check
// The archive records the decision. Only the host that watched the interruption
// holds the evidence and can claim the follow-up, once, after the turn lets go.
import { isDeepStrictEqual } from "node:util";
import { resolve } from "node:path";
import { diffFiles } from "../../adapters/git/changes.js";
import { folderKey } from "../../adapters/git/discover.js";
import { snapshotTree } from "../../adapters/git/snapshot.js";
import { goesOnAfterCut } from "../../core/fallback-order.js";

/** @typedef {NonNullable<import("./account-route.js").AccountRoute["work"]>} Work
 * @typedef {{ source: number, n: number, from: string, tried: import("../../core/account-priority.js").Attempt[],
 *   cwd: string, cfg: any, hash: string, goal: any, graph: any, work: Work,
 *   changed?: (receipt: any) => void, checkedRounds?: import("../../core/types.js").RoundChange[] }} Continuation
 */

/** @param {any} turn @param {Work} work */
export function workProblem(turn, work) {
  if (work.reason) return work.reason;
  if (!turn?.meta?.failed || turn.finished || turn.meta.rewound || turn.meta.refused || !work.completed.length)
    return "No complete record of the interrupted work is available.";
  const expected = new Set(work.completed);
  const pending = new Set();
  const unknown = "A tool outcome is missing or changed. Check the interrupted work.";
  for (const message of turn.work) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part.type === "tool_use") {
        if (!expected.delete(part.id)) return unknown;
        pending.add(part.id);
      } else if (part.type === "tool_result") {
        if (!pending.delete(part.tool_use_id) || part.is_error) return unknown;
      }
    }
  }
  return pending.size || expected.size || new Set(work.completed).size !== work.completed.length ? unknown : null;
}

/** @param {Continuation} step @param {any} archive @param {string} id @param {AbortSignal} signal */
export async function filesProblem(step, archive, id, signal) {
  const turn = archive.turnBodies(id, { from: step.n, to: step.n })[0];
  if (turn?.turnId !== step.source) return "Another turn reached the chat.";
  const problem = workProblem(turn, step.work);
  if (problem) return problem;
  const rounds = step.checkedRounds ?? structuredClone(archive.roundChanges(id, { turn: step.n }));
  const commit = turn.meta.tree?.commit;
  const missing = () => signal.aborted ? "Stopped before sending to the coding agent." :
    "The saved changes could not be matched to the files. Review them before continuing.";
  if (signal.aborted || turn.meta.treeUnheld) return missing();
  if (!step.work.files.length && !rounds.length) return commit ? missing() : null;
  if (!commit || !step.work.files.length || !rounds.length) return missing();
  const files = new Set(step.work.files.map((file) => folderKey(file)));
  if (rounds.at(-1)?.after !== commit) return missing();
  for (const row of rounds) {
    if (!row.place || !row.before || !row.after || row.agent || row.command || !row.own?.length) return missing();
    for (const file of row.own) if (!files.has(folderKey(resolve(row.place, file)))) return missing();
  }
  const snapshot = await snapshotTree(step.cwd, { name: "account-recovery", previous: commit, keep: false, signal });
  if (!snapshot.ok || snapshot.changed || snapshot.at !== commit || !snapshot.repo || snapshot.left?.length) return missing();
  for (const row of rounds) {
    if (signal.aborted || folderKey(row.place) !== folderKey(snapshot.repo)) return missing();
    // The commits are fixed. Recheck the working tree and the archive on every pass.
    if (!step.checkedRounds) {
      const diff = await diffFiles(snapshot.repo, row.before, row.after, { renames: false });
      const paths = new Set(row.own);
      if (!diff.ok || paths.size !== diff.files.length || diff.files.some((file) => !paths.has(file.path))) return missing();
    }
    for (const file of row.own) files.delete(folderKey(resolve(row.place, file)));
  }
  if (signal.aborted || files.size || !isDeepStrictEqual(rounds, archive.roundChanges(id, { turn: step.n }))) return missing();
  step.checkedRounds = rounds;
  return null;
}

/** @param {Continuation} step @param {any} chain @param {string} cwd @param {any} cfg @param {any} settings */
export function recoveryChanged(step, chain, cwd, cfg, settings) {
  // The same config and settings hash keep the model, so the agent whose logins the turn walked: the chat on the order.
  return cfg !== step.cfg || settings.hash !== step.hash || settings.layers.session?.model?.fallbackOrder !== true ||
    !goesOnAfterCut(cfg, settings.layers.session) || step.cwd !== cwd ||
    !isDeepStrictEqual(step.goal, chain.meta?.goal) || !isDeepStrictEqual(step.graph, chain.meta?.graph);
}

/** @param {Continuation} step */
export function recoveryLine(step) {
  return `[Filament: The previous account reached its plan limit during turn ${step.n}. Continue the same task from the recorded work. ` +
    `${step.work.completed.length} tool calls finished, including ${step.work.commands} commands. ${step.work.files.length} changed files were checked. ` +
    "Do not repeat completed actions. Check the current state before acting. If any outcome is unclear, stop and ask.]";
}

/**
 * @param {{ archive: () => any, post: ((id: string, source: number) => Promise<{ status: number, body: any }>) | null }} deps
 */
export function createAccountRecovery({ archive, post }) {
  /** @type {Map<string, Continuation>} */
  const pending = new Map();
  /** @param {number} source @param {any} patch @param {Continuation["changed"]} [changed] */
  const mark = (source, patch, changed) => {
    const a = archive();
    const saved = a.turnMeta(source)?.accountRecovery;
    if (!saved || saved.state === "continued") return;
    const receipt = { ...saved, ...patch, revision: (saved.revision || 0) + 1 };
    a.mergeTurnMeta(source, { accountRecovery: receipt });
    changed?.(receipt);
  };
  return {
    /** @param {number} source @param {string} reason @param {Continuation["changed"]} [changed] */
    pause(source, reason, changed) { mark(source, { state: "paused", reason }, changed); },
    /** @param {string} id @param {Continuation} step */
    async start(id, step) {
      const saved = archive().turnMeta(step.source)?.accountRecovery;
      if (!post || pending.has(id) || saved?.state !== "paused" || saved.attempted) return;
      mark(step.source, { attempted: true, reason: "The continuation is unconfirmed. Review the chat before continuing." }, step.changed);
      pending.set(id, step);
      try {
        const result = await post(id, step.source);
        if (result.status >= 400) {
          const error = result.body?.error;
          const reason = result.status === 409 && typeof error === "string" ? error : "The continuation could not start. Review the interrupted work.";
          mark(step.source, { reason }, step.changed);
        }
      } catch {
        mark(step.source, { reason: "The continuation could not be confirmed. Review the chat before continuing." }, step.changed);
      } finally {
        if (pending.get(id) === step) pending.delete(id);
      }
    },
    /** @param {string} id @param {number} source */
    take(id, source) {
      const step = pending.get(id);
      if (!step || source !== step.source) return null;
      pending.delete(id);
      return step;
    },
    /** @param {Continuation} step @param {any} turn */
    ended(step, turn) {
      const to = turn?.meta?.accountChoice?.upstream;
      if (turn?.finished && turn.meta.accountRecoveryOf === step.source && !turn.meta.failed && to && to !== step.from)
        mark(step.source, { state: "continued", to, turn: turn.n, reason: "" }, step.changed);
      else mark(step.source, { reason: "The continuation did not finish. Check its work before continuing." }, step.changed);
    },
  };
}

// @ts-check
// A chat of the left bar's list made a thread of another, or given a new thread (the owner's of 12-19: a chat dragged
// onto another becomes its thread; a chat's menu › New child thread…): the list's own facts read as core/threads.js
// `attachProblem` reads the archive's, so a row says why a drop would be refused while the chat is dragged over it, and
// the menu why it makes no thread. The server judges each again. No DOM.

/** How many levels of threads go under a chat that is no thread: core/threads.js `THREAD_LIMITS.depth`. */
export const THREAD_DEPTH = 2;

/**
 * A row of the list, as the sessions list gives it.
 * @typedef {{ id: string, project?: string | null, kind?: string, native?: boolean, threadOf?: string | null, threads?: number, archived?: boolean,
 *   fromAgents?: unknown, remoteThread?: unknown, there?: unknown, beside?: unknown }} Row
 */

/** What ties a row to other work, in words; null for none. @param {Row} s */
export function tiedOf(s) {
  if (s.kind === "team") return "a team's chat";
  if (!s.native) return "a chat Filament keeps but does not run";
  if (s.fromAgents) return "a chat of another machine's agents";
  if (s.remoteThread) return "a thread that runs on another machine";
  if (s.there) return "a chat of another machine";
  if (s.archived) return "archived";
  return null;
}

/**
 * How many levels of threads a row stands under (`threadOf`, walked up the list); a loop counts as deeper than threads
 * go. @param {Map<string, Row>} byId @param {string} id
 */
const depthOf = (byId, id) => {
  const passed = new Set([id]);
  let depth = 0;
  for (let up = byId.get(id)?.threadOf ?? null; up; up = byId.get(up)?.threadOf ?? null) {
    if (passed.has(up)) return Infinity;
    passed.add(up);
    depth++;
  }
  return depth;
};

/**
 * How many levels of threads stand under a row: its threads in the list, and at least one where it counts threads the
 * list does not hold (archived ones). @param {Row[]} rows @param {Row} s
 */
const heightOf = (rows, s, passed = new Set([s.id])) => {
  let most = Number(s.threads) > 0 ? 1 : 0;
  for (const t of rows) {
    if (t.threadOf !== s.id) continue;
    if (passed.has(t.id)) return Infinity;
    passed.add(t.id);
    most = Math.max(most, 1 + heightOf(rows, t, passed));
  }
  return most;
};

/**
 * Why a row makes no thread of its own here (New child thread…), in words; null where it does.
 * @param {Row[]} rows @param {Row} s
 */
export function childProblem(rows, s) {
  const tied = tiedOf(s);
  if (tied) return `not for ${tied}`;
  if (depthOf(new Map(rows.map((r) => [r.id, r])), s.id) >= THREAD_DEPTH) return `threads go ${THREAD_DEPTH} levels deep, and this is a thread at the deepest`;
  return null;
}

/**
 * Why `s` dropped on `lead` would not become its thread, in the words its row says while it is dragged over it; null
 * where it would. A chat of another project moves there first (move-project.js), which takes no chat with threads.
 * @param {Row[]} rows @param {Row} s @param {Row} lead
 */
export function dropProblem(rows, s, lead) {
  if (s.id === lead.id) return "the chat you drag";
  if (s.threadOf === lead.id) return "its thread already";
  const tied = tiedOf(lead);
  if (tied) return `not under ${tied}`;
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (let up = lead.threadOf ?? null, n = 0; up && n < rows.length; up = byId.get(up)?.threadOf ?? null, n++)
    if (up === s.id) return "a thread under the chat you drag";
  const under = heightOf(rows, s);
  const deep = depthOf(byId, lead.id) + 1 + under;
  if (deep > THREAD_DEPTH) return `threads go ${THREAD_DEPTH} levels deep`;
  if (s.project !== lead.project && under) return "another project's, and a chat moves there without its threads";
  return null;
}

// @ts-check
// A chat's running turn stopped as the page's Stop stops it (http/admin/sessions.js `stopChat`, BUG-06): the run at
// work under the turn takes the stop steer, and the loop ends the turn stopped, in its words, its work archived. A turn
// with none under it yet, still composing, is cancelled by its caller. One door for the page's Stop, a flow's stop of a
// box's chat (the sessions service's `cancelTurn`) and Traffic's cancel row on a chat turn's request.

/**
 * @typedef {{ runningIn?: (chainId: string) => any[], getRun?: (id: string) => any,
 *   steer?: (id: string, o: any) => { ok: boolean }, force?: (id: string, o: any) => { ok: boolean } }} Runs
 */

/**
 * The runs of a chat's turn the harness holds: the one its request names, else the session's running turns that are
 * the harness's own requests (`api: "session"`), never an outside client's run in the session.
 * @param {string} chainId @param {string | null | undefined} requestId
 * @param {{ runs?: Runs | null, usage?: { byId?: Map<string, any> } | null }} parts
 * @returns {string[]}
 */
export const heldRuns = (chainId, requestId, { runs, usage }) =>
  requestId ? [requestId] : (runs?.runningIn?.(chainId) || []).filter((m) => usage?.byId?.get(m.id)?.api === "session").map((m) => m.id);

/**
 * Each run stopped as the page's Stop stops it: the stop steer, or a Force stop. `loops`: only the agent loop's turn
 * takes it, a coding agent's turn being cancelled as its own. → the runs that took it.
 * @param {string[]} ids @param {Runs | null | undefined} runs
 * @param {{ force?: boolean, from?: string, loops?: boolean }} [o]
 */
export const stopRuns = (ids, runs, { force = false, from = "harness", loops = false } = {}) =>
  ids.filter((id) => (!loops || runs?.getRun?.(id)?.kind === "agent-turn") && (force ? runs?.force?.(id, { from }) : runs?.steer?.(id, { kind: "stop", text: "", from }))?.ok === true);

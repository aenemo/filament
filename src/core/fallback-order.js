// @ts-check
// The Fallback order (the owner's design of 12-19, boards 1–2): one order for every chat on this machine. A row names a
// connection and, for a coding agent's login, no model — the chat's own model goes on there — or the model it goes
// on with, as the model picker names it. The order itself is the consent to use its rows; paid use stays per row.
import { EFFORT_LEVELS, isAgentUpstream } from "./schema.js";
import { KNOWN_AGENTS, accountStyle, agentKey } from "./catalogues.js";

/** What a chat does when the row it runs on has no room: go on with the next row, or stop and ask first. */
export const FALLBACK_THEN = Object.freeze(["next", "ask"]);
/** Paid use of a paid row: pass over it, or ask before a paid turn on it (the default). */
export const PAID_USE = Object.freeze(["skip", "ask"]);

/**
 * @typedef {{ upstream: string, model: string | null, effort?: string | null }} FallbackRow
 * @typedef {{ rows: FallbackRow[], then: "next" | "ask", goBack: boolean, goOn: boolean, paid: Record<string, "skip" | "ask"> }} FallbackOrder
 * @typedef {{ returnToPrimary: boolean, onPaymentDenied: "stop" | "skip" }} OrderRules
 * @typedef {OrderRules & { order: string[] }} LoginPolicy
 */

const record = (/** @type {unknown} */ v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The connection type an agent's logins have. @param {string} agent */
const agentType = (agent) => (agent === "cursor" ? "cursor-sdk" : KNOWN_AGENTS.find((a) => a.id === agent)?.type || "acp");

/**
 * Whether `id` is a local login of a coding agent — `agent`'s, where one is named —, the place a row that keeps the
 * chat's model needs. @param {any} cfg @param {string} id @param {string} [agent]
 */
export function isLogin(cfg, id, agent) {
  const up = (cfg?.upstreams || []).find((/** @type {any} */ u) => u.id === id);
  if (!isAgentUpstream(up) || !accountStyle(up)) return false;
  const key = agentKey(up);
  return up.type === agentType(key) && (agent === undefined || key === agent);
}

/** The order's rows as the settings hold them. @param {any} cfg @returns {FallbackRow[]} */
export const fallbackRows = (cfg) => {
  const rows = cfg?.sessions?.fallbackOrder?.rows;
  return Array.isArray(rows) ? rows : [];
};

/** Whether a row of the order names the connection `id`. @param {any} cfg @param {string} id */
export const inFallbackOrder = (cfg, id) => fallbackRows(cfg).some((r) => r?.upstream === id);

/**
 * What `sessions.fallbackOrder` breaks, in words, each with its path: its rows, each a connection that exists, at
 * most once with the same model, a row with no model on a coding agent's own login; its choices; its paid use, by
 * connection. A row whose model no longer leads to its connection is not refused here — a route edited later would
 * refuse every save —: a chat passes over it, and says why.
 * @param {any} cfg @returns {string[]}
 */
export function fallbackOrderErrors(cfg) {
  const fo = cfg?.sessions?.fallbackOrder;
  if (fo === undefined) return [];
  const at = "sessions.fallbackOrder";
  if (!record(fo)) return [`${at} must be an object`];
  const errors = [];
  if (!Array.isArray(fo.rows)) errors.push(`${at}.rows must be a list`);
  const known = new Set((cfg.upstreams || []).map((/** @type {any} */ u) => u.id));
  const seen = new Set();
  (Array.isArray(fo.rows) ? fo.rows : []).forEach((/** @type {any} */ row, /** @type {number} */ i) => {
    const where = `${at}.rows[${i}]`;
    if (!record(row) || Object.keys(row).some((k) => !["upstream", "model", "effort"].includes(k)))
      return void errors.push(`${where}: give a connection (upstream), and a model or null to keep the chat's own`);
    if (typeof row.upstream !== "string" || !known.has(row.upstream)) return void errors.push(`${where}: name a connection that exists`);
    if (row.model == null) {
      if (!isLogin(cfg, row.upstream)) errors.push(`${where}: a row that keeps the chat's model must name a local account of a coding agent`);
      if (row.effort != null) errors.push(`${where}: a row that keeps the chat's model keeps its effort too`);
    } else if (typeof row.model !== "string" || !row.model.trim()) errors.push(`${where}: name its model as the model picker does, or null`);
    if (row.effort != null && !EFFORT_LEVELS.includes(row.effort)) errors.push(`${where}: its effort is one of ${EFFORT_LEVELS.join(", ")}, or null`);
    const key = `${row.upstream}\n${row.model ?? ""}`;
    if (seen.has(key)) errors.push(`${where}: list each connection once with the same model`);
    seen.add(key);
  });
  if (fo.then !== undefined && !FALLBACK_THEN.includes(fo.then)) errors.push(`${at}.then is next or ask`);
  for (const k of ["goBack", "goOn"]) if (fo[k] !== undefined && typeof fo[k] !== "boolean") errors.push(`${at}.${k} is true or false`);
  if (fo.paid !== undefined && !record(fo.paid)) errors.push(`${at}.paid must map connections to skip or ask`);
  else for (const [id, use] of Object.entries(fo.paid || {})) {
    if (!known.has(id)) errors.push(`${at}.paid.${id}: name a connection that exists`);
    if (!PAID_USE.includes(/** @type {any} */ (use))) errors.push(`${at}.paid.${id} is skip or ask`);
  }
  return errors;
}

/**
 * The order the per-agent account orders (`sessions.accountPriorities`, before 12-19) come to, or null where none was
 * saved: each agent's logins in its order, the agents in the order they were saved, each a row that keeps the chat's
 * model. Going back where every order went back to its first account; ask first where one stopped at an account it
 * could not use; a login whose order blocked paid use skips it.
 * @param {unknown} priorities @returns {FallbackOrder | null}
 */
export function fallbackOrderFrom(priorities) {
  if (!record(priorities)) return null;
  const policies = Object.values(/** @type {Record<string, any>} */ (priorities)).filter((p) => record(p) && Array.isArray(p.order) && p.order.length);
  if (!policies.length) return null;
  /** @type {FallbackRow[]} */
  const rows = [];
  /** @type {Record<string, "skip" | "ask">} */
  const paid = {};
  for (const p of policies)
    for (const id of p.order) {
      if (typeof id !== "string" || rows.some((r) => r.upstream === id)) continue;
      rows.push({ upstream: id, model: null });
      if (p.blockPaid === true || Object.hasOwn(p, "monthlyLimitCents")) paid[id] = "skip";
    }
  return { rows, then: policies.some((p) => p.onPaymentDenied === "stop") ? "ask" : "next", goBack: policies.every((p) => p.returnToPrimary === true), goOn: false, paid };
}

/**
 * How the account level (core/account-priority.js) walks the order: going back to the first login once a fresh reading
 * says it has room again (`goBack`); where the order asks first, a login it cannot use stops the walk there rather than
 * passing over it.
 * @param {any} cfg @returns {OrderRules}
 */
export function orderRules(cfg) {
  const fo = cfg?.sessions?.fallbackOrder;
  return { returnToPrimary: fo?.goBack !== false, onPaymentDenied: fo?.then === "ask" ? "stop" : "skip" };
}

/**
 * The logins of `agent`'s that keep the chat's model, in the order's order, with the order's rules: what the account
 * level walks for a chat on that agent. Null where none is listed.
 * @param {any} cfg @param {string} agent @returns {LoginPolicy | null}
 */
export function loginOrder(cfg, agent) {
  const order = fallbackRows(cfg).filter((r) => r?.model == null && isLogin(cfg, r.upstream, agent)).map((r) => r.upstream);
  return order.length ? { order, ...orderRules(cfg) } : null;
}

/** Why paid use of the connection `id` is passed over, or null where the order asks first. @param {any} cfg @param {string} id */
export function paidUseBlock(cfg, id) {
  return cfg?.sessions?.fallbackOrder?.paid?.[id] === "skip" ? "Your Fallback order skips paid use of this connection." : null;
}

/**
 * `agent`'s logins in the order as one account order, the shape `/account-priorities` and `filament account-order`
 * read: its logins, the order's rules, and paid use blocked where the order skips it on each of them. Null where none
 * is listed.
 * @param {any} cfg @param {string} agent
 */
export function accountOrderView(cfg, agent) {
  const policy = loginOrder(cfg, agent);
  return policy && { ...policy, blockPaid: policy.order.every((id) => paidUseBlock(cfg, id) != null) };
}

/**
 * The order with `agent`'s logins that keep the chat's model set as one account order says (`accountOrderView`'s
 * shape), or taken out where it is null: they take the place of the first of them, or go last where none was listed;
 * its rules become the order's; its paid use, where it says one, each of its logins'.
 * @param {any} cfg @param {string} agent @param {{ order: string[], returnToPrimary?: boolean, onPaymentDenied?: string, blockPaid?: boolean } | null} policy
 * @returns {FallbackOrder}
 */
export function withAccountOrder(cfg, agent, policy) {
  const fo = cfg?.sessions?.fallbackOrder || {};
  const rows = fallbackRows(cfg);
  const mine = (/** @type {FallbackRow} */ r) => r?.model == null && isLogin(cfg, r.upstream, agent);
  const at = rows.findIndex(mine);
  const kept = rows.filter((r) => !mine(r));
  const listed = (policy?.order || []).map((upstream) => ({ upstream, model: null }));
  const place = at < 0 ? kept.length : rows.slice(0, at).filter((r) => !mine(r)).length;
  /** @type {Record<string, "skip" | "ask">} */
  const paid = { ...(record(fo.paid) ? fo.paid : {}) };
  for (const id of policy?.order || []) {
    if (policy?.blockPaid === true) paid[id] = "skip";
    else if (policy?.blockPaid === false) delete paid[id];
  }
  return {
    rows: [...kept.slice(0, place), ...listed, ...kept.slice(place)],
    then: policy?.onPaymentDenied === undefined ? (fo.then ?? "next") : policy.onPaymentDenied === "stop" ? "ask" : "next",
    goBack: policy?.returnToPrimary ?? fo.goBack ?? true,
    goOn: fo.goOn ?? false,
    paid,
  };
}

const canon = (/** @type {unknown} */ v) => JSON.stringify(v, (_, x) => (record(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/**
 * Whether the order `now` lets a chat do more by itself than `was` did — the press rule's (session-settings.js
 * `configAsksLess`): a row added or moved up, going on with the next row where it asked first, going on after a cut,
 * paid use asked about where it was passed over. Rows taken out, asking first and passing over paid use ask less.
 * @param {any} was @param {any} now
 */
export function orderWidens(was, now) {
  const [a, b] = [was?.sessions?.fallbackOrder, now?.sessions?.fallbackOrder];
  const [before, after] = [fallbackRows(was).map(canon), fallbackRows(now).map(canon)];
  let i = 0;
  for (const row of after) {
    while (i < before.length && before[i] !== row) i++;
    if (i++ >= before.length) return true;
  }
  if ((b?.then ?? "next") === "next" && (a?.then ?? "next") !== "next") return true;
  if (b?.goOn === true && a?.goOn !== true) return true;
  return fallbackRows(now).some((r) => !paidUseBlock(now, r.upstream) && paidUseBlock(was, r.upstream));
}

/**
 * The order without the connections `ids` (core/routing.js `withoutUpstreams`): their rows and their paid use go.
 * @param {any} fo @param {ReadonlySet<string>} ids
 */
export function orderWithout(fo, ids) {
  if (!record(fo)) return fo;
  return {
    ...fo,
    rows: (Array.isArray(fo.rows) ? fo.rows : []).filter((/** @type {any} */ r) => !ids.has(r?.upstream)),
    paid: Object.fromEntries(Object.entries(record(fo.paid) ? fo.paid : {}).filter(([id]) => !ids.has(id))),
  };
}

/**
 * Whether a chat goes on in a new turn on another login when a confirmed plan limit cuts a turn short: the order's
 * `goOn`, or the chat's own consent (`model.accountRecovery`) given before the one order. @param {any} cfg @param {any} session the chat's own layer
 */
export const goesOnAfterCut = (cfg, session) => cfg?.sessions?.fallbackOrder?.goOn === true || session?.model?.accountRecovery === true;

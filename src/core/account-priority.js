// @ts-check
// A priority is local to this machine. Its entries name connections, never labels or logins.
import { accountStyle, agentKey, KNOWN_AGENTS } from "./catalogues.js";
import { CODEX_SPEEDS, isAgentUpstream } from "./schema.js";
import { findUpstream, renderUpstreamModel } from "./routing.js";
import { prefixRouteOf } from "./providers.js";
import { effortOf } from "./model-choice.js";
import { capsAt, levelOfName, placeOfName, readModelName } from "./model-caps.js";
import { allowedEffortsFor, mergeRules } from "./shaping.js";
import { bounds, planStop } from "./agent-limits.js";

const record = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function priorityProblem(cfg, agent, policy) {
  if (!record(policy) || !Array.isArray(policy.order) || !policy.order.length || Object.keys(policy).some((key) => !["order", "onPaymentDenied", "blockPaid", "monthlyLimitCents", "returnToPrimary"].includes(key)))
    return "give an order with at least one connection ID";
  if (Object.hasOwn(policy, "returnToPrimary") && typeof policy.returnToPrimary !== "boolean")
    return "choose whether to return to the primary account after a reset";
  if (Object.hasOwn(policy, "onPaymentDenied") && !["stop", "skip"].includes(policy.onPaymentDenied))
    return "choose stop or skip for an account without payment approval";
  if (Object.hasOwn(policy, "blockPaid") && (typeof policy.blockPaid !== "boolean" || Object.hasOwn(policy, "monthlyLimitCents")))
    return "set blockPaid to true or false and remove the legacy monthlyLimitCents setting";
  if (Object.hasOwn(policy, "monthlyLimitCents") && (!Number.isSafeInteger(policy.monthlyLimitCents) || policy.monthlyLimitCents < 0))
    return "give the monthly ceiling as a non-negative whole number of US cents";
  const type = agent === "cursor" ? "cursor-sdk" : KNOWN_AGENTS.find((a) => a.id === agent)?.type || "acp";
  const seen = new Set();
  for (const id of policy.order) {
    const up = (cfg.upstreams || []).find((u) => u.id === id);
    if (typeof id !== "string" || !isAgentUpstream(up) || up.type !== type || agentKey(up) !== agent || !accountStyle(up))
      return "each entry must name a local account of this coding agent";
    if (seen.has(id)) return "list each account only once";
    seen.add(id);
  }
  return null;
}

export function accountPriorityErrors(cfg) {
  const priorities = cfg.sessions?.accountPriorities;
  if (priorities === undefined) return [];
  if (!record(priorities)) return ["sessions.accountPriorities must map coding agents to account orders"];
  const errors = [];
  for (const [agent, policy] of Object.entries(priorities)) {
    const problem = priorityProblem(cfg, agent, policy);
    if (problem) errors.push(`sessions.accountPriorities.${agent}: ${problem}`);
  }
  return errors;
}

/**
 * The calling chat or worker supplies its own destination check. A plain model check that
 * succeeds because a different backup could run is not enough here.
 * @typedef {{ upstream: string, identity?: import("./agent-limits.js").Identity | null }} Attempt
 * @typedef {{ model: string, automatic?: string, pinned?: boolean, within?: readonly string[],
 *   previous?: { upstream: string, at: number } | null,
 *   effort?: string | null, codexSpeed?: string, tried?: readonly Attempt[], signal?: AbortSignal }} AccountRequest
 * @typedef {{ cfg: any, families: readonly import("./model-families.js").Family[], now: number,
 *   account: (id: string) => any, problem: (model: string, id: string, sent: string) => string | null,
 *   payments?: { problem: (id: string, billing: string) => string | null },
 *   held?: (id: string, sent: string) => string | null }} AccountBook
 * @typedef {{ upstream: string, model: string | null, reason: string | null, refresh: boolean,
 *   billing?: "metered" | "extra" | "plan" | null, stop?: boolean }} AccountRow
 * @typedef {{ rows: AccountRow[], chosen: AccountRow | null, error: string | null }} AccountSelection
 */

// Expand only an agent's plain catalogue prefix. A custom route supplies its own closed list.
function onRoute(place, base, id) {
  const { route, sent } = place;
  if (id === route.upstream) return true;
  const known = KNOWN_AGENTS.find((a) => a.id === route.upstream);
  const prefix = known?.prefix ?? route.upstream;
  if (route.match === `${prefix}/*` && prefixRouteOf({ routes: [route] }, route.upstream)) return true;
  return (route.fallbacks || []).some((f) => f.upstream === id &&
    renderUpstreamModel(f.upstreamModel ?? route.upstreamModel, base, route.captures) === sent);
}

/** @param {AccountBook} book @param {string} id @param {string} sent */
function offered(book, id, sent) {
  for (const family of book.families) {
    if (family.upstream !== id || family.kind === "other" || family.onMachine) continue;
    for (const member of family.members) {
      const dest = placeOfName(book.cfg, member.id);
      if (dest?.up?.id === id && dest.sent === sent) return { family, model: member.id, rules: dest.rules };
    }
  }
  return null;
}

function tuningProblem(request, book, origin, place, source, dest) {
  const { family, model } = dest;
  const up = findUpstream(book.cfg, family.upstream);
  const level = request.effort || levelOfName(book.cfg, request.model);
  const rules = mergeRules(book.cfg.rules, up.rules, place.route.rules);
  const allows = (active) => allowedEffortsFor(place.sent, active, capsAt(book.cfg, up, place.sent, active)).has(level);
  if (up.type === "acp" && up.acp?.modelSelection === "none") return "The agent chooses its own model.";
  if (level && (effortOf(model, level, book).level !== level || !allows(rules) || !allows(dest.rules)))
    return "The model cannot use that effort.";
  if (origin.acp?.effortTemplate !== up.acp?.effortTemplate) return "The agent sends effort differently.";
  if (family.noTools || !capsAt(book.cfg, up, place.sent, rules).tools.available) return "The model does not take tools.";
  if (up.type === "codex") {
    const speed = request.codexSpeed ?? "inherit";
    const offer = family.codexSpeed;
    if (!CODEX_SPEEDS.includes(speed) || (speed === "inherit"
      ? (source?.family.codexSpeed?.default ?? null) !== (offer?.default ?? null)
      : !offer?.supported || (speed === "fast" && !offer.fast))) return "Codex cannot keep that speed.";
  }
  const scope = ["permissions", "mode", "modeAliases", "cwdSource", "cwdPattern", "cwdDefault", "cwdFromUserMessages", "cwdAllowlist", "clientBridge", "nativeTools"];
  if (scope.some((key) => JSON.stringify(up.acp?.[key]) !== JSON.stringify(origin.acp?.[key])))
    return "The agent's permissions, folder or mode differ.";
  const name = up.id === origin.id ? request.model : model;
  return book.problem(name, up.id, place.sent) || book.held?.(up.id, place.sent) || null;
}

/** A plan with extra spending switched on can cross its included allowance in a single turn.
 * @param {any} account @returns {"plan" | "extra" | "metered" | null} */
export function automaticBilling(account) {
  if (account?.signedOut || !account?.identity || account.identity.kind === "none") return null;
  if (account.identity.billing === "metered") return "metered";
  if (account.identity.billing !== "plan") return null;
  const extra = account.extra;
  return extra?.enabled || extra?.using || account.extraCovers || account.credits?.has || account.credits?.unlimited ||
    (extra?.enabled !== false && !extra?.off && (extra?.status === "allowed" || extra?.status === "warning")) ? "extra" : "plan";
}

/** @param {any} policy */
export function paidUseBlock(policy) {
  if (Object.hasOwn(policy, "monthlyLimitCents"))
    return "A saved spending ceiling blocks automatic paid use. This agent cannot guarantee a cap.";
  return policy.blockPaid === true ? "Automatic paid use is blocked for this account order." : null;
}

const loginOf = (identity) => String(identity?.email || "").trim().toLowerCase();
// A paid extension on one connection cannot restore included usage on an alias.
const includedSpent = (account, sent) => account.windows.some((w) => w.state === "spent" && bounds(w, sent));
export const currentReading = (at, now) => Number.isFinite(at) && at <= now && now - at < 60_000;

// Sign-in and included quota can be reported independently of paid extensions.
export function billingCurrent(account, agent, now) {
  if (account?.identity?.billing !== "plan") return true;
  if (agent === "codex") return !!account.credits && currentReading(account.creditReading?.at, now);
  if (agent === "claude-code" || agent === "grok-build")
    return typeof account.extra?.enabled === "boolean" && currentReading(account.extraReading?.at, now);
  return true;
}

/** @param {AccountRequest} request @param {AccountBook} book @param {string} sent @param {AccountRow} row */
function statusProblem(request, book, sent, row, policy) {
  const { upstream } = row;
  const tried = request.tried || [];
  if (tried.some((t) => t.upstream === upstream)) return "Already tried this account.";
  const account = book.account(upstream);
  if (!account?.identity || !currentReading(account.identityAt, book.now)) {
    row.refresh = true;
    if (policy.onPaymentDenied === "stop") row.stop = true;
    return "Check the sign-in again.";
  }
  const identity = account.identity;
  if (account.signedOut || identity.kind === "none") return "This account is signed out.";
  if (!billingCurrent(account, request.automatic, book.now)) {
    row.refresh = true;
    if (policy.onPaymentDenied === "stop") row.stop = true;
    return "Check the plan's extra usage and payment settings again.";
  }
  const billing = row.billing = automaticBilling(account);
  if (billing !== "plan") {
    const denied = !billing ? "Unknown billing for this account." : paidUseBlock(policy) ||
      (book.payments ? book.payments.problem(upstream, billing) : "Separate payment approval is required.");
    if (denied) {
      if (policy.onPaymentDenied === "stop") row.stop = true;
      return denied;
    }
  }
  const login = loginOf(identity);
  if (tried.some((t) => !t.identity?.billing || (t.identity.billing === identity.billing &&
      (!login || !loginOf(t.identity) || loginOf(t.identity) === login))))
    return "Cannot confirm a different plan from one already tried.";
  const windows = account.windows.filter((w) => bounds(w, sent));
  if (planStop(account, sent)) {
    // A fresh sign-in says nothing about the time or scope of a prior refusal.
    row.refresh = windows.some((w) => w.state === "spent" &&
      (!currentReading(w.at, book.now) || (w.id === "seven_day_overage_included" && !w.models?.length)));
    return "The plan is used up for this model.";
  }
  // An API login need not report a subscription. It must still respect any
  // refusal it did report. Extra coverage applies only to its actual windows.
  const current = (w) => currentReading(w.at, book.now) && w.state !== "reset" && (w.resetsAt == null || w.resetsAt > book.now) &&
    ((w.state === "spent" && account.extraCovers && billing === "extra") ||
      ((w.state === "ok" || w.state === "warning") && (Number.isFinite(w.usedPercent) || w.status === "allowed" || w.status === "warning")));
  if ((!windows.length && billing !== "metered") || !windows.every(current)) {
    row.refresh = true;
    return "Check current plan usage for this model.";
  }
  // Check known aliases without refreshing them or exposing who signed in.
  for (const up of book.cfg.upstreams) {
    if (up.id === upstream || !isAgentUpstream(up) || agentKey(up) !== request.automatic) continue;
    const other = book.account(up.id);
    if (!other || (other.identity?.billing && other.identity.billing !== identity.billing) ||
        (!planStop(other, sent) && !includedSpent(other, sent))) continue;
    const alias = loginOf(other.identity);
    if (login && alias && login !== alias) continue;
    return "Another connection may use the same plan, which is used up.";
  }
  return null;
}

/**
 * Null leaves a manual or pinned choice to its own route. An automatic choice with no
 * destination is a refusal. Nothing falls through to an ordinary route's backups.
 * @param {AccountRequest} request @param {AccountBook} book @returns {AccountSelection | null}
 */
export function accountChoices(request, book) {
  const agent = request.automatic;
  if (!agent || request.pinned) return null;
  const { cfg } = book;
  const stop = (error) => ({ rows: [], chosen: null, error });
  if (request.signal?.aborted) return stop("Stopped before choosing an account.");
  const priorities = cfg.sessions?.accountPriorities;
  const policy = record(priorities) && Object.hasOwn(priorities, agent) && priorities[agent];
  if (!policy || priorityProblem(cfg, agent, policy)) return stop("Check the saved account order for this coding agent.");
  const place = placeOfName(cfg, request.model);
  const origin = place && cfg.upstreams.find((up) => up.id === place.route.upstream);
  if (!place || !isAgentUpstream(origin) || agentKey(origin) !== agent || !place.sent)
    return stop("This model no longer leads to the selected coding agent.");
  const source = offered(book, origin.id, place.sent);
  const { base } = readModelName(cfg, request.model);
  /** @type {AccountRow[]} */
  const rows = [];
  for (const id of policy.order) {
    /** @type {AccountRow} */
    const row = { upstream: id, model: null, reason: null, refresh: false };
    rows.push(row);
    const up = findUpstream(cfg, id);
    if (!up) row.reason = "This account is switched off.";
    else if (id !== origin.id && cfg.rules?.resilience?.failover !== true) row.reason = "Backups are off for this machine.";
    else if (up.type !== origin.type || !onRoute(place, base, id)) row.reason = "This route does not allow that account.";
    else {
      const dest = offered(book, id, place.sent);
      if (!dest) row.reason = "This account does not offer the same model.";
      else {
        row.model = id === origin.id ? request.model : dest.model;
        if (request.within && !request.within.includes(row.model)) row.reason = "Outside the allowed model list.";
        else row.reason = tuningProblem(request, book, origin, place, source, dest) || statusProblem(request, book, place.sent, row, policy);
      }
    }
  }
  // Preserve a working session. A reset timer alone is never evidence of room.
  const previous = request.previous;
  const index = previous ? rows.findIndex((row) => row.upstream === previous.upstream) : -1;
  if (previous && index > 0) {
    const primary = rows[0];
    const windows = book.account(primary.upstream)?.windows?.filter((w) => bounds(w, place.sent)) || [];
    const renewed = policy.returnToPrimary && primary.billing === "plan" && !primary.reason &&
      windows.length && windows.every((w) => w.at > previous.at && (w.state === "ok" || w.state === "warning"));
    if (!renewed) rows.unshift(...rows.splice(index, 1));
  }
  const first = rows.find((row) => row.stop || !row.reason);
  const chosen = first && !first.reason ? first : null;
  return { rows, chosen, error: chosen ? null : "No eligible account. " + rows.filter((r) => r.reason).map((r) => `${r.upstream}: ${r.reason}`).join(" ") };
}

/**
 * Refresh only accounts that could be next. Re-read the route, limits and permissions
 * after waiting, and never grow this attempt's set of approved destinations.
 * @param {AccountRequest} request @param {() => AccountBook} read @param {(id: string) => Promise<unknown>} refresh
 */
export async function selectAccount(request, read, refresh) {
  const book = read();
  let result = accountChoices(request, book);
  if (!result || !result.rows.length) return result;
  const place = placeOfName(book.cfg, request.model);
  const approved = new Set(result.rows.filter((row) => row.refresh || !row.reason).map((row) => row.upstream));
  const remaining = new Set(approved);
  const policy = book.cfg.sessions.accountPriorities[request.automatic || ""];
  const primary = request.previous && policy.returnToPrimary ? policy.order[0] : null;
  while (remaining.size) {
    // A healthy backup otherwise hides the stale reading that could confirm a reset.
    const checkPrimary = remaining.has(primary) && result.rows.find((row) => row.upstream === primary && row.refresh);
    const next = checkPrimary || result.rows.find((row) => row.stop || !row.reason || (row.refresh && remaining.has(row.upstream)));
    if (!next?.refresh || !remaining.has(next.upstream)) break;
    remaining.delete(next.upstream);
    try {
      await refresh(next.upstream);
    } catch {
      // Only a fresh reading counts. A failed check can still leave another account eligible.
    }
    const current = read();
    const destination = placeOfName(current.cfg, request.model);
    result = accountChoices(request, current);
    if (!result || !result.rows.length) return result;
    if (destination?.sent !== place?.sent || destination?.route.upstream !== place?.route.upstream ||
        result.rows.some((row) => (!row.reason || row.refresh) && !approved.has(row.upstream)))
      return { rows: [], chosen: null, error: "The model or approved accounts changed. Choose again." };
  }
  return result;
}

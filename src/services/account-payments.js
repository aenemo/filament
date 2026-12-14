// @ts-check
// Automatic payment approval belongs to this host process. Neither an account
// order nor a settings import can grant it. A restart requires a new decision.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { accountStyle, agentKey } from "../core/catalogues.js";
import { automaticBilling, billingCurrent, currentReading, paidUseBlock } from "../core/account-priority.js";
import { findUpstream } from "../core/routing.js";
import { isAgentUpstream } from "../core/schema.js";

/** @param {{ config: { get: () => any, onChange: (fn: (cfg: any) => void) => unknown },
 *   accounts: import("./agent-accounts.js").AgentAccounts, now?: () => number }} options */
export function createAccountPayments({ config, accounts, now = Date.now }) {
  const grants = new Map();
  const reviews = new Map();
  const active = new Map();

  function read(id) {
    const cfg = config.get();
    const up = findUpstream(cfg, id);
    const order = isAgentUpstream(up) && accountStyle(up) ? cfg.sessions?.accountPriorities?.[agentKey(up)] : null;
    const account = accounts.view(id);
    const billing = automaticBilling(account);
    const t = now();
    const reason = !Array.isArray(order?.order) || !order.order.includes(id) ? "Outside the approved order."
      : billing !== "metered" && billing !== "extra" ? "No automatic payment is available for this account."
      : paidUseBlock(order);
    const changed = (entry) => reason || entry.billing !== billing || !isDeepStrictEqual(entry.up, up) ||
      !isDeepStrictEqual(entry.identity, account?.identity);
    const grant = grants.get(id);
    if (grant && (t < grant.at || t >= grant.until || changed(grant))) grants.delete(id);
    const review = reviews.get(id);
    if (review && changed(review)) reviews.delete(id);
    const check = !currentReading(account?.identityAt, t) ? "Check the sign-in again."
      : up && !billingCurrent(account, agentKey(up), t) ? "Check the plan's extra usage and payment settings again." : null;
    return { up, account, billing: up && !check ? billing : null, grant: grants.get(id), t, reason: reason || check };
  }

  // A sign-out or removal followed by re-adding the same login cannot revive
  // permission. A turn that is already underway keeps its slot until it ends.
  config.onChange(() => { for (const id of new Set([...grants.keys(), ...reviews.keys()])) read(id); });
  accounts.onChange((id) => { if (grants.has(id) || reviews.has(id)) read(id); });

  function problem(id, billing) {
    const state = read(id);
    if (state.reason) return state.reason;
    if (!state.grant || state.billing !== billing) return "Separate payment approval is required.";
    return active.has(id) ? "An automatic paid turn is already using this account." : null;
  }

  return {
    problem,
    needsCheck(id, review) {
      const state = read(id);
      return !!review && reviews.get(id)?.id === review && !state.billing;
    },
    approve(id, consent) {
      const { up, account, billing, reason, t } = read(id);
      if (reason || consent?.uncapped !== true || consent.billing !== billing ||
          !Number.isSafeInteger(consent.until) || consent.until <= t || consent.until - t > 3_600_000) return false;
      reviews.delete(id);
      grants.set(id, { at: t, until: consent.until, up, identity: account?.identity, billing });
      return true;
    },
    revoke(id) {
      reviews.delete(id);
      return grants.delete(id);
    },
    // Take the slot synchronously after selection. Check it once more just
    // before sending, even if the agent took time to open its session.
    reserve(id, billing) {
      if (problem(id, billing)) return null;
      const grant = grants.get(id);
      const slot = {};
      active.set(id, slot);
      return {
        current({ underway = false } = {}) {
          const state = read(id);
          return active.get(id) === slot && (underway || !state.reason) && state.grant === grant;
        },
        release() {
          if (active.get(id) === slot) active.delete(id);
        },
      };
    },
    // These are the agent's own readings. Keep its balance in its own units,
    // separate from both the monthly figures and Filament's cost estimates.
    view(id) {
      const { up, account, grant, billing, reason, t } = read(id);
      // A confirmation opened for one sign-in cannot approve a later login of the same billing type.
      if (!reason && !grant && !reviews.has(id)) reviews.set(id, { id: randomUUID(), up, identity: account?.identity, billing });
      const { extra, credits, extraReading, creditReading } = account || {};
      return {
        billing, until: grant?.until ?? null, remainingMs: grant ? grant.until - t : null, busy: active.has(id),
        review: reason || grant ? null : reviews.get(id)?.id ?? null, reason,
        credits: credits && creditReading ? {
          source: creditReading.source, at: creditReading.at, has: credits.has, unlimited: credits.unlimited, balance: credits.balance,
        } : null,
        extra: extra && extraReading ? {
          source: extraReading.source, at: extraReading.at, spent: extra.spent, limit: extra.limit, currency: extra.currency,
        } : null,
      };
    },
  };
}

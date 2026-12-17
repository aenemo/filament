// @ts-check
// One chat send owns its choice from context preparation to the bridge's first prompt.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { accountChoices, automaticBilling, currentReading, selectAccount } from "../../core/account-priority.js";
import { bounds, planStop, sameIdentity } from "../../core/agent-limits.js";
import { agentAccountFolder } from "../../core/catalogues.js";
import { placeOfName } from "../../core/model-caps.js";
import { classifyFailure, errorKindOf } from "../../adapters/agents/acp/failures.js";
import { agentTurnModel } from "../engine.js";

/** @typedef {import("../../core/account-priority.js").AccountBook} AccountBook
 * @typedef {import("../../core/account-priority.js").AccountRequest} AccountRequest
 * @typedef {ReturnType<typeof import("../../services/account-payments.js").createAccountPayments>} Payments
 * @typedef {{ body: any, composition: any, handover: { from: string, text: string, after?: number, held?: { part: string, rest: string } } | null, line: number | null, seen?: string }} AccountTransfer
 * @typedef {(upstream: string, model: string) => Promise<AccountTransfer | null>} PrepareTransfer
 * @typedef {NonNullable<Awaited<ReturnType<ReturnType<typeof createAccountRoutes>>>["route"]>} AccountRoute
 */

function quotaRefusal(e, account, model, now) {
  if (classifyFailure(e).kind !== "limit") return false;
  const kind = errorKindOf(e, () => true);
  if (kind === "usageLimitExceeded") return true;
  if (kind && kind !== "rate_limit" && kind !== "rateLimitExceeded") return false;
  return !!planStop(account, model) && account.windows.some((w) =>
    w.state === "spent" && bounds(w, model) && currentReading(w.at, now));
}

/** @param {{ read: () => AccountBook, fresh: () => Promise<unknown>, refresh: (id: string) => Promise<unknown>, payments: Payments }} deps */
export function createAccountRoutes({ read, fresh, refresh, payments }) {
  // Each process can recognize its own plan receipts without putting sign-in
  // details in the chat. A restart requires a new confirmed parent turn.
  const plans = new Map();
  function planFor(upstream, identity, cfg) {
    const up = cfg.upstreams.find((u) => u.id === upstream);
    const prior = plans.get(upstream);
    const home = agentAccountFolder(up);
    if (prior && prior.home === home && isDeepStrictEqual(prior.identity, identity)) return prior.id;
    const id = randomUUID();
    plans.set(upstream, { id, home, identity });
    return id;
  }

  // A worker has no reservation of its own. It may only inherit a plan
  // still eligible for this exact model and account, never a paid start.
  function workerModel(choice) {
    if (!choice?.plan || choice.billing !== "plan") return "";
    const book = read();
    const { upstream, model, agent, destination } = choice;
    const plan = plans.get(upstream);
    if (plan?.id !== choice.plan || !isDeepStrictEqual(plan.identity, book.account(upstream)?.identity)) return "";
    const dest = placeOfName(book.cfg, destination);
    if (!dest || dest.up?.id !== upstream || agentAccountFolder(dest.up) !== plan.home) return "";
    const active = accountChoices({ model, automatic: agent, within: [destination] }, book)?.chosen;
    return active && active.upstream === upstream && active.billing === "plan" ? destination : "";
  }

  /**
   * @param {AccountRequest & { wire: string, from?: string | null, current: () => boolean, verify?: () => Promise<string | null>, starting?: (upstream: string) => void }} request
   */
  async function prepare(request) {
    const { cfg } = read();
    const place = placeOfName(cfg, request.model);
    const sent = agentTurnModel(cfg, request.wire);
    const changed = "The account, model or chat settings changed. Choose again.";
    const stopped = "Stopped before sending to the coding agent.";
    if (!place || !sent || sent.resume || sent.mode || sent.upstream !== place.route.upstream)
      return { route: null, error: "Choose a coding agent model without a session or mode override." };
    /** @type {import("../../core/account-priority.js").Attempt[]} */
    const tried = [...(request.tried || [])];
    /** @type {import("../../core/account-priority.js").Attempt[] | null} */
    let interrupted = null;
    /** @type {{ completed: string[], commands: number, files: string[], reason: string } | null} */
    let work = null;
    const selection = () => ({ ...request, tried });
    const problem = () => request.signal?.aborted ? stopped : !request.current() || read().cfg !== cfg ? changed : null;
    if (problem()) return { route: null, error: problem() };
    await fresh();
    if (problem()) return { route: null, error: problem() };
    const select = async () => selectAccount(selection(), read, async (id) => {
      if (!problem()) await refresh(id);
    });
    const first = await select();
    if (problem()) return { route: null, error: problem() };
    if (!first?.chosen) return { route: null, error: first?.error || changed, selection: first };
    const available = new Set(first.rows.filter((r) => !r.reason || r.refresh).map((r) => r.upstream));
    let picked = first.chosen;
    let identity = read().account(picked.upstream)?.identity;
    if (!identity) return { route: null, error: changed };
    /** @type {ReturnType<Payments["reserve"]>} */
    let slot = null;
    let prompts = 0;
    /** @type {string | null} */
    let plan = null;
    /** @type {PrepareTransfer | null} */
    let migrate = null;
    /** @type {AccountTransfer | null} */
    let transfer = null;
    // The reservation in this send's own name must not block itself.
    const choices = (book) => accountChoices(selection(), { ...book, payments: {
      problem: (id, billing) => slot && id === picked.upstream && billing === picked.billing && slot.current()
        ? null : payments.problem(id, billing),
    } });
    const eligible = () => {
      const why = problem();
      if (why) return why;
      const book = read();
      if (!isDeepStrictEqual(identity, book.account(picked.upstream)?.identity)) return changed;
      const checked = choices(book);
      const row = checked?.chosen;
      return row && row.upstream === picked.upstream && row.billing === picked.billing && row.model === picked.model
        ? null : checked?.error || changed;
    };
    const release = () => {
      slot?.release();
      slot = null;
    };
    const route = {
      get upstream() { return picked.upstream; },
      get model() { return picked.model; },
      previewBackup() {
        const after = [...tried, { upstream: picked.upstream, identity }];
        return accountChoices({ ...request, tried: after }, read());
      },
      get more() { return !!migrate && tried.length + 1 < available.size; },
      get transfer() { return transfer; },
      /** @param {PrepareTransfer} prepare */
      allowTransfer(prepare) { migrate = prepare; },
      eligible,
      release,
      // Preparation can outlast a reading. Never choose a new destination here.
      // The synchronous guard after this wait still checks the original identity.
      /** @param {boolean} [carried] Whether the bridge prepared earlier turns for this prompt. */
      async refreshAccount(carried) {
        if (prompts || problem()) return;
        const book = read();
        if (!isDeepStrictEqual(identity, book.account(picked.upstream)?.identity)) return;
        if (choices(book)?.rows.some((row) => row.upstream === picked.upstream && row.refresh))
          await refresh(picked.upstream);
        // An import has history but no local account (null). A first message has neither.
        if (carried === false && (request.verify || (request.from !== undefined && request.from !== picked.upstream)))
          throw Object.assign(new Error("The destination account could not receive the chat history."), { code: "ACCOUNT_CHANGED" });
        if (carried && request.verify) {
          const hold = await request.verify();
          if (problem()) return;
          if (hold) throw Object.assign(new Error(hold), { code: "ACCOUNT_CHANGED" });
        }
      },
      begin(id, wire) {
        if (id !== picked.upstream || wire !== request.wire) return changed;
        const why = eligible();
        if (why) return why;
        if (picked.billing !== "plan") {
          slot = payments.reserve(id, picked.billing);
          if (!slot) return "Automatic payment approval is no longer available.";
        }
        plan = picked.billing === "plan" ? planFor(id, identity, cfg) : null;
        request.starting?.(id);
        return null;
      },
      beforePrompt(account, sending = true) {
        // A later prompt belongs to the same operation. A stale usage report
        // is no reason to interrupt it or replay the original message.
        const active = read().account(picked.upstream);
        const why = prompts === 0 ? eligible() :
          !sameIdentity(identity, active?.identity) || automaticBilling(active) !== picked.billing ||
            (slot && !slot.current({ underway: true })) ? changed : null;
        if (why || !sameIdentity(identity, account))
          throw Object.assign(new Error(why || changed), { code: "ACCOUNT_CHANGED" });
        if (sending) prompts++;
      },
      workerModel() { return workerModel(route.receipt()); },
      receipt() {
        const upstream = picked.upstream;
        const from = tried.at(-1)?.upstream || request.from || request.previous?.upstream || first.rows[0].upstream;
        const previous = first.rows.find((r) => r.upstream === from);
        const reason = tried.length ? "Plan limit reached." :
          !request.previous && request.from && !previous?.reason ? "Selected by account order." :
          !previous ? "The account order changed." :
          !previous.reason ? "The preferred plan has room again." :
          previous.reason === "The plan is used up for this model." ? "Plan limit reached." :
          "The earlier account was ineligible for this model. Check the account preview.";
        return { agent: request.automatic, model: request.model, destination: picked.model, upstream, at: read().now, billing: picked.billing,
          ...(plan ? { plan } : {}),
          ...(from !== upstream ? { from, reason } : {}) };
      },
      get interrupted() { return interrupted; },
      get work() { return work; },
      prepareInterruption(e, evidence) {
        const book = read();
        const active = book.account(picked.upstream);
        if (!prompts || !sameIdentity(identity, active?.identity) || !quotaRefusal(e, active, place.sent, book.now)) return null;
        const proof = evidence();
        return {
          work: proof,
          commit() {
            interrupted = [...tried, { upstream: picked.upstream, identity }];
            work = proof;
          },
        };
      },
      async handOn(e) {
        if (prompts !== 1 || !migrate || !route.more || problem()) return false;
        const book = read();
        const account = book.account(picked.upstream);
        if (!sameIdentity(identity, account?.identity) || !quotaRefusal(e, account, place.sent, book.now)) return false;
        tried.push({ upstream: picked.upstream, identity });
        const next = await select();
        if (problem() || !next?.chosen || !available.has(next.chosen.upstream)) return false;
        const nextIdentity = read().account(next.chosen.upstream)?.identity;
        if (!nextIdentity || !next.chosen.model) return false;
        // An unavailable copy leaves the original refusal and its run intact.
        const carry = await migrate(next.chosen.upstream, next.chosen.model).catch(() => null);
        if (!carry || problem()) return false;
        transfer = carry;
        release();
        picked = next.chosen;
        identity = nextIdentity;
        plan = null;
        prompts = 0;
        return true;
      },
    };
    return { route, error: null, selection: first };
  }
  return Object.assign(prepare, { workerModel });
}

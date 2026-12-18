// @ts-check
// The failover loop: each candidate in order gets one try — an ACP agent runs its own turn, a provider is asked and
// its reply judged — and the first accepted reply is delivered. The same candidate is asked again after a compaction,
// the next one after a failure; when none answered, the last error goes to the client — naming the provider it met,
// as a delivered reply does, so Filament's own loops can tell a provider's failure from Filament's own refusal and try
// it again (HarnessV3-AtHome AH-F4); `x-should-retry: false` when its adapter judged another try pointless.
import { findUpstream } from "../../../core/routing.js";
import { LINE_HEADER, SEEN_HEADER } from "../../../adapters/agents/compactions.js";
import { namesAgentUpstream, namesMachineUpstream } from "../../../core/schema.js";
import { forAnotherMachine, modelsLentTo } from "../../../services/devices.js";
import { addsNothing } from "../../../core/conversation.js";
import { errorBody } from "../../../core/wire/errors.js";
import { saysBalanceGone } from "../../../core/provider-cause.js";
import { callWaits } from "../../../services/call-waits.js";
import { sendFailure } from "../respond.js";
import { createFailoverTrail, createAttempt, failureHead, unreachable } from "../dispatch/attempt.js";
import { errorWordsOf, judgeReply } from "../dispatch/verdict.js";
import { pdfsAsSent } from "../dispatch/pdfs.js";
import { deliverReply } from "../dispatch/reply.js";
import { stampComposed } from "./composed.js";
import { chatLeftOutOf, turnMemState } from "./situate.js";

/** @typedef {import("../../acp-turn.js").AcpTurnArgs} AcpTurnArgs */

/** What a request's record names of whose it is, as the route stage starts it: its attempts' records name the same. */
const LINEAGE = Object.freeze(["api", "replayOf", "agentOf", "subagentOf", "subagent", "forkFor", "jobId", "cwd"]);

/**
 * A coding agent's attempt that failed before its first word, after model calls of its own (`spent`, as acp-turn.js
 * hands it back): a record of its own, a child of the request's, so what it spent counts — on the session's spend, the
 * turn's facts and the chat's counts — priced and named as its own agent's while the next candidate serves. It is the
 * request's in every reader's eyes, its lineage the request's (`LINEAGE`): a sub-agent's attempt is a sub-agent's call,
 * a compaction fork's its job's, memory's own memory's. Its failure was judged where it failed: its close judges no
 * health.
 * @param {import("../context.js").RequestContext} ctx @param {import("../../deps.js").AppDeps} deps @param {any} spent
 */
function keepAttempt(ctx, { usage, finish }, spent) {
  const { req, format, body, route, headers, rec } = ctx;
  const { upstream, upstreamModel, error, tokens, acp, call, changes, ...costs } = spent;
  /** @type {Record<string, any>} */
  const lineage = {};
  for (const key of LINEAGE) if (rec[key] != null) lineage[key] = rec[key];
  const kept = usage.start({ format, model: body.model, route: route.match, upstream, upstreamModel, stream: body.stream === true, clientIp: req.socket.remoteAddress, ua: headers["user-agent"] || "", ...lineage });
  if (rec.memoryFor) kept.memoryFor = rec.memoryFor;
  kept.parentRequest = rec.id;
  kept.attempt = rec.attempt;
  kept.healthRecordedFor = upstream;
  // Its newest model call, the session's last request as a turn's is (finish.js), and what the attempt said of its cost.
  if (call) kept._lastModelCall = call;
  if (Array.isArray(changes) && changes.length) (kept.changes ||= []).push(...changes);
  if (rec.clientSession) kept.clientSession = rec.clientSession;
  if (rec.memory?.chain) kept.memory = { chain: rec.memory.chain };
  finish(kept, { status: "error", httpStatus: 502, error, tokens: { ...kept.tokens, ...tokens }, estimatedTokens: false, ...costs, acp });
}

/**
 * @param {{ turn: (args: AcpTurnArgs) => Promise<{ failedEarly: true, error: string, reason?: string, detail?: string | null, carried?: number, run?: { status: string, summary: Record<string, any> }, spent?: any, where?: NonNullable<AcpTurnArgs["failedBefore"]> } | void> }} agentTurn
 * @returns {import("../context.js").Stage}
 */
export const dispatch = (agentTurn) => async (ctx, deps) => {
  const { config, log, destination, finish } = deps;
  const cfg = config();
  const { res, format, body, raw, headers, requested, route, rec, candidates, t0 } = ctx;
  const trail = createFailoverTrail(rec);
  const automatic = ctx.pre?.api === "session" ? ctx.pre.accountRoute : null;
  // A turn of a coding agent's own goes to the agent whose cycle it shows, and to no other (HarnessV3-ACP AC3-9).
  const ownCycle = ctx.pre?.api === "session" ? ctx.pre.ownCycle ?? null : null;
  // The harness turn's lock: an agent's steps before its session is up are said on it (HarnessV3-FailurePoints §5.1
  // item 2).
  const lock = ctx.pre?.lock || null;
  /** @type {AcpTurnArgs["phase"]} */
  const phase = lock ? (p) => void lock.turns.setPhase(lock.key, lock.token, p) : null;
  /** @type {AcpTurnArgs["named"]} */
  const named = lock ? (requestId) => void lock.turns.renew(lock.key, lock.token, { requestId }) : null;
  // A session turn's seed made to fit (HarnessV3-FailurePoints D9): its record shows the composition the agent's new
  // session is seeded from, and says why. A turn that asks before room is made hands its word on as it is.
  const asked = ctx.pre?.reseed || null;
  /**
   * A body as a coding agent takes it: a PDF as its text (pdfs.js), said on the record where the turn's own words
   * are kept. @param {any} sent @param {string} agentId
   */
  const forAgent = async (sent, agentId) => {
    if (format !== "anthropic") return sent;
    const asSent = await pdfsAsSent(sent, { native: false, why: `${agentId} is a coding agent` });
    for (const note of asSent.notes) if (!rec.priorChanges?.includes(note)) (rec.priorChanges ||= []).push(note);
    return asSent.body;
  };
  /** @param {string} agentId @returns {AcpTurnArgs["reseed"]} */
  const reseedAt = (agentId) =>
    typeof asked === "function"
      ? async (said) => {
          const r = await asked(said);
          if (!("body" in r)) return r;
          if (r.composition) stampComposed(rec, r.composition, r.body, format);
          return { ...r, body: await forAgent(r.body, agentId) };
        }
      : asked;
  /**
   * What a session turn's chat says of an agent's session whose tools moved since it first read them (core/tools-read.js):
   * a request it composed again is stamped on the record, as a seed made to fit is. @param {string} agentId
   * @returns {AcpTurnArgs["toolsStale"]}
   */
  const toolsStaleAt = (agentId) => {
    const said = ctx.pre?.api === "session" ? ctx.pre.toolsStale ?? null : null;
    if (!said) return null;
    return async (o) => {
      const r = await said(o);
      if (!("body" in r)) return r;
      if (r.composition) stampComposed(rec, r.composition, r.body, format);
      return { ...r, body: await forAgent(r.body, agentId) };
    };
  };
  /**
   * Where the turn failed so far, on a provider's word: each agent that failed before its output (`failedEarly`), and
   * each provider's model that failed before the next candidate was asked.
   * @type {NonNullable<AcpTurnArgs["failedBefore"]>}
   */
  let failedBefore = [];
  /** The newest of the run's events the reply carried, where an agent handed the turn on in its stream (`failedEarly`). */
  let carried = 0;
  /**
   * The run an agent handed on to the route's next agent, still open (`failedEarly`'s `run`): its end as that agent
   * would have said it, said here where no later agent's turn ends the run — one that failed before its run began, a
   * provider's model next, none left, or a throw (`letRunGo`).
   * @type {{ status: string, summary: Record<string, any> } | null}
   */
  let heldRun = null;
  /** The held run ended, where it still runs: stopped where the person stopped it meanwhile, its live words let go. */
  const letRunGo = () => {
    const held = heldRun;
    heldRun = null;
    if (!held || !deps.runs || deps.runs.getRun(rec.id)?.endedAt != null) return;
    const mb = deps.runs.mailbox(rec.id);
    deps.runs.endRun(rec.id, mb.stopSignal.aborted || mb.forceSignal.aborted ? { ...held, status: "stopped" } : held);
    deps.liveWords?.end(rec.id);
  };
  /**
   * What a candidate's step comes to, a throw ending the held run first (`letRunGo`): nothing leaves it open.
   * @template T @param {Promise<T>} p @returns {Promise<T>}
   */
  const whileHeld = (p) =>
    p.catch((e) => {
      letRunGo();
      throw e;
    });
  /** Whether the route's candidate after the `i`th is a coding agent, which a hand-on keeps the run open for. @param {number} i */
  const agentNext = (i) => !ownCycle && i + 1 < candidates.length && !!destination(findUpstream(cfg, candidates[i + 1].upstream))?.agent;
  /** A call of Filament's own, by the id it names itself with (internal-call.js `x-filament-call`). */
  const callId = ctx.house ? String(headers["x-filament-call"] || "") : "";
  /**
   * Where the turn failed so far, as it stands now: what is new of it is told to the code that made a call of Filament's
   * own (services/call-waits.js `failed`), whose reply names only the candidate whose word ended it.
   * @param {NonNullable<AcpTurnArgs["failedBefore"]>} now
   */
  const failedSoFar = (now) => {
    for (const on of now.slice(failedBefore.length)) callWaits.failed(callId, on);
    failedBefore = now;
  };
  /**
   * Where a provider's model failed the turn, on the provider's word (still-open.js `FailedWhere`): the model by the
   * route's name for it, and by the name the provider was sent where the attempt reached it (`rec.upstreamModel`); an
   * out whose words say its balance or plan is gone, as that (`gone`).
   * @param {any} candUp @param {import("../../../core/provider-cause.js").Cause} cause @param {string | null | undefined} said
   *   the provider's words
   * @returns {import("../../agent/still-open.js").FailedWhere}
   */
  const failedOn = (candUp, cause, said) => ({ kind: cause.kind, provider: candUp.id, model: String(body.model || "") || null, sent: rec.upstream === candUp.id && rec.upstreamModel ? String(rec.upstreamModel) : null, ...(cause.kind === "out" && saysBalanceGone(said) ? { gone: /** @type {const} */ (true) } : {}) });
  /**
   * A harness chat's own turn that ended failed on a provider's model, no candidate left to serve it — the route's coding
   * agents failed before their output, or none was asked: its sub-agents at work may meet what it failed on, and the
   * next turn's start says where each stands (still-open.js `failed`), as for a turn its coding agent failed, which
   * acp-turn.js keeps. A turn of the agent's own, a sub-agent's call, Filament's own call and one memory did not compose
   * keep nothing, as there.
   * @param {string} said @param {readonly import("../../agent/still-open.js").FailedWhere[]} where
   */
  const endedFailed = (said, where) => {
    const mem = turnMemState(ctx.memory);
    if (rec.status !== "error" || ctx.pre?.api !== "session" || ownCycle || rec.memoryFor || headers["x-filament-subagent"] || !mem?.sit?.composed || !mem.chain) return;
    deps.stillOpen?.failed(mem.chain, { said, where });
  };
  /**
   * The request ends failed in words, whichever way its head went: a stream a coding agent opened and handed on before
   * its message began ends on the failure's error event (respond.js `sendFailure`), its record closing 200 with the
   * failure's own status beside it. @param {number} status @param {string} said @param {Record<string, string>} [head]
   */
  const failWith = (status, said, head = {}) => {
    letRunGo();
    const told = sendFailure(res, format, status, errorBody(format, status, said), said, { "x-filament-request-id": rec.id, ...head });
    finish(rec, { status: "error", httpStatus: told, ...(told !== status ? { _upstreamStatus: status } : {}), error: said });
  };
  if (ctx.forkSettings && (ctx.forkSettings.deref() !== cfg || candidates.length !== 1 || destination(findUpstream(cfg, candidates[0].upstream))?.agent)) {
    failWith(409, "The original model and connection could not be confirmed. Ask again after the next reply.");
    return "replied";
  }
  for (let i = 0; i < candidates.length; i++) {
    if (ownCycle && candidates[i].upstream !== ownCycle.upstream) continue;
    // An ACP agent can be the primary or a fallback; if it fails before producing output, the next candidate runs.
    const candUp = findUpstream(cfg, candidates[i].upstream);
    // Never for another machine's chat (services/devices.js `modelsLentTo`): checked here, where an agent is reached —
    // one the parse and route stages took for off may be on now —, and a third machine's models, which that machine
    // lends to this one alone — one the configuration names since those stages read it; nor that for a loop's call for
    // another machine's agents' chat here (`forAnotherMachine`).
    const lent = modelsLentTo(ctx.req);
    const third = forAnotherMachine(ctx.req, headers) && namesMachineUpstream(cfg, candidates[i].upstream);
    if (third || (lent && (namesAgentUpstream(cfg, candidates[i].upstream) || destination(candUp)?.agent))) {
      const said = namesMachineUpstream(cfg, candidates[i].upstream)
        ? `another machine's chats use this machine's own models; ${candidates[i].upstream} is another machine's, which it lends to this machine alone`
        : `another machine's chats use this machine's API models; ${candidates[i].upstream} is a coding agent, which works on this machine alone`;
      failWith(403, said);
      return "replied";
    }
    // A coding agent Filament launched (core/conversation.js `addsNothing`) calling a model whose route goes to a coding agent: an
    // agent would start inside the first one's model call, and nothing bounds that chain. Refused in words.
    if (addsNothing(headers) && destination(candUp)?.agent) {
      const said = `${candidates[i].upstream} is a coding agent, and this call is a coding agent's that Filament launched: one does not run inside another's model call — name a model a provider answers`;
      failWith(403, said);
      return "replied";
    }
    if (automatic) {
      if (!ctx.client.abort.signal.aborted) await automatic.refreshAccount();
      const why = !destination(candUp)?.agent || ctx.client.abort.signal.aborted
        ? "The account is no longer available or the turn was stopped."
        : automatic.begin(candUp.id, body.model);
      if (why) {
        failWith(409, why);
        return "replied";
      }
    }
    if (destination(candUp)?.agent) {
      rec.attempt = i + 1;
      trail.servedBy(candUp.id, i); // an agent taking over after a failed provider is a failover too
      const transfer = automatic?.transfer;
      const received = transfer ? { ...headers } : headers;
      if (transfer) {
        if (transfer.seen) received[SEEN_HEADER] = transfer.seen;
        else delete received[SEEN_HEADER];
        delete received[LINE_HEADER];
        if (transfer.line) received[LINE_HEADER] = String(transfer.line);
        stampComposed(rec, transfer.composition, transfer.body, format);
      }
      // agentContext lifts memory blocks out of the messages in place. Keep
      // the prepared message intact for a possible change of account.
      const source = transfer?.body ?? body;
      const prepared = automatic?.more ? { ...source, messages: source.messages.map((/** @type {any} */ m) => ({ ...m })) } : source;
      const sent = await whileHeld(forAgent(prepared, candUp.id));
      const r = await whileHeld(agentTurn.turn({
        res,
        format,
        body: sent,
        raw,
        inboundHeaders: received,
        requested,
        route,
        candidate: candidates[i],
        upstream: candUp,
        rec,
        clientAbort: ctx.client.abort,
        accountRoute: automatic,
        isLast: automatic ? !automatic.more : !!ownCycle || i === candidates.length - 1,
        nextAgent: automatic ? automatic.more : agentNext(i),
        runOpen: !!heldRun,
        carried,
        // Where the turn failed before this agent, on a provider's word: a failure of its own says them all.
        failedBefore,
        // Memory left the request out or did not prepare it: its rules and knobs all the same, and the session its own
        // tools ride.
        mem: turnMemState(ctx.memory),
        // Whether memory leaves the request's chat out — a Memory setting's words, or Filament's own call — where memory's
        // own tools stay off; a turn whose situate failed is its chat's, which keeps them.
        leftOut: chatLeftOutOf(ctx.memory),
        // Its caller reaches its own project's sessions alone: so do memory's tools, memory situating the request or not.
        confined: !!ctx.memory.confined,
        // Only a harness session's own turn, asked for by its page (R3): a front-door reply stays byte for byte.
        runEvents: ctx.pre?.api === "session" && ctx.pre?.runEvents === true,
        workerChoices: ctx.pre?.api === "session" && ctx.pre.workerChoices === true,
        unattended: ctx.pre?.api === "session" && ctx.pre?.unattended === true,
        // Who began it, where not the person (core/turn-by.js).
        by: ctx.pre?.api === "session" ? ctx.pre.by ?? null : null,
        personBlocks: ctx.pre?.api === "session" ? ctx.pre.personBlocks ?? null : null,
        // What the agent the session moved to is handed with its first prompt (sessions/reattach.js `handoverFor`).
        handover: transfer ? transfer.handover : ctx.pre?.api === "session" ? ctx.pre.handover ?? null : null,
        session: ctx.pre?.api === "session",
        ownCycle,
        phase,
        named,
        reseed: transfer ? "ask" : reseedAt(candUp.id),
        toolsStale: transfer ? null : toolsStaleAt(candUp.id),
        // The session's compaction line as it stands, read at each of its agent's steps (acp/room-step.js).
        lineNow: transfer ? () => transfer.line : ctx.pre?.api === "session" ? ctx.pre.lineNow ?? null : null,
        workerSpeed: ctx.pre?.api === "session" ? ctx.pre.workerSpeed : undefined,
        // A change of the chat's model or effort made while the turn runs, which the turn tells what it holds so far.
        switching: ctx.pre?.api === "session" ? ctx.pre.switching ?? null : null,
      }));
      if (r?.failedEarly) {
        if (automatic && automatic.upstream !== candUp.id) candidates.push({ upstream: automatic.upstream, upstreamModel: route.upstreamModel });
        trail.lastError = { status: 502, message: r.error };
        // An agent's failure is the trail's as a provider's is: its headline, and under it what the agent wrote as
        // it ended (HarnessV4_Tasks B10).
        trail.note(candUp.id, null, r.reason || r.error, r.detail);
        if (r.spent) keepAttempt(ctx, deps, r.spent);
        if (r.where) failedSoFar(r.where);
        carried = r.carried ?? carried;
        heldRun = r.run ?? heldRun;
        rec.attempt = i + 1;
        continue;
      }
      // Its turn ended the run it took up; one that failed before its run began leaves it to end here.
      letRunGo();
      return "replied";
    }
    letRunGo();
    ctx.memory.prep?.agentMemory?.recordRecall?.();
    const attempt = createAttempt(ctx, deps, { candidate: candidates[i], index: i });
    // Its wire API is the planner's to choose: what is remembered of it is the upstream's, or the model's it sends there.
    const first = await attempt(null);
    const loop = {
      candUp,
      index: i,
      attempt,
      unreachable: (e, up) => unreachable(ctx, deps, trail, e, up),
      trail,
    };
    const verdict = await judgeReply(ctx, deps, loop, first);
    if (verdict === "next") {
      // Where it failed, this candidate with it: told as one that failed before the next only where a next is asked —
      // the last one's failure, a provider out of reach, is the reply's to name.
      const cause = trail.lastError?.cause;
      if (cause && i < candidates.length - 1) failedSoFar([...failedBefore, failedOn(candUp, cause, trail.lastError?.message)]);
      else if (cause) failedBefore = [...failedBefore, failedOn(candUp, cause, trail.lastError?.message)];
      continue;
    }
    if (verdict === "done") return "replied";
    const theirs = await deliverReply(ctx, deps, { ...verdict, attempt });
    // A refusal handed to the client says what it said, in its own words — a memory follow-up's that failed too, where
    // its record's words do not; a reply that broke off, its record's.
    const refused =
      verdict.ures.status >= 400
        ? `${candUp.id} answered HTTP ${verdict.ures.status}: ${errorWordsOf(verdict.preText ?? "").said}`
        : theirs?.said ?? String(rec.error || "the turn failed");
    // Its cause: the refusal's the verdict judged, else what ended a reply it answered 200, where it ended it (reply.js
    // `ProviderEnd`).
    const cause = verdict.cause ?? theirs?.cause ?? null;
    endedFailed(refused, cause ? [...failedBefore, failedOn(candUp, cause, refused)] : failedBefore);
    return "replied";
  }
  const status = trail.lastError?.status || 502;
  const met = failureHead(trail.lastError);
  const said = trail.lastError?.message || (ownCycle ? `${ownCycle.upstream} is on this session's route no longer: the turn its agent began by itself has no way to it` : "no usable upstream");
  // Nobody on a route with backups answered: the record keeps what each said as it failed, as one a backup served
  // does (HarnessV4_Tasks B10).
  if (candidates.length > 1 && trail.failed.length) rec.failover = { trail: trail.failed.slice(), servedBy: null };
  failWith(status, said, met);
  endedFailed(said, failedBefore);
  log("debug", `${rec.id} failed in ${Math.round(performance.now() - t0)}ms`);
  return "replied";
};

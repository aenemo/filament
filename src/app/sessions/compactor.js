// @ts-check
// The compactor (HarnessV3 Compaction methods — the plan is the vault's HarnessV3-Compaction.md, §5): how a session's
// window makes room, through one door for every caller — the harness's turn start at the compaction line, Compact now,
// and the preview's figures. The composer only says a request is over the line (`overLine`); the compactor decides how
// to make room by the session's method, weighs every way first — locally, the composer is pure — and writes what it
// did: a summary row the next composition starts from (summary), or compaction marks on the turns it reshaped (fold).
// Nothing is deleted anywhere: the archive keeps every turn, and a mark only changes how a turn renders.
//
// Three kinds (the owner's rules of 10-31), each making the history smaller:
//   same model  the session's own model writes one summary of every finished turn since the last — forking its warm
//               prompt cache when it can, so the conversation is read at the cache's price (method summary, writer
//               session);
//   side model  a side model writes it (`context.compaction.model`, else memory's model where one is set; writer model);
//   fold        every finished turn folds to its report, the newest too — local, no model call; offered where the
//               turns it folds weigh `context.compaction.instantTokens` or less as it leaves them (`foldedTurnsWeight`).
// A writer that does not fork reads the turns whole where they fit one call of its window; else their tool calls fold
// first (`readingOf`): a side model's folded turns at the instant line or under are that fold, with no call; above it,
// the folded copy is summarized in one call where it fits, and in the slice pass's sequential slices where nothing else does.
// What a writer reads is Filament's copy of the chat: the summary before, whole, and the turns since — a coding
// agent's as their folds (its copy holds each turn's words and not its tool output), the loop's with their calls and
// results.
// A coding agent can hand its own summary over for free. Otherwise keep the turns until a send needs room.
import { transferFits } from "../../core/card-picks.js";
import { estimateBodyTokens, estimateTokens, fittedMaxTokens, replyHeadroom, THINKING_MIN } from "../../core/tokens.js";
import { textOfMessage } from "../../core/messages.js";
import { billingForModel, contextWindowWithSourceFor, outputCeiling, priceCardFor } from "../../core/routing.js";
import { bareModel, parseModelSuffix } from "../../core/shaping.js";
import { parseVariant } from "../../core/model-families.js";
import { levelOnOf } from "../agent/profile.js";
import { sliceRoom, normalizeTrimPolicy, summaryFloor } from "../../core/trim.js";
import { COMPACTION_AGENT_WAYS, COMPACTION_METHODS, COMPACTION_WRITERS, INSTANT_TOKENS, SHAPE_RANK } from "../../services/session-settings.js";
import { summaryIdleMs } from "../../core/summary-clock.js";
import { HISTORY_SHAPE } from "../../core/summary.js";
import { SummaryRefusal } from "../../core/failure.js";
import { POINTER_ACK, SUMMARY_ACK, compactionModelOf, compactionHead, heldStart, isPointer, ownStart, ownStill, pendingRow, pointerLine, summaryGone, summaryStart, copyWindow, earlierOf, earlierSummaries, summarize, summaryOfReply, summaryRequest, readMessages, summaryPieces, transcriptOf, transcriptTokens, transcriptWithin, summaryHead, usableWindow, spanWords, SUMMARY_SHAPE, SUMMARY_ESTIMATE_CEILING } from "./compaction.js";
import { methodName } from "../../core/context-words.js";
import { compactedShapeOf } from "./shapes.js";
import { backAfterSummary } from "./reattach.js";
import { placeKeptIn } from "../../core/kept-marks.js";
import { ownCompactionKey } from "../../core/pointer.js";
import { ownAfter } from "./agent-line.js";
import { MORE_WAIT_MS } from "../agent/still-open.js";
import { CHATS_AGENT, createSkillsBack } from "../agent/skills-back.js";
import { agentSessionOf, codingAgentOf } from "../engine.js";

/** The window assumed for a writer whose window nobody states — most models' floor. */
export const ASSUMED_WINDOW = 128_000;
/**
 * Which row kind a compaction writes, by what asked for it (the stored vocabulary every reader knows): `resume`, the
 * fold Filament makes by itself as it goes on with a turn a restart cut off, is no press of the person's.
 */
const KIND_BY_TRIGGER = Object.freeze({ line: "plain", manual: "manual", fresh: "plain", switch: "plain" });
/** What asked for a compaction, as its note says it. @param {"line" | "manual" | "fresh" | "switch"} trigger */
const triggerWords = (trigger) => (trigger === "line" ? "at the compaction line" : trigger === "fresh" ? "for the fresh session that reads the agent's tools as they stand" : trigger === "switch" ? "for a model switch" : "on request");
/**
 * The least room a fork's reply may have: a short summary of 2,048 tokens. With less,
 * the summary is written from the transcript instead.
 */
export const FORK_MIN_TOKENS = 2048;

/**
 * The instruction a fork of the session's own warm request gets, as its newest user text: the summary's shape, and the
 * room the side it is written for has for it (`budget`, tokens), where that is said.
 * @param {number | null} [budget]
 */
export const forkSummaryInstruction = (budget = null) =>
  `[Filament: this conversation has reached its compaction line. Write its compaction summary now: a later model continues the work from your summary alone, in place of everything above — the summary an earlier compaction left at the start included.\n\n${SUMMARY_SHAPE}\n\n${budget ? `Keep it within about ${budget.toLocaleString("en-US")} tokens: the model it is for has room for that much. ` : ""}Do not call tools. Return only the <summary> block.]`;
export const FORK_SUMMARY_INSTRUCTION = forkSummaryInstruction();
/**
 * The same where the session's newest message is not answered yet (a move made while its turn ran): that message and
 * the work done on it go on whole after the summary, which leaves them out (`SelfWriter`'s `unanswered`).
 * @param {number | null} [budget]
 */
export const unansweredForkInstruction = (budget = null) =>
  `[Filament: write this conversation's compaction summary now, of the history before the person's newest message: a later model continues the work from your summary in place of that history — the summary an earlier compaction left at the start included. The person's newest message and the work done on it so far go on after your summary as they are: leave them out entirely, including from the list of messages and next steps.\n\n${HISTORY_SHAPE}\n\n${budget ? `Keep it within about ${budget.toLocaleString("en-US")} tokens: the model it is for has room for that much. ` : ""}Do not call tools. Return only the <summary> block.]`;
export const EARLIER_FORK_INSTRUCTION = `[Filament: summarize only the completed turns, including any previous summary. The user message immediately above this instruction is being worked on now. Exclude it entirely, including from the list of messages and next steps. Use only the history before it.\n\n${HISTORY_SHAPE}\n\nDo not call tools. Return only the <summary> block.]`;

/** What a fork's summary costs beyond the cached conversation: the instruction itself, written once. */
export const FORK_INSTRUCTION_TOKENS = estimateTokens(FORK_SUMMARY_INSTRUCTION);

/**
 * What a coding agent's own compaction is told to keep (HarnessV3-ACP AC5-5): the person's words (a typed
 * `/compact <words>`), on one line: it follows the agent's `/compact`. "" for none.
 * @param {string} words
 */
export const ownInstruction = (words) => String(words || "").replace(/\s+/g, " ").trim();

/**
 * The instruction a fork of the agent loop's live conversation gets mid-turn (turn.js), at the compaction line or on
 * the developer's own Compact: the turn's work so far becomes one summary, its newest `keep` rounds staying as they
 * are — the same cut the loop's fold makes (loop.js `compactWork`), written in the summary's shape. The first words
 * say which asked: a manual Compact never "reached the compaction line" (backlog 8a; HarnessV3-FixRound F1 item 9).
 * @param {number} keep @param {"line" | "manual"} [door]
 */
export const roundsForkInstruction = (keep, door = "line") =>
  `[Filament: ${door === "manual" ? "the developer asked to compact this turn now" : "this turn has reached the compaction line"}. Write the summary that replaces this turn's work so far — everything after the user's newest message, a summary of earlier rounds included —${keep > 0 ? ` except your last ${keep} round${keep === 1 ? "" : "s"} of tool calls and their results, which stay as they are. A later model continues the work from your summary alone.` : " your newest tool calls and their results too: nothing of it stays but your summary. You continue the work from it, as from your brief."}\n\n${SUMMARY_SHAPE}\n\nDo not call tools. Return only the <summary> block.]`;

/**
 * What the instant line (`context.compaction.instantTokens`) is held against (the lead's X12 C2): what a fold leaves of
 * the turns it folds, each as the folded copy sends it — never the copy's head (a summary or a pointer), the block that
 * came back with it, the system prompt, the tools or the new message. The compaction plan, its cards and a switch's
 * Folded form into a coding agent all weigh it here.
 * @param {{ n: number, tokens: number }[]} perTurn  the folded copy's turns (`Measure.perTurn`): the composer reports the
 *   turns past the copy's head alone (`copyWindow`)
 */
export function foldedTurnsWeight(perTurn) {
  return perTurn.reduce((sum, t) => sum + (Number(t.tokens) || 0), 0);
}

/**
 * @typedef {"fold" | "summary"} Method
 * @typedef {{ sent: number, earlier: number, perTurn: { n: number, tokens: number }[], counted?: boolean }} Measure
 *   `earlier`: what the earlier turns weigh as they go — the summary before them and the turns, the system prompt, the
 *   tools and the new message aside; `counted`: the provider's count of the history stands behind `sent` (a turn's
 *   receipt), not Filament's estimate alone
 * @typedef {(o: { turns: any[], compactions: any[] }) => Promise<Measure>} MeasureFn
 * @typedef {{ state: "warm" | "cold" | "uncached" | "none", leftMs: number, tokens: number, model: string | null, thinking?: number | null } | null} CacheState
 * @typedef {{ cache: CacheState, write: (signal: AbortSignal | null) => Promise<{ text: string } | { error: string } | null> }} LiveSummary
 * @typedef {{ model: string, fork: boolean, why: string, cost: number | null, listCost: number | null, agent?: true }} Writer
 * @typedef {{ cost: number | null, listCost: number | null }} Priced
 * @typedef {{ model: string, write: (instruction: string, signal: AbortSignal | null) => Promise<import("../../core/ports.js").AgentSummary>,
 *   sealed?: import("./compaction.js").Pointed | null, budget?: number | null, unanswered?: boolean }} SelfWriter
 *   `sealed`: what the copy's head, a pointer, left out, which the writer's session holds (the lead's reply to
 *   lt_bdb559f7): its summary stands for those turns too. `budget`: the tokens the side it is written for has room for.
 *   `unanswered`: the session's newest message is one a move left unanswered, which goes on whole after the summary
 *   (`unansweredForkInstruction`).
 */
/**
 * Where a running compaction is, said as it moves (HarnessV3-FailurePoints §5.1 item 3): who writes the summary, or
 * the slice pass's step, with how far through the turns it is when that is known.
 * @typedef {(s: { message: string, percent?: number | null, planned?: number | null }) => void} StepSink
 *   `planned`: the calls a slice pass expects to make, counted before it starts
 *   a coding agent writing Filament's summary of its own session (HarnessV3-ACP AC5-4): the session's model, and how it
 *   is asked
 */

/** The compaction section of a document, read with its defaults. @param {any} doc */
export function compactionSettingsOf(doc) {
  const c = doc?.context?.compaction || {};
  const num = (/** @type {any} */ v, /** @type {number} */ d, /** @type {number} */ lo, /** @type {number} */ hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
  return {
    method: /** @type {Method} */ (COMPACTION_METHODS.includes(c.method) ? c.method : "summary"),
    writer: /** @type {"session" | "model" | null} */ (COMPACTION_WRITERS.includes(c.writer) ? c.writer : null),
    instantTokens: num(c.instantTokens, INSTANT_TOKENS, 0, 1_000_000),
    // A coding agent's session (HarnessV3-ACP AC5): how it makes room, and whether a cold one asks before going on.
    agent: /** @type {"suggested" | "own" | "self" | "ours"} */ (COMPACTION_AGENT_WAYS.includes(c.agent) ? c.agent : "suggested"),
    resumeQuestion: c.resumeQuestion !== false,
    // …and whether a message asks first where what the chat sends ahead of its history changed (agent/prefix.js).
    changeQuestion: c.changeQuestion !== false,
  };
}

// Cache ownership, pricing and handoffs depend on the route. A refusal follows the upstream model across routes.
/** @param {any} cfg @param {string | null | undefined} a @param {string | null | undefined} b */
export const sameRouteModel = (cfg, a, b) => {
  const base = (/** @type {string} */ m) => parseModelSuffix(String(m).replace(/^agent\//, ""), cfg?.rules).base.toLowerCase();
  return !!a && !!b && base(a) === base(b);
};

/** @param {any} cfg @param {string} model */
const writerBase = (cfg, model) => {
  const name = String(model || "").replace(/^agent\//, "");
  const resolved = levelOnOf(cfg || {}, name) || bareModel(parseModelSuffix(name, cfg?.rules).base);
  return parseVariant(resolved).base.toLowerCase();
};

/** @param {any} cfg @param {string | null | undefined} a @param {string | null | undefined} b */
export const sameModel = (cfg, a, b) => !!a && !!b && writerBase(cfg, a) === writerBase(cfg, b);

/** @typedef {{ model: string, base: string, session: boolean, at: number, category: string | null }} DeclinedWriter */
/** @param {any} cfg @param {DeclinedWriter[] | null} writers @param {string | null | undefined} model */
const declined = (cfg, writers, model) => {
  if (!model || !writers?.length) return null;
  const base = writerBase(cfg, model);
  return writers.find(w => w.base === base) || null;
};

/**
 * Refusals belong to the chat and the base model. A preview may weigh a different model
 * without committing the switch. A worker keeps its own decisions out of its lead's chat.
 * @param {any} archive @param {any} cfg @param {string | null} id @param {() => number} [now]
 */
export function summaryMemory(archive, cfg, id, now = Date.now) {
  /** @returns {DeclinedWriter[]} */
  const all = () => {
    const was = id ? archive?.metaOf?.(id, ["summaryRefused"])?.summaryRefused : null;
    if (Array.isArray(was)) return was;
    if (!was?.model) return [];
    // Older chats stored the session writer plus an optional second name.
    return [was.model, was.second].filter(Boolean).map((model, i) => ({
      model, base: writerBase(cfg, model), session: !i, at: was.at, category: i ? null : was.category,
    }));
  };
  const save = (/** @type {DeclinedWriter[]} */ entries) => {
    if (id) archive?.mergeMeta?.(id, { summaryRefused: entries.length ? entries : undefined });
  };
  return {
    all,
    reset() { if (all().length) save([]); },
    forModel(/** @type {string} */ model) {
      return declined(cfg, all(), model);
    },
    onModel(/** @type {string} */ model) {
      const was = all();
      if (!was.length || !model) return;
      const base = writerBase(cfg, model);
      const kept = was.filter(w => !w.session || w.base === base);
      if (kept.length !== was.length) save(kept);
    },
    remember(/** @type {string} */ model, /** @type {SummaryRefusal["refusal"]} */ refusal) {
      if (!id || !refusal.model) return;
      const entries = all().slice();
      const session = writerBase(cfg, model);
      for (const r of [refusal, refusal.second]) {
        if (!r?.model) continue;
        const base = writerBase(cfg, r.model);
        if (!entries.some(w => w.base === base)) entries.push({ model: r.model, base, session: session === base, category: r.category, at: now() });
      }
      save(entries);
    },
  };
}

/**
 * Only a different side model may take over after a refusal. The original refusal stays on the
 * result even when the second writer fails, so neither call disappears from the bill.
 * @param {any} error
 * @param {{cfg: any, doc: any, memory: any, model: string, signal?: AbortSignal | null, pinned?: boolean, declinedWriters?: DeclinedWriter[],
 *   costOfRequest?: (id: string) => number | null}} o
 * @param {(model: string) => Promise<any>} read
 */
export async function afterSummaryRefusal(error, { cfg, doc, memory, model, signal, pinned, costOfRequest, declinedWriters }, read) {
  if (!(error instanceof SummaryRefusal) || signal?.aborted) throw error;
  const refused = error.refusal;
  refused.model = model;
  if (refused.cost == null && refused.requestId) refused.cost = costOfRequest?.(refused.requestId) ?? null;
  const words = (/** @type {SummaryRefusal["refusal"]} */ r) =>
    `${r.model} declined the summary${r.category ? ` (${r.category})` : ""}${r.cost != null ? `, billed $${Number(r.cost.toFixed(6))}` : ""}`;
  refused.message = `${words(refused)}. Nothing is wrong with the chat.`;
  error.message = refused.message;
  const side = sideAfterRefusal(cfg, doc, memory, model, declinedWriters);
  if (pinned || !side) throw error;
  try {
    const result = await read(side);
    if (!result?.text || result.error) throw new Error(result?.error || "the second writer returned no summary");
    return { ...result, refusal: refused };
  } catch (/** @type {any} */ e) {
    if (signal?.aborted) throw e;
    if (e instanceof SummaryRefusal) {
      const second = { ...e.refusal, model: side };
      if (second.cost == null && second.requestId) second.cost = costOfRequest?.(second.requestId) ?? null;
      second.message = words(second);
      refused.second = second;
      refused.message = `${words(refused)}. ${second.message}. Nothing is wrong with the chat.`;
      error.message = refused.message;
    } else error.message += ` ${side} could not write the summary (${e.message || e}).`;
    throw error;
  }
}

/** @param {any} cfg @param {any} doc @param {any} memory @param {string} model @param {DeclinedWriter[]} [writers] */
export function sideAfterRefusal(cfg, doc, memory, model, writers = []) {
  if (compactionSettingsOf(doc).writer === "session") return "";
  const side = String(compactionModelOf(doc, "") || "").trim() || String(memory?.summarizerModel?.() || "").trim();
  return sameModel(cfg, side, model) || declined(cfg, writers, side) ? "" : side;
}

/** A model's window and where the number came from; `assumed` when nobody states one. @param {any} cfg @param {string} model */
export function writerWindow(cfg, model) {
  const w = model ? contextWindowWithSourceFor(cfg, model) : { tokens: null, source: null };
  return w.tokens ? { tokens: Number(w.tokens), source: /** @type {string} */ (w.source) } : { tokens: ASSUMED_WINDOW, source: "assumed" };
}

/** @param {string | null} lead @param {any[]} list @param {boolean} folded */
function summaryReadings(lead, list, folded) {
  const read = (fold) => {
    const pieces = summaryPieces(lead, list, fold);
    return { pieces, tokens: transcriptTokens(pieces) };
  };
  const whole = read(folded);
  let smaller = folded ? whole : null;
  return { whole, fold: () => smaller ??= read(true), past: lead ? [lead] : [] };
}

/** Dollars for token counts on a model's price card; null when nothing prices it. @param {any} cfg @param {string} model @param {{ input?: number, output?: number, cacheRead?: number, cacheWrite?: number }} t */
export function costOf(cfg, model, t) {
  const p = model ? priceCardFor(cfg, model) : null;
  if (!p) return null;
  const usd = ((t.input || 0) * (p.input || 0) + (t.output || 0) * (p.output || 0) + (t.cacheRead || 0) * (p.cacheRead || 0) + (t.cacheWrite || 0) * (p.cacheWrite || 0)) / 1e6;
  return Math.round(usd * 1e6) / 1e6;
}

/**
 * What a call would cost on `model`: `cost` is what would be paid — $0 on a subscription plan, priced or not — and
 * `listCost` is the same tokens at the price card (null when nothing prices it).
 * @param {any} cfg @param {string} model @param {{ input?: number, output?: number, cacheRead?: number, cacheWrite?: number }} t
 * @returns {Priced}
 */
export function pricedOf(cfg, model, t) {
  const listCost = costOf(cfg, model, t);
  return { cost: model && billingForModel(cfg, model) === "plan" ? 0 : listCost, listCost };
}

/**
 * The rule between two priced models (models.js orders a list by it): the lower paid figure wins, and a side nobody
 * prices loses to one that is priced.
 * On a tie — two plan models both pay $0 — the lower list price wins, an unpriced one losing again; still even, `a`.
 * @param {Priced} a @param {Priced} b
 */
export function cheaperOf(a, b) {
  if (a.cost == null) return false;
  if (b.cost == null || a.cost < b.cost - 1e-9) return true;
  if (a.cost > b.cost + 1e-9) return false;
  if (a.listCost == null) return b.listCost == null;
  return b.listCost == null || a.listCost <= b.listCost + 1e-9;
}

/** How many of a session's newest summaries the size guess reads (HarnessV4_Tasks C30 item 6): they say how its
 *  writer writes now, and a long session's every summary is never opened for a guess (each opens on its first read). */
export const SUMMARY_ESTIMATE_PAST = 5;

/**
 * How long a summary will likely come back: the session's newest summaries when it has some (the median of up to
 * SUMMARY_ESTIMATE_PAST), else a rule of thumb — about 6% of what it condenses, between 1,000 tokens and
 * SUMMARY_ESTIMATE_CEILING. A pointer's line (`isPointer`) and a missing summary's are no summaries, and count for none.
 * @param {number} transcriptTokens @param {readonly any[]} compactions  oldest first
 */
export function summaryEstimate(transcriptTokens, compactions) {
  /** @type {number[]} */
  const past = [];
  const list = compactions || [];
  for (let i = list.length - 1; i >= 0 && past.length < SUMMARY_ESTIMATE_PAST; i--) {
    const c = list[i];
    const n = c?.text && !isPointer(c) && !summaryGone(c) ? estimateTokens(String(c.text)) : 0;
    if (n > 0) past.push(n);
  }
  past.sort((a, b) => a - b);
  if (past.length) return Math.min(SUMMARY_ESTIMATE_CEILING, past[Math.floor(past.length / 2)]);
  return Math.min(SUMMARY_ESTIMATE_CEILING, Math.max(1000, Math.round(transcriptTokens * 0.06)));
}

/**
 * The room one call that summarizes a whole transcript is held to (turn.js `exchangesGiveWay`): its reply first — the
 * summary a transcript that size is guessed to need (the earlier
 * summaries it carries setting the guess, as a session's own do), never more than the model can write (`ceiling`) —
 * and the request the rest of the window less the reply's headroom. The owner's share of the window one call may read
 * (`sliceBudgetFraction`, core/trim.js `sliceRoom`, without the slice pass's ceiling on one slice, which bounds slices
 * of a few hundred words each) bounds the request below that, never above it. Where the model writes less than such a
 * transcript's summary needs, the request is held to the longest transcript whose summary it can write.
 * @param {{ window: number, ceiling: number, policy?: any, past?: readonly string[] }} o  `past`: the earlier summaries' words
 * @returns {{ request: number, reply: number }}
 */
export function summaryCallRoom({ window, ceiling, policy = {}, past = [] }) {
  const compactions = past.map((text) => ({ text }));
  const need = (/** @type {number} */ tokens) => summaryEstimate(tokens, compactions);
  const share = sliceRoom(window, { ...(policy || {}), maxSliceTokens: 0 }).budget;
  let request = Math.max(0, Math.min(share, window - replyHeadroom(window) - Math.min(ceiling, need(share))));
  if (need(request) > ceiling && need(0) <= ceiling) {
    let [lo, hi] = [0, request];
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (need(mid) <= ceiling) lo = mid;
      else hi = mid;
    }
    request = lo;
  }
  return { request, reply: Math.min(ceiling, need(request)) };
}

/**
 * A side agent's earlier exchanges summarized from their transcript, in one call of `model` (turn.js and acp-turn.js
 * `exchangesGiveWay`): the transcript held to the request `summaryCallRoom` leaves once the reply has what a summary of
 * it needs, and the call asking for the rest of the window, both weighed on the scale `factor` sets (the lane's learned
 * estimator factor; none where it has none). Within that room, compaction.js `transcriptWithin` gives way as little as
 * it must — `grow` at the line, else as after a size refusal — its start the message at `start`, its task what `isTask`
 * names. → the summary, and how its transcript was read in a note's words (`from`); or why none was written.
 * @param {any} memory
 * @param {{ gone: any[], model: string, window: number | null, ceiling: number, factor?: number | null, grow: boolean, start?: number,
 *   isTask?: ((text: string) => boolean) | null, inTurn?: boolean, chainId?: string | null, signal?: AbortSignal | null }} o
 * @returns {Promise<{ text: string, from: string } | { error: string }>}
 */
export async function transcriptSummary(memory, { gone, model, window, ceiling, factor = null, grow, start = 0, isTask = null, inTurn = false, chainId = null, signal = null }) {
  /** What one call over `transcript` weighs (compaction.js `summarize`, `summaryRequest`), asking for no thinking. @param {string} transcript */
  const weigh = (transcript) => estimateBodyTokens(summaryRequest(transcript), "conversation", factor);
  /** @type {ReturnType<typeof transcriptWithin>} */
  let reading = null;
  let text = "";
  try {
    const call = window ? summaryCallRoom({ window, ceiling, policy: memory?.sliceConfig?.(), past: earlierSummaries(gone) }) : null;
    // The transcript's own tokens on the estimate's scale: the call less its brief and prompt, the lane's factor off.
    const limit = call ? Math.floor((call.request - weigh("")) / (Number(factor) > 0 ? Number(factor) : 1)) : Infinity;
    reading = transcriptWithin(gone, limit, { start, grow, isTask });
    if (!reading) return { error: `their start and their earlier summaries alone do not fit one call of ${model} in its ${Number(window).toLocaleString()}-token window` };
    const room = window ? fittedMaxTokens({ window, request: weigh(reading.text), cap: ceiling, floor: 1 }) : null;
    text = await summarize(memory, { transcript: reading.text, model, chainId, signal, inTurn, maxTokens: room });
  } catch (/** @type {any} */ e) {
    if (e instanceof SummaryRefusal) throw e;
    return { error: `${model} could not summarize them: ${e.message}` };
  }
  if (!text) return { error: `${model} wrote no summary of them` };
  /** What a cut took, in the note's words. @param {{ of: string, to: number, count: number }} c */
  const tookWords = (c) =>
    `${c.of === "task" ? "its task" : c.of === "agent" ? (c.count === 1 ? "one of its replies" : `${c.count} of its replies`) : c.count === 1 ? "one message to it" : `${c.count} messages to it`} cut to ${c.to.toLocaleString()} characters`;
  const gave = [...reading.cuts.map(tookWords), ...(reading.left ? [`its oldest ${reading.left === 1 ? "line" : `${reading.left.toLocaleString()} lines`} left out`] : [])];
  return { text, from: `from their transcript${gave.length ? `, ${gave.join(", ")} to fit one call` : ""}` };
}

/**
 * Both kinds of worker can ask the agent first. A declined fork or transcript rules its model out.
 * @param {any} memory @param {any} cfg @param {any} doc
 * @param {Parameters<typeof transcriptSummary>[1]} options
 * @param {() => Promise<{ text: string, from: string } | null>} own
 */
export async function summarizeExchanges(memory, cfg, doc, options, own) {
  const { model, signal } = options;
  try {
    const result = await own();
    if (signal?.aborted) return { error: "stopped while its summary was written" };
    return { model, ...(result || await transcriptSummary(memory, options)) };
  } catch (e) {
    return afterSummaryRefusal(e, { cfg, doc, memory, model, signal }, async side => ({
      model: side,
      ...await transcriptSummary(memory, {
        ...options, model: side, window: writerWindow(cfg, side).tokens, ceiling: outputCeiling(cfg, side), factor: null,
      }),
    }));
  }
}

/**
 * A stand-in text of `tokens` tokens, by Filament's count (core/tokens.js: a word of four letters is one, a lone space
 * none): the weight a summary not yet written will have in the composition. "summary " counted 1.5 where 2 were meant,
 * and a guess of 6.5K weighed 4.9K (the owner's look of 10-24).
 * @param {number} tokens
 */
export const filler = (tokens) => "word ".repeat(Math.max(1, Math.round(tokens)));

/**
 * Why a fold has nothing to fold, in the card's words: no finished turn past the head, or every one folded already.
 * @param {number} turns  the finished turns past the head
 */
export const nothingToFold = (turns) => (turns ? "every turn is folded already" : "no finished turn to fold");

/**
 * What a fold folds, in a note's words: "turns 1–3".
 * @param {readonly FoldMark[]} marks
 */
export const foldedWords = (marks) => (marks.length ? spanWords(Number(marks[0].turn.n), Number(marks[marks.length - 1].turn.n)) : "");

/**
 * A fold's mark on one turn: the whole turn folded. A mark an older fold wrote may keep a turn's newest rounds whole
 * (`rounds`, shapes.js `roundsOf`); a fold now folds that turn whole too.
 * @typedef {{ turn: any, shape: "fold" }} FoldMark
 */

/** The turns carrying a fold's marks (clones — the archive's turns are never touched). @param {any[]} turns @param {readonly FoldMark[]} marks */
function marked(turns, marks) {
  const by = new Map(marks.map((m) => [m.turn.turnId, m]));
  return turns.map((t) => {
    const m = by.get(t.turnId);
    return m ? { ...t, meta: { ...(t.meta || {}), compacted: { shape: m.shape, id: 0, at: 0 } } } : t;
  });
}

/**
 * Who writes a compaction summary, and whether it forks the warm cache: the document's writer choice — the same model
 * (session) or the side model (model: a named `context.compaction.model`, else the model set for memory `cheapModel`) —
 * over the rule where none is chosen: a named compaction model, else the session's. Pure: the turn-start compactor and
 * the agent loop's fold at the line (turn.js) ask the same question with their own cache state. `outTokens` is the
 * summary size on a transcript of
 * `transcriptTokens` — the compactor prices each writer again on what it would really read (`readingOf`).
 * A writer is a model Filament calls, or a coding agent's model the person named or gave memory (HarnessV4_Tasks C33):
 * the agent reads the transcript in a session of its own, opened for the one call and closed after it, on its plan and
 * with its own prompt on top (`agent` on the writer says so). A session on a coding agent is summarised by the model
 * named, else memory's, whatever the writer choice — its warm session is the agent's own to summarise (HarnessV3-ACP
 * AC5-2), and its agent stands in for no model nobody named.
 * @param {{ cfg: any, doc: any, sessionModel: string, refused?: DeclinedWriter[] | null, cheapModel?: string | null, cache: CacheState, transcriptTokens: number, outTokens: number }} o
 * @returns {{ chosen: Writer | null, session: { model: string, fork: boolean } & Priced | null,
 *   side: { model: string, agent?: true } & Priced | null, error?: string }}
 */
export function chooseWriter({ cfg, doc, sessionModel, refused = null, cheapModel: summarizer = null, cache, transcriptTokens, outTokens }) {
  const choice = compactionSettingsOf(doc).writer;
  const named = String(compactionModelOf(doc, "") || "").trim();
  // A session on a coding agent is one whose route lands on the agent first, as its turns do (`agentSessionOf`): one
  // that falls back on an agent is the model's, its warm cache its own to write from (the hunt of 11-08).
  const onAgent = !!sessionModel && !!agentSessionOf(cfg, sessionModel);
  const cheapModel = named || String(summarizer || "").trim();
  const byAgent = !!cheapModel && !!codingAgentOf(cfg, cheapModel);
  const forkable = !onAgent && !!sessionModel && cache?.state === "warm" && sameRouteModel(cfg, cache.model, sessionModel);
  const output = outTokens;
  const session = sessionModel && !onAgent
    ? {
        model: sessionModel,
        fork: forkable,
        ...(forkable
          ? pricedOf(cfg, sessionModel, { cacheRead: cache?.tokens || transcriptTokens, cacheWrite: FORK_INSTRUCTION_TOKENS, output })
          : pricedOf(cfg, sessionModel, { input: transcriptTokens, output })),
      }
    : null;
  const side = cheapModel
    ? { model: cheapModel, ...pricedOf(cfg, cheapModel, { input: transcriptTokens, output }), ...(byAgent ? { agent: /** @type {const} */ (true) } : {}) }
    : null;
  /** The session's own model as the writer. @param {string} why @returns {Writer | null} */
  const asSession = (why) => (session ? { model: session.model, fork: session.fork, why, cost: session.cost, listCost: session.listCost } : null);
  /** A named model as the writer (it forks too when it is the session's own). @param {string} model @param {string} why @returns {Writer} */
  const asModel = (model, why) =>
    session && sameRouteModel(cfg, model, session.model)
      ? { model, fork: session.fork, why, cost: session.cost, listCost: session.listCost }
      : { model, fork: false, why, ...pricedOf(cfg, model, { input: transcriptTokens, output }), ...(codingAgentOf(cfg, model) ? { agent: /** @type {const} */ (true) } : {}) };
  /** @type {Writer | null} */
  let chosen = null;
  const sideWhy = named ? "context.compaction.model" : "memory's model";
  if (onAgent) chosen = side ? asModel(side.model, `${named ? "context.compaction.model" : "memory's model"} (the session's is a coding agent)`) : null;
  else if (choice === null) chosen = named ? asModel(named, "context.compaction.model") : asSession("the session's model");
  else if (choice === "session") chosen = asSession("the session's model (writer: session)");
  else chosen = side ? asModel(side.model, `${sideWhy} (writer: model)`) : null;
  const blocked = declined(cfg, refused, chosen?.model);
  if (blocked) {
    const why = `${blocked.model} declined a summary in this chat`;
    chosen = choice !== "session" && side && !declined(cfg, refused, side.model) ? asModel(side.model, why) : null;
    return { chosen, session, side, ...(chosen ? {} : { error: why }) };
  }
  const none = onAgent
    ? "no model to summarize with: name one in context.compaction.model (a coding agent's model writes it too, in a session of its own), or set memory's model (Settings › Memory › Model)"
    : choice === "model"
      ? "no side model to summarize with: name one in context.compaction.model, or set memory's model (Settings › Memory › Model)"
      : "no model to summarize with: set model.name or context.compaction.model";
  return { chosen, session, side, ...(chosen ? {} : { error: none }) };
}

/**
 * @param {{ memory: any, config: { get: () => any }, ops: { record: (kind: string, title: string, o?: any) => any },
 *   log: (level: string, msg: string) => void,
 *   subagents?: { forkCall: (chainId: string, instruction: string, o?: any) => Promise<any>, cacheOf: (chainId: string) => any } | null,
 *   agentsFenced?: ((chainId: string) => boolean) | null,
 *   costOfRequest?: (id: string) => number | null,
 *   calibFactorFor?: ((cfg: any, model: string) => number | null) | null,
 *   speedOf?: ((model: string) => { ttftMs: number, tps: number, calls: number } | null) | null,
 *   timeOf?: ((model: string, kind: "compact") => { ms: number, calls: number } | null) | null,
 *   graphKept?: ((chainId: string) => import("../../core/task-graph.js").Kept | null) | null,
 *   graphWhere?: ((chainId: string) => string | null) | null,
 *   stillOpen?: Pick<import("../agent/still-open.js").StillOpen, "lines" | "told" | "untold"> & Partial<Pick<import("../agent/still-open.js").StillOpen, "refresh" | "folded">> | null,
 *   skillsLoaded?: ((chainId: string) => { name: string, turn: number }[]) | null,
 *   now?: () => number }} deps
 *   The plan's "about how long" is counted from the request log: `timeOf`, how long that model's summaries have taken,
 *   whole; else `speedOf`, its measured speed (its first byte, its tokens a second) — which
 *   leaves out what it thinks before it writes. With neither, or for a model the log has no finished call of, the
 *   plan says none. `agentsFenced`: whether a chat is another machine's agents' short of Full control, whose files
 *   come back after a summary from inside its folder alone. A session's open tasks come back after a summary in its planner's words. `graphKept`: what is kept
 *   behind each of their tasks (E33), marked. `graphWhere`: where the planner stands, the running and paused tasks'
 *   checkpoints in it (E41 P1), after the graph. `stillOpen`: what is
 *   still open in the chat for its main agent (agent/still-open.js), last — its main agent hears it once the summary
 *   lands (`told`); after the agent's own compaction, which says none, its next turn's first prompt does (`untold`), and
 *   so it does after a fold, which brings nothing back after it (`folded`, the owner's of 11-09: every compaction
 *   reminds). What the folder holds is read for it as the compaction starts (`refresh`), and waited for as a summary lands.
 *   `skillsLoaded`: the skills a coding agent loaded with Filament's skill tool in the turns Filament's copy holds since
 *   its head, the newest first (service.js): what its own compaction may take with it, owed to it with what is still
 *   open (`own`, agent/skills-back.js).
 */
export function createCompactor({ memory, config, ops, log, subagents = null, agentsFenced = null, costOfRequest = () => null, calibFactorFor = null, speedOf = null, timeOf = null, graphKept = null, graphWhere = null, stillOpen = null, skillsLoaded = null, now = Date.now }) {
  // One call reserves its reply inside the writer's window. Only the slice pass limits each slice.
  /** @param {any} cfg @param {string} model @param {ReturnType<typeof summaryReadings>} source @param {boolean} [instant] */
  function readingFor(cfg, model, source, instant = false) {
    const window = writerWindow(cfg, model).tokens;
    const ceiling = outputCeiling(cfg, model);
    const policy = normalizeTrimPolicy(memory?.sliceConfig?.() || {});
    const { request } = summaryCallRoom({ window, ceiling, policy, past: source.past });
    const slice = sliceRoom(window, policy);
    const sliceBudget = Math.max(slice.minSlice, slice.budget);
    const room = { window, sliceBudget, sliceTokens: slice.summaryTokens, minSummaryPercent: policy.minSummaryPercent };
    const factor = calibFactorFor?.(cfg, model) || 1;
    const prompt = estimateBodyTokens(summaryRequest(""), "conversation", factor);
    /** @param {typeof source.whole} reading */
    const fit = ({ pieces, tokens }) => {
      // The prompt puts a newline on either side. Allow a token per join, counting the full text only at the edge.
      if (Math.round(tokens * factor) > request) return null;
      const weigh = () => {
        const transcript = transcriptOf(pieces);
        const sent = estimateBodyTokens(summaryRequest(transcript), "conversation", factor);
        if (sent > request) return null;
        const maxTokens = fittedMaxTokens({ window, request: sent, cap: ceiling, floor: 1 });
        return maxTokens ? { transcript, maxTokens } : null;
      };
      if (prompt + Math.ceil((tokens + 2) * factor) <= request) return weigh;
      const call = weigh();
      return call ? () => call : null;
    };
    const whole = fit(source.whole);
    if (whole) return { ...room, reads: /** @type {const} */ ("whole"), tokens: source.whole.tokens, slices: 1, call: whole };
    if (instant) return { ...room, reads: /** @type {const} */ ("instant"), tokens: 0, slices: 0, call: null };
    const folded = source.fold();
    const call = folded === source.whole ? null : fit(folded);
    const tokens = folded.tokens;
    return call
      ? { ...room, reads: /** @type {const} */ ("folded"), tokens, slices: 1, call }
      : { ...room, reads: /** @type {const} */ ("slices"), tokens, slices: Math.ceil(tokens / sliceBudget), call: null };
  }

  const archive = () => memory?.archive;
  /** The skills each chat's coding agent is owed after its own compaction: what one asked of it outside a turn took, too. */
  const skillsBack = createSkillsBack({ archive });
  const decisions = (/** @type {string} */ id) => summaryMemory(archive(), config.get(), id, now);

  /**
   * Who writes this session's summary (`chooseWriter` under the app's config and the model set for memory).
   * @param {{ doc: any, sessionModel: string, chainId?: string, refused?: DeclinedWriter[] | null, cache: CacheState, transcriptTokens: number, outTokens: number }} o
   */
  const writerFor = ({ chainId, ...o }) => chooseWriter({
    cfg: config.get(), cheapModel: String(memory?.summarizerModel?.() || "").trim(),
    ...o, refused: o.refused ?? (chainId ? decisions(chainId).all() : null),
  });

  /**
   * Every way weighed, nothing called and nothing written: what the next request would weigh after each, what each
   * would cost and who would write it (`plan`), and the turns each would work on (`work`, for run). `methods` are the
   * session's own: fold, and summary by the session's writer; `writers` weighs a summary by each writer side by side —
   * the same model (`session`) and the side model (`side`) — and `recommended` says which the cache is for (the owner's
   * rules of 10-31): the same model while its cache is warm and a fork of it has room to write, else the side model.
   * `turns` are the session's finished turns as the composer takes them (adapted); `measure` composes them under the
   * session's document and says what the request weighs, per turn too. `root` is the session's folder: what a summary
   * brings back after it is read from there (`backAfter`), with the chain's task graph. `held` is what a coding agent's
   * context holds (HarnessV3-ACP AC5-3): the session is weighed by it, not by the composition, which only seeds the
   * fresh agent session a compaction starts — what each method's `after` is. `sealed`: the summary is the coding agent's,
   * written in the session that holds what the copy's head, a pointer, left out (the lead's reply to lt_bdb559f7): it
   * stands for the pointer's turns too and the turns since, none of which there may be, and no lead says any is gone.
   * @param {{ chain: any, doc: any, turns: any[], compactions: any[], sessionModel: string, window: number | null, measure: MeasureFn, root?: string | null, held?: number | null, live?: LiveSummary | null, sealed?: boolean }} o
   */
  async function weigh({ chain, doc, turns, compactions, sessionModel, window, measure, root = null, held = null, live = null, sealed = false }) {
    const set = compactionSettingsOf(doc);
    const cfg = config.get();
    const win = Number(window) > 0 ? Number(window) : null;
    // What a compaction works on is Filament's copy as the composer sends it: the turns past its head, the one a
    // coding agent compacted its own context in the middle of from that compaction on (`copyTurns`).
    const { head, fromN, inWindow } = copyWindow(turns, compactions);
    const lead = head ? earlierOf(head) : null;
    const cur = await measure({ turns, compactions });
    // What the session holds now: the composition — or what a coding agent's context holds. A composition the provider's
    // count stands behind for none of its history is Filament's estimate, and says so (`nowEstimated`).
    const now = Number(held) > 0 ? Number(held) : cur.sent;
    const nowEstimated = !(Number(held) > 0) && !cur.counted;

    // fold: every finished turn in the window folds whole, the newest too (the owner's of 12-07: "every tool call should
    // just be folded out"), but those a mark folded already. A turn paused for the person folds as any other: the turn
    // that answers it goes on from the compaction, its own work as it ran (agent/turn.js `resumeAhead`).
    const rank = (/** @type {string} */ s) => SHAPE_RANK[/** @type {keyof typeof SHAPE_RANK} */ (s)] ?? 0;
    const foldMarks = inWindow.flatMap(/** @param {any} t @returns {FoldMark[]} */ (t) => (rank(compactedShapeOf(t) || "raw") < SHAPE_RANK.fold ? [{ turn: t, shape: /** @type {const} */ ("fold") }] : []));
    const foldTargets = foldMarks.map((m) => m.turn);
    const folded = foldMarks.length ? await measure({ turns: marked(turns, foldMarks), compactions }) : cur;
    const foldAfter = folded.sent;
    // A mark only makes room where it renders smaller than the turns already go: turns of words alone, or turns an
    // earlier fold already marked, fold to what they are, and marking them frees nothing — said so, never written as
    // if it had.
    const foldFrees = foldAfter < now;
    const foldRuns = foldTargets.length > 0 && foldFrees;
    // The instant line (`context.compaction.instantTokens`): what the fold leaves of the turns it folds, at it or under
    // (`foldedTurnsWeight`) — the fold is offered then, and a side model's reading is the fold itself.
    const foldedTurns = foldedTurnsWeight(folded.perTurn);
    const instant = foldRuns && set.instantTokens > 0 && foldedTurns <= set.instantTokens;

    // summary: every turn since the head, and the transcript a writer reads of them — whole, or with their tool calls
    // folded. A coding agent's copy holds each turn's words and not its tool output: its whole is its folds.
    const agentCopy = !!sessionModel && !!agentSessionOf(cfg, sessionModel);
    const source = summaryReadings(lead, inWindow, agentCopy);
    const wholeTokens = source.whole.tokens;
    const summaryOut = summaryEstimate(wholeTokens, compactions);
    // What comes back after a summary of the turns up to `toTurn` (HarnessV3-AtHome AH-D9 b): weighed with the
    // summary's stand-in here, read again when the summary is written (`backAfter`, each time it is asked).
    /** @param {number} toTurn */
    const backAfter = (toTurn) =>
      backAfterSummary({ doc, turns, toTurn, head, root, fenced: !chain || !!agentsFenced?.(chain.id), window: win || ASSUMED_WINDOW, graph: chain?.meta?.graph, kept: chain ? graphKept?.(chain.id) ?? null : null, where: chain && graphWhere ? () => graphWhere(chain.id) : null, open: chain ? stillOpen?.lines(chain.id) ?? null : null, owed: Object.keys(chain?.meta?.letters?.asks || {}) });
    const last = inWindow[inWindow.length - 1];
    // Weighed as `run` writes it: over a pointer, with the line that says its turns are not in the copy (A11) — but by
    // the session that holds them, from where the pointer's row starts (what was sealed before it in another session
    // still said: `heldStart`), through the turns since or none.
    const holds = sealed && isPointer(head);
    const plain = summaryStart(head, fromN);
    const start = holds ? heldStart(head) : plain;
    const toN = last ? last.n : holds ? Number(head.to_turn) : null;
    const summaryAfter = toN != null
      ? (await measure({ turns, compactions: [...compactions, pendingRow(start, toN, filler(summaryOut), backAfter(toN).text)] })).sent
      : cur.sent;

    const cache = live ? live.cache : /** @type {CacheState} */ (subagents?.cacheOf?.(chain.id) || null);
    // Whether a fork of the warm cache could write the summary at all: the kept request, the newest turn's answer after
    // it and the instruction must leave a summary's room under the window, above the kept thinking budget — the fit
    // the fork itself is held to (subagents.js `forkCall`). Warm but too full is said as such, and priced as what
    // would really run: the transcript call.
    const forkRequest = cache ? (Number(cache.tokens) || 0) + (!live && last?.final ? estimateTokens(textOfMessage(last.final)) : 0) + FORK_INSTRUCTION_TOKENS : 0;
    const forkRoom = cache?.state === "warm" ? fittedMaxTokens({ window: win, request: forkRequest, cap: outputCeiling(cfg, cache.model || sessionModel), floor: FORK_MIN_TOKENS, thinking: Number(cache.thinking) || 0 }) : null;
    const refusals = decisions(chain.id).all();
    const writers = writerFor({ doc, sessionModel, refused: refusals, cache: forkRoom != null ? cache : null, transcriptTokens: wholeTokens, outTokens: summaryOut });
    /**
     * About how long `calls` of a model take, one after another, writing `written` tokens between them: by how long
     * its calls of that kind have taken in the request log, whole (HarnessV4_Tasks C33: a writer that thinks first took
     * 57 s where its speed said 21); else by its measured speed. Null where the log has no finished call of it: no
     * time is made up.
     * @param {string | null | undefined} model @param {number} calls @param {number} written @param {"compact"} kind
     */
    const aboutMs = (model, calls, written, kind) => {
      if (!model || !(calls > 0)) return null;
      const past = timeOf?.(model, kind) || null;
      if (past) return Math.round(calls * past.ms);
      const s = speedOf?.(model) || null;
      return s && s.tps > 0 ? Math.round(calls * s.ttftMs + (written / s.tps) * 1000) : null;
    };
    /** Whether a writer is the side model: any model but the session's own. @param {{ model: string } | null} w */
    const isSide = (w) => !!w && !(writers.session && sameRouteModel(cfg, w.model, writers.session.model));
    /**
     * How a writer reads the turns (the owner's rules of 10-31; `writeSummary` reads them so): a fork reads the warm
     * conversation itself; any other writer reads the turns whole where they fit one call of its window, else with
     * their tool calls folded — and a side model whose folded turns are at the instant line or under is not called at
     * all: the compaction is the fold. Folded turns still too big for one call go in the slice pass's sequential slices.
     * @param {{ model: string, fork: boolean }} w @param {boolean} side
     */
    const readingOf = (w, side) => {
      if (w.fork) return { reads: /** @type {const} */ ("fork"), tokens: Number(cache?.tokens) || wholeTokens, slices: 1, sliceBudget: null, sliceTokens: 0 };
      return readingFor(cfg, w.model, source, side && instant);
    };
    const output = summaryOut;
    /**
     * A summary by `w` as the plan says it — what it reads and how, what it costs and about how long it takes — or why
     * it cannot run (`error`). A side model's reading that is the instant fold says the fold's figures: no call.
     * @param {{ model: string, fork: boolean, agent?: true } | null} w @param {string | null | undefined} error
     */
    const summaryBy = (w, error) => {
      if (!inWindow.length && !holds) return { after: cur.sent, exact: false, headTurns: 0, model: w?.model || null, fork: false, reads: null, slices: 0, cost: null, listCost: null, possible: false, why: "no finished turn to summarize" };
      if (!w) return { after: summaryAfter, exact: false, headTurns: inWindow.length, summaryTokens: summaryOut, model: null, fork: false, reads: null, slices: 0, cost: null, listCost: null, possible: false, why: error || "no model to summarize with", status: 400 };
      const r = readingOf(w, isSide(w));
      const by = { model: w.model, ...(w.agent ? { agentWriter: true } : {}) };
      // The session that holds a pointer's turns writes them whatever its reading: never the fold (`holds`).
      if (r.reads === "instant" && !holds)
        return { after: foldAfter, exact: !agentCopy, headTurns: inWindow.length, turns: foldTargets.length, earlier: foldedTurns, ...by, fork: false, reads: r.reads, transcriptTokens: source.fold().tokens, slices: 0, sliceBudget: r.sliceBudget, calls: 0, cost: 0, listCost: 0, aboutMs: null, possible: true };
      const priced = w.fork ? pricedOf(cfg, w.model, { cacheRead: r.tokens, cacheWrite: FORK_INSTRUCTION_TOKENS, output }) : pricedOf(cfg, w.model, { input: r.tokens, output });
      return {
        after: summaryAfter,
        exact: false,
        headTurns: inWindow.length,
        transcriptTokens: r.tokens,
        summaryTokens: summaryOut,
        reads: r.reads,
        slices: r.slices,
        sliceBudget: r.sliceBudget,
        aboutMs: aboutMs(w.model, r.slices, r.slices * (r.slices > 1 ? r.sliceTokens : summaryOut), "compact"),
        ...by,
        fork: !!w.fork,
        cost: priced.cost,
        listCost: priced.listCost,
        possible: true,
      };
    };
    /** A writer's window and where the number came from (`assumed` when nobody states one). @param {string} model */
    const windowOf = (model) => {
      const ww = writerWindow(cfg, model);
      return { window: ww.tokens, windowSource: ww.source };
    };
    const side = writers.side ? { model: writers.side.model, fork: !!writers.session?.fork && sameRouteModel(cfg, writers.side.model, writers.session.model), ...(writers.side.agent ? { agent: /** @type {const} */ (true) } : {}) } : null;
    const bySession = writers.session ? { ...summaryBy(writers.session, null), window: win } : null;
    const bySide = side ? { ...summaryBy(side, null), ...windowOf(side.model) } : null;
    const summary = summaryBy(writers.chosen, writers.error);
    const sessionDeclined = declined(cfg, refusals, sessionModel);
    const sideDeclined = declined(cfg, refusals, side?.model);
    if (sessionDeclined && bySession) Object.assign(bySession, { possible: false, why: `${sessionDeclined.model} declined a summary in this chat` });
    if (sideDeclined && bySide) Object.assign(bySide, { possible: false, why: `${sideDeclined.model} declined a summary in this chat` });
    const first = sessionDeclined || sideDeclined || refusals[0];
    const refused = first && { ...first, others: refusals.filter(w => w !== first).map(w => w.model) };
    const recommended = refused && !writers.chosen ? null : bySession?.possible && bySession.fork ? "session" : bySide?.possible ? "model" : bySession?.possible ? "session" : null;

    const methods = {
      // `exact`: whether `after` is the composition itself (a fold) or weighed with a stand-in for what is not written
      // yet (a summary) — the preview says ≈ for those.
      fold: {
        after: foldAfter,
        exact: !agentCopy,
        turns: foldTargets.length,
        // What the fold leaves of the turns it folds: the figure the instant line is held against.
        earlier: foldedTurns,
        calls: 0,
        cost: 0,
        listCost: 0,
        possible: foldRuns,
        instant,
        // `covered`: every turn is folded already, the room a fold makes made (a press whose send was refused, as a
        // summary's `covered`, the hunt of 11-09).
        ...(!foldTargets.length
          ? { why: nothingToFold(inWindow.length), ...(inWindow.length ? { covered: true } : {}) }
          : !foldFrees
            ? { why: "folding frees nothing: what it would fold already goes as its fold or smaller" }
            : !instant
              ? { instantWhy: set.instantTokens > 0 ? `it leaves ≈${foldedTurns.toLocaleString()} tokens of the turns it folds, over the ${set.instantTokens.toLocaleString()} an instant fold may leave` : "an instant fold is off (context.compaction.instantTokens 0)" }
              : {}),
      },
      summary,
    };
    return {
      plan: {
        now,
        ...(nowEstimated ? { nowEstimated: true } : {}),
        window: win,
        // The compaction line (the same `usableWindow` the composer and the loop aim at).
        line: win ? usableWindow(win, doc?.context?.compaction) : null,
        mode: doc?.context?.compaction?.mode === "auto" ? "auto" : "ask",
        method: set.method,
        writer: set.writer,
        instantTokens: set.instantTokens,
        recommended,
        fromTurn: fromN,
        turns: inWindow.length,
        methods,
        writers: {
          ...(refused ? { refused } : {}),
          session: bySession,
          side: bySide,
          chosen: writers.chosen,
          cache: cache ? { state: cache.state, leftMs: cache.leftMs, tokens: cache.tokens, model: cache.model, forkRoom } : null,
        },
      },
      work: {
        lists: { fold: foldTargets, summary: inWindow },
        foldMarks,
        writer: writers.chosen,
        lead,
        head,
        // Where the summary's row starts, what a pointer under it left out, and the turn it ends with (`holds`); `plain`,
        // the same for a writer that is not the session holding the pointer's turns.
        start,
        toTurn: toN,
        holds,
        plain: { start: plain, toTurn: last ? last.n : null },
        folded: agentCopy,
        backAfter,
      },
    };
  }

  /** The figures alone — what the preview shows. @param {Parameters<typeof weigh>[0]} o */
  async function plan(o) {
    return (await weigh(o)).plan;
  }

  /**
   * The summary of `list` (the finished turns since the head, or its older part): a fork of the session's warm
   * request when the writer is the session's model and the summary stands for the whole window, else one call over
   * the transcript, folding tool calls first when needed. Oversized readings and short replies use slices.
   * `window` is the session model's: the fork's reply is fitted to what it leaves (a kept request near the line has
   * little room for a summary), and a fork with too little room is not made.
   * `folded` says the summary is for a coding agent's copy of the chat: its turns are read as their folds
   * (compaction.js `readTurn`) from the start. `job` names the compaction each call is part of, and `onStep` hears where it is (§5.1
   * item 3). `pointer`: the lead is a pointer's line (compaction.js `isPointer`), which no summary follows.
   * @param {{ chain: any, list: any[], lead: string | null, whole: boolean, writer: Writer, window?: number | null, signal?: AbortSignal | null,
   *   folded?: boolean, job?: string | null, onStep?: StepSink | null, transfer?: boolean, live?: LiveSummary | null, inTurn?: boolean, pointer?: boolean }} o
   * @returns {Promise<{ text: string, how: "fork" | "call" | "slices", model: string, calls?: number, folded?: true, slicedBecause?: string }>}
   */
  async function callWriter({ chain, list, lead, whole, writer, window = null, signal = null, folded = false, job = null, onStep = null, transfer = false, live = null, inTurn = !!live, pointer = false }) {
    const cfg = config.get();
    if (writer.fork && whole && live) {
      onStep?.({ message: `a fork of the running turn writes the earlier turns' summary (${writer.model})` });
      const result = await live.write(signal).catch(e => {
        // The live fork runs under the turn's request. Only the replacement belongs to this job.
        if (e instanceof SummaryRefusal) e.refusal.onTurn = true;
        throw e;
      });
      if (signal?.aborted) throw new Error("the summary's call was stopped");
      if (result && "text" in result && result.text) return { text: result.text, how: "fork", model: writer.model };
      // Null means no fork was possible. Any result means the call already went out: a transfer makes no second pass.
      if (transfer && result) throw new Error("error" in result ? result.error : "the fork returned no summary");
      if (result && "error" in result) log("warn", `sessions: ${chain.id} live fork failed (${result.error}), summarizing the transcript instead`);
    } else if (writer.fork && whole && subagents?.forkCall) {
      const last = list[list.length - 1];
      onStep?.({ message: `a fork of the session's own request writes the summary (${writer.model})` });
      const f = await subagents.forkCall(chain.id, FORK_SUMMARY_INSTRUCTION, {
        model: writer.model, signal, endsWith: last?.final ? textOfMessage(last.final) : null,
        window: Number(window) || 0, minTokens: FORK_MIN_TOKENS, stream: true, textOnly: true, forkFor: "compaction", retry: !transfer, job, ...(inTurn ? { idleMs: summaryIdleMs(speedOf?.(writer.model)) } : {}),
      });
      const text = f?.ok ? summaryOfReply(f.text) : "";
      if (text) return { text, how: "fork", model: writer.model };
      // A stop, or Send without it, ended the fork: nothing more is called, and no failure is logged of it.
      if (signal?.aborted) throw new Error("the summary's call was stopped");
      // Null means no fork was possible. Any result means the call already went out.
      if (transfer && f) throw new Error(f.ok ? "the fork returned no summary" : f.error);
      if (f && !f.ok) log("warn", `sessions: ${chain.id} compaction fork failed (${f.error}); summarizing the transcript instead`);
    }
    const r = readingFor(cfg, writer.model, summaryReadings(lead, list, folded));
    const folds = !folded && r.reads !== "whole";
    const as = folds ? { folded: /** @type {const} */ (true) } : {};
    const call = r.call?.();
    if (call) {
      onStep?.({ message: `${writer.model} writes the summary in one call${folds ? ", from the turns with their tool calls folded" : ""}` });
      const text = await summarize(memory, { ...call, model: writer.model, chainId: chain.id, signal, jobId: job, inTurn });
      const floor = summaryFloor(r.tokens, r.sliceTokens, r.minSummaryPercent);
      if (text && estimateTokens(text) >= floor) return { text, how: "call", model: writer.model, ...as };
      if (signal?.aborted) throw new Error("the summary's call was stopped");
      if (!memory?.sliceSummarize) return { text: "", how: "call", model: writer.model, ...as };
      onStep?.({ message: `${writer.model} returned ${text ? "too short a summary" : "an empty summary"}. Reading the turns in slices.` });
    }
    if (!memory?.sliceSummarize) throw new Error("the turns exceed one call and the slice pass is unavailable");
    const messages = [...(lead ? summaryHead(lead, null, pointer ? POINTER_ACK : SUMMARY_ACK) : []), ...list.flatMap((t) => readMessages(t, folded || folds))];
    const planned = Math.ceil(r.tokens / r.sliceBudget);
    const pass = await memory.sliceSummarize({ chainId: chain.id, messages, model: writer.model, windowTokens: r.window, signal, jobId: job, ...(inTurn ? { inTurn } : {}), onProgress: (p) => onStep?.({ message: p.message, percent: p.percent, planned }) });
    const slicedBecause = call ? "short" : r.call ? "size" : null;
    return { text: String(pass.text || "").trim(), how: "slices", model: writer.model, calls: pass.calls, ...(slicedBecause ? { slicedBecause } : {}), ...as };
  }

  /**
   * The summary a coding agent writes of its own session (HarnessV3-ACP AC5-4: Self), asked as a fork of Filament's
   * warm request is (`forkSummaryInstruction`), within the room the side it is for has (`budget`): the agent's analysis
   * dropped, as every summary's is.
   * @param {SelfWriter} self @param {AbortSignal | null} signal
   */
  async function selfSummary(self, signal) {
    const r = await self.write((self.unanswered ? unansweredForkInstruction : forkSummaryInstruction)(self.budget ?? null), signal);
    return { text: summaryOfReply(r.text), how: r.how === "fork" ? "agent-fork" : "agent", model: self.model, usage: r.usage };
  }

  /**
   * Make room: the method asked (else the session's), run and written — a summary by the session's writer, whose
   * side model's reading of turns that fold to the instant line or under is the fold itself. `trigger` says who
   * asked — `line` (the harness's turn start) or `manual` (Compact now) — which is the row's kind. `guard` is asked
   * right before anything is written (a summary takes minutes, and a turn that started meanwhile owns the history's
   * head): a reason from it refuses the write. A failure carries the status a caller answers with. Once its row is
   * written, the compaction starts its learning run, named by its trigger (`learning`, said in its note and op —
   * HarnessV3-Memory M7-D27). A summary's row carries what came back after it (AH-D9 b), read from `root` once the
   * summary is written. `held` weighs a coding agent's session by what its context holds (`weigh`); with `orFold`, a
   * method that needs a model to write with and has none gives way to fold, which calls none — a coding agent's session
   * at its line (HarnessV3-ACP AC5-2). With `self`, the agent writes the summary of its own session (AC5-4), which
   * needs no model of Filament's: the summary method, whatever the session's. `skip` lets the summary go (Send without
   * it), where `signal` stops the turn itself; with `fallback` — a turn waits on it, sent as Filament composes it — a
   * summary whose writer fails, falls silent or is let go gives way to fold, and without it one let go writes nothing
   * (the filament-agent plan's D6). `job` and `onStep` go to the summary's writer: its calls carry the job's id, and
   * it says its steps (HarnessV3-FailurePoints §5.1 item 3).
   * @param {{ chain: any, doc: any, turns: any[], compactions: any[], sessionModel: string, window: number | null, measure: MeasureFn, held?: number | null, live?: LiveSummary | null, inTurn?: boolean, orFold?: boolean,
   *   trigger: "line" | "manual" | "fresh" | "switch", method?: string | null, signal?: AbortSignal | null, fallback?: boolean, skip?: AbortSignal | null,
   *   transfer?: ((model: string, self: boolean) => string | { message: string }) | null, guard?: (() => string | null) | null, root?: string | null, self?: SelfWriter | null, selfOnly?: boolean, job?: string | null, onStep?: StepSink | null }} o
   * @returns {Promise<{ ok: true, method: Method, kind: string, id: number, fromTurn: number, toTurn: number, chars: number, before: number, after: number, model: string | null, how: string, note: string, learning: Learning | null, refusal?: SummaryRefusal["refusal"] }
   *   | { ok: false, method: Method | null, status: number, error: string, refusal?: SummaryRefusal["refusal"], covered?: true }>} `covered`: a fold asked where every turn is
   *   folded already
   */
  async function run({ chain, doc, turns, compactions, sessionModel, window, measure, trigger, method = null, signal = null, fallback = false, skip = null, guard = null, transfer = null, root = null, held = null, live = null, inTurn = !!live, orFold = false, self = null, selfOnly = false, job = null, onStep = null }) {
    // What the folder holds, read while the summary is written: the block after it says it.
    const reading = stillOpen?.refresh?.(chain.id) ?? null;
    const { plan: p, work } = await weigh({ chain, doc, turns, compactions, sessionModel, window, measure, root, held, live, sealed: !!self?.sealed });
    const asked = self ? "summary" : method || p.method;
    if (!COMPACTION_METHODS.includes(asked)) return { ok: false, method: null, status: 400, error: `"${asked}" is not a compaction method` };
    let m = /** @type {Method} */ (asked);
    /** @type {any} */
    let est = p.methods[m];
    // The agent is the writer the summary lacks: only nothing to summarize stops it — and its session holds the turns a
    // pointer at the copy's head left out, a turn since or none (`holds`).
    const selfCan = !!self && (est.possible || est.status === 400 || work.holds);
    const folds = !self && (orFold || p.writers.refused) && m !== "fold" && !est.possible && est.status === 400 && p.methods.fold.possible;
    if (folds) {
      m = "fold";
      est = p.methods.fold;
    }
    // Refused for want of a model: the way that needs none is named, where it can run.
    const free = est.status === 400 && p.methods.fold.possible ? ` — ${methodName("fold")} makes room with no model call` : "";
    if (!est.possible && !selfCan) return { ok: false, method: m, status: est.status || 409, error: `${m}: ${est.why || "nothing to do"}${free}`, ...(est.covered ? { covered: /** @type {const} */ (true) } : {}) };
    /** Refused right before the write, in the words the guard gives. */
    const blocked = () => (signal?.aborted ? "stopped before anything was written" : guard?.() || null);
    const kind = KIND_BY_TRIGGER[trigger] || "manual";
    const a = archive();
    // The method asked by its name, with its number, as the page says it (HarnessV4_Tasks U3, UX-4).
    const asks = methodName(asked);
    const why = folds ? p.writers.refused ? ` (${p.writers.refused.model} declined a summary in this chat)` : ` (${asks}: no model to write with, and folding calls none)` : "";
    const words = triggerWords(trigger);

    /** @type {{ refusal?: SummaryRefusal["refusal"] }} */
    const failedCall = {};
    /** Fold, written here: no model is asked. `lwhy` ends the note's clause. @param {any} lest @param {string} lwhy */
    const landFold = async (lest, lwhy) => {
      const stop = blocked();
      if (stop) return { ok: /** @type {const} */ (false), method: /** @type {const} */ ("fold"), status: 409, error: stop };
      const list = work.lists.fold;
      const fromTurn = list[0].n, toTurn = list[list.length - 1].n;
      const marks = work.foldMarks.map((m) => ({ turnId: m.turn.turnId, shape: m.shape }));
      const { id } = a.compactTurns(chain.id, { marks, kind, method: "fold", fromTurn, toTurn, window: "harness", detail: { ...(trigger === "switch" && { trigger }), before: p.now, ...(p.nowEstimated ? { beforeEstimated: true } : {}), after: lest.after, exact: !!lest.exact, model: null, how: "local", ...failedCall } });
      // A fold brings nothing back after it: the next turn's first message says what is open (the owner's of 11-09).
      stillOpen?.folded?.(chain.id);
      const learning = learns(chain, trigger);
      const note = `compaction: ${foldedWords(work.foldMarks)} folded ${words}${lwhy} — ≈${p.now.toLocaleString()} → ≈${lest.after.toLocaleString()} tokens${learningWords(learning)}`;
      ops.record("compaction", `session ${chain.id}: turns ${fromTurn}–${toTurn} folded (fold, ${words})`, { sub: "fold", detail: { chainId: chain.id, fromTurn, toTurn, turns: list.length, before: p.now, after: lest.after, trigger, ...failedCall, ...learningDetail(learning) }, ref: { chainId: chain.id } });
      return { ok: /** @type {const} */ (true), method: /** @type {const} */ ("fold"), kind, id, fromTurn, toTurn, chars: 0, before: p.now, after: lest.after, model: null, how: "local", note, learning, ...failedCall };
    };
    if (m === "fold") return landFold(est, why);
    // The destination's complete request was weighed with these local folds. Use
    // them before a paid line pass, without changing an explicit writer choice.
    const fold = p.methods.fold;
    if (transfer && trigger === "line" && !self && !method && fold.possible && fold.instant && p.line && p.window &&
        transferFits(fold.after, { usable: p.line, maxInput: p.window - THINKING_MIN }))
      return landFold(fold, " (the folded conversation fits without a summary call)");
    // The side model's turns, their tool calls folded, at the instant line or under (the owner's rules of 10-31): the
    // fold itself, and no model is called.
    if (!self && est.reads === "instant")
      return landFold(p.methods.fold, ` (the side model's reading: the turns, their tool calls folded, leave ≈${Number(est.earlier).toLocaleString()} tokens, within the ${p.instantTokens.toLocaleString()} of an instant fold, so no model call)`);

    const list = work.lists.summary;
    const writer = work.writer;
    if (!writer && !self) return { ok: false, method: m, status: 400, error: est.why || "no model to summarize with" };
    const who = self ? `the agent (${self.model})` : `the compaction model (${writer?.model})`;
    // The writer stops with the turn, and where the person lets the summary go (`skip`), with that too.
    const writing = skip && signal ? AbortSignal.any([signal, skip]) : skip || signal;
    /** Fold in the summary's place (D6), where it can make room: at once, and with no model. @param {string} lwhy */
    const foldInstead = async (lwhy) => (p.methods.fold.possible ? landFold(p.methods.fold, lwhy) : null);
    /** The person let the summary go (Send without it): fold where the turn falls back on it, else nothing is
     *  written. */
    const letGo = async () =>
      (fallback && (await foldInstead(" (you sent it on without the summary; folding calls no model)"))) || {
        ok: /** @type {const} */ (false),
        method: m,
        status: 409,
        error: fallback ? `sent on without the summary, and fold has no room to make: ${/** @type {any} */ (p.methods.fold).why || "nothing to fold"}` : "sent on without the summary",
      };
    /** @type {{ text: string, how: string, model: string, calls?: number, folded?: true, slicedBecause?: string, refusal?: SummaryRefusal["refusal"], usage?: import("../../core/ports.js").AgentSummary["usage"] }} */
    let w;
    // How long the summary took to write: its row says it (HarnessV4_Tasks U3-5, UX-8).
    // A whole pass, including its slices, is one writer. Planning and instant folds never reserve it.
    if (transfer) {
      const stopped = blocked();
      if (stopped) return { ok: false, method: m, status: 409, error: stopped };
      const start = transfer(self ? self.model : /** @type {Writer} */ (writer).model, !!self);
      if (typeof start === "string") {
        return (fallback && (await foldInstead(` (${start}, so folding made the room without a model call)`))) ||
          { ok: false, method: m, status: 409, error: start };
      }
      const report = onStep;
      report?.(start);
      onStep = (s) => report?.({ ...s, message: `${start.message} ${s.message}` });
    }
    const began = now();
    const readWith = (/** @type {Writer} */ by) => callWriter({ chain, list, lead: work.lead, whole: true, writer: by, window: p.window, signal: writing, folded: work.folded, job, onStep, transfer: !!transfer, live, inTurn, pointer: isPointer(work.head) });
    try {
      if (self) onStep?.({ message: `${self.model} writes the summary of its own session` });
      const first = self ? selfSummary(self, writing) : readWith(/** @type {Writer} */ (writer));
      // With no turn since the pointer the holding session has, no other writer has anything to stand for.
      w = await first.catch(e => afterSummaryRefusal(e, {
        cfg: config.get(), doc, memory, model: self?.model || /** @type {Writer} */ (writer).model,
        signal: writing, pinned: selfOnly || !!transfer || (work.holds && !list.length), costOfRequest, declinedWriters: decisions(chain.id).all(),
      }, model => readWith({ model, fork: false, why: "after refusal", cost: null, listCost: null })));
      if (w.refusal) {
        failedCall.refusal = w.refusal;
        decisions(chain.id).remember(sessionModel, w.refusal);
      }
    } catch (/** @type {any} */ e) {
      if (signal?.aborted) return { ok: false, method: m, status: 409, error: "stopped before anything was written" };
      if (skip?.aborted) return letGo();
      if (e instanceof SummaryRefusal) {
        decisions(chain.id).remember(sessionModel, e.refusal);
        const { requestId, cost } = e.refusal;
        failedCall.refusal = { ...e.refusal, cost: cost ?? (requestId ? costOfRequest(requestId) : null) };
      }
      const failed = `${who} failed: ${String(e.message || e).slice(0, 200)}`;
      log("warn", `sessions: ${chain.id} compaction of turns ${work.start.fromTurn}–${work.toTurn} failed: ${e.message}`);
      const fold = fallback || (failedCall.refusal && !selfOnly && !transfer);
      return (fold && (await foldInstead(` (${failed}, so folding made the room; it calls no model)`))) || { ok: false, method: m, status: 502, error: failed, ...failedCall };
    }
    // Over a pointer, the summary stands for the turns from its cut on, and keeps what the pointer stood for (A11) — but
    // the agent's, written in the session that holds those turns, stands for them too (`holds`). A writer that took over
    // after the agent refused read only the turns since.
    const holds = work.holds && (w.how === "agent" || w.how === "agent-fork");
    const { start } = holds ? work : work.plain;
    const { fromTurn, pointed } = start;
    const toTurn = /** @type {number} */ (holds ? work.toTurn : work.plain.toTurn);
    const landing = !!w.text && !signal?.aborted && !skip?.aborted;
    // Read now, not when it was weighed: the summary took its time, and the files are what the disk holds when it lands.
    // What the folder holds, as its read came in — waited for a little where it is still under way.
    if (landing && reading) await Promise.race([reading, new Promise((r) => setTimeout(r, MORE_WAIT_MS).unref?.())]);
    const back = landing ? work.backAfter(toTurn) : null;
    // What the next request weighs with the summary as it was written — the composition itself, where the plan weighed
    // a stand-in for it (HarnessV4_Tasks U3-5: the row says what happened, not what was guessed before it). Weighed
    // before the guard is asked, so nothing waits between the guard and the write. A measure that fails keeps the
    // plan's figure, said as the estimate it is.
    const weighed = landing
      ? await measure({ turns, compactions: [...compactions, pendingRow(start, toTurn, w.text, back?.text)] }).then((x) => Number(x.sent) || null, () => null)
      : null;
    const stop = blocked();
    if (stop) return { ok: false, method: m, status: 409, error: stop };
    // Let go while it wrote: a slice pass ends early with the slices it has, not with an error — the person's word
    // stands over a summary of part of the turns.
    if (skip?.aborted) return letGo();
    if (!w.text) {
      const empty = `${who} returned an empty summary`;
      return (fallback && (await foldInstead(` (${empty}, so folding made the room; it calls no model)`))) || { ok: false, method: m, status: 502, error: empty };
    }
    // A summary that leaves the chat no smaller than it is (HarnessV4_Tasks C30 item 7): a short chat's turns weigh less
    // than a summary of them. Room is what was asked for, so it is not written — a turn that waits on it folds instead,
    // where folding makes room — and the answer says so by its figures; the way's line said it would, before. What the
    // session holds now is its measure: Filament's composition, or what a coding agent's context holds, the room its
    // fresh start from the copy makes. Not one for a move by the session that holds what the copy's pointer left out
    // (`holds`): over the pointer's line, which weighs next to nothing, any summary is bigger, and it is written for
    // those turns, within the room the side it is for has (`budget`, the lead's reply to lt_bdb559f7).
    if (weighed != null && weighed >= p.now && !(holds && self?.budget != null)) {
      const bigger = `${who} wrote a summary that leaves the chat no smaller — ≈${weighed.toLocaleString()} tokens with it, ≈${p.now.toLocaleString()} as it is — so nothing was written`;
      return (fallback && (await foldInstead(` (${bigger}; folding calls no model)`))) || { ok: false, method: m, status: 409, error: bigger };
    }
    const after = weighed ?? est.after;
    // What a coding agent holds (`held`) is not Filament's composition: there the figure stays an estimate.
    const exact = weighed != null && !work.folded && !(Number(held) > 0);
    const { id } = a.addCompaction(chain.id, { fromTurn, toTurn, summaryText: w.text, kind, window: "harness", method: m, detail: { ...(trigger === "switch" && { trigger }), before: p.now, ...(p.nowEstimated ? { beforeEstimated: true } : {}), after, exact, model: w.model, how: w.how, ...failedCall, ...(w.calls ? { calls: w.calls } : {}), ...(w.slicedBecause ? { slicedBecause: w.slicedBecause } : {}), ...(w.folded ? { folded: true } : {}), ...(pointed ? { pointed } : {}), ms: Math.max(0, now() - began) }, attached: back?.text ? back : null });
    // What is still open, as the block after it says it, is what the agent reads from now on.
    stillOpen?.told(chain.id);
    const learning = learns(chain, trigger);
    const sliced = w.slicedBecause === "size" ? " (the final request was too large for one call)" : w.slicedBecause === "short" ? " (the first reply was too short)" : "";
    const how =
      w.how === "fork"
        ? `${w.model}, from its warm cache`
        : w.how === "slices"
          ? `${w.model}, in ${w.calls ?? "several"} slices${sliced}`
          : w.how === "agent-fork"
            ? `${w.model}, the agent itself, in a fork of its session`
            : w.how === "agent"
              ? `${w.model}, the agent itself, in its session`
              : w.model;
    const read = w.folded ? ", from the turns with their tool calls folded (too big whole for one call)" : holds ? ", the turns its own compaction handed no summary of among them" : "";
    const note = `compaction: ${spanWords(fromTurn, toTurn)} summarized ${words} by ${how}${read}${why}${learningWords(learning)}${failedCall.refusal ? `. ${failedCall.refusal.message}` : ""}`;
    // What an agent's summary cost, as it counted it (AC5-4): an op's detail keeps flat figures only.
    const u = w.usage;
    ops.record("compaction", `session ${chain.id}: turns ${fromTurn}–${toTurn} compacted into one summary (${m}, ${words})`, {
      sub: kind,
      detail: {
        chainId: chain.id, fromTurn, toTurn, chars: w.text.length, model: w.model, how: w.how, ...failedCall, method: m, trigger, window: p.window,
        ...(u ? { inputTokens: u.input, outputTokens: u.output, cacheReadTokens: u.cacheRead, cacheWriteTokens: u.cacheWrite } : {}),
        ...learningDetail(learning),
      },
      ref: { chainId: chain.id },
    });
    return { ok: true, method: m, kind, id, fromTurn, toTurn, chars: w.text.length, before: p.now, after, model: w.model, how: w.how, ...failedCall, note, learning };
  }

  /**
   * The agent compacts its own session (HarnessV3-ACP AC5-5) — on Compact now, a typed `/compact`, or at its line under
   * the way own: `agent` asks it, with what to keep (`words`, `ownInstruction`) and, with `fork`,
   * a fork of the session kept from before, for Undo. Once the agent says it compacted, its row is written — the method
   * own, the trigger's kind, the agent's figures where it named them, and the summary it handed over where it handed
   * one (`facts.summary`, the agent's name `by`): Filament's copy of the chat starts from that summary from then on, as
   * the agent's own context does, so the copy stays the size of what the agent holds. An agent that hands none over
   * (Codex, Cursor) leaves the copy's turns as they were. An undo takes the row away: the copy's turns stand again,
   * for the session a fork kept from before, or a fresh one. Nothing is learned from it, and no guard is asked: the
   * archive keeps every turn, and what the agent did stands. Refused when no
   * turn finished since the agent's last own compaction. A summary handed over keeps the block after it with its row
   * (`blockAfter`, of the turns it stands for), as one handed over in the middle of a turn does (agent-copy.js): what
   * starts from the copy is handed the files, the plan, the task graph and what is still open (the review of cb2d2d1f0).
   * What the agent kept whole outside that summary, the newest turn's end (`facts.kept`: Claude keeps its newest
   * answer, which its summary was written without), the row keeps (`detail.kept`), placed by the record of the newest
   * turn that holds its first message (`meta.keptMarks`, core/kept-marks.js `placeKeptIn`: a short turn's whole kept
   * reaches into the one before it; the newest turn whole where none holds it): the copy keeps that turn
   * from there on and the turns after it (compaction.js `keptTurn`), so what starts from it knows what the agent last
   * said, and the block after the summary is of the turns before what it keeps.
   * What its session holds after it is said as about the agent's own figure (agent-line.js `ownAfter`, with its own
   * `share` of its context where that figure is `bare`; `exact` false), which can leave out its prompt and tools, until
   * its session's next turn counts it in its first request (agent-copy.js `ownCounted`, by `session`; the lead's X14b). The row keeps the agent's own id for it (`compactionId`, with
   * `upstream`): one the chat keeps a row of already is not written again (core/pointer.js `ownCompactionKey`).
   * @param {{ chain: any, turns: any[], compactions: any[], model: string, by?: string | null, upstream?: string | null, share?: number | null, trigger: "line" | "manual", words?: string, fork: boolean,
   *   blockAfter?: ((toTurn: number, cut?: { during?: number, cutAfter?: string | null, pointer?: boolean } | null) => { text: string } | null) | null,
   *   agent: (o: { keep: string, fork: boolean, record: (facts: import("../../core/ports.js").AgentOwnCompaction) => number, signal: AbortSignal | null,
   *     onEvent: ((ev: any) => void) | null }) => Promise<import("../../core/ports.js").AgentOwnCompaction>,
   *   signal?: AbortSignal | null, onEvent?: ((ev: any) => void) | null }} o
   * @returns {Promise<{ ok: true, method: "own", kind: string, id: number, fromTurn: number, toTurn: number, chars: number, before: number, after: number, estimated?: boolean, model: string, how: "agent-own", forked: boolean, note: string, learning: null }
   *   | { ok: false, method: "own", status: number, error: string, covered?: true }>}
   */
  async function own({ chain, turns, compactions, model, by = null, upstream = null, share = null, trigger, words = "", fork, blockAfter = null, agent, signal = null, onEvent = null }) {
    const last = turns.at(-1);
    if (!last) return { ok: false, method: "own", status: 409, error: "nothing to compact: the session has no completed turns" };
    // What the agent's session holds is asked here, not Filament's copy (compaction.js `ownStill`): its room is made already.
    const prior = ownStill(compactions, turns);
    if (prior)
      return { ok: false, method: "own", status: 409, error: `nothing to compact: the agent compacted its own context after turn ${prior.to_turn}, and no turn has finished since`, covered: true };
    const head = compactionHead(compactions);
    const toTurn = last.n;
    const keep = ownInstruction(words);
    const kind = KIND_BY_TRIGGER[trigger] || "manual";
    // The skills it has loaded, read before it compacts: a summary it hands over moves the copy's head past them.
    const loaded = skillsLoaded?.(chain.id) ?? [];
    /** The row once written, with what the agent said, and what its session holds after it by the row (`after`, `about`). */
    const got = { row: /** @type {{ id: number, from: number, facts: import("../../core/ports.js").AgentOwnCompaction, kept: { turn: number, placed: boolean } | null, after: number, about: boolean } | null} */ (null) };
    /** @param {import("../../core/ports.js").AgentOwnCompaction} facts */
    const record = (facts) => {
      // `untold`: the agent takes no instructions for it, and what to keep was not passed on. `kept`: the end of a turn
      // it kept outside its summary, from the results of `cutAfter` on (`placed` false: the newest turn whole, its first
      // message kept being none the turns' records hold).
      const at = facts.summary ? placeKeptIn(turns.map((t) => ({ n: t.n, marks: t.meta?.keptMarks })).reverse(), facts.kept) : null;
      const kept = at ? { turn: at.turn, cutAfter: at.cutAfter, ...(at.placed ? {} : { placed: false }) } : null;
      // One that handed no summary over, from a session that held the whole chat, is a pointer: the copy starts after the
      // turns it compacted all the same, the line that says so in a summary's place (the lead's X12 A2). One whose
      // session held less than the chat (`owes`) moves nothing: its row keeps no text.
      const pointer = !facts.summary && !facts.owes;
      // The turns its session held: a thread started from the copy after another's pointer holds that one's line alone.
      const start = ownStart(head, turns[0].n, upstream, facts.session);
      const about = ownAfter({ rows: compactions, upstream, said: facts.tokensAfter, share, bare: !!facts.bare });
      const detail = {
        ...(facts.tokensBefore ? { before: facts.tokensBefore } : {}), ...(about ? { ...about, exact: false } : { exact: true }), model, ...(by ? { by } : {}), ...(upstream ? { upstream } : {}), how: "agent-own", ms: facts.ms,
        ...(facts.forked ? { forked: true } : {}), ...(keep && !facts.instructed ? { untold: true } : {}), ...(kept ? { kept } : {}), ...(pointer ? { pointer: true } : {}), ...(facts.compactionId ? { compactionId: facts.compactionId } : {}), ...(facts.session ? { session: facts.session } : {}),
        ...(start.pointed ? { pointed: start.pointed } : {}),
      };
      // One compaction is one row: the chat's row of it already, by the agent's own id for it, stands.
      const key = facts.compactionId ? ownCompactionKey({ method: "own", detail }) : null;
      const same = key ? archive().getCompactions(chain.id).find((/** @type {any} */ c) => ownCompactionKey(c) === key) : null;
      if (same) {
        got.row = { id: same.id, from: Number(same.from_turn) || start.fromTurn, facts, kept: at ? { turn: at.turn, placed: at.placed } : null, after: Number(same.detail?.after) || 0, about: same.detail?.exact === false };
        return same.id;
      }
      // As one made in the middle of a turn: the block is of the turns before the one the copy keeps from its cut.
      const back = (facts.summary || pointer) && blockAfter ? blockAfter(kept ? kept.turn - 1 : toTurn, kept ? { during: kept.turn, cutAfter: kept.cutAfter } : pointer ? { pointer: true } : null) : null;
      const summaryText = facts.summary ? String(facts.summary) : pointer ? pointerLine({ by, from: start.pointed?.from ?? start.fromTurn, to: toTurn }) : null;
      const { id } = archive().addCompaction(chain.id, { fromTurn: start.fromTurn, toTurn, summaryText, kind, window: "harness", method: "own", detail, attached: back?.text ? back : null });
      got.row = { id, from: start.fromTurn, facts, kept: at ? { turn: at.turn, placed: at.placed } : null, after: about?.after ?? 0, about: !!about };
      return id;
    };
    try {
      await agent({ keep, fork, record, signal, onEvent });
    } catch (/** @type {any} */ e) {
      // A row written stands: the agent compacted, whatever failed after.
      if (!got.row) {
        if (signal?.aborted) return { ok: false, method: "own", status: 409, error: "stopped before the agent compacted" };
        log("warn", `sessions: ${chain.id} the agent's own compaction failed: ${e.message}`);
        // Its words end a clause of the note's ("…: why, so Filament made room on its copy instead").
        return { ok: false, method: "own", status: 502, error: `the agent's own compaction failed: ${String(e.message || e).trim().replace(/\.$/, "").slice(0, 300)}` };
      }
    }
    // The agent's bridge lists the compaction (`record`) before it answers.
    const { id, from: fromTurn, facts: f, kept: held, after, about } = /** @type {NonNullable<typeof got.row>} */ (got.row);
    // Its own summary may have left out what is still open, and nothing after it said it: the next turn's first prompt
    // does — and names the skills it had loaded, kept with the chat until then as a compaction in a turn keeps them.
    stillOpen?.untold(chain.id);
    skillsBack.compacted(chain.id, CHATS_AGENT, [...loaded].reverse());
    const when = trigger === "line" ? "at the compaction line" : "on request";
    const figures = f.tokensBefore && after ? ` — ${f.tokensBefore.toLocaleString()} → ${about ? "about " : ""}${after.toLocaleString()} tokens` : f.tokensBefore ? ` — at ${f.tokensBefore.toLocaleString()} tokens` : "";
    const kept = f.forked ? "; a fork keeps the session from before, for Undo" : "";
    const unsaid = keep && !f.instructed ? "; it takes no instructions for it, so what to keep was not passed on" : "";
    const copy = f.summary
      ? `; Filament's copy of the chat starts from its summary${!held ? "" : `, then what it kept whole ${held.turn === toTurn ? `of turn ${toTurn}` : `from turn ${held.turn} on`}${held.placed ? "" : " (all of that turn: what it kept could not be placed in it)"}`}`
      : f.owes
        ? "; its session held less than the whole chat, so Filament's copy keeps the turns as they were"
        : `; it handed no summary over: Filament's copy starts after turn ${toTurn} all the same, the turns before it in the archive`;
    const note = `compaction: ${spanWords(fromTurn, toTurn)} compacted ${when} by the agent itself (${model}), in its own session${figures}${copy}${kept}${unsaid}`;
    // What the compaction cost, as the agent counted it: an op's detail keeps flat figures only.
    const u = f.usage;
    ops.record("compaction", `session ${chain.id}: turns ${fromTurn}–${toTurn} compacted by the agent itself (own, ${when})`, {
      sub: kind,
      detail: {
        chainId: chain.id, fromTurn, toTurn, model, how: "agent-own", method: "own", trigger, ms: f.ms,
        ...(f.tokensBefore ? { before: f.tokensBefore } : {}), ...(after ? { after, ...(about ? { estimated: true } : {}) } : {}), ...(f.tokensAfter ? { agentAfter: f.tokensAfter } : {}), ...(f.forked ? { forked: true } : {}),
        ...(u ? { inputTokens: u.input, outputTokens: u.output, cacheReadTokens: u.cacheRead, cacheWriteTokens: u.cacheWrite } : {}),
      },
      ref: { chainId: chain.id },
    });
    return { ok: true, method: "own", kind, id, fromTurn, toTurn, chars: String(f.summary || "").length, before: f.tokensBefore, after, ...(about ? { estimated: true } : {}), model, how: "agent-own", forked: f.forked, note, learning: null };
  }

  /**
   * The compaction just written starts its learning run (HarnessV3-Memory M7-D27): memory's answer, or null when memory
   * has no learner door (a compactor built without one).
   * @param {any} chain @param {string} door
   * @returns {Learning | null}
   */
  function learns(chain, door) {
    if (!memory?.compacted) return null;
    const refused = decisions(chain.id).all();
    const skipWriter = (/** @type {string} */ model) => !!declined(config.get(), refused, model);
    return memory.compacted(chain.id, { door, ...(refused.length ? { skipWriter } : {}) });
  }

  /** Partial histories (autofit and fork briefs) bypass run(), which records full compaction refusals.
   * @param {Parameters<typeof callWriter>[0] & {sessionModel?: string}} o */
  async function writeSummary(o) {
    try {
      return await callWriter(o);
    } catch (e) {
      if (!o.whole && o.sessionModel && e instanceof SummaryRefusal)
        decisions(o.chain.id).remember(o.sessionModel, { ...e.refusal, model: o.writer.model });
      throw e;
    }
  }
  const resetWriter = (/** @type {string} */ id) => decisions(id).reset();
  const onModel = (/** @type {string} */ id, /** @type {string} */ model) => decisions(id).onModel(model);
  const refusedBy = (/** @type {string} */ id, /** @type {string} */ model) => decisions(id).forModel(model);
  return { plan, run, own, writerFor, writeSummary, resetWriter, onModel, refusedBy, learns };
}

/** What memory answers when a compaction starts its learning run (HarnessV3-Memory M7-D27). @typedef {{ learning: true, model: string } | { learning: false, why: string }} Learning */

/**
 * What a compaction's note says of its learning run (M7-D27): learning from the turns now, or why not; "" when memory
 * did not answer.
 * @param {Learning | null} l
 */
export function learningWords(l) {
  if (!l) return "";
  return l.learning ? `; learning from them now on ${l.model}` : `; nothing learned from them now: ${l.why}`;
}
/** The compaction op's detail of its learning run (M7-D27): `started`, or why not. @param {Learning | null} l */
export function learningDetail(l) {
  if (!l) return {};
  return { learning: l.learning ? "started" : l.why };
}

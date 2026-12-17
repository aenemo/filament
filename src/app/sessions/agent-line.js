// @ts-check
// When and how a coding agent's session makes room (HarnessV3-ACP AC5-3). The agent composes its own context and
// compacts it itself; Filament's composition of the chat only seeds a fresh agent session. So the session's line is the
// share of the agent's window it chose (`context.compaction.thresholdPercent`), read against what the agent last said
// its context holds (HarnessV3-ACP AC3-5's count, on the newest turn's record). How it makes room is the session's
// way (`context.compaction.agent`): the agent's own compaction (AC5-5), the agent writing Filament's summary (Self), or
// Filament's methods on its copy (Ours), the suggestion reading the agent's cache. A session whose cache has gone cold
// asks before it goes on (cache-clock.js).
import { flattenMessages, isUserTurn } from "../../core/wire/flatten.js";
import { ofCopyAlone, usableWindow } from "./compaction.js";
import { cutOffBefore, refusedTurn } from "./shapes.js";
import { agentOwn } from "../../services/token-calib.js";

/**
 * What an agent's context holds as a turn starts. `unsaid`: after the agent's own compaction that named no figure after
 * it, so `held` is 0 until its next turn counts.
 * @typedef {{ held: number, window: number | null, estimated: boolean, endedAt: number, unsaid?: boolean }} AgentHeld
 */

/**
 * What a turn says its agent's context held when it was last heard from. A finished turn: its record's count, folded
 * into its facts. One a restart cut off (`meta.cutOff`): the newest count its run log kept, which the next start wrote
 * on it (`meta.cut.held`, app/sessions/cut-turns.js) — the agent's session still holds that. One that failed after
 * doing work (`meta.failed`, HarnessV4_Tasks B1): the count its record kept as it failed. `named`: the window the
 * agent named, 0 where it named none; `carried`: the window the record carries, whoever named it.
 * @param {any} t
 * @returns {{ upstream: string | null, held: number, named: number, carried: number, estimated: boolean, endedAt: number }}
 */
function saidBy(t) {
  if (t.meta?.cutOff) {
    const h = t.meta.cut?.held;
    return { upstream: h?.upstream ?? null, held: Number(h?.tokens) || 0, named: Number(h?.window) || 0, carried: 0, estimated: h?.exact === false, endedAt: Number(t.meta.cut?.at) || 0 };
  }
  const c = t.meta?.facts?.context;
  const carried = Number(c?.window) || 0;
  return { upstream: t.meta?.facts?.upstream ?? null, held: Number(c?.held) || 0, named: c?.source === "agent" ? carried : 0, carried, estimated: !!c?.estimated, endedAt: Number(t.endedAt) || Number(t.meta?.failed?.at) || 0 };
}

/**
 * What the agent's context holds as a turn starts: what it said at the end of the session's newest finished turn, or
 * the last count of a turn a restart cut off or that failed after it, where one was kept (HarnessV4_Tasks A2, B1; a
 * turn that ended without its reply and with no count says nothing, the filament-agent plan's 2b-C D8) —
 * when that turn ran on this agent and no compaction of Filament's came since, which starts the next turn on a fresh
 * agent session (HarnessV3-ACP AC5-1). After the agent's own compaction since (AC5-5), what its row says it holds after
 * it, from then — about that (`estimated`) until a request after it counted it (`ownAfter`); 0, `unsaid`, where it said
 * nothing after it; one it made in the middle of that turn is in the turn's own count,
 * which stands, and a summary Filament wrote for its copy alone changed nothing the agent holds (`ofCopyAlone`). Null
 * where there is nothing to judge: another engine answered last,
 * the agent counted nothing, or the next turn starts fresh. The window is the one the agent named, else `window`
 * (Filament's for the model), else what the record carries.
 * @param {{ turns: readonly any[], compactions: readonly any[], upstream: string, window: number | null }} o
 * @returns {AgentHeld | null}
 */
export function agentHeld({ turns, compactions, upstream, window }) {
  return heldOf({ turns, compactions, upstream, window })?.at ?? null;
}

/**
 * What the agent's context holds as a turn starts (`agentHeld`), with the agent's own compaction it reads that from,
 * where it does (`own`).
 * @param {{ turns: readonly any[], compactions: readonly any[], upstream: string, window: number | null }} o
 * @returns {{ at: AgentHeld, own: any } | null}
 */
function heldOf({ turns, compactions, upstream, window }) {
  const last = turns.findLast(counts);
  const said = last ? saidBy(last) : null;
  if (!last || !said || said.upstream !== upstream || said.held <= 0) return null;
  const since = sessionsSince(last, compactions);
  if (since.some((c) => c.method !== "own")) return null;
  const at = { held: said.held, window: said.named || window || said.carried || null, estimated: said.estimated, endedAt: said.endedAt };
  const own = since.at(-1);
  if (!own) return { at, own: null };
  const after = Number(own.detail?.after) || 0;
  return { at: { ...at, held: after, estimated: own.detail?.exact === false, endedAt: Number(own.created_at) || 0, ...(after ? {} : { unsaid: true }) }, own };
}

/**
 * What an agent's session holds after its own compaction, until a request after it counts it (the lead's X14b). The
 * agent's own figure (`said`) may leave out what its session holds beside the conversation — Claude Code's counts
 * neither its system prompt and tools nor what it attached again (29,743 said, 141,981 at the next request) — so it is
 * said as about that figure plus what its session held beside it after its newest own compaction in the chat that a
 * request counted (`agentAfter` there). Where none did and its figure counts its messages alone (`bare`, Claude's), its
 * own share as its sessions' starts measured it (`share`), else what the first request after its newest own compaction
 * read from its cache (`firstRead`); another agent's figure may hold some of its prompt already (Codex's), so nothing
 * is added to it until a request counts it. Null where it said no figure.
 * @param {{ rows: readonly any[], upstream: string | null, said: number, share?: number | null, bare?: boolean }} o  `rows`:
 *   the chat's compactions in force, oldest first
 * @returns {{ after: number, agentAfter: number } | null}
 */
export function ownAfter({ rows, upstream, said, share = null, bare = false }) {
  if (!(said > 0)) return null;
  const mine = rows.filter((c) => c.method === "own" && c.detail?.upstream === upstream);
  const counted = mine.findLast((c) => c.detail?.exact === true && Number(c.detail.agentAfter) > 0 && Number(c.detail.after) > 0);
  const read = mine.findLast((c) => Number(c.detail?.firstRead) > 0);
  const guessed = !bare ? 0 : Number(share) > 0 ? Number(share) : read ? Number(read.detail.firstRead) : 0;
  const beside = counted ? Math.max(0, Number(counted.detail.after) - Number(counted.detail.agentAfter)) : guessed;
  return { after: said + beside, agentAfter: said };
}

/**
 * Why the agent's session of the chat can go on no further, where it cannot (the owner's of 12-03: the card that asks
 * to make room came back at every message, its Compact and send refused as done already): the agent compacted its own
 * context since its newest turn and says it still holds the session's line or more (`own`), so a message sent into it
 * is past the line again and its own compaction has nothing new to compact until a turn finishes; or a try of it since
 * its newest turn the model reads failed with its context full (`full`: the agent refused a prompt for its size,
 * `facts.full` — a try that did no work too, which the turns the model reads leave out), and nothing compacted it since.
 * Either way the chat's next turn on the agent starts a fresh session from Filament's copy, which starts from the
 * agent's own summary where it handed one over, and is weighed at the composition's line as any fresh start is.
 *
 * Judged of the session as the chat left it — from its newest turn that counted (`counts`), with what was compacted
 * before another engine's turn that counted began after that — so a chat that moved to another model and back finds it
 * spent still, and a try that failed counting nothing, with work or without, leaves what the spent session was said to
 * hold the newest word on it. Any try that failed full spends it: one prompt too long for a session with room may stay
 * in the agent's own history, and a session kept would refuse every message after it. `tried`: a try of the agent's
 * began after what spent it (`startOf`), and so let that session go as it started (service.js), so the session its
 * bridge may hold now is that try's fresh one, to go on in. Null where the session goes on, or where nothing of this
 * agent's is there to judge.
 * @param {{ turns: readonly any[], tried?: readonly any[], compactions: readonly any[], upstream: string, window: number | null, compaction: any }} o
 *   `turns`: those the model reads (`modelTurnsOf`); `tried`: the chat's every turn, as the archive keeps them;
 *   `compaction`: the document's `context.compaction` section
 * @returns {{ why: "own", held: number, usable: number, tried: boolean, estimated?: boolean } | { why: "full", turn: number, tried: boolean } | null}
 *   `estimated`: what it holds is about that, until a request after its compaction counts it (`ownAfter`)
 */
export function agentSpent({ turns, tried = turns, compactions, upstream, window, compaction }) {
  // Never another agent's own turn reporting back (AC3-9), a command Filament answered, or a rewound turn.
  const apart = (/** @type {any} */ t) => !!t.meta?.command || !!t.meta?.rewound || (!!t.meta?.own && upstreamOf(t) !== upstream);
  const mine = (/** @type {any} */ t) => upstreamOf(t) === upstream;
  const read = turns.filter((t) => !apart(t));
  const tries = tried.filter((t) => !apart(t));
  /**
   * What compacted its session after a turn of it: what was made before another engine's turn that counted began after
   * that one — where `agentHeld` stops reading this agent, so the two never disagree. @param {any} t
   */
  const rowsAfter = (t) => {
    const away = read.find((x) => x.n > t.n && counts(x) && upstreamOf(x) != null && !mine(x));
    return away ? compactions.filter((c) => Number(c.created_at) < startOf(away)) : compactions;
  };
  /** Whether a try of the person's or Filament's began after `at`: never the agent's own turn, which no send began. @param {number} at */
  const triedSince = (at) => tries.some((t) => mine(t) && !t.meta?.own && startOf(t) > at);
  const last = read.findLastIndex((t) => mine(t) && counts(t));
  const full = tries.findLast((t) => mine(t) && t.meta?.facts?.full === true && (last < 0 || t.n >= read[last].n));
  if (full && !sessionsSince(full, rowsAfter(full)).length) return { why: "full", turn: Number(full.n), tried: triedSince(startOf(full)) };
  if (last < 0) return null;
  const held = heldOf({ turns: read.slice(0, last + 1), compactions: rowsAfter(read[last]), upstream, window });
  const line = held?.own && !held.at.unsaid ? agentLine(held.at, compaction) : null;
  return held && line?.over ? { why: "own", held: held.at.held, usable: line.usable, tried: triedSince(Number(held.own.created_at) || 0), ...(held.at.estimated ? { estimated: true } : {}) } : null;
}

/** The agent a turn ran on, as its record says, or its run log for one a restart cut off; null where neither does. @param {any} t */
const upstreamOf = (t) => t.meta?.facts?.upstream ?? t.meta?.cut?.held?.upstream ?? null;

/**
 * Whether a turn is the newest word on what its agent's session holds: one that finished, or one a restart cut off or
 * that failed whose count was kept. One that failed with none said nothing of it, its work Filament's words alone or not.
 * @param {any} t
 */
const counts = (t) => (!t.meta?.cutOff && !t.meta?.failed) || saidBy(t).held > 0;

/**
 * When a turn last started: its first start, or that of a try that went on in its row since (`meta.lastStart`: a failed
 * try's Retry, a restart's resume), as the archive's `lastStartedAt` reads it — what was made between the tries is
 * behind it. @param {any} t
 */
const startOf = (t) => Math.max(Number(t.startedAt) || 0, Number(t.meta?.lastStart) || 0);

/**
 * The compactions since a turn last started that a session answers to — an agent's, or the loop's next request —: not
 * one written for Filament's copy alone. Its requests held none of them. @param {any} t @param {readonly any[]} compactions
 */
export const sessionsSince = (t, compactions) => compactions.filter((c) => Number(c.created_at) > startOf(t) && !ofCopyAlone(c));

/**
 * The agent whose one session ran turn `k` and every turn since, as the turns' records say — else why the records do
 * not show it (the lead's X12 A9: what a mark of the agent's own compaction written before its cut was kept is adopted
 * on). `k` names its agent and was not refused; each turn after it the model reads ran on that agent — another agent's
 * own turn reporting back aside —, none was refused (its session went with it), found the session full (the next try
 * let it go) or began a session new to the agent (the share measured at such a start, `facts.context.own`); and nothing
 * was compacted since `k` first began: one of Filament's starts a fresh session (AC5-1), and a row of the copy's alone
 * since is a newer word on where the copy starts than `k`'s mark. Since its first start, not its last (the lead's H4):
 * which of `k`'s tries wrote the mark is not kept. A turn from `k` on that runs now — not ended, and not one a restart
 * cut off (shapes.js `cutOffBefore`) — has said nothing of its session yet: the answer waits for its end (`wait`, its
 * id; the lead's M6), and nothing is decided meanwhile.
 * @param {{ turns: readonly any[], compactions: readonly any[], k: any, bootAt: number }} o  `turns`: the chat's every
 *   turn, as the archive keeps them — a try that failed doing nothing too, which the turns the model reads leave out;
 *   `bootAt`: when this Filament started
 * @returns {{ upstream: string } | { why: string } | { wait: number }}
 */
export function sessionSince({ turns, compactions, k, bootAt }) {
  const running = turns.find((t) => t.n >= k.n && t.endedAt == null && !cutOffBefore(t, bootAt));
  if (running) return { wait: Number(running.turnId) };
  const upstream = upstreamOf(k);
  if (upstream == null) return { why: `turn ${k.n} names no agent it ran on` };
  if (refusedTurn(k)) return { why: `turn ${k.n} was refused` };
  const since = compactions.filter((c) => Number(c.created_at) > Number(k.startedAt));
  if (since.some((c) => !ofCopyAlone(c))) return { why: `Filament compacted the chat since turn ${k.n} began` };
  if (since.length) return { why: `Filament's copy of the chat moved since turn ${k.n} began` };
  for (const t of turns) {
    if (!(t.n > k.n) || t.meta?.command || t.meta?.rewound || (t.meta?.own && upstreamOf(t) !== upstream)) continue;
    if (upstreamOf(t) !== upstream) return { why: `turn ${t.n} did not run on the agent that compacted in turn ${k.n}` };
    if (refusedTurn(t)) return { why: `turn ${t.n} was refused` };
    if (t.meta?.facts?.full === true) return { why: `turn ${t.n} found the agent's session full` };
    if (Number(t.meta?.facts?.context?.own) > 0) return { why: `turn ${t.n} began a session new to the agent` };
  }
  return { upstream: String(upstream) };
}

/**
 * Whether the agent's next session starts from a compaction of Filament's: the chat's newest turn ran on this agent,
 * and Filament compacted its copy since (a method of its own, or the agent writing Filament's summary) — so the turn to
 * come starts a fresh agent session from that compaction (HarnessV3-ACP AC5-1), and Filament's composition is what the
 * agent will hold.
 * @param {{ turns: readonly any[], compactions: readonly any[], upstream: string }} o
 */
export function startsFromOurs({ turns, compactions, upstream }) {
  const last = turns.at(-1);
  return !!last && saidBy(last).upstream === upstream && sessionsSince(last, compactions).some((c) => c.method !== "own");
}

/**
 * Whether the agent had a session of the chat: a finished turn ran in one (the facts' `agentSession`) since another
 * engine last answered. A turn stopped before its session was up, or refused at its login, left none.
 * @param {readonly any[]} turns  the chat's finished turns @param {string} upstream
 */
export function hadSession(turns, upstream) {
  for (let i = turns.length - 1; i >= 0; i--) {
    const f = turns[i].meta?.facts;
    if (f?.upstream !== upstream) return false;
    if (f.agentSession === true) return true;
  }
  return false;
}

/**
 * The agent's own share of its context — its prompt and tools, which its every session holds and no compaction of
 * Filament's copy makes smaller — as the chat's newest turn on that agent that began a session new to it measured it
 * (HarnessV4_Tasks C33: the turn's facts' `context.own`); null where none has.
 * @param {readonly any[]} turns @param {string} upstream
 * @returns {number | null}
 */
export function ownShare(turns, upstream, model = "") {
  for (let i = turns.length - 1; i >= 0; i--) {
    const f = turns[i].meta?.facts;
    if (f?.upstream === upstream && (!model || !f.model || f.model === model) && Number(f.context?.own) > 0) return Number(f.context.own);
  }
  return null;
}

/**
 * The agent's own share as Filament knows it best: the fit over its fresh sessions in the chat's folder, across chats
 * (token-calib.js `agentOwn`; the owner's look of 10-24), else the chat's newest measure (`ownShare`).
 * @param {readonly any[]} turns @param {string} upstream @param {string | null | undefined} cwd
 * @returns {number | null}
 */
export const ownShareOf = (turns, upstream, cwd, model = "") => agentOwn(upstream, cwd, model)?.own ?? ownShare(turns, upstream, model);

/** When a turn was last heard from: its end, or when it failed or was cut off; 0 where nothing says. @param {any} t */
export const endedAtOf = (t) => saidBy(t).endedAt;

/**
 * How many of a composed request's turns of the person's the chat's session on an agent has seen, as its bridge
 * counts them (`isUserTurn`; the `SEEN_HEADER` of adapters/agents/compactions.js): those of the turns up to the newest
 * one that agent answered, as the request holds them — its head, its window (`places`, the turn
 * each message ahead of the new one is from). None where the agent answered no turn the request still holds apart.
 * @param {{ messages: readonly any[], places: readonly number[], turns: readonly any[], upstream: string }} o
 * @returns {number}
 */
export function seenBy({ messages, places, turns, upstream }) {
  const last = turns.findLast((t) => saidBy(t).upstream === upstream);
  const through = last ? Number(last.n) || 0 : 0;
  const mine = messages.filter((_, i) => i < places.length && places[i] <= through);
  return flattenMessages("anthropic", { messages: mine }).filter(isUserTurn).length;
}

/**
 * The weight a refused seed is compacted under (HarnessV3-FailurePoints D9; HarnessV4_Tasks B5), in Filament's count of
 * the composition. `sent`: what the agent refused, by that count. Where its refusal said the most its context takes
 * (`max`) and what it counted (`counted`), the room is its limit less what it counts beyond Filament's — its own
 * prompt and tools; where it said its limit alone, that. Never more than what it refused; and what it refused where
 * it said nothing, or where what it said leaves no room at all.
 * @param {{ sent: number, max: number | null, counted: number | null }} o
 * @returns {number}
 */
export function seedRoom({ sent, max, counted }) {
  if (!(Number(max) > 0)) return sent;
  const room = Number(max) - Math.max(0, (Number(counted) || 0) - sent);
  return room > 0 ? Math.min(sent, room) : sent;
}

/**
 * The window the session's agent last named for itself, or null where it has named none: its newest turn that says
 * one, finished or cut off. What its line is a share of when nothing weighs the session this turn (`agentHeld` null:
 * a fresh session after Filament's compaction), so the line an agent is handed does not move with that.
 * @param {readonly any[]} turns @param {string} upstream
 * @returns {number | null}
 */
export function namedWindow(turns, upstream, model = "") {
  for (let i = turns.length - 1; i >= 0; i--) {
    const said = saidBy(turns[i]);
    if (said.upstream === upstream && said.named > 0 && (!model || !turns[i].meta?.facts?.model || turns[i].meta.facts.model === model)) return said.named;
  }
  return null;
}

/**
 * The agent's line — `context.compaction.thresholdPercent` of its window — and whether its context is past it; null
 * when nobody knows the window.
 * @param {AgentHeld} at @param {any} compaction  the document's `context.compaction` section
 */
export function agentLine(at, compaction) {
  if (!at.window) return null;
  const usable = usableWindow(at.window, compaction);
  return { usable, over: at.held >= usable };
}

/** The agent's context against its line, in words. @param {AgentHeld} at @param {number} usable */
export const heldWords = (at, usable) =>
  `the agent's context holds ${at.estimated ? "≈" : ""}${at.held.toLocaleString()} of its ${Number(at.window).toLocaleString()}-token window, past the ${usable.toLocaleString()}-token compaction line`;

/**
 * The way an agent's session makes room now, with why: the session's choice (`context.compaction.agent`) where the
 * agent has it; else the suggestion (HarnessV4_Tasks U3-6, decision 15) — the agent's own compaction where it has one
 * now; else Self while the agent's cache is warm (its last turn ended within the longest life a cache has,
 * cache-clock.js's `AGENT_CACHE_MS`: the clock the cold question asks by) and the agent can write the summary; else
 * Ours, which every agent has.
 * @param {"suggested" | "own" | "self" | "ours"} chosen
 * @param {{ warm: boolean, self: boolean, own: boolean }} can
 * @returns {{ way: "own" | "self" | "ours", why: string }}
 */
export function agentWay(chosen, { warm, self, own }) {
  if (chosen === "own" && own) return { way: "own", why: "the agent's own compaction (context.compaction.agent: own)" };
  if (chosen === "self" && self) return { way: "self", why: "the agent writes the summary (context.compaction.agent: self)" };
  if (chosen === "ours") return { way: "ours", why: "Filament's methods on its copy (context.compaction.agent: ours)" };
  const lacks = chosen === "own" ? "this agent has no compaction of its own on demand; " : chosen === "self" ? "this agent cannot write Filament's summary; " : "";
  if (own) return { way: "own", why: `${lacks}suggested: the agent's own compaction` };
  if (warm && self) return { way: "self", why: `${lacks}suggested: the agent's cache is warm, so it writes the summary from it` };
  return { way: "ours", why: `${lacks}suggested: ${warm ? "the agent cannot write the summary" : "the agent's cache has gone cold"}, so Filament makes room on its copy` };
}

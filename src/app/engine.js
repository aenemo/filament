// @ts-check
// The session's engine (HarnessV3 §11, Step 5 D1), as pure answers: what answers a harness turn — the agent loop on the
// model the turn names, a coding agent's own turn, or the model itself — and the synthetic route the parse stage
// builds; the chat commands' gate asks `filamentRuns`.
import { findRoute, findUpstream, offWhere, offWhy, renderUpstreamModel } from "../core/routing.js";
import { isAgentUpstream } from "../core/schema.js";
import { readModelName } from "../core/model-caps.js";
import { ENTRY_UPSTREAMS } from "../core/turn-facts.js";
import { wallWords } from "../core/provider-cause.js";

/**
 * Whether a harness session's turn that names `name` runs on the agent loop — the harness runs on the loop, period:
 * a plain LLM route (one that exists, whose upstream is not a coding agent's). The loop is always on (the owner's of
 * 11-09: it is Filament's own, and no switch turns it off). The parse stage asks it of every session turn; the New Task board asks it before the session exists (HarnessV3-NewTask
 * NT-D8), so the two never disagree about which engine a name gets.
 * @param {any} cfg @param {string} name  the name as sent
 * @param {string} [base]  its base, when the caller already parsed it (the parse stage's listed and flex readings)
 */
export function harnessRunsLoop(cfg, name, base = readModelName(cfg, name).base) {
  const plain = findRoute(cfg, base) || findRoute(cfg, name);
  const up = plain ? findUpstream(cfg, plain.upstream) : null;
  return !!up && !isAgentUpstream(up);
}

/** The synthetic route the agent loop resolves to: the model its ticks call. @param {{ model: string }} agent */
export const agentRoute = (agent) => ({
  match: `agent:${agent.model}`,
  upstream: ENTRY_UPSTREAMS.agent,
  upstreamModel: agent.model,
  fallbacks: [],
  captures: [],
});

/**
 * The coding agent a model name reaches, or null: the upstream its route lands on — the primary or any fallback — when
 * that upstream is an agent's (ACP), which runs its own turns with hands of its own.
 * @param {any} cfg @param {string} name
 * @returns {string | null}
 */
export function codingAgentOf(cfg, name) {
  const route = findRoute(cfg, readModelName(cfg, name).base) || findRoute(cfg, name);
  if (!route) return null;
  const ids = [route.upstream, ...(Array.isArray(route.fallbacks) ? route.fallbacks.map((/** @type {any} */ f) => (typeof f === "string" ? f : f?.upstream)) : [])];
  return ids.find((id) => isAgentUpstream(findUpstream(cfg, id))) || null;
}

/**
 * The coding agent a session on `name` runs on, or null: the upstream its route lands on first, when that is an
 * agent's — its turns go to the agent, which holds its own context and compacts it (HarnessV3-ACP AC5-3). A fallback
 * that is an agent's makes no agent's session: the primary reads Filament's composition.
 * @param {any} cfg @param {string} name
 * @returns {string | null}
 */
export function agentSessionOf(cfg, name) {
  const up = upstreamOfModel(cfg, name);
  return up && isAgentUpstream(findUpstream(cfg, up)) ? up : null;
}

/**
 * The upstream a turn on `name` goes to: the one its route lands on first, a provider's or a coding agent's, or null
 * where no route takes it. A thread that names its model alone runs at its lead's first (app/threads.js).
 * @param {any} cfg @param {string} name
 * @returns {string | null}
 */
export function upstreamOfModel(cfg, name) {
  const route = findRoute(cfg, readModelName(cfg, name).base) || findRoute(cfg, name);
  return route ? String(route.upstream) : null;
}

/**
 * The name a coding agent's turn on `name` sends its agent, as acp-turn.js renders it, with what rides on it: the
 * agent's own session it goes on with (`#3716601d`) and the mode it sets (`@bypassPermissions`, read off the end). Its
 * route found as the parse stage finds it (the name's effort, speed and flex read off: `base`), the route's own template
 * unless a backup's is given, over the name whole where the same route takes it whole — a model's own id may end in
 * what reads as a level (Cursor's -high). Whatever weighs or holds a mode reads the one the agent will be set to, never
 * the one the name shows (the second read of 11-12: a chat on a plain name whose route renders `…@bypassPermissions` had
 * a watcher's turn held to reading, and its agent ran in that mode). Null where no route takes the name.
 * @param {any} cfg @param {string} name  the name the turn sends (`body.model`)
 * @param {{ base?: string, route?: any, template?: string | null }} [o]  the pipeline's own, where the caller holds them
 * @returns {{ upstream: string, model: string, resume: string | null, mode: string | null } | null}
 */
export function agentTurnModel(
  cfg,
  name,
  { base = readModelName(cfg, name).base, route = findRoute(cfg, base) || findRoute(cfg, name), template = route?.upstreamModel } = {},
) {
  if (!route) return null;
  const whole = findRoute(cfg, name);
  const same = !!whole && whole.upstream === route.upstream && whole.match === route.match;
  let model = renderUpstreamModel(template, same ? name : base, same ? whole.captures : route.captures || []);
  const resume = /#([A-Za-z0-9_-]{4,})/.exec(model);
  if (resume) model = model.slice(0, resume.index) + model.slice(resume.index + resume[0].length);
  const mode = /@([A-Za-z][\w-]*)$/.exec(model);
  if (mode) model = model.slice(0, mode.index);
  return { upstream: String(route.upstream), model, resume: resume?.[1] ?? null, mode: mode?.[1] ?? null };
}

/**
 * The mode a turn on `name` sets its coding agent to (`agentTurnModel`), or null: its route lands first on no coding
 * agent, or renders no mode. A provider's own id may hold an `@` (Vertex's `claude-sonnet@20250514`): no agent reads a
 * mode there. @param {any} cfg @param {string} name
 */
export function agentModeOf(cfg, name) {
  const sent = agentTurnModel(cfg, name);
  return sent?.mode && isAgentUpstream(findUpstream(cfg, sent.upstream)) ? sent.mode : null;
}

/**
 * Why no call for `name` would be answered, in words — or null: every upstream its route tries (its own, then its
 * fallbacks while `resilience.failover` is on) is switched off or gone, so a call ends at once with nothing sent.
 * Null too for a name with no route: that is the route's own refusal to word.
 * @param {any} cfg @param {string} name
 * @returns {string | null}
 */
export function upstreamsOffProblem(cfg, name) {
  const route = findRoute(cfg, readModelName(cfg, name).base) || findRoute(cfg, name);
  if (!route) return null;
  const backups = cfg.rules?.resilience?.failover === true && Array.isArray(route.fallbacks) ? route.fallbacks : [];
  const ids = [...new Set([route.upstream, ...backups.map((/** @type {any} */ f) => (typeof f === "string" ? f : f?.upstream))].filter(Boolean).map(String))];
  if (ids.some((id) => findUpstream(cfg, id))) return null;
  // One off by a switch of Settings › Experimental (Cursor's SDK's) is said in its words: its Upstreams card shows it on.
  const why = ids.map((id) => offWhy(cfg, id)).find(Boolean);
  if (ids.length === 1 && why) return `${why}.`;
  const known = (/** @type {string} */ id) => (cfg.upstreams || []).find((/** @type {any} */ u) => u.id === id);
  // Among several too (failover on): where its switch is, never "switched off" with the Upstreams page to switch it on.
  const where = (/** @type {string} */ id) => offWhere(cfg, id);
  const said = ids.map((id) => (where(id) ? `"${known(id).name || id}" is off in ${where(id)}` : known(id) ? `"${known(id).name || id}" is switched off` : `"${id}" is gone`));
  const fix = ids.some((id) => known(id) && !where(id))
    ? `Switch ${ids.length === 1 ? "it" : "one"} on on the Upstreams page${why ? ", or turn that switch on" : ""}.`
    : why
      ? "Turn that switch on."
      : "Pick another on the Routes page.";
  return ids.length === 1 ? `its upstream ${said[0]}. ${fix}` : `none of its upstreams can answer: ${said.join(", ")}. ${fix}`;
}

/**
 * Why `name` cannot run an agent now because its provider said it cannot serve this account (HarnessV3-TaskGraph-v2
 * TG2-D54), in words — or null: every upstream its route tries that is switched on is held as such (`wallOf`, the
 * health board's), and the words are the first one's hold. A route with one that serves still runs: the failover
 * order puts the held ones last.
 * @param {any} cfg @param {string} name
 * @param {(id: string, model: string) => import("../core/provider-cause.js").Wall | null} wallOf
 * @param {number} [now]
 * @returns {string | null}
 */
export function walledProblem(cfg, name, wallOf, now = Date.now()) {
  return walledUntil(cfg, name, wallOf, now)?.why ?? null;
}

/**
 * Until when `name` cannot run because every upstream its route tries that is switched on is held as a wall
 * (`walledProblem`'s), with the first one's words — or null, where one serves. `until`: the first moment one of them
 * lifts by itself, an out's reset or the end of its hold; null where each refuses the account, which holds until it is
 * fixed. `wallOf` is told the model each upstream is sent (a backup's own template, else the route's), which a hold of
 * some of its models apart (an agent's plan that meters them apart, health.js `wallOf`) may bound.
 * @param {any} cfg @param {string} name
 * @param {(id: string, model: string) => import("../core/provider-cause.js").Wall | null} wallOf
 * @param {number} [now]
 * @returns {{ until: number | null, why: string } | null}
 */
export function walledUntil(cfg, name, wallOf, now = Date.now()) {
  const base = readModelName(cfg, name).base;
  const route = findRoute(cfg, base) || findRoute(cfg, name);
  if (!route) return null;
  const backups = cfg.rules?.resilience?.failover === true && Array.isArray(route.fallbacks) ? route.fallbacks : [];
  /** Each place the route tries, with the template its model is sent there by (core/model-choice.js's reading). */
  const places = [route, ...backups.map((/** @type {any} */ f) => (typeof f === "string" ? { upstream: f } : f))].filter((c) => c?.upstream);
  const ids = [...new Set(places.map((c) => String(c.upstream)))].filter((id) => findUpstream(cfg, id));
  const sentTo = (/** @type {string} */ id) => renderUpstreamModel(places.find((c) => String(c.upstream) === id)?.upstreamModel ?? route.upstreamModel, base, route.captures || []);
  const walls = ids.map((id) => wallOf(id, sentTo(id)));
  const first = walls[0];
  if (!ids.length || !first || !walls.every(Boolean)) return null;
  const lifts = walls.map((w) => w?.until).filter((u) => typeof u === "number");
  return { until: lifts.length ? Math.min(...lifts) : null, why: wallWords(first, ids[0], now) };
}

/**
 * The engine a turn is stamped with (HarnessV3-AtHome AH-O7), by the agent the request resolved to: the agent loop, or
 * null where no loop runs the turn — a model answers it, or a coding agent runs its own. A turn an older Filament
 * stamped with a team's lead keeps that stamp, which the transcript reads (ui/harness/conversation/past-teams.js).
 * @param {{ model?: string } | null | undefined} agent
 * @returns {{ kind: "loop" } | null}
 */
export const turnEngine = (agent) => (agent ? { kind: "loop" } : null);

/**
 * Whether Filament itself runs this request's turn — it composes the session (the harness), or the name is the agent
 * loop's (a call of Filament's own) — so its chat commands are Filament's (stages/chat-command.js). An outside client's
 * turn goes to the model it names.
 * @param {{ composed?: boolean, settings?: any } | null | undefined} sit
 * @param {{ model?: string, agent?: any }} named  the name the request carries, and what parse made of it
 */
export function filamentRuns(sit, { agent = null }) {
  return !!(sit?.composed || agent);
}

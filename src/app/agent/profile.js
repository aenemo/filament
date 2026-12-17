// @ts-check
// What a turn of Filament's loop sends its model, and what it measures that by, built in one place from the model it
// runs on (the owner's of 12-05: "i should be able to switch models and efforts in a running turn"). The turn's start
// builds it (turn.js), its rounds read it at each start (loop.js `profile`), and what forks the turn's conversation pairs
// the one its newest request was sent with: a switch of the model or its level is a new profile from the next round on.
// The name each round sends carries Filament's level, speed and tier (model-caps.js `turnModelName`), which each
// round's own parse reads.

import { findRoute, findUpstream, renderUpstreamModel, thinkingOnWire } from "../../core/routing.js";
import { bareModel, mergeRules, parseModelSuffix } from "../../core/shaping.js";
import { cacheLifetime, ttlMsOf } from "../sessions/cache-clock.js";
import { levelOfName, readModelName } from "../../core/model-caps.js";
import { upstreamModelOf } from "../plan.js";
import { estimateTokens } from "../../core/tokens.js";
import { mediaWeights } from "../pipeline/dispatch/pdfs.js";
import { calibFactor } from "../../services/token-calib.js";
import { systemText } from "./system.js";

/**
 * What one round of the loop is sent with: the model's name, Filament's level, speed and tier on it; the system
 * prompt; the tools; the most a reply may write; the thinking asked for; the level its requests ask, its name's or its
 * rules' default, null for the model's own (`effort`, core/model-caps.js `levelOfName`: where it is given, the loop
 * marks where the conversation's level changes, core/effort-marks.js); the model those marks are asked on (`levelOn`,
 * `levelOnOf`), null where no route takes the name.
 * @typedef {object} RoundProfile
 * @property {string} model
 * @property {string | { type: "text", text: string }[]} [system]
 * @property {readonly any[]} tools
 * @property {readonly any[]} [memoryTools]
 * @property {number} maxTokens
 * @property {{ type: string, budget_tokens: number } | null} thinking
 * @property {string | null} [effort]
 * @property {string | null} [levelOn]
 */

/**
 * The model a request named `name` reaches, as the pipeline names it where it shapes the request: read and routed as
 * the parse stage reads it, the model sent as app/plan.js `upstreamModelOf` renders it on the route's own upstream,
 * bare as core/shaping.js reads it. What a mark of the conversation's level is asked on (core/effort-marks.js
 * `holdsOn`), as the shaping of each request to that model sends that model's marks alone. Null where no route takes
 * the name.
 * @param {any} cfg @param {string} name
 * @returns {string | null}
 */
export function levelOnOf(cfg, name) {
  const requested = readModelName(cfg, name);
  const route = findRoute(cfg, requested.base) || findRoute(cfg, String(name || ""));
  if (!route) return null;
  const rules = mergeRules(cfg.rules, findUpstream(cfg, route.upstream)?.rules, route.rules);
  return bareModel(upstreamModelOf(cfg, { upstream: route.upstream }, route, requested, rules) || requested.base) || null;
}

/**
 * A turn's profile: what its rounds are sent with, and what the turn weighs its conversation by on that model's wire.
 * `window`: the context window it works in, 0 where none is known, and where its number came from (`windowSource`);
 * `fixed`: the system prompt and the tools' schemas, in tokens; `factor`: the upstream's learned estimate factor, keyed
 * by the model's name as the route renders it; `wireThinking`: which of the conversation's thinking blocks go on its
 * wire; `media`: what its pictures, PDFs and files weigh there; `cacheTtlMs`: how long its provider keeps a prefix after
 * a hit, as the cache markers ask (the chat's choice, else the route's rules).
 * @typedef {RoundProfile & { window: number, windowSource: any, fixed: number, factor: number | null, wireThinking: "all" | "signed" | "none",
 *   media: ((messages: any[]) => (block: any) => string | null) | null, cacheTtlMs: number }} TurnProfile
 */

/**
 * The profile of a turn on `model`, from what the turn's start made of it: its system prompt and tools, the reply's
 * room and thinking the request asked for, the window (`sessionWindowFor`'s answer) and the chat's cache lifetime.
 * @param {any} cfg
 * @param {{ model: string, system?: string | { type: "text", text: string }[], tools: readonly any[], memoryTools?: readonly any[], maxTokens: number, thinking: { type: string, budget_tokens: number } | null,
 *   window: { tokens: number | null, source: any }, chatTtl: string | null }} o
 * @returns {Readonly<TurnProfile>}
 */
export function profileFor(cfg, { model, system, tools, memoryTools = [], maxTokens, thinking, window, chatTtl }) {
  // The route found by the name as sent, Filament's words on it: the observation sites saw that name's rendered wire.
  const r = findRoute(cfg, model);
  const up = r && findUpstream(cfg, r.upstream);
  const wire = up && r ? renderUpstreamModel(r.upstreamModel, model, r.captures || []) || model : "";
  return Object.freeze({
    model,
    system,
    tools,
    memoryTools,
    maxTokens,
    thinking,
    effort: levelOfName(cfg, model),
    levelOn: levelOnOf(cfg, model),
    window: window.tokens || 0,
    windowSource: window.source,
    fixed: estimateTokens(systemText(system)) + estimateTokens(JSON.stringify([...tools, ...memoryTools])),
    factor: up ? calibFactor(up.id, parseModelSuffix(wire, cfg.rules).base) : null,
    wireThinking: thinkingOnWire(cfg, model),
    media: mediaWeights(cfg, model),
    cacheTtlMs: ttlMsOf(chatTtl || cacheLifetime(cfg, model).ttl),
  });
}

/**
 * What a fork of a turn's conversation is sent with, its messages aside: the model, system prompt, tools and thinking
 * of the request whose cache it reads, so the provider reads the prefix from there. Its keys in the order the rounds
 * send them.
 * @param {RoundProfile} p
 */
export function forkBaseOf(p) {
  const tools = declarations(p);
  return { model: p.model, max_tokens: p.maxTokens, ...(p.thinking ? { thinking: p.thinking } : {}), system: p.system, ...(tools.length ? { tools } : {}) };
}

const declarations = p => p.memoryTools?.length ? [...p.tools, ...p.memoryTools] : p.tools;

/** Restore a fork's declarations after memory prepared the call with today's settings. */
export function applyPrefix(prepared, source) {
  prepared.system = source.system;
  const tools = declarations(source);
  if (tools?.length) prepared.tools = tools;
  else delete prepared.tools;
}

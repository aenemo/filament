// @ts-check
// What a chat's turn runs on, read off its settings as the turn's start reads them (sessions/service.js), for the
// switch a change of its model or effort makes while the turn runs (the owner's of 12-05: "i should be able to switch
// models and efforts in a running turn"; core/switch-kind.js weighs the two sides). The model as the parse stage reads
// it, its upstream and coding agent as the routes land it, and its level, speed, tier and window as the turn sends
// them, so a change back to what the turn runs on is no switch at all.

import { namesAgentUpstream } from "../../core/schema.js";
import { agentKey } from "../../core/catalogues.js";
import { capsAt, readModelName, takesCodexSpeed, turnModelName } from "../../core/model-caps.js";
import { findRoute, findUpstream, upstreamSupports } from "../../core/routing.js";
import { bareModel, mergeRules, takesEffortInPlace, thinkingAsSent, thinkingOff } from "../../core/shaping.js";
import { upstreamOfModel, upstreamsOffProblem } from "../engine.js";
import { upstreamModelOf } from "../plan.js";
import { parseAgentModel } from "../agent/turn.js";

/**
 * The knobs whose change, while a turn runs, is a switch the turn may follow: the model, its level, speed, tier and
 * window. Any other change of the chat's settings reaches its next turn.
 */
export const SWITCH_KNOBS = Object.freeze(["model.name", "model.effort", "model.fast", "model.flex", "model.window", "model.codexSpeed"]);

/** The CLI and /status report requests separately from thread defaults. @param {any} speed */
export function codexSpeedWords(speed) {
  const { choice, offer, last } = speed;
  const name = (/** @type {string} */ id) => id === "standard" ? "Standard" : id === "fast" ? "Fast" : "Inherit";
  const availability = !offer.supported ? "Overrides unverified. Refresh models or update Codex."
    : offer.fast ? "Fast offered. It may use more plan allowance or credits." : "Fast not offered for this model and account.";
  const setting = speed.worker ? `Codex worker speed default · ${name(choice)}. Each message can override it.`
    : `Codex speed from next turn · ${name(choice)} until changed.`;
  const fallback = last?.inherited ? `Inherited ${name(last.inherited)} unavailable · ` : "";
  const previous = !last ? "No speed report for the last turn."
    : `Last turn · ${fallback}${last.choice === "inherit" ? "Codex default" : name(last.choice)} requested. Thread default ${last.thread ? name(last.thread) : "unknown"}. Actual speed unconfirmed.`;
  return `${setting} ${availability} ${previous}`;
}

/**
 * The chat's model as its turn names it: its own, else the chain's (a chat opened from another client's chain has no
 * document of its own yet).
 * @param {any} eff  the chat's effective document @param {string | null | undefined} [fallback]  the chain's model
 */
export const modelNameOf = (eff, fallback = null) => String(eff?.model?.name || fallback || "").trim();

/**
 * The switch knobs as the chat's settings say them, each by its path (`SWITCH_KNOBS`).
 * @param {any} eff @param {string | null | undefined} [fallback]
 * @returns {Record<string, any>}
 */
export function switchKnobValues(eff, fallback = null) {
  const m = eff?.model || {};
  return { "model.name": modelNameOf(eff, fallback), "model.effort": m.effort ?? null, "model.fast": m.fast === true, "model.flex": m.flex === true, "model.window": Number(m.window) || null, "model.codexSpeed": m.codexSpeed || "inherit" };
}

/**
 * The switch knobs as the chat's settings say them now, for telling a change of them from any other write.
 * @param {any} eff @param {string | null | undefined} [fallback]
 * @returns {string}
 */
export function switchKnobsOf(eff, fallback = null) {
  const v = switchKnobValues(eff, fallback);
  return JSON.stringify(SWITCH_KNOBS.map((path) => v[path]));
}

/**
 * A reading of the switch knobs (`switchKnobsOf`), each by its path again: what the switches made while a turn ran left
 * the chat on, kept on the turn's row (`switchedTo`).
 * @param {string} knobs @returns {Record<string, any>}
 */
export function switchKnobsRead(knobs) {
  const v = JSON.parse(knobs);
  return Object.fromEntries(SWITCH_KNOBS.map((path, i) => [path, v[i] ?? null]));
}

/**
 * The switch knobs a change moves, each by its path with the value it moves it to: those `to` (the chat's settings) says
 * otherwise than `from` (what the turn runs on), both read as `switchKnobsOf` writes them. What a command that set one of
 * them answers is a change of that one alone (cli/set.js).
 * @param {string} from @param {string} to @returns {Record<string, any>}
 */
export function knobsMoved(from, to) {
  const was = switchKnobsRead(from);
  const now = switchKnobsRead(to);
  return Object.fromEntries(SWITCH_KNOBS.filter((path) => JSON.stringify(was[path]) !== JSON.stringify(now[path])).map((path) => [path, now[path]]));
}

/**
 * The switch knobs a change moves that move what the turn would run on (a second read of the review of 12-06's fix): of
 * those `knobsMoved` names, each whose move taken back alone leaves the chat on another side, or another name, than
 * `read` (what the chat's settings as they stand run on). A knob moved to no effect (the flex tier on a model that has
 * none, a name the routes land as the same model) is no part of the change, so a command that set another knob is not
 * refused for it; one that moves the side only together with another moved knob is part of it, as that one is.
 * @param {any} cfg @param {any} eff  the chat's effective document @param {string | null | undefined} fallback  the chain's model
 * @param {string} from  the knobs the turn runs on (`switchKnobsOf`) @param {{ runsOn: any, name: string }} read  `runsOnOf` of `eff`
 * @returns {Record<string, any>}
 */
export function knobsThatMove(cfg, eff, fallback, from, read) {
  const was = switchKnobsRead(from);
  /** @param {{ runsOn: any, name: string } | null} r */
  const side = (r) => JSON.stringify([r?.runsOn ?? null, r?.name ?? null]);
  const now = side(read);
  return Object.fromEntries(
    Object.entries(knobsMoved(from, switchKnobsOf(eff, fallback))).filter(([path]) => {
      const back = { ...eff, model: { ...eff?.model, [path.slice("model.".length)]: was[path] } };
      return side(runsOnOf(cfg, back, fallback)) !== now;
    }),
  );
}

/**
 * Whether a change written to the chat's settings leaves a switch knob as the switches made while the turn before ran
 * left it (`left`, that turn's `switchedTo`): a change that turn took inside itself, or the move it ended for, which the
 * turn's own marker or the moved turn's row says, never a change between that turn and the next. A knob set back to
 * what it inherits is weighed by nothing here: what it inherits is not in the change.
 * @param {{ path: string, to?: any }} c @param {Record<string, any> | null | undefined} left
 */
export function leftAsSwitched(c, left) {
  if (!left || !SWITCH_KNOBS.includes(c.path) || !("to" in c)) return false;
  return switchKnobValues({ model: { [c.path.slice("model.".length)]: c.to } })[c.path] === left[c.path];
}

/**
 * What a turn on the chat's settings runs on, and the name it sends (`name`, as the turn's start renders it:
 * model-caps.js `turnModelName`). Null where the chat names no model. `problem`: why no turn could run on it now (no
 * route takes it, or every upstream its route lands on is off), in words; null where one can.
 * @param {any} cfg @param {any} eff  the chat's effective document @param {string | null | undefined} [fallback]  the chain's model
 * @returns {{ runsOn: import("../../core/switch-kind.js").RunsOn, name: string, problem: string | null } | null}
 */
export function runsOnOf(cfg, eff, fallback = null) {
  const named = modelNameOf(eff, fallback);
  if (!named) return null;
  const inner = parseAgentModel(named)?.model || named;
  const name = turnModelName(cfg, eff, named);
  const routed = parseAgentModel(name)?.model || name;
  const upstream = upstreamOfModel(cfg, routed);
  // A coding agent's login switched off is that agent's still: its `problem` says it is off.
  const up = upstream ? (cfg?.upstreams || []).find((/** @type {any} */ u) => u?.id === upstream) || null : null;
  const agent = namesAgentUpstream(cfg, upstream);
  // The level, speed and tier as the turn's name carries them; the model itself as the chat names it, so a config whose
  // effort suffix stays on the routed name (rules.effort.stripSuffix off) never reads a level's change as another model.
  const sent = readModelName(cfg, routed);
  const problem = !upstream ? `no route takes the model "${routed}"` : upstreamsOffProblem(cfg, routed);
  return {
    runsOn: {
      upstream,
      agent,
      agentKey: agent ? agentKey(up) : null,
      base: readModelName(cfg, inner).base,
      effort: sent.suffixEffort ?? null,
      fast: sent.suffixFast === true,
      flex: sent.suffixFlex === true,
      ...(takesCodexSpeed(up) && ["standard", "fast"].includes(eff?.model?.codexSpeed) ? { codexSpeed: eff.model.codexSpeed } : {}),
      window: Number(eff?.model?.window) || null,
    },
    name,
    problem: problem || null,
  };
}

/**
 * Whether a change of level alone keeps the cache of a turn of Filament's loop on `name` (core/switch-kind.js
 * `effortKeepsCache`), planned as the pipeline plans the turn's requests: the name read and routed as the parse and
 * route stages read it, the request going out in the loop's Anthropic format (the route's own, else the upstream's
 * where it speaks it, app/plan.js), and the model it is sent taking a level inside the conversation at that provider
 * with the rules in force there (core/shaping.js `takesEffortInPlace`, core/effort-marks.js). A coding agent's turn sets
 * its own level, and is never said to.
 * @param {any} cfg @param {string} name  the name the turn sends, at its level
 */
export function levelKeepsCache(cfg, name) {
  const inner = parseAgentModel(name)?.model || name;
  const requested = readModelName(cfg, inner);
  const route = findRoute(cfg, requested.base) || findRoute(cfg, inner);
  const up = route ? findUpstream(cfg, route.upstream) : null;
  if (!route || !up || namesAgentUpstream(cfg, up.id)) return false;
  const format = route.format && route.format !== "auto" ? route.format : upstreamSupports(up, "anthropic") ? "anthropic" : "openai";
  if (format !== "anthropic" || !upstreamSupports(up, "anthropic")) return false;
  const rules = mergeRules(cfg.rules, up.rules, route.rules);
  const sent = upstreamModelOf(cfg, { upstream: up.id }, route, requested, rules);
  const caps = capsAt(cfg, up, sent, rules);
  // The loop never asks thinking off by name; the rules may, and the model may not take it (core/shaping.js).
  const thinking = thinkingAsSent(undefined, { rules, model: bareModel(sent), caps });
  return takesEffortInPlace(sent, rules, { thinkingDisabled: thinkingOff(thinking), caps });
}

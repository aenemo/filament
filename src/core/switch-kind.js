// @ts-check
// What a change of a chat's model or effort is to the turn that runs (the owner's of 12-05: "i should be able to switch
// models and efforts in a running turn"), as the server weighs it before the turn follows it. The same model asked at
// another level, speed or tier is `effort`. Another model, or the same one through another provider or key, on the
// engine that runs the turn is `model`: Filament's loop takes it at its next step, a coding agent in the same session.
// Anything a run cannot cross is `engine`: the loop for a coding agent or back, another coding agent, another account of
// the same one, or a window its agent opens only in a new session; there the turn ends at its next step and the next
// one starts on the new engine. Pure: the caller reads each side off its name (model-caps.js `readModelName`) and its
// route (app/engine.js).

/**
 * One side of a switch: what a turn runs on.
 * @typedef {object} RunsOn
 * @property {string | null} upstream  the upstream its route lands on first: a provider's key, or a coding agent's login
 * @property {boolean} agent  that upstream is a coding agent's, which runs its own turns in its own session
 * @property {string | null} [agentKey]  which coding agent (catalogues.js `agentKey`): two logins of one share it
 * @property {string} base  the model as the parse stage reads it, no level, speed or tier
 * @property {string | null} effort  the level its name asks for
 * @property {boolean} fast  fast mode
 * @property {boolean} flex  the flex tier
 * @property {"standard" | "fast"} [codexSpeed]  one turn's override, absent when Codex chooses
 * @property {number | null} [window]  the context window the chat chose, where it chose one
 */

/**
 * @typedef {"none" | "effort" | "model" | "engine"} SwitchKind
 * @typedef {"upstream" | "agent" | "model" | "window" | "effort" | "fast" | "flex" | "codexSpeed"} SwitchPart
 */

/** @param {unknown} s */
const said = (s) => String(s ?? "").trim().toLowerCase();

/**
 * What the change is, what of it moved, and what it does to the cache: an effort change keeps it where the model takes
 * a new level mid-conversation (`effortKeepsCache`), else writes it once more; any other is a cold start on the new one.
 * `account`: another login of the same coding agent, whose session the turns go to whole (service.js's account switch).
 * @param {RunsOn} from  what the running turn runs on
 * @param {RunsOn} to  what the chat's settings say now
 * @param {{ effortKeepsCache?: boolean }} [can]
 * @returns {{ kind: SwitchKind, changed: SwitchPart[], account: boolean, cache: "keeps" | "rewrites" | "cold" }}
 */
export function switchKind(from, to, can = {}) {
  /** @type {SwitchPart[]} */
  const changed = [];
  const otherUpstream = said(from.upstream) !== said(to.upstream);
  const sameAgent = from.agent === to.agent && (!from.agent || said(from.agentKey) === said(to.agentKey));
  if (otherUpstream) changed.push("upstream");
  if (!sameAgent) changed.push("agent");
  if (said(from.base) !== said(to.base)) changed.push("model");
  if ((Number(from.window) || 0) !== (Number(to.window) || 0)) changed.push("window");
  if (said(from.effort) !== said(to.effort)) changed.push("effort");
  if (!!from.fast !== !!to.fast) changed.push("fast");
  if (!!from.flex !== !!to.flex) changed.push("flex");
  const account = from.agent && to.agent && sameAgent && otherUpstream && !!said(from.agentKey);
  if (from.codexSpeed !== to.codexSpeed) changed.push("codexSpeed");
  if (!changed.length) return { kind: "none", changed, account: false, cache: "keeps" };
  // A run holds one coding agent's session, on one login and one window: what it cannot cross ends it.
  if (!sameAgent || (to.agent && (otherUpstream || changed.includes("window")))) return { kind: "engine", changed, account, cache: "cold" };
  if (changed.some((p) => p === "upstream" || p === "model" || p === "window")) return { kind: "model", changed, account: false, cache: "cold" };
  if (changed.length === 1 && changed[0] === "codexSpeed") return { kind: "effort", changed, account: false, cache: "keeps" };
  const effortAlone = changed.length === 1 && changed[0] === "effort";
  return { kind: "effort", changed, account: false, cache: effortAlone && can.effortKeepsCache === true ? "keeps" : "rewrites" };
}

/**
 * What moved, in words a model and a record both read: "the model from a to b", "the provider from x to y", "the context
 * window from the model's standard to 1,000,000 tokens", "the effort from high to low", "fast mode on", "the flex tier
 * off". A name that asks for no level runs at the model's own; a chat that chose no window runs in its model's standard.
 * @param {readonly SwitchPart[]} changed @param {RunsOn} from @param {RunsOn} to
 */
export function switchWords(changed, from, to) {
  const level = (/** @type {string | null} */ e) => e || "the model's default";
  const window = (/** @type {number | null | undefined} */ w) => (Number(w) > 0 ? `${Number(w).toLocaleString("en-US")} tokens` : "the model's standard");
  /** @type {string[]} */
  const parts = [];
  if (changed.includes("model")) parts.push(`the model from ${from.base} to ${to.base}${changed.includes("upstream") && to.upstream ? ` (through ${to.upstream})` : ""}`);
  else if (changed.includes("upstream")) parts.push(`the provider from ${from.upstream || "none"} to ${to.upstream || "none"}`);
  if (changed.includes("window")) parts.push(`the context window from ${window(from.window)} to ${window(to.window)}`);
  if (changed.includes("effort")) parts.push(`the effort from ${level(from.effort)} to ${level(to.effort)}`);
  if (changed.includes("fast")) parts.push(`fast mode ${to.fast ? "on" : "off"}`);
  if (changed.includes("codexSpeed") && to.agent) parts.push(`Codex speed set to ${to.codexSpeed || "inherit"}`);
  if (changed.includes("flex")) parts.push(`the flex tier ${to.flex ? "on" : "off"}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] || "";
}

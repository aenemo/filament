// @ts-check
// The settings write of a live chat whose orchestrator or Custom agent is picked or left in the model picker (app.js
// `pickOrchestrator`, `clearOrchestrator`): what it runs on, handed to the card's own list or kept, as the
// server's `withMetaBacking` (services/session-settings.js) reads the fields. Pure, so test/orchestrator-picker.test.js
// holds it.

import { tagOf } from "./agent-cards.js";

/**
 * What the chat runs on now that came from its orchestrator (source "orchestrator"), as fields to pin on the session:
 * leaving it, or switching to one with no list of its own, keeps the backing model and the effort the chat runs at,
 * each on its own, and the prompt cache with them.
 * @param {any} settings  the session view's settings
 * @returns {{ name?: string, effort?: string, accountPriority?: string }}
 */
export function orchestratorPins(settings) {
  /** @type {{ name?: string, effort?: string, accountPriority?: string }} */
  const pins = {};
  const model = settings?.effective?.model;
  if (settings?.sources?.["model.name"] === "orchestrator" && model?.name) pins.name = String(model.name);
  if (settings?.sources?.["model.effort"] === "orchestrator" && model?.effort) pins.effort = String(model.effort);
  if (pins.name && model?.accountPriority) pins.accountPriority = model.accountPriority;
  return pins;
}

/**
 * The write that picks `card`: one with a backing list of its own takes the chat onto it (`model.name` unset, and
 * `model.effort` where the card names efforts, so its own apply); one without keeps what the chat runs on, pinning
 * what the orchestrator before it supplied.
 * @param {{ tag: string, models?: readonly string[], efforts?: object | null }} card  its efforts by model, of which only whether it names any counts here
 * @param {any} settings  the session view's settings
 * @returns {{ patch: { model: Record<string, string> }, unset?: string[] }}
 */
export function pickChange(card, settings) {
  const meta = tagOf(card.tag);
  if (Array.isArray(card.models) && card.models.length) {
    const namesEfforts = !!card.efforts && Object.keys(card.efforts).length > 0;
    return { patch: { model: { meta } }, unset: ["model.name", ...(namesEfforts ? ["model.effort"] : [])] };
  }
  return { patch: { model: { meta, ...orchestratorPins(settings) } } };
}

/**
 * The write that leaves the orchestrator for a standard agent, keeping what it supplied (`orchestratorPins`).
 * @param {any} settings  the session view's settings
 * @returns {{ patch?: { model: Record<string, string> }, unset: string[] }}
 */
export function clearChange(settings) {
  const pins = orchestratorPins(settings);
  return { ...(Object.keys(pins).length ? { patch: { model: pins } } : {}), unset: ["model.meta"] };
}

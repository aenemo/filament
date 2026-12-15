// @ts-check
// Native turns keep the descriptions shown to the model. Execution still uses the current turn's tools and grants.
import { sha256 } from "../../core/hash.js";
import { PARALLEL_CONSENT } from "../../core/task-graph.js";
import { buildPrint, mcpOf } from "./prefix.js";
import { PROMPT } from "./prompt.js";

const digest = value => sha256(JSON.stringify(value));

/** A local change of a control that writes the prompt takes effect at once. Never store the settings themselves.
 * @param {any} own */
export function promptChoice(own) {
  const { model = {}, loop = {}, subagents = {}, memory = {}, plugins = {} } = own || {};
  return digest([model.window, loop.tools, !!loop.readerModel, loop.addedFolders, subagents.ask, subagents.parallelize,
    own?.instructions, plugins.web, plugins.browser, plugins.on, mcpOf(own), own?.skills, memory.enabled, memory.tools]);
}

const toolNames = list => new Map(list.map(t => [t.name, JSON.stringify(t)]));
const say = names => names.slice(0, 12).join(", ") + (names.length > 12 ? " and " + (names.length - 12) + " more" : "");

function difference(held, current, overlay) {
  const before = toolNames([...held.tools, ...held.memory]);
  const now = toolNames([...current.tools, ...current.memory]);
  const gone = [...before.keys()].filter(n => !now.has(n));
  const added = [...now.keys()].filter(n => !before.has(n));
  const edited = [...now.keys()].filter(n => before.has(n) &&
    (before.get(n) !== now.get(n) || held.names[n]?.tool !== current.names[n]?.tool || held.names[n]?.server !== current.names[n]?.server));
  const parts = [];
  if (gone.length) parts.push("Unavailable now: " + say(gone));
  if (added.length) parts.push("New for the next tool list: " + say(added));
  if (added.some(n => n.startsWith("mcp__")) && before.has("mcp") && now.has("mcp"))
    parts.push("Use mcp to find and call new connector tools in the meantime.");
  if (edited.length) parts.push("Changed: " + say(edited));
  if (edited.includes("agent")) {
    const fields = list => list.find(t => t.name === "agent")?.input_schema?.properties;
    const past = fields(held.tools), present = fields(current.tools);
    if (!!past?.machine !== !!present?.machine)
      parts.push(present?.machine ? "A paired machine is available for agents. Use agent with list_machines to see it." : "Paired machines are no longer available for agents.");
    const was = past?.subagent_type;
    const is = present?.subagent_type;
    const removed = (was?.enum || []).filter(tag => !is?.enum?.includes(tag));
    const available = (is?.enum || []).filter(tag => !was?.enum?.includes(tag));
    if (removed.length) parts.push("Agents no longer available: " + say(removed));
    if (available.length) parts.push("Agents now available: " + say(available));
    if (is?.description && is.description !== was?.description) parts.push(is.description);
  }
  if (current.rules.overlay !== held.rules.overlay)
    parts.push(overlay ? "Current operator instructions:\n" + overlay : "The operator removed the previous additional instructions.");
  if (current.rules.trailer !== held.rules.trailer)
    parts.push(current.rules.trailer ? PROMPT.careTrailer : "The developer switched off the Filament co-author trailer. Omit it on commits.");
  if (current.rules.parallel !== held.rules.parallel)
    parts.push(current.rules.parallel ? PARALLEL_CONSENT : PROMPT.parallelOff);
  if (current.system !== held.system && !parts.length) parts.push("The session's instructions or available connections changed.");
  if (!parts.length) parts.push("The order of tools changed");
  return "Filament: the current tools and permissions apply. The descriptions above stay as sent until the next rewrite.\n" + parts.join("\n");
}

/**
 * Keep one reference per chat. Equal candidates need no lookup. Only a changed candidate loads the text
 * the provider saw, and only an accepted send advances the reference or acknowledges the notice.
 * @param {{ archive: any, chain: string, root: string, model: string, head: number, prior: any,
 *   system: ReturnType<typeof import("./system.js").loopSystem>, tools: readonly any[], memory: readonly any[], names: import("./subagents.js").SentNames,
 *   destination: unknown, remoteAccess?: "fenced" | "full", tell: boolean }} args
 */
export function warmPrefix({ archive, chain, root, model, head, prior, system, tools, memory, names, destination, remoteAccess, tell }) {
  const choice = promptChoice(archive.chainSettings(chain));
  const build = buildPrint();
  const context = digest([root, model, destination]);
  const rules = { overlay: digest(system.overlay), parallel: system.parallel, trailer: system.trailer };
  const current = { system: system.standing, tools, memory, names, rules };
  const hash = digest(current);
  let event = !prior ? "" : prior.head !== head ? "compaction" : prior.build !== build ? "update"
    : prior.context !== context ? "destination" : prior.choice !== choice || prior.remoteAccess !== remoteAccess ? "settings" : "";
  const noChange = (event === "settings" || event === "update") && prior.hash === hash;
  let selected = current;
  let note = "";
  if (prior && !event && prior.hash !== hash) {
    let held;
    try {
      const row = archive.getMessage(prior.hash);
      if (row && !row.truncated && digest(row.message) === prior.hash) held = row.message;
    } catch {}
    if (held && typeof held.system === "string" && Array.isArray(held.tools) && Array.isArray(held.memory) && held.names && held.rules) {
      selected = held;
      if (tell && prior.told !== hash) note = difference(held, current, system.overlay);
    } else {
      event = "prefix missing";
      if (tell) note = "Filament could not restore the previous tool list and instructions. This request uses their current versions.";
    }
  } else if (prior?.told && !event && tell) note = "Filament: the tools and instructions match the descriptions above again.";
  const pin = selected === current
    ? { choice, build, context, head, hash, remoteAccess }
    : note ? { ...prior, told: hash } : prior;
  return {
    ...selected, note, event: noChange ? "" : event, held: selected !== current,
    keep() {
      if (pin === prior || (prior && !prior.unavailable && !event && !note && prior.hash === hash)) return true;
      let saved = pin;
      if (selected === current && (event || !prior || prior.unavailable)) {
        try {
          if (archive.putMessage("system", current).truncated) saved = { ...pin, unavailable: true };
        } catch {
          saved = { ...pin, unavailable: true };
        }
      }
      try {
        archive.mergeMeta(chain, { loopPrefix: saved });
        return !saved.unavailable;
      } catch {
        return false;
      }
    },
  };
}

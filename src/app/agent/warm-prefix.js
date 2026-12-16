// @ts-check
// Native turns keep the descriptions shown to the model. Execution still uses the current turn's tools and grants.
import { isDeepStrictEqual } from "node:util";
import { sha256 } from "../../core/hash.js";
import { namesBack } from "../../core/mcp-door.js";
import { PARALLEL_CONSENT } from "../../core/task-graph.js";
import { flatten, KNOBS, LOOP_TOOL_NAMES } from "../../services/session-settings.js";
import { buildPrint } from "./prefix.js";
import { PROMPT } from "./prompt.js";

const digest = value => sha256(JSON.stringify(value));

// The accepted pin carries the chat's own choices. An explicit choice counts even when it matches the inherited value.
export function promptChoice(own) {
  const flat = flatten(own);
  const paths = Object.keys(flat).filter(path => KNOBS[path]?.prompt && path !== "loop.tools" && path !== "model.window").sort();
  const tools = Object.fromEntries(LOOP_TOOL_NAMES.filter(name => typeof flat["loop.tools"]?.[name] === "boolean").map(name => [name, flat["loop.tools"][name]]));
  return { settings: digest(paths.map(path => [path, flat[path]])), tools, window: flat["model.window"] ?? null };
}

// The switch for one tool cannot release a held change to an unrelated tool.
function changedTool(before, after, held, current) {
  return LOOP_TOOL_NAMES.some(name => before?.[name] !== after[name] &&
    held.some(t => t.name === name) !== current.some(t => t.name === name));
}
const sentBytes = p => digest([p.request + p.system, [...p.tools, ...p.memory]]);

const toolNames = list => new Map(list.map(t => [t.name, JSON.stringify(t)]));
const say = names => names.slice(0, 12).join(", ") + (names.length > 12 ? " and " + (names.length - 12) + " more" : "");

function difference(held, current, overlay, bindings) {
  const before = toolNames([...held.tools, ...held.memory]);
  const now = toolNames([...current.tools, ...current.memory]);
  const available = new Set(bindings.back.map(([name]) => name));
  const gone = [...before.keys()].filter(n => Object.hasOwn(bindings.gone, n) || (!now.has(n) && !available.has(n)));
  const retained = [...available].filter(n => !now.has(n));
  const added = [...now.keys()].filter(n => !before.has(n));
  const edited = [...now.keys()].filter(n => before.has(n) && !Object.hasOwn(bindings.gone, n) &&
    (before.get(n) !== now.get(n) || held.names[n]?.tool !== current.names[n]?.tool || held.names[n]?.server !== current.names[n]?.server));
  const parts = [];
  if (retained.length) parts.push("Still callable under the original names: " + say(retained));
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
  if ((current.system !== held.system || current.request !== held.request) && !parts.length) parts.push("The session's instructions or available connections changed.");
  if (!parts.length) parts.push("The order of tools changed");
  return "Filament: the current tools and permissions apply. The descriptions above stay as sent until the next rewrite.\n" + parts.join("\n");
}

/**
 * Keep one reference per chat. Equal candidates need no lookup. Only a changed candidate loads the text
 * the provider saw, and only an accepted send advances the reference or acknowledges the notice.
 * @param {{ archive: any, chain: string, choice?: ReturnType<typeof promptChoice>, root: string, model: string, head: number, prior: any,
 *   system: ReturnType<typeof import("./system.js").loopSystem>, tools: readonly any[], memory: readonly any[], names: import("./subagents.js").SentNames,
 *   connectors: readonly import("../../core/mcp-door.js").DoorTool[], destination: unknown, remoteAccess?: "fenced" | "full", tell: boolean, notice?: { pin: string, hash: string } }} args
 */
export function warmPrefix({ archive, chain, choice = promptChoice(archive.chainSettings(chain)), root, model, head, prior, system, tools, memory, names, connectors, destination, remoteAccess, tell, notice }) {
  const build = buildPrint();
  const context = digest([root, model, destination]);
  const rules = { overlay: digest(system.overlay), parallel: system.parallel, trailer: system.trailer };
  const current = { request: system.request, system: system.standing, tools, memory, names, rules };
  const hash = digest(current);
  const sent = hash === prior?.hash && prior.sent ? prior.sent : sentBytes(current);
  const sameChoice = isDeepStrictEqual(prior?.choice, choice);
  let event = !prior ? "" : prior.head !== head ? "compaction" : prior.build !== build ? "update"
    : prior.context !== context || prior.remoteAccess !== remoteAccess ? "destination"
    : (prior.choice?.settings !== choice.settings || prior.choice?.window !== choice.window) && prior.sent !== sent ? "settings" : "";
  const told = notice && notice.pin === prior?.hash && notice.hash !== notice.pin ? notice.hash : null;
  let selected = current;
  let bindings;
  let note = "";
  if (prior && !event && prior.hash !== hash) {
    let held;
    try {
      const body = archive.readLoopPrefix(chain, prior.hash);
      if (body && digest(body) === prior.hash) held = body;
    } catch {}
    if (held && typeof held.request === "string" && typeof held.system === "string" && Array.isArray(held.tools) && Array.isArray(held.memory) && held.names && held.rules) {
      if (!sameChoice && prior.sent !== sent && changedTool(prior.choice?.tools, choice.tools, held.tools, current.tools)) {
        event = "settings";
      } else {
        selected = held;
        bindings = namesBack({ sent: Object.keys(held.names), names: held.names, tools: connectors, door: held.tools.some(t => t.name === "mcp") });
        if (tell && told !== hash) note = difference(held, current, system.overlay, bindings);
      }
    } else {
      event = "prefix missing";
      if (tell) note = "Filament could not restore the previous tool list and instructions. This request uses their current versions.";
    }
  } else if (told && !event && tell) note = "Filament: the tools and instructions match the descriptions above again.";
  const noChange = event === "update" && prior.sent === sent;
  return {
    ...selected, bindings, note, notice: note && !event ? { pin: prior.hash, hash } : undefined, event: noChange ? "" : event, held: selected !== current,
    keep(request = selected.request) {
      if (selected !== current && sameChoice) return true;
      if (selected === current && prior && !prior.unavailable && !event && prior.hash === hash &&
          sameChoice && request === current.request) return true;
      const actual = request === current.request ? current : { ...current, request };
      let saved = selected !== current
        ? { ...prior, choice }
        : { choice, build, context, head, remoteAccess, hash: actual === current ? hash : digest(actual), sent: actual === current ? sent : sentBytes(actual) };
      const changed = selected === current && (saved.hash !== prior?.hash || prior?.unavailable);
      try {
        return archive.transaction(() => {
          if (changed && !archive.keepLoopPrefix(chain, saved.hash, actual)) saved = { ...saved, unavailable: true };
          archive.mergeMeta(chain, { loopPrefix: saved });
          return !saved.unavailable;
        });
      } catch {
        if (changed) {
          try { archive.mergeMeta(chain, { loopPrefix: { ...saved, unavailable: true } }); } catch {}
        }
        return false;
      }
    },
  };
}

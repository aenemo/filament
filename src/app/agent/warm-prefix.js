// @ts-check
// Native turns keep the descriptions shown to the model. Execution still uses the current turn's tools and grants.
import { sha256 } from "../../core/hash.js";
import { namesBack } from "../../core/mcp-door.js";
import { PARALLEL_CONSENT } from "../../core/task-graph.js";
import { buildPrint } from "./prefix.js";
import { PROMPT } from "./prompt.js";

const digest = value => sha256(JSON.stringify(value));

// Remember which settings belonged to the chat without copying the settings or enumerating their fields.
export const promptChoice = own => digest({ ...own, display: undefined });
const sentBytes = p => digest([p.request + p.system, [...p.tools, ...p.memory]]);

const toolNames = list => new Map(list.map(t => [t.name, JSON.stringify(t)]));
const say = names => names.slice(0, 12).join(", ") + (names.length > 12 ? " and " + (names.length - 12) + " more" : "");

// A chat can opt into a tool already announced for the next rewrite. An unrelated edit leaves it pending.
function switched(own, held, current) {
  const offered = p => new Set([...p.tools.map(t => t.name), ...Object.values(p.names).map((/** @type {any} */ t) => "mcp:" + t.server)]);
  const before = offered(held);
  const now = offered(current);
  const choices = Object.entries(own?.loop?.tools || {});
  for (const s of own?.plugins?.mcp || []) choices.push(["mcp:" + s.name, s.enabled]);
  return digest(choices.filter(([name, on]) => before.has(name) !== now.has(name) && now.has(name) === on)
    .map(([name]) => name).sort());
}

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
 * @param {{ archive: any, chain: string, root: string, model: string, head: number, prior: any,
 *   system: ReturnType<typeof import("./system.js").loopSystem>, tools: readonly any[], memory: readonly any[], names: import("./subagents.js").SentNames,
 *   connectors: readonly import("../../core/mcp-door.js").DoorTool[], destination: unknown, remoteAccess?: "fenced" | "full", tell: boolean, notice?: { pin: string, hash: string } }} args
 */
export function warmPrefix({ archive, chain, root, model, head, prior, system, tools, memory, names, connectors, destination, remoteAccess, tell, notice }) {
  const own = archive.chainSettings(chain);
  const choice = promptChoice(own);
  const build = buildPrint();
  const context = digest([root, model, destination]);
  const rules = { overlay: digest(system.overlay), parallel: system.parallel, trailer: system.trailer };
  const current = { request: system.request, system: system.standing, tools, memory, names, rules };
  const hash = digest(current);
  const sent = hash === prior?.hash && prior.sent ? prior.sent : sentBytes(current);
  // An unrelated chat edit must not release a global change already deferred on the preceding turn.
  let event = !prior ? "" : prior.head !== head ? "compaction" : prior.build !== build ? "update"
    : prior.context !== context ? "destination" : prior.remoteAccess !== remoteAccess ||
      (prior.choice !== choice && (prior.seen ?? prior.sent) !== sent) ? "settings" : "";
  const told = notice && notice.pin === prior?.hash && notice.hash !== notice.pin ? notice.hash : null;
  let selected = current;
  let bindings;
  let note = "";
  let switches;
  if (prior && !event && prior.hash !== hash) {
    let held;
    try {
      const body = archive.readLoopPrefix(chain, prior.hash);
      if (body && digest(body) === prior.hash) held = body;
    } catch {}
    if (held && typeof held.request === "string" && typeof held.system === "string" && Array.isArray(held.tools) && Array.isArray(held.memory) && held.names && held.rules) {
      switches = switched(own, held, current);
      if (prior.seen === sent && prior.switches && prior.switches !== switches && prior.choice !== choice) {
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
  const noChange = (event === "settings" || event === "update") && prior.sent === sent;
  return {
    ...selected, bindings, note, notice: note && !event ? { pin: prior.hash, hash } : undefined, event: noChange ? "" : event, held: selected !== current,
    keep(request = selected.request) {
      if (selected === current && prior && !prior.unavailable && !event && !prior.seen && prior.hash === hash &&
          prior.choice === choice && request === current.request) return true;
      if (selected !== current && prior.choice === choice && prior.seen === sent && prior.switches === switches) return true;
      const actual = request === current.request ? current : { ...current, request };
      let saved = selected !== current
        ? { ...prior, choice, seen: sent, switches }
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

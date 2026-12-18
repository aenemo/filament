// @ts-check
// What a chat's agent loop sends ahead of its history, as a print (the owner's of 11-06: "when tool definition or system
// prompt changes when filament is updated or new mcp server is conected or whatever happens then a card should be
// shown"): the build's own words and tools, and the chat's MCP servers, the tools it switched off, its skills, its web
// and its browser. A turn keeps the print it sent on its chain (`prefixSent`, agent/turn.js); the person's next message
// is weighed against the print as it stands (sessions/service.js) — where they differ, the whole history would be
// written to the provider's cache again, and the card asks first. Pure but for reading the skills' folders.
import { shortHash as sha } from "../../core/hash.js";
import { loopToolArgs } from "./tools.js";
import { PROMPT_VERSION, systemPromptFor } from "./prompt.js";
import { browserOffered } from "./browser-tool.js";
import { SKILL_TOOL, agentSkillFolders, loadSkills, skillsForAgent } from "./skills.js";
import { DOOR_TOOL } from "../../core/mcp-door.js";
import { MCP_RESOURCES_TOOL } from "./mcp-resources.js";
import { LOOP_TOOL_NAMES, mcpServerProblem } from "../../services/session-settings.js";
import { RETIRED_TOOLS } from "../../core/legacy-teams.js";
import { loadOf } from "../../services/mcp-servers.js";
import { buildAgentTools, loadsWhole } from "../agent-tools.js";
import { CODER_GRAPH_TEXT } from "../agent-context.js";
import { CONTEXT_HEAD } from "../../adapters/agents/context.js";
import { withoutPlugins } from "../agent-plugins.js";
import { callShape } from "../../core/tools-read.js";

/**
 * A chat's print: `build` the build's words and tools; `mcp` each MCP server by name, its shape; `off` the tools it
 * switched off; `skills` each skill listed by name, its description; `skillTool` whether the skill tool is offered;
 * `web` the web hands on; `browser` whether the browser is. A coding agent's: `opens` the switches it turned off whose
 * flip changes what the agent's session opens with (`agentPrint`); a print kept before k13 has none. `gives` what of
 * Filament's its session is given whose coming or going opens it again (`AGENT_GIVES`); one kept before k19 has none.
 * `weighs` the switches and what of Filament's whose flip opens its session again, as its bridge said them then (k18:
 * they move with its mode, and with what its agent says it can open again); one kept before k18 has none. `tools` the
 * build's tools as a call meets them, of the part of `build` they are (`agentToolsPrint`); one kept before a18 has none.
 * @typedef {{ v: 1, build: string, mcp: Record<string, string>, off: string[], skills: Record<string, string>, skillTool: boolean, web: string[], browser: boolean, opens?: string[], gives?: string[], weighs?: string[], tools?: string }} LoopPrint
 */

/** @type {string | null} */
let built = null;
/**
 * The build's own words and tools, every one a chat of the loop may be sent: the prompt and the tools with everything
 * on, and read-only. Moves only where a release changed what the model reads — a release that changed
 * nothing of it asks nothing. Parallelize tasks is weighed on (11-09), as Filament's commit trailer is (11-10, as it
 * ships): a release that rewords its line moves the print, and the switch itself is in no print, so a flip asks nothing.
 */
export function buildPrint() {
  if (built) return built;
  const web = { fetch: true, search: true };
  const all = { delegateRead: true, web, recall: true, graph: true, report: true, browser: true, craft: true, comeBack: true, machines: true };
  const said = [
    PROMPT_VERSION,
    loopToolArgs(all),
    DOOR_TOOL,
    MCP_RESOURCES_TOOL,
    SKILL_TOOL,
    systemPromptFor({ root: "/", delegateRead: true, web, graph: true, asks: true, browser: true, attended: true, parallel: true, trailer: true }),
    systemPromptFor({ root: "/", delegateRead: true, web, graph: true, readOnly: true }),
  ];
  built = sha(JSON.stringify(said));
  return built;
}

/**
 * An MCP server as what it offers depends on: how it is reached, how its tools are offered and which it turns off —
 * never a token. Those it turns off count where it names any, so a server that names none prints as one with no such list.
 * @param {any} m
 */
const mcpShape = (m) => {
  const off = Array.isArray(m?.toolsOff) && m.toolsOff.length ? [[...m.toolsOff].map(String).sort()] : [];
  return sha(JSON.stringify([m?.type ?? null, m?.url ?? null, m?.command ?? null, Array.isArray(m?.args) ? m.args : null, loadOf(m), ...off]));
};

/** @type {string | null} */
let agentBuilt = null;
/** @type {string | null} */
let agentToolsBuilt = null;
/**
 * What the build gives a coding agent's session ahead of its history: Filament's tools as its server lists them, every
 * one it may be offered, marked to load whole (`loadsWhole`), and the standing words that say how its task graph works
 * and how Filament's context opens. A session the agent resumes keeps the tools it loaded as it first saw them (Claude
 * Code's transcript), so where this moved, only a fresh session reads the build's own.
 */
export function agentBuildPrint() {
  if (agentBuilt) return agentBuilt;
  agentBuilt = sha(JSON.stringify([buildAgentTools().map(loadsWhole), CODER_GRAPH_TEXT, CONTEXT_HEAD]));
  return agentBuilt;
}
/**
 * Tools as a call meets them: each by its name and its input's call shape (core/tools-read.js). The words that stand
 * for a session are read as they stand at each open (acp/bridge.js `snapshot: false`), and a tool's own words change
 * no call, so a release that moved only words leaves no session stale.
 * @param {{ name: string, description?: string, inputSchema?: any }[]} tools
 */
export const toolsPrintOf = (tools) => sha(JSON.stringify(tools.map((t) => [t.name, callShape(t.inputSchema ?? null)])));
/** The build's tools as a call meets them (`toolsPrintOf`), of what `agentBuildPrint` reads. */
export function agentToolsPrint() {
  if (agentToolsBuilt) return agentToolsBuilt;
  agentToolsBuilt = toolsPrintOf(buildAgentTools());
  return agentToolsBuilt;
}

/** The chat's MCP servers by name, each its shape. @param {any} doc @returns {Record<string, string>} */
export const mcpOf = (doc) => {
  /** @type {Record<string, string>} */
  const mcp = {};
  for (const m of Array.isArray(doc?.plugins?.mcp) ? doc.plugins.mcp : []) if (m && !mcpServerProblem(m)) mcp[String(m.name)] = mcpShape(m);
  return mcp;
};

/**
 * What of Filament's a coding agent's session is given, besides the loop's switches, whose coming or going opens it
 * again (k19), by the name its bridge's list says it by (acp/toolset.js `acpSessionSwitches`, codex/bridge.js
 * `CODEX_SESSION_SWITCHES`): the browser (`plugins.browser`, `loop.tools.browser`), memory's tools (memory on, its
 * tools on, `memory.tools`, the chat not left out) and Filament's skill tool (skills for the agent, less its own
 * folders'), each judged as a turn judges it (app/acp-turn.js `toolsAt`).
 */
export const AGENT_GIVES = Object.freeze(["browser", "memory", "skill"]);

/**
 * A coding agent's print: the build's tools and words for it, the chat's MCP servers it is given, the switches it
 * turned off whose flip opens its session again (`opens`), and what of Filament's it is given whose coming or going
 * does (`gives`, `AGENT_GIVES`): a flip asks first, as a server connected does. Which those are is its bridge's to say
 * (`reopens`; none for an agent that takes Filament's tools with every message). `memory`: whether memory gives the
 * chat its tools, which the settings document alone does not say; `upstream` and `cwd`: the agent and the folder its
 * own skill folders are read for. The skills it is offered by name are said as its session goes on, not the build's:
 * they stay out. `own`: what of the chat's plugins the agent's own program runs itself, which is not its session's from
 * Filament (app/agent-plugins.js `withoutPlugins`), as its turn leaves it out.
 * @param {any} settings @param {{ reopens?: readonly string[], memory?: boolean, upstream?: any, cwd?: string, own?: import("../agent-plugins.js").OwnPlugins | null }} [o]
 * @returns {LoopPrint}
 */
export function agentPrint(settings, { reopens = [], memory = false, upstream = null, cwd = "", own = null } = {}) {
  const doc = own ? withoutPlugins(settings, own).doc : settings;
  const tools = doc?.loop?.tools;
  const weighs = [...LOOP_TOOL_NAMES, ...AGENT_GIVES].filter((n) => reopens.includes(n));
  const opens = tools && typeof tools === "object" ? LOOP_TOOL_NAMES.filter((n) => tools[n] === false && reopens.includes(n)) : [];
  /** @type {Record<string, () => boolean>} */
  const given = {
    browser: () => !!browserOffered(doc, tools?.browser === false ? ["browser"] : []),
    memory: () => memory && doc?.memory?.tools !== false,
    skill: () => {
      try {
        const s = skillsForAgent(loadSkills(doc || {}), agentSkillFolders(upstream, cwd));
        return s.skills.length + s.library.length > 0;
      } catch {
        return false;
      }
    },
  };
  const gives = AGENT_GIVES.filter((n) => reopens.includes(n) && given[n]());
  return { v: 1, build: agentBuildPrint(), tools: agentToolsPrint(), mcp: mcpOf(doc), off: [], skills: {}, skillTool: false, web: [], browser: false, opens: [...opens].sort(), gives, weighs };
}

/** What a print's `gives` names are said as. */
const GIVES_WORDS = Object.freeze({ browser: ["the browser switched on", "the browser switched off"], memory: ["memory's tools switched on", "memory's tools switched off"], skill: ["the skill tool offered", "the skill tool no longer offered"] });

/**
 * The print of what a chat's loop sends ahead of its history, from its effective settings document.
 * @param {any} doc @returns {LoopPrint}
 */
export function loopPrint(doc) {
  const plugins = doc?.plugins || {};
  const mcp = mcpOf(doc);
  const tools = doc?.loop?.tools;
  const off = tools && typeof tools === "object" ? LOOP_TOOL_NAMES.filter((n) => tools[n] === false) : [];
  /** @type {Record<string, string>} */
  const skills = {};
  let skillTool = false;
  try {
    const s = loadSkills(doc || {});
    for (const k of s.skills) skills[k.name] = sha(k.description);
    skillTool = !off.includes(/** @type {any} */ (SKILL_TOOL.name)) && s.skills.length + s.library.length > 0;
  } catch {
    // A folder that can't be read is no change of Filament's.
  }
  const web = [plugins.web?.fetch === true ? "fetch" : "", plugins.web?.search === true ? "search" : ""].filter(Boolean);
  return { v: 1, build: buildPrint(), mcp, off: [...off].sort(), skills, skillTool, web, browser: !!browserOffered(doc, off) };
}

/** @param {string[]} names */
const listed = (names) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

/**
 * What changed between the print a chat last sent and the one it would send now, in words — none where they agree.
 * `updated`: the build moved what the chat sends though its print did not (warm-prefix.js `relaidOf`).
 * @param {LoopPrint | null | undefined} was @param {LoopPrint} now @param {{ updated?: boolean }} [o] @returns {string[]}
 */
export function printChanges(was, now, o = {}) {
  return printMoves(was, now, o).map((m) => m.said);
}

/**
 * Whether the print moved what a session holds of the tools it first read: a definition gone, or one it may hold
 * defined anew — not only some added (core/tools-read.js; the lead's reply to lt_d54ddc90). A release weighs its tool
 * definitions alone where both prints kept them (`tools`).
 * @param {LoopPrint | null | undefined} was @param {LoopPrint} now @returns {boolean}
 */
export function printWithdraws(was, now) {
  return printMoves(was, now).some((m) => m.withdraws);
}

/**
 * Each change between two prints (`printChanges`), and whether it takes away, or defines anew, what the earlier one
 * offered (`printWithdraws`).
 * @param {LoopPrint | null | undefined} was @param {LoopPrint} now @param {{ updated?: boolean }} [o]
 * @returns {{ said: string, withdraws: boolean }[]}
 */
function printMoves(was, now, { updated = false } = {}) {
  if (!was || was.v !== 1) return [];
  /** @type {{ said: string, withdraws: boolean }[]} */
  const out = [];
  /** @param {string} said @param {boolean} withdraws */
  const push = (said, withdraws) => out.push({ said, withdraws });
  if (was.build !== now.build || updated)
    push("Filament was updated: what it tells the agent, or its tools, changed", !(typeof was.tools === "string" && was.tools === now.tools));
  const added = Object.keys(now.mcp).filter((n) => !(n in was.mcp));
  const gone = Object.keys(was.mcp).filter((n) => !(n in now.mcp));
  const moved = Object.keys(now.mcp).filter((n) => n in was.mcp && was.mcp[n] !== now.mcp[n]);
  if (added.length) push(`MCP server${added.length === 1 ? "" : "s"} ${listed(added)} connected`, false);
  if (gone.length) push(`MCP server${gone.length === 1 ? "" : "s"} ${listed(gone)} removed`, true);
  if (moved.length) push(`MCP server${moved.length === 1 ? "" : "s"} ${listed(moved)} changed`, true);
  // A coding agent's switches, where the print it last sent kept them (`opens`): those both weighed alone (`weighs`), as a
  // switch's flip opens its session again in one mode and not in another (k18) — the agent's own mode moving, or a print
  // kept before k18, is no flip of the person's.
  const agents = Array.isArray(was.opens) && Array.isArray(now.opens);
  const weighedBoth = agents ? (Array.isArray(was.weighs) && Array.isArray(now.weighs) ? (/** @type {string} */ n) => !!was.weighs?.includes(n) && !!now.weighs?.includes(n) : () => false) : () => true;
  // A tool that is gone (core/legacy-teams.js `RETIRED_TOOLS`), kept off in an older print, moved nothing.
  const [wasOff, nowOff] = (agents ? [was.opens ?? [], now.opens ?? []] : [was.off, now.off]).map((l) => l.filter((n) => weighedBoth(n) && !RETIRED_TOOLS.includes(n)));
  const offNow = nowOff.filter((n) => !wasOff.includes(n));
  const onNow = wasOff.filter((n) => !nowOff.includes(n));
  if (offNow.length) push(`tools switched off: ${listed(offNow)}`, true);
  if (onNow.length) push(`tools switched on: ${listed(onNow)}`, false);
  const skillsOn = Object.keys(now.skills).filter((n) => !(n in was.skills));
  const skillsOff = Object.keys(was.skills).filter((n) => !(n in now.skills));
  const reworded = Object.keys(now.skills).filter((n) => n in was.skills && was.skills[n] !== now.skills[n]);
  if (skillsOn.length) push(`skill${skillsOn.length === 1 ? "" : "s"} ${listed(skillsOn)} turned on`, false);
  if (skillsOff.length) push(`skill${skillsOff.length === 1 ? "" : "s"} ${listed(skillsOff)} turned off`, true);
  if (reworded.length) push(`skill${reworded.length === 1 ? "" : "s"} ${listed(reworded)} described anew`, true);
  if (!skillsOn.length && !skillsOff.length && was.skillTool !== now.skillTool) push(`the skill tool ${now.skillTool ? "offered" : "no longer offered"}`, !now.skillTool);
  const webOn = now.web.filter((w) => !was.web.includes(w));
  const webOff = was.web.filter((w) => !now.web.includes(w));
  if (webOn.length) push(`web ${webOn.join(" and ")} switched on`, false);
  if (webOff.length) push(`web ${webOff.join(" and ")} switched off`, true);
  if (was.browser !== now.browser) push(`the browser switched ${now.browser ? "on" : "off"}`, !now.browser);
  // What a coding agent's session is given, where the print it last sent kept it (`gives`, k19): what both weighed alone,
  // as its switches — a chat's first print, taken before its agent said it opens no session again, weighs them all
  // (k19-weigh).
  if (Array.isArray(was.gives) && Array.isArray(now.gives)) {
    const wasGives = was.gives;
    const nowGives = now.gives;
    for (const n of AGENT_GIVES) if (weighedBoth(n) && wasGives.includes(n) !== nowGives.includes(n)) push(GIVES_WORDS[n][nowGives.includes(n) ? 0 : 1], !nowGives.includes(n));
  }
  return out;
}

// @ts-check
// Filament's own tools for a coding agent's session (HarnessV3-ACP AC4-2, AC4-5): memory's while its tools are on — never
// in a chat Memory settings leave out (D4 of 11-01) — the task graph's `tasks` while the session has it, a graph task's
// `report` for a sub-agent working on one (AC6-1) — and,
// in a plain chat whose session names a model for Filament's sub-agents or saved agents to ask, Filament's agent and
// wait (HarnessV4_Tasks E12 step 2, E15 step 3); in a harness chat, the visual tools (HarnessV4_Visuals_Plan E16) and
// the artifact tool (HarnessV4_Artifacts_Plan E18); in a chat of a project, its Space's `space` (proposal_ux §4.14);
// to a harness chat's own agent, the `flow` tool that designs a flow beside it (HarnessV4_OneAgent_Plan OA3, L41); to
// the agents of a harness chat that drives a browser — its own and its sub-agents, each in tabs of its own — the
// `browser` tool (HarnessV4_AgentTools_Plan AT-D7);
// beside a launch's envelope tool, and to a sub-agent (h1, the owner's of 11-08), `background_command`, which
// runs a long command while the agent works and hands its end back whole (HarnessV4_Background_Plan E34); to a
// sub-agent, the envelope tool that writes the
// agent that launched it and answers its letters (app/letters.js, the owner's of 11-04); and to the agents of a chat
// that offers skills, the `skill` tool (HarnessV4_Skills_Plan S1-1), its skills less those the agent loads from its own
// folders.
// One list and one way to call them, whatever the bridge: the ACP
// agents and Codex reach them over Filament's MCP server, Cursor's SDK as its custom tools. A call stands in the session
// and turn the agent runs in, as the loop's do: what memory shows it is logged there, what it remembers is filed on
// the turn, its tasks are the session's graph, and a launch goes through the door
// its turn holds in the registry.
import { WEIGH_REFUSAL } from "../adapters/agents/turn-bridge.js";
import { ASK_OWN_TOOL, CODER_CHECKLIST_TOOL, CODER_TASKS_TOOL, CODER_WAIT_TOOL, ENVELOPE_MAIN_TOOL, ENVELOPE_SUB_TOOL, ENVELOPE_TOOL, FORK_REFUSALS, REPORT_TOOL, WEIGH_REFUSALS, AGENT_TOOL, checklistOf, coderAgentToolFor, keepsAgentsMachine } from "./agent/tools.js";
import { agentMemoryMcpTools, callAgentMemoryTool, isMemoryTool, isRecallTool, memoryToolDefs, recallToolDef } from "./memory-tools.js";
import { recallAsync } from "./sessions/recall.js";
import { REPORT_IN, readReport, stepsRefused } from "../core/task-graph.js";
import { MCP_PATIENCE_MS, heldFor } from "./agent-inbox.js";
import { createHeldAsks } from "./agent/held-asks.js";
import { SHOW_VISUAL_TOOL, VISUALS_OFF, VISUAL_GUIDE_TOOL, showVisual, visualEvent, visualGuide, visualHome } from "./agent/visuals.js";
import { ARTIFACTS_OFF, ARTIFACT_TOOL, artifactCall, pinnedFor } from "./agent/artifacts.js";
import { SPACE_TOOL, spaceOffFor, spaceProjectOf, spaceRun } from "./agent/space.js";
import { THREAD_OFF, THREAD_TOOL, THREAD_TOOL_THERE, threadAtOf, threadCall, threadCtxOf } from "./agent/thread-tool.js";
import { FLOW_OFF, FLOW_TOOL, flowAtOf, flowCall } from "./agent/flow-tool.js";
import { BROWSER, BROWSER_READ_ONLY, BROWSER_TOOL, actingSite } from "./agent/browser-tool.js";
import { asksGuide, toolGuide } from "./agent/tool-guides.js";
import { BACKGROUND_COMMAND_MACHINE_TOOL, BACKGROUND_COMMAND_TOOL } from "./agent/commands.js";
import { RUN_CHECK_OFF, RUN_CHECK_TOOL } from "./agent/run-check.js";
import { COME_BACK_OFF, COME_BACK_SWITCHED_OFF, COME_BACK_TOOL, comeBackCall } from "./agent/come-back.js";
import { SECRET, SECRET_OFF, SECRET_OWN_TOOL, SECRET_SWITCHED_OFF, secretOwnOf } from "./agent/secret-tool.js";
import { secretSaid } from "./secret-asks.js";
import { SKILL_TOOL, skillAnswer } from "./agent/skills.js";
import { CODER_LSP_TOOL, LSP, runLsp } from "./agent/lsp-tool.js";
import { TAIL_HEAD, tailOf } from "./agent/tool-tail.js";
import { lspSubject } from "../core/tool-vocab.js";
import { SETTINGS_UNREAD } from "../core/redact.js";
import { toolCardOff } from "../core/tools-off.js";
import { CRAFT_OFF, CRAFT_TOOL, craftAtOf, craftCall } from "./agent/craft-tool.js";
import { dismissAnswer, dismisses, otherThanDismiss, writesLetter } from "./agent/envelopes.js";
import { browserArgWords } from "../core/browser.js";
import { MCP_DOOR } from "../core/mcp-door.js";
import { readerNames } from "../core/space.js";
import { MediaResult } from "../core/media.js";
import { PIN_STOPPED } from "../core/web-pins.js";
import { randomBytes } from "node:crypto";

/** @typedef {import("../core/ports.js").AgentToolCtx} AgentToolCtx @typedef {import("./agent/space.js").SpaceDeps} SpaceDeps @typedef {import("./agent/thread-tool.js").ThreadDeps} ThreadDeps @typedef {import("./agent/flow-tool.js").FlowDeps} FlowDeps */

/**
 * One of the loop's tools as an agent's tool list names it. Each loads whole where a client holds a server's tools by
 * name until it looks one up (`loadsWhole`), as the loop offers every tool in its requests (n7, k4: TL-03).
 * @param {{ name: string, description: string, input_schema: any }} t
 */
const defOf = (t) => Object.freeze({ name: t.name, description: t.description, inputSchema: t.input_schema });
/**
 * A tool of Filament's marked to load whole, `_meta["anthropic/alwaysLoad"]`, as Filament's MCP server lists it
 * (http/mcp.js), as the loop offers every tool in its requests (the parity plan's n7 and k4, TL-03): Claude Code holds a
 * server's tools by name until the model looks one up, and an agent that held `agent` by name alone passed that name to
 * its own helper tool as an agent type (HarnessV4_Tasks E15 step 3, AG-75); a tool held by name is reached for less. A
 * session reads its list once as it opens, so the mark moves no cache; a coding agent's print reads it (agent/prefix.js).
 * A client that knows no such mark reads past it.
 * @template {{ name: string, description: string, inputSchema: any }} T @param {T} tool
 */
export const loadsWhole = (tool) => ({ ...tool, _meta: { "anthropic/alwaysLoad": true } });
/** The tasks tool as an agent's tool list names it (the owner's tool plan of 11-08). */
const TASKS_DEF = defOf(CODER_TASKS_TOOL);
/** Filament's checklist (the owner's tool plan of 11-08): the session's graph words send a short job to it. */
const CHECKLIST_DEF = defOf(CODER_CHECKLIST_TOOL);
/**
 * filament_recall, to a chat's agents (the owner's of 11-06): a fresh session's Words leave a turn's tool output out, and
 * the agent brought it back by running the tools again — five sub-agents launched a second time. It reads the chat's own
 * record alone, which the chat keeps whether or not memory works in it, so it is no memory tool here: listed and run in
 * any chat's session, as it rides the loop's requests (test/left-out-tools.test.js). A fresh session's words name it
 * (`filament_recall({ turn: n })`; the hunt of carry-recall: Claude Code held it by name alone).
 */
const RECALL_DEF = defOf(/** @type {any} */ (recallToolDef("anthropic")));
/** A graph task's report, as the loop's sub-agent on one is offered it: its brief names it. */
const REPORT_DEF = defOf(REPORT_TOOL);
/** A team's worker's question to its lead, whose call holds within the agent's patience; its words name it. */
/** Filament's ask, served to the main agent of a program with no question tool of its own (SS-08). */
const ASK_OWN_DEF = defOf(ASK_OWN_TOOL);
/** A plain chat's wait for Filament's sub-agents. */
const CODER_WAIT_DEF = defOf(CODER_WAIT_TOOL);
/**
 * The envelope tool (HarnessV4_Envelopes_Plan EN3), beside the wait wherever a wait is (EN-D12): an envelope's line
 * names it (the owner's tool plan of 11-08, in place of EN-D15's held name). A sub-agent's is the short one that opens
 * what reached it and writes the agent that launched it.
 */
const ENVELOPE_DEF = defOf(ENVELOPE_MAIN_TOOL);
const ENVELOPE_SUB_DEF = defOf(ENVELOPE_SUB_TOOL);
/** The visual tools, as the loop's are. */
const VISUAL_GUIDE_DEF = defOf(VISUAL_GUIDE_TOOL);
const SHOW_VISUAL_DEF = defOf(SHOW_VISUAL_TOOL);
/** The artifact tool, as the loop's is. */
const ARTIFACT_DEF = defOf(ARTIFACT_TOOL);
/** The project's Space, as the loop's is. */
const SPACE_DEF = defOf(SPACE_TOOL);
/** The thread tool, as the loop's is (app/agent/thread-tool.js). */
const THREAD_DEF = defOf(THREAD_TOOL);
/** The same with machine, where a plain chat's agent tool takes machine (rt2a). */
const THREAD_MACHINE_DEF = defOf(THREAD_TOOL_THERE);
/** The flow tool, as the loop's is: it serves the turn a /flow message opens, whose line names it. */
const FLOW_DEF = defOf(FLOW_TOOL);
/** The browser, as the loop's is (AT-D7). */
const BROWSER_DEF = defOf(BROWSER_TOOL);
/**
 * A long command in the background (HarnessV4_Background_Plan BG-D1, BG-D7): its words — use it for any command that
 * can take more than a minute — stand in front of the agent.
 */
const BACKGROUND_DEF = defOf(BACKGROUND_COMMAND_TOOL);
/** The same with machine and cwd, where a plain chat's agent tool takes machine (the remote-agents plan's c-tools). */
const BACKGROUND_MACHINE_DEF = defOf(BACKGROUND_COMMAND_MACHINE_TOOL);
/** A sub-agent that only reads runs its graph task's check in a copy of the folder (agent/run-check.js, x20). */
const RUN_CHECK_DEF = defOf(RUN_CHECK_TOOL);
/**
 * Coming back to the chat later (agent/come-back.js), as the loop's agent does (x50): it stands in for the agent's own
 * timers, which end with its process (Claude Code's CronCreate and ScheduleWakeup are off beside it, acp/toolset.js
 * `CLAUDE_OWN_WAKES`).
 */
const COME_BACK_DEF = defOf(COME_BACK_TOOL);
/** A secret asked of the person on the chat's card (agent/secret-tool.js, t-secret-card), as the loop's agent asks one. */
const SECRET_DEF = defOf(SECRET_OWN_TOOL);
/** The skill tool (HarnessV4_Skills_Plan S1-1), as the loop's is: the session's words name it. */
const SKILL_DEF = defOf(SKILL_TOOL);
/**
 * The language server's tool, as the loop's is (the owner's LSP of 11-04; k14, the parity contract's TL-07): what the
 * server that serves a file knows of it — definitions, references, a file's problems — asked inside the agent's folder.
 */
const LSP_DEF = defOf(CODER_LSP_TOOL);
/** A call to it where the session was given none. */
const LSP_OFF = "Not run: this session is given no language server tool.";
/** A call to it after the developer switched it off, in a session given it. */
const LSP_SWITCHED_OFF = "Not run: the developer switched the lsp tool off for this chat. Use grep and read instead.";
/** A call to it where the chat's settings could not be read: nothing says which servers it has, nor its switch. */
const LSP_UNREAD = "Not run: Filament could not read this chat's settings now. Use grep and read instead.";
/** A call of any of Filament's tools where the chat's settings could not be read (core/redact.js). */
export { SETTINGS_UNREAD };
/** The crafter's tool, in a crafter chat alone (agent/craft-tool.js): its first message names it. */
const CRAFT_DEF = defOf(CRAFT_TOOL);
/**
 * Filament's own tools a fork that weighs the person's note aside may call (the forked steer for coding agents, k16):
 * those that only read — memory's searches and loads, recall, the chat's skills, the visual guide.
 */
const WEIGH_READS = new Set([...["search", "grep", "load", "sessions"].map((n) => `filament_memory_${n}`), RECALL_DEF.name, SKILL_DEF.name, VISUAL_GUIDE_DEF.name]);
/**
 * Why a fork that weighs the person's note aside may not call one of Filament's tools, in the words the loop's fork is
 * answered (FORK_REFUSALS, WEIGH_REFUSALS: the checklist is the loop's plan), else that it only reads; null for a tool
 * that only reads (`WEIGH_READS`). Filament's hands among the rest: the fork reads with its agent's own tools.
 * @param {string} name
 */
export const weighingRefusal = (name) => (WEIGH_READS.has(name) ? null : (/** @type {Record<string, string>} */ (WEIGH_REFUSALS)[name] ?? /** @type {Record<string, string>} */ (FORK_REFUSALS)[name === CHECKLIST_DEF.name ? "plan" : name] ?? WEIGH_REFUSAL));
/**
 * Memory's tools in the order a coding agent's list gives them (the owner's tool plan of 11-08): the reads, then the
 * writes. The loop's requests keep their own order.
 */
const MEMORY_ORDER = ["search", "grep", "load", "sessions", "remember", "correct", "confirm", "close", "forget"].map((n) => `filament_memory_${n}`);
/** @template {{ name: string }} T @param {readonly T[]} defs @returns {T[]} */
const memoryOrdered = (defs) => [...defs].sort((a, b) => MEMORY_ORDER.indexOf(a.name) - MEMORY_ORDER.indexOf(b.name));
/**
 * Every Filament tool a coding agent's session may be offered, as this build defines it, in the order a session's list
 * gives them (`list`): the graph's and the checklist, the chat's recall, the language server's, the wait and the envelopes, a command
 * in the background, a reviewer's run of its task's check, the skill, memory's, a report, then the visuals, the
 * artifact, the Space, the thread and flow tools, the browser and the crafter's tool. What a coding agent's print reads (agent/prefix.js
 * `agentPrint`), so a release that changed none of them moves nothing. A launch's agent tool is the offer's, not the
 * build's.
 */
export const buildAgentTools = () => [
  TASKS_DEF,
  CHECKLIST_DEF,
  RECALL_DEF,
  LSP_DEF,
  CODER_WAIT_DEF,
  ENVELOPE_DEF,
  ENVELOPE_SUB_DEF,
  BACKGROUND_DEF,
  BACKGROUND_MACHINE_DEF,
  RUN_CHECK_DEF,
  COME_BACK_DEF,
  SKILL_DEF,
  ...memoryOrdered(memoryToolDefs("anthropic")).map((t) => defOf(t)),
  REPORT_DEF,
  VISUAL_GUIDE_DEF,
  SHOW_VISUAL_DEF,
  ARTIFACT_DEF,
  SPACE_DEF,
  THREAD_DEF,
  THREAD_MACHINE_DEF,
  FLOW_DEF,
  BROWSER_DEF,
  CRAFT_DEF,
];
/**
 * Filament's core set (s6 g-shape): the tools its working rules ask of an agent before it knows it needs them — the
 * graph and the checklist, the chat's recall, its sub-agents, the wait and the mailbox, a command
 * in the background, a skill, memory's search, a sub-agent's report, its question to its lead and its task's check, a
 * served question to the person, the
 * crafter's own tool — and the door to every other (core/mcp-door.js). Declared whole as a session opens for every
 * agent (core/tool-shape.js), each marked to load up front (`loadsWhole`); the rest of Filament's — a come-back and
 * memory's keeping among them, which a turn reaches for at its end — may go behind the door where an agent's budget
 * holds no more. Within `CORE_SHARE` of every probed budget, with a dozen saved agents, which a test holds.
 */
export const CORE_TOOLS = Object.freeze([TASKS_DEF.name, CHECKLIST_DEF.name, RECALL_DEF.name, AGENT_TOOL.name, CODER_WAIT_DEF.name, ENVELOPE_DEF.name, BACKGROUND_DEF.name, RUN_CHECK_DEF.name, SKILL_DEF.name, "filament_memory_search", REPORT_DEF.name, ASK_OWN_DEF.name, CRAFT_DEF.name, MCP_DOOR]);
/** A call to the skill tool where the chat offers none now. */
const SKILLS_OFF = "Not run: this chat offers no skills now (Settings › Instructions, or a plugin turned on).";
/** A call to memory's tools in a chat Memory settings leave out (D4 of 11-01). */
const MEMORY_LEFT_OUT = "Not run: this chat is left out of memory (Memory settings), and so are memory's tools.";
/** Whether a chat's skills give its agent the skill tool: one on, or one in the Library to find. @param {{ skills: readonly unknown[], library?: readonly unknown[] } | null | undefined} set */
const hasSkills = (set) => !!set && set.skills.length + (set.library?.length ?? 0) > 0;
/** A call to the browser in a chat that drives none now. */
const BROWSER_OFF = "Not run: this chat drives no browser now (its Tools, Drive a browser).";
/** A call to the browser after the person switched it off, in a session given it before. */
const BROWSER_SWITCHED_OFF = "Not run: the person switched the browser off for this chat. Carry on without it.";
/** The tools that go to the agent's turn: a plain chat's agent tool, its wait and its envelope. */
const TURN_NAMES = new Set(/** @type {string[]} */ ([AGENT_TOOL.name, CODER_WAIT_TOOL.name, ENVELOPE_TOOL.name]));

/**
 * @param {{ memory: any, memoryToolsOn: () => boolean, graphs: () => any,
 *   turns: { get: (chainId: string | null) => import("./agent-inbox.js").AgentTurn | null },
 *   subagents: () => { offer: (chainId: string, o?: { meta?: boolean }) => import("./agent/tools.js").LaunchOffer, asks: (chainId: string, o?: { meta?: boolean }) => import("./agent/tools.js").Askable[], checkedProblem?: (chainId: string, commands: readonly string[]) => string | null, subLetter?: (id: string, input: any) => { ok: boolean, text: string, sent?: import("./agent/subagents.js").LetterSent }, checksOf?: (id: string) => string[], runCheck?: (id: string, o?: { signal?: AbortSignal | null }) => Promise<{ ok: true, text: string } | { ok: false, error: string }> } | null,
 *   machines?: import("../services/machines/index.js").Machines | null,
 *   artifacts?: import("../services/artifacts.js").ArtifactStore | null, port?: () => number, maxBytes?: () => number,
 *   space?: SpaceDeps | null, thread?: ThreadDeps | null, flow?: FlowDeps | null,
 *   browsers?: () => ReturnType<typeof import("./browser/registry.js").createBrowsers> | null, browserOn?: (chainId: string) => boolean,
 *   comeBackOn?: ((chainId: string) => boolean) | null,
 *   secrets?: { asks: () => import("./secret-asks.js").SecretAsks | null, on: (chainId: string) => boolean } | null,
 *   commands?: ReturnType<typeof import("./agent/commands.js").createBackgroundCommands> | null,
 *   skills?: ((chain: string, upstream: string, cwd: string) => { skills: import("./agent/skills.js").Skill[], plugins: import("./agent/skills.js").PluginSet[], library?: import("./agent/skills.js").LibrarySkill[] } | null) | null,
 *   craft?: import("./agent/craft-tool.js").CraftDeps | null,
 *   dismiss?: ((chainId: string, ids: readonly unknown[]) => { dismissed: string[], unknown: string[] }) | null,
 *   tails?: ReturnType<typeof import("./agent/tool-tail.js").createToolTails> | null,
 *   lsp?: { pool: () => { server: (spec: import("../adapters/lsp/client.js").LspSpec, root: string) => Promise<import("../adapters/lsp/pool.js").LspAsk> } | null, at: (chainId: string) => { on: boolean, servers: readonly import("../adapters/lsp/servers.js").LspEntry[] } | null } | null,
 *   redactOf?: ((chainId: string) => ((text: string) => string) | null) | null,
 *   metaToolsOff?: ((chainId: string) => { name?: string, toolsOff: readonly string[] } | null) | null }} deps
 *   `memoryToolsOn`: whether memory's tools are offered now. `graphs`: the sessions' graph runner, read at each call
 *   (it is built after the bridges). `turns`: the sessions whose coding agent's turn holds a door into the registry now
 *   (agent-inbox.js). `subagents`: the registry, read at each call as the runner is — what a session offers its agent of Filament's sub-agents, whom it may ask, a
 *   worker's question to its lead, its word on a graph task's report's checked (TG2-D63), and a sub-agent's letter.
 *   `machines`: the machines
 *   this Filament is paired with, read at each list — where it keeps one for its agents, the agent tool takes
 *   `machine` (the remote-agents plan's s-tools), and so does background_command (c-tools). `artifacts`: the
 *   artifacts' store (HarnessV4_Artifacts_Plan E18), with the port Filament listens on now, which an address names, and
 *   the most a folder published by its path may hold. `space`: the projects' Spaces, each chat's found by its chain.
 *   `flow`: the flows
 *   beside the chats, which a harness chat's own agent designs (`ctx.flow`). `thread`: the threads, which a harness
 *   chat's own agent starts (`ctx.thread`, app/threads.js). `browsers`: the chats' browsers, read at
 *   each call (made after the tools), which a chat's agents drive (`ctx.browser`, AT-D7); `browserOn`, whether its
 *   switch is on now — a session given the browser keeps it listed until it opens again, and each call asks.
 *   `comeBackOn`: whether a chat's come_back switch (`loop.tools.come_back`) is on now, which a harness chat's own
 *   agent's come_back reads at each call (x50); none where it is not given. `secrets`: where a secret the same agent asks
 *   the person for goes (app/secret-asks.js, read at each call: it is built after the tools), and whether its chat's
 *   switch (`loop.tools.secret`) is on now.
 *   `commands`: the background commands of the sessions given the envelope tool (HarnessV4_Background_Plan E34), and
 *   of sub-agents (h1).
 *   `skills`: a chat's skills for the agent of an upstream — the chat's folders and its plugins on, less the agent's
 *   own folders — read at each call (HarnessV4_Skills_Plan S1-1). `craft`: the crafter chats, whose agent alone has the
 *   craft tool (agent/craft-tool.js). `dismiss`: a chat's Still open (agent/still-open.js), whose lines its agent's
 *   envelope dismisses. `tails`: what a chat's turn owes its agent at the end of its next answer from Filament, and a
 *   sub-agent's turn its own (agent/tool-tail.js): an agent that takes none of Filament's words while it works hears
 *   what comes mid-turn there, taken by Filament's server as each answer goes (`tail`).
 *   `lsp`: the language servers kept warm (adapters/lsp/pool.js), and a chat as its document says it now: whether its
 *   switch (`loop.tools.lsp`) is on, and its servers, its own and its plugins' — none where the document cannot be read.
 *   `redactOf`: what a chat's privacy settings redact (`privacy.redact`, k15), read at each call; it throws where they
 *   cannot be read.
 * @returns {import("../core/ports.js").AgentTools}
 */
export function createAgentTools({ memory, memoryToolsOn, graphs, turns, subagents, machines = null, artifacts = null, port = () => 0, maxBytes = () => 0, space = null, thread = null, flow = null, browsers = () => null, browserOn = () => true, comeBackOn = null, secrets = null, commands = null, skills = null, craft = null, dismiss = null, tails = null, lsp = null, redactOf = null, metaToolsOff = null }) {
  const memoryOn = () => !!memory && memoryToolsOn();
  /**
   * Where a call to the Space stands, or null where the chat has none: a chat of no project (`spaceProjectOf`), or an
   * agent whose card goes without it (`space: false`, SA2). The list leaves it out while the switch is off too; a call
   * made after is told so in words. A helper of the chat writes as one. The other chats are named as the chat's agent
   * may read them (core/space.js `readerNames`).
   * @param {AgentToolCtx} ctx @returns {import("./agent/space.js").SpaceAt | null}
   */
  const spaceAt = (ctx) => {
    const chain = ctx.chain;
    const project = chain && space && ctx.space !== false ? spaceProjectOf(space, chain) : null;
    if (!chain || !space || !project) return null;
    // A helper by its card's name, as the loop names one (found by the Hunter on S5c: every helper was "a helper").
    return { store: space.store, project, chain, name: ctx.by ? String(ctx.by.name || "a helper") : null, ...readerNames(space, chain), on: () => space.on(chain), fed: space.fed, connection: space.connection, modelOf: space.modelOf, cwdOf: space.cwdOf, sending: space.sending, dashboards: space.dashboards ?? null, lanes: space.lanes ?? null, routines: space.routines ?? null, runOf: space.runOf, chatsOf: space.chatsOf, guidance: space.guidance ?? null, placeIn: space.placeIn, toolReads: space.toolReads };
  };
  /**
   * Where a call to start a thread stands, or null where the chat starts none: the session was not given the tool (a
   * worker, a helper, no harness chat), or the chat starts none. @param {AgentToolCtx} ctx
   */
  const threadAt = (ctx) => (ctx.thread ? threadAtOf(thread, ctx.chain) : null);
  /**
   * Where a call to draw a flow stands, or null where the chat draws none: as for the thread tool (OA3). @param {AgentToolCtx} ctx
   */
  const flowAt = (ctx) => (ctx.flow ? flowAtOf(flow, ctx.chain) : null);
  /**
   * Whether a chat is another machine's agents' (`meta.agentDevice`, sessions.js): what this Filament keeps for its own
   * agents is the person's, never theirs. A meta that cannot be read is read as theirs (the xf-words2 hunt's).
   * @param {string} chain
   */
  const agentsChat = (chain) => {
    try {
      return typeof memory?.archive?.metaOf?.(chain, ["agentDevice"])?.agentDevice === "string";
    } catch {
      return true;
    }
  };
  /**
   * Whether this Filament keeps a machine for a call's agent: a plain chat's, never another machine's
   * agents' chat. Its thread takes `machine` there wherever it has the thread tool (rt2a), as the loop's does; its agent
   * tool and its background_command where it is given the agent tool (`machinesFor`). The store is read at each ask:
   * once for a list. @param {AgentToolCtx} ctx
   */
  const machineKept = (ctx) => !!ctx.chain && !agentsChat(ctx.chain) && keepsAgentsMachine(machines);
  /** Whether a call's agent tool and background_command take `machine` (s-tools, c-tools). @param {AgentToolCtx} ctx */
  const machinesFor = (ctx) => !!ctx.launch && machineKept(ctx);
  /**
   * A plain chat's agent tool as its session offers it now, or null for a call given none — with `machine` where `kept`
   * (`machinesFor`). @param {AgentToolCtx} ctx @param {boolean} kept
   */
  const launchTool = (ctx, kept) => {
    const offer = ctx.launch && ctx.chain ? subagents()?.offer(ctx.chain, { meta: false }) : null;
    return offer ? coderAgentToolFor({ ...offer, held: ctx.held === true, ...(kept ? { machines: true } : {}) }) : null;
  };
  /**
   * Whether a call stands where a command's end has a turn to reach: a session given the envelope tool (BG-D1), or a
   * sub-agent's, whose run hears the ends of its own and stays open until they came (h1, the owner's of 11-08).
   * @param {AgentToolCtx} ctx
   */
  const runsCommands = (ctx) => !!commands && !!ctx.chain && (!!ctx.launch || !!ctx.by);
  /**
   * Whether a call is a sub-agent's of a session, which writes the agent that launched it with its envelope tool and
   * answers that agent's letters (app/letters.js, the owner's of 11-04) — a launch's envelope is its
   * turn's. @param {AgentToolCtx} ctx
   */
  const writesLead = (ctx) => !!ctx.by && !!ctx.chain && !ctx.launch;
  /**
   * Whether a call's agent comes back to its chat later (x50): a harness chat's own agent — offered the agent tool, no
   * sub-agent — never in a chat of another machine's agents. Listed so whatever the chat's switch
   * (`loop.tools.come_back`) says, as the browser is: a session reads its tools once as it opens, so each call asks the
   * switch instead (`COME_BACK_SWITCHED_OFF`). None where no switch is given to ask. @param {AgentToolCtx} ctx
   */
  const comesBack = (ctx) => !!comeBackOn && !!ctx.launch && !ctx.by && !!ctx.chain && !agentsChat(ctx.chain);
  /**
   * Whether a call's agent asks the person for a secret on its chat's card (t-secret-card): the same agent that comes
   * back to its chat, listed so whatever the chat's switch says, which each call asks. @param {AgentToolCtx} ctx
   */
  const asksSecrets = (ctx) => !!secrets && !!ctx.launch && !ctx.by && !!ctx.chain && !agentsChat(ctx.chain);
  /** The cards those secrets wait on, each chat's waited on again by its number. */
  const heldSecrets = secrets
    ? createHeldAsks({
        kind: {
          tool: SECRET,
          noun: "card",
          read: secretOwnOf,
          open: (q, c) => secrets?.asks()?.card(q, { chain: c.chain, turn: c.turn ?? null, agent: "", own: c.upstream || null, fenced: !!c.fenced }) ?? { ok: false, error: SECRET_OFF },
          said: secretSaid,
        },
      })
    : null;
  /** Whether a call's agent is a sub-agent that only reads and holds its graph task's check (x20, run_check). @param {AgentToolCtx} ctx */
  const holdsCheck = (ctx) => !!ctx.by && (subagents()?.checksOf?.(ctx.by.id)?.length ?? 0) > 0;
  /**
   * Whether a call's agent keeps the chat's checklist (the owner's tool plan of 11-08): the chat's own agent, in a chat of Filament's, where the session has the task graph whose words send a short job to it. A sub-agent,
   * a graph task's or a worker is never offered it, as the loop's are not plan: its list would stand over the one of the
   * agent that launched it. Nor is an outside client's agent, whose own todo list its client draws and mirrors, nor one
   * whose person switched the loop's plan off (`checklist: false`, k13), as the loop then has no plan.
   * @param {AgentToolCtx} ctx
   */
  const keepsChecklist = (ctx) => ctx.graph && !!ctx.chain && !ctx.by && !ctx.report && ctx.checklist !== false;
  /**
   * Whether a call's agent asks the language server (k14, TL-07): a harness chat's own agent or a sub-agent —
   * each in the folder it works in —, as the loop's agents all are, a server or none. Listed whatever the chat's switch
   * (`loop.tools.lsp`) says, as come_back is: a session reads its tools once as it opens, so each call asks the switch,
   * and its flip opens no session again. @param {AgentToolCtx} ctx
   */
  const asksLsp = (ctx) => !!lsp && !!ctx.chain && !!ctx.cwd && (!!ctx.launch || !!ctx.by);
  /** The chat's skills for the agent a call comes from, or null where the session was given none. @param {AgentToolCtx} ctx */
  const skillsAt = (ctx) => (ctx.skills && ctx.chain && skills ? skills(ctx.chain, ctx.upstream, ctx.cwd) : null);
  /**
   * Whether a call's agent is served Filament's ask (SS-08): a harness chat's own agent whose program has no question
   * tool of its own (`ask`, catalogues.js `agentServedAsk`), as the loop's main agent asks — never a sub-agent or a
   * worker, whose questions go to the agent that launched them. @param {AgentToolCtx} ctx
   */
  const servesAsk = (ctx) => ctx.ask === true && !!ctx.chain && !ctx.by && !ctx.report;
  /** The questions served asks put to the person, each chat's waited on again by its number. */
  const heldAsks = createHeldAsks();
  /** @type {import("../core/ports.js").AgentTools} */
  const tools = {
    memoryOn,
    list: (ctx) => {
      const threadOn = !!threadAt(ctx)?.on?.();
      // The store read once for the list: for the agent tool's and background_command's machine, and the thread's.
      const here = (!!ctx.launch || threadOn) && machineKept(ctx);
      const kept = !!ctx.launch && here;
      const launch = launchTool(ctx, kept);
      // The order of the owner's tool plan of 11-08: the most used first, each family together, reads before writes; then
      // the rest. A client's list is fixed for its session, so the order moves no cache.
      return [
        ...(ctx.graph && ctx.chain ? [TASKS_DEF] : []),
        ...(keepsChecklist(ctx) ? [CHECKLIST_DEF] : []),
        // The chat's record, or what Filament kept whole of the session's answers, which a pointer reads back from.
        ...((ctx.chain && memory?.archive) || (ctx.results && memory?.results) ? [RECALL_DEF] : []),
        ...(asksLsp(ctx) ? [LSP_DEF] : []),
        ...(launch ? [defOf(launch), CODER_WAIT_DEF, ENVELOPE_DEF] : []),
        ...(writesLead(ctx) ? [ENVELOPE_SUB_DEF] : []),
        ...(runsCommands(ctx) ? [kept ? BACKGROUND_MACHINE_DEF : BACKGROUND_DEF] : []),
        ...(holdsCheck(ctx) ? [RUN_CHECK_DEF] : []),
        ...(comesBack(ctx) ? [COME_BACK_DEF] : []),
        ...(asksSecrets(ctx) ? [SECRET_DEF] : []),
        ...(hasSkills(skillsAt(ctx)) ? [SKILL_DEF] : []),
        // Memory's, while its tools are on: never for a chat Memory settings leave out (`leftOut`).
        ...(memoryOn() && !ctx.leftOut ? memoryOrdered(agentMemoryMcpTools(memory)) : []),
        ...(ctx.report ? [REPORT_DEF] : []),
        ...(servesAsk(ctx) ? [ASK_OWN_DEF] : []),
        ...(ctx.visuals ? [VISUAL_GUIDE_DEF, SHOW_VISUAL_DEF] : []),
        ...(ctx.artifacts && artifacts ? [ARTIFACT_DEF] : []),
        ...(spaceAt(ctx)?.on?.() ? [SPACE_DEF] : []),
        ...(threadOn ? [here ? THREAD_MACHINE_DEF : THREAD_DEF] : []),
        ...(flowAt(ctx)?.on?.() ? [FLOW_DEF] : []),
        ...(ctx.browser && ctx.chain && browsers() ? [BROWSER_DEF] : []),
        ...(craftAtOf(craft, ctx.chain) ? [CRAFT_DEF] : []),
      ];
    },
    has: (name) =>
      isMemoryTool(name) || name === TASKS_DEF.name || name === CHECKLIST_DEF.name || name === REPORT_DEF.name || name === ASK_OWN_DEF.name || name === VISUAL_GUIDE_DEF.name || name === SHOW_VISUAL_DEF.name || name === ARTIFACT_DEF.name || name === SPACE_DEF.name || name === THREAD_DEF.name || name === FLOW_DEF.name || name === BROWSER_DEF.name || name === BACKGROUND_DEF.name || name === RUN_CHECK_DEF.name || name === COME_BACK_DEF.name || name === SECRET_DEF.name || name === SKILL_DEF.name || name === CRAFT_DEF.name || name === LSP_DEF.name || TURN_NAMES.has(name),
    async call(name, args, ctx) {
      // Cache-safe call-time enforcement of an active orchestrator's `toolsOff` for coding-agent chats: tools stay
      // listed on the session so switching orchestrators never reopens the session, and calls in disabled groups are
      // refused in words here.
      const metaOff = !ctx.by && ctx.chain ? metaToolsOff?.(ctx.chain) : null;
      if (metaOff?.toolsOff?.length) {
        const off = metaOff.toolsOff;
        const blocked =
          (off.includes("visuals") && (name === VISUAL_GUIDE_DEF.name || name === SHOW_VISUAL_DEF.name || name === ARTIFACT_DEF.name)) ||
          (off.includes("browser") && name === BROWSER_DEF.name) ||
          (off.includes("space") && name === SPACE_DEF.name) ||
          (off.includes("shell") && name === BACKGROUND_DEF.name);
        if (blocked) return { text: `Not run: ${metaOff.name || "this orchestrator"} goes without this tool; the developer switched it off on its card. Carry on without it.`, isError: true };
      }
      // A turn's card in force, a sub-agent's own among them, as the call comes (core/tools-off.js `toolCardOff`): its
      // background commands and its check are its shell's (the review of 12-07).
      const cardOff = ctx.cardOff?.() ?? null;
      if (toolCardOff(cardOff, name)) return { text: String(cardOff?.words), isError: true };
      if (asksGuide(name, args)) {
        const tool = tools.list(ctx).find((t) => t.name === name);
        if (!tool) return { text: `Not run: ${name} is not available in this session.`, isError: true };
        const guide = toolGuide(name, { coder: true, machines: !!tool.inputSchema.properties?.machine });
        if (guide) return { text: guide };
      }
      if (isRecallTool(name)) {
        // A pointer reads back what Filament kept whole for the session (s6 g-results) before the chat's record, a part at
        // a time within what the agent's program hands its model whole.
        const results = ctx.results && memory?.results ? memory.results : null;
        if (!results && (!ctx.chain || !memory?.archive)) return { text: "Not run: recall reads a chat's own record, and this call stands in no chat.", isError: true };
        return { text: await recallAsync(memory?.archive ?? null, ctx.chain ?? null, args || {}, { results, key: ctx.results ?? null, partBytes: ctx.resultBytes ?? null }) };
      }
      if (isMemoryTool(name)) {
        if (ctx.leftOut) return { text: MEMORY_LEFT_OUT, isError: true };
        if (!memoryOn()) return { text: "Not run: memory's tools are off in Filament now.", isError: true };
        return { text: await callAgentMemoryTool(memory, name, args, { cwd: ctx.cwd, upstream: ctx.upstream, chain: ctx.chain, turn: ctx.turn, confined: !!ctx.confined, helper: !!ctx.by }) };
      }
      // The report reaches the run it ends — the latest when it gives several — as the loop's sub-agent's does; one
      // that does not read is the call's error, in its words.
      if (name === REPORT_DEF.name) {
        if (!ctx.report) return { text: "Not run: this session works on no task of the graph's.", isError: true };
        const r = readReport(args);
        if (!r.ok) return { text: r.error, isError: true };
        // Its checked is vetted as the loop's is (HarnessV3-TaskGraph-v2 TG2-D63), by the session the call is for.
        const refused = r.report.checked && ctx.chain ? (subagents()?.checkedProblem?.(ctx.chain, r.report.checked) ?? null) : null;
        if (refused) return { text: refused, isError: true };
        if (!ctx.emit) return { text: "Not run: your task's run has ended, so there is nothing to report to.", isError: true };
        ctx.emit({ type: "task-report", report: r.report });
        return { text: REPORT_IN };
      }
      // The chat's checklist (the owner's tool plan of 11-08): drawn on the running turn as the loop's plan is, the Todo
      // card and the status panel's Progress — and on the chat's task graph as the loop's is (HarnessV3-TaskGraph-v2
      // V2-5; the nudge map of 11-10, c-mirror): its items are tasks of the agent's own — or, while a task it added to its
      // graph runs, that task's steps (the owner's of 11-11) —, and a tick answers as the loop's does.
      if (name === CHECKLIST_DEF.name) {
        if (!keepsChecklist(ctx)) return { text: ctx.by || ctx.report ? "Not run: a sub-agent keeps no checklist; the agent that launched you keeps the chat's." : ctx.checklist === false && ctx.graph ? "Not run: the developer switched the checklist off for this session." : "Not run: this session keeps no checklist of Filament's; use your own todo list.", isError: true };
        const c = checklistOf(args);
        if (!c.ok) return { text: c.error, isError: true };
        if (!ctx.emit) return { text: "Not run: no turn of the person's runs in this session now, so there is no chat to show it in.", isError: true };
        const runner = graphs();
        // A list that names its task (`task`) is refused before anything is drawn where it names none of the agent's own
        // at work.
        const refused = c.task ? (runner ? runner.stepsRefusal(/** @type {string} */ (ctx.chain), c.task) : stepsRefused()) : null;
        if (refused) return { text: refused, isError: true };
        ctx.emit({ type: "plan", items: c.items });
        // A coding agent's list (`solo`), as its tasks calls are: its tick offers only what its tasks tool takes.
        const onGraph = runner ? runner.plan(/** @type {string} */ (ctx.chain), c.items, { cwd: ctx.cwd || null, solo: true, ...(c.task ? { task: c.task } : {}) }) : null;
        if (onGraph?.changed && onGraph.view) ctx.emit({ type: "graph", graph: onGraph.view });
        // What the folder changed while the tasks it ended ran (E41 P2 case 11), once git has read it.
        const changed = onGraph?.more ? await onGraph.more : "";
        return { text: [onGraph?.text ? `${c.text} ${onGraph.text}` : c.text, changed].filter(Boolean).join("\n") };
      }
      // A question to the person from an agent whose program has none of its own (SS-08): on the turn's card, as its own
      // would be, the call holding within the agent's patience — the next call names the question to
      // go on waiting.
      if (name === ASK_OWN_DEF.name) {
        if (!servesAsk(ctx)) return { text: "Not run: Filament's ask is not served in this session; ask in your answer, or as your own client's tools let you.", isError: true };
        return heldAsks.call(args, { chain: ctx.chain ?? null, withinMs: heldFor(ctx.patienceMs ?? MCP_PATIENCE_MS), signal: ctx.signal ?? null, askPerson: ctx.askPerson ?? null, callOf: ctx.callOf ?? null, tell: ctx.tell ?? null });
      }
      // A secret asked of the person (t-secret-card): on the turn's card as Filament's ask is, the call holding within the
      // agent's patience — what they type goes where Filament found it belongs, and the agent hears only how it went.
      if (name === SECRET_DEF.name) {
        if (!asksSecrets(ctx) || !heldSecrets || !ctx.chain) return { text: SECRET_OFF, isError: true };
        if (!secrets?.on(ctx.chain)) return { text: SECRET_SWITCHED_OFF, isError: true };
        // A Not now holds for the turn's run, which every turn has (`run`), memory's row of it or not.
        return heldSecrets.call(args, { chain: ctx.chain, turn: ctx.run ?? ctx.turn ?? null, upstream: ctx.upstream, fenced: ctx.fenced === true, withinMs: heldFor(ctx.patienceMs ?? MCP_PATIENCE_MS), signal: ctx.signal ?? null, askPerson: ctx.askPerson ?? null, callOf: ctx.callOf ?? null, tell: ctx.tell ?? null });
      }
      // A visual (HarnessV4_Visuals_Plan E16): kept on the turn the call is filed on — a helper no turn launched keeps
      // it on its session (VS-D48), and so does the chat's own agent in a turn memory keeps no row of (`rowless`: one it
      // leaves out for a reason of its own, or whose situate or prepare failed), while that turn runs to draw it — under
      // the id and round of the agent's own call it came in, found by its name (Claude's, Codex's and Cursor's alike), as
      // the loop's is kept under its call's — an id of Filament's where no call of the agent's is found — and announced
      // on the turn's events.
      if (name === VISUAL_GUIDE_DEF.name) {
        const r = visualGuide(args);
        return r.ok ? { text: r.text } : { text: r.error, isError: true };
      }
      if (name === SHOW_VISUAL_DEF.name) {
        if (!ctx.visuals) return { text: VISUALS_OFF, isError: true };
        const home = visualHome(memory?.archive, { turn: Number(ctx.turn) || null, chain: ctx.chain ?? null, by: ctx.by ?? null, rowless: !!ctx.rowless && !!ctx.emit });
        if (!home) return { text: "Not shown: no turn of the developer's runs in this session now, so there is no chat to draw in.", isError: true };
        const own = ctx.callOf ? await ctx.callOf(SHOW_VISUAL_DEF.name) : null;
        const at = { id: own?.id ?? `v${randomBytes(6).toString("hex")}`, round: own?.round ?? null };
        const r = showVisual(args, at, home);
        if (!r.ok) return { text: r.error, isError: true };
        ctx.emit?.(visualEvent(at, r));
        return { text: r.text };
      }
      // An artifact (HarnessV4_Artifacts_Plan E18): its versions are read and published as the session's — or, for a
      // helper of the session, as that helper's (AF-D5) — a folder from inside the agent's folder or the ones its chat
      // adds; a version it publishes is said on the turn's events, under the id and round of the agent's own call where
      // it is found, as a visual is.
      if (name === ARTIFACT_DEF.name) {
        if (!ctx.artifacts || !ctx.chain || !artifacts) return { text: ARTIFACTS_OFF, isError: true };
        const at = {
          who: ctx.by ? `${ctx.chain}/${ctx.by.id}` : ctx.chain,
          by: { chain: ctx.chain, model: ctx.model || ctx.upstream, folder: ctx.cwd, helper: ctx.by?.id ?? null, ...(ctx.by ? { exchange: ctx.by.exchange } : {}) },
          within: [ctx.cwd, ...(ctx.dirs || [])],
          port: port(),
          maxBytes: maxBytes(),
        };
        // A publish names the agent's own call, which its chat finds the card by when it is read again (AF-D38).
        const publishing = String(args?.action ?? "").trim().toLowerCase() === "publish";
        const own = publishing && ctx.callOf ? await ctx.callOf(ARTIFACT_DEF.name) : null;
        // What its page names from the library hosts is fetched first, for the version to keep (vendor on publish); the
        // turn's stop ends the fetching, and a publish stopped so is not made.
        const pinned = publishing ? await pinnedFor(args, at, artifacts, ctx.signal || null) : null;
        if (pinned && ctx.signal?.aborted) return { text: PIN_STOPPED, isError: true };
        const r = artifactCall(args, { ...at, pinned }, artifacts, own?.id ?? null);
        if (!r.ok) return { text: r.error, isError: true };
        if (r.event && ctx.emit) ctx.emit({ ...r.event, ...(own ? { id: own.id, round: own.round } : {}) });
        return { text: r.text };
      }
      // The project's Space (proposal_ux §4.14): read and written as the chat's, a helper's line as that helper's. A
      // dashboard's button pressed (HarnessV4_AgentsSpace_Plan SA-D4) is judged by the session's switch as its command
      // would be — the permission card where it asks, with the button's words — as the browser's calls are.
      if (name === SPACE_DEF.name) {
        const at = spaceAt(ctx);
        if (!at) return { text: spaceOffFor(ctx.space !== false ? space : null, ctx.chain), isError: true };
        const permit = ctx.permit ?? null;
        /** @param {{ name: string, input: any }} call */
        const judge = async (call) => {
          if (!permit) return { ok: /** @type {const} */ (false), error: "no turn of this chat runs now to judge the press" };
          try {
            const p = call.input?.press;
            // An app's tool (the owner's of 11-05) by its own words.
            await permit([call], p?.tool ? `run the tool “${p.label}” of ${p.dashboard}` : `press “${p?.label || "a button"}” on ${p?.dashboard || "a dashboard"}`, { signal: ctx.signal ?? null });
            return { ok: /** @type {const} */ (true) };
          } catch (/** @type {any} */ e) {
            return { ok: /** @type {const} */ (false), error: String(e?.message || e) };
          }
        };
        const r = await spaceRun(args, { ...at, judge, signal: ctx.signal || null });
        if (!r.ok) return { text: r.error, isError: true };
        // A routine or a watcher it proposed or changed is said under the agent's own call, where Filament finds it, as
        // an artifact's version is: the chat's card switches it on.
        if (r.event && ctx.emit) {
          const own = ctx.callOf ? await ctx.callOf(SPACE_DEF.name) : null;
          ctx.emit({ ...r.event, ...(own ? { id: own.id, round: own.round } : {}) });
        }
        return { text: r.text };
      }
      // A thread (app/threads.js): a linked chat its agent starts, the person asked on the turn's card where it names
      // a folder that is not the chat's own, and held to reading where its turn is (`threadCtxOf`).
      if (name === THREAD_DEF.name) {
        const at = threadAt(ctx);
        if (!at) return { text: THREAD_OFF, isError: true };
        const r = await threadCall(args, at, threadCtxOf(ctx, args));
        return r.ok ? { text: r.text } : { text: r.error, isError: true };
      }
      // A flow beside the chat (HarnessV4_OneAgent_Plan OA3): drawn after /flow, changed, or read — never started.
      if (name === FLOW_DEF.name) {
        const at = flowAt(ctx);
        if (!at) return { text: FLOW_OFF, isError: true };
        const r = await flowCall(args, at);
        return r.ok ? { text: r.text } : { text: r.error, isError: true };
      }
      // A skill (HarnessV4_Skills_Plan S1-1): loaded, or looked in, from the chat's skills as they stand at the call.
      if (name === SKILL_DEF.name) {
        const set = skillsAt(ctx);
        if (!set || !hasSkills(set)) return { text: SKILLS_OFF, isError: true };
        // One of the Library's off here is loaded on demand all the same, turning nothing on (the owner's of 11-07).
        const got = skillAnswer(set.skills, args, set.plugins || null, set.library || []);
        return got.ok ? { text: got.text } : { text: got.text, isError: true };
      }
      // What the language server that serves a file knows of it (agent/lsp-tool.js), as the loop's lsp asks it: inside the
      // folder the agent works in, judged by the session's switch as a read is — read rules that refuse its file refuse it,
      // and one that asks asks on the card —, its words, an error's too, redacted as every answer is (`redactOf` below).
      // In another machine's agents' chat without Full control, but under Auto, its answer leaves out places in a
      // repository's own .git or a credentials folder, as their search does (`fenced`, t-lsp-fence); the judge refuses a
      // file there (agent-permits.js `readPast`).
      if (name === LSP_DEF.name) {
        const pool = asksLsp(ctx) ? lsp?.pool() : null;
        if (!pool || !lsp || !ctx.chain || !ctx.cwd) return { text: LSP_OFF, isError: true };
        const chat = lsp.at(ctx.chain);
        if (!chat) return { text: LSP_UNREAD, isError: true };
        if (!chat.on) return { text: LSP_SWITCHED_OFF, isError: true };
        if (!ctx.permit) return { text: "Not run: no turn of this chat runs now to judge the call.", isError: true };
        const input = args && typeof args === "object" ? args : {};
        try {
          await ctx.permit([{ name: LSP, input }], `ask the language server: ${lspSubject(input)}`, { signal: ctx.signal ?? null });
        } catch (/** @type {any} */ e) {
          // In the words its model reads where the switch gave them (turn-bridge.js `permitCalls`: Read-only's, TL-17).
          return { text: typeof e?.words === "string" ? e.words : `Not run: ${String(e?.message || e)}.`, isError: true };
        }
        try {
          return { text: await runLsp(input, { root: ctx.cwd, servers: chat.servers, pool, signal: ctx.signal || null, theirs: ctx.fenced === true && ctx.modeNow?.() !== "auto" }) };
        } catch (/** @type {any} */ e) {
          return { text: String(e?.message || e), isError: true };
        }
      }
      // A skill crafted in a crafter chat (agent/craft-tool.js): made, its books added, looked in, written.
      if (name === CRAFT_DEF.name) {
        const at = craftAtOf(craft, ctx.chain);
        if (!at) return { text: CRAFT_OFF, isError: true };
        const r = await craftCall(args, at);
        return r.ok ? { text: r.text } : { text: r.error, isError: true };
      }
      // A long command in the background (HarnessV4_Background_Plan E34): its end comes back to the agent whole.
      if (name === BACKGROUND_DEF.name) {
        if (!commands || !runsCommands(ctx)) return { text: "Not run: this session has no turn of a chat for a command's end to reach.", isError: true };
        // With machine, on another machine (the remote-agents plan's c-tools): where the agent is offered it, the store
        // read for a call that names one alone.
        const there = args?.machine != null && String(args.machine).trim() !== "";
        // Its output redacted before its tail is cut, its end told later too (k15).
        return commands.call(args, { chain: ctx.chain, cwd: ctx.cwd, permit: ctx.permit ?? null, judgeNow: ctx.judgeNow ?? null, modeNow: ctx.modeNow ?? null, askPerson: ctx.askPerson ?? null, rulesAsk: ctx.rulesAsk ?? null, signal: ctx.signal ?? null, machines: there && machinesFor(ctx), agent: ctx.by ? `subagent:${ctx.by.id}` : null, redact: ctx.redact ?? null, env: ctx.env ?? null });
      }
      // Coming back to the chat later (x50): its time kept across a restart, its turn started by Filament as a background
      // command's end starts one.
      if (name === COME_BACK_DEF.name) {
        if (!comesBack(ctx) || !ctx.chain) return { text: COME_BACK_OFF, isError: true };
        if (!comeBackOn?.(ctx.chain)) return { text: COME_BACK_SWITCHED_OFF, isError: true };
        const r = comeBackCall(args, { session: ctx.chain });
        return r.ok ? { text: r.text } : { text: r.error, isError: true };
      }
      // The check of the graph task a sub-agent that only reads looks at, in a copy of the folder (x20).
      if (name === RUN_CHECK_DEF.name) {
        const reg = subagents();
        if (!ctx.by || !reg?.runCheck || !holdsCheck(ctx)) return { text: RUN_CHECK_OFF, isError: true };
        const r = await reg.runCheck(ctx.by.id, { signal: ctx.signal ?? null });
        return r.ok ? { text: r.text } : { text: r.error, isError: true };
      }
      // The chat's browser (AT-D7): the agent's own tab, a sub-agent's in tabs of its own, judged by the chat's switch as
      // the loop's calls are — looking runs, acting is refused in read-only, asks once per site in Edit on the
      // permission card, the person's yes kept for the chat, and runs in Full access; a batch's later step is judged as its own call would be, and a page the rules
      // refuse is not read. A screenshot comes back as a picture.
      if (name === BROWSER_DEF.name) {
        const reg = browsers();
        if (!ctx.browser || !ctx.chain || !reg) return { text: BROWSER_OFF, isError: true };
        // The switch went off since the session was given the tool (the E27 hunt of 10-23): read at each call, as the
        // task graph's is.
        if (!browserOn(ctx.chain)) return { text: BROWSER_SWITCHED_OFF, isError: true };
        if (!ctx.permit || !ctx.judgeNow) return { text: "Not run: no turn of this chat runs now to judge the call.", isError: true };
        const chain = ctx.chain;
        const judgeNow = ctx.judgeNow;
        const seat = ctx.by ? { id: ctx.by.id, name: ctx.by.name || ctx.by.id } : null;
        const mine = reg.forAgent(chain, seat);
        const page = mine.page();
        /** @type {{ asked: boolean }} */
        let yes;
        try {
          yes = await ctx.permit([{ name: BROWSER, input: { ...(args || {}), page } }], `use the browser: ${browserArgWords(args || {})}`, { signal: ctx.signal ?? null });
        } catch (/** @type {any} */ e) {
          const why = String(e?.message || e);
          return { text: /read-only/.test(why) ? BROWSER_READ_ONLY : `Not run: ${why}.`, isError: true };
        }
        const site = actingSite(args || {}, page);
        if (yes.asked && site) mine.allow(site);
        try {
          const got = await reg.call(chain, args || {}, {
            seat,
            // Stop reaches it: the turn's end, or the agent letting go of its call (the E27 hunt of 10-23).
            signal: ctx.signal || null,
            mayAct: (_site, p) => judgeNow([{ name: BROWSER, input: { action: "click", page: p } }]) === "run",
            mayLook: (p) => judgeNow([{ name: BROWSER, input: { action: "snapshot", page: p } }]) !== "refuse",
          });
          return got instanceof MediaResult ? { text: got.text, media: got.media } : { text: String(got) };
        } catch (/** @type {any} */ e) {
          return { text: String(e?.message || e), isError: true };
        }
      }
      // A sub-agent's letter to the agent that launched it, or its answer to that agent's (app/letters.js): nothing
      // reaches it sealed — its lead's letters come whole, at its next step — so there is nothing for it to open.
      if (name === ENVELOPE_TOOL.name && writesLead(ctx)) {
        if (!writesLetter(args)) return { text: 'Not run: nothing reaches a sub-agent sealed — the letters of the agent that launched you come whole, at your next step. To write it, give to: "lead", subject and text.', isError: true };
        const r = subagents()?.subLetter?.(/** @type {{ id: string }} */ (ctx.by).id, args) ?? null;
        if (!r) return { text: "Not sent: this session sends no letters.", isError: true };
        if (r.sent && ctx.emit) {
          const own = ctx.callOf ? await ctx.callOf(ENVELOPE_DEF.name) : null;
          ctx.emit({ type: "letter-sent", letter: r.sent.id, to: r.sent.to, title: r.sent.title, subject: r.sent.subject, reply: r.sent.reply, answer: args?.answer != null && String(args.answer).trim() !== "", ...(own ? { id: own.id } : {}) });
        }
        return r.ok ? { text: r.text } : { text: r.text, isError: true };
      }
      // The chat's agent dismisses lines of what is still open that no longer hold (agent/still-open.js, the owner's of
      // 11-09): kept with the chat, whether a turn runs or not — a call of its own, as the loop takes it.
      if (name === ENVELOPE_TOOL.name && dismisses(args)) {
        if (!ctx.chain || !dismiss) return { text: "Not run: this session has no list of what is still open to dismiss from.", isError: true };
        return { text: dismissAnswer(dismiss(ctx.chain, args.dismiss), otherThanDismiss(args)) };
      }
      if (name !== TASKS_DEF.name && !TURN_NAMES.has(name)) throw Object.assign(new Error(`unknown tool: ${name}`), { code: -32601 });
      // A plain chat given Filament's agent tool: its agent, its wait and its envelope go to its turn.
      if (TURN_NAMES.has(name) && !ctx.launch) return { text: "Not run: this session was given no Filament agent tool.", isError: true };
      const runner = graphs();
      if (name === TASKS_DEF.name) {
        if (!ctx.graph || !ctx.chain || !runner) return { text: "Not run: this session has no task graph.", isError: true };
      }
      // A plain chat's launch and its wait go to its turn while that turn runs.
      if (TURN_NAMES.has(name)) {
        const turn = turns.get(ctx.chain);
        if (!turn)
          return {
            text: "Not run: Filament holds no turn of the developer's for this session now, so there is nothing to launch from or wait in. A report still owed reaches you with the developer's next message.",
            isError: true,
          };
        return turn.call(name, args, { patienceMs: ctx.patienceMs });
      }
      // The call's folder is the coding agent's: what a task it starts changes there is read from git (E41 P2 case 11).
      const r = runner.apply(/** @type {string} */ (ctx.chain), args, { solo: true, cwd: ctx.cwd || null });
      if (!r.ok) return { text: r.error, isError: true };
      if (r.view) ctx.emit?.({ type: "graph", graph: r.view });
      const changed = r.more ? await r.more : "";
      const words = changed ? `${r.text}\n${changed}` : r.text;
      // An image kept behind a task, read (E33), as the browser's look goes.
      return r.media?.length ? { text: words, media: r.media } : { text: words };
    },
  };
  // What its turn owes the agent that called rides the end of the answer its server writes (`tail`, checkpoint.js
  // "tool-answer"), taken apart from the call. Every answer, an error's too — one a tool threw among them, answered as an error here rather than by the transport —,
  // leaves Filament through the chat's redaction (`privacy.redact`, k15, the parity contract's TL-16), as the loop's
  // sources redact what enters its turn: read before the call, so a chat whose settings cannot be read is refused before
  // anything runs, never answered unredacted; the call has it as read (`redact`), for what it hands the agent later.
  return {
    ...tools,
    call: async (name, args, ctx) => {
      /** @type {((text: string) => string) | null} */
      let clean = null;
      try {
        clean = ctx.chain && redactOf ? redactOf(ctx.chain) : null;
      } catch {
        return { text: SETTINGS_UNREAD, isError: true };
      }
      /** @type {{ text: string, isError?: boolean, media?: any[] }} */
      let r;
      try {
        r = await tools.call(name, args, { ...ctx, redact: clean });
      } catch (/** @type {any} */ e) {
        if (e?.code === -32601) throw e;
        r = { text: `Error: ${String(e?.message ?? e)}`, isError: true };
      }
      return clean && typeof r.text === "string" ? { ...r, text: clean(r.text) } : r;
    },
    /**
     * What the turn of the agent that made the call `name` owes the end of its answer (tool-tail.js), under TAIL_HEAD and
     * through the chat's redaction: the chat's own agent's turn's, or a sub-agent's of Filament's own (`by`, `tailOf`) —
     * each takes only its own, never another's: a graph task's or a worker's that says no sub-agent takes none; nor does
     * a sub-agent of the agent's own, which calls over the agent's session: the run says whose call it came in
     * (`callIsOwn`), and where it cannot tell, the answer takes them; nor a fork's that weighs the person's note beside
     * the turn (`weighs`, k16); and none on a call given up, whose answer reaches nobody, nor where the chat's settings
     * cannot be read. Each is said once `sent` says the answer reached the agent, dropped where it did not. Words past
     * `room` bytes are cut where a block or a line ends (tool-tail.js `take`), the rest for the next answer once this one
     * reached the agent, each said once the whole of it went. "" where none is.
     * @param {string} name @param {AgentToolCtx} ctx @param {{ sent: Promise<boolean>, room?: number | null }} o
     * @returns {Promise<string>}
     */
    tail: async (name, ctx, { sent, room = null }) => {
      const at = !ctx.chain ? null : ctx.by?.id ? tailOf(ctx.chain, String(ctx.by.id)) : ctx.report ? null : ctx.chain;
      if (!tails || !at || ctx.weighs || ctx.signal?.aborted || !(tails.owes(at) || tails.prepares(at))) return "";
      // What the turn works out as the answer goes, owed ahead of what it takes (tool-tail.js `prepare`): owed words a
      // sub-agent's call leaves wait for the agent's own next answer, so whose call it is is asked only where any are.
      await tails.ready(at);
      if (ctx.signal?.aborted || !tails.owes(at)) return "";
      if (ctx.callIsOwn && (await ctx.callIsOwn(name)) === false) return "";
      if (ctx.signal?.aborted) return "";
      /** @type {((text: string) => string) | null} */
      let clean = null;
      try {
        clean = redactOf ? redactOf(String(ctx.chain)) : null;
      } catch {
        return "";
      }
      // The tail rides a tool's result, which Filament's copy keeps as the agent's: words in it said to the agent's session
      // alone are not marked there.
      const words = tails.take(at, sent, room ? Math.max(0, room - Buffer.byteLength(`${TAIL_HEAD}\n\n`)) : null).text;
      if (!words) return "";
      const text = `${TAIL_HEAD}\n\n${words}`;
      return clean ? clean(text) : text;
    },
  };
}

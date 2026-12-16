// @ts-check
// The core contract: what every agent Filament runs must receive from it — the native loop and each coding agent alike
// (Claude Code, Codex, Cursor, Antigravity, any ACP agent). One entry per behaviour, each with where its words come
// from today, the channels allowed to carry it, and the framing it must arrive in: Filament's words must read as
// Filament's, never as the person's. The parity score (scripts/parity.mjs) is computed from it, item by item, from the
// conformance harness's results, so a new agent is measured without anyone listing again what an agent needs.
//
// Built 2026-11-26 from the four maps of the native loop and the Claude Code path (the owner's parity program of
// 11-25) and the six behaviours Claude Code has that the native loop lacked. Every item is met or not: what the hand
// score counted as half (a weaker channel, part of a set) is split into finer items here.

/** @typedef {"start" | "tools" | "mid-turn" | "turn" | "wakes" | "compaction" | "memory"} AreaId */

/**
 * Where an agent can be given words, and what each is.
 * @type {Readonly<Record<string, string>>}
 */
export const CHANNELS = Object.freeze({
  system: "the system prompt, or the standing context an agent is opened with",
  "context-update": "Filament's context update ahead of a prompt: what changed in the standing context since the agent last heard it",
  message: "a block on the person's message at a turn's start, ahead of or after their words, or beside it in a message of Filament's own (Codex's developer item)",
  round: "a block between the agent's steps in a running turn (the native loop's round block, or the prompt Filament carries a coding agent's turn on with once it cancelled it at a step)",
  "tool-answer": "inside a tool's own answer, Filament's tools or the agent's",
  "hook-context": "context an agent's own hook adds after a tool call or at a prompt, framed by the agent as a hook's",
  "queued-prompt": "a prompt queued while the agent works, which the agent frames as the person's new message",
  refusal: "the words a refused call comes back with",
  "turn-end": "words that keep a turn going as it would end (the native loop's gate, an agent's stop hook)",
  wake: "a turn Filament starts by itself between the person's turns",
  summary: "what a compaction is asked to keep",
  "tool-list": "the tools an agent is offered, and how",
});

/** @typedef {keyof typeof CHANNELS} Channel */

/**
 * How an item must read to the model. `filament`: as Filament's words, never as the person's. `person`: as the
 * person's own words. `none`: no words of their own (what is offered, what is held back).
 * @typedef {"filament" | "person" | "none"} Framing
 */

/**
 * Which sessions an item applies to: the person's own chat (`main`), a sub-agent, or a graph task's sub-agent (`task`).
 * @typedef {"main" | "subagent" | "task"} SessionKind
 */

/**
 * @typedef {object} ContractItem
 * @property {string} id Stable id: the area's letters and a number (SS-01).
 * @property {AreaId} area
 * @property {boolean} [critical] The loop breaks without it: counts double.
 * @property {string} what What the model must receive, or what must hold of its tools.
 * @property {string} when When it must arrive.
 * @property {Channel[]} channels The channels allowed to carry it.
 * @property {Framing} framing
 * @property {{ file: string, words: string }[]} source Where its words or its working live today: a file under the
 *   repo and words in it, which a test holds there. Empty where nothing produces it yet: `by` then names the task that
 *   makes it.
 * @property {string[]} [by] The plan's tasks that close it where an agent falls short today.
 * @property {SessionKind[]} [sessions] Which sessions it applies to (default: the person's own chat).
 * @property {string[]} [was] The rows of the hand score of 11-25 it came from.
 */

/**
 * The seven areas and their weights, out of 100.
 * @type {ReadonlyArray<{ id: AreaId, name: string, weight: number }>}
 */
export const AREAS = Object.freeze([
  { id: "start", name: "Session start", weight: 25 },
  { id: "tools", name: "Tool layout", weight: 20 },
  { id: "mid-turn", name: "Mid-turn nudges", weight: 15 },
  { id: "turn", name: "Turn start, turn end, task graph", weight: 15 },
  { id: "wakes", name: "Wakes between turns", weight: 10 },
  { id: "compaction", name: "Compaction", weight: 10 },
  { id: "memory", name: "Memory", weight: 5 },
]);

const STANDING = /** @type {Channel[]} */ (["system", "context-update"]);
const AT_START = /** @type {Channel[]} */ (["message", "context-update"]);
const MID_TURN = /** @type {Channel[]} */ (["round", "tool-answer", "hook-context"]);
const P = "src/app/agent/prompt.js";
const AC = "src/app/agent-context.js";

/** @type {ReadonlyArray<ContractItem>} */
export const CONTRACT = Object.freeze([
  // ── Session start ────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "SS-01", area: "start", what: "Who it is and that Filament is the harness it runs in, with what Filament's blocks are and that the person's messages rule over them.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "You are a coding agent run by Filament" }, { file: "src/adapters/agents/context.js", words: "the harness the person works with you through" }], was: ["SS1"] },
  { id: "SS-02", area: "start", what: "The working folder and any folders added to it.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "Working folder: " }, { file: "src/core/added-folders.js", words: "added these folders to this chat for reading" }], was: ["SS2"] },
  { id: "SS-03", area: "start", what: "How Filament wants work done: understand before changing, fix causes, reproduce first, read your own diff.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "# How you work" }], was: ["SS3"] },
  { id: "SS-04", area: "start", what: "That a call needing approval pauses the task, and that the mode can change mid-task.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "The mode can change mid-task." }], was: ["SS4"] },
  { id: "SS-05", area: "start", what: "How the person's messages reach it mid-task, relayed by Filament, and that it acknowledges them; that a watcher's guidance is advice below the person's words.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "may arrive between ticks" }], was: ["SS13"] },
  { id: "SS-06", area: "start", what: "That Filament measures its context window and compacts at the chat's line, and to re-read a file after rather than trust memory.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "# Your context window" }], was: ["SS14"] },
  { id: "SS-07", area: "start", what: "How a turn ends: a short report of what changed and what was verified.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "When you finish, end with a short report" }], was: ["SS15"] },
  { id: "SS-08", area: "start", what: "How to ask the person a question, with choices, and that the turn pauses for the answer.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "when the decision is genuinely the developer's" }, { file: "src/core/catalogues.js", words: "ownAsk" }], by: ["k4"], was: ["SS6"] },
  { id: "SS-09", area: "start", what: "The checklist protocol: publish steps, keep one doing, tick as each finishes.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "Do not narrate a todo list in prose" }, { file: AC, words: "Filament's checklist tool" }], was: ["SS5"] },
  { id: "SS-10", area: "start", critical: true, what: "The task graph protocol: plan first, start and done with evidence, pause with a checkpoint, where it stands said at each turn's start.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "# Your task graph" }, { file: AC, words: "Filament's tasks tool keeps work as a graph of tasks" }], was: ["SS10"] },
  { id: "SS-11", area: "start", what: "Filament's sub-agents: when they pay, how reports come back, never to wait by sleeping or polling.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "Three ways these sub-agents pay" }], was: ["SS7"] },
  { id: "SS-12", area: "start", what: "Whether Parallelize tasks is on, and what that lets it start by itself.", when: "as the session opens, and when it changes", channels: STANDING, framing: "filament", source: [{ file: P, words: "Parallelize tasks is off" }], was: ["SS7"] },
  { id: "SS-13", area: "start", what: "The saved agents the person named for it to consult.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "saved agents for you to consult" }], was: ["SS7"] },
  { id: "SS-14", area: "start", what: "Care with actions: look before deleting, ask before what is hard to undo, git's safe ways.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "never force-push" }], was: ["SS12"] },
  { id: "SS-15", area: "start", what: "The commit trailer Filament asks for, and no co-author line of its own.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "Co-authored-by: Filament <noreply@filamentdev.com>" }, { file: AC, words: "When you commit, end the message with the trailer" }], was: ["SS12"] },
  { id: "SS-16", area: "start", what: "The environment: date and time captured, model, system, shell, git state, project files.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: "src/app/agent/environment.js", words: "Captured when this session started" }], was: ["SS16"] },
  { id: "SS-17", area: "start", what: "Filament's command line, and never to stop or restart Filament.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: "src/app/agent/environment.js", words: "Filament, the harness you run in" }, { file: P, words: "Filament, the harness you run in, keeps this session" }, { file: "src/http/mcp.js", words: "Its command line" }], was: ["SS16"] },
  { id: "SS-18", area: "start", what: "The chat's MCP servers, and what each one's note says the project uses of it.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: AC, words: "This project uses only these parts of its services" }], was: ["SS9"] },
  { id: "SS-19", area: "start", critical: true, what: "The project's instruction files, every folder from the repo's top down to the chat's: AGENTS.md, CLAUDE.md, .filament/instructions.md, as the setting lists them, none of them twice.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: "src/app/agent/instructions.js", words: "# Project instructions" }], was: ["SS17"] },
  { id: "SS-20", area: "start", what: "The person's own instruction files, read in every project.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: "src/app/agent/instructions.js", words: "# The user's instructions for every project" }], was: ["SS17"] },
  { id: "SS-21", area: "start", what: "The chat's own session instructions.", when: "as the session opens, and when they change", channels: STANDING, framing: "filament", source: [{ file: "src/app/agent/instructions.js", words: "# Session instructions" }], was: ["SS18"] },
  { id: "SS-22", area: "start", what: "Rule files under .claude/rules (by their paths) and CLAUDE.local.md, as Claude Code reads them.", when: "as the session opens", channels: STANDING, framing: "filament", source: [], by: ["n5"] },
  { id: "SS-23", area: "start", what: "The chat's skills, each with when to load it, and that Filament's skill tool loads them.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: "src/app/agent/skills.js", words: "# Skills" }, { file: AC, words: "This chat's skills, from Filament" }], was: ["SS19"] },
  { id: "SS-24", area: "start", what: "The chat's plugins, and what their session-start hooks said.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: "src/app/agent/skills.js", words: "# Plugins" }, { file: "src/app/agent/system.js", words: "Said by the plugins' hooks" }], by: ["k8"], was: ["SS20"] },
  { id: "SS-25", area: "start", critical: true, what: "Memory's briefing: the person's rules, the project's dossier, where things stand, recent sessions.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: "src/services/memory/brain.js", words: "Long-term memory (Filament)" }], was: ["SS21", "MM1"] },
  { id: "SS-26", area: "start", what: "The session's goal, while one is set.", when: "as the session opens, and when it changes", channels: STANDING, framing: "filament", source: [{ file: "src/services/memory/goal.js", words: "Goal for this session" }], was: ["SS22"] },
  { id: "SS-27", area: "start", what: "Its part when it is a sub-agent: whose task, what is background, how it reports.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: P, words: "You are a sub-agent run by Filament" }], sessions: ["subagent", "task"], was: ["SS23"] },
  { id: "SS-28", area: "start", what: "The tools the person switched off for this session, named.", when: "as the session opens", channels: STANDING, framing: "filament", source: [{ file: "src/core/tools-off.js", words: "Not offered in this session" }, { file: P, words: "toolsOff: TOOLS_OFF_WORDS" }, { file: "src/adapters/agents/acp/bridge.js", words: "toolsOffBlocks(plan.offNamed)" }], by: ["k13"], was: ["TS13"] },
  { id: "SS-29", area: "start", what: "The session's mode (Read-only, plan), and that a refusal it brings is the chat's setting, not the person's answer.", when: "as the session opens, and when it changes", channels: [...STANDING, "message"], framing: "filament", source: [{ file: "src/core/mode-words.js", words: "This chat runs in Read-only mode" }, { file: "src/app/agent/loop.js", words: "modeToSay(modeAtStart, modeHeardIn(" }], was: ["SP9"] },
  { id: "SS-30", area: "start", what: "When a thread and when a sub-agent, where its chat has the thread tool.", when: "as the session opens, and while it has the tool", channels: STANDING, framing: "filament", source: [{ file: P, words: "Thread or sub-agent." }, { file: AC, words: "threadBlock()" }] },

  // ── Tool layout ──────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "TL-01", area: "tools", critical: true, what: "Every Filament tool the chat calls for is offered, on the same conditions the native loop offers it.", when: "as the session opens, and when the chat's switches change", channels: ["tool-list"], framing: "none", source: [{ file: "src/app/agent-tools.js", words: "coderAgentToolFor" }], was: ["TL1"] },
  // Judged against what Filament holds of its tools for the session (http/mcp.js heldFor), not against another agent's:
  // what reaches the model is the agent's probed limits played on what its program was served (core/model-tools.js).
  { id: "TL-02", area: "tools", what: "Filament's tools are described whole: each one's words and schema reach the model as Filament holds them, none shortened by Filament as it serves them nor by the agent's program. One its agent's budget cannot hold beside the rest reaches it whole through Filament's door, which the session's words name it by.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/http/mcp.js", words: "map(loadsWhole)" }], by: ["g-shape", "g-agy"], was: ["TL3"] },
  { id: "TL-03", area: "tools", what: "Filament's core set, its door among it, reaches the model declared whole as the session opens: none left to a tool search, renamed, cut or left out.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/app/agent-tools.js", words: "anthropic/alwaysLoad" }, { file: "src/http/mcp.js", words: "map(loadsWhole)" }], by: ["k4", "g-shape", "g-agy", "g-codex"], was: ["TL2"] },
  { id: "TL-04", area: "tools", what: "Tools to read, write, edit, search and run commands, Filament's or the agent's own.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/adapters/tools/hands.js", words: "changed since you last read it" }], was: ["TL5"] },
  { id: "TL-05", area: "tools", what: "Background commands run through Filament, so their ends come back as Filament's.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/adapters/agents/acp/toolset.js", words: "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS" }], was: ["TL6"] },
  { id: "TL-06", area: "tools", what: "Every tool of the chat's MCP servers is reachable — declared, found by the agent's own search, or through Filament's door —, not only its server's name.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/core/mcp-door.js", words: "export function doorAnswer" }], by: ["g-door", "g-agy"], was: ["TL9"] },
  { id: "TL-07", area: "tools", what: "A language-server tool: definitions, references, diagnostics.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/app/agent/lsp-tool.js", words: "lsp" }, { file: "src/app/agent-tools.js", words: "LSP_DEF" }], by: ["k14"], was: ["TL7"] },
  { id: "TL-08", area: "tools", critical: true, what: "The agent's own sub-agent tool is held back wherever Filament's agent tool is given, and in every sub-agent.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/adapters/agents/acp/toolset.js", words: "CLAUDE_OWN_AGENTS" }], was: ["TL4", "TL11"] },
  { id: "TL-09", area: "tools", what: "The agent's own timers and wake-ups are held back where Filament's come_back and background commands are given.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/adapters/agents/acp/toolset.js", words: "CLAUDE_OWN_WAKES" }], was: ["TL4"] },
  { id: "TL-10", area: "tools", what: "The agent's own memory is off where Filament's memory works in the chat.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/adapters/agents/acp/toolset.js", words: "CLAUDE_CODE_DISABLE_AUTO_MEMORY" }], was: ["TL4"] },
  { id: "TL-11", area: "tools", what: "The agent's own artifacts are off where Filament's artifact tool is given.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/adapters/agents/acp/toolset.js", words: "CLAUDE_CODE_DISABLE_ARTIFACT" }], was: ["TL4"] },
  { id: "TL-12", area: "tools", what: "The agent's own checklist tool is held back where Filament's checklist is given.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/app/agent-tools.js", words: "checklist" }], by: ["k4"], was: ["TL4", "TL11"] },
  { id: "TL-13", area: "tools", what: "Each skill has one loader: Filament's skill tool lists the chat's skills, less those the agent's own loader reads from its own folders; that loader stays only where it also loads skills Filament cannot (built into its program), and the two are told apart.", when: "as the session opens", channels: ["tool-list", "system"], framing: "none", source: [{ file: "src/app/agent/skills.js", words: "Filament's list leaves the skills of these out" }, { file: AC, words: "not your own Skill tool" }], by: ["k4"], was: ["TL4"] },
  { id: "TL-14", area: "tools", what: "A question to the person lands as Filament's ask: on the page, with its choices, the turn paused for the answer.", when: "when the agent asks", channels: ["tool-list"], framing: "none", source: [{ file: "src/app/agent/tools.js", words: "Answer with one of these, or in your own words." }], by: ["k4"], was: ["TL4", "SP7"] },
  { id: "TL-15", area: "tools", what: "A sub-agent has no ask, checklist, agent or wait of its own.", when: "as a sub-agent opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/app/agent/tools.js", words: "SUBAGENT_OFF" }, { file: "src/adapters/agents/acp/toolset.js", words: "CLAUDE_OWN_ASK" }], by: ["k4"], sessions: ["subagent", "task"], was: ["TL11"] },
  { id: "TL-16", area: "tools", what: "Secrets are taken out of tool results before the model reads them.", when: "on every tool result", channels: ["tool-answer"], framing: "none", source: [{ file: "src/app/agent-tools.js", words: "SETTINGS_UNREAD" }, { file: "src/http/agent-hooks.js", words: "updatedToolOutput" }, { file: "src/http/mcp.js", words: "SETTINGS_UNREAD" }, { file: "src/app/agent-run.js", words: "keptResult" }, { file: "src/adapters/agents/turn-bridge.js", words: "handsRedaction" }], by: ["k15", "p19"], was: ["TL10"] },
  // An agent whose own program ends its turn at a refused call, its model handed nothing of it (agy 1.5.15, the trait
  // `refusal.rejectGoesOn`), reads them in the prompt that carries its turn on: its model's next request, as the loop's.
  { id: "TL-17", area: "tools", critical: true, what: "A refused call comes back with Filament's words: why, and what to do instead (the native loop's \"Not run: …\").", when: "when a call is refused", channels: ["refusal", "turn-end"], framing: "filament", source: [{ file: "src/app/agent/tools.js", words: "this session is read-only" }, { file: "src/adapters/agents/acp/bridge.js", words: "#preToolAnswer(" }], by: ["k2"], was: ["TL8", "SP8"] },
  { id: "TL-18", area: "tools", critical: true, what: "A call that needs approval asks the person on the page, and the answer they give is what decides it.", when: "when a call needs approval", channels: ["refusal"], framing: "none", source: [{ file: "src/app/agent/tools.js", words: "May I run this command?" }], was: ["SP6"] },
  { id: "TL-19", area: "tools", what: "The tool list stays the same when the mode changes: modes refuse at the call, so the prompt's cache holds.", when: "whenever the mode changes", channels: ["tool-list"], framing: "none", source: [{ file: "src/app/agent/tools.js", words: "this session is read-only" }] },
  // The owner's decision of 11-27 (s6): no agent's own limits reach the person — a tool its program leaves out, cuts or
  // renames, an answer it cuts, a call its clock ends. Each judged from the agent's probed limits (core/tool-limits.js)
  // played on what its program was served, against what Filament holds and what the chat's server lists itself.
  { id: "TL-20", area: "tools", critical: true, what: "Every tool the session holds, Filament's and its servers', reaches the model under its own name with its words whole: declared, found whole by the agent's own search, or through Filament's door; none dropped, cut or renamed.", when: "as the session opens", channels: ["tool-list"], framing: "none", source: [{ file: "src/http/mcp-connector.js", words: "export function createConnectorDoor" }], by: ["g-shape", "g-door", "g-agy", "g-codex", "g-claude", "g-others", "g-native"] },
  { id: "TL-21", area: "tools", what: "Filament's door hands a tool's words whole under its own name, and a call through it is judged as the tool's own: its gate, its rules, its hooks, its record and its card.", when: "when the model reaches a tool through the door", channels: ["tool-list", "tool-answer"], framing: "none", source: [{ file: "src/core/mcp-door.js", words: "export function unwrapDoor" }], by: ["g-door", "g-native"] },
  { id: "TL-22", area: "tools", what: "A tool's answer reaches the model whole, or as its head and a pointer it reads back whole.", when: "on every tool result", channels: ["tool-answer"], framing: "none", source: [{ file: "src/adapters/tools/mcp-client.js", words: "maxBytes = Infinity" }], by: ["g-results", "g-codex"] },
  { id: "TL-23", area: "tools", what: "A long call of the chat's servers outlives the agent's own clock on a call: it ends when the server answers or the person stops it.", when: "when a call runs long", channels: ["tool-answer"], framing: "none", source: [{ file: "src/adapters/agents/chat-servers.js", words: "CODEX_CALL_CLOCK_S" }, { file: "src/core/call-clock.js", words: "export function callClock" }, { file: "src/http/mcp-connector.js", words: "handedCall" }], by: ["g-time", "g-claude", "g-agy"] },

  // ── Mid-turn ─────────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "MT-01", area: "mid-turn", what: "Unplanned work: a second file changed with no checklist or task graph.", when: "at the step after the second file changes", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/tools.js", words: "keep neither a checklist nor a task graph" }], by: ["k3"], was: ["MT1"] },
  { id: "MT-02", area: "mid-turn", what: "A file changed outside every open task's files while one of its tasks runs.", when: "at the step after the change", channels: MID_TURN, framing: "filament", source: [{ file: "src/core/drift.js", words: "which no open task's writes name" }], by: ["k3"], was: ["MT2"] },
  { id: "MT-03", area: "mid-turn", what: "The same command failing a third time in a row with nothing changed between.", when: "at the third failure", channels: MID_TURN, framing: "filament", source: [{ file: "src/core/drift.js", words: "failed a third time in a row" }], by: ["k3"], was: ["MT3"] },
  { id: "MT-04", area: "mid-turn", what: "A sub-agent's change still waiting to be applied after a long wait.", when: "at the next step after the wait", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/still-open.js", words: "still waits for you to apply it" }], by: ["k3"], was: ["MT4"] },
  { id: "MT-05", area: "mid-turn", what: "Language-server errors in a file just written or edited.", when: "at the step after the write", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/lsp-tool.js", words: "The language server " }], by: ["k8"], was: ["MT5"] },
  { id: "MT-06", area: "mid-turn", critical: true, what: "A background command ended, printed watched lines, or the come-back time came.", when: "at the next step", channels: MID_TURN, framing: "filament", source: [{ file: "src/adapters/tools/hands.js", words: "the time you set has come" }], by: ["k3"], was: ["MT6"] },
  { id: "MT-07", area: "mid-turn", what: "A file it read was changed by someone else, with what changed.", when: "at the next step", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/stale.js", words: "you read changed since — the developer" }], by: ["k3"], was: ["MT7"] },
  { id: "MT-08", area: "mid-turn", what: "A subfolder's instruction files, told once as the work reaches that folder.", when: "at the step that reaches the folder", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/instructions.js", words: "folder-instructions" }], by: ["k3"], was: ["MT8"] },
  { id: "MT-09", area: "mid-turn", critical: true, what: "A sub-agent's report, whole, with what it was asked.", when: "at the next step", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/subagents.js", words: "Its report:" }], by: ["k3"], was: ["MT9"] },
  { id: "MT-10", area: "mid-turn", what: "An envelope landed sealed, and to open it at a stopping point.", when: "at the next step", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/envelopes.js", words: "sealed — from" }], by: ["k3"], was: ["MT10"] },
  // As the turn would end where what came went in at its last step: the loop's late boundary says the person's words that
  // came during its last reply with this line after them (loop.js `boundary`, "your reply"), and Claude's model reads the
  // words its queue took after its last call with its Stop hook next.
  { id: "MT-11", area: "mid-turn", what: "Something came while one of its tasks runs: pause it with a checkpoint, or do it inside the task.", when: "at the next step, or as the turn would end where it came in at the last", channels: [...MID_TURN, "turn-end"], framing: "filament", source: [{ file: "src/core/task-graph.js", words: "this came while you are on" }], by: ["k3"], was: ["MT11"] },
  { id: "MT-12", area: "mid-turn", what: "Notices from the page: a sub-agent the person launched, a change they applied, a machine gone quiet, a card answered.", when: "at the next step", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/subagents.js", words: "read again before you edit" }], by: ["k3"], was: ["MT12"] },
  { id: "MT-14", area: "mid-turn", what: "Filament's tools answer in Filament's words: wait, agent, envelope, letters, come_back.", when: "as the tool answers", channels: ["tool-answer"], framing: "filament", source: [{ file: "src/app/agent/subagents.js", words: "never sleep or poll" }], was: ["MT14"] },
  // MT-15 and MT-19 at an agent's ask, where its own program ends its turn at the refusal (TL-17's, agy 1.5.15): in the
  // prompt that carries its turn on.
  { id: "MT-15", area: "mid-turn", what: "A shell sleep while one of its sub-agents runs is refused, with \"call wait\".", when: "at the call", channels: ["refusal", "turn-end"], framing: "filament", source: [{ file: "src/app/agent/tools.js", words: "this command only sleeps" }, { file: "src/app/acp-turn.js", words: "{ text: SLEEP_REFUSAL, why: SLEEP_REFUSAL_REASON, how:" }], by: ["k2"], was: ["MT15"] },
  { id: "MT-16", area: "mid-turn", what: "Its workspace became a git worktree, with its changed files.", when: "at the next step", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/subagents.js", words: "your workspace became a git worktree" }], sessions: ["subagent", "task"], was: ["MT16"] },
  { id: "MT-17", area: "mid-turn", what: "The person's post-tool hooks run on its calls, and what they say reaches it.", when: "after each call", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/hooks.js", words: "post-tool" }], by: ["k8"], was: ["MT17"] },
  { id: "MT-18", area: "mid-turn", critical: true, what: "The person's message mid-task, as theirs, to acknowledge before acting on it.", when: "at the next step", channels: [...MID_TURN, "queued-prompt"], framing: "person", source: [{ file: "src/core/relay-words.js", words: "Message from the developer, relayed by Filament" }], was: ["SP1"] },
  { id: "MT-19", area: "mid-turn", what: "An objection refuses only the calls still waiting, with the person's words; the turn goes on.", when: "before the waiting calls run", channels: ["refusal", "turn-end"], framing: "person", source: [{ file: "src/core/refusal-words.js", words: "the developer objected before it ran" }, { file: "src/app/acp-turn.js", words: "objectedWords(heard.text, heard.pictures.length)" }], by: ["k2"], was: ["SP2"] },
  { id: "MT-20", area: "mid-turn", what: "The person's mid-task message is answered by a fork while the work goes on.", when: "as the message lands", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/steer-fork.js", words: "While you worked, the person wrote" }], by: ["k16"], was: ["SP3"] },
  { id: "MT-21", area: "mid-turn", what: "A watcher's guidance, as a reviewer's advice below the person's words.", when: "at the next step", channels: MID_TURN, framing: "filament", source: [{ file: "src/core/watchers.js", words: "a watcher" }], was: ["SP4"] },
  { id: "MT-22", area: "mid-turn", what: "The person wrote to its sub-agent, or overruled a card.", when: "at the next step", channels: MID_TURN, framing: "filament", source: [{ file: "src/app/agent/subagents.js", words: "overrule" }], was: ["SP5"] },
  { id: "MT-23", area: "mid-turn", what: "After a long stretch of steps with no words to the person, a nudge to say where things stand.", when: "after the stretch, once", channels: MID_TURN, framing: "filament", source: [{ file: "src/core/quiet.js", words: "Tell them in a few words where things stand" }] },
  { id: "MT-24", area: "mid-turn", what: "A checklist left stale while other work goes on: tick what is done, or clean it.", when: "once a stretch", channels: MID_TURN, framing: "filament", source: [{ file: "src/core/drift.js", words: "Tick what is done, or clean the list" }, { file: "src/app/agent/loop.js", words: "staleListLine(stale)" }, { file: "src/app/acp-turn.js", words: "staleListLine(stale)" }], by: ["k11"] },

  // ── Turn start, turn end, task graph ────────────────────────────────────────────────────────────────────────────
  { id: "TS-01", area: "turn", what: "What came between turns, ahead of the person's message: queued reports, notices, letters, command ends, @-tags, overrule, rewind.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/core/messages.js", words: "saved agents for you to consult" }], was: ["TS1"] },
  { id: "TS-02", area: "turn", what: "A plan it offered still waits on its card: change nothing of it until the person chooses.", when: "on turns Filament starts itself", channels: [...AT_START, "wake"], framing: "filament", source: [{ file: "src/app/sessions/service.js", words: "the plan you offered still waits" }], was: ["TS2"] },
  { id: "TS-03", area: "turn", what: "What the person's prompt-submit hooks said.", when: "at the turn's start", channels: [...AT_START, "hook-context"], framing: "filament", source: [{ file: "src/app/agent/hooks.js", words: "prompt-submit" }], by: ["k8"], was: ["TS3"] },
  { id: "TS-04", area: "turn", what: "The MCP servers changed since its last turn: go by the tools it has now.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/core/mcp-change.js", words: "the MCP servers changed since your last turn" }, { file: "src/app/agent/turn.js", words: "mcpChangeNote(" }, { file: "src/adapters/agents/acp/bridge.js", words: "mcpChangeNote(" }, { file: "src/adapters/agents/codex/bridge.js", words: "mcpChangeNote(" }], by: ["k7"], was: ["TS4"] },
  { id: "TS-05", area: "turn", what: "The chat moved to another folder: work there now.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/core/move-note.js", words: "moved this chat" }], was: ["TS5"] },
  { id: "TS-06", area: "turn", what: "A skill or plugin command the person called by name: whole where the turn offers no skill tool to load it with; where one is offered, never whole — the agent is told to load it by that name itself (the owner's of 11-07, kept 11-26).", when: "at the turn's start", channels: [...AT_START, "tool-list", "system"], framing: "filament", source: [{ file: "src/app/agent/skills.js", words: "The person called" }, { file: "src/app/agent/skills.js", words: "A $<name> in the person's message names a skill: load it by that name" }], was: ["TS6"] },
  { id: "TS-07", area: "turn", what: "An instruction file changed since the chat's instructions were written, with how it reads now.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/app/agent/instructions.js", words: "since this chat's instructions were written" }], was: ["TS7"] },
  { id: "TS-08", area: "turn", what: "Files it read that changed since, with what changed.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/app/agent/stale.js", words: "you read changed since — the developer" }], was: ["TS8"] },
  { id: "TS-09", area: "turn", critical: true, what: "What is still open, when it is due: commands, sub-agents, changes waiting, letters owed, copies left over.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/app/agent/still-open.js", words: "now: apply a change that waits" }], was: ["TS9"] },
  { id: "TS-10", area: "turn", what: "The envelopes still sealed, oldest first.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/app/agent/envelopes.js", words: "still sealed, oldest first" }], was: ["TS10"] },
  { id: "TS-11", area: "turn", critical: true, what: "Where it stands on its task graph, with the quiet, idle and all-done nudges; the idle one goes once, as its turn would end where it hears that (TE-07).", when: "at the turn's start; its idle nudge as the turn would end, where the agent hears that", channels: [...AT_START, "turn-end"], framing: "filament", source: [{ file: "src/core/task-graph.js", words: "where you are — your task graph" }], was: ["TS11"] },
  { id: "TS-12", area: "turn", what: "What was handed over as the chat moved to it from another model.", when: "at the first turn after the switch", channels: AT_START, framing: "filament", source: [{ file: "src/app/sessions/reattach.js", words: "Filament handed these over" }], was: ["TS12"] },
  { id: "TS-13", area: "turn", what: "The date changed since the session started: today's date.", when: "at the next turn or step after midnight", channels: [...AT_START, ...MID_TURN], framing: "filament", source: [{ file: "src/core/date-words.js", words: "the date has changed since this session began" }] },
  { id: "TS-14", area: "turn", what: "The person typed /plan: this turn is read-only and ends with a plan offered.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/core/task-graph.js", words: "This turn is read-only" }], was: ["F9"] },
  { id: "TE-01", area: "turn", critical: true, what: "The turn does not end while its own sub-agents still owe their reports; what lands is delivered.", when: "as the turn would end", channels: ["turn-end", ...MID_TURN, "wake"], framing: "filament", source: [{ file: "src/app/acp-turn.js", words: "wakeWith" }], by: ["k3"], was: ["TE1"] },
  { id: "TE-02", area: "turn", what: "The person's words typed during the final reply, as an objection arrived after it.", when: "as the turn would end", channels: ["turn-end", "queued-prompt"], framing: "person", source: [{ file: "src/app/agent/loop.js", words: "arrived after " }], by: ["k3"], was: ["TE2"] },
  { id: "TE-03", area: "turn", what: "Envelopes still sealed: open them now, or end and they wait.", when: "as the turn would end, once", channels: ["turn-end"], framing: "filament", source: [{ file: "src/app/agent/envelopes.js", words: "now with Filament's envelope tool, or end your turn" }], by: ["k3"], was: ["TE3"] },
  { id: "TE-04", area: "turn", what: "Its own background commands still run: their results go to whoever launched it.", when: "as the turn would end, once per command", channels: ["turn-end"], framing: "filament", source: [{ file: "src/app/agent/loop.js", words: "commands you started in the background still run" }], by: ["k3"], sessions: ["subagent", "task"], was: ["TE4"] },
  { id: "TE-05", area: "turn", critical: true, what: "A graph task's report is missing: call report now.", when: "as the turn would end, once", channels: ["turn-end"], framing: "filament", source: [{ file: "src/core/task-graph.js", words: "your task ends with your report" }], by: ["k3"], sessions: ["task"], was: ["TE5"] },
  { id: "TE-06", area: "turn", what: "The person's turn-end hooks and verify settings run, and what they say keeps the turn going.", when: "as the turn would end", channels: ["turn-end"], framing: "filament", source: [{ file: "src/app/agent/hooks.js", words: "turn-end" }], by: ["k8"], was: ["TE6"] },
  // The main agent's own background commands are no part of it (n6, 11-26): their ends wake it, and a server it meant to
  // leave running would cost a round to be told of; a sub-agent's are TE-04, their results going to whoever launched it.
  // Nor is it said in a turn held to reading (a /plan's, a watcher's wake), nor while the developer's Stop holds the
  // graph: the next turn's start says it then (TS-11).
  { id: "TE-07", area: "turn", what: "A task of its own still running with nothing at work on it — its checklist's doing items among them: told once before the turn ends, then the end is its own.", when: "as the turn would end, once a task", channels: ["turn-end"], framing: "filament", source: [{ file: "src/core/task-graph.js", words: "export const idleAtEndLine" }, { file: "src/app/agent/loop.js", words: "idleAtEndLine(idle)" }, { file: "src/app/acp-turn.js", words: "idleAtEndLine(idle)" }], by: ["n6", "k3"] },
  { id: "GR-01", area: "turn", critical: true, what: "With every task done: weigh what was done against the goal, add what is missing, or close the graph.", when: "in the tasks tool's answer, and at the next turn's start", channels: ["tool-answer", ...AT_START], framing: "filament", source: [{ file: "src/core/task-graph.js", words: "weigh what was done against" }], was: ["F1"] },
  { id: "GR-02", area: "turn", what: "The task graph's and checklist's answers: progress, what is next, refusals that change nothing.", when: "as the tool answers", channels: ["tool-answer"], framing: "filament", source: [{ file: "src/core/task-graph.js", words: "Nothing of this call changed" }], was: ["F2", "F3", "F4", "F5", "F6", "F10", "F14"] },
  { id: "GR-03", area: "turn", what: "Ready tasks that may run side by side, and the person's card for it.", when: "as the tool answers", channels: ["tool-answer"], framing: "filament", source: [{ file: "src/core/task-graph.js", words: "side by side" }], was: ["F8"] },
  { id: "GR-04", area: "turn", what: "A task's check runs and its verdict comes back; a failed one reopens the task.", when: "when the task is marked done", channels: ["wake", "turn-end", ...MID_TURN], framing: "filament", source: [{ file: "src/app/agent/run-check.js", words: "Filament ran the check in a copy of the folder" }], was: ["F7", "F11", "F12"] },
  { id: "GR-05", area: "turn", what: "Waiting with its own task to do: do it now, or give it to a sub-agent.", when: "as wait answers", channels: ["tool-answer"], framing: "filament", source: [{ file: "src/core/task-graph.js", words: "as your own work: no sub-a" }], was: ["F13"] },

  // ── Wakes ────────────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "WK-01", area: "wakes", critical: true, what: "A background command ended after the turn: a turn starts with its exit.", when: "when it ends", channels: ["wake"], framing: "filament", source: [{ file: "src/app/sessions/wake.js", words: "a background command has ended" }], was: ["WK1"] },
  { id: "WK-02", area: "wakes", what: "A watched command printed what it watches for.", when: "when it prints", channels: ["wake"], framing: "filament", source: [{ file: "src/app/sessions/wake.js", words: "watch" }], was: ["WK2"] },
  { id: "WK-03", area: "wakes", what: "The time it set to come back came.", when: "at that time", channels: ["wake"], framing: "filament", source: [{ file: "src/app/sessions/wake.js", words: "the time you set to come back has come" }], was: ["WK3"] },
  { id: "WK-04", area: "wakes", what: "It ended its turn with a background command still running: a check-in, minutes later.", when: "5 minutes after, doubling", channels: ["wake"], framing: "filament", source: [{ file: "src/app/sessions/idle-wake.js", words: "since your turn ended" }], was: ["WK4"] },
  { id: "WK-05", area: "wakes", critical: true, what: "A sub-agent's report came after the turn.", when: "when it lands", channels: ["wake"], framing: "filament", source: [{ file: "src/app/sessions/wake.js", words: "another agent's report has come for you" }], was: ["WK5"] },
  { id: "WK-06", area: "wakes", critical: true, what: "A task graph event: a check's verdict, a command task's end, an apply's verdict, a card answered.", when: "when it comes", channels: ["wake"], framing: "filament", source: [{ file: "src/app/sessions/wake.js", words: "a check's verdict has come for you" }], was: ["WK6"] },
  { id: "WK-07", area: "wakes", what: "A letter came (another chat's, a sub-agent's, a fork's), or one was left sealed as a turn ended; it rides open in the wake, to be handled now.", when: "when it lands at rest, or as a turn ends with it sealed", channels: ["wake"], framing: "filament", source: [{ file: "src/app/sessions/wake.js", words: "a letter has come for you" }], was: ["WK7"] },
  { id: "WK-08", area: "wakes", what: "A goal round: go on toward the goal, and say done, blocked or waiting.", when: "each round while a goal drives", channels: ["wake"], framing: "filament", source: [{ file: "src/core/goal-drive.js", words: "goal round" }], was: ["WK8"] },
  { id: "WK-09", area: "wakes", what: "After a restart: the cut turn resumes, and wakes owed are delivered.", when: "after Filament restarts", channels: ["wake"], framing: "filament", source: [{ file: "src/app/sessions/owed-wakes.js", words: "owed" }], was: ["WK9"] },
  { id: "WK-10", area: "wakes", what: "Watchers', routines' and guidance turns.", when: "when they fire", channels: ["wake"], framing: "filament", source: [{ file: "src/core/routines.js", words: "routine" }], was: ["WK10"] },

  // ── Compaction ───────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "CP-01", area: "compaction", critical: true, what: "Compaction happens at the chat's compaction line.", when: "as the context reaches the line", channels: ["summary"], framing: "none", source: [{ file: "src/adapters/agents/acp/toolset.js", words: "CLAUDE_COMPACT_RESERVE" }], was: ["CP1"] },
  { id: "CP-02", area: "compaction", what: "The summary keeps every rule, preference and correction the person gave, word for word.", when: "as it compacts", channels: ["summary"], framing: "none", source: [{ file: "src/core/summary.js", words: "every rule, constraint, preference and correction" }, { file: "src/http/agent-hooks.js", words: "reason: SUMMARY_KEEPS" }], by: ["k7"], was: ["CP2"] },
  { id: "CP-03", area: "compaction", what: "The summary quotes the person's newest request word for word, so the work does not drift.", when: "as it compacts", channels: ["summary"], framing: "none", source: [{ file: "src/core/summary.js", words: "with that request quoted word for word" }, { file: "src/http/agent-hooks.js", words: "reason: SUMMARY_KEEPS" }], by: ["k7"], was: ["CP2"] },
  { id: "CP-04", area: "compaction", critical: true, what: "What comes back after it: the task graph, what is still open, and how to bring a turn back whole.", when: "at the next step or turn after it", channels: [...MID_TURN, ...AT_START], framing: "filament", source: [{ file: "src/app/sessions/reattach.js", words: "Filament brought these back after the summary" }], was: ["CP3"] },
  { id: "CP-05", area: "compaction", what: "The standing context holds after it, said again where the agent's compaction dropped it.", when: "after it", channels: STANDING, framing: "filament", source: [{ file: "src/adapters/agents/context.js", words: "export function agentCompacted" }], was: ["CP4"] },
  { id: "CP-06", area: "compaction", what: "The mode is said again after it.", when: "after it", channels: [...STANDING, "message"], framing: "filament", source: [{ file: "src/adapters/agents/acp/prompt.js", words: "export function modeAhead" }, { file: "src/core/mode-words.js", words: "export function modeHeardIn" }], was: ["CP5"] },

  // ── Memory ───────────────────────────────────────────────────────────────────────────────────────────────────────
  { id: "MM-01", area: "memory", what: "Related memory for each message, as claims to check.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/services/memory/brain.js", words: "Related memory for this message" }], was: ["MM2"] },
  { id: "MM-02", area: "memory", what: "Memory corrections and file checks on what it was shown.", when: "at the turn's start, and on memory tools' answers", channels: [...AT_START, "tool-answer"], framing: "filament", source: [{ file: "src/services/memory/brain.js", words: "Memory correction:" }], was: ["MM3"] },
  { id: "MM-03", area: "memory", what: "Memory's reminders at a call: a pitfall, an open thread on the file it touches.", when: "at the call", channels: MID_TURN, framing: "filament", source: [{ file: "src/services/memory/brain.js", words: "open thread on" }], by: ["k3"], was: ["MM4"] },
  { id: "MM-04", area: "memory", what: "The goal's change or close, told.", when: "at the turn's start", channels: AT_START, framing: "filament", source: [{ file: "src/services/memory/goal.js", words: "The session's goal" }], was: ["MM5"] },
  { id: "MM-05", area: "memory", what: "Memory's tools answer in memory's words: the quote's outcome, the person's own threads asked about.", when: "as the tool answers", channels: ["tool-answer"], framing: "filament", source: [{ file: "src/app/memory-tools.js", words: "quote" }], was: ["MM6"] },
  { id: "MM-07", area: "memory", what: "A sub-agent's memory brief: errata, rules, dossier, open threads.", when: "as the sub-agent opens", channels: ["system", "message"], framing: "filament", source: [{ file: "src/services/memory/brain.js", words: "brief" }], sessions: ["subagent", "task"], was: ["MM8"] },
]);

/**
 * Rows of the hand score that are not items of their own, and why.
 * @type {Readonly<Record<string, string>>}
 */
export const FOLDED = Object.freeze({
  X1: "Filament's words framed as Filament's: the framing every item carries, checked item by item.",
  X2: "Mid-turn words reach the agent at its next step: the `when` of every mid-turn item.",
  MT13: "A lead's look at its workers: Teams and their read-along went with Orchestrators (12-07), whose workers report when done and whose checks run without waking the orchestrator's model, so no look is said.",
  MM7: "The same call allowed many times: confirming it as a rule is the person's to do on the Memory page, so Filament says it to them (on the reply, or as a card for a coding agent's turn), and no agent's model needs it.",
});

/** @param {ContractItem} item */
const weightOf = (item) => (item.critical ? 2 : 1);

/**
 * @typedef {"met" | "unmet" | "na"} ItemResult
 * @typedef {{ id: AreaId, name: string, weight: number, got: number, max: number }} AreaScore
 */

/**
 * The score out of 100 from one agent's results: per area, the weight of the items met over the weight of the items
 * that apply (critical items count double); then each area by its weight, over the areas that have any item applying.
 * Every item must have a result: an item left out is a harness that did not check it, not an item that does not apply.
 * @param {Record<string, ItemResult>} results
 * @returns {{ total: number, areas: AreaScore[], unmet: string[] }}
 */
export function scoreOf(results) {
  const known = new Set(CONTRACT.map((i) => i.id));
  for (const id of Object.keys(results)) if (!known.has(id)) throw new Error(`parity: no contract item ${id}`);
  const missing = CONTRACT.filter((i) => !(i.id in results)).map((i) => i.id);
  if (missing.length) throw new Error(`parity: no result for ${missing.join(", ")}`);
  /** @type {AreaScore[]} */
  const areas = AREAS.map((a) => ({ ...a, got: 0, max: 0 }));
  for (const item of CONTRACT) {
    const r = results[item.id];
    if (r === "na") continue;
    const area = /** @type {AreaScore} */ (areas.find((a) => a.id === item.area));
    area.max += weightOf(item);
    if (r === "met") area.got += weightOf(item);
  }
  const counted = areas.filter((a) => a.max > 0);
  const weights = counted.reduce((n, a) => n + a.weight, 0);
  const total = weights ? (100 * counted.reduce((n, a) => n + (a.weight * a.got) / a.max, 0)) / weights : 0;
  return { total: Math.round(total * 10) / 10, areas, unmet: CONTRACT.filter((i) => results[i.id] === "unmet").map((i) => i.id) };
}

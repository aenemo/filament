// @ts-check
// What Filament offers an agent session: the client-bridge mode actually in force, the MCP servers the session is
// handed (the upstream's own, the chat's, Filament's toolset), the folders it may read besides its own and the
// steering experiment — decided before the session is opened, and explained on the record after it, so the notes
// claim only what the agent was really given.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentArgs, agentKey, agentTitle, nativeCapable as canGoNative } from "../../../core/catalogues.js";
import { agentSkills } from "./agent-skills.js";
import { grokOffNamed, refusesAtCall } from "./held-calls.js";
import { heldAtStart, heldWanted } from "./own-agents.js";
import { FILAMENT_PR_LINE, FILAMENT_TRAILER } from "../../../core/schema.js";
import { ADDS_HEADER, ADDS_NOTHING_LINE } from "../../../core/conversation.js";
import { filamentsOwn } from "../../../core/browser.js";
import { acpServers, serversFor } from "../chat-servers.js";
import { CLAUDE_HOOK_EVENTS, atDoor, hookAddress, hookTimeoutS, mcpAddress, withSplit } from "../turn-bridge.js";
import { RELAY_ADDRESS_VAR } from "./mcp-relay.js";
import { limitsKey, withLifts } from "../../../core/tool-limits.js";
import { HOOKS_FROM } from "./profile.js";
import { FILAMENT_HANDS, handsOffOf } from "../../../core/tools-off.js";
import { RUNTIME } from "../../../core/runtime.js";

/** Filament's MCP relay over stdio (mcp-relay.js), for an agent that takes no MCP server over HTTP. */
export const RELAY_SCRIPT = fileURLToPath(new URL("./mcp-relay.js", import.meta.url));
/**
 * Whether the relay works here, which reaches any agent: ACP asks every agent to take MCP over stdio. Off where the
 * install lacks it, or where FILAMENT_MCP_RELAY=off keeps it off: an agent that takes no MCP server over HTTP then
 * goes without Filament's tools.
 */
export const relayHere = () => process.env.FILAMENT_MCP_RELAY !== "off" && existsSync(RELAY_SCRIPT);
/** Why the relay doesn't work here, in the record's words. */
const relayAway = () => (process.env.FILAMENT_MCP_RELAY === "off" ? "is off here (FILAMENT_MCP_RELAY=off)" : `is missing from its install (${RELAY_SCRIPT})`);

/**
 * Filament's own server as an agent that takes MCP over stdio alone starts it: the relay, on the program Filament runs on
 * — the desktop app's own as Node — given the address it carries the agent's messages to in its variable, which only
 * its own user can read: a command line anyone on the computer can, and the address holds the session's token (the
 * review of 11-10). A chat's server at Filament's MCP door goes so too, under its own name (`relayGiven`).
 * @param {string} url @param {{ name?: string, execPath?: string, electron?: boolean }} [o]
 */
export const relayServer = (url, { name = "filament", execPath = RUNTIME.execPath, electron = RUNTIME.electron } = {}) => ({
  name,
  command: execPath,
  args: [RELAY_SCRIPT],
  env: [{ name: RELAY_ADDRESS_VAR, value: url }, ...(electron ? [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }] : [])],
});
/**
 * A chat's server at Filament's MCP door as an agent that takes MCP over stdio alone is given it (chat-servers.js
 * `serversFor`): the relay to its address, under its own name.
 * @param {{ name: string, url: string }} s @returns {import("../chat-servers.js").Given}
 */
export const relayGiven = ({ name, url }) => {
  const r = relayServer(url, { name });
  return { name, command: r.command, args: r.args, env: Object.fromEntries(r.env.map((e) => [e.name, e.value])), headers: {} };
};

/**
 * The bytes an agent's servers' tools share, as its profile's probed tool limits say (core/tool-limits.js `budget`);
 * null where it keeps them all, or its limits were never probed.
 * @param {{ toolLimits?: { budget: { bytes: number } | null } | null } | null | undefined} profile
 */
export const budgetOf = (profile) => profile?.toolLimits?.budget?.bytes ?? null;

/**
 * Where an agent's program keeps what it reads its own skills from, beside the session's folders (agent-skills.js): for
 * Antigravity its folder and its app-data folder in it, as its command line names them (`--gemini-dir`: an added
 * account's, which `agentArgs` puts there, or one its arguments name, else `~/.gemini`; `--app-data-dir`, as Filament
 * starts it), each the last it names, as its own `--opt value` or `--opt=value`. None for another agent.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} upstream @param {{ command?: string, args?: string[], home?: string } | null | undefined} acp
 * @returns {{ geminiDir: string | null, appDataDir: string | null }}
 */
export function skillPlaces(upstream, acp) {
  if (agentKey({ ...upstream, acp: acp ?? upstream?.acp }) !== "antigravity-acp") return { geminiDir: null, appDataDir: null };
  const args = agentArgs(acp ?? {}).map(String);
  /** The last value its command line gives `opt`. @param {string} opt */
  const given = (opt) => {
    let v = null;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === opt && args[i + 1]) v = args[++i];
      else if (args[i].startsWith(`${opt}=`) && args[i].length > opt.length + 1) v = args[i].slice(opt.length + 1);
    }
    return v;
  };
  return { geminiDir: given("--gemini-dir") || join(homedir(), ".gemini"), appDataDir: given("--app-data-dir") };
}

/**
 * The servers a session is given beside Filament's own, each of the chat's at Filament's MCP door (`base`'s) at an
 * address that names the session's split of its agent's budget for its servers' tools (`key`, http/mcp.js `splitFor`,
 * s6 g-agy) — over HTTP, or through the relay —, so the door lists it its share, the rest at Filament's own door.
 * Another is given as it is: every server the chat or the agent's card names reaches it through the door.
 * @param {any[]} servers  ACP's shape (`acpServers`) @param {string} base @param {string} key
 */
export function splitGiven(servers, base, key) {
  return servers.map((s) => {
    if (atDoor(base, s.url)) return { ...s, url: withSplit(s.url, key) };
    const relayed = s.args?.[0] === RELAY_SCRIPT && Array.isArray(s.env) ? s.env.find((/** @type {any} */ e) => e?.name === RELAY_ADDRESS_VAR) : null;
    if (relayed && atDoor(base, relayed.value)) return { ...s, env: s.env.map((/** @type {any} */ e) => (e === relayed ? { ...e, value: withSplit(e.value, key) } : e)) };
    return s;
  });
}

/**
 * The raw SDK messages a turn asks Claude's adapter for (HarnessV3-ACP AC1-2): the model's own messages, the tool
 * results it read, the turn's result, compaction's boundaries, a background task's end, each model call's start
 * (`status`) and Claude's word for whether it is working; and each change of the plan's windows (AC3-6), which the
 * adapter otherwise forwards only once the turn has used some context, so a window spent before the first answer
 * would go unsaid. A task's start, change and progress, and the model's thinking so far, say the work while it runs
 * (HarnessV3-FailurePoints §5.1 item 2). The conversation begun again (`conversation_reset`: a /clear, a plan's way on
 * with a fresh context) begins the session's running totals again. Never the stream's events: the updates carry those.
 */
const RAW_SDK_MESSAGES = [
  { type: "assistant" },
  { type: "user" },
  { type: "result" },
  { type: "conversation_reset" },
  { type: "system", subtype: "compact_boundary" },
  { type: "system", subtype: "task_notification" },
  { type: "system", subtype: "task_started" },
  { type: "system", subtype: "task_updated" },
  { type: "system", subtype: "task_progress" },
  { type: "system", subtype: "thinking_tokens" },
  { type: "system", subtype: "status" },
  { type: "system", subtype: "session_state_changed" },
  { type: "rate_limit_event" },
];

/**
 * What Claude Code keeps free under its auto-compact window: it makes room once its context is within this of the
 * window (HarnessV4_Tasks A3). So the window a session is given is its chat's line plus this, and Claude Code acts
 * at the line. Seen live (Claude Code under claude-agent-acp 0.87.0, the logs page has the drive): given 113,000 it
 * made room three times in one turn, each on the step that crossed 80,000 — the last count it let pass was 77,663,
 * the counts it acted at 80,350 to 82,522.
 */
export const CLAUDE_COMPACT_RESERVE = 33_000;
/**
 * The auto-compact windows Claude Code takes. One under the least is ignored whole, not raised to it: given 83,000
 * it read on to 93,852 and never made room. Its own `/autocompact` names both ends ("100k–1M tokens"); the least
 * was driven, the most was not.
 */
export const CLAUDE_COMPACT_WINDOWS = { least: 100_000, most: 1_000_000 };

/**
 * Claude Code's own sub-agent tool, by both its names (`Agent`, `Task` before it), which a session that is offered
 * Filament's agent tool (the owner's list of 11-08), or runs a sub-agent
 * (which launches none, as the loop's own never do: the owner's of 11-25) is opened without.
 * Claude's adapter (0.87.0) adds the session's `disallowedTools` to its own.
 */
export const CLAUDE_OWN_AGENTS = Object.freeze(["Agent", "Task"]);
/**
 * Claude Code's own timers (x50), which live in its process alone — gone once Filament lets an idle agent's process go
 * (bridge.js `sweep`), or on a restart, so a wake set for later never came: a session Filament's server serves as a
 * chat's agent or a sub-agent is opened without them. The chat's own agent comes back with Filament's
 * come_back instead (agent/come-back.js), kept across both.
 */
export const CLAUDE_OWN_WAKES = Object.freeze(["CronCreate", "CronDelete", "CronList", "ScheduleWakeup"]);
/**
 * Claude Code's own question to the person, which a sub-agent is opened without (the parity plan's k4, TL-15), as the
 * loop's sub-agent goes without its ask (agent/tools.js `SUBAGENT_OFF`): nobody answers a question mid-task, and it puts
 * what is open in its report.
 */
export const CLAUDE_OWN_ASK = Object.freeze(["AskUserQuestion"]);
/**
 * Claude Code's own tools by the loop's switch that stands for them (k13, the parity contract's SS-28): a chat whose
 * person switched one off (`loop.tools`) has its session opened without them, as the loop goes without its own hand,
 * and its standing context names them. Its plan is its todo list and its task tools both (claude.exe of
 * claude-agent-sdk 0.3.300 carries the two). Its background shells go by their variable (`CLAUDE_OFF.background`) with
 * `bash_background`. `bash_output` and `bash_kill` hold nothing back: Claude Code's tools for a shell's output and its
 * end are named otherwise from one release to the next, and serve its own sub-agents too.
 */
export const CLAUDE_HELD_FOR = Object.freeze({
  read: Object.freeze(["Read"]),
  write: Object.freeze(["Write"]),
  edit: Object.freeze(["Edit", "NotebookEdit"]),
  bash: Object.freeze(["Bash"]),
  powershell: Object.freeze(["PowerShell"]),
  grep: Object.freeze(["Grep"]),
  glob: Object.freeze(["Glob"]),
  ask: Object.freeze(["AskUserQuestion"]),
  plan: Object.freeze(["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]),
  web_fetch: Object.freeze(["WebFetch"]),
  web_search: Object.freeze(["WebSearch"]),
});
/**
 * The loop's switches whose flip changes what an agent's session over ACP opens with, so it is opened again and its
 * prompt cache written anew (k13; the print asks first, agent/prefix.js): Filament's own tools its server lists to it
 * (app/acp-turn.js `toolsAt` — the checklist with the graph, the visuals, the artifact tool, the project's Space, the
 * team, flow and thread tools), and, where its adapter holds its own back (`holds`: Claude's, `rawMessages`), those
 * `CLAUDE_HELD_FOR` names — in native mode (`native`) only those of a built-in it keeps (`CLAUDE_KEPT_IN_NATIVE`), the
 * rest being off already. `bash_background` moves none: Filament's agent tool or a sub-agent's run, one of
 * which every harness chat's agent is given, keeps its background shells off already (`CLAUDE_OFF.background`). And
 * what of Filament's the session is given whose coming or going opens it again (k19, prefix.js `AGENT_GIVES`): the
 * browser, memory's tools and the skill tool (the bridge's `switched`); Filament's file tools where it is given them
 * (`hands`: native or steering mode, k18, core/tools-off.js `FILAMENT_HANDS`); and those whose flip moves what its
 * agent's process starts with (`atStart`: own-agents.js `switchesAtStart`), its session opened again in another.
 * @param {{ holds?: boolean, native?: boolean, hands?: boolean, atStart?: readonly string[] }} [o] @returns {readonly string[]}
 */
export const acpSessionSwitches = ({ holds = false, native = false, hands = native, atStart = [] } = {}) => [
  ...new Set([
    ...ACP_SWITCHES,
    ...(holds ? Object.entries(CLAUDE_HELD_FOR).filter(([, tools]) => !native || tools.some((t) => CLAUDE_KEPT_IN_NATIVE.includes(t))).map(([n]) => n) : []),
    ...(hands ? Object.keys(FILAMENT_HANDS) : []),
    ...atStart,
  ]),
];
const ACP_SWITCHES = Object.freeze(["plan", "show_visual", "artifact", "space", "flow", "thread", "browser", "memory", "skill"]);
/**
 * The variables that switch Claude Code's own ways off where Filament's stand in for them (the owner's list of 11-08;
 * read in claude.exe of claude-agent-sdk 0.3.300, its environment flags): its auto memory, its background tasks and its
 * artifacts; and its word to its model of a stretch of steps with no words to the person (its silent-turn reminder,
 * k10: probed offline on 0.93.0, scripts/parity-probe.mjs `reminders` — 0 silences it, 1 turns it on for a model it
 * leaves out); and its CLAUDE.md files, every one, where the chat's instruction files are off (`instructions.load`,
 * probed 12-17: its requests carry none of them).
 */
export const CLAUDE_OFF = Object.freeze({
  memory: Object.freeze(["CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1"]),
  instructions: Object.freeze(["CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1"]),
  background: Object.freeze(["CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "1"]),
  artifact: Object.freeze(["CLAUDE_CODE_DISABLE_ARTIFACT", "1"]),
  quiet: Object.freeze(["CLAUDE_CODE_SILENT_TURN_REMINDER", "0"]),
});
/**
 * The variables that lift a cut Claude Code makes of its MCP servers' tools, by the cut (core/tool-limits.js
 * `ToolLimits`): its cap on a tool's description — 4,096 characters declared up front, 16,384 once ToolSearch loads it
 * (claude.exe of claude-agent-sdk 0.3.300 reads the variable before either) —, set wherever a session takes variables of
 * its own (`sessionEnv`), so a long description reaches its model whole under the tool's own name instead of at
 * Filament's door. Probed offline on 0.93.0 (scripts/parity-probe.mjs `limits`, the trait `tools.descriptionLifted`).
 */
export const CLAUDE_LIFT = Object.freeze({ description: Object.freeze(["CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH", "1000000"]) });
/** The ways of `CLAUDE_LIFT` by the cut each lifts, as tool-limits.js `withLifts` takes them: its session's variables. */
export const CLAUDE_LIFTS = Object.freeze({ description: Object.freeze(["env"]) });
/** Claude Code's commit and pull request attribution, hidden: its `attribution` setting, where an empty text hides it. */
export const CLAUDE_NO_ATTRIBUTION = Object.freeze({ commit: "", pr: "" });
/**
 * Claude Code's attribution as Filament's (the owner's of 11-10): its commits end with Filament's co-author line, never
 * its own, and its pull requests say they were made with Filament.
 */
export const CLAUDE_FILAMENT_ATTRIBUTION = Object.freeze({ commit: FILAMENT_TRAILER, pr: FILAMENT_PR_LINE });
/**
 * The session setting that keeps Claude's adapter from compacting a session by itself while it is idle (its
 * `idleCompaction`, from the catalogue's `idleOffFrom`): only this one, as `autoCompactEnabled: false` and the
 * DISABLE_COMPACT variables would also take Claude Code's own compaction, which a full chat needs.
 */
export const CLAUDE_IDLE_OFF = Object.freeze({ idleCompaction: false });
/**
 * The built-ins a native session of Claude Code keeps: its Skill, which loads the skills of its own folders and plugins
 * and those built into it (HarnessV4_Skills_Plan S1-4, k4), and its AskUserQuestion, its question to the person, which
 * Filament puts on the page as its ask (k4: no hand of Filament's asks) — each less where the session holds it back.
 * Claude's adapter takes the session's `tools` before `disableBuiltInTools`.
 */
export const CLAUDE_KEPT_IN_NATIVE = Object.freeze(["Skill", "AskUserQuestion"]);

/**
 * Claude Code's variable of the headers it sends with every model call, `Name: value` a line (read in claude-agent-acp
 * 0.93.0): Filament's ask to add nothing rides it (proxy-twice, core/conversation.js `addsNothing`), so a model call that comes back
 * through Filament's door, where the person's own settings point Claude Code there, gets none of Filament's additions
 * again.
 */
export const CLAUDE_HEADERS_VAR = "ANTHROPIC_CUSTOM_HEADERS";
/**
 * Claude Code's variable of the address its model calls go to, which Settings › Connect has the person set to Filament's:
 * with none set anywhere they go to Anthropic. Filament's ask rides the calls that come back to Filament's door and no
 * other (the review of 11-11: Anthropic and the person's own gateway saw it on every call).
 */
export const CLAUDE_BASE_VAR = "ANTHROPIC_BASE_URL";
/**
 * Whether an address is Filament's door, as a coding agent's own settings name where its model calls go: at any place
 * Filament is reached (`places`, the server's `ownPlaces`: every port it listens on, this machine's names and addresses,
 * where Tailscale serves it — Settings › Connect writes the address its page was opened at); else, for a bridge no server
 * told them, at the address a turn was given Filament's own server at (`base`, its `mcpBase`), on this machine. Null where
 * neither is known: nothing is asked of anyone.
 * @param {(() => { ports: number[], names: string[], origins: string[] }) | null | undefined} places @param {string | null} [base]
 * @returns {((url: string) => boolean) | null}
 */
export function filamentsDoor(places, base = null) {
  if (typeof places === "function")
    return (url) => {
      const o = places();
      return filamentsOwn(url, o.ports, o.names, o.origins);
    };
  if (!base || !URL.canParse(base)) return null;
  const at = new URL(base);
  const port = Number(at.port || (at.protocol === "https:" ? 443 : 80));
  return (url) => filamentsOwn(url, port, [at.hostname]);
}
/** Whether headers name Filament's ask, whatever they ask of it. @param {unknown} headers */
const namesAsk = (headers) => new RegExp(`^\\s*${ADDS_HEADER}\\s*:`, "im").test(String(headers ?? ""));
/**
 * Headers with Filament's ask to add nothing after them, once: the person's own kept, as Claude Code takes one variable
 * for them all. @param {unknown} own
 */
export function withAddsNothing(own) {
  const s = String(own ?? "").replace(/\s+$/, "");
  if (namesAsk(s)) return s;
  return s ? `${s}\n${ADDS_NOTHING_LINE}` : ADDS_NOTHING_LINE;
}
/**
 * A variable among those a process starts with, its name matched as its system matches it: in any case on Windows.
 * @param {Record<string, unknown>} env @param {string} name  in capitals @param {boolean} win
 */
const startedWith = (env, name, win) => (win ? Object.entries(env).find(([k]) => k.toUpperCase() === name)?.[1] : env[name]);
/**
 * Whether Claude Code's model calls go to Filament's door (`door`, `filamentsDoor`): by the address its own settings set
 * (`claudeSettingsVar`), else its process's variable (`env`: what it starts with, agent-process.js `agentEnv`); with none
 * set they go to Anthropic. Without a `cwd`, as its process stands before any session's folder is known. Never where
 * Filament's address is not known.
 * @param {{ cwd?: string | null, env?: Record<string, string | undefined>, read?: (file: string) => string, door?: ((url: string) => boolean) | null, win?: boolean }} [o]
 */
export function claudeAtDoor({ cwd = null, env = process.env, read, door = null, win = process.platform === "win32" } = {}) {
  if (!door) return false;
  const at = claudeSettingsVar(CLAUDE_BASE_VAR, { cwd, env, read }) ?? startedWith(env, CLAUDE_BASE_VAR, win);
  return typeof at === "string" && door(at.trim());
}
/**
 * The variables Claude Code's process starts with: its launch's as they are, and where its model calls go to Filament's
 * door (`claudeAtDoor`: the address its launch names, else the one it inherits, its account's own settings over both) its
 * headers with Filament's ask after the person's own — the launch's, else Filament's own environment's, which the process
 * inherits unless its upstream's `envRemove` names them (agent-process.js `agentEnv`; the review of c04dd3507: a variable
 * taken out came back with the ask). Names match as `agentEnv` matches them: in any case on Windows, the launch's own
 * name for it replaced. Calls that go anywhere else carry nothing of Filament's, and the launch comes back as it was
 * given (the review of 11-11).
 * @param {Record<string, unknown>} env
 * @param {{ base?: Record<string, string | undefined>, remove?: unknown, win?: boolean, door?: ((url: string) => boolean) | null, read?: (file: string) => string }} [o]
 */
export function claudeLaunchEnv(env, { base = process.env, remove = [], win = process.platform === "win32", door = null, read } = {}) {
  /** @param {unknown} k */
  const fold = (k) => (win ? String(k).toUpperCase() : String(k));
  /** A variable as the process starts with it: the launch's own name for it and its value there, else the one inherited. @param {string} variable */
  const starts = (variable) => {
    const name = fold(variable);
    const own = Object.keys(env).find((k) => fold(k) === name);
    const removed = Array.isArray(remove) && remove.some((k) => fold(String(k ?? "").trim()) === name);
    const inherited = removed ? undefined : Object.entries(base).find(([k]) => fold(k) === name)?.[1];
    const value = own != null ? env[own] : inherited;
    return { own, value: value == null ? undefined : String(value) };
  };
  if (!claudeAtDoor({ env: { [CLAUDE_BASE_VAR]: starts(CLAUDE_BASE_VAR).value, CLAUDE_CONFIG_DIR: starts("CLAUDE_CONFIG_DIR").value }, read, door, win: false })) return env;
  const headers = starts(CLAUDE_HEADERS_VAR);
  const rest = Object.fromEntries(Object.entries(env).filter(([k]) => k !== headers.own));
  return { ...rest, [CLAUDE_HEADERS_VAR]: withAddsNothing(headers.value) };
}
/**
 * The person's own headers a session's settings are to say for Claude Code (`ownHeaders`, null where they need say none),
 * and whether that session's model calls go to Filament's door (`atDoor`, `claudeAtDoor` by its folder's settings too:
 * a project's may send them another way than the process's variable does), where Filament's ask rides after them. Their
 * settings' own headers stand over the process's variable: at the door they are said with the ask, in the tier over
 * them, and elsewhere they stand by themselves. With none of theirs the process's variable speaks, and the settings say
 * its own headers (`env`: the variables it starts with, without Filament's ask) only where it started the other way
 * (`started`, the variables it was started with, `claudeLaunchEnv`): with the ask and this session's calls go elsewhere —
 * an empty value where it has none, which stands over the ask — or without it and they go to the door.
 * @param {{ cwd?: string | null, env?: Record<string, string | undefined>, read?: (file: string) => string, door?: ((url: string) => boolean) | null, started?: Record<string, unknown> | null, win?: boolean }} [o]
 * @returns {{ ownHeaders: string | null, atDoor: boolean }}
 */
export function claudeSessionHeaders({ cwd = null, env = process.env, read, door = null, started = null, win = process.platform === "win32" } = {}) {
  const atDoor = claudeAtDoor({ cwd, env, read, door, win });
  const theirs = claudeSettingsHeaders({ cwd, env, read });
  if (theirs != null) return { ownHeaders: atDoor ? theirs : null, atDoor };
  const asked = namesAsk(started?.[CLAUDE_HEADERS_VAR]);
  return { ownHeaders: asked === atDoor ? null : String(startedWith(env, CLAUDE_HEADERS_VAR, win) ?? ""), atDoor };
}
/**
 * A session's options with the person's own headers in its settings (`own`, `claudeSessionHeaders`), Filament's ask
 * after them where the session's model calls go to Filament's door (`atDoor`), or without any where they need say none:
 * what a session opened again from its record is given — the record keeps none of them, as they may carry a secret
 * (sessions.js `keptOpened`). One whose options hold no settings takes none.
 * @param {any} meta @param {string | null} own @param {boolean} [atDoor]
 */
export function withSettingsHeaders(meta, own, atDoor = false) {
  const options = meta?._meta?.claudeCode?.options;
  if (!options?.settings) return meta;
  const { env: _, ...settings } = options.settings;
  const next = own != null ? { ...settings, env: { [CLAUDE_HEADERS_VAR]: atDoor ? withAddsNothing(own) : own } } : settings;
  return { ...meta, _meta: { ...meta._meta, claudeCode: { ...meta._meta.claudeCode, options: { ...options, settings: next } } } };
}
/** Parsed Claude Code JSON files (`settings.json`, `settings.local.json`, `installed_plugins.json`), kept while each stands. @type {Map<string, { key: string, value: any }>} */
const claudeJsonCache = new Map();
const CLAUDE_JSON_RACY_MS = 3_000;
/** Read a Claude Code JSON file via the stat cache unless a test injected a custom `read`. @param {string} file @param {((file: string) => string) | undefined} read */
function readClaudeJson(file, read) {
  if (read) return JSON.parse(read(file));
  const st = statSync(file);
  const key = `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
  const hit = claudeJsonCache.get(file);
  if (hit && hit.key === key) {
    claudeJsonCache.delete(file);
    claudeJsonCache.set(file, hit);
    return hit.value;
  }
  const value = JSON.parse(readFileSync(file, "utf8"));
  claudeJsonCache.delete(file);
  if (st.size <= 1 << 20 && Math.max(st.mtimeMs, st.ctimeMs) <= Date.now() - CLAUDE_JSON_RACY_MS) {
    claudeJsonCache.set(file, { key, value });
    if (claudeJsonCache.size > 64) claudeJsonCache.delete(/** @type {string} */ (claudeJsonCache.keys().next().value));
  }
  return value;
}

/**
 * A variable the person's own Claude Code settings set (`env.<name>`), which Claude Code lays over its process's
 * variables: the session folder's local settings over its project's over the person's own (CLAUDE_CONFIG_DIR, else
 * ~/.claude); null where none sets it. A file that cannot be read or parsed sets nothing.
 * @param {string} name
 * @param {{ cwd?: string | null, env?: Record<string, string | undefined>, read?: (file: string) => string }} [o]
 * @returns {string | null}
 */
export function claudeSettingsVar(name, { cwd = null, env = process.env, read } = {}) {
  const user = env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const files = [...(cwd ? [join(cwd, ".claude", "settings.local.json"), join(cwd, ".claude", "settings.json")] : []), join(user, "settings.json")];
  for (const file of files) {
    try {
      const v = readClaudeJson(file, read)?.env?.[name];
      if (typeof v === "string") return v;
    } catch {}
  }
  return null;
}
/**
 * The headers the person's own Claude Code settings set (`env.ANTHROPIC_CUSTOM_HEADERS`, `claudeSettingsVar`); null
 * where none sets them.
 * @param {{ cwd?: string | null, env?: Record<string, string | undefined>, read?: (file: string) => string }} [o]
 * @returns {string | null}
 */
export const claudeSettingsHeaders = (o = {}) => claudeSettingsVar(CLAUDE_HEADERS_VAR, o);
/**
 * The variables of `CLAUDE_LIFT` the person's own Claude Code settings set, by name, from the files Claude Code reads
 * them in: the `env` of the session folder's local and project settings, their own (CLAUDE_CONFIG_DIR, else ~/.claude)
 * — none where `user` is false, a session opened without them (`settingSources` project and local) — and their
 * organization's managed file (`claudeManagedSettings`). Claude Code lays them over a session's own, so where one is
 * set, its value stands, not Filament's lift (`planToolset`'s `ownLifts`). A value of any kind counts: what Claude Code
 * makes of one that is no string is not Filament's to guess. Read, never written; a file that cannot be read or parsed
 * sets nothing.
 * @param {{ cwd?: string | null, env?: Record<string, string | undefined>, read?: (file: string) => string, platform?: string, user?: boolean }} [o]
 * @returns {{ ownLifts: Record<string, string>, ownTtl: boolean }}
 */
export function claudeSessionDefaults({ cwd = null, env = process.env, read, platform = process.platform, user = true } = {}) {
  const home = env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const files = [...(cwd ? [join(cwd, ".claude", "settings.local.json"), join(cwd, ".claude", "settings.json")] : []), ...(user ? [join(home, "settings.json")] : []), claudeManagedSettings(platform)];
  /** @type {Record<string, string>} */
  const set = {};
  const named = (/** @type {any} */ vars) => ["CLAUDE_CODE_PROMPT_CACHE_TTL", "CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL", "FORCE_PROMPT_CACHING_5M", "ENABLE_PROMPT_CACHING_1H"].some(key => vars?.[key] != null);
  let ownTtl = named(env);
  for (const file of files) {
    let vars;
    try {
      const settings = readClaudeJson(file, read);
      vars = settings?.env;
      if (settings?.promptCacheTtl != null || settings?.subagentPromptCacheTtl != null || named(vars)) ownTtl = true;
    } catch {
      continue;
    }
    if (!vars || typeof vars !== "object") continue;
    for (const [name] of Object.values(CLAUDE_LIFT)) if (!Object.hasOwn(set, name) && vars[name] != null) set[name] = String(vars[name]);
  }
  return { ownLifts: set, ownTtl };
}

/** The opening options persist across restarts. Even an absent override is part of a warm session's settings.
 * @param {boolean} short @param {boolean} ownTtl @param {any} [prior] @returns {Record<string, string>} */
export function claudeCacheEnv(short, ownTtl, prior) {
  if (ownTtl) return {};
  const key = "CLAUDE_CODE_PROMPT_CACHE_TTL";
  const was = prior?.opened?.sessionMeta?._meta?.claudeCode?.options?.env?.[key];
  if (prior && Date.now() - prior.lastUsed < (was === "5m" ? 300_000 : 3_600_000))
    return was === "1h" || was === "5m" ? { [key]: was } : {};
  return { [key]: short ? "5m" : "1h" };
}
/**
 * What one answer of Filament's hook after a call, and of the one as its turn would end, carries whole to Claude's
 * model (turn-bridge.js `HookMost`): Claude Code keeps a hook's added context whole to 10,000 characters, and past them
 * shows its first 2 KB, the whole saved in a file under its own config folder; a stop's reason went whole at 30,000
 * (claude.exe of claude-agent-acp 0.93, offline: t-hook-cap, 11-27). 9,000 bytes of UTF-8 keeps a margin.
 * @type {import("../turn-bridge.js").HookMost}
 */
export const CLAUDE_HOOK_MOST = Object.freeze({ PostToolUse: 9000, Stop: null });
/**
 * Claude Code's hooks as a session's settings give them (`settings.hooks`): each of its events (CLAUDE_HOOK_EVENTS) at Filament's own server,
 * under the session's MCP address (turn-bridge.js `hookAddress`), with no matcher, so every tool's calls. Over HTTP:
 * Claude Code POSTs the event's payload there and reads the answer, given the event's time to give it (`hookTimeoutS`:
 * HOOK_TIMEOUT_S, a day before a tool call, which may wait for the person's answer, k2, and ten minutes where the
 * person's own hooks run, after a call, as its turn would end and before it compacts, k8). One it cannot reach,
 * answered otherwise than 2xx or past its time, is an error it reads past (http/agent-hooks.js). A change of their time
 * is a change of the session's settings, which opens it again (as any settings' change does: bridge.js `optionsOf`) —
 * none that a restart did not already: Filament's new code runs in a new process, whose agents open each session again
 * with the settings of now.
 * @param {string} mcpUrl  Filament's server's address for the session (`mcpAddress`), its token in it
 */
export const claudeHooks = (mcpUrl) =>
  Object.fromEntries(CLAUDE_HOOK_EVENTS.map((event) => [event, [{ hooks: [{ type: "http", url: hookAddress(mcpUrl, event), timeout: hookTimeoutS(event) }] }]]));
/**
 * The tool call Claude Code's hook before it names (its payload's `tool_name`, `tool_input` and `tool_use_id`), as
 * Claude's adapter announces the same call (claude-agent-acp 0.93.0, its reporters' kinds): its kind, its tool's own
 * name, its input, the files it names and the diff a change shows — so the session's switch reads it as it reads the
 * agent's ask for it (turn-bridge.js `loopCalls`), and its card shows what that ask's would. The call's id is Claude's
 * `tool_use` id, which the adapter's tool call and its ask carry too. Null for a tool whose ask Claude's adapter answers
 * in its own way — its question to the person (AskUserQuestion), its plan (ExitPlanMode), both answered inside its
 * ask, which an allow would skip — and for one Filament's switch never weighs: its own sub-agent, its tasks and
 * skills, a background shell's output; those go on to Claude Code's own ask. An MCP tool is its server's.
 * @param {any} payload
 * @returns {{ toolCallId: string, name: string, kind: string, title: string, rawInput: any, locations: { path: string }[], content: any[] } | null}
 */
export function claudeHookCall(payload) {
  const name = String(payload?.tool_name || "");
  const id = String(payload?.tool_use_id || "");
  if (!name || !id) return null;
  /** @type {any} */
  const input = payload?.tool_input && typeof payload.tool_input === "object" && !Array.isArray(payload.tool_input) ? payload.tool_input : {};
  /** A file the call names, where it names one. @param {unknown} p */
  const at = (p) => (typeof p === "string" && p ? [{ path: p }] : []);
  /** @param {string} kind @param {unknown} title @param {{ locations?: { path: string }[], content?: any[] }} [more] */
  const call = (kind, title, more = {}) => ({ toolCallId: id, name, kind, title: String(title ?? ""), rawInput: input, locations: [], content: [], ...more });
  /** A change's diff as the adapter shows it: the text it replaces (none: written whole) and its replacement. @param {unknown} oldText @param {unknown} newText */
  const diff = (oldText, newText) => (typeof input.file_path === "string" && input.file_path ? [{ type: "diff", path: input.file_path, oldText: typeof oldText === "string" ? oldText : null, newText: String(newText ?? "") }] : []);
  switch (name) {
    case "Bash":
    case "PowerShell":
      return call("execute", input.description || input.command);
    case "Write":
      return call("edit", `Write ${input.file_path ?? ""}`, { locations: at(input.file_path), content: diff(null, input.content) });
    case "Edit":
      return call("edit", `Edit ${input.file_path ?? ""}`, { locations: at(input.file_path), content: diff(input.old_string, input.new_string) });
    case "MultiEdit":
      return call("edit", `Edit ${input.file_path ?? ""}`, { locations: at(input.file_path), content: (Array.isArray(input.edits) ? input.edits : []).flatMap((/** @type {any} */ e) => diff(e?.old_string, e?.new_string)) });
    case "NotebookEdit":
      return call("edit", `Edit ${input.notebook_path ?? ""}`, { locations: at(input.notebook_path) });
    case "Read":
      return call("read", `Read ${input.file_path ?? ""}`, { locations: at(input.file_path) });
    case "Glob":
    case "Grep":
      return call("search", input.pattern);
    case "WebFetch":
      return call("fetch", input.url);
    case "WebSearch":
      return call("fetch", input.query);
  }
  return name.startsWith("mcp__") ? call("other", name) : null;
}
/**
 * A session's options with Filament's hooks in its settings under its MCP address (`claudeHooks`), or without any
 * (`mcpUrl` null): what a session opened again from its record is given, as the record keeps none (their addresses
 * carry the session's token: sessions.js `keptOpened`). One whose options hold no settings takes none. The person's
 * headers stay last, as `planToolset` and `withSettingsHeaders` lay them: the options' words are the session's
 * fingerprint (bridge.js `optionsOf`), and the same settings in another order would open it again.
 * @param {any} meta @param {string | null} mcpUrl
 */
export function withSettingsHooks(meta, mcpUrl) {
  const options = meta?._meta?.claudeCode?.options;
  if (!options?.settings) return meta;
  const { hooks: _, env, ...settings } = options.settings;
  const next = { ...settings, ...(mcpUrl ? { hooks: claudeHooks(mcpUrl) } : {}), ...(env ? { env } : {}) };
  return { ...meta, _meta: { ...meta._meta, claudeCode: { ...meta._meta.claudeCode, options: { ...options, settings: next } } } };
}
/**
 * A session's options with its adapter's idle compaction off (`CLAUDE_IDLE_OFF`), or without the setting (`off`
 * false): what a session opened again from its record is given by the adapter that opens it now, whose version may
 * not be the one the record was written under — as `planToolset` lays it, ahead of the hooks and the headers. One whose
 * options hold no settings takes none.
 * @param {any} meta @param {boolean} off
 */
export function withSettingsIdle(meta, off) {
  const options = meta?._meta?.claudeCode?.options;
  if (!options?.settings) return meta;
  const { idleCompaction: _, hooks, env, ...settings } = options.settings;
  const next = { ...settings, ...(off ? CLAUDE_IDLE_OFF : {}), ...(hooks ? { hooks } : {}), ...(env ? { env } : {}) };
  return { ...meta, _meta: { ...meta._meta, claudeCode: { ...meta._meta.claudeCode, options: { ...options, settings: next } } } };
}
/**
 * Where Claude Code reads its organization's managed settings file on each system (read in claude.exe of
 * claude-agent-sdk 0.3.300).
 * @param {string} [platform]
 */
export const claudeManagedSettings = (platform = process.platform) =>
  platform === "win32" ? "C:\\Program Files\\ClaudeCode\\managed-settings.json" : `${platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code"}/managed-settings.json`;
/**
 * Whether an address is one an `allowedHttpHookUrls` pattern names: `*` alone, any; else the pattern whole, each `*` any
 * run of characters — as near as Filament reads Claude Code's own matcher, which matches a pattern's parts apart.
 * @param {string} url @param {string} pattern
 */
const hookUrlNamed = (url, pattern) => {
  if (pattern === "*") return true;
  const literal = (/** @type {string} */ part) => part.replace(/[.+?^$|()[\]{}\\/]/g, "\\$&");
  return new RegExp(`^${pattern.split("*").map(literal).join(".*")}$`, "i").test(url);
};
/**
 * Why the person's own Claude Code settings may keep Filament's hooks from reaching it, as far as Filament reads them:
 * `disableAllHooks` in any of their files — the session folder's local and project settings, their own
 * (CLAUDE_CONFIG_DIR, else ~/.claude), their organization's managed file (`claudeManagedSettings`) —,
 * `allowManagedHooksOnly` in the managed file, or `allowedHttpHookUrls`, the addresses an HTTP hook may reach, which
 * Claude Code merges across them all, with no pattern that names Filament's hook address. Read, never written: the files
 * are the person's and their organization's. What Filament cannot read — managed settings an MDM profile, the registry
 * or Anthropic's server holds — goes unsaid. → a judge of one hook's address (`planToolset`'s `hooksRefused`): the
 * words why, which name no address (a hook's carries its session's token), or null where nothing Filament read refuses
 * it. A file that cannot be read or parsed says nothing.
 * @param {{ cwd?: string | null, env?: Record<string, string | undefined>, read?: (file: string) => string, platform?: string }} [o]
 * @returns {(url: string) => string | null}
 */
export function claudeHooksRefused({ cwd = null, env = process.env, read, platform = process.platform } = {}) {
  const user = env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const managed = claudeManagedSettings(platform);
  const files = [...(cwd ? [join(cwd, ".claude", "settings.local.json"), join(cwd, ".claude", "settings.json")] : []), join(user, "settings.json"), managed];
  // Read as a hook's address is judged, where Filament gives its hooks at all.
  return (url) => {
    /** @type {{ file: string, s: any }[]} */
    const said = [];
    for (const file of files) {
      try {
        const s = readClaudeJson(file, read);
        if (s && typeof s === "object") said.push({ file, s });
      } catch {}
    }
    const off = said.find(({ s }) => s.disableAllHooks === true);
    const managedOnly = said.find(({ file, s }) => file === managed && s.allowManagedHooksOnly === true);
    const lists = said.filter(({ s }) => Array.isArray(s.allowedHttpHookUrls));
    /** @type {string[]} */
    const patterns = lists.flatMap(({ s }) => s.allowedHttpHookUrls.filter((/** @type {unknown} */ p) => typeof p === "string"));
    if (off) return `${off.file} sets disableAllHooks`;
    if (managedOnly) return `the organization's managed settings (${managedOnly.file}) allow only managed hooks (allowManagedHooksOnly)`;
    if (lists.length && !patterns.some((p) => hookUrlNamed(url, p))) return `allowedHttpHookUrls (${lists.map((l) => l.file).join(", ")}) names no address of Filament's hooks`;
    return null;
  };
}
/**
 * The plugins the person's own Claude Code has on where a session of it runs (plug-twice), by `name@marketplace`: those
 * `enabledPlugins` turns on — their own settings (CLAUDE_CONFIG_DIR, else ~/.claude), the session folder's project and
 * local ones, their organization's managed file (`claudeManagedSettings`), each over the one before — and that its
 * account has installed (plugins/installed_plugins.json in that folder). Claude Code runs their hooks, offers their
 * skills and starts their connectors itself — their hooks only where its settings let a plugin's run: none under
 * `disableAllHooks` in any file it reads, nor under `allowManagedHooksOnly` in the managed one (`hooks` false). `user`
 * false: a session opened without the person's own settings (another machine's agents' chat, `settingSources` project
 * and local) reads none of theirs. Read, never written: the files are the person's and their organization's. A file that
 * cannot be read or parsed says nothing; what Filament cannot read (managed settings an MDM profile, the registry or
 * Anthropic's server holds, a marketplace its organization blocks) goes unweighed, as in `claudeHooksRefused`.
 * @param {{ cwd?: string | null, env?: Record<string, string | undefined>, read?: (file: string) => string, platform?: string, user?: boolean }} [o]
 * @returns {{ on: string[], hooks: boolean }}
 */
export function claudePluginsOn({ cwd = null, env = process.env, read, platform = process.platform, user = true } = {}) {
  const home = env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const managed = claudeManagedSettings(platform);
  const files = [...(user ? [join(home, "settings.json")] : []), ...(cwd ? [join(cwd, ".claude", "settings.json"), join(cwd, ".claude", "settings.local.json")] : []), managed];
  /** Each plugin a file names, as the last to name it says. @type {Map<string, boolean>} */
  const said = new Map();
  let hooks = true;
  for (const file of files) {
    /** @type {any} */
    let s;
    try {
      s = readClaudeJson(file, read);
    } catch {
      continue;
    }
    if (s?.disableAllHooks === true || (file === managed && s?.allowManagedHooksOnly === true)) hooks = false;
    const listed = s?.enabledPlugins;
    if (!listed || typeof listed !== "object" || Array.isArray(listed)) continue;
    for (const [id, on] of Object.entries(listed)) if (typeof on === "boolean" && /^[^@\s]+@[^@\s]+$/.test(id)) said.set(id, on);
  }
  const on = [...said].filter(([, v]) => v).map(([id]) => id);
  if (!on.length) return { on: [], hooks };
  /** @type {any} */
  let installed;
  try {
    installed = readClaudeJson(join(home, "plugins", "installed_plugins.json"), read)?.plugins;
  } catch {
    return { on: [], hooks };
  }
  return { on: installed && typeof installed === "object" ? on.filter((id) => Object.hasOwn(installed, id)).sort() : [], hooks };
}
/**
 * Claude Code's own tools a session of another machine's agents' chat is opened without, as Filament's own agent there
 * is without their like (agent/turn.js AGENTS_CHAT_OFF): the web, its skills, its ways of coming back later, and those
 * that reach the person's own devices, sessions and account (read in claude.exe of claude-agent-sdk 0.3.300). Its
 * artifacts and auto memory go by their variables (`CLAUDE_OFF`).
 */
export const CLAUDE_AGENTS_CHAT_OFF = Object.freeze(["WebFetch", "WebSearch", "Skill", "CronCreate", "ScheduleWakeup", "RemoteTrigger", "PushNotification", "SendMessage", "DesignSync"]);

/**
 * The auto-compact window that makes Claude Code act nearest a line: the line plus what it keeps free, within the
 * windows it takes. → the window, where Claude Code makes room under it (`at`: the line, but for a line under
 * 67,000 or over 967,000), and the record's words for a session opened with it. `side`: a side agent's own line, the
 * default share of its window, which no check between turns stands behind.
 * @param {number} line @param {boolean} [side]
 * @returns {{ window: number, at: number, words: string }}
 */
export function claudeCompactWindow(line, side = false) {
  const { least, most } = CLAUDE_COMPACT_WINDOWS;
  const window = Math.min(most, Math.max(least, line + CLAUDE_COMPACT_RESERVE));
  const at = window - CLAUDE_COMPACT_RESERVE;
  const n = (/** @type {number} */ v) => v.toLocaleString();
  const whose = side ? "its own" : "the session's";
  const words =
    at === line
      ? `acp: Claude Code is given ${side ? "its own compaction line" : "the session's compaction line"}, ${n(line)} tokens (its auto-compact window: ${n(window)}): it makes room by itself when a turn crosses it`
      : at > line
        ? `acp: Claude Code is given the least auto-compact window it takes, ${n(window)} tokens: it makes room by itself at ${n(at)}, past ${whose} ${n(line)}-token compaction line${side ? "" : ", which Filament checks between turns"}`
        : `acp: Claude Code is given the most auto-compact window it takes, ${n(window)} tokens: it makes room by itself at ${n(at)}, before ${whose} ${n(line)}-token compaction line`;
  return { window, at, words };
}

/** The upstream's own MCP servers in ACP's wire shape, for a session opened only to know it opens. @param {any} acp */
export const configuredMcpServers = (acp) => acpServers(serversFor(acp, [], { title: "", http: true, cwd: false }).servers);

/**
 * Whether an agent takes an MCP server over HTTP, as its answer to `initialize` declares
 * (`agentCapabilities.mcpCapabilities.http`). The URL used to be pushed regardless, so on an agent without HTTP MCP
 * support `native` and `steering` silently never connected — and the leak rate then "measured" a session that was never
 * offered tools. An agent that omits the mcpCapabilities object altogether predates the field and keeps the old
 * behaviour: unknown is not "no".
 * @param {any} initResult @returns {boolean}
 */
export const httpMcpOf = (initResult) => {
  const caps = initResult?.agentCapabilities?.mcpCapabilities;
  return !(caps && typeof caps === "object") || caps.http === true;
};

/**
 * The mode Filament's toolset is offered an agent's session in, one reading for the turn's plan (`planToolset`), the
 * bridge's flips and the chat's print (server.js `agentReopensOn`, k18). `hands`: whether it is given Filament's file
 * tools, in either mode.
 * - One that takes no MCP server over HTTP (`mcpHttpOk`) takes Filament's over stdio, as ACP asks every agent to:
 *   through the relay, where the install holds it (`relay`, the review of 11-10).
 * - `native` switches the agent's built-in tools OFF, so it is never in force unless Filament's replacements can reach
 *   it: an agent that cannot take the MCP server would be left with no tools at all.
 * - Rung 2 (P6): with `steering` on, Filament's toolset is offered though the agent keeps its own built-ins, and the
 *   prompt asks it to prefer Filament's. `native` still means the built-ins are actually off — steering only that the
 *   tools are available and asked for — and the two are kept apart everywhere, as the leak rate means something only
 *   where the agent had a choice. `off` wins: it promises the agent never involves the chat client, but a call to a
 *   Filament tool is routed to the client by McpToolServer (which checks the client's tools, not the bridge), so
 *   steering under `off` would break that promise; both knobs sit in the same form, which makes the pair easy to set by
 *   accident (`steeringWanted` says it was).
 * @param {{ acp: any, upstream: any, bridge: string | undefined, mcpHttpOk: boolean, mcpBase?: unknown, relay?: boolean }} o
 */
export function toolsetMode({ acp, upstream, bridge, mcpHttpOk, mcpBase = true, relay = relayHere() }) {
  const nativeCapable = canGoNative(acp, upstream);
  const relayed = !mcpHttpOk && relay;
  const mcpOk = mcpHttpOk || relayed;
  const native = bridge === "native" && nativeCapable && !!mcpBase && mcpOk;
  const steeringWanted = acp?.steering === true && !native;
  const steering = steeringWanted && bridge !== "off" && mcpOk;
  return { nativeCapable, relayed, mcpOk, native, steeringWanted, steering, hands: native || steering };
}

/**
 * Whether a session was opened in native mode, its built-in tools off, as the record of its open says (the bridge's
 * `conv.opened`, kept across a restart): the mode a session goes on in until it is opened again.
 * @param {any} opened
 */
export const openedNative = (opened) => opened?.sessionMeta?._meta?.disableBuiltInTools === true;

/**
 * Decide what this turn offers the agent. Pure apart from the token: the caller applies `bridgeEffective` to the
 * turn and `pending` to its MCP-token map. `profile`: the agent's, with what drives saw of it (`readProfile`).
 * `line`: the chat's compaction line in tokens, where its turn names one (HarnessV4_Tasks A3) — a side agent's own
 * where `side` (its run names the default share of its window, acp-turn.js); `modelConfig`: the
 * agent's environment sets `CLAUDE_MODEL_CONFIG`. → `line`: the line the session is opened with, null where the
 * agent takes none or none was named; `compactWindow`: the window that hands it (`claudeCompactWindow`), with the
 * record's words for it (`lineWords`). `memoryWorks`: memory works in the turn's chat, its tools offered or not.
 * `trailer`: Settings › Agent loop's `sessions.commitTrailer` is on — Claude Code's attribution is Filament's line, else
 * hidden. `relay`: the install holds the relay over stdio (`relayHere`). `ownHeaders`: the person's own headers the
 * session's settings are to say for Claude Code, null where they need say none, and `atDoor`: its model calls go to
 * Filament's door, so Filament's ask rides after them (`claudeSessionHeaders`). `hooksRefused`: why the person's own
 * settings may keep Filament's hooks from Claude Code, by a hook's address (`claudeHooksRefused`); none, nothing read.
 * → `hooksOut`: what `hooksRefused` said of the hooks this session is given, null where it said nothing or none are.
 * `ownLifts`: the variables of `CLAUDE_LIFT` the person's own settings set (`claudeSessionDefaults`), whose cut is then theirs.
 */
export function planToolset({
  acp,
  upstream,
  proc,
  profile,
  turn,
  fullBridge,
  cwd,
  mcpBase,
  memoryWanted,
  memoryWorks = false,
  graphWanted = false,
  reportWanted = false,
  launchWanted = false,
  visualsWanted = false,
  artifactsWanted = false,
  threadWanted = false,
  flowWanted = false,
  browserWanted = false,
  skillsWanted = false,
  askWanted = false,
  spaceWanted = false,
  existingToken,
  notes,
  line = /** @type {number | null} */ (null),
  side = false,
  modelConfig = false,
  trailer = false,
  relay = relayHere(),
  ownHeaders = /** @type {string | null} */ (null),
  atDoor = false,
  hooksRefused = /** @type {((url: string) => string | null) | null} */ (null),
  ownLifts = /** @type {Record<string, string>} */ ({}),
  ownTtl = false,
  prior = /** @type {any} */ (null),
}) {
  let pending = null;
  const mcpHttpOk = httpMcpOf(proc.initResult);
  const { nativeCapable, relayed, mcpOk, native, steeringWanted, steering, hands: toolsetOffered } = toolsetMode({ acp, upstream, bridge: turn.bridge, mcpHttpOk, mcpBase, relay });
  // What is actually in force, as opposed to what was configured. `native` only happens when the agent can switch
  // its built-in tools off AND Filament has an MCP base to hand it, so a configured `native` on an agent that cannot
  // honour it is really `full` — and `full`/`native` with a client that declares no tools falls back to Filament's
  // own hands. The dashboard shows this because the configured value alone would claim a guarantee the turn did
  // not get, which is the one thing a "which mode am I in" display must not do.
  const bridgeEffective = native ? "native" : fullBridge ? "full" : turn.bridge === "off" ? "off" : "prompts";
  // The upstream's own servers and the chat's (HarnessV4_Overnight_Plan OV-D15, OV-D16): ACP carries no server's
  // folder — the chat's start at Filament's MCP door, in the session's — and an address only to an agent that takes MCP
  // over HTTP: one that takes it over stdio alone reaches the chat's through Filament's relay, as it does Filament's own.
  const title = agentTitle(upstream);
  // Another machine's agents' chat (acp-turn.js `fenced`): none of this machine's servers, and Claude Code's own tools
  // that reach past the folder off.
  const fenced = turn.toolsAt?.agentsChat === true;
  // Hands for the toolset, memory's tools whenever memory is on in a chat it works in (`memoryWanted`; the pending
  // context keeps `leftOut` for a chat Memory settings leave out, D4 of 11-01, and `confined`, whether the turn's caller
  // reaches its own project's sessions alone), the task graph's for the session's own agent, a
  // graph task's report for a sub-agent on one,
  // Filament's agent tool for a plain chat whose session offers it, the visual tools for a chat
  // that shows them, the artifact tool for one that makes them, the thread tool and the flow tool for a harness chat's
  // own agent, the browser for the agents of a chat that drives one (HarnessV4_AgentTools_Plan AT-D7), the skill tool
  // for the agents of a chat that offers skills (HarnessV4_Skills_Plan S1-1), the space tool for those of a chat whose
  // project has its Space (the owner's of 11-08, h3), and the background command for a sub-agent (h1, the owner's of
  // 11-08), whatever else it goes without.
  const subWanted = !!turn.toolsAt?.by;
  const wantMcp = mcpOk && (toolsetOffered || memoryWanted || graphWanted || reportWanted || launchWanted || visualsWanted || artifactsWanted || threadWanted || flowWanted || browserWanted || skillsWanted || askWanted || spaceWanted || subWanted);
  // What the session's tools are shaped for: its program's probed limits, less the cuts the variables it is opened with
  // lift where it takes variables of its own (`CLAUDE_LIFT`, laid in its `env` below), so the shapes and the session
  // say one thing. A cut whose variable the person's own settings set is theirs (`ownLifts`): Claude Code lays it over
  // the session's, so its tools are shaped to the cut its program makes without Filament's lift.
  const ownCuts = /** @type {(keyof typeof CLAUDE_LIFT)[]} */ (Object.keys(CLAUDE_LIFT)).filter((cut) => Object.hasOwn(ownLifts, CLAUDE_LIFT[cut][0]));
  const lifts = Object.fromEntries(Object.entries(CLAUDE_LIFTS).map(([cut, ways]) => [cut, ownCuts.includes(/** @type {keyof typeof CLAUDE_LIFT} */ (cut)) ? [] : ways]));
  const limits = profile?.toolLimits && profile.sessionEnv ? withLifts(profile.toolLimits, lifts) : (profile?.toolLimits ?? null);
  const lifting = Object.fromEntries(Object.entries(CLAUDE_LIFT).filter(([cut]) => limits?.lifts?.[/** @type {keyof typeof CLAUDE_LIFT} */ (cut)].length).map(([, set]) => set));
  if (profile?.toolLimits && profile.sessionEnv)
    for (const cut of ownCuts) {
      const [name] = CLAUDE_LIFT[cut];
      if (withLifts(profile.toolLimits, CLAUDE_LIFTS).lifts[cut].length)
        notes.push(`acp: ${title}'s own settings set ${name}, which Claude Code lays over the variables Filament opens its session with: its tools are shaped to the cut its program makes without Filament's lift, the rest of a long ${cut} at Filament's door`);
    }
  // Each at an address that names the agent's probed limits, so Filament's MCP door shapes their tools for its program
  // (core/tool-shape.js, s6 g-shape) — and, given Filament's own server, that the session has its door (s6 g-door).
  const chat = serversFor(acp, turn.toolsAt?.mcp, { title, http: mcpHttpOk, cwd: false, fenced, relay: relayed ? relayGiven : null, shape: { limits, base: String(mcpBase || ""), door: wantMcp } });
  const mcpServers = acpServers(chat.servers);
  const chatWords = [...chat.words];
  // The folders the chat adds for reading (OV-D23), to an agent that takes them: Claude Code's added directories.
  const wantDirs = Array.isArray(turn.toolsAt?.dirs) ? turn.toolsAt.dirs : [];
  const dirs = wantDirs.length && profile?.sessions?.additionalDirectories ? [...wantDirs] : [];
  if (dirs.length) chatWords.push(`acp: ${title} is given the chat's added folder${dirs.length === 1 ? "" : "s"} to read: ${dirs.join(", ")}`);
  else if (wantDirs.length)
    chatWords.push(`acp: ${title} takes no added folders (sessionCapabilities.additionalDirectories), so the chat's are named in its context instead (SS-02): it reads them only as its own rules let it`);

  const mcpToken = existingToken || randomBytes(12).toString("hex");
  // Steering under `off` is refused (`toolsetMode`), and the record says why, rather than quietly doing something the
  // setting says it will not.
  if (steeringWanted && !steering && turn.bridge === "off")
    notes.push(
      `acp: steering is on but clientBridge is "off", which promises the chat client is never involved — steering was skipped. Use prompts or full to steer.`,
    );
  // One note for everything the missing capability cost this turn, so the record explains a `full` where `native`
  // was configured, a steering setting with nothing to measure, and memory tools that never arrived — and does not
  // claim any of them. Written only when something was actually wanted; an agent nobody asked for MCP loses nothing.
  if (!mcpOk && (turn.bridge === "native" || acp.steering === true || memoryWanted || graphWanted || reportWanted || launchWanted || visualsWanted || artifactsWanted || threadWanted || flowWanted || browserWanted || skillsWanted || askWanted || spaceWanted || subWanted)) {
    const lost = [
      turn.bridge === "native" && nativeCapable
        ? "the native toolset (built-in tools left on; behaving as full)"
        : null,
      acp.steering === true ? "steering (nothing offered, so no leak rate)" : null,
      memoryWanted ? "the memory tools" : null,
      graphWanted ? "the task graph's tool" : null,
      reportWanted ? "the task's report tool" : null,
      launchWanted ? "Filament's agent tool (its sub-agents, and the saved agents it may ask)" : null,
      visualsWanted ? "the visual tools (show_visual, visual_guide)" : null,
      artifactsWanted ? "the artifact tool" : null,
      threadWanted ? "the thread tool (chats linked to the chat)" : null,
      flowWanted ? "the flow tool (flows beside the chat)" : null,
      browserWanted ? "the browser (the chat's Browser pane)" : null,
      skillsWanted ? "the skill tool (the chat's skills)" : null,
      askWanted ? "Filament's ask (its questions to the person)" : null,
      spaceWanted ? "the space tool (the project's Space)" : null,
      subWanted ? "background_command (its long commands, run by Filament)" : null,
    ].filter(Boolean);
    notes.push(
      `acp: this agent declares no HTTP MCP support (mcpCapabilities.http), and Filament's relay over stdio ${relayAway()}, so Filament's MCP server was not offered: ${lost.join(", ")}`,
    );
  }
  // `native` on the pending context means "list the file tools", not "the built-ins are off" — steering needs the
  // former without the latter.
  // The person's switches off (`loop.tools`), and Filament's file tools they stand for, where the session is given them
  // (k18): kept from its list, refused when called, and named in its standing context (`offNamed`).
  const switchedOff = new Set(Array.isArray(turn.toolsAt?.off) ? turn.toolsAt.off : []);
  const handsOff = toolsetOffered ? handsOffOf(switchedOff) : [];
  // An agent that keeps only so much of its servers' tools (`budgetOf`: Antigravity, past its budget the heaviest go
  // unseen), given Filament's server: the bridge splits that budget as the session opens (http/mcp.js `splitFor`, s6
  // g-agy) — Filament's core set first, then the lightest of every server's —, the rest at Filament's door.
  const budget = wantMcp ? budgetOf(profile) : null;
  // What its own skills take of that budget, where they share it (Antigravity's, its own built-in ones among them): each
  // read where its program reads them and weighed as it weighs them (agent-skills.js), so they stay whole beside the
  // tools Filament declares, which are weighed within the rest.
  const ownSkills = budget ? agentSkills(limits, { cwd, added: dirs, ...skillPlaces(upstream, acp) }) : null;
  const reserve = ownSkills?.bytes ?? 0;
  if (budget) {
    chatWords.push(`acp: ${title} keeps about ${Math.round(budget / 1000)} KB of its MCP servers' tools and its own skills and leaves the rest out of its prompt unseen: Filament declares within it its core tools first, then the lightest of every server's, and the rest are reached through its mcp tool`);
    if (ownSkills?.skills.length) chatWords.push(`acp: ${title}'s own skills (${ownSkills.skills.length}, its built-in ones among them) take ${(reserve / 1000).toFixed(1)} KB of it: Filament's tools are weighed within the rest, so they stay whole`);
  }
  // The session's door to its chat's servers (http/mcp.js, s6 g-door): where it is given Filament's server and the chat
  // has servers at Filament's MCP door, the chat there, their names, and how the agent is served them — so Filament's
  // server lists the door, its index reaches them, and its words name what the agent's program was not given. Its
  // split's key once the bridge made it.
  const door = wantMcp && chat.door.length && turn.toolsAt?.door ? { chat: String(turn.toolsAt.door), servers: chat.door, shape: limits ? limitsKey(limits) : null, split: /** @type {string | null} */ (null) } : null;
  if (wantMcp) {
    mcpServers.push(mcpHttpOk ? { type: "http", name: "filament", url: mcpAddress(mcpBase, mcpToken), headers: [] } : relayServer(mcpAddress(mcpBase, mcpToken)));
    if (relayed) notes.push(`acp: ${title} takes no MCP server over HTTP (mcpCapabilities.http): Filament's tools reach it over stdio, through Filament's relay`);
    pending = {
      cwd,
      upstream: { id: upstream.id, name: upstream.name || upstream.id, acp },
      at: Date.now(),
      native: toolsetOffered,
      graph: graphWanted,
      report: reportWanted,
      launch: launchWanted,
      visuals: visualsWanted,
      artifacts: artifactsWanted,
      thread: threadWanted,
      flow: flowWanted,
      browser: browserWanted,
      skills: skillsWanted,
      ask: askWanted,
      chain: turn.toolsAt?.chain ?? null,
      // The conversation's key at Filament's MCP door, the one its answers are kept whole under (s6 g-results).
      results: turn.toolsAt?.door ? String(turn.toolsAt.door) : null,
      ...(turn.toolsAt?.leftOut ? { leftOut: true } : {}),
      confined: turn.toolsAt?.confined === true,
      // The sub-agent the session is (its envelope to its lead) and a card without the Space: the agent lists its tools
      // as the session opens, before the turn is the session's, and that list must be the one its turns list after.
      ...(turn.toolsAt?.by ? { by: turn.toolsAt.by } : {}),
      ...(turn.toolsAt?.space === false ? { space: false } : {}),
      // Filament's checklist kept from it where the person switched the loop's plan off (k13).
      ...(Array.isArray(turn.toolsAt?.off) && turn.toolsAt.off.includes("plan") ? { checklist: false } : {}),
      // Filament's file tools kept from its list and refused where the person switched them off (k18).
      ...(handsOff.length ? { handsOff } : {}),
      // What of its agent's budget for its servers' tools its program spends besides, its skills, which the session's
      // split leaves it (s6 g-agy); the split itself the bridge adds as it makes it.
      ...(budget ? { reserve } : {}),
      // What Filament's own tools are shaped for: the agent's program's probed limits, by name (core/tool-shape.js, s6 g-shape).
      ...(limits ? { shape: limitsKey(limits) } : {}),
      // Its door to the chat's servers (s6 g-door).
      ...(door ? { door } : {}),
    };
  }
  // Claude's adapter takes its session options under `_meta.claudeCode`: its raw messages, and the options it hands
  // the Claude Code it runs — `--thinking-display summarized`, as recent models leave their thinking out unless asked
  // (HarnessV3-ACP AC-R2), save where the upstream hides its thoughts. Any agent's session takes `disableBuiltInTools`.
  // Asked of every session this turn opens or reopens, as the adapter reads them there.
  const thinking = profile.thinkingDisplay && acp.thoughts !== "hide" ? { extraArgs: { "thinking-display": "summarized" } } : {};
  // The chat's compaction line, as Claude Code's own auto-compact window (HarnessV4_Tasks A3): session-scoped
  // settings, written to no file. An adapter before 0.93.0 gives its Claude Code `options.settings` in place of the
  // model overrides it reads from `CLAUDE_MODEL_CONFIG`, so an agent whose environment sets that is handed none there;
  // 0.93.0, the one that takes a session's env too (`sessionEnv`), lays them over the overrides.
  const replaces = modelConfig && !profile.sessionEnv;
  const takesLine = profile.compactWindow && line != null;
  if (takesLine && replaces)
    notes.push(
      `acp: the session's compaction line (${line.toLocaleString()} tokens) was not handed to Claude Code: the agent's environment sets CLAUDE_MODEL_CONFIG, whose model overrides the session's settings would replace. Claude Code compacts at its own point; Filament checks the line between turns`,
    );
  const handed = takesLine && !replaces ? line : null;
  const given = handed != null ? claudeCompactWindow(handed, side) : null;
  // A chat's agent offered Filament's agent tool hands work out with it alone (the owner's list of 11-08, issues 5 and
  // 6): with both, the agent reached for its own helper, which Filament's wait knew nothing of — Filament shows nothing
  // of those, the page nothing, and no apply holds their work. Where Filament's server is not offered, its own
  // stays. A sub-agent launches none, as the loop's own never do: one on Claude Code that kept its own tool fanned out
  // nine helpers of its own at its model and effort, some 770 calls in ten minutes nobody saw, and the person's plan's
  // window went with them (the owner's of 11-25). Its adapter takes the tools it blocks as a session opens; a session
  // whose tools flip is opened again.
  // Another machine's agents' chat is opened without its web, skills, ways of coming back and reach of the person's own
  // (`CLAUDE_AGENTS_CHAT_OFF`).
  // Its own timers go wherever Filament's server serves a chat's agent, which comes back with Filament's come_back, or a
  // sub-agent, whose run ends with its report (`CLAUDE_OWN_WAKES`).
  // A sub-agent goes without its own question to the person too (`CLAUDE_OWN_ASK`), as the loop's goes without ask.
  // And a chat whose person switched a tool off goes without Claude Code's own that the switch stands for
  // (`CLAUDE_HELD_FOR`, k13): only an adapter that takes Filament's session options holds them (`rawMessages`).
  // In native mode its built-in tools are off but those it keeps (`CLAUDE_KEPT_IN_NATIVE`): a switch of one already off
  // holds nothing back, and moves no option of its session (k18). Filament's hands a switch stands for are kept from its
  // list instead, where it is given them (`handsOff`).
  const heldOff = profile.rawMessages ? Object.entries(CLAUDE_HELD_FOR).filter(([n, tools]) => switchedOff.has(n) && (!native || tools.some((t) => CLAUDE_KEPT_IN_NATIVE.includes(t)))) : [];
  const blocked = [...new Set([...(subWanted || (launchWanted && wantMcp) ? CLAUDE_OWN_AGENTS : []), ...((launchWanted || subWanted) && wantMcp ? CLAUDE_OWN_WAKES : []), ...(subWanted ? CLAUDE_OWN_ASK : []), ...(fenced ? CLAUDE_AGENTS_CHAT_OFF : []), ...heldOff.flatMap(([, tools]) => tools)])];
  const ownAgents = blocked.length ? { disallowedTools: blocked } : {};
  // Native mode keeps Claude Code's own Skill and its question to the person (`CLAUDE_KEPT_IN_NATIVE`): its adapter makes
  // `disableBuiltInTools` an empty tool list, which turns off every built-in, and takes an explicit list first — its file
  // tools stay Filament's. Less what the session holds back: another machine's agents' chat its Skill, a sub-agent its
  // question; one that keeps neither is given no list.
  const keeps = native ? CLAUDE_KEPT_IN_NATIVE.filter((t) => !blocked.includes(t)) : [];
  const kept = keeps.length ? { tools: keeps } : {};
  // Another machine's agents' chat (acp-turn.js `fenced`, the owner's xd-grants): its Claude Code takes the MCP servers
  // Filament hands it alone (`--strict-mcp-config`) — none of the person's user-level ones, nor the project's own file's —
  // and reads its settings from the project and its local file, never the person's own.
  const theirs = fenced ? { strictMcpConfig: true, settingSources: ["project", "local"] } : {};
  // Claude Code's own ways that Filament's tools stand in for, off where Filament offers them (the owner's list of
  // 11-08): its auto memory wherever Filament's memory works in the chat, its tools offered or not (the owner's of
  // 11-09: two memories never write), its background tasks beside the background command its agent
  // tool brings, or a sub-agent is given (h1) — Claude's own Agent tool, which a sub-agent keeps, then runs each
  // helper in the foreground, inside its call (read in claude.exe of claude-agent-sdk 0.3.300: the variable drops the
  // tool's `run_in_background`, and a launch runs in the background only where it is a remote one) — its artifacts
  // beside Filament's artifact tool — by the variables it reads, laid over its environment (`sessionEnv`). Another
  // machine's agents' chat has neither its auto memory nor its artifacts, offered Filament's or not. A session that
  // had them is opened again once, as its options changed.
  // Its background shells go too where the person switched the loop's off (`bash_background`, k13), and its CLAUDE.md
  // files where the chat's instruction files are off (app/acp-turn.js `instructionsOff`).
  const backgroundOff = !!profile.rawMessages && switchedOff.has("bash_background");
  const instructionsOff = turn.toolsAt?.instructionsOff === true;
  const offs = profile.sessionEnv
    ? Object.fromEntries(/** @type {[string, string][]} */ ([((wantMcp && memoryWanted) || memoryWorks || fenced) && CLAUDE_OFF.memory, ((wantMcp && (launchWanted || subWanted)) || backgroundOff) && CLAUDE_OFF.background, ((wantMcp && artifactsWanted) || fenced) && CLAUDE_OFF.artifact, instructionsOff && CLAUDE_OFF.instructions].filter(Boolean)))
    : {};
  if (instructionsOff && !profile.sessionEnv && agentKey(upstream) === "claude-code")
    notes.push(`acp: ${title} reads its CLAUDE.md files still: its adapter takes no variables of a session's own (before 0.93.0), so the chat's instruction files being off reaches Filament's alone`);
  // What the session is opened without of what the person switched off, as the agent knows each (k13, SS-28): Claude
  // Code's own held back and Filament's hands kept from its list (k18) — one name where they share it —, Grok Build's
  // own that Filament refuses at their call (held-calls.js `grokOffNamed`), those its process started without for this
  // turn's switches (own-agents.js `heldAtStart`: Copilot CLI's) — read from the turn, as a tool its process holds for
  // another reason too, Copilot's `sql` for the task graph's checklist, is the person's switch's only where it is off —,
  // its background shells where its adapter takes their variable, and Filament's checklist where the task graph would
  // bring it (agent-tools.js `keepsChecklist`).
  const checklistOff = switchedOff.has("plan") && wantMcp && graphWanted && !subWanted && !reportWanted;
  const startedWithout = heldAtStart(upstream, heldWanted(turn.toolsAt)).switched.filter((n) => (proc.heldNames || []).includes(n));
  const offNamed = [
    ...new Set([...heldOff.flatMap(([, tools]) => tools), ...(refusesAtCall(upstream) ? grokOffNamed([...switchedOff], proc.commandShell ?? null, profile.toolNames ?? null) : []), ...startedWithout, ...handsOff]),
    ...(backgroundOff && profile.sessionEnv && !switchedOff.has("bash") ? ["Bash's run_in_background (its background shells)"] : []),
    ...(checklistOff ? ["Filament's checklist"] : []),
  ];
  // One whose calls of them Filament refuses (held-calls.js) keeps only its skills.
  if (fenced && !profile.rawMessages && refusesAtCall(upstream))
    notes.push(`acp: ${title} takes none of Claude Code's session options, so its own skills stay in another machine's agents' chat; its web search, timers, pictures and the MCP servers of its own config are refused at each call`);
  else if (fenced && !profile.rawMessages)
    notes.push(`acp: ${title} takes none of Claude Code's session options, so what its own files give it (MCP servers, skills, the web) stays in another machine's agents' chat`);
  else if (fenced && !profile.sessionEnv)
    notes.push(`acp: ${title}'s adapter takes no variables of a session's own (before 0.93.0), so its own artifacts and auto memory stay on in another machine's agents' chat`);
  // Its commit and pull request attribution, never its own (the owner's rule: no Co-Authored-By line of Claude's):
  // Filament's line while the switch is on (the owner's of 11-10), else empty, which hides it — in the session settings
  // the line rides, not where CLAUDE_MODEL_CONFIG's overrides would be replaced by them. Where they cannot go, Claude
  // Code writes its own line, as its settings say: said on the record, and Filament's line is still asked in the
  // agent's standing context (app/agent-context.js).
  const attribution = trailer ? CLAUDE_FILAMENT_ATTRIBUTION : CLAUDE_NO_ATTRIBUTION;
  // The person's own headers the session's settings say for Claude Code (`ownHeaders`, `claudeSessionHeaders`), which it
  // lays over the process's variables (`claudeLaunchEnv`): Filament's ask to add nothing rides after them, in the tier
  // over them, where the session's model calls go to Filament's door — and nowhere else, theirs said as they are.
  const headers = ownHeaders != null ? { env: { [CLAUDE_HEADERS_VAR]: atDoor ? withAddsNothing(ownHeaders) : ownHeaders } } : {};
  // Claude Code's hooks at Filament's own server (`claudeHooks`, the hook door: http/agent-hooks.js), each event under
  // the session's MCP address, whose token opens them as it opens the tools: only where Filament's server is offered, over
  // HTTP, as a session offered none holds no token of Filament's — one made up each turn would change the options, and
  // open the session again each turn. They add no words to its prompt nor to its tools; the options they change open a
  // live session again once, its system prompt kept (bridge.js `keepOpening`), and the reopen that adds them writes no
  // more of its prompt cache again than an ordinary turn does (the trait `hooks.resumeKeepsCache`, probed live on
  // 0.93.0: scripts/parity-probe.mjs `hooksResume`). In the session settings the line and
  // the attribution ride, ahead of the person's headers (`withSettingsHooks`).
  const hookAt = profile.hooks && wantMcp && mcpHttpOk && /^https?:\/\//i.test(String(mcpBase || "")) ? mcpAddress(/** @type {string} */ (mcpBase), mcpToken) : null;
  const hooks = hookAt ? { hooks: claudeHooks(hookAt) } : {};
  // A session left idle is never compacted by its adapter (`idleOff`, from 0.106.0): that compaction would spend the
  // person's plan unasked, an hour into a pause, and change the chat behind Filament, which compacts it as the chat's
  // compaction line says. It follows the adapter's version, so a session takes it as its process starts, never mid-way.
  const idle = profile.idleOff ? CLAUDE_IDLE_OFF : {};
  const settings = profile.compactWindow && !replaces ? { attribution, ...(given ? { autoCompactWindow: given.window } : {}), ...idle, ...hooks, ...headers } : null;
  // Where the person's own settings may keep them from Claude Code: what their hook before a call would carry — the
  // person's objection — is not offered (bridge.js, the steer's `vetoes`).
  const hooksOut = hookAt && settings ? (hooksRefused?.(hookAddress(hookAt, CLAUDE_HOOK_EVENTS[0])) ?? null) : null;
  // Where they cannot go, the record says so; where the person's own settings may keep them from Claude Code, so too.
  if (wantMcp && profile.rawMessages && !profile.hooks)
    notes.push(`acp: ${title}'s adapter is given none of Filament's hooks: it is older than ${HOOKS_FROM}, the one read taking them in a session's settings`);
  else if (hookAt && !settings)
    notes.push(`acp: ${title} is given none of Filament's hooks: its session takes no settings of Filament's here${replaces ? " (the agent's environment sets CLAUDE_MODEL_CONFIG, whose model overrides the session's settings would replace)" : ""}`);
  else if (hooksOut) notes.push(`acp: ${title}'s own settings may keep Filament's hooks from reaching it: ${hooksOut}`);
  if (ownHeaders != null && !settings && profile.rawMessages)
    notes.push(
      atDoor
        ? `acp: ${title}'s model calls go to Filament's door, and its session takes no settings of Filament's here: Filament's ask to add nothing (${ADDS_NOTHING_LINE}) does not ride them, and they get Filament's additions again`
        : `acp: ${title}'s model calls here go elsewhere than Filament's door, and its session takes no settings of Filament's: Filament's ask to add nothing (${ADDS_NOTHING_LINE}), which its process started with, rides them there`,
    );
  if (!settings && profile.rawMessages)
    notes.push(
      `acp: ${title}'s commit attribution could not be set (${replaces ? "the agent's environment sets CLAUDE_MODEL_CONFIG, whose model overrides the session's settings would replace" : "its adapter takes no session settings"}): its commits may end with its own Co-Authored-By line`,
    );
  // Claude Code's own word to its model of a stretch with no words to the person (its silent-turn reminder: every model
  // 0.93.0 offers but Haiku, after five such steps, three times a stretch at most), off in every session that takes the
  // variable: Filament says its own to every Claude session (app/acp-turn.js `quiet`, MT-23) — with its next hook, at
  // the end of a tool answer of Filament's, or steered in as a queued prompt where no hook reaches it —, so its model is
  // told once, on every model, at the chat's cadence (`agentLoop.quietSteps`, never where the person set none), and a
  // sub-agent's run, which the loop's never tells, is told by neither. It moves with no turn's input, so it opens no
  // session again but once, as the update changes what one opens with.
  const quietOff = profile.ownQuiet && profile.sessionEnv;
  // And the cuts of its servers' tools its variables lift (`lifting`), as the session's limits say for the shapes.
  const cache = profile.sessionEnv ? claudeCacheEnv(side || subWanted || turn.sessionPurpose === "worker" || turn.sessionPurpose === "job", ownTtl, prior) : {};
  const env = { ...offs, ...(quietOff ? { [CLAUDE_OFF.quiet[0]]: CLAUDE_OFF.quiet[1] } : {}), ...lifting, ...cache };
  const options = { ...(turn.sessionPurpose === "job" ? { persistSession: false } : {}), ...thinking, ...ownAgents, ...kept, ...theirs, ...(Object.keys(env).length ? { env } : {}), ...(settings ? { settings } : {}) };
  const meta = {
    ...(native ? { disableBuiltInTools: true } : {}),
    ...(profile.rawMessages ? { claudeCode: { emitRawSDKMessages: RAW_SDK_MESSAGES, ...(Object.keys(options).length ? { options } : {}) } } : {}),
  };
  const sessionMeta = Object.keys(meta).length ? { _meta: meta } : {};
  return {
    nativeCapable,
    fullBridge,
    mcpOk,
    native,
    steering,
    toolsetOffered,
    wantMcp,
    mcpServers,
    mcpToken,
    // Whether the bridge splits the agent's budget for its servers' tools as the session opens (s6 g-agy), and the split
    // once it has (`split`), and what its program spends of that budget besides.
    budgeted: !!budget,
    /** @type {import("../../../core/ports.js").ToolSplit | null} */
    split: null,
    reserve,
    shape: wantMcp && limits ? limitsKey(limits) : null,
    door,
    sessionMeta,
    dirs,
    chatWords,
    bridgeEffective,
    pending,
    line: handed,
    compactWindow: given?.window ?? null,
    lineWords: given?.words ?? null,
    hooksOut,
    offNamed,
    handsOff,
  };
}

// After the session is established: what was actually offered, on the conversation and on the record.
export function noteToolset({ plan, conv, turn, offeredNow, memoryWanted, pendingMcp, notes }) {
  const { wantMcp, mcpToken, toolsetOffered, steering, native, nativeCapable, mcpOk, fullBridge } = plan;
  // What the session opened with of the chat's servers and folders: said where it opened, with it.
  if (offeredNow) notes.push(...plan.chatWords);
  if (wantMcp) {
    conv.mcpToken = mcpToken;
    // Set only when THIS turn actually handed the agent its MCP servers. Setting them on a plain reuse would make
    // `tools/list` serve file tools to an agent that was never given the URL, and would let the record claim an
    // offer that never happened — which is how a 100% leak rate gets read as evidence about a session that was
    // never offered anything at all.
    if (offeredNow) {
      conv.mcpNative = toolsetOffered;
      conv.steering = steering;
    }
    pendingMcp.delete(mcpToken);
    // Say what was actually offered. The old note claimed memory tools whenever the MCP server was attached and the
    // bridge was not native — which steering now makes false, since it attaches the server for the FILE tools. A
    // session goes on with what it opened with: one opened without memory's tools that could not be opened again since
    // has none.
    if (memoryWanted && (offeredNow || conv.toolsMemory === true))
      notes.push(
        toolsetOffered
          ? "memory: Filament's memory tools (search, sessions, load, remember, forget) are available through the same MCP server as its file tools"
          : "memory: the agent can use Filament's memory tools (search, sessions, load, remember, forget) through Filament's MCP server",
      );
  } else if (offeredNow) {
    // Opened with none of Filament's servers (its tools went — a chat Memory settings came to leave out, whose only ones
    // they were): the agent holds no address of Filament's, and the one it had finds the session no more.
    conv.mcpToken = null;
  }
  if (native) {
    notes.push(
      `acp: native toolset: the agent's built-in tools are off; Filament's MCP tools (Read, Write, Edit, Bash, Glob, Grep) run through the client (${turn.clientTools.summary().join(", ") || "no client tools: Filament's own hands"})`,
    );
  }
  // `conv.steering` is the SESSION's truth (set only when the toolset was actually handed over); `steering` is what
  // the config asks for now. They differ exactly when steering was switched on mid-conversation, and the record has
  // to say which is which rather than claim an offer that never reached the agent.
  else if (conv.steering)
    notes.push(
      `acp: steering (Rung 2 experiment): Filament's tools were offered ALONGSIDE the agent's own built-ins, with an instruction to prefer them. The agent may ignore it — the leak rate on this request says how often it did. Executed by ${turn.clientTools.summary().join(", ") || "no client tools: Filament's own hands"}`,
    );
  else if (steering)
    notes.push(
      `acp: steering is switched on, but this agent session was started before it, so it was never offered Filament's tools or the instruction — there is nothing to measure yet. It takes effect on the next new session (a new chat starts one).`,
    );
  // A capable agent that cannot take the MCP server was already explained by the mcpCapabilities note above; the
  // "only for agents that can switch their built-in tools off" reason would be the wrong one for it.
  else if (turn.bridge === "native" && !(nativeCapable && !mcpOk))
    notes.push(
      `acp: clientBridge native is only for agents that can switch their built-in tools off (Claude Code); behaving as full`,
    );
  else if (fullBridge)
    notes.push(
      `acp: client bridge full (${turn.clientTools.summary().join(", ") || "client has no tools; Filament's own hands"})`,
    );
}

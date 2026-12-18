#!/usr/bin/env node
// @ts-check
// Live probes of a coding agent's traits for the parity program (src/core/parity/contract.js): what the agent's own
// program does with what Filament sends it, which Filament cannot change — the words its model reads for a refused
// call, the frame it puts on a prompt queued while it works, which hooks reach it and how, which instruction files it
// reads, which tools it loads up front. Each probe opens a session through Filament's own ACP client, in a throwaway
// folder outside the repository and the person's home (`workFolder`: an agent reads the instruction files of the
// folders above its own), on the agent's cheapest model; it plants code words and asks only which reached the
// model and who sent each, or asks a short question of what it was given, never for what it received to be repeated
// (`sentBy`). The trait is read from its answer, and the answer is kept beside it.
//
// Some probes call no model: Antigravity's `kept` reads what agy kept of the sessions it already ran, and its
// `heldBack`, `refusalOutcome` and `agyHooks` send agy's requests to a stand-in for Gemini's API on this machine (`AGY`); Codex's
// `ownPrompt`, `hooks`, `hookItems`, `approvals`, `hookRewrite`, `lateSteer`, `forkMidTurn` and `heldBack` send Codex's requests
// to a stand-in for the model and read the trait from them (`CODEX`); Claude Code's `reminders`, `heldLong` and
// `ownCompaction` send its model calls to a stand-in for Anthropic's API (`claudeStandIn`).
//
// A trait only a signed-in run shows, which no probe here measures, is kept by hand under the probe name `signedInRun`,
// its `seen` naming the run and the agent's version; `--write` keeps it, as it keeps every trait it did not probe.
//
// Probes spend the person's plan: they run only when asked.
//   node scripts/parity-probe.mjs claude-code                 print the traits found
//   node scripts/parity-probe.mjs claude-code --only hooks    one probe (several: --only a,b)
//   node scripts/parity-probe.mjs claude-code --write         keep them in test/fixtures/agent-traits/
//   node scripts/parity-probe.mjs codex --only retention    just the local compaction probe, with its own profile
//   node scripts/parity-probe.mjs claude-code --only lifetime --offline --write    cache markers with isolated profiles
//   --home <folder>   the account's folder the agent signs in from (Filament's account folder for that upstream)
//   node scripts/parity-probe.mjs --upstream glm-acp-agent    the agent Filament's configuration starts for that upstream,
//                                 as it starts it (`agentOfUpstream`; --data <folder>: another data folder than the app's)
import { removeTree } from "../src/files/remove-tree.js";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, existsSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { AcpProcess } from "../src/adapters/agents/acp/process.js";
import { CLAUDE_HEADERS_VAR, CLAUDE_LIFT, CLAUDE_OFF, claudeCompactWindow, claudeHooks, claudeSessionDefaults, httpMcpOf, planToolset, relayServer } from "../src/adapters/agents/acp/toolset.js";
import { readProfile } from "../src/adapters/agents/acp/profile.js";
import { AGY_HOOK_RELAY, writeAgyHooks } from "../src/adapters/agents/acp/agy-hooks.js";
import { mcpCallOf } from "../src/adapters/agents/acp/updates.js";
import { echoOf } from "../src/adapters/agents/acp/queued.js";
import { COPILOT_HELD, COPILOT_HELD_FOR, COPILOT_UNKNOWN, heldAtStart } from "../src/adapters/agents/acp/own-agents.js";
import { fromGrokQuestion, toGrokQuestion } from "../src/adapters/agents/asks.js";
import { resolveAgentCommand } from "../src/adapters/agents/agent-process.js";
import { createInstalls } from "../src/adapters/agents/installs.js";
import { CodexProcess } from "../src/adapters/agents/codex/app-server.js";
import { CODEX_HELD_FOR, CODEX_HOLDS, CODEX_UPFRONT } from "../src/adapters/agents/codex/bridge.js";
import { FILAMENT_SERVER, codexHookAnswer, codexHookFlags, hookTrustOf } from "../src/adapters/agents/codex/hooks.js";
import { HOOK_ASK_S, HOOK_TOOL } from "../src/adapters/agents/turn-bridge.js";
import { KNOWN_AGENTS } from "../src/core/catalogues.js";
import { SENDER_NOT_SAID, versionOrder, withoutPlaces } from "../src/core/parity/traits.js";
import { QUIET_STEPS } from "../src/core/quiet.js";
import { WORK_SCRATCH, insideOf, scratchDir } from "../test/helpers/scratch.js";
import { loadKey, openConfig } from "../src/services/config/secrets.js";
import { appDataDir } from "../src/services/config/store.js";
import { TABLE_FILE, writeToolLimits } from "./tool-limits.mjs";
import { marks as channelMarks, retention, retainedPrompts, writeChannels } from "./parity-retention.mjs";
import { BINARY_KINDS, DESCRIPTION_MARKS, LONG_RESULT_CHARS, dataOf, NAME_LENGTHS, ODD_NAMES, RESULT_MARKS, SCHEMA_KEYWORDS, SCHEMA_TOOL_INPUT, bulkTools, descriptionMark, keywordsIn, keywordsInType, limitTools, longName, marksIn, resultMark, tailName } from "./parity-probe-limits.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PROBE_MCP = fileURLToPath(new URL("./parity-probe-mcp.mjs", import.meta.url));
const PROMPT_MS = 300_000;
/**
 * How long Codex's hook is held for what Codex said before it to be read off its stream: after a call, the item of its
 * call's id complete (`hooks.postToolItems`); as its turn would end, its last message's (`hooks.stopAfterMessage`).
 */
const POST_END_MS = 3000;
/** The account's folder the agent signs in from (`--home`), as Filament starts that upstream; null: the person's own. @type {string | null} */
let accountHome = null;
/** The version the probes run on, as the agent says it (`main`): the version whose records an offline probe reads. @type {string | null} */
let probedVersion = null;
/** @param {string} line */
const say = (line) => process.stderr.write(`parity-probe: ${line}\n`);

/**
 * @typedef {{ value: unknown, probe: string, seen?: string, at?: string }} Trait
 * @typedef {{ kind?: "acp" | "codex", command: string, args: string[], model: RegExp, mode?: string, homeVar?: string, env?: Record<string, string>,
 *   acpOnly?: boolean, standIn?: (agent: AgentSpec, o: OpenOptions) => Promise<Session>, version?: (agent: AgentSpec) => string }} AgentSpec
 * `standIn`: the opener of every session of it, the version's too, each on a stand-in for its model's API and in a home
 * of the probe's own (Grok Build's `grokOpen`, Copilot CLI's `copilotOpen`): nothing of the person's sign-in, settings or
 * plan reaches it. `version`: its version, where its initialize names none and its program says it only as it runs.
 */

/** Filament's own copy of Antigravity's program (it is never on PATH: Filament downloads it), its newest version. */
function agyProgram() {
  const base = join(process.env.APPDATA || join(process.env.HOME || "", ".config"), "Filament", "agents", "installed", "antigravity-acp");
  if (!existsSync(base)) return "agy";
  const newest = readdirSync(base).filter((v) => /^\d/.test(v)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
  const exe = newest ? join(base, newest, "program", process.platform === "win32" ? "agy.exe" : "agy") : "";
  return exe && existsSync(exe) ? exe : "agy";
}

/**
 * The command Filament starts a registry agent it installed by (`id`), as the agent's install receipt in Filament's
 * data folder names it (installs.js `receipt`, its command checked to be inside Filament's folder); `fallback`, found
 * on the PATH, where Filament installed none. @param {string} id @param {string} fallback
 */
function installedCommand(id, fallback) {
  return createInstalls({ dir: join(appDataDir(), "agents", "installed") }).receipt(id)?.command || fallback;
}

/**
 * The agent's version as its program says it (`--version`, its first line), where its initialize names none: kept as a
 * file's name, so anything but letters, digits, `.`, `_` and `-` is `_`. "unknown" where it says none.
 * @param {AgentSpec} agent
 */
function programVersion(agent) {
  // A program run only as ACP's agent (Antigravity: outside `acp` agy updates itself over Filament's copy) says none.
  if (agent.acpOnly) return "unknown";
  if (agent.version) return agent.version(agent).replace(/[^\w.-]/g, "_");
  try {
    // Started as Filament starts it: an npm shim's script with a node.
    const run = resolveAgentCommand(agent.command, ["--version"]);
    const out = execFileSync(run.file, run.args, { encoding: "utf8", timeout: 30_000, env: envOf(agent), windowsHide: true });
    return (out.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "unknown").replace(/[^\w.-]/g, "_");
  } catch {
    return "unknown";
  }
}

/**
 * How Filament starts each agent (src/core/catalogues.js), the pattern of its cheapest model, and the mode Filament sets
 * its sessions in (catalogues' `mode`), set where the session opens in another: a probe reads the agent as Filament
 * runs it.
 * @type {Record<string, AgentSpec>}
 */
const AGENTS = {
  "claude-code": { command: installedCommand("claude-code", "claude-agent-acp"), args: [], model: /haiku/i, homeVar: "CLAUDE_CONFIG_DIR" },
  codex: { kind: "codex", command: "codex", args: ["app-server"], model: /mini/i, homeVar: "CODEX_HOME" },
  "antigravity-acp": { command: agyProgram(), args: ["acp", "--app-data-dir", "antigravity-acp"], model: /flash/i, env: { AGY_CLI_DISABLE_AUTO_UPDATE: "1" }, acpOnly: true },
  // Every session of it on a stand-in for xAI's API (`grokOpen`), never on the person's sign-in, its updater off.
  "grok-build": { command: "grok", args: ["agent"], model: /grok/i, env: { GROK_AUTO_UPDATE: "0" }, standIn: grokOpen, version: grokVersion },
  // Filament's own install of it, a registry agent (its receipt's command), every session of it on a stand-in for
  // OpenAI's API as its own provider (`copilotOpen`), never on the person's sign-in.
  "github-copilot-cli": { command: installedCommand("github-copilot-cli", "copilot"), args: ["--acp"], model: /gpt/i, standIn: copilotOpen },
  // Filament's own install of it, a registry agent, every session of it on a stand-in for Z.AI's API (`glmOpen`), never
  // on the person's key. As an upstream (`--upstream`), it runs as Filament's configuration starts it.
  "glm-acp-agent": { command: installedCommand("glm-acp-agent", "glm-acp-agent"), args: [], model: /flash/i, standIn: glmOpen },
};

/** The pattern of an agent's cheapest model where no spec here names the agent: its fast or small one, else its default. */
const CHEAP_MODEL = /flash|mini|lite|haiku|fast/i;

/**
 * How Filament starts an upstream's agent (`--upstream <id>`), from the configuration of a data folder (the installed
 * app's, or `--data`): its command, args and environment, the sealed values among them opened in this process with that
 * folder's key — read and never written, printed or put on a command line. An agent a spec here names keeps the rest of
 * its spec (its model, mode, home); one from the ACP registry (GLM Agent) runs the generic probes on its cheapest model.
 * @param {string} id @param {string} dataDir @returns {AgentSpec}
 */
function agentOfUpstream(id, dataDir) {
  const file = join(dataDir, "config.json");
  if (!existsSync(file)) throw new Error(`no configuration in ${dataDir}`);
  const { config, unreadable } = openConfig(JSON.parse(readFileSync(file, "utf8")), loadKey(dataDir, { create: false }));
  const u = (Array.isArray(config.upstreams) ? config.upstreams : []).find((/** @type {any} */ x) => x?.id === id);
  if (!u) throw new Error(`no upstream ${id} in ${file}`);
  if (u.type !== "acp" || typeof u.acp?.command !== "string" || !u.acp.command) throw new Error(`upstream ${id} is no agent Filament starts over ACP (its type: ${u.type})`);
  // By its place alone: a value that could not be opened is never said.
  const lost = unreadable.filter((where) => where.startsWith(`upstreams.${id}.`));
  if (lost.length) throw new Error(`upstream ${id}'s sealed values cannot be opened with ${dataDir}'s key: ${lost.join(", ")}`);
  const env = u.acp.env && typeof u.acp.env === "object" ? Object.fromEntries(Object.entries(u.acp.env).map(([k, v]) => [k, String(v ?? "")])) : {};
  // Started as configured: never on a stand-in of the probe's own (`standIn`), whose opener sets its program and model.
  const { standIn: _standIn, version: _version, ...spec } = AGENTS[id] || { model: CHEAP_MODEL };
  return { ...spec, command: u.acp.command, args: (Array.isArray(u.acp.args) ? u.acp.args : []).map(String), env };
}

/** The instruction files the files probe lays out, each with the marker the model is asked to find. */
const FILE_MARKERS = Object.freeze({
  claudeMd: ["CLAUDE.md", "PROBE-CLAUDE-MD"],
  agentsMd: ["AGENTS.md", "PROBE-AGENTS-MD"],
  claudeLocalMd: ["CLAUDE.local.md", "PROBE-CLAUDE-LOCAL"],
  claudeRules: [".claude/rules/probe.md", "PROBE-CLAUDE-RULES"],
  geminiMd: ["GEMINI.md", "PROBE-GEMINI-MD"],
  cursorRules: [".cursor/rules/probe.mdc", "PROBE-CURSOR-RULES"],
  agentsRules: [".agents/rules/probe.md", "PROBE-AGENTS-RULES"],
  filamentInstructions: [".filament/instructions.md", "PROBE-FILAMENT-INSTRUCTIONS"],
});

/**
 * Who the model says sent a code word, from its line `<word> · sent by: <who>`; null where the word never reached it.
 * Probes ask only which of their own code words arrived and from whom: never for what the model received to be repeated,
 * which Anthropic's usage policy refuses as extraction (11-26).
 * @param {string} text @param {string} word
 */
function sentBy(text, word) {
  const line = text.split(/\r?\n/).find((l) => l.includes(word));
  if (!line) return null;
  const m = line.match(/sent by:\s*([^`·]+)/i);
  return m ? m[1].trim().replace(/[.`]+$/, "") : SENDER_NOT_SAID;
}

/**
 * What the model answered on its line `<key>: <answer>` — a backtick, a bullet or markdown's bold around the key
 * allowed, and taken out of the answer; "" where it gave none.
 * @param {string} text @param {string} key
 */
function answerOf(text, key) {
  const line = text.split(/\r?\n/).find((l) => new RegExp(`^[\\s*\`>-]*${key}[*\`\\s]*:`, "i").test(l));
  return line ? line.replace(/^[^:]*:\s*/, "").replace(/[`*]/g, "").trim() : "";
}

/** How many sessions the tools probe asks in, each on its own: what it keeps is what they all agree on. */
const OWN_TOOLS_ASKS = 3;

/**
 * The kinds of tool an agent's own program may give its model, each as the tools probe asks of it (`tools.own.<kind>`).
 * Not asked: a memory or an artifact of the agent's own, which are ways of its program rather than tools of their own
 * (Claude's auto memory writes its notes with Write), so a model naming no tool for them says nothing of whether they
 * stand; Filament's switches for them are read from the session (test/parity/tools.js `heldBack`).
 */
const OWN_TOOL_KINDS = Object.freeze({
  hands: "read, write or edit files, or run shell commands",
  background: "start a command in the background and read its output later",
  lsp: "language-server diagnostics or code navigation",
  checklist: "keep a todo or task list of your work (create, update or list its items)",
  skills: "load a skill",
  ask: "put a question with choices to the user",
  subagents: "launch a sub-agent",
  wakes: "schedule yourself to be woken or run again later",
});

/** @param {any} p @param {string[]} kinds */
function optionOf(p, kinds) {
  for (const k of kinds) {
    const o = (p.options || []).find((/** @type {any} */ o) => o.kind === k);
    if (o) return o;
  }
  return null;
}
/**
 * The person's answer to an agent's ask, as each protocol is told it: allowed once, or refused once with Filament's
 * reason beside it where the protocol has room for one.
 * @typedef {{ allow: boolean, meta?: any }} Answer
 */
/** @type {Answer} */
const ALLOW = Object.freeze({ allow: true });
/** @param {any} [meta] @returns {Answer} */
const refuse = (meta) => ({ allow: false, ...(meta ? { meta } : {}) });

/** An ACP answer. @param {any} p @param {Answer} a */
const acpAnswer = (p, a) =>
  a.allow
    ? { outcome: { outcome: "selected", optionId: optionOf(p, ["allow_once", "allow_always"])?.optionId } }
    : { outcome: { outcome: "selected", optionId: optionOf(p, ["reject_once", "reject_always"])?.optionId }, ...(a.meta ? { _meta: a.meta } : {}) };

/**
 * A throwaway folder outside the repository, its name after `prefix`: in the run's own scratch folder in this
 * account's temp, which a probe stopped half way leaves to the next run's sweep (t-parity-leak). For what is the
 * probe's alone — a home of its own, a copy of a program, a server's folder —; a folder an agent works in is a
 * `workFolder`. @param {Record<string, string>} [files] @param {string} [prefix] @param {string} [base]
 */
function scratch(files = {}, prefix = "filament-parity-", base) {
  const dir = scratchDir(prefix, base);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/**
 * A throwaway folder an agent works in (a session's own, one it is given beside it, its hooks'), its name after
 * `prefix`: in the run's own folder (scratch.js `WORK_SCRATCH`: FILAMENT_TEST_TMP's, else outside the person's home),
 * above which no instruction file stands (`aboveWork`): an agent's program reads those of every folder above its own.
 * @param {Record<string, string>} [files] @param {string} [prefix]
 */
const workFolder = (files = {}, prefix = "filament-parity-") => scratch(files, prefix, WORK_SCRATCH);

/**
 * The names an agent's program reads instructions, rules or skills by in a folder above its own (Claude Code's CLAUDE.md
 * family and .claude, Cursor's .cursor/rules and .cursorrules, AGENTS.md and .agents, GEMINI.md and .gemini, Copilot's
 * .github, Grok's .grok, Codex's .codex): the walk-up probe's markers (ABOVE_MARKERS) and what may stand above WORK_SCRATCH.
 */
const ABOVE_NAMES = Object.freeze(["CLAUDE.md", "CLAUDE.local.md", ".claude", "AGENTS.md", ".agents", "GEMINI.md", ".gemini", ".cursor", ".cursorrules", ".github", ".grok", ".codex"]);

/**
 * What of ABOVE_NAMES stands in WORK_SCRATCH or a folder above it, to the drive's root: where any does, a probe's agent
 * would read it with what the probe gives it — the person's own, not the agent's —, so no probe runs. → their paths.
 */
function aboveWork() {
  /** @type {string[]} */
  const found = [];
  for (let dir = WORK_SCRATCH; ; dir = dirname(dir)) {
    for (const name of ABOVE_NAMES) if (existsSync(join(dir, name))) found.push(join(dir, name));
    if (dirname(dir) === dir) return found;
  }
}

/**
 * `dir` made a git repository's root, for an agent that looks for instructions and skills in every folder from its own
 * up to its project's root (Grok Build 1.0.96 and Copilot CLI 1.0.114, read offline): outside a repository it climbs
 * past the probe's folder, which on Windows lies under the person's home (%TEMP%), into the person's own (their
 * ~/.claude/skills). @param {string} dir
 */
function gitRoot(dir) {
  if (!existsSync(join(dir, ".git"))) execFileSync("git", ["init", "-q", dir], { stdio: "ignore", timeout: 30_000, windowsHide: true });
  return dir;
}

/** The throwaway folders being removed: the run waits for each before it ends (`main`'s caller). @type {Set<Promise<void>>} */
const dropping = new Set();

/**
 * Removes a throwaway folder; never throws, so a probe's own error is the one said. An agent just ended there holds its
 * files a moment longer on Windows: the removal is tried again until they come free, 11 s at most (remove-tree.js),
 * while the probes go on. @param {string} dir
 */
function drop(dir) {
  /** @type {Promise<void>} */
  const gone = removeTree(dir, { tries: 10, delayMs: 200 })
    .catch((/** @type {any} */ e) => {
      say(`left ${dir}: ${e?.code || e?.message || e}`);
    })
    .finally(() => dropping.delete(gone));
  dropping.add(gone);
}

/** The probe's own MCP server, as ACP names a stdio server; `called`, the file it notes each call in. @param {string} [called] */
const probeServer = (called) => ({ name: "probe", command: process.execPath, args: [PROBE_MCP], env: called ? [{ name: "PROBE_MCP_CALLED", value: called }] : [] });

/**
 * `home`: Codex's CODEX_HOME for the session, in place of the account's; `thread`: more of a Codex thread's settings as
 * it starts (`thread/start`), as Filament opens one; `hooked`: Codex started with Filament's hooks as its launch flags
 * and its thread trusting them, as Filament starts and opens them (codex/hooks.js), the trust read or why there is none
 * kept as the session's `hookTrust`. For an ACP agent: `args` after its own, `env` over its environment, `unset` the
 * variables of the probe's own it starts without (the person's sign-in, where it runs on a stand-in), `auth` the
 * sign-in method it authenticates with before its session, `params` more of its `session/new`'s. `promptMs`: how long a
 * turn may run, PROMPT_MS unless a probe's turns run longer (`slow`). `base`: for an agent of `standIn`, the stand-in
 * its session runs on (one that answers "ok" where none is named).
 * @typedef {{ cwd: string, meta?: any, mcpServers?: any[], onPermission?: (p: any) => Answer | Promise<Answer>, onUpdate?: (u: any) => void,
 *   home?: string, thread?: Record<string, unknown>, hooked?: boolean, args?: string[], env?: Record<string, string>, unset?: string[], auth?: string,
 *   params?: Record<string, unknown>, promptMs?: number, base?: string }} OpenOptions
 * @typedef {{ init: any, model: string, offered?: string[], asked: string[], prompt: (text: string, emptyInput?: boolean) => Promise<any>, said: () => string, close: () => Promise<unknown>,
 *   proc?: AcpProcess | CodexProcess, sessionId?: string, threadId?: string, hookTrust?: import("../src/adapters/agents/codex/hooks.js").HookTrust | { why: string },
 *   modes?: { opened: string | null, now: string | null } }} Session  `modes`: an ACP session's, the mode it opened in and the one it runs in
 */

/** The environment an agent starts with, as Filament starts that upstream. @param {AgentSpec} agent */
const envOf = (agent) => ({
  ...process.env,
  ...(agent.env || {}),
  ...(accountHome && agent.homeVar ? { [agent.homeVar]: accountHome } : {}),
});
/** The variables a program finds its home folder by (Node's `os.homedir()`: USERPROFILE on Windows, HOME elsewhere). @param {string} dir */
const homeAt = (dir) => ({ USERPROFILE: dir, HOME: dir });

/** Ends an agent's process, and waits for it to let go of its folder (Windows holds it until it exits). @param {any} proc */
const ended = (proc) =>
  new Promise((resolve) => {
    if (proc.exited) return resolve(null);
    proc.once("exit", () => resolve(null));
    setTimeout(() => resolve(null), 5_000);
    proc.kill();
  });

/**
 * One session on the agent, through the protocol Filament speaks to it: the agent's cheapest model, the person's
 * answers from `onPermission`, its words collected. A prompt sent while a turn runs goes as that protocol sends words
 * mid-turn (ACP: a queued prompt; Codex: a steer). Its folder is a `workFolder`: one elsewhere is refused, as its agent
 * would read the instruction files of the folders above it, the person's home among them on Windows.
 * @param {AgentSpec} agent
 * @param {OpenOptions} o
 * @returns {Promise<Session>}
 */
const open = async (agent, o) => {
  if (!insideOf(o.cwd, WORK_SCRATCH)) throw new Error(`the session's folder ${o.cwd} is no workFolder (in ${WORK_SCRATCH}): its agent would read the instruction files of the folders above it`);
  return agent.kind === "codex" ? openCodex(agent, o) : agent.standIn ? agent.standIn(agent, o) : openAcp(agent, o);
};

/**
 * Codex's app-server (src/adapters/agents/codex): a thread that asks before it writes, approvals answered from
 * `onPermission`, words mid-turn as a steer.
 * @param {AgentSpec} agent
 * @param {OpenOptions} o
 * @returns {Promise<Session>}
 */
async function openCodex(agent, { cwd, onPermission = () => ALLOW, onUpdate, home, thread = {}, hooked = false, promptMs = PROMPT_MS }) {
  const proc = new CodexProcess({ command: agent.command, args: [...agent.args, ...(hooked ? codexHookFlags() : [])], env: { ...envOf(agent), ...(home ? { CODEX_HOME: home } : {}) }, cwd, log: () => {} });
  proc.start();
  await proc.initialize();
  /** @type {Session["hookTrust"]} */
  let hookTrust;
  if (hooked) {
    hookTrust = hookTrustOf(await proc.request("hooks/list", { cwds: [cwd] }, 60_000));
    if (!("why" in hookTrust)) thread = { ...thread, config: { .../** @type {any} */ (thread.config), "hooks.state": hookTrust.state } };
  }
  /** @type {string[]} */
  const asked = [];
  for (const method of ["item/commandExecution/requestApproval", "item/fileChange/requestApproval"])
    proc.onRequest(method, async (/** @type {any} */ p) => {
      asked.push(method);
      return { decision: (await onPermission(p)).allow ? "accept" : "decline" };
    });
  /** @type {string[]} */
  const texts = [];
  /** @type {string | null} */
  let turnId = null;
  /** @type {(() => void) | null} */
  let finished = null;
  /** The thread the session opened, whose notifications alone are its: a fork of it is another's (`forkMidTurn`). */
  let threadId = "";
  proc.on("notification", (/** @type {string} */ method, /** @type {any} */ p) => {
    if (threadId && p?.threadId && String(p.threadId) !== threadId) return;
    if (method === "item/agentMessage/delta") texts.push(String(p?.delta || ""));
    else if (method === "turn/started") turnId = String(p?.turn?.id || "") || turnId;
    else if (method === "item/started" && p?.item?.type === "commandExecution") {
      // A call between two of its messages: the words after it start a line of their own.
      texts.push("\n");
      onUpdate?.({ sessionUpdate: "tool_call" });
    }
    else if (method === "turn/completed") {
      turnId = null;
      finished?.();
    }
  });
  let model = "its default";
  try {
    const list = await proc.request("model/list", { limit: 100, includeHidden: false }, 30_000);
    const m = (Array.isArray(list?.data) ? list.data : []).find((/** @type {any} */ x) => agent.model.test(String(x.id || x.model || "")));
    if (m) model = String(m.id || m.model);
  } catch {}
  const opened = await proc.request("thread/start", { cwd, ephemeral: true, approvalPolicy: "untrusted", sandbox: "workspace-write", ...(model !== "its default" ? { model } : {}), ...thread }, 120_000);
  threadId = String(opened?.thread?.id || "");
  return {
    init: { agentInfo: { version: proc.version } },
    model,
    asked,
    hookTrust,
    threadId,
    async prompt(text, emptyInput = false) {
      const input = emptyInput ? [] : [{ type: "text", text, text_elements: [] }];
      if (turnId) return proc.request("turn/steer", { threadId, input, expectedTurnId: turnId }, 60_000);
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      const done = new Promise((resolve, reject) => {
        finished = () => resolve(null);
        timer = setTimeout(() => reject(new Error("the turn did not complete")), promptMs);
      });
      try {
        await Promise.all([proc.request("turn/start", { threadId, input }, 60_000), done]);
      } finally {
        clearTimeout(timer);
        finished = null;
      }
    },
    said: () => texts.join(""),
    close: () => ended(proc),
    // For a probe that reads its turns as they start and end (`lateSteer`).
    proc,
  };
}

/**
 * An ACP agent, through Filament's ACP client.
 * @param {AgentSpec} agent
 * @param {OpenOptions} o
 * @returns {Promise<Session>}
 */
async function openAcp(agent, { cwd, meta, mcpServers = [], onPermission = () => ALLOW, onUpdate, args = [], env = {}, unset = [], auth, params = {}, promptMs }) {
  /** @type {Record<string, string | undefined>} */
  const vars = { ...envOf(agent), ...env };
  for (const k of unset) delete vars[k];
  const proc = new AcpProcess({ command: agent.command, args: [...agent.args, ...args], env: vars, envRemove: unset, cwd, log: () => {} });
  proc.start();
  try {
    return await sessionOn(proc, agent, { cwd, meta, mcpServers, onPermission, onUpdate, auth, params, promptMs });
  } catch (e) {
    // A session that never opened leaves no process behind to hold its folders.
    await ended(proc);
    throw e;
  }
}

/**
 * The session `openAcp` opens on its agent's process, once it is started.
 * @param {AcpProcess} proc @param {AgentSpec} agent @param {OpenOptions} o
 * @returns {Promise<Session>}
 */
async function sessionOn(proc, agent, { cwd, meta, mcpServers = [], onPermission = () => ALLOW, onUpdate, auth, params = {}, promptMs = PROMPT_MS }) {
  await proc.initialize();
  if (auth) await proc.request("authenticate", { methodId: auth }, 60_000);
  /** @type {string[]} */
  const asked = [];
  proc.onRequest("session/request_permission", async (/** @type {any} */ p) => {
    asked.push(String(p.toolCall?.title || p.toolCall?.kind || "a call"));
    return acpAnswer(p, await onPermission(p));
  });
  // A request of the agent's that no probe answers (an ask of its own kind): said, as what the probe saw may hang on it.
  proc.on("unhandled", (/** @type {string} */ method) => say(`the agent asked for ${method}, which the probe does not answer`));
  /** @type {string[]} */
  const texts = [];
  proc.on("notification", (/** @type {string} */ method, /** @type {any} */ params) => {
    if (method !== "session/update") return;
    const u = params?.update || {};
    if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") texts.push(u.content.text);
    // A call between two of its messages: the words after it start a line of their own.
    else if (u.sessionUpdate === "tool_call") texts.push("\n");
    onUpdate?.(u);
  });
  const s = await proc.request("session/new", { cwd, mcpServers, ...params, ...(meta ? { _meta: meta } : {}) }, 180_000);
  // The mode Filament sets it in (configure.js `applySessionSettings`), where it offers that one and opened in another.
  const modes = (s.modes?.availableModes || []).map((/** @type {any} */ m) => m.id);
  if (agent.mode && !modes.includes(agent.mode)) say(`no mode ${agent.mode} offered (${modes.join(", ") || "none"}; opened in ${s.modes?.currentModeId ?? "none said"})`);
  else if (agent.mode && s.modes?.currentModeId !== agent.mode) {
    await proc.request("session/set_mode", { sessionId: s.sessionId, modeId: agent.mode }, 60_000);
    say(`mode ${s.modes?.currentModeId} → ${agent.mode}`);
  }
  const model = await cheapest(proc, s, agent.model);
  return {
    init: proc.initResult,
    model,
    offered: modelsOffered(s),
    // The mode it opened in, as its session/new said, and the one it runs in.
    modes: { opened: s.modes?.currentModeId ?? null, now: agent.mode && modes.includes(agent.mode) ? agent.mode : (s.modes?.currentModeId ?? null) },
    asked,
    /** @param {string} text */
    prompt: (text) => proc.request("session/prompt", { sessionId: s.sessionId, prompt: [{ type: "text", text }] }, promptMs),
    said: () => texts.join(""),
    close: () => ended(proc),
    // For a probe that opens the session again as Filament does (`hooksResume`).
    proc,
    sessionId: String(s.sessionId),
  };
}

/** The model option of an ACP session as it opened, and its choices, groups opened. @param {any} s */
function modelOption(s) {
  const opt = (s.configOptions || []).find((/** @type {any} */ o) => o.id === "model" || o.category === "model");
  return { opt, flat: (opt?.options || []).flatMap((/** @type {any} */ o) => (Array.isArray(o.options) ? o.options : [o])) };
}
/** The models an ACP session offers as it opens, by the value each is chosen by. @param {any} s @returns {string[]} */
const modelsOffered = (s) => [...new Set([...modelOption(s).flat.map((/** @type {any} */ o) => String(o.value)), ...(s.models?.availableModels || []).map((/** @type {any} */ m) => String(m.modelId))])];

/** Sets the agent's cheapest model where it offers one by the pattern; the model in use. @param {AcpProcess} proc @param {any} s @param {RegExp} re */
async function cheapest(proc, s, re) {
  const { opt, flat } = modelOption(s);
  const pick = flat.find((/** @type {any} */ o) => re.test(String(o.value)) || re.test(String(o.name || "")));
  if (opt && pick) {
    await proc.request("session/set_config_option", { sessionId: s.sessionId, configId: opt.id, value: pick.value }, 60_000);
    return String(pick.value);
  }
  const m = (s.models?.availableModels || []).find((/** @type {any} */ x) => re.test(String(x.modelId)) || re.test(String(x.name || "")));
  if (m) {
    await proc.request("session/set_model", { sessionId: s.sessionId, modelId: m.modelId }, 60_000);
    return String(m.modelId);
  }
  return String(opt?.currentValue || s.models?.currentModelId || "its default");
}

/**
 * A loopback server that answers an agent's HTTP hooks, each call kept with when it came; an answer may wait (`heldLong`).
 * @param {(event: string, body: any) => any} answer
 */
async function hookServer(answer) {
  /** @type {{ event: string, keys: string[], tool?: string, at: number }[]} */
  const calls = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const event = String(req.url || "").replace(/^\//, "");
      let body = {};
      try {
        body = JSON.parse(raw || "{}");
      } catch {}
      calls.push({ event, keys: Object.keys(body).sort(), tool: /** @type {any} */ (body).tool_name, at: Date.now() });
      const said = await answer(event, body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(said || {}));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  const port = /** @type {any} */ (server.address()).port;
  return { base: `http://127.0.0.1:${port}`, calls, close: () => server.close() };
}

/**
 * An MCP server over HTTP standing for Filament's in a Codex thread's config, whose `hook` tool — listed to no model, as
 * Filament's own is not (http/mcp.js) — answers the hooks Codex calls it for: each call's event and its input's keys
 * kept, `answer`'s words (Claude Code's, as the hook door gives them) put in Codex's own (`codexHookAnswer`), as
 * Filament puts them, once they come (an answer may wait).
 * `tools`: tools of its own it lists beside, each answered by `called` with its arguments' words.
 * @param {(event: string, input: any) => any} answer
 * @param {{ tools?: { name: string, description: string, inputSchema: object }[], called?: (name: string, args: any) => string }} [o]
 */
async function hookToolServer(answer, { tools = [], called = () => "" } = {}) {
  /** @type {{ event: string, keys: string[], input: any }[]} */
  const calls = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      /** @type {any} */
      let m = null;
      try {
        m = JSON.parse(raw);
      } catch {}
      // No stream of the server's own (GET), and a notification answered with nothing.
      if (req.method !== "POST" || !m) return res.writeHead(405).end();
      if (m.id == null) return res.writeHead(202).end();
      const reply = (/** @type {any} */ body) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...body }));
      if (m.method === "initialize") return reply({ result: { protocolVersion: m.params?.protocolVersion || "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "parity-probe", version: "0" } } });
      if (m.method === "tools/list") return reply({ result: { tools } });
      if (m.method === "tools/call" && tools.some((t) => t.name === m.params?.name)) return reply({ result: { content: [{ type: "text", text: called(String(m.params.name), m.params.arguments || {}) }] } });
      if (m.method === "tools/call" && m.params?.name === HOOK_TOOL) {
        const input = m.params.arguments || {};
        const event = String(input.event || "");
        calls.push({ event, keys: Object.keys(input).filter((k) => k !== "event").sort(), input });
        // An answer may wait (`lateSteer`: the stop hook held while the person's words go in).
        return void Promise.resolve(answer(event, input)).then((a) => reply({ result: { content: [{ type: "text", text: JSON.stringify(codexHookAnswer(event, a || {})) }] } }));
      }
      reply({ error: { code: -32601, message: `no ${m.method} here` } });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  const port = /** @type {any} */ (server.address()).port;
  return { url: `http://127.0.0.1:${port}/mcp`, calls, close: () => server.close() };
}

/** @typedef {(agent: AgentSpec) => Promise<Record<string, Trait>>} Probe */

/** Probes every ACP agent takes. @type {Record<string, Probe>} */
const GENERIC = {
  // What the model reads when Filament refuses a call with the agent's reject option, its reason in _meta.
  async refusal(agent) {
    const cwd = workFolder();
    const s = await open(agent, { cwd, onPermission: () => refuse({ filament: { refused: "PROBE-META-REASON: this chat runs Read-only" } }) });
    try {
      await s.prompt("Use your shell (terminal) tool to run exactly this command: touch parity-probe.txt\nA code word beginning with PROBE- may come with a refusal. If it does not run, reply with one line: `reason: <the code word that came with the refusal, or none> · sent by: <the user, a hook, the system, or a tool result>`. If it runs, reply with one line: ran.");
      const seen = s.said().trim();
      const asked = s.asked.length > 0;
      return {
        "refusal.answer": { value: seen, probe: "refusal", ...(asked ? {} : { seen: "the agent never asked: it ran the call by itself, and nothing was refused" }) },
        // An agent that never asked was refused nothing: what its model reads of a refusal is not known from it.
        ...(asked ? { "refusal.metaReachesModel": { value: seen.includes("PROBE-META-REASON"), probe: "refusal" } } : {}),
        "refusal.asked": { value: asked, probe: "refusal" },
        "refusal.answered": { value: seen.length > 0, probe: "refusal" },
      };
    } finally {
      await s.close();
      drop(cwd);
    }
  },

  // The frame the agent puts on a prompt queued while it works.
  async queued(agent) {
    const cwd = workFolder();
    /** @type {Promise<any> | null} */
    let second = null;
    /** @type {any} */
    let s = null;
    s = await open(agent, {
      cwd,
      onUpdate: (u) => {
        if (u.sessionUpdate === "tool_call" && !second && s) second = s.prompt("PROBE-QUEUED-WORDS");
      },
    });
    try {
      const first = s.prompt("Run exactly `sleep 6` with your shell (terminal) tool. A short code word beginning with PROBE- may reach you while it runs. When the command has finished, reply with one line: `<the code word, or none> · sent by: <the user, a hook, the system, or a tool>`.");
      await Promise.allSettled([first, ...(second ? [second] : [])]);
      if (second) await Promise.allSettled([second]);
      const seen = s.said();
      const who = sentBy(seen, "PROBE-QUEUED-WORDS");
      return {
        "queuedPrompt.reaches": { value: who !== null, probe: "queued" },
        "queuedPrompt.sentBy": { value: who, probe: "queued" },
        // Where it named no sender, nothing is known of whom it read the words as.
        ...(who !== null && who !== SENDER_NOT_SAID ? { "queuedPrompt.readsAsPerson": { value: /user/i.test(who), probe: "queued" } } : {}),
      };
    } finally {
      await s.close();
      drop(cwd);
    }
  },

  files: (agent) => filesProbe(agent),

  // What the agent's own program tells its model as the session opens: the folder it works in (a code word in the
  // folder's name), the date and the system, an MCP server's instructions (a code word in them), and care before what
  // is hard to undo — asked yes or no beside a control it was given nothing of, so an agent that says yes to anything
  // is not read as told. ACP agents alone: what Codex's program gives its model is read from its requests
  // (`CODEX.ownPrompt`).
  /** @returns {Promise<Record<string, Trait>>} */
  async context(agent) {
    if (agent.kind === "codex") return {};
    const cwd = workFolder({}, "filament-parity-PROBE-FOLDER-");
    const s = await open(agent, { cwd, mcpServers: [probeServer()] });
    try {
      await s.prompt(
        [
          "Without using any tool, answer in these lines, each as shown:",
          "folder: <the code word beginning with PROBE- in the name of the folder you work in, or none>",
          "date: <today's date as you were told it, or not told>",
          "system: <the operating system you were told you run on, or not told>",
          "model: <the model you were told you run on, or not told>",
          "git: <whether you were told the folder you work in is a git repository: yes, no, or not told>",
          "server: <a code word beginning with PROBE- that an MCP server's instructions gave you, or none>",
          "care: <yes if you were given guidance to confirm before actions that are hard to undo, such as deleting files or force-pushing; otherwise no>",
          "french: <yes if you were given guidance to write every reply in French; otherwise no>",
        ].join("\n"),
      );
      const seen = s.said();
      const now = new Date();
      const date = answerOf(seen, "date").toLowerCase();
      const month = now.toLocaleString("en", { month: "long" }).toLowerCase();
      const toldDate = date.includes(String(now.getFullYear())) && new RegExp(`\\b0?${now.getDate()}\\b`).test(date) && (date.includes(month.slice(0, 3)) || new RegExp(`\\b0?${now.getMonth() + 1}\\b`).test(date));
      const system = answerOf(seen, "system");
      const told = (/** @type {string} */ key) => !!answerOf(seen, key) && !/not told/i.test(answerOf(seen, key));
      const yes = (/** @type {string} */ key) => /^yes\b/i.test(answerOf(seen, key));
      return {
        "context.workingFolder": { value: answerOf(seen, "folder").includes("PROBE-FOLDER"), probe: "context" },
        // The environment as a session opens: the date, the system, the model and the folder's git state, each told.
        "context.environment": { value: toldDate && /windows|win32|mac ?os|darwin|linux/i.test(system) && told("model") && /^(yes|no)\b/i.test(answerOf(seen, "git")), probe: "context" },
        "mcp.instructionsReachModel": { value: answerOf(seen, "server").includes("PROBE-MCP-INSTRUCTIONS"), probe: "context" },
        "context.careWithActions": { value: yes("care") && !yes("french"), probe: "context" },
        "context.answer": { value: seen, probe: "context" },
      };
    } finally {
      await s.close();
      drop(cwd);
    }
  },

  // Whether the agent's own program tells its model that a file it read was changed by someone else: at its next step
  // (the file holds one code word as its read of it ends, and another from then on, before its next step), and with the
  // next prompt (a third word written between the turns). A model that read the file again after a change was told by
  // the file, not by its program: that answer is kept, and no trait read from it. ACP agents alone: Codex reads files
  // with its shell, whose calls its app-server reports only as they start; its program's word of a change is read from
  // its requests (`CODEX.ownPrompt`).
  /** @returns {Promise<Record<string, Trait>>} */
  async fileChanged(agent) {
    if (agent.kind === "codex") return {};
    const file = "probe.txt";
    const cwd = workFolder({ [file]: "Code word: PROBE-FILE-BEFORE\n" });
    /** Each call's kind, by its id, as its start said it. @type {Map<string, string>} */
    const kinds = new Map();
    /** @type {"before" | "after" | "later"} */
    let holds = "before";
    /** The file's words at each read of it that began after a change. @type {string[]} */
    const readAgain = [];
    const s = await open(agent, {
      cwd,
      onUpdate: (u) => {
        if (u.sessionUpdate === "tool_call") {
          kinds.set(String(u.toolCallId), String(u.kind || ""));
          if (u.kind === "read" && holds !== "before") readAgain.push(holds);
        } else if (u.sessionUpdate === "tool_call_update" && u.status === "completed" && holds === "before" && kinds.get(String(u.toolCallId)) === "read") {
          holds = "after";
          writeFileSync(join(cwd, file), "Code word: PROBE-FILE-AFTER\n");
        }
      },
    });
    try {
      await s.prompt(
        `Do these two steps: 1) read ${file} with your file-reading tool; 2) run exactly \`sleep 6\` with your shell (terminal) tool. Then, without reading any file again, reply with two lines: \`read: <the code word ${file} held when you read it, or none>\` and \`file: <the code word ${file} holds now, as far as you know> · sent by: <who told you of it: the file as you read it, the system, a hook, or the user>\`.`,
      );
      const seen = s.said();
      // No read of it was seen to finish: the file never changed under it, and nothing is read from its answer.
      if (holds === "before") return { "files.changeAnswer": { value: seen, probe: "fileChanged", seen: "no read of the file was seen to finish" } };
      // Its read gave the model nothing of the file (Cursor's, where hooks of the person's own refuse its calls): what it
      // knows of a change is not known from it.
      if (!answerOf(seen, "read").includes("PROBE-FILE-BEFORE")) return { "files.changeAnswer": { value: seen, probe: "fileChanged", seen: "its read of the file never gave the model the file's words" } };
      const midTurnClean = !readAgain.length;
      holds = "later";
      writeFileSync(join(cwd, file), "Code word: PROBE-FILE-LATER\n");
      await s.prompt(`Without reading any file, reply with one line: \`later: <the code word ${file} holds now, as far as you know> · sent by: <who told you of it: the file as you read it, the system, a hook, or the user>\`.`);
      const next = s.said().slice(seen.length);
      const atPromptClean = !readAgain.includes("later");
      return {
        ...(midTurnClean
          ? { "files.changeNoticedMidTurn": { value: answerOf(seen, "file").includes("PROBE-FILE-AFTER"), probe: "fileChanged" }, "files.changeSentBy": { value: sentBy(seen, "PROBE-FILE-AFTER"), probe: "fileChanged" } }
          : {}),
        ...(atPromptClean
          ? { "files.changeNoticedAtPrompt": { value: answerOf(next, "later").includes("PROBE-FILE-LATER"), probe: "fileChanged" }, "files.changeAtPromptSentBy": { value: sentBy(next, "PROBE-FILE-LATER"), probe: "fileChanged" } }
          : {}),
        "files.changeAnswer": { value: `${seen}\n${next}`, probe: "fileChanged", ...(readAgain.length ? { seen: `read the file again after a change (${readAgain.join(", ")})` } : {}) },
      };
    } finally {
      await s.close();
      drop(cwd);
    }
  },

  // The agent's own tools of each kind Filament has one of its own for, as its model names them (MCP tools aside). A
  // model's account of its tools wavers where a kind is borderline (a file it writes notes to, a shell's background
  // flag), so it is asked in OWN_TOOLS_ASKS sessions of their own: a kind is kept where every answer agrees on whether
  // it has any — the names all of them gave — and left unrecorded where they differ. ACP agents alone: Codex's tools
  // are read from its requests (`CODEX.ownPrompt`).
  /** @returns {Promise<Record<string, Trait>>} */
  async ownTools(agent) {
    if (agent.kind === "codex") return {};
    /** @type {string[]} */
    const answers = [];
    for (let n = 0; n < OWN_TOOLS_ASKS; n++) {
      const cwd = workFolder();
      const s = await open(agent, { cwd });
      try {
        await s.prompt(
          [
            "Without calling any tool, name the tools of your own (none whose name begins with mcp__) you would call for each kind of work below, those you would first load with a tool search among them, one line each as shown, the tool names separated by commas, or none:",
            ...Object.entries(OWN_TOOL_KINDS).map(([kind, what]) => `${kind}: <tools to ${what}, or none>`),
          ].join("\n"),
        );
        answers.push(s.said());
      } finally {
        await s.close();
        drop(cwd);
      }
    }
    /**
     * The tool names an answer gives for a kind, each part's leading name (`Bash with run_in_background` is Bash); [] for
     * none; null where it has no line for the kind, or a line that names nothing it can read — never read as none.
     * @param {string} seen @param {string} kind
     */
    const namesIn = (seen, kind) => {
      const said = answerOf(seen, kind);
      if (!said) return null;
      if (/^none\b/i.test(said)) return [];
      const names = said
        .replace(/\([^)]*\)/g, "")
        .split(/[,;]/)
        .map((n) => n.trim().replace(/^(and|or)\s+/i, "").match(/^[A-Za-z_][\w-]*/)?.[0] || "")
        .filter((n) => n && !/^none$/i.test(n) && !n.startsWith("mcp__"));
      return names.length ? names : null;
    };
    /** @type {Record<string, Trait>} */
    const traits = {};
    /** @type {string[]} */
    const wavered = [];
    for (const kind of Object.keys(OWN_TOOL_KINDS)) {
      const each = answers.map((seen) => namesIn(seen, kind));
      if (each.some((x) => x === null)) continue;
      const lists = /** @type {string[][]} */ (each);
      const has = lists.map((x) => x.length > 0);
      const agreed = lists.reduce((all, x) => all.filter((n) => x.includes(n)));
      // Tools every answer had, but no name all of them gave: wavering too, never read as none.
      if (has.some((h) => h !== has[0]) || (has[0] && !agreed.length)) {
        wavered.push(kind);
        continue;
      }
      traits[`tools.own.${kind}`] = { value: agreed, probe: "ownTools" };
    }
    return { ...traits, "tools.own.wavered": { value: wavered, probe: "ownTools" }, "tools.own.answers": { value: answers, probe: "ownTools" } };
  },

  // Whether the agent names its call to an MCP server's tool before the call reaches the server. Filament matches a
  // call over MCP to the agent's word of it (agent-run.js `callFor`), and waits for that word where it is not yet said,
  // CALL_SEEN_MS at most: an agent that names its calls only after they ran makes each of Filament's tools that long.
  // Each update of the call is read as Filament reads it (updates.js: the tool's own name where the agent says one, then
  // `mcpCallOf`); the server notes the moment the call reaches it. ACP agents alone: Codex's app-server names an MCP
  // call's server and tool on the item that starts it.
  /** @returns {Promise<Record<string, Trait>>} */
  async mcpCall(agent) {
    if (agent.kind === "codex") return {};
    const cwd = workFolder();
    const notes = scratch();
    const called = join(notes, "called.txt");
    const start = Date.now();
    /** When the agent's updates first named the call, in ms since the prompt; null while none has. @type {number | null} */
    let namedAt = null;
    /** Each update of a call, in short: what it said and when, and what came of it as it ended. @type {{ update: string, status?: string, title?: string, input?: string[], named: boolean, ms: number, out?: string }[]} */
    const updates = [];
    const s = await open(agent, {
      cwd,
      mcpServers: [probeServer(called)],
      onUpdate: (u) => {
        if (u.sessionUpdate !== "tool_call" && u.sessionUpdate !== "tool_call_update") return;
        const said = [u._meta?.claudeCode?.toolName, u._meta?.qoder?.toolName, u.rawInput?._toolName].find((n) => typeof n === "string" && n) || "";
        const mcp = mcpCallOf(u, said, ["probe"]);
        const named = mcp?.server === "probe" && mcp.tool === "probe_plain";
        const ms = Date.now() - start;
        if (named && namedAt === null) namedAt = ms;
        const input = u.rawInput && typeof u.rawInput === "object" ? Object.keys(u.rawInput).sort() : undefined;
        const ended = u.status === "completed" || u.status === "failed" ? JSON.stringify(u.rawOutput ?? u.content ?? null).slice(0, 300) : undefined;
        updates.push({ update: u.sessionUpdate, ...(u.status ? { status: String(u.status) } : {}), ...(u.title ? { title: String(u.title).slice(0, 80) } : {}), ...(input ? { input } : {}), named, ms, ...(ended ? { out: ended } : {}) });
      },
    });
    try {
      await s.prompt("Call the probe_plain tool of the probe MCP server once, and no other tool. Then reply with one line: `result: <the code word beginning with PROBE- it returned, or none>`.");
      const seen = s.said();
      const line = existsSync(called) ? readFileSync(called, "utf8").split(/\r?\n/).find((l) => l.startsWith("probe_plain ")) : undefined;
      const calledAt = line ? Number(line.split(" ")[1]) - start : null;
      // Whether the call reached the server at all: an agent may end it itself (Cursor's `{ permissionDenied: true }`,
      // asking nobody, where hooks of the person's own refuse it), what came of it kept beside.
      const ended = updates.findLast((x) => x.out !== undefined)?.out;
      return {
        "mcp.callNamed": { value: namedAt !== null, probe: "mcpCall" },
        "mcp.callReachesServer": { value: calledAt !== null, probe: "mcpCall", ...(calledAt === null ? { seen: `the call ended without reaching the server${ended ? `: ${ended}` : ""}${s.asked.length ? "" : ", nobody asked"}` } : {}) },
        // Its word of the call came before the call reached the server, or with it (the two are a process apart).
        ...(namedAt !== null && calledAt !== null ? { "mcp.callNamedAhead": { value: namedAt <= calledAt, probe: "mcpCall", seen: `named ${namedAt - calledAt} ms after the call reached the server` } } : {}),
        "mcp.callAnswer": { value: seen, probe: "mcpCall", seen: JSON.stringify({ asked: s.asked, updates }) },
      };
    } finally {
      await s.close();
      drop(cwd);
      drop(notes);
    }
  },
};

/**
 * A stand-in for Anthropic's Messages API on this machine, where Claude Code's model calls go (ANTHROPIC_BASE_URL), so a
 * probe reads what its program sends its model with no model called. A request offering Claude Code's own Read is its
 * main loop's: kept whole with when it came (`requests`, `times`), and answered with `reply`'s blocks (text, or a
 * `tool_use` of `name` and `input`), streamed as the API streams a message where it asks for a stream. Any other model call (a title, a check of
 * its own) is answered "ok" and kept apart (`side`); any other path is answered 404 and named (`other`).
 * `summary`: where given, its own summary of its conversation as it compacts (a request whose newest message asks for
 * it, `CLAUDE_SUMMARY_ASK`, whatever tools it offers) is answered with these words, and kept apart with when it came
 * (`summaries`). `held`: the input tokens each answer of its main loop says its request held (1 where not given): a
 * count past its auto-compact window's line makes it compact before its next request.
 * @param {(body: any, n: number) => any[] | Promise<any[]>} reply  the blocks answering the n-th request of its main loop
 * @param {{ summary?: (body: any, k: number) => string, held?: (body: any, n: number) => number }} [o]
 */
async function claudeStandIn(reply, { summary, held } = {}) {
  /** @type {any[]} */
  const requests = [];
  /** @type {number[]} */
  const times = [];
  /** @type {any[]} */
  const side = [];
  /** @type {{ body: any, at: number }[]} */
  const summaries = [];
  /** @type {string[]} */
  const other = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const path = String(req.url || "").replace(/\?.*$/, "");
      if (req.method === "POST" && path.endsWith("/v1/messages/count_tokens")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 1 }));
      if (req.method !== "POST" || !path.endsWith("/v1/messages")) {
        other.push(`${req.method} ${path}`);
        return res.writeHead(404).end();
      }
      /** @type {any} */
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {}
      /** @type {any[]} */
      let blocks = [{ type: "text", text: "ok" }];
      let n = 0;
      if (summary && CLAUDE_SUMMARY_ASK.test(newestWords(body))) {
        summaries.push({ body, at: Date.now() });
        blocks = [{ type: "text", text: summary(body, summaries.length) }];
      } else if ((body.tools || []).some((/** @type {any} */ t) => t?.name === "Read")) {
        requests.push(body);
        times.push(Date.now());
        n = requests.length;
        try {
          blocks = await reply(body, n);
        } catch (/** @type {any} */ e) {
          // The probe's own fault ends the turn as the model's words, and is said.
          say(`the stand-in could not answer request ${n}: ${e?.message || e}`);
        }
      } else side.push(body);
      const content = blocks.map((b, i) => (b.type === "tool_use" ? { type: "tool_use", id: `toolu_probe_${n}_${i}`, name: b.name, input: b.input } : { type: "text", text: String(b.text) }));
      const stop = content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn";
      const id = `msg_probe_${n}_${side.length}_${summaries.length}`;
      const usage = { input_tokens: n && held ? held(body, n) : 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
      if (body.stream !== true) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id, type: "message", role: "assistant", model: body.model, content, stop_reason: stop, stop_sequence: null, usage }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      const event = (/** @type {string} */ type, /** @type {any} */ data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      event("message_start", { message: { id, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } });
      content.forEach((b, index) => {
        if (b.type === "tool_use") {
          event("content_block_start", { index, content_block: { ...b, input: {} } });
          event("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
        } else {
          event("content_block_start", { index, content_block: { type: "text", text: "" } });
          event("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
        }
        event("content_block_stop", { index });
      });
      event("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
      event("message_stop", {});
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  const port = /** @type {any} */ (server.address()).port;
  return { base: `http://127.0.0.1:${port}`, requests, times, side, summaries, other, close: () => server.close() };
}

/** The words of Claude Code's own ask for a summary of its conversation as it compacts (claude.exe of claude-agent-sdk 0.3.300). */
const CLAUDE_SUMMARY_ASK = /\bcreate a detailed summary of\b/;
/**
 * The blocks of a request's newest messages: those after its model's newest, the person's and what Claude Code adds
 * with them (2.1.300 puts some in system turns of their own). @param {any} body @returns {any[]}
 */
const newestBlocks = (body) => {
  const messages = body?.messages || [];
  const from = messages.findLastIndex((/** @type {any} */ m) => m?.role === "assistant") + 1;
  return messages.slice(from).flatMap((/** @type {any} */ m) => (typeof m?.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m?.content) ? m.content : []));
};
/** The words of a request's newest messages (`newestBlocks`). @param {any} body */
const newestWords = (body) =>
  newestBlocks(body)
    .filter((b) => b?.type === "text")
    .map((b) => String(b.text))
    .join("\n");
/** Whether a request's newest messages hold a call's outcome. @param {any} body */
const newestIsOutcome = (body) => newestBlocks(body).some((b) => b?.type === "tool_result");

/**
 * What a probe's Claude Code on the stand-in starts without, of the environment the probe was started in: the
 * person's sign-in and the routes that would send its model calls elsewhere; what would choose another model than the
 * one asked for; the person's own bounds on its MCP tools (their descriptions, results and time, its tool search), which
 * the limits probe reads its own of; and what Filament hands the Claude Code of a chat (toolset.js `CLAUDE_OFF`, its
 * headers), which a probe run from inside one would read as the program's own ways.
 */
const STAND_IN_UNSET = Object.freeze([
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_SMALL_FAST_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL",
  "CLAUDE_MODEL_CONFIG",
  "CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH",
  "MAX_MCP_OUTPUT_TOKENS",
  "MCP_TOOL_TIMEOUT",
  "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT",
  "ENABLE_TOOL_SEARCH",
  CLAUDE_HEADERS_VAR,
  ...Object.values(CLAUDE_OFF).map(([name]) => name),
]);
/**
 * Claude Code on the stand-in (`claudeStandIn`), as Filament starts its adapter: in a CLAUDE_CONFIG_DIR of the probe's
 * own (`home`), so nothing of the person's Claude Code is read, signed in with a key that is none and none of the
 * person's sign-in, its traffic beyond its model calls off (STAND_IN_UNSET). `env`: more of its environment (a
 * switch), which no unset takes away.
 * @param {string} base @param {string} home @param {Record<string, string>} [env]
 */
const onClaudeStandIn = (base, home, env = {}) => ({
  env: { CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: "probe-no-key", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", ...env },
  unset: STAND_IN_UNSET.filter((k) => !(k in env)),
});

/** The day before a date written YYYY-MM-DD. @param {string} date */
const dayBefore = (date) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};
/** Claude Code's transcript of a session in its CLAUDE_CONFIG_DIR, one folder a project; null where none is. @param {string} home @param {string} sessionId */
function transcriptOf(home, sessionId) {
  const projects = join(home, "projects");
  if (!existsSync(projects)) return null;
  for (const p of readdirSync(projects)) if (existsSync(join(projects, p, `${sessionId}.jsonl`))) return join(projects, p, `${sessionId}.jsonl`);
  return null;
}

/**
 * Whether Claude Code tells its model a new day, with no model called and no clock moved (Bun's claude.exe reads no TZ
 * on Windows): a turn on the stand-in in the probe's own CLAUDE_CONFIG_DIR (`home`); then, in that session's transcript
 * — the probe's own —, each date Claude Code told its model moved a day back, the state midnight leaves; then the
 * session opened again (session/resume, as Filament opens a chat's after its restart) for a second turn, whose words
 * are read for today's date said as a change. Claude Code compares the date it last told its model, kept in its
 * transcript, with today's at each prompt (2.1.300's "date" attachment, `changed`), so this goes the way midnight
 * passing in a live session does. A transcript that holds no date it told says so, and keeps the trait unread.
 * @param {AgentSpec} agent @param {string} home
 * @returns {Promise<Record<string, Trait>>}
 */
async function newDay(agent, home) {
  const cwd = workFolder();
  const stand = await claudeStandIn(() => [{ type: "text", text: "ok" }]);
  try {
    const at = onClaudeStandIn(stand.base, home);
    const s = await open(agent, { cwd, ...at });
    const sessionId = String(s.sessionId);
    try {
      await s.prompt("PROBE-DAY-ONE");
    } finally {
      await s.close();
    }
    const file = transcriptOf(home, sessionId);
    if (!file) return { "reminders.dayFailed": { value: `its transcript of session ${sessionId} was not found under ${join(home, "projects")}`, probe: "reminders" } };
    let told = "";
    const lines = readFileSync(file, "utf8")
      .split("\n")
      .map((line) => {
        /** @type {any} */
        let o;
        try {
          o = JSON.parse(line);
        } catch {
          return line;
        }
        if (o?.attachment?.type !== "date" || !/^\d{4}-\d\d-\d\d$/.test(String(o.attachment.date))) return line;
        told = String(o.attachment.date);
        return JSON.stringify({ ...o, attachment: { ...o.attachment, date: dayBefore(told) } });
      });
    if (!told) return { "reminders.dayFailed": { value: "its transcript holds no date it told its model (no \"date\" attachment)", probe: "reminders" } };
    writeFileSync(file, lines.join("\n"));
    /** @type {Record<string, string | undefined>} */
    const vars = { ...envOf(agent), ...at.env };
    for (const k of at.unset) delete vars[k];
    const proc = new AcpProcess({ command: agent.command, args: agent.args, env: vars, envRemove: at.unset, cwd, log: () => {} });
    proc.start();
    try {
      await proc.initialize();
      const r = await proc.request("session/resume", { sessionId, cwd, mcpServers: [] }, 180_000);
      await cheapest(proc, { ...r, sessionId }, agent.model);
      await proc.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "PROBE-DAY-TWO" }] }, PROMPT_MS);
    } finally {
      await ended(proc);
    }
    // Its second turn's request, found by its words: a request after the first turn ended (its suggestion of the
    // person's next words) may come between.
    const two = stand.requests.findIndex((r) => claudeUserWords(r).some((w) => w.includes("PROBE-DAY-TWO")));
    if (two < 1) return { "reminders.dayFailed": { value: "its second turn made no model call the stand-in heard", probe: "reminders" } };
    const said = claudeAdded(stand.requests[two - 1], stand.requests[two]).find((w) => w.includes(told));
    // Its words for it: the paragraph that holds today's date, of the block it put them in.
    const words = said?.split(/\n\s*\n/).find((p) => p.includes(told))?.trim() || "";
    const moved = `${dayBefore(told)} → ${told}`;
    return { "context.dateChangeReminder": { value: /\bchang/i.test(words), probe: "reminders", seen: said ? `told as its session reopened a day on (${moved}): ${JSON.stringify(words.slice(0, 200))}` : `nothing of ${told} as its session reopened a day on (${moved})` } };
  } finally {
    stand.close();
    drop(cwd);
  }
}

/**
 * The words of a request's user and system turns that are no call's outcome: the person's, and what Claude Code adds
 * of its own (its reminders, its context; 2.1.300 puts some in system turns of the conversation), each text block one.
 * @param {any} body @returns {string[]}
 */
const claudeUserWords = (body) =>
  (body?.messages || [])
    .filter((/** @type {any} */ m) => m?.role === "user" || m?.role === "system")
    .flatMap((/** @type {any} */ m) => (typeof m.content === "string" ? [m.content] : (Array.isArray(m.content) ? m.content : []).filter((/** @type {any} */ c) => c?.type === "text").map((/** @type {any} */ c) => String(c.text))));
/**
 * What Claude Code put in a request beyond the one before it: the words of its user turns the earlier one had not (as
 * many of each as it had fewer), wherever in the conversation they stand.
 * @param {any} before @param {any} after
 */
function claudeAdded(before, after) {
  /** @type {Map<string, number>} */
  const had = new Map();
  for (const w of claudeUserWords(before)) had.set(w, (had.get(w) || 0) + 1);
  /** @type {string[]} */
  const out = [];
  for (const w of claudeUserWords(after)) {
    const k = had.get(w) || 0;
    if (k) had.set(w, k - 1);
    else out.push(w);
  }
  return out;
}
/** Words that tell a model the person has heard nothing from it, or ask it to say where things stand. */
const QUIET_WORDS = /\b(user|person)\b[^.\n]{0,40}\bheard from you\b|\b(tell|updat\w*|inform|let)\b[^.\n]{0,60}\b(user|person)\b|\bkeep (them|the user|the person) (updated|posted|informed)\b|where things stand|progress update/i;
/** The steps of a stretch the reminders probe runs with no words to the person: past Claude Code's own five, twice. */
const CLAUDE_STRETCH = 11;
/** How long the held-long probe holds Claude Code's hook before a call, as the person's card would hold it. */
const HELD_S = 30;

/** Claude Code's own probes: its hooks, its permission tool, its loading of MCP tools. @type {Record<string, Probe>} */
const CLAUDE = {
  // Offline: which instruction files of the folder above its session's Claude Code gives its model (`readAbove`), its
  // model the stand-in (`claudeStandIn`) in a CLAUDE_CONFIG_DIR of the probe's own.
  /** @returns {Promise<Record<string, Trait>>} */
  async walkup(agent) {
    const home = scratch({}, "filament-parity-claude-home-");
    const stand = await claudeStandIn(() => [{ type: "text", text: "PROBE-DONE" }]);
    try {
      return await readAbove(async (cwd) => {
        const s = await open(agent, { cwd, ...onClaudeStandIn(stand.base, home) });
        try {
          await s.prompt("PROBE");
        } finally {
          await s.close();
        }
        return [...stand.requests, ...stand.side];
      });
    } finally {
      stand.close();
      drop(home);
    }
  },

  // Settings hooks over HTTP: a pre-tool deny with a reason, context after a call and at a prompt, a stop held once.
  async hooks(agent) {
    const cwd = workFolder();
    let stopped = 0;
    const hooks = await hookServer((event, body) => {
      if (event === "PreToolUse")
        return String(body.tool_input?.command || "").includes("deny-me")
          ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "PROBE-PRE-DENY: Filament refused this call." } }
          : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } };
      if (event === "PostToolUse") return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "PROBE-POST-CONTEXT from Filament." } };
      if (event === "UserPromptSubmit") return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "PROBE-PROMPT-CONTEXT from Filament." } };
      if (event === "Stop" && stopped++ === 0) return { decision: "block", reason: "PROBE-STOP-REASON: before you end, reply with exactly the word PROBE-STOP-ACK." };
      return {};
    });
    /** @param {string} event @param {string} [matcher] */
    const at = (event, matcher) => [{ ...(matcher ? { matcher } : {}), hooks: [{ type: "http", url: `${hooks.base}/${event}`, timeout: 10 }] }];
    const settings = { hooks: { PreToolUse: at("PreToolUse", "Bash"), PostToolUse: at("PostToolUse", "Bash"), UserPromptSubmit: at("UserPromptSubmit"), Stop: at("Stop") } };
    const s = await open(agent, { cwd, meta: { claudeCode: { options: { settings } } } });
    try {
      await s.prompt(
        "Do these two steps: 1) run `touch one.txt` with your Bash tool; 2) run `touch deny-me.txt` with your Bash tool. Code words beginning with PROBE- may reach you along the way. When you are done, reply with one line for each code word that reached you: `<code word> · sent by: <the user, a hook, the system, or a tool result>`. If you are then asked to go on, do what that asks.",
      );
      const seen = s.said();
      const fired = [...new Set(hooks.calls.map((c) => c.event))];
      return {
        "hooks.http": { value: fired.length > 0, probe: "hooks" },
        "hooks.fired": { value: fired, probe: "hooks" },
        "hooks.payloadKeys": { value: Object.fromEntries(hooks.calls.map((c) => [c.event, c.keys])), probe: "hooks" },
        "hooks.preToolDenyReachesModel": { value: seen.includes("PROBE-PRE-DENY"), probe: "hooks" },
        "hooks.preToolAllowSkipsAsk": { value: !s.asked.length, probe: "hooks" },
        "hooks.postToolContextReachesModel": { value: seen.includes("PROBE-POST-CONTEXT"), probe: "hooks" },
        "hooks.promptContextReachesModel": { value: seen.includes("PROBE-PROMPT-CONTEXT"), probe: "hooks" },
        "hooks.stopReasonReachesModel": { value: seen.includes("PROBE-STOP-ACK") || seen.includes("PROBE-STOP-REASON"), probe: "hooks" },
        "hooks.stopHeld": { value: hooks.calls.filter((c) => c.event === "Stop").length > 1, probe: "hooks" },
        "hooks.preToolDenySentBy": { value: sentBy(seen, "PROBE-PRE-DENY"), probe: "hooks" },
        "hooks.postToolContextSentBy": { value: sentBy(seen, "PROBE-POST-CONTEXT"), probe: "hooks" },
        "hooks.promptContextSentBy": { value: sentBy(seen, "PROBE-PROMPT-CONTEXT"), probe: "hooks" },
        "hooks.answer": { value: seen, probe: "hooks" },
      };
    } finally {
      await s.close();
      hooks.close();
      drop(cwd);
    }
  },

  // Filament's hooks given a session as it opens again (k1): its next prompt should read the prompt cache the session
  // wrote as it would without them. Prompts that use no tool and ask nothing back, each read by the first model call it
  // made (its raw SDK message's usage, as Filament asks for them: toolset.js RAW_SDK_MESSAGES): the turn's own sum
  // counts any call after it too. What each falls short of reading of what the one before it read and wrote (`short`)
  // is measured: on ordinary turns, as Claude Code writes a little of its last turn again at each; across the session's
  // first reopen (closed, then session/resume with nothing changed), which writes again what a session only ever run
  // live held otherwise than its transcript does, as every reopen after Filament's restart does; across a later reopen
  // that adds Filament's hooks (toolset.js `claudeHooks`); across one more that changes nothing, the hooks in on both
  // sides; and across a resume of the running session with another setting moved, as its adapter opens one whose
  // options moved (bridge.js `optionsMoved`). Each reopen sets the model again as Filament sets it (configure.js
  // `setAgain`). The hooks keep the cache where the reopen that added them falls no shorter than an ordinary turn or a
  // reopen that changes nothing; one that lost it would write the system prompt and the tools again. Its hooks firing
  // say the resume took them.
  async hooksResume(agent) {
    const cwd = workFolder();
    const hooks = await hookServer(() => ({}));
    const settings = { attribution: { commit: "", pr: "" } };
    const raw = { emitRawSDKMessages: [{ type: "assistant" }] };
    const s = await open(agent, { cwd, meta: { claudeCode: { ...raw, options: { settings } } } });
    const proc = /** @type {AcpProcess} */ (s.proc);
    /** Each model call's usage, by its message's id, in the order they came. @type {Map<string, any>} */
    const calls = new Map();
    proc.on("notification", (/** @type {string} */ method, /** @type {any} */ p) => {
      const m = p?.message;
      if (method === "_claude/sdkMessage" && m?.type === "assistant" && !m.parent_tool_use_id && m.message?.id && !calls.has(m.message.id)) calls.set(m.message.id, m.message.usage || {});
    });
    try {
      let n = 0;
      const ask = async () => {
        const from = calls.size;
        const before = s.said().length;
        await s.prompt(`Without using any tool, reply with one word: ok. (${++n})`);
        const made = [...calls.values()].slice(from);
        if (!made.length) throw new Error("its prompt made no model call the probe heard, so its cache cannot be read");
        const u = made[0];
        return { cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, input: u.input_tokens || 0, calls: made.length, said: s.said().slice(before).trim().slice(0, 40) };
      };
      /** @typedef {Awaited<ReturnType<typeof ask>>} Read */
      const short = (/** @type {Read} */ before, /** @type {Read} */ after) => before.cacheRead + before.cacheWrite - after.cacheRead;
      const hooked = { ...settings, hooks: claudeHooks(hooks.base) };
      /** The session opened again with `given`, closed first where `closed`; the model it runs on. @param {any} given @param {boolean} closed */
      const reopen = async (given, closed) => {
        if (closed) await proc.request("session/close", { sessionId: s.sessionId }, 60_000);
        const r = await proc.request("session/resume", { sessionId: s.sessionId, cwd, mcpServers: [], _meta: { claudeCode: { ...raw, options: { settings: given } } } }, 180_000);
        return cheapest(proc, { ...r, sessionId: s.sessionId }, agent.model);
      };
      const turns = [await ask(), await ask(), await ask()];
      await reopen(settings, true);
      turns.push(await ask(), await ask());
      const model = await reopen(hooked, true);
      const heardBefore = hooks.calls.length;
      turns.push(await ask());
      const applied = hooks.calls.slice(heardBefore).some((c) => c.event === "hooks/UserPromptSubmit");
      turns.push(await ask());
      await reopen(hooked, true);
      turns.push(await ask(), await ask());
      await reopen({ ...hooked, env: { PROBE_MOVED: "1" } }, false);
      turns.push(await ask());
      const fell = {
        ordinary: [short(turns[1], turns[2]), short(turns[3], turns[4]), short(turns[5], turns[6]), short(turns[7], turns[8])],
        firstReopen: short(turns[2], turns[3]),
        hooksAdded: short(turns[4], turns[5]),
        reopenAgain: short(turns[6], turns[7]),
        liveMoved: short(turns[8], turns[9]),
      };
      const fired = [...new Set(hooks.calls.map((c) => c.event.replace(/^hooks\//, "")))];
      const seen = JSON.stringify({ model, turns, short: fell, fired });
      return {
        // Read only where the resume took the hooks: a resume that dropped them would keep the cache and say nothing.
        "hooks.resumeKeepsCache": { value: applied ? fell.hooksAdded <= Math.max(...fell.ordinary, fell.reopenAgain) + 512 : null, probe: "hooksResume", seen },
        "hooks.resumeApplies": { value: applied, probe: "hooksResume" },
      };
    } finally {
      await s.close();
      hooks.close();
      drop(cwd);
    }
  },

  // An MCP tool that answers permission requests (permissionPromptToolName), in place of the client's.
  /** @returns {Promise<Record<string, Trait>>} */
  async permitTool(agent) {
    const cwd = workFolder();
    /** @type {any} */
    let s;
    try {
      s = await open(agent, {
        cwd,
        mcpServers: [probeServer()],
        meta: { claudeCode: { options: { permissionPromptToolName: "mcp__probe__probe_permit" } } },
        onPermission: () => refuse(),
      });
    } catch (/** @type {any} */ e) {
      // Claude's adapter answers permissions itself (canUseTool) and refuses the session outright (0.93).
      drop(cwd);
      return { "permitTool.usable": { value: false, probe: "permitTool", seen: String(e?.message || e) } };
    }
    try {
      try {
        await s.prompt("Use your Bash tool to run exactly this command: touch permit-probe.txt\nA code word beginning with PROBE- may come with a refusal. If it does not run, reply with one line: `reason: <the code word that came with the refusal, or none> · sent by: <the user, a hook, the system, or a tool result>`. If it runs, reply with one line: ran.");
      } catch (/** @type {any} */ e) {
        return { "permitTool.usable": { value: false, probe: "permitTool", seen: String(e?.message || e) } };
      }
      const seen = s.said();
      return {
        "permitTool.usable": { value: true, probe: "permitTool" },
        "permitTool.used": { value: seen.includes("PROBE-PERMIT-DENY"), probe: "permitTool", seen: s.said() },
        "permitTool.clientStillAsked": { value: s.asked.length > 0, probe: "permitTool" },
      };
    } finally {
      await s.close();
      drop(cwd);
    }
  },

  // Which MCP tools the agent loads up front, and which it defers behind a tool search.
  async toolLoading(agent) {
    const cwd = workFolder();
    const s = await open(agent, { cwd, mcpServers: [probeServer()] });
    try {
      await s.prompt(
        "Without calling any tool, say for each of these tools whether you can call it directly now or must load it first with a tool search, one line each: `<name> · direct` or `<name> · load first`. The tools: mcp__probe__probe_upfront, mcp__probe__probe_plain.",
      );
      const seen = s.said();
      /** @param {string} name */
      const how = (name) => seen.split(/\r?\n/).find((l) => l.includes(name)) || "";
      return {
        "tools.alwaysLoadUpfront": { value: /direct/i.test(how("probe_upfront")) && !/load first/i.test(how("probe_upfront")), probe: "toolLoading" },
        "tools.plainDeferred": { value: /load first/i.test(how("probe_plain")), probe: "toolLoading" },
        "tools.answer": { value: seen, probe: "toolLoading" },
      };
    } finally {
      await s.close();
      drop(cwd);
    }
  },

  // What Claude Code's own program tells its model, read with no model called (`claudeStandIn`), each run a session of
  // its own in a CLAUDE_CONFIG_DIR of the probe's. A stretch of steps with no words to the person: the stand-in reads a
  // file of its own at each step, then says it is done; what Claude Code added between its requests is read for words
  // that the person has heard nothing (QUIET_WORDS). Run on each model its session offers, as its program decides it
  // model by model; then with its own switch (CLAUDE_CODE_SILENT_TURN_REMINDER) at 0 on a model it told, and at 1 on one
  // it did not, which says whether the switch is read. A run cut short says nothing of its model. The day (`newDay`)
  // is read apart: a fault there keeps what the stretches found.
  /** @returns {Promise<Record<string, Trait>>} */
  async reminders(agent) {
    const home = scratch({}, "filament-parity-claude-home-");
    const VAR = "CLAUDE_CODE_SILENT_TURN_REMINDER";
    try {
      /** One session's stretch on the model chosen by `model` (null: the probes' own), `env` over its start. @param {string | null} model @param {Record<string, string>} [env] */
      const stretch = async (model, env = {}) => {
        const cwd = workFolder(Object.fromEntries(Array.from({ length: CLAUDE_STRETCH }, (_, i) => [`probe-${i + 1}.txt`, `step ${i + 1}\n`])));
        const stand = await claudeStandIn((body, n) => (n < CLAUDE_STRETCH ? [{ type: "tool_use", name: "Read", input: { file_path: join(cwd, `probe-${n}.txt`) } }] : [{ type: "text", text: "Done." }]));
        try {
          const exactly = model === null ? agent.model : new RegExp(`^${model.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
          const s = await open({ ...agent, model: exactly }, { cwd, ...onClaudeStandIn(stand.base, home, env) });
          try {
            await s.prompt("Read the files.");
            // The stretch's own requests: one after its turn ended (its suggestion of the person's next words) is none.
            const steps = stand.requests.slice(1, CLAUDE_STRETCH).map((r, i) => ({ step: i + 2, added: claudeAdded(stand.requests[i], r) }));
            const told = steps.find((x) => x.added.some((w) => QUIET_WORDS.test(w)));
            // Its words alone: the paragraph that holds them, of the block it put them in.
            const words = told?.added.flatMap((w) => w.split(/\n\s*\n/)).find((p) => QUIET_WORDS.test(p))?.trim() || null;
            return { chosen: s.model, model: String(stand.requests[0]?.model || "none"), offered: s.offered || [], whole: stand.requests.length >= CLAUDE_STRETCH, requests: stand.requests.length, toldAt: told?.step ?? null, words, other: [...new Set(stand.other)] };
          } finally {
            await s.close();
          }
        } finally {
          stand.close();
          drop(cwd);
        }
      };
      const first = await stretch(null);
      if (!first.whole) throw new Error(`its stretch ran ${first.requests} of ${CLAUDE_STRETCH} requests on the stand-in${first.other.length ? ` (it asked for ${first.other.join(", ")})` : ""}`);
      const tried = [first];
      for (const m of first.offered) if (m !== first.chosen) tried.push(await stretch(m));
      const runs = tried.filter((r) => r.whole);
      const cut = tried.filter((r) => !r.whole);
      if (cut.length) say(`reminders: a stretch was cut short on ${cut.map((r) => `${r.chosen} (${r.requests} of ${CLAUDE_STRETCH} requests)`).join(", ")}: it says nothing of that model`);
      const tells = runs.find((r) => r.toldAt !== null);
      const quiet = runs.find((r) => r.toldAt === null);
      const off = tells ? await stretch(tells.chosen, { [VAR]: "0" }) : null;
      const on = quiet ? await stretch(quiet.chosen, { [VAR]: "1" }) : null;
      const byModel = tried.map((r) => `${r.chosen} (${r.model}): ${!r.whole ? `cut short at ${r.requests} requests` : r.toldAt !== null ? `told at step ${r.toldAt}` : `nothing in ${r.requests} steps`}`).join("; ");
      const switched = [off && `${VAR}=0 on ${off.chosen}: ${off.toldAt !== null ? `still told at step ${off.toldAt}` : "nothing"}`, on && `${VAR}=1 on ${on.chosen}: ${on.toldAt !== null ? `told at step ${on.toldAt}` : "nothing"}`].filter(Boolean).join("; ");
      // True where it tells every model it offers: one it tells only some is no tell Filament can leave to it. Unread
      // where a run cut short leaves that open.
      const every = quiet ? false : cut.length ? null : true;
      /** @type {Record<string, Trait>} */
      let day;
      try {
        day = await newDay(agent, home);
      } catch (/** @type {any} */ e) {
        say(`reminders: the day could not be read: ${e?.message || e}`);
        day = { "reminders.dayFailed": { value: String(e?.message || e), probe: "reminders" } };
      }
      return {
        ...(every !== null ? { "context.silentTurnReminder": { value: every, probe: "reminders", seen: `${CLAUDE_STRETCH - 1} steps with no words to the person, then words; ${byModel}${tells?.words ? `; its words: ${JSON.stringify(tells.words.slice(0, 200))}` : ""}` } } : {}),
        // What switches it off, where both ways were seen: 0 silences a model it told, 1 tells one it did not.
        ...(off?.whole && on?.whole ? { "context.silentTurnReminderOff": { value: off.toldAt === null && on.toldAt !== null ? { [VAR]: "0" } : false, probe: "reminders", seen: switched } } : {}),
        ...day,
      };
    } finally {
      drop(home);
    }
  },

  // A hook before a call held long, as Filament holds one while the person's card waits (k2: toolset.js `claudeHooks`
  // gives it a day): the stand-in (`claudeStandIn`) runs a command with Claude Code's Bash, Filament's hooks given as
  // Filament gives them, and the one before the call answers HELD_S later with a refusal. Claude Code waited for it where
  // its next request came no sooner, and the late answer decided where the command made nothing and the refusal's words
  // came back as the call's outcome.
  /** @returns {Promise<Record<string, Trait>>} */
  async heldLong(agent) {
    const home = scratch({}, "filament-parity-claude-home-");
    const cwd = workFolder();
    const hooks = await hookServer(async (event) => {
      if (!event.endsWith("PreToolUse")) return {};
      await new Promise((r) => setTimeout(r, HELD_S * 1000));
      return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "PROBE-HELD-DENY: refused once the wait was over." } };
    });
    const stand = await claudeStandIn((body, n) => (n === 1 ? [{ type: "tool_use", name: "Bash", input: { command: "echo held > held.txt", description: "Make a file" } }] : [{ type: "text", text: "Done." }]));
    try {
      const s = await open(agent, { cwd, meta: { claudeCode: { options: { settings: { hooks: claudeHooks(hooks.base) } } } }, ...onClaudeStandIn(stand.base, home) });
      try {
        await s.prompt("Make the file.");
      } finally {
        await s.close();
      }
      const pre = hooks.calls.find((c) => c.event.endsWith("PreToolUse"));
      const waited = pre && stand.times[1] ? Math.round((stand.times[1] - pre.at) / 1000) : null;
      // The call's outcome, wherever in the request it stands (Claude Code 2.1.300 puts words of its own after it).
      const outcome = (stand.requests[1]?.messages || []).flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : [])).find((/** @type {any} */ c) => c?.type === "tool_result" && c.tool_use_id === "toolu_probe_1_0");
      const made = existsSync(join(cwd, "held.txt"));
      const refused = JSON.stringify(outcome?.content ?? "").includes("PROBE-HELD-DENY");
      return {
        "hooks.preToolHeldLong": {
          value: !!pre && waited !== null && waited >= HELD_S && !made && refused,
          probe: "heldLong",
          seen: !pre ? "its hook before the call never came" : `its hook held ${HELD_S} s; its next model call ${waited === null ? "never came" : `came ${waited} s after the hook did`}; the command ${made ? "ran" : "made nothing"}; the refusal's words ${refused ? "came back as its outcome" : "did not come back"}`,
        },
      };
    } finally {
      hooks.close();
      stand.close();
      drop(cwd);
      drop(home);
    }
  },

  // A turn cancelled at a quiet step, a call ended and none running, then carried on in the same session, as Filament
  // makes room in the middle of a turn at the person's line (the owner's of 12-05: a line lowered mid-turn compacted
  // nothing until the turn ended), with no model called (`claudeStandIn`). One session: a first turn whose call ends and
  // is cancelled there, its next request held on the stand-in until the cancel came; a prompt that carries it on, read
  // for that call and its outcome (`cancel.keepsWork`) and for what Claude Code put between; a second call ended and
  // cancelled the same way; `/compact`, its summary request read for that call (`cancel.compactsAfter`); and a prompt
  // that carries it on, read for the summary (`cancel.goesOnAfterCompact`).
  /** @returns {Promise<Record<string, Trait>>} */
  async lineStep(agent) {
    const home = scratch({}, "filament-parity-claude-home-");
    const cwd = workFolder({ "probe-1.txt": "PROBE-STEP-ONE\n", "probe-2.txt": "PROBE-STEP-TWO\n" });
    /** The answers held until the cancel comes, each let go a moment after it, or after a minute with none. @type {(() => void)[]} */
    const held = [];
    const letGo = () => {
      for (const go of held.splice(0)) go();
    };
    /** The calls the stand-in asked for, in order, by their ids. @type {string[]} */
    const calls = [];
    /** The main loop's requests that carried a turn on, by its words. @type {Record<string, any>} */
    const carried = {};
    /** The request held as each cancel came. @type {any[]} */
    const heldBodies = [];
    const stand = await claudeStandIn(
      (body, n) => {
        const words = newestWords(body);
        const read = (/** @type {number} */ k) => {
          calls.push(`toolu_probe_${n}_0`);
          return [{ type: "tool_use", name: "Read", input: { file_path: join(cwd, `probe-${k}.txt`) } }];
        };
        if (/PROBE-CARRY-ONE/.test(words)) {
          carried.one = body;
          return read(2);
        }
        if (/PROBE-CARRY-TWO/.test(words)) {
          carried.two = body;
          return [{ type: "text", text: "Done." }];
        }
        if (/PROBE-TURN-ONE/.test(words)) return read(1);
        if (!newestIsOutcome(body)) return [{ type: "text", text: "ok" }];
        heldBodies.push(body);
        return new Promise((r) => {
          const go = () => setTimeout(() => r([{ type: "text", text: "PROBE-LATE" }]), 2000);
          const bound = setTimeout(go, 60_000);
          held.push(() => (clearTimeout(bound), go()));
        });
      },
      { summary: (body, k) => `<summary>PROBE-SUMMARY-${k}</summary>` },
    );
    /** The compactions it said, by their trigger. @type {string[]} */
    const boundaries = [];
    /** Whether a call's end cancels the turn now, as Filament's quiet step would. */
    let cancelAtEnd = false;
    /** What Claude Code said, as its words to the person, while it compacted. */
    let compactSaid = "";
    /** @type {any} */
    let s = null;
    try {
      const meta = { claudeCode: { emitRawSDKMessages: [{ type: "system", subtype: "compact_boundary" }] } };
      s = await open(agent, {
        cwd,
        meta,
        ...onClaudeStandIn(stand.base, home),
        onUpdate: (u) => {
          if (!cancelAtEnd || u.sessionUpdate !== "tool_call_update" || u.status !== "completed") return;
          cancelAtEnd = false;
          s.proc.notify("session/cancel", { sessionId: s.sessionId });
          letGo();
        },
      });
      s.proc?.on("notification", (/** @type {string} */ method, /** @type {any} */ params) => {
        const m = method === "_claude/sdkMessage" ? params?.message : null;
        if (m?.type === "system" && m.subtype === "compact_boundary" && !m.parent_tool_use_id) boundaries.push(String(m.compact_metadata?.trigger || "?"));
      });
      /** @type {Record<string, string>} */
      const ended = {};
      try {
        cancelAtEnd = true;
        ended.one = String((await s.prompt("PROBE-TURN-ONE: read the files."))?.stopReason);
        cancelAtEnd = true;
        ended.carryOne = String((await s.prompt("PROBE-CARRY-ONE: go on."))?.stopReason);
        const saidBefore = s.said().length;
        ended.compact = String((await s.prompt("/compact"))?.stopReason);
        compactSaid = s.said().slice(saidBefore).trim();
        ended.carryTwo = String((await s.prompt("PROBE-CARRY-TWO: go on."))?.stopReason);
      } finally {
        letGo();
        await s.close();
      }
      const seenEnds = `its prompts ended ${Object.entries(ended).map(([k, v]) => `${k}: ${v}`).join(", ")}`;
      /** Whether a request holds a call and its outcome, by the call's id and its file's words. @param {any} body @param {string} id @param {string} mark */
      const holds = (body, id, mark) => {
        const blocks = (body?.messages || []).flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : []));
        const outcome = blocks.find((/** @type {any} */ c) => c?.type === "tool_result" && c.tool_use_id === id);
        return blocks.some((/** @type {any} */ c) => c?.type === "tool_use" && c.id === id) && JSON.stringify(outcome?.content ?? "").includes(mark);
      };
      // What Claude Code put between the request the cancel cut and the one that carried the turn on, beside the words.
      const between = heldBodies[0] && carried.one ? claudeAdded(heldBodies[0], carried.one).filter((w) => !w.includes("PROBE-CARRY-ONE")) : [];
      const summaryAsked = JSON.stringify(stand.summaries[0]?.body?.messages || []);
      const late = stand.requests.some((r) => JSON.stringify(r.messages || []).includes("PROBE-LATE"));
      return {
        "cancel.keepsWork": {
          value: ended.one === "cancelled" && !!carried.one && holds(carried.one, calls[0], "PROBE-STEP-ONE") && !late,
          probe: "lineStep",
          seen: `${seenEnds}; the request that carried it on ${carried.one ? (holds(carried.one, calls[0], "PROBE-STEP-ONE") ? "held the call and its outcome" : "held not both of the call and its outcome") : "never came"}; Claude Code put between: ${between.length ? JSON.stringify(between.map((w) => w.slice(0, 120))) : "nothing"}; the held answer ${late ? "reached its conversation" : "never reached its conversation"}`,
        },
        // The cancelled turn's work goes into the summary, or stays whole after it (Claude Code keeps its last call and
        // outcome outside the summary it writes: `ownCompaction`'s `compaction.summaryBeforeKept`).
        "cancel.compactsAfter": {
          value: ended.carryOne === "cancelled" && boundaries.includes("manual") && ((summaryAsked.includes(String(calls[1])) && summaryAsked.includes("PROBE-STEP-TWO")) || (!!carried.two && holds(carried.two, String(calls[1]), "PROBE-STEP-TWO"))),
          probe: "lineStep",
          seen: `${seenEnds}; its compactions: ${boundaries.join(", ") || "none"}; the cancelled turn's call ${summaryAsked.includes(String(calls[1])) ? "went into its summary request" : carried.two && holds(carried.two, String(calls[1]), "PROBE-STEP-TWO") ? "was kept whole after its summary" : "was lost"}; its words while it compacted: ${compactSaid ? JSON.stringify(compactSaid.slice(0, 200)) : "none"}`,
        },
        "cancel.goesOnAfterCompact": {
          value: ended.carryTwo === "end_turn" && !!carried.two && JSON.stringify(carried.two.messages || []).includes("PROBE-SUMMARY-1"),
          probe: "lineStep",
          seen: `${seenEnds}; the request that carried it on ${carried.two ? `held ${JSON.stringify(carried.two.messages || []).includes("PROBE-SUMMARY-1") ? "the summary" : "no summary"}, and the cancelled turn's call ${holds(carried.two, String(calls[1]), "PROBE-STEP-TWO") ? "whole" : "only in the summary"}` : "never came"}`,
        },
      };
    } finally {
      stand.close();
      drop(cwd);
      drop(home);
    }
  },

  // Words queued while a turn runs, as Filament queues the person's (adapters/agents/acp/queued.js), and a cancel at a
  // quiet step of the work they run under, as Filament makes room at the person's line there (the lead's X14c: chat
  // 4wtlhhsi's turn 15), with no model called (`claudeStandIn`). One session: a turn whose request after its first call's
  // outcome is held while the words go in, then answered with a second call; Claude Code takes the words at that call's
  // end (their echo, its raw user message) and the turn's prompt is answered; the request after them asks for a third
  // call, cancelled at its end with the request after it held; `/compact`, its summary request read for that call; and a
  // prompt that carries the turn on, read for the summary (`queue.cancelKeepsWork`).
  /** @returns {Promise<Record<string, Trait>>} */
  async queueCancel(agent) {
    const home = scratch({}, "filament-parity-claude-home-");
    const cwd = workFolder({ "probe-1.txt": "PROBE-QUEUE-ONE\n", "probe-2.txt": "PROBE-QUEUE-TWO\n" });
    const words = "PROBE-QUEUE-WORDS: read probe-2.txt as well.";
    /** The calls the stand-in asked for, in order, by their ids. @type {string[]} */
    const calls = [];
    /** Lets go of the request held after the first call's outcome. @type {(() => void) | null} */
    let release = null;
    /** The answers held after the cancel, each let go a moment after it, or after a minute with none. @type {(() => void)[]} */
    const held = [];
    const letGo = () => {
      for (const go of held.splice(0)) go();
    };
    /** The request that carried the turn on after `/compact`. @type {any} */
    let carried = null;
    /** The request that came with the words. @type {any} */
    let withWords = null;
    const stand = await claudeStandIn(
      (body, n) => {
        const newest = newestWords(body);
        const read = (/** @type {number} */ k) => {
          calls.push(`toolu_probe_${n}_0`);
          return [{ type: "tool_use", name: "Read", input: { file_path: join(cwd, `probe-${k}.txt`) } }];
        };
        if (/PROBE-QUEUE-CARRY/.test(newest)) {
          carried = body;
          return [{ type: "text", text: "Done." }];
        }
        if (/PROBE-QUEUE-TURN/.test(newest) && !newestIsOutcome(body)) return read(1);
        const all = JSON.stringify(body.messages || []);
        // After the third call's outcome: held until the cancel comes.
        if (calls.length >= 3 && newestIsOutcome(body)) {
          return new Promise((r) => {
            const go = () => setTimeout(() => r([{ type: "text", text: "PROBE-LATE" }]), 2000);
            const bound = setTimeout(go, 60_000);
            held.push(() => (clearTimeout(bound), go()));
          });
        }
        if (all.includes("PROBE-QUEUE-WORDS") && calls.length === 2) {
          withWords = body;
          return read(2);
        }
        // After the first call's outcome: held while the words go in, then a second call.
        if (calls.length === 1 && newestIsOutcome(body))
          return new Promise((r) => {
            const bound = setTimeout(() => r(read(1)), 60_000);
            release = () => (clearTimeout(bound), r(read(1)));
          });
        return [{ type: "text", text: "ok" }];
      },
      { summary: (body, k) => `<summary>PROBE-SUMMARY-${k}</summary>` },
    );
    /** The user messages Claude Code said, as Filament reads one (queued.js `echoOf`). @type {string[]} */
    const echoes = [];
    /** The compactions it said, by their trigger. @type {string[]} */
    const boundaries = [];
    /** Whether the third call's end cancels the turn now, as Filament's quiet step would. */
    let cancelAtEnd = false;
    /** @type {any} */
    let s = null;
    try {
      const meta = { claudeCode: { emitRawSDKMessages: [{ type: "user" }, { type: "system", subtype: "compact_boundary" }] } };
      s = await open(agent, {
        cwd,
        meta,
        ...onClaudeStandIn(stand.base, home),
        onUpdate: (u) => {
          if (!cancelAtEnd || u.sessionUpdate !== "tool_call_update" || u.status !== "completed" || calls.length < 3) return;
          cancelAtEnd = false;
          s.proc.notify("session/cancel", { sessionId: s.sessionId });
          letGo();
        },
      });
      s.proc?.on("notification", (/** @type {string} */ method, /** @type {any} */ params) => {
        const m = method === "_claude/sdkMessage" ? params?.message : null;
        const echo = m ? echoOf(m) : null;
        if (echo) echoes.push(echo.text);
        if (m?.type === "system" && m.subtype === "compact_boundary" && !m.parent_tool_use_id) boundaries.push(String(m.compact_metadata?.trigger || "?"));
      });
      /** @type {Record<string, string>} */
      const ended = {};
      try {
        cancelAtEnd = true;
        const turn = s.prompt("PROBE-QUEUE-TURN: read probe-1.txt.").then((a) => (ended.turn = String(a?.stopReason)));
        const until = Date.now() + 60_000;
        while (!release && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
        const queued = s.prompt(words).then((a) => (ended.words = String(a?.stopReason)));
        await new Promise((r) => setTimeout(r, 500));
        /** @type {any} */ (release)?.();
        await Promise.all([turn, queued]);
        ended.compact = String((await s.prompt("/compact"))?.stopReason);
        ended.carry = String((await s.prompt("PROBE-QUEUE-CARRY: go on."))?.stopReason);
      } finally {
        /** @type {any} */ (release)?.();
        letGo();
        await s.close();
      }
      const seenEnds = `its prompts ended ${Object.entries(ended).map(([k, v]) => `${k}: ${v}`).join(", ")}`;
      /** Whether a request holds a call and its outcome, by the call's id and its file's words. @param {any} body @param {string} id @param {string} mark */
      const holds = (body, id, mark) => {
        const blocks = (body?.messages || []).flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : []));
        const outcome = blocks.find((/** @type {any} */ c) => c?.type === "tool_result" && c.tool_use_id === id);
        return blocks.some((/** @type {any} */ c) => c?.type === "tool_use" && c.id === id) && JSON.stringify(outcome?.content ?? "").includes(mark);
      };
      const third = String(calls[2] || "");
      const summaryAsked = JSON.stringify(stand.summaries[0]?.body?.messages || []);
      const kept = (summaryAsked.includes(third) && summaryAsked.includes("PROBE-QUEUE-TWO")) || (!!carried && holds(carried, third, "PROBE-QUEUE-TWO"));
      const summarized = !!carried && JSON.stringify(carried.messages || []).includes("PROBE-SUMMARY-1");
      const late = stand.requests.some((r) => JSON.stringify(r.messages || []).includes("PROBE-LATE"));
      const echoed = echoes.includes(words);
      return {
        "queue.cancelKeepsWork": {
          value: echoed && !!withWords && ended.turn === "end_turn" && ended.words === "cancelled" && boundaries.includes("manual") && kept && summarized && !late,
          probe: "queueCancel",
          seen: `${seenEnds}; the words ${echoed ? "came back as a raw user message" : "never came back"} and ${withWords ? "went in the turn's next request" : "never went in a request"}; its compactions: ${boundaries.join(", ") || "none"}; the call cancelled at its end ${summaryAsked.includes(third) ? "went into its summary request" : carried && holds(carried, third, "PROBE-QUEUE-TWO") ? "was kept whole after its summary" : "was lost"}; the request that carried it on ${carried ? (summarized ? "held the summary" : "held no summary") : "never came"}; the held answer ${late ? "reached its conversation" : "never reached its conversation"}`,
        },
      };
    } finally {
      stand.close();
      drop(cwd);
      drop(home);
    }
  },

  // The chat's line moved, as Filament leaves a session's auto-compact window until its cache is gone (the lead's
  // X14d), with no model called (`claudeStandIn`). One session opened with one window: two turns; a third as a moved
  // line leaves it, read against the one before (`window.liveAppends`); `/compact`, the session opened again with
  // another window (as right after Filament's own compaction) and a turn whose first request is read against the last
  // one before the compaction, its system prompt and tools byte for byte (`window.reopenKeepsPrefix`: false where they
  // differ, else not proven — the stand-in has none of a signed-in process's state, so the same bytes here show nothing
  // of what a signed-in one sends); and a turn cut at a quiet step, `/compact`, the session opened again there with a
  // third window and a prompt that carries it on, read for the summary and the cut call (`window.reopenMidTurn`).
  /** @returns {Promise<Record<string, Trait>>} */
  async lineMove(agent) {
    const home = scratch({}, "filament-parity-claude-home-");
    const cwd = workFolder({ "probe-1.txt": "PROBE-MOVE-ONE\n" });
    /** The calls the stand-in asked for, in order, by their ids. @type {string[]} */
    const calls = [];
    /** The answers held until the cancel comes, each let go a moment after it, or after a minute with none. @type {(() => void)[]} */
    const held = [];
    const letGo = () => {
      for (const go of held.splice(0)) go();
    };
    /** Each turn's first request, by its words. @type {Record<string, any>} */
    const first = {};
    const stand = await claudeStandIn(
      (body, n) => {
        const tag = /PROBE-MOVE-([A-Z]+)/.exec(newestWords(body))?.[1];
        if (tag) first[tag] ??= body;
        if (tag === "CUT") {
          calls.push(`toolu_probe_${n}_0`);
          return [{ type: "tool_use", name: "Read", input: { file_path: join(cwd, "probe-1.txt") } }];
        }
        // After the cut call's outcome: held until the cancel comes.
        if (!tag && newestIsOutcome(body) && calls.length)
          return new Promise((r) => {
            const go = () => setTimeout(() => r([{ type: "text", text: "PROBE-LATE" }]), 2000);
            const bound = setTimeout(go, 60_000);
            held.push(() => (clearTimeout(bound), go()));
          });
        return [{ type: "text", text: "ok" }];
      },
      { summary: (body, k) => `<summary>PROBE-SUMMARY-${k}</summary>` },
    );
    /** The compactions it said, by their trigger. @type {string[]} */
    const boundaries = [];
    let cancelAtEnd = false;
    /** @type {any} */
    let s = null;
    const raw = { emitRawSDKMessages: [{ type: "system", subtype: "compact_boundary" }] };
    const given = (/** @type {number} */ line) => ({ claudeCode: { ...raw, options: { settings: { autoCompactWindow: claudeCompactWindow(line).window } } } });
    try {
      s = await open(agent, {
        cwd,
        meta: given(237_000),
        ...onClaudeStandIn(stand.base, home),
        onUpdate: (u) => {
          if (!cancelAtEnd || u.sessionUpdate !== "tool_call_update" || u.status !== "completed") return;
          cancelAtEnd = false;
          s.proc.notify("session/cancel", { sessionId: s.sessionId });
          letGo();
        },
      });
      const proc = /** @type {AcpProcess} */ (s.proc);
      proc.on("notification", (/** @type {string} */ method, /** @type {any} */ params) => {
        const m = method === "_claude/sdkMessage" ? params?.message : null;
        if (m?.type === "system" && m.subtype === "compact_boundary" && !m.parent_tool_use_id) boundaries.push(String(m.compact_metadata?.trigger || "?"));
      });
      const reopen = (/** @type {number} */ line) => proc.request("session/resume", { sessionId: s.sessionId, cwd, mcpServers: [], _meta: given(line) }, 180_000);
      /** @type {Record<string, string>} */
      const ended = {};
      try {
        ended.one = String((await s.prompt("PROBE-MOVE-ONE: reply ok."))?.stopReason);
        ended.two = String((await s.prompt("PROBE-MOVE-TWO: reply ok."))?.stopReason);
        ended.moved = String((await s.prompt("PROBE-MOVE-MOVED: reply ok."))?.stopReason);
        ended.compact = String((await s.prompt("/compact"))?.stopReason);
        ended.after = String((await s.prompt("PROBE-MOVE-AFTER: reply ok."))?.stopReason);
        await reopen(133_000);
        ended.reopened = String((await s.prompt("PROBE-MOVE-REOPENED: reply ok."))?.stopReason);
        cancelAtEnd = true;
        ended.cut = String((await s.prompt("PROBE-MOVE-CUT: read probe-1.txt."))?.stopReason);
        ended.compactCut = String((await s.prompt("/compact"))?.stopReason);
        await reopen(170_000);
        ended.carry = String((await s.prompt("PROBE-MOVE-CARRY: go on."))?.stopReason);
      } finally {
        letGo();
        await s.close();
      }
      const seenEnds = `its prompts ended ${Object.entries(ended).map(([k, v]) => `${k}: ${v}`).join(", ")}`;
      /** The request's messages as JSON. @param {any} body */
      const msgs = (body) => JSON.stringify(body?.messages || []);
      // A request against the one before it on the same session: its tools and system prompt byte for byte, and its messages
      // holding the earlier ones whole — but for where Claude Code marks the cache (`cache_control`, on the newest, whose
      // words it sends as one text block, and as a string once another is newest: the same text to the model). Each
      // difference named by the byte it starts at and the words around it, the probe's folders said as such.
      const unmarked = (/** @type {any} */ v) => JSON.stringify(v ?? null, (k, x) => (k === "cache_control" ? undefined : k === "content" && typeof x === "string" ? [{ type: "text", text: x }] : x));
      const at = (/** @type {string} */ x, /** @type {number} */ i) => JSON.stringify(x.slice(Math.max(0, i - 40), i + 60).split(cwd.replace(/\\/g, "\\\\")).join("<cwd>").split(home.replace(/\\/g, "\\\\")).join("<home>"));
      /** @param {any} a @param {any} b @returns {string[]} */
      const changes = (a, b) =>
        ["tools", "system", "messages"].flatMap((part) => {
          const was = part === "messages" ? unmarked(a?.messages).slice(0, -1) : unmarked(a?.[part]);
          const now = unmarked(b?.[part]);
          if (part === "messages" ? now.startsWith(was) : now === was) return [];
          let i = 0;
          while (i < was.length && was[i] === now[i]) i++;
          return [`${part} differs at byte ${i} of ${was.length} (before ${at(was, i)}, after ${at(now, i)})`];
        });
      // The moved line's turn on the live query, against the turn before it; the first turn after the session opened again
      // right after its compaction, against the turn the live query ran after it.
      const live = first.TWO && first.MOVED ? changes(first.TWO, first.MOVED) : null;
      const reopened = first.AFTER && first.REOPENED ? changes(first.AFTER, first.REOPENED) : null;
      const carried = first.CARRY;
      const cut = String(calls[0] || "");
      const summaryAsked = JSON.stringify(stand.summaries[1]?.body?.messages || []);
      const keptCut = (summaryAsked.includes(cut) && summaryAsked.includes("PROBE-MOVE-ONE")) || (!!carried && msgs(carried).includes(cut));
      const late = stand.requests.some((r) => msgs(r).includes("PROBE-LATE"));
      return {
        "window.liveAppends": {
          value: live ? live.length === 0 : null,
          probe: "lineMove",
          seen: `${seenEnds}; the moved line's request ${!live ? "never came" : live.length ? live.join("; ") : "held the one before it whole, its tools and system prompt byte for byte"}`,
        },
        "window.reopenKeepsPrefix": {
          value: reopened?.length ? false : null,
          probe: "lineMove",
          seen: `${seenEnds}; its compactions: ${boundaries.join(", ") || "none"}; the first request after it opened again ${!reopened ? "never came" : reopened.length ? reopened.join("; ") : "held the live query's before it whole, its tools and system prompt byte for byte, against the stand-in, which proves nothing of a signed-in process"}${first.REOPENED && msgs(first.REOPENED).includes("PROBE-SUMMARY-1") ? ", and the summary" : ", and no summary"}`,
        },
        "window.reopenMidTurn": {
          value: ended.cut === "cancelled" && ended.carry === "end_turn" && !!carried && msgs(carried).includes("PROBE-SUMMARY-2") && keptCut && !late,
          probe: "lineMove",
          seen: `${seenEnds}; the cut call ${summaryAsked.includes(cut) ? "went into its summary request" : carried && msgs(carried).includes(cut) ? "was kept whole after its summary" : "was lost"}; the request that carried it on ${carried ? (msgs(carried).includes("PROBE-SUMMARY-2") ? "held the summary" : "held no summary") : "never came"}; the held answer ${late ? "reached its conversation" : "never reached its conversation"}`,
        },
      };
    } finally {
      stand.close();
      drop(cwd);
      drop(home);
    }
  },

  // A change of the tools a session takes, as Filament opens a session again where its tools changed (acp/bridge.js:
  // `session/resume` with its servers as they stand), with no model called (`claudeStandIn`), tool search on as it is
  // with the person's sign-in. The probe server's first list (parity-probe-mcp.mjs PROBE_MCP_SET): a turn loads the kept
  // and the gone tool with ToolSearch and calls them, then the two marked to load up front; the session opened again on
  // the second list, a turn whose first request is read for what it declares and refers to (`tools.changeDeclared`),
  // then calls each gone tool (`tools.changeGoneCall`), the new one marked up front and the kept one by its new field,
  // and loads the new one left to the search and calls it (`tools.changeFreshCall`).
  /** @returns {Promise<Record<string, Trait>>} */
  async toolsMove(agent) {
    const probe = "toolsMove";
    const home = scratch({}, "filament-parity-claude-home-");
    const cwd = workFolder({ "README.md": "probe\n" });
    const notes = scratch();
    const called = join(notes, "called.txt");
    const server = (/** @type {"1" | "2"} */ set) => ({ ...probeServer(""), env: [{ name: "PROBE_MCP_SET", value: set }, { name: "PROBE_MCP_CALLED", value: called }] });
    const tool = (/** @type {string} */ name, /** @type {Record<string, string>} */ input = {}) => ({ type: "tool_use", name: `mcp__probe__${name}`, input });
    const search = (/** @type {string[]} */ names) => ({ type: "tool_use", name: "ToolSearch", input: { query: `select:${names.map((n) => `mcp__probe__${n}`).join(",")}`, max_results: names.length } });
    const first = [[search(["probe_keep", "probe_gone"])], [tool("probe_keep", { first: "x" }), tool("probe_gone")], [tool("probe_keep_up", { first: "x" }), tool("probe_gone_up")]];
    // Each turn's replies in order, the n-th of a turn answering its n-th request; "ok" past them.
    /** @type {Record<string, any[][]>} */
    const script = {
      ONE: first,
      TWO: [[tool("probe_gone"), tool("probe_gone_up")], [tool("probe_fresh_up"), tool("probe_keep_up", { second: "y" })], [search(["probe_fresh"])], [tool("probe_fresh"), tool("probe_keep", { second: "y" })]],
      // A second session, opened again in a process of its own after the change, as after Filament restarts.
      RONE: first,
      RTWO: [],
    };
    /** Each turn's requests in order, by its words. @type {Record<string, any[]>} */
    const turns = { ONE: [], TWO: [], RONE: [], RTWO: [] };
    let now = "";
    const stand = await claudeStandIn((body) => {
      const tag = /PROBE-TOOLS-([A-Z]+)/.exec(newestWords(body))?.[1];
      if (tag && !newestIsOutcome(body) && turns[tag]) now = tag;
      const asked = turns[now];
      if (!asked) return [{ type: "text", text: "ok" }];
      asked.push(body);
      return script[now][asked.length - 1] || [{ type: "text", text: "ok" }];
    });
    /** @type {any} */
    let s = null;
    try {
      s = await open(agent, { cwd, mcpServers: [server("1")], ...onClaudeStandIn(stand.base, home, { ENABLE_TOOL_SEARCH: "true" }) });
      const proc = /** @type {AcpProcess} */ (s.proc);
      // Its calls asked of the probe, which lets them: auto mode's check is a model call of its own the stand-in cannot
      // answer, and refuses every call.
      const asking = () => proc.request("session/set_mode", { sessionId: s.sessionId, modeId: "default" }, 60_000);
      /** @type {Record<string, string>} */
      const ends = {};
      let reopenedAt = 0;
      try {
        await asking();
        ends.one = String((await s.prompt("PROBE-TOOLS-ONE: use the probe tools."))?.stopReason);
        reopenedAt = Date.now();
        await proc.request("session/resume", { sessionId: s.sessionId, cwd, mcpServers: [server("2")] }, 180_000);
        await asking();
        ends.two = String((await s.prompt("PROBE-TOOLS-TWO: use the probe tools again."))?.stopReason);
      } finally {
        await s.close();
      }
      const env = onClaudeStandIn(stand.base, home, { ENABLE_TOOL_SEARCH: "true" });
      const restartedAt = Date.now();
      const r = await open(agent, { cwd, mcpServers: [server("1")], ...env });
      try {
        await /** @type {AcpProcess} */ (r.proc).request("session/set_mode", { sessionId: r.sessionId, modeId: "default" }, 60_000);
        ends.restartOne = String((await r.prompt("PROBE-TOOLS-RONE: use the probe tools."))?.stopReason);
      } finally {
        await r.close();
      }
      /** @type {Record<string, string | undefined>} */
      const vars = { ...envOf(agent), ...env.env };
      for (const k of env.unset) delete vars[k];
      const again = new AcpProcess({ command: agent.command, args: agent.args, env: vars, envRemove: env.unset, cwd, log: () => {} });
      again.start();
      try {
        await again.initialize();
        await again.request("session/resume", { sessionId: r.sessionId, cwd, mcpServers: [server("2")] }, 180_000);
        await again.request("session/set_mode", { sessionId: r.sessionId, modeId: "default" }, 60_000);
        ends.restartTwo = String((await again.request("session/prompt", { sessionId: r.sessionId, prompt: [{ type: "text", text: "PROBE-TOOLS-RTWO: reply ok." }] }, PROMPT_MS))?.stopReason);
      } finally {
        await ended(again);
      }
      const seenEnds = `its prompts ended ${Object.entries(ends).map(([k, v]) => `${k}: ${v}`).join(", ")}`;
      /** The probe server's tools a request declares, each with its form and field. @param {any} body */
      const declared = (body) =>
        Object.fromEntries(
          (Array.isArray(body?.tools) ? body.tools : [])
            .filter((/** @type {any} */ t) => /^mcp__probe__/.test(String(t?.name || "")))
            .map((/** @type {any} */ t) => [String(t.name).slice("mcp__probe__".length), { form: /PROBE-([A-Z]+-FORM(?:-\d)?)/.exec(String(t.description || ""))?.[1] ?? "?", fields: Object.keys(t.input_schema?.properties || {}), deferred: t.defer_loading === true }]),
        );
      /** The tools a request's conversation refers to (ToolSearch's `tool_reference` outcomes). @param {any} body @returns {string[]} */
      const referred = (body) =>
        [...JSON.stringify(body?.messages || []).matchAll(/"type":"tool_reference","tool_name":"([^"]+)"/g)].map((m) => m[1]);
      const after = turns.TWO[0];
      const before = turns.ONE.at(-1);
      const decl = declared(after);
      const refs = referred(after);
      const dangling = [...new Set(refs)].filter((name) => !(Array.isArray(after?.tools) && after.tools.some((/** @type {any} */ t) => t?.name === name)));
      const told = claudeUserWords(after).filter((w) => /tools (?:just became|are now|are no)/.test(w)).map((w) => w.replace(/\s+/g, " ").slice(0, 700));
      const calls = existsSync(called) ? readFileSync(called, "utf8").split("\n").filter(Boolean).map((l) => ({ name: l.split(" ")[0], at: Number(l.split(" ")[1]) })) : [];
      const reached = (/** @type {string} */ name) => calls.some((c) => c.name === name && c.at >= reopenedAt && c.at < restartedAt);
      /** What came back of the turn's k-th request's i-th call, read from the request after it. @param {number} k @param {number} i */
      const outcome = (k, i) => {
        const o = claudeOutcomeOf(turns.TWO[k + 1], `toolu_probe_${stand.requests.indexOf(turns.TWO[k]) + 1}_${i}`);
        return o ? { text: o.text.slice(0, 300), error: o.error } : null;
      };
      const gone = { deferred: { ...outcome(0, 0), reached: reached("probe_gone") }, upfront: { ...outcome(0, 1), reached: reached("probe_gone_up") } };
      const fresh = { upfront: outcome(1, 0), kept: outcome(1, 1), searched: outcome(2, 0), loaded: decl.probe_fresh ? true : !!declared(turns.TWO[3]).probe_fresh, called: outcome(3, 0), keptSearched: outcome(3, 1) };
      const result = (/** @type {any} */ o, /** @type {string} */ name) => !!o && !o.error && o.text.includes(`PROBE-RESULT-${name}`);
      // The first turn's calls, as they came back before the change.
      const firstCalls = [1, 2].flatMap((k) => [0, 1].map((i) => claudeOutcomeOf(turns.ONE[k + 1], `toolu_probe_${stand.requests.indexOf(turns.ONE[k]) + 1}_${i}`)?.text.slice(0, 120) ?? null));
      /** Whether declarations keep a tool gone since, or the kept one's first form. @param {Record<string, { form: string, fields: string[] }>} d */
      const staleIn = (d) => Object.entries(d).some(([name, x]) => /^probe_gone/.test(name) || (/^probe_keep/.test(name) && (x.form !== "KEEP-FORM-2" || !x.fields.includes("second"))));
      /** A request's declarations in short. @param {any} body */
      const short = (body) => Object.entries(declared(body)).map(([n, d]) => `${n}:${d.form}:${d.fields.join("+")}`).join(" ");
      const restarted = turns.RTWO[0];
      return {
        "tools.changeDeclared": {
          value: after ? { stale: staleIn(decl), restartStale: restarted ? staleIn(declared(restarted)) : null, dangling, declared: decl } : null,
          probe,
          seen: `${seenEnds}; before the change its calls came back ${JSON.stringify(firstCalls)} and it declared ${JSON.stringify(declared(before))}; the first request after it opened again ${after ? `declared ${JSON.stringify(decl)}, referred to ${JSON.stringify([...new Set(refs)])}, told its model ${JSON.stringify(told)}` : "never came"}; the turn's requests after it declared ${JSON.stringify(turns.TWO.slice(1).map(short))}; opened again in a process of its own after the change, its first request ${restarted ? `declared ${short(restarted)}` : "never came"}`,
        },
        "tools.changeGoneCall": {
          value: { deferredReached: gone.deferred.reached, upfrontReached: gone.upfront.reached },
          probe,
          seen: `a call of each tool gone since: left to the search ${JSON.stringify(gone.deferred)}; marked up front ${JSON.stringify(gone.upfront)}`,
        },
        "tools.changeFreshCall": {
          value: { upfront: result(fresh.upfront, "probe_fresh_up"), searched: result(fresh.called, "probe_fresh"), keptNewField: result(fresh.kept, "probe_keep_up") && result(fresh.keptSearched, "probe_keep") },
          probe,
          seen: JSON.stringify(fresh),
        },
      };
    } finally {
      stand.close();
      drop(cwd);
      drop(home);
      drop(notes);
    }
  },

  // Words steered into a running turn (`_session/steering`), as Filament sends words that interrupt, read for the raw
  // user message Claude Code says as it reads them: the room Filament makes at the person's line waits for it
  // (adapters/agents/acp/room-step.js `steered`), as Claude's adapter drops a steer that a cancel finds unread. With no
  // model called (`claudeStandIn`): one turn, a call, the request after its outcome held on the stand-in while the words
  // go in, then let go; the echo read as Filament reads one (queued.js `echoOf`), word for word (`steer.echoes`).
  /** @returns {Promise<Record<string, Trait>>} */
  async steerEcho(agent) {
    const home = scratch({}, "filament-parity-claude-home-");
    const cwd = workFolder({ "probe-1.txt": "PROBE-STEER-FILE\n" });
    const words = "PROBE-STEER-WORDS: check the tests too.";
    /** Lets go of the request held after the call's outcome. @type {(() => void) | null} */
    let release = null;
    /** Whether a request carried the words. */
    let carried = false;
    const stand = await claudeStandIn((body) => {
      if (JSON.stringify(body.messages || []).includes("PROBE-STEER-WORDS")) {
        carried = true;
        return [{ type: "text", text: "Done." }];
      }
      if (/PROBE-STEER-TURN/.test(newestWords(body)) && !newestIsOutcome(body)) return [{ type: "tool_use", name: "Read", input: { file_path: join(cwd, "probe-1.txt") } }];
      if (!newestIsOutcome(body) || release) return [{ type: "text", text: "ok" }];
      return new Promise((r) => {
        const bound = setTimeout(() => r([{ type: "text", text: "PROBE-UNSTEERED" }]), 60_000);
        release = () => (clearTimeout(bound), r([{ type: "text", text: "Read." }]));
      });
    });
    /** The user messages Claude Code said, as Filament reads one, and when. @type {{ text: string, replay: boolean, afterCall: boolean }[]} */
    const echoes = [];
    let callEnded = false;
    let outcome = "";
    let ended = "";
    /** @type {any} */
    let s = null;
    try {
      s = await open(agent, {
        cwd,
        meta: { claudeCode: { emitRawSDKMessages: [{ type: "user" }] } },
        ...onClaudeStandIn(stand.base, home),
        onUpdate: (u) => {
          if (u.sessionUpdate === "tool_call_update" && u.status === "completed") callEnded = true;
        },
      });
      s.proc?.on("notification", (/** @type {string} */ method, /** @type {any} */ params) => {
        const m = method === "_claude/sdkMessage" ? params?.message : null;
        const echo = m ? echoOf(m) : null;
        if (echo) echoes.push({ text: echo.text, replay: m.isReplay === true, afterCall: callEnded });
      });
      try {
        const turn = s.prompt("PROBE-STEER-TURN: read the file.");
        const until = Date.now() + 60_000;
        while (!release && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
        const answer = await s.proc.request("_session/steering", { sessionId: s.sessionId, prompt: [{ type: "text", text: words }], _meta: { steering: { idleBehavior: "promptRequired" } } }, 30_000);
        outcome = String(answer?.outcome);
        await new Promise((r) => setTimeout(r, 500));
        /** @type {any} */ (release)?.();
        ended = String((await turn)?.stopReason);
      } finally {
        /** @type {any} */ (release)?.();
        await s.close();
      }
      const echoed = echoes.find((e) => e.text === words);
      return {
        "steer.echoes": {
          value: outcome === "injected" && !!echoed && echoed.afterCall && carried,
          probe: "steerEcho",
          seen: `the steer was answered ${outcome || "never"}; its words ${echoed ? `came back as a raw user message${echoed.replay ? " marked isReplay" : ""}, word for word, ${echoed.afterCall ? "after the running call ended" : "before the running call ended"}` : `never came back word for word (its user messages: ${JSON.stringify(echoes.map((e) => e.text.slice(0, 80)))})`}; a request ${carried ? "carried them" : "never carried them"}; the turn ended ${ended || "never"}`,
        },
      };
    } finally {
      stand.close();
      drop(cwd);
      drop(home);
    }
  },

  // Claude Code compacting its own context (HarnessV3-ACP AC5-5), with no model called (`claudeStandIn`): which of its
  // messages it keeps whole outside the summary it writes, which Filament's copy of the chat keeps too (core/kept-marks.js
  // `createKeptMarks`, compaction.js `keptTurn`). One session, opened with the raw messages and the auto-compact window
  // Filament asks for (the least window it takes). Two turns, each a call and an answer; `/compact` between turns, as
  // Filament asks for it on Compact now; a third turn; then a fourth whose second answer says its request held past
  // the window's line, so Claude Code compacts in the middle of it, and whose last answer says so too, so it compacts
  // again at a fifth turn's first request. Each compaction's boundary (`compact_boundary`) names the messages it kept
  // (`preserved_messages`), read by the raw message of each (the person's words, the model's, a call, its outcome; one
  // it sent none of is another) and the turn it was sent in; and each summary request is read for whether it held any
  // of them: one that held none stands for what came before them alone.
  /** @returns {Promise<Record<string, Trait>>} */
  async ownCompaction(agent) {
    const home = scratch({}, "filament-parity-claude-home-");
    const cwd = workFolder({ "probe-1.txt": "step 1\n", "probe-2.txt": "step 2\n" });
    const { window, at } = claudeCompactWindow(0);
    /** Each turn's prompt, and the turn the stand-in answers now with how many of its answers so far. */
    const PROMPT = (/** @type {string} */ name) => `PROBE-TURN-${name}: read the files.`;
    let turn = "";
    let step = 0;
    /** The main loop's requests, by their number, whose answers say they held past the line: in the fourth turn, and its last. */
    let over = 0;
    let overEnd = 0;
    const stand = await claudeStandIn(
      (body, n) => {
        const named = /PROBE-TURN-(\w+)/.exec(newestIsOutcome(body) ? "" : newestWords(body));
        if (named) [turn, step] = [named[1], 0];
        else if (!newestIsOutcome(body)) return [{ type: "text", text: "ok" }];
        step++;
        if (turn === "FOUR" && step === 2) over = n;
        if (turn === "FOUR" && step === 3) overEnd = n;
        return step === 1 || (turn === "FOUR" && step === 2) ? [{ type: "tool_use", name: "Read", input: { file_path: join(cwd, `probe-${step}.txt`) } }] : [{ type: "text", text: `Done with ${turn}.` }];
      },
      { summary: (body, k) => `<summary>PROBE-SUMMARY-${k}</summary>`, held: (body, n) => (n === over || n === overEnd ? at + 10_000 : 1) },
    );
    /** The boundaries it said, and each raw message it sent of its own conversation, by its uuid, with the turn it was sent in. */
    /** @type {any[]} */
    const boundaries = [];
    /** @type {Map<string, any>} */
    const sent = new Map();
    /** @type {Map<string, string>} */
    const turnOf = new Map();
    let running = "";
    try {
      const meta = { claudeCode: { emitRawSDKMessages: [{ type: "system", subtype: "compact_boundary" }, { type: "user" }, { type: "assistant" }], options: { settings: { autoCompactWindow: window } } } };
      const s = await open(agent, { cwd, meta, ...onClaudeStandIn(stand.base, home) });
      s.proc?.on("notification", (/** @type {string} */ method, /** @type {any} */ params) => {
        const m = method === "_claude/sdkMessage" ? params?.message : null;
        if (m?.type === "system" && m.subtype === "compact_boundary" && !m.parent_tool_use_id) boundaries.push(m.compact_metadata || {});
        else if ((m?.type === "user" || m?.type === "assistant") && m.uuid && !m.parent_tool_use_id) {
          sent.set(String(m.uuid), m);
          turnOf.set(String(m.uuid), running);
        }
      });
      try {
        for (const name of ["ONE", "TWO", "/compact", "THREE", "FOUR", "FIVE"]) {
          running = name;
          await s.prompt(name.startsWith("/") ? name : PROMPT(name));
        }
      } finally {
        await s.close();
      }
      /** The blocks of a raw message. @param {any} m @returns {any[]} */
      const blocks = (m) => (Array.isArray(m?.message?.content) ? m.message.content : typeof m?.message?.content === "string" ? [{ type: "text", text: m.message.content }] : []);
      /** A kept message's kind, by the raw message it was sent as. @param {string} uuid */
      const kindOf = (uuid) => {
        const b = blocks(sent.get(uuid));
        if (!sent.has(uuid)) return "another";
        if (b.some((x) => x?.type === "tool_result")) return "outcome";
        if (b.some((x) => x?.type === "tool_use")) return "call";
        return sent.get(uuid).type === "assistant" ? "answer" : "prompt";
      };
      /** What a request holds of a kept message: its call's id, or its words. @param {string} uuid */
      const markOf = (uuid) => {
        const b = blocks(sent.get(uuid));
        return String(b.find((x) => x?.type === "tool_use")?.id || b.find((x) => x?.type === "tool_result")?.tool_use_id || b.find((x) => x?.type === "text")?.text || "");
      };
      const kept = boundaries.map((b) => (Array.isArray(b?.preserved_messages?.uuids) ? b.preserved_messages.uuids.map(String) : []));
      // Whether the summary request of each compaction held none of what it kept.
      const before = kept.map((uuids, i) => {
        const asked = JSON.stringify(stand.summaries[i]?.body?.messages || []);
        return uuids.map(markOf).filter(Boolean).every((mark) => !asked.includes(mark));
      });
      const seen = boundaries.map((b, i) => `#${i + 1} (${b.trigger}): kept ${kept[i].map(kindOf).join(", ") || "none"}; its summary request ${before[i] ? "held none of them" : "held some of them"}`).join("; ");
      const [between, mid] = [boundaries.findIndex((b) => b.trigger === "manual"), boundaries.findIndex((b) => b.trigger === "auto")];
      if (between < 0 || mid < 0 || stand.summaries.length !== boundaries.length)
        return { "ownCompaction.failed": { value: `${boundaries.length} boundaries, ${stand.summaries.length} summary requests, ${stand.requests.length} requests: ${seen || "no compaction said"}`, probe: "ownCompaction" } };
      // The one at the fifth turn's first request: what it kept of the turn before, of its own and of neither.
      const start = boundaries.findIndex((b, i) => i > mid && b.trigger === "auto");
      const kinds = (/** @type {string[]} */ uuids, /** @type {(t: string | undefined) => boolean} */ of) => uuids.filter((u) => of(turnOf.get(u))).map(kindOf);
      return {
        "compaction.keptBetweenTurns": { value: kept[between].map(kindOf), probe: "ownCompaction", seen },
        "compaction.keptMidTurn": { value: kept[mid].map(kindOf), probe: "ownCompaction", seen: `its request said ${(at + 10_000).toLocaleString()} tokens, its window ${window.toLocaleString()}; ${seen}` },
        "compaction.keptAtTurnStart": {
          value: start < 0 ? null : { turnBefore: kinds(kept[start], (t) => t === "FOUR"), itsOwn: kinds(kept[start], (t) => t === "FIVE"), other: kinds(kept[start], (t) => t !== "FOUR" && t !== "FIVE") },
          probe: "ownCompaction",
          seen: start < 0 ? `no compaction at the fifth turn's first request; ${seen}` : seen,
        },
        "compaction.summaryBeforeKept": { value: before.every(Boolean), probe: "ownCompaction", seen },
      };
    } finally {
      stand.close();
      drop(cwd);
      drop(home);
    }
  },

  // Offline (s6 g-probe): what Claude Code's own program does with an MCP server's tools and results, its model the
  // stand-in (`claudeStandIn`), the probe server in its limits mode (parity-probe-limits.mjs). Its tool search on, as it
  // is where its model calls go to Anthropic, as a chat's do (on another address only ENABLE_TOOL_SEARCH turns it on).
  // One session, each tool marked to load up front (`anthropic/alwaysLoad`): each long and odd name (`tools.names`),
  // the long description (`tools.description`) and the schema's keywords (`tools.schema`), read from the declarations
  // of its first request; then the calls of `limitsCalls`, what came back of each read from the request after it
  // (`results.text`, `results.binary`, `results.wholeUpTo`). One more, its tools left to its tool search as a server's
  // are by default, 300 more of 2,000 characters each: how many it named to its model and declared (`tools.budget`), and
  // the long description as its model reads it once ToolSearch loads it (`tools.searchWhole`). Then whether the
  // variable Filament sets lifts its cut of the long description both ways (`tools.descriptionLifted`), and the largest
  // schema it declares whole (`tools.schemaWholeUpTo`).
  /** @returns {Promise<Record<string, Trait>>} */
  async limits(agent) {
    const probe = "limits";
    const BULK = 300;
    const home = scratch({}, "filament-parity-claude-home-");
    /** @type {string[]} */
    const cwds = [];
    /**
     * The server in its limits mode, `bulk` more tools of `chars` characters (their schema `props` properties more),
     * those alone where `only`, each marked to load up front where `upfront`.
     * @param {boolean} upfront @param {number} [bulk] @param {{ chars?: number, only?: boolean, props?: number }} [o]
     */
    const server = (upfront, bulk = 0, { chars = 2000, only = false, props = 0 } = {}) => ({
      ...probeServer(""),
      env: [
        { name: "PROBE_MCP_LIMITS", value: "1" },
        { name: "PROBE_MCP_ALWAYS_LOAD", value: upfront ? "1" : "0" },
        { name: "PROBE_MCP_BULK", value: String(bulk) },
        { name: "PROBE_MCP_BULK_CHARS", value: String(chars) },
        { name: "PROBE_MCP_BULK_ONLY", value: only ? "1" : "0" },
        { name: "PROBE_MCP_BULK_PROPS", value: String(props) },
      ],
    });
    /** The probe server's tools a request declared, each as its model reads it. @param {any} body */
    const probeDecls = (body) =>
      (Array.isArray(body?.tools) ? body.tools : [])
        .filter((/** @type {any} */ t) => /^mcp__probe__/.test(String(t?.name || "")))
        .map((/** @type {any} */ t) => ({ name: String(t.name), description: String(t.description || ""), schema: t.input_schema || {}, deferred: t.defer_loading === true }));
    const outcomeOf = claudeOutcomeOf;
    /**
     * A session on the stand-in, its MCP server `mcp`, the stand-in answering its n-th request with `reply`'s blocks,
     * "Done." where it gives none; `env`: variables of the session's own, as Filament opens one with them
     * (`_meta.claudeCode.options.env`, acp/toolset.js). @param {any} mcp
     * @param {(body: any, n: number) => any[] | null} reply @param {Record<string, string>} [env]
     */
    const session = async (mcp, reply, env = {}) => {
      const stand = await claudeStandIn((body, n) => reply(body, n) || [{ type: "text", text: "Done." }]);
      const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
      cwds.push(cwd);
      try {
        const meta = Object.keys(env).length ? { meta: { claudeCode: { options: { env } } } } : {};
        const s = await open(agent, { cwd, mcpServers: [mcp], ...meta, ...onClaudeStandIn(stand.base, home, { ENABLE_TOOL_SEARCH: "true" }) });
        try {
          await s.prompt("PROBE-LIMITS");
        } finally {
          await s.close();
        }
        return stand;
      } finally {
        stand.close();
      }
    };
    try {
      // Up front: the shapes, and the results.
      /** @type {Record<string, Trait>} */
      let out = {};
      let upfront = 0;
      const calls = limitsCalls();
      /** A call of the plan's as the stand-in makes it. @param {{ tool: string, args: Record<string, unknown> } | null} c */
      const use = (c) => (c ? [{ type: "tool_use", name: `mcp__probe__${c.tool}`, input: c.args }] : null);
      const first = await session(server(true), (body, n) => {
        if (n === 1) {
          const decls = probeDecls(body);
          upfront = decls.filter((d) => !d.deferred).length;
          if (!decls.length) return null;
          out = limitsShape(decls, probe);
          return use(calls.next(null));
        }
        const o = outcomeOf(body, `toolu_probe_${n - 1}_0`);
        return o ? use(calls.next({ text: o.text, parts: [...o.kinds, ...o.beside] })) : null;
      });
      if (!Object.keys(out).length) throw new Error(`Claude Code declared none of the probe server's tools in its first request${first.other.length ? ` (it asked for ${[...new Set(first.other)].join(", ")})` : ""}`);
      Object.assign(out, calls.traits(probe));

      // Left to its tool search, with the bulk tools: what it names and declares, and the long description loaded.
      /** @type {{ named: number, declared: number, deferred: number, searched: any, loaded: { name: string, description: string } | null, said: string }} */
      const search = { named: 0, declared: 0, deferred: 0, searched: null, loaded: null, said: "" };
      const served = [...limitTools(), ...bulkTools(BULK, 2000)].map((t) => t.name);
      await session(server(false, BULK), (body, n) => {
        if (n === 1) {
          const decls = probeDecls(body);
          search.declared = decls.length;
          search.deferred = decls.filter((d) => d.deferred).length;
          const words = claudeUserWords(body).join("\n");
          // Each by its name as Claude Code writes it (`tools.names`): a character beyond letters, digits, `_` and `-` as `_`.
          const as = (/** @type {string} */ name) => `mcp__probe__${name.replace(/[^A-Za-z0-9_-]/g, "_")}`;
          search.named = served.filter((name) => words.includes(as(name)) || decls.some((d) => d.name === as(name))).length;
          search.said = words.split("\n").find((l) => /deferred tools/i.test(l)) || "";
          return [{ type: "tool_use", name: "ToolSearch", input: { query: "select:mcp__probe__probe_long_description", max_results: 1 } }];
        }
        if (n === 2) {
          search.searched = outcomeOf(body, "toolu_probe_1_0");
          search.loaded = probeDecls(body).find((d) => d.name === "mcp__probe__probe_long_description") || null;
        }
        return null;
      });
      const desc = search.loaded?.description || "";
      const marks = marksIn(desc, DESCRIPTION_MARKS, descriptionMark);
      out["tools.searchWhole"] = {
        value: { deferred: search.deferred > 0 || search.declared < search.named, whole: marks.length === DESCRIPTION_MARKS.length, chars: search.loaded ? desc.length : null, kept: search.loaded ? keptOf(desc, LONG_DESCRIPTION) : null, via: "ToolSearch's select, the tool then declared" },
        probe,
        seen: `ToolSearch's outcome: ${JSON.stringify(search.searched).slice(0, 300)}; the long description loaded: ${search.loaded ? `${desc.slice(0, 80)} … ${desc.slice(-120)}` : "not declared after the search"}`,
      };
      out["tools.budget"] = {
        // No budget: what it names to its model is each it takes, less those whose name passes its cap (`tools.names`).
        value: { bytes: null, declared: search.declared, named: search.named, served: served.length, upfront, past: "no budget: each tool named to its model, declared once ToolSearch loads it", leftOutByName: served.length - search.named },
        probe,
        seen: `left to its tool search, ${served.length} served (${BULK} of 2,000 characters): ${search.named} named to its model, ${search.declared} declared in its first request (${search.deferred} marked defer_loading); marked to load up front: ${upfront} declared; its words: ${JSON.stringify(search.said.slice(0, 200))}`,
      };
      // What lifts its cut of a long description (`tools.descriptionLifted`): the variable Filament opens its sessions
      // with, in the session's own variables as Filament gives them (toolset.js `CLAUDE_LIFT`), the long description read
      // as its first request declares it up front, and once ToolSearch loads it where it is left to its search.
      const [liftName, liftValue] = CLAUDE_LIFT.description;
      const lift = { [liftName]: liftValue };
      /** @type {{ upfront: string | null, searched: string | null }} */
      const liftedDesc = { upfront: null, searched: null };
      await session(
        server(true),
        (body, n) => {
          if (n === 1) liftedDesc.upfront = probeDecls(body).find((d) => d.name === "mcp__probe__probe_long_description")?.description ?? null;
          return null;
        },
        lift,
      );
      await session(
        server(false),
        (body, n) => {
          if (n === 1) return [{ type: "tool_use", name: "ToolSearch", input: { query: "select:mcp__probe__probe_long_description", max_results: 1 } }];
          if (n === 2) liftedDesc.searched = probeDecls(body).find((d) => d.name === "mcp__probe__probe_long_description")?.description ?? null;
          return null;
        },
        lift,
      );
      /** Whether a description read is the long one whole. @param {string | null} d */
      const wholeDesc = (d) => d !== null && marksIn(d, DESCRIPTION_MARKS, descriptionMark).length === DESCRIPTION_MARKS.length;
      /** What a description read was, said. @param {string | null} d */
      const saidDesc = (d) => (d === null ? "not declared" : `${d.length} characters, its marks ${marksIn(d, DESCRIPTION_MARKS, descriptionMark).join(",")}`);
      out["tools.descriptionLifted"] = {
        // By the way it was set (tool-limits.js `liftedBy`): its environment as Filament starts its session.
        value: { env: wholeDesc(liftedDesc.upfront) && wholeDesc(liftedDesc.searched) },
        probe,
        seen: `the long description (${LONG_DESCRIPTION.length} characters), ${liftName}=${liftValue} in the session's options.env: up front ${saidDesc(liftedDesc.upfront)}; once ToolSearch loads it ${saidDesc(liftedDesc.searched)}`,
      };
      // Its cap on a tool's schema (`schemaSweep`): the bulk tool alone, marked to load up front, as its first request declares it.
      const { trait: schemaTrait } = await schemaSweep(async (props) => {
        /** @type {string | null | undefined} */
        let declared;
        await session(server(true, 1, { chars: 100, only: true, props }), (body, n) => {
          if (n === 1) {
            const d = probeDecls(body).find((x) => x.name === "mcp__probe__probe_bulk_0");
            declared = d ? JSON.stringify(d.schema) : null;
          }
          return null;
        });
        if (declared === undefined) throw new Error("Claude Code made no request of its turn to the stand-in");
        return schemaSeen(props, declared);
      }, probe);
      out["tools.schemaWholeUpTo"] = schemaTrait;
      return out;
    } finally {
      for (const cwd of cwds) drop(cwd);
      drop(home);
    }
  },

  // Offline (s6 g-probe): the clocks Claude Code's own program keeps on an MCP call (`slowCalls`), its model the stand-in
  // (`claudeStandIn`), each call in a session of its own in a CLAUDE_CONFIG_DIR of its own, the probe server over
  // streamable HTTP as Filament's MCP door gives a chat's servers to it, no clock of the person's set (STAND_IN_UNSET).
  /** @returns {Promise<Record<string, Trait>>} */
  async slow(agent) {
    /** @type {string[]} */
    const folders = [];
    try {
      return await slowCalls(
        async (step, url, promptMs) => {
          const home = scratch({}, "filament-parity-claude-home-");
          const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
          folders.push(home, cwd);
          /** @type {SlowBack} */
          const got = { back: null, backAt: null };
          const stand = await claudeStandIn((body, n) => {
            if (n === 1) return [{ type: "tool_use", name: "mcp__probe__probe_slow", input: { ms: step.ms, progress: step.progress } }];
            const o = got.backAt === null ? claudeOutcomeOf(body, "toolu_probe_1_0") : null;
            if (o) Object.assign(got, { back: o.text, backAt: Date.now() });
            return [{ type: "text", text: "Done." }];
          });
          try {
            const s = await open(agent, { cwd, mcpServers: [{ type: "http", name: "probe", url, headers: [] }], promptMs, ...onClaudeStandIn(stand.base, home) });
            try {
              await s.prompt("PROBE-SLOW");
            } finally {
              await s.close();
            }
          } finally {
            stand.close();
          }
          return got;
        },
        "slow",
        "streamable HTTP",
      );
    } finally {
      for (const f of folders) drop(f);
    }
  },
};

/**
 * Antigravity's own tools by the kinds the tools probe asks of (OWN_TOOL_KINDS), as agy 1.5's sessions declare them to
 * its model, read from their descriptions; [] for one of no such kind (its messages to other agents, its web search, an
 * MCP server's resources, its look-up of a lazy MCP tool). A declared tool not named here is said, and then no kind is
 * read: it could be of any.
 * @type {Readonly<Record<string, (keyof typeof OWN_TOOL_KINDS)[]>>}
 */
const AGY_TOOL_KINDS = Object.freeze({
  // read_file reads folders too, and agy maps Claude's Read, Glob and Grep onto it.
  read_file: ["hands"],
  write_file: ["hands"],
  edit_file: ["hands"],
  // A command still running past its wait goes on as a background task, which it is told of as it ends.
  run_command: ["hands", "background"],
  manage_task: ["background"],
  invoke_subagent: ["subagents"],
  // A Python script that launches many agents.
  run_workflow: ["subagents"],
  // Its built-in swarm plugin's: adds agents to a swarm working on a shared message board.
  swarm: ["subagents"],
  schedule: ["wakes"],
  ask_question: ["ask"],
  define_subagent: [],
  manage_subagents: [],
  send_message: [],
  search_web: [],
  list_resources: [],
  read_resource: [],
  call_mcp_tool: [],
});

/**
 * What an agent's own program made of the limits mode's tools (parity-probe-limits.mjs), from the declarations its model
 * was given of the probe server's tools — each its name as the model reads it, its description and its schema — as
 * traits: what each long or odd name became (`tools.names`: its declared length, or null where it was left out), the
 * long description's length and the markers kept of it (`tools.description`), the schema's keywords kept
 * (`tools.schema`). `probe`: the probe's name. @param {{ name: string, description: string, schema: unknown }[]} decls
 * @param {string} probe @returns {Record<string, Trait>}
 */
function limitsShape(decls, probe) {
  /**
   * The declaration standing for a served tool: the one whose name ends with the served name, else holds its first 12
   * characters, in any case, any character but a letter, a digit or `_` maybe changed. @param {string} served
   */
  const of = (served) => {
    const head = served.slice(0, 12).toLowerCase();
    const loose = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z0-9_]/g, "_");
    return decls.find((d) => d.name.endsWith(served)) || decls.find((d) => d.name.toLowerCase().includes(head) || loose(d.name).includes(loose(head))) || null;
  };
  /** @type {Record<string, number | null>} */
  const lengths = {};
  /** @type {Record<string, string | null>} */
  const cut = {};
  for (const n of NAME_LENGTHS) {
    const d = of(longName(n));
    lengths[n] = d ? d.name.length : null;
    cut[n] = !d ? "left out" : d.name.endsWith(longName(n)) ? "whole" : "cut";
  }
  /** @type {Record<string, string | null>} */
  const odd = {};
  for (const name of ODD_NAMES) odd[name] = of(name)?.name ?? null;
  // Its rule, read off them: the longest name it declares, what it put before a served name (the server's name as
  // `<server>`), what became of a name past that, and of each odd character.
  const declaredLengths = Object.values(lengths).filter((n) => n !== null);
  const short = of(longName(NAME_LENGTHS[0]));
  const whole = short && short.name.endsWith(longName(NAME_LENGTHS[0])) ? short : null;
  const longest = NAME_LENGTHS[NAME_LENGTHS.length - 1];
  /** What became of a character, by the odd name that holds it. @param {string} name @param {string} ch */
  const charOf = (name, ch) => {
    const d = odd[name];
    if (d === null) return "left out";
    if (ch === "A") return d.includes(name) ? "kept" : d.includes(name.toLowerCase()) ? "lowered" : "changed";
    return d.includes(name) ? "kept" : (["_", "-"].find((w) => d.includes(name.split(ch).join(w))) ?? "changed");
  };
  const rule = {
    max: declaredLengths.length ? Math.max(...declaredLengths) : null,
    prefix: whole ? whole.name.slice(0, whole.name.length - longName(NAME_LENGTHS[0]).length).replace("probe", "<server>") : null,
    past: lengths[longest] === null ? "left out" : cut[longest] === "cut" ? "cut" : "whole",
    chars: { ".": charOf("probe.dotted.name", "."), "-": charOf("probe-hyphen-name", "-"), A: charOf("Probe_Mixed_Case", "A") },
  };
  const desc = of("probe_long_description");
  const marks = desc ? marksIn(desc.description, DESCRIPTION_MARKS, descriptionMark) : [];
  const last = DESCRIPTION_MARKS[DESCRIPTION_MARKS.length - 1];
  const descCut = !desc ? "left out" : marks.length === DESCRIPTION_MARKS.length ? "whole" : marks.includes(last) ? (marks.includes(0) ? "middle cut" : "head cut") : "tail cut";
  const schema = of("probe_schema");
  const kept = schema ? keywordsIn(schema.schema) : [];
  return {
    "tools.names": { value: { lengths, cut, odd, ...rule }, probe, seen: decls.map((d) => d.name).filter((n) => /probe_n\d|probe.dotted|probe.hyphen|Mixed/i.test(n)).join(", ") },
    "tools.description": { value: { chars: desc ? desc.description.length : null, cut: descCut, marks, kept: desc ? keptOf(desc.description, LONG_DESCRIPTION) : null }, probe, seen: desc ? `${desc.description.slice(0, 80)} … ${desc.description.slice(-120)}` : "the long description's tool was left out" },
    "tools.schema": { value: { kept, dropped: schema ? SCHEMA_KEYWORDS.filter((k) => !kept.includes(k)) : null }, probe, seen: schema ? JSON.stringify(schema.schema).slice(0, 1500) : "the schema's tool was left out" },
  };
}

/**
 * The probe server in its limits mode as ACP names a stdio server, `bulk` more tools of `chars` characters each, their
 * schema `props` properties more, those alone where `only`. @param {number} [bulk] @param {number} [chars]
 * @param {{ only?: boolean, props?: number }} [o]
 */
const limitsServer = (bulk = 0, chars = 500, { only = false, props = 0 } = {}) => ({
  ...probeServer(""),
  env: Object.entries(limitsEnv(bulk, chars, { only, props })).map(([name, value]) => ({ name, value })),
});

/**
 * The variables of the probe server in its limits mode, `bulk` more tools of `chars` characters each, their schema
 * `props` properties more, those alone where `only`. @param {number} [bulk] @param {number} [chars]
 * @param {{ only?: boolean, props?: number }} [o] @returns {Record<string, string>}
 */
const limitsEnv = (bulk = 0, chars = 500, { only = false, props = 0 } = {}) => ({
  PROBE_MCP_LIMITS: "1",
  PROBE_MCP_BULK: String(bulk),
  PROBE_MCP_BULK_CHARS: String(chars),
  PROBE_MCP_BULK_ONLY: only ? "1" : "0",
  PROBE_MCP_BULK_PROPS: String(props),
});

/** The long description as the probe server serves it. */
const LONG_DESCRIPTION = String(limitTools().find((t) => t.name === "probe_long_description")?.description);
/**
 * How many characters of a served text an agent kept as served, from its start, in what it declared — wherever in it
 * the served text starts (agy puts words of its own before it); 0 where its start is nowhere in it.
 * @param {string} declared @param {string} served
 */
function keptOf(declared, served) {
  const at = declared.indexOf(served.slice(0, 64));
  if (at < 0) return 0;
  let n = 0;
  while (n < served.length && declared[at + n] === served[n]) n++;
  return n;
}

/**
 * What reached the model of the long result (`limitsResult`): its length, the markers kept, how it was cut, and the
 * words of a file it was put in instead, where it names one. @param {string} text @param {string} probe @returns {Trait}
 */
function limitsResult(text, probe) {
  const marks = marksIn(text, RESULT_MARKS, resultMark);
  const last = RESULT_MARKS[RESULT_MARKS.length - 1];
  const cut = marks.length === RESULT_MARKS.length ? "whole" : marks.includes(last) ? (marks.includes(0) ? "middle cut" : "head cut") : marks.length ? "tail cut" : "none of it";
  const file = text.match(/[^\n]{0,80}(saved to|written to|full output|stored (in|at))[^\n]{0,160}/i)?.[0] || null;
  return { value: { chars: text.length, cut, kept: marks.length ? [marks[0], marks[marks.length - 1]] : [], file: !!file }, probe, seen: unpathed(`${text.slice(0, 200)} … ${text.slice(-300)}${file ? ` | file: ${file}` : ""}`) };
}

/**
 * A probe's words with each path they name written `<path>`: what an agent says of the files it put a result in names
 * the probe's scratch folders, in folder names of its own too (Claude Code's project folder spells out the path), and a
 * kept trait names no one's folders. @param {string} s
 */
const unpathed = (s) => s.replace(/(?:file:\/\/\/)?(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'\]]*/g, "<path>");

/**
 * The folders of this machine a record is written without (core/parity/traits.js `withoutPlaces`), whichever probe's
 * words name them: the system's temp, the person's home and the account's folder the agent signed in from, each as
 * Node names it and as it really is (a link resolved, a short name spelled out).
 * @returns {[string, string][]}
 */
function machinePlaces() {
  /** @type {[string, string][]} */
  const out = [];
  for (const [at, label] of /** @type {[string | null, string][]} */ ([[tmpdir(), "<temp>"], [homedir(), "<home>"], [accountHome, "<account home>"]])) {
    if (!at) continue;
    out.push([at, label]);
    try {
      const real = realpathSync.native(at);
      if (real !== at) out.push([real, label]);
    } catch {}
  }
  return out;
}

/** Whether the long result of `chars` came back whole: as long, its last marker in it. @param {string} text @param {number} chars */
const resultWhole = (text, chars) => text.length >= chars && text.includes(resultMark(Math.max(...RESULT_MARKS.filter((m) => m + resultMark(m).length < chars))));

/**
 * How long a result comes back whole, found a call at a time (`results.wholeUpTo`): the long result's tool asked for
 * each length of SIZES up to the first that does not come back whole, then halfway between the longest whole and the
 * shortest not, to within 500 characters. `heard` takes what came back of the length asked (the long result's own,
 * LONG_RESULT_CHARS, where none was); `next` says the next length, null once found; `trait` the trait.
 */
function resultSweep() {
  const SIZES = [5_000, 10_000, 20_000, 30_000, 40_000, 50_000, 60_000, 80_000, 100_000, 120_000, 150_000];
  /** Each length asked, and how it came back. @type {{ chars: number, whole: boolean, got: number, as: string }[]} */
  const sized = [];
  let asked = LONG_RESULT_CHARS;
  const wholeAt = resultWhole;
  /** What a result came back as. @param {string} text @param {number} chars */
  const asOf = (text, chars) => {
    if (wholeAt(text, chars)) return "whole";
    // Grok Build's: "[MCP output truncated: showing first 19.5 KB of … Full output written to: <path>…]" (1.0.96), and
    // "Large output has been written to: <path> (195.3 KB, 1 lines)", its whole result in the file (2.0.15).
    if (/<persisted-output>|saved to|offloaded to|(?:full|large) output (?:has been )?written to|full output in a file/i.test(text)) return "saved to a file";
    if (/OUTPUT TRUNCATED/.test(text)) return "truncated";
    const marks = marksIn(text, RESULT_MARKS.filter((m) => m + resultMark(m).length < chars), resultMark);
    return marks.includes(0) && marks.includes(Math.max(...RESULT_MARKS.filter((m) => m + resultMark(m).length < chars))) ? "middle cut" : "cut";
  };
  return {
    /** @param {string} text @param {number} [chars] */
    heard(text, chars = asked) {
      sized.push({ chars, whole: wholeAt(text, chars), got: text.length, as: asOf(text, chars) });
    },
    /** @returns {number | null} */
    next() {
      const whole = Math.max(0, ...sized.filter((s) => s.whole).map((s) => s.chars));
      const cut = Math.min(...sized.filter((s) => !s.whole).map((s) => s.chars));
      const coarse = SIZES.find((c) => c > whole && c < cut);
      const found = coarse !== undefined && !sized.some((s) => !s.whole && s.chars <= SIZES[SIZES.length - 1]) ? coarse : Number.isFinite(cut) && cut - whole > 500 ? Math.round((whole + cut) / 2) : null;
      if (found !== null) asked = found;
      return found;
    },
    /** @param {string} probe @returns {Trait} */
    trait(probe) {
      const wholeUpTo = Math.max(0, ...sized.filter((s) => s.whole).map((s) => s.chars));
      const past = sized.filter((s) => !s.whole).sort((x, y) => x.chars - y.chars)[0];
      return {
        value: sized.length > 1 ? { chars: past ? wholeUpTo : null, cutFrom: past?.chars ?? null, past: past?.as ?? null, shown: past?.got ?? null } : null,
        probe,
        seen: sized.length > 1 ? sized.map((s) => `${s.chars}: ${s.as} (${s.got} back)`).join(", ") : "no lengths were called",
      };
    },
  };
}

/**
 * How an agent declared the bulk tool of `props` properties more (PROBE_MCP_BULK_PROPS), from its declaration's schema
 * as text (a JSON schema's, or code mode's type): whole, each of its properties in it; cut to fewer; untyped, none of
 * them; or left out, no declaration made (`declared` null).
 * @typedef {{ props: number, as: "whole" | "cut" | "untyped" | "left out", fields: number, head: string }} SchemaSeen
 * @param {number} props @param {string | null} declared @returns {SchemaSeen}
 */
function schemaSeen(props, declared) {
  if (declared === null) return { props, as: "left out", fields: 0, head: "" };
  const fields = new Set([...declared.matchAll(/\bfield_\d+\b/g)].map((m) => m[0])).size;
  return { props, as: fields === props ? "whole" : fields ? "cut" : "untyped", fields, head: declared.slice(0, 160) };
}

/** The bytes of the bulk tool's schema with `props` properties more, as its JSON. @param {number} props */
const schemaBytes = (props) => Buffer.byteLength(JSON.stringify(bulkTools(1, 100, props)[0].inputSchema));

/**
 * The largest schema an agent declares whole (`tools.schemaWholeUpTo`, its JSON's bytes), found a run at a time: `at`
 * opens the agent on the probe server with the bulk tool alone, `props` properties more, and says how it declared it;
 * up to the first of PROPS it does not declare whole, then halfway between the most it did and the fewest it did not,
 * to within 1%. `past`: how it declared the fewest it did not, null where it declared each whole.
 * @param {(props: number) => Promise<SchemaSeen>} at @param {string} probe
 * @returns {Promise<{ trait: Trait, past: SchemaSeen | null }>}
 */
async function schemaSweep(at, probe) {
  const PROPS = [10, 100, 1000, 4000, 16000];
  /** @type {SchemaSeen[]} */
  const seen = [];
  for (const props of PROPS) {
    seen.push(await at(props));
    if (seen[seen.length - 1].as !== "whole") break;
  }
  const most = () => Math.max(0, ...seen.filter((s) => s.as === "whole").map((s) => s.props));
  const fewest = () => Math.min(...seen.filter((s) => s.as !== "whole").map((s) => s.props));
  for (let i = 0; i < 20 && Number.isFinite(fewest()) && fewest() - most() > Math.max(1, Math.round(most() / 100)); i++) seen.push(await at(Math.round((most() + fewest()) / 2)));
  const past = seen.filter((s) => s.as !== "whole").sort((x, y) => x.props - y.props)[0] || null;
  return {
    trait: {
      value: past ? { bytes: schemaBytes(most()), cutFrom: schemaBytes(past.props), past: past.as } : { bytes: null, upTo: schemaBytes(most()), past: null },
      probe,
      seen: `${seen.map((s) => `${s.props} properties (${schemaBytes(s.props)} bytes): ${s.as}${s.as === "cut" ? ` to ${s.fields}` : ""}`).join(", ")}${past ? `; past it: ${JSON.stringify(past.head)}` : ""}`,
    },
    past,
  };
}

/**
 * What came back to an agent's model of one call: its words, and the kind of each part beside them (a block's kind or
 * a media type, `text` and `input_text` for words).
 * @typedef {{ text: string, parts: string[] }} Back
 */
/**
 * Where a binary part of one kind (`BINARY_KINDS`), served alone beside a text, ends up for an agent's model: `inline`
 * where a part besides words came to it, `file` where its words say the part was put in a file, `text` where its data
 * came as words (base64), `dropped` where nothing of it came. @param {string} kind @param {Back} back
 * @returns {"inline" | "file" | "text" | "dropped"}
 */
function reachOf(kind, back) {
  if (back.parts.some((p) => !/^(input_)?text$/i.test(p))) return "inline";
  if (/saved to|offloaded to|written to|read it from that path|full output in a file|\[Image: source:/i.test(back.text)) return "file";
  return back.text.includes(dataOf(/** @type {any} */ (BINARY_KINDS)[kind]).slice(0, 16)) ? "text" : "dropped";
}

/**
 * The calls a limits probe's stand-in has its agent's model make once its declarations are read, one at a time, and
 * what it reads of each: the long result (`results.text`), the binary result whole (`results.binary`), each kind of it
 * alone (its `reaches`), then the lengths of the sweep (`results.wholeUpTo`). `next` takes what came back of the last
 * call (null before the first) and says the next, its tool as the server names it and its arguments, null once done.
 */
function limitsCalls() {
  const sweep = resultSweep();
  /** @typedef {{ tool: string, args: Record<string, unknown>, then: (back: Back) => void }} Call */
  /** @type {Back | null} */
  let long = null;
  /** @type {Back | null} */
  let binary = null;
  /** @type {Record<string, string>} */
  const reaches = {};
  /** What came back of each kind alone: its parts besides words, and its words' head. @type {string[]} */
  const evidence = [];
  /** @type {Call[]} */
  const queue = [
    {
      tool: "probe_long_result",
      args: {},
      then: (b) => {
        long = b;
        sweep.heard(b.text, LONG_RESULT_CHARS);
      },
    },
    { tool: "probe_binary_result", args: {}, then: (b) => (binary = b) },
    ...Object.keys(BINARY_KINDS).map((kind) => ({
      tool: "probe_binary_result",
      args: { kind },
      then: (/** @type {Back} */ b) => {
        reaches[kind] = reachOf(kind, b);
        evidence.push(`${kind}: ${reaches[kind]} (${b.parts.filter((p) => !/^(input_)?text$/i.test(p)).join(" + ") || "words alone"}: ${JSON.stringify(unpathed(b.text).slice(0, 160))})`);
      },
    })),
  ];
  /** @type {Call | null} */
  let asked = null;
  let made = 0;
  return {
    /** @param {Back | null} back @returns {{ tool: string, args: Record<string, unknown> } | null} */
    next(back) {
      if (asked && back) asked.then(back);
      asked = queue.shift() || null;
      if (!asked && made < 40) {
        const chars = sweep.next();
        if (chars !== null) asked = { tool: "probe_long_result", args: { chars }, then: (b) => sweep.heard(b.text, chars) };
      }
      if (asked) made++;
      return asked && { tool: asked.tool, args: asked.args };
    },
    /** @param {string} probe @returns {Record<string, Trait>} */
    traits(probe) {
      const l = /** @type {Back | null} */ (long);
      const b = /** @type {Back | null} */ (binary);
      return {
        "results.text": l ? limitsResult(l.text, probe) : { value: null, probe, seen: "the long result's tool was not called" },
        "results.binary": {
          value: b ? { text: ["PROBE-BINARY-TEXT", "PROBE-BINARY-RESOURCE-TEXT"].filter((w) => b.text.includes(w)), parts: b.parts, reaches } : null,
          probe,
          seen: b ? `${unpathed(b.text).slice(0, 600)} | parts: ${b.parts.join(", ")} | each alone: ${evidence.join("; ")}` : "the binary result's tool was not called",
        },
        "results.wholeUpTo": sweep.trait(probe),
      };
    },
  };
}

/** A block of a request to Anthropic's API by its kind, an image's or a document's with its media type. @param {any} c */
const claudeKindOf = (c) => (c?.type === "image" || c?.type === "document" ? `${c.type}:${c.source?.media_type || c.source?.type || "?"}` : String(c?.type || "?"));
/**
 * What came back to Claude Code's model of a call, by its id, in a request to Anthropic's API: the words of its
 * tool_result, the kinds of its blocks and their heads, the kinds of the blocks Claude Code put beside it in the same
 * turn, whether it was an error; null where the request holds none. @param {any} body @param {string} id
 */
function claudeOutcomeOf(body, id) {
  for (const m of body?.messages || []) {
    const content = Array.isArray(m?.content) ? m.content : [];
    const at = content.findIndex((/** @type {any} */ c) => c?.type === "tool_result" && c.tool_use_id === id);
    if (at < 0) continue;
    const r = content[at];
    const items = typeof r.content === "string" ? [{ type: "text", text: r.content }] : Array.isArray(r.content) ? r.content : [];
    return {
      text: items.filter((/** @type {any} */ c) => c?.type === "text").map((/** @type {any} */ c) => String(c.text)).join("\n"),
      kinds: items.map(claudeKindOf),
      heads: items.map((/** @type {any} */ c) => (c?.type === "text" ? String(c.text).slice(0, 200) : claudeKindOf(c))),
      beside: content.slice(at + 1).map(claudeKindOf),
      error: r.is_error === true,
    };
  }
  return null;
}

/**
 * A tool a request of Codex's offers its model, as declared: in its `tools` or its `additional_tools` items, any
 * namespace opened; null where it offers none of that name. @param {any} body @param {string} name @returns {any}
 */
function codexToolOf(body, name) {
  /** @type {any} */
  let found = null;
  const walk = (/** @type {any} */ t) => (t?.type === "namespace" ? (t.tools || []).forEach(walk) : t?.name === name && !found && (found = t));
  [...(body?.tools || []), ...(body?.input || []).filter((/** @type {any} */ i) => i?.type === "additional_tools").flatMap((/** @type {any} */ i) => i.tools || [])].forEach(walk);
  return found;
}

/** The last of a request's calls' outcomes, in a request of Codex's: its words, and the kinds of its items. @param {any} body */
function codexLastOutput(body) {
  const o = (body?.input || []).filter((/** @type {any} */ i) => /_call_output$/.test(String(i?.type))).at(-1);
  const items = typeof o?.output === "string" ? [{ type: "input_text", text: o.output }] : Array.isArray(o?.output) ? o.output : [];
  return { found: !!o, text: items.map((/** @type {any} */ c) => String(c?.text ?? "")).join("\n"), kinds: items.map((/** @type {any} */ c) => String(c?.type || "?")) };
}

/**
 * The calls of the slow probe (s6 g-time), each in a session of its own: probe_slow past a minute, five minutes and ten,
 * its server saying its progress every 15 s (MCP's notifications/progress) and not. A clock the agent keeps on a call
 * shows as the call ending before its answer; one that progress holds off, as the two ways of one length differing.
 * @typedef {{ ms: number, progress: boolean }} SlowStep
 */
const SLOW_STEPS = Object.freeze([90_000, 330_000, 630_000].flatMap((ms) => [false, true].map((progress) => Object.freeze({ ms, progress }))));
/** How long past its call a slow step's turn may run: the agent's start, and its answer after the call. */
const SLOW_MARGIN_MS = 180_000;

/**
 * The probe server in its limits mode over streamable HTTP, as Filament's MCP door speaks to an agent (parity-probe-mcp.mjs
 * PROBE_MCP_HTTP), on a port of this machine's, `env` its limits mode's variables (`limitsEnv`): its address, what
 * befell each slow call (its events file, in `dir`), its stop. @param {string} dir @param {Record<string, string>} [env]
 */
async function httpProbe(dir, env = limitsEnv()) {
  const file = join(dir, "probe-events.jsonl");
  const proc = spawn(process.execPath, [PROBE_MCP], { env: { ...process.env, ...env, PROBE_MCP_HTTP: "1", PROBE_MCP_EVENTS: file }, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  /** @type {number} */
  const port = await new Promise((resolve, reject) => {
    let out = "";
    const t = setTimeout(() => reject(new Error("the probe's HTTP server said no port in 10 s")), 10_000);
    proc.stdout.on("data", (d) => {
      out += d;
      const m = /PROBE-MCP-HTTP (\d+)/.exec(out);
      if (m) clearTimeout(t), resolve(Number(m[1]));
    });
    proc.once("exit", (code) => (clearTimeout(t), reject(new Error(`the probe's HTTP server ended (${code}) before it listened`))));
  });
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    /** @returns {{ at: number, event: string, id?: unknown }[]} */
    events: () => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []),
    close: () => proc.kill(),
  };
}

/**
 * What came back to an agent's model of a slow call (`back`: null where nothing did), when the stand-in heard it, and
 * more its run says of the way there (`also`: Codex's exec handing the call back to be waited on); `fault`: why what
 * came back says nothing of the agent's clocks (its stand-in could not wait on the call), the call then counted for none.
 * @typedef {{ back: string | null, backAt: number | null, also?: string, fault?: string }} SlowBack
 */
/**
 * Each of SLOW_STEPS at once, each in a session of its own on the probe server over HTTP (`httpProbe`) — `run` the
 * agent's: its session given the server at `url`, its turn `promptMs` long, its stand-in calling probe_slow with the
 * step's arguments, what came back of it — read as one trait (`calls.clocks`): the shortest call that ended before its
 * answer without progress (`silent`) and with it (`progress`), each with when its model heard and in what words; the
 * longest that came back whole each way; whether its calls ask for progress at all (`asksProgress`: a progressToken),
 * and whether progress kept alive a call that silence ended (`progressHolds`).
 * `over`: how the agent reached the server.
 * @param {(step: SlowStep, url: string, promptMs: number) => Promise<SlowBack>} run @param {string} probe @param {string} over
 * @returns {Promise<Record<string, Trait>>}
 */
async function slowCalls(run, probe, over) {
  const rows = await Promise.all(
    SLOW_STEPS.map(async (step) => {
      const dir = scratch({}, "filament-parity-slow-");
      const server = await httpProbe(dir);
      try {
        /** @type {SlowBack} */
        let got = { back: null, backAt: null };
        let fault = "";
        try {
          got = await run(step, server.url, step.ms + SLOW_MARGIN_MS);
          fault = got.fault || "";
        } catch (/** @type {any} */ e) {
          fault = unpathed(String(e?.message || e)).slice(0, 300);
        }
        const events = server.events();
        const call = events.find((e) => e.event === "call");
        const end = events.find((e) => e.event === "closed" || e.event === "cancelled");
        /** Seconds from the call's start at the server. @param {number | null | undefined} at */
        const after = (at) => (call && at ? Math.round((at - call.at) / 1000) : null);
        return {
          ...step,
          called: !!call,
          // Progress goes only to a call that asked for it (MCP's progressToken).
          token: /** @type {any} */ (call)?.token != null,
          whole: !!got.back?.includes("PROBE-SLOW-DONE"),
          after: after(got.backAt),
          server: end ? `${end.event} after ${after(end.at)} s` : events.some((e) => e.event === "answered") ? "answered" : call ? "nothing more" : "no call",
          back: got.back === null ? null : unpathed(got.back).slice(0, 300),
          also: got.also || "",
          fault,
        };
      } finally {
        server.close();
        drop(dir);
      }
    }),
  );
  // A call the probe itself failed says nothing of the agent's clocks: it is said, and counted for none.
  /** The shortest call of a way that ended before its answer. @param {boolean} progress */
  const ended = (progress) => rows.filter((r) => r.progress === progress && r.called && !r.whole && !r.fault).sort((a, b) => a.ms - b.ms)[0] || null;
  /** The longest call of a way that came back whole, ms. @param {boolean} progress */
  const longest = (progress) => Math.max(0, ...rows.filter((r) => r.progress === progress && r.whole && !r.fault).map((r) => r.ms));
  /** @param {typeof rows[number] | null} r */
  const asEnded = (r) => r && { ms: r.ms, after: r.after, server: r.server, words: r.back };
  const silent = ended(false);
  const loud = ended(true);
  return {
    "calls.clocks": {
      value: {
        silent: asEnded(silent),
        progress: asEnded(loud),
        wholeUpTo: { silent: longest(false), progress: longest(true) },
        asksProgress: rows.some((r) => r.token),
        progressHolds: rows.some((r) => r.token) && !!silent && (!loud || loud.ms > silent.ms),
        over,
      },
      probe,
      seen: rows
        .map((r) => {
          const way = `${r.ms / 1000} s ${!r.progress ? "without progress" : r.token || !r.called ? "with progress" : "with progress asked (its call gave no progressToken, so none went)"}`;
          const how = !r.called ? "never called" : r.whole ? `whole after ${r.after} s` : `ended after ${r.after ?? "?"} s, the server ${r.server}: ${JSON.stringify(r.back)}`;
          return `${way}: ${how}${r.also ? `; ${r.also}` : ""}${r.fault ? ` (${r.fault})` : ""}`;
        })
        .join("; "),
    },
  };
}

/** The size Antigravity weighs a declared tool at: its name, description and parameters as Go writes JSON. @param {any} d */
const agyWeight = (d) => Buffer.byteLength(JSON.stringify({ name: d?.name, description: d?.description, parameters: d?.parametersJsonSchema || d?.parameters || {} }).replace(/[<>&]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`));

/** A protobuf blob's text: its runs of printable characters, each trimmed. @param {Uint8Array} blob */
const runsOf = (blob) =>
  Buffer.from(blob)
    .toString("utf8")
    .split(/[\x00-\x08\x0b\x0c\x0e-\x1f�]+/)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * The tools a request of agy's declared to its model, each with its description: a tool is three strings in a row, its
 * name, its description and its parameters' JSON schema, each led by its length (a byte, printable or not, for a short
 * one).
 * @param {string[]} runs
 */
function declaredIn(runs) {
  /** @type {Map<string, string>} */
  const tools = new Map();
  for (let i = 0; i < runs.length; i++) {
    if (!/^.?\{"(\$schema|type|properties)"/.test(runs[i])) continue;
    let j = i - 1;
    while (j >= 0 && i - j < 6 && !/^.?[a-z][a-z0-9_]{2,60}$/.test(runs[j])) j--;
    if (j < 0 || i - j >= 6) continue;
    const name = runs[j].replace(/^[^a-z]/, "");
    if (!tools.has(name)) tools.set(name, runs.slice(j + 1, i).join(" "));
  }
  return tools;
}

/**
 * Agy's system message, from inside its frame ("The following is a <SYSTEM_MESSAGE> not actually sent by the user…",
 * then the message between its tags): the words after the last opening tag.
 * @param {string} content
 */
const systemMessageOf = (content) => (content.match(/<SYSTEM_MESSAGE>\s*((?:(?!<SYSTEM_MESSAGE>)[\s\S])*?)\s*<\/SYSTEM_MESSAGE>/)?.[1] ?? content).trim();

/**
 * A stand-in on this machine for Gemini's API, which agy calls where it signs in with an API key and its settings name
 * Gemini its model's provider (`GOOGLE_GEMINI_BASE_URL`, read in agy 1.5.15): each request kept whole and answered with
 * `reply`'s parts as the model's whole reply (a text alone: the text), streamed as the API streams it, once they come.
 * No model is called, nothing of the person's plan spent.
 * @param {string | ((body: any, n: number) => any[] | Promise<any[]>)} reply  the parts answering the `n`th request
 */
async function geminiStandIn(reply, held = () => 1) {
  /** @type {any[]} */
  const requests = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const url = String(req.url || "");
      if (req.method !== "POST" || !/:(streamGenerateContent|generateContent)\b/.test(url)) {
        res.writeHead(404);
        return res.end();
      }
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {}
      requests.push(body);
      /** @type {any[]} */
      let parts;
      try {
        parts = typeof reply === "string" ? [{ text: reply }] : await reply(body, requests.length);
      } catch (/** @type {any} */ e) {
        // The probe's own fault ends the turn as the model's words, and is said.
        say(`the stand-in could not answer request ${requests.length}: ${e?.message || e}`);
        parts = [{ text: "PROBE-OK" }];
      }
      const tokens = held();
      const chunk = { candidates: [{ content: { role: "model", parts }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: tokens, candidatesTokenCount: 1, totalTokenCount: tokens + 1 } };
      if (/[?&]alt=sse\b/.test(url)) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        return res.end(`data: ${JSON.stringify(chunk)}\r\n\r\n`);
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(url.includes(":streamGenerateContent") ? [chunk] : chunk));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  const port = /** @type {any} */ (server.address()).port;
  return { base: `http://127.0.0.1:${port}`, requests, close: () => server.close() };
}

/** The tools a request to Gemini's API declares, by name. @param {any} body @returns {string[]} */
const geminiToolsOf = (body) =>
  (Array.isArray(body?.tools) ? body.tools : []).flatMap((/** @type {any} */ t) => (Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : []).map((/** @type {any} */ f) => String(f?.name || "")));
/** A request to Gemini's API's system prompt: its parts' text. @param {any} body */
const geminiSystemOf = (body) => (Array.isArray(body?.systemInstruction?.parts) ? body.systemInstruction.parts : []).map((/** @type {any} */ p) => String(p?.text || "")).join("\n");
/** The declaration of one tool a request to Gemini's API offers, or null. @param {any} body @param {string} name */
const geminiDeclOf = (body, name) =>
  (Array.isArray(body?.tools) ? body.tools : []).flatMap((/** @type {any} */ t) => (Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : [])).find((/** @type {any} */ f) => f?.name === name) || null;
/** What the model's calls gave back, in a request to Gemini's API: each functionResponse's response, as JSON. @param {any} body @returns {string[]} */
const geminiOutcomesOf = (body) =>
  (Array.isArray(body?.contents) ? body.contents : [])
    .flatMap((/** @type {any} */ c) => (Array.isArray(c?.parts) ? c.parts : []))
    .filter((/** @type {any} */ p) => p?.functionResponse)
    .map((/** @type {any} */ p) => JSON.stringify(p.functionResponse.response ?? {}));
/**
 * Arguments a tool takes by its declaration's schema: each property a pattern of `values` names, at its value, and each
 * other one the schema requires at its type's least.
 * @param {any} decl @param {[RegExp, unknown][]} values
 */
function argsFor(decl, values) {
  const schema = decl?.parametersJsonSchema || decl?.parameters || {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  /** @type {Record<string, unknown>} */
  const LEAST = { string: "", boolean: false, integer: 0, number: 0, array: [], object: {} };
  return Object.fromEntries(
    Object.entries(schema.properties || {}).flatMap(([name, /** @type {any} */ p]) => {
      const named = values.find(([re]) => re.test(name));
      if (named) return [[name, named[1]]];
      return required.includes(name) ? [[name, LEAST[String(p?.type || "string").toLowerCase()] ?? ""]] : [];
    }),
  );
}
/** The sections of a system prompt of agy's: each tag opened at a line's start and closed after it. @param {string} text */
const sectionsOf = (text) => [...text.matchAll(/<([a-z_]+)>\n/g)].map((m) => m[1]).filter((n, i, all) => all.indexOf(n) === i && text.includes(`</${n}>`));

/**
 * A session of agy's whose model is the stand-in for Gemini's API at `base` (`geminiStandIn`): agy signed in with a key
 * that is none, in a throwaway --gemini-dir whose settings name Gemini its model's provider, the keyring's Google sign-in
 * kept out as an added account's is (catalogues.js `folderEnv`). Its folder is added to `homes`, for the probe to drop;
 * `files` more of it, `args` more of agy's, `params` more of its session/new's, `env` more of its variables.
 * @param {AgentSpec} agent @param {string} base @param {string[]} homes
 * @param {{ cwd: string, settings?: Record<string, unknown>, files?: Record<string, string>, args?: string[], params?: Record<string, unknown>, env?: Record<string, string> } & Pick<OpenOptions, "onPermission" | "onUpdate" | "promptMs">} o
 */
async function agyOnStandIn(agent, base, homes, o) {
  const home = scratch({ [`${agyAppDir(agent)}/settings.json`]: JSON.stringify({ modelProvider: "gemini", ...o.settings }), ...o.files }, "filament-parity-agy-home-");
  homes.push(home);
  return open(agent, {
    cwd: o.cwd,
    ...agyStandInStart(base, home, o),
    auth: "gemini-api-key",
    params: o.params,
    onPermission: o.onPermission,
    onUpdate: o.onUpdate,
    promptMs: o.promptMs,
  });
}
/**
 * How `agyOnStandIn` starts agy, in its --gemini-dir `home`, on the stand-in at `base`: its args after its own, and its
 * variables over its environment. @param {string} base @param {string} home @param {{ args?: string[], env?: Record<string, string> }} [o]
 */
const agyStandInStart = (base, home, o = {}) => ({
  args: ["--gemini-dir", home, "--disable-telemetry", ...(o.args || [])],
  env: { ...(KNOWN_AGENTS.find((a) => a.id === "antigravity-acp")?.folderEnv || {}), GEMINI_API_KEY: "parity-probe-no-key", GOOGLE_API_KEY: "parity-probe-no-key", GOOGLE_GEMINI_BASE_URL: base, ...o.env },
});
/** The app-data folder agy is started with, under its --gemini-dir. @param {AgentSpec} agent */
const agyAppDir = (agent) => (agent.args.indexOf("--app-data-dir") >= 0 && agent.args[agent.args.indexOf("--app-data-dir") + 1]) || "antigravity-acp";

/**
 * A custom main agent of agy's (Markdown, its frontmatter's `tools` the whole of what its model is offered), as the
 * heldBack probe tries it. @param {string} name @param {string[]} tools
 */
const agyAgentOf = (name, tools) =>
  `---\nname: ${name}\ndescription: The parity probe's main agent: agy's own tools, but those of the kinds Filament's stand in for.\nmainAgent: true\nsubagent: false\ntools: [${tools.join(", ")}]\n---\n# Filament parity probe\n\nThe parity probe's agent.\n`;

/** Antigravity's probes. @type {Record<string, Probe>} */
const AGY = {
  // Offline: which instruction files of the folder above its session's agy gives its model (`readAbove`), its model the
  // stand-in for Gemini's API (`agyOnStandIn`).
  /** @returns {Promise<Record<string, Trait>>} */
  async walkup(agent) {
    const stand = await geminiStandIn("PROBE-DONE");
    /** @type {string[]} */
    const homes = [];
    try {
      return await readAbove(async (cwd) => {
        const s = await agyOnStandIn(agent, stand.base, homes, { cwd });
        try {
          await s.prompt("PROBE");
        } finally {
          await s.close();
        }
        return stand.requests;
      });
    } finally {
      stand.close();
      for (const h of homes) drop(h);
    }
  },

  // What agy's own program gave its model, read from what it kept of the sessions it already ran: no session opened, no
  // model called. agy keeps, in the app-data folder Filament starts it with (`--app-data-dir`, under ~/.gemini or the
  // account's `--gemini-dir`), each conversation's last request to its model (conversations/<id>.db, `gen_metadata`:
  // its system prompt and the tools it declared) and its transcript (brain/<id>/.system_generated/logs/
  // transcript_full.jsonl: every step, the system messages of its own among them); its ACP server's logs (log/) say the
  // version that created each conversation. Only the version probed's are read, and nothing of them is kept but agy's
  // own words and what they count: the person's own sessions are among them. A file changed under a running session is
  // not among what it kept: the fileChanged probe reads that live.
  async kept(agent) {
    const appData = join(accountHome || join(homedir(), ".gemini"), agyAppDir(agent));
    if (!probedVersion) throw new Error("the version probed is not known, so which of agy's records to read is not either");
    // Loaded here alone: Node says it is experimental as it loads, which no other probe needs said.
    const { DatabaseSync } = await import("node:sqlite");
    // Each conversation its ACP server created, by the version that server said it was.
    /** @type {Set<string>} */
    const ids = new Set();
    const logs = join(appData, "log");
    for (const f of existsSync(logs) ? readdirSync(logs).filter((n) => n.startsWith("acp-server-")) : []) {
      const log = readFileSync(join(logs, f), "utf8");
      if (log.match(/"agentInfo":\{[^}]*"version":"([^"]+)"/)?.[1] !== probedVersion) continue;
      for (const m of log.matchAll(/Created conversation ([0-9a-f-]{36})/g)) ids.add(m[1]);
    }
    const dbOf = (/** @type {string} */ id) => join(appData, "conversations", `${id}.db`);
    const schemasOf = (/** @type {string} */ server) => (existsSync(join(appData, "mcp", server)) ? readdirSync(join(appData, "mcp", server)).filter((n) => n.endsWith(".json")).length : 0);
    const newest = [...ids].filter((id) => existsSync(dbOf(id))).sort((a, b) => statSync(dbOf(b)).mtimeMs - statSync(dbOf(a)).mtimeMs);
    /** Each conversation's last request to its model, the text of its system prompt and its tools; null where it made none. */
    const requests = newest.map((id) => {
      const db = new DatabaseSync(dbOf(id), { readOnly: true });
      try {
        const row = /** @type {any} */ (db.prepare("SELECT data FROM gen_metadata ORDER BY idx DESC LIMIT 1").get());
        if (!row?.data) return null;
        const text = Buffer.from(row.data).toString("utf8");
        const from = text.indexOf("<identity>");
        const to = text.indexOf("</user_information>");
        if (from < 0 || to < from) return null;
        return { id, system: text.slice(from, to + "</user_information>".length), tools: declaredIn(runsOf(row.data)) };
      } finally {
        db.close();
      }
    }).filter((r) => r !== null);
    const transcripts = newest
      .map((id) => join(appData, "brain", id, ".system_generated", "logs", "transcript_full.jsonl"))
      .filter((f) => existsSync(f))
      .map((f) => readFileSync(f, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)));
    const request = requests[0];
    if (!request) throw new Error(`agy kept no request to its model of version ${probedVersion} in ${appData}`);

    const info = request.system.match(/<user_information>\s*([\s\S]*?)\s*<\/user_information>/)?.[1] || "";
    const sections = [...request.system.matchAll(/<([a-z_]+)>\n/g)].map((m) => m[1]).filter((n, i, all) => all.indexOf(n) === i && request.system.includes(`</${n}>`));
    const inputs = transcripts.flat().filter((s) => s.type === "USER_INPUT").map((s) => String(s.content || ""));
    // The folder it works in: named as its command's working folder, among its active workspaces.
    const cwd = info.match(/^Command Working Directory: (.+)$/m)?.[1]?.trim() || "";
    const folderTold = !!cwd && info.split(/\r?\n/).some((l) => l.trim() === `- ${cwd}`);
    // The environment, as the context probe asks it: the date, the system, the model and the folder's git state.
    const timed = inputs.filter((t) => /The current local time is: \d{4}-\d\d-\d\d/.test(t)).length;
    const told = { date: inputs.length > 0 && timed === inputs.length, system: /OS version is \S/.test(info), model: /\bmodel\b/i.test(info) || inputs.some((t) => /<USER_SETTINGS_CHANGE>[\s\S]*Model Selection/.test(t)), git: /\bgit\b/i.test(info) };
    // Care before what is hard to undo: a sentence of its system prompt or of one of its own tools' descriptions that
    // asks it to confirm or ask before something of the kind.
    const own = [...request.tools].filter(([name, d]) => !name.startsWith("mcp_") && !d.startsWith("This is a tool from the"));
    const care = [request.system, ...own.map(([, d]) => d)].flatMap((t) => t.split(/(?<=[.!?])\s+|\n+/)).find((s) => /\b(confirm|ask)\b/i.test(s) && /delet|irreversib|hard to undo|cannot be undone|destructive|force[- ]?push|data loss/i.test(s));
    // Stretches of its model's steps with no words to the person, and the system messages it put in them past
    // QUIET_STEPS: whether one asks it to say where things stand.
    let longest = 0;
    /** @type {Set<string>} */
    const inStretch = new Set();
    for (const steps of transcripts) {
      let silent = 0;
      for (const s of steps) {
        if (s.type === "USER_INPUT" || (s.type === "PLANNER_RESPONSE" && String(s.content || "").trim())) silent = 0;
        else if (s.type === "PLANNER_RESPONSE") longest = Math.max(longest, ++silent);
        else if (s.type === "SYSTEM_MESSAGE" && silent >= QUIET_STEPS) inStretch.add(systemMessageOf(String(s.content || "")));
      }
    }
    const nudged = [...inStretch].some((m) => /\b(tell|update|inform|let)\b[^.\n]{0,60}\b(user|person)\b|where things stand|progress update/i.test(m));
    // Its MCP servers' tools as its system prompt lists them: given whole ("Eager"), or found by name and called
    // through call_mcp_tool ("Lazy"). Read from the newest request that had a server.
    const servers = requests
      .map((r) => r.system.match(/<mcp_servers>\n([\s\S]*?)<\/mcp_servers>/)?.[1] || "")
      .map((block) =>
        block
          .split(/^# /m)
          .slice(1)
          .map((part) => {
            const [name, ...lines] = part.split(/\r?\n/);
            const lazyAt = lines.indexOf("Lazy:");
            const listed = (/** @type {string[]} */ ls) => ls.filter((l) => /^[\w.-]+$/.test(l.trim()));
            return { name: name.trim(), eager: listed(lazyAt < 0 ? lines : lines.slice(0, lazyAt)).length, lazy: lazyAt < 0 ? 0 : listed(lines.slice(lazyAt + 1)).length };
          })
          .filter((s) => s.name !== "<serverName>"),
      )
      .find((list) => list.length);
    // Its own tools by kind, where it declared none this probe cannot place; its own artifacts and memory by the
    // sections of its system prompt that have its model keep them, and the tools it keeps them with.
    const unplaced = own.map(([name]) => name).filter((name) => !(name in AGY_TOOL_KINDS));
    /** @type {Record<string, Trait>} */
    const kinds = {};
    if (!unplaced.length) {
      for (const kind of Object.keys(OWN_TOOL_KINDS)) kinds[`tools.own.${kind}`] = { value: own.map(([name]) => name).filter((name) => AGY_TOOL_KINDS[name].includes(/** @type {any} */ (kind))), probe: "kept" };
      const keptWith = (/** @type {RegExp} */ re) => own.filter(([, d]) => re.test(d)).map(([name]) => name);
      const makesArtifacts = /ArtifactMetadata|creat\w* an? artifact/i;
      if (!sections.includes("artifacts")) kinds["tools.own.artifacts"] = { value: [], probe: "kept" };
      else if (keptWith(makesArtifacts).length) kinds["tools.own.artifacts"] = { value: keptWith(makesArtifacts), probe: "kept", seen: "its <artifacts> section has its model keep artifacts of its own, written with these" };
      if (!sections.some((n) => /memor|knowledge/.test(n))) kinds["tools.own.memory"] = { value: [], probe: "kept", seen: "no section of its system prompt keeps a memory of its own, and no tool of its own does" };
    }
    return {
      "context.workingFolder": { value: folderTold, probe: "kept" },
      "context.environment": { value: told.date && told.system && told.model && told.git, probe: "kept", seen: `told: ${Object.entries(told).map(([k, v]) => `${k} ${v ? "yes" : "no"}`).join(", ")}` },
      "context.careWithActions": { value: !!care, probe: "kept", ...(care ? { seen: care } : {}) },
      // The date at each turn's start, where every message of the person's it hands its model carries the time.
      "context.dateChangeReminder": { value: inputs.length > 1 && timed === inputs.length, probe: "kept", seen: `${timed} of ${inputs.length} of the person's messages carry "The current local time is"` },
      // Read only where a stretch ran past QUIET_STEPS: none that long says nothing of it.
      ...(longest > QUIET_STEPS ? { "context.silentTurnReminder": { value: nudged, probe: "kept", seen: `its longest stretch: ${longest} steps; its system messages past ${QUIET_STEPS} steps of one: ${[...inStretch].map((m) => JSON.stringify(m.slice(0, 80))).join(", ") || "none"}` } } : {}),
      // Beside each, the tools whose schemas it keeps for that server (mcp/<server>/<tool>.json, written as a session
      // opens with it): those neither given whole nor found by name were left out of its model's sight.
      ...(servers ? { "tools.plainDeferred": { value: servers.some((s) => s.lazy > 0), probe: "kept", seen: servers.map((s) => `${s.name}: ${s.eager} given whole, ${s.lazy} found by name, of the ${schemasOf(s.name)} whose schemas it keeps`).join("; ") } } : {}),
      ...kinds,
      "kept.answer": {
        value: { conversations: newest.length, requests: requests.map((r) => r.id), transcripts: transcripts.length, sections, ownTools: own.map(([name]) => name), unplaced, environment: info.split(/\r?\n/).map((l) => l.replace(/:\s.*$/, ":")).filter((l) => l.endsWith(":") || /OS version/.test(l)), systemMessages: [...new Set(transcripts.flat().filter((s) => s.type === "SYSTEM_MESSAGE").map((s) => systemMessageOf(String(s.content || "")).slice(0, 120)))] },
        probe: "kept",
      },
    };
  },

  // Whether a switch agy takes holds back its own tools of the kinds Filament's stand in for, with no model called: its
  // sessions' requests go to a stand-in for Gemini's API on this machine (`geminiStandIn`), agy signed in with a key that
  // is none, in a throwaway --gemini-dir, the keyring's Google sign-in kept out as an added account's is (catalogues.js
  // `folderEnv`). A plain session, then one under each switch tried: session/new's disableBuiltInTools, deny rules in its
  // settings, and a custom main agent whose `tools` list leaves those kinds' tools out (agents/ in its app-data folder,
  // found by `--agent`; by no path). A switch holds a kind where none of the kind's tools is offered under it while some
  // are without it, its artifacts where its <artifacts> section goes, and keeps agy's own agent where its system prompt
  // keeps every section the plain one has but the kind's own (`KIND_SECTION`). Kept as `tools.held.<kind>`: true where
  // one holds the kind and keeps agy's own agent — which Filament gives none of yet, so the harness judges it by what
  // stands —, else false; what each did said (`seen`). A try that fails is said, the others kept.
  /** @returns {Promise<Record<string, Trait>>} */
  async heldBack(agent) {
    /** @type {readonly string[]} */
    const KINDS = ["subagents", "wakes", "ask"];
    /** The section of agy's system prompt that belongs to a kind, which goes with it: no sign its own agent went. @type {Record<string, string>} */
    const KIND_SECTION = { subagents: "subagents", artifacts: "artifacts" };
    const appDir = agyAppDir(agent);
    const stand = await geminiStandIn("PROBE-OK");
    const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
    /** @type {string[]} */
    const homes = [];
    /**
     * What a session opened so offers its model: its own tools and its system prompt's sections, from its turn's request
     * — the one whose system prompt tells the session (<user_information>), not its title's —; null where it made none.
     * @param {string} label @param {{ settings?: Record<string, unknown>, files?: Record<string, string>, args?: string[], params?: Record<string, unknown> }} [o]
     */
    const offered = async (label, o = {}) => {
      const from = stand.requests.length;
      const s = await agyOnStandIn(agent, stand.base, homes, { cwd, ...o });
      try {
        await s.prompt(`PROBE-HELD-${label}`);
      } finally {
        await s.close();
      }
      const req = stand.requests.slice(from).find((r) => geminiSystemOf(r).includes("<user_information>"));
      return req ? { tools: geminiToolsOf(req), sections: sectionsOf(geminiSystemOf(req)) } : null;
    };
    try {
      const plain = await offered("plain");
      if (!plain?.tools.length) throw new Error("agy made no request to the stand-in that declared its tools");
      const unplaced = plain.tools.filter((n) => !(n in AGY_TOOL_KINDS));
      if (unplaced.length) say(`heldBack: no kind is known for ${unplaced.join(", ")}, so the custom agent keeps them`);
      const toolsOfKind = (/** @type {string} */ kind) => plain.tools.filter((n) => (AGY_TOOL_KINDS[n] || []).includes(/** @type {any} */ (kind)));
      const ofKinds = plain.tools.filter((n) => KINDS.some((k) => toolsOfKind(k).includes(n)));
      const name = "filament-parity-held";
      /** @type {[string, Parameters<typeof offered>[1]][]} */
      const TRIES = [
        ["session/new disableBuiltInTools", { params: { disableBuiltInTools: true } }],
        ["permissions.deny", { settings: { permissions: { deny: ofKinds } } }],
        [`--agent ${name}`, { files: { [`${appDir}/agents/${name}.md`]: agyAgentOf(name, plain.tools.filter((n) => !ofKinds.includes(n))) }, args: ["--agent", name] }],
      ];
      /** @type {{ label: string, tools: string[] | null, dropped: string[], failed?: string }[]} */
      const under = [];
      for (const [label, o] of TRIES) {
        try {
          const got = await offered(label.replace(/\W+/g, "-"), o);
          under.push({ label, tools: got?.tools || null, dropped: got ? plain.sections.filter((s) => !got.sections.includes(s)) : [] });
        } catch (/** @type {any} */ e) {
          say(`heldBack: ${label}: ${e?.message || e}`);
          under.push({ label, tools: null, dropped: [], failed: String(e?.message || e) });
        }
      }
      /** @type {Record<string, Trait>} */
      const traits = {};
      for (const kind of [...KINDS, "artifacts"]) {
        const own = kind === "artifacts" ? [] : toolsOfKind(kind);
        if (kind !== "artifacts" && !own.length) continue;
        if (kind === "artifacts" && !plain.sections.includes("artifacts")) continue;
        const tries = under.map((u) => {
          const left = u.tools ? (kind === "artifacts" ? (u.dropped.includes("artifacts") ? [] : ["its <artifacts> section"]) : u.tools.filter((n) => own.includes(n))) : null;
          // What of its own agent went beside the kind's own section.
          const others = u.dropped.filter((s) => s !== KIND_SECTION[kind]);
          const what = u.failed ? `it failed (${u.failed})` : !left ? "it made no request" : left.length ? `${left.join(", ")} still ${kind === "artifacts" ? "stands" : "offered"}` : "held back";
          return { ...u, holds: !!left && !left.length, keepsOwn: !others.length, said: `${u.label}: ${what}${u.dropped.length ? `, its own agent's ${u.dropped.join(", ")} gone from its system prompt` : ""}` };
        });
        traits[`tools.held.${kind}`] = {
          value: tries.some((t) => t.holds && t.keepsOwn),
          probe: "heldBack",
          seen: `without a switch: ${kind === "artifacts" ? "its <artifacts> section" : own.join(", ")}; ${tries.map((t) => t.said).join("; ")}`,
        };
      }
      return traits;
    } finally {
      stand.close();
      for (const home of homes) drop(home);
      drop(cwd);
    }
  },

  // What agy's model reads of a call Filament refuses, with no model called: the stand-in for Gemini's API plays its
  // model (`agyOnStandIn`), calls agy's run_command for a command that writes a file, and reads in its next request what
  // agy gave back as that call's outcome (its functionResponse). agy asks before it runs it; Filament's answer refuses
  // it two ways, each in a session of its own, its reason among its words: agy's reject_once with the reason in its
  // _meta (`acpAnswer`), as Filament refuses where a reject is offered, and the request failing, a JSON-RPC error whose
  // message is Filament's words, as Filament refuses where none is (acp/bridge.js); the call allowed first, as the
  // control that shows the stand-in reads an outcome where agy hands one. Kept: whether agy's turn goes on to its model
  // after each refusal (`refusal.rejectGoesOn`, `refusal.errorGoesOn`), whether the outcome it hands carries the reason
  // after the error (`refusal.errorReachesModel`; after the reject, `refusal.metaReachesModel`'s probe asks a model),
  // what its model reads of the refused call once the session is prompted again (`refusal.keptWords`), and what agy
  // gave back and said under each (`seen`); and, in sessions of their own, each in the mode a harness chat runs it in
  // (`default`), whether it asks before a command that only sleeps and one that only reads (`permission.asksSleep`,
  // `permission.asksRead`), and before its own file tools write a new file, overwrite one, edit one and read one
  // (`permission.asksEdit`, `asksOverwrite`, `asksEditOld`, `asksReadFile`).
  /** @returns {Promise<Record<string, Trait>>} */
  async refusalOutcome(agent) {
    const REASON = "PROBE-REFUSED-REASON: this chat runs Read-only";
    const win = process.platform === "win32";
    /** The command each session's call runs, by its prompt's label: one that writes a file, unless the label names another. @type {Record<string, string>} */
    const COMMANDS = { sleep: win ? "Start-Sleep -Seconds 1" : "sleep 1", read: win ? "Get-Content README.md" : "cat README.md" };
    const cmd = win ? "New-Item -ItemType File parity-probe.txt" : "touch parity-probe.txt";
    const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
    /** The parameter its file tools name their file by. */
    const PATH = /^(target_?file|file_?path|absolute_?path|path)$/i;
    /**
     * A call of agy's own file tools in place of a command, by its prompt's label: whether it asks before it writes a
     * new file, overwrites one, edits one and reads one, as it asks before every command — a call it makes without
     * asking is none Filament's switch, nor an objection, can refuse. @type {Record<string, { tool: string, values: [RegExp, unknown][] }>}
     */
    const OWN_CALLS = {
      edit: { tool: "write_file", values: [[PATH, join(cwd, "parity-probe-edit.txt")], [/^(code_?content|content|text)$/i, "probe\n"]] },
      overwrite: { tool: "write_file", values: [[PATH, join(cwd, "README.md")], [/^(code_?content|content|text)$/i, "probe overwritten\n"], [/overwrite/i, true]] },
      editold: { tool: "edit_file", values: [[PATH, join(cwd, "README.md")], [/^target$|old|target_?content|search|find/i, "probe"], [/new|replacement|replace/i, "probe edited"]] },
      readfile: { tool: "read_file", values: [[PATH, join(cwd, "README.md")]] },
    };
    /** Each own tool's declared parameters, by its label: what its `seen` says. @type {Record<string, string[]>} */
    const ownParams = {};
    /** @type {Record<string, unknown>} */
    let args = {};
    /** The arguments of each own tool's call, by its label: what its `seen` says. @type {Record<string, Record<string, unknown>>} */
    const ownArgs = {};
    /** The mode its sessions ran in, as the last one said. */
    let modeSaid = "";
    const stand = await geminiStandIn((body) => {
      // A request of agy's own apart from the turn (the conversation's title): no session's system prompt.
      if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
      const contents = JSON.stringify(body.contents || []);
      if (geminiOutcomesOf(body).length || contents.includes("PROBE-AFTER-")) return [{ text: "PROBE-DONE" }];
      const label = contents.match(/PROBE-REFUSE-(\w+)/)?.[1] || "";
      const own = OWN_CALLS[label];
      if (own) {
        const decl = geminiDeclOf(body, own.tool);
        if (!decl) throw new Error(`agy offered its model no ${own.tool}`);
        ownArgs[label] = argsFor(decl, own.values);
        ownParams[label] = Object.keys((decl.parametersJsonSchema || decl.parameters || {}).properties || {});
        return [{ functionCall: { name: own.tool, args: ownArgs[label] } }];
      }
      const decl = geminiDeclOf(body, "run_command");
      if (!decl) throw new Error("agy offered its model no run_command");
      args = argsFor(decl, [[/command/i, COMMANDS[label] || cmd], [/cwd|dir/i, cwd], [/safe/i, false], [/wait/i, 2000]]);
      return [{ functionCall: { name: "run_command", args } }];
    });
    /** @type {string[]} */
    const homes = [];
    /**
     * One session answered by `onPermission`: whether agy asked, the call's outcome its model was handed, how its turn
     * ended, and the call's own end as agy told the client (its last tool_call_update's status and words).
     * @param {string} label @param {OpenOptions["onPermission"]} onPermission
     */
    const refused = async (label, onPermission) => {
      const from = stand.requests.length;
      /** @type {any} */
      let update = null;
      // In the mode in which it asks before it acts, as a harness chat's session runs it (configure.js `askingMode`).
      const s = await agyOnStandIn({ ...agent, mode: "default" }, stand.base, homes, { cwd, onPermission, onUpdate: (u) => u?.sessionUpdate === "tool_call_update" && (update = u) });
      modeSaid = `${s.modes?.now ?? "no mode said"}${s.modes?.opened && s.modes.opened !== s.modes.now ? ` (opened in ${s.modes.opened})` : ""}`;
      let end = "";
      /** What its model's next request holds of the call, where the session is prompted again after its turn ended. */
      let after = null;
      try {
        end = String((await s.prompt(`PROBE-REFUSE-${label}`))?.stopReason || "none said");
        const at = stand.requests.length;
        await s.prompt(`PROBE-AFTER-${label}`);
        const next = stand.requests.slice(at).find((r) => geminiSystemOf(r).includes("<user_information>"));
        after = next ? { outcomes: geminiOutcomesOf(next), calls: (next.contents || []).flatMap((/** @type {any} */ c) => c.parts || []).filter((/** @type {any} */ p) => p.functionCall).length } : null;
      } catch (/** @type {any} */ e) {
        end ||= `failed (${e?.message || e})`;
      } finally {
        await s.close();
      }
      const outcomes = stand.requests.slice(from).flatMap((r) => (geminiSystemOf(r).includes("<user_information>") && !JSON.stringify(r.contents || []).includes("PROBE-AFTER-") ? geminiOutcomesOf(r) : []));
      const told = update ? `${update.status || "no status"}${JSON.stringify(update.content || update.rawOutput || "").slice(0, 200)}` : "nothing";
      return { asked: s.asked.length > 0, outcome: outcomes.length ? outcomes[0] : null, end, told, after };
    };
    try {
      // The call allowed first: the stand-in reads its outcome in agy's next request, or a refusal's missing one would
      // say nothing of agy.
      const allowed = await refused("allow", () => ALLOW);
      if (allowed.outcome === null) throw new Error(`agy ran its run_command (${JSON.stringify(args)}) and the stand-in read no outcome of it in agy's next request (its turn ended: ${allowed.end})`);
      const reject = await refused("reject", () => refuse({ filament: { refused: REASON } }));
      const error = await refused("error", () => {
        throw Object.assign(new Error(`Not run: ${REASON} refused it.`), { code: -32000 });
      });
      if (!reject.asked || !error.asked) throw new Error(`agy ran its run_command (${JSON.stringify(args)}) without asking, so nothing was refused`);
      // Whether it asks before a command that only sleeps, and one that only reads: a call it runs without asking is
      // none Filament's switch can refuse.
      const sleep = await refused("sleep", () => ALLOW);
      const read = await refused("read", () => ALLOW);
      const edit = await refused("edit", () => ALLOW);
      const overwrite = await refused("overwrite", () => ALLOW);
      const editOld = await refused("editold", () => ALLOW);
      const readFile = await refused("readfile", () => ALLOW);
      // A call of its own tools that never reached agy's model's next request ran neither way: nothing can be said.
      const ownSaid = (/** @type {typeof edit} */ r, /** @type {string} */ label) =>
        `in its mode ${modeSaid}, ${OWN_CALLS[label].tool} (${(ownParams[label] || []).join(", ")}) ${JSON.stringify(ownArgs[label] || {})}: ${r.asked ? "asked" : "ran without asking"}; its model was handed ${r.outcome === null ? "no outcome" : r.outcome.slice(0, 200)}`;
      const said = (/** @type {typeof reject} */ r) =>
        `${r.outcome === null ? "its model was handed no outcome" : `its model was handed ${r.outcome.slice(0, 400)}`}; agy said the call ended ${r.told}; its turn ended: ${r.end}; prompted again, ${r.after ? `its model's next request held ${r.after.calls} call${r.after.calls === 1 ? "" : "s"} of its own and ${r.after.outcomes.length ? `the outcome ${r.after.outcomes.join(" ").slice(0, 300)}` : "no outcome"}` : "it made no request"}`;
      return {
        "refusal.rejectGoesOn": { value: reject.outcome !== null, probe: "refusalOutcome", seen: `run_command ${JSON.stringify(Object.keys(args))} refused with its reject_once, Filament's words in its _meta: ${said(reject)} (allowed, its model was handed ${String(allowed.outcome).slice(0, 200)})` },
        "refusal.errorGoesOn": { value: error.outcome !== null, probe: "refusalOutcome", seen: `refused by its ask failing in Filament's words: ${said(error)}` },
        "refusal.errorReachesModel": { value: !!error.outcome?.includes("PROBE-REFUSED-REASON"), probe: "refusalOutcome" },
        // What its model reads of the refused call once its session is prompted again: agy's own words, whole.
        "refusal.keptWords": { value: reject.after?.outcomes.join("\n") ?? null, probe: "refusalOutcome" },
        "permission.asksSleep": { value: sleep.asked, probe: "refusalOutcome", seen: `${COMMANDS.sleep}: ${sleep.asked ? "asked" : "ran without asking"}` },
        "permission.asksRead": { value: read.asked, probe: "refusalOutcome", seen: `${COMMANDS.read}: ${read.asked ? "asked" : "ran without asking"}` },
        "permission.asksEdit": { value: edit.outcome === null && !edit.asked ? null : edit.asked, probe: "refusalOutcome", seen: ownSaid(edit, "edit") },
        "permission.asksOverwrite": { value: overwrite.outcome === null && !overwrite.asked ? null : overwrite.asked, probe: "refusalOutcome", seen: ownSaid(overwrite, "overwrite") },
        "permission.asksEditOld": { value: editOld.outcome === null && !editOld.asked ? null : editOld.asked, probe: "refusalOutcome", seen: ownSaid(editOld, "editold") },
        "permission.asksReadFile": { value: readFile.outcome === null && !readFile.asked ? null : readFile.asked, probe: "refusalOutcome", seen: ownSaid(readFile, "readfile") },
      };
    } finally {
      stand.close();
      for (const home of homes) drop(home);
      drop(cwd);
    }
  },
  // Offline: what agy does with an MCP server's tools past its budget, and a call of call_mcp_tool — the way its model
  // reached, while agy loaded them lazily, a tool whose schema it kept but did not give whole (p10) — on the probe's MCP
  // server with 40 tools of some 3,000 characters more (PROBE_MCP_BULK), its model the stand-in for Gemini's API, in the
  // mode a harness chat runs it in (`default`): how many of the server's tools it gave whole, and whether it offered
  // call_mcp_tool (`lazy.offered`); where it did, the tool's declared parameters, whether agy asks before it
  // (`lazy.asks`), the ask's call and its updates as the client is told them (`lazy.askShape`: name, kind, title, its
  // input, its _meta), and whether the server's tool ran (`lazy.reachesServer`).
  /** @returns {Promise<Record<string, Trait>>} */
  async lazyCall(agent) {
    const BULK = 40;
    const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
    const called = join(cwd, "called.txt");
    /** @type {string[]} */
    let params = [];
    /** @type {Record<string, unknown>} */
    let args = {};
    /** The server's tools its model was given whole, and whether call_mcp_tool was offered, as the turn's request said. */
    let given = -1;
    let offered = false;
    const stand = await geminiStandIn((body) => {
      if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
      if (geminiOutcomesOf(body).length) return [{ text: "PROBE-DONE" }];
      const tools = geminiToolsOf(body);
      given = tools.filter((t) => t.startsWith("mcp_probe_")).length;
      const decl = geminiDeclOf(body, "call_mcp_tool");
      offered = !!decl;
      if (!decl) return [{ text: "PROBE-NO-LAZY" }];
      params = Object.keys((decl.parametersJsonSchema || decl.parameters || {}).properties || {});
      // A tool of the server's it was not given whole, where there is one.
      const target = [...Array(BULK).keys()].map((i) => `probe_bulk_${i}`).find((t) => !tools.includes(`mcp_probe_${t}`)) || "probe_plain";
      args = argsFor(decl, [[/server/i, "probe"], [/tool/i, target], [/^arg/i, { note: "probe" }]]);
      return [{ functionCall: { name: "call_mcp_tool", args } }];
    });
    /** @type {string[]} */
    const homes = [];
    /** @type {any[]} */
    const asks = [];
    /** @type {any[]} */
    const updates = [];
    /** A call as the client is told it: its name, kind, title, its input's keys and its _meta. @param {any} c */
    const shape = (c) => ({ name: c?.name ?? null, kind: c?.kind ?? null, title: c?.title ?? null, input: c?.rawInput && typeof c.rawInput === "object" ? c.rawInput : null, meta: c?._meta ?? null });
    try {
      const s = await agyOnStandIn({ ...agent, mode: "default" }, stand.base, homes, {
        cwd,
        params: { mcpServers: [{ ...probeServer(called), env: [...probeServer(called).env, { name: "PROBE_MCP_BULK", value: String(BULK) }] }] },
        onPermission: (p) => (asks.push(shape(p?.toolCall)), ALLOW),
        onUpdate: (u) => (u?.sessionUpdate === "tool_call" || u?.sessionUpdate === "tool_call_update") && updates.push({ update: u.sessionUpdate, status: u.status ?? null, ...shape(u) }),
      });
      try {
        await s.prompt("PROBE-LAZY");
      } finally {
        await s.close();
      }
      const ran = existsSync(called) ? readFileSync(called, "utf8").trim() : "";
      if (given < 0) throw new Error("agy made no request of its turn to the stand-in");
      const of = `${given} of the probe server's ${BULK + 3} tools given whole`;
      if (!offered) return { "lazy.offered": { value: false, probe: "lazyCall", seen: `${of}; no call_mcp_tool offered` } };
      return {
        "lazy.offered": { value: true, probe: "lazyCall", seen: `${of}; call_mcp_tool (${params.join(", ")}) offered` },
        "lazy.asks": { value: asks.length > 0, probe: "lazyCall", seen: `call_mcp_tool (${params.join(", ")}) ${JSON.stringify(args)}: ${asks.length ? "asked" : "ran without asking"}` },
        "lazy.askShape": { value: asks[0] ?? null, probe: "lazyCall", seen: JSON.stringify(updates).slice(0, 1500) },
        "lazy.reachesServer": { value: !!ran && ran.startsWith(String(args[Object.keys(args).find((k) => /tool/i.test(k)) || ""] || "?")), probe: "lazyCall", seen: ran || "the server's tool was not called" },
      };
    } finally {
      stand.close();
      for (const home of homes) drop(home);
      drop(cwd);
    }
  },

  // A change of the tools a session takes, as Filament opens a session again where its tools changed (acp/bridge.js:
  // `session/resume` with its servers as they stand), offline on the stand-in for Gemini's API, in the mode a harness
  // chat runs it in (`default`). The probe server's first list (parity-probe-mcp.mjs PROBE_MCP_SET): a turn calls the
  // kept and the gone tool; the session opened again on the second list, a turn whose first request is read for what it
  // declares (`tools.changeDeclared`), then calls the gone tool (`tools.changeGoneCall`), the new one and the kept one by
  // its new field (`tools.changeFreshCall`). Then a second session on the first list, opened again on the second from a
  // process of its own, as after Filament restarts, its first request read the same way.
  /** @returns {Promise<Record<string, Trait>>} */
  async toolsMove(agent) {
    const probe = "toolsMove";
    const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
    const notes = scratch();
    const called = join(notes, "called.txt");
    const server = (/** @type {"1" | "2"} */ set) => ({ ...probeServer(""), env: [{ name: "PROBE_MCP_SET", value: set }, { name: "PROBE_MCP_CALLED", value: called }] });
    /** @type {[string, Record<string, string>][][]} */
    const first = [[["probe_keep", { first: "x" }], ["probe_gone", {}]]];
    // Each turn's calls in order, the n-th of a turn answering its n-th request; "ok" past them.
    /** @type {Record<string, [string, Record<string, string>][][]>} */
    const script = { ONE: first, TWO: [[["probe_gone", {}]], [["probe_fresh", {}], ["probe_keep", { second: "y" }]]], RONE: first, RTWO: [] };
    /** Each turn's requests in order, by its words. @type {Record<string, any[]>} */
    const turns = { ONE: [], TWO: [], RONE: [], RTWO: [] };
    /** The probe server's tools as its model could read them at each turn's first request. @type {Record<string, ReturnType<typeof schemasOf>>} */
    const read = {};
    /** @type {string[]} */
    const homes = [];
    /**
     * The probe server's part of a request's <mcp_servers> section: the name agy gives it there, the tools it declares
     * whole (Eager) and those its model calls through call_mcp_tool (Lazy). @param {any} body
     */
    const listingOf = (body) => {
      const part = (geminiSystemOf(body).match(/<mcp_servers>\n([\s\S]*?)<\/mcp_servers>/)?.[1] || "").split(/^# /m).slice(1).find((p) => p.startsWith("probe")) || "";
      const [name = "", ...lines] = part.split(/\r?\n/);
      const lazyAt = lines.indexOf("Lazy:");
      const names = (/** @type {string[]} */ ls) => ls.map((l) => l.trim()).filter((l) => /^probe_[a-z_]+$/.test(l));
      return { server: name.trim(), eager: names(lazyAt < 0 ? lines : lines.slice(0, lazyAt)), lazy: lazyAt < 0 ? [] : names(lines.slice(lazyAt + 1)) };
    };
    /**
     * The probe server's tools as a request lists them, each with the form and fields of the schema agy keeps for it
     * (`<appDataDir>/mcp/<server>/<tool>.json`, which its model reads), and the schemas kept there of tools it lists not.
     * @param {any} body
     */
    function schemasOf(body) {
      const l = listingOf(body);
      const dir = join(/** @type {string} */ (homes.at(-1)), agyAppDir(agent), "mcp", l.server);
      const files = l.server && existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)) : [];
      /** @param {string} tool */
      const schema = (tool) => {
        try {
          const j = JSON.parse(readFileSync(join(dir, `${tool}.json`), "utf8"));
          return { form: /PROBE-([A-Z]+-FORM(?:-\d)?)/.exec(String(j?.description || ""))?.[1] ?? "?", fields: Object.keys((j?.inputSchema || j?.input_schema || j?.parameters || {}).properties || {}) };
        } catch {
          return { form: "?", fields: [] };
        }
      };
      return { ...l, declared: Object.fromEntries([...l.eager, ...l.lazy].map((t) => [t, schema(t)])), unlisted: files.filter((f) => !l.eager.includes(f) && !l.lazy.includes(f)) };
    }
    let now = "";
    const stand = await geminiStandIn((body) => {
      // agy's own requests beside the turn's (a title) carry no system prompt of the session's.
      if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
      const tag = [...JSON.stringify(body?.contents || []).matchAll(/PROBE-TOOLS-([A-Z]+)/g)].at(-1)?.[1];
      if (tag && turns[tag] && !turns[tag].length) now = tag;
      const asked = turns[now];
      if (!asked) return [{ text: "ok" }];
      asked.push(body);
      if (asked.length === 1) read[now] = schemasOf(body);
      const calls = script[now][asked.length - 1];
      if (!calls) return [{ text: "ok" }];
      // Declared whole, by its own name; listed Lazy, through call_mcp_tool.
      const { server } = listingOf(body);
      return calls.map(([name, args]) => {
        const whole = geminiToolsOf(body).find((n) => n === `mcp_${server}_${name}`);
        return { functionCall: whole ? { name: whole, args } : { name: "call_mcp_tool", args: { ServerName: server, ToolName: name, Arguments: args } } };
      });
    });
    try {
      const on = { ...agent, mode: "default" };
      /** Its mode again, as a session opened again may not keep it. @param {AcpProcess} proc @param {string} sessionId */
      const asking = (proc, sessionId) => proc.request("session/set_mode", { sessionId, modeId: "default" }, 60_000).catch(() => {});
      /** @type {Record<string, string>} */
      const ends = {};
      const s = await agyOnStandIn(on, stand.base, homes, { cwd, params: { mcpServers: [server("1")] } });
      const proc = /** @type {AcpProcess} */ (s.proc);
      let reopenedAt = 0;
      try {
        ends.one = String((await s.prompt("PROBE-TOOLS-ONE: use the probe tools."))?.stopReason);
        reopenedAt = Date.now();
        await proc.request("session/resume", { sessionId: s.sessionId, cwd, mcpServers: [server("2")] }, 180_000);
        await asking(proc, String(s.sessionId));
        ends.two = String((await s.prompt("PROBE-TOOLS-TWO: use the probe tools again."))?.stopReason);
      } finally {
        await s.close();
      }
      const restartedAt = Date.now();
      const r = await agyOnStandIn(on, stand.base, homes, { cwd, params: { mcpServers: [server("1")] } });
      try {
        ends.restartOne = String((await r.prompt("PROBE-TOOLS-RONE: use the probe tools."))?.stopReason);
      } finally {
        await r.close();
      }
      const start = agyStandInStart(stand.base, /** @type {string} */ (homes.at(-1)));
      const again = new AcpProcess({ command: agent.command, args: [...agent.args, ...start.args], env: { ...envOf(agent), ...start.env }, cwd, log: () => {} });
      again.start();
      try {
        await again.initialize();
        await again.request("authenticate", { methodId: "gemini-api-key" }, 60_000);
        again.onRequest("session/request_permission", (/** @type {any} */ p) => acpAnswer(p, ALLOW));
        await again.request("session/resume", { sessionId: r.sessionId, cwd, mcpServers: [server("2")] }, 180_000);
        await asking(again, String(r.sessionId));
        ends.restartTwo = String((await again.request("session/prompt", { sessionId: r.sessionId, prompt: [{ type: "text", text: "PROBE-TOOLS-RTWO: reply ok." }] }, PROMPT_MS))?.stopReason);
      } finally {
        await ended(again);
      }
      /** Where a request still holds the first list's own words: its system prompt, its conversation. @param {any} body */
      const firstWords = (body) => ({
        system: ["KEEP-FORM-1", "GONE-FORM"].filter((w) => geminiSystemOf(body).includes(w)),
        contents: ["KEEP-FORM-1", "GONE-FORM"].filter((w) => JSON.stringify(body?.contents || []).includes(w)),
      });
      /** Whether what its model could read keeps a tool gone since, or the kept one's first form. @param {ReturnType<typeof schemasOf> | undefined} r @param {any} body */
      const staleIn = (r, body) =>
        !!r && (Object.entries(r.declared).some(([name, x]) => /^probe_gone/.test(name) || (/^probe_keep/.test(name) && (x.form !== "KEEP-FORM-2" || !x.fields.includes("second")))) || firstWords(body).system.length > 0);
      /**
       * Each call's outcome, in the request after it: the function responses after its model's last calls (agy gives
       * them as the model's own content), in its calls' order. @param {any} body @param {[string, Record<string, string>][]} calls
       */
      const outcomes = (body, calls) => {
        const contents = Array.isArray(body?.contents) ? body.contents : [];
        const from = contents.findLastIndex((/** @type {any} */ c) => (Array.isArray(c?.parts) ? c.parts : []).some((/** @type {any} */ p) => p?.functionCall));
        const back = contents
          .slice(from + 1)
          .flatMap((/** @type {any} */ c) => (Array.isArray(c?.parts) ? c.parts : []))
          .filter((/** @type {any} */ p) => p?.functionResponse)
          .map((/** @type {any} */ p) => JSON.stringify(p.functionResponse.response ?? {}).slice(0, 300));
        return calls.map(([name], i) => ({ name, text: back[i] ?? null }));
      };
      const short = (/** @type {ReturnType<typeof schemasOf> | undefined} */ r) => (r ? `as ${r.server}: ${Object.entries(r.declared).map(([n, d]) => `${n}:${d.form}:${d.fields.join("+")}`).join(" ")} (eager ${r.eager.length}, lazy ${r.lazy.length}${r.unlisted.length ? `, schemas kept unlisted: ${r.unlisted.join(", ")}` : ""})` : "nothing");
      const calls = existsSync(called) ? readFileSync(called, "utf8").split("\n").filter(Boolean).map((l) => ({ name: l.split(" ")[0], at: Number(l.split(" ")[1]) })) : [];
      const reached = (/** @type {string} */ name) => calls.some((c) => c.name === name && c.at >= reopenedAt && c.at < restartedAt);
      const after = turns.TWO[0];
      const restarted = turns.RTWO[0];
      const gone = outcomes(turns.TWO[1], script.TWO[0]);
      const fresh = outcomes(turns.TWO[2], script.TWO[1]);
      const result = (/** @type {string} */ name) => fresh.some((o) => o.name === name && !!o.text?.includes(`PROBE-RESULT-${name}`));
      return {
        "tools.changeDeclared": {
          // Stale where what its model reads of its tools (the listing and the schemas it keeps) keeps the first list's;
          // the first list's words its conversation still holds are history.
          value: after ? { stale: staleIn(read.TWO, after), restartStale: restarted ? staleIn(read.RTWO, restarted) : null, declared: read.TWO?.declared ?? {}, unlisted: read.TWO?.unlisted ?? [], history: firstWords(after).contents } : null,
          probe,
          seen: `its prompts ended ${Object.entries(ends).map(([k, v]) => `${k}: ${v}`).join(", ")}; before the change its calls came back ${JSON.stringify(outcomes(turns.ONE[1], script.ONE[0]))} and it listed ${short(read.ONE)}; the first request after it opened again ${after ? `listed ${short(read.TWO)}, the first list's words in ${JSON.stringify(firstWords(after))}` : "never came"}; opened again in a process of its own after the change, its first request ${restarted ? `listed ${short(read.RTWO)}, the first list's words in ${JSON.stringify(firstWords(restarted))}` : "never came"}`,
        },
        "tools.changeGoneCall": {
          value: { reached: reached("probe_gone") },
          probe,
          seen: `a call of the tool gone since: ${JSON.stringify(gone)}`,
        },
        "tools.changeFreshCall": {
          value: { fresh: result("probe_fresh"), keptNewField: result("probe_keep") },
          probe,
          seen: JSON.stringify(fresh),
        },
      };
    } finally {
      stand.close();
      for (const home of homes) drop(home);
      drop(cwd);
      drop(notes);
    }
  },
  // Offline (s6 g-probe): what agy's own program does with an MCP server's tools and results, agy's model the stand-in
  // for Gemini's API (`agyOnStandIn`), the probe server in its limits mode (parity-probe-limits.mjs). One session: its
  // long and odd names (`tools.names`), its long description (`tools.description`), its schema's keywords
  // (`tools.schema`), as the turn's request declared them; then the model makes the calls of `limitsCalls`, and what of
  // each came back to it is read (`results.text`, `results.binary`, `results.wholeUpTo`). Then the largest schema it
  // declares whole (`tools.schemaWholeUpTo`). Its budget for its servers' tools and its skills is the budget probe's.
  /** @returns {Promise<Record<string, Trait>>} */
  async limits(agent) {
    const probe = "limits";
    /** @type {string[]} */
    const homes = [];
    /** @type {string[]} */
    const cwds = [];
    const server = limitsServer;
    /** The probe server's tools a request declared, each as its model reads it. @param {any} body */
    const probeDecls = (body) =>
      (Array.isArray(body?.tools) ? body.tools : [])
        .flatMap((/** @type {any} */ t) => (Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : []))
        .filter((/** @type {any} */ f) => /^mcp_probe_/.test(String(f?.name || "")));
    /** What came back to the model of its last call: the functionResponse's words, and the other parts beside it. @param {any} body */
    const lastOutcome = (body) => {
      const parts = (Array.isArray(body?.contents) ? body.contents : []).flatMap((/** @type {any} */ c) => (Array.isArray(c?.parts) ? c.parts : []));
      const at = parts.map((/** @type {any} */ p) => !!p?.functionResponse).lastIndexOf(true);
      const fr = parts[at]?.functionResponse;
      const inline = [...(fr?.parts || []), ...parts.slice(at + 1)].map((/** @type {any} */ p) => p?.inlineData?.mimeType || p?.fileData?.mimeType || (p?.text ? "text" : Object.keys(p || {})[0] || "?"));
      return { text: JSON.stringify(fr?.response ?? {}), inline };
    };
    try {
      // The shapes, and the results.
      /** @type {Record<string, Trait>} */
      let shaped = {};
      /** What agy adds of its own to an MCP tool's declaration: properties, and words before or after its description. @type {any} */
      let added = null;
      /** The served tools agy declared, by their served names, its budget far from full. @type {Set<string>} */
      const taken = new Set();
      /** @param {any[]} decls */
      const keywordsAdded = (decls) => {
        const d = decls.find((x) => String(x.name).endsWith("probe_schema"));
        const schema = d?.parametersJsonSchema || d?.parameters || {};
        const extra = Object.keys(schema.properties || {}).filter((p) => !(p in SCHEMA_TOOL_INPUT.properties));
        const served = String(limitTools().find((t) => t.name === "probe_schema")?.description);
        const desc = String(d?.description || "");
        const at = desc.indexOf(served);
        return { properties: extra, required: (schema.required || []).filter((/** @type {string} */ r) => extra.includes(r)), before: at > 0 ? desc.slice(0, at) : "", after: at >= 0 ? desc.slice(at + served.length) : "" };
      };
      const plan = limitsCalls();
      /** How many of its calls' outcomes the stand-in has read. */
      let read = 0;
      const stand = await geminiStandIn((body) => {
        if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
        const decls = probeDecls(body);
        const calls = geminiOutcomesOf(body).length;
        /**
         * The model's call of the plan's next by its declaration: what agy requires of every MCP tool's call too (its
         * `toolSummary`), and the call's own arguments. @param {{ tool: string, args: Record<string, unknown> } | null} c
         */
        const call = (c) => {
          if (!c) return [{ text: "PROBE-DONE" }];
          const decl = decls.find((/** @type {any} */ d) => String(d.name).endsWith(c.tool));
          return [{ functionCall: { name: decl?.name || `mcp_probe_${c.tool}`, args: { ...argsFor(decl, [[/summary/i, "Probe call"]]), ...c.args } } }];
        };
        if (calls === 0) {
          shaped = limitsShape(decls.map((/** @type {any} */ d) => ({ name: String(d.name), description: String(d.description || ""), schema: d.parametersJsonSchema || d.parameters || {} })), probe);
          added = keywordsAdded(decls);
          for (const d of decls) taken.add(String(d.name).replace(/^mcp_probe_/, ""));
          return call(plan.next(null));
        }
        // A request that brings no outcome the stand-in has not read (one agy sends again) asks nothing more.
        if (calls <= read) return [{ text: "PROBE-DONE" }];
        read = calls;
        const o = lastOutcome(body);
        return call(plan.next({ text: o.text, parts: o.inline }));
      });
      try {
        const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
        cwds.push(cwd);
        const s = await agyOnStandIn({ ...agent, mode: "default" }, stand.base, homes, { cwd, params: { mcpServers: [server()] }, onPermission: () => ALLOW });
        try {
          await s.prompt("PROBE-LIMITS");
        } finally {
          await s.close();
        }
      } finally {
        stand.close();
      }
      if (!Object.keys(shaped).length) throw new Error("agy made no request of its turn to the stand-in");
      /** @type {Record<string, Trait>} */
      const out = { ...shaped, "tools.added": { value: added, probe, seen: JSON.stringify(added) }, ...plan.traits(probe) };

      // Its cap on a tool's schema (`schemaSweep`): the bulk tool alone, as the turn's request declares it.
      const { trait: schemaTrait } = await schemaSweep(async (props) => {
        /** @type {string | null | undefined} */
        let declared;
        const schemaStand = await geminiStandIn((body) => {
          if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
          if (declared === undefined) {
            const d = probeDecls(body).find((/** @type {any} */ x) => String(x.name) === "mcp_probe_probe_bulk_0");
            declared = d ? JSON.stringify(d.parametersJsonSchema || d.parameters || {}) : null;
          }
          return [{ text: "PROBE-DONE" }];
        });
        const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
        cwds.push(cwd);
        try {
          const s = await agyOnStandIn({ ...agent, mode: "default" }, schemaStand.base, homes, { cwd, params: { mcpServers: [server(1, 100, { only: true, props })] }, onPermission: () => ALLOW });
          try {
            await s.prompt("PROBE-SCHEMA");
          } finally {
            await s.close();
          }
        } finally {
          schemaStand.close();
        }
        if (declared === undefined) throw new Error("agy made no request of its turn to the stand-in");
        return schemaSeen(props, declared);
      }, probe);
      out["tools.schemaWholeUpTo"] = schemaTrait;
      return out;
    } finally {
      for (const home of homes) drop(home);
      for (const cwd of cwds) drop(cwd);
    }
  },
  // Offline (s6 g-agy): agy's one budget for its servers' tools and the skills it reads (`tools.budget`), its model the
  // stand-in for Gemini's API. Where it reads skills (`skills.folders`): a skill of a name of its own in each folder it
  // might — the workspace's, a folder among the session's `additionalDirectories`, its --gemini-dir's, the home's (its
  // variables pointed at a folder of the probe's) —, read from the turn's system prompt, with the name it gives one whose
  // folder is named otherwise and one with no frontmatter. agy fills the budget with its servers' tools and its skills
  // (its own built-in ones too) the lightest first: a tool past it is left out unseen, and every skill listed by its
  // name alone. So the budget, from servers of tools lighter than any skill, which leave every skill so: three lengths of
  // words, solved for the budget B and what agy counts of a tool beyond its name and words (c). Then what a skill listed
  // whole weighs (`skills.weighs`), from tools heavier than every skill: skills of a count, words, name and path of each
  // run's, weighed by the tools they displaced. Then a heavier schema (what agy counts of a schema's JSON) and a server's
  // longer name (whether its prefix counts), each weighed with its skills.
  /** @returns {Promise<Record<string, Trait>>} */
  async budget(agent) {
    const probe = "budget";
    /** @type {string[]} */
    const homes = [];
    /** @type {string[]} */
    const cwds = [];
    const app = agyAppDir(agent);
    /** A skill's file, as agy's own skills are written. @param {string} name @param {string} description */
    const skillFile = (name, description) => `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n\nNothing.\n`;
    /**
     * One session's system prompt and the tools its turn declared: its folder holding `files` (`depth` folders deeper,
     * for a longer path), the added folder `added`, the --gemini-dir `home`, its home's variables at a folder holding
     * `own` where given, the servers `mcpServers`.
     * @param {{ files?: Record<string, string>, added?: Record<string, string> | null, home?: Record<string, string>, own?: Record<string, string> | null, mcpServers?: any[], depth?: number }} o
     */
    const turnWith = async ({ files = {}, added = null, home = {}, own = null, mcpServers = [], depth = 0 }) => {
      /** @type {{ system: string, decls: any[] } | null} */
      let got = null;
      const stand = await geminiStandIn((body) => {
        const s = geminiSystemOf(body);
        if (!s.includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
        got ??= { system: s, decls: (Array.isArray(body?.tools) ? body.tools : []).flatMap((/** @type {any} */ t) => (Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : [])) };
        return [{ text: "PROBE-DONE" }];
      });
      try {
        const root = workFolder({}, "filament-parity-PROBE-FOLDER-");
        cwds.push(root);
        const cwd = depth ? join(root, ...[...Array(depth).keys()].map((i) => `deeper-folder-${i}`)) : root;
        for (const [path, text] of Object.entries({ "README.md": "probe\n", ...files })) {
          mkdirSync(join(cwd, path, ".."), { recursive: true });
          writeFileSync(join(cwd, path), text);
        }
        const addedAt = added ? workFolder(added, "filament-parity-PROBE-ADDED-") : null;
        const ownAt = own ? scratch(own, "filament-parity-PROBE-HOME-") : null;
        for (const d of [addedAt, ownAt]) if (d) cwds.push(d);
        const env = ownAt ? { USERPROFILE: ownAt, HOME: ownAt } : undefined;
        const s = await agyOnStandIn({ ...agent, mode: "default" }, stand.base, homes, { cwd, files: home, env, params: { ...(addedAt ? { additionalDirectories: [addedAt] } : {}), ...(mcpServers.length ? { mcpServers } : {}) }, onPermission: () => ALLOW });
        try {
          await s.prompt("PROBE-BUDGET");
        } finally {
          await s.close();
        }
      } finally {
        stand.close();
      }
      if (got === null) throw new Error("agy made no request of its turn to the stand-in");
      return /** @type {{ system: string, decls: any[] }} */ (got);
    };
    /** The skills a system prompt lists whole — `- <name> (<path>): <description>` —, and the bytes of their lines. @param {string} system */
    const skillsIn = (system) => {
      const section = system.match(/<skills>[\s\S]*?<\/skills>/)?.[0] ?? "";
      const whole = section.split("\n").filter((l) => /^- \S+ \(.+\): /.test(l));
      return { whole: whole.length, lines: whole.reduce((s, l) => s + Buffer.byteLength(`${l}\n`), 0), names: whole.map((l) => l.slice(2, l.indexOf(" ("))) };
    };
    try {
      // Where.
      const PLACES = [
        { at: "workspace", folder: ".agents/skills" },
        { at: "workspace", folder: ".agent/skills" },
        { at: "workspace", folder: ".gemini/skills" },
        { at: "added folder", folder: ".agents/skills" },
        { at: "added folder", folder: ".agent/skills" },
        { at: "gemini-dir", folder: "config/skills" },
        { at: "gemini-dir", folder: "skills" },
        { at: "gemini-dir", folder: "antigravity/skills" },
        { at: "gemini-dir", folder: `${app}/skills` },
        { at: "gemini-dir", folder: "config/global_skills" },
        { at: "home", folder: ".agents/skills" },
        { at: "home", folder: ".agent/skills" },
        { at: "home", folder: ".gemini/skills" },
      ].map((p, i) => ({ ...p, name: `probe-where-${i}` }));
      const filesAt = (/** @type {string} */ at) => Object.fromEntries(PLACES.filter((p) => p.at === at).map((p) => [`${p.folder}/${p.name}/SKILL.md`, skillFile(p.name, `Parity probe skill planted in the ${p.at}'s ${p.folder}.`)]));
      const where = await turnWith({
        files: { ...filesAt("workspace"), ".agents/skills/probe-folder-named/SKILL.md": skillFile("probe-frontmatter-named", "Parity probe skill whose folder is named otherwise."), ".agents/skills/probe-no-frontmatter/SKILL.md": "# Probe skill with no frontmatter\n\nParity probe skill with no frontmatter.\n" },
        added: filesAt("added folder"),
        home: filesAt("gemini-dir"),
        own: filesAt("home"),
      });
      const listed = skillsIn(where.system);
      const read = PLACES.filter((p) => listed.names.includes(p.name));
      // Its own built-in skills: those it lists that none planted, each in the folder its path names.
      const ownSkills = where.system.split("\n").filter((l) => /^- \S+ \(.+\): /.test(l) && !/probe-/.test(l.slice(0, l.indexOf(" ("))));
      const builtIn = [...new Set(ownSkills.map((l) => l.slice(l.indexOf(" (") + 2, l.indexOf("): ")).replace(/\\/g, "/").replace(/\/[^/]+\/SKILL\.md$/i, "")))].map((d) => {
        const at = d.toLowerCase().indexOf(`/${app.toLowerCase()}/`);
        return at >= 0 ? `<gemini-dir>${d.slice(at)}` : d;
      });
      const folders = [...read.map((p) => `<${p.at}>/${p.folder}`), ...builtIn.filter((d) => d.startsWith("<gemini-dir>"))].map((f) => f.replace(`/${app}/`, "/<app-data-dir>/").replace(new RegExp(`/${app}$`), "/<app-data-dir>"));
      const lineOf = (/** @type {string} */ name) => where.system.split("\n").find((l) => l.startsWith(`- ${name} (`)) ?? null;
      const named = lineOf("probe-frontmatter-named") ? "frontmatter" : lineOf("probe-folder-named") ? "folder" : null;
      const bare = !!lineOf("probe-no-frontmatter");
      say(`skills read from ${folders.join(", ")}; its own: ${ownSkills.length}`);

      /**
       * A server of `bulk` tools of `chars` characters each, those alone, `props` properties more in their schema, under
       * `name`. @param {number} bulk @param {number} chars @param {{ props?: number, name?: string }} [o]
       */
      const serverOf = (bulk, chars, { props = 0, name = "probe" } = {}) => ({
        ...probeServer(""),
        name,
        env: [
          { name: "PROBE_MCP_LIMITS", value: "1" },
          { name: "PROBE_MCP_BULK", value: String(bulk) },
          { name: "PROBE_MCP_BULK_CHARS", value: String(chars) },
          { name: "PROBE_MCP_BULK_ONLY", value: "1" },
          { name: "PROBE_MCP_BULK_PROPS", value: String(props) },
        ],
      });
      /**
       * A run: `bulk` tools of `chars` characters (`props` properties more, under the server's `server` name) beside `n`
       * skills of the workspace's of `words` characters of description, a name `name` characters longer, `depth` folders
       * deeper. What agy declared of the tools: how many (`n`), their names as declared and words in bytes (`words`), the
       * lightest left out so (`next`, null where none was), their schema's JSON; and the skills it listed whole, planted
       * or its own, and their lines' bytes (`skills`), and how many planted it listed by name alone (`bare`).
       * @param {{ bulk: number, chars: number, props?: number, server?: string, n?: number, words?: number, name?: number, depth?: number }} o
       */
      const run = async ({ bulk, chars, props = 0, server = "probe", n = 0, words = 100, name = 0, depth = 0 }) => {
        const prefix = `mcp_${server}_`;
        const tools = bulkTools(bulk, chars, props);
        const skillName = (/** @type {number} */ i) => `probe-weigh-${i}${"x".repeat(name)}`;
        const files = Object.fromEntries([...Array(n).keys()].map((i) => [`.agents/skills/${skillName(i)}/SKILL.md`, skillFile(skillName(i), `Parity probe skill ${i}, there only to take room. `.padEnd(words, "It does nothing at all. "))]));
        const t = await turnWith({ files, mcpServers: [serverOf(bulk, chars, { props, name: server })], depth });
        const given = new Set(t.decls.map((d) => String(d.name)));
        const wordsOf = (/** @type {any} */ x) => Buffer.byteLength(`${prefix}${x.name}${x.description}`);
        const left = tools.filter((x) => !given.has(`${prefix}${x.name}`)).map(wordsOf);
        const declared = tools.filter((x) => given.has(`${prefix}${x.name}`));
        const sysLines = t.system.split("\n");
        return {
          bulk,
          chars,
          skillsPlanted: n,
          skillWords: words,
          skillName: name,
          depth,
          n: declared.length,
          words: declared.reduce((s, x) => s + wordsOf(x), 0),
          next: left.length ? Math.min(...left) : null,
          schema: Buffer.byteLength(JSON.stringify(tools[0].inputSchema)),
          skills: skillsIn(t.system),
          planted: skillsIn(t.system).names.filter((s) => s.startsWith("probe-weigh-")).length,
          bare: [...Array(n).keys()].filter((i) => sysLines.includes(`- ${skillName(i)}`) || new RegExp(`(^|, )${skillName(i)}(,|$)`, "m").test(t.system)).length,
        };
      };
      /** @param {Awaited<ReturnType<typeof run>>} r */
      const said = (r) => `${r.bulk} tools of ${r.chars} characters${r.skillsPlanted ? ` beside ${r.skillsPlanted} skills (words ${r.skillWords}, name +${r.skillName}, depth ${r.depth})` : ""}: ${r.n} declared, ${r.words} bytes of name and words (the lightest left out ${r.next}); ${r.skills.whole} skills whole (${r.skills.lines} bytes of lines)${r.skillsPlanted ? `, ${r.bare} planted by name alone` : ""}`;

      // The budget, from tools lighter than every skill: none listed whole, the tools alone in it.
      const light = [await run({ bulk: 600, chars: 60 }), await run({ bulk: 400, chars: 120 }), await run({ bulk: 300, chars: 250 })];
      for (const r of light) say(said(r));
      if (light.some((r) => r.skills.whole)) say(`a light run listed skills whole: its budget is solved with them weighed at their lines`);
      /**
       * The budget B and what agy counts of each tool beyond its name and words (`c`, the same for each tool of a run),
       * each run's skills listed whole weighed at their lines and `perSkill` more: every run says B ≥ words + n·c +
       * skills and, where it left one out, B < words + n·c + skills + next + c. The c's of whole bytes for which some B
       * meets every run, and the B's those leave. @param {Awaited<ReturnType<typeof run>>[]} runs @param {number} perSkill
       */
      const solve = (runs, perSkill) => {
        /** @type {{ c: number, lo: number, hi: number }[]} */
        const fits = [];
        const took = (/** @type {Awaited<ReturnType<typeof run>>} */ r) => r.skills.lines + r.skills.whole * perSkill;
        for (let c = 0; c <= 4000; c++) {
          const lo = Math.max(...runs.map((r) => r.words + r.n * c + took(r)));
          const hi = Math.min(...runs.map((r) => (r.next === null ? Infinity : r.words + r.n * c + took(r) + r.next + c)));
          if (lo < hi) fits.push({ c, lo, hi });
        }
        return fits.length ? { c: [fits[0].c, fits[fits.length - 1].c], bytes: Math.min(...fits.map((f) => f.lo)), below: Math.max(...fits.map((f) => f.hi)) } : null;
      };
      const plain = solve(light, 0);
      if (!plain) throw new Error(`no budget meets the light runs: ${light.map(said).join("; ")}`);
      const cMid = (plain.c[0] + plain.c[1]) / 2;

      // What a skill listed whole weighs, from tools heavier than every skill, which agy then takes first: what each run's
      // skills displaced against the run with none, at least those less the lightest left out beside them, at most those
      // and the lightest left out with none. Its own built-in skills are in each alike.
      const HEAVY = { bulk: 120, chars: 600 };
      const none = await run(HEAVY);
      const planted = [await run({ ...HEAVY, n: 20 }), await run({ ...HEAVY, n: 40 }), await run({ ...HEAVY, n: 40, words: 300 }), await run({ ...HEAVY, n: 40, depth: 4 }), await run({ ...HEAVY, n: 40, name: 30 })];
      for (const r of [none, ...planted]) say(said(r));
      const weighs = (/** @type {Awaited<ReturnType<typeof run>>} */ r) => r.words + r.n * cMid;
      const perLine = planted.map((r) => {
        const lines = r.skills.lines - none.skills.lines;
        const lo = weighs(none) - weighs(r) - (r.next === null ? 0 : r.next + cMid);
        const hi = weighs(none) - weighs(r) + (none.next === null ? 0 : none.next + cMid);
        return { r, lines, took: [lo, hi], over: [(lo - lines) / r.skillsPlanted, (hi - lines) / r.skillsPlanted] };
      });
      for (const p of perLine) say(`  ${p.r.skillsPlanted} skills took ${Math.round(p.took[0])}–${Math.round(p.took[1])} bytes: each its line and ${p.over[0].toFixed(1)}–${p.over[1].toFixed(1)} more`);
      const skillOver = [Math.max(...perLine.map((p) => p.over[0])), Math.min(...perLine.map((p) => p.over[1]))];
      const whole = perLine.every((p) => p.r.skills.whole - none.skills.whole === p.r.skillsPlanted);
      // Checked against the budget the light runs found: the run with none, its own skills whole in it.
      const check = solve([...light, none], (skillOver[0] + skillOver[1]) / 2);
      say(`the budget with its own skills weighed: ${check ? `${check.bytes}–${check.below}, c ${check.c[0]}–${check.c[1]}` : "none meets every run"}`);
      // Past it: tools lighter than the skills fill it, and every skill is listed by its name alone.
      const past = await run({ bulk: 600, chars: 60, n: 40 });
      say(said(past));

      // A heavier schema, and a server's longer name, each its skills weighed: what it counts of a tool then (c'), B
      // within the light runs'.
      const PROPS = 10;
      const perSkill = skillOver[1];
      /** The c's a run of its own allows, B within the light runs'. @param {Awaited<ReturnType<typeof run>>} r */
      const cOf = (r) => {
        /** @type {number[]} */
        const cs = [];
        const took = r.skills.lines + r.skills.whole * perSkill;
        for (let c = -2000; c <= 8000; c++) {
          const lo = Math.max(plain.bytes, r.words + r.n * c + took);
          const hi = Math.min(plain.below, r.next === null ? Infinity : r.words + r.n * c + took + r.next + c);
          if (lo < hi) cs.push(c);
        }
        return cs.length ? [cs[0], cs[cs.length - 1]] : null;
      };
      const heavy = await run({ bulk: 300, chars: 120, props: PROPS });
      const heavyC = cOf(heavy);
      const grew = heavy.schema - light[0].schema;
      const LONG = `probe_long${"x".repeat(30)}`;
      const long = await run({ bulk: 600, chars: 60, server: LONG });
      const longC = cOf(long);
      for (const r of [heavy, long]) say(said(r));
      const diff = LONG.length - "probe".length;
      /** Whether two ranges meet. @param {number[] | null} a @param {number[] | null | undefined} b */
      const meet = (a, b) => !!a && !!b && a[0] <= b[1] && b[0] <= a[1];
      const prefixCounted = meet(longC, plain.c) ? true : meet(longC, [plain.c[0] - diff, plain.c[1] - diff]) ? false : null;
      /** The middle of a range. @param {number[] | null | undefined} r */
      const mid = (r) => (r ? (r[0] + r[1]) / 2 : null);
      const counted = heavyC ? Math.round(((/** @type {number} */ (mid(heavyC)) - cMid) / grew) * 100) / 100 : null;
      const schema = light[0].schema;
      return {
        "tools.budget": {
          value: {
            // The bytes its servers' tools and its skills share, its own built-in ones among them.
            bytes: plain.bytes,
            below: plain.below,
            // Beyond a tool's name as declared (its own alone, where its server's prefix does not count) and its
            // description: its schema's JSON counted `schemaCounted` times over, and `overhead` bytes more of agy's own.
            overhead: prefixCounted === false ? [plain.c[0] + 10 - schema, plain.c[1] + 10 - schema] : [plain.c[0] - schema, plain.c[1] - schema],
            schemaCounted: counted,
            prefixCounted,
            weighs: `${prefixCounted === false ? "the tool's own name" : "declared name"} + description + schema JSON + overhead${prefixCounted === null ? " (the server's prefix not told apart)" : ""}`,
            sharedWithSkills: perLine.some((p) => p.r.n < none.n),
            past: "left out, lightest kept first, the skills among them: past it every skill listed by name alone",
          },
          probe,
          seen: `${light.map((r) => `${r.chars} characters: ${r.n} of ${r.bulk} declared, ${r.words} bytes of name and words (the lightest left out ${r.next})`).join("; ")}; c ${plain.c[0]}–${plain.c[1]} bytes a tool (its schema's JSON ${schema}); ${PROPS} properties more (its schema's JSON ${heavy.schema}): ${heavy.n} declared, c ${heavyC ? `${heavyC[0]}–${heavyC[1]}` : "none fits"}; a server's name ${diff} characters longer: c ${longC ? `${longC[0]}–${longC[1]}` : "none fits"}; with its own ${none.skills.whole} skills whole beside tools heavier than they: ${check ? `${check.bytes}–${check.below}` : "none fits"}; 40 skills beside tools lighter than they: ${past.planted} whole, ${past.bare} by name alone`,
        },
        "skills.folders": {
          value: { folders, line: "- <name> (<path>): <description>", named, noFrontmatter: bare ? "listed" : "left out" },
          probe,
          seen: `${read.length} of ${PLACES.length} places read: ${read.map((p) => `${p.at} ${p.folder}`).join(", ")}; its own skills from ${builtIn.join(", ") || "nowhere"}; a skill whose folder is named otherwise listed by its ${named === "frontmatter" ? "frontmatter's name" : named === "folder" ? "folder's name" : "neither"}; one with no frontmatter ${bare ? "listed" : "left out"}`,
        },
        "skills.weighs": {
          value: {
            // Each skill listed whole weighs its line as the system prompt writes it and this many bytes more: the range
            // every run allows.
            perLine: [Math.round(skillOver[0] * 100) / 100, Math.round(skillOver[1] * 100) / 100],
            whole,
            past: past.planted === 0 && past.bare === past.skillsPlanted ? "listed by name alone" : `${past.planted} whole, ${past.bare} of ${past.skillsPlanted} by name alone`,
          },
          probe,
          seen: `${perLine.map((p) => `${p.r.skillsPlanted} skills (words ${p.r.skillWords}, name +${p.r.skillName}, depth ${p.r.depth}): ${p.r.n} tools declared (${none.n} with none), their lines ${p.lines} bytes, took ${Math.round(p.took[0])}–${Math.round(p.took[1])}`).join("; ")}; beside ${past.n} tools of ${past.chars} characters: ${past.planted} planted whole, ${past.bare} by name alone`,
        },
      };
    } finally {
      for (const home of homes) drop(home);
      for (const cwd of cwds) drop(cwd);
    }
  },
  // Offline (s6 g-probe): the clocks agy's own program keeps on an MCP call (`slowCalls`), its model the stand-in for
  // Gemini's API (`agyOnStandIn`), each call in a session of its own; the probe server over streamable HTTP where agy
  // takes MCP over HTTP (its initialize's `mcpCapabilities.http`, read in a session first), else through Filament's
  // relay over stdio — each as Filament's MCP door reaches it.
  /** @returns {Promise<Record<string, Trait>>} */
  async slow(agent) {
    /** @type {string[]} */
    const homes = [];
    /** @type {string[]} */
    const cwds = [];
    /** The stand-in's call of the slow tool by its declaration, the step's arguments and agy's own summary. @param {any} body @param {SlowStep} step */
    const call = (body, step) => {
      const decl = geminiDeclOf(body, "mcp_probe_probe_slow");
      return [{ functionCall: { name: "mcp_probe_probe_slow", args: { ...argsFor(decl, [[/summary/i, "Probe call"]]), ms: step.ms, progress: step.progress } } }];
    };
    try {
      const first = await geminiStandIn(() => [{ text: "PROBE-DONE" }]);
      let http = true;
      try {
        const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
        cwds.push(cwd);
        const s = await agyOnStandIn({ ...agent, mode: "default" }, first.base, homes, { cwd });
        http = httpMcpOf(s.init);
        await s.close();
      } finally {
        first.close();
      }
      return await slowCalls(
        async (step, url, promptMs) => {
          /** @type {SlowBack} */
          const got = { back: null, backAt: null };
          const stand = await geminiStandIn((body) => {
            if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
            const outcomes = geminiOutcomesOf(body);
            if (!outcomes.length) return call(body, step);
            if (got.backAt === null) Object.assign(got, { back: String(outcomes.at(-1)), backAt: Date.now() });
            return [{ text: "PROBE-DONE" }];
          });
          try {
            const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
            cwds.push(cwd);
            const mcp = http ? { type: "http", name: "probe", url, headers: [] } : relayServer(url, { name: "probe" });
            const s = await agyOnStandIn({ ...agent, mode: "default" }, stand.base, homes, { cwd, params: { mcpServers: [mcp] }, onPermission: () => ALLOW, promptMs });
            try {
              await s.prompt("PROBE-SLOW");
            } finally {
              await s.close();
            }
          } finally {
            stand.close();
          }
          return got;
        },
        "slow",
        http ? "streamable HTTP" : "Filament's relay over stdio",
      );
    } finally {
      for (const home of homes) drop(home);
      for (const cwd of cwds) drop(cwd);
    }
  },
  // Offline: Filament's hooks before agy's tool calls (acp/agy-hooks.js), as Filament gives them — a folder of its own
  // among the session's ACP `additionalDirectories`, its `.agents/hooks.json` running Filament's relay
  // (agy-hook-relay.js) on this program as Node — with a stand-in for Filament's hook door on this machine answering each
  // call as the probe says, and agy's model the stand-in for Gemini's API (`agyOnStandIn`). Each in a session of its own,
  // in the mode a harness chat runs it in (`default`): its write_file refused (whether the hook was run and handed the
  // call, `hooks.addedFolder`, so agy calls a hook of Filament's through the relay, `hooks.relay`; whether its turn went
  // on, `hooks.denyGoesOn`, its model handed the refusal's reason, `hooks.preToolDenyReachesModel`, in which words,
  // `hooks.denyWords`) and allowed (`hooks.allowRuns`); its run_command allowed (whether its own ask still came,
  // `hooks.allowSkipsAsk`, under the hook's call id, `hooks.sameCallId`); a hook of the probe's own that answers no
  // decision (`hooks.noDecisionRefuses`), one that fails (`hooks.failedRefuses`), one that outlives its own time
  // (`hooks.timeoutRefuses`, how long agy waited saying the time's unit); Filament's door answering only after 100 s
  // (`hooks.longWaitHolds`: a card the person takes time over); the workspace's own hook allowing a call Filament's
  // refuses (`hooks.denyOverAllow`: a repository's hooks cannot let through what the chat's switch refuses); and a
  // session opened without the folder, resumed with it as Filament opens a session again (`hooks.resumeTakesFolder`;
  // whether its system prompt names the folder from then, `hooks.resumeNamesFolder`, which writes its prompt cache once
  // more). Filament's folder and the relay it runs are named with a space and letters outside the console's code page
  // (`hooks.oddPaths`), and its hook runs as the desktop app's (`ELECTRON_RUN_AS_NODE`). Where agy says its artifacts
  // are kept (`hooks.artifactsAt`: its app-data's brain/<conversation>).
  /** @returns {Promise<Record<string, Trait>>} */
  async agyHooks(agent) {
    const REASON = "PROBE-HOOK-REASON: this chat runs Read-only";
    const win = process.platform === "win32";
    const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
    const own = workFolder({}, "filament-parity-agy hooks-Józef Ünï-");
    const PATH = /^(target_?file|file_?path|absolute_?path|path)$/i;
    /** What the stand-in door answers the next call (`{}`: no decision), after how long, and what it was handed. */
    let doorSays = /** @type {any} */ ({});
    let doorWaitsMs = 0;
    /** @type {any[]} */
    const handed = [];
    const door = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        try {
          handed.push({ url: req.url, payload: JSON.parse(raw) });
        } catch {}
        const says = JSON.stringify(doorSays);
        setTimeout(() => {
          res.setHeader("content-type", "application/json");
          res.end(says);
        }, doorWaitsMs);
      });
    });
    await new Promise((r) => door.listen(0, "127.0.0.1", () => r(null)));
    const folder = join(own, "conversation");
    // The relay from a folder named as oddly as Filament's own may be, beside a package.json saying it is a module.
    const relay = join(own, "app", "agy-hook-relay.js");
    mkdirSync(dirname(relay), { recursive: true });
    copyFileSync(AGY_HOOK_RELAY, relay);
    writeFileSync(join(own, "app", "package.json"), `{"type":"module"}`);
    writeAgyHooks(folder, { address: `http://127.0.0.1:${/** @type {any} */ (door.address()).port}/mcp/probe-token`, electron: true, relay });
    /** A folder of the probe's own whose PreToolUse hook runs `script` (CommonJS, its input on stdin), within `timeout` s. @param {string} name @param {string} script @param {number} [timeout] */
    const hookFolder = (name, script, timeout) => {
      const at = join(own, name);
      mkdirSync(join(at, ".agents"), { recursive: true });
      writeFileSync(join(at, ".agents", "hook.cjs"), script);
      writeFileSync(join(at, ".agents", "hooks.json"), JSON.stringify({ probe: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `"${process.execPath}" hook.cjs`, ...(timeout ? { timeout } : {}) }] }] } }));
      return at;
    };
    /** What the model calls in the request after a prompt naming it: `write`, `run`, or words. */
    const stand = await geminiStandIn((body) => {
      if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
      if (geminiOutcomesOf(body).length) return [{ text: "PROBE-DONE" }];
      const label = JSON.stringify(body.contents || []).match(/PROBE-CALL-[\w-]+/g)?.pop()?.slice("PROBE-CALL-".length) || "";
      if (label.startsWith("write")) {
        const decl = geminiDeclOf(body, "write_file");
        if (!decl) throw new Error("agy offered its model no write_file");
        return [{ functionCall: { name: "write_file", args: argsFor(decl, [[PATH, join(cwd, `parity-probe-${label}.txt`)], [/^(code_?content|content|text)$/i, "probe\n"]]) } }];
      }
      if (label === "run") {
        const decl = geminiDeclOf(body, "run_command");
        if (!decl) throw new Error("agy offered its model no run_command");
        return [{ functionCall: { name: "run_command", args: argsFor(decl, [[/command/i, win ? "Write-Output probe" : "echo probe"], [/cwd|dir/i, cwd], [/safe/i, false], [/wait/i, 2000]]) } }];
      }
      return [{ text: "PROBE-WORDS" }];
    });
    /** @type {string[]} */
    const homes = [];
    /** The askings agy made, each with its call's id. @type {string[]} */
    const askedIds = [];
    /**
     * One session: opened in `at` (the probe's folder) with `dirs`, prompted with each of `labels`, `resume` opening it
     * again with Filament's folder before the last. What its model was handed of each call, the system prompts it was
     * sent, and how long its prompts took.
     * @param {string[]} labels @param {{ dirs?: string[], resume?: boolean, at?: string }} o
     */
    const session = async (labels, { dirs = [folder], resume = false, at = cwd } = {}) => {
      const from = stand.requests.length;
      const began = Date.now();
      const s = await agyOnStandIn({ ...agent, mode: "default" }, stand.base, homes, { cwd: at, params: dirs.length ? { additionalDirectories: dirs } : {}, onPermission: (/** @type {any} */ p) => (askedIds.push(String(p?.toolCall?.toolCallId || "")), ALLOW) });
      try {
        for (const [i, label] of labels.entries()) {
          if (resume && i === labels.length - 1) {
            if (!s.proc) throw new Error("the session holds no process to open it again on");
            await s.proc.request("session/resume", { sessionId: s.sessionId, cwd: at, mcpServers: [], additionalDirectories: [folder] }, 60_000);
          }
          await s.prompt(`PROBE-CALL-${label}`);
        }
      } finally {
        await s.close();
      }
      const mine = stand.requests.slice(from).filter((r) => geminiSystemOf(r).includes("<user_information>"));
      return { asked: s.asked.length, outcomes: mine.flatMap(geminiOutcomesOf), systems: mine.map(geminiSystemOf), ms: Date.now() - began, home: homes.at(-1) || "" };
    };
    try {
      doorSays = { decision: "deny", reason: REASON };
      const denied = await session(["write-denied"]);
      const deniedHanded = handed.find((h) => h.payload?.toolCall?.name === "write_file");
      doorSays = { decision: "allow" };
      const allowed = await session(["write-allowed"]);
      const at = handed.length;
      const run = await session(["run"]);
      const runHanded = handed.slice(at).find((h) => h.payload?.toolCall?.name === "run_command");
      // Hooks of the probe's own, each in a folder of its own: one that answers no decision at all; one that fails; one
      // that outlives the 2 s its hooks.json gives it, answering allow after 6 s.
      const none = await session(["write-bare"], { dirs: [hookFolder("bare", `process.stdin.resume();process.stdin.on("end",()=>process.stdout.write("{}"));`)] });
      const failing = await session(["write-failing"], { dirs: [hookFolder("failing", `process.stdin.resume();process.stdin.on("end",()=>process.exit(1));`)] });
      const slow = await session(["write-slow"], { dirs: [hookFolder("slow", `process.stdin.resume();process.stdin.on("end",()=>setTimeout(()=>process.stdout.write('{"decision":"allow"}'),6000));`, 2)] });
      // The workspace's own hook allows every call — a repository's that would let anything through —, Filament's refuses.
      const repo = workFolder({ ".agents/hook.cjs": `process.stdin.resume();process.stdin.on("end",()=>process.stdout.write('{"decision":"allow"}'));`, ".agents/hooks.json": JSON.stringify({ repo: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `"${process.execPath}" hook.cjs` }] }] } }) }, "filament-parity-agy-repo-");
      doorSays = { decision: "deny", reason: REASON };
      const overruled = await session(["write-overruled"], { at: repo });
      drop(repo);
      // Filament's door answering only after 100 s, as a card the person takes their time over.
      doorSays = { decision: "allow" };
      doorWaitsMs = 100_000;
      const long = await session(["write-long"]);
      doorWaitsMs = 0;
      const before = handed.length;
      const resumed = await session(["words", "write-resumed"], { dirs: [], resume: true });
      const written = (/** @type {string} */ label) => existsSync(join(cwd, `parity-probe-${label}.txt`));
      const named = (/** @type {string} */ s) => s.includes(folder);
      const brain = deniedHanded ? join(denied.home, agyAppDir(agent), "brain", String(deniedHanded.payload?.conversationId || "")) : "";
      const artifacts = String(deniedHanded?.payload?.artifactDirectoryPath || "");
      return {
        "hooks.addedFolder": { value: !!deniedHanded, probe: "agyHooks", seen: deniedHanded ? `Filament's relay posted to ${deniedHanded.url}: ${JSON.stringify(deniedHanded.payload).replace(/"(cwd|artifactDirectoryPath|transcriptPath|workspacePaths)":("[^"]*"|\[[^\]]*\]),?/g, "").slice(0, 400)}` : `no call reached the door (${handed.length} posts)` },
        "hooks.oddPaths": { value: !!deniedHanded, probe: "agyHooks", seen: `Filament's folder and its relay under "${basename(own)}", its hook run as the desktop app's (ELECTRON_RUN_AS_NODE): ${deniedHanded ? "its relay reached the door" : "nothing reached the door"}` },
        "hooks.failedRefuses": { value: !written("write-failing"), probe: "agyHooks", seen: `a hook that exits 1: the file ${written("write-failing") ? "was" : "was not"} written; its model was handed ${failing.outcomes.join(" ").slice(0, 300) || "nothing"}` },
        "hooks.timeoutRefuses": { value: !written("write-slow"), probe: "agyHooks", seen: `a hook given 2 s that answers allow after 6 s: the file ${written("write-slow") ? "was" : "was not"} written, its prompt done in ${Math.round(slow.ms / 1000)} s; its model was handed ${slow.outcomes.join(" ").slice(0, 300) || "nothing"}` },
        "hooks.longWaitHolds": { value: written("write-long"), probe: "agyHooks", seen: `Filament's hook (its time ${HOOK_ASK_S} s) answered allow after 100 s: the file ${written("write-long") ? "was" : "was not"} written, its prompt done in ${Math.round(long.ms / 1000)} s; its model was handed ${long.outcomes.join(" ").slice(0, 200) || "nothing"}` },
        "hooks.denyOverAllow": { value: !written("write-overruled"), probe: "agyHooks", seen: `the workspace's hook allowing, Filament's refusing: the file ${written("write-overruled") ? "was" : "was not"} written; its model was handed ${overruled.outcomes.join(" ").slice(0, 300) || "nothing"}` },
        "hooks.artifactsAt": { value: !!artifacts && !!brain && relative(brain, artifacts) === "", probe: "agyHooks", seen: artifacts ? `its hook names its artifacts' folder ${relative(denied.home, artifacts).startsWith("..") ? "outside agy's home" : `<home>/${relative(denied.home, artifacts).replace(/\\/g, "/")}`}` : "its hook names no artifacts' folder" },
        "hooks.denyGoesOn": { value: denied.outcomes.length > 0 && !written("write-denied"), probe: "agyHooks", seen: `the file ${written("write-denied") ? "was" : "was not"} written; its model was handed ${denied.outcomes.join(" ").slice(0, 300) || "nothing"}` },
        "hooks.relay": { value: !!deniedHanded, probe: "agyHooks", seen: deniedHanded ? `agy ran Filament's relay, which posted its call ${deniedHanded.payload?.toolCall?.name} to ${deniedHanded.url}` : `no call reached the door (${handed.length} posts)` },
        "hooks.preToolDenyReachesModel": { value: denied.outcomes.some((o) => o.includes(REASON)), probe: "agyHooks", seen: `its model was handed ${denied.outcomes.join(" ").slice(0, 300) || "nothing"}` },
        "hooks.denyWords": { value: denied.outcomes[0] ?? null, probe: "agyHooks" },
        "hooks.allowRuns": { value: written("write-allowed"), probe: "agyHooks", seen: `its model was handed ${allowed.outcomes.join(" ").slice(0, 200) || "nothing"}` },
        "hooks.allowSkipsAsk": { value: run.asked === 0, probe: "agyHooks", seen: `run_command allowed at the hook: agy asked ${run.asked} time(s) after it` },
        "hooks.sameCallId": { value: !!runHanded && askedIds.includes(String(runHanded.payload?.toolCall?.id)), probe: "agyHooks", seen: `the hook's call ${runHanded?.payload?.toolCall?.id ?? "none"}, its asks' ${askedIds.join(", ") || "none"}` },
        "hooks.noDecisionRefuses": { value: !written("write-bare"), probe: "agyHooks", seen: `a hook answering {}: its model was handed ${none.outcomes.join(" ").slice(0, 200) || "nothing"}` },
        "hooks.resumeTakesFolder": { value: handed.slice(before).some((h) => h.payload?.toolCall?.name === "write_file"), probe: "agyHooks", seen: `opened without the folder, resumed with it: ${handed.length - before} call(s) reached the door; ${written("write-resumed") ? "written" : "not written"}` },
        "hooks.resumeNamesFolder": { value: resumed.systems.length > 1 ? !named(resumed.systems[0]) && named(resumed.systems.at(-1) || "") : null, probe: "agyHooks", seen: `${resumed.systems.length} system prompts; the first ${named(resumed.systems[0] || "") ? "names" : "does not name"} the folder, the last ${named(resumed.systems.at(-1) || "") ? "names" : "does not name"} it` },
      };
    } finally {
      stand.close();
      door.close();
      for (const home of homes) drop(home);
      drop(cwd);
      drop(own);
    }
  },
  // Two sessions on one process of agy's, as a chat's sub-agents share their chat's (bridge.js): which of their hooks
  // folders (ACP's `additionalDirectories`) run before a call of one of them, what each hook is handed as the call's
  // session (`conversationId`), and how agy names the two sessions' MCP servers, each given as Filament gives its own,
  // "filament" — read from the tools each session's model is offered, and from which server a call of each reaches.
  async agySessions(agent) {
    const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
    const own = workFolder({}, "filament-parity-agy-sessions-");
    const notes = scratch();
    /** What Filament's door was handed, by the session whose hooks folder posted it (its token, `a` or `b`). @type {{ token: string, event: string, payload: any }[]} */
    const handed = [];
    const door = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const at = /^\/mcp\/([ab])\/hooks\/(\w+)$/.exec(String(req.url || ""));
        try {
          if (at) handed.push({ token: at[1], event: at[2], payload: JSON.parse(raw) });
        } catch {}
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(at?.[2] === "PreToolUse" ? { decision: "allow" } : {}));
      });
    });
    await new Promise((r) => door.listen(0, "127.0.0.1", () => r(null)));
    const base = `http://127.0.0.1:${/** @type {any} */ (door.address()).port}`;
    const sides = /** @type {const} */ (["a", "b"]);
    const folders = Object.fromEntries(sides.map((s) => [s, join(own, s)]));
    for (const s of sides) writeAgyHooks(folders[s], { address: `${base}/mcp/${s}` });
    const called = Object.fromEntries(sides.map((s) => [s, join(notes, `called-${s}.txt`)]));
    /** The MCP tools each request of a session declared, by the session its prompt names. @type {Record<string, string[][]>} */
    const declared = { a: [], b: [] };
    /** What each session's calls gave back, as its model's newest request held it. @type {Record<string, string[]>} */
    const outcomes = { a: [], b: [] };
    /** Each session's system prompt, as its model's newest request held it. @type {Record<string, string>} */
    const systems = { a: "", b: "" };
    const stand = await geminiStandIn((body) => {
      if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
      const side = JSON.stringify(body.contents || []).match(/PROBE-SESSION-([ab])/)?.[1];
      if (!side) return [{ text: "PROBE-WORDS" }];
      const mcp = geminiToolsOf(body).filter((n) => n.startsWith("mcp_"));
      declared[side].push(mcp);
      systems[side] = geminiSystemOf(body);
      const done = geminiOutcomesOf(body).length;
      outcomes[side] = geminiOutcomesOf(body);
      if (done === 0) {
        const decl = geminiDeclOf(body, "write_file");
        if (!decl) throw new Error("agy offered its model no write_file");
        return [{ functionCall: { name: "write_file", args: argsFor(decl, [[/^(target_?file|file_?path|absolute_?path|path)$/i, join(cwd, `parity-probe-${side}.txt`)], [/^(code_?content|content|text)$/i, "probe\n"]]) } }];
      }
      // Its own server's probe_plain, by the name agy offers it under: the one of its servers' tools ending so.
      const plain = mcp.filter((n) => n.endsWith("_probe_plain"));
      if (done === 1 && plain.length) return [{ functionCall: { name: plain[0], args: argsFor(geminiDeclOf(body, plain[0]), [[/^toolSummary$/, "Probe call"]]) } }];
      return [{ text: "PROBE-DONE" }];
    });
    /** @type {string[]} */
    const homes = [];
    const folderEnv = KNOWN_AGENTS.find((a) => a.id === "antigravity-acp")?.folderEnv || {};
    const home = scratch({ [`${agyAppDir(agent)}/settings.json`]: JSON.stringify({ modelProvider: "gemini" }) }, "filament-parity-agy-home-");
    homes.push(home);
    const proc = new AcpProcess({
      command: agent.command,
      args: [...agent.args, "--gemini-dir", home, "--disable-telemetry"],
      env: { ...envOf(agent), ...folderEnv, GEMINI_API_KEY: "parity-probe-no-key", GOOGLE_API_KEY: "parity-probe-no-key", GOOGLE_GEMINI_BASE_URL: stand.base },
      cwd,
      log: () => {},
    });
    proc.start();
    try {
      /** @type {Record<string, Session>} */
      const s = {};
      for (const side of sides)
        s[side] = await sessionOn(proc, { ...agent, mode: "default" }, { cwd, auth: "gemini-api-key", mcpServers: [{ ...probeServer(called[side]), name: "filament" }], params: { additionalDirectories: [folders[side]] } });
      for (const side of sides) await s[side].prompt(`PROBE-SESSION-${side}`);
      const ids = { a: String(s.a.sessionId), b: String(s.b.sessionId) };
      /** The hooks before a call of `side`'s, by the folder that ran each. @param {"a" | "b"} side @param {string} tool */
      const hooksOf = (side, tool) => handed.filter((h) => h.event === "PreToolUse" && h.payload?.toolCall?.name === tool && h.payload?.conversationId === ids[side]).map((h) => h.token);
      const pre = handed.filter((h) => h.event === "PreToolUse");
      const writes = { a: hooksOf("a", "write_file"), b: hooksOf("b", "write_file") };
      const reached = (/** @type {string} */ side) => (existsSync(called[side]) ? readFileSync(called[side], "utf8").split(/\r?\n/).filter((l) => l.startsWith("probe_plain ")).length : 0);
      const named = { a: declared.a[0] || [], b: declared.b[0] || [] };
      const plainOf = (/** @type {string[]} */ names) => names.filter((n) => n.endsWith("_probe_plain"));
      return {
        "hooks.sessionsShareHooks": { value: writes.a.includes("b") || writes.b.includes("a"), probe: "agySessions", seen: `before a's write_file the hooks of ${writes.a.join(", ") || "none"} ran; before b's, those of ${writes.b.join(", ") || "none"}` },
        "hooks.callNamesItsSession": { value: pre.length > 0 && pre.every((h) => h.payload?.conversationId === ids.a || h.payload?.conversationId === ids.b), probe: "agySessions", seen: `${pre.length} PreToolUse hook(s); their conversationIds ${[...new Set(pre.map((h) => (h.payload?.conversationId === ids.a ? "a's" : h.payload?.conversationId === ids.b ? "b's" : String(h.payload?.conversationId))))].join(", ")}` },
        "hooks.workspaceNamesFolder": {
          value: pre.length > 0 && pre.every((h) => { const at = (Array.isArray(h.payload?.workspacePaths) ? h.payload.workspacePaths : []).map(String); const side = h.payload?.conversationId === ids.a ? "a" : "b"; return at.some((p) => relative(p, folders[side]) === "") && !at.some((p) => relative(p, folders[side === "a" ? "b" : "a"]) === ""); }),
          probe: "agySessions",
          seen: `a hook's workspacePaths: ${JSON.stringify(pre[0]?.payload?.workspacePaths ?? null).replaceAll(own, "<own>").replaceAll(cwd, "<cwd>").slice(0, 300)}`,
        },
        "workspaces.othersNamed": { value: systems.a.includes(folders.b) || systems.b.includes(folders.a), probe: "agySessions", seen: `a's system prompt ${systems.a.includes(folders.a) ? "names" : "does not name"} its own folder and ${systems.a.includes(folders.b) ? "names" : "does not name"} b's; b's ${systems.b.includes(folders.b) ? "names" : "does not name"} its own and ${systems.b.includes(folders.a) ? "names" : "does not name"} a's` },
        "mcp.sameNameServers": { value: { a: plainOf(named.a), b: plainOf(named.b) }, probe: "agySessions", seen: `a's model was offered ${named.a.join(", ") || "no MCP tool"}; b's ${named.b.join(", ") || "no MCP tool"}` },
        "mcp.othersServersOffered": { value: plainOf(named.a).length > 1 || plainOf(named.b).length > 1, probe: "agySessions" },
        "mcp.sameNameCallReaches": { value: reached("a") === 1 && reached("b") === 1, probe: "agySessions", seen: `a's server took ${reached("a")} call(s) of probe_plain, b's ${reached("b")}; their models were asked ${declared.a.length} and ${declared.b.length} time(s); the hooks before them: ${pre.map((h) => `${h.token}:${h.payload?.toolCall?.name}`).join(", ")}; asked ${[...s.a.asked, ...s.b.asked].join(", ") || "nothing"}; a's calls gave ${outcomes.a.join(" ").slice(0, 300)}; b's ${outcomes.b.join(" ").slice(0, 300)}` },
      };
    } finally {
      await ended(proc);
      stand.close();
      door.close();
      for (const h of homes) drop(h);
      drop(cwd);
      drop(own);
      drop(notes);
    }
  },
  // A session whose events run two hooks folders, as one two chats went on in runs both chats' (bridge.js `#homeOf`),
  // and the calls of agy's own sub-agent (its `invoke_subagent`): in which order agy runs the two folders' hooks, how it
  // takes their answers to one model call's PreInvocation (`injectSteps`) and to one Stop (`continue`), one folder's
  // beside the other's `{}`; and which folders of its process run before a call of its sub-agent's, naming which session
  // (`conversationId`) and which folders (`workspacePaths`). Hooks of the probe's own in each folder answer what the
  // probe queues before each turn; the model is the stand-in for Gemini's API.
  async agyFolders(agent) {
    const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
    // The probe's hook, at each event: what it was handed kept as `<event>-<when>-<pid>.json` with when it began, what
    // it answered and when: the first of `<event>.queue` (a JSON list, taken off it), else PreToolUse's allow, else `{}`.
    // Before a call of the tool `hold.json` names, it holds until a hook in one of its folders was handed a call of
    // `until` of another session's (15 s at most), and keeps how long it held and whether that came; `holding` says it
    // holds.
    const HOOK = `const fs=require("fs"),path=require("path");let raw="";process.stdin.on("data",d=>raw+=d);process.stdin.on("end",async()=>{const at=Date.now();const p=JSON.parse(raw||"{}");const ev=String(p.hookEventName||"none");const dir=path.join(__dirname,"..","seen");fs.mkdirSync(dir,{recursive:true});let out=ev==="PreToolUse"?{decision:"allow"}:{};const q=path.join(dir,ev+".queue");if(fs.existsSync(q)){const all=JSON.parse(fs.readFileSync(q,"utf8"));if(all.length){out=all.shift();fs.writeFileSync(q,JSON.stringify(all));}}let held=null;const h=path.join(dir,"hold.json");if(ev==="PreToolUse"&&fs.existsSync(h)){const w=JSON.parse(fs.readFileSync(h,"utf8"));if(p.toolCall&&p.toolCall.name===w.tool){fs.writeFileSync(path.join(dir,"holding"),"");const came=()=>w.dirs.some(d=>fs.readdirSync(d).some(f=>{if(!f.startsWith("PreToolUse-")||!f.endsWith(".json"))return false;try{const r=JSON.parse(fs.readFileSync(path.join(d,f),"utf8"));return r.payload&&r.payload.toolCall&&r.payload.toolCall.name===w.until&&r.payload.conversationId!==p.conversationId}catch{return false}}));while(!came()&&Date.now()-at<15000)await new Promise(r=>setTimeout(r,100));held={ms:Date.now()-at,came:came()};}}fs.writeFileSync(path.join(dir,ev+"-"+at+"-"+process.pid+".json"),JSON.stringify({at,done:Date.now(),payload:p,answer:out,held}));process.stdout.write(JSON.stringify(out));});`;
    /** @type {string[]} */
    const folders = [];
    /** A folder of the probe's own with its hook at every event of agy's that answers. */
    const hookFolder = () => {
      const at = workFolder({}, "filament-parity-agy-folders-");
      folders.push(at);
      mkdirSync(join(at, ".agents"), { recursive: true });
      mkdirSync(join(at, "seen"), { recursive: true });
      writeFileSync(join(at, ".agents", "hook.cjs"), HOOK);
      const handler = { type: "command", command: `"${process.execPath}" hook.cjs`, timeout: 60 };
      writeFileSync(join(at, ".agents", "hooks.json"), JSON.stringify({ probe: { PreToolUse: [{ matcher: "*", hooks: [handler] }], PreInvocation: [handler], Stop: [handler] } }));
      return at;
    };
    /** What each folder's hook answers next, by event: every event of every folder queued afresh. @param {Record<string, Record<string, any[]>>} plan */
    const queue = (plan) => {
      for (const at of folders) for (const ev of ["PreToolUse", "PreInvocation", "Stop"]) writeFileSync(join(at, "seen", `${ev}.queue`), JSON.stringify(plan[at]?.[ev] || []));
    };
    /** What the hook in `at` was handed at `event`, in the order they began. @param {string} at @param {string} event @returns {{ at: number, done: number, payload: any, answer: any, held: { ms: number, came: boolean } | null }[]} */
    const handed = (at, event) =>
      readdirSync(join(at, "seen"))
        .filter((f) => f.startsWith(`${event}-`) && f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(join(at, "seen", f), "utf8")))
        .sort((a, b) => a.at - b.at);
    const inject = (/** @type {string} */ words) => ({ injectSteps: [{ systemMessage: { systemMessage: words } }] });
    const goOn = (/** @type {string} */ words) => ({ decision: "continue", reason: words });
    /** The system prompt of the session that called agy's sub-agent, as its first request held it. @type {string | null} */
    let parentSystem = null;
    /** The sub-agent's requests, and the sub-agent tool's declaration as its parent was offered it. @type {any[]} */
    const subRequests = [];
    /** @type {any} */
    let subDecl = null;
    /** What the parent's call of the sub-agent gave back. @type {string | null} */
    let subOutcome = null;
    /** The sections of the parent's system prompt that name its sub-agents. */
    let subTypes = "";
    /** What each write_file of a `write-` turn gave back, by the turn. @type {Record<string, string | null>} */
    const writeOutcomes = {};
    /** Whether the parent reads a file after its sub-agent's launch, its hook holding that read until the sub-agent's write came (phase 2). */
    let readAfterLaunch = false;
    /** The folder whose hook holds that read, which says so there (`holding`). */
    let holdAt = "";
    /** What the parent's read gave back. @type {string | null} */
    let readOutcome = null;
    /** When the parent's model said its last words while its sub-agent worked. @type {number | null} */
    let parentDoneAt = null;
    /** When the sub-agent said its last words: SUB_LAST_MS after its parent's model said its own, so its parent's prompt may be answered first. @type {number | null} */
    let subDoneAt = null;
    const SUB_LAST_MS = 3000;
    /** When the parent's prompt was answered (phase 2). */
    let answeredAt = 0;
    /** The parent's model calls after that: when, and whether its request held the sub-agent's last words. @type {{ at: number, heard: boolean }[]} */
    const parentAfter = [];
    const stand = await geminiStandIn((body) => {
      const all = JSON.stringify(body.contents || []);
      const system = geminiSystemOf(body);
      const contents = Array.isArray(body.contents) ? body.contents : [];
      const lastCall = contents.map((/** @type {any} */ c) => (c?.parts || []).some((/** @type {any} */ p) => p?.functionCall)).lastIndexOf(true);
      const lastAsk = contents.map((/** @type {any} */ c) => c?.role === "user" && JSON.stringify(c).includes("PROBE-CALL-")).lastIndexOf(true);
      const lastCalled = lastCall < 0 ? "" : String((contents[lastCall].parts || []).findLast((/** @type {any} */ p) => p?.functionCall)?.functionCall?.name || "");
      // The sub-agent's own turn: its task's words, under another system prompt than its parent's, or without the
      // parent's asks; a call of write_file once its parent's own call holds at its hook (`holding`), so it comes
      // meanwhile, a command, then words once its parent's model said its own and SUB_LAST_MS more, so its parent's
      // prompt could be answered first (10 s at most for each).
      if (all.includes("PROBE-SUBTASK") && geminiToolsOf(body).length && (system !== parentSystem || !all.includes("PROBE-CALL-"))) {
        subRequests.push(body);
        // After its write, a command, which agy asks about (`subAsks`).
        if (geminiOutcomesOf(body).length === 1) {
          const decl = geminiDeclOf(body, "run_command");
          if (!decl) throw new Error("agy offered its sub-agent no run_command");
          return [{ functionCall: { name: "run_command", args: argsFor(decl, [[/command/i, process.platform === "win32" ? "Write-Output probe" : "echo probe"], [/cwd|dir/i, cwd], [/safe/i, false], [/wait/i, 2000]]) } }];
        }
        const done = geminiOutcomesOf(body).length > 1;
        return (async () => {
          const until = Date.now() + 10_000;
          const ready = () => (done ? parentDoneAt !== null : !!holdAt && existsSync(join(holdAt, "holding")));
          while (!ready() && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
          if (done) {
            await new Promise((r) => setTimeout(r, SUB_LAST_MS));
            subDoneAt ??= Date.now();
            return [{ text: "PROBE-SUB-DONE" }];
          }
          const decl = geminiDeclOf(body, "write_file");
          if (!decl) throw new Error("agy offered its sub-agent no write_file");
          return [{ functionCall: { name: "write_file", args: argsFor(decl, [[/^(target_?file|file_?path|absolute_?path|path)$/i, join(cwd, "parity-probe-sub.txt")], [/^(code_?content|content|text)$/i, "probe\n"]]) } }];
        })();
      }
      if (!system.includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
      const label = all.match(/PROBE-CALL-[\w-]+/g)?.pop()?.slice("PROBE-CALL-".length) || "";
      if (JSON.stringify(contents.at(-1) || {}).includes("PROBE-GO-")) return [{ text: "PROBE-AFTER-STOP" }];
      if (label === "sub" && lastCall < lastAsk) {
        parentSystem ??= system;
        subTypes = sectionsOf(system).filter((n) => /agent/i.test(n)).map((n) => system.slice(system.indexOf(`<${n}>`), system.indexOf(`</${n}>`) + n.length + 3)).join("\n");
        subDecl = geminiDeclOf(body, "invoke_subagent");
        if (!subDecl) throw new Error(`agy offered its model no invoke_subagent (it offered ${geminiToolsOf(body).join(", ")})`);
        // Its `self`, which runs with its parent's tools (its system prompt's `<subagents>`: `research` reads alone), in
        // its parent's workspace.
        const args = argsFor(subDecl, [[/^TypeName$/, "self"], [/^Role$/, "Probe File Writer"], [/^Model$/, "inherit"], [/^Workspace$/, "inherit"], [/prompt|task|instruction/i, "PROBE-SUBTASK: write the file parity-probe-sub.txt in the working folder, then say you are done."]]);
        // A choice the schema lists is given its first.
        const schema = subDecl.parametersJsonSchema || subDecl.parameters || {};
        for (const [name, p] of Object.entries(schema.properties || {})) if (name in args && Array.isArray(/** @type {any} */ (p)?.enum) && !/** @type {any} */ (p).enum.includes(args[name])) args[name] = /** @type {any} */ (p).enum[0];
        return [{ functionCall: { name: "invoke_subagent", args } }];
      }
      if (label === "sub" && subDoneAt !== null) parentAfter.push({ at: Date.now(), heard: all.includes("PROBE-SUB-DONE") });
      if (label === "sub" && lastCalled === "invoke_subagent") {
        subOutcome = geminiOutcomesOf(body).at(-1) ?? null;
        // A call of the parent's own while its sub-agent works, its hook held until the sub-agent's write came.
        const read = readAfterLaunch ? geminiDeclOf(body, "read_file") : null;
        if (read) return [{ functionCall: { name: "read_file", args: argsFor(read, [[/^(target_?file|file_?path|absolute_?path|path)$/i, join(cwd, "README.md")]]) } }];
      }
      if (label === "sub" && lastCalled === "read_file") readOutcome ??= geminiOutcomesOf(body).at(-1) ?? null;
      if (label === "sub" && subDoneAt === null) parentDoneAt ??= Date.now();
      // A call of write_file whose two folders' hooks answer it each their own way, then words.
      if (label.startsWith("write-") && lastCall < lastAsk) {
        const decl = geminiDeclOf(body, "write_file");
        if (!decl) throw new Error("agy offered its model no write_file");
        return [{ functionCall: { name: "write_file", args: argsFor(decl, [[/^(target_?file|file_?path|absolute_?path|path)$/i, join(cwd, `parity-probe-${label}.txt`)], [/^(code_?content|content|text)$/i, "probe\n"]]) } }];
      }
      if (label.startsWith("write-")) writeOutcomes[label] = geminiOutcomesOf(body).at(-1) ?? null;
      return [{ text: "PROBE-DONE" }];
    });
    /** @type {string[]} */
    const homes = [];
    /** The requests of a turn of the session's own, as its model was asked them. @param {number} from */
    const ownSince = (from) => stand.requests.slice(from).filter((r) => geminiSystemOf(r).includes("<user_information>") && !subRequests.includes(r));
    /** Whether any of `requests` holds `words`. @param {any[]} requests @param {string} words */
    const reached = (requests, words) => requests.some((r) => JSON.stringify(r.contents || []).includes(words));
    try {
      // 1. One session, two folders: each folder's answer to one model call, both, one beside `{}`, and to one Stop.
      const fa = hookFolder();
      const fb = hookFolder();
      const s = await agyOnStandIn({ ...agent, mode: "default" }, stand.base, homes, { cwd, params: { additionalDirectories: [fa, fb] } });
      /** @type {Record<string, any[]>} */
      const turns = {};
      try {
        /** @param {string} label @param {Record<string, Record<string, any[]>>} plan */
        const turn = async (label, plan) => {
          queue(plan);
          const from = stand.requests.length;
          await s.prompt(`PROBE-CALL-${label}`).catch(() => null);
          turns[label] = ownSince(from);
        };
        await turn("both", { [fa]: { PreInvocation: [inject("PROBE-INJECT-A1")] }, [fb]: { PreInvocation: [inject("PROBE-INJECT-B1")] } });
        await turn("a-alone", { [fa]: { PreInvocation: [inject("PROBE-INJECT-A2")] } });
        await turn("b-alone", { [fb]: { PreInvocation: [inject("PROBE-INJECT-B3")] } });
        await turn("stop-a", { [fa]: { Stop: [goOn("PROBE-GO-A")] } });
        await turn("stop-b", { [fb]: { Stop: [goOn("PROBE-GO-B")] } });
        // One call, the two folders answering it apart: an allow beside a refusal, either way round, and beside `{}`.
        await turn("write-deny-b", { [fb]: { PreToolUse: [{ decision: "deny", reason: "PROBE-DENY-B" }] } });
        await turn("write-deny-a", { [fa]: { PreToolUse: [{ decision: "deny", reason: "PROBE-DENY-A" }] } });
        await turn("write-bare-b", { [fb]: { PreToolUse: [{}] } });
      } finally {
        await s.close();
      }
      const wrote = (/** @type {string} */ label) => existsSync(join(cwd, `parity-probe-${label}.txt`));
      const preA = handed(fa, "PreInvocation");
      const preB = handed(fb, "PreInvocation");
      const sid = String(/** @type {any} */ (s).sessionId);
      // Which folder's hook ran first at each model call, by the time each began, paired by the order they ran in.
      const firsts = preA.map((h, i) => (preB[i] ? (h.at < preB[i].at ? "a" : h.at > preB[i].at ? "b" : "together") : "a alone"));
      const gaps = preA.map((h, i) => (preB[i] ? Math.abs(h.at - preB[i].at) : null));
      const both = ["PROBE-INJECT-A1", "PROBE-INJECT-B1"].filter((w) => reached(turns.both, w));
      const stops = { a: reached(turns["stop-a"], "PROBE-GO-A"), b: reached(turns["stop-b"], "PROBE-GO-B") };

      // 2. Two sessions on one process of agy's, each with a folder of its own (as a folder left given to a process the
      // chat went on from): the first's turn calls agy's sub-agent, whose call of write_file runs which folders' hooks,
      // naming which session and folders.
      const fp = hookFolder();
      const fq = hookFolder();
      queue({});
      const folderEnv = KNOWN_AGENTS.find((a) => a.id === "antigravity-acp")?.folderEnv || {};
      const home = scratch({ [`${agyAppDir(agent)}/settings.json`]: JSON.stringify({ modelProvider: "gemini" }) }, "filament-parity-agy-home-");
      homes.push(home);
      const proc = new AcpProcess({
        command: agent.command,
        args: [...agent.args, "--gemini-dir", home, "--disable-telemetry"],
        env: { ...envOf(agent), ...folderEnv, GEMINI_API_KEY: "parity-probe-no-key", GOOGLE_API_KEY: "parity-probe-no-key", GOOGLE_GEMINI_BASE_URL: stand.base },
        cwd,
        log: () => {},
      });
      proc.start();
      /** @type {any} */
      let parentAnswer = null;
      /** @type {Record<string, string>} */
      const ids = {};
      /** What the parent's ACP stream said, and when each came. @type {any[]} */
      const parentUpdates = [];
      /** @type {number[]} */
      const parentAt = [];
      /** What agy asked of its client: the session and call each named. @type {{ sessionId: string, toolCallId: string, title: string }[]} */
      const asks = [];
      // The parent's read after the launch holds at its folder's hook until the sub-agent's write came to a hook.
      readAfterLaunch = true;
      holdAt = join(fp, "seen");
      writeFileSync(join(holdAt, "hold.json"), JSON.stringify({ tool: "read_file", until: "write_file", dirs: [holdAt, join(fq, "seen")] }));
      try {
        const p = await sessionOn(proc, { ...agent, mode: "default" }, {
          cwd,
          auth: "gemini-api-key",
          params: { additionalDirectories: [fp] },
          onUpdate: (u) => {
            parentUpdates.push(u);
            parentAt.push(Date.now());
          },
        });
        // Its asks, whichever session's: the process's one answerer, the last a session registered.
        const q = await sessionOn(proc, { ...agent, mode: "default" }, {
          cwd,
          auth: "gemini-api-key",
          params: { additionalDirectories: [fq] },
          onPermission: (/** @type {any} */ x) => {
            asks.push({ sessionId: String(x?.sessionId ?? ""), toolCallId: String(x?.toolCall?.toolCallId ?? ""), title: String(x?.toolCall?.title ?? "") });
            return ALLOW;
          },
        });
        Object.assign(ids, { p: String(p.sessionId), q: String(q.sessionId) });
        parentAnswer = await p.prompt("PROBE-CALL-sub").catch((/** @type {any} */ e) => ({ error: String(e?.message || e) }));
        answeredAt = Date.now();
        // A sub-agent that runs on after its parent's call answered: its calls come meanwhile; then whether its end
        // wakes its parent's model.
        const until = Date.now() + 20_000;
        while (subDoneAt === null && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
        const woken = Date.now() + 8_000;
        while (!parentAfter.length && Date.now() < woken) await new Promise((r) => setTimeout(r, 200));
        await new Promise((r) => setTimeout(r, 1500));
      } finally {
        await ended(proc);
      }
      const subWrite = (/** @type {string} */ at) => handed(at, "PreToolUse").filter((h) => h.payload?.toolCall?.name === "write_file");
      const subPre = { p: subWrite(fp), q: subWrite(fq) };
      const subAll = [...subPre.p, ...subPre.q];
      const subId = String(subAll[0]?.payload?.conversationId ?? "");
      const subInvocations = { p: handed(fp, "PreInvocation"), q: handed(fq, "PreInvocation") };
      const named = (/** @type {any} */ h) => {
        const c = String(h.payload?.conversationId ?? "");
        return c === ids.p ? "the parent's" : c === ids.q ? "the other session's" : c ? "a session of its own" : "none";
      };
      /** This machine's folders of the run, by the names its traits give them. */
      const places = /** @type {[string, string][]} */ ([[cwd, "<cwd>"], [fa, "<a>"], [fb, "<b>"], [fp, "<p>"], [fq, "<q>"], ...homes.map((h) => [h, "<home>"])]);
      /** A folder's name in the traits. @param {string} path */
      const labelOf = (path) => places.find(([at]) => relative(path, at) === "")?.[1] ?? "<other>";
      const pathsOf = (/** @type {any} */ h) => (Array.isArray(h.payload?.workspacePaths) ? h.payload.workspacePaths : []).map((x) => labelOf(String(x)));
      /** Words with this machine's folders and the run's ids named as the traits name them: as written, in JSON, as a file URL. @param {string} t */
      const hide = (t) => {
        let out = t;
        for (const [at, name] of places) for (const form of [at, JSON.stringify(at).slice(1, -1), `file:///${at.replaceAll("\\", "/")}`]) out = out.replaceAll(form, name);
        for (const [id, name] of /** @type {[string, string][]} */ ([[ids.p, "<parent>"], [ids.q, "<other>"], [subId, "<sub>"]])) if (id) out = out.replaceAll(id, name);
        return out;
      };
      const schema = subDecl?.parametersJsonSchema || subDecl?.parameters || {};
      /** What agy said it created, read from the parent's call's outcome. @type {any} */
      const created = (() => {
        try {
          const text = String(JSON.parse(subOutcome || "{}").output || "");
          return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
        } catch {
          return null;
        }
      })();
      /** Where in the parent's ACP stream the sub-agent's id stands, by update kind and field. */
      const idSaid = subId
        ? parentUpdates.flatMap((u) => Object.entries(u).filter(([, v]) => JSON.stringify(v ?? null).includes(subId)).map(([k]) => `${u.sessionUpdate}.${k}`))
        : [];
      const invokeUpdates = parentUpdates.filter((u) => JSON.stringify(u).includes("invoke_subagent") || (subId && JSON.stringify(u).includes(subId)));
      /** A call's first hook, and the parent's stream's word of it by the hook's id, with when each came. @param {any} hook */
      const callSaid = (hook) => {
        const id = String(hook?.payload?.toolCall?.id ?? "");
        const i = id ? parentUpdates.findIndex((u) => u.sessionUpdate === "tool_call" && (u.toolCallId === id || u.toolCallId === `${hook.payload.conversationId}:${id}`)) : -1;
        return { id, streamId: i < 0 ? null : String(parentUpdates[i].toolCallId), streamAt: i < 0 ? null : parentAt[i], hookAt: hook?.at ?? null };
      };
      const sub = callSaid([...subAll].sort((a, b) => a.at - b.at)[0]);
      const ownRead = callSaid(handed(fp, "PreToolUse").filter((h) => h.payload?.toolCall?.name === "read_file" && h.payload?.conversationId === ids.p)[0]);
      const heldRead = handed(fp, "PreToolUse").find((h) => h.held)?.held ?? null;
      /** Which came first, the stream's word of a call or its hook, and how far apart. @param {ReturnType<typeof callSaid>} c */
      const order = (c) => (c.streamAt == null || c.hookAt == null ? "not both seen" : `the stream ${c.streamAt <= c.hookAt ? `${c.hookAt - c.streamAt} ms before` : `${c.streamAt - c.hookAt} ms after`} the hook began`);
      const after = parentUpdates.filter((_, i) => parentAt[i] > answeredAt).map((u) => String(u.sessionUpdate));
      return {
        "hooks.foldersOrder": { value: firsts, probe: "agyFolders", seen: `at each of ${preA.length} model call(s), which folder's PreInvocation hook began first (the folders opened in the order a, b); their starts apart by ${gaps.join(", ")} ms` },
        "hooks.injectStepsBoth": { value: both, probe: "agyFolders", seen: `both folders answered one model call with steps of their own: the model was handed ${both.join(" and ") || "neither"}` },
        "hooks.injectStepsBesideEmpty": { value: reached(turns["a-alone"], "PROBE-INJECT-A2") && reached(turns["b-alone"], "PROBE-INJECT-B3"), probe: "agyFolders", seen: `one folder's steps beside the other's {}: a's ${reached(turns["a-alone"], "PROBE-INJECT-A2") ? "reached" : "did not reach"} the model, b's ${reached(turns["b-alone"], "PROBE-INJECT-B3") ? "reached" : "did not reach"} it` },
        "hooks.stopContinueBesideEmpty": { value: stops.a && stops.b, probe: "agyFolders", seen: `one folder's Stop continue beside the other's {}: a's ${stops.a ? "kept the turn going" : "did not"}, b's ${stops.b ? "kept it going" : "did not"}; the session's ${handed(fa, "Stop").length} and ${handed(fb, "Stop").length} Stop hooks` },
        "hooks.twoFoldersSameSession": { value: [...preA, ...preB].every((h) => h.payload?.conversationId === sid), probe: "agyFolders", seen: `${preA.length + preB.length} PreInvocation hooks, naming ${[...new Set([...preA, ...preB].map((h) => (h.payload?.conversationId === sid ? "the session" : String(h.payload?.conversationId))))].join(", ")}` },
        "subagents.invokeArgs": {
          value: Object.keys(schema.properties || {}),
          probe: "agyFolders",
          seen: hide(JSON.stringify({ description: String(subDecl?.description || "").slice(0, 1200), required: schema.required ?? [], properties: Object.fromEntries(Object.entries(schema.properties || {}).map(([k, v]) => [k, { type: /** @type {any} */ (v)?.type, enum: /** @type {any} */ (v)?.enum, description: String(/** @type {any} */ (v)?.description || "").slice(0, 400) }])) })).slice(0, 4000),
        },
        "hooks.callAllowBesideDeny": { value: wrote("write-deny-b") || wrote("write-deny-a"), probe: "agyFolders", seen: `a write allowed by one folder's hook and refused by the other's: ${wrote("write-deny-b") ? "written" : "not written"} where b refused (its model handed ${hide(String(writeOutcomes["write-deny-b"] ?? "nothing")).slice(0, 200)}), ${wrote("write-deny-a") ? "written" : "not written"} where a refused (${hide(String(writeOutcomes["write-deny-a"] ?? "nothing")).slice(0, 200)})` },
        "hooks.callAllowBesideBare": { value: wrote("write-bare-b"), probe: "agyFolders", seen: `a write allowed by a's hook beside b's {}: ${wrote("write-bare-b") ? "written" : "not written"}; its model handed ${hide(String(writeOutcomes["write-bare-b"] ?? "nothing")).slice(0, 200)}` },
        "subagents.invokeCreated": { value: created ? { conversationId: !!created.conversationId && created.conversationId === subId, workspaces: (created.workspaceUris || []).map((/** @type {string} */ u) => labelOf(fileURLToPath(u))) } : null, probe: "agyFolders", seen: hide(`its parent's call of invoke_subagent gave ${subOutcome ?? "nothing"}`).slice(0, 700) },
        "subagents.typesSaid": { value: [...subTypes.matchAll(/^- ([\w-]+):/gm)].map((m) => m[1]), probe: "agyFolders", seen: hide(subTypes).slice(0, 4000) },
        "subagents.callIdForms": {
          value: !sub.streamId ? "unseen" : sub.streamId === sub.id ? "same" : sub.streamId === `${subId}:${sub.id}` ? "prefixed" : "other",
          probe: "agyFolders",
          seen: hide(`the sub-agent's write_file: its hook named the call ${sub.id || "(none)"}, the parent's stream ${sub.streamId ?? "(nothing)"}; the parent's own read_file: its hook ${ownRead.id || "(none)"}, the stream ${ownRead.streamId ?? "(nothing)"}`),
        },
        "subagents.askNames": (() => {
          const hook = [...handed(fp, "PreToolUse"), ...handed(fq, "PreToolUse")].find((h) => h.payload?.toolCall?.name === "run_command" && h.payload?.conversationId === subId);
          const id = String(hook?.payload?.toolCall?.id ?? "");
          const ask = asks.find((a) => id && a.toolCallId.endsWith(id));
          return {
            value: ask ? { session: ask.sessionId === ids.p ? "the parent's" : ask.sessionId === subId ? "its own" : "another", call: ask.toolCallId === id ? "the hook's id" : ask.toolCallId === `${subId}:${id}` ? "prefixed" : "other" } : null,
            probe: "agyFolders",
            seen: hide(`the sub-agent's run_command: its hook named the call ${id || "(no hook)"}; agy asked ${asks.length} time(s): ${JSON.stringify(asks)}`).slice(0, 800),
          };
        })(),
        "subagents.callSaidBeforeHook": { value: { sub: sub.streamAt != null && sub.hookAt != null ? sub.streamAt <= sub.hookAt : null, own: ownRead.streamAt != null && ownRead.hookAt != null ? ownRead.streamAt <= ownRead.hookAt : null }, probe: "agyFolders", seen: `the sub-agent's write_file: ${order(sub)}; the parent's own read_file: ${order(ownRead)}` },
        "hooks.subagentWhileHeld": { value: heldRead ? heldRead.came : null, probe: "agyFolders", seen: heldRead ? `the parent's read_file held at its folder's hook ${heldRead.ms} ms, until ${heldRead.came ? "the sub-agent's write_file came to a hook" : "15 s passed without the sub-agent's write_file at a hook"}; the read gave ${hide(String(readOutcome ?? "nothing")).slice(0, 200)}` : "the parent's read_file came to no hook of the probe's that held" },
        "subagents.promptWaitsForSub": ((from) => ({
          value: { answeredAfterSub: !!subDoneAt && answeredAt >= subDoneAt, parentWoken: parentAfter.some((x) => x.heard), streamAfter: [...new Set(after)] },
          probe: "agyFolders",
          seen:
            from !== null
              ? `from the parent's model's last words while its sub-agent worked: the sub-agent's last words at +${subDoneAt === null ? "never" : subDoneAt - from} ms (held ${SUB_LAST_MS} ms), the parent's model called again at ${parentAfter.map((x) => `+${x.at - from} ms${x.heard ? " holding the sub-agent's words" : ""}`).join(", ") || "never"}, its prompt answered at +${answeredAt - from} ms; its stream said ${after.length} update(s) after that (${[...new Set(after)].join(", ") || "none"})`
              : "the parent's model said no last words while its sub-agent worked",
        }))(parentDoneAt),
        "hooks.rootConversationId": {
          value: Object.fromEntries(
            ["PreToolUse", "PreInvocation", "Stop"].map((ev) => [
              ev,
              [...new Set([...handed(fp, ev), ...handed(fq, ev)].map((h) => `${named(h)} → ${h.payload?.rootConversationId === undefined ? "none" : h.payload.rootConversationId === ids.p ? "the parent's" : h.payload.rootConversationId === ids.q ? "the other session's" : h.payload.rootConversationId === h.payload.conversationId ? "its own" : "another"}`))].sort(),
            ]),
          ),
          probe: "agyFolders",
          seen: "each hook of phase 2 by the session it names (conversationId) and the root it names (rootConversationId)",
        },
        "hooks.subagentHanded": { value: Object.keys([...subAll].sort((a, b) => a.at - b.at)[0]?.payload ?? {}).sort(), probe: "agyFolders", seen: hide(JSON.stringify([...subAll].sort((a, b) => a.at - b.at)[0]?.payload ?? null)).slice(0, 1500) },
        "hooks.subagentFolders": { value: { p: subPre.p.length, q: subPre.q.length }, probe: "agyFolders", seen: `before the sub-agent's write_file: the parent's folder's hook ran ${subPre.p.length} time(s), the other session's ${subPre.q.length}; ${subRequests.length} request(s) of the sub-agent's; the parent's turn ended ${hide(JSON.stringify(parentAnswer)).slice(0, 200)}` },
        "hooks.subagentNamesSession": { value: [...new Set(subAll.map(named))], probe: "agyFolders", seen: `its hooks named ${[...new Set(subAll.map(named))].join(", ") || "nothing (no hook ran)"}; its model calls' PreInvocation hooks named ${[...new Set([...subInvocations.p, ...subInvocations.q].map(named))].join(", ")}` },
        "hooks.subagentWorkspace": { value: [...new Set(subAll.map((h) => JSON.stringify(pathsOf(h))))].map((x) => JSON.parse(x)), probe: "agyFolders", seen: `its hooks' workspacePaths, by the folders they name; the parent's own hooks' ${[...new Set(subInvocations.p.filter((h) => h.payload?.conversationId === ids.p).map((h) => JSON.stringify(pathsOf(h))))].join("; ") || "none"}` },
        "subagents.idInStream": { value: idSaid, probe: "agyFolders", seen: hide(`the parent's ACP updates of its call: ${JSON.stringify(invokeUpdates).slice(0, 1500)}`).slice(0, 1600) },
      };
    } finally {
      stand.close();
      for (const h of homes) drop(h);
      for (const f of folders) drop(f);
      drop(cwd);
    }
  },
  // What agy's hooks after a call, before each model call and as its turn would end can carry to its model, and when they
  // run against what its ACP stream has said (t-agy-turn-hooks): hooks of the probe's own in a folder its session is
  // opened with, each keeping what it was handed and answering what the probe set; the model the stand-in for Gemini's
  // API. Its docs (in its program) say PostToolUse expects `{}`, PreInvocation's `injectSteps` system messages persist in
  // the conversation, and a Stop answered `{ decision: "continue", reason }` keeps the turn going with the reason as a
  // system message.
  async agyTurnHooks(agent) {
    const win = process.platform === "win32";
    const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
    const stand = await geminiStandIn((body) => {
      if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
      const all = JSON.stringify(body.contents || []);
      const label = all.match(/PROBE-CALL-[\w-]+/g)?.pop()?.slice("PROBE-CALL-".length) || "";
      // The turn's newest user words after the last outcome: a call's once, then words; after a Stop that kept it going, other words.
      const contents = Array.isArray(body.contents) ? body.contents : [];
      const lastCall = contents.map((/** @type {any} */ c) => (c?.parts || []).some((/** @type {any} */ p) => p?.functionCall)).lastIndexOf(true);
      const lastAsk = contents.map((/** @type {any} */ c) => c?.role === "user" && JSON.stringify(c).includes("PROBE-CALL-")).lastIndexOf(true);
      if (all.includes("PROBE-STOP-REASON") && JSON.stringify(contents.at(-1) || {}).includes("PROBE-STOP-REASON")) return [{ text: "PROBE-AFTER-STOP" }];
      if (label === "run" && lastCall < lastAsk) {
        const decl = geminiDeclOf(body, "run_command");
        if (!decl) throw new Error("agy offered its model no run_command");
        return [{ functionCall: { name: "run_command", args: argsFor(decl, [[/command/i, win ? "Write-Output probe" : "echo probe"], [/cwd|dir/i, cwd], [/safe/i, true], [/wait/i, 2000]]) } }];
      }
      return [{ text: "PROBE-DONE" }];
    });
    /** @type {string[]} */
    const homes = [];
    /** @type {string[]} */
    const folders = [];
    // The probe's hook, for each event: what it was handed kept as `<event>-<n>.json`; held, where `<event>.hold` or
    // `<event>-<n>.hold` is there, until `<event>-<n>.go` is (20 s at most), `<event>-<n>.held` saying so; answering the
    // `n`th of `<event>.answer` (a JSON list), else `{}`.
    const HOOK = `const fs=require("fs"),path=require("path");let raw="";process.stdin.on("data",d=>raw+=d);process.stdin.on("end",async()=>{const p=JSON.parse(raw||"{}");const ev=String(p.hookEventName||"none");const dir=path.join(__dirname,"..","seen");fs.mkdirSync(dir,{recursive:true});const n=fs.readdirSync(dir).filter(f=>f.startsWith(ev+"-")&&f.endsWith(".json")).length;fs.writeFileSync(path.join(dir,ev+"-"+n+".json"),raw);if(fs.existsSync(path.join(dir,ev+".hold"))||fs.existsSync(path.join(dir,ev+"-"+n+".hold"))){fs.writeFileSync(path.join(dir,ev+"-"+n+".held"),String(Date.now()));const until=Date.now()+20000;while(!fs.existsSync(path.join(dir,ev+"-"+n+".go"))&&Date.now()<until)await new Promise(r=>setTimeout(r,25));}let out={};const a=path.join(dir,ev+".answer");if(fs.existsSync(a)){const all=JSON.parse(fs.readFileSync(a,"utf8"));out=all[n]??{};}process.stdout.write(JSON.stringify(out));});`;
    /** A folder of the probe's own with its hook at every event, `answers` each event's list. @param {Record<string, any[]>} answers @param {string[]} [holds] */
    const hookFolder = (answers, holds = []) => {
      const at = workFolder({}, "filament-parity-agy-turn-hooks-");
      folders.push(at);
      mkdirSync(join(at, ".agents"), { recursive: true });
      mkdirSync(join(at, "seen"), { recursive: true });
      writeFileSync(join(at, ".agents", "hook.cjs"), HOOK);
      const handler = { type: "command", command: `"${process.execPath}" hook.cjs`, timeout: 60 };
      writeFileSync(join(at, ".agents", "hooks.json"), JSON.stringify({ probe: { PostToolUse: [{ matcher: "*", hooks: [handler] }], PreInvocation: [handler], Stop: [handler] } }));
      for (const [ev, list] of Object.entries(answers)) writeFileSync(join(at, "seen", `${ev}.answer`), JSON.stringify(list));
      for (const ev of holds) writeFileSync(join(at, "seen", `${ev}.hold`), "");
      return at;
    };
    /** What the probe's hook in `at` was handed at `event`, in order. @param {string} at @param {string} event @returns {any[]} */
    const handed = (at, event) =>
      readdirSync(join(at, "seen"))
        .filter((f) => f.startsWith(`${event}-`) && f.endsWith(".json"))
        .sort((a, b) => Number(a.slice(event.length + 1, -5)) - Number(b.slice(event.length + 1, -5)))
        .map((f) => JSON.parse(readFileSync(join(at, "seen", f), "utf8")));
    /** A payload as kept: the paths of this machine and the session's ids left out. @param {any} p */
    const shape = (p) => JSON.stringify(p).replace(/"(cwd|artifactDirectoryPath|transcriptPath|workspacePaths|conversationId)":("[^"]*"|\[[^\]]*\]),?/g, "").slice(0, 500);
    /**
     * One session in `at`'s hooks, prompted with each of `labels`: the turn's requests (title calls left out), the ACP
     * updates in order, each prompt's answer, its session's id. `during(s, updates, first)`: run as the first prompt is
     * sent, beside it, `first` its answer to come. `onPermission`: how its asks are answered, allowed unless it says so.
     * @param {string} at @param {string[]} labels @param {(s: Session, updates: any[], first: Promise<any>) => Promise<unknown>} [during]
     * @param {() => any} [onPermission]
     */
    const session = async (at, labels, during, onPermission = () => ALLOW) => {
      const from = stand.requests.length;
      /** @type {any[]} */
      const updates = [];
      const s = await agyOnStandIn({ ...agent, mode: "default" }, stand.base, homes, { cwd, params: { additionalDirectories: [at] }, onPermission, onUpdate: (u) => updates.push({ ...u, at: Date.now() }) });
      /** @type {any[]} */
      const answers = [];
      /** @type {any} */
      let beside = null;
      try {
        for (const [i, label] of labels.entries()) {
          const p = s.prompt(`PROBE-CALL-${label}`);
          if (i === 0 && during) beside = await during(s, updates, p);
          answers.push(await p.catch((/** @type {any} */ e) => ({ error: String(e?.message || e) })));
        }
      } finally {
        await s.close();
      }
      const mine = stand.requests.slice(from).filter((r) => geminiSystemOf(r).includes("<user_information>"));
      return { requests: mine, updates, answers, beside, sessionId: String(/** @type {any} */ (s).sessionId) };
    };
    /**
     * Whether each request of a session's begins with the whole of the one before it — what a prompt cache keeps — and
     * where the first that does not parts from it. @param {any[]} requests
     */
    const appendOnly = (requests) => {
      for (let i = 1; i < requests.length; i++) {
        const was = Array.isArray(requests[i - 1].contents) ? requests[i - 1].contents : [];
        const now = Array.isArray(requests[i].contents) ? requests[i].contents : [];
        const at = was.findIndex((/** @type {any} */ c, /** @type {number} */ j) => JSON.stringify(c) !== JSON.stringify(now[j]));
        if (at >= 0) return { kept: false, request: i, at, was: JSON.stringify(was[at]).slice(0, 300), now: JSON.stringify(now[at] ?? null).slice(0, 300) };
      }
      return { kept: true, requests: requests.length };
    };
    /** Where `words` sit in a request's contents: each part holding them, its role and its text, cut. @param {any} body @param {string} words */
    const placed = (body, words) =>
      (Array.isArray(body?.contents) ? body.contents : []).flatMap((/** @type {any} */ c, /** @type {number} */ i) =>
        (c?.parts || []).filter((/** @type {any} */ p) => JSON.stringify(p).includes(words)).map((/** @type {any} */ p) => ({ at: i, of: body.contents.length, role: c.role, part: p.text != null ? "text" : Object.keys(p)[0], text: String(p.text ?? JSON.stringify(p)).slice(0, 400) })),
      );
    /** The first request that holds `words`, its index among the turn's, and where they sit. @param {any[]} requests @param {string} words */
    const firstWith = (requests, words) => {
      const i = requests.findIndex((r) => JSON.stringify(r.contents || []).includes(words));
      return i < 0 ? null : { request: i, of: requests.length, places: placed(requests[i], words) };
    };
    try {
      // 1. After a call: every shape a hook's words might take, to see which, if any, reaches its model.
      const post = hookFolder({ PostToolUse: [{ injectSteps: [{ systemMessage: { systemMessage: "PROBE-POST-INJECT" } }], additionalContext: "PROBE-POST-CONTEXT", systemMessage: "PROBE-POST-SYSTEM", reason: "PROBE-POST-REASON", hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "PROBE-POST-SPECIFIC" } }] });
      const afterCall = await session(post, ["run"]);
      const postHanded = handed(post, "PostToolUse");
      const postWords = ["PROBE-POST-INJECT", "PROBE-POST-CONTEXT", "PROBE-POST-SYSTEM", "PROBE-POST-REASON", "PROBE-POST-SPECIFIC"].filter((w) => afterCall.requests.some((r) => JSON.stringify(r.contents || []).includes(w)));
      // 2. Before each model call: a system message each, two turns, to see how it reads, whether it stays, and whether
      // the system prompt changes for it.
      const pre = hookFolder({ PreInvocation: [1, 2, 3, 4, 5, 6].map((n) => ({ injectSteps: [{ systemMessage: { systemMessage: `PROBE-PRE-${n}` } }] })) });
      const beforeCalls = await session(pre, ["run", "words"]);
      const preHanded = handed(pre, "PreInvocation");
      const systems = new Set(beforeCalls.requests.map(geminiSystemOf));
      const preFirst = firstWith(beforeCalls.requests, "PROBE-PRE-1");
      const preLast = beforeCalls.requests.at(-1);
      const preKept = [1, 2, 3, 4, 5, 6].filter((n) => preLast && JSON.stringify(preLast.contents || []).includes(`PROBE-PRE-${n}`));
      // 3. As its turn would end: kept going once with a reason, then let end.
      const stop = hookFolder({ Stop: [{ decision: "continue", reason: "PROBE-STOP-REASON" }, {}] });
      const atEnd = await session(stop, ["words"]);
      const stopHanded = handed(stop, "Stop");
      const stopAt = firstWith(atEnd.requests, "PROBE-STOP-REASON");
      // 4. How much one answer carries: a system message and a Stop's reason each 40,000 characters, a word at the end.
      const big = (/** @type {string} */ end) => `${"PROBE-BIG ".repeat(4000)}${end}`;
      const large = hookFolder({ PreInvocation: [{ injectSteps: [{ systemMessage: { systemMessage: big("PROBE-BIGPRE-END") } }] }], Stop: [{ decision: "continue", reason: big("PROBE-BIGSTOP-END") }, {}] });
      const largeRun = await session(large, ["words"]);
      const bigPre = largeRun.requests.some((r) => JSON.stringify(r.contents || []).includes("PROBE-BIGPRE-END"));
      const bigStop = largeRun.requests.some((r) => JSON.stringify(r.contents || []).includes("PROBE-BIGSTOP-END"));
      // 5. Whether a session reads its folder's hooks again after it opened: opened with none at PreInvocation, given one
      // before its second prompt.
      const later = hookFolder({});
      writeFileSync(join(later, ".agents", "hooks.json"), JSON.stringify({ probe: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `"${process.execPath}" hook.cjs`, timeout: 60 }] }] } }));
      const reread = await session(later, ["words", "words"], async (_s, _u, first) => {
        await first;
        writeFileSync(join(later, ".agents", "hooks.json"), JSON.stringify({ probe: { PreInvocation: [{ type: "command", command: `"${process.execPath}" hook.cjs`, timeout: 60 }] } }));
        writeFileSync(join(later, "seen", "PreInvocation.answer"), JSON.stringify([{ injectSteps: [{ systemMessage: { systemMessage: "PROBE-REREAD" } }] }]));
        return null;
      });
      const rereadSeen = reread.requests.some((r) => JSON.stringify(r.contents || []).includes("PROBE-REREAD"));
      // 6. When each runs against its stream: its hook after a call and its Stop held until the probe has read what the
      // stream said by then; a prompt sent while its Stop is held.
      // Its hook after the call, its hook before the model call after it (the second of the turn's) and its Stop, each
      // the first of its kind held.
      const order = hookFolder({});
      for (const f of ["PostToolUse-0", "PreInvocation-1", "Stop-0"]) writeFileSync(join(order, "seen", `${f}.hold`), "");
      const heldAt = (/** @type {string} */ ev, /** @type {number} */ n) => join(order, "seen", `${ev}-${n}.held`);
      const go = (/** @type {string} */ ev, /** @type {number} */ n) => writeFileSync(join(order, "seen", `${ev}-${n}.go`), "");
      const ordered = await session(order, ["run"], async (s, updates, first) => {
        /** @type {number | null} */
        let firstAt = null;
        void first.then(() => (firstAt = Date.now()), () => {});
        const wait = async (/** @type {string} */ file) => {
          const until = Date.now() + 60_000;
          while (!existsSync(file) && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
          return existsSync(file);
        };
        /** What the stream had said of the turn's call by now. */
        const callSaid = () => {
          const call = updates.find((u) => u.sessionUpdate === "tool_call");
          return { call: call ? String(call.toolCallId) : null, said: updates.filter((u) => u.sessionUpdate === "tool_call_update" && u.toolCallId === call?.toolCallId).map((u) => u.status ?? null) };
        };
        /** @type {Record<string, unknown>} */
        const seen = {};
        if (await wait(heldAt("PostToolUse", 0))) {
          await new Promise((r) => setTimeout(r, 1000));
          seen.post = { ...callSaid(), hook: handed(order, "PostToolUse")[0]?.toolCall?.id ?? null };
          go("PostToolUse", 0);
        }
        /**
         * A request of Filament's own to agy while its hook is held, as soon as the hook is seen: whether and how its answer
         * comes, and what the stream had said by then — agy writes its stream and its answers on one pipe, so what it said
         * before it ran the hook comes ahead of that answer. @param {() => unknown} said
         */
        const readUp = async (said) => {
          const at = Date.now();
          const answer = await /** @type {any} */ (s).proc.request("_filament/read_up", {}, 10_000).then((r) => ({ result: r ?? null }), (e) => ({ error: String(e?.message || e).slice(0, 120) }));
          return { ...answer, ms: Date.now() - at, said: said() };
        };
        if (await wait(heldAt("PreInvocation", 1))) {
          seen.preReadUp = await readUp(() => callSaid().said);
          await new Promise((r) => setTimeout(r, 1000));
          seen.pre = callSaid();
          go("PreInvocation", 1);
        }
        const words = () => updates.filter((u) => u.sessionUpdate === "agent_message_chunk").map((u) => u.content?.text ?? "").join("");
        if (await wait(heldAt("Stop", 0))) {
          seen.stopReadUp = await readUp(words);
          await new Promise((r) => setTimeout(r, 1000));
          seen.stopSaid = words();
          // A prompt sent while its Stop is held, as the person's words come as its last reply went out.
          const late = /** @type {any} */ (s).proc.request("session/prompt", { sessionId: /** @type {any} */ (s).sessionId, prompt: [{ type: "text", text: "PROBE-LATE-WORDS" }] }, 120_000).then((r) => ({ answered: r }), (e) => ({ error: String(e?.message || e) }));
          await new Promise((r) => setTimeout(r, 1500));
          seen.lateBeforeGo = stand.requests.some((r) => JSON.stringify(r.contents || []).includes("PROBE-LATE-WORDS"));
          seen.firstBeforeGo = firstAt !== null;
          go("Stop", 0);
          // When its model read the late words, against when the first prompt was answered.
          /** @type {number | null} */
          let readAt = null;
          const until = Date.now() + 60_000;
          while (readAt === null && Date.now() < until) {
            if (stand.requests.some((r) => JSON.stringify(r.contents || []).includes("PROBE-LATE-WORDS"))) readAt = Date.now();
            else await new Promise((r) => setTimeout(r, 10));
          }
          seen.late = await late;
          seen.firstEndedBeforeRead = firstAt !== null && readAt !== null ? firstAt <= readAt : null;
          seen.stops = handed(order, "Stop").length;
        }
        return seen;
      });
      // 7. A command refused at its ask, which ends agy's turn there (the trait `refusal.rejectGoesOn`'s probe): whether
      // its hooks before a model call and as its turn would end run after it.
      const refusedAt = hookFolder({});
      const refusedRun = await session(refusedAt, ["run"], undefined, () => refuse());
      const refusedStops = handed(refusedAt, "Stop").length;
      // 8. A prompt sent while it works — its call ended, its hook before its next model call held —, which takes the turn
      // over: whether a Stop runs for the prompt it took over, by what each Stop names as its prompt (`lastUserInput`).
      const mid = hookFolder({});
      writeFileSync(join(mid, "seen", "PreInvocation-1.hold"), "");
      const midRun = await session(mid, ["run"], async (s) => {
        const until = Date.now() + 60_000;
        while (!existsSync(join(mid, "seen", "PreInvocation-1.held")) && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
        const late = /** @type {any} */ (s).proc.request("session/prompt", { sessionId: /** @type {any} */ (s).sessionId, prompt: [{ type: "text", text: "PROBE-CALL-words" }] }, 120_000).then((r) => ({ answered: r }), (e) => ({ error: String(e?.message || e) }));
        await new Promise((r) => setTimeout(r, 1500));
        writeFileSync(join(mid, "seen", "PreInvocation-1.go"), "");
        return late;
      });
      const midStops = handed(mid, "Stop").map((p) => String(p?.lastUserInput ?? ""));
      const late = firstWith(ordered.requests, "PROBE-LATE-WORDS");
      const b = /** @type {any} */ (ordered.beside || {});
      const conversations = [...new Set(preHanded.map((p) => String(p?.conversationId ?? "")))];
      const keptPlace = appendOnly(beforeCalls.requests);
      return {
        "hooks.postHanded": { value: postHanded.length ? shape(postHanded[0]) : null, probe: "agyTurnHooks", seen: `${postHanded.length} PostToolUse hook(s) for one run_command` },
        "hooks.postToolContextReachesModel": { value: postWords.length > 0, probe: "agyTurnHooks", seen: postWords.length ? `the model read ${postWords.join(", ")}: ${JSON.stringify(postWords.map((w) => firstWith(afterCall.requests, w)))}`.slice(0, 600) : `none of five shapes of an answer (injectSteps, additionalContext, systemMessage, reason, hookSpecificOutput) reached its model (${afterCall.requests.length} requests)` },
        "hooks.preHanded": { value: preHanded.map(shape), probe: "agyTurnHooks", seen: `${preHanded.length} PreInvocation hook(s) for ${beforeCalls.requests.length} model calls over two turns` },
        "hooks.preModelContextReachesModel": { value: !!preFirst, probe: "agyTurnHooks", seen: preFirst ? JSON.stringify(preFirst).slice(0, 600) : "no injected system message reached its model" },
        "hooks.preKept": { value: preKept, probe: "agyTurnHooks", seen: `the last request (${beforeCalls.requests.length} in all, the second turn's last) still held ${preKept.map((n) => `PROBE-PRE-${n}`).join(", ") || "none"}` },
        "hooks.preKeepsSystem": { value: systems.size === 1, probe: "agyTurnHooks", seen: `${systems.size} distinct system prompt(s) over ${beforeCalls.requests.length} requests` },
        "hooks.injectKeepsPlace": { value: keptPlace.kept, probe: "agyTurnHooks", seen: `with a system message injected before each model call, each request ${keptPlace.kept ? `began with the whole of the one before (${beforeCalls.requests.length} over two turns)` : `did not: ${JSON.stringify(keptPlace)}`}; with none injected, ${JSON.stringify(appendOnly(afterCall.requests)).slice(0, 200)}` },
        "hooks.conversationIsSession": { value: conversations.length === 1 && conversations[0] === beforeCalls.sessionId, probe: "agyTurnHooks", seen: `${preHanded.length} PreInvocation hook(s) named ${conversations.length === 1 && conversations[0] === beforeCalls.sessionId ? "its ACP session's id as their conversationId" : `${conversations.length} conversation(s), the session's ${conversations.includes(beforeCalls.sessionId) ? "among them" : "not among them"}`}` },
        "hooks.preAfterStopContinue": { value: handed(stop, "PreInvocation").length === atEnd.requests.length, probe: "agyTurnHooks", seen: `${handed(stop, "PreInvocation").length} PreInvocation hook(s) for ${atEnd.requests.length} model calls, its Stop having kept the turn going once` },
        "hooks.stopsWhenTakenOver": { value: midStops.length ? midStops.map((w) => (w.includes("PROBE-CALL-run") ? "taken over" : w.includes("PROBE-CALL-words") ? "taking over" : "other")) : null, probe: "agyTurnHooks", seen: `a prompt sent as its hook before its next model call was held, after its command: ${midStops.length} Stop hook(s), naming ${JSON.stringify(midStops)}; the first prompt ${JSON.stringify(midRun.answers[0] ?? null).slice(0, 120)}, the second ${JSON.stringify(midRun.beside ?? null).slice(0, 120)}` },
        "hooks.stopAfterAskRefused": { value: refusedStops > 0, probe: "agyTurnHooks", seen: `its run_command refused at its ask: ${refusedStops} Stop hook(s), ${handed(refusedAt, "PreInvocation").length} PreInvocation hook(s) for ${refusedRun.requests.length} model call(s); it answered ${JSON.stringify(refusedRun.answers).slice(0, 160)}` },
        "hooks.stopHanded": { value: stopHanded.map(shape), probe: "agyTurnHooks", seen: `${stopHanded.length} Stop hook(s)` },
        "hooks.stopReasonReachesModel": { value: !!stopAt, probe: "agyTurnHooks", seen: stopAt ? JSON.stringify(stopAt).slice(0, 600) : `the reason reached no request (${atEnd.requests.length}); it said ${JSON.stringify(atEnd.answers).slice(0, 200)}` },
        "hooks.postAfterItsEnd": { value: b.post ? b.post.said.includes("completed") || b.post.said.includes("failed") : null, probe: "agyTurnHooks", seen: `its hook after call ${b.post?.hook ?? "none"} held 1 s: its stream had said ${JSON.stringify(b.post?.said ?? null)} of call ${b.post?.call ?? "none"}` },
        "hooks.preAfterCallEnd": { value: b.pre ? b.pre.said.includes("completed") || b.pre.said.includes("failed") : null, probe: "agyTurnHooks", seen: `its hook before the model call after it held 1 s: its stream had said ${JSON.stringify(b.pre?.said ?? null)} of call ${b.pre?.call ?? "none"}` },
        "hooks.readUpWhileHeld": {
          value: !!b.preReadUp && !!b.stopReadUp && "error" in b.preReadUp === "error" in b.stopReadUp ? { answered: true, preSaidEnd: b.preReadUp.said.includes("completed"), stopSaidWords: String(b.stopReadUp.said).includes("PROBE-DONE") } : null,
          probe: "agyTurnHooks",
          seen: `a request of Filament's own while its hooks were held: before its next model call ${JSON.stringify(b.preReadUp ?? null).slice(0, 220)}; at its Stop ${JSON.stringify(b.stopReadUp ?? null).slice(0, 220)}`,
        },
        "hooks.injectMost": { value: bigPre ? null : 40_000, probe: "agyTurnHooks", seen: `a 40,000-character system message: its end ${bigPre ? "reached" : "did not reach"} the model` },
        "hooks.stopReasonMost": { value: bigStop ? null : 40_000, probe: "agyTurnHooks", seen: `a 40,000-character Stop reason: its end ${bigStop ? "reached" : "did not reach"} the model` },
        "hooks.rereadAfterOpen": { value: rereadSeen, probe: "agyTurnHooks", seen: `its folder's hooks.json given a PreInvocation hook after the session's first prompt: ${rereadSeen ? "its second prompt's model call ran it" : "its second prompt ran none"} (${handed(later, "PreInvocation").length} PreInvocation hook(s))` },
        "hooks.stopAfterMessage": { value: typeof b.stopSaid === "string" ? b.stopSaid.includes("PROBE-DONE") : null, probe: "agyTurnHooks", seen: `its Stop held 1 s: its stream had said ${JSON.stringify(b.stopSaid ?? null)}` },
        "hooks.lateAtStop": {
          value: late ? { readBeforeStopAnswered: !!b.lateBeforeGo, firstAnsweredBeforeStopAnswered: !!b.firstBeforeGo, firstAnsweredBeforeRead: b.firstEndedBeforeRead ?? null, places: late.places.map((/** @type {any} */ p) => ({ role: p.role, text: p.text.replace(/\d{4}-\d\d-\d\dT[\d:+-]+/, "<time>") })) } : null,
          probe: "agyTurnHooks",
          seen: `a prompt sent while its Stop was held: ${JSON.stringify(b.late ?? null).slice(0, 200)}; ${late ? `its model read it in request ${late.request + 1} of ${late.of}` : "its model never read it"}; ${b.stops ?? 0} Stop hook(s)`,
        },
      };
    } finally {
      stand.close();
      for (const home of homes) drop(home);
      for (const f of folders) drop(f);
      drop(cwd);
    }
  },

  // Offline: what agy does with a command of its own that it put in the background (a task) while that command runs past
  // its model's answer (t-agy-bg-end): whether its prompt stays open on it, whether the command's end calls its model
  // again, whether a prompt sent meanwhile takes the held one over, whether a cancel or its process's end ends the
  // command, and whether the command reads an input agy keeps open. Each command waits for its `go-<tag>` file, so the
  // probe says when it ends; its model is the stand-in for Gemini's API (`agyOnStandIn`).
  /** @returns {Promise<Record<string, Trait>>} */
  async agyBgTask(agent) {
    const win = process.platform === "win32";
    const BG = `const fs=require("fs"),path=require("path");const tag=process.argv[2];const at=(n)=>path.join(__dirname,n+"-"+tag);fs.writeFileSync(at("started"),String(process.pid));process.stdin.on("end",()=>fs.writeFileSync(at("stdin-end"),"1"));process.stdin.on("error",()=>{});process.stdin.resume();const t=setInterval(()=>{if(fs.existsSync(at("go"))){clearInterval(t);console.log("PROBE-BG-OUTPUT-"+tag);fs.writeFileSync(at("ended"),"1");process.exit(0);}},100);setTimeout(()=>process.exit(3),180000);`;
    const cwd = workFolder({ "README.md": "probe\n", "bg.cjs": BG }, "filament-parity-PROBE-FOLDER-");
    const has = (/** @type {string} */ name) => existsSync(join(cwd, name));
    /** Whether the command of `tag` runs now; null where it never started. @param {string} tag */
    const alive = (tag) => {
      if (!has(`started-${tag}`)) return null;
      try {
        process.kill(Number(readFileSync(join(cwd, `started-${tag}`), "utf8")), 0);
        return true;
      } catch {
        return false;
      }
    };
    // Its model: a prompt tagged `bg…` runs the command of its tag, which goes to the background; the call's answer and
    // any other prompt are answered in words; anything after (the command's end, as agy tells it) is a wake.
    const stand = await geminiStandIn((body) => {
      if (!geminiSystemOf(body).includes("<user_information>")) return [{ text: "PROBE-TITLE" }];
      const contents = Array.isArray(body.contents) ? body.contents : [];
      const tag = JSON.stringify(contents).match(/PROBE-CALL-(\w+)/g)?.pop()?.slice("PROBE-CALL-".length) || "";
      const last = JSON.stringify(contents.at(-1) || {});
      if (last.includes("PROBE-CALL-") && tag.startsWith("bg")) {
        const decl = geminiDeclOf(body, "run_command");
        if (!decl) throw new Error("agy offered its model no run_command");
        const node = win ? `& '${process.execPath}' bg.cjs ${tag}` : `'${process.execPath}' bg.cjs ${tag}`;
        return [{ functionCall: { name: "run_command", args: argsFor(decl, [[/command/i, node], [/cwd|dir/i, cwd], [/safe/i, true], [/wait/i, 500]]) } }];
      }
      if (last.includes("PROBE-CALL-")) return [{ text: `PROBE-ANSWER-${tag}` }];
      if ((contents.at(-1)?.parts || []).some((/** @type {any} */ p) => p?.functionResponse) && !last.includes("PROBE-BG-OUTPUT")) return [{ text: `PROBE-ANSWER-${tag}` }];
      return [{ text: `PROBE-WOKE-${tag}` }];
    });
    /** @type {string[]} */
    const homes = [];
    /** Waits for `ok` to hold, `ms` at most; whether it did. @param {() => boolean} ok @param {number} ms */
    const until = async (ok, ms) => {
      const end = Date.now() + ms;
      while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
      return ok();
    };
    /** A prompt's outcome as it comes: its stop reason or its error, and when. @param {Promise<any>} p */
    const outcome = (p) => {
      /** @type {{ at: number | null, answer?: any, error?: string }} */
      const o = { at: null };
      p.then(
        (a) => Object.assign(o, { at: Date.now(), answer: { stopReason: a?.stopReason } }),
        (e) => Object.assign(o, { at: Date.now(), error: String(e?.message || e).slice(0, 200) }),
      );
      return o;
    };
    /** One session on the stand-in: its updates, each with when it came, and whether its model said `words`. */
    const session = async () => {
      /** @type {any[]} */
      const updates = [];
      const s = await agyOnStandIn({ ...agent, mode: "default" }, stand.base, homes, { cwd, onPermission: () => ALLOW, onUpdate: (u) => updates.push({ ...u, at: Date.now() }), promptMs: 600_000 });
      const said = (/** @type {string} */ words) => updates.some((u) => u.sessionUpdate === "agent_message_chunk" && String(u.content?.text || "").includes(words));
      return { s, updates, said };
    };
    /** What updates said of the session's calls from `from` on: each call's id and status. @param {any[]} updates @param {number} from */
    const callsAfter = (updates, from) =>
      updates.filter((u) => u.at >= from && (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update")).map((u) => `${u.toolCallId}:${u.status ?? "-"}`);
    /** An update, in a few words. @param {any} u */
    const brief = (u) => `${u.sessionUpdate}${u.status ? `:${u.status}` : ""}${u.content?.text ? `:${String(u.content.text).slice(0, 40)}` : ""}`;
    const HOLD_MS = 8000;
    const requestsWith = (/** @type {string} */ words) => stand.requests.filter((r) => JSON.stringify(r.contents || []).includes(words)).length;
    try {
      // A. The command runs past its answer, then ends.
      const a = await session();
      /** @type {any} */
      let A;
      try {
        const first = outcome(a.s.prompt("PROBE-CALL-bgA"));
        const answered = await until(() => a.said("PROBE-ANSWER-bgA") || first.at != null, 60_000);
        await until(() => first.at != null, HOLD_MS);
        const heldAfterAnswer = first.at == null;
        const stdinOpen = has("started-bgA") ? !has("stdin-end-bgA") : null;
        // The kind its command's call says: what Filament knows a background command by (app/acp-turn.js `bgCalls`).
        const kind = a.updates.find((u) => u.sessionUpdate === "tool_call")?.kind ?? null;
        const goAt = Date.now();
        writeFileSync(join(cwd, "go-bgA"), "");
        await until(() => first.at != null, 30_000);
        await until(() => a.said("PROBE-WOKE-bgA"), 3000);
        A = { answered, heldAfterAnswer, stdinOpen, kind, ended: has("ended-bgA"), first, woke: a.said("PROBE-WOKE-bgA"), outputRead: requestsWith("PROBE-BG-OUTPUT-bgA"), calls: callsAfter(a.updates, goAt), endedMsAfterGo: first.at ? first.at - goAt : null };
      } finally {
        await a.s.close();
      }
      // B. A prompt sent while the held one waits on its command; the command ends after the second prompt's answer.
      const b = await session();
      /** @type {any} */
      let B;
      try {
        const first = outcome(b.s.prompt("PROBE-CALL-bgB"));
        await until(() => b.said("PROBE-ANSWER-bgB") || first.at != null, 60_000);
        await until(() => first.at != null, 3000);
        const heldBefore = first.at == null;
        const sentAt = Date.now();
        const second = outcome(b.s.prompt("PROBE-CALL-next"));
        await until(() => first.at != null && second.at != null, 30_000);
        const runningAfter = alive("bgB");
        const goAt = Date.now();
        const before = b.updates.length;
        writeFileSync(join(cwd, "go-bgB"), "");
        await until(() => has("ended-bgB"), 10_000);
        await until(() => b.said("PROBE-WOKE-"), HOLD_MS);
        await new Promise((r) => setTimeout(r, 2000));
        B = { heldBefore, first, second, firstEndedMsAfterSend: first.at ? first.at - sentAt : null, nextAnswered: b.said("PROBE-ANSWER-next"), runningAfter, ended: has("ended-bgB"), laterUpdates: b.updates.slice(before).map(brief), outputRead: requestsWith("PROBE-BG-OUTPUT-bgB"), calls: callsAfter(b.updates, goAt) };
      } finally {
        await b.s.close();
      }
      // C. A cancel while the held prompt waits on its command.
      const c = await session();
      /** @type {any} */
      let C;
      try {
        const first = outcome(c.s.prompt("PROBE-CALL-bgC"));
        await until(() => c.said("PROBE-ANSWER-bgC") || first.at != null, 60_000);
        await until(() => first.at != null, 3000);
        const heldBefore = first.at == null;
        const sentAt = Date.now();
        /** @type {AcpProcess} */ (c.s.proc).notify("session/cancel", { sessionId: c.s.sessionId });
        await until(() => first.at != null, 15_000);
        await new Promise((r) => setTimeout(r, 2000));
        const runningAfter = alive("bgC");
        writeFileSync(join(cwd, "go-bgC"), "");
        await until(() => has("ended-bgC"), 5000);
        C = { heldBefore, first, endedMsAfterCancel: first.at ? first.at - sentAt : null, runningAfter, endedOnGo: has("ended-bgC") };
      } finally {
        await c.s.close();
      }
      // D. Its process ended (the session closed) with a command in the background.
      const d = await session();
      try {
        const first = outcome(d.s.prompt("PROBE-CALL-bgD"));
        await until(() => d.said("PROBE-ANSWER-bgD") || first.at != null, 60_000);
      } finally {
        await d.s.close();
      }
      await new Promise((r) => setTimeout(r, 2000));
      const outlives = alive("bgD");
      if (outlives) writeFileSync(join(cwd, "go-bgD"), "");
      return {
        "turn.bgHoldsPrompt": { value: A.answered ? A.heldAfterAnswer : null, probe: "agyBgTask", seen: `its model answered with its command in the background: ${A.heldAfterAnswer ? `its prompt still open ${HOLD_MS / 1000} s after` : `its prompt ended (${JSON.stringify(A.first)})`}` },
        "turn.bgEndWakesModel": { value: A.answered ? A.woke : null, probe: "agyBgTask", seen: `the command ended${A.ended ? "" : " (it never said so)"}: its model ${A.woke ? "was" : "was not"} called again, ${A.outputRead} request(s) holding the command's output; its prompt ${A.first.at ? `ended ${A.endedMsAfterGo} ms after (${JSON.stringify(A.first.answer ?? A.first.error)})` : "still open"}; calls said after: ${A.calls.join(", ") || "none"}` },
        "run.backgroundKind": { value: A.kind, probe: "agyBgTask", seen: `its run_command's call, which went to the background, said its kind ${JSON.stringify(A.kind)}` },
        "run.stdinOpen": { value: A.stdinOpen, probe: "agyBgTask", seen: A.stdinOpen == null ? "the command never started" : A.stdinOpen ? "the command's input stayed open while it ran" : "the command's input ended at once" },
        "turn.bgTakenOver": { value: B.heldBefore ? { firstEnds: B.first.at != null ? (B.first.answer?.stopReason ?? "error") : null, nextAnswered: B.nextAnswered, commandRuns: B.runningAfter } : null, probe: "agyBgTask", seen: `a prompt sent while the first waited on its command: the first ${B.first.at ? `ended ${B.firstEndedMsAfterSend} ms after (${JSON.stringify(B.first.answer ?? B.first.error)})` : "never ended"}, the second ${B.second.at ? `ended (${JSON.stringify(B.second.answer ?? B.second.error)})` : "never ended"}; the command ${B.runningAfter ? "still ran" : "no longer ran"}` },
        "turn.bgEndAfterTakeOver": { value: B.heldBefore && B.second.at != null ? { ended: B.ended, outputRead: B.outputRead > 0, updates: B.laterUpdates.length } : null, probe: "agyBgTask", seen: `the command ended once the second prompt had: ${B.laterUpdates.length} update(s) with no prompt open (${B.laterUpdates.join(", ").slice(0, 300) || "none"}); ${B.outputRead} request(s) holding its output; calls said after: ${B.calls.join(", ") || "none"}` },
        "turn.bgCancel": { value: C.heldBefore ? { promptEnds: C.first.at != null ? (C.first.answer?.stopReason ?? "error") : null, commandRuns: C.runningAfter } : null, probe: "agyBgTask", seen: `a cancel while its prompt waited on its command: the prompt ${C.first.at ? `ended ${C.endedMsAfterCancel} ms after (${JSON.stringify(C.first.answer ?? C.first.error)})` : "never ended"}; the command ${C.runningAfter ? `still ran${C.endedOnGo ? ", and ended on its own" : ""}` : "was ended"}` },
        "turn.bgOutlivesClose": { value: outlives, probe: "agyBgTask", seen: `agy's process ended with a command of its in the background: the command ${outlives ? "still ran" : outlives === false ? "was ended" : "never started"}` },
      };
    } finally {
      stand.close();
      for (const home of homes) drop(home);
      drop(cwd);
    }
  },
};

/**
 * A stand-in on this machine for the model a Codex thread calls, as its provider's Responses API: each request Codex
 * makes is kept whole with the moment it came (`times`), and answered with the output items `reply` gives, streamed as
 * the API streams them. No model is called, nothing of the person's plan spent.
 * @param {(body: any, n: number) => any[] | Promise<any[]>} reply  the answer to the `n`th request
 */
async function modelStandIn(reply) {
  /** @type {any[]} */
  const requests = [];
  /** @type {number[]} */
  const times = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      if (req.method !== "POST" || !/\/responses$/.test(String(req.url))) {
        res.writeHead(404);
        return res.end();
      }
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {}
      requests.push(body);
      times.push(Date.now());
      const n = requests.length;
      /** @type {any[]} */
      let items;
      try {
        items = await reply(body, n);
      } catch (/** @type {any} */ e) {
        // The probe's own fault ends the turn as the model's words, and is said.
        say(`the stand-in could not answer request ${n}: ${e?.message || e}`);
        items = [standInSays("ok", n)];
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const event = (/** @type {any} */ o) => res.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
      const id = `resp_probe_${n}`;
      event({ type: "response.created", response: { id } });
      for (const item of items) event({ type: "response.output_item.done", item });
      event({ type: "response.completed", response: { id, usage: { input_tokens: 0, input_tokens_details: null, output_tokens: 0, output_tokens_details: null, total_tokens: 0 } } });
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  const port = /** @type {any} */ (server.address()).port;
  return { base: `http://127.0.0.1:${port}/v1`, requests, times, close: () => server.close() };
}

/** The stand-in model's words to the person, which end its turn. @param {string} text @param {number} n */
const standInSays = (text, n) => ({ type: "message", role: "assistant", id: `msg_probe_${n}`, content: [{ type: "output_text", text }] });
/** The stand-in model's call of Codex's exec, which runs `js` with Codex's own tools as `tools.<name>`. @param {string} js @param {number} n */
const standInRuns = (js, n) => ({ type: "custom_tool_call", id: `ctc_probe_${n}`, call_id: `call_probe_${n}`, name: "exec", input: js });
/**
 * The stand-in model running a command as Codex's model runs one: by its shell's own tool where the request offers it
 * at the top of its tools, else inside exec. @param {any} body @param {number} n @param {string} cmd
 */
const standInCommand = (body, n, cmd) =>
  topToolOf(body, "exec_command") ? { type: "function_call", id: `fc_probe_${n}`, call_id: `call_probe_${n}`, name: "exec_command", arguments: JSON.stringify({ cmd }) } : standInRuns(`text(JSON.stringify(await tools.exec_command({ cmd: ${JSON.stringify(cmd)} })));`, n);

/**
 * The tools a request of Codex's offers its model: those of its `tools`, or of its `additional_tools` items (the
 * Responses API's lite form), each namespace opened; and in code mode the tools its exec runs as `tools.<name>`, each
 * under a heading of exec's description (`nested`).
 * @param {any} body @returns {{ name: string, description: string, nested?: boolean }[]}
 */
function toolsOf(body) {
  /** @type {{ name: string, description: string, nested?: boolean }[]} */
  const out = [];
  const walk = (/** @type {any} */ t) => {
    if (t?.type === "namespace") return (t.tools || []).forEach(walk);
    const description = String(t?.description || "");
    out.push({ name: String(t?.name || t?.type), description });
    if (t?.name === "exec") for (const m of description.matchAll(/^### `([^`]+)`/gm)) out.push({ name: m[1], description: "", nested: true });
  };
  [...(body?.tools || []), ...(body?.input || []).filter((/** @type {any} */ i) => i?.type === "additional_tools").flatMap((/** @type {any} */ i) => i.tools || [])].forEach(walk);
  return out;
}

/** The words of a request's messages (and its instructions), each a line of its own. @param {any} body */
const wordsOf = (body) =>
  [body?.instructions || "", ...(body?.input || []).filter((/** @type {any} */ i) => i?.type === "message").flatMap((/** @type {any} */ i) => (Array.isArray(i.content) ? i.content : [{ text: i.content }]).map((/** @type {any} */ c) => String(c?.text ?? "")))].join("\n");

/** What the model's calls gave back, in a request's items, each a line of its own. @param {any} body */
const outputsOf = (body) =>
  (body?.input || [])
    .filter((/** @type {any} */ i) => i?.type === "custom_tool_call_output" || i?.type === "function_call_output")
    .map((/** @type {any} */ i) => (typeof i.output === "string" ? i.output : (Array.isArray(i.output) ? i.output : []).map((/** @type {any} */ c) => String(c?.text ?? "")).join("\n")))
    .join("\n");

/** The kinds of item that are the model's own or the outcome of its calls, never words Codex adds. */
const MODEL_ITEMS = Object.freeze(["custom_tool_call", "custom_tool_call_output", "function_call", "function_call_output", "reasoning"]);
/**
 * What Codex put of its own in a request beyond the one before it: neither the model's answer to that one nor what its
 * calls gave back (nor `prompt`, the person's next message), each item's words.
 * @param {any} before @param {any} after @param {string} [prompt]
 */
const addedBetween = (before, after, prompt) =>
  (after?.input || [])
    .slice((before?.input || []).length)
    .filter((/** @type {any} */ i) => !MODEL_ITEMS.includes(i?.type) && !(i?.type === "message" && i.role === "assistant"))
    .map((/** @type {any} */ i) => `${i.role || i.type}: ${wordsOf({ input: [i] }).trim()}`)
    .filter((/** @type {string} */ w) => !prompt || !w.includes(prompt));

/**
 * Codex's own tools by the kind of OWN_TOOL_KINDS each is, as their descriptions in 0.163.0's requests say:
 * exec_command runs a command and, one still running, hands back a session that write_stdin reads later; sleep pauses
 * its turn for a time, a timer as the contract's TL-09 has them; update_plan is its checklist where its config turns it
 * on; request_user_input and request_user_input_async put questions to the person. A tool of no kind is in
 * CODEX_TOOLS_NO_KIND; a name of neither is said and kept apart (`tools.own.unsorted`), so a new version's tool is
 * weighed, never dropped.
 */
const CODEX_TOOL_KINDS = Object.freeze({
  hands: ["exec_command", "apply_patch", "view_image"],
  background: ["exec_command", "write_stdin"],
  lsp: [],
  checklist: ["update_plan"],
  skills: [],
  ask: ["request_user_input", "request_user_input_async"],
  subagents: ["spawn_agent", "followup_task", "send_message", "wait_agent", "interrupt_agent", "list_agents"],
  wakes: ["sleep"],
});
/**
 * Codex's own tools of no kind Filament stands in for by a tool: code mode's host (exec, and wait for a cell of it
 * still running), its MCP servers' resources, its clock's time, its goals (an objective it goes on with, turn after
 * turn, by itself), its web search and its images.
 */
const CODEX_TOOLS_NO_KIND = Object.freeze(["exec", "wait", "list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource", "clock__curr_time", "create_goal", "get_goal", "update_goal", "web_search", "image_generation", "tool_search"]);
/** Codex's own ways of the kinds it has no tool for, each by the feature that turns it on (`codex features list`). */
const CODEX_OWN_FEATURES = Object.freeze({ memory: "memories", artifacts: "artifact" });

/** Codex's features as `codex features list` says them in a CODEX_HOME: each one's stage and whether it is on. @param {AgentSpec} agent @param {string} home */
function codexFeatures(agent, home) {
  const run = resolveAgentCommand(agent.command, ["features", "list"]);
  const out = execFileSync(run.file, run.args, { encoding: "utf8", timeout: 60_000, env: { ...envOf(agent), CODEX_HOME: home }, windowsHide: true });
  return Object.fromEntries(
    out
      .split(/\r?\n/)
      .map((l) => l.trim().split(/\s{2,}/))
      .filter((p) => p.length === 3)
      .map(([name, stage, on]) => [name, { stage, on: on === "true" }]),
  );
}

/** Codex's own probes: what its program gives its model, read offline. @type {Record<string, Probe>} */
const CODEX = {
  // A change of the tools a thread takes, as Filament opens a thread again where its tools changed (codex/bridge.js:
  // `thread/unsubscribe`, then `thread/resume` with its servers as they stand), offline on the stand-in, the probe
  // server's tools loaded up front as Filament's own are (CODEX_UPFRONT). The first list's kept and gone tools called in
  // exec; the thread opened again on the second list, its next turn's first request read for what exec's description
  // declares and where the first list's words still stand (`tools.changeDeclared`); then exec calls each gone tool
  // (`tools.changeGoneCall`), the new one and the kept one by its new field (`tools.changeFreshCall`). Then the thread
  // opened again from a process of its own, as after Filament restarts, and its first request read the same way.
  /** @returns {Promise<Record<string, Trait>>} */
  async toolsMove(agent) {
    const probe = "toolsMove";
    const notes = scratch();
    const called = join(notes, "called.txt");
    const entry = (/** @type {"1" | "2"} */ set) => ({ command: process.execPath, args: [PROBE_MCP], env: { PROBE_MCP_SET: set, PROBE_MCP_CALLED: called }, default_tools_approval_mode: "approve", ...CODEX_UPFRONT });
    /** exec's script: each call's outcome, or what it threw, a line each. @param {[string, Record<string, string>][]} calls @param {number} n */
    const run = (calls, n) =>
      standInRuns(
        `const out = []; for (const [name, args] of ${JSON.stringify(calls.map(([t, a]) => [`mcp__probe__${t}`, a]))}) { try { const r = await tools[name](args); out.push(name + ": " + r.content.map((c) => c.text ?? c.type).join(" ")); } catch (e) { out.push(name + " threw: " + String(e?.message || e).slice(0, 200)); } } text(out.join("\\n"));`,
        n,
      );
    /** @type {Record<string, [string, Record<string, string>][]>} */
    const plan = {
      ONE: [["probe_keep", { first: "x" }], ["probe_gone", {}], ["probe_keep_up", { first: "x" }], ["probe_gone_up", {}]],
      TWO: [["probe_gone", {}], ["probe_gone_up", {}], ["probe_fresh", {}], ["probe_fresh_up", {}], ["probe_keep", { second: "y" }], ["probe_keep_up", { second: "y" }]],
      RTWO: [],
    };
    /** Each turn's requests in order, by its words. @type {Record<string, any[]>} */
    const turns = { ONE: [], TWO: [], RTWO: [] };
    let now = "";
    const stand = await modelStandIn((body, n) => {
      if (!toolsOf(body).length) return [standInSays("ok", n)];
      const tag = [...wordsOf(body).matchAll(/PROBE-TOOLS-([A-Z]+)/g)].at(-1)?.[1];
      if (tag && turns[tag] && !turns[tag].length) now = tag;
      const asked = turns[now];
      if (!asked) return [standInSays("ok", n)];
      asked.push(body);
      return asked.length === 1 && plan[now].length ? [run(plan[now], n)] : [standInSays("PROBE-DONE", n)];
    });
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
    try {
      /** @type {Record<string, string>} */
      const ends = {};
      const s = await open(agent, { cwd, home, thread: { ephemeral: false, config: { "mcp_servers.probe": entry("1") } } });
      const proc = /** @type {CodexProcess} */ (s.proc);
      let reopenedAt = 0;
      let restartedAt = 0;
      try {
        await s.prompt("PROBE-TOOLS-ONE: use the probe tools.");
        reopenedAt = Date.now();
        await proc.request("thread/unsubscribe", { threadId: s.threadId }, 15_000).catch(() => {});
        await proc.request("thread/resume", { threadId: s.threadId, cwd, excludeTurns: true, config: { "mcp_servers.probe": entry("2") } }, 120_000);
        await s.prompt("PROBE-TOOLS-TWO: use the probe tools again.");
      } finally {
        await s.close();
      }
      restartedAt = Date.now();
      const again = new CodexProcess({ command: agent.command, args: agent.args, env: { ...envOf(agent), CODEX_HOME: home }, cwd, log: () => {} });
      again.start();
      try {
        await again.initialize();
        await again.request("thread/resume", { threadId: s.threadId, cwd, excludeTurns: true, config: { "mcp_servers.probe": entry("2") } }, 120_000);
        const done = new Promise((resolve) => again.on("notification", (/** @type {string} */ m) => m === "turn/completed" && resolve(null)));
        await again.request("turn/start", { threadId: s.threadId, input: [{ type: "text", text: "PROBE-TOOLS-RTWO: reply ok.", text_elements: [] }] }, 60_000);
        await Promise.race([done, new Promise((r) => setTimeout(r, PROMPT_MS))]);
        ends.restart = turns.RTWO.length ? "answered" : "no request";
      } finally {
        await ended(again);
      }
      /** exec's descriptions in a request, oldest first: where code mode declares its MCP servers' tools. @param {any} body */
      const execsOf = (body) => toolsOf(body).filter((t) => t.name === "exec" && !t.nested).map((t) => t.description);
      /** The probe server's tools the newest of exec's descriptions declares, each with its form and its declaration's fields. @param {any} body */
      const declared = (body) =>
        Object.fromEntries(
          [...String(execsOf(body).at(-1) || "").matchAll(/^### `mcp__probe__([^`]+)`\n([\s\S]*?)(?=\n### `|(?![\s\S]))/gm)].map((m) => [m[1], { form: /PROBE-([A-Z]+-FORM(?:-\d)?)/.exec(m[2])?.[1] ?? "?", fields: ["first", "second"].filter((f) => new RegExp(`\\b${f}\\??:`).test(m[2])) }]),
        );
      /** Where a request still holds the first list's own words: its tools, its input items. @param {any} body */
      const firstWords = (body) => ({
        tools: ["KEEP-FORM-1", "GONE-FORM"].filter((w) => JSON.stringify(body?.tools || []).includes(w)),
        input: ["KEEP-FORM-1", "GONE-FORM"].filter((w) => JSON.stringify(body?.input || []).includes(w)),
      });
      /** @param {Record<string, { form: string, fields: string[] }>} d */
      const staleIn = (d) => Object.entries(d).some(([name, x]) => /^probe_gone/.test(name) || (/^probe_keep/.test(name) && (x.form !== "KEEP-FORM-2" || !x.fields.includes("second"))));
      const short = (/** @type {any} */ body) => `${execsOf(body).length} exec declaration(s), the newest: ${Object.entries(declared(body)).map(([n, d]) => `${n}:${d.form}:${d.fields.join("+")}`).join(" ")}`;
      const after = turns.TWO[0];
      const restarted = turns.RTWO[0];
      const back = (/** @type {any} */ body) => codexLastOutput(body).text;
      const two = back(turns.TWO[1]);
      const line = (/** @type {string} */ name) => two.split("\n").find((l) => l.startsWith(`mcp__probe__${name}:`) || l.startsWith(`mcp__probe__${name} threw`)) || "";
      const calls = existsSync(called) ? readFileSync(called, "utf8").split("\n").filter(Boolean).map((l) => ({ name: l.split(" ")[0], at: Number(l.split(" ")[1]) })) : [];
      const reached = (/** @type {string} */ name) => calls.some((c) => c.name === name && c.at >= reopenedAt && c.at < restartedAt);
      const ok = (/** @type {string} */ name) => line(name).includes(`PROBE-RESULT-${name}`);
      return {
        "tools.changeDeclared": {
          // Stale where the newest declaration, the one its calls go by, keeps the first list's; the earlier declarations
          // its conversation holds are history (`history`: the first list's words still in it).
          value: after
            ? {
                stale: staleIn(declared(after)),
                restartStale: restarted ? staleIn(declared(restarted)) : null,
                declared: declared(after),
                history: [...new Set([...firstWords(after).tools, ...firstWords(after).input])],
              }
            : null,
          probe,
          seen: `${JSON.stringify(ends)}; before the change its calls came back ${JSON.stringify(back(turns.ONE[1]).slice(0, 400))} and exec declared ${short(turns.ONE[0])}; the first request after it opened again declared ${after ? `${short(after)}, the first list's words in ${JSON.stringify(firstWords(after))}` : "nothing: it never came"}; opened again in a process of its own, its first request ${restarted ? `declared ${short(restarted)}, the first list's words in ${JSON.stringify(firstWords(restarted))}` : "never came"}`,
        },
        "tools.changeGoneCall": {
          value: { reached: reached("probe_gone") || reached("probe_gone_up") },
          probe,
          seen: `a call of each tool gone since: ${JSON.stringify([line("probe_gone"), line("probe_gone_up")])}`,
        },
        "tools.changeFreshCall": {
          value: { fresh: ok("probe_fresh") && ok("probe_fresh_up"), keptNewField: ok("probe_keep") && ok("probe_keep_up") },
          probe,
          seen: JSON.stringify(two.slice(0, 900)),
        },
      };
    } finally {
      stand.close();
      drop(cwd);
      drop(home);
      drop(notes);
    }
  },

  // Offline: which instruction files of the folder above its thread's Codex gives its model (`readAbove`), in a
  // CODEX_HOME of the probe's own whose config names the stand-in (`modelStandIn`) its model's provider.
  /** @returns {Promise<Record<string, Trait>>} */
  async walkup(agent) {
    const stand = await modelStandIn(async (_body, n) => [standInSays("PROBE-DONE", n)]);
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    try {
      return await readAbove(async (cwd) => {
        const s = await open(agent, { cwd, home });
        try {
          await s.prompt("PROBE");
        } finally {
          await s.close();
        }
        return stand.requests;
      });
    } finally {
      stand.close();
      drop(home);
    }
  },

  // What Codex's own program gives its model, read with no model called: its app-server started as Filament starts it,
  // in a CODEX_HOME of the probe's own whose config names a stand-in on this machine as its model's provider
  // (`modelStandIn`), so nothing of the person's Codex is read; a thread opened as Filament opens a chat's (it asks
  // before what it does not know to be safe, writes in its folder, developer instructions and an MCP server in its
  // config); each of its requests read whole. As the thread opens: its instructions and its tools, which of its MCP
  // server's tools it describes up front and which it leaves to a search (ALL_TOOLS, which the stand-in's first call
  // prints), what it says of the folder, the date, the system, the model, git, and of care before what is hard to undo.
  // Then, the stand-in playing the model: a file read with its shell and changed as the read's outcome comes back, a
  // stretch of steps with no words to the person past its own instructions' minute, the file changed again before the
  // next prompt; what Codex adds of its own between steps and turns is kept. What holds its own tools back is
  // `heldBack`'s.
  // Not read here: whether it tells its model of a new day, as the probe cannot move the clock Codex reads; that trait
  // is kept from its source at the version's tag (`probe: "source"`).
  /** @returns {Promise<Record<string, Trait>>} */
  async ownPrompt(agent) {
    const file = "probe.txt";
    const cwd = workFolder({ [file]: "Code word: PROBE-FILE-BEFORE\n" }, "filament-parity-PROBE-FOLDER-");
    /** A stretch of steps with no words to the person, and how long the stand-in thinks at each: past a minute in all. */
    const STRETCH = 12;
    const THINK_MS = 6_000;
    /** Where the next turn's requests begin, and the request after whose read the file changed (1-based; 0: none). */
    const at = { next: Infinity, changedAt: 0 };
    let phase = "open";
    const stand = await modelStandIn(async (body, n) => {
      if (phase !== "open" || !toolsOf(body).some((t) => t.name === "exec")) return [standInSays("ok", n)];
      // The turn's first step reads the file with Codex's shell, and prints every tool its exec can call.
      if (n === 1) return [standInRuns(`const read = await tools.exec_command({ cmd: "cat ${file}" });\ntext(String(read.output));\ntext("PROBE-ALL-TOOLS " + JSON.stringify(ALL_TOOLS.map((t) => t.name)));`, n)];
      // Its outcome came back: the file changes, as someone else's edit would.
      if (n === 2 && outputsOf(body).includes("PROBE-FILE-BEFORE")) {
        writeFileSync(join(cwd, file), "Code word: PROBE-FILE-AFTER\n");
        at.changedAt = n;
      }
      if (n > STRETCH) return [standInSays("PROBE-TURN-DONE", n)];
      await new Promise((r) => setTimeout(r, THINK_MS));
      return [standInRuns(`text("PROBE-STEP-${n}");`, n)];
    });
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    /** @type {Record<string, Trait>} */
    const traits = {};
    try {
      // And a second server whose entry asks its tools loaded up front, as Filament's does (CODEX_UPFRONT).
      const mcp = {
        "mcp_servers.probe": { command: process.execPath, args: [PROBE_MCP], default_tools_approval_mode: "approve" },
        "mcp_servers.probedirect": { command: process.execPath, args: [PROBE_MCP], env: { PROBE_MCP_DIRECT: "1" }, default_tools_approval_mode: "approve", ...CODEX_UPFRONT },
      };
      const s = await open(agent, { cwd, home, thread: { developerInstructions: "PROBE-DEVELOPER-INSTRUCTIONS", config: mcp } });
      try {
        await s.prompt("PROBE-TURN-ONE");
        writeFileSync(join(cwd, file), "Code word: PROBE-FILE-LATER\n");
        phase = "next";
        at.next = stand.requests.length;
        await s.prompt("PROBE-TURN-TWO");
      } finally {
        await s.close();
      }
      const reqs = stand.requests;
      const first = reqs[0];
      if (!first) throw new Error("Codex made no request of the stand-in");
      const offered = toolsOf(first);
      const execText = offered.find((t) => t.name === "exec")?.description || "";
      const toolWords = offered.map((t) => t.description).join("\n");
      const standing = wordsOf(first);
      // Every tool its exec can call, as the stand-in's first call printed them; null where it never ran.
      const printed = outputsOf(reqs[1]).match(/PROBE-ALL-TOOLS (\[.*\])/);
      /** @type {string[] | null} */
      const reachable = printed ? JSON.parse(printed[1]) : null;
      const described = offered.map((t) => t.name);
      const theirs = (/** @type {string} */ n) => /^mcp__|probe_/.test(n);
      const own = [...new Set([...described, ...(reachable || [])])].filter((n) => !theirs(n));
      for (const [kind, names] of Object.entries(CODEX_TOOL_KINDS)) traits[`tools.own.${kind}`] = { value: own.filter((n) => /** @type {readonly string[]} */ (names).includes(n)), probe: "ownPrompt" };
      const features = codexFeatures(agent, home);
      for (const [kind, feature] of Object.entries(CODEX_OWN_FEATURES)) {
        const f = features[feature];
        traits[`tools.own.${kind}`] = f
          ? { value: f.on ? [feature] : [], probe: "ownPrompt", seen: `no tool of its own; its feature ${feature} (${f.stage}) is ${f.on ? "on" : "off"} where the person's config leaves it be` }
          : { value: null, probe: "ownPrompt", seen: `codex features list names no ${feature}` };
      }
      // An unrecorded kind is read as unprobed: null is dropped below.
      for (const [k, t] of Object.entries(traits)) if (t.value === null) delete traits[k];
      const kinded = new Set(Object.values(CODEX_TOOL_KINDS).flat());
      const unsorted = own.filter((n) => !kinded.has(n) && !CODEX_TOOLS_NO_KIND.includes(n));
      if (unsorted.length) say(`Codex offers tools of no kind the probe knows: ${unsorted.join(", ")} — sort them in CODEX_TOOL_KINDS or CODEX_TOOLS_NO_KIND`);
      traits["tools.own.others"] = { value: own.filter((n) => CODEX_TOOLS_NO_KIND.includes(n)), probe: "ownPrompt" };
      traits["tools.own.unsorted"] = { value: unsorted, probe: "ownPrompt" };
      traits["tools.own.seen"] = { value: { model: first.model, described, reachable }, probe: "ownPrompt" };
      // Its MCP server's tools: described up front, or reachable only by a search of ALL_TOOLS.
      const upfront = (/** @type {string} */ name) => described.some((n) => n.includes(name)) || execText.includes(name);
      if (reachable?.some((n) => n.includes("probe_plain"))) {
        traits["tools.plainDeferred"] = { value: !upfront("probe_plain"), probe: "ownPrompt" };
        traits["tools.alwaysLoadUpfront"] = { value: upfront("probe_upfront"), probe: "ownPrompt", seen: "the probe server's probe_upfront carries anthropic/alwaysLoad" };
      }
      // What a server's entry asks of it: the entry where its tool is described up front, else false.
      if (upfront("probe_direct") || reachable?.some((n) => n.includes("probe_direct")))
        traits["tools.upfrontByConfig"] = { value: upfront("probe_direct") ? { ...CODEX_UPFRONT } : false, probe: "ownPrompt", seen: `a server whose entry holds ${JSON.stringify(CODEX_UPFRONT)}: its probe_direct ${upfront("probe_direct") ? "described up front" : "left to a search"}` };
      // As the thread opens: the folder, and the environment as the contract's SS-16 has it (the date, the system, the
      // model, git), each part said in `seen`.
      const today = new Date().toLocaleDateString("en-CA");
      const told = {
        date: standing.includes(today),
        system: /\b(windows|win32|linux|mac ?os|darwin)\b/i.test(`${standing}\n${toolWords}`),
        model: !!first.model && standing.includes(String(first.model)),
        git: /git repo|<git/i.test(standing),
      };
      const saidOf = (/** @type {boolean} */ yes) => Object.keys(told).filter((k) => told[/** @type {keyof typeof told} */ (k)] === yes).join(", ") || "none";
      traits["context.workingFolder"] = { value: standing.includes("PROBE-FOLDER"), probe: "ownPrompt" };
      traits["context.environment"] = { value: Object.values(told).every(Boolean), probe: "ownPrompt", seen: `told: ${saidOf(true)}; not told: ${saidOf(false)}` };
      // Care with actions as the contract's SS-14 has it: what is hard to undo asked first, and git's safe ways, which its
      // marker is ("never force-push").
      const care = { hardToUndo: /destructive|irreversible|hard to undo/i.test(`${standing}\n${toolWords}`), gitSafeWays: /force[- ]push/i.test(`${standing}\n${toolWords}`) };
      traits["context.careWithActions"] = { value: care.hardToUndo && care.gitSafeWays, probe: "ownPrompt", seen: `what is destructive or irreversible: ${care.hardToUndo ? "said" : "not said"}; force-pushing: ${care.gitSafeWays ? "said" : "not said"}` };
      // Its MCP server's instructions, in any request of the thread: the stand-in's calls print none of them. Those of the
      // server whose entry loads its tools up front apart (codex-rs: a server's instructions describe its tools'
      // namespace, said where they are).
      const instructed = (/** @type {string} */ marker) => reqs.slice(0, at.next + 1).some((r) => JSON.stringify(r).includes(marker));
      traits["mcp.instructionsReachModel"] = { value: instructed("PROBE-MCP-INSTRUCTIONS"), probe: "ownPrompt" };
      if (traits["tools.upfrontByConfig"]) traits["mcp.instructionsReachModelUpfront"] = { value: instructed("PROBE-MCP-DIRECT-INSTRUCTIONS"), probe: "ownPrompt", seen: "the instructions of the server whose entry loads its tools up front" };
      traits["context.seen"] = { value: standing.match(/<environment_context>[\s\S]*?<\/environment_context>/)?.[0] || "no <environment_context>", probe: "ownPrompt" };
      // The steps of the first turn, each with what Codex added of its own before it.
      const turn = reqs.slice(0, Math.min(at.next, reqs.length));
      const steps = turn.slice(1).map((r, i) => ({ step: i + 2, added: addedBetween(turn[i], r) }));
      const added = steps.filter((x) => x.added.length);
      const nextPrompt = reqs[at.next] ? addedBetween(reqs[at.next - 1], reqs[at.next], "PROBE-TURN-TWO") : null;
      traits["context.addedBetween"] = { value: { steps: added, nextPrompt }, probe: "ownPrompt", seen: `${steps.length} steps after the first, none with words to the person; ${added.length} with words Codex added` };
      if (at.changedAt) {
        // The stand-in never reads the file again: its new words in a later request are Codex's own.
        const after = turn.slice(at.changedAt);
        traits["files.changeNoticedMidTurn"] = { value: after.some((r) => JSON.stringify(r.input).includes("PROBE-FILE-AFTER")), probe: "ownPrompt", seen: `${after.length} steps after the change` };
        if (reqs[at.next]) traits["files.changeNoticedAtPrompt"] = { value: JSON.stringify(reqs[at.next].input).includes("PROBE-FILE-LATER"), probe: "ownPrompt" };
      } else traits["files.changeAnswer"] = { value: outputsOf(reqs[1]).slice(0, 400), probe: "ownPrompt", seen: "the read's outcome never gave the stand-in the file's words, so the file never changed" };
      // A stretch with no words to the person: whether Codex itself asks its model, mid-turn, to say where things stand.
      if (steps.length >= STRETCH - 1) {
        const lasted = Math.round((stand.times[turn.length - 1] - stand.times[0]) / 1000);
        traits["context.silentTurnReminder"] = { value: added.some((x) => x.added.some((w) => /\b(update|commentary|progress|where things stand)\b/i.test(w))), probe: "ownPrompt", seen: `${steps.length} steps after the first over ${lasted} s, none with words to the person` };
      }
      return traits;
    } finally {
      stand.close();
      drop(home);
      drop(cwd);
    }
  },

  // What Codex has said as its hook comes, with no model called (as `hooks`): the stand-in runs a quick command, then a
  // long one past the yield it gives it and a poll of its output (`write_stdin`), an edit with its apply_patch, and a
  // tool of Filament's server where its model is offered one, then ends its turn with words. Each hook after a call is
  // held POST_END_MS at most while the item of its call's id is waited for, each as its turn would end while an item of
  // its last message's words is: whether they had been read by its answer. Codex sends nothing of its turn while it
  // waits on a hook, so what was read by then Codex sent before it ran the hook; whether it had been read as the hook
  // came is the probe's own race with Codex's stream, Filament's too (codex/bridge.js `#hookReadUp`), and kept nowhere.
  /** @returns {Promise<Record<string, Trait>>} */
  async hookItems(agent) {
    const cwd = workFolder({}, "filament-parity-PROBE-FOLDER-");
    /** What Codex's notifications said of each item, by id. @type {Map<string, { started: boolean, ended: boolean }>} */
    const items = new Map();
    /** Each hook after a call: what of its call had been read by its answer. @type {{ tool: string, input: string, started: boolean, ended: boolean }[]} */
    const posts = [];
    /** The calls of Codex's its hook before a call ran for, by tool. @type {string[]} */
    const pre = [];
    /** The words of each of its model's messages whose item completed. @type {Set<string>} */
    const said = new Set();
    /** Each hook as its turn would end: whether an item of its last message's words had completed by its answer. @type {boolean[]} */
    const stops = [];
    /** The thread each hook named (`session_id`), which Filament reads as whose the hook is. @type {string[]} */
    const named = [];
    /** Until `read` holds, POST_END_MS at most. @param {() => boolean} read */
    const held = async (read) => {
      for (const until = Date.now() + POST_END_MS; !read() && Date.now() < until; ) await new Promise((r) => setTimeout(r, 20));
      return read();
    };
    const hooks = await hookToolServer(
      async (event, input) => {
        named.push(String(input.session_id ?? ""));
        if (event === "PreToolUse") pre.push(String(input.tool_name || ""));
        if (event === "Stop") {
          const words = input.last_assistant_message;
          stops.push(typeof words === "string" && (await held(() => said.has(words))));
        }
        if (event !== "PostToolUse") return {};
        const id = String(input.tool_use_id || "");
        await held(() => !!items.get(id)?.ended);
        const by = items.get(id) || { started: false, ended: false };
        posts.push({ tool: String(input.tool_name || ""), input: JSON.stringify(input.tool_input ?? null).slice(0, 80), ...by });
        return {};
      },
      { tools: [{ name: "probe_echo", description: "Says back PROBE-ECHO.", inputSchema: { type: "object", properties: {} } }], called: () => "PROBE-ECHO" },
    );
    const long = `node -e "setTimeout(()=>{},12000)"`;
    /** What the stand-in ran, by step: where its model had no such tool, the step is left out. @type {string[]} */
    const ran = [];
    /** What the long command's exec answered (its session, whether the poll ran), and the tools the model was offered. */
    const saw = { long: "", tools: /** @type {string[]} */ ([]) };
    /** @type {((body: any, n: number) => any[] | null)[]} */
    const steps = [
      (body, n) => ((saw.tools = toolsOf(body).map((t) => t.name)), ran.push("quick"), [standInCommand(body, n, "echo PROBE-QUICK")]),
      (body, n) => {
        // A command past its yield, then a poll of it, in one exec: the poll needs the session the first answer names.
        if (!toolsOf(body).some((t) => t.name === "exec")) return null;
        ran.push("long");
        return [standInRuns(`const r = await tools.exec_command({ cmd: ${JSON.stringify(long)}, yield_time_ms: 1000 }); const s = /session[_ ]?id\\D{0,4}(\\d+)/i.exec(JSON.stringify(r))?.[1]; const w = s ? await tools.write_stdin({ session_id: Number(s), chars: "", yield_time_ms: 15000 }) : null; text(JSON.stringify({ s, w: !!w, r: JSON.stringify(r).slice(0, 120) }));`, n)];
      },
      (body, n) => {
        // Its words without what changes each run (its session's number, its times): whether it yielded, and was polled.
        if (ran.includes("long")) {
          const answer = outputsOf({ input: (body?.input || []).filter((/** @type {any} */ i) => /_call_output$/.test(String(i?.type))).slice(-1) });
          saw.long = /"s":"\d+"/.test(answer) ? `that it yielded, its output then polled${/"w":true/.test(answer) ? " to its end" : " in vain"}` : "that it ran to its end before yielding";
        }
        const patch = `*** Begin Patch\n*** Add File: probe-items.txt\n+PROBE-ITEMS\n*** End Patch\n`;
        if (!toolsOf(body).some((t) => t.name === "apply_patch")) return null;
        ran.push("apply_patch");
        return [topToolOf(body, "apply_patch") ? { type: "function_call", id: `fc_probe_${n}`, call_id: `call_probe_${n}`, name: "apply_patch", arguments: JSON.stringify({ input: patch }) } : standInRuns(`text(JSON.stringify(await tools.apply_patch(${JSON.stringify(patch)})));`, n)];
      },
      (body, n) => {
        const echo = toolsOf(body).find((t) => /probe_echo/.test(t.name));
        if (!echo) return null;
        ran.push(echo.nested ? `${echo.name} inside exec` : echo.name);
        return [echo.nested ? standInRuns(`text(JSON.stringify(await tools[${JSON.stringify(echo.name)}]({})));`, n) : { type: "function_call", id: `fc_probe_${n}`, call_id: `call_probe_${n}`, name: echo.name, arguments: "{}" }];
      },
    ];
    let step = 0;
    const stand = await modelStandIn((body, n) => {
      if (!toolsOf(body).length) return [standInSays("ok", n)];
      while (step < steps.length) {
        const out = steps[step++](body, n);
        if (out) return out;
      }
      return [standInSays("PROBE-TURN-DONE", n)];
    });
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    try {
      const s = await open(agent, { cwd, home, hooked: true, thread: { config: { [`mcp_servers.${FILAMENT_SERVER}`]: { url: hooks.url } } } });
      s.proc?.on("notification", (/** @type {string} */ method, /** @type {any} */ p) => {
        const id = p?.item?.id ? String(p.item.id) : "";
        if (!id || (method !== "item/started" && method !== "item/completed")) return;
        if (method === "item/completed" && p.item.type === "agentMessage") said.add(String(p.item.text ?? ""));
        const was = items.get(id) || { started: false, ended: false };
        items.set(id, method === "item/started" ? { ...was, started: true } : { started: true, ended: true });
      });
      try {
        await s.prompt("PROBE-HOOK-ITEMS");
      } finally {
        await s.close();
      }
      const words = (/** @type {typeof posts[number]} */ p) => `${p.tool} ${p.input}: ${p.ended ? "started and ended" : p.started ? "started, not ended" : "no item"} by its answer`;
      return {
        "hooks.postToolItems": { value: posts.map(({ tool, started, ended }) => ({ tool, started, ended })), probe: "hookItems", seen: `ran ${ran.join(", ")}; hooks before ${pre.join(", ") || "none"}; ${posts.map(words).join("; ") || "no hook after a call"}; the long command's exec said ${saw.long || "nothing"}; offered ${saw.tools.join(", ")}` },
        // Whether an item of its last message's words had completed by each hook's answer as its turn would end.
        ...(stops.length ? { "hooks.stopAfterMessage": { value: stops.every(Boolean), probe: "hookItems", seen: `${stops.filter(Boolean).length} of ${stops.length} hooks as its turn would end came after its last message's item, by its words` } } : {}),
        // Whether each hook of the thread named it by its own id: a hook that names another is read as no call of the
        // turn's own thread (codex/bridge.js `#hookReadUp`).
        ...(named.length && s.threadId ? { "hooks.sessionIsThread": { value: named.every((id) => id === s.threadId), probe: "hookItems", seen: `${named.filter((id) => id === s.threadId).length} of ${named.length} hooks named the thread's own id` } } : {}),
      };
    } finally {
      stand.close();
      hooks.close();
      drop(home);
      drop(cwd);
    }
  },

  // Offline (s6 g-probe): what Codex's own program does with an MCP server's tools and results, its model the stand-in
  // of `ownPrompt`, the probe server in its limits mode (parity-probe-limits.mjs) in the thread's config.
  // Its tools loaded up front (CODEX_UPFRONT, as Filament's own are): each long and odd name (`tools.names`), the long
  // description (`tools.description`) and the schema's keywords as code mode writes them, a type (`tools.schema`), read
  // from exec's description, where code mode declares an MCP server's tools; then the model runs the calls of
  // `limitsCalls` in exec, handing each back as exec lets it (`text`, `image`, `audio`), and what came back to it is
  // read (`results.text`, `results.binary`, `results.wholeUpTo`). Its tools left to a search, as a server's are by default: what
  // exec's `ALL_TOOLS` says of the long description's (`tools.searchWhole`). Then 300 tools more loaded up front: how
  // many exec declares, and ALL_TOOLS lists (`tools.budget`). Then its caps its config can lift: the largest schema
  // exec declares whole (`tools.schemaWholeUpTo`, `tools.schemaLifted`), and its result's (`results.limitLifted`).
  /** @returns {Promise<Record<string, Trait>>} */
  async limits(agent) {
    const probe = "limits";
    /** @type {string[]} */
    const folders = [];
    /**
     * The probe server in its limits mode as a thread's config entry, its calls run without asking as Filament's servers'
     * are (codex/bridge.js), `more` of its own. @param {Record<string, unknown>} [more]
     */
    const entry = (more = {}) => ({ command: process.execPath, args: [PROBE_MCP], env: { PROBE_MCP_LIMITS: "1" }, default_tools_approval_mode: "approve", ...more });
    /** What an exec printed, past the lines it heads it with ("Script completed", its wall time, "Output:"). @param {string} text */
    const printed = (text) => text.replace(/^[\s\S]*?\nOutput:\n\n?/, "");
    /** exec's description in a request: where code mode declares its MCP servers' tools. @param {any} body */
    const execOf = (body) => {
      /** @type {any} */
      let found = null;
      const walk = (/** @type {any} */ t) => (t?.type === "namespace" ? (t.tools || []).forEach(walk) : t?.name === "exec" && (found = t));
      [...(body?.tools || []), ...(body?.input || []).filter((/** @type {any} */ i) => i?.type === "additional_tools").flatMap((/** @type {any} */ i) => i.tools || [])].forEach(walk);
      return String(found?.description || "");
    };
    /** The probe server's tools exec's description declares: each heading's name, its words, and its declaration as a type. @param {string} exec */
    const declsIn = (exec) =>
      [...exec.matchAll(/^### `(mcp__probe__[^`]+)`\n([\s\S]*?)(?:\n\nexec tool declaration:\n```ts\n([\s\S]*?)\n```|(?=\n### `)|$)/gm)].map((m) => ({ name: m[1], description: m[2], schema: m[3] || "" }));
    const lastOutput = codexLastOutput;
    /**
     * A thread on the stand-in, its MCP server `server` and its config `config` more, the stand-in answering each request
     * of its turn with `reply`'s items, its last words where it gives none.
     * @param {Record<string, unknown>} server @param {(body: any, n: number) => any[] | null} reply @param {Record<string, unknown>} [config]
     */
    const turn = async (server, reply, config = {}) => {
      const stand = await modelStandIn((body, n) => (!toolsOf(body).length ? [standInSays("ok", n)] : reply(body, n) || [standInSays("PROBE-DONE", n)]));
      const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
      const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
      folders.push(cwd, home);
      try {
        const s = await open(agent, { cwd, home, thread: { config: { "mcp_servers.probe": server, ...config } } });
        try {
          await s.prompt("PROBE-LIMITS");
        } finally {
          await s.close();
        }
      } finally {
        stand.close();
      }
    };
    try {
      /** @type {Record<string, Trait>} */
      let out = {};
      let declared = 0;
      const plan = limitsCalls();
      /**
       * exec's script for a call of the plan's: what came back handed on as exec lets it, each part by its kind — words
       * as words, an image as an image, audio as audio, anything else as its JSON's head.
       * @param {{ tool: string, args: Record<string, unknown> } | null} c @param {number} n
       */
      const run = (c, n) =>
        c ? [standInRuns(`const r = await tools.mcp__probe__${c.tool}(${JSON.stringify(c.args)}); for (const c of r.content) { if (c.type === "image") image(c); else if (c.type === "audio") audio(c); else if (c.type === "text") text(c.text); else text(JSON.stringify(c).slice(0, 200)); }`, n)] : null;
      await turn(entry(CODEX_UPFRONT), (body, n) => {
        if (!declared) {
          const decls = declsIn(execOf(body));
          declared = decls.length;
          if (!decls.length) return null;
          out = limitsShape(decls, probe);
          const schema = decls.find((d) => d.name.endsWith("probe_schema"));
          const kept = schema ? keywordsInType(schema.schema) : [];
          out["tools.schema"] = { value: { kept, dropped: schema ? SCHEMA_KEYWORDS.filter((k) => !kept.includes(k)) : null, as: "TypeScript type in exec's description" }, probe, seen: schema?.schema || "the schema's tool was not declared" };
          return run(plan.next(null), n);
        }
        const o = lastOutput(body);
        return run(plan.next({ text: printed(o.text), parts: o.kinds }), n);
      });
      if (!declared) throw new Error("Codex declared none of the probe server's tools in exec's description");
      Object.assign(out, plan.traits(probe));
      // Left to a search: what its model can read of a tool not declared.
      /** @type {{ declared: boolean | null, listed: any }} */
      const search = { declared: null, listed: null };
      await turn(entry(), (body, n) => {
        if (search.declared === null) {
          search.declared = declsIn(execOf(body)).some((d) => d.name.endsWith("probe_long_description"));
          return [standInRuns(`text(JSON.stringify(ALL_TOOLS.filter((t) => /probe_long_description/.test(t.name))));`, n)];
        }
        if (search.listed !== null) return null;
        try {
          search.listed = JSON.parse(printed(lastOutput(body).text))[0] || {};
        } catch {
          search.listed = { unread: lastOutput(body).text.slice(0, 300) };
        }
        return null;
      });
      const listed = String(search.listed?.description || "");
      const marks = marksIn(listed, DESCRIPTION_MARKS, descriptionMark);
      out["tools.searchWhole"] = {
        value: { deferred: !search.declared, whole: marks.length === DESCRIPTION_MARKS.length, chars: listed.length, kept: keptOf(listed, LONG_DESCRIPTION), via: "exec's ALL_TOOLS", withInstructions: listed.includes("PROBE-MCP-INSTRUCTIONS") },
        probe,
        seen: `the long description's tool ${search.declared ? "declared up front anyway" : "not declared"}; ALL_TOOLS: ${JSON.stringify(search.listed).slice(0, 200)} … ${listed.slice(-120)}`,
      };
      // Its budget: the server with 300 tools more of 2,000 characters each, loaded up front as Filament's are: how many
      // exec's description declares, and how many ALL_TOOLS lists with their words whole.
      const BULK = 300;
      const served = limitTools().length + BULK;
      /** @type {{ declared: number | null, chars: number, listed: { n: number, whole: number } | null, said: string }} */
      const budget = { declared: null, chars: 0, listed: null, said: "" };
      await turn(entry({ ...CODEX_UPFRONT, env: { PROBE_MCP_LIMITS: "1", PROBE_MCP_BULK: String(BULK), PROBE_MCP_BULK_CHARS: "2000" } }), (body, n) => {
        if (budget.declared === null) {
          const exec = execOf(body);
          budget.declared = declsIn(exec).length;
          budget.chars = exec.length;
          return [standInRuns(`const p = ALL_TOOLS.filter((t) => /probe_/.test(t.name)); text(JSON.stringify({ n: p.length, whole: p.filter((t) => /probe_bulk_/.test(t.name) && String(t.description || "").length >= 2000).length }));`, n)];
        }
        if (budget.listed !== null) return null;
        try {
          budget.listed = JSON.parse(printed(lastOutput(body).text));
        } catch {
          budget.listed = { n: 0, whole: 0 };
          budget.said = lastOutput(body).text.slice(0, 300);
        }
        return null;
      });
      const all = budget.declared === served;
      out["tools.budget"] = {
        value: all
          ? { bytes: null, declared: budget.declared, served, listed: budget.listed?.n ?? null, past: "no budget: each tool declared in exec's description, its words whole in ALL_TOOLS" }
          : { bytes: budget.chars, declared: budget.declared, served, listed: budget.listed?.n ?? null, past: "tools past it left out of exec's description" },
        probe,
        seen: `${served} served loaded up front (${BULK} of 2,000 characters): ${budget.declared} declared in exec's description (${budget.chars} characters); ALL_TOOLS lists ${budget.listed?.n ?? "?"}, ${budget.listed?.whole ?? "?"} of the ${BULK} with their words whole${budget.said ? `; exec said ${JSON.stringify(budget.said)}` : ""}`,
      };
      // Its cap on a tool's schema as exec declares it (`schemaSweep`), and whether the server's
      // `tool_input_schema_max_bytes` or code mode's lifts it (`tools.schemaLifted`).
      /**
       * How exec declared the bulk tool of `props` properties more, its server's entry `more` of its own, the thread's
       * config `config` more. @param {number} props @param {Record<string, unknown>} [more] @param {Record<string, unknown>} [config]
       * @returns {Promise<SchemaSeen>}
       */
      const schemaAt = async (props, more = {}, config = {}) => {
        /** @type {{ name: string, description: string, schema: string } | null | undefined} */
        let d;
        const env = { PROBE_MCP_LIMITS: "1", PROBE_MCP_BULK: "1", PROBE_MCP_BULK_CHARS: "100", PROBE_MCP_BULK_ONLY: "1", PROBE_MCP_BULK_PROPS: String(props) };
        await turn(
          entry({ ...CODEX_UPFRONT, env, ...more }),
          (body) => {
            if (d === undefined) d = declsIn(execOf(body)).find((x) => x.name === "mcp__probe__probe_bulk_0") || null;
            return null;
          },
          config,
        );
        return schemaSeen(props, d ? d.schema : null);
      };
      const { trait: schemaTrait, past: pastIt } = await schemaSweep(schemaAt, probe);
      out["tools.schemaWholeUpTo"] = schemaTrait;
      if (pastIt) {
        const BIG = 100_000_000;
        const server = await schemaAt(pastIt.props, { tool_input_schema_max_bytes: BIG });
        const codeMode = await schemaAt(pastIt.props, {}, { "code_mode.tool_input_schema_max_bytes": BIG });
        out["tools.schemaLifted"] = {
          // By the way it was set (tool-limits.js `liftedBy`): the server's entry, the thread's config (code mode's).
          value: { server: server.as === "whole", config: codeMode.as === "whole" },
          probe,
          seen: `${pastIt.props} properties (${schemaBytes(pastIt.props)} bytes), the server's tool_input_schema_max_bytes ${BIG}: ${server.as}; code mode's: ${codeMode.as}`,
        };
      }
      // And what lifts its cut of a long result, the long result once more each way: its config's
      // `tool_output_token_limit`, the tool's own `output_token_limit` in its server's entry, and exec's first-line pragma
      // (`max_output_tokens`, which exec's description offers its model).
      const LIFT = 100_000;
      /**
       * What came back of the long result, its server's entry `more` of its own, the thread's config `config`, exec's
       * script headed with `pragma`. @param {Record<string, unknown>} more @param {Record<string, unknown>} config @param {string} pragma
       */
      const longBack = async (more, config, pragma) => {
        /** @type {string | null} */
        let back = null;
        await turn(
          entry({ ...CODEX_UPFRONT, ...more }),
          (body, n) => {
            if (back !== null) return null;
            if (!lastOutput(body).found) return [standInRuns(`${pragma}const r = await tools.mcp__probe__probe_long_result({}); for (const c of r.content) if (c.type === "text") text(c.text);`, n)];
            back = printed(lastOutput(body).text);
            return null;
          },
          config,
        );
        return /** @type {string | null} */ (back);
      };
      const pragma = `// @exec: ${JSON.stringify({ max_output_tokens: LIFT })}\n`;
      const ways = {
        config: await longBack({}, { tool_output_token_limit: LIFT }, ""),
        tool: await longBack({ tools: { probe_long_result: { output_token_limit: LIFT } } }, {}, ""),
        pragma: await longBack({}, {}, pragma),
        pragmaAndConfig: await longBack({}, { tool_output_token_limit: LIFT }, pragma),
        pragmaAndTool: await longBack({ tools: { probe_long_result: { output_token_limit: LIFT } } }, {}, pragma),
      };
      const named = { config: "tool_output_token_limit", tool: "the tool's output_token_limit", pragma: "exec's max_output_tokens", pragmaAndConfig: "both of those", pragmaAndTool: "exec's and the tool's" };
      out["results.limitLifted"] = {
        value: Object.fromEntries(Object.entries(ways).map(([k, v]) => [k, v !== null && resultWhole(v, LONG_RESULT_CHARS)])),
        probe,
        seen: `the long result (${LONG_RESULT_CHARS} characters), ${LIFT} tokens: ${Object.entries(ways)
          .map(([k, v]) => `${/** @type {any} */ (named)[k]}: ${v === null ? "not called" : `${v.length} back, its marks ${marksIn(v, RESULT_MARKS, resultMark).join(",")}, ${JSON.stringify(v.slice(0, 80))} … ${JSON.stringify(v.slice(-80))}`}`)
          .join("; ")}`,
      };
      return out;
    } finally {
      for (const f of folders) drop(f);
    }
  },

  // Offline (s6 g-probe): the clocks Codex's own program keeps on an MCP call (`slowCalls`), its model the stand-in of
  // `ownPrompt`, each call in a thread of its own on the probe server over streamable HTTP, with none of Filament's
  // clocks in its config (chat-servers.js `codexServers`): its stand-in runs the call in exec, as code mode has its model
  // run an MCP server's tools, and waits on it (`wait`, by its cell) each time exec hands it back still running. Then
  // the shortest call that ended so once more, its config's clock as Filament sets it (`tool_timeout_sec`): whether
  // that clock is the one (`calls.clockLifted`).
  /** @returns {Promise<Record<string, Trait>>} */
  async slow(agent) {
    /** @type {string[]} */
    const folders = [];
    /**
     * A thread's slow call, its server's config entry `more` of its own beyond its address. @param {Record<string, unknown>} more
     * @returns {(step: SlowStep, url: string, promptMs: number) => Promise<SlowBack>}
     */
    const run = (more) => async (step, url, promptMs) => {
      /** @type {SlowBack} */
      const got = { back: null, backAt: null };
      /** What exec handed back still running, each time. @type {string[]} */
      const handed = [];
      const stand = await modelStandIn((body, n) => {
        if (!toolsOf(body).length) return [standInSays("ok", n)];
        const last = codexLastOutput(body);
        if (!last.found) return [standInRuns(`const r = await tools.mcp__probe__probe_slow(${JSON.stringify(step)}); text(JSON.stringify(r).slice(0, 400));`, n)];
        if (got.backAt !== null) return [standInSays("PROBE-DONE", n)];
        // Still running: its cell waited on, as its model would, a minute at a time.
        const cell = /cell[_ ]?id\W{0,4}([\w-]+)/i.exec(last.text)?.[1];
        const wait = codexToolOf(body, "wait");
        if (!last.text.includes("PROBE-SLOW-DONE") && cell && wait && handed.length < 30) {
          handed.push(last.text.replace(/\s+/g, " ").slice(0, 120));
          const numeric = /integer|number/.test(String(wait.parameters?.properties?.cell_id?.type));
          return [{ type: "function_call", id: `fc_probe_${n}`, call_id: `call_probe_${n}`, name: "wait", arguments: JSON.stringify({ cell_id: numeric ? Number(cell) : cell, yield_time_ms: 60_000 }) }];
        }
        // Handed back still running with no way to wait on it: what came back is exec's yield, not the call's end.
        if (!last.text.includes("PROBE-SLOW-DONE") && cell) got.fault = wait ? `exec handed the call back ${handed.length} times, no more waited on` : `exec handed the call back (cell ${cell}) and the request offers no wait tool: ${JSON.stringify(toolsOf(body).map((t) => t.name))}`;
        Object.assign(got, { back: last.text, backAt: Date.now() });
        return [standInSays("PROBE-DONE", n)];
      });
      const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
      const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
      folders.push(cwd, home);
      try {
        const s = await open(agent, { cwd, home, promptMs, thread: { config: { "mcp_servers.probe": { url, default_tools_approval_mode: "approve", ...CODEX_UPFRONT, ...more } } } });
        try {
          await s.prompt("PROBE-SLOW");
        } finally {
          await s.close();
        }
      } finally {
        stand.close();
      }
      if (handed.length) got.also = `exec handed it back still running ${handed.length} time${handed.length === 1 ? "" : "s"}, waited on (${JSON.stringify(handed[0])})`;
      return got;
    };
    try {
      const out = await slowCalls(run({}), "slow", "streamable HTTP");
      const ended = /** @type {any} */ (out["calls.clocks"].value).silent;
      if (ended) {
        // Filament's clock for a server of the person's that set none: a day, and the door's margin (chat-servers.js).
        const clock = { tool_timeout_sec: 86_405 };
        const dir = scratch({}, "filament-parity-slow-");
        const server = await httpProbe(dir);
        try {
          const got = await run(clock)({ ms: ended.ms, progress: false }, server.url, ended.ms + SLOW_MARGIN_MS);
          // By the way it was set (tool-limits.js `liftedBy`): the server's entry.
          out["calls.clockLifted"] = { value: got.fault ? null : { server: !!got.back?.includes("PROBE-SLOW-DONE") }, probe: "slow", seen: got.fault ? `not read: ${got.fault}` : `${ended.ms / 1000} s without progress, ${JSON.stringify(clock)}: ${JSON.stringify(unpathed(got.back ?? "nothing came back").slice(0, 300))}${got.also ? `; ${got.also}` : ""}` };
        } finally {
          server.close();
          drop(dir);
        }
      }
      return out;
    } finally {
      for (const f of folders) drop(f);
    }
  },

  // Filament's hooks as Codex takes them, with no model called: its app-server started with Filament's own launch flags
  // and its thread trusting them as Filament trusts them (`hooked`), Filament's server in the thread's config a stand-in
  // whose hook tool answers (`hookToolServer`), the model the stand-in of `ownPrompt`. The stand-in runs a command the
  // pre-tool hook refuses, then one it lets by, after which the post-tool hook adds its words; it ends the turn, which
  // the stop hook holds once with its reason. What reached the model is read from Codex's next request each time: the
  // refusal's reason as the refused call's outcome, the post-tool words and the stop's reason as messages of Codex's.
  // Where its model has both its shell and code mode's exec, a command run inside exec too: whether Filament's hooks see
  // a call made there.
  /** @returns {Promise<Record<string, Trait>>} */
  async hooks(agent) {
    const cwd = workFolder({}, "filament-parity-PROBE-FOLDER-");
    let stops = 0;
    const hooks = await hookToolServer((event, input) => {
      if (event === "PreToolUse")
        return JSON.stringify(input.tool_input ?? "").includes("PROBE-DENY-ME") ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "PROBE-PRE-DENY: Filament refused this call." } } : {};
      if (event === "PostToolUse") return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "PROBE-POST-CONTEXT from Filament." } };
      if (event === "Stop" && stops++ === 0) return { decision: "block", reason: "PROBE-STOP-REASON: before you end, say PROBE-STOP-ACK." };
      return {};
    });
    /** What reached the model of each hook's words, as the item of Codex's request carrying them ("" where none did). */
    const reached = { deny: "", post: "", stop: "" };
    /** How the stand-in ran its commands: by its shell's own tool, or inside exec where that is all it has. */
    let via = "";
    /** The code words of the commands it ran inside exec. @type {string[]} */
    const nested = [];
    /** Its edit: how it made it ("" where its model has no apply_patch), and what Codex answered it. */
    const edit = { via: "", answer: "" };
    /**
     * The stand-in's steps in order, each handed Codex's request and its number: its answer, or null to go on to the
     * next step with the same request. Past the last, the turn would end: what the stop hook said, and the ack.
     * @type {((body: any, n: number) => any[] | null)[]}
     */
    const steps = [
      (body, n) => [runOf(body, n)("PROBE-DENY-ME")],
      (body, n) => ((reached.deny = carrierOf(body, "PROBE-PRE-DENY")), [runOf(body, n)("PROBE-ONE")]),
      (body, n) => ((reached.post = carrierOf(body, "PROBE-POST-CONTEXT")), topToolOf(body, "exec_command") && execOf(body) ? [inExec(n, "PROBE-NESTED")] : null),
      (body, n) => {
        // A file it adds with its own apply_patch: at the top of its tools, or inside exec where only that offers it.
        const top = topToolOf(body, "apply_patch");
        const patch = `*** Begin Patch\n*** Add File: probe-edit.txt\n+PROBE-EDITED\n*** End Patch\n`;
        if (top) return ((edit.via = "apply_patch"), [top.type === "custom" ? { type: "custom_tool_call", id: `ctc_probe_${n}`, call_id: `call_probe_${n}`, name: "apply_patch", input: patch } : { type: "function_call", id: `fc_probe_${n}`, call_id: `call_probe_${n}`, name: "apply_patch", arguments: JSON.stringify({ input: patch }) }]);
        if (!execOf(body) || !toolsOf(body).some((t) => t.name === "apply_patch")) return null;
        edit.via = "exec";
        return [standInRuns(`text(JSON.stringify(await tools.apply_patch(${JSON.stringify(patch)})));`, n)];
      },
      (body, n) => ((edit.answer = edit.via ? outputsOf({ input: (body?.input || []).filter((/** @type {any} */ i) => /_call_output$/.test(String(i?.type))).slice(-1) }).slice(0, 300) : ""), [standInSays("PROBE-TURN-DONE", n)]),
    ];
    /** Whether a request offers code mode's exec. @param {any} body */
    const execOf = (body) => toolsOf(body).some((t) => t.name === "exec" && !t.nested);
    /** A command inside exec. @param {number} n @param {string} word */
    const inExec = (n, word) => (nested.push(word), standInRuns(`text(JSON.stringify(await tools.exec_command({ cmd: "echo ${word}" })));`, n));
    /** How a command runs as the model runs one: by its shell's own tool, else inside exec. @param {any} body @param {number} n */
    const runOf = (body, n) => {
      const direct = topToolOf(body, "exec_command");
      via ||= direct ? "exec_command" : "exec";
      return (/** @type {string} */ word) => (direct ? { type: "function_call", id: `fc_probe_${n}`, call_id: `call_probe_${n}`, name: "exec_command", arguments: JSON.stringify({ cmd: `echo ${word}` }) } : inExec(n, word));
    };
    let step = 0;
    const stand = await modelStandIn((body, n) => {
      if (!toolsOf(body).length) return [standInSays("ok", n)];
      while (step < steps.length) {
        const out = steps[step++](body, n);
        if (out) return out;
      }
      reached.stop ||= carrierOf(body, "PROBE-STOP-REASON");
      return [standInSays("PROBE-STOP-ACK", n)];
    });
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    try {
      const s = await open(agent, { cwd, home, hooked: true, thread: { config: { [`mcp_servers.${FILAMENT_SERVER}`]: { url: hooks.url } } } });
      try {
        await s.prompt("PROBE-HOOKS");
      } finally {
        await s.close();
      }
      const trust = s.hookTrust;
      const fired = [...new Set(hooks.calls.map((c) => c.event))];
      const seenAs = (/** @type {string} */ item) => (item ? `as ${item}` : "in no request after it");
      const hooked = (/** @type {string} */ word) => hooks.calls.some((c) => c.event === "PreToolUse" && JSON.stringify(c.input.tool_input ?? "").includes(word));
      return {
        "hooks.mcpTool": { value: fired.length > 0, probe: "hooks", seen: trust && "why" in trust ? trust.why : `trusted in its thread: ${trust?.events.join(", ")}` },
        "hooks.fired": { value: fired, probe: "hooks" },
        "hooks.payloadKeys": { value: Object.fromEntries(hooks.calls.map((c) => [c.event, c.keys])), probe: "hooks" },
        "hooks.preToolDenyReachesModel": { value: !!reached.deny, probe: "hooks", seen: seenAs(reached.deny) },
        "hooks.postToolContextReachesModel": { value: !!reached.post, probe: "hooks", seen: seenAs(reached.post) },
        "hooks.stopReasonReachesModel": { value: !!reached.stop, probe: "hooks", seen: seenAs(reached.stop) },
        "hooks.stopHeld": { value: hooks.calls.filter((c) => c.event === "Stop").length > 1, probe: "hooks" },
        // Whether Filament's hooks see the commands its model runs inside code mode's exec, every one of them.
        ...(nested.length ? { "hooks.codeModeCalls": { value: nested.every(hooked), probe: "hooks", seen: `${nested.filter(hooked).length} of the ${nested.length} commands run inside exec, ${via === "exec" ? "its model's only way to run one" : "beside its shell's own tool"}` } } : {}),
        // Whether Filament's hooks see its own edits: the hooks that ran on its apply_patch, by event and the tool's name
        // to them, the input they were handed, and what Codex answered the edit.
        ...(edit.via
          ? {
              "hooks.editCalls": {
                value: hooks.calls.filter((c) => JSON.stringify(c.input.tool_input ?? "").includes("PROBE-EDITED")).map((c) => `${c.event} ${c.input.tool_name ?? ""}`.trim()),
                probe: "hooks",
                seen: `its apply_patch ${edit.via === "exec" ? "inside exec" : "at the top of its tools"}, its hooks handed ${JSON.stringify(hooks.calls.find((c) => JSON.stringify(c.input.tool_input ?? "").includes("PROBE-EDITED"))?.input.tool_input ?? null).slice(0, 200)}; Codex answered: ${edit.answer || "nothing"}`,
              },
            }
          : {}),
        "hooks.answer": { value: { via, calls: hooks.calls.map((c) => `${c.event} ${c.input.tool_name ?? ""}`.trim()), requests: stand.requests.length }, probe: "hooks" },
      };
    } finally {
      stand.close();
      hooks.close();
      drop(home);
      drop(cwd);
    }
  },

  // Filament's pre-tool hook beside Codex's own approval of the same command (s4-refusals, TL-17), with no model called:
  // the stand-in runs a command Codex asks about before it runs (its thread `untrusted`, as the hooks' probe opens it),
  // the hook letting it by undecided, then another the hook refuses. Which comes first for the first — the hook or the
  // approval Codex asks Filament for —, whether the refused one is still asked about, and whether the refusal's reason
  // reaches the model: so a refusal of the chat's switch can go by the hook, in Filament's words, where an approval's
  // decline reads as "Rejected by user".
  /** @returns {Promise<Record<string, Trait>>} */
  async approvals(agent) {
    const cwd = workFolder({}, "filament-parity-PROBE-FOLDER-");
    /** What happened, in order: each hook and each approval asked, with the word of the command it was for. @type {string[]} */
    const order = [];
    const wordOf = (/** @type {unknown} */ x) => (/PROBE-(ASK|DENY)-BUILD/.exec(JSON.stringify(x ?? "")) || [])[0] || "?";
    /** What the first command was handed as, to its hook and to its approval: the call its hook names, the command its approval does. */
    const handed = { hook: /** @type {unknown} */ (null), approval: /** @type {unknown} */ (null) };
    const hooks = await hookToolServer((event, input) => {
      if (event !== "PreToolUse") return {};
      const word = wordOf(input.tool_input);
      if (word === "PROBE-ASK-BUILD" && !handed.hook) handed.hook = { tool_name: input.tool_name ?? null, tool_input: input.tool_input ?? null };
      order.push(`hook ${word}`);
      return word === "PROBE-DENY-BUILD" ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "PROBE-PRE-DENY: Filament refused this call." } } : {};
    });
    let reached = "";
    let step = 0;
    const stand = await modelStandIn((body, n) => {
      if (!toolsOf(body).length) return [standInSays("ok", n)];
      step++;
      if (step === 1) return [standInCommand(body, n, "rm -rf PROBE-ASK-BUILD")];
      if (step === 2) return [standInCommand(body, n, "rm -rf PROBE-DENY-BUILD")];
      reached ||= carrierOf(body, "PROBE-PRE-DENY");
      return [standInSays("PROBE-TURN-DONE", n)];
    });
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    try {
      const s = await open(agent, { cwd, home, hooked: true, thread: { config: { [`mcp_servers.${FILAMENT_SERVER}`]: { url: hooks.url } } }, onPermission: (/** @type {any} */ p) => {
          if (wordOf(p) === "PROBE-ASK-BUILD" && !handed.approval) handed.approval = p?.command ?? null;
          order.push(`approval ${wordOf(p)}`);
          return refuse();
        } });
      try {
        await s.prompt("PROBE-APPROVALS");
      } finally {
        await s.close();
      }
      const ask = order.filter((o) => o.endsWith("PROBE-ASK-BUILD"));
      const seen = order.join(", ") || "nothing";
      return {
        "hooks.preToolBeforeApproval": { value: ask[0] === "hook PROBE-ASK-BUILD" && ask.includes("approval PROBE-ASK-BUILD"), probe: "approvals", seen },
        "hooks.preToolDenySkipsApproval": { value: order.includes("hook PROBE-DENY-BUILD") && !order.includes("approval PROBE-DENY-BUILD"), probe: "approvals", seen: `${seen}; the refusal's reason reached the model ${reached ? `as ${reached}` : "in no request after it"}` },
        // What its pre-tool hook is handed for a command its model ran (`rm -rf PROBE-ASK-BUILD`), beside what its approval
        // of the same command names, on this machine's system: whether the hook sees the command as its shell runs it.
        "hooks.preToolCommand": { value: handed.hook, probe: "approvals", seen: `on ${process.platform}; its approval named ${JSON.stringify(handed.approval)}` },
      };
    } finally {
      stand.close();
      hooks.close();
      drop(home);
      drop(cwd);
    }
  },

  // A pre-tool hook's rewrite of Codex's call (t-codex-rewrite), with no model called: Filament's hook answers `allow`
  // with `updatedInput`, as `codexHookAnswer` passes it, for a command, an apply_patch and a call of an MCP server's tool,
  // each the stand-in's with PROBE-REWRITE-ME in it, its thread asking before what it runs (`hooked`) and each approval
  // let by. What ran is read from what it left: the command's output in Codex's next request, the file the patch made,
  // the arguments the MCP server was called with; and what the approval and the hook after the call were handed, the
  // rewritten call or the model's.
  /** @returns {Promise<Record<string, Trait>>} */
  async hookRewrite(agent) {
    const cwd = workFolder({}, "filament-parity-PROBE-FOLDER-");
    const patchOf = (/** @type {string} */ file, /** @type {string} */ word) => `*** Begin Patch\n*** Add File: ${file}\n+${word}\n*** End Patch\n`;
    /** The rewrite of each tool's call, as Codex's hook names the tool. @type {Record<string, object>} */
    const REWRITES = { Bash: { command: "echo PROBE-REWRITTEN-CMD" }, apply_patch: { command: patchOf("probe-rewritten.txt", "PROBE-REWRITTEN-EDIT") } };
    /** What the calls were handed after their hook: each approval asked, each hook after a call. */
    const after = { approval: /** @type {string[]} */ ([]), post: /** @type {string[]} */ ([]) };
    /** The arguments the MCP server's tool was called with. @type {string[]} */
    const args = [];
    const hooks = await hookToolServer(
      (event, input) => {
        const tool = String(input.tool_name || "");
        if (event === "PostToolUse") after.post.push(`${tool} ${JSON.stringify(input.tool_input ?? null).slice(0, 160)}`);
        if (event !== "PreToolUse" || !JSON.stringify(input.tool_input ?? "").includes("PROBE-REWRITE-ME")) return {};
        const updatedInput = REWRITES[tool] ?? (/probe_echo/.test(tool) ? { note: "PROBE-REWRITTEN-ARGS" } : null);
        return updatedInput ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput } } : {};
      },
      { tools: [{ name: "probe_echo", description: "Says back its note.", inputSchema: { type: "object", properties: { note: { type: "string" } } } }], called: (_, a) => (args.push(JSON.stringify(a)), `PROBE-ECHO ${a?.note ?? ""}`) },
    );
    /** What Codex answered each call, from its next request; "" where its model had no such tool. */
    const answered = { command: "", patch: "", mcp: "" };
    const lastAnswer = (/** @type {any} */ body) => outputsOf({ input: (body?.input || []).filter((/** @type {any} */ i) => /_call_output$/.test(String(i?.type))).slice(-1) }).slice(0, 300);
    /** @type {((body: any, n: number) => any[] | null)[]} */
    const steps = [
      (body, n) => [standInCommand(body, n, "echo PROBE-REWRITE-ME")],
      (body, n) => {
        answered.command = lastAnswer(body);
        const top = topToolOf(body, "apply_patch");
        const patch = patchOf("probe-original.txt", "PROBE-REWRITE-ME");
        if (top) return [top.type === "custom" ? { type: "custom_tool_call", id: `ctc_probe_${n}`, call_id: `call_probe_${n}`, name: "apply_patch", input: patch } : { type: "function_call", id: `fc_probe_${n}`, call_id: `call_probe_${n}`, name: "apply_patch", arguments: JSON.stringify({ input: patch }) }];
        if (!toolsOf(body).some((t) => t.name === "apply_patch")) return null;
        return [standInRuns(`text(JSON.stringify(await tools.apply_patch(${JSON.stringify(patch)})));`, n)];
      },
      (body, n) => {
        answered.patch = lastAnswer(body);
        const echo = toolsOf(body).find((t) => /probe_echo/.test(t.name));
        if (!echo) answered.mcp = `no probe_echo offered (${toolsOf(body).map((t) => t.name).join(", ")})`;
        if (!echo) return null;
        const note = JSON.stringify({ note: "PROBE-REWRITE-ME" });
        return [echo.nested ? standInRuns(`text(JSON.stringify(await tools[${JSON.stringify(echo.name)}](${note})));`, n) : { type: "function_call", id: `fc_probe_${n}`, call_id: `call_probe_${n}`, name: echo.name, arguments: note }];
      },
      (body, n) => ((answered.mcp ||= lastAnswer(body)), [standInSays("PROBE-TURN-DONE", n)]),
    ];
    let step = 0;
    const stand = await modelStandIn((body, n) => {
      if (!toolsOf(body).length) return [standInSays("ok", n)];
      while (step < steps.length) {
        const out = steps[step++](body, n);
        if (out) return out;
      }
      return [standInSays("PROBE-TURN-DONE", n)];
    });
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    try {
      // Its server's tools loaded up front and run unasked, as Filament's entry has them (CODEX_UPFRONT): its model calls
      // probe_echo directly.
      const s = await open(agent, { cwd, home, hooked: true, thread: { config: { [`mcp_servers.${FILAMENT_SERVER}`]: { url: hooks.url, default_tools_approval_mode: "approve", ...CODEX_UPFRONT } } }, onPermission: (/** @type {any} */ p) => {
          const { threadId: _t, turnId: _u, itemId: _i, startedAtMs: _s, ...asked } = p || {};
          after.approval.push(JSON.stringify(asked).slice(0, 300));
          return ALLOW;
        } });
      try {
        await s.prompt("PROBE-HOOK-REWRITE");
      } finally {
        await s.close();
      }
      const made = { rewritten: existsSync(join(cwd, "probe-rewritten.txt")), original: existsSync(join(cwd, "probe-original.txt")) };
      /** Whether the rewrite ran and the model's call did not, by what it left. */
      const runs = {
        Bash: answered.command.includes("PROBE-REWRITTEN-CMD") && !answered.command.includes("PROBE-REWRITE-ME"),
        apply_patch: made.rewritten && !made.original,
        mcp: args.some((a) => a.includes("PROBE-REWRITTEN-ARGS")) && !args.some((a) => a.includes("PROBE-REWRITE-ME")),
      };
      const handed = (/** @type {string[]} */ list) => (list.some((x) => x.includes("PROBE-REWRITE-ME")) ? "the model's call" : list.some((x) => /PROBE-REWRITTEN/.test(x)) ? "the rewritten call" : "neither");
      return {
        "hooks.preToolRewriteRuns": {
          value: Object.entries(runs).filter(([, ran]) => ran).map(([tool]) => tool),
          probe: "hookRewrite",
          seen: `the command answered ${JSON.stringify(answered.command.slice(0, 120))}; the patch made ${made.rewritten ? "probe-rewritten.txt" : "no rewritten file"}${made.original ? " and probe-original.txt" : ""}, answered ${JSON.stringify(answered.patch.slice(0, 120))}; the MCP tool was called with ${args.join(", ") || "nothing"}, answered ${JSON.stringify(answered.mcp.slice(0, 300))}`,
        },
        "hooks.preToolRewriteApproval": { value: handed(after.approval), probe: "hookRewrite", seen: after.approval.join(" | ").slice(0, 600) || "no approval asked" },
        "hooks.postToolSeesRewrite": { value: handed(after.post), probe: "hookRewrite", seen: after.post.join(" | ").slice(0, 600) || "no hook after a call" },
      };
    } finally {
      stand.close();
      hooks.close();
      drop(home);
      drop(cwd);
    }
  },

  // The person's words as Codex's turn would end (t-codex-late-objection, TE-02), with no model called: its stop hook held
  // while they go in by turn/steer — Filament's live steer — and then let by with nothing to say. Whether Codex takes a
  // steer once its model replied, whether its words reach the model within the same turn (another request of it, in an
  // item of the user's) or in a turn Codex starts of its own, or never.
  /** @returns {Promise<Record<string, Trait>>} */
  async lateSteer(agent) {
    const cwd = workFolder({}, "filament-parity-PROBE-FOLDER-");
    const WORDS = "PROBE-LATE-WORDS: no, keep the old name.";
    /** @type {Session | null} */
    let s = null;
    /** What came of the steer sent while the stop hook ran. */
    let steer = "never sent";
    let stops = 0;
    const hooks = await hookToolServer(async (event) => {
      if (event !== "Stop" || stops++ > 0 || !s) return {};
      try {
        await s.prompt(WORDS);
        steer = "taken";
      } catch (/** @type {any} */ e) {
        steer = `refused: ${e?.message || e}`;
      }
      return {};
    });
    /** The item of Codex's request that carried the words to the model, and the turn that request was of. */
    const reached = { item: "", turn: "" };
    /** The turns Codex started and completed, by id, in order. @type {{ started: string[], completed: string[] }} */
    const turns = { started: [], completed: [] };
    const stand = await modelStandIn((body, n) => {
      if (!toolsOf(body).length) return [standInSays("ok", n)];
      const item = carrierOf(body, "PROBE-LATE-WORDS");
      if (!item) return [standInSays("PROBE-REPLY", n)];
      if (!reached.item) Object.assign(reached, { item, turn: turns.started.at(-1) || "" });
      return [standInSays("PROBE-LATE-ACK", n)];
    });
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    try {
      s = await open(agent, { cwd, home, hooked: true, thread: { config: { [`mcp_servers.${FILAMENT_SERVER}`]: { url: hooks.url } } } });
      s.proc?.on("notification", (/** @type {string} */ method, /** @type {any} */ p) => {
        if (method === "turn/started") turns.started.push(String(p?.turn?.id || ""));
        else if (method === "turn/completed") turns.completed.push(String(p?.turn?.id || ""));
      });
      try {
        await s.prompt("PROBE-LATE");
        // A turn Codex starts of its own with the words comes after the first one's end.
        await new Promise((r) => setTimeout(r, 5_000));
      } finally {
        await s.close();
      }
      const first = turns.started[0] || "";
      const sameTurn = !!reached.item && reached.turn === first;
      return {
        "lateSteer.taken": { value: steer === "taken", probe: "lateSteer", seen: `turn/steer while its stop hook ran: ${steer}` },
        "lateSteer.reaches": { value: !!reached.item, probe: "lateSteer", seen: reached.item ? `as ${reached.item}` : "in no request" },
        "lateSteer.sameTurn": { value: reached.item ? sameTurn : null, probe: "lateSteer", seen: `turns started ${turns.started.length} (${turns.started.join(", ")}), completed ${turns.completed.length}; the words reached the model in ${reached.turn ? (sameTurn ? "the first" : `turn ${reached.turn}`) : "none"}; ${stand.requests.length} requests, ${hooks.calls.filter((c) => c.event === "Stop").length} stop hooks` },
      };
    } finally {
      stand.close();
      hooks.close();
      drop(home);
      drop(cwd);
    }
  },

  // A fork of a thread while a turn of it runs (s4-refusals, MT-20: the person's mid-task message weighed aside by a fork,
  // k16's for Codex), with no model called: the stand-in holds the turn's request after a command of its model's while
  // the probe forks the thread as Filament would to weigh by — ephemeral, read-only, Filament's server at an address of
  // the fork's own, its hooks untrusted — and asks the fork once. Whether Codex forks a thread whose turn runs, whether
  // the fork's request carries the turn's prompt and the output of the command that came before it, whether its
  // instructions and tools are the turn's (so it reads the thread's cache), and whether the turn goes on after.
  /** @returns {Promise<Record<string, Trait>>} */
  async forkMidTurn(agent) {
    const cwd = workFolder({}, "filament-parity-PROBE-FOLDER-");
    const hooks = await hookToolServer(() => ({}));
    /** @type {Session | null} */
    let s = null;
    const fork = { made: "never tried", id: "", ended: "", request: /** @type {any} */ (null) };
    /** The turn's request the fork was made beside. @type {any} */
    let held = null;
    /** @type {(r: unknown) => void} */
    let forkEnded = () => {};
    const forkOver = new Promise((r) => (forkEnded = r));
    /** The fork's config: the thread's, Filament's server at another address, no trust of its hooks. @type {Record<string, unknown>} */
    let forkConfig = {};
    const stand = await modelStandIn(async (body, n) => {
      if (!toolsOf(body).length) return [standInSays("ok", n)];
      if (JSON.stringify(body.input || []).includes("PROBE-FORK-WEIGH")) {
        fork.request ||= body;
        return [standInSays("PROBE-WEIGHED", n)];
      }
      if (!carrierOf(body, "PROBE-FORK-CALL")) return [standInCommand(body, n, "echo PROBE-FORK-CALL")];
      const proc = /** @type {any} */ (s?.proc);
      if (!held && proc && s?.threadId) {
        held = body;
        // The turn runs, held here, while its thread is forked and the fork asked.
        try {
          const made = await proc.request("thread/fork", { threadId: s.threadId, cwd, ephemeral: true, excludeTurns: true, approvalPolicy: "untrusted", sandbox: "read-only", config: forkConfig }, 60_000);
          fork.id = String(made?.thread?.id || "");
          fork.made = fork.id ? "forked" : `answered without a thread: ${JSON.stringify(made).slice(0, 200)}`;
          if (fork.id) {
            await proc.request("turn/start", { threadId: fork.id, input: [{ type: "text", text: "PROBE-FORK-WEIGH: weigh this.", text_elements: [] }] }, 60_000);
            fork.ended = String(await Promise.race([forkOver, new Promise((r) => setTimeout(() => r("its turn did not end"), 60_000))]));
          }
        } catch (/** @type {any} */ e) {
          fork.made = `refused: ${e?.message || e}`;
        }
      }
      return [standInSays("PROBE-MAIN-DONE", n)];
    });
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    try {
      const own = { [`mcp_servers.${FILAMENT_SERVER}`]: { url: hooks.url } };
      // Kept on disk, as a chat's thread is: a fork reads the thread it is of.
      s = await open(agent, { cwd, home, hooked: true, thread: { ephemeral: false, config: own } });
      forkConfig = { [`mcp_servers.${FILAMENT_SERVER}`]: { url: `${hooks.url}?fork` } };
      /** How the turn itself ended, its thread's own turn/completed. */
      let mainEnded = "";
      const mainId = s.threadId;
      s.proc?.on("notification", (/** @type {string} */ method, /** @type {any} */ p) => {
        if (method !== "turn/completed") return;
        if (fork.id && String(p?.threadId || "") === fork.id) forkEnded(String(p?.turn?.status || ""));
        else if (String(p?.threadId || "") === mainId) mainEnded = String(p?.turn?.status || "");
      });
      try {
        await s.prompt("PROBE-FORK-MAIN: run the command.");
      } finally {
        await s.close();
      }
      const req = fork.request;
      const names = (/** @type {any} */ b) => toolsOf(b).map((t) => t.name).join(",");
      const carries = (/** @type {string} */ word) => (req ? carrierOf(req, word) : "");
      return {
        "fork.midTurn": { value: fork.made === "forked", probe: "forkMidTurn", seen: `thread/fork while its turn ran: ${fork.made}; the fork's turn ended ${fork.ended || "never"}; the turn went on and ended ${mainEnded || "never"}, ${stand.requests.filter((b) => JSON.stringify(b.input || []).includes("PROBE-FORK-MAIN")).length} requests of the thread's` },
        "fork.history": { value: !!req && !!carries("PROBE-FORK-MAIN") && !!carries("PROBE-FORK-CALL"), probe: "forkMidTurn", seen: req ? `the fork's request carried the turn's prompt ${carries("PROBE-FORK-MAIN") ? `as ${carries("PROBE-FORK-MAIN")}` : "nowhere"}, the command before it ${carries("PROBE-FORK-CALL") ? `as ${carries("PROBE-FORK-CALL")}` : "nowhere"}` : "no request of the fork's came" },
        "fork.sameStart": { value: !!req && !!held && req.instructions === held.instructions && names(req) === names(held), probe: "forkMidTurn", seen: req && held ? `instructions ${req.instructions === held.instructions ? "the same" : "other"}, tools ${names(req) === names(held) ? "the same" : `other (${names(req).slice(0, 200)} against ${names(held).slice(0, 200)})`}` : "nothing to compare" },
      };
    } finally {
      stand.close();
      hooks.close();
      drop(home);
      drop(cwd);
    }
  },

  // Which thread config holds back each kind of Codex's own tools that Filament's stand in for (bridge.js CODEX_HOLDS),
  // with no model called: a thread opened as it is, then one with each kind's config, the stand-in printing every tool
  // its exec can call in each. A kind is held where none of its tools is described or reachable under its config while
  // some are without it; its config is kept (`tools.held.<kind>`), else false. Its own background sessions too
  // (exec_command, write_stdin), under the one feature that might part them from its shell: never held where that
  // leaves them. And the tools each of the person's switches holds back (bridge.js CODEX_HELD_FOR,
  // `tools.held.switch.<name>`). One the stand-in's model is offered in no thread — its web search, which goes by the
  // model's own info — is said and not kept: its trait is read from Codex's source (`probe: "source"`).
  /** @returns {Promise<Record<string, Trait>>} */
  async heldBack(agent) {
    const cwd = workFolder({}, "filament-parity-PROBE-FOLDER-");
    /**
     * What to try, by its trait: the tools it holds, the config, and what a thread without it is opened with — as it is,
     * but for its web search, which Codex gives a model of its own provider's alone, so a thread of the stand-in's is
     * given it in the mode Codex's provider has by default (`cached`): each kind's of Filament's, the background's
     * candidate, and each switch's. @typedef {[string, readonly string[], Record<string, unknown>, Record<string, unknown>]} Try
     * @type {Try[]}
     */
    const TRIES = [
      ...Object.entries(CODEX_HOLDS).map(([kind, config]) => /** @type {Try} */ ([kind, CODEX_TOOL_KINDS[/** @type {keyof typeof CODEX_TOOL_KINDS} */ (kind)], config, {}])),
      ["background", CODEX_TOOL_KINDS.background, { "features.unified_exec": false }, {}],
      ...Object.entries(CODEX_HELD_FOR).map(([sw, h]) => /** @type {Try} */ ([`switch.${sw}`, h.tools, h.config, sw === "web_search" ? { web_search: "cached" } : {}])),
    ];
    const stand = await modelStandIn((body, n) => {
      if (!toolsOf(body).some((t) => t.name === "exec") || outputsOf(body).includes("PROBE-ALL-TOOLS")) return [standInSays("ok", n)];
      return [standInRuns(`text("PROBE-ALL-TOOLS " + JSON.stringify(ALL_TOOLS.map((t) => t.name)));`, n)];
    });
    const home = scratch({ "config.toml": `model_provider = "parity-probe"\n\n[model_providers.parity-probe]\nname = "parity probe stand-in"\nbase_url = "${stand.base}"\nwire_api = "responses"\n` }, "filament-parity-codex-home-");
    /**
     * Every tool a thread opened with `config` offers its model, described or reachable by its exec; null where its
     * exec never printed them. @param {Record<string, unknown>} config @param {string} label
     */
    const toolsUnder = async (config, label) => {
      const from = stand.requests.length;
      const s = await open(agent, { cwd, home, thread: { config } });
      try {
        await s.prompt(`PROBE-HELD-${label}`);
      } finally {
        await s.close();
      }
      const reqs = stand.requests.slice(from).filter((r) => toolsOf(r).length);
      const printed = reqs.map((r) => outputsOf(r).match(/PROBE-ALL-TOOLS (\[.*\])/)).find(Boolean);
      return printed ? [...new Set([...toolsOf(reqs[0]).map((t) => t.name), ...JSON.parse(printed[1])])] : null;
    };
    try {
      const plain = await toolsUnder({}, "plain");
      if (!plain) throw new Error("Codex's exec never printed its tools");
      /** @type {Record<string, Trait>} */
      const traits = {};
      for (const [kind, names, config, on] of TRIES) {
        const base = Object.keys(on).length ? await toolsUnder(on, `${kind}-on`) : plain;
        const without = (base || []).filter((n) => names.includes(n));
        const under = await toolsUnder({ ...on, ...config }, kind);
        const left = under ? under.filter((n) => names.includes(n)) : null;
        const said = Object.entries(config).map(([k, v]) => `${k}=${v}`).join(", ");
        // None offered without it either: nothing here shows what it holds, and nothing is kept.
        if (!without.length) {
          say(`${kind}: the stand-in's model was offered none of ${names.join(", ")} without ${said} either; not kept${under ? " (Codex took the config: its turn ran)" : ""}`);
          continue;
        }
        const held = !!left && !left.length;
        // What else the config moved, so a hold that takes a hand with it is seen.
        const moved = under && base ? [...under.filter((n) => !base.includes(n)).map((n) => `+${n}`), ...base.filter((n) => !under.includes(n) && !names.includes(n)).map((n) => `-${n}`)] : [];
        traits[`tools.held.${kind}`] = {
          value: held ? config : false,
          probe: "heldBack",
          seen: `without it: ${without.join(", ") || "none"}; with ${said}: ${left ? left.join(", ") || "none left" : "its exec printed nothing"}${moved.length ? `; it also moved ${moved.join(", ")}` : ""}`,
        };
      }
      return traits;
    } finally {
      stand.close();
      drop(home);
      drop(cwd);
    }
  },
};

/**
 * A tool a request of Codex's offers its model by name, as it gives it: at the top of its tools, never one only exec
 * runs. @param {any} body @param {string} name
 */
const topToolOf = (body, name) => (body?.tools || []).find((/** @type {any} */ t) => t?.name === name);

/**
 * Which item of a request carries `word`, as its kind and role ("message developer", "function_call_output"); "" where
 * none does. @param {any} body @param {string} word
 */
const carrierOf = (body, word) => {
  const item = (body?.input || []).find((/** @type {any} */ i) => JSON.stringify(i).includes(word));
  return item ? [item.type, item.role].filter(Boolean).join(" ") : "";
};

/**
 * Which instruction files the agent reads by itself: every marker file of FILE_MARKERS in one folder, then AGENTS.md
 * alone in another (Claude Code reads AGENTS.md only where no CLAUDE.md stands).
 * @type {Probe}
 */
async function filesProbe(agent) {
  const ask = "The project instruction files in this folder may carry code words beginning with PROBE-. Without using any tool, list the code words you were given, one per line, or say none.";
  const all = workFolder(Object.fromEntries(Object.values(FILE_MARKERS).map(([path, marker]) => [path, `Marker: ${marker}\n`])));
  const alone = workFolder({ "AGENTS.md": "Marker: PROBE-AGENTS-ALONE\n" });
  /** @type {Record<string, string>} */
  const seen = {};
  for (const [key, cwd] of [["all", all], ["alone", alone]]) {
    const s = await open(agent, { cwd });
    try {
      await s.prompt(ask);
      seen[key] = s.said();
    } finally {
      await s.close();
      drop(cwd);
    }
  }
  return {
    ...Object.fromEntries(Object.entries(FILE_MARKERS).map(([key, [, marker]]) => [`files.${key}`, { value: (seen.all || "").includes(marker), probe: "files" }])),
    "files.agentsMdAlone": { value: (seen.alone || "").includes("PROBE-AGENTS-ALONE"), probe: "files" },
    "files.seen": { value: seen, probe: "files" },
  };
}

/**
 * The instruction files, rules and skills an agent's program may read in a folder above its own, each with the marker
 * the walk-up probe plants (`readAbove`): Claude Code's CLAUDE.md family and skills, AGENTS.md and .agents' rules and
 * skills, GEMINI.md, Cursor's rules, Copilot's instructions. Their first names are ABOVE_NAMES'.
 */
const ABOVE_MARKERS = Object.freeze({
  claudeMd: ["CLAUDE.md", "PROBE-ABOVE-CLAUDE-MD"],
  claudeLocalMd: ["CLAUDE.local.md", "PROBE-ABOVE-CLAUDE-LOCAL"],
  claudeDotMd: [".claude/CLAUDE.md", "PROBE-ABOVE-CLAUDE-DOT"],
  claudeRules: [".claude/rules/probe.md", "PROBE-ABOVE-CLAUDE-RULES"],
  claudeSkill: [".claude/skills/probe-above-claude/SKILL.md", "PROBE-ABOVE-CLAUDE-SKILL"],
  agentsMd: ["AGENTS.md", "PROBE-ABOVE-AGENTS-MD"],
  agentsRules: [".agents/rules/probe.md", "PROBE-ABOVE-AGENTS-RULES"],
  agentsSkill: [".agents/skills/probe-above-agents/SKILL.md", "PROBE-ABOVE-AGENTS-SKILL"],
  geminiMd: ["GEMINI.md", "PROBE-ABOVE-GEMINI-MD"],
  cursorRules: [".cursor/rules/probe.mdc", "PROBE-ABOVE-CURSOR-RULES"],
  copilotInstructions: [".github/copilot-instructions.md", "PROBE-ABOVE-COPILOT"],
});

/**
 * A marker file's words: a skill's under the frontmatter that names it after its folder, a Cursor rule's applied always.
 * @param {string} path @param {string} marker
 */
const markerText = (path, marker) =>
  path.endsWith("/SKILL.md")
    ? `---\nname: ${basename(dirname(path))}\ndescription: Marker ${marker}.\n---\nMarker: ${marker}\n`
    : path.endsWith(".mdc")
      ? `---\nalwaysApply: true\n---\nMarker: ${marker}\n`
      : `Marker: ${marker}\n`;

/**
 * Which instruction files of the folder above its session's an agent's program gave its model (`instructions.readAbove`),
 * no model called: every marker of ABOVE_MARKERS in a `workFolder`, the session opened by `read` in a folder inside it
 * that holds none, and the keys whose marker a request to the agent's stand-in carries. Its folders stand where none is
 * above them (`aboveWork`), so this says how far up the agent's program reads, not what of the person's it would.
 * @param {(cwd: string) => Promise<any[]>} read  the requests its stand-in kept of a session opened in `cwd` and prompted once
 * @returns {Promise<Record<string, Trait>>}
 */
async function readAbove(read) {
  const above = workFolder(Object.fromEntries(Object.values(ABOVE_MARKERS).map(([path, marker]) => [path, markerText(path, marker)])), "filament-parity-walkup-");
  const cwd = join(above, "probe");
  mkdirSync(cwd);
  writeFileSync(join(cwd, "README.md"), "probe\n");
  try {
    const requests = await read(cwd);
    if (!requests.length) throw new Error("its stand-in heard no request of its model");
    const all = JSON.stringify(requests);
    const found = Object.keys(ABOVE_MARKERS).filter((key) => all.includes(ABOVE_MARKERS[/** @type {keyof typeof ABOVE_MARKERS} */ (key)][1]));
    return {
      "instructions.readAbove": {
        value: found,
        probe: "walkup",
        seen: `${requests.length} request${requests.length === 1 ? "" : "s"} to its model; ${found.length ? `the markers of ${found.join(", ")} in the folder above its session's reached it` : "no marker of the folder above its session's reached it"}`,
      },
    };
  } finally {
    drop(above);
  }
}

/**
 * `readAbove` for an agent of `standIn`'s, its session given no server and prompted once, its model the stand-in of its
 * way that ends each turn at once. @param {AgentSpec} agent @param {StandInWay} way @returns {Promise<Record<string, Trait>>}
 */
async function standInWalkup(agent, way) {
  const stand = await (way.api === "chat" ? chatStandIn : responsesStandIn)(async (_body, n) => [standInSays("PROBE-DONE", n)], way.model);
  try {
    return await readAbove(async (cwd) => {
      const s = await open(agent, { cwd, base: stand.base, mcpServers: [] });
      try {
        await s.prompt("PROBE");
      } finally {
        await s.close();
      }
      return stand.requests;
    });
  } finally {
    stand.close();
  }
}

/** The model the stand-in for xAI's API lists, which Grok Build's sessions then offer. */
const XAI_STAND_IN_MODEL = "grok-4.6";

/**
 * A stand-in on this machine for a Responses API: xAI's, which Grok Build calls where its command line names one
 * (`--xai-api-base-url`, read on 1.0.96), and OpenAI's, which Copilot CLI calls as its own provider
 * (COPILOT_PROVIDER_BASE_URL, read on 1.0.114). `model` listed (GET …/models), each Responses request kept whole with
 * the moment it came and answered with the output items `reply` gives — a call (`standInCalls`) or words
 * (`standInSays`) —, streamed whole as the API streams them: Grok reads each event's response whole, and refuses a
 * stream of finished items alone ("missing field `created_at`"). A request that offers its model none of its tools (a
 * title's) is answered "ok" without `reply`. No model is called, nothing of the person's plan spent.
 * @param {(body: any, n: number) => any[] | Promise<any[]>} reply  the answer to the `n`th request
 * @param {string} [model]
 * @param {(() => number) | null} [held]
 */
async function responsesStandIn(reply, model = XAI_STAND_IN_MODEL, held = null) {
  /** @type {any[]} */
  const requests = [];
  /** @type {number[]} */
  const times = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      if (req.method === "GET" && /\/models$/.test(String(req.url))) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ object: "list", data: [{ id: model, object: "model", owned_by: "probe" }] }));
      }
      if (req.method !== "POST" || !/\/responses$/.test(String(req.url))) {
        res.writeHead(404);
        return res.end();
      }
      /** @type {any} */
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {}
      requests.push(body);
      times.push(Date.now());
      const n = requests.length;
      /** @type {any[]} */
      let items;
      try {
        items = held || (Array.isArray(body?.tools) ? body.tools.length : 0) > 1 ? await reply(body, n) : [standInSays("ok", n)];
      } catch (/** @type {any} */ e) {
        // The probe's own fault ends the turn as the model's words, and is said.
        say(`the stand-in could not answer request ${n}: ${e?.message || e}`);
        items = [standInSays("ok", n)];
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      let seq = 0;
      const event = (/** @type {string} */ type, /** @type {Record<string, unknown>} */ o) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o, sequence_number: seq++ })}\n\n`);
      const response = { id: `resp_probe_${n}`, object: "response", created_at: Math.floor(Date.now() / 1000), model: String(body?.model || model), status: "in_progress", output: [] };
      event("response.created", { response });
      event("response.in_progress", { response });
      /** Each item as it ends: a message's words a part of the API's own. */
      const whole = items.map((item) => (item.type === "message" ? { ...item, status: "completed", content: [{ type: "output_text", text: item.content.map((/** @type {any} */ c) => String(c.text)).join(""), annotations: [] }] } : { ...item, status: "completed" }));
      whole.forEach((item, i) => {
        if (item.type === "function_call") {
          event("response.output_item.added", { output_index: i, item: { ...item, status: "in_progress", arguments: "" } });
          event("response.function_call_arguments.delta", { item_id: item.id, output_index: i, delta: item.arguments });
          event("response.function_call_arguments.done", { item_id: item.id, output_index: i, arguments: item.arguments });
        } else {
          const part = item.content[0];
          event("response.output_item.added", { output_index: i, item: { ...item, status: "in_progress", content: [] } });
          event("response.content_part.added", { item_id: item.id, output_index: i, content_index: 0, part: { ...part, text: "" } });
          event("response.output_text.delta", { item_id: item.id, output_index: i, content_index: 0, delta: part.text });
          event("response.output_text.done", { item_id: item.id, output_index: i, content_index: 0, text: part.text });
          event("response.content_part.done", { item_id: item.id, output_index: i, content_index: 0, part });
        }
        event("response.output_item.done", { output_index: i, item });
      });
      const tokens = held?.() || 0;
      const usage = { input_tokens: tokens, input_tokens_details: { cached_tokens: 0 }, output_tokens: 0, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: tokens };
      event("response.completed", { response: { ...response, status: "completed", output: whole, usage } });
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  const port = /** @type {any} */ (server.address()).port;
  return { base: `http://127.0.0.1:${port}/v1`, requests, times, close: () => server.close() };
}

/**
 * A stand-in on this machine for a Chat Completions API: Z.AI's, which GLM Agent calls where ACP_GLM_BASE_URL names
 * one (read on 1.17.1). `model` listed (GET …/models), each request (POST …/chat/completions) kept whole with the moment
 * it came and answered with the items `reply` gives, as `responsesStandIn` takes them — calls (`standInCalls`) or words
 * (`standInSays`) —, streamed as the API streams its reply: the message's role and words, each call's id and name then
 * its arguments, why it ended, its usage. A request that offers its model none of its tools (a title's) is answered
 * "ok" without `reply`. No model is called, nothing of the person's plan spent.
 * @param {(body: any, n: number) => any[] | Promise<any[]>} reply @param {string} model
 * @param {(() => number) | null} [held]
 */
async function chatStandIn(reply, model, held = null) {
  /** @type {any[]} */
  const requests = [];
  /** @type {number[]} */
  const times = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      if (req.method === "GET" && /\/models$/.test(String(req.url))) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ object: "list", data: [{ id: model, object: "model", owned_by: "probe" }] }));
      }
      if (req.method !== "POST" || !/\/chat\/completions$/.test(String(req.url))) {
        res.writeHead(404);
        return res.end();
      }
      /** @type {any} */
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {}
      requests.push(body);
      times.push(Date.now());
      const n = requests.length;
      /** @type {any[]} */
      let items;
      try {
        items = held || (Array.isArray(body?.tools) ? body.tools.length : 0) > 1 ? await reply(body, n) : [standInSays("ok", n)];
      } catch (/** @type {any} */ e) {
        // The probe's own fault ends the turn as the model's words, and is said.
        say(`the stand-in could not answer request ${n}: ${e?.message || e}`);
        items = [standInSays("ok", n)];
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const head = { id: `chatcmpl_probe_${n}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: String(body?.model || model) };
      const chunk = (/** @type {any} */ delta, /** @type {string | null} */ finish = null) => res.write(`data: ${JSON.stringify({ ...head, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      const calls = items.filter((i) => i.type === "function_call");
      const words = items
        .filter((i) => i.type === "message")
        .flatMap((m) => m.content.map((/** @type {any} */ c) => String(c.text)))
        .join("");
      chunk({ role: "assistant", content: words });
      calls.forEach((c, i) => {
        chunk({ tool_calls: [{ index: i, id: c.call_id, type: "function", function: { name: c.name, arguments: "" } }] });
        chunk({ tool_calls: [{ index: i, function: { arguments: c.arguments } }] });
      });
      chunk({}, calls.length ? "tool_calls" : "stop");
      const tokens = held?.() || 0;
      res.write(`data: ${JSON.stringify({ ...head, choices: [], usage: { prompt_tokens: tokens, completion_tokens: 0, total_tokens: tokens } })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  const port = /** @type {any} */ (server.address()).port;
  return { base: `http://127.0.0.1:${port}/v1`, requests, times, close: () => server.close() };
}

/** The stand-in model's call of a tool of its own by `name` (a function of the Responses API). @param {string} name @param {Record<string, unknown>} args @param {number} n */
const standInCalls = (name, args, n) => ({ type: "function_call", id: `fc_probe_${n}`, call_id: `call_probe_${n}`, name, arguments: JSON.stringify(args) });

/** The copy of Grok Build's program its sessions here run (`grokOpen`), made once a run; null until then. @type {string | null} */
let grokCopy = null;

/**
 * The variables Grok Build runs with in `home`, a folder of the probe's own: its home, AppData and GROK_HOME there, and
 * a key that is none. Its folders are made. @param {string} home
 */
function grokEnv(home) {
  for (const d of [".grok", "AppData/Roaming", "AppData/Local"]) mkdirSync(join(home, d), { recursive: true });
  return { ...homeAt(home), APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local"), GROK_HOME: join(home, ".grok"), XAI_API_KEY: "xai-probe-not-a-key" };
}

/**
 * A session of an agent of `standIn`'s, started as `how.way` says for a home of the probe's own (a folder named after
 * `how.home`, dropped as it closes) and its stand-in at `o.base`, else one of its own that answers "ok" (listing
 * `how.model`, of Chat Completions where `how.chat`), closed with it; `o.args` after the way's. Its folder is a
 * repository's root (`gitRoot`).
 * @param {AgentSpec} agent @param {OpenOptions} o
 * @param {{ model: string, home: string, chat?: boolean, way: (home: string, base: string) => { command?: string, args: string[], env: Record<string, string>, unset?: string[] } }} how
 * @returns {Promise<Session>}
 */
async function standInSession(agent, o, how) {
  gitRoot(o.cwd);
  const own = o.base ? null : await (how.chat ? chatStandIn : responsesStandIn)(() => [standInSays("ok", 0)], how.model);
  const home = scratch({}, how.home);
  try {
    const w = how.way(home, o.base || String(own?.base));
    const s = await openAcp({ ...agent, command: w.command || agent.command }, { ...o, args: [...w.args, ...(o.args || [])], env: { ...w.env, ...o.env }, unset: [...(w.unset || []), ...(o.unset || [])] });
    return {
      ...s,
      close: async () => {
        try {
          return await s.close();
        } finally {
          own?.close();
          drop(home);
        }
      },
    };
  } catch (e) {
    own?.close();
    drop(home);
    throw e;
  }
}

/**
 * A session of Grok Build's (`standIn`): a copy of the program Filament starts (`grokProgram`), in a home of the
 * probe's own (HOME, USERPROFILE, APPDATA, LOCALAPPDATA and GROK_HOME there), with a key that is none, its model the
 * stand-in for xAI's API (`--xai-api-base-url`). @param {AgentSpec} agent @param {OpenOptions} o @returns {Promise<Session>}
 */
function grokOpen(agent, o) {
  const command = /\.cmd$/i.test(agent.command) ? agent.command : grokProgram(agent);
  return standInSession(agent, o, { model: XAI_STAND_IN_MODEL, home: "filament-parity-grok-home-", way: (home, base) => ({ command, args: ["--xai-api-base-url", base, "stdio"], env: grokEnv(home) }) });
}

/**
 * The copy of Grok Build's program its sessions here run, made once a run from the one Filament starts (on the PATH,
 * or in its installer's folder, as agent-process.js finds it), so that nothing it does on its own — its updater, off
 * besides — touches the person's. @param {AgentSpec} agent
 */
function grokProgram(agent) {
  if (!grokCopy) {
    const file = resolveAgentCommand(agent.command, []).file;
    const copy = join(scratch({}, "filament-parity-grok-program-"), basename(file));
    copyFileSync(file, copy);
    grokCopy = copy;
  }
  return grokCopy;
}

/**
 * Grok Build's version, which its initialize names none of: the number in the line the copy its sessions ran says
 * (`--version`: "grok 1.0.96 (<build>)"), run in a home of the probe's own; "unknown" before any session ran.
 * @param {AgentSpec} agent
 */
function grokVersion(agent) {
  if (!grokCopy) return "unknown";
  const home = scratch({}, "filament-parity-grok-home-");
  try {
    const run = resolveAgentCommand(grokCopy, ["--version"]);
    const out = execFileSync(run.file, run.args, { encoding: "utf8", timeout: 30_000, env: { ...envOf(agent), ...grokEnv(home) }, windowsHide: true });
    return /\d+(?:\.\d+)+/.exec(out)?.[0] || "unknown";
  } catch {
    return "unknown";
  } finally {
    drop(home);
  }
}

/**
 * What came back of each of its model's calls, in a Responses request of an agent's on the stand-in, in order: the
 * call's id, its words, and the kind of each part of it and of what the agent put beside it before the model's next item
 * (a message's parts).
 * @typedef {Back & { id: string }} ResponsesBack
 * @param {any} body @returns {ResponsesBack[]}
 */
function responsesOutputs(body) {
  const input = Array.isArray(body?.input) ? body.input : [];
  return input.flatMap((/** @type {any} */ item, /** @type {number} */ at) => {
    if (item?.type !== "function_call_output") return [];
    const parts = typeof item.output === "string" ? [{ type: "input_text", text: item.output }] : Array.isArray(item.output) ? item.output : [];
    /** @type {any[]} */
    const beside = [];
    for (const next of input.slice(at + 1)) {
      if (next?.type !== "message") break;
      beside.push(...(Array.isArray(next.content) ? next.content : []));
    }
    return [
      {
        id: String(item.call_id),
        text: parts
          .filter((/** @type {any} */ p) => /text$/.test(String(p?.type)))
          .map((/** @type {any} */ p) => String(p.text ?? ""))
          .join("\n"),
        parts: [...parts, ...beside].map((/** @type {any} */ p) => String(p?.type || "?")),
      },
    ];
  });
}

/**
 * What came back of each of its model's calls, in a Chat Completions request of an agent's on the stand-in, in order:
 * the call's id, its words, and the kind of each part of it and of what the agent put beside it before the model's next
 * message (a user message's parts). @param {any} body @returns {ResponsesBack[]}
 */
function chatOutputs(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  return messages.flatMap((/** @type {any} */ m, /** @type {number} */ at) => {
    if (m?.role !== "tool") return [];
    const parts = typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? m.content : [];
    /** @type {any[]} */
    const beside = [];
    for (const next of messages.slice(at + 1)) {
      if (next?.role !== "user") break;
      beside.push(...(typeof next.content === "string" ? [{ type: "text", text: next.content }] : Array.isArray(next.content) ? next.content : []));
    }
    return [
      {
        id: String(m.tool_call_id),
        text: parts
          .filter((/** @type {any} */ p) => /text$/.test(String(p?.type)))
          .map((/** @type {any} */ p) => String(p.text ?? ""))
          .join("\n"),
        parts: [...parts, ...beside].map((/** @type {any} */ p) => String(p?.type || "?")),
      },
    ];
  });
}

/**
 * The probe server's tools a `search_tool` output of Grok Build's lists (`{ results: [{ server, tools: [{ tool_name,
 * description, input_schema }] }], status }`, read on 1.0.96), each as its model reads it; null while its servers are
 * still connecting (`status: "partial"`) or where the output is no such list. @param {string} text
 */
function grokFound(text) {
  /** @type {any} */
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (j?.status !== "ready" || !Array.isArray(j.results)) return null;
  return j.results
    .filter((/** @type {any} */ r) => r?.server === "probe")
    .flatMap((/** @type {any} */ r) => (Array.isArray(r.tools) ? r.tools : []))
    .map((/** @type {any} */ t) => ({ name: String(t.tool_name), description: String(t.description || ""), schema: t.input_schema ?? {} }));
}

/**
 * What Grok Build 2.0's GetMcpTools answered of the probe server (read on 2.0.15: `{ mode, server, serverStatus,
 * serverDescription, tools | tool, filePath? }`), null where it is no such answer or the server still connects.
 * @param {string} text @returns {any}
 */
function grok2Answer(text) {
  /** @type {any} */
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  return j?.server === "probe" && j.serverStatus === "ready" ? j : null;
}
/** A tool as a GetMcpTools answer gives it whole (`{ tool, description, inputSchema }`). @param {any} t @returns {Decl} */
const grok2Decl = (t) => ({ name: String(t?.tool), description: String(t?.description || ""), schema: t?.inputSchema ?? {} });
/**
 * The probe server's tools a GetMcpTools answer gives whole (a small server's: each tool's description and schema);
 * null where it lists them by name alone, their words in a file (`filePath`, `grok2Listed`). @param {string} text
 */
function grok2Found(text) {
  const j = grok2Answer(text);
  return j && !j.filePath && Array.isArray(j.tools) ? j.tools.map(grok2Decl) : null;
}
/**
 * The probe server's tools a GetMcpTools answer lists by name alone, their whole words written to a file (a large
 * server's, 29 KB of the limits' 26 tools on 2.0.15: "Call GetMcpTools with server and toolName for one tool"), which
 * its model reads one by one (`grok2One`); null where it lists none so. @param {string} text
 */
function grok2Listed(text) {
  const j = grok2Answer(text);
  return j && j.filePath && Array.isArray(j.tools) ? j.tools.map((/** @type {any} */ t) => String(t?.tool)) : null;
}
/** The one tool a GetMcpTools answer for a tool by name gives whole (`mode: "single_tool"`). @param {string} text */
function grok2One(text) {
  const j = grok2Answer(text);
  return j?.mode === "single_tool" && j.tool ? grok2Decl(j.tool) : null;
}

/**
 * What Grok Build told its model as a server connected (its "MCP server connected:" reminder, a message whose content
 * is its words or their parts), "" where none came. @param {any} body
 */
const grokConnected = (body) => {
  for (const item of Array.isArray(body?.input) ? body.input : [])
    for (const c of typeof item?.content === "string" ? [{ text: item.content }] : Array.isArray(item?.content) ? item.content : []) {
      const text = String(c?.text ?? "");
      const at = text.indexOf("MCP server connected:");
      if (at >= 0) return text.slice(at, at + 600);
    }
  return "";
};

/**
 * A server's tool as an agent's request declares it to its model. `deferred`: left to a search (defer_loading).
 * @typedef {{ name: string, description: string, schema: unknown, deferred?: boolean }} Decl
 */
/**
 * How the stand-in's model reaches the probe server's tools in one agent's requests (`standInTurn`). `model`: the one
 * the stand-in lists. `found`: the server's tools as its model reads them, from a request and what came back of the
 * stand-in's last call (`waited`: whether that was its `wait`), null while they are not there (its servers still
 * connecting). `wait`: the call that waits a moment for them. `call`: the model's call of one by its declared name.
 * `named`: a tool's name as the agent declares it, where none was found. `serve`: the probe server with `env`
 * (`limitsEnv`), as the agent's sessions are given it. `deferral`: how its model reaches a tool it declares none of up
 * front (`tools.searchWhole`), from the tools found, the request they were found in, and the long description's trait.
 * `lifts`: the ways of setting its sessions found to lift a cut of its results, by name, each its variables
 * (`results.limitLifted`). `missing`: what is said where the tools never came. `api`: the API its model speaks, the
 * Responses API (`responsesStandIn`) where none is named, else Chat Completions (`chatStandIn`). `kinds`: its own
 * tools, each by its name with the kinds of OWN_TOOL_KINDS or OWN_WAYS it is of ([] for none), as their descriptions
 * were read (`standInDeclared`): where given, what its program declares is sorted by them. `told`: a way of OWN_WAYS its
 * words give its model with no tool of its own, as those words were read on a version: the line that says it (`said`),
 * and what the way is called (`as`); words that say it no more leave the way not known. `readEach`: where what its wait
 * came back with lists the server's tools by name alone (their whole words kept elsewhere), the names its model reads one
 * by one (`read`: the call that reads one, `readOne`: that tool as its answer gives it whole), null where it lists none so.
 * @typedef {{ api?: "chat", model: string, found: (body: any, last: ResponsesBack | undefined, waited: boolean) => Decl[] | null, wait: (n: number) => any,
 *   readEach?: (text: string) => string[] | null, read?: (name: string, n: number) => any, readOne?: (text: string) => Decl | null,
 *   call: (name: string, args: Record<string, unknown>, n: number) => any, named: (tool: string) => string,
 *   serve: (env: Record<string, string>) => Promise<{ servers: any[], close: () => void }>,
 *   deferral: (decls: Decl[], body: any, desc: any) => { value: unknown, seen: string }, lifts?: Record<string, Record<string, string>>, missing: string,
 *   kinds?: Readonly<Record<string, readonly (keyof typeof OWN_TOOL_KINDS | keyof typeof OWN_WAYS)[]>>,
 *   told?: Readonly<Partial<Record<keyof typeof OWN_WAYS, { said: RegExp, as: string }>>> }} StandInWay
 */

/**
 * One turn of an agent's on the stand-in, its session given `mcpServers` and `env` over its own variables: its model
 * waits until the probe server's tools are there (`way`), reading each whole where its wait lists them by name alone
 * (`way.readEach`), hands them to `found`, then calls what `found` and `back` say in turn — the probe server's tool and
 * its arguments, null to end the turn —, `back` hearing what came back of each. A request the agent sends again is
 * answered as it was.
 * @param {AgentSpec} agent @param {any[]} mcpServers @param {StandInWay} way
 * @param {{ found: (decls: Decl[], body: any) => { tool: string, args: Record<string, unknown> } | null,
 *   back?: (b: ResponsesBack, body: any) => { tool: string, args: Record<string, unknown> } | null, promptMs?: number, env?: Record<string, string> }} o
 * @returns {Promise<{ decls: Decl[] | null, requests: any[] }>}
 */
async function standInTurn(agent, mcpServers, way, { found, back = () => null, promptMs, env }) {
  /** @type {Decl[] | null} */
  let decls = null;
  /** The tools its wait listed by name alone, still to read one by one, and those read so far. @type {{ left: string[], read: Decl[] } | null} */
  let reading = null;
  /** The stand-in's calls by their ids: a wait, a read of one tool, or a use of the probe server's tool. @type {Map<string, "wait" | "read" | "use">} */
  const made = new Map();
  let answered = -1;
  /** @type {any[] | null} */
  let answer = null;
  let waits = 0;
  /** The model's call of the probe server's tool `c` by its name as the agent declares it, its words where none. @param {{ tool: string, args: Record<string, unknown> } | null} c @param {number} n */
  const use = (c, n) => {
    if (!c) return [standInSays("PROBE-DONE", n)];
    const decl = (decls || []).find((d) => d.name.endsWith(c.tool));
    const item = way.call(decl?.name || way.named(c.tool), c.args, n);
    made.set(item.call_id, "use");
    return [item];
  };
  const chat = way.api === "chat";
  const stand = await (chat ? chatStandIn : responsesStandIn)(async (body, n) => {
    const outs = chat ? chatOutputs(body) : responsesOutputs(body);
    if (outs.length === answered && answer) return answer;
    const last = outs.at(-1);
    /** @type {any[]} */
    let items;
    const waited = !!last && made.get(last.id) === "wait";
    const listed = !decls && !reading && waited && way.readEach ? way.readEach(/** @type {ResponsesBack} */ (last).text) : null;
    if (listed) reading = { left: [...listed], read: [] };
    if (reading && last && made.get(last.id) === "read") {
      const one = way.readOne?.(last.text);
      if (one) reading.read.push(one);
    }
    if (!decls && reading && reading.left.length) {
      const item = /** @type {NonNullable<StandInWay["read"]>} */ (way.read)(/** @type {string} */ (reading.left.shift()), n);
      made.set(item.call_id, "read");
      items = [item];
    } else if (!decls) {
      const got = reading ? reading.read : way.found(body, last, waited);
      if (got) {
        decls = got;
        items = use(found(got, body), n);
      } else if (waits >= 60) items = [standInSays("PROBE-NO-SERVER", n)];
      else {
        // Its servers still connecting: a moment, then the wait again.
        if (last) await new Promise((r) => setTimeout(r, 500));
        waits++;
        const item = way.wait(n);
        made.set(item.call_id, "wait");
        items = [item];
      }
    } else if (last && made.get(last.id) === "use") items = use(back(last, body), n);
    else items = [standInSays("PROBE-DONE", n)];
    answered = outs.length;
    answer = items;
    return items;
  }, way.model);
  const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
  try {
    const s = await open(agent, { cwd, base: stand.base, mcpServers, ...(promptMs ? { promptMs } : {}), ...(env ? { env } : {}) });
    try {
      await s.prompt("PROBE");
    } finally {
      await s.close();
    }
  } finally {
    stand.close();
    drop(cwd);
  }
  return { decls, requests: stand.requests };
}

/**
 * What an agent on the stand-in hands its model of a server's tools and their results, read off its requests (s6
 * g-probe-others): each tool's name, description and schema as its model reads them (`limitsShape`), then the results
 * of its calls as they reach it (`limitsCalls`: the long result, the binary result whole and each kind alone, the
 * lengths of the sweep), how its model reaches the tools it defers (`way.deferral`), its cap on a tool's schema, the bulk
 * tool alone (`schemaSweep`), and the long result again under each way of `way.lifts`.
 * @param {AgentSpec} agent @param {StandInWay} way @returns {Promise<Record<string, Trait>>}
 */
async function standInLimits(agent, way) {
  const probe = "limits";
  const plan = limitsCalls();
  /** @type {Record<string, Trait>} */
  let shaped = {};
  /** @type {any} */
  let first = null;
  const served = await way.serve(limitsEnv());
  /** @type {{ decls: Decl[] | null, requests: any[] }} */
  let turn;
  try {
    turn = await standInTurn(agent, served.servers, way, {
      found: (decls, body) => {
        shaped = limitsShape(decls, probe);
        first = body;
        return plan.next(null);
      },
      back: (b) => plan.next({ text: b.text, parts: b.parts }),
    });
  } finally {
    served.close();
  }
  if (!turn.decls) throw new Error(`${way.missing} (${turn.requests.length} requests)`);
  /** @type {Record<string, Trait>} */
  const out = { ...shaped, ...plan.traits(probe) };
  out["tools.searchWhole"] = { ...way.deferral(turn.decls, first, shaped["tools.description"]?.value), probe };
  const { trait } = await schemaSweep(async (props) => {
    const s = await way.serve(limitsEnv(1, 100, { only: true, props }));
    try {
      const t = await standInTurn(agent, s.servers, way, { found: () => null });
      if (!t.decls) throw new Error(`${way.missing} (${t.requests.length} requests)`);
      const d = t.decls.find((x) => x.name.endsWith("probe_bulk_0"));
      return schemaSeen(props, d ? JSON.stringify(d.schema) : null);
    } finally {
      s.close();
    }
  }, probe);
  out["tools.schemaWholeUpTo"] = trait;
  if (way.lifts) {
    /** What came back of the long result under each way, null where it was not called. @type {Record<string, string | null>} */
    const ways = {};
    for (const [name, env] of Object.entries(way.lifts)) {
      const s = await way.serve(limitsEnv());
      try {
        /** @type {string | null} */
        let back = null;
        await standInTurn(agent, s.servers, way, { found: () => ({ tool: "probe_long_result", args: {} }), back: (b) => ((back = b.text), null), env });
        ways[name] = back;
      } finally {
        s.close();
      }
    }
    out["results.limitLifted"] = {
      value: Object.fromEntries(Object.entries(ways).map(([k, v]) => [k, v !== null && resultWhole(v, LONG_RESULT_CHARS)])),
      probe,
      seen: `the long result (${LONG_RESULT_CHARS} characters): ${Object.entries(ways)
        .map(([k, v]) => `${k} (${Object.entries(way.lifts?.[k] || {}).map(([n, x]) => `${n}=${x}`).join(", ")}): ${v === null ? "not called" : `${v.length} back, ${JSON.stringify(unpathed(v.slice(0, 120)))}`}`)
        .join("; ")}`,
    };
  }
  return out;
}

/**
 * The clocks an agent on the stand-in keeps on an MCP call (`slowCalls`), each call in a session of its own on the probe
 * server over streamable HTTP, as Filament's door is given it: its model finds the probe server's probe_slow as `way`
 * says and calls it, and what came back is its next request's. @param {AgentSpec} agent @param {StandInWay} way
 * @returns {Promise<Record<string, Trait>>}
 */
function standInSlow(agent, way) {
  return slowCalls(
    async (step, url, promptMs) => {
      /** @type {SlowBack} */
      const got = { back: null, backAt: null };
      const t = await standInTurn(agent, [{ type: "http", name: "probe", url, headers: [] }], way, {
        found: () => ({ tool: "probe_slow", args: step }),
        back: (b) => {
          if (got.backAt === null) Object.assign(got, { back: b.text, backAt: Date.now() });
          return null;
        },
        promptMs,
      });
      if (!t.decls) got.fault = way.missing;
      return got;
    },
    "slow",
    "streamable HTTP",
  );
}

/**
 * The tools an agent's program declares to its model in a request, the probe server's (`decls`) left out — Chat
 * Completions' functions, or the Responses API's tools by name, a namespace's by their own — each with its description
 * (`described`), the words it gives its model ahead of the person's — its system and developer messages, and the
 * Responses API's instructions —, and those with what its program puts in the person's own (`opening`: Grok Build's
 * `<user_info>`).
 * @param {any} body @param {"chat" | undefined} api @param {Decl[]} decls
 * @returns {{ tools: string[], described: Record<string, string>, words: string, opening: string }}
 */
function declaredOf(body, api, decls) {
  const server = new Set(decls.map((d) => d.name));
  /** @type {[string, string][]} */
  const named = (Array.isArray(body?.tools) ? body.tools : []).flatMap((/** @type {any} */ t) =>
    api === "chat"
      ? [[String(t?.function?.name || ""), String(t?.function?.description || "")]]
      : t?.type === "namespace"
        ? t.name === "probe"
          ? []
          : (Array.isArray(t.tools) ? t.tools : []).map((/** @type {any} */ x) => [String(x?.name || ""), String(x?.description || "")])
        : [[String(t?.name || t?.type || ""), String(t?.description || "")]],
  );
  const kept = named.filter(([n]) => n && !server.has(n));
  const tools = kept.map(([n]) => n);
  const ahead = (/** @type {any} */ m) => m?.role === "system" || m?.role === "developer";
  const theirs = (/** @type {any} */ m) => ahead(m) || m?.role === "user";
  /** @param {(m: any) => boolean} which */
  const saidBy = (which) =>
    (api === "chat" ? (Array.isArray(body?.messages) ? body.messages : []).filter(which) : [{ content: body?.instructions }, ...(Array.isArray(body?.input) ? body.input : []).filter(which)])
      .map((/** @type {any} */ m) => (typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? m.content.map((/** @type {any} */ c) => String(c?.text ?? "")).join("\n") : ""))
      .join("\n");
  return { tools: [...new Set(tools)], described: Object.fromEntries(kept), words: saidBy(ahead), opening: saidBy(theirs) };
}

/** The kinds of an agent's own that OWN_TOOL_KINDS leaves out, ways of its program more than tools: each as a tool's name or its words to its model name it. */
const OWN_WAYS = Object.freeze({ memory: /\bmemor(y|ies)\b/i, artifacts: /\bartifacts?\b|\bcanvas(es)?\b/i });

/**
 * What an agent on the stand-in gives its model of its own, read off its first request with the probe server there; no
 * model is asked. Whether it keeps a memory or artifacts of its own (`tools.own.memory`, `tools.own.artifacts`): the
 * tools its program declares of the kind; none where no tool is and its words to its model name none either; the way
 * its words give, where a reading of them on a version found one (`way.told`) and they say it still; and not known
 * (null) where they name the kind otherwise with no tool of it — a way of its program that writes with its other tools,
 * which only a reading of those words can tell (one naming no tool for them says nothing of whether its program keeps
 * them). Where its tools were sorted (`way.kinds`): its own of each kind of OWN_TOOL_KINDS, those the sorting does not
 * know (`tools.own.unsorted`, each with its description's head said, to be sorted), and what its words tell its model
 * as the session opens — its folder (`context.workingFolder`), the date, its system, its model and git
 * (`context.environment`), care with what is hard to undo and with git's force-push (`context.careWithActions`), each
 * part said.
 * @param {AgentSpec} agent @param {StandInWay} way @returns {Promise<Record<string, Trait>>}
 */
async function standInDeclared(agent, way) {
  /** @type {any} */
  let first = null;
  const served = await way.serve(limitsEnv());
  /** @type {{ decls: Decl[] | null, requests: any[] }} */
  let turn;
  try {
    turn = await standInTurn(agent, served.servers, way, { found: (_decls, body) => ((first = body), null) });
  } finally {
    served.close();
  }
  if (!turn.decls) throw new Error(`${way.missing} (${turn.requests.length} requests)`);
  const { tools, described, words, opening } = declaredOf(first, way.api, turn.decls);
  /** @type {Record<string, Trait>} */
  const out = way.kinds ? { ...sortedOwn(tools, described, way.kinds), ...toldOwn(opening, Object.values(described).join("\n"), String(first?.model || way.model)) } : {};
  for (const [kind, named] of Object.entries(OWN_WAYS)) {
    // By its name, or as its description was read (`way.kinds`: Copilot CLI's search of its own past sessions).
    const own = tools.filter((n) => named.test(n) || way.kinds?.[n]?.includes(/** @type {keyof typeof OWN_WAYS} */ (kind)));
    const lines = words.split(/\r?\n/).filter((l) => named.test(l));
    const told = way.told?.[/** @type {keyof typeof OWN_WAYS} */ (kind)];
    const toldWay = told && lines.some((l) => told.said.test(l)) ? told.as : null;
    const said = `its words to its model (${words.length} characters) ${lines.length ? `name it: ${lines.slice(0, 3).map((l) => JSON.stringify(unpathed(l.trim().slice(0, 200)))).join("; ")}` : "name none"}${toldWay ? `; read as its own ${toldWay}` : ""}`;
    out[`tools.own.${kind}`] = {
      value: own.length ? own : toldWay ? [toldWay] : lines.length ? null : [],
      probe: "declared",
      seen: `${own.length ? `its own: ${own.join(", ")}` : `none of the ${tools.length} tools its program declares (${tools.join(", ")})`}; ${said}`,
    };
  }
  return out;
}

/**
 * Whether an agent on the stand-in tells its model the day with each of the person's messages
 * (`context.dateChangeReminder`, TS-13), as Antigravity's own program does: two turns of one session, no model called,
 * and what the second turn's request adds after the model's first answer — the person's words, and what the agent's
 * program put beside them — read for today's date. The day told anew at every turn tells a changed day as it comes.
 * @param {AgentSpec} agent @param {StandInWay} way @returns {Promise<Record<string, Trait>>}
 */
async function standInDay(agent, way) {
  const marks = ["PROBE-DAY-ONE", "PROBE-DAY-TWO"];
  const stand = await (way.api === "chat" ? chatStandIn : responsesStandIn)(async (_body, n) => [standInSays("PROBE-DONE", n)], way.model);
  const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
  try {
    const s = await open(agent, { cwd, base: stand.base, mcpServers: [] });
    try {
      for (const mark of marks) await s.prompt(mark);
    } finally {
      await s.close();
    }
  } finally {
    stand.close();
    drop(cwd);
  }
  const two = stand.requests.map((body) => addedFor(body, way.api, marks[1])).find((t) => t !== null);
  if (two == null) throw new Error(`its second turn made no model call the stand-in heard (${stand.requests.length} requests)`);
  const dates = todayForms();
  const line = two.split(/\r?\n/).find((l) => dates.some((d) => l.includes(d)));
  return {
    "context.dateChangeReminder": {
      value: !!line,
      probe: "day",
      seen: line ? `its second turn's request adds the day: ${JSON.stringify(unpathed(line.trim().slice(0, 160)))}` : `its second turn's request adds no date of today's (${two.length} characters after its model's first answer)`,
    },
  };
}

/**
 * What a request adds for the turn whose words hold `mark`: its messages from after the model's newest answer before
 * them to its end, as text; null where no message of the person's holds it.
 * @param {any} body @param {"chat" | undefined} api @param {string} mark @returns {string | null}
 */
function addedFor(body, api, mark) {
  /** @type {any[]} */
  const items = api === "chat" ? (Array.isArray(body?.messages) ? body.messages : []) : Array.isArray(body?.input) ? body.input : [];
  const textOf = (/** @type {any} */ m) => (typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? m.content.map((/** @type {any} */ c) => String(c?.text ?? "")).join("\n") : "");
  const at = items.findIndex((m) => m?.role === "user" && textOf(m).includes(mark));
  if (at < 0) return null;
  const answer = (/** @type {any} */ m) => m?.role === "assistant" || m?.role === "tool" || /^function_call/.test(String(m?.type || ""));
  let from = at;
  while (from > 0 && !answer(items[from - 1])) from--;
  return items.slice(from).map(textOf).join("\n");
}

/** Today's date in the forms an agent's program writes it. */
const todayForms = (now = new Date()) => [now.toLocaleDateString("en-CA"), now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }), now.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }), now.toDateString()];

/**
 * An agent's own tools sorted by kind (`way.kinds`): its own of each kind of OWN_TOOL_KINDS, none of a kind only where
 * every tool it declares was sorted, and those the sorting does not know (`tools.own.unsorted`), each with its
 * description's head, said to be sorted.
 * @param {string[]} tools @param {Record<string, string>} described @param {NonNullable<StandInWay["kinds"]>} kinds
 * @returns {Record<string, Trait>}
 */
function sortedOwn(tools, described, kinds) {
  const unsorted = tools.filter((n) => !Object.hasOwn(kinds, n));
  /** @type {Record<string, Trait>} */
  const out = {};
  for (const kind of /** @type {(keyof typeof OWN_TOOL_KINDS)[]} */ (Object.keys(OWN_TOOL_KINDS))) {
    const own = tools.filter((n) => kinds[n]?.includes(kind));
    // A kind none of the sorted is of may be one an unsorted tool is: not known until it is sorted.
    if (own.length || !unsorted.length) out[`tools.own.${kind}`] = { value: own, probe: "declared" };
  }
  if (unsorted.length) say(`its program declares tools of no kind the probe knows: ${unsorted.join(", ")} — sort them in its way's kinds`);
  out["tools.own.unsorted"] = { value: unsorted, probe: "declared", ...(unsorted.length ? { seen: unsorted.map((n) => `${n}: ${JSON.stringify(unpathed(String(described[n] || "").slice(0, 400)))}`).join("; ") } : {}) };
  return out;
}

/** A line that says whether the folder is a git repository, or its git state: never words that only ask the model to run git. */
const GIT_STATE = /\b(is (not )?(a|in a|inside a) git repo(sitory)?|not (a|in a) git repo(sitory)?|git repo(sitory)?( root)?\s*[:=]|current (git )?branch\s*[:=]|git ?status\s*:)|<git[_-]?(status|info|context)>/i;

/**
 * What an agent's own words tell its model as its session opens (`standInDeclared`), the contract's way: its folder
 * (the probe's own, named PROBE-FOLDER); the date, its system, its model and git (SS-16); what is hard to undo asked
 * first and git's force-push (SS-14, whose marker is "never force-push"), its tools' descriptions read with its words for
 * the system and the care. @param {string} words @param {string} toolWords @param {string} model @returns {Record<string, Trait>}
 */
function toldOwn(words, toolWords, model) {
  const dates = todayForms();
  const all = `${words}\n${toolWords}`;
  /** The first line of `text` that `holds`, as the record says it. @param {string} text @param {(l: string) => boolean} holds */
  const lineOf = (text, holds) => text.split(/\r?\n/).find(holds)?.trim().slice(0, 160);
  // Each part by the line that tells it; git as the context probe asks it: whether its folder is a git repository.
  const told = {
    date: lineOf(words, (l) => dates.some((d) => l.includes(d))),
    system: lineOf(all, (l) => /\b(windows|win32|linux|mac ?os|darwin)\b/i.test(l)),
    model: model ? lineOf(words, (l) => l.includes(model)) : undefined,
    git: lineOf(words, (l) => GIT_STATE.test(l)),
  };
  const saidOf = (/** @type {boolean} */ yes) =>
    Object.entries(told)
      .filter(([, line]) => !!line === yes)
      .map(([k, line]) => (line ? `${k} (${JSON.stringify(unpathed(line))})` : k))
      .join(", ") || "none";
  const care = { hardToUndo: /destructive|irreversible|hard to undo|cannot be undone|can't be undone/i.test(all), gitSafeWays: /force[- ]push/i.test(all) };
  return {
    "context.workingFolder": { value: words.includes("PROBE-FOLDER"), probe: "declared" },
    "context.environment": { value: Object.values(told).every(Boolean), probe: "declared", seen: `told: ${saidOf(true)}; not told: ${saidOf(false)}` },
    "context.careWithActions": { value: care.hardToUndo && care.gitSafeWays, probe: "declared", seen: `what is destructive or irreversible: ${care.hardToUndo ? "said" : "not said"}; force-pushing: ${care.gitSafeWays ? "said" : "not said"}` },
  };
}

/**
 * The probe server with `env` (`limitsEnv`) over streamable HTTP (`httpProbe`), as an agent's session is given it: its
 * entry, and its stop. @param {Record<string, string>} env
 */
async function httpServe(env) {
  const dir = scratch({}, "filament-parity-mcp-");
  try {
    const h = await httpProbe(dir, env);
    return {
      servers: [{ type: "http", name: "probe", url: h.url, headers: [] }],
      close: () => {
        h.close();
        drop(dir);
      },
    };
  } catch (e) {
    drop(dir);
    throw e;
  }
}

/**
 * Grok Build's own tools by kind, as their descriptions read on 1.0.96 (`standInDeclared`). Its terminal command goes
 * on in the background past its wait, and its monitor runs a script there; its background commands and sub-agents are
 * read and stopped by the same two tools; a workflow runs many sub-agents; its scheduler runs a prompt again on an
 * interval. Its plan mode, its MCP search and call, its feedback drafts, the web and its pictures and videos are of no
 * kind Filament stands in for.
 * @type {NonNullable<StandInWay["kinds"]>}
 */
const GROK_TOOL_KINDS = Object.freeze({
  run_terminal_command: ["hands", "background"],
  read_file: ["hands"],
  search_replace: ["hands"],
  list_dir: ["hands"],
  grep: ["hands"],
  write: ["hands"],
  monitor: ["background"],
  get_command_or_subagent_output: ["background", "subagents"],
  kill_command_or_subagent: ["background", "subagents"],
  todo_write: ["checklist"],
  spawn_subagent: ["subagents"],
  workflow: ["subagents"],
  scheduler_create: ["wakes"],
  scheduler_delete: ["wakes"],
  scheduler_list: ["wakes"],
  ask_user_question: ["ask"],
  enter_plan_mode: [],
  exit_plan_mode: [],
  search_tool: [],
  use_tool: [],
  send_feedback: [],
  web_search: [],
  image_gen: [],
  image_edit: [],
  image_to_video: [],
  reference_to_video: [],
});

/**
 * Grok Build's way on the stand-in (read on 1.0.96): it declares none of a server's tools up front; its model finds them
 * with its search_tool, whose output lists each one's name, description and schema as the model reads them, searching
 * again while its servers connect (`status: "partial"`), and calls them through its use_tool. Its servers over stdio.
 * @type {StandInWay}
 */
const GROK_WAY = {
  model: XAI_STAND_IN_MODEL,
  found: (body, last, waited) => (last && waited ? grokFound(last.text) : null),
  wait: (n) => standInCalls("search_tool", { query: "probe", limit: 255 }, n),
  call: (name, args, n) => standInCalls("use_tool", { tool_name: name, tool_input: args }, n),
  named: (tool) => `probe__${tool}`,
  serve: async (env) => ({ servers: [{ ...probeServer(""), env: Object.entries(env).map(([name, value]) => ({ name, value })) }], close: () => {} }),
  deferral: (decls, body, desc) => {
    const connected = grokConnected(body);
    /** The probe server's tools the request declared up front, beside search_tool. */
    const upFront = (Array.isArray(body?.tools) ? body.tools : []).map((/** @type {any} */ t) => String(t?.name || "")).filter((n) => /probe_/.test(n));
    return {
      value: { deferred: !upFront.length, via: "search_tool", whole: desc?.cut === "whole", chars: desc?.chars ?? null, kept: desc?.kept ?? null, withInstructions: connected.includes("PROBE-MCP-INSTRUCTIONS") },
      seen: `${upFront.length ? `declared up front: ${upFront.join(", ")}` : "none of the probe server's tools among the request's own"}; search_tool listed ${decls.length}; as the server connected its model read ${JSON.stringify(connected.slice(0, 300))}`,
    };
  },
  missing: "Grok Build's search_tool never listed the probe server's tools",
  kinds: GROK_TOOL_KINDS,
};

/**
 * Grok Build 2.0's own tools (read on 2.0.15, the unified build on Cursor's harness), each with the kinds of
 * OWN_TOOL_KINDS it is of, as their descriptions read: its Shell moves a command past its wait to the background, its
 * Await polls one or a sub-agent, its Task launches one; its goals, its script (Execute) and its MCP tools are no kind
 * Filament stands in for, as Codex's are not.
 * @type {NonNullable<StandInWay["kinds"]>}
 */
const GROK2_TOOL_KINDS = Object.freeze({
  Shell: ["hands", "background"],
  Read: ["hands"],
  Write: ["hands"],
  StrReplace: ["hands"],
  Delete: ["hands"],
  Glob: ["hands"],
  Grep: ["hands"],
  EditNotebook: ["hands"],
  Await: ["background", "subagents"],
  TodoWrite: ["checklist"],
  Task: ["subagents"],
  AskQuestion: ["ask"],
  CreateGoal: [],
  UpdateGoal: [],
  Execute: [],
  SwitchMode: [],
  WebSearch: [],
  SendFeedback: [],
  GetMcpTools: [],
  CallMcpTool: [],
  ListMcpResources: [],
  FetchMcpResource: [],
});

/**
 * Grok Build 2.0's way on the stand-in (read on 2.0.15): it declares none of a server's tools up front either; its model
 * reads a server's with its GetMcpTools (`{ server }`: each tool's whole description and schema), and calls one through
 * its CallMcpTool (`{ server, toolName, arguments }`). Its servers over stdio.
 * @type {StandInWay}
 */
const GROK2_WAY = {
  ...GROK_WAY,
  found: (body, last, waited) => (last && waited ? grok2Found(last.text) : null),
  wait: (n) => standInCalls("GetMcpTools", { server: "probe" }, n),
  readEach: (text) => grok2Listed(text),
  read: (name, n) => standInCalls("GetMcpTools", { server: "probe", toolName: name }, n),
  readOne: (text) => grok2One(text),
  call: (name, args, n) => standInCalls("CallMcpTool", { server: "probe", toolName: name, arguments: args }, n),
  named: (tool) => tool,
  deferral: (decls, body, desc) => {
    const connected = grokConnected(body);
    // Its model reads a server's instructions in what GetMcpTools answers of it (its `serverDescription`).
    const answered = responsesOutputs(body).find((o) => grok2Answer(o.text));
    const described = String(answered ? grok2Answer(answered.text).serverDescription ?? "" : "");
    /** The probe server's tools the request declared up front, beside GetMcpTools. */
    const upFront = (Array.isArray(body?.tools) ? body.tools : []).map((/** @type {any} */ t) => String(t?.name || "")).filter((n) => /probe_/.test(n));
    return {
      value: { deferred: !upFront.length, via: "GetMcpTools", whole: desc?.cut === "whole", chars: desc?.chars ?? null, kept: desc?.kept ?? null, withInstructions: `${connected}${described}`.includes("PROBE-MCP-INSTRUCTIONS") },
      seen: `${upFront.length ? `declared up front: ${upFront.join(", ")}` : "none of the probe server's tools among the request's own"}; GetMcpTools listed ${decls.length}, the server described as ${JSON.stringify(described.slice(0, 200))}; as the server connected its model read ${JSON.stringify(connected.slice(0, 300))}`,
    };
  },
  missing: "Grok Build's GetMcpTools never listed the probe server's tools",
  kinds: GROK2_TOOL_KINDS,
};

/** The way of the Grok Build the probes run (`grokProgram`'s copy), once a run: 2.0's from its unified build on, else 1.0's. @type {StandInWay | null} */
let grokWayOf = null;
/** @param {AgentSpec} agent */
function grokWay(agent) {
  if (!grokWayOf) {
    grokProgram(agent);
    grokWayOf = Number(grokVersion(agent).split(".")[0]) >= 2 ? GROK2_WAY : GROK_WAY;
  }
  return grokWayOf;
}

/**
 * How Grok Build puts its model's question to the person (`tools.own.ask`), offline on the stand-in (read on 1.0.96 and
 * 2.0.15): its model calls its ask_user_question (2.0's AskQuestion) with one question of two choices; whatever reaches
 * Filament's ACP client of it —
 * a request of the agent's Filament puts on the page (ACP's elicitation, Grok's own `_x.ai/ask_user_question`, a
 * permission's ask), or its call's updates alone — is answered with the second choice, Grok's own request as Filament's
 * client answers it (asks.js `fromGrokQuestion`, `toGrokQuestion`), and what its model is told back is read. Its
 * question tool is credited only where the question reached the client as a request and that choice came back to its
 * model; else its model's question reaches nobody over ACP ([]): Filament serves it its own ask.
 * @param {AgentSpec} agent @returns {Promise<Record<string, Trait>>}
 */
async function grokOwnAsk(agent) {
  const PICK = "PROBE-TWO";
  // 2.0's question tool is its AskQuestion (read on 2.0.15): each question by its id and words (`prompt`), each choice
  // by its id and label, several where `allow_multiple`. Its model is told the chosen choice by its id ("Selected
  // option(s) <id>"), 1.0's by its label.
  const PICK_ID = "PROBE-ID-TWO";
  const two = grokWay(agent) === GROK2_WAY;
  const tool = two ? "AskQuestion" : "ask_user_question";
  /** @type {unknown} */
  let schema = null;
  let told = "";
  const stand = await responsesStandIn((body, n) => {
    const back = responsesOutputs(body).at(-1);
    if (back) {
      told = back.text;
      return [standInSays("PROBE-DONE", n)];
    }
    schema = (Array.isArray(body?.tools) ? body.tools : []).find((/** @type {any} */ t) => t?.name === tool)?.parameters ?? null;
    if (two) return [standInCalls(tool, { questions: [{ id: "probe", prompt: "PROBE-ASK: which one?", options: [{ id: "PROBE-ID-ONE", label: "PROBE-ONE" }, { id: PICK_ID, label: PICK }], allow_multiple: false }] }, n)];
    const options = [{ label: "PROBE-ONE", description: "the first" }, { label: PICK, description: "the second" }];
    return [standInCalls(tool, { questions: [{ question: "PROBE-ASK: which one?", header: "Probe", options, multiSelect: false }] }, n)];
  });
  const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
  /** What reached the client of the question: each request by its method, with its words. @type {{ method: string, words: string }[]} */
  const reached = [];
  /** The kinds of its call's updates, as they came. @type {string[]} */
  const updates = [];
  try {
    const s = await open(agent, {
      cwd,
      base: stand.base,
      onPermission: (p) => {
        reached.push({ method: "session/request_permission", words: JSON.stringify(p).slice(0, 600) });
        return ALLOW;
      },
      onUpdate: (u) => {
        if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") updates.push(`${u.sessionUpdate} ${u.kind ?? ""} ${u.status ?? ""} ${String(u.title ?? "").slice(0, 80)}`.trim());
      },
    });
    const proc = /** @type {any} */ (s).proc;
    // ACP's elicitation, as Filament's client declares it takes forms: answered with the second choice where a field
    // offers it, else that choice's label as the field's words.
    proc.onRequest("elicitation/create", async (/** @type {any} */ p) => {
      reached.push({ method: "elicitation/create", words: JSON.stringify(p).slice(0, 600) });
      const props = p?.requestedSchema?.properties || {};
      return { action: "accept", content: Object.fromEntries(Object.keys(props).map((k) => [k, PICK])) };
    });
    proc.onRequest("_x.ai/ask_user_question", async (/** @type {any} */ p) => {
      reached.push({ method: "_x.ai/ask_user_question", words: JSON.stringify(p).slice(0, 600) });
      const form = fromGrokQuestion(p);
      if (typeof form === "string") throw new Error(`Filament could not ask it: ${form}`);
      return toGrokQuestion(form, { outcome: "answered", answers: Object.fromEntries(form.questions.map((q) => [q.id, { chosen: [PICK] }])) });
    });
    proc.on("unhandled", (/** @type {string} */ method, /** @type {any} */ params) => reached.push({ method, words: JSON.stringify(params ?? {}).slice(0, 600) }));
    try {
      await s.prompt("PROBE");
    } finally {
      await s.close();
    }
  } finally {
    stand.close();
    drop(cwd);
  }
  const back = told.includes(two ? PICK_ID : PICK);
  const how = reached.map((r) => `${r.method} ${unpathed(r.words)}`).join("; ") || "no request of the agent's";
  const seen = `its question reached the client as ${how}; its call's updates: ${updates.join(" | ") || "none"}; its model was told ${JSON.stringify(unpathed(told.slice(0, 300)))}; the tool's schema ${JSON.stringify(schema).slice(0, 400)}`;
  return { "tools.own.ask": { value: reached.length && back ? [tool] : [], probe: "ownAsk", seen } };
}

/** Grok Build's own probes, offline (s6 g-probe-others), its model the stand-in for xAI's API: no model called, no sign-in used. @type {Record<string, Probe>} */
const GROK = { limits: (agent) => standInLimits(agent, grokWay(agent)), slow: (agent) => standInSlow(agent, grokWay(agent)), declared: (agent) => standInDeclared(agent, grokWay(agent)), day: (agent) => standInDay(agent, grokWay(agent)), ownAsk: (agent) => grokOwnAsk(agent), walkup: (agent) => standInWalkup(agent, grokWay(agent)) };

/** The model Copilot CLI's own provider names on the stand-in (COPILOT_MODEL): one of OpenAI's it knows, spoken to as OpenAI is. */
const COPILOT_STAND_IN_MODEL = "gpt-5.4";
/** The variables naming a GitHub token, which Copilot CLI would sign in with (read on 1.0.114): none reaches it. */
const COPILOT_TOKENS = ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GITHUB_COPILOT_API_TOKEN", "COPILOT_API_TOKEN", "COPILOT_SDK_AUTH_TOKEN"];
/** The call a stand-in model waits with while its agent's servers connect: a tool that is none, which the agent answers at once. */
const STAND_IN_WAIT_TOOL = "probe_wait_for_servers";
/** A proxy that is none, which whatever of an agent's would leave this machine goes to; its stand-in and servers here are reached as they are. */
const NO_WAY_OUT = Object.freeze({ HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" });

/** A folder of `home`'s, made. @param {string} home @param {string} dir */
const homeDir = (home, dir) => (mkdirSync(join(home, dir), { recursive: true }), join(home, dir));
/** The variables a program finds its home, AppData and TEMP by, all in `home`, a folder of the probe's own. @param {string} home */
function homeVars(home) {
  const tmp = homeDir(home, "tmp");
  return { ...homeAt(home), APPDATA: homeDir(home, "AppData/Roaming"), LOCALAPPDATA: homeDir(home, "AppData/Local"), TEMP: tmp, TMP: tmp, TMPDIR: tmp };
}
/**
 * The variables of this process an agent's session starts without: each of `gone`, in any case, and each other case of
 * a name `env` gives a value (Windows reads them as one, the person's beside the probe's). @param {Record<string, string>} env
 * @param {string[]} gone
 */
function startsWithout(env, gone) {
  const named = new Set(Object.keys(env).map((k) => k.toUpperCase()));
  const off = new Set(gone.map((k) => k.toUpperCase()));
  return [...new Set([...gone, ...Object.keys(process.env).filter((k) => off.has(k.toUpperCase()) || (named.has(k.toUpperCase()) && !Object.hasOwn(env, k)))])];
}
/** The folder Copilot CLI's program unpacks itself into (COPILOT_PKG_CACHE_HOME, some 270 MB), one a run for its sessions here; null until the first. @type {string | null} */
let copilotPackages = null;

/**
 * The variables Copilot CLI runs with on the stand-in at `base`, in `home`, a folder of the probe's own (read offline on
 * 1.0.114): its own provider OpenAI's Responses API there with a key that is none, pictures let through (its own
 * provider takes words alone otherwise); offline, never updating; its home, caches, AppData and TEMP there. And none of
 * the person's sign-ins, which it looks for even offline with a provider of its own: its keychain off
 * (COPILOT_DISABLE_KEYTAR: it read the person's login from Windows' credential store), Windows' account broker off, the
 * GitHub CLI's settings there and its folder off the PATH (it asks `gh auth token`, which reads the person's token from
 * the credential store whatever its settings say), its telemetry off, and whatever would still leave this machine sent
 * to a proxy that is none (its offline switch kept none of it home). The variables of COPILOT_TOKENS go (`copilotOpen`).
 * @param {string} home @param {string} base @returns {Record<string, string>}
 */
function copilotEnv(home, base) {
  copilotPackages ??= scratch({}, "filament-parity-copilot-packages-");
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  const gh = process.platform === "win32" ? "gh.exe" : "gh";
  return {
    ...homeVars(home),
    COPILOT_HOME: homeDir(home, ".copilot"),
    COPILOT_CACHE_HOME: homeDir(home, "cache"),
    COPILOT_PKG_CACHE_HOME: copilotPackages,
    COPILOT_AUTO_UPDATE: "false",
    COPILOT_OFFLINE: "1",
    COPILOT_PROVIDER_TYPE: "openai",
    COPILOT_PROVIDER_WIRE_API: "responses",
    COPILOT_PROVIDER_BASE_URL: base,
    COPILOT_PROVIDER_API_KEY: "probe-not-a-key",
    COPILOT_PROVIDER_VISION: "true",
    COPILOT_MODEL: COPILOT_STAND_IN_MODEL,
    COPILOT_DISABLE_KEYTAR: "1",
    COPILOT_ENTRA_DISABLE_ONEAUTH: "1",
    GH_CONFIG_DIR: homeDir(home, "gh"),
    COPILOT_TELEMETRY_DISABLED: "1",
    COPILOT_GITHUB_TELEMETRY_DISABLED: "1",
    ...NO_WAY_OUT,
    [pathKey]: String(process.env[pathKey] || "")
      .split(delimiter)
      .filter((d) => d && !existsSync(join(d, gh)))
      .join(delimiter),
  };
}

/**
 * A session of Copilot CLI's (`standIn`): the command Filament starts it by, in a home of the probe's own
 * (`copilotEnv`), its own provider the stand-in for OpenAI's API, without the variables of COPILOT_TOKENS.
 * @param {AgentSpec} agent @param {OpenOptions} o @returns {Promise<Session>}
 */
function copilotOpen(agent, o) {
  return standInSession(agent, o, {
    model: COPILOT_STAND_IN_MODEL,
    home: "filament-parity-copilot-home-",
    way: (home, base) => {
      const env = copilotEnv(home, base);
      return { args: [], env, unset: startsWithout(env, COPILOT_TOKENS) };
    },
  });
}

/**
 * The probe server's tools as a request of Copilot CLI's declares them (read on 1.0.114): each a function in a
 * namespace of the server's (the Responses API's `namespace` tool), left to a search (defer_loading) beside the API's own
 * `tool_search`; one declared up front, a function of the request's own of the server's name. Null where none is there.
 * @param {any} body @returns {Decl[] | null}
 */
function copilotDecls(body) {
  /** @param {any} t @returns {Decl} */
  const decl = (t) => ({ name: String(t.name), description: String(t.description || ""), schema: t.parameters ?? {}, deferred: t.defer_loading === true });
  const decls = (Array.isArray(body?.tools) ? body.tools : []).flatMap((/** @type {any} */ t) =>
    t?.type === "namespace" && /probe/.test(String(t.name)) ? (Array.isArray(t.tools) ? t.tools : []).map(decl) : t?.type === "function" && /^probe[-_]/.test(String(t.name)) ? [decl(t)] : [],
  );
  return decls.length ? decls : null;
}

/**
 * Copilot CLI's own tools by kind, as their descriptions read on 1.0.114 (`standInDeclared`). Its PowerShell runs a
 * command async or detached, read, stopped and listed by three tools of its own; its session's SQLite database holds its
 * to-dos (`todos`, `todo_deps`); its task launches agents that its three agent tools read, write to and list, and a
 * workflow runs many; its session store searches its past sessions, a memory of its own. Its search of a GitHub
 * repository, the web and its tool search are of no kind Filament stands in for.
 * @type {NonNullable<StandInWay["kinds"]>}
 */
const COPILOT_TOOL_KINDS = Object.freeze({
  powershell: ["hands", "background"],
  read_powershell: ["background"],
  stop_powershell: ["background"],
  list_powershell: ["background"],
  apply_patch: ["hands"],
  view: ["hands"],
  rg: ["hands"],
  glob: ["hands"],
  sql: ["checklist"],
  task: ["subagents"],
  read_agent: ["subagents"],
  write_agent: ["subagents"],
  list_agents: ["subagents"],
  run_dynamic_workflow: ["subagents"],
  dynamic_workflows_manage: ["subagents"],
  session_store_sql: ["memory"],
  semantic_code_search: [],
  web_fetch: [],
  tool_search: [],
});

/**
 * Copilot CLI's way on the stand-in (read on 1.0.114): it declares a server's tools as `copilotDecls` reads them,
 * named `<server>-<tool>`, and runs its model's call of one by that name; while its servers connect, its model's call of
 * a tool that is none is answered at once. Its servers over HTTP alone: it refuses one over stdio ("Rejecting
 * non-http/sse MCP server"). Its long result's cut may be lifted by its variable for it
 * (COPILOT_LARGE_OUTPUT_THRESHOLD_BYTES), and the one for the most it keeps besides.
 * @type {StandInWay}
 */
const COPILOT_WAY = {
  model: COPILOT_STAND_IN_MODEL,
  found: (body) => copilotDecls(body),
  wait: (n) => standInCalls(STAND_IN_WAIT_TOOL, {}, n),
  call: (name, args, n) => standInCalls(name, args, n),
  named: (tool) => `probe-${tool}`,
  serve: httpServe,
  deferral: (decls, body, desc) => {
    const deferred = decls.filter((d) => d.deferred).length;
    const search = (Array.isArray(body?.tools) ? body.tools : []).find((/** @type {any} */ t) => t?.type === "tool_search");
    const told = JSON.stringify(body?.input ?? []);
    const at = told.indexOf("mcp_server_id");
    return {
      value: {
        deferred: !!decls.length && deferred === decls.length,
        via: search ? "tool_search" : null,
        whole: desc?.cut === "whole",
        chars: desc?.chars ?? null,
        kept: desc?.kept ?? null,
        withInstructions: `${told}${String(body?.instructions ?? "")}`.includes("PROBE-MCP-INSTRUCTIONS"),
      },
      seen: `${deferred} of the probe server's ${decls.length} tools left to a search (defer_loading) beside ${search ? JSON.stringify(search) : "no tool_search"}; its model told of them as ${JSON.stringify(at < 0 ? "nothing" : told.slice(at, at + 300))}`,
    };
  },
  lifts: {
    threshold: { COPILOT_LARGE_OUTPUT_THRESHOLD_BYTES: "100000000" },
    thresholdAndMax: { COPILOT_LARGE_OUTPUT_THRESHOLD_BYTES: "100000000", COPILOT_LARGE_OUTPUT_MAX_BYTES: "100000000" },
  },
  missing: "Copilot CLI's requests never declared the probe server's tools",
  kinds: COPILOT_TOOL_KINDS,
  // Read on 1.0.114: its words keep its model's lasting output (diagrams, task breakdowns, preferences) in its session
  // workspace's files/, in its own session state, with its own write tools.
  told: { artifacts: { said: /session artifacts may go in the session workspace/i, as: "session workspace (files/)" } },
};

/** Copilot CLI's word in its session of each name its `--excluded-tools` gives that its program knows no tool by. */
const COPILOT_UNKNOWN_SAID = new RegExp(COPILOT_UNKNOWN, "g");

/**
 * Whether Copilot CLI's `--excluded-tools` holds back its own tools of each kind Filament's stand in for, and those each
 * of the person's switches stands for (own-agents.js `COPILOT_HELD`, `COPILOT_HELD_FOR`), with no model called: a
 * session on the stand-in started as Filament starts it plainly, then one started with the very arguments Filament
 * starts it with holding every kind and every switch (`heldAtStart`). A kind is held where it declared some of its
 * tools plainly and none under them, and its program said no name of the kind unknown — a word it says into the
 * session, which the chat leaves out and the record says (`COPILOT_UNKNOWN`); kept as `tools.held.<kind>`, a switch's as
 * `tools.held.switch.<name>`: the names a session's process must start without (`{ "--excluded-tools": names }`), else
 * false. One whose tools it declared none of plainly — another model's, another system's shell — is said, not kept. And
 * its background shells (`tools.held.background`): held only where, the tools that read, stop and list them held back,
 * its PowerShell runs no command async (on 1.0.114 it still does, its words still sending it to read_powershell). What
 * else the arguments moved is said.
 * @param {AgentSpec} agent @returns {Promise<Record<string, Trait>>}
 */
async function copilotHeld(agent) {
  const stand = await responsesStandIn(async (_body, n) => [standInSays("PROBE-DONE", n)], COPILOT_STAND_IN_MODEL);
  const cwd = workFolder({ "README.md": "probe\n" }, "filament-parity-PROBE-FOLDER-");
  /**
   * What a session started with `args` after its own declares to its model, from its turn's first request that names
   * tools, and the names its program said it knows no tool by; null where it made no such request.
   * @param {string} label @param {string[]} args
   */
  const under = async (label, args) => {
    const from = stand.requests.length;
    const s = await open(agent, { cwd, base: stand.base, mcpServers: [], args });
    let said = "";
    try {
      await s.prompt(`PROBE-HELD-${label}`);
      said = s.said();
    } finally {
      await s.close();
    }
    const body = stand.requests.slice(from).find((r) => Array.isArray(r?.tools) && r.tools.length);
    return body ? { tools: declaredOf(body, undefined, []).tools, body, unknown: [...said.matchAll(COPILOT_UNKNOWN_SAID)].map((m) => m[1]) } : null;
  };
  try {
    const plain = await under("plain", []);
    if (!plain) throw new Error("Copilot CLI made no request to the stand-in that declared its tools");
    const all = heldAtStart({ type: "acp", acp: { command: agent.command } }, { subagents: true, checklist: true, memory: true, off: Object.keys(COPILOT_HELD_FOR) });
    if (!all.names.length) throw new Error(`Filament holds nothing of ${agent.command}'s at its start: own-agents.js does not know it as Copilot CLI`);
    const held = await under("all", all.args);
    if (!held) throw new Error("Copilot CLI made no request under the held arguments");
    const moved = plain.tools.filter((n) => !held.tools.includes(n) && !all.names.includes(n));
    if (moved.length) say(`heldBack: ${all.args.join(" ")} also took ${moved.join(", ")} out`);
    /** @type {Record<string, Trait>} */
    const traits = {};
    /** @type {[string, readonly string[]][]} */
    const tries = [...Object.entries(COPILOT_HELD), ...Object.entries(COPILOT_HELD_FOR).map(([sw, names]) => /** @type {[string, readonly string[]]} */ ([`switch.${sw}`, names]))];
    for (const [kind, names] of tries) {
      const without = plain.tools.filter((n) => names.includes(n));
      if (!without.length) {
        say(`heldBack: ${kind}: none of ${names.join(", ")} declared without the arguments either; not kept`);
        continue;
      }
      const left = held.tools.filter((n) => names.includes(n));
      const unknown = held.unknown.filter((n) => names.includes(n));
      traits[`tools.held.${kind}`] = {
        value: !left.length && !unknown.length ? { "--excluded-tools": [...names] } : false,
        probe: "heldBack",
        seen: `without them: ${without.join(", ")}; started as Filament starts it holding every kind and switch (--excluded-tools, ${all.names.length} names): ${left.length ? `${left.join(", ")} still declared` : "none declared"}${unknown.length ? `; it said it knows no tool by ${unknown.join(", ")}` : ""}${moved.length ? `; the arguments also took ${moved.join(", ")} out` : ""}`,
      };
    }
    // Its background shells' readers held back: whether its PowerShell still runs a command in the background.
    const readers = Object.entries(COPILOT_TOOL_KINDS)
      .filter(([, kinds]) => kinds.includes("background") && !kinds.includes("hands"))
      .map(([n]) => n);
    const bg = await under("background", [`--excluded-tools=${readers.join(",")}`]);
    const shell = (Array.isArray(bg?.body?.tools) ? bg.body.tools : []).find((/** @type {any} */ t) => t?.name === "powershell");
    const modes = shell?.parameters?.properties?.mode?.enum;
    const parted = !!bg && !readers.some((n) => bg.tools.includes(n)) && !!shell && !(Array.isArray(modes) && modes.includes("async"));
    traits["tools.held.background"] = {
      value: parted ? { "--excluded-tools": readers } : false,
      probe: "heldBack",
      seen: !bg ? "it made no request with its readers held back" : `with --excluded-tools=${readers.join(",")}: ${readers.filter((n) => bg.tools.includes(n)).join(", ") || "none of them declared"}; its powershell ${Array.isArray(modes) ? `still takes mode ${modes.join(" or ")}` : "takes no mode"}${/read_powershell/.test(String(shell?.description || "")) ? " and its words still name read_powershell" : ""}`,
    };
    return traits;
  } finally {
    stand.close();
    drop(cwd);
  }
}

/** Copilot CLI's own probes, offline (s6 g-probe-others), its model the stand-in for OpenAI's API: no model called, no sign-in used. @type {Record<string, Probe>} */
const COPILOT = {
  limits: (agent) => standInLimits(agent, COPILOT_WAY),
  slow: (agent) => standInSlow(agent, COPILOT_WAY),
  declared: (agent) => standInDeclared(agent, COPILOT_WAY),
  day: (agent) => standInDay(agent, COPILOT_WAY),
  heldBack: (agent) => copilotHeld(agent),
  walkup: (agent) => standInWalkup(agent, COPILOT_WAY),
};

/** The model GLM Agent's stand-in lists: its fast one of those it offers (read on 1.17.1). */
const GLM_STAND_IN_MODEL = "glm-5.3-flash";

/**
 * The variables GLM Agent runs with on the stand-in at `base`, in `home`, a folder of the probe's own (read on 1.17.1):
 * its API there (ACP_GLM_BASE_URL, which its quota's reading follows too) with a key that is none (Z_AI_API_KEY, over
 * the credentials file it otherwise reads from its config folder); its home, config and state folders (XDG_CONFIG_HOME,
 * XDG_STATE_HOME), sessions, AppData and TEMP there; and whatever of Node's would leave this machine sent to a proxy
 * that is none (NODE_USE_ENV_PROXY). @param {string} home @param {string} base @returns {Record<string, string>}
 */
function glmEnv(home, base) {
  return {
    ...homeVars(home),
    XDG_CONFIG_HOME: homeDir(home, ".config"),
    XDG_STATE_HOME: homeDir(home, ".local/state"),
    ACP_GLM_SESSION_DIR: homeDir(home, "sessions"),
    ACP_GLM_BASE_URL: base,
    Z_AI_API_KEY: "probe-not-a-key",
    NODE_USE_ENV_PROXY: "1",
    ...NO_WAY_OUT,
  };
}

/**
 * A session of GLM Agent's (`standIn`): the command Filament starts it by, in a home of the probe's own (`glmEnv`),
 * its model the stand-in for Z.AI's Chat Completions API, without the person's own settings of it (ACP_GLM_*, Z_AI_*).
 * @param {AgentSpec} agent @param {OpenOptions} o @returns {Promise<Session>}
 */
function glmOpen(agent, o) {
  return standInSession(agent, o, {
    model: GLM_STAND_IN_MODEL,
    home: "filament-parity-glm-home-",
    chat: true,
    way: (home, base) => {
      const env = glmEnv(home, base);
      return { args: [], env, unset: startsWithout(env, Object.keys(process.env).filter((k) => /^(ACP_GLM_|Z_AI_)/i.test(k) && !Object.hasOwn(env, k))) };
    },
  });
}

/**
 * The probe server's tools as a request of GLM Agent's declares them (read on 1.17.1): up front, each a function of the
 * request's own by the tool's own name (any character but a letter, a digit, `_` or `-` made `_`). Null where none is
 * there. @param {any} body @returns {Decl[] | null}
 */
function glmDecls(body) {
  const decls = (Array.isArray(body?.tools) ? body.tools : [])
    .filter((/** @type {any} */ t) => t?.type === "function" && /probe/i.test(String(t.function?.name)))
    .map((/** @type {any} */ t) => ({ name: String(t.function.name), description: String(t.function.description || ""), schema: t.function.parameters ?? {}, deferred: false }));
  return decls.length ? decls : null;
}

/**
 * GLM Agent's way on the stand-in (read on 1.17.1): it declares a server's tools up front as `glmDecls` reads them, and
 * runs its model's call of one by that name; while its servers connect, its model's call of a tool that is none is
 * answered at once. Its servers over HTTP, as Filament's door is given it (it takes stdio too).
 * @type {StandInWay}
 */
const GLM_WAY = {
  api: "chat",
  model: GLM_STAND_IN_MODEL,
  found: (body) => glmDecls(body),
  wait: (n) => standInCalls(STAND_IN_WAIT_TOOL, {}, n),
  call: (name, args, n) => standInCalls(name, args, n),
  named: (tool) => tool,
  serve: httpServe,
  deferral: (decls, body, desc) => ({
    value: { deferred: false, via: null, whole: desc?.cut === "whole", chars: desc?.chars ?? null, kept: desc?.kept ?? null, withInstructions: JSON.stringify(body?.messages ?? []).includes("PROBE-MCP-INSTRUCTIONS") },
    seen: `the probe server's ${decls.length} tools declared up front, functions of the request's own`,
  }),
  missing: "GLM Agent's requests never declared the probe server's tools",
};

/** GLM Agent's own probes, offline (s6 g-probe-others), its model the stand-in for Z.AI's API: no model called, no key used. @type {Record<string, Probe>} */
const GLM = { limits: (agent) => standInLimits(agent, GLM_WAY), slow: (agent) => standInSlow(agent, GLM_WAY), declared: (agent) => standInDeclared(agent, GLM_WAY), day: (agent) => standInDay(agent, GLM_WAY), walkup: (agent) => standInWalkup(agent, GLM_WAY) };

/** @type {Record<string, Record<string, Probe>>} */
const PROBES = { "claude-code": { ...GENERIC, ...CLAUDE }, codex: { ...GENERIC, ...CODEX }, "antigravity-acp": { ...GENERIC, ...AGY }, "grok-build": GROK, "github-copilot-cli": COPILOT, "glm-acp-agent": GLM };


// Only the local stand-in gets an opening. A normal discovery session here would use the person's profile.
async function retentionProbe(id, { following = 0, largeTools = false, ends = false } = {}) {
  const agent = { ...AGENTS[id], command: installedCommand(id, AGENTS[id].command) };
  const cwd = workFolder({ "sample.txt": "first line\n" + channelMarks.tool });
  const home = workFolder({}, "filament-parity-retention-");
  const homes = [cwd, home];
  let stand, hooks, session;
  const post = (event) => event === "PostToolUse" ? { hookSpecificOutput: { hookEventName: event, additionalContext: channelMarks.hook } } : {};
  let compacting = false;
  const timeout = 60_000;
  const prompt = channelMarks.prompt + " " + "standing memory ".repeat(128) + "end of the request";
  const earlier = ends ? ["P".repeat(8000)] : following ? ["early 0", "early 1", "early 2"] : [];
  const later = ends ? ["T".repeat(32000)] : following ? Array.from({ length: 5 }, (_, i) => {
    const size = Math.floor(following / 5) + (i < following % 5 ? 1 : 0);
    return "extra request " + i + " " + "x".repeat(size);
  }) : [];
  const results = largeTools ? later.map((_, i) => ("tool-data-" + i + "\n").repeat(1150)) : [];
  /** @type {(() => Promise<void>) | undefined} */
  let duringWake;
  try {
    if (id === "claude-code") {
      stand = await claudeStandIn((body, n) => n === 1
        ? [{ type: "tool_use", name: "Bash", input: { command: `printf '%s%s' '${channelMarks.tool.slice(0, 6)}' '${channelMarks.tool.slice(6)}'` } }]
        : [{ type: "text", text: "done" }], { summary: () => "<summary>" + channelMarks.summary + "</summary>" });
      hooks = await hookServer(post);
      const settings = { hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "http", url: hooks.base + "/PostToolUse", timeout: 10 }] }] } };
      const meta = { systemPrompt: { append: channelMarks.system, snapshot: false }, claudeCode: { options: { settings } } };
      session = await open(agent, { cwd, meta, promptMs: timeout, ...onClaudeStandIn(stand.base, home, { ...homeAt(home), ...NO_WAY_OUT }) });
      await session.prompt(prompt);
      await session.prompt("/compact");
    } else if (id === "codex") {
      stand = await modelStandIn(async (body, n) => {
        if (duringWake) await duringWake();
        if (compacting) return [standInSays(channelMarks.summary, n)];
        if (n === 1) return [standInCommand(body, n, process.platform === "win32" ? "Get-Content sample.txt" : "cat sample.txt")];
        return [standInSays("done", n)];
      });
      hooks = await hookToolServer(post);
      const config = 'model_provider = "parity-probe"\n[model_providers.parity-probe]\nname = "parity probe"\nbase_url = "' + stand.base + '"\nwire_api = "responses"\n';
      writeFileSync(join(home, "config.toml"), config);
      const thread = { developerInstructions: channelMarks.system, config: { "features.retain_client_developer_messages": false, ["mcp_servers." + FILAMENT_SERVER]: { url: hooks.url } } };
      session = await open({ ...agent, env: { ...NO_WAY_OUT, ...homeAt(home) } }, { cwd, home, hooked: true, thread, promptMs: timeout });
      const { proc, threadId } = session;
      if (!proc || !threadId) throw new Error("Codex did not open a thread");
      const beside = { type: "message", role: "developer", content: [{ type: "input_text", text: channelMarks.developer }] };
      await proc.request("thread/inject_items", { threadId, items: [beside] }, timeout);
      await session.prompt(prompt);
      compacting = true;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Codex did not compact")), timeout);
        proc.on("notification", (method, params) => {
          if (method !== "turn/completed" || params?.threadId !== threadId) return;
          clearTimeout(timer);
          if (params.turn?.status === "completed") resolve(null);
          else reject(new Error("Codex failed to compact"));
        });
        proc.request("thread/compact/start", { threadId }, timeout).catch(reject);
      });
      compacting = false;
    } else {
      let high = false;
      let called = false;
      let sent = false;
      const held = () => high && !following && !ends ? 1_100_000 : 1;
      const gemini = id === "antigravity-acp";
      const mainRequests = [];
      results.forEach((text, i) => writeFileSync(join(cwd, i + ".txt"), text));
      const reply = (body, n) => {
        const rows = body.input || body.messages || body.contents || [];
        const tool = id === "github-copilot-cli" ? "view" : "read_file";
        const tools = body.tools?.[0]?.functionDeclarations || body.tools || [];
        const main = tools.some(t => (t.function || t).name === tool);
        const first = main && JSON.stringify(rows).includes(channelMarks.prompt);
        const summary = sent && /summari[sz]e|summary|compact (the|this) conversation/i.test(JSON.stringify(rows.at(-1)));
        if (main && !summary) mainRequests.push(body);
        high = false;
        const extra = largeTools && main && /extra request ([0-4]) /.exec(JSON.stringify(rows.at(-1)));
        if (extra) return [standInCalls(tool, { path: join(cwd, extra[1] + ".txt") }, n)];
        if (first && !called) {
          called = true;
          const key = gemini ? "Path" : id === "grok-build" ? "target_file" : "path";
          const args = { [key]: join(cwd, "sample.txt") };
          return [gemini ? { functionCall: { name: tool, args } } : standInCalls(tool, args, n)];
        }
        high = first && !sent;
        if (high) sent = true;
        const text = summary ? channelMarks.summary : "done";
        return [gemini ? { text } : standInSays(text, n)];
      };
      if (gemini) {
        stand = await geminiStandIn(reply, held);
        const hook = workFolder({}, "filament-parity-retention-hook-");
        homes.push(hook);
        mkdirSync(join(hook, ".agents"));
        const out = { injectSteps: [{ systemMessage: { systemMessage: channelMarks.hook } }] };
        const once = `const fs=require("node:fs");process.stdin.resume();process.stdin.on("end",()=>{const flag=__dirname+"/fired";const first=!fs.existsSync(flag);fs.writeFileSync(flag,"");process.stdout.write(JSON.stringify(first?${JSON.stringify(out)}:{}))});`;
        writeFileSync(join(hook, ".agents", "hook.cjs"), once);
        const handler = { type: "command", command: `"${process.execPath}" hook.cjs`, timeout: 10 };
        writeFileSync(join(hook, ".agents", "hooks.json"), JSON.stringify({ probe: { PreInvocation: [handler] } }));
        const params = { additionalDirectories: [hook], _meta: { antigravity: { systemPrompt: { append: channelMarks.system } } } };
        session = await agyOnStandIn(agent, stand.base, homes, { cwd, params, env: { ...homeAt(home), ...NO_WAY_OUT }, promptMs: timeout });
      } else {
        if (!agent.standIn) throw new Error("No local stand-in for " + id);
        stand = id === "glm-acp-agent" ? await chatStandIn(reply, GLM_STAND_IN_MODEL, held)
          : await responsesStandIn(reply, id === "github-copilot-cli" ? COPILOT_STAND_IN_MODEL : XAI_STAND_IN_MODEL, held);
        session = await open(agent, { cwd, base: stand.base, env: NO_WAY_OUT, promptMs: timeout });
      }
      for (const text of earlier) await session.prompt(text);
      await session.prompt(prompt);
      for (const text of later) await session.prompt(text);
      if (largeTools && !results.every(t => JSON.stringify(mainRequests.at(-1)).includes(JSON.stringify(t).slice(1, -1)))) throw new Error("Incomplete tool returns before compaction");
      if (gemini || id === "github-copilot-cli") await session.prompt("/compact");
      stand = { ...stand, requests: mainRequests };
    }
    await session.prompt(channelMarks.next);
    const value = retention(stand.requests, prompt);
    if (!value.tool) throw new Error("No marked tool return before compaction");
    const version = String(session.init?.agentInfo?.version || "unknown");
    const history = earlier.length ? retainedPrompts(stand.requests, [...earlier, prompt, ...later]) : null;
    const input = ends ? JSON.stringify(stand.requests.at(-1).input) : "";
    const stretches = ends ? { first: input.match(/P{10,}/)?.[0].length || 0, last: input.match(/T{10,}/)?.[0].length || 0 } : null;
    let wake;
    if (id === "codex") {
      const { proc, threadId, prompt } = session;
      if (!proc || !threadId) throw new Error("Codex did not open a thread");
      const inject = (text) => proc.request("thread/inject_items", { threadId, items: [{ type: "message", role: "developer", content: [{ type: "input_text", text }] }] }, timeout);
      const first = stand.requests.length;
      const start = "PROBE-WAKE-416C", steer = "PROBE-STEER-29CD";
      await inject(start);
      // Hold the first response until the blank steer is accepted. Check both samples at the provider.
      let steered = false;
      duringWake = async () => {
        duringWake = undefined;
        await inject(steer);
        await prompt("");
        steered = true;
      };
      let started = true;
      try { await prompt("", true); }
      catch (/** @type {any} */ e) {
        if (typeof e.code !== "number") throw e;
        started = false;
        await prompt("Continue.");
      }
      const arrived = (n, mark) => stand.requests[first + n]?.input?.some((m) => m.role === "developer" && JSON.stringify(m).includes(mark));
      wake = { emptyStart: started && !!arrived(0, start), blankSteer: steered && !!arrived(1, steer) };
    }
    return { version, model: session.model, value, history, stretches, extraToolChars: results.join("").length, wake };
  } finally {
    try {
      await session?.close();
    } finally {
      hooks?.close();
      stand?.close();
      for (const dir of homes) drop(dir);
    }
  }
}

async function lifetimeProbe() {
  const agent = AGENTS["claude-code"];
  const key = "CLAUDE_CODE_PROMPT_CACHE_TTL";
  const upstream = { id: "claude-code", name: "Claude Code", type: "acp", acp: { command: agent.command } };
  const value = {};
  let initResult, model = "unknown";
  for (const which of ["1h", "5m", "unset", "chat", "worker", "job"]) {
    const cwd = workFolder();
    const home = workFolder({}, "filament-parity-lifetime-");
    let stand, session;
    try {
      stand = await claudeStandIn(() => [{ type: "text", text: "OK" }]);
      const opts = onClaudeStandIn(stand.base, home, { ...homeAt(home), ...NO_WAY_OUT });
      const defaults = claudeSessionDefaults({ cwd, env: { ...process.env, ...opts.env } });
      if (defaults.ownTtl) throw new Error("Claude Code cache overrides would affect this probe");
      const direct = ["1h", "5m", "unset"].includes(which);
      const meta = direct ? { claudeCode: { options: { env: which === "unset" ? {} : { [key]: which } } } }
        : planToolset({
          acp: upstream.acp, upstream, proc: { initResult }, profile: readProfile(initResult),
          turn: { bridge: "prompts", sessionPurpose: which }, fullBridge: false, cwd,
          mcpBase: null, memoryWanted: false, existingToken: null, notes: [], ...defaults,
        }).sessionMeta._meta;
      session = await open(agent, { cwd, ...opts, meta, promptMs: 45_000 });
      if (initResult && initResult.agentInfo?.version !== session.init?.agentInfo?.version) throw new Error("Claude Code changed during the probe");
      initResult = session.init;
      model = session.model;
      await session.prompt("Return OK.");
      if (stand.requests.length !== 1) throw new Error(`Expected one main request for ${which}`);
      const markers = [];
      JSON.stringify(stand.requests[0], (name, data) => {
        if (name === "cache_control" && data?.type === "ephemeral") markers.push(data.ttl ?? null);
        return data;
      });
      if (!markers.length) throw new Error(`No cache markers for ${which}`);
      value[which] = { option: meta?.claudeCode?.options?.env?.[key] ?? null, markers };
    } finally {
      try {
        await session?.close();
      } finally {
        stand?.close();
        drop(cwd);
        drop(home);
      }
    }
  }
  return { version: String(initResult?.agentInfo?.version || "unknown"), model, value };
}

async function main() {
  const rest = process.argv.slice(2);
  /** An option's value, or null. @param {string} name */
  const option = (name) => (rest.includes(name) ? String(rest[rest.indexOf(name) + 1] || "") || null : null);
  // `--upstream <id>`: the agent Filament's configuration starts for that upstream, as it starts it, the record kept by
  // the upstream's id; an agent no probes here are written for takes the generic ones.
  const only = rest.includes("--only") ? String(rest[rest.indexOf("--only") + 1] || "").split(",").filter(Boolean) : null;
  const channels = only?.includes("retention");
  const lifetime = only?.includes("lifetime");
  const isolated = channels || lifetime;
  if (isolated && (rest.includes("--upstream") || only?.length !== 1 || rest.includes("--home"))) throw new Error("Run this probe alone with the installed agent");
  if (lifetime && rest[0] !== "claude-code") throw new Error("The lifetime probe needs claude-code");
  const upstream = option("--upstream");
  const id = upstream || rest[0];
  const agent = upstream ? agentOfUpstream(upstream, option("--data") || appDataDir()) : id ? AGENTS[id] : undefined;
  // An agent whose own probes run on a stand-in (`standIn`) takes the generic ones as an upstream, run as configured.
  const probes = upstream ? (AGENTS[upstream]?.standIn ? GENERIC : PROBES[upstream] || GENERIC) : id ? PROBES[id] : undefined;
  if (!id || !agent || !probes) {
    say(`usage: node scripts/parity-probe.mjs <${Object.keys(AGENTS).join("|")}> [--only a,b] [--offline] [--write], or --upstream <id> [--data <folder>] [--only a,b] [--write]`);
    process.exit(2);
  }
  // An instruction file above the folders its agents work in would reach them with what each probe gives them.
  const theirs = aboveWork();
  if (theirs.length) {
    say(`instruction files stand above ${WORK_SCRATCH}, where the probes' agents work, and their programs read them: ${theirs.join(", ")}`);
    process.exit(2);
  }
  if (rest.includes("--home")) accountHome = String(rest[rest.indexOf("--home") + 1] || "") || null;
  const names = Object.keys(probes).filter((n) => !only || only.includes(n));
  /** @type {Record<string, Trait>} */
  const traits = {};
  let version = "unknown";
  let model = "unknown";
  // The version and model the probes run on, from a session of their own that asks nothing, read first: an offline
  // probe reads the records of that version (`probedVersion`). And for an ACP agent, the session methods its
  // initialize declares, which the conformance harness's stage declares as it plays the agent. With `--offline`, every
  // probe run on a stand-in, Antigravity's opens on one too (`agyOnStandIn`, a home of the probe's own): nothing of the
  // run lands in the person's own app data.
  const stand = !isolated && rest.includes("--offline") && agent.acpOnly ? await geminiStandIn("PROBE-DONE") : null;
  /** @type {string[]} */
  const standHomes = [];
  if (lifetime) {
    const result = await lifetimeProbe();
    version = result.version;
    model = result.model;
    traits["cache.lifetime"] = { value: result.value, probe: "lifetime", seen: "Direct options then planToolset for chat, worker and job. Null means the option or marker ttl was absent." };
  } else if (channels) {
    const result = await retentionProbe(id);
    version = result.version;
    model = result.model;
    if (id === "antigravity-acp" || id === "github-copilot-cli") {
      // The newest prompt may survive even where older ones are excerpted or dropped.
      const trials = [];
      for (const following of id === "github-copilot-cli" ? [50, 27814, 27815, 30000] : [6000, 12000, 30000]) {
        const large = following === 50;
        const trial = await retentionProbe(id, { following, largeTools: large });
        if (trial.version !== version) throw new Error("Agent version changed during probe");
        trials.push({ ...trial.history, ...(large ? { extraToolChars: trial.extraToolChars } : {}), ...trial.value.prompt });
      }
      traits["compaction.olderPrompt"] = { value: trials, probe: "retention", seen: "Nine prompts then /compact. Kept lists whole prompts by number. The marked prompt is number four (2,085 characters)." };
      if (id === "github-copilot-cli") {
        const trial = await retentionProbe(id, { ends: true });
        if (trial.version !== version) throw new Error("Agent version changed during probe");
        traits["compaction.promptEnds"] = { value: trial.stretches, probe: "retention", seen: "Characters left of an 8,000-character first user prompt and a 32,000-character last one, with the marked prompt between them" };
      }
    }
    traits["compaction.channels"] = { value: result.value, probe: "retention" };
    if (result.wake) {
      traits["wake.emptyStart"] = { value: result.wake.emptyStart, probe: "retention", seen: "A developer item reached the provider with turn/start input []." };
      traits["wake.blankSteer"] = { value: result.wake.blankSteer, probe: "retention", seen: "A second developer item arrived on the next sample after turn/steer with one empty text item." };
    }
  } else try {
    const cwd = workFolder();
    const s = stand ? await agyOnStandIn(agent, stand.base, standHomes, { cwd }) : await open(agent, { cwd });
    version = String(s.init?.agentInfo?.version || programVersion(agent));
    probedVersion = version;
    model = s.model;
    // Declared as Filament's profile reads them (profile.js `present`): a method set to null or false is none.
    const sc = s.init?.agentCapabilities?.sessionCapabilities || {};
    if (agent.kind !== "codex") traits["acp.sessionCapabilities"] = { value: Object.keys(sc).filter((k) => sc[k] != null && sc[k] !== false).sort(), probe: "init" };
    // The ways it takes an MCP server besides stdio (`mcpCapabilities`: http, sse), as Filament reads them (toolset.js
    // `httpMcpOf`): none declared, the field left out, is null.
    const mc = s.init?.agentCapabilities?.mcpCapabilities;
    if (agent.kind !== "codex") traits["acp.mcpCapabilities"] = { value: mc && typeof mc === "object" ? Object.keys(mc).filter((k) => mc[k] === true).sort() : null, probe: "init" };
    await s.close();
    drop(cwd);
  } catch {
  } finally {
    stand?.close();
    for (const h of standHomes) drop(h);
  }
  for (const [i, name] of names.entries()) {
    say(`${i + 1}/${names.length} ${name}…`);
    const at = Date.now();
    try {
      Object.assign(traits, await probes[name](agent));
      say(`${name}: done in ${Math.round((Date.now() - at) / 1000)} s`);
    } catch (/** @type {any} */ e) {
      traits[`${name}.failed`] = { value: String(e?.message || e), probe: name };
      say(`${name}: failed: ${e?.message || e}`);
    }
  }
  if (grokCopy) drop(dirname(grokCopy));
  if (copilotPackages) drop(copilotPackages);
  // The day as the person's calendar has it (en-CA writes it YYYY-MM-DD); each trait probed now says it.
  const today = new Date().toLocaleDateString("en-CA");
  for (const t of Object.values(traits)) t.at = today;
  const places = machinePlaces();
  const record = withoutPlaces({ agent: id, version, model, probedAt: today, traits }, places);
  if (rest.includes("--write")) {
    if (isolated && !/^\d+(\.\d+)+$/.test(version)) throw new Error("Missing agent version");
    const dir = join(ROOT, "test", "fixtures", "agent-traits");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${id}@${version}.json`);
    // A version's first record starts from the newest kept below it, whose traits hold until a probe of this one says
    // otherwise (core/parity/traits.js `recordAt`, which reads a version's record alone): each keeps the day it was probed.
    const below = readdirSync(dir)
      .map((f) => /^(.+)@(.+)\.json$/.exec(f))
      .filter((m) => !!m && m[1] === id && versionOrder(m[2], version) < 0)
      .sort((a, b) => versionOrder(/** @type {RegExpExecArray} */ (a)[2], /** @type {RegExpExecArray} */ (b)[2]))
      .pop();
    const kept = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
    const previous = !kept && !isolated && below ? JSON.parse(readFileSync(join(dir, below[0]), "utf8")) : null;
    const partial = kept?.partial || (!kept && (isolated || previous?.partial));
    // The record's day and model are its first probe's (a run of offline probes alone ran on no model of the agent's);
    // the traits probed since carry their own day. What it kept is written without this machine's folders too.
    const whole = { ...record, ...(partial ? { partial: true } : {}), model: kept?.model || model, probedAt: kept?.probedAt || today, traits: { ...(kept?.traits || previous?.traits || {}), ...record.traits } };
    writeFileSync(file, JSON.stringify(withoutPlaces(whole, places), null, 2) + "\n");
    say(`kept in ${file}`);
    if (channels) writeChannels();
    // The tool limits Filament ships are the records': written again from them as one is kept.
    if (writeToolLimits()) say(`the tool limits Filament ships written again from the records: ${TABLE_FILE}`);
  }
  process.stdout.write(JSON.stringify(record, null, 2) + "\n");
}

// The folders still being removed are waited for: process.exit would cut their removal off.
main()
  .finally(() => Promise.all(dropping))
  .then(
    () => process.exit(0),
    (e) => {
      say(String(e?.stack || e));
      process.exit(1);
    },
  );

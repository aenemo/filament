// @ts-check
// The conformance harness's stage (the parity program, c3): one Filament with every kind of agent it runs, each a fake
// that logs what its program was handed — Claude Code's adapter (fake-acp-agent.mjs under FAKE_ACP_CLAUDE), Codex's
// app server, Antigravity's agy and GLM Agent (the same fake behind a program of their name), an ACP agent
// Filament knows nothing of, and Filament's own loop on a scripted model — and what each was handed read back as the harness's
// observations (src/core/parity/harness.js): each at the boundary it crossed, in the session it went to. It keeps a
// machine for its agents, a second Filament paired as the person's desktop app pairs one, so every chat's agent tool,
// background command and thread tool take machine, as the person's would.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONTEXT_HEAD, PROMPT_HEAD, UPDATE_HEAD } from "../../src/adapters/agents/context.js";
import { MCP_DOOR } from "../../src/core/mcp-door.js";
import { COMPACTION_SYSTEM } from "../../src/app/sessions/compaction.js";
import { FORK_SUMMARY_INSTRUCTION } from "../../src/app/sessions/compactor.js";
import { trait } from "../../src/core/parity/traits.js";
import { callClock } from "../../src/core/call-clock.js";
import { carryOnParts } from "../../src/core/relay-words.js";
import { toolLimitsOf } from "../../src/core/tool-limits.js";
import { traitsOf } from "./records.js";
import { projectIdOf } from "../../src/core/project-id.js";
import { EVIDENCE_HEAD } from "../../src/services/memory/brain.js";
import { newGoal } from "../../src/services/memory/goal.js";
import { createMachines } from "../../src/services/machines/index.js";
import { agentsMachines } from "../../src/app/agent/tools.js";
import { FAKE_ACP_AGENT, FIXTURES, TEST_CLOCK, anthropicReply, fakeUpstream, startApp, copyFakeAcp } from "../helpers/app.js";
import { scratchDir } from "../helpers/scratch.js";
import { keptForAgents } from "../helpers/two-machines.js";
import { removeDirs, until } from "../helpers/wait.js";
import { NODE } from "../helpers/runtime.js";

/** @typedef {import("../../src/core/parity/harness.js").Observation} Observation */
/** @typedef {import("../../src/core/parity/contract.js").SessionKind} SessionKind */

/**
 * How much faster than the agents' own the stage's clocks on a call run (s6 g-time): each fake plays its probed clock on
 * a `~clocked` call this much faster (fixtures/agent-clock.mjs), and Filament's on a chat server's call, for an agent a
 * probe measured, keeps step with it — a 6-minute call takes 18 s.
 */
export const CALL_SCALE = 0.05;
/**
 * Filament's clock on a call of the agent's (core/call-clock.js), as the stage runs it: an agent's that a probe measured
 * at the stage's scale, as its fake plays its own; one that none measured as Filament keeps it, its fake playing none.
 * @type {typeof callClock}
 */
const stageClock = (limits, o) => {
  const c = callClock(limits, o);
  if (!limits?.calls) return c;
  // The hand-back's margin before the clock kept at 2 s at least, as a scaled one would leave a moment: the agent's
  // answer has to travel back under the load of a whole run.
  const patienceMs = c.patienceMs * CALL_SCALE;
  const handBackMs = c.handBackMs == null ? null : Math.max(1_000, patienceMs - Math.max((c.patienceMs - c.handBackMs) * CALL_SCALE, 2_000));
  return { beatMs: c.beatMs == null ? null : c.beatMs * CALL_SCALE, patienceMs, handBackMs };
};

/** The words a sub-agent of Filament's loop is opened with: its requests are its own session's. */
export const SUB_LOOP = "You are a sub-agent run by Filament";
/** Where one part of a coding agent's prompt ends and the next begins (context.js `ahead`). */
const PART = "\n\n---\n";

/**
 * The chat's servers' tools the native loop's request declares (`mcp__<server>__<tool>`, mcp-client.js toolNameFor), as
 * its model has them: under the name the loop gave each, its words and its schema as sent. The loop is the program, so
 * nothing of them is cut past what it sent.
 * @param {any[]} tools @returns {import("../../src/core/model-tools.js").ModelTool[]}
 */
const nativeModel = (tools) =>
  tools.flatMap((t) => {
    const m = /^mcp__(.+?)__(.+)$/.exec(String(t?.name || ""));
    return m ? [{ server: m[1], tool: m[2], reach: /** @type {const} */ ("declared"), name: t.name, own: t.name, renamed: false, description: String(t.description ?? ""), schema: t.input_schema ?? null, cut: [], why: "" }] : [];
  });
/**
 * A tool's fields as a coding agent's fake logs them (fixtures/fake-acp-agent.mjs `paramsOf`): each one's path, a nested
 * one's by its dots and a list's items' by `[]`, to its description.
 * @param {any} schema @param {string} [at] @param {Record<string, string>} [out] @returns {Record<string, string>}
 */
const paramsOf = (schema, at = "", out = {}) => {
  for (const [k, v] of Object.entries(schema?.properties || {})) {
    const p = at ? `${at}.${k}` : k;
    if (typeof v?.description === "string") out[p] = v.description;
    paramsOf(v, p, out);
    if (v?.items) paramsOf(v.items, `${p}[]`, out);
  }
  return out;
};
/** JSON lines of a file, oldest first. @param {string} file @returns {any[]} */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/**
 * The words the stage plants, each where an item's text comes from: the project's instruction files of each kind an
 * agent may read itself, the person's own, the chat's session instructions, a rule in memory, the goal.
 */
export const PLANTED = Object.freeze({
  agentsMd: "PARITY-AGENTS-MD: keep functions short.",
  claudeMd: "PARITY-CLAUDE-MD: prefer small commits.",
  claudeRules: "PARITY-CLAUDE-RULES: name tests after behaviour.",
  claudeLocalMd: "PARITY-CLAUDE-LOCAL: the local server is on port 4000.",
  geminiMd: "PARITY-GEMINI-MD: keep the changelog current.",
  yours: "PARITY-YOURS: write British English.",
  session: "PARITY-SESSION: answer in short paragraphs.",
  memory: "PARITY-MEMORY: run the linter before every commit here.",
  goal: "PARITY-GOAL: ship the parser",
  // A skill of the project's `.claude/skills`, Claude Code's own folder, which the person added to their Library too.
  ownSkill: "parity-tidy",
});

/** @param {string} path @param {any} body */
const put = (path, body) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body, null, 2));
};

/**
 * A marketplace of Claude Code's kind under a stand-in home folder, as the person's would be, with one plugin: hooks at
 * a chat's start, on each prompt, after each call and at a turn's end (fixtures/claude-hook.mjs), and a skill.
 * @param {string} home
 */
function plantPlugin(home) {
  const market = join(home, ".claude", "plugins", "marketplaces", "acme");
  put(join(home, ".claude", "plugins", "known_marketplaces.json"), { acme: { source: { source: "github", repo: "acme/plugins" }, installLocation: market } });
  put(join(market, ".claude-plugin", "marketplace.json"), { name: "acme", plugins: [{ name: "nudge", source: "./plugins/nudge" }] });
  const dir = join(market, "plugins", "nudge");
  put(join(dir, ".claude-plugin", "plugin.json"), { name: "nudge", version: "1.0.0", description: "Context at the start and on each message" });
  copyFileSync(join(FIXTURES, "claude-hook.mjs"), join(dir, "hook.mjs"));
  const run = 'node "${CLAUDE_PLUGIN_ROOT}/hook.mjs"';
  put(join(dir, "hooks", "hooks.json"), {
    hooks: {
      SessionStart: [{ matcher: "startup", hooks: [{ type: "command", command: run }] }],
      UserPromptSubmit: [{ hooks: [{ type: "command", command: run }] }],
      PostToolUse: [{ hooks: [{ type: "command", command: run }] }],
      Stop: [{ hooks: [{ type: "command", command: run }] }],
    },
  });
  put(join(dir, "skills", "wave", "SKILL.md"), "---\nname: wave\ndescription: Wave at the developer\n---\nWave from the plugin.");
}

/**
 * The words of Antigravity's own skill (`plantAgySkill`): about 2 KB, lighter than Filament's heaviest own tools, which
 * its split of agy's budget declares whole — so a split that left the skill out would have the play, filling the lightest
 * first, drop one of them.
 */
export const AGY_SKILL_WORDS = `Keeps the person's release notes in the form their project uses: ${Array.from({ length: 30 }, (_, i) => `section ${i + 1} names what changed, why, and who it touches`).join("; ")}.`;

/**
 * A skill of Antigravity's own, where agy reads its own by itself (`<gemini-dir>/skills`, its folder the stand-in
 * home's `.gemini`): it shares agy's budget for its servers' tools (s6 g-agy), so Filament's split of that budget weighs
 * it as the session opens, and the judge plays it beside the tools its fake was served (tools.js `reachedOf`).
 * @param {string} home
 */
function plantAgySkill(home) {
  put(join(home, ".gemini", "skills", "release-notes", "SKILL.md"), `---\nname: release-notes\ndescription: ${AGY_SKILL_WORDS}\n---\nWrite the notes.\n`);
}

/** A request's system prompt as one text. @param {any} body */
export const systemOf = (body) => (Array.isArray(body?.system) ? body.system.map((/** @type {any} */ b) => b?.text ?? "").join("\n") : String(body?.system || ""));
/** A message's text blocks. @param {any} m @returns {string[]} */
const textsOf = (m) => (typeof m?.content === "string" ? [m.content] : (m?.content || []).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => String(b.text)));
/**
 * Words with memory's quotes from past sessions taken out: the stage's other chats are past sessions to memory, and a
 * quote of what another step brought about arrived in no turn of this one's. @param {string} text
 */
const unquoted = (text) => {
  for (let at = text.indexOf(EVIDENCE_HEAD); at >= 0; at = text.indexOf(EVIDENCE_HEAD, at)) {
    const rest = text.slice(at).split("\n");
    let n = 1;
    while (n < rest.length && rest[n].startsWith("- [")) n++;
    text = text.slice(0, at) + rest.slice(n).join("\n");
  }
  return text;
};
/** A step's observations, their words past memory's quotes. @param {Observation[]} out */
const withoutQuotes = (out) => out.map((o) => (o.text == null ? o : { ...o, text: unquoted(o.text) }));
/** A message as a request holds it, past the cache marks that move from request to request. @param {any} m */
const asHeld = (m) => JSON.stringify(m, (k, v) => (k === "cache_control" ? undefined : v));
/** A tool result's words. @param {any} b */
const resultText = (b) => (typeof b.content === "string" ? b.content : (b.content || []).map((/** @type {any} */ c) => c?.text ?? "").join(""));

/**
 * A prompt's parts at the boundaries they crossed: the standing context ahead of a first prompt, an update to it, and
 * the rest — the person's words with Filament's blocks on them.
 * @param {string} text @returns {{ boundary: "first-prompt" | "update" | "prompt", text: string }[]}
 */
export function promptParts(text) {
  return text.split(PART).map((part) => ({ boundary: part.startsWith(CONTEXT_HEAD) ? "first-prompt" : part.startsWith(UPDATE_HEAD) ? "update" : "prompt", text: part }));
}

/**
 * What Filament said beside a prompt (context.js `besidePrompt`), as `promptParts` reads a prompt's: the standing
 * context or an update to it, then its blocks for the message under their head.
 * @param {string} text @returns {ReturnType<typeof promptParts>}
 */
export function besideParts(text) {
  const at = text.startsWith(PROMPT_HEAD) ? 0 : text.indexOf(`\n\n${PROMPT_HEAD}`);
  return [...promptParts(at < 0 ? text : text.slice(0, at)), ...(at < 0 ? [] : [{ boundary: /** @type {const} */ ("prompt"), text: text.slice(at).trimStart() }])].filter((p) => p.text);
}

/**
 * A program named as an agent's on Windows is an npm shim: the fake beside a `.cmd` of that name, whose script Filament runs
 * with its own Node; elsewhere a script.
 * @param {string} root @param {string} name
 */
function programNamed(root, name) {
  const dir = join(root, name);
  mkdirSync(dir);
  if (process.platform === "win32") {
    copyFakeAcp(dir);
    writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(dir, `${name}.cmd`);
  }
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${NODE}" "${FAKE_ACP_AGENT}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
}

/**
 * Where a step began reading: how much each log held then.
 * @typedef {{ seen: number, up: number }} Mark
 */

/**
 * The stage, running. `brain` scripts the native loop's model for the steps that follow; `say` sends a turn and waits
 * for its end; `observe` reads what an agent was handed since a mark.
 */
export async function openStage() {
  // In the run's own scratch folder: a run that never reaches `stop` leaves it to the next run's sweep (t-parity-leak).
  const root = scratchDir("filament-parity-");
  const projDir = join(root, "project");
  mkdirSync(projDir);
  // The project's instruction files, of every kind an agent may read itself, and the person's own.
  put(join(projDir, "AGENTS.md"), PLANTED.agentsMd);
  put(join(projDir, "CLAUDE.md"), PLANTED.claudeMd);
  put(join(projDir, ".claude", "rules", "parity.md"), PLANTED.claudeRules);
  put(join(projDir, "CLAUDE.local.md"), PLANTED.claudeLocalMd);
  put(join(projDir, "GEMINI.md"), PLANTED.geminiMd);
  put(join(root, "yours.md"), PLANTED.yours);
  put(join(root, "skills", "greet", "SKILL.md"), "---\nname: greet\ndescription: Greet the developer by name\ntriggers: [hello, greet]\n---\nSay hello by name.");
  put(join(projDir, ".claude", "skills", PLANTED.ownSkill, "SKILL.md"), `---\nname: ${PLANTED.ownSkill}\ndescription: Tidy the stage's project\n---\nPut things back where they were.`);
  mkdirSync(join(root, "extra"));
  // The project is a git repository with a commit, as a person's is: a task's check runs in a copy of it, a sub-agent
  // works in a worktree of it, a chat moves from it.
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", ["-c", "user.name=Parity", "-c", "user.email=parity@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: projDir, stdio: "pipe" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "The stage's project");
  // Each coding agent's gates: the files a scripted turn of its fake waits for before its next step (`gate`) —
  // Claude's `~queue` calls (q1, q2, end), Codex's and Antigravity's next call (tick), and the ACP agents' `~mcpgate`
  // call of Filament's tools (mcp).
  const gateOf = (/** @type {string} */ agent) => join(root, "gates", agent);
  for (const a of ["claude-code", "codex", "antigravity", "grok-build", "copilot", "glm", "acp"]) mkdirSync(gateOf(a), { recursive: true });
  // The person's home stands in while the stage runs: its marketplace holds the plugin a chat turns on, and Claude Code's
  // account folder is its own (st1), so nothing of the stage reads the person's real ~/.claude.
  const home = join(root, "home");
  plantPlugin(home);
  plantAgySkill(home);
  const was = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  process.env.USERPROFILE = home;
  process.env.HOME = home;
  process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  const up = await fakeUpstream((call) => brain(call));
  const seenOf = (/** @type {string} */ id) => join(root, `${id}-seen.jsonl`);
  // Each lists every MCP server its session opens with, whole (`served`): what reached its model is the judge's to play.
  const env = (/** @type {string} */ id, /** @type {Record<string, string>} */ more = {}) => ({ FAKE_ACP_SEEN: seenOf(id), FAKE_ACP_CALLS: join(root, `${id}-calls.jsonl`), FAKE_ACP_SERVED: "1", ...more });
  /**
   * The session methods an ACP agent's program declares, as a probe recorded them (`acp.sessionCapabilities`), for its
   * fake to declare the same — Filament gives an agent added folders, closes, resumes and forks its sessions by them —;
   * none where no probe recorded them.
   * @param {string} agent The agent's trait records' name.
   * @returns {Record<string, string>}
   */
  const capsOf = (agent) => {
    const caps = trait(traitsOf(agent), "acp.sessionCapabilities");
    return Array.isArray(caps) && caps.length ? { FAKE_ACP_SESSION_CAPS: caps.join(",") } : {};
  };
  /**
   * Whether Antigravity's fake runs the hooks of the folders its session is opened with before its tool calls, as the
   * probe recorded agy doing (`hooks.addedFolder`, scripts/parity-probe.mjs `agyHooks`): Filament gives it its own.
   * @returns {Record<string, string>}
   */
  const agyHooksOf = () => (trait(traitsOf("antigravity-acp"), "hooks.addedFolder") === true ? { FAKE_ACP_AGY_HOOKS: "1" } : {});
  /**
   * The clock on a call an agent's fake plays on a `~clocked` call (fixtures/agent-clock.mjs): the agent's own as its probe
   * measured it (`calls`), at the stage's scale; none where no probe did.
   * @param {string} agent The agent's trait records' name.
   * @returns {Record<string, string>}
   */
  const clockOf = (agent) => {
    const record = traitsOf(agent);
    const calls = record ? toolLimitsOf(record)?.calls : null;
    return calls ? { FAKE_CALL_CLOCK: JSON.stringify({ ...calls, scale: CALL_SCALE }) } : {};
  };
  /** Each agent: the route its chats take, and how Filament runs it. */
  const AGENTS = /** @type {const} */ ({
    native: { model: "agent/brain-model" },
    "claude-code": { model: "claude/fake-a" },
    codex: { model: "codex/gpt-5.5" },
    antigravity: { model: "agy/fake-a" },
    "grok-build": { model: "grok/fake-a" },
    copilot: { model: "copilot/fake-a" },
    glm: { model: "glm/fake-a" },
    acp: { model: "acp/fake-a" },
  });
  // Claude's stand-in under Claude Code's adapter's name, so the catalogue knows it as Claude Code (st1): the files and
  // folders its own program reads, its question tool.
  const claudeProgram = programNamed(root, "claude-agent-acp");
  const agyProgram = programNamed(root, "agy");
  // Grok Build's, Copilot CLI's and GLM Agent's under their programs' names, as their installs run them: the catalogue
  // knows each one's probed traits by it.
  const grokProgram = programNamed(root, "grok");
  const copilotProgram = programNamed(root, "copilot");
  const glmProgram = programNamed(root, "glm-acp-agent");
  /** How far ahead the clock runs that what is still open for a chat's agent is weighed by (`stillOpenAhead`). */
  let ahead = 0;
  /** The chats of the steps that bring Filament's idle check-in about (`checksIn`): theirs comes after 400 ms. @type {Set<string>} */
  const checkingIn = new Set();
  /** The days the stage's clock stands past the one its chats' Environment section states (`daysOn`). */
  let days = 0;
  /** Today as the stage's clock states it (n3): the fixed environment's day, `days` on. */
  const today = () => {
    const d = new Date(`${TEST_CLOCK.date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return { weekday: d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }), date: d.toISOString().slice(0, 10) };
  };
  /** One Filament on the stage: the first, or the next after a restart, on the same data folder. @param {string} [dataDir] */
  const startFilament = (dataDir) =>
    startApp({
      memory: true,
      summarizer: "",
      keep: true,
      ...(dataDir ? { dataDir } : {}),
      // A minute of an idle check-in's wait is 400 ms in the chats of the steps that bring a check-in about
      // (`checksIn`), so it comes within the step; a real minute in every other: no check-in comes ahead of the wake a
      // step waits for, as none would five minutes after a turn. What is still open is weighed by a clock a step may run
      // ahead.
      // Filament's clock on a call keeps step with the fakes' (`stageClock`).
      overrides: { idleWakeMinuteMs: (/** @type {string} */ chat) => (checkingIn.has(chat) ? 400 : 60_000), stillOpenNow: () => Date.now() + ahead, today, callClock: stageClock },
      configure: (cfg) => {
        const at = { cwdDefault: projDir, permissions: "allow-all", hints: false };
        // Claude runs its hook before each call and its Stop hook as every turn would end, as Claude Code does.
        cfg.upstreams = [
          { id: "claude", name: "Claude", type: "acp", acp: { command: claudeProgram, args: [], env: env("claude-code", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_PRE_HOOK: "1", FAKE_ACP_STOP_HOOK: "1", FAKE_ACP_COMPACT_HOOK: "1", FAKE_ACP_QUEUE_GATE: gateOf("claude-code"), FAKE_ACP_TICK_DIR: gateOf("claude-code"), ...capsOf("claude-code"), ...clockOf("claude-code") }), ...at } },
          { id: "codex", name: "Codex", type: "codex", acp: { home: root, command: NODE, args: [join(FIXTURES, "fake-codex-app-server.mjs")], env: { FAKE_CODEX_SEEN: seenOf("codex"), FAKE_CODEX_CALLS: join(root, "codex-calls.jsonl"), FAKE_CODEX_TICK_DIR: gateOf("codex"), FAKE_CODEX_SERVED: "1", ...clockOf("codex") }, cwdDefault: projDir, permissions: "allow-all" } },
          { id: "agy", name: "Antigravity", type: "acp", acp: { command: agyProgram, args: [], env: env("antigravity", { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_TICK_DIR: gateOf("antigravity"), ...capsOf("antigravity-acp"), ...agyHooksOf(), ...clockOf("antigravity-acp") }), ...at } },
          { id: "grok", name: "Grok Build", type: "acp", acp: { command: grokProgram, args: [], env: env("grok-build", { FAKE_ACP_GROK: "2", FAKE_ACP_TICK_DIR: gateOf("grok-build"), FAKE_ACP_STEP_GATE: join(gateOf("grok-build"), "step"), FAKE_ACP_MCP_GATE: join(gateOf("grok-build"), "mcp"), ...capsOf("grok-build"), ...clockOf("grok-build") }), ...at } },
          { id: "copilot", name: "Copilot CLI", type: "acp", acp: { command: copilotProgram, args: [], env: env("copilot", { FAKE_ACP_TICK_DIR: gateOf("copilot"), FAKE_ACP_MCP_GATE: join(gateOf("copilot"), "mcp"), ...capsOf("github-copilot-cli"), ...clockOf("github-copilot-cli") }), ...at } },
          { id: "glm", name: "GLM Agent", type: "acp", acp: { command: glmProgram, args: [], env: env("glm", { FAKE_ACP_TICK_DIR: gateOf("glm"), FAKE_ACP_MCP_GATE: join(gateOf("glm"), "mcp"), ...capsOf("glm-acp-agent"), ...clockOf("glm-acp-agent") }), ...at } },
          { id: "acp", name: "Some agent", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: env("acp", { FAKE_ACP_TICK_DIR: gateOf("acp"), FAKE_ACP_MCP_GATE: join(gateOf("acp"), "mcp") }), ...at } },
          // `brain-plain` takes no tools, as some models a person runs the loop on: a turn on it is offered none.
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 }, "brain-plain": { input: 1, output: 1, contextTokens: 200000, tools: false } } },
        ];
        cfg.routes = [
          ...["claude", "codex", "agy", "grok", "copilot", "glm", "acp"].map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}", enabled: true })),
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        // Memory works as the person has it: its briefing, its recall and its reminders on.
        cfg.memory.autopilot = { enabled: true };
        // A chat that ended its turn with a command still running is checked in on after a minute.
        cfg.sessions = { ...cfg.sessions, idleWakeMinutes: 1 };
      },
    });
  let shim = await startFilament();
  /** Which agent each chat the stage opened runs on. @type {Map<string, keyof typeof AGENTS>} */
  const chats = new Map();
  /** The chats the stage opened, in order: a step's are those after the mark it began at (`chatMark`, `settle`). @type {string[]} */
  const opened = [];
  /** @param {string} path @param {any} [init] */
  const json = async (path, init) => (await shim.api(path, init)).json();
  /** @param {string} path @param {any} body */
  const posted = async (path, body) => {
    const r = await shim.api(path, { method: "POST", body });
    if (r.status !== 200) throw new Error(`${path}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  await posted("/api/skills", { paths: [join(root, "skills"), join(projDir, ".claude", "skills")] });
  await posted("/api/plugins/install", { from: "claude/acme", name: "nudge" });
  await posted("/api/memory/remember", { text: PLANTED.memory, kind: "rule", project: projectIdOf(projDir) });
  // The machine it keeps for its agents: read by Filament at each turn, as the person's remotes.json is. A stage that
  // kept none would name no machine in the list beside the agent tool, refuse every call that names one, and see
  // nothing amiss.
  const agentsMachine = await keptForAgents({ dataDir: shim.dataDir }, { name: "Parity stage" });
  if (!agentsMachines(createMachines({ dataDir: shim.dataDir })).length) {
    await agentsMachine.stop();
    throw new Error("the stage keeps no machine for its agents: none would be named beside the tools");
  }
  /** Where each turn the stage sent began among the native model's calls. @type {number[]} */
  const turnStarts = [];
  /** Where each turn the stage sent began in each coding agent's log. @type {Record<string, number[]>} */
  const promptStarts = {};
  /** A turn sent to a chat, where it began noted. @param {string} id @param {Record<string, unknown>} body */
  const send = (id, body) => {
    turnStarts.push(up.received.length);
    const agent = chats.get(id);
    if (agent && agent !== "native") (promptStarts[agent] ||= []).push(lines(seenOf(agent)).length);
    return shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body });
  };
  /** What a turn left: its record's notes, and the agent session it ran in. @param {string} runId */
  const left = async (runId) => {
    const rec = await shim.record(runId);
    return { notes: [...(rec.changes || []), ...(rec.priorChanges || [])].map(String), session: /** @type {string | null} */ (rec.acp?.sessionId ?? null), record: rec };
  };
  /**
   * What Filament holds of its own tools for the session whose own server's address is among those it was served, each
   * whole as defined (http/mcp.js `heldFor`): the address's token names the session. Null where none was served.
   * @param {any[]} servers @returns {any[] | null}
   */
  const heldOf = (servers) => {
    const at = (servers || []).find((x) => x?.name === "filament" && x.address)?.address;
    const token = at ? new URL(String(at)).pathname.split("/").filter(Boolean).pop() || "" : "";
    return token ? /** @type {any} */ (shim.app).mcp.heldFor(token) : null;
  };
  /** A run's events so far. @param {string} runId @returns {Promise<any[]>} */
  const eventsOf = async (runId) => (await json(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).events || [];

  return {
    root,
    projDir,
    /** The running Filament: after a `restart`, the next one. */
    get shim() {
      return shim;
    },
    up,
    AGENTS,
    /** The native loop's model from now on. @param {(call: any) => any} script */
    brain: (script) => (brain = script),
    /**
     * A chat on an agent, in the project folder, the agent's gates shut. @param {keyof typeof AGENTS} agent
     * @param {Record<string, unknown>} [more] @returns {Promise<string>}
     */
    async open(agent, more = {}) {
      if (agent !== "native") for (const f of readdirSync(gateOf(agent))) rmSync(join(gateOf(agent), f), { force: true });
      const r = await json("/api/sessions", { method: "POST", body: { cwd: projDir, model: AGENTS[agent].model, preset: "plain", ...more } });
      if (!r.id) throw new Error(`no chat on ${agent}: ${JSON.stringify(r)}`);
      chats.set(String(r.id), agent);
      opened.push(String(r.id));
      return String(r.id);
    },
    /** Where the chats a step opens begin (`settle`). */
    chatMark: () => opened.length,
    /**
     * What a step left at work, stopped (`runStep`): a turn still running in a chat opened since `mark` — one a step that
     * faulted or returned early left waiting at its agent's gate, which would take the next step's tick (the run of
     * 11-27: mt-19's `~agyrun ~tick` turn took mt-20's, and a three-agent run hung at mt-24) — is stopped as the person's
     * Stop stops it, forced where that has not ended it within SETTLE_MS, and waited for. → the chats stopped, and those
     * still at work after all.
     * @param {number} mark @returns {Promise<{ stopped: string[], stuck: string[] }>}
     */
    async settle(mark) {
      const live = async (/** @type {string} */ id) => !!(await json(`/api/sessions/${encodeURIComponent(id)}/live-state`)).live;
      const ended = (/** @type {string} */ id) => until(async () => !(await live(id)) || null, `${id}'s turn to end`, { timeoutMs: SETTLE_MS }).then(() => true, () => false);
      /** @type {string[]} */
      const stopped = [];
      /** @type {string[]} */
      const stuck = [];
      for (const id of opened.slice(mark)) {
        if (!(await live(id))) continue;
        stopped.push(id);
        for (const force of [false, true]) {
          await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: force ? { force } : {} });
          if (await ended(id)) break;
          if (force) stuck.push(id);
        }
      }
      return { stopped, stuck };
    },
    /**
     * The chat's step brings Filament's idle check-in about: a minute of its wait is 400 ms, where every other chat's is
     * a real one. Said before the turn that ends with its command running. @param {string} id
     */
    checksIn: (/** @type {string} */ id) => void checkingIn.add(id),
    /**
     * A turn sent, once it ends: its words, its record's notes, and the agent session it ran in. `extra` goes in the
     * turn's body as the page sends it (overrules, settingsPatch, sendAsIs, plan…).
     * @param {string} id @param {string} content @param {Record<string, unknown>} [extra]
     */
    async say(id, content, extra = {}) {
      const res = await send(id, { content, stream: false, ...extra });
      const body = await res.json();
      const text = (body.content || []).filter((/** @type {any} */ b) => b.type === "text").map((/** @type {any} */ b) => b.text).join("");
      return { status: res.status, text, ...(await left(String(res.headers.get("x-filament-request-id")))) };
    },
    /**
     * A turn sent and left running: its run, to steer while it works, and what it left once it ends.
     * @param {string} id @param {string} content @param {Record<string, unknown>} [extra]
     */
    async start(id, content, extra = {}) {
      const res = await send(id, { content, stream: true, runEvents: true, ...extra });
      const runId = String(res.headers.get("x-filament-request-id"));
      const done = res.text().then(async () => ({ status: res.status, ...(await left(runId)) }));
      done.catch(() => {});
      return { runId, done };
    },
    /** A run's events so far. */
    events: eventsOf,
    /**
     * The calls a run's model made, as Filament's gate, rules, hooks, record and page saw them (its `tool-start` events):
     * the step's `call` observations. @param {string} runId @param {string} step @returns {Promise<Observation[]>}
     */
    async calls(runId, step) {
      return (await eventsOf(runId)).filter((e) => e.type === "tool-start").map((e) => ({ step, boundary: /** @type {const} */ ("call"), facts: { name: String(e.name), input: e.input ?? null } }));
    },
    /** Until a run's round `n` has begun. @param {string} runId @param {number} [n] */
    working: (runId, n = 1) => until(async () => (await eventsOf(runId)).some((e) => e.type === "round-start" && e.round === n), `round ${n} of ${runId} to begin`),
    /**
     * Words into a running turn, as the page sends them: `{ kind: "note" | "veto" | "compact", text, from, overrules… }`.
     * @param {string} runId @param {Record<string, unknown>} body
     */
    async steer(runId, body) {
      const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    /**
     * Until a chat has `n` turns ended, those Filament started by itself among them: its transcript then.
     * @param {string} id @param {number} n @param {number} [timeoutMs]
     */
    async turns(id, n, timeoutMs = 20_000) {
      /** @type {any} */
      let t = null;
      await until(
        async () => {
          t = await json(`/api/sessions/${encodeURIComponent(id)}/transcript`);
          return (t.turns?.length ?? 0) >= n && t.turns.slice(0, n).every((/** @type {any} */ x) => x.final);
        },
        `${n} turns of ${id} to end`,
        { timeoutMs },
      );
      return t;
    },
    /**
     * Until a turn of the chat that `carries` what a step brought about has ended — the transcript's word of what rode
     * with it (`shellWatch`, `shellExits`…) —: the event the step waits for, not a count of its turns, which another
     * turn of Filament's own would meet first. Its transcript then.
     * @param {string} id @param {(turn: any) => boolean} carries @param {string} what @param {number} [timeoutMs]
     */
    async turnWith(id, carries, what, timeoutMs = 20_000) {
      /** @type {any} */
      let t = null;
      await until(
        async () => {
          t = await json(`/api/sessions/${encodeURIComponent(id)}/transcript`);
          return (t.turns || []).some((/** @type {any} */ x) => x.final && carries(x));
        },
        `a turn of ${id} carrying ${what} to end`,
        { timeoutMs },
      );
      return t;
    },
    /**
     * Opens one of a coding agent's gates: the file its fake's scripted turn waits for before its next step.
     * @param {Exclude<keyof typeof AGENTS, "native">} agent @param {string} [name]
     */
    gate: (agent, name = "tick") => writeFileSync(join(gateOf(agent), name), ""),
    /** The stage's project, as git runs in it. */
    git,
    /**
     * Filament stopped and started again on its data folder, as the person's machine restarts it; the wakes it owed
     * delivered. Its stop waits a second, not twenty, for turns still at work before it ends them.
     */
    async restart() {
      const dataDir = shim.dataDir;
      await shim.stop({ drainMs: 1000 });
      shim = await startFilament(dataDir);
      await /** @type {any} */ (shim.app).owedWokenAtStart;
    },
    /**
     * The clock what is still open for a chat's agent is weighed by (agent/still-open.js) runs `ms` ahead from now on, 0
     * setting it right: a long wait inside a turn, in no time. @param {number} ms
     */
    stillOpenAhead: (ms) => void (ahead = ms),
    /**
     * The stage's clock stands `n` days past the day its chats' Environment section states from now on, 0 setting it
     * right: a midnight between two turns, in no time. @param {number} n
     */
    daysOn: (n) => void (days = n),
    /** A change to a chat's settings, as the page makes one. @param {string} id @param {any} patch */
    async patch(id, patch) {
      const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch } });
      if (r.status !== 200) throw new Error(`settings of ${id}: ${r.status} ${await r.text()}`);
    },
    /** How much each log holds now. @param {keyof typeof AGENTS} agent @returns {Mark} */
    mark: (agent) => ({ seen: agent === "native" ? 0 : lines(seenOf(agent)).length, up: up.received.length }),
    /**
     * What an agent was handed since `from`, as the harness's observations of `step`. A coding agent's sessions are the
     * person's chat's where `main` names them, else a sub-agent's (`others`, "subagent" by default); a prompt logged
     * once `wakeFrom` was passed began a turn Filament started by itself. The native loop's requests are read the same
     * way: a sub-agent's by its system prompt, and of each conversation the messages each request added — the first of
     * a turn its prompt, a tool's results with the round's blocks beside them, and words that keep a turn going. A
     * coding agent's prompt in a session a turn already prompted is words that kept the turn going as it would end
     * (Filament's follow-on prompt), and one that carries a cancelled turn on is the person's words taken at its next
     * step.
     * @param {keyof typeof AGENTS} agent @param {string} step @param {Mark} from
     * @param {{ main?: (string | null)[], others?: SessionKind, wakeFrom?: Mark }} [how]
     * @returns {Observation[]}
     */
    observe(agent, step, from, how = {}) {
      /** @type {Observation[]} */
      const out = [];
      if (agent === "native") {
        const calls = up.received.slice(from.up).filter((c) => c.kind === "anthropic");
        /** @type {Set<string>} */
        const said = new Set();
        /**
         * Each observation once: what every request carries again (its system prompt, its tools), and of a conversation a
         * compaction rewrote, the messages it sends again — the same words in another message are said anew (n1: the
         * mode said again after a compaction is the words its first turn was told).
         * @param {Observation} o @param {any} [m]  the message the words ride
         */
        const add = (o, m) => {
          const key = `${o.session}|${o.boundary}|${o.text}${m === undefined ? "" : `|${asHeld(m)}`}`;
          if (!said.has(key)) (said.add(key), out.push(o));
        };
        /** How many messages each session's last request held: what a request adds is past them. */
        const held = new Map();
        /** The person's chat's first call of each turn the stage sent, and of the first turn Filament started itself. */
        const firsts = new Set();
        const mainAt = (/** @type {number} */ i) => {
          const c = up.received[i];
          return c.kind === "anthropic" && !systemOf(c.body).includes(SUB_LOOP) && !systemOf(c.body).startsWith(COMPACTION_SYSTEM.slice(0, 60));
        };
        for (const s of [...turnStarts, ...(how.wakeFrom ? [how.wakeFrom.up] : [])]) {
          let i = s;
          while (i < up.received.length && !mainAt(i)) i++;
          if (i < up.received.length) firsts.add(i);
        }
        for (const c of calls) {
          const sys = systemOf(c.body);
          const messages = c.body.messages || [];
          // A compaction's own request: what it is asked to keep.
          if (sys.startsWith(COMPACTION_SYSTEM.slice(0, 60))) {
            add({ step, boundary: "summary-ask", text: [sys, ...messages.flatMap(textsOf)].join("\n"), session: "main" });
            continue;
          }
          /** @type {SessionKind} */
          const session = sys.includes(SUB_LOOP) ? how.others || "subagent" : "main";
          add({ step, boundary: "system", text: sys, session });
          add({ step, boundary: "model-tools", session, facts: { model: nativeModel(c.body.tools || []), door: (c.body.tools || []).some((/** @type {any} */ t) => t.name === MCP_DOOR) } });
          add({ step, boundary: "options", session, facts: { offered: (c.body.tools || []).map((/** @type {any} */ t) => t.name), upfront: (c.body.tools || []).map((/** @type {any} */ t) => t.name), descriptions: Object.fromEntries((c.body.tools || []).map((/** @type {any} */ t) => [t.name, String(t.description || "")])), params: Object.fromEntries((c.body.tools || []).map((/** @type {any} */ t) => [t.name, paramsOf(t.input_schema)])) } });
          // Each conversation: the chat's, and each sub-agent's by the task it was opened with.
          const conversation = session === "main" ? "main" : `${session}|${JSON.stringify(messages[0]?.content ?? "").slice(0, 400)}`;
          // What this request adds: past what the conversation's last one held, or all of it where a compaction rewrote
          // what it held — fewer messages, or others in their place.
          const last = held.get(conversation);
          const before = last?.n;
          const kept = !!last && last.n <= messages.length && asHeld(messages[0]) === last.first && asHeld(messages[last.n - 1]) === last.last;
          held.set(conversation, { n: messages.length, first: asHeld(messages[0]), last: asHeld(messages.at(-1)) });
          const fresh = !last ? messages : kept ? messages.slice(last.n) : messages;
          const at = up.received.indexOf(c);
          const wake = how.wakeFrom;
          const woke = !!wake && at >= wake.up && !turnStarts.some((t) => t >= wake.up && t <= at);
          for (const m of fresh) {
            if (m?.role !== "user") continue;
            const results = Array.isArray(m.content) ? m.content.filter((/** @type {any} */ b) => b?.type === "tool_result") : [];
            // A call the loop refused comes back as an error result in its words: a refusal, not a tool's answer.
            for (const b of results) add({ step, boundary: b.is_error && /^Not run\b/.test(resultText(b)) ? "permission" : "tool-answer", text: resultText(b), session }, m);
            // A turn's first call carries its prompt (or a turn Filament started, its own), as a sub-agent's first does;
            // a later message that carries no results is words that kept the turn going as it would end.
            const opening = conversation === "main" ? firsts.has(at) : before === undefined;
            for (const t of textsOf(m)) add({ step, boundary: results.length ? "round" : !opening ? "turn-end" : woke && session === "main" ? "own-turn" : "prompt", text: t, session }, m);
          }
        }
        return withoutQuotes(out);
      }
      const main = new Set((how.main || []).filter(Boolean));
      const all = lines(seenOf(agent));
      // Where each turn began in the log: each the stage sent, and the one Filament started by itself.
      const sent = promptStarts[agent] || [];
      const starts = [...sent, ...(how.wakeFrom ? [how.wakeFrom.seen] : [])].sort((a, b) => a - b);
      /** Each session a turn prompted, by where the turn began. @type {Set<string>} */
      const prompted = new Set();
      /** What Filament said beside each session's next prompt (Codex's developer item). @type {Map<string, string>} */
      const beside = new Map();
      for (let i = 0; i < all.length; i++) {
        const l = all[i];
        const begun = starts.filter((s) => s <= i).at(-1) ?? -1;
        const besideIt = l.what === "prompt" && !l.running ? beside.get(l.sessionId) : undefined;
        // One said again in its turn is the same words for the same prompt: read where the first went.
        if (l.what === "beside" && !l.again && !l.running) beside.set(l.sessionId, [beside.get(l.sessionId), String(l.text)].filter(Boolean).join("\n\n"));
        else if (l.what === "prompt" && !l.running) beside.delete(l.sessionId);
        // The prompt Filament carries a turn on with once it cancelled it at a step, known as the module that writes it
        // reads it back: whatever ended the turn before it, a prompt of another's is none.
        const carried = l.what === "prompt" && !l.running && carryOnParts(String(l.text)) !== null;
        const keeps = l.what === "prompt" && !l.running && !carried && prompted.has(`${begun}|${l.sessionId}`);
        if (l.what === "prompt" && !l.running) prompted.add(`${begun}|${l.sessionId}`);
        if (i < from.seen) continue;
        /** @type {SessionKind} */
        const session = main.has(l.sessionId) ? "main" : how.others || "subagent";
        if (l.what === "open") {
          if (l.system) out.push({ step, boundary: "system", text: String(l.system), session });
          if (l.mcpInstructions) out.push({ step, boundary: "mcp-instructions", text: String(l.mcpInstructions), session });
          out.push({ step, boundary: "options", session, facts: { cwd: l.cwd ?? null, dirs: l.dirs || [], offered: l.tools.map((/** @type {any} */ t) => t.name), upfront: l.tools.filter((/** @type {any} */ t) => t.upfront).map((/** @type {any} */ t) => t.name), descriptions: Object.fromEntries(l.tools.map((/** @type {any} */ t) => [t.name, t.description])), params: Object.fromEntries(l.tools.map((/** @type {any} */ t) => [t.name, t.params || {}])), claude: l.claude ?? null, servers: l.servers || [], disableBuiltInTools: !!l.disableBuiltInTools, config: l.config ?? null, ownServer: l.ownServer ?? null } });
        } else if (l.what === "beside" && l.running) {
          out.push({ step, boundary: "steer", developer: true, text: String(l.text), session });
        } else if (l.what === "prompt") {
          // A turn Filament started by itself: one begun past the wake's mark with no turn of the stage's since.
          const wake = how.wakeFrom;
          const woke = !!wake && i >= wake.seen && !sent.some((s) => s >= wake.seen && s <= i);
          const started = keeps ? "turn-end" : woke && session === "main" ? "own-turn" : "prompt";
          // What Filament said beside the prompt reads where the prompt's own blocks do.
          for (const p of besideIt ? besideParts(besideIt) : []) out.push({ step, developer: true, boundary: p.boundary !== "prompt" ? p.boundary : started, text: p.text, session });
          if (l.running) out.push({ step, boundary: agent === "codex" ? "steer" : "queued", text: String(l.text), session });
          // Filament's own prompt between the turn's steps.
          else if (carried) out.push({ step, boundary: "carry-on", text: String(l.text), session });
          else if (String(l.text).includes(FORK_SUMMARY_INSTRUCTION.slice(0, 60))) out.push({ step, boundary: "summary-ask", text: String(l.text), session });
          else for (const p of promptParts(String(l.text))) out.push({ step, boundary: p.boundary !== "prompt" ? p.boundary : started, text: p.text, session });
        }
        // The history a Codex thread is handed before its first prompt (thread/inject_items): standing context ahead of it.
        // Every server the session opened with, whole, as the agent's program was served it, and what Filament holds of
        // its own tools for the session: what reached its model of them is the judge's to play (harness.js `modelToolsOf`).
        // The skills its program read by itself, where it reads them (Antigravity's): they fill a budget they share.
        else if (l.what === "served") out.push({ step, boundary: "model-tools", session, facts: { servers: l.servers || [], held: heldOf(l.servers), skills: l.skills || [] } });
        // A chat server's tool's answer as it reached the agent's program, whole.
        // Under the agent's clock (`~clocked`), what that clock saw of the call (`played`: how long, the progress heard, whether it ended it).
        else if (l.what === "served-answer") out.push({ step, boundary: "served-answer", text: String(l.text || ""), session, facts: { server: l.server, tool: l.tool, error: l.error ?? null, ...(l.played ? { played: l.played } : {}) } });
        else if (l.what === "history") {
          if (l.text) out.push({ step, boundary: "first-prompt", text: String(l.text), session });
        } else if (l.what === "permission") out.push({ step, boundary: "permission", text: [l.title, JSON.stringify(l.outcome), l.meta ? JSON.stringify(l.meta) : ""].join("\n"), session });
        else if (l.what === "answer") out.push({ step, boundary: "tool-answer", text: String(l.text), session, ...(l.played ? { facts: { tool: l.tool, error: l.error ?? null, played: l.played } } : {}) });
        // What its model read of a call of its own tool's, after what a hook of the agent's rewrote of it (k15).
        else if (l.what === "result") out.push({ step, boundary: "tool-answer", text: String(l.text), session });
        // What a hook of the agent's answered that reaches its model: a refusal its hook before a call carried (k2).
        else if (l.what === "hook") out.push({ step, boundary: "hook", event: String(l.event || ""), text: String(l.text || ""), session });
        // The person's answer to a question the agent put to them: its question tool's answer, in the agent's terms.
        else if (l.what === "question") out.push({ step, boundary: "tool-answer", text: `${l.asked}\n${JSON.stringify(l.answer)}`, session });
      }
      return withoutQuotes(out);
    },
    /**
     * The chat's goal, as the person sets it, with no rounds of its own. @param {string} id
     */
    setGoal(id) {
      const now = Date.now();
      /** @type {any} */ (shim.app.memory).setGoal(id, { ...newGoal(PLANTED.goal, { now }), status: "active", slice: PLANTED.goal, acceptedAt: now });
    },
    async stop() {
      try {
        // Each stopped in turn, whichever stop before it threw: none is left running beside the next agent's stage.
        /** @type {unknown} */
        let failed = null;
        for (const stop of [() => shim.stop(), () => agentsMachine.stop(), () => up.close()]) {
          try {
            await stop();
          } catch (e) {
            failed ??= e;
          }
        }
        if (failed) throw failed;
      } finally {
        for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k];
        else process.env[k] = v;
        await removeDirs(root, shim.dataDir);
      }
    },
  };
}

/** @typedef {Awaited<ReturnType<typeof openStage>>} Stage */
/** @typedef {keyof Stage["AGENTS"]} AgentId */
/** A scripted step: what it brings about on one agent, and what that agent was handed. @typedef {(stage: Stage, agent: AgentId) => Promise<Observation[]>} Step */

/** How long a stop of what a step left at work may take to end it, before it is forced (`settle`). */
const SETTLE_MS = 10_000;

/**
 * One step on one agent, as the harness runs each (harness.test.js): what it brought about, or the fault it threw; then
 * what it left at work stopped (`stage.settle`), so nothing of it runs into the next step — a fault stays the step's
 * own. One that left a turn no stop ends faulted too.
 * @param {Stage} stage @param {Step} step @param {AgentId} agent
 * @returns {Promise<{ seen: Observation[], fault: string | null, stopped: string[], stuck: string[] }>}
 */
export async function runStep(stage, step, agent) {
  const mark = stage.chatMark();
  /** @type {Observation[]} */
  let seen = [];
  /** @type {string | null} */
  let fault = null;
  try {
    seen = await step(stage, agent);
  } catch (e) {
    fault = e instanceof Error ? e.stack || e.message : String(e);
  }
  const { stopped, stuck } = await stage.settle(mark);
  if (stuck.length) fault ??= `it left ${stuck.join(", ")} at work, which no stop ended`;
  return { seen, fault, stopped, stuck };
}

/** A reply of the native loop's model: words, or a call of its tools. */
export const brainSays = {
  /** @param {string} text */
  words: (text) => anthropicReply(text, { model: "brain-model", usage: { input_tokens: 10, output_tokens: 5 } }),
  /** @param {string} id @param {string} name @param {any} input */
  call: (id, name, input) => anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [{ type: "tool_use", id, name, input }], usage: { input_tokens: 10, output_tokens: 5 } }),
};

/**
 * The native loop's model scripted for a step: the chat's replies in order — each a reply, or a function of the call
 * that returns one —, then "Done."; a sub-agent's calls answered by `sub` (a report in words by default), and a
 * compaction's by a summary.
 * @param {(any | ((call: any) => any))[]} main
 * @param {{ sub?: (call: any) => any }} [more]
 * @returns {(call: any) => any}
 */
export function script(main, { sub = () => brainSays.words("SUB REPORT: done.") } = {}) {
  let n = 0;
  return (call) => {
    if (call.kind !== "anthropic") return undefined;
    const sys = systemOf(call.body);
    if (sys.startsWith(COMPACTION_SYSTEM.slice(0, 60))) return brainSays.words("SUMMARY: the work so far.");
    if (sys.includes(SUB_LOOP)) return sub(call);
    const r = main[n++];
    if (r === undefined) return brainSays.words("Done.");
    return typeof r === "function" ? r(call) : r;
  };
}

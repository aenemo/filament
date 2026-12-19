// @ts-check
// Filament's MCP toolset: Claude Code's own tool names (Read, Write, Edit, Bash, Glob, Grep) served over MCP's
// Streamable HTTP transport, so that an agent whose built-in tools are switched off ("native" client bridge) does
// every read, edit and command through the chat client's own tools, with the client's cards and permission mode.
// Reads, edits, writes and commands go through the live turn's client bridge when the client has the tool; Glob
// and Grep, and anything the client cannot do, run here on the same machine. Beside them, Filament's own tools for the
// agent's session (app/agent-tools.js): memory's, and the task graph's (HarnessV3-ACP AC4-2, AC4-5).
import { randomBytes } from "node:crypto";
import { writeHeld } from "./events.js";
import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { globToRegExp } from "../core/path-glob.js";
import { canonicalOf } from "../core/tool-vocab.js";
import { shortHash } from "../core/hash.js";
import { toolsRead } from "../core/tools-read.js";
import { limitsNamed } from "../core/tool-limits.js";
import { callClock, createProgress, handBackAfter, handedBackWords, handingWords, stillRunningWords } from "../core/call-clock.js";
import { answerText, fittedResult, resultBudget } from "../core/result-fit.js";
import { filedParts } from "../app/served-answer.js";
import { shapeServer, shapeTools } from "../core/tool-shape.js";
import { DOOR_ALONE_SERVED, DOOR_SERVED, MCP_DOOR, doorAnswer, doorContext, doorFirst, doorIndex, resolveTool } from "../core/mcp-door.js";
import { HOOK_EVENTS, HOOK_TOOL, WRITING_REFUSAL } from "../adapters/agents/turn-bridge.js";
import { runHand, ENV_WORDS, RESULT_BUDGET_BYTES } from "../adapters/tools/hands.js";
import { filamentBelow, keptBelow, keptPastBelow, resolveInside } from "../adapters/tools/fs-fence.js";
import { widenFor } from "../adapters/git/worktree.js";
import { widenedWords } from "../adapters/git/sparse.js";
import { SPACE } from "../app/agent/space.js";
import { FLOW_NAME } from "../app/agent/flow-tool.js";
import { THREAD } from "../app/agent/thread-tool.js";
import { BACKGROUND_COMMAND } from "../app/agent/commands.js";
import { COME_BACK } from "../app/agent/come-back.js";
import { SECRET } from "../app/agent/secret-tool.js";
import { ASK_OWN_TOOL } from "../app/agent/tools.js";
import { CORE_TOOLS, SETTINGS_UNREAD, loadsWhole, weighingRefusal } from "../app/agent-tools.js";
import { redactedResult } from "../core/redact.js";
import { handCardOff, handOffWords, handsOffOf } from "../core/tools-off.js";
import { refusedError, refusedOf } from "./handed-calls.js";
import { whileDoing } from "../core/doing.js";

const VERSION = "0.1";
/** The most sessions whose door Filament keeps (`#doorBy`), the one asked longest ago let go first. */
const READ_MAX = 2000;
const SKIP_DIRS = new Set(["node_modules", ".git", ".hg", ".svn", "dist", "build", ".next", ".cache", "__pycache__", ".venv", "venv", "target"]);

// Defaults for the agent-facing result page. These MIRROR `acp.nativePageLines` / `acp.nativePageChars` in
// src/schema.js and a test pins the two agreeing, because a drift here would silently make the dashboard's displayed
// default a lie about what actually happens.
export const DEFAULT_PAGE_LINES = 400;
export const DEFAULT_PAGE_CHARS = 24000;

// Cap a tool result on its way back to the AGENT (§7.1 — the anti-bloat lever).
//
// With the client bridge on, a read or a command lands in TWO histories: the client's and the agent's. Both are
// re-sent as context on every later turn, so the duplication is paid twice. The client's copy is the record — it ran
// the tool, rendered the card and kept the full result — so the agent's copy is the one to bound. Paging makes it
// SMALLER than the client's instead of equal, which is what turns "paying twice" into "one authoritative copy plus a
// bounded shadow". This is also exactly what the CLIs already do (Claude Code's own Read stops at ~2000 lines and
// says so), so the agent loses nothing it would have had from its native tool.
//
// A read keeps the FIRST lines, so `offset` walks the file forward in order. Command output keeps the LAST lines,
// because the error and the exit status are at the end and the start is almost always noise.
// `lines`/`chars` of 0 mean "no cap" (that is how `nativePaging: false` is expressed).
export function pageResult(text, { lines = DEFAULT_PAGE_LINES, chars = DEFAULT_PAGE_CHARS, keepTail = false } = {}) {
  const s = String(text ?? "");
  const maxLines = Number.isFinite(lines) && lines > 0 ? Math.floor(lines) : 0;
  const maxChars = Number.isFinite(chars) && chars > 0 ? Math.floor(chars) : 0;
  const all = s.split("\n");
  // A trailing newline is not an extra line. `split` produces a phantom empty element for it, which would be counted
  // as a line, advertised as one more page to fetch, and (on the read path) numbered — so every newline-terminated
  // file, i.e. nearly every text file, would report one line too many and promise a page that is always empty.
  const hadTrailingNewline = all.length > 1 && all[all.length - 1] === "";
  if (hadTrailingNewline) all.pop();
  let kept = all, droppedHead = 0, droppedTail = 0;
  if (maxLines && all.length > maxLines) {
    if (keepTail) { kept = all.slice(all.length - maxLines); droppedHead = all.length - maxLines; }
    else { kept = all.slice(0, maxLines); droppedTail = all.length - maxLines; }
  }
  let out = kept.join("\n");
  let byChars = false, splitLine = false;
  if (maxChars && out.length > maxChars) {
    byChars = true;
    // Cut at a LINE boundary whenever one fits inside the ceiling, so a page never ends on half a line: a fragment
    // the agent can see but not match is worse than one line fewer, and it makes the continuation offset exact.
    if (keepTail) {
      const cut = out.slice(out.length - maxChars);
      const nl = cut.indexOf("\n");
      if (nl >= 0) out = "…" + cut.slice(nl + 1);
      else { out = "…" + cut; splitLine = true; }
    } else {
      const cut = out.slice(0, maxChars);
      const nl = cut.lastIndexOf("\n");
      if (nl > 0) out = cut.slice(0, nl);
      else { out = cut + "…"; splitLine = true; }
    }
  }
  const truncated = droppedHead > 0 || droppedTail > 0 || byChars;
  // Nothing cut: hand back the ORIGINAL bytes, not a rejoin — the caller may be forwarding a client's answer and a
  // rejoin would silently normalize it.
  if (!truncated) return { text: s, truncated: false, totalLines: all.length, keptLines: all.length, droppedHead: 0, droppedTail: 0, byChars: false, splitLine: false };
  // `splitLine` means a SINGLE line is longer than the whole character ceiling, so no page boundary can ever advance
  // past it: the caller must not advertise an offset (it would return this same page forever) and must say what to
  // use instead. Minified bundles and one-line JSON are exactly this shape.
  return { text: out, truncated: true, totalLines: all.length, keptLines: kept.length, droppedHead, droppedTail, byChars, splitLine };
}

export const MCP_TOOLS = [
  { name: "Read", description: "Read a file from the local filesystem. `file_path` must be absolute. Returns the file with line numbers (cat -n). Use `offset` (1-based line) and `limit` for long files.", inputSchema: { type: "object", properties: { file_path: { type: "string", description: "Absolute path of the file" }, offset: { type: "number", description: "First line to read (1-based)" }, limit: { type: "number", description: "How many lines to read" } }, required: ["file_path"] } },
  { name: "Write", description: "Write a whole file (creating it, or replacing its contents). Prefer Edit for changes to an existing file.", inputSchema: { type: "object", properties: { file_path: { type: "string" }, content: { type: "string" } }, required: ["file_path", "content"] } },
  { name: "Edit", description: "Replace text in a file. `old_string` must occur exactly once unless `replace_all` is true. Read the file first.", inputSchema: { type: "object", properties: { file_path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" }, replace_all: { type: "boolean" } }, required: ["file_path", "old_string", "new_string"] } },
  { name: "Bash", description: `Run a shell command in the project folder and return its output. ${ENV_WORDS} Use \`timeout\` (ms) for long commands. Prefer Glob/Grep/Read for finding and reading files.`, inputSchema: { type: "object", properties: { command: { type: "string" }, timeout: { type: "number" }, description: { type: "string", description: "What the command does, in a few words" } }, required: ["command"] } },
  { name: "Glob", description: "Find files by glob pattern (e.g. `**/*.js`, `src/**/*.test.ts`) under `path` (default: the project folder). Returns matching paths, newest first.", inputSchema: { type: "object", properties: { pattern: { type: "string" }, path: { type: "string" } }, required: ["pattern"] } },
  { name: "Grep", description: "Search file contents with a regular expression (ripgrep's syntax). `output_mode`: files_with_matches (default), content (each matching line as path:line:text; `-A`, `-B` or `-C` for the lines around it), count. Filter files with `glob` or `type`; `-i` for case-insensitive; `multiline` lets a match span lines. Hidden and ignored files are skipped unless `path` names them. Past `head_limit` entries, continue with `offset`.", inputSchema: { type: "object", properties: { pattern: { type: "string" }, path: { type: "string" }, glob: { type: "string" }, type: { type: "string", description: "A ripgrep file type, e.g. js, py, rust" }, output_mode: { type: "string", enum: ["files_with_matches", "content", "count"] }, "-i": { type: "boolean" }, "-A": { type: "number" }, "-B": { type: "number" }, "-C": { type: "number" }, multiline: { type: "boolean" }, head_limit: { type: "number" }, offset: { type: "number" } }, required: ["pattern"] } },
];

export { globToRegExp };

async function walk(root, { maxFiles = 20000 } = {}) {
  const out = []; const stack = [root];
  while (stack.length && out.length < maxFiles) {
    const dir = stack.pop(); let entries; try { entries = await readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) { const full = join(dir, e.name); if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) stack.push(full); } else if (e.isFile()) out.push(full); }
  }
  return out;
}

/**
 * The fence Filament's own Glob and Grep keep in a chat another machine's agents drive without Full control (acp-turn.js
 * `fenced`: its turn says so, and between turns the session as it was opened): the folders the chat adds for reading,
 * beside its own. The search stays in them, out of a repository's own `.git` and of a credentials folder
 * (tools/fs-fence.js `keptFromAgents`), as the loop's own hands keep it. Null for any other chat, whose searches go
 * where they say, and under Auto, which their chat runs in only where their device may run without asking: a command
 * runs unread there, as the person's own — but for Filament's own data folder (`theirChat`, s0d).
 * @param {any} ctx @returns {{ reads: string[] } | null}
 */
const theirFence = (ctx) => (theirChat(ctx) && ctx.modeNow?.() !== "auto" ? { reads: dirsOf(ctx) } : null);
/** The folders the chat adds to its working folder. @param {any} ctx @returns {string[]} */
const dirsOf = (ctx) => (Array.isArray(ctx.turn?.toolsAt?.dirs) ? ctx.turn.toolsAt.dirs : []);
/** Whether the call is a chat another machine's agents drive without Full control: under Auto too, its searches never reach Filament's data folder. @param {any} ctx */
const theirChat = (ctx) => ctx.turn?.toolsAt?.agentsChat === true || ctx.conv?.opened?.fenced === true;

/** A call's stream, as `handle` hands it to the call's sink: whether it beats, and its server's progress. */
const STREAMED = Symbol("streamed");
/** The longest one of Filament's own tools holds a call, whatever the agent's clock (a wait's own longest). */
const OWN_PATIENCE_MS = 600_000;
/**
 * How long the session's agent lets one of Filament's calls run from here, where its bridge set none (Codex sets its
 * own) and a probe measured its clock (core/call-clock.js, s6 g-time): to the clock's hand-back, the margin a call of the
 * chat's servers keeps, less what the request spent before it reached the tool; held off by the call's beats where it
 * beats, never past Filament's own longest. An agent no probe measured keeps Filament's own default (agent-inbox.js
 * MCP_PATIENCE_MS). Its own tools' waits answer within it, by the agent's own clock whatever clock a test gives a call of
 * the chat's servers (`McpToolServer.clockOf`). @param {any} ctx @param {any} sink
 */
const patienceOf = (ctx, sink) => {
  const limits = ctx.patienceMs ? null : limitsNamed(ctx.shape);
  if (!limits?.calls) return {};
  const c = callClock(limits, { beats: sink?.beats === true });
  const spent = typeof sink?.arrived === "number" ? Date.now() - sink.arrived : 0;
  return { patienceMs: Math.max(1_000, Math.min(OWN_PATIENCE_MS, c.handBackMs ?? c.patienceMs) - Math.max(0, spent)) };
};

/**
 * Where a call to Filament's own tools stands, from what the token's bridge knows of its session.
 * `signal`: the call's own, aborted when it should stop. Memory's tools keep to the project's sessions (`confined`)
 * unless the bridge says the caller reaches every session (`confined: false`): a call no turn places is kept to them.
 * @param {any} ctx @param {AbortSignal | null} [signal] @returns {import("../core/ports.js").AgentToolCtx}
 */
const toolCtxOf = (ctx, signal = null) => ({ cwd: ctx.cwd || "", upstream: ctx.upstream?.id || "", chain: ctx.chain ?? null, turn: ctx.turnId ?? null, ...(ctx.turn && !ctx.turn.done && ctx.turn.toolsAt?.run ? { run: String(ctx.turn.toolsAt.run) } : {}), graph: ctx.graph === true, report: ctx.report === true, launch: ctx.launch === true, ...(ctx.held === true ? { held: true } : {}), ...(ctx.confined !== false ? { confined: true } : {}), ...(ctx.leftOut === true ? { leftOut: true } : {}), ...(ctx.turn?.toolsAt?.rowless === true ? { rowless: true } : {}), visuals: ctx.visuals === true, artifacts: ctx.artifacts === true, thread: ctx.thread === true, flow: ctx.flow === true, browser: ctx.browser === true, skills: ctx.skills === true, ...(ctx.ask === true ? { ask: true } : {}), ...((ctx.turn?.toolsAt?.space ?? ctx.space) === false ? { space: false } : {}), ...(ctx.checklist === false ? { checklist: false } : {}), permit: ctx.permit ?? null, judgeNow: ctx.judgeNow ?? null, modeNow: ctx.modeNow ?? null, askPerson: ctx.askPerson ?? null, rulesAsk: ctx.rulesAsk ?? null, model: String(ctx.turn?.toolsAt?.model || ""), dirs: Array.isArray(ctx.turn?.toolsAt?.dirs) ? ctx.turn.toolsAt.dirs : [], by: ctx.turn?.toolsAt?.by ?? ctx.by ?? null, results: ctx.results ?? null, resultBytes: resultBudget(limitsNamed(ctx.shape)), callOf: ctx.turn && !ctx.turn.done ? (ctx.turn.toolsAt?.callOf ?? null) : null, callIsOwn: ctx.turn && !ctx.turn.done ? (ctx.turn.toolsAt?.callIsOwn ?? null) : null, tell: ctx.turn && !ctx.turn.done ? (ctx.turn.toolsAt?.tell ?? null) : null, ...(ctx.patienceMs ? { patienceMs: ctx.patienceMs } : {}), ...(ctx.weighs === true ? { weighs: true } : {}), ...(ctx.turn && !ctx.turn.done && ctx.turn.toolsAt?.agentsChat === true ? { fenced: true } : {}), ...(ctx.turn && !ctx.turn.done && ctx.turn.toolsAt?.cardOff ? { cardOff: ctx.turn.toolsAt.cardOff } : {}), ...(ctx.turn?.toolsAt?.commandEnv ? { env: ctx.turn.toolsAt.commandEnv } : {}), emit: ctx.emit || null, signal });

/**
 * What the agent is told of Filament's server as it connects (MCP's `instructions`, which Claude Code adds to its system
 * prompt; HarnessV3-ACP AC-R): who Filament is, its own tools, and — for a session given the hands — where they run.
 * @param {any} ctx
 */
export const serverInstructions = (ctx) => {
  // A chat Memory settings leave out is offered none of memory's tools (D4 of 11-01), and its words name none.
  const own = ctx.leftOut === true
    ? "Filament is the harness the person works with you through. This chat is left out of its memory, as the person's Memory settings say, and so are memory's tools. Its `tasks` keeps this session's task graph."
    : "Filament is the harness the person works with you through. While the person has memory on, its memory tools search and keep what the person and earlier sessions learned, and what you learn goes there, not into a memory of your client's own. Its `tasks` keeps this session's task graph.";
  const hands = ctx.native === false ? "" : " Its file and shell tools run through the person's chat client, with its permission prompts, or on their machine; their paths are absolute.";
  // A plain chat given Filament's agent tool (HarnessV4_Tasks E12 step 2): told from the agent's own as it connects;
  // where Filament holds that one back (`held`: Claude Code's, Codex's, Qoder's, Cursor's SDK's, Grok Build's), said plainly
  // (the owner's prompt pass of 11-08); where it can't (Antigravity), asked in place of the agent's own (11-10).
  const launch =
    ctx.launch !== true
      ? ""
      : ctx.held === true
        ? " Its `agent` tool launches Filament's own sub-agents, or the saved agents the person named, each as its card says; your client's own sub-agent tool is off in this session."
        : " Its `agent` tool launches Filament's own sub-agents, or the saved agents the person named, each as its card says. Where your client has a sub-agent tool of its own, Filament's stands beside it: call it directly, by its own name, which is never an agent type of yours, and use it in place of your own, whose helpers Filament's page and wait know nothing of.";
  // Beside the wait of either (HarnessV4_Envelopes_Plan EN3): named, so an agent that holds the server's tools by name
  // knows where an envelope's line points.
  const envelope = ctx.launch === true ? " Its `envelope` opens, oldest first, the results other agents sent you that wait sealed: Filament's line names each as it lands." : "";
  // Beside it (HarnessV4_Background_Plan BG-D7): a command that can take more than a minute goes there. Named wherever
  // the session's list has it (`background`): a sub-agent's too (h1, the owner's of 11-08).
  const background = ctx.launch === true || ctx.background === true ? " Its `background_command` runs any command that can take more than a minute, a test suite or a build, while you keep working; its result comes back to you whole, beside your next tool call or as a message from Filament." : "";
  // Coming back later (x50): named wherever the list has it, as the agent's own timers are off beside it.
  const comeBack = ctx.comeBack === true ? " Its `come_back` comes back to this chat by itself at a time you set, with your note: Filament keeps it across a restart, which a timer of your own would not outlive." : "";
  // A secret asked of the person (t-secret-card): named wherever the list has it, so no key is asked for in chat.
  const secret = ctx.secret === true ? " Its `secret` asks the person for an API key, a token or an app's secret on a card that keeps it where it belongs, unseen by you or any model: never ask for one in chat." : "";
  // A question to the person, served where the agent's program has none of its own (SS-08): named wherever the list has it.
  const asks = ctx.asks === true ? " Its `ask` puts a question to the person on their page, with your choices, and waits for their answer." : "";
  // A harness chat shows the agent's visuals (HarnessV4_Visuals_Plan E16): named, so an agent that holds the server's
  // tools by name knows the picture is there to draw.
  const visuals = ctx.visuals === true ? " Its `show_visual` draws a picture in the person's chat (a diagram, a chart, a screen, a small thing to try) after `visual_guide` gives Filament's rules for it." : "";
  // A harness chat makes the agent's artifacts (HarnessV4_Artifacts_Plan E18), named the same way.
  const artifacts = ctx.artifacts === true ? " Its `artifact` makes a page the person keeps apart from the chat (a tracker, a report, a small tool) in their Artifacts list, under an address of its own." : "";
  // The thread and flow tools, named the same way (the owner's list of 11-08): a client holding them by name until it
  // looks one up, Claude Code's or Codex's tool search, reads here what each is for.
  const thread = ctx.thread === true ? " Its `thread` starts a chat of its own linked to this one, an advisor or a worker you brief and write letters to with `envelope`." : "";
  const flow = ctx.flow === true ? " Its `flow` designs a flow of the person's agents when they ask for one with /flow." : "";
  // A chat of a project has the project's Space (proposal_ux §4.14): `space` is offered it, so `space` is set.
  const space = ctx.space === true ? " Its `space` reads and writes this project's Space, which the person and the project's other chats share: the board of tasks, What happened (its logbook), and routines (work an agent does by itself at a time, or as a watcher when something happens)." : "";
  // A chat whose agents drive its browser (HarnessV4_AgentTools_Plan AT-D7), named the same way.
  const browser = ctx.browser === true ? " Its `browser` drives the browser in the Browser pane beside the person's chat, which they watch: use it to look at the pages you build (localhost) and to work on sites, from the page's snapshot." : "";
  // A chat that offers skills (HarnessV4_Skills_Plan S1-1): told from the agent's own Skill tool, whose skills are its own.
  const skills = ctx.skills === true ? " Its `skill` loads the skills this chat offers, which Filament's context names, and any other of the Library's by its name (a $<name> in the person's message names one to load): a skill's procedure, and the references in its folder, which it lists, reads and searches. It is not your own Skill tool: that one loads the skills of your own folders." : "";
  // Its command line, as the loop's Environment section names it (agent/environment.js `cliCommand`): a coding agent
  // has no such section, and Filament's setup skill reads the line from here (the owner's of 11-05).
  const cli = ctx.cli ? ` Its command line: \`${ctx.cli} --help\` (status, models, keys, coding agents, memory, settings).` : "";
  // The door to every tool of the session's MCP servers (s6 g-door), named where the list has it.
  const door = ctx.door === true ? " Its `mcp` reaches every tool of this session's MCP servers under its own name: it finds them, reads one's words whole, and calls it." : "";
  // A session given Filament's own tools another way holds the door alone here (`doorAlone`: Cursor's SDK), for the
  // wait on a call of its servers handed back running.
  if (ctx.doorAlone === true)
    return `Filament is the harness the person works with you through: its own tools are among yours, and this server holds its door alone.${door} A call of one of those servers that runs longer than your program lets one run comes back running, its id named: \`mcp\`'s wait takes its answer.${cli} The project folder is ${ctx.cwd || "unknown"}.`;
  return `${own}${hands}${launch}${envelope}${background}${comeBack}${secret}${asks}${visuals}${artifacts}${thread}${flow}${space}${browser}${skills}${door}${cli} The project folder is ${ctx.cwd || "unknown"}.`;
};


/**
 * A tool's refusal in its own words, for the call's record: the log and the console's recent calls say why.
 * @param {any} result
 */
const refusalOf = (result) =>
  (Array.isArray(result?.content) ? result.content : []).filter((c) => c?.type === "text").map((c) => c.text).join(" ") || "the tool refused the call";

/**
 * A call's error with what its sparse copy said after its own words (`#widened`), its code kept; the error itself
 * where nothing was said.
 * @param {any} e @param {string} said
 */
const toldIn = (e, said) => (said ? Object.assign(new Error(`${e?.message ?? e}${said}`), e?.code != null ? { code: e.code } : {}) : e);

/**
 * One server's tool as the door reaches it (core/mcp-door.js `DoorTool`): by its whole name and its own, its words and
 * schema as its server gave them, read only where the server says it only reads, and `held` where the session's agent
 * holds it whole among its own tools. @param {string} server @param {any} t @param {boolean} held
 * @returns {import("../core/mcp-door.js").DoorTool}
 */
const doorToolOf = (server, t, held) => ({
  name: `mcp__${server}__${t.name}`,
  description: String(t.description ?? ""),
  input_schema: t.inputSchema ?? { type: "object" },
  server,
  tool: String(t.name),
  ...(t.annotations?.readOnlyHint === true ? { readOnly: true } : {}),
  ...(held ? { held: true } : {}),
});
/** An answer of words, a failure's where `failed`. @param {string} text @param {boolean} [failed] */
const wordsOf = (text, failed = false) => ({ content: [{ type: "text", text }], ...(failed ? { isError: true } : {}) });
/**
 * One of Filament's own tools' answers as MCP says it: its words, and a picture beside them as MCP's image content (the
 * browser's screenshot, AT-D7). @param {{ text?: any, media?: any[], isError?: boolean }} r
 */
const ownAnswer = (r) => {
  const pictures = (r.media || []).map((/** @type {any} */ m) => ({ type: "image", data: m.source.data, mimeType: m.source.media_type }));
  return { content: [{ type: "text", text: String(r.text ?? "") }, ...pictures], ...(r.isError ? { isError: true } : {}) };
};
/** Who a call handed back is said to be of: Filament's own tools by Filament's name. */
const FILAMENT = "Filament";
/** @param {{ own?: boolean, server: string }} r */
const whoseOf = (r) => (r.own ? FILAMENT : r.server);
/**
 * A tool's `permit` that says as its card goes up and as it is answered (`card`, http/handed-calls.js): a permit that
 * settles at once put up no card the person sees, and is down again as soon.
 * @param {((calls: any[], what: string, o?: any) => Promise<any>) | null} permit @param {(up: boolean) => void} card
 */
const carded = (permit, card) =>
  permit &&
  (async (/** @type {any[]} */ calls, /** @type {string} */ what, /** @type {any} */ o) => {
    card(true);
    try {
      return await permit(calls, what, o);
    } finally {
      card(false);
    }
  });
/**
 * The chat's name at Filament's MCP door, which the calls its agent was handed back are kept by: its session's door's
 * where it has one (toolset.js gives it as the turn's), else its running turn's. "" where neither names one.
 * @param {any} at
 */
const handedChatOf = (at) => String(at.door?.chat || (at.turn && !at.turn.done ? at.turn.toolsAt?.door : "") || "");
/**
 * An answer with Filament's words after it (`#tailed`): at the end of its last part where that is words, else as a part
 * of their own after its pictures. @param {any} result @param {string} tail
 */
const withTail = (result, tail) => {
  const content = Array.isArray(result?.content) ? result.content : [];
  const last = content.at(-1);
  return {
    ...result,
    content: last?.type === "text" ? [...content.slice(0, -1), { ...last, text: last.text ? `${last.text}\n\n${tail}` : tail }] : [...content, { type: "text", text: tail }],
  };
};
/**
 * A tool's context for a call of one of Filament's own tools through the door (s6 g-door): the agent's call it came in
 * is the door's, claimed by it already (`call`), so the tool that looks for its call by its own name finds that one, and
 * whose call it is by the door's.
 * @param {any} tctx @param {{ tool: string, call: { id: string, round: number } | null } | undefined} door
 */
const calledThrough = (tctx, door) =>
  !door || !tctx.callOf
    ? tctx
    : {
        ...tctx,
        callOf: (/** @type {string} */ n) => (n === door.tool ? Promise.resolve(door.call) : tctx.callOf(n)),
        callIsOwn: tctx.callIsOwn ? (/** @type {string} */ n) => tctx.callIsOwn(n === door.tool ? MCP_DOOR : n) : null,
      };

export class McpToolServer {
  /**
   * @param {{ bridge: any, hands?: any, log?: (level: string, msg: string) => void, tools?: import("../core/ports.js").AgentTools | null, cli?: string,
   *   redactOf?: ((chainId: string) => ((text: string) => string) | null) | null }} o
   *   `tools`: Filament's own tools for the agent's session; `cli`: Filament's command line, as the agent's shell runs it;
   *   `redactOf`: the redaction of the chat a session's calls are for, as its settings stand (`privacy.redact`), which
   *   its hands' answers go through — it throws where they cannot be read (sessions/service.js `redactorFor`)
   */
  constructor({ bridge, hands, log = () => {}, tools = null, cli = "", redactOf = null }) {
    this.bridge = bridge;
    this.hands = hands || bridge?.hands;
    this.log = log;
    this.tools = tools;
    this.cli = cli;
    this.redactOf = redactOf;
    /**
     * The hook door's answer (http/agent-hooks.js `answer`), for a hook that calls the hook tool (`#hook`): the server
     * gives it once its door is made. @type {import("./agent-hooks.js").HookAnswer | null}
     */
    this.hooks = null;
    this.hits = [];
    /** The session behind a token: the ACP bridge's, and any other bridge's the server adds (Codex's). @type {(token: string) => any} */
    this.contextFor = (token) => this.bridge.contextForMcpToken(token);
    /**
     * Filament's MCP door to the chats' servers (http/mcp-connector.js), which the door of this server reaches their
     * tools through (s6 g-door): the server gives it once it is made; none, and a session has the door for Filament's
     * own tools alone. @type {ReturnType<typeof import("./mcp-connector.js").createConnectorDoor> | null}
     */
    this.connectors = null;
    /**
     * Where an answer is kept whole that a session's agent's program would take only a head of (app/result-store.js, s6
     * g-results): the server gives it; none, and every answer goes whole. @type {import("../core/ports.js").ResultStore | null}
     */
    this.results = null;
    /**
     * Each agent's clock on a call (core/call-clock.js, s6 g-time) — when a call streams with beats, and when a call of a
     * chat's server through the door is handed back —: the server gives it, a test one of its own.
     * @type {typeof callClock}
     */
    this.clockOf = callClock;
    /** Tool calls as durable operations (the server's hook, `#op`). @type {((title: string, opts?: any) => void) | null} */
    this.onOp = null;
  }
  /**
   * Each session's door, by its token, the one asked longest ago let go first past READ_MAX: the tools it read through
   * it (a load, or a call that handed their words), a call of one of which runs, and `listed` once its list held the
   * door, which it then keeps for the session whatever Filament's own words become (`#fitted`). A session opened again
   * after a restart reads a tool's words once more before its call runs.
   * @type {Map<string, { read: Set<string>, listed: boolean }>}
   */
  #doors = new Map();
  /** Bounded cache of shaped tool sets from `#fitted` keyed by session shape + own-tool signature. @type {Map<string, any>} */
  #fittedCache = new Map();
  /** @param {string} token */
  #doorBy(token) {
    const s = this.#doors.get(token) || { read: new Set(), listed: false };
    this.#doors.delete(token);
    this.#doors.set(token, s);
    for (const k of this.#doors.keys()) {
      if (this.#doors.size <= READ_MAX) break;
      this.#doors.delete(k);
    }
    return s;
  }
  // Tool calls as durable operations, injected by the server as `mcp.onOp`. `hits` is in-RAM and capped at 100, so
  // "which tool calls failed overnight" had no durable answer. Every field it records is a fixed enum or a truncated
  // error — never a tool's arguments or output, because those are conversation and ops.jsonl is durable.
  #op(title, opts) { try { this.onOp?.(title, opts); } catch { /* observability must never break a tool call */ } }
  // `sink` is a per-call object the tool fills in as it runs: who actually did the work (`client` — the chat tool's
  // own Read/Bash, so it rendered a native card — or `filament`, meaning the client had no such tool and Filament's own
  // hands ran it under the permission policy), and whether the result was paged. Per call rather than per server,
  // because a batched JSON-RPC message runs its calls concurrently and an instance field would interleave.
  /** @param {any} token @param {string} method @param {string | null} tool @param {boolean} ok @param {string | null} [error] @param {any} [sink] */
  #hit(token, method, tool, ok, error = null, sink = null) { this.hits.push({ at: Date.now(), token: String(token || "").slice(0, 6), method, tool: tool || null, ok, via: sink?.via || null, paged: sink?.paged || null, ...(error ? { error: String(error).slice(0, 200) } : {}) }); if (this.hits.length > 100) this.hits.shift(); this.log(ok ? "debug" : "info", `[mcp] ${method}${tool ? " " + tool : ""} (${String(token || "").slice(0, 6)}) ${ok ? "ok" : "error: " + error}${sink?.via ? ` via ${sink.via}` : ""}${sink?.paged ? " (paged)" : ""}`);
    // The durable copy. `via` is the useful half: it says whether the client's own tool or Filament's hands did the
    // work, which is the divergence the Agents tab measures. A failure is a warning so it reaches the badge. A hook's
    // call is none of the agent's tool calls: it has none, as an HTTP hook has none (the turn's record counts them).
    if (tool && !sink?.hook) this.#op(`${method} ${tool} ${ok ? "ok" : "failed"}${sink?.via ? ` via ${sink.via}` : ""}`, {
      sub: "tool", level: ok ? "info" : "warn",
      detail: { method, tool, ok: !!ok, via: sink?.via || null, paged: sink?.paged || null, error: error ? String(error).slice(0, 160) : undefined },
      ref: { sessionId: token ? String(token).slice(0, 6) : null },
    }); }
  // The page limits for this call, from the upstream's own settings. 0 means no cap, which is how `nativePaging: false`
  // is expressed — and why an unset or non-numeric value (an upstream that is no agent has none) falls back to the
  // schema's defaults rather than to 0.
  #pageOpts(ctx) {
    const acp = ctx?.upstream?.acp || {};
    if (acp.nativePaging === false) return { lines: 0, chars: 0 };
    const lines = Number(acp.nativePageLines), chars = Number(acp.nativePageChars);
    return {
      lines: Number.isFinite(lines) && lines > 0 ? Math.floor(lines) : DEFAULT_PAGE_LINES,
      chars: Number.isFinite(chars) && chars > 0 ? Math.floor(chars) : DEFAULT_PAGE_CHARS,
    };
  }

  // Streamable HTTP: JSON-RPC over POST; notifications get 202; GET (SSE stream) is not offered. A call whose agent asked
  // for its progress and takes its answer as a stream, where progress holds the agent's clock off (core/call-clock.js,
  // s6 g-time), is answered as one: the call's progress while it runs — its server's, through the door, and Filament's
  // word that it still runs, each beat it is quiet —, then its answer; every other request in JSON.
  async handle(req, res, token, body) {
    if (req.method === "DELETE") { res.writeHead(200); return res.end(); }
    if (req.method !== "POST") { res.writeHead(405, { allow: "POST, DELETE" }); return res.end("MCP: POST JSON-RPC only"); }
    let msg; try { msg = typeof body === "string" ? JSON.parse(body) : body; } catch { return this.#json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); }
    const ctx = this.contextFor(token);
    if (!ctx) return this.#gone(res, token, msg);
    // The agent let go of its request (Stop cancels its prompt, and its client drops the call): what runs for it stops.
    const hungUp = new AbortController();
    res.on?.("close", () => { if (!res.writableEnded) hungUp.abort(new Error("the agent let go of the call")); });
    // Each call's sink: a hook's says, once its answer was written or could not be, whether the turn's own reached the
    // agent (`#hook`), as the HTTP hook door says it; a call's whose answer carried the turn's words, whether they did
    // (`#tailed`).
    const sinks = [];
    const one = async (m) => {
      if (!m || m.jsonrpc !== "2.0" || !m.method) return { jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32600, message: "invalid request" } };
      if (m.id == null) return null; // notification
      const sink = { ...(m[STREAMED] || {}), arrived: Date.now() };
      sinks.push(sink);
      // Recorded by the tool the call ran: a call through the door by the server's own tool (`sink.tool`, s6 g-door).
      try { const result = await this.#dispatch(m, ctx, sink, hungUp.signal, token); this.#hit(token, m.method, sink.tool || m.params?.name, !result?.isError, result?.isError ? refusalOf(result) : null, sink); sink.answered = true; return { jsonrpc: "2.0", id: m.id, result }; }
      catch (/** @type {any} */ e) { this.#hit(token, m.method, sink.tool || m.params?.name, false, e.message, sink); return { jsonrpc: "2.0", id: m.id, error: { code: e.code && Number.isInteger(e.code) ? e.code : -32000, message: e.message } }; }
    };
    const progressToken = !Array.isArray(msg) && msg?.method === "tools/call" && msg.id != null ? msg.params?._meta?.progressToken : undefined;
    const clock = progressToken != null && /\btext\/event-stream\b/i.test(String(req.headers?.accept || "")) ? this.clockOf(limitsNamed(ctx.shape)) : null;
    try {
      if (Array.isArray(msg)) { const out = (await Promise.all(msg.map(one))).filter(Boolean); return out.length ? this.#json(res, 200, out) : (res.writeHead(202), res.end()); }
      if (clock?.beatMs) return await this.#streamed(res, msg, progressToken, clock.beatMs, one);
      const r = await one(msg); if (!r) { res.writeHead(202); return res.end(); }
      return this.#json(res, 200, r);
    } finally {
      for (const s of sinks) {
        s.written?.(s.answered === true && s.own === true && !hungUp.signal.aborted);
        // A call's answer a wait handed over, kept for the next where it never reached the agent (s6 g-time).
        s.delivered?.(s.answered === true && !hungUp.signal.aborted);
        for (const reached of s.tailSent || []) reached(s.answered === true && !hungUp.signal.aborted);
      }
    }
  }
  /**
   * A POST whose token names no session, answered before its body is read (the front door asks it first): a caller
   * without a live token never has its body taken in. True when it answered.
   * @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res @param {string} token
   */
  refuseUnknown(req, res, token) {
    if (req.method !== "POST" || this.contextFor(token)) return false;
    this.#gone(res, token, null);
    return true;
  }
  /** The answer for a token whose conversation is gone, the call's id where its body was read. */
  #gone(res, token, msg) { this.#hit(token, msg?.method || "?", null, false, "unknown token"); return this.#json(res, 404, { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32001, message: "unknown Filament MCP token (the conversation is gone)" } }); }
  /**
   * A call answered as a stream: its progress while it runs, strictly rising — the server's own through the door
   * (`sink.progress`), Filament's word that it still runs each `beatMs` it is quiet — and then its answer. The call
   * knows it beats (`sink.beats`): a wait of Filament's answers within its own longest then, not the agent's clock.
   * @param {import("node:http").ServerResponse} res @param {any} msg @param {string | number} progressToken
   * @param {number} beatMs @param {(m: any) => Promise<any>} one
   */
  async #streamed(res, msg, progressToken, beatMs, one) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (/** @type {any} */ o) => writeHeld(res, `event: message\ndata: ${JSON.stringify(o)}\n\n`);
    const progress = createProgress();
    const started = Date.now();
    let said = started;
    const tell = (/** @type {any} */ p) => {
      if (res.writableNeedDrain) return;
      said = Date.now();
      send({ jsonrpc: "2.0", method: "notifications/progress", params: { ...p, progressToken } });
    };
    const beat = setInterval(() => void (!res.writableNeedDrain && Date.now() - said >= beatMs - 50 && tell(progress.beat(Date.now() - started))), beatMs);
    beat.unref?.();
    try {
      const r = await one({ ...msg, [STREAMED]: { beats: true, progress: (/** @type {any} */ p) => tell(progress.said(p)) } });
      if (r) send(r);
    } finally {
      clearInterval(beat);
      res.end();
    }
  }
  #json(res, status, obj) { const s = JSON.stringify(obj); res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(s) }); res.end(s); }
  // The instructions as the agent connects, naming the Space's, the thread's and the flow's tools only where the
  // session's list has them: each is listed only where its chat resolves (a project, a chain that draws flows),
  // which the session's flags alone do not say (the review of 11-08). The background command is named wherever the list
  // has it, a sub-agent's list too (h1).
  #instructions(ctx, token = "") {
    const names = new Set((this.tools?.list(toolCtxOf(ctx)) || []).map((t) => t.name));
    return serverInstructions({ ...ctx, cli: this.cli, space: names.has(SPACE), thread: ctx.thread === true && names.has(THREAD), flow: ctx.flow === true && names.has(FLOW_NAME), background: names.has(BACKGROUND_COMMAND), comeBack: names.has(COME_BACK), secret: names.has(SECRET), asks: names.has(ASK_OWN_TOOL.name), door: this.#fitted(ctx, token).door });
  }

  /**
   * Fast check for whether the session has Filament's MCP door, avoiding `shapeServer()` on every own-tool call in
   * `#handsBack` when any unconditional door condition holds.
   * @param {any} ctx @param {string} [token]
   */
  #hasDoor(ctx, token = "") {
    if (ctx.doorAlone === true) return true;
    const limits = limitsNamed(ctx.shape);
    if (!limits || limits.budget || ctx.door?.servers?.length || (token && this.#doors.get(token)?.listed === true)) return true;
    return this.#fitted(ctx, token).door;
  }

  // The session's list: Filament's own tools, and the hands where it takes them. An agent that keeps only so much of its
  // servers' tools (Antigravity: past its budget the heaviest go unseen) is given its share of the session's split
  // (`splitFor`, s6 g-agy) — the core set first, each whole —, the rest at Filament's door, which its words name.
  // `token`: the session's, whose door stays once its list held it.
  #fitted(ctx, token = "") {
    // A session given Filament's own tools another way (`doorAlone`: Cursor's SDK, as its custom tools) holds the door
    // alone here, for a call of its chat's servers handed back past its program's clock (s6 g-time).
    if (ctx.doorAlone === true) {
      const whole = [loadsWhole(DOOR_ALONE_SERVED)];
      return { whole, listed: whole, own: {}, shaped: null, door: true, left: [], core: [MCP_DOOR] };
    }
    // Every one marked to load whole, the hands too (agent-tools.js `loadsWhole`, TL-03) — less those the person switched
    // off (k18).
    const off = new Set(ctx.handsOff || []);
    const hands = ctx.native === false ? [] : MCP_TOOLS.filter((t) => !off.has(t.name));
    const listedTools = this.tools ? this.tools.list(toolCtxOf(ctx)) : [];
    const limits = limitsNamed(ctx.shape);
    const budgeted = !!limits?.budget;
    const knownDoor = budgeted || !limits || !!ctx.door?.servers?.length || (!!token && this.#doors.get(token)?.listed === true);
    const declared = budgeted ? (ctx.split?.declared?.filament ?? null) : null;
    const cacheKey = JSON.stringify([
      ctx.shape ?? null,
      ctx.native !== false,
      hands.map((t) => t.name),
      knownDoor,
      declared,
      listedTools.map((t) => [t.name, t.description ?? "", t.inputSchema ?? null]),
    ]);
    const hit = this.#fittedCache.get(cacheKey);
    if (hit) {
      this.#fittedCache.delete(cacheKey);
      this.#fittedCache.set(cacheKey, hit);
      return hit;
    }
    const own = [...hands, ...listedTools].map(loadsWhole);
    // Shaped for the agent's program where a probe measured it (core/tool-shape.js, s6 g-shape): a name it takes, the
    // schema keywords its model never reads said in words, and words past its cap as their head and the door's place for
    // the rest (s6 g-door).
    const core = [...CORE_TOOLS, ...hands.map((t) => t.name)];
    // Only shape `own` alone when `knownDoor` is false (so we need to check whether shaping itself requires the door);
    // otherwise go straight to shaping `whole` once instead of running `shapeServer()` twice.
    const ownShaped = !knownDoor && limits ? shapeServer(limits, "filament", own, { core }) : null;
    // The door is the session's where the chat's servers reach it through Filament's (`ctx.door`), its split leaves some
    // of its tools to it, or Filament's own need it: a tool its program could be given no name of, or words it reads only
    // in part — or may, where no probe measured its program, which could leave any of them out or cut them unseen. Once
    // its list held it, it stays the session's: Filament's own words change as the person saves agents, and the agent
    // holds its list. An agent with a budget always has it: it is how the rest is reached (`splitFor`).
    const door = knownDoor || (!!ownShaped && (ownShaped.door.length > 0 || ownShaped.cut.length > 0));
    const whole = door ? [...own, loadsWhole(DOOR_SERVED)] : own;
    const shaped = door && limits ? shapeServer(limits, "filament", whole, { core }) : ownShaped;
    const ownOf = (/** @type {string} */ n) => (shaped && Object.hasOwn(shaped.own, n) ? shaped.own[n] : n);
    // Its share of the split, where the session has one: none made (the agent opened past the bridge), its core set and
    // door alone, so its program leaves none out unseen.
    const mine = budgeted ? new Set(declared ?? [MCP_DOOR, ...core]) : null;
    const all = shaped ? shaped.tools : whole;
    const listed = mine ? all.filter((t) => mine.has(ownOf(t.name))) : all;
    const left = mine ? all.filter((t) => !mine.has(ownOf(t.name))).map((t) => ownOf(t.name)) : [];
    const result = { whole, listed, own: shaped?.own ?? {}, shaped, door, left, core };
    this.#fittedCache.set(cacheKey, result);
    if (this.#fittedCache.size > 64) {
      const oldest = this.#fittedCache.keys().next().value;
      if (oldest !== undefined) this.#fittedCache.delete(oldest);
    }
    return result;
  }
  /**
   * A session's split of its agent's budget for its servers' tools (core/tool-shape.js `shapeTools`, s6 g-agy), made for
   * each turn that may open it, before its agent lists them: Filament's own whole, its door first and its core set after, then
   * every tool of the chat's servers at Filament's MCP door as they list them now, the lightest first, within the budget
   * less what its program spends besides (`ctx.reserve`, its skills) — the rest at the door. The connector holds each
   * server's share under the split's key, which their addresses name; a server that does not answer now has none
   * declared. Null where the session's agent keeps all its servers' tools, or no probe measured its program.
   * @param {string | null | undefined} token @returns {Promise<import("../core/ports.js").ToolSplit | null>}
   */
  async splitFor(token) {
    const ctx = token ? this.contextFor(token) : null;
    const limits = ctx ? limitsNamed(ctx.shape) : null;
    if (!ctx || !limits?.budget) return null;
    const f = this.#fitted({ ...ctx, split: null }, String(token));
    const chat = ctx.door?.servers?.length && this.connectors ? String(ctx.door.chat || "") : "";
    const theirs = chat ? (await /** @type {NonNullable<McpToolServer["connectors"]>} */ (this.connectors).tools(chat, { limits, door: true, split: null }, ctx.door.servers)).filter((s) => !s.problem) : [];
    const shape = shapeTools(limits, [{ name: "filament", tools: f.whole, core: f.core, first: [MCP_DOOR] }, ...theirs.map((s) => ({ name: s.server, tools: s.tools }))], { reserve: Math.max(0, Number(ctx.reserve) || 0) });
    if (!shape) return null;
    const declared = shape.declared;
    const key = shortHash(JSON.stringify([...Object.entries(declared)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), 12);
    if (chat) /** @type {NonNullable<McpToolServer["connectors"]>} */ (this.connectors).holdSplit?.(chat, key, declared);
    const door = Object.fromEntries(shape.servers.filter((s) => s.door.length).map((s) => [s.name, s.door]));
    this.log(shape.over ? "warn" : "debug", `[mcp] split (${String(token).slice(0, 6)}): ${Object.entries(declared).map(([s, n]) => `${s} ${n.length}`).join(", ")} declared, ${Number(shape.bytes).toLocaleString("en-US")} of ${Number(shape.room).toLocaleString("en-US")} bytes${shape.over ? " — Filament's core set alone is past it" : ""}`);
    return { key, declared, door, bytes: Number(shape.bytes), room: Number(shape.room), over: shape.over };
  }
  /**
   * The door's index for a session (core/mcp-door.js, s6 g-door): Filament's own tools, and every tool of the chat's
   * servers at Filament's MCP door, each by its whole name and its own, marked `held` where the session's agent holds
   * it whole among its own tools — listed under a name, its words and schema not cut, not shortened to its budget. As
   * the servers given it list their tools now. Null where the session has no door.
   * @param {any} ctx @param {string} token
   * @returns {Promise<{ index: import("../core/mcp-door.js").DoorIndex, chat: string | null } | null>}
   */
  async #doorOf(ctx, token) {
    const f = this.#fitted(ctx, token);
    if (!f.door) return null;
    const partly = new Set([...(f.shaped?.cut ?? []), ...(f.shaped?.door ?? []).map((d) => d.tool), ...f.left]);
    const own = f.whole.filter((t) => t.name !== MCP_DOOR).map((t) => doorToolOf("filament", t, !partly.has(t.name)));
    const chat = ctx.door?.servers?.length ? String(ctx.door.chat || "") : "";
    const theirs = chat && this.connectors ? await this.connectors.tools(chat, this.#servedAs(ctx.door), ctx.door.servers) : [];
    return { index: doorIndex([...own, ...theirs.flatMap((s) => s.tools.map((t) => doorToolOf(s.server, t, s.whole.has(String(t.name)))))]), chat: chat || null };
  }
  /** How the session's agent is served its chat's servers at Filament's MCP door, as its door names it. @param {any} door */
  #servedAs(door) {
    return { limits: limitsNamed(door?.shape), door: true, split: typeof door?.split === "string" && door.split ? door.split : null };
  }
  /**
   * The words of Filament's context for a session that has Filament's door (core/mcp-door.js `doorContext`, s6 g-door):
   * each of its chat's servers there, and each tool its agent's program was not given, by its whole name and first line —
   * Filament's own the session's split left to the door among them (s6 g-agy), where `token` names a session. Asked by
   * the bridge as the session opens, and as it stands at each turn after — `at` the session as that turn holds it,
   * which the token finds only once the turn takes it. Null where the door reaches nothing the session's list does not
   * hold.
   * @param {import("../core/ports.js").McpDoor | null | undefined} door @param {string | null} [token]
   * @param {import("../core/ports.js").McpContext | null} [at]
   * @returns {Promise<string | null>}
   */
  async doorWords(door, token = null, at = null) {
    const ctx = token ? (at ?? this.contextFor(token)) : null;
    const f = ctx ? this.#fitted(ctx, String(token)) : null;
    const unseen = new Set([...(f?.left ?? []), ...(f?.shaped?.door ?? []).map((d) => d.tool)]);
    const own = f && unseen.size ? [{ name: "filament", tools: f.whole.filter((t) => t.name !== MCP_DOOR), unseen: f.whole.filter((t) => unseen.has(t.name)), problem: null }] : [];
    const servers = door?.servers?.length && this.connectors ? await this.connectors.tools(String(door.chat), this.#servedAs(door), door.servers) : [];
    return doorContext([...own, ...servers.map((s) => ({ name: s.server, tools: s.tools, unseen: s.tools.filter((t) => !s.listed.has(String(t.name))), problem: s.problem }))]);
  }
  /**
   * What Filament holds of its own tools for a session: each whole as it is defined, before an agent's budget leaves any
   * to the door (`#fitted`) — the ledger the parity harness holds what reached the agent's model to (s6 g-contract). Null
   * for a token that names no session. @param {string | null | undefined} token @returns {any[] | null}
   */
  heldFor(token) {
    const ctx = token ? this.contextFor(token) : null;
    return ctx ? this.#fitted(ctx, String(token)).whole : null;
  }
  /**
   * What a session reads of its tools as it stands (core/tools-read.js): Filament's own as its address lists them, and
   * each of its chat's servers at Filament's MCP door as the session is listed them, by their own names. A server that
   * does not answer now is named apart (`unknown`): what it serves is not known. Null for a token that names no session.
   * `chain`: the chat the session serves, where its address names none — between its turns, once the plan its last turn
   * made is let go — so its tools are read as that chat lists them, not as no chat's.
   * @param {string | null | undefined} token @param {{ chain?: string | null }} [o]
   * @returns {Promise<{ read: import("../core/tools-read.js").ToolsRead, unknown: string[] } | null>}
   */
  async readFor(token, { chain = null } = {}) {
    const at = token ? this.contextFor(token) : null;
    const ctx = at && at.chain == null && chain ? { ...at, chain } : at;
    if (!ctx) return null;
    const own = Array.isArray(ctx.asOpened?.tools) ? ctx.asOpened.tools : this.#fitted(ctx, String(token)).listed;
    const chat = ctx.door?.servers?.length && this.connectors ? String(ctx.door.chat || "") : "";
    const connectors = /** @type {NonNullable<McpToolServer["connectors"]>} */ (this.connectors);
    // A chat the door let go of between its turns is held again as its next turn starts: what its servers serve the
    // session is not known till then, not gone.
    const held = !!chat && connectors.holds(chat);
    const theirs = held ? await connectors.tools(chat, this.#servedAs(ctx.door), ctx.door.servers) : [];
    const known = theirs.filter((s) => !s.problem);
    return {
      read: toolsRead([{ server: "filament", tools: own }, ...known.map((s) => ({ server: s.server, tools: s.tools.filter((t) => s.listed.has(String(t.name))) }))]),
      unknown: chat && !held ? [...ctx.door.servers] : theirs.filter((s) => s.problem).map((s) => s.server),
    };
  }

  /**
   * What a session's own address answered its agent as it listed it, kept with the session by its bridge (`ctx.opened`)
   * as it went out, for a fork of it at an address of its own to be answered the same (`asOpened`). Not what a fork that
   * writes Filament's summary at the session's own address is answered (`writing`): that is the fork's, not the
   * session's. @param {any} ctx @param {"initialize" | "tools"} part @param {any} answer
   */
  #keepOpened(ctx, part, answer) {
    if (typeof ctx.opened === "function" && ctx.writing !== true) ctx.opened(part, JSON.parse(JSON.stringify(answer)));
  }

  /** @param {any} m @param {any} ctx @param {any} [sink] @param {AbortSignal | null} [hungUp] @param {string} [token] */
  async #dispatch(m, ctx, sink = {}, hungUp = null, token = "") {
    switch (m.method) {
      case "initialize": {
        const protocolVersion = typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "2025-03-26";
        // A fork of a session at an address of its own is answered what the session's was as its agent listed it
        // (`asOpened`): the words its prompt holds, which the provider's cache holds, where the settings may say otherwise
        // now. Each answer goes in the protocol's version its program asked for.
        if (ctx.asOpened?.initialize) return { ...ctx.asOpened.initialize, protocolVersion };
        const result = { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "filament", version: VERSION }, instructions: this.#instructions(ctx, token) };
        this.#keepOpened(ctx, "initialize", result);
        return result;
      }
      case "ping": return {};
      // The hands only when the agent's built-in tools are off or steered; Filament's own tools as the session has them.
      // What this address listed is Filament's own hand for the agent's permission requests (turn-bridge `loopCalls`):
      // a server's name is the agent's config's to give, this address only Filament's. A fork of a session at an address
      // of its own is listed what the session's was (`asOpened`), and holds the door where that held it.
      case "tools/list": {
        const kept = Array.isArray(ctx.asOpened?.tools) ? ctx.asOpened.tools : null;
        const { listed: tools, left } = kept ? { listed: kept, left: [] } : this.#fitted(ctx, token);
        if (left.length) this.log("info", `[mcp] tools/list (${String(token).slice(0, 6)}) within the agent's budget for its servers' tools: ${left.join(", ")} at Filament's door`);
        ctx.listed?.(tools.map((t) => t.name));
        if (token && tools.some((t) => t.name === MCP_DOOR)) this.#doorBy(token).listed = true;
        if (!kept) this.#keepOpened(ctx, "tools", tools);
        return { tools };
      }
      case "tools/call":
        // What Filament answers reaches the agent's model whole, or as its head and a pointer it reads back (s6 g-results),
        // and what the agent's turn owes it after that (`#tailed`).
        // Under way by its tool's name (core/doing.js): a stall names it.
        return this.#tailed(await whileDoing(`tool ${String(m.params?.name ?? "")}`, () => this.#toolCall(m, ctx, sink, hungUp, token)), ctx, String(m.params?.name ?? ""), sink);
      case "resources/list": return { resources: [] };
      case "prompts/list": return { prompts: [] };
      default: throw Object.assign(new Error(`method not found: ${m.method}`), { code: -32601 });
    }
  }

  /**
   * One call of a tool of Filament's server, answered as Filament's tools, its hands, its door and the agent's hooks
   * answer: what goes back before it is fitted to the agent (`#keptWithin`). @param {any} m @param {any} ctx @param {any} sink
   * @param {AbortSignal | null} hungUp @param {string} token
   */
  async #toolCall(m, ctx, sink = {}, hungUp = null, token = "") {
    const args = m.params?.arguments || {};
    // A name the agent's program was given in place of a tool's own (core/tool-shape.js `own`) is called by the tool's own.
    const asked = m.params?.name;
    const own = typeof asked === "string" && ctx.shape && asked !== HOOK_TOOL && !this.tools?.has(asked) && !MCP_TOOLS.some((t) => t.name === asked) ? this.#fitted(ctx, token).own : null;
    const name = own && Object.hasOwn(own, asked) ? own[asked] : asked;
    if (name === HOOK_TOOL && !this.tools?.has(name)) return this.#hook(args, ctx, token, sink, hungUp);
    // The session writes Filament's summary (HarnessV3-ACP AC5-4): it reads only, so no tool runs for it. Its tools
    // stay listed — the list is part of the prompt the agent's cache holds.
    if (ctx.writing === true) return { content: [{ type: "text", text: WRITING_REFUSAL }], isError: true };
    // The door to every tool of the session's MCP servers (s6 g-door): its find and load answered, a call unwrapped to
    // the tool it names and judged as that tool's own call.
    if (name === MCP_DOOR && !this.tools?.has(name)) return this.#door(args, ctx, sink, hungUp, token);
    // A session holding the door alone has no other tool here: Filament's own reach it as its program's custom tools.
    if (ctx.doorAlone === true) throw Object.assign(new Error(`unknown tool: ${name}`), { code: -32601 });
    // A fork that weighs the person's note beside the running turn (k16) only reads: anything else is refused before
    // it runs, in the words the loop's fork is answered. Its tools stay listed, as the session's — its cache.
    const weighed = ctx.weighs === true ? weighingRefusal(name) : null;
    if (weighed) return { content: [{ type: "text", text: weighed }], isError: true };
    // The turn the call is for, as the session's own requests find theirs (the bug report's P1): while the agent's
    // own turn is asked for, the one that takes the session. A bridge whose agent begins no turns of its own has
    // none to wait for.
    const at = ctx.settled ? await ctx.settled() : ctx;
    // The running turn hears what it asked for, which finds the agent's call it came in where the agent names that one
    // nowhere Filament reads (agent-run.js `served`).
    if (at.turn && !at.turn.done) at.turn.toolsAt?.served?.(name, args);
    // The call stops with its turn, or when the agent lets go of it.
    const over = at.turn?.over?.signal || null;
    const signal = over && hungUp ? AbortSignal.any([over, hungUp]) : over || hungUp;
    // Filament's own hands (Read, Bash … where the session is given them): what one answers, and an error, leave
    // through the chat's redaction as its tools' answers do (agent-tools.js, k15, TL-16), read before it runs — a
    // chat whose settings cannot be read is answered nothing run. Its tools' answers went through it already.
    /** @type {((text: string) => string) | null} */
    let clean = null;
    const said = (/** @type {string} */ text) => (clean ? clean(text) : text);
    // Whose turn's words its answer's end carries, by the tool it ran (`#tailed`).
    const tctx = calledThrough({ ...toolCtxOf(at, signal), ...patienceOf({ shape: at.shape ?? ctx.shape, patienceMs: at.patienceMs ?? ctx.patienceMs }, sink) }, sink.door);
    sink.tailAs = { name, ctx: tctx };
    const run = async () => {
      if (this.tools?.has(name)) {
        // Its turn hears whether Filament refused it, and in what words (core/drift.js, d-refused), handed back or not.
        const heard = (/** @type {any} */ r) => {
          if (at.turn && !at.turn.done) at.turn.toolsAt?.ownEnded?.(name, args, r.isError ? String(r.text ?? "") : null);
          return r;
        };
        const back = this.#handsBack(at, ctx, sink, token);
        if (back) return this.#ownHanded(name, args, tctx, back, signal, sink, heard);
        return ownAnswer(heard(await this.tools.call(name, args, tctx)));
      }
      // A session not given the hands has none to call: they were never listed to it.
      if (at.native === false) throw Object.assign(new Error(`unknown tool: ${name}`), { code: -32601 });
      // One the person switched off (k18): as the session opened without it, or as the running turn reads the chat's
      // switches, should its session have kept it listed (an agent that cannot open its session again).
      if ((at.handsOff || []).includes(name) || handsOffOf(at.turn && !at.turn.done ? at.turn.toolsAt?.off || [] : []).includes(name))
        return { content: [{ type: "text", text: handOffWords(name) }], isError: true };
      // One the card in force goes without (its `toolsOff`): refused as the turn reads it, its session's list as it was.
      const cardOff = at.turn && !at.turn.done ? (at.turn.toolsAt?.cardOff?.() ?? null) : null;
      if (handCardOff(cardOff, name)) return { content: [{ type: "text", text: String(cardOff?.words) }], isError: true };
      // The chat the session's answers go by: its turn's, else the one its conversation was last given (`privacyChain`).
      const chat = at.chain ?? at.privacyChain ?? null;
      if (this.redactOf && chat) {
        try {
          clean = this.redactOf(chat);
        } catch {
          return { content: [{ type: "text", text: SETTINGS_UNREAD }], isError: true };
        }
      }
      return { content: [{ type: "text", text: said(String((await this.call(name, args, at, sink, clean)) ?? "")) }] };
    };
    try { return await run(); }
    catch (/** @type {any} */ e) { if (e.code === -32601) throw e; return { content: [{ type: "text", text: said(`Error: ${e.message}`) }], isError: true }; }
  }

  /**
   * Where a call of one of Filament's own tools may be handed back once its permission card's wait on the person spent
   * the agent's clock (t-own-card-clock): in a turn of the chat that runs, at the chat's name at Filament's MCP door, on the agent's clock
   * on a call of Filament's where it has one (`#clockOf`: none where the call beats), and in a session with the door,
   * whose wait takes its answer. Null where it may not: it is answered as it runs.
   * @param {any} at @param {any} ctx @param {any} sink @param {string} token
   * @returns {{ chat: string, over: AbortSignal, handBackMs: number } | null}
   */
  #handsBack(at, ctx, sink, token) {
    const over = at.turn && !at.turn.done ? at.turn.over?.signal : null;
    const chat = handedChatOf(at);
    if (!over || !chat || typeof this.connectors?.callOwn !== "function") return null;
    const { handBackMs } = this.#clockOf(ctx, sink);
    return handBackMs != null && Number.isFinite(handBackMs) && this.#hasDoor(at, token) ? { chat, over, handBackMs } : null;
  }

  /**
   * A call of one of Filament's own tools that may be handed back (`#handsBack`): run through the chat's table of calls
   * handed back (http/handed-calls.js), its permission card told as it goes up — the tool's own `permit` —, and handed
   * back past the agent's clock once it has asked: a card still up stays up and the tool runs once allowed, one answered
   * runs on, and the agent's wait takes its answer. Its call's hang-up no longer stops it then; its turn's end does. What the tool says under the
   * agent's call after that is said under the call it came in, claimed as it is handed back, while the agent still waits
   * on it.
   * @param {string} name @param {any} args @param {any} tctx @param {{ chat: string, over: AbortSignal, handBackMs: number }} back
   * @param {AbortSignal | null} signal @param {any} sink @param {(r: any) => any} heard  the tool's answer, told to its turn
   */
  async #ownHanded(name, args, tctx, back, signal, sink, heard) {
    const tools = /** @type {import("../core/ports.js").AgentTools} */ (this.tools);
    const connectors = this.connectors;
    if (!connectors) return ownAnswer(heard(await tools.call(name, args, tctx)));
    /** @type {Promise<any> | null} */
    let claimed = null;
    const callOf = tctx.callOf ? (/** @type {string} */ n) => (n === name ? (claimed ||= tctx.callOf(n)) : tctx.callOf(n)) : null;
    const got = await connectors.callOwn(back.chat, name, args, async (sig, card) => ownAnswer(heard(await tools.call(name, args, { ...tctx, signal: sig, callOf, permit: carded(tctx.permit, card) }))), { signal, endsWith: back.over, handBackMs: back.handBackMs, arrived: sink.arrived ?? null });
    if ("answer" in got) return got.answer;
    if (callOf) void Promise.resolve(callOf(name)).catch(() => null);
    return wordsOf(handedBackWords(FILAMENT, name, got.running.id, Date.now() - got.running.started, { asks: got.running.asks() }));
  }

  /**
   * An answer of Filament's server as the session's agent's model reads it whole (s6 g-results): where its program would
   * take only a head of its words (`limits.results`, core/result-fit.js `resultBudget`), the whole is kept under the
   * session's conversation (`ctx.results`) and its words go as their head and the pointer filament_recall reads back, a
   * part at a time; whole where nothing keeps it. A binary part its program would leave out or hand as raw bytes is
   * kept as a file first, named in its place (app/served-answer.js), a PDF's text beside it through the chat's
   * redaction (`#addedClean`). One the store could not keep goes as its head within the budget all the same, and words
   * that say why the rest is not there. A hook's answer is the agent's program's to read, never its model's: as it is.
   * `reserve`: bytes of the budget words after the answer take (`#tailed`).
   * @param {any} result @param {any} ctx @param {string} name @param {number} [reserve]
   */
  async #keptWithin(result, ctx, name, reserve = 0) {
    if (name === HOOK_TOOL || !this.results || !ctx.results) return result;
    const limits = limitsNamed(ctx.shape);
    const filed = await filedParts(result, { limits, results: this.results, key: String(ctx.results), redact: this.#addedClean(ctx), log: this.log });
    const most = resultBudget(limits);
    const budget = most ? Math.max(1, most - reserve) : most;
    const whole = budget ? answerText(filed) : "";
    if (!budget || Buffer.byteLength(whole) <= budget) return filed;
    try {
      return fittedResult(filed, budget, await this.results.put(String(ctx.results), whole));
    } catch (/** @type {any} */ e) {
      this.log("warn", `[mcp] ${name}'s answer could not be kept whole, so its head goes: ${e?.message || e}`);
      return fittedResult(filed, budget, null, String(e?.message || e));
    }
  }

  /**
   * An answer of Filament's server as it goes to the agent: fitted to what its program reads whole (`#keptWithin`), then
   * what the agent's turn owes its end (agent-tools.js `tail`, tool-tail.js) after it — outside the cut, in the room the
   * fit left it, half the budget at most —, by the tool the call ran (`sink.tailAs`: Filament's own, a hand, the door).
   * What it carries is said once the answer was written to the agent (`handle`, `sink.tailSent`), and never where it was
   * not. A hook's answer is the agent's program's to read: no words ride it.
   * @param {any} result @param {any} ctx @param {string} name @param {any} sink
   */
  async #tailed(result, ctx, name, sink) {
    const by = sink.tailAs;
    if (!by || name === HOOK_TOOL || typeof this.tools?.tail !== "function") return this.#keptWithin(result, ctx, name);
    /** @type {(ok: boolean) => void} */
    let reached = () => {};
    const sent = /** @type {Promise<boolean>} */ (new Promise((r) => (reached = r)));
    const most = resultBudget(limitsNamed(ctx.shape));
    const tail = await this.tools.tail(by.name, by.ctx, { sent, room: most ? Math.floor(most / 2) : null });
    if (!tail) return this.#keptWithin(result, ctx, name);
    (sink.tailSent ||= []).push(reached);
    return withTail(await this.#keptWithin(result, ctx, name, Buffer.byteLength(`\n\n${tail}`)), tail);
  }

  /**
   * A call of the door (core/mcp-door.js, s6 g-door). find and load answered from the session's index — a load marks
   * what it read —, a weighing fork's among them, which runs nothing else. A call names a tool of the index: one the
   * session's agent does not hold whole and has not read through the door hands its words instead of running
   * (`doorFirst`). One of Filament's own is called by its own name, as the agent's call of it would be. A chat server's
   * is judged before it runs as the agent's own call of it is, under its own name, mcp__<server>__<tool>: the turn's
   * rules — the person's objection, their pre-tool hooks — by the call the door call came in (acp-turn.js
   * `beforeCall`), then the session's switch, which reads it as only reading where its server says so (Read-only's
   * refusal in its own words, TL-17); it runs on the chat's connection at Filament's MCP door, its answer goes through
   * the chat's redaction, and the person's post-tool hooks read it (`afterCall`), a block withholding it. Each claims
   * the agent's call it came in, so a call beside a find never takes the find's.
   * @param {any} input @param {any} ctx @param {any} sink @param {AbortSignal | null} hungUp @param {string} token
   */
  async #door(input, ctx, sink, hungUp, token) {
    const at = ctx.settled ? await ctx.settled() : ctx;
    const door = await this.#doorOf(at, token);
    if (!door) throw Object.assign(new Error(`unknown tool: ${MCP_DOOR}`), { code: -32601 });
    const { read } = this.#doorBy(token);
    const live = at.turn && !at.turn.done ? at.turn : null;
    const toolsAt = live?.toolsAt ?? null;
    const over = live?.over?.signal || null;
    const signal = over && hungUp ? AbortSignal.any([over, hungUp]) : over || hungUp;
    // Its answer's end carries what the agent's turn owes it (`#tailed`), as the door's own: a call of one of Filament's
    // own tools through it, as that tool's.
    sink.tailAs = { name: MCP_DOOR, ctx: toolCtxOf(at, signal) };
    // The agent's call this one came in, as the turn's run draws it, claimed by it whatever it asks — a find's and a
    // load's too, so a call beside them never takes theirs —: a call's rules and hooks name it by it. Not waited for
    // by what runs nothing. Where the agent names it nowhere Filament reads, the turn finds it by what it asked for first
    // (agent-run.js `served`).
    toolsAt?.served?.(MCP_DOOR, input);
    const claimed = Promise.resolve(toolsAt?.callOf?.(MCP_DOOR) ?? null).catch(() => null);
    const action = String(input?.action ?? "").trim().toLowerCase();
    if (action === "wait") return this.#doorWait(input, at, ctx, sink, hungUp, door, claimed, toolsAt);
    if (action !== "call") {
      let text;
      try {
        text = doorAnswer(input, door.index);
      } catch (/** @type {any} */ e) {
        return wordsOf(String(e?.message || e), true);
      }
      if (action === "load")
        for (const n of Array.isArray(input?.tools) ? input.tools : [input?.tool]) {
          const r = resolveTool(door.index, n, input?.server);
          if ("tool" in r) read.add(r.tool.name);
        }
      return wordsOf(text);
    }
    if (at.weighs === true) return wordsOf(String(weighingRefusal(MCP_DOOR)), true);
    const r = resolveTool(door.index, input?.tool, input?.server);
    if (!("tool" in r)) return wordsOf(r.error, true);
    const t = r.tool;
    const args = input?.args && typeof input.args === "object" && !Array.isArray(input.args) ? input.args : {};
    if (!t.held && !read.has(t.name)) {
      read.add(t.name);
      return wordsOf(doorFirst(t));
    }
    // Recorded as the tool it ran, Filament's own by its own name as its direct calls are, which finds its call by that
    // name as the door's (`calledThrough`).
    sink.tool = t.server === "filament" ? t.tool : t.name;
    if (t.server === "filament") {
      sink.door = { tool: t.tool, call: await claimed };
      return this.#toolCall({ jsonrpc: "2.0", id: null, method: "tools/call", params: { name: t.tool, arguments: args } }, ctx, sink, hungUp, token);
    }
    if (!door.chat || !this.connectors) return wordsOf(`No MCP server named ${t.server} is at Filament's door for this session now.`, true);
    // Its answer leaves through the chat's redaction (k15, TL-16), as the agent's model and the person's hooks read a
    // server's answers: read before it runs, and a chat whose settings cannot be read is answered nothing run.
    const clean = this.#cleanOf(at);
    if (clean === SETTINGS_UNREAD) return wordsOf(SETTINGS_UNREAD, true);
    const id = (await claimed)?.id || `mcp-door-${randomBytes(6).toString("hex")}`;
    // A server the chat's turn goes without (its orchestrator's card): refused before the person's hooks see the call.
    const off = this.connectors.offOf?.(door.chat, t.server) ?? null;
    if (off) return wordsOf(off, true);
    const before = typeof toolsAt?.beforeCall === "function" ? await toolsAt.beforeCall({ tool_use_id: id, tool_name: t.name, tool_input: args }) : null;
    if (before?.text) return wordsOf(String(before.text), true);
    const permit = at.permit;
    if (!permit) return wordsOf("Not run: no turn of the chat runs to judge it, so Filament did not run it.", true);
    // The person's card, where the switch asks, waits within the call (t-card-clock): past the agent's own clock on a
    // call of Filament's — and with beats, where progress holds it off, never —, the call is handed back, its card
    // still up and the server called once it is answered, for the agent to wait on (s6 g-time); a call nobody waits on
    // any more withdraws its card. A refusal, in the words its model reads (turn-bridge.js `permitCalls`: Read-only's
    // own, TL-17, the person's no with theirs), is no answer of the server's for its hooks to read (`refusedOf`).
    /** @param {AbortSignal} sig */
    const first = async (sig) => {
      try {
        await permit([{ name: t.name, input: args, reads: t.readOnly === true }], `call ${t.name}`, { signal: sig });
      } catch (/** @type {any} */ e) {
        throw refusedError(e);
      }
    };
    const clock = this.#clockOf(ctx, sink);
    /** @type {any} */
    let result;
    try {
      const got = await this.connectors.callHanded(door.chat, t.server, t.tool, args, { signal, onProgress: typeof sink.progress === "function" ? sink.progress : null, handBackMs: clock.handBackMs, arrived: sink.arrived ?? null, callId: id, first });
      if ("running" in got) return wordsOf(handedBackWords(t.server, t.tool, got.running.id, Date.now() - got.running.started, { asks: got.running.asks() }));
      result = got.answer;
    } catch (/** @type {any} */ e) {
      const refused = refusedOf(e);
      if (refused !== null) return wordsOf(refused, true);
      result = wordsOf(String(e?.message || e), true);
    }
    return this.#doorAnswered(result, clean, toolsAt, id, t.name, args);
  }

  /**
   * The chat's redaction for a door call's answer, read as its settings stand: null where it has none,
   * SETTINGS_UNREAD where they cannot be read. @param {any} at
   */
  #cleanOf(at) {
    const chain = at.chain ?? at.privacyChain ?? null;
    if (!this.redactOf || !chain) return null;
    try {
      return this.redactOf(chain);
    } catch {
      return SETTINGS_UNREAD;
    }
  }

  /**
   * The chat's redaction for the words Filament adds to an answer as it fits it (`#keptWithin`: a part's address, a
   * PDF's text read out of it), as the answer's own went: its settings as they stand (`#cleanOf`) — every agent's
   * session, Codex's with none of its turn's own —, else its running turn's as it read them; every word withheld where
   * they cannot be read now. @param {any} ctx @returns {((text: string) => string) | null}
   */
  #addedClean(ctx) {
    const clean = this.#cleanOf(ctx);
    if (clean === SETTINGS_UNREAD) return () => "[redacted]";
    return typeof clean === "function" ? clean : typeof ctx.redact === "function" ? ctx.redact : null;
  }

  /**
   * The session's agent's clock on a call of Filament's server (core/call-clock.js, s6 g-time): its probed one, held off
   * where the call beats, lifted to what its bridge set on Filament's entry where it set one (Codex's).
   * @param {any} ctx @param {any} sink
   */
  #clockOf(ctx, sink) {
    return this.clockOf(limitsNamed(ctx.shape), { liftedMs: ctx.patienceMs ?? null, beats: sink?.beats === true });
  }

  /**
   * A chat server's answer through the door, as the agent's model reads it: through the chat's redaction, then the
   * person's post-tool hooks for the tool (`afterCall`, under the agent's call `id`), a block withholding it.
   * @param {any} result @param {any} clean @param {any} toolsAt @param {string} id @param {string} name @param {Record<string, any>} args
   */
  async #doorAnswered(result, clean, toolsAt, id, name, args) {
    const said = redactedResult(result, typeof clean === "function" ? clean : null);
    const text = (Array.isArray(said?.content) ? said.content : []).filter((/** @type {any} */ c) => c?.type === "text").map((/** @type {any} */ c) => c.text).join("\n");
    const after = typeof toolsAt?.afterCall === "function" ? await toolsAt.afterCall(id, name, args, text, !said?.isError) : null;
    if (after?.withheld) return wordsOf(String(after.text), true);
    return after?.text ? { ...said, content: [...(Array.isArray(said?.content) ? said.content : []), { type: "text", text: String(after.text) }] } : said;
  }

  /**
   * The door's wait on a call handed back (s6 g-time): its answer once it ends — as a call through the door is answered,
   * through the chat's redaction and the person's post-tool hooks for the tool, under the agent's call it was made in;
   * one its card refused, in the refusal's words alone —, or that it still runs (its card still up, or its server at
   * work), within the agent's own clock on a call of Filament's counted from the request (where the wait
   * beats, within Filament's own longest). Its answer is handed over once: where the agent hung up before it read it,
   * the next wait hands it over as the hooks left it. A wait runs in a turn of the chat, which its stop ends; a weighing
   * fork takes no answer of the agent's. One of Filament's own tools (t-own-card-clock) is waited on the same way, in a
   * chat with no server at the door too: its answer as its tool gave it, which no hook of the person's reads here.
   * @param {any} input @param {any} at @param {any} ctx @param {any} sink @param {AbortSignal | null} hungUp @param {any} door
   * @param {Promise<any>} claimed @param {any} toolsAt
   */
  async #doorWait(input, at, ctx, sink, hungUp, door, claimed, toolsAt) {
    if (at.weighs === true) return wordsOf(String(weighingRefusal(MCP_DOOR)), true);
    const asked = String(input?.call ?? "").trim();
    if (!/^c:[0-9a-f]{8}$/i.test(asked)) return wordsOf('wait needs call: the id of a call handed back, as the words that handed it back name it ("c:" and eight hex digits).', true);
    const chat = String(door.chat || handedChatOf(at));
    if (!chat || !this.connectors) return wordsOf(`No call ${asked} is running for this session: Filament's own end with their turn, and its chat's servers are not at Filament's door now.`, true);
    const live = at.turn && !at.turn.done ? at.turn : null;
    if (!live) return wordsOf(`No turn of this chat runs to hand ${asked}'s answer over in: Filament keeps it, and a wait in the chat's next turn hands it over.`, true);
    const clean = this.#cleanOf(at);
    if (clean === SETTINGS_UNREAD) return wordsOf(SETTINGS_UNREAD, true);
    const clock = this.#clockOf(ctx, sink);
    const spent = typeof sink.arrived === "number" ? Date.now() - sink.arrived : 0;
    const within = Math.min(OWN_PATIENCE_MS, handBackAfter(clock.handBackMs, { spentMs: spent }) ?? OWN_PATIENCE_MS);
    const over = live.over?.signal || null;
    const ends = over && hungUp ? AbortSignal.any([over, hungUp]) : over || hungUp;
    const got = await this.connectors.waitFor(chat, asked, within, { signal: ends });
    if (!got) return wordsOf(`No call ${asked} is running for this chat: its answer was handed over already, the chat's servers were let go of, or — one of Filament's own — the turn it was made in ended.`, true);
    if ("running" in got) return wordsOf(stillRunningWords(whoseOf(got.running), got.running.tool, got.running.id, got.ms, { asks: got.running.asks() }));
    if ("handing" in got) return wordsOf(handingWords(whoseOf(got.handing), got.handing.tool, got.handing.id));
    const r = got.call;
    sink.delivered = (/** @type {boolean} */ reached) => this.connectors?.handedOver(chat, asked, reached);
    // One of Filament's own: its answer as the tool gave it, which redacts its own, a failure in its direct call's words.
    if (r.own) {
      sink.tool = r.tool;
      if (r.hooked === undefined) r.hooked = "failed" in got ? wordsOf(`Error: ${String(got.failed?.message || got.failed)}`, true) : got.answer;
      return r.hooked;
    }
    const name = door.index.tools.find((/** @type {any} */ x) => x.server === r.server && x.tool === r.tool)?.name ?? `mcp__${r.server}__${r.tool}`;
    sink.tool = name;
    if (r.hooked !== undefined) return r.hooked;
    const refused = "failed" in got ? refusedOf(got.failed) : null;
    if (refused !== null) {
      r.hooked = wordsOf(refused, true);
      return r.hooked;
    }
    const id = r.callId || (await claimed)?.id || `mcp-door-${randomBytes(6).toString("hex")}`;
    const result = "failed" in got ? wordsOf(String(got.failed?.message || got.failed), true) : got.answer;
    r.hooked = await this.#doorAnswered(result, clean, toolsAt, id, name, r.args);
    return r.hooked;
  }

  /**
   * One of the agent's hooks, come as a call of the hook tool (turn-bridge.js HOOK_TOOL): Codex's, which call a tool of
   * a thread's server (codex/hooks.js). Its arguments are its event and that event's fields as the agent named them; it
   * is answered by the hook door, as an HTTP hook is (agent-hooks.js `answer`), in the words the session's agent takes
   * (`hookTool`), the answer's text the hook's output. Where the agent hung the call up, the door hears it; whether the
   * turn's own answer reached it, `handle` says once it wrote it (`written`). A session whose agent takes no hooks this
   * way has no such tool: it was never listed to it, nor to any.
   * @param {any} args @param {any} ctx @param {string} token @param {any} sink @param {AbortSignal | null} hungUp
   */
  async #hook(args, ctx, token, sink, hungUp) {
    if (typeof ctx.hookTool !== "function" || !this.hooks) throw Object.assign(new Error(`unknown tool: ${HOOK_TOOL}`), { code: -32601 });
    sink.hook = true;
    const { event, ...fields } = args && typeof args === "object" ? args : {};
    // A fork of the session that writes Filament's summary (AC5-4) is none of the turn's: it carries on.
    if (!HOOK_EVENTS.includes(event) || ctx.writing === true) return { content: [{ type: "text", text: "{}" }] };
    /** @type {(own: boolean) => void} */
    let wrote = () => {};
    sink.written = (/** @type {boolean} */ ok) => wrote(ok);
    const sent = new Promise((r) => (wrote = r));
    const { body, own } = await this.hooks(token, event, { ...fields, hook_event_name: event }, { signal: hungUp ?? new AbortController().signal, sent });
    sink.own = own;
    return { content: [{ type: "text", text: JSON.stringify(ctx.hookTool(event, body)) }] };
  }

  /**
   * A helper's sparse copy widened for a file read or written outside its cone (worktree.js `widenFor`, the owner's plan
   * of 11-09 for big repos): what the call's result says of it after a blank line, "" where nothing was brought in.
   * @param {string} path
   */
  async #widened(path) {
    const w = await widenFor(path).catch(() => null);
    return w ? `\n\n${widenedWords(w, this.cli || "filament")}` : "";
  }

  // One tool call, through the client when possible, otherwise locally. `clean`: the chat's redaction, which what a
  // read or a command brings back goes through before it is paged (the caller redacts the rest of the answer).
  /** @param {string} name @param {any} args @param {any} ctx @param {any} [sink] @param {((text: string) => string) | null} [clean] */
  async call(name, args, ctx, sink = {}, clean = null) {
    const turn = ctx.turn && !ctx.turn.done ? ctx.turn : null; const tools = turn?.clientTools; const cwd = ctx.cwd || process.cwd();
    const abs = (p) => (p && !/^([A-Za-z]:[\\/]|\/)/.test(p) ? join(cwd, p) : p);
    // A file read or written outside a helper's sparse copy's cone has its folder brought in (`#widened`), and the call
    // says so — its failure too: a folder that could not come in is why the file is not there. The client's own tools
    // ask their own way, so the folder comes in before the client is asked, or the file is not there for it; Filament's
    // own hands are permitted first, so a call refused brings nothing in.
    let said = "";
    switch (name) {
      case "Read": {
        const path = abs(args.file_path); if (!path) throw new Error("file_path is required");
        const start = Math.max(1, Number(args.offset) || 1);
        let content;
        try {
          if (turn && tools.has("read")) {
            sink.via = "client";
            said = await this.#widened(path);
            content = await this.bridge.askClient(turn, { kind: "read", call: tools.buildRead({ path, line: args.offset, limit: args.limit }), parse: (t, isErr) => { if (isErr) throw new Error(t.slice(0, 300) || "the client could not read the file"); return t; } });
          } else {
            sink.via = "filament";
            await this.bridge.permitLocal(turn, ctx.upstream, "read", path, { chat: ctx.chat === true });
            said = await this.#widened(path);
            content = (await this.hands.readTextFile({ path, line: args.offset, limit: args.limit })).content;
          }
        } catch (e) { throw toldIn(e, said); }
        // Page the UNNUMBERED text and number only the window the agent will actually see. Numbering every line of a
        // large file and then throwing ~98% of it away is a full split+map+join on the request handler for nothing;
        // the file is already in memory once, which is unavoidable, but it does not need to be rebuilt twice.
        // Redacted whole before any page is cut (k15), so no cut leaves a piece of a secret no pattern finds alone.
        const original = clean ? clean(String(content ?? "")) : String(content ?? "");
        const body = original.endsWith("\n") ? original.slice(0, -1) : original; // a trailing newline is not a line
        const opts = this.#pageOpts(ctx);
        const pg = pageResult(body, opts);
        const numbered = (t) => t.split("\n").map((l, i) => `${String(start + i).padStart(6)}\t${l}`).join("\n");
        // Nothing cut: the client's bytes go back exactly as it sent them, and the local path gets its line numbers.
        if (!pg.truncated) return (sink.via === "filament" ? numbered(body) + (original.endsWith("\n") ? "\n" : "") : original) + said;
        const text = sink.via === "filament" ? numbered(pg.text) : pg.text;
        // How many lines the agent can ACTUALLY see. A character ceiling can discard most of the lines the line cap
        // kept, so reporting `keptLines` would claim the agent has 400 lines when it has a hundred — and the offset it
        // is told to continue from would then skip everything in between.
        const shown = pg.text.split("\n").length;
        sink.paged = `${shown}/${pg.totalLines} lines`;
        // Who has the rest, stated honestly per path. On the client path the client ran the read and keeps its own
        // copy — but it may have capped what it returned, so claim no more than "this read". On Filament's own hands
        // there is NO client copy at all (that fallback is the reason `via` is recorded), and the rest is on disk.
        const where = sink.via === "client" ? "Your chat client ran this read and keeps its own copy." : "The rest is still on disk.";
        if (pg.splitLine) {
          // One line longer than the whole character ceiling: no offset can advance past it, because the next page
          // would start on the same line and come back identical. Advertising an offset here is a loop the agent
          // cannot escape, and the remainder would be unreachable through Read — so say what to use instead.
          // Minified bundles and single-line JSON are exactly this shape.
          return `${text}\n(Filament: line ${start} of this file is longer than the ${opts.chars}-character page ceiling, so Read cannot page past it — asking for the next page would return this same one. Search inside it with Grep, or use Bash to cut out the part you need. ${where})${said}`;
        }
        // Exact because the character cut now lands on a line boundary: the page ends after a whole line, so the next
        // one starts immediately after it, with no gap and no overlap.
        const next = start + shown;
        // The warning matters more than the arithmetic. An agent that has seen one page of a file and then uses Write
        // replaces the WHOLE file with what it saw — real data loss, and the only new hazard paging introduces (before
        // it, the agent had read everything). Edit is safe on a partial read because it matches a string; Write is not.
        return `${text}\n(Filament: ${shown} of ${pg.totalLines} lines from this read${pg.byChars ? ", cut at the character ceiling" : ""}. Call Read again with offset=${next} for the next page. ${where} To change this file, use Edit — Write would replace all ${pg.totalLines} lines with only the part you have read.)${said}`;
      }
      case "Write": {
        const path = abs(args.file_path); if (!path) throw new Error("file_path is required");
        try {
          if (turn && tools.has("write")) { sink.via = "client"; said = await this.#widened(path); await this.bridge.askClient(turn, { kind: "write", call: tools.buildWrite({ path, content: String(args.content ?? "") }), parse: (t, isErr) => { if (isErr) throw new Error(t.slice(0, 300) || "the client could not write the file"); return t; } }); return `Wrote ${path}${said}`; }
          sink.via = "filament"; const fence = await this.bridge.permitLocal(turn, ctx.upstream, "edit", path, { chat: ctx.chat === true }); said = await this.#widened(path); await this.hands.writeTextFile({ path, content: String(args.content ?? "") }, fence); return `Wrote ${path}${said}`;
        } catch (e) { throw toldIn(e, said); }
      }
      case "Edit": {
        const path = abs(args.file_path); if (!path) throw new Error("file_path is required"); const oldS = String(args.old_string ?? ""), newS = String(args.new_string ?? "");
        const told = (/** @type {any} */ r) => (said ? `${r}${said}` : r);
        try {
          if (turn && tools.has("edit")) { sink.via = "client"; said = await this.#widened(path); const n = tools.nameFor("edit"); return told(await this.bridge.askClient(turn, { kind: "edit", call: { name: n, input: { file_path: path, old_string: oldS, new_string: newS, ...(args.replace_all ? { replace_all: true } : {}) } }, parse: (t, isErr) => { if (isErr) throw new Error(t.slice(0, 300) || "the client could not edit the file"); return t || `Edited ${path}`; } })); }
          sink.via = "filament"; const fence = await this.bridge.permitLocal(turn, ctx.upstream, "edit", path, { chat: ctx.chat === true });
          said = await this.#widened(path);
          return told(await this.hands.editTextFile({ path, edits: [{ old_string: oldS, new_string: newS, replace_all: args.replace_all === true }] }, fence));
        } catch (e) { throw toldIn(e, said); }
      }
      case "Bash": {
        const command = String(args.command || ""); if (!command.trim()) throw new Error("command is required");
        let raw, note = "";
        if (turn && tools.has("bash")) {
          sink.via = "client";
          const r = await this.bridge.askClient(turn, { kind: "terminal", call: tools.buildBash({ command, cwd: null, timeoutMs: Number(args.timeout) || null, description: args.description || "" }), parse: (t, isErr) => ({ output: t, isErr }) });
          raw = r.output || (r.isErr ? "(command failed)" : "(no output)");
        } else {
          sink.via = "filament";
          await this.bridge.permitLocal(turn, ctx.upstream, "execute", command, { chat: ctx.chat === true });
          const term = { output: "", exit: /** @type {{ exitCode: number | null, signal: string | null } | null} */ (null) }; const p = this.hands.runTerminal({ command, cwd }, term, { env: ctx.turn?.toolsAt?.commandEnv ?? null });
          const ms = Math.min(600000, Math.max(1000, Number(args.timeout) || 120000)); let timedOut = false; let timer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
          // The timer must not outlive the command it guards: left running, every Bash call held a 120 s timer after
          // the command had already finished — one per call in production, and a two-minute wait for the process to
          // exit in any test that ran one.
          try { await Promise.race([p, new Promise((/** @type {(v: void) => void} */ r) => { timer = setTimeout(() => { timedOut = true; r(); }, ms); })]); } finally { clearTimeout(timer); }
          if (timedOut) this.hands.kill(term);
          raw = term.output.trimEnd() || "(no output)";
          // Built separately and appended AFTER paging: a long output must never be able to push the timeout or the
          // exit code out of the page, because those are the two things the agent needs most from a failed command.
          note = `${timedOut ? `\n(Filament: command killed after ${Math.round(ms / 1000)} s)` : ""}${term.exit && term.exit.exitCode ? `\nExit code: ${term.exit.exitCode}` : ""}`;
        }
        // Tail-kept, unlike a read: the start of a command's output is almost always noise and the end is the result.
        // Redacted whole first, as a read is.
        const pg = pageResult(clean ? clean(raw) : raw, { ...this.#pageOpts(ctx), keepTail: true });
        if (!pg.truncated) return pg.text + note;
        // Counted from the text actually returned, for the same reason as Read: a character ceiling can discard most
        // of the lines the line cap kept, and the number in the note has to describe what the agent can see.
        const shown = pg.text.split("\n").length;
        sink.paged = `kept ${shown}/${pg.totalLines} lines`;
        return `${pg.text}\n(Filament: kept the last ${shown} of ${pg.totalLines} lines${pg.byChars ? ", cut at the character ceiling" : ""} — the tail, because that is where errors and the exit status are. Narrow the command, or redirect it to a file and Read that.)${note}`;
      }
      case "Glob": {
        sink.via = "filament"; // search always runs here: the client's own tools are for reading, writing and commands
        const root = abs(args.path) || cwd; const fence = theirFence(ctx); const theirs = theirChat(ctx);
        if (theirs) resolveInside(cwd, root, { fenced: !!fence, reads: fence?.reads ?? [], theirs: true });
        // The person's own agent short of Full access lists none of what a read past its folder keeps, as the loop's glob.
        const kept = fence ? keptBelow(root, [cwd, ...fence.reads]) : theirs ? filamentBelow(root) : ctx.modeNow?.() !== "auto" ? keptPastBelow(root, [cwd, ...dirsOf(ctx)]) : null;
        const re = globToRegExp(String(args.pattern || "*")); const files = await walk(root);
        const hits = []; for (const f of files) { const rel = relative(root, f).split(sep).join("/"); if ((re.test(rel) || re.test(f.replace(/\\/g, "/"))) && !kept?.(f)) hits.push(f); }
        const withTime = await Promise.all(hits.slice(0, 2000).map(async (f) => ({ f, t: (await stat(f).catch(() => ({ mtimeMs: 0 }))).mtimeMs }))); withTime.sort((a, b) => b.t - a.t);
        return withTime.length ? withTime.slice(0, 500).map((x) => x.f).join("\n") + (withTime.length > 500 ? `\n… ${withTime.length - 500} more` : "") : "No files found";
      }
      case "Grep": {
        sink.via = "filament";
        // The loop's grep: ripgrep, or a walk in a worker its time ends, so the agent's pattern never runs on the
        // proxy's thread (fable51's list: one that backtracks froze every chat). Claude Code's words read as ours; its
        // default output is the files that match.
        const { fields } = /** @type {any} */ (canonicalOf("Grep", args));
        const fence = theirFence(ctx);
        // The person's own agent short of Full access finds none of what a read past its folder keeps, as the loop's grep.
        const past = !theirChat(ctx) && ctx.modeNow?.() !== "auto";
        return runHand("grep", { ...fields, output: fields.output ?? "files" }, { root: cwd, ...(fence ? { fenced: true, reads: fence.reads, theirs: true } : { fenced: false, theirs: theirChat(ctx), past, reads: dirsOf(ctx) }), fullPaths: true, maxBytes: RESULT_BUDGET_BYTES });
      }
      default: throw Object.assign(new Error(`unknown tool: ${name}`), { code: -32601 });
    }
  }
}

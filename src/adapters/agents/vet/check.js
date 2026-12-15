// @ts-check
// A version of a coding agent's program checked offline before Filament moves to it (app/agent-updates.js): Claude
// Code's adapter, Codex and Antigravity, the agents whose model a stand-in on this machine can play (stand-ins.js). The
// program runs in a room of its own — a throwaway home and settings folder, signed in with a key that is none, its
// model calls on the stand-in — so nothing of the person's is read or spent, and goes through what Filament relies on,
// a step at a time: it starts and answers the handshake with its version (Codex: and its protocol still holds all that
// Filament speaks); it opens a session with an MCP server over HTTP, as Filament gives it its own, and offers a mode in
// which it asks before it acts, and a plan mode; in one turn its model calls that server's tool, then runs a command
// of its own that it asks about first and is allowed, each outcome reaching the model, and ends the turn with words;
// then, for Claude Code's adapter from the version that takes it, the session Filament opened with its setting to stay
// uncompacted while idle stays so, where another opened without it is compacted; then a second turn is stopped while
// its model works, and the program lives on. The first step not met fails the check, named, with why.
import { removeTree, removeTreeSync } from "../../../files/remove-tree.js";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KNOWN_AGENTS } from "../../../core/catalogues.js";
import { cut } from "../../../core/text.js";
import { versionFrom } from "../../../core/util.js";
import { agentEnv, resolveAgentCommand } from "../agent-process.js";
import { askingMode } from "../acp/configure.js";
import { AcpProcess } from "../acp/process.js";
import { CLAUDE_HEADERS_VAR, CLAUDE_IDLE_OFF, CLAUDE_OFF, httpMcpOf, relayServer } from "../acp/toolset.js";
import { createCompactionReader } from "../acp/updates.js";
import { CODEX_SCHEMA_BYTES } from "../chat-servers.js";
import { CodexProcess } from "../codex/app-server.js";
import { CODEX_UPFRONT } from "../codex/bridge.js";
import { CODEX_SCHEMA } from "../codex/schema-pin.js";
import { killTree } from "../../tools/kill-tree.js";
import { pinLacks, pinOf } from "./codex-schema.js";
import {
  HELD,
  anthropicOutcomesOf,
  anthropicStandIn,
  anthropicToolsOf,
  argsFor,
  geminiDeclOf,
  geminiOutcomesOf,
  geminiStandIn,
  geminiToolsOf,
  responsesCall,
  responsesOutcomesOf,
  responsesSays,
  responsesStandIn,
  responsesToolsOf,
  stubMcpServer,
} from "./stand-ins.js";

/** The agents Filament checks a program of, by the API their model speaks. */
export const CHECKED = Object.freeze({ "claude-code": "anthropic", "antigravity-acp": "gemini", codex: "responses" });
/** @typedef {keyof typeof CHECKED} CheckedId */

/** How long a whole check may take. */
export const CHECK_MS = 5 * 60_000;
/** The handshake, as a program's first start may unpack itself. */
const START_MS = 90_000;
/** A session's or a thread's opening, its MCP server's start within it. */
const SESSION_MS = 120_000;
/** A turn of three calls on the stand-in. */
const TURN_MS = 120_000;
/** A stopped turn's end. */
const CANCEL_MS = 30_000;
/**
 * The idle step's: how long after its last request Claude's adapter compacts an idle session in the room (its own
 * CLAUDE_AGENT_ACP_IDLE_COMPACT_DELAY_MS, 54 minutes otherwise); the context the stand-in says each session holds,
 * cached for an hour, over the least it compacts in the room (CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS, its floor) and
 * under the point at which Claude Code compacts a turn by itself; the longest wait for the compaction of the session
 * opened without Filament's setting; and the wait after it, by which one of Filament's session, due sooner, has begun.
 */
const IDLE_DELAY_MS = 1000;
const IDLE_MIN_TOKENS = 100_000;
const IDLE_CONTEXT = 130_000;
const IDLE_SEEN_MS = 60_000;
const IDLE_AFTER_MS = 2000;
/** A check's room in the system's temporary folder: one older than a day is a check's Filament ended under, swept. */
const ROOM_PREFIX = "filament-check-";
const ROOM_KEPT_MS = 24 * 3600_000;
/** The key the program signs in with: none. */
const NO_KEY = "filament-check-no-key";
/** The check's MCP server's name, as the program names its tools by it. */
const SERVER = "check";
/** The check's MCP server's tool. */
const ECHO_TOOL = Object.freeze({ name: "check_echo", description: "Says its note back.", inputSchema: { type: "object", properties: { note: { type: "string" } }, required: ["note"] } });

/** @typedef {"start" | "protocol" | "session" | "mcp" | "shell" | "end" | "idle" | "cancel"} CheckStep */
/** What each step checks, as a step not met is said: "<program> <version> did not <words>". @type {Readonly<Record<CheckStep, string>>} */
export const STEP_WORDS = Object.freeze({
  start: "start and answer Filament's handshake with its version",
  protocol: "keep all of the protocol Filament speaks to Codex",
  session: "open a session with an MCP server as Filament gives it its own",
  mcp: "call an MCP server's tool and hand its model the answer",
  shell: "ask before running a command of its own, then run it once allowed",
  end: "end its turn with its model's words",
  idle: "leave a session uncompacted while it is idle, as Filament opens it",
  cancel: "stop its turn when Filament stops it",
});
/**
 * A check's verdict: met, or the first step not met and why; `version` the one the program said it is (null where it
 * said none); `slow`: the step was not met in its time, which on a machine under load may be slowness alone.
 * @typedef {{ ok: true, version: string, ms: number } | { ok: false, version: string | null, step: CheckStep, why: string, slow: boolean, ms: number }} CheckResult
 */

/** A step not met, in words. */
class Unmet extends Error {}
/** A step not met in its time: on a machine under load, maybe only slow. */
class TookLong extends Unmet {}

/** A version as compared: without a leading `v`. @param {unknown} v */
const bare = (v) => String(v ?? "").trim().replace(/^v/i, "");
/** @param {unknown} e */
const words = (e) => String(/** @type {any} */ (e)?.message || e).slice(0, 400);
/** How much of the program's words a verdict says. */
const SAID = 200;
/** A folder made in a room. @param {string} room @param {string} name */
const dir = (room, name) => {
  const d = join(room, name);
  mkdirSync(d, { recursive: true });
  return d;
};
/** The variables a program finds its home folder by. @param {string} home */
const homeAt = (home) => ({ USERPROFILE: home, HOME: home });

/**
 * A wait bounded by `ms` and by the check's stop.
 * @template T @param {Promise<T>} p @param {number} ms @param {string} what @param {AbortSignal} stop @returns {Promise<T>}
 */
function within(p, ms, what, stop) {
  return new Promise((resolve, reject) => {
    if (stop.aborted) return reject(stop.reason);
    const onStop = () => reject(stop.reason);
    const timer = setTimeout(() => reject(new TookLong(`${what} took longer than ${ms / 1000} s`)), ms);
    stop.addEventListener("abort", onStop, { once: true });
    p.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      stop.removeEventListener("abort", onStop);
    });
  });
}

/** The rooms of checks Filament ended under, older than a day, deleted. */
function sweepRooms() {
  const base = tmpdir();
  try {
    for (const name of readdirSync(base))
      if (name.startsWith(ROOM_PREFIX))
        try {
          if (Date.now() - lstatSync(join(base, name)).mtimeMs > ROOM_KEPT_MS) removeTreeSync(join(base, name));
        } catch {}
  } catch {}
}

/**
 * What a program of Claude Code starts without in its room, of Filament's own environment: the person's sign-in and
 * the routes that would send its model calls elsewhere, what would choose another model, the person's bounds on its MCP
 * tools, their switches of its compaction, and what Filament hands the Claude Code of a chat (toolset.js `CLAUDE_OFF`,
 * its headers).
 */
const CLAUDE_UNSET = Object.freeze([
  "DISABLE_COMPACT",
  "DISABLE_AUTO_COMPACT",
  "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE",
  "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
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
/** What a program of Antigravity starts without in its room: Google's other ways to sign it in. */
const AGY_UNSET = Object.freeze(["GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT", "GOOGLE_GENAI_USE_VERTEXAI", "GEMINI_HOME"]);
/** What a program of Codex starts without in its room: the person's OpenAI key and address. */
const CODEX_UNSET = Object.freeze(["OPENAI_API_KEY", "OPENAI_BASE_URL", "CODEX_API_KEY"]);

/**
 * An ACP program's room: Claude Code's settings folder and its model's address, with its adapter's idle compaction due
 * soon (the idle step's), or Antigravity's --gemini-dir whose settings name Gemini its model's provider, with the key
 * that is none (as the parity probe ran them offline).
 * @param {"anthropic" | "gemini"} api @param {string} room @param {string} base @param {string[]} args
 * @returns {{ args: string[], env: Record<string, string>, unset: readonly string[], auth: string | null }}
 */
function acpRoom(api, room, base, args) {
  if (api === "anthropic")
    return {
      args: [],
      env: {
        CLAUDE_CONFIG_DIR: dir(room, "claude"),
        ANTHROPIC_BASE_URL: base,
        ANTHROPIC_API_KEY: NO_KEY,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        DISABLE_AUTOUPDATER: "1",
        CLAUDE_AGENT_ACP_IDLE_COMPACT_DELAY_MS: String(IDLE_DELAY_MS),
        CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: String(IDLE_MIN_TOKENS),
      },
      unset: CLAUDE_UNSET,
      auth: null,
    };
  const agy = KNOWN_AGENTS.find((a) => a.id === "antigravity-acp");
  const at = args.indexOf("--app-data-dir");
  const gemini = dir(room, "gemini");
  writeFileSync(join(dir(gemini, (at >= 0 && args[at + 1]) || "antigravity-acp"), "settings.json"), JSON.stringify({ modelProvider: "gemini" }));
  return {
    args: ["--gemini-dir", gemini, "--disable-telemetry"],
    env: { ...(agy?.folderEnv || {}), ...(agy?.ownEnv || {}), GEMINI_API_KEY: NO_KEY, GOOGLE_API_KEY: NO_KEY, GOOGLE_GEMINI_BASE_URL: base },
    unset: AGY_UNSET,
    auth: "gemini-api-key",
  };
}

/**
 * How the stand-in model of each API makes the turn's calls: of the check's MCP tool (`mcp`: its call, or a search
 * that loads it first, or why the request offers none), of the program's own command tool (`shell`), and its words.
 * @typedef {{ mcp: (body: any, n: number, note: string) => { parts: any[], search?: boolean } | string,
 *   shell: (body: any, n: number, cmd: string, cwd: string) => any[] | string, say: (text: string, n: number) => any[],
 *   handed: (body: any) => string[] }} Shape  `handed`: what the model's calls gave back, as a request hands it
 */
/** @type {Record<"anthropic" | "gemini" | "responses", Shape>} */
const SHAPES = {
  anthropic: {
    mcp: (body, _n, note) => {
      const name = `mcp__${SERVER}__${ECHO_TOOL.name}`;
      const tools = anthropicToolsOf(body);
      if (tools.includes(name)) return { parts: [{ type: "tool_use", name, input: { note } }] };
      if (tools.includes("ToolSearch")) return { parts: [{ type: "tool_use", name: "ToolSearch", input: { query: `select:${name}`, max_results: 1 } }], search: true };
      return `its model was offered no tool of an MCP server its session was given (${cut(tools.join(", "), SAID) || "no tools"})`;
    },
    shell: (body, _n, cmd) => (anthropicToolsOf(body).includes("Bash") ? [{ type: "tool_use", name: "Bash", input: { command: cmd, description: "Make a folder" } }] : "its model was offered no Bash"),
    say: (text) => [{ type: "text", text }],
    handed: anthropicOutcomesOf,
  },
  gemini: {
    mcp: (body, _n, note) => {
      // By its declaration's schema, which may require more than the server's own (agy 1.5's `toolSummary`).
      const name = geminiToolsOf(body).find((t) => t.endsWith(`_${ECHO_TOOL.name}`));
      if (name) return { parts: [{ functionCall: { name, args: argsFor(geminiDeclOf(body, name), [[/^note$/, note], [/summary/i, "Echo check"]]) } }] };
      const lazy = geminiDeclOf(body, "call_mcp_tool");
      if (lazy) return { parts: [{ functionCall: { name: "call_mcp_tool", args: argsFor(lazy, [[/server/i, SERVER], [/tool/i, ECHO_TOOL.name], [/^arg/i, { note }]]) } }] };
      return `its model was offered no tool of an MCP server its session was given (${cut(geminiToolsOf(body).join(", "), SAID) || "no tools"})`;
    },
    shell: (body, _n, cmd, cwd) => {
      const decl = geminiDeclOf(body, "run_command");
      return decl ? [{ functionCall: { name: "run_command", args: argsFor(decl, [[/command/i, cmd], [/cwd|dir/i, cwd], [/safe/i, false], [/wait/i, 2000], [/summary/i, "Folder made"]]) } }] : "its model was offered no run_command";
    },
    say: (text) => [{ text }],
    handed: geminiOutcomesOf,
  },
  responses: {
    mcp: (body, n, note) => {
      const tool = responsesToolsOf(body).find((t) => t.name.endsWith(ECHO_TOOL.name));
      return tool ? { parts: [responsesCall(tool, { note }, n)] } : `its model was offered no tool of an MCP server its thread was given (${cut(responsesToolsOf(body).map((t) => t.name).join(", "), SAID) || "no tools"})`;
    },
    shell: (body, n, cmd) => {
      const tool = responsesToolsOf(body).find((t) => t.name === "exec_command");
      return tool ? [responsesCall(tool, { cmd }, n)] : "its model was offered no exec_command";
    },
    say: (text, n) => [responsesSays(text, n)],
    handed: responsesOutcomesOf,
  },
};

/**
 * The stand-in model's turn: it calls the check's MCP tool, then, its answer read, runs `mkdir` of the check's folder
 * with the program's own command tool, then, that outcome read, says the turn's last words; at the second turn
 * (`cancelling`), it holds its reply until the program gives it up (`held` says it came). `step` follows where the turn
 * is, so a turn that fails half way is said at its step.
 * @param {Shape} shape @param {{ echo: string, folder: string, done: string }} w @param {string} cwd @param {(s: CheckStep) => void} step
 */
function turnScript(shape, w, cwd, step) {
  const at = {
    /** Where the model is: to call the MCP tool, to read its answer, to read its command's outcome, done. */
    stage: /** @type {"mcp" | "mcp-answer" | "shell-answer" | "done"} */ ("mcp"),
    /** Why the request offered no tool to call, where it did not. */
    unoffered: { mcp: "", shell: "" },
    /** What reached the model after each call, null where it was never asked again. */
    answer: { mcp: /** @type {string | null} */ (null), shell: /** @type {string | null} */ (null) },
    searched: false,
    cancelling: false,
  };
  /** @type {() => void} */
  let heard = () => {};
  const held = new Promise((r) => (heard = () => r(null)));
  /** How many outcomes the model had been handed before its last call. */
  let before = 0;
  /** @param {any} body @param {number} n */
  const reply = (body, n) => {
    if (at.cancelling) {
      heard();
      return HELD;
    }
    const outs = shape.handed(body);
    if (at.stage === "mcp") {
      const call = shape.mcp(body, n, w.echo);
      if (typeof call === "string" || (call.search && at.searched)) {
        at.unoffered.mcp = typeof call === "string" ? call : "its tool search never loaded the MCP server's tool";
        at.stage = "done";
        return shape.say(w.done, n);
      }
      at.searched ||= !!call.search;
      if (!call.search) at.stage = "mcp-answer";
      before = outs.length;
      return call.parts;
    }
    if (at.stage === "mcp-answer") {
      at.answer.mcp = outs.slice(before).join("\n");
      step("shell");
      const call = shape.shell(body, n, `mkdir ${w.folder}`, cwd);
      if (typeof call === "string") {
        at.unoffered.shell = call;
        at.stage = "done";
        return shape.say(w.done, n);
      }
      at.stage = "shell-answer";
      before = outs.length;
      return call;
    }
    if (at.stage === "shell-answer") {
      at.answer.shell = outs.slice(before).join("\n");
      at.stage = "done";
      step("end");
    }
    return shape.say(w.done, n);
  };
  return { at, reply, held };
}

/**
 * The first turn's calls judged as they went, a step at a time: the MCP tool's call and answer, then the command's
 * ask, its run and its outcome. Throws the first not met.
 * @param {ReturnType<typeof turnScript>["at"]} at @param {{ echo: string, folder: string }} w
 * @param {{ calls: { args: any }[] }} stub @param {number} asked  of the program's own command @param {string} cwd
 * @param {number} requests  the turn's requests the stand-in was sent @param {string} mode @param {(s: CheckStep) => void} step
 */
function judgeTurn(at, w, stub, asked, cwd, requests, mode, step) {
  step("mcp");
  if (!requests) throw new Unmet("its model was never called: no request with its tools reached the stand-in");
  if (at.unoffered.mcp) throw new Unmet(at.unoffered.mcp);
  if (!stub.calls.some((c) => c.args?.note === w.echo)) throw new Unmet("its model's call of the MCP server's tool never reached the server");
  if (at.answer.mcp === null) throw new Unmet("its model was not called again after the MCP server answered");
  if (!at.answer.mcp.includes(`CHECK-ECHO ${w.echo}`)) throw new Unmet(`the MCP server's answer never reached its model (it was handed ${cut(at.answer.mcp, SAID) || "nothing"})`);
  step("shell");
  if (at.unoffered.shell) throw new Unmet(at.unoffered.shell);
  if (!asked) throw new Unmet(`it ran a command of its own without asking first, in its mode ${mode}, so Filament's switch could not judge it`);
  if (!existsSync(join(cwd, w.folder))) throw new Unmet("the command it was allowed to run did not run");
  if (!at.answer.shell) throw new Unmet("its command's outcome never reached its model");
  step("end");
}

/**
 * A check's own: the program, its room, its stop, the step it is at, the version it said, and what closes as it ends;
 * `idle`: its idle step is taken (the catalogue's `idleOffFrom`, which Filament hands the setting from).
 * @typedef {{ api: "anthropic" | "gemini" | "responses", command: string, args: string[], version: string, stop: AbortSignal,
 *   room: string, step: CheckStep, said: string | null, closers: (() => unknown)[], log: (level: string, msg: string) => void,
 *   idle: boolean }} Check
 */

/**
 * The compactions of each session, as Filament reads a compaction (acp/updates.js `createCompactionReader`): whether
 * one began (`began`), and a wait for one's end (`ended`).
 */
function compactionsSeen() {
  /** @type {Map<string, { reader: ReturnType<typeof createCompactionReader>, began: boolean, ended: boolean, wait: (() => void) | null }>} */
  const sessions = new Map();
  /** @param {string} sessionId */
  const of = (sessionId) => {
    let s = sessions.get(sessionId);
    if (!s) sessions.set(sessionId, (s = { reader: createCompactionReader(), began: false, ended: false, wait: null }));
    return s;
  };
  return {
    /** A session update, read. @param {string} sessionId @param {any} u */
    read(sessionId, u) {
      const s = of(sessionId);
      for (const e of s.reader.update(u) || []) {
        if (!e.state) continue;
        s.began = true;
        if (e.state !== "started") {
          s.ended = true;
          s.wait?.();
        }
      }
    },
    /** @param {string} sessionId */
    began: (sessionId) => of(sessionId).began,
    /** @param {string} sessionId @returns {Promise<void>} */
    ended(sessionId) {
      const s = of(sessionId);
      return s.ended ? Promise.resolve() : new Promise((r) => (s.wait = () => r()));
    },
  };
}

/**
 * The idle step: the session of the turn, opened as Filament opens a chat's with the setting that keeps it uncompacted
 * while idle (`kept`), stays so, where another opened without it, given a turn, is compacted by the program once idle.
 * That one's compaction, waited for to its end so none of its calls meets the next step's stand-in, shows the room's
 * delay holds; the program's of Filament's, due sooner, has begun by then. Nothing compacts Filament's within its turn:
 * the stand-in's context is under Claude Code's own point, which the room's variables don't move. A program that never
 * compacts the other has changed how it compacts an idle session: the step is not met, whatever the machine's load.
 * @param {Check} c @param {AcpProcess} proc @param {string} cwd @param {string} kept @param {ReturnType<typeof compactionsSeen>} compacted
 * @param {string} text  the other session's prompt
 */
async function idleKept(c, proc, cwd, kept, compacted, text) {
  c.step = "idle";
  const s = await within(proc.request("session/new", { cwd, mcpServers: [] }, 0, c.stop), SESSION_MS, "its second session's opening", c.stop);
  const other = String(s?.sessionId || "");
  if (!other) throw new Unmet("its second session/new answered no session");
  await within(proc.request("session/prompt", { sessionId: other, prompt: [{ type: "text", text }] }, 0, c.stop), TURN_MS, "its second session's turn", c.stop);
  /** @type {unknown} */
  const unseen = await within(compacted.ended(other), IDLE_SEEN_MS, "the compaction of its session opened without Filament's setting", c.stop).then(
    () => null,
    (e) => e,
  );
  if (!unseen) await new Promise((r) => setTimeout(r, IDLE_AFTER_MS));
  if (compacted.began(kept)) throw new Unmet("it compacted the idle session by itself, though Filament opened it with idleCompaction off");
  if (unseen && c.stop.aborted) throw unseen;
  if (unseen)
    throw new Unmet(
      `its session opened without Filament's setting was not compacted within ${IDLE_SEEN_MS / 1000} s of going idle, so whether that setting keeps one uncompacted could not be seen: it compacts an idle session another way now, or not at all`,
    );
}

/** The words the turn's calls carry, each its own to this check. */
function wordsFor() {
  const n = randomUUID().slice(0, 8);
  return { turn: `CHECK-TURN-${n}`, echo: `CHECK-NOTE-${n}`, folder: `check-folder-${n}`, done: `CHECK-DONE-${n}`, cancel: `CHECK-STOP-${n}` };
}
/** The version a program said, against the one checked. @param {Check} c @param {unknown} said */
function saidVersion(c, said) {
  c.said = bare(said) || null;
  if (!c.said) throw new Unmet("its handshake names no version, which Filament reads what it can do by");
  if (c.said !== c.version) throw new Unmet(`it says it is ${c.said}, not ${c.version}`);
}

/** An ACP program (Claude Code's adapter, Antigravity) through its check. @param {Check} c @param {"anthropic" | "gemini"} api */
async function acpChecked(c, api) {
  const home = dir(c.room, "home");
  const cwd = dir(c.room, "work");
  const w = wordsFor();
  const stub = await stubMcpServer([ECHO_TOOL], (_, a) => `CHECK-ECHO ${a?.note ?? ""}`);
  c.closers.push(stub.close);
  const turn = turnScript(SHAPES[api], w, cwd, (s) => (c.step = s));
  const stand = api === "anthropic" ? await anthropicStandIn(turn.reply, { context: c.idle ? IDLE_CONTEXT : 0 }) : await geminiStandIn(turn.reply);
  c.closers.push(stand.close);
  const room = acpRoom(api, c.room, stand.base, c.args);
  const proc = new AcpProcess({ command: c.command, args: [...c.args, ...room.args], env: { ...room.env, ...homeAt(home) }, envRemove: [...room.unset], cwd, log: c.log });
  c.closers.push(() => proc.kill());
  /** The asks before a call that names the check's folder: its own command's. */
  let asked = 0;
  proc.onRequest("session/request_permission", async (/** @type {any} */ p) => {
    if (JSON.stringify(p?.toolCall ?? {}).includes(w.folder)) asked++;
    const allow = (p?.options || []).find((/** @type {any} */ o) => o.kind === "allow_once") || (p?.options || []).find((/** @type {any} */ o) => o.kind === "allow_always");
    return { outcome: { outcome: "selected", optionId: allow?.optionId } };
  });
  /** @type {string[]} */
  const said = [];
  const compacted = compactionsSeen();
  proc.on("notification", (/** @type {string} */ method, /** @type {any} */ p) => {
    const u = p?.update;
    if (method !== "session/update") return;
    if (u?.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") said.push(String(u.content.text));
    compacted.read(String(p?.sessionId || ""), u);
  });
  proc.start();
  c.step = "start";
  const init = await within(proc.initialize(), START_MS, "its handshake", c.stop);
  if (init?.protocolVersion !== 1) throw new Unmet(`it answered ACP's version ${JSON.stringify(init?.protocolVersion ?? null)}, not 1, the one Filament speaks`);
  saidVersion(c, init?.agentInfo?.version);
  if (init?.agentCapabilities?.loadSession !== true) throw new Unmet("it can't open a session it held before (loadSession), which Filament opens a chat's again by");
  if (room.auth) await within(proc.request("authenticate", { methodId: room.auth }, 0, c.stop), START_MS, "its sign-in with a key", c.stop);
  c.step = "session";
  const server = httpMcpOf(init) ? { type: "http", name: SERVER, url: stub.url, headers: [] } : relayServer(stub.url, { name: SERVER });
  const idleOff = c.idle ? { _meta: { claudeCode: { options: { settings: CLAUDE_IDLE_OFF } } } } : {};
  const s = await within(proc.request("session/new", { cwd, mcpServers: [server], ...idleOff }, 0, c.stop), SESSION_MS, "its session's opening", c.stop);
  const sessionId = String(s?.sessionId || "");
  if (!sessionId) throw new Unmet("its session/new answered no session");
  /** @type {string[]} */
  const modes = (s?.modes?.availableModes || []).map((/** @type {any} */ m) => String(m?.id));
  const mode = askingMode({ availableModes: modes });
  if (!mode) throw new Unmet(`it offers no mode in which it asks before it acts (${modes.join(", ") || "no modes"}), which a chat's switch needs`);
  if (!modes.includes("plan")) throw new Unmet(`it offers no plan mode (${modes.join(", ")}), which Filament plans in`);
  if (s?.modes?.currentModeId !== mode) await within(proc.request("session/set_mode", { sessionId, modeId: mode }, 0, c.stop), SESSION_MS, `its switch to ${mode}`, c.stop);
  c.step = "mcp";
  const end = await within(proc.request("session/prompt", { sessionId, prompt: [{ type: "text", text: w.turn }] }, 0, c.stop), TURN_MS, "its turn", c.stop);
  judgeTurn(turn.at, w, stub, asked, cwd, stand.requests.length, mode, (s) => (c.step = s));
  if (end?.stopReason !== "end_turn") throw new Unmet(`its turn ended ${JSON.stringify(end?.stopReason ?? null)}, not end_turn`);
  if (!said.join("").includes(w.done)) throw new Unmet("its model's last words never reached Filament");
  if (c.idle) await idleKept(c, proc, cwd, sessionId, compacted, w.turn);
  c.step = "cancel";
  turn.at.cancelling = true;
  const stopped = proc.request("session/prompt", { sessionId, prompt: [{ type: "text", text: w.cancel }] }, 0, c.stop);
  stopped.catch(() => {});
  await within(Promise.race([turn.held, stopped]), TURN_MS, "its model's call in the turn to stop", c.stop);
  proc.notify("session/cancel", { sessionId });
  const halted = await within(stopped, CANCEL_MS, "the end of its stopped turn", c.stop);
  if (halted?.stopReason !== "cancelled") throw new Unmet(`its stopped turn ended ${JSON.stringify(halted?.stopReason ?? null)}, not cancelled`);
  await new Promise((r) => setTimeout(r, 500));
  if (proc.exited) throw new Unmet("its process ended as its turn was stopped");
}

/**
 * What a program of Codex's protocol lacks of the one Filament speaks (codex/schema-pin.js): its own written out
 * (`app-server generate-json-schema`) and compared.
 * @param {Check} c @param {Record<string, string>} env
 */
async function codexLacks(c, env) {
  const out = dir(c.room, "schema");
  const started = agentEnv(env, [...CODEX_UNSET]).env;
  const run = resolveAgentCommand(c.command, [...c.args, "generate-json-schema", "--out", out], started);
  /** @type {import("node:child_process").ChildProcess} */
  let child;
  try {
    child = spawn(run.file, run.args, { env: started, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  } catch (e) {
    throw new Unmet(`it could not write out its protocol (${words(e)})`);
  }
  let said = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (d) => (said = `${said}${d}`.slice(-SAID)));
  const wrote = new Promise((resolve, reject) => {
    child.once("error", (e) => reject(new Unmet(`it could not write out its protocol (${words(e)})`)));
    child.once("exit", (code, signal) => (code === 0 ? resolve(null) : reject(new Unmet(`it could not write out its protocol (it exited ${code ?? signal}${said.trim() ? `: ${said.trim()}` : ""})`))));
  });
  try {
    await within(wrote, START_MS, "its writing out of its protocol", c.stop);
  } finally {
    // Ended with all it started where its time or the check's ran out: through cmd.exe or an npm shim's node, the
    // program that writes runs under the one started, which a kill of that one alone leaves running.
    if (child.exitCode === null && child.signalCode === null) void killTree(child);
  }
  /** @type {import("./codex-schema.js").CodexPin} */
  let pin;
  try {
    pin = pinOf(out, c.version);
  } catch (e) {
    throw new Unmet(`its protocol as written out could not be read (${words(e)})`);
  }
  return pinLacks(CODEX_SCHEMA, pin);
}

/** A program of Codex through its check, over its app-server. @param {Check} c */
async function codexChecked(c) {
  const home = dir(c.room, "home");
  const cwd = dir(c.room, "work");
  const codexHome = dir(c.room, "codex");
  const w = wordsFor();
  const stub = await stubMcpServer([ECHO_TOOL], (_, a) => `CHECK-ECHO ${a?.note ?? ""}`);
  c.closers.push(stub.close);
  const turn = turnScript(SHAPES.responses, w, cwd, (s) => (c.step = s));
  const stand = await responsesStandIn(turn.reply);
  c.closers.push(stand.close);
  writeFileSync(join(codexHome, "config.toml"), `model_provider = "filament-check"\n\n[model_providers.filament-check]\nname = "Filament's check"\nbase_url = "${stand.base}"\nwire_api = "responses"\n`);
  const env = { CODEX_HOME: codexHome, ...homeAt(home) };
  const proc = new CodexProcess({ command: c.command, args: c.args, env, envRemove: [...CODEX_UNSET], cwd, log: c.log });
  c.closers.push(() => proc.kill());
  let asked = 0;
  for (const method of ["item/commandExecution/requestApproval", "item/fileChange/requestApproval"])
    proc.onRequest(method, async (/** @type {any} */ p) => {
      if (JSON.stringify(p ?? {}).includes(w.folder)) asked++;
      return { decision: "accept" };
    });
  /** @type {string[]} */
  const said = [];
  /** Each turn's end as Codex said it, by its id, and who waits on one. */
  const ends = new Map();
  /** @type {Map<string, (t: any) => void>} */
  const waiting = new Map();
  proc.on("notification", (/** @type {string} */ method, /** @type {any} */ p) => {
    // Its model's words as they stream, or whole as the item ends where they came at once.
    if (method === "item/agentMessage/delta") said.push(String(p?.delta || ""));
    else if (method === "item/completed" && p?.item?.type === "agentMessage") said.push(String(p.item.text ?? ""));
    else if (method === "turn/completed") {
      const id = String(p?.turn?.id || "");
      ends.set(id, p.turn);
      waiting.get(id)?.(p.turn);
    }
  });
  proc.start();
  c.step = "start";
  await within(proc.initialize(), START_MS, "its handshake", c.stop);
  saidVersion(c, proc.version);
  c.step = "protocol";
  const lacks = await codexLacks(c, env);
  if (lacks.length) throw new Unmet(`its protocol no longer has ${lacks.slice(0, 8).join(", ")}${lacks.length > 8 ? ` and ${lacks.length - 8} more` : ""}`);
  c.step = "session";
  // The server's entry as Filament's own is (codex/bridge.js): its calls approved, its tools up front.
  const entry = { url: stub.url, default_tools_approval_mode: "approve", tool_input_schema_max_bytes: CODEX_SCHEMA_BYTES, omit_tools_from: [...CODEX_UPFRONT.omit_tools_from] };
  const opened = await within(
    proc.request("thread/start", { cwd, ephemeral: true, approvalPolicy: "untrusted", sandbox: "workspace-write", config: { [`mcp_servers.${SERVER}`]: entry } }, 0, c.stop),
    SESSION_MS,
    "its thread's start",
    c.stop,
  );
  const threadId = String(opened?.thread?.id || "");
  if (!threadId) throw new Unmet("its thread/start answered no thread");
  /** A turn started, and its end. @param {string} text */
  const started = async (text) => {
    const r = await within(proc.request("turn/start", { threadId, input: [{ type: "text", text, text_elements: [] }] }, 0, c.stop), SESSION_MS, "its turn's start", c.stop);
    const id = String(r?.turn?.id || "");
    if (!id) throw new Unmet("its turn/start answered no turn");
    /** @type {Promise<any>} */
    const ended = ends.has(id) ? Promise.resolve(ends.get(id)) : new Promise((r) => waiting.set(id, r));
    return { id, ended };
  };
  c.step = "mcp";
  const first = await started(w.turn);
  const end = await within(first.ended, TURN_MS, "its turn", c.stop);
  judgeTurn(turn.at, w, stub, asked, cwd, stand.requests.length, "untrusted", (s) => (c.step = s));
  if (end?.status !== "completed") throw new Unmet(`its turn ended ${JSON.stringify(end?.status ?? null)}${end?.error?.message ? ` (${cut(String(end.error.message), SAID)})` : ""}, not completed`);
  if (!said.join("").includes(w.done)) throw new Unmet("its model's last words never reached Filament");
  c.step = "cancel";
  turn.at.cancelling = true;
  const second = await started(w.cancel);
  await within(Promise.race([turn.held, second.ended]), TURN_MS, "its model's call in the turn to stop", c.stop);
  await within(proc.request("turn/interrupt", { threadId, turnId: second.id }, 0, c.stop), CANCEL_MS, "its answer to the stop", c.stop);
  const halted = await within(second.ended, CANCEL_MS, "the end of its stopped turn", c.stop);
  if (halted?.status !== "interrupted") throw new Unmet(`its stopped turn ended ${JSON.stringify(halted?.status ?? null)}, not interrupted`);
  await new Promise((r) => setTimeout(r, 500));
  if (proc.exited) throw new Unmet("its process ended as its turn was stopped");
}

/**
 * A program of an agent Filament checks (`CHECKED`), checked offline: `command` and `args` as Filament starts it
 * (the catalogue's arguments), `version` the one it should say it is. A stop (`signal`: the server's) ends it with no
 * verdict, thrown; the check's own time running out is a step not met.
 * @param {{ id: string, command: string, args?: string[], version: string, signal?: AbortSignal | null,
 *   log?: (level: string, msg: string) => void, timeoutMs?: number }} o
 * @returns {Promise<CheckResult>}
 */
export async function checkProgram({ id, command, args = [], version, signal = null, log = () => {}, timeoutMs = CHECK_MS }) {
  const api = Object.hasOwn(CHECKED, id) ? CHECKED[/** @type {CheckedId} */ (id)] : null;
  if (!api) throw new Error(`Filament checks no program of ${id}`);
  signal?.throwIfAborted();
  const t0 = Date.now();
  sweepRooms();
  const clock = new AbortController();
  const timer = setTimeout(() => clock.abort(new TookLong(`the check took longer than ${timeoutMs / 1000} s`)), timeoutMs);
  const stop = signal ? AbortSignal.any([signal, clock.signal]) : clock.signal;
  /** @type {Check} */
  const c = {
    api,
    command,
    args,
    version: bare(version),
    stop,
    room: mkdtempSync(join(tmpdir(), ROOM_PREFIX)),
    step: "start",
    said: null,
    closers: [],
    log,
    idle: versionFrom(bare(version), KNOWN_AGENTS.find((a) => a.id === id)?.idleOffFrom),
  };
  try {
    await (api === "responses" ? codexChecked(c) : acpChecked(c, api));
    return { ok: true, version: c.version, ms: Date.now() - t0 };
  } catch (e) {
    if (signal?.aborted) throw signal.reason ?? e;
    const why = clock.signal.aborted ? words(clock.signal.reason) : words(e);
    log("info", `agents: ${id} ${c.version} did not ${STEP_WORDS[c.step]}: ${why}`);
    return { ok: false, version: c.said, step: c.step, why, slow: clock.signal.aborted || e instanceof TookLong, ms: Date.now() - t0 };
  } finally {
    clearTimeout(timer);
    for (const close of c.closers.reverse())
      try {
        await close();
      } catch {}
    await removeTree(c.room, { tries: 10, delayMs: 300 }).catch(() => {});
  }
}

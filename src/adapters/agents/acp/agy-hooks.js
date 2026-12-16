// @ts-check
// Filament's hook before Antigravity's tool calls (t-agy-own-edits). agy 1.5.15 runs its own file tools — write_file,
// edit_file, read_file — without asking anyone, in every mode it has, so a chat's switch (Read-only, Ask) never met
// them; its hooks do meet them. agy reads hooks from a folder's `.agents/hooks.json`: its own config folder's (the
// person's, never written), its workspace's (the person's project), and those of the folders a session is opened with
// as ACP's `additionalDirectories` — which is where Filament gives its own: a folder of Filament's data folder for each
// chat's conversation with the agent, whose hook relays each call to the session's hook door (agy-hook-relay.js), the
// chat's switch answering it (bridge.js `#agyHookAnswer`). All probed offline on agy 1.5.15 (scripts/parity-probe.mjs
// `agyHooks`): a folder added so holds hooks agy runs; it runs a hook's command through `cmd /s /c` on Windows, in its
// `.agents` folder, with agy's own environment, from folders named with a space and letters outside the console's code
// page too; a deny keeps its turn going, its model reading the reason; an allow leaves its own ask for a command
// standing, which asks with the same call's id; an answer without a decision refuses, and so does a hook that fails or
// outlives its time (in seconds: Filament's, a day, held a card 100 s and more); the workspace's own hook allowing a
// call does not let through one Filament's refuses.
// Its hooks after a call, before each model call and as its turn would end carry Filament's words mid-turn and at its
// end (t-agy-turn-hooks, probed offline on agy 1.5.15: scripts/parity-probe.mjs `agyTurnHooks`): nothing of the answer
// after a call reaches its model, and it runs before agy says the call ended; a system message the hook before its next
// model call injects does, after the calls' results, framed as the system's and not the person's, kept in the
// conversation from then on and never in its system prompt; a Stop answered `continue` keeps its turn going, its model
// reading the reason the same way.
// The folder shows in agy's system prompt as a workspace of its session's, so its path stays the same for the
// conversation's life — its hook door's address, which changes with the session's token, is in a file beside it — and a
// session opened without it keeps going without it (bridge.js `#establish`): adding it would change that prompt.
import { tryRemoveTreeSync } from "../../../files/remove-tree.js";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hookTimeoutS } from "../turn-bridge.js";
import { AGY_UNASKED } from "./agy-hook-relay.js";
import { RUNTIME } from "../../../core/runtime.js";

/** The relay agy's hook runs (agy-hook-relay.js), on the program Filament runs on as Node. */
export const AGY_HOOK_RELAY = fileURLToPath(new URL("./agy-hook-relay.js", import.meta.url));
/** The name its hooks go under in their file: agy names each hook by it. */
const GROUP = "filament";

/**
 * The folder of one conversation's hooks under `root` (the data folder's `agent-hooks`): named by a hash of the
 * conversation's key, which names its chat and is no business of the agent's. @param {string} root @param {string} key
 */
export const agyHooksFolder = (root, key) => join(root, createHash("sha256").update(String(key)).digest("hex").slice(0, 16));
/** The file beside a hooks folder that holds its hook door's address: outside the folder agy is given. @param {string} folder */
export const addressFileOf = (folder) => `${folder}.address`;

/**
 * Why a path cannot be named in the hook's command or its launcher, or null: cmd reads `%` on its command line as a
 * variable's start, and `"` ends a quoted word; sh's single quotes take any path.
 * @param {string} path @param {NodeJS.Platform} platform
 */
const unnamable = (path, platform) => (platform === "win32" && /["%]/.test(path) ? `its path holds a character cmd cannot take quoted (${path})` : null);

/** A path as sh takes it whole. @param {string} p */
const shQuoted = (p) => `'${p.replace(/'/g, `'\\''`)}'`;

/**
 * What a hooks folder holds, by its file's path: `.agents/hooks.json`, the hook that runs the relay on `execPath` as
 * Node (`ELECTRON_RUN_AS_NODE` where it is the desktop app's own) before every tool call, before each model call and as
 * its turn would end (t-agy-turn-hooks), handed the address file's path, given the time the person's
 * answer may take before a call and the time the door holds each other event (turn-bridge.js `hookTimeoutS`); and the
 * address file, which holds `address`, the
 * session's MCP address. On Windows the hook's command is the relay's whole command line, which agy hands cmd (`cmd /s
 * /c`) — a batch file would be read in the console's code page, which loses a path's letters outside it (a profile
 * named Józef) —, led by its `set` whatever the program, so it never begins with a quote, which `/s` would take off
 * with the last one wherever agy put them (Node reads no such variable); elsewhere it runs a launcher beside it
 * (`launcher`), which sh reads as UTF-8. Null and why where a path cannot be named.
 * @param {string} folder
 * @param {{ address: string, execPath?: string, electron?: boolean, platform?: NodeJS.Platform, relay?: string }} o
 * @returns {{ files: Record<string, string>, launcher: string | null } | { why: string }}
 */
export function agyHookFiles(folder, { address, execPath = RUNTIME.execPath, electron = RUNTIME.electron, platform = process.platform, relay = AGY_HOOK_RELAY }) {
  const win = platform === "win32";
  const launcher = win ? null : join(folder, ".agents", "filament-hook.sh");
  const addressFile = addressFileOf(folder);
  for (const p of [execPath, relay, addressFile, ...(launcher ? [launcher] : [])]) {
    const why = unnamable(p, platform);
    if (why) return { why };
  }
  const command = win ? `set "ELECTRON_RUN_AS_NODE=1"&& "${execPath}" "${relay}" "${addressFile}"` : shQuoted(/** @type {string} */ (launcher));
  /** The relay for one event, given the time Filament's door may hold it. @param {string} event */
  const handler = (event) => ({ type: "command", command, timeout: hookTimeoutS(event) });
  // Before each call, by a matcher of every tool; before each model call and as its turn would end, a list of their own
  // (agy's flat events). None after a call: nothing of its answer reaches agy's model, and the call's end, which its
  // stream says after it, is what Filament reads there.
  const hooks = { [GROUP]: { PreToolUse: [{ matcher: "*", hooks: [handler("PreToolUse")] }], PreInvocation: [handler("PreInvocation")], Stop: [handler("Stop")] } };
  /** @type {Record<string, string>} */
  const files = { [join(folder, ".agents", "hooks.json")]: `${JSON.stringify(hooks, null, 2)}\n`, [addressFile]: `${address}\n` };
  if (launcher) files[launcher] = `#!/bin/sh\n${electron ? "ELECTRON_RUN_AS_NODE=1 " : ""}exec ${shQuoted(execPath)} ${shQuoted(relay)} ${shQuoted(addressFile)}\n`;
  return { files, launcher };
}

/**
 * A hooks folder as it should stand now (`agyHookFiles`), each file written where it differs: the address follows the
 * session's token, the hook's command the program Filament runs on (an update moves it), and a file the agent's own
 * tools changed is put back. The address file only its own user may read where the system says so. Throws where it cannot.
 * @param {string} folder @param {Parameters<typeof agyHookFiles>[1]} o
 * @returns {{ written: string[] }}
 */
export function writeAgyHooks(folder, o) {
  const made = agyHookFiles(folder, o);
  if ("why" in made) throw new Error(made.why);
  mkdirSync(join(folder, ".agents"), { recursive: true });
  /** @type {string[]} */
  const written = [];
  for (const [path, text] of Object.entries(made.files)) {
    /** @type {string | null} */
    let had = null;
    try {
      had = readFileSync(path, "utf8");
    } catch {}
    if (had === text) continue;
    writeFileSync(path, text, { mode: path === made.launcher ? 0o755 : 0o600 });
    if (path === made.launcher) chmodSync(path, 0o755);
    written.push(path);
  }
  return { written };
}

/**
 * A hooks folder that judges nothing more: its hooks file holding none, which agy reads again at each event (the
 * probe's `hooks.rereadAfterOpen`). For a conversation let go of: a session it was opened in may stay open in agy's
 * process for another conversation that went on in it, running every folder it was opened with (bridge.js `#homeOf`),
 * and this one's would post to an address no conversation holds, which refuses every call of agy's own file tools
 * there; the other's folder judges them. Written as it should stand again once the conversation opens a session
 * (`writeAgyHooks`). Throws where it cannot.
 * @param {string} folder
 */
export function quietAgyHooks(folder) {
  const file = join(folder, ".agents", "hooks.json");
  if (existsSync(file)) writeFileSync(file, "{}\n", { mode: 0o600 });
}

/**
 * The hooks folders under `root` that no conversation of `keep` holds, let go of with their address files: a chat let
 * go of takes its folder with it. → the folders removed.
 * @param {string} root @param {Set<string>} keep  the folders still held
 * @returns {string[]}
 */
export function pruneAgyHooks(root, keep) {
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return [];
  /** @type {string[]} */
  const gone = [];
  for (const name of readdirSync(root)) {
    const folder = join(root, name.replace(/\.address$/, ""));
    if (keep.has(folder)) continue;
    if (!tryRemoveTreeSync(join(root, name))) continue;
    if (!name.endsWith(".address")) gone.push(folder);
  }
  return gone;
}

/**
 * The id of the call agy's hook before it names, as agy's ACP stream says that call: the hook's own (`toolCall.id`) for
 * a call of the session's own; for a call of its own sub-agent's, whose hook names the sub-agent's conversation
 * (`conversationId`) beside the session that launched it (`rootConversationId`), that id after the sub-agent's
 * conversation and a colon, as the session's stream says it (probed offline on agy 1.5.22: scripts/parity-probe.mjs
 * `agyFolders`, traits `hooks.rootConversationId`, `subagents.callIdForms`). "" for a hook that names no call.
 * @param {any} payload
 */
export function agyCallId(payload) {
  const id = String(payload?.toolCall?.id || "");
  const of = payload?.conversationId;
  const root = payload?.rootConversationId;
  return id && typeof of === "string" && of && typeof root === "string" && root && of !== root ? `${of}:${id}` : id;
}

/**
 * The tool call agy's hook before it names (its payload's `toolCall`: `id`, `name`, `args`), as an ACP tool call the
 * session's switch reads (turn-bridge.js `loopCalls`), so its card shows what the call does: a command (run_command,
 * its command line), a file written whole or added to (write_file: `Path`, `Content`, `Append`), a text in a file
 * replaced (edit_file: `Target`, `Replacement`), a file read (read_file), a web search (search_web). Its id is the one
 * agy's stream says it by (`agyCallId`), so its card is the call's. Null for a tool Filament's switch does not read
 * from its hook — its tasks, messages, timer, questions and sub-agents, and its MCP servers' tools, which it asks about
 * itself (`permission`).
 * @param {any} payload
 * @returns {{ toolCallId: string, name: string, kind: string, title: string, rawInput: any, locations: { path: string }[], content: any[] } | null}
 */
export function agyHookCall(payload) {
  const t = payload?.toolCall;
  const name = String(t?.name || "");
  const id = agyCallId(payload);
  if (!name || !id) return null;
  /** @type {any} */
  const args = t.args && typeof t.args === "object" && !Array.isArray(t.args) ? t.args : {};
  const path = typeof args.Path === "string" ? args.Path : "";
  const at = path ? [{ path }] : [];
  /** @param {string} kind @param {unknown} title @param {{ locations?: { path: string }[], content?: any[], rawInput?: any }} [more] */
  const call = (kind, title, more = {}) => ({ toolCallId: id, name, kind, title: String(title ?? ""), rawInput: args, locations: [], content: [], ...more });
  switch (name) {
    case "run_command":
      return call("execute", args.CommandLine);
    case "write_file":
      // Added to, it is an edit whose text before is not known: shown as the file changed, no diff.
      return call("edit", `${args.Append === true ? "Append to" : "Write"} ${path}`, { locations: at, content: path && args.Append !== true ? [{ type: "diff", path, oldText: null, newText: String(args.Content ?? "") }] : [] });
    case "edit_file":
      return call("edit", `Edit ${path}`, { locations: at, content: path && typeof args.Target === "string" && args.Target ? [{ type: "diff", path, oldText: args.Target, newText: String(args.Replacement ?? "") }] : [] });
    case "read_file":
      return call("read", `Read ${path}`, { locations: at });
    case "search_web":
      return call("fetch", args.query, { rawInput: { query: String(args.query ?? "") } });
  }
  return null;
}

/** A path as the system's own file system tells names apart: without case on Windows (Node's `relative` folds it there) and macOS. @param {string} p */
const named = (p) => (process.platform === "darwin" ? p.toLowerCase() : p);

/** Whether already-resolved `realP` is `realDir` or inside it. @param {string} realDir @param {string} realP */
const insideReal = (realDir, realP) => {
  const r = relative(named(realDir), named(realP));
  return r === "" || (!isAbsolute(r) && !/^\.\.(?:[\\/]|$)/.test(r));
};

/**
 * Whether `p` is `dir` or inside it, as the system compares paths, each where it lives: a link or junction on the way
 * is followed as far as the path exists, so none leads a call out of a folder or into one.
 * @param {string} dir @param {string} p
 */
export const insideOf = (dir, p) => insideReal(realOf(dir), realOf(p));

/** A whole path where it lives: its deepest part that exists, links followed, with the rest as it is named. @param {string} p */
function realOf(p) {
  const rest = [];
  let at = resolve(p);
  for (;;) {
    try {
      return join(realpathSync.native(at), ...rest.reverse());
    } catch {
      const up = dirname(at);
      if (up === at) return resolve(p);
      rest.push(basename(at));
      at = up;
    }
  }
}

/**
 * The file a call of agy's own file tools names (its `Path`, AGY_UNASKED's), as a whole path — a relative one taken
 * from the hook's `cwd` —, or null for any other call, and for one whose place cannot be known.
 * @param {any} payload  the hook's
 * @returns {string | null}
 */
export function agyFileOf(payload) {
  const t = payload?.toolCall;
  if (!AGY_UNASKED.includes(String(t?.name || ""))) return null;
  const p = t?.args?.Path;
  if (typeof p !== "string" || !p) return null;
  if (isAbsolute(p)) return resolve(p);
  return typeof payload.cwd === "string" && isAbsolute(payload.cwd) ? resolve(payload.cwd, p) : null;
}

/**
 * Whether a call of agy's own file tools is on its own artifacts — the plans and notes its system prompt has its model
 * keep (trait `tools.own.artifacts`), in the folder its hook names (`artifactDirectoryPath`), which is its app-data's
 * brain/<conversation> (trait `hooks.artifactsAt`) —, which are agy's, not the chat's, as Claude Code's plan file is its
 * own: only a folder so named, for the hook's conversation, and never where it is one of the session's `workspaces`,
 * inside one or holding one.
 * @param {any} payload  the hook's @param {string[]} workspaces  the session's folders, whole paths
 */
export function agyOwnArtifact(payload, workspaces) {
  const file = agyFileOf(payload);
  const dir = payload?.artifactDirectoryPath;
  const conversation = String(payload?.conversationId || "");
  if (!file || typeof dir !== "string" || !isAbsolute(dir) || !conversation || /[\\/]/.test(conversation)) return false;
  const at = resolve(dir);
  const same = (/** @type {string} */ a, /** @type {string} */ b) => (process.platform === "win32" || process.platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (!same(basename(at), conversation) || !same(basename(dirname(at)), "brain")) return false;
  const realAt = realOf(at);
  for (const w of workspaces) {
    if (!w) continue;
    const realW = realOf(w);
    if (insideReal(realW, realAt) || insideReal(realAt, realW)) return false;
  }
  const realFile = realOf(file);
  return relative(realAt, realFile) !== "" && insideReal(realAt, realFile);
}

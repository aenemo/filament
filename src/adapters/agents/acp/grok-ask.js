// @ts-check
// Filament's hook before Grok Build's tool calls (t-grok-hooks). Grok Build runs its read-only tools, its fixed list of
// read-only commands and a bare `mkdir` or `touch` without asking (its built-in auto-approvals), so over ACP a chat's
// switch never met them; its hook before each call meets every one, its own sub-agents' too (Grok Build's own docs, read
// in its program; probed offline on 1.0.96 and 2.0.15). Its hooks come from a plugin folder its session is opened with
// (`_meta.pluginDirs`: trusted for that session alone, kept nowhere, never in what its model reads), so the person's own
// config is never written: one folder for each conversation under Filament's data folder (`grokAskFolder`), whose
// `hooks/hooks.json` holds an HTTP hook at Filament's own server, at the conversation's own address (`grokAskAddress`: a
// token of the conversation's, which a sub-agent of Grok's own, run under its session's plugins, posts to as well), where
// the chat's turn answers it (http/front-door.js, acp/bridge.js `#grokHookAnswer`):
// - a call that acts — a command, a change, the web, an MCP server's tool, a sub-agent, a timer — `ask`
//   (`GROK_ASK_ANSWER`): Grok's permission prompt, whatever would approve it otherwise (those auto-approvals, an
//   always-approve, a grant the person saved), which over ACP is `session/request_permission`, carrying the call whole
//   with its allow-once; the chat's switch judges it there (bridge.js `permission`);
// - a read, and a step of Grok's own that changes nothing of the person's (`GROK_AT_HOOK`), at the hook itself: refused
//   in Filament's words (`grokDeny`), which its model reads as the call's result while its turn goes on, or left to run
//   (`{}`), a card held at the hook where the switch asks the person. Grok Build 2.0 refuses `ask` outright for its own
//   steps, a listing inside its script among them, and asks of its listing and its search with no path the switch could
//   read; 1.0.96 asks of each (both probed offline);
// - where Filament has nothing to say — no turn of the chat running, a fault of its own, an address no conversation
//   holds — `ask`: Grok's own prompt, which no turn then answers but with a refusal.
// A hook that fails, or outlives its time, leaves the call to Grok's own rules, as Grok runs them (both versions): its
// time is the person's to answer a card in (turn-bridge.js `hookTimeoutS`), and Filament's door answers before it ends.
import { tryRemoveTreeSync } from "../../../files/remove-tree.js";
import { createHash, createHmac } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hookTimeoutS } from "../turn-bridge.js";

/** Where on Filament's server Grok Build's hook asks, a conversation's token after it (`grokAskAddress`). */
export const GROK_ASK_PATH = "/mcp/ask";
/**
 * The hook's answer that sends a call to Grok's prompt, which is the chat's switch. Its reason ends the prompt's title
 * (`withoutOwnAsk`), and is what Grok's model reads where its version refuses the ask instead.
 */
export const GROK_ASK_ANSWER = Object.freeze({ decision: "ask", reason: "Filament's switch decides" });

/**
 * Grok Build's own tools Filament judges at its hook, by the name the hook names each: its reads (a file, a folder's
 * listing, a search), and its steps that change nothing of the person's — its to-dos, its plan mode's way in and out
 * (2.0's SwitchMode, and its CreatePlan, whose plan the person accepts or sends back on its plan exit's card),
 * its search of its MCP tools (2.0's GetMcpTools) and of their resources, its wait for a background
 * command's or sub-agent's output, its timers' list, its question (put to the person by Filament, asks.js), its feedback
 * draft (kept on this machine for the person to send), its goals (2.0's CreateGoal, UpdateGoal), its script (2.0's
 * Execute, whose every host call is hooked as a call of its own) — and 2.0's read of an MCP resource, whose ask 2.0
 * refuses as it refuses each of those (probed offline on 2.0.15). Read thus on 1.0.96 and 2.0.15.
 */
export const GROK_AT_HOOK = Object.freeze([
  "read_file",
  "list_dir",
  "grep",
  "todo_write",
  "enter_plan_mode",
  "exit_plan_mode",
  "SwitchMode",
  "CreatePlan",
  "search_tool",
  "GetMcpTools",
  "ListMcpResources",
  "FetchMcpResource",
  "get_command_or_subagent_output",
  "scheduler_list",
  "ask_user_question",
  "send_feedback",
  "CreateGoal",
  "UpdateGoal",
  "Execute",
]);

/** Whether Filament judges a call of Grok Build's `tool`, by its hook's name for it, at its hook (`GROK_AT_HOOK`). @param {string} tool */
export const grokJudgedAtHook = (tool) => GROK_AT_HOOK.includes(tool);

/** Grok Build's own word on a call (`_meta["x.ai/tool"].name`) where its hook names the tool otherwise (2.0.15). */
const HOOK_NAMES = Object.freeze(/** @type {Record<string, string>} */ ({ GetMcpTools: "search_tool" }));

/**
 * The call a hook of Grok Build's names (its payload's `tool_name`, `tool_use_id` and `tool_input`, each also in Grok's
 * own spelling), as an ACP tool call Filament's switch reads (turn-bridge.js `loopCalls`): its id the one its stream and
 * its ask say it by (probed: the same, for a call of its model's), its own word on it as its stream gives it, a read's
 * file, a listing's folder and a search's as its locations. Null for a hook that names no call.
 * @param {any} payload
 * @returns {{ toolCallId: string, kind: string, title: string, rawInput: any, locations: { path: string }[], _meta: any } | null}
 */
export function grokHookCall(payload) {
  const said = String(payload?.tool_name ?? payload?.toolName ?? "");
  const id = String(payload?.tool_use_id ?? payload?.toolUseId ?? "");
  if (!said || !id) return null;
  const name = HOOK_NAMES[said] ?? said;
  const given = payload?.tool_input ?? payload?.toolInput;
  /** @type {any} */
  const input = given && typeof given === "object" && !Array.isArray(given) ? given : {};
  const named = name === "read_file" ? input.target_file : name === "list_dir" ? input.target_directory : name === "grep" ? input.path : undefined;
  const path = typeof named === "string" ? named : "";
  const kind = name === "read_file" ? "read" : name === "grep" ? "search" : "other";
  const title = name === "read_file" ? `Read \`${path}\`` : name === "list_dir" ? `List \`${path || "."}\`` : name === "grep" ? String(input.pattern ?? "") : name;
  return { toolCallId: id, kind, title, rawInput: input, locations: path ? [{ path }] : [], _meta: { "x.ai/tool": { name, namespace: "grok_build", ...(path ? { input: { path } } : {}) } } };
}

/**
 * Whether a hook names a read of a file or a listing of a folder without the path its call reads it by (`target_file`,
 * `target_directory`): nothing could say where it reads — judged with none, it would pass as the working folder's.
 * @param {any} payload
 */
export function grokPathless(payload) {
  const name = String(payload?.tool_name ?? payload?.toolName ?? "");
  const given = payload?.tool_input ?? payload?.toolInput;
  const key = name === "read_file" ? "target_file" : name === "list_dir" ? "target_directory" : null;
  if (!key) return false;
  const path = given && typeof given === "object" ? given[key] : undefined;
  return typeof path !== "string" || !path.trim();
}
/** What Grok's model reads for a call refused as `grokPathless`. */
export const GROK_PATHLESS = "Not run: Filament could not tell which file or folder this call reads, so nothing could judge it. Name it by its path (target_file, target_directory).";

/** The hook's answer that refuses a call, in the words its model reads as the call's result, its turn going on (both versions). @param {string} words */
export const grokDeny = (words) => ({ decision: "deny", reason: words });

/**
 * A conversation's token at Grok's hook address: of `secret`, the bridge's own for its life, so an address is the
 * conversation's while Filament runs and names nothing past it. @param {Buffer} secret @param {string} convKey
 */
export const grokAskToken = (secret, convKey) => createHmac("sha256", secret).update(String(convKey)).digest("hex").slice(0, 32);
/** Where the plugin folders of Filament's hooks for Grok Build stand, under `root` (the bridge's `hooksDir`). @param {string} root */
export const grokAsksRoot = (root) => join(root, "grok");
/**
 * The plugin folder of Filament's hooks for a conversation with Grok Build, keyed `convKey`, under `root`: named
 * `grok-ask`, the name Grok titles a prompt its hook asked with (`withoutOwnAsk`), in a folder named by a hash of the
 * key, which names its chat and is no business of the agent's. @param {string} root @param {string} convKey
 */
export const grokAskFolder = (root, convKey) => join(grokAsksRoot(root), createHash("sha256").update(String(convKey)).digest("hex").slice(0, 16), "grok-ask");
/**
 * The one plugin folder an earlier Filament gave every session under `root`, its hook at an address no conversation
 * owned: a session opened with it opens again with its conversation's own (`grokAskFolder`). @param {string} root
 */
export const grokAskShared = (root) => join(root, "grok-ask");
/** Where the hook posts for a conversation of `token`, at Filament's server `base` (`http://127.0.0.1:<port>`). @param {string} base @param {string} token */
export const grokAskAddress = (base, token) => `${String(base).replace(/\/+$/, "")}${GROK_ASK_PATH}/${token}`;

/**
 * What the plugin folder holds, by its path in the folder: its hooks, one before every call, given the time a person's
 * answer to a card may take (turn-bridge.js `hookTimeoutS`).
 * @param {string} address @returns {Record<string, string>}
 */
export function grokAskFiles(address) {
  const hooks = { hooks: { PreToolUse: [{ hooks: [{ type: "http", url: address, timeout: hookTimeoutS("PreToolUse") }] }] } };
  return { [join("hooks", "hooks.json")]: `${JSON.stringify(hooks, null, 2)}\n` };
}

/**
 * What Grok Build adds to the title of a call Filament's hook sent to its prompt: ` — hook '<the hook's name>' asks:
 * <its reason>`, the hook's name its plugin folder's (probed offline on 1.0.96). Filament's own words, never the call's.
 */
const OWN_ASK = new RegExp(` — hook 'plugin/grok-ask/[^']*' asks: ${GROK_ASK_ANSWER.reason.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

/**
 * A permission request as Grok Build would have asked it without Filament's hook: its call's title without the words
 * the hook's ask added to it (`OWN_ASK`). Any other request as it came.
 * @template {any} T @param {T} params @returns {T}
 */
export function withoutOwnAsk(params) {
  const p = /** @type {any} */ (params);
  const title = p?.toolCall?.title;
  if (typeof title !== "string" || !OWN_ASK.test(title)) return params;
  return /** @type {T} */ ({ ...p, toolCall: { ...p.toolCall, title: title.replace(OWN_ASK, "") } });
}

/**
 * The plugin folder written as it should stand for Filament's server at `address` (`grokAskAddress`): a file already so
 * is left as it is. Throws where it cannot be written.
 * @param {string} folder @param {string} address
 */
export function writeGrokAsk(folder, address) {
  for (const [name, text] of Object.entries(grokAskFiles(address))) {
    const file = join(folder, name);
    if (existsSync(file) && readFileSync(file, "utf8") === text) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

/**
 * The plugin folders under `root` that no conversation of `keep` holds (`grokAskFolder`), let go of, with the one folder
 * an earlier Filament gave every session (`grokAskShared`). → the folders removed. Throws where one cannot be.
 * @param {string} root @param {Set<string>} keep  the folders still held
 * @returns {string[]}
 */
export function pruneGrokAsk(root, keep) {
  /** @type {string[]} */
  const gone = [];
  const held = new Set([...keep].map((f) => dirname(f)));
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return gone;
  const at = grokAsksRoot(root);
  if (lstatSync(at, { throwIfNoEntry: false })?.isDirectory())
    for (const name of readdirSync(at)) {
      const folder = join(at, name);
      if (held.has(folder)) continue;
      if (tryRemoveTreeSync(folder)) gone.push(folder);
    }
  const shared = grokAskShared(root);
  if (existsSync(shared) && tryRemoveTreeSync(shared)) gone.push(shared);
  return gone;
}

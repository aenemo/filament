// @ts-check
// What the fake coding agent's program logged (fixtures/fake-acp-agent.mjs, FAKE_ACP_CALLS; Codex's app server's,
// fixtures/fake-codex-app-server.mjs, FAKE_CODEX_CALLS): a call a line.
import { existsSync, readFileSync } from "node:fs";
import { PROMPT_AGAIN_HEAD } from "../../src/adapters/agents/context.js";

/** Each call the fake logged to `file`, in order. @param {string} file @returns {any[]} */
export const callsIn = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

/** The developer items Codex's threads were handed, in order, each with its thread. @param {string} file */
const developerIn = (file) =>
  callsIn(file)
    .filter((c) => c.method === "thread/inject_items")
    .flatMap((c) => (c.params?.items || []).filter((/** @type {any} */ i) => i?.role === "developer").map((/** @type {any} */ i) => ({ thread: String(c.params.threadId), text: String(i.content?.[0]?.text ?? "") })));
/** Whether a developer item is one said again in its turn (context.js `besideAgain`). @param {string} text */
const saidAgain = (text) => text.startsWith(PROMPT_AGAIN_HEAD);

/**
 * What Filament said beside each prompt of Codex's (adapters/agents/context.js `besidePrompt`), a prompt each, in order:
 * the developer items its thread was handed since that thread's prompt before it, "" for none; less what was said
 * again in a turn (`besideAgainIn`). @param {string} file @returns {string[]}
 */
export const besideIn = (file) => {
  /** @type {string[]} */
  const out = [];
  /** @type {Map<string, string[]>} */
  const since = new Map();
  for (const c of callsIn(file)) {
    const thread = String(c.params?.threadId);
    if (c.method === "thread/inject_items") since.set(thread, [...(since.get(thread) || []), ...(c.params?.items || []).filter((/** @type {any} */ i) => i?.role === "developer").map((/** @type {any} */ i) => String(i.content?.[0]?.text ?? "")).filter((t) => !saidAgain(t))]);
    else if (c.method === "turn/start") {
      out.push((since.get(thread) || []).join("\n\n"));
      since.delete(thread);
    }
  }
  return out;
};

/**
 * What Filament said again in a turn of Codex's, after a compaction that came before its model read what went beside
 * the prompt, in order. @param {string} file @returns {string[]}
 */
export const besideAgainIn = (file) => developerIn(file).map((d) => d.text).filter(saidAgain);

/** The words sent to Claude queued while a turn of its ran (`queued prompt`), in order. @param {string} file */
export const queuedIn = (file) => callsIn(file).filter((c) => c.method === "queued prompt").map((c) => String(c.words));

/**
 * What Filament's answers to Claude's hooks after a call and as its turn would end carried to its model (k3), in order:
 * a PostToolUse answer's `additionalContext`, a Stop answer's `reason` where it blocks. @param {string} file
 */
export const hookedIn = (file) =>
  callsIn(file)
    .filter((c) => c.method === "hook" && (c.event === "PostToolUse" || c.event === "Stop") && c.answer)
    .map((c) => {
      const a = JSON.parse(c.answer);
      return String(c.event === "Stop" ? (a?.decision === "block" ? a.reason : "") : (a?.hookSpecificOutput?.additionalContext ?? ""));
    })
    .filter(Boolean);

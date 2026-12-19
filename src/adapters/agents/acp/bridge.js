// @ts-check
// ACP bridge: drive an Agent Client Protocol agent (Grok Build / Cursor, Claude Code, Antigravity, Qoder CLI…)
// as if it were a chat model. Filament plays the editor role: it spawns the agent, opens one session per
// conversation, forwards the newest user message, auto-answers permission requests, and streams the agent's
// text back. The agent runs its own tools (read/edit/shell/MCP) inside the working directory.
//
// Protocol: JSON-RPC 2.0, newline-delimited, over the agent's stdin/stdout. https://agentclientprotocol.com
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { ClientToolset } from "../client-bridge.js";
import { terminalLine } from "../../tools/shell.js";
import { personEnvFresh } from "../../tools/passed-env.js";
import { fromAgentPlan, fromCursorPlan, fromCursorQuestion, fromElicitation, fromGrokPlan, fromGrokQuestion, grokPlanExitOf, handOverCard, toCursorPlan, toCursorQuestion, toElicitation, toGrokPlan, toGrokQuestion, toPermission } from "../asks.js";
import { claudeCall } from "../../../core/plugin-hooks.js";
import { CLAUDE_HOOK_EVENTS, CLAUDE_READS, LiveTurn, TurnBridge, WEIGH_READ_REFUSED, WEIGH_REFUSAL, WRITING_REFUSAL, alwaysOf, askedWhat, askingPolicy, describeToolCall, choosePermission, hookAddress, isPolicy, loopCalls, mcpAddress, noteUnanswerable, optionFor, policyRefused, preToolDecision } from "../turn-bridge.js";
import { agyCallId, agyFileOf, agyHookCall, agyHooksFolder, agyOwnArtifact, insideOf, pruneAgyHooks, quietAgyHooks, writeAgyHooks } from "./agy-hooks.js";
import { GROK_ASK_ANSWER, GROK_PATHLESS, grokAskAddress, grokAskFolder, grokAskShared, grokAskToken, grokAsksRoot, grokDeny, grokHookCall, grokJudgedAtHook, grokPathless, pruneGrokAsk, withoutOwnAsk, writeGrokAsk } from "./grok-ask.js";
import { GROK_SHELL, grokShell } from "./grok-shell.js";
import { AGY_ALLOW, agyDeny } from "./agy-hook-relay.js";
import { pushNote, appendNotes, cwdSourceText } from "../../../core/notes.js";
import { mainCounted } from "../../../core/answering-model.js";
import { SETTINGS_UNREAD } from "../../../core/redact.js";
import { agentArgs, agentFollowsInTurn, agentKey, agentLaunchEnv, agentTitle, agentToolsAnew, catalogueSignIn, confirmedOf, pagesRefused, signInAdvice } from "../../../core/catalogues.js";
import { movedWords, notTaken, staleChange, staleMaking, toolsMoved, withAdded } from "../../../core/tools-read.js";
import { accountRecord, agyEveryModel, agyIdentity, claudeExtra, claudeIdentity, claudeUsageExtra, claudeUsageWindows, claudeWindow, mergeWindows, sameIdentity } from "../../../core/agent-limits.js";
import { classifyFailure, saysSignedOut } from "./failures.js";
import { SummaryRefusal } from "../../../core/failure.js";
import { flattenMessages, textOf } from "../../../core/wire/flatten.js";
import { conversationKey } from "../../../core/conversation.js";
import { tookWords } from "../../../core/routines.js";
import { AcpProcess, clientCapabilitiesFor } from "./process.js";
import { agentEnv, resolveAgentCommand, PROBE_WAIT_MS } from "../agent-process.js";
import { readSessionOffer, modelSelection, listedModels, matchOffered, modelLabels, typedName } from "./negotiate.js";
import { KEY_MODELS_MS, keyAccess, keyListWords, keyModels } from "./key-models.js";
import { SessionMap, forkGiven, givenAgain, ownAddress, ownedWhole, resumedConversation, newConversation, windowNamed } from "./sessions.js";
import { authenticateMethod, promptIn, readProfile, ProfileStore, usageCommandOf, withPrompt } from "./profile.js";
import { CLAUDE_HOOK_MOST, claudeCompactWindow, claudeHookCall, claudeHooksRefused, claudeLaunchEnv, claudeCacheEnv, claudeSessionDefaults, claudeSessionHeaders, claudeSettingsVar, configuredMcpServers, filamentsDoor, httpMcpOf, openedNative, planToolset, noteToolset, splitGiven, toolsetMode, withSettingsHeaders, withSettingsHooks, withSettingsIdle } from "./toolset.js";
import { heldAtStart, heldOpened, heldUnknownSaid, heldWanted } from "./own-agents.js";
import { grokRefusal, heldCall, refusesAtCall } from "./held-calls.js";
import { chatKeyOf } from "../chat-servers.js";
import { LOOP_TOOLS_OF, MCP_CHANGE_BLOCK, mcpChangeNote } from "../../../core/mcp-change.js";
import { applySessionSettings, askingMode, restoreSession, sessionAsIs, setsModel } from "./configure.js";
import { composePrompt, countTaken, DEFAULT_STEERING_PROMPT, doorBlocks, modeAhead, modeBlocks, steerPrompt, told, tookWithin, unheard } from "./prompt.js";
import { handsOffOf, toolsOffBlocks } from "../../../core/tools-off.js";
import { addedBlocks } from "../../../core/added-folders.js";
import { createTextReader, createUpdateReader, turnUsage, diffLineCounts, CURSOR_ANSWERS, isProgressFrame, ledgerSpend, readingOf, growth, serverNames } from "./updates.js";
import { declinedWords, refusedPrompt } from "../../../core/refusal-words.js";
import { createNextStep } from "./next-step.js";
import { ROOM_LEFT, ROOM_UNMADE, createRoomStep } from "./room-step.js";
import { SWITCH_GONE, carryOnPrompt, roomWords } from "../../../core/relay-words.js";
import { createQueued } from "./queued.js";
import { createOpenEnd } from "./open-end.js";
import { LIST_WAIT_MS, leftRunning, leftRunningWords, startedSince } from "../left-running.js";
import { ENVELOPES_TOOL, agentCompacted, commandNameOf, contextUpdate, givenNote, givenRecord, givenSays, givenTools, memoryChanges, isAgentCommand, openedWith, ownRead, promptFor, readAgain, readingFor, said, standingFor, standingText, nextPrompt, stateOf, steeringAgain } from "../context.js";
import { cacheColdOf, compactionOf, earlierTriesOf, lineOf, moveFor, owes, seenOf, takenInOwes } from "../compactions.js";
import { idleDropOp } from "../idle.js";
import { widenFor } from "../../git/worktree.js";
// Re-exported for the Cursor SDK bridge and the old import path; both live in their own modules now.
export { DEFAULT_STEERING_PROMPT, diffLineCounts };
/** How long an agent stays quiet on a session it loaded before its replay counts as over. */
export const REPLAY_QUIET_MS = 150;
/** The longest a load waits for its replay to end. */
const REPLAY_MAX_MS = 5000;
/**
 * How long Claude Code may take to exit once its session is closed, writing the session's running totals as it goes:
 * Claude's SDK ends its input, waits 2 s, and ends it then — 5 s after that on Windows.
 */
const CLOSE_SAVES_MS = 7000;
/** The services the agent asks of its client that a turn judges (`permitLocal`): one asked between turns draws a turn. */
const JUDGED_SERVICES = new Set(["fs/read_text_file", "fs/write_text_file", "terminal/create"]);
/** How many of the background tasks that ended a cycle of the agent's own names (the newest). */
const OWN_TASKS = 20;
/** A task's statuses that are over (the SDK's `task_updated`): it is no longer running. */
const TASK_OVER = new Set(["completed", "failed", "killed"]);
/**
 * How long a task whose status said it ended is owed its end (`task_notification`), which comes after it in another
 * write — the end Claude's own cycle answers: past it, no end is coming.
 */
const TASK_NOTICE_MS = 10_000;
/**
 * A task Claude runs beside its work, while it runs (its SDK's `task_started`, HarnessV3-FailurePoints §5.1 item 2): a
 * sub-agent, a shell, a workflow — `kind` as the SDK names it (`local_agent`, `local_bash`…); `call` the tool call that
 * started it; `tokens`, `tools`, `lastTool` and `summary` from its progress, null before any; `stop` where Filament can
 * stop it alone (HarnessV4_Tasks E6: a sub-agent whose session its agent lets Filament cancel).
 * @typedef {{ id: string, kind: string, description: string, background: boolean, call: string | null,
 *   subagent: string | null, since: number, tokens: number | null, tools: number | null, lastTool: string | null,
 *   summary: string | null, stop?: boolean }} AgentTask
 */
/**
 * A coding agent's tasks that are agents at work, by the kinds Claude's SDK names (`local_agent`, `local_workflow`,
 * `remote_agent`): a stop kills the agent's process and its work with it, so an idle-only stop waits for them, and a
 * worktree they work in is not removed under them (HarnessV4_Git_Plan GW-D39). A shell (`local_bash`) is not counted:
 * it may serve for ever (a dev server), as Filament's own background shells may.
 */
export const AGENT_WORK = new Set(["local_agent", "local_workflow", "remote_agent"]);
/**
 * The longest a session opened just now is waited on for its commands, where the person's first words in it name one
 * and Filament has not yet seen whether its agent says any (`#saysCommands`): the agent publishes them a moment after
 * the session opens, once it has asked its CLI for them.
 */
const COMMANDS_WAIT_MS = 5000;
/** The variable that names Claude Code one model beyond those it lists (`#customModel`). */
const CUSTOM_MODEL_VAR = "ANTHROPIC_CUSTOM_MODEL_OPTION";
/** What a model from an account's API key says of itself in a picker, where an agent's own description would be. */
const KEYED_SAYS = "Anthropic lists it for this account's API key; Claude Code does not list it itself";
/**
 * The folders a session was opened with (`additionalDirectories`, HarnessV4_Overnight_Plan OV-D23), for a fork of it,
 * which opens with the same.
 * @param {any} opened
 */
const dirsOf = (opened) => {
  const dirs = opened?.sessionMeta?.additionalDirectories;
  return Array.isArray(dirs) && dirs.length ? { additionalDirectories: dirs } : {};
};
/**
 * Whether a session was opened with Filament's hooks folder for Antigravity (agy-hooks.js) among its folders.
 * @param {any} opened  the conversation's `opened` @param {string | null} folder
 */
const hooksHeld = (opened, folder) => !!folder && Array.isArray(opened?.sessionMeta?.additionalDirectories) && opened.sessionMeta.additionalDirectories.includes(folder);
/**
 * Whether a session was opened with Filament's plugin before Grok Build's calls (grok-ask.js) among its plugins.
 * @param {any} opened  the conversation's `opened` @param {string | null} folder
 */
const asksHeld = (opened, folder) => !!folder && Array.isArray(opened?.sessionMeta?._meta?.pluginDirs) && opened.sessionMeta._meta.pluginDirs.includes(folder);
/**
 * The hooks folder of Filament's a session was opened with, among its folders: one directly under `root` (the
 * bridge's `hooksDir`), or null.
 * @param {any} opened  the conversation's `opened` @param {string | null} root
 * @returns {string | null}
 */
const hooksFolderOf = (opened, root) => {
  const dirs = opened?.sessionMeta?.additionalDirectories;
  return (root && Array.isArray(dirs) && dirs.find((d) => typeof d === "string" && dirname(d) === join(root))) || null;
};
/**
 * How long the plan's usage, read last (Claude's `/usage`, Antigravity's `agy usage`: `#askUsage`), stands before
 * it is asked for again: at a turn's end, and while a turn runs (`#usageWhile`).
 */
const USAGE_EVERY_MS = 10 * 60_000;
/**
 * How long an ask that read nothing stands before the next: a usage service that didn't answer is asked again soon,
 * and not at every turn.
 */
const USAGE_RETRY_MS = 2 * 60_000;
/** The longest a `/usage` ask takes, its throwaway agent's start included: the agent is let go of then. */
const USAGE_WAIT_MS = 30_000;
/** The longest a throwaway agent's word on who it runs as is waited for: Claude's adapter says it as it starts. */
const USAGE_WHO_MS = 8000;
/** The longest the agent's mode is waited for once its plan is under way (`#modeMoved`): its note holds the request
 *  that read the turn until then (`sayer`), and an agent that never answers would hold it for the process's life. */
const MODE_BACK_MS = 30_000;
/**
 * How long a fork that weighs the person's note (k16) is waited for once told to stop: an agent that never answers its
 * cancel holds it, and the agent's process with it, no longer — it is let go of unanswered.
 */
const FORK_STOP_MS = 15_000;
/** What a session says only once its model has answered (`#mustHear`): its words, its thinking, its plan, a call. */
const MODEL_SAID = new Set(["agent_message_chunk", "agent_thought_chunk", "plan", "tool_call", "tool_call_update"]);
/** What the session settings' notes say of its mode (configure.js), for a fork not in the one it was to be put in. @param {string[]} notes */
const modeSaid = (notes) => notes.findLast((n) => n.startsWith("acp: mode ")) || "its mode was not set";
/** Why a fork that only reads was stopped (`#mustHear`). @param {any} upstream */
const unheardFork = (upstream) => `${agentTitle(upstream)}'s fork was stopped as it answered: none of the hooks that keep it to reading had reached Filament`;
/** What a `/usage` session asks of Claude's adapter: the raw message that carries the report, and no transcript kept. */
const usageSession = (/** @type {Record<string, string>} */ env) => ({
  claudeCode: { emitRawSDKMessages: [{ type: "assistant" }], options: { persistSession: false, ...(Object.keys(env).length ? { env } : {}) } },
});
/**
 * What Check now says of a reading of a plan (`AccountCheck`'s `said`), by its reader: the plan as it was, an answer
 * without it (Claude Code's while its usage service doesn't answer), an ask that failed; for Antigravity's, too, no
 * Google sign-in its report found, an account added beside its main one, which agy reports nothing of, and an agy too
 * old to report it — each of which its card says too (`noWindows`).
 */
const USAGE_SAID = Object.freeze({
  claude: Object.freeze({
    same: "Checked just now: Claude's plan is as it was.",
    empty: "Claude didn't give its plan's usage just now: its usage service didn't answer. It's asked again at a turn's end.",
    /** @param {string} why */
    failed: (why) => `Couldn't read Claude's plan's usage: ${why}.`,
  }),
  agy: Object.freeze({
    same: "Checked just now: Antigravity's plan is as it was.",
    empty: "Antigravity named no quota for its plan just now. It's asked again at a turn's end.",
    /** @param {string} why */
    failed: (why) => `Couldn't read Antigravity's plan's quota: ${why}.`,
    none: "Antigravity's own report found no Google sign-in to read its plan's quota for.",
    added: "Antigravity reports its plan's quota only for this computer's main Google sign-in, so an account added beside it shows none.",
    /** @param {string} from */
    older: (from) => `Antigravity ${from} or later reports its plan's quota: Update on its card brings it.`,
  }),
  grok: Object.freeze({
    same: "Checked just now: Grok Build's plan is as it was.",
    empty: "Grok Build named no usage for its plan just now. It's asked again at a turn's end.",
    /** @param {string} why */
    failed: (why) => `Couldn't read Grok Build's plan's usage: ${why}.`,
    none: "Grok Build's own report found nobody signed in to read a plan's usage for.",
    /** @param {string} from */
    older: (from) => `Grok Build ${from} or later reports its plan's usage: Update on its card brings it.`,
    /** An account grok's report has no plan's usage for, by its status (core/agent-limits.js `grokUsage`). */
    noPlan: /** @type {Readonly<Record<import("../../../core/agent-limits.js").GrokNoPlan, string>>} */ (Object.freeze({
      managedByTeam: "Grok Build says your team manages its usage limits: it reports no plan's usage for this account.",
      apiKey: "Grok Build runs on an xAI API key here, which has no plan's limits: it is billed by the token.",
      modelEndpoint: "Grok Build runs on a model endpoint of your own here, which has no plan's limits.",
      selfMetered: "Grok Build's deployment meters its own turns: it reports no plan's usage.",
      noBillingData: "Grok Build has no billing data for this account yet.",
    })),
  }),
});
/** Where the word on an Antigravity account came from: agy's own report of its plan's quota. */
const AGY_USAGE = "agy usage";
/** Where the word on a Grok Build account's plan came from: grok's own report of its usage. */
const GROK_USAGE = "grok usage";
/**
 * What a reading of a plan came to (`#askUsage`): whether there was a plan to read, its windows and extra usage and
 * where they came from, whether they are its whole set (`whole`) and bound every model the agent runs between them
 * (`everyModel`, Antigravity's families), the plan's name where the report names it and no login (`name`, Grok
 * Build's), and a word for Check now where nothing was read — one that stands as a reading does (`standing`: nothing
 * changes it before the sign-in does, or the program's version).
 * @typedef {{ plan: boolean, windows?: import("../../../core/agent-limits.js").PlanWindow[], extra?: any, source?: string,
 *   said?: string | null, standing?: boolean, whole?: boolean, everyModel?: boolean, name?: string | null }} PlanRead
 */
/**
 * A check that had nothing to read or say: the agent's own word on who it runs as says it all.
 * @type {import("../../../core/ports.js").AccountCheck}
 */
const NOTHING_ASKED = Object.freeze({ read: false, said: null });
/** What a reading of the plan is compared by, to say it was as it was: its windows and its extra usage. @param {any} a */
const usageKey = (a) => JSON.stringify([a?.windows ?? [], a?.extra ?? null]);
/**
 * A prompt's failure in which the agent says its session is gone from it: its process ended under the session —
 * Claude's adapter then lets the session go, or keeps it ended, and asks for a new one — or it holds no session of
 * that id. The agent's own words, at the start of the failure: the same words further on are another's (an MCP
 * server's, in the details). The chat's next turn opens the session again from what the agent saved (`#establish`).
 */
const SESSION_LOST = /^(?:Internal error:\s*)?(?:session not found|no such session|the claude agent (?:process exited unexpectedly|session has ended))/i;
/**
 * The modes a session writes Filament's summary in (HarnessV3-ACP AC5-4), the first the agent offers, where no hook of
 * Filament's keeps it to reading (a fork with one writes in the mode in which its agent asks, `#summarize`): one that
 * changes nothing — Cursor's ask, Claude's plan — else the one in which it asks before it acts, where Filament refuses it all.
 */
const READ_ONLY_MODES = ["ask", "plan", "default"];
/** @param {{ availableModes?: string[] }} c */
const readOnlyMode = (c) => READ_ONLY_MODES.find((m) => c.availableModes?.includes(m)) || null;

/**
 * A background task that ended, as Claude's SDK says it (`task_notification`).
 * @typedef {{ id: string, status: string, summary: string }} OwnTask
 */
/**
 * A piece of what a session said while no turn read it (HarnessV3-ACP AC3-9): how the turn that takes it reads it, and
 * whether it begins a model cycle of the main thread (`starts`), ends one (`ends`), or is work a cycle of the agent's
 * own draws (`draws`).
 * @typedef {{ read: (reader: any) => void, starts: boolean, ends: boolean, draws: boolean }} HeldPiece
 */
/**
 * What the bridge says when a cycle of the agent's own wants a turn (AC3-9): the session, the harness chat it shows in
 * and the model its turns there ran on, and the background tasks that ended which the cycle reads.
 * @typedef {{ upstreamId: string, sessionId: string, chain: string, model: string, tasks: OwnTask[] }} OwnCycle
 */
/**
 * A call Claude Code's hook before it had the session's switch judge (`#preToolAnswer`), kept for the agent's own ask:
 * the judgement, how to take its card down, and the wait for that ask once the hook handed the card over (`grace`).
 * @typedef {{ judging: ReturnType<TurnBridge["judged"]>, withdraw: () => void, grace?: NodeJS.Timeout }} PreJudged
 */
/**
 * Where Filament's own tools stand while a turn runs, with what app/acp-turn.js gives beyond the turn bridge's `ToolsAt`.
 * @typedef {import("../turn-bridge.js").ToolsAt & { run?: string, launch?: string, thread?: boolean, flow?: boolean,
 *   browser?: boolean, skills?: boolean, ask?: boolean, agentsChat?: boolean, instructionsOff?: boolean, instructionsOffNext?: boolean, trailer?: boolean, off?: string[],
 *   ownPlugins?: import("../../../core/plugins.js").OwnPlugins, commandEnv?: Record<string, string>, tell?: (text: string) => void }} ToolsAtGiven
 */
/**
 * A turn as the bridge holds it: its record's notes kept on it (`#runTurn`), and its `toolsAt` as given.
 * @typedef {LiveTurn & { notes?: string[], structured?: import("../../../core/notes.js").Positioned[], toolsAt: ToolsAtGiven | null }} BridgeTurn
 */
/**
 * What a turn produced (`#runTurn`, `#listenTurn`), which its reader fills as the session's updates come (updates.js).
 * @typedef {{ tools: any[], stopReason: string | null, sessionId: string, reused: boolean, seeded: boolean, resumed: boolean, cwd: string,
 *   notes: string[], structured: import("../../../core/notes.js").Positioned[], bridge: string | null, steering: boolean,
 *   opensEnvelopes?: boolean, ownTools?: boolean, given?: import("../context.js").GivenRecord, point?: { at: number | null, line: number | null, step?: boolean },
 *   agentModel?: string | null, account?: any, planBack?: boolean, keptEnd?: "declined" | "refused" | "stopped", usage?: any,
 *   modelUsage?: any[] | null, context?: any, modelWindow?: number | null, title?: string | null }} TurnOut
 */
/**
 * How long a card Claude Code's hook before a call handed over waits for Claude's own ask to claim it, in ms: the hook
 * ran out or was hung up, and Claude asks at once where its own settings ask — where they run the call or refuse it,
 * no ask comes, and the card goes.
 */
const HANDED_CLAIM_MS = 10_000;
/** What an agent's model reads of a call its hook brought after its turn ended — its Stop, a fault — unjudged (Antigravity's, Grok Build's). */
const TURN_ENDED = "Not run: the turn ended before this call was judged.";
/**
 * A request of Filament's own Antigravity has no method for, answered after all it wrote before (`#readUp`), and how
 * long its answer is waited for, in ms: it answers at once.
 */
const READ_UP = "_filament/read_up";
const READ_UP_MS = 2000;
/**
 * The most bytes of Filament's words one answer of Antigravity's hook before a model call, and of its Stop, carries
 * whole (turn-bridge.js `HookMost`): none it was seen to cut — 40,000 characters reached its model whole (the probe's
 * `hooks.injectMost`, `hooks.stopReasonMost`).
 */
const AGY_HOOK_MOST = Object.freeze({ PostToolUse: null, Stop: null });
/** The way into a running prompt of an agent that has none (the steer's `none`): it takes no words. */
const noWayIn = () => Promise.resolve(/** @type {const} */ (false));

/**
 * Whether an update is work a turn draws (AC3-9): words or a thought that say something, a call, a plan — the agent's
 * own, not a sub-agent's call its adapter reports on the parent's session (`parentToolUseId`).
 * @param {any} u
 */
function drawsWork(u) {
  if (u?._meta?.claudeCode?.parentToolUseId) return false;
  const k = u?.sessionUpdate;
  if (k === "agent_message_chunk" || k === "agent_thought_chunk") return u.content?.type === "text" && !!u.content.text;
  return k === "tool_call" || k === "plan";
}

/**
 * A prompt a turn let go of while the agent's own background commands held it open (`release` in `#runTurn`), kept on
 * the conversation (`held`) for as long as anything of it is owed, then gone (bridge `#heldDone`), and with the session
 * (`#forgetBetween`): its process ended, the chat let go of the session or lost it — the commands end with it (the
 * probe's `turn.bgOutlivesClose`). Runtime alone: the sessions file keeps none of it.
 * `answer`: the answer of the newest such prompt, settled as it came (`ok` false for one that failed), owed to the turn
 * of the agent's own that goes on in it (`#listenTurn`) — null once a turn took it, a prompt of the chat's took the
 * session over (the probe's `turn.bgTakenOver`: its end is that turn's), or it came with nothing of the agent's own to
 * show. `open`: how many such prompts are still open at the agent. `calls`: the calls still running that a turn let go
 * of, by id → its words; `ended`: those that ended since with no turn reading the session, which the agent's own turn
 * names (`#askOwn`).
 * @typedef {{ answer: Promise<{ ok: true, value: any } | { ok: false, error: unknown }> | null, open: number,
 *   calls: Map<string, string>, ended: OwnTask[] }} HeldPrompt
 */

/**
 * How a cycle the agent went on with in a prompt a turn let go of ends (`#listenTurn`, `HeldPrompt`): with that prompt's
 * answer, its failure, or the turn's stop.
 * @param {NonNullable<HeldPrompt["answer"]>} answer @param {AbortSignal | null} signal
 * @returns {Promise<{ how: "answered", value: any } | { how: "failed", error: unknown } | { how: "stopped" }>}
 */
function heldEnd(answer, signal) {
  if (signal?.aborted) return Promise.resolve({ how: "stopped" });
  return new Promise((resolve) => {
    const stop = () => resolve({ how: "stopped" });
    signal?.addEventListener("abort", stop, { once: true });
    void answer.then((a) => {
      signal?.removeEventListener("abort", stop);
      resolve(a.ok ? { how: "answered", value: a.value } : { how: "failed", error: a.error });
    });
  });
}

/**
 * What a plan the agent proposes through a permission request says (HarnessV3-ACP AC3-3): the words the agent put with
 * its call. The session's switch answers every other permission in a harness session (AC3-2).
 * @param {any} tc  the permission's tool call
 */
function planWords(tc) {
  return (Array.isArray(tc?.content) ? tc.content : [])
    .filter((c) => c?.type === "content" && c.content?.type === "text")
    .map((c) => String(c.content.text || ""))
    .join("\n");
}

// A planned worktree can be checked against the same list before its folder exists.
export function agentFolders(acp) {
  const rawAllow = (acp?.cwdAllowlist || [])
    .map((x) =>
      String(x)
        .trim()
        .replace(/[\\/]+$/, ""),
    )
    .filter(Boolean);
  // Only full folder paths count. A stray word here (someone typing the permissions value "allow-all" into the
  // allowlist) must not silently block every folder and park an auto-approving agent in the home directory.
  const badAllow = rawAllow.filter((x) => !isAbsolute(x)),
    allow = rawAllow.filter((x) => isAbsolute(x));
  const permitted = (p) =>
    !allow.length ||
    allow.some((a) => {
      const A = a.toLowerCase(),
        P = String(p).toLowerCase();
      return P === A || P.startsWith(A + "\\") || P.startsWith(A + "/");
    });
  return { permitted, badAllow, allow };
}

// Where should the agent work? Header hint > pattern found in the client's SYSTEM prompt > fixed default > home.
// User messages are not searched unless `cwdFromUserMessages` is on: an auto-approving agent must not be aimed at a
// folder by text that merely appeared in the conversation. An optional allowlist confines the result further.
export function determineCwd(acp, flat, hint) {
  const ok = (p) => {
    if (!p) return null;
    const s = String(p)
      .trim()
      .replace(/^["'`]|["'`.,;]+$/g, "");
    try {
      return s && existsSync(s) && statSync(s).isDirectory() ? s : null;
    } catch {
      return null;
    }
  };
  const { permitted, badAllow, allow } = agentFolders(acp);
  let found = null,
    source = null,
    blocked = null;
  const h = ok(hint);
  if (h) {
    found = h;
    source = "header";
  }
  if (!found && (acp?.cwdSource || "client") !== "fixed") {
    const pattern = acp?.cwdPattern || "Working directory:\\s*(.+)";
    let re;
    try {
      re = new RegExp(pattern, "i");
    } catch {
      re = /Working directory:\s*(.+)/i;
    }
    for (const m of flat) {
      if (m.role !== "system" && !(acp?.cwdFromUserMessages === true && m.role === "user")) continue;
      const mt = re.exec(m.text || "");
      const c = mt && ok(mt[1] || mt[0]);
      if (c) {
        found = c;
        source = m.role === "system" ? "system prompt" : "message";
        break;
      }
    }
  }
  if (found && !permitted(found)) {
    blocked = found;
    found = null;
  }
  const at = (cwd, where) => ({
    cwd,
    where,
    blocked,
    ignored: badAllow,
    source: cwdSourceText({ where, blocked, ignored: badAllow }),
  });
  if (found) return at(found, source);
  const d = ok(acp?.cwdDefault);
  if (d && permitted(d)) return at(d, "default");
  if (allow.length && ok(allow[0])) return at(ok(allow[0]), "first allowlisted folder");
  return at(homedir(), "home");
}

/**
 * A mode change an agent says as a line of its reply, as the mode update it is (the review of 11-10): Gemini CLI tells
 * its approval mode's change as reply text, `[MODE_UPDATE] <mode>`, which drew in the person's reply. Any other update
 * as it came.
 * @param {any} params  a `session/update`'s
 */
export function modeSaidAsText(params) {
  const u = params?.update;
  if (u?.sessionUpdate !== "agent_message_chunk" || u.content?.type !== "text") return params;
  const m = /^\[MODE_UPDATE\] (\S+)\s*$/.exec(String(u.content.text || ""));
  return m ? { ...params, update: { sessionUpdate: "current_mode_update", currentModeId: m[1] } } : params;
}

/**
 * An image the client gave by its address, as an ACP block: a link to it (the review of 11-10). ACP's image block
 * requires its data, and an agent that checks — Gemini CLI — refused the whole prompt for one with an address alone;
 * every agent takes a resource link.
 * @param {string} uri
 */
const imageLink = (uri) => ({ type: "resource_link", uri, name: uri.split(/[?#]/)[0].split("/").filter(Boolean).pop() || "image" });

// Image parts of the newest user message, as ACP content blocks (Anthropic base64 blocks or OpenAI data: URLs).
/** @param {string} format @param {any} body @returns {{ type: string, mimeType?: string, data?: string, uri?: string, name?: string }[]} */
export function extractImages(format, body) {
  const msgs = body.messages || [];
  let last = null;
  for (let i = msgs.length - 1; i >= 0; i--)
    if (msgs[i]?.role === "user") {
      last = msgs[i];
      break;
    }
  if (!last || !Array.isArray(last.content)) return [];
  const out = [];
  for (const b of last.content) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "image" && b.source?.type === "base64" && b.source.data)
      out.push({ type: "image", mimeType: b.source.media_type || "image/png", data: b.source.data });
    else if (b.type === "image_url") {
      const m = /^data:([^;]+);base64,(.+)$/s.exec(b.image_url?.url || "");
      if (m) out.push({ type: "image", mimeType: m[1], data: m[2] });
      else if (b.image_url?.url) out.push(imageLink(b.image_url.url));
    }
  }
  return out;
}

// Everything attached to the LAST user message, shaped for the agent: images as ACP image blocks (when the agent
// accepts images), files as ACP embedded resources when the agent accepts `embeddedContext`, otherwise text files
// are inlined into the prompt and binary files are announced but dropped. Earlier turns already reached the agent.
export function extractAttachments(format, body, caps = {}) {
  const msgs = body.messages || [];
  let last = null;
  for (let i = msgs.length - 1; i >= 0; i--)
    if (msgs[i]?.role === "user") {
      last = msgs[i];
      break;
    }
  /** @type {{ blocks: any[], inlineText: string, notes: string[], structured: import("../../../core/notes.js").Positioned[] }} */
  const out = { blocks: [], inlineText: "", notes: [], structured: [] };
  if (!last || !Array.isArray(last.content)) return out;
  let images = 0,
    imgDropped = 0,
    files = 0,
    inlined = 0,
    dropped = 0,
    n = 0;
  const dataUri = (u) => /^data:([^;]+);base64,(.+)$/s.exec(u || "");
  /** @param {string | undefined} name @param {string} mime @param {{ blob?: string, text?: string, uri?: string }} f */
  const file = (name, mime, { blob, text, uri }) => {
    n++;
    const nm =
      name ||
      `attachment-${n}${mime === "application/pdf" ? ".pdf" : mime?.startsWith("text/") ? ".txt" : ""}`;
    if (caps.embeddedContext) {
      out.blocks.push({
        type: "resource",
        resource: {
          uri: uri || `file:///${nm}`,
          mimeType: mime || "application/octet-stream",
          ...(text != null ? { text } : { blob }),
        },
      });
      files++;
    } else if (text != null) {
      out.inlineText += `\n\n--- Attached file: ${nm} ---\n${text}\n--- end of ${nm} ---`;
      inlined++;
    } else if (uri && !blob) {
      out.inlineText += `\n\n[Attached file: ${nm} at ${uri}]`;
      inlined++;
    } else {
      out.inlineText += `\n\n[The user attached a file "${nm}" (${mime || "binary"}) that this agent cannot receive; ask them to paste its contents or refer to it by path.]`;
      dropped++;
    }
  };
  for (const b of last.content) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "image" && b.source) {
      if (!caps.image) {
        imgDropped++;
        continue;
      }
      if (b.source.type === "base64" && b.source.data) {
        out.blocks.push({ type: "image", mimeType: b.source.media_type || "image/png", data: b.source.data });
        images++;
      } else if (b.source.type === "url" && b.source.url) {
        out.blocks.push(imageLink(b.source.url));
        images++;
      }
    } else if (b.type === "image_url") {
      if (!caps.image) {
        imgDropped++;
        continue;
      }
      const m = dataUri(b.image_url?.url);
      if (m) {
        out.blocks.push({ type: "image", mimeType: m[1], data: m[2] });
        images++;
      } else if (b.image_url?.url) {
        out.blocks.push(imageLink(b.image_url.url));
        images++;
      }
    } else if (b.type === "document" && b.source) {
      const sc = b.source;
      const mime = sc.media_type || (sc.type === "text" ? "text/plain" : "application/pdf");
      if (sc.type === "text") file(b.title, mime, { text: sc.data || "" });
      else if (sc.type === "base64") {
        const asText = mime.startsWith("text/") || /json|xml|csv|markdown|yaml/i.test(mime);
        file(
          b.title,
          mime,
          asText ? { text: Buffer.from(sc.data || "", "base64").toString("utf8") } : { blob: sc.data },
        );
      } else if (sc.type === "url") file(b.title, mime, { uri: sc.url });
      else if (sc.type === "content") file(b.title, "text/plain", { text: textOf(sc.content) });
    } else if (b.type === "file" && b.file) {
      const m = dataUri(b.file.file_data);
      const mime = m ? m[1] : "application/octet-stream";
      if (m) {
        const asText = mime.startsWith("text/") || /json|xml|csv|markdown|yaml/i.test(mime);
        file(
          b.file.filename,
          mime,
          asText ? { text: Buffer.from(m[2], "base64").toString("utf8") } : { blob: m[2] },
        );
      } else if (b.file.file_id) file(b.file.filename || b.file.file_id, mime, {});
    }
  }
  if (images) out.notes.push(`acp: ${images} image(s) attached`);
  if (imgDropped) pushNote(out.notes, out.structured, { kind: "images-dropped", count: imgDropped });
  if (files) out.notes.push(`acp: ${files} file(s) attached as embedded resources`);
  if (inlined)
    out.notes.push(`acp: ${inlined} file(s) inlined as text (agent does not accept embedded files)`);
  if (dropped) pushNote(out.notes, out.structured, { kind: "files-undelivered", count: dropped });
  return out;
}

// Find one of the agent's sessions by id, id prefix, or distinctive words from its title (case-insensitive).
export function findSession(sessions, query) {
  const q = String(query || "").trim();
  if (!q) return { found: null, candidates: [] };
  const byId =
    sessions.find((x) => x.sessionId === q) || sessions.find((x) => String(x.sessionId || "").startsWith(q));
  if (byId) return { found: byId, candidates: [byId] };
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const byTitle = sessions.filter((x) => {
    const t = String(x.title || "").toLowerCase();
    return words.every((w) => t.includes(w));
  });
  if (byTitle.length === 1) return { found: byTitle[0], candidates: byTitle };
  return { found: null, candidates: byTitle };
}

// ---------------------------------------------------------------------------------------------------
// The bridge: processes per (upstream, model), sessions per conversation
// ---------------------------------------------------------------------------------------------------
/**
 * Whether the agent takes the person's words queued while it works and says when it took them (HarnessV3-FailurePoints
 * §7.2): it declares prompt queueing, and Filament reads its raw messages, whose echo of the words says it. Qoder
 * declares queueing too, but says nothing of what it took.
 * @param {{ promptQueueing: boolean, rawMessages: boolean }} profile
 */
const queuesWords = (profile) => profile.promptQueueing && profile.rawMessages;
/**
 * How long words that take an agent's turn over wait after a call starts for the question it may ask before the call
 * (agy sends it a moment after it announced the call, read live on 1.5.14): one sent while its question waits it
 * refuses.
 */
const ASK_SETTLE_MS = 60;
/**
 * How long after agy refused such words its question may still come, the refusal's cause (it chose to ask a moment
 * before it says so): words refused with none come by then were refused for something else, and are not sent again.
 */
const ASK_COMES_MS = 1000;
/**
 * The most prompts that carry one turn on past calls kept from running, its model told none of Filament's words for
 * them (`refusedPrompt`): each reason goes once a turn already, and this bounds reasons that differ at every call.
 */
const REFUSALS_CARRIED = 3;
/** How an ask kept its call from running, strictest first: the person's no, a refusal, a question nobody answered. */
const KEPT_ENDS = /** @type {const} */ (["declined", "refused", "stopped"]);
/**
 * The stricter of two ways asks kept their calls (`KEPT_ENDS`): what ended a turn at whichever of them it ended at.
 * @param {"declined" | "refused" | "stopped" | null} was @param {"declined" | "refused" | "stopped"} now
 */
const strictestKept = (was, now) => (was && KEPT_ENDS.indexOf(was) <= KEPT_ENDS.indexOf(now) ? was : now);
/**
 * Whether the person's objection waits for an agent's next ask (`#askRuled`, the steer's `vetoes`), where its session
 * runs no hook of Filament's before its calls: in the mode in which it asks before it changes anything, or, offering no
 * modes, whenever it asks. One that asks before none of the calls after it hears it as its turn would end (acp-turn.js
 * `owed`, TE-02).
 * @param {{ availableModes?: string[], mode?: string | null }} conv
 */
const vetoesAtAsk = (conv) => {
  const asking = askingMode(conv);
  return asking ? conv.mode === asking : !conv.availableModes?.length;
};

/**
 * Where the agent's session makes room by itself, for a turn's result (HarnessV4_Tasks U3-2): the line it was opened
 * with (HarnessV4_Tasks A3) and the point that window gives Claude Code — the line, but 67,000 under it and 967,000 over
 * it. Nothing where the session was handed no line: the agent compacts at a point of its own, not drawn until known.
 * A chat's turn adds `step` where it makes room at the chat's line as it stands, at its next step (room-step.js): with
 * no point of its own, `{ at: null, line: null, step: true }`.
 * @param {{ line?: number | null }} conv
 * @returns {{ point?: { at: number, line: number } }}
 */
const pointOf = (conv) => (conv.line != null ? { point: { at: claudeCompactWindow(conv.line).at, line: conv.line } } : {});
/**
 * What an agent can do with a session it holds, as its process says: fork it, open one again (`session/resume` or
 * `/load`), and say how its own compaction went. Kept on the chat's record as the session opens (`opened.can`), for
 * the ways asked of it while no process holds it (HarnessV4_Tasks C33).
 * @param {any} proc @returns {{ fork: boolean, reopen: boolean, reportsCompaction: boolean }}
 */
const sessionCan = (proc) => {
  const p = readProfile(proc.initResult);
  return { fork: !!p.sessions.fork, reopen: !!(p.sessions.resume || p.sessions.load), reportsCompaction: !!p.reportsCompaction };
};
/**
 * A reader of a session's `session/update` stream (updates.js `createUpdateReader`): where the agent says its own
 * compactions, a fall in what it holds is none (`reports`, the lead's X14a). Every reader of the bridge's is made here.
 * @param {any} proc  the process that holds the session, if any
 * @param {any} o  the reader's options but `reports`
 */
const readerFor = (proc, o) => createUpdateReader({ ...o, reports: !!proc && sessionCan(proc).reportsCompaction });
/**
 * What a session first read of its tools, where its agent keeps that (core/tools-read.js): as its record keeps it; none
 * of Filament's where it opened with no server of Filament's; else not known (null), as a session opened before
 * Filament kept what it read, until the person's Send as it is takes it on with the tools as they stood then.
 * @param {any} conv @returns {import("../../../core/tools-read.js").ToolsRead | null}
 */
const firstRead = (conv) => {
  if (!conv) return null;
  if (conv.toolsRead) return conv.toolsRead;
  return conv.opened && !(conv.opened.mcpServers || []).some((/** @type {any} */ s) => ownAddress(s) !== null) ? {} : null;
};

/**
 * The agent's own commands among the person's words sent while it works (`/compact`), by its session's word: one is
 * held for the turn's end, to go as typed as the next message — taken into the running turn, Claude ran it there, and
 * the turn ended without the answer its prompt asked for. Words shaped like a command, sent before the agent said its
 * commands, wait for its word: the promise the session's `available_commands_update` keeps, or its first answer
 * without them (`answered`: it has none to say yet), whichever comes first (`SessionMap.absorbUpdate`,
 * HarnessV3-FailurePoints, the early-command race).
 * @param {{ commands?: any, answered?: boolean, commandsSaid?: { promise: Promise<void>, resolve: () => void } }} conv
 * @returns {import("../turn-bridge.js").AgentCommands}
 */
export const ownCommands = (conv) => ({
  holds: (text) => (isAgentCommand(text, conv.commands) ? String(text).trim().split(/\s/)[0] : null),
  unsure: (text) => {
    if (Array.isArray(conv.commands) || conv.answered || !commandNameOf(text)) return null;
    if (!conv.commandsSaid) {
      /** @type {() => void} */
      let resolve = () => {};
      const promise = new Promise((r) => (resolve = () => r(undefined)));
      conv.commandsSaid = { promise, resolve };
    }
    return conv.commandsSaid.promise;
  },
});

/**
 * The model that answered a turn, as its agent says it (the turn's `agentModel`): the one Claude's own messages name
 * (`mainModel`), else the counted model that read the most (`mainCounted`). The session keeps it with the model it was
 * set to then (`conv.answered`), and a turn that names none — a command of the agent's, one that ended before a
 * message, one that has not begun — is answered by it while the session's model stands. An agent whose turns name
 * none: the model its model option states (`modelConfig`: its answer to a set, an offer it restated). Null where it
 * says none.
 * @param {{ mainModel?: () => string } | null} reader @param {any} out @param {any} conv
 */
function answeringModel(reader, out, conv) {
  const named = reader?.mainModel?.() || mainCounted(out.modelUsage)?.model || null;
  if (named) conv.answered = { model: String(named), under: conv.modelId ?? null };
  if (conv.answered && conv.answered.under === (conv.modelId ?? null)) return conv.answered.model;
  return conv.modelConfig && conv.modelId ? String(conv.modelId) : null;
}

/** How many raw messages a session keeps (`acp.rawMessages`): the default 50, 0 for none. @param {any} acp */
const rawKept = (acp) => {
  const n = Number(acp?.rawMessages ?? 50);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 50;
};

/**
 * Whether a reading of a session's running totals by model fell below an earlier one for a model that one counted:
 * totals that did not go on from it.
 * @param {Record<string, { input: number, output: number, cacheRead: number, cacheWrite: number }>} reading
 * @param {Record<string, { input: number, output: number, cacheRead: number, cacheWrite: number }>} base
 */
function fellBelow(reading, base) {
  for (const [model, b] of Object.entries(base)) {
    const t = reading[model];
    if (!t || t.input < b.input || t.output < b.output || t.cacheRead < b.cacheRead || t.cacheWrite < b.cacheWrite) return true;
  }
  return false;
}

/**
 * What a spend the session made between turns was, in the log's words: its tokens, and its cost at the API's prices
 * where its agent said one.
 * @param {any} spent  a turn's facts in the bridge's shape
 */
function spentWords(spent) {
  const u = spent?.usage || {};
  /** @param {unknown} x */
  const n = (x) => (Number(x) || 0).toLocaleString("en-US");
  const cost = typeof spent?.context?.cost === "number" ? `$${spent.context.cost} at the API's prices` : "its cost not known";
  return `${n(u.input)} input, ${n(u.output)} output, ${n(u.cacheRead)} cache-read and ${n(u.cacheWrite)} cache-write tokens, ${cost}`;
}

/**
 * What the session spent between turns (`from`, a turn's facts in the bridge's shape), added to what `into` spent: its
 * tokens and the models that counted them, and its run's cost where `into` has a figure of its own — where either's
 * share of the agent's running total is not known, neither's is (`costUnseen`). One with no figure of its own is
 * priced at the card with its tokens, these among them. → `into`.
 * @param {any} into @param {any} from
 */
function addSpent(into, from) {
  const both = turnUsage([], [
    { usage: into.usage ?? null, modelUsage: into.modelUsage ?? null },
    { usage: from.usage ?? null, modelUsage: from.modelUsage ?? null },
  ]);
  if (both.usage) into.usage = both.usage;
  if (both.modelUsage) into.modelUsage = both.modelUsage;
  if (typeof into.context?.cost !== "number") return into;
  if (typeof from.context?.cost === "number") into.context.cost = Math.round((into.context.cost + from.context.cost) * 1e6) / 1e6;
  else {
    into.context.cost = null;
    into.costUnseen = from.costUnseen || "what its agent spent between turns came with no figure of its own";
  }
  return into;
}

export class AcpBridge extends TurnBridge {
  /**
   * @param {{ log?: (...a: any[]) => void, stateFile?: string | null, profilesFile?: string | null, hooksDir?: string | null, taskNoticeMs?: number }} [o]
   *   `hooksDir`: where the folders of Filament's hooks for Antigravity go (agy-hooks.js), one a conversation — none
   *   without it; `taskNoticeMs`: a test's TASK_NOTICE_MS
   */
  constructor({ log = () => {}, stateFile = null, profilesFile = null, hooksDir = null, taskNoticeMs = TASK_NOTICE_MS } = {}) {
    super({ log });
    this.hooksDir = hooksDir;
    this.#noticeMs = taskNoticeMs;
    this.procs = new Map(); // key -> AcpProcess
    this.profiles = new ProfileStore({ file: profilesFile, log }); // upstream id -> what its agent declared, last read
    this.convs = new SessionMap({ stateFile, log }); // convKey -> { sessionId, procKey, cwd, turns, lastUsed, modelId, mode, idleMs }
    this.modelCache = new Map(); // upstream id -> { at, names, labels, caps?, keyed?, keyLabels?, keyNote? }: its own list, the levels it offered, and its key's (`#keyOffers`)
    this.stateFile = stateFile; // conversations survive a restart; the agent reopens their sessions
    this.permissionLog = []; // last 200 permission decisions, for the UI
    this.pendingMcp = new Map(); // MCP token -> { cwd, upstream, at } while the agent is still opening the session (Claude Code connects to the toolset during session/new)
    /** @type {Map<string, Set<string>>} MCP token -> the tools Filament's server listed at its address: Filament's own hand (`loopCalls`) */
    this.ownListed = new Map();
    /**
     * A session's split of its agent's budget for its servers' tools (http/mcp.js `splitFor`, s6 g-agy), made as it opens,
     * at its MCP token: the server sets it. @type {(token: string) => Promise<import("../../../core/ports.js").ToolSplit | null>}
     */
    this.toolSplitFor = async () => null;
    /**
     * What a session reads of its tools as it stands, at its MCP token (http/mcp.js `readFor`), `chain` the chat it serves
     * where its address no longer names one: the server sets it.
     * @type {(token: string, o?: { chain?: string | null }) => Promise<{ read: import("../../../core/tools-read.js").ToolsRead, unknown: string[] } | null>}
     */
    this.toolsReadFor = async () => null;
    /**
     * What Filament's door reaches that the session's list does not hold, in words for its context (http/mcp.js
     * `doorWords`, s6 g-door): the server sets it. `at`: the session as the turn that reads them holds it, where that
     * turn has not taken it yet.
     * @type {(door: import("../../../core/ports.js").McpDoor | null | undefined, token?: string | null, at?: import("../../../core/ports.js").McpContext | null) => Promise<string | null>}
     */
    this.toolDoorFor = async () => null;
    this.accounts = new Map(); // upstream id -> { identity, windows, extra, at }: the account its agent last said (AC3-6)
    this.usageEveryMs = USAGE_EVERY_MS; // how long the plan's usage, read last, stands before `/usage` is asked again
    this.usageRetryMs = USAGE_RETRY_MS; // how long an ask that read nothing stands before the next
    this.usageWaitMs = USAGE_WAIT_MS; // the longest a `/usage` ask waits for its answer
    this.usageWhoMs = USAGE_WHO_MS; // the longest a `/usage` ask's throwaway agent's word on who it runs as is waited for
    /**
     * Antigravity's report of its plan's quota (agy-usage.js), which runs agy's `usage --json` from a name of its own
     * (`#agyUsage`); the server makes it, with Filament's installs and Google's release feed. Without it, no plan of
     * Antigravity's is read.
     * @type {import("../agy-usage.js").AgyUsageReader | null}
     */
    this.agyUsage = null;
    /**
     * Grok Build's report of its plan's usage (grok-usage.js), which runs grok's `usage --json` (`#grokUsage`); the
     * server makes it. Without it, no plan of Grok Build's is read.
     * @type {import("../grok-usage.js").GrokUsageReader | null}
     */
    this.grokUsage = null;
    this.keyModelsMs = KEY_MODELS_MS; // the longest Anthropic's Models API is waited on for what an account's key can use
    this.commandsWaitMs = COMMANDS_WAIT_MS; // the longest a session opened just now is waited on for its commands
    this.processesWaitMs = LIST_WAIT_MS; // the longest a stopped turn waits on each read of the system's process table (`left-running.js`)
    this.publishes = new Set(); // `<upstream id>\n<way>`: an agent seen to say its commands as a session opens so (`#saysCommands`)
    /**
     * A cycle the agent began by itself on a harness chat's session wants a turn (HarnessV3-ACP AC3-9; the server's
     * hook). Without it, what the session says meanwhile waits for the chat's next turn.
     * @type {((cycle: OwnCycle) => void) | null}
     */
    this.onOwnCycle = null;
    /**
     * A harness chat's session's running tasks changed (HarnessV3-FailurePoints §5.1 item 2; the server's hook): the
     * whole list, empty once none runs, and the upstream whose session runs them (null where none says). Without it,
     * nobody hears them.
     * @type {((said: { chain: string, sessionId: string, upstream: string | null, tasks: AgentTask[] }) => void) | null}
     */
    this.onTasks = null;
    /**
     * What a harness chat kept of its sessions' spend between turns, which no turn showed, left as the chat is let go
     * of unused past its keep limit (`#settleLeft`; the server's hook): booked on the chat's own record where it can
     * be, → whether it was. Without it, or where it was not, the log names what went.
     * @type {((left: { chain: string, facts: any, why: string }) => boolean) | null}
     */
    this.onSpentLeft = null;
    /**
     * The models an account's API key offers beyond its agent's own list, as the server keeps them across restarts
     * (the server's hook, app/models.js `keyedFor`): read where this bridge has not listed the account's models
     * itself (`#keyedOf`). Without it, a bridge started afresh knows none until its first listing.
     * @type {((upstreamId: string) => { names: string[], labels?: Record<string, import("../../../core/ports.js").ModelLabel> } | null) | null}
     */
    this.keyedOf = null;
    /**
     * Where Filament is reached (the server's hook, its `ownPlaces`): every port it listens on, this machine's names and
     * addresses, where Tailscale serves it. Claude Code's model calls that go there ask Filament to add nothing, and no
     * other does (toolset.js `filamentsDoor`). Without it, only a turn's own address of Filament's server is known.
     * @type {(() => { ports: number[], names: string[], origins: string[] }) | null}
     */
    this.ownPlaces = null;
    /**
     * The names an account's agent listed itself when it was last asked, as the server keeps them across restarts
     * (the server's hook, app/models.js `ownNames`): read where this bridge has not listed the account's models
     * itself (`#customModel`). Without it, a bridge started afresh takes every typed name for one its agent does not
     * list until its first listing.
     * @type {((upstreamId: string) => string[] | null) | null}
     */
    this.listedOf = null;
    /** Agent lifecycle as durable operations (the server's hook). @type {((title: string, opts?: any) => void) | null} */
    this.onOp = null;
    /** The archive's version of a chat, for seeding a new session (the server's hook; null without memory). @type {((args: any, opts: any) => any) | null} */
    this.archivedTranscript = null;
    /** What each agent offers, by upstream, for ten minutes (`offer`). @type {Map<string, { at: number, value: any }> | undefined} */
    this.offerCache = undefined;
    this.convs.load();
    this.timer = setInterval(() => this.sweep(), 60000);
    this.timer.unref?.();
  }

  status() {
    const now = Date.now();
    return {
      permissions: this.permissionLog.slice(-50).reverse(),
      processes: [...this.procs.values()].map((p) => ({
        key: p.key,
        command: p.spec.resolved,
        args: p.spec.args.slice(-4),
        pid: p.child?.pid,
        startedAt: p.startedAt,
        idleMs: now - p.lastUsed,
        exited: p.exited,
        stderr: p.stderr.slice(-8).map((l) => String(l).trim().slice(0, 300)),
      })),
      // The bridge mode is joined in from the conversation's live turn, because what is IN FORCE is a property of a
      // turn (it depends on whether the agent honoured `disableBuiltInTools` and on what tools the client declared),
      // not of the stored conversation. Both the effective and the configured value are reported: showing only the
      // configured one would claim a `native` guarantee the turn may not have got.
      // The bridge mode IN FORCE on this conversation's last turn, plus the configured one and — when they differ —
      // the note that says why. Showing only the configured value would claim a guarantee the turn did not get:
      // `native` needs an agent that can switch its built-in tools off, and on any other agent it behaves as `full`.
      conversations: [...this.convs.entries()].map(([key, c]) => {
        const t = c.sessionId ? this.turns.get(c.sessionId) : null;
        // Matched against the notes the bridge actually writes (see the `native`/`fullBridge` branch below): the
        // two cases where what the turn got is not what the upstream asked for. Spelling either one wrong here is
        // silent — the column just stops explaining itself — so both are pinned by a test.
        const divergence = (/** @type {BridgeTurn | null | undefined} */ (t)?.notes || []).find((n) =>
          /clientBridge native is only for|client bridge full \(client has no tools|no client tools: Filament's own hands|declares no HTTP MCP support/.test(
            String(n),
          ),
        );
        return {
          key,
          sessionId: c.sessionId,
          upstreamId: c.upstreamId,
          cwd: c.cwd,
          turns: c.turns,
          idleMs: now - c.lastUsed,
          modelId: c.modelId,
          mode: c.mode,
          title: c.title || null,
          commands: (c.commands || []).map((x) => (typeof x === "string" ? x : x.name)),
          raw: (c.raw || []).length,
          live: !!c.procKey && this.procs.has(c.procKey),
          bridge: t?.bridgeEffective || null,
          bridgeConfigured: t?.bridge || null,
          bridgeNote: divergence ? String(divergence).replace(/^acp:\s*/, "") : null,
          steering: !!c.steering,
          clientTools: t?.clientTools?.summary?.() || null,
        };
      }),
      turns: [...this.turns.values()].map((t) => t.describe()),
    };
  }
  // Agent lifecycle as durable operations, injected by the server as `bridge.onOp` — the same pattern as
  // `memory.onJobEvent`, so this module stays independent of the op log and keeps working when observability is off.
  // `/api/acp/status` is a snapshot with no history, so without these the Agents tab can only show what is true right
  // now, and "which agent asked for permission an hour ago, and what did Filament decide" has no answer anywhere.
  #op(title, opts) {
    try {
      this.onOp?.(title, opts);
    } catch {
      /* observability must never break an agent turn */
    }
  }
  /**
   * What Filament answered an agent about one of its calls, said in the log, the live permission log and the durable
   * operations: its own ask's answer (`permission`), and Claude Code's hook's before the call (`#preToolAnswer`).
   * @param {string} upstreamId @param {string} how  the policy or the switch that answered, in words
   * @param {any} call  the call as the agent announced it (ACP's `toolCall`) @param {string} decision
   */
  #permissionSaid(upstreamId, how, call, decision) {
    this.log("info", `[acp] permission (${how}) ${call?.title || call?.kind || ""} -> ${decision}`);
    this.permissionLog.push({ at: Date.now(), upstream: upstreamId, policy: how, title: call?.title || "", kind: call?.kind || "", decision });
    if (this.permissionLog.length > 200) this.permissionLog.shift();
    this.#op(`agent permission on ${upstreamId}: ${call?.kind || "action"} → ${decision}`, {
      // Durable, so content-free: the KIND and the DECISION, not the agent-supplied title. The title (a file path or a
      // whole command) stays in the in-RAM permissionLog, which is what the dashboard reads live; it does not persist here.
      sub: "permission",
      detail: { upstream: upstreamId, policy: how, kind: call?.kind || null, decision },
      ref: { upstreamId },
    });
  }
  // The session new/resume operation, shared by the three paths that can start or reopen one (a fresh session,
  // an auth retry, and a same-session reopen after a model switch or restart) so no path can silently skip the history.
  /** @param {any} upstream @param {string} method @param {string | null | undefined} sessionId @param {Record<string, any> | null} [extra] */
  #sessionOp(upstream, method, sessionId, extra = null) {
    const sid = sessionId || null;
    this.#op(
      `${method === "session/new" ? "started" : "resumed"} an agent session on ${upstream.id}${sid ? ` (${String(sid).slice(0, 12)})` : ""}`,
      {
        sub: method === "session/new" ? "new" : "resume",
        detail: { upstream: upstream.id, method, sessionId: sid, ...(extra || {}) },
        ref: { upstreamId: upstream.id, sessionId: sid },
      },
    );
  }
  #watchProc(p, key, upstreamId) {
    try {
      p.on?.("exit", (info) =>
        this.#op(
          `agent process ${key} exited (code ${info?.code ?? "?"}${info?.signal ? ", signal " + info.signal : ""})`,
          {
            sub: "exit",
            level: info?.code === 0 || info?.code == null ? "info" : "warn",
            // stderrLines, not the last line: an agent CLI writes paths and tracebacks to stderr, and this op is
            // durable. The server log already has the text; the operation records how much there was, never what it said.
            detail: {
              key,
              code: info?.code ?? null,
              signal: info?.signal || null,
              stderrLines: (p.stderr || []).length,
            },
            ref: { upstreamId },
          },
        ),
      );
    } catch {
      /* a process that cannot be watched is not a reason to fail the turn */
    }
    return p;
  }
  killProcess(key) {
    const p = this.procs.get(key);
    if (!p) return false;
    p.kill();
    this.procs.delete(key);
    this.#op(`agent process ${key} was killed from the console`, {
      sub: "kill",
      level: "warn",
      detail: { key },
      ref: { upstreamId: String(key).split("|")[0] },
    });
    return true;
  }
  /**
   * The raw messages a conversation's session kept (`acp.rawMessages`, AC1-7), oldest first; null for no such
   * conversation.
   * @param {string} key
   */
  rawOf(key) {
    const c = this.convs.get(key);
    return c ? c.raw || [] : null;
  }
  /**
   * A conversation let go of: its session closed where its agent closes one, what it held between turns with it, and the
   * sessions it kept from before its compactions (`before`, AC5-1), as a refused one's go — an undo has nothing to go
   * back to once the chat lets its session go. A fork its own compaction kept for Undo (`made`) is deleted through the
   * process that holds the conversation, while one does; else only what it held between turns goes. Its hooks folder
   * judges nothing more (`#quietHooks`).
   * @param {string} key
   */
  forgetConversation(key) {
    const c = this.convs.get(key);
    if (!this.convs.delete(key)) return false;
    this.convs.save();
    this.#quietHooks(key);
    this.#closeSession(c.procKey, c.sessionId);
    const proc = c.procKey ? this.procs.get(c.procKey) : null;
    if (!this.#sessionKept(c.sessionId)) this.#forgetBetween(c.sessionId, { proc, chat: c });
    for (let b = c.before; b; b = b.before) {
      if (!b.made || (proc && !proc.exited)) void this.#leave(b, proc);
      else this.#forgetBetween(b.sessionId);
    }
    return true;
  }
  // The handshake, and what the agent declared in it kept as its profile (HarnessV3-ACP AC0-1), with what drives saw:
  // a probe's wait for it bounded (`PROBE_WAIT_MS`), a turn's ended by its stop alone.
  /** @param {any} p @param {any} upstream @param {{ waitMs?: number, signal?: AbortSignal | null }} [o] */
  async #initialize(p, upstream, { waitMs = PROBE_WAIT_MS, signal = null } = {}) {
    const init = await p.initialize({ waitMs, signal });
    this.profiles.put(upstream.id, readProfile(init, confirmedOf(upstream)));
    return init;
  }
  /**
   * Let go of a session in the process that holds it (AC0-4): best effort, only where the agent declares `close`, and
   * never while another conversation still holds that session there, or an opener other than the caller's own (`by`)
   * is opening it there (`#opening`): that one goes on in it. Settled once the agent answered, or at once.
   * @param {string | null | undefined} procKey @param {string} sessionId @param {object | null} [by]
   */
  #closeSession(procKey, sessionId, by = null) {
    const p = procKey ? this.procs.get(procKey) : null;
    if (!p || p.exited || !sessionId || !readProfile(p.initResult).sessions.close) return Promise.resolve();
    for (const c of this.convs.values()) if (c.sessionId === sessionId && c.procKey === procKey) return Promise.resolve();
    for (const [opener, o] of this.#opening) if (opener !== by && !o.yielded && o.p.key === procKey && o.sid === sessionId) return Promise.resolve();
    const upstreamId = String(procKey).split("|")[0];
    return p.request("session/close", { sessionId }, 15000).then(
      () => {
        this.#savedAtClose(p, sessionId);
        this.#op(`closed an agent session on ${upstreamId} (${String(sessionId).slice(0, 12)})`, {
          sub: "close",
          detail: { upstream: upstreamId, method: "session/close", sessionId },
          ref: { upstreamId, sessionId },
        });
      },
      (e) => {
        this.#unsaved(sessionId);
        this.log("debug", `[acp] session/close ${String(sessionId).slice(0, 8)} failed: ${e.message}`);
      },
    );
  }
  /**
   * The sessions closed in each agent process, and when their close was answered: Claude Code goes on exiting after
   * it, writing their totals as it goes (`CLOSE_SAVES_MS`).
   * @type {WeakMap<object, Map<string, number>>}
   */
  #closedIn = new WeakMap();
  /**
   * A process that ends while Claude Code may still be exiting from a close it answered, ending it too: what that
   * close saved is not known.
   * @param {any} p
   */
  #closesCut(p) {
    const now = Date.now();
    for (const [sessionId, at] of this.#closedIn.get(p) || []) if (now - at < CLOSE_SAVES_MS) this.#unsaved(sessionId);
  }
  /**
   * What a session's transcript saved is not known — its close failed, or was cut short — to the conversations that
   * hold it in no process; and — opened again where it was open (`held`) — to those that hold it in one too.
   * @param {string} sessionId @param {{ held?: boolean }} [o]
   */
  #unsaved(sessionId, { held = false } = {}) {
    for (const c of this.convs.values()) if (c.sessionId === sessionId && (held || !c.procKey)) c.saved = null;
    this.convs.save();
  }
  /**
   * A session closed in its process: Claude's adapter ends its query, and Claude Code's process exits on its own,
   * writing the session's running totals into its transcript, where the query that resumes it goes on from them. A
   * conversation that holds it in no process knows what that transcript saved: the totals it had (`saved`), by model
   * and, where a figure of it is known in the process `p` held it in, its cost, the newest total said there; one that
   * holds it in another process, a query there going on from older ones, knows none.
   * @param {any} p @param {string} sessionId
   */
  #savedAtClose(p, sessionId) {
    let closed = this.#closedIn.get(p);
    if (!closed) this.#closedIn.set(p, (closed = new Map()));
    closed.set(sessionId, Date.now());
    const f = this.#figuresOf(p, sessionId);
    const cost = f.heard ?? f.from;
    for (const c of this.convs.values())
      if (c.sessionId === sessionId) c.saved = !c.procKey && !c.lost && c.usageSaid ? { usage: c.usageSaid, ...(cost != null ? { cost } : {}) } : null;
    this.convs.save();
  }
  /**
   * A chat's turn ended, however it ended: the chat is idle from now, and the map says so for a restart (the bug
   * report's H8: a failed turn left it idle from before the turn, so a sweep took the session a "continue" goes on in).
   * @param {any} conv
   */
  #used(conv) {
    conv.lastUsed = Date.now();
    this.convs.save();
  }
  /**
   * What the turn's own run cost, from the figure the agent said of its session (`out.context.cost`): Claude's adapter
   * says its query's running total — Claude Code's `total_cost_usd`, every model call since the session opened in its
   * process. The turn's is that total's growth since the figure the same total said last, a turn of any chat that
   * holds the session in `proc` (`#costSaid`, kept for the next turn); a figure below it is a total begun again (a
   * /clear, a new query): the turn's whole. What a query restarted in a fresh context had spent past that figure
   * before its restart joins it (`carried`). A session that opened again starts from what Claude Code saved before,
   * which Filament never sees (no figure kept): its turn's share is not known (`costUnseen`, why), until a figure of
   * that total has been said. A figure of nothing is none of that total: Claude's SDK says a crashed run's result may
   * carry zeroed values, and the total goes on from its last real figure, which stays the next turn's start.
   * @param {any} proc @param {string} sessionId @param {any} out
   */
  #ownCost(proc, sessionId, out) {
    const said = out.context?.cost;
    if (typeof said !== "number") return;
    if (said === 0) {
      out.context.cost = null;
      out.costUnseen = "it said its session had cost nothing, as a crashed run's result says it, and the session's total goes on from its last real figure";
      return;
    }
    const { from: before, carried, why } = this.#figuresOf(proc, sessionId);
    this.#countFrom(proc, sessionId, said);
    if (before == null || carried == null) {
      out.context.cost = null;
      out.costUnseen = why || "its session opened again in this agent process, where its running total goes on from what it saved before, out of Filament's sight";
    } else out.context.cost = Math.round((carried + (said < before ? said : said - before)) * 1e6) / 1e6;
  }
  /**
   * A prompt's answer, or a Force stop's end of the wait for it (`force`, HarnessV4_Tasks A5): the turn stops waiting
   * for an agent that does not end it, so the chat's queue and the session's lock are free. The session then holds a
   * prompt its agent has not ended (`unended`, a count) until the answer comes after all or the agent's process ends:
   * the chat's next turn lets such a session go (`#runTurn`), and what it says meanwhile is no one's (`#hold`). Never
   * kept across a restart (`kept`, sessions.js): the prompt ends with its process.
   * @param {Promise<any>} answer @param {AbortSignal | null} force @param {any} conv @param {any} upstream
   * @returns {Promise<any>}
   */
  #orLetGo(answer, force, conv, upstream) {
    if (!force) return answer;
    return new Promise((resolve, reject) => {
      const letGo = () => {
        conv.unended = (conv.unended || 0) + 1;
        const ended = () => void (conv.unended = Math.max(0, (conv.unended || 0) - 1));
        answer.then(ended, ended);
        reject(Object.assign(new Error(`Filament stopped waiting for ${agentTitle(upstream)} to end its turn (a Force stop)`), { letGo: true }));
      };
      if (force.aborted) return letGo();
      force.addEventListener("abort", letGo, { once: true });
      const settled = () => force.removeEventListener("abort", letGo);
      answer.then(
        (v) => (settled(), resolve(v)),
        (e) => (settled(), reject(e)),
      );
    });
  }
  /**
   * A prompt's answer, or the turn's let-go of it (`releasers`, `release` in `#runTurn`): answered as ended (`end_turn`)
   * while the agent holds it open on its own background commands, the session then holding it (`#letGoOf`) until its
   * answer comes after all. `answered`: the turn's count of its prompts out, told it is no longer out.
   * @param {Promise<any>} answer @param {any} conv @param {Set<() => void>} releasers @param {() => void} answered
   * @returns {Promise<any>}
   */
  #orReleased(answer, conv, releasers, answered) {
    return new Promise((resolve, reject) => {
      const free = () => {
        releasers.delete(free);
        answered();
        this.#letGoOf(conv, answer);
        resolve({ stopReason: "end_turn", released: true });
      };
      releasers.add(free);
      answer.then(
        (v) => releasers.delete(free) && resolve(v),
        (e) => releasers.delete(free) && reject(e),
      );
    });
  }
  /**
   * A call a turn let go of with its prompt (`HeldPrompt`'s `calls`) that the agent says ended: where no turn reads the
   * session, the task its own turn names (`ended`, `#askOwn`), as Claude's names the background task it answers; a turn
   * that reads it shows its end already. @param {string} sid @param {any} u
   */
  #heldTask(sid, u) {
    if (u.status !== "completed" && u.status !== "failed") return;
    const id = String(u.toolCallId || "");
    const read = this.#listeners.has(sid);
    for (const c of this.convs.values()) {
      const held = /** @type {HeldPrompt | undefined} */ (c.held);
      if (c.sessionId !== sid || !held?.calls.has(id)) continue;
      if (!read) held.ended.push({ id, status: String(u.status), summary: held.calls.get(id) || "" });
      held.calls.delete(id);
      this.#heldDone(c);
    }
  }
  /**
   * The conversation's `HeldPrompt`, made where it has none. @param {any} conv @returns {HeldPrompt}
   */
  #heldOf(conv) {
    return (conv.held ||= { answer: null, open: 0, calls: new Map(), ended: [] });
  }
  /**
   * A prompt a turn let go of (`#orReleased`), still open at the agent: the session holds it (`HeldPrompt`) until its
   * answer comes. Meanwhile the agent goes on in it by itself when its command ends (the probe's `turn.bgEndWakesModel`):
   * what it says draws a turn of its own (`#toTurn`), which ends with that answer (`#listenTurn`). The chat's next prompt
   * takes it over (`turn.bgTakenOver`), its answer then that turn's. What the agent says the prompt spent no turn of the
   * prompt's booked (the turn that let it go had not its answer): kept for the chat (`#unshown`), it is booked with the
   * chat's next turn, the agent's own turn first where it shows the rest of that prompt. Its answer settles before
   * that turn reads it: the agent's own turn ends on it (`heldEnd`) after this has kept it.
   * @param {any} conv @param {Promise<any>} answer
   */
  #letGoOf(conv, answer) {
    const held = this.#heldOf(conv);
    held.open++;
    const settled = answer.then(
      (value) => /** @type {const} */ ({ ok: true, value }),
      (error) => /** @type {const} */ ({ ok: false, error }),
    );
    held.answer = settled;
    void settled.then((a) => {
      held.open = Math.max(0, held.open - 1);
      if (a.ok && conv.chain) this.#keepHeldSpent(conv, a.value);
      // Nothing of the agent's own came with it to show (a turn read what it said, or nothing came): no turn ends on it.
      const h = this.#between.get(conv.sessionId);
      if (held.answer === settled && !h?.items.some((p) => p.draws)) held.answer = null;
      this.#heldDone(conv);
    });
  }
  /**
   * What the agent says a prompt a turn let go of spent, by its answer: kept for the chat as what it spent between turns
   * (`#unshown`), so the chat's next turn books it (`#bookUnshown`). @param {any} conv @param {any} answer
   */
  #keepHeldSpent(conv, answer) {
    const spent = turnUsage([answer], [], readProfile(this.procs.get(conv.procKey)?.initResult));
    if (!spent.usage) return;
    /** @type {any} */
    const facts = { usage: spent.usage, ...(spent.modelUsage ? { modelUsage: spent.modelUsage } : {}) };
    const before = this.#unshown.get(conv.chain);
    const kept = before ? addSpent(before, facts) : facts;
    // Said so where it is booked: a prompt's spend, not a cycle no turn showed (`ownCycle`, where one is kept beside it).
    if (before && !before.letGo) kept.ownCycle = true;
    kept.letGo = true;
    this.#unshown.set(conv.chain, kept);
    this.convs.save();
  }
  /** The conversation's `HeldPrompt` let go of once nothing of it is owed. @param {any} conv */
  #heldDone(conv) {
    const held = /** @type {HeldPrompt | undefined} */ (conv.held);
    if (held && !held.answer && !held.open && !held.calls.size && !held.ended.length) delete conv.held;
  }
  /**
   * A harness chat idle past its limit (`idleStep`, HarnessV4_Tasks C25): the process that holds its session open lets
   * go of it — closed where the agent closes one, unless another chat holds it there — and what the session held
   * between turns goes once no process holds it, as when a process exits, what it spent there kept for the chat's next
   * turn (`#forgetBetween`). The chat keeps the session, and its next message opens it again. Settled once the agent
   * answered the close, or at once.
   * @param {any} c
   */
  #rest(c) {
    const from = c.procKey;
    c.procKey = null;
    const closed = this.#closeSession(from, c.sessionId);
    for (const other of this.convs.values()) if (other.sessionId === c.sessionId && other.procKey) return closed;
    this.#forgetBetween(c.sessionId, { proc: this.procs.get(from), chat: c });
    return closed;
  }
  // A conversation set to a session; the one it held before, when another, is let go of (AC0-4).
  #replace(convKey, conv) {
    const before = this.convs.get(convKey);
    this.convs.set(convKey, conv);
    if (before && before.sessionId !== conv.sessionId) this.#closeSession(before.procKey, before.sessionId);
  }
  /**
   * A session the agent already has, opened in this process (AC0-4): `session/resume` where the agent declares it,
   * which leaves out the history replay of `session/load` (Filament reads none of it), and `session/load` otherwise.
   * ACP has the replay come before the load's answer; an agent that goes on with it after (Gemini CLI answers at once)
   * is waited out, so no turn on the session reads the replay as its own. Only between the session's turns: two chats
   * can share one (each resumed it), and a load under the other's running turn would take that turn's updates for its
   * replay (the bug report's H9). A stop while it waits (`signal`) ends the wait, and the session is not opened.
   * No clock on a turn's (`timeoutMs` 0): its stop ends the wait (HarnessV3-FailurePoints §4 B); the attach, a probe,
   * names its own (FP-D2). A session lost under a prompt in this process by a chat that holds it there (`#lostUnder`)
   * is closed first where the agent closes one, as one it kept ended answers a resume as it stands; once open, it is
   * lost for none of the chats that hold it there (`#foundAgain`). Both under the session's lock: of two chats waiting
   * to open it again, the first closes and opens it, and the other opens it as it stands. A probe (`probe`: the attach,
   * which opens it only to know it opens, without Filament's tools) closes it first all the same, and opens it for none
   * of them: they still open it themselves. Opened again, the session's running total in the process goes on from a
   * figure out of Filament's sight — what its transcript saved, where its agent restarts its query — for every chat that
   * holds it there (`#costSaid`). One open there already may be torn down and opened again with what it is given now,
   * as Claude's adapter does with a session opened with other settings, Claude Code's exit writing its totals as it
   * goes: what its transcript saved is not known (`saved`) to any conversation that holds it.
   * Where its agent's sessions in one process share what each holds, the process it opens in is chosen again under the
   * lock (`place`, `#placed`), once every open of it before has ended: one chosen as another conversation was to open it
   * there may hold that conversation's own session, its open not made yet, or stopped or failed. Once open, its opener's
   * hold on the process says so (`opener`, `#opening`'s `opened`) before the lock lets the next open of it choose. It
   * answers with the process.
   * @param {any} proc @param {any} params @param {number} timeoutMs @param {AbortSignal | null} [signal]
   * @param {{ probe?: boolean, place?: ((proc: any) => Promise<any>) | null, opener?: object | null }} [o]
   */
  async #reattach(proc, params, timeoutMs, signal = null, { probe = false, place = null, opener = null } = {}) {
    const sid = String(params.sessionId);
    const release = await this.lockSession(sid, signal);
    try {
      if (signal?.aborted) throw new Error(`stopped before session ${sid.slice(0, 8)} was opened`);
      if (place) proc = await place(proc);
      // Its opener's hold, yielded to an open of it that came first (`#placed`), holds the process again: this one goes
      // first now.
      const holds = opener ? this.#opening.get(opener) : null;
      if (opener && holds?.yielded && holds.sid === sid && holds.p === proc) this.#opening.set(opener, { ...holds, yielded: false });
      this.#countFrom(proc, sid, null);
      if ([...this.convs.values()].some((c) => c.sessionId === sid && c.procKey === proc.key)) this.#unsaved(sid, { held: true });
      // Opened again, the session may run on another model than the one it names (configure.js `setAgain`): for every
      // chat that holds it, the one that goes on in it as it stands too.
      for (const c of this.convs.values()) if (c.sessionId === sid) c.modelUnproven = true;
      const lost = [...this.convs.values()].some((c) => c.sessionId === sid && c.procKey === proc.key && c.lost);
      if (lost && readProfile(proc.initResult).sessions.close) await proc.request("session/close", { sessionId: sid }, 15000, signal).catch(() => {});
      const method = readProfile(proc.initResult).sessions.resume ? "session/resume" : "session/load";
      /** Its opener's hold on the process says it is open there. */
      const opened = () => {
        const o = opener ? this.#opening.get(opener) : null;
        if (o?.sid === sid && o.p === proc) o.opened = true;
      };
      if (method === "session/resume") {
        const res = await proc.request(method, params, timeoutMs, signal);
        this.#gaveHooks(proc, params);
        if (!probe) this.#foundAgain(sid, proc.key);
        opened();
        return { method, res, proc };
      }
      this.#replaying.set(sid, 0);
      try {
        const res = await proc.request(method, params, timeoutMs, signal);
        this.#gaveHooks(proc, params);
        await this.#replayed(sid);
        if (!probe) this.#foundAgain(sid, proc.key);
        opened();
        return { method, res, proc };
      } finally {
        this.#replaying.delete(sid);
      }
    } finally {
      release();
    }
  }
  /** The sessions being loaded, each with when the agent last sent it an update. */
  #replaying = new Map();
  /**
   * A loaded session's replay is over: the agent has been quiet on it for REPLAY_QUIET_MS since the load's answer, or
   * REPLAY_MAX_MS have passed. Its quiet runs only up to a moment all it wrote before has been read: Node runs a timer
   * that came due ahead of the reads that came meanwhile (its timers phase comes before its poll), so a hold-up of
   * Filament's own thread — a busy machine's — would count the lines waiting in the pipe as the agent's quiet, and the
   * turn after would read them as its own. @param {string} sid
   */
  async #replayed(sid) {
    const answered = Date.now();
    const limit = answered + REPLAY_MAX_MS;
    for (;;) {
      // What the agent wrote before `now` is read by the poll that runs ahead of the next immediate.
      const now = Date.now();
      await new Promise((r) => setImmediate(r));
      const last = Math.max(answered, this.#replaying.get(sid) || 0);
      if (now - last >= REPLAY_QUIET_MS || now >= limit) return;
      await new Promise((r) => setTimeout(r, Math.min(last + REPLAY_QUIET_MS, limit) - Date.now()));
    }
  }
  // What is known about the running agent process(es) for an upstream: agent name/version, how it is signed in.
  processInfo(upstreamId) {
    const procs = [...this.procs.values()].filter((p) => p.key.startsWith(`${upstreamId}|`));
    const p = procs[0];
    if (!p) return null;
    return {
      agent: p.initResult?.agentInfo || null,
      identity: this.accounts.get(upstreamId)?.identity ?? null,
      processes: procs.length,
      pid: p.child?.pid ?? null,
      models: procs.map((x) => x.key.split("|")[1] || "default"),
    };
  }
  // Who the agent runs as, as it says it (`_auth/status_update`, Claude's adapter, HarnessV3-ACP AC3-6): pushed when
  // it starts and whenever it changes, never asked for. Another login takes the last one's windows with it; windows
  // heard before the agent said who it runs as are this login's (its check of the login runs beside the first turns).
  #heardIdentity(upstream, authStatus) {
    const identity = claudeIdentity(authStatus);
    if (!identity) return;
    const keyed = identity.kind === "api-key" ? "An Anthropic API key has no plan windows: it is billed by the token" : null;
    this.#heardWho(upstream, identity, "_auth/status_update", keyed || (identity.kind === "gateway" || identity.kind === "external" ? `${identity.label} has no plan windows` : null));
  }
  /**
   * Who an account runs as, as its agent or its sign-in says it: kept, with the windows heard so far where it is the
   * same login, and handed to the server's store.
   * @param {any} upstream @param {import("../../../core/agent-limits.js").Identity} identity @param {string} source
   * @param {string | null} [noWindows]
   */
  #heardWho(upstream, identity, source, noWindows) {
    const was = this.accounts.get(upstream.id);
    const keep = !!was && (!was.identity || sameIdentity(was.identity, identity));
    this.accounts.set(upstream.id, { identity, windows: keep ? was.windows : [], extra: keep ? was.extra : null, at: Date.now() });
    this.heardAccount(upstream.id, { source, identity, ...(noWindows !== undefined ? { noWindows } : {}) });
  }
  /** upstream id -> the plan's tier Antigravity named as its last session opened (`#heardTier`) */
  #tiers = new Map();
  /**
   * The plan's tier as Antigravity names it when a session opens (`_meta.antigravity.tier`, read live on 1.5.14: its
   * name, "Antigravity Starter Quota" on a free account), for its identity (`#agyUsage`): one that changes is said at
   * once where agy's report already named the account.
   * @param {any} upstream @param {any} res  the agent's answer to the session's open
   */
  #heardTier(upstream, res) {
    const tier = res?._meta?.antigravity?.tier?.name;
    const name = typeof tier === "string" ? tier.trim() : "";
    if (!name || this.#tiers.get(upstream.id) === name) return;
    this.#tiers.set(upstream.id, name);
    const was = this.accounts.get(upstream.id)?.identity;
    if (was?.kind === "account" && this.#usageReader(upstream) === "agy") this.#heardWho(upstream, { ...was, plan: name }, AGY_USAGE);
  }
  // One of the plan's windows, as Claude's SDK says it when it changes (`rate_limit_event`): forwarded raw, and beside
  // the context's size once the turn has used some (`usage_update`'s `_claude/rateLimit`). The same word twice is one.
  #heardLimits(upstream, info, source) {
    const w = claudeWindow(info);
    this.#heardWindows(upstream, w ? [w] : [], claudeExtra(info), source);
  }
  // Windows of the plan and its extra usage, as the agent said them: kept with its account, and handed to the server's
  // store. Each of Claude's channels says its own part of the extra usage, so what one says joins what the other said.
  // This reading read the plan, so why an earlier one had none (`noWindows`) no longer stands;
  // `whole`: the windows are the plan's whole set, and one no longer named is gone;
  // `everyModel`: they bound every model the agent runs between them (`PlanRead`), said only where a reading knows;
  // `plan`: the plan's name where the reading named it and no login (Grok Build's), said only where it was read.
  /**
   * @param {any} upstream @param {import("../../../core/agent-limits.js").PlanWindow[]} windows @param {any} extra
   * @param {string} source @param {{ whole?: boolean, everyModel?: boolean, plan?: string | null }} [o]
   */
  #heardWindows(upstream, windows, extra, source, { whole = false, everyModel = undefined, plan = undefined } = {}) {
    if (!windows.length && !extra) return;
    const a = this.accounts.get(upstream.id) || { identity: null, windows: [], extra: null, at: 0 };
    if (windows.length) a.windows = mergeWindows(a.windows, windows, whole);
    if (extra) a.extra = { ...a.extra, ...extra };
    a.at = Date.now();
    this.accounts.set(upstream.id, a);
    this.heardAccount(upstream.id, { source, windows, extra, noWindows: null, ...(whole ? { whole: true } : {}), ...(everyModel !== undefined ? { everyModel } : {}), ...(plan !== undefined ? { plan } : {}) });
  }
  /** upstream id -> the `/usage` ask under way (`#askUsage`), and its stop: its upstream let go of (`letGo`) */
  #usageAsks = new Map();
  /**
   * upstream id -> the sign-in the agent carries out under way (`signIn`): the process asked, and the stop of its wait.
   * @type {Map<string, { proc: any, stop: AbortController }>}
   */
  #signIns = new Map();
  /** upstream id -> when its plan's usage was last read */
  #usageAt = new Map();
  /** upstream id -> when its plan's usage was last asked for, read or not */
  #usageTried = new Map();
  /** The throwaway agents a `/usage` ask runs now, and agy's and grok's reports (`#programUsage`): the bridge's shutdown ends them. */
  #usageProcs = new Set();
  /**
   * The account and its plan's usage (HarnessV3-ACP AC3-6), by its reader (`#usageReader`). Claude's, read by a
   * throwaway agent in the account's folder (`#claudeUsage`), as the model list is: who it runs as, which it says as it
   * starts, and on a plan's login the plan's windows and extra usage as Claude Code's `/usage` says them — the
   * rate-limit info says a window's share only as the window nears its end, and `/usage` reads claude.ai's own figures
   * at any level. Antigravity's, from agy's own report of its plan's quota (`#agyUsage`), and Grok Build's, from grok's
   * own report of its plan's usage (`#grokUsage`): neither says it over ACP.
   * One ask at a time per upstream. What it came to, for Check now to say: the plan read — as it
   * was, or moved, which its meters show — an answer without it, why there was none to read, or an ask that failed (a
   * debug line too); nothing to say where the login has no plan.
   * @param {any} upstream
   * @returns {Promise<import("../../../core/ports.js").AccountCheck>}
   */
  #askUsage(upstream) {
    const id = upstream.id;
    const asking = this.#usageAsks.get(id);
    if (asking) return asking.ask;
    this.#usageTried.set(id, Date.now());
    const was = usageKey(this.accounts.get(id));
    const reader = this.#usageReader(upstream);
    const said = reader === "agy" || reader === "grok" ? USAGE_SAID[reader] : USAGE_SAID.claude;
    /**
     * An ask its upstream let go of meanwhile (`letGo`: a sign-in, a sign-out) asked in the old login: it ends then, its
     * throwaway agent heard no more, and says nothing — to whoever joined it too — nor lets go of the one after it.
     */
    const stop = new AbortController();
    const goneBy = () => stop.signal.aborted;
    /** @type {Promise<import("../../../core/ports.js").AccountCheck>} */
    const ask = (reader === "agy" ? this.#agyUsage(upstream, stop.signal) : reader === "grok" ? this.#grokUsage(upstream, stop.signal) : this.#claudeUsage(upstream, stop.signal))
      .then(({ plan, windows = [], extra = null, source = "", said: word = null, standing = false, whole = false, everyModel = undefined, name = undefined }) => {
        if (goneBy()) return NOTHING_ASKED;
        if (!plan) {
          if (standing) this.#usageAt.set(id, Date.now());
          return word ? { read: false, said: word } : NOTHING_ASKED;
        }
        if (!windows.length && !extra) return { read: false, said: said.empty };
        this.#usageAt.set(id, Date.now());
        this.#heardWindows(upstream, windows, extra, source, { whole, everyModel, plan: name });
        return { read: true, said: usageKey(this.accounts.get(id)) === was ? said.same : null };
      })
      .catch((e) => {
        if (goneBy()) return NOTHING_ASKED;
        const why = String(e?.message || e).replace(/[.\s]+$/, "");
        this.log("debug", `[acp] ${id}: its plan's usage could not be read (${why})`);
        return { read: false, said: said.failed(why) };
      })
      .finally(() => {
        if (!goneBy()) this.#usageAsks.delete(id);
      });
    this.#usageAsks.set(id, { ask, stop });
    return ask;
  }
  /**
   * Claude's plan as its `/usage` report says it (`#usageReport`).
   * @param {any} upstream @param {AbortSignal} signal @returns {Promise<PlanRead>}
   */
  async #claudeUsage(upstream, signal) {
    const { plan, report } = await this.#usageReport(upstream, signal);
    if (!plan) return { plan };
    const windows = claudeUsageWindows(report);
    // A partial or unrecognised list cannot clear a known limit.
    const whole = windows.some((w) => w.id === "five_hour") && windows.some((w) => w.id === "seven_day") &&
      windows.length === report.rate_limits.limits.length;
    return { plan, windows, extra: claudeUsageExtra(report), source: "/usage", whole };
  }
  /**
   * Antigravity's plan as agy's own report says it (`agy usage --json`, adapters/agents/agy-usage.js), run with the
   * account's launch environment from a name of its own, as agy's updater replaces the program it runs from: the plan's
   * windows, its whole set, and the account then a Google account on the tier agy named as its last session opened,
   * nothing more. agy reports the computer's main Google sign-in alone: an account with a folder of its own gets no
   * reading, nor does an agy older than its report; nor is there one where the report found no Google sign-in. Each is
   * said, on its card too, in the place of the windows kept before (`#noPlan`), and stands as a reading does. A report
   * that names no window takes them too, said so, and is asked again as one that read nothing is. The bridge's shutdown
   * ends a report under way.
   * @param {any} upstream @param {AbortSignal} signal @returns {Promise<PlanRead>}
   */
  async #agyUsage(upstream, signal) {
    const said = USAGE_SAID.agy;
    const own = this.#usageCommandOf(upstream);
    if (!own || !this.agyUsage) return { plan: false };
    const none = String(upstream.acp?.home || "").trim() ? said.added : !own.runs ? said.older(own.from) : null;
    if (none) {
      this.#noPlan(upstream, none);
      return { plan: false, said: none, standing: true };
    }
    const acp = upstream.acp || {};
    const read = await this.#programUsage(signal, (stopped) => /** @type {import("../agy-usage.js").AgyUsageReader} */ (this.agyUsage).read({ upstream: upstream.id, command: String(acp.command || "agy"), env: agentLaunchEnv(upstream), envRemove: acp.envRemove, waitMs: this.usageWaitMs, signal: stopped }));
    if (!read) return { plan: false };
    if (!read.signedIn) {
      this.#noPlan(upstream, said.none);
      return { plan: false, said: said.none, standing: true };
    }
    this.#heardWho(upstream, agyIdentity({ tier: this.#tiers.get(upstream.id) }), AGY_USAGE, null);
    // A report that names no window — no group, or each bucket switched off — is the whole set all the same: the
    // windows kept go with it, and whether they bound every model.
    if (!read.windows.length) {
      this.#noPlan(upstream, said.empty);
      return { plan: false, said: said.empty };
    }
    return { plan: true, windows: read.windows, extra: null, source: AGY_USAGE, whole: true, everyModel: agyEveryModel(read.windows) };
  }
  /**
   * Grok Build's plan as grok's own report says it (`grok usage --json`, adapters/agents/grok-usage.js), run as its
   * command is, with the account's launch environment — so an account with a folder of its own (GROK_HOME) reports its
   * own sign-in: the plan's window, its whole set, its pay-as-you-go spend as extra usage, and the plan's name, which
   * names no login (who is signed in is its `whoami`'s word, app/agent-logins.js). A grok older than its report gets no
   * reading; nor is there one where the report found nobody signed in, or an account it has no plan's usage for (a team's,
   * an xAI API key's, a model endpoint's). Each is said, on its card too, in the place of the windows kept before
   * (`#noPlan`), and stands as a reading does. The bridge's shutdown ends a report under way.
   * @param {any} upstream @param {AbortSignal} signal @returns {Promise<PlanRead>}
   */
  async #grokUsage(upstream, signal) {
    const said = USAGE_SAID.grok;
    const own = this.#usageCommandOf(upstream);
    if (!own || !this.grokUsage) return { plan: false };
    if (!own.runs) {
      const older = said.older(own.from);
      this.#noPlan(upstream, older, GROK_USAGE, { plan: null });
      return { plan: false, said: older, standing: true };
    }
    const acp = upstream.acp || {};
    const read = await this.#programUsage(signal, (stopped) => /** @type {import("../grok-usage.js").GrokUsageReader} */ (this.grokUsage).read({ command: String(acp.command || "grok"), env: agentLaunchEnv(upstream), envRemove: acp.envRemove, waitMs: this.usageWaitMs, signal: stopped }));
    if (!read) return { plan: false };
    if (!read.signedIn || "none" in read) {
      const why = read.signedIn ? said.noPlan[read.none] : said.none;
      this.#noPlan(upstream, why, GROK_USAGE, { plan: null });
      return { plan: false, said: why, standing: true };
    }
    // A report that names neither its window nor its spend (a read of its own that failed) is asked again as one that
    // read nothing is: the windows kept go with it. One that names one of them alone did not read the other: what is
    // kept of that one stays.
    if (!read.windows.length && !read.extra) {
      this.#noPlan(upstream, said.empty, GROK_USAGE, { plan: read.plan });
      return { plan: false, said: said.empty };
    }
    return { plan: true, windows: read.windows, extra: read.extra, source: GROK_USAGE, whole: read.windows.length > 0, name: read.plan };
  }
  /**
   * A program's own report of its plan read (`start`, handed the stop it is to end at): held among what the bridge's
   * shutdown ends while it runs. → what it read, or null where the ask was stopped (`signal`) meanwhile.
   * @template T @param {AbortSignal} signal @param {(stopped: AbortSignal) => Promise<T>} start
   * @returns {Promise<T | null>}
   */
  async #programUsage(signal, start) {
    const stop = new AbortController();
    const reading = start(AbortSignal.any([signal, stop.signal]));
    const report = {
      kill: () => {
        stop.abort();
        return reading.then(() => {}, () => {});
      },
    };
    this.#usageProcs.add(report);
    try {
      const read = await reading;
      return signal.aborted ? null : read;
    } finally {
      this.#usageProcs.delete(report);
    }
  }
  /**
   * An account with no plan's usage to read from its program's own report (Antigravity's, Grok Build's), and why: the
   * windows and the extra usage kept for it go — a whole reading that names none —, and its card says why in their
   * place. `more`: what else the report said (the plan's name, or that it named none).
   * @param {any} upstream @param {string} why @param {string} [source] @param {{ plan?: string | null }} [more]
   */
  #noPlan(upstream, why, source = AGY_USAGE, more = {}) {
    const a = this.accounts.get(upstream.id);
    if (a) Object.assign(a, { windows: [], extra: null });
    this.heardAccount(upstream.id, { source, windows: [], whole: true, noWindows: why, ...more });
  }
  /**
   * An upstream's program's own report of its plan's quota, as its agent's last start declared it (`usageCommand`):
   * worked out from the version that start named where its kept profile predates the field, or the catalogue's since
   * (a Filament that knows its report from another version, or knows one where it knew none: Grok Build's from 2.0).
   * @param {any} upstream @returns {{ from: string, runs: boolean } | null}
   */
  #usageCommandOf(upstream) {
    const p = this.profiles.all()[upstream.id];
    if (!p) return null;
    const from = confirmedOf(upstream).usageCommandFrom;
    return p.usageCommand !== undefined && (p.usageCommand?.from ?? null) === from ? p.usageCommand : usageCommandOf(p.agent?.version, from);
  }
  /**
   * What a throwaway agent says, its session keeping no transcript: who it runs as, which Claude's adapter says as it
   * starts (`_auth/status_update`, kept as any start's is), and on a plan's login Claude Code's `/usage` report, which no
   * model reads — the raw message that carries its answer has the figures (`usage_report`); null where it gave none: a
   * login whose plan it can't read, or an answer that leaves the plan's figures out, as Claude Code's does while its
   * usage service doesn't answer. The report ends the ask, the prompt's answer trailing it by seconds at times; the
   * agent is let go of then, or after `usageWaitMs` at the latest. Stopped (`signal`: its upstream let go of), the ask
   * ends at once, its agent's kill landing when it does.
   * @param {any} upstream @param {AbortSignal} signal
   * @returns {Promise<{ plan: boolean, report: any }>}
   */
  async #usageReport(upstream, signal) {
    const acp = upstream.acp || {};
    const p = new AcpProcess({ command: acp.command || "agent", args: [...agentArgs(acp)], env: agentLaunchEnv(upstream), envRemove: acp.envRemove, log: this.log }).start();
    this.#usageProcs.add(p);
    /** @type {(report: any) => void} */
    let reported = () => {};
    /** @type {Promise<any>} */
    const report = new Promise((resolve) => (reported = resolve));
    const onNotif = (method, params) => {
      // An ask stopped holds the old login: what its agent writes until its kill lands is read, and heard by nobody.
      if (signal.aborted) return;
      const m = params?.message;
      if (method === "_auth/status_update" && params?.authStatus) this.#heardIdentity(upstream, params.authStatus);
      else if (method === "_claude/sdkMessage" && m?.usage_report) reported(m.usage_report);
    };
    p.on("notification", onNotif);
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      p.kill();
    }, this.usageWaitMs);
    try {
      await p.initialize({ signal });
      // The session opens while the agent says who it runs as, and is read once it has: nobody signed in, the open
      // fails, as Claude's adapter's does — and the login is what Check now is to say.
      const { cwd } = determineCwd(acp, [], null);
      const env = agentEnv(agentLaunchEnv(upstream), acp.envRemove).env;
      const cache = readProfile(p.initResult).sessionEnv ? claudeCacheEnv(true, claudeSessionDefaults({ cwd, env }).ownTtl) : {};
      const opening = p.request("session/new", { cwd, mcpServers: [], _meta: usageSession(cache) }, 0, signal);
      opening.catch(() => {});
      await p.waitFor(p.heardWho(this.usageWhoMs), { signal, what: "its word on who it runs as" });
      const kind = this.accounts.get(upstream.id)?.identity?.kind;
      if (!kind) {
        // It never said who it runs as: its time ran out, it ended — how, its end says — or it kept quiet.
        if (late) throw new Error("let go of at its limit");
        if (p.exited) {
          // Its end is told once what it wrote before it is read (`close`).
          if (!p.lastError) await p.waitFor(new Promise((resolve) => p.once("close", resolve)), { signal, what: "its end" });
          throw p.lastError;
        }
        throw new Error(`it didn't say who it runs as in ${Math.round(this.usageWhoMs / 1000)} s`);
      }
      if (kind !== "account") return { plan: false, report: null };
      const s = await opening;
      const answered = p.request("session/prompt", { sessionId: s.sessionId, prompt: [{ type: "text", text: "/usage" }] }, 0, signal).then(() => null);
      // Let go of before it answers, the agent fails the prompt: nobody waits on that any more.
      answered.catch(() => {});
      return { plan: true, report: await Promise.race([report, answered]) };
    } catch (e) {
      throw late ? new Error(`it gave no answer in ${Math.round(this.usageWaitMs / 1000)} s`) : e;
    } finally {
      clearTimeout(timer);
      p.off("notification", onNotif);
      this.#usageProcs.delete(p);
      p.kill();
    }
  }
  /**
   * How an upstream's plan is read, as its agent's last start declared it: Claude's `/usage` by a throwaway agent
   * (`rawMessages`), Antigravity's and Grok Build's by their program's own report, whose words the catalogue names
   * (`#usageCommandOf`, which says too where its version has none), or not at all.
   * @param {any} upstream @returns {"claude" | "agy" | "grok" | null}
   */
  #usageReader(upstream) {
    if (this.profiles.all()[upstream.id]?.rawMessages) return "claude";
    return this.#usageCommandOf(upstream) ? confirmedOf(upstream).usageReads : null;
  }
  /**
   * How long until the plan's usage is due to be read again, 0 once it is: what was read last `usageEveryMs` old, and
   * an ask that read nothing `usageRetryMs` old. Null where there is no plan to read: an agent with no reader, and
   * Claude's login that is no plan's (agy's and grok's reports say themselves whether anyone is signed in, at each read).
   * @param {any} upstream @returns {number | null}
   */
  #usageDueIn(upstream) {
    const id = upstream.id;
    const reader = this.#usageReader(upstream);
    if (!reader || (reader === "claude" && this.accounts.get(id)?.identity?.kind !== "account")) return null;
    const due = Math.max((this.#usageAt.get(id) ?? -Infinity) + this.usageEveryMs, (this.#usageTried.get(id) ?? -Infinity) + this.usageRetryMs);
    return Math.max(0, due - Date.now());
  }
  /**
   * A turn's end reads the plan's usage again (`#askUsage`), once it is due (`#usageDueIn`).
   * @param {any} upstream
   */
  #usageAfterTurn(upstream) {
    if (this.#usageDueIn(upstream) === 0) void this.#askUsage(upstream);
  }
  /**
   * While a turn runs its plan's usage is read each time it is due (HarnessV4_Tasks A4): a turn may run for hours, and
   * the plan's meter stood still to its end. The same throwaway agent reads it, beside the turn's own, and an answer
   * without the figures changes nothing (`#askUsage`). An ask that read nothing waits `usageRetryMs` from its end
   * where it took longer than that, so a usage service that hangs is not asked without pause. → ends it.
   * @param {any} upstream @returns {() => void}
   */
  #usageWhile(upstream) {
    if (!this.#usageReader(upstream)) return () => {};
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    let over = false;
    const wake = (/** @type {number} */ ms) => {
      timer = setTimeout(look, ms);
      timer.unref?.();
    };
    const look = (asked = false) => {
      if (over) return;
      const due = this.#usageDueIn(upstream);
      // No plan's login, or none said yet (Claude's adapter learns who it runs as in the background): looked at again.
      if (due == null) return wake(this.usageRetryMs);
      if (due > 0 || asked) return wake(due || this.usageRetryMs);
      void this.#askUsage(upstream).finally(() => look(true));
    };
    look();
    return () => {
      over = true;
      if (timer) clearTimeout(timer);
    };
  }
  // The account as a turn's record keeps it: null until the agent says who it runs as, and where nobody is signed in.
  #accountRecord(upstreamId) {
    const a = this.accounts.get(upstreamId);
    if (!a?.identity || a.identity.kind === "none") return null;
    return accountRecord(a.identity, a.windows, a.at, { extra: a.extra });
  }
  /**
   * The account at the person's word (*Check now*), where the agent says who it runs as, and what the check came to.
   * Claude's adapter, as its last start declared it: its throwaway agent says who it runs as and, on a plan's login,
   * reads the plan with `/usage` (`#askUsage`) — nothing else starts. Any other agent, or one not started since Filament
   * runs it, whose start tells: a running one has said it, and says it again as each prompt starts; one that isn't
   * running is started, and its first word waited for, eight seconds at most — then, Claude's on a plan's login, the plan
   * read as above. Antigravity's and Grok Build's, as their last start declared it, read their plan with their program's
   * own report (`#askUsage`), nothing else started: agy's says who it is, grok's the plan's name (its `whoami` says who,
   * app/agent-logins.js). An agent's that has no `/usage` come with its turns.
   * @param {any} upstream
   * @returns {Promise<import("../../../core/ports.js").AccountCheck>}
   */
  async checkAccount(upstream) {
    const declared = this.profiles.all()[upstream.id];
    const own = this.#usageReader(upstream);
    if (own === "agy" || own === "grok") return this.#askUsage(upstream);
    if (declared?.account === false) return NOTHING_ASKED;
    if (declared?.rawMessages) return this.#askUsage(upstream);
    if (![...this.procs.values()].some((p) => p.key.startsWith(`${upstream.id}|`) && !p.exited && p.authStatus)) {
      const p = await this.getProcess(upstream, null);
      if (readProfile(p.initResult).account) await p.heardWho(8000);
    }
    const reader = this.#usageReader(upstream);
    return reader === "agy" || reader === "grok" || (reader === "claude" && this.accounts.get(upstream.id)?.identity?.kind === "account") ? this.#askUsage(upstream) : NOTHING_ASKED;
  }
  /**
   * The agent's ways to sign in (HarnessV3-ACP AC3-7), as it declared them at its last start — one not started since
   * Filament runs them, or whose kept answer predates its ways of each kind, is started to say (`start`): its terminal
   * sign-ins, the configured agent program with the way's arguments (or, in Zed's older form, the program the way
   * names), in its account's folder, with the way's variables; a way it carries out itself (`authenticate`, the review of
   * 11-10), a page it opens of its own; a key it reads from a variable, which the account's environment keeps. Where it
   * names no terminal sign-in of its own, its CLI's, as the catalogue knows it, comes first: the way it signed in by
   * before its other ways were read.
   * @param {any} upstream @param {{ start?: boolean }} [o]
   * @returns {Promise<import("../../../core/ports.js").SignInWay[]>}
   */
  async signInWays(upstream, { start = false } = {}) {
    const kept = this.profiles.all()[upstream.id];
    /** @type {import("./profile.js").OwnWay[] | undefined} */
    let named = kept?.ways || (kept?.signIns && !start ? kept.signIns.map((w) => ({ kind: /** @type {const} */ ("terminal"), ...w })) : undefined);
    if (!named && start)
      named = await this.getProcess(upstream, null).then(
        (p) => readProfile(p.initResult).ways,
        (e) => {
          this.log("warn", `[acp] ${upstream.id} could not start to name its ways to sign in (${String(e?.message || e).slice(0, 160)}): its CLI's sign-in instead`);
          return (kept?.signIns || []).map((w) => ({ kind: /** @type {const} */ ("terminal"), ...w }));
        },
      );
    const acp = upstream.acp || {};
    /** @type {import("../../../core/ports.js").SignInWay[]} */
    const ways = (named || []).map((w) =>
      w.kind === "agent"
        ? { id: w.id, name: w.name, description: w.description, kind: /** @type {const} */ ("browser") }
        : w.kind === "key"
          ? { id: w.id, name: w.name, description: w.description, kind: /** @type {const} */ ("key"), label: w.label, variable: w.variable }
          : {
              id: w.id,
              name: w.name,
              description: w.description,
              kind: /** @type {const} */ ("terminal"),
              command: w.command || acp.command || "agent",
              args: w.command ? w.args : [...agentArgs(acp), ...w.args],
              env: { ...agentLaunchEnv(upstream), ...w.env },
            },
    );
    // An account with a folder of its own that the agent's pages can't reach signs in with Google in a terminal
    // (Antigravity's added accounts: `agy acp --login`, its sign-in kept in that folder) — the agent's own terminal way
    // where it names one (agy 1.5.14's `terminal-login`, its arguments after the account's), else its CLI's — or by its
    // ways that open no page (a key, Agent Platform).
    const refused = pagesRefused(upstream);
    const reached = ways.filter((w) => !refused.includes(w.id));
    if (ways.some((w) => w.kind === "terminal")) return reached;
    const own = catalogueSignIn(upstream);
    return [...(own ? [{ id: "cli", description: "Its own CLI's sign-in, in a terminal", kind: /** @type {const} */ ("terminal"), ...own }] : []), ...reached];
  }
  /**
   * A way the agent carries out itself, at the person's word (the review of 11-10): `authenticate` with the way's id, on
   * its process — the agent opens its own page, or whatever its sign-in is, and answers once it is done; no clock but
   * the sign-in's own (`signal`, and Cancel). Ended well, its other processes are let go of, as they hold the old login;
   * the one it signed in stays. One sign-in an account at a time: a new one takes the last one's place.
   * @param {any} upstream @param {{ way: string, signal?: AbortSignal | null }} o
   * @returns {Promise<{ url: null, code: null, done: Promise<{ ok: boolean, error: string | null }> }>}
   */
  async signIn(upstream, { way, signal = null }) {
    await this.cancelSignIn(upstream);
    const p = await this.getProcess(upstream, null);
    if (!readProfile(p.initResult).ways.some((w) => w.kind === "agent" && w.id === way))
      throw new Error(`${agentTitle(upstream)} names no way "${way}" that it carries out itself any more: Check now, then sign in again`);
    const stop = new AbortController();
    const both = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    this.#signIns.set(upstream.id, { proc: p, stop });
    const done = p.request("authenticate", { methodId: way }, 0, both).then(
      () => {
        if (this.#signIns.get(upstream.id)?.proc === p) this.#signIns.delete(upstream.id);
        this.letGo(upstream.id, { keep: p });
        return { ok: true, error: null };
      },
      (/** @type {any} */ e) => {
        if (this.#signIns.get(upstream.id)?.proc === p) this.#signIns.delete(upstream.id);
        return both.aborted ? { ok: false, error: null } : { ok: false, error: String(e?.message || e).replace(/^Internal error\s*/i, "").slice(0, 300) || "the agent's sign-in failed" };
      },
    );
    return { url: null, code: null, done };
  }
  /**
   * The sign-in under way stopped at the person's word: its wait ends, and its process is let go of — the agent may
   * still wait on its page, which a new process never holds.
   * @param {any} upstream @returns {Promise<boolean>}
   */
  async cancelSignIn(upstream) {
    const s = this.#signIns.get(upstream.id);
    if (!s) return false;
    this.#signIns.delete(upstream.id);
    s.stop.abort();
    this.letGo(upstream.id);
    return true;
  }
  /** Whether the agent signs out of its own (ACP's `logout`), as it declared at its last start. @param {any} upstream */
  signsOut(upstream) {
    return !!this.profiles.all()[upstream.id]?.logout;
  }
  /**
   * Sign the agent out at the person's word, where it declares ACP's `logout`: Claude's adapter clears its own login in
   * its folder, and says who it runs as after. Its processes are let go of, so the next turn starts in the login as it
   * now stands (HarnessV3-ACP AC3-7).
   * @param {any} upstream
   */
  async signOut(upstream) {
    const p = await this.getProcess(upstream, null);
    if (!readProfile(p.initResult).logout)
      throw Object.assign(new Error("this agent has no sign-out of its own: sign out in its own CLI"), { code: "NO_SIGN_OUT" });
    await p.request("logout", {}, 60000);
    this.letGo(upstream.id);
  }
  /**
   * Let go of an upstream's agent processes, so its next turn starts one in its login as it now stands (HarnessV3-ACP
   * AC3-7: the account signed in or out outside them). One with no turn running stops now; one whose turn runs is taken
   * off the list — nothing new goes to it — and stops when its turns end. Their chats reopen their sessions in the
   * next. `keep`: the one process that stays — the agent signed in in it (`signIn`).
   * @param {string} upstreamId @param {{ keep?: any }} [o]
   */
  letGo(upstreamId, { keep = null } = {}) {
    for (const [key, p] of [...this.procs]) {
      if (!key.startsWith(`${upstreamId}|`) || p === keep) continue;
      this.procs.delete(key);
      for (const c of this.convs.values()) if (c.procKey === key) c.procKey = null;
      if (this.runsOn(p)) p.retire = true;
      else p.kill();
    }
    // A `/usage` ask under way holds the old login too: it ends now, saying nothing, and its throwaway agent goes, heard
    // no more however long its kill takes to land; the next ask starts afresh.
    this.#usageAsks.get(upstreamId)?.stop.abort();
    this.#usageAsks.delete(upstreamId);
  }
  /**
   * When an upstream's agent was last used (ms; 0 where none is known): the newest of its chats' last use, which their
   * kept records carry over a restart, and of its processes' last request. An update of its program waits an hour past
   * it (app/agent-updates.js), so no chat's prompt cache is lost to the move.
   * @param {string} upstreamId
   */
  lastUsedOf(upstreamId) {
    let at = 0;
    for (const [key, p] of this.procs) if (key.startsWith(`${upstreamId}|`)) at = Math.max(at, p.lastUsed || 0);
    for (const c of this.convs.values()) if (c.upstreamId === upstreamId) at = Math.max(at, c.lastUsed || 0);
    return at;
  }
  // Claude Code's refusals are verbose JSON-RPC errors; give the person the sentence they need.
  static explainLoadError(msg) {
    const m = String(msg || "");
    if (/running as a background session/i.test(m)) {
      const id = /Session (\S+?) is running/i.exec(m)?.[1] || "";
      return `that chat is still open in a Claude Code terminal, and Claude Code refuses to run one chat in two places. Close it there first (or run \`claude stop ${id.slice(0, 8) || "<id>"}\`), then try again.`;
    }
    if (/not found|no such session|does not exist/i.test(m)) return "the agent no longer has that session.";
    return m.replace(/^Internal error\s*/i, "").slice(0, 300) || "unknown error";
  }
  // Attach the conversation this request belongs to, to an agent session that already exists (from /resume), standing
  // on the chat's newest compaction as the command's request names it (AC5-1).
  async attach({ upstream, modelId, format, body, cwdHint, conversationId, sessionId, headers = {} }) {
    const acp = upstream.acp || {};
    const flat = flattenMessages(format, body);
    const { cwd } = determineCwd(acp, flat, cwdHint);
    const convKey = conversationKey(upstream.id, cwd, flat, conversationId);
    const proc = await this.getProcess(upstream, modelId, { conv: convKey });
    const list = await proc.request("session/list", {}, 30000);
    const sessions = Array.isArray(list?.sessions) ? list.sessions : Array.isArray(list) ? list : [];
    this.#listedBy.set(upstream.id, sessions.map((/** @type {any} */ s) => ({ sessionId: String(s.sessionId), title: s.title })));
    const { found: listed, candidates } = findSession(sessions, sessionId);
    const mine = this.convs.get(convKey);
    // The session the chat holds, named by its id or the id's start, is found where its agent lists it no longer: the
    // chat's next turn opens it by its id.
    const found = listed || (mine && findSession([{ sessionId: mine.sessionId }], sessionId).found ? { sessionId: mine.sessionId, cwd: mine.cwd, title: mine.title } : null);
    if (!found)
      return {
        ok: false,
        error:
          candidates.length > 1
            ? `"${sessionId}" matches ${candidates.length} sessions: ${candidates
                .slice(0, 6)
                .map((x) => `“${x.title || "untitled"}” (${String(x.sessionId).slice(0, 8)})`)
                .join(", ")}. Use the id, or more words from the title.`
            : `no session matches "${sessionId}" (${sessions.length} known; type /sessions to list them by name)`,
      };
    // The session the chat holds already is attached already: its next turn opens it as a turn opens one — closed
    // first where its agent lost it, let go of for a new one where a force-stopped prompt its agent has not ended holds
    // it, or on in it as it stands — once another chat's turn on it has ended, as any turn takes the session. Where the
    // chat was compacted since onto a compaction neither the session nor one from before it stands on (`moveFor`:
    // fresh), it stands on that one from here, as a session from elsewhere does: the person's turns it counted were the
    // copy's from before, so it counts them on this one from its next prompt, and it holds less than the chat where the
    // chat had turns (`owes`). Where one of them stands on it, the turn's move takes the chat there: back to the session
    // from before where an undo brought the chat back to it — the one the command names, with the one let go (`undone`).
    if (mine?.sessionId === found.sessionId) {
      const base = compactionOf(headers, upstream.id);
      const step = moveFor(mine, base);
      if (step.move === "fresh") {
        mine.basedOn = base;
        delete mine.seenUserTurns;
        delete mine.heard;
        if (takenInOwes(flat, headers)) mine.partial = true;
        this.convs.save();
      }
      if (step.move === "back") {
        const to = step.to;
        const session = sessions.find((x) => x?.sessionId === to.sessionId) || { sessionId: to.sessionId, cwd: to.cwd, title: to.title || null };
        return { ok: true, session, cwd: to.cwd || session.cwd || cwd, undone: found.sessionId };
      }
      return { ok: true, session: found, cwd: mine.cwd || found.cwd || cwd };
    }
    // A session a turn runs on opens once that turn has ended (the bug report's H9): the command says so at once,
    // where it would wait with no word.
    if (this.sessionLocks.has(found.sessionId))
      return { ok: false, error: `a turn runs on that session now; send \`/resume ${sessionId}\` again once it has ended` };
    const useCwd = found.cwd || cwd;
    const mcpServers = configuredMcpServers(acp);
    // An agent whose sessions in one process share what each holds opens a session in one process alone: one another
    // chat here goes on in is not opened to look at, but where that chat's is, by this chat's next turn (`getProcess`);
    // any other is looked at where that turn will open it.
    const shares = confirmedOf(upstream).sessionsShareProcess;
    const known = shares && [...this.convs].some(([k, c]) => k !== convKey && c.upstreamId === upstream.id && c.sessionId === found.sessionId);
    // The look holds the process it opens the session in until it has let go of it there (`#opening`).
    const look = {};
    try {
      const chosen = shares && !known ? await this.getProcess(upstream, modelId, { conv: convKey, session: found.sessionId, opener: look }) : proc;
      const place = shares ? (/** @type {any} */ p) => this.#placed(upstream.id, p, convKey, found.sessionId, () => this.getProcess(upstream, modelId, { conv: convKey, session: found.sessionId, opener: look })) : null;
      // Opened to know it opens (one the agent refuses says why now), then let go of: the chat's next turn opens it
      // with what a turn opens a session with, Filament's instructions and tools, which the fork Filament's summary is
      // written in copies (the bug report's L25); another chat that holds it in that process keeps it open.
      const opened = known ? null : await this.#reattach(chosen, { sessionId: found.sessionId, cwd: useCwd, mcpServers }, 120000, null, { probe: true, place, opener: look });
      const at = opened?.proc ?? chosen;
      const res = opened?.res ?? null;
      const offer = readSessionOffer(res || {});
      // A session from elsewhere holds none of a chat that had turns before it (`takenInOwes`), and of Filament's tools
      // what it first read (`#takenIn`): its next turn opens it with them as they stand.
      const conv = { ...resumedConversation({ found, proc: at, upstream, acp, cwd: useCwd, offer }), basedOn: compactionOf(headers, upstream.id) ?? 0, procKey: null, toolsRead: this.#takenIn(upstream.id, found.sessionId), ...(takenInOwes(flat, headers) ? { partial: true } : {}) };
      this.#replace(convKey, conv);
      if (!known) await this.#closeSession(at.key, found.sessionId, look);
      this.convs.save();
      return { ok: true, session: found, cwd: useCwd };
    } catch (/** @type {any} */ e) {
      return { ok: false, error: AcpBridge.explainLoadError(e.message), raw: e.message };
    } finally {
      this.#opening.delete(look);
    }
  }
  /**
   * The commands an agent published in one of its sessions (`available_commands_update`), for the composer's menu
   * (HarnessV3-ACP AC1-6). None when no conversation of this bridge holds that session.
   * @param {string} upstreamId @param {string} sessionId
   * @returns {{ name: string, description: string, hint: string }[]}
   */
  commandsOf(upstreamId, sessionId) {
    for (const c of this.convs.values())
      if (c.upstreamId === upstreamId && c.sessionId === sessionId)
        return (c.commands || []).map((x) => (typeof x === "string" ? { name: x, description: "", hint: "" } : x));
    return [];
  }
  // Same key derivation as run(): lets a chat command drop the mapping for the conversation it was sent from.
  peekByRequest({ upstream, format, body, cwdHint, conversationId }) {
    const flat = flattenMessages(format, body);
    const { cwd } = determineCwd(upstream.acp || {}, flat, cwdHint);
    return this.convs.get(conversationKey(upstream.id, cwd, flat, conversationId)) || null;
  }
  forgetByRequest({ upstream, format, body, cwdHint, conversationId }) {
    const flat = flattenMessages(format, body);
    const { cwd } = determineCwd(upstream.acp || {}, flat, cwdHint);
    return this.forgetConversation(conversationKey(upstream.id, cwd, flat, conversationId));
  }
  /**
   * A sub-agent's exchange ended (HarnessV4_Tasks E15, step 1): its agent lets go of the session, as a chat idle past
   * its limit does (`#rest`). What the agent ran for it ends — Claude Code keeps a process of its own per open
   * session, standing in the sub-agent's worktree, which no one can remove meanwhile — and the record stays: a
   * follow-up opens the same session again. Only where the agent closes a session: one it would hold open anyway is
   * left as it is, for the idle sweep. Settled once the agent answered.
   * @param {any} args
   */
  async restByRequest({ upstream, format, body, cwdHint, conversationId }) {
    const flat = flattenMessages(format, body);
    const { cwd } = determineCwd(upstream.acp || {}, flat, cwdHint);
    const c = this.convs.get(conversationKey(upstream.id, cwd, flat, conversationId));
    const p = c?.procKey ? this.procs.get(c.procKey) : null;
    if (!p || p.exited || !readProfile(p.initResult).sessions.close) return;
    await this.#rest(c);
  }

  /**
   * What of the chat's plugins its agent's own program runs itself, as the session the chat has open read them (plug-twice,
   * app/agent-plugins.js): kept as it opened, from the turn that opened it (`toolsAt.ownPlugins`), while it stays open in a
   * process that runs. Claude Code reads its plugins as a session opens and holds them until it opens again. Null where
   * no session is open so: the turn reads them as the one it opens will.
   * @param {{ upstream: any, format: string, body: any, cwdHint?: string | null, conversationId?: string | null }} args
   * @returns {import("../../../core/plugins.js").OwnPlugins | null}
   */
  pluginsHeld({ upstream, format, body, cwdHint, conversationId }) {
    const c = this.peekByRequest({ upstream, format, body, cwdHint, conversationId });
    const p = c?.procKey ? this.procs.get(c.procKey) : null;
    return c?.ownPlugins && !c.lost && p && !p.exited ? c.ownPlugins : null;
  }

  static selection(acp) {
    return modelSelection(acp);
  }
  /**
   * @param {any} upstream @param {string | null | undefined} modelId @param {import("./own-agents.js").HeldWants | null} [held]
   * @param {string | null} [own]  the conversation whose own process it is (`getProcess`)
   * @param {number} [nth]  which of its own: one more for each that another conversation's session holds
   */
  #procKey(upstream, modelId, full = false, held = null, at = null, own = null, nth = 0) {
    // A model named on the command line has its process; so has a name Claude Code is named by its variable
    // (`#customModel`), one for every effort Filament leaves on its id; and each set of its own tools held at its start;
    // and a conversation with one of its own, by a hash of its key, which names its chat and is no business of the
    // agent's.
    const custom = AcpBridge.selection(upstream.acp) === "arg" ? null : this.#customModel(upstream, modelId, at);
    return (
      (AcpBridge.selection(upstream.acp) === "arg" ? `${upstream.id}|${modelId || ""}` : `${upstream.id}|${custom || ""}`) +
      (full ? "|bridge" : "") +
      heldAtStart(upstream, held).key +
      (own ? `|conv:${createHash("sha256").update(own).digest("hex").slice(0, 16)}${nth ? `.${nth}` : ""}` : "")
    );
  }
  /**
   * Each session of an agent whose sessions in one process share what each holds, and the process a conversation was
   * last sent to with it (`getProcess`): where it is opening before any conversation's record holds it there.
   * @type {Map<string, any>}
   */
  #sentTo = new Map();
  /**
   * Where a session of an agent whose sessions in one process share what each holds lives, for conversation `own` to go
   * on in it (`getProcess`): one session, one process. The process another conversation holds it open in, whatever it
   * was started with; the one `own` holds it open in, where it was started as `own`'s turn would start one (`fits`) and
   * holds no other conversation's session — else `own` takes it to one of its own, leaving the others theirs; else the
   * one it was last sent to, so started and holding no other session: opening it, or idle since it was let go of. Null
   * for none: `own`'s own process.
   * @param {string} upstreamId @param {string} own @param {string} sid @param {(p: any) => boolean} fits
   * @returns {any}
   */
  #homeOf(upstreamId, own, sid, fits) {
    const there = this.#openOf(upstreamId, own, sid);
    if (there) return there;
    const c = this.convs.get(own);
    const mine = c?.upstreamId === upstreamId && c.sessionId === sid ? this.#live(c.procKey) : null;
    if (mine && fits(mine) && !this.#holding(mine, (k) => k !== own, sid)) return mine;
    const sent = this.#sentTo.get(sid);
    return sent && this.#live(sent.key) === sent && fits(sent) && !this.#holding(sent, () => true, sid) ? sent : null;
  }
  /** The process `key` names, where it runs; else null. @param {string | null | undefined} key @returns {any} */
  #live(key) {
    const p = key ? this.procs.get(key) : null;
    return p && !p.exited ? p : null;
  }
  /**
   * The process another conversation than `own` has session `sid` of an upstream open in, where it runs: as its record
   * says, or as its open there says (`#opening`'s `opened`) before its record does. Null for none.
   * @param {string} upstreamId @param {string} own @param {string} sid @returns {any}
   */
  #openOf(upstreamId, own, sid) {
    for (const [k, c] of this.convs) if (k !== own && c.upstreamId === upstreamId && c.sessionId === sid && this.#live(c.procKey)) return this.#live(c.procKey);
    for (const o of this.#opening.values()) if (o.opened && o.conv !== own && o.sid === sid && o.p.key.startsWith(`${upstreamId}|`) && this.#live(o.p.key) === o.p) return o.p;
    return null;
  }
  /**
   * Whether a conversation `whose` takes holds a session open in `p`: one it is opening there (`#opening`), which stands
   * for what its record says of `p` — the record's session there is the one it goes on from — else its record's, the
   * process alive or not; an open that yielded to one that came first (`yielded`, `#placed`) stands for nothing. One
   * that holds or opens `sid` there, the session asked about, shares it: it does not count.
   * @param {any} p @param {(k: string) => boolean} whose @param {string | null} [sid]
   */
  #holding(p, whose, sid = null) {
    if (!p) return false;
    const other = (/** @type {string | null | undefined} */ s) => sid == null || s !== sid;
    const opening = [...this.#opening.values()].filter((o) => o.p.key === p.key && whose(o.conv) && !o.yielded);
    return opening.some((o) => other(o.sid)) || [...this.convs].some(([k, c]) => c.procKey === p.key && whose(k) && other(c.sessionId) && !opening.some((o) => o.conv === k));
  }
  /**
   * The process session `sid` opens in for conversation `own`, under the session's lock (`#reattach`'s `place`), where
   * every open of it before has ended. Another conversation's claim to open it that has not (`#opening`, not `opened`:
   * its open comes after this one's, or was stopped or failed) yields (`yielded`): that conversation's record stands for
   * itself again, this open goes first, and that one follows it as it opens (its own `place`). So `p`, the one chosen
   * for it, unless another conversation has it open elsewhere (`#openOf`), or `p` holds another conversation's session
   * (`#holding`) — chosen as that conversation was to open `sid` there, or chosen for another session than `sid` (a
   * `#id`'s) —, where `again` chooses it anew.
   * @param {string} upstreamId @param {any} p @param {string} own @param {string} sid @param {() => Promise<any>} again
   */
  async #placed(upstreamId, p, own, sid, again) {
    for (const [opener, o] of this.#opening) if (o.conv !== own && o.sid === sid && !o.opened && !o.yielded) this.#opening.set(opener, { ...o, yielded: true });
    const there = this.#openOf(upstreamId, own, sid);
    return (there ? there.key !== p.key : this.#holding(p, (k) => k !== own, sid)) ? again() : p;
  }
  /**
   * Who is opening a session in a process of an agent whose sessions in one process share what each holds, by the
   * opener: a turn, from `getProcess` until its session is established, or a caller outside one that names itself to
   * `getProcess` (an attach's look, a session opened again for a summary or a compaction) until its session is open or
   * its open failed. Each with the process, the session (null for a new one) and its conversation: an opener holds the
   * process before any record says so, so no other conversation's session opens beside it meanwhile (`#holding`), and
   * nobody else closes the session there under it (`#closeSession`). Whether it has opened that session there yet
   * (`opened`, under the session's lock: `#reattach`): an open of it after that goes there (`#openOf`), and one before it
   * goes first (`#placed`), this one yielding to it (`yielded`) until its own open goes first in turn.
   * @type {Map<object, { p: any, sid: string | null, conv: string, opened?: boolean, yielded?: boolean }>}
   */
  #opening = new Map();
  /**
   * The session a turn of conversation `convKey` goes on in, as `#establish` opens it, which the turn's process is
   * chosen for (`getProcess`): the one a `#id` names where it names another than the record the turn keeps, and none the
   * chat left (`leftNamed`) — one a
   * conversation here holds, by its id or by the title its agent gave it, else one its agent listed (`#listedBy`), else
   * as named —; else its record's where it stays in it, or the one from before a compaction an undo brought the chat
   * back to; null for a new one: none kept, or one let go of before it opens (after a force stop or a refusal), or one
   * the chat was compacted since. `named`: it is the one the `#id` names.
   * @param {{ convKey: string, upstream: any, base: number | null, resumeSessionId: string | null }} o
   * @returns {{ session: string | null, named: boolean }}
   */
  #goesOnIn({ convKey, upstream, base, resumeSessionId }) {
    const rec = this.convs.get(convKey);
    const kept = rec && !rec.unended && !rec.refused ? rec : null;
    if (resumeSessionId && !kept?.sessionId?.startsWith(resumeSessionId) && !this.convs.leftNamed(convKey, resumeSessionId)) {
      const here = new Map([...this.convs.values()].filter((c) => c.upstreamId === upstream.id).map((c) => [c.sessionId, { sessionId: c.sessionId, title: c.title }]));
      const found = findSession([...here.values()], resumeSessionId).found ?? findSession(this.#listedBy.get(upstream.id) ?? [], resumeSessionId).found;
      return { session: found?.sessionId ?? resumeSessionId, named: true };
    }
    if (!kept) return { session: null, named: false };
    const step = moveFor(kept, base);
    return { session: step.move === "back" ? step.to.sessionId : step.move === "fresh" ? null : kept.sessionId, named: false };
  }
  /**
   * What a session a `#id` or `/resume` takes in first read of its tools (`firstRead`): as a chat here that holds it,
   * or held it before a move, keeps that (not known where it kept none), or one that left it (`leftAnywhere`) kept as it
   * did; else none of Filament's — the chat's turn opens it with them.
   * @param {string} upstreamId @param {string} sessionId
   * @returns {import("../../../core/tools-read.js").ToolsRead | null}
   */
  #takenIn(upstreamId, sessionId) {
    for (const c of this.convs.values()) for (let at = c; at; at = at.before) if (at.upstreamId === upstreamId && at.sessionId === sessionId) return firstRead(at);
    const left = this.convs.leftAnywhere(upstreamId, sessionId);
    if (left) return left.toolsRead ?? null;
    return {};
  }
  /**
   * The sessions each upstream's agent listed last, as a turn's `#id` read them (`#establish`), by the upstream: a
   * `#id` that names one by the title its agent gave it resolves as the agent's list does (`#goesOnIn`).
   * @type {Map<string, { sessionId: string, title?: string }[]>}
   */
  #listedBy = new Map();
  /**
   * Whether a session another conversation holds is open in a live process other than `p` (`#openOf`): one session lives
   * in one process (`getProcess`), as each copy would save over the other's turns, so it is not opened in `p` as well.
   * @param {string} convKey @param {string} upstreamId @param {string} sid @param {any} p
   */
  #openElsewhere(convKey, upstreamId, sid, p) {
    const there = this.#openOf(upstreamId, convKey, sid);
    return !!there && there.key !== p.key;
  }
  /**
   * A name typed on a Claude Code card that Claude Code does not list (the owner's of 11-10: `claude-fable-5-2[1m]`, the
   * one id it runs Fable 5.2 in 1M by, was never run): Claude Code takes only the models it lists, and one more that
   * `ANTHROPIC_CUSTOM_MODEL_OPTION` names. Such a name runs in a process of its own, started with the variable naming it
   * (`getProcess`), as Cursor's models each run in theirs: Claude Code takes one such name, and a card may type several.
   * Where the card's own environment sets the variable, its value stays the model of the process every listed one runs
   * in, and runs there; any other name is the more specific word, and its own process — which Filament starts — is
   * started with the variable naming it instead. Never for a name its last listing holds: this bridge's own
   * (`listModels`), else — none since it started — the one the server kept (`listedOf`: the re-read of 11-11, a typed
   * name Claude Code lists got a process of its own after every restart); with neither, a typed name gets its process.
   * A chat whose session is open in a process started naming it (`at`) stays there whatever was listed since, so a
   * Refresh moves no running chat; once that process is gone, its session opens where the list says. The name as the
   * card holds it
   * (`typedName`), whatever effort Filament left on the id: "claude-fable-5-2[1m]-xhigh" is named to Claude Code as
   * "claude-fable-5-2[1m]", its effort set on the session. A model the account's API key offers beyond Claude Code's
   * list (`#keyOffers`) is started the same way, under Anthropic's id for it. Null where none.
   * @param {any} upstream @param {string | null | undefined} modelId
   * @param {string | null} [at]  the key of the process the asking chat's session is open in
   * @returns {string | null}
   */
  #customModel(upstream, modelId, at = null) {
    const name = String(modelId || "").trim();
    if (!name || name === "auto" || name === "default" || agentKey(upstream) !== "claude-code") return null;
    const card = typedName(name, upstream.models) ?? typedName(name, this.#keyedOf(upstream.id).names);
    if (!card) return null;
    const own = upstream.acp?.env?.[CUSTOM_MODEL_VAR];
    if (own != null && String(own).trim().toLowerCase() === card.toLowerCase()) return null;
    const held = at ? this.procs.get(at) : null;
    if (held && !held.exited && String(held.custom || "").toLowerCase() === card.toLowerCase()) return card;
    const listed = (this.modelCache.get(upstream.id)?.names ?? this.listedOf?.(upstream.id) ?? []).map((x) => String(x).toLowerCase());
    return listed.includes(card.toLowerCase()) || listed.includes(name.toLowerCase()) ? null : card;
  }

  /**
   * The models an account's API key offers beyond its agent's own list, with Anthropic's names for them: as this
   * bridge's last listing of the account found them, else — none yet since it started — as the server kept them
   * (`keyedOf`).
   * @param {string} upstreamId
   * @returns {{ names: string[], labels: Record<string, import("../../../core/ports.js").ModelLabel> }}
   */
  #keyedOf(upstreamId) {
    const mine = this.modelCache.get(upstreamId);
    if (mine) return { names: mine.keyed || [], labels: mine.keyLabels || {} };
    const kept = this.keyedOf?.(upstreamId);
    return { names: Array.isArray(kept?.names) ? kept.names : [], labels: kept?.labels || {} };
  }
  /**
   * What a Claude Code account's API key can use beyond the list Claude Code just gave (`names`, with its words for
   * them), asked of Anthropic's Models API (key-models.js) where the account runs on a key — as the listing's own
   * process says while it starts, else as its account last said. Of what the API lists, the ids no turn would find
   * among Claude Code's own (`matchOffered`: "claude-sonnet-5" is its `sonnet`): `keyed`, each started as a typed
   * name is (`#customModel`), with Anthropic's name for it (`keyLabels`). `keyNote`: why none was asked for or
   * came, for the account's card — the key not Filament's to read, the one place for such a name held by Claude Code's
   * own settings, which it puts above the variables Filament starts it with (claude-agent-acp 0.93 acp-agent.js: "Claude
   * Code applies env from settings.json after the subprocess env"), or an ask that failed, named by the address it went
   * to (`keyListWords`), what the key gave before (`was`) kept. Nothing at all for an account on no key, or an agent
   * that is not Claude Code: nobody is asked.
   * @param {any} upstream @param {any} proc  the listing's process @param {any} init  its handshake's answer
   * @param {string[]} names @param {Record<string, import("../../../core/ports.js").ModelLabel>} labels
   * @param {{ names: string[], labels: Record<string, import("../../../core/ports.js").ModelLabel> }} was
   * @returns {Promise<{ keyed?: string[], keyLabels?: Record<string, import("../../../core/ports.js").ModelLabel>, keyNote?: string }>}
   */
  async #keyOffers(upstream, proc, init, names, labels, was) {
    if (agentKey(upstream) !== "claude-code") return {};
    const acp = upstream.acp || {};
    const said = readProfile(init).account ? claudeIdentity(await proc.heardWho(this.usageWhoMs)) : null;
    const access = keyAccess(upstream, said || this.accounts.get(upstream.id)?.identity);
    if (!access) return {};
    /** @param {string} why */
    const notAsked = (why) => ({ keyNote: `Anthropic was not asked what else this account's API key can use: ${why}.` });
    if ("why" in access) return notAsked(access.why);
    const env = agentEnv(agentLaunchEnv(upstream), acp.envRemove).env;
    if (claudeSettingsVar(CUSTOM_MODEL_VAR, { env })?.trim())
      return notAsked(
        `Claude Code's own settings (settings.json in ${env.CLAUDE_CONFIG_DIR ? "the account's folder" : "your .claude folder"}) set ${CUSTOM_MODEL_VAR}, which Claude Code puts above the variables Filament starts it with, so no other model it does not list can be named to it; take ${CUSTOM_MODEL_VAR} out of that file's "env" to have the key's models offered`,
      );
    const got = await keyModels(access, { deadlineMs: this.keyModelsMs });
    if ("failed" in got) {
      const stay = was.names.filter((x) => !names.some((own) => String(own).toLowerCase() === String(x).toLowerCase()));
      return {
        ...(stay.length ? { keyed: stay, keyLabels: Object.fromEntries(Object.entries(was.labels).filter(([id]) => stay.includes(id))) } : {}),
        keyNote: `${keyListWords(access.base)} ${got.failed}: ${stay.length ? `the ${stay.length} it gave before stay${stay.length === 1 ? "s" : ""}` : "only the models Claude Code lists itself are offered"}.`,
      };
    }
    const more = got.models.filter((m) => m.id.toLowerCase() !== "default" && !matchOffered(m.id, names, labels));
    this.log("debug", `[acp] ${upstream.id}: Anthropic lists ${got.models.length} model${got.models.length === 1 ? "" : "s"} for its API key, ${more.length} beyond Claude Code's own list`);
    return more.length ? { keyed: more.map((m) => m.id), keyLabels: modelLabels(more.map((m) => ({ id: m.id, name: m.name, description: KEYED_SAYS }))) } : {};
  }
  /**
   * A kept listing as `listModels` answers it: the agent's own names, then those its account's key offers beyond
   * them (`keyed`), each with its words, the thinking levels its session offered (`caps`), the window it named for
   * each (`windows`), and what the card says of the key's (`keyNote`) — none of them where there is none.
   * @param {any} kept @param {string} source
   */
  #listed(kept, source) {
    const keyed = kept.keyed || [];
    return {
      names: keyed.length ? [...kept.names, ...keyed] : kept.names,
      labels: keyed.length ? { ...kept.labels, ...kept.keyLabels } : kept.labels,
      source,
      ...(kept.caps ? { caps: kept.caps } : {}),
      ...(kept.windows ? { windows: kept.windows } : {}),
      ...(keyed.length ? { keyed } : {}),
      ...(kept.keyNote ? { keyNote: kept.keyNote } : {}),
    };
  }

  /**
   * The upstream's agent process for the model, its handshake done: the one running, or one started. A turn asking
   * (`turn`) runs on it from now, before the handshake and its session open, and keeps to it to its end, a second
   * attempt of it included, even once it is let go of (the bug report's H11), save where its session is another than the
   * one the process was chosen for (`turn.procFor`), which opens in a home of its own (`#establish`). `held`: what of
   * its agent's own the turn wants held back (own-agents.js `heldWanted`), so an agent that takes that switch only as it
   * starts runs in a process started without them. The turn's conversation, or `conv` where no turn asks (`#openAgain`,
   * an attach), runs in a process of its own where its agent's sessions in one process share what each holds (the
   * catalogue's `sessionsShareProcess`): agy runs every session's hooks before any one's calls, and names every
   * session's folders in each one's system prompt. But one session lives in one process, whose copy alone its turns go
   * on from and save: the session the conversation goes on in — its record's, or `session` where it goes on in another
   * (`#goesOnIn`: a `#id`, the one from before a compaction undone; an attach), null where it opens a new one — opens
   * where it is (`#homeOf`), and any other in a process of its own that holds no other conversation's session. A caller
   * that names no conversation (a sign-in) has the upstream's. A turn holds the process it is given while its session
   * opens (`#opening`); so does a caller outside a turn that opens a session there (`opener`), which lets go of that
   * hold itself once the session is open or its open failed.
   * @param {any} upstream @param {string | null | undefined} modelId
   * @param {{ full?: boolean, held?: import("./own-agents.js").HeldWants | null, turn?: LiveTurn | null, conv?: string | null, session?: string | null, opener?: object | null, signal?: AbortSignal | null }} [o]
   */
  async getProcess(upstream, modelId, { full = false, held = null, turn = null, conv = null, session = undefined, opener = null, signal = null } = {}) {
    // A turn waits for the handshake until its stop; anyone else is a probe (`PROBE_WAIT_MS`). A turn names the wait
    // while the agent starts (HarnessV3-FailurePoints §5.1 item 2).
    const waiting = turn ? { waitMs: 0, signal } : { waitMs: PROBE_WAIT_MS };
    /** @param {any} proc */
    const starting = (proc) => {
      if (turn && !proc.initResult) turn.emit({ type: "step", step: "starting" });
    };
    const own = confirmedOf(upstream).sessionsShareProcess ? (turn?.convKey ?? conv) : null;
    const opens = turn ?? opener;
    if (turn?.proc && !turn.proc.exited) {
      // A second attempt opens its session there again, as the first did (`#opening`): one other than the process was
      // chosen for is chosen a home of its own as it opens (`#establish`).
      if (own) this.#opening.set(turn, { p: turn.proc, sid: turn.procFor ?? null, conv: own });
      starting(turn.proc);
      await turn.proc.initialize(waiting);
      return turn.proc;
    }
    // The process the turn's chat has its session open in: a model it was started naming keeps it (`#customModel`).
    const at = turn ? (this.convs.get(turn.convKey)?.procKey ?? null) : null;
    const sid = own ? (session === undefined ? (this.convs.get(own)?.sessionId ?? null) : session) : null;
    /** Whether `own`'s turn would start `q` as the one of its own it is (`#homeOf`). @param {any} q */
    const fits = (q) => q.key === this.#procKey(upstream, modelId, full, held, at, q.convKey, q.convNth);
    let p = own && sid ? this.#homeOf(upstream.id, own, sid, fits) : null;
    // Else its own, the first that holds no other conversation's session, so none opens beside another's: one where
    // another conversation went on in `own`'s session is left to it once `own` goes on in another (`#homeOf`).
    let nth = 0;
    let key = this.#procKey(upstream, modelId, full, held, at, own);
    while (!p && own && this.#holding(this.procs.get(key), (k) => k !== own, sid)) key = this.#procKey(upstream, modelId, full, held, at, own, ++nth);
    p ||= this.procs.get(key);
    if (p && !p.exited) {
      if (sid) this.#sentTo.set(sid, p);
      p.lastUsed = Date.now();
      if (turn) turn.proc = p;
      if (turn && own) turn.procFor = sid;
      if (opens && own) this.#opening.set(opens, { p, sid, conv: own });
      starting(p);
      await p.initialize(waiting);
      return p;
    } // a second caller waits for the handshake the first one started
    const acp = upstream.acp || {};
    const args = [...agentArgs(acp)];
    if (modelId && modelId !== "auto" && AcpBridge.selection(acp) === "arg") {
      const i = args.indexOf("acp");
      if (i >= 0) args.splice(i, 0, "--model", modelId);
      else args.push("--model", modelId);
    } // Cursor wants global options before the `acp` subcommand; scripts take them after
    // A name typed on a Claude Code card that it does not list: its process names it to Claude Code (`#customModel`).
    const custom = this.#customModel(upstream, modelId, at);
    // Its own tools the turn wants held off where the agent takes that switch only as it starts (own-agents.js): Qoder's
    // and Copilot CLI's.
    const off = heldAtStart(upstream, held);
    const named = { ...agentLaunchEnv(upstream), ...off.env, ...(custom ? { [CUSTOM_MODEL_VAR]: custom } : {}) };
    // Grok Build's commands run in the shell the switch reads them by: a PowerShell, named where nothing names one
    // (grok-shell.js).
    const shell = agentKey(upstream) === "grok-build" ? grokShell(agentEnv(named, acp.envRemove).env) : null;
    const launch = shell ? { ...named, ...shell.env } : named;
    p = this.#watchProc(
      new AcpProcess({
        command: acp.command || "agent",
        args: [...args, ...off.args],
        // Claude Code's model calls that go to Filament's door ask it to add nothing (proxy-twice, toolset.js
        // `claudeLaunchEnv`): where the person's own settings send them through Filament, its turn here has Filament's
        // additions already. Sent anywhere else — Anthropic, their own gateway — they carry nothing of Filament's.
        env: agentKey(upstream) === "claude-code" ? claudeLaunchEnv(launch, { remove: acp.envRemove, door: filamentsDoor(this.ownPlaces) }) : launch,
        envRemove: acp.envRemove,
        cwd: undefined,
        log: this.log,
        clientCapabilities: clientCapabilitiesFor({ full }),
      }).start(),
      key,
      upstream.id,
    );
    p.key = key;
    // The conversation whose own process it is, which the idle sweep lets it go with, and which of its own.
    p.convKey = own;
    p.convNth = nth;
    p.custom = custom;
    p.full = full;
    p.ownOff = off.held;
    p.ownOffWords = off.words;
    // Its own tools held at its start: those a turn's switches stand for are named to its session (toolset.js `offNamed`),
    // and its program's word of one it knows no tool by goes to the record (`heldUnknownSaid`).
    p.heldNames = off.names;
    if (shell) {
      p.commandShell = shell.reads;
      p.shellNamed = shell.named;
    }
    this.latestAcp.set(upstream.id, acp);
    const agentName = (upstream.name || upstream.id).replace(" (agent via ACP)", "");
    // Its asks are said by this name, its pre-tool hook's too (`#preToolAnswer`).
    p.agentName = agentName;
    // In a harness session the session's switch answers (HarnessV3-ACP AC3-2): the request is read as the loop's calls
    // and judged as the loop judges its own; a plan the agent proposes alone waits for the person, with the agent's own
    // choices, whatever the switch says. A harness chat's request no turn of the chat will judge is refused. Otherwise
    // the upstream's policy answers, read at request time from its latest saved settings, not frozen at process start:
    // `ask` puts the question to the person through the chat client's own question tool when the current turn has one,
    // and otherwise behaves like allow-once, which the record says; a word that is none of the policies asks the same
    // way, and is refused where nobody can be asked.
    /** @param {any} params @param {{ signal: AbortSignal }} ctx */
    const permission = async (params, { signal }) => {
      const policy = this.policyOf(this.latestAcp.get(upstream.id) || acp, upstream.id);
      const tc = params?.toolCall || {};
      /** @type {any[]} */
      const options = params?.options || [];
      const callId = tc.toolCallId ? String(tc.toolCallId) : null;
      const onlyAlways = !optionFor(options, true) && !!alwaysOf(options);
      // The call it is for, as the request describes it: an agent that asks before a call runs may announce the call
      // only here (Gemini CLI, Qoder), so the turn draws its card from it, and the question stands on that card. One
      // asked between turns waits for the agent's own turn, whose switch judges it (AC3-9).
      this.#toTurn(params?.sessionId, (read, from) => read.asked(params?.toolCall, from), { work: true, asks: true });
      // A session writing Filament's summary (HarnessV3-ACP AC5-4), or a fork weighing the person's note (k16), reads
      // only: whatever it asks is refused.
      const writing = this.#writing.get(this.#rootOf(String(params?.sessionId || ""))) || null;
      const turn = writing ? null : await this.#turnFor(params?.sessionId);
      /** @param {any} o */
      const pick = (o) => (o ? { outcome: { outcome: "selected", optionId: o.optionId } } : { outcome: { outcome: "cancelled" } });
      let d = null,
        how = policy,
        asked = false;
      /** How a call the answer keeps from running ends: the person's no declines it, a refusal refuses it, saying what
       *  refused it, and the switch's question a stop or a hang-up left unanswered stops it with the turn.
       *  @type {{ how: "declined" | "refused" | "stopped", why: string } | null} */
      let kept = null;
      /**
       * A refusal of the switch's, or a no that said why, in the words Filament's own loop gives its model for it, where
       * it has them.
       */
      let refusedText = "";
      /** Whether the turn tells its agent that refusal's words itself, by a note of its own (the judgement's `told`). */
      let toldByTurn = false;
      /** The refusal of the turn's own rules at the ask, where they made one (`#askRuled`). @type {{ text: string, why: string, how?: "vetoed" | "refused" } | null} */
      let ruled = null;
      /** Told whether that refusal's words reached the agent's model: the rules' `sent`. @type {((ok: boolean) => void) | null} */
      let ruledHeard = null;
      // Filament's own hand is what its server listed at the session's own address, never a server's name alone. Grok
      // Build's commands are read by the shell this process was started to run them in.
      const calls = turn?.permits && !turn.done ? loopCalls(tc, upstream.id, process.platform, this.ownListed.get(String(turn.conv?.mcpToken || "")), serverNames(turn.conv), p.commandShell) : null;
      // One of its own tools its session goes without, where its program takes no switch that leaves them out
      // (held-calls.js): its sub-agents beside Filament's, its timers where come_back stands in for them (Filament's agent
      // tool in the person's own chat, as Claude Code's go: acp/toolset.js) or in a sub-agent, in another machine's agents'
      // chat what reaches past its folder, and those of a kind the person switched off.
      const heldBack = turn ? heldCall(upstream, tc, calls, this.#heldAt(turn, p)) : null;
      if (writing) {
        // Its reject for this once: an "always" would stay in a session the summary leaves behind.
        d = pick(options.find((o) => String(o?.kind || "").toLowerCase() === "reject_once"));
        how = writing === "weigh" ? "refused: a fork of the session weighs the person's message, and reads only" : "refused: the agent writes Filament's summary, which reads only";
        kept = { how: "refused", why: writing === "weigh" ? "Filament, as the fork weighs the person's message" : "Filament, as the agent writes its summary" };
      } else if ((!turn || turn.done) && this.#inChat(params?.sessionId)) {
        // Asked between the chat's turns, and no turn of the agent's own took it (P1's sibling, the bug report):
        // nothing stands for the person's switch, and the upstream's policy is not theirs. Its reject for this once;
        // the agent can ask again in a turn.
        d = pick(optionFor(options, false));
        how = "refused: no turn of the harness chat runs to judge it";
        kept = { how: "refused", why: "Filament, as no turn of the chat ran to judge it" };
      } else if (calls === "hand") {
        // Filament's own tool judges each call where it acts, so an "always" the agent keeps grants it nothing past that.
        d = pick(optionFor(options, true) || (onlyAlways ? alwaysOf(options) : null));
        how = "the session's switch: Filament's own hand, judged where it acts";
      } else if (heldBack) {
        // Refused here, the switch not asked: kept from running as a refusal is below, and the words reach its model in
        // the prompt that carries its turn on (`untold`). The record says it as the switch's verdicts are said.
        d = { outcome: { outcome: "cancelled" } };
        how = `refused: ${heldBack.why} (${heldBack.tool})`;
        kept = { how: "refused", why: `Filament, as ${heldBack.why}` };
        refusedText = heldBack.text;
        turn?.sayer()({ type: "note", text: `permission: ${agentName} asked to ${Array.isArray(calls) ? askedWhat(calls, tc) : describeToolCall(tc)} — refused: ${heldBack.why}` });
      } else if (calls && calls !== "plan" && callId && (ruled = await this.#askRuled(/** @type {BridgeTurn} */ (turn), calls, callId, (h) => (ruledHeard = h)))) {
        // The turn's own rules refused it at its agent's ask (`#askRuled`): their words are the refusal's, the switch not
        // asked. Kept from running as a refusal is below: its reject for this once, else the request failing; the words
        // reach its model in the prompt that carries its turn on (`untold`).
        d = { outcome: { outcome: "cancelled" } };
        how = `the turn's rules: refused (${ruled.why})`;
        kept = { how: "refused", why: ruled.why };
        refusedText = ruled.text;
      } else if (calls && calls !== "plan") {
        // Claude titles a command by its description: the record names the command itself.
        const what = askedWhat(calls, tc);
        // Its notes go to the request that read the turn as it was judged, should the turn end meanwhile (`sayer`).
        const say = /** @type {BridgeTurn} */ (turn).sayer();
        // One that offers no allow-once but an always is asked about in every mode but Full access, its card saying so:
        // the grant would stay in the agent, past the switch's later verdicts, so only a yes takes it, or Full access,
        // which runs every call. One Claude Code's pre-tool
        // hook judged already (`#preToolAnswer`) is that judgement — the switch's run or the person's yes there, which
        // the hook left to Claude Code's own settings, or the card still standing there that the hook handed over as
        // its time ran out or it was hung up —, never a second card for the same call. Claimed, it is this ask's alone:
        // only its withdrawal or the turn's end takes the card down. An ask that offers only an always is asked on a card
        // of its own, which says so: the hook's card goes at once, never two up for one call.
        const held = callId ? this.#preJudged.get(/** @type {BridgeTurn} */ (turn))?.get(String(callId)) : null;
        const pre = held && !onlyAlways ? held : null;
        if (held) {
          this.#preJudged.get(/** @type {BridgeTurn} */ (turn))?.delete(String(callId));
          clearTimeout(held.grace);
          if (!pre) held.withdraw();
        }
        if (pre) {
          if (signal?.aborted) pre.withdraw();
          else signal?.addEventListener("abort", pre.withdraw, { once: true });
        }
        const j = pre ? await pre.judging : await this.judged(/** @type {BridgeTurn} */ (turn), calls, { agent: agentName, what, call: callId, signal, always: onlyAlways });
        if (pre) signal?.removeEventListener("abort", pre.withdraw);
        if (j.outcome === "refused" && j.text) refusedText = j.text;
        // A no that says why, in the words Filament's own loop gives its model for it (as `#preToolAnswer` does).
        if (j.outcome === "declined" && j.words) refusedText = declinedWords(j.words);
        toldByTurn = !!j.told;
        // An always is taken only where the switch ran the call knowing it was one (`always` above): on a yes, or under
        // Full access.
        const option = j.outcome === "cancelled" ? null : optionFor(options, j.outcome === "run") || (j.outcome === "run" && onlyAlways ? alwaysOf(options) : null);
        d = pick(option);
        how = `the session's switch (${j.mode}): ${j.outcome}`;
        // A request the agent withdrew is the agent's to end.
        if (j.outcome === "refused" || j.outcome === "declined") kept = { how: j.outcome, why: j.outcome === "refused" ? String(j.why || "") : "" };
        else if (j.outcome === "cancelled" && !signal?.aborted) kept = { how: "stopped", why: "" };
        else if (j.outcome === "run" && !option) {
          kept = { how: "refused", why: "Filament, as the agent offered no allow it could take" };
          say({ type: "note", text: `permission: ${agentName} offered no allow Filament could take — not run` });
        } else if (j.outcome === "run" && String(option?.kind || "").toLowerCase() === "allow_always")
          say({ type: "note", text: `permission: ${agentName} keeps this always-allow for the rest of its session, ${j.asked ? "on the person's yes" : `as ${j.mode === "auto" ? "Full access" : `${j.mode} mode`} runs it`}` });
      } else if (calls === "plan") {
        asked = true;
        // Claude asks it in its own words ("Ready to code?"); another agent's plan is said by what it asks to do.
        const ask = String(params?._meta?.permission?.title || "") || `${agentName} wants to ${describeToolCall(tc)}`;
        const form = fromAgentPlan({ title: ask, plan: planWords(tc), call: callId, options, agent: agentName });
        d = toPermission(await this.askPerson(turn, form, { signal }));
        how = d.outcome.outcome === "selected" ? "asked on the page" : "asked on the page (no answer)";
        if (d.outcome.outcome === "selected") this.#planAnswered(/** @type {BridgeTurn} */ (turn), options.find((o) => o?.optionId === d.outcome.optionId));
      } else if (askingPolicy(policy) && turn && !turn.done && turn.bridge !== "off" && turn.clientTools.has("ask")) {
        asked = true;
        const question = `${agentName} wants to ${describeToolCall(params.toolCall)}. Allow it?`;
        const call = turn.clientTools.buildAsk({ question, header: "Permission", options });
        try {
          const optionId = await this.askClient(turn, {
            kind: "permission",
            call,
            parse: (text) => ClientToolset.parseAskAnswer(text, options, question, turn.clientTools.askShown(options)),
          });
          d = optionId
            ? { outcome: { outcome: "selected", optionId } }
            : { outcome: { outcome: "cancelled" } };
          how = optionId ? "asked the user" : "asked the user (no clear answer)";
        } catch (/** @type {any} */ e) {
          d = { outcome: { outcome: "cancelled" } };
          how = `asked the user (${e.message})`;
        }
      }
      if (!d) {
        // A word that is none of the policies, with nobody to ask, is refused as `reject` refuses (`choosePermission`).
        d = choosePermission(policy === "ask" ? "allow-once" : policy, params);
        // An agent that offers only to always allow it is allowed nothing, and nothing is said as allowed once.
        if (policy === "ask" && d.outcome.outcome === "selected") {
          how = "ask (client has no question tool; allowed once)";
          if (turn && !turn.done) noteUnanswerable(turn);
        } else if (!isPolicy(policy)) how = `"${policy}", none of the policies: nobody to ask, refused`;
      }
      // A call the person's or the policy's answer keeps from running: a reject declines it when the person chose it
      // and refuses it when the policy did (as does the policy's cancel, when the option it wants isn't offered). A
      // question nobody answered is the turn's to end. A refusal of Filament's own above has said its why.
      if (!kept && !Array.isArray(calls) && calls !== "hand") {
        const chosen = d.outcome.outcome === "selected" ? options.find((o) => o?.optionId === d.outcome.optionId) : null;
        if (chosen ? /^reject/i.test(String(chosen.kind || "")) : !asked) kept = asked ? { how: "declined", why: "" } : { how: "refused", why: policyRefused(policy) };
      }
      // Kept from running with no reject chosen: ACP's `cancelled` says the whole prompt turn was
      // cancelled, and an agent that follows it ends its turn there (the owner's of 11-25, on Read-only). A refusal or a
      // no takes the agent's reject for this once where it offers one (a policy that wanted an allow it didn't offer) —
      // never its always, which would refuse the kind for the rest of the session whatever the mode becomes —, and is
      // the request failing where it offers none, in words its agent can hand its model; a question nobody answered
      // stays a cancel, as does a request the agent withdrew.
      const keptBack = !!kept && kept.how !== "stopped" && d.outcome.outcome === "cancelled" && !signal?.aborted;
      const reject = keptBack ? options.find((o) => /^reject_once$/i.test(String(o?.kind || ""))) : null;
      if (reject) d = { outcome: { outcome: "selected", optionId: reject.optionId } };
      const failing = keptBack && !reject;
      // A reject says why in its `_meta` (ACP's answer has no words of its own), for an agent that reads them.
      if (kept?.how === "refused" && kept.why && d.outcome.outcome === "selected") d = { ...d, _meta: { filament: { refused: kept.why.replace(/,\s*$/, "") } } };
      if (failing) how = `${how}; no reject offered, so the request fails rather than cancel the turn`;
      this.#permissionSaid(upstream.id, how, params?.toolCall, /** @type {{ optionId?: string }} */ (d.outcome).optionId || d.outcome.outcome);
      const end = kept;
      // How the asks since the turn's last prompt kept their calls, the strictest of them (`KEPT_ENDS`), for an agent that
      // ends its turn there as a cancel of its own (`keptEnd`): an ask its agent withdrew keeps nothing.
      if (turn && !turn.done && end && !signal?.aborted) turn.keptLast = strictestKept(turn.keptLast, end.how);
      // Its card ends as the loop's would: one the person's objection refused, vetoed.
      const shown = end?.how === "refused" && ruled?.how === "vetoed" ? /** @type {const} */ ("vetoed") : end?.how;
      if (end && shown && callId) this.#toTurn(params.sessionId, (read, from) => read.notRun(callId, shown, end.why, from));
      const words = end?.how === "refused" ? refusedText || `Not run: ${end.why || "Filament"} refused it.` : end?.how === "declined" ? refusedText || null : null;
      // In a harness chat, a refusal of the switch's — or the person's no with their words — reaches the agent's model
      // as the user's denial alone, whatever the answer carries (the trait `refusal.metaReachesModel`), where no hook of
      // Filament's before the call said them already (`#ruledAtHook`): its words carry the turn on once its prompt ends
      // — at once where its own program ends its turn there (`refusalEndsTurn`) — as the loop's model reads them in the
      // call's result (`refusedPrompt`). A request that fails says them itself (`failing`), and a turn that tells them by
      // a note of its own (`toldByTurn`: a worker's fence, its held plan, its lead's no) says them with that note. A bare
      // no needs none: the agent's own words for it say the user denied it. A refusal of the turn's own rules whose words
      // go no other way never reached its model: an objection among them stays the person's (`ruledHeard`).
      const hookSaid = !!callId && !!turn && !!this.#ruledAtHook.get(turn)?.has(String(callId));
      if (words && turn?.permits && turn.carriesOn && !turn.done && (readProfile(p.initResult, confirmedOf(upstream)).refusalEndsTurn || (!hookSaid && !failing && !toldByTurn)))
        turn.untold.push({ what: Array.isArray(calls) ? askedWhat(calls, tc) : describeToolCall(tc), text: words, ...(ruledHeard ? { heard: ruledHeard } : {}) });
      else /** @type {((ok: boolean) => void) | null} */ (ruledHeard)?.(false);
      if (failing && end) throw Object.assign(new Error(words ?? "Not run: the person declined it."), { code: -32000 });
      return d;
    };
    // Asked as the agent would ask it without Filament's own hook's words (Grok Build's, grok-ask.js).
    p.onRequest("session/request_permission", (/** @type {any} */ params, /** @type {{ signal: AbortSignal }} */ ctx) => this.#answering(params?.sessionId, () => permission(withoutOwnAsk(params), ctx)));
    for (const method of [
      "fs/read_text_file",
      "fs/write_text_file",
      "terminal/create",
      "terminal/output",
      "terminal/wait_for_exit",
      "terminal/kill",
      "terminal/release",
    ])
      p.onRequest(method, (params) => (JUDGED_SERVICES.has(method) ? this.#answering(params?.sessionId, () => this.#clientService(p, upstream, method, params || {})) : this.#clientService(p, upstream, method, params || {})));
    // Cursor's own extensions (CURSOR_ANSWERS) name only their call: the turn that drew the call reads them.
    for (const method of Object.keys(CURSOR_ANSWERS)) p.onRequest(method, (params) => this.#callExtension(method, params || {}));
    // What an agent asks the person (HarnessV3-ACP AC2-4): ACP's elicitation (a form, or a link to open), Cursor's
    // questions and the plan it proposes, Grok Build's questions. The signal ends the wait when the agent withdraws its
    // question.
    p.onRequest("elicitation/create", (params, { signal }) => this.#elicit(agentName, params || {}, signal));
    // Grok Build's own question (read offline on 1.0.96): one Filament can't show, or nobody could answer, fails in
    // words, which Grok tells its model as the client's, never as the person's no.
    p.onRequest("_x.ai/ask_user_question", async (params, { signal }) => {
      const turn = await this.#turnFor(params?.sessionId);
      // Where nobody is to be asked it — a sub-agent's, or a chat whose person switched ask off — its call is refused at
      // its ask (held-calls.js), and here too, should Grok run it unasked: its own rules run it where Filament's hook failed
      // (acp/grok-ask.js). In the refusal's words, which Grok tells its model as the client's failure.
      const held = turn ? grokRefusal("ask_user_question", params, { ...this.#heldAt(turn, p), launch: false, agentsChat: false }) : null;
      if (held) {
        turn?.sayer()({ type: "note", text: `permission: ${agentName} asked its question unasked by Filament's hook — refused: ${held.why}` });
        throw Object.assign(new Error(held.text), { code: -32000 });
      }
      const form = fromGrokQuestion(params || {}, { agent: agentName });
      if (typeof form === "string") {
        this.unaskable(turn, "a question", form, "Failed");
        throw Object.assign(new Error(`Filament could not ask it: ${form}`), { code: -32602 });
      }
      const out = toGrokQuestion(form, await this.askPerson(turn, form, { signal }));
      if ("fails" in out) throw Object.assign(new Error(`Filament could not ask it: ${out.fails}`), { code: -32000 });
      return out;
    });
    p.onRequest("cursor/ask_question", async (params, { signal }) => {
      const turn = this.#callTurn(params?.toolCallId);
      const form = fromCursorQuestion(params || {}, { agent: agentName });
      if (typeof form !== "string") return toCursorQuestion(form, await this.askPerson(turn, form, { signal }));
      this.unaskable(turn, String(params?.title || "a question"), form, "Skipped");
      return { outcome: { outcome: "skipped", reason: `Filament could not ask it: ${form}` } };
    });
    p.onRequest("cursor/create_plan", async (params, { signal }) =>
      toCursorPlan(await this.askPerson(this.#callTurn(params?.toolCallId), fromCursorPlan(params || {}, { agent: agentName }), { signal })),
    );
    // Grok Build's plan exit (probed offline on 1.0.96 and 2.0.15), which its exit_plan_mode, 2.0's CreatePlan and its
    // SwitchMode to its agent mode each send naming only their call (`planExit`): put to the person as a plan answered
    // with one of Grok's own ways on (asks.js `fromGrokPlan`). A yes, or the plan dropped, leaves plan mode for Grok's
    // agent mode, as its session then says; a way to keep planning keeps it in plan mode through the turns that follow,
    // as for Claude (`conv.keepPlan`, AC3-3) — its turn going on to its model's reply, which Grok tells that the person
    // wants the plan changed. Unanswered, it plans on.
    p.onRequest("_x.ai/exit_plan_mode", async (params, { signal }) => {
      const turn = await this.#turnFor(params?.sessionId);
      const exit = this.#callSession.get(String(params?.toolCallId || ""))?.planExit ?? null;
      const form = fromGrokPlan(params || {}, { agent: agentName, exit });
      const out = toGrokPlan(form, await this.askPerson(turn, form, { signal }));
      if (turn?.permits && !turn.done && turn.conv) turn.conv.keepPlan = out.outcome === "cancelled";
      return out;
    });
    p.on("notification", (method, params) => {
      if (method === "session/update") {
        // Its program's word that it knows no tool by a name this process was started without is the record's, not the
        // reply's (own-agents.js).
        const unknown = heldUnknownSaid(upstream, params, p.heldNames);
        if (unknown) {
          this.log("warn", `[acp] ${unknown}`);
          this.#toTurn(String(params?.sessionId || ""), (read) => read.note(unknown));
        } else this.#onUpdate(modeSaidAsText(params), p);
        const u = params?.update;
        if (u?.sessionUpdate === "usage_update" && u._meta?.["_claude/rateLimit"]) this.#heardLimits(upstream, u._meta["_claude/rateLimit"], "usage_update");
      }
      // Claude's raw SDK messages, asked for when its session opened (HarnessV3-ACP AC1-2), for the turn's reader and
      // for the model cycles they mark (AC3-9). The adapter sends a turn's under the session it prompted, its
      // sub-agents' too (marked by `parent_tool_use_id`). A window of the plan is the account's, not the turn's.
      else if (method === "_claude/sdkMessage") {
        const m = params?.message;
        if (m?.type === "rate_limit_event") this.#heardLimits(upstream, m.rate_limit_info, "rate_limit_event");
        else if (m && typeof m === "object") {
          const sid = String(params?.sessionId || "");
          this.#heardCycle(sid, m);
          if (m.type === "result") this.#heardRun(p, sid, m);
          else if (m.type === "conversation_reset") this.#heardReset(p, sid);
          // Work while it runs is the running turn's alone: between turns the session's tasks say it.
          if (isProgressFrame(m)) this.#listeners.get(this.#rootOf(sid))?.raw(m);
          else
            this.#toTurn(sid, (read) => read.raw(m), {
              starts: m.type === "system" && m.subtype === "status" && m.status === "requesting",
              ends: m.type === "result",
            });
        }
      } else if (method === "_auth/status_update" && params?.authStatus) this.#heardIdentity(upstream, params.authStatus);
      // The person followed a link the agent asked them to open through (HarnessV3-ACP AC2-4): its wait ends, opened.
      else if (method === "elicitation/complete") this.#links.get(String(params?.elicitationId || ""))?.abort({ outcome: "accepted" });
    });
    // A close Claude Code may still be saving as it exits is cut short with the process that ends it: as Filament ends
    // the process, before its exit comes, and as it exits by itself.
    p.on("ended", () => this.#closesCut(p));
    // Its sub-agents' sessions and its calls end with it, once the last of what it said is read.
    p.on("close", () => this.#letGoKept(p));
    p.on("exit", () => {
      // The commands Filament runs for the agent end with it: nobody would read them, or stop them (the bug report's
      // L23).
      this.#endTerminals(p);
      this.#closesCut(p);
      // No session opens where it was sent with it once it is gone (`#homeOf`).
      for (const [sid, at] of this.#sentTo) if (at === p) this.#sentTo.delete(sid);
      if (this.procs.get(key) === p) this.procs.delete(key);
      // A newer process under the same key holds its chats now (this one was let go of, `letGo`): they stay with it.
      if (this.procs.has(key)) return;
      for (const c of this.convs.values())
        if (c.procKey === key) {
          c.procKey = null;
          // An agent that exited on its own may have ended Claude Code's process so too, which writes totals Filament
          // never read: what the session's transcript saved is not known. One Filament ended had its tree killed.
          if (!p.ended) c.saved = null;
          this.#forgetBetween(c.sessionId, { proc: p, chat: c });
        }
    });
    this.procs.set(key, p);
    if (sid) this.#sentTo.set(sid, p);
    if (turn) turn.proc = p;
    if (turn && own) turn.procFor = sid;
    if (opens && own) this.#opening.set(opens, { p, sid, conv: own });
    starting(p);
    this.log("info", `[acp] started ${p.spec.resolved} ${args.join(" ")}`);
    /** @type {any} */
    let init;
    try {
      init = await this.#initialize(p, upstream, waiting);
    } catch (e) {
      this.startHeard(upstream.id, acp.command || "agent", p, e);
      throw e;
    }
    this.startHeard(upstream.id, acp.command || "agent", p);
    // `authenticate` is opt-in: agents use the login they already have, and some (Gemini) open a browser login
    // page when asked, which must never happen as a side effect of listing models.
    const auth = authenticateMethod(init);
    if (auth && acp.authenticate === true) {
      try {
        await p.request("authenticate", { methodId: auth }, turn ? 0 : 15000, signal);
      } catch (/** @type {any} */ e) {
        this.log("debug", `[acp] authenticate (${auth}) skipped: ${e.message}`);
      }
    }
    return p;
  }

  // session/new (or load) with the one retry ACP asks for: on "authentication required" call `authenticate` with the
  // agent's first non-terminal method (it uses the login the CLI already has) and try again; if that fails too, the
  // error names the command that logs in, instead of a bare JSON-RPC code. No clock: the turn's stop (`signal`) ends
  // the wait (HarnessV3-FailurePoints §4 B).
  /** @param {any} proc @param {any} upstream @param {string} method @param {any} params @param {{ signal?: AbortSignal | null }} [o] */
  async newSession(proc, upstream, method, params, { signal = null } = {}) {
    // A session the agent opens after a stop cut the wait for it is held by nothing: let go of (HarnessV4_Tasks B9).
    const late = (/** @type {any} */ res) => void this.#closeSession(proc.key, String(res?.sessionId || ""));
    try {
      const res = await proc.request(method, params, 0, signal, late);
      this.#gaveHooks(proc, params);
      this.#sessionOp(upstream, method, res?.sessionId);
      this.#heardTier(upstream, res);
      return res;
    } catch (/** @type {any} */ e) {
      if (!(
        e.code === -32000 ||
        /auth(entication)? required|not (logged|signed) in|unauthori[sz]ed/i.test(e.message)
      ))
        throw e;
      const m = authenticateMethod(proc.initResult);
      // `authenticate` can open a browser or start a device flow (Gemini's does): only when the upstream opted in.
      if (m && upstream.acp?.authenticate === true) {
        try {
          await proc.request("authenticate", { methodId: m }, 0, signal);
          const res = await proc.request(method, params, 0, signal, late);
          this.#gaveHooks(proc, params);
          this.#sessionOp(upstream, method, res?.sessionId, { afterAuth: true });
          this.#heardTier(upstream, res);
          return res;
        } catch (/** @type {any} */ e2) {
          if (signal?.aborted) throw e2;
          throw Object.assign(
            new Error(
              `${agentTitle(upstream)} is not signed in (${e2.message.replace(/^Internal error\s*/i, "").slice(0, 120)}). ${signInAdvice(upstream, process.platform)}, then try again.`,
            ),
            { code: "ACP_AUTH" },
          );
        }
      }
      throw Object.assign(
        new Error(
          `${agentTitle(upstream)} is not signed in. ${signInAdvice(upstream, process.platform)}, then send your message again.`,
        ),
        { code: "ACP_AUTH" },
      );
    }
  }

  #listeners = new Map(); // sessionId -> fn
  /**
   * The sessions writing Filament's summary (HarnessV3-ACP AC5-4), and the forks weighing the person's note (k16), by
   * which: what they ask is refused, nothing written or run. A summary reads what it needs as Filament's own work; a
   * fork that weighs reads only what its hooks let it (`#weighHook`).
   * @type {Map<string, "summary" | "weigh">}
   */
  #writing = new Map();
  /**
   * The forks that only read, by the token of the address each was given (sessions.js `forkGiven`): one weighing the
   * person's note beside a running turn (k16, `weigh`), the turn it was forked under its `parent`; one writing Filament's
   * summary (AC5-4, `summary`), under no turn. Each its conversation, that token, whether a hook of its has reached
   * Filament (`heard`), and whether it was stopped at its first output for want of one (`hookless`, `#mustHear`).
   * @type {Map<string, { kind: "weigh", conv: any, parent: LiveTurn, token: string, heard: boolean, hookless: boolean } | { kind: "summary" | "question", conv: any, token: string, heard: boolean, hookless: boolean }>}
   */
  #forksAt = new Map();
  /**
   * What is done at the first output of a fork that only reads, by its session (`#onUpdate`): one none of whose hooks
   * has reached Filament by then is stopped. Claude asks its hooks as its prompt starts (`UserPromptSubmit`), before its
   * model's first call, and waits for their answer: output with none heard is a fork whose hooks reach nobody, where its
   * hook before a call refuses nothing and a call the person's own rules run unasked would run.
   * @type {Map<string, () => void>}
   */
  #mustHear = new Map();
  /**
   * The calls Claude Code's pre-tool hook had the session's switch judge (`#preToolAnswer`), by the turn and the call's
   * id: the agent's own ask for one of them, which follows where its own rules still ask, or where the hook handed over
   * a card still standing, takes that judgement (`withdraw` takes the card down, should that ask be withdrawn; `grace`,
   * the wait for that ask once the hook handed the card over, past which nothing will claim it).
   * @type {WeakMap<LiveTurn, Map<string, PreJudged>>}
   */
  #preJudged = new WeakMap();
  /**
   * The calls whose hook before them brought them to the turn's own rules — Claude Code's or Codex's (`#hookAnswer`),
   * Antigravity's where the switch reads the call (`#agyHookAnswer`) —, by the turn and the call's id: they met them
   * there, so its ask for one of them puts it to them no second time (`#askRuled`). A call whose hook reached no turn
   * (a cycle the agent began by itself, before its turn opened; a hook its settings kept from it) meets them at its ask.
   * @type {WeakMap<LiveTurn, Set<string>>}
   */
  #ruledAtHook = new WeakMap();
  /**
   * What the first of Antigravity's hooks of one event of the turn's was answered (`#agyHookAnswer`), by the turn: agy
   * runs every hooks folder its process holds at each event (the probe's `hooks.sessionsShareHooks`), each chat's that
   * went on in the session among them (`#homeOf`), each handed the same payload, and each reaches the turn on the
   * session it names, or on the one that launched the sub-agent it names (`#hookAt`). A call's by the session and the
   * call's id, which every hook before it is handed (`toolCall.id`, the id its ask carries too: the probe's
   * `hooks.sameCallId`; a sub-agent's as the stream says it, `agyCallId`), with the call it names (`same`); a
   * model call's or a turn's end's by the session, the newest of them, with the payload it came with, as agy runs one of
   * them at a time.
   * @type {WeakMap<LiveTurn, Map<string, { answer: Promise<object>, same: string }>>}
   */
  #agyAnswered = new WeakMap();
  /** The call `id` of `live` met the turn's rules at its hook (`#ruledAtHook`). @param {LiveTurn} live @param {string} id */
  #markRuled(live, id) {
    if (!id) return;
    const met = this.#ruledAtHook.get(live) || new Set();
    this.#ruledAtHook.set(live, met.add(id));
  }
  /** Whether the hooks folders no conversation holds were let go of since the bridge started (`#agyHooksFor`). */
  #hooksPruned = false;
  /** Whether Grok Build's plugin folders no conversation holds were let go of since the bridge started (`#grokAskFor`). */
  #grokAsksPruned = false;
  /** The bridge's own secret for its life, which each conversation's address at Grok Build's hook is made of (grok-ask.js `grokAskToken`). */
  #askSecret = randomBytes(32);
  /** How many of each session's requests the agent waits on are being answered now (`#answering`), by its root session. @type {Map<string, number>} */
  #asking = new Map();
  /**
   * A request the agent waits on, answered: while it is, the turn reading its session does not take the agent for idle
   * (`waitsOn`) — a sub-agent's question waits for the person while Claude's main thread rests — and once it is, the
   * quiet while starts from the answer (`touch`).
   * @template T @param {unknown} sessionId @param {() => Promise<T>} work @returns {Promise<T>}
   */
  async #answering(sessionId, work) {
    const root = this.#rootOf(String(sessionId || ""));
    this.#asking.set(root, (this.#asking.get(root) || 0) + 1);
    for (const ring of this.#askBells.get(root) || []) ring();
    try {
      return await work();
    } finally {
      const n = (this.#asking.get(root) || 1) - 1;
      if (n > 0) this.#asking.set(root, n);
      else {
        this.#asking.delete(root);
        const calm = this.#calm.get(root) || [];
        this.#calm.delete(root);
        for (const r of calm) r();
      }
      this.#listeners.get(root)?.touch();
    }
  }
  /** Who waits for the agent to wait on none of a session's requests (`#unasked`), by its root session. @type {Map<string, (() => void)[]>} */
  #calm = new Map();
  /** Who listens for the agent's requests of a session (`#asksFrom`), by its root session. @type {Map<string, Set<() => void>>} */
  #askBells = new Map();
  /**
   * Whether the agent asks the session anything from now (`came`), within `ms` (`comes`: settles at the first, or once
   * `ms` is over or the signal ends the wait), until `stop`.
   * @param {string} sessionId @returns {{ came: () => boolean, comes: (ms: number, signal?: AbortSignal | null) => Promise<boolean>, stop: () => void }}
   */
  #asksFrom(sessionId) {
    const root = this.#rootOf(String(sessionId || ""));
    let came = false;
    /** @type {(() => void) | null} */
    let wake = null;
    const ring = () => {
      came = true;
      wake?.();
    };
    const bells = this.#askBells.get(root) || new Set();
    bells.add(ring);
    this.#askBells.set(root, bells);
    return {
      came: () => came,
      comes: async (ms, signal = null) => {
        if (came || signal?.aborted) return came;
        await new Promise((r) => {
          const done = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", done);
            wake = null;
            r(undefined);
          };
          const timer = setTimeout(done, ms);
          wake = done;
          signal?.addEventListener("abort", done, { once: true });
        });
        return came;
      },
      stop: () => {
        bells.delete(ring);
        if (!bells.size && this.#askBells.get(root) === bells) this.#askBells.delete(root);
      },
    };
  }
  /**
   * Settles once the agent waits on none of the session's requests and Filament's answer to the last is on its way
   * (written as the request's handler settles, before the next turn of the event loop): what is sent then follows it.
   * `settleMs`: and none came for that long, for a request the agent sends just after what it said. A stop ends the
   * wait.
   * @param {string} sessionId @param {{ settleMs?: number, signal?: AbortSignal | null }} [o] @returns {Promise<void>}
   */
  async #unasked(sessionId, { settleMs = 0, signal = null } = {}) {
    const root = this.#rootOf(String(sessionId || ""));
    /** @type {Promise<void>} */
    const stopped = new Promise((r) => (signal?.aborted ? r() : signal?.addEventListener("abort", () => r(), { once: true })));
    for (;;) {
      while (this.#asking.has(root) && !signal?.aborted)
        await Promise.race([
          stopped,
          new Promise((r) => {
            const calm = this.#calm.get(root) || [];
            calm.push(() => setImmediate(r));
            this.#calm.set(root, calm);
          }),
        ]);
      if (!settleMs || signal?.aborted) return;
      await Promise.race([stopped, new Promise((r) => setTimeout(r, settleMs))]);
      if (!this.#asking.has(root)) return;
    }
  }
  /**
   * Each session's model cycles, as Claude's raw messages say them (HarnessV3-ACP AC3-9): whether one of the main
   * thread runs, Claude's word for its state, and the background tasks that ended — those no model call has read
   * yet, and those the running cycle reads; the tasks running now (HarnessV3-FailurePoints §5.1 item 2), and the chat
   * last told of them; and those whose status said they ended while their end (`task_notification`), which Claude's
   * own cycle answers, had not come yet (`unnoticed`, from when), for a sub-agent's turn that waits for them.
   * @type {Map<string, { running: boolean, state: string, unread: OwnTask[], reads: OwnTask[], tasks: Map<string, AgentTask>, unnoticed: Map<string, { task: AgentTask, at: number }>, chain: string | null }>}
   */
  #cycles = new Map();
  /**
   * Who waits for a session's running tasks to start or end (`#tasksOwed`), by the session: each rung once the tasks
   * that run change. @type {Map<string, Set<() => void>>}
   */
  #taskBells = new Map();
  /** How long a task whose status said it ended is owed its end (TASK_NOTICE_MS). */
  #noticeMs = TASK_NOTICE_MS;
  /**
   * What a harness chat's session said while no turn read it (AC3-9), for the turn that shows it: the pieces, whether
   * the agent's own turn was asked for and the tasks it names, whether the word to ask again came while a reader held
   * the session (`again`), and the requests that wait for a turn to judge them.
   * @type {Map<string, { items: HeldPiece[], asked: boolean, again: boolean, tasks: OwnTask[] | null, waiting: ((turn: LiveTurn | null | undefined) => void)[] }>}
   */
  #between = new Map();
  /**
   * What a harness chat's session spent between turns that no turn showed (`#keepUnshown`), by the chat, added up: the
   * chat's next turn books it, whoever's (`#bookUnshown`), or the agent's own turn that finds the session gone fails
   * with it. Kept with the session map (`SessionMap.unshown`), so a restart before that turn loses none of it.
   */
  get #unshown() {
    return this.convs.unshown;
  }
  /**
   * The figure of each session's running total its turns count from (`#ownCost`), by the agent process that holds the
   * session open: Claude's adapter says one total for a session in its process, whichever chat's turn ran on it, so
   * every chat that holds the session there (each resumed it) counts from the same figure (`from`: null where the
   * total goes on from a figure out of Filament's sight). With it, the newest total a result of the session's query
   * said since (`heard`, `#heardRun`), and what a query before it spent past the figure, which Claude's adapter
   * restarted in a fresh context before a turn booked it (`carried`: null where its start was not known), and why the
   * figure is not known where another reason than the session's opening again says it (`why`). It goes with its
   * process.
   * @type {WeakMap<object, Map<string, { from: number | null, heard: number | null, carried: number | null, why: string | null }>>}
   */
  #costSaid = new WeakMap();
  /** The session's figures in `proc`, none known before any is set, nor for no process. @param {any} proc @param {string} sessionId */
  #figuresOf(proc, sessionId) {
    if (!proc) return { from: null, heard: null, carried: 0, why: null };
    let said = this.#costSaid.get(proc);
    if (!said) this.#costSaid.set(proc, (said = new Map()));
    let f = said.get(sessionId);
    if (!f) said.set(sessionId, (f = { from: null, heard: null, carried: 0, why: null }));
    return f;
  }
  /**
   * The session's turns in `proc` count from `figure` from here: what its total said before it is booked.
   * @param {any} proc @param {string} sessionId @param {number | null} figure
   */
  #countFrom(proc, sessionId, figure) {
    Object.assign(this.#figuresOf(proc, sessionId), { from: figure, heard: null, carried: 0, why: null });
  }
  /**
   * A session opened again in `proc` for `conv`, its query going on from what its transcript saved (`queryFrom`): its
   * turns count from the total that saved (`saved.cost`), where Filament knows it and no other chat held the session
   * open there, whose query it goes on in.
   * @param {any} proc @param {any} conv
   */
  #countFromSaved(proc, conv) {
    if (conv.queryFrom !== "saved" || typeof conv.saved?.cost !== "number") return;
    for (const c of this.convs.values()) if (c !== conv && c.sessionId === conv.sessionId && c.procKey === proc.key) return;
    this.#countFrom(proc, conv.sessionId, conv.saved.cost);
  }
  /**
   * A sub-agent's own session -> the session that launched it (HarnessV3-ACP AC1-2), as long as the process it runs in
   * does (`#keptBy`). @type {Map<string, string>}
   */
  #childOf = new Map();
  /**
   * The sub-agents' sessions their agent lets Filament cancel alone while they work (ACP's sub-agents RFD, `cancel`;
   * HarnessV4_Tasks E6), the newest last: a Stop of that sub-agent, and nothing else of its agent's. Each goes as it goes
   * idle, or with its process (`#keptBy`).
   * @type {Set<string>}
   */
  #cancellable = new Set();
  /**
   * What each agent process told the bridge of its sessions' sub-agents (`#childOf`, `#cancellable`, `#agyRootOf`), by
   * key with the launching session it named, and the calls it announced that are still kept (`#callSession`): a
   * sub-agent's session and a call live in their process alone, so its end lets go of them (`#letGoKept`) — no count
   * bounds them, and none goes while its process runs.
   * @type {WeakMap<any, { subs: Map<string, string>, calls: Set<string> }>}
   */
  #kept = new WeakMap();
  /** What process `p` told the bridge of, made at its first word (`#kept`). @param {any} p */
  #keptBy(p) {
    let k = this.#kept.get(p);
    if (!k) this.#kept.set(p, (k = { subs: new Map(), calls: new Set() }));
    return k;
  }
  /**
   * Process `p` ended, the last of its output read (its `close`, so nothing it said after its exit is kept again):
   * what it told the bridge of its sub-agents goes, each where it still stands as it set it, and the calls it announced
   * — never one another process announced since, on a session they both held (`letGo`) (`#kept`). @param {any} p
   */
  #letGoKept(p) {
    const k = this.#kept.get(p);
    if (!k) return;
    this.#kept.delete(p);
    for (const [s, parent] of k.subs) {
      if (this.#childOf.get(s) === parent) this.#childOf.delete(s);
      if (this.#agyRootOf.get(s) === parent) this.#agyRootOf.delete(s);
      this.#cancellable.delete(s);
    }
    for (const id of k.calls) if (this.#callSession.get(id)?.p === p) this.#dropCall(id);
  }
  /**
   * The calls announced on session `root` and its sub-agents' (`#callSession`), by that session, until the turn that
   * reads it lets go (`#unlisten`) — what Cursor says of a call right after its end comes within it — or the process
   * that announced each ends; one announced between turns goes with the session's next turn.
   * @type {Map<string, Set<string>>}
   */
  #callsOf = new Map();
  /** The calls of session `root` go (`#callsOf`). @param {string} root */
  #letGoCalls(root) {
    for (const id of [...(this.#callsOf.get(root) || [])]) this.#dropCall(id);
  }
  /** Call `id` goes: its session (`#callSession`), from its root's calls and from its process's. @param {string} id */
  #dropCall(id) {
    const at = this.#callSession.get(id);
    if (!at) return;
    this.#callSession.delete(id);
    const calls = this.#callsOf.get(at.root);
    calls?.delete(id);
    if (calls && !calls.size) this.#callsOf.delete(at.root);
    this.#kept.get(at.p)?.calls.delete(id);
  }
  /**
   * The session a sub-agent's session belongs to: the one whose turn launched it, through any nesting — a launch that
   * names one already passed ends it there, so no loop of them holds it.
   * @param {string} sessionId
   */
  #rootOf(sessionId) {
    let s = sessionId;
    const seen = new Set([s]);
    for (let up = this.#childOf.get(s); up !== undefined && !seen.has(up); up = this.#childOf.get(s)) seen.add((s = up));
    return s;
  }
  /** The turn running on a session, or on the session that launched it: a sub-agent asks through its parent's turn. */
  #turnOf(sessionId) {
    return this.turns.get(sessionId) || this.turns.get(this.#rootOf(sessionId));
  }
  /** Whether a session, or the one that launched it, is a harness chat's: a turn of the chat ran in it. @param {string} sessionId */
  #inChat(sessionId) {
    const root = this.#rootOf(String(sessionId || ""));
    for (const c of this.convs.values()) if (c.sessionId === root && c.chain) return true;
    return false;
  }
  /**
   * A call's session, from the update that announced it, with the session at its top and the process that announced
   * it, until the turn reading its session lets go or that process ends (`#callsOf`, `#kept`) — and, where it is one of
   * Grok Build's ways out of plan mode, which (`planExit`, asks.js `grokPlanExitOf`): its plan exit names only its call.
   * @type {Map<string, { sid: string, root: string, p: any, planExit?: import("../asks.js").GrokPlanExit }>}
   */
  #callSession = new Map();
  /**
   * One of Cursor's extensions, read by the turn whose call it names; one for a call no turn is reading is answered
   * as Cursor's page documents.
   * @param {string} method @param {any} params
   */
  #callExtension(method, params) {
    const sid = this.#callSession.get(String(params.toolCallId || ""))?.sid;
    const reader = sid ? this.#listeners.get(this.#rootOf(sid)) : null;
    if (reader) return reader.ext(method, params);
    this.log("debug", `[acp] ${method} for a call no turn is reading`);
    return { outcome: { outcome: CURSOR_ANSWERS[method] } };
  }
  /** The turn a call belongs to, by the session that announced it: Cursor's questions name only their call. */
  #callTurn(toolCallId) {
    const sid = this.#callSession.get(String(toolCallId || ""))?.sid;
    return sid ? this.#turnOf(sid) : null;
  }
  /** The links an agent asked the person to open, by their elicitation's id, until the agent says one completed. */
  #links = new Map();
  /**
   * ACP's `elicitation/create` (HarnessV3-ACP AC2-4), put to the person on its session's turn: a form, or a link to
   * open, which the agent's `elicitation/complete` settles as opened. One asked outside a session (while one opens)
   * has nobody to ask, and is declined.
   * @param {string} agent @param {any} params @param {AbortSignal} signal
   */
  async #elicit(agent, params, signal) {
    const turn = await this.#turnFor(params.sessionId);
    const form = fromElicitation(params, { agent });
    if (typeof form === "string") {
      this.unaskable(turn, String(params.message || "a question"), form, "Declined");
      return { action: "decline" };
    }
    const id = form.link?.id;
    if (!id) return toElicitation(form, await this.askPerson(turn, form, { signal }));
    const opened = new AbortController();
    this.#links.set(id, opened);
    try {
      return toElicitation(form, await this.askPerson(turn, form, { signal: AbortSignal.any([signal, opened.signal]) }));
    } finally {
      if (this.#links.get(id) === opened) this.#links.delete(id);
    }
  }
  /** A session's update from agent process `p`. @param {any} params @param {any} p */
  #onUpdate(params, p) {
    const sid = params?.sessionId;
    const u = params?.update || {};
    // A sub-agent's session is announced on the session that launched it; from then on its updates reach that turn's
    // reader, marked as the sub-agent's. Claude's adapter says it in ACP's sub-agents RFD from 0.93 (`subagent_update`,
    // the child's id its `sessionId`, which reports its state there too), where it said `subagent_spawned` before.
    const child = u.sessionUpdate === "subagent_spawned" ? u.subagentSessionId : u.sessionUpdate === "subagent_update" && u.sessionId !== sid ? u.sessionId : null;
    if (typeof child === "string" && child) {
      this.#childOf.set(child, sid);
      this.#keptBy(p).subs.set(child, sid);
      if (u.sessionUpdate === "subagent_update") this.#heardChild(child, u);
    }
    const first = MODEL_SAID.has(u.sessionUpdate) ? this.#mustHear.get(sid) : null;
    if (first) {
      this.#mustHear.delete(sid);
      first();
    }
    // A call's session, for the questions that name only their call, kept by the session it belongs to (`#callsOf`);
    // the way out of plan mode it is, read as it is first announced (Grok Build's plan exit is all that reads it).
    if (u.sessionUpdate === "tool_call" && u.toolCallId) {
      const id = String(u.toolCallId);
      const root = this.#rootOf(sid);
      this.#dropCall(id);
      const planExit = grokPlanExitOf(u);
      this.#callSession.set(id, { sid, root, p, ...(planExit ? { planExit } : {}) });
      let calls = this.#callsOf.get(root);
      if (!calls) this.#callsOf.set(root, (calls = new Set()));
      calls.add(id);
      this.#keptBy(p).calls.add(id);
    }
    this.convs.absorbUpdate(sid, u, { replay: this.#replaying.has(sid) });
    if (u.sessionUpdate === "tool_call_update") this.#heldTask(sid, u);
    if (u.sessionUpdate === "current_mode_update") this.#modeMoved(sid, String(u.currentModeId || u.modeId || ""));
    // A loaded session's replay is its history, no turn's (`#reattach`).
    if (this.#replaying.has(sid)) this.#replaying.set(sid, Date.now());
    else this.#toTurn(sid, (read, from) => read(u, from), { work: drawsWork(u) });
  }
  /**
   * The person's answer to the plan an agent proposes (HarnessV3-ACP AC3-3), as the agent acts on it. A way to keep
   * planning: Claude's adapter ends the turn, which isn't a cancel (`out.planBack`), and the agent stays in its plan
   * mode through the turns that follow (`conv.keepPlan`, which configure.js reads). A yes leaves plan mode: Claude's
   * plain yes for `default`, which its adapter doesn't publish; another yes for a mode the agent says, which
   * `#modeMoved` turns back to the turn's asking mode where it differs.
   * @param {LiveTurn} turn @param {any} option  the agent's option the person chose
   */
  #planAnswered(turn, option) {
    const conv = turn.conv;
    if (/^reject/i.test(String(option?.kind || ""))) {
      turn.planBack = true;
      conv.keepPlan = true;
      return;
    }
    conv.keepPlan = false;
    if (option?.optionId === "exit-plan-default") conv.mode = "default";
    else turn.planMode = askingMode(conv);
  }
  /**
   * The agent moved its own mode while a harness turn runs on its session (HarnessV3-ACP AC3-3). Into plan mode —
   * Claude's own EnterPlanMode — it plans on through the turns that follow, until its plan is accepted. Moved on by a
   * yes to its plan into a mode other than the turn's asking one (Claude's fresh context starts in its own mode that
   * decides by itself), it is turned back, on the record: the session's switch still answers what it asks to do.
   * @param {string} sessionId @param {string} mode
   */
  #modeMoved(sessionId, mode) {
    const turn = this.turns.get(sessionId);
    if (!turn?.permits || turn.done || !turn.conv || !mode) return;
    const conv = turn.conv;
    if (mode === "plan") {
      conv.keepPlan = true;
      return;
    }
    const back = turn.planMode;
    turn.planMode = null;
    if (!back || mode === back) return;
    // Its note goes to the request that read the turn as the mode moved, should the turn end meanwhile (`sayer`).
    const say = turn.sayer();
    turn.proc.request("session/set_mode", { sessionId: conv.sessionId, modeId: back }, MODE_BACK_MS).then(
      () => {
        conv.mode = back;
        say({ type: "note", text: `acp: mode ${back} again: the agent started on its plan in its own ${mode} mode; in a harness session it asks before it acts, and the session's switch answers` });
      },
      (/** @type {any} */ e) => say({ type: "note", text: `acp: mode ${back} not applied after the agent started on its plan (${e.message}): it runs in its own ${mode} mode until this turn ends` }),
    );
  }
  /**
   * The reader of the turn a session's word belongs to, handed to `fn` with whose word it is: a sub-agent's session
   * reaches the turn that launched it. With no turn reading, a harness chat's session holds the word for the turn that
   * shows it (`#hold`, HarnessV3-ACP AC3-9): `starts` and `ends` say it begins or ends a model cycle of the main
   * thread, `work` that it is work a turn draws. Another session's work between turns is nobody's, and logged.
   * An own turn reads its one cycle: from the model cycle that begins after it is over, the session holds what it says
   * as it would between turns (`#pastOwn`), for a turn of its own that the own turn's end asks for (`ownAgain`).
   * A request the agent waits on (`asks`) draws a turn whoever asked and whether or not a cycle runs: a sub-agent Claude
   * launched in the background asks after the turn that launched it ended, with no cycle of Claude's running, and only
   * a turn's switch may answer it (the owner's list of 11-08).
   * @param {string} sessionId @param {(read: any, from: { subagent: string } | null) => void} fn
   * @param {{ starts?: boolean, ends?: boolean, work?: boolean, asks?: boolean }} [o]
   */
  #toTurn(sessionId, fn, { starts = false, ends = false, work = false, asks = false } = {}) {
    const root = this.#rootOf(sessionId);
    const from = root === sessionId ? null : { subagent: sessionId };
    const read = this.#listeners.get(root);
    if (read && !this.#pastOwn(root, starts)) return void fn(read, from);
    // The agent's own work draws its own turn while a cycle of its own runs: Claude's, as its raw messages say it, and the
    // one an agent goes on with in a prompt a turn let go of (`HeldPrompt`), as its command ended. Only where something
    // ends that turn: Claude's cycle its result, that prompt its answer — what an agent says with neither (the chat's
    // next prompt took the held one over) waits for the chat's next turn.
    const chat = this.#chatOf(root);
    const heldAnswer = !!chat?.held?.answer;
    const endable = heldAnswer || !!(chat?.procKey && readProfile(this.procs.get(chat.procKey)?.initResult).rawMessages);
    const draws = (asks && endable && !this.#writing.has(root)) || (work && !from && (!!this.#cycles.get(root)?.running || heldAnswer));
    if (!this.#hold(root, { read: (r) => fn(r, from), starts, ends, draws }) && work)
      this.log("debug", `[acp] ${String(root).slice(0, 8)}: the agent worked between turns; no harness chat shows this session's own turns`);
  }
  /**
   * Whether what a harness chat's session says now is past the one cycle the own turn reading it shows (AC3-9): that
   * cycle is over (`ownOver`), and the session holds something past it already — once it holds, it holds all that comes
   * after — or this word begins a model cycle (`starts`) that is not the turn's to read on into for words it queued
   * (`readsOn`). Such a word is held for the next turn, and a request that comes with it waits for that turn
   * (`#turnFor`).
   * @param {string} root @param {boolean} [starts]
   */
  #pastOwn(root, starts = false) {
    const read = this.#listeners.get(root);
    if (!read?.ownOver?.()) return false;
    return !!this.#between.get(root)?.items.length || (starts && !read.readsOn());
  }
  /**
   * One of Claude's raw messages, as it moves the session's model cycles (AC3-9): a background task that ended, a model
   * call of the main thread beginning (it reads every task that ended before it), Claude's state, a cycle's result —
   * messages the SDK never marks as a sub-agent's, which it does only for assistant and user messages.
   * @param {string} sessionId @param {any} m
   */
  #heardCycle(sessionId, m) {
    let c = this.#cycles.get(sessionId);
    if (!c) this.#cycles.set(sessionId, (c = { running: false, state: "", unread: [], reads: [], tasks: new Map(), unnoticed: new Map(), chain: null }));
    const sys = m.type === "system" ? String(m.subtype || "") : "";
    const had = c.tasks.size;
    const owed = c.unnoticed.size;
    if (sys.startsWith("task_") && this.#heardTask(sessionId, c, sys, m)) this.#saidTasks(sessionId, c);
    // A waiter goes on once this message's handler is done, its turn's reader having read it (the caller hands it on at
    // once): it reads Claude as it is then.
    if (c.tasks.size !== had || c.unnoticed.size !== owed) for (const ring of [...(this.#taskBells.get(sessionId) || [])]) ring();
    if (sys === "task_notification" && !m.skip_transcript && !m.ambient)
      c.unread = [...c.unread, { id: String(m.task_id || ""), status: String(m.status || ""), summary: String(m.summary || "").trim().slice(0, 600) }].slice(-OWN_TASKS);
    else if (sys === "status" && m.status === "requesting") {
      c.reads = (c.running ? [...c.reads, ...c.unread] : c.unread).slice(-OWN_TASKS);
      c.unread = [];
      c.running = true;
    } else if (sys === "session_state_changed") {
      c.state = String(m.state || "");
      // Idle is the turn's end as Claude's adapter reads it, a result or none (its issue #825: a model stream dropped
      // mid-turn ends with no result): no cycle runs on, and none is on its way for the chat (`ownComing`).
      if (c.state === "idle") c.running = false;
    } else if (m.type === "result") c.running = false;
  }
  /**
   * One of Claude's results in a session the process `p` holds (AC1-2), read against the session's running totals on
   * each conversation that holds it there. The Claude session it names is its run's (`runOf`): a result that names
   * another than the run before it comes from a fresh conversation — Claude's adapter restarts the session's query in a
   * fresh context, as when a plan is accepted with one, under a Claude session of its own — whose running total began
   * from nothing: the figure the session's turns count from (`#costSaid`) is nothing, and so is the reading, and what
   * the query before spent past that figure — up to the newest total its results said — is carried to the next figure
   * a turn books. Its `total_cost_usd` is the newest total of the session's (`heard`), a crashed run's zeroed one none.
   * Its `modelUsage` is the totals by model (`usageSaid`), and what it grew by over the reading before is the result's
   * own, every call's (`ledgerSpend`). A query whose first result this is (`queryFrom`, said as the session opened, or
   * a place among its run's results, `result_index`, not past the newest heard) began from nothing where the session is
   * new, else from what its transcript saved, which Claude Code writes as its process exits on its own (`saved`): where
   * the session opened again outside this process, what the conversation knows of that (null where nothing tells it),
   * and where Claude's adapter restarted the query itself, the totals of the one it closed, which that close wrote.
   * Totals below what the transcript saved, by model or in cost, did not go on from it — Claude Code ended before it
   * wrote them at the close Filament knows of — and where they began is not known (`unsaved`).
   * Claude's adapter lists the rows of such a first result as its main loop's alone (`mainOnly`); a fresh one's it
   * counts from nothing, as Filament does.
   * @param {any} p @param {string} sessionId @param {any} m
   */
  #heardRun(p, sessionId, m) {
    const of = typeof m.session_id === "string" ? m.session_id : "";
    const at = typeof m.result_index === "number" ? m.result_index : null;
    const reading = readingOf(m.modelUsage);
    const total = typeof m.total_cost_usd === "number" && m.total_cost_usd > 0 ? m.total_cost_usd : null;
    /** @type {{ grew: any, mainOnly: boolean } | null} */
    let seen = null;
    let restarted = false;
    let unsaved = false;
    for (const c of this.convs.values()) {
      if (c.sessionId !== sessionId || c.procKey !== p.key) continue;
      const fresh = !!(of && c.runOf && c.runOf !== of);
      if (fresh) Object.assign(c, { usageSaid: {}, saved: null, queryFrom: "" });
      restarted ||= fresh;
      const from = c.queryFrom || "";
      const anew = !!from || (at != null && c.runAt != null && at <= c.runAt);
      const below = from === "saved" && !!c.saved && ((!!reading && fellBelow(reading, c.saved.usage || {})) || (total != null && typeof c.saved.cost === "number" && total < c.saved.cost));
      unsaved ||= below;
      const base = below ? null : from === "new" ? {} : from === "saved" ? (c.saved?.usage ?? null) : (c.usageSaid ?? null);
      if (below) c.saved = null;
      seen ||= { grew: reading && base ? growth(reading, base) : null, mainOnly: anew && !fresh && from !== "new" };
      if (reading) c.usageSaid = reading;
      if (of) c.runOf = of;
      if (at != null) c.runAt = at;
      c.queryFrom = "";
    }
    if (!seen) return;
    ledgerSpend.set(m, seen);
    if (restarted) this.#totalAnew(p, sessionId);
    const f = this.#figuresOf(p, sessionId);
    if (unsaved) Object.assign(f, { from: null, why: "its session opened again from a running total below the one its close was to save, which Claude Code did not write, and where that total began is out of Filament's sight" });
    if (total != null) f.heard = total;
  }
  /**
   * Claude Code began the conversation of a session the process `p` holds again (its raw `conversation_reset`: a
   * /clear, a plan's way on with a fresh context): its running totals begin again from nothing, by model and in cost,
   * for each conversation that holds it there, and its run goes on under the Claude session its next result names —
   * whose count of results, too, begins again — even where no result had named the one before, as in a session just
   * opened again.
   * @param {any} p @param {string} sessionId
   */
  #heardReset(p, sessionId) {
    let held = false;
    for (const c of this.convs.values()) {
      if (c.sessionId !== sessionId || c.procKey !== p.key) continue;
      Object.assign(c, { usageSaid: {}, saved: null, queryFrom: "", runOf: "", runAt: null });
      // A conversation begun anew empties what its agent read of its instruction files: it reads them again (k5b).
      readAgain(c, "load");
      held = true;
    }
    if (held) this.#totalAnew(p, sessionId);
  }
  /**
   * The session's running total in `p` began again from nothing: its turns count from nothing, and what its query
   * spent past the figure they counted from — up to the newest total its results said — is carried to the next figure
   * a turn books, unknown where that figure was.
   * @param {any} p @param {string} sessionId
   */
  #totalAnew(p, sessionId) {
    const f = this.#figuresOf(p, sessionId);
    const spent = f.heard == null ? 0 : f.from == null || f.carried == null ? null : f.heard < f.from ? f.heard : f.heard - f.from;
    Object.assign(f, { from: 0, heard: null, carried: spent == null || f.carried == null ? null : f.carried + spent });
  }
  /**
   * A task Claude runs beside its work, as its SDK says it (HarnessV3-FailurePoints §5.1 item 2): kept from its start
   * until it ends — its end (`task_notification`), or a change to a status that is over, which keeps it owed its end a
   * while (`unnoticed`, TASK_NOTICE_MS). A housekeeping task is nobody's to see (the SDK's `skip_transcript`,
   * `ambient`). → whether the session's running tasks changed.
   * @param {string} sessionId @param {any} c  the session's cycles @param {string} sys @param {any} m
   */
  #heardTask(sessionId, c, sys, m) {
    const id = String(m.task_id || "");
    if (!id) return false;
    if (sys === "task_started") {
      if (m.skip_transcript || m.ambient) return false;
      c.tasks.set(id, {
        id,
        kind: String(m.task_type || ""),
        description: String(m.description || "").trim().slice(0, 300),
        background: m.is_backgrounded === true,
        call: m.tool_use_id ? String(m.tool_use_id) : null,
        subagent: m.subagent_type ? String(m.subagent_type) : null,
        since: Date.now(),
        tokens: null,
        tools: null,
        lastTool: null,
        summary: null,
      });
      return true;
    }
    if (sys === "task_notification") {
      c.unnoticed.delete(id);
      return c.tasks.delete(id);
    }
    const t = c.tasks.get(id);
    if (!t) return false;
    if (sys === "task_updated") {
      const p = m.patch || {};
      if (TASK_OVER.has(String(p.status || ""))) {
        const now = Date.now();
        for (const [k, u] of c.unnoticed) if (now - u.at >= this.#noticeMs) c.unnoticed.delete(k);
        c.unnoticed.set(id, { task: t, at: now });
        return c.tasks.delete(id);
      }
      if (typeof p.description === "string") t.description = p.description.trim().slice(0, 300);
      if (typeof p.is_backgrounded === "boolean") t.background = p.is_backgrounded;
      return true;
    }
    if (sys === "task_progress") {
      const u = m.usage || {};
      if (typeof u.total_tokens === "number") t.tokens = u.total_tokens;
      if (typeof u.tool_uses === "number") t.tools = u.tool_uses;
      if (m.last_tool_name) t.lastTool = String(m.last_tool_name);
      if (m.summary) t.summary = String(m.summary).trim().slice(0, 300);
      return true;
    }
    return false;
  }
  /**
   * A session's running tasks, said to the harness chat that shows it (`onTasks`): the whole list at every change, so a
   * missed one is never stale for long. The chat is kept, so their end reaches it when the session is let go.
   * @param {string} sessionId @param {any} c  the session's cycles
   */
  #saidTasks(sessionId, c) {
    const conv = this.#chatOf(sessionId);
    const chain = conv?.chain || c.chain;
    if (!chain || !this.onTasks) return;
    c.chain = chain;
    // Whose session runs them, kept as the chat is: a chat moved off the agent is not the agent's to wake for them.
    c.upstream = conv?.upstreamId || c.upstream || null;
    try {
      this.onTasks({ chain, sessionId, upstream: c.upstream, tasks: [...c.tasks.values()].map((t) => ({ ...t, ...(this.#cancellableOf(t.id) ? { stop: true } : {}) })) });
    } catch (/** @type {any} */ e) {
      this.log("debug", `[acp] ${sessionId.slice(0, 8)}: its tasks could not be said (${e.message})`);
    }
  }
  /**
   * A sub-agent's state, as its agent says it in ACP's sub-agents RFD (`subagent_update`): one granted `cancel` can be
   * stopped alone while it works (HarnessV4_Tasks E6), until it goes idle. Its task's row says so at once.
   * @param {string} child  the sub-agent's session @param {any} u
   */
  #heardChild(child, u) {
    const state = String(u.state?.state || "");
    const had = this.#cancellable.has(child);
    if (state === "idle" || state === "unknown") this.#cancellable.delete(child);
    else if (u.capabilities && typeof u.capabilities.cancel === "object" && u.capabilities.cancel !== null) {
      this.#cancellable.delete(child);
      this.#cancellable.add(child);
    }
    if (had === this.#cancellable.has(child)) return;
    const root = this.#rootOf(child);
    const c = this.#cycles.get(root);
    if (c?.tasks.size) this.#saidTasks(root, c);
  }
  /**
   * The session of a task's sub-agent that its agent lets Filament cancel: Claude's adapter names a sub-agent's session
   * by its task's id, with `:generation:<n>` after the task was taken up again. Null for a task no such session is.
   * @param {string} taskId
   */
  #cancellableOf(taskId) {
    let found = null;
    for (const s of this.#cancellable) if (s === taskId || s.startsWith(`${taskId}:generation:`)) found = s;
    return found;
  }
  /**
   * Stop one task a harness chat's coding agent runs beside its work (HarnessV4_Tasks E6): a sub-agent whose session
   * its agent lets Filament cancel alone — the agent's turn, if one runs, and its other work go on. Its end comes as
   * its agent says it, in the tasks' list. A shell or a workflow its agent stops only for the clients it knows (Claude's
   * adapter: JetBrains AIR's), so these are not stopped here.
   * @param {string} chain  the harness chat @param {string} taskId
   * @returns {{ ok: true } | { ok: false, why: string }}
   */
  stopTask(chain, taskId) {
    for (const [sid, c] of this.#cycles) {
      const task = c.chain === chain ? c.tasks.get(taskId) : null;
      if (!task) continue;
      const child = this.#cancellableOf(taskId);
      if (!child) return { ok: false, why: `its agent lets Filament stop only a sub-agent of its own, and this is its ${task.kind === "local_bash" ? "shell" : task.kind === "local_workflow" ? "workflow" : "task"}: ask the agent to stop it` };
      const conv = this.#chatOf(sid);
      const proc = conv?.procKey ? this.procs.get(conv.procKey) : null;
      if (!proc || proc.exited) return { ok: false, why: "its agent's process is gone" };
      proc.notify("session/cancel", { sessionId: child });
      this.log("info", `[acp] ${sid.slice(0, 8)}: the person stopped its task ${taskId} (the sub-agent's session ${child})`);
      return { ok: true };
    }
    return { ok: false, why: "no such task runs in this chat now" };
  }
  /**
   * The harness chat a session's turns ran in (AC3-9), while its agent runs and marks its cycles in its raw messages
   * (Claude's adapter), or holds a prompt a turn let go of (`HeldPrompt`), in which it goes on by itself, or a call of
   * one that still runs or just ended: what it says of that call with no prompt open — the chat's next prompt took the
   * held one over (the probe's `turn.bgEndAfterTakeOver`) — waits for the chat's next turn. A session that holds what
   * it said for a turn stays the chat's until a turn takes it or it goes (`#between`), so an own turn asked again
   * (`ownAgain`) or declined finds its chat. The chat that shows the agent's own turns. Null for any other session.
   * @param {string} sessionId
   */
  #chatOf(sessionId) {
    for (const c of this.convs.values()) {
      if (c.sessionId !== sessionId || !c.chain || !c.procKey) continue;
      const p = this.procs.get(c.procKey);
      if (p && !p.exited && (readProfile(p.initResult).rawMessages || c.held || this.#between.has(sessionId))) return c;
    }
    return null;
  }
  /**
   * Hold what a harness chat's session says while no turn reads it, or past the one cycle an own turn reads (AC3-9),
   * all of it, until a turn takes it or the session goes (`#forgetBetween`): the first piece of work a cycle of the
   * agent's own draws asks for its own turn — past an own turn's cycle, that turn's end asks for it (`ownAgain`). False
   * for a session no harness chat shows.
   * @param {string} sessionId @param {HeldPiece} piece
   */
  #hold(sessionId, piece) {
    // What a session still says of a turn a Force stop let go of is no one's (`#orLetGo`): no turn is asked for it.
    if (this.#chatOf(sessionId)?.unended) return true;
    let h = this.#between.get(sessionId);
    if (!h) {
      if (!this.#chatOf(sessionId)) return false;
      this.#between.set(sessionId, (h = { items: [], asked: this.#listeners.has(sessionId), again: false, tasks: null, waiting: [] }));
    }
    h.items.push(piece);
    if (piece.draws && !h.asked) this.#askOwn(sessionId, h);
    return true;
  }
  /**
   * Ask the server for the agent's own turn (`onOwnCycle`, AC3-9), naming the background tasks the cycle reads — the
   * same ones again when it asks again for the same pieces. Without the hook, the pieces wait for the chat's next turn.
   * @param {string} sessionId @param {{ items: HeldPiece[], asked: boolean, tasks: OwnTask[] | null }} h
   */
  #askOwn(sessionId, h) {
    const conv = this.#chatOf(sessionId);
    if (!conv || !this.onOwnCycle) return;
    // An agent that marks no cycles of its own, whose held prompt a turn took meanwhile: nothing would end a turn of its
    // own, and what its session said waits for the chat's next turn.
    if (!readProfile(this.procs.get(conv.procKey)?.initResult).rawMessages && !conv.held?.answer) {
      for (const p of h.items) p.draws = false;
      return;
    }
    h.asked = true;
    h.tasks ||= this.#cycles.get(sessionId)?.reads.splice(0) || /** @type {OwnTask[]} */ (conv.held?.ended.splice(0) || []);
    try {
      this.onOwnCycle({ upstreamId: conv.upstreamId, sessionId, chain: conv.chain, model: conv.chainModel, tasks: h.tasks });
    } catch (/** @type {any} */ e) {
      this.declineOwn(sessionId, `its turn could not be asked for: ${e.message}`);
    }
  }
  /**
   * What a harness chat's session said while no turn read it (AC3-9), read by the turn that took the session: a
   * person's turn takes it all, and shows a cycle the agent began by itself before its own answer, as AC1's rest of
   * the turn does; the agent's own turn takes it up to the model cycle after the first that ended (`cycle`), as a cycle
   * on its heels draws a turn of its own (`ownAgain`). The requests that wait for a turn are the turn's once nothing is
   * left held.
   * @param {string} sessionId @param {any} reader @param {LiveTurn} turn @param {{ cycle?: boolean }} [o]
   */
  #takeHeld(sessionId, reader, turn, { cycle = false } = {}) {
    const h = this.#between.get(sessionId);
    if (!h) return;
    let cut = h.items.length;
    if (cycle) {
      const ended = h.items.findIndex((p) => p.ends);
      const next = ended < 0 ? -1 : h.items.findIndex((p, i) => i > ended && p.starts);
      if (next >= 0) cut = next;
    }
    h.tasks = null;
    for (const piece of h.items.splice(0, cut)) piece.read(reader);
    if (h.items.length) return;
    this.#between.delete(sessionId);
    for (const w of h.waiting) w(turn);
  }
  /**
   * The turn a session's request is for (AC3-9): the one running on it — unless the request comes past the one cycle
   * that turn shows, its own (`#pastOwn`) — else, while the agent's own turn is asked for and the session's words wait
   * for it, the turn that takes them, or none when nobody will.
   * @param {string} sessionId
   * @returns {Promise<BridgeTurn | null | undefined>}
   */
  async #turnFor(sessionId) {
    const root = this.#rootOf(sessionId);
    const turn = this.#turnOf(sessionId);
    if (turn && !turn.done && !this.#pastOwn(root)) return turn;
    const h = this.#between.get(root);
    if (!h?.asked) return turn;
    return new Promise((resolve) => h.waiting.push(resolve));
  }
  /**
   * The server could not show the agent's own turn (AC3-9): what the session said meanwhile is let go of, logged, and
   * the requests waiting for a turn get none; what it spent there is the chat's next turn's to book (`#keepUnshown`).
   * @param {string} sessionId @param {string} why
   */
  declineOwn(sessionId, why) {
    const conv = this.#chatOf(sessionId);
    if (conv) this.#keepUnshown(conv, this.procs.get(conv.procKey));
    this.#letHeldGo(sessionId, why);
  }
  /** What the session said while no turn read it, let go of and logged, why its own turn was not shown with it. @param {string} sessionId @param {string} why */
  #letHeldGo(sessionId, why) {
    const n = this.#dropHeld(sessionId);
    this.log("info", `[acp] ${String(sessionId).slice(0, 8)}: the agent's own turn was not shown (${why})${n ? `; the ${n} piece(s) its session said meanwhile were let go of` : ""}`);
  }
  /**
   * The agent's own turn ended, or the session it waited for came free (AC3-9): work its session held since — a cycle
   * that came on the turn's heels — asks for the next. Said while a reader still holds the session — the turn's reply
   * cut short, a summary or a compaction there first — it waits for that reader to let go (`#unlisten`): it is said
   * once for each ask.
   * @param {string} sessionId
   */
  ownAgain(sessionId) {
    const h = this.#between.get(sessionId);
    if (!h) return;
    if (this.#listeners.has(sessionId)) return void (h.again = true);
    h.asked = false;
    h.again = false;
    if (h.items.some((p) => p.draws)) this.#askOwn(sessionId, h);
  }
  /**
   * Whether a harness chat's coding agent goes on by itself now, which shows as a turn of its own (AC3-9): a cycle it
   * began between the chat's turns runs, a background task of its ended that no model call has read — its own cycle
   * comes for it —, or work its session said while no turn read it waits for that turn. What else a session says
   * between turns — its state gone idle after the turn's answer, a usage line — asks for no turn: held, it waits for
   * the chat's next, and kept the chat's work stretch going for good once a command outlived the turn (the owner's of
   * 11-05: a chat stood under Working an hour after its last command was stopped). The chat's work stretch goes on
   * meanwhile (sessions/stretch.js). @param {string} chain
   */
  ownComing(chain) {
    for (const [sid, c] of this.#cycles) {
      if ((c.chain || this.#chatOf(sid)?.chain) !== chain) continue;
      if (this.#between.get(sid)?.items.some((p) => p.draws) || c.unread.length || (c.running && !this.#listeners.has(sid))) return true;
    }
    // An agent that went on in a prompt a turn let go of (`HeldPrompt`), whose work its session holds for its own turn.
    for (const [sid, h] of this.#between) {
      if (h.items.some((p) => p.draws) && [...this.convs.values()].some((c) => c.sessionId === sid && c.chain === chain)) return true;
    }
    return false;
  }
  /**
   * A sub-agent's turn owes what its agent left running past its answer (the owner's D3 of 11-09): Claude's own
   * background tasks — its Monitor, and its background commands where its session could not be opened without them —
   * end after its prompt was answered, and no harness chat shows the cycle Claude then begins by itself (`#chatOf`):
   * the sub-agent reported "running in the background", and Claude's answer to their end was no one's. The turn waits
   * for them while they run, Claude's answer to each end read into it (`followup`), for `heldMs` at most, as Filament's
   * own background commands hold a sub-agent's run (commands.js COMMANDS_HELD_MS): past it they run on in its session,
   * and the record says so. A task whose status said it ended is waited for until its end comes, which Claude's cycle
   * answers (`unnoticed`, TASK_NOTICE_MS at most). The turn's waits share one bound (`bound`), from its first. The run
   * hears it waits (`waiting`) while the bound is ahead, and whether words still go into the turn (`closed`: not once
   * the words queued at the agent were answered). A stop ends the wait; Claude's process ending fails the turn (`gone`).
   * @param {string} sessionId @param {any} reader  the turn's update reader
   * @param {{ signal?: AbortSignal | null, heldMs: number, bound: { until: number | null }, closed?: boolean, gone: Promise<never>, notes: string[], onEvent: (ev: any) => void }} o
   * @returns {Promise<"answered" | "idle" | "stopped" | null>}  how Claude's last answer went; null where nothing was left running
   */
  async #tasksOwed(sessionId, reader, { signal = null, heldMs, bound: turnBound, closed = false, gone, notes, onEvent }) {
    /** The tasks the turn waits for — running, or owed their end — and when the next owed one stops being owed. */
    const owing = () => {
      const c = this.#cycles.get(sessionId);
      const now = Date.now();
      let until = Infinity;
      const ended = [];
      for (const [id, u] of c?.unnoticed || []) {
        if (now - u.at >= this.#noticeMs) {
          c?.unnoticed.delete(id);
          if (named.has(id)) lapsed = true;
        } else {
          ended.push(u.task);
          until = Math.min(until, u.at + this.#noticeMs);
        }
      }
      return { tasks: [...(c?.tasks.values() || []), ...ended], until };
    };
    /** The tasks waited for, by id → how the record names each. @type {Map<string, string>} */
    const named = new Map();
    /** Whether one waited for said it ended only as its status: no end came for Claude to answer. */
    let lapsed = false;
    if (!owing().tasks.length || signal?.aborted) return null;
    const since = Date.now();
    const bound = (turnBound.until ??= since + heldMs);
    /** @type {"answered" | "idle" | "stopped" | null} */
    let how = null;
    for (let o = owing(); o.tasks.length; o = owing()) {
      const now = o.tasks;
      for (const t of now) named.set(t.id, t.description || t.kind || t.id);
      const one = String(now[0].description || now[0].kind || "a task");
      // Said at every change while the bound is ahead: Claude's answer to an end between shows the sub-agent at work
      // again. Past it the wait ends at once, and words typed meanwhile wait for the next message.
      if (Date.now() < bound)
        onEvent({ type: "waiting", why: now.length === 1 ? `waiting for its own background task “${one.length > 60 ? `${one.slice(0, 59)}…` : one}” to end` : `waiting for its ${now.length} own background tasks to end`, ...(closed ? { closed } : {}) });
      let cancel = () => {};
      /** @type {"moved" | "held" | "stopped"} */
      let moved;
      try {
        moved = await Promise.race([
          /** @type {Promise<"moved" | "held" | "stopped">} */ (
            new Promise((resolve) => {
              const bells = this.#taskBells.get(sessionId) || new Set();
              this.#taskBells.set(sessionId, bells);
              /** @param {"moved" | "held" | "stopped"} x */
              const done = (x) => {
                clearTimeout(timer);
                bells.delete(ring);
                if (!bells.size && this.#taskBells.get(sessionId) === bells) this.#taskBells.delete(sessionId);
                signal?.removeEventListener("abort", stop);
                resolve(x);
              };
              const ring = () => done("moved");
              const stop = () => done("stopped");
              // The hold's bound, or sooner the moment an owed end stops being owed.
              const timer = setTimeout(() => done(Date.now() >= bound ? "held" : "moved"), Math.max(0, Math.min(bound, o.until) - Date.now()));
              timer.unref?.();
              cancel = () => done("stopped");
              bells.add(ring);
              signal?.addEventListener("abort", stop, { once: true });
              if (signal?.aborted) stop();
            })
          ),
          gone,
        ]);
      } finally {
        cancel();
      }
      if (moved === "stopped") return "stopped";
      if (moved === "held") {
        const still = owing().tasks;
        const list = still.map((t) => `“${t.description || t.kind || t.id}”`).join(", ");
        notes.push(`acp: the sub-agent's turn waited ${tookWords(Date.now() - since)} for Claude's own background task${still.length === 1 ? "" : "s"} ${list} and ends without ${still.length === 1 ? "it: it runs on in Claude's session, its end" : "them: they run on in Claude's session, their ends"} no one's to read`);
        return how;
      }
      how = await Promise.race([reader.followup(signal), gone]);
      if (how === "stopped") return how;
    }
    const all = [...named.values()].map((d) => `“${d}”`).join(", ");
    const ends = named.size === 1 ? "its end" : "their ends";
    const after = lapsed
      ? `${named.size === 1 ? "its status said it ended" : "the status of one said it ended"}, but no end came for Claude to answer`
      : how === "idle"
        ? `Claude stayed idle past ${ends} without an answer`
        : `read Claude's answer to ${ends}`;
    notes.push(`acp: Claude left ${named.size === 1 ? "a background task of its own" : `${named.size} background tasks of its own`} running as it answered (${all}): the sub-agent's turn waited ${tookWords(Date.now() - since)} for ${named.size === 1 ? "it" : "them"}, and ${after}`);
    return how;
  }
  /**
   * A reader lets go of the session it read: the word to ask again that came meanwhile is heard now (`ownAgain`), and
   * the calls the session announced go (`#callsOf`): no reader asks of them now.
   * @param {string} sessionId @param {any} reader
   */
  #unlisten(sessionId, reader) {
    if (this.#listeners.get(sessionId) !== reader) return;
    this.#listeners.delete(sessionId);
    this.#letGoCalls(sessionId);
    if (this.#between.get(sessionId)?.again) this.ownAgain(sessionId);
  }
  /**
   * What a harness chat's session spent in what it held between turns, read as a turn reads what it takes: its cycles'
   * results, the models they ran on, and the cost of their run by the newest figure of the session's (`#ownCost`).
   * Null where it held nothing spent.
   * @param {any} conv @param {any} proc  the process that held the session open
   */
  #heldSpend(conv, proc) {
    const h = this.#between.get(conv.sessionId);
    if (!h?.items.length) return null;
    /** @type {any} */
    const out = { tools: [] };
    const reader = readerFor(proc, { out, conv, turn: { bridgePlan: () => null }, onEvent: () => {}, notes: [] });
    for (const piece of h.items) piece.read(reader);
    const spent = turnUsage([], [...reader.resultsSince(0), ...reader.followups(true)]);
    if (!spent.usage) return null;
    const facts = { sessionId: conv.sessionId, usage: spent.usage, ...(spent.modelUsage ? { modelUsage: spent.modelUsage } : {}), ...(out.context ? { context: out.context } : {}) };
    this.#ownCost(proc, conv.sessionId, facts);
    return facts;
  }
  /**
   * What a harness chat's session spent in what it held between turns, which no turn will show — what it held goes
   * (`#forgetBetween`), or the agent's own turn was not shown (`declineOwn`) — kept for the chat (`#unshown`, added to
   * what it kept before): the agent's own turn that finds the session gone fails with it (`#listenTurn`), and where
   * none comes, the chat's next turn books it (`#bookUnshown`).
   * @param {any} conv @param {any} proc  the process that held the session open
   */
  #keepUnshown(conv, proc) {
    const facts = conv.chain ? this.#heldSpend(conv, proc) : null;
    if (!facts) return;
    const before = this.#unshown.get(conv.chain);
    const kept = before ? addSpent(before, facts) : facts;
    if (kept.letGo) kept.ownCycle = true;
    this.#unshown.set(conv.chain, kept);
    this.convs.save();
  }
  /**
   * What a harness chat's session spent between turns that no turn showed (`#unshown`), booked with the chat's next
   * turn, whoever's, which says so: its tokens and the models that counted them join the turn's, and so does its cost.
   * The map is written at once without it, so a restart never books it again: the turn awaits the write it returns
   * before its answer goes out.
   * @param {string | null | undefined} chain @param {any} out @param {string[]} notes @param {any} upstream
   * @returns {Promise<void>}
   */
  #bookUnshown(chain, out, notes, upstream) {
    const took = this.#takeUnshown(chain);
    if (!took) return Promise.resolve();
    addSpent(out, took.spent);
    notes.push(
      took.spent.letGo
        ? `acp: what ${agentTitle(upstream)} said a prompt spent as it ended, past the turn that let it go with its own background commands running${took.spent.ownCycle ? ", and in a cycle of its own between turns, which no turn showed," : ""} is booked with this turn`
        : `acp: what ${agentTitle(upstream)} spent in a cycle of its own between turns, which no turn showed, is booked with this turn`,
    );
    return took.written;
  }
  /**
   * What a harness chat kept of its sessions' spend between turns (`#unshown`), taken for the one booking it gets
   * (`spent`): the map is written without it at once, and its booking waits for that write (`written`). Null where it
   * kept none.
   * @param {string | null | undefined} chain
   * @returns {{ spent: any, written: Promise<void> } | null}
   */
  #takeUnshown(chain) {
    const u = chain ? this.#unshown.get(chain) : null;
    if (!u || !chain) return null;
    this.#unshown.delete(chain);
    return { spent: u, written: this.convs.flush() };
  }
  /**
   * What a harness chat kept of its sessions' spend between turns (`#unshown`) as the chat goes, and no turn of it
   * will book it: booked on the chat's own record where it has one to book on (`onSpentLeft`) — never where it was
   * deleted, which leaves none — else let go of with a line in the log naming it, once the map is written without it.
   * Nothing of it is left behind.
   * @param {string} chain @param {string} why  how the chat went @param {{ book?: boolean }} [o]
   */
  #settleLeft(chain, why, { book = true } = {}) {
    const took = this.#takeUnshown(chain);
    if (!took) return;
    const u = took.spent;
    void took.written.then(() => {
      let booked = false;
      try {
        booked = book && !!this.onSpentLeft?.({ chain, facts: u, why });
      } catch (/** @type {any} */ e) {
        this.log("warn", `[acp] ${chain}: what its agent spent between turns could not be booked on the chat (${e.message})`);
      }
      if (booked) return void this.log("info", `[acp] ${chain}: what its agent spent between turns, which no turn showed, is booked on the chat as it goes (${why}): ${spentWords(u)}`);
      this.log("info", `[acp] ${chain}: what its agent spent between turns, which no turn showed, goes with the chat (${why}), booked nowhere: ${spentWords(u)}`);
    });
  }
  /**
   * A harness chat deleted (the server's word): its conversations go, each session let go of in the process that holds
   * it, and what the chat kept of their spend between turns goes with them (`#settleLeft`), the chat left with no record
   * to book it on.
   * @param {string} chain
   */
  chatGone(chain) {
    for (const [key, c] of [...this.convs]) if (c.chain === chain) this.forgetConversation(key);
    this.#settleLeft(chain, "its chat was deleted", { book: false });
  }
  /** Let go of what a session held between turns: its waiting requests get no turn. → how many pieces. @param {string} sessionId */
  #dropHeld(sessionId) {
    const h = this.#between.get(sessionId);
    if (!h) return 0;
    this.#between.delete(sessionId);
    for (const w of h.waiting) w(null);
    return h.items.length;
  }
  /**
   * The agent lost the session under a prompt — a turn's, a summary's, its own compaction's, its own turn's — when the
   * failure says so at its start (`SESSION_LOST`): every prompt after it to that session would fail the same, so it is
   * opened again before the next — by a chat's turn (`#establish`), a summary or a compaction (`#openAgain`), never
   * by an attach's probe — and the first to open it again in this process opens it for every chat that holds it there
   * (`#foundAgain`), which goes on in it as it stands; what it held between turns — its tasks — ended with it,
   * and the chat that showed them hears so.
   * @param {any} conv @param {unknown} e
   */
  #lostUnder(conv, e) {
    const why = String(/** @type {any} */ (e)?.message || e);
    if (!SESSION_LOST.test(why)) return;
    const lost = { why: why.replace(/^Internal error:\s*/i, "").slice(0, 160), at: Date.now() };
    // Claude Code's process that ended under it may have written the session's totals as it went: what its transcript
    // saved is not known.
    for (const c of this.convs.values()) if (c.sessionId === conv.sessionId && c.procKey === conv.procKey) Object.assign(c, { lost, saved: null });
    Object.assign(conv, { lost, saved: null });
    this.#forgetBetween(conv.sessionId, { proc: conv.procKey ? this.procs.get(conv.procKey) : null, chat: conv });
  }
  /**
   * A session open again in `procKey`'s process: lost for none of the chats that hold it there, so a chat that shares
   * it goes on in it as it stands, and a way of its own opens nothing first (`closed`).
   * @param {string} sessionId @param {string} procKey
   */
  #foundAgain(sessionId, procKey) {
    for (const c of this.convs.values()) if (c.sessionId === sessionId && c.procKey === procKey) delete c.lost;
  }
  /**
   * A session nobody shows any longer — its process exited, the chat let go of it, lost it, rested, or no chat holds
   * it: its cycles and what it held go, what it spent there kept first for the harness chat that held it (`chat`,
   * `#keepUnshown`), priced by the figures of the process it was open in (`proc`), so the chat's next turn books it.
   * Where the conversation handed over is no harness chat's (a client's that shares the session), it is kept for the
   * one that shows the session's own turns (`#showsOwn`).
   * @param {string} sessionId @param {{ proc?: any, chat?: any }} [o]
   */
  #forgetBetween(sessionId, { proc = null, chat = null } = {}) {
    if (this.#between.has(sessionId)) {
      const shows = chat?.sessionId === sessionId && chat.chain ? chat : this.#showsOwn(sessionId, proc);
      if (shows) this.#keepUnshown(shows, proc);
    }
    this.#dropHeld(sessionId);
    // A prompt a turn let go of, and its commands, end with the session (`HeldPrompt`).
    for (const c of this.convs.values()) if (c.sessionId === sessionId) delete c.held;
    if (chat?.sessionId === sessionId) delete chat.held;
    // Its tasks end with it: the chat that showed them hears so.
    const c = this.#cycles.get(sessionId);
    if (c?.tasks.size) {
      c.tasks.clear();
      this.#saidTasks(sessionId, c);
    }
    this.#cycles.delete(sessionId);
  }
  /**
   * The harness chat that shows a session's own turns, as `#chatOf` finds it while its process runs: the first that
   * holds it in `proc`, or in no process now that `proc` is gone. Null where none does.
   * @param {string} sessionId @param {any} proc
   */
  #showsOwn(sessionId, proc) {
    for (const c of this.convs.values()) if (c.sessionId === sessionId && c.chain && (!c.procKey || c.procKey === proc?.key)) return c;
    return null;
  }
  /** Whether a conversation still holds an agent session. @param {string} sessionId */
  #sessionKept(sessionId) {
    for (const c of this.convs.values()) if (c.sessionId === sessionId) return true;
    return false;
  }
  /**
   * A session the chat left behind at a compaction (AC5-1): let go of in its process, with what it held between turns.
   * One Filament made — the fork its agent's own compaction kept for Undo (AC5-5) — is deleted where the agent deletes
   * one, through the chat's process (`proc`). `by`: the turn that leaves it, whose own open of it holds nothing against
   * its close (`#closeSession`).
   * @param {{ procKey?: string | null, sessionId: string, made?: boolean }} c @param {any} proc @param {object | null} [by]
   */
  #leave(c, proc, by = null) {
    if (c.made) return this.#dropFork(proc, String(proc.key).split("|")[0], c.sessionId, true);
    this.#closeSession(c.procKey ?? null, c.sessionId, by);
    if (!this.#sessionKept(c.sessionId)) this.#forgetBetween(c.sessionId, { proc: c.procKey ? this.procs.get(c.procKey) : null, chat: c });
  }

  // Run one turn. onEvent receives {type:'text'|'thought'|'tool'|'tool_update'|'plan'|'info', ...}.
  // Turns on the same conversation are serialized: two concurrent prompts would otherwise share one update stream.
  // P7 (§11.1–11.2): the archived version of this conversation, for seeding a NEW agent session.
  //
  // The client's `history` is what it happened to resend — already compacted, and carrying the narration it was shown
  // — while the archive holds the whole cross-model conversation byte-exact, with tool noise dropped and a token
  // budget applied. Returns null whenever there is nothing to seed from (memory off, this chat never archived, or the
  // only archived turn is the one in flight), and the caller then falls back to the request body. Never throws: a
  // memory failure must not stop an agent turn.
  #archivedSeed({ format, body, headers, cwdHint, model }, acp, newestText) {
    if (typeof this.archivedTranscript !== "function") return null;
    try {
      return (
        this.archivedTranscript(
          {
            format,
            body,
            headers: headers || {},
            cwdHint: cwdHint || "",
            model: model || "",
            newestText,
          },
          {
            view: acp.seedView || "chat",
            budgetTokens: Number(acp.seedBudgetTokens) > 0 ? Number(acp.seedBudgetTokens) : 0,
          },
        ) || null
      );
    } catch (/** @type {any} */ e) {
      this.log("warn", `[acp] archived seed unavailable (${e.message.slice(0, 120)})`);
      return null;
    }
  }
  // Resolves with the finished turn, or with { clientAction, turn } when the agent needs the client's hands first
  // (the server then ends the reply with that tool call and continues the turn from the client's next request).
  async run(opts) {
    const acp = opts.upstream.acp || {};
    const flat = flattenMessages(opts.format, opts.body);
    const { cwd } = determineCwd(acp, flat, opts.cwdHint);
    const convKey = conversationKey(opts.upstream.id, cwd, flat, opts.conversationId);
    const turn = new LiveTurn({
      convKey,
      upstreamId: opts.upstream.id,
      sessionPurpose: opts.sessionPurpose,
      clientTools: opts.clientTools || ClientToolset.from(opts.format, opts.body),
      bridge: acp.clientBridge || "prompts",
      onEvent: opts.onEvent || (() => {}),
      log: this.log,
      clientWaitMs: Math.max(1, Number(acp.clientWaitMinutes) || 60) * 60000,
      asker: opts.asker || null,
      permits: opts.permits || null,
      toolsAt: opts.toolsAt || null,
      asks: opts.asks || null,
      carriesOn: opts.carriesOn !== false,
    });
    const prev = this.turnQueues.get(convKey) || Promise.resolve();
    const at = { flat, convKey, cwd, turn };
    const mine = prev
      .catch(() => {})
      .then(() => {
        turn.checkSession(opts, this.convs.get(convKey));
        return this.#runTurn({ ...opts, onEvent: turn.emit }, at);
      })
      .catch((e) =>
        this.retrySeed(e, opts, turn, {
          session: "session",
          drop: () => {
            const conv = this.convs.get(convKey);
            if (!conv) return;
            this.convs.delete(convKey);
            this.#closeSession(conv.procKey, conv.sessionId);
            this.convs.save();
          },
          again: (o) => this.#runTurn({ ...opts, onEvent: turn.emit, ...o }, "body" in o ? { ...at, flat: flattenMessages(opts.format, o.body) } : at),
        }),
      )
      // A turn that ended before its session was established opens nothing more (`#opening`).
      .finally(() => {
        this.#opening.delete(turn);
        if (turn.sessionPurpose === "job" && this.convs.get(convKey)?.sessionPurpose === "job") this.forgetConversation(convKey);
      });
    this.turnQueues.set(convKey, mine);
    return this.trackTurn(turn, mine, () => {
      if (this.turnQueues.get(convKey) === mine) this.turnQueues.delete(convKey);
    });
  }
  /**
   * The agent's own turn (HarnessV3-ACP AC3-9): a cycle it began by itself on a harness chat's session, read as a turn
   * of that chat's conversation — what the session said while no turn read it first, then what it says until the
   * cycle's result. No prompt goes out. Resolves as `run` does.
   * `place`: the cycle's user turn in the chat's history (`#listenTurn`).
   * @param {{ upstream: any, sessionId: string, onEvent?: (ev: any) => void, signal?: AbortSignal | null, force?: AbortSignal | null,
   *   asker?: import("../turn-bridge.js").Asker | null, permits?: any, place?: number | null, asks?: { n: number } | null, toolsAt?: ToolsAtGiven | null }} opts
   */
  listen(opts) {
    // The chat that shows the session's own turns (`#chatOf`), where two chats hold the session (each resumed it).
    const shows = this.#chatOf(opts.sessionId);
    const ours = (/** @type {any} */ c) => c.sessionId === opts.sessionId && c.upstreamId === opts.upstream.id && c.chain;
    const entry = [...this.convs.entries()].find(([, c]) => c === shows && ours(c)) || [...this.convs.entries()].find(([, c]) => ours(c));
    if (!entry) return Promise.reject(Object.assign(new Error(`${agentTitle(opts.upstream)}'s session is no harness chat's now`), { code: "ACP_OWN_GONE" }));
    const [convKey, conv] = entry;
    const acp = opts.upstream.acp || {};
    const turn = new LiveTurn({
      convKey,
      upstreamId: opts.upstream.id,
      bridge: acp.clientBridge || "prompts",
      onEvent: opts.onEvent || (() => {}),
      log: this.log,
      clientWaitMs: Math.max(1, Number(acp.clientWaitMinutes) || 60) * 60000,
      toolsAt: opts.toolsAt || null,
      asker: opts.asker || null,
      permits: opts.permits || null,
      asks: opts.asks || null,
    });
    const prev = this.turnQueues.get(convKey) || Promise.resolve();
    const mine = prev
      .catch(() => {})
      .then(() => this.#listenTurn({ ...opts, onEvent: turn.emit }, { convKey, conv, turn }));
    this.turnQueues.set(convKey, mine);
    return this.trackTurn(turn, mine, () => {
      if (this.turnQueues.get(convKey) === mine) this.turnQueues.delete(convKey);
    });
  }

  /**
   * Whether the bridge keeps a session for a harness chat (HarnessV4_Tasks C26): the one the chat's next turn goes on
   * in, open in a process or reopened by its id. False where it keeps none — the chat never ran on this agent, its
   * record is gone, or the chat was compacted under it since (`base`) — so that turn opens a new session, seeded from
   * the harness's composition of the chat. One whose prompts were the agent's own commands alone (`heard`) is held: its
   * next prompt goes on in it with its seed (the hunt of 11-08: a switch's first `/review` read as a session lost).
   * @param {import("../../../core/ports.js").AgentChat} where
   */
  holds(where) {
    const conv = this.#goesOn(where);
    return !!conv && (!conv.fresh || !!conv.heard?.length) && moveFor(conv, where.base ?? null).move !== "fresh";
  }
  /**
   * The id of the session a harness chat's next turn goes on in (`holds`), as its turns' facts name it: the one a
   * compaction of the agent's own was made in, where that row names it (the lead's reply to lt_bdb559f7). Null where the
   * bridge keeps none.
   * @param {import("../../../core/ports.js").AgentChat} where
   */
  session(where) {
    return this.holds(where) ? String(this.#goesOn(where)?.sessionId || "") || null : null;
  }
  /**
   * What went stale since of the tool definitions a harness chat's session first read (`firstRead`), where its agent
   * keeps them and its next turn goes on in it, in words for the chat's card (`movedWords`), as its address serves them
   * now to the chat it last served — which the plan its last turn made names no more once the sweep lets go of it, 30
   * minutes on. Null where none went stale, its first read is not known, or it is open at no address of Filament's (after
   * a restart): its next turn weighs them as it goes (`#runTurn`).
   * @param {import("../../../core/ports.js").AgentChat} where @returns {Promise<string | null>}
   */
  async staleTools(where) {
    const conv = this.holds(where) ? this.#goesOn(where) : null;
    const first = conv && !agentToolsAnew(where.upstream) && moveFor(conv, where.base ?? null).move === "stay" ? firstRead(conv) : null;
    const now = first && conv?.mcpToken ? await this.toolsReadFor(conv.mcpToken, { chain: conv.toolsChain ?? null }).catch(() => null) : null;
    const moved = now && first ? notTaken(toolsMoved(first, now.read, now.unknown), conv?.toolsTaken, now.read) : null;
    return moved && staleMaking(moved) ? movedWords(moved) : null;
  }
  /**
   * The session a harness chat's next turn could go on in, as the bridge keeps it: none where the chat holds none, or
   * where the model's provider refused its last turn there (`refused`), which the next turn lets go.
   * @param {import("../../../core/ports.js").AgentChat} where
   */
  #goesOn(where) {
    const conv = this.convs.get(this.#chatKey(where));
    return conv && !conv.refused ? conv : null;
  }
  /**
   * How the agent can write Filament's summary of a harness chat (HarnessV3-ACP AC5-4), from the session the chat holds
   * open in an agent process: a fork of it, where the agent forks a session and can open the fork (`session/resume` or
   * `/load`) — the session itself stays as it was, for Undo — else the session itself. Null with no such session:
   * nothing warm to write from; nor where it holds less than the chat (`owes`): its summary would stand for less, and a
   * switch takes the next way (the lead's X12 B3).
   * @param {import("../../../core/ports.js").AgentChat} where
   * @returns {"fork" | "session" | null}
   */
  summarizes(where) {
    const conv = this.#goesOn(where);
    const can = conv?.opened ? this.#ownCan(conv) : null;
    if (!conv || !can || owes(conv) || moveFor(conv, where.base ?? null).move !== "stay") return null;
    return can.fork && can.reopen ? "fork" : "session";
  }
  /**
   * Whether a way of the agent's own opens the chat's session first (HarnessV4_Tasks C33): no process holds it now —
   * Filament restarted, or its idle agent was let go — or the agent lost it under a prompt (`conv.lost`), and its agent
   * opens a session again (`reopen`: the process holding it says so, else its record). False while a process holds it
   * as it stands, or where there is nothing to open.
   * @param {import("../../../core/ports.js").AgentChat} where
   */
  closed(where) {
    const conv = this.#goesOn(where);
    return !!conv && (!!conv.lost || !this.#liveProc(conv)) && !!this.#ownCan(conv)?.reopen && moveFor(conv, where.base ?? null).move === "stay";
  }
  /** The process that holds the chat's session open now, or null. @param {any} conv */
  #liveProc(conv) {
    const proc = conv?.procKey ? this.procs.get(conv.procKey) : null;
    return proc && !proc.exited ? proc : null;
  }
  /**
   * What the chat's agent can do with its session for a way of its own: as the process holding it says, else — no
   * process — as its record kept it from when it was last open, where the agent opens a session again. Null where
   * neither says.
   * @param {any} conv @returns {{ fork: boolean, reopen: boolean, reportsCompaction: boolean } | null}
   */
  #ownCan(conv) {
    const proc = this.#liveProc(conv);
    if (proc) return sessionCan(proc);
    return conv?.opened?.can?.reopen && !conv.fresh ? conv.opened.can : null;
  }
  /**
   * The chat's session opened again in a process started for it, with what it was last opened with (`opened`), so its
   * agent reads the cache that session wrote: as a turn opens it again (`#establish`), outside one, in the
   * conversation's own process where it has one, or where another conversation holds that session (`getProcess`). A
   * stop ends the wait and nothing is opened; a session its agent no longer has fails in the agent's words. The process
   * is held for it until it is open there or its open failed (`#opening`).
   * @param {any} upstream @param {any} conv @param {string} convKey @param {AbortSignal | null} signal
   */
  async #openAgain(upstream, conv, convKey, signal) {
    const opener = {};
    try {
      return await this.#openAgainAs(opener, upstream, conv, convKey, signal);
    } finally {
      this.#opening.delete(opener);
    }
  }
  /** `#openAgain`'s open, its process held as `opener`'s. @param {object} opener @param {any} upstream @param {any} conv @param {string} convKey @param {AbortSignal | null} signal */
  async #openAgainAs(opener, upstream, conv, convKey, signal) {
    const choose = () => this.getProcess(upstream, conv.opened.modelId, { full: conv.opened.full === true, held: heldOpened(conv.opened), conv: convKey, opener, signal });
    let proc = await choose();
    const from = conv.procKey;
    const lost = !!conv.lost;
    // The model and effort it ran on, set again once it is open: its agent's word as it reopens proves nothing
    // (configure.js `setAgain`), and what follows — `/compact`, Filament's summary — is prompted on it.
    const ranOn = { modelId: conv.modelId, effort: conv.effort };
    // What the record on disk leaves out is given again before the agent reaches it: the upstream's own servers, from
    // the configuration, where its turns did not give them at Filament's door (`givenAgain`), and a new token for
    // Filament's own, whose list holds the share of the split it opened with.
    givenAgain(conv, configuredMcpServers(upstream.acp || {}));
    // Filament's hooks folder for Antigravity, where it was opened with one: its hook door's address is the new token's,
    // whether its server goes over HTTP or through the relay, as a turn writes it (`#agyHooksFor`).
    const hooksAt = hooksFolderOf(conv.opened, this.hooksDir);
    const ownAt = (conv.opened.mcpServers || []).map(ownAddress).find(Boolean) ?? null;
    if (hooksAt && ownAt) {
      try {
        writeAgyHooks(hooksAt, { address: ownAt });
      } catch (/** @type {any} */ e) {
        this.log("warn", `[acp] Filament's hooks for session ${String(conv.sessionId).slice(0, 8)} could not be written as it opens again (${e?.message || e}): its own file tools are refused until its next turn`);
      }
    }
    // And the person's own headers its settings carried, which the record keeps none of, as their settings read now:
    // Filament's ask after them where its model calls go to Filament's door now — known by Filament's places, else by
    // the address its own server was given the session at.
    // Filament's hooks too, which the record keeps none of as their addresses carry the session's token: at the address
    // its own server is given now, where its agent takes them (its profile, as a turn reads it) and that server goes
    // over HTTP, as a turn gives them (toolset.js `planToolset`) — laid ahead of the headers, as a turn lays them.
    // Its adapter's idle compaction off where the adapter opening it takes that (`idleOff`), whichever wrote the record.
    if (conv.opened.sessionMeta) {
      const own = conv.opened.mcpServers?.find((/** @type {any} */ s) => s?.name === "filament" && typeof s.url === "string")?.url ?? null;
      // Filament's plugin before Grok Build's calls, where it was opened with it: the conversation's own, at its address
      // on the server now — in place of the one an earlier Filament gave every session (`grokAskShared`), let go of.
      const asks = this.hooksDir ? grokAskFolder(this.hooksDir, convKey) : null;
      const shared = this.hooksDir ? grokAskShared(this.hooksDir) : null;
      const base = own && own.includes("/mcp/") ? own.slice(0, own.indexOf("/mcp/")) : null;
      const plugins = conv.opened.sessionMeta._meta?.pluginDirs;
      let asksMeta = conv.opened.sessionMeta;
      if (asks && base && Array.isArray(plugins) && plugins.some((d) => d === asks || d === shared))
        try {
          writeGrokAsk(asks, grokAskAddress(base, grokAskToken(this.#askSecret, convKey)));
          asksMeta = { ...asksMeta, _meta: { ...asksMeta._meta, pluginDirs: plugins.map((d) => (d === shared ? asks : d)) } };
        } catch (/** @type {any} */ e) {
          this.log("warn", `[acp] Filament's hook for session ${String(conv.sessionId).slice(0, 8)} could not be written as it opens again (${e?.message || e}): what its own rules run unasked goes judged by nobody until its next turn`);
        }
      const profile = readProfile(proc.initResult, confirmedOf(upstream));
      const hooked = own && profile.hooks ? own : null;
      let sessionMeta = withSettingsHooks(withSettingsIdle(asksMeta, profile.idleOff), hooked);
      if (agentKey(upstream) === "claude-code") {
        const says = claudeSessionHeaders({ cwd: conv.cwd, env: agentEnv(agentLaunchEnv(upstream), upstream.acp?.envRemove).env, door: filamentsDoor(this.ownPlaces, own), started: proc.env });
        sessionMeta = withSettingsHeaders(sessionMeta, says.ownHeaders, says.atDoor);
      }
      conv.opened = ownedWhole({ ...conv.opened, sessionMeta });
    }
    // A session lost under a prompt is opened again so, as a turn opens it (`#establish`): closed first where it was
    // lost in this process. One whose process is chosen again as it opens (`#placed`) opens in one started as this one
    // was, which answers its handshake alike, so what was read of this one's above holds there.
    const place = confirmedOf(upstream).sessionsShareProcess ? (/** @type {any} */ p) => this.#placed(upstream.id, p, convKey, conv.sessionId, choose) : null;
    const opened = await this.#reattach(proc, { sessionId: conv.sessionId, cwd: conv.cwd, mcpServers: conv.opened.mcpServers, ...conv.opened.sessionMeta }, 0, signal, { place, opener });
    const { method, res } = opened;
    proc = opened.proc;
    delete conv.lost;
    this.#sessionOp(upstream, method, conv.sessionId);
    conv.procKey = proc.key;
    // Its agent reads its instruction files again as a process of its own opens the session, where it does (k5b).
    readAgain(conv, "load");
    // The chat's own servers it holds from here (TS-04): none after a restart, whose record kept none of them
    // (`keptOpened`) — the chat's next turn opens it again with them, or tells it the ones that went.
    conv.toolsMcpNames = Array.isArray(conv.opened.chat) ? [...conv.opened.chat] : [];
    // Its query goes on from what its transcript saved, where it was open in no process here (`#heardRun`).
    Object.assign(conv, { openedAs: "reopened", openedAt: Date.now(), runOf: "", queryFrom: from === proc.key && !lost ? "" : "saved", modelUnproven: true });
    this.#countFromSaved(proc, conv);
    if (from && from !== proc.key) this.#closeSession(from, conv.sessionId);
    const o = readSessionOffer(res || {});
    if (o.models.length || o.modelConfig || o.efforts.length)
      Object.assign(conv, {
        availableModels: o.models,
        modelLabels: o.modelLabels,
        modelWindows: o.modelWindows,
        modelConfig: o.modelConfig,
        modelConfigId: o.modelConfigId,
        modelId: o.currentModel ?? conv.modelId,
        paramOptions: o.params,
        effortOptions: o.efforts,
        effortConfigId: o.effortConfigId,
        effort: o.currentEffort ?? conv.effort,
      });
    if (o.modes.length) Object.assign(conv, { availableModes: o.modes, mode: o.currentMode || conv.mode });
    conv.opened = ownedWhole({ ...conv.opened, can: sessionCan(proc) });
    if (ranOn.modelId) {
      /** @type {string[]} */
      const notes = [];
      await applySessionSettings({ proc, conv, acp: upstream.acp || {}, modelId: ranOn.modelId, effort: ranOn.effort, mode: conv.mode, modeOverride: null, notes, structured: [], signal });
      for (const n of notes) if (/not applied/.test(n)) this.log("warn", `[acp] ${upstream.id}: session ${String(conv.sessionId).slice(0, 8)} opened again, ${n.replace(/^acp: /, "")}`);
    }
    this.convs.save();
    return proc;
  }
  /** A harness chat's conversation, keyed as `run` keys its turns. @param {{ upstream: any, cwdHint?: string | null, conversationId: string }} where */
  #chatKey({ upstream, cwdHint, conversationId }) {
    return conversationKey(upstream.id, determineCwd(upstream.acp || {}, [], cwdHint).cwd, [], conversationId);
  }
  /**
   * The agent writes Filament's summary of a harness chat (HarnessV3-ACP AC5-4), prompted with `instruction`, after the
   * chat's turns: in a fork of its session (`summarizes`), opened as the session was — its MCP servers and its opening
   * context, so the agent reads its warm cache — on the session's model, then deleted where the agent can delete one;
   * else in the session itself, which goes back to its mode after. Read-only either way: in a mode that changes nothing
   * where the agent has one, whatever it asks refused, nothing written or run for it, and Filament's own tools refusing
   * their calls. No clock ends it (HarnessV3-FailurePoints §4 B): a stop does.
   * @param {{ upstream: any, cwdHint?: string | null, conversationId: string, instruction: string, signal?: AbortSignal | null }} o
   * @returns {Promise<import("../../../core/ports.js").AgentSummary>}
   */
  summarize(o) {
    const convKey = this.#chatKey(o);
    const prev = this.turnQueues.get(convKey) || Promise.resolve();
    const mine = prev.catch(() => {}).then(() => this.#summarize(o, convKey));
    this.turnQueues.set(convKey, mine);
    const done = () => {
      if (this.turnQueues.get(convKey) === mine) this.turnQueues.delete(convKey);
    };
    mine.then(done, done);
    return mine;
  }
  /**
   * @param {{ upstream: any, instruction: string, signal?: AbortSignal | null }} o
   * @param {string} convKey
   * @returns {Promise<import("../../../core/ports.js").AgentSummary>}
   */
  async #summarize({ upstream, instruction, signal = null }, convKey) {
    const conv = this.convs.get(convKey);
    if (!conv?.opened || !this.#ownCan(conv)) throw new Error(`${agentTitle(upstream)} holds no open session of this chat to write the summary in`);
    const proc = (!conv.lost && this.#liveProc(conv)) || (await this.#openAgain(upstream, conv, convKey, signal));
    const acp = upstream.acp || {};
    const can = readProfile(proc.initResult).sessions;
    const fork = can.fork && (can.resume || can.load);
    /** @type {string[]} */
    const notes = [];
    let sid = conv.sessionId;
    /** @type {(() => void) | null} */
    let release = null;
    /** The mode the session goes back to, when the summary moved it. @type {string | null} */
    let back = null;
    const reader = createTextReader();
    const onAbort = () => {
      try {
        proc.notify("session/cancel", { sessionId: sid });
      } catch {}
    };
    // The agent is not let go of while it writes (the bug report's P3).
    const free = this.working(proc, upstream.id);
    conv.writing = true;
    /** The address of its own the fork opens at, where its own hook keeps it to reading (`#readingFork`). @type {ReturnType<typeof forkGiven>} */
    let own = null;
    /** The fork at that address (`#forksAt`). @type {{ kind: "summary", conv: any, token: string, heard: boolean, hookless: boolean } | null} */
    let at = null;
    try {
      if (fork) {
        own = this.#readingFork(conv, upstream, proc);
        if (own) this.#forksAt.set(own.token, (at = { kind: "summary", conv, token: own.token, heard: false, hookless: false }));
        // Opened as the session was — its servers and options in the fork's own request, as the agent opens a fork with
        // what that carries —, at an address of its own where its hook keeps it to reading, else at the session's.
        const opening = own ? { mcpServers: own.mcpServers, ...own.sessionMeta } : { mcpServers: conv.opened.mcpServers, ...(conv.opened.sessionMeta || {}) };
        const made = await proc.request("session/fork", { sessionId: conv.sessionId, cwd: conv.cwd, ...opening }, 0, signal, this.#lateFork(proc, upstream.id));
        sid = String(made?.sessionId || "");
        if (!sid) throw new Error(`${agentTitle(upstream)} forked no session (its session/fork answered without one)`);
        this.#writing.set(sid, "summary");
        this.#op(`forked an agent session on ${upstream.id} for Filament's summary (${sid.slice(0, 12)})`, {
          sub: "fork",
          detail: { upstream: upstream.id, method: "session/fork", sessionId: sid, from: conv.sessionId },
          ref: { upstreamId: upstream.id, sessionId: sid },
        });
        const { res } = await this.#reattach(proc, { sessionId: sid, cwd: conv.cwd, ...opening }, 0, signal);
        const offer = readSessionOffer(res || {});
        const f = { ...resumedConversation({ found: { sessionId: sid }, proc, upstream, acp, cwd: conv.cwd, offer }), paramOptions: offer.params };
        // The session's model and effort, so the fork reads the session's cache. Where its own hook keeps it to reading,
        // in the session's own mode where that is its plan, else the one in which its agent asks before it acts: the
        // prompt the session's cache holds, which Claude's plan mode is not for a session out of it (read live on 11-29:
        // 0 of 43,954 tokens read from it in plan mode, 40,818 of 42,044 in its default). Else in a mode that changes
        // nothing. Never in another: a fork whose mode was not set is not prompted.
        const mode = own ? (conv.mode === "plan" && f.availableModes?.includes("plan") ? "plan" : askingMode(f) || readOnlyMode(f)) : readOnlyMode(f);
        if (!mode) throw new Error(`${agentTitle(upstream)} offers no mode that changes nothing, nor one in which it asks before it acts, to write the summary in`);
        await applySessionSettings({ proc, conv: f, acp, modelId: conv.modelId, effort: conv.effort, mode, modeOverride: mode, notes, structured: [], signal });
        if (f.mode !== mode) throw new Error(`${agentTitle(upstream)}'s fork is not in its ${mode} mode to write the summary in (${modeSaid(notes)})`);
      } else {
        // Another chat's turn on the session (each resumed it) ends first; a stop while it waits ends it there,
        // nothing asked: that turn still holds the session (the bug report's X5).
        release = await this.lockSession(sid, signal);
        if (signal?.aborted) throw new Error("stopped before the agent was asked");
        this.#writing.set(sid, "summary");
        // Only from a mode the session said it is in: the one it goes back to.
        const mode = readOnlyMode(conv);
        if (mode && conv.mode && mode !== conv.mode) {
          await proc.request("session/set_mode", { sessionId: sid, modeId: mode }, 0, signal);
          notes.push(`acp: mode ${conv.mode} -> ${mode}`);
          back = conv.mode;
          conv.mode = mode;
        }
      }
      if (signal?.aborted) throw new Error("stopped before the agent was asked");
      // A stop cancels the summary's own prompt, never what ran on the session before it: another chat's turn.
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#listeners.set(sid, reader);
      if (at) this.#hearFirst(sid, at, onAbort);
      let requestId = null;
      const res = await proc.request("session/prompt", { sessionId: sid, prompt: [{ type: "text", text: instruction }] }, 0, null, null, (_, id) => { requestId = `acp:${id}`; });
      if (at?.hookless) throw new Error(unheardFork(upstream));
      if (signal?.aborted || res?.stopReason === "cancelled") throw new Error("stopped while the agent wrote the summary");
      if (reader.apiError()) notes.push(`acp: Claude met an API error while it wrote the summary: ${reader.apiError()}`);
      // What the summary cost is its own, booked with it: the session's next turn counts its own from the figure it left.
      const usage = turnUsage([res], [], readProfile(proc.initResult, confirmedOf(upstream))).usage;
      const spent = { context: { cost: reader.cost() } };
      if (!fork) this.#ownCost(proc, sid, spent);
      if (res?.stopReason === "refusal") throw new SummaryRefusal({ category: null, explanation: null }, requestId, spent.context.cost, agentTitle(upstream), usage);
      return { text: reader.text(), how: fork ? "fork" : "session", usage };
    } catch (e) {
      // A fork the agent lost is the fork's alone: the session it was forked from lives on.
      if (sid === conv.sessionId) this.#lostUnder(conv, e);
      const met = reader.apiError();
      if (met && e instanceof Error && !e.message.includes(met)) e.message = `${e.message}: ${met}`;
      throw e;
    } finally {
      // After a stop the mode stays the summary's: the session's next turn sets the one it wants.
      if (back && !proc.exited && !signal?.aborted)
        await proc.request("session/set_mode", { sessionId: sid, modeId: back }, 0, signal).then(
          () => {
            notes.push(`acp: mode ${conv.mode} -> ${back}`);
            conv.mode = back;
          },
          (/** @type {any} */ e) => this.log("warn", `[acp] ${String(sid).slice(0, 8)}: the mode is not set back to ${back} after Filament's summary (${e.message})`),
        );
      if (notes.length) this.log("debug", `[acp] ${String(sid).slice(0, 8)} summary: ${notes.join("; ")}`);
      conv.writing = false;
      if (own) {
        this.#forksAt.delete(own.token);
        this.ownListed.delete(own.token);
      }
      this.#mustHear.delete(sid);
      this.#writing.delete(sid);
      this.#unlisten(sid, reader);
      release?.();
      signal?.removeEventListener("abort", onAbort);
      // An agent let go of meanwhile stops once the fork it wrote in is let go of.
      void (sid !== conv.sessionId ? this.#dropFork(proc, upstream.id, sid) : Promise.resolve()).finally(free);
    }
  }
  /**
   * What takes a fork's answer that a stop no longer waited for (HarnessV4_Tasks B9): the agent forked the session
   * after the stop, and the fork, held by nothing and never opened, is let go of as one made is (`#dropFork`).
   * @param {any} proc @param {string} upstreamId
   * @returns {(made: any) => void}
   */
  #lateFork(proc, upstreamId) {
    return (made) => {
      const id = String(made?.sessionId || "");
      if (id) void this.#dropFork(proc, upstreamId, id, true);
    };
  }
  /**
   * A fork Filament made, let go of: deleted where the agent deletes a session, its transcript with it, else closed — a
   * summary's (AC5-4), opened to write in; one the agent's own compaction kept for Undo (`made`, AC5-5) was never
   * opened, and only a delete lets go of it. Settled once the agent answered, or at once.
   * `named`: the words for a fork made for another end (k16's weighing).
   * @param {any} proc @param {string} upstreamId @param {string} sessionId @param {boolean} [made] @param {string | null} [named]
   */
  #dropFork(proc, upstreamId, sessionId, made = false, named = null) {
    this.#forgetBetween(sessionId);
    const can = readProfile(proc.initResult).sessions;
    const method = can.delete ? "session/delete" : can.close && !made ? "session/close" : null;
    if (!method || proc.exited) return Promise.resolve();
    const what = named || (made ? "the session kept from before its own compaction" : "the fork Filament's summary was written in");
    return proc.request(method, { sessionId }, 15000).then(
      () =>
        this.#op(`${method === "session/delete" ? "deleted" : "closed"} ${what}, on ${upstreamId} (${sessionId.slice(0, 12)})`, {
          sub: method === "session/delete" ? "delete" : "close",
          detail: { upstream: upstreamId, method, sessionId },
          ref: { upstreamId, sessionId },
        }),
      (/** @type {any} */ e) => this.log("debug", `[acp] ${method} ${sessionId.slice(0, 8)} failed: ${e.message}`),
    );
  }

  /**
   * Whether a fork of a running turn's session may weigh the person's note now (k16, the turn's `steer.fork`): true, or
   * why not in words — the turn is over, no process holds the session, it was lost, or its record keeps no address of
   * Filament's own to give a fork one of its own (sessions.js `forkGiven`).
   * @param {LiveTurn} turn @returns {true | string}
   */
  #forkable(turn) {
    if (turn.done) return "the turn is ending";
    const conv = turn.conv;
    if (!conv || conv.lost || !this.#liveProc(conv)) return "no process of the agent's holds its session open now";
    if (!forkGiven(conv.opened)) return "the session holds no address of Filament's to give a fork its own";
    return true;
  }
  /**
   * The bridge keeps no live turn for an idle question. Follow settings applied to the session, including a change
   * at a step, and verify them again before the fork receives the question.
   * @param {string} key @param {any} conv @param {any} proc @param {any} upstream
   * @returns {import("../turn-bridge.js").SideFork}
   */
  #sideFork(key, conv, proc, upstream) {
    const session = new WeakRef(conv);
    const processRef = new WeakRef(proc);
    const id = conv.sessionId;
    return async (text, images, signal, same) => {
      const parent = this.convs.get(key);
      const agent = parent && this.#liveProc(parent);
      const model = parent?.modelId;
      const effort = parent?.effort ?? null;
      const current = () => same() && this.convs.get(key) === parent && this.turns.get(id)?.conv === parent && !parent.lost && parent.sessionId === id &&
        this.#liveProc(parent) === agent && parent.modelId === model && (parent.effort ?? null) === effort;
      if (!parent || !agent || !model || parent !== session.deref() || agent !== processRef.deref() || !current())
        throw new Error("The original agent session is no longer open. Wait for another reply before asking on the side.");
      if (images.length && !agent.initResult?.agentCapabilities?.promptCapabilities?.image)
        throw new Error("This session cannot take a picture with the question.");
      const r = await this.#weighFork(null, upstream, text, signal, { parent, current, images });
      return { ...r, model, effort };
    };
  }

  /**
   * A fork of a running turn's session weighs the person's note while the agent works on (k16, the forked steer): forked
   * as the session stands — mid-prompt, a call of its own maybe still running, whose result the fork does not see —
   * opened as the session was, its MCP servers and options, so it reads the session's cache, but at an address of its
   * own (sessions.js `forkGiven`, `#weighAt`): nothing it calls is taken for the turn's, its hooks before a call keep it
   * to reading (`#weighHook`), and whatever it asks is refused. On the session's model and effort, in the mode in which
   * its agent asks before it acts, prompted once; → its final message's words, and what it spent. A stop (`signal`)
   * cancels its prompt, waited for FORK_STOP_MS at most; the fork is let go of however it ends, deleted where the agent
   * deletes a session, and the agent with it once nothing else holds it.
   * @param {LiveTurn | null} turn @param {any} upstream @param {string} prompt @param {AbortSignal} signal
   * @param {{ parent: any, current: () => boolean, images: import("./prompt.js").SteerImage[] }} [question]
   * @returns {Promise<{ text: string, usage: { input: number, cacheRead: number, cacheWrite: number, output: number } | null }>}
   */
  async #weighFork(turn, upstream, prompt, signal, question) {
    const can = turn ? this.#forkable(turn) : !!question;
    if (can !== true) throw new Error(String(can));
    const conv = turn ? turn.conv : question?.parent;
    const proc = /** @type {any} */ (this.#liveProc(conv));
    const given = question ? this.#readingFork(conv, upstream, proc) : forkGiven(conv.opened);
    if (!given) throw new Error("the session holds no address of Filament's to give a fork its own");
    const acp = upstream.acp || {};
    const w = turn ? { kind: /** @type {const} */ ("weigh"), conv, parent: turn, token: given.token, heard: false, hookless: false }
      : { kind: /** @type {const} */ ("question"), conv, token: given.token, heard: false, hookless: false };
    this.#forksAt.set(given.token, w);
    /** @type {string[]} */
    const notes = [];
    const reader = createTextReader();
    let sid = "";
    /** Ends the wait for an agent that never answered the fork's cancel. @type {(r: any) => void} */
    let unanswered = () => {};
    const gaveUp = new Promise((r) => (unanswered = r));
    /** @type {ReturnType<typeof setTimeout> | null} */
    let late = null;
    const onAbort = () => {
      try {
        if (sid) proc.notify("session/cancel", { sessionId: sid });
      } catch {}
      late ??= setTimeout(() => unanswered({ stopReason: "cancelled" }), FORK_STOP_MS);
    };
    // The agent is not let go of while the fork works.
    const free = this.working(proc, upstream.id);
    try {
      const meta = given.sessionMeta;
      if (question) {
        const options = meta?._meta?.claudeCode?.options;
        if (!options) throw new Error("This agent cannot open a temporary session.");
        meta._meta.claudeCode.options = { ...options, persistSession: false };
      }
      const separate = (/** @type {string} */ id) => id && id !== conv.sessionId && !this.turns.has(id) &&
        !this.#writing.has(id) && ![...this.convs.values()].some((c) => c.sessionId === id);
      const late = this.#lateFork(proc, upstream.id);
      const made = await proc.request("session/fork", { sessionId: conv.sessionId, cwd: conv.cwd, mcpServers: given.mcpServers, ...meta }, 0, signal,
        (/** @type {any} */ reply) => { if (separate(String(reply?.sessionId || ""))) late(reply); });
      if (!separate(String(made?.sessionId || ""))) throw new Error(`${agentTitle(upstream)} did not return a separate session.`);
      sid = String(made.sessionId);
      this.#writing.set(sid, question ? "summary" : "weigh");
      this.#op(`forked an agent session on ${upstream.id} ${question ? "for a side question" : "to weigh the person's message"} (${sid.slice(0, 12)})`, {
        sub: "fork",
        detail: { upstream: upstream.id, method: "session/fork", sessionId: sid, from: conv.sessionId },
        ref: { upstreamId: upstream.id, sessionId: sid },
      });
      const offer = readSessionOffer(made || {});
      const f = { ...resumedConversation({ found: { sessionId: sid }, proc, upstream, acp, cwd: conv.cwd, offer }), paramOptions: offer.params };
      // The session's model and effort, so the fork reads its cache, in the mode in which its agent asks before it acts:
      // its hooks keep it to reading, and what they leave to its agent's own ask Filament refuses (`#writing`) — never a
      // mode that asks nobody, where a hook that failed would let a call run (the hook door carries on where it fails).
      const asking = question && conv.mode === "plan" ? (f.availableModes?.includes("plan") ? "plan" : null) : askingMode(f);
      if (!asking) throw new Error(`${agentTitle(upstream)} offers no mode in which it asks before it acts, which a fork that only reads needs`);
      await applySessionSettings({ proc, conv: f, acp, modelId: conv.modelId, effort: conv.effort, mode: asking, modeOverride: asking, notes, structured: [], signal });
      if (signal.aborted) throw new Error("stopped before the fork was asked");
      // Never in another mode: one in which it asks nobody would run what its hook, unheard, did not refuse.
      if (f.mode !== asking) throw new Error(`${agentTitle(upstream)}'s fork is not in its ${asking} mode to weigh the message in (${modeSaid(notes)})`);
      signal.addEventListener("abort", onAbort, { once: true });
      this.#listeners.set(sid, reader);
      this.#hearFirst(sid, w, onAbort);
      if (question && (!question.current() || f.modelId !== conv.modelId || (f.effort ?? null) !== (conv.effort ?? null)))
        throw new Error("The agent could not confirm the same session, model and effort. The question was not sent.");
      const asked = proc.request("session/prompt", { sessionId: sid, prompt: steerPrompt(prompt, question?.images) }, 0);
      // Given up on, its answer is no one's: the fork is let go of below.
      asked.catch(() => {});
      const res = await Promise.race([asked, gaveUp]);
      if (w.hookless) throw new Error(unheardFork(upstream));
      if (signal.aborted || res?.stopReason === "cancelled") throw new Error("stopped while the fork weighed the message");
      const met = reader.apiError();
      if (met) throw new Error(`${agentTitle(upstream)} met an API error as the fork weighed the message: ${met}`);
      return { text: reader.last(), usage: turnUsage([res], [], readProfile(proc.initResult, confirmedOf(upstream))).usage };
    } finally {
      if (late) clearTimeout(late);
      if (notes.length) this.log("debug", `[acp] ${String(sid || conv.sessionId).slice(0, 8)} weighing fork: ${notes.join("; ")}`);
      this.#forksAt.delete(given.token);
      this.ownListed.delete(given.token);
      if (sid) {
        this.#mustHear.delete(sid);
        this.#writing.delete(sid);
        this.#unlisten(sid, reader);
      }
      signal.removeEventListener("abort", onAbort);
      void (sid ? this.#dropFork(proc, upstream.id, sid, false, "the fork that weighed the person's message") : Promise.resolve()).finally(free);
    }
  }

  /**
   * Whether the agent compacts a harness chat's session itself when asked (HarnessV3-ACP AC5-5), from the session the
   * chat holds open in an agent process: where it publishes `/compact` for the session and says how its compaction went
   * (`reportsCompaction`: Claude's adapter). "fork" where it forks a session and can open the fork, which keeps the
   * session from before for Undo; else "session". Null with no such session, one the chat's next turn leaves (`base`),
   * or no compaction of its own.
   * @param {import("../../../core/ports.js").AgentChat} where
   * @returns {"fork" | "session" | null}
   */
  compacts(where) {
    const conv = this.#goesOn(where);
    const can = conv ? this.#ownCan(conv) : null;
    if (!conv || !can || moveFor(conv, where.base ?? null).move !== "stay") return null;
    const offered = (conv.commands || []).some((/** @type {any} */ c) => (typeof c === "string" ? c : c?.name) === "compact");
    if (!can.reportsCompaction || !offered) return null;
    return can.fork && can.reopen ? "fork" : "session";
  }
  /**
   * The agent compacts a harness chat's session itself (HarnessV3-ACP AC5-5), queued after the chat's turns: forked
   * first where it forks one and `fork` asks — the copy, never opened, is the session from before — then its
   * `/compact`, with what to keep, in the session. Once the agent says it compacted, `record` lists it and names the
   * row the session stands on from then on, and the fork stays on the record as the session from before it, for Undo;
   * a failure, a stop or a refusal from `record` deletes the fork. No clock ends it (HarnessV3-FailurePoints §4 B): a
   * stop does.
   * @param {import("../../../core/ports.js").AgentOwnAsk} o
   * @returns {Promise<import("../../../core/ports.js").AgentOwnCompaction>}
   */
  compactOwn(o) {
    const convKey = this.#chatKey(o);
    const prev = this.turnQueues.get(convKey) || Promise.resolve();
    const mine = prev.catch(() => {}).then(() => this.#compactOwn(o, convKey));
    this.turnQueues.set(convKey, mine);
    const done = () => {
      if (this.turnQueues.get(convKey) === mine) this.turnQueues.delete(convKey);
    };
    mine.then(done, done);
    return mine;
  }
  /**
   * @param {import("../../../core/ports.js").AgentOwnAsk} o @param {string} convKey
   * @returns {Promise<import("../../../core/ports.js").AgentOwnCompaction>}
   */
  async #compactOwn({ upstream, keep, fork, record, base = null, signal = null, onEvent = null }, convKey) {
    const conv = this.convs.get(convKey);
    if (!conv || !this.#ownCan(conv)) throw new Error(`${agentTitle(upstream)} holds no open session of this chat to compact`);
    if (moveFor(conv, base).move !== "stay") throw new Error("the chat's next message leaves this session (a compaction was undone, or made since): nothing to compact in it");
    const proc = (!conv.lost && this.#liveProc(conv)) || (await this.#openAgain(upstream, conv, convKey, signal));
    // Opened again, it says for itself whether it still has a compaction of its own.
    if (!sessionCan(proc).reportsCompaction) throw new Error(`${agentTitle(upstream)} has no compaction of its own that Filament can ask for now`);
    const can = readProfile(proc.initResult).sessions;
    const sid = conv.sessionId;
    let forkId = "";
    const reader = createTextReader(onEvent || undefined);
    const onAbort = () => {
      try {
        proc.notify("session/cancel", { sessionId: sid });
      } catch {}
    };
    // The agent is not let go of while it compacts (the bug report's P3).
    const free = this.working(proc, upstream.id);
    // Another chat's turn on the session (each resumed it) ends first; a stop while it waits ends it there, nothing
    // forked or asked (the bug report's X5).
    const release = await this.lockSession(sid, signal);
    const started = Date.now();
    try {
      if (signal?.aborted) throw new Error("stopped before the agent was asked");
      if (fork && can.fork && (can.resume || can.load)) {
        const made = await proc.request("session/fork", { sessionId: sid, cwd: conv.cwd, mcpServers: conv.opened?.mcpServers || [], ...dirsOf(conv.opened) }, 0, signal, this.#lateFork(proc, upstream.id));
        forkId = String(made?.sessionId || "");
        if (!forkId) throw new Error(`${agentTitle(upstream)} forked no session (its session/fork answered without one)`);
        this.#op(`forked an agent session on ${upstream.id}: the session from before its own compaction (${forkId.slice(0, 12)})`, {
          sub: "fork",
          detail: { upstream: upstream.id, method: "session/fork", sessionId: forkId, from: sid },
          ref: { upstreamId: upstream.id, sessionId: forkId },
        });
      }
      if (signal?.aborted) throw new Error("stopped before the agent was asked");
      // A stop cancels the /compact, never what ran on the session before it.
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#listeners.set(sid, reader);
      const res = await proc.request("session/prompt", { sessionId: sid, prompt: [{ type: "text", text: keep ? `/compact ${keep}` : "/compact" }] }, 0);
      const said = reader.compaction();
      // A compaction the agent finished stands, even with a stop that came too late for it.
      if (said?.state !== "completed") {
        if (signal?.aborted || res?.stopReason === "cancelled") throw new Error("stopped while the agent compacted");
        if (said?.state === "failed") throw new Error(String(said.error || "its compaction failed"));
        const words = reader.text().trim();
        throw new Error(`its /compact ended without a compaction${words ? `: ${words.slice(0, 200)}` : ""}`);
      }
      // What the compaction cost is its own, booked with it: the session's next turn counts its own from the figure it left.
      if (typeof reader.cost() === "number") this.#countFrom(proc, sid, reader.cost());
      // Its summary is the chat's where its session held the whole chat (`owes`); what it kept whole outside it, the end
      // of its newest turn (Claude keeps its newest answer), by its messages' uuids, which that turn's record places.
      const summary = owes(conv) ? "" : String(said.summary || "").trim();
      const kept = summary && Array.isArray(said.kept) && said.kept.length ? said.kept.map(String) : null;
      /** @type {import("../../../core/ports.js").AgentOwnCompaction} */
      const facts = { tokensBefore: Number(said.tokensBefore) || 0, tokensAfter: Number(said.tokensAfter) || 0, ms: Number(said.ms) || Date.now() - started, usage: turnUsage([res], [], readProfile(proc.initResult, confirmedOf(upstream))).usage, forked: !!forkId, instructed: !!keep, ...(said.id ? { compactionId: String(said.id) } : {}), ...(said.bare ? { bare: true } : {}), session: sid, ...(summary ? { summary } : {}), ...(kept ? { kept } : {}), ...(owes(conv) ? { owes: true } : {}) };
      // The session as it stood before, with what it had of Filament's context then.
      const was = forkId ? { ...conv, sessionId: forkId, procKey: null, given: conv.given ? stateOf(conv.given) : conv.given, before: conv.before ?? null, made: true } : null;
      // What Filament said ahead of its prompts may be summarised away, steering too: the next prompt says it again
      // (AC4-1, AC-R4).
      agentCompacted(conv);
      if (facts.tokensAfter) conv.context = { ...(conv.context || {}), used: facts.tokensAfter };
      // What it holds as last said is from after its compaction, none where it said no figure: the next turn's step weighs
      // its line against it (`heldNow`), never the count from before (the lead's X14a).
      conv.usedSeen = facts.tokensAfter;
      conv.usedSeenIn = facts.tokensAfter ? sid : null;
      const id = record(facts);
      if (was) conv.before = was;
      conv.basedOn = id;
      this.convs.save();
      forkId = "";
      return facts;
    } catch (e) {
      this.#lostUnder(conv, e);
      const met = reader.apiError();
      if (met && e instanceof Error && !e.message.includes(met)) e.message = `${e.message}: ${met}`;
      throw e;
    } finally {
      this.#unlisten(sid, reader);
      release();
      signal?.removeEventListener("abort", onAbort);
      // An agent let go of meanwhile stops once the fork it made is let go of.
      void (forkId ? this.#dropFork(proc, upstream.id, forkId, true) : Promise.resolve()).finally(free);
    }
  }

  /**
   * Whether the upstream's agent goes without its own sub-agent tool beside Filament's: Claude's adapter, whose session
   * options carry the tools it blocks (toolset.js `CLAUDE_OWN_AGENTS`), an agent whose process started with it off
   * (`procOff`, own-agents.js), and one whose every call of it is refused (held-calls.js `refusesAtCall`: Grok Build's).
   * @param {string | null | undefined} upstreamId @param {boolean | undefined} procOff
   */
  #ownHeld(upstreamId, procOff) {
    const id = String(upstreamId || "");
    return this.profiles.all()[id]?.rawMessages === true || procOff === true || refusesAtCall({ id, acp: this.latestAcp.get(id) || {} });
  }
  /**
   * Grok Build's hook before a call (grok-ask.js, the server's door for it) finds the conversation behind its address's
   * token here: where Filament's tools stand for it (`#mcpAt`), with the turn running on its session, which answers the
   * hook (`#grokHookAnswer`). Its token is the conversation's alone, made of the bridge's secret (`grokAskToken`): never
   * a token of Filament's MCP door, which a session given none of Filament's tools has none of, and which its address,
   * in a file of Filament's, would hand whatever reads it. Null for a token no conversation here holds. A session
   * another chat took on (`#rest`) may keep the plugin folder, and so the token, it was first opened with: the turn on
   * the session answers, with its own conversation.
   * @param {string | null | undefined} token @returns {import("../../../core/ports.js").McpContext | null}
   */
  contextForGrokAsk(token) {
    if (!token) return null;
    for (const [k, c] of this.convs)
      if (grokAskToken(this.#askSecret, String(k)) === token) {
        const turn = this.turns.get(c.sessionId) || null;
        const live = turn && !turn.done ? turn : null;
        const conv = live && live.convKey !== k ? this.convs.get(live.convKey) || c : c;
        return { ...this.#mcpAt(conv, String(conv.mcpToken || ""), live), hookAnswer: live ? (/** @type {string} */ event, /** @type {any} */ payload, /** @type {import("../turn-bridge.js").HookHold | undefined} */ o) => this.#grokHookAnswer(live, conv, event, payload, o) : null };
      }
    return null;
  }
  /**
   * The MCP toolset (src/http/mcp.js) finds the conversation behind a token here.
   * @param {string | null | undefined} token @returns {import("../../../core/ports.js").McpContext | null}
   */
  contextForMcpToken(token) {
    if (!token) return null;
    // A fork that only reads, at an address of its own: one that weighs the person's note beside a running turn (k16),
    // or writes Filament's summary (AC5-4).
    const w = this.#forksAt.get(token);
    if (w) return w.kind === "weigh" ? this.#weighAt(w) : this.#summaryAt(w);
    // What the server lists at this address, kept by it: a permission request of the session's is Filament's own hand
    // only for one of these (`loopCalls`).
    const listed = (/** @type {string[]} */ names) => void this.ownListed.set(token, new Set(names));
    // And what it answered the session as its agent listed it, which a fork of it is answered (`#weighAt`, `#summaryAt`).
    const opened = this.keepsOpened(token);
    // A call finds its turn as the session's own requests do (`#turnFor`, the bug report's P1): while the agent's own
    // turn is asked for, the turn that takes the session judges it, not the one before it, ended.
    for (const [k, c] of this.convs)
      if (c.mcpToken === token)
        return { ...this.#mcpAt(c, token, this.turns.get(c.sessionId) || null), hookFor: this.#hookFor(c.upstreamId, k, c), listed, opened, settled: async () => this.#mcpAt(c, token, (await this.#turnFor(c.sessionId)) || null) };
    // The session opening: what its turn plans, its split of its agent's budget among it once the bridge made it — the
    // list its agent takes as it opens is its share (s6 g-agy: the offline check of 11-28 found it the core set alone).
    const p = this.pendingMcp.get(token);
    if (p) return { conv: null, turn: null, cwd: p.cwd, upstream: p.upstream, native: p.native !== false, chain: p.chain, results: p.results ?? null, turnId: null, graph: p.graph === true, report: p.report === true, launch: p.launch === true, held: p.launch === true && this.#ownHeld(p.upstream?.id, p.ownOff), visuals: p.visuals === true, artifacts: p.artifacts === true, thread: p.thread === true, flow: p.flow === true, browser: p.browser === true, skills: p.skills === true, ask: p.ask === true, split: p.split ?? null, reserve: Number(p.reserve) || 0, shape: p.shape ?? null, door: p.door ?? null, leftOut: p.leftOut === true, confined: p.confined === true, by: p.by ?? null, ...(p.space === false ? { space: false } : {}), ...(p.checklist === false ? { checklist: false } : {}), handsOff: p.handsOff ?? [], emit: null, hookFor: p.convKey ? this.#hookFor(String(p.upstream?.id || ""), p.convKey, null) : null, listed, opened };
    return null;
  }
  /**
   * Where its agent's process runs the hooks at a conversation's address at other sessions' events too (the
   * catalogue's `sessionsShareProcess`), what a hook there is answered in (McpContext `hookFor`, `#hookAt`): its
   * conversation `own`, keyed `convKey`, or none yet while its session opens; null for any other agent.
   * @param {string} upstreamId @param {string} convKey @param {any} own
   */
  #hookFor(upstreamId, convKey, own) {
    const root = this.hooksDir;
    if (!root || !confirmedOf({ acp: this.latestAcp.get(upstreamId) || {} }).sessionsShareProcess) return null;
    return (/** @type {any} */ payload) => this.#hookAt(agyHooksFolder(root, convKey), upstreamId, own, payload);
  }
  /**
   * Where Filament's tools stand for a conversation behind an MCP token, `turn` its turn (AC4-2, AC4-5): the session the
   * newest turn ran in, and that turn while it runs; the graph's tool where the session was given it. Only a
   * conversation whose own flag says so is native (`=== true`): anything else would hand the six file tools to every
   * bridge mode — including `off`, whose whole promise is that the chat client is never involved. The pending token is
   * consulted too, because it is set before the session is opened and so covers the window where the agent connects
   * while this turn is still establishing the session.
   * @param {any} c @param {string} token @param {BridgeTurn | null} turn
   * @returns {import("../../../core/ports.js").McpContext}
   */
  #mcpAt(c, token, turn) {
    const live = turn && !turn.done ? turn : null;
    return {
      conv: c,
      turn,
      cwd: c.cwd,
      upstream: { id: c.upstreamId, name: c.upstreamId, acp: this.latestAcp.get(c.upstreamId) || {} },
      native: c.mcpNative === true || this.pendingMcp.get(token)?.native === true,
      // The chat, as the turn opening the session names it where Filament holds no turn of the session yet (after a
      // restart): the agent lists its tools as the session opens, and the graph's and the launch's are the chat's.
      chain: turn?.toolsAt?.chain ?? this.pendingMcp.get(token)?.chain ?? null,
      // The conversation's key at Filament's MCP door, the one the session's answers are kept whole under (s6 g-results).
      results: turn?.toolsAt?.door ?? this.pendingMcp.get(token)?.results ?? null,
      // The chat its answers go by between its turns too — a cycle its agent began by itself, the turn long gone —:
      // the one its conversation was last given (k15). The running turn's redaction, as it read the chat's settings.
      privacyChain: c.toolsChain ?? null,
      redact: live?.toolsAt?.redact ?? null,
      turnId: live?.toolsAt?.turn ?? null,
      graph: c.toolsGraph === true || this.pendingMcp.get(token)?.graph === true,
      report: c.toolsReport === true || this.pendingMcp.get(token)?.report === true,
      launch: !!c.toolsLaunch || this.pendingMcp.get(token)?.launch === true,
      // Its agent's own sub-agent tool held back beside Filament's (`#ownHeld`), so the words say so plainly (the owner's
      // prompt pass of 11-08). A chat at rest holds no process: the one its session opens in again starts as it was
      // opened (`#openAgain`), so the words say what that one will hold (the bug hunt of r-map).
      held: (!!c.toolsLaunch || this.pendingMcp.get(token)?.launch === true) && this.#ownHeld(c.upstreamId, (c.procKey ? this.procs.get(c.procKey)?.ownOff : undefined) ?? this.pendingMcp.get(token)?.ownOff ?? heldAtStart({ id: c.upstreamId, acp: this.latestAcp.get(c.upstreamId) || {} }, heldOpened(c.opened)).held),
      visuals: c.toolsVisuals === true || this.pendingMcp.get(token)?.visuals === true,
      artifacts: c.toolsArtifacts === true || this.pendingMcp.get(token)?.artifacts === true,
      thread: c.toolsThread === true || this.pendingMcp.get(token)?.thread === true,
      flow: c.toolsFlow === true || this.pendingMcp.get(token)?.flow === true,
      browser: c.toolsBrowser === true || this.pendingMcp.get(token)?.browser === true,
      skills: c.toolsSkills === true || this.pendingMcp.get(token)?.skills === true,
      ask: c.toolsAsk === true || this.pendingMcp.get(token)?.ask === true,
      // Its split of its agent's budget for its servers' tools (s6 g-agy), and what of that budget its program spends
      // besides: as the turn opening it plans, which may split it otherwise than the open before, else as it opened.
      split: this.pendingMcp.has(token) ? (this.pendingMcp.get(token)?.split ?? null) : (c.toolsSplit ?? null),
      reserve: Number(this.pendingMcp.has(token) ? this.pendingMcp.get(token)?.reserve : c.toolsReserve) || 0,
      // What Filament's own tools are shaped for, the agent's program's probed limits by name (core/tool-shape.js), as the
      // turn opening it plans, else as the session opened.
      shape: this.pendingMcp.has(token) ? (this.pendingMcp.get(token)?.shape ?? null) : (c.toolsShape ?? null),
      // Its door to the chat's servers at Filament's MCP door (s6 g-door), as the turn opening it plans, else as it opened.
      door: this.pendingMcp.has(token) ? (this.pendingMcp.get(token)?.door ?? null) : (c.toolsDoor ?? null),
      // The sub-agent, and a card without the Space, as its newest turn says them, or the turn opening the session where
      // none runs yet — not that alone, which the sweep lets go of 30 minutes on, a longer turn's calls left as nobody's
      // (the bug hunt of 11-08).
      by: turn?.toolsAt?.by ?? this.pendingMcp.get(token)?.by ?? null,
      ...(turn?.toolsAt?.space === false || this.pendingMcp.get(token)?.space === false ? { space: false } : {}),
      // Filament's checklist kept from it where the person switched the loop's plan off (k13), as the session opened.
      ...((this.pendingMcp.has(token) ? this.pendingMcp.get(token)?.checklist : c.toolsChecklist) === false ? { checklist: false } : {}),
      // Filament's file tools kept from it where the person switched them off (k18), as the turn opening it plans, else as
      // the session opened.
      handsOff: this.pendingMcp.has(token) ? (this.pendingMcp.get(token)?.handsOff ?? []) : String(c.toolsHandsOff || "").split(",").filter(Boolean),
      // A chat Memory settings leave out, as its newest turn says, or the turn opening its session: none of memory's tools.
      leftOut: turn?.toolsAt?.leftOut === true || this.pendingMcp.get(token)?.leftOut === true,
      // A caller that reaches its own project's sessions alone, as its newest turn says, or the turn opening its session;
      // with neither to place the caller (a restart, a turn ended long ago), unsaid: Filament's server keeps memory's
      // tools to the project then.
      ...(turn || this.pendingMcp.has(token) ? { confined: turn?.toolsAt?.confined === true || this.pendingMcp.get(token)?.confined === true } : {}),
      // What the call says once it is done goes to the request it came in under, should the turn end meanwhile (`sayer`).
      emit: live ? live.sayer() : null,
      // A call of Filament's own that acts for the agent — the browser — judged by the chat's switch (AT-D7).
      permit: (/** @type {any[]} */ calls, /** @type {string} */ what, /** @type {{ signal?: AbortSignal | null } | undefined} */ o) => this.permitCalls(live, { id: c.upstreamId, name: c.upstreamId }, calls, what, o),
      judgeNow: (/** @type {any[]} */ calls) => this.judgeNow(live, calls),
      modeNow: () => this.modeNow(live),
      // A command's ask on another machine, put to the person on the turn's card (the remote-agents plan's c-tools), and
      // the session's rule that asks first for one.
      askPerson: (/** @type {any} */ form, /** @type {any} */ o) => this.askPerson(live, form, o),
      rulesAsk: (/** @type {any[]} */ calls) => this.rulesAsk(live, calls),
      // The session, or a fork of it, writes Filament's summary (AC5-4): Filament's tools refuse their calls.
      writing: c.writing === true,
      // A harness chat's session: with no turn of it running, Filament's hands do nothing for it (P1).
      chat: !!c.chain,
      // What a hook of its agent's is answered (http/agent-hooks.js): by the running turn (its `toolsAt.hookAnswer`,
      // app/acp-turn.js), none between turns; and a fault of Filament's own in answering one, said on that turn's record
      // once a turn.
      hookAnswer: live && typeof live.toolsAt?.hookAnswer === "function" ? (/** @type {string} */ event, /** @type {any} */ payload, /** @type {import("../turn-bridge.js").HookHold | undefined} */ o) => this.#hookAnswer(live, c, event, payload, o) : null,
      hookFault: live
        ? (/** @type {string} */ why) => {
            if (live.hookFaulted || live.done) return;
            live.hookFaulted = true;
            (live.notes ||= []).push(`acp: ${why}`);
          }
        : null,
    };
  }
  /**
   * The context a hook through the hooks folder `folder` is answered in (`#hookFor`), where its agent's process runs
   * every hooks folder it was given at each event of any of its sessions (the catalogue's `sessionsShareProcess`): each
   * hook names the session whose event it is (`conversationId`, the probe's `hooks.callNamesItsSession`), and the turn
   * on that session answers it, with the conversation it is of; where none runs, the conversation that holds the
   * session, which no turn answers. A hook of agy's own sub-agent names the sub-agent's conversation, which no
   * conversation here holds, and the session whose turn launched it (`rootConversationId`, the probe's
   * `hooks.rootConversationId`), whose turn answers it: agy runs the sub-agent's calls in that session's process, every
   * folder of it at each, while the session's prompt waits for the sub-agent's end (`subagents.promptWaitsForSub`), so
   * the chat that launched it judges them, never another chat whose folder runs there. The root each sub-agent's hook
   * named is kept (`#agyRootOf`), so one a sub-agent launched reaches the session at the top whichever of them its hook
   * names. A chat's folder runs in each process it was given to (`hooksGiven`): beside another chat's in a session two
   * chats went on in, and there still once it goes on elsewhere (`#homeOf`); those events are the session's, never this
   * chat's turn's. Only a session in a process the folder was given to is reached through it: a hook that reaches its
   * session through a folder its process was not given, or a sub-agent's whose session no conversation here holds (its
   * chat let go of while it ran), is answered by no turn, in `own`'s conversation. Null, the folder's own
   * conversation's (`own`): a hook that names a session of `own`'s, or names none, or one no conversation here holds —
   * the session its turn opens, before its record says so.
   * @param {string} folder @param {string} upstreamId @param {any} own @param {any} payload
   * @returns {import("../../../core/ports.js").McpContext | null}
   */
  #hookAt(folder, upstreamId, own, payload) {
    const named = payload?.conversationId;
    if (typeof named !== "string" || !named) return null;
    /** The conversation that holds session `sid`, with the turn on it where one runs. @param {string} sid */
    const holderOf = (sid) => {
      const live = this.turns.get(sid);
      const its = live ? this.convs.get(live.convKey) : null;
      const conv = [its, ...this.convs.values()].find((x) => !!x && x.upstreamId === upstreamId && x.sessionId === sid);
      return conv ? { conv, turn: live && its === conv ? live : null } : null;
    };
    const root = payload?.rootConversationId;
    let at = holderOf(named);
    const sub = !at && typeof root === "string" && !!root && root !== named;
    if (sub) {
      // The session at the top, through the roots its sub-agents' hooks named, each passed once: a loop of them ends.
      let top = root;
      const seen = new Set([named, top]);
      for (let up = this.#agyRootOf.get(top); up !== undefined && !seen.has(up); up = this.#agyRootOf.get(top)) seen.add((top = up));
      at = holderOf(top);
      // Kept as long as the process the session at the top runs in, where the sub-agent runs too (`#keptBy`): one whose
      // top no chat here holds, or whose process is gone, runs nowhere a later hook could reach.
      const proc = at ? (at.turn?.proc ?? this.#liveProc(at.conv)) : null;
      if (proc && !proc.exited) {
        this.#agyRootOf.set(named, root);
        this.#keptBy(proc).subs.set(named, root);
      }
    }
    /** Answered by no turn: `own`'s conversation as it stands between its turns. */
    const nobody = () => (own ? this.#mcpAt(own, String(own.mcpToken || ""), null) : null);
    if (!at) return sub ? nobody() : null;
    if (at.conv === own) return null;
    if (!(at.turn?.proc ?? this.#liveProc(at.conv))?.hooksGiven?.has(folder)) return nobody();
    return this.#mcpAt(at.conv, String(at.conv.mcpToken || ""), at.turn);
  }
  /**
   * The root each of agy's own sub-agents' hooks named (`rootConversationId`), by the sub-agent's conversation
   * (`#hookAt`): a sub-agent's launched by a sub-agent names one of them, or the session at the top. Kept apart from
   * `#childOf`, whose sessions' updates reach their parent's turn: a sub-agent's conversation that a chat goes on in
   * later (`#id`) is that chat's own. Each as long as the process it runs in (`#keptBy`).
   * @type {Map<string, string>}
   */
  #agyRootOf = new Map();
  /**
   * The folders of Filament's hooks a session is opened with in process `p` (`hooksGiven`): agy runs each at every event
   * of any of its sessions for as long as it holds it, so a hook through one reaches a session there alone (`#hookAt`).
   * @param {any} p @param {any} params  the open's
   */
  #gaveHooks(p, params) {
    const root = this.hooksDir;
    if (!root) return;
    for (const d of Array.isArray(params?.additionalDirectories) ? params.additionalDirectories : []) if (insideOf(root, String(d))) (p.hooksGiven ||= new Set()).add(String(d));
  }
  /**
   * Where Filament's tools stand for a fork that weighs the person's note beside a running turn (k16): as for the
   * session it was forked from, under the turn it was forked under — its chat, its flags, its redaction —, and answered
   * the words and tools the session's address was as its agent listed them (`asOpened`, `ownOpened`), so its prompt is
   * the session's, which the provider's cache holds; but bound to no turn: none of its calls is the turn's, nothing it
   * says reaches the turn's events, it asks nobody, and its calls are refused but reading (http/mcp.js `weighs`). Its
   * hooks are its own handle's (`#weighHook`), each one heard (`#mustHear`).
   * @param {{ conv: any, parent: LiveTurn, token: string, heard: boolean }} w @returns {import("../../../core/ports.js").McpContext}
   */
  #weighAt(w) {
    const base = this.#mcpAt(w.conv, String(w.conv.mcpToken || ""), w.parent);
    return {
      ...base,
      asOpened: this.ownOpened.get(String(w.conv.mcpToken || "")) ?? null,
      turn: null,
      turnId: null,
      emit: null,
      permit: null,
      judgeNow: null,
      modeNow: null,
      askPerson: null,
      rulesAsk: null,
      hookFault: null,
      weighs: true,
      ownHooks: true,
      listed: (/** @type {string[]} */ names) => void this.ownListed.set(w.token, new Set(names)),
      hookAnswer: async (/** @type {string} */ event, /** @type {any} */ payload) => {
        w.heard = true;
        return this.#weighHook(w, event, payload);
      },
    };
  }
  /**
   * Where Filament's tools stand for a fork that writes Filament's summary (AC5-4) at an address of its own: as for the
   * session it was forked from between its turns — under its newest turn, whose chat names the tools its server lists
   * (`contextForMcpToken`) —, and answered the words and tools the session's address was as its agent listed them
   * (`asOpened`, `ownOpened`), so its prompt is the session's, which the provider's cache holds; bound to no turn, asking
   * nobody, its calls refused (http/mcp.js `writing`), its hooks its own handle's (`#summaryHook`), each one heard
   * (`#mustHear`).
   * @param {{ kind: "summary" | "question", conv: any, token: string, heard: boolean }} w @returns {import("../../../core/ports.js").McpContext}
   */
  #summaryAt(w) {
    const base = this.#mcpAt(w.conv, String(w.conv.mcpToken || ""), this.turns.get(w.conv.sessionId) || null);
    return {
      ...base,
      asOpened: this.ownOpened.get(String(w.conv.mcpToken || "")) ?? null,
      turn: null,
      turnId: null,
      emit: null,
      permit: null,
      judgeNow: null,
      modeNow: null,
      askPerson: null,
      rulesAsk: null,
      hookFault: null,
      writing: true,
      ownHooks: true,
      listed: (/** @type {string[]} */ names) => void this.ownListed.set(w.token, new Set(names)),
      hookAnswer: async (/** @type {string} */ event, /** @type {any} */ payload) => {
        w.heard = true;
        if (w.kind === "question" && event === "PreToolUse") return preToolDecision("deny", "Answer the side question without using tools.");
        return this.#summaryHook(event, payload);
      },
    };
  }
  /**
   * A hook of a fork that writes Filament's summary (AC5-4), answered by the fork alone: before a call, a tool of its
   * agent's own that only reads (`CLAUDE_READS`) goes on to its agent's own ask, as its reads did in the mode that changes
   * nothing — one it asks for Filament refuses (`#writing`) —; anything else is refused in the words Filament's own tools
   * answer it meanwhile, which its model reads, the person's own rules that would run it unasked among what this refuses.
   * Every other event carries on.
   * @param {string} event @param {any} payload @returns {object}
   */
  #summaryHook(event, payload) {
    if (event !== "PreToolUse") return {};
    return CLAUDE_READS.has(String(payload?.tool_name || "")) ? {} : preToolDecision("deny", WRITING_REFUSAL);
  }
  /**
   * The address of its own a fork that only reads opens at (sessions.js `forkGiven`), where Filament's hook before a call
   * keeps it to reading: the session was given Filament's hooks, its agent takes them, and nothing the person's own
   * settings say keeps them from it (`claudeHooksRefused`, read now, as the fork's own process reads them as it opens).
   * Null where any of that fails.
   * @param {any} conv @param {any} upstream @param {any} proc
   */
  #readingFork(conv, upstream, proc) {
    const given = forkGiven(conv.opened);
    if (!given?.hooked || !readProfile(proc.initResult, confirmedOf(upstream)).hooks) return null;
    const env = agentEnv(agentLaunchEnv(upstream), upstream.acp?.envRemove).env;
    return claudeHooksRefused({ cwd: conv.cwd, env })(hookAddress(given.url, CLAUDE_HOOK_EVENTS[0])) ? null : given;
  }
  /**
   * Stops a fork that only reads at its first output (`stop`, its prompt's cancel) where none of its hooks has reached
   * Filament by then (`#mustHear`), on the record as `hookless`.
   * @param {string} sid @param {{ heard: boolean, hookless: boolean }} w @param {() => void} stop
   */
  #hearFirst(sid, w, stop) {
    this.#mustHear.set(sid, () => {
      if (w.heard) return;
      w.hookless = true;
      stop();
    });
  }
  /**
   * A hook of a fork that weighs the person's note (k16), answered by the fork alone: before a call, a tool of its
   * agent's own that only reads (`CLAUDE_READS`) runs where the chat's switch and rules would run it now, asking nobody
   * — the turn it was forked under judges it, and with that turn over nothing does —; Filament's own, one its server
   * listed at the fork's own address, goes past its agent's own ask (which Filament refuses the fork, `#writing`) to that
   * server, which refuses all but reading in the loop's fork's words (http/mcp.js); anything else is refused in words its
   * model reads. Every other event carries on.
   * @param {{ conv: any, parent: LiveTurn, token: string }} w @param {string} event @param {any} payload
   * @returns {object}
   */
  #weighHook(w, event, payload) {
    if (event !== "PreToolUse") return {};
    const name = String(payload?.tool_name || "");
    const own = /^mcp__filament__(.+)$/.exec(name);
    if (own) return this.ownListed.get(w.token)?.has(own[1]) ? preToolDecision(/** @type {any} */ ("allow"), "Filament's own tool: its server answers a fork that weighs") : preToolDecision("deny", WEIGH_REFUSAL);
    if (!CLAUDE_READS.has(name)) return preToolDecision("deny", WEIGH_REFUSAL);
    // A tool search reads no file: nothing of the chat's judges it.
    if (name === "ToolSearch") return {};
    const tc = claudeHookCall(payload);
    const calls = tc ? loopCalls(tc, String(w.conv.upstreamId), process.platform, null, serverNames(w.conv)) : null;
    const live = w.parent && !w.parent.done ? w.parent : null;
    // Its name says it only reads; whether it may read this, here, is the switch's: its fences, its rules.
    return Array.isArray(calls) && this.judgeNow(live, calls) === "run" ? {} : preToolDecision("deny", WEIGH_READ_REFUSED);
  }
  /**
   * What a hook of a session's agent is answered while its turn runs (http/agent-hooks.js): the turn's own answer first
   * (app/acp-turn.js `toolsAt.hookAnswer`, which counts each hook and holds what the turn says of a call — the person's
   * objection, a sleep while a sub-agent of its own runs), then, before a tool call that answer leaves undecided, the
   * session's switch's (`#preToolAnswer`).
   * @param {LiveTurn} live @param {any} c  the session's conversation @param {string} event @param {any} payload
   * @param {import("../turn-bridge.js").HookHold} [o]
   * @returns {Promise<object>}
   */
  async #hookAnswer(live, c, event, payload, o = {}) {
    // Antigravity's, in its own shape (agy-hook-relay.js): its event's name in its own spelling (`hookEventName`, where
    // Claude Code's and Codex's say `hook_event_name`), a call under `toolCall`.
    if (typeof payload?.hookEventName === "string") return this.#agyHookAnswer(live, c, payload, o);
    const own = live.toolsAt?.hookAnswer;
    if (typeof own !== "function") return {};
    const id = event === "PreToolUse" ? String(payload?.tool_use_id || "") : "";
    this.#markRuled(live, id);
    /** @type {object} */
    let said;
    try {
      said = await own(event, payload, o);
    } catch (e) {
      // Its rules never came to an answer: its ask meets them.
      if (id) this.#ruledAtHook.get(live)?.delete(id);
      throw e;
    }
    if (event !== "PreToolUse" || /** @type {any} */ (said)?.hookSpecificOutput?.permissionDecision) return said;
    return this.#preToolAnswer(live, c, payload, o);
  }
  /**
   * The folder of Filament's hooks for a conversation with Antigravity, written as it should stand now (agy-hooks.js
   * `writeAgyHooks`: its hook door's address at the session's token), or null where its session takes none: an agent
   * whose program runs no folder's hooks before its calls (`toolHooks`, from agy 1.5.15) or takes no added folders, a
   * turn no chat's switch judges (an outside client's: its upstream's policy answers what its agent asks),
   * Filament's server not offered, or not over HTTP, which its hook posts to. Written where it cannot be, said on the
   * record, and none: its own file tools then go judged by nobody. The folders no conversation holds go first,
   * once a start.
   * @param {{ can: import("./profile.js").AgentProfile, turn: LiveTurn, plan: { wantMcp: boolean, mcpToken: string }, mcpBase: unknown, convKey: string, title: string, notes: string[] }} o
   * @returns {string | null}
   */
  #agyHooksFor({ can, turn, plan, mcpBase, convKey, title, notes }) {
    if (!this.hooksDir || !can.toolHooks || !can.sessions.additionalDirectories || !turn.permits || !plan.wantMcp || !/^https?:\/\//i.test(String(mcpBase || ""))) return null;
    const folder = agyHooksFolder(this.hooksDir, convKey);
    try {
      if (!this.#hooksPruned) {
        this.#hooksPruned = true;
        const gone = pruneAgyHooks(this.hooksDir, new Set([folder, grokAsksRoot(this.hooksDir), ...[...this.convs.keys()].map((k) => agyHooksFolder(/** @type {string} */ (this.hooksDir), String(k)))]));
        if (gone.length) this.log("debug", `[acp] let go of ${gone.length} folder(s) of Filament's hooks no conversation holds`);
      }
    } catch (/** @type {any} */ e) {
      this.log("warn", `[acp] could not prune old Antigravity hooks (${e?.code || "unavailable"})`);
    }
    try {
      writeAgyHooks(folder, { address: mcpAddress(/** @type {string} */ (mcpBase), plan.mcpToken) });
      return folder;
    } catch (/** @type {any} */ e) {
      notes.push(`acp: ${title}'s own file tools (write_file, edit_file, read_file) go judged by nobody in this turn: Filament's hooks before its calls could not be written (${String(e?.message || e).slice(0, 200)})`);
      return null;
    }
  }
  /**
   * A conversation let go of judges nothing more through its folder of Filament's hooks for Antigravity, where it has
   * one (agy-hooks.js `quietAgyHooks`): a session it was opened in may stay open for another conversation, its folder
   * running there still. One let go of while work of its runs or waits (`inUse`: let go of from the console, its chat
   * deleted) keeps its hooks until the idle sweep finds it done (`#toQuiet`): meanwhile its door, which holds its token
   * no more, refuses agy's own file tools, as a call nobody judges. Where it cannot be written, said in the log.
   * @param {string} convKey
   */
  #quietHooks(convKey) {
    if (!this.hooksDir) return;
    if (this.inUse(convKey)) return void this.#toQuiet.add(convKey);
    try {
      quietAgyHooks(agyHooksFolder(this.hooksDir, convKey));
    } catch (/** @type {any} */ e) {
      this.log("warn", `[acp] a conversation let go of still has Filament's hooks for Antigravity in its folder, which could not be emptied (${String(e?.message || e).slice(0, 200)})`);
    }
  }
  /** The conversations let go of while work of theirs ran, whose hooks the idle sweep empties once it is done (`#quietHooks`). @type {Set<string>} */
  #toQuiet = new Set();
  /**
   * The plugin folder of Filament's hook before Grok Build's calls for a conversation (grok-ask.js `writeGrokAsk`: its
   * hook at the conversation's own address on Filament's server, `contextForGrokAsk`), written as it should stand now,
   * or null where its session takes none: an agent the catalogue gives none (`askPlugin`), a turn no chat's switch judges
   * (an outside client's: its upstream's policy answers what its agent asks, and the rest its own rules run), Filament's
   * server not over HTTP, which the hook posts to. Written where it cannot be, said on the record, and none: what Grok
   * Build's own rules run unasked then goes judged by nobody. The folders no conversation holds go first, once a start.
   * @param {{ can: import("./profile.js").AgentProfile, turn: LiveTurn, mcpBase: unknown, convKey: string, title: string, notes: string[] }} o
   * @returns {string | null}
   */
  #grokAskFor({ can, turn, mcpBase, convKey, title, notes }) {
    if (!this.hooksDir || !can.askPlugin || !turn.permits || !/^https?:\/\//i.test(String(mcpBase || ""))) return null;
    const folder = grokAskFolder(this.hooksDir, convKey);
    try {
      if (!this.#grokAsksPruned) {
        this.#grokAsksPruned = true;
        const gone = pruneGrokAsk(this.hooksDir, new Set([folder, ...[...this.convs.keys()].map((k) => grokAskFolder(/** @type {string} */ (this.hooksDir), String(k)))]));
        if (gone.length) this.log("debug", `[acp] let go of ${gone.length} folder(s) of Filament's hook for Grok Build no conversation holds`);
      }
    } catch (/** @type {any} */ e) {
      this.log("warn", `[acp] could not prune old Grok Build hooks (${e?.code || "unavailable"})`);
    }
    try {
      writeGrokAsk(folder, grokAskAddress(String(mcpBase), grokAskToken(this.#askSecret, convKey)));
      return folder;
    } catch (/** @type {any} */ e) {
      notes.push(`acp: what ${title}'s own rules run without asking (its read-only tools and commands) goes judged by nobody in this turn: Filament's hook before its calls could not be written (${String(e?.message || e).slice(0, 200)})`);
      return null;
    }
  }
  /**
   * How a turn's session stands for the calls of its agent's own that Filament refuses at their call (held-calls.js
   * `HeldAt`): a sub-agent's, with Filament's agent tool, another machine's agents' chat, come_back standing in for its
   * timers, the loop's switches the person turned off, and of `proc`, the process it runs in, the shell it runs its
   * commands in and the names its model reads its tools by (acp/profile.js `toolNames`, by its version).
   * @param {BridgeTurn} turn @param {any} proc
   * @returns {import("./held-calls.js").HeldAt}
   */
  #heldAt(turn, proc) {
    const sub = !!turn.toolsAt?.by;
    const agentsChat = turn.toolsAt?.agentsChat === true;
    const names = proc?.initResult ? readProfile(proc.initResult, confirmedOf({ type: "acp", acp: { command: proc.command } })).toolNames : null;
    return { sub, launch: !!turn.conv?.toolsLaunch, agentsChat, wakes: sub || (!agentsChat && !!turn.conv?.toolsLaunch), off: Array.isArray(turn.toolsAt?.off) ? turn.toolsAt.off : [], shell: proc?.commandShell ?? null, names };
  }
  /**
   * Grok Build's hook before one of its calls (grok-ask.js), at its conversation's own address, answered by the turn on
   * its session in Grok's words. A call that acts goes to Grok's own ask (`GROK_ASK_ANSWER`), which carries it whole to
   * the chat's switch (`permission`), where what Filament holds back, the turn's own rules and the switch meet it, as
   * before. A read, and a step of Grok's own that changes nothing of the person's (`grokJudgedAtHook`), whose ask Grok
   * Build 2.0 refuses or carries without its path, is judged here to the end, as that ask would judge it: one Filament
   * holds back in this session (held-calls.js `grokRefusal`), then the turn's own rules — the person's objection, their
   * pre-tool hooks, the sleep rule (`toolsAt.hookAnswer`), in Claude's terms as Antigravity's hook meets them —, then the
   * session's switch (`#hookJudged`: a card held at the hook where it asks the person). A refusal is the hook's deny,
   * whose words Grok's model reads as the call's result while its turn goes on (both versions, probed offline); a run is
   * `{}`, Grok's own rules, which run each of these unasked. Its own sub-agents' calls, under its session's plugins, and
   * each call of its script (2.0's Execute) come here as any of its calls; one that comes once its turn ended is refused.
   * @param {LiveTurn} live @param {any} c  the session's conversation @param {string} event @param {any} payload
   * @param {import("../turn-bridge.js").HookHold} [o]
   * @returns {Promise<object>}
   */
  async #grokHookAnswer(live, c, event, payload, o = {}) {
    if (event !== "PreToolUse" || !grokJudgedAtHook(String(payload?.tool_name ?? payload?.toolName ?? ""))) return GROK_ASK_ANSWER;
    if (live.done) return grokDeny(TURN_ENDED);
    // A read or a listing whose path Filament cannot read is judged nowhere: its ask would carry no path either.
    if (grokPathless(payload)) return grokDeny(GROK_PATHLESS);
    const tc = grokHookCall(payload);
    const shell = live.proc?.commandShell ?? null;
    const calls = tc ? loopCalls(tc, String(c.upstreamId), process.platform, this.ownListed.get(String(c.mcpToken || "")), serverNames(c), shell) : null;
    // One it names no call of is judged nowhere here: it goes to Grok's own ask.
    if (!tc || !Array.isArray(calls)) return GROK_ASK_ANSWER;
    const id = String(tc.toolCallId);
    const agent = String(live.proc?.agentName || c.upstreamId);
    const held = grokRefusal(String(tc._meta["x.ai/tool"].name), tc.rawInput, this.#heldAt(live, live.proc));
    if (held) {
      live.sayer()({ type: "note", text: `permission: ${agent} asked to ${askedWhat(calls, tc)} — refused: ${held.why}` });
      this.#permissionSaid(String(c.upstreamId), `refused: ${held.why} (${held.tool}), at its pre-tool hook`, tc, "deny");
      this.#toTurn(c.sessionId, (read, from) => read.notRun(id, "refused", `Filament, as ${held.why}`, from));
      return grokDeny(held.text);
    }
    const own = live.toolsAt?.hookAnswer;
    if (typeof own === "function")
      for (const x of calls) {
        const as = claudeCall(x.name, x.input);
        const said = /** @type {any} */ (await own("PreToolUse", { tool_use_id: id, tool_name: as.name, tool_input: as.input }, o));
        if (said?.hookSpecificOutput?.permissionDecision === "deny") return grokDeny(String(said.hookSpecificOutput.permissionDecisionReason || "Not run: Filament refused it."));
      }
    if (live.done) return grokDeny(TURN_ENDED);
    // The door answered already (its time ran out while the turn's rules ran, or Grok hung it up): its ask, where one
    // follows, meets the rules and the switch itself.
    if (o.signal?.aborted) return GROK_ASK_ANSWER;
    this.#markRuled(live, id);
    if (!live.permits) return {};
    const words = await this.#hookJudged(live, c, tc, calls, o, { asksAfter: false });
    return words == null ? {} : grokDeny(words);
  }
  /**
   * Antigravity's hook before one of its calls (agy-hooks.js), in its words: `{ decision: "allow" }` runs it, and
   * `{ decision: "deny", reason }` refuses it, its model reading the reason as the call's result and its turn going on
   * (probed offline on agy 1.5.15). Every call meets the turn's own rules first — the person's objection, their pre-tool
   * hooks, the sleep rule (`toolsAt.hookAnswer`, as Claude Code's hook is answered). One the switch does not read from
   * the hook (`agyHookCall` null: its MCP servers' tools, its tasks, its questions) meets them by agy's own name, which
   * only the objection reads, and goes on unmarked to agy's own ask, where it asks, which meets the rest and the switch as
   * before (`#askRuled`, `permission`). One it reads (its commands, its file tools, its web search) meets them as each of
   * the loop's calls it is read as, in Claude's terms, and once they are met it is marked so its ask, should one come,
   * is the switch's alone; then the session's
   * switch, judged to the end there (`#hookJudged`): its own file tools it runs asking nobody, so a card goes up from
   * the hook and the hook holds for its answer, and a call the switch runs is allowed — its ask for a command, where it
   * asks, still comes, and takes that judgement, no second card. Its own artifacts (`agyOwnArtifact`: the plans and
   * notes it keeps in its app-data, never in the session's folders) are agy's, not the switch's, as Claude Code's plan
   * file is its own. Refused whatever the mode: a write of Filament's own hooks folder (the bridge's `hooksDir`), which
   * judges its calls, and any call once the turn ended — its Stop, a fault — before it was judged. An event is answered
   * once, at the first of its hooks (`#agyAnswered`): a session two chats went on in runs both chats' folders
   * (`#homeOf`). A call's every other hook is answered as that one is, held while it is judged, so the call meets the
   * person's rules once and puts up one card; a model call's or a turn's end's says nothing more, so its model reads
   * what the turn owes it once.
   * @param {LiveTurn} live @param {any} c  the session's conversation @param {any} payload  the hook's
   * @param {import("../turn-bridge.js").HookHold} [o]
   * @returns {Promise<object>}
   */
  async #agyHookAnswer(live, c, payload, o = {}) {
    const event = payload.hookEventName;
    if (event !== "PreToolUse" && event !== "PreInvocation" && event !== "Stop") return {};
    const call = event === "PreToolUse";
    const id = agyCallId(payload);
    const key = call ? (id ? `call ${payload.conversationId} ${id}` : "") : `turn ${payload.conversationId}`;
    const same = JSON.stringify(call ? (payload.toolCall ?? null) : payload);
    const answered = this.#agyAnswered.get(live) ?? new Map();
    this.#agyAnswered.set(live, answered);
    const first = key ? answered.get(key) : undefined;
    if (first && first.same === same) {
      if (!call) return {};
      o.holding?.();
      return first.answer;
    }
    const answer = call ? this.#agyCallAnswer(live, c, payload, o) : this.#agyTurnHook(live, event, payload, o);
    if (key) answered.set(key, { answer, same });
    return answer;
  }
  /**
   * A call's answer at the first of Antigravity's hooks before it (`#agyHookAnswer`).
   * @param {LiveTurn} live @param {any} c  the session's conversation @param {any} payload  the hook's
   * @param {import("../turn-bridge.js").HookHold} o
   * @returns {Promise<object>}
   */
  async #agyCallAnswer(live, c, payload, o) {
    if (live.done) return agyDeny(TURN_ENDED);
    const tc = agyHookCall(payload);
    const calls = tc ? loopCalls(tc, String(c.upstreamId), process.platform, this.ownListed.get(String(c.mcpToken || "")), serverNames(c)) : null;
    const read = !!tc && Array.isArray(calls);
    const file = read ? agyFileOf(payload) : null;
    if (file && this.hooksDir && payload.toolCall?.name !== "read_file" && insideOf(this.hooksDir, file)) return agyDeny(`Not run: ${file} is in Filament's own folder of hooks, which judges your calls; no call may change it.`);
    // By the id agy's stream and its ask say the call by, a call of its sub-agent's among them (`agyCallId`).
    const id = agyCallId(payload);
    const own = live.toolsAt?.hookAnswer;
    if (typeof own === "function") {
      // One the switch does not read from the hook goes to them by agy's own name: the person's objection refuses it, as
      // any call of the message; their hooks and the sleep rule read none of agy's own names, and meet an MCP server's
      // tool at its ask, under the server's name.
      const args = payload.toolCall?.args && typeof payload.toolCall.args === "object" ? payload.toolCall.args : {};
      const asked = read ? /** @type {any[]} */ (calls).map((x) => claudeCall(x.name, x.input)) : [{ name: String(payload.toolCall?.name || ""), input: args }];
      for (const as of asked) {
        const said = /** @type {any} */ (await own("PreToolUse", { tool_use_id: id, tool_name: as.name, tool_input: as.input }, o));
        if (said?.hookSpecificOutput?.permissionDecision === "deny") return agyDeny(String(said.hookSpecificOutput.permissionDecisionReason || "Not run: Filament refused it."));
      }
    }
    if (live.done) return agyDeny(TURN_ENDED);
    if (!read || !tc) return AGY_ALLOW;
    this.#markRuled(live, id);
    if (!live.permits) return AGY_ALLOW;
    const folders = [String(live.conv?.cwd || c.cwd || ""), ...(dirsOf(c.opened).additionalDirectories || [])].filter(Boolean);
    if (agyOwnArtifact(payload, folders)) return AGY_ALLOW;
    const words = await this.#hookJudged(live, c, tc, calls, o, { asksAfter: false });
    return words == null ? AGY_ALLOW : agyDeny(words);
  }
  /**
   * Antigravity's hook before one of its model calls, or as its turn would end (t-agy-turn-hooks): what the turn owes its
   * agent, as Claude Code's hook after a call and its Stop carry it (app/acp-turn.js `toolsAt.hookAnswer`). Before a
   * model call — after the calls that ended since its last, whose results it reads —, what they owe and what came
   * meanwhile, as a system message its model reads after those results (agy's `injectSteps`; the probe's
   * `hooks.preModelContextReachesModel`): its hook after a call carries nothing to its model, and runs before its stream
   * says the call ended (`hooks.postToolContextReachesModel`, `hooks.postAfterItsEnd`), so it is given none. As its turn
   * would end, what keeps it going (`continue`, its model reading the reason the same way: `hooks.stopReasonReachesModel`). What agy said before
   * the hook is read first (`#readUp`): those calls' ends, its last words. Answered with nothing: where the newest
   * prompt went without Filament's folder (`turnHooks`), one left from an earlier turn running them still; and a hook of
   * another conversation's than the turn's session — each names its own (`conversationId`, the session's id for the
   * session's own: the probe's `hooks.conversationIsSession`) —, as agy's own sub-agents', none of whose calls or ends
   * are the turn's to carry its words or keep it going.
   * @param {LiveTurn} live @param {"PreInvocation" | "Stop"} event @param {any} payload @param {import("../turn-bridge.js").HookHold} o
   * @returns {Promise<object>}
   */
  async #agyTurnHook(live, event, payload, o) {
    const own = live.toolsAt?.hookAnswer;
    if (live.done || !live.turnHooks || typeof own !== "function") return {};
    const of = payload?.conversationId;
    if (typeof of === "string" && of && live.sessionId && of !== live.sessionId) return {};
    await this.#readUp(live);
    if (live.done) return {};
    // Which of its model calls on its prompt this is: its first carries nothing (app/acp-turn.js `hookAnswer`).
    const said = /** @type {any} */ (await own(event, event === "PreInvocation" ? { invocationNum: payload?.invocationNum } : {}, o));
    if (event === "Stop") return said?.decision === "block" && typeof said.reason === "string" && said.reason ? { decision: "continue", reason: said.reason } : {};
    const words = said?.hookSpecificOutput?.additionalContext;
    return typeof words === "string" && words ? { injectSteps: [{ systemMessage: { systemMessage: words } }] } : {};
  }
  /**
   * What agy said before it ran one of its hooks, read before the hook is answered: the hook comes by Filament's door,
   * its stream by its stdout, and under load the one may come first — a call's end after the hook before the next model
   * call that owes its words, a turn's last words after the Stop that would keep it going. A request of Filament's own
   * on that stdout is answered after all agy wrote before it, which is read by then, the turn having taken it in as it
   * was read (agent-process.js `request`): one agy has no method for (`READ_UP`), which it says at once, its hook held or
   * not (the probe's `hooks.readUpWhileHeld`). Unanswered within READ_UP_MS, said on the turn's record once, and the hook
   * is answered from what was read by then. Its clock ends only after a turn of the event loop's reading: where
   * Filament itself was held up past it, the answer that waits on the pipe is read first, and counts — a stall of its
   * own runs its timers ahead of what came meanwhile.
   * @param {BridgeTurn} live
   */
  async #readUp(live) {
    const proc = live.proc;
    if (!proc || proc.exited || live.readUpMissed) return;
    // Its word that it has no such method (an error of the protocol's, by its code) is the answer read for; its process
    // ending leaves nothing more to read. The request's own bound only lets go of one never answered.
    const answered = proc.request(READ_UP, {}, READ_UP_MS * 10).then(
      () => true,
      (/** @type {any} */ e) => typeof e?.code === "number" || !!proc.exited,
    );
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const late = new Promise((r) => (timer = setTimeout(() => setImmediate(() => r(false)), READ_UP_MS)));
    const inTime = await Promise.race([answered, late]);
    clearTimeout(timer);
    if (inTime || proc.exited || live.readUpMissed) return;
    live.readUpMissed = true;
    (live.notes ||= []).push(`acp: Antigravity did not answer within ${READ_UP_MS} ms as one of its hooks came, so what it said before that hook may not have been read: the hook was answered from what was read by then, and this turn waits for that no more`);
  }
  /**
   * What the turn's own rules before a call say at its agent's ask (app/acp-turn.js `toolsAt.askAnswer`: the person's
   * objection, their pre-tool hooks, the sleep rule), where no hook of Filament's before the call brought it to them
   * (`#ruledAtHook`), whatever agent it is: its answer carries none of the refusal's words to its model, which hears them
   * as its turn goes on (`untold`, `refusedPrompt`). Each of the
   * loop's calls the ask was read as goes to them in Claude's terms, as a hook is handed it, until one is refused: that
   * refusal, its words and why, or null, the switch's to judge. `heard` takes what tells the rules whether the refusal's
   * words reached the agent's model (their `sent`), which only the turn's carrying on can say (`refusedPrompt`). A fault
   * of the rules is said on the turn's record once, and leaves the call to the switch.
   * @param {BridgeTurn} turn @param {any[]} calls  the loop's calls (`loopCalls`) @param {string} callId
   * @param {(heard: (ok: boolean) => void) => void} heard
   * @returns {Promise<{ text: string, why: string, how?: "vetoed" | "refused" } | null>}
   */
  async #askRuled(turn, calls, callId, heard) {
    const rules = turn.toolsAt?.askAnswer;
    // Its hook before the call met them already: its ask is the switch's alone.
    if (typeof rules !== "function" || turn.done || this.#ruledAtHook.get(turn)?.has(String(callId))) return null;
    /** @type {(ok: boolean) => void} */
    let told = () => {};
    const sent = new Promise((/** @type {(ok: boolean) => void} */ resolve) => (told = resolve));
    try {
      for (const c of calls) {
        const as = claudeCall(String(c?.name || ""), c?.input);
        const said = await rules({ tool_use_id: callId, tool_name: as.name, tool_input: as.input }, { sent });
        if (said) {
          heard(told);
          return said;
        }
      }
    } catch (e) {
      if (!turn.hookFaulted && !turn.done) {
        turn.hookFaulted = true;
        (turn.notes ||= []).push(`acp: the turn's rules before a call failed at its agent's ask, which the session's switch judged instead: ${/** @type {any} */ (e)?.message || e}`);
      }
    }
    told(false);
    return null;
  }
  /**
   * Claude Code's hook before a tool call, answered by the session's switch (k2): the same judge its own ask for the
   * call meets (`judged`, as `permission` judges it), so that Filament's words for what it refuses reach Claude's model,
   * where an ask's answer carries none (the trait `refusal.metaReachesModel`: Claude's adapter 0.93.0 says "User refused
   * permission to run tool" whatever Filament says). A refusal is the hook's deny, in the words Filament's own loop gives
   * its model (`Judgement`'s `text`: "Not run: this session is read-only…", a deny rule's, a sub-agent's with nobody to
   * ask); once it reached Claude (`sent`), the call ends as not run with its reason and the permission log says it, as
   * for a call its ask's answer keeps from running. A call the switch runs is `{}`: Claude Code judges it by the person's
   * own settings, their deny rules standing, and its own ask, where they ask, takes the run kept for it (`#preJudged`),
   * no second card — never the hook's allow, which may overrule those rules. One that only reads stays Claude Code's to
   * run or ask about. A call the switch asks about puts the card up from the hook, where the turn has someone
   * to put it to (`asker`), and holds the hook for the answer, the door waiting up to the hook's own time (turn-bridge.js
   * `HOOK_ASK_S`): the person's Deny is the hook's deny with their words, as the loop's ("Not run: the developer
   * declined — …"), its lead's as the loop's says a lead's; a yes is a run, as above. Undecided (`{}`) too, Claude Code
   * going on to its own ask: a turn no switch answers, a tool whose ask Claude's adapter answers its own way
   * (`claudeHookCall`), Filament's own hand, judged where it acts, a plan, a question with nobody of the turn's to put it
   * to, and a card still unanswered as the hook's time runs out or Claude hangs the hook up — its HTTP client may give
   * up on a long wait —, which that ask then claims as it stands (`handOver`).
   * @param {LiveTurn} turn @param {any} c  the session's conversation @param {any} payload  the hook's
   * @param {import("../turn-bridge.js").HookHold} [o]
   * @returns {Promise<object>}
   */
  async #preToolAnswer(turn, c, payload, o = {}) {
    if (!turn.permits || turn.done) return {};
    const tc = claudeHookCall(payload);
    if (!tc) return {};
    const calls = loopCalls(tc, String(c.upstreamId), process.platform, this.ownListed.get(String(c.mcpToken || "")), serverNames(c));
    if (!Array.isArray(calls)) return {};
    const words = await this.#hookJudged(turn, c, tc, calls, o, { asksAfter: true });
    return words == null ? {} : preToolDecision("deny", words);
  }
  /**
   * A call judged by the session's switch at its agent's hook before it (`#preToolAnswer`, `#agyHookAnswer`): the
   * words of its refusal, in the loop's words, or null where nothing refuses it. `asksAfter`: the agent's own ask
   * follows the hook, where its own rules ask (Claude Code's) — a call that only reads, or one the switch asks about with
   * nobody to put it to, is left to it, and a card still standing as the hook lets go is handed to it; without, the
   * call is judged to the end here (Antigravity's, whose own file tools it runs asking nobody), a card nobody answered
   * before the hook's time ran out, or the agent hung it up, its refusal. A run stays judged for an ask of the agent's
   * own, should one come.
   * @param {LiveTurn} turn @param {any} c  the session's conversation @param {any} tc  the ACP tool call
   * @param {any[]} calls  the loop's (`loopCalls`) @param {import("../turn-bridge.js").HookHold} hold
   * @param {{ asksAfter: boolean }} o
   * @returns {Promise<string | null>}
   */
  async #hookJudged(turn, c, tc, calls, { signal = null, holding = null, sent = null }, { asksAfter }) {
    // A hook its door answered already (its time ran out before a card was up, or the agent hung it up): nothing said
    // here reaches the agent, so no card goes up for it.
    if (signal?.aborted) return null;
    const root = String(turn.conv?.cwd || "");
    const now = this.judgeNow(turn, calls);
    if (now === "run" && turn.permits?.onlyReads?.(calls, root)) return null;
    if (asksAfter && now === "ask" && (!turn.asker || !holding)) return null;
    const id = String(tc.toolCallId);
    const agent = String(turn.proc?.agentName || c.upstreamId);
    const what = askedWhat(calls, tc);
    // Its card goes as the turn ends, or as the ask it was handed to is withdrawn — never with the hook alone, which
    // Claude's own ask follows (`handOver`).
    const withdrawn = new AbortController();
    /** The ms the door waits for a held answer, once the card is up: by then the hook hands it over. */
    let held = 0;
    /** @type {import("../asks.js").AskForm | null} */
    let card = null;
    const judging = this.judged(turn, calls, {
      agent,
      what,
      call: id,
      signal: AbortSignal.any([turn.over.signal, withdrawn.signal]),
      hears: true,
      onAsk: (form) => {
        card = form;
        held = holding?.() ?? 0;
      },
    });
    const pre = this.#preJudgedOf(turn);
    /** @type {PreJudged} */
    const kept = { judging, withdraw: () => withdrawn.abort() };
    pre.set(id, kept);
    judging.catch(() => pre.delete(id));
    let answered = false;
    judging.then(
      () => (answered = true),
      () => (answered = true),
    );
    /** Why the hook let the card go unanswered. @type {"ran out" | "hung up" | null} */
    let handed = null;
    /**
     * The card still standing goes to Claude's own ask as it is, which claims it (`permission`): the person's answer
     * decides that ask, and the words of a Deny, which its answer cannot carry, go to Claude as the person's next words —
     * the asker that answers tells them (asks.js `handed`). An ask that never comes — Claude Code's own settings run the
     * call or refuse it, or its turn went on without it — leaves the card to go within HANDED_CLAIM_MS.
     * @param {"ran out" | "hung up"} why
     */
    const handOver = (why) => {
      if (answered || handed) return;
      handed = why;
      // No ask of the agent's own follows (`asksAfter`): the card goes with the hook, the call not run.
      if (!asksAfter) {
        pre.delete(id);
        withdrawn.abort();
        return;
      }
      if (card) {
        handOverCard(card);
        this.askHanded(turn, card, why);
      }
      kept.grace = setTimeout(() => {
        if (pre.get(id) !== kept) return;
        pre.delete(id);
        withdrawn.abort();
      }, HANDED_CLAIM_MS);
      kept.grace.unref?.();
    };
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    /** @type {() => void} */
    let hungUp = () => {};
    const j = held
      ? await Promise.race([
          judging,
          new Promise((r) => {
            const go = (/** @type {"ran out" | "hung up"} */ why) => {
              handOver(why);
              r(null);
            };
            hungUp = () => go("hung up");
            timer = setTimeout(() => go("ran out"), held - Math.min(1000, held / 10));
            if (signal?.aborted) hungUp();
            else signal?.addEventListener("abort", hungUp, { once: true });
          }),
        ])
      : await judging;
    clearTimeout(timer);
    signal?.removeEventListener("abort", hungUp);
    if (!j) {
      const when = handed === "hung up" ? `before ${agent} hung its pre-tool hook up` : `within the pre-tool hook's ${Math.round(held / 3_600_000) || "<1"} h`;
      turn.sayer()({ type: "note", text: `permission: ${agent}'s request to ${what} was not answered ${when}: ${asksAfter ? `${agent}'s own ask takes the card as it stands, and the words of a Deny go to it as the person's next words` : "not run"}` });
      if (!asksAfter) this.#toTurn(c.sessionId, (read, from) => read.notRun(id, "stopped", "", from));
      return asksAfter ? null : `Not run: nobody answered your request to ${what} ${when}.`;
    }
    // A run stays judged, for an ask of the agent's own that its settings still make, and goes with the turn.
    if (j.outcome === "run") return null;
    pre.delete(id);
    if (j.outcome === "cancelled") return asksAfter ? null : `Not run: your request to ${what} was not answered.`;
    const end = { how: j.outcome, why: j.outcome === "refused" ? String(j.why || "") : "" };
    const said = () => {
      this.#permissionSaid(String(c.upstreamId), `the session's switch (${j.mode}): ${j.outcome}, at its pre-tool hook`, tc, "deny");
      this.#toTurn(c.sessionId, (read, from) => read.notRun(id, end.how, end.why, from));
    };
    if (sent) void sent.then((ok) => ok && said());
    else said();
    return j.outcome === "refused" ? j.text || `Not run: ${j.why || "Filament"} refused it.` : declinedWords(j.words);
  }
  /**
   * The turn's calls judged at Claude Code's hook before them (`#preJudged`), let go of with the turn: a run no ask of
   * the agent's claimed — one Claude Code's own settings ran, or refused, asking nothing — is nobody's after it.
   * @param {LiveTurn} turn @returns {Map<string, PreJudged>}
   */
  #preJudgedOf(turn) {
    const had = this.#preJudged.get(turn);
    if (had) return had;
    /** @type {Map<string, PreJudged>} */
    const pre = new Map();
    this.#preJudged.set(turn, pre);
    turn.over.signal.addEventListener(
      "abort",
      () => {
        for (const k of pre.values()) clearTimeout(k.grace);
        pre.clear();
        this.#preJudged.delete(turn);
      },
      { once: true },
    );
    return pre;
  }
  /**
   * A terminal of the agent's let go of: a command Filament's hands run for it ends where it still runs; the client's
   * own ends with the client. → once its end is carried out. @param {any} p @param {string} id @returns {Promise<void>}
   */
  #endTerminal(p, id) {
    const term = p.terminals.get(id);
    p.terminals.delete(id);
    return term && !term.viaClient ? this.hands.kill(term) : Promise.resolve();
  }
  /** Every terminal of the agent's let go of, as it ends. → once their ends are carried out. @param {any} p @returns {Promise<void>} */
  #endTerminals(p) {
    return Promise.all([...p.terminals.keys()].map((id) => this.#endTerminal(p, id))).then(() => {});
  }
  // File and terminal services the agent delegates to its client: through the chat client's own tools when the
  // current turn has them (bridge "full"), otherwise Filament's own hands under the permission policy.
  async #clientService(p, upstream, method, params) {
    // The agent's request is activity, as its words are: Claude owing a background task's answer is not idle (L23).
    this.#listeners.get(this.#rootOf(String(params.sessionId || "")))?.touch();
    const writing = this.#writing.get(this.#rootOf(String(params.sessionId || "")));
    if ((method === "fs/write_text_file" || method === "terminal/create") && writing)
      throw Object.assign(new Error(writing === "weigh" ? "Filament writes nothing and runs nothing for a fork that weighs the person's message, which reads only" : "Filament writes nothing and runs nothing while the agent writes its summary, which reads only"), { code: -32000 });
    // One a turn judges draws a turn where none reads the session, as a permission's question does (`#toTurn`).
    if (JUDGED_SERVICES.has(method)) this.#toTurn(params.sessionId, (read) => read.touch(), { asks: true });
    const turn = await this.#turnFor(params.sessionId);
    const viaClient = !!(turn && !turn.done && (turn.bridge === "full" || turn.bridge === "native"));
    const note = (s) => {
      if (turn && !turn.done) turn.emit({ type: "note", text: s });
    };
    /**
     * A write or a command about to be carried out for the agent, through its client's tools or Filament's own hands: the
     * turn hears it as the agent acting (acp-turn.js `NO_ACTS`) whether or not the agent said a call of it, so a turn its
     * agent failed after it goes on to no backup, which would do it again.
     */
    const served = () => {
      if (turn && !turn.done) turn.emit({ type: "served", method });
    };
    /**
     * A helper's sparse copy brings in the folder of a file read or written outside its cone before it is read or
     * written (worktree.js `widenFor`, the owner's plan of 11-09 for big repos): the read finds it, the write lands
     * beside its folder's other files. Filament's own hands are permitted first, so a call refused brings nothing in;
     * the client's own tools ask their own way, so the folder comes in before the client is asked, or the file is not
     * there for it. The service answers the agent nothing to say it in: the turn's record says it.
     * @param {unknown} path
     */
    const widen = async (path) => {
      const w = await widenFor(String(path || "")).catch(() => null);
      if (w) note(w.ok ? `acp: Filament brought ${w.added.map((f) => `${f}/`).join(", ")} into the agent's sparse copy for ${w.rel}` : `acp: ${w.rel} lies outside the agent's sparse copy, and ${w.folder}/ could not be brought in (${w.error})`);
    };
    /**
     * What the agent reads of a file or a terminal, through its client's tools or Filament's own hands, goes through the
     * chat's redaction (`handsRedaction`, p19): its turn's chat, else the one its conversation was last given. Read
     * before the read runs; a chat whose settings cannot be read is answered nothing run.
     * @returns {((text: string) => string) | null}
     */
    const cleaned = () => {
      const root = this.#rootOf(String(params.sessionId || ""));
      let chain = null;
      for (const c of this.convs.values()) if (c.sessionId === root && c.toolsChain) chain = c.toolsChain;
      try {
        return this.handsRedaction(turn, chain);
      } catch {
        throw Object.assign(new Error(SETTINGS_UNREAD), { code: -32000 });
      }
    };
    switch (method) {
      case "fs/read_text_file": {
        const clean = cleaned();
        if (viaClient && turn.clientTools.has("read")) {
          await widen(params.path);
          const text = await this.askClient(turn, {
            kind: "read",
            call: turn.clientTools.buildRead({ path: params.path, line: params.line, limit: params.limit }),
            parse: (t, isErr) => {
              if (isErr)
                throw Object.assign(new Error(t.slice(0, 300) || "the client could not read the file"), {
                  code: -32002,
                });
              return ClientToolset.parseReadResult(t);
            },
          });
          return { content: clean ? clean(text) : text };
        }
        // A session writing Filament's summary reads as it needs to: the summary is Filament's own work, which changes
        // nothing — nor does its widen, which checks out committed files alone. A fork that weighs is judged as any read.
        if (writing !== "summary")
          await this.permitLocal(turn, upstream, "read", params.path, { chat: this.#inChat(params.sessionId) });
        await widen(params.path);
        const read = await this.hands.readTextFile(params);
        return clean ? { ...read, content: clean(String(read?.content ?? "")) } : read;
      }
      case "fs/write_text_file": {
        if (viaClient && turn.clientTools.has("write")) {
          await widen(params.path);
          served();
          await this.askClient(turn, {
            kind: "write",
            call: turn.clientTools.buildWrite({ path: params.path, content: params.content }),
            parse: (t, isErr) => {
              if (isErr)
                throw Object.assign(new Error(t.slice(0, 300) || "the client could not write the file"), {
                  code: -32000,
                });
              return t;
            },
          });
          return null;
        }
        const fence = await this.permitLocal(turn, upstream, "edit", params.path, { chat: this.#inChat(params.sessionId) });
        await widen(params.path);
        served();
        const wrote = await this.hands.writeTextFile(params, fence);
        note(`acp: Filament wrote ${params.path} for the agent`);
        return wrote;
      }
      case "terminal/create": {
        const id = `term_${randomBytes(4).toString("hex")}`;
        /** @type {{ id: string, output: string, exit: { exitCode: number | null, signal: string | null } | null, truncated: boolean, promise: Promise<void> | null, child: any, viaClient: boolean }} */
        const term = {
          id,
          output: "",
          exit: null,
          truncated: false,
          promise: null,
          child: null,
          viaClient: false,
        };
        if (viaClient && turn.clientTools.has("bash")) {
          term.viaClient = true;
          served();
          term.promise = this.askClient(turn, {
            kind: "terminal",
            call: turn.clientTools.buildBash({
              command: params.command,
              args: params.args || [],
              cwd: params.cwd && params.cwd !== turn.conv?.cwd ? params.cwd : null,
              timeoutMs: 600000,
            }),
            parse: (t, isErr) => ClientToolset.parseBashResult(t, isErr),
          }).then(
            (r) => {
              term.output = r.output;
              term.exit = { exitCode: r.exitCode, signal: null };
            },
            (e) => {
              term.output = `Filament: ${e.message}`;
              term.exit = { exitCode: 1, signal: null };
            },
          );
        } else {
          // The person is asked about each argument whole, as the terminal runs it (the bug report's H16).
          const args = Array.isArray(params.args) ? params.args.map(String) : [];
          const line = args.length ? terminalLine(String(params.command), args) : String(params.command);
          await this.permitLocal(turn, upstream, "execute", line, { chat: this.#inChat(params.sessionId) });
          // The variables passed to commands as the person's environment has them now (passed-env.js).
          await personEnvFresh();
          // An agent that ended while it was asked about starts nothing: its terminals were ended with it (`#endTerminals`),
          // and one started now would be nobody's to end (t-stop-all).
          if (p.ended || p.exited) throw Object.assign(new Error("the agent ended before its command started"), { code: -32000 });
          served();
          // A worker in its own worktree's command is given that worktree and the developer's folder (`commandEnv`).
          term.promise = this.hands.runTerminal({ ...params, cwd: params.cwd || turn?.conv?.cwd || null }, term, { env: turn?.toolsAt?.commandEnv ?? null });
          note(`acp: Filament ran \`${line.slice(0, 120)}\` for the agent`);
        }
        p.terminals.set(id, term);
        // Past 200, the oldest is let go of: it ends where it still runs, since nothing could read it or stop it (L23).
        if (p.terminals.size > 200) this.#endTerminal(p, p.terminals.keys().next().value);
        return { terminalId: id };
      }
      case "terminal/output": {
        const term = p.terminals.get(params.terminalId);
        if (!term) throw Object.assign(new Error("unknown terminal"), { code: -32602 });
        const clean = cleaned();
        return {
          output: clean ? clean(String(term.output ?? "")) : term.output,
          truncated: !!term.truncated,
          ...(term.exit ? { exitStatus: term.exit } : {}),
        };
      }
      case "terminal/wait_for_exit": {
        const term = p.terminals.get(params.terminalId);
        if (!term) throw Object.assign(new Error("unknown terminal"), { code: -32602 });
        await term.promise;
        return term.exit || { exitCode: null, signal: null };
      }
      case "terminal/kill": {
        const term = p.terminals.get(params.terminalId);
        if (term && !term.viaClient) this.hands.kill(term);
        return {};
      }
      case "terminal/release": {
        this.#endTerminal(p, params.terminalId);
        return {};
      }
    }
    throw Object.assign(new Error(`method not supported by Filament: ${method}`), { code: -32601 });
  }

  // The session this turn runs in: resumed by id or title (`#session`), the conversation's own session loaded into
  // this process (model switch, restart), or a new one — a harness chat's seeded from the harness's composition (AC5-1,
  // AC-R1), an outside client's from the archive or the client's history. Returns the conversation record and what
  // happened, plus the cwd (a resumed session brings its own) and, for a harness chat's fresh session, the compaction
  // its seed stands on (`composed`, 0 before any). A stop while a session it opens waits for another chat's turn on it
  // (`signal`) ends it, thrown. `kept`: the session was opened again with the system prompt it was opened with before.
  // `named`: the session a `#id` names as its process was chosen for it (`#goesOnIn`), looked for in the agent's list.
  // `opener`: the turn, whose own open holds nothing against the closes it makes (`#closeSession`).
  async #establish({
    sessionPurpose,
    upstream,
    acp,
    proc,
    modelId,
    resumeSessionId,
    named = /** @type {string | null} */ (null),
    mcpServers,
    sessionMeta,
    cwd,
    convKey,
    history,
    last,
    notes,
    onEvent,
    format,
    body,
    headers,
    cwdHint,
    reopen = /** @type {string | null} */ (null),
    keepOpening = false,
    bare = false,
    signal = /** @type {AbortSignal | null} */ (null),
    hooksAt = /** @type {string | null} */ (null),
    homeFor = /** @type {((sessionId: string | null) => Promise<any>) | null} */ (null),
    chosenFor = /** @type {string | null} */ (null),
    opener = /** @type {object | null} */ (null),
  }) {
    let conv = this.convs.get(convKey);
    // Its agent's sessions in one process share what each holds (`getProcess`): one session is opened in one process.
    const shares = confirmedOf(upstream).sessionsShareProcess;
    /**
     * One session lives in one process, beside no other conversation's (`getProcess`): the turn's process was chosen for
     * the session it was to go on in (`chosenFor`, null for a new one). Where it goes on in another — the chat's own, as
     * one a `#id` named could not be opened or was found nowhere; a new one, as its own could not be opened again or was
     * let go of — that one is chosen its own home as it opens (`homeFor`, `#homeOf`): the process it is open in, another
     * chat's included, else one of the chat's own that holds no other chat's session. Null `homeFor` where its agent's
     * sessions share no process.
     * Chosen `again` as it opens, under its lock (`#reattach`'s `place`, `#placed`), where the one chosen for it holds
     * another chat's session by now.
     * @param {string | null} sid @param {boolean} [again]
     */
    const home = async (sid, again = false) => {
      if (!homeFor || (sid === chosenFor && !again)) return;
      const was = { key: proc.key, sid: chosenFor };
      chosenFor = sid;
      proc = await homeFor(sid);
      if (proc.key === was.key) return;
      if (again) notes.push(`acp: session ${sid?.slice(0, 8)} opens in a process chosen for it again as it opens: the one chosen before holds another chat's session now`);
      else notes.push(`acp: ${sid ? `session ${sid.slice(0, 8)} goes on` : "the new session opens"} in the process chosen for it, not in the one chosen for ${was.sid ? `session ${was.sid.slice(0, 8)}` : "a new session"} as the turn began`);
    };
    /** `#reattach`'s `place` for session `sid`: its home chosen again where the one chosen holds another chat's session. @param {string} sid */
    const placeOf = (sid) => (homeFor ? (/** @type {any} */ p) => this.#placed(upstream.id, p, convKey, sid, async () => (await home(sid, true), proc)) : null);
    // Filament's hooks folder for Antigravity, among `sessionMeta`'s folders (`hooksAt`), which every open carries. A
    // session opened before without it takes it as it is opened again anyway — a restart, another model —: its agent's
    // system prompt names one folder more from then (probed offline on agy 1.5.15: a resume or a load that adds a
    // folder adds its line), its prompt cache written once more, said on the record — never left judged by nobody for
    // the rest of its life. One still open in its process waits for that.
    let hooksAdded = false;
    // What the chat's session published as it came in: the commands a session that takes its place is read against
    // until it says its own (`#commandsFor`).
    const commandsWas = Array.isArray(conv?.commands) ? conv.commands : null;
    let reused = false,
      seeded = false,
      resumed = false;
    let archSeed = null; // P7: the archived transcript, when there is one — computed once, at session creation
    // The compaction this agent's session of the chat stands on, as a harness turn names it (AC5-1, HarnessV4_Tasks
    // A8): the chat's newest, or a newer one of Filament's copy alone that moved it; null for anyone else's request.
    const base = compactionOf(headers, upstream.id);
    // Whether THIS turn actually handed the agent its MCP servers. Only opening a session (session/new, /load or
    // /resume) carries `mcpServers`; a plain reuse of a live session passes nothing, so enabling steering
    // mid-conversation cannot retro-offer the toolset. Every claim about what the agent has is keyed on this, not on
    // the current config.
    let offeredNow = false;
    // `claude-code/sonnet#3716601d`: continue a session the agent already has (started in its own terminal, or an
    // earlier Filament conversation). Looked up with session/list, reopened here; the agent keeps the history. Not one
    // the chat left for another (`leftNamed`): its tools went stale in it, or a compaction moved the chat on from it —
    // the chat goes on where it went.
    const leftOne = resumeSessionId && !(conv && conv.sessionId.startsWith(resumeSessionId)) ? this.convs.leftNamed(convKey, named || resumeSessionId) : null;
    if (leftOne) notes.push(`acp: "${resumeSessionId}" names session ${leftOne.sessionId.slice(0, 8)}, which this chat left for another: it goes on without it`);
    if (resumeSessionId && !leftOne && !(conv && conv.sessionId.startsWith(resumeSessionId))) {
      try {
        onEvent({ type: "step", step: "resuming" });
        const list = await proc.request("session/list", {}, 0, signal);
        const sessions = Array.isArray(list?.sessions) ? list.sessions : Array.isArray(list) ? list : [];
        this.#listedBy.set(upstream.id, sessions.map((/** @type {any} */ s) => ({ sessionId: String(s.sessionId), title: s.title })));
        const { found, candidates } = findSession(sessions, named || resumeSessionId);
        if (!found) {
          notes.push(
            `acp: no agent session matches "${resumeSessionId}" (${sessions.length} known${candidates.length > 1 ? `, ${candidates.length} ambiguous title matches` : ""}); starting a new one`,
          );
          onEvent({
            type: "text",
            text: `⚠ No ${upstream.id} session matches "${resumeSessionId}"${candidates.length > 1 ? ` uniquely (${candidates.length} titles match)` : ""} (Home → Agents lists them). Continuing in a new session.\n\n`,
          });
        } else if (found.sessionId === conv?.sessionId) {
          // Named by words only its agent's list resolves (`#goesOnIn` read them before it was read), the chat's own: it
          // goes on in it where it lives, as with its id.
          notes.push(`acp: "${resumeSessionId}" names this chat's own session ${found.sessionId.slice(0, 8)}: it goes on in it`);
        } else if (this.convs.leftNamed(convKey, found.sessionId)) {
          // Named by words only its agent's list resolves: one the chat left, as above.
          notes.push(`acp: "${resumeSessionId}" names session ${found.sessionId.slice(0, 8)}, which this chat left for another: it goes on without it`);
        } else if (shares && this.#openElsewhere(convKey, upstream.id, found.sessionId, proc)) {
          // Named by words only its agent's list resolves (`#goesOnIn` read them before it was read): the next message
          // reads them from it, and goes on in the session where it is open.
          notes.push(`acp: session ${found.sessionId.slice(0, 8)} is open for another chat in another ${agentTitle(upstream)} process, where it goes on: not opened here as well; the chat's next message goes on in it there`);
          onEvent({ type: "text", text: `⚠ ${upstream.id} session ${found.sessionId.slice(0, 8)} is open for another chat in another process: your next message goes on in it there. This one goes on without it.\n\n` });
        } else {
          const useCwd = found.cwd || cwd;
          const { method, res } = await this.#reattach(proc, { sessionId: found.sessionId, cwd: useCwd, mcpServers, ...sessionMeta }, 0, signal, { place: placeOf(found.sessionId), opener });
          offeredNow = true;
          this.#sessionOp(upstream, method, found.sessionId);
          const offer = readSessionOffer(res || {});
          // It holds none of a chat that had turns before it (`takenInOwes`), and of Filament's tools what it first read
          // (`#takenIn`).
          conv = { ...resumedConversation({ found, proc, upstream, acp, cwd: useCwd, offer }), basedOn: base ?? 0, openedAs: "reopened", openedAt: Date.now(), queryFrom: "saved", toolsRead: this.#takenIn(upstream.id, found.sessionId), ...(takenInOwes([...history, last], headers) ? { partial: true } : {}) };
          this.#replace(convKey, conv);
          resumed = true;
          reused = true;
          cwd = useCwd;
          notes.push(
            `acp: resumed agent session ${found.sessionId.slice(0, 8)}${found.title ? ` “${String(found.title).slice(0, 60)}”` : ""} in ${useCwd}; its own history is kept`,
          );
        }
      } catch (/** @type {any} */ e) {
        if (signal?.aborted) throw e;
        const why = AcpBridge.explainLoadError(e.message);
        notes.push(`acp: could not resume session "${resumeSessionId}": ${e.message}; continuing without it`);
        onEvent({ type: "text", text: `⚠ Could not attach to session "${resumeSessionId}": ${why}\n\n` });
        conv = this.convs.get(convKey) || null;
      }
    }
    // A session standing on a compaction other than the chat's newest gives way (AC5-1): to the session from before,
    // where an undo brought the chat back to it, else to a fresh one. Once a turn runs on the compacted session, those
    // from before can no longer come back.
    if (conv && !resumed) {
      const step = moveFor(conv, base);
      if (step.move === "back") {
        notes.push(`acp: back to session ${step.to.sessionId.slice(0, 8)}, from before the compaction undone (session ${conv.sessionId.slice(0, 8)} let go)`);
        conv = { ...step.to, procKey: null, made: false };
        this.convs.set(convKey, conv);
      } else if (step.move === "fresh") {
        notes.push(`acp: the chat was compacted since session ${conv.sessionId.slice(0, 8)} started: it is let go, and a fresh session starts from the compaction`);
        this.convs.delete(convKey);
        conv = null;
      } else if (step.gone.length) conv.before = null;
      for (const c of step.gone) this.#leave(c, proc);
      this.convs.leave(convKey, step.gone.map((c) => ({ upstreamId: c.upstreamId, sessionId: c.sessionId, toolsRead: firstRead(c) })));
    }
    if (conv && !resumed) await home(conv.sessionId);
    // One session lives in one process (`getProcess`): one another conversation opened in another process since this
    // turn's was chosen for it is not opened here as well, as each copy would save over the other's turns: the chat
    // lets it go, and this turn starts a new one from Filament's copy of the conversation.
    if (conv && conv.procKey !== proc.key && shares && this.#openElsewhere(convKey, upstream.id, conv.sessionId, proc)) {
      notes.push(`acp: session ${conv.sessionId.slice(0, 8)} is open for another chat in another ${agentTitle(upstream)} process, where it goes on: this chat lets it go, and this turn starts a new session from Filament's copy of the conversation`);
      this.convs.delete(convKey);
      for (let c = conv; c; c = c.before) this.#leave(c, proc);
      conv = null;
    }
    const lost = conv?.lost || null;
    let kept = false;
    // One a `#id` just resumed opened with what this turn gives it: what changed since the chat's session opened is not
    // its to open again for.
    if (conv && !resumed && (conv.procKey !== proc.key || reopen || lost)) {
      // model switched, or Filament restarted: reopen the same session in this agent process, and let go of it in the
      // process it was in (AC0-4). Whether it has the task graph, or whether the agent leads its team, flipped since the
      // session opened (AC4-5, AC6-3), or its chat's compaction line is no longer the one it was opened with
      // (HarnessV4_Tasks A3): reopened in its own process, with what it now takes — `reopen` says which, in words.
      // One the agent lost under the last turn (`lost`: its process ended) is opened again from what it saved, and
      // stays lost until it is (a stop while it waits leaves it so).
      // Its tools as they were (`keepOpening`): its system prompt as it was opened too, so its agent reads the cache
      // that session wrote — what changed of Filament's context since goes ahead of the prompt, as in a session that
      // stayed open (the owner's of 11-07: nothing per message breaks the cache).
      const was = keepOpening ? promptIn(conv.opened?.sessionMeta) : null;
      kept = !!was && (!was.prompt.append || Object.keys(stateOf(conv.given).sys).length > 0);
      hooksAdded = !!hooksAt && !!conv.opened && !hooksHeld(conv.opened, hooksAt);
      const meta = kept && was ? withPrompt(sessionMeta, was.prompt, was.at) : sessionMeta;
      const from = conv.procKey;
      try {
        onEvent({ type: "step", step: "resuming" });
        const { method, res } = await this.#reattach(proc, { sessionId: conv.sessionId, cwd, mcpServers, ...meta }, 0, signal, { place: placeOf(conv.sessionId), opener });
        delete conv.lost;
        offeredNow = true;
        this.#sessionOp(upstream, method, conv.sessionId);
        conv.procKey = proc.key;
        // Its query goes on from what its transcript saved, where it was open in no process here; open in this one, from
        // the totals it had, whether its agent kept that query or closed and resumed it (`#heardRun`).
        Object.assign(conv, { openedAs: "reopened", openedAt: Date.now(), runOf: "", queryFrom: from === proc.key && !lost ? "" : "saved", modelUnproven: true });
        this.#countFromSaved(proc, conv);
        if (from !== proc.key) this.#closeSession(from, conv.sessionId);
        const o = readSessionOffer(res || {});
        // A session that reopened on another model than the one kept says so: the model it is on is the agent's word,
        // which the turn's settings set again where the turn asks for another.
        if (o.currentModel && conv.modelId && String(o.currentModel) !== String(conv.modelId) && (o.models.length || o.modelConfig || o.efforts.length))
          notes.push(`acp: the reopened session is on model ${o.currentModel}, not ${conv.modelId} as kept`);
        if (o.models.length || o.modelConfig || o.efforts.length)
          Object.assign(conv, {
            availableModels: o.models,
            modelLabels: o.modelLabels,
            modelWindows: o.modelWindows,
            modelConfig: o.modelConfig,
            modelConfigId: o.modelConfigId,
            modelId: o.currentModel ?? conv.modelId,
            paramOptions: o.params,
            effortOptions: o.efforts,
            effortConfigId: o.effortConfigId,
            effort: o.currentEffort ?? conv.effort,
          });
        // Its modes as it reopened, where it names them, whatever it says of its models (the bug report's L26).
        if (o.modes.length) Object.assign(conv, { availableModes: o.modes, mode: o.currentMode || conv.mode });
        notes.push(
          from === proc.key
            ? `acp: session ${conv.sessionId.slice(0, 8)} ${method === "session/resume" ? "resumed" : "loaded"} again: ${[reopen, lost && `${agentTitle(upstream)} had lost it under the last turn (${lost.why})`].filter(Boolean).join("; ")}`
            : `acp: session ${conv.sessionId.slice(0, 8)} ${method === "session/resume" ? "resumed" : "loaded"} into ${proc.key.split("|")[1] || "default"} process${proc.heldNames?.length ? `, started without its own ${proc.heldNames.join(", ")} (own-agents.js)` : ""}`,
        );
        reused = true;
      } catch (/** @type {any} */ e) {
        if (signal?.aborted) throw e;
        this.log("debug", `[acp] reopening session ${conv.sessionId.slice(0, 8)} failed (${e.message}); starting a new session`);
        notes.push(`acp: could not open session ${conv.sessionId.slice(0, 8)} again (${String(e.message).slice(0, 120)}); starting a new one`);
        this.convs.delete(convKey);
        this.#closeSession(from, conv.sessionId, opener);
        conv = null;
        kept = false;
        hooksAdded = false;
      }
    } else if (conv) reused = true;
    let created = false;
    if (!conv) {
      await home(null);
      onEvent({ type: "step", step: "opening" });
      const res = await this.newSession(proc, upstream, "session/new", { cwd, mcpServers, ...sessionMeta }, { signal });
      offeredNow = true;
      const offer = readSessionOffer(res);
      // Fresh until a prompt of the person's goes out in it: a turn stopped before then leaves the next to seed it (the
      // bug report's L21).
      // Its running totals begin from nothing, and its transcript saves none until its agent's process exits on its own.
      conv = { ...newConversation({ res, proc, upstream, acp, cwd, offer, modelId, lastText: last.text }), sessionPurpose, basedOn: base ?? 0, fresh: true, openedAs: "new", openedAt: Date.now(), usageSaid: {}, saved: { usage: {}, cost: 0 }, queryFrom: "new" };
      this.#countFrom(proc, conv.sessionId, 0);
      this.convs.set(convKey, conv);
      created = true;
      if (mcpServers.length) notes.push(`acp: ${mcpServers.length} MCP server(s) passed to the agent`);
    }
    // What a seed carries of the chat: all of it but what the session heard as typed (the bug report's L20).
    const owed = unheard(history, conv.heard).filter((m) => m.role !== "system");
    if (conv.fresh) {
      // P7 (§11.1–11.2): an outside client's fresh session asks the archive FIRST, and lets it decide whether there is
      // anything to seed at all. A client that compacted down to just the newest message has an empty `history` (it
      // excludes that message), so a body-only check would seed nothing — which is precisely the case the archive
      // exists for: a session swept, or a chat picked up days later. The archive is byte-exact, has the turns other
      // models handled, and drops tool noise. A harness chat's seed is the request's own history instead (AC5-1,
      // AC-R1): the harness composed the whole chat for this model, as its line and any compaction left it, where the
      // archive would send a budget's worth of it.
      archSeed =
        !bare && base == null && acp.seedHistory !== false && acp.seedFromArchive !== false
          ? this.#archivedSeed(
              { format, body, headers, cwdHint, model: body?.model || "" },
              acp,
              last.text || "",
            )
          : null;
      seeded = !bare && acp.seedHistory !== false && (archSeed != null || owed.length > 0);
      if (bare) notes.push("acp: the earlier conversation was too long for the agent (overflow): this new session goes on without it");
    }
    const seed = seeded ? (archSeed ? `, seeded from Filament's archive (${archSeed.turns} turn${archSeed.turns === 1 ? "" : "s"})` : `, seeded with ${owed.length} earlier messages`) : "";
    if (created) notes.push(`acp: new session ${conv.sessionId.slice(0, 8)}${seed}`);
    else if (!resumed) notes.push(`acp: session ${conv.sessionId.slice(0, 8)} reused (turn ${conv.turns + 1})${seed}`);
    return { conv, reused, seeded, resumed, archSeed, offeredNow, kept, hooksAdded, cwd, composed: seeded && base != null ? base : null, commandsWas, proc };
  }

  /**
   * Whether an upstream's agent says its commands as a session opens `way` — "new", or "reopened" (resumed or
   * loaded) — as Filament has seen it (HarnessV4_Tasks B6). True once a session opened so said them, which is kept.
   * False while none has, and one of those it holds has answered a prompt and still said none `commandsWaitMs` after
   * its open: read off the sessions as they stand, so commands that come in late count. Undefined until either.
   * @param {{ id: string }} upstream @param {string} way
   * @returns {boolean | undefined}
   */
  #saysCommands(upstream, way) {
    const key = `${upstream.id}\n${way}`;
    const opened = [...this.convs.values()].filter((c) => c.upstreamId === upstream.id && c.openedAs === way);
    if (opened.some((c) => Array.isArray(c.commands))) this.publishes.add(key);
    if (this.publishes.has(key)) return true;
    return opened.some((c) => c.turns > 0 && Date.now() - c.openedAt > this.commandsWaitMs) ? false : undefined;
  }

  /**
   * The agent's commands the person's words are read against (`composePrompt`): the session's own. A session opened
   * just now has said none yet — its agent publishes them a moment after the open — so words that name one
   * (`/autocompact 400k`, the first message after a compaction started the session) would go to it wrapped in its
   * seed, as words. Its word is waited for then, and the turn says so (the step `commands`; HarnessV4_Tasks B6):
   * with no clock where the agent is known to say its commands (`#saysCommands`) — they come — and `commandsWaitMs`
   * at most where Filament has not seen yet; a stop or the agent's end cuts the wait. An agent known to say none is
   * waited on for nothing. Without its word, the commands the chat's session from before published stand in
   * (`was`), else another of the upstream's sessions', the newest used — said in a note either way.
   * @param {{ proc: any, conv: any, upstream: any, words: string | undefined, was: any[] | null, offeredNow: boolean,
   *   signal?: AbortSignal | null, notes: string[], onEvent: (ev: any) => void }} o
   * @returns {Promise<any[] | undefined>}
   */
  async #commandsFor({ proc, conv, upstream, words, was, offeredNow, signal = null, notes, onEvent }) {
    const name = commandNameOf(words);
    if (Array.isArray(conv.commands) || !name || !offeredNow) return conv.commands;
    const says = this.#saysCommands(upstream, conv.openedAs);
    if (says !== false) onEvent({ type: "step", step: "commands" });
    if (says !== false) await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        proc.off("notification", heard);
        proc.off("exit", done);
        signal?.removeEventListener("abort", done);
        resolve(undefined);
      };
      // The process's own listener has kept the commands on the conversation by the time this one hears them.
      const heard = () => Array.isArray(conv.commands) && done();
      const timer = says ? undefined : setTimeout(done, this.commandsWaitMs);
      proc.on("notification", heard);
      proc.on("exit", done);
      signal?.addEventListener("abort", done, { once: true });
      if (signal?.aborted || proc.exited) done();
    });
    if (Array.isArray(conv.commands) || signal?.aborted) return conv.commands;
    const waited = this.commandsWaitMs >= 1000 ? `${Math.round(this.commandsWaitMs / 1000)} s` : `${this.commandsWaitMs} ms`;
    const session = `session ${conv.sessionId.slice(0, 8)}`;
    const why = says === false ? `${agentTitle(upstream)} said no commands in the sessions it opened before` : says ? `${session}'s agent ended before it said its commands` : `${session} published no commands in ${waited}`;
    /** @type {any} */
    let other = null;
    for (const c of this.convs.values())
      if (c !== conv && c.upstreamId === upstream.id && Array.isArray(c.commands) && c.commands.length && (!other || (c.lastUsed || 0) > (other.lastUsed || 0))) other = c;
    const standIn = was?.length ? was : other?.commands;
    if (!standIn) {
      notes.push(`acp: ${why}, so /${name} goes to it as words`);
      return conv.commands;
    }
    notes.push(`acp: ${why}: /${name} is read against the ones ${was?.length ? "the chat's session before it" : `session ${other.sessionId.slice(0, 8)}`} published`);
    return standIn;
  }

  /**
   * @param {{ upstream: any, modelId?: string | null, format: string, body: any, cwdHint?: string, headers?: Record<string, any>,
   *   onEvent?: (ev: any) => any, signal?: AbortSignal | null, force?: AbortSignal | null, mode?: string | null,
   *   conversationId?: string | null, effort?: string | null, resumeSessionId?: string | null, mcpBase?: string | null,
   *   chain?: string | null, context?: import("../context.js").AgentContext | null, bare?: boolean, tasksHeldMs?: number,
   *   beforePrompt?: (account: any) => void, refreshAccount?: (carried?: boolean) => Promise<void>,
   *   ownTurns?: number, reserved?: { pictures: boolean }, lineNow?: (() => number | null) | null, follow?: import("../turn-bridge.js").FollowHook | null,
   *   toolsStale?: import("../turn-bridge.js").ToolsStale | null, notesBefore?: string[] }} opts
   *   `ownTurns`: a later prompt of the request's own turn, the user turns its history holds of that turn so far
   *   (prompt.js `ownTurnsSeen`). `lineNow`: the chat's compaction line as it stands, read at each step (a chat's own
   *   turn; none for a side agent's), so a line moved under what the agent holds makes room in its turn (room-step.js).
   *   `follow`: a change of the chat's model or effort, read at each step, which the turn follows there (room-step.js).
   *   `toolsStale`: what the chat says of a session whose tools moved since it first read them (a harness chat's).
   *   `notesBefore`: the turn's notes from before it began again in a fresh session.
   * @param {{ flat: any[], convKey: string, cwd: string, turn?: BridgeTurn | null }} at
   */
  async #runTurn(opts, { flat, convKey, cwd, turn = null }) {
    let {
      upstream,
      modelId,
      format,
      body,
      cwdHint,
      headers = {},
      onEvent = () => {},
      signal,
      force = null,
      mode: modeOverride = null,
      conversationId = null,
      effort = null,
      resumeSessionId = null,
      mcpBase = null,
      chain = null,
      context = null,
      bare = false,
      tasksHeldMs = 0,
      ownTurns = 0,
      lineNow = null,
      reserved,
      beforePrompt,
      refreshAccount,
      follow = null,
      toolsStale = null,
      notesBefore = [],
    } = opts;
    const acp = upstream.acp || {};
    this.latestAcp.set(upstream.id, acp);
    if (!turn)
      turn = new LiveTurn({
        convKey,
        upstreamId: upstream.id,
        clientTools: ClientToolset.from(format, body),
        bridge: acp.clientBridge || "prompts",
        onEvent,
        log: this.log,
      });
    onEvent = turn.emit;
    const fullBridge = turn.bridge === "full" || turn.bridge === "native";
    const lastIdx = flat.map((m) => m.role).lastIndexOf("user");
    const last = lastIdx >= 0 ? flat[lastIdx] : { role: "user", text: "Continue." };
    const history = flat.slice(0, lastIdx >= 0 ? lastIdx : flat.length);
    const where = determineCwd(acp, flat, cwdHint);
    const notes = [],
      structured = [];
    pushNote(notes, structured, {
      kind: "cwd",
      cwd,
      where: where.where,
      blocked: where.blocked,
      ignored: where.ignored,
    });
    notes.push(
      `acp: conversation ${convKey} (${conversationId ? "client session id" : "fingerprint of the first message"})`,
      ...notesBefore,
    );
    const reminders = flat.reduce((n, m) => n + (m.reminders || 0), 0);
    if (reminders)
      notes.push(
        `acp: ${reminders} <system-reminder> block(s) from the client removed (they address the client's own model, not the agent)`,
      );
    // Notes from here on are said once (of its process, or of a session let go): a turn begun again in a fresh session
    // carries them (`notesBefore`), as it says the rest again.
    const sayOnce = notes.length;
    // A stop while the agent starts ends the turn there; its start goes on, for the chat's next turn. One whose session
    // wants its agent's own tools held back where Filament's stand in, or a switch of the person's stands for them, runs
    // where they are off, where only a start can (own-agents.js).
    const heldWants = heldWanted(turn.toolsAt);
    // Where its agent's sessions in one process share what each holds, the process is chosen for the session the turn
    // goes on in (`#goesOnIn`): a `#id`'s, as named here, is the one it resumes (`#establish`).
    const goesOn = confirmedOf(upstream).sessionsShareProcess ? this.#goesOnIn({ convKey, upstream, base: compactionOf(headers, upstream.id), resumeSessionId }) : undefined;
    const named = goesOn?.named ? goesOn.session : null;
    let proc = await this.getProcess(upstream, modelId, { full: fullBridge, held: heldWants, turn, session: goesOn?.session, signal }).catch((e) => {
      if (!signal?.aborted) throw e;
      notes.push(`acp: ${e.message}`);
      return null;
    });
    if (!proc) return { tools: [], stopReason: "cancelled", sessionId: null, reused: false, seeded: false, resumed: false, cwd, notes, structured, bridge: turn.bridgeEffective ?? null, steering: false };
    // Said once per agent process, on the first turn that uses it: which inherited variables it was NOT given.
    if (proc.scrubbed?.length && !proc.scrubNoted) {
      proc.scrubNoted = true;
      notes.push(
        `acp: ${proc.scrubbed.length} inherited environment variable(s) withheld from the agent (${proc.scrubbed.join(", ")}): they describe the terminal Filament was started from, not the agent`,
      );
    }
    // And whether its own sub-agent tool is off in it (own-agents.js).
    if (proc.ownOffWords && !proc.ownOffNoted) {
      proc.ownOffNoted = true;
      notes.push(proc.ownOffWords);
    }
    // Memory's tools: never for a call of Filament's own, nor a chat Memory settings leave out (D4 of 11-01). They reach a
    // session as it opens: their coming or going since — the chat left out or taken back in, memory's tools switched —
    // reopens it, as the task graph's does.
    const memoryWanted = !turn.toolsAt?.none && !turn.toolsAt?.leftOut && !!this.agentTools?.memoryOn();
    // The task graph's tool reaches a session as it opens (AC4-5): its coming or going since reopens the session where the
    // agent can, at a new MCP address — Claude's adapter keeps a session's query while its servers stay as they were.
    const graphWanted = !!turn.toolsAt?.graph;
    // A graph task's sub-agent's report (AC6-1): its session is its own, opened for it, so the tool is there from the
    // start.
    const reportWanted = !!turn.toolsAt?.report;
    // What the session offers its agent of Filament's sub-agents (HarnessV4_Tasks E12 step 2, E15 step 3), as one word:
    // a plain chat's agent tool, and whom it may ask. A changed word is a changed tool, which reaches the agent as
    // any changed tool does — its session opened again.
    const launchWanted = String(turn.toolsAt?.launch || "");
    // A harness chat shows the agent's visuals (HarnessV4_Visuals_Plan E16): its session switching them off or on is
    // opened again with its tools.
    const visualsWanted = !!turn.toolsAt?.visuals;
    // So does one making its artifacts (HarnessV4_Artifacts_Plan E18).
    const artifactsWanted = !!turn.toolsAt?.artifacts;
    // And one whose own agent designs flows beside its chat (OA3), or starts threads of it (app/threads.js).
    const threadWanted = !!turn.toolsAt?.thread;
    const flowWanted = !!turn.toolsAt?.flow;
    // And one whose agents drive the chat's browser (HarnessV4_AgentTools_Plan AT-D7).
    const browserWanted = !!turn.toolsAt?.browser;
    // And one whose chat offers skills (HarnessV4_Skills_Plan S1-1): which ones is read at each call.
    const skillsWanted = !!turn.toolsAt?.skills;
    // And one whose agent's program has no question tool of its own, served Filament's ask (SS-08).
    const askWanted = !!turn.toolsAt?.ask;
    // And one whose chat's project has its Space, made and switched on (the owner's of 11-08, h3): a Space made partway
    // through reaches the session at its next message, and one switched off or deleted goes from it the same way.
    const spaceWanted = !!turn.toolsAt?.spaceOn;
    // And one whose person switched the loop's plan off (k13): Filament's checklist goes from the tools the graph brings.
    const checklistOff = graphWanted && Array.isArray(turn.toolsAt?.off) && turn.toolsAt.off.includes("plan");
    // A session its agent has not ended the last turn in, which a Force stop let go of (`#orLetGo`, HarnessV4_Tasks
    // A5), takes no prompt: one sent now would wait behind that turn, at an agent that did not hear its cancel. The
    // chat lets the session go — closed where its agent closes one — and this turn opens a new one from Filament's copy
    // of the conversation, saying so.
    const can = readProfile(proc.initResult, confirmedOf(upstream));
    turn.requireTemporary(upstream, can.rawMessages);
    const left = this.convs.get(convKey);
    if (left?.unended) {
      this.convs.delete(convKey);
      this.#between.delete(left.sessionId);
      void this.#closeSession(left.procKey, left.sessionId, turn);
      this.convs.save();
      notes.push(`acp: ${agentTitle(upstream)} had not ended the turn that was force-stopped, so its session was let go; this turn starts a new one from Filament's copy of the conversation`);
      onEvent({ type: "text", own: true, text: `_filament: ${agentTitle(upstream)} had not ended the turn you force-stopped, so this turn starts a new ${agentTitle(upstream)} session from Filament's copy of the conversation._\n\n` });
    } else if (left?.refused) {
      // A session whose turn the model's provider refused (`refused`) holds what was refused, and the provider refuses
      // every prompt sent after it there: the chat lets it go, and this turn opens a new one from Filament's copy, which
      // leaves the refused turn out (`modelTurnsOf`). The refusal's own line said so. The session from before a compaction
      // goes with it: an undo has nothing to go back to once the chat's agent starts over.
      this.convs.delete(convKey);
      for (let c = left; c; c = c.before) this.#leave(c, proc, turn);
      this.convs.save();
      notes.push(`acp: ${agentTitle(upstream)} refused the chat's last turn, so its session was let go; this turn starts a new one from Filament's copy of the conversation`);
    } else if (left && left.opened?.fenced !== true && turn.toolsAt?.agentsChat === true && !(left.procKey === proc.key && (can.sessions.resume || can.sessions.load))) {
      // Another machine's agents' chat fenced again (app/acp-turn.js `fenced`: its Full control switched off) on an agent
      // that cannot open its session again: that session holds the person's MCP servers and settings it opened with, so
      // the chat lets it go, and this turn opens a new one, fenced, from Filament's copy of the conversation (the
      // fc-review's). One fenced from the start, or opened again where its agent can, keeps its session.
      this.convs.delete(convKey);
      for (let c = left; c; c = c.before) this.#leave(c, proc, turn);
      this.convs.save();
      notes.push(`acp: this chat of another machine's agents runs fenced again, and ${agentTitle(upstream)} cannot open its session again (session/load or session/resume): the session opened under Full control was let go, and this turn starts a new one from Filament's copy of the conversation`);
    }
    const prior = this.convs.get(convKey);
    // The chat's own MCP servers and added folders as the session holds them (HarnessV4_Overnight_Plan OV-D18): a
    // change of either opens it again, whatever MCP transport the agent takes — folders only where it takes them.
    const mcpKey = chatKeyOf(turn.toolsAt?.mcp);
    const dirsKey = can.sessions.additionalDirectories ? (turn.toolsAt?.dirs || []).join("\n") : "";
    // Filament's file tools the person switched off, where this turn gives the session them (native or steering mode,
    // k18), read as the turn's plan reads its mode (toolset.js `toolsetMode`) and the chat's print does.
    const handsGiven = toolsetMode({ acp, upstream, bridge: turn.bridge, mcpHttpOk: httpMcpOf(proc.initResult), mcpBase }).hands;
    const handsOffNow = handsGiven ? handsOffOf(turn.toolsAt?.off || []).join(",") : "";
    /** Filament's own tools' switches, as the session opened with them and as this turn gives them, by name. */
    const switches = !prior
      ? []
      : /** @type {[unknown, unknown, string][]} */ ([
          [prior.toolsGraph === true, graphWanted, "the task graph's tool"],
          [prior.toolsMemory === true, memoryWanted, "memory's tools"],
          // A session a team's lead or worker opened before teams became orchestrators (the plan's p8): its tools are gone.
          [prior.toolsTeam === true || prior.toolsReads === true || !!prior.toolsAsksLead, false, "a team's tools"],
          [prior.toolsVisuals === true, visualsWanted, "the visual tools"],
          [prior.toolsArtifacts === true, artifactsWanted, "the artifact tool"],
          [prior.toolsThread === true, threadWanted, "the thread tool"],
          [prior.toolsFlow === true, flowWanted, "the flow tool"],
          [prior.toolsBrowser === true, browserWanted, "the browser"],
          [prior.toolsSkills === true, skillsWanted, "the skill tool"],
          [prior.toolsAsk === true, askWanted, "Filament's ask"],
          [prior.toolsSpace === true, spaceWanted, "the project's Space"],
          [prior.toolsChecklist !== false, !checklistOff, "Filament's checklist"],
          [String(prior.toolsLaunch || ""), launchWanted, "Filament's agent tool"],
          // Filament's file tools kept from its list, which it reads as it opens (k18).
          [String(prior.toolsHandsOff || ""), handsOffNow, "Filament's file tools"],
          // Another machine's agents' chat whose Full control was switched since it opened (app/acp-turn.js `fenced`):
          // the card's servers go and come with it, which the chat's key alone does not say.
          [prior.opened?.fenced === true, turn.toolsAt?.agentsChat === true, "another machine's agents' fence"],
        ]);
    /** Those whose switch moved since the session opened. */
    const switched = switches.filter(([had, wants]) => had !== wants).map(([, , name]) => name);
    const flipped = switched.length > 0;
    const chatMoved = !!prior && (String(prior.toolsMcp || "") !== mcpKey || String(prior.toolsDirs || "") !== dirsKey);
    // The process the chat's session goes on in: the turn's, or its own where the turn's was chosen for another session a
    // `#id` names, should that one not open (`#establish` keeps it where it lives), so what changed reaches it there.
    const priorAt = prior?.procKey && named && named !== prior.sessionId ? prior.procKey : proc.key;
    const canReopen = !!prior && prior.procKey === priorAt && (can.sessions.resume || can.sessions.load);
    const toolsFlip = flipped && canReopen;
    const chatReopen = chatMoved && canReopen;
    // The chat's compaction line (HarnessV4_Tasks A3), which a harness turn names beside its chat's newest compaction
    // (AC5-1), or a side agent's own, which its run names alone (acp-turn.js). An outside client's request says nothing
    // of the chat: the session keeps the line it has.
    const side = !!headers?.["x-filament-subagent"];
    const line = compactionOf(headers) == null && !(side && lineOf(headers) != null) ? (prior?.line ?? null) : lineOf(headers);
    // The variables its process starts with: what its own settings read from — an added account's folder among them.
    const launchEnv = agentEnv(agentLaunchEnv(upstream), acp.envRemove).env;
    /**
     * The turn's plan of the session's tools: at a new address where the session opens again for them (`reopens`), else
     * at the one it holds. Its notes go to `into`, which the turn takes where it takes the plan.
     * @param {boolean} reopens @param {string[]} into
     */
    const planned = (reopens, into) => planToolset({
      acp,
      upstream,
      proc,
      profile: can,
      turn,
      fullBridge,
      cwd,
      mcpBase,
      memoryWanted,
      // Memory works in the chat, its tools switched off or not: Claude Code's own memory goes off all the same.
      memoryWorks: !turn.toolsAt?.none && turn.toolsAt?.memoryWorks === true,
      graphWanted,
      reportWanted,
      launchWanted: !!launchWanted,
      visualsWanted,
      artifactsWanted,
      threadWanted,
      flowWanted,
      browserWanted,
      skillsWanted,
      askWanted,
      spaceWanted,
      existingToken: reopens ? null : prior?.mcpToken,
      notes: into,
      line,
      side,
      modelConfig: !!launchEnv.CLAUDE_MODEL_CONFIG,
      // Filament's co-author line on, as the turn read the switch (app/acp-turn.js): Claude Code's attribution carries it.
      trailer: turn.toolsAt?.trailer === true,
      // The person's own headers the session's settings say for Claude Code, and whether its model calls go to Filament's
      // door from this folder, where Filament's ask to add nothing rides after them — and nowhere else. Read where its
      // process reads them (the review of c04dd3507: an added account's own folder, not the person's).
      ...(agentKey(upstream) === "claude-code" ? claudeSessionHeaders({ cwd, env: launchEnv, door: filamentsDoor(this.ownPlaces, mcpBase), started: proc.env }) : {}),
      // What of the person's own settings may keep Filament's hooks from Claude Code, read where its process reads them —
      // wherever the hooks are given, which its adapter's own word decides (`profile.hooks`), not its program's name: an
      // adapter run by node or npx takes them too, and its objection is offered only where they reach it.
      hooksRefused: claudeHooksRefused({ cwd, env: launchEnv }),
      // The variables of Filament's lifts the person's own settings set, read where its process reads them: theirs stand.
      ...(agentKey(upstream) === "claude-code" ? { prior, ...claudeSessionDefaults({ cwd, env: launchEnv, user: turn.toolsAt?.agentsChat !== true }) } : {}),
    });
    /**
     * Filament's switches as the plan `p` gives them, on the session's record (`switches`), whose address serves its tools
     * by them (`#mcpAt`): set as it opens with them, or as it goes on at its address held (below).
     * @param {any} c @param {ReturnType<typeof planToolset>} p
     */
    const switchesTaken = (c, p) => {
      c.toolsGraph = p.wantMcp && graphWanted;
      c.toolsMemory = p.wantMcp && memoryWanted;
      c.toolsAsksLead = "";
      c.toolsTeam = false;
      c.toolsLaunch = p.wantMcp ? launchWanted : "";
      c.toolsReads = false;
      c.toolsVisuals = p.wantMcp && visualsWanted;
      c.toolsArtifacts = p.wantMcp && artifactsWanted;
      c.toolsThread = p.wantMcp && threadWanted;
      c.toolsFlow = p.wantMcp && flowWanted;
      c.toolsBrowser = p.wantMcp && browserWanted;
      c.toolsSkills = p.wantMcp && skillsWanted;
      c.toolsAsk = p.wantMcp && askWanted;
      c.toolsSpace = p.wantMcp && spaceWanted;
      c.toolsChecklist = !checklistOff;
      c.toolsHandsOff = p.handsOff.join(",");
    };
    // An agent that keeps the tool definitions it first read (`agentToolsAnew` none: Claude Code, as the parity probe's
    // `toolsMove` saw) goes on calling a tool gone since, or one whose input lost what its calls send, as it no longer is
    // (core/tools-read.js; the lead's replies to lt_d54ddc90 and lt_a9458d1c). What the session reads of its tools as this
    // turn gives them is weighed against what it first read: where some went stale, its session is let go, and this turn
    // starts a fresh one from Filament's copy, which reads them as they stand. New tools, new words and input that only
    // grew it goes on past, and a change undone is none. A session opened before Filament kept what it read holds what is
    // not known: it goes fresh too, once. The chat's word comes first (`toolsStale`): the person's Send as it is goes on
    // in it, and a head of the chat's that only that session holds is written out by it first, the turn composed again
    // from that.
    const keepsTools = !agentToolsAnew(upstream);
    /**
     * The plan's tools made ready for the session as it opens or goes on: the address's context kept for its calls, its
     * conversation's key with it, whose hooks folder's events the address may hear while it opens (`#hookFor`); an agent
     * that keeps only so much of its servers' tools (Antigravity: past its budget the heaviest go unseen) given one split
     * of them before its agent lists them (http/mcp.js `splitFor`, s6 g-agy): its share of Filament's and of each of the
     * chat's servers, the rest at Filament's door — whose addresses name its key. None made: Filament's core set alone is
     * declared, the rest at the door, so nothing is left out unseen. Weighed on the tools as they stand now, as the rest of
     * what an open hands over is: a session goes on with the split it opened with (`conv.toolsSplit`), its words said
     * where it opens (`chatWords`). → the servers it is given, and what it reads of its tools as this turn gives them
     * (core/tools-read.js) where its agent keeps what it first read (`keepsTools`): none of Filament's where it is given
     * no server of Filament's.
     * @param {ReturnType<typeof planToolset>} p
     */
    const ready = async (p) => {
      let servers = p.mcpServers;
      if (p.pending) this.pendingMcp.set(p.mcpToken, { ...p.pending, convKey, ...(proc.ownOff === true ? { ownOff: true } : {}) });
      const pendingNow = p.budgeted ? this.pendingMcp.get(p.mcpToken) : null;
      if (pendingNow) {
        const split = await this.toolSplitFor(p.mcpToken).catch((/** @type {any} */ e) => {
          p.chatWords.push(`acp: Filament could not weigh ${agentTitle(upstream)}'s tools against its budget for its servers' tools (${String(e?.message || e).slice(0, 200)}): its core tools alone are declared, the rest reached through Filament's mcp tool`);
          return null;
        });
        if (split) {
          pendingNow.split = split;
          if (pendingNow.door) pendingNow.door = { ...pendingNow.door, split: split.key };
          if (p.door) p.door = { ...p.door, split: split.key };
          p.split = split;
          servers = splitGiven(servers, String(mcpBase || ""), split.key);
          if (split.over) p.chatWords.push(`acp: Filament's core tools alone pass ${agentTitle(upstream)}'s budget for its servers' tools (${split.room.toLocaleString("en-US")} bytes): the lightest of them are declared, the rest reached through Filament's mcp tool`);
        }
      }
      if (!keepsTools) return { servers, read: null };
      return { servers, read: p.pending ? await this.toolsReadFor(p.mcpToken).catch(() => null) : { read: {}, unknown: [] } };
    };
    const priorRead = firstRead(prior);
    // Whether this turn goes on in the session the chat holds: not one a `#id` names, nor one a compaction or an undo
    // moves it from (`moveFor`), which `#establish` leaves.
    const staysIn = !!prior && (!named || named === prior.sessionId) && moveFor(prior, compactionOf(headers, upstream.id)).move === "stay";
    // Such an agent takes nothing from its session opened again for a switch of Filament's tools but those new since: a
    // reopen that brings none costs a new process and a cold prefix, and changes nothing it holds. A flip is weighed by
    // what the session would read as the plan stands: opened again where tools came, else held at its address (below).
    // Never another machine's agents' fence, which decides what servers the session is given at all.
    const weighs = staysIn && toolsFlip && !chatReopen && keepsTools && !!priorRead && (prior.opened?.fenced === true) === (turn.toolsAt?.agentsChat === true);
    let held = false;
    /** @type {string[]} */
    let planNotes = [];
    let plan = planned(toolsFlip || chatReopen, planNotes);
    let { servers: mcpServers, read: readNow } = await ready(plan);
    const moved = priorRead && readNow ? notTaken(toolsMoved(priorRead, readNow.read, readNow.unknown), prior?.toolsTaken, readNow.read) : null;
    const stale = staysIn && !!readNow && (!moved || staleMaking(moved));
    if (stale && prior && readNow) {
      const title = agentTitle(upstream);
      const what = moved ? movedWords(moved) : "Filament was updated";
      // The session writes a summary in this turn's place in its queue: `summarize` would wait for this very turn.
      /** @type {Parameters<import("../turn-bridge.js").ToolsStale>[0]["write"]} */
      const write = (instruction, signal) => this.#summarize({ upstream, instruction, signal }, convKey);
      // The same change under the compaction the chat stands on, which the session went on past before (`toolsWent`): a
      // summary tried for it then is not tried again, nor what was said then said again (the lead's ruling on review #6).
      const change = moved ? staleChange(moved, readNow.read) : "";
      const head = compactionOf(headers);
      const went = prior.toolsWent?.change === change && prior.toolsWent.head === head ? prior.toolsWent : null;
      /** @type {Awaited<ReturnType<import("../turn-bridge.js").ToolsStale>>} */
      const answer = toolsStale ? await toolsStale({ moved, write, went: went && { why: went.why, tried: went.tried } }).catch((/** @type {any} */ e) => ({ goOn: `Filament could not make its copy ready for a fresh session (${String(e?.message || e).slice(0, 200)})`, tried: true })) : { fresh: true };
      if (!("goOn" in answer)) {
        this.convs.delete(convKey);
        /** @type {any[]} */
        const gone = [];
        for (let c = prior; c; c = c.before) gone.push(c);
        for (const c of gone) this.#leave(c, proc, turn);
        // The chat left them: a `#id` that names one takes it in no more, nor this turn's fresh start (`leftNamed`).
        this.convs.leave(convKey, gone.map((c) => ({ upstreamId: c.upstreamId, sessionId: c.sessionId, toolsRead: firstRead(c) })));
        this.convs.save();
        // The tools planned for the session let go: the fresh one is planned anew, at an address of its own.
        this.pendingMcp.delete(plan.mcpToken);
        const letGo = `acp: ${title} keeps the tool definitions session ${prior.sessionId.slice(0, 8)} first read, and ${what} since: the session was let go, and this turn starts a fresh one from Filament's copy of the conversation${"body" in answer ? ", composed again from the summary that session wrote of what only it held" : ""}`;
        onEvent({ type: "text", own: true, text: `_filament: ⌁ Fresh ${title} session: it keeps the tool definitions it first read, and ${what} since._\n\n` });
        const again = { ...opts, onEvent, toolsStale: null, notesBefore: [...notesBefore, ...notes.slice(sayOnce), letGo] };
        if ("body" in answer) return this.#runTurn({ ...again, body: answer.body, headers: answer.headers }, { flat: flattenMessages(format, answer.body), convKey, cwd, turn });
        return this.#runTurn(again, { flat, convKey, cwd, turn });
      }
      // The person's word takes the tools as they stand (`toolsTaken`): the same change asks nothing again, and one since,
      // or one the word did not cover, is weighed against what the session first read, which it holds still. A session
      // whose first read is not known is weighed from the word on against the tools it took (`firstRead`).
      if (answer.chosen) {
        prior.toolsTaken = readNow.read;
        if (!priorRead) prior.toolsRead = readNow.read;
      } else prior.toolsWent = { change, head, why: answer.goOn, tried: answer.tried === true };
      if (went?.why !== answer.goOn) {
        notes.push(`acp: ${title} keeps the tool definitions session ${prior.sessionId.slice(0, 8)} first read, and ${what} since: it goes on in it as it is, as ${answer.goOn}`);
        onEvent({ type: "text", own: true, text: `_filament: ${title} goes on in its session with the tool definitions it first read, though ${what} since: ${answer.goOn}._\n\n` });
      }
    }
    // Held, the session goes on at its address, which serves its tools by the switches as they stand now (`#mcpAt`): a
    // tool switched off is refused there, though its agent holds its definition still, and the next turn finds no flip.
    if (weighs && prior && moved && !moved.added.length) {
      held = true;
      this.pendingMcp.delete(plan.mcpToken);
      planNotes = [];
      plan = planned(false, planNotes);
      switchesTaken(prior, plan);
      ({ servers: mcpServers, read: readNow } = await ready(plan));
      if (!stale) planNotes.push(`acp: ${switched.join(", ")} changed since session ${prior.sessionId.slice(0, 8)} opened, and ${agentTitle(upstream)} keeps the tool definitions it first read: none it holds went stale and no tool came, so it goes on as it is, not opened again`);
    }
    notes.push(...planNotes);
    // One that cannot be opened again keeps what it opened with until a new session — Filament's own tools as the
    // chat's servers and folders; said once for each change, and again for a change made again. Filament's tools never
    // reach an agent that takes no MCP server over HTTP, so a switch of them moves nothing there.
    const kept = [flipped && plan.mcpOk && `Filament's tools for it (${switched.join(", ")})`, chatMoved && "the chat's own MCP servers or added folders"].filter(Boolean);
    if (prior && kept.length && !canReopen && prior.procKey === priorAt) {
      const told = JSON.stringify([kept, mcpKey, dirsKey]);
      // A file tool of Filament's switched off since is refused when called all the same (http/mcp.js, k18).
      const refused = switched.includes("Filament's file tools") ? handsOffNow.split(",").filter((n) => n && !String(prior.toolsHandsOff || "").split(",").includes(n)) : [];
      if (prior.keptTold !== told)
        notes.push(`acp: ${kept.join(" and ")} changed, and ${agentTitle(upstream)} cannot open its session again (session/load or session/resume): it keeps what it opened with until a new session${refused.length ? `, but Filament's ${refused.join(", ")}, switched off since, ${refused.length === 1 ? "is" : "are"} refused when it calls ${refused.length === 1 ? "it" : "them"}` : ""}`);
      prior.keptTold = told;
    } else if (prior) delete prior.keptTold;
    // A session opened with another window than its chat's line asks keeps it (the lead's X14d, D1 "refined A"): opened
    // again, Claude Code starts a new process, and nothing tells beforehand that the new one would read the warm cache —
    // right after a compaction either (the lead's F1). It takes the new window only where its cache is gone either way:
    // once its prompt cache ran out by the page's clock, or as it opens again for something else. Meanwhile Filament
    // holds the line: at a step of the turn (room-step.js) and before each message. Two lines that ask the same window
    // (both under the least Claude Code takes) are one to it.
    const was = prior?.line ?? null;
    const sameWindow = (was == null ? null : claudeCompactWindow(was).window) === plan.compactWindow;
    const windowMoved = !!prior && can.compactWindow && prior.procKey === priorAt && (can.sessions.resume || can.sessions.load) && !sameWindow;
    const lineMoved = windowMoved && cacheColdOf(headers);
    const coldWords = ", and its prompt cache ran out: opened again now, with no warm cache to lose";
    // The options its adapter takes, as the session was last opened and as this turn gives them: a newer Filament's
    // that no switch above moved (the owner's list of 11-08) reach a session opened again outside a turn too, as after a
    // restart its agent's own compaction opens it with what its record kept (`#openAgain`). The window is the line's
    // to move, above.
    /** @param {any} m */
    const optionsOf = (m) => JSON.stringify(m?._meta?.claudeCode?.options ?? null, (k, v) => (k === "autoCompactWindow" ? undefined : v));
    const optionsMoved = canReopen && !!prior?.opened && optionsOf(prior.opened.sessionMeta) !== optionsOf(plan.sessionMeta);
    const changed = [
      toolsFlip && !held && plan.mcpOk && "the task graph, memory's tools, what Filament's agent tool offers it, or the project's Space, changed the tools it takes",
      chatReopen && "the chat's own MCP servers or added folders changed what it opens with",
    ].filter(Boolean);
    const reopen =
      changed.length > 0
        ? changed.join("; ")
        : !lineMoved
          ? optionsMoved
            ? `what ${agentTitle(upstream)} is opened with changed since this session opened`
            : null
          : plan.line == null
            ? `its chat names no compaction line now (it was ${Number(was).toLocaleString()} tokens), so Claude Code compacts at its own point${coldWords}`
            : was == null
              ? `${side ? "its own compaction line" : "its chat's compaction line"} is ${plan.line.toLocaleString()} tokens${coldWords}`
              : `its compaction line moved from ${was.toLocaleString()} to ${plan.line.toLocaleString()} tokens${coldWords}`;
    // One that keeps its window where Claude Code makes room by itself before the chat's line, or where the chat names
    // none now, says so once for that line: a lower line Filament holds, and says nothing of.
    const ownAt = was == null ? null : claudeCompactWindow(was).at;
    if (windowMoved && !lineMoved && !reopen && !prior?.lost && ownAt != null && (plan.line == null || ownAt < plan.line) && prior.windowTold !== (plan.line ?? 0)) {
      notes.push(`acp: Claude Code keeps the auto-compact window its session opened with: it makes room by itself at ${ownAt.toLocaleString()} tokens, ${plan.line == null ? "where the chat names no line now" : `before the chat's ${plan.line.toLocaleString()}-token line`}, until its prompt cache runs out or it is opened again`);
      prior.windowTold = plan.line ?? 0;
    }
    const { native, steering, toolsetOffered, wantMcp, mcpToken } = plan;
    turn.bridgeEffective = plan.bridgeEffective;
    // The context that stands for the session (AC4-1), in Claude's system prompt where its adapter takes it, or
    // Antigravity's through its own channel (the trial of 11-11, signed in): whole at every open — new, loaded, resumed.
    // `snapshot: false`: Claude Code records a conversation's system prompt at its
    // first request and sends that record at every later one, a resume with other words included; Filament's words
    // change with the session (the task graph, the team it leads, the model its sub-agents run on), and a session
    // opened again must read them as they stand (HarnessV4_Tasks E15 step 3, AG-77) — with its tools moved; one opened
    // again with the same tools keeps the words it was opened with, and reads what changed ahead of its prompt
    // (`#establish`'s `kept`), so its cache holds.
    // In the words for an agent whose own sub-agent tool its adapter holds back beside Filament's (toolset.js
    // `CLAUDE_OWN_AGENTS`), as it declared on starting, or its process started without (own-agents.js): the words and
    // the tools say the same from its first turn.
    const ownHeld = can.rawMessages === true || proc.ownOff === true;
    // The chat's Read-only mode stands in its context (prompt.js `modeBlocks`): the switch where a harness chat's turn
    // has one, else the upstream's policy. A refusal of it is no answer of the person's to stop for.
    const sessionMode = () => this.modeNow(turn) ?? (this.policyOf(this.latestAcp.get(upstream.id) || acp, upstream.id) === "read-only" ? "read-only" : null);
    // What Filament's door reaches that the session's list does not hold (prompt.js `doorBlocks`, s6 g-door): the chat's
    // servers' tools as they list them as the session opens, and as they stand at each turn after — a change said ahead
    // of the prompt —, and Filament's own that its list leaves to the door (its split's, s6 g-agy, or a name its agent's
    // program takes none of): the server says whether there are any. `at`: the session as this turn will hold it, which
    // the token finds only once the turn takes it — before, the turn before it, or none at a session's first, whose
    // chat-bound tools it would leave out (the offline check of 11-28: 12 of Filament's 27 tools, words a turn on).
    const doored = async (/** @type {import("../../../core/ports.js").McpDoor | null | undefined} */ door, /** @type {string | null | undefined} */ token, /** @type {import("../../../core/ports.js").McpContext | null} */ at = null) =>
      context ? doorBlocks(await this.toolDoorFor(door, token ?? null, at).catch(() => null)) : [];
    // What the person switched off that the session is opened without, named (k13, SS-28): as the session holds them
    // (`conv.toolsOffNamed`), so a session that could not be opened again names none it still has.
    // The chat's instruction files as the files stand now (k5b): what a session opened again whose agent read them
    // otherwise holds is said ahead of its prompt (context.js `ownRead`), as the session's open may be a new one.
    // The chat's added folders, named where the agent takes none of its own (SS-02, core/added-folders.js).
    const addedNamed = () => (context ? addedBlocks(can.sessions.additionalDirectories ? [] : turn.toolsAt?.dirs || []) : []);
    const opening = [...standingFor(context, givenTools({ graph: wantMcp && graphWanted, launch: wantMcp && !!launchWanted, skills: wantMcp && skillsWanted, ask: wantMcp && askWanted, artifact: wantMcp && artifactsWanted, thread: wantMcp && threadWanted, native }), ownHeld), ...(context ? modeBlocks(sessionMode()) : []), ...(context ? toolsOffBlocks(plan.offNamed) : []), ...addedNamed(), ...(wantMcp ? await doored(plan.door, mcpToken) : [])];
    // Filament's hooks before Antigravity's tool calls (t-agy-own-edits, agy-hooks.js): a folder of Filament's for the
    // conversation, among the folders its session opens with, whose hook carries each call to the session's hook door.
    const hooksAt = this.#agyHooksFor({ can, turn, plan, mcpBase, convKey, title: agentTitle(upstream), notes });
    // What the session opens with besides its folder and its servers: Filament's `_meta`, and the folders it may read
    // (`additionalDirectories`, OV-D23), which every open carries whole — a load or resume without them has none.
    const folders = [...plan.dirs, ...(hooksAt ? [hooksAt] : [])];
    const opens = {
      // Antigravity's own channel takes no `snapshot`: an append a session opens again with replaces the one it kept.
      ...(can.systemPrompt
        ? withPrompt(plan.sessionMeta, { ...(opening.length ? { append: standingText(opening) } : {}), ...(can.systemPromptAt === "antigravity" ? {} : { snapshot: false }) }, can.systemPromptAt)
        : plan.sessionMeta),
      ...(folders.length ? { additionalDirectories: folders } : {}),
    };
    // Filament's plugin before Grok Build's calls (grok-ask.js), which every open carries in its `_meta`.
    const askAt = this.#grokAskFor({ can, turn, mcpBase, convKey, title: agentTitle(upstream), notes });
    const sessionMeta = askAt ? { ...opens, _meta: { .../** @type {any} */ (opens)._meta, pluginDirs: [askAt] } } : opens;
    const mode = modeOverride || acp.mode || "agent";

    const established = await this.#establish({
      sessionPurpose: turn.sessionPurpose,
      upstream,
      acp,
      proc,
      modelId,
      resumeSessionId,
      named,
      mcpServers,
      sessionMeta,
      cwd,
      convKey,
      history,
      last,
      notes,
      onEvent,
      format,
      body,
      headers,
      cwdHint,
      reopen,
      keepOpening: (!flipped || held) && !chatMoved,
      bare,
      signal,
      hooksAt,
      // The home of a session other than the one the turn's process was chosen for, chosen as the turn's process was. The
      // one it leaves, let go of while the turn ran on it (`letGo`), ends once nothing runs on it, as at a turn's end.
      homeFor:
        goesOn === undefined
          ? null
          : async (sid) => {
              const left = turn.proc;
              turn.proc = null;
              try {
                return await this.getProcess(upstream, modelId, { full: fullBridge, held: heldWants, turn, session: sid, signal });
              } finally {
                if (left?.retire && !left.exited && !this.runsOn(left)) left.kill();
              }
            },
      chosenFor: turn.procFor ?? null,
      opener: turn,
    }).catch((e) => {
      // A stop while the session waited for another chat's turn on it (the bug report's H9), or as it opened: the turn
      // ends there.
      if (!signal?.aborted) throw e;
      notes.push(`acp: ${e.message}`);
      return null;
    });
    if (!established)
      return { tools: [], stopReason: "cancelled", sessionId: prior?.sessionId ?? null, reused: false, seeded: false, resumed: false, cwd, notes, structured, bridge: turn.bridgeEffective ?? null, steering: false };
    let { conv, reused, seeded, resumed, archSeed, offeredNow, kept: keptPrompt, cwd: cwdNow, composed, commandsWas } = established;
    // The process its session opened in, where that is another than the one first chosen (`homeFor`): its record says
    // it from here (`#opening`).
    proc = established.proc;
    turn.proc = proc;
    this.#opening.delete(turn);
    cwd = cwdNow;
    turn.sessionId = conv.sessionId;
    turn.conv = conv;
    if (established.hooksAdded) notes.push(`acp: session ${conv.sessionId.slice(0, 8)} was opened before Filament judged ${agentTitle(upstream)}'s own file tools: opened again now, it is given Filament's hooks before its calls, which names one folder more in its system prompt, so its prompt cache was written once more`);
    // A session still open as it was opened before them keeps going without them until it is opened again.
    else if (hooksAt && !offeredNow && !hooksHeld(conv.opened, hooksAt) && !conv.hooksOwed) {
      conv.hooksOwed = true;
      notes.push(`acp: session ${conv.sessionId.slice(0, 8)} was opened before Filament judged ${agentTitle(upstream)}'s own file tools (write_file, edit_file, read_file): they run as its own settings let them until it is next opened, which gives it Filament's hooks before its calls`);
    }
    // So does one opened without Filament's plugin before Grok Build's calls, which could not be written then: said once
    // till it is opened again.
    if (offeredNow) delete conv.asksOwed;
    else if (askAt && !asksHeld(conv.opened, askAt) && !conv.asksOwed) {
      conv.asksOwed = true;
      notes.push(`acp: session ${conv.sessionId.slice(0, 8)} was opened without Filament's hook before ${agentTitle(upstream)}'s calls: what its own rules run without asking (its read-only tools and commands) goes judged by nobody until it is next opened, which gives it the hook`);
    }
    // Grok Build's commands in a shell whose commands the switch reads none of as only reading (grok-shell.js): said once
    // a chat, for each process.
    if ((proc.commandShell === null || proc.commandShell === "cmd") && conv.shellSaid !== proc.key) {
      conv.shellSaid = proc.key;
      const where = proc.shellNamed ? `the shell its ${GROK_SHELL} names (${proc.shellNamed})` : "a shell it finds itself, as this Windows has no PowerShell";
      const read = proc.commandShell === "cmd"
        ? "cmd.exe, whose commands Filament reads none of as only reading — asked about unless Auto or a rule allows it"
        : "which Filament can't tell: each command is read as Git Bash's, cmd.exe's and PowerShell's, none as only reading — asked about unless Auto, whatever allowed it before";
      notes.push(`acp: ${agentTitle(upstream)} runs its commands in ${where}, ${read}, refused in Read-only`);
    }
    // A process let go of while the session opened (`letGo`) holds it for this turn only: the chat opens it in the
    // next one, as a chat whose turn runs when its process is let go of does (the bug report's H11).
    if (proc.retire) conv.procKey = null;
    turn.notes = notes;
    turn.structured = structured;
    // The harness chat the turn runs in, and the model it names: the agent's own turns show there (AC3-9).
    if (chain) {
      conv.chain = chain;
      conv.chainModel = body.model;
    }
    // Workers also keep their session through idle sweeps, for follow-ups after a rest or restart.
    conv.sessionPurpose = turn.sessionPurpose;
    if (compactionOf(headers) != null || turn.sessionPurpose === "worker") conv.harness = true;
    // What the session was opened with, while its process holds it: the fork Filament's summary is written in opens
    // with the same (AC5-4).
    // `chat`: which of its servers are the chat's own, which its record on disk leaves out (OV-D18). `fenced`: another
    // machine's agents' chat's, opened again with none of its upstream's servers (`givenAgain`); `ownAtDoor`: its
    // upstream's own were given at Filament's door with the chat's (s6 g-agy), and are given again only as a turn gives them.
    const chatNames = (turn.toolsAt?.mcp || []).map((m) => m.name).filter((n) => mcpServers.some((/** @type {any} */ s) => s.name === n));
    const ownAtDoor = (turn.toolsAt?.mcp || []).some((m) => m.own === true && chatNames.includes(m.name));
    // One opened again with its system prompt as it was (`keptPrompt`) keeps that.
    const keptAt = keptPrompt ? promptIn(conv.opened.sessionMeta) : null;
    const openedMeta = keptAt ? withPrompt(sessionMeta, keptAt.prompt, keptAt.at) : sessionMeta;
    // What it read of its tools as it opened, where its agent keeps them (`ready`): a new session's is what this turn
    // gives it; one opened again keeps what it first read, with the tools new since as they are now, and one whose first
    // read is not known stays so.
    const readFirst = reused ? firstRead(conv) : {};
    if (offeredNow && readNow && readFirst) conv.toolsRead = withAdded(readFirst, readNow.read);
    // Its own copy, frozen (sessions.js `SHARED`): the turn's servers and options are the turn's.
    if (offeredNow) conv.opened = ownedWhole({ mcpServers, sessionMeta: openedMeta, modelId: modelId ?? null, full: fullBridge === true, ...(proc.heldNames?.length ? { held: heldWants } : {}), can: sessionCan(proc), ...(chatNames.length ? { chat: chatNames } : {}), ...(ownAtDoor ? { ownAtDoor: true } : {}), ...(turn.toolsAt?.agentsChat === true ? { fenced: true } : {}) });
    // The line the session stands on (HarnessV4_Tasks A3): the one it was opened with, said then, or a later one that
    // asks the same window. A session that could not be opened again keeps the line it has.
    if (offeredNow && plan.lineWords) notes.push(plan.lineWords);
    if (offeredNow || sameWindow) {
      conv.line = plan.line;
      delete conv.windowTold;
    }
    noteToolset({ plan, conv, turn, offeredNow, memoryWanted, pendingMcp: this.pendingMcp, notes });

    // What the session has of Filament's context (AC4-1): an open just now gave it the graph's tool or not, and Claude's
    // system prompt the standing context whole. What changed since goes ahead of the prompt, and the session has it
    // once the prompt is taken.
    const sentPrompt = nextPrompt(conv, context, format, body, last);
    conv.given = sentPrompt.given;
    // The chat whose settings its answers go by, kept for when no turn of it runs (`#mcpAt` `privacyChain`, k15).
    if (turn.toolsAt?.chain) conv.toolsChain = String(turn.toolsAt.chain);
    if (offeredNow) {
      switchesTaken(conv, plan);
      conv.toolsReport = wantMcp && reportWanted;
      // Its split of its agent's budget for its servers' tools, as it opened with it (s6 g-agy): its list holds its share.
      conv.toolsSplit = wantMcp ? (plan.split ?? null) : null;
      // What its agent's own skills took of that budget as it opened (agent-skills.js): its split was weighed within the rest.
      conv.toolsReserve = wantMcp ? Number(plan.reserve) || 0 : 0;
      conv.toolsShape = plan.shape;
      // Its door to the chat's servers, as it opened with it (s6 g-door): Filament's server lists it, and its words stand.
      conv.toolsDoor = plan.door;
      conv.toolsOffNamed = plan.offNamed;
      conv.toolsMcp = mcpKey;
      conv.toolsDirs = dirsKey;
      // The chat's own servers the session holds now, by name, and those its conversation last went by (TS-04): a
      // session opened again with others, or one that begins from Filament's copy of the chat — after the one the chat
      // let go of above (`left`), too — is told at its next prompt (`mcpChangeNote` below). One resumed by its id holds
      // its own history, and one the chat never held before has none: each goes by what it opened with.
      conv.toolsMcpNames = chatNames;
      conv.mcpHeard ??= resumed ? chatNames : ((prior ?? left)?.mcpHeard ?? chatNames);
      // What of the chat's plugins its own program read as it opened, as the turn that opened it read them (`pluginsHeld`).
      conv.ownPlugins = turn.toolsAt?.ownPlugins ?? null;
      if (can.systemPrompt && !keptPrompt) openedWith(conv.given, opening);
    } else if (conv.opened && optionsOf(conv.opened.sessionMeta) === optionsOf(plan.sessionMeta) && (conv.toolsChecklist !== false) === !checklistOff && String(conv.toolsHandsOff || "") === plan.handsOff.join(",")) {
      // A session that holds the options, the checklist and Filament's file tools this turn gives it holds what the turn
      // names: a switch that moved none of them (its background shells, which Filament's agent tool keeps off already) is
      // named as it stands, said ahead of the prompt. One its agent could not open again keeps the names it opened with.
      conv.toolsOffNamed = plan.offNamed;
    }
    // What its agent's own program read of the instruction files (k5b): taken as it read them now, where it did — after
    // what the open gave its system prompt, which a change it reads again in the files leaves unsaid.
    ownRead(conv.given, context, offeredNow ? (reused ? "load" : "new") : null);
    readingFor(conv, context);
    // Its own Edit and Write as it was opened: off where it opened in native mode, until it is opened again.
    const has = givenTools({ graph: conv.toolsGraph === true, launch: !!conv.toolsLaunch, skills: conv.toolsSkills === true, ask: conv.toolsAsk === true, artifact: conv.toolsArtifacts === true, thread: conv.toolsThread === true, native: openedNative(conv.opened) });
    const standing = [...standingFor(context, has, ownHeld, conv.given), ...(context ? modeBlocks(sessionMode()) : []), ...(context ? toolsOffBlocks(conv.toolsOffNamed || []) : []), ...addedNamed(), ...(conv.mcpToken ? await doored(conv.toolsDoor, conv.mcpToken, this.#mcpAt(conv, conv.mcpToken, turn)) : [])];
    // The standing blocks as this prompt gives them: a cycle of the agent's own, which has no prompt, says what of them
    // steers it again from these after a compaction of its own (`#listenTurn`'s `again`).
    if (context) conv.standing = standing;
    // The chat's MCP servers changed since the conversation last went by them (TS-04): the loop's note, after the
    // person's words as the loop puts it, until a prompt that carries it goes out. Only a harness chat's session holds
    // the chat's servers, and only it is given Filament's context. Claude Code names their tools as the loop does.
    const mcpNote = context && conv.mcpHeard ? mcpChangeNote(conv.mcpHeard, conv.toolsMcpNames || [], [], agentKey(upstream) === "claude-code" ? LOOP_TOOLS_OF : () => "its tools") : null;
    const update = context ? contextUpdate(conv.given, standing) : null;
    const canHook = hooksHeld(conv.opened, hooksAt) && typeof turn.toolsAt?.hookAnswer === "function";
    const changes = memoryChanges(context, conv.given, standing, update, canHook);
    let prompt = promptFor(context, has, seeded, changes?.turn);
    if (canHook && context?.repoHook) {
      context.repoHook(prompt.filter(b => b.id === "repo").map(b => b.text).join("\n\n"));
      prompt = prompt.filter(b => b.id !== "repo");
    }
    const recall = [...(changes?.blocks || []), ...prompt, ...(mcpNote ? [{ id: MCP_CHANGE_BLOCK, text: mcpNote.text }] : [])];
    const commands = await this.#commandsFor({ proc, conv, upstream, words: sentPrompt.last.text, was: commandsWas, offeredNow, signal, notes, onEvent });
    let { promptText, userTurns, command, steered, skipped, carried: carriedHistory, held: heldIds } = composePrompt({
      acp,
      flat,
      history,
      last: sentPrompt.last,
      conv,
      reused,
      resumed,
      seeded,
      archSeed,
      notes,
      composed,
      context: context ? { update, prompt: recall } : null,
      commands,
      tried: earlierTriesOf(headers),
      seen: seenOf(headers),
      // A harness chat's history whole, for its seed and its catch-up (HarnessV4_Tasks A7).
      whole: compactionOf(headers) != null ? () => flattenMessages(format, body, { whole: true }).slice(0, history.length) : null,
      ownTurns,
    });
    // The agent's own command leaves the seed for the next prompt, with the rest the session is owed (the bug report's
    // L20).
    if (command) seeded = false;
    // A session Filament gives no context hears its Read-only mode ahead of the person's words (prompt.js `modeAhead`);
    // never ahead of the agent's own command, which goes as typed.
    const moded = command || context ? null : modeAhead(conv, sessionMode());
    if (moded) {
      promptText = `${moded.words}\n\n---\n${promptText}`;
      notes.push(`acp: ${moded.said ? "told the agent this chat runs Read-only, and that its refusals are no answer of the person's" : "told the agent this chat no longer runs Read-only"}`);
    }
    const given = givenRecord({ opened: offeredNow && can.systemPrompt && !keptPrompt ? opening : null, update: command ? null : update, recall: command ? [] : recall.filter((b) => !heldIds.includes(b.id)), held: command ? [] : heldIds });
    if (given && givenSays(given)) notes.push(givenNote("acp", given, can.systemPromptAt === "antigravity" ? "Antigravity's system prompt" : "Claude's system prompt"));

    // `bridge` is the mode actually in force for this turn, not the configured one — see `turn.bridgeEffective`.
    // `opensEnvelopes`: Filament's envelope tool reached the session (HarnessV4_Envelopes_Plan EN3) — without it another
    // agent's result comes whole (EN-D10). `ownTools`: the session holds Filament's MCP server at all, recall's tool among
    // its own, so the words after its compaction name recall's list only there (the owner's of 11-08).
    /** @type {TurnOut} */
    const out = {
      tools: [],
      stopReason: null,
      sessionId: conv.sessionId,
      reused,
      seeded,
      resumed,
      cwd,
      notes,
      structured,
      bridge: turn.bridgeEffective ?? null,
      steering: !!conv.steering,
      opensEnvelopes: has(ENVELOPES_TOOL),
      ownTools: !!conv.mcpToken,
      ...(given ? { given } : {}),
      ...pointOf(conv),
    };
    // Listeners are keyed by the session, and two chats can share one (each resumed it): the turn takes the session
    // once the one running on it has ended. The agent's requests on it, its cancel and its settings are this turn's
    // from then, never before (the bug report's H9 and L22); a stop while it waits ends it there.
    const releaseSession = await this.lockSession(conv.sessionId, signal);
    if (signal?.aborted) {
      releaseSession();
      out.stopReason = "cancelled";
      return out;
    }
    // From here on the agent may ask for the client's hands.
    this.takeSession(conv.sessionId, turn, onEvent);
    /**
     * Whether Filament cancels the turn (`cancel`), from its stop on (`onAbort`), before the agent hears it: a `cancelled`
     * end is then Filament's, never the agent's own.
     */
    let cancelSent = false;
    /** The agent is told to cancel the session's turn. */
    const cancel = () => {
      cancelSent = true;
      // The agent's cancel ends the commands its session runs on (the probe's `turn.bgCancel`): none will say its end.
      if (conv.held) {
        conv.held.calls.clear();
        this.#heldDone(conv);
      }
      try {
        proc.notify("session/cancel", { sessionId: conv.sessionId });
      } catch {}
    };
    /** The agent has ended the turn: a stop still reading the system's table has nothing left to cancel. */
    let ended = false;
    /**
     * The stop, and what the turn's commands had started when it came (`#startedAtStop`): what the agent's own shell
     * still runs of them once its cancel is answered is ended, or said (`#leftRunning`, HarnessV4_Tasks B13).
     * @type {{ seen: Promise<{ was: import("../left-running.js").Proc[] | null, alone: boolean } | null> } | null}
     */
    let stopped = null;
    /**
     * The turn's stop, however it comes: the request's signal, or the turn's own cancel (a hang-up of the request that
     * resumed it, a message that takes its place). The agent hears its cancel once the system's table is read: an
     * agent may end the shell it ran a command in and leave what the shell ran, which is nobody's child from then —
     * at once where no command of its own shell runs.
     */
    const onAbort = () => {
      cancelSent = true;
      stopped ||= { seen: this.#startedAtStop(proc, turn, out.tools) };
      return stopped.seen.then(() => void (ended || letGoOf || cancel()));
    };
    turn.cancel = onAbort;
    const profile = readProfile(proc.initResult, confirmedOf(upstream));
    /**
     * Whether the turn let go of the prompts it had out (`release`) and has sent none since: a stop then cancels
     * nothing, since a cancel would end the commands the agent runs on in its session (the probe's `turn.bgCancel`).
     */
    let letGoOf = false;
    // The person's words queued at the agent while it works (HarnessV3-FailurePoints §7.2), where it declares prompt
    // queueing and Filament reads its raw messages, whose echo of the words says it took them.
    // A prompt the adapter failed over calls left unanswered, though the agent had ended its turn, is answered as
    // ended (`open-end.js`, HarnessV4_Tasks B15).
    const openEnd = createOpenEnd({ notes, who: agentTitle(upstream) });
    /** One prompt of the turn's to its session: its answer, or a Force stop's end of the wait (`#orLetGo`). @param {any[]} prompt */
    /**
     * How many of the turn's own cycles' results had come as each answer came, by the answer: read as the answer is,
     * before what the agent said after it, in the same read, reaches the reader.
     * @type {WeakMap<object, number>}
     */
    const heardBy = new WeakMap();
    /**
     * How many of the turn's own prompts (`ask`) are out at the agent, each until its answer is read: room is made within
     * one alone, never in what the session said while none was (`#takeHeld`), nor in Claude's answer to a background
     * task after one was answered (`andFollowup`).
     */
    let ownOut = 0;
    /**
     * The let-go of each of the turn's prompts still out at the agent (`release`), where a prompt sent later takes a
     * held one over (`promptSteers`: agy, the probe's `turn.bgTakenOver`). Its program holds a prompt open past its
     * model's answer while a command it put in the background runs (`turn.bgHoldsPrompt`), and a cancel would end that
     * command (`turn.bgCancel`): the turn ends with the answer it has, the prompt left open behind it (`HeldPrompt`, `#letGoOf`).
     * @type {Set<() => void>}
     */
    const releasers = new Set();
    /** @param {any[]} prompt @param {boolean} [own]  one of the turn's own prompts */
    const prompted = (prompt, own = false) => {
      let open = own;
      if (own) ownOut++;
      // A prompt that goes out is the turn's again, and takes over one it let go of (the probe's `turn.bgTakenOver`):
      // that prompt's answer is this turn's to wait past, no turn of the agent's own ends on it.
      letGoOf = false;
      if (conv.held) conv.held.answer = null;
      const answered = () => {
        if (open) ownOut--;
        open = false;
      };
      const answer = proc
        .request("session/prompt", { sessionId: conv.sessionId, prompt }, 0, null, null, (a) => {
          answered();
          if (a && typeof a === "object") heardBy.set(a, reader.resultsHeard());
        })
        .catch((e) => {
          answered();
          return openEnd.answer(e);
        });
      return this.#orLetGo(profile.promptSteers ? this.#orReleased(answer, conv, releasers, answered) : answer, force, conv, upstream);
    };
    /**
     * The turn lets go of the prompts it has out at the agent, which only the agent's own background commands hold past
     * its answer (app/acp-turn.js `armBgIdle`, the owner's of 12-07: "it should be like any other agent like this claude
     * code where i don't have to press any button"): each is answered as ended (`end_turn`), and the turn goes on to its
     * end as after any; `why` is its record's. False where none was out.
     * @param {string} why
     */
    const release = (why) => {
      if (!releasers.size || cancelSent) return false;
      // The calls still running, with those an earlier turn let run on: what its own turn names as each ends (`#heldTask`).
      const held = this.#heldOf(conv);
      for (const t of out.tools) if (t.status !== "completed" && t.status !== "failed") held.calls.set(String(t.id), String(t.title || t.kind || ""));
      letGoOf = true;
      for (const free of [...releasers]) free();
      notes.push(`acp: ${why}`);
      return true;
    };
    const queued = queuesWords(profile) ? createQueued((text, images) => prompted(steerPrompt(text, images))) : null;
    /**
     * The prompts the person's words went in while the turn ran, where a prompt sent then takes the agent's turn over
     * (`promptSteers`, agy): answered in order, the last the turn's — null for one the agent refused —; `read` of them
     * answered so far; `running` the prompt the agent works under now; `one` the take-over under way, so they go one
     * at a time. `closed` once the turn takes no more: words sent then go as the next message.
     */
    const overtaken = !queued && !profile.steering && profile.promptSteers
      ? { sent: /** @type {Promise<any>[]} */ ([]), read: 0, closed: false, running: /** @type {Promise<any> | null} */ (null), one: /** @type {Promise<unknown>} */ (Promise.resolve()) }
      : null;
    /** Settles once: whether the turn's prompt went out (true), or the turn ended before it did (false). */
    let promptWent = /** @type {(out: boolean) => void} */ (() => {});
    const promptOut = new Promise((r) => (promptWent = r));
    /**
     * The person's words into the turn, and the pictures they carry, sent once its prompt is out; refused (not taken)
     * where it never went. `by`: whose they are, for the next step's prompt (next-step.js).
     * @template {(text: string, images?: import("./prompt.js").SteerImage[], by?: "person" | "filament") => Promise<any>} F @param {F} send @returns {F}
     */
    const afterPrompt = (send) =>
      /** @type {F} */ (async (/** @type {string} */ text, /** @type {import("./prompt.js").SteerImage[]} */ images = [], /** @type {"person" | "filament" | undefined} */ by = undefined) => ((await promptOut) ? send(text, images, by) : false));
    // The person's words at the agent's next step (AC-D6), where it takes none into its running turn but keeps what a
    // turn it cancels did: once a call ends with none still running, the turn is cancelled there and goes on with them.
    const next =
      !profile.steering && profile.cancelKeepsWork
        ? createNextStep({
            cancel,
            running: () => out.tools.some((t) => t.status !== "completed" && t.status !== "failed"),
          })
        : null;
    /** What the agent holds as it said it last in this session, 0 where it said nothing in it. */
    const heldNow = () => (conv.usedSeenIn === conv.sessionId ? Number(conv.usedSeen) || 0 : 0);
    /** The turn is stopped, by its signal or its own cancel (a hang-up, a message that takes its place). */
    const stopping = () => !!stopped || !!signal?.aborted;
    /** Room was made: the agent's first count after it says whether it got under the line. */
    let weighAfter = false;
    /** The agent compacted at the line in this turn, at a step Filament cut (`makeRoom`). */
    let roomMade = false;
    /** The session offers the agent's own `/compact`: read at each step, as its commands may come after it opened. */
    const offersCompact = () => (conv.commands || []).some((/** @type {any} */ c) => (typeof c === "string" ? c : c?.name) === "compact");
    /** One of the agent's own agents works beside its turn (`AGENT_WORK`): what a cancel does to it no probe has read. */
    const agentsAtWork = () => [...(this.#cycles.get(conv.sessionId)?.tasks?.values() || [])].some((/** @type {AgentTask} */ t) => AGENT_WORK.has(t.kind));
    // Room made at the chat's line as it stands (room-step.js, the owner's of 12-05): a chat's own turn (`lineNow`), on an
    // agent whose cancel keeps the turn's work and that says how its compaction went, where its session offers `/compact`.
    // Owed where what the agent holds reached the line and the line is under the point the session compacts at by itself,
    // or the session was handed no window, whose own point nobody knows (the lead's X14d: it takes one once its cache is
    // gone), while a prompt of the turn's is out (`promptAtWork`); never while words queued at the
    // agent wait for it to take them in (its cancel drops them from its queue), nor while one of its own agents works
    // beside the turn, nor once the person sent the plan the agent proposed back (its adapter ended the turn for it).
    const roomed = !!lineNow && profile.cancelKeepsWork && sessionCan(proc).reportsCompaction;
    /**
     * A prompt of the turn's is out at the agent: one of its own (`ownOut`), or one of words queued in it that the agent
     * took and has not answered, which the turn's work runs under once its adapter answered the prompt they joined (the
     * lead's X14c: chat 4wtlhhsi's turn 15) — where a cancel in that work is known to keep it (`queueCancelKeepsWork`).
     */
    const promptAtWork = () => ownOut > 0 || (profile.queueCancelKeepsWork && !!queued?.running());
    /**
     * Words queued at the agent stand in the way of a cut: those it has not taken in, where a cancel in the work queued
     * words run under keeps it; else any whose cycle has not ended (a cancel would answer their prompts cancelled, which
     * no probe read for that version).
     */
    const queuedWait = () => (profile.queueCancelKeepsWork ? !!queued?.untaken() : !!queued?.waiting());
    /** The reasons room was owed at a step and not made, each said once in the turn (`roomUnmade`). @type {Set<keyof typeof ROOM_UNMADE>} */
    const unmadeSaid = new Set();
    /**
     * Room owed at a step and not made there: said once for each reason in the turn, in its notes and on its page (a
     * `room-unmade` event, app/agent-run.js), with what the agent holds and the line, so a turn past the line never runs
     * on in silence (the owner's turn 15 in chat 4wtlhhsi).
     * @param {number} held @param {number} line @param {keyof typeof ROOM_UNMADE} why
     */
    const roomUnmade = (held, line, why) => {
      if (unmadeSaid.has(why)) return;
      unmadeSaid.add(why);
      notes.push(`acp: ${agentTitle(upstream)}'s context reached the chat's compaction line (${line.toLocaleString("en-US")} tokens) in its turn, holding ${held.toLocaleString("en-US")}, and no room was made at its step: ${ROOM_UNMADE[why]}. Filament tries again at its next step`);
      onEvent({ type: "room-unmade", held, line, why });
    };
    // A change of the chat's model or effort the person said step to while the turn runs (`follow`, the owner's of 12-05:
    // "i should be able to switch models and efforts in a running turn"), on an agent whose cancel keeps the turn's work,
    // as its program declared (core/catalogues.js `agentFollowsInTurn`, which the switch's card reads too): followed at
    // the same step, under the same guards, and set on the session before the turn goes on (`followSwitch`).
    const follows = !!follow && agentFollowsInTurn(upstream, profile).length > 0;
    const room =
      roomed || follows
        ? createRoomStep({
            cancel,
            roomed,
            waits: () => follows && (follow?.waits?.() ?? true),
            running: () => out.tools.some((t) => t.status !== "completed" && t.status !== "failed"),
            due: () => {
              if (!roomed) return false;
              let line = null;
              try {
                line = lineNow?.() ?? null;
              } catch {}
              const held = heldNow();
              if (!line || line <= 0 || !held || stopping() || turn.planBack) return false;
              const out = promptAtWork();
              if (out && weighAfter) {
                weighAfter = false;
                if (roomTooLittle(held, line)) return false;
              }
              const at = pointOf(conv).point?.at ?? null;
              if (!(held >= line && (at == null || at > line))) return false;
              /** @type {keyof typeof ROOM_UNMADE | null} */
              const why = !out ? "own-cycle" : queuedWait() ? "words" : agentsAtWork() ? "agents" : !offersCompact() ? "no-compact" : null;
              if (why) roomUnmade(held, line, why);
              return !why;
            },
            follow: () => follows && promptAtWork() && !stopping() && !turn.planBack && !queuedWait() && !agentsAtWork() && !!followAsk(),
          })
        : null;
    /** What the turn runs on: the model and effort its prompts were sent with, and a change of them it followed since. */
    let runOn = { modelId: modelId ?? null, effort: effort ?? null };
    /** What the session was set to last: what the turn runs on, or a change it is being set on (`followSwitch`). */
    let setOn = runOn;
    /** The session's own level of effort, which a change back to the model's default sets it to: none where it names none. */
    const ownLevel = () => (conv.effortOptions || []).find((/** @type {string} */ e) => String(e).toLowerCase() === "default") ?? null;
    /**
     * The change of the chat's model or effort waiting for the agent's next step (`follow`), where the session takes it:
     * another model by a name no session is set to (`default`: configure.js `setsModel`), one the agent takes only as
     * its process starts (`modelSelection` "arg", its session offering no model option), or runs in a process of its own
     * (Claude Code's that its variable names, `#customModel`), and a change back to the model's default level where the
     * session names no such level to set, are said it cannot (`follow.cannot`): its next turn runs on them. Null where
     * none waits.
     * @returns {import("../turn-bridge.js").FollowAsk | null}
     */
    const followAsk = () => {
      const ask = follow?.asked() ?? null;
      if (!ask) return null;
      const who = agentTitle(upstream);
      const own = (/** @type {string | null} */ m) => this.#customModel(upstream, m, proc.key);
      const why =
        ask.modelId === setOn.modelId
          ? null
          : !setsModel(conv, ask.modelId)
            ? `${who} sets no model by the name ${ask.modelId} inside its session, so its next turn runs on it`
            : own(ask.modelId) !== own(setOn.modelId)
              ? `${who} runs ${ask.modelId} in a process of its own, so its next turn runs on it`
              : !conv.modelConfig && modelSelection(acp) !== "session"
                ? `${who} takes its model as its process starts, so its next turn runs on ${ask.modelId}`
                : null;
      const level = !why && ask.effort == null && setOn.effort != null && !ownLevel() ? `${who}'s session names no default level to go back to inside the turn` : null;
      if (!why && !level) return ask;
      follow?.cannot(ask.id, /** @type {string} */ (why || level));
      return null;
    };
    /**
     * Room was made and what the agent holds after it leaves too little under the line (room-step.js `ROOM_LEFT`): it
     * is the last made in this turn, as another would come after little work, or land past the line at once.
     * @param {number} held @param {number} line @returns {boolean}  whether it was the last
     */
    const roomTooLittle = (held, line) => {
      if (held < line * ROOM_LEFT) return false;
      room?.stop();
      const holds = held.toLocaleString("en-US");
      const of = `${line.toLocaleString("en-US")}-token line`;
      notes.push(
        held >= line
          ? `acp: ${agentTitle(upstream)} compacted at the chat's compaction line and still holds ${holds} tokens, past the ${of}: no more room is made in this turn, and Filament checks the line again before the next message`
          : `acp: ${agentTitle(upstream)} compacted at the chat's compaction line and holds ${holds} tokens after it, half the ${of} or more: another compaction would come after little work, so no more room is made in this turn, and Filament checks the line again before the next message`,
      );
      return true;
    };
    /**
     * The turn's point says whether Filament makes room at the line as it stands, at the agent's next step: from the
     * turn's start where it may, and at its end as the session's commands said by then.
     * @param {boolean} step
     */
    const pointSteps = (step) => {
      // A session handed no window has no point of its own (the lead's X14d): Filament's step is all its point says.
      const { step: _was, ...point } = out.point || { at: null, line: null };
      if (point.at == null && !step) delete out.point;
      else out.point = step ? { ...point, step: true } : point;
    };
    if (roomed) pointSteps(true);
    /**
     * Words into the turn wait while room is made at the chat's line, from the turn's cancel until it goes on (room-step.js
     * `idle`): a prompt queued then would run ahead of the turn's own, and words into it would meet none. Where a stop
     * came meanwhile they are handed back, to go as the next message.
     * @template {(text: string, images?: import("./prompt.js").SteerImage[], by?: "person" | "filament") => Promise<any>} F @param {F} send @returns {F}
     */
    const afterRoom = (send) =>
      /** @type {F} */ (async (/** @type {string} */ text, /** @type {import("./prompt.js").SteerImage[]} */ images = [], /** @type {"person" | "filament" | undefined} */ by = undefined) => {
        if (room) {
          await room.idle();
          if (stopping()) return false;
        }
        return send(text, images, by);
      });
    /** A switch prompt that has gone out, until its first output or successful answer.
     * @type {import("../turn-bridge.js").FollowNotes | null} */
    let carriedNotes = null;
    const heardSwitch = () => {
      const batch = carriedNotes;
      carriedNotes = null;
      if (!batch) return;
      for (const m of batch.sent) if (m.by === "person") tookWithin(conv, userTurns, m.text, !!batch.images.length);
      batch.heard();
    };
    const nextReply = next ? next.watch(onEvent) : onEvent;
    const toReply = room ? room.watch(nextReply) : nextReply;
    let answered = false;
    /** @param {any} ev */
    const heard = (ev) => {
      if (ev?.type === "text" || ev?.type === "thought" || ev?.type === "tool") {
        answered = true;
        if (carriedNotes) heardSwitch();
      }
      openEnd.heard(ev);
      // Words queued at the agent that its echo says it took: said before the echo goes on, so the run reads them
      // where it took them.
      const took = ev?.type === "raw" ? queued?.heard(ev.message) : null;
      if (took) toReply({ type: "taken", ...took });
      return toReply(ev);
    };
    const reader = readerFor(proc, { out, conv, turn, onEvent: heard, notes, keepRaw: rawKept(acp), carried: (m) => !!queued?.carries(m), waitsOn: () => this.#asking.has(conv.sessionId) });
    this.#listeners.set(conv.sessionId, reader);
    /** The answers of the turn's prompts, as they come. @type {any[]} */
    const results = [];
    /** How many of the turn's cycle results had come by the newest answer `results` holds: those after it no answer reports. */
    let resultsAt = 0;
    /**
     * How many of those came with what the session held, read first (`#takeHeld`): cycles the agent began by itself,
     * which no answer reports, their results every call's.
     */
    let heldAt = 0;
    /** How many results had come as `a` came (`heardBy`), else by now. @param {any} a */
    const heardAt = (a) => (a && typeof a === "object" && heardBy.has(a) ? /** @type {number} */ (heardBy.get(a)) : reader.resultsHeard());
    /** The answers of the words queued at the agent are among `results`: what the cycles that took them in spent with them. */
    let queuedIn = false;
    signal?.addEventListener("abort", onAbort, { once: true });
    const onUnhandled = (method) => {
      notes.push(`acp: agent requested unsupported method ${method} (answered "not supported")`);
      onEvent({ type: "unhandled", method });
    };
    proc.on("unhandled", onUnhandled);
    const att = extractAttachments(
      format,
      sentPrompt.body,
      proc.initResult?.agentCapabilities?.promptCapabilities || {},
    );
    appendNotes(notes, structured, att);
    if (att.inlineText) promptText += att.inlineText;
    // The plan's usage, read while the turn runs (HarnessV4_Tasks A4).
    const usageOver = this.#usageWhile(upstream);
    try {
      // A stop that ended a switch's wait ends the turn below, as a stop while the session was readied does.
      const applied = await applySessionSettings({ proc, conv, acp, modelId, typed: upstream.models || [], keyed: this.#keyedOf(upstream.id).names, effort, mode, modeOverride, asks: !!turn.permits, notes, structured, signal, step: (s) => onEvent({ type: "step", ...s }), facts: out }).catch((e) => {
        if (!signal?.aborted) throw e;
      });
      if ((reserved || beforePrompt) && !signal?.aborted) {
        const missed = applied?.missed.model || applied?.missed.effort;
        if (beforePrompt && missed)
          throw Object.assign(new Error(`The agent could not confirm the selected model and effort on this account (${missed}).`), { code: "ACCOUNT_CHANGED" });
        if (missed) throw new Error(`The waiting messages were not sent. The agent did not accept the selection (${missed}).`);
        if (reserved?.pictures && sentPrompt.pictures !== false && !att.blocks.some((b) => b.type === "image")) throw new Error("The waiting messages were not sent. This agent cannot accept their pictures.");
      }
      // The model the session is on as the agent says it, before any reply: what its answer to the set named, or the
      // one its last turn was answered by.
      out.agentModel = answeringModel(null, out, conv);
      // A stop or a hang-up while the session was being readied: the prompt never goes out (an agent forgets a cancel
      // that comes before its prompt).
      if (signal?.aborted) {
        out.stopReason = "cancelled";
        return out;
      }
      // The turn's run starts here (HarnessV3-ACP AC1-1): the session is up, a stop reaches it, and nothing the agent
      // says of this prompt has come yet. Its facts go with it, as they stand: a turn that fails keeps them (AC2-5).
      turn.rawMessages = profile.rawMessages;
      // The person's words into the running turn: queued at the agent (`queued`), as Claude Code takes what is typed
      // while it works — at its next step, or as its next prompt when the turn ends first (HarnessV3-FailurePoints
      // §7.2). Where the agent declares live steering (Claude's adapter) the words can interrupt it instead (FP-D8),
      // and where it declares no queueing that is how they go (AC3-1): a turn that has just ended hands them back
      // (`promptRequired`) instead of starting one of its own, which Filament would never see, and they go as the next
      // message. Else at its next step, where it keeps a cancelled turn. What it takes, the session has (`countTaken`):
      // the next prompt counts it as seen where the chat's history holds it, so it is never handed back as missed.
      // The agent's own command is held for the turn's end (`ownCommands`, the session's word, with or without a way in).
      // The words go after the turn's prompt (`afterPrompt`): the way in is handed over as the session opens, and the
      // prompt waits for the folder's snapshot — words sent first would reach the agent ahead of it, Claude running them
      // as its first prompt. A turn that ends before its prompt went out hands them back: they go as the next message.
      // Pictures go with the words where the agent declares image prompts (HarnessV4_Tasks C22): in the same prompt,
      // queued or interrupting. At its next step they never go — those words wait in Filament, as text.
      const interrupt = profile.steering
        ? // No clock, and a stop does not end the wait: the words went, and whether the agent took them is its answer
          // (HarnessV3-FailurePoints §4 B).
          countTaken(conv, userTurns, afterPrompt(afterRoom(async (text, images = []) => {
            // Unread until the agent's echo of them: no room is made meanwhile, as its cancel would drop them.
            const unsent = room?.steered(text, images.length);
            try {
              const r = await proc.request("_session/steering", { sessionId: conv.sessionId, prompt: steerPrompt(text, images), _meta: { steering: { idleBehavior: "promptRequired" } } });
              if (r?.outcome !== "injected") unsent?.();
              return r?.outcome === "injected";
            } catch (e) {
              unsent?.();
              throw e;
            }
          })))
        : null;
      // Where a prompt sent while the turn runs takes it over (agy, read live on 1.5.14: the running prompt is answered at
      // once and its work goes on under the new one), the words go as a prompt of their own — never while the agent
      // waits on a question of its session's, which agy refuses, its session stalling: they wait for its answer.
      /**
       * The words as a prompt that takes the turn over: agy takes them by answering the prompt it worked under at once,
       * and refuses them, failing the new prompt first, where a question of its own came before them — the words go
       * again once it is answered. Refused with no question of its own come since they went (`ASK_COMES_MS`), they were
       * refused for something else: not sent again, they go as the next message. → whether it took them; false once the
       * turn takes no more.
       * @param {string} text @param {import("./prompt.js").SteerImage[]} images @returns {Promise<boolean>}
       */
      const overtake = async (text, images) => {
        if (!overtaken) return false;
        for (;;) {
          // The words go as a call starts, and agy asks before one a moment after it announced it: they wait a beat for
          // its question, then for its answer.
          await this.#unasked(conv.sessionId, { settleMs: ASK_SETTLE_MS, signal });
          const was = overtaken.running;
          if (overtaken.closed || signal?.aborted || !was) return false;
          let ran = false;
          was.then(() => (ran = true), () => (ran = true));
          // A prompt written to the agent, as the turn's first is: what that one's hooks said came for it no more
          // (app/acp-turn.js `endHookCame`), and what it carries has yet to reach it.
          onEvent({ type: "step", step: "sent" });
          turn.keptLast = null;
          const asks = this.#asksFrom(conv.sessionId);
          try {
            const answer = prompted(steerPrompt(text, images)).then(
              (a) => a,
              (e) => {
                if (ran) throw e;
                return null;
              },
            );
            // Read in order below; one the turn let go of is no failure of its own.
            answer.catch(() => {});
            overtaken.sent.push(answer);
            overtaken.running = answer;
            if (await Promise.race([was.then(() => true, () => true), answer.then((a) => a !== null, () => true)])) return true;
            overtaken.running = was;
            if (!(await asks.comes(ASK_COMES_MS, signal))) return false;
          } finally {
            asks.stop();
          }
        }
      };
      const takeOver = overtaken
        ? countTaken(conv, userTurns, afterPrompt(afterRoom((text, images = []) => {
            const took = overtaken.one.then(() => overtake(text, images));
            overtaken.one = took.catch(() => {});
            return took;
          })))
        : null;
      const pictures = proc.initResult?.agentCapabilities?.promptCapabilities?.image === true ? { images: true } : {};
      const held = this.#hooksHeldBy(conv, turn, { hooksOut: !!plan.hooksOut, hooksAt, at: userTurns });
      turn.turnHooks = held.agy;
      // A fork of the session weighs the person's note while the agent works on (k16), where its agent forks a session and
      // lets go of one (a delete or a close: no fork stays open in it), the session reads with the agent's own tools —
      // Filament's hands answer its running turn alone, and the client's tools are the turn's —, and Filament's hooks reach
      // it: the one before a call keeps the fork to reading, the one as its turn would end holds it for the verdict.
      const ways = readProfile(proc.initResult).sessions;
      const forks = held.claude.pre && held.claude.stop && !!ways.fork && !!(ways.delete || ways.close) && conv.mcpNative !== true && conv.steering !== true && turn.bridge !== "full" && turn.bridge !== "native";
      // A change of the chat's model or effort is followed at the agent's next step, within this run (`follows`).
      const hooked = {
        ...held.steer,
        ...(forks ? { fork: { can: () => this.#forkable(turn), weigh: (/** @type {string} */ prompt, /** @type {AbortSignal} */ signal) => this.#weighFork(turn, upstream, prompt, signal) } } : {}),
        ...(follows ? { follows: /** @type {const} */ ("step") } : {}),
        ...(profile.promptSteers ? { release } : {}),
        // What of its standing context steers it, said again right after its own compaction took it (context.js).
        ...(context ? { again: () => steeringAgain(conv.given, standing, update) } : {}),
      };
      // Words that take the turn over go as a prompt of their own, which agy's model reads as the person's: Filament's
      // own go at the end of its next tool answer instead (`prompts`, checkpoint.js "tool-answer"). An agent with no way
      // into its running turn takes none (`none`): what comes while it works rides that tail all the same, the person's
      // relayed as theirs (acp-turn.js `deliver`).
      /** @type {import("../turn-bridge.js").Steer} */
      const steer = queued
        ? { at: "queued", send: countTaken(conv, userTurns, afterPrompt(afterRoom(queued.send))), ...(interrupt ? { interrupt } : {}), ...pictures, ...hooked }
        : interrupt
          ? { at: "live", send: interrupt, ...pictures, ...hooked }
          : takeOver
            ? { at: "live", send: takeOver, prompts: true, ...pictures, ...hooked }
            : next
            ? { at: "next", send: countTaken(conv, userTurns, afterPrompt(afterRoom((text, _images, by) => next.send(text, by)))), ...hooked }
            : { at: "none", send: noWayIn, ...hooked };
      // Who the agent runs as and its plan's windows, as they stand now and again at the end (AC3-6).
      out.account = this.#accountRecord(upstream.id);
      // The reader notes where the working tree stands before the agent hears the prompt; a stop meanwhile ends here.
      await onEvent({ type: "session", sessionId: conv.sessionId, cwd, rawMessages: turn.rawMessages, facts: out, steer, ownCommands: ownCommands(conv) });
      if (signal?.aborted) {
        out.stopReason = "cancelled";
        return out;
      }
      // What the session said while no turn read it comes first: a cycle the agent began by itself (AC3-9), the end of a
      // call a turn let go of among it, which no turn of its own names now.
      this.#takeHeld(conv.sessionId, reader, turn);
      if (conv.held) {
        conv.held.ended = [];
        this.#heldDone(conv);
      }
      heldAt = resultsAt = reader.resultsHeard();
      // A prompt's whole answer: the prompt's, then Claude's answer to a background task that ended while it ran. A
      // stop that cuts that answer stops the turn.
      // The answer's wait has no clock: Claude's process ending ends it, as it fails the prompt.
      /** When the turn's wait for Claude's own tasks ends, from its first: one bound, whichever answer waits. */
      const tasksBound = { until: /** @type {number | null} */ (null) };
      /** @param {any} r  the prompt's answer @param {{ closed?: boolean }} [o]  `closed`: no words go into the turn now */
      const andFollowup = async (r, { closed = false } = {}) => {
        reader.flush();
        const exit = proc.ending("the turn");
        let how;
        try {
          how = await Promise.race([reader.followup(signal), exit.gone]);
          // A sub-agent's turn (`tasksHeldMs`) owes what Claude left running past its answer: no chat shows a cycle of its
          // own (`#tasksOwed`).
          if (how !== "stopped" && tasksHeldMs > 0) how = (await this.#tasksOwed(conv.sessionId, reader, { signal, heldMs: tasksHeldMs, bound: tasksBound, closed, gone: exit.gone, notes, onEvent })) ?? how;
        } finally {
          exit.unhook();
        }
        if (how === "stopped") {
          const stopped = { ...r, stopReason: "cancelled" };
          if (heardBy.has(r)) heardBy.set(stopped, /** @type {number} */ (heardBy.get(r)));
          return stopped;
        }
        if (how === "idle")
          notes.push(`acp: Claude went idle without answering a background task that ended during the turn; the turn ended without its answer${chain && this.onOwnCycle ? ", which comes as a turn of its own when Claude gives it" : ""}`);
        return r;
      };
      /**
       * A prompt of the turn's own: the calls kept before it ended no turn of its (`keptLast`).
       * @param {any[]} prompt
       */
      const ask = (prompt) => {
        turn.keptLast = null;
        const answer = prompted(prompt, true);
        if (forks && profile.rawMessages && turn.convKey && turn.sessionPurpose === "chat")
          onEvent({ type: "side-fork", ask: this.#sideFork(turn.convKey, conv, proc, upstream) });
        return answer.then(andFollowup);
      };
      /**
       * Room made at the chat's line, the turn cancelled for it (room-step.js): the agent's own `/compact` in the same
       * session, its answer among the turn's. → Filament's word the turn goes on with (core/relay-words.js `roomWords`),
       * which says why where it made none, the agent's refusal of the request among the reasons; null where a stop came
       * meanwhile, which ends the turn. A Force stop's end of the wait, or the agent's process gone, fails the turn as a
       * prompt's failure does.
       * @returns {Promise<string | null>}
       */
      const makeRoom = async () => {
        if (!room) return null;
        let line = null;
        try {
          line = lineNow?.() ?? null;
        } catch {}
        const before = heldNow();
        let answer = null;
        let refused = "";
        try {
          answer = await ask([{ type: "text", text: "/compact" }]);
        } catch (e) {
          if (/** @type {any} */ (e)?.letGo || proc.exited) throw e;
          refused = String(/** @type {any} */ (e)?.message || "") || "its /compact was refused";
        }
        if (answer) {
          results.push(answer);
          resultsAt = heardAt(answer);
        }
        if (stopping()) return null;
        const said = room.made();
        const who = agentTitle(upstream);
        if (said?.state !== "completed") {
          const why = said?.state === "failed" ? String(said.error || "its compaction failed") : refused || (answer?.stopReason === "cancelled" ? "it was cancelled" : "its /compact ended without a compaction");
          room.stop();
          notes.push(`acp: ${who}'s context reached the chat's compaction line in its turn, and the compaction Filament paused it for did not happen (${why}): it went on as it was, and Filament checks the line again before the next message`);
          return roomWords(why);
        }
        roomMade = true;
        const after = Number(said.tokensAfter) > 0 ? Number(said.tokensAfter) : Number(said.held) > 0 ? Number(said.held) : 0;
        const from = Number(said.tokensBefore) > 0 ? Number(said.tokensBefore) : before;
        notes.push(`acp: ${who}'s context reached the chat's compaction line${line ? ` (${line.toLocaleString("en-US")} tokens)` : ""} in its turn: Filament paused it once a call ended, had it compact${from && after ? ` (${from.toLocaleString("en-US")} → ${after.toLocaleString("en-US")} tokens)` : ""}, and it went on`);
        // Whether it left enough room under the line: its figures say so, else its first count after it does (`weighAfter`).
        if (after && line) roomTooLittle(after, line);
        else if (!after) weighAfter = true;
        return roomWords();
      };
      /**
       * The session set on `side` as a turn's start sets its model and effort (configure.js), what the agent answered said
       * in the turn's notes as there; a change back to the model's default level sets the session's own (`ownLevel`). Its
       * mode stays as the turn made it (`modeAsIs`): the agent's own move into its plan, or the mode its plan was accepted in.
       * → why the session is not on what of `side` moved from what it was set to last, where it is not (the agent refused
       * it, offers none such, or answered with another: configure.js `missed`); null where it is. Another model moves its
       * level with it: the level is set on the new model too, so one the new model does not take is not taken, even where
       * the chat's effort stayed as it was. A new model with no level setting at all (configure.js `levelless`) takes no
       * level, so none is any part of a move to it: its next turn would run on it the same, the level said not applied.
       * @param {{ modelId: string | null, effort: string | null }} side @returns {Promise<string | null>}
       */
      const setSession = async (side) => {
        const from = setOn;
        const level = side.effort ?? (from.effort != null ? ownLevel() : null);
        const done = await applySessionSettings({ proc, conv, acp, modelId: side.modelId, typed: upstream.models || [], keyed: this.#keyedOf(upstream.id).names, effort: level, mode: null, modeOverride: null, modeAsIs: true, notes, structured, signal, step: (s) => onEvent({ type: "step", ...s }), facts: out }).catch((e) => {
          if (!signal?.aborted) throw e;
          return null;
        });
        setOn = { modelId: side.modelId, effort: side.effort };
        out.agentModel = answeringModel(null, out, conv);
        const modelMoved = side.modelId !== from.modelId;
        const levelMissed = modelMoved && done?.levelless ? null : done?.missed.effort;
        return (modelMoved && (done?.missed.model || levelMissed)) || (side.effort !== from.effort && levelMissed) || null;
      };
      /**
       * A change of the chat's model or effort the turn was cancelled to follow (room-step.js `moved`): the session is set
       * on it as it stands, and again as it stands once the agent answered, as the person may change it meanwhile; once it
       * runs on the change last asked, the change is the turn's (`follow.took`, in the same step as that ask). One the
       * session did not take is said it cannot, with why. One not taken leaves the session as it stood at the step, set
       * back by the agent's own values for it (configure.js `restoreSession`), the agent told the change was not made. A
       * session the agent did not set back stands on neither the change nor what the turn ran on: the turn ends there,
       * saying so, as nobody chose what it would go on with, and the chat's next turn sets the session as the chat stands.
       * → Filament's word the turn goes on with; null where a stop came meanwhile, which ends the turn.
       * @returns {Promise<string | null>}
       */
      const followSwitch = async () => {
        const was = sessionAsIs(conv);
        let asked = followAsk();
        while (asked && (asked.modelId !== setOn.modelId || asked.effort !== setOn.effort)) {
          const missed = await setSession(asked);
          if (stopping()) return null;
          if (missed) {
            follow?.cannot(asked.id, `${agentTitle(upstream)}'s session did not take it inside the turn, as ${missed}: its next turn starts on it`);
            asked = null;
            break;
          }
          asked = followAsk();
        }
        const took = asked ? (follow?.took(asked.id) ?? null) : null;
        if (took && asked) {
          carriedNotes = follow?.notes?.(asked.id, proc.initResult?.agentCapabilities?.promptCapabilities?.image === true) ?? null;
          runOn = setOn;
          return took;
        }
        if (setOn !== runOn) {
          const whole = await restoreSession({ proc, conv, was, notes, signal }).catch((e) => {
            if (!signal?.aborted) throw e;
            return true;
          });
          if (stopping()) return null;
          if (!whole) {
            out.agentModel = answeringModel(null, out, conv);
            throw new Error(`${agentTitle(upstream)}'s session did not take a change of the chat's model or effort inside the turn, and was not set back to what the turn ran on (${[runOn.modelId, runOn.effort].filter(Boolean).join(", ")}): the turn ends here, and the chat's next turn sets the session on its model as it stands`);
          }
          setOn = runOn;
          out.agentModel = answeringModel(null, out, conv);
        }
        return SWITCH_GONE;
      };
      // The session has what the prompt carries once it goes out: a turn stopped before this told it nothing, and the
      // next tells it again (the bug report's L21).
      if (refreshAccount) await refreshAccount(carriedHistory);
      beforePrompt?.(this.#accountRecord(upstream.id));
      told(conv, { userTurns, command, skipped });
      if (mcpNote && !command) {
        conv.mcpHeard = conv.toolsMcpNames || [];
        notes.push(`acp: told ${agentTitle(upstream)} the chat's MCP servers changed since its last turn (${[mcpNote.gone.length ? `gone: ${mcpNote.gone.join(", ")}` : "", mcpNote.added.length ? `new: ${mcpNote.added.join(", ")}` : ""].filter(Boolean).join("; ")})`);
      }
      const first = ask([{ type: "text", text: promptText }, ...att.blocks]);
      if (overtaken) overtaken.running = first;
      promptWent(true);
      if (!command) changes?.sent();
      // The prompt is out: the turn says so until the agent's first word (HarnessV3-FailurePoints §5.1 item 2).
      onEvent({ type: "step", step: "sent" });
      const answer = await first;
      results.push(answer);
      resultsAt = heardAt(answer);
      // A turn cancelled at its next step goes on there, as its next prompt: with the words waiting for it (AC-D6), each
      // one sent by then, in its order, under whose it is; where it was cancelled to make room at the chat's line
      // (room-step.js), once the agent compacted, with Filament's word of it ahead of them; and where it was cancelled to
      // follow a change of the chat's model or effort, once its session runs on it, with Filament's word of that.
      // A stop, however it came, ends it there; so does the person sending back the plan the agent proposed, which its
      // adapter answers as a cancel.
      const goOn = async () => {
        while ((next || room) && results.at(-1)?.stopReason === "cancelled" && !stopping() && !turn.planBack) {
          const made = room?.take() ? await makeRoom() : null;
          if (stopping()) break;
          const moved = room?.moved() ? await followSwitch() : null;
          if (stopping()) break;
          const words = next?.take() ?? null;
          if (made == null && moved == null && words == null) break;
          const filaments = [made, moved].flatMap((text) => (text != null ? [{ text, by: /** @type {const} */ ("filament") }] : []));
          const batch = /** @type {import("../turn-bridge.js").FollowNotes | null} */ (carriedNotes);
          const carried = ask(steerPrompt(carryOnPrompt([...filaments, ...(words || []), ...(batch?.sent || [])]), batch?.images));
          // The turn goes on: words held while the step was cut go into it now.
          room?.went();
          const answer = await carried;
          if (answer?.stopReason !== "cancelled") heardSwitch();
          else carriedNotes = null;
          results.push(answer);
          resultsAt = heardAt(answer);
        }
      };
      await goOn();
      // The work words queued in the turn run under, once the agent took them (`promptAtWork`): a step of it cut for room or
      // a switch answers their prompt cancelled, and the turn goes on from there as from its own prompt, that answer the
      // turn's (`cutAnswer`) — after the answers of words queued before them, which came first — until every prompt it
      // queued is answered with none such.
      if (room && queued && profile.queueCancelKeepsWork)
        while (!stopping() && !turn.planBack) {
          const cut = await queued.cutAnswer(() => room.pending());
          if (!cut) break;
          results.push(...cut.before, cut.answer);
          resultsAt = heardAt(cut.answer);
          if (stopping()) break;
          await goOn();
        }
      // Only a prompt of the loops above goes on after a cancel: no step is cut past them, and words held for a cancel the
      // agent's own end came before go now.
      room?.end();
      room?.went();
      /** Filament's words the turn went on with already: each carries it on once, whichever call they refused. @type {Set<string>} */
      const carriedPast = new Set();
      let carriedOn = 0;
      for (;;) {
        // The prompts the person's words took the turn over with: it goes on until the last is answered.
        while (overtaken && overtaken.read < overtaken.sent.length) {
          const taken = await overtaken.sent[overtaken.read++];
          if (taken === null) continue;
          const r = await andFollowup(taken);
          results.push(r);
          resultsAt = heardAt(r);
        }
        // A turn that ended with calls Filament refused at its ask, its model told nothing of Filament's words for them —
        // there, where its own program ends its turn at such a call (`refusalEndsTurn`), else as it would end, past
        // them — goes on with them as its next prompt (`refusedPrompt`), as the loop's model reads them in each call's
        // result (TL-17) — a prompt the person's words can take over too. Each
        // reason once a turn, whichever call it refused: a model that asks again for what it was told no to ends there,
        // as its own words for the refusal say it may; and REFUSALS_CARRIED prompts at most, for reasons that differ at
        // each call (a person's hook that names the call).
        // Each is told whether its words reached the model (`heard`): those carried already did; those the turn ends
        // with never do — an objection among them stays the person's, to go as their next message.
        const untold = turn.untold.splice(0);
        for (const r of untold) if (carriedPast.has(r.text)) r.heard?.(true);
        const refused = untold.filter((r) => !carriedPast.has(r.text));
        const unheard = () => {
          for (const r of refused) r.heard?.(false);
        };
        // A program that ends its turn at such a call as ACP's `cancelled` (`refusalCancels`: Grok Build's, probed offline
        // on 1.0.96): an end of its own, which no cancel of Filament's asked for, goes on as one it ended well does.
        const { refusalEndsTurn: ended, refusalCancels } = profile;
        /** Whether a `cancelled` end is such an end of its own, at a call kept since its prompt: no cancel or stop asked for it. */
        const ownCancel = () => refusalCancels && !!turn.keptLast && !cancelSent && !signal?.aborted && !turn.planBack;
        const last = results.at(-1)?.stopReason;
        if (!refused.length || !(last === "end_turn" || (last === "cancelled" && ownCancel())) || signal?.aborted) {
          unheard();
          break;
        }
        if (carriedOn >= REFUSALS_CARRIED) {
          notes.push(`acp: ${agentTitle(upstream)}'s turn ended with a call kept from running after ${REFUSALS_CARRIED} prompts that carried it on past others: it ends there`);
          unheard();
          break;
        }
        carriedOn++;
        for (const r of refused) carriedPast.add(r.text);
        notes.push(`acp: ${agentTitle(upstream)}'s turn ended ${ended ? "at" : "past"} ${refused.length === 1 ? "a call" : `${refused.length} calls`} kept from running, its model told none of Filament's words for ${refused.length === 1 ? "it" : "them"}: the turn went on with them`);
        const carried = ask([{ type: "text", text: refusedPrompt(refused, { ended }) }]);
        // A prompt the person stopped as it went may have reached nothing: what it carried is not heard. One its program
        // ended at another call kept from running (`ownCancel`) reached its model, which went on to that call.
        void carried.then(
          (/** @type {any} */ r) => refused.forEach((x) => x.heard?.(r?.stopReason !== "cancelled" || ownCancel())),
          () => unheard(),
        );
        if (overtaken) overtaken.running = carried;
        const r = await carried;
        results.push(r);
        resultsAt = heardAt(r);
      }
      if (overtaken) overtaken.closed = true;
      // The person's words queued at the agent meanwhile: the turn reads on until each is answered, those it took in
      // its work or after it (HarnessV3-FailurePoints §7.2), and words sent later go as the next message. Words it never
      // took may have failed for a session it lost after the turn's own prompt was answered.
      const taken = queued ? await queued.drained((e) => this.#lostUnder(conv, e)) : [];
      if (taken.length) results.push(...taken.slice(0, -1).map((t) => t.answer), await andFollowup(taken.at(-1)?.answer, { closed: true }));
      queuedIn = true;
      if (taken.length) resultsAt = heardAt(results.at(-1));
      const res = results.at(-1);
      out.stopReason = res?.stopReason || "end_turn";
      // A plan sent back ends Claude's turn with its adapter's cancel (AC3-3): the turn did as the person said.
      if (out.stopReason === "cancelled" && turn.planBack) out.planBack = true;
      // So does a call kept from running, where its program ends its turn there as ACP's `cancelled` (`refusalCancels`)
      // and no cancel of Filament's asked for it: its end is the person's no, a refusal, or a question nobody answered.
      else if (out.stopReason === "cancelled" && turn.keptLast && !cancelSent && !signal?.aborted && profile.refusalCancels) out.keptEnd = turn.keptLast;
      // Refused by the model's provider: the session holds what was refused, and the chat's next turn lets it go.
      if (out.stopReason === "refusal") conv.refused = true;
      // An API error Claude met while the turn still ended well (its answer to a background task failed): its words,
      // kept off the reply, are the turn's note.
      const met = reader.apiError();
      if (met) notes.push(`acp: Claude met an API error during this turn: ${met}`);
      // What the prompts' answers report, what Claude's answers to background tasks spent, which none does, the cycles
      // it began by itself that the turn took from what the session held, by their results, and the calls an answer
      // left out of its rows, where it listed a resumed query's first cycle as its main loop's alone.
      const { usage, modelUsage } = turnUsage(results, [...reader.followups(), ...reader.resultsSince(0).slice(0, heldAt), ...reader.unlisted(undefined, heldAt)], profile);
      if (usage) out.usage = usage;
      if (modelUsage) out.modelUsage = modelUsage;
      out.agentModel = answeringModel(reader, out, conv);
      this.#ownCost(proc, conv.sessionId, out);
      const unshownKept = this.#bookUnshown(chain, out, notes, upstream);
      out.modelWindow = windowNamed(conv);
      if (out.context) conv.context = out.context; // last known context fill, shown by the /compact chat command
      if (out.title) conv.title = out.title;
      // What the prompt said is the session's — unless the agent compacted after it, and its summary may have dropped
      // it (AC-R4).
      if (!command && !reader.compacted()) changes?.mark();
      if (update && !command) said(conv.given, standing, update, reader.compacted());
      if (steered && !reader.compacted()) conv.steerSaid = true;
      if (moded && !reader.compacted()) conv.modeSaid = moded.said;
      conv.turns++;
      this.#used(conv);
      await unshownKept;
      return out;
    } catch (e) {
      // The turn takes no more words: they go as the next message.
      if (overtaken) overtaken.closed = true;
      this.#used(conv);
      this.#lostUnder(conv, e);
      // What the agent reported the turn spent before it failed: what the prompts it answered spent, the cycles of
      // Claude's whose results came after the newest answer — the failed prompt's own, which its error never carries —
      // and Claude's answers to background tasks, those that took in queued words too while those words' answers are
      // not among the prompts' — the cycles it took from what the session held, and the calls an answer left out of its
      // rows (`unlisted`, of the cycles it answered).
      const spent = turnUsage(results, [...reader.resultsSince(0).slice(0, heldAt), ...reader.resultsSince(resultsAt), ...reader.followups(!queuedIn), ...reader.unlisted(resultsAt, heldAt)], profile);
      if (spent.usage) out.usage = spent.usage;
      if (spent.modelUsage) out.modelUsage = spent.modelUsage;
      out.agentModel = answeringModel(reader, out, conv);
      this.#ownCost(proc, conv.sessionId, out);
      const unshownKept = this.#bookUnshown(chain, out, notes, upstream);
      // The failure says Claude's words for the API error it met (kept off the reply): the adapter puts them in its
      // error, and they are added where it did not.
      const met = reader.apiError();
      if (met && e instanceof Error && !e.message.includes(met)) e.message = `${e.message}: ${met}`;
      // A seeded first prompt refused before any answer may go again, its seed compacted or none (`retrySeed`).
      if (seeded && !answered && !bare && e && typeof e === "object") /** @type {any} */ (e).seededUnanswered = true;
      // A plan that stopped the turn before the agent said who it runs as — Claude's adapter learns its login in the
      // background, five seconds at most, and a quick refusal can come first: its word is waited for, so the turn's
      // record names whose plan ran out.
      if (classifyFailure(e)?.kind === "limit" && readProfile(proc.initResult).account) await proc.heardWho(5000);
      await unshownKept;
      throw e;
    } finally {
      // The agent's answer is in — unless a Force stop let go of it, and its agent works on: the stop's cancel
      // still goes then. Else it would reach the session's next prompt.
      ended = !force?.aborted;
      if (overtaken) overtaken.closed = true;
      // Words that waited for a prompt that never went out are handed back (`afterPrompt`).
      promptWent(false);
      // A turn that failed with words still queued at the agent lets them go: they never ran, and go as the next
      // message.
      await queued?.letGo(cancel);
      // So does one that failed while a prompt the words took it over with still runs at the agent: it is stopped.
      if (overtaken) {
        const open = overtaken.sent.slice(overtaken.read);
        if (open.length) {
          cancel();
          await Promise.allSettled(open);
        }
      }
      reader.flush();
      next?.end();
      // Words held while the step was cut go now: the turn is over, and they go as the next message.
      room?.end();
      room?.went();
      // A turn that ends past the line, room owed at its steps and never made in it, says so, and its facts no longer
      // say Filament made room at its step: the line was not held in it.
      let lineAtEnd = null;
      try {
        lineAtEnd = lineNow?.() ?? null;
      } catch {}
      const unheld = unmadeSaid.size > 0 && !roomMade && !!lineAtEnd && lineAtEnd > 0 && heldNow() >= lineAtEnd;
      if (unheld) notes.push(`acp: ${agentTitle(upstream)}'s turn ended past the chat's compaction line with no room made in it (${[...unmadeSaid].map((w) => ROOM_UNMADE[w]).join("; ")}): Filament checks the line again before the next message`);
      if (roomed) pointSteps(offersCompact() && !unheld);
      if (stopped) await this.#leftRunning({ stopped, upstream, notes, onEvent });
      // The windows as the turn left them, a failed turn's too: one stopped by the plan shows the window that ran out.
      if (out.account !== undefined) out.account = this.#accountRecord(upstream.id);
      // The plan's usage is read by the clock no longer, and asked for once more where what was asked last has stood
      // a while (`/usage`).
      usageOver();
      this.#usageAfterTurn(upstream);
      this.#unlisten(conv.sessionId, reader);
      releaseSession();
      proc.off("unhandled", onUnhandled);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  /**
   * What a turn's commands had started on the agent's process when its stop came, read from the system's table
   * before the agent hears its cancel (`left-running.js`, HarnessV4_Tasks B13) — and whether they ran alone there:
   * from the first of them on, in the order the process announced its calls, no other call began before the table
   * was read. (The order, not the clock: a call that ended just before can share the command's millisecond.) The
   * commands are read as the stop comes, the table after. A command Filament's own terminal ran for the agent is no
   * child of the agent's process: it is the agent's to end (`terminal/kill`), and none of this.
   * → null where the turn had no command of the agent's own open at the stop.
   * @param {any} proc @param {LiveTurn} turn @param {{ id: string, kind: string, status: string }[]} tools
   * @returns {Promise<{ was: import("../left-running.js").Proc[] | null, alone: boolean } | null>}
   */
  async #startedAtStop(proc, turn, tools) {
    const open = tools.filter((t) => t.kind === "execute" && t.status !== "completed" && t.status !== "failed").map((t) => t.id);
    /** @type {{ at: number, turn: string, id: string }[]} */
    const calls = proc.calls;
    const began = calls.filter((c) => c.turn === turn.id && open.includes(c.id));
    const agentPid = proc.child?.pid;
    if (!agentPid || proc.exited || !began.length) return null;
    const was = await startedSince({ agentPid, since: began[0].at, log: this.log, waitMs: this.processesWaitMs });
    return { was, alone: calls.slice(Math.max(calls.indexOf(began[0]), 0)).every((c) => began.includes(c)) };
  }

  /**
   * A stopped turn's commands that the agent's own shell ran: what they had started when the stop came
   * (`#startedAtStop`) and still runs now that the agent's cancel is answered — or a Force stop let go of it — is
   * ended where they were the one thing the process was doing, and said on the turn either way (`left-running.js`,
   * HarnessV4_Tasks B13).
   * @param {{ stopped: { seen: Promise<{ was: import("../left-running.js").Proc[] | null, alone: boolean } | null> },
   *   upstream: any, notes: string[], onEvent: (ev: any) => void }} o
   */
  async #leftRunning({ stopped, upstream, notes, onEvent }) {
    const seen = await stopped.seen;
    if (!seen) return;
    const words = leftRunningWords(await leftRunning({ ...seen, log: this.log, waitMs: this.processesWaitMs }), agentTitle(upstream));
    if (!words) return;
    // The log has it too: a Force stop's turn is over by now, and reads none of this.
    this.log("info", `[acp] ${upstream.id}: ${words}`);
    notes.push(`acp: ${words}`);
    onEvent({ type: "text", own: true, text: `\n\n_filament: ${words}_\n\n` });
  }

  /**
   * What a turn of the session holds of Filament's hooks, as the session was opened with them and the turn answers them
   * (`toolsAt.hookAnswer`): a prompt's turn and a cycle the agent begins by itself alike, its calls the chat's either way.
   * `steer`: what its steer says of them — `vetoes`, the person's objection refusing its calls; `hooks`, Filament's words
   * and the person's hooks at its hooks (acp-turn.js `wordsWait`, `callHooksOn`). `claude`: which of Claude's it holds;
   * `agy`: Antigravity's hooks folder. `hooksOut`: the person's own settings may keep Filament's hooks from it (toolset.js),
   * so its objection waits for its ask instead. `hooksAt`: Antigravity's hooks folder for the turn. `at`: the history's
   * user turn whose prompt the turn runs, where the words its hooks carry are counted as the session's (`heard`).
   * @param {any} conv @param {LiveTurn} turn @param {{ hooksOut: boolean, hooksAt: string | null, at: number }} o
   */
  #hooksHeldBy(conv, turn, { hooksOut, hooksAt, at }) {
    const answers = typeof turn.toolsAt?.hookAnswer === "function";
    // The person's objection reaches the agent where its session was given Filament's hook before a call, which its turn
    // answers (k2): the calls its model proposed are refused with their words (app/acp-turn.js `preToolOwn`). Filament's
    // own words mid-turn go with its hook after a call and the one as its turn would end, where it was given both (k3):
    // queued as a prompt, its model reads them as the person's.
    const given = conv.opened?.sessionMeta?._meta?.claudeCode?.options?.settings?.hooks;
    const answered = !hooksOut && answers;
    const claude = { pre: !!given?.PreToolUse && answered, post: !!given?.PostToolUse && answered, stop: !!given?.Stop && answered };
    // Antigravity given Filament's hooks folder (`#agyHookAnswer`): their objection refuses the next call it makes, in any
    // mode, its own file tools among them, and its model reads their words as that call's result. Filament's own words go
    // with its hook before its next model call, and with its Stop, whole (`#agyTurnHook`), its folder's hooks read again
    // as each turn writes them (the probe's `hooks.rereadAfterOpen`), a session opened before them too; and the person's
    // words that came as its last reply went out go in as a prompt while its Stop runs, which it takes once that hook lets
    // the turn end (`hooks.lateAtStop`, TE-02).
    const agy = hooksHeld(conv.opened, hooksAt) && answers;
    const preHooked = claude.pre || agy;
    // Where none of its hooks before a call reaches it, at its ask (`#askRuled`) — in the mode in which it asks, never one
    // a turn named in which it asks nobody (`@yolo`, `vetoesAtAsk`): their objection refuses the next call it asks to run,
    // and their words reach its model as its turn goes on (`untold`). Calls it runs unasked (Antigravity's own file tools,
    // t-agy-own-edits) pass: the objection waits for its next ask, or its turn's end (acp-turn.js `owed`).
    const askVetoes = !preHooked && vetoesAtAsk(conv) && typeof turn.toolsAt?.askAnswer === "function" && !!turn.permits;
    // What its model read from any of them the turn answers is the session's, as what its steer took is (`countTaken`):
    // the hook after a call carries the files changed since and the chat's news where Filament's words go queued too.
    const heard = (/** @type {string} */ text) => tookWithin(conv, at, text);
    const steer = {
      ...(preHooked || askVetoes ? { vetoes: /** @type {const} */ (true) } : {}),
      ...(claude.post && claude.stop ? { hooks: /** @type {const} */ (true), hookMost: CLAUDE_HOOK_MOST } : {}),
      ...(agy ? { hooks: /** @type {const} */ (true), hookMost: AGY_HOOK_MOST, beforeModel: /** @type {const} */ (true), atStop: /** @type {const} */ (true), endsUnhooked: /** @type {const} */ (true) } : {}),
      ...(answers ? { heard } : {}),
    };
    return { steer, claude, agy };
  }

  /**
   * Whether the person's own Claude Code settings may keep from it the hooks its session was opened with, read as they
   * stand now where its process reads them — as a prompt's turn reads them each turn (toolset.js `hooksOut`), by the
   * address of its hook before a call.
   * @param {any} conv @param {any} upstream
   */
  #hooksOutOf(conv, upstream) {
    const url = conv.opened?.sessionMeta?._meta?.claudeCode?.options?.settings?.hooks?.PreToolUse?.[0]?.hooks?.[0]?.url;
    return typeof url === "string" && !!claudeHooksRefused({ cwd: conv.cwd, env: agentEnv(agentLaunchEnv(upstream), upstream.acp?.envRemove).env })(url);
  }

  /**
   * The agent's own turn, once its conversation's queue lets it run (AC3-9): the session's lock is taken as a prompt's
   * is, the turn opens, and its reader reads what the session held, then what it says, until the cycle's result
   * (`ownEnd`) or a stop. A turn stopped before it opened lets what the session held go with it, as the stop cancels the
   * agent's cycle.
   * `place`: the cycle's user turn in the chat's history, counted as a prompt's catch-up counts them; null where unknown.
   * @param {{ upstream: any, onEvent: (ev: any) => void, signal?: AbortSignal | null, force?: AbortSignal | null, place?: number | null }} opts
   * @param {{ convKey: string, conv: any, turn: BridgeTurn }} at
   */
  async #listenTurn({ upstream, onEvent, signal = null, force = null, place = null }, { convKey, conv, turn }) {
    const acp = upstream.acp || {};
    const proc = conv.procKey ? this.procs.get(conv.procKey) : null;
    if (this.convs.get(convKey) !== conv || !proc || proc.exited) {
      // What the cycle spent before its process ended, read from what the session held (`#keepUnshown`): the failure
      // carries it, for the turn's record, once the map is written without it.
      const took = this.#takeUnshown(conv.chain);
      await took?.written;
      throw Object.assign(new Error(`${agentTitle(upstream)}'s session closed before its own turn could show it`), { code: "ACP_OWN_GONE", ...(took ? { facts: took.spent } : {}) });
    }
    // An agent that marks no cycles of its own goes on only in a prompt a turn let go of (`HeldPrompt`), which ends its
    // turn: one the chat's prompt took over meanwhile ends none, and what the session said waits for the chat's next turn.
    if (!readProfile(proc.initResult).rawMessages && !conv.held?.answer) {
      for (const p of this.#between.get(conv.sessionId)?.items || []) p.draws = false;
      throw Object.assign(new Error(`${agentTitle(upstream)} goes on in no prompt now: what it said waits for the chat's next turn`), { code: "ACP_OWN_GONE" });
    }
    const notes = [],
      structured = [];
    // What the session's last turn had in force: no prompt goes out to change it.
    turn.bridgeEffective = this.turns.get(conv.sessionId)?.bridgeEffective;
    /** @type {TurnOut} */
    const out = {
      tools: [],
      stopReason: null,
      sessionId: conv.sessionId,
      reused: true,
      seeded: false,
      resumed: false,
      cwd: conv.cwd,
      notes,
      structured,
      bridge: turn.bridgeEffective ?? null,
      steering: !!conv.steering,
      ...pointOf(conv),
    };
    const releaseSession = await this.lockSession(conv.sessionId);
    // The person's words queued at the agent while its cycle runs, as in a turn of theirs (HarnessV3-FailurePoints
    // §7.2): Claude Code adds them to the running turn, or runs them next.
    const openEnd = createOpenEnd({ notes, who: agentTitle(upstream) });
    const queued = queuesWords(readProfile(proc.initResult, confirmedOf(upstream)))
      ? createQueued((text) => this.#orLetGo(proc.request("session/prompt", { sessionId: conv.sessionId, prompt: [{ type: "text", text }] }).catch(openEnd.answer), force, conv, upstream))
      : null;
    /** @param {any} ev */
    const heard = (ev) => {
      openEnd.heard(ev);
      const took = ev?.type === "raw" ? queued?.heard(ev.message) : null;
      if (took) onEvent({ type: "taken", ...took });
      return onEvent(ev);
    };
    const reader = readerFor(proc, { out, conv, turn, onEvent: heard, notes, keepRaw: rawKept(acp), own: true, state: this.#cycles.get(conv.sessionId)?.state || "", readsOn: () => !!queued?.waiting(), waitsOn: () => this.#asking.has(conv.sessionId) });
    const onAbort = () => {
      try {
        proc.notify("session/cancel", { sessionId: conv.sessionId });
      } catch {}
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      if (signal?.aborted) {
        onAbort();
        // What the session held was this turn's to show: what it spent there is the stopped turn's, its facts say it.
        const held = this.#heldSpend(conv, proc);
        if (held) Object.assign(out, held);
        this.#letHeldGo(conv.sessionId, "stopped before it opened");
        out.stopReason = "cancelled";
        return out;
      }
      turn.sessionId = conv.sessionId;
      turn.conv = conv;
      turn.proc = proc;
      turn.notes = notes;
      turn.structured = structured;
      // A cycle Claude began, as its raw messages mark it, ends with its result; one an agent went on with in a prompt a
      // turn let go of (`HeldPrompt`) ends with that prompt's answer (`heldAnswer`), taken by this turn alone.
      const raw = !!readProfile(proc.initResult).rawMessages;
      const heldAnswer = raw ? null : conv.held?.answer || null;
      if (heldAnswer && conv.held) conv.held.answer = null;
      turn.rawMessages = raw;
      turn.cancel = onAbort;
      out.account = this.#accountRecord(upstream.id);
      // The words it takes are the cycle's, the user turn the chat's history holds for it (counted as seen below). Words
      // sent once the session holds what came past the cycle (`#pastOwn`) are no longer the turn's: handed back, they
      // go as the next message.
      const takes = (/** @type {string} */ text, /** @type {import("./prompt.js").SteerImage[]} */ images = []) => (queued && !this.#pastOwn(conv.sessionId) ? queued.send(text, images) : Promise.resolve(/** @type {const} */ (false)));
      // Its calls meet Filament's hooks as a prompt's turn's do, the person's hooks among them: the session holds them as
      // it was opened, and this turn answers them.
      // What it takes is counted at the cycle's own user turn: right after what the session saw, or past turns the chat
      // had with another model since (`place`, below), which stay owed.
      const past = conv.seenUserTurns != null && place != null && place > conv.seenUserTurns + 1;
      const at = past && place != null ? place : (conv.seenUserTurns ?? 0) + 1;
      const held = this.#hooksHeldBy(conv, turn, { hooksOut: this.#hooksOutOf(conv, upstream), hooksAt: hooksFolderOf(conv.opened, this.hooksDir), at });
      turn.turnHooks = held.agy;
      // What of its standing context steers it, said again right after a compaction of its own in the cycle, as a
      // prompt's turn says it (context.js): the blocks its last prompt gave it (`conv.standing`).
      const again = conv.given && conv.standing ? { again: () => steeringAgain(conv.given, conv.standing, null) } : {};
      /** @type {import("../turn-bridge.js").Steer} */
      const steer = queued ? { at: "queued", send: countTaken(conv, at, takes), ...held.steer, ...again } : { at: "none", send: noWayIn, ...held.steer, ...again };
      onEvent({ type: "session", sessionId: conv.sessionId, cwd: conv.cwd, rawMessages: raw, facts: out, steer, ownCommands: ownCommands(conv) });
      // From here the turn reads the session, what it held first: nothing the agent says comes in between.
      this.turns.set(conv.sessionId, turn);
      this.#listeners.set(conv.sessionId, reader);
      this.#takeHeld(conv.sessionId, reader, turn, { cycle: true });
      // The cycle is the agent's, never the person's: a later turn's catch-up counts it as seen (`composePrompt`). It
      // comes right after what the session saw — or past turns the chat had with another model since (`place`), which
      // the session never saw: those stay owed, and the cycle is one it heard (the review of cb2d2d1f0: the count took
      // the other model's turn for seen, and the catch-up handed the session its own cycle instead). A count that is
      // unknown stays unknown: the next prompt counts the person's turns (`told`).
      if (conv.seenUserTurns != null) {
        if (past && place != null) conv.heard = [...(conv.heard || []), place];
        else conv.seenUserTurns += 1;
      }
      // No clock ends the cycle's wait (HarnessV3-FailurePoints §4 B): its result, a stop, or the agent's process
      // ending, which fails the turn with the process's own words.
      const exit = proc.ending("its own turn");
      let how;
      try {
        const ending = heldAnswer
          ? heldEnd(heldAnswer, signal).then((e) => {
              if (e.how === "failed") throw e.error;
              return e.how;
            })
          : reader.ownEnd(signal);
        how = await Promise.race([ending, exit.gone]);
      } finally {
        exit.unhook();
        if (conv.held) this.#heldDone(conv);
      }
      // The person's words queued meanwhile: the turn reads on until each is answered. Those it took after the cycle
      // ended ran cycles of their own, which spent apart from it; taken into it, they share its result. Words it never
      // took may have failed for a session it lost.
      const taken = queued ? await queued.drained((e) => this.#lostUnder(conv, e)) : [];
      out.stopReason = taken.length ? taken.at(-1)?.answer?.stopReason || "end_turn" : how === "stopped" ? "cancelled" : "end_turn";
      if (out.stopReason === "refusal") conv.refused = true;
      if (how === "idle" && reader.cycled()) notes.push(`acp: ${agentTitle(upstream)} went idle before its cycle's result; the turn ended without it`);
      const met = reader.apiError();
      if (met) notes.push(`acp: Claude met an API error during this turn: ${met}`);
      // What the cycle spent, by its result — its tokens and the models that counted them —, and what the words taken
      // after it spent, by their answers. The prompt it went on in said what that prompt spent as it ended, kept for the
      // chat (`#letGoOf`): booked below with what else no turn showed.
      const own = reader.ownSpend();
      const { usage, modelUsage } = turnUsage(taken.filter((t) => t.took === "after").map((t) => t.answer), own ? [own] : [], readProfile(proc.initResult, confirmedOf(upstream)));
      if (usage) out.usage = usage;
      if (modelUsage) out.modelUsage = modelUsage;
      out.agentModel = answeringModel(reader, out, conv);
      this.#ownCost(proc, conv.sessionId, out);
      const unshownKept = this.#bookUnshown(conv.chain, out, notes, upstream);
      out.modelWindow = windowNamed(conv);
      if (out.context) conv.context = out.context;
      if (out.title) conv.title = out.title;
      conv.turns++;
      this.#used(conv);
      await unshownKept;
      return out;
    } catch (e) {
      this.#used(conv);
      this.#lostUnder(conv, e);
      // What the agent reported the turn spent before it failed, which its facts keep: the cycle's, by its result, and
      // that of the words it took once the cycle ended, by their cycles' results — their answers never all came.
      const own = reader.ownSpend();
      const spent = turnUsage([], [...(own ? [own] : []), ...reader.resultsAfterOwn()]);
      if (spent.usage) out.usage = spent.usage;
      if (spent.modelUsage) out.modelUsage = spent.modelUsage;
      out.agentModel = answeringModel(reader, out, conv);
      this.#ownCost(proc, conv.sessionId, out);
      const unshownKept = this.#bookUnshown(conv.chain, out, notes, upstream);
      const met = reader.apiError();
      if (met && e instanceof Error && !e.message.includes(met)) e.message = `${e.message}: ${met}`;
      await unshownKept;
      throw e;
    } finally {
      await queued?.letGo(onAbort);
      reader.flush();
      if (out.account !== undefined) out.account = this.#accountRecord(upstream.id);
      this.#unlisten(conv.sessionId, reader);
      releaseSession();
      signal?.removeEventListener("abort", onAbort);
    }
  }
  // Model names for the picker, and each one's name and description in the agent's own words (HarnessV3-ACP AF2).
  // Cursor: `agent --list-models` prints "id - name" lines (acp.listModelsArgs); every other agent: the models a
  // throwaway session offers, with the thinking levels it offers for the model it opened on (`caps`). That session
  // says of the agent's sign-in what a turn's does (`heardSignIn`): opened, someone is signed in; refused asking for
  // a sign-in, nobody is. A Claude Code account on an Anthropic API key: after them, the models its key can use
  // that Claude Code does not list (`keyed`, `#keyOffers`), asked of Anthropic with each listing — a Refresh's too,
  // whatever the hour's cache holds — and `keyNote` where they could not be.
  async listModels(upstream, { force = false } = {}) {
    const acp = upstream.acp || {};
    const cached = this.modelCache.get(upstream.id);
    if (!force && cached && Date.now() - cached.at < 3600_000) return this.#listed(cached, "cache");
    const listArgs = Array.isArray(acp.listModelsArgs) && acp.listModelsArgs.length ? acp.listModelsArgs : null;
    const none = { names: [], labels: {} };
    const listed = !listArgs
      ? none
      : await new Promise((resolve) => {
          let outText = "";
          let done = false;
          const finish = (v) => {
            if (!done) {
              done = true;
              resolve(v);
            }
          };
          try {
            // A command that finds another agent's program is refused as one that can't start is.
            const env = agentEnv({ NO_COLOR: "1", FORCE_COLOR: "0", ...agentLaunchEnv(upstream) }, acp.envRemove).env;
            const spec = resolveAgentCommand(acp.command || "agent", listArgs, env);
            const child = spawn(spec.file, spec.args, {
              env,
              stdio: ["ignore", "pipe", "ignore"],
              windowsHide: true,
            });
            child.stdout.on("data", (d) => (outText += d));
            child.stdout.on("error", () => {});
            const killTimer = setTimeout(() => {
              try {
                child.kill();
              } catch {}
              finish(none);
            }, 60000);
            child.on("error", () => {
              clearTimeout(killTimer);
              finish(none);
            });
            child.on("close", () => {
              clearTimeout(killTimer);
              finish(listedModels(outText));
            });
          } catch {
            finish(none);
          }
        });
    if (listed.names.length) {
      this.modelCache.set(upstream.id, { at: Date.now(), ...listed });
      return { ...listed, source: "discovered" };
    }
    // Generic ACP: agents advertise models in the session/new response. Open a throwaway session and read them.
    const p = new AcpProcess({
      command: acp.command || "agent",
      args: [...agentArgs(acp)],
      env: agentLaunchEnv(upstream),
      envRemove: acp.envRemove,
      log: this.log,
    }).start();
    try {
      const init = await this.#initialize(p, upstream);
      const auth = authenticateMethod(init);
      if (auth && acp.authenticate === true) {
        try {
          await p.request("authenticate", { methodId: auth }, 15000);
        } catch {}
      }
      const s = await p
        .request("session/new", { cwd: determineCwd(acp, [], null).cwd, mcpServers: [] }, 120000)
        .catch((/** @type {any} */ e) => {
          if (saysSignedOut(e)) this.heardSignIn(upstream.id, false, String(e?.message || e));
          throw e;
        });
      this.heardSignIn(upstream.id, true);
      this.#heardTier(upstream, s);
      const offer = readSessionOffer(s);
      const names = offer.models.filter((m) => m !== "default");
      if (names.length) {
        const labels = Object.fromEntries(Object.entries(offer.modelLabels).filter(([id]) => names.includes(id)));
        // The levels are an option of the session (`thought_level`), said of the model it opened on: another of its
        // models may take others, or none (Claude's Haiku), so nothing is said of those.
        const on = String(offer.currentModel ?? "");
        const caps = offer.efforts.length && names.includes(on) ? { [on]: { efforts: offer.efforts.map(String) } } : null;
        // The window it names for each model it lists, where it names one (Grok Build): Filament's for that model.
        const windows = Object.fromEntries(Object.entries(offer.modelWindows).filter(([id]) => names.includes(id)));
        // A Claude Code account on an API key: what the key can use beyond this list, asked of Anthropic (`#keyOffers`).
        // Whatever fails there, the agent's own list stands; the failure is named by its kind alone.
        const more = await this.#keyOffers(upstream, p, init, names, labels, this.#keyedOf(upstream.id)).catch((e) => {
          this.log("debug", `[acp] ${upstream.id}: what its API key can use was not read (${e?.name || "an error"})`);
          return {};
        });
        const kept = { at: Date.now(), names, labels, ...(caps ? { caps } : {}), ...(Object.keys(windows).length ? { windows } : {}), ...more };
        this.modelCache.set(upstream.id, kept);
        return this.#listed(kept, "discovered");
      }
      // A session it opened with no model to choose: one row that runs the model it picks itself (`default` switches
      // nothing), so the picker has it to offer (the review of 11-10: an agent that lists none was in no picker).
      const own = { names: ["default"], labels: { default: { label: "Its own model", note: "The model the agent runs by itself: it lists none to choose from" } } };
      this.modelCache.set(upstream.id, { at: Date.now(), ...own });
      return { ...own, source: "discovered" };
    } catch (/** @type {any} */ e) {
      // Why it could not list them is the models list's to say (app/models.js), not a debug line's.
      return cached ? { ...this.#listed(cached, "cache"), error: e.message } : { names: [], labels: undefined, source: "none", error: e.message };
    } finally {
      p.kill();
    }
  }

  // Everything the agent has to offer, for the per-agent cheat sheet: capabilities, modes, models, effort levels,
  // other session settings and published commands. Throwaway session; cached for ten minutes per upstream.
  async offer(upstream, { force = false } = {}) {
    this.offerCache ||= new Map();
    const cached = this.offerCache.get(upstream.id);
    if (!force && cached && Date.now() - cached.at < 600000) return cached.value;
    const acp = upstream.acp || {};
    const p = new AcpProcess({
      command: acp.command || "agent",
      args: [...agentArgs(acp)],
      env: agentLaunchEnv(upstream),
      envRemove: acp.envRemove,
      log: this.log,
    }).start();
    let commands = [];
    const onNotif = (method, params) => {
      if (method === "session/update" && params?.update?.sessionUpdate === "available_commands_update")
        commands = (params.update.availableCommands || []).map((c) => ({
          name: c.name,
          description: c.description || "",
        }));
    };
    p.on("notification", onNotif);
    try {
      const profile = readProfile(await this.#initialize(p, upstream));
      const s = await p.request(
        "session/new",
        { cwd: determineCwd(acp, [], null).cwd, mcpServers: [] },
        120000,
      );
      await new Promise((r) => setTimeout(r, 1200)); // commands arrive as a notification shortly after session/new
      const o = readSessionOffer(s);
      let sessions = null;
      if (profile.sessions.list) {
        try {
          const l = await p.request("session/list", {}, 15000);
          sessions = Array.isArray(l?.sessions) ? l.sessions.length : null;
        } catch {}
      }
      const value = {
        ok: true,
        profile,
        modes: o.modeDetails,
        currentMode: o.currentMode,
        models: o.models,
        currentModel: o.currentModel,
        modelConfig: o.modelConfig,
        efforts: o.efforts,
        currentEffort: o.currentEffort,
        configOptions: o.configOptions,
        commands,
        sessionsKnown: sessions,
        at: Date.now(),
      };
      this.offerCache.set(upstream.id, { at: Date.now(), value });
      return value;
    } catch (/** @type {any} */ e) {
      return { ok: false, error: e.message };
    } finally {
      p.off("notification", onNotif);
      p.kill();
    }
  }

  // Sessions the agent itself knows about (Claude Code lists every chat started in its terminal). Reuses a running
  // process for this upstream when there is one, otherwise starts a throwaway one.
  async listSessions(upstream) {
    const acp = upstream.acp || {};
    const running = [...this.procs.values()].find((p) => p.key.startsWith(`${upstream.id}|`));
    const p =
      running ||
      new AcpProcess({
        command: acp.command || "agent",
        args: [...agentArgs(acp)],
        env: agentLaunchEnv(upstream),
        envRemove: acp.envRemove,
        log: this.log,
      }).start();
    try {
      if (!running) await this.#initialize(p, upstream);
      const r = await p.request("session/list", {}, 30000);
      const sessions = (Array.isArray(r?.sessions) ? r.sessions : Array.isArray(r) ? r : [])
        .map((x) => ({
          sessionId: x.sessionId,
          cwd: x.cwd || null,
          title: x.title || null,
          updatedAt: x.updatedAt || null,
        }))
        .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
      this.convs.adoptTitles(sessions);
      return { ok: true, sessions };
    } catch (/** @type {any} */ e) {
      return { ok: false, error: e.message, sessions: [] };
    } finally {
      if (!running) p.kill();
    }
  }

  // Connection test: start the agent, initialize, open a throwaway session, report what it offers.
  async test(upstream) {
    const t0 = performance.now();
    const acp = upstream.acp || {};
    const p = new AcpProcess({
      command: acp.command || "agent",
      args: [...agentArgs(acp)],
      env: agentLaunchEnv(upstream),
      envRemove: acp.envRemove,
      log: this.log,
    }).start();
    try {
      const init = await this.#initialize(p, upstream);
      const auth = authenticateMethod(init);
      const signIns = readProfile(init).signIns;
      let authed = signIns.length ? `uses the agent's own login (it signs in through ${signIns.map((w) => w.name).join(" or ")})` : "not required";
      if (auth && acp.authenticate !== true)
        authed = `uses the agent's own login (${auth}; Filament does not call authenticate unless the upstream setting is on)`;
      else if (auth) {
        try {
          await p.request("authenticate", { methodId: auth }, 15000);
          authed = `ok (${auth})`;
        } catch (/** @type {any} */ e) {
          authed = `failed (${auth}): ${e.message}`;
        }
      }
      const cwd = determineCwd(acp, [], null).cwd;
      const s = await p.request("session/new", { cwd, mcpServers: [] }, 120000);
      const offer = readSessionOffer(s);
      const models = offer.models;
      return {
        ok: true,
        ms: Math.round(performance.now() - t0),
        command: p.spec.resolved,
        profile: readProfile(init, confirmedOf(upstream)),
        auth: authed,
        modes: offer.modes,
        currentModel: offer.currentModel,
        models: models.length || null,
        sample: models.slice(0, 12).join(", "),
        efforts: offer.efforts,
        cwd,
      };
    } catch (/** @type {any} */ e) {
      return {
        ok: false,
        ms: Math.round(performance.now() - t0),
        command: p.spec.resolved,
        error: `${e.message}${p.stderr.length ? " | stderr: " + p.stderr.slice(-2).join(" ").trim().slice(0, 300) : ""}`,
      };
    } finally {
      p.kill();
    }
  }

  sweep(now = Date.now()) {
    this.sweepTurns(now);
    for (const [tok, p] of this.pendingMcp) if (now - p.at > 30 * 60_000) this.pendingMcp.delete(tok);
    const { dropped, keys, resting } = this.convs.sweep(now, (k) => this.inUse(k));
    for (const k of keys) this.#quietHooks(k);
    // One let go of while its work ran, once that is done, unless the chat went on in a session of its since.
    for (const k of [...this.#toQuiet])
      if (!this.inUse(k)) {
        this.#toQuiet.delete(k);
        if (!this.convs.has(k)) this.#quietHooks(k);
      }
    // An address no session holds any more lists nothing to anyone; a fork that weighs holds its own while it does.
    const held = new Set([...this.convs.values()].map((c) => c.mcpToken));
    for (const tok of this.ownListed.keys()) if (!held.has(tok) && !this.pendingMcp.has(tok) && !this.#forksAt.has(tok)) this.ownListed.delete(tok);
    this.releaseOpened(new Set([...held, ...this.pendingMcp.keys()]));
    // Chats that shared one agent session (`#id`, `/resume`) let go of it once.
    const sessions = new Map(dropped.map((c) => [`${c.procKey}\n${c.sessionId}`, c]));
    for (const c of sessions.values()) {
      this.#closeSession(c.procKey, c.sessionId);
      const chat = dropped.find((d) => d.sessionId === c.sessionId && d.procKey === c.procKey && d.chain) || c;
      if (!this.#sessionKept(c.sessionId)) this.#forgetBetween(c.sessionId, { proc: c.procKey ? this.procs.get(c.procKey) : null, chat });
    }
    // A harness chat let go of past its keep limit takes what it kept with it: no turn of it will come here to book it.
    for (const chain of new Set(dropped.map((c) => c.chain).filter(Boolean)))
      if (![...this.convs.values()].some((c) => c.chain === chain)) this.#settleLeft(chain, "its chat went unused past its keep limit");
    for (const c of dropped) this.#op(...idleDropOp(c, now));
    for (const c of resting) if (c.procKey) this.#rest(c);
    // An agent process stops once it has gone 90 minutes unasked and none of its chats has work queued or running, or
    // was used in the last 30; a conversation's own once it holds nothing of any conversation's (`#ownIdle`).
    for (const [k, p] of this.procs)
      if (
        (now - p.lastUsed > 90 * 60_000 && ![...this.convs].some(([key, c]) => c.procKey === k && (this.inUse(key) || now - c.lastUsed < 30 * 60_000))) ||
        this.#ownIdle(k, p, now)
      ) {
        p.kill();
        this.procs.delete(k);
      }
    return dropped.length;
  }
  /**
   * Whether a conversation's own process (`getProcess`) holds nothing of any conversation's: no session open there,
   * the one it was started for's or another's that went on in the same session (`#homeOf`); no work queued or running of
   * the one it was started for, nor of one whose session was last sent there (`#sentTo`), which would open it there;
   * nobody opening a session there (`#opening`); nothing else running on it or waiting on its answer; and no session
   * closed there that it may still be saving (`CLOSE_SAVES_MS`).
   * @param {string} key @param {any} p @param {number} now
   */
  #ownIdle(key, p, now) {
    if (!p.convKey || this.inUse(p.convKey) || this.runsOn(p) || p.pending.size) return false;
    for (const o of this.#opening.values()) if (o.p === p) return false;
    for (const at of this.#closedIn.get(p)?.values() ?? []) if (now - at < CLOSE_SAVES_MS) return false;
    return ![...this.convs].some(([k, c]) => c.procKey === key || (this.inUse(k) && this.#sentTo.get(c.sessionId) === p));
  }

  /**
   * Its agents end, each with its tree — its sessions', those it had let go of (`stopLetGo`) and its usage readers —,
   * and so do the terminals Filament runs for them, which are Filament's children and no agent's. → once all of it is
   * carried out (kill-tree.js: its tree's end done and the process seen to end, on Windows), for a stop to wait on:
   * there a folder a process works in stays held until it has ended (t-idle-eperm, t-stop-all).
   * @returns {Promise<void>}
   */
  shutdown() {
    clearInterval(this.timer);
    // The map is written as it stands, the chats with work running used until now, and kept whole: it outlives the
    // process for the next start (the bug report's H10: the shutdown emptied it, and the save still waiting wrote the
    // empty map over every chat's session).
    this.usedUntilNow(this.convs);
    // Its agents end below, and a close Claude Code may still be saving as it exits with them (`ended`): before the map
    // is written. The stop waits for the write too.
    for (const p of this.procs.values()) this.#closesCut(p);
    const written = this.convs.flush();
    const letGo = [...this.live, ...this.work].map((t) => t.proc).filter((p) => p?.retire && p.terminals);
    const terminals = [...new Set([...this.procs.values(), ...letGo])].map((p) => this.#endTerminals(p));
    const kills = [...this.procs.values(), ...this.#usageProcs].map((p) => p.kill());
    this.procs.clear();
    const letGoKilled = this.stopLetGo();
    for (const sid of [...this.#between.keys()]) this.#dropHeld(sid);
    this.#cycles.clear();
    return Promise.all([written, ...terminals, ...kills, letGoKilled]).then(() => {});
  }

  finishSaves() {
    return this.convs.finishSaves();
  }
}

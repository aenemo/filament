// @ts-check
// A turn against an agent upstream: the "model" is a local coding agent (over ACP, or Cursor's SDK in-process).
// Filament relays the newest user message into an agent session and streams the agent's reply back in the client's
// wire format — thoughts as thinking blocks or woven into the text, tool activity as rendered lines, and when the
// agent needs the client's hands, a tool call that the client answers on its next request. A sub-agent's or a team
// worker's run whose model is a coding agent is served here too, in host mode (HarnessV3-ACP AC6-1): the agent's turn
// in an agent session of the sub-agent's own, its run under the launching turn's, reporting to the registry.
import { findRoute, outputCeiling, renderUpstreamModel } from "../core/routing.js";
import { readModelName, takesCodexSpeed } from "../core/model-caps.js";
import { switchWords } from "../core/switch-kind.js";
import { estimateTokens } from "../core/tokens.js";
import { estimateCost } from "../core/pricing.js";
import { renderHints, renderRecord } from "../core/notes.js";
import { answeredAs } from "../core/answering-model.js";
import { moveNote, toldPatch } from "../core/move-note.js";
import { errorBody } from "../core/wire/errors.js";
import { summarizeBody } from "../core/body-summary.js";
import { clientConversationId, chainRefOf } from "../core/conversation.js";
import { estimateBodyTokens } from "../core/tokens.js";
import { authoredParts, flattenMessages } from "../core/wire/flatten.js";
import { ClientToolset, extractToolResults, isActionId } from "../adapters/agents/client-bridge.js";
import { WAKE_IMAGES, loopCalls, preToolDecision, preToolRewritten } from "../adapters/agents/turn-bridge.js";
import { upstreamServersOf } from "../adapters/agents/chat-servers.js";
import { answeredByPerson, cardHandedOver, checkAnswer, keeperOf, lapsedAnswer, nobodyAnswer } from "../adapters/agents/asks.js";
import { cardWaitMs, unansweredText } from "../core/card-wait.js";
import { unwatchedClock } from "../core/call-clock.js";
import { ActivityRenderer, describeKeptEnd, describeStopReason, mapStopReason } from "./acp-render.js";
import { detectHousekeeping, makeTitle, makeSummary } from "./housekeeping.js";
import { requestWasAborted } from "../services/health.js";
import { callWaits } from "../services/call-waits.js";
import { agentOwn, observeAgentStart, observeCountedModel } from "../services/token-calib.js";
import { agentCause, classifyFailure, contextFull, limitNotice, saysPlanRefused, saysSignedOut, thrashWords } from "../adapters/agents/acp/failures.js";
import { meteredWith, planStop } from "../core/agent-limits.js";
import { isWall, saysBalanceGone, wallWords } from "../core/provider-cause.js";
import { SummaryRefusal, worded } from "../core/failure.js";
import { houseAuth } from "../services/house.js";
import { loopbackPost } from "../services/loopback.js";
import { selfAddress } from "../services/config/store.js";
import { sendJson } from "./pipeline/respond.js";
import { createAgentReply } from "./acp-wire.js";
import { createTurnCollector } from "./acp-collect.js";
import { WRITING_KINDS, createAgentRun } from "./agent-run.js";
import { noteBlocked, unreachedNotice } from "./mcp-reach.js";
import { reachKey } from "../adapters/tools/mcp-client.js";
import { EMPTY_REPLY_LINE, addedFoldersOf, disabledTools, fencedAdded, fencedFolderWords, folderRefusalOf, folderVerdict, loopConfig, projectPermissions, realFolder, sessionMode, worktreeReadsOf } from "./agent/turn.js";
import { asksFirst, ruleFor, rulesFrom } from "./agent/rules.js";
import { coderForkPrompt, coderSteerGate, weighAside } from "./agent/steer-fork.js";
import { keptNow } from "./agent/chat-always.js";
import { artifactsMakeHere } from "./agent/artifacts.js";
import { createAgentPermits, strayWords, worktreeEnv } from "./agent-permits.js";
import { lookIn } from "./second-look.js";
import { eventJson, followRunEvents, typedByDeveloper } from "../services/runs.js";
import { createTurnTree } from "./turn-tree.js";
import { worktreeFolders } from "./worktree-folders.js";
import { answerAgentCommand, noteForeignCommand, parseAgentCommand } from "./commands/acp.js";
import { ENVELOPES_BLOCK, HOOKS_SAID_BLOCK, PROMPT_HOOKS_BLOCK, WHERE_BLOCK, agentContext, envelopesBlock, hooksSaidBlock, instructionsBlocks, nudgesBlock, startBlocks, wakesNamed, whereBlock } from "./agent-context.js";
import { mcpServerProblem, sessionMetaOf } from "../services/session-settings.js";
import { metaContextText, metaGoneWords } from "../core/meta-words.js";
import { cardSkillsText, libraryFinder, readCardSkills } from "./agent/card-skills.js";
import { browserOffered } from "./agent/browser-tool.js";
import { spaceProjectOf } from "./agent/space.js";
import { SKILL_TOOL_NAME, agentSkillFolders, loadSkills, skillsForAgent } from "./agent/skills.js";
import { folderInstructions, instructionFiles, instructionsBlock, instructionsOn, ownPin, ownReads } from "./agent/instructions.js";
import { agentFollowsInTurn, agentKey, agentLaunchEnv, memoryChannelFor, agentOwnArtifacts, agentOwnAsk, agentOwnContext, agentOwnEditTrims, agentOwnInstructions, agentOwnWakes, agentServedAsk, ownArtifactIn } from "../core/catalogues.js";
import { coderEnvironmentText, createEnvironmentKeeper } from "./agent/environment.js";
import { dateToSay } from "../core/date-words.js";
import { agentEnv, serverEnvOf } from "../adapters/agents/agent-process.js";
import { sessionIdleMs } from "../adapters/agents/idle.js";
import { agentOwnPlugins, leftWords, ownPluginsOf, readsOwnPlugins, samePlugins, withoutPlugins } from "./agent-plugins.js";
import { ownArtifactsMadeLine } from "./agent/prompt.js";
import { SHIM, workerAsker, workerNote, workerStatus, workerWords } from "./agent-worker.js";
import { callsOf, countCalls, endedOf } from "../services/memory/outcomes.js";
import { followedBody, joinTurns, ownTurnsOf } from "./agent-followon.js";
import { followOwnCompaction, ownCounted } from "./sessions/agent-copy.js";
import { switchedInTurnLine } from "./sessions/switch-question.js";
import { summarizeExchanges, ASSUMED_WINDOW, FORK_SUMMARY_INSTRUCTION } from "./sessions/compactor.js";
import { activeCompactions, sideLineMostNow, sideLineOf, standingHead, summaryLead, summaryOfReply } from "./sessions/compaction.js";
import { LINE_HEADER, lineOf } from "../adapters/agents/compactions.js";
import { claudeCompactWindow, relayHere } from "../adapters/agents/acp/toolset.js";
import { determineCwd } from "../adapters/agents/acp/bridge.js";
import { modeAsks } from "../adapters/agents/acp/configure.js";
import { agentTurnModel } from "./engine.js";
import { sessionWindowFor } from "../core/model-families.js";
import { REPORT_ASK, idleAtEndLine } from "../core/task-graph.js";
import { routineActs } from "../core/routines.js";
import { WATCHER, guideBlock, heardParts } from "../core/watchers.js";
import { openingPictures, readJudge } from "./agent/attach.js";
import { createLaunchTurn } from "./agent-launch.js";
import { BACKGROUND_COMMAND, COMMANDS_HELD_MS, attendCommands, commandsStillRun } from "./agent/commands.js";
import { createLoopHooks, describeHook, hookContext, hookEvent, hookLabel, hookRefusal, hooksFor, postToolNote, preToolRefusal, preToolRepatch, preToolRewrite, preToolUncarried, preToolUnpatched, recordHookRuns, startSaidOf, startedMeta, turnEndSaid, withheldWords } from "./agent/hooks.js";
import { CODEX_PATCH, callRewritten, claudeCall, filamentCalls, filamentResult, hooksSeeCall, patchRewritten } from "../core/plugin-hooks.js";
import { CODER_CHECKLIST_TOOL, CODER_TASKS_TOOL, CODER_UNPLANNED_LINE, changesWhatFailed, agentsMachines, launchKey, plainSleepSeconds, SLEEP_REFUSAL, SLEEP_REFUSAL_REASON, SLEEP_REFUSE_SECONDS, cardOffTools } from "./agent/tools.js";
import { callsCardOff, cardOffWords } from "../core/tools-off.js";
import { LATE_OBJECTION, objectedWords, objectionPictures } from "../core/refusal-words.js";
import { FILAMENT, FILAMENT_HEAD, aloneSaid, carryOnPrompt, mixedPrompt, relayedWords, saidJoin, whoseStop } from "../core/relay-words.js";
import { OPEN_BLOCK, RECALL_AFTER, WAITS_AGAIN, bodyWithDismiss, withDismiss } from "./agent/still-open.js";
import { READERS, compose, textOf, viaOf } from "./agent/checkpoint.js";
import { createToolTails, cutWords, tailOf } from "./agent/tool-tail.js";
import { CHATS_AGENT, createSkillsBack } from "./agent/skills-back.js";
import { sealedListText } from "./agent/envelopes.js";
import { livePlan, planIn, reattachBlock, skillLoadOf } from "./sessions/reattach.js";
import { fileKey } from "../adapters/tools/fs-fence.js";
import { SIGHTING_AGENTS_LIMIT, attendShells, comeBackOf, createSightingsKeeper, newsWords, onUntoldChange, peekShellExits, peekSightings, runningShellsOf, sightFile, sightingKey, sightingsTaken, takeShellExits, tellShellExits, untellShellExits, wakeDue } from "../adapters/tools/hands.js";
import { staleNames } from "./agent/stale.js";
import { changedSecond, driftChanged, failedAgain, failingLine, listMoved, listStale, newDriftState, outsideLine, refusalLine, refusedAgain, staleListLine } from "../core/drift.js";
import { createQuiet, createSteps, QUIET_STEPS } from "../core/quiet.js";
import { isAbsolute, relative, resolve } from "node:path";
import { statSync } from "node:fs";
import { redactedValue, redactorOf } from "../core/redact.js";
import { ERRORS_WAIT_MS, LSP, errorsCarded, errorsLedger, errorsOfDiagnostics, runLsp } from "./agent/lsp-tool.js";
import { languageServers, serverFor } from "../adapters/lsp/servers.js";
import { UNREAD_DEVICE, fullControl, heldGrant } from "../services/devices.js";

/** @typedef {import("./deps.js").AppDeps} AppDeps */
/** @typedef {import("../adapters/agents/turn-bridge.js").Steer} Steer  how a bridge hands the person's words to its agent's turn */
/** @typedef {import("../core/media.js").SteerImage} SteerImage */
/** @typedef {import("../adapters/agents/turn-bridge.js").AgentCommands} AgentCommands */

/**
 * @typedef {object} AcpTurnArgs
 * @property {import("node:http").ServerResponse} res
 * @property {"anthropic" | "openai"} format
 * @property {any} body
 * @property {string} raw  the request body as received (its length goes on the record)
 * @property {Record<string, string>} inboundHeaders
 * @property {any} requested  `parseModelSuffix` of the model name
 * @property {any} route
 * @property {any} candidate  the failover-order entry being tried
 * @property {any} upstream
 * @property {any} rec
 * @property {AbortController} clientAbort
 * @property {import("./sessions/account-route.js").AccountRoute | null} [accountRoute]
 * @property {boolean} [isLast]  whether a failure before output may still fall back to another candidate
 * @property {boolean} [nextAgent]  the route's next candidate is a coding agent: a turn handed on to it keeps the run
 *   open for it (`endRun`'s `handsOn`), where one handed on to a provider's model ends it first, in its stream
 * @property {boolean} [runOpen]  a candidate before this one handed the turn on with the run still open: a stop or
 *   Force stop the person pressed meanwhile stops this one's turn as its run takes it up
 * @property {number} [carried]  the newest of the run's events the reply carried already, where a candidate before
 *   this one handed the turn on in its stream (`failedEarly`'s `carried`): this one's carry goes on after it
 * @property {readonly import("./agent/still-open.js").FailedWhere[]} [failedBefore]  where the turn failed before this
 *   candidate, on a route with backups: each agent that failed before its output (`failedEarly`'s `where`) and each
 *   provider's model that failed before the next was asked, on its provider's word — a failure of this one's is the
 *   turn's, and Still open says them all (still-open.js `failed`)
 * @property {{ sit: any, prep: any, chain: string | null, rowless: boolean } | null} [mem]  memory's situate/prepare
 *   results for this request, or its session's settings alone where memory left it out, the session the turn's own tools
 *   ride, and whether memory keeps no row of the turn, whose own agent's pictures are then kept on that session
 *   (pipeline/stages/situate.js `turnMemState`)
 * @property {boolean | string} [leftOut]  whether memory leaves the request's chat out (`chatLeftOutOf`): the Memory
 *   setting that does, in its words, or true for Filament's own call, which memory never situates; either way its
 *   agent's session is offered none of memory's tools — a turn whose situate failed is its chat's, which keeps them
 * @property {boolean} [confined]  the request's caller reaches its own project's sessions alone (another machine without
 *   the admin token), and so do memory's tools for its agent — memory situating the request or not
 * @property {boolean} [workerChoices]
 * @property {boolean} [runEvents]  the harness's own turn (HarnessV3-ACP AC1-4): its reply carries the run's events,
 *   and is the agent's words and thoughts alone — the run's cards draw the rest
 * @property {boolean} [unattended]  a harness session's turn nobody is at the page for (Filament's replay of it in a
 *   copy): a request its mode asks about is refused at once (HarnessV4_Overnight_Plan OV-D34)
 * @property {import("../core/wire/flatten.js").PersonBlocks | null} [personBlocks]  the person's words in a mixed message
 * @property {import("../core/turn-by.js").TurnBy | null} [by]  a harness session's turn: who began it, where it is not
 *   the person (core/turn-by.js)
 * @property {{ from: string, text: string, after?: number, held?: { part: string, rest: string } } | null} [handover]  what the
 *   agent the session moved to is handed with its first prompt, from the model that answered last (sessions/reattach.js
 *   `handoverFor`); `after`, the newest turn its session held already, whose own went unhanded; `held`, its task graph's
 *   part and the handover without it, where its history may say the graph already; `text` empty where the move hands
 *   nothing over
 * @property {boolean} [session]  a harness session's own turn, its page's or not: its typed `/compact` is the session's
 *   own compaction (AC5-5)
 * @property {{ upstream: string, sessionId: string, agent: string, tasks: any[], place?: number | null } | null} [ownCycle]  the agent's own
 *   turn (HarnessV3-ACP AC3-9): a cycle it began by itself on the session, which the turn listens to — no prompt
 *   goes out; `place`, its user turn in the chat's history as the session's next prompt counts them
 * @property {((phase: import("../services/session-turns.js").TurnPhase | null) => void) | null} [phase]  the session
 *   turn's phase, on its lock: the agent's steps before its session is up are said on it (HarnessV3-FailurePoints §5.1
 *   item 2)
 * @property {((requestId: string) => void) | null} [named]  the session turn's lock told the request's id as its run
 *   starts, where a page following the session finds the run before the reply's head names it — a reply sent whole
 *   names it only at its end (HarnessV4_Overnight_Plan OV-D33)
 * @property {import("../adapters/agents/turn-bridge.js").Reseed | "ask" | null} [reseed]  a session turn's: how its seed
 *   is made to fit when the agent refuses it for its size (HarnessV3-FailurePoints D9), or `"ask"`: it is not, and the
 *   refusal is the turn's (HarnessV4_Tasks C26)
 * @property {import("../adapters/agents/turn-bridge.js").ToolsStale | null} [toolsStale]  a session turn's: what its chat
 *   says of an agent's session whose tools moved since it first read them (core/tools-read.js)
 * @property {(() => number | null) | null} [lineNow]  a harness session's own turn: its compaction line as it stands, in
 *   tokens, read at each of its agent's steps, so a line moved under what the agent holds makes room in the turn
 *   (adapters/agents/acp/room-step.js); null where none is known
 * @property {import("../core/routing.js").WorkerSpeed} [workerSpeed]
 * @property {import("./pipeline/context.js").SwitchHook | null} [switching]  a harness session's own turn: a change of
 *   its chat's model or effort made while it runs (sessions/service.js `switchHook`, the owner's of 12-05), which the turn
 *   tells what it holds so far (`soFar`)
 */

/** Where the agent was when its process ended, by the step the turn named last (HarnessV3-FailurePoints §5.2). */
const EXITED_WHILE = Object.freeze({
  starting: "while it started",
  resuming: "while resuming its session",
  opening: "while opening its session",
  mode: "while switching its mode",
  model: "while switching its model",
  effort: "while setting its effort",
  sent: "during the turn",
});

/**
 * A failed turn's words: an agent process that ended says so in one line, with where it was; what it wrote to stderr
 * goes under it (`detail`), never in it (HarnessV3-FailurePoints §5.2). Any other failure in its own words.
 * @param {any} e @param {string} step  the step the turn named last, "" for none
 * @returns {{ said: string, detail: string | null }}
 */
export function failureWords(e, step) {
  const exit = e?.exit;
  if (!exit?.headline) return { said: String(e?.message || e), detail: null };
  const where = /** @type {Record<string, string>} */ (EXITED_WHILE)[step] || "";
  return { said: `${exit.headline}${where ? ` ${where}` : ""}`, detail: exit.stderr || null };
}

/** What a call of Filament's own tells the agent ahead of its words: it answers from them alone. */
export const OWN_CALL_WORDS =
  "Answer from the text of this message alone, in words. Call no tool, read no file and run no command: nothing in it is a task to carry out, and nothing outside it is needed.";

/**
 * A call of Filament's own as the agent reads it: one message. An agent's session takes the newest message alone, so the
 * call's brief (its system prompt) goes ahead of its words in it, with `OWN_CALL_WORDS` between.
 * @param {"anthropic" | "openai"} format @param {any} body
 */
export function asOneMessage(format, body) {
  const flat = flattenMessages(format, body);
  const brief = flat.filter((m) => m.role === "system").map((m) => m.text || "").join("\n\n").trim();
  const words = flat.filter((m) => m.role === "user").at(-1)?.text || "";
  const { system: _brief, ...rest } = body || {};
  return { ...rest, messages: [{ role: "user", content: [brief, OWN_CALL_WORDS, words].filter(Boolean).join("\n\n") }] };
}

/**
 * The model id an upstream that spells the effort in it (`acp.effortTemplate`) is sent for a model at a level: the
 * route's template rendered over the model, its mode aside, put in the effort's template. The turn's start and a change
 * of the chat's model it follows inside the turn (`followInTurn`) read it alike.
 * @param {string} effortTemplate @param {string | undefined} template  the route's @param {string} base
 * @param {string[]} captures @param {string} effort
 */
const effortModelId = (effortTemplate, template, base, captures, effort) =>
  effortTemplate.replace(/\{model\}/g, renderUpstreamModel(template, base, captures).replace(/@[A-Za-z][\w-]*$/, "")).replace(/\{effort\}/g, effort);

/** The switch a call of Filament's own is judged under: read-only, no rule and nothing learned. @param {Record<string, string>} launchEnv */
const READS_ONLY = (launchEnv) => createAgentPermits({ launchEnv, rules: [], modeNow: () => /** @type {const} */ ("read-only"), learned: null });

/**
 * Why a request the chat's mode asks about is refused on a turn sent unattended (HarnessV4_Overnight_Plan OV-D34), in
 * the shape a sub-agent's refusal has: the call's line reads "Not run: ask mode, where …, refused it".
 */
export const NOBODY_AT_PAGE = "a turn sent unattended has nobody to ask";

/**
 * How a harness chat's turn sent unattended asks (Filament's replay of the chat in a copy, OV-D34): a request its mode
 * asks about is refused at once, the agent told what to do instead; any other question has the answer nobody gives.
 * @type {import("../adapters/agents/turn-bridge.js").Asker}
 */
const askNobody = async (form) => {
  const tool = form.kind === "permission" ? form.judged?.tool : null;
  if (!tool) return nobodyAnswer(form) ?? { outcome: "cancelled" };
  const words = `Not run: ${tool} needs the developer's approval in this session, and this turn was sent with nobody at the page to ask. Say exactly what you would have run and why instead.`;
  return { outcome: "answered", answers: { permission: { chosen: ["deny"], words } }, reason: NOBODY_AT_PAGE };
};

/**
 * The longest Filament holds what goes into an agent's turn while the agent compacts its own context, where it never
 * says the compaction's end (HarnessV3-TaskGraph-v2 TG2-D56): Claude Code's took 20 to 40 s in the drives.
 */
export const COMPACTING_HOLD_MS = 300_000;

/**
 * How long an ACP agent that left an earlier-round shell command running in the background may sit silent after a later
 * model call finishes before Filament treats it as idle waiting on that command, marks the turn waiting, and lets queued
 * developer steers and sub-agent reports wake it directly (`armBgIdle`). Long enough that a slow Stop hook spawning its
 * relay on a normal turn end does not trigger falsely.
 */
export const BG_TASK_IDLE_MS = 10_000;

/**
 * The longest a wait of the agent's that the developer's message ended holds its answer for the message to go to the
 * agent (HarnessV4_Tasks C34): the answer says Filament hands it over next.
 */
const HAND_OVER_MS = 2_000;
/** The most coding-agent sessions whose subfolders' told instruction files Filament keeps (`foldersTold`). */
const FOLDER_SESSIONS = 500;
/** Claude Code's tools that read or write the file their input names (`file_path`, a notebook's `notebook_path`). */
const CLAUDE_FILE_TOOLS = new Set(["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"]);
/**
 * The agent's own calls that write or edit the file their `file_path` names, each as the loop's write or edit: Claude
 * Code's tools, and Codex's file changes, which come as the loop's (core/codex-items.js `fileCall`). The language server
 * is asked of the file after (MT-05).
 * @type {ReadonlyMap<string, "write" | "edit">}
 */
const AGENT_WRITES = new Map([["Write", "write"], ["Edit", "edit"], ["MultiEdit", "edit"], ["write", "write"], ["edit", "edit"]]);
/**
 * How far a file's written time may fall before the call that wrote it was first seen: a file system keeps the time to
 * its own step (FAT's is two seconds), and a call announced and ended in one event is first seen after its write.
 */
const WRITTEN_SLACK_MS = 2_000;
/**
 * Whether a file is there and was written since `at` (`WRITTEN_SLACK_MS`): what a call that named it did to it, as
 * the file says. One that cannot be read says nothing was written. @param {string} file @param {number} at
 */
const writtenSince = (file, at) => {
  try {
    const st = statSync(file, { throwIfNoEntry: false });
    return !!st?.isFile() && st.mtimeMs >= at - WRITTEN_SLACK_MS;
  } catch {
    return false;
  }
};
/** A call's input as JSON with its objects' keys in order: two inputs that say the same are the same words. @param {unknown} v */
const canonical = (v) =>
  JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

/**
 * The prompt block that names the skills a session is owed where it begins from Filament's copy of the chat (`turn`,
 * `seedBlocks`): beside what is open there, as what comes back after a compaction names them in one block.
 */
const SKILLS_BACK_BLOCK = "skills-back";
/**
 * The events that are the agent at work on its prompt: its words, its thoughts, its calls, its plan, its own compaction,
 * a sub-agent of its own, a call's question, a write or a command Filament served it (`served`, acp/bridge.js). A count
 * of its context, a step of the bridge's or a note is none — a plan's window used up is counted before the prompt fails.
 */
const AGENT_WORKS = new Set(["text", "thought", "tool", "plan", "compaction", "subagent", "ask", "served"]);
/**
 * The events of an agent's turn that are no act of its: what it says of its session's setup and its counts, before and
 * beside its work — a step of the bridge's, a count of its context, a note for the record, its session, its options and
 * commands, what Filament read of an update and what it could not, what it tells the person beside its answer (a model
 * fallback, Fast mode turned off) —, and its thoughts, which change nothing: what of them went out began the reply's
 * message (`started`). Any other is the agent acting — a call, a plan, a question, a picture, its words, a write or a
 * command Filament served it whether or not it said a call of it (`served`), an update of a kind Filament does not draw,
 * which may be any of these (`undrawn`, acp/updates.js) —, which hands the turn on to no backup (`mayHandOn`), as a call
 * of Filament's own tools does as its server takes it (`toolsAt.served`) and a note of the person's it took (`settled`).
 */
const NO_ACTS = new Set(["step", "usage", "note", "session", "config", "commands", "info", "raw", "unhandled", "thought", "agent-notice"]);

/**
 * Whether what the developer types waits in Filament for the agent's next call, theirs to change or take back until
 * then (HarnessV4_Tasks C34): where the agent takes words into its running turn, queued at it or live — not where
 * Filament cancels its turn at its next step (`next`), whose words wait for that step in Filament already, nor where it
 * takes none (`none`).
 * @param {Steer | null} steer
 */
const holds = (steer) => !!steer && (steer.at === "queued" || steer.at === "live");

/**
 * What the agent's own compaction in a turn that handed no summary over gives its pointer row (sessions/agent-copy.js
 * `followOwnCompaction`): its cut and figures, its own id for it, and the first call counted after it.
 * @param {any} cut  the run's word on it (app/agent-run.js `archive`'s `cut`)
 */
const pointedOf = (cut) => ({
  summary: "", cutAfter: cut.cutAfter ?? null, ...(cut.earlier ? { earlier: cut.earlier } : {}), before: cut.before, after: cut.after, ms: cut.ms,
  ...(cut.compactionId ? { compactionId: cut.compactionId } : {}), ...(cut.bare ? { bare: true } : {}), ...(cut.next ? { next: cut.next } : {}),
});

/**
 * What a model's name is read by beyond the model, each mark with what it names (the security review of f-fence):
 * `@<mode>` at its end, the coding agent's mode for the turn and its session's after, kept over the mode that asks
 * (acp/configure.js, cursor-sdk.js); `#<id or title words>`, one of the coding agent's sessions here, resumed in its
 * own folder (acp/bridge.js `findSession`); `$`, which a route's template reads as its own words (core/routing.js
 * `renderUpstreamModel`). The suffixes of an effort (`-high`) and of speed (`-fast`, core/shaping.js
 * `parseModelSuffix`) and a provider's `/` are the model's own. Another machine's agents' chat takes a model without
 * any (`turn` below; http/admin/remote.js `agentModelRefusal` at their door); the person's own chats keep them.
 * @type {Readonly<Record<string, string>>}
 */
export const MODEL_MARKS = Object.freeze({ "@": "a coding agent's mode", "#": "one of a coding agent's sessions here", $: "a route's own words" });

/**
 * Whether a coding agent's turn looks for a change of the chat's model or effort to follow at a step of its own (the
 * turn's `moveIfAsked`): a change the person said step to waits (`SwitchHook.asked`, which weighs nothing), none is
 * under way (`taking`), and the agent is between steps of its own (`quiet`, which reads every call of the turn so far).
 * Read in that order, as the end of each of the agent's calls asks it: a turn with no change waiting reads none of its
 * calls (the review of 12-06: a turn of 10,000 calls read all its calls at each one's end, and weighed its switch too).
 * @param {import("./pipeline/context.js").SwitchHook | null} switching @param {boolean} taking @param {() => boolean} quiet
 */
export const stepLooks = (switching, taking, quiet) => !!switching && !taking && switching.asked() && quiet();

/**
 * The agent path, built once per app.
 * @param {AppDeps} deps
 */
export function createAcpTurn(deps) {
  const { config, log, usage, memory, health, destination, finish, agentHeartbeatMs, runs, events, liveWords } = deps;
  const selfBase = deps.selfBase || (() => selfAddress(config().server));
  /**
   * The skills each coding agent had loaded with Filament's skill tool as it last compacted its own context, until what
   * comes back after it went (c-skills): kept with its chat, by whose session compacted (agent/skills-back.js) — a
   * restart keeps them as it keeps that the compaction is still unsaid, and a sub-agent's run has its own.
   */
  const skillsBack = createSkillsBack({ archive: () => memory.archive });
  /**
   * The environment of each session whose agent's own program says less of it (SS-16), captured on its first turn and
   * then the same bytes every turn, as the loop's (agent/turn.js): a chat's agent's kept on its chain, shared with the
   * loop's should the chat move between them; a sub-agent's held here for its run's folder.
   */
  const environments = deps.environment ? createEnvironmentKeeper({ capture: deps.environment }) : null;
  /**
   * The files each chat's coding agent read or wrote with its own tools, as Filament saw them then, by the chat's chain
   * (c-news): those that changed since are named at its next turn's start, as the loop's are told (hands.js sightings).
   */
  const agentSightings = createSightingsKeeper();
  /**
   * The subfolders' instruction files each coding agent's session holds as Filament told them (MT-08, instructions.js
   * `folderNoteHead`), by the chat, the run it serves and its session: each told once while its session holds it — its
   * own compaction lets go of them, a new session holds none, and a restart of Filament tells each once more. The newest
   * FOLDER_SESSIONS are kept. @type {Map<string, Set<string>>}
   */
  const foldersTold = new Map();
  /**
   * The sightings among them that an agent took before the chat moved to another: the agent it moved to read none of
   * those files, so a change behind one is told it as the chat's, never as a file it read (stale.js `staleNames`,
   * `moved`; the review of 11-11). A sighting its own read or write takes is its own. @type {WeakSet<object>}
   */
  const sightedBefore = new WeakSet();
  /**
   * The move each chat's sightings were last set aside at, by the chat's chain: a handover still owed at a second turn —
   * its first prompt went as the agent's own command — sets nothing aside the agent saw since. @type {Map<string, string>}
   */
  const movedAt = new Map();
  /**
   * The chat moved to this agent (`handover`): what its agent before saw is set aside, once a move.
   * @param {string} chain @param {import("../adapters/tools/hands.js").Sightings} seen @param {{ from: string, after?: number }} handover
   */
  const setAside = (chain, seen, handover) => {
    const at = `${handover.from}\n${handover.after ?? ""}`;
    if (movedAt.get(chain) !== at) for (const v of seen.values()) sightedBefore.add(v);
    movedAt.delete(chain);
    movedAt.set(chain, at);
    if (movedAt.size > SIGHTING_AGENTS_LIMIT) movedAt.delete(/** @type {string} */ (movedAt.keys().next().value));
  };
  /**
   * The files a chat's agent saw that changed since (hands.js `peekSightings`), as its turn's start names them — its own
   * as files it read, those set aside at a move as the chat's —, and `commit`, which moves their sightings once the
   * prompt that names them went out. Nothing of the look outlives this but `commit`, and that lets go of the rest once
   * called: a turn may run for hours, and what each changed file held and holds stayed with it (the review of 11-11).
   * @param {import("../adapters/tools/hands.js").Sightings} seen @param {string} root
   * @returns {Promise<{ names: string, commit: () => void }>}
   */
  const newsOf = async (seen, root) => {
    const aside = new Set([...seen.values()].filter((v) => sightedBefore.has(v)).map((v) => v.abs));
    const looked = await peekSightings(seen);
    const names = [staleNames(looked.changes.filter((c) => !aside.has(c.abs)), { root }), staleNames(looked.changes.filter((c) => aside.has(c.abs)), { root, moved: true })].filter(Boolean).join("\n\n");
    /** @type {(() => void) | null} */
    let move = looked.commit;
    return {
      names,
      commit: () => {
        if (!move) return;
        // A sighting set aside stays so once it moved to the file as it is now: the agent was told of it, and read nothing.
        const kept = [...seen].filter(([, v]) => sightedBefore.has(v)).map(([k]) => k);
        move();
        move = null;
        for (const k of kept) {
          const now = seen.get(k);
          if (now) sightedBefore.add(now);
        }
      },
    };
  };

  /**
   * @param {AcpTurnArgs} args
   * @returns {Promise<{ failedEarly: true, error: string, reason?: string, detail?: string | null, carried?: number, run?: { status: string, summary: Record<string, any> }, spent?: any, where?: import("./agent/still-open.js").FailedWhere[] } | void>}  `failedEarly`
   *   hands the request to the next candidate, with the failure's headline and what the agent wrote as it ended — and
   *   the newest of the run's events its stream carried (`carried`), the run's end as this agent would have said it
   *   where the run stays open for the next agent (`run`), what it spent, where it reported any (`spent`: its
   *   upstream and model, the failure, its tokens priced, its `acp`), and where the turn failed (`where`: before, and
   *   here on its provider's word), for the next to carry on
   */
  async function turn({
    res,
    format,
    body,
    raw,
    inboundHeaders,
    requested,
    route,
    candidate,
    upstream,
    rec,
    clientAbort,
    accountRoute = null,
    isLast = true,
    nextAgent = false,
    runOpen = false,
    carried: carriedBefore = 0,
    failedBefore = [],
    mem = null,
    leftOut = false,
    confined = false,
    runEvents = false,
    workerChoices = false,
    unattended = false,
    by: beganBy = null,
    personBlocks = null,
    handover = null,
    session = false,
    ownCycle = null,
    phase = null,
    named = null,
    reseed = null,
    toolsStale = null,
    lineNow = null,
    workerSpeed,
    switching = null,
  }) {
    const startedAt = Date.now();
    // A call of Filament's own to the agent's model (HarnessV4_Tasks C33: memory's, a summary's writer among them). The
    // agent answers it in words, in a session of its own that the call's end lets go of: never a command or a client's
    // housekeeping, its brief said with its words, nothing of Filament's said into its answer, what it asks to do
    // judged at read-only, and Filament's tools left out. The header is house-only, so a client cannot claim it.
    const ownCall = !!rec.memoryFor;
    // Host mode (HarnessV3-ACP AC6-1): the registry launched this request as a sub-agent's run and says what the run
    // is. The header is house-only, so a client cannot claim it. A sub-agent's run has no other candidate: a model
    // behind its agent's fallback would answer its brief without hands.
    const registry = deps.subagents || null;
    const saId = String(inboundHeaders["x-filament-subagent"] || "");
    const host = saId ? registry?.hostOf(saId) || null : null;
    if (saId && !host) {
      const said = `no sub-agent ${saId} is waiting for its run`;
      sendJson(res, 409, errorBody(format, 409, said));
      finish(rec, { status: "error", httpStatus: 409, error: said });
      return;
    }
    if (host) isLast = true;
    // Another machine's agents' chat (`meta.agentDevice`, the chat's own or the one its sub-agent runs for) takes its
    // model by its name alone (`MODEL_MARKS`): their door refuses the marks, and a sub-agent its agent launched on a
    // name that routes as written (core/model-choice.js `routedAsNamed`) is refused them here. `agentDevice`: the id of
    // their device; null for any other chat. A meta that cannot be read is read as theirs (`UNREAD_DEVICE`), as turn.js
    // and server.js read it.
    let remoteWorker = false;
    const agentDevice = (() => {
      const chat = chainRefOf(inboundHeaders) || String(mem?.chain || "");
      try {
        const meta = chat ? memory?.archive?.metaOf(chat, ["agentDevice", "agentWorker"]) : null;
        if (typeof meta?.agentDevice !== "string") return null;
        remoteWorker = meta.agentWorker === true && !!chainRefOf(inboundHeaders);
        return meta.agentDevice;
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} remote: whether chat ${chat} was started by another machine's agents could not be read (${e?.message || e}): its turn runs as theirs`);
        return UNREAD_DEVICE;
      }
    })();
    const theirs = agentDevice !== null;
    // Only the house, the registry or a paired machine's recorded worker start can set a helper's purpose.
    const sessionPurpose = ownCall ? "job" : host || remoteWorker ? "worker" : "chat";
    const peerSpeed = remoteWorker && !host ? workerSpeed : undefined;
    // How the folder rules judge its folders (turn.js `folderVerdict`): Filament's copies folder is a root for their chat
    // alone, and for a chat of the person's the copy placed for it (`deps.ownCopy`) alone.
    const whose = { person: !theirs, copy: theirs ? "" : deps.ownCopy?.(chainRefOf(inboundHeaders) || String(mem?.chain || "")) || "" };
    // Under Full control (devices.js `fullControl`, read once for the turn) their chat runs as the person's own: the
    // coding agent opens with the person's settings, MCP servers and skills, and Filament's tools reach past its folder.
    // No machine of this Filament's is offered it all the same (`launchOffer`).
    const fenced = theirs && !fullControl(deps.devices ?? null, agentDevice);
    const mark = theirs ? [...String(body.model || "")].find((c) => Object.hasOwn(MODEL_MARKS, c)) : null;
    if (mark) {
      const said = `another machine's agents' chat runs on a model named alone: "${mark}" in ${body.model} names ${MODEL_MARKS[mark]}`;
      sendJson(res, 400, errorBody(format, 400, said));
      finish(rec, { status: "error", httpStatus: 400, error: said });
      return;
    }
    // A coding agent here works on this machine's person's sign-in: their chat, or its sub-agent, runs on one while
    // their device's grant `codingAgents` is on, or Full control, which holds it (services/devices.js `heldGrant`), read
    // as it stands — refused before the agent starts, for a revoked device too. A call of Filament's own for their chat
    // (`ownCall`: memory's, a summary's) is no turn of theirs.
    if (theirs && !ownCall) {
      const device = deps.devices?.get?.(agentDevice) ?? null;
      if (!device || device.revokedAt != null || !heldGrant(device, "codingAgents")) {
        const who = device?.name || "another machine's agents";
        const said = `${who} may not use coding agents here: ${body.model} is ${upstream.name || upstream.id}, a coding agent on this machine's own sign-in. "Coding agents", pressed on their machine's card in Settings › Remote access › Machines on this machine, lets them.`;
        sendJson(res, 403, errorBody(format, 403, said));
        finish(rec, { status: "error", httpStatus: 403, error: said });
        return;
      }
    }
    // Cursor model ids legitimately end in -high/-xhigh, so render from the unstripped name when the same route matches it
    // — read by the one rule that weighs and holds a mode too (engine.js `agentTurnModel`), so they read this name.
    const template = candidate?.upstreamModel ?? route.upstreamModel;
    const sent = /** @type {NonNullable<ReturnType<typeof agentTurnModel>>} */ (agentTurnModel(config(), body.model, { base: requested.base, route, template }));
    let modelId = sent.model;
    // The name the turn runs on as the chat names models: the one it was asked by, or one a change the turn follows inside
    // it names (`takeSwitch`, the owner's of 12-05). What its outcome, a failure's record, its row, and what it launches
    // from a switch on name.
    let nameNow = String(body.model || "");
    // The model as Filament's window lookup names it (routing's placeOfName: the route's template over the parsed name):
    // where the window the agent names is kept.
    // A change of the chat's model the turn follows inside it moves it (`followSwitch`).
    let windowName = renderUpstreamModel(template, requested.base, route.captures || []) || requested.base;
    // A call of Filament's own hears the model this agent is sent, by the name its failure is kept under: its reply names
    // the agent alone.
    callWaits.asked(String(inboundHeaders["x-filament-call"] || ""), { provider: upstream.id, model: windowName });
    // A side agent's compaction line (`sideLineOf`): the default share of its agent's window up to the ceiling its launch
    // read (`host.lineMost`), never its session's — handed to an agent that takes a line of its own (Claude Code's
    // auto-compact window, HarnessV4_Tasks A3; Codex's auto-compact limit); any other compacts at its own point. The same
    // at every exchange, a setting changed since or not: a new line would open the agent's session again. None while
    // nobody knows the window: the agent's first turn names it.
    const sideKnown = host ? sessionWindowFor(config(), body.model, null) : null;
    const sideWindow = sideKnown?.tokens ?? null;
    const agentHeaders = host && sideWindow ? { ...inboundHeaders, [LINE_HEADER]: String(sideLineOf(sideWindow, host.lineMost)) } : inboundHeaders;
    // `claude-code/sonnet#3716601d`: continue the agent's own session whose id starts with that text.
    /** @type {string | null} */
    const resumeSessionId = sessionPurpose === "chat" ? sent.resume : null;
    // `cursor/composer-2.5@plan`: the part after @ selects the agent mode for this turn (and the rest of the session).
    /** @type {string | null} */
    let modeOverride = sent.mode;
    // A sub-agent's run asks as its chat does (the re-read of 11-11). The mode its model's name asks for is taken where
    // the agent asks or plans in it (`modeAsks`), or where its chat's own model names the same mode on this agent: a
    // press set that name (http/admin/press.js). Any other came by a row that is no press — a launch's model, a pool's,
    // a card's, a team's, the main agent's own tool — and would have its agent ask nobody, whatever its chat's switch
    // says: the run goes on in the mode its chat's turns run in, and its record says so. The chat's mode is the one its
    // turns set, as rendered (`agentTurnModel`), never read off its name (the second read of 11-12): a route's own model
    // may set one the name does not show, or drop one it does.
    if (host && modeOverride && !modeAsks(modeOverride, upstream.acp || {})) {
      const own = agentTurnModel(config(), String(mem?.sit?.settings?.model?.name || ""));
      const ownMode = own && own.upstream === upstream.id ? own.mode : null;
      if (ownMode !== modeOverride) {
        (rec.priorChanges ||= []).push(`acp: mode ${modeOverride} not taken from its model's name (${body.model}): a sub-agent's run asks as its chat does, and only its chat's own model names a mode in which its agent asks less`);
        modeOverride = null;
      }
    }
    // an effort suffix hidden behind `#id` was not visible to the generic suffix parser
    if (sent.resume && !requested.suffixEffort) {
      const em = /-(low|medium|high|xhigh|max)$/i.exec(modelId);
      if (em) {
        requested = { ...requested, suffixEffort: em[1].toLowerCase() };
        modelId = modelId.slice(0, em.index);
      }
    }
    const acp = upstream.acp || {};
    const dest = destination(upstream);
    if (!dest?.agent) return { failedEarly: true, error: `${upstream.id} runs no agent turns` };
    const bridge = dest.agent; // an ACP process, Codex's app-server, or Cursor's SDK in-process
    if (ownCycle && !bridge.listen) return { failedEarly: true, error: `${upstream.id} shows no turns its agent begins by itself` };
    const agentName = (upstream.name || upstream.id).replace(" (agent via ACP)", "");
    /**
     * The agent compacted its own context during the harness's turn (HarnessV4_Tasks C28): Filament's copy of the chat
     * starts from the summary it handed over, written once the turn's work is archived. Where it handed none, the copy
     * starts at its cut all the same, a pointer in the summary's place (the lead's X12 A of 12-16; sessions/agent-copy.js
     * `followOwnCompaction`), the turn whole where its cut is not known — never for one Filament only inferred from a
     * drop in what the agent held. Where its session held less than the whole chat (`partial`), the copy keeps the turn
     * whole: its summary is not the chat's. The turn keeps that the agent compacted in it, with its cut
     * (`meta.ownCompaction`). For one after the turn,
     * the turn keeps the marks of its newest messages in the agent's own conversation (`meta.keptMarks`), which place
     * what that one keeps whole of it (sessions/compactor.js `own`).
     * @param {ReturnType<NonNullable<ReturnType<typeof createAgentRun>["agent"]>["archive"]>} own
     * @param {{ chain: string, turn: number }} at
     */
    const followCompaction = (own, at) => {
      // The turn next to the agent's own compaction, in the session it compacted, counts in its first request what that
      // session held after it: the row's estimate gives way to it (the lead's X14b).
      const session = run.facts?.sessionId ?? null;
      ownCounted({ archive: memory.archive, chainId: at.chain, upstream: upstream.id, session, turn: Number(memory.archive.getTurn(at.turn)?.n) || 0, call: run.agent?.firstCall() ?? null });
      const blockAfter = deps.sessions?.blockAfterOwn ? (/** @type {number} */ toTurn, /** @type {any} */ cut) => /** @type {any} */ (deps.sessions).blockAfterOwn(at.chain, toTurn, cut) : null;
      // The agent's own share of its context, for what its session held after a compaction no request in the turn counted.
      const share = agentOwn(upstream.id, cwdHint, windowName)?.own ?? null;
      const row = own.compacted ? followOwnCompaction({ archive: memory.archive, chainId: at.chain, turnId: at.turn, by: agentName, upstream: upstream.id, model: modelId, share, session, compacted: own.compacted, blockAfter }) : null;
      const cut = own.cut || null;
      const pointer = own.left === "unsaid" && cut && !cut.inferred
        ? followOwnCompaction({ archive: memory.archive, chainId: at.chain, turnId: at.turn, by: agentName, upstream: upstream.id, model: modelId, pointer: true, share, session, compacted: pointedOf(cut), blockAfter })
        : null;
      // Its cut is named, null where it came before any call of the turn: a mark that names none is one written before
      // the copy followed such a compaction (sessions/agent-copy.js `markUnkept`).
      if (own.left) memory.archive.mergeTurnMeta(at.turn, { ownCompaction: { by: agentName, left: own.left, cutAfter: cut?.cutAfter ?? null, ...(cut?.inferred ? { inferred: true } : {}) } });
      if (own.ends.length || own.commandEnds || own.filamentWork) memory.archive.mergeTurnMeta(at.turn, {
        filamentWork: own.filamentWork,
        workAuthors: own.workAuthors,
        ...(own.workAlone ? { workAlone: own.workAlone } : {}),
        ...(own.ends.length ? { keptMarks: own.ends } : {}),
        ...(own.commandEnds ? { commandEnds: own.commandEnds } : {}),
      });
      const copy = "Filament's copy keeps the turns as they were";
      const said = [
        row && `acp: ${agentName} compacted its own context during the turn and handed its summary over: Filament's copy of the chat starts from that summary, then ${row.kept ? `what it kept whole from turn ${row.kept} on` : "this turn from there on"}`,
        own.left === "partial" && `acp: ${agentName} compacted its own context during the turn, in a session that held less than the whole chat: its summary is not the chat's — ${copy}`,
        own.left === "unsaid" && (pointer
          ? `acp: ${agentName} compacted its own context during the turn and handed no summary over: Filament's copy of the chat starts at that point all the same, ${pointer.kept != null || cut?.cutAfter != null ? "this turn from there on" : "this turn whole, as it came before any call of the turn"}; the turns before it are in the archive`
          : cut?.inferred
            ? `acp: what ${agentName} held fell during the turn, with no compaction it said: ${copy}`
            : `acp: ${agentName} compacted its own context during the turn and handed no summary over: ${copy}`),
      ].filter(Boolean);
      if (said.length) (rec.changes ||= []).push(...said);
    };
    // What the turn gives the agent's session besides the person's words (HarnessV3-ACP AC4-1 to AC4-5): memory's
    // blocks, taken from a copy of the request the agent alone reads — a candidate after it that is no agent gets
    // the request as memory prepared it — and the task graph's words. Filament's own
    // tools stand in the session and turn the request opened.
    // A sub-agent's run is no planner of the session's graph, and what its memory tools keep is filed on the turn that
    // launched it, as the loop's host files it. The graph is a harness chat's own turn's (one the session composed, never
    // Filament's own call): an outside client's request is not reshaped by it (V4-D105).
    // The session Filament's tools stand in: memory's chain where its prepare names it, else the session the request
    // belongs to — where memory left the turn out (D4 of 11-01), or its prepare failed before it opened the turn. Where
    // memory leaves the chat out (`keptOut`: a Memory setting or Filament's own call) the
    // agent's session is offered none of memory's tools; a turn whose situate failed is its chat's, and is offered them
    // as the chat's other turns are. A chat whose own settings switch memory's tools off (`memory.tools`, which every
    // engine obeys) is offered none either: another machine's agents' chat among them, which no other chat's memory
    // reaches (the remote-agents plan's f-fence).
    const graphs = deps.graphs || null;
    const memChain = mem?.chain || null;
    const keptOut = !!leftOut || mem?.sit?.settings?.memory?.tools === false;
    const graphOn = !host && !ownCall && !!mem?.sit?.composed && !!memChain && !!graphs;
    // The card the chat runs as (`model.meta`): an orchestrator preset, or a worker card as a Custom agent (the owner's of
    // 12-11), on a plain harness chat turn (never a sub-agent or an own call). Fail closed to read-only if the referenced
    // card is missing (deleted) or the chat was started as a shared-folder read-only orchestrator (`meta.readOnlyMeta`);
    // a read-only orchestrator holds its turns to reading, while a Custom agent's level is no limit: the chat's mode decides.
    const metaTag = !host && !ownCall ? sessionMetaOf(mem?.sit?.settings) : null;
    const metaCard = metaTag ? deps.agentCards?.find(metaTag) || null : null;
    const activeMeta = metaCard;
    const pinnedReadOnly = !!(memChain && memory.archive?.metaOf?.(memChain, ["readOnlyMeta"])?.readOnlyMeta);
    if (metaTag && !activeMeta) (rec.priorChanges ||= []).push(`acp: the agent "${metaTag}" the chat runs as was not found: holding this turn to reading`);
    const metaReadOnly = (activeMeta?.meta === true && activeMeta.may === "read") || (!!metaTag && !activeMeta) || pinnedReadOnly;
    if (activeMeta) (rec.priorChanges ||= []).push(`acp: ${activeMeta.meta ? "orchestrator" : "Custom agent"} ${activeMeta.name} (model.meta): ${metaReadOnly ? "read-only, holding its own tools and sub-agents to reading" : "follows the chat's permission mode"}`);
    // An orchestrator that changes no file (`may: "read"`) holds each turn it leads to reading: its own requests, and the
    // workers and the graph its turn opens, whatever the chat's own mode says. Any other turn's mode is the one its
    // request names, else the session's at each call.
    const modeAsked = metaReadOnly ? "read-only" : inboundHeaders["x-filament-permissions"];
    // A sub-agent that may only read reads where the mode it reads under lets a read land: its launching turn's, else
    // the chat's (turn.js `sessionMode`'s `readsAs`). So does a read-only orchestrator (`metaReads`): its own commands
    // that only read, and each launch of its turn that may only read, under the mode the turn's request names, else the
    // chat's — changing nothing more. Fenced, it reads inside its folder alone.
    const metaReads = !fenced && metaReadOnly ? sessionMode({ config, archive: null, chain: null, sit: null, header: inboundHeaders["x-filament-permissions"] }).fixed : undefined;
    const readsAs = fenced ? undefined : host?.may === "read" ? (host.readsAs ?? null) : metaReads;
    // What the session offers its agent of Filament's sub-agents (HarnessV4_Tasks E12 step 2, E15 step 3): the saved
    // agents its agent may ask. A harness chat's own turn (one the session composed) is given Filament's agent and wait
    // whatever its session names — a launch's model falls back to the agent's own (the owner's of 11-06) — while an outside
    // client's session has no page to show a launch on, a sub-agent launches none, and a call of Filament's own takes no
    // tools. Every such turn holds the loop's door into
    // the registry, tools or none (`openLaunch`): what the developer's own sub-agents send the session's agent reaches
    // the turn that runs.
    // Keep the coding agent's MCP agent tool schema invariant across mid-chat orchestrator switches (`meta: false`):
    // orchestrator-specific askable cards ride `metaContextText` and `askLine` and are accepted via `saved_agent`.
    const offer = mem?.sit?.composed && !host && !ownCall && memChain && registry ? registry.offer(memChain, { meta: false }) : null;
    // Whether its own sub-agent tool is held back beside Filament's (toolset.js `CLAUDE_OWN_AGENTS`) is the bridge's to
    // say as it opens the session: the agent declares the adapter that holds it as it starts, which may be after now.
    // Its agent tool takes machine wherever the chat may send work to a machine of this Filament's (the remote-agents
    // plan's s-tools): a fact of the chat, never of what is paired now, so a pairing moves no tool (a18b) — the machines
    // paired, read once for the turn, are named beside it (`paired`). Another machine's agents' chat takes none: what
    // this Filament keeps there is for the person's agents.
    const launchOffer = offer ? (!theirs ? { ...offer, machines: true, paired: agentsMachines(deps.machines) } : offer) : null;
    // A turn the session holds to reading: a /plan's and an answer it waits on, a watcher's wake that reads, a turn of
    // Filament's own while a plan waits, an orchestrator's that changes no file.
    const heldToReading = sessionMode({ config, archive: null, chain: null, sit: null, header: modeAsked }).fixed === "read-only";
    // Nor does a turn held to reading — a /plan's and an answer it waits on, a watcher's wake that reads, a turn of
    // Filament's own while a plan waits, an orchestrator's that changes no file — take a mode from its model's name in which its
    // agent asks nobody (the second read of 11-12: a /plan's turn in a chat on `…@bypassPermissions` set its agent to that
    // mode, and the switch that holds the turn heard of no call): its agent asks, as the chat's own turns ask
    // (acp/configure.js), and the record says so. A mode in which it asks or plans is taken as named.
    if (modeOverride && !modeAsks(modeOverride, acp) && heldToReading) {
      (rec.priorChanges ||= []).push(`acp: mode ${modeOverride} not taken from its model's name (${body.model}): the turn is held to reading, and in that mode its agent asks nobody`);
      modeOverride = null;
    }
    if (ownCall) body = asOneMessage(format, body);
    // The chat moved to another place since its last turn (HarnessV4_Git_Plan GW-D72): its agent, in a new session in
    // the new folder, hears where it works now with this prompt, until a turn runs to its end. Its moves alone are read
    // of the chat's meta, at every turn.
    const moved = !host && !ownCall && !!mem?.sit?.composed && memChain ? moveNote(memory.archive?.metaOf(memChain, ["moves"])) : null;
    // The chat's skills for its agent (HarnessV4_Skills_Plan S1-1 to S1-3): a harness chat's folders and plugins on,
    // less those the agent loads from its own folders — the chat's and the one it works in. Read as the turn opens for
    // the words that name them; the skill tool reads them again at each call. Another machine's agents' chat has none: the
    // Library and the plugins are the person's.
    const chatCwd = String(inboundHeaders["x-filament-cwd"] || mem?.sit?.project?.cwd || "");
    const workCwd = String(host?.workdir || chatCwd);
    const setChain = chainRefOf(inboundHeaders) || memChain;
    const setId = !ownCall && (host?.worktreeSet || (setChain && memory?.archive?.worktreeSetOf?.(setChain)));
    // A chain named by id (the harness's sessions) is the agent conversation's name, as it is the loop's: a client
    // that names neither is told apart by its first message. A sub-agent's is its own, never its session's: a
    // follow-up goes on in it, the agent holding all it read (AC6-D2).
    const chainRef = chainRefOf(inboundHeaders);
    // A client's own id never stands in for one of Filament's: one that takes their form is marked the client's, so it
    // shares no chat's agent session, door or kept answers (s6 g-results' review).
    const fromClient = clientConversationId(inboundHeaders);
    const conversationId = ownCall ? `own:${rec.id}` : host ? `subagent:${host.id}` : chainRef ? `chain:${chainRef}` : fromClient && /^(chain|subagent|own|turn|client):/i.test(fromClient) ? `client:${fromClient}` : fromClient;
    // A plugin the agent's own program has on (plug-twice: Claude Code's own settings) offers its skills and starts its
    // connectors there itself, and runs its hooks where its settings let it: the turn's settings leave out what Filament
    // would join of it a second time, said on the record. Its program reads them as its session opens and holds them
    // until it opens again: a session open now goes by what it read (the bridge's `pluginsHeld`, kept as it opened from
    // `toolsAt.ownPlugins`), a turn that opens one by what it will read now. A chat's own turn keeps it on the chat for its
    // print and its skill tool (`meta.agentPlugins`). This turn's alone: a request handed to its next candidate
    // (`failedEarly`) goes as it came.
    /** The environment the agent starts with, built once for plugin detection and instruction reading. */
    const launchEnv = agentEnv(agentLaunchEnv(upstream), upstream.acp?.envRemove).env;
    /** @type {import("./agent-plugins.js").OwnPlugins | null} */
    let ownPlugins = null;
    if (mem?.sit?.composed && mem.sit.settings && !ownCall && readsOwnPlugins(upstream)) {
      const own = bridge.pluginsHeld?.({ upstream, format, body, cwdHint: host?.workdir || inboundHeaders["x-filament-cwd"], conversationId }) ?? agentOwnPlugins(upstream, { cwd: workCwd, fenced, env: launchEnv });
      ownPlugins = own;
      const given = withoutPlugins(mem.sit.settings, own);
      if (given.left.length) {
        mem = { ...mem, sit: { ...mem.sit, settings: given.doc } };
        for (const id of given.left) (rec.priorChanges ||= []).push(`acp: plugins — ${leftWords(id, own.hooks)}`);
      }
      if (!host && memChain) {
        try {
          if (!samePlugins(ownPluginsOf(memory.archive?.metaOf(memChain, ["agentPlugins"])?.agentPlugins, upstream.id), own)) memory.archive?.mergeMeta?.(memChain, { agentPlugins: { agent: upstream.id, ...own } });
        } catch (/** @type {any} */ e) {
          log("warn", `${rec.id} plugins: what ${upstream.id} runs itself could not be kept on chat ${memChain} (${e?.message || e})`);
        }
      }
    }
    const agentSkills =
      mem?.sit?.composed && !ownCall && !fenced && memChain && chatCwd && mem?.sit?.settings
        ? skillsForAgent(loadSkills(mem.sit.settings), [...new Set([...agentSkillFolders(upstream, chatCwd), ...agentSkillFolders(upstream, workCwd)])])
        : null;
    // Filament's skill tool, served where the Library or the plugins on hold a skill: an agent's own On demand skills are
    // named to load with it, and given whole where it is not (agent/card-skills.js).
    const skillToolOn = !!agentSkills && agentSkills.skills.length + agentSkills.library.length > 0;
    // `off`: the loop's tools a harness chat's person switched off (`loop.tools`), which its session is opened without
    // where the agent holds them back, and named (k13, SS-28): the loop's own go without them too, its sub-agents with it.
    const switchedOff = mem?.sit?.composed && !ownCall ? disabledTools(loopConfig(config().agentLoop || {}, mem?.sit?.settings?.loop || null).tools) : [];
    // Whether the session has Filament's tools, recall's among them (the owner's of 11-08): as the agent declared on
    // starting, where the turn has not opened it yet — an agent that declares no HTTP MCP server is offered Filament's
    // through the relay over stdio, where the install holds it, and else none (toolset.js `mcpOk`); once it has, as its
    // bridge says (`ownTools`). An agent never seen yet is taken to have them, as every bridge offers them where it can.
    const declaredOwn = () => {
      const p = deps.agentProfile?.(upstream.id);
      return !p?.mcp?.declared || p.mcp.http === true || relayHere();
    };
    // Whether that tool reaches the agent — not switched off in the chat, and Filament's tools there — for the words its
    // card's skills are said in: an On demand one is named to load with it only where it can be, else given whole.
    const skillToolReaches = skillToolOn && !switchedOff.includes(SKILL_TOOL_NAME) && declaredOwn();
    // Filament's co-author line on a commit (Settings › Agent loop's `sessions.commitTrailer`, the owner's of 11-10): asked
    // of a harness chat's agent and the agents it sends, never of Filament's own call or an outside client's request.
    const commitTrailer = !!mem?.sit?.composed && !ownCall && config().sessions?.commitTrailer !== false;
    // The chat's instruction files (k5): the ones its agent's own program does not read, from the folder it works in. Another
    // machine's agents' chat is told none of the person's own by Filament, as on the loop's fenced path (what an agent's
    // own program reads of them there: instructions.js `ownReads`).
    // Whether the chat reads them at all (`instructions.load`), as what it stands on was opened with it: moved mid-chat,
    // from its next compaction (`instructionsOn`). Off, its agent's session opens reading none where its program can
    // (`instructionsOff` below, the catalogue's `off`), and Filament tells it none.
    const settingsNow = mem?.sit?.composed && !ownCall && workCwd ? mem?.sit?.settings || null : null;
    const instrChain = settingsNow && !host && memChain && memory.archive?.mergeMeta && memory.archive?.getCompactions ? memChain : null;
    const loadOn = instructionsOn(settingsNow, instrChain ? { archive: memory.archive, chain: instrChain, head: standingHead(memory.archive, instrChain) } : null);
    const agentReads = ownReads(agentOwnInstructions(upstream, launchEnv), { fenced, off: !!settingsNow && !loadOn });
    const instrDoc = settingsNow ? { ...settingsNow, instructions: { ...settingsNow.instructions, load: loadOn, ...(fenced ? { userFiles: [] } : {}) } } : null;
    const agentInstructions = instrDoc ? instructionsBlock(instrDoc, workCwd, { own: agentReads }) : null;
    // What its own program read is pinned with its session (k5b, context.js `ownRead`): the blocks are written here
    // against what it would read now, and again by its bridge against what it read, where that differs.
    const ownReading =
      instrDoc && agentReads && agentInstructions?.pin
        ? {
            used: agentInstructions.pin,
            now: () => ownPin(agentReads, workCwd),
            blocks: (/** @type {import("../adapters/agents/context.js").OwnPin} */ pin) => instructionsBlocks(instructionsBlock(instrDoc, workCwd, { own: agentReads, pinned: pin })),
            again: agentReads.again,
          }
        : null;
    // A subfolder's instruction files (MT-08): the chat's names, less those its own program reads there itself.
    const folderNames = instrDoc ? instructionFiles(instrDoc).files.filter((n) => !(agentReads?.below || []).includes(n)) : [];
    // What the agent's own program tells its model of the session, as the catalogue says the probe saw it (SS-14, SS-16):
    // Filament gives a harness chat's agent the rest, as it gives the working rules — the loop's care with actions, and
    // the environment captured as the chat began, kept on its chain so its bytes hold across turns and restarts.
    const ownSays = agentOwnContext(upstream);
    const envChain = !host && memChain && memory.archive?.mergeMeta ? memChain : null;
    const envFacts =
      mem?.sit?.composed && !ownCall && !ownSays.environment && environments && workCwd
        ? await environments.forSession({
            // A client that names no conversation keeps no session: its turn is its own.
            key: conversationId ?? `turn:${rec.id}`,
            // As the loop and the New Task board name it (turn.js `realFolder`), so the chain's capture is one for all.
            root: realFolder(workCwd),
            stored: envChain ? memory.archive?.metaOf?.(envChain, ["environment"])?.environment : null,
            store: envChain ? (facts) => memory.archive?.mergeMeta?.(envChain, { environment: facts }) : null,
          })
        : null;
    // Today, where that capture states another day and the agent's own program never tells its model the day changed
    // (TS-13, n3's words): a standing block after the environment's (agent-context.js `dateBlock`).
    const dateNote = envFacts && !ownSays.dateChange && deps.today ? dateToSay([], envFacts.clock?.date || "", deps.today()) : "";
    // The loop's working rules, in its words for the seat it holds (k6): Filament's own call and an outside client's go without.
    const seat = mem?.sit?.composed && !ownCall ? (host ? "part" : "main") : null;
    // Filament's ask, served the chat's own agent where its program has no question tool of its own (SS-08), as the
    // loop's main agent asks: named in its rules as the agent's own would be.
    const askServed = seat === "main" && !!memChain && agentServedAsk(upstream);
    const context = agentContext({
      format,
      body,
      originalBlocks: personBlocks?.end,
      graph: graphOn,
      trailer: commitTrailer,
      // Its own Edit and Write drop the blanks that end each line they write (Claude Code's): how to keep a replacement's,
      // for a harness chat's agent, said where its session keeps them — never in native mode, whose edits are Filament's.
      edits: !!seat && agentOwnEditTrims(upstream),
      work: seat,
      // The agent's own question tool, which the main agent's rules name as the loop's say when to ask (k4, SS-08) — or
      // Filament's served in its place, whose rule stands where the session lists it.
      ask: agentOwnAsk(upstream, deps.agentProfile?.(upstream.id) ?? null),
      asks: askServed,
      // Its own kind of lasting output that only its own app shows (TL-11), whose rule names Filament's artifact in its
      // place where the session lists that tool.
      ownArtifacts: seat ? agentOwnArtifacts(upstream) : null,
      // Its own timer, which nothing Filament gives it holds back (TL-09), named where come_back stands in for it.
      wakes: wakesNamed(agentOwnWakes(upstream), { seat, launch: !!launchOffer, theirs }),
      care: !ownSays.care,
      environment: envFacts ? coderEnvironmentText(envFacts) : null,
      date: dateNote || null,
      instructions: agentInstructions,
      own: ownReading,
      // An orchestrator's with the skills its card carries, read from the Library at the turn's start (agent/card-skills.js)
      // — none for another machine's agents' chat, which is given none of the person's Library.
      role: host ? workerWords(host, { skillTool: skillToolReaches }) : activeMeta ? metaContextText(activeMeta, fenced ? "" : cardSkillsText(readCardSkills(activeMeta.skills, libraryFinder(deps.skills)), { name: activeMeta.name, tool: skillToolReaches, coder: true })) : null,
      roleGone: activeMeta ? metaGoneWords(activeMeta) : null,
      launch: launchOffer,
      // Parallelize tasks on for the chat (the owner's of 11-09 and 11-16): the person's consent, its block beside the graph's.
      parallel: deps.parallelFor ? deps.parallelFor(memChain) : config().experimental?.parallelizeTasks === true,
      moved: moved?.text ?? null,
      // What of its services the chat's place uses, said beside the servers it is given (the owner's word of 10-26).
      // An active orchestrator's `toolsOff` does not drop MCP servers here so switching orchestrators keeps the session
      // warm without reopening; `metaContextText` instructs the agent and Filament tool calls enforce `toolsOff`.
      servers: mem?.sit?.composed && !ownCall && !fenced && !(host?.card?.toolsOff || []).includes("mcp") && Array.isArray(mem?.sit?.settings?.plugins?.mcp) ? mem.sit.settings.plugins.mcp : null,
      skills: agentSkills,
      briefing: mem?.prep?.briefingInForce ?? null,
      briefingIdentity: mem?.prep?.briefingIdentity,
      goal: mem?.prep?.goalInForce ?? null,
      // What the plugins' session-start hooks said at the chat's start (k8, SS-24): the chat's agent's, as the loop's.
      hooksSaid: !host && !ownCall && mem?.sit?.composed && memChain ? startSaidOf(mem.sit.settings, memory.archive?.metaOf?.(memChain, ["hooksSaid"])?.hooksSaid) : "",
    });
    // Antigravity retains parts of the prompt across compaction. Its PreInvocation hook is transient.
    let repoAtInvocation = "";
    /** @type {{ text: string, mark: () => void } | null} */
    let changesAtInvocation = null;
    const channel = memoryChannelFor(upstream, deps.agentProfile?.(upstream.id)?.agent?.version);
    if (!host && !ownCall && channel && mem?.prep?.agentMemory) context.memory = { ...mem.prep.agentMemory };
    if (channel === "hook") {
      if (context.memory) context.memory.hook = (text, mark) => { changesAtInvocation = { text, mark }; };
      context.repoHook = text => { repoAtInvocation = text; };
    }
    // The envelopes still sealed (HarnessV4_Envelopes_Plan case 12, EN-D6): the turn's first prompt carries a line each
    // after the developer's words — none opened for it — where its session was given the envelope tool; its later
    // prompts go without, as what they carry opens them or says them. Not those its message said its next turn carries
    // (`owed`, the carry budget's line).
    const sealedAtStart = launchOffer && memChain && registry && !ownCycle ? registry.envelopes(memChain).filter((/** @type {any} */ e) => !e.owed) : [];
    // Where it stands on its task graph (HarnessV4_TaskGraphPlus_Plan E41 P1 case 1): the turn's first prompt carries
    // it while the graph has open tasks — its later prompts go without, the words as they stood when the turn opened.
    // Asked for once a turn, here: the turn begun counts on each running task of its own (E41 P2 case 13), kept once the
    // first prompt carrying it reached the agent (`whereGiven`, `reachedNow`; c-begin) — one that never did, or went as
    // the agent's own command, marks nothing. With nothing open there is nothing to hear: what the start keeps is kept at once.
    // The request's own, counted once: a backup on the route that takes the turn counts it no more (`count`).
    const whereOpening = graphOn && memChain && !ownCycle && graphs?.opening ? graphs.opening(memChain, rec.id) : null;
    const whereAtStart = whereOpening?.words ?? null;
    if (whereOpening && whereAtStart == null) whereOpening.begun();
    // What is still open for a harness chat's main agent (agent/still-open.js; the owner's plan of 11-02, Phase 4): told
    // again after it compacts its own context, and with a turn's first prompt where it compacted with nothing said
    // after, or where a change it was told waits for it went since — the list as it stands then, after the developer's
    // words, never in the session's standing instructions. The chat keeps what it heard only once the prompt that
    // carried it reached the agent, at the turn's end (`openEnded`).
    const openFor = !host && !ownCall && !!mem?.sit?.composed && !!memChain && deps.stillOpen ? deps.stillOpen : null;
    // The chat moved to this agent from another model (`handover`, sessions/reattach.js `handoverFor`; the owner's of
    // 11-08): what stands goes with its first prompt where the list of what is open goes — the list is part of it, so
    // nothing is said twice — and the chat keeps that the agent heard the list once that prompt reached it, as for the
    // list alone.
    // Its dismiss words, as those of the block kept with Filament's summary its seed may carry, go only to an agent with
    // Filament's envelope tool: one Filament's sub-agents launch through (still-open.js `withDismiss`).
    const dismissOk = !!launchOffer && declaredOwn();
    const handedOver = handover?.text && !ownCycle ? { ...handover, text: withDismiss(handover.text, dismissOk) } : null;
    // A switch right after the agent's own compaction, which nothing said since (the hunt of 11-08): the model the chat
    // moved to starts from that summary too, so recall's list of the turns — what the compaction was owed (`openWords`),
    // and what the turn's end takes as said — rides with what stands, where its session has Filament's tools.
    const owedRecall = !!handedOver && !!openFor && !!memChain && !ownCycle && declaredOwn() && openFor.due(memChain)?.why === "lost";
    // What the folder holds is read where the list is said now (`dueNow`), and for its own compaction in the turn.
    /** @type {{ text: string, keys: string[], why: "lost" | "folded" | "failed" | "changed" | "waits" | "more" | "switched" } | null} */
    const openAtStart = openFor && memChain && !ownCycle ? (handedOver ? { text: owedRecall ? `${handedOver.text}\n\n${RECALL_AFTER}` : handedOver.text, keys: openFor.keys(memChain), why: "switched" } : await openFor.dueNow(memChain, { recall: declaredOwn(), dismiss: dismissOk })) : null;
    if (openFor && memChain) void openFor.refresh(memChain);
    /** The words under the session's redaction, as the block after a summary has them. @param {string} text */
    const openSaid = (text) => {
      const redact = redactorOf(mem?.sit?.settings?.privacy?.redact);
      return redact ? redact(text) : text;
    };
    /** The skills this turn loaded with Filament's skill tool since it began, or since the agent last compacted. @type {{ name: string, turn: number }[]} */
    let skillsHere = [];
    /** The calls of Filament's skill tool under way, by id: the skill each loads. @type {Map<string, string>} */
    const skillCalls = new Map();
    /**
     * Whose skills the turn's agent is owed after its compaction (`skillsBack`): the chat's own agent's — a cycle it
     * began by itself too —, or a sub-agent's run its own, by the sub-agent's id; none for Filament's own call, which is
     * no session of the chat's.
     */
    const skillsOf = memChain && !ownCall ? { chain: memChain, who: host ? String(host.id) : CHATS_AGENT } : null;
    /**
     * A skill the agent loaded (c-skills): this turn's, and no longer one its last compaction brings back — its text is in
     * its context again. @param {string} name
     */
    const skillLoaded = (name) => {
      skillsHere.push({ name, turn: Number(mem?.prep?.turnN) || 0 });
      if (skillsOf) skillsBack.loaded(skillsOf.chain, skillsOf.who, name);
    };
    /** The way into the agent's running turn, as its newest prompt's session gave it. @type {Steer | null} */
    let steerNow = null;
    /**
     * How the agent follows a change of the chat's model or effort inside its turn (the steer's `follows`), as its newest
     * prompt's session said it: kept between its prompts, where no way into it stands.
     * @type {Steer["follows"] | null}
     */
    let followsBy = null;
    /** @type {Steer["accepts"]} */
    let accepts;
    /**
     * Whether the newest prompt's session ran Filament's hook as its turn would end (the steer's `hooks`, k3): what keeps
     * its turn going goes with that hook's block (`stopSaid`), else with the prompt its turn's end sends (`owed`).
     */
    let endHooked = false;
    /**
     * Whether that hook came for the newest prompt written to the agent (`hookAnswer`; a prompt's `sent` step begins
     * again): an agent whose session runs it may yet end a turn without it (the steer's `endsUnhooked`: Antigravity,
     * where a refusal at its own ask ends its turn), and what its block would have said then goes with the prompt its
     * turn's end sends (`owed`), as for an agent with none.
     */
    let endHookCame = false;
    /** Whether the newest prompt's session may end its turn without that hook (its steer's `endsUnhooked`). */
    let endMayGoUnhooked = false;
    /**
     * The turn's agent as the composer reads it (checkpoint.js `READERS`): the coding agents' row for what it is — a
     * sub-agent, a chat's own agent —, with what the moment alone knows: how words reach its running turn
     * now (`steer`: none before its session is up), whether its session has Filament's envelope tool, and whether it
     * runs Filament's hooks after its calls (`hooks`, the running prompt's session's: k3) — or takes words into its turn
     * only as a prompt of their own, read as the person's (`prompts`, the running prompt's way in's).
     * @param {Steer["at"] | null} steer @param {boolean} envelopes
     */
    const readerOf = (steer, envelopes) => ({ ...(host ? READERS.codingWorker : READERS.claude), steer, envelopes, hooks: !!steerNow?.hooks, prompts: !!steerNow?.prompts });
    /**
     * What comes back after the agent's own compaction (checkpoint.js `compose`, "after-compact"), as it stands as it is
     * said: its task graph as a compaction hands it back — where it stands, a graph left open with all done too —, what is
     * still open (`lines` where the caller read them), the skills it had loaded (`skillsBack`), and the envelopes still sealed (`sealed`: not where the turn's first prompt lists them
     * itself) — one block, in words of that compaction (`when`: "now" in the turn, "since" at its next turn's start, where
     * its graph comes back as that start says where it stands), and
     * recall's list of the turns where its session has Filament's tools (`recall`). A coding agent's own compaction keeps
     * what files it needs: none come back (checkpoint.js DIVERGENCE recent-files). `steer`: how words reach its running
     * turn; `session`: the agent's session, whose own tasks are named as its; `opens`: whether it has the envelope tool.
     * `keys`: what is open as it says it; `envelopes`: the ones it lists; `graph`: the graph's words where it carries the
     * graph, else null; "" where nothing comes back.
     * @param {"now" | "since"} when
     * `standing`: what of its standing context steers it that the compaction took (context.js `steeringAgain`), said after
     * what comes back — "now" alone: its next turn's prompt says the context again itself.
     * @param {{ lines?: readonly string[] | null, sealed?: boolean, steer?: Steer["at"] | null, session?: string | null, opens?: boolean, recall?: boolean, standing?: string }} [o]
     */
    const backText = (when, { lines = null, sealed = true, steer = null, session = null, opens = declaredOwn(), recall = declaredOwn(), standing = "" } = {}) => {
      const graph = graphOn && memChain && !ownCycle && graphs ? graphs.open(memChain, { starting: when === "since" }) : null;
      const open = lines ?? (openFor && memChain ? openFor.of(memChain, null, { agentSession: session, others: true }).lines : null);
      const list = sealed && opens && memChain && registry ? registry.envelopes(memChain) : [];
      // The skills it had loaded as it compacted, but one a call of its loads now: that call's answer carries its text.
      const loading = new Set([...skillCalls.values()].map((n) => n.toLowerCase()));
      const skills = skillsOf ? skillsBack.of(skillsOf.chain, skillsOf.who).filter((k) => !loading.has(k.name.toLowerCase())) : [];
      const c = compose("after-compact", readerOf(steer, opens), { back: graph || open?.length || skills.length ? { files: [], plan: null, graph, open: open?.length ? open : null, letters: null, ended: null, skills: skills.length ? skills : null } : null, standing: when === "now" ? standing : "", sealed: list.length ? sealedListText(list) : "" });
      const parts = c.blocks.find((b) => b.id === "back")?.back;
      const back = parts ? reattachBlock({ files: [], plan: null, graph: parts?.graph ?? null, root: "", rules: [], redact: redactorOf(mem?.sit?.settings?.privacy?.redact), window: null, open: parts?.open ?? null, skills: parts?.skills ?? null, own: when, dismiss: recall && !!launchOffer, recall }).text : "";
      const text = [back, textOf(c.blocks.filter((b) => b.id !== "back"))].filter(Boolean).join("\n\n");
      // Whether it says what is open, or the envelopes still sealed — not the steering words alone, after which the
      // compaction's own line (still-open.js `openWords`) is still to say, recall's list with it.
      const told = !!back || list.length > 0;
      return { text: text && recall && told ? `${text}\n${RECALL_AFTER}` : text, told, keys: openFor && memChain ? openFor.keys(memChain) : [], envelopes: list.map((e) => e.n), graph: parts?.graph || null };
    };
    // A compaction of its own that nothing said after (`lost`) comes back at this start as the block its turn never heard
    // (checkpoint.js: owed) — what is open in it, and its graph where it has one, in place of the list and where it
    // stands said alone (FabeleHelper's of 11-10: nothing twice); the envelopes still sealed are listed after it, as at
    // any start. With nothing to bring back, the compaction and recall's list alone.
    const owedBack = openAtStart?.why === "lost" ? backText("since", { lines: openFor?.of(String(memChain), null).lines ?? null, sealed: false }) : null;
    const opening = owedBack?.text || openAtStart?.text || handedOver?.text || "";
    // In the order the loop's turn start has them (checkpoint.js `compose`, FabeleHelper's of 11-10): what comes back,
    // what is open, the envelopes still sealed, where it stands.
    // The owed block is rendered already (`opening`): its parts carry the graph's words alone, where it has them, which
    // where it stands then goes without.
    const owes = !!owedBack?.text;
    // What the chat's own agent was owed of its skills and no start will say any more goes — its compaction undone, a
    // summary of Filament's landed since, the chat moved to another model: its next compaction owes what it loads from here.
    if (skillsOf && !host && !ownCycle && openAtStart?.why !== "lost") skillsBack.heard(skillsOf.chain, skillsOf.who);
    const startReader = readerOf(null, !!launchOffer);
    const sealedFact = sealedAtStart.length ? envelopesBlock(sealedAtStart).text : "";
    // A move to this agent (`handedOver`) is the switch's moment: what stands goes as the handover, its task graph with
    // where it stands in it, so no word of where it stands goes beside it (FabeleHelper's of 11-10: the parity map's
    // switch double) — as the turn's start says it (sw-quiet), so the handover going is where it stands going.
    const switched = !!handedOver && !owes;
    // The files it read or wrote that changed since it last saw them (c-news): named, with how many lines changed — it
    // reads them again with its own tools —, as the loop's start tells them. A run of its own (`ownCycle`) and a
    // sub-agent's are no turn of the chat's. Their sightings move once the prompt that names them reached the agent
    // (`newsGiven`, `reachedNow`): one that never did, or went as the agent's own command, leaves them for the next
    // (checkpoint.js: a prompt that never reached it says nothing). With nothing to tell, what the look found moves now.
    const sightings = memChain && !ownCycle && !host ? agentSightings(memChain) : null;
    // A move to this agent, whether or not it hands anything over: what the chat's agent before it saw is no sight of its
    // own, and is told as the chat's.
    if (sightings && memChain && handover?.from && !ownCycle) setAside(memChain, sightings, handover);
    const news = sightings ? await newsOf(sightings, workCwd) : null;
    const newsNames = news?.names || "";
    const newsFact = newsNames ? { text: "", names: newsNames } : null;
    if (news && !newsFact) news.commit();
    const start = switched
      ? compose("switch", startReader, { fileNews: newsFact, handover: opening, sealed: sealedFact })
      : compose("turn-start", startReader, {
          fileNews: newsFact,
          back: owes ? { files: [], plan: null, graph: owedBack?.graph ?? null, open: null, letters: null, ended: null, skills: null } : null,
          owed: owes,
          open: owes ? "" : opening,
          sealed: sealedFact,
          where: whereAtStart || "",
        });
    // Where it stands, as a summary's block brings it back: a fresh session's seed that holds it, or this, says it
    // already, and the bridge leaves the block out (context.js `notHeldIn`), as the loop's turn start does (`whereHeld`).
    const whereBack = whereAtStart && memChain && graphs?.where ? graphs.where(memChain, { back: true }) : null;
    // The task graph a move hands over may stand word for word in the seed or the catch-up the prompt goes with (the
    // owner's of 12-17): said there, the handover says the rest of what stands (`kept`), or nothing (reattach.js `held`).
    const handedHeld = switched && handedOver?.held?.part ? handedOver.held : null;
    const handedRest = handedHeld ? [withDismiss(String(handedHeld.rest || ""), dismissOk), owedRecall ? RECALL_AFTER : ""].filter(Boolean).join("\n\n") : "";
    // Each composed block as the agent's context carries it, by its id: its words, and the tool it is said for.
    /** @param {readonly import("./agent/checkpoint.js").Block[]} blocks @param {string} open  the block that says what is open */
    const blocksOf = (blocks, open) =>
      startBlocks(blocks, {
        open: () => ({ id: OPEN_BLOCK, text: openSaid(open) }),
        handover: () => ({ id: OPEN_BLOCK, text: openSaid(open), ...(handedHeld ? { sameAs: [openSaid(handedHeld.part)], ...(handedRest ? { kept: { id: OPEN_BLOCK, text: openSaid(handedRest) } } : {}) } : {}) }),
        sealed: () => envelopesBlock(sealedAtStart),
        // What of it asks something of this turn goes all the same where the history holds it (`kept`).
        where: () => ({ ...whereBlock(String(whereAtStart)), sameAs: [String(whereAtStart), ...(whereBack ? [whereBack] : [])], ...(whereOpening?.nudges ? { kept: nudgesBlock(whereOpening.nudges) } : {}) }),
      });
    const firstBlocks = blocksOf(start.blocks, opening);
    // The prompt that says a compaction nothing was said after — the block it owes, or with nothing to bring back that
    // the chat's context was compacted — may open a new session from Filament's copy of the chat instead (the bridge's
    // seed: an agent that cannot open its session again after a restart, a session it lost). That session never
    // compacted, and its seed holds what the compaction left: it hears what any start says — what is open as it stands,
    // in words of a session that begins; where it stands, unless the seed says so (`sameAs`) — and the skills it is
    // owed, unless a summary's block in the seed names each (`allIn`); nothing of the compaction (context.js `seeded`).
    const unsaid = openAtStart?.why === "lost";
    /** @param {Partial<Parameters<typeof reattachBlock>[0]>} parts */
    const seedBlock = (parts) => reattachBlock({ files: [], plan: null, root: "", rules: [], redact: redactorOf(mem?.sit?.settings?.privacy?.redact), window: null, own: "seed", dismiss: dismissOk, recall: false, ...parts }).text;
    const seedLines = unsaid ? (openFor?.of(String(memChain), null).lines ?? []) : [];
    const seedOpen = seedLines.length ? seedBlock({ open: seedLines }) : "";
    const seedSkills = unsaid && skillsOf ? skillsBack.of(skillsOf.chain, skillsOf.who) : [];
    const seedStart = unsaid ? blocksOf(compose("turn-start", startReader, { fileNews: newsFact, open: seedOpen, sealed: sealedFact, where: whereAtStart || "" }).blocks, seedOpen) : null;
    const seedSkillsBlock = seedSkills.length ? { id: SKILLS_BACK_BLOCK, text: seedBlock({ skills: seedSkills }), allIn: seedSkills.map((k) => `\n- ${k.name} (turn `) } : null;
    // The skills come first of what stands, as the block owed names them with what comes back: after the files' news.
    const seedFirst = seedStart ? seedStart.findIndex((b) => b.id !== "file-news") : -1;
    const seedBlocks = !seedStart ? null : !seedSkillsBlock ? seedStart : seedFirst < 0 ? [...seedStart, seedSkillsBlock] : [...seedStart.slice(0, seedFirst), seedSkillsBlock, ...seedStart.slice(seedFirst)];
    /** The first prompt's context, with that list and where it stands. @type {import("../adapters/agents/context.js").AgentContext | null} */
    let firstContext = { ...context, prompt: [...context.prompt, ...firstBlocks], ...(seedBlocks ? { seeded: [...context.prompt, ...seedBlocks] } : {}) };
    // The prompts after it carry what the turn owes the agent — a sub-agent's report, a relayed note, a letter — never
    // the person's words: what goes with a prompt alone (memory's recall, its errata and quotes, made for those words; a
    // move's note) went with theirs, and on each later prompt it would be the same text again, a memory retired since
    // among it (the main agent's chat of 11-09). What stands for the session goes on as it does.
    let laterContext = { ...context, memory: undefined, prompt: [] };
    // `launch`: the offer as one word — a changed word is a changed tool, which a session takes as it opens.
    const launch = launchOffer ? launchKey(launchOffer) : "";
    const toolsTurn = (host ? mem?.prep?.launchTurn : mem?.prep?.turn) || null;
    // A harness chat shows the agent's visuals (HarnessV4_Visuals_Plan E16), kept on the turn as the loop's are — a
    // sub-agent's on the turn that launched it, one no turn launched on its session (VS-D48), and the chat's own agent's
    // there too in a turn memory keeps no row of (`rowless`: one it leaves out for a reason of its own, or whose situate
    // or prepare failed) — while the session's switch (loop.tools.show_visual) is on.
    // A sub-agent goes without what its card switched off (HarnessV4_ShippedAgents_Plan SA2): Filament's tools it is
    // handed, and the chat's MCP servers; its own shell and web calls are refused as it asks to make them (`cardOffNow`,
    // read at each call). An active orchestrator's `toolsOff` is enforced at each call the same way, never by the tools
    // its session lists, so a switch of orchestrator mid-chat never reopens the session.
    const cardOff = new Set(host?.card?.toolsOff || []);
    const visuals = !!mem?.sit?.composed && !ownCall && (!!toolsTurn || (!!memChain && (!!host || !!mem?.rowless))) && mem?.sit?.settings?.loop?.tools?.show_visual !== false && !cardOff.has("visuals");
    // It makes artifacts (HarnessV4_Artifacts_Plan AF-D3) in a harness chat, as the loop's agent does — its own agent
    // and the agents it sends or asks (OA1), never an agent that started by itself — while the
    // session's switch (loop.tools.artifact) is on. Another machine's agents' chat goes without it, and without the team,
    // flow and browser tools, the Space and the chat's MCP servers (turn.js AGENTS_CHAT_OFF): each reaches past its folder
    // into what is the person's here.
    const artifacts = !!deps.artifacts && !ownCall && !fenced && !!memChain && artifactsMakeHere({ composed: !!mem?.sit?.composed, host }) && mem?.sit?.settings?.loop?.tools?.artifact !== false && !cardOff.has("visuals");
    // A harness chat's own MCP servers and the folders it adds for reading (HarnessV4_Overnight_Plan OV-D15, OV-D17,
    // OV-D23), as Filament's own agent takes them: for the chat's agent and its sub-agents, and never for Filament's own
    // call or an outside client's request.
    const harnessChat = !!mem?.sit?.composed && !ownCall;
    // A flow beside the chat (HarnessV4_OneAgent_Plan OA3, L41): designed by a harness chat's own agent — never a
    // sub-agent — in a chat that draws them, while the chat's switch (loop.tools.flow) is on.
    const flow = harnessChat && !fenced && !host && !!memChain && !!deps.flow?.fires(memChain) && mem?.sit?.settings?.loop?.tools?.flow !== false;
    // A thread of the chat (app/threads.js): started by the same agent, in the same chats, while the chat's switch
    // (loop.tools.thread) is on — never in a chat of another machine's agents, Full control or not.
    const thread = harnessChat && !theirs && !host && !!memChain && !!deps.thread?.starts(memChain) && mem?.sit?.settings?.loop?.tools?.thread !== false;
    // The chat's browser (HarnessV4_AgentTools_Plan AT-D7): a harness chat's agent drives it through Filament's MCP
    // server, as the loop's does — its sub-agents too, each in tabs of its own (AT-D2) — while the chat's switch
    // (`plugins.browser`, `loop.tools.browser`) is on.
    const browser = harnessChat && !fenced && !!memChain && !!deps.browsers && !cardOff.has("browser") && browserOffered(mem?.sit?.settings, mem?.sit?.settings?.loop?.tools?.browser === false ? ["browser"] : []);
    // The project's Space (the owner's of 11-08, h3): whether a harness chat's project has one made, its switch on, now —
    // read as Filament's tools list it (agent-tools.js `spaceAt`), never for a card without it. An agent reads its tools
    // as its session opens, so a Space made, switched off or deleted since opens the session again. An outside client's
    // request is given no server of Filament's for it.
    const spaceOn = harnessChat && !fenced && !cardOff.has("space") && !!memChain && !!deps.space && !!spaceProjectOf(deps.space, memChain) && deps.space.on(memChain);
    const listed = harnessChat && !fenced && !cardOff.has("mcp") ? (Array.isArray(mem?.sit?.settings?.plugins?.mcp) ? mem.sit.settings.plugins.mcp : []).filter((m) => m && !mcpServerProblem(m)) : [];
    // Where the agent works: a sub-agent's own worktree, when it has one (its request names the session's folder, its
    // project), else the folder the request names.
    // A call of Filament's own reads no project: it runs in a folder of Filament's, apart from the person's.
    const cwdHint = ownCall ? deps.ownCallFolder?.() || null : host?.workdir || inboundHeaders["x-filament-cwd"];
    // Every server the chat lists reaches its agent through Filament's MCP door (http/mcp-connector.js, s6 g-gateway):
    // the agent is given its address alone, under the server's own name, and the door holds the connection — a stdio
    // server started in the folder the agent's session works in (its bridge's `determineCwd`), a signed-in one's token
    // added and renewed there (the owner's of 11-07) — so the agent holds no secret, and a renewal, or an edit that
    // leaves the tools as they were, changes nothing it was given. One whose sign-in ended is left out, in words
    // (HarnessV4_Settings_Plan HS-D88, HC-149). A server's question in the middle of a call goes to the person on this
    // turn's running prompt. The door names the chat by the conversation the agent's session is kept under, and lets go
    // of what it no longer lists; a client that names no conversation keeps no session, its turn its own, let go as it ends.
    const door = deps.connectors;
    const doorChat = conversationId || `turn:${rec.id}`;
    const signed = door && listed.length && deps.mcpSignIns ? deps.mcpSignIns.forAgent(listed) : { list: listed, words: [] };
    for (const w of signed.words) (rec.priorChanges ||= []).push(w);
    const hinted = determineCwd(acp, [], cwdHint);
    let checkouts = null;
    try {
      if (setId) {
        if (hinted.where !== "header" || hinted.cwd !== workCwd) throw new Error("The coding agent cannot open this worktree set. Check its working folder and allowed folders.");
        checkouts = worktreeFolders(memory.archive, setId, workCwd);
      }
    } catch (/** @type {any} */ e) {
      const said = e.message;
      sendJson(res, 409, errorBody(format, 409, said));
      finish(rec, { status: "error", httpStatus: 409, error: said });
      return;
    }
    const doorCwd = hinted.where === "header" ? hinted.cwd : determineCwd(acp, flattenMessages(format, body), cwdHint).cwd;
    // The agent's own servers (its upstream's `mcpServers`) go through the door with the chat's, each the chat lists none
    // of by its name, so their tools are shaped for its program and weighed with the rest where it keeps only so much of
    // them (s6 g-agy); another machine's agents' chat is given none of this machine's.
    const ownServers = door && !fenced ? upstreamServersOf(acp).filter((s) => !listed.some((/** @type {any} */ l) => l?.name === s.name)) : [];
    const ownNames = new Set(ownServers.map((s) => s.name));
    /**
     * The words that refuse a call of the chat's MCP servers while the card the chat runs as goes without MCP (its
     * `toolsOff`), else null: Filament's own server and the agent's own stay.
     */
    const mcpOffWords = !host && activeMeta?.toolsOff?.includes("mcp") ? cardOffWords(activeMeta.name) : null;
    /**
     * What the card in force goes without of the loop's tools at each call, its shell and its web among them: a
     * sub-agent's own card (`toolsOff`), else the card the chat runs as now (an orchestrator, or a Custom agent), as agent-tools.js reads it
     * (server.js `metaToolsOff`): a switch of orchestrator mid-turn holds from the next call on every path. The agent's
     * own calls that do one's work (`filamentCalls`: Bash and PowerShell the shell, WebFetch and WebSearch the web) are
     * refused at its ask before them (`preCallOwn`), and Filament's hands and tools at their call (`toolsAt.cardOff`): its
     * session keeps its tools, and its cache (the owner's of 12-07). A call its agent asks nobody about (Codex's hosted
     * web search, the Cursor SDK's own web tools) reads only the card's words.
     * @returns {import("../core/tools-off.js").CardOff | null}
     */
    const cardOffNow = () => {
      const tag = host || ownCall ? null : sessionMetaOf(sessionMode({ config, archive: /** @type {any} */ (memory)?.archive || null, chain: memChain, sit: mem?.sit, header: null }).docNow());
      const meta = tag ? deps.agentCards?.find(tag) || null : null;
      const card = host ? host.card : meta;
      const tools = cardOffTools(card?.toolsOff);
      return tools.length ? { tools, words: cardOffWords(String(card?.name || "")) } : null;
    };
    /**
     * The heads of the tool names of the chat's servers (`mcp__<name>__`) a hook before a call refuses while its
     * orchestrator goes without MCP: those the chat lists alone, never the agent's own (its config's, its program's
     * built-in ones) nor Filament's. The agent's own tools Filament names by its upstream (turn-bridge.js `loopCalls`): a
     * chat server of that name is left to the door, which refuses its calls itself (`off` below).
     */
    const mcpOffHeads = mcpOffWords ? signed.list.map((/** @type {any} */ s) => String(s?.name || "")).filter((n) => n && n !== "filament" && !(door && n === upstream.id)).map((n) => `mcp__${n}__`) : [];
    /**
     * The agent's own calls of its chat's servers' tools the door handed back as they ran past its clock (s6 g-time), not
     * yet paired with the agent's call each came in (`handedBackOf`). @type {import("../core/ports.js").HandedBack[]}
     */
    const handedBackRuns = [];
    // How the chat's own agent was given each server (s6 g-ui), kept for its MCP servers panel; one it could not reach is
    // said on the chat's page, once while it stays down — held until the turn's run stands, which the agent's session
    // opens after, and marked said only once the run took it: a turn that never shows it leaves it to the next.
    const reachNoted = memChain && !host && !ownCall ? deps.mcpReach || null : null;
    /** How the door judges a call of the chat's servers where the agent's program asks nobody for it (`judgesAtDoor`). */
    const doorJudge = bridge.judgesAtDoor && bridge.permitOn ? bridge.permitOn.bind(bridge) : null;
    /** The servers whose line the page owes, by name, and what says them once the run stands. @type {{ say: (() => void) | null, owed: Set<string> }} */
    const unreached = { say: null, owed: new Set() };
    // A stdio server starts from the environment the agent would have started it from (`serverEnvOf`), and stays while
    // one of the chat's turns runs and as long as the agent holds its session after; a server's question goes to the
    // chat's turn at work, this one or the next. A turn nobody watches — one the person did not begin, the agent's own,
    // one sent unattended, a sub-agent's run, a request of Filament's own — ends a call of a server with no clock of its
    // own once the server falls silent long enough (core/call-clock.js `unwatchedClock`).
    /** @param {import("../core/ports.js").McpReach} r */
    const noteReach = (r) => {
      if (mcpOffWords && !ownNames.has(r.server)) return;
      if (!reachNoted?.note(String(memChain), agentName, r).down) return;
      unreached.owed.add(r.server);
      unreached.say?.();
    };
    // forAgent leaves ended accounts out before the door can report them.
    if (reachNoted && door) for (const spec of listed) {
      if (spec.url && !signed.list.includes(spec)) noteReach({
        server: spec.name, identity: reachKey(spec, deps.mcpSignIns?.auth), problem: "The connector needs you to sign in again.", signIn: true,
      });
    }
    const specs = [...signed.list, ...ownServers];
    const blocked = reachNoted && harnessChat && door && !fenced && !cardOff.has("mcp")
      ? noteBlocked(mem?.sit?.settings?.plugins, specs, noteReach) : null;
    const chatServers = door
      ? (await door.set(selfBase(), doorChat, checkouts ? checkouts.servers(specs, (line) => (rec.changes ||= []).push(line)) : specs, {
          cwd: doorCwd,
          roots: checkouts?.roots,
          env: serverEnvOf(upstream, launchEnv),
          ask: (form, o) => (bridge.askOn ? bridge.askOn(doorChat, form, o) : Promise.resolve(null)),
          said: (line) => void (rec.changes ||= []).push(line),
          idleMs: sessionIdleMs(acp),
          busy: () => !!bridge.liveOn?.(doorChat),
          idle: unwatchedClock({ by: ownCycle ? "agent" : beganBy, unattended, sub: !!host, own: ownCall }, deps.unwatchedCallMs),
          // Each call's answer through the chat's redaction as its settings stand (k15), else as this turn read them.
          redact: () => {
            const sessions = /** @type {any} */ (deps.sessions);
            return memChain && typeof sessions?.redactorFor === "function" ? (sessions.redactorFor(memChain) ?? null) : redactorOf(mem?.sit?.settings?.privacy?.redact);
          },
          // A call of the agent's own handed back: paired with its call as that call ends, whose hooks after it wait for
          // its answer (`handedBackOf`).
          handedBack: (h) => void handedBackRuns.push(h),
          // Where its program calls its servers' tools asking nobody (Cursor's SDK), each call is judged by the chat's
          // switch at the door, on the chat's turn at work then.
          judge: doorJudge ? (calls, what, o) => doorJudge(doorChat, { id: upstream.id, name: agentName }, calls, what, o) : null,
          // The chat's orchestrator that goes without MCP: each call of the chat's servers refused in words, its tools
          // still listed so its session and cache stay (turn.js refuses the loop's the same way); the agent's own stay.
          off: mcpOffWords ? (server) => (ownNames.has(server) ? null : mcpOffWords) : null,
          reach: reachNoted ? noteReach : null,
        })).map((g) => (ownNames.has(g.name) ? { ...g, own: true } : g))
      : signed.list;
    const added = harnessChat ? addedFoldersOf(config(), mem?.sit?.settings?.loop?.addedFolders, whose) : { folders: [], left: [] };
    for (const l of added.left) (rec.priorChanges ||= []).push(`acp: an added folder is left out — ${l}`);
    // Another machine's agents' chat without Full control reads none their fence refuses (turn.js `fencedAdded`).
    if (fenced) added.folders = fencedAdded(added.folders, (f) => deps.agentsFolder?.(f, agentDevice) ?? null, rec, "priorChanges");
    /** The agent's hooks that reached the turn (`toolsAt.hookAnswer`), by their event: the record's `acp.hooks`. @type {Map<string, number>} */
    const hooksHeard = new Map();
    /**
     * The person's objection a hook before one of the agent's calls carried (MT-19): its words and pictures, the vetoes
     * that said it, and the model message whose calls it refuses — each of them, as the loop's veto refuses its round's
     * (loop.js `vetoRound`); null for a message not known, whose call that read it is refused alone. Done with at a call
     * of another message: the model moved on.
     * @typedef {{ text: string, msg: string | null, vetoes: import("../services/runs.js").SteerMessage[], pictures: SteerImage[] }} Objection
     * @type {Objection | null}
     */
    let objection = null;
    /**
     * The vetoes a hook before one of the agent's own calls came for — waiting as it came —, by id: one whose refusal never
     * reached it came before its last calls ran, so its turn's end sends it on as the person's next message
     * (`objectionHeard`), never as one that came after its reply (`stopSaid`, TE-02).
     * @type {Set<string>}
     */
    const vetoesHooked = new Set();
    /**
     * The objections the prompt its turn's end sends carries (`lateStill`), by id: none goes again, nor refuses a call of
     * its next prompt's — one that prompt never reached goes as the person's next message.
     * @type {Set<string>}
     */
    const lateGoing = new Set();
    /**
     * An objection's refusal reached the agent (`sent`): its vetoes are read on the run then, never before — one the
     * agent never heard stays queued for its next call, or goes as the person's next message once the turn ends — and its
     * pictures, which a refusal's words cannot carry, follow as a note of Filament's, the way a note's pictures go
     * (`deliver`), once.
     * @param {Objection} heard
     */
    const objectionHeard = (heard) => {
      const mb = run.mailbox;
      if (!mb) return;
      const took = heard.vetoes.filter((m) => mb.took(m));
      if (took.length && heard.pictures.length && runs) runs.steer(rec.id, { kind: "note", text: objectionPictures(heard.pictures.length), images: heard.pictures, from: FILAMENT });
      // The person's words, which begin a new stretch of steps with none to them (`quiet`).
      if (took.length) quiet.heard();
    };
    /**
     * The inputs the person's pre-tool hooks rewrote that the agent was told to propose (`preToolRewrite`), by tool: one
     * proposed as told runs as it stands, the hook's rewrite made once, as the loop makes it — a hook that rewrites its
     * own rewrite again would refuse the call for ever. @type {Set<string>}
     */
    const rewritesTold = new Set();
    /** The calls the agent's hook before them named, by id: their tool and input as it was handed them. @type {Map<string, { tool: string, input: any }>} */
    const hookedCalls = new Map();
    /** The calls the turn refused before they ran, by id: Claude Code ends them failed, and nothing that runs after a call runs on them. @type {Set<string>} */
    const refusedCalls = new Set();
    /**
     * What the turn says of one of its agent's calls before it runs, ahead of the session's switch — at Claude Code's
     * or Codex's hook before the call (k2, `preToolOwn`), or at the agent's ask where no such hook of Filament's brought
     * the call here (`toolsAt.askAnswer`: Antigravity's, Cursor's, a plain ACP agent's) —: a refusal in the loop's words
     * and why, or null, the switch's to judge. The person's objection, taken off the run's mailbox at the agent's next
     * call of its own, refuses each call
     * of the message that call came in with their words (`objectedWords`), as the loop's veto refuses the round it read
     * it before, and is read once that refusal reached the agent (`objectionHeard`); a sub-agent of the agent's own works
     * on, as one of the loop's does inside its call. The person's pre-tool hooks run: a block refuses it, and so does a
     * rewrite where the agent runs none. A foreground shell's plain sleep while what the turn owes runs — a sub-agent it
     * launched in the background — is refused in the loop's words (SLEEP_REFUSAL, MT-15), as loop.js refuses its own.
     * `how` and `hook`: as the loop ends the call's card — vetoed by the objection, refused by a hook that blocked it (its
     * command, as loop.js names it) or for a reason (a rule, a hook's rewrite, which the loop would run instead). Where the
     * agent runs a hook's rewrite (`may.rewrites`), the call as the person's hooks rewrote it instead (`rewrite`, in the
     * input its hook takes back); one refused after a rewrite names the call as the hooks left it (`input`), which its
     * cards are drawn from. `may.answered`: Filament answers the call itself (its door's, s6 g-door), so the person's
     * hooks run whatever the agent's own hooks carry (`callHooksOn`): their words go in that answer.
     * @param {any} payload  the call in Claude's terms, as its hook is handed it: `tool_use_id`, `tool_name`, `tool_input`
     * @param {import("../adapters/agents/turn-bridge.js").HookHold} [o]  `sent`: the refusal reached the agent's model
     * @param {{ rewrites?: boolean, answered?: boolean }} [may]
     * @returns {Promise<{ text: string, why: string, how: "vetoed" | "refused", hook?: string, input?: Record<string, any> } | { rewrite: Record<string, any>, why: string } | null>}
     */
    const preCallOwn = async (payload, o = {}, may = {}) => {
      const call = String(payload?.tool_use_id || "");
      const tool = String(payload?.tool_name || "");
      /** @type {any} */
      const input = payload?.tool_input && typeof payload.tool_input === "object" ? payload.tool_input : {};
      // A call of a chat's server its orchestrator goes without is refused before the person's hooks and cards see it, as
      // the loop refuses it (turn.js `cardRefusals`), the door's direct calls and its `mcp` tool's alike; the door refuses
      // one that comes another way.
      if (mcpOffWords && mcpOffHeads.some((h) => tool.startsWith(h)))
        return { text: mcpOffWords, why: `${activeMeta?.name}'s card, which switches MCP off`, how: /** @type {const} */ ("refused") };
      // One of the agent's own that does the work of a tool the card goes without, its shell's or its web's: so too
      // (`callsCardOff`: a patch Codex applies through its shell is judged as its edits).
      const off = cardOffNow();
      if (off && callsCardOff(off, filamentCalls(tool, input, workCwd, { shellPatches: !!steerNow?.shellPatches })))
        return { text: off.words, why: "the card in force, which switches it off", how: /** @type {const} */ ("refused") };
      if (call && (objection || run.mailbox?.list((m) => m.kind === "veto").length)) {
        // The vetoes that wait as this hook comes are its own, before the wait below: the turn may reach its end meanwhile.
        const waiting = (run.mailbox?.list((m) => m.kind === "veto") || []).map((m) => m.id).filter((id) => !vetoesHooked.has(id));
        for (const id of waiting) vetoesHooked.add(id);
        const said = run.agent ? await run.agent.messageOf(call) : null;
        // A sub-agent's call of the agent's own takes none: they wait for the agent's own next call, or its turn's end.
        if (said?.nested) for (const id of waiting) vetoesHooked.delete(id);
        if (!said?.nested) {
          const msg = said?.msg ?? null;
          // Only a call known to be of another message ends it: one whose message is not known is refused with it still.
          if (objection && msg && objection.msg !== msg) objection = null;
          const mb = run.mailbox;
          // Handed to the agent now: from here the developer can no longer change them or take them back. One queued at it
          // as its turn would have ended (`stopSaid`) is on its way already, as the person's words.
          const vetoes = objection || !mb ? [] : mb.list((m) => m.kind === "veto" && !atAgent.has(m.id) && !lateGoing.has(m.id)).filter((m) => mb.handing(m));
          for (const m of vetoes) vetoesHooked.add(m.id);
          // What waited and this hook did not hand on — an objection of before still refuses the message's calls — is not
          // the hook's: it waits for the next, or goes at the turn's end as words its last reply never saw.
          for (const id of waiting) if (!vetoes.some((m) => m.id === id)) vetoesHooked.delete(id);
          if (vetoes.length) {
            objection = { text: vetoes.map((m) => m.text).filter(Boolean).join("\n"), msg, vetoes, pictures: vetoes.flatMap((m) => m.images || []) };
            (rec.priorChanges ||= []).push(`acp: the developer objected to ${agentName}'s calls before they ran: each of the calls of its message is refused with their words (MT-19)`);
          }
          if (objection) {
            const heard = objection;
            if (o.sent) void o.sent.then((ok) => ok && objectionHeard(heard));
            else objectionHeard(heard);
            if (!heard.msg) objection = null;
            return { text: objectedWords(heard.text, heard.pictures.length), why: "the developer's objection", how: "vetoed" };
          }
        }
      }
      // The person's pre-tool hooks (k8), as the loop runs them before its hands', the web's and an MCP server's tools —
      // never Filament's own —, whoever made the call: a block refuses it in the loop's words. A hook that rewrote its
      // input refuses it too, naming the input it would run, for the agent to propose as it stands: whether Claude Code
      // runs a hook's `updatedInput` on a call it still judges itself is not probed yet (k10), and the call run as
      // proposed would run what the hook took out. One that gives the input back as it was rewrote nothing, and one
      // proposed as a rewrite told it runs as it stands (`rewritesTold`).
      // A Codex patch meets them as the loop's calls of each file it touches (`filamentCalls`), in order — one its model
      // runs through its shell besides that command's (`shellPatches`) —: the first a hook blocks or rewrites refuses the
      // call whole, named by that file's change. A rewrite of one comes back as the patch that makes it
      // (`patchRewritten`), its other files as they stood; one no patch makes is refused as a block.
      // An agent that runs a hook's rewrite (`rewrites`, Codex's) runs the call as rewritten instead, as the loop runs
      // it: each hook's rewrite, in the agent's input (`callRewritten`), is the call the hooks of what follows judge — a
      // patch's next file of the patch that makes it —, and the call goes as the last left it (`rewrite`). A rewrite of a
      // patch no input of the agent's makes is refused; one of another call, which the agent could never make
      // as told (a command's timeout), as a block (`preToolUncarried`). Refused after a rewrite, it is named as the hooks
      // left it (`input`).
      /** The call as the person's hooks left it: rewritten where one rewrote it and the agent runs it so (`rewrittenBy`). @type {Record<string, any>} */
      let runs = input;
      /** The hooks that rewrote it, by their labels. @type {string[]} */
      const rewrittenBy = [];
      /** A refusal, naming the call as the hooks left it where one rewrote it. @template {{ text: string }} R @param {R} r */
      const refusing = (r) => (rewrittenBy.length ? { ...r, input: runs } : r);
      if (personHooks && (may.answered === true || callHooksOn()) && tool && hooksSeeCall(tool)) {
        const shellPatches = { shellPatches: !!steerNow?.shellPatches };
        let calls = filamentCalls(tool, input, workCwd, shellPatches);
        for (let at = 0; at < calls.length; at++) {
          const given = calls[at];
          if (!hooksFor(mem?.sit?.settings, "pre-tool", { tool: given.tool }).length) continue;
          o.holding?.();
          const ran = await personHooks.pre(given.tool, given.input, run.agent?.round() ?? 0);
          heardHooks(ran);
          const named = given.what ? `${tool}'s ${given.what}` : tool;
          const blocked = ran.find((x) => x.verdict === "block");
          if (blocked) return refusing({ text: preToolRefusal(blocked, named), why: `the pre-tool hook ${hookLabel(blocked)}`, how: /** @type {const} */ ("refused"), hook: blocked.command });
          const rewrote = ran.filter((x) => x.args).at(-1);
          const asTold = rewritesTold.has(`${given.tool}\u0000${canonical(given.input)}`);
          if (!rewrote || asTold || canonical(rewrote.args) === canonical(given.input)) continue;
          const next = may.rewrites ? callRewritten(tool, runs, workCwd, at, /** @type {Record<string, any>} */ (rewrote.args), shellPatches) : null;
          if (next) {
            // One that reads as the call it was rewrote nothing.
            if (canonical(next) === canonical(runs)) continue;
            runs = next;
            rewrittenBy.push(hookLabel(rewrote));
            calls = filamentCalls(tool, next, workCwd, shellPatches);
            continue;
          }
          const of = given.patch;
          if (!of && may.rewrites) return refusing({ text: preToolUncarried(rewrote, tool, agentName), why: `the pre-tool hook ${hookLabel(rewrote)}, whose rewrite ${agentName}'s call cannot carry`, how: /** @type {const} */ ("refused"), hook: rewrote.command });
          if (!of) {
            rewritesTold.add(`${given.tool}\u0000${canonical(rewrote.args)}`);
            return { text: preToolRewrite(rewrote, tool, claudeCall(given.tool, rewrote.args).input), why: `the pre-tool hook ${hookLabel(rewrote)}, which rewrote it`, how: "refused" };
          }
          const patch = patchRewritten(of.text, of.cwd, of.index, /** @type {Record<string, any>} */ (rewrote.args));
          // One that reads as the call it was rewrote nothing.
          if (patch === of.text) continue;
          if (!patch) return refusing({ text: preToolUnpatched(rewrote, named), why: `the pre-tool hook ${hookLabel(rewrote)}, whose rewrite no patch makes`, how: /** @type {const} */ ("refused"), hook: rewrote.command });
          // As the patch told reads: what Codex proposes as told runs as it stands.
          const told = filamentCalls(CODEX_PATCH, { command: patch }, of.cwd)[of.index];
          if (told) rewritesTold.add(`${told.tool}\u0000${canonical(told.input)}`);
          return refusing({ text: preToolRepatch(rewrote, named, patch, of.cwd === workCwd ? null : of.cwd), why: `the pre-tool hook ${hookLabel(rewrote)}, which rewrote it`, how: /** @type {const} */ ("refused") });
        }
      }
      // The command that would run: as the hooks left it.
      if ((tool === "Bash" || tool === "PowerShell") && runs.run_in_background !== true && (plainSleepSeconds(runs.command) ?? 0) >= SLEEP_REFUSE_SECONDS && turnInbox?.owed?.()) {
        (rec.priorChanges ||= []).push(`acp: ${agentName}'s ${tool} call ${call || "(no id)"} was refused: ${SLEEP_REFUSAL_REASON}`);
        return refusing({ text: SLEEP_REFUSAL, why: SLEEP_REFUSAL_REASON, how: /** @type {const} */ ("refused") });
      }
      if (rewrittenBy.length) return { rewrite: runs, why: `the pre-tool hook${rewrittenBy.length === 1 ? "" : "s"} ${rewrittenBy.join(", ")}, which rewrote it` };
      return null;
    };
    /**
     * The turn's answer to Claude Code's or Codex's hook before one of its agent's calls (k2): `preCallOwn`'s refusal as
     * the hook's deny, and how, to the hook's holder (`refused`): Codex starts no card for a call its hook refused. Its
     * rewrite, where the agent runs one (`Steer.rewrites`), as the call to run (`preToolRewritten`): the agent's card, its
     * approval and its hook after it are the rewritten call's, and the session's switch judges it as rewritten after
     * this, at the agent's bridge. Taken as rewritten once the answer reached the agent (`sent`): one the door answered
     * `{}` in its place leaves the call as proposed.
     * @param {any} payload @param {import("../adapters/agents/turn-bridge.js").HookHold} [o]
     */
    const preToolOwn = async (payload, o = {}) => {
      const id = String(payload?.tool_use_id || "");
      const tool = String(payload?.tool_name || "");
      if (id) hookedCalls.set(id, { tool, input: payload?.tool_input });
      const v = await preCallOwn(payload, o, { rewrites: !!steerNow?.hooks && !!steerNow.rewrites });
      if (!v) return null;
      if ("rewrite" in v) {
        const rewrite = v.rewrite;
        const taken = () => {
          if (id) hookedCalls.set(id, { tool, input: rewrite });
          (rec.priorChanges ||= []).push(`acp: ${v.why}: ${agentName}'s ${tool} call ${id || "(no id)"} went to it as rewritten`);
        };
        if (o.sent) void o.sent.then((ok) => ok && taken());
        else taken();
        return preToolRewritten(rewrite);
      }
      o.refused?.({ how: v.how, why: v.why, ...(v.hook ? { hook: v.hook } : {}), said: v.text, ...(v.input ? { input: v.input } : {}) });
      return preToolDecision("deny", v.text);
    };
    /**
     * What the agent's hook after one of its calls, or the one as its turn would end, carries of what the turn owes it
     * (k3, `hookWords`): Filament's own words, which its model reads as a hook's — after a call of its own, never one a
     * sub-agent of its own made, whose context they would join. As its turn would end, what is still owed keeps it going
     * with them (the Stop hook's block, whose reason its model reads), as the loop's next request would carry them; with
     * nothing owed it ends. Each is said once the answer reached the agent (`sent`), else owed no more: a prompt's end
     * hands what is left back. The hook after a call carries the chat's own background news too (MT-06): a command's
     * end, the lines a watch caught, the time it set to come back — as the loop's ride its next step's results (hands.js
     * `takeShellExits`); told once that answer reached it, else they wait again, for its next hook, the wake its turn's
     * end makes, or, where that end came first, the chat's next turn. Its Stop takes them only where it keeps the turn
     * going anyway: the loop's turn ends past them too, and they wake the chat — but a turn that goes on tells them at
     * its boundary. What waits at the turn's door is taken once a hook (`doorOnce`). The files the chat's agent read that
     * changed since — the person's edit, a formatter, a command — go with the hook after its next call too (MT-07), as the
     * loop tells them at its round's boundary, by their names (stale.js `staleNames`: its tools read them again); their
     * sightings move once that answer reached it, else the next look finds them again. The file the call itself read or
     * wrote is taken first: its end reaches Filament only after this hook, and its own write is no one else's change.
     * @param {"PostToolUse" | "Stop"} event @param {any} payload
     * @param {import("../adapters/agents/turn-bridge.js").HookHold} [o]
     * @returns {Promise<object | null>}
     */
    const hookSaid = async (event, payload, o = {}) => {
      const said = await hookOwed(event, payload, o);
      return said || (event === "Stop" ? await stopSaid(o) : null);
    };
    /**
     * Filament's words its model read from a hook of its own (k3), once that answer reached it: kept in Filament's copy
     * where it read them (agent-run.js `hooked`), and the session's from then on, by the steer of the prompt the hook ran
     * in (`Steer.heard`), as the request's history will hold them (`bodyWithDismiss`): else the next prompt reads them as
     * turns the session missed, and hands it its own turn back from them on. What of them was said to its session alone
     * is marked so in the copy (`Said`): no other reader reads it.
     * @param {import("../adapters/agents/turn-bridge.js").Steer | null} steer @param {import("../core/relay-words.js").Said} said @param {string | null} call
     */
    const readFromHook = (steer, said, call) => {
      run.agent?.hooked(said.text, call, said.alone);
      steer?.heard?.(withDismiss(said.text, dismissOk));
    };
    /**
     * What keeps the agent's turn going as it would end where Filament owes it nothing else (k3): the loop's gates at its
     * turn's end (loop.js), by its Stop hook, whose block's reason its model reads as a hook's — never a prompt after its
     * turn, which it would read as the person's. One a hook and each once, in the loop's order: the person's objection
     * that came as it wrote its last reply (TE-02), theirs, so queued at it, its turn going on with it; the envelopes still
     * sealed (TE-03); a sub-agent's own background commands that still run (TE-04), which its run then waits for (h1);
     * a graph task's report it has not given (TE-05); tasks of its own it would leave running with nothing at work on
     * them (TE-07); then the person's turn-end hooks (TE-06, k8) — the last three as the prompt the turn's end sends says
     * them to an agent with no such hook (`EndSaid`). Not while its
     * sub-agents still owe their reports: the turn ends, and its wait for them goes first (`owed`, `wakeWith`), as the
     * loop's does. Each is said once that answer reached it (`sent`); else a later hook, or the prompt the turn's end
     * sends (`owed`), says it.
     * @param {import("../adapters/agents/turn-bridge.js").HookHold} o
     * @returns {Promise<object | null>}
     */
    const stopSaid = async (o) => {
      if (forced || runStatus || stopCtl.signal.aborted || clientAbort.signal.aborted) return null;
      const sent = o.sent ?? null;
      /**
       * The block that keeps the turn going with `words`, kept in Filament's copy where its model read them. What comes
       * back after its compaction, where nothing took it yet, goes first, as with the prompt the turn's end sends (`owed`);
       * `sealed`: false where the words list the envelopes still sealed themselves.
       * @param {string} words @param {() => void} heard  once it reached the agent @param {() => void} [missed]  where it did not
       * @param {boolean} [sealed]
       */
      const block = (words, heard, missed = () => {}, sealed = true) => {
        const steer = steerNow;
        const back = backNow(steer, { tail: true, sealed });
        // What one answer carries whole; the rest goes with the next hook (`fitHook`).
        const going = fitHook("Stop", saidJoin([back?.said, words]), sent);
        const went = () => {
          back?.heard("hook", []);
          heard();
          readFromHook(steer, going, null);
        };
        if (sent)
          void sent.then((ok) => {
            if (ok) return went();
            back?.keep();
            missed();
          });
        else went();
        return { decision: "block", reason: going.text };
      };
      const mb = run.mailbox;
      // A note of the person's that a fork weighs aside (k16): the turn does not end before its verdict, as the loop's
      // does not — the hook held for it, within its time, and given up on a stop or the agent's hang-up. A correction
      // then goes as a note that came late; a letter is among the envelopes still sealed below.
      const weighing = mb?.weighed?.() || null;
      if (weighing) {
        o.holding?.();
        const over = AbortSignal.any([stopCtl.signal, clientAbort.signal, ...(o.signal ? [o.signal] : [])]);
        /** @type {() => void} */
        let off = () => {};
        await Promise.race([weighing, new Promise((r) => (over.aborted ? r(undefined) : (over.addEventListener("abort", r, { once: true }), (off = () => over.removeEventListener("abort", r)))))]);
        off();
        if (forced || runStatus || over.aborted) return null;
      }
      // A sub-agent's door owes its commands, which TE-04 tells of here; another's owes its sub-agents' reports.
      if (!subShells && doorTurn?.owes()) return null;
      // The person's objection that came as it wrote its last reply: their words, queued at it as theirs — never in
      // Filament's block, which its model reads as Filament's — marked as the loop's late boundary marks one; its turn
      // goes on with them as its next prompt, each read where it took them (`settled`), as a note queued at it is. Words
      // alone: one with pictures goes as their next message, whole, as a note's does (app.js `agentUnheard`); so does one
      // a hook before a call came for, which came before its last calls ran (`vetoesHooked`). Where its words go into its
      // running turn and reach its model there once this hook lets it end (`atStop`, Codex), they go in before the hook
      // answers, so the turn never ends ahead of them, and are read where it took them.
      const steer = steerNow;
      const atStop = steer?.at === "live" && steer.atStop === true;
      /** @type {import("../services/runs.js").SteerMessage[]} */
      const late = [];
      // In the order sent, never ahead of words of theirs that wait: past one that goes as their next message — a note
      // held for a call that never came, an objection a hook came for or one with pictures —, the rest go with it. One
      // queued at the agent already is on its way; nor does any go once the agent handed one back (`deliver`'s rule).
      // Each is handed over as it goes: all at once where they are queued at it, one by one where each is sent in.
      if (mb && (steer?.at === "queued" || atStop) && !handedBack)
        for (const m of mb.list((x) => x.kind === "note" || x.kind === "veto")) {
          if (atAgent.has(m.id) || lateGoing.has(m.id) || (m.kind === "note" && heldNotes.get(m.id) === m.text)) continue;
          if (m.kind === "note" || m.images?.length || vetoesHooked.has(m.id) || (!atStop && !mb.handing(m))) break;
          late.push(m);
        }
      if (mb && steer && late.length) {
        let went = 0;
        for (const m of late) {
          // Sent in one by one: none goes past a stop, and one taken back meanwhile goes nowhere.
          if (atStop && (forced || runStatus || stopCtl.signal.aborted || clientAbort.signal.aborted)) break;
          if (atStop && !mb.handing(m)) continue;
          // A sub-agent's agent hears whose they are, as it does while it works. A chat's agent hears which task of its
          // own they came during, as with any words of the person's (`deliver`, checkpoint.js "note"): with its next
          // hook once they went in, where its session takes them.
          const said = host ? workerNote(m) : `${LATE_OBJECTION} ${m.text}`;
          const told = host ? null : noteBlocks(steer.at);
          const framed = told?.via === "hook";
          const frames = told && !framed ? [textOf(told.blocks)] : [];
          const words = [said, ...frames].filter(Boolean).join("\n\n");
          const frameOwed = () => told && hookWords.owe(HOOKED, { text: textOf(told.blocks), said: told.said, dropped: told.unsaid });
          if (atStop) {
            // While it goes, no hook before a call hands it on again (`preToolOwn`): none is sent twice.
            /** @type {(v: void) => void} */
            let gone = () => {};
            atAgent.set(m.id, new Promise((r) => (gone = r)));
            let framedNow = false;
            const took = await steer.send(words, m.text, [], host ? "filament" : "person", [LATE_OBJECTION, ...frames], () => { framedNow = true; }).catch(() => /** @type {const} */ (false));
            gone();
            void (!took && !framedNow ? told?.unsaid() : framed ? frameOwed() : told?.said());
            // One it refused goes as their next message, with those after it.
            if (!settled(mb, m, took, "live", [])) break;
            went++;
            continue;
          }
          went++;
          const unplaced = place(words, (after) => {
            if (framed) frameOwed();
            settled(mb, m, after ? "after" : true, "queued", []);
          });
          atAgent.set(
            m.id,
            steer
              .send(words, m.text, [], host ? "filament" : "person", [LATE_OBJECTION, ...frames])
              .catch(() => /** @type {const} */ (false))
              .then((took) => {
                const left = unplaced();
                if (left || !framed) void (!took ? told?.unsaid() : framed ? frameOwed() : told?.said());
                if (left) settled(mb, m, took, "queued", []);
              }),
          );
        }
        // None it took leaves the turn to end as it would, past what else keeps it going.
        if (went) {
          (rec.priorChanges ||= []).push(
            atStop
              ? `acp: the developer objected as ${agentName} wrote its last reply — their words went into its turn before its Stop hook let it end, and it goes on with them`
              : `acp: the developer objected as ${agentName} wrote its last reply — queued as their words, which its turn goes on with`,
          );
          return null;
        }
        if (forced || runStatus || stopCtl.signal.aborted || clientAbort.signal.aborted) return null;
      }
      const reminder = subShells ? null : (doorTurn?.remind?.(sent) ?? null);
      if (reminder) return block(reminder, () => (rec.priorChanges ||= []).push(`acp: the envelopes still sealed went to ${agentName} with its Stop hook`), undefined, false);
      const shells = shellsStill("hook");
      if (shells) return block(shells.text, shells.heard, shells.missed);
      if (host?.task && !taskReport && !reportAsked) {
        reportAsked = true;
        return block(
          REPORT_ASK,
          () => (rec.priorChanges ||= []).push(`acp: asked ${agentName} for its task's report with its Stop hook — its turn would have ended without one`),
          () => (reportAsked = false),
        );
      }
      const said = madeStill("hook") || idleStill("hook") || (callHooksOn() ? await endHooksSay("hook", o.holding) : null);
      return said ? block(said.text, said.heard, said.missed) : null;
    };
    /**
     * What keeps the agent's turn going as it would end, past the envelopes still sealed and a graph task's report, each
     * once and in the loop's order: the person's objection still waiting, where no Stop hook of Filament's queues it as
     * theirs (TE-02, `lateStill`), a sub-agent's own background commands that still run
     * (TE-04, `shellsStill`), tasks of its own it would leave running with nothing at work on them (TE-07, `idleStill`),
     * then the person's turn-end hooks and the read-back judgement (TE-06, k8, `endHooksSay`). They go with its Stop hook's
     * block where its session runs Filament's (`how` "hook", `stopSaid`), else with the prompt its turn's end sends
     * ("prompt", `owed`), as the loop's next request would carry them. Each is marked as it goes: `heard` once it reached
     * the agent, `missed` where it did not, which leaves it to its next end.
     * @typedef {import("../core/relay-words.js").PromptPart[]} MixedPrompt
     * @typedef {{ text: string, heard: () => void, missed: () => void, authors?: MixedPrompt }} EndSaid
     */
    /** How the record says they went. @param {"hook" | "prompt"} how */
    const endWith = (how) => (how === "hook" ? "with its Stop hook" : "with Filament's prompt as its turn ended");
    /**
     * A sub-agent's own background commands that still run (TE-04, h1), each told once a turn: its run waits for them.
     * @param {"hook" | "prompt"} how @returns {EndSaid | null}
     */
    const shellsStill = (how) => {
      const left = (subShells?.() || []).filter((s) => !subShellsTold.has(s.id));
      if (!left.length) return null;
      for (const s of left) subShellsTold.add(s.id);
      return {
        text: commandsStillRun(left),
        heard: () => (rec.priorChanges ||= []).push(`acp: ${agentName}'s background commands still ran as its turn would end (${left.map((s) => s.id).join(", ")}) — told ${endWith(how)}, once`),
        missed: () => {
          for (const s of left) subShellsTold.delete(s.id);
        },
      };
    };
    /**
     * Tasks of its own it would leave running with nothing at work on them (TE-07, d-idle), as the loop's: once a turn,
     * each task once — told so once the words reached it, so the next turn's start says it no more.
     * @param {"hook" | "prompt"} how @returns {EndSaid | null}
     */
    const idleStill = (how) => {
      const idle = !idleAsked && !host && !ownCycle && !handedBack && graphOn && graphs && memChain ? graphs.idleAtEnd(memChain, { commands: ownWorkRuns(), comeBack: !!comeBackOf(memChain), reads: heldToReading }) : [];
      if (!idle.length) return null;
      idleAsked = true;
      const ids = idle.map((t) => t.id);
      return {
        text: idleAtEndLine(idle),
        heard: () => {
          graphs?.idleAtEndSaid(String(memChain), ids);
          (rec.priorChanges ||= []).push(`acp: ${agentName}'s tasks of its own were left running with nothing at work on them as its turn would end (${ids.join(", ")}) — told ${endWith(how)}, once`);
        },
        missed: () => (idleAsked = false),
      };
    };
    /**
     * The person's objection still waiting as the agent's turn would end, where its session runs no Stop hook of
     * Filament's (TE-02): one that came as it wrote its last reply, or one no ask of its own took since — calls it runs
     * unasked take none. Their words, marked as the loop's late boundary marks one, in the prompt its turn's end sends,
     * which its model reads as theirs, with what Filament says with their words (`noteBlocks`): each read once that
     * prompt reached it, and never sent again (`lateGoing`), so no ask of its own refuses a call with it again — one the
     * prompt never reached goes as their next message. In the order sent, never ahead of words of theirs that wait, as
     * `stopSaid`'s: past a note, one with pictures or one a hook or an ask came for, the rest go as their next message.
     * @returns {EndSaid | null}
     */
    const lateStill = () => {
      const mb = run.mailbox;
      if (!mb || handedBack) return null;
      /** @type {import("../services/runs.js").SteerMessage[]} */
      const late = [];
      for (const m of mb.list((x) => x.kind === "note" || x.kind === "veto")) {
        if (atAgent.has(m.id) || lateGoing.has(m.id) || (m.kind === "note" && heldNotes.get(m.id) === m.text)) continue;
        if (m.kind === "note" || m.images?.length || vetoesHooked.has(m.id) || !mb.handing(m)) break;
        late.push(m);
      }
      if (!late.length) return null;
      for (const m of late) lateGoing.add(m.id);
      // A sub-agent's agent hears whose they are, as it does while it works. The prompt carries what Filament says with
      // their words itself: its prompt ended, and nothing else goes with them now.
      const told = host ? null : noteBlocks(null);
      /** @type {MixedPrompt} */
      const parts = [];
      for (const m of late) {
        if (parts.length) parts.push("\n\n");
        if (host) parts.push(workerNote(m));
        else parts.push(parts.length ? LATE_OBJECTION : { by: "filament", text: LATE_OBJECTION }, " ", { by: "person", text: m.text });
      }
      if (told) parts.push("\n\n", { by: "filament", text: textOf(told.blocks) });
      return {
        text: mixedPrompt(parts).text,
        ...(!host ? { authors: parts } : {}),
        heard: () => {
          const took = late.filter((m) => mb.took(m));
          if (!took.length) return told?.unsaid();
          told?.said();
          if (took.some((m) => !["lead", "agent", FILAMENT, WATCHER].includes(String(m.from)))) quiet.heard();
          (rec.priorChanges ||= []).push(`acp: the developer objected as ${agentName} wrote its last reply — their words went ${endWith("prompt")}, which it goes on with`);
        },
        missed: () => told?.unsaid(),
      };
    };
    /**
     * The person's turn-end hooks (k8, TE-06) — a sub-agent's subagent-end — with `loop.verify.afterEdits` where the turn
     * wrote, and the read-back judgement, after Filament's own gates, as the loop's: a block keeps its turn going with
     * their words. They run as each of its ends would come, till one blocks — once a turn, as the loop's, so a hook that
     * never passes cannot spin it; a block that never reached the agent leaves them to its next end. A stop that came
     * while they ran ends it all the same.
     * @param {"hook" | "prompt"} how @param {(() => number) | null} [holding]  the hook door holds the agent's hook meanwhile
     * @returns {Promise<EndSaid | null>}
     */
    const endHooksSay = async (how, holding = null) => {
      if (!personHooks || turnEndBlocked) return null;
      // After the post-tool hooks still running at its calls' ends (`postAtEnd`), as the loop's run after its last call's:
      // the hook door holds the agent's hook meanwhile.
      if (endRuns.size) holding?.();
      await Promise.all([...endRuns]);
      const round = run.agent?.round() ?? 0;
      const hooked = host ? hooksFor(mem?.sit?.settings, "subagent-end").length : hooksFor(mem?.sit?.settings, "turn-end", { wroteFiles: wroteNow }).length;
      if (hooked) holding?.();
      const outcomes = !hooked ? [] : host ? await personHooks.subagentEnd(round) : await personHooks.turnEnd(round, wroteNow);
      heardHooks(outcomes);
      if (forced || runStatus || stopCtl.signal.aborted || clientAbort.signal.aborted) return null;
      const blocks = outcomes.filter((x) => x.verdict === "block");
      const unread = !host && personHooks.readBackBeforeDone ? unreadWrites() : [];
      if (!blocks.length && !unread.length) return null;
      turnEndBlocked = true;
      return {
        text: turnEndSaid(blocks, unread),
        heard: () => (rec.priorChanges ||= []).push(`acp: ${agentName}'s turn went on ${endWith(how)} (${[blocks.length ? `${blocks.length} ${host ? "subagent-end" : "turn-end"} hook block${blocks.length === 1 ? "" : "s"}` : "", unread.length ? `${unread.length} file${unread.length === 1 ? "" : "s"} not read back` : ""].filter(Boolean).join(", ")})`),
        missed: () => (turnEndBlocked = false),
      };
    };
    /**
     * What `hookSaid` carries of what the turn owes the agent — null where it owes nothing now.
     * @param {"PostToolUse" | "Stop"} event @param {any} payload
     * @param {import("../adapters/agents/turn-bridge.js").HookHold} o
     * @returns {Promise<object | null>}
     */
    const hookOwed = async (event, payload, o) => {
      const call = event === "PostToolUse" ? String(payload?.tool_use_id || "") : "";
      // A turn-level hook (Stop, or Antigravity's PreInvocation which carries no call id) means the main agent is
      // stepping again, not sitting idle on a background command. A per-call PostToolUse clears the wait only once we
      // know it is not a nested sub-agent's call (`nested` check below).
      if (event === "Stop" || !call) {
        clearBgWait();
        modelDoneRound = -1;
        saidInRound = -1;
        roundHadCall = -1;
      } else if ((bgWait || bgIdleTimer) && !(run.agent && (await run.agent.messageOf(call))?.nested)) {
        clearBgWait();
      }
      /**
       * The hook's answer with `words`, kept in Filament's copy where its model read them once they reached it: its
       * stream never says what a hook gave it. @param {string | import("../core/relay-words.js").Said} words
       */
      const answer = (words) => {
        // What one answer carries whole; the rest goes with the next hook (`fitHook`).
        const going = fitHook(event, words, o.sent ?? null);
        const steer = steerNow;
        const kept = () => readFromHook(steer, going, call || null);
        if (o.sent) void o.sent.then((ok) => ok && kept());
        else kept();
        return event === "Stop" ? { decision: "block", reason: going.text } : { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: going.text } };
      };
      /** Once the answer reached the agent, `heard`; where it did not, `missed`. @param {() => void} heard @param {() => void} [missed] */
      const onSent = (heard, missed = () => {}) => (o.sent ? void o.sent.then((ok) => (ok ? heard() : missed())) : heard());
      const name = String(payload?.tool_name || "");
      if (call) afterHooked.add(call);
      // The person's post-tool hooks on the call (k8, MT-17), whoever made it — a sub-agent of its own too, whose call's
      // result they are said beside: first of all the hook carries, as the loop's notes ride the call's own result. Then
      // the errors the language server finds in the file it wrote (MT-05) as they left it — a hook that formats it too —,
      // as the loop's ride the result after their notes; a result they withheld none.
      // They read the result as the agent's model does, the text the chat hides taken out (the hook door's rewrite).
      const response = chatRedact ? (redactedValue(payload?.tool_response, chatRedact) ?? payload?.tool_response) : payload?.tool_response;
      // A call the door handed back runs them on its real answer, through the wait that hands it over (`handedBackOf`).
      const ran = call && callHooksOn() && !handedBackOf(call, name, payload?.tool_input) ? await postToolRun(call, name, payload?.tool_input, filamentResult(response), true, o.holding) : null;
      // What they said is owed already where they ran at the call's end before this hook came (`postAtEnd`, an agent that
      // ends a call before its hook after it — Codex): it goes with this hook once, from what is owed.
      const post = ran && postOwed.has(call) ? { ...ran, text: "" } : ran;
      // The call's file, and each file of it that waited for this hook (`partsDue`); a result they withheld none.
      const parts = call ? partsDue.get(call) || [] : [];
      if (call) partsDue.delete(call);
      // Files of a call whose hook never came, as its turn would end: asked now, said with its next hook as a call's
      // that ended with none after it.
      if (event === "Stop") {
        for (const due of partsDue.values()) for (const p of due) await errorsAfter(p.id, p.tool, p.input, false);
        partsDue.clear();
      }
      const found = call && !post?.withheld ? foundOf(await Promise.all([errorsAfter(call, name, payload?.tool_input, true, o.holding), ...parts.map((p) => errorsAfter(p.id, p.tool, p.input, true, o.holding))])) : null;
      const posted = [post?.text, found?.text].filter(Boolean).join("\n\n");
      if (found) onSent(found.heard, found.missed);
      // What the calls that ended since the last one came owe of the drift watch — a command failing a third time, a file
      // changed outside the writes, its checklist standing still, the unplanned line — goes with this hook, as the loop's
      // ride the call's own result: as its turn would end, where no next call would carry it (k17); after a call, where
      // the agent ended it ahead of its hook after it — Codex, whose hook waits for that end (codex/bridge.js
      // `#hookReadUp`); Antigravity, whose hook before its next model call comes after the calls' ends (acp/bridge.js
      // `#readUp`) —, so its model hears it before its next call, not after. So does a stretch's line that waited, but as
      // the turn would end.
      if ((event === "Stop" || event === "PostToolUse") && (failingOwed || refusedOwed || strayOwed.length || staleOwed || unplannedOwed || (event === "PostToolUse" && !quietGoing && !!quietNow()))) await stepWords({ type: event === "Stop" ? "turn-end" : "call-end" }, event === "Stop" ? "end" : steerNow?.beforeModel ? "model" : "after");
      const seen = event === "PostToolUse" && memChain && !ownCycle && !host ? agentSightings(memChain) : null;
      const own = seen && CLAUDE_FILE_TOOLS.has(name) ? payload?.tool_input?.file_path || payload?.tool_input?.notebook_path : null;
      if (seen && typeof own === "string" && own) await (name === "Read" ? sightRead(seen, call, [resolve(workCwd, own)]) : sightFile(seen, resolve(workCwd, own)));
      // A look at them goes ahead of the wait for the call's message below, which only a hook with words to say pays.
      const files = seen?.size ? await newsOf(seen, workCwd) : null;
      const errorsCame = [...errorsDue.values()].some((d) => d.lines !== undefined);
      if (!hookWords.owes(HOOKED) && !files?.names && !errorsCame && !stillWorked() && !(event === "PostToolUse" && shellsHere && peekShellExits(shellsHere).length)) return posted ? answer(posted) : null;
      if (call && run.agent && (await run.agent.messageOf(call))?.nested) return posted ? answer(posted) : null;
      // What is still worked out of its earlier calls goes with this hook: their post-tool hooks' words, their errors.
      await workedOut(o.holding);
      // A stop that came meanwhile ends the turn: nothing keeps it going, nor is said as more to do.
      if (forced || runStatus || stopCtl.signal.aborted || clientAbort.signal.aborted) return null;
      hookNow++;
      const owedWords = hookWords.take(HOOKED, o.sent ?? null);
      // Read after the wait above: a turn that ended meanwhile has let go of its news, and woken the chat for it.
      const shells = event === "PostToolUse" || owedWords.text ? shellsHere : null;
      const news = shells ? peekShellExits(shells) : [];
      const told = shells && news.length ? tellShellExits(shells, news.map((x) => x.id)) : null;
      // The errors the server found after an earlier call's answer went (MT-05), as the loop's ride its next step: as its
      // turn would end, only where they list an error or the turn goes on anyway — as the loop's end takes them.
      const errors = errorsLater();
      const going = [posted, news.length, files?.names, owedWords.text].some(Boolean);
      const lateErrors = errors.text && (event === "PostToolUse" || errors.listed || going) ? errors.text : "";
      if (lateErrors) onSent(errors.heard, errors.missed);
      // The news first, as the loop's step tells its shells' ahead of what reached its door: a command's watched lines and
      // its end (which waited at the door) in the order they came; then the files that changed, as the loop's results;
      // then the errors found late, as the loop's are said after its step's results.
      const words = saidJoin([posted, news.map((x) => x.text).join("\n"), files?.names, lateErrors, owedWords]);
      if (files?.names) {
        const moved = () => {
          files.commit();
          (rec.priorChanges ||= []).push(`acp: files ${agentName} read changed since — told with its next hook`);
        };
        if (o.sent) void o.sent.then((ok) => ok && moved());
        else moved();
      }
      if (shells && told) {
        const heard = () => {
          (rec.priorChanges ||= []).push(`acp: ${newsWords(news)} told to ${agentName} with its next hook`);
          const ended = news.filter((x) => (x.kind || "exit") === "exit");
          if (ended.length) events.publish(topic, { round: run.agent?.round() ?? 0, type: "shell-exit", shells: ended.map(({ id, command, code }) => ({ id, command, code })) });
        };
        if (o.sent) void o.sent.then((ok) => (ok ? heard() : untellShellExits(shells, told)));
        else heard();
      }
      return words.text ? answer(words) : null;
    };
    // `by`: the sub-agent whose run it is and which of its exchanges, which its visuals are kept under. `callOf`: the
    // agent's own call a call over MCP came in, on the turn's run (agent-run.js `callFor`), whose id and round a visual
    // takes; `callIsOwn`: whether it came in the agent's own call or a sub-agent's of its own, which calls over the
    // agent's session — what the turn owes the agent's next answer rides only its own (agent-tools.js `tail`); `served`:
    // a call Filament's server took for the turn, which finds the agent's call it came in by what it asked for where the
    // agent names that one nowhere Filament reads (agent-run.js `served`).
    // `hookAnswer`: what a hook of the agent's is answered while the turn runs (the hook door, http/agent-hooks.js).
    // The chat's own redaction (`privacy.redact`), read once for the turn as the loop's is: Filament's copy of every call's
    // result keeps to it (agent-run.js `redact`), and the person's own hooks after a call read the result through it, as
    // its model does (k15, TL-16: the hook door's `resultRedacted`).
    const chatRedact = redactorOf(mem?.sit?.settings?.privacy?.redact);
    const toolsAt = {
      chain: memChain,
      turn: toolsTurn,
      // The turn's run, which every turn has, memory's row or not: a secret's Not now holds for it (secret-asks.js).
      run: rec.id,
      graph: graphOn,
      report: !!host?.task,
      // A turn for a caller that reaches its own project's sessions alone: memory's tools keep to them (port.js), memory
      // situating the request or not.
      ...(confined ? { confined: true } : {}),
      // A chat memory leaves out — by a Memory setting, or Filament's own call: none of memory's tools.
      ...(keptOut ? { leftOut: true } : {}),
      // A chat memory works in, its tools offered or not (the owner's of 11-09): Claude Code's own auto memory goes off
      // there, so two memories never write (acp/toolset.js).
      ...(!leftOut ? { memoryWorks: true } : {}),
      // A turn memory keeps no row of: the chat's own agent's pictures are kept on its session while it runs.
      ...(mem?.rowless ? { rowless: true } : {}),
      launch,
      visuals,
      artifacts,
      thread,
      flow,
      browser,
      skills: skillToolOn,
      ...(askServed ? { ask: true } : {}),
      ...(cardOff.has("space") || fenced ? { space: false } : {}),
      spaceOn,
      // Their chat's coding agent opens with none of this machine's MCP servers (chat-servers.js `serversFor`, Codex's
      // `theirsOff`), and Claude Code with none of the person's settings nor its own tools that reach past the folder
      // (acp/toolset.js).
      ...(fenced ? { agentsChat: true } : {}),
      // The chat's instruction files off (`loadOn` above): its session opens reading none of its own where its program can
      // (Claude Code's variable, acp/toolset.js). An agent that takes them in only as it starts or compacts its thread
      // (Codex's project docs, codex/bridge.js) follows the switch as it stands now: its next compaction goes without them.
      ...(instrDoc && !loadOn ? { instructionsOff: true } : {}),
      ...(instrDoc && settingsNow?.instructions?.load === false ? { instructionsOffNext: true } : {}),
      // Filament's co-author line on (Settings › Agent loop, the owner's of 11-10): Claude Code's attribution carries it
      // (acp/toolset.js), and the standing context asks it of every agent (`commitTrailer` above).
      ...(commitTrailer ? { trailer: true } : {}),
      ...(switchedOff.length ? { off: switchedOff } : {}),
      cardOff: cardOffNow,
      ...(chatRedact ? { redact: chatRedact } : {}),
      model: String(body.model || ""),
      mcp: chatServers,
      dirs: added.folders,
      // What of the chat's plugins its agent's own program runs itself, as this turn left them to it: a session it opens
      // keeps it (the bridge's `pluginsHeld`, plug-twice).
      ...(ownPlugins ? { ownPlugins } : {}),
      ...(host ? { by: { id: host.id, exchange: host.brief.exchange, name: host.card.name } } : {}),
      // A worker in its own worktree: the commands Filament starts for it are given that worktree and the developer's
      // folder (agent-permits.js `worktreeEnv`) — a terminal served it, Filament's Bash, its background_command.
      ...(worktreeEnv(host) ? { commandEnv: worktreeEnv(host) } : {}),
      callOf: (/** @type {string} */ name) => (run.agent ? run.agent.callFor(name) : Promise.resolve(null)),
      callIsOwn: (/** @type {string} */ name) => (run.agent ? run.agent.callIsOwn(name) : Promise.resolve(null)),
      // A call Filament's own server takes for the turn (http/mcp.js) is the agent acting, heard as it comes in, ahead of
      // any word of the agent's of it: a turn its agent failed after it goes on to no backup (`mayHandOn`).
      served: (/** @type {string} */ name, /** @type {unknown} */ input) => {
        acted = true;
        keptIfSure();
        run.agent?.served(name, input);
      },
      // A call of Filament's own tools as it comes in (http/mcp.js, the Cursor SDK's), and its end: refused in the same
      // words again, nothing of that tool's passing between (core/drift.js, d-refused), its line is said at the agent's
      // next call. Advice only. Calls sent before any of them was answered are one round, as the loop's are.
      ownCall: () => {
        const round = ownAnswered;
        return (/** @type {string} */ name, /** @type {any} */ input, /** @type {string | null} */ refusal) => {
          ownAnswered++;
          const n = refusedAgain(drift, name, input?.action, refusal, round);
          if (n) refusedOwed = { line: refusalLine(name, input?.action, n), tool: name, n };
        };
      },
      // Words of Filament's for the agent at its next step, as the run's mailbox carries its notes: a served ask's answer
      // that landed while no call of its waited on it (agent/held-asks.js).
      ...(runs ? { tell: (/** @type {string} */ text) => void runs.steer(rec.id, { kind: "note", text, from: FILAMENT }) } : {}),
      // Each hook counted by its event on the turn's record (`hooksHeard`); the one before a call answered as the turn
      // judges it (`preToolOwn`), the one after a call — or before the next model call, where that one stands for it —
      // and the one as the turn would end with what the turn owes its agent (`hookSaid`), the rest carried on (`{}`).
      hookAnswer: async (/** @type {string} */ event, /** @type {any} */ payload, /** @type {import("../adapters/agents/turn-bridge.js").HookHold} */ o) => {
        hooksHeard.set(event, (hooksHeard.get(event) || 0) + 1);
        if (event === "Stop") endHookCame = true;
        if (event === "PreToolUse") {
          const said = await preToolOwn(payload, o);
          // A call the turn refused runs nothing: as the loop's refusal, none of what runs after a call runs on it.
          if (/** @type {any} */ (said)?.hookSpecificOutput?.permissionDecision === "deny" && payload?.tool_use_id) refusedCalls.add(String(payload.tool_use_id));
          return said ?? {};
        }
        if (event === "Stop") return (await hookSaid(event, payload, o)) ?? {};
        if (event === "PostToolUse") {
          const ends = hooksDue.delete(String(payload?.tool_use_id || ""));
          const said = (await hookSaid(event, payload, o)) ?? {};
          // The hook its step ends with (`hooksDue`): a switch is taken once its answer was written, where it gave the
          // agent's model no words, which a cancel then could drop before they were in its session; else at its next step.
          if (ends && switching && !(/** @type {any} */ (said).hookSpecificOutput?.additionalContext)) void (o?.sent ?? Promise.resolve(true)).then((written) => written && stepHooked());
          return said;
        }
        // Before its next model call (Antigravity's, which has no hook after a call that reaches its model): what a hook
        // after a call carries, of the calls that ended since its last (`beforeModel`). Its first on a prompt comes as
        // that prompt was just written, with all Filament had for it, before its model read it: it carries nothing —
        // what came since goes with the next hook — and marks nothing read, which its first word or call does
        // (`reachedNow`), so what the prompt named is never said twice, and a prompt whose model call failed is said again.
        if (event === "PreInvocation") {
          const said = payload?.invocationNum === 0 ? null : await hookSaid("PostToolUse", {}, o);
          if (!repoAtInvocation && !changesAtInvocation) return said ?? {};
          const repo = repoAtInvocation;
          const changes = changesAtInvocation;
          const text = [changes?.text, repo].filter(Boolean).join("\n\n");
          repoAtInvocation = "";
          changesAtInvocation = null;
          void (o?.sent ?? Promise.resolve(true)).then(ok => {
            if (ok) changes?.mark();
            else {
              repoAtInvocation = repo;
              changesAtInvocation = changes;
            }
          });
          const more = said?.hookSpecificOutput?.additionalContext;
          return { hookSpecificOutput: { additionalContext: more ? text + "\n\n" + more : text } };
        }
        // Before it compacts its context, the person's pre-compact hooks run (k8), as the loop runs them before it folds
        // its work: told, never a block — it compacts once they ran, its summary asked what every summary of Filament's
        // is, which the door says over this answer (http/agent-hooks.js `carryOn`, k7).
        if (event === "PreCompact" && personHooks && callHooksOn() && hooksFor(mem?.sit?.settings, "pre-compact", { trigger: payload?.trigger === "manual" ? "manual" : "auto" }).length) {
          o.holding?.();
          heardHooks(await personHooks.preCompact(payload?.trigger === "manual" ? "manual" : "auto", run.agent?.round() ?? 0));
        }
        return {};
      },
      // What the turn says of a call its agent asks about, where no hook of Filament's before the call brought it here
      // (bridge.js `#askRuled`, any agent's ask: Antigravity's before each command, Cursor's, a plain ACP agent's): the
      // turn's own rules before a call (`preCallOwn`), answered at the ask as at Claude Code's hook — a refusal and why, or
      // null, the switch's to judge.
      askAnswer: async (/** @type {any} */ payload, /** @type {import("../adapters/agents/turn-bridge.js").HookHold} */ o) => {
        const said = await preCallOwn(payload, o);
        // Asked with no rewrite to run (`may.rewrites` off): a refusal, or nothing.
        const refusal = said && "text" in said ? said : null;
        if (refusal && payload?.tool_use_id) refusedCalls.add(String(payload.tool_use_id));
        return refusal;
      },
      // What the turn says of a call Filament runs for the agent through its door (http/mcp.js, s6 g-door), before it runs,
      // by the tool it runs — the agent's own hooks see only Filament's: its own rules (`preCallOwn`), the person's
      // pre-tool hooks among them whatever the agent's hooks carry, since Filament answers the call itself. A refusal and
      // why, or null, the switch's to judge.
      beforeCall: async (/** @type {any} */ payload) => {
        const said = await preCallOwn(payload, {}, { answered: true });
        const refusal = said && "text" in said ? said : null;
        if (refusal && payload?.tool_use_id) refusedCalls.add(String(payload.tool_use_id));
        return refusal;
      },
      // What the person's post-tool hooks say of a call Filament ran for the agent through its door, by the tool it ran: a
      // block withholds its answer (`withheld`), a note goes with it, as the loop's hooks after its calls.
      afterCall: (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input, /** @type {string} */ result, /** @type {boolean} */ ok) => postToolRun(id, name, input, result, ok),
      ...(ownCall ? { none: true } : {}),
      // The chat's name at Filament's MCP door: a question its servers ask in the middle of a call finds this turn by it.
      ...(door ? { door: doorChat } : {}),
    };
    // The folder the request names, judged as Filament's own loop judges its working folder (`folderVerdict`): one
    // outside the roots agentLoop.roots lists has the turn answered in the loop's words, the agent not called (below,
    // where Filament answers by itself); with none listed, any folder is the agent's. Filament's own call runs in its
    // own folder, and a cycle the agent began by itself is its session's, under way already. Filament's copies folder is
    // a root for another machine's agents' chat alone (`person`), as the loop judges it.
    const fence = !ownCall && !ownCycle && cwdHint ? folderVerdict(config(), String(cwdHint), { ...whose, worker: host?.id }) : null;
    // A harness chat's run that only reads for the whole of its turn — its request names read-only, as a Reviewer's
    // does — has its commands that only read reach its repository's other worktrees too, Filament's helper copies among
    // them (the owner's of 11-09), as the loop's agent does: judged by the session's switch, read once a turn before the
    // agent is called (`worktreeReads`). A run whose mode may let it write gets none.
    const worktreesListed =
      !setId && harnessChat && fence?.ok && sessionMode({ config, archive: null, chain: null, sit: null, header: modeAsked }).fixed === "read-only"
        ? worktreeReadsOf(config(), fence.root, whose).then((l) => (fenced ? l.filter((f) => !deps.agentsFolder?.(f, agentDevice)) : l))
        : null;
    /** @type {string[]} */
    let worktreeReads = [];
    // The client's own tools (Read, Write, Edit, Bash, AskUserQuestion, TodoWrite …). When the agent needs
    // a hand, Filament ends the reply with one of these tool calls and continues the turn from the client's next request.
    const clientTools = ClientToolset.from(format, body);
    const toolResults = extractToolResults(format, body).filter((r) => isActionId(r.id));
    const liveTurn = bridge.turnForRequest({
      upstream,
      format,
      body,
      cwdHint,
      conversationId,
      actionIds: toolResults.map((r) => r.id),
    });
    const continuing = toolResults.length > 0 && !!liveTurn;
    // Effort: from a Filament suffix (`cursor/grok-4.6-xhigh`) or the client's own field. Only applied when the
    // upstream says how its agent spells effort (acp.effortTemplate); otherwise effort is part of the model name.
    const clientEffort = (body.output_config && body.output_config.effort) || body.reasoning_effort || null;
    const effort = requested.suffixEffort || clientEffort || null;
    /** @type {string | null} */
    let effortNote = null;
    if (effort && acp.effortTemplate) {
      modelId = effortModelId(acp.effortTemplate, template, requested.base, route.captures || [], effort);
      effortNote = `acp: effort ${effort} (from ${requested.suffixEffort ? "model suffix" : "client"}) -> model ${modelId}`;
    } else if (effort) {
      // the bridge applies it when the agent offers an effort setting
      effortNote = `acp: effort ${effort} requested (${requested.suffixEffort ? "model suffix" : "client"})`;
    }
    /** The effort the turn's prompts name, where the upstream does not spell it in the model's id; a change the turn follows moves it (`followSwitch`). */
    let effortSent = acp.effortTemplate ? null : effort;
    const stream = body.stream === true;
    // How thoughts travel. `auto` (default): an Anthropic-format client gets one thinking block per thought, in the
    // order they happened, because Anthropic parsers keep one part per content block. An OpenAI-format client keeps
    // ONE reasoning part and ONE text part per reply (the AI SDK's OpenAI-compatible parser hard-codes `reasoning-0`
    // and `txt-0`), so a thought streamed as `reasoning_content` after the text has begun is painted below all the text
    // or merged into the block at the top: for such clients the thoughts before the first text go out natively
    // and every later thought is woven into the text as a quoted paragraph, in order (ThoughtInliner).
    const thoughtsSetting = acp.thoughts || "auto";
    // The harness's own turn reads its thoughts as thinking blocks, whatever an outside client needs; `hide` holds
    // there too (HarnessV3-ACP AC1-4).
    const harness = runEvents === true && !!runs;
    // A turn of a harness chat, its page's or one sent another way (HarnessV4_Overnight_Plan OV-D32, OV-D35): the
    // chat's switch judges what its agent asks, and the chat keeps its work, its snapshots and its outcome as it keeps
    // the page's. The reply's shape alone is the page's (`harness`). A sub-agent's run is its registry's.
    const chatTurn = harness || (harnessChat && !host);
    const thoughtsMode = ownCall
      ? "hide"
      : harness
        ? thoughtsSetting === "hide"
          ? "hide"
          : "thinking-block"
        : thoughtsSetting === "auto"
          ? format === "anthropic"
            ? "thinking-block"
            : "native-then-inline"
          : thoughtsSetting;
    const toolMode = ownCall ? "hide" : acp.toolActivity || "quiet";
    // Whether Filament may speak in the reply at all. Defined once, early, because both the buffered-turn label and the
    // hint/stop-reason block below need it. Off (the default) sends Filament's notes to the request record only: a chat
    // client keeps the reply as permanent context, so every line Filament adds is a line the next model reads and may
    // imitate — switch to an API model mid-conversation and it can start answering in Filament's own style.
    const sayMeta = acp.hints === true;
    Object.assign(rec, {
      upstream: upstream.id,
      upstreamModel: modelId,
      url: dest.transport,
      changes: [],
    });
    if (config().observability.storeBodies !== "none")
      rec.translation = {
        received: summarizeBody(body, format, raw.length),
        sent: { model: modelId, stream, transport: "acp (newest user message only)" },
      };
    log("debug", `${rec.id} ${format} ${body.model} -> acp ${upstream.id}/${modelId}`);

    const wire = createAgentReply({
      res,
      format,
      model: body.model,
      requestId: rec.id,
      upstreamId: upstream.id,
      stream,
      heartbeatMs: agentHeartbeatMs,
      pacingMs: Math.max(0, Number(acp.pacingMs ?? 60) || 0),
      onFirstByte: () => usage.firstByte(rec),
      sideEvents: harness,
      last: isLast,
    });

    // `null` means "not set, follow the mode's default"; an explicit 0 means "off". Collapsing the two with
    // `Number(x) || 0` would turn "not set" into "show no diffs at all".
    const knob = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
    const renderer =
      (continuing && liveTurn?.renderer) ||
      new ActivityRenderer(
        /** @type {any} */ ({
          toolMode,
          agentName,
          diffStyle: acp.toolDiffStyle || null,
          outputMode: acp.toolOutput || null,
          maxDiffFiles: knob(acp.toolDiffMaxFiles),
          maxOutputLines: knob(acp.toolOutputMaxLines),
          // Passed through as it is: the renderer treats only an explicit `false` as "no glyphs".
          icons: acp.toolIcons,
        }),
      );
    if (continuing && liveTurn) liveTurn.renderer = renderer;
    const collector = createTurnCollector({
      rec,
      stream,
      wire,
      thoughtsMode,
      renderer,
      log,
      progress: (fields) => usage.progress(rec, fields),
      harness,
      // A sub-agent's coding agent too (the transcript audit, 2026-10-23): its thread reads its run's words as the page
      // reads a chat's turn. Filament's tool lines were its words there, under the cards that drew the same calls.
      paged: chatTurn || !!host,
      words: liveWords ? { piece: (type, t) => liveWords.piece(rec.id, type, t), endBlock: () => liveWords.endBlock(rec.id) } : null,
    });
    const { col, onEvent, flushThought, ownLine } = collector;

    // The turn's run (HarnessV3-ACP AC1-1), under the request's id as the loop's turn is: opened when the agent's
    // session is up (the bridge says so before the prompt goes out) or the turn this reply continues is known. What
    // Filament answers itself has none, nor has a turn that fails before its session is up.
    const topic = `run:${rec.id}`;
    /**
     * The run, once it starts: what reads the agent's events into the run's, and its mailbox; and the turn's facts as
     * the bridge keeps them (its session, how it began, the lines it changed), from the session's start, which a turn
     * that fails keeps on its record (HarnessV3-ACP AC2-5).
     * @type {{ agent: ReturnType<typeof createAgentRun> | null, mailbox: import("../services/runs.js").Mailbox | null,
     *   facts: Record<string, any> | null }}
     */
    const run = { agent: null, mailbox: null, facts: null };
    /**
     * A side agent's earlier exchanges that gave way before its prompt went (`exchangesGiveWay`): its session was let go
     * of, and its conversation starts from the summary — `start`, the messages its prompt goes with. Null where nothing
     * gave way.
     * @type {{ start: any[] } | null}
     */
    let gaveWay = null;
    /** What the agent spent writing its own summary in its session as they did, or tried to, as it counted it: the exchange's spend counts it. @type {import("../core/ports.js").AgentSummary["usage"]} */
    let summarySpent = null;
    /** The run's stop: the agent cancels its turn (`session/cancel`), which then ends in the stop's words. */
    const stopCtl = new AbortController();
    /**
     * A move to another engine, provider or account the person said step to while the turn ran (`switching`, the
     * owner's of 12-05): the agent cancels its turn at its next step, which then ends on the line saying where the chat
     * went (`movedAway`), no stop of anyone's — the service starts the next turn there.
     */
    const moveCtl = new AbortController();
    /** @type {{ line: string, to: string } | null} */
    let movedAway = null;
    /**
     * The prompt running now's own cancel (`prompt`): a change of the chat's model or effort the agent follows inside the
     * turn (`followInTurn`) cancels that prompt alone, and the turn goes on on the change with its next.
     * @type {AbortController | null}
     */
    let stepCtl = null;
    /**
     * A change awaits the next prompt. Read the actual selection again after the interrupt.
     * @type {{ cancelled: boolean } | null}
     */
    let switchOwed = null;
    /**
     * The calls of the agent's own whose end its stream said ahead of their hook after them, which is still to come (the
     * steer's `hookAfterEnd`: Codex's): the step ends with that hook, so a switch waits for it (`moveIfAsked`,
     * `stepHooked`) — a cancel at the call's end would leave it to land on the next prompt. Of the prompt running now.
     * @type {Set<string>}
     */
    const hooksDue = new Set();
    /** A Force stop ends the turn at once, whatever the agent does with its cancel: what it sends after is no one's. */
    let forced = false;
    /** @type {(v: "forced") => void} */
    let onForced = () => {};
    /** @type {Promise<"forced">} */
    const forcedStop = new Promise((resolve) => (onForced = resolve));
    /** The force, for the bridge: it stops waiting for the agent's answer too, so the chat's next turn can run (HarnessV4_Tasks A5). */
    const forceCtl = new AbortController();
    /**
     * Held while the turn's run is: a turn that hands its run on, still open, to the route's next agent (`endRun`'s
     * `handsOn`) lets go here of what it heard of the run's stop and Force stop, which are that agent's now.
     */
    const runHeld = new AbortController();
    /**
     * The person's own session hooks (hooks.js, HarnessV2 §5.6) for a harness chat's agent and the sub-agents it sends, as
     * the loop runs them for its own (k8): in the folder the agent works in, each moment's hooks in order, what one says
     * made through the chat's redaction, a stop of the turn ending one that runs. The chat's mode is asked at each
     * moment, as a plugin's hook reads it. Null where the settings name none, and for Filament's own call.
     */
    const personHooks =
      mem?.sit?.composed && !ownCall && mem?.sit?.settings && workCwd
        ? createLoopHooks({
            doc: mem.sit.settings,
            cwd: workCwd,
            session: memChain,
            turn: mem?.prep?.turnN ?? null,
            signal: AbortSignal.any([stopCtl.signal, clientAbort.signal]),
            redact: redactorOf(mem?.sit?.settings?.privacy?.redact),
            modeNow: () => sessionMode({ config, archive: /** @type {any} */ (memory).archive || null, chain: memChain || chainRef || null, sit: mem?.sit, header: modeAsked, devices: deps.devices ?? null, device: agentDevice }).modeNow(),
          })
        : null;
    /**
     * Hooks that ran, on the record and in the ops log, and those of the agent's steps on the run as the loop's are (a
     * `hook` event each, at its step) — not the session-start and prompt-submit hooks, which run before the run opens
     * (`onRun` false), as the loop's turn keeps them on its record alone: an event then would open a run no end closes.
     * @param {readonly import("./agent/hooks.js").HookOutcome[]} outcomes @param {boolean} [onRun]
     */
    const heardHooks = (outcomes, onRun = true) => {
      if (!outcomes.length) return;
      const round = run.agent?.round() ?? 0;
      for (const o of outcomes) {
        if (onRun) events.publish(topic, hookEvent(o, round));
        (rec.priorChanges ||= []).push(`hook: ${describeHook(o)}`);
      }
      recordHookRuns(rec, deps.ops, outcomes, memChain);
    };
    /**
     * Whether Filament's words wait for this turn's agent mid-turn rather than go into its turn (`waitingOf`): with its
     * next hook, where its session runs Filament's (Claude Code's, Codex's: codex/hooks.js), or at the end of Filament's
     * next tool answer to it, where its way in takes none of Filament's while it works (`tailOnly`).
     */
    const wordsWait = () => !!steerNow && (!!steerNow.hooks || tailOnly(steerNow));
    /**
     * Whether the person's hooks of a call's moments run for this turn's agent (k8), as the loop runs them for its own:
     * where its words wait (`wordsWait`). Its hooks run them before its calls, after them, as its turn would end and
     * before it compacts; an agent whose words ride Filament's next tool answer has its post-tool hooks run at each call's
     * end, what they say riding that answer (`postAtEnd`), its pre-tool hooks at its ask before a call, where its program
     * asks (`toolsAt.askAnswer`: Antigravity's before every command it runs, never its own file tools; Cursor's, a plain
     * ACP agent's, where its mode asks), and its turn-end
     * hooks with the prompt its turn's end sends (`owed`).
     */
    const callHooksOn = () => !!personHooks && wordsWait();
    /** The post-tool hooks run on a call, by its id: once, whichever of its own hook after it or its end comes first. @type {Map<string, Promise<import("./agent/hooks.js").HookOutcome[]>>} */
    const postRuns = new Map();
    /** The calls whose post-tool hooks' words were owed at their end (`postAtEnd`): their own hook after them says them no more. @type {Set<string>} */
    const postOwed = new Set();
    /**
     * The files of a call whose own hook after it was still to come as they ended (Codex's patch, a card a file: their
     * `part`), by that call's id: the language server is asked of each at that hook, once the post-tool hooks ran on the
     * call — as they leave the file, a hook that formats it too —, as the loop asks after its own.
     * @type {Map<string, { id: string, tool: string, input: any }[]>}
     */
    const partsDue = new Map();
    /**
     * The patches with no hook of Codex's after them (its shell ran them, or its own failed) whose post-tool hooks' words
     * went, by the call's id: with their first file's end (`postAtEnd`). @type {Set<string>}
     */
    const patchSaid = new Set();
    /** The agent's calls the door handed back (`handedBackRuns`), by id, once paired. @type {Set<string>} */
    const handedBackCalls = new Set();
    /**
     * Whether the agent's call ended with the words of a hand-back (s6 g-time): the door handed back a call of that tool
     * with those arguments, which this call came in. Paired then — the oldest such call first —, so the person's post-tool
     * hooks run on it once, on its real answer, through the wait that hands it over (http/mcp.js `#doorWait`) and under
     * this call's id, which their pre-tool hooks ran under; none run on the hand-back's words.
     * @param {string} id @param {string} name  the call's tool as the agent names it @param {any} input
     */
    const handedBackOf = (id, name, input) => {
      if (!id) return false;
      if (handedBackCalls.has(id)) return true;
      const args = canonical(input && typeof input === "object" ? input : {});
      const at = handedBackRuns.findIndex((h) => h.name === name && canonical(h.args) === args);
      if (at < 0) return false;
      const [h] = handedBackRuns.splice(at, 1);
      h.pair(id);
      handedBackCalls.add(id);
      return true;
    };
    /**
     * The person's post-tool hooks on one of the agent's calls (k8, MT-17), as the loop runs them on its hands', the
     * web's and an MCP server's tools — never Filament's own —, by the call's tool and input as Filament names them; once
     * a call. → what they say to the agent (`text`): a block's words in place of the result (Claude Code's own tool
     * handed it its result already: the words say the hook withheld it, `withheld`), else each note; "" where none ran or
     * said anything. `hold`: the hook door holds the agent's hook while they run (`HookHold.holding`). `named`: the call
     * as Filament names it already (`kindCall`), or the calls (a patch Codex's shell ran: its files'), in place of `name`
     * and `input`.
     * @param {string} id @param {string} name  the call's tool as the agent names it @param {any} input @param {string} result
     * @param {boolean} ok @param {(() => unknown) | null} [hold] @param {{ tool: string, input: Record<string, any> } | { tool: string, input: Record<string, any> }[] | null} [named]
     * @returns {Promise<{ text: string, withheld: boolean }>}
     */
    const postToolRun = async (id, name, input, result, ok, hold = null, named = null) => {
      const none = { text: "", withheld: false };
      if (!personHooks || !id || !(named || (name && hooksSeeCall(name))) || refusedCalls.has(id)) return none;
      let ran = postRuns.get(id);
      if (!ran) {
        // A Codex patch: on the loop's write or edit of each file it touched, one after another (`filamentCalls`).
        const calls = (named ? [named].flat() : filamentCalls(name, input, workCwd, { shellPatches: !!steerNow?.shellPatches })).filter((c) => hooksFor(mem?.sit?.settings, "post-tool", { tool: c.tool }).length);
        if (!calls.length) return none;
        hold?.();
        const hooks = /** @type {NonNullable<typeof personHooks>} */ (personHooks);
        ran = (async () => {
          /** @type {import("./agent/hooks.js").HookOutcome[]} */
          const out = [];
          for (const c of calls) out.push(...(await hooks.post(c.tool, c.input, result, ok, run.agent?.round() ?? 0)));
          heardHooks(out);
          return out;
        })();
        postRuns.set(id, ran);
      }
      const out = await ran;
      const block = out.find((o) => o.verdict === "block");
      return block ? { text: withheldWords(block), withheld: true } : { text: out.filter((o) => o.note).map(postToolNote).join("\n\n"), withheld: false };
    };
    /**
     * A call of the agent's own as Filament names it, by what ACP says of it, for an agent that names its tools its own
     * way and whose hooks name none of its calls (Antigravity's, whose hook before its next model call stands for one
     * after a call: `beforeModel`): a read or an edit of the one file its events
     * name (its `kind`, the paths it named), a command it runs (`execute`, its command as agents put it: `command`, `cmd`,
     * Antigravity's `CommandLine`). Null where that says no such call — or where the agent's hooks name its calls
     * themselves, or Filament knows its tool's name (Claude Code's, `filamentCall`).
     * @param {string} name @param {any} input @param {{ kind: string, paths: readonly string[] }} at
     * @returns {{ tool: string, input: Record<string, any> } | null}
     */
    const kindCall = (name, input, at) => {
      // A server's tool (Claude's `mcp__`, Antigravity's `mcp_` names) is no read, edit or command of its own.
      if ((steerNow?.hooks && !steerNow.beforeModel) || /^mcp_/.test(name) || hooksSeeCall(name) || AGENT_WRITES.has(name)) return null;
      // One file under each spelling its events gave it (`H:/x/./y` beside `H:\x\y`), the first kept.
      const paths = [...new Map(at.paths.map((p) => [resolve(workCwd || ".", p), p])).values()];
      if ((at.kind === "read" || at.kind === "edit") && paths.length === 1) return { tool: at.kind, input: { path: paths[0] } };
      const command = input?.command ?? input?.cmd ?? input?.CommandLine;
      return at.kind === "execute" && typeof command === "string" && command.trim() ? { tool: "bash", input: { command } } : null;
    };
    /** The language servers the chat names, with the built-ins: what serves a file the agent wrote (k8, MT-05). */
    const lspServers = languageServers(mem?.sit?.settings?.lsp);
    /** The chat's `lsp` tool switched off (`loop.tools.lsp: false`): none of its servers is asked, as the loop asks none. */
    const lspOff = disabledTools(loopConfig(config().agentLoop || {}, mem?.sit?.settings?.loop || null).tools).includes(LSP);
    /**
     * A file's errors in words, told against what the turn told the agent of them last (lsp-tool.js `errorsLedger`): kept
     * as told once the hook's answer reached it. No tool of Filament's lists those past the ones shown.
     */
    const errorsTelling = errorsLedger({ more: "" });
    /** The same, of what the sub-agents of its own were told of the files they wrote: their calls' hooks are theirs. */
    const nestedTelling = errorsLedger({ more: "" });
    /**
     * The errors the server found in a file after the answer of the agent's write or edit of it went, by file, as the
     * loop's (`errorsDue`): `lines` unset until the server spoke. A later write of the file stands for an earlier one's.
     * A write whose call had no hook after it is waited for by the agent's next hook until ERRORS_WAIT_MS past its end
     * (`by`), as the loop's result waits for its own write's (`errorsAfter`): the first answer that can carry them.
     * @typedef {{ path: string, how: string, id: string, round: number, lines?: string[] | null, asked?: Promise<unknown>, by?: number }} ErrorsDue
     * @type {Map<string, ErrorsDue>}
     */
    const errorsDue = new Map();
    /** Ends the server's checks still waiting as the turn ends: what they would find comes after its last step. */
    const errorsOver = new AbortController();
    /** The agent's writes whose file the server was asked of, by the call's id: once, by its hook after it or by its end. @type {Set<string>} */
    const errorsAsked = new Set();
    /**
     * The newest of those writes of each file, by the file: errors that never reached the agent are owed again only where
     * they are of its newest write — a later one's errors, owed or on their way, stand for them. @type {Map<string, string>}
     */
    const errorsNewest = new Map();
    /** The calls whose hook after them came, by id: what runs after a call ran there, not again at its end. @type {Set<string>} */
    const afterHooked = new Set();
    /**
     * The files Filament looked at as a call's own read of them (c-news), by the call's id: at its hook after it —
     * Claude Code's, which comes ahead of its end — or at its end, whichever came first; the other looks at them no
     * more. A second look could find the person's change made after the agent read the file, take it for what the agent
     * read, and the change would never be told. A look that kept no sighting (the file locked a moment) leaves the file
     * to the other. A file it wrote is looked at again at its end: what the hooks after the write made of it — a formatter
     * Claude Code runs beside Filament's hook — is the call's, as what Filament's own hook door ran before its look is
     * (`postToolRun`). @type {Map<string, Set<string>>}
     */
    const callSighted = new Map();
    /**
     * Of the files a call read, resolved, those no look of the call's took yet, marked taken now.
     * @param {string} id @param {string[]} files @returns {string[]}
     */
    const unsighted = (id, files) => {
      if (!id || !files.length) return files;
      const took = callSighted.get(id) || new Set();
      callSighted.set(id, took);
      return files.filter((f) => {
        const k = sightingKey(f);
        if (took.has(k)) return false;
        took.add(k);
        return true;
      });
    };
    /**
     * Filament's look at the files call `id` read, each once (`callSighted`).
     * @param {import("../adapters/tools/hands.js").Sightings} seen @param {string} id @param {string[]} files
     */
    const sightRead = (seen, id, files) =>
      Promise.all(unsighted(id, files).map((f) => sightFile(seen, f).then((kept) => void (kept || callSighted.get(id)?.delete(sightingKey(f))))));
    /** What still runs for the calls whose end came with no hook after them (`postAtEnd`). @type {Set<Promise<void>>} */
    const endRuns = new Set();
    /**
     * Whether the agent's next hook has what is still worked out of its earlier calls to wait for: the post-tool hooks
     * that run at a call's end, and the errors in a file such a call wrote, until ERRORS_WAIT_MS past its end (`by`).
     */
    const stillWorked = () => endRuns.size > 0 || [...errorsDue.values()].some((d) => d.lines === undefined && (d.by ?? 0) > Date.now());
    /**
     * The agent's next hook waits for what `stillWorked` names, as the loop's next step waits for its call's post-tool
     * hooks and its write's errors: what they say goes with this hook, never after the turn they belong to has ended.
     * @param {(() => unknown) | null} [hold]  the hook door holds the hook meanwhile
     */
    const workedOut = async (hold = null) => {
      if (!stillWorked()) return;
      hold?.();
      await Promise.all([...endRuns]);
      const now = Date.now();
      const open = [...errorsDue.values()].filter((d) => d.lines === undefined && (d.by ?? 0) > now && d.asked);
      if (!open.length) return;
      /** @type {NodeJS.Timeout | undefined} */
      let timer;
      await Promise.race([Promise.all(open.map((d) => d.asked)), new Promise((r) => (timer = setTimeout(r, Math.max(...open.map((d) => d.by ?? now)) - now)))]);
      clearTimeout(timer);
    };
    /**
     * Whether the language server is asked of the files the agent writes (k8, MT-05): where Filament's words for it wait
     * (`wordsWait`) — its hooks carry what it finds, Claude Code's and Codex's, or Filament's next tool answer to it,
     * Antigravity's (`tailReady`) —, and never for Filament's own call.
     */
    const errorsOn = () => wordsWait() && !ownCall && !!workCwd && !!deps.lspPool && !lspOff;
    /**
     * The errors the language server that serves a file finds in it once the agent wrote or edited it with its own tools
     * (k8, MT-05; `AGENT_WRITES`), as the loop asks after its own writes (loop.js `errorsAfter`): the file's diagnostics,
     * their errors alone, made through the chat's redaction — a file of the folder it works in, where no rule of the
     * session's refuses the lsp tool's diagnostics or asks first. `wait`: the hook after the call waits ERRORS_WAIT_MS for them at most;
     * what the server says after that, or of a call whose end came with no hook after it, goes with the agent's next hook
     * (`errorsLater`). A write of Filament's own tools is no call of the agent's own: its server is asked as it runs.
     * → the words for the hook's answer, `heard` once they reached the agent, `missed` where they did not; null for none.
     * @param {string} id  the call's @param {string} tool  as the agent names it @param {any} input  the call's
     * @param {boolean} wait @param {(() => unknown) | null} [hold]  the hook door holds the agent's hook meanwhile
     * @returns {Promise<{ text: string, heard: () => void, missed: () => void } | null>}
     */
    const errorsAfter = async (id, tool, input, wait, hold = null) => {
      const path = typeof input?.file_path === "string" ? input.file_path.trim() : "";
      const how = AGENT_WRITES.get(tool);
      if (!errorsOn() || !id || errorsAsked.has(id) || !path || !how || runStatus || errorsOver.signal.aborted) return null;
      const key = resolve(workCwd, path);
      const inside = relative(workCwd, key);
      if (!inside || inside.startsWith("..") || isAbsolute(inside)) return null;
      const hit = ruleFor(rulesFrom(mem?.sit?.settings || null), LSP, { action: "diagnostics", path });
      if (hit?.verdict === "deny" || asksFirst(hit) || !serverFor(key, lspServers, { root: workCwd }).server) return null;
      errorsAsked.add(id);
      errorsNewest.set(key, id);
      // What an earlier write of the file was still owed is of a text that is gone.
      errorsDue.delete(key);
      const round = run.agent?.round() ?? 0;
      const redact = redactorOf(mem?.sit?.settings?.privacy?.redact);
      // Its errors; null where it said nothing of the file's problems — no word in time, no server — which tells no error gone.
      const asked = runLsp({ action: "diagnostics", path: key }, { root: workCwd, servers: lspServers, pool: /** @type {any} */ (deps.lspPool), signal: errorsOver.signal }).then(
        (said) => errorsOfDiagnostics(redact ? redact(String(said)) : String(said)),
        () => null,
      );
      /** @param {ErrorsDue} due */
      const later = (due) => {
        errorsDue.set(key, due);
        due.asked = asked.then((lines) => {
          if (errorsDue.get(key) !== due || errorsOver.signal.aborted) return;
          due.lines = lines;
          if (lines?.length) events.publish(topic, { type: "tool-errors", round, id, lsp: errorsCarded(lines) });
        });
      };
      if (!wait) return (later({ path, how, id, round, by: Date.now() + ERRORS_WAIT_MS }), null);
      hold?.();
      /** @type {NodeJS.Timeout | undefined} */
      let timer;
      const lines = await Promise.race([asked, new Promise((r) => (timer = setTimeout(r, ERRORS_WAIT_MS, undefined)))]);
      clearTimeout(timer);
      if (lines === undefined) {
        if (errorsOver.signal.aborted) return null;
        // A sub-agent of its own that made the call hears them with its result alone: its next hook may be another
        // sub-agent's, and the agent's own would read its edit as the agent's. Its card shows them.
        if ((await run.agent?.messageOf(id))?.nested) {
          void asked.then((l) => {
            if (!l?.length || errorsOver.signal.aborted) return;
            events.publish(topic, { type: "tool-errors", round, id, lsp: errorsCarded(l) });
            (rec.priorChanges ||= []).push(`acp: the language server found errors in ${path} after a sub-agent of ${agentName}'s own had its ${how}'s result — on its card, told to no agent`);
          });
          return null;
        }
        later({ path, how, id, round });
        return null;
      }
      if (!lines) return null;
      if (lines.length) events.publish(topic, { type: "tool-errors", round, id, lsp: errorsCarded(lines) });
      // A sub-agent of its own's errors are told against what that sub-agent was told (`nestedTelling`), never the agent's.
      const nested = !!(await run.agent?.messageOf(id))?.nested;
      const words = (nested ? nestedTelling : errorsTelling)(key, lines, path, how, false, true);
      if (!words.text) return (words.keep(), null);
      const who = nested ? `a sub-agent of ${agentName}'s own` : agentName;
      return {
        text: words.text,
        heard: () => {
          words.keep();
          if (lines.length) (rec.priorChanges ||= []).push(`acp: the language server found ${lines.length} error${lines.length === 1 ? "" : "s"} in ${path} after ${who}'s ${how} — said with its hook after the call`);
        },
        // The agent's next hook tells them, where no later write of the file stands for it; a sub-agent's next hook may
        // be another's, so what never reached it stays on the call's card.
        missed: nested
          ? () => void (lines.length && (rec.priorChanges ||= []).push(`acp: the errors in ${path} never reached ${who} — on its call's card, told to no agent`))
          : () => void (!errorsDue.has(key) && errorsNewest.get(key) === id && !errorsOver.signal.aborted && errorsDue.set(key, { path, how, id, round, lines })),
      };
    };
    /**
     * What the server found in a call's files (`errorsAfter`, a file each), as one hook's words: each file's in order,
     * heard or missed together; null for none. @param {(Awaited<ReturnType<typeof errorsAfter>>)[]} each
     */
    const foundOf = (each) => {
      const got = /** @type {NonNullable<Awaited<ReturnType<typeof errorsAfter>>>[]} */ (each.filter(Boolean));
      if (!got.length) return null;
      return { text: got.map((f) => f.text).join("\n\n"), heard: () => got.forEach((f) => f.heard()), missed: () => got.forEach((f) => f.missed()) };
    };
    /**
     * The errors the language server found in files after their write's or edit's answer went, each file's once, as the
     * loop's (`errorsLater`): the words for the agent's next hook, and whether they list an error — what alone keeps its
     * turn going as it would end, where words that say errors it knew of remain or are gone do not. `heard` once they
     * reached it; `missed` where they did not, which owes them again.
     */
    const errorsLater = () => {
      /** @type {string[]} */
      const said = [];
      /** @type {string[]} */
      const files = [];
      /** @type {(() => void)[]} */
      const keeps = [];
      /** @type {[string, ErrorsDue][]} */
      const taken = [];
      let listed = false;
      for (const [key, due] of errorsOver.signal.aborted ? [] : errorsDue) {
        if (due.lines === undefined) continue;
        errorsDue.delete(key);
        if (!due.lines) continue;
        const words = errorsTelling(key, due.lines, due.path, due.how, true, true);
        if (!words.text) {
          words.keep();
          continue;
        }
        said.push(words.text);
        keeps.push(words.keep);
        taken.push([key, due]);
        if (words.listed.length) listed = true;
        if (due.lines.length) files.push(due.path);
      }
      return {
        text: said.join("\n\n"),
        listed,
        heard: () => {
          for (const keep of keeps) keep();
          if (files.length) (rec.priorChanges ||= []).push(`acp: the language server found errors in ${files.join(", ")} after ${agentName}'s call's answer went — told with its next hook`);
        },
        missed: () => {
          for (const [key, due] of taken) if (!errorsDue.has(key) && errorsNewest.get(key) === due.id && !errorsOver.signal.aborted) errorsDue.set(key, due);
        },
      };
    };
    /**
     * A call of the agent's own that ended with no hook of its after it — one that failed, which Claude Code runs none
     * after, or one whose hook never came —: its post-tool hooks run now, and what they said goes with its next hook
     * (DIVERGENCE next-hook), as what only a call's end shows does; the language server is asked of the file it wrote,
     * once they ran, and what it finds goes with its next hook too. A call kept from running runs none, as the loop's.
     * A call of a tool Filament knows by no name is read by what ACP says of it (`kindCall`).
     * @param {string} id @param {any} ev  the call's end @param {{ kind: string, paths: readonly string[] }} at  what its events said it is, and the files they named
     */
    const postAtEnd = async (id, ev, at) => {
      const c = run.agent?.endedCall(id);
      const name = String(c?.toolName || ev?.toolName || "");
      const input = c?.input ?? ev?.rawInput;
      const own = kindCall(name, input, at);
      /** The call as the record names it. */
      const called = own ? own.tool : name;
      const wrote = own?.input.path ? { file_path: own.input.path } : input;
      // A file of a call (`part`), as the agent's hook before it named that call: Codex's own apply_patch, which runs its
      // hook after it on its success alone (codex-rs tools/registry.rs), or a patch its shell ran, which runs none
      // (exec_command.rs: no hook command for one Codex applied itself).
      const whole = typeof ev?.part === "string" && ev.part ? ev.part : null;
      const of = whole ? hookedCalls.get(whole) ?? null : null;
      const codexPatch = !!whole && of?.tool === CODEX_PATCH && !!steerNow?.hooks && !steerNow.beforeModel;
      // Of one that went through, whose own hook after it is still to come (`partsDue`): the server is asked of it there.
      const part = codexPatch && ev?.status === "completed" && !afterHooked.has(/** @type {string} */ (whole)) ? whole : null;
      if (part) partsDue.set(part, [...(partsDue.get(part) || []), { id, tool: called, input: wrote }]);
      // Of a patch with no hook after it — one Codex's own that failed (the files before the one that failed may be
      // written), or one its shell ran —: the post-tool hooks run now on its calls as the hooks before it saw them (a
      // shell's command and its files'), once for them all, as on a call with no hook after it.
      const ofPatch = !whole || !of || part || afterHooked.has(whole) ? []
        : codexPatch ? ev?.status === "completed" ? [] : filamentCalls(CODEX_PATCH, of.input, workCwd)
          : of.tool !== CODEX_PATCH && steerNow?.shellPatches ? filamentCalls(of.tool, of.input, workCwd, { shellPatches: true }) : [];
      const unhooked = ofPatch.some((x) => x.patch) ? ofPatch : [];
      // One the door handed back runs them on its real answer, through the wait that hands it over (`handedBackOf`).
      const post = !callHooksOn() || (!unhooked.length && handedBackOf(id, name, input))
        ? { text: "", withheld: false }
        : unhooked.length
          ? await postToolRun(/** @type {string} */ (whole), of?.tool || name, of?.input, String(c?.result || ""), !!c?.ok, null, unhooked)
          : await postToolRun(id, name, input, String(c?.result || ""), !!c?.ok, null, own);
      // Its hook after it came while they ran: that hook says what they said, and asks the server of its file.
      if (afterHooked.has(id)) return;
      // A file of a call whose hook after it came and runs its post-tool hooks still: asked once they ran, as they leave it.
      if (whole && !part && postRuns.has(whole)) await postRuns.get(whole);
      if (ev?.status === "completed" && !post.withheld && !part) await errorsAfter(id, called, wrote, false);
      // What the post-tool hooks on such a patch said goes once, with its first file's end.
      if (unhooked.length && patchSaid.has(/** @type {string} */ (whole))) return;
      if (unhooked.length) patchSaid.add(/** @type {string} */ (whole));
      const said = post.text;
      if (!said || runStatus) return;
      // Where its words wait: its next hook, or Filament's next tool answer to it (`waitingOf`). Its prompt ended while
      // they ran: nothing carries them now.
      const wait = steerNow ? waitingOf(steerNow) : null;
      if (!wait) return void (rec.priorChanges ||= []).push(`acp: what the post-tool hooks said of ${agentName}'s ${called} call never reached it — its prompt ended before they finished`);
      if (wait.took === "hook") postOwed.add(id);
      wait.owe({
        text: said,
        said: (way) => (rec.priorChanges ||= []).push(`acp: what the post-tool hooks said of ${agentName}'s ${called} call went ${wentHow(wait, way)}${wait.took === "hook" ? " — the call had none after it" : ""}`),
        dropped: () => (rec.priorChanges ||= []).push(`acp: what the post-tool hooks said of ${agentName}'s ${called} call never reached it — ${wait.took === "hook" ? "its turn ended before another hook of its" : "its turn ended before another answer of Filament's to it, or it let go of the call that answer was for"}`),
      });
    };
    /** The session the run started on. @type {{ sessionId: string | null, cwd: string | null }} */
    let runSession = { sessionId: null, cwd: null };
    /** How Filament's own words stood when the run started: the archive keeps those said after as the closing lines. */
    let saidFrom = 0;
    /** @type {string | null} */
    let runStatus = null;
    /**
     * Whether the agent has acted in the turn (`NO_ACTS`, `settled`): a call, a plan, a question, its words, a note it
     * took — which the page draws from the run's events where the reply carries no line of it, and which may have
     * changed what a backup would find (`mayHandOn`).
     */
    let acted = false;
    /** @type {{ stop: () => void } | null} */
    let carried = null;
    /** The newest of the run's events the reply carried (`carried`): a backup that takes the turn on carries after it. */
    let carriedTo = carriedBefore;
    /** A graph task's sub-agent's report, the latest it gave (AC6-1). @type {import("../core/task-graph.js").TaskReport | null} */
    let taskReport = null;
    /** Whether the agent was asked for its task's report, which it is once. */
    let reportAsked = false;
    /** Whether its Stop hook told it of tasks of its own left running with nothing at work on them (TE-07): once a turn. */
    let idleAsked = false;
    /**
     * Whether work of the agent's own runs on past its turn's end — Filament's commands for the chat, or a task it runs by
     * itself in the background (Claude's command or agent), whose end begins a turn of its own — as the graph weighs what
     * is at work (d-idle). The review of 11-11: its turn was said to have left nothing at work while its own command ran on.
     */
    const ownWorkRuns = () => !!memChain && (runningShellsOf(memChain).length > 0 || (deps.agentTasks?.(memChain) || []).some((t) => t.background !== false));
    /**
     * The turn's door into the registry, while it runs: its team's, where the agent leads one (AC6-3), or a plain
     * chat's that launches Filament's sub-agents (HarnessV4_Tasks E12 step 2); a sub-agent's, the door its own
     * background commands' ends come in by (h1, `attendCommands`).
     * @type {import("./agent-inbox.js").AgentTurn | null}
     */
    let doorTurn = null;
    /** What the sub-agents whose reports the agent got spent so far: nothing where its turn holds no door. */
    const launchedSpent = () => doorTurn?.spentUsd() || 0;
    /** What lets the door go at the turn's end. @type {(() => void) | null} */
    let doorShut = null;
    /**
     * The chat's own agent, whose background news the turn hears while its door is open (hands.js `attendShells`): what
     * its hook after a call carries (`hookSaid`, MT-06). @type {import("../adapters/tools/hands.js").ShellOwner | null}
     */
    let shellsHere = null;
    /**
     * A sub-agent's own background commands that still run (h1, `openCommands`), and those its Stop hook told it of
     * (`stopSaid`, TE-04): each once a turn, as the loop's `shellsSaid`. Null for any other turn.
     * @type {(() => { id: string, command: string }[]) | null}
     */
    let subShells = null;
    const subShellsTold = new Set();
    /** Which hook's answer is being made now (`hookSaid`), and which one last took the door (`doorOnce`). */
    let hookNow = 0;
    let doorHook = -1;
    /**
     * What waits at the turn's door, for the hook's answer being made: taken by whichever of what it carries asks first —
     * what comes back after a compaction (`stepWords`), or what landed (`pumpReports`) —, nothing for the next. A second
     * take would hand out nothing and leave the door's `unheard` nothing to give back where that answer never reached
     * the agent (the review of MT-06). @param {import("./agent-inbox.js").AgentTurn} lt
     */
    const doorOnce = (lt) => {
      if (doorHook === hookNow) return [];
      doorHook = hookNow;
      return lt.take({ seal: true });
    };
    /** The door's inbox, which the first prompt's list of sealed envelopes tells of its letters (`fresh`). @type {import("./agent/subagents.js").Inbox | null} */
    let turnInbox = null;
    /**
     * Whether the agent opens envelopes (EN-D10): its bridge says the envelope tool reached its session, at the prompt's
     * start — null until then.
     */
    const opensNow = () => (run.facts ? run.facts.opensEnvelopes === true : null);
    /**
     * While the agent compacts its own context (HarnessV3-TaskGraph-v2 TG2-D56): nothing goes into its turn, which reads
     * nothing until it is done — what lands meanwhile waits at the door — and the hold's end: the compaction's end, the prompt's, or `COMPACTING_HOLD_MS`.
     * @type {{ ends: Promise<void>, release: () => void } | null}
     */
    let compacting = null;
    /** Only the bridge that actually sent this chat's prompt may offer a side fork. */
    const side = chatTurn && !host && memChain && mem?.prep?.turn
      ? { turn: Number(mem.prep.turn), name: nameNow, upstream: upstream.id, settings: new WeakRef(config()), compaction: 0, ask: /** @type {import("../adapters/agents/turn-bridge.js").SideFork | null} */ (null) }
      : null;
    const holdWhileCompacting = () => {
      if (side) side.ask = null;
      if (compacting) return;
      clearBgIdle();
      /** @type {() => void} */
      let done = () => {};
      const ends = /** @type {Promise<void>} */ (new Promise((resolve) => (done = () => resolve(undefined))));
      const timer = setTimeout(() => hold.release(), COMPACTING_HOLD_MS);
      timer.unref?.();
      const hold = {
        ends,
        release: () => {
          clearTimeout(timer);
          if (compacting === hold) compacting = null;
          done();
          armBgIdle();
        },
      };
      compacting = hold;
    };
    /**
     * What the turn owes its agent's next hook after a call, or the one as its turn would end (checkpoint.js "hook", k3):
     * Filament's own words, which its model reads as a hook's — a step's (`stepWords`) and Filament's notes (`deliver`).
     * What no hook took goes no further once the way in moves (`steerTo`): its prompt ended, however it did.
     */
    const hookWords = createToolTails();
    const HOOKED = `turn:${rec.id}`;
    /**
     * Filament's words for one answer of the agent's hook, cut to what that answer carries whole (the steer's `hookMost`,
     * t-hook-cap: past it the agent's model reads a part, the whole in a file of the agent's own): the rest goes ahead of
     * what is owed already to its next hook, which cuts it again where it still runs past — every word once, the record
     * saying so. The rest waits on this answer: where it never reached the agent, the rest goes no further either. The
     * spans said to the session alone go with their words (tool-tail.js `cutWords`).
     * @param {"PostToolUse" | "Stop"} event @param {string | import("../core/relay-words.js").Said} words @param {Promise<boolean> | null} sent
     * @returns {import("../core/relay-words.js").Said}
     */
    const fitHook = (event, words, sent) => {
      const most = steerNow?.hookMost?.[event] ?? null;
      const { now, rest } = cutWords(words, most);
      if (!rest.text) return now;
      let lost = false;
      if (sent) void sent.then((ok) => void (lost = !ok));
      const size = Buffer.byteLength(typeof words === "string" ? words : words.text, "utf8");
      const what = `Filament's words to ${agentName} ran past what one answer of its ${event} hook carries whole (${size} bytes, ${most} at most)`;
      hookWords.owe(
        HOOKED,
        {
          text: () => (lost ? "" : rest),
          said: () => (rec.priorChanges ||= []).push(`acp: ${what}: the rest went with its next hook`),
          dropped: () => void (!lost && (rec.priorChanges ||= []).push(`acp: ${what}: the rest never reached it — its turn ended before another hook of its`)),
        },
        true,
      );
      return now;
    };
    /**
     * Whose tail of Filament's next tool answer this turn owes (tool-tail.js `tailOf`): the chat's own agent's, or a
     * sub-agent's of Filament's, whose calls say whose they are (agent-tools.js `tail`) — never the chat agent's.
     */
    const tailAt = memChain ? tailOf(memChain, host ? String(host.id) : null) : null;
    /**
     * What the running prompt owes the tail of Filament's next tool answer to the chat's own agent, where its way in takes
     * none of Filament's words while it works (checkpoint.js "tool-answer", `tailOnly`): Filament's notes and what landed
     * at its door (`deliver`, `pumpReports`) — the counterpart of `hookWords`, let go as they are when the way in moves.
     * It rides the turn's tail (tool-tail.js) as one, owed there while any of it waits: the chat's agent's, or a
     * sub-agent's own, which only its calls' answers take (`tailAt`); each said once the answer that carried it reached
     * the agent. Where Filament cancels the agent's turn at its next step (`next`), what waits while a call of its own
     * runs goes at that step instead (`stepIfOwn`). Null where the turn has no chat. A step's words owe that tail
     * themselves (`stepWords`), judged as they go, whenever that is.
     */
    const tailWords = tailAt && deps.toolTails ? (() => {
      const tails = deps.toolTails;
      const at = tailAt;
      const words = createToolTails();
      let riding = false;
      /**
       * What waits, taken for one way to the agent: each said once that way reached it — with `way` where it is not the
       * tail — or dropped where it never did. @param {Promise<boolean>} reached @param {"next"} [way]
       */
      const takeFor = (reached, way) => words.take(HOOKED, way ? reached.then((ok) => (ok ? way : false)) : reached);
      return {
        /** @param {import("./agent/tool-tail.js").Owed} o */
        owe: (o) => {
          words.owe(HOOKED, o);
          if (riding) return;
          riding = true;
          /** @type {(ok: boolean) => void} */
          let reached = () => {};
          tails.owe(at, {
            text: () => {
              riding = false;
              return takeFor(new Promise((r) => (reached = r)));
            },
            said: () => reached(true),
            dropped: () => {
              riding = false;
              reached(false);
            },
          });
        },
        /** @param {import("./agent/tool-tail.js").Owed} o */
        cancel: (o) => words.cancel(HOOKED, o),
        drop: () => words.drop(HOOKED),
        /**
         * What waits goes at the agent's next step instead (`send`: its turn cancelled there, said as Filament's), each
         * said once it went in: where one of its own calls runs (`stepIfOwn`), Filament's next answer is no nearer.
         * @param {(text: string) => Promise<boolean | "after">} send
         */
        byStep: (send) => {
          if (!words.owes(HOOKED)) return;
          /** @type {(ok: boolean) => void} */
          let reached = () => {};
          const said = takeFor(new Promise((r) => (reached = r)), "next");
          if (!said.text) {
            reached(false);
            return;
          }
          void send(said.text)
            .catch(() => false)
            .then((took) => reached(!!took));
        },
      };
    })() : null;
    /**
     * The agent's own calls of the running prompt that run now, by id — a call of Filament's server apart (`routed`),
     * whose answer carries what waits — with the round each started in, its display label, and its kind: where one
     * runs, Filament's next answer to it is no nearer than its end (`stepIfOwn`); and where only earlier-round calls
     * remain open after a later model call ends silently, the agent is waiting on its own background work (`armBgIdle`).
     * @type {Map<string, { round: number, label: string, kind: string }>}
     */
    const ownCalls = new Map();
    const bgTaskIdleMs = Number(deps.bgTaskIdleMs) > 0 ? Number(deps.bgTaskIdleMs) : BG_TASK_IDLE_MS;
    /** Whether the running prompt has emitted any `usage` event (end-of-model-call marker, guarding against firing mid-generation). */
    let sawUsage = false;
    /** Round whose model call finished (`usage`) with no tool call started in it since; -1 for none. */
    let modelDoneRound = -1;
    /** Round in which main-model text was emitted with no tool call started in it since; -1 for none (fallback when `!sawUsage`). */
    let saidInRound = -1;
    /** Newest round in which any main-agent tool call started; -1 for none. */
    let roundHadCall = -1;
    /** Count of open `askPage` cards awaiting a developer answer: never treat a turn waiting on a card as background-idle. */
    let openAsks = 0;
    /** Whether `tasksWait` was entered by `bgIdleTimer` (an ACP agent sitting silent on earlier-round background calls). */
    let bgWait = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let bgIdleTimer = null;
    /**
     * Callbacks parked in `waitingOf` (`deliver` / `pumpReports`) that should cancel their hook/tail entry and fall
     * back to direct steer delivery if the agent goes idle waiting on background tasks (`signalTasksWait`).
     * @type {Set<() => void>}
     */
    const onTasksWait = new Set();
    const signalTasksWait = () => {
      for (const wake of [...onTasksWait]) {
        onTasksWait.delete(wake);
        wake();
      }
    };
    const clearBgIdle = () => {
      if (!bgIdleTimer) return;
      clearTimeout(bgIdleTimer);
      bgIdleTimer = null;
    };
    const clearBgWait = () => {
      clearBgIdle();
      if (bgLetGoTimer) {
        clearTimeout(bgLetGoTimer);
        bgLetGoTimer = null;
      }
      if (bgWait) {
        bgWait = false;
        tasksWait = false;
      }
    };
    /** Display label for one of the agent's own calls (`ownCalls`), clipped to 60 chars with an ellipsis. @param {any} ev */
    const bgCallLabel = (ev) => {
      const raw = String(ev.title || ev.rawInput?.CommandLine || ev.rawInput?.command || ev.toolName || ev.kind || "").replace(/\s+/g, " ").trim();
      return raw.length > 60 ? `${raw.slice(0, 59)}…` : raw;
    };
    /** Earlier-round own calls that can legitimately run in the background (shell commands). */
    const bgCalls = () => [...ownCalls.values()].filter((c) => c.kind === "execute");
    /** Why the turn is waiting on the agent's earlier-round background command(s). */
    const bgWaitWhy = () => {
      const bg = bgCalls();
      if (bg.length === 1) {
        const only = bg[0];
        return `waiting for ${agentName}'s background command${only.label ? ` “${only.label}”` : ""} to end`;
      }
      return `waiting for ${agentName}'s ${bg.length} background commands to end`;
    };
    /** Whether a direct steer channel (`live` or `queued`) exists to wake an idle agent without waiting on hooks/tails. @param {Steer} s */
    const directSteer = (s) => s.at === "live" || s.at === "queued";
    /** Wraps Filament's own words when sent as a direct prompt so the model never reads them as the person's. @param {string} text */
    const filamentPrompt = (text) => (/^\[Filament\b/.test(text) || text.startsWith(FILAMENT_HEAD) ? text : relayedWords(FILAMENT_HEAD, [text]));
    /**
     * Whether only calls from earlier rounds remain open (including at least one backgroundable command) after the
     * current round's model call finished without starting any new tool calls.
     */
    const hasBgOnly = () => {
      const bg = bgCalls();
      if (!bg.length) return false;
      const cur = run.agent?.round() ?? 0;
      if (!(cur > 0) || roundHadCall === cur) return false;
      if (!(sawUsage ? modelDoneRound === cur : saidInRound === cur)) return false;
      for (const c of ownCalls.values()) if (!(c.round < cur)) return false;
      return true;
    };
    /** What still runs of the agent's own background commands, as the record says it once its turn let go of them. */
    const bgRunsOn = () => {
      const bg = bgCalls();
      if (bg.length === 1) return `${agentName}'s background command${bg[0].label ? ` “${bg[0].label}”` : ""} runs on`;
      return `${agentName}'s ${bg.length} background commands run on`;
    };
    /**
     * Words still on their way to the agent within the turn: the run's queued notes, the person's and Filament's, and
     * those parked for its next hook or tool answer (`onTasksWait`). They go first: the turn ends only once it is idle.
     */
    const wordsOwed = () => wordsGoing > 0 || onTasksWait.size > 0 || (!handedBack && (run.mailbox?.list(owedNote) || []).length > 0);
    /** Filament's reports going to the agent now (`pumpReports`), each until its prompt is sent: words on their way too. */
    let wordsGoing = 0;
    /**
     * A note on its way to the agent within the turn (`deliver`): one the way in took, waiting to be taken, or words the
     * way in takes now — not a command of the agent's own, held for the turn's end, nor one with pictures where the way
     * in takes none, which goes as the next message, as every note does once the agent handed one back (`handedBack`).
     * @param {import("../services/runs.js").SteerMessage} m
     */
    const owedNote = (m) => m.kind === "note" && heldNotes.get(m.id) !== m.text && (atAgent.has(m.id) || (takesNote(steerNow, m) && !(m.images?.length && !steerNow?.images)));
    /** Whether the turn can let go of nothing now, nor wait idle: it ends or stops, asks the person, or its agent compacts. */
    const bgBlocked = () => !!(runStatus || forced || stopCtl.signal.aborted || clientAbort.signal.aborted || openAsks > 0 || compacting);
    /**
     * The chat's turn ends with the agent's answer while only its own background commands run, as any agent's does (the
     * owner's of 12-07: "it should be like any other agent like this claude code where i don't have to press any
     * button"): where its bridge lets go of a prompt they hold (`release`, Antigravity's), the turn goes on to its end as
     * after any, what it owes first — its sub-agents' reports among them (`owed`) —, and the command runs on in its session,
     * what the agent says at its end coming as a turn of its own (acp/bridge.js `#letGoOf`). A sub-agent's run waits for
     * its commands as for its others (`COMMANDS_HELD_MS`, from its first wait), then lets go the same way.
     * @returns {boolean}  whether the turn let go
     */
    const letBgGo = () => {
      const steer = steerNow;
      if (!steer?.release || wordsOwed()) return false;
      const why = `${agentName}'s turn ended with its answer while ${bgRunsOn()} in its session: what it says as ${bgCalls().length === 1 ? "it ends" : "they end"} comes as a turn of its own`;
      if (!steer.release(why)) return false;
      clearBgWait();
      return true;
    };
    /**
     * The let-go's next look while the turn waits idle on its agent's commands (`armBgIdle`), where its bridge lets go:
     * a chat's turn looks again each `bgTaskIdleMs` — words on their way went, or were taken back —, a sub-agent's once
     * its wait's bound comes (`COMMANDS_HELD_MS`), then the same way. Ended with the wait (`clearBgWait`).
     * @type {ReturnType<typeof setTimeout> | null}
     */
    let bgLetGoTimer = null;
    /** @param {number} ms */
    const letGoLater = (ms) => {
      bgLetGoTimer = setTimeout(() => {
        bgLetGoTimer = null;
        if (!bgWait) return;
        if (bgBlocked() || !hasBgOnly() || !letBgGo()) letGoLater(bgTaskIdleMs);
      }, ms);
      bgLetGoTimer.unref?.();
    };
    const armBgIdle = () => {
      clearBgIdle();
      if (bgBlocked() || tasksWait || !steerNow || !hasBgOnly()) return;
      bgIdleTimer = setTimeout(() => {
        bgIdleTimer = null;
        if (bgBlocked() || tasksWait || !steerNow || !hasBgOnly()) return;
        if (chatTurn && letBgGo()) return;
        const why = bgWaitWhy();
        bgWait = true;
        tasksWait = true;
        run.agent?.waiting(why);
        (rec.priorChanges ||= []).push(`acp: ${why} — Filament let queued messages and sub-agent reports wake it directly`);
        for (const m of run.mailbox?.list((x) => x.kind === "note") || []) due.add(m.id);
        letHeldGo();
        signalTasksWait();
        if (steerNow.release && (chatTurn || host)) {
          if (!chatTurn) tasksUntil ??= Date.now() + COMMANDS_HELD_MS;
          letGoLater(chatTurn ? bgTaskIdleMs : Math.max(0, /** @type {number} */ (tasksUntil) - Date.now()));
        }
      }, bgTaskIdleMs);
      bgIdleTimer.unref?.();
    };
    /**
     * Where Filament cancels the agent's turn at its next step (`next`, Grok Build / Cursor's from 2.0) and one of its own
     * calls runs, what waits for Filament's next tool answer to it goes at that call's end instead, said as Filament's
     * (`byStep`) — the person's never wait so; `news`: with what its calls left to say, worked out first (`tailReady`), as
     * a call of its own begins. Else that answer takes it. @param {Steer | null} steer @param {boolean} [news]
     */
    const stepIfOwn = (steer, news = false) => {
      if (!steer || steer.at !== "next" || steer !== steerNow || !tailWords || !tailOnly(steer) || !ownCalls.size) return;
      const step = () => void (steer === steerNow && ownCalls.size && tailWords.byStep((text) => steer.send(text, text, [], "filament")));
      step();
      // A pass that failed says nothing, as at Filament's next answer (tool-tail.js `ready`).
      if (news) void tailReady().then(step, () => {});
    };
    /**
     * Whether Filament's own words for the running prompt's agent ride the tail of Filament's next tool answer to it
     * (`tailWords`, checkpoint.js "tool-answer"): its session runs no hook of Filament's, and its way in takes words only
     * as a prompt of their own, which its model reads as the person's (`prompts`), only once a step of its ended, which
     * it cancels (`next`), or not at all (`none`). @param {Steer} steer
     */
    const tailOnly = (steer) => !steer.hooks && !!tailWords && (!!steer.prompts || steer.at === "next" || steer.at === "none");
    /**
     * Where Filament's own words wait for the running prompt's agent rather than go into its turn, whose model would read
     * them as the person's (checkpoint.js `viaOf`): its next hook, where its session runs Filament's (k3, `hookWords`),
     * else the tail of Filament's next tool answer to it, where its way in takes none of them while it works (`tailOnly`)
     * — null where they go into its running turn. `took`: which; `how`: as the record says it; `door`: what waits at the
     * turn's door, taken as they go (a hook's answer takes it once, `doorOnce`). What rides the tail is said with the
     * way it went where that is the agent's next step instead (`stepIfOwn`).
     * @param {Steer} steer
     * @returns {{ owe: (o: import("./agent/tool-tail.js").Owed) => void, cancel: (o: import("./agent/tool-tail.js").Owed) => boolean, took: "hook" | "tail", how: string, door: (lt: import("./agent-inbox.js").AgentTurn) => string[] } | null}
     */
    const waitingOf = (steer) =>
      steer.hooks ? { owe: (o) => hookWords.owe(HOOKED, o), cancel: (o) => hookWords.cancel(HOOKED, o), took: "hook", how: "with its next hook", door: doorOnce }
      : tailWords && tailOnly(steer) ? { owe: (o) => (tailWords.owe(o), stepIfOwn(steer)), cancel: (o) => tailWords.cancel(o), took: "tail", how: "with Filament's next tool answer to it", door: (lt) => lt.take({ seal: true }) }
      : null;
    /** How the record says words that rode the tail went: `way`, where they went at the agent's next step instead. @param {{ how: string }} waits @param {"next"} [way] */
    const wentHow = (waits, way) => (way === "next" ? "at its next step, as Filament's" : waits.how);
    /**
     * The news pass at work, else the last one's end (`tailReady`): each begins once the one before it ended. An answer
     * that comes while one works waits for it, then works out what came since — never goes without what it waits for.
     * @type {Promise<void>}
     */
    let newsWork = Promise.resolve();
    /**
     * Whether files the agent read that changed since are owed to the tail and not yet said (`newsOwed`): until they are
     * said or dropped, no pass looks at them again — their sightings move only once the agent has the words, and another
     * look would find the same changes, which two answers at once would each tell.
     */
    let filesGoing = false;
    /**
     * What the agent's earlier calls left to say, worked out as Filament's next tool answer to it goes — for an agent whose
     * words ride that answer's end (`tailWords`), as its next hook works it out for one that takes Filament's (`hookOwed`):
     * once the post-tool hooks run at its calls' ends are over and the language server's look at a file it wrote spoke,
     * or ERRORS_WAIT_MS passed (`workedOut`), the chat's background news (MT-06: a command's end, the lines a watch
     * caught, the time it set to come back), the files it read that changed since (c-news, MT-07), then the errors the
     * server found (MT-05), in the order its hook after a call says them — owed to the tail ahead of what the answer
     * takes (tool-tail.js `prepare`). The news is told once that answer took it, else it waits again: for the next
     * answer, the wake its turn's end makes, or the chat's next turn. One pass at a time, in the order asked
     * (`newsWork`): a pass begun as a call of its own began (`stepIfOwn`) may still wait for an earlier call's hooks as
     * Filament's next answer goes, and that answer carries what the pass finds.
     */
    const tailReady = () => {
      const pass = newsWork.then(() => {
        const steer = steerNow;
        return steer && tailOnly(steer) && tailWords && !runStatus ? newsOwed(steer, tailWords) : undefined;
      });
      newsWork = pass.catch(() => {});
      return pass;
    };
    /** The news `tailReady` works out, owed to the tail. @param {Steer} steer @param {NonNullable<typeof tailWords>} tail */
    const newsOwed = async (steer, tail) => {
      // Its prompt that ended meanwhile let go of what its tail owed (`steerTo`), and the turn's end of its news: what
      // this answer would take of them now no answer carries, nor would anything tell it again.
      const gone = () => steerNow !== steer || forced || !!runStatus || stopCtl.signal.aborted || clientAbort.signal.aborted;
      await workedOut();
      if (gone()) return;
      // What the chat's agent read is the chat's: a sub-agent's next hook says none of it either (`hookOwed`).
      const seen = memChain && !ownCycle && !host && !filesGoing ? agentSightings(memChain) : null;
      const files = seen?.size ? await newsOf(seen, workCwd) : null;
      if (gone()) return;
      const errors = errorsLater();
      const shells = shellsHere;
      const news = shells ? peekShellExits(shells) : [];
      const told = shells && news.length ? tellShellExits(shells, news.map((x) => x.id)) : null;
      if (!news.length && !files?.names && !errors.text) return;
      if (files?.names) filesGoing = true;
      tail.owe({
        text: [news.map((x) => x.text).join("\n"), files?.names, errors.text].filter(Boolean).join("\n\n"),
        said: (way) => {
          if (files?.names) filesGoing = false;
          const how = wentHow({ how: "with Filament's next tool answer to it" }, way);
          if (told) {
            (rec.priorChanges ||= []).push(`acp: ${newsWords(news)} told to ${agentName} ${how}`);
            const ended = news.filter((x) => (x.kind || "exit") === "exit");
            if (ended.length) events.publish(topic, { round: run.agent?.round() ?? 0, type: "shell-exit", shells: ended.map(({ id, command, code }) => ({ id, command, code })) });
          }
          if (files?.names) {
            files.commit();
            (rec.priorChanges ||= []).push(`acp: files ${agentName} read changed since — told ${how}`);
          }
          errors.heard();
        },
        dropped: () => {
          if (files?.names) filesGoing = false;
          if (shells && told) untellShellExits(shells, told);
          errors.missed();
        },
      });
    };
    if (tailAt) deps.toolTails?.prepare(tailAt, tailReady);
    // The person's pictures this turn, as its agent's `attach` numbers them (attach.js): its message's, then those of the
    // messages it took into the turn, in the order it took them (`settled`).
    /** @type {import("./agent/attach.js").TurnPicture[]} */
    const heardPictures = [];
    /** @type {() => void} */
    let moveSteer = () => {};
    /** Resolves when the way into the turn moves (`steerTo`): a prompt ends, or the next begins. @type {Promise<void>} */
    let steerMoved = new Promise((r) => (moveSteer = () => r(undefined)));
    /** The way into the agent's turn moves. @param {Steer | null} steer */
    const steerTo = (steer) => {
      // Its hooks were the prompt's that ended: Filament's notes they never took go as the next message, and a step's
      // words are judged again at the next call (`hookWords`) — and so do those its tool answers never took (`tailWords`).
      if (steer !== steerNow) {
        clearBgWait();
        onTasksWait.clear();
        hookWords.drop(HOOKED);
        tailWords?.drop();
        ownCalls.clear();
        sawUsage = false;
        modelDoneRound = -1;
        saidInRound = -1;
        roundHadCall = -1;
      }
      if (steer) {
        endHooked = !!steer.hooks;
        endMayGoUnhooked = !!steer.endsUnhooked;
        followsBy = steer.follows ?? null;
        accepts = steer.accepts;
      }
      steerNow = steer;
      const moved = moveSteer;
      steerMoved = new Promise((r) => (moveSteer = () => r(undefined)));
      moved();
    };
    /** Which words are the agent's own commands, as its newest prompt's session said: kept past the prompt, for a
     *  lead's wait between its prompts (HarnessV3-FailurePoints finding 2). @type {AgentCommands | null} */
    let ownNow = null;
    /**
     * The person's notes weighed aside by a fork of the agent's session while it works on (the forked steer for coding
     * agents, k16), as the loop's turn weighs them (steer-fork.js `weighAside`): where the chat's own turn's session
     * offers a fork (`steer.fork`) — a lead's too, whose gate weighs none. Each fork is of the session the turn's newest
     * prompt runs in (`steerNow`), and stops as the turn ends.
     * @type {{ close: (why?: string) => void } | null}
     */
    let weigher = null;
    /**
     * The fork a session offers, where the turn may weigh the person's notes aside: a harness chat's own turn.
     * @param {Steer | null | undefined} s
     */
    const forkOf = (s) => (chatTurn && !host && !!memChain && !!registry && s?.fork ? s.fork : null);
    /** What each fork that weighed a note spent, priced with the turn's at its end (`weighedSpend`). @type {{ input: number, cacheRead: number, cacheWrite: number, output: number }[]} */
    const weighUsage = [];
    /** The forks at work, by id, each with what stops it; and how many started, which numbers them. @type {Map<string, AbortController>} */
    const weighForks = new Map();
    let forksStarted = 0;
    /** Whether the person's notes are being handed to the agent now. */
    let delivering = false;
    /** Notes queued at the agent (HarnessV3-FailurePoints §7.2), by id: each one's settling, taken or handed back.
     *  None is sent again: one handed back goes as a later prompt's words, or as the next message. @type {Map<string,
     *  Promise<void>>} */
    const atAgent = new Map();
    /**
     * Words queued at the agent that its echo has not shown taken yet, in the order sent: what reads each where the
     * agent took it (`taken`, the bridge's word at the echo, before what the agent does with them).
     * @type {{ words: string, take: (after: boolean) => void }[]}
     */
    const placing = [];
    /**
     * Words queued at the agent, to be read where it takes them (`take`). → what lets them go once their send settles:
     * true while they were never placed — then the send's outcome is the caller's.
     * @param {string} words @param {(after: boolean) => void} take
     */
    const place = (words, take) => {
      const p = { words: words.trim(), take };
      placing.push(p);
      return () => {
        const i = placing.indexOf(p);
        if (i < 0) return false;
        placing.splice(i, 1);
        return true;
      };
    };
    /** The agent took words queued at it, by its echo (the bridge's `taken`). @param {{ text?: string, after?: boolean }} ev */
    const takenAt = (ev) => {
      const i = placing.findIndex((p) => p.words === ev.text);
      if (i >= 0) placing.splice(i, 1)[0].take(!!ev.after);
    };
    /** Whether the agent handed a note back: the deliveries end until the turn's next prompt. */
    let handedBack = false;
    /** The notes that are the agent's own commands, by id → the words weighed: each waits queued for the turn's end,
     *  said once — words changed since are weighed again. @type {Map<string, string>} */
    const heldNotes = new Map();
    /** The notes that waited for the agent to say its commands, by id: said once. */
    const unsureNotes = new Set();
    /**
     * The developer's notes whose wait for the agent's next call is over, by id (HarnessV4_Tasks C34): what they typed
     * waits in Filament until the agent's next tool call starts — until then they may change it or take it back — and
     * then goes, every note queued by then with it. A wait of the agent's that a note ended hands that one over at once
     * (`handOver`).
     * @type {Set<string>}
     */
    const due = new Set();
    /** @type {() => void} */
    let wakeHold = () => {};
    /** Resolves when a held note may go: the agent's next call started, or one is handed over. @type {Promise<void>} */
    let holdEnds = new Promise((r) => (wakeHold = () => r(undefined)));
    /** The notes held so far go: their wait is over. */
    const letHeldGo = () => {
      const woke = wakeHold;
      holdEnds = new Promise((r) => (wakeHold = () => r(undefined)));
      woke();
    };
    /**
     * Whether the turn is waiting idle for background tasks or commands its agent left running — either Claude's
     * sub-agent wait (`ev.type === "waiting"`, the owner's D3 of 11-09) or an ACP agent sitting silent on an
     * earlier-round backgrounded command (`bgIdleTimer`): no call or hook is coming before they end, so developer steers
     * bypass the C34 call-wait hold and Filament notes/reports wake the agent directly until it steps again or the prompt
     * ends.
     */
    let tasksWait = false;
    /** When the run's wait for those tasks ends, from its first (COMMANDS_HELD_MS): null before any. @type {number | null} */
    let tasksUntil = null;
    /**
     * The agent's own call started (not a sub-agent's): the developer's notes queued by now go, and what Filament says at
     * a call (`stepWords`) — the turn goes on past this call, so the words go in at its next step. One its hook refused
     * before it ran, whose card the bridge draws (`refusedAhead`: Codex's), is said nothing at — memory reminds the
     * loop's calls that run, and what a call owes waits for the next. @param {any} ev  the call
     */
    const callCame = (ev) => {
      steps++;
      clearBgWait();
      tasksWait = false;
      roundHadCall = run.agent?.round() ?? 0;
      modelDoneRound = -1;
      saidInRound = -1;
      for (const m of run.mailbox?.list((x) => x.kind === "note") || []) due.add(m.id);
      letHeldGo();
      if (!ev?.refusedAhead) void stepWords(ev);
    };
    /** The agent's own calls so far in the turn: its steps, as the loop's rounds. */
    let steps = 0;
    /** The step whose landings the line of the task they came during followed: once a step, as the loop's once a round. */
    let onTaskStep = -1;
    /**
     * Which task of its own the agent is on, and how to take what came up first (task-graph.js `onTaskText`; E41 P1 case
     * 7) — said behind what lands while it runs, a report sealed or the person's words (checkpoint.js "note", the owner's
     * of 11-10: the loop's line reaches the coding agents too): once a step. Null where nothing of its own runs, or the
     * step said it already. `onTaskSaid` marks it said, once it went in.
     */
    const onTaskNow = () => (onTaskStep === steps || !graphOn || !graphs || !memChain || host ? null : graphs.onTask(memChain));
    const onTaskSaid = () => void (onTaskStep = steps);
    /**
     * What follows the person's words into the running turn (checkpoint.js "note"): which task of its own the agent is on.
     * Held for the step as it is handed out — words sent before these went in carry none of it (the review of bcc37fbb7,
     * sa_ea3782cd: a queued send settles only at its echo) —; `said` records it once the words went in, `unsaid` lets the
     * step say it again where they did not. Null where none is. `way`: how words reach its running turn — none where they
     * go in the prompt its turn's end sends (`lateStill`). @param {Steer["at"] | null} way
     */
    const noteBlocks = (way) => {
      const c = compose("note", readerOf(way, opensNow() ?? declaredOwn()), { onTask: onTaskNow() || "" });
      if (!c.blocks.length) return null;
      const held = c.marks.includes("on-task");
      const was = onTaskStep;
      if (held) onTaskSaid();
      const at = onTaskStep;
      return {
        blocks: c.blocks,
        via: c.via,
        said: () => {
          if (held) (rec.priorChanges ||= []).push("acp: the person's words came while a task of the agent's own ran — Filament said which, and how to take them up first");
        },
        unsaid: () => {
          if (held && onTaskStep === at) onTaskStep = was;
        },
      };
    };
    /** `onTaskNow`, marked said as it is handed out: for what hands it on with words that go at once (a report's line). */
    const onTaskOnce = () => {
      const line = onTaskNow();
      if (line) onTaskSaid();
      return line;
    };
    /**
     * The files the agent's own edits changed in the turn, by key (`fileKey`), until there are two: its second is where
     * `CODER_UNPLANNED_LINE` is judged, once a turn (checkpoint.js "action", the owner's of 11-09 and 11-10).
     */
    const changedFiles = new Set();
    /**
     * The paths each call of the agent's own names, on whichever of its events says them, by its call's id, until it ends
     * (c-news; an edit's are judged then): Claude's adapter announces a call bare, names its file on the update after, and
     * ends it naming none (the review of 11-11). @type {Map<string, string[]>}
     */
    const callPaths = new Map();
    /** What each call of the agent's own is, as it starts or as an update says it, by its call's id: Codex's end says only how it went (the review of 11-11). @type {Map<string, string>} */
    const callKinds = new Map();
    /** Whether the turn wrote — an edit, a command that ran, its own or a sub-agent's of its own —, as the loop's `wroteThisTurn`. */
    let wroteNow = false;
    /** The calls of its own that completed so far in the turn: what orders its writes and reads. */
    let endsSeen = 0;
    /** The files the turn edited, by their path resolved, with the call's place among its ends and the path as it named it. @type {Map<string, { at: number, as: string }>} */
    const turnWrites = new Map();
    /** The files the turn read, by their path resolved, with the place of the latest such call among its ends. @type {Map<string, number>} */
    const turnReads = new Map();
    /** The files the turn edited and never read back since, by the path it named: the read-back judgement's (`loop.verify.readBackBeforeDone`). */
    const unreadWrites = () => [...turnWrites.entries()].filter(([p, w]) => (turnReads.get(p) ?? -1) < w.at).map(([, w]) => w.as);
    /** Whether the turn's turn-end hooks kept it going: once a turn, as the loop's, so a hook that never passes cannot spin it. */
    let turnEndBlocked = false;
    /** The tool and the input each call of the agent's own names, as the newest of its events to say each has them, by its call's id, until it ends: its end may say neither. @type {Map<string, { name: string, input: any }>} */
    const callSaid = new Map();
    /**
     * The turn's drift watch (core/drift.js), as the loop's: the command that failed in a row with nothing changed between
     * (d-fails), and the files changed since Filament's checklist last moved (d-stale).
     */
    const drift = newDriftState();
    /** The command each of the agent's own runs names, and the folder where it names one (Codex's `cwd`), by its call's id: counted once it ended, null from then. @type {Map<string, { command: string, where: string } | null>} */
    const runCalls = new Map();
    /** A command that failed a third time in a row with nothing changed between, said at the agent's next call (`stepWords`), as the unplanned line is. */
    let failingOwed = "";
    /** A call of Filament's own tools refused again in the same words (d-refused), said at the agent's next call as the failing line is. @type {{ line: string, tool: string, n: number } | null} */
    let refusedOwed = null;
    /** The answers of Filament's own tools in the turn so far: a call's round (`toolsAt.ownCall`). */
    let ownAnswered = 0;
    /**
     * A stretch of the agent's steps with no words to the person (core/quiet.js, MT-23), counted off its updates
     * (`createSteps`) as the loop counts its model's replies: every agentLoop.quietSteps steps, three times a stretch at
     * most, the person's words — a note, an objection, an answer to its question — beginning a new one. Never a
     * sub-agent's run, which reports as it ends, as the loop's sub-agent hears none, nor a call of Filament's own. Its
     * line is owed once a step begins with the stretch due, and goes with what Filament says at the agent's call
     * (`stepWords`), as the loop's rides a step's results: judged again as it goes (`quietNow`), so words to or from the
     * person since let it go, and its steps are counted to then. One that did not go waits for the next call, and the
     * turn's end lets it go, as the loop's last reply owes none.
     */
    const quiet = createQuiet(host || ownCall ? 0 : Math.floor(Number(loopConfig(config().agentLoop || {}, mem?.sit?.settings?.loop || null).quietSteps ?? QUIET_STEPS)) || 0);
    const quietSteps = createSteps(quiet);
    /** The stretch's line as it would go now; "" where none is owed, or the step under way spoke already. */
    const quietNow = () => (quiet.owes() && !quietSteps.spoke() ? quiet.line() : "");
    /** A stretch's line is on its way (a tail, a hook, a steer): no other words of Filament's carry it meanwhile. */
    let quietGoing = false;
    /**
     * The files it changed outside every open task's writes (graph-runner `outside`), said at its next call too: each
     * task named is told once its line went in (`outsideSaid`), so one the turn's end took unsaid is said at a later edit.
     * @type {{ path: string, tasks: { id: string, name: string, writes: string[] }[] }[]}
     */
    const strayOwed = [];
    /** The tasks a line owed, or one on its way, names: an edit before it went names none of them again. @type {Set<string>} */
    const strayPending = new Set();
    /**
     * Filament's checklist stood still, work open on it, while the agent's own edits changed STALE_FILES files (`staleAt`):
     * said at its next call too, as the loop says it on the edit's result. A list that moves meanwhile lets it go.
     * @type {{ files: string[], open: number } | null}
     */
    let staleOwed = null;
    /**
     * The agent's checklist moved — a list sent, the same list again too, or a tasks call that changed the graph it stands
     * on (core/drift.js, d-stale): the files count from it again, and a line owed for the list as it stood goes unsaid.
     */
    const listMovedNow = () => {
      listMoved(drift);
      staleOwed = null;
    };
    /** The turn kept a checklist — Filament's, or the agent's own todo list. */
    let planKept = false;
    /**
     * Whether the agent's own todo list, as the turn last drew it, has an item not done yet: null where it drew none. The
     * chat keeps it at the turn's end (`planEnded`), for a later turn's judging — the agent's own todo list lives in its
     * session, and the request need not carry the chat (FabeleHelper's of 11-10). Filament's checklist is not it: its
     * items are tasks on the graph, open as long as they are.
     * @type {boolean | null}
     */
    let planLive = null;
    /** Whether a todo list's entries have one not done, nor given up. @param {any} items */
    const liveOf = (items) => Array.isArray(items) && items.some((it) => !/^(completed|done|cancell?ed)$/i.test(String(it?.status ?? "")));
    /**
     * The agent's own todo list an earlier turn left open, as the chat keeps it (`checklistOpen`): whose list — the
     * agent and its session, where the list lives — and the turn that drew it. Null where the chat keeps none: a list
     * all done, or a mark from before the chat kept whose it was.
     * @returns {{ agent: string, session: string, turn: number } | null}
     */
    const listLeft = () => {
      const m = memChain ? memory?.archive?.metaOf?.(memChain, ["checklistOpen"])?.checklistOpen : null;
      return m && typeof m === "object" && typeof m.agent === "string" && typeof m.session === "string" ? { agent: m.agent, session: m.session, turn: Number(m.turn) || 0 } : null;
    };
    /** The agent's session this turn runs in, once it is known. */
    const sessionNow = () => run.facts?.sessionId ?? runSession.sessionId;
    /**
     * Whether the list an earlier turn left open (`listLeft`) is this turn's agent's to go by: drawn in the session the
     * turn runs in, which did not compact its own context since — in this turn (`compactions`), or between turns (a
     * compaction in force of the method own, up to its turn or past it). A list lives in its agent's session: the agent the chat
     * moved to never had it, a fresh session starts without it, and after its own compaction nothing says the agent
     * still holds it (the re-read of 11-11: the mark was the chat's for good, so the plan line never came again).
     */
    const checklistOpen = () => {
      const m = listLeft();
      if (!m || compactions.size || m.agent !== upstream.id || m.session !== sessionNow()) return false;
      // A mark with no turn to count from tells of no compaction since: it stands.
      const a = memory?.archive;
      const rows = a?.getCompactions ? activeCompactions(a.getCompactions(String(memChain)), a.rewoundOf?.(String(memChain)) || []) : [];
      return !(m.turn > 0 && rows.some((/** @type {any} */ c) => c.method === "own" && Number(c.to_turn) >= m.turn));
    };
    /**
     * The turn's end: the chat keeps whether the agent's own todo list is still open, where the turn drew one — with
     * the session it lives in and the turn. A turn that drew none and compacted its own context lets go of the list
     * its session had left open (`checklistOpen`).
     */
    const planEnded = () => {
      if (host || !memChain) return;
      const session = sessionNow();
      if (planLive !== null) memory?.archive?.mergeMeta?.(memChain, { checklistOpen: planLive && session ? { agent: upstream.id, session, turn: Number(mem?.prep?.turnN) || 0 } : undefined });
      else if (compactions.size && listLeft()?.session === session) memory?.archive?.mergeMeta?.(memChain, { checklistOpen: undefined });
    };
    /**
     * Whether the turn keeps its steps nowhere, as the loop's `unplannedAt` judges it — on state, never on a message's
     * words. Only the chat's own agent is asked, and only where its session has Filament's tools, whose checklist and
     * task graph the line names (the hunt of c-unplanned, sa_0b8ff31c): a sub-agent keeps no checklist of its own. None
     * is asked where the turn kept a checklist, where the chat holds one still open — as an earlier turn of the agent's
     * left it (`checklistOpen`), or in the chat the request carries (a turn of Filament's loop's) — or where the graph has
     * open tasks.
     */
    const unplannedNow = () => {
      if (host || ownCycle || !graphOn || !graphs || !memChain || !declaredOwn() || planKept || checklistOpen()) return false;
      return !livePlan(planIn(Array.isArray(body.messages) ? body.messages : [])) && !graphs.hasOpen(memChain);
    };
    /** Whether the edit that changed `path` changed the turn's second file, its steps kept nowhere (`unplannedNow`). @param {string} path */
    const unplannedAt = (path) => !!path && changedSecond(changedFiles, fileKey(String(workCwd || cwdHint || ""), path)) && unplannedNow();
    /**
     * Whether the agent's own edit that changed `path` finds Filament's checklist standing still, with work open on it,
     * while STALE_FILES files changed since it last moved (core/drift.js, d-stale; the parity contract's MT-24), as the
     * loop's `staleAt` judges it: the files and how many items are open, or null. Only where the session offers the
     * checklist — the chat's own agent, its graph on, Filament's tools declared (agent-tools.js `keepsChecklist`) —, whose
     * list is on the graph, which counts its items as they stand, a tasks call's moves among them. Claude Code's own reminder of a todo list gone stale says none of it: its TodoWrite is held
     * back for Filament's checklist. @param {string} path  as the call named it
     */
    const staleAt = (path) => {
      if (!path || host || ownCycle || !graphOn || !graphs || !memChain || !declaredOwn()) return null;
      let open = 0;
      const stale = listStale(drift, fileKey(String(workCwd || cwdHint || ""), path), path, () => (open = graphs.checklistOpen(memChain)));
      return stale ? { files: [...drift.sinceList.values()], open } : null;
    };
    /**
     * Memory at the moment of action (HarnessV3-Memory M5-3, M5-5; checkpoint.js "action"): the pitfalls the agent's own
     * call walks into and the open threads on the files it touches, each its line — as the loop's ride its call's result —,
     * through the turn's memory handle, in this chat's project, session and turn. None where memory stayed out of the
     * request (`prep.silent`). Read unmarked: memory records each firing (`fired`) only once its line reached the agent
     * (`remindHeard`) — a coding agent's words go at its next step, or never (the review of bcc37fbb7, FabeleHelper's
     * lt_f840c285).
     */
    const memoryHere = mem?.sit?.project?.id && !mem?.prep?.silent && /** @type {any} */ (memory).scope ? /** @type {any} */ (memory).scope({ role: "agent", project: mem.sit.project.id, chain: mem?.prep?.chain || null, turn: mem?.prep?.turn || mem?.prep?.launchTurn || null, conversation: mem?.prep?.conversation || null, client: mem?.sit?.client || "" }) : null;
    /** The reminders read at a call and not yet heard, by id: a call before they go says none of them again. */
    const remindPending = new Set();
    /** The events of the agent's own calls memory is asked at (`sawWork`): each call's first to say its input. @type {WeakSet<object>} */
    const remindAt = new WeakSet();
    /**
     * How far each call of the agent's own said its input, by its call's id, until it ends: whether it was whole then (the
     * call no longer being written), and the reminders handed out for it, none of which it is handed twice.
     * @type {Map<string, { whole: boolean, ids: Set<string> }>}
     */
    const inputSaid = new Map();
    /**
     * What memory says at the agent's own call, none still on its way: asked at the event that says the call's input
     * (`remindAt`), with the files the event names beside it, where its agent names them apart (Cursor's SDK). A call that
     * runs a command is asked as a shell's ("bash", services/memory/triggers.js), whatever its agent names the tool: a
     * pitfall is kept under the shell, and an agent that names none (any plain ACP agent) titles the call
     * with its command (the review of 11-11).
     * @param {any} ev @returns {{ id: string, line: string, fire?: any }[]}
     */
    const remindedBy = (ev) => {
      if (!memoryHere || ev?.type !== "tool" || !remindAt.has(ev)) return [];
      try {
        if (!memoryHere.isOpen()) return [];
        const id = String(ev.id || "");
        const raw = ev.rawInput && typeof ev.rawInput === "object" ? ev.rawInput : {};
        const located = (Array.isArray(ev.locations) ? ev.locations.map((/** @type {any} */ l) => l?.path) : []).filter((/** @type {any} */ p) => typeof p === "string" && p);
        const command = raw.command ?? raw.cmd;
        const runs = String(ev.kind || callKinds.get(id) || "").toLowerCase() === "execute" && (Array.isArray(command) ? command.length > 0 : typeof command === "string" && !!command.trim());
        const input = located.length ? { ...raw, paths: [...(Array.isArray(raw.paths) ? raw.paths : []), ...located] } : raw;
        const handed = inputSaid.get(id)?.ids;
        const list = memoryHere.reminders(runs ? "bash" : String(ev.toolName || ev.title || ""), input, { mark: false }).filter((/** @type {any} */ p) => !remindPending.has(p.id) && !handed?.has(p.id));
        for (const p of list) {
          remindPending.add(p.id);
          handed?.add(p.id);
        }
        return list;
      } catch {
        return [];
      }
    };
    /** Reminders that reached the agent: memory records each fired. @param {readonly { id: string, fire?: any }[]} list */
    const remindHeard = (list) => {
      for (const p of list) remindPending.delete(p.id);
      try {
        if (list.length) memoryHere?.fired(list);
      } catch {
        // What memory could not record changes nothing the agent heard.
      }
    };
    /** Reminders that never went: unrecorded, each said again at a call that walks into it. @param {readonly { id: string }[]} list */
    const remindLost = (list) => {
      for (const p of list) remindPending.delete(p.id);
    };
    /**
     * How many of a step's words on their way into the turn say what is open: a long wait's list, or what comes back
     * after a compaction, which says the list itself (`waitedNow`). No other step says a long wait's list meanwhile.
     */
    let openGoing = 0;
    /** The tails this turn owes Filament's next tool answer that no answer took yet (`stepWords`, tool-tail.js). */
    let tailsOwed = 0;
    /**
     * What is still open, for the chat's own agent, where a change waited long in the turn with nothing said of it, and
     * the envelopes still sealed where one waited sealed so and it opens them (still-open.js `waited`), under the
     * session's redaction as the turn's start says it: none while words that say what is open are on their way
     * (`openGoing`), nor while what comes back after its compaction waits to go, which says both itself.
     */
    const waitedNow = () => {
      if (!openFor || !memChain || openGoing || backPending) return null;
      const w = openFor.waited(memChain, { dismiss: dismissOk, opens: opensNow() ?? declaredOwn() });
      return w ? { ...w, text: openSaid(w.text), sealedText: openSaid(w.sealedText) } : null;
    };
    /**
     * A long wait's words reached the agent: the chat keeps them heard (`waitedHeard`), and the record says how, and what
     * waited: a sub-agent's change (`listed`), an envelope still sealed (`sealed`).
     * @param {{ keys: string[], waits: string[], sealed: string[], listed: boolean }} w @param {string} how
     */
    const waitedHeard = (w, how) => {
      if (openFor && memChain) openFor.waitedHeard(memChain, w);
      const why = [w.listed ? "a sub-agent's change waited long in its turn with nothing said of it" : "", w.sealed.length ? "an envelope waited sealed long in its turn with nothing said of it" : ""].filter(Boolean).join(", and ");
      (rec.priorChanges ||= []).push(`acp: ${w.listed ? "what is still open" : "the envelopes still sealed"}, said to ${agentName} ${how} — ${why}`);
    };
    /** Its session's told subfolder notes (`foldersTold`), by the chat, the run it serves and the session it runs in now. */
    const folderKey = () => `${memChain}\n${host ? String(host.id) : ""}\n${runSession.sessionId || ""}`;
    /**
     * A subfolder's instruction files its call reaches (MT-08, instructions.js `folderInstructions`, as the loop tells them
     * at the step that worked there): a file it reads or changes with its own tools in a folder below the one it works in,
     * each of that folder's and those between, less the ones its own program reads there (`folderNames`), told once while
     * its session holds it. The heads it marks told go untold again where its words never reached the agent (`unmark`).
     * @param {any} ev  the call, as an event that says its input
     */
    const foldersAt = (ev) => {
      if (!folderNames.length || !memChain) return null;
      const id = String(ev?.id || "");
      const kind = String(ev?.kind || (id && callKinds.get(id)) || "").toLowerCase();
      if (kind !== "read" && kind !== "edit") return null;
      const paths = [...(Array.isArray(ev.locations) ? ev.locations.map((/** @type {any} */ l) => l?.path) : []), ev.rawInput?.file_path, ev.rawInput?.path, ev.rawInput?.notebook_path].filter((p) => typeof p === "string" && p);
      if (!paths.length) return null;
      const how = kind === "read" ? "read" : String(ev.toolName || callSaid.get(id)?.name || "") === "Write" ? "write" : "edit";
      const key = folderKey();
      let held = foldersTold.get(key);
      if (!held) {
        held = new Set();
        foldersTold.set(key, held);
        while (foldersTold.size > FOLDER_SESSIONS) foldersTold.delete(/** @type {string} */ (foldersTold.keys().next().value));
      }
      const heads = held;
      /** @type {string[]} */
      const marked = [];
      const told = { has: (/** @type {string} */ h) => heads.has(h), add: (/** @type {string} */ h) => void (heads.has(h) || (heads.add(h), marked.push(h))) };
      // A rule that names the files it holds for comes as the call reaches one (n5): but those its own program reads in
      // the folder it works in (Claude Code's `.claude/rules`), the person's own with them but in another machine's
      // agents' chat (`instrDoc`).
      const r = folderInstructions(workCwd, folderNames, [...new Set(paths)].map((path) => ({ path, how })), told, { theirs: agentReads?.files || [], userFiles: instructionFiles(instrDoc).userFiles });
      if (!r.text) return null;
      return { ...r, unmark: () => marked.forEach((h) => heads.delete(h)) };
    };
    /**
     * What a subfolder's notes said, once they reached the agent: the record's line, and the run's event, as the loop's.
     * @param {NonNullable<ReturnType<typeof foldersAt>>} f @param {string} how
     */
    const foldersSaid = (f, how) => {
      const did = (/** @type {string} */ h) => (h === "read" ? "read" : h === "edit" ? "edited" : "wrote");
      (rec.priorChanges ||= []).push(`acp: ${[f.told.length ? `${f.told.map((t) => `${t.file} (as it ${did(t.how)} ${t.as})`).join(", ")} told to ${agentName} ${how}` : "", f.left.length ? `${f.left.join(", ")} named, past the room for them` : ""].filter(Boolean).join("; ")}`);
      if (f.told.length) events.publish(topic, { round: run.agent?.round() ?? 0, type: "instructions-told", files: f.told.map(({ file, as, how: h, chars, truncated, text }) => ({ file, as, how: h, chars, ...(truncated ? { truncated } : {}), text })) });
    };
    /**
     * What Filament says at the agent's own call, in one message (checkpoint.js "after-compact" then "action"; FabeleHelper's
     * of 11-10: two steers at one step were one too many): what comes back after its compaction, with what waits at the
     * door right behind it; else what is still open where a change waited long in the turn (`waitedNow`); then memory at
     * the moment of action for this call, and the unplanned line where it still holds
     * — judged again now, a plan made since lets it go (the hunt of c-unplanned, sa_0b8ff31c) —, and a stretch's line
     * owed (`quietNow`), but as its turn would end. How it goes follows from
     * the reader (`via`): into the running turn where the agent takes words while it works, queued or live; at the end of
     * Filament's next tool answer to it where it takes them only once a step ended (`tool-answer`, tool-tail.js) — the
     * chat's own agent's, or a sub-agent's own (`tailAt`); what no answer carried by the turn's end goes with it, but
     * what comes back after a compaction, which waits for the next turn's start. Each is said on the record once it went
     * in, and memory records its reminders
     * then; where none can go now, memory is not asked, and an unplanned line that did not go waits for the next call,
     * judged again there. `byHook`: a hook came that takes what the calls that ended since the last one came owe
     * (`hookOwed`) — "end", its Stop hook, no call being left to carry them; "after", its hook after a call whose end came
     * first; "model", its hook before its next model call, which comes after its calls' ends (Antigravity's): only a
     * hook takes them then — words queued at a turn with no step left would run as a prompt of their own, and steered at
     * a call's end they would go after its next. @param {any} ev  the call
     * @param {"" | "end" | "after" | "model"} [byHook]
     */
    const stepWords = async (ev, byHook = "") => {
      const steer = steerNow;
      const reader = readerOf(steer?.at ?? null, opensNow() ?? declaredOwn());
      const via = viaOf("action", reader);
      // Owed for later as one: Filament's next tool answer to the turn's agent (`tailAt`), or its next hook (k3).
      /** @type {{ owe: (o: import("./agent/tool-tail.js").Owed) => void, how: string, took: "tail" | "hook" } | null} */
      const later =
        runStatus ? null
        : via === "hook" ? { owe: (o) => hookWords.owe(HOOKED, o), how: byHook === "end" ? "with its Stop hook" : byHook === "after" ? "with its hook after that call" : byHook === "model" ? "with its hook before its next model call" : "with its next hook", took: "hook" }
        : via === "tool-answer" && tailAt && deps.toolTails ? { owe: (o) => deps.toolTails?.owe(tailAt, o), how: "with Filament's next tool answer to it", took: "tail" }
        : null;
      if (byHook && later?.took !== "hook") return;
      const steers = !!steer && (steer.at === "queued" || steer.at === "live") && !handedBack && !runStatus;
      const reminded = later || steers ? remindedBy(ev) : [];
      const unplanned = unplannedOwed && unplannedNow();
      unplannedOwed = false;
      const failing = failingOwed;
      failingOwed = "";
      const refused = refusedOwed;
      refusedOwed = null;
      const strays = strayOwed.splice(0);
      // The stretch's line where one is owed and none is on its way, but as the turn would end: its last reply owes none,
      // as the loop's. It is judged again as it goes (`quietNow`), and counted said once it went in (`quiet.told`).
      const quietTakes = byHook !== "end" && !quietGoing && !!quietNow();
      if (quietTakes) quietGoing = true;
      /** The stretch's line as it went: "" for none. */
      let quietLine = "";
      // Where the words go at once, into the turn, a call of Filament's checklist or tasks tool keeps the stale list's line
      // owed: the list it may move is said on the turn only as that tool runs, after the call came — its `plan` or `graph`
      // lets the line go (`listMovedNow`), else the next call carries it. Where they ride its answer or the next hook, they
      // are judged again as they go (`driftNow`).
      const ownName = String(ev?.toolName || callSaid.get(String(ev?.id || ""))?.name || "").replace(/^mcp__filament__/, "");
      const movesList = ownName === CODER_CHECKLIST_TOOL.name || ownName === CODER_TASKS_TOOL.name;
      const stale = later || !movesList ? staleOwed : null;
      if (stale) staleOwed = null;      /** Whether the stale list's line went with the rest: judged as they go, a list moved since lets it go (`listMoved`). */
      let staleWent = false;
      /** The drift block as it goes, in the loop's order: a stale list's line only while the list still stands still. */
      const driftNow = () => {
        staleWent = !!stale && drift.staleTold;
        return [failing ? failingLine(failing) : "", refused?.line || "", ...strays.map((o) => outsideLine(o)), staleWent && stale ? staleListLine(stale) : ""].filter(Boolean).join("\n\n");
      };
      const drifted = driftNow();
      const memoryText = reminded.map((p) => p.line).join("\n\n");
      const toolName = String(ev?.toolName || ev?.title || "a call");
      /** @param {string} how @param {boolean} asked  whether the unplanned line went */
      const said = (how, asked) => {
        if (asked) (rec.priorChanges ||= []).push(`acp: ${agentName} changed a second file with neither a checklist nor a task graph — Filament asked it to plan its steps, ${how}`);
        if (reminded.length) (rec.priorChanges ||= []).push(`acp: memory reminded ${agentName}'s ${toolName} call of ${reminded.map((p) => p.id).join(", ")}, ${how}`);
        if (failing) (rec.priorChanges ||= []).push(`acp: ${agentName}'s \`${failing}\` failed a third time in a row, and nothing Filament saw changed between them — Filament said so, ${how}`);
        if (refused) (rec.priorChanges ||= []).push(`acp: ${agentName}'s ${refused.tool} call was refused ${refused.n} times in the same words — Filament said so, ${how}`);
        for (const o of strays) (rec.priorChanges ||= []).push(`acp: ${agentName} changed ${o.path} outside every open task's writes while on ${o.tasks.map((t) => t.id).join(", ")} — Filament said so, ${how}`);
        if (staleWent && stale) (rec.priorChanges ||= []).push(`acp: ${agentName}'s checklist stood still while it changed ${stale.files.length} files, ${stale.open} of its items still doing or pending — Filament said so, ${how}`);
        if (quietTakes) quietGoing = false;
        if (quietLine) {
          quiet.told();
          (rec.priorChanges ||= []).push(`acp: ${agentName} went a stretch of steps with no words to the person — Filament asked it to say where things stand (agentLoop.quietSteps), ${how}`);
        }
        const told = strays.flatMap((o) => o.tasks.map((t) => t.id));
        if (told.length && graphs && memChain) graphs.outsideSaid(memChain, told);
        for (const t of told) strayPending.delete(t);
      };
      // Where they ride the end of Filament's next tool answer, or the agent's next hook, each is judged as that goes (the
      // review of bcc37fbb7, sa_ea3782cd): the unplanned line again — the call that takes them may be the one that
      // planned —, what comes back after a compaction as it stands then, with what waits at the door right behind it, as a
      // steer carries them. A compaction's block not taken by then waits for what goes next: a wake's prompt, or the next
      // turn's start.
      if (later) {
        // A call that brings nothing of its own owes no tail while one of the turn's waits already: that one says what
        // comes back, or a long wait's list, as it goes — a tail for each call the agent made of its own tools meanwhile
        // would be made again, to no words, with every such call.
        const folders = foldersAt(ev);
        const brings = reminded.length > 0 || unplanned || !!drifted || !!folders || quietTakes;
        if (!brings && (tailsOwed > 0 || (!backPending && !waitedNow()))) return;
        /** @type {ReturnType<typeof backNow>} */
        let back = null;
        /** @type {string[]} */
        let taken = [];
        let asked = false;
        /** @type {ReturnType<typeof waitedNow>} */
        let waits = null;
        /** Whether it says what is open as it goes (`openGoing`): another tail the same answer takes says no long wait's list. */
        let opens = false;
        tailsOwed++;
        later.owe({
          text: () => {
            back = backNow(steer, { tail: true });
            taken = back && doorTurn ? (later.took === "hook" ? doorOnce(doorTurn) : doorTurn.take({ seal: true })) : [];
            asked = unplanned && unplannedNow();
            waits = back ? null : waitedNow();
            opens = !!(back || waits);
            if (opens) openGoing++;
            quietLine = quietTakes ? quietNow() : "";
            const action = compose("action", reader, { open: waits?.text || "", sealed: waits?.sealedText || "", unplanned: asked ? CODER_UNPLANNED_LINE : "", memory: memoryText, drift: driftNow(), quiet: quietLine });
            // A subfolder's notes with the step's results, ahead of the door's and the step's end, as the loop's.
            return saidJoin([back?.said, folders?.text, ...taken, textOf(action.blocks)]);
          },
          said: () => {
            tailsOwed--;
            back?.heard(later.took, taken);
            remindHeard(reminded);
            said(later.how, asked);
            if (waits) waitedHeard(waits, later.how);
            if (opens) openGoing--;
            if (folders) foldersSaid(folders, later.how);
          },
          dropped: () => {
            tailsOwed--;
            back?.keep();
            if (opens) openGoing--;
            if (taken.length) doorTurn?.unheard();
            folders?.unmark();
            remindLost(reminded);
            if (unplanned) unplannedOwed = true;
            if (failing) failingOwed ||= failing;
            if (refused) refusedOwed ||= refused;
            strayOwed.unshift(...strays);
            if (stale && drift.staleTold) staleOwed ||= stale;
            if (quietTakes) quietGoing = false;
          },
        });
        return;
      }
      const back = backNow(steer);
      const waits = steers && !back ? waitedNow() : null;
      quietLine = quietTakes ? quietNow() : "";
      const action = compose("action", reader, { open: waits?.text || "", sealed: waits?.sealedText || "", unplanned: unplanned ? CODER_UNPLANNED_LINE : "", memory: memoryText, drift: drifted, quiet: quietLine });
      if (!back && !action.blocks.length) {
        if (quietTakes) quietGoing = false;
        return;
      }
      /** Whether these words say what is open as they go (`openGoing`). */
      const opens = !!(back || waits);
      if (opens) openGoing++;
      /**
       * Nothing went: what comes back waits on, each reminder is said again at a call that walks into it, the unplanned
       * and failing lines wait for the next call, and a long wait is weighed again there.
       */
      const lost = () => {
        back?.keep();
        remindLost(reminded);
        if (unplanned) unplannedOwed = true;
        if (failing) failingOwed ||= failing;
        if (refused) refusedOwed ||= refused;
        strayOwed.unshift(...strays);
        if (stale && drift.staleTold) staleOwed ||= stale;
        if (quietTakes) quietGoing = false;
        if (opens) openGoing--;
      };
      if (!steers || !steer) return void lost();
      const taken = back && doorTurn ? doorTurn.take({ seal: true }) : [];
      const { text, alone } = saidJoin([back?.said, ...taken, textOf(action.blocks)]);
      const unplaced = steer.at === "queued" ? place(text, (after) => run.agent?.steered(text, [], !!after, true, alone)) : () => true;
      const took = await steer.send(text, text, [], "filament").catch(() => /** @type {const} */ (false));
      if (!took) {
        unplaced();
        if (taken.length) doorTurn?.unheard();
        lost();
        return;
      }
      if (unplaced()) run.agent?.steered(text, [], took === "after", true, alone);
      back?.heard(took, taken);
      remindHeard(reminded);
      said(took === "after" ? "after its turn's answer, as words of their own" : "at its next step", unplanned);
      if (opens) openGoing--;
      if (waits) waitedHeard(waits, took === "after" ? "after its turn's answer, as words of their own" : "at its next step");
    };
    /**
     * One of the agent's own calls under the name the loop's rule of what may change a failed command's outcome knows it
     * by (tools.js `changesWhatFailed`): one of Filament's own tools over its MCP server by that tool's name in the loop —
     * its background command, given a command to start, is the loop's bash_background, and one only asked of a command
     * started before starts none —, any other call by the name its agent says. @param {string} name @param {any} input
     */
    const asLoopNames = (name, input) => {
      const own = /^mcp__filament__(.+)$/.exec(name)?.[1];
      if (own == null) return name;
      return own === BACKGROUND_COMMAND && typeof input?.command === "string" && input.command.trim() ? "bash_background" : own;
    };
    /**
     * The agent's own kind of lasting output that only its own app shows (catalogues.js `ownArtifacts`, TL-11); none in
     * Filament's own call, whose answer carries nothing of Filament's.
     */
    const ownArtifacts = ownCall ? null : agentOwnArtifacts(upstream);
    /** Its files said on the chat's page this turn, each once: where each lies, by its key (`fileKey`). @type {Map<string, string>} */
    const ownArtifactsSaid = new Map();
    /** Those of them the agent was told of as its turn would end (`madeStill`), by key. @type {Set<string>} */
    const ownArtifactsTold = new Set();
    /**
     * When each call of its own — or of a sub-agent of its own — was first seen, and the paths it named as it went, by
     * the call's id, until it ends: an ACP call's end may name none. @type {Map<string, { at: number, paths: unknown[] }>}
     */
    const artifactCalls = new Map();
    /**
     * The file of that kind a call of the agent's — or of a sub-agent of its own — made: one the call named as it went,
     * there once it completed and written since it began. The file says what the call did, whatever kind the agent calls
     * it: a read of one, or a write whose end says completed though nothing changed, makes none. Each is said once a turn.
     * Nothing over ACP keeps its program from making one; its rules ask for Filament's artifact in its place where the
     * session lists that tool (agent-context.js `ownArtifactsBlock`).
     * @param {any} ev @returns {string | null}
     */
    const ownArtifactMade = (ev) => {
      if (!ownArtifacts || ev?.type !== "tool" || !ev.id) return null;
      const id = String(ev.id);
      const ri = ev.rawInput && typeof ev.rawInput === "object" ? ev.rawInput : {};
      const named = [...(Array.isArray(ev.locations) ? ev.locations.map((/** @type {any} */ l) => l?.path) : []), ri.file_path, ri.filePath, ri.target_file, ri.path, ...(Array.isArray(ev.content) ? ev.content.map((/** @type {any} */ c) => c?.path) : [])].filter((p) => typeof p === "string" && p);
      const was = artifactCalls.get(id);
      const call = { at: was?.at ?? Date.now(), paths: [...(was?.paths || []), ...named] };
      if (ev.status !== "completed" && ev.status !== "failed") {
        artifactCalls.set(id, call);
        return null;
      }
      artifactCalls.delete(id);
      if (ev.status !== "completed" || ev.notRun) return null;
      const path = ownArtifactIn(ownArtifacts, call.paths);
      if (!path) return null;
      const root = String(workCwd || cwdHint || "");
      const key = fileKey(root, path);
      if (ownArtifactsSaid.has(key)) return null;
      const file = resolve(root, path);
      if (!writtenSince(file, call.at)) return null;
      ownArtifactsSaid.set(key, file);
      return file;
    };
    /**
     * Files of that kind it made this turn and was not yet told of, where the chat gives it Filament's artifact tool: told
     * as its turn would end, so what they show reaches the developer's page as an artifact — each once a turn, told so
     * once the words reached it.
     * @param {"hook" | "prompt"} how @returns {EndSaid | null}
     */
    const madeStill = (how) => {
      if (!ownArtifacts || !artifacts || handedBack) return null;
      const keys = [...ownArtifactsSaid.keys()].filter((k) => !ownArtifactsTold.has(k));
      if (!keys.length) return null;
      for (const k of keys) ownArtifactsTold.add(k);
      const files = keys.map((k) => String(ownArtifactsSaid.get(k)));
      return {
        text: ownArtifactsMadeLine(ownArtifacts, files),
        heard: () => (rec.priorChanges ||= []).push(`acp: ${agentName} made ${files.length} ${ownArtifacts.tool}${files.length === 1 ? "" : "s"} only ${ownArtifacts.shownIn} opens (${files.join(", ")}) — told ${endWith(how)} to make what ${files.length === 1 ? "it shows" : "they show"} an artifact, once`),
        missed: () => {
          for (const k of keys) ownArtifactsTold.delete(k);
        },
      };
    };
    /**
     * What the agent's own tool events say of its plan and its work: a checklist kept, a call's input and paths, an edit
     * that completed, a command that failed again. A sub-agent's are its own — but for the agent's failed runs (d-fails).
     * @param {any} ev
     */
    const sawWork = (ev) => {
      if (ev?.subagent || ev?.parentToolCallId) {
        // A sub-agent's edit, or a command it ran to its end, in the folder the agent's commands run in (Claude's Task
        // works in it) may change what failed there: the count of the agent's failed runs starts again, as at its own.
        const k = String(ev?.kind || "").toLowerCase();
        if (ev?.type === "tool" && !ev.notRun && ((ev.status === "completed" && (k === "edit" || k === "delete" || k === "move")) || (k === "execute" && (ev.status === "completed" || ev.status === "failed")))) driftChanged(drift);
        // What a sub-agent of its own wrote the turn wrote, as the loop's (its turn-end hooks' `wroteFiles`).
        if (ev?.type === "tool" && !ev.notRun && ev.status === "completed" && WRITING_KINDS.has(k)) wroteNow = true;
        return;
      }
      // The agent's own todo list, its entries; Filament's checklist draws its items on the turn too, and lives on the
      // graph, whose open tasks say whether it is open (FabeleHelper's of 11-10; the review of e0a070c96, sa_3c539618).
      if (ev?.type === "plan" && Array.isArray(ev.entries)) {
        planKept = true;
        planLive = liveOf(ev.entries);
      }
      // Filament's checklist sent — the same list again too: the agent looked at it — or a tasks call that changed the
      // graph its list stands on, each said on the turn as its tool ran (agent-tools.js: `plan` with its items, `graph`
      // as it changed): the files count from it again, as the loop's (core/drift.js, d-stale), and a line owed for the
      // list as it stood goes unsaid.
      if ((ev?.type === "plan" && Array.isArray(ev.items)) || ev?.type === "graph") {
        listMovedNow();
      }
      if (ev?.type !== "tool") return;
      if (ev.phase === "call" && String(ev.toolName || "").replace(/^mcp__filament__/, "") === CODER_CHECKLIST_TOOL.name) planKept = true;
      const id = String(ev.id || "");
      // What the call is, as it or an update of it said: Codex's end says none (`callKinds`).
      if (id && ev.kind) callKinds.set(id, String(ev.kind).toLowerCase());
      const kind = String(ev.kind || (id && callKinds.get(id)) || "").toLowerCase();
      const paths = [...(Array.isArray(ev.locations) ? ev.locations.map((/** @type {any} */ l) => l?.path) : []), ev.rawInput?.file_path, ev.rawInput?.path, ev.rawInput?.notebook_path].filter((p) => typeof p === "string" && p);
      const ended = ev.status === "completed" || ev.status === "failed";
      // One of its own calls, Filament's server's apart (`routed`), running from its first word of it to its end: what
      // waits for Filament's next answer to it may go at that end instead, with what its calls left to say (`stepIfOwn`).
      // One a later word of it says is Filament's (its reader marks it `routed` from there on) runs as none of its own.
      if (id) {
        if (ended || ev.notRun || ev.routed) {
          if (ownCalls.delete(id) && !bgCalls().length) clearBgWait();
        } else {
          const cur = run.agent?.round() ?? 0;
          const label = bgCallLabel(ev);
          const prev = ownCalls.get(id);
          if (!prev) {
            ownCalls.set(id, { round: cur, label, kind });
            roundHadCall = cur;
            modelDoneRound = -1;
            saidInRound = -1;
            clearBgWait();
            stepIfOwn(steerNow, true);
          } else {
            if (kind && !prev.kind) prev.kind = kind;
            if (label && (!prev.label || prev.label === prev.kind)) prev.label = label;
          }
        }
      }
      // Its tool and its input, as the newest of its events to say each has them: Claude's adapter announces a call bare
      // and says its input on the update after, and neither it nor Codex says them again as the call ends.
      const given = ev.rawInput && typeof ev.rawInput === "object" && Object.keys(ev.rawInput).length ? ev.rawInput : null;
      const said = { name: String(ev.toolName || callSaid.get(id)?.name || ""), input: given || callSaid.get(id)?.input || null };
      if (ended) callSaid.delete(id);
      else if (id) callSaid.set(id, said);
      // Memory is asked of the call at the first of its events that says its input (`remindedBy`): as it is announced,
      // or on the update that says it, where what Filament says at a call goes again with it (`stepWords`). A call still
      // being written then is asked once more as it starts to run — Cursor writes a call's input out as its model does,
      // and a command half written names another. Never at an update that ends it: words queued at a turn with no step
      // left would run as a prompt of their own.
      const asked = inputSaid.get(id);
      if ((given || paths.length) && (!asked || (!asked.whole && ev.status !== "pending")) && (ev.phase === "call" || !ended)) {
        if (id) inputSaid.set(id, { whole: ev.status !== "pending", ids: asked?.ids || new Set() });
        remindAt.add(ev);
        if (ev.phase !== "call") void stepWords(ev);
      }
      // A skill Filament's tool loads, named by the call or an update of it: in the agent's context once it completed.
      const skill = skillLoadOf(ev.toolName, ev.rawInput);
      if (skill) skillCalls.set(id, skill);
      const loading = skillCalls.get(id);
      if (loading && ended) {
        skillCalls.delete(id);
        if (ev.status === "completed") skillLoaded(loading);
      }
      // A file it read or wrote with its own tools, or read with a command that names what it reads (Codex's `reads`):
      // Filament sees it as it is once the call completed (c-news) — a file it read, unless its hook after it took it
      // first (`callSighted`) —, under one spelling of its path, so its own edit of a file it read is the same file's
      // (`resolve`: `H:/x` beside `H:\x`).
      const reads = Array.isArray(ev.reads) ? ev.reads.filter((/** @type {any} */ p) => typeof p === "string" && p) : [];
      const sighted = kind === "execute" ? reads : [...paths, ...reads];
      if (sighted.length) callPaths.set(id, [...new Set([...(callPaths.get(id) || []), ...sighted])]);
      const touched = ended ? callPaths.get(id) || [] : [];
      if (ended) {
        // Its next call begins another step (`quietSteps`).
        quietSteps.end();
        callPaths.delete(id);
        callKinds.delete(id);
        inputSaid.delete(id);
        const seen = memChain && !ownCycle && !host ? agentSightings(memChain) : null;
        if (seen && ev.status === "completed" && (kind === "read" || kind === "edit" || kind === "delete" || kind === "move" || kind === "execute")) {
          const files = touched.map((p) => resolve(workCwd, p));
          if (kind === "read") void sightRead(seen, id, files);
          else for (const f of files) void sightFile(seen, f);
        }
        // Its hook after it came first where it came (Claude Code runs it ahead of the call's end): its post-tool hooks ran there.
        // So did the language server's look at the file it wrote; else it is asked now, its words owed to the next hook.
        if (id && (callHooksOn() || errorsOn()) && !afterHooked.has(id) && !postRuns.has(id) && !ev.notRun && !refusedCalls.has(id)) {
          const ran = postAtEnd(id, ev, { kind, paths: touched })
            .catch((/** @type {any} */ e) => void (rec.priorChanges ||= []).push(`acp: what runs after ${agentName}'s call ${id} at its end failed: ${String(e?.message || e)}`))
            .finally(() => endRuns.delete(ran));
          endRuns.add(ran);
        }
        // What the turn wrote and read back, for its turn-end hooks (`wroteFiles`) and the read-back judgement, as the loop's.
        if (ev.status === "completed" && !ev.notRun) {
          endsSeen++;
          if (WRITING_KINDS.has(kind)) wroteNow = true;
          if (kind === "edit") for (const p of touched) turnWrites.set(resolve(workCwd, p), { at: endsSeen, as: p });
          if (kind === "read") for (const p of touched) turnReads.set(resolve(workCwd, p), endsSeen);
        }
      }
      // A command it ran to its end, counted as the loop counts its own (d-fails), where it ran: one that failed again
      // with nothing changed between is said at its next call. The command is the newest its events named before its end,
      // as a call still being written names a part of it. Anything else of its own that changes or runs — an edit, a run
      // whose command it did not name, a call the loop's rule says may change what failed (`changesWhatFailed`: one of
      // Filament's tools that applies a sub-agent's change, merges a task's or starts a command; another server's tool
      // not said to only read) — starts the count again; one kept from running ran nothing, and an end said twice counts
      // once.
      const command = typeof ev.rawInput?.command === "string" ? ev.rawInput.command : "";
      if (kind === "execute" && command && runCalls.get(id) !== null) runCalls.set(id, { command, where: typeof ev.rawInput.cwd === "string" ? ev.rawInput.cwd : runCalls.get(id)?.where || "" });
      if (ended && !ev.notRun) {
        const ran = runCalls.get(id);
        if (ran) {
          runCalls.set(id, null);
          // Its exit as the event says it, or as its terminal's output does (Cursor's SDK: a command that ran is a success).
          const exit = ev.exitCode ?? ev.terminalOutput?.exitCode;
          if (failedAgain(drift, ran.command, ev.status === "failed" || (exit != null && Number(exit) !== 0), ran.where)) failingOwed = ran.command;
        } else if (ran === undefined && (kind === "execute" || (ev.status === "completed" && (kind === "edit" || kind === "delete" || kind === "move")) || changesWhatFailed(asLoopNames(said.name, said.input), kind === "read" || kind === "search" || kind === "fetch" ? "read" : "mutate", said.input)))
          driftChanged(drift);
      }
      // An edit of its own that completed: the files its events named, on whichever of them.
      if (ev.status !== "completed" || !(kind === "edit" || kind === "delete" || kind === "move")) return;
      const named = touched;
      if (named.some((p) => unplannedAt(p))) unplannedOwed = true;
      // Filament's checklist stood still while its edits changed STALE_FILES files (d-stale): said at its next call.
      for (const p of named) staleOwed = staleAt(p) || staleOwed;
      // A file it changed outside every open task's writes, while tasks of its own that named writes run (d-writes): said
      // at its next call, as the loop says it on the edit's result — each such task told once, once its line went in.
      if (!host && !ownCycle && graphOn && graphs && memChain)
        for (const p of named) {
          const o = graphs.outside(memChain, p, String(workCwd || cwdHint || ""), { mark: false });
          const tasks = o ? o.tasks.filter((t) => !strayPending.has(t.id)) : [];
          for (const t of tasks) strayPending.add(t.id);
          if (o && tasks.length) strayOwed.push({ path: o.path, tasks });
        }
    };
    /**
     * The unplanned line waits for the agent's next call (`callCame`, `stepWords`), as what comes back after its
     * compaction does: words queued at a turn with no step left would run as a prompt of their own.
     */
    let unplannedOwed = false;
    /** Who waits for a note to be handed to the agent, by its id: a wait of the agent's it ended. @type {Map<string, () => void>} */
    const handing = new Map();
    /** The notes handed to the agent, by id. @type {Set<string>} */
    const handed = new Set();
    /**
     * Whether the running prompt's way in takes note `m` while it runs: any way but none (`none`), which takes words at
     * the tail of Filament's next tool answer to it alone (`waitingOf`) — Filament's own, a watcher's, and the person's,
     * a lead's or the main agent's relayed as theirs (`deliver`) —; words with pictures, or that ask to interrupt it, go as the next message.
     * @param {Steer | null} steer @param {import("../services/runs.js").SteerMessage} m
     */
    const takesNote = (steer, m) => !!steer && (steer.at !== "none" || (!m.interrupt && !m.images?.length && !!waitingOf(steer)));
    /**
     * A note that ended a wait of the agent's goes to it now (HarnessV3-TaskGraph-v2 TG2-D43): the wait's answer says
     * Filament hands it over next, so it waits for the note to go — `HAND_OVER_MS` at most.
     * @param {import("../services/runs.js").SteerMessage} m @returns {Promise<void>}
     */
    const handOver = (m) => {
      if (!takesNote(steerNow, m) || handedBack || atAgent.has(m.id) || due.has(m.id)) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          if (handing.get(m.id) === done) handing.delete(m.id);
          resolve(undefined);
        };
        const timer = setTimeout(done, HAND_OVER_MS);
        timer.unref?.();
        handing.set(m.id, done);
        due.add(m.id);
        letHeldGo();
      });
    };
    /**
     * How a note weighs, by the agent's own commands (`ownNow`): "command" — held, it waits queued for the turn's end
     * and goes as the next message, as typed — or "words"; or, shaped like a command and sent before the agent said its
     * commands, the promise of its word, to weigh it again then (HarnessV3-FailurePoints, the early-command race). Each
     * is said once — in the record, and on the run (`steer-weighed`, HarnessV4_Tasks U1), where the page's bubble reads
     * why its words have not gone in; a note that waited for the agent's commands and is none of them says that too.
     * @param {import("../services/runs.js").SteerMessage} note @returns {"command" | "words" | Promise<void>}
     */
    const weigh = (note) => {
      if (heldNotes.get(note.id) === note.text) return "command";
      /** @param {"command" | "unsure" | "words"} as @param {string | null} [word] */
      const say = (as, word = null) => events.publish(topic, { type: "steer-weighed", ids: [note.id], as, ...(word ? { word } : {}) });
      // The developer changed a held command's words (HarnessV4_Tasks C34): they are weighed again.
      const was = heldNotes.delete(note.id);
      const command = ownNow?.holds(note.text) || null;
      if (command) {
        heldNotes.set(note.id, note.text);
        say("command", command);
        if (!was) (rec.priorChanges ||= []).push(`acp: ${command} is ${agentName}'s own command: sent while it worked, it waits for the turn's end and goes as the next message, as typed`);
        return "command";
      }
      const unsure = ownNow?.unsure(note.text) || null;
      if (!unsure) {
        if (unsureNotes.delete(note.id) || was) say("words");
        return "words";
      }
      if (!unsureNotes.has(note.id)) {
        unsureNotes.add(note.id);
        const word = String(note.text).trim().split(/\s/)[0];
        (rec.priorChanges ||= []).push(`acp: ${word} may be ${agentName}'s own command, and ${agentName} has not said its commands yet: the message waits until it says them, or answers without them`);
        say("unsure", word);
      }
      return unsure;
    };
    /**
     * How a message queued on the run reaches the agent, for the words its wait ends with (HarnessV3-TaskGraph-v2
     * TG2-D43): at its next step, where it is queued at the agent or on its way there — or only as its next message,
     * where the agent takes no words mid-turn or handed them back (`wakeWith` hands them over). The agent's own command,
     * held for the turn's end, ends no wait, and nor does a message with pictures that only the next message can carry.
     * @param {import("../services/runs.js").SteerMessage} m @returns {import("./agent-inbox.js").Reach}
     */
    const reach = (m) => (m.kind !== "note" || weigh(m) !== "words" ? null : atAgent.has(m.id) || (takesNote(steerNow, m) && !handedBack) ? "step" : m.images?.length ? null : "reply");
    /** Whether the developer's stop ended the agent's wait for its sub-agents — a lead's for its workers — between its prompts (AC6-6). */
    let waitStopped = false;
    /**
     * @param {{ sessionId?: string | null, cwd?: string | null, rawMessages?: boolean, callsUnnamed?: boolean, steer?: Steer | null, ownCommands?: AgentCommands | null }} session
     *   `callsUnnamed`: the agent's profile says it names no message of its calls (agent-run.js `messageOf`). `steer`: how the bridge hands the person's words to the agent's turn, true once the agent took them — into its
     *   running turn (`live`, HarnessV3-ACP AC3-1), or at its next step (`next`, AC-D6) — where the agent can take them;
     *   `ownCommands`: which words are the agent's own commands, where it has any
     * @param {(() => void) | null} [cancel]  how the stop reaches a turn that started in an earlier reply
     * @returns {Promise<void>}  once the turn may begin: the bridge sends the prompt after it
     */
    const openRun = async ({ sessionId = null, cwd = null, rawMessages = false, callsUnnamed = false, steer = null, ownCommands = null }, cancel = null) => {
      stepsDone();
      if (!runs || run.agent) return;
      runSession = { sessionId, cwd };
      runs.startRun({
        id: rec.id,
        kind: host ? "subagent" : "coding-agent",
        title: host ? `sub-agent ${host.id}` : body.model,
        // A sub-agent's run hangs off the turn that launched it, as the loop host's does (AC6-1).
        parentId: host && rec.subagentOf && rec.subagentOf !== "owner" ? rec.subagentOf : null,
        // `chain`: the session the run belongs to, which the harness's sidebar reads off the runs list. `steer`: what
        // the run does with a note, which the composer says — "queued", queued at the agent, which takes it at its next
        // step or after its turn's answer; "live", the agent takes it into its running turn; "next", at its next step,
        // where the turn goes on with it — a team's lead's next prompt, which Filament wakes it with (AC6-4), where its
        // agent takes none while one runs; "tail", with Filament's next tool answer to it, relayed under whose it is, else
        // as the next message — an agent's whose way in takes none (`none`), where Filament's own, a watcher's among them,
        // ride that answer too (`tail`, the run's `waitingOf`); "queue", it waits for the turn's end — such an agent's
        // with no chat for that answer to be owed in. `interrupts`: a note can interrupt the
        // agent instead (FP-D8). `holds`: a note waits in Filament for the agent's next tool call, and the developer may
        // change it or take it back until then (HarnessV4_Tasks C34). `steerImages`: a note's pictures go in with its
        // words (C22), so the composer sends a message with pictures into the turn instead of queueing it for the
        // turn's end. `own`: the agent began the turn by itself (AC3-9), and the composer says whose turn a
        // note waits behind. `agent`: its name, for the words of a note sent to it ("Queued at Claude Code…").
        // `vetoes`: the person's objection refuses the calls the agent proposed, at its hook before its next one (k2).
        // `weighs`: a fork of the agent's session weighs the person's note aside first, where they ask or the chat's
        // switch says so (k16), as the loop's turn's does. `agentKey`: which agent it is (core/catalogues.js), whose maker
        // a model it names none of is, for the mark its chat's row wears while it works (ui-marks).
        meta: { engine: upstream.type, upstream: upstream.id, agent: agentName, model: modelId, ...(agentKey(upstream) ? { agentKey: agentKey(upstream) } : {}), root: cwd, session: sessionId, chain: (host ? chainRef : memChain) || null, steer: steer && steer.at !== "none" ? steer.at : steer && waitingOf(steer) ? "tail" : "queue", ...(steer?.at === "none" && waitingOf(steer) ? { tail: true } : {}), ...(steer?.interrupt ? { interrupts: true } : {}), ...(holds(steer) ? { holds: true } : {}), ...(steer?.images ? { steerImages: true } : {}), ...(steer?.vetoes ? { vetoes: true } : {}), ...(forkOf(steer) ? { weighs: true } : {}), ...(ownCycle ? { own: { agent: agentName } } : {}), ...(host ? { subagent: host.id, card: host.card.tag } : {}) },
        ...(host?.brief ? { brief: host.brief } : {}),
      });
      liveWords?.start(rec.id);
      wire.markRun();
      saidFrom = collector.said.length;
      const mb = runs.mailbox(rec.id);
      run.mailbox = mb;
      switching?.attach?.(mb);
      mb.stopSignal.addEventListener("abort", () => stopCtl.abort(), { once: true, signal: runHeld.signal });
      if (cancel) stopCtl.signal.addEventListener("abort", cancel, { once: true });
      const forcedNow = () => {
        onForced("forced");
        forceCtl.abort();
      };
      mb.forceSignal.addEventListener("abort", forcedNow, { once: true, signal: runHeld.signal });
      // The run went on from a route's agent that failed before its message began (`runOpen`): a stop pressed meanwhile,
      // which no listener heard, stops this turn now.
      if (runOpen && mb.forceSignal.aborted) forcedNow();
      else if (runOpen && mb.stopSignal.aborted) stopCtl.abort();
      // The harness's own turn carries the run's events in its reply (HarnessV3-Responsiveness R3), and its head opens
      // now: the page steers by the request's id from the run's start. A chat's turn sent another way opens its head
      // now too, so whoever sent it has the id that answers its questions, steers it or stops it
      // (HarnessV4_Overnight_Plan OV-D33). The head alone: the message begins with the agent's output, so a route's
      // backup still takes, in this stream, a turn its agent failed before it (`mayHandOn`). A stream a candidate
      // before this one handed on carries the run's events from the newest it carried (`carriedBefore`).
      if (harness && stream) {
        const page = runs.events(rec.id, { since: carriedBefore, limit: 5000 });
        if (page)
          carried = followRunEvents(runs, rec.id, page, {
            since: carriedBefore,
            pageSize: 5000,
            send: (evt) => {
              carriedTo = evt.n;
              return wire.runEvent(eventJson(evt));
            },
          });
        res.once("close", () => carried?.stop());
        wire.openHead();
      } else if (chatTurn && stream) wire.openHead();
      if (chatTurn) named?.(rec.id);
      // Working-tree snapshots, as the loop takes them (WP-J.2): onto the session's chain, by the archive turn this
      // request opened — in a harness chat alone, where Filament composes the session (the setting's reach) and its cards
      // and Review read them, on each of its turns, its page's or not, a sub-agent's run aside (HarnessV4_Overnight_Plan
      // OV-D35); none without a turn, or with the session's `loop.treeSnapshots` off.
      const chainId = mem?.prep?.chain || null;
      const turnId = mem?.prep?.turn || null;
      const turnNo = mem?.prep?.turnN || turnId;
      const al = loopConfig(config().agentLoop || {}, mem?.sit?.settings?.loop || null);
      const tree = chatTurn && al.treeSnapshots !== false && chainId && turnId && cwd ? createTurnTree({ memory, chainId, turnId, turnNo, root: cwd }) : null;
      /** The session's gate, made once a call asks whether it only reads. @type {import("../adapters/agents/turn-bridge.js").Permits | null} */
      let reader = null;
      /**
       * Whether the session's gate reads a call as only reading: the call read as an ACP agent's request for it is
       * (`loopCalls`), a command only where its input gives it whole — never by its title.
       * @param {{ kind: string, title: string, rawInput: any, locations: any[], name: string, executed?: import("../adapters/agents/turn-bridge.js").LoopCall }} tc
       */
      const onlyReads = (tc) => {
        const calls = tc.executed ? [tc.executed] : loopCalls(tc, upstream.id);
        if (!Array.isArray(calls)) return false;
        const raw = tc.rawInput && typeof tc.rawInput === "object" ? tc.rawInput : {};
        if (calls.some((c) => c.name === "bash" || c.name === "powershell") && typeof raw.command !== "string" && typeof raw.CommandLine !== "string") return false;
        reader ||= sessionPermits();
        return !!reader.onlyReads?.(calls, String(cwd || ""));
      };
      run.agent = createAgentRun({
        // A sub-agent's events reach its launcher too: its card, its lead's watch (AC6-1).
        publish: (evt) => {
          events.publish(topic, evt);
          if (host) registry?.relay(host.id, evt);
        },
        sink: { breakBlock: collector.breakBlock, thought: collector.thought },
        rawMessages,
        callsUnnamed,
        root: cwd,
        previewChars: config().observability?.runEvents?.toolPreviewChars ?? 2000,
        // The pictures the agent's calls hand its model, kept beside the run files for their cards (HarnessV4_Tasks U9).
        keepImages: runs?.keepImages ? (pictures) => runs.keepImages(pictures) : null,
        tree,
        // Where the agent works now rides a chat's own turn (HarnessV4_Git_Plan GW-D66).
        saysPlace: chatTurn && !host,
        note: (text) => (rec.priorChanges ||= []).push(text),
        agent: agentName,
        // The session the turn's end names on a row of the agent's own compaction (`followCompaction`).
        session: () => run.facts?.sessionId ?? null,
        // A call's `command`, for the commit watch (app/watchers/commits.js): a call the session's gate reads as only
        // reading says none, where the session has that gate. The run asks it of a call its agent's own message names
        // (Claude's) and of no other: every other agent's command says one.
        reads: chatTurn || host ? onlyReads : null,
        redact: chatRedact,
      });
      // A server the agent could not reach (`unreached`): said on the chat's page from here, as it is met, while the run
      // takes it.
      unreached.say = () => {
        if (!reachNoted || !run.agent || run.agent.closed()) return;
        for (const server of [...unreached.owed]) {
          unreached.owed.delete(server);
          // As it stands now: one that answered since, or was said, owes nothing.
          const r = reachNoted.owed(String(memChain), server, agentName);
          if (!r) continue;
          const source = blocked?.get(server) || listed.find((/** @type {any} */ m) => m.name === server);
          const n = unreachedNotice(r, agentName, source || null);
          run.agent.take(n);
          onEvent(n);
          reachNoted.said(String(memChain), server, agentName);
        }
      };
      unreached.say();
      // What the turn holds so far, for what a switch of the chat's model weighs it at (the owner's of 12-05;
      // `switching.soFar`): its work as the chat's copy would keep it were it to end now, every call answered, its
      // closing words apart, what the agent's own count last said its context holds, in the window it named, and its own
      // compaction in the turn that handed its summary over, which the turn's end follows (`followCompaction`).
      switching?.soFar?.(() => {
        const agent = run.agent;
        if (!agent) return null;
        const kept = agent.archive();
        return {
          work: kept.work,
          final: kept.final,
          held: agent.held()?.tokens ?? null,
          window: agent.window(),
          facts: { upstream: String(rec.upstream || upstream.id), model: String(rec.upstreamModel || rec.model || ""), agentSession: !!rec.acp?.sessionId, session: run.facts?.sessionId ?? null },
          // The newest of them: one that handed none over moves the copy to its cut all the same (`followCompaction`).
          own: kept.left === "unsaid" && kept.cut && !kept.cut.inferred
            ? { by: agentName, model: modelId, pointer: true, compacted: pointedOf(kept.cut) }
            : kept.compacted ? { by: agentName, model: modelId, compacted: kept.compacted } : null,
        };
      });
      ownNow = ownCommands;
      steerTo(steer);
      // The person's notes weighed aside (k16), set before any is handed over: a fork of the session the turn's newest
      // prompt runs in, gated as the loop's (steer-fork.js `coderSteerGate`), its tasks proposed on the chat's graph and
      // its letter to the agent's envelopes, as the loop's fork's go.
      if (forkOf(steer) && memChain)
        weigher = weighAside({
          chainId: memChain,
          mailbox: mb,
          registry: {
            launch: (spec) => {
              const fork = forkOf(steerNow);
              if (!fork) return { ok: false, error: "the agent's session offers no fork now" };
              const id = `weigh-${rec.id}-${++forksStarted}`;
              const stop = new AbortController();
              weighForks.set(id, stop);
              (rec.priorChanges ||= []).push(`acp: a fork of ${agentName}'s session weighs the person's message aside while it works on (${id})`);
              // Its own stop, the turn's, or the person's hang-up: a fork that ends on any is stopped, not failed.
              const over = AbortSignal.any([stop.signal, stopCtl.signal, clientAbort.signal]);
              const done = fork
                .weigh(coderForkPrompt(String(spec.prompt || "")), over)
                .then(
                  (r) => {
                    if (r.usage) weighUsage.push(r.usage);
                    return { status: "done", ok: true, report: r.text, error: null };
                  },
                  (/** @type {any} */ e) => ({ status: over.aborted ? "stopped" : "failed", ok: false, report: "", error: String(e?.message || e) }),
                )
                .finally(() => weighForks.delete(id));
              return { ok: true, id, done };
            },
            stop: (id) => weighForks.get(id)?.abort(),
            letter: (chainId, l) => registry?.letter(chainId, l),
          },
          graphs: graphOn && graphs ? { propose: (_chain, input) => graphs.propose(/** @type {string} */ (memChain), input) } : null,
          can: ({ asked }) =>
            coderSteerGate({
              off: !asked && sessionMode({ config, archive: /** @type {any} */ (memory)?.archive || null, chain: memChain, sit: mem?.sit, header: modeAsked }).docNow()?.loop?.steerFork !== true,
              call: run.agent?.lastModelCall() || null,
              callAt: run.agent?.lastModelCallAt() || 0,
              compactedAt: run.agent?.compactedAt() || 0,
              window: run.agent?.window() ?? null,
              most: sideLineMostNow(config()),
              fork: () => forkOf(steerNow)?.can() ?? "the agent's session offers no fork now",
            }),
          log,
        });
      if (steer) void deliver(mb);
      // What its launcher said before the run existed reaches it now, as the person's notes do.
      if (host) registry?.attach(host.id, rec.id);
      // The folder as the turn begins, before the agent hears the prompt, which waits for it: what was there before,
      // work not yet committed or edits by hand since the last turn, is never the turn's change (HarnessV3-ACP, AC3's
      // drive D1). A turn that has been working already, one the agent began by itself or one an earlier reply
      // started, starts where the chain left off.
      if (tree && !ownCycle && !cancel) await tree.begin({ signal: AbortSignal.any([clientAbort.signal, stopCtl.signal]) });
    };
    /**
     * A note the agent took, read on the run and kept in the archive where it took it — or one it handed back, left
     * queued with any after it: the run's end says them unread, and the harness sends them as the next message, and the
     * deliveries end until the turn's next prompt. → whether it was taken.
     * @param {import("../services/runs.js").Mailbox} mb @param {import("../services/runs.js").SteerMessage} note
     * @param {boolean | "after"} took @param {Steer["at"] | "interrupt" | "hook" | "tail"} how  `hook`:
     *   Filament's own, with the agent's next hook (k3); `tail`: with Filament's next tool answer to it (`waitingOf`) — the
     *   only way a way in that takes no words while the prompt runs (`none`) takes any, the person's relayed as theirs
     * @param {SteerImage[]} pictures  the pictures that went with its words, which the archive keeps with them
     */
    const settled = (mb, note, took, how, pictures) => {
      // The person's alone, as the loop counts them: never a lead's, the main agent's, Filament's or a watcher's.
      const theirs = !["lead", "agent", FILAMENT, WATCHER].includes(String(note.from));
      /** Filament's own words, a watcher's among them, as the record names them: no message it relays. */
      const ownWords = note.from === FILAMENT || note.from === WATCHER;
      if (took && pictures.length && theirs) heardPictures.push(...pictures);
      if (!took || !mb.took(note, { after: took === "after" })) {
        handedBack = true;
        if (!took)
          (rec.priorChanges ||= []).push(
            how === "next"
              ? `acp: ${agentName}'s turn ended before its next step; a message sent while it ran goes as the next message`
              : how === "hook"
                ? `acp: ${agentName}'s turn ended before a hook of its took a note of Filament's; it goes as the next message`
                : how === "tail"
                ? `acp: ${ownWords ? "a note of Filament's" : "a message sent while it worked"} never reached ${agentName} with an answer of Filament's tools — its prompt ended first, or it let go of the call that answer was for; it goes as the next message`
                : how === "queued"
                ? `acp: ${agentName} never took a message queued while it worked — its turn ended or stopped first, or it refused the message; it goes as the next message`
                : `acp: ${agentName} handed back a message sent while it ran; it goes as the next message`,
          );
        return false;
      }
      // The turn's words changed with it: a backup would answer without them (`mayHandOn`).
      acted = true;
      // A watcher's guidance and Filament's own words sent as a prompt are kept as its agent read them, under their
      // heading: never as bare words of the person's. What went with a hook the hook keeps, with all it carried
      // (`hookSaid`); what went with a tool's answer is that answer's, as a step's words that ride it are (`stepWords`).
      if (how !== "hook" && how !== "tail") {
        clearBgWait();
        modelDoneRound = -1;
        saidInRound = -1;
        roundHadCall = -1;
        run.agent?.steered(note.from === WATCHER ? guideBlock(note.title, [note.text]) : note.from === FILAMENT && !host && steerNow?.prompts ? filamentPrompt(note.text) : note.text, pictures, took === "after", !!host || note.from === WATCHER || note.from === FILAMENT);
      }
      (rec.priorChanges ||= []).push(
        how === "next"
          ? `acp: a message sent while ${agentName} worked went in at its next step: its turn was cancelled after a call and went on with it`
          : how === "hook"
            ? `acp: a note of Filament's went to ${agentName} with its next hook`
            : how === "tail"
            ? ownWords
              ? `acp: a note of Filament's went to ${agentName} with Filament's next tool answer to it`
              : `acp: a message sent while ${agentName} worked went to it with Filament's next tool answer, relayed under whose it is`
            : how === "queued"
            ? took === "after"
              ? `acp: ${ownWords ? "a note of Filament's" : `a message sent while ${agentName} worked`} was queued and ran as its next prompt: its turn had ended first`
              : `acp: ${ownWords ? "a note of Filament's" : `a message sent while ${agentName} worked`} was queued and went in at its next step`
            : how === "interrupt"
              ? `acp: a message sent while ${agentName} worked interrupted it and went into its running turn`
              : `acp: ${ownWords ? "a note of Filament's" : `a message sent while ${agentName} worked`} went into its running turn`,
      );
      // The person's words begin a new stretch of steps with none to them (`quiet`).
      if (theirs) quiet.heard();
      return true;
    };
    /**
     * The person's notes into the agent's turn, in the order sent (HarnessV3-ACP AC3-1): each read on the run once the
     * agent took it — queued at the agent, which takes it at its next step or after its turn's answer (HarnessV3-
     * FailurePoints §7.2), into its running turn, or at its next step (AC-D6) — and kept in the archive where it did
     * (`settled`). Notes queued at the agent go out one after another, as Claude Code queues what is typed; any other
     * waits for the last to be taken. One it doesn't take — the turn has just ended or ended before its next step, or it
     * takes none now (Codex's review) — stays queued with any after it; a prompt of the same turn's after it (AC6-1,
     * AC6-4) takes them in its own way in, or as its words. A note that asks to interrupt the agent does, where it can
     * (FP-D8). The agent's own command is never sent into the turn (`weigh`): it waits queued for the turn's end, said
     * once, and the words sent after it go on in. Words that may be one, sent before the agent said its commands, hold
     * the deliveries until it has, or the prompt ends. What the developer typed waits in Filament for the agent's next
     * tool call (HarnessV4_Tasks C34) — until then they may change it or take it back — and one the prompt ends before
     * goes as the next message; handed over, it is said on the run (`steer-sent`). A stop ends the deliveries; it is
     * the turn's.
     * @param {import("../services/runs.js").Mailbox} mb
     */
    const deliver = async (mb) => {
      if (delivering) return;
      delivering = true;
      try {
        /**
         * A note not yet weighed, that the way in takes while the prompt runs (`takesNote`): words to hand over, or a
         * command the turn holds.
         * @param {import("../services/runs.js").SteerMessage} m
         */
        const fresh = (m) => m.kind === "note" && heldNotes.get(m.id) !== m.text && !atAgent.has(m.id) && takesNote(steerNow, m);
        /** The turn's stop. @type {Promise<void>} */
        const stopped = new Promise((r) => (stopCtl.signal.aborted ? r(undefined) : stopCtl.signal.addEventListener("abort", () => r(undefined), { once: true })));
        for (;;) {
          await mb.next(fresh);
          if (runStatus || stopCtl.signal.aborted || handedBack) return;
          const note = mb.peek(fresh);
          const steer = steerNow;
          if (!note || !steer) return;
          const weighed = weigh(note);
          if (weighed === "command") continue;
          if (weighed !== "words") {
            await Promise.race([weighed, steerMoved]);
            continue;
          }
          const interrupting = !!note.interrupt && !!steer.interrupt;
          // What the developer typed waits for the agent's next call (HarnessV4_Tasks C34), and the note is looked at
          // again then: its words as they are, or the next note where they took it back. One that interrupts goes now,
          // and so does one for an agent whose turn Filament cancels at its next step (`next`): those words wait in
          // Filament for that step already, and a wait for a call first would let it run one more. One typed while a
          // turn sits idle waiting on its agent's own background tasks or commands (`tasksWait`) goes now too: no call
          // comes before they end.
          if (!interrupting && !tasksWait && holds(steer) && typedByDeveloper(note) && !due.has(note.id)) {
            await Promise.race([holdEnds, steerMoved, stopped]);
            continue;
          }
          // Pictures where the way in takes none now (it moved to another prompt's): the note is handed back, to go as
          // the next message whole, never its words without them.
          if (note.images?.length && !steer.images) {
            settled(mb, note, false, steer.at, []);
            return;
          }
          if (!mb.handing(note)) continue;
          handed.add(note.id);
          // A wait the note ended answers once it is on its way (`handOver`).
          setImmediate(() => handing.get(note.id)?.());
          const send = interrupting && steer.interrupt ? steer.interrupt : steer.send;
          // A sub-agent's agent hears whose message it is, as the loop's worker does — Filament relays it; the session
          // keeps the words. A main chat's are the person's, but Filament's own (a Space sync, a team's result beside it)
          // and a watcher's guidance, which its agent reads under the watcher's heading with how to weigh it.
          const guided = note.from === WATCHER;
          const by = host || note.from === FILAMENT || guided ? "filament" : "person";
          // The frame says whose answers the person's words overrule (checkpoint.js "note"). Codex without hooks
          // takes the frame as a developer item just before those words. Other agents read it after them.
          const told = by === "person" && !host ? noteBlocks(steer.at) : null;
          // Where its way in takes none of their words (`none`), the person's ride Filament's next tool answer to it, as
          // Filament's own do, relayed under whose they are as the loop's results relay them (`workerNote`) — so its
          // model reads them as theirs, to acknowledge — with their frame after them in that same answer.
          const relayed = steer.at === "none" && by === "person" && !host;
          // Where the agent's session takes its hooks (k3, checkpoint.js `viaOf`), that frame is Filament's: it goes with
          // the agent's next hook once the words went in, so its model reads the person's words as theirs and the frame
          // after them as Filament's — never ahead of words its queue has not taken yet. Where its way in takes words only
          // as a prompt of their own, the frame goes with Filament's next tool answer to it once they went in (`waitingOf`).
          const frameWay = told && told.via !== "steer" && !interrupting && !relayed ? waitingOf(steer) : null;
          const framed = !!frameWay;
          const frames = told && !framed ? [textOf(told.blocks)] : [];
          const words = host ? workerNote(note) : guided ? guideBlock(note.title, [note.text]) : [relayed ? workerNote(note) : note.text, ...frames].filter(Boolean).join("\n\n");
          const frameOwed = () => told && frameWay?.owe({ text: textOf(told.blocks), said: told.said, dropped: told.unsaid });
          /** @param {unknown} took */
          const toldNow = (took) => void (!took ? told?.unsaid() : framed ? frameOwed() : told?.said());
          // The pictures go with them where the agent takes pictures (HarnessV4_Tasks C22).
          const pictures = steer.images ? note.images || [] : [];
          /** Sends `note` directly through `steer` (queued, live, or next), wrapping bare Filament notes under FILAMENT_HEAD when `steer.prompts` sends them as a prompt. */
          const sendDirect = () => {
            const directWords = note.from === FILAMENT && !host && steer.prompts ? filamentPrompt(words) : words;
            if (steer.at === "queued" && !interrupting) {
              // Read where the agent took it, at its echo; one it never took is handed back once its prompt is answered.
              const unplaced = place(directWords, (after) => {
                if (framed) frameOwed();
                settled(mb, note, after ? "after" : true, "queued", pictures);
              });
              return send(directWords, note.text, pictures, by, frames)
                .catch(() => /** @type {const} */ (false))
                .then((took) => {
                  const left = unplaced();
                  if (left || !framed) toldNow(took);
                  if (left) settled(mb, note, took, "queued", pictures);
                  return true;
                });
            }
            // Where Filament cancels the agent's turn at its next step for them (`next`), what waits for Filament's next tool
            // answer to it goes in at that same step, after them, as Filament's — their frame with it (`byStep`): the step
            // comes first, and they are never ahead of the words.
            const along = steer.at === "next" && !interrupting && tailOnly(steer) ? tailWords : null;
            let framedNow = false;
            const going = send(directWords, note.text, pictures, by, frames, () => { framedNow = true; }).catch(() => /** @type {const} */ (false));
            if (along) {
              if (framed) frameOwed();
              along.byStep((text) => steer.send(text, text, [], "filament"));
            }
            return going.then((took) => {
              if (!along || !framed) toldNow(took || framedNow);
              return settled(mb, note, took, interrupting ? "interrupt" : steer.at, pictures);
            });
          };
          // Filament's own words — its notes, a watcher's guidance —, where the agent's session takes its hooks (k3): with
          // its next hook after a call, or the one as its turn would end — queued as a prompt, its model would read them as
          // the person's —; where its way in takes words only as a prompt of their own, with Filament's next tool answer
          // to it (`waitingOf`). While the agent is idle waiting on background tasks (`tasksWait`), no hook or tool answer
          // is coming, so wake it directly through a `live`/`queued` channel (wrapping Filament notes under FILAMENT_HEAD).
          // A principal's words go as theirs: the person's, and a worker's lead's or planning agent's, which Filament relays
          // under whose they are — with Filament's next tool answer too where its way in takes no words while it works
          // (`none`). Pictures only a prompt carries, and a note that interrupts goes the way it asks.
          const waits = (note.from === FILAMENT || guided || steer.at === "none") && !interrupting && !pictures.length && !(tasksWait && directSteer(steer)) ? waitingOf(steer) : null;
          if (waits) {
            /** @type {(v: void) => void} */
            let done = () => {};
            atAgent.set(note.id, new Promise((r) => (done = r)));
            const wake = () => {
              if (steer !== steerNow || runStatus || stopCtl.signal.aborted || forced) return;
              if (!waits.cancel(entry)) return;
              void sendDirect().then(() => done());
            };
            /** @type {import("./agent/tool-tail.js").Owed} */
            const entry = {
              text: words,
              said: (way) => (onTasksWait.delete(wake), told?.said(), settled(mb, note, true, way ?? waits.took, []), done()),
              dropped: () => (onTasksWait.delete(wake), told?.unsaid(), settled(mb, note, false, waits.took, []), done()),
            };
            waits.owe(entry);
            if (directSteer(steer)) onTasksWait.add(wake);
            continue;
          }
          if (steer.at === "queued" && !interrupting) {
            atAgent.set(note.id, sendDirect().then(() => undefined));
            continue;
          }
          if (!(await sendDirect())) return;
        }
      } finally {
        delivering = false;
      }
    };
    /**
     * How a harness chat's turn asks the person (HarnessV3-ACP AC2-4; HarnessV4_Overnight_Plan OV-D33): its run holds
     * the question until an answer that fits it comes — from the page open on the chat, which follows the run whoever
     * sent the turn, or through the API (`POST /api/runs/:id/answer`) — or the run's stop, the reply's hang-up or the
     * agent's own signal ends the wait (null). A permission card waits the chat's `loop.cardWait` as it stands when it
     * goes up (core/card-wait.js, the owner's of 11-30): nobody answered by then, Filament says no for the person, in
     * words the agent hears as Filament's (`lapsedAnswer`). A secret's card carries its keeper (asks.js `keeperOf`), which
     * what the person types goes to (services/runs.js `keep`).
     * @type {import("../adapters/agents/turn-bridge.js").Asker}
     */
    const askPage = (form, id, signal) => {
      if (!runs || !run.agent) return Promise.resolve(null);
      openAsks++;
      clearBgIdle();
      return runs
        .awaitAnswer(rec.id, id, {
          check: (a) => checkAnswer(form, a),
          signal: AbortSignal.any([stopCtl.signal, clientAbort.signal, ...(signal ? [signal] : [])]),
          within: form.judged ? cardWaitMs(sessionMode({ config, archive: /** @type {any} */ (memory).archive || null, chain: memChain || chainRef || null, sit: mem?.sit, header: modeAsked }).docNow()) : null,
          keep: keeperOf(form),
        })
        .then((a) => {
          if (a?.lapsed) {
            const lapsed = lapsedAnswer(form, a.lapsed);
            // A card its agent's own ask holds (asks.js `cardHandedOver`) hears a no alone: Filament's words go to it
            // as Filament's note.
            if (lapsed && cardHandedOver(form)) runs.steer(rec.id, { kind: "note", text: unansweredText(a.lapsed), from: SHIM });
            return lapsed;
          }
          // The person's own answer — a question's, a plan's, a Deny — begins a new stretch of steps with no words to
          // them, as the loop's; an Allow says nothing of their own (`quiet`).
          if (answeredByPerson(form, a)) quiet.heard();
          // A card its agent's hook before the call handed to the agent's own ask (asks.js `cardHandedOver`), whose
          // answer carries no words: a Deny's go to it as the person's next words, as the page sends them where the
          // agent hears no more than a no (app.js `permitAgent`) — which no page does here, the card it reads still
          // saying the agent hears them.
          const p = a?.outcome === "answered" && cardHandedOver(form) ? a.answers?.permission : null;
          const words = p && p.chosen?.[0] !== "allow" ? String(p.words ?? "").trim() : "";
          if (words) runs.steer(rec.id, { kind: "note", text: words });
          return a;
        })
        .finally(() => {
          openAsks = Math.max(0, openAsks - 1);
          armBgIdle();
        });
    };
    /**
     * The run's count of its agent's questions, which numbers them (`ask` ids): every prompt of the run carries it on, so
     * a question of a later prompt never takes the id of one an earlier prompt asked and ended (the owner's of 11-10).
     */
    const asks = { n: 0 };
    /** What the fence's refusals already said to this worker in this turn: each is said once. @type {Set<string>} */
    const strays = new Set();
    /**
     * The fence refused a worker's request: Filament's word goes into its run as a note it reads at its next step —
     * where the same file is in its worktree. Its agent heard only a no.
     * @param {import("./agent-permits.js").Stray} out
     */
    const strayTold = (out) => {
      const text = strayWords(out, String(host?.workdir || ""), host?.folder || null);
      if (!runs || strays.has(text)) return;
      strays.add(text);
      runs.steer(rec.id, { kind: "note", text, from: SHIM });
    };
    /**
     * How a harness chat's turn judges what its agent asks to do (HarnessV3-ACP AC3-2): by the session's rules and its
     * switch, as the loop judges its own calls, with the project's learned permissions; the mode read at each request,
     * so a switch made while the agent works reaches its next one — a team's lead's too, which has hands of its own
     * (HarnessV4_Tasks decision 9; AC6-D3 held it at read-only). A worker in its own worktree is held to it (`confine`): a change
     * it asks to make anywhere else is refused, and so is a command that reaches the developer's folder and may write
     * there, since its work is read from its worktree; Filament says so to it (`strayTold`).
     */
    const sessionPermits = () => {
      const archive = /** @type {any} */ (memory).archive || null;
      const chain = memChain;
      const browsers = deps.browsers || null;
      const moded = sessionMode({ config, archive, chain: chain || chainRef || null, sit: mem?.sit, header: modeAsked, devices: deps.devices ?? null, device: agentDevice, readsAs });
      return createAgentPermits({
        launchEnv,
        rules: rulesFrom(mem?.sit?.settings || null),
        modeNow: moded.modeNow,
        // A run its launch holds to reading: a command that only reads past its folder is judged as its reads mode judges.
        readsAs: moded.held ? moded.readsNow : null,
        learned: projectPermissions({ archive, projectId: mem?.sit?.project?.id, chainId: chain, loop: loopConfig(config().agentLoop || {}, mem?.sit?.settings?.loop || null) }),
        confine: host?.workdir || null,
        folder: host?.workdir ? host.folder || null : null,
        reads: [...added.folders, ...worktreeReads],
        onStray: host?.workdir ? strayTold : null,
        // What its brief lets it run without anyone's answer, in its worktree (HarnessV3-TaskGraph-v2 TG2-D44) — in another
        // machine's agents' chat, only while their device may run without asking here, read at each call (`unasked`, or
        // Full control), as the loop's worker's are (turn.js).
        grants: host?.workdir ? host.grants || null : null,
        grantsHold: agentDevice !== null ? () => heldGrant(deps.devices?.get?.(agentDevice), "unasked") : null,
        // Another machine's agents' chat, or a sub-agent's run in one: a command that reads this machine's Filament is no
        // read-only command there (read-only-commands.js `agentsDevice`) — unless under Full control, as the person's.
        agentsDevice: fenced,
        // There, the parts of its servers' answers Filament kept as files for its conversation, under the door's name for
        // it (served-answer.js), are read as their words said: the one place in Filament's data folder they read.
        ownFiled: fenced && memory?.results ? (/** @type {string} */ p) => memory.results.filed(doorChat, p) : null,
        // The sites the chat's agents may act on in its browser (AT-D7).
        browserAllowed: chain && browsers ? (site) => browsers.allowed(chain, site) : null,
        // A review rule's second look (HarnessV4_Space_Plan S3b): the Reviewer, in this chat.
        look: deps.secondLook && (chain || chainRef) ? lookIn(deps.secondLook, String(chain || chainRef)) : null,
        // A routine's run acts through the connections' tools the person switched it on with (HarnessV4_SpacesPlugins_Plan
        // A2c), as the loop's own run does: Filament marked them on the chat as the run began; its workers get none.
        acts: !host && chain ? routineActs(archive?.metaOf(chain, ["routine"])) : null,
        // The commands the chat keeps always allowed (d-allow, agent/chat-always.js), read from its meta at each request:
        // its own seat's — its agent, or a team's lead in charge — never a sub-agent's, whose run rides the chat's chain,
        // nor a chat another machine's agents started, under Full control or not.
        alwaysRun: !host && (chain || chainRef) && agentDevice === null ? () => keptNow(archive, chain || chainRef) : null,
      });
    };
    /** Whether the turn's phase says a step of the agent's. */
    let stepping = false;
    /** The step the turn named last: a failure says where the agent was (`failureWords`). */
    let lastStep = "";
    /**
     * A step the turn waits on, by name (HarnessV3-FailurePoints §5.1 item 2): before the agent's session is up — its
     * start, its session opened or resumed, a switch of its mode — the turn's phase on the session's lock, which the
     * run's start ends; after, the run's ("sent").
     * @param {{ step: import("../services/session-turns.js").AgentStep | "sent", to?: string }} ev
     */
    const stepped = (ev) => {
      lastStep = ev.step;
      if (run.agent) return run.agent.take(ev);
      if (!phase || ev.step === "sent") return;
      stepping = true;
      phase({ kind: "agent", method: null, since: Date.now(), step: ev.step, agent: agentName, ...(ev.to ? { to: String(ev.to) } : {}) });
    };
    /** The agent's session is up, or the turn is over: its phase says no step any more. */
    const stepsDone = () => {
      if (!stepping) return;
      stepping = false;
      phase?.(null);
    };
    /**
     * What the agent sends: the run's events from it first (a round's start breaks the reply's block), then the reply.
     * The session's start answers once the turn may begin, and the bridge sends the prompt after it.
     * @returns {Promise<void> | void}
     */
    // The agent's first count of its context in this turn (HarnessV4_Tasks C33): in a session new to it, its own
    // prompt and tools with what Filament sent.
    const startingModel = windowName;
    let firstCount = 0;
    const take = (/** @type {any} */ ev) => {
      if (ev?.type === "side-fork") {
        if (side && memChain && !compacting && !agentFailed && !stopCtl.signal.aborted) {
          side.compaction = memory.archive?.newestCompactionId(memChain) ?? 0;
          side.name = nameNow;
          side.ask = ev.ask;
        }
        return;
      }
      if (forced) return;
      if (!NO_ACTS.has(ev?.type)) acted = true;
      keptIfSure();
      if (ev?.type === "usage" && !firstCount && Number(ev.usage?.used) > 0) firstCount = Number(ev.usage.used);
      if (ev?.type === "step") {
        // The prompt was written to the agent: what it carried is kept once it reached it (`reachedNow`). Do not clear
        // `bgWait` here — a takeover emits `step: "sent"` before knowing whether the agent accepted or refused it.
        if (ev.step === "sent") {
          promptSent = true;
          reaching = true;
          endHookCame = false;
        }
        return stepped(ev);
      }
      if (ev?.type === "taken") return takenAt(ev);
      if (ev?.type === "session") {
        run.facts = ev.facts || null;
        // The agent's session may say which model it is on before any reply (a set it answered with another model, the
        // one its last turn was answered by): a client that reads the reply alone is told at once.
        if (!chatTurn && !host) weighModel(run.facts);
        // A prompt of the same turn's after the first (AC6-1, AC6-4) goes on in the run: the way into it is its own,
        // and it takes what the last handed back. A run that started before its session was up, as a side agent's
        // earlier exchanges gave way (`exchangesGiveWay`), learns its session here.
        if (run.agent) {
          if (!runSession.sessionId) runSession = { sessionId: ev.sessionId ?? null, cwd: ev.cwd ?? runSession.cwd };
          ownNow = ev.ownCommands || null;
          steerTo(ev.steer || null);
          handedBack = false;
          if (steerNow && run.mailbox) void deliver(run.mailbox);
          sideSaid(ev.facts);
          return;
        }
        // Its session says whether its agent sends its raw messages: one that sends none names no message of its calls.
        const opened = openRun({ ...ev, callsUnnamed: ev.rawMessages === false });
        // A sub-agent's run says its window and its line, now that it is there (`openRun` made it before its first wait).
        sideSaid(ev.facts);
        // The envelopes still sealed went with the first prompt: said on the run, now it is there, and on the record.
        if (sealedAtStart.length && ev.facts?.given?.recall?.includes(ENVELOPES_BLOCK)) {
          (rec.priorChanges ||= []).push(`acp: ${sealedAtStart.length} envelope${sealedAtStart.length === 1 ? "" : "s"} still sealed, listed with ${agentName}'s first prompt of the turn`);
          // `openRun` made the run's agent: the check above it said none yet.
          const round = /** @type {any} */ (run).agent?.round() ?? 0;
          // A letter that came while no turn ran is told here for the first time: its card, as one sealed in the turn —
          // as the loop's start draws it; the others are listed again.
          const fresh = turnInbox?.fresh(sealedAtStart.map((e) => e.n)) || [];
          for (const e of fresh) events.publish(topic, { type: "envelope-sealed", round, envelope: e.n, agentId: e.from, description: e.description, sender: e.sender, subject: e.subject, ...(e.via ? { via: e.via } : {}) });
          const again = sealedAtStart.filter((e) => !fresh.some((f) => f.n === e.n)).map((e) => e.n);
          if (again.length) events.publish(topic, { type: "envelope-list", round, envelopes: again, at: "start" });
        }
        // The files read or written in the chat that changed since went with it (c-news) — not with the agent's own command.
        newsGiven = !!newsFact && !!ev.facts?.given?.recall?.includes("file-news");
        if (newsGiven) (rec.priorChanges ||= []).push(`acp: files read or written in this chat changed since — named with ${agentName}'s first prompt of the turn`);
        // The prompt that was to say the compaction opened a new session from Filament's copy of the chat instead, with
        // the blocks made for one (`seedBlocks`): its seed holds what the compaction left, so nothing of it is owed any more.
        seededStart = !!seedBlocks && ev.facts?.seeded === true;
        // What is still open goes with it too — not with the agent's own command, which carries nothing of Filament's.
        openInPrompt = !!openAtStart && (seededStart || !!ev.facts?.given?.recall?.includes(OPEN_BLOCK));
        if (openInPrompt && openAtStart && openFor && memChain) openFor.startSaid(memChain, openAtStart.keys);
        // And where it stands — said with it, held by the seed it went with (context.js `notHeldIn`), in what a move
        // handed over (sw-quiet), or in the task graph of the block its compaction owed, which says it as this start does.
        const given = [...(ev.facts?.given?.recall || []), ...(ev.facts?.given?.held || [])];
        whereGiven = !!whereAtStart && (given.includes(WHERE_BLOCK) || ((switched || (owes && !seededStart && !!owedBack?.graph)) && given.includes(OPEN_BLOCK)));
        return opened;
      }
      // A graph task's report, given through Filament's tool (AC6-1): its run's end hands it on.
      if (ev?.type === "task-report") {
        taskReport = ev.report;
        return;
      }
      // A sub-agent's turn waits for the background tasks its agent left running (the owner's D3 of 11-09): its run says
      // what it waits for, as it does for its background commands, and what the developer typed goes now (`tasksWait`) —
      // while words still go into the turn: once those queued at the agent were answered (`closed`) they wait for the
      // agent's next call (C34), else go as the next message.
      if (ev?.type === "waiting") {
        clearBgIdle();
        bgWait = false;
        run.agent?.waiting(String(ev.why || ""));
        tasksUntil ??= Date.now() + COMMANDS_HELD_MS;
        if (ev.closed) return;
        tasksWait = true;
        for (const m of run.mailbox?.list((x) => x.kind === "note") || []) due.add(m.id);
        letHeldGo();
        signalTasksWait();
        return;
      }
      // The agent at work on the prompt written to it: the prompt reached it, before anything is made of what it does.
      if (reaching && AGENT_WORKS.has(ev?.type)) reachedNow();
      // Its own words to the person — not its thoughts, nor a sub-agent's — make its step one that spoke (`quietSteps`),
      // and so does what else is put before the person in the chat, as the loop's ask and show_visual: a question, a plan
      // or a link to open (a permission is the switch's, not its), a picture.
      if (ev?.type === "text" && !ev.own && !ev.subagent && !ev.parentToolCallId && String(ev.text || "").trim()) quietSteps.said();
      if (ev?.type === "text" && !ev.own && !ev.subagent && !ev.parentToolCallId) promptSaid.text += String(ev.text || "");
      else if ((ev?.type === "thought" || ev?.type === "tool") && !ev.subagent && !ev.parentToolCallId) promptSaid.worked = true;
      // Its model at work again: the hooks after its calls before have run, those that never came among them (`hooksDue`).
      if ((ev?.type === "text" || ev?.type === "thought") && !ev.own && !ev.subagent && !ev.parentToolCallId) hooksDue.clear();
      if ((ev?.type === "ask" && ev.form?.kind !== "permission") || ev?.type === "visual") quietSteps.said();
      const callStarts = ev?.type === "tool" && ev.phase === "call" && !ev.subagent && !ev.parentToolCallId;
      // A call of its own begins a step where its calls so far all ended — counted ahead of its end (`sawWork`), which an
      // update that announces a call already done carries too.
      if (callStarts) quietSteps.call();
      run.agent?.take(ev);
      onEvent(ev);
      // A call of the agent's own that ended with none of its own still running and none of its own agents at work is its
      // next step: a switch the person said step to is taken there (`moveIfAsked`), or at the hook after it where that is
      // still to come (`hooksDue`). Never at the call that proposes a plan (`switch_mode`, Claude's ExitPlanMode), whose
      // answer a cancel would end.
      const ownEnd = ev?.type === "tool" && !ev.subagent && !ev.parentToolCallId && (ev.status === "completed" || ev.status === "failed" || !!ev.notRun);
      const dueCall = ownEnd ? hookDue(ev) : null;
      if (dueCall) hooksDue.add(dueCall);
      if (ownEnd && ev.kind !== "switch_mode" && stepLooks(switching, !!movedAway || !!switchOwed, betweenSteps)) moveIfAsked();
      // Its text, or the reply's message, went with this event: the turn goes on to no backup now.
      keptIfSure();
      sawWork(ev);
      // A file of the agent's own kind of lasting output that it made: said on the chat's page, with where it lies (the
      // agent hears of it as its turn would end, `madeStill`).
      const made = ownArtifactMade(ev);
      if (made && ownArtifacts) {
        const notice = { type: "agent-notice", severity: "info", title: `${agentName} made a ${ownArtifacts.tool}, which only ${ownArtifacts.shownIn} opens`, description: made };
        run.agent?.take(notice);
        onEvent(notice);
      }
      // The agent's own call starts — a sub-agent's is not its step: what the developer typed meanwhile goes now
      // (HarnessV4_Tasks C34).
      if (callStarts) callCame(ev);
      // Track when the current round's model call finishes without starting a new tool call, so an ACP agent sitting
      // silent on an earlier-round backgrounded command is marked waiting and woken directly (`armBgIdle`). Re-arm on
      // trailing text/thought too: `hasBgOnly()` still requires `modelDoneRound === cur` when `sawUsage` is true, so
      // mid-generation chunks never arm falsely while post-usage chunks cannot permanently cancel the idle watch.
      if (!ev?.own && !ev?.subagent && !ev?.parentToolCallId) {
        if (ev?.type === "text" && String(ev.text || "").length > 0) {
          clearBgWait();
          const cur = run.agent?.round() ?? 0;
          if (cur > 0 && roundHadCall !== cur) saidInRound = cur;
          armBgIdle();
        } else if (ev?.type === "thought") {
          clearBgWait();
          armBgIdle();
        } else if (ev?.type === "usage") {
          sawUsage = true;
          const cur = run.agent?.round() ?? 0;
          if (cur > 0 && roundHadCall !== cur) {
            modelDoneRound = cur;
            armBgIdle();
          }
        }
      }
      // The agent compacting its own context (HarnessV3-TaskGraph-v2 TG2-D56): while it does, what its sub-agents send
      // waits at the door. Once it compacted, what the summary may have lost comes back in one block at its next step
      // (`compactedAfter`, `stepWords`). A compaction of a sub-agent the agent runs itself (`ev.subagent`: Claude's Task,
      // Codex's and Cursor's own) is its child's, not its.
      if (ev?.type === "compaction" && ev.state && !ev.subagent) {
        if (ev.state === "started") holdWhileCompacting();
        else {
          if (ev.state === "completed") compactedAfter(String(ev.id || ""));
          compacting?.release();
        }
      }
    };
    /**
     * At the agent's next step: where the person said step to a move to another engine, provider or account
     * (`switching.now()` hands it), the service takes the turn's end for it (`switching.moving`) and the agent cancels its
     * turn here — not stopped: its reply closes on where the chat went, and the next turn goes on there. Another model or
     * level of the same agent is followed in the same session where its catalogue says it sends one at its next step
     * (core/catalogues.js `agentFollowsInTurn`), the way its bridge says (`followsBy`): from the turn's next prompt
     * (`followInTurn`), or, while a prompt runs, at the agent's next step within its run, where nothing of the person's is
     * on its way to the agent (`followHook`), with no prompt running from the next; else not inside the running turn, as
     * the service says from the change on (sessions/service.js `switchStart`), and one handed it all the same is said it
     * cannot (`switching.cannot`): its next turn runs on it. A step whose hook after its call is still to come ends with
     * that hook (`hooksDue`, `stepHooked`).
     */
    /** Whether the agent is between steps of its own (agent-run.js `quiet`), for `stepLooks`. */
    const betweenSteps = () => run.agent?.quiet() === true;
    const moveIfAsked = () => {
      if (stopCtl.signal.aborted || clientAbort.signal.aborted || hooksDue.size || run.mailbox?.sending()) return;
      const s = switching?.now() || null;
      if (!s) return;
      if (s.kind !== "engine") {
        const follows = agentFollowsInTurn(upstream);
        const way = s.changed.every((p) => follows.includes(p)) ? followsBy : null;
        if (way === "step" && steerNow) return;
        if (way) return followInTurn(s);
        return void switching?.cannot(s.id, `${agentName} takes a change of its model or effort at its next turn, not inside the one running`);
      }
      const line = switching?.moving?.(s.id) ?? null;
      if (!line) return;
      movedAway = { line, to: s.name };
      moveCtl.abort();
    };
    /**
     * The call whose hook after it is still to come, of one of the agent's own that ended (`hooksDue`): where its stream
     * says a call's end ahead of that hook (the steer's `hookAfterEnd`), one its hook before named and none kept from
     * running. A file of a call names the call (`part`): only its own apply_patch that went through runs a hook after it,
     * neither one that failed nor a patch its shell ran (`postAtEnd`).
     * @param {any} ev @returns {string | null}
     */
    const hookDue = (ev) => {
      const call = typeof ev.part === "string" && ev.part ? ev.part : String(ev.id || "");
      if (!steerNow?.hookAfterEnd || !call || !hookedCalls.has(call) || afterHooked.has(call) || ev.notRun) return null;
      return ev.part && (ev.status !== "completed" || hookedCalls.get(call)?.tool !== CODEX_PATCH) ? null : call;
    };
    /** The hook a step ended with came (`hooksDue`): where no other is still to come, the step is the agent's next. */
    const stepHooked = () => {
      if (stepLooks(switching, !!movedAway || !!switchOwed, betweenSteps)) moveIfAsked();
    };
    /**
     * What a turn on `name` sends this agent, read as the turn's start reads its own name (`agentTurnModel`, the effort as
     * the upstream spells it): its model id, its effort, and the name Filament keeps the model's window under — or why
     * the running turn cannot go on on it: it lands on another login, or sets another mode, or names a session of the
     * agent's own by its id.
     * @param {string} name
     * @returns {{ modelId: string, effort: string | null, windowName: string } | string}
     */
    const sideOf = (name) => {
      const cfg = config();
      const read = readModelName(cfg, name);
      const at = findRoute(cfg, read.base) || findRoute(cfg, name);
      const next = at ? agentTurnModel(cfg, name, { base: read.base, route: at, template: at.upstreamModel }) : null;
      if (!next || next.upstream !== upstream.id) return `${name} runs on another login than the one this turn runs on`;
      if (next.resume || sent.resume) return `a name that continues a session of ${agentName}'s own by its id is taken at its next turn`;
      if ((next.mode || null) !== (sent.mode || null)) return `${agentName} changes its mode at its next turn`;
      const level = read.suffixEffort || null;
      const selected = level && acp.effortTemplate ? effortModelId(acp.effortTemplate, at?.upstreamModel, read.base, at?.captures || [], level) : next.model;
      const effort = acp.effortTemplate ? null : level;
      const offered = accepts?.(selected, effort);
      if (typeof offered === "string") return offered;
      if (offered === false) return `${agentName} has not offered the selected model and effort together`;
      return {
        modelId: selected,
        effort,
        windowName: renderUpstreamModel(at?.upstreamModel, read.base, at?.captures || []) || read.base,
      };
    };
    /**
     * A change of the chat's model or effort the person said step to, which the agent sends at its next step
     * (core/catalogues.js `agentFollowsInTurn`: Codex names its model and effort at each `turn/start` on its thread): the
     * prompt running is cancelled here, at a quiet step — no stop, and nothing of it undone —, and the turn goes on on the
     * change with its next prompt, in the same session (`owed`, `followSwitch`). A change the wire would not tell apart
     * from what runs is taken at once. One the turn cannot go on on (`sideOf`) is said so (`switching.cannot`), and its
     * next turn runs on it.
     * @param {import("./pipeline/context.js").TurnSwitchTo} s
     */
    const followInTurn = (s) => {
      const side = sideOf(s.name);
      if (typeof side === "string") return void switching?.cannot(s.id, side);
      if (side.modelId === modelId && side.effort === effortSent) return void takeSwitch({ s, side }, true);
      switchOwed = { cancelled: !!stepCtl };
      stepCtl?.abort();
    };
    /**
     * The change the turn follows taken (`followInTurn`): the prompts from here name its model and effort, the turn
     * runs on its name (`nameNow`), weighs the model that answers against it and keeps the window its agent names under
     * its name, the service records the turn on it (`switching.switched`), and the run marks the round the agent's next
     * output opens (`switched`, as the loop's does). → what moved, in words; null where the service holds another change now, and the turn runs on as
     * it was.
     * @param {{ s: import("./pipeline/context.js").TurnSwitchTo, side: { modelId: string, effort: string | null, windowName: string } }} o
     */
    const takeSwitch = ({ s, side }, unchanged = false) => {
      if (!switching?.switched(s.id)) return null;
      if (unchanged) {
        for (const id of run.mailbox?.release(s.id) || []) due.add(id);
        letHeldGo();
      }
      nameNow = s.name;
      modelId = side.modelId;
      effortSent = side.effort;
      windowName = side.windowName;
      chosenModel = windowName || modelId;
      rec.upstreamModel = modelId;
      const moved = switchWords(s.changed, s.from, s.to);
      (rec.priorChanges ||= []).push(`acp: ${moved} from ${agentName}'s next step on (${modelId}${effortSent ? `, effort ${effortSent}` : ""}), as the person chose while the turn ran`);
      events.publish(topic, { type: "switched", round: (run.agent?.round() ?? 0) + 1, kind: s.kind, changed: s.changed, model: modelId, words: moved });
      return moved;
    };
    /**
     * Keep the switch line and the person's notes separate in the archive. The new prompt carries them together,
     * and only its recipient can acknowledge the notes.
     * @param {number} id @param {boolean} [pictures] @returns {import("../adapters/agents/turn-bridge.js").FollowNotes | null}
     */
    const switchNotes = (id, pictures = true) => {
      const mb = run.mailbox;
      if (!mb) return null;
      const notes = mb.claim(id, (m) => (pictures || !m.images?.length) && weigh(m) === "words");
      if (!notes.length) return null;
      const frame = noteBlocks(null);
      const sent = notes.map((m) => ({ text: m.text, by: /** @type {const} */ ("person") }));
      return {
        sent: frame ? [...sent, { text: textOf(frame.blocks), by: "filament" }] : sent,
        images: notes.flatMap((m) => m.images || []),
        heard: () => {
          frame?.said();
          for (const m of notes) settled(mb, m, true, "next", m.images || []);
        },
      };
    };
    /** @type {import("../adapters/agents/turn-bridge.js").FollowNotes | null} */
    let promptNotes = null;
    /**
     * The words of the turn's next prompt, the change it follows from there taken as it goes (`takeSwitch`): the agent
     * hears what moved ahead of them, or, where the prompt before was cancelled for it, in their place (`owed`).
     * @param {string | MixedPrompt} words @returns {string | MixedPrompt}
     */
    const followSwitch = (words) => {
      const o = switchOwed;
      if (!o) return words;
      switchOwed = null;
      // The person's choice may have changed while the outgoing prompt was being interrupted.
      const choice = switching?.now();
      let moved = null;
      if (choice && choice.kind !== "engine" && choice.changed.every((part) => agentFollowsInTurn(upstream).includes(part))) {
        const side = sideOf(choice.name);
        if (typeof side === "string") switching?.cannot(choice.id, side);
        else {
          moved = takeSwitch({ s: choice, side });
          if (moved) promptNotes = switchNotes(choice.id);
        }
      }
      if (o.cancelled) return switchedInTurnLine(moved, true);
      if (!moved) return words;
      const line = switchedInTurnLine(moved, false);
      return typeof words === "string" ? line + "\n\n" + words : [{ by: "filament", text: line }, "\n\n", ...words];
    };
    /** The change last handed to a bridge that follows it at the agent's next step (`followHook`), and what it sends. */
    /** @type {{ s: import("./pipeline/context.js").TurnSwitchTo, side: { modelId: string, effort: string | null, windowName: string } } | null} */
    let following = null;
    /**
     * Whether a change said step to may wait for the agent's next step, weighing nothing: one the turn's next prompt takes
     * already (`switchOwed`) is no step's, nor one once the turn is stopped or moved away.
     */
    const followWaits = () => !!switching && !stopCtl.signal.aborted && !clientAbort.signal.aborted && !movedAway && !switchOwed && switching.asked() && !run.mailbox?.sending();
    /**
     * A change of the chat's model or effort as a bridge that follows it at the agent's next step reads it there (the
     * steer's `follows` "step", adapters/agents/acp/room-step.js `follow`): as the turn's next prompt would send it
     * (`sideOf`); none once the turn is stopped or moved away, nor a move to another engine (`moveIfAsked` ends the turn
     * for it), nor one its agent does not send at its next step. One the turn cannot go on on is said so
     * (`switching.cannot`); one the wire would not tell apart from what runs is taken at once, with no cancel. `took`:
     * the session runs on the one last handed, now the turn's (`takeSwitch`) → Filament's word of it to the agent.
     * @type {import("../adapters/agents/turn-bridge.js").FollowHook | null}
     */
    const followHook = switching
      ? {
          // None is weighed where none was said step to.
          waits: followWaits,
          notes: switchNotes,
          asked: () => {
            following = null;
            if (!followWaits()) return null;
            const s = switching.now();
            if (!s || s.kind === "engine" || !s.changed.every((p) => agentFollowsInTurn(upstream).includes(p))) return null;
            const side = sideOf(s.name);
            if (typeof side === "string") {
              switching.cannot(s.id, side);
              return null;
            }
            if (side.modelId === modelId && side.effort === effortSent) {
              takeSwitch({ s, side }, true);
              return null;
            }
            following = { s, side };
            return { id: s.id, modelId: side.modelId, effort: side.effort };
          },
          took: (/** @type {number} */ id) => {
            const o = following;
            following = null;
            const moved = o && o.s.id === id ? takeSwitch(o) : null;
            return moved ? switchedInTurnLine(moved, false) : null;
          },
          cannot: (/** @type {number} */ id, /** @type {string} */ why) => {
            following = null;
            switching.cannot(id, why);
          },
        }
      : null;
    /** Whether a prompt was written to the agent (its bridge's `sent` step): the turn made a model call, or tried to. */
    let promptSent = false;
    /**
     * What the agent's own model said to the prompt written last, and whether it worked on it (a call, a thought): a
     * reply that is its notice of a limit alone fails the prompt (`limitNotice`).
     */
    const promptSaid = { text: "", worked: false };
    /** Whether a prompt written to the agent has yet to reach it (`reachedNow`). */
    let reaching = false;
    /** Whether a prompt of the turn's reached the agent (`reachedNow`): what the first carried is the chat's to keep. */
    let promptReached = false;
    /**
     * What a wake's or a reminder's prompt marks heard once it reached the agent (`reachedNow`): what comes back after a
     * compaction, which a prompt that never reached it leaves owed (the hunt of c-compact, sa_014723a3).
     * @type {(() => void) | null}
     */
    let wakeWent = null;
    /** Whether the turn's first prompt carries what is still open (`openAtStart`). */
    let openInPrompt = false;
    /** Whether that prompt opened a new session from Filament's copy of the chat, with the blocks made for one in place of what it was to say of the compaction (`seedBlocks`). */
    let seededStart = false;
    /** Whether the prompt going out carries where it stands (`whereAtStart`): once it reached the agent, the turn's start is kept. */
    let whereGiven = false;
    /** Whether the prompt going out names the files it read that changed since (`newsFact`): once it reached the agent, their sightings move. */
    let newsGiven = false;
    /**
     * The prompt written to the agent reached it (c-begin; the re-review of 11-11: its `sent` step is no proof): its
     * first word, thought or call after it (`take`), or the prompt's end where it did not fail (`prompt`) — one the
     * agent refused, or that failed at its plan's wall, carried nothing to it. The turn begun counts on its task graph
     * now, once for the request whichever of its route's agents it reached. What the prompt told is kept now — a wake's
     * block as heard, what its start on the graph said as heard, the sightings of the files it named —, or, while a
     * backup on the route may still take the turn, once it no longer can (`keepOnceSure`), the backup's to be told
     * otherwise: by the one rule the turn's end keeps what is still open by (`openEnded`).
     */
    const reachedNow = () => {
      if (!reaching) return;
      reaching = false;
      if (!promptReached && accountRoute && mem?.prep?.turn)
        memory.archive?.mergeTurnMeta?.(mem.prep.turn, { accountChoice: accountRoute.receipt() });
      promptReached = true;
      const received = promptNotes;
      promptNotes = null;
      received?.heard();
      const went = wakeWent;
      wakeWent = null;
      if (went) keepOnceSure(went);
      // Where it stands reached the agent with this prompt: the turn's start is kept (`whereOpening`).
      if (whereGiven) {
        whereGiven = false;
        whereOpening?.count();
        keepOnceSure(() => whereOpening?.heard());
      }
      // And what changed in the files it read: their sightings move (c-news).
      if (newsGiven) {
        newsGiven = false;
        keepOnceSure(() => news?.commit());
      }
    };
    /**
     * Whether this agent hands the turn on to the next of its route's agents: it failed before its output, and a backup
     * takes the turn (`failedEarly`). What its prompt told is then the backup's to be told and to keep — a session of
     * its own, started anew —, so nothing of it is kept here: what is still open (`openEnded`), what the turn's start on
     * its task graph said, the sightings of the files it named.
     */
    let handedOn = false;
    /** What reaching the agent keeps (`reachedNow`), held while the turn may still go on to a backup (`keepOnceSure`). @type {(() => void)[]} */
    const heldKeeps = [];
    /**
     * Whether the person stopped the turn: its stop or Force stop, or — where it took up a run a route's agent before it
     * held open, and has not opened that run yet — the run's (`runOpen`). A stopped turn goes on to no backup.
     */
    const stoppedNow = () => {
      if (forced || stopCtl.signal.aborted) return true;
      if (!runOpen || run.mailbox || !runs) return false;
      const mb = runs.mailbox(rec.id);
      return mb.stopSignal.aborted || mb.forceSignal.aborted;
    };
    /**
     * Whether the turn may still go on to the next of the route's agents, as a failure before any output hands it on: the
     * agent has not acted, and nothing of the reply's message went out — its head may have, at the run's start (OV-D33),
     * and its pings, which the backup's reply goes on under.
     */
    const mayHandOn = () => !isLast && !acted && !wire.started && !col.text;
    /** `keep` now, or once the turn can no longer go on to a backup (`keptIfSure`, the turn's end). @param {() => void} keep */
    const keepOnceSure = (keep) => {
      if (mayHandOn()) heldKeeps.push(keep);
      else keep();
    };
    /** What reaching the agent keeps, kept once the turn can no longer go on to a backup: its output went, or its text. */
    const keptIfSure = () => {
      if (heldKeeps.length && !mayHandOn()) for (const keep of heldKeeps.splice(0)) keep();
    };
    /** The agent's own compactions in this turn that gave an id, by it: each comes back once (TG2-D56). @type {Set<string>} */
    const compactions = new Set();
    /** How many times the agent compacted in this turn: a block on its way as it compacts again is of the one before (`backNow`). */
    let compactedTimes = 0;
    /** Whether what comes back after the agent's own compaction waits for its next step (`stepWords`). */
    let backPending = false;
    /**
     * Whether the agent compacted in this turn with nothing said after it (`compactedAfter`, `stepWords`): the turn's end
     * keeps the compaction for its next turn's first prompt, though this turn's first prompt carried the list (the review
     * of 11-08: a second compaction was taken as told).
     */
    let compactedUnsaid = false;
    /**
     * The agent compacted its own context (the owner's of 11-10: one block, as the loop's fold has): the chat keeps that
     * nothing has said what is open since (`lost`, agent/still-open.js), and what comes back waits for the agent's next
     * step in this turn (`stepWords`) — or, where the turn takes none, for its next turn's first prompt. Never a prompt of
     * its own: one would be a model call on the compacted context for these words alone. Once a compaction, by its id —
     * one the agent gives no id for is a compaction each time its end is said (the bridge says an end once, updates.js).
     * @param {string} id
     */
    const compactedAfter = (id) => {
      if (id && compactions.has(id)) return;
      if (id) compactions.add(id);
      compactedTimes++;
      if (!host && !ownCall && channel) mem?.prep?.agentMemory?.compacted?.();
      backPending = true;
      // The subfolders' notes it was told may be gone with its context: each is told again as its work reaches there.
      foldersTold.delete(folderKey());
      // The skills it had loaded, whose text the compaction may have taken (c-skills), kept with the chat for its
      // session: what it was owed still — a compaction before this one, whose block never went —, those of the turns
      // Filament's copy holds since its head, then this turn's so far. A sub-agent's run holds its own turn's alone:
      // the copy's turns are the chat's agent's.
      if (skillsOf) skillsBack.compacted(skillsOf.chain, skillsOf.who, [...(host ? [] : [.../** @type {any} */ (deps.sessions)?.skillsLoaded?.(skillsOf.chain) || []].reverse()), ...skillsHere]);
      skillsHere = [];
      if (!openFor || !memChain) return;
      openFor.lost(memChain);
      compactedUnsaid = true;
    };
    /**
     * What comes back after the agent's compaction, taken to go in now (no longer pending) — by `steer` into its running
     * turn, or with the run's own next prompt (`prompt`, `wakeWith`), which goes anyway: null where none waits, while it
     * compacts again, or where the agent takes words only by Filament cancelling its turn at its next step (`next`),
     * which is not cut for them — its next prompt says them. `heard`: it went in — what is open is kept as heard, the
     * envelopes as listed, and the record says it; `keep`: nothing went with it, or the turn handed it back (Cursor's
     * `revert_to_followup`, a steer refused), so it waits on for what goes next — the agent's next step, or the follow-up
     * that carries what waits at the door — and is marked heard as that goes out. With none, the chat keeps the
     * compaction (`lost`) for its next turn's first prompt. `tail`: it rides the end of Filament's next tool answer to an
     * agent that takes words only once a step ended (`stepWords`, tool-tail.js), heard as that answer goes. `sealed`:
     * false where the prompt it goes with lists the envelopes still sealed itself (`owed`, the reminder).
     * @param {Steer | null} steer @param {{ prompt?: boolean, tail?: boolean, sealed?: boolean }} [o]
     */
    const backNow = (steer, { prompt = false, tail = false, sealed = true } = {}) => {
      if (!backPending || runStatus || compacting) return null;
      if (!prompt && !tail && (!steer || (steer.at !== "queued" && steer.at !== "live") || handedBack)) return null;
      backPending = false;
      const chain = memChain;
      const of = compactedTimes;
      // What of its standing context steers it — its role, the chat's mode — that the compaction took, said with it; not
      // with a prompt of the run's own, whose update ahead of it says the context again itself (context.js `anew`).
      const again = prompt ? null : (steer?.again?.() ?? null);
      const b = backText("now", { sealed, steer: steer?.at ?? null, session: runSession.sessionId, opens: opensNow() ?? declaredOwn(), recall: typeof run.facts?.ownTools === "boolean" ? run.facts.ownTools : declaredOwn(), standing: again?.text ?? "" });
      if (!b.text) return null;
      return {
        // Its words, said to the agent's session alone (core/relay-words.js `Said`): every way they go keeps them so.
        said: aloneSaid(b.text),
        /** @param {boolean | "after" | "tail" | "hook" | "report" | "reminder" | "end"} took  how it went: `hook`, with the agent's next hook (k3); `report` and `reminder`, with the prompt that asks a task's report or reminds of sealed envelopes; `end`, with the one that keeps its turn going (`endPrompt`) @param {readonly string[]} behind  what went in behind it */
        heard: (took, behind) => {
          // It compacted again while this block was on its way: the block is of the compaction before, and what that
          // one may have lost is still to say — at its next step, or its next turn's start (the re-review of 11-11).
          const stale = of !== compactedTimes;
          if (!stale) again?.mark();
          if (!stale && skillsOf) skillsBack.heard(skillsOf.chain, skillsOf.who);
          if (!stale && openFor && chain && b.told) {
            openFor.heard(chain, b.keys);
            compactedUnsaid = false;
          }
          if (b.envelopes.length) events.publish(topic, { round: run.agent?.round() ?? 0, type: "envelope-list", envelopes: b.envelopes, at: "compaction" });
          const graphToo = `${b.graph ? ", its task graph with it" : ""}${again ? ", and the words that steer it (its role, the chat's mode) said again" : ""}`;
          (rec.priorChanges ||= []).push(
            took === "after"
              ? `acp: what comes back after ${agentName}'s compaction was taken after its turn's answer`
              : took === "tail"
                ? `acp: what comes back after ${agentName}'s compaction rode the end of Filament's next tool answer to it${graphToo}`
                : took === "hook"
                  ? `acp: what comes back after ${agentName}'s compaction went with its next hook${graphToo}${behind.length ? `, ${fromFilament(behind)} behind it` : ""}`
                  : took === "report" || took === "reminder" || took === "end"
                  ? `acp: what comes back after ${agentName}'s compaction went with the prompt that ${took === "report" ? "asked for its task's report" : took === "reminder" ? "reminded it of the envelopes still sealed" : "kept its turn going as it would end"}${graphToo}`
                  : `acp: what comes back after ${agentName}'s compaction went into its turn${graphToo}${behind.length ? `, ${fromFilament(behind)} behind it` : ""}`,
          );
        },
        keep: () => void (backPending = true),
      };
    };
    /**
     * A prompt of the run's own with what comes back after the agent's compaction ahead of its words, where that goes with
     * it: said to its session alone (core/relay-words.js `Said`), the words after it Filament's as they were.
     * @param {{ said: import("../core/relay-words.js").Said } | null} back @param {string | MixedPrompt} words @returns {string | MixedPrompt}
     */
    const afterBack = (back, words) => (!back ? words : [{ by: "filament", text: back.said.text, alone: true }, "\n\n", ...(typeof words === "string" ? [{ by: /** @type {const} */ ("filament"), text: words }] : words)]);
    /**
     * The turn's end, for what is still open: where the agent's prompt reached it (`reachedNow`) — with the list, where
     * one was due — the chat keeps the list as it stands (`ended`); else nothing moves, and its next turn's first prompt
     * says what this one never did. A turn that failed before its prompt reached the agent reached nothing; one that
     * failed after did, as a cycle the agent began by itself does where it did not fail. One that handed the turn on to
     * a backup (`handedOn`) moves nothing: the backup's start says the list as it stands, and its end keeps it.
     * @param {boolean} failed
     */
    const openEnded = (failed) => {
      if (!openFor || !memChain || handedOn) return;
      if (backPending && !failed) (rec.priorChanges ||= []).push(`acp: ${agentName} compacted its context and took no step Filament could send words in at: its next turn's first prompt says what the compaction may have lost`);
      backPending = false;
      const reached = promptReached || (!failed && !!ownCycle);
      const told = openInPrompt && promptReached;
      // The block owed since its compaction went — or the seed of a new session, which holds what it left —, the skills
      // it had loaded in it (c-skills): none is owed any more, unless it compacted again.
      if (told && owes && !compactedUnsaid && skillsOf) skillsBack.heard(skillsOf.chain, skillsOf.who);
      // The switch's first prompt went as the agent's own command, which carries nothing of Filament's: the turn keeps
      // where the chat moved from, and the agent's next prompt is handed what stands (the hunt of 11-08: it never was) —
      // where its session went on, what came after its newest turn there alone (`handoverAfter`, the bug hunt of 11-09).
      if (reached && !told && openAtStart?.why === "switched" && handedOver && mem?.prep?.turn) {
        memory.archive?.mergeTurnMeta?.(mem.prep.turn, { handoverOwed: handedOver.from, ...(handedOver.after ? { handoverAfter: handedOver.after } : {}) });
        (rec.priorChanges ||= []).push(`acp: the agent's own command went as typed, carrying nothing of Filament's: what stands as the chat moved from ${handedOver.from} goes with ${agentName}'s next prompt`);
      }
      if (!reached || (openAtStart && !told)) return;
      if (told && openAtStart)
        (rec.priorChanges ||= []).push(
          seededStart
            ? `acp: ${agentName}'s new session begins from Filament's copy of the chat, which holds what its compaction left: nothing is said of the compaction beside it`
            : openAtStart.why === "switched"
            ? `acp: what stands, handed to ${agentName} with its first prompt of the turn as the chat moved from ${handedOver?.from}`
            : openAtStart.keys.length || openAtStart.why !== "lost"
            ? `acp: what is still open, listed with ${agentName}'s first prompt of the turn — ${openAtStart.why === "lost" ? "it compacted its context since it was last told" : openAtStart.why === "folded" ? "Filament folded the chat's turns since it was last told" : openAtStart.why === "failed" ? "its last turn failed while sub-agents of its worked" : openAtStart.why === "waits" ? `a sub-agent's change still waits for it, unsaid for ${WAITS_AGAIN} turns` : openAtStart.why === "more" ? "an answer of its last turn counted what else is open and named only a part" : "a change it was told waits for it was applied or dropped since"}`
            : `acp: recall's list of the turns, named with ${agentName}'s first prompt of the turn — it compacted its context since, with nothing open`,
        );
      openFor.ended(memChain, told && !compactedUnsaid);
    };
    /** Whether the record says what waited for the agent's next call: once. */
    let waitedSaid = false;
    /**
     * What the developer typed that waited for the agent's next call, which never came (HarnessV4_Tasks C34), said on
     * the record once, before the turn's record is put together: the run's end says it unread, and it goes as the next
     * message.
     */
    const sayWaited = () => {
      if (waitedSaid || !run.mailbox) return;
      waitedSaid = true;
      const n = run.mailbox.list((m) => m.kind === "note" && typedByDeveloper(m) && !handed.has(m.id) && heldNotes.get(m.id) !== m.text).length;
      if (n) (rec.priorChanges ||= []).push(`acp: ${n === 1 ? "a message" : `${n} messages`} sent while ${agentName} worked waited for its next tool call, and its turn ended first: ${n === 1 ? "it goes" : "they go"} as the next message`);
    };
    /** What the turn's end settles, once (`settleEnd`). @type {Promise<void> | null} */
    let settling = null;
    /**
     * What the turn's end settles, once, before its record is put together, which says how each went. The post-tool hooks
     * that still run at the end of a call with no hook after it (`postAtEnd`) are the turn's, as the loop's turn ends
     * after its last call's. Then the notes queued at the agent, once its turn has drained them: each read where the
     * agent took it, or left for the next message — those owed to a hook of its or to Filament's next tool answer, which
     * none will now take, at once. What the language server would still say of a file comes after the turn's last step,
     * as the loop's; a sub-agent's own worktree lets go of the servers it or its agent's lsp tool started there (k14),
     * before its copy is given back (turn.js `lspLetGo`). A Force stop waits for none of it.
     */
    const settleEnd = () => {
      if (!run.agent || runStatus) return Promise.resolve();
      return (settling ??= (async () => {
        /** @param {Promise<unknown>} p */
        const unlessForced = (p) => (forced ? null : Promise.race([p, forcedStop]));
        await unlessForced(Promise.all([...endRuns]));
        clearBgWait();
        onTasksWait.clear();
        hookWords.drop(HOOKED);
        tailWords?.drop();
        errorsOver.abort();
        errorsDue.clear();
        const lspGone = host?.workdir ? deps.lspPool?.close(workCwd).catch(() => {}) : null;
        await unlessForced(Promise.all([...atAgent.values(), lspGone]));
      })());
    };
    /**
     * The run's end, once, before the reply's (the loop's order: the reply carries it): what the turn's end settles first
     * (`settleEnd`), then its translator closes the calls still open and takes the last snapshot, then the run log and
     * the live words let it go. With `handsOn`, where the route's next agent takes the turn on and nothing of this
     * one's came meanwhile (`mayHandOn`), the run stays open for it — its readers, the page's follow and the notes queued
     * at it carry on to that agent's —: this agent's end is said as `handed-on`, and the turn lets go of the run's stop
     * and Force stop (`runHeld`). → the run's end as it would have been said, where it stays open; else null.
     * @param {"done" | "stopped" | "aborted" | "failed" | "paused"} status @param {Record<string, any>} [summary]
     * @param {{ handsOn?: boolean }} [o]
     * @returns {Promise<{ status: string, summary: Record<string, any> } | null>}
     */
    const endRun = async (status, summary = {}, { handsOn = false } = {}) => {
      const agent = run.agent;
      if (!agent || runStatus) return null;
      await settleEnd();
      if (runStatus) return null;
      // Asked again after what the end waited for: a stop pressed meanwhile keeps the run.
      const on = handsOn && mayHandOn() && !stoppedNow();
      if (!on) sayWaited();
      runStatus = status;
      await agent.close({ status, forced });
      const end = { status: status === "failed" ? "error" : status, summary: { ...agent.counts(), ...summary, ...(forced ? { forced: true } : {}) } };
      if (on) {
        events.publish(topic, { type: "handed-on", upstream: upstream.id, agent: agentName, error: String(summary.error ?? "") });
        runHeld.abort();
        return end;
      }
      runs.endRun(rec.id, end);
      liveWords?.end(rec.id);
      return null;
    };
    /**
     * The record's `acp` block: how the turn ran and what it did, from its result, or from its facts as they stood when
     * it failed (HarnessV3-ACP AC2-5).
     * @param {any} r @param {{ clientAction?: any, stoppedBy?: { by: string } | null }} [o]
     */
    const acpBlock = (r, { clientAction, stoppedBy = null } = {}) => ({
      sessionId: r.sessionId ?? null,
      cwd: r.cwd ?? null,
      reused: r.reused,
      seeded: r.seeded,
      resumed: r.resumed,
      tools: [...renderer.lines],
      bridge: r.bridge || null,
      configuredBridge: acp.clientBridge || "prompts",
      steering: r.steering || undefined,
      toolStats: renderer.summary,
      modelUsage: r.modelUsage || undefined,
      linesAdded: r.linesAdded || 0,
      linesRemoved: r.linesRemoved || 0,
      agentModel: r.agentModel || undefined,
      ...(r.codexSpeed ? { codexSpeed: r.codexSpeed } : {}),
      // Which coding agent ran it (core/catalogues.js `agentKey`): whose maker a model it names none of is (ui-marks).
      agent: agentKey(upstream),
      // Where that is not the model the turn asked for (`weighModel`): both names, and the words said under the turn.
      otherModel: otherNow ? { chosen: otherNow.chosen, answered: otherNow.answered, ...(otherNow.said ? { said: otherNow.said } : {}) } : undefined,
      title: r.title || undefined,
      // Who the agent ran as and its plan's windows, as the agent itself said, in the one shape every agent's account
      // takes (core/agent-limits.js, HarnessV3-ACP AC3-6): Claude's, Codex's, the owner of Cursor's API key.
      account: r.account || undefined,
      // What the turn gave the session of Filament's context, and through which channel (HarnessV3-ACP AC4-1).
      given: r.given || undefined,
      clientAction,
      continued: continuing || undefined,
      own: ownCycle ? true : undefined,
      // The turn's run (HarnessV3-ACP AC1-1): how it ended and what it did, counted.
      run: run.agent
        ? { status: runStatus, ...run.agent.counts(), ...(stoppedBy ? { stoppedBy: stoppedBy.by } : {}), ...(forced ? { forced: true } : {}) }
        : undefined,
      // The agent's hooks that reached the turn, by their event (the hook door).
      hooks: hooksHeard.size ? Object.fromEntries(hooksHeard) : undefined,
    });
    /**
     * What a turn that failed keeps of the bridge's facts: how its session began and ran, what it changed, the model
     * and the account it ran on, and the models that counted what the agent reported it spent; never its words, which
     * it does not have whole.
     * @param {Record<string, any> | null} f
     */
    const factsOf = (f) =>
      f
        ? {
            sessionId: f.sessionId,
            cwd: f.cwd,
            reused: f.reused,
            seeded: f.seeded,
            resumed: f.resumed,
            bridge: f.bridge,
            steering: f.steering,
            linesAdded: f.linesAdded,
            linesRemoved: f.linesRemoved,
            agentModel: f.agentModel,
            codexSpeed: f.codexSpeed,
            title: f.title,
            account: f.account,
            modelUsage: f.modelUsage,
          }
        : {};
    /**
     * Another model than the chat's answered (core/answering-model.js `answeredAs`): the agent names the model a turn
     * was answered by (`agentModel` on the bridge's facts), and it is not the one the turn asked for. Both names go on
     * the turn's record every time (`acp.otherModel`, which its footer reads). The words — the note of kind
     * "other-model": both names, what it means, the one thing to do — are said once for a pair of names: on the chat's
     * first such turn, and again when the model that answered changes. Where: under the turn on a harness chat's page
     * (`said`, Filament's own paragraph: a reply's italic line is easy to miss, and the agent's next turn would read
     * it as its own words), in the reply's own line for a client that draws no page — at once where the agent's
     * session says it before any reply (`weighModel` at the session's start) —, in its report for a sub-agent's run
     * (the registry's, each time). The pair said last is the chat's (`meta.otherModel`, and the bridge's conversation's
     * where no chat is kept), so a restart does not say it again; a turn answered by the model it asked for forgets it.
     */
    // A change of the chat's model the turn follows inside it moves it (`takeSwitch`).
    let chosenModel = windowName || modelId;
    const otherChat = memChain || chainRefOf(inboundHeaders) || null;
    const otherConv = () => bridge.peekByRequest({ upstream, format, body, cwdHint, conversationId });
    /** Whether a pair said is this one: the model that answered under the same name, or another name of it. @param {any} pair @param {string} answered */
    const isPair = (pair, answered) => !!pair && pair.chosen === chosenModel && (pair.answered === answered || answeredAs(pair.answered, answered) === "same");
    /** The pair said last in this chat, or null. */
    const otherSaidLast = () => {
      try {
        const kept = otherChat ? memory?.archive?.metaOf(otherChat, ["otherModel"])?.otherModel : null;
        if (kept) return kept;
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} what this chat was told of the model that answered could not be read: ${e.message}`);
      }
      return otherConv()?.otherModel || null;
    };
    /** @param {{ chosen: string, answered: string } | null} pair  the pair said now; null forgets it */
    const otherKeep = (pair) => {
      const conv = otherConv();
      if (conv) conv.otherModel = pair;
      try {
        if (otherChat) memory?.archive?.mergeMeta(otherChat, { otherModel: pair || undefined });
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} what this chat was told of the model that answered was not kept: ${e.message}`);
      }
    };
    /**
     * What the turn knows of it: both names, why where the turn's notes say (`why`), and the words where this turn
     * says them under itself (`said`). Null while the model that answered is the turn's, or nobody named one.
     * @type {{ chosen: string, answered: string, why: "not-offered" | "rerouted" | null, said?: string } | null}
     */
    let otherNow = null;
    /**
     * What a sub-agent's run hands its registry of it (`HostFinish`): the model its agent says answered, and both
     * names where that is not the one it was launched on. @param {Record<string, any> | null | undefined} r
     */
    const answeredFinish = (r) => ({
      ...(r?.codexSpeed ? { codexSpeed: r.codexSpeed } : {}),
      ...(r?.agentModel ? { agentModel: String(r.agentModel) } : {}),
      ...(otherNow ? { otherModel: { chosen: otherNow.chosen, answered: otherNow.answered } } : {}),
    });
    /**
     * Read the model that answered off the bridge's facts and say it where it is due.
     * @param {Record<string, any> | null | undefined} r  the facts as they stand, or the turn's result
     * @param {{ ended?: boolean, quiet?: boolean }} [o]  `ended`: the turn ran to its end, and one answered by its own
     *   model forgets the pair said last; `quiet`: the record alone keeps it (a turn that failed or was stopped, whose
     *   reply takes no more words)
     */
    const weighModel = (r, { ended = false, quiet = false } = {}) => {
      const answered = r?.agentModel ? String(r.agentModel) : "";
      // The agent's own word that it is not on the model asked for: it moved the turn, it does not offer the name,
      // or it answered the set with another model (`modelKept`). Two names that may be one model are then two.
      const why = r?.rerouted ? "rerouted" : (r?.structured || []).some((/** @type {any} */ s) => s?.note?.kind === "model-not-offered") ? "not-offered" : null;
      const verdict = ownCall ? "unknown" : answeredAs(modelId, answered, { sure: !!why || !!r?.modelKept });
      if (verdict !== "different") {
        otherNow = null;
        if (ended && verdict === "same" && otherSaidLast()) otherKeep(null);
        return;
      }
      const told = isPair(otherNow, answered) ? otherNow?.said : undefined;
      otherNow = { chosen: chosenModel, answered, why, ...(told ? { said: told } : {}) };
      // A sub-agent's run says it in its report, which its registry writes.
      if (quiet || host || told || isPair(otherSaidLast(), answered)) return;
      const text = renderHints({ kind: "other-model", chosen: chosenModel, answered, why }, { agentName, firstTurn: false }).map((h) => h.text).join(" ");
      if (chatTurn) otherNow.said = text;
      else ownLine(text);
      otherKeep({ chosen: chosenModel, answered });
      (ended ? (rec.changes ||= []) : (rec.priorChanges ||= [])).push(`acp: hint shown to the user: ${text}`);
    };
    /** The record's sentence for it, where the turn found it. */
    const otherRecord = () => (otherNow ? renderRecord({ kind: "other-model", chosen: otherNow.chosen, answered: otherNow.answered, why: otherNow.why }) : null);
    /**
     * What a turn cost (HarnessV3-ACP, AC3's drive D3), from its result, or from its facts as they stood when it failed:
     * an agent's own figure is its tokens at the API's prices — what a login billed by use paid, and what a turn was
     * worth while a plan paid it ($0) — where the agent reported its usage. How the login pays is the agent's word on
     * who it ran as; where it said nothing, an agent's turn is billed as its upstream is (a plan's).
     * @param {Record<string, any> | null} r
     */
    const spendOf = (r) => {
      const figure = r?.usage ? (r.context?.cost ?? null) : null;
      const pays = r?.account?.billing || null;
      // An agent that said what its session cost, but not this turn's share of it (`costUnseen`): the turn's tokens at
      // the price card, where one prices the model.
      const priced = figure ?? (r?.usage && r.costUnseen ? estimateCost(cardModel(), r.usage, upstream.pricing || null) : null);
      return {
        billing: pays || undefined,
        cost: priced == null ? null : pays === "metered" ? priced : 0,
        listCost: priced ?? undefined,
        costSource: figure != null && pays === "metered" ? /** @type {const} */ ("agent") : undefined,
      };
    };
    /** The model a turn's tokens are priced as at the card, as the record's close prices them. */
    const cardModel = () => String(rec.upstreamModel || rec.model || modelId || "");
    /**
     * Why a turn's cost is not the agent's own figure, where it said what its session cost but not this turn's share
     * (`costUnseen`, the bridge's words for why): its tokens at the card, or no figure at all where no card prices the
     * model. Null otherwise.
     * @param {Record<string, any> | null} r
     */
    const costWhy = (r) => {
      if (!r?.usage || !r.costUnseen) return null;
      const model = cardModel();
      const how = estimateCost(model, r.usage, upstream.pricing || null) == null ? `no price card prices ${model}: the turn books its tokens with no figure` : "priced from its tokens at the card";
      return `acp: ${agentName}'s figure for what this turn cost is not known: ${r.costUnseen}; ${how}`;
    };
    /** Resolves "stopped" once the signal aborts. @param {AbortSignal} s @returns {Promise<string>} */
    const abortOf = (s) => (s.aborted ? Promise.resolve("stopped") : new Promise((resolve) => s.addEventListener("abort", () => resolve("stopped"), { once: true })));
    /**
     * What wakes an agent whose turn ended while Filament's sub-agents still owe it (AC6-4): what it has not heard — its
     * sub-agents' reports, and what the developer typed meanwhile — at once
     * where any waits, else once something lands while they run. Their words never wait for the sub-agents: no tool
     * call of the agent's comes between its prompts to take them in (the owner's of 11-04). Null when nothing more is
     * owed, or the stop, the hang-up, a Force stop or the run's end ends the wait. The agent's own command is no word to it (`weigh`): it waits queued for the turn's end, as typed, as one
     * sent while the agent works does (HarnessV3-FailurePoints finding 2) — and so do words that may be one, sent
     * before the agent said its commands.
     * @param {import("./agent-inbox.js").AgentTurn} lt
     * @returns {Promise<string | null>}
     */
    /** What Filament hands the agent, counted in the record's words: its messages. @param {readonly string[]} texts */
    const fromFilament = (texts) => (texts.length ? `${texts.length} message${texts.length === 1 ? "" : "s"} from Filament` : "");
    const wakeWith = async (lt) => {
      /**
       * A note the agent hears: words, not its own command. One with pictures goes as the next message whole: the prompt
       * it would wake the agent with takes words alone.
       * @param {import("../services/runs.js").SteerMessage} m
       */
      const heard = (m) => m.kind === "note" && !m.images?.length && weigh(m) === "words";
      // What comes for the chat's own agent while it waits on its sub-agents or its team's workers — its come-back's
      // time, a command's end, a watch's lines — wakes it there, told as a turn's start tells them; it waited for the
      // whole wait (the hunt on x50). A turn that waits on nothing ends, and the chat is woken for them (`attendShells`).
      const shellOwner = !host && memChain ? { session: memChain, agent: null } : null;
      for (let said = false; ; said = true) {
        // Its turn ended, so it works no more (HarnessV4_Envelopes_Plan EN-D13): a result that came as it wrote its last
        // reply is opened, the sealed ones ahead of it; with none they stay sealed for the reminder. Once it waited for
        // its own, what is sealed opens first, then what arrived (case 7).
        // What comes back after its compaction, where nothing took it yet, goes first where a prompt goes anyway.
        const back = backNow(steerNow, { prompt: true });
        const texts = lt.take(said ? {} : { end: true });
        const owes = lt.owes();
        // A plain chat's words wake its agent while it waits on its sub-agents, and go with the last report that wakes
        // it; with neither, its turn ends and they go as the next message.
        const notes = run.mailbox && (owes || texts.length) ? run.mailbox.read(heard) : [];
        const items = shellOwner && owes && wakeDue(shellOwner.session) ? takeShellExits(shellOwner) : [];
        if (texts.length || notes.length || items.length) {
          const guided = notes.filter((m) => m.from === WATCHER).length;
          (rec.priorChanges ||= []).push(`acp: ${agentName} woken in the same turn: ${[fromFilament(texts), notes.length > guided && `${notes.length - guided} of the developer's`, guided && `${guided} a watcher's guidance`, items.length && `${items.length} background item${items.length === 1 ? "" : "s"} (a come-back, a command's end, a watch's lines)`].filter(Boolean).join(" and ")}`);
          wakeWent = back ? () => back.heard(true, texts) : null;
          // The background items ahead of the door's, as its hook tells them (`hookSaid`).
          const blocks = [...items.map(x => x.text), ...texts];
          if (host || !notes.length) return afterBack(back, [...blocks, ...notes.map(workerNote)].join("\n\n"));
          /** @type {MixedPrompt} */
          const parts = [];
          for (const text of blocks) parts.push({ by: "filament", text }, "\n\n");
          return afterBack(back, [...parts, ...heardParts(notes)]);
        }
        back?.keep();
        if (!owes) return null;
        if (!said) run.agent?.waiting(lt.why?.() || "waiting for Filament's sub-agents to report");
        const mb = run.mailbox;
        // An item for the chat's agent that wakes: heard as what waits untold for the chat changes.
        let unhear = () => {};
        const item = shellOwner
          ? new Promise((resolve) => {
              const session = shellOwner.session;
              unhear = onUntoldChange((s) => s === session && wakeDue(session) && resolve("in"));
              // One that landed since the take above: at once.
              if (wakeDue(session)) resolve("in");
            })
          : null;
        // The mailbox's wait ends on a note the agent hears, or the run's end: then none can come.
        const got = await Promise.race([lt.arrival().then(() => "in"), owes.then(() => "in"), ...(mb ? [mb.next(heard).then(() => (mb.peek(heard) ? "in" : "ended"))] : []), ...(item ? [item] : []), abortOf(stopCtl.signal), abortOf(clientAbort.signal), forcedStop]);
        unhear();
        if (got !== "in") {
          waitStopped = got === "stopped" && stopCtl.signal.aborted && !clientAbort.signal.aborted;
          return null;
        }
      }
    };
    /**
     * What the agent's turn owes before the request ends, in Filament's words to it (AC6-1, AC6-4) — a graph task's
     * sub-agent that ended without its report is asked for it, once, as the loop's is; an agent whose turn holds a
     * door is woken with what its sub-agents sent — or null: a turn that ended by itself alone owes more — one its agent
     * ended at a call kept from running as a cancel of its own (`keptEnd`) among them —, never one stopped, cut, waiting
     * for the client or whose plan was sent back.
     * @param {any} r
     * @returns {Promise<string | MixedPrompt | null>}
     */
    const owed = async (r) => {
      // Nor one that ended for a move to another engine (`movedAway`): what it owes goes on there.
      if (forced || stopCtl.signal.aborted || clientAbort.signal.aborted || movedAway || r?.clientAction || r?.planBack) return null;
      // A prompt cancelled to follow a change of the chat's model or effort (`followInTurn`) goes on at once, on it, in
      // the same session: the words say what moved (`followSwitch`). One that ended by itself first owes what any turn
      // owes, and the change goes with the next prompt it owes, if any; else the chat's next turn runs on it.
      if (switchOwed) {
        if (switchOwed.cancelled && r?.stopReason === "cancelled") return switchedInTurnLine(null, true);
        switchOwed.cancelled = false;
      }
      if (r?.stopReason !== "end_turn" && !r?.keptEnd) return null;
      // The thread already holds the report. Start one more sample without adding the report again.
      if (r.wakeOwed) return [];
      // What comes back after its compaction, where nothing took it yet, goes first with either prompt below, as with a
      // wake's: a prompt goes anyway, and the block would else wait for a turn after it — heard once that prompt reached
      // the agent (`wakeWent`).
      // An agent whose session ran no hook of Filament's as its turn would end — none given, or none that came as this one
      // ended where it may end without it (`endHookCame`, `endsUnhooked`) — hears with this prompt what its Stop hook's
      // block would have said (`EndSaid`): the person's objection that waits first (`lateStill`), as the loop's late
      // boundary says it — not while its sub-agents still owe their reports, whose wait goes first, as with its Stop hook
      // (`stopSaid`) —, then a sub-agent's commands that still run before its run waits for them.
      const prompted = !endHooked || (endMayGoUnhooked && !endHookCame);
      const late = prompted && (subShells || !doorTurn?.owes()) ? lateStill() : null;
      if (late) return endPrompt(late);
      const shells = prompted ? shellsStill("prompt") : null;
      if (shells) return endPrompt(shells);
      if (host?.task && !taskReport && !reportAsked) {
        reportAsked = true;
        (rec.priorChanges ||= []).push(`acp: asked ${agentName} for its task's report — its turn would have ended without one`);
        const back = backNow(steerNow, { prompt: true });
        wakeWent = back ? () => back.heard("report", []) : null;
        return afterBack(back, REPORT_ASK);
      }
      if (doorTurn) {
        const woken = await wakeWith(doorTurn);
        if (woken != null || forced || stopCtl.signal.aborted || clientAbort.signal.aborted) return woken;
        // Envelopes still sealed as the turn would end: said once (HarnessV4_Envelopes_Plan EN-D5), and the agent may
        // end all the same. The reminder lists them, so the block before it does not.
        const reminder = doorTurn.remind?.() ?? null;
        if (reminder) {
          const back = backNow(steerNow, { prompt: true, sealed: false });
          wakeWent = back ? () => back.heard("reminder", []) : null;
          return afterBack(back, reminder);
        }
      }
      if (!prompted) return null;
      // Then what it made that only its own app opens, its tasks left running with nothing at work on them, and the
      // person's turn-end hooks, as its Stop hook's block would say them once its sub-agents owed nothing more.
      const said = madeStill("prompt") || idleStill("prompt") || (await endHooksSay("prompt"));
      return said && !forced && !stopCtl.signal.aborted && !clientAbort.signal.aborted ? endPrompt(said) : null;
    };
    /**
     * The prompt that keeps the agent's turn going with what its Stop hook's block would have said (`owed`), what comes
     * back after its compaction ahead of it where nothing took that yet: each heard once the prompt reached the agent.
     * @param {EndSaid} said @returns {string | MixedPrompt}
     */
    const endPrompt = (said) => {
      const back = backNow(null, { prompt: true });
      wakeWent = () => {
        back?.heard("end", []);
        said.heard();
      };
      return afterBack(back, said.authors || said.text);
    };
    /**
     * The reports of Filament's sub-agents into the agent's running turn as they land (AC6-4), where the agent takes
     * Filament's words while it works — with its next hook where its session runs Filament's (k3), a sub-agent's own
     * commands' ends among them (h1) —; its wait, while one holds, answers with them instead, and while the agent compacts
     * its own context they wait for its end (TG2-D56), and go behind what comes back after it, where its next step has
     * not taken that yet (`backNow`): no words of their own for it. What it can't take goes with its next prompt.
     * @param {import("./agent-inbox.js").AgentTurn} lt @param {Promise<any>} prompt  the prompt's end
     */
    const pumpReports = async (lt, prompt) => {
      let over = false;
      const ended = prompt.then(
        () => (over = true),
        () => (over = true),
      );
      for (;;) {
        await Promise.race([lt.arrival(), ended]);
        if (over || runStatus || stopCtl.signal.aborted) return;
        const held = compacting?.ends || lt.waiting();
        if (held) {
          await Promise.race([held, ended]);
          continue;
        }
        const steer = steerNow;
        if (!steer) return;
        // Where its session takes its hooks (k3), what landed goes with its next hook — after a call of its own, or as its
        // turn would end — taken from the door as that hook goes, so a wait of its own in between answers with it
        // instead; queued as a prompt, its model would read it as the person's. Where its way in takes words only as a
        // prompt of their own, it goes with Filament's next tool answer to it the same way (`waitingOf`). While the
        // agent sits idle waiting on background tasks (`tasksWait`), no hook or tool answer is coming, so wake it directly
        // through its steer channel where one exists. Handed back where no answer reached it.
        const waits = tasksWait && directSteer(steer) ? null : waitingOf(steer);
        if (waits) {
          await new Promise((gone) => {
            /** @type {ReturnType<typeof backNow>} */
            let back = null;
            /** @type {string[]} */
            let texts = [];
            /** @type {import("../core/relay-words.js").Said} */
            let carried = { text: "", alone: [] };
            let settledHere = false;
            const finish = () => {
              if (settledHere) return;
              settledHere = true;
              onTasksWait.delete(wake);
              gone(undefined);
            };
            const wake = () => {
              if (steer !== steerNow || over || runStatus || stopCtl.signal.aborted || forced) return;
              if (waits.cancel(entry)) finish();
            };
            /** @type {import("./agent/tool-tail.js").Owed} */
            const entry = {
              text: () => {
                back = backNow(steer, { tail: true });
                texts = waits.door(lt);
                if (texts.length) return (carried = saidJoin([back?.said, ...texts]));
                back?.keep();
                back = null;
                return "";
              },
              said: (way) => {
                // Gone at the agent's next step instead (`byStep`), the words are a prompt of the run's, as a steer's.
                if (way) run.agent?.steered(carried.text, [], false, true, carried.alone);
                back?.heard(way ? true : waits.took, texts);
                (rec.priorChanges ||= []).push(`acp: ${fromFilament(texts)} went to ${agentName} ${wentHow(waits, way)}`);
                finish();
              },
              dropped: () => {
                if (texts.length) {
                  lt.unheard();
                  back?.keep();
                }
                finish();
              },
            };
            waits.owe(entry);
            if (directSteer(steer)) onTasksWait.add(wake);
            void ended.then(finish);
          });
          continue;
        }
        // The agent works: another agent's result goes in as its envelope's line (HarnessV4_Envelopes_Plan EN-D1).
        // Read before the take, with nothing awaited between: a lead's team words say what is at the door comes right
        // after them.
        const back = backNow(steer);
        const texts = lt.take({ seal: true });
        if (!texts.length) {
          back?.keep();
          continue;
        }
        const { text, alone } = saidJoin([back?.said, ...texts]);
        // Queued at the agent, the reports are read where it took them, at its echo.
        const unplaced = steer.at === "queued" ? place(text, (after) => run.agent?.steered(text, [], !!after, true, alone)) : () => true;
        // Filament's words, said as Filament's where they wait for the agent's next step (the nudge map of 11-10).
        wordsGoing++;
        const took = await steer
          .send(text, text, [], "filament")
          .catch(() => false)
          .finally(() => void wordsGoing--);
        if (!took) {
          unplaced();
          lt.unheard();
          back?.keep();
          return;
        }
        if (unplaced()) run.agent?.steered(text, [], took === "after", true, alone);
        clearBgWait();
        modelDoneRound = -1;
        saidInRound = -1;
        roundHadCall = -1;
        back?.heard(took, texts);
        const what = fromFilament(texts);
        (rec.priorChanges ||= []).push(took === "after" ? `acp: ${what} ran as ${agentName}'s next prompt: its turn had ended first` : `acp: ${what} went into ${agentName}'s running turn`);
      }
    };
    /**
     * What its agent attaches with a launch or a follow-up (attach.js), read as its own read is judged
     * (agent-permits.js): the session's read rules, and in another machine's agents' chat without Full control its folder's
     * fence while the mode asks (`readPast`). @param {string} cwd
     */
    const attachOf = (cwd) => () => {
      const reads = [...added.folders, ...worktreeReads];
      const mode = sessionMode({ config, archive: /** @type {any} */ (memory).archive || null, chain: memChain || chainRef || null, sit: mem?.sit, header: modeAsked, devices: deps.devices ?? null, device: agentDevice }).modeNow();
      return {
        judge: readJudge({ root: cwd, rules: rulesFrom(mem?.sit?.settings || null), fenced: fenced && mode !== "auto", reads, theirs: fenced }),
        redact: redactorOf(mem?.sit?.settings?.privacy?.redact),
        pictures: () => [...openingPictures(body), ...heardPictures],
        folders: [...(cwd ? [cwd] : []), ...reads],
      };
    };
    /**
     * A plain chat's turn: the loop's own door into the registry (HarnessV4_Tasks E12 step 2, E15 steps 3 and 5). What
     * Filament's sub-agents send the session's agent goes through it into the turn that runs, as it does into the
     * loop's — a report the developer sends on now (BW-8), one of a side agent they had tell it, one they had it wait
     * for, which the turn does not end before. Where the session names a model for Filament's sub-agents or someone to
     * ask (`o`), Filament's agent and wait go through it too: a launch runs under the session's permission mode as it
     * stands then, on the model the session names. Nothing of the agent's request is Filament's to fork.
     * @param {typeof launchOffer} o @param {string} chainId
     */
    const openLaunch = (o, chainId) => {
      const sa = /** @type {NonNullable<typeof registry>} */ (registry);
      const at = () => run.agent?.round() ?? 0;
      const emit = (/** @type {any} */ evt) => events.publish(topic, { round: at(), ...evt });
      // A turn the session made read-only — a /plan's (the owner's plan mode of 11-06) — launches its helpers read-only
      // too, as the loop's door does; any other follows the session's mode at each launch.
      const fixed = sessionMode({ config, archive: /** @type {any} */ (memory).archive || null, chain: chainId, sit: mem?.sit, header: modeAsked }).fixed;
      const door = sa.openTurn({ chainId, workerChoices: workerChoices && !unattended, runId: rec.id, cwd: String(cwdHint || ""), mode: fixed === "read-only" ? "read-only" : null, readsAs: metaReads, model: accountRoute?.workerModel() ?? String(body.model), thinking: null, runsNow: () => ({ model: accountRoute?.workerModel() ?? nameNow, thinking: null }), fork: null, cache: null, side, emit, round: at, owes: null, before: null, wakeEnvelopes: mem?.sit?.wakeEnvelopes, opens: opensNow, attach: attachOf(String(cwdHint || "")) });
      turnInbox = door.inbox;
      const lt = createLaunchTurn({
        registry: sa,
        door,
        chainId,
        emit,
        note: (text) => (rec.priorChanges ||= []).push(text),
        mailbox: () => run.mailbox,
        reach,
        handOver,
        wrote: (writes) => run.agent?.wrote(writes),
        signal: clientAbort.signal,
        stopSignal: stopCtl.signal,
        callOf: async (name) => (run.agent ? run.agent.callFor(name) : null),
        batchOf: async (id) => (run.agent ? run.agent.batchOf(id) : null),
        opens: () => run.facts?.opensEnvelopes === true,
        onTask: graphOn && graphs ? onTaskOnce : null,
        ownWork: graphOn && graphs ? () => graphs.ownWork(chainId, { solo: true }) : null,
      });
      const off = deps.agentTurns?.open(chainId, lt) || null;
      // What comes for the chat's agent while the turn runs (its come-back's time, a watch's lines, a check-in) waits as
      // the loop's turn has it wait (hands.js `attendShells`), and as the turn ends it wakes the chat, its door closed
      // first so the waker finds the chat free (x50: the waker took the open door for a turn that would hear it, and the
      // note waited for the person's next message).
      const leaveShells = attendShells({ session: chainId, agent: null });
      doorTurn = lt;
      shellsHere = { session: chainId, agent: null };
      doorShut = () => {
        off?.();
        // A stop of the person's, or a hang-up, ends what its workers would start anew for it (`stopped`).
        if (side && (agentFailed || !result || forced || movedAway || result.stopReason === "cancelled" || clientAbort.signal.aborted)) side.ask = null;
        lt.close({ stopped: stopCtl.signal.aborted || !!run.mailbox?.stopSignal?.aborted || clientAbort.signal.aborted });
        shellsHere = null;
        leaveShells();
      };
      if (!o) return;
      const what = [`sub-agents on the model each launch names, else this chat's and their cards', else ${agentName}'s own`, o.asks.length && `it may ask ${o.asks.map((a) => a.name).join(", ")} (subagents.ask)`].filter(Boolean).join("; ");
      (rec.priorChanges ||= []).push(`acp: Filament's agent and wait are ${agentName}'s for this turn: ${what}`);
    };
    /**
     * A sub-agent's turn (h1, the owner's of 11-08): the ends of the background commands it started go into its run as a
     * plain chat's reports go into its turn — beside its next tool call where its agent takes words while it works, else
     * as its next prompt within this request — and its run owes them: it neither ends nor sends its report while one of
     * them still runs (`owed`), for an hour of waiting at most (commands.js `COMMANDS_HELD_MS`). Once the run is over, an
     * end goes to the session's agent.
     * @param {string} chainId @param {string} id  the sub-agent
     */
    const openCommands = (chainId, id) => {
      const at = () => run.agent?.round() ?? 0;
      const lt = attendCommands({ session: chainId, agent: `subagent:${id}` }, { emit: (evt) => events.publish(topic, { round: at(), ...evt }), note: (text) => (rec.priorChanges ||= []).push(text) });
      subShells = () => runningShellsOf(chainId).filter((s) => s.agent === `subagent:${id}`);
      doorTurn = lt;
      doorShut = () => lt.close();
    };
    /** The agent's closing words so far. */
    const closingWords = () => (run.agent?.archive().final || []).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => String(b.text || "")).join("\n").trim();
    /**
     * A sub-agent's conversation as the registry keeps it (HarnessV4_Tasks B2), in the shape the loop's host keeps its
     * own: what it was sent, its work as the agent gave it — each call and its result — and its closing words. A
     * follow-up whose agent session is gone reads it, and a task's next worker is briefed with its calls.
     * @param {string} report  its closing words
     */
    const hostConvo = (report) => [...(Array.isArray(body.messages) ? body.messages : []), ...(run.agent?.archive().work || []), ...(report ? [{ role: "assistant", content: [{ type: "text", text: report }] }] : [])];
    /** What a conversation weighs by Filament's estimate, as an agent reading it holds it. @param {any[]} messages */
    const weighed = (messages) => estimateBodyTokens({ messages }, "conversation");
    /** The agent's own prompt and tools, which its every session holds beside what it was sent, where a start of it measured them (token-calib.js `agentOwn`); 0 where none did. */
    const agentShare = () => Number(agentOwn(upstream.id, cwdHint, windowName)?.own) || 0;
    /**
     * What the agent's context holds as a sub-agent's run ends (subagents.js `AgentHeld`): what its next message is
     * weighed against its line by (`exchangesGiveWay`). The agent's own count where it said one (`said`: its context's
     * fill as its `usage_update` says it, Codex's thread's, Cursor's meter); else its newest model call's prompt and the
     * words it closed with, where it counts its calls one by one; else Filament's estimate — on the session it went on
     * in, what that held as the exchange before ended and what this one added to it (its message, its work, its closing
     * words); on a fresh one, or with no figure before, all it was sent and did (`hostConvo`: after a give-way, from the
     * seed it began with), with the agent's own prompt and tools where known. Never a turn's usage, which counts the
     * context once for each of its calls. Null where the prompt never reached the agent and nothing gave way: its
     * session holds what it held, which the exchange before says.
     * @param {{ used?: number, size?: number, estimated?: boolean } | null | undefined} said @param {string} report
     * @returns {import("./agent/subagents.js").AgentHeld | null}
     */
    const heldNow = (said, report) => {
      const named = Number(said?.size) > 0 ? Number(said?.size) : null;
      if (Number(said?.used) > 0) return { tokens: Number(said?.used), window: named, ...(said?.estimated ? { estimated: /** @type {const} */ (true) } : {}) };
      if (!promptSent && !gaveWay) return null;
      const call = promptSent ? run.agent?.lastModelCall() : null;
      if (call) return { tokens: call.input + call.cacheRead + call.cacheWrite + estimateTokens(report), window: named, estimated: true };
      const all = hostConvo(report);
      const before = gaveWay ? null : host?.held || null;
      const sent = Array.isArray(body.messages) ? body.messages.length : 0;
      if (before) return { tokens: before.tokens + weighed(all.slice(Math.max(0, sent - 1))), window: before.window, estimated: true };
      return { tokens: weighed(all) + agentShare(), window: named, estimated: true };
    };
    /** One of the run's events, as its agent's are said: on its run, and to the registry. @param {any} e */
    const tellRun = (e) => {
      events.publish(topic, e);
      if (host) registry?.relay(host.id, e);
    };
    /** What a sub-agent's run last said of its window and its line (`sideSaid`). */
    let sideTold = "";
    /**
     * A sub-agent's run says the window Filament knows for its model and where its agent makes room by itself in the
     * middle of its work — the point its session took (`facts.point`: Claude Code's auto-compact window, Codex's
     * auto-compact limit, each handed the side agent's line) — as its session comes up, once, and again only where
     * either moved: what its card's gauge weighs its agent's count against (the owner's of 11-12: "it's token count as
     * well and also at what percentage the compaction will start out of it's context window"; subagents.js `relay`),
     * and its Run pane's line. An agent that takes no line makes room at a point of its own, which nothing says: no line
     * is said for it, and Filament's own check of the line stands between its exchanges (`exchangesGiveWay`). Nothing
     * is said where nobody knows the window and no line was taken: the window its agent names rides its counts (`held`).
     * @param {any} facts  its session's facts
     */
    const sideSaid = (facts) => {
      if (!host) return;
      const at = Number(facts?.point?.at) > 0 ? Number(facts.point.at) : null;
      if (!sideWindow && !at) return;
      const key = `${sideWindow}/${at}`;
      if (key === sideTold) return;
      sideTold = key;
      tellRun({ type: "window", window: sideWindow, source: sideKnown?.source ?? null, usable: at });
    };
    /**
     * A side agent's follow-up past its line, on a coding agent with no compaction of its own — Cursor's SDK, an ACP
     * agent other than Claude's adapter; Claude Code's `/compact` and Codex's `thread/compact/start` (`reportsCompaction`)
     * stay theirs, as each is handed the side agent's line and makes room by itself — has its earlier exchanges give
     * way before its prompt goes, as the loop's do at its first round (turn.js `exchangesGiveWay`). Past its line: what
     * the agent's context held as the newest exchange that says it ended (`host.held`; with none, Filament's copy of
     * what it was sent, weighed), and the follow-up's own message on top, at or past the side agent's line of the window
     * it named, else of Filament's for its model, else of the window assumed where nobody knows one (`sideLineOf`,
     * `ASSUMED_WINDOW`). Its run starts as it begins, and says it makes room while the summary is written. The agent
     * writes the summary first, in its session, asked as a session's Self is (`FORK_SUMMARY_INSTRUCTION`), what it
     * spent kept as the Self's is (an op) and counted in the exchange's spend; where it writes none, its own model
     * summarizes Filament's copy of the conversation in a session of its own, as the loop's transcript path does
     * (compactor.js `transcriptSummary`). Its session is then let go of, and a fresh one takes the follow-up up: its
     * first prompt one user message — the standing notes its first message carried (`host.notes`: memory's brief, its
     * work's notes, its grants), the summary (`summaryLead`), then the follow-up's own words — so nothing of any system
     * prompt moves, and the conversation the registry keeps starts from it (`hostConvo`, `gaveWay.start`). → the body
     * its prompt goes with; null where nothing gives way — a stop while the summary was written included, the prompt
     * going with the stop — and the follow-up goes on in its session as it stands.
     * @param {AbortSignal} signal
     */
    const exchangesGiveWay = async (signal) => {
      const n = host?.brief.exchange || 0;
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const ask = messages.at(-1);
      if (!host || !conversationId || n < 1 || messages.length < 2 || ask?.role !== "user" || deps.agentProfile?.(upstream.id)?.reportsCompaction) return null;
      const held = host.held || { tokens: weighed(messages.slice(0, -1)) + agentShare(), window: null, estimated: true };
      const coming = weighed([ask]);
      const known = Number(held.window) || sideWindow || 0;
      const line = sideLineOf(known || ASSUMED_WINDOW, host.lineMost);
      if (held.tokens + coming < line) return null;
      const where = { upstream, cwdHint, conversationId };
      const of = { round: 0, earlier: true, exchanges: true, fresh: true };
      const them = n === 1 ? "its earlier exchange" : `its ${n} earlier exchanges`;
      const holds = host.held ? `${agentName}'s context held ${held.estimated ? "≈" : ""}${held.tokens.toLocaleString()} tokens as its last exchange ended` : `Filament's copy of ${agentName}'s conversation weighs ≈${held.tokens.toLocaleString()} tokens, as no exchange said what its context holds`;
      const past = `${holds} and the message ≈${coming.toLocaleString()}, past its ${line.toLocaleString()}-token line as a side agent${known ? "" : ` (of the ${ASSUMED_WINDOW.toLocaleString()}-token window assumed, as nobody knows its own)`}`;
      await openRun({ sessionId: null, cwd: cwdHint || null, rawMessages: deps.agentProfile?.(upstream.id)?.rawMessages === true, callsUnnamed: deps.agentProfile?.(upstream.id)?.rawMessages === false });
      tellRun({ type: "compacting", ...of });
      let text = "";
      let how = "";
      /** Whether the summary is the one the agent wrote in its session. */
      let own = false;
      /** @type {string[]} */
      const why = [];
      const can = bridge.summarizes?.(where) || null;
      const model = String(body.model || "");
      const t = await summarizeExchanges(memory, config(), mem?.sit?.settings, {
        gone: messages.slice(0, -1), model, window: known || ASSUMED_WINDOW, ceiling: outputCeiling(config(), model),
        grow: true, inTurn: true, chainId: chainRef || null, signal,
      }, async () => {
        if (!can || !bridge.summarize) {
          why.push(`${agentName} holds no session of it to write the summary in`);
          return null;
        }
        try {
          const r = await bridge.summarize({ ...where, instruction: FORK_SUMMARY_INSTRUCTION, signal });
          summarySpent = r.usage;
          const summary = summaryOfReply(r.text);
          own = !!summary;
          if (own) return { text: summary, from: `reading its own session${can === "fork" ? ", in a fork of it" : ""}` };
          why.push(`${agentName} wrote no summary in its session`);
        } catch (/** @type {any} */ e) {
          if (e instanceof SummaryRefusal) {
            summarySpent = e.refusal.usage ?? null;
            throw e;
          }
          why.push(`${agentName} could not write it in its session: ${String(e?.message || e).slice(0, 200)}`);
          if (!signal.aborted) log("warn", `${rec.id} a side agent's own summary of its earlier exchanges failed (${e?.message || e}); its model summarizes their transcript instead`);
        }
        return null;
      }).catch(e => {
        if (!(e instanceof SummaryRefusal)) throw e;
        return { error: e.message, refusal: e.refusal };
      });
      if (signal.aborted) return null;
      if ("error" in t) why.push(t.error);
      else {
        text = t.text;
        how = own || t.refusal ? t.from : `${t.from}, in a session of its own (${why.join("; ")})`;
      }
      const declined = t.refusal ? { refusal: t.refusal, ...(t.model ? { by: t.model } : {}) } : {};
      if (!text) {
        tellRun({ type: "compaction", ...of, ...declined, result: "none", error: why.join("; ") });
        (rec.priorChanges ||= []).push(`acp: ${past}, and ${them} could not give way (${why.join("; ")}): the message goes on in its session as it stands`);
        return null;
      }
      bridge.forgetByRequest({ upstream, format, body, cwdHint, conversationId });
      const words = (Array.isArray(ask.content) ? ask.content : [{ type: "text", text: String(ask.content ?? "") }]).filter((/** @type {any} */ b) => b?.type !== "tool_result");
      const notes = (host.notes || []).map((t) => ({ type: "text", text: t }));
      const start = [{ role: "user", content: [...notes, { type: "text", text: summaryLead(1, n, text) }, ...words] }];
      gaveWay = { start };
      const summary = estimateTokens(text);
      // What the agent spent writing it in its session, as the session's own Self keeps it (compactor.js `run`): an
      // op's detail keeps flat figures only.
      const u = own ? summarySpent : null;
      if (u)
        deps.ops?.record("compaction", `sub-agent ${host.id}: ${them} summarized by ${agentName}, itself, in its own session`, {
          sub: "subagent",
          detail: { chainId: chainRef || null, agentId: host.id, exchanges: n, chars: text.length, model: String(body.model || ""), how: can === "fork" ? "agent-fork" : "agent", inputTokens: u.input, outputTokens: u.output, cacheReadTokens: u.cacheRead, cacheWriteTokens: u.cacheWrite },
          ref: { requestId: rec.id },
        });
      tellRun({ type: "compaction", ...of, ...declined, fromTurn: 1, toTurn: n, method: "summary", tokensBefore: held.tokens, summary });
      const cost = u ? `; writing it read ${(u.input + u.cacheRead + u.cacheWrite).toLocaleString()} tokens and wrote ${u.output.toLocaleString()}` : "";
      (rec.priorChanges ||= []).push(`acp: ${past}: ${them} summarized by ${t.refusal ? t.model : agentName + ", itself"}, ${how} (≈${summary.toLocaleString()} tokens${cost}), and its session let go of — a fresh one takes the message up from that summary${notes.length ? ", after the notes its first message carried" : ""}`);
      return { ...body, messages: start };
    };
    /**
     * What a sub-agent's run spent beyond its turn: the summary its agent wrote in its session, or tried to, as its
     * earlier exchanges were to give way (`summarySpent`) — its tokens as the agent counted them, and their price as a
     * turn's are priced. Nothing where it was asked for none.
     * @param {any} account  the agent's word on who it ran as, the turn's
     */
    const summarySpend = (account) => {
      const u = summarySpent;
      if (!u) return { tokensIn: 0, tokensOut: 0, usd: 0 };
      return { tokensIn: u.input + u.cacheRead + u.cacheWrite, tokensOut: u.output, usd: spendOf({ usage: u, costUnseen: true, account }).cost ?? 0 };
    };
    /**
     * What the forks that weighed the person's notes aside spent (k16): their tokens as the agent counted them, priced as
     * the turn's are, and the record's line of it — how much of what they read came from the cache, so a fork that missed
     * it shows. @param {any} account  the agent's word on who it ran as, the turn's
     */
    const weighedSpend = (account) => {
      let tokensIn = 0;
      let cached = 0;
      let tokensOut = 0;
      let usd = 0;
      for (const u of weighUsage) {
        tokensIn += u.input + u.cacheRead + u.cacheWrite;
        cached += u.cacheRead;
        tokensOut += u.output;
        usd += spendOf({ usage: u, costUnseen: true, account }).cost ?? 0;
      }
      const n = weighUsage.length;
      const said = n ? `acp: ${n === 1 ? "a fork" : `${n} forks`} of ${agentName}'s session weighed the person's notes aside: ${tokensIn.toLocaleString()} tokens in, ${cached.toLocaleString()} of them read from the cache, ${tokensOut.toLocaleString()} out` : null;
      return { n, said, usd };
    };
    /** The seed a give-way began the conversation from (`gaveWay.start`), for the registry: nothing where none did. */
    const seedFinish = () => (gaveWay ? { start: gaveWay.start } : {});
    /** The agent's turn, or a Force stop's end of it: the turn's work as far as it went (the loop's F2 item 13). */
    const orForced = async (/** @type {Promise<any>} */ pending) => {
      // The bridge lets go of the agent on the same force, and its turn then fails as let go: that is the force's end.
      const r = await Promise.race([pending.catch((e) => (forceCtl.signal.aborted ? forcedStop : Promise.reject(e))), forcedStop]);
      if (r !== "forced") return r;
      forced = true;
      return {
        notes: [`acp: the developer force-stopped the turn; Filament did not wait for ${agentName} to end it`],
        stopReason: "cancelled",
        sessionId: runSession.sessionId,
        cwd: runSession.cwd,
        reused: true,
        seeded: false,
      };
    };

    // Input token count, always Filament's own local estimate — no provider is ever contacted for a count: the
    // conversation leaving for a third party only to be counted would be an exfiltration trap. The plain
    // class-weighted one: an agent's upstream is never calibrated, and one that states no usage names no model to
    // borrow a factor from (services/token-calib.js). Its how-string prints only for an agent that states no usage — a
    // reporting agent's how is nulled below, its count is its own.
    const estMode = acp.inputTokenEstimate || "conversation";
    const countPromise = Promise.resolve({
            n: estimateBodyTokens(body, estMode),
            how: estMode === "none" ? null : `estimated from the ${estMode} (the local class-weighted estimate; this agent reports no usage)`,
          });
    // Chat commands answered by Filament itself (commands/acp.js): /sessions, /resume <id>, /new, /status and the rest.
    const lastUserText = (
      flattenMessages(format, body)
        .filter((m) => m.role === "user")
        .at(-1)?.text || ""
    ).trim();
    // They are a harness session's alone: an outside client's `/status` or `/sessions` goes to its agent as typed. A
    // turn of the agent's own is no client's request: never a command, housekeeping, or a word to the agent; nor is a
    // sub-agent's brief, whatever it opens with.
    const cmd = !session || toolResults.length || ownCycle || host || ownCall ? null : parseAgentCommand(lastUserText);
    /** @type {string | null} */
    let localReply = null;
    /** @type {string | null} */
    let localNote = null;
    // Tool results for a turn Filament no longer has (it restarted, or waited too long for the client): say so, in words.
    if (toolResults.length && !liveTurn) {
      localReply = `_filament: the ${agentName} turn that asked for this has already ended (Filament restarted, or the answer came after ${acp.clientWaitMinutes || 60} minutes). Nothing was lost on disk; send your next message to continue in the same session._`;
      localNote = `acp: ${toolResults.length} tool result(s) arrived for a turn Filament no longer has (${toolResults.map((r) => r.id.slice(-6)).join(", ")}); answered in words`;
    }
    // Housekeeping requests (a client asking its model for a session title) must not become agent tasks: answered here,
    // or handed to a cheap API model through Filament's own front door when acp.housekeepingModel names one.
    const hk = acp.housekeeping === "agent" || toolResults.length || ownCycle || host || ownCall ? null : detectHousekeeping(format, body);
    if (
      hk &&
      acp.housekeeping === "model" &&
      acp.housekeepingModel &&
      !inboundHeaders["x-filament-housekeeping"]
    ) {
      const target = acp.housekeepingModel;
      try {
        const r = await loopbackPost(
          `${selfBase()}${format === "anthropic" ? "/v1/messages" : "/v1/chat/completions"}`,
          {
            headers: {
              "content-type": "application/json",
              ...houseAuth(),
              "user-agent": "filament-housekeeping/0.1",
              "x-filament-housekeeping": "1",
            },
            body: JSON.stringify({ ...body, model: target }),
            signal: clientAbort.signal,
          },
        );
        rec.changes.push(
          `acp: ${hk.kind} request from the client (housekeeping, not a conversation) sent to ${target} instead of ${agentName}`,
        );
        Object.assign(rec, { upstreamModel: target, url: `Filament://housekeeping/${target}` });
        res.writeHead(r.status, {
          "content-type": r.headers.get("content-type") || "application/json",
          ...wire.extra,
        });
        if (r.body) for await (const chunk of /** @type {any} */ (r.body)) res.write(chunk);
        res.end();
        finish(
          rec,
          {
            status: r.ok ? "ok" : "error",
            httpStatus: r.status,
            local: true,
            error: r.ok ? undefined : `housekeeping model ${target} answered HTTP ${r.status}`,
            tokens: { ...rec.tokens, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, thinking: 0 },
            estimatedTokens: false,
            cost: 0,
          },
        );
        return;
      } catch (/** @type {any} */ e) {
        rec.changes.push(
          `acp: housekeeping model ${target} could not be reached (${e.message}); answered locally instead`,
        );
      }
    }
    if (hk && hk.kind === "title") {
      localReply = makeTitle(hk.source, { json: hk.wantsJson });
      localNote = `acp: session-title request from the client answered by Filament (${JSON.parse(makeTitle(hk.source)).title}); agent not called`;
    } else if (hk) {
      localReply = makeSummary(format, body);
      localNote = `acp: ${hk.kind} request from the client (housekeeping) answered by Filament with a trimmed transcript; set acp.housekeepingModel for a written summary. It never reaches ${agentName}: a housekeeping request waiting behind a live agent turn would deadlock the chat`;
    }
    // A folder outside the roots (`fence` above), or one that is gone — a worktree removed, which its chat still names:
    // nothing of the agent's starts there, a command's neither, never in the folder the agent would fall back on (the
    // home folder, `determineCwd`). The tool results its running turn waits for go on: that turn began where it works.
    const refusedFolder = (fence?.why === "outside" || fence?.why === "missing") && !continuing ? folderRefusalOf(config(), String(cwdHint), fence) : null;
    if (refusedFolder && !localReply) {
      localReply = refusedFolder.text;
      localNote = `acp: refused — ${refusedFolder.note}; ${agentName} was not called`;
    }
    // Their chat without Full control works only where their fence lets a chat start (deps.js `agentsFolder`), judged at
    // each turn: one started under Full control in a folder the fence refuses works there no more once it is off.
    const fencedOut = fenced && !ownCall && !continuing && cwdHint ? (deps.agentsFolder?.(String(cwdHint), agentDevice) ?? null) : null;
    if (fencedOut && !localReply) {
      localReply = fencedFolderWords(fencedOut);
      localNote = `acp: refused — another machine's agents' chat, fenced, in a folder their fence refuses; ${agentName} was not called`;
    }
    // any other /command, an outside client's every one: passed to the agent; note whether the agent has published it
    if (!cmd && !ownCycle)
      noteForeignCommand({
        rec,
        bridge,
        upstream,
        format,
        body,
        inboundHeaders,
        conversationId,
        lastUserText,
        outside: !session && !host && !ownCall,
      });
    if (remoteWorker && cmd?.[1].toLowerCase() === "resume" && !refusedFolder) {
      localReply = "A worker keeps its own session. Open a separate chat to resume another session.";
    } else if (cmd && !refusedFolder) {
      const answer = await answerAgentCommand(deps, {
        cmd,
        rec,
        bridge,
        upstream,
        acp,
        format,
        body,
        inboundHeaders,
        route,
        modelId,
        agentName,
        conversationId,
        chain: chainRef,
        res,
        onEvent,
      });
      if (answer.error) {
        // the agent could not even be started or asked: close the record like any other failure, or it stays "pending" forever
        log("warn", `${rec.id} /resume failed: ${answer.error}`);
        sendJson(
          res,
          502,
          errorBody(format, 502, `Could not attach to session \`${cmd[2]}\`: ${answer.error}`),
          wire.extra,
        );
        finish(
          rec,
          { status: "error", httpStatus: 502, error: `/resume failed: ${answer.error}` },
        );
        return;
      }
      localReply = answer.reply;
      if (answer.note) localNote = answer.note;
      if (answer.intro) onEvent({ type: "text", text: answer.intro });
      if (answer.body) body = answer.body;
    }
    // The person's session-start and prompt-submit hooks (k8: SS-24, TS-03), as the loop's turn runs them before its
    // model reads the message (turn.js): for a chat's own turn of its agent, whichever agent it is — never a sub-agent's,
    // a run of its own, or one that goes on with a client's results. A block refuses the turn in the hook's words, the
    // agent not called; a session-start blocked or failed leaves the next turn to run them again. What the plugins'
    // session-start hooks said stands for the chat from here (`hooksSaid`, kept on its chain as the loop keeps it); what
    // the prompt-submit hooks said goes in the turn's first prompt after the person's words, in that prompt alone.
    if (!localReply && personHooks && chatTurn && !host && !continuing && !ownCycle && memChain) {
      const doc = mem?.sit?.settings;
      const turnN = Number(mem?.prep?.turnN) || 0;
      const kept = memory.archive?.metaOf?.(memChain, ["hooksStarted"]) || {};
      if (turnN === 1 || (turnN && !kept.hooksStarted && hooksFor(doc, "session-start").length)) {
        const started = await personHooks.sessionStart();
        heardHooks(started, false);
        const block = started.find((o) => o.verdict === "block");
        if (block) {
          localReply = hookRefusal(block);
          localNote = `acp: refused — a session-start hook blocked the session; ${agentName} was not called`;
        } else if (started.length) {
          const meta = startedMeta(started);
          memory.archive?.mergeMeta?.(memChain, meta);
          const said = startSaidOf(doc, meta.hooksSaid);
          if (said && !context.standing.some((b) => b.id === HOOKS_SAID_BLOCK)) {
            const stands = hooksSaidBlock(said);
            if (firstContext) firstContext = { ...firstContext, standing: [...firstContext.standing, stands] };
            laterContext = { ...laterContext, standing: [...laterContext.standing, stands] };
          }
        }
      }
      if (!localReply) {
        const heard = await personHooks.promptSubmit(lastUserText);
        heardHooks(heard, false);
        const block = heard.find((o) => o.verdict === "block");
        if (block) {
          localReply = hookRefusal(block);
          localNote = `acp: refused — a prompt-submit hook refused the message; ${agentName} was not called`;
        } else {
          const said = hookContext(heard);
          const told = said ? { id: PROMPT_HOOKS_BLOCK, text: said } : null;
          if (told && firstContext) firstContext = { ...firstContext, prompt: [...firstContext.prompt, told], ...(firstContext.seeded ? { seeded: [...firstContext.seeded, told] } : {}) };
        }
      }
    }
    /** @type {any} */
    let result;
    /** The facts of each of the turn's prompts its agent answered, as their bridge handed them back. @type {any[]} */
    const answered = [];
    /** Whether the agent's turn failed: what it carried may never have reached the agent. */
    let agentFailed = false;
    // The person's message goes to the agent now — no command Filament answered above, nor a client's results handed
    // back: a chat's name may be read from it (memory's `messageSent`, app/chat-namer.js).
    if (!localReply && !continuing && mem?.prep?.chain && mem.prep.turn) /** @type {any} */ (memory).messageSent?.(String(mem.prep.chain), Number(mem.prep.turn));
    if (localReply) {
      // No agent runs, so no answer of Filament's goes to it: what this turn would work out as one goes lets go now, as
      // the run's end lets go of it (a sub-agent's own tail would stay with nothing to take it).
      if (tailAt) deps.toolTails?.prepare(tailAt, null, tailReady);
      onEvent({ type: "text", own: true, text: localReply });
      result = {
        notes: [
          localNote ||
            `acp: chat command ${/** @type {RegExpExecArray} */ (cmd)[0].trim()} answered by Filament, agent not called`,
        ],
        stopReason: "end_turn",
        sessionId: null,
        cwd: null,
        reused: false,
        seeded: false,
      };
    } else
      try {
        // A change that waits long in this turn with nothing said of it is weighed from its start (`stepWords`). The
        // turn's record begins here, where its end below lets go of it (`over`) by every road out: a message Filament
        // answers itself asks the agent nothing, and has none.
        if (openFor && memChain) openFor.begin(memChain, { sealed: !ownCycle && !continuing });
        if (worktreesListed) worktreeReads = await worktreesListed;
        if (continuing) {
          // The client ran the tool Filament asked for; hand the results to the waiting agent and stream the rest of its turn here.
          (rec.priorChanges ||= []).push(
            `acp: continued the agent's turn with the client's result(s) for ${toolResults.map((r) => r.id.slice(-6)).join(", ")}`,
          );
          // An agent that sends no raw messages (Codex's) names no message of its calls: its hooks wait for none (`messageOf`).
          void openRun({ sessionId: liveTurn.sessionId, cwd: liveTurn.conv?.cwd || null, rawMessages: !!liveTurn.rawMessages, callsUnnamed: !liveTurn.rawMessages }, () => liveTurn.cancel?.());
          const r = await orForced(bridge.resume({ turn: liveTurn, results: toolResults, onEvent: take, signal: clientAbort.signal }));
          for (const a of r.settled || [])
            rec.priorChanges.push(`acp: client ran ${a.name} for the agent (${a.kind})`);
          result = forced ? r : r.res;
        } else {
          if (liveTurn && !liveTurn.done) {
            const it = await bridge.interrupt(liveTurn, "the user sent a new message");
            (rec.priorChanges ||= []).push(
              `acp: the previous turn was still waiting for the client (${it.cancelledActions} action(s)); it was cancelled because a new message arrived`,
            );
          }
          // The previous turn's buffered output is the AGENT's own words, so it is always delivered; only Filament's
          // prose label around it is gated. The rule that follows is structure, not commentary — it is what a chat
          // client renders as a divider and models do not imitate it — but it is emitted only when the drain actually
          // produced something visible. A buffer holding nothing but invisible events (notes, usage, config) would
          // otherwise leave a stray divider hanging in the reply with nothing above it.
          if (liveTurn && liveTurn.buffer.length) {
            if (sayMeta)
              onEvent({
                type: "text",
                own: true,
                text: `_filament: from ${agentName}'s previous turn, while it waited for the client:_\n`,
              });
            // Measured across text AND thoughts: a buffered thought is still buffered (not yet in col.text) at this
            // point, and a `hide` thought will never become visible, so both cases are counted correctly.
            const visible = () => col.text.length + (thoughtsMode === "hide" ? 0 : col.thought.length);
            const hadVisible = visible();
            const n = bridge.drain(liveTurn, onEvent);
            (rec.priorChanges ||= []).push(
              `acp: ${n} buffered event(s) from the previous turn delivered first${sayMeta ? "" : " (unlabelled in the reply, separated by a rule — acp.hints adds the label)"}`,
            );
            if (visible() !== hadVisible) onEvent({ type: "text", own: true, text: "\n---\n" });
          }
          // A move the person said step to cancels the agent's turn as a stop does (`moveCtl`), and is none.
          const signal = AbortSignal.any([clientAbort.signal, stopCtl.signal, moveCtl.signal]);
          const prompted = {
            upstream,
            modelId,
            format,
            body,
            cwdHint,
            headers: agentHeaders,
            onEvent: take,
            signal,
            force: forceCtl.signal,
            mode: modeOverride,
            conversationId,
            sessionPurpose,
            codexSpeed: harnessChat && takesCodexSpeed(upstream) ? host?.codexSpeed ?? peerSpeed?.choice ?? mem?.sit?.settings?.model?.codexSpeed : undefined,
            codexSpeedInherited: host?.codexSpeedInherited ?? peerSpeed?.inherited ?? false,
            effort: acp.effortTemplate ? null : effort,
            resumeSessionId,
            clientTools,
            mcpBase: selfBase(),
            // A sub-agent's run is judged by its session's switch under its own mode, its permission questions the
            // developer's on its lead's timeline (AC6-1); a team's lead's under the chat's switch (decision 9).
            // The words of a no to a worker's call — the developer's or its lead's — go into its run as a note: its
            // agent hears only a reject (HarnessV3-TaskGraph-v2 TG2-D41). Every other turn of a harness chat, its
            // page's or not, answers to the chat's switch, its questions waiting on its run as the page's do; one sent
            // unattended has nobody to ask (HarnessV4_Overnight_Plan OV-D32 to OV-D34).
            asks,
            asker: harness ? askPage : host && registry ? workerAsker(registry, host, runs ? (text, from) => runs.steer(rec.id, { kind: "note", text, from }) : null) : chatTurn ? (unattended ? askNobody : askPage) : null,
            permits: chatTurn || host ? sessionPermits() : ownCall ? READS_ONLY(launchEnv) : null,
            // A call of Filament's own answers in its words: no prompt carries it on past a call it was kept from.
            carriesOn: !ownCall,
            // The harness chat the turn runs in: the agent's own turns show there (AC3-9).
            chain: chatTurn ? chainRef : null,
            toolsAt,
            reseed,
            toolsStale,
            // A window the agent names as it refuses a prompt for size is its model's from now on, as one named at a
            // turn's end is (HarnessV4_Tasks C33).
            windowSaid: (/** @type {number} */ tokens) => deps.noteAgentWindow?.(upstream.id, windowName, tokens),
            // The chat's line as it stands, for the chat's own turn: one moved under what its agent holds makes room at
            // the agent's next step (room-step.js). A sub-agent's line never moves, and Filament's own call has none.
            lineNow: chatTurn && !ownCall ? lineNow : null,
            // A change of the chat's model or effort, followed at the agent's next step where its bridge does so itself (the
            // steer's `follows` "step", room-step.js); a call of Filament's own runs on what it was asked on.
            follow: ownCall ? null : followHook,
            ...(accountRoute ? { beforePrompt: accountRoute.beforePrompt, refreshAccount: accountRoute.refreshAccount } : host?.reservation ? { beforePrompt: host.reservation.verify } : {}),
          };
          // One prompt of the turn's to the agent: a lead's workers' reports go into it as they land (AC6-4). Once it
          // has ended there is no way into it: what comes meanwhile waits for the next one. `ownTurns`: a later one's
          // count of the turn's own user turns before its words (`ownTurnsOf`), which the session holds.
          const prompt = (/** @type {any} */ b, ownTurns = 0, /** @type {{pictures:boolean} | undefined} */ reserved = undefined, /** @type {import("../adapters/agents/context.js").AgentContext["authored"]} */ follow = undefined) => {
            if (side) side.ask = null;
            // The first carries memory's blocks for the person's words and the list of the envelopes still sealed; the rest
            // go without (EN-D6).
            // A sub-agent's turn, which no chat shows a cycle of its agent's own, waits for the background tasks its agent
            // left running and reads its answer to their end (the owner's D3 of 11-09), as long as its run waits for its
            // background commands: one bound for the run, from its first wait, whichever prompt waits.
            const tasksHeldMs = !host ? 0 : tasksUntil == null ? COMMANDS_HELD_MS : Math.max(0, tasksUntil - Date.now());
            // Its own cancel, for a change of the chat's model or effort the turn follows from its next prompt
            // (`followInTurn`); the model and effort it names, as the turn runs on them now (`takeSwitch`).
            const step = new AbortController();
            stepCtl = step;
            hooksDue.clear();
            // What the chat's copy says to dismiss is said only to an agent with the envelope tool (`dismissOk`).
            // A prompt that ended without failing reached the agent, whatever it said — but one a Force stop gave up on,
            // and one that failed, which leaves what it carried to be said again (`reachedNow`).
            promptSaid.text = "";
            promptSaid.worked = false;
            const sent = bodyWithDismiss(b, dismissOk);
            const authored = follow || authoredParts(sent.messages?.at(-1)?.content, !!beganBy, personBlocks);
            const p = orForced(bridge.run({ ...prompted, modelId, effort: effortSent, reserved, signal: AbortSignal.any([signal, step.signal]), tasksHeldMs, context: { ...(firstContext || laterContext), authored, ...(firstContext && switching?.agentPrompt && { agentPrompt: switching.agentPrompt, personBlocks }) }, body: sent, ...(ownTurns ? { ownTurns } : {}) })).then(
              (r) => {
                // Its one reply the agent's notice that its account's limit stops it, its prompt ended well with no call
                // made (agy 1.5's "⚠ Individual quota reached. … Resets in 86h36m34s.", the owner's of 12-09): the
                // prompt failed, as the error agy says the same words in fails it, and what it carried is said again.
                const notice = forced || promptSaid.worked || r?.tools?.length || r?.stopReason !== "end_turn" ? null : limitNotice(promptSaid.text);
                if (notice) {
                  reaching = false;
                  throw notice;
                }
                if (r?.stopReason === "cancelled") promptNotes = null;
                if (!forced) reachedNow();
                return r;
              },
              (e) => {
                reaching = false;
                throw e;
              },
            );
            firstContext = null;
            if (doorTurn) void pumpReports(doorTurn, p);
            return p.finally(() => {
              if (stepCtl === step) stepCtl = null;
              clearBgWait();
              tasksWait = false;
              steerTo(null);
              // A compaction the agent never said the end of ends with its prompt: the next one is not held for it.
              compacting?.release();
            });
          };
          // A side agent's follow-up past its line, on an agent with no compaction of its own, makes room first: a fresh
          // session takes it up from the summary (`exchangesGiveWay`).
          if (host && !ownCycle) body = (await exchangesGiveWay(signal)) || body;
          // A turn the agent began by itself holds the door too (the owner's list of 11-08: an agent woken by its own
          // background work was refused Filament's agent and wait, for want of a turn of the person's): it is a whole
          // turn of the chat — the lock, the Stop, the session's switch — and what its sub-agents send goes into it.
          if (offer && memChain) openLaunch(launchOffer, memChain);
          // A sub-agent's run hears its own background commands and stays open for them (h1).
          else if (host && memChain) openCommands(memChain, host.id);
          if (ownCycle && bridge.listen) {
            const p = orForced(
              bridge.listen({
                upstream,
                sessionId: ownCycle.sessionId,
                onEvent: take,
                signal,
                force: forceCtl.signal,
                asks,
                asker: harness ? askPage : null,
                permits: harness ? sessionPermits() : null,
                toolsAt,
                // Where the cycle sits in the chat's history: past the turns the chat had with another model since, which
                // its session still owes.
                place: ownCycle.place ?? null,
              }),
            );
            if (doorTurn) void pumpReports(doorTurn, p);
            result = await p;
          } else result = await prompt(body, 0, switching?.reserved);
          answered.push(result);
          // What the turn still owes goes to the agent as its next prompt, in the same session and run, within this
          // request (AC6-1, AC6-D4), after the turn so far; the turn is the prompts' together.
          for (let owes = ownCycle ? null : await owed(result); owes; owes = await owed(result)) {
            // The change of the chat's model or effort the turn follows from here goes with it (`followSwitch`).
            const more = followSwitch(owes);
            const { text: words, person, filament, spans, alone } = typeof more === "string"
              ? { text: more, person: [], filament: [more], spans: undefined, alone: [] }
              : mixedPrompt(more);
            const soFar = run.agent?.archive() || { work: [], final: [] };
            const held = /** @type {import("../adapters/agents/turn-bridge.js").FollowNotes | null} */ (promptNotes);
            const input = held ? carryOnPrompt([{ text: words, by: "filament" }, ...held.sent]) : words;
            const pictures = [...(result[WAKE_IMAGES] || []), ...(held?.images || [])];
            const asked = followedBody(body, soFar, input, pictures);
            run.agent?.prompted(words, spans, alone);
            const next = await prompt(asked, ownTurnsOf(format, soFar), held ? { pictures: !!held.images.length } : undefined, {
              ...(!words && !held ? { wakeOnly: true } : {}),
              filament: [...filament, ...(held?.sent || []).filter(m => m.by === "filament").map(m => m.text)].map(s => withDismiss(s, dismissOk)),
              person: [...person, ...(held?.sent || []).filter(m => m.by === "person").map(m => m.text)].join("\n\n"),
            });
            answered.push(next);
            result = joinTurns(result, next);
          }
        }
      } catch (/** @type {any} */ e) {
        agentFailed = true;
        const aborted = requestWasAborted(e, clientAbort);
        // A compaction of the agent's own that kept refilling is said in Filament's words, with the point it makes room at
        // (Claude Code's: the line it was handed, within the auto-compact windows it takes); its own under them.
        const handed = lineOf(agentHeaders);
        const { said: failed, detail } = thrashWords(e, { who: agentName, line: handed ? claudeCompactWindow(handed).at : null, window: Number(run.facts?.context?.size) || null, chat: !host }) || failureWords(e, lastStep);
        // What the agent reported the turn spent before it failed: what the prompts it answered spent (`result`, joined as
        // a finished turn's prompts are), and the failing prompt's own by its facts — a prompt that failed before its
        // session began left the last answered one's in place. A turn that failed before any began says in its failure
        // what the agent spent that it never showed (`facts`: a cycle of the agent's own whose process ended first).
        const failing = run.facts ? (answered.includes(run.facts) ? null : run.facts) : (e?.facts ?? null);
        const spentFacts = result && failing ? joinTurns(result, failing) : result || failing;
        // The model that answered what the turn got done, where it is not the turn's: its record keeps it.
        weighModel(spentFacts, { quiet: true });
        const spent = spentFacts?.usage || null;
        // Priced as a finished turn's: its run's end, its report to whoever launched it and its record say it.
        const costs = spent ? spendOf(spentFacts) : null;
        const costSaid = costWhy(spentFacts);
        log(
          aborted ? "info" : "warn",
          `${rec.id} acp ${upstream.id}: ${aborted ? "client disconnected" : e.message}`,
        );
        // Flush the buffered thought FIRST. It is real agent output and must be delivered, and flushing it also begins
        // the reply's message and opens the stream's head — which matters because the branches below key off both.
        // Because thoughts are buffered into runs, an agent that thinks and then dies may not have written a single byte
        // yet; without this the user would get a bare SSE error event instead of the sentence explaining what happened.
        flushThought();
        // A route's backup takes the turn on (`mayHandOn`), in this stream where its head is out: this reply says
        // nothing more of it. Not a turn the person stopped: no backup starts on their stop.
        // A local refusal before the first prompt may pass a new worker to its list's next row.
        // It never authorizes the route's backups or moving an existing conversation.
        const blocked = sessionPurpose === "worker" && (e?.code === "WORKER_HISTORY_BLOCKED" || (e?.code === "CODEX_SPEED_UNAVAILABLE" && e.beforePrompt === true));
        const unavailable = blocked || e?.code === "ACCOUNT_CHANGED" || e?.code === "CODEX_SPEED_UNAVAILABLE" || (ownCall && e?.code === "TEMPORARY_SESSION_UNAVAILABLE") ||
          (sessionPurpose === "worker" && e?.code === "WORKER_RESUME_FAILED");
        const handsOn = !unavailable && !aborted && !stoppedNow() && mayHandOn() &&
          (!accountRoute || (!promptReached && await accountRoute.handOn(e) && !clientAbort.signal.aborted && !stoppedNow() && mayHandOn()));
        // The harness says a failure once, in the banner it draws from the stream's error (with Retry); an outside
        // client may draw no stream error, so its reply says it.
        if (!aborted && !handsOn && wire.headersSent && !harness) ownLine(`${agentName} failed: ${failed}`);
        if (stream) await wire.flushPaced();
        // The run's end counts what the turn spent, as a finished turn's does: what the agent reported, what its team
        // spent, and what the forks that weighed the person's notes spent (k16).
        const forks = weighedSpend(spentFacts?.account ?? null);
        const turnCost = Math.round(((costs?.cost ?? 0) + launchedSpent() + forks.usd) * 1e6) / 1e6;
        // Handed on to the route's next agent, the run stays open for it (`heldEnd`); to a provider's model, it ends here,
        // its end carried in this stream ahead of that model's reply.
        const heldEnd = await endRun(aborted ? "aborted" : "failed", { error: String(failed).slice(0, 160), ...(spent ? { inputTokens: spent.input, outputTokens: spent.output } : {}), ...(turnCost ? { childCostUsd: turnCost } : {}) }, { handsOn: handsOn && nextAgent });
        // What the failure says of the agent's account (HarnessV3-TaskGraph-v2 TG2-D54), read with what its plan's
        // windows say now: a sub-agent's run carries it to its lead, and a wall holds the agent as one that cannot serve.
        const account = aborted || ownCycle || unavailable ? null : deps.agentAccount?.(upstream.id) ?? null;
        const cause = aborted || ownCycle || unavailable ? null : agentCause(e, account, modelId);
        // Where the turn failed, on the agent's word: its account, or — where its plan meters the model apart, as
        // Antigravity's groups are — the models that stop with it (still-open.js `FailedWhere`), after those of the
        // route's agents that failed before it.
        const apart = cause?.kind === "out" ? meteredWith(account, modelId) : [];
        /** @type {import("./agent/still-open.js").FailedWhere[]} */
        const failedWhere = [...failedBefore, ...(cause ? [{ kind: cause.kind, provider: upstream.id, model: nameNow || null, sent: windowName || null, ...(apart.length ? { models: apart } : {}), ...(cause.kind === "out" && saysBalanceGone(String(failed)) ? { gone: /** @type {const} */ (true) } : {}) }] : [])];
        // A sign-in the agent asks for says nobody is signed in there (app/agent-logins.js `turnSaid`); an allowance used
        // up, or a session or file it may not open, says nothing of it.
        if (!aborted && !ownCycle && saysSignedOut(e)) deps.agentSignIn?.(upstream.id, false, String(failed));
        // What the agent's context held when it was last heard from (HarnessV4_Tasks B1): its session still holds that.
        const heldAt = run.facts?.context || null;
        // A sub-agent's failed run reports what it did before it failed (HarnessV4_Tasks B2): its calls, which the
        // run's end has closed, and its last words — and, where it failed on its account, why, in one shape — and what
        // its context held, its next message's line is weighed by.
        if (host) {
          const report = closingWords();
          const counts = run.agent?.counts();
          const shaped = cause ? worded({ what: `${agentName}'s turn`, where: upstream.id, said: String(failed).slice(0, 300), code: null, status: null, tries: null, began: null, at: Date.now(), streamed: null, kept: null, next: null, cause: { kind: cause.kind, provider: upstream.id, resets: cause.resets } }) : null;
          const extra = summarySpend(spentFacts?.account);
          registry?.finish(host.id, { status: aborted ? "aborted" : "failed", error: String(failed).slice(0, 300), report, convo: hostConvo(report), rounds: counts?.rounds || 0, toolCalls: counts?.tools || 0, tokensIn: (spent ? spent.input + spent.cacheRead + spent.cacheWrite : 0) + extra.tokensIn, tokensOut: (spent?.output ?? 0) + extra.tokensOut, spentUsd: (costs?.cost ?? 0) + extra.usd, roundIds: [rec.id], taskReport, held: heldNow(heldAt, report), ...seedFinish(), ...(shaped ? { failure: shaped } : {}), ...(blocked && !aborted && !stoppedNow() && !answered.length && !acted ? { workerBlocked: true } : {}), ...answeredFinish(spentFacts) });
        }
        const kindName = dest.label;
        // The failure by its kind (HarnessV3-ACP AC0-3), on the agent's health here, once: a prompt it refused, or
        // one too long for its context, says nothing about its health and cools nothing, and the client is told
        // when sending the request again as is cannot help.
        // A turn of the agent's own never judges its health: a cycle it ran by itself is no reason to keep the
        // person's next message from it (AC3-9).
        const failure = aborted || ownCycle || unavailable ? null : classifyFailure(e);
        if (ownCycle || unavailable) rec.healthRecordedFor = upstream.id;
        if (unavailable) rec.failure = { kind: "refusal", retryable: false };
        /** @type {string[]} */
        const said = [];
        if (failure) {
          said.push(
            `acp: ${upstream.id} failed (${failure.kind}: ${failure.retryable ? "retryable" : "not retryable as sent"}${failure.cools ? "" : "; no cooldown"})`,
          );
          const h = health.recordFailure(upstream.id, { message: e.message, retryable: failure.cools });
          rec.healthRecordedFor = upstream.id;
          if (h.cooledDown) {
            said.push(
              `health: ${upstream.id} cooling down ${Math.round(h.waitMs / 1000)} s after ${h.failures} failure(s)`,
            );
            log("warn", `${upstream.id} cooling down for ${Math.round(h.waitMs / 1000)} s (${h.failures} failure(s))`);
          }
        }
        // An agent whose account cannot serve is held as such (TG2-D54): the pool skips it until its window resets, a
        // turn there succeeds, or it is fixed. Held with whom it said it runs as: only another sign-in is a fix. Where its
        // plan meters the model apart (Antigravity's groups, core/agent-limits.js `planStop`), an allowance used up holds
        // the models that stop with it alone, until their group is free again: the agent still serves its others. With
        // each group spent, the whole agent is held too, until the first of them is free.
        const stop = cause?.kind === "out" ? planStop(account, modelId) : null;
        const held = stop?.whole ? stop.models : apart;
        /** @param {import("../core/provider-cause.js").Wall} w */
        const heldSo = (w) => {
          said.push(`health: ${wallWords(w, upstream.id)}`);
          log("warn", `${rec.id} health: ${wallWords(w, upstream.id)}`);
        };
        if (cause && held.length) heldSo(health.noteWall(upstream.id, { kind: "out", said: String(failed), status: null, resets: cause.resets, as: account?.identity ?? null, models: held }));
        if (cause && isWall(cause) && !apart.length) heldSo(health.noteWall(upstream.id, { kind: cause.kind === "out" ? "out" : "account", said: String(failed), status: null, resets: stop?.whole ? account?.freeAt ?? cause.resets : cause.resets, as: account?.identity ?? null }));
        // Nothing of the agent's came in the run's end meanwhile, or its run is held open for the next agent: the backup
        // takes it on.
        if (heldEnd || (handsOn && mayHandOn() && !stoppedNow())) {
          (rec.priorChanges ||= []).push(
            ...said,
            `acp: ${upstream.id} failed before output (${failed}); trying fallback`,
          );
          rec.changes = [...rec.priorChanges];
          // What it spent before it failed, where the agent reported any: its attempt's own record, beside the request's
          // (pipeline/stages/dispatch.js), while the next candidate serves — its newest model call with it (`call`), and
          // why its cost is not the agent's own figure, where it is not (`changes`).
          const attempt = spent
            ? { upstream: upstream.id, upstreamModel: modelId, error: failed, tokens: { input: spent.input, output: spent.output, cacheRead: spent.cacheRead, cacheWrite: spent.cacheWrite, ...(spent.cacheSeen ? { cacheSeen: true } : {}) }, ...costs, acp: acpBlock({ ...factsOf(spentFacts), sessionId: run.facts?.sessionId ?? e.sessionId ?? null }), call: run.agent?.lastModelCall() || null, ...(costSaid ? { changes: [costSaid] } : {}) }
            : null;
          handedOn = true;
          // The notes a fork weighed aside go on with the run held open for the next agent, aside no more, as those
          // queued at this one do: that agent reads them (`weighAside`'s `close`). A run that ended here said them unread.
          if (heldEnd) /** @type {{ close: (why?: string) => void } | null} */ (weigher)?.close(`the turn went on to its route's next agent before its fork weighed it`);
          // Its stream, where its head is out, is the backup's now: this reply writes nothing more, and the backup's
          // carries the run's events after those it carried (`carried`).
          wire.handOver();
          /** @type {{ stop: () => void } | null} */ (carried)?.stop();
          return { failedEarly: true, error: `${kindName} "${upstream.id}" failed: ${failed}`, reason: failed, detail, carried: carriedTo, ...(heldEnd ? { run: heldEnd } : {}), ...(attempt ? { spent: attempt } : {}), ...(failedWhere.length ? { where: failedWhere } : {}) };
        }
        // No backup takes it: what reaching the agent kept while one still could is kept now, ahead of the failure — a
        // list the agent heard is heard, and the failure kept after it stands.
        for (const keep of heldKeeps.splice(0)) keep();
        // The turn failed here, no backup to serve it: its sub-agents at work may meet what it failed on — the same
        // account's limit —, and the next turn's start says where each stands (still-open.js `failed`).
        if (!aborted && !ownCycle && openFor && memChain) openFor.failed(memChain, { said: String(failed), where: failedWhere });
        (rec.changes ||= []).push(...said);
        if (costSaid) rec.changes.push(costSaid);
        if (forks.said) rec.changes.push(forks.said);
        const otherSaid = otherRecord();
        if (otherSaid) rec.changes.push(otherSaid);
        // One whose account is signed in but whose plan or credit refused it says so (`signedIn`): its banner keeps its
        // own words, not the sign-in's (the review of 11-19).
        // An overflow that says the agent's context is full (`full`): the chat's next turn lets that session go.
        if (failure) rec.failure = { kind: failure.kind, retryable: failure.retryable, ...(failure.kind === "auth" && saysPlanRefused(e) ? { signedIn: true } : {}), ...(failure.kind === "overflow" && contextFull(e) ? { full: true } : {}) };
        // What the agent's context held (`heldAt`): the record says it as a finished turn's does, and the session's line
        // is read against it.
        if (Number(heldAt?.used) > 0)
          rec.context = {
            ...(rec.context || {}),
            ...(Number(heldAt.size) > 0 ? { window: Number(heldAt.size), source: "agent" } : {}),
            usable: null,
            verdict: null,
            last: { held: Number(heldAt.used), ...(heldAt.estimated ? { estimated: true } : {}) },
          };
        // A harness chat's turn that failed after doing work stays in the history, as the loop's does (HarnessV4_Tasks
        // B1): its work as the agent gave it, every call answered (the run's end cut those still open), and why it
        // failed with its closing words, which the next turn reads as its reply (`modelTurnsOf`) and a fresh agent
        // session's seed carries. One that did nothing drops out, and Retry sends it again; a hang-up is no failure of
        // the turn. A sub-agent's conversation is the registry's.
        const limited = !aborted && chatTurn && failure?.kind === "limit";
        const paused = {
          state: "paused", from: upstream.id, at: Date.now(),
          reason: "Filament could not save a complete record of the work.",
        };
        let accountRecovery = limited && (acted || col.text) ? paused : null;
        if (!aborted && chatTurn && run.agent && mem?.prep?.turn) {
          try {
            const own = run.agent.archive();
            if (limited && own.work.length) accountRecovery = paused;
            if (own.work.length) {
              const closing = closingWords();
              if (memory.archive?.putMessages) await memory.archive.putMessages(own.work).catch(() => {});
              memory.archive?.addWork?.(mem.prep.turn, own.work);
              memory.archive?.mergeTurnMeta?.(mem.prep.turn, { failed: { at: Date.now(), cause: String(failed), ...(closing ? { text: closing } : {}) } });
              followCompaction(own, mem.prep);
            } else if (own.compacted || own.left) {
              // It did nothing but compact in its agent's session: the session left the turns before it all the same,
              // and the copy follows (the lead's X12 A3), though the turn drops out.
              followCompaction(own, mem.prep);
            }
            if (accountRecovery) {
              const interruption = stoppedNow() ? null : accountRoute?.prepareInterruption(e, () => run.agent?.recoveryWork());
              const work = interruption?.work;
              const receipt = {
                ...paused, ...(!accountRoute ? { manual: true } : {}), tools: work?.completed.length || 0,
                commands: work?.commands || 0, files: work?.files.length || 0,
                reason: work?.reason || "A limit interrupted work. Review progress before continuing.",
              };
              if (memory.archive?.mergeTurnMeta?.(mem.prep.turn, { accountRecovery: receipt })?.accountRecovery) {
                accountRecovery = receipt;
                interruption?.commit();
              }
            }
          } catch (/** @type {any} */ err) {
            log("warn", `${rec.id} the failed turn's work was not kept: ${err.message}`);
            if (accountRecovery) {
              try { memory.archive?.mergeTurnMeta?.(mem.prep.turn, { accountRecovery }); }
              catch { log("warn", `${rec.id} the interruption could not be recorded`); }
            }
          }
        }
        const status = unavailable ? 400 : 502;
        if (!wire.headersSent) {
          const body = errorBody(format, status, `${kindName} "${upstream.id}" failed: ${failed}`);
          sendJson(
            res,
            status,
            detail || accountRecovery ? { ...body, error: { ...body.error, ...(detail ? { detail } : {}), ...(accountRecovery ? { accountRecovery } : {}) } } : body,
            unavailable || failure?.retryable === false ? { ...wire.extra, "x-should-retry": "false" } : wire.extra,
          );
        } else wire.endWithError(failed, detail, null, unavailable, accountRecovery);
        // What the agent reported the turn spent before it failed stays on the record, as a finished turn's does: its
        // tokens and its figure, and the models that counted them (`factsOf`). A turn that failed after real model calls
        // is in the chat's spend, its /cost and its cache line — its newest model call the session's last request, as a
        // finished turn's is (a `_` field, which the store keeps from every client).
        rec._lastModelCall = spent ? run.agent?.lastModelCall() || null : null;
        finish(
          rec,
          {
            status: aborted ? "aborted" : "error",
            httpStatus: wire.headersSent ? 200 : status,
            error: aborted ? "client disconnected" : failed,
            ...(detail && !aborted ? { errorDetail: detail } : {}),
            ...(spent
              ? {
                  tokens: { ...rec.tokens, input: spent.input, output: spent.output, cacheRead: spent.cacheRead, cacheWrite: spent.cacheWrite, ...(spent.cacheSeen ? { cacheSeen: true } : {}) },
                  estimatedTokens: false,
                  ...costs,
                }
              : {}),
            acp: acpBlock({ ...factsOf(spentFacts), sessionId: run.facts?.sessionId ?? e.sessionId ?? null }),
          },
        );
        return;
      } finally {
        stepsDone();
        // The door closes with its turn; the sub-agents it launched run on, their reports for the session's next turn
        // (AC6-6).
        /** @type {(() => void) | null} */ (doorShut)?.();
        // A fork still weighing a note stops with the turn: the run's end says the note unread, as any it never read.
        /** @type {{ close: (why?: string) => void } | null} */ (weigher)?.close();
        // What no answer of Filament's carried to an agent that takes words only once a step ended goes with the turn —
        // but what comes back after its compaction, which waits for its next turn's start (`stepWords`).
        if (tailAt) {
          deps.toolTails?.drop(tailAt);
          deps.toolTails?.prepare(tailAt, null, tailReady);
        }
        // What reaching the agent kept while a backup could still take the turn: the backup's own, where one took it.
        if (handedOn) heldKeeps.length = 0;
        else for (const keep of heldKeeps.splice(0)) keep();
        openEnded(agentFailed);
        planEnded();
        // A stop ends the calls of the chat's servers its agent was handed back to wait on (s6 g-time): nothing it was
        // told runs on outlives the person's stop. A turn that ended on its own leaves them for its next turn's wait.
        if (door && (stopCtl.signal.aborted || clientAbort.signal.aborted)) door.stopCalls?.(doorChat, "the chat was stopped");
        // The turn is over, however it ended: Still open weighs a long wait in a running turn alone (`over`).
        if (openFor && memChain) openFor.over(memChain);
        // A turn that ended on its own leaves each task of the planner's own still running idle where nothing is at work
        // on it, Filament's commands for the chat and a come-back the chat has set among what is (d-idle), as the loop's
        // does: its next start says so. A task the agent runs by itself in the background — Claude's command or agent,
        // whose end begins a turn of its own — is at work too (the review of 11-11: its turn was said to have left
        // nothing at work while its own command ran on).
        // Not one that ended for a move to another engine, which goes on there at once.
        if (!agentFailed && !host && !ownCycle && !handedBack && graphOn && graphs && memChain && !stopCtl.signal.aborted && !clientAbort.signal.aborted && !movedAway)
          graphs.turnEnded(memChain, { commands: ownWorkRuns(), comeBack: !!comeBackOf(memChain) });
        // A sub-agent's exchange is over, however it ended: its agent lets go of the session, so nothing of the agent's
        // stands in the sub-agent's worktree when its work is captured and the folder goes — the servers the door started
        // there for it neither, waited for until they have gone. A follow-up opens the same session again, and the door
        // starts them again. Where the bridge has a session to let go of.
        if (host) await bridge.restByRequest?.({ upstream, format, body, cwdHint, conversationId });
        if (door && host) await door.drop(doorChat, "the sub-agent's exchange ended");
        // A client that names no conversation keeps no session, nor does a call of Filament's own: the servers its turn
        // gave at the door go with it.
        else if (door && (!conversationId || ownCall)) void door.drop(doorChat, "the turn ended");
      }
    // The developer's stop (HarnessV3-ACP AC1-1): the agent cancelled its turn on the run's stop, or a Force stop ended
    // it. The turn ends in the stop's words, as the loop's does: the notice first, so a page reading the run beside the
    // reply knows the block before it lands, then the note as the reply's last block. A stop that came as the agent
    // ended its turn anyway stays unread, and the run's end says so; one that ended the agent's wait for its sub-agents is
    // the turn's.
    /** @type {{ by: string, forced: boolean } | null} */
    let stoppedBy = null;
    if (run.mailbox && stopCtl.signal.aborted && !clientAbort.signal.aborted && (forced || result?.stopReason === "cancelled" || waitStopped)) {
      const m = run.mailbox.read((x) => x.kind === "stop")[0] || { text: "", from: "harness" };
      stoppedBy = { by: String(m.from || "harness"), forced };
      const n = run.agent?.counts().tools || 0;
      // Whose stop it was: a worker's lead, Filament once another attempt at its brief won (TG2-D53), or the developer.
      const { who, what } = whoseStop(m.from);
      const note = `(Filament: ${who} ${forced ? "force-stopped" : "stopped"} this ${what} after ${n} tool call${n === 1 ? "" : "s"}${m.text ? ` — "${String(m.text).slice(0, 400)}"` : ""}; ${collector.agentChars ? "what was finished is above" : "no reply had been written yet"}.)`;
      events.publish(topic, { type: "notice", kind: "stop", text: note, ...(m.text ? { quoted: true } : {}) });
      collector.breakBlock();
      const apart = harness || !col.text || col.text.endsWith("\n\n") ? "" : col.text.endsWith("\n") ? "\n" : "\n\n";
      onEvent({ type: "text", own: true, text: apart + note });
      if (!forced) (rec.priorChanges ||= []).push(waitStopped ? `acp: the developer stopped the turn while ${agentName} waited for Filament's sub-agents, who run on` : `acp: the developer stopped the turn; ${agentName} cancelled it`);
    }
    // A move to another engine, provider or account the person said step to (`moveIfAsked`): the agent cancelled its turn
    // at its next step, and the turn ends on where the chat went, as a stop ends in its words — the notice first, then the
    // line as the reply's last block —, no stop of anyone's. A stop that came as well is the turn's end.
    // Set by `moveIfAsked` as the agent's events came: read as its type, not as the null it was declared with.
    const away = /** @type {{ line: string, to: string } | null} */ (movedAway);
    const moveEnded = away && !stoppedBy && !clientAbort.signal.aborted && !result?.clientAction ? away : null;
    if (moveEnded) {
      events.publish(topic, { type: "notice", kind: "moved", text: moveEnded.line });
      collector.breakBlock();
      const apart = harness || !col.text || col.text.endsWith("\n\n") ? "" : col.text.endsWith("\n") ? "\n" : "\n\n";
      onEvent({ type: "text", own: true, text: apart + moveEnded.line });
      (rec.priorChanges ||= []).push(`acp: the person moved the chat to ${moveEnded.to} while the turn ran: ${agentName} cancelled its turn once a call of its own ended, and the next turn goes on there`);
    }
    // The agent needs the client's hands: this reply ends with the tool call; the turn waits for the next request.
    /** @type {any} */
    let action = null;
    /** @type {any} */
    let actionTurn = null;
    /** @type {any[]} */
    let actions = [];
    if (result && result.clientAction) {
      action = result.clientAction;
      actions = result.clientActions || [action];
      actionTurn = result.turn;
      const seen = actionTurn.notesSeen || 0;
      const fresh = (actionTurn.notes || []).slice(seen);
      actionTurn.notesSeen = (actionTurn.notes || []).length;
      result = {
        structured: (actionTurn.structured || []).filter((s) => s.at >= seen),
        notes: [
          ...fresh,
          `acp: ${agentName} needs the client's ${[...new Set(actions.map((a) => a.kind))].join(", ")}: asked the client to run ${actions.map((a) => a.name).join(", ")}${actions.length > 1 ? ` (${actions.length} calls in one reply)` : ""}; the turn continues when the client answers`,
        ],
        stopReason: "tool_use",
        sessionId: actionTurn.sessionId,
        cwd: actionTurn.conv?.cwd || null,
        reused: true,
        seeded: false,
        resumed: false,
        title: actionTurn.conv?.title || null,
        bridge: actionTurn.bridgeEffective ?? null,
        steering: !!actionTurn.conv?.steering,
      };
    } else if (continuing && !forced && result && Array.isArray(result.notes))
      result = {
        ...result,
        notes: result.notes.slice(liveTurn.notesSeen || 0),
        structured: (result.structured || []).filter((s) => s.at >= (liveTurn.notesSeen || 0)),
      };
    // How what the turn's end settles went is the record's.
    await settleEnd();
    sayWaited();
    rec.changes = [...(rec.priorChanges || []), ...result.notes];
    const structured = [...(rec._priorNotes || []), ...(result.structured || []).map((s) => s.note)];
    if (structured.length) rec.notes = structured;
    if (effortNote) rec.changes.push(effortNote);
    // Filament's own voice, gated by `sayMeta` (defined with the renderer settings above). The CALLER decides whether
    // to speak — by passing text or null — because some cases must be said regardless of the setting (a turn that
    // failed with nothing to read). This helper only renders the decision and makes sure the record always has it.
    const meta = (text, note) => {
      if (note) (rec.changes ||= []).push(note);
      if (text) ownLine(text);
    };
    // A plan the person sent back ends the turn with the agent's cancel (HarnessV3-ACP AC3-3): the turn did as they
    // said.
    if (result.planBack) meta(null, `acp: stop reason cancelled — the person sent the plan back, and ${agentName}'s adapter ends its turn then`);
    // So did a turn its agent ended at a call kept from running, as a cancel of its own (Grok Build's, `keptEnd`), as one
    // whose agent read the no and ended does: neither a cancel nor a failure. Its run and its record say it ended so
    // (`endedAs`), the wire's own word kept in the record's note below.
    const keptEnd = result.keptEnd || null;
    const endedAs = keptEnd ? "end_turn" : result.stopReason;
    const stopWords = action || stoppedBy || result.planBack || moveEnded ? null : keptEnd ? describeKeptEnd(keptEnd, agentName) : describeStopReason(result.stopReason, agentName, { harness: chatTurn });
    // When Filament may explain an unusual stop reason in the reply itself:
    //   • the turn FAILED (refusal, cancelled) — there is no answer to read, and most chat clients do not surface the
    //     mapped stop reason, so without a sentence the user just sees silence or a stray tool line;
    //   • or the agent left no text at all;
    //   • or hints are on.
    // A turn that merely ran long (max_tokens, max_turn_requests) produced a real reply that was cut short, and the
    // wire already carries `length`, so appending a paragraph there is chatter that lands in the client's permanent
    // context — the kind of note `acp.hints` off exists to keep out.
    const turnFailed = result.stopReason === "refusal" || (result.stopReason === "cancelled" && !keptEnd);
    // The AGENT's own words, not `col.text`: that also holds Filament's tool narration, inline 💭 quotes and the
    // previous turn's carry-over. Counting those as an answer is how a turn that produced only `⚙` lines and then ran
    // out of budget looked complete, so its truncation was never explained.
    const noText = collector.agentChars === 0;
    if (stopWords) {
      const say = sayMeta || turnFailed || noText;
      meta(
        say ? stopWords : null,
        `acp: stop reason ${result.stopReason}${keptEnd ? ` — ${agentName} ends its turn at a call kept from running (${keptEnd})` : ""}${say ? "" : " (recorded only — the reply is there and the wire carries the stop reason; acp.hints adds the explanation)"}`,
      );
    }
    // Things the user asked for that could not happen. ALWAYS recorded; split into two classes for the reply:
    //   • `mustSay` — Filament silently did something different from what the user configured or expects. These are
    //     said once per conversation even with `hints` off, because there is no other way to find out from inside a
    //     chat: a permission policy of "ask" that never asks is a silent security downgrade, and an agent working in
    //     a folder other than the chat's project can put edits in the wrong tree. Both are once-per-conversation, so
    //     they cost the client's context one line each, ever.
    //   • `hints` — conveniences and things the user can see for themselves (the turn's record shows the model, mode
    //     and folder in force). Gated on `acp.hints`, which is off by default: they are chatter in the client's context.
    // A stopped turn's note is its reply's last block.
    if (!localReply && !action && !stoppedBy && !ownCall) {
      const convH = bridge.peekByRequest({
        upstream,
        format,
        body,
        cwdHint,
        conversationId,
      });
      const hints = [];
      const mustSay = [];
      const hintCtx = { agentName, firstTurn: convH?.turns === 1 };
      const say = (note) => {
        for (const h of renderHints(note, hintCtx)) (h.mustSay ? mustSay : hints).push(h.text);
      };
      for (const s of result.structured || []) say(s.note);
      // Notes the agent raised mid-turn (permission prompts) are said once per kind, however often it tripped them.
      const priorKinds = new Set();
      for (const n of rec._priorNotes || [])
        if (!priorKinds.has(n.kind)) {
          priorKinds.add(n.kind);
          say(n);
        }
      if (result.seeded)
        hints.push(`your earlier messages in this chat were handed to ${agentName} so it can continue them.`);
      // The must-say items go out regardless of `hints`; everything else only when hints are on, and never in the
      // harness's own turn, whose commands and status are its own. Both share one dedupe list, so a conversation never
      // sees the same sentence twice whichever setting produced it — and a safety item that was already shown while
      // hints were on is not repeated when they are off.
      const sayable = sayMeta && !harness ? hints : [];
      const shown = new Set(convH?.hintsShown || []);
      const fresh = [...mustSay, ...sayable].filter((x) => !shown.has(x));
      if (fresh.length) {
        if (convH) convH.hintsShown = [...shown, ...fresh].slice(-30);
        ownLine(fresh.join(" "));
        rec.changes.push(`acp: hint shown to the user: ${fresh.join(" | ")}`);
      }
    }
    // The model that answered, where it is not the turn's (`weighModel`): on the record, and said where it is due —
    // never into a reply Filament answered itself, one that goes on at the client, or one that ends in a stop's note.
    weighModel(result, { ended: true, quiet: !!localReply || !!action || (!!stoppedBy && !chatTurn) });
    const otherSaid = otherRecord();
    if (otherSaid) rec.changes.push(otherSaid);
    // Exact usage when the agent reports it (Claude Code); otherwise the estimate computed alongside the turn.
    const au = result.usage || null;
    const ctx = result.context || null;
    const spend = spendOf(result);
    const billed = spend.cost;
    const costSaid = costWhy(result);
    if (costSaid) rec.changes.push(costSaid);
    let outTokens = au ? au.output : Math.ceil((col.text.length + col.thought.length) / 4);
    const counted = au ? { n: au.input, how: null } : await countPromise;
    let inTokens = counted.n || 0,
      cacheRead = au ? au.cacheRead : 0,
      cacheWrite = au ? au.cacheWrite : 0;
    if (au)
      rec.changes.push(
        `acp: usage reported by the agent: ${inTokens} in, ${cacheRead} cache read, ${cacheWrite} cache write, ${outTokens} out${ctx?.used ? ` · context ${ctx.used.toLocaleString()}${ctx.size ? ` of ${ctx.size.toLocaleString()}` : ""} tokens${ctx.size ? ` (${Math.round((100 * ctx.used) / ctx.size)}%)` : ""}` : ""}`,
      );
    else if (counted.how && !localReply) rec.changes.push(`acp: input_tokens ${inTokens} ${counted.how}`);
    // A reply Filament wrote carries no tokens, on the wire too. No model ran in this turn but for a harness `/compact`
    // the agent performed, whose figures the compaction's op keeps where the agent reported them (compactor.js `own`).
    if (localReply) inTokens = outTokens = cacheRead = cacheWrite = 0;
    // On the wire, the input figure is what the client shows as its context meter. An agent's usage for a whole
    // turn sums every model call it made, which is what was billed but not what is in the context. When the agent
    // reports its context fill (Claude Code's usage_update, the Cursor SDK's last model call), the wire carries that.
    let wireIn = inTokens,
      wireCacheRead = cacheRead,
      wireCacheWrite = cacheWrite;
    if (!localReply && ctx && typeof ctx.used === "number" && ctx.used > 0) {
      wireCacheRead = Math.min(typeof ctx.cacheRead === "number" ? ctx.cacheRead : cacheRead, ctx.used);
      wireCacheWrite = 0;
      wireIn = Math.max(0, ctx.used - wireCacheRead);
      if (ctx.used !== inTokens + cacheRead + cacheWrite)
        rec.changes.push(
          `acp: context meter set to the agent's context (${ctx.used.toLocaleString()} tokens${ctx.estimated ? `, estimated: base prompt + ${(ctx.appended || 0).toLocaleString()} appended this turn` : ""}); the record keeps the billed total`,
        );
    }
    const usageObj =
      format === "anthropic"
        ? {
            input_tokens: wireIn,
            output_tokens: outTokens,
            cache_read_input_tokens: wireCacheRead,
            cache_creation_input_tokens: wireCacheWrite,
          }
        : {
            prompt_tokens: wireIn + wireCacheRead + wireCacheWrite,
            completion_tokens: outTokens,
            total_tokens: wireIn + wireCacheRead + wireCacheWrite + outTokens,
            prompt_tokens_details: { cached_tokens: wireCacheRead },
          };
    const stopReason = mapStopReason(result.stopReason, format);
    // The turn is over: flush any thought still buffered, and stop the flush timer so it cannot fire after the reply
    // has been assembled (which would write to a finished stream and drop the thought from col.text's record).
    flushThought();
    // A harness turn that said nothing at all still owes its page a reply, as the loop's does; a plan sent back is its
    // own.
    if (harness && run.agent && !col.text && !col.nativeThought && !result.planBack) onEvent({ type: "text", own: true, text: EMPTY_REPLY_LINE });
    if (stream) await wire.flushPaced();
    // A turn the client hung up on resolves (the bridge cancels it) instead of rejecting, so it lands here: it is
    // neither a delivered reply nor the agent's fault — the same `aborted` the provider path records.
    const hungUp = clientAbort.signal.aborted;
    const status = action ? "paused" : stoppedBy ? "stopped" : hungUp ? "aborted" : "done";
    // What the turn cost, its sub-agents counted, as the loop's run says its own (`childCostUsd`; HarnessV4_Tasks B12).
    // And the forks that weighed the person's notes aside (k16), as the loop's run counts its forks'.
    const forks = weighedSpend(result.account);
    if (forks.said) rec.changes.push(forks.said);
    const turnCost = Math.round(((billed ?? 0) + launchedSpent() + forks.usd) * 1e6) / 1e6;
    await endRun(status, {
      stopReason: endedAs || "end_turn",
      ...(remoteWorker && result.codexSpeed ? { codexSpeed: result.codexSpeed } : {}),
      inputTokens: inTokens,
      outputTokens: outTokens,
      childCostUsd: turnCost,
    });
    // A sub-agent's run reports to the registry before its reply goes out, as the loop host's does: its launcher reads
    // the outcome there. Its report is the agent's closing words, which its conversation keeps with its work
    // (`hostConvo`); its cost is this record's, and its own summary's where it wrote one in its session; what its
    // context holds (`heldNow`), its next message's line is weighed by.
    const hostStatus = host ? workerStatus({ stopped: !!stoppedBy, hungUp, stopReason: result.stopReason || null, keptEnd: !!keptEnd }) : null;
    const turnCounts = run.agent?.counts();
    if (host) {
      const report = closingWords();
      const extra = summarySpend(result.account);
      registry?.finish(host.id, {
        status: /** @type {NonNullable<typeof hostStatus>} */ (hostStatus),
        error: null,
        report,
        convo: hostConvo(report),
        rounds: turnCounts?.rounds || 0,
        toolCalls: turnCounts?.tools || 0,
        tokensIn: inTokens + cacheRead + cacheWrite + extra.tokensIn,
        tokensOut: outTokens + extra.tokensOut,
        spentUsd: (billed ?? 0) + extra.usd,
        roundIds: [rec.id],
        stoppedBy: stoppedBy?.by ?? null,
        taskReport,
        held: heldNow(localReply ? null : ctx, report),
        ...seedFinish(),
        ...answeredFinish(result),
      });
    }
    // How the agent did (HarnessV3-Memory M7-D48), kept as the loop keeps its turns and its workers' runs: a harness
    // chat's turn, a sub-agent's or a worker's run, where memory keeps the session's work (`prep.silent`). An
    // outside client's turn and a command Filament answered are no work of the session's; a paused turn is no end.
    const prep = mem?.prep;
    const ended = endedOf(hostStatus || status);
    // A chat's turn that took another of its agent's models while it ran: its row names the one it ended on, the model
    // that answered it (`nameNow`), as the loop's does (agent/turn.js).
    if (chatTurn && !host && prep?.turn && nameNow !== String(body.model || ""))
      try {
        memory.archive?.setTurnModel?.(prep.turn, nameNow);
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} the model the turn ended on was not kept on its row: ${e?.message || e}`);
      }
    if ((chatTurn || host) && !localReply && ended && prep?.chain && !prep.silent)
      memory.recordOutcome({
        chain: prep.chain,
        turn: prep.turn || prep.launchTurn || null,
        request: rec.id,
        kind: host ? "subagent" : "turn",
        agent: host ? host.card.tag : null,
        model: nameNow || modelId,
        counts: countCalls(callsOf(run.agent?.archive().work || [])),
        ended,
        rounds: turnCounts?.rounds || 0,
        tokensIn: inTokens + cacheRead + cacheWrite,
        tokensOut: outTokens,
        usd: billed,
        ms: Date.now() - startedAt,
      });
    /** @type {{ id: string, name: string, args: string, input: any }[]} */
    let actionCalls = []; // the client-action tool calls this turn, hoisted so the memory bookkeeping below can archive them
    if (action) {
      const calls = actions.map((a) => ({
        id: a.id,
        name: a.name,
        args: JSON.stringify(a.input || {}),
        input: a.input || {},
      }));
      actionCalls = calls;
      if (stream) wire.endWithActions(calls, usageObj);
      else wire.sendActions(col, calls, usageObj);
      actionTurn.renderer = renderer;
      bridge.detach(actionTurn);
    } else if (stream) wire.endStream(stopReason, usageObj);
    else wire.sendMessage(col, stopReason, usageObj);
    // Memory: the agent's turn goes into the archive (final text and the tools it called), and injected items are scored.
    // A sub-agent's run opens no turn — the registry's request is memory-quiet — so nothing of its conversation is
    // archived on the session it rode.
    if (mem?.prep?.turn) {
      try {
        const memCalls = actionCalls;
        // A harness chat's turn is archived as a loop turn is (HarnessV3-ACP AC1-8): each round's words and calls with
        // the results the model read, then the closing words and Filament's own closing lines. An outside client's
        // archive keeps its reply as the client holds it.
        const own = chatTurn && run.agent ? run.agent.archive() : null;
        // Its work stored first, a slice at a time, the server answering meanwhile (archive `putMessages`): the
        // bookkeeping below finds each message stored. One that fails leaves the writing to the bookkeeping.
        if (own?.work.length && memory.archive?.putMessages) await memory.archive.putMessages(own.work).catch(() => {});
        const closing = own ? [...own.final, ...collector.said.slice(saidFrom).map((text) => ({ type: "text", text }))] : [];
        memory.afterReply({
          chainId: mem.prep.chain,
          turnId: mem.prep.turn,
          requestId: rec.id,
          finalMessage: {
            role: "assistant",
            content: own
              ? closing.length
                ? closing
                : own.work.length
                  ? [{ type: "text", text: EMPTY_REPLY_LINE }]
                  : []
              : [
                  ...(col.text ? [{ type: "text", text: col.text }] : []),
                  ...memCalls.map((c) => {
                    let input = {};
                    try {
                      input = JSON.parse(c.args || "{}");
                    } catch {}
                    return { type: "tool_use", id: c.id, name: c.name, input };
                  }),
                ],
          },
          ...(own ? { workMessages: own.work } : {}),
          // How the turn ended, for those who hear it finished before its record's facts say.
          stopReason: endedAs || null,
          replyText: col.text,
          outputChars: col.text.length,
          injectedIds: mem.prep.ids,
          trace: mem.sit?.trace || null,
        });
        if (own) followCompaction(own, mem.prep);
        // Filament's own answer stays on the record as the command it was, so no seed or catch-up hands it to an agent
        // as conversation.
        if (localReply) memory.archive?.mergeTurnMeta?.(mem.prep.turn, { command: true });
        // A turn the developer stopped carries the loop's stamp (BUG-07): after a reload its footer says so.
        if (stoppedBy) memory.markStopped?.(mem.prep.chain, { requestId: rec.id, by: stoppedBy.by, forced: stoppedBy.forced });
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} memory bookkeeping failed: ${e.message}`);
      }
    }
    // The move's word reached the agent's session with a turn that ran to its end (GW-D86): marked on the session, in a
    // chat memory leaves out too.
    if (moved && !hungUp && memChain) {
      try {
        memory.archive?.updateMeta(memChain, (meta) => Object.assign(meta, toldPatch(meta, moved.ids)), ["moves"]);
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} the move's word was not kept: ${e.message}`);
      }
    }
    // A chat command answered by Filament counts as a request with no tokens and no speed; a harness `/compact` the
    // agent performed keeps its figures on the compaction's op, where the agent reported them.
    if (localReply) inTokens = outTokens = cacheRead = cacheWrite = 0;
    // What the agent's context holds now, as the agent counted it (HarnessV3-ACP AC3-5): the meter's figure once the
    // turn has ended — the record's own columns are what was billed, every model call's prompt added up — with the
    // agent's window where it named one. Filament's line and verdict judge a request Filament composes; an agent
    // composes its own and compacts it itself, so its turn has neither, and a command Filament answered sent no request
    // at all (nor holds anything). An estimate says so: the Cursor SDK's (its base and what came in since), or, where
    // the agent counted nothing, what Filament counted. Where its session was handed the line, the point it makes room at
    // by itself (HarnessV4_Tasks U3-2), so the meter draws it and works nothing out.
    const held = wireIn + wireCacheRead + wireCacheWrite;
    const exact = Number(ctx?.used) > 0 && !ctx.estimated;
    // The agent's own share of its context (HarnessV4_Tasks C33): its prompt and tools, which no compaction of Filament's
    // copy makes smaller. Measured where a session's turn began a session new to the agent — seeded from Filament's
    // composition, or the chat's first: its first count, with what Filament sent by Filament's estimate, is kept with the
    // agent's other starts in this folder, and the share is the fit over them (token-calib.js `ownFit`; the owner's look
    // of 10-24: the first count less the estimate booked the estimate's shortfall as the agent's).
    const fresh = !result.reused && !result.resumed && (result.seeded || !Number(rec.view?.totalTurns));
    const measured = !!rec.view?.composed && !localReply && fresh && firstCount > 0;
    if (measured) observeAgentStart(upstream.id, cwdHint, firstCount, Number(rec.view.sentTokens) || 0, startingModel);
    const ownShare = measured ? (agentOwn(upstream.id, cwdHint, startingModel)?.own ?? firstCount - (Number(rec.view.sentTokens) || 0)) : 0;
    // The window the agent works in: the size its fill came with, else the one it named for its model in the list its
    // session offered (Grok Build's, which says no fill).
    const agentWindow = Number(ctx?.size) > 0 ? Number(ctx.size) : Number(result.modelWindow) > 0 ? Number(result.modelWindow) : 0;
    rec.context = {
      ...(rec.context || {}),
      ...(agentWindow ? { window: agentWindow, source: "agent" } : {}),
      usable: null,
      verdict: null,
      ...(held > 0 ? { last: { held, ...(exact ? {} : { estimated: true }) } } : {}),
      ...(result.point ? { point: result.point } : {}),
      ...(ownShare > 0 ? { own: ownShare } : {}),
    };
    // The window it named is Filament's for its model from now on (the account-switch fix, D1): a switch into this
    // agent, its line and the meters weigh against it, as do the agent's other accounts until they name their own.
    if (agentWindow) deps.noteAgentWindow?.(upstream.id, windowName, agentWindow);
    // The models that counted the turn name what the agent's own model name stands for: the estimator weighs the
    // session's copy on the scale that model showed over the API (services/token-calib.js, HarnessV4_Tasks C19).
    observeCountedModel(upstream.id, windowName, result.modelUsage);
    // A turn its agent served says someone is signed in there (app/agent-logins.js `turnSaid`); one Filament answered
    // itself, a hang-up and a stop say nothing of it.
    if (!localReply && !hungUp && !stoppedBy && (result.stopReason !== "cancelled" || keptEnd)) deps.agentSignIn?.(upstream.id, true);
    // The turn's newest model call, where the agent counts its calls one by one: the session's ledger books it as its last
    // request (finish.js), which the record's columns — every call of the turn added up — are not. A `_` field: the store
    // keeps it from the persisted record and from every client.
    rec._lastModelCall = localReply ? null : run.agent?.lastModelCall() || null;
    finish(
      rec,
      {
        status: hungUp ? "aborted" : "ok",
        error: hungUp ? "client disconnected" : undefined,
        httpStatus: 200,
        local: localReply ? true : undefined,
        tokens: {
          ...rec.tokens,
          input: inTokens,
          output: outTokens,
          cacheRead,
          cacheWrite,
          thinking: au || localReply ? 0 : estimateTokens(col.thought),
          // The agent's usage carried its cache counts (core/cache-facts.js): an estimate of Filament's says none.
          ...(au?.cacheSeen && !localReply ? { cacheSeen: true } : {}),
        },
        estimatedTokens: localReply ? false : !au,
        ...spend,
        contextUsed: ctx?.used ?? undefined,
        contextSize: ctx?.size ?? undefined,
        stopReason: endedAs || "end_turn",
        thinkingChars: col.thought.length,
        textChars: col.text.length,
        acp: acpBlock(result, { clientAction: action ? { kind: action.kind, tool: action.name, calls: actions.length } : undefined, stoppedBy }),
      },
    );
  }

  /**
   * Until Filament's looks at the files a chat's coding agent read or wrote with its own tools are taken (hands.js
   * `sightingsTaken`): what a test waits on before it changes one, as a person's change comes after Filament saw the
   * file. @param {string} chainId @returns {Promise<void>}
   */
  const sightingsTakenOf = (chainId) => sightingsTaken(agentSightings.peek(chainId));

  return { turn, sightingsTaken: sightingsTakenOf };
}

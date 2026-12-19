// @ts-check
// One client-visible turn of the agent loop: the model name `agent/<model>` resolved to the loop, whose ticks go
// back through Filament's own front door as ordinary requests (each billed on its own record), while the client
// sees one reply — streamed live, one text block per model call, or sent whole at the end. A turn that pauses on a
// question or a permission waits here for the client's next message on the same session.
// A sub-agent's run (subagents.js) is served here too, in host mode: the same loop under the launching session's
// settings, with a prompt and tools of its own, unattended, reporting to the registry instead of to a session. An
// orchestrator (the owner's of 12-06) is the session's own loop on its backing model, its words said with a turn's
// first request where they changed (core/meta-words.js), and its workers are sub-agents served here in host mode.
import { statSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { STOP_CUT_WHY, StopCut, cutByStop, runAgentTurn, unboundWords } from "./loop.js";
import { summaryIdleMs } from "../../core/summary-clock.js";
import { withRetries } from "../../core/retry.js";
import { QUIET_STEPS } from "../../core/quiet.js";
import { ENVELOPE, FORK_REFUSALS, REPORT_NOT_YOURS, WEIGH_REFUSALS, cardOffTools, cardRefusals, agentsMachines, isAllowCommand, launchesNow, loopToolArgs, permissionMode, SUBAGENT_OFF, unansweredAs } from "./tools.js";
import { SHOW_VISUAL, visualHome } from "./visuals.js";
import { ARTIFACT, artifactsMakeHere } from "./artifacts.js";
import { SPACE, spaceProjectOf } from "./space.js";
import { FLOW_NAME, flowAtOf } from "./flow-tool.js";
import { THREAD, threadAtOf } from "./thread-tool.js";
import { craftAtOf } from "./craft-tool.js";
import { COME_BACK } from "./come-back.js";
import { RUN_CHECK } from "./run-check.js";
import { PROMPT_VERSION } from "./prompt.js";
import { loopSystem, systemSent, systemText } from "./system.js";
import { warmPrefix } from "./warm-prefix.js";
import { cacheLifetime, ttlMsOf } from "../sessions/cache-clock.js";
import { applyPrefix, forkBaseOf, profileFor } from "./profile.js";
import { createEnvironmentKeeper } from "./environment.js";
import { composition } from "../../core/fold.js";
import { moveNote, toldPatch } from "../../core/move-note.js";
import { mcpChangeNote } from "../../core/mcp-change.js";
import { folderInstructions, instructionFiles, instructionsBlock, instructionsChanged, instructionsOn } from "./instructions.js";
import { createInternalCall, summaryAttempt } from "../internal-call.js";
import { requestHistory } from "./request-history.js";
import { archivedWork } from "./bindings.js";
import { readPdfs } from "../pipeline/dispatch/pdfs.js";
import { createAgentReply } from "../acp-wire.js";
import { createRemoteCommands } from "./remote-commands.js";
import { waitedCommands } from "./commands.js";
import { runHand, RESULT_BUDGET_BYTES, createSightingsKeeper, attendShells, takeShellExits, peekShellExits, tellShellExits, untellShellExits, changedSightings, peekSightings, forgetSighting, runningShellsOf, wakes, comeBackOf } from "../../adapters/tools/hands.js";
import { staleNote } from "./stale.js";
import { putSaidBack } from "./turn-said.js";
import { additionsTo, readSaid } from "./openings.js";
import { runWebHand, isWebTool } from "../../adapters/tools/web-hands.js";
import { callRoom, contextWindowForModel, findUpstream, outputCeiling } from "../../core/routing.js";
import { sessionWindowFor } from "../../core/model-families.js";
import { levelOfName, modelCapsFor, placeOfName, readModelName, routeForName, routeWires } from "../../core/model-caps.js";
import { carriesReply, countedHistory, estimateTokens, estimateBodyTokens, fittedMaxTokens, lowerOutputTo, messageDigest, THINKING_MIN } from "../../core/tokens.js";
import { MediaResult } from "../../core/media.js";
import { readerNames } from "../../core/space.js";
import { BROWSER, browserOffered } from "./browser-tool.js";
import { LSP, projectSymbols, runLsp } from "./lsp-tool.js";
import { createLspPool } from "../../adapters/lsp/pool.js";
import { listAllFiles } from "../../adapters/tools/workspace.js";
import { languageServers } from "../../adapters/lsp/servers.js";
import { fitVerdict } from "../../core/autofit.js";
import { localReply } from "../../core/wire/local-reply.js";
import { errorBody } from "../../core/wire/errors.js";
import { requestWasAborted } from "../../services/health.js";
import { eventJson, followRunEvents } from "../../services/runs.js";
import { writingMs } from "../../services/daily-usage.js";
import { clientConversationId, chainRefOf, CHAIN_HEADER, SESSION_HEADER, shellSessionOf } from "../../core/conversation.js";
import { sendJson, replyLocally } from "../pipeline/respond.js";
import { readRules, rulesFrom } from "./rules.js";
import { keptNow } from "./chat-always.js";
import { sideLineMostNow, sideLineOf, standingHead, summaryHead, summaryLead, usableWindow, summarize as summarizeTranscript, summaryOfReply } from "../sessions/compaction.js";
import { afterSummaryRefusal, summaryMemory, chooseWriter, sameRouteModel, summaryEstimate, EARLIER_FORK_INSTRUCTION, roundsForkInstruction, summarizeExchanges, FORK_MIN_TOKENS, FORK_SUMMARY_INSTRUCTION, ASSUMED_WINDOW } from "../sessions/compactor.js";
import { reattachBlock } from "../sessions/reattach.js";
import { createStillOpen } from "./still-open.js";
import { forkLineOf, forkMessages, forkPays, forkTaskAt, forkWeight, opensForkTask } from "./subagents.js";
import { openingPictures, readJudge } from "./attach.js";
import { createLoopHooks, describeHook, hookContext, hookRefusal, hooksFor, recordHookRuns, startSaidOf, startedMeta } from "./hooks.js";
import { newestUserText as newestText } from "../../adapters/agents/client-bridge.js";
import { stripMemoryBlocks } from "../../services/memory/brain.js";
import { createLearnedPermissions } from "../../services/memory/permissions.js";
import { loopbackHost } from "../../services/config/store.js";
import { createTurnTree } from "../turn-tree.js";
import { worktreeFolders } from "../worktree-folders.js";
import { verificationSource } from "../../adapters/git/verification-copy.js";
import { listWorktrees } from "../../adapters/git/places.js";
import { folderHung, folderThere } from "../../adapters/git/folder-there.js";
import { linkedIn, worktreeEnv } from "../agent-permits.js";
import { PATCH_HANDS, instructionsOver, patchHand } from "../../adapters/tools/patch-hands.js";
import { serverFor } from "../../adapters/lsp/servers.js";
import { fileURLToPath } from "node:url";
import { LOOP_TOOL_NAMES, mcpServerProblem, requestDocument, resolveChainSettings, resultCapOf, sessionMetaOf } from "../../services/session-settings.js";
import { metaContextText, parallelWriters } from "../../core/meta-words.js";
import { cardSkillsText, libraryFinder, readCardSkills } from "./card-skills.js";
import { createMcpPool, isMcpTool, reachKey, specKey, spaceNames, McpError, MCP_FAILED_WAIT_MS, MCP_TOOL_PREFIX } from "../../adapters/tools/mcp-client.js";
import { fitAnswer } from "../../core/result-fit.js";
import { callServes, tellRoots, turnHandlers } from "./mcp-asks.js";
import { DOOR_TOOL, MCP_DOOR, doorAnswer, doorIndex, doorLines, namesBack } from "../../core/mcp-door.js";
import { requestToolLimits } from "../../core/tool-limits.js";
import { isMemoryTool, MEMORY_TOOLS_MOST } from "../memory-tools.js";
import { shapeTools } from "../../core/tool-shape.js";
import { MCP_RESOURCES, MCP_RESOURCES_TOOL, resourcesAnswer } from "./mcp-resources.js";
import { SKILL_TOOL, SKILL_TOOL_NAME, calledNotes, loadSkills, skillAnswer, taggedSkills } from "./skills.js";
import { loadOf, noteOf } from "../../services/mcp-servers.js";
import { CUT_OFF_LINE, failedLine, resultRef } from "../sessions/shapes.js";
import { redactorOf } from "../../core/redact.js";
import { headChars } from "../../core/text.js";
import { cardWaitMs } from "../../core/card-wait.js";
import { unwatchedClock } from "../../core/call-clock.js";
import { cacheSaid } from "../../core/cache-facts.js";
import { estimateCost } from "../../core/pricing.js";
import { addSpent, callSpend, callsOf, countCalls, endedOf, pricedSum } from "../../services/memory/outcomes.js";
import { lookIn } from "../second-look.js";
import { steerGate, weighAside } from "./steer-fork.js";
import { routineActs } from "../../core/routines.js";
import { AGENTS_CHAT_HEADER, UNREAD_DEVICE, fullControl, heldGrant } from "../../services/devices.js";
import { copiesRootOf } from "../../services/copies.js";
import { noteBlocked, unreachedNotice } from "../mcp-reach.js";
import { secretCall } from "../secret-asks.js";
import { SECRET } from "./secret-tool.js";
import { declinedOf, declinedSaid, SummaryRefusal } from "../../core/failure.js";

/** @typedef {import("../deps.js").AppDeps} AppDeps */
/** The loop's agent as the chat's MCP servers panel and page name it (s6 g-ui). */
const OWN_AGENT = "Filament's own agent";
/** @typedef {import("./loop.js").PausedTurn} PausedTurn */

/**
 * What the person said in the newest user message: their words alone, the blocks memory added to it left out (the
 * memory plan's c3) — so a typed /allow is the command alone, a quoted past turn's $name calls no skill, and a declined
 * call quotes their words, not memory's. @param {string} format @param {any} body
 */
const newestUserText = (format, body) => stripMemoryBlocks(newestText(format, body));
/**
 * Whether two of the model's replies are one: both make the same tool calls, by id, in order. A reply whose thinking a
 * compaction ahead of it left out (`unbindThinking`) is the reply it was.
 * @param {any} a @param {any} b
 */
export const sameCalls = (a, b) => {
  /** @param {any} m */
  const ids = (m) => (m?.role === "assistant" && Array.isArray(m.content) ? m.content.filter((/** @type {any} */ x) => x?.type === "tool_use").map((/** @type {any} */ x) => String(x.id)) : []);
  const x = ids(a);
  return x.length > 0 && x.join("\n") === ids(b).join("\n");
};
/**
 * A loop call's own prompt as its provider counted it: its reply's usage, which is the call's first round's where
 * memory's tools ran rounds inside it (memory-tools.js `clientUsageOf`) — the request the loop sent, every token its
 * cache read or wrote with it. Null where the reply said none.
 * @param {any} u  the reply's usage, Anthropic-shaped
 * @returns {number | null}
 */
export const heldOf = (u) => {
  if (!u || typeof u !== "object" || u.input_tokens == null) return null;
  return (Number(u.input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0);
};
/**
 * The messages with `note` closing the newest user message: a copy, so what the client sent — and what the archive
 * keeps — stays as it was. The note rides this request alone (HarnessV3-TaskGraph TG-D6).
 * @param {any[]} messages @param {string} note
 */

/**
 * What earlier turns' starts said on their messages (agent/turn-said.js), read from the chain's standing turns, each
 * opened from the archive, by turn number — and those turns, this one aside, as a request's messages are matched to.
 * @param {any} archive @param {string} chain @param {string | null | undefined} self  this turn's row
 * @returns {{ said: Map<number, import("./turn-said.js").Said>, turns: import("./turn-said.js").TurnPin[] }}
 */
function saidEntries(archive, chain, self) {
  /** @type {Map<number, import("./turn-said.js").Said>} */
  const said = new Map();
  for (const s of archive.saidOf(chain)) {
    const saved = readSaid(archive, s);
    if (saved) said.set(s.n, saved);
  }
  const turns = said.size && archive.turnPinsOf ? archive.turnPinsOf(chain).filter((/** @type {any} */ t) => t.id !== String(self ?? "")) : [];
  return { said, turns };
}

function withNote(messages, note) {
  const at = messages.findLastIndex((m) => m?.role === "user");
  if (at < 0) return messages;
  const m = messages[at];
  const content = typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? m.content : [];
  return messages.map((x, i) => (i === at ? { ...m, content: [...content, { type: "text", text: note }] } : x));
}

export const PAUSE_TTL_MS = 6 * 3600_000;
/** What a turn pauses on (the loop's `PausedTurn`): a question to the developer, or a permission. A park on the chain of
 *  any other kind waits for nothing: no answer resumes it, and the page draws no card for it. */
export const PAUSE_KINDS = Object.freeze(["ask", "permission"]);
/**
 * Filament's own tools another machine's agents' chat goes without: each reaches past its folder into what is the
 * person's here — their artifacts and the databases behind them, their project's Space, the flows beside their chats, a turn Filament starts later by itself, the browser of their desktop app, their skills, the web on their
 * search key and network, and the keys and secrets Filament keeps for them (agent/secret-tool.js). Its hands, its
 * sub-agents, its asks, its checklist and task graph, its pictures and its own record stay: they work in its folder,
 * under this machine's mode, or in the chat itself.
 */
export const AGENTS_CHAT_OFF = Object.freeze([ARTIFACT, SPACE, FLOW_NAME, COME_BACK, SECRET, BROWSER, SKILL_TOOL_NAME, "web_fetch", "web_search"]);

/**
 * The paused turns kept in this process, each by its session, for `PAUSE_TTL_MS`. One let go unanswered — its time
 * out at a sweep, found out of time as the next message comes, or its question ended with no answer's turn (`letGo`) —
 * stops the second look its card waited with
 * (HarnessV4_Space_Plan S3b), as an answer would; else the Reviewer read on with no one to read it.
 * @param {{ stopLook: (look: { chain: string, agent: string }) => void, now?: () => number }} o
 */
export function createParks({ stopLook, now = () => Date.now() }) {
  /** @type {Map<string, { paused: PausedTurn, soFar: import("./subagents.js").TurnSoFar | null, requestId: string | null, pictures: import("./attach.js").TurnPicture[], knowsPictures: boolean, opened: import("./attach.js").TurnPicture[] | null, at: number, expires: number }>} */
  const pending = new Map();
  /** @param {string} k */
  const drop = (k) => {
    const look = pending.get(k)?.paused.look;
    pending.delete(k);
    if (look && "agent" in look) stopLook(look);
  };
  return {
    /**
     * @param {string} k @param {PausedTurn} paused @param {import("./subagents.js").TurnSoFar | null} soFar
     * @param {string | null} [requestId]  the request that asked
     * @param {import("./attach.js").TurnPicture[]} [pictures]  the person's pictures it heard while it worked, kept in
     *   this process alone: its resume numbers them after its message's (`attach`)
     * @param {boolean} [knowsPictures]  false where the turn was taken up from the archive: its resume numbers none
     * @param {import("./attach.js").TurnPicture[] | null} [opened]  its message's own pictures, as its start numbered
     *   them: its resume numbers them first, wherever its conversation then puts that message (a compaction since the
     *   pause takes its start from the session's), through every pause after
     */
    park(k, paused, soFar, requestId = null, pictures = [], knowsPictures = true, opened = null) {
      pending.set(k, { paused, soFar, requestId, pictures, knowsPictures, opened, at: now(), expires: now() + PAUSE_TTL_MS });
    },
    /**
     * The paused turn of a session, taken for its resume; out of time, or no longer held by its session (`holds`, asked
     * with the request that asked), let go, and null.
     * @param {string} k @param {(requestId: string | null) => boolean} [holds]
     */
    take(k, holds = () => true) {
      const p = pending.get(k);
      if (!p) return null;
      if (p.expires > now() && holds(p.requestId)) {
        pending.delete(k);
        return p;
      }
      drop(k);
      return null;
    },
    /**
     * A session's paused turn let go: its question ended with no answer's turn — left for a coding agent, taken away by
     * a rewind, out of time — and its in-process work ends with it, its second look stopped. @param {string} k
     */
    letGo(k) {
      if (pending.has(k)) drop(k);
    },
    /** The paused turns out of time, let go. */
    sweep() {
      const cutoff = now() - PAUSE_TTL_MS;
      for (const [k, v] of pending) if (v.at < cutoff) drop(k);
    },
  };
}

/** Said in Filament's voice, like the loop's other closing lines: never archived or shown as the model's words. A
 *  coding agent's harness turn says it too (app/acp-turn.js). */
export const EMPTY_REPLY_LINE = "(Filament: the agent finished without saying anything)";
const READER_MAX_FILES = 20;
/** The landing and spacing for mid-turn folds, as a share of the compaction line. */
const MID_TURN_LAND = 0.5;
const READER_MAX_CHARS = 200_000;
/**
 * The keys of its chat's meta a turn reads as it starts (`chainMeta`), each read alone: the meta grows with the chat
 * (its helpers' threads, its letters). Its task graph is read where the turn has one.
 */
const TURN_META = Object.freeze(["hooksStarted", "hooksSaid", "mcpSeen", "moves", "environment", "instructionsRead", "instructionsTold", "metaParallel", "routine", "loopPrefix", "openingUpgrade", "projectChange", "openingOrigin"]);

/**
 * @typedef {object} AgentTurnArgs
 * @property {{ model: string }} agent  what the model name resolved to: the backing model
 * @property {"anthropic" | "openai"} format
 * @property {any} body
 * @property {any} rec
 * @property {import("node:http").ServerResponse} res
 * @property {Record<string, string>} inboundHeaders
 * @property {AbortController} clientAbort
 * @property {{ sit: any, prep: any, chain: string | null, rowless: boolean } | null} memState  memory's state, or the
 *   session's settings alone, the session the turn's own tools ride, and whether memory keeps no row of the turn, whose
 *   own agent's pictures are then kept on that session (stages/situate.js `turnMemState`)
 * @property {{ messages: any[], fixedTokens: number }} [composed]
 * @property {boolean} [workerChoices]
 * @property {boolean} [runEvents]  the harness's own turn: the reply carries the run's events (HarnessV3-Responsiveness R3)
 * @property {((live?: import("../sessions/compactor.js").LiveSummary | null) => Promise<{ history: any[], ahead?: any[], id: number, fromTurn: number, toTurn: number, kind: string, method: string, note: string } | { error: string, covered?: boolean }>) | null} [earlier]  a session's own turn: the sessions service's hand for room in the
 *   whole chat while the turn runs (HarnessV4_Tasks C33); `ahead`, for a turn that answers a pause, every message ahead
 *   of the reply that asked
 * @property {import("../../core/tokens.js").BlockWeights | null} [weights]  a session's own turn: the sessions' keeper of
 *   what the composed body's blocks weigh (`createBlockWeights`), which the turn's estimate and the loop weigh them by
 * @property {{ from: string, text: string } | null} [handover]  a session's own turn as it moved to the loop from a coding
 *   agent: what stands, said with its first request (sessions/reattach.js `handoverFor`)
 * @property {{ messages: any[], fresh: boolean, joins: boolean } | null} [resumeAhead]  a session's own turn that answers the loop's
 *   pause: every message ahead of the reply that asked, as the composition sends it, and whether the chat was compacted
 *   since the pause (pipeline/context.js `resumeAhead`)
 * @property {{ messages: any[], work: any[], round: number, kept?: import("./loop.js").TurnKept | null, moved?: boolean } | null} [goesOn]
 *   a session's own turn that goes on after its failed try: its history and the try's message as the composition sends
 *   them, the try's work as the archive keeps it, its last finished round, what the try held of its own, and whether
 *   its send made room in the earlier turns (pipeline/context.js `goesOn`)
 * @property {import("../../core/turn-by.js").TurnBy | null} [by]  a session's own turn: who began it, where it is not the
 *   person (core/turn-by.js)
 * @property {boolean} [unattended]  a session's own turn nobody is at the page for (pipeline/context.js `unattended`)
 * @property {import("../pipeline/context.js").SwitchHook | null} [switching]  a session's own turn: a change of the
 *   chat's model or effort made while it runs, as the person chose to take it (sessions/service.js `switchHook`)
 * @property {{ ttlMs: number, until: number } | null} [warmCache]
 * @property {string | null} [lastEndedOn]  a session's own turn: the name the newest turn its history holds ended on, at
 *   its level (pipeline/context.js `lastEndedOn`)
 */

/** Where the model name `agent/<model>` points, or null when the name is not the loop's. @param {string} name */
export function parseAgentModel(name) {
  const m = /^agent\/(.+)$/.exec(String(name || ""));
  return m ? { model: m[1] } : null;
}

/**
 * The agentLoop config for one turn: the session document's `loop` section (HarnessV2 §5.2) over the global config,
 * in the config's own field names so the rest of the turn reads one shape. A document knob that is null or absent
 * leaves the global value; `tools` (the per-tool switches) exists only in the document.
 * @param {any} global  `cfg.agentLoop`
 * @param {any} doc  the effective document's `loop` section, or null
 */
export function loopConfig(global, doc) {
  const g = global || {};
  if (!doc || typeof doc !== "object") return g;
  const pick = (v, fallback) => (v === null || v === undefined ? fallback : v);
  const lp = doc.learnedPermissions || {};
  return {
    ...g,
    permissions: pick(doc.permissions, g.permissions),
    readerModel: pick(doc.readerModel, g.readerModel),
    treeSnapshots: pick(doc.treeSnapshots, g.treeSnapshots),
    // A document cap wins, 0 included; null takes the global (resultCapOf).
    resultCapChars: resultCapOf(doc, g),
    // `enabled: false` (document only) switches learned permissions off whole: nothing learned, no confirmed rule
    // applied, the gate asks every time. The global's "0 approvals" keeps confirmed rules working and learns nothing.
    learnedPermissions: {
      ...(g.learnedPermissions || {}),
      afterApprovals: pick(lp.afterApprovals, g.learnedPermissions?.afterApprovals),
      enabled: lp.enabled !== false,
    },
    tools: doc.tools && typeof doc.tools === "object" ? doc.tools : null,
  };
}

/**
 * The permission mode in force, asked at each call (HarnessV3-AtHome AH-F1): the loop's, and a harness session's coding
 * agent's requests (HarnessV3-ACP AC3-2). A mode the request names (`header`) is the request's: a client's header, a
 * sub-agent that only reads or its fixed launch (`fixed`). Otherwise it is the session's, read from its document as it
 * stands — the way situate read this request's — over the config as it stands: a switch made while the turn works,
 * waits on the developer or runs a sub-agent reaches the next call. Another machine's agents' chat (`device`: the id
 * of the agents' device that started it, `meta.agentDevice`) runs Auto as Edit unless that device's grant `unasked`,
 * or Full control, which holds it, is on in `devices` as it stands (services/devices.js `heldGrant`): a switch of it
 * reaches the next call too.
 * A run its launch holds to reading (`readsAs`: a sub-agent that may only read, the lead of a team that changes no file) runs
 * read-only, and reads where the mode it reads under lets a read land (`readsNow`, the owner's of 11-26: a Reviewer the
 * person fired from the Agents tab could read nothing outside its folder): the launching turn's mode where it fixed one,
 * else the session's as it stands. Any other run reads under its own mode.
 * @param {{ config: () => any, archive: any, chain: string | null, sit: any, header: unknown,
 *   devices?: import("../../services/devices.js").DeviceStore | null, device?: string | null, readsAs?: string | null }} o
 *   `sit`: memory's situate result for the request, whose settings stand in when the session's document can't be read;
 *   `readsAs`: left out for a run its launch does not hold to reading, null for one that reads under the session's mode
 */
export function sessionMode({ config, archive, chain, sit, header, devices = null, device = null, readsAs = undefined }) {
  const asked = String(header || "").trim();
  const fixed = asked ? permissionMode(asked) : null;
  /** The session's document as it stands, read the way situate read this request's. */
  const docNow = () => {
    const resolved = chain && archive ? resolveChainSettings(archive, config(), chain) : null;
    return resolved ? requestDocument(resolved, !!sit?.composed) : sit?.settings || null;
  };
  /** @param {import("./prompt.js").PermissionMode | null} named */
  const modeOf = (named) => {
    const mode = named || permissionMode(loopConfig(config().agentLoop || {}, docNow()?.loop || null).permissions);
    return mode === "auto" && device !== null && !heldGrant(devices?.get?.(device), "unasked") ? "edit" : mode;
  };
  const modeNow = () => modeOf(fixed);
  const held = readsAs !== undefined && fixed === "read-only";
  const readsNow = held ? () => modeOf(readsAs ? permissionMode(readsAs) : null) : modeNow;
  return { fixed, docNow, modeNow, readsNow, held };
}

/**
 * The project's learned permissions (WP-L) for one chat, as the gate reads them: whether a confirmed one covers a call,
 * a yes counted towards one, and the always-allow still waiting for a call's shape. They live in memory's archive, per
 * project: null without memory, without a project for the chat, or with `loop.learnedPermissions.enabled` off.
 * @param {{ archive: any, projectId: string | null | undefined, chainId: string | null, loop: any }} o  `loop`: the
 *   turn's agentLoop config (`loopConfig`)
 */
export function projectPermissions({ archive, projectId, chainId, loop }) {
  if (!archive || !projectId || projectId === "none" || loop.learnedPermissions?.enabled === false) return null;
  const learned = createLearnedPermissions({ archive, threshold: loop.learnedPermissions?.afterApprovals ?? 5 });
  return {
    allowed: (/** @type {string} */ name, /** @type {any} */ input) => !!learned.allowedBy({ projectId, tool: name, input }),
    recordAllow: (/** @type {string} */ name, /** @type {any} */ input) => learned.recordAllow({ projectId, chainId, tool: name, input }),
    offered: (/** @type {string} */ name, /** @type {any} */ input) => learned.offeredFor({ projectId, tool: name, input }),
  };
}

/**
 * The tools the document switched off: the names set `false` in `loop.tools`, in the schema's order (so the toolset
 * key and the prompt line are the same bytes for the same choice). Unknown names are ignored.
 * @param {any} tools  `loop.tools`, or null
 * @returns {string[]}
 */
export function disabledTools(tools) {
  if (!tools || typeof tools !== "object") return [];
  return LOOP_TOOL_NAMES.filter((n) => tools[n] === false);
}

/**
 * The folder as the filesystem knows it: symlinks and junctions resolved, so a link under an allowed root that
 * points elsewhere is judged by where it points. A folder that does not exist keeps its lexical form.
 * @param {string} p
 */
export function realFolder(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/**
 * The network share a path names on Windows, as `\\host\share` lower-cased — from `\\host\share\…`, `//host/share/…`
 * and the long forms `\\?\UNC\host\share\…` and `\\.\UNC\host\share\…` alike — or "" for a path on this machine: a
 * drive's, its device form (`\\?\C:\…`), and every path anywhere but Windows, where `//host` names no other computer.
 * Any other path that opens with two separators is another computer's too, keyed by its first two names.
 * @param {string} p
 */
export function networkShare(p) {
  if (process.platform !== "win32") return "";
  const s = String(p || "").trim().replace(/\//g, "\\");
  if (!s.startsWith("\\\\")) return "";
  const parts = s.slice(2).split("\\");
  if (parts[0] === "?" || parts[0] === ".") {
    if (/^[a-z]:$/i.test(parts[1] || "")) return "";
    if (/^unc$/i.test(parts[1] || "")) parts.splice(0, 2);
  }
  return `\\\\${parts[0] || ""}\\${parts[1] || ""}`.toLowerCase();
}

/** Whether a listed root names the network share `share` (`networkShare`). @param {string} share @param {string[]} roots */
const shareNamed = (share, roots) => roots.some((r) => networkShare(String(r || "")) === share);

/** Whether Filament's listener is open beyond this machine: its host is none of this machine's own (`loopbackHost`). @param {any} cfg */
const exposedListener = (cfg) => !loopbackHost(cfg?.server?.host);

/**
 * Why the folder rules keep a path on another computer's share (`networkShare`) out before the disk is asked of it, or
 * null where it may be asked — a path on this machine always may. With roots listed, a share no root names is outside;
 * with none listed, a listener open beyond this machine refuses every folder, and a share's refusal comes before
 * anything asks it; with none listed on this machine's own listener, a share the person picks is a folder like any
 * other. Windows answers for a share by signing in to its computer as the person, so a share kept out is never asked —
 * neither what is there nor whether it is.
 * @param {any} cfg @param {string} p
 * @returns {"outside" | "exposed" | null}
 */
export function shareKeptOut(cfg, p) {
  const share = networkShare(p);
  if (!share) return null;
  const roots = (Array.isArray(cfg?.agentLoop?.roots) ? cfg.agentLoop.roots : []).map(String).filter(Boolean);
  if (roots.length) return shareNamed(share, roots) ? null : "outside";
  return exposedListener(cfg) ? "exposed" : null;
}

/**
 * Whether `cwd` lies under one of `roots`: both sides resolved through the filesystem (see `realFolder`), then a
 * path-prefix test, case-insensitive on Windows. A filesystem root (`/`, `C:\`) is a legal root. Empty roots allow
 * any folder; with roots listed, a folder on a network share no root names lies under none, judged without asking the
 * share, and a root whose share does not answer holds none while it does not.
 * @param {string} cwd @param {string[]} roots
 */
export function underRoots(cwd, roots) {
  if (!roots.length) return true;
  const share = networkShare(cwd);
  if (share && !shareNamed(share, roots)) return false;
  const norm = (p) => {
    let r = realFolder(p).replace(/[\\/]+$/, "");
    if (!r || /^[a-zA-Z]:$/.test(r)) r += sep; // "/" and "C:\" lose their only separator above; a bare "C:" is a drive, not a folder
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  const c = norm(cwd);
  return roots.some((r) => {
    // A root on a share that does not answer (folder-there.js `folderHung`) holds no folder meanwhile, and is not
    // resolved here: the look would hold the server's thread as long as the share, for every folder judged.
    if (folderHung(String(r || ""))) return false;
    const base = norm(String(r || ""));
    return c === base || c.startsWith(base.endsWith(sep) ? base : base + sep);
  });
}

/**
 * Why Filament's agent could not work in a folder not made yet (a new worktree's, HarnessV4_Git_Plan GWC-107), in words;
 * null where it could: under a listed `agentLoop.roots` entry, or anywhere while none is listed (the folder it is made
 * from passed the fence already).
 * @param {any} cfg @param {string} folder
 * @param {{ from?: string }} [o]  `from`: the folder it is made from (a worktree's repository's)
 * @returns {string | null}
 */
export function newFolderRefusal(cfg, folder, { from = "" } = {}) {
  const roots = (Array.isArray(cfg?.agentLoop?.roots) ? cfg.agentLoop.roots : []).map(String).filter(Boolean);
  // A folder made from a copy is under the copies folder, a root of its own as `folderVerdict` says — for what is made
  // from a copy alone (the security re-read of 11-11): one made from a folder of the person's is under the roots
  // listed, or under none.
  const copies = roots.length && from && underRoots(from, [copiesRootOf()]) ? [copiesRootOf()] : [];
  return underRoots(folder, [...roots, ...copies]) ? null : `${folder} would not be under any folder listed in agentLoop.roots`;
}

/**
 * Whether work may happen in `cwd` under this configuration — the one judgement the loop and the admin surface's
 * folder-reading rows (files, git, changes) share: the folder exists, it lies under a listed root as the filesystem
 * resolves it, and with no roots listed the listener is private to this machine. A folder on a network share the rules
 * keep out is refused before anything asks the disk (`shareKeptOut`), its `root` as written. `why` names the failing
 * check so a caller can say it in its own words; `root` is the folder as resolved.
 * @param {any} cfg
 * @param {string} cwd
 * @param {{ person?: boolean, copy?: string, gone?: boolean, worker?: string }} [o]  `person`: judged for a chat of this machine's person — its start, its turn, a
 *   folder it adds —, for which Filament's copies folder is no root: another machine's agents' chats work there, and a
 *   row that reads a folder reads theirs too (the security re-read of 11-11: it was a root for every chat). `copy`: the
 *   one copy there placed for the person's own chat (services/copies.js `owned`), a root for that chat alone. `gone`:
 *   the caller asked the folder off the thread and found it not there — "missing" with no stat of its own
 * @returns {{ ok: true, root: string, why: null } | { ok: false, root: string, why: "empty" | "missing" | "outside" | "exposed" }}
 */
export function folderVerdict(cfg, cwd, { person = false, copy = "", gone = false, worker = "" } = {}) {
  const al = cfg?.agentLoop || {};
  const roots = (Array.isArray(al.roots) ? al.roots : []).map(String).filter(Boolean);
  const c = String(cwd || "").trim();
  if (!c) return { ok: false, root: "", why: "empty" };
  const kept = shareKeptOut(cfg, c);
  if (kept) return { ok: false, root: resolve(c), why: kept };
  // Asked off the server's thread already and found not there (folder-there.js `folderThere`): no stat of it here,
  // which a link to a share that went away may hold as long as the share does (x54, the hunt on x34).
  if (gone) return { ok: false, root: c, why: "missing" };
  let isDir = false;
  try {
    isDir = statSync(c).isDirectory();
  } catch {}
  if (!isDir) return { ok: false, root: c, why: "missing" };
  const root = realFolder(c);
  // Filament's copies folder, where another machine's agents work in a copy of their project (services/copies.js), is
  // one more root where roots are listed: it holds none of the person's folders, and no chat of the person's works in it
  // but the one in a copy placed for it (`copy`), there alone.
  const more = !roots.length ? [] : !person ? [copiesRootOf()] : copy ? [copy] : [];
  const source = worker && verificationSource(root, worker);
  if (source ? !folderVerdict(cfg, source, { person, copy }).ok : !underRoots(root, [...roots, ...more])) return { ok: false, root, why: "outside" };
  if (!roots.length && exposedListener(cfg)) return { ok: false, root, why: "exposed" };
  return { ok: true, root, why: null };
}

/**
 * What a place that takes a folder — a chat's create, its check and the Start's draft, a crafter chat, Add project, a
 * new Space's folder, Everything's — answers for one `folderVerdict` finds outside the roots agentLoop.roots lists, a
 * network share no listed root names among them: one sentence wherever it is said.
 * @param {string} folder  as the request named it
 */
export const outsideRootsWords = (folder) => `${folder} is not under any folder listed in agentLoop.roots: add it there (Settings → Agent loop), or pick a folder under one`;

/**
 * What Filament says where it listens beyond this machine and agentLoop.roots lists no folder — as it starts, and in
 * Settings. That setup works: a coding agent works in whatever folder a request names, another computer's request too,
 * while Filament's own agent works in none. "" where the listener is this machine's alone, or roots are listed.
 * @param {any} cfg
 */
export function exposedWords(cfg) {
  const roots = (Array.isArray(cfg?.agentLoop?.roots) ? cfg.agentLoop.roots : []).map(String).filter(Boolean);
  if (roots.length || !exposedListener(cfg)) return "";
  return `Filament listens on ${cfg?.server?.host || "every address"}, beyond this machine, and agentLoop.roots lists no folder: a coding agent works in whatever folder a request names, another computer's request too, and Filament's own agent works in none. List the folders agents may work in under agentLoop.roots (Settings → Agent loop).`;
}

/**
 * What a turn of another machine's agents' chat without Full control says where its folder is one their fence refuses
 * (deps.js `agentsFolder`): the fence's words, and the way on. One answer for Filament's own loop and a coding agent's turn.
 * @param {string} why
 */
export const fencedFolderWords = (why) =>
  `${why}. This chat of another machine's agents works there no more without Full control: start another in a project's folder, or switch Full control on for their device again. Nothing ran.`;

/**
 * What a turn says where `folderVerdict` refuses a folder — one that is not there (a worktree removed, a folder moved),
 * outside the roots, or none listed on an exposed listener: its words to the person and its record's note. One answer
 * for Filament's own loop and a coding agent's turn; null for a folder an agent may work in, or no folder named.
 * @param {any} cfg @param {string} cwd  as the request named it @param {ReturnType<typeof folderVerdict>} verdict
 * @returns {{ text: string, note: string } | null}
 */
export function folderRefusalOf(cfg, cwd, verdict) {
  if (verdict.why === "missing") return { text: `The working folder does not exist on this machine: ${cwd}. Nothing ran.`, note: "the working folder does not exist" };
  if (verdict.why === "outside")
    return {
      text: `The working folder ${cwd}${verdict.root !== resolve(cwd) ? ` (really ${verdict.root})` : ""} is not under any folder listed in agentLoop.roots, so nothing ran. Add it there (Settings → Agent loop) to allow it.`,
      note: "the working folder is outside agentLoop.roots",
    };
  if (verdict.why === "exposed")
    return {
      text: `agentLoop.roots is empty while Filament listens on ${cfg.server.host}: with an exposed listener the agent may only work in folders you list. Nothing ran.`,
      note: "empty roots on an exposed listener",
    };
  return null;
}

/** Why an added folder is left out, by `folderVerdict`'s word. */
const ADDED_LEFT = Object.freeze({
  empty: "an empty path",
  missing: "it does not exist on this machine",
  outside: "it is not under any folder agentLoop.roots lists",
  exposed: "agentLoop.roots is empty while Filament listens beyond this machine",
});

/**
 * The chat's added folders (`loop.addedFolders`, HarnessV4_Overnight_Plan OV-D21) that pass as the working folder does
 * (`folderVerdict`), each as the filesystem resolves it, once; the others with why, in words, for the record. One
 * judgement for Filament's own agent and for a coding agent's session.
 * @param {any} cfg @param {unknown} list @param {{ person?: boolean }} [o]  as `folderVerdict` takes it
 * @returns {{ folders: string[], left: string[] }}
 */
export function addedFoldersOf(cfg, list, o = {}) {
  /** @type {string[]} */
  const folders = [];
  /** @type {string[]} */
  const left = [];
  for (const f of Array.isArray(list) ? list : []) {
    if (typeof f !== "string" || !f.trim()) continue;
    const v = folderVerdict(cfg, f.trim(), o);
    if (!v.ok) left.push(`${f.trim()} (${ADDED_LEFT[v.why]})`);
    else if (!folders.some((x) => (process.platform === "win32" ? x.toLowerCase() === v.root.toLowerCase() : x === v.root))) folders.push(v.root);
  }
  return { folders, left };
}

/**
 * The added folders of another machine's agents' chat without Full control that their fence lets it read
 * (`deps.agentsFolder`), each other one said on the turn's record. One judgement for Filament's own agent and a coding
 * agent's session. @param {string[]} folders @param {(folder: string) => string | null} refused @param {{ changes?: string[], priorChanges?: string[] }} rec
 */
export function fencedAdded(folders, refused, rec, key = /** @type {"changes" | "priorChanges"} */ ("changes")) {
  return folders.filter((f) => {
    const why = refused(f);
    if (why) (rec[key] ||= []).push(`agent: an added folder is left out — ${f} (another machine's agents' fence keeps it: ${why})`);
    return !why;
  });
}

/**
 * The top folders of the working folder's repository's other worktrees, as `git worktree list --porcelain` names them
 * (places.js `listWorktrees`) — Filament's helper copies in its git folder among them, which `worktreesOf` leaves out
 * — that pass as the working folder does (`folderVerdict`), each as the filesystem resolves it, once: what a run that
 * only reads reads besides (the owner's of 11-09: a Reviewer was refused `git -C <worktree> status` and `du` on the
 * repository's own worktrees, so it could not size or status them). None where git cannot list them.
 * @param {any} cfg @param {string} root  the working folder, as `folderVerdict` resolved it
 * @param {{ person?: boolean }} [o]  as `folderVerdict` takes it
 * @returns {Promise<string[]>}
 */
export async function worktreeReadsOf(cfg, root, o = {}) {
  const key = (/** @type {string} */ p) => (process.platform === "win32" ? p.toLowerCase() : p);
  try {
    const listed = await listWorktrees(root);
    if (!listed.ok) return [];
    /** @type {string[]} */
    const folders = [];
    for (const w of listed.all) {
      if (w.bare || w.prunable !== null) continue;
      const v = folderVerdict(cfg, w.path, o);
      if (v.ok && key(v.root) !== key(root) && !folders.some((x) => key(x) === key(v.root))) folders.push(v.root);
    }
    return folders;
  } catch {
    return [];
  }
}

/**
 * The agent loop's wiring, built once per app: the paused turns it keeps and the internal call its ticks make.
 * @param {AppDeps} deps
 */
export function createAgentLoopTurn(deps) {
  const { config, log, usage, ops, events, memory, finish, destination, runs, liveWords, agentHeartbeatMs } = deps;
  const parks = createParks({ stopLook: (look) => void deps.secondLook?.stop(look.chain, look.agent) });
  setInterval(() => parks.sweep(), 600_000).unref?.();
  const internalCall = createInternalCall({ config, log, ...(deps.selfBase ? { selfBase: deps.selfBase } : {}) });
  // The sessions' Environment sections (HarnessV3-SystemPrompt SP-D2), each captured once and then the same bytes every
  // turn. Without a capture (a composition that hands none in) the prompt has no Environment section.
  const environments = deps.environment ? createEnvironmentKeeper({ capture: deps.environment }) : null;
  // What each agent has seen of the files `write` may overwrite (HarnessV3-Tools TL-D7): one map per session and agent,
  // across its turns.
  const sightingsOf = createSightingsKeeper();
  // The sessions' MCP servers (§5.7), connected once and kept warm between turns; closed when idle or with the app. A
  // signed-in server's token comes from Filament's sign-ins with each request (HarnessV4_Settings_Plan HS-7, HC-146).
  // One that did not connect is not asked again by the next turns for a while (the slowness of 11-01: each turn waited
  // out its connect before its first request).
  // One down as a chat begins is named as it last listed itself, kept past this run (services/mcp-listings.js).
  const mcpPool = createMcpPool({ log: (level, msg) => log(level, msg), auth: deps.mcpSignIns?.auth || null, failedWaitMs: MCP_FAILED_WAIT_MS, keepListed: true, kept: deps.mcpListings || null });
  /** The folder each pooled connection's server was last given as its roots, so a turn in another tells it they changed (g-asks). @type {WeakMap<object, string>} */
  const mcpRootsTold = new WeakMap();
  // The language servers the lsp tool asks (the owner's LSP of 11-04): one per folder and server, started at an agent's
  // first ask there and shared by every chat working in it; closed when idle or with the app.
  const lspPool = deps.lspPool || createLspPool({ log: (level, msg) => log(level, msg) });
  // What is still open in each chat (agent/still-open.js): the app's, else one over the registry and memory's archive.
  const stillOpen = deps.stillOpen || createStillOpen({ registry: deps.subagents || null, archive: () => /** @type {any} */ (memory)?.archive || null });
  /** The loop's turns in flight, by their request's id: each one's hang-up, and its end, its record closed (`cutAll`). @type {Map<string, { cut: AbortController, ended: Promise<void> }>} */
  const inFlight = new Map();

  // The preview and the turn must agree on which session switches can actually change a tool.
  function toolOffer({ cfg, model, al, chain, composed, archive, visuals, remoteAccess, host, resume, webDoc }) {
    const sessionOff = disabledTools(al.tools);
    const artifacts = deps.artifacts && chain && artifactsMakeHere({ composed, host });
    const spaceProject = deps.space && chain && !host?.self ? spaceProjectOf(deps.space, chain) : null;
    const flowHere = !host && composed ? flowAtOf(deps.flow, chain) : null;
    const threadHere = !host && !remoteAccess && composed ? threadAtOf(deps.thread, chain) : null;
    const comeBackOffered = !host && composed && !!chain;
    const toolsSaid = host?.fork ? null : modelCapsFor(cfg, model)?.tools || null;
    const wordsOnly = !!toolsSaid && !toolsSaid.available;
    // Worker cards can remove tools. An orchestrator's switches apply at call time to preserve the prefix.
    const off = wordsOnly ? [...LOOP_TOOL_NAMES] : [...new Set([
      ...sessionOff, ...(host ? SUBAGENT_OFF : []), ...(host ? cardOffTools(host.card?.toolsOff) : []),
      ...(remoteAccess === "fenced" ? AGENTS_CHAT_OFF : []), ...(remoteAccess ? [SECRET] : []),
      ...(visuals ? [] : [SHOW_VISUAL]), ...(artifacts ? [] : [ARTIFACT]), ...(spaceProject ? [] : [SPACE]),
      ...(flowHere ? [] : [FLOW_NAME]), ...(threadHere ? [] : [THREAD]),
    ])];
    const graphChain = !host && !wordsOnly && deps.graphs && composed && chain && archive?.getChain ? chain : null;
    const web = webDoc ? { fetch: webDoc.fetch === true, search: webDoc.search === true } : null;
    // Hold the parked reader across default changes, but respect a chat edit made while the turn waited.
    const pin = resume && chain && composed ? archive?.metaOf?.(chain, ["loopPrefix"])?.loopPrefix : null;
    const parked = resume && !pin?.written?.edits?.["loop.readerModel"];
    const reader = off.includes("delegate_read") ? "" : parked ? resume.paused.readerModel : String(al.readerModel || "").trim();
    const problem = reader && !parked ? parseAgentModel(reader)
      ? { why: "it is the agent loop itself" } : plainModelProblem(cfg, reader, destination) : null;
    const readerModel = problem ? "" : reader;
    const tools = (extra = {}) => wordsOnly ? Object.freeze([]) : loopToolArgs({
      disabled: off, delegateRead: !!readerModel, web, graph: !!graphChain, comeBack: comeBackOffered, ...extra,
    });
    return { tools, sessionOff, artifacts, spaceProject, flowHere, threadHere, comeBackOffered, toolsSaid, wordsOnly,
      off, graphChain, web, readerModel, readerProblem: problem && { reader, why: problem.why } };
  }

  /**
   * One turn of the loop, among those in flight until it has ended: its record is closed by then (`cutAll`).
   * @param {AgentTurnArgs} args
   */
  async function turn(args) {
    const id = String(args.rec?.id ?? "");
    /** @type {() => void} */
    let ended = () => {};
    if (id && args.clientAbort) inFlight.set(id, { cut: args.clientAbort, ended: new Promise((r) => (ended = () => r(undefined))) });
    try {
      return await runTurn(args);
    } finally {
      inFlight.delete(id);
      ended();
    }
  }

  /** @param {AgentTurnArgs} args */
  async function runTurn({ agent, format, body, rec, res, inboundHeaders, clientAbort, memState, composed, runEvents = false, workerChoices = false, earlier = null, weights = null, handover = null, resumeAhead = null, goesOn = null, by = null, unattended = false, switching = null, warmCache = null, lastEndedOn = null }) {
    /** When this request began: its outcome's time (M7-D48). */
    const startedAt = Date.now();
    /** Why its request was cut: Filament's stop (`cutAll`), else its client's hang-up. */
    const goneWords = () => (cutByStop(clientAbort?.signal) ? STOP_CUT_WHY : "client disconnected");
    const cfg = config();
    // The session the turn's own tools ride and its bookkeeping is kept on — its graph, artifacts, pictures, browser,
    // pause, Environment: memory's chain where its prepare names it, else the session the request belongs to — where
    // memory left the turn out (D4 of 11-01), or its prepare failed before it opened the turn. What memory keeps — the
    // turn's row, which a chat Memory settings leave out keeps too, its outcome, its recall — reads `memState.prep`.
    const sessionChain = memState?.chain || null;
    // The loop's knobs: the settings this request runs under (HarnessV2 §5.2; on `sit.settings`, a harness session's
    // whole document or the knobs an outside client's session chose — situate) over the global agentLoop config — a
    // knob they leave null or out falls to the config. Every document read below keeps that rule.
    const al = loopConfig(cfg.agentLoop || {}, memState?.sit?.settings?.loop || null);
    const rules = rulesFrom(memState?.sit?.settings || null);
    // Its rules on reading: grep searches and glob lists no file they refuse a read of (core/read-rules.js).
    const readFence = readRules(rules);
    // `privacy.redact`: applied where outside text enters the turn — by each source (a hand, MCP, the web) before its
    // own cut, so the cap archives the redacted whole; the files handed to the reader; a hook's note — so no model
    // reads what it names.
    const redact = redactorOf(memState?.sit?.settings?.privacy?.redact);
    const model = agent.model;
    const stream = body.stream === true;
    /** A refusal the developer reads in chat, not an error toast: the turn ran nothing and says why. @param {string} text */
    const refuse = (text, note) => {
      usage.firstByte(rec);
      replyLocally(res, { format, stream, requestId: rec.id, msg: localReply(format, { model: body.model, text, now: Date.now() }) });
      finish(rec, { status: "ok", httpStatus: 200, tokens: { input: 0, output: 0 }, cost: 0, local: true, changes: [note] });
      // The refusal is the turn's answer: archived as its final and marked as Filament's own words (no model was
      // called), so a reload shows it instead of "no reply was recorded" and no seed hands it to a model as history.
      // A turn that goes on after its failed try (`goingOn`) is refused before it goes on: the try stands failed in its
      // row, its work and failure as they were, so a Retry goes on from it once the refusal no longer holds — and what
      // the try was shown is judged by no words of Filament's.
      if (memState?.prep?.turn && !goingOn) {
        try {
          memory.afterReply({ chainId: memState.prep.chain, turnId: memState.prep.turn, requestId: rec.id, finalMessage: { role: "assistant", content: [{ type: "text", text }] }, replyText: text, outputChars: text.length, injectedIds: memState.prep.ids || [], trace: null });
          /** @type {any} */ (memory).archive?.mergeTurnMeta?.(memState.prep.turn, { command: true });
          if (rec.memory) rec.memory.command = true;
        } catch (/** @type {any} */ e) {
          log("warn", `${rec.id} memory bookkeeping failed: ${e.message}`);
        }
      }
    };
    /** @param {number} status @param {string} message */
    const reject = (status, message) => {
      sendJson(res, status, errorBody(format, status, message));
      finish(rec, { status: "error", httpStatus: status, error: message });
    };
    // Host mode: the registry launched this request as a sub-agent's run and says what the run is. The header is
    // house-only, so a client cannot claim it.
    const registry = deps.subagents || null;
    const looks = deps.secondLook || null;
    const saId = String(inboundHeaders["x-filament-subagent"] || "");
    const host = saId ? registry?.hostOf(saId) || null : null;
    if (saId && !host) return reject(409, `no sub-agent ${saId} is waiting for its run`);
    // A turn nobody watches — one the person did not begin, one sent unattended, a sub-agent's run — ends an MCP call of
    // a server with no clock of its own once the server falls silent long enough (core/call-clock.js `unwatchedClock`).
    const callIdle = unwatchedClock({ by, unattended, sub: !!host }, deps.unwatchedCallMs);
    // The card the chat runs as (`model.meta`): an orchestrator preset, or a worker card as a Custom agent (the owner's of
    // 12-11), on a plain chat turn (never a sub-agent's). Fail closed to read-only if the referenced card is missing
    // (deleted) or the chat was started as a shared-folder read-only orchestrator (`meta.readOnlyMeta`); a read-only
    // orchestrator holds its turns to reading, while a Custom agent's level is no limit: the chat's mode decides.
    const metaTag = !host ? sessionMetaOf(memState?.sit?.settings) : null;
    const metaCard = metaTag ? deps.agentCards?.find(metaTag) || null : null;
    const activeMeta = metaCard;
    const pinnedReadOnly = !!(sessionChain && /** @type {any} */ (memory).archive?.metaOf?.(sessionChain, ["readOnlyMeta"])?.readOnlyMeta);
    if (metaTag && !activeMeta) (rec.changes ||= []).push(`agent: the agent "${metaTag}" the chat runs as was not found: holding this turn to reading`);
    const metaReadOnly = (activeMeta?.meta === true && activeMeta.may === "read") || (!!metaTag && !activeMeta) || pinnedReadOnly;
    // The backing model must be a plain model with a route: the loop behind the loop, or a coding agent (which runs
    // its own tools), would recurse or double up. The reader behind delegate_read is held to the
    // same rule; failing it, the tool is left out rather than the turn refused.
    if (parseAgentModel(model)) return reject(400, `"${body.model}": the agent loop cannot run itself — name a plain model, e.g. agent/<model>`);
    const backing = plainModelProblem(cfg, model, destination);
    if (backing) return reject(backing.status, `"${body.model}": ${backing.why}`);
    // The client's conversation names the parked turn; a chain named by id (the harness's sessions) is the name
    // itself; a client that sends neither gets a turn that cannot pause.
    const conversationId = clientConversationId(inboundHeaders);
    const chainRef = chainRefOf(inboundHeaders);
    // A sub-agent rides its session's chain but parks nothing there (it never pauses) and resumes nothing of it; its
    // MCP servers are the session's own, kept warm under the session's key.
    const poolKey = chainRef ? `chain:${chainRef}` : conversationId || `nosession:${rec.id}`;
    const sessionKey = host ? `subagent:${host.id}` : poolKey;
    // The session its model calls name, where it is one that lasts (core/conversation.js `SESSION_HEADER`).
    /** @type {Record<string, string>} */
    const sessionNamed = host || chainRef || conversationId ? { [SESSION_HEADER]: sessionKey } : {};
    const pendKey = `${sessionKey}|agent`;
    // Resume: the newest user message answers the parked question or permission, in the folder the question was asked
    // in — a header that names another does not move a half-finished round. The mode is the one in force at each call
    // (HarnessV3-AtHome AH-F1); the harness marks the answer that is the permission switch itself with a house header.
    // A park its session no longer holds — the person went on with a coding agent, or a rewind took its turn away — is
    // let go: this message answers nothing.
    const archiveOf = /** @type {any} */ (memory).archive || null;
    const parked = host ? null : parks.take(pendKey, (asked) => !sessionChain || (!archiveOf?.metaOf && !archiveOf?.getChain) || (archiveOf.metaOf ? archiveOf.metaOf(sessionChain, ["paused"])?.paused?.requestId : archiveOf.getChain(sessionChain)?.meta?.paused?.requestId) === asked);
    const modeSwitch = String(inboundHeaders["x-filament-mode-switch"] || "") === "1";
    // A waiting permission runs on the person's press alone (the owner's rule: nothing reads their words for a yes) — the
    // harness's card says it by a house header a client cannot send, 1 for Allow and 0 for Deny, whose words never run
    // it, /allow among them; a message with no press — a client that draws no card — runs it as /allow, alone.
    const press = String(inboundHeaders["x-filament-allow"] || "");
    /** @param {string} answer */
    const allowOf = (answer) => press === "1" || (press !== "0" && isAllowCommand(answer));
    // Filament's no for the person to a permission card nobody answered in its wait (core/card-wait.js): how long it
    // waited, by a house header; its call is refused in Filament's words, never as the person's.
    const lapsedMs = press === "0" ? Math.max(0, Number(inboundHeaders["x-filament-lapsed"]) || 0) : 0;
    /** @type {{ paused: PausedTurn, answer: string, allow: boolean, modeSwitch: boolean, lapsed?: number } | null} */
    let resume = null;
    let compactedPause = -1;
    /** The paused turn so far: the resumed turn waits on the background launches it made that still run, as it did
     *  (HarnessV3-Views V6-17), and counts what they spent as its own, with its runs (the bug report's L10). No
     *  sub-agent outlives the process, so a pause resumed from the archive has none.
     *  @type {import("./subagents.js").TurnSoFar | null} */
    let soFar = null;
    if (parked) {
      const answer = newestUserText(format, body);
      resume = { paused: parked.paused, answer, allow: allowOf(answer), modeSwitch, ...(lapsedMs && parked.paused.kind === "permission" ? { lapsed: lapsedMs } : {}) };
      soFar = parked.soFar;
      // The chat was compacted since the pause — at this message's send, on its card, by Compact now —: what stands
      // ahead of the reply that asked is the compaction's, as the composition sends it, not the conversation the turn
      // paused with, which would carry the history whole past the room made (the owner's GLM chat of 11-26: a resumed
      // turn went on from ≈459,000 tokens after its send had compacted the chat). Otherwise the paused conversation goes
      // on as it was, the bytes the provider's cache holds.
      // The reply that asked and what follows it keep their words and calls; their thinking was bound to the
      // conversation before them, which the provider would refuse behind the new start, and goes.
      const p = parked.paused;
      if (resumeAhead?.fresh && p.workFrom != null && p.convo[p.workFrom]) {
        const convo = [...resumeAhead.messages.map((m) => structuredClone(m)), ...p.convo.slice(p.workFrom)];
        const from = resumeAhead.messages.length;
        compactedPause = from;
        resume = { ...resume, paused: { ...p, convo, baseLen: from, workFrom: from } };
        (rec.changes ||= []).push("agent: the chat was compacted while the turn waited for your answer: it goes on from the compaction, the reply that asked and what followed it as they were, their thinking left out");
      }
    }
    // A chain-addressed session outlives this process: its parked question is on the chain (HarnessV2 P2) — after a
    // restart, or a park let go whose question an undone rewind brought back — and the answer rebuilds the conversation
    // from the composed history plus the reply that was waiting. A park of a kind no turn pauses on (`PAUSE_KINDS`)
    // waits for nothing: this message starts a turn of its own.
    if (!resume && !host && chainRef && archiveOf?.metaOf) {
      const stored = archiveOf.metaOf(chainRef, ["paused"])?.paused;
      if (stored?.dangling && PAUSE_KINDS.includes(stored.kind) && stored.expires > Date.now()) {
        // What stands ahead of the reply that asked, as the session's composition sends it (`resumeAhead`); a client
        // with no such word sends its own history, whose last reply is the question's, which rides in the waiting reply.
        const history = resumeAhead ? resumeAhead.messages.map((m) => structuredClone(m)) : Array.isArray(body.messages) ? body.messages.slice(0, -1).map((m) => structuredClone(m)) : [];
        if (!resumeAhead && history.at(-1)?.role === "assistant") history.pop();
        const convo = [...history, stored.dangling];
        resume = {
          paused: { kind: stored.kind, convo, results: stored.results || [], pending: stored.pending, remaining: stored.remaining || [], round: stored.round || 0, plan: stored.plan || null, root: stored.root, readerModel: stored.readerModel || "", heard: stored.heard || [], subagentWrote: stored.subagentWrote || [], wrote: stored.wrote === true, unread: stored.unread || [], changed: stored.changed || [], spent: stored.spent || null, treeFrom: stored.treeFrom || null, treeWaiting: stored.treeWaiting || null, ...(stored.review ? { review: stored.review } : {}), ...(stored.look ? { look: stored.look } : {}), ...(stored.model ? { model: String(stored.model), upstream: stored.upstream == null ? null : String(stored.upstream) } : {}), baseLen: convo.length - 1, workFrom: convo.length - 1 },
          answer: newestUserText(format, body),
          allow: allowOf(newestUserText(format, body)),
          modeSwitch,
          ...(lapsedMs && stored.kind === "permission" ? { lapsed: lapsedMs } : {}),
        };
        (rec.changes ||= []).push("agent: resumed from the archived pause (this process kept no paused turn of it)");
      }
    }
    // A turn that goes on after its failed try (`goesOn`, the person's Retry; sessions service `goingOn`): the try's start
    // was its own, so it says, runs and snapshots nothing of a start again — no start's lines on its message, no
    // session-start or prompt hooks, no snapshot of the folder before it —, and goes on from the try's last finished
    // round, the request that failed asked again, its rounds numbered after the try's, from what the try held. The try's
    // work is the turn's own: the loop folds it at its line as it folds its own rounds, and the row keeps the turn's
    // work as the loop last held it (`setWork`). What is still open and due as it starts rides its first call's result
    // (`openOnCall`).
    const goingOn = !resume && !host && Array.isArray(goesOn?.messages) && goesOn.messages.length > 0 && Array.isArray(goesOn.work) && goesOn.work.length > 0 ? goesOn : null;
    /** This turn's start is its own: neither a resume nor a failed try's that goes on. */
    const anew = !resume && !goingOn;
    if (goingOn) (rec.changes ||= []).push(`agent: the turn goes on after its failed try, past round ${goingOn.round}: its work so far kept, the request that failed asked again`);
    // The pause this turn answers, and the reply that asked in it: that reply opens this turn's work, unless a
    // compaction mid-turn folds it into a summary.
    const asking = resume && resume.paused.workFrom != null ? { kind: resume.paused.kind, reply: resume.paused.convo[resume.paused.workFrom] } : null;
    // The turn that answers a pause takes it (HarnessV3-Views V6-12): the chain's pause is marked with this request,
    // and the transcript leaves it out while the request runs. The turn's end clears it or parks the next one; a
    // request that ends without that — Filament stopped mid-turn, a refusal below — leaves a mark no running request
    // answers to, and the pause waits again.
    if (resume && sessionChain && archiveOf?.mergeMeta) {
      try {
        const stored = archiveOf.metaOf ? archiveOf.metaOf(sessionChain, ["paused"])?.paused : archiveOf.getChain(sessionChain)?.meta?.paused;
        if (stored) archiveOf.mergeMeta(sessionChain, { paused: { ...stored, answeredBy: rec.id } });
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} the answered pause was not marked: ${e.message}`);
      }
    }
    // The working folder: from the client, else the project memory names — for a sub-agent with its own worktree, the
    // worktree the registry names (its request names the session's folder, its project). It must exist, and lie under
    // a listed root — or, with no roots listed, the listener must be private to this machine. Judged as the filesystem
    // sees it, so a link under an allowed root that points elsewhere is judged by where it points.
    const cwd = resume ? resume.paused.root : String(host?.workdir || inboundHeaders["x-filament-cwd"] || memState?.sit?.project?.cwd || "").trim();
    // Another machine's agents' chat (`meta.agentDevice`, sessions.js; a chat made from one keeps it, and its sub-agents
    // ride its chain) works in its folder in the mode it was sent with, else this machine's — Auto as Edit unless their
    // device may run without asking —, and reaches nothing else of the person's here (AGENTS_CHAT_OFF): no MCP server, no skill, and no machine
    // kept for this Filament's agents. `agentDevice`: the id of their device; null for any other chat. A meta that cannot
    // be read is read as theirs (`UNREAD_DEVICE`), as server.js and the agent tools read it (the xf-words2 hunt's).
    const agentDevice = (() => {
      const chat = sessionChain || chainRef;
      try {
        const id = chat ? archiveOf?.metaOf?.(chat, ["agentDevice"])?.agentDevice : null;
        return typeof id === "string" ? id : null;
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} remote: whether chat ${chat} was started by another machine's agents could not be read (${e?.message || e}): its turn runs as theirs`);
        (rec.changes ||= []).push("agent: whether another machine's agents started this chat could not be read: the turn runs as theirs, with what their chat is given alone");
        return UNREAD_DEVICE;
      }
    })();
    const agentsChat = agentDevice !== null;
    // Filament's copies folder is a root for their chat alone: a chat of this machine's person is judged without it
    // (`folderVerdict`'s `person`), its folder, the folders it adds and its repository's other worktrees alike — but for
    // the copy placed for it, where it was started (`deps.ownCopy`, services/copies.js `owned`).
    const whose = { person: !agentsChat, copy: agentsChat ? "" : deps.ownCopy?.(String(sessionChain || chainRef || "")) || "" };
    // A folder on a drive or share that does not answer is refused in words before the fence looks at it on the
    // server's thread, which would wait as long as the share (folder-there.js `folderThere`); one the folder rules keep
    // out is never asked.
    const there = cwd && !shareKeptOut(cfg, String(cwd)) ? await folderThere(String(cwd)) : true;
    if (there === null) return refuse(`I can't reach ${cwd}: its drive or share does not answer. Ask again once it does.`, "agent: refused — the folder does not answer");
    // One it found not there is judged missing with no stat of the fence's own (x54).
    const verdict = folderVerdict(cfg, cwd, { ...whose, worker: host?.id, gone: there === false });
    const root = verdict.root;
    if (verdict.why === "empty")
      return refuse(
        "I have no working folder for this chat: open the chat in a project memory knows, and ask again.",
        "agent: refused — no working folder",
      );
    const refusedFolder = folderRefusalOf(cfg, cwd, verdict);
    if (refusedFolder) return refuse(refusedFolder.text, `agent: refused — ${refusedFolder.note}`);
    // The folders the chat adds to the working folder for reading (`loop.addedFolders`, HarnessV4_Overnight_Plan
    // OV-D21), judged as it is: one that does not pass is left out of the turn, said.
    const added = addedFoldersOf(cfg, memState?.sit?.settings?.loop?.addedFolders, whose);
    for (const l of added.left) (rec.changes ||= []).push(`agent: an added folder is left out — ${l}`);
    // Under Full control (the owner's of 11-09, devices.js `fullControl`, read once for the turn) such a chat runs as
    // the person's own here: `fenced` is false, and what follows gives it the person's tools, MCP servers, skills and
    // instruction files. What it may never do stays on `agentsChat`: send work on to a machine of this Filament's, or
    // have a third machine's models answer it.
    const fenced = agentsChat && !fullControl(deps.devices ?? null, agentDevice);
    const remoteAccess = agentsChat ? (fenced ? "fenced" : "full") : undefined;
    // Fenced, it works only where their fence lets a chat start (`deps.agentsFolder`), judged at each turn: one started
    // under Full control in a folder the fence refuses (a home or a credentials folder, around Filament's data folder)
    // works there no more once it is off (the fc-review's).
    const fencedOut = fenced ? (deps.agentsFolder?.(root || cwd, agentDevice) ?? null) : null;
    if (fencedOut) return refuse(fencedFolderWords(fencedOut), "agent: refused — another machine's agents' chat, fenced, in a folder their fence refuses");
    // The folders it adds for reading are held to that fence too (the swarm's review of 11-10): a project's or the
    // defaults' added folder is the person's, and one their fence refuses — a home, a credentials folder — is left out.
    if (fenced) added.folders = fencedAdded(added.folders, (f) => deps.agentsFolder?.(f, agentDevice) ?? null, rec);
    // The permission mode in force, asked at each call (HarnessV3-AtHome AH-F1). An orchestrator that changes no file
    // (`may: "read"`: Bug Hunter) holds each turn it leads to reading: its own tools, and the workers and the graph its
    // turn opens, whatever the chat's own mode says. A sub-agent that may only read reads where the mode it reads under
    // lets a read land (`readsNow`): its launching turn's, else the chat's. So does such an orchestrator (`metaReads`):
    // its own reads, and those of each launch of its turn that may only read, under the mode the turn's request names,
    // else the chat's — a Reviewer's reach, changing nothing more. Fenced, it reads inside its folder alone.
    const metaReads = !fenced && metaReadOnly ? sessionMode({ config, archive: null, chain: null, sit: null, header: inboundHeaders["x-filament-permissions"] }).fixed : undefined;
    const readsAs = fenced ? undefined : host?.may === "read" ? (host.readsAs ?? null) : metaReads;
    const { fixed: fixedMode, docNow, modeNow, readsNow, held: heldReads } = sessionMode({ config, archive: archiveOf, chain: sessionChain || chainRef || null, sit: memState?.sit, header: metaReadOnly ? "read-only" : inboundHeaders["x-filament-permissions"], devices: deps.devices ?? null, device: agentDevice, readsAs });
    /**
     * Whether a read keeps to the folder and the folders added to it, short of Full access: in another machine's agents'
     * chat. Anywhere else a read lands anywhere, in every mode (the owner's of 12-19) — a worker's too, whose fence keeps
     * it out of the developer's folder — but outside Full access none of the keys and secrets past the folder
     * (`readsPast`, fs-fence.js `keptPast`); a write keeps its fence.
     */
    const readsFenced = () => fenced && readsNow() !== "auto";
    /** Whether a read past the folder keeps out of what fs-fence.js `keptPast` names: unfenced, short of Full access. */
    const readsPast = () => !readsFenced() && readsNow() !== "auto";
    /** The mode the turn begins under: what its record, its run and the ops line say. */
    const mode = modeNow();
    // A run that only reads for the whole of its turn — its request names read-only, as a Reviewer's does — reads its
    // repository's other worktrees too, Filament's helper copies among them (the owner's of 11-09): its read, grep and
    // glob, and its commands that only read, git's reading forms there with them. Listed once a turn, while the turn
    // gets ready (`worktreeReads`, before the loop starts); a run whose mode may let it write gets none, and nothing of it
    // reaches the prompt.
    // Fenced, those their fence refuses are left out, as the added folders are.
    const setId = host?.worktreeSet || ((sessionChain || chainRef) && archiveOf?.worktreeSetOf?.(sessionChain || chainRef));
    let checkouts = null;
    if (setId) {
      try { checkouts = worktreeFolders(archiveOf, setId, root); }
      catch (/** @type {any} */ e) { return refuse(e.message, "agent: refused — worktree set unavailable"); }
    }
    const worktreesListed = !setId && fixedMode === "read-only" ? worktreeReadsOf(cfg, root, whose).then((l) => (fenced ? l.filter((f) => !deps.agentsFolder?.(f, agentDevice)) : l)) : null;
    /** @type {string[]} */
    let worktreeReads = [];
    // A visual shows in the harness's chat (HarnessV4_Visuals_Plan VS-D2): offered in a session the harness draws, where
    // the archive has a place to keep it — the turn, a sub-agent's the turn that launched it, and its session for one no
    // turn launched (VS-D48) or for a turn memory keeps no row of (`rowless`: one it leaves out for a reason of its own,
    // or whose situate or prepare failed), so such a turn offers what the chat's other turns offer. Anywhere else nobody
    // would see it, so show_visual is left out, its guide with it.
    const visualsHere = memState?.sit?.composed && archiveOf?.addTurnVisual
      ? visualHome(archiveOf, { turn: (host ? memState?.prep?.launchTurn : memState?.prep?.turn) || null, chain: sessionChain, by: host ? { id: host.id, exchange: host.brief.exchange } : null, rowless: !!memState?.rowless })
      : null;
    const offered = toolOffer({
      cfg, model, al, chain: sessionChain, composed: !!memState?.sit?.composed, archive: archiveOf, visuals: !!visualsHere,
      remoteAccess, host, resume, webDoc: memState?.sit?.settings?.plugins?.web,
    });
    const { sessionOff, spaceProject, flowHere, threadHere, comeBackOffered, toolsSaid, wordsOnly,
      off, graphChain, web, readerModel, readerProblem } = offered;
    if (readerProblem)
      (rec.changes ||= []).push(`agent: delegate_read not offered — the reader model "${readerProblem.reader}" is refused (${readerProblem.why})`);
    const artifactChain = sessionChain;
    const artifactsHere =
      offered.artifacts && deps.artifacts && artifactChain
        ? {
            store: deps.artifacts,
            at: {
              who: host ? `${artifactChain}/${host.id}` : artifactChain,
              by: { chain: artifactChain, model: String(model), folder: root, helper: host ? host.id : null, ...(host ? { exchange: host.brief.exchange } : {}) },
              within: [root, ...added.folders],
              port: deps.selfPort ? deps.selfPort() : cfg.server.port,
              maxBytes: cfg.server.maxBodyBytes,
            },
          }
        : null;
    // The project's Space (proposal_ux §4.14): read and written by the chat's own agent — a team's lead in its seat
    // among them — and the agents it sends or asks, as the chat's (OA1); never by an agent that started by itself, who
    // works for no lane. A chat has it from its first message (team_v2_plan TV2-D7) where its project has a Space — one
    // the person made (10-29) —, none else (`spaceProjectOf`). The other chats are named as the chat's agent may read
    // them (core/space.js `readerNames`).
    const spaceDeps = deps.space || null;
    /** @type {import("./space.js").SpaceAt | null} */
    const spaceHere =
      spaceDeps && spaceProject && artifactChain
        ? { store: spaceDeps.store, project: spaceProject, chain: artifactChain, name: host ? String(host.card?.name || host.id) : null, ...readerNames(spaceDeps, artifactChain), on: () => spaceDeps.on(artifactChain), fed: spaceDeps.fed, connection: spaceDeps.connection, modelOf: spaceDeps.modelOf, cwdOf: spaceDeps.cwdOf, sending: spaceDeps.sending, dashboards: spaceDeps.dashboards ?? null, lanes: spaceDeps.lanes ?? null, routines: spaceDeps.routines ?? null, runOf: spaceDeps.runOf, chatsOf: spaceDeps.chatsOf, guidance: spaceDeps.guidance ?? null, placeIn: spaceDeps.placeIn, toolReads: spaceDeps.toolReads }
        : null;
    // The skill a crafter chat crafts (agent/craft-tool.js): its own agent's to write, in that chat alone.
    const craftHere = !host && !fenced ? craftAtOf(deps.craft, artifactChain) : null;
    // A sub-agent that only reads runs the check of the graph task it looks at, in a copy of the folder (agent/run-check.js,
    // x20): offered where it holds one.
    const runCheckOffered = !!host && !!registry && registry.checksOf(host.id).length > 0;
    const graphs = deps.graphs || null;
    const graphOn = !!graphChain;
    if (resume) {
      (rec.changes ||= []).push("agent: resumed after the developer answered");
      const asked = String(inboundHeaders["x-filament-cwd"] || "").trim();
      if (asked && realFolder(asked) !== root) (rec.changes ||= []).push(`agent: the answer continues in the folder the question was asked in, not the ${asked} the request named`);
    }
    const webOn = [web?.fetch && !off.includes("web_fetch") ? "web_fetch" : null, web?.search && !off.includes("web_search") ? "web_search" : null].filter((x) => x != null);
    const webCfg = cfg.agentLoop?.web || {};
    // The agent's browser (HarnessV4_Browser_Plan BR-D5): the chat's, on its session's say-so — `plugins.browser` —
    // whether or not the desktop app that holds its pages is connected now, so the tool's bytes never move with the app
    // (a call then answers so). A sub-agent drives it too, a fork among them, in tabs of its own (its seat), named for
    // it in the pane (HarnessV4_AgentTools_Plan AT-D2, AT-D6; BR-D13 gave them none).
    const browsers = deps.browsers || null;
    const browserChain = !wordsOnly && browsers && sessionChain ? sessionChain : null;
    const browserOn = !!browserChain && browserOffered(memState?.sit?.settings, off);
    const browserSeat = host ? { id: host.id, name: host.card.name } : null;
    // The session's MCP servers (§5.7 `plugins.mcp`): connected once per session and kept warm; their tools ride
    // after the loop's own as mcp__<server>__<tool>. A server that does not answer is left out, said on the record;
    // the turn goes on with the rest. A team's lead has them too, as it has every hand (HarnessV4_Tasks decision 9). They
    // run in the session's folder. A worker in its own worktree starts its own instead, under a key of its own, in its
    // worktree — a spec's own folder in the developer's as the same folder of the worktree: a relative path in its calls
    // names a place in its worktree, where its fence judges it (the bug hunt of 10-30, PERM-3). They go as its run ends
    // (`mcpLetGo`), before its copy is given back.
    const sessionMcp = (Array.isArray(memState?.sit?.settings?.plugins?.mcp) ? memState.sit.settings.plugins.mcp : []).filter((m) => m && !mcpServerProblem(m));
    // A sub-agent whose card goes without them has none of them (SA2), nor has another machine's agents' chat: they are
    // the person's, signed in as them. An active orchestrator's `toolsOff: ["mcp"]` is enforced via `notCallable` so
    // switching orchestrators mid-chat never mutates the offered tool array or busts prompt cache.
    const mcpSpecs = wordsOnly || host?.card?.toolsOff?.includes("mcp") || fenced ? [] : sessionMcp;
    const sessionCwd = host?.workdir ? String(inboundHeaders["x-filament-cwd"] || root) : root;
    const ownMcp = !!host?.workdir && mcpSpecs.length > 0;
    const mcpKey = ownMcp ? sessionKey : poolKey;
    /** A spec as the worker starts it: where it names a folder in the developer's, the same folder of its worktree. @param {any} spec */
    const inWorktree = (spec) => {
      const own = typeof spec?.cwd === "string" ? spec.cwd.trim() : "";
      const rel = own && isAbsolute(own) && host?.folder ? relative(host.folder, own) : null;
      return rel != null && !rel.startsWith("..") && !isAbsolute(rel) ? { ...spec, cwd: rel ? join(root, rel) : root } : spec;
    };
    // What the servers ask of this turn (agent/mcp-asks.js, g-asks): their roots, the folder they work in; a question
    // or a sampling request asked outside any call, cancelled or refused. A call's own go on its card (`callServes`).
    const mcpRoot = ownMcp ? root : sessionCwd;
    /** @param {string} line */
    const mcpSaid = (line) => void (rec.changes ||= []).push(line);
    // A worker's servers of its own, in its worktree, say no question or sampling is served: nobody answers its cards yet.
    const roots = checkouts?.roots || mcpRoot;
    const mcpHandlers = turnHandlers(roots, mcpSaid, { asks: !ownMcp });
    const reachNoted = !host && sessionChain && !activeMeta?.toolsOff?.includes("mcp") ? deps.mcpReach || null : null;
    /** @type {{ say?: () => void, owed: Set<string> }} */
    const unreached = { owed: new Set() };
    /** @param {import("../../core/ports.js").McpReach} r */
    const noteReach = (r) => {
      if (!reachNoted?.note(String(sessionChain), OWN_AGENT, r).down) return;
      unreached.owed.add(r.server);
      unreached.say?.();
    };
    if (!host) mcpHandlers.signIn = reachNoted ? (server, identity, problem) => noteReach({ server, identity, problem, signIn: true }) : undefined;
    /** The worker's own servers closed, each with its whole tree; nothing for any other turn's. */
    const mcpLetGo = () => (ownMcp ? mcpPool.close(mcpKey) : Promise.resolve());
    // A run that ends some other way than through the loop's end lets them go with its reply.
    if (ownMcp) res?.once?.("close", () => void mcpLetGo());
    // The session's Environment (below) is captured while the servers start and connect, beside them: what a server
    // writes into the folder as it starts may be in its git facts or not, as it is one moment's look. A chat's own turn
    // whose session-start or prompt-submit hooks may pull, switch a branch or write captures after them, as it always
    // has. A sub-agent runs neither.
    const envChain = !host && sessionChain && archiveOf?.getChain ? sessionChain : null;
    // A patch has no checkout to read: its session's folder stands for it.
    const envAt = { key: sessionKey, root: host?.workspace && host?.folder ? host.folder : root };
    /** @param {any} stored */
    const environmentFor = (stored) =>
      /** @type {NonNullable<typeof environments>} */ (environments).forSession({
        ...envAt,
        stored: envChain ? stored : null,
        store: envChain && archiveOf?.mergeMeta ? (facts) => archiveOf.mergeMeta(envChain, { environment: facts }) : null,
      });
    const hooksFirst = !host && anew && (hooksFor(memState?.sit?.settings, "session-start").length > 0 || hooksFor(memState?.sit?.settings, "prompt-submit").length > 0);
    // The chain's stored capture, read only where the session's is not held already.
    const storedEarly = () => (envChain && archiveOf?.metaOf && !environments?.holds(envAt) ? archiveOf.metaOf(envChain, ["environment"])?.environment : null);
    const environmentEarly = host?.fork || !environments || hooksFirst ? null : environmentFor(storedEarly()).catch(() => null);
    const here = checkouts ? checkouts.servers(mcpSpecs, mcpSaid) : ownMcp ? mcpSpecs.map(inWorktree) : mcpSpecs;
    const blocked = reachNoted && !fenced && !wordsOnly ? noteBlocked(memState?.sit?.settings?.plugins, here, noteReach) : null;
    const mcpServers = here.length ? await mcpPool.servers(mcpKey, here, { cwd: mcpRoot, handlers: mcpHandlers }) : [];
    tellRoots(mcpRootsTold, mcpServers, roots);
    if (ownMcp) (rec.changes ||= []).push(`agent: the session's MCP servers run in this worker's own worktree (${root}), started for its run and closed with it`);
    // The chat's language servers (`lsp.servers` and its plugins', then Filament's own): each started in the folder the
    // turn works in at the lsp tool's first ask about a file it serves. A worker in its own worktree has its own there,
    // closed as its run ends (`lspLetGo`), before its copy is given back.
    const lspServers = languageServers(memState?.sit?.settings?.lsp);
    const lspLetGo = () => (host?.workdir ? lspPool.close(root) : Promise.resolve());
    if (host?.workdir) res?.once?.("close", () => void lspLetGo());
    // Every tool of a connected server, whole, under its own name, mcp__<server>__<tool> (s6 g-native): the door finds
    // and loads it so, and a call of it is judged so, by whatever name the model called it.
    /** @type {Map<string, { conn: import("../../adapters/tools/mcp-client.js").McpConnection, tool: string }>} */
    const mcpByName = new Map();
    const mcpReadOnly = new Set();
    /** @type {import("../../core/mcp-door.js").DoorTool[]} */
    const mcpTools = [];
    const mcpLive = mcpServers.filter((s) => s.conn);
    for (const s of mcpLive)
      for (const t of s.conn?.tools || []) {
        const name = `${MCP_TOOL_PREFIX}${s.name}__${t.tool}`;
        if (mcpByName.has(name) || !s.conn) continue;
        mcpByName.set(name, { conn: s.conn, tool: t.tool });
        if (t.readOnly) mcpReadOnly.add(name);
        mcpTools.push({ name, description: t.description, input_schema: t.input_schema, server: s.name, tool: t.tool, ...(t.readOnly ? { readOnly: true } : {}) });
      }
    // The name a Space calls each tool by (a routine's acts, a watcher's), which rules and hooks written before tools went
    // by their own names name it by too: one such name for one tool alone.
    const mcpCalled = spaceNames(mcpTools);
    // A server's tools ride every request in full only where it says load core; any other's are named in the prompt,
    // and the mcp tool finds them, loads one and calls it (E49), so they add to the cached prefix only their names.
    const mcpCore = new Set(mcpSpecs.filter((m) => loadOf(m) === "core").map((m) => m.name));
    /** A server's tools, by its name. @param {string} server */
    const toolsOf = (server) => mcpTools.filter((t) => t.server === server);
    // What of each the project uses, where its place says (the owner's word of 10-26), rides on its line.
    const notes = new Map(mcpSpecs.map((m) => [m.name, noteOf(m)]));
    // The servers that say they have resources (agent/mcp-resources.js): one tool lists and reads them, after the door.
    const resourceServers = mcpServers.flatMap((s) => (s.conn?.resources && s.conn.request ? [{ name: s.name, conn: s.conn }] : []));
    const resourcesOn = resourceServers.length > 0 && !off.includes(MCP_RESOURCES) && !off.includes("mcp");
    // The saved agents this session's agent — or its team's lead — may ask (HarnessV4_Tasks E15 step 3): the list of who
    // its agent tool launches names the session's `subagents.ask` (`meta: false`); orchestrator-specific askable cards
    // ride `metaContextText` and the message's `askLine` and are accepted at runtime via `saved_agent`. A sub-agent's
    // own run asks nobody.
    const askChain = chainRef || sessionChain;
    const asks = registry && !host && askChain && !off.includes("agent") ? registry.asks(String(askChain), { meta: false }) : [];
    if (asks.length) (rec.changes ||= []).push(`agent: the session names ${asks.length} saved agent${asks.length === 1 ? "" : "s"} its agent may ask (subagents.ask): ${asks.map((a) => a.tag).join(", ")}`);
    // A sub-agent doing a task of the session's graph ends it with its report (G2-4), a reviewer its review (G3-3).
    // Builder and Reviewer where what they may do is set on them (HarnessV4_ShippedAgents_Plan SA1): the list says it.
    const places = registry && !host && askChain && !off.includes("agent") ? registry.places?.(String(askChain)) || [] : [];
    // The session's own agent carries report too while its graph is on (loopToolArgs), refused in words
    // (REPORT_NOT_YOURS): a task of its graph may start as its fork, whose tools are its own byte for byte (the owner's
    // words of 10-26).
    const carriesReport = graphOn && !host;
    // The session's own agent tool takes machine wherever it may send work to a machine of this Filament's at all (the
    // remote-agents plan's s-tools): a fact of the session, never of what is paired now, so a pairing moves no tool
    // (a18b) — a call with none paired is refused in words. bash_background takes machine there too (c-tools), on its
    // own switch, and so does thread (rt2a). Another machine's agents' chat takes none: what this Filament keeps there is
    // for the person's agents.
    const keepsMachine = !wordsOnly && !host && !agentsChat && (!off.includes("agent") || !off.includes("bash_background") || !off.includes(THREAD));
    const commandsThere = keepsMachine && !off.includes("bash_background") ? createRemoteCommands({ machines: deps.machines ?? null }) : null;
    const own = offered.tools({ report: !!host?.task, browser: browserOn, craft: !!craftHere, runCheck: runCheckOffered, machines: keepsMachine });
    // Who the agent tool launches now, a section of the main agent's prompt (a18b): the saved agents, Builder's and
    // Reviewer's levels, and the machines paired for its agents where it may send work to one — read once for the turn.
    const launches = launchesNow({ asks, places, machines: keepsMachine && !off.includes("agent") ? agentsMachines(deps.machines) : null }, "your tools");
    // A fork (subagents.js, view `fork`) runs on the main agent's request furniture as it was sent — its system
    // prompt, tools, thinking and output ceiling — and on the messages the registry composed: every round then sends
    // the prefix the provider already caches. SUBAGENT_OFF's tools stay in its set (the bytes must not move) and are
    // answered in words instead.
    const forked = host?.fork || null;
    // The skills listed in the prompt (§5.6), read once here and handed to the prompt below: where there are any, the
    // skill tool loads one's text as a tool result (HarnessV4_SpacesPlugins_Plan B4) — core, one small definition. A
    // fork keeps the main agent's prompt and tools as sent, the skill tool among them where it was offered: its calls
    // are answered from the same folders, read here. The tool is offered wherever the Library or the plugins on hold a
    // skill: with no name it finds them by words (the owner's word of 10-27), and it loads any of the Library's by its
    // name, on here or not (the owner's of 11-07) — the prompt lists the chat's own alone, the same bytes every turn.
    const skillsDoc = memState?.sit?.settings || null;
    const forkSkills = !forked || forked.tools.some((/** @type {any} */ t) => t?.name === SKILL_TOOL_NAME);
    // Another machine's agents' chat has none, unless under Full control: the Library and the plugins are the person's.
    const skillsBase = skillsDoc && forkSkills && !fenced ? loadSkills(skillsDoc) : { skills: [], problems: [], plugins: [], library: [] };
    const skillOn = !wordsOnly && !off.includes(SKILL_TOOL_NAME) && skillsBase.skills.length + skillsBase.library.length > 0;
    // A core server's tools declared as the request's provider takes them (s6 g-native), through the shaping a coding
    // agent's servers go through (core/tool-shape.js) on what every wire the route may go out on holds a request's tools
    // to (core/tool-limits.js `requestToolLimits`): a name it takes, the tool's own where it is one, else Filament's,
    // mapped back to it as a call comes (`aliases`) — two that would meet as one each keep a name of their own —, and at
    // most its tool cap, counted first the loop's own, the door, and the most memory's stage puts on beside them: the
    // rest left to the door, which reaches every one.
    const mcpLimits = requestToolLimits(routeWires(cfg, model));
    const mcpShape = shapeTools(
      mcpLimits,
      mcpLive.filter((s) => mcpCore.has(s.name)).map((s) => ({ name: s.name, tools: toolsOf(s.name).map((t) => ({ name: t.tool, description: t.description, inputSchema: t.input_schema })) })),
      { reserveTools: own.length + 1 + (resourcesOn ? 1 : 0) + (skillOn ? 1 : 0) + MEMORY_TOOLS_MOST },
    );
    /** The tools the request declares, by server. @type {Map<string, { name: string, description: string, input_schema: any }[]>} */
    const mcpDeclared = new Map();
    /** Each name the request declares a tool by, that tool by its server and its own name: a fork of it maps names back by these. @type {import("./subagents.js").SentNames} */
    const mcpNames = {};
    /** @type {[string, import("../../core/mcp-door.js").DoorTool][]} */
    const declaredAs = [];
    for (const s of mcpShape?.servers || []) {
      const defs = s.tools.map((t) => {
        const tool = /** @type {import("../../core/mcp-door.js").DoorTool} */ (mcpTools.find((d) => d.server === s.name && d.tool === (s.own[t.name] ?? t.name)));
        const name = `${MCP_TOOL_PREFIX}${s.name}__${t.name}`;
        mcpNames[name] = { server: s.name, tool: tool.tool };
        if (!forked) {
          tool.declared = name;
          if (name !== tool.name) declaredAs.push([name, tool]);
        }
        return { name, description: String(t.description ?? ""), input_schema: t.inputSchema };
      });
      mcpDeclared.set(s.name, defs);
    }
    // A fork's request declares what the main agent's did (`forked.tools`), each name as it mapped it (`forked.names`):
    // mapped back to that same tool here. One its server no longer lists, or that names another tool by its own name now
    // — the server listed its tools again since the copy was made —, is refused in words (`notCallable`), never run as
    // another tool.
    const sentTools = forked ? forked.tools.map((/** @type {any} */ t) => String(t?.name)) : [];
    const forkNames = forked ? namesBack({ sent: sentTools, names: forked.names || {}, tools: mcpTools, door: sentTools.includes(MCP_DOOR) }) : null;
    for (const [name, tool] of forkNames?.back || []) {
      tool.declared = name;
      if (name !== tool.name) declaredAs.push([name, tool]);
    }
    const forkGone = forkNames?.gone || {};
    // That name, which a chat's history may still call a tool by: none a name the request declares.
    const taken = new Set([...declaredAs.map(([n]) => n), ...sentTools]);
    /** @type {[string, import("../../core/mcp-door.js").DoorTool][]} */
    const calledAs = [];
    for (const t of mcpTools) {
      const called = mcpCalled.get(t.name);
      if (called && called !== t.name && !taken.has(called)) calledAs.push([called, t]);
    }
    const mcpIndex = mcpTools.length ? doorIndex(mcpTools, [...declaredAs, ...calledAs]) : null;
    const mcpDefs = [...mcpDeclared.values()].flat();
    // The prompt's lines: a core server with how many tools the request declares; any server some of whose tools only
    // the door reaches named among the door's.
    const mcpLine = mcpLive.map((s) => {
      const note = notes.get(s.name) || "";
      const declared = mcpDeclared.get(s.name)?.length ?? 0;
      return { name: s.name, ...(mcpCore.has(s.name) ? { tools: declared } : {}), ...(!mcpCore.has(s.name) || declared < toolsOf(s.name).length ? { door: true } : {}), ...(note ? { note } : {}) };
    });
    const doorOn = mcpLine.some((s) => s.door);
    const extra = [...mcpDefs, ...(doorOn ? [DOOR_TOOL] : []), ...(resourcesOn ? [MCP_RESOURCES_TOOL] : []), ...(skillOn ? [SKILL_TOOL] : [])];
    const availableTools = extra.length ? Object.freeze([...own, ...extra]) : own;
    const tools = forked ? forked.tools.filter(t => !isMemoryTool(t.name)) : availableTools;
    if (wordsOnly)
      (rec.changes ||= []).push(`agent: ${model} takes no tools (${toolsSaid?.source === "operator" ? "its row on the Upstreams page says so" : "its provider's model list says so"}): the turn runs in words only — no tools offered, and its prompt says why`);
    else if (sessionOff.length) (rec.changes ||= []).push(`agent: ${sessionOff.length} tool${sessionOff.length === 1 ? "" : "s"} switched off by the session (loop.tools): ${sessionOff.join(", ")}`);
    if (agentsChat && !fenced && !wordsOnly) (rec.changes ||= []).push("agent: another machine's agents' chat under Full control — it runs as the person's own here, and sends no work on to another machine");
    if (fenced && !wordsOnly) (rec.changes ||= []).push(`agent: another machine's agents' chat — Filament's tools that reach past its folder are left out (${AGENTS_CHAT_OFF.join(", ")}), and so are the chat's MCP servers and skills`);
    if (forked) (rec.changes ||= []).push(`agent: sub-agent ${host?.id} (${host?.card.name}) is a fork — the main agent's system prompt, tools and thinking as they were sent, so the provider reads the shared prefix from its cache; ${SUBAGENT_OFF.join(", ")} are refused in words, and a call that would ask too`);
    else if (host) (rec.changes ||= []).push(`agent: sub-agent ${host.id} (${host.card.name}) — the session's tools without ${SUBAGENT_OFF.join(", ")}; a call that would ask ${host.asks ? "waits for the developer's answer" : "is refused in words"}`);
    if (host?.task) (rec.changes ||= []).push(`agent: sub-agent ${host.id} does task ${host.task.id} of the session's task graph — it has the report tool, and its report ends the task`);
    if (activeMeta) (rec.changes ||= []).push(`agent: ${activeMeta.meta ? "orchestrator" : "Custom agent"} ${activeMeta.name} (model.meta): ${metaReadOnly ? "read-only, holding its own tools and sub-agents to reading" : "follows the chat's permission mode"}`);
    if (webOn.length) (rec.changes ||= []).push(`agent: web hands offered by the session (plugins.web): ${webOn.join(", ")}${webCfg.allowPrivate ? " — private addresses allowed (agentLoop.web.allowPrivate)" : ""}`);
    if (browserOn) (rec.changes ||= []).push(`agent: the browser offered by the session (plugins.browser)${browsers?.available ? "" : " — no desktop app is connected now and no Chrome was found on this machine, and its calls say so"}`);
    // How the chat's own agent was given each server (s6 g-ui), kept for the chat's MCP servers panel: those of its tools
    // declared with every request, and those the mcp tool reaches alone — every one is reached one way or the other. One
    // it could not reach is said on the chat's page once its run stands, once while it stays down: a turn refused before
    // it leaves it to the next.
    for (const s of reachNoted ? mcpServers : []) {
      const all = s.conn ? toolsOf(s.name).length : 0;
      const direct = mcpDeclared.get(s.name)?.length ?? 0;
      const spec = here.find((m) => m.name === s.name);
      noteReach({
        server: s.name, ...(s.conn ? { tools: all, direct, door: all - direct, left: 0 } : {}),
        problem: s.problem ? s.cause || s.problem : null, stale: !!s.conn && !!s.problem,
        ...(spec ? { identity: reachKey(spec, deps.mcpSignIns?.auth), signIn: s.signIn } : {}),
      });
    }
    /** Tools by their own names, the first of them named and the rest counted: a server may list thousands. @param {readonly string[]} names */
    const someOf = (names) => [...names.slice(0, 20).map((t) => `"${t}"`), ...(names.length > 20 ? [`${names.length - 20} more`] : [])].join(", ");
    for (const s of mcpServers) {
      const offered = toolsOf(s.name);
      const shaped = mcpShape?.servers.find((x) => x.name === s.name);
      const behind = shaped ? offered.length - shaped.tools.length : 0;
      (rec.changes ||= []).push(
        s.conn && s.problem
          ? `agent: MCP server ${s.name} did not answer this turn (${s.problem.split("\n")[0].slice(0, 200)}) — offered as it last listed itself, ${offered.length} tool${offered.length === 1 ? "" : "s"}, so the request's tools and prompt hold; each call says it is down`
          : s.conn
          ? `agent: MCP server ${s.name} offers ${offered.length} tool${offered.length === 1 ? "" : "s"} (${s.conn.transport}${s.fresh ? `, connected in ${s.ms} ms` : ", kept from an earlier turn"}${offered.filter((t) => t.readOnly).length ? `, ${offered.filter((t) => t.readOnly).length} read-only` : ""}) — ${!mcpCore.has(s.name) ? "by name in the prompt, each loaded through mcp when the agent needs it (load on-demand)" : behind ? `in full with every request (load core), but for ${behind} reached through mcp alone` : "in full with every request (load core)"}`
          : `agent: MCP server ${s.name} left out — ${s.problem}`,
      );
      // A core server's tools declared under a name of Filament's, and those its request could not declare, by why.
      const renamed = Object.entries(shaped?.own || {});
      if (renamed.length)
        rec.changes.push(`agent: MCP server ${s.name}: ${renamed.length} tool${renamed.length === 1 ? "" : "s"} declared under a name of Filament's — its own is one the request's provider takes not, or another's would meet it — a call mapped back to its own: ${someOf(renamed.map(([as, t]) => `${t}" as "${as}`))}`);
      /** @type {Map<string, string[]>} */
      const byWhy = new Map();
      for (const d of shaped?.door || []) byWhy.set(d.why, [...(byWhy.get(d.why) || []), d.tool]);
      for (const [why, names] of byWhy) rec.changes.push(`agent: MCP server ${s.name}: ${names.length} tool${names.length === 1 ? "" : "s"} reached through mcp alone — ${why}: ${someOf(names)}`);
      if (s.conn?.more) rec.changes.push(`agent: MCP server ${s.name}'s listing ended before its last page: the tools on the pages it did not reach are not offered`);
    }
    rec.upstream = "agent-loop";
    rec.upstreamModel = model;
    rec.agent = {
      model, mode, root, promptVersion: PROMPT_VERSION,
      ...(host ? { subagent: host.card.tag } : {}),
      ...(forked ? { fork: true } : {}),
      ...(sessionOff.length ? { toolsOff: sessionOff } : {}),
      ...(webOn.length ? { web: webOn } : {}),
      ...(browserOn ? { browser: true } : {}),
      ...(graphOn ? { graph: true } : {}),
      ...(mcpServers.length ? { mcp: mcpServers.map((s) => ({ name: s.name, ...(s.conn ? { transport: s.conn.transport, tools: toolsOf(s.name).length, readOnly: toolsOf(s.name).filter((t) => t.readOnly).length, load: mcpCore.has(s.name) ? "core" : "on-demand" } : {}), ...(s.problem ? { problem: s.problem } : {}), ms: s.ms })) } : {}),
    };
    // The session's hooks (§5.6) run in the working folder with the turn's identity; the first turn of a session
    // runs the session-start hooks first, and a block refuses the turn in the hook's words.
    const doc = memState?.sit?.settings || null;
    const calledOf = (/** @type {string} */ tool) => mcpCalled.get(tool) ?? null;
    const sessionHooks = doc ? createLoopHooks({ doc, cwd: root, session: sessionChain, turn: memState?.prep?.turnN || null, signal: clientAbort?.signal || null, redact, modeNow, calledOf }) : null;
    // A sub-agent keeps the pre- and post-tool hooks — they guard every call — but not the turn-end judgements (the
    // hooks and the read-back), which judge the developer's turn when it ends, not each piece of work inside it: its
    // own end is the subagent-end hooks', as Claude's SubagentStop is.
    const subHooks = sessionHooks && host ? { ...sessionHooks, turnEnd: (/** @type {number} */ round) => sessionHooks.subagentEnd(round), readBackBeforeDone: false } : sessionHooks;
    // A builder's patch workspace (adapters/git/patch.js, the owner's plan of 11-09 for big repos): its file tools answer
    // from the overlay and the commit it lies over; what needs a checkout moves it to a worktree at the same folder
    // first — a command, the language server, a hook that runs for the call, a browser page of the folder's —, after
    // the call's own gate. The words of the move ride the result of the call it ran under (the loop's `movedNews`).
    const patchHold = host?.workspace || null;
    let movedSaid = "";
    /** @type {import("../../adapters/tools/patch-hands.js").PatchHold | null} */
    const patchHands = patchHold
      ? {
          ...patchHold,
          move: async (why) => {
            const m = await patchHold.move(why);
            if (m.ok && m.said) movedSaid = m.said;
            return m;
          },
        }
      : null;
    /**
     * Its patch moved to a worktree for `why`, where it is still one; a move that fails throws, in the call's words.
     * @param {string} why
     */
    const moveFor = async (why) => {
      if (!patchHands) return;
      await patchHands.settled();
      if (!patchHands.now()) return;
      const m = await patchHands.move(why);
      if (!m.ok) throw new Error(`this ${why} needs a worktree, which could not be made: ${m.error}`);
    };
    /** A hook that runs for a call runs in a checkout: a patch moves first, and a move that fails blocks the call in words. @param {"pre-tool" | "post-tool"} on @param {string} tool */
    const hookMoved = async (on, tool) => {
      if (!patchHands?.now() || !hooksFor(doc, on, { tool, called: calledOf(tool) }).length) return null;
      try {
        await moveFor("hook");
        return null;
      } catch (/** @type {any} */ e) {
        return [{ on, tool, command: "", verdict: /** @type {const} */ ("block"), exit: null, ms: 0, timedOut: false, note: String(e?.message || e), args: null }];
      }
    };
    const hooks = subHooks && patchHands
      ? {
          ...subHooks,
          pre: async (/** @type {string} */ tool, /** @type {any} */ input, /** @type {number} */ round) => (await hookMoved("pre-tool", tool)) || subHooks.pre(tool, input, round),
          post: async (/** @type {string} */ tool, /** @type {any} */ input, /** @type {string} */ result, /** @type {boolean} */ ok, /** @type {number} */ round) => (await hookMoved("post-tool", tool)) || subHooks.post(tool, input, result, ok, round),
        }
      : subHooks;
    /** @param {import("./hooks.js").HookOutcome[]} outcomes */
    const recordHooks = (outcomes) => recordHookRuns(rec, ops, outcomes, sessionChain);
    // A session has started once a turn got past its session-start hooks (`meta.hooksStarted`): a blocked or failed
    // first turn leaves the next one to run them again, rather than the turn number alone deciding.
    /** @type {Record<string, any>} */
    const chainMeta = sessionChain && archiveOf?.metaOf ? archiveOf.metaOf(sessionChain, graphChain ? [...TURN_META, "graph"] : TURN_META) || {} : {};
    if (hooks && anew && !host && (memState?.prep?.turnN === 1 || (memState?.prep?.turnN && !chainMeta.hooksStarted && hooksFor(doc, "session-start").length))) {
      const started = await hooks.sessionStart();
      recordHooks(started);
      for (const o of started) (rec.changes ||= []).push(`hook: ${describeHook(o)}`);
      const block = started.find((o) => o.verdict === "block");
      if (block) return refuse(hookRefusal(block), "agent: refused — a session-start hook blocked the session");
      if (started.length && sessionChain && archiveOf?.mergeMeta) {
        try {
          // What a plugin's hook said at the chat's start is the agent's for the whole chat, as Claude keeps it: kept
          // on the chain, by plugin, and told in the system prompt while that plugin's hooks are on here.
          const kept = startedMeta(started);
          archiveOf.mergeMeta(sessionChain, kept);
          if (kept.hooksSaid) chainMeta.hooksSaid = kept.hooksSaid;
        } catch {}
      }
    }
    // The person's message, before the model reads it (Claude's UserPromptSubmit): a block refuses it in the hook's
    // words; what the hooks that allowed said rides the message, in this request alone.
    let promptSaid = "";
    if (hooks && anew && !host) {
      const heard = await hooks.promptSubmit(newestUserText(format, body));
      recordHooks(heard);
      for (const o of heard) (rec.changes ||= []).push(`hook: ${describeHook(o)}`);
      const block = heard.find((o) => o.verdict === "block");
      if (block) return refuse(hookRefusal(block), "agent: refused — a prompt-submit hook refused the message");
      promptSaid = hookContext(heard);
    }
    // The person's message goes to the model now, past every refusal above: a chat's name may be read from it
    // (memory's `messageSent`, app/chat-namer.js) — never from a message a hook blocked.
    if (anew && !host && memState?.prep?.turn) /** @type {any} */ (memory).messageSent?.(String(memState.prep.chain), Number(memState.prep.turn));
    // A plugin's words at the chat's start, while its hooks are on here (a session-start hook of it still joined).
    const startSaid = startSaidOf(doc, chainMeta.hooksSaid);
    // The graph lives on the chain (`meta.graph`, TG-D7).
    const graphNow = graphChain ? chainMeta.graph || null : null;
    if (graphOn) (rec.changes ||= []).push(`agent: the session's task graph is on: the tasks tool rides beside plan${graphNow && !graphNow.closed ? ` — its graph is open, ${graphNow.tasks.filter((/** @type {any} */ t) => t.state === "done").length} of ${graphNow.tasks.length} done` : ""}`);
    // The servers whose tools this turn offers, against those the newest turn that ran to its end offered
    // (`meta.mcpSeen`): the first turn after a change carries a note on its newest message, in this request alone
    // (HS-D25). A model that takes no tools has none at all — its prompt says so — so its turn moves no mark.
    const mcpTrack = !host && !wordsOnly && !!sessionChain;
    const mcpNow = mcpLine.map((s) => s.name);
    const mcpSeen = Array.isArray(chainMeta.mcpSeen) ? chainMeta.mcpSeen.map(String) : null;
    const mcpNote = mcpTrack && mcpSeen && anew && Number(memState?.prep?.turnN) > 1 ? mcpChangeNote(mcpSeen, mcpNow, mcpServers) : null;
    // The chat moved to another place since its last turn (HarnessV4_Git_Plan GW-D72): its newest message says where it
    // works now, in this request alone, until a turn runs to its end.
    const moved = !host && anew && sessionChain ? moveNote(chainMeta) : null;
    if (moved) (rec.changes ||= []).push("agent: the chat moved to another folder since its last turn — the newest message carries the note in this request alone");
    // Each tasks call goes through the runner, which keeps the graph with the session and sends it to the pages. While
    // the turn runs, the runner starts the graph's work: the agent's sub-agents.
    /**
     * The turn's start on its task graph, kept once a request that carries it came back whole (`call`), as what the start
     * said on its message is (`keepSaid`): a turn whose first request the provider refused counted no turn on its running
     * tasks, and told none of them left idle (the re-review of 11-11). @type {(() => void) | null}
     */
    let graphBegun = null;
    /** What of where the agent stands asks something of the turn its start began (`graphs.opening`'s nudges). @type {string | null} */
    let graphNudges = null;
    /** Where the agent stands as the turn begins, its start kept at once where there is nothing to hear (`graphs.opening`). */
    const graphBegin = () => {
      const o = /** @type {NonNullable<typeof graphs>} */ (graphs).opening(String(graphChain));
      graphNudges = o.nudges;
      if (o.words == null) o.begun();
      else graphBegun = o.begun;
      return o.words;
    };
    /**
     * The tasks the loop's turn-end gate named (TE-07), told so once a request that carries its line comes back whole
     * (`call`), as the turn's start is (`graphBegun`): a request refused, cut or never sent told the model nothing, and the
     * turn's end or the next one's start says it again (the review of n6). @type {readonly string[] | null}
     */
    let idleOwed = null;
    /** @type {import("./loop.js").LoopArgs["graph"]} */
    // The agent's checklist goes on its graph (HarnessV3-TaskGraph-v2 V2-5, TG2-D75).
    const graphArg = graphOn && graphs && graphChain ? { apply: (input) => graphs.apply(graphChain, input), open: () => graphs.open(graphChain), hasOpen: () => graphs.hasOpen(graphChain), checklistOpen: () => graphs.checklistOpen(graphChain),begin: graphBegin, nudges: () => graphNudges, where: (o) => graphs.where(graphChain, o), onTask: () => graphs.onTask(graphChain), ownWork: () => graphs.ownWork(graphChain), outside: (file, folder) => graphs.outside(graphChain, file, folder), plan: (items, task) => graphs.plan(graphChain, items, task ? { task } : undefined), stepsRefusal: (task) => graphs.stepsRefusal(graphChain, task), idleAtEnd: () => graphs.idleAtEnd(graphChain, { commands: runningShellsOf(shellOwner.session).length > 0, comeBack: !!comeBackOf(graphChain), reads: fixedMode === "read-only" }), idleAtEndSaid: (ids) => (idleOwed = ids) } : null;
    const runsGraph = graphArg && graphs && graphChain ? { graphs, chainId: graphChain } : null;
    // The session inspector's "what is in force" names the permission mode this session's loop runs under: a mode
    // this request fixed, else none — its calls follow the session's own, which the inspector reads (AH-F1).
    if (sessionChain && !host) /** @type {any} */ (memory).setSessionAgent?.(sessionChain, { permissions: fixedMode, model });
    let messages = forked ? forked.messages : goingOn ? goingOn.messages : Array.isArray(body.messages) ? body.messages : [];
    // What earlier turns' starts said on the person's messages goes back on them, as each went out (the owner's of
    // 11-06): the archive keeps a message as the person sent it, and a turn that replayed it bare sent other bytes than
    // the provider cached — a chat with an open task graph wrote its whole history again every turn. Each on its own
    // turn's message (turn-said.js `turnsOf`), before anything is put on it; a fork's messages hold them already.
    const saidChain = !host && !forked && sessionChain && archiveOf?.saidOf && archiveOf?.getMessage ? sessionChain : null;
    const openings = memState?.sit?.openings;
    /** Whether this run keeps its turn's opening: a start of its own, neither a resume nor a try it goes on with. */
    const opens = anew && !!openings;
    let restored = openings?.said || 0;
    if (!openings?.restored && saidChain) {
      // A turn that goes on after its failed try sends that try's message with what its start said on it, as the try
      // sent it: its own row is matched as an earlier turn's is, its message the newest person's (`own`).
      const kept = saidEntries(archiveOf, saidChain, goingOn ? null : memState?.prep?.turn);
      const back = putSaidBack(messages, kept.said, kept.turns, { own: !!goingOn });
      messages = back.messages;
      restored = back.put;
    }
    if (restored) (rec.changes ||= []).push(`agent: what earlier turns' starts said on ${restored} of the person's messages went back on them — the history is the bytes the provider cached`);
    /** What this turn's start says on its message, kept with the turn once its first request went out. @type {import("./turn-said.js").Said} */
    const said = { head: [], tail: [] };
    /**
     * Whether this turn can keep what its start says (`keepSaid`): a chat's own turn, not a resume, that memory counted.
     * One that cannot sends its message bare next time, so a block said for good (the chat's mode) is never said on it.
     */
    const keepsSaid = !!saidChain && anew && !!memState?.prep?.turn && !!archiveOf?.putMessage && !!archiveOf?.mergeTurnMeta;
    let files;
    /**
     * The level the conversation's previous request went out at (loop.js `levelBefore`): the chat's newest turn's, its
     * row naming the model it ended on at its level, where that is the model this turn starts on through the same
     * provider. Undefined elsewhere — a fork's or a sub-agent's run, another model's turn, a chat with none —: no level
     * holds there but the conversation's marks'.
     * @type {string | null | undefined}
     */
    const levelBefore = (() => {
      if (host || forked || !lastEndedOn) return undefined;
      const was = parseAgentModel(lastEndedOn)?.model || lastEndedOn;
      const read = readModelName(cfg, was);
      if (read.base !== readModelName(cfg, model).base || (routeForName(cfg, was, read)?.upstream ?? null) !== (routeForName(cfg, model)?.upstream ?? null)) return undefined;
      return levelOfName(cfg, was);
    })();
    if (promptSaid) {
      messages = withNote(messages, promptSaid);
      said.tail.push(promptSaid);
    }
    if (moved) {
      messages = withNote(messages, moved.text);
      said.tail.push(moved.text);
    }
    // The system text the request carries follows the loop's, a block of its own: memory's briefing and the goal, which
    // memory's prepare placed there. Each tick's memory pass takes them out and places them again, so what the ticks send holds.
    const sysText = Array.isArray(body.system)
      ? body.system.filter((b) => b?.type === "text").map((b) => b.text).filter(Boolean).join("\n")
      : body.system;
    // Instructions and skills (§5.6) close the loop's own prompt: the project's files, the session's text, the skills
    // catalogue and any skill the newest message triggers. The block's hash is on the record, so a file that changed
    // between turns is visible there.
    // A fork's system prompt already carries the main agent's instructions and skills, as they were sent.
    // The session's Environment (HarnessV3-SystemPrompt SP-D2): captured on its first turn and frozen — the session's
    // own agent stores it on its chain, so a later turn, and one after a restart, sends the same bytes. A sub-agent in
    // a worktree captures its own folder's. A fork sends the main agent's prompt as it was, environment included. It
    // began beside the MCP servers' connect where no hook ran first (`environmentEarly`).
    const environment = forked || !environments ? null : await (environmentEarly ?? environmentFor(chainMeta.environment));
    // The window the prompt names is the one every round is measured by (below).
    // A side agent works in its model's standard window, never the one its session chose — as a coding agent's does
    // (acp-turn.js): its line is the default share of "the context window model offers" (the owner's word of 10-25).
    // A fork is not one: it carries the main agent's whole request, so it keeps the window that request was made for —
    // in the standard one, a fork of a 1M chat past 200k would stop at its first round.
    const windowChosen = host && !host.fork ? null : memState?.sit?.settings?.model?.window;
    const windowOf = sessionWindowFor(cfg, model, windowChosen);
    const loopWindow = windowOf.tokens || 0;
    // The model the prompt names, as the parse stage reads it: no level, speed or tier rides it, so a change of effort,
    // fast mode or flex moves no byte of the prompt and keeps its cache (the owner's of 12-05); another model does.
    const promptModel = readModelName(cfg, model).base;
    // One assembly for the loop and the New Task board (agent/system.js, HarnessV3-NewTask NT-D6).
    // The newest compaction the chat stands on: a skill its agent turned on since is held out of the list until a newer one.
    const rewound = sessionChain && archiveOf?.rewoundOf ? archiveOf.rewoundOf(sessionChain) : [];
    const headNow = () => sessionChain && archiveOf?.getCompactions ? standingHead(archiveOf, sessionChain, rewound) : 0;
    const compactionHead = headNow();
    // The instruction files as the chat's prompt was written with them, since its newest compaction: told as they were,
    // so an edit mid-chat moves no byte of the prompt (the owner's of 11-07) — the change rides the next message (below).
    const instrChain = !host && !forked && sessionChain && archiveOf?.mergeMeta ? sessionChain : null;
    // Read in the folder the turn works in: a chat moved to another (core/move-note.js) reads its files there anew.
    const keptRead = chainMeta.instructionsRead;
    const chatKept = instrChain && Number(keptRead?.head) === compactionHead && keptRead?.root === root &&
      keptRead.remoteAccess === remoteAccess && keptRead.texts && typeof keptRead.texts === "object" ? keptRead.texts : null;
    // Whether it reads them at all (`instructions.load`), as the prompt it stands on was written with it: moved mid-chat,
    // from its next compaction.
    const loadOn = instructionsOn(doc, instrChain ? { archive: archiveOf, chain: instrChain, head: compactionHead } : null);
    // Another machine's agents' chat is told its folder's instruction files alone: the person's own
    // (`instructions.userFiles`, from their home folder) are theirs — under Full control, it reads them as theirs.
    const yoursOut = fenced && doc?.instructions?.userFiles?.length;
    const instrDoc = doc && (yoursOut || loadOn !== (doc.instructions?.load !== false)) ? { ...doc, instructions: { ...doc.instructions, load: loadOn, ...(yoursOut ? { userFiles: [] } : {}) } } : doc;
    // Nor is it told where this Filament listens or its command line — its admin API and its settings are the person's,
    // never their business (the x-sec hunt's): only that Filament runs it. Under Full control it is told, as the person is.
    const envSaid = fenced && environment?.harness ? { ...environment, harness: { command: environment.harness.command, listen: null } } : environment;    // A patch's folders hold none of the project's files until read: its instruction files are the session folder's.
    const patchNow = patchHold?.now() || null;
    const instructionsKept = chatKept || (patchNow && instrDoc && !forked ? instructionsOver(instructionsBlock(instrDoc, root).read, patchNow) : null);
    // Freeze whether the active orchestrator turned parallel workers on for this compaction span so Turn 1 of an
    // orchestrator chat gets `parallelOn` in its system prompt while mid-chat orchestrator switches never mutate the
    // system prompt bytes (keeping the prompt cache warm).
    const keptMetaParallel = instrChain && Number(chainMeta.metaParallel?.head) === compactionHead && typeof chainMeta.metaParallel?.on === "boolean" ? chainMeta.metaParallel.on : null;
    const metaParallel = host || forked ? false : keptMetaParallel !== null ? keptMetaParallel : parallelWriters(activeMeta);
    if (instrChain && keptMetaParallel === null) archiveOf.mergeMeta(instrChain, { metaParallel: { head: compactionHead, on: metaParallel } });
    // What the prompt is written from, kept: a switch to another model the turn takes writes it again for that model.
    const sysInput = { cfg, doc: forked ? null : instrDoc, root, readerModel, off, web, mcp: mcpLine, host, requestSystem: sysText, environment: envSaid, model: promptModel, window: loopWindow, graph: graphOn, asks: asks.length > 0, launches, noTools: wordsOnly, added: wordsOnly ? [] : added.folders, browser: browserOn, skillSet: forked ? null : skillsBase, hooksSaid: startSaid, instructionsKept, metaParallel };
    const sys = loopSystem(sysInput);
    const { skillSet, instr } = sys;
    // A $<name> in the message names a skill its agent loads with the skill tool, as it needs it (the owner's of 11-07).
    // A plugin's command the message names is the request itself: it rides the message whole, as every skill it names
    // does where the turn offers no skill tool — kept with it as the lines above are, never the system prompt, whose
    // bytes would move for this turn alone. A fork's messages hold the main agent's, and a failed try's message that
    // goes on holds what its start put on it.
    const typed = forked || !doc || goingOn ? "" : newestUserText(format, body);
    const called = typed ? calledNotes(skillsBase, typed).filter((c) => !skillOn || c.skill.kind === "command") : [];
    for (const c of called) {
      messages = withNote(messages, c.text);
      said.tail.push(c.text);
    }
    const tagged = typed && skillOn ? taggedSkills(skillsBase, typed).filter((n) => !called.some((c) => c.skill.name === n)) : [];
    // The instruction files the prompt keeps: recorded as it first tells them; one changed on disk since is told on this
    // message once, kept with it as the lines above are, until a compaction writes the prompt with it.
    if (instrChain && instr) {
      if (!instructionsKept) archiveOf.mergeMeta(instrChain, { instructionsRead: { head: compactionHead, root, remoteAccess, texts: instr.read }, instructionsTold: null });
      else {
        // What the prompt read now that the chat kept none of — a name the list gained, a folder listed since (n5) — is
        // kept from here on as it was read, so a later edit of it moves no byte either.
        const gained = chatKept ? Object.keys(instr.read).filter((p) => !Object.hasOwn(chatKept, p)) : [];
        if (gained.length) archiveOf.mergeMeta(instrChain, { instructionsRead: { head: compactionHead, root, remoteAccess, texts: { ...chatKept, ...Object.fromEntries(gained.map((p) => [p, instr.read[p]])) } } });
        const toldNow = openings?.restored ? openings.files.get(compactionHead) || {}
          : Number(chainMeta.instructionsTold?.head) === compactionHead ? chainMeta.instructionsTold.hashes || {} : {};
        // A turn that goes on after its failed try sends no message of its own to tell them on: the next one does.
        const changed = goingOn ? [] : instructionsChanged(instructionsKept, instructionsBlock(instrDoc, root).read, toldNow);
        for (const c of changed) {
          messages = withNote(messages, c.text);
          said.tail.push(c.text);
        }
        if (changed.length) {
          files = { head: compactionHead, hashes: Object.fromEntries(changed.map(c => [c.path, c.hash])) };
          if (!openings?.restored) files.hashes = { ...toldNow, ...files.hashes };
          (rec.changes ||= []).push(`agent: ${changed.length} instruction file${changed.length === 1 ? "" : "s"} changed since the chat's prompt was written — told on the message; the prompt keeps the old text until the next compaction`);
        }
      }
    }
    if (instr?.text) {
      rec.agent = { ...rec.agent, instructions: { hash: instr.hash, files: instr.files.map((x) => x.file), ...(instr.missing.length ? { missing: instr.missing } : {}), ...(instr.sessionChars ? { sessionChars: instr.sessionChars } : {}), ...(skillSet.skills.length || called.length || tagged.length ? { skills: skillSet.skills.length, triggered: [...called.map((c) => c.skill.name), ...tagged] } : {}) } };
      (rec.changes ||= []).push(`agent: instructions in the system prompt — ${[...instr.files.map((x) => `${x.file} (${x.chars.toLocaleString()} chars${x.truncated ? ", cut" : ""})`), ...(instr.sessionChars ? [`session text (${instr.sessionChars} chars)`] : []), ...(skillSet.skills.length ? [`${skillSet.skills.length} skill${skillSet.skills.length === 1 ? "" : "s"} listed`] : [])].join(", ")} (hash ${instr.hash})`);
    }
    if (called.length) (rec.changes ||= []).push(`agent: ${called.map((c) => c.skill.name).join(", ")} called — whole on the person's message, kept with it`);
    if (tagged.length) (rec.changes ||= []).push(`agent: the message tags ${tagged.join(", ")} — the agent's to load with the skill tool, nothing of ${tagged.length === 1 ? "it" : "them"} sent`);
    if (instr?.missing.length) (rec.changes ||= []).push(`agent: instruction file${instr.missing.length === 1 ? "" : "s"} not found in the working folder or the folders above it: ${instr.missing.join(", ")}`);
    if (instr?.yoursMissing.length) (rec.changes ||= []).push(`agent: your instruction file${instr.yoursMissing.length === 1 ? "" : "s"} not found: ${instr.yoursMissing.join(", ")}`);
    if (instr?.same.length) (rec.changes ||= []).push(`agent: told once — ${instr.same.map((x) => `${x.file} holds what ${x.as} holds`).join(", ")}`);
    for (const p of skillSet.problems) (rec.changes ||= []).push(`agent: skills — ${p}`);
    // What the plugins on here left out (HarnessV4_SpacesPlugins_Plan B3), in their words.
    for (const n of Array.isArray(doc?.plugins?.notes) ? doc.plugins.notes : []) (rec.changes ||= []).push(`agent: plugins — ${n}`);
    const { overlay } = sys;
    if (overlay) (rec.changes ||= []).push("agent: the operator's system prompt overlay is in force (agentLoop.systemPrompt)");
    const native = instrChain && memState?.sit?.composed && archiveOf?.chainSettings && archiveOf?.putMessage && archiveOf?.newestCompactionId;
    const memoryNow = wordsOnly ? [] : (forked?.tools || body.tools || []).filter(t => isMemoryTool(t?.name || t?.function?.name));
    let composedChoice = memState?.sit?.promptChoice;
    const selectPrefix = (system, name, settings, tell = false, prior = chainMeta.loopPrefix, head = compactionHead, choice = composedChoice) => {
      if (!native) return null;
      const place = placeOfName(settings, name);
      return warmPrefix({
        archive: archiveOf, chain: instrChain, choice, prior, root, model: readModelName(settings, name).base, tell,
        head, system, tools, memory: memoryNow, names: mcpNames, connectors: mcpTools, remoteAccess, notice: openings?.notice,
        destination: [place?.route.upstream, place?.sent, routeWires(settings, name), wordsOnly],
      });
    };
    let prefix = selectPrefix(sys, model, cfg, keepsSaid);
    const notice = prefix?.notice;
    if (mcpNote && !prefix?.held) {
      messages = withNote(messages, mcpNote.text);
      said.tail.push(mcpNote.text);
      (rec.changes ||= []).push(`agent: the session's MCP servers changed since its last turn (${[mcpNote.gone.length ? `gone: ${mcpNote.gone.join(", ")}` : "", mcpNote.added.length ? `new: ${mcpNote.added.join(", ")}` : ""].filter(Boolean).join("; ")}) — the newest message carries the note in this request alone`);
    }
    if (prefix?.note) {
      messages = withNote(messages, prefix.note);
      said.tail.push(prefix.note);
      if (!prefix.event) (rec.changes ||= []).push("agent: tool or instruction changes relayed on the new message. The cached descriptions stay in place.");
    }
    if (prefix?.event === "prefix missing") (rec.changes ||= []).push("agent: could not restore the stored system and tool descriptions. The current ones replace them.");
    const shownTools = prefix?.tools ?? tools;
    const aliases = mcpIndex?.aliases;
    let declaredNames = mcpNames;
    let unavailable = {};
    const bindNames = selected => {
      declaredNames = selected?.names ?? mcpNames;
      unavailable = selected?.bindings?.gone ?? {};
      if (!mcpIndex) return;
      const back = selected?.bindings?.back;
      if (!back?.length) {
        mcpIndex.aliases = aliases;
        return;
      }
      const active = new Map(aliases);
      for (const [name, tool] of back) if (name !== tool.name) active.set(name, tool);
      mcpIndex.aliases = active;
    };
    bindNames(prefix);
    let request = prefix?.request ?? sys.request;
    let standing = prefix?.system ?? sys.standing;
    let read = sys.instr?.read ?? sysInput.instructionsKept;
    const fullSystem = forked ? forked.system : native ? systemSent(request, standing) : request + standing;
    // Memory appends these to each tick after the loop builds it. The briefing is already in fullSystem.
    let memoryTools = prefix?.memory ?? memoryNow;
    // What the session's MCP servers add to every request — their tools and the prompt's sentence naming them: the
    // loop's furniture with them less without — kept on the session for `/autofit` (TL-D22), whose furniture
    // (`loopFixedOf`) counts it for the servers the session still has, each server's share in proportion to its
    // tools' weight. Rewritten only when it changed. What it moved since the turn's composition weighed it (`mcpMoved`)
    // goes into the turn's receipt: its count holds the servers as this turn connected them.
    let mcpMoved = 0;
    if (!host && sessionChain && archiveOf?.mergeMeta && archiveOf?.metaOf) {
      const live = mcpServers.filter((s) => s.conn);
      // The skill tool is the skills', not a server's: it stays on the loop's side of the split.
      const loopOwn = skillOn ? [...own, SKILL_TOOL] : own;
      const whole = estimateTokens(sys.text) - estimateTokens(sys.withoutMcp) + estimateTokens(JSON.stringify([...tools, ...memoryTools])) - estimateTokens(JSON.stringify([...loopOwn, ...memoryTools]));
      // A server weighs the tools the request declares of it, and its line in the prompt where the door reaches some of
      // them; the door's own weight goes with those.
      const parts = live.map((s) => {
        const line = mcpLine.find((l) => l.name === s.name);
        return estimateTokens(`${mcpCore.has(s.name) ? JSON.stringify(mcpDeclared.get(s.name) || []) : ""}${line?.door ? doorLines([{ name: s.name, note: notes.get(s.name) || "" }]) : ""}`);
      });
      const all = parts.reduce((a, b) => a + b, 0);
      let upTo = 0;
      let given = 0;
      const weight = live.map((s, i) => {
        upTo += parts[i];
        const share = Math.round((whole * upTo) / all) - given;
        given += share;
        return { key: specKey(/** @type {any} */ (mcpSpecs.find((m) => m.name === s.name))), name: s.name, tokens: share };
      });
      const had = archiveOf.metaOf(sessionChain, ["mcpWeight"])?.mcpWeight;
      if (JSON.stringify(weight) !== JSON.stringify(had || [])) archiveOf.mergeMeta(sessionChain, { mcpWeight: weight.length ? weight : undefined });
      // The composition counted what was kept of the servers the settings still have (service.js `mcpWeightOf`).
      const kept = new Set((Array.isArray(memState?.sit?.settings?.plugins?.mcp) ? memState.sit.settings.plugins.mcp : []).filter((/** @type {any} */ m) => m && typeof m === "object").map((/** @type {any} */ m) => specKey(m)));
      mcpMoved = weight.reduce((n, w) => n + w.tokens, 0) - (Array.isArray(had) ? had : []).reduce((/** @type {number} */ n, /** @type {any} */ w) => n + (kept.has(String(w?.key)) ? Number(w?.tokens) || 0 : 0), 0);
    }

    // The truthful composition stamp (option B): the `composed` pipeline stage stamped rec.view.composition from the
    // composer's body, which deliberately carries NO system text or tools (service.js — the loop adds them here on
    // the way out), so Tools read 1 in the meter. Now that fullSystem and the real tool set exist, restamp the
    // composition with what actually goes on the wire, so the meter's breakdown is a measurement, not a remainder.
    try {
      // `messages` is the loop's own (anthropic-shaped, as its door takes them) — what the ticks actually send, a failed
      // try's work after them where the turn goes on with it.
      const realComp = composition(goingOn ? [...messages, ...goingOn.work] : messages, "anthropic", { system: fullSystem, tools: shownTools });
      rec.view = { ...(rec.view || {}), composition: realComp };
    } catch { /* a composition hiccup must never fail the turn */ }

    // The client-visible reply: the same writer the agent upstreams use, with the loop's blocks recorded beside it
    // so the JSON a non-streaming client gets is the streamed deltas by construction.
    const reply = createAgentReply({
      res,
      format,
      model: body.model,
      requestId: rec.id,
      upstreamId: "agent-loop",
      stream,
      heartbeatMs: agentHeartbeatMs,
      pacingMs: 0,
      onFirstByte: () => usage.firstByte(rec),
      idPrefix: "agent",
      sideEvents: runEvents === true && !!runs,
    });
    /** @type {any[]} */
    const blocks = [];
    let open = null;
    // The words go to the live-words hub too, as they go to the turn's own page (HarnessV3-Launch LD-D16): a page that
    // joins the turn reads them there.
    const emitText = (t) => {
      if (!t) return;
      if (open?.type === "text") open.text += t;
      else blocks.push((open = { type: "text", text: t }));
      liveWords?.piece(rec.id, "text", t);
      if (stream) reply.streamText(t);
    };
    const sink = {
      text: (t) => {
        if (!t) return;
        if (host) registry?.streamed(host.id, "text", t.length);
        emitText(t);
      },
      thinking: (t) => {
        if (!t) return;
        if (host) registry?.streamed(host.id, "thinking", t.length);
        if (open?.type === "thinking") open.thinking += t;
        else blocks.push((open = { type: "thinking", thinking: t }));
        liveWords?.piece(rec.id, "thinking", t);
        if (stream) reply.streamThought(t);
      },
      // The signature lands on the newest unsigned thinking block: on the open one while it streams (the provider's
      // signature_delta arrives before the block closes), or on the assembled one a JSON upstream delivered whole.
      signThinking: (sig) => {
        if (!sig) return;
        const target = open?.type === "thinking" ? open : [...blocks].reverse().find((b) => b.type === "thinking" && !b.signature);
        if (!target || target.signature === sig) return;
        target.signature = sig;
        if (stream && target === open) reply.streamSignature(sig);
      },
      endBlock: () => {
        open = null;
        liveWords?.endBlock(rec.id);
        if (stream) reply.breakBlock();
      },
      // How many reply blocks exist so far (thinking and text, in order). The loop stamps it on each round-start, so
      // the page can place a round's cards after that round's own blocks — the anchor the wire's chronology gives.
      count: () => blocks.length,
    };
    const topic = `run:${rec.id}`;
    const history = requestHistory({
      archive: archiveOf, parent: rec, positions: openings?.positions, folded: openings?.folded, shownResults: openings?.shownResults,
      hiddenThinking: openings?.hiddenThinking,
      chain: memState?.prep?.turn ? sessionChain : null, worker: host?.history ?? !!host, alongside: !!memState?.sit?.alongside,
      expected: !!(native && chainMeta.loopPrefix),
      window: memState?.sit?.composed ? "harness" : memState?.sit?.window,
      scope: native ? {
        turn: memState?.prep?.turn, ...(resume && { joined: parked && !resumeAhead?.fresh ? true : resumeAhead?.joins ?? true }),
        head: compactionHead, project: chainMeta.projectChange ?? chainMeta.openingOrigin ?? null, rewound: rewound.length,
        rewind: rewound.reduce((last, row) => Math.max(last, row.at), 0),
        keep: doc?.model?.thinking?.keepInHistory === true,
        effort: doc?.model?.effort, budget: doc?.model?.thinking?.budget, maxTokens: doc?.model?.maxTokens,
        results: doc?.context?.results || "keep",
        stubChars: doc?.context?.view?.stubChars ?? 160, foldImages: doc?.context?.view?.foldImages ?? true,
      } : null,
    });
    // A pause may have crossed a compaction or a switch while the question waited.
    const pausedOn = resume?.paused.model || "";
    const pausedThrough = resume?.paused.upstream ?? null;
    const goesThrough = routeForName(cfg, model)?.upstream ?? null;
    const sameBase = !!pausedOn && sameRouteModel(cfg, pausedOn, model);
    if (resume && pausedOn && !(sameBase && pausedThrough === goesThrough)) {
      const convo = resume.paused.convo.slice();
      const left = history.omit(convo, 0, "destination");
      if (left) {
        resume = { ...resume, paused: { ...resume.paused, convo } };
        const was = readModelName(cfg, pausedOn).base;
        const where = sameBase ? `through ${pausedThrough || "no provider"} and goes on through ${goesThrough || "no provider"}` : `and goes on with ${readModelName(cfg, model).base}`;
        (rec.changes ||= []).push(`agent: ${unboundWords(left)} of ${was}'s left out: the turn paused on it ${where}, which cannot read ${left === 1 ? "it" : "them"}`);
      }
    } else if (resume && compactedPause >= 0) history.omit(resume.paused.convo, compactedPause, "compaction");
    if (prefix?.event) history.prefixChanged(prefix.event);
    else if (native && !chainMeta.loopPrefix && chainMeta.openingUpgrade) history.prefixChanged("upgrade");
    let refreshStanding = false;
    const onEvent = (evt) => {
      // Folding only this turn's rounds keeps the cached prefix through its opening message.
      if (evt.type === "compaction" && evt.toTurn) warmCache = null;
      if (evt.type === "compaction" && evt.toTurn && instrChain && memState?.sit?.composed) refreshStanding = true;
      if (evt.type === "round-cache" && lastCall) evt = { ...evt, ttlMs: lastCall.profile.cacheTtlMs };
      events.publish(topic, evt);
      if (host) registry?.relay(host.id, evt);
    };
    runs?.startRun({
      id: rec.id,
      kind: host ? "subagent" : "agent-turn",
      title: host ? `sub-agent ${host.id}` : body.model,
      parentId: host && rec.subagentOf && rec.subagentOf !== "owner" ? rec.subagentOf : null,
      // `steerImages`: a note sent into the session's own turn may carry pictures, which the loop hands its model with
      // the words at the round boundary (a sub-agent's run takes words only).
      // `chain`: the session the run belongs to, as its record's memory says — the harness sidebar reads it off the runs
      // list instead of fetching each run's full record every poll (BUG-14/15/19: those fetches held the browser's
      // connections). A sub-agent's is its launching session's. `second`: a second look or a check (S3b, S5d), whose
      // answer stays where it was asked — the sidebar gives its chat no working mark and no unread dot for it; nor for
      // `weighs`, a fork that weighs the person's message aside (the owner's forked steer of 11-04), by the message's id.
      // `hooks`: the session's hooks run commands in this run that no call of it says (app/watchers/own-times.js reads it).
      meta: { model, mode, root, promptVersion: PROMPT_VERSION, resumed: !anew, session: sessionKey.slice(0, 64), ...(hooks?.commands ? { hooks: true } : {}), ...(host ? { subagent: host.id, card: host.card.tag, chain: chainRef || null, ...(host.second ? { second: true } : {}), ...(host.weighs ? { weighs: host.weighs } : {}) } : { steerImages: true, chain: sessionChain || chainRef || null }) },
      ...(host?.brief ? { brief: host.brief } : {}),
    });
    // A server the chat's agent could not reach (`unreached`), on the chat's page before the agent's first round.
    unreached.say = () => {
      for (const server of unreached.owed) {
        unreached.owed.delete(server);
        const r = reachNoted?.owed(String(sessionChain), server, OWN_AGENT);
        if (!r) continue;
        const source = blocked?.get(server) || here.find((m) => m.name === server);
        onEvent({ round: 0, ...unreachedNotice(r, OWN_AGENT, source || null) });
        reachNoted?.said(String(sessionChain), server, OWN_AGENT);
      }
    };
    unreached.say();
    // Its words are held from the run's start to its end (`closeRun`).
    liveWords?.start(rec.id);
    if (runs) reply.markRun();
    if (host) registry?.attach(host.id, rec.id);
    // The harness's own turn carries its run's events in the reply, from run-start to run-end (HarnessV3-Responsiveness
    // R3): the page used to open a second stream per turn for them, one of the six connections a browser gives this
    // host. The follow ends at run-end (which the loop's end publishes before the reply closes), or when the reply can
    // take no more; a page that missed the tail follows the run from its last event.
    /** @type {{ stop: () => void } | null} */
    let carried = null;
    if (runEvents === true && stream && runs) {
      const page = runs.events(rec.id, { since: 0, limit: 5000 });
      if (page) carried = followRunEvents(runs, rec.id, page, { pageSize: 5000, send: (evt) => reply.runEvent(eventJson(evt)) });
      // A reply that ends before its run does (a pause keeps the run open for the resume) lets go of it too.
      res.once("close", () => carried?.stop());
    }
    // The reply's head carries the run id the harness steers by: it opens now, not with the first text or the 15 s
    // heartbeat (BUG-06) — a turn whose first round was a bare tool call left the page without a run id for 15 s,
    // and a Stop in that window cancelled the turn instead of stopping it. The head is not the reply: the request
    // stays "pending" until the loop's first real output (opening the stream never counts as the first byte).
    if (stream) reply.ensureStart();
    const closeRun = (status, summary) => {
      runs?.endRun(rec.id, { status, summary });
      liveWords?.end(rec.id);
    };
    const costOf = (id) => (id && usage.byId.get(id)?.cost) || 0;
    const writingOf = (id) => (id ? writingMs(usage.byId.get(id)) : null);
    const cacheSaidOf = (id) => cacheSaid(id ? usage.byId.get(id)?.tokens : null);
    // A request can have several rewrite notices and a refusal. Its first notice carries the totals.
    const charged = new Set();
    const rewriteCost = id => {
      if (!id || charged.has(id)) return {};
      charged.add(id);
      const r = usage.byId.get(id);
      const t = r?.tokens;
      if (!t || !cacheSaid(t)) return { cost: r?.cost ?? null };
      const up = config().upstreams.find(u => u.id === r.upstream);
      const writeCost = estimateCost(r.upstreamModel || r.model, t, up?.pricing, {
        oneRequest: true, writesOnly: true, fast: r.speed === "fast", flex: r.speed === "flex",
      });
      return { cacheRead: t.cacheRead || 0, cacheWrite: t.cacheWrite || 0, writeCost, cost: r.cost ?? null };
    };
    // A tick is memory-quiet on the developer's own chain: the parent request already archived, briefed and captured
    // this conversation, so the tick only takes the memory tools (`x-filament-memory: tools`), scoped to that chain. A
    // chat Memory settings leave out has memory leave every tick out too, each naming the chat (memory/brain.js
    // `chatLeftOut`): none of memory's tools ride them, and filament_recall does, which reads only the chat's own record
    // (pipeline/stages/situate.js). `x-filament-agent-of` names the tick's source and keeps it in the run tree. The
    // folder a tick names is the project's: a worktree sub-agent's ticks name the session's folder, as its request did.
    // A sub-agent's calls are background work: at a provider with a ceiling they wait behind the developer's turn
    // (`x-filament-background`, HarnessV3-AtHome AH-F5).
    /** @type {Record<string, string>} */
    const asBackground = host ? { "x-filament-background": "1" } : {};
    // Another machine's agents' chat's calls say so, its ticks and its compaction's fork alike: this machine's own models
    // answer them, never a third machine's (services/devices.js `AGENTS_CHAT_HEADER`).
    /** @type {Record<string, string>} */
    const theirsSaid = agentsChat ? { [AGENTS_CHAT_HEADER]: "1" } : {};
    const lineage = { "x-filament-agent-of": rec.id, "x-filament-cwd": sessionCwd, ...asBackground, ...theirsSaid };
    let warmedFor = model;
    const lifetime = (/** @type {any} */ settings, /** @type {string} */ name, /** @type {any} */ connection) => cacheLifetime(connection, name, {
      choice: settings?.model?.cacheTtl, defaultTtl: settings?.model?.defaultCacheTtl,
      worker: !!host, forkMs: forked?.ttlMs,
      warmMs: warmCache && name === warmedFor && Date.now() < warmCache.until ? warmCache.ttlMs : 0,
    }).ttl;
    const ttlHeaders = (/** @type {import("./profile.js").TurnProfile} */ sent) => ({ "x-filament-cache-ttl": sent.cacheTtlMs === 3_600_000 ? "1h" : "5m" });
    // A tick answers memory's calls in the loop's own next round, from what Filament tells it they returned (`onMemory`):
    // the loop's limits bound them, never a count of rounds hidden inside one call (pipeline/dispatch/memory-loop.js).
    let turnUser = -1;
    /** @returns {Record<string, string>} */
    const turnMarker = () => turnUser >= 0 ? { "x-filament-cache-turn": String(turnUser) } : {};
    // A tick or a prefix fork reads the same briefing as the native turn, including its capture exclusions.
    /** @type {Record<string, string>} */
    const windowHeaders = !host && memState?.sit?.client === "harness" ? { "x-filament-client": "harness" } : {};
    const tickHeaders = {
      ...lineage,
      ...windowHeaders,
      "x-filament-memory": "tools",
      "x-filament-answers-memory": "1",
      ...(conversationId ? { "x-filament-conversation": conversationId } : {}),
      ...(chainRef ? { [CHAIN_HEADER]: chainRef } : {}),
      ...sessionNamed,
    };
    /** The turn's model calls as they are made — a sub-agent's run that throws still reports what it spent. @type {string[]} */
    const tickIds = [];
    /**
     * What those calls spent (`callSpend`), read off each one's record as it comes back — a record closes before its
     * reply ends. A turn's outcome is its own model calls' (M7-D48): its sub-agents' and the reader's are their own.
     */
    const ownSpend = { tokensIn: 0, tokensOut: 0, costs: /** @type {(number | null)[]} */ ([]) };
    /**
     * The newest call that came back whole: its messages as they went out (the loop replaces messages, never edits a
     * sent one, so the array's copy stays byte-true), its reply, and when it was sent — what the provider holds in its
     * cache for this conversation, which Enhance forks. `prompt`: its own request's prompt as the provider counted it
     * (the reply's usage, its first round's: `heldOf`) — never its record's tokens, which add up every round of memory's
     * tools answered inside the call. `profile`: the one it was sent with (agent/profile.js), whose cache a fork reads.
     * @type {{ body: any, reply: any[], sentAt: number, id: string | null, prompt: number | null, output: number, profile: import("./profile.js").TurnProfile, names: import("./subagents.js").SentNames, parent?: import("./subagents.js").CacheSnapshot["parent"] } | null}
     */
    let lastCall = null;
    /**
     * What this turn's start said on its message, kept once a request of it came back whole — the one that wrote the
     * provider's cache —, never on a resume, whose start said nothing new (agent/turn-said.js).
     */
    let saidKept = false;
    const keepSaid = (accepted = false) => {
      saidKept = true;
      try {
        if (!memState?.prep?.turn) return;
        const hasStart = keepsSaid && !!(said.head.length || said.tail.length || said.mark);
        const opening = openings?.restored && opens ? openings.keep(hasStart) : null;
        if (!opening && !hasStart) return;
        const stored = hasStart && archiveOf.putMessage("user", { role: "user", content: [...[...said.head, ...said.tail].map((text) => ({ type: "text", text })), ...(said.mark ? [said.mark] : [])] });
        const start = { ...(opening && { opening }), ...(stored && { said: { head: said.head.length, hash: stored.hash, ...(notice && { notice }), ...(files && { files }) } }) };
        const id = memState.prep.turn;
        if (native && anew && !memState.prep.newTurn) {
          const row = archiveOf.getTurn(id);
          const summary = row && openings?.summary?.through === row.n ? openings.summary.id : undefined;
          if (row && !row.ended_at && (summary || history.endsWithTurn(id))) {
            if (!accepted) return;
            const { failed, retyped = [], compacted } = row.meta;
            const retry = { ...start, after: row.work.length, failure: failed ? failedLine(failed) : CUT_OFF_LINE, folded: compacted?.id, summary, user: openings.original() };
            archiveOf.mergeTurnMeta(id, { retyped: [...retyped, retry], failed: undefined });
            return;
          }
        }
        archiveOf.mergeTurnMeta(id, start);
        if (stored && files && !openings?.restored) archiveOf.mergeMeta(instrChain, { instructionsTold: files });
      } catch (e) {
        (rec.changes ||= []).push(`agent: what the turn's start said on its message could not be kept (${e instanceof Error ? e.message : String(e)}) — the next turn sends the message without it`);
      }
    };
    /**
     * What the loop took for the turn's first request, told once the provider has started answering (`saidKept`) —
     * a request no reply comes to (a usage wall, a sign-in, a 4xx) told the model nothing. `exits`: its agent's
     * background shells' ends, the lines a watch caught, a come-back's note, as hands.js `tellShellExits` took them:
     * handed back at the turn's end where none came back (`untellShellExits`), for the agent's next turn. `files`: the
     * move of the sightings of the files it read that changed since (hands.js `peekSightings`), made as one comes back:
     * until then the next look finds the same changes, and the write guard still asks for a read.
     * @type {{ exits: ReturnType<typeof tellShellExits> | null, files: (() => void) | null }}
     */
    const startTook = { exits: null, files: null };
    /**
     * A sub-agent's run says where its calls go as each is sent — its rounds' and its compactions' —: a failed turn's
     * Still open reads it (still-open.js `failedWhere`).
     */
    const onAsked = host ? (/** @type {import("../../services/call-waits.js").AskedOf} */ of) => registry?.callsGo(host.id, of) : null;
    /** @type {import("./loop.js").LoopArgs["call"]} */
    const call = async ({ body: b, turnUser: at = -1, round = 1, reservedUpstream, weights: sending = null, onDelta = null, onCall = null, signal = null, onQueue = null, onMemory = null }) => {
      const sentAt = Date.now();
      // The round's own: the turn's profile moves only at a round's start, before the loop reads it (`takeSwitch`), so
      // the one standing now is the one this body was built on.
      turnUser = at;
      for (const gap of openings?.missing.splice(0) || []) {
        if (rec.historyGaps?.some(g => g.turn === gap.turn && g.part === gap.part && g.at === gap.at)) continue;
        (rec.historyGaps ||= []).push(gap);
        (rec.changes ||= []).push(`agent: could not restore ${gap.part} of turn ${gap.turn} at messages.${gap.at} from the archive`);
      }
      const connection = config();
      const cacheTtlMs = ttlMsOf(lifetime(host ? doc : docNow() || doc, profile.model, connection));
      const refresh = refreshStanding;
      if (refresh) {
        refreshStanding = false;
        renewPrefix();
      }
      if (native || forked || refresh) {
        b.system = profile.system;
        if (profile.tools.length) b.tools = profile.tools;
        else delete b.tools;
      }
      let sentOn = cacheTtlMs === profile.cacheTtlMs ? profile : Object.freeze({ ...profile, cacheTtlMs });
      // On renewal memory prepares only its own part, which the standing prompt keeps ahead of it.
      const tick = native && refresh ? { ...b, system: standing && request ? request.slice(0, -2) : request } : b;
      const inspectPrompt = history.sending(b, at);
      // Until its first accepted request the turn's message is the newest and still its opening: what memory places there
      // goes ahead of the start's lines and is kept with the opening.
      const newest = b.messages.length - 1;
      const opening = native && opens && !saidKept ? { openings, before: said.tail[0] ?? null } : null;
      const onStanding = (/** @type {any} */ prepared) => {
        // What memory's pass added to the newest message goes on in the loop's own; what nothing keeps shows on this request.
        const added = additionsTo(b.messages[newest], prepared.messages?.at(-1));
        if (added && "content" in added) b.messages[newest] = { ...b.messages[newest], content: added.content };
        if (added && "unkept" in added) inspectPrompt.unkept?.(newest);
        // An outside caller has no saved prefix. Capture what memory offered for any fork of this round.
        if (!native && !forked) {
          const memoryTools = (prepared.tools || []).filter(t => isMemoryTool(t.name));
          sentOn = Object.freeze({ ...sentOn, system: prepared.system, memoryTools });
          return;
        }
        if (native && refresh) {
          request = prepared.system?.trim() ? prepared.system + (standing ? "\n\n" : "") : "";
          b.system = systemSent(request, standing);
          profile = withPrefix(b.system, sentOn.tools);
          sentOn = Object.freeze({ ...profile, cacheTtlMs });
        }
        applyPrefix(prepared, sentOn);
      };
      const accept = (/** @type {string | null} */ id) => {
        for (const row of history.accepted(id)) {
          const entry = { ...row, round, request: id, ...rewriteCost(id) };
          (rec.promptRewrites ||= []).push(entry);
          onEvent({ type: "prompt-rewrite", ...entry });
        }
        if (prefix) {
          if (!prefix.keep(request)) (rec.changes ||= []).push("agent: could not save the tool list and instructions for this request.");
          prefix = null;
        }
        if (!saidKept) keepSaid(true);
      };
      // `signal` is the loop's cut (the client's hang-up or the harness's stop); a caller without one gets the hang-up.
      host?.reservation?.verify();
      const r = await internalCall({
        body: tick, inspectPrompt, onStanding, opening,
        onInterrupted: id => { tickIds.push(id); accept(id); },
        reservedUpstream: host?.reservation?.upstream ?? reservedUpstream, weights: sending,
        headers: { ...tickHeaders, ...ttlHeaders(sentOn), ...turnMarker() },
        signal: signal || clientAbort?.signal, onDelta, onCall, onQueue, onMemory, onAsked,
      });
      if (r.id) tickIds.push(r.id);
      // What of the conversation was left out to get the call through the front door, said once on the turn's record.
      for (const n of r.notes || []) if (!(rec.changes ||= []).includes(n)) rec.changes.push(n);
      const s = callSpend(r.id ? usage.byId.get(r.id) : null);
      ownSpend.tokensIn += s.tokensIn;
      ownSpend.tokensOut += s.tokensOut;
      ownSpend.costs.push(s.usd);
      // A sub-agent's run says what it has spent as it goes: the Team view's cards show it (HarnessV3-Views V3).
      if (host) registry?.spent(host.id, pricedSum(ownSpend.costs));
      if (r.ok && Array.isArray(r.json?.content) && !declinedOf(r.json)) {
        accept(r.id);
        const parent = !host && r.upstream && !r.notes?.length && memState?.prep?.turn && archiveOf?.newestCompactionId && connection === config()
          ? { turn: Number(memState.prep.turn), compaction: archiveOf.newestCompactionId(memState.prep.chain), upstream: r.upstream, effort: sentOn.effort ?? null, window: sentOn.window, settings: new WeakRef(connection) }
          : undefined;
        warmedFor = sentOn.model;
        warmCache = { ttlMs: cacheTtlMs, until: sentAt + cacheTtlMs };
        lastCall = { body: { ...b, messages: b.messages.slice() }, reply: r.json.content, sentAt, id: r.id, prompt: heldOf(r.json.usage), output: Number(r.json.usage?.output_tokens) || 0, profile: sentOn, names: declaredNames, parent };
      }
      if (r.ok && !saidKept) keepSaid();
      // …and the agent has the changed files its first request named as they stand: their sightings move (`startTook`).
      if (r.ok && startTook.files) {
        const moved = startTook.files;
        startTook.files = null;
        moved();
      }
      // The request that carried where the agent stands came back whole: the turn's start is kept on its task graph.
      if (r.ok && graphBegun) {
        const begun = graphBegun;
        graphBegun = null;
        begun();
      }
      // …and the one that carried the turn-end gate's line: its tasks are told (`idleOwed`).
      if (r.ok && idleOwed && graphs && graphChain) {
        const ids = idleOwed;
        idleOwed = null;
        graphs.idleAtEndSaid(graphChain, ids);
      }
      return r;
    };
    // `loop.resultCapChars` (HarnessV2 §6.3): a result longer than the cap reaches the model as its head plus a
    // pointer, at the time it happens, so the live turn stays inside the window too; the whole result is archived
    // as a message of its own, named on the turn's `meta.capped`, and `filament_recall({ result })` brings it back:
    // memory offers the tool on every tick of a chat Filament runs, one Memory settings leave out among them (its turn is
    // kept, `prep.leftOut`). A turn memory keeps no row of has nowhere to keep the whole, and its results go whole.
    const resultCap = resultCapOf(memState?.sit?.settings?.loop || null, cfg.agentLoop || {});
    let capped = 0;
    /** @param {string} name @param {string} out */
    const capResult = (name, out) => {
      if (!resultCap || out.length <= resultCap || !archiveOf?.putMessage || !memState?.prep?.turn) return out;
      const ref = resultRef(out);
      try {
        const stored = archiveOf.putMessage("user", { role: "user", content: [{ type: "tool_result", tool_use_id: `capped-${ref}`, content: out }] });
        const turnRow = archiveOf.getTurn?.(memState.prep.turn);
        const list = Array.isArray(turnRow?.meta?.capped) ? turnRow.meta.capped : [];
        if (!list.some((/** @type {any} */ c) => c?.ref === ref)) archiveOf.mergeTurnMeta(memState.prep.turn, { capped: [...list, { ref, hash: stored.hash, chars: out.length, tool: name }] });
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} agent: a ${out.length}-character ${name} result could not be archived whole (${e.message}); sent whole instead`);
        return out;
      }
      capped++;
      const head = headChars(out, resultCap);
      return `${head}\n…[Filament: ${out.length - head.length} more characters archived, not shown (loop.resultCapChars ${resultCap}); filament_recall({ result: "r:${ref}" }) brings the whole result back]`;
    };
    /**
     * A source's result as the loop takes it: words cut to the cap, or an image result whole (HarnessV3-Tools
     * TL-D17) — its words are the line naming the image, and the image is not words to cut.
     * @param {string} name @param {unknown} got
     */
    const settled = (name, got) => (got instanceof MediaResult ? got : capResult(name, String(got)));
    // What Filament keeps whole of a chat server's answer past the result budget (app/result-store.js, s6 g-results),
    // under the chat its recall reads a pointer back by (memory-tools.js: `chain:<chain>`), memory on or off — only where
    // the turn's requests carry filament_recall (memory-prepare.js offers it for the prepared chat alone), so no pointer
    // is handed that nothing reads back.
    const resultsOf = /** @type {import("../../core/ports.js").ResultStore | null} */ (/** @type {any} */ (memory).results || null);
    const resultsChain = memState?.prep?.chain ?? null;
    const resultsKey = resultsOf && resultsChain ? `chain:${resultsChain}` : null;
    /**
     * A chat server's answer, whole as its source gave it, as the loop takes it: within the result budget as it is, else
     * its head and the pointer to it kept whole, which filament_recall reads back a part at a time — a picture beside it
     * kept. One the store could not keep goes as its head all the same, and words that say why the rest is not there.
     * @param {string} name @param {string | MediaResult} got @returns {Promise<string | MediaResult>}
     */
    const keptWhole = async (name, got) => {
      const text = got instanceof MediaResult ? got.text : String(got);
      if (Buffer.byteLength(text) <= RESULT_BUDGET_BYTES) return got;
      let fit;
      try {
        fit = fitAnswer(text, RESULT_BUDGET_BYTES, await /** @type {any} */ (resultsOf).put(resultsKey, text)).text;
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} agent: a ${text.length}-character ${name} result could not be kept whole (${e?.message || e}); cut instead`);
        fit = fitAnswer(text, RESULT_BUDGET_BYTES, null, String(e?.message || e)).text;
      }
      return got instanceof MediaResult ? new MediaResult(fit, got.media) : fit;
    };
    // The folders a worker's copy links in from the developer's — its dependency folders (AT-D8): the copy's own to read,
    // as the permits say, so the file tools' fence lets a read follow the link (the E27 hunt of 10-23). Writes have none.
    const copyLinks = host?.workdir && host.folder ? linkedIn(host.folder, host.workdir) : [];
    // A patch has none until it moves to a worktree, whose links are made then: read again at each call.
    const linksNow = () => (patchHold && host?.workdir && host.folder ? linkedIn(host.folder, host.workdir) : copyLinks);
    // Whose background shells this turn's hands reach (HarnessV3-FixRound decision 20): its session's, as the session's
    // main agent, or as the sub-agent the registry launched this run for.
    const shellOwner = { session: shellSessionOf(inboundHeaders, sessionChain), agent: host ? `subagent:${host.id}` : null };
    // What is still open for this agent (agent/still-open.js; the owner's plan of 11-02, Phase 4): a side agent's own
    // commands; a harness chat's main agent's whole list, and what it heard of it, which the chat keeps — said after its
    // fold, and with a turn's first request where it is due (`due`).
    const openNow = () => stillOpen.of(shellOwner.session, shellOwner.agent, { others: true });
    const openFor = !host && !!memState?.sit?.composed && !!shellOwner.session ? stillOpen : null;
    /** Whether the turn's first request carried what is still open (`openNews`). */
    let openSaidAtStart = false;
    // The same agent's sightings of its files (TL-D7); a delegate_read is another model's reading, not this agent's.
    const seen = sightingsOf(`${shellOwner.session}\n${shellOwner.agent ?? ""}`);
    /**
     * The hands, with a command's own timeout capped by the time the turn has left, and a bash that stops when the
     * client hangs up. Every source — a hand, MCP, the web — takes the result budget and the session's redaction and
     * applies both itself, redaction first: no secret shows half at the edge of a cut, and no mark longer than what it
     * replaced pushes a notice off the end. What a source says in an error is redacted by it the same way.
     * @type {import("./loop.js").LoopArgs["runHand"]}
     */
    const runHandFn = async (name, input, { root: r, signal, onOutput = null, movable = null, onMoved = null, mayAct = null, mayLook = null, outside = false, afterWrite = false, remote = null, ask = null }) => {
      // A write outside the chat's folder the developer said yes to passes the fence, that call alone (A2b), as does a read
      // of what a read past the folder keeps (tools.js `gate`'s `kept`). Its read,
      // grep and glob reach anywhere in every mode, as a coding agent's own reads do (the owner's of 12-19: a /plan turn
      // of a chat in Full access could not read the project it plans for). In another machine's agents' chat without
      // Full control they keep to the folder, and the fence keeps a repository's own .git and a credentials folder from
      // them (`theirs`, fs-fence.js `keptFromAgents`).
      const writes = name === "write" || name === "edit";
      const take = { maxBytes: RESULT_BUDGET_BYTES, redact, fenced: writes ? modeNow() !== "auto" && !outside : readsFenced(), theirs: fenced, past: !writes && readsPast() && !outside };
      // A patch moves to a worktree for what needs a checkout, the call past its gate (the owner's plan of 11-09): a
      // command; the language server — after a write, only where one serves the file —; a page of the folder's in the
      // browser.
      if (patchHands?.now()) {
        if (name === "bash" || name === "bash_background" || name === "powershell") await moveFor("command");
        else if (name === LSP && (!afterWrite || serverFor(resolve(r, String(input?.path || "")), lspServers, { root: r }).server)) await moveFor("language server");
        else if (name === BROWSER && pageInFolder(input, r)) await moveFor("browser page");
      }
      const reads = [...added.folders, ...worktreeReads, ...linksNow()];
      // Its fetch of an LFS file goes too: once the patch moved, its reads are a worktree's of pointers.
      if (patchHands && PATCH_HANDS.has(name)) return settled(name, await patchHand(name, input, patchHands, { root: r, signal: signal || null, owner: shellOwner, seen, ...take, reads, readRules: readFence ? { root: r, rules: readFence } : null, fetchLfs: host?.fetchLfs ?? null }));
      if (name === BROWSER) {
        // The chat's browser in the desktop app (HarnessV4_Browser_Plan BR2): what a page says is redacted as a fetched
        // page is, an error's words included, before the result budget cuts it.
        if (!browserOn || !browserChain || !browsers) throw new Error("the browser is not offered in this session");
        const clean = redact || ((/** @type {string} */ t) => t);
        try {
          const got = await browsers.call(browserChain, input, { signal: signal || null, seat: browserSeat, ...(mayAct ? { mayAct } : {}), ...(mayLook ? { mayLook } : {}) });
          return got instanceof MediaResult ? new MediaResult(clean(got.text), got.media) : capResult(name, clean(String(got)));
        } catch (/** @type {any} */ e) {
          if (redact && e instanceof Error) e.message = redact(e.message);
          throw e;
        }
      }
      // What the language server that serves a file knows of it (agent/lsp-tool.js): its words redacted as a source's
      // are, an error's included, before the result budget cuts them. In another machine's agents' chat without Full
      // control it keeps out of a repository's own .git and a credentials folder where read does (t-lsp-fence).
      if (name === LSP) {
        const clean = redact || ((/** @type {string} */ t) => t);
        try {
          return capResult(name, clean(await runLsp(input, { root: r, servers: lspServers, pool: lspPool, signal: signal || null, theirs: fenced && modeNow() !== "auto" })));
        } catch (/** @type {any} */ e) {
          if (redact && e instanceof Error) e.message = redact(e.message);
          throw e;
        }
      }
      // The door's find and load (E49): a call through it was unwrapped by the loop into the server's own tool's. What it
      // hands is whole, as a server's answer is (s6 g-native): past the result budget, its head and a pointer recall
      // reads back.
      if (name === MCP_DOOR) {
        if (!mcpIndex) throw new Error("no MCP server is connected in this session");
        const words = doorAnswer(input, mcpIndex);
        return resultsKey ? settled(name, await keptWhole(name, words)) : capResult(name, words);
      }
      // A server's resources, listed or read (agent/mcp-resources.js): its words redacted and cut as a tool's result.
      if (name === MCP_RESOURCES) {
        if (!resourcesOn) throw new Error("no MCP server in this session offers resources");
        return settled(name, await resourcesAnswer(input, resourceServers, { signal: signal || null, maxBytes: take.maxBytes, redact, idle: callIdle }));
      }
      // A skill loaded by the model (HarnessV4_SpacesPlugins_Plan B4): its text as the tool's result — one of the
      // Library's off here too, on demand, turning nothing on (the owner's of 11-07).
      if (name === SKILL_TOOL_NAME) {
        const got = skillAnswer(skillsBase.skills, input, skillsBase.plugins, skillsBase.library);
        if (!got.ok) throw new Error(got.text);
        (rec.changes ||= []).push(
          "skill" in got
            ? `agent: the skill ${got.skill.name} loaded (${got.skill.chars.toLocaleString()} chars)`
            : "plugin" in got
              ? `agent: the plugin ${got.plugin.name}'s index loaded (${got.plugin.skills.length} skill${got.plugin.skills.length === 1 ? "" : "s"} and commands named)`
              : "found" in got
                ? got.found.words
                  ? `agent: skills found for "${got.found.words}" (${got.found.on} on here${got.found.off ? `, ${got.found.off} off here` : ""})`
                  : `agent: the skills on here listed (${got.found.on})`
                : `agent: ${got.looked.action} in the folder of the skill ${got.looked.skill.name}`,
        );
        return capResult(name, got.text);
      }
      if (isMcpTool(name)) {
        // By its own name, as the loop unwraps a call (`unwrapDoor`), or by another it is called by.
        const t = mcpByName.get(name) ?? mcpByName.get(String(mcpIndex?.aliases?.get(name)?.name));
        if (!t) throw new Error(`no MCP server offers ${name} in this session`);
        // The chat's model writes for the chat's own servers alone: a worker's own were told no sampling is served.
        const serve = ask ? callServes(t.conn.name, ask, mcpSaid, ownMcp ? null : mcpSampler) : null;
        if (!resultsKey) return settled(name, await t.conn.call(t.tool, input, { signal: signal || null, ...take, serve, idle: callIdle }));
        // Taken whole, redacted, then kept within the budget (s6 g-results): an error's words too, which reach the model so.
        try {
          return settled(name, await keptWhole(name, await t.conn.call(t.tool, input, { signal: signal || null, ...take, maxBytes: Infinity, serve, idle: callIdle })));
        } catch (/** @type {any} */ e) {
          if (e instanceof McpError) e.message = String(await keptWhole(name, e.message));
          throw e;
        }
      }
      if (isWebTool(name))
        return capResult(name, String(await runWebHand(name, input, { searchEndpoint: webCfg.searchEndpoint, searchProvider: webCfg.searchProvider, searchApiKey: webCfg.searchApiKey, allowPrivate: webCfg.allowPrivate === true, signal: signal || null, ...take })));
      return settled(name, await hand(name, input, r, { signal: signal || null, onOutput, movable, onMoved, owner: shellOwner, seen, ...take, reads, readRules: readFence ? { root: r, rules: readFence } : null, remote, fetchLfs: host?.fetchLfs ?? null, env: worktreeEnv(host) }));
    };
    /**
     * Whether a browser call opens a page of the working folder's own (a `file:` address inside it): a patch's folder
     * holds only what it read and wrote, so it moves to a worktree first.
     * @param {any} input @param {string} r
     */
    const pageInFolder = (input, r) => {
      const url = typeof input?.url === "string" ? input.url.trim() : "";
      if (!/^file:/i.test(url)) return false;
      try {
        const at = relative(resolve(r), fileURLToPath(url));
        return !at.startsWith("..") && !isAbsolute(at);
      } catch {
        return false;
      }
    };
    /** `delegate_read`: one cheap-model pass over a bounded file set, through the front door like every other call. */
    const delegateRead = readerModel
      ? async (/** @type {string[]} */ paths, /** @type {string} */ question, /** @type {{ root: string, signal?: AbortSignal | null }} */ { root: r, signal: stopped = null }) => {
          const files = [];
          let total = 0;
          for (const p of paths.slice(0, READER_MAX_FILES)) {
            let text;
            try {
              // The reader takes text: an image is the line that names it (TL-D17). A patch's reads come from its overlay.
              const o = { redact, fenced: readsFenced(), theirs: fenced, past: readsPast(), reads: [...added.folders, ...worktreeReads, ...linksNow()], fetchLfs: host?.fetchLfs ?? null };
              text = String(patchHands ? await patchHand("read", { path: p }, patchHands, { root: r, ...o }) : await hand("read", { path: p }, r, o));
            } catch (/** @type {any} */ e) {
              text = `(could not read: ${e.message})`;
            }
            if (total + text.length > READER_MAX_CHARS) {
              files.push({ path: p, text: `(not read: the ${READER_MAX_CHARS}-character budget for this call is used up)` });
              continue;
            }
            total += text.length;
            files.push({ path: p, text });
          }
          const readerBody = {
            model: readerModel,
            system:
              "You answer one question about the files below, for another model that will not see them. Answer in one or two paragraphs with file references (path and line where useful). Say plainly when the files do not answer the question. No preamble.",
            messages: [
              {
                role: "user",
                content: `${files.map((f) => `### ${f.path}\n${f.text}`).join("\n\n")}\n\nQuestion: ${question}`,
              },
            ],
          };
          const r2 = await internalCall({
            // The most the reader can write, inside its window (HarnessV3-FailurePoints §13).
            body: { ...readerBody, max_tokens: callRoom(cfg, readerModel, estimateBodyTokens(readerBody)) },
            // The reader is Filament's own call: memory stays out entirely (no chain, no archive, no tools).
            headers: { ...lineage, "user-agent": "filament-agent-reader/0.1" },
            // The client's hang-up, and the loop's cut beside it: a Stop ends the reader's call (F4 item 21c).
            signal: stopped && clientAbort?.signal ? AbortSignal.any([clientAbort.signal, stopped]) : stopped || clientAbort?.signal,
          });
          const j = r2.json;
          if (!r2.ok) throw new Error(j?.error?.message || `the reader failed (HTTP ${r2.status})`);
          // A reply its provider declined is no answer, whatever it streamed first.
          const declined = declinedOf(j);
          if (declined) throw new Error(`the reader failed: ${declinedSaid(declined)}`);
          const text = (j?.content || []).filter((b) => b?.type === "text").map((b) => b.text).join("").trim();
          return { text: `[read by ${readerModel}, ${files.length} file${files.length === 1 ? "" : "s"}]\n${text || "(the reader returned no text)"}`, requestId: r2.id };
        }
      : null;
    /** What a server asks the chat's model to write, as a request of its own: the server's words alone. @param {import("./mcp-asks.js").SamplingAsked} asked */
    const samplingBody = (asked) => ({ model: profile.model, ...(asked.system.trim() ? { system: asked.system } : {}), messages: asked.messages });
    /**
     * The chat's model writing for one of its MCP servers (s6 g-sampling), on the person's yes on the call's card
     * (agent/mcp-asks.js `callServes`): through the front door like every other call, under the turn's lineage — memory,
     * tools and the chat's conversation stay out of it, as of the reader's — and cut with the call, or the hang-up. The
     * model the turn's rounds go to as it asks (`profile`).
     * @type {import("./mcp-asks.js").Sampler}
     */
    const mcpSampler = {
      get model() {
        return profile.model;
      },
      fit: (asked) => {
        const reads = estimateBodyTokens(samplingBody(asked));
        // The model the rounds go to now, a switch's among them, read on the configuration as it stands.
        const cfgNow = config();
        return { reads, room: fittedMaxTokens({ window: contextWindowForModel(cfgNow, profile.model), request: reads, cap: outputCeiling(cfgNow, profile.model), floor: 1 }) };
      },
      write: async (asked, most, gone) => {
        const r = await internalCall({
          body: { ...samplingBody(asked), max_tokens: most, ...(asked.stops.length ? { stop_sequences: asked.stops } : {}) },
          headers: { ...lineage, "user-agent": "filament-mcp-sampling/0.1" },
          signal: clientAbort?.signal ? AbortSignal.any([gone, clientAbort.signal]) : gone,
        });
        const j = r.json;
        if (!r.ok) throw new Error(j?.error?.message || `HTTP ${r.status}`);
        const stop = String(j?.stop_reason || "end_turn");
        return {
          text: (j?.content || []).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => b.text).join(""),
          model: typeof j?.model === "string" && j.model ? j.model : profile.model,
          stopReason: /** @type {Record<string, string>} */ ({ end_turn: "endTurn", max_tokens: "maxTokens", stop_sequence: "stopSequence" })[stop] ?? stop,
          tokens: Number.isFinite(j?.usage?.output_tokens) ? Number(j.usage.output_tokens) : null,
          notes: (r.notes || []).map(String),
        };
      },
    };
    // Learned permissions (WP-L) live in memory's archive, per project: without memory, or without a project for
    // this chat, the gate asks every time.
    const projectId = memState?.sit?.project?.id;
    const archive = /** @type {any} */ (memory).archive || null;
    if (archive && projectId && projectId !== "none" && al.learnedPermissions?.enabled === false)
      (rec.changes ||= []).push("agent: learned permissions are off for this session (loop.learnedPermissions.enabled); the gate asks every time");
    const permissions = projectPermissions({ archive, projectId, chainId: memState?.prep?.chain || null, loop: al });
    // Memory at the moment of action (HarnessV3-Memory M5-3, M5-5): a pitfall a call walks into, and an open thread on a
    // file it touches, ride on its result. Read through the port, in this chat's project, session and turn (a
    // sub-agent's run rides its session's, on the turn that launched it, M7-D3, as its own conversation, M7-3); and what
    // each call did is told to memory's observers (M5-4). Neither where memory stayed out of the developer's request
    // (`prep.silent`: the session muted, the request quiet, memory or its autopilot off, M6-7).
    const memoryHere = projectId && !memState?.prep?.silent && /** @type {any} */ (memory).scope ?/** @type {any} */ (memory).scope({ role: "agent", project: projectId, chain: memState?.prep?.chain || null, turn: memState?.prep?.turn || memState?.prep?.launchTurn || null, conversation: memState?.prep?.conversation || null, client: memState?.sit?.client || "" }) : null;
    const reminders = memoryHere ? (/** @type {string} */ name, /** @type {any} */ input) => (memoryHere.isOpen() ? memoryHere.reminders(name, input) : []) : null;
    const observe = memoryHere ? (/** @type {any} */ event) => memoryHere.observe(event) : null;
    // Working-tree snapshots (WP-J.2) hang off the archive turn this request opened: without memory there is no turn
    // to attach one to, so none is taken. Each snapshot's parent is the chain's previous one, or where the folder stood
    // as the turn began (turn-tree.js); the turn that answers a pause continues from where the paused one stood.
    const chainId = memState?.prep?.chain || null;
    const turnId = memState?.prep?.turn || null;
    // The ref is named by the chain's turn number (the one a fork's `atTurn` takes); the archive row id is the
    // handle the snapshot is recorded under.
    const turnNo = memState?.prep?.turnN || turnId;
    const tree = al.treeSnapshots !== false && chainId && turnId ? createTurnTree({ memory, chainId, turnId, turnNo, root, perRound: true, from: resume?.paused.treeFrom || null, waiting: resume?.paused.treeWaiting || null }) : null;
    // The client's own cap wins; else the model's stated maximum output, read off the model the loop runs (the name
    // asked, `agent/<model>`, is the loop's, which no route takes); else the 128,000 floor.
    const maxTokens = forked?.maxTokens ? forked.maxTokens : Number(body.max_tokens) > 0 ? Math.floor(Number(body.max_tokens)) : outputCeiling(cfg, model);
    const thinking = forked
      ? forked.thinking || null
      : body.thinking && typeof body.thinking === "object" && Number(body.thinking.budget_tokens) > 0 ? { type: String(body.thinking.type || "enabled"), budget_tokens: Math.floor(Number(body.thinking.budget_tokens)) } : null;
    // The loop's mid-turn compaction line: the usable window for the live turn, and the summarizer that serves it.
    // The line is the SAME one the turn-start composition aims at (§5.4's thresholdPercent of the window), so both
    // doors agree on where compaction runs. The reply's room is not part of the line — each round's max_tokens is
    // clamped to what remains of the window, the composer's own rule. `window`/`source` carry the hard window and
    // where its number came from (the fail-fast and the run event read them), `fixed` is the system prompt +
    // tool schemas — measured once here because they are constant all turn, and counted so the line measures what
    // actually goes on the wire. `target` is where a compaction aims to land: the room between it and the line is
    // what the loop waits for the turn to grow by before it folds at the line again. An unknown window (0) stands the
    // machinery down: nothing to measure against.
    // A side agent's line is the default share of its model's window up to the ceiling its launch read (`sideLineOf`,
    // `host.lineMost`), never its session's: one set since moves no running sub-agent's line.
    // The line is read from the session's document as it stands (`docNow`), so a line moved while the turn runs is the
    // one its next round folds at — the meter draws it at once (the owner's report of 10-27: "i had set the compaction
    // line to be 75% but it compacted at 85%"). The line moves no byte of a request; reading it is a look at the
    // session's row, a few times a round.
    const decisions = summaryMemory(archiveOf, cfg, host ? null : sessionChain);
    const compSettingsNow = () => (host ? null : docNow() || memState?.sit?.settings || null);
    /**
     * A side agent's follow-up at its line, its earlier exchanges the bigger part (the loop's `compactEarlier`): they
     * give way as its own work does — by itself. Its own model writes one summary of everything ahead of the
     * follow-up's message, its brief and any earlier summary included: reading its own conversation at the line, its
     * transcript after a size refusal or where no fork can be made. Its conversation then starts from that summary
     * (`summaryHead`), as a session's history starts from its compaction, and the follow-up's message comes after it
     * whole. An exchange that ended on its tools' results — its next call failed — leaves them as the newest message,
     * which the follow-up's words join: the calls of the reply that made them, and the thinking that came before them,
     * are no part of what gives way. They stay after the summary as that reply, in the acknowledgment's place, so no
     * result is parted from its call and the messages alternate as they did; the reply's words give way with the rest.
     * Their transcript, read where the fork wrote nothing (compactor.js `transcriptSummary`), is held to the request
     * `summaryCallRoom` leaves once the reply has what a summary of it needs, and the call asks for the rest of the
     * window on one scale. Within that, compaction.js `transcriptWithin` gives way as little as it must: at the line
     * every word whole where it fits — the summary is the only place the reply's words go on — else the older pieces
     * first, cut then left out, the oldest first, and the newest exchange last, cut only as far as the call needs, so a
     * report that ended an exchange past the window keeps all of itself the room holds; after a size refusal, each of
     * the agent's words cut to 2,000 characters and each it was told to 8,000, as the loop's fold of a turn's rounds
     * does, as the conversation was just refused near its room, then its oldest lines left out. Its start — its first
     * message, a fork's the one with its own task (subagents.js `forkTaskAt`) — stays as one, its task whole, and so does
     * an earlier summary — the start an earlier give-way left, a fold of an exchange's rounds — said for what it is,
     * without its lead's word to the model that continues: it stands for all that came before it, and the new summary
     * carries its facts on. Where nothing else can give way, its task is cut as words told are, and the rest gives way
     * again in the same order; the note says what was cut of the words kept, and how many lines were left out.
     * Where the start and the earlier summaries alone do not fit, nothing gives way and the error says so: cut, a
     * summary would lose facts the new one must carry, and a summary the model wrote within its window outgrows one
     * call of it only where the window shrank since.
     * The loop's fold reaches a turn's own rounds alone, and a follow-up has none at its first call: this is what makes
     * its room there. → that start, or why none was made.
     * @param {import("./loop.js").EarlierAsk} o
     * @returns {Promise<{ history: any[], fromTurn: number, toTurn: number, method: string, note: string } | { error: string }>}
     */
    const exchangesGiveWay = async ({ ahead, door, signal = null, onWait, onQueue }) => {
      const n = host?.brief.exchange || 0;
      const last = ahead.at(-1);
      const blocks = last?.role === "assistant" && Array.isArray(last.content) ? last.content : [];
      const calls = blocks.some((/** @type {any} */ b) => b?.type === "tool_use") ? { ...last, content: blocks.filter((/** @type {any} */ b) => b?.type !== "text") } : null;
      const said = calls ? blocks.filter((/** @type {any} */ b) => b?.type === "text" && String(b.text ?? "").trim()) : [];
      const gone = calls ? [...ahead.slice(0, -1), ...(said.length ? [{ role: "assistant", content: said }] : [])] : ahead;
      const forkAt = host?.fork ? forkTaskAt(gone, Number(host.fork.opens) || 0) : -1;
      const t = await summarizeExchanges(memory, cfg, memState?.sit?.settings, {
        gone, inTurn: true, model: profile.model, window: compact.window, ceiling: outputCeiling(cfg, profile.model),
        factor: compact.factor, grow: door === "line", start: Math.max(0, forkAt), isTask: forkAt >= 0 ? opensForkTask : null,
        chainId: chainRef || null, signal,
      }, async () => {
        if (door !== "line") return null;
        const f = await forkRounds(gone, FORK_SUMMARY_INSTRUCTION, { signal, onWait, onQueue });
        if (f && "text" in f && f.text) return { text: f.text, from: "reading its own conversation" };
        if (f && "error" in f) log("warn", `${rec.id} a side agent's own compaction of its earlier exchanges failed (${f.error}); its model summarizes their transcript instead`);
        return null;
      });
      if ("error" in t) return { error: t.error };
      const { text, from } = t;
      const [head, ack] = summaryHead(summaryLead(1, n, text));
      return {
        history: [head, calls || ack],
        fromTurn: 1,
        toTurn: n,
        method: "summary",
        ...(t.refusal ? { refusal: t.refusal, by: t.model } : {}),
        note: `compaction: its earlier ${n === 1 ? "exchange" : `${n} exchanges`} summarized by ${t.model}${t.refusal ? "" : ", itself"}, ${from}`,
      };
    };
    /**
     * What the turn's rounds are sent with and what it weighs its conversation by (agent/profile.js), as its start made
     * them: each round reads it as it stands (`runAgentTurn`'s `profile`), and so does all that weighs by the window.
     * It moves only at a round's start, where the loop takes a switch the person chose (`takeSwitch`) just before it reads
     * the profile, so a round's call and what weighs it never see two profiles.
     */
    let profile = profileFor(cfg, { model, system: fullSystem, tools: shownTools, memoryTools, maxTokens, thinking, window: windowOf, chatTtl: lifetime(doc, model, cfg) });
    /** The window the profile's was chosen as: the chat's as the turn began, a switch's once one is taken (`takeSwitch`). */
    let windowChoice = windowChosen;
    const withPrefix = (system, offered) => Object.freeze({
      ...profile, system, tools: offered, memoryTools,
      fixed: estimateTokens(systemText(system)) + estimateTokens(JSON.stringify([...offered, ...memoryTools])),
    });
    const renewPrefix = () => {
      const head = headNow();
      const base = readModelName(config(), profile.model).base;
      const parallel = parallelWriters(activeMeta);
      const current = loopSystem({ ...sysInput, model: base, window: profile.window, instructionsKept: null, metaParallel: parallel });
      read = current.instr?.read ?? null;
      archiveOf.mergeMeta(instrChain, { metaParallel: { head, on: parallel }, ...(read && { instructionsRead: { head, root, remoteAccess, texts: read }, instructionsTold: null }) });
      prefix = selectPrefix({ ...current, request }, profile.model, config(), false, archiveOf.metaOf(instrChain, ["loopPrefix"]).loopPrefix, head);
      if (prefix?.event) history.prefixChanged(prefix.event, head);
      standing = prefix?.system ?? current.standing;
      bindNames(prefix);
      memoryTools = prefix?.memory ?? memoryNow;
      profile = withPrefix(systemSent(request, standing), prefix?.tools ?? tools);
    };
    /**
     * The profile the conversation the provider holds was sent with: the newest request's that came back whole, else
     * the turn's own. A fork of what was sent reads that one's cache.
     */
    const sentProfile = () => lastCall?.profile || profile;
    /**
     * The model and thinking the turn runs on now: what a sub-agent, a team's worker or a graph task it starts runs on,
     * a switch it took among them (the owner's of 12-05). One running already keeps its own.
     */
    const runsNow = () => ({ model: profile.model, thinking: profile.thinking });
    /**
     * Why the turn cannot go on on another model in this run, or null. It keeps the toolset it holds, byte for byte: the
     * new model must take tools as the old did (one that takes none runs in words, its prompt saying why; one that takes
     * them where the old took none needs all a tool needs set up, as a turn does when it starts), and every wire its
     * route may go out on must hold that many with the most memory's stage puts on beside them, as the turn's start
     * counts them (core/tool-limits.js `requestToolLimits`, `MEMORY_TOOLS_MOST`).
     * @param {any} cfgNow @param {string} name
     */
    const cannotFollow = (cfgNow, name) => {
      const said = modelCapsFor(cfgNow, name)?.tools || null;
      const takesNone = !!said && !said.available;
      if (takesNone !== wordsOnly) return takesNone ? `${name} takes no tools, and the turn runs with them` : `the turn runs in words alone, and ${name} takes tools, which a turn sets up as it starts`;
      const most = requestToolLimits(routeWires(cfgNow, name)).maxTools;
      const held = Math.max(tools.length, profile.tools.length) + (wordsOnly ? 0 : MEMORY_TOOLS_MOST);
      if (most != null && held > most) return `the turn holds up to ${held} tools with memory's, and a request to ${name} takes at most ${most}`;
      return null;
    };
    /**
     * The turn's profile on another model (`takeSwitch`), as a turn starting on it would have it: the prompt written
     * again for it (the model and window it names), from what
     * the turn's prompt was written from, the instruction files as it told them; its window as the chat chose it; the
     * reply's room the chat's own cap, else the model's stated maximum output; the chat's thinking budget kept under it
     * (core/tokens.js `lowerOutputTo`, as the composer keeps it). The toolset the turn holds, whole (`cannotFollow`).
     * @param {any} cfgNow @param {string} name @param {import("../../core/switch-kind.js").RunsOn} to
     */
    const profileOn = (cfgNow, name, to) => {
      const window = sessionWindowFor(cfgNow, name, to.window);
      const base = readModelName(cfgNow, name).base;
      const current = loopSystem({ ...sysInput, model: base, window: window.tokens || 0, instructionsKept: read });
      // A step switch applies the chosen window now. Other edits await the next composition.
      const choice = native && composedChoice ? { ...composedChoice, window: archiveOf.chainSettings(instrChain)?.model?.window ?? null } : composedChoice;
      const selected = native ? selectPrefix({ ...current, request }, name, cfgNow, false, archiveOf.metaOf(instrChain, ["loopPrefix"]).loopPrefix, headNow(), choice) : null;
      const system = native ? systemSent(selected?.request ?? request, selected?.system ?? current.standing) : request + current.standing;
      const doc = compSettingsNow();
      const cap = Number(doc?.model?.maxTokens) > 0 ? Math.floor(Number(doc.model.maxTokens)) : outputCeiling(cfgNow, name);
      const budget = Number(doc?.model?.thinking?.budget) >= THINKING_MIN ? Math.floor(Number(doc.model.thinking.budget)) : 0;
      /** @type {{ max_tokens: number, thinking?: { type: string, budget_tokens: number } }} */
      const fit = { max_tokens: cap, ...(budget ? { thinking: { type: "enabled", budget_tokens: budget } } : {}) };
      lowerOutputTo(fit, cap);
      const next = profileFor(cfgNow, { model: name, system, tools: selected?.tools ?? profile.tools, memoryTools: selected?.memory ?? memoryTools, maxTokens: cap, thinking: fit.thinking || null, window, chatTtl: lifetime(doc, name, cfgNow) });
      return { next, selected, choice, doc };
    };
    /**
     * A change of the chat's model or effort the person chose to take while the turn runs (sessions/service.js
     * `switchHook`, the owner's of 12-05), taken at a round's start before the loop reads the profile. A level, speed or
     * tier (`effort`): the rounds from there are sent on the name it carries, which each round's parse reads
     * (model-caps.js `turnModelName`), and the turn weighs by that name's wire; the system prompt names the model without
     * its level (`promptModel`), and the tools and the reply's room are the same model's: none of them moves. Another
     * model, or the same through another provider or in another window (`model`): the turn goes on on it as `profileOn`
     * says, or, where it cannot (`cannotFollow`), says why (`switching.cannot`) and its next turn runs on it. A move to
     * another engine, provider or account (`engine`) ends the turn at this round's start, its reply closing on the line
     * the service hands back (`switching.moving`), and the next turn starts there. → what the loop tells of it, or null.
     * @returns {import("./loop.js").SwitchTaken | null}
     */
    const takeSwitch = switching
      ? () => {
          const s = switching.now();
          if (s?.kind === "engine") {
            const line = switching.moving?.(s.id) ?? null;
            return line ? { kind: s.kind, changed: s.changed, from: s.from, to: s.to, model: s.name, line } : null;
          }
          if (!s || (s.kind !== "effort" && s.kind !== "model")) return null;
          const name = parseAgentModel(s.name)?.model || s.name;
          const cfgNow = config();
          const why = s.kind === "model" ? cannotFollow(cfgNow, name) : null;
          if (why) {
            // Said once for the record, however often the person asks the turn to weigh it again.
            const line = `agent: the person switched to ${name} while the turn ran; it cannot follow there (${why}): the next turn runs on it`;
            if (switching.cannot(s.id, why) && !(rec.changes ||= []).includes(line)) rec.changes.push(line);
            return null;
          }
          const changed = s.kind === "model" ? profileOn(cfgNow, name, s.to) : null;
          const next = changed?.next ?? profileFor(cfgNow, { model: name, system: profile.system, tools: profile.tools, memoryTools, maxTokens: profile.maxTokens, thinking: profile.thinking, window: sessionWindowFor(cfgNow, name, s.to.window), chatTtl: lifetime(compSettingsNow(), name, cfgNow) });
          // Taken once the server holds it as what the turn runs on: else it is handed again at the next step.
          if (!switching.switched(s.id)) return null;
          windowChoice = s.to.window;
          history.effort(next.effort);
          // Another model takes the chat's thinking budget and max_tokens as they stand now (`profileOn`).
          if (changed) history.reasoning({ budget: changed.doc?.model?.thinking?.budget, maxTokens: changed.doc?.model?.maxTokens });
          if (changed?.selected) {
            composedChoice = changed.choice;
            prefix = changed.selected;
            request = prefix.request;
            standing = prefix.system;
            bindNames(prefix);
            memoryTools = prefix.memory;
            if (prefix.event) history.prefixChanged(prefix.event);
          }
          profile = next;
          return { id: s.id, kind: s.kind, changed: s.changed, from: s.from, to: s.to, model: next.model };
        }
      : null;
    /**
     * The window the turn's model has now, as its choice reads it against the configuration as it stands (one saved on the
     * model's row, or learned from its provider, while the turn ran), taken at a round's start where it is not the one the
     * profile weighs by (loop.js `learnWindow`): the line, the round's room and the stop move to it. The prompt names the
     * window it was written with and keeps its bytes, and its cache; the next prompt written names this one.
     */
    const learnWindow = () => {
      const now = sessionWindowFor(config(), profile.model, windowChoice);
      const window = now.tokens || 0;
      if (window === profile.window) return null;
      profile = Object.freeze({ ...profile, window, windowSource: now.source });
      return { window, source: now.source ?? null };
    };
    // `window`, `source`, `fixed` (the system prompt and the tools' schemas), the learned estimate `factor`, which of the
    // conversation's thinking blocks go on the wire (`thinking`, HarnessV3-TaskGraph-v2 TG2-D81) and what its media weigh
    // there (`media`) are the profile's as it stands: the line, the round's room and the fold weigh by them.
    const compact = {
      prior: composed && !resume && !goingOn && !forked ? countedHistory(composed.messages.slice(0, -1), rec.view?.receipt, profile.wireThinking) : null,
      ratio: rec.view?.contextRatio,
      // The chat's method as it stands each round (I2 J1): an Instant-fold chat folds the turn's rounds with no model call.
      // Never a side agent's, which compacts by itself (`self`).
      get method() {
        return host ? null : compSettingsNow()?.context?.compaction?.method || "summary";
      },
      get stubChars() {
        return compSettingsNow()?.context?.view?.stubChars ?? 160;
      },
      get usable() {
        const window = profile.window;
        if (!window) return 0;
        return host ? sideLineOf(window, host.lineMost) : usableWindow(window, compSettingsNow()?.context?.compaction || {});
      },
      get target() {
        return Math.floor(this.usable * MID_TURN_LAND);
      },
      get window() {
        return profile.window;
      },
      get source() {
        return profile.windowSource;
      },
      get fixed() {
        return profile.fixed;
      },
      get factor() {
        return profile.factor;
      },
      get thinking() {
        return profile.wireThinking;
      },
      get media() {
        return profile.media;
      },
      // Who writes the fold's summary is the session's writer choice (compactor.js `chooseWriter`), asked with this
      // loop's own cache: the newest round read or wrote the provider's cache and its lifetime has not run out. At the
      // line, a writer that is the loop's own model forks the live conversation (`forkRounds`) — the whole turn read
      // at the cache's price, its results whole rather than the transcript's clipped lines. The overflow recovery
      // never forks: its conversation is the one the provider just refused for size. A fork that cannot be made or
      // fails takes the transcript path on the same writer.
      // A side agent compacts as models do (the owner's word of 10-25): by itself — its own model writes the summary of
      // all of its work, reading its own conversation where it may (the line, a Compact), else its transcript (a size
      // refusal); no rounds kept whole, no results cleared, no files brought back, never the session's writer, model
      // or method. The task graph and the envelopes still sealed are said after it, as for any agent.
      self: !!host,
      keepRounds: resultsOf && resultsKey ? (/** @type {string} */ text) => resultsOf.put(resultsKey, text) : null,
      readRounds: resultsOf && resultsKey ? async (/** @type {string} */ ref) => (resultsOf.getAsync ? resultsOf.getAsync(resultsKey, ref) : resultsOf.get(resultsKey, ref)) : null,
      blockedWriter: host || !sessionChain ? null : () => {
        const refused = decisions.all();
        return refused.length > 0 && !chooseWriter({
          cfg: config(), doc: compSettingsNow(), sessionModel: profile.model, refused,
          cheapModel: memory?.summarizerModel?.(), cache: null, transcriptTokens: 0, outTokens: 0,
        }).chosen;
      },
      summarize: async (/** @type {string} */ transcript, /** @type {import("./loop.js").CompactAsk} */ o) => {
        let fallback = "";
        /** @param {string} model @param {string} by */
        const fromTranscript = async (model, by) => {
          try {
            const text = await summarizeTranscript(memory, { transcript, model, chainId: chainRef || null, signal: o.signal, inTurn: true });
            return { text, by, fallback, error: text ? "" : "the transcript writer returned no summary" };
          } catch (/** @type {any} */ e) {
            if (e instanceof SummaryRefusal) throw e;
            return { text: "", by, fallback, error: String(e.message || e) };
          }
        };
        const first = async () => {
          if (host) {
            if ((o?.door === "line" || o?.door === "manual") && Array.isArray(o.convo)) {
              const forkedOn = sentProfile().model;
              const f = await forkRounds(o.convo, roundsForkInstruction(0, o.door), { signal: o.signal, onWait: o.onWait, onQueue: o.onQueue, onWrote: o.onWrote, weights: o.weights, sending: o.sending });
              if (f && "text" in f && f.text) return { text: f.text, by: `${forkedOn}, itself`, fork: true };
              if (o.signal?.aborted) return { text: "", by: "" };
              if (f && "error" in f) fallback = f.error;
            }
            return fromTranscript(profile.model, `${profile.model}, itself`);
          }
          const tokens = estimateTokens(transcript);
          const snap = cacheSnapshot();
          const left = snap ? snap.sentAt + snap.ttlMs - Date.now() : 0;
          const warm = snap?.cached === true && left > 0;
          const cfgNow = config();
          /** The writer the session's choice names, the session's own model being `sessionModel`. @param {string} sessionModel */
          const writerFor = (sessionModel) =>
            chooseWriter({
              cfg: cfgNow,
              doc: compSettingsNow(),
              sessionModel,
              refused: decisions.all(),
              cheapModel: String(/** @type {any} */ (memory)?.summarizerModel?.() || "").trim(),
              cache: warm ? { state: "warm", leftMs: left, tokens: snap.tokens, model: snap.body.model } : null,
              transcriptTokens: tokens,
              outTokens: summaryEstimate(tokens, []),
            });
          // The developer's own Compact (door "manual", BUG-21) forks like the line: the conversation is not one the
          // provider refused, and the warm cache reads every result whole.
          const door = o?.door === "line" || o?.door === "manual" ? o.door : undefined;
          const forks = !!door && Array.isArray(o.convo);
          // The session's model is the one its rounds go to now; the cache, the one its newest request was sent on. After a
          // switch to another model the turn took, the one whose cache is warm writes the fold of the rounds it ran by
          // forking it (`forkRounds`), where the model the rounds go to now would read them all anew. A summary written from
          // the transcript, a fork's fallback among them, is the model's the rounds go to now.
          const sentOn = sentProfile().model;
          const cached = forks && warm && sentOn !== profile.model ? writerFor(sentOn) : null;
          const w = cached?.chosen?.fork ? cached : writerFor(profile.model);
          if (!w.chosen) {
            return { text: "", by: "", error: w.error || "no summary writer is available" };
          }
          if (w.chosen.fork && forks) {
            const f = await forkRounds(o.convo, roundsForkInstruction(o.keep, door), { signal: o.signal, onWait: o.onWait, onQueue: o.onQueue, onWrote: o.onWrote, weights: o.weights, sending: o.sending });
            if (f && "text" in f && f.text) return { text: f.text, by: `${sentOn}, from its warm cache`, fork: true };
            // A stop or the hang-up ended the fork, or its wait to try again: nothing more is called.
            if (o.signal?.aborted) return { text: "", by: "" };
            if (f && "error" in f) fallback = f.error;
          }
          const t = w === cached ? writerFor(profile.model) : w;
          if (!t.chosen) return { text: "", by: "", fallback, error: t.error || "no transcript writer is available" };
          return fromTranscript(t.chosen.model, t.chosen.model);
        };
        try {
          const result = await first().catch(e => afterSummaryRefusal(e, {
            cfg: config(), doc: compSettingsNow(), memory, model: e?.refusal?.model || profile.model, signal: o.signal, declinedWriters: decisions.all(),
          }, model => fromTranscript(model, model)));
          if (result.refusal) decisions.remember(profile.model, result.refusal);
          return result;
        } catch (e) {
          if (e instanceof SummaryRefusal) decisions.remember(profile.model, e.refusal);
          throw e;
        }
      },
      // What comes back after a fold's summary (HarnessV3-AtHome AH-D9 b): read from wherever the agent's reads reach —
      // its folder alone in another machine's agents' chat short of Full access —, under the session's rules and
      // redaction, within a tenth of the line — or of the one assumed when none is known — and within the `room` the fold names: half of what it freed.
      // A side agent's: no files — its own summary says what it read — its plan and graph alone. Last, what is still
      // open for this agent: a side agent's own commands; the main agent's every command, and its sub-agents. A team's
      // lead — the session's loop leading its team, never the main agent of a session with none — hears its workers of
      // this turn that ended too, by its door's list of them. The main agent's letters the folded rounds opened that asked
      // no reply, by this turn's number, which recall brings their words back by — none still owed a reply, which the
      // list names. Dismiss is named only to an agent whose envelope takes it (`dismiss` below): a side agent's does not.
      // Render a letter's recall hint as the composer will for the same reader.
      reattach: (/** @type {{ files: string[], plan: { text: string, status: string }[] | null, graph: string | null, room?: number | null, letters?: { id: string, from: string, subject: string, turn?: number }[], skills?: string[] | null }} */ o) => {
        const open = openNow();
        const keys = openFor?.keys(shellOwner.session);
        const turnN = Number(memState?.prep?.turnN) || 0;
        // What it says of what is open is heard once the head that carries it goes in (`heard`), never by a fold not made.
        const heard = () => openFor?.heard(shellOwner.session, /** @type {any} */ (keys));
        return { heard, ...reattachBlock({
          ...o,
          ...(host ? { files: [] } : {}),
          letters: !host && turnN > 0 ? (o.letters || []).filter((l) => !open.all.includes(`letter:${l.id}`)).map((l) => ({ ...l, turn: l.turn ?? turnN })) : null,
          // The skills the folded rounds loaded, this turn's: their text went with them (c-compact, 11-10) — named with
          // the turn where it has a number, and alone where it has none (a sub-agent's run, a turn memory keeps no row of).
          skills: o.skills?.length ? o.skills.map((name) => (turnN > 0 ? { name, turn: turnN } : { name })) : null,
          root,
          rules,
          redact,
          fenced: readsFenced(),
          window: compact.usable || profile.window || ASSUMED_WINDOW,
          open: open.lines,
          dismiss: !!openFor,
          recall: !wordsOnly,
        }) };
      },
      // Room in the whole chat (HarnessV4_Tasks C33): the session's own turn has its earlier turns give way by the
      // session's method, a side agent's follow-up its earlier exchanges by itself (`exchangesGiveWay`). A side agent's
      // launch has nothing of its own ahead of its message: a fork's start is the main agent's conversation, carried
      // whole for its cache.
      earlier: host ? (host.brief.exchange > 0 ? exchangesGiveWay : null) : !earlier ? null : (/** @type {import("./loop.js").EarlierAsk} */ o) => {
        const snap = cacheSnapshot();
        if (!snap && o.door === "line") return earlier();
        const leftMs = snap ? snap.sentAt + snap.ttlMs - Date.now() : 0;
        const model = sentProfile().model;
        const prefix = o.liveUser ? [...o.ahead, o.liveUser] : o.ahead;
        const instruction = o.liveUser ? EARLIER_FORK_INSTRUCTION : FORK_SUMMARY_INSTRUCTION;
        return earlier({
          cache: o.door === "line" && snap?.cached && leftMs > 0 ? { state: "warm", leftMs, tokens: o.held, model } : null,
          write: signal => forkRounds(prefix, instruction, {
            history: true,
            signal: signal && o.signal ? AbortSignal.any([signal, o.signal]) : signal || o.signal,
            onWait: o.onWait, onQueue: o.onQueue, weights: o.weights, sending: o.sending,
          }),
        });
      },
    };
    // The pipe's agent-lane stamp — the pipeline's autofit stage stamps the plain lanes, this stamps the loop's
    // own request: which window applies, where it came from, how much is usable, and the start-of-turn estimate
    // on the same scale the loop's line measures (furniture included). "unknown" is a first-class verdict: a
    // model with no known window is exactly what the surfaces must be able to say. A turn that goes on after its failed
    // try starts with the try's work after its message.
    const prior = compact.prior;
    const openingMessages = goingOn ? [...messages, ...goingOn.work] : prior == null ? messages : messages.slice(-1);
    const startEstimate = compact.usable > 0
      ? (prior ?? 0) + Math.round(((prior == null ? compact.fixed : 0) + estimateBodyTokens({ messages: openingMessages }, "conversation", compact.factor, { thinking: compact.thinking, weights })) * (compact.ratio || 1))
      : null;
    rec.context = {
      window: loopWindow || null,
      source: windowOf.source,
      usable: compact.usable || null,
      estimate: startEstimate,
      verdict: loopWindow ? fitVerdict({ window: loopWindow, usable: compact.usable || null, estimate: startEstimate }) : "unknown",
    };
    ops.record("agent", `agent turn ${body.model} started`, {
      sub: "start",
      detail: { model, mode, resumed: !anew, promptVersion: PROMPT_VERSION },
      ref: { requestId: rec.id },
    });
    const previewChars = cfg.observability?.runEvents?.toolPreviewChars ?? 2000;
    // The session's sub-agents (subagents.js): this turn's door into the registry — the launcher behind `agent`, the
    // inbox their reports arrive in (the developer's own launches too, whether or not the tool is offered), the
    // timeline their marks land on, and what the spawn widget's Enhance forks: this loop's request as it stands, or
    // its newest completed one once the turn is over — the same model, system prompt, tools and thinking as the
    // ticks, so the provider reads the whole prefix from its cache. A sub-agent's own run opens no door: it launches
    // nothing and nobody delivers to it.
    const saChain = chainRef || sessionChain;
    /** @type {any[] | null} */
    let liveConvo = null;
    /** @type {(() => number) | null} */
    let liveRound = null;
    /** What the loop's request as it stands carries, on its line's scale, a window known or not. @type {((fork?: boolean) => number) | null} */
    let liveWeigh = null;
    /** The turn's work as the session would keep it were the turn to end now (loop.js `workSoFar`). @type {(() => any[]) | null} */
    let liveWork = null;
    // What the turn holds so far, for what a switch of the chat's model weighs it at (`switching.soFar`): its work as
    // the session would keep it were it to end now, what its request carries on its line's scale, the window it runs in,
    // and the model its newest round was sent on. Nothing until the loop hands its conversation over.
    switching?.soFar?.(() => (liveWork ? { work: liveWork(), held: liveWeigh ? liveWeigh() : null, window: compact.window || null, facts: { upstream: "agent-loop", model: sentProfile().model } } : null));
    // A fork rides the ticks' quiet memory, so the pipeline treats it byte for byte as it treats them — but under the
    // developer's lineage, not the turn's: it is no round of the loop, and it books on the session, in the folder the
    // ticks name: a worktree sub-agent's fork names the session's, never its worktree (the bug report's L7). A
    // sub-agent's fork is background work, as its rounds are. Memory gives it the tools it gives the ticks, the recall
    // tool among them, so its prefix reads their cache.
    const forkHeaders = {
      ...windowHeaders,
      "x-filament-cwd": sessionCwd,
      "x-filament-memory": "tools",
      ...(conversationId ? { "x-filament-conversation": conversationId } : {}),
      ...(chainRef ? { [CHAIN_HEADER]: chainRef } : {}),
      ...sessionNamed,
      "x-filament-subagent-of": "owner",
      ...asBackground,
      ...theirsSaid,
    };
    /**
     * The fold at the compaction line written from the live conversation itself (HarnessV3-Compaction §5.5): the
     * model, system prompt, tools and thinking its newest request was sent with (`sentProfile`) with the conversation as
     * it stands and one instruction as the newest user text, so the provider reads the prefix from its cache, and weighed
     * on that one's wire. The reply's room is fitted to what the
     * window leaves (the composer's fit rule, capped at the most the model can write: HarnessV3-FailurePoints §13); too little room — or none above the
     * thinking budget, which the fork must keep or miss the cache — makes no fork (null). It books on the session
     * under the developer's lineage, like Enhance, linked to this turn by `x-filament-parent-request` — so its numbers
     * join this turn's as a call that billed — and Traffic lists it as a Compaction fork (`x-filament-fork`). A
     * provider busy for a moment is tried again, as the loop's rounds are (HarnessV3-AtHome AH-F4): `onWait` hears of
     * each wait, `onQueue` of a wait for a slot at the provider (AH-F5), and `signal` — the loop's cut, a stop or the
     * hang-up — ends a wait and the call.
     * @param {any[]} convo
     * @param {string} instruction  what the summary replaces: the turn's rounds, its newest kept, at the line or on the
     *   developer's Compact (`roundsForkInstruction`), or all of `convo` — a side agent's earlier exchanges
     *   (`FORK_SUMMARY_INSTRUCTION`)
     * @param {{ signal?: AbortSignal | null, onWait?: (w: import("../../core/retry.js").Wait | null) => void, onQueue?: (q: import("../../services/call-waits.js").QueueNews | null) => void,
     *   onWrote?: ((chars: number) => void) | null, history?: boolean,
     *   weights?: import("../../core/tokens.js").BlockWeights | null, sending?: import("../../core/tokens.js").BlockWeights | null }} [o]
     *   `onWrote`: what the fork has written so far, its thinking with its words, in characters, as it streams (a try
     *   again starts the count anew); `weights`: the keeper of what the loop's conversation weighs, whose blocks the fork
     *   carries; `sending`: the one that names each block the loop's rounds send (`everyNamed`), whose names the fork
     *   sends them by, so the front door weighs only what the fork adds
     * @returns {Promise<{ text: string } | { error: string } | null>}
     */
    const forkRounds = async (convo, instruction, { history = false, signal = null, onWait = undefined, onQueue = undefined, onWrote = null, weights: kept = null, sending = null } = {}) => {
      // A separate message leaves the turn marker on the last block of the cached prefix.
      const messages = history ? [...convo, { role: "user", content: [{ type: "text", text: instruction }] }] : forkMessages(convo, instruction);
      const sent = sentProfile();
      const request = sent.fixed + estimateBodyTokens({ messages }, "conversation", sent.factor, { thinking: sent.wireThinking, weights: kept });
      // Filament's own call: the summary asks for the most the model can write, fitted to what the window leaves — never
      // the client's own max_tokens, which bounds the client's reply (HarnessV3-FailurePoints §13).
      const maxOut = fittedMaxTokens({ window: sent.window, request, cap: outputCeiling(config(), sent.model), floor: FORK_MIN_TOKENS, thinking: Number(sent.thinking?.budget_tokens) || 0 });
      if (maxOut == null) return null;
      const cutBy = signal || clientAbort?.signal || null;
      /** @type {{ r: import("../internal-call.js").InternalCallResult, tries: number, tooLong?: string }} */
      let got;
      try {
        got = await withRetries(() => {
          let wrote = 0;
          /** @param {{ kind: string, text: string }} d */
          const onDelta = (d) => {
            if (d.kind !== "text" && d.kind !== "thinking") return;
            wrote += d.text.length;
            onWrote?.(wrote);
          };
          const body = { ...forkBaseOf(sent), max_tokens: maxOut, messages };
          // A saved worker may need a summary before its first round. Check the fork without advancing the worker's history.
          const inspectPrompt = host?.history && !lastCall && host.brief.exchange > 0
            ? requestHistory({ worker: host.history, parent: {} }).sending(body, messages.length - 1) : undefined;
          return summaryAttempt(internalCall, { body, inspectPrompt, onStanding: (prepared) => applyPrefix(prepared, body), weights: sending, headers: { ...forkHeaders, ...ttlHeaders(sent), ...turnMarker(), "x-filament-parent-request": rec.id, "x-filament-fork": "compaction" }, signal: cutBy, onDelta, onQueue, onAsked }, summaryIdleMs(usage.speedOf?.(sent.model)));
        }, { signal: cutBy, onWait });
      } catch (/** @type {any} */ e) {
        return { error: e.message };
      }
      const r = got.r;
      if (!r.ok) return { error: `${got.tooLong ? `${got.tooLong} — ` : ""}${r.json?.error?.message || `HTTP ${r.status}`}${got.tries > 1 ? ` (after ${got.tries} tries)` : ""}` };
      // A summary its provider declined to write is none: what it streamed first must not stand in for the rounds.
      const declined = declinedOf(r.json);
      if (declined) throw new SummaryRefusal(declined, r.id, r.id ? usage.byId.get(r.id)?.cost ?? null : null, sentProfile().model);
      const content = Array.isArray(r.json?.content) ? r.json.content : [];
      if (content.some((/** @type {any} */ b) => b?.type === "tool_use")) return { error: "the fork called a tool instead of writing the summary" };
      const summary = summaryOfReply(content.filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => String(b.text || "")).join("\n"));
      return summary ? { text: summary } : { error: `the fork returned no summary (${r.json?.stop_reason || "no stop reason"})` };
    };
    /**
     * The newest request that came back whole as a fork of it would send it: on the profile it was sent with, its
     * lifetime in the provider's cache that one's.
     * @returns {import("./subagents.js").CacheSnapshot | null}
     */
    const cacheSnapshot = () => {
      if (!lastCall) return null;
      const t = lastCall.id ? usage.byId.get(lastCall.id)?.tokens || null : null;
      const read = Number(t?.cacheRead) || 0;
      const write = Number(t?.cacheWrite) || 0;
      // The reply follows the cached prefix, so it costs the fork only its own tokens. Its thinking is dropped unless
      // tool calls need it beside them — a finished answer's thinking is what the provider ignores anyway.
      const reply = lastCall.reply.some((b) => b?.type === "tool_use") ? lastCall.reply : lastCall.reply.filter((b) => b?.type !== "thinking" && b?.type !== "redacted_thinking");
      const body = { ...lastCall.body, messages: [...lastCall.body.messages, ...(reply.length ? [{ role: "assistant", content: reply }] : [])] };
      applyPrefix(body, lastCall.profile);
      return {
        body,
        headers: { ...forkHeaders, ...ttlHeaders(lastCall.profile) },
        parent: lastCall.parent,
        sentAt: lastCall.sentAt,
        ttlMs: lastCall.profile.cacheTtlMs,
        cached: t ? read + write > 0 : null,
        // Its own request's prompt where its reply said it: the record's tokens add up memory's rounds inside the call.
        tokens: lastCall.prompt ?? (t ? (Number(t.input) || 0) + read + write : 0),
        reply: t ? Number(t.output) || 0 : 0,
        names: lastCall.names,
      };
    };
    // The person's pictures this turn, as its agent's `attach` numbers them (attach.js): its message's, then those its
    // messages into the turn carried, as the loop heard them. A resumed turn's message is the one it began with (the
    // answer reaches the model as words alone), and those heard before its pause come with its park. One taken up from
    // the archive (a restart, or a park let go, while its question waited) numbers none: the newest message ahead of
    // its answer there need not be its own, and a picture in it may be one a boundary delivered. Its park says so to a
    // later resume.
    const knowsPictures = !resume || (!!parked && parked.knowsPictures);
    // A park says them as its start numbered them (`opened`); one of a park from before read them off its conversation.
    const openedWith = !knowsPictures ? [] : resume ? parked?.opened ?? openingPictures({ messages: resume.paused.convo.slice(0, resume.paused.baseLen ?? resume.paused.convo.length) }) : openingPictures(body);
    /** @type {import("./attach.js").TurnPicture[]} */
    const heardPictures = [...(parked?.pictures || [])];
    const door =
      registry && !host && saChain
        ? registry.openTurn({
            chainId: saChain,
            workerChoices: workerChoices && !unattended,
            runId: rec.id,
            cwd: root,
            mode: fixedMode,
            readsAs: metaReads,
            model,
            thinking,
            runsNow,
            // A switch can still be folding the old model's signed history before the next model has answered.
            fork: () => {
              if (!liveConvo) return null;
              const sent = sentProfile();
              return { body: { ...forkBaseOf(sent), messages: structuredClone(liveConvo) },
                headers: { ...forkHeaders, ...ttlHeaders(sent) }, ttlMs: sent.cacheTtlMs,
                tokens: liveWeigh?.(true) ?? null, names: lastCall?.names ?? declaredNames };
            },
            cache: cacheSnapshot,
            // An event that carries the round it was launched in keeps it: a sub-agent reports at its call's.
            emit: (evt) => onEvent({ round: liveRound ? liveRound() : 0, ...evt }),
            round: () => (liveRound ? liveRound() : 0),
            // The turn holds while the graph's work runs, a review reads or a change merges, or work waits for a slot
            // (G2-7, G3-3).
            owes: runsGraph ? () => runsGraph.graphs.owes(runsGraph.chainId) : null,
            before: soFar,
            wakeEnvelopes: memState?.sit?.wakeEnvelopes,
            // Its agent opens envelopes where its tools hold the envelope tool: else what reaches it comes whole.
            opens: () => own.some((t) => t.name === ENVELOPE),
            // What its agent attaches is read as its own read tool reads (`runHandFn`'s fence, its read rules), at the call.
            attach: () => {
              const reads = [...added.folders, ...worktreeReads, ...linksNow()];
              return { judge: readJudge({ root, rules, fenced: readsFenced(), reads, theirs: fenced }), redact, pictures: () => (knowsPictures ? [...openedWith, ...heardPictures] : null), folders: [...(root ? [root] : []), ...reads] };
            },
          })
        : null;
    /** @type {import("./subagents.js").Subagents | null} */
    const launcher = door?.subagents || null;
    // The graph's work starts while this turn runs (G2-3) — as it opens, and as its tasks end, until it ends.
    const graphTurn = runsGraph && door ? runsGraph : null;
    // Whether a task of the graph may start as a fork of this turn now (`forkPays`, the owner's words of 10-26): its
    // newest request, else — a turn that has sent nothing yet, as tasks waiting start when it opens — the last turn's,
    // kept (`keptFork`), read from the cache, weighed as a fork launched by name is: against the fork's line
    // (`forkLineOf` the window the fork's own run keeps — the session's document and the config as they stand, as the
    // launch reads them, its ceiling too — the assumed one where none is known), by the newest request's count, or the loop's
    // conversation as it stands — what the fork copies — where that is the larger (`forkWeight`).
    const forkable = () => {
      const snap = cacheSnapshot() || (graphTurn && registry?.keptFork?.(graphTurn.chainId, profile.model)) || null;
      const now = liveConvo ? liveWeigh?.(true) : null;
      const line = forkLineOf(sessionWindowFor(config(), profile.model, (docNow() || memState?.sit?.settings)?.model?.window).tokens, sideLineMostNow(config()));
      return forkPays(snap ? { ...snap, tokens: forkWeight(snap.tokens + (Number(snap.reply) || 0), now), reply: 0 } : null, line, Date.now());
    };
    graphTurn?.graphs.attach(graphTurn.chainId, { runId: rec.id, cwd: root, mode: fixedMode, readsAs: metaReads, model, thinking, runsNow, forkable });
    // The person's notes into this turn, weighed aside by a fork of it where the switch is on, or the person asked for
    // one (the owner's forked steer of 11-04; off unless turned on, 11-05): only where its newest request was read from
    // the cache or wrote to it, the conversation still starts with what it sent, and a fork of it pays — the turn's own
    // snapshot, never the last turn's kept one (`steerGate`). A graph its tasks go on is the session's.
    const asides =
      door && registry && runs && saChain
        ? weighAside({
            chainId: saChain,
            mailbox: runs.mailbox(rec.id),
            registry,
            graphs: graphs && graphChain ? { propose: (_chain, input) => graphs.propose(graphChain, input) } : null,
            can: ({ asked }) => steerGate({ off: !asked && docNow()?.loop?.steerFork !== true, sent: lastCall?.body.messages || null, live: liveConvo, pays: forkable }),
            log,
          })
        : null;
    let out;
    /** The turn so far, as it lets go of the registry: its own background launches and its runs. @type {import("./subagents.js").TurnSoFar | null} */
    let turnSoFar = null;
    // While the loop runs, its own background shells' exits are told to it (TL-D24); after, a sub-agent's go to the
    // session's main agent.
    const leaveShells = attendShells(shellOwner);
    // What is still open, as the turn starts: due where the main agent compacted with nothing said after, or where a
    // change it was told waits for it went since — said with the turn's first request, a resumed turn's never.
    // The chat moved to the loop from a coding agent (`handover`; the owner's of 11-08): what stands goes with the first
    // request where the list goes — the list is part of it — and the chat keeps that the loop heard it once a reply came.
    const handedOver = handover?.text && anew ? handover : null;
    // What the folder holds is read where the list is said now (`dueNow`), and for a fold in the turn (`refresh`).
    /** @type {{ text: string, keys: string[], why: "lost" | "folded" | "failed" | "changed" | "waits" | "more" | "switched" } | null} */
    const openAtStart = openFor && (anew || goingOn) ? (handedOver ? { text: handedOver.text, keys: openFor.keys(shellOwner.session), why: "switched" } : await openFor.dueNow(shellOwner.session)) : null;
    if (openFor) void openFor.refresh(shellOwner.session);
    // A change that waits long in this turn with nothing said of it is weighed from its start (`waited`).
    // The envelopes still sealed are listed at a turn that opens with a message alone (loop.js `opening`).
    if (openFor) openFor.begin(shellOwner.session, { sealed: anew });
    // A turn that goes on after its failed try sends no message of its own to say the list on — the try's failure is
    // likely in it, with where its sub-agents stand: it rides the first call's result, kept with the turn's work, as a
    // long wait's list does (`openWaited`). Said there, it is said for the turn; a turn that calls nothing leaves it due.
    let openOnCall = goingOn ? openAtStart : null;
    const opening = goingOn ? "" : openAtStart?.text || handedOver?.text || "";
    try {
      // The folder as the turn begins, before the model hears of it: what was there before, work not yet committed or
      // edits by hand since the last turn, is never this turn's change (HarnessV3-ACP, AC3's drive D1).
      if (tree && anew && !host) await tree.begin({ signal: clientAbort?.signal || null });
      // The PDFs the conversation carries, read before the loop weighs it: what each goes as, and its pages.
      if (compact.media) await readPdfs({ messages });
      if (worktreesListed) worktreeReads = await worktreesListed;
      const mailbox = runs ? runs.mailbox(rec.id) : null;
      if (mailbox) switching?.attach?.(mailbox);
      out = await runAgentTurn({
        // Its model, system prompt, tools, reply room and thinking, read at each round's start, after the switch the
        // person chose to take there.
        profile: () => profile,
        availableTools,
        changedTool: name => Object.hasOwn(unavailable, name),
        takeSwitch,
        learnWindow,
        reserved: switching?.reserved,
        // Where the turn's first round asks another level than the conversation was last sent at, its message is marked
        // (core/effort-marks.js), and the mark kept with what its start said on it, where that is kept (`keepSaid`).
        levelBefore,
        ...(keepsSaid ? { ownMark: (/** @type {import("../../core/effort-marks.js").EffortMark | null} */ m) => void (said.mark = m) } : {}),
        // A turn of this chat that keeps no lines of its start would send a mark on its message once, and the message
        // bare after: its message is never marked (a sub-agent's or a fork's run keeps its conversation whole instead).
        ownUnmarked: !!saidChain && !keepsSaid,
        messages,
        weights,
        compact,
        modeNow,
        // With the skills its card carries, read from the Library at the turn's start (agent/card-skills.js): an On demand
        // one named to load where the turn offers the skill tool. Another machine's agents' chat is given none of the
        // person's Library, as it is given no skill.
        metaContext: activeMeta ? metaContextText(activeMeta, fenced ? "" : cardSkillsText(readCardSkills(activeMeta.skills, libraryFinder(deps.skills)), { name: activeMeta.name, tool: skillOn })) : "",
        // A stretch of the main agent's steps with no words to the person is said to it (core/quiet.js, n2); a sub-agent
        // reports when it ends.
        quietSteps: host ? 0 : Math.floor(Number(al.quietSteps ?? QUIET_STEPS)) || 0,
        // The day the prompt's Environment section states, where it carries one: a later one is told (n3) — only where the
        // history keeps what the loop says, a chat's own (its archive) or a sub-agent's (its run), so a note found there
        // stands for the day told. A call that names no chat captures its Environment anew each time, today's; a fork
        // carries the main agent's request as it was, for one short question, and the main agent is told at its next step.
        startedOn: (sessionChain || host) && sys.environment && envSaid?.clock?.date ? envSaid.clock.date : "",
        today: deps.today || null,
        root,
        added: [...added.folders, ...worktreeReads],
        readerModel,
        call,
        costOf,
        writingOf,
        cacheSaidOf,
        rewriteCost,
        promptHistory: history,
        runHand: runHandFn,
        delegateRead,
        graph: graphArg,
        visuals: off.includes(SHOW_VISUAL) ? null : visualsHere,
        artifacts: off.includes(ARTIFACT) ? null : artifactsHere,
        space: off.includes(SPACE) ? null : spaceHere,
        flow: off.includes(FLOW_NAME) ? null : flowHere,
        thread: off.includes(THREAD) ? null : threadHere,
        craft: craftHere,
        comeBack: comeBackOffered && artifactChain && !off.includes(COME_BACK) ? { session: artifactChain } : null,
        // Its ask for a secret (agent/secret-tool.js), on this run's card: never in a chat of another machine's agents,
        // under Full control or not — what Filament keeps is the person's.
        secret:
          comeBackOffered && artifactChain && deps.secretAsks && !off.includes(SECRET)
            ? (input, put) => secretCall(/** @type {import("../secret-asks.js").SecretAsks} */ (deps.secretAsks), input, { chain: artifactChain, turn: rec.id, agent: "", own: null, fenced: agentsChat }, put)
            : null,
        runCheck: runCheckOffered && host && registry && !off.includes(RUN_CHECK) ? (signal) => registry.runCheck(host.id, { signal }) : null,
        browser: browserOn && browserChain && browsers ? browsers.forAgent(browserChain, browserSeat) : null,
        subagents: off.includes("agent") ? null : launcher,
        inbox: door?.inbox || null,
        // A sub-agent writes the agent that launched it, and answers its letters (the owner's of 11-04).
        letter: host && registry ? (input) => registry.subLetter(host.id, input, { waits: true }) : null,
        // The main agent dismisses lines of what is still open that no longer hold (the owner's of 11-09).
        dismiss: openFor ? (ids) => openFor.dismiss(shellOwner.session, ids) : null,
        // Its background shells' ends, told as the loop takes them: at a round boundary, with the result of work the
        // session keeps; for the turn's first request, held to hand back until a request comes back whole (`startTook`).
        shellNews: () => {
          if (!anew || saidKept) return takeShellExits(shellOwner);
          const due = peekShellExits(shellOwner);
          const told = tellShellExits(shellOwner, due.map((d) => d.id));
          startTook.exits = startTook.exits ? { items: [...startTook.exits.items, ...told.items], lost: startTook.exits.lost + told.lost } : told;
          return due;
        },
        // Each block the turn's start puts on the person's message, kept with the turn (`keepSaid`) — where it can be.
        saidAt: keepsSaid ? (where, text) => (where === "head" ? said.head : said.tail).push(text) : null,
        // The files this agent read that changed since (the owner's word of 10-27), redacted as its reads are. Their
        // sightings move as they are told; those the turn's first request names, once a request comes back whole.
        fileNews: async () => {
          const told = { root, redact, left: (/** @type {string} */ abs) => forgetSighting(seen, abs) };
          if (!anew || saidKept) return staleNote(await changedSightings(seen), told);
          const { changes, commit } = await peekSightings(seen);
          startTook.files = commit;
          return staleNote(changes, told);
        },
        // What is still open, where it is due as the turn starts (`openAtStart`), under the session's redaction: with the
        // turn's first request. The chat keeps that the agent heard it once a reply to that request came (the turn's end).
        // What it names is said for the turn: its answers name none of it again (`startSaid`).
        openNews: opening
          ? () => {
              openSaidAtStart = true;
              if (openFor && openAtStart) openFor.startSaid(shellOwner.session, openAtStart.keys);
              return redact ? redact(opening) : opening;
            }
          : null,
        // What is still open, where a change waited long in the turn with nothing said of it, and the envelopes still
        // sealed, where one waited sealed so (`waited`): at a call, under the session's redaction as at the start; the chat
        // keeps that the agent heard it as it rides the call's result.
        openWaited: openFor
          ? ({ opens }) => {
              if (openOnCall) {
                const o = openOnCall;
                openOnCall = null;
                return {
                  text: redact ? redact(o.text) : o.text,
                  why: "due as the turn went on after its failed try",
                  heard: () => {
                    openSaidAtStart = true;
                    openFor.startSaid(shellOwner.session, o.keys);
                  },
                };
              }
              const w = openFor.waited(shellOwner.session, { opens });
              if (!w) return null;
              const why = [w.listed ? "a sub-agent's change waited long in the turn with nothing said of it" : "", w.sealed.length ? "an envelope waited sealed long in the turn with nothing said of it" : ""].filter(Boolean).join(", and ");
              return { text: redact ? redact(w.text) : w.text, sealedText: redact ? redact(w.sealedText) : w.sealedText, why, listed: w.listed, heard: () => openFor.waitedHeard(shellOwner.session, w) };
            }
          : null,
        // A move from a coding agent: the handover carries where the agent stands, which the turn's start says there alone
        // (sw-loop).
        switched: !!handedOver,
        // A compaction since, with nothing open: the request says that and recall's list of the turns alone. A move from a
        // coding agent: what stands, handed over.
        openNote: handedOver
          ? `agent: what stands, handed to the loop with the turn's first request as the chat moved from ${handedOver.from}`
          : openAtStart && !goingOn && openAtStart.why === "lost" && !openAtStart.keys.length
            ? "agent: the chat's context was compacted with nothing said after it, and nothing is open: recall's list of the turns named with the turn's first request"
            : null,
        // A folder below this one tells its instruction files as the agent first works there (the Designer's answer of
        // 10-27), redacted as its reads are, and a rule that names the files it holds for is told as the agent first
        // works on one (n5) — the person's own too, but in another machine's agents' chat (`instrDoc`).
        // A patch's folders hold none of them until read: they are read in the session's folder, at the same paths.
        folderNews: (worked, told) =>
          patchHold && host?.folder
            ? folderInstructions(host.folder, instructionFiles(instrDoc).files, worked.map((w) => ({ ...w, path: isAbsolute(w.path) && !relative(root, w.path).startsWith("..") ? relative(root, w.path) : w.path })), told, { redact: redact || undefined, userFiles: instructionFiles(instrDoc).userFiles })
            : folderInstructions(root, instructionFiles(instrDoc).files, worked, told, { redact: redact || undefined, userFiles: instructionFiles(instrDoc).userFiles }),
        // What the language server that serves a file says of its problems once the agent wrote or edited it (the owner's
        // LSP of 11-04): asked as the agent's own lsp tool asks, redacted and cut as its answers are.
        problemsOf: (path, { signal }) => runHandFn(LSP, { action: "diagnostics", path }, { root, signal, afterWrite: true }).then(String),
        // What a patch's move to a worktree said, once, for the result of the call it ran under.
        movedNews: patchHands
          ? () => {
              const s = movedSaid;
              movedSaid = "";
              return s;
            }
          : null,
        // A sub-agent's sparse copy brings in the folder of a file a call reads or writes outside its cone (the owner's
        // plan of 11-09 for big repos).
        widen: host?.widen || null,
        // What waits untold, by kind: the wait's words say what came (an end, lines a watch caught, the time set). The
        // person's Cancel of a come-back ends no wait: it rides the next step (hands.js `wakes`).
        shellDue: () => {
          const kinds = new Set(peekShellExits(shellOwner).filter(wakes).map((x) => x.kind || "exit"));
          return kinds.size === 0 ? null : kinds.size === 1 ? [...kinds][0] : "mixed";
        },
        // The background commands its wait waits for (the gap of 11-10): a sub-agent's own; the session's agent's own,
        // and a sub-agent's whose run no longer hears its end — which then comes to it (commands.js `waitedCommands`).
        shellsWaited: host ? () => runningShellsOf(shellOwner.session).filter((s) => s.agent === shellOwner.agent) : () => waitedCommands(shellOwner.session).running(),
        // A sub-agent's own background commands that still run, said once each as its turn would end (the friction of
        // 11-09): their ends go to whoever launched it once its run is over.
        shellsRunning: host ? () => runningShellsOf(shellOwner.session).filter((s) => s.agent === shellOwner.agent) : null,
        // A sub-agent's own run hands its conversation to its registry, where its edit cards read their changes as it
        // goes (the transcript audit, 2026-10-23).
        expose: door || host || switching ? (c, roundNow, weigh, work) => { liveConvo = c; liveRound = roundNow; liveWeigh = weigh; liveWork = work; if (host) registry?.runConvo(host.id, c); } : null,
        unattended: host ? unansweredAs(host) : false,
        // A team's worker in a harness session asks the developer, and so does a sub-agent they launched themselves
        // (`hostOf`'s `asks`): the registry holds its question, which the session's route answers, and the run's stop
        // ends the wait (HarnessV3-AtHome P2 step 4; HarnessV4_Tasks E15 step 5, AG-165).
        asker: host?.asks && registry ? (q, signal) => registry.ask(host.id, q, { signal }) : null,
        // Another machine's agents' chat, or a sub-agent's run in one: a command that reads this machine's Filament is no
        // read-only command there (read-only-commands.js `agentsDevice`) — unless under Full control, as the person's.
        agentsChat: fenced,
        // A command on another machine, where bash_background takes machine (the remote-agents plan's c-tools): started
        // there (remote-commands.js), its ask there answered on this run's card by the person's press alone — never in a
        // chat another machine's agents started, which may answer its asks.
        machines: commandsThere
          ? {
              agentsChat,
              // Its card waits the chat's `loop.cardWait` as it stands (core/card-wait.js): nobody answered, Filament says no.
              answer: (id, o) => (runs ? runs.awaitAnswer(rec.id, id, { ...o, within: cardWaitMs(docNow()) }) : Promise.resolve(null)),
              start: (input, o) => commandsThere.start(input, { folder: o.root, owner: shellOwner, ask: o.ask, rule: o.rule ?? null, signal: o.signal ?? null, mode: o.mode ?? null }),
            }
          : null,
        // A question an MCP server asks in the middle of a call waits on the call's card in the chat's own run, which its
        // page answers (g-asks); a sub-agent's run, whose cards its session answers otherwise, asks nobody yet.
        answerCard: !host && runs ? (id, o) => runs.awaitAnswer(rec.id, id, o) : null,
        // A review rule's second look (HarnessV4_Space_Plan S3b): the Reviewer, read-only, in this chat — a worker's in
        // its session's — on the call that asks, stopped once it is answered.
        secondLook: looks && chainRef ? lookIn(looks, chainRef) : null,
        // A graph task's sub-agent's report names its check in checked (HarnessV3-TaskGraph-v2 TG2-D63): the registry
        // vets the commands as the call is read, by its session's rules and folder.
        checkedVet: host?.task && registry && chainRef ? (c) => registry.checkedProblem(chainRef, c) : null,
        // A fork keeps the main agent's tools as they were sent: what its card goes without is refused in words (SA2).
        // An active orchestrator's `toolsOff` is refused the same way so mid-chat orchestrator switches keep the tool
        // array byte-identical (zero cache bust): its MCP servers stay connected, so a tool of theirs that loads on demand,
        // which a door call names, is refused by its own name too (the loop unwraps the call before it is admitted).
        notCallable: forked
          ? { ...forkGone, ...FORK_REFUSALS, ...cardRefusals(host?.card, forked.tools), ...(host?.task ? {} : { report: REPORT_NOT_YOURS.fork }), ...(host?.weighs ? WEIGH_REFUSALS : {}) }
          : carriesReport || (!host && activeMeta?.toolsOff?.length)
            ? { ...(!host && activeMeta?.toolsOff?.length ? cardRefusals(activeMeta, [...tools, ...(mcpIndex?.tools || [])]) : {}), ...(carriesReport ? { report: REPORT_NOT_YOURS.main } : {}) }
            : null,
        steerPictures: door ? (pictures) => void heardPictures.push(...pictures) : null,
        mailbox,
        permissions,
        rules,
        // A team's worker in a worktree of its own runs what its brief grants without anyone's answer
        // (HarnessV3-TaskGraph-v2 TG2-D44); `hostOf` gives grants only there. In another machine's agents' chat they lift
        // an ask only while that device may run without asking here, read at each call (`unasked`, or Full control).
        grants: host?.grants ? { list: host.grants, folder: host.folder, ...(agentDevice !== null ? { holds: () => heldGrant(deps.devices?.get?.(agentDevice), "unasked") } : {}) } : null,
        // What the chat keeps always allowed (d-allow, chat-always.js), for its own seat alone — its agent, or a team's
        // lead in charge of it: never a sub-agent's run or a worker's, nor a chat another machine's agents started. Read
        // from the chat's meta at each call, so a press holds for the turn's next call, and a Forget too.
        alwaysRun: !host && !agentsChat && (sessionChain || chainRef) ? () => keptNow(archiveOf, sessionChain || chainRef) : null,
        // One with another row of its list to go on to takes a 429 on its first call as its answer (`hostOf`).
        rateMovesOn: host?.rateMovesOn === true,
        // And stays in that worktree whatever the mode (TG2-D38, as a coding agent's worker does): under Auto its hands
        // are not fenced, and a change in the developer's folder would land past its lead's apply.
        // A path of the developer's folder its copy holds runs on the copy's (`holds`, the loop's `twinned`).
        fence: host?.workdir && host.folder ? { folder: host.folder, holds: host.holds ?? null } : null,
        // A run its launch holds to reading reads under its launching turn's mode, else the chat's (`sessionMode`): the
        // gate runs or asks about a command that only reads past its folder as that mode does a read there.
        readsAs: heldReads ? readsNow : null,
        hooks,
        reminders,
        observe,
        mcpReadOnly,
        mcpDoor: mcpIndex,
        mcpCalled,
        // A routine's run calls the connections' tools the person switched it on with, without asking
        // (HarnessV4_SpacesPlugins_Plan A2c): Filament marked them on the chat as the run began; its sub-agents get none.
        acts: host ? new Set() : routineActs(chainMeta),
        tree,
        // Where the agent works now rides its run: a chat's own turn's (HarnessV4_Git_Plan GW-D66).
        saysPlace: !host,
        onEvent,
        previewChars,
        // The pictures a call hands the model, kept beside the run files for its card (HarnessV4_Tasks U9).
        keepImages: runs?.keepImages ? (pictures) => runs.keepImages(pictures) : null,
        sink,
        signal: clientAbort?.signal || null,
        resume,
        goesOn: goingOn ? { work: goingOn.work, round: goingOn.round, kept: goingOn.kept ?? null, moved: goingOn.moved === true } : null,
      });
    } catch (/** @type {any} */ e) {
      const aborted = requestWasAborted(e, clientAbort);
      if (host) registry?.finish(host.id, { status: aborted ? "aborted" : "failed", error: String(e.message).slice(0, 300), report: "", convo: null, rounds: 0, toolCalls: 0, tokensIn: 0, tokensOut: 0, spentUsd: tickIds.reduce((n, id) => n + costOf(id), 0), roundIds: [...tickIds] });
      // The loop threw: its sub-agents at work are said where they stand at the next turn's start (still-open.js `failed`).
      if (!aborted && openFor) openFor.failed(shellOwner.session, { said: `agent loop failed: ${e.message}` });
      closeRun(aborted ? "aborted" : "error", { error: String(e.message).slice(0, 160) });
      ops.record("agent", `agent turn ${body.model} ${aborted ? "aborted" : "threw"}`, {
        sub: aborted ? "aborted" : "error",
        level: aborted ? "info" : "error",
        detail: { model, error: String(e.message).slice(0, 160) },
        ref: { requestId: rec.id },
      });
      return failWith(aborted ? goneWords() : `agent loop failed: ${e.message}`, aborted ? "aborted" : "error");
    } finally {
      // A fork still weighing a note stops: the run's end marks the note unread.
      asides?.close();
      graphTurn?.graphs.detach(graphTurn.chainId, rec.id);
      // A turn that ended on its own leaves each task of the planner's own still running idle where nothing is at work
      // on it, its commands and a come-back it set among what is (d-idle): the next turn's start says so.
      // A turn that ended for a move to another engine goes on there at once: nothing it leaves is idle.
      if (graphTurn && !host && out?.status === "done" && out.notice?.kind !== "moved") graphTurn.graphs.turnEnded(graphTurn.chainId, { commands: runningShellsOf(shellOwner.session).length > 0, comeBack: !!comeBackOf(graphTurn.chainId) });
      // A pause's resume reads what the turn's workers ask meanwhile (HarnessV3-TaskGraph-v2 TG2-D58).
      // A stop of the person's, or a hang-up, ends what its workers would start anew for it (`stopped`).
      turnSoFar = door?.close({ answered: out?.status === "done" && out.notice?.kind !== "moved", paused: !!out?.pause && !host, stopped: !!(runs ? runs.mailbox(rec.id) : null)?.stopSignal?.aborted || !!clientAbort?.signal.aborted }) || null;
      // What the turn's first request took of the shells' ends, where no request of the turn came back whole
      // (`startTook`): it waits untold again. A sub-agent's goes on to the session's main agent as its run leaves, with
      // what came since. The main agent's own is handed back once it has left, so it waits for its next turn and wakes
      // nothing, as what the sessions service gives back of a failed turn does (`carriedEnded`) — less a come-back's
      // note and a check-in where the person stopped the turn, whose Stop drops them.
      const unheard = !startTook.exits || saidKept ? null : out?.stoppedBy ? { ...startTook.exits, items: startTook.exits.items.filter((x) => x.kind !== "wake" && x.kind !== "idle") } : startTook.exits;
      if (unheard && host) untellShellExits(shellOwner, unheard);
      leaveShells();
      if (unheard && !host) untellShellExits(shellOwner, unheard);
      // What the main agent was told is still open, it followed through a turn its model answered — with the list, where
      // one was due: the chat keeps the list as it stands. A turn no reply came to moves nothing.
      if (openFor && out && lastCall && (!openAtStart || openSaidAtStart)) openFor.ended(shellOwner.session, openSaidAtStart);
      // The turn is over, however it ended: Still open weighs a long wait in a running turn alone (`over`).
      if (openFor) openFor.over(shellOwner.session);
      // A worker's own MCP servers and language servers end with its run, before its report lets its copy be given back.
      await Promise.all([mcpLetGo(), lspLetGo()]);
    }
    // The developer's Stop holds the graph and stops its sub-agents (G2-8); a hang-up is no stop, and the work goes on.
    if (graphTurn && out.status === "stopped" && out.stoppedBy) graphTurn.graphs.stop(graphTurn.chainId);
    const t = out.totals;
    // A turn Filament's stop cut (`cutAll`) ends as a hang-up ends it, yet keeps its work as a failed turn does: the next
    // start goes on with it (memory `cutAtStop`), its work and why it ended in its history (t-stop-loop). A hang-up's
    // turn keeps nothing.
    const byStop = out.status === "aborted" && cutByStop(clientAbort?.signal);
    // Keep the conversation the worker actually edited, including summaries and withdrawn media; and a chat turn's
    // wherever the archive keeps its work as the loop left it for the next request: never a hang-up's, one its provider
    // refused (Filament's line stands for it) or an outside client's (its history is its own).
    if (host || (native && (out.status !== "aborted" || byStop) && out.failure?.code !== "refusal")) history.finish(turnUser);
    if (host) {
      registry?.finish(host.id, {
        status: out.status,
        error: out.error,
        report: out.final.filter((b) => b?.type === "text").map((b) => String(b.text || "")).join("\n").trim(),
        convo: [...(liveConvo ?? messages), ...(out.final.length ? [{ role: "assistant", content: out.final }] : [])],
        rounds: t.rounds,
        toolCalls: t.toolCalls,
        tokensIn: t.totalIn,
        tokensOut: t.totalOut,
        spentUsd: t.spentUsd,
        roundIds: t.roundIds,
        stoppedBy: out.stoppedBy ?? null,
        taskReport: out.report ?? null,
        failure: out.failure ?? null,
      });
    }
    // filament_recall runs inside the rounds' own ticks; the turn's record tells the whole story (the footer reads it).
    const recalls = t.roundIds.reduce((n, id) => n + (Number(usage.byId.get(id)?.memory?.recalls) || 0), 0);
    // The turn's worth at list price (Providers P4), over the same rounds as its spend: null while none named one —
    // on a plan the turn paid $0, and this is what the tokens were worth.
    const listed = t.roundIds.map((id) => usage.byId.get(id)?.listCost).filter((v) => typeof v === "number");
    const listUsd = listed.length ? Math.round(listed.reduce((n, v) => n + v, 0) * 1e6) / 1e6 : null;
    rec.agent = { ...rec.agent, status: out.status, ...(out.stoppedBy ? { stoppedBy: out.stoppedBy } : {}), ...(out.forced ? { forced: true } : {}), ...(out.failure ? { failure: out.failure } : {}), rounds: t.rounds, toolCalls: t.toolCalls, learnedRuns: t.learnedRuns, spentUsd: Math.round(t.spentUsd * 1e6) / 1e6, ...(listUsd != null ? { listUsd } : {}), ...(capped ? { cappedResults: capped } : {}), ...(recalls ? { recalls } : {}), ...(t.denied ? { denied: t.denied } : {}), ...(t.ruleRuns ? { ruleRuns: t.ruleRuns } : {}), ...(rules.length ? { rules: rules.length } : {}) };
    // A turn its provider refused says so as its stop, which the turn's facts take from its newest record: later turns
    // leave it out, and a Retry sends its message again (sessions/shapes.js `refusedTurn`).
    if (out.failure?.code === "refusal") rec.stopReason = "refusal";
    // The folders' instruction files told as the agent worked there (explain.js names them).
    if (out.foldersTold?.length) rec.agent.instructions = { ...rec.agent.instructions, told: out.foldersTold };
    // The pipe's estimate is the turn's END state, not its start: whatever the loop last measured (furniture
    // included) re-stamps the record, so a turn that compacted, stood down or stopped at the window leaves the
    // figure it actually ended on, weighed against the window it ended in and its line there (the profile's as it
    // stands: a switch the turn took moves them).
    const endWindow = compact.window || null;
    if (t.contextTokens != null || endWindow !== (rec.context?.window ?? null)) {
      const ended = { ...rec.context, window: endWindow, source: compact.source, usable: compact.usable || null, ...(t.contextTokens != null ? { estimate: t.contextTokens } : {}) };
      rec.context = { ...ended, verdict: endWindow ? fitVerdict(ended) : "unknown" };
    }
    // The model the turn ended on: the one its newest reply came from, which a switch the person chose while it ran may
    // have moved (`takeSwitch`). Its record names it, and so its facts (the footer's model, the cache the next message
    // reads); its row names it as the chat names a model (`agent/<model>` where the turn was asked so): what answered
    // the turn, which the next turn's switch question, its handoff and a compaction by the model that answered last read
    // (sessions/service.js). Every model its rounds ran on is in its facts (core/turn-facts.js).
    const endedOn = sentProfile().model;
    rec.upstreamModel = endedOn;
    if (endedOn !== model && !host && memState?.prep?.turn && archiveOf?.setTurnModel) {
      try {
        archiveOf.setTurnModel(memState.prep.turn, parseAgentModel(String(body.model || "")) ? `agent/${endedOn}` : endedOn);
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} the model the turn ended on was not kept on its row: ${e.message}`);
      }
    }
    // The turn's newest own model call — its prompt as the provider counted it, and what it was made of (sub-agents'
    // calls, results and reports among it). The record's token columns are round one's, where the turn began; the
    // meter reads this for where it ended. A sub-agent's calls are its own record's, never this one. Its prompt is its
    // own request's (`prompt`), not its record's tokens: those add up every round of memory's tools the call answered
    // inside it, and a turn that ended on a remember or a recall read two or three times its real size (the owner's GLM
    // chat of 11-26: 1,578,775 for a request of ≈338,000).
    // (Read through its declared type: the calls assign it inside a closure, which the flow analysis does not follow.)
    const newest = /** @type {{ body: any, reply: any[], output: number, parent?: {upstream: string}, prompt: number | null, profile: import("./profile.js").TurnProfile } | null} */ (lastCall);
    if (newest) {
      try {
        // A hand replaces only the earlier history. Work after the current message is already in archive form.
        const base = composed && !resume && !goingOn && !forked
          ? out.history ? [...out.history, composed.messages.at(-1)] : composed.messages
          : null;
        rec.context = {
          ...(rec.context || {}),
          last: {
            held: newest.prompt || t.contextTokens,
            ...(!newest.prompt && t.contextTokens ? { estimated: true } : {}),
            ...(base && newest.prompt && newest.parent && out.status === "done" ? { receipt: {
              model: newest.profile.model, upstream: newest.parent.upstream, input: newest.prompt,
              fixedTokens: (composed?.fixedTokens || 0) + (memState?.prep?.composition?.briefing || 0) + mcpMoved,
              ...(t.contextRatio ? { ratio: t.contextRatio, factor: t.contextFactor ?? null } : {}),
              output: carriesReply(newest.reply, newest.profile.wireThinking) ? newest.output : 0,
              prefix: messageDigest([...base, ...newest.body.messages.slice(base.length)]), reply: messageDigest([{ role: "assistant", content: newest.reply }]),
            } } : {}),
            rounds: t.rounds,
            composition: composition(newest.body.messages, "anthropic", { system: newest.profile.system, tools: newest.profile.tools }),
          },
        };
      } catch { /* a composition hiccup must never fail the turn */ }
    }
    (rec.changes ||= []).push(...out.notes);
    recordHooks(out.hooks || []);
    if (recalls) (rec.changes ||= []).push(`context: the model brought ${recalls} archived turn${recalls === 1 ? "" : "s"} or result${recalls === 1 ? "" : "s"} back through filament_recall during this turn (Filament answered from the archive)`);
    if (capped) (rec.changes ||= []).push(`agent: ${capped} tool result${capped === 1 ? "" : "s"} longer than ${resultCap.toLocaleString()} characters reached the model as head + pointer (loop.resultCapChars); archived whole, filament_recall brings them back`);
    const summary = { rounds: t.rounds, toolCalls: t.toolCalls, learnedRuns: t.learnedRuns, inputTokens: t.totalIn, outputTokens: t.totalOut, childCostUsd: Math.round(t.spentUsd * 1e6) / 1e6, textBlocks: t.textBlocks, ...(out.forced ? { forced: true } : {}) };
    closeRun(out.status === "failed" ? "error" : out.status, { ...summary, ...(out.error ? { error: String(out.error) } : {}), ...(out.failure ? { failure: out.failure } : {}) });
    ops.record("agent", `agent turn ${body.model} ${out.forced ? "force-stopped" : out.status} after ${t.rounds} round(s), ${t.toolCalls} tool call(s)`, {
      sub: out.status,
      detail: { model: endedOn, ...summary },
      ref: { requestId: rec.id },
    });
    // The turn's work for the archive (D7). A pause parks the reply whose tool calls are waiting: it is stored with
    // the pause and becomes the first message of the resumed turn's work, so both halves render as valid trajectories.
    const finishedWork = out.pause && out.work.at(-1)?.role === "assistant" ? out.work.slice(0, -1) : out.work;
    const work = goingOn ? archivedWork(finishedWork, goingOn.work) : finishedWork;
    // A turn that goes on after its failed try holds the try's work as its own (`goingOn`): its row keeps the turn's
    // work as the loop last held it, the try's rounds folded where the loop folded them, put whole in its place.
    /** @param {number} turnId @param {any[]} list */
    const keepWork = (turnId, list) => (goingOn ? archiveOf.setWork(turnId, list) : archiveOf.addWork(turnId, list));
    // The calls this run made, by their ids: the try's were counted with the try.
    /** @param {any} m @returns {any[]} */
    const usesOf = (m) => (m?.role === "assistant" && Array.isArray(m.content) ? m.content.filter((/** @type {any} */ b) => b?.type === "tool_use") : []);
    const tried = new Set(goingOn ? goingOn.work.flatMap((m) => usesOf(m).map((b) => String(b.id))) : []);
    const ranNow = tried.size ? work.map((m) => (usesOf(m).length ? { ...m, content: m.content.filter((/** @type {any} */ b) => !(b?.type === "tool_use" && tried.has(String(b.id)))) } : m)) : work;
    // What the turn spent (M7-D48): this request's own model calls, the calls of its work, and its time — on top of
    // what the half before a pause spent. A pause keeps it, so the resume's end is the whole turn's.
    const spent = addSpent(resume?.paused?.spent || null, { counts: countCalls(callsOf(ranNow)), tokensIn: ownSpend.tokensIn, tokensOut: ownSpend.tokensOut, usd: pricedSum(ownSpend.costs), ms: Date.now() - startedAt });
    if (out.pause) {
      out.pause.spent = spent;
      out.pause.treeFrom = tree?.next() || null;
      out.pause.treeWaiting = tree?.waiting() || null;
      // The model its replies were written on and the provider they came from: a resume on another one leaves their
      // thinking out.
      out.pause.model = sentProfile().model;
      out.pause.upstream = routeForName(config(), out.pause.model)?.upstream ?? null;
    }
    if (out.pause && !host) parks.park(pendKey, out.pause, turnSoFar, rec.id, knowsPictures ? heardPictures : [], knowsPictures, knowsPictures ? openedWith : null);
    if (sessionChain && archiveOf?.mergeMeta && !host) {
      try {
        const p = out.pause;
        archiveOf.mergeMeta(sessionChain, {
          paused: p
            ? { kind: p.kind, question: p.question || null, ...(p.offer ? { offer: p.offer } : {}), ...(p.keeps ? { keeps: p.keeps } : {}), ...(p.reason ? { reason: p.reason } : {}), ...(p.review ? { review: p.review } : {}), ...(p.look ? { look: p.look } : {}), dangling: p.convo.at(-1), results: p.results, pending: p.pending, remaining: p.remaining, round: p.round, plan: p.plan, root: p.root, readerModel: p.readerModel, heard: p.heard || [], subagentWrote: p.subagentWrote || [], ...(p.wrote ? { wrote: true } : {}), unread: p.unread || [], changed: p.changed || [], spent: p.spent, ...(p.treeFrom ? { treeFrom: p.treeFrom } : {}), ...(p.treeWaiting ? { treeWaiting: p.treeWaiting } : {}), ...(p.model ? { model: p.model, upstream: p.upstream ?? null } : {}), requestId: rec.id, at: Date.now(), expires: Date.now() + PAUSE_TTL_MS }
            : undefined,
          // The MCP servers' mark: a turn that failed or was cut off leaves it for the next turn's note.
          ...(mcpTrack && JSON.stringify(mcpSeen) !== JSON.stringify(mcpNow) && out.status !== "failed" && out.status !== "aborted" ? { mcpSeen: mcpNow } : {}),
        });
        // And for a move's word (GW-D86): marked on the moves as they stand now, so one made while the turn ran is kept.
        if (moved && out.status !== "failed" && out.status !== "aborted") archiveOf.updateMeta?.(sessionChain, (/** @type {any} */ m) => Object.assign(m, toldPatch(m, moved.ids)), ["moves"]);
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} pause bookkeeping failed: ${e.message}`);
      }
    }
    // The note the reply ended on (LD-D7), kept with the turn: a page that draws its card leaves the copy out after a
    // reload too. A sub-agent's turn is not archived on the session it rode.
    if (out.notice && memState?.prep?.turn && archiveOf?.mergeTurnMeta && !host) {
      try {
        archiveOf.mergeTurnMeta(memState.prep.turn, { notice: out.notice });
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} the turn's note was not kept: ${e.message}`);
      }
    }
    // A turn that answers a pause says so (`answers`), whatever its work opens with: its end is the whole turn's, the
    // asking turn's work with its own. One whose work opens with the reply that asked — its calls, the same ids: a
    // compaction ahead of it leaves its thinking out (`sameCalls`), and the reply is a new object — says that
    // too (`resumes`): the page draws that reply's words on the asking turn, where they were said, and its calls on this
    // one, where they ran — not where a compaction in its middle folded that reply into a summary.
    if (resume && memState?.prep?.turn && archiveOf?.mergeTurnMeta) {
      try {
        archiveOf.mergeTurnMeta(memState.prep.turn, { answers: resume.paused.kind, ...(asking && sameCalls(work[0], asking.reply) ? { resumes: asking.kind } : {}) });
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} the turn's resume was not kept: ${e.message}`);
      }
    }
    // A finished turn, or a sub-agent's exchange, is how its model did (M7-D48), the one it ended on, kept where memory
    // keeps this session's work (`prep.silent`, the miner's rule, M6-7). A pause is no end: its resume writes the whole turn.
    const ended = endedOf(out.status);
    const prep = memState?.prep;
    if (ended && prep?.chain && !prep.silent)
      memory.recordOutcome({ chain: prep.chain, turn: prep.turn || prep.launchTurn || null, request: rec.id, kind: host ? "subagent" : "turn", agent: host ? host.card.tag : null, model: endedOn, counts: spent.counts, ended, rounds: t.rounds, tokensIn: spent.tokensIn, tokensOut: spent.tokensOut, usd: spent.usd, ms: spent.ms });
    if (out.status === "aborted" && !byStop) return failWith("client disconnected", "aborted", { input: t.firstIn, output: t.totalOut });
    if (out.status === "failed" || byStop) {
      // Its sub-agents at work may meet what it failed on — the same provider's limit: the next turn's start says where
      // each stands (still-open.js `failed`). Filament's stop is no failure of the turn's.
      // Where it failed: each candidate of its route that failed before (`before`), and the provider the reply named, the
      // model by the name that provider was sent on the call (the cause's `sent`).
      const cause = out.failure?.cause;
      if (out.status === "failed" && openFor) {
        const on = cause?.kind && cause.provider ? { kind: cause.kind, provider: cause.provider } : null;
        openFor.failed(shellOwner.session, { said: out.failure?.head || out.error || "the turn failed", where: [...(out.failure?.before || []), ...(on ? [{ ...on, model, ...(cause?.sent ? { sent: cause.sent } : {}) }] : [])] });
      }
      // A session's turn that failed after doing work stays in the history (HarnessV3-FailurePoints §6 item 1): its
      // work, and why it failed with what it had said, which the next turn reads as its reply (`modelTurnsOf`). One
      // that did nothing drops out, and Retry sends it again. A sub-agent's calls are memory-quiet and open no turn:
      // its conversation is the registry's. One that went on after its failed try and failed again keeps the turn's
      // work whole, and its newest failure.
      if (memState?.prep?.turn && work.length && archiveOf?.addWork && archiveOf?.setWork) {
        try {
          keepWork(memState.prep.turn, work);
          const said = out.final.filter((b) => b?.type === "text").map((b) => String(b.text || "")).join("\n").trim();
          // Its last finished round, the one before the round it failed in (core/failure.js `keptRounds`), and what it held of
          // its own (loop.js `keptNow`): a Retry goes on after that round, from that, asking the failed round's request
          // again (`goesOn`). `alone`: the row's work is this try's alone — a row it began, or the turn it went on as —,
          // never one a send of the same words again went on in after an earlier try, whose request held that try too.
          const finished = Math.max(0, Number(out.totals?.rounds) - 1 || 0);
          const alone = !!goingOn || memState.prep.newTurn === true;
          archiveOf.mergeTurnMeta(memState.prep.turn, { failed: { at: Date.now(), cause: out.error || "the turn failed", ...(said ? { text: said } : {}), ...(out.failure ? { failure: out.failure } : {}), round: finished, ...(alone ? { alone: true } : {}), ...(out.kept ? { kept: out.kept } : {}) } });
        } catch (/** @type {any} */ e) {
          log("warn", `${rec.id} the failed turn's work was not kept: ${e.message}`);
        }
      }
      // Filament's stop is never its provider's failure: its record ends aborted, which the health board leaves be.
      return failWith(out.error || "agent loop failed", byStop ? "aborted" : "error", { input: t.firstIn, output: t.totalOut }, out.failure ?? null);
    }
    // Round one's cache columns ride along: the client's usage and the parent record then say what the first
    // upstream call actually read/wrote — an agent turn without them reads as "no cache ever" in the meter.
    const usageObj = { input_tokens: t.firstIn, output_tokens: t.totalOut, ...(t.firstCacheRead ? { cache_read_input_tokens: t.firstCacheRead } : {}), ...(t.firstCacheWrite ? { cache_creation_input_tokens: t.firstCacheWrite } : {}) };
    // A tick that produced no text at all still owes the client a message: say so rather than send an empty content
    // array.
    if (!blocks.length) emitText(EMPTY_REPLY_LINE);
    if (stream) {
      await reply.flushPaced();
      reply.endStream("end_turn", usageObj);
    } else reply.sendBlocks(blocks, "end_turn", usageObj);
    // The parent carries round one's tokens for the two-truths contract but no cost: every tick is billed on its own record.
    finish(rec, { status: "ok", httpStatus: 200, tokens: { input: t.firstIn, output: t.totalOut, cacheRead: t.firstCacheRead, cacheWrite: t.firstCacheWrite, ...(t.firstCacheSaid ? { cacheSeen: true } : {}) }, cost: 0 });
    // A sub-agent's conversation is its own: nothing of it is archived on the session it rode.
    if (memState?.prep && !host) {
      try {
        const texts = blocks.filter((b) => b.type === "text");
        // The archived final is the reply that closed the turn: the earlier rounds' words are in the work already, and
        // a turn that ended on a silent reply after tool rounds still needs a final to count as answered.
        const finalContent = out.final.length ? out.final : work.length ? [{ type: "text", text: EMPTY_REPLY_LINE }] : texts;
        // Its work stored first, a slice at a time, the server answering meanwhile (archive `putMessages`): the
        // bookkeeping below finds each message stored. One that fails leaves the writing to the bookkeeping.
        if (work.length && archiveOf?.putMessages) await archiveOf.putMessages(work).catch(() => {});
        // A turn that went on after its failed try: its row's work is put whole first, what memory adds of it then none.
        if (goingOn && work.length && archiveOf?.setWork && memState.prep.turn) keepWork(memState.prep.turn, work);
        memory.afterReply({
          chainId: memState.prep.chain,
          turnId: memState.prep.turn,
          requestId: rec.id,
          finalMessage: { role: "assistant", content: finalContent },
          workMessages: work,
          replyText: texts.map((b) => b.text).join(""),
          outputChars: texts.map((b) => b.text).join("").length,
          injectedIds: memState.prep.ids || [],
          trace: null,
        });
        // A failed try that went on to its end is the turn's work, no failure of it: the history sends its rounds and this
        // reply as the requests did, with no line on a failure between them.
        if (goingOn) archiveOf?.mergeTurnMeta?.(memState.prep.turn, { failed: undefined });
        // A turn the developer stopped carries the stamp a cut reply carries (BUG-07): after a reload its footer says
        // it was stopped — never a normal turn. The loop's own stops (the compaction line under `ask`, the window) are
        // no one's, and are not stamped.
        if (out.stoppedBy) memory.markStopped?.(memState.prep.chain, { requestId: rec.id, by: out.stoppedBy, forced: !!out.forced });
      } catch (/** @type {any} */ e) {
        log("warn", `${rec.id} memory bookkeeping failed: ${e.message}`);
      }
    }
    return undefined;

    /**
     * Fail the turn in whichever shape the response is already in: JSON before any byte went out, an SSE error event
     * after. The record is finished either way. A failure in the one shape sends its words' two parts beside the
     * message (`error.failure`): the page's failure card draws the cause apart from the rest (HarnessV4_Tasks U1).
     * @param {string} message @param {"error" | "aborted"} recStatus @param {{ input: number, output: number } | null} [tokens]
     * @param {import("../../core/failure.js").Failure | null} [failure]
     */
    function failWith(message, recStatus, tokens = null, failure = null) {
      const status = 502;
      const patch = { status: recStatus, httpStatus: status, error: message, ...(tokens ? { tokens } : {}) };
      const parts = failure?.head ? { head: failure.head, more: failure.more || "" } : null;
      if (!res.writableEnded) {
        if (reply.headersSent) reply.endWithError(message, null, parts);
        else {
          const body = errorBody(format, status, message);
          sendJson(res, status, parts ? { ...body, error: { ...body.error, failure: parts } } : body, { "x-filament-request-id": rec.id });
        }
      }
      finish(rec, patch);
      return undefined;
    }
  }
  return {
    turn,
    /** @param {string} chain @param {string} model @param {any} doc @param {string | undefined} remoteAccess */
    previewTools(chain, model, doc, remoteAccess) {
      const cfg = config();
      const archive = /** @type {any} */ (memory).archive;
      return toolOffer({ cfg, model, al: loopConfig(cfg.agentLoop || {}, doc.loop), chain, composed: true, archive,
        visuals: !!archive?.addTurnVisual, remoteAccess, host: null, resume: null, webDoc: doc.plugins?.web }).tools();
    },
    /**
     * Filament's stop, its drain over, cuts the loop's turns still running (t-stop-loop): each as its client's hang-up
     * cuts it (`StopCut`), never as the person's Stop, so what it runs — a command, a model call, a foreground
     * sub-agent — ends with it. A session's turn keeps its work as a failed one, and the next start goes on with it, as
     * with one a restart cut. → once each has ended, its record closed.
     * @returns {Promise<void>}
     */
    cutAll: () => {
      const cut = [...inFlight.values()];
      for (const t of cut) t.cut.abort(new StopCut());
      return Promise.all(cut.map((t) => t.ended)).then(() => {});
    },
    connectorTested: mcpPool.tested,
    close: () => Promise.all([mcpPool.closeAll(), lspPool.closeAll()]).then(() => {}),
    /**
     * The project's names an `@#` in the message box asks for (`projectSymbols`), by the language servers of a chat
     * whose settings' `lsp` is given, kept warm with its turns' own. A folder whose files cannot be listed is said so.
     * @param {string} query @param {{ root: string, lsp: unknown, signal?: AbortSignal | null, limit?: number }} o
     */
    symbols: async (query, { root, lsp, signal = null, limit }) => {
      const listed = await listAllFiles(root).catch((/** @type {any} */ e) => ({ failed: String(e?.message || e) }));
      if ("failed" in listed) return { symbols: [], said: `The project's files could not be listed: ${listed.failed}` };
      return projectSymbols(query, { root, files: listed.files, servers: languageServers(lsp), pool: lspPool, signal, ...(limit ? { limit } : {}) });
    },
    /**
     * Let go of a session's paused turn, kept under the key its chain-addressed turns park by (`pendKey`): its question
     * ended with no answer's turn. @param {string} chainId
     */
    letGo: (chainId) => parks.letGo(`chain:${chainId}|agent`),
  };
}

/**
 * hands.js is not yet typed: one typed door to it. `maxBytes` is the caller's budget for the result — the loop asks
 * for a model window's (RESULT_BUDGET_BYTES), so a long result is cut by the hand itself, with the notice that says how
 * to continue; left out, the hands' own 50 KB. `redact` is applied by the hand to what it read, before that cut.
 * `reads`: the folders added to the working folder that read, grep and glob reach too. `readRules`: the session's rules
 * on reading, which keep grep and glob out of the files they refuse. `remote`: bash_background's start on another
 * machine (the remote-agents plan's c-tools). `fetchLfs`: a builder's copy that holds Git LFS's files as their pointers
 * fetches one read opens. `theirs`: the chat is another machine's agents' without Full control (hands.js `runHand`).
 * `env`: what a worker in its own worktree's commands are given over the hands' environment (`worktreeEnv`).
 * @param {string} name @param {any} input @param {string} root
 * @param {{ signal?: AbortSignal | null, onOutput?: ((text: string) => void) | null, movable?: ((move: () => { id: string } | null) => () => void) | null, onMoved?: ((m: { id: string, timedOut: boolean }) => void) | null, maxBytes?: number, redact?: ((text: string) => string) | null, fenced?: boolean, theirs?: boolean, owner?: { session: string, agent: string | null }, seen?: import("../../adapters/tools/hands.js").Sightings, reads?: readonly string[], readRules?: { root: string, rules: import("../../core/read-rules.js").ReadRules } | null, remote?: ((input: any) => Promise<{ id: string, s: any }>) | null, fetchLfs?: import("../../adapters/tools/hands.js").FetchLfs | null, env?: Record<string, string> | null }} [o]
 * @returns {Promise<string>}
 */
const hand = (name, input, root, o = {}) => /** @type {any} */ (runHand)(name, input, { root, ...o });

/**
 * Why `name` cannot be the model behind the loop (or its reader): it has no route, or its route — primary or any
 * fallback — lands on a coding-agent upstream, which has hands of its own. Null when it is a plain routed model.
 * @param {any} cfg @param {string} name @param {AppDeps["destination"]} destination
 * @returns {{ status: number, why: string } | null}
 */
export function plainModelProblem(cfg, name, destination) {
  const route = routeForName(cfg, name);
  if (!route) return { status: 404, why: `no route matches model "${name}". Add one on the Routes page.` };
  const upstreams = [route.upstream, ...(Array.isArray(route.fallbacks) ? route.fallbacks.map((f) => (typeof f === "string" ? f : f?.upstream)) : [])].filter(Boolean);
  for (const id of upstreams)
    if (destination(findUpstream(cfg, id))?.agent)
      return { status: 400, why: `"${name}" reaches the coding agent upstream "${id}" (${id === route.upstream ? "its route" : "a fallback"}); the agent loop needs an API model, the agent has hands of its own` };
  return null;
}


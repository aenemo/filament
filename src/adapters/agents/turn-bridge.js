// @ts-check
// Shared machinery for agent bridges (ACP agents in acp/bridge.js, the Cursor SDK in cursor-sdk.js, Codex in
// codex/bridge.js): the live turn that outlives one HTTP reply, the client-tool actions it can raise, and the wait /
// resume / interrupt cycle.
//
// One agent turn as the chat client sees it. A turn may outlive the HTTP reply that started it: when the agent
// needs the client's hands (a permission answer, a file, a command) Filament ends the reply with a tool call,
// the client runs it and comes back with the result in a new request, and the same turn continues into that
// new reply. Events that arrive while no reply is attached are buffered.
import { randomBytes } from "node:crypto";
import { ClientToolset, newActionId } from "./client-bridge.js";
import { answerFromText, answerWords, askedOf, endedBy, fromJudged, heardOf, nobodyAnswer } from "./asks.js";
import { LocalHands } from "../tools/local-hands.js";
import { renderRecord } from "../../core/notes.js";
import { agentTitle } from "../../core/catalogues.js";
import { classifyFailure, overflowSaid } from "./acp/failures.js";
import { mcpCallOf } from "./acp/updates.js";
import { grokCallInFile } from "./acp/held-calls.js";
import { ACP } from "../../core/schema.js";
import { limitsKey } from "../../core/tool-limits.js";
import { declinedWords } from "../../core/refusal-words.js";

/** The permission policies an upstream's `acp.permissions` takes (core/schema.js). @type {readonly string[]} */
const POLICIES = ACP.permissions.options;
/** Whether a word is one of the permission policies. @param {string} word */
export const isPolicy = (word) => POLICIES.includes(word);
/**
 * Whether a policy puts what the agent asks to someone first: `ask`, and a word that is none of the policies (a
 * config.json edited by hand, `policyOf`). Where nobody can be asked, `ask` allows it once and says so; a word that is
 * none of them refuses it, as `reject` does (`choosePermission`): never allowed unasked.
 * @param {string} policy
 */
export const askingPolicy = (policy) => policy === "ask" || !isPolicy(policy);
/**
 * What refused a request where a policy refused it: the policy, or a word that is none of them, which asked first and
 * found nobody to ask. A noun phrase, as a refusal's `why` names what refused.
 * @param {string} policy
 */
export const policyRefused = (policy) => (isPolicy(policy) ? `the ${policy} permission policy` : `the permission policy "${policy}", which is none of the policies and asks first, with nobody to ask`);

/**
 * Filament's own MCP server's address for an agent's session, `/mcp/<token>`: the token is the session's capability,
 * standing for the tools it is given (`contextForMcpToken`). A session's record on disk keeps the address with its
 * token left out (`addressKept`), and a session opened again from that record is given a new one (`addressGiven`).
 * @param {string} base @param {string} token
 */
export const mcpAddress = (base, token) => `${base}/mcp/${token}`;
/** The path a chat's MCP server's address at Filament's MCP door starts with, after Filament's own (http/mcp-connector.js). */
export const CONNECTOR_PATH = "/mcp/c/";
/** Whether an address is one of Filament's MCP door's, from Filament's own `base`. @param {string} base @param {unknown} url */
export const atDoor = (base, url) => !!base && typeof url === "string" && url.startsWith(`${base}${CONNECTOR_PATH}`);
/**
 * A server's address at the door, which lists the server's share of the session's split of its agent's budget for its
 * servers' tools (`key`, http/mcp.js `splitFor`, s6 g-agy; Antigravity's), the rest at Filament's own door.
 * @param {string} url @param {string} key
 */
export const withSplit = (url, key) => withParam(url, "split", key);
/**
 * A server's address at the door for an agent whose program calls its tools asking nobody (`judgesAtDoor`): the door
 * judges each call of it by the chat's switch, and refuses one where nothing stands to judge it — said on the address
 * as `judged=1`, so a later turn of the chat on another agent, which judges nothing there, never lets a call through.
 * @param {string} url
 */
export const withJudged = (url) => withParam(url, "judged", "1");
/**
 * A server's address at the door, which shapes its tools for the program whose probed limits `limits` are
 * (core/tool-shape.js, s6 g-shape): their names inside its rule, mapped back as a call comes, and the schema keywords its
 * model never reads said in words; unshaped for an agent no probe measured. `door`: the session has Filament's door
 * (http/mcp.js, s6 g-door), so words past the program's cap are served as their head and the door's place for the rest,
 * a tool no name holds is left to it, and a call that runs past the agent's clock — a probed one, else the one an agent
 * no probe measured is held to — is handed back to wait on there (s6 g-time) — said on the address as `door=1`.
 * `clockS`: the clock the agent was told to keep on the server's calls, seconds (Codex's `tool_timeout_sec`), which the
 * door hands a long call back by.
 * @param {string} url @param {{ agent: string, probedOn: string } | null | undefined} limits @param {boolean} [door]
 * @param {number | null} [clockS]
 */
export const withShape = (url, limits, door = false, clockS = null) => {
  const shaped = limits ? withParam(url, "shape", limitsKey(limits)) : url;
  const doored = door ? withParam(shaped, "door", "1") : shaped;
  return clockS ? withParam(doored, "clock", String(clockS)) : doored;
};
/** An address with one of its words set, the others kept. @param {string} url @param {string} key @param {string} value */
const withParam = (url, key, value) => {
  const at = url.indexOf("?");
  const params = new URLSearchParams(at < 0 ? "" : url.slice(at + 1));
  params.set(key, value);
  return `${at < 0 ? url : url.slice(0, at)}?${params}`;
};
/** Filament's own server's address as a record on disk keeps it: its token left out. @param {string} url */
export const addressKept = (url) => url.replace(/\/mcp\/[^/]*$/, "/mcp/");
/**
 * An address a record kept without its token (`addressKept`), given a new one; null for an address that has its own.
 * @param {string} url @returns {{ url: string, token: string } | null}
 */
export const addressGiven = (url) => {
  if (!url.endsWith("/mcp/")) return null;
  const token = randomBytes(12).toString("hex");
  return { url: `${url}${token}`, token };
};
/**
 * The events an agent's hooks reach Filament at (the hook door, http/agent-hooks.js): before and after each of its tool
 * calls, as a prompt reaches it, before each of its model calls (Antigravity's, which stands for its hook after a call:
 * acp/bridge.js `#agyTurnHook`), as its turn would end, and before it compacts its context. Its payload says the rest;
 * the door reads that, never the agent, so any agent whose hooks POST their event's payload takes the same door.
 */
export const HOOK_EVENTS = Object.freeze(["PreToolUse", "PostToolUse", "UserPromptSubmit", "PreInvocation", "Stop", "PreCompact"]);
/**
 * The events of HOOK_EVENTS Claude Code's own hooks have, which its session's settings give at Filament's door
 * (acp/toolset.js `claudeHooks`): never an event of another agent's alone, which Claude Code's settings know nothing of.
 */
export const CLAUDE_HOOK_EVENTS = Object.freeze(["PreToolUse", "PostToolUse", "UserPromptSubmit", "Stop", "PreCompact"]);
/**
 * The tool of Filament's MCP server that an agent's hooks call where they call a tool of a server rather than POST
 * (Codex's, codex/hooks.js): its arguments the event and its fields, answered by the same door (http/mcp.js `#hook`).
 * The server never lists it, so no model is offered it.
 */
export const HOOK_TOOL = "hook";
/**
 * How long an agent's hook waits for Filament's answer, in seconds, as its settings give it: Filament's door answers
 * within less (http/agent-hooks.js `HOOK_ANSWER_MS`), so the agent never waits it out. One that times out, cannot reach
 * the door or is answered otherwise than 2xx is an error Claude Code reads past: no hook of Filament's holds the agent.
 */
export const HOOK_TIMEOUT_S = 15;
/**
 * How long the hook before a tool call waits, in seconds (k2): the session's switch may ask the person about the call
 * there, and their answer — a Deny with their words among them — goes back as the hook's, which reaches the agent's
 * model, where its own ask's answer carries no words (the trait `refusal.metaReachesModel` of Claude's adapter 0.93.0).
 * A day: a person away from the card for hours still answers it with their words. Claude Code 2.1.300 sets no ceiling on
 * an HTTP hook's time (its settings' `timeout`, any positive number of seconds) and reads one that runs out as an error
 * it carries on past, to its own ask; the door answers before then (http/agent-hooks.js), handing the card still
 * standing to that ask (acp/bridge.js `#preToolAnswer`). Only the question waits so long: whatever is not the person's
 * to answer is answered within HOOK_ANSWER_MS, as every other hook is.
 */
export const HOOK_ASK_S = 86_400;
/**
 * How long the hooks after a call, as a turn would end and before a compaction wait, in seconds (k8): the person's own
 * hooks run there for the agent's calls and its turn's end, as the loop runs them for its own — each up to its own time,
 * 30 s unless it names another, a plugin's a minute — and the language server's word on a file just written. The door
 * answers within HOOK_ANSWER_MS all the same unless the turn holds the hook for them (`HookHold.holding`). Ten minutes:
 * a turn-end hook that runs the tests. A longer time changed in the session's settings opens a live session again once,
 * which writes no more of its prompt cache than an ordinary turn (the trait `hooks.resumeKeepsCache`, probed live).
 */
export const HOOK_WORK_S = 600;
/** The events whose hooks the person's own may run at (`HOOK_WORK_S`): Antigravity's before a model call is its after a call. */
const WORK_EVENTS = new Set(["PostToolUse", "PreInvocation", "Stop", "PreCompact"]);
/** How long an agent's hook for one event waits, in seconds, as its settings give it. @param {string} event */
export const hookTimeoutS = (event) => (event === "PreToolUse" ? HOOK_ASK_S : WORK_EVENTS.has(event) ? HOOK_WORK_S : HOOK_TIMEOUT_S);
/**
 * A pre-tool hook's answer that decides the call (Claude Code's `hookSpecificOutput`): `deny`, with the words its model
 * reads as the refused call's result (the trait `hooks.preToolDenyReachesModel`). `{}` decides nothing: Claude Code then
 * judges the call by the person's own settings, their deny rules standing, and asks where they ask. Filament gives no
 * `allow`, which would skip that ask (`hooks.preToolAllowSkipsAsk`) and may overrule the person's own rules.
 * @param {"deny"} decision @param {string} words
 */
export const preToolDecision = (decision, words) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: words } });
/**
 * A pre-tool hook's answer that runs the call as a hook of the person's rewrote it (`allow` with `updatedInput`, the
 * input as the agent's hook takes it), for an agent that runs a hook's rewrite and asks its own approval of what it
 * runs after (`Steer.rewrites`) — never Claude Code's, whose `allow` skips its ask.
 * @param {Record<string, unknown>} input
 */
export const preToolRewritten = (input) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: input } });
/**
 * The address of an agent's hook for one event: under its session's own MCP address (`mcpAddress`), so its token is the
 * hook's capability as it is the tools', and the door finds the session's turn by it.
 * @param {string} mcpUrl  the session's MCP address @param {string} event
 */
export const hookAddress = (mcpUrl, event) => `${mcpUrl}/hooks/${event}`;
/**
 * The id each card went out on, on its turn's run (`askPerson`), kept beside the card, never on it: what is said of the
 * card after (`askHanded`) goes under it. @type {WeakMap<AskForm, string>}
 */
const ASK_IDS = new WeakMap();

/** @typedef {(level: string, msg: string) => void} Log */
/**
 * Where Filament's own tools stand for a turn (HarnessV3-ACP AC4-2, AC4-5): the session it runs in (memory's chain, else
 * the session the request belongs to, where memory left it out or its prepare failed before it opened the turn) and
 * that session's turn as memory keeps it, whether it has the task graph, whether the turn is a graph task's sub-agent's,
 * which ends with its `report` (AC6-1), and whether its chat shows the agent's visuals (`visuals`, HarnessV4_Visuals_Plan E16) — `by` the
 * sub-agent whose run it is and which of its exchanges, which they are kept under — and makes its artifacts
 * (`artifacts`, HarnessV4_Artifacts_Plan E18), a version of which names the model the turn asked for (`model`).
 * `callOf`: the agent's own call a
 * call over MCP came in, on the turn's run; `callIsOwn`: whether a call over MCP came in the agent's own call or a
 * sub-agent's of its own, claiming none; `served`: a call Filament's server took for the turn, by its tool and its
 * arguments, which pair it with the call it came in where the agent names that one nowhere Filament reads. `hookAnswer`: what the turn answers one of its agent's hooks, by the event and
 * its payload (http/agent-hooks.js) — `{}`, carry on, where it has nothing to say; `signal`, the agent hung the hook up,
 * and `holding`, the turn holds the hook for the person's answer (`HookHold`). `askAnswer`: what the turn says of a call
 * its agent asks about where its session runs no hook of Filament's before its calls — a refusal in the loop's words and
 * why, or null, the switch's to judge —, its `sent` once the words reached the agent's model. `none`: a call of Filament's own (HarnessV4_Tasks C33), whose session is
 * offered none of Filament's tools, memory's among them. `mcp`: the chat's own MCP servers (`plugins.mcp`, as its
 * settings hold them) and `dirs`: the folders it adds for reading (`loop.addedFolders`, as they passed), which the
 * agent's session opens with (HarnessV4_Overnight_Plan OV-D15, OV-D23). `confined`: the turn is for a caller that
 * reaches its own project's sessions alone, and so are memory's tools. `leftOut`: Memory settings leave its chat out
 * (D4 of 11-01): its session is offered none of memory's tools. `memoryWorks`: memory works in its chat — on, and no
 * Memory setting leaves it out — its tools offered or not, where the agent's own memory goes off. `rowless`: memory keeps no row of the turn — it leaves
 * the turn out for a reason of its own, or its situate or prepare failed (stages/situate.js `turnMemState`) — so its own
 * agent's pictures are kept on the session `chain` names while it runs. `spaceOn`: the chat's project has a Space, made
 * and switched on, now (the owner's of 11-08, h3), whose coming or going opens the session again with its tool. `space`:
 * false where a sub-agent's card goes without the Space (SA2). `cardOff`: the loop's tools the card in force goes without
 * as it stands now (the chat's orchestrator's, a sub-agent's own), whose calls are refused as they come
 * (core/tools-off.js `CardOff`).
 * @typedef {{ chain: string | null, turn: string | null, graph: boolean, report?: boolean, confined?: boolean, leftOut?: boolean, memoryWorks?: boolean, rowless?: boolean, visuals?: boolean, artifacts?: boolean, spaceOn?: boolean, space?: false, model?: string, by?: { id: string, exchange: number, name?: string },
 *   callOf?: (name: string) => Promise<{ id: string, round: number } | null>, callIsOwn?: (name: string) => Promise<boolean | null>,
 *   served?: (name: string, input: unknown) => void, ownCall?: () => (name: string, input: any, refusal: string | null) => void,
 *   hookAnswer?:(event: string, payload: any, o?: HookHold) => Promise<object>, askAnswer?: (payload: any, o?: HookHold) => Promise<{ text: string, why: string, how?: "vetoed" | "refused" } | null>,
 *   none?: boolean, mcp?: readonly ChatServer[], dirs?: readonly string[],
 *   redact?: ((text: string) => string) | null, door?: string, cardOff?: () => import("../../core/tools-off.js").CardOff | null }} ToolsAt  `redact`: the chat's redaction as the turn read its settings
 *   at its start (k15), which Filament's answers fall back on where the settings cannot be read now. `door`: the chat's
 *   name at Filament's MCP door, which its servers are given under (http/mcp-connector.js): a server's question in the
 *   middle of a call reaches the chat's turn at work by it (`TurnBridge.askOn`)
 */
/**
 * What the hook door hands the turn answering a hook (http/agent-hooks.js): `signal`, aborted once the agent hangs the
 * hook up unanswered; `holding`, the turn holds the hook for the person's answer, which the door then waits for until
 * the event's own time less a margin — the ms it gives, by which the turn hands its question over; `sent`, whether the
 * turn's own answer was written to the agent — false for a hang-up, and for `{}` the door said in its place; `refused`,
 * told by the turn as it refuses the call a hook before it is about, and how (`HookRefusal`), for a bridge whose agent
 * starts no card for a call its hook refused (Codex's).
 * @typedef {{ signal?: AbortSignal | null, holding?: (() => number) | null, sent?: Promise<boolean> | null, refused?: ((r: HookRefusal) => void) | null }} HookHold
 */
/**
 * How the turn refused a call before it ran, as the loop ends that call's card (loop.js): `vetoed` by the person's
 * objection, else `refused` — by one of their pre-tool hooks (`hook`, its label), or by a rule of the loop's (`why`).
 * `said`: the words its model reads in the call's place. `input`: the call as the person's hooks left it, where one
 * rewrote it before it was refused (`Steer.rewrites`), whose cards are drawn from it.
 * @typedef {{ how: "vetoed" | "refused", why: string, hook?: string, said: string, input?: Record<string, any> }} HookRefusal
 */
/**
 * One of the chat's own MCP servers (`plugins.mcp`), as a turn hands it on: at Filament's MCP door, an address under its
 * own name (http/mcp-connector.js `DoorGiven`, s6 g-gateway) — or, with no door, as the chat lists it, over stdio or
 * HTTP (`type` "sse" for the older transport). `load` is Filament's own loop's (E49), which no agent is given; `note`,
 * what of it the place uses, is said in the agent's standing context; the person's clocks (`toolTimeoutSec`,
 * `startupTimeoutSec`) go to an agent that keeps clocks of its own; `edits`: the door's count of the person's edits that
 * changed its tools, which reopens the agent's session (chat-servers.js `chatKeyOf`); `own`: the agent's own server (its
 * upstream's `mcpServers`), given at the door with the chat's (s6 g-agy).
 * @typedef {{ name: string, command?: string, args?: string[], env?: Record<string, string>, cwd?: string, url?: string, type?: "http" | "sse", headers?: Record<string, string>,
 *   account?: string, toolTimeoutSec?: number, startupTimeoutSec?: number, edits?: number, load?: string, note?: string, own?: boolean }} ChatServer
 */
/** @typedef {import("./asks.js").AskForm} AskForm @typedef {import("./asks.js").AskAnswer} AskAnswer */
/**
 * How the harness's own turn asks the person (HarnessV3-ACP AC2-4): the run holds the question, by its id, until the
 * page answers it. Null when the wait ends unanswered: a stop, a hang-up, or the signal (the agent's own end of it).
 * @typedef {(form: AskForm, id: string, signal: AbortSignal | null) => Promise<AskAnswer | null>} Asker
 */
/**
 * How a harness chat's turn makes its seed fit when the agent refuses it for its size (HarnessV3-FailurePoints D9):
 * Filament compacts its copy of the chat and composes the turn again — the request a new session is seeded from, with
 * the composer's report of it for the record (`composition`) — or says why it made no room. `said`: what the
 * agent's refusal said of its context in numbers (`overflowSaid`), which the compaction aims under (HarnessV4_Tasks
 * B5). A turn whose message asks before room is made names `"ask"` in its place (HarnessV4_Tasks C26): nothing is
 * compacted, and the refusal is the turn's failure, which the page answers with the ways to make room.
 * @typedef {(said: ReturnType<typeof overflowSaid>) => Promise<{ body: any, headers: Record<string, string>, composition?: any } | { error: string, stop?: boolean }>} Reseed
 */
/**
 * What a harness chat says of its agent's session where the agent keeps the tool definitions it first read and some
 * moved since (core/tools-read.js; `moved` null where the session kept no record of them): a fresh session from the
 * request's copy (`fresh`), or from the request it composed again (`body`: the copy's head, which only that session held,
 * written out by it first, through `write`: the session's summary as its turn holds it), or the session goes on as it
 * is, and why (`goOn`; `chosen`: the person's word, which takes the tools as they stand; `tried`: that summary was
 * tried and not written). `went`: how the session went on past this same change under the compaction the chat stands on,
 * where it did — a summary tried for it is not tried again.
 * @typedef {(o: { moved: import("../../core/tools-read.js").ToolsMoved | null, write: (instruction: string, signal: AbortSignal | null) => Promise<import("../../core/ports.js").AgentSummary>, went: { why: string, tried: boolean } | null }) => Promise<{ fresh: true } | { body: any, headers: Record<string, string>, composition?: any } | { goOn: string, chosen?: boolean, tried?: boolean }>} ToolsStale
 */
/**
 * The agent's own commands among the person's words sent while it works (`/compact`), by its session's word (the
 * `session` event's `ownCommands`). `holds` names the command the words are, which waits for the turn's end; null for
 * words. `unsure`: words shaped like a command, sent before the agent said its commands, can't be told yet — the
 * promise of its word; null once it has, or for other words (HarnessV3-FailurePoints, the early-command race).
 * @typedef {{ holds: (text: string) => string | null, unsure: (text: string) => Promise<void> | null }} AgentCommands
 */
/**
 * How a bridge hands the person's words to its agent's turn (the `session` event's `steer`): queued at the agent, which
 * takes them at its next step or after its turn's answer (`queued`, HarnessV3-FailurePoints §7.2), into the running turn
 * (`live`, HarnessV3-ACP AC3-1), at its next step (`next`, AC-D6), or not at all while its prompt runs (`none`: an ACP
 * agent with no way in, whose `send` takes nothing — the person's words go as the next message, Filament's own at the
 * tail of its next tool answer, checkpoint.js "tool-answer"). `send` is true once the agent took them — `"after"`
 * when it took them after its turn's answer — `words` the person's own where the agent hears them wrapped (a
 * sub-agent's), `images` the pictures they carry. `interrupt`, where the agent can be: the words interrupt it instead
 * (FP-D8). `images`: the agent takes pictures with the words (HarnessV4_Tasks C22); where it doesn't, none are sent.
 * `by`: whose the words are — the person's, or Filament's own or relayed — which a turn cancelled at its next step says
 * ahead of them (acp/next-step.js; the nudge map of 11-10). `vetoes`: the person's objection reaches the agent — its
 * hook before a call, which its session was given, refuses the calls its model proposed with their words, as the loop's
 * veto does (k2, MT-19: app/acp-turn.js `preToolOwn`). `hooks`: its session was given Filament's hook after each call
 * and as its turn would end, which its turn answers: Filament's own words go with those (k3, checkpoint.js "hook"),
 * and the person's alone go the way above. `prompts`: the words go in as a prompt of their own that takes the running
 * one over (Antigravity's, acp/bridge.js `overtake`), which its model reads as the person's whoever's they are:
 * Filament's own words go with its hooks where its session holds Filament's (`hooks`), else at the tail of its next
 * tool answer (checkpoint.js "tool-answer"), and the person's alone the way above. `fork`: a fork of the running session weighs the person's note while the
 * agent works on (the forked steer, k16: `SteerFork`), where its agent forks a session, its session reads with the
 * agent's own tools, and Filament's hooks before a call and as its turn would end reach it — the one keeps the fork to
 * reading, the other holds the turn for its verdict. `hookMost`: with `hooks`, the most of Filament's words one answer
 * of each carries whole (`HookMost`). `atStop`: with `hooks`, a live steer sent while its hook as its turn would end
 * runs reaches its model within that turn, as the person's words, once the hook lets the turn end (Codex 0.163, the
 * parity probe's `lateSteer`): what the person said as its last reply went out goes in by `send` there, as a queued
 * steer's does (TE-02: app/acp-turn.js `stopSaid`); Antigravity 1.5.15's too, where its prompt that takes the turn over
 * waits for that hook (the probe's `hooks.lateAtStop`). `beforeModel`: with `hooks`, what goes with its hook after a
 * call goes with its hook before its next model call (Antigravity's PreInvocation), which comes once the calls ended
 * and names none of them: what runs after a call runs at its end, the call named by what ACP says of it.
 * `endsUnhooked`: with `hooks`, it may end its turn without its hook as its turn would end — Antigravity 1.5.15, where a
 * refusal at its own ask ends it (the probe's `hooks.stopAfterAskRefused`) —, so what that hook would have carried goes
 * with the prompt its end sends where none came; an agent without it runs that hook at every end. `hookAfterEnd`: with
 * `hooks`, its stream says a call ended before its hook after that call runs (Codex 0.163, the trait
 * `hooks.postToolItems`), which it runs after each call its hook before named but its own apply_patch that failed
 * (codex-rs tools/registry.rs): the call's step ends with that hook, which a cancel at the call's end would leave to
 * land on its next prompt (app/acp-turn.js `hooksDue`). `shellPatches`: with
 * `hooks`, a patch its model runs through its shell (`apply_patch <<'EOF'`) the agent applies itself, its hooks seeing
 * the command alone (Codex 0.163: codex-rs apply-patch invocation.rs): the person's hooks see that command's patch as
 * its files' calls too (core/codex-items.js `shellPatch`). `rewrites`: with `hooks`, a hook before a call may hand the
 * call back rewritten (`preToolRewritten`), which the agent runs as given, asking its own approval of it after, and its
 * hook after it names (Codex 0.163: the probe's `hooks.preToolRewriteRuns`, `hooks.preToolRewriteApproval`,
 * `hooks.postToolSeesRewrite`): a person's hook that rewrites a call runs it rewritten, as the loop does.
 * `again`: what of the standing context that steers the agent (its role, the chat's mode) its own compaction took, said
 * again with what comes back right after it (context.js `steeringAgain`; app/acp-turn.js `backNow`); `mark` once it went.
 * `heard`: where the turn answers the agent's hooks, Filament's words its model read from one of them, as the turn
 * keeps them (app/agent-run.js `hooked`): the session's from then on, as the words `send` took are — the next prompt
 * counts the history's turns of them as seen (acp/prompt.js `tookWithin`), so the next message never hands the turn
 * back as one the session missed (a later prompt of the turn counts the turn's own whole: `ownTurnsSeen`).
 * `follows`: how the agent follows a change of the chat's model or effort inside its running turn (app/acp-turn.js
 * `moveIfAsked`, the owner's of 12-05): `prompt`, its bridge sends a model and an effort with each prompt in the same
 * session (Codex's `turn/start`), so the prompt running is cancelled at a quiet step and the turn goes on with its next;
 * `step`, its bridge follows the change at the agent's next step itself, within the prompt's run (the run's `follow`,
 * `FollowHook`: acp/room-step.js); none, the agent's next turn takes it. `release`: the turn lets go of its prompts out
 * at the agent, which only the agent's own background commands hold past its answer, as ended, the session holding them
 * open behind it (Antigravity's: a later prompt takes such a one over, and a cancel would end the command; acp/bridge.js
 * `#letGoOf`); `why` goes on the record, false where none was out.
 * @typedef {import("../../core/media.js").SteerImage} SteerImage
 * @typedef {{ at: "live" | "next" | "queued" | "none", send: (text: string, words?: string, images?: SteerImage[], by?: "person" | "filament", frames?: string[], framesSent?: () => void) => Promise<boolean | "after">, interrupt?: (text: string, words?: string, images?: SteerImage[], by?: "person" | "filament") => Promise<boolean>, images?: boolean, vetoes?: true, hooks?: true, hookMost?: HookMost, atStop?: true, beforeModel?: true, endsUnhooked?: true, hookAfterEnd?: true, shellPatches?: true, rewrites?: true, prompts?: true, fork?: SteerFork, heard?: (text: string) => void, again?: () => { text: string, mark: () => void } | null, follows?: "prompt" | "step", accepts?: (modelId: string, effort: string | null) => boolean | string, release?: (why: string) => boolean }} Steer
 */
/** An accepted notice's pictures still due with its wake. Keep image bytes off the request record. */
export const WAKE_IMAGES = Symbol("wakeImages");
/**
 * A request on a temporary fork, valid only while the same conversation is current. Kept between turns without the turn or its mailbox.
 * @typedef {(text: string, images: SteerImage[], signal: AbortSignal, current: () => boolean) => Promise<{ model: string, effort: string | null, text: string, usage: { input: number, cacheRead: number, cacheWrite: number, output: number } | null }>} SideFork
 */
/**
 * A change of the chat's model or effort that a bridge follows at its agent's next step, inside the running turn (the
 * steer's `follows` "step"), as the turn hands it (app/acp-turn.js `followHook`): `asked`, at each step, the change
 * waiting, as the agent's next prompt would send it (its model id and effort) under the id the chat's switch gave it,
 * null where none waits; `took`, once the session runs on the one last asked, which is then what the turn runs on:
 * Filament's word of it to the agent, null where the switch holds it no more; `cannot`, where the session cannot take
 * it, why, said to the person (the agent's next turn runs on it); `waits`, whether one may wait, weighing nothing:
 * false where `asked` would hand none, so a step reads nothing of the turn for a switch where none waits (the review of
 * 12-06). A hook without it is asked at every step.
 * @typedef {{ id: number, modelId: string, effort: string | null }} FollowAsk
 * @typedef {{ sent: { text: string, by: "person" | "filament" }[], images: import("../../core/media.js").SteerImage[], heard: () => void }} FollowNotes
 * @typedef {{ asked: () => FollowAsk | null, took: (id: number) => string | null, notes?: (id: number, pictures: boolean) => FollowNotes | null, cannot: (id: number, why: string) => void, waits?: () => boolean }} FollowHook
 */
/**
 * The most bytes of Filament's words (UTF-8) one answer of the agent's hook after a call, and of the one as its turn
 * would end, carries whole — null where its agent takes any — (t-hook-cap): past its room an agent keeps part of a
 * hook's words in its model's context and the whole in a file of its own, which a chat's fence may keep it from
 * reading. The rest goes with its next hook (app/acp-turn.js `fitHook`, agent/tool-tail.js `cutWords`).
 * @typedef {{ PostToolUse: number | null, Stop: number | null }} HookMost
 */
/**
 * A fork of a running session, to weigh the person's note beside its turn (k16). `can`: whether one may start now —
 * true, or why not in words. `weigh`: forks the session as it stands and asks the fork `prompt`; → the fork's final
 * words and what it spent. A stop (`signal`) cancels it, and the fork is let go of whatever ends it.
 * @typedef {{ can: () => true | string, weigh: (prompt: string, signal: AbortSignal) => Promise<{ text: string, usage: { input: number, cacheRead: number, cacheWrite: number, output: number } | null }> }} SteerFork
 */
/**
 * What an agent asks to do, as one of the loop's calls (HarnessV3-ACP AC3-2): the loop's tool name and its input.
 * `reads`: an MCP tool's call its agent says only reads (its request's kind `read`) — the gate judges it as the loop
 * judges a tool its server vouches for as read-only (readOnlyHint, the loop's `mcpReadOnly`). `called`: a dashboard's
 * press of a connection's tool, the name a Space calls that tool by (space-dashboard.js `pressStandIn`), which a rule
 * or a routine's acts may name it by. `shell`: the shell a command of the `bash` hand's runs in where it is not that
 * hand's own — Grok Build's (acp/grok-shell.js): Git Bash, cmd.exe, or `any` where it may be any of them or a
 * PowerShell —, which every guard reads its words as (tools/shell.js `callShell`); Filament's own word, from how it
 * started the agent, never the call's input, which an agent or a model writes.
 * @typedef {{ name: string, input: any, reads?: boolean, called?: string, shell?: "git-bash" | "cmd" | "any" }} LoopCall
 */
/**
 * The session's switch's verdict on a request (AC3-2): run, refuse (`why`: what refused it, as the call's card says
 * it), or ask — the loop's permission card's words: the tool, its question, a command whole and why it asks apart from
 * it, each file it changes as its diff and how many more past those (HarnessV3-ACP, AC3's drive D5), the project's
 * always-allow waiting for the call's shape — or, where the project offers none, what "Always allow in this chat"
 * would keep of the command (`keeps`, d-allow). `mode`: the mode it was judged under; `how`: the verdict in words for the
 * record; `notes`: more for the record (the switch moved, a rule reached part of a command); `offers`: the
 * always-allows a yes brought to its threshold; `review`: a review rule asks, with a second look first and no
 * always-allow (HarnessV4_Space_Plan SG-D13), as `describeRule` says it; `always`: the agent offers only to always
 * allow it, so what would run asks, and its card says the grant stays with the agent. `text`: a refusal in the words
 * Filament's own loop gives its model for it ("Not run: …"), where the loop says one. `told`: the turn tells its agent
 * a refusal's words itself, by a note of Filament's (a worker's fence, `onStray`), so nothing
 * else need carry them. `outside`: a yes to writes the gate asked about as outside the chat's folder, which lets each
 * past the fence (A2b).
 * @typedef {{ verdict: "run" | "refuse" | "ask", mode: string, how: string, notes: string[], why?: string, text?: string, told?: true, tool?: string, outside?: true,
 *   question?: string, command?: string, reason?: string, changes?: import("../../core/types.js").FileChange[],
 *   changesLeft?: number, offer?: { itemId: number, tool: string, shape: string }, review?: string, always?: true,
 *   keeps?: { hand: "bash" | "powershell", folder: string, commands: string[] },
 *   offers?: { tool: string, shape: string, text: string, count: number, itemId: number }[] }} Judgement
 */
/**
 * How the harness's own turn judges what its agent asks to do (AC3-2, AC-D13): `judge` the calls under the session's
 * rules and its switch as they stand, `allowed` the person's yes to them — judged again, and counted towards the
 * project's always-allow; `mode` the switch's mode now, for an agent whose sandbox follows it as a turn
 * starts (Codex). `root`: the agent's folder, where a command is read for whether it only reads. `look`: a review
 * rule's second look starts on the request that asks (HarnessV4_Space_Plan S3b); `unlook` stops it once answered.
 * `rulesAsk`: the ask or review rule that speaks for the calls, whatever the mode (a command on another machine).
 * `judge`'s `always`: the agent offers only to always allow the calls; `allowed`'s: the person's yes to such a card,
 * which counts towards no always-allow of the project's; `judge`'s `peek`: a look that says nothing, which leaves a move
 * of the switch for the next verdict's notes. `onlyReads`: whether each of the calls is one the gate runs
 * in every mode as only reading — a command read so, an MCP tool its agent says reads —, whatever the rules say of it.
 * @typedef {{ judge: (calls: LoopCall[], root: string, o?: { always?: boolean, peek?: boolean }) => Judgement,
 *   allowed: (calls: LoopCall[], root: string, o?: { always?: boolean }) => Judgement, mode: () => string,
 *   rulesAsk?: (calls: LoopCall[], root: string) => string | null, onlyReads?: (calls: LoopCall[], root: string) => boolean,
 *   look?: (about: import("../../core/second-look.js").LookAbout) => import("../../core/second-look.js").LookRef,
 *   unlook?: (look: import("../../core/second-look.js").LookRef | null) => void }} Permits
 */
/**
 * Something the agent waits on from the client: a tool call the reply hands out, settled by the client's next request.
 * @typedef {{ id: string, kind: string, name: string, input: any, parse: ((text: string, isError: boolean) => any) | null,
 *   createdAt: number, settled: boolean, handedOut: boolean, handedAt?: number, promise: Promise<any>,
 *   resolve: (v: any) => void, reject: (e: any) => void }} ClientAction
 */

export class LiveTurn {
  /**
   * @param {{ convKey?: string, upstreamId?: string, clientTools?: ClientToolset | null, bridge?: string,
   *   onEvent?: ((ev: any) => Promise<void> | void) | null, log?: Log, clientWaitMs?: number, asker?: Asker | null,
   *   permits?: Permits | null, toolsAt?: ToolsAt | null, asks?: { n: number } | null, carriesOn?: boolean, sessionPurpose?: "chat" | "worker" | "job" }} [o]
   */
  constructor({
    convKey,
    upstreamId,
    clientTools = null,
    bridge = "prompts",
    onEvent = null,
    log = () => {},
    clientWaitMs = 3600_000,
    asker = null,
    permits = null,
    toolsAt = null,
    asks = null,
    carriesOn = true,
    sessionPurpose = "chat",
  } = {}) {
    this.id = randomBytes(4).toString("hex");
    this.convKey = convKey;
    this.upstreamId = upstreamId;
    this.clientTools = clientTools || new ClientToolset();
    this.bridge = bridge;
    /** How the person is asked on the page: the harness's own turn's, else none. */
    this.asker = asker;
    /** How what the agent asks to do is judged: by the harness session's switch, else by the upstream's policy. */
    this.permits = permits;
    /** Where Filament's own tools stand while the turn runs (HarnessV3-ACP AC4-2, AC4-5). */
    this.toolsAt = toolsAt;
    /** The plan the agent proposed was sent back to it (HarnessV3-ACP AC3-3): its agent ends the turn, which isn't a cancel. */
    this.planBack = false;
    /**
     * How the last call kept from running at its ask was kept — the person's no, a refusal, a question nobody answered —
     * for an agent that ends its turn there as ACP's `cancelled` (`refusalCancels`), which then isn't a cancel either.
     * @type {"declined" | "refused" | "stopped" | null}
     */
    this.keptLast = null;
    /**
     * Calls kept from running at the agent's ask — Filament's refusals, the person's no with their words — whose words
     * its model has not read — where its own program ends its turn at such a call (`refusalEndsTurn`), or no hook of
     * Filament's before the call said them (acp/bridge.js `#ruledAtHook`): what each was, and Filament's words for it,
     * which carry the turn on (refusal-words.js `refusedPrompt`), and `heard`, told whether they reached its model so (an
     * objection is read on the run only then). @type {{ what: string, text: string, heard?: (ok: boolean) => void }[]}
     */
    this.untold = [];
    /**
     * Whether `untold` carries the turn on: a call of Filament's own (a summary's) answers in its words alone, and has no
     * task to go on with past a call it was kept from.
     */
    this.carriesOn = carriesOn;
    this.sessionPurpose = sessionPurpose;
    /** The mode the agent goes back to when a yes to its plan moves it on to another: the turn's asking mode. @type {string | null} */
    this.planMode = null;
    /**
     * The agent's questions so far, which number them: its run's count, which every prompt of the run carries on — a
     * run that prompts its agent again would otherwise ask its next question under an id one of its asks ended with
     * (the owner's of 11-10: the chat listed no ask, and its turn waited for a yes nobody could give) — else its own.
     * @type {{ n: number }}
     */
    this.asks = asks || { n: 0 };
    this.log = log;
    this.clientWaitMs = clientWaitMs;
    this.sink = onEvent;
    /** Events that came while no reply was attached. @type {any[]} */
    this.buffer = [];
    /** @type {Map<string, ClientAction>} */
    this.actions = new Map();
    /** @type {((v?: any) => void)[]} */
    this.waiters = [];
    /** @type {Set<string>} */
    this.knownActionIds = new Set();
    this.done = false;
    /** @type {any} */
    this.out = null;
    /** @type {any} */
    this.error = null;
    /** @type {Promise<any> | null} */
    this.promise = null;
    /** The agent's session (or thread, or SDK agent) this turn runs in. @type {string | null} */
    this.sessionId = null;
    /** @type {any} */
    this.conv = null;
    // Whether the agent sends its raw messages beside its updates (Claude's adapter, asked when the session opened): a
    // reply that continues this turn draws its calls as the first one did (HarnessV3-ACP AC1-1).
    this.rawMessages = false;
    /**
     * The agent process the turn runs on, from the moment it chose the process (before its handshake and its session
     * open) to its end.
     * @type {any}
     */
    this.proc = null;
    /**
     * The session its process was chosen for, where its agent's sessions in one process share what each holds (the ACP
     * bridge's `getProcess`): null for a new one; undefined where none was chosen so.
     * @type {string | null | undefined}
     */
    this.procFor = undefined;
    /** @type {ClientAction | null} */
    this.planAction = null;
    /** @type {string | null} */
    this.lastPlanJson = null;
    /** @type {{ call: any, json: string } | null} */
    this.planQueued = null;
    /** Set by the bridge: how to stop the agent's turn. @type {(() => Promise<void> | void) | null} */
    this.cancel = null;
    /** Aborted as the turn ends: a call of Filament's own the agent made in it stops with it (the browser's). */
    this.over = new AbortController();
    /** A fault of Filament's own in answering its agent's hooks was said on its record, which says one once (http/agent-hooks.js). */
    this.hookFaulted = false;
    /** Its agent went unanswered as a hook of its came, read up to (acp/bridge.js `#readUp`): said once, and not waited for again. */
    this.readUpMissed = false;
    /**
     * Whether its agent's hooks before a model call and as its turn would end are the newest prompt's way in for
     * Filament's words, as its steer takes them (acp/bridge.js `#agyTurnHook`: Antigravity's, given Filament's hooks
     * folder): a folder left from an earlier turn answers nothing where this one's prompt went without it.
     */
    this.turnHooks = false;
    this.startedAt = Date.now();
    /** @type {number | null} */
    this.detachedAt = null;
    /** @type {number | null} */
    this.endedAt = null;
    this.handedOut = 0;
    /** How long sibling actions are gathered into one reply (tests shorten it). @type {number | undefined} */
    this.batchMs = undefined;
    /** What the turn actually got, once the bridge knows (see describe()). @type {string | undefined} */
    this.bridgeEffective = undefined;
    this.emit = this.emit.bind(this);
  }
  /**
   * Check the mapping when this turn reaches the front of the queue. A worker can only reopen its own session.
   * @param {{conversationId?: string | null, resumeSessionId?: string | null}} opts
   * @param {{sessionPurpose?: string, upstreamId?: string} | null | undefined} kept
   */
  checkSession(opts, kept) {
    if (this.sessionPurpose !== "chat" && (!opts.conversationId || opts.resumeSessionId))
      throw new Error("Only a chat can select an agent session by id or start without a conversation id");
    if (kept?.upstreamId && kept.upstreamId !== this.upstreamId) throw new Error("This session belongs to a different account");
    if (kept && (this.sessionPurpose === "job" || (kept.sessionPurpose && kept.sessionPurpose !== this.sessionPurpose)))
      throw new Error("This session was opened for a different purpose");
  }
  /** @param {any} upstream @param {boolean} supported */
  requireTemporary(upstream, supported) {
    if (this.sessionPurpose === "job" && !supported)
      throw Object.assign(new Error(`Filament cannot confirm a temporary session on ${agentTitle(upstream)}. Choose a provider model, Codex or Claude Code for this call. No prompt was sent.`), { code: "TEMPORARY_SESSION_UNAVAILABLE" });
  }
  /**
   * One event to the request reading the turn, or into the buffer while none does. A reader that answers with a promise
   * (the turn's start, which notes where the working tree stood) is waited for by a bridge that awaits the emit.
   * @param {any} ev @returns {Promise<void> | void}
   */
  emit(ev) {
    if (this.sink) return this.#deliver(this.sink, ev);
    // `own: true` — this is Filament's voice, not the agent's. The server counts agent-authored text separately so it
    // can tell "the agent answered" from "Filament wrote something"; a dropped-output notice must not be mistaken for
    // an answer.
    if (this.buffer.length >= 5000)
      this.buffer.splice(0, 1000, {
        type: "text",
        own: true,
        text: "\n_filament: part of the agent's output while the client was busy could not be kept._\n",
      });
    this.buffer.push(ev);
  }
  /** @param {(ev: any) => Promise<void> | void} sink @param {any} ev @returns {Promise<void> | void} */
  #deliver(sink, ev) {
    try {
      const r = sink(ev);
      if (r && typeof r.then === "function") return r.catch((/** @type {any} */ e) => this.log("warn", `[bridge] client sink failed: ${e.message}`));
    } catch (/** @type {any} */ e) {
      this.log("warn", `[bridge] client sink failed: ${e.message}`);
    }
  }
  /**
   * How a question says what came of it (`askPerson`, `judged`): as the turn's own events while it runs; once it ended
   * while the question waited, to the request that read the turn as it was put. The turn's end lets go of that request
   * (`finish`), and the buffer the words would fill instead is the chat's next request's, which took such an end for
   * one of its own (the review of the crashes' fix, 11-15). The request is held only while the question waits.
   * @returns {(ev: any) => Promise<void> | void}
   */
  sayer() {
    const asked = this.sink;
    return (ev) => (this.done && !this.sink && asked ? this.#deliver(asked, ev) : this.emit(ev));
  }
  /** @param {(ev: any) => Promise<void> | void} sink */
  attach(sink) {
    this.sink = sink;
    this.detachedAt = null;
    const b = this.buffer;
    this.buffer = [];
    for (const ev of b) this.emit(ev);
  }
  detach() {
    this.sink = null;
    this.detachedAt = Date.now();
  }
  get waiting() {
    return [...this.actions.values()].filter((a) => !a.settled);
  }
  nextUnhanded() {
    for (const a of this.actions.values()) if (!a.handedOut && !a.settled) return a;
    return null;
  }
  unhandedAll() {
    return [...this.actions.values()].filter((a) => !a.handedOut && !a.settled);
  }
  /** @param {ClientAction} action */
  request(action) {
    this.actions.set(action.id, action);
    this.knownActionIds.add(action.id);
    this.wake();
    return action.promise;
  }
  // A plan as the client's task list; one at a time, never the same plan twice in a row.
  /** @param {{ name: string, input: any }} call @param {string} json */
  sendPlan(call, json) {
    /** @type {ClientAction} */
    const action = /** @type {any} */ ({
      id: newActionId(),
      kind: "plan",
      name: call.name,
      input: call.input,
      parse: null,
      createdAt: Date.now(),
      settled: false,
      handedOut: false,
    });
    action.promise = new Promise((res, rej) => {
      action.resolve = res;
      action.reject = rej;
    });
    action.promise.catch(() => {});
    action.promise
      .finally(() => {
        if (this.planQueued && this.planQueued.json !== this.lastPlanJson) {
          const q = this.planQueued;
          this.planQueued = null;
          this.sendPlan(q.call, q.json);
        } else this.planQueued = null;
      })
      .catch(() => {});
    this.planAction = action;
    this.lastPlanJson = json;
    this.request(action);
    return action;
  }
  // Plan entries from the agent -> the client's task list when it has one (returns true), else nothing.
  /** @param {any[]} entries @returns {boolean} */
  bridgePlan(entries) {
    if (this.bridge === "off" || !entries.length) return false;
    const call = this.clientTools.buildTodo(entries);
    if (!call) return false;
    const json = JSON.stringify(call.input);
    const pa = this.planAction;
    if (json === this.lastPlanJson && !(pa && !pa.handedOut && !pa.settled)) {
      /* same plan again: nothing new for the client */
    } else if (pa && !pa.handedOut && !pa.settled) {
      pa.input = call.input;
      this.lastPlanJson = json;
    } else if (pa && pa.handedOut && !pa.settled) this.planQueued = { call, json };
    else this.sendPlan(call, json);
    return true;
  }
  wake() {
    const w = this.waiters;
    this.waiters = [];
    for (const r of w) r();
  }
  /** @param {string} id @param {any} value */
  settle(id, value) {
    const a = this.actions.get(id);
    if (!a || a.settled) return false;
    a.settled = true;
    this.actions.delete(id);
    a.resolve(value);
    return true;
  }
  /** @param {string} id @param {any} err */
  fail(id, err) {
    const a = this.actions.get(id);
    if (!a || a.settled) return false;
    a.settled = true;
    this.actions.delete(id);
    a.reject(err);
    return true;
  }
  /** @param {string} reason */
  abandon(reason, code = "CLIENT_ABANDONED") {
    let n = 0;
    for (const a of this.waiting) {
      this.fail(a.id, Object.assign(new Error(reason), { code }));
      n++;
    }
    return n;
  }
  // The turn is over. Actions the agent was waiting on are moot; a pending plan (fire-and-forget) still goes to the client.
  /** @param {any} out @param {any} err */
  finish(out, err) {
    this.done = true;
    // An ended turn stays its session's for its undelivered output (`takeSession`), and what it held of the request
    // that ran it — its bridge's stop, the page's asker, the switch's judge, the request's sink, each with all the turn
    // was sent, its chat whole — stayed alive with it (the crashes of 11-14). None of them has work left: nothing is left
    // to stop (its bridge let go of the request's abort before this; a hang-up or an interrupt asks for it only with
    // `?.`), nobody is asked and nothing judged on an ended turn (`askPerson`, `judged`'s callers), and what it says
    // after this waits in its buffer for the chat's next request, as a detached turn's does.
    this.cancel = null;
    this.asker = null;
    this.permits = null;
    this.sink = null;
    // What its chat's calls between turns read of it stays (the chat, the sub-agent, the folders: acp/bridge.js
    // `#mcpAt`); which call of its own a call came in is asked of a running turn alone (http/mcp.js), and so is what a
    // hook of its agent's is answered (http/agent-hooks.js).
    if (this.toolsAt) {
      const { callOf, callIsOwn, served, hookAnswer, ...kept } = this.toolsAt;
      this.toolsAt = kept;
    }
    // An error holds the functions on the stack it was made on until its stack is read, and the turn keeps both: its
    // signal's reason, made here under the request's own functions, and its failure. Read now, each is words alone.
    const ended = new Error("the agent's turn ended");
    void ended.stack;
    for (let e = err, n = 0; e instanceof Error && n < 8; e = e.cause, n++) void e.stack;
    this.over.abort(ended);
    this.out = out;
    this.error = err || null;
    this.endedAt = Date.now();
    for (const a of this.waiting)
      if (a.kind !== "plan" || a.handedOut)
        this.fail(a.id, Object.assign(new Error("the agent's turn ended"), { code: "CLIENT_ABANDONED" }));
    this.wake();
  }
  // `bridge` is what was configured; `bridgeEffective` is what the turn actually got (set by the bridge once it knows
  // whether the agent can switch its built-in tools off and whether the client declared any). Null until then.
  describe() {
    return {
      id: this.id,
      sessionId: this.sessionId,
      upstreamId: this.upstreamId,
      bridge: this.bridge,
      bridgeEffective: this.bridgeEffective ?? null,
      clientTools: this.clientTools.summary(),
      waiting: this.waiting.map((a) => ({
        id: a.id,
        kind: a.kind,
        tool: a.name,
        handedOut: a.handedOut,
        ageMs: Date.now() - a.createdAt,
      })),
      buffered: this.buffer.length,
      attached: !!this.sink,
      done: this.done,
      startedAt: this.startedAt,
      detachedAt: this.detachedAt,
    };
  }
}

// Permission policy -> pick an option from the agent's request_permission offer, by its kind (ACP's allow_once,
// allow_always, reject_once, reject_always): an option's name is the agent's words for it, and says nothing Filament
// goes by ("Don't allow" is no yes).
/** @param {string} policy @param {any} params */
export function choosePermission(policy, params) {
  /** @type {any[]} */
  const opts = params?.options || [];
  /** @param {string} k */
  const byKind = (k) => opts.find((o) => String(o?.kind || "").toLowerCase() === k);
  // The agent's allow-once wherever it offers one: an "always" stays in the agent, so its later calls of the kind never
  // reach Filament, and a policy changed since (ask, read-only) goes unheard for them. Allow-all alone takes the
  // "always", where it is the one yes the agent offers.
  const once = byKind("allow_once");
  const allow = once || byKind("allow_always");
  const reject = byKind("reject_once") || byKind("reject_always");
  const kind = (params?.toolCall?.kind || "").toLowerCase();
  const isRead = ["read", "search", "fetch", "think"].includes(kind);
  // Fail closed: when the option the policy wants is not offered, cancel rather than pick the opposite; a word that is
  // none of the policies refuses, as `reject` does.
  let pick = null;
  if (policy === "allow-all") pick = allow;
  else if (policy === "read-only") pick = isRead ? once : reject;
  else if (policy === "allow-once") pick = once;
  else pick = reject; // reject, and a word that is no policy
  return pick
    ? { outcome: { outcome: "selected", optionId: pick.optionId } }
    : { outcome: { outcome: "cancelled" } };
}

/** The longest title `describeToolCall` keeps, in characters. */
const TITLE_KEPT = 200;

/**
 * Grok Build's own tools by its name for them, each the call of the loop's it is judged as (`loopCalls`): 1.0.96's,
 * and 2.0's own steps besides (probed offline on 2.0.15) — its goal, set and marked, its script (Execute: each call it
 * makes of the host is hooked and judged as a call of its own), its list of its MCP servers' resources, and its ways out
 * of plan mode (SwitchMode to its agent mode, and CreatePlan, each of which asks the client as 1.0.96's exit_plan_mode
 * does: the person answers the plan, asks.js `fromGrokPlan`).
 */
const GROK_OWN_CALLS = new Map([
  ["list_dir", "glob"],
  ["web_search", "web_search"],
  ["spawn_subagent", "agent"],
  ["get_command_or_subagent_output", "bash_output"],
  ["kill_command_or_subagent", "bash_kill"],
  ["todo_write", "plan"],
  ["ask_user_question", "ask"],
  ["enter_plan_mode", "plan"],
  ["exit_plan_mode", "plan"],
  ["SwitchMode", "plan"],
  ["CreatePlan", "plan"],
  ["search_tool", "plan"],
  ["scheduler_list", "plan"],
  ["CreateGoal", "plan"],
  ["UpdateGoal", "plan"],
  ["Execute", "plan"],
  ["ListMcpResources", "plan"],
]);

/**
 * What an agent asks to do, as the loop's calls the session's switch judges (HarnessV3-ACP AC3-2): a command is `bash`
 * (Claude's PowerShell `powershell`, as are Antigravity's commands on Windows, and Grok Build's by the shell it runs them
 * in, `shell`); a change — an edit, a deletion, a move — is `edit` of each file it names
 * (Claude's Write `write`), with what the request shows of it (ACP's `diff`: a text written whole where it replaces
 * nothing, else each text it replaces and its replacement; a deletion as one), for the card to show it as a diff
 * (HarnessV3-ACP, AC3's drive D5); a fetch is `web_fetch` (the host Claude's sandbox asks to reach among them, as
 * Codex's), a web search `web_search`; a read is `read`, a search `grep` (Claude's Glob `glob`), with the folder it
 * searches where it names one, as the loop's own hands take it; Claude's sub-agent is
 * `agent` and its other inner steps `plan` — entering its plan mode among them, which only narrows what it does —, and
 * Grok Build's own tools are judged by its own name for them (`GROK_OWN_CALLS`), its monitor as its commands are. A
 * call to an MCP server's tool, however the agent says it (`mcpCallOf`), is judged by its name as Claude says one,
 * with its arguments, and as reading where its kind says it reads (`reads`) — but Grok Build's that reads them from a
 * file, its own `use_tool`'s (held-calls.js `grokCallInFile`, refused at its ask); anything else as an MCP call is, by its
 * tool's own name — an agent's own tool as one of the agent's server's (`mcp__claude-code__Skill`), never reading. Not
 * calls: `plan`, a plan the agent proposes (`switch_mode`), which
 * waits for the person whatever the switch says; `hand`, Filament's own hand (a tool its own MCP server listed at the
 * session's address), judged where it acts. Its server's name is no proof: the agent's own config, a repository's,
 * may name a server "filament" too, so a tool of that name the session's own address never listed is judged as any
 * server's is.
 * @param {any} tc  an ACP tool call: its kind, title, rawInput and locations, and its tool's own name where the agent
 *   says it
 * @param {string} agent  the agent's upstream id, its own tools' server
 * @param {string} [platform]  where the agent runs its commands: this machine's
 * @param {{ has: (tool: string) => boolean } | null} [own]  the tools Filament's own server listed at the session's
 *   address (acp/bridge.js `ownListed`); none where it listed nothing
 * @param {readonly string[]} [servers]  the MCP servers the session was opened with (acp/updates.js `serverNames`),
 *   which agy 1.5 runs together with a tool's name
 * @param {"powershell" | "bash" | "git-bash" | "cmd" | null} [shell]  the shell Grok Build runs its commands in, as
 *   Filament started it (acp/grok-shell.js `grokShell`), null where it may be any; left out, the platform's
 * @returns {LoopCall[] | "plan" | "hand"}
 */
export function loopCalls(tc, agent, platform = process.platform, own = null, servers = [], shell = platform === "win32" ? "powershell" : "bash") {
  const kind = String(tc?.kind || "").toLowerCase();
  const raw = tc?.rawInput && typeof tc.rawInput === "object" ? tc.rawInput : {};
  // Grok Build's own word on the tool (read offline on 1.0.96): its name, and its namespace, `grok_build`.
  const grok = tc?._meta?.["x.ai/tool"]?.namespace === "grok_build" ? tc._meta["x.ai/tool"] : null;
  const tool = String([tc?.name, tc?._meta?.claudeCode?.toolName, tc?._meta?.qoder?.toolName, grok?.name, raw._toolName].find((n) => typeof n === "string" && n) || "");
  const title = String(tc?.title || "").trim();
  if (kind === "switch_mode") return "plan";
  // Grok Build's use_tool that reads what it calls, or its arguments, from a file (held-calls.js `grokCallInFile`): its
  // own tool's call, never Filament's hand nor the tool it names, whose call as judged would not be the one that runs.
  if (grok && grokCallInFile(String(grok.name), raw)) return [{ name: `mcp__${agent}__${grok.name}`, input: raw }];
  const mcp = mcpCallOf(tc, tool, servers);
  if (mcp?.server === "filament" && own?.has(mcp.tool)) return "hand";
  if (mcp) return [{ name: `mcp__${mcp.server}__${mcp.tool}`, input: mcp.input && typeof mcp.input === "object" ? mcp.input : {}, ...(kind === "read" ? { reads: true } : {}) }];
  if (tool === "SandboxNetworkAccess") return [{ name: "web_fetch", input: { url: `https://${String(raw.host ?? title)}` } }];
  if (tool === "PowerShell") return [{ name: "powershell", input: { command: String(raw.command ?? "") } }];
  // Antigravity's run_command (read in 1.4.5): its command line and the folder it runs in, run by Windows PowerShell on
  // Windows, so read by PowerShell's reader there, in that folder (as Codex's are); elsewhere by bash's, in that folder.
  if (kind === "execute" && typeof raw.CommandLine === "string")
    return [{ name: platform === "win32" ? "powershell" : "bash", input: { command: raw.CommandLine, ...(typeof raw.Cwd === "string" && raw.Cwd ? { cwd: raw.Cwd } : {}) } }];
  // Grok Build's run_terminal_command, and its monitor, which runs a command as that does and streams what it prints (its
  // docs): run in the shell Filament started it to run them in (`shell`) whatever its input's `variant` says (probed
  // offline on 1.0.96), so read as that shell's: PowerShell's by its hand, any other's as the `bash` hand's command in
  // that shell, or in any of them where it may be any (LoopCall's `shell`).
  if (typeof raw.command === "string" && ((kind === "execute" && grok?.name === "run_terminal_command") || grok?.name === "monitor"))
    return [shell === "powershell" || shell === "bash" ? { name: shell, input: { command: raw.command } } : { name: "bash", input: { command: raw.command }, shell: shell ?? "any" }];
  if (kind === "execute" || tool === "Bash")
    return [{ name: "bash", input: { command: typeof raw.command === "string" ? raw.command : title.replace(/^`([\s\S]*)`$/, "$1") } }];
  // Grok Build names a read's file and a listing's folder in its own word on the call (`input.path`), and in its input
  // as `target_file` and `target_directory` (read offline on 1.0.96): never only its title, which the fence can't read.
  const grokPaths = grok ? [grok.input?.path, raw.target_file, raw.target_directory] : [];
  /** @type {string[]} */
  const paths = [...new Set([...(Array.isArray(tc?.locations) ? tc.locations.map((/** @type {any} */ l) => l?.path) : []), raw.file_path, raw.path, raw.notebook_path, ...grokPaths].filter((p) => typeof p === "string" && p))];
  /** @param {string} name @param {(path: string) => any} [input] */
  const each = (name, input = (path) => ({ path })) => (paths.length ? paths : [title]).map((path) => ({ name, input: input(path) }));
  /** @type {any[]} */
  const diffs = (Array.isArray(tc?.content) ? tc.content : []).filter((/** @type {any} */ c) => c?.type === "diff" && typeof c.path === "string");
  const slashed = (/** @type {string} */ p) => p.replace(/\\/g, "/");
  /**
   * What the request shows of its change to one file: its diffs, or, where Grok Build's carries none (its write's whole
   * text; 2.0.15's search_replace, its old and new text in its input alone), its input's.
   * @param {string} path
   */
  const changeOf = (path) => {
    if (kind === "delete") return { path, deleted: true };
    const own = diffs.filter((d) => d.path === path || slashed(d.path) === slashed(path));
    if (!own.length && grok?.name === "search_replace" && typeof raw.old_string === "string" && raw.old_string && typeof raw.new_string === "string")
      return { path, edits: [{ oldText: raw.old_string, newText: raw.new_string, replaceAll: raw.replace_all === true }] };
    if (!own.length) return grok?.name === "write" && typeof raw.content === "string" ? { path, content: raw.content } : { path };
    if (own.length === 1 && (own[0].oldText == null || own[0].oldText === "")) return { path, content: String(own[0].newText ?? "") };
    const every = raw.replace_all === true;
    return { path, edits: own.filter((d) => typeof d.oldText === "string" && d.oldText).map((d) => ({ oldText: d.oldText, newText: String(d.newText ?? ""), replaceAll: every })) };
  };
  // Grok Build's own tools whose ACP kind says less than its own word on them (read offline on 1.0.96, each asked through
  // Filament's hook, acp/grok-ask.js): its listing of a folder lists it as a glob of everything there does; its web
  // search, said as a search, searches the web; its sub-agent is `agent`, whose calls are asked on its parent's session
  // as the parent's own are — one it starts in another folder (`cwd`) or a worktree of its own (`isolation`) is its own
  // tool's call, as its calls there name no folder the switch reads them in; reading and stopping its background work
  // are the loop's own `bash_output` and `bash_kill`; its question to the person is the loop's own `ask`, which its card
  // puts to them (acp/bridge.js); its plan mode, its search of its tools' catalogue and the list of its timers are inner
  // steps, `plan`, as are 2.0's goals, its script and its list of its servers' resources. A timer it sets or takes away,
  // which may outlive the session (its `durable`), is its own tool's call; so is 2.0's read of a resource, which may
  // write a file of its own (`downloadPath`).
  const elsewhere = grok?.name === "spawn_subagent" && ((typeof raw.cwd === "string" && raw.cwd.trim() !== "") || (raw.isolation != null && raw.isolation !== "none"));
  const grokOwn = grok && !elsewhere ? GROK_OWN_CALLS.get(String(grok.name)) : undefined;
  if (grokOwn === "glob") return (paths.length ? paths : [title]).map((path) => ({ name: "glob", input: { pattern: "*", path } }));
  if (grokOwn === "web_search") return [{ name: "web_search", input: { query: String(raw.query ?? title) } }];
  if (grokOwn) return [{ name: grokOwn, input: grokOwn === "bash_output" || grokOwn === "bash_kill" ? raw : {} }];
  // A file written whole: Claude's Write, Antigravity's write_file that adds nothing to one (its hook's, agy-hooks.js),
  // Grok Build's write, whose request carries its text and no diff of it.
  if (kind === "edit" || kind === "delete" || kind === "move")
    return each(tool === "Write" || (tool === "write_file" && raw.Append !== true) || grok?.name === "write" ? "write" : "edit", changeOf);
  if (kind === "fetch")
    return typeof raw.query === "string" && typeof raw.url !== "string" ? [{ name: "web_search", input: { query: raw.query } }] : [{ name: "web_fetch", input: { url: String(raw.url ?? title) } }];
  if (kind === "read") return each("read");
  if (kind === "search") return [{ name: tool === "Glob" ? "glob" : "grep", input: { pattern: String(raw.pattern ?? raw.query ?? title), ...(typeof raw.path === "string" && raw.path ? { path: raw.path } : {}) } }];
  if (kind === "think" || tool === "EnterPlanMode") return [{ name: tool === "Agent" || tool === "Task" ? "agent" : "plan", input: {} }];
  return [{ name: `mcp__${agent}__${tool || kind || "tool"}`, input: raw }];
}

/**
 * The agent's own choice for the switch's verdict (AC3-2): its allow-once for a run — never its "always", which would
 * keep the grant in the agent instead of Filament — and its reject-once for a refusal. Null when it offers none.
 * @param {any[]} options  the request's options @param {boolean} allow
 */
export function optionFor(options, allow) {
  const by = (/** @type {string} */ k) => (options || []).find((o) => String(o?.kind || "").toLowerCase() === k);
  return (allow ? by("allow_once") : by("reject_once") || by("reject_always")) || null;
}

/**
 * The agent's "always" allow, which Filament takes only where it offers no allow-once: on the person's yes to a card
 * that says it is an always, or for Filament's own hand, which judges each call where it acts. Null when it offers none.
 * @param {any[]} options  the request's options
 */
export const alwaysOf = (options) => (options || []).find((o) => String(o?.kind || "").toLowerCase() === "allow_always") || null;

// Plain words for a permission prompt: what the agent wants to do.
/** @param {{ title?: string, kind?: string } | null | undefined} tc */
export function describeToolCall(tc) {
  const title = String(tc?.title || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TITLE_KEPT);
  const kind = String(tc?.kind || "").toLowerCase();
  if (
    /^(write|edit|read|run|delete|create|move|rename|fetch|search|grep|glob|list|open|update|remove|execute|bash|shell)\b/i.test(
      title,
    ) &&
    kind !== "execute"
  )
    return title.charAt(0).toLowerCase() + title.slice(1);
  if (kind === "execute") return `run ${/^`.*`$/.test(title) ? title : "`" + title.replace(/`/g, "'") + "`"}`;
  if (kind === "edit") return `edit ${title || "a file"}`;
  if (kind === "delete") return `delete ${title || "a file"}`;
  if (kind === "move") return `move ${title || "a file"}`;
  if (kind === "fetch") return `fetch ${title || "a URL"}`;
  if (kind === "read" || kind === "search") {
    // A title whose label names the verb already (Grok Build's `Web search: "…"`) says it alone.
    const label = /^([^:]{1,40}):/.exec(title)?.[1] || "";
    return new RegExp(`\\b${kind}\\b`, "i").test(label) ? title.charAt(0).toLowerCase() + title.slice(1) : `${kind} ${title || "files"}`;
  }
  return title || "use a tool";
}

/**
 * What an agent asks to do, in a few words for the record (`judged`'s `what`): a command by the command itself — Claude
 * titles one by its description —, one the switch reads by no shell's reader too (Grok Build's in a shell it doesn't
 * read), where its input gives it whole; anything else as its call says it.
 * @param {LoopCall[]} calls  as the switch reads the call (`loopCalls`) @param {any} tc  the ACP tool call
 */
export function askedWhat(calls, tc) {
  const read = calls.length === 1 && (calls[0].name === "bash" || calls[0].name === "powershell") ? String(calls[0].input.command || "") : "";
  const command = read || (String(tc?.kind || "").toLowerCase() === "execute" && typeof tc?.rawInput?.command === "string" ? tc.rawInput.command : "");
  return describeToolCall(command ? { kind: "execute", title: command } : tc);
}

/** What Filament's own tools answer while the agent writes Filament's summary, which reads only (HarnessV3-ACP AC5-4). */
export const WRITING_REFUSAL = "Error: Filament runs no tool while the summary is written: write it from the conversation as it stands.";
/**
 * What a fork that weighs the person's note aside is answered for a call that does more than read (the forked steer for
 * coding agents, k16): it reads and searches, and its final message carries the rest, as the loop's fork's does.
 */
export const WEIGH_REFUSAL = "Not run: you weigh the person's message while the agent works on undisturbed, so you only read and search — change nothing and run nothing. What the agent should do goes in your final message.";
/** What such a fork is answered for a read the chat's switch or rules would not run now without asking: it asks nobody. */
export const WEIGH_READ_REFUSED = "Not run: this chat's rules would not let that be read without asking the person, and you weigh their message without asking anyone. Weigh it on what you can read.";
/**
 * Claude Code's own tools that only read or search: all of its own a fork that weighs the person's note may call (k16),
 * each still judged by the chat's switch and rules as a read is. Its tool search too, which loads a deferred tool's
 * schema and runs nothing.
 */
export const CLAUDE_READS = Object.freeze(new Set(["Read", "Grep", "Glob", "ToolSearch"]));

/**
 * The note a question nobody could be asked leaves on its turn (HarnessV3-ACP AC2-4): what the agent asked, why nobody
 * could answer it, and what the agent heard instead.
 * @param {LiveTurn} turn @param {string} asked @param {string} why @param {string} heard
 */
function noteUnasked(turn, asked, why, heard) {
  /** @type {import("../../core/notes.js").Note} */
  const n = { kind: "question-unasked", asked: asked.replace(/\s+/g, " ").trim().slice(0, 160), why, heard };
  turn.emit({ type: "note", text: renderRecord(n), note: n });
}

/**
 * The note an "ask" policy leaves on its turn when nobody could be asked: what was asked for was allowed once — the
 * agent's own request, or what Filament does for it. @param {LiveTurn} turn
 */
export function noteUnanswerable(turn) {
  /** @type {import("../../core/notes.js").Note} */
  const n = { kind: "permissions-unanswerable" };
  turn.emit({ type: "note", text: renderRecord(n), note: n });
}

// Common base for bridges: turns, client-tool actions, local hands, the permission policy of the moment.
export class TurnBridge {
  /** @param {{ log?: Log }} [o] */
  constructor({ log = () => {} } = {}) {
    this.log = log;
    /** Agent session id -> its turn (running, or ended with output the client has not seen). @type {Map<string, LiveTurn>} */
    this.turns = new Map();
    /** The turns running now, from their start — before their agent session is known — to their end. @type {Set<LiveTurn>} */
    this.live = new Set();
    /**
     * Filament's own work on an agent's process outside a turn (`working`): the summary the agent writes for Filament,
     * the compaction Filament asks of it. @type {Set<{ proc: any, upstreamId: string }>}
     */
    this.work = new Set();
    /**
     * Conversation key -> its work, one piece at a time: its turns, the agent's own, a summary, a compaction.
     * @type {Map<string, Promise<any>>}
     */
    this.turnQueues = new Map();
    /**
     * Agent session id -> its lock, a chain of the work on it: two chats can share one session (each resumed it), and
     * they take turns on it (`lockSession`). @type {Map<string, Promise<any>>}
     */
    this.sessionLocks = new Map();
    /** Upstream id -> its newest agent settings (the permission policy is read live). @type {Map<string, any>} */
    this.latestAcp = new Map();
    this.hands = new LocalHands({ log });
    /**
     * What an agent says of its account and its plan, for the server's store (HarnessV3-ACP AC3-6; the server's hook).
     * @type {((upstreamId: string, report: import("../../core/agent-limits.js").AccountReport) => void) | null}
     */
    this.onAccount = null;
    /**
     * Each start of an upstream's program, as `startHeard` tells it, with the command it ran: its handshake answered,
     * or its program failed (the server's hook: app/agent-updates.js puts back a version moved to that fails so).
     * @type {((upstreamId: string, start: { ok: boolean, command: string, why: string | null }) => void) | null}
     */
    this.onStart = null;
    /**
     * What a session an agent opened or refused outside a turn — the one its models are read from — shows of its
     * sign-in, for the app's logins (the server's hook; app/agent-logins.js `turnSaid`): opened, or refused asking for
     * a sign-in, in the refusal's words.
     * @type {((upstreamId: string, signedIn: boolean, said?: string) => void) | null}
     */
    this.onSignIn = null;
    /**
     * Filament's own tools for the agent's sessions (HarnessV3-ACP AC4-2, AC4-5; the server's hook): memory's, and the
     * task graph's. Without it a session has none of them.
     * @type {import("../../core/ports.js").AgentTools | null}
     */
    this.agentTools = null;
    /**
     * What a chat's privacy settings redact, as they stand (the server's hook; sessions/service.js `redactorFor`): it
     * throws where they cannot be read. Without it, the running turn's redaction as it read them.
     * @type {((chainId: string) => ((text: string) => string) | null) | null}
     */
    this.redactOf = null;
    /** The upstreams and words a warning said were no policy (`policyOf`), each said once. @type {Set<string>} */
    this.policyTold = new Set();
    /**
     * What Filament's server answered a session's own address as its agent listed it — `initialize`'s result and the
     * `tools/list` answer, the newest of each, as they went out —, by the session's MCP token (http/mcp.js, McpContext
     * `opened`): a fork of the session at an address of its own is answered the same (`asOpened`), so its prompt is the
     * session's, which the provider's cache holds, whatever the settings say since. Let go of with the token
     * (`releaseOpened`). @type {Map<string, import("../../core/ports.js").McpOpened>}
     */
    this.ownOpened = new Map();
  }
  /**
   * What keeps a session's address's answers as its agent lists it (`ownOpened`): the McpContext's `opened`.
   * @param {string} token @returns {NonNullable<import("../../core/ports.js").McpContext["opened"]>}
   */
  keepsOpened(token) {
    return (part, answer) => void this.ownOpened.set(token, { ...this.ownOpened.get(token), [part]: answer });
  }
  /**
   * Lets go of what was kept of each address no session holds now, nor one opening (`ownOpened`): `held`, the tokens
   * that do. @param {Set<string | null | undefined>} held
   */
  releaseOpened(held) {
    for (const tok of this.ownOpened.keys()) if (!held.has(tok)) this.ownOpened.delete(tok);
  }
  /**
   * The redaction what Filament's own hands answer an agent outside Filament's MCP door goes through (p19): an ACP
   * agent's fs/read_text_file and its terminals' output, Cursor SDK's own Read, Bash and the rest — as the door's hands
   * (http/mcp.js) and Filament's tools (agent-tools.js) do (k15, TL-16). The chat's, read as its settings stand now: the
   * turn's — one that ran on past its turn's end is still that chat's —, else `chain`, the one the session's
   * conversation was last given. Null where it redacts nothing; throws where its settings cannot be read, so the call
   * runs nothing (core/redact.js SETTINGS_UNREAD).
   * @param {LiveTurn | null | undefined} turn @param {string | null} [chain]
   * @returns {((text: string) => string) | null}
   */
  handsRedaction(turn, chain = null) {
    const at = /** @type {any} */ (turn)?.toolsAt;
    const chat = at?.chain ?? chain ?? null;
    if (this.redactOf && chat) return this.redactOf(chat);
    return at?.redact ?? null;
  }
  /**
   * An upstream's permission policy (`acp.permissions`), allow-all where it names none. A word that is none of the
   * policies is kept as it is, never read as allow-all: it asks first where someone can be asked and is refused where
   * nobody can (`askingPolicy`), and the log says so once for each upstream and word. A save refuses such a word
   * (validateConfig), so it comes from a config.json edited by hand ("readonly").
   * @param {any} acp  the upstream's agent settings @param {string} upstreamId
   */
  policyOf(acp, upstreamId) {
    const word = String(acp?.permissions || "allow-all");
    if (isPolicy(word)) return word;
    const told = `${upstreamId}\n${word}`;
    if (!this.policyTold.has(told)) {
      this.policyTold.add(told);
      this.log("warn", `[bridge] ${upstreamId}: acp.permissions "${word}" is none of the permission policies (${POLICIES.join(", ")}), so each request asks where someone can be asked and is refused where nobody can, until it is corrected`);
    }
    return word;
  }
  /**
   * Whether a chat has work queued or running (`turnQueues`): it is in use, and no sweep takes it or its agent, however
   * long that work runs (the bug report's H8: a turn longer than the idle limits lost its session and its agent).
   * @param {string} convKey
   */
  inUse(convKey) {
    return this.turnQueues.has(convKey);
  }
  /**
   * The session's lock, once the work holding it has ended: never two turns on one session at once (the bug report's
   * H9 and X5). A stop while it waits (`signal`) ends the wait; the release then gives its place up, and the lock stays
   * with the work that holds it: the entry goes only once the work before it has ended too.
   * @param {string} id @param {AbortSignal | null} [signal]
   * @returns {Promise<() => void>}  the release
   */
  async lockSession(id, signal = null) {
    const prev = this.sessionLocks.get(id) || Promise.resolve();
    /** @type {(v?: any) => void} */
    let release = () => {};
    const mine = new Promise((r) => (release = r));
    const chain = prev.then(() => mine);
    this.sessionLocks.set(id, chain);
    if (!signal) await prev;
    else if (!signal.aborted) {
      /** @type {() => void} */
      let stopped = () => {};
      const stop = new Promise((r) => (stopped = () => r(undefined)));
      signal.addEventListener("abort", stopped, { once: true });
      await Promise.race([prev, stop]);
      signal.removeEventListener("abort", stopped);
    }
    return () => {
      release();
      chain.then(() => {
        if (this.sessionLocks.get(id) === chain) this.sessionLocks.delete(id);
      });
    };
  }
  /**
   * At shutdown, a chat with work running or queued was used until now: its work ends here, and the next start reads
   * it idle from then (the bug report's H8 and H10).
   * @param {Map<string, { lastUsed: number }>} convs
   */
  usedUntilNow(convs) {
    for (const [k, c] of convs) if (this.inUse(k)) c.lastUsed = Date.now();
  }
  /**
   * Hand what the agent said of its account to the server's store: a failure there never reaches a turn.
   * @param {string} upstreamId @param {import("../../core/agent-limits.js").AccountReport} report
   */
  heardAccount(upstreamId, report) {
    try {
      this.onAccount?.(upstreamId, report);
    } catch (/** @type {any} */ e) {
      this.log("debug", `[accounts] ${upstreamId}: ${e.message}`);
    }
  }
  /**
   * Hand what a session opened or refused outside a turn shows of the agent's sign-in to the app's logins: a failure
   * there never reaches whoever opened it.
   * @param {string} upstreamId @param {boolean} signedIn @param {string} [said]  the refusal's words
   */
  heardSignIn(upstreamId, signedIn, said = "") {
    try {
      this.onSignIn?.(upstreamId, signedIn, said);
    } catch (/** @type {any} */ e) {
      this.log("debug", `[accounts] ${upstreamId}: ${e.message}`);
    }
  }
  /**
   * The refused seed (HarnessV3-ACP AC4-4, P9.3; HarnessV3-FailurePoints D9): a new session's first prompt carried the
   * earlier conversation, and the agent refused it for its size before any answer (the bridge marks that failure
   * `seededUnanswered`). The refused session goes: the refused prompt stays in its own history, where every later
   * prompt would be refused too. Where the turn can make its seed fit (`opts.reseed`, a harness chat's), Filament
   * compacts its copy of the chat, and a new session starts from that. Where it can't, made no room, or the agent
   * refuses that too, the prompt goes once more without the earlier conversation, in a new session that stays
   * unseeded. The turn says which. Where the chat asks before it makes room (`opts.reseed` is `"ask"`), nothing is
   * compacted and nothing goes on without the conversation: the refusal is the turn's. Any other failure, or one
   * after a stop, is the turn's.
   * @param {any} e @param {any} opts  the turn's @param {LiveTurn} turn
   * @param {{ drop: () => void, again: (o: { bare: true } | { body: any, headers: Record<string, string> }) => Promise<any>, session: string }} o
   *   `drop` lets the refused session go, `again` runs the turn once more — bare, or as the request `reseed` made;
   *   `session` is what the agent's session is called
   */
  async retrySeed(e, opts, turn, { drop, again, session }) {
    /** Whether a failure is the seed refused for its size, the turn not stopped. @param {any} x */
    const refused = (x) => !!x?.seededUnanswered && classifyFailure(x).kind === "overflow" && !opts.signal?.aborted;
    if (!refused(e)) throw e;
    drop();
    // The most its context takes, where its refusal names it: the window it works in, said by the agent itself.
    const told = overflowSaid(e);
    if (told.max) opts.windowSaid?.(told.max);
    const who = agentTitle(opts.upstream);
    /** @param {string} words */
    const say = (words) => turn.emit({ type: "text", own: true, text: `_filament: ${words}._\n\n` });
    /** @type {Reseed | "ask" | null} */
    const reseed = opts.reseed || null;
    if (reseed === "ask") {
      say(`the earlier conversation was too long for ${who} to take in. Nothing was compacted, and nothing was sent without it: this session asks before it makes room (context.compaction.mode)`);
      throw e;
    }
    if (!reseed) {
      say(`the earlier conversation was too long for ${who} to take in, so it goes on without it, in a new ${session}`);
      return again({ bare: true });
    }
    say(`the earlier conversation was too long for ${who} to take in, so Filament compacts its copy of it, and a new ${session} starts from that`);
    const made = await reseed(told).catch((/** @type {any} */ x) => ({ error: String(x?.message || x) }));
    if (opts.signal?.aborted) throw e;
    if ("error" in made) {
      if ("stop" in made && made.stop) {
        say(made.error);
        throw e;
      }
      say(`the compaction made no room (${made.error}), so it goes on without the earlier conversation, in a new ${session}`);
      return again({ bare: true });
    }
    try {
      return await again({ body: made.body, headers: made.headers });
    } catch (/** @type {any} */ e2) {
      if (!refused(e2)) throw e2;
      drop();
      say(`compacted, the earlier conversation was still too long for ${who} to take in, so it goes on without it, in a new ${session}`);
      return again({ bare: true });
    }
  }
  // Resolves with the finished turn, or with { clientAction, turn } when the agent needs the client's hands first.
  /** @param {LiveTurn} turn @returns {Promise<any>} */
  async waitTurn(turn) {
    for (;;) {
      // Agents call tools in parallel (Cursor reads several files at once): every action pending right now goes out
      // in the same reply, so the client runs them together and answers them in one request. A plan that is still
      // pending when the turn ends goes out too, so the client's task list shows the final state.
      if (turn.unhandedAll().length) {
        if (!turn.done) await new Promise((r) => setTimeout(r, turn.batchMs ?? 120)); // siblings arrive a few ms to ~200 ms apart
        const all = turn.unhandedAll();
        if (!all.length) continue; // settled meanwhile: re-evaluate
        for (const a of all) {
          a.handedOut = true;
          a.handedAt = Date.now();
          turn.handedOut++;
        }
        return { clientAction: all[0], clientActions: all, turn };
      }
      if (turn.done) {
        if (turn.error) throw turn.error;
        return turn.out;
      }
      await new Promise((r) => turn.waiters.push(r));
    }
  }
  // Run `body(turn)` as the turn's work: settle the turn when it ends, hand back the first result the client needs.
  /** @param {LiveTurn} turn @param {Promise<any>} promise @param {(() => void) | null} [onEnd] */
  trackTurn(turn, promise, onEnd = null) {
    this.live.add(turn);
    turn.promise = promise.then(
      (out) => {
        turn.finish(out, null);
        return out;
      },
      (err) => {
        turn.finish(null, err);
        throw err;
      },
    );
    turn.promise.catch(() => {}); // surfaced through waitTurn, never as an unhandled rejection
    turn.promise
      .finally(() => {
        this.live.delete(turn);
        onEnd?.();
        this.turnEnded(turn);
      })
      .catch(() => {});
    return this.waitTurn(turn);
  }
  // The reply that carried a tool call has ended; keep the turn alive for the client's next request.
  /** @param {LiveTurn} turn */
  detach(turn) {
    turn.detach();
  }
  // The client came back with tool results (and possibly a fresh sink): settle what it answered, continue the turn. A
  // hang-up of the request that brought them (`signal`) cancels the turn, as it does a turn a request began (the bug
  // report's P10).
  /**
   * @param {{ turn: LiveTurn, results?: { id: string, text?: string, isError?: boolean }[], onEvent: (ev: any) => void,
   *   signal?: AbortSignal | null }} args
   */
  async resume({ turn, results = [], onEvent, signal = null }) {
    /** @type {ClientAction[]} */
    const settled = [];
    for (const r of results) {
      const a = turn.actions.get(r.id);
      if (!a) continue;
      try {
        const v = a.parse ? a.parse(String(r.text ?? ""), !!r.isError) : String(r.text ?? "");
        if (turn.settle(r.id, v)) settled.push(a);
      } catch (e) {
        turn.fail(r.id, e);
        settled.push(a);
      }
    }
    turn.attach(onEvent);
    const hangUp = () => void turn.cancel?.();
    if (signal?.aborted) hangUp();
    else signal?.addEventListener("abort", hangUp, { once: true });
    try {
      const res = await this.waitTurn(turn);
      return { res, settled };
    } finally {
      signal?.removeEventListener("abort", hangUp);
    }
  }
  // Output the agent produced while no reply was attached; delivered at the start of the client's next request.
  /** @param {LiveTurn} turn @param {(ev: any) => void} onEvent */
  drain(turn, onEvent) {
    const n = turn.buffer.length;
    if (n) turn.attach(onEvent);
    turn.detach();
    if (turn.done && turn.sessionId) this.turns.delete(turn.sessionId);
    return n;
  }
  /**
   * A turn takes its session: the agent's requests on it are the turn's from now. What the chat's turn before it left
   * undelivered comes first; another chat's, on a session two chats share, is never this one's (the bug report's H9).
   * @param {string} sessionId @param {LiveTurn} turn @param {(ev: any) => void} onEvent
   */
  takeSession(sessionId, turn, onEvent) {
    const old = this.turns.get(sessionId);
    if (old && old !== turn && old.conv === turn.conv && old.done && old.buffer.length) {
      for (const ev of old.buffer) onEvent(ev);
      old.buffer = [];
    }
    this.turns.set(sessionId, turn);
  }
  // The live or leftover turn a request belongs to: by the ids of the tool calls it answers, else by its conversation.
  /** @param {{ upstream: any, format: string, body: any, cwdHint?: string, conversationId?: string | null, actionIds?: string[] }} args */
  turnForRequest({ upstream, format, body, cwdHint, conversationId, actionIds = [] }) {
    if (actionIds.length)
      for (const t of this.turns.values()) if (actionIds.some((id) => t.knownActionIds.has(id))) return t;
    const conv = /** @type {any} */ (this).peekByRequest({ upstream, format, body, cwdHint, conversationId });
    const t = conv ? this.turns.get(conv.sessionId || conv.agentId) : null; // ACP sessions vs SDK agents
    // The chat's own: two chats can share one session (each resumed it), and neither's message stops or takes the
    // other's turn (the bug report's H9).
    return t && t.conv === conv && (!t.done || t.buffer.length) ? t : null;
  }
  // The user moved on while the agent waited for the client: cancel the outstanding actions and the agent's turn.
  /** @param {LiveTurn} turn */
  async interrupt(turn, reason = "the user sent a new message") {
    const n = turn.abandon(reason);
    if (!turn.done) {
      try {
        await turn.cancel?.();
      } catch {}
    }
    await Promise.race([turn.promise?.catch(() => {}), new Promise((r) => setTimeout(r, 15000))]);
    return { cancelledActions: n, ended: turn.done };
  }
  /**
   * A new process's handshake, told to `onStart`: answered (no `err`); or failed by its program — it could not be run,
   * it ended by itself, or it answered the handshake with an error. A wait for it that ran out or was stopped tells
   * nothing (the handshake goes on), nor a process Filament ended (`ended`: a stop, one let go of, a probe's run out).
   * @param {string} upstreamId @param {string} command
   * @param {{ exited: boolean, ended: boolean, initPromise: Promise<any> | null }} p  the process as its handshake failed
   * @param {unknown} [err]  why the wait for the handshake failed, where it did
   */
  startHeard(upstreamId, command, p, err = null) {
    if (err && (p.ended || (!p.exited && p.initPromise))) return;
    try {
      this.onStart?.(upstreamId, { ok: !err, command, why: err ? String(/** @type {any} */ (err)?.message || err).slice(0, 300) : null });
    } catch (/** @type {any} */ e) {
      this.log("warn", `agents: ${upstreamId}'s start could not be told (${e?.message || e})`);
    }
  }
  /**
   * Whether a turn runs on an upstream now, counted from its start, or Filament's own work does (`working`)
   * (HarnessV3-ACP AC3-7: an account is neither removed nor signed out under a running turn).
   * @param {string} upstreamId
   */
  running(upstreamId) {
    return [...this.live, ...this.work].some((t) => t.upstreamId === upstreamId);
  }
  /**
   * Whether a turn runs on this agent process (its `proc`): from the moment the turn chose it, before the handshake and
   * the session open (the bug report's H11: Connect stopped a process under a turn still opening its session). Or
   * Filament's own work does (`working`).
   * @param {any} p
   */
  runsOn(p) {
    return [...this.live, ...this.work].some((t) => t.proc === p);
  }
  /**
   * Filament's own work on an agent's process outside a turn — the summary the agent writes for Filament, the compaction
   * Filament asks of it — counted as a turn is (the bug report's P3): neither the process nor the account it runs as is
   * let go of under it. Returns its end, which stops a process let go of meanwhile once nothing runs on it.
   * @param {any} proc @param {string} upstreamId
   * @returns {() => void}
   */
  working(proc, upstreamId) {
    const work = { proc, upstreamId };
    this.work.add(work);
    return () => {
      this.work.delete(work);
      if (proc.retire && !proc.exited && !this.runsOn(proc)) proc.kill();
    };
  }
  /** A turn ended: a process let go of while it ran (`retire`) stops once no turn runs on it. @param {LiveTurn} turn */
  turnEnded(turn) {
    this.log(
      "debug",
      `[bridge] turn ${turn.id} ended${turn.buffer.length ? ` with ${turn.buffer.length} buffered event(s) for the client's next request` : ""}`,
    );
    const p = turn.proc;
    if (p?.retire && !p.exited && !this.runsOn(p)) p.kill();
  }
  /**
   * At shutdown, the processes let go of whose turns, or Filament's own work on them, still run stop with the rest: no
   * longer the bridge's, they would outlive Filament and go on working with nobody to hear them. → once their kills,
   * and those already under way, are carried out, for the shutdown to wait on (t-stop-all).
   * @returns {Promise<void>}
   */
  stopLetGo() {
    /** @type {Promise<void>[]} */
    const kills = [];
    for (const t of [...this.live, ...this.work]) if (t.proc?.retire) kills.push(t.proc.exited ? t.proc.killing || Promise.resolve() : t.proc.kill());
    return Promise.all(kills).then(() => {});
  }
  /**
   * An agent's question put to the person (HarnessV3-ACP AC2-4), on its turn's run as an `ask` and its `ask-end`:
   * through the page, in a harness turn; else through the outside client's question tool, where the questions fit it;
   * else to nobody, and the agent hears at once what `nobodyAnswer` says (a permission: cancelled), which the turn's
   * note explains. The bridges put a permission here only where the page answers it: without the page they put it to
   * the client themselves, or leave it to their policy. The signal ends the wait — the agent withdrew its question, or
   * saw a link completed — as `endedBy` reads it. `again`: a permission the session's switch asks about is judged
   * again when the switch moves while it waits (the page's `switched`, HarnessV3-AtHome AH-F1): the answer that settles
   * it, or null when it still asks and waits on under the same id (HarnessV3-ACP AC3-2).
   * @param {LiveTurn | null | undefined} turn @param {AskForm} form
   * @param {{ signal?: AbortSignal | null, again?: (() => AskAnswer | null) | null }} [o]
   * @returns {Promise<AskAnswer>}
   */
  async askPerson(turn, form, { signal = null, again = null } = {}) {
    const live = turn && !turn.done ? turn : null;
    /** @type {AskAnswer} */
    const unanswered = nobodyAnswer(form) ?? { outcome: "cancelled" };
    if (!live) {
      this.log("info", `[bridge] an agent asked “${askedOf(form).slice(0, 80)}” with no turn running; nobody could be asked`);
      return unanswered;
    }
    const id = `q${++live.asks.n}`;
    // Read once, as the request it says its end to (`sayer`): the turn's end lets go of both (`finish`) while this
    // question may still wait.
    const asker = live.asker;
    const say = live.sayer();
    const call = asker || live.bridge === "off" ? null : live.clientTools.buildQuestions(form);
    ASK_IDS.set(form, id);
    say({ type: "ask", id, form, waits: !!asker });
    /** @type {AskAnswer} */
    let answer;
    let nobody = false;
    if (asker) {
      try {
        for (;;) {
          answer = (await asker(form, id, signal)) || endedBy(signal);
          if (answer.outcome !== "switched" || !again) break;
          const settled = again();
          if (settled) {
            answer = settled;
            break;
          }
        }
      } catch (e) {
        // A fault in whoever answers ends the question as nobody answered it, said on the turn's record: the agent waits
        // on its answer, and its turn with it.
        const why = e instanceof Error ? e.message : String(e);
        this.log("warn", `[bridge] answering “${askedOf(form).slice(0, 80)}” failed: ${why}`);
        say({ type: "note", text: `ask: answering “${askedOf(form).slice(0, 80)}” failed (${why}); it ends unanswered` });
        answer = unanswered;
      }
    } else if (call) {
      try {
        answer = await this.askClient(live, { kind: "question", call, parse: (t, isError) => answerFromText(form, t, isError), signal });
      } catch {
        answer = endedBy(signal);
      }
    } else {
      nobody = true;
      answer = unanswered;
      const why = live.bridge === "off"
        ? "this agent's client bridge is off"
        : live.clientTools.has("ask") ? "its questions don't fit this chat tool's question tool" : "this chat tool declares no question tool";
      noteUnasked(live, askedOf(form), why, heardOf(form, answer).join("; "));
    }
    // A card nobody answered in its wait says how long it waited (core/card-wait.js): the page's card and the run's end say so.
    say({ type: "ask-end", id, outcome: answer.outcome, words: answerWords(form, answer), ...(nobody ? { nobody: true } : {}), ...(answer.lapsed ? { lapsed: answer.lapsed } : {}) });
    return answer;
  }
  /**
   * A question put to the person on the chat's turn at work now, as `askPerson` puts it; with none running, to nobody.
   * A chat's MCP server asking in the middle of a call at Filament's door (http/mcp-connector.js), which knows the chat by
   * the name its turns give their servers under there (`toolsAt.door`), not by its agent's session. A chat's turns run
   * one after another, each live from its start — the next one waiting on the one before —, so the one at work is the
   * earliest of them still live.
   * @param {string} door @param {AskForm} form @param {{ signal?: AbortSignal | null }} [o]
   */
  askOn(door, form, o = {}) {
    const live = [...this.live].find((t) => !t.done && !!door && t.toolsAt?.door === door) || null;
    return this.askPerson(live, form, o);
  }
  /** Whether a turn of the chat whose servers Filament's MCP door gives under `door` runs now (`askOn`). @param {string} door */
  liveOn(door) {
    return !!door && [...this.live].some((t) => !t.done && t.toolsAt?.door === door);
  }
  /**
   * Whether the agent's program calls its servers' tools asking nobody, so that Filament's MCP door judges each call by
   * the chat's switch before the server is called (`permitOn`; http/mcp-connector.js `DoorChat.judge`). An agent over
   * ACP asks for its calls itself, and is judged as it asks.
   */
  get judgesAtDoor() {
    return false;
  }
  /**
   * A call of a chat's server's tool at Filament's MCP door, judged by the chat's switch on its turn at work now, as
   * `permitCalls` judges one (the turn found as `askOn` finds it), for an agent whose program asks nobody
   * (`judgesAtDoor`). A turn with no switch — a client's chat, whose agent's calls no switch of Filament's speaks for —
   * runs it as it would have; with no turn at work, nothing stands for the person, and it is refused.
   * @param {string} door @param {{ id: string, name: string }} agent @param {LoopCall[]} calls @param {string} what
   * @param {{ signal?: AbortSignal | null }} [o]
   * @returns {Promise<{ asked: boolean }>}
   */
  async permitOn(door, agent, calls, what, o = {}) {
    const live = [...this.live].find((t) => !t.done && !!door && t.toolsAt?.door === door) || null;
    if (live && !live.permits) return { asked: false };
    return this.permitCalls(live, agent, calls, what, o);
  }
  /**
   * A card a pre-tool hook held, handed to the agent's own ask as the hook let it go (asks.js `handOverCard`): said on
   * its turn's run as `ask-handed`, under the id it went out on, while it still waits. A card that never went out (its
   * turn had ended) says nothing.
   * @param {LiveTurn} turn @param {AskForm} form @param {"ran out" | "hung up"} why
   */
  askHanded(turn, form, why) {
    const id = ASK_IDS.get(form);
    if (id) turn.sayer()({ type: "ask-handed", id, why });
  }
  /**
   * What the agent asks to do, answered by the session's switch (HarnessV3-ACP AC3-2): its calls judged as the loop
   * judges its own (`turn.permits`), each verdict on the turn's record. One that asks puts the loop's permission card
   * to the person — judged again if the switch moves while it waits (HarnessV3-AtHome AH-F1). A yes is judged again
   * too: a deny rule, or read-only, come since overrules it; one that stands counts towards the project's always-allow,
   * and an always-allow it brings to its threshold is offered. `refused`: the switch or a rule refused it, `why` saying
   * which — the mode itself where it asks and the turn has nobody to ask (a sub-agent's: the answer names its
   * `reason`); `declined`: the person said no; `cancelled`: nobody answered (a stop, a hang-up, the run's end). An agent
   * that offers only to always allow it (`always`) is asked about it in every mode but Full access, its card saying
   * so: the switch's run grants an always only under Full access, which runs every call.
   * @param {LiveTurn} turn @param {LoopCall[]} calls
   * @param {{ agent: string, what: string, call: string | null, signal?: AbortSignal | null, always?: boolean, onAsk?: ((form: AskForm) => void) | null, hears?: boolean }} o
   *   `what`: the request in a few words, for the record; `call`: the agent's tool call it is for, where it names one;
   *   `onAsk`: told as the card goes up, with it; `hears`: the agent hears the answer's words itself (a pre-tool hook
   *   holds the ask, k2), so nobody need tell it them after (agent-worker.js `workerAsker`) — till the hook hands the
   *   card on (asks.js `cardHandedOver`)
   * @returns {Promise<{ outcome: "run" | "refused" | "declined" | "cancelled", mode: string, why?: string, text?: string, words?: string, asked?: boolean, outside?: true, told?: true }>}
   *   `asked`: it ran on the person's yes; `outside`: that yes was to writes outside the chat's folder (`Judgement`'s); `text`: a refusal
   *   in the words Filament's own loop gives its model for it, where there are any — the switch's (`Judgement`'s), or
   *   what a no of nobody's said instead (a sub-agent's: `unattendedAsk`); `words`: what the person said
   *   with their no; `told`: the turn tells its agent why itself, by a note of its own (the switch's `Judgement`, or
   *   its asker's answer)
   */
  async judged(turn, calls, { agent, what, call, signal = null, always = false, onAsk = null, hears = false }) {
    const permits = /** @type {Permits} */ (turn.permits);
    const root = String(turn.conv?.cwd || "");
    // Its verdicts go to the request that read the turn as it was asked, should the turn end while its card waits (`sayer`).
    const say = turn.sayer();
    /** @param {Judgement} j @param {string} [lead] */
    const record = (j, lead = `${agent} asked to ${what}`) => {
      for (const n of j.notes) say({ type: "note", text: `permission: ${n}` });
      say({ type: "note", text: `permission: ${lead} — ${j.how}` });
    };
    const judge = () => permits.judge(calls, root, always ? { always } : undefined);
    /** A refusal of the switch's, with its words where it has them. @param {Judgement} j */
    const refused = (j) => ({ outcome: /** @type {const} */ ("refused"), mode: j.mode, why: j.why, ...(j.text ? { text: j.text } : {}), ...(j.told ? { told: /** @type {const} */ (true) } : {}) });
    const first = judge();
    record(first);
    if (first.verdict === "run") return { outcome: "run", mode: first.mode };
    if (first.verdict === "refuse") return refused(first);
    /** The verdict a switch brought while the card waited, when it settled it. @type {Judgement | null} */
    let switched = null;
    // A review rule asks with a second look first (HarnessV4_Space_Plan SG-D13): the Reviewer reads the request while
    // the card waits, and is stopped once it is answered.
    const look = first.review ? permits.look?.({ command: first.command || what, folder: root, why: `the rule ${first.review} asks for a second look` }) || { error: "this chat runs no agents of Filament's" } : null;
    const form = fromJudged({ agent, call, tool: String(first.tool), words: String(first.question), command: first.command, reason: first.reason, changes: first.changes, changesLeft: first.changesLeft, offer: first.offer, keeps: first.keeps, review: first.review, look, always: !!first.always, hears });
    onAsk?.(form);
    const answer = await this.askPerson(turn, form, {
      signal,
      again: () => {
        const j = judge();
        record(j, `the switch moved while ${agent}'s request to ${what} waited`);
        if (j.verdict === "ask") return null;
        switched = j;
        return { outcome: "answered", answers: { permission: { chosen: [j.verdict === "run" ? "allow" : "deny"] } }, reason: j.verdict === "run" ? `${j.mode} mode runs it` : `${j.why} refuses it` };
      },
    });
    permits.unlook?.(look);
    const settled = /** @type {Judgement | null} */ (switched);
    if (settled) return settled.verdict === "run" ? { outcome: "run", mode: settled.mode } : refused(settled);
    const chosen = answer.outcome === "answered" ? answer.answers?.permission?.chosen?.[0] : null;
    if (!chosen) {
      say({ type: "note", text: `permission: ${agent}'s request to ${what} — not answered` });
      return { outcome: "cancelled", mode: first.mode };
    }
    // What was said with a no: the person's words, or what a no of nobody's says instead — and whether
    // its asker told the agent them itself (`told`).
    const words = String(answer.answers?.permission?.words ?? "").trim();
    const told = answer.told ? { told: /** @type {const} */ (true) } : {};
    if (chosen !== "allow") {
      // A no that names its reason is nobody's: the mode asks, and the turn has no one to ask (a sub-agent's), or nobody
      // answered its card in its wait (`lapsed`, core/card-wait.js).
      if (answer.reason) {
        say({ type: "note", text: `permission: ${agent}'s request to ${what} — refused: ${answer.reason} (${first.mode} mode)` });
        const why = answer.lapsed ? `Filament, as ${answer.reason},` : first.always ? `Filament, as the agent offered only an always-allow and ${answer.reason},` : `${first.mode} mode, where ${answer.reason},`;
        return { outcome: "refused", mode: first.mode, why, ...(words ? { text: words } : {}), ...told };
      }
      say({ type: "note", text: `permission: ${agent}'s request to ${what} — the person declined` });
      return { outcome: "declined", mode: first.mode, ...(words ? { words } : {}), ...told };
    }
    const yes = permits.allowed(calls, root, first.always ? { always: true } : {});
    record(yes, `${agent}'s request to ${what}`);
    for (const o of yes.offers || []) {
      say({ type: "permission-offer", tool: o.tool, shape: o.shape, count: o.count, itemId: o.itemId });
      say({ type: "note", text: `permission: an always-allow for "${o.text}" was offered (memory item ${o.itemId}, inferred)` });
    }
    return yes.verdict === "run" ? { outcome: "run", mode: yes.mode, asked: true, ...(yes.outside ? { outside: /** @type {const} */ (true) } : {}) } : refused(yes);
  }
  /**
   * Permission for one of Filament's own tools that acts for the agent in a harness chat — the browser
   * (HarnessV4_AgentTools_Plan AT-D7): its calls judged by the session's switch as the loop's are (`judged`), the
   * permission card where it asks. With no turn of the chat running nothing stands for the person, and it is refused.
   * A refusal throws its reason as its message, and as `words` what the agent's model reads of it.
   * `asked`: it runs on the person's yes.
   * `signal`: the call's own, which withdraws its card: the agent no longer waits on the call, so no answer of the
   * person's runs it unseen.
   * @param {LiveTurn | null | undefined} turn @param {any} upstream @param {LoopCall[]} calls @param {string} what
   * @param {{ signal?: AbortSignal | null }} [o]
   * @returns {Promise<{ asked: boolean }>}
   */
  async permitCalls(turn, upstream, calls, what, { signal = null } = {}) {
    if (!turn || turn.done || !turn.permits)
      throw Object.assign(new Error("no turn of the harness chat runs to judge it, so Filament did not run it"), { code: -32000 });
    const agent = String(upstream?.name || upstream?.id || "the agent").replace(" (agent via ACP)", "");
    const j = await this.judged(turn, calls, { agent, what, call: null, signal });
    if (j.outcome === "run") return { asked: j.asked === true };
    const why = j.outcome === "refused" ? `${j.why} refused it` : j.outcome === "declined" ? "the person declined it" : "the question was not answered";
    // Its message the reason; `words`, what the agent's model reads of it, as the loop's reads it: a refusal in its own
    // words where it has them (Read-only's, TL-17), a no with the person's words in theirs.
    const words = j.outcome === "refused" && j.text ? j.text : j.outcome === "declined" && j.words ? declinedWords(j.words) : `Not run: ${why}.`;
    throw Object.assign(new Error(why), { code: -32000, words });
  }
  /**
   * What the session's switch would answer a request now, asking nobody and saying nothing — a browser batch's later
   * step, judged as its own call would be (AT-D7). "refuse" where no turn runs to judge it. A move of the switch it
   * sees stays the record's to say, with the next verdict that is (`peek`).
   * @param {LiveTurn | null | undefined} turn @param {LoopCall[]} calls @returns {"run" | "ask" | "refuse"}
   */
  judgeNow(turn, calls) {
    if (!turn || turn.done || !turn.permits) return "refuse";
    return /** @type {Permits} */ (turn.permits).judge(calls, String(turn.conv?.cwd || ""), { peek: true }).verdict;
  }
  /**
   * The session's permission mode now, as its switch stands — a command on another machine is judged in it there (the
   * owner's of 11-10). Null where no turn runs. @param {LiveTurn | null | undefined} turn @returns {string | null}
   */
  modeNow(turn) {
    if (!turn || turn.done || !turn.permits) return null;
    return /** @type {Permits} */ (turn.permits).mode();
  }
  /**
   * The session's ask or review rule that speaks for a request, whatever its mode, as describeRule says it — a command
   * on another machine asks the person on it first (the remote-agents plan's c-tools). Null where none does, or no turn
   * runs. @param {LiveTurn | null | undefined} turn @param {LoopCall[]} calls @returns {string | null}
   */
  rulesAsk(turn, calls) {
    if (!turn || turn.done || !turn.permits) return null;
    return /** @type {Permits} */ (turn.permits).rulesAsk?.(calls, String(turn.conv?.cwd || "")) ?? null;
  }
  /**
   * An agent's question Filament can't show anyone (it asks in a way the card doesn't draw): the agent hears `heard` at
   * once, and its turn's note says why — the log, with no turn running.
   * @param {LiveTurn | null | undefined} turn @param {string} asked @param {string} why @param {string} heard
   */
  unaskable(turn, asked, why, heard) {
    if (turn && !turn.done) noteUnasked(turn, asked, `Filament can't show it: ${why}`, heard);
    else this.log("info", `[bridge] an agent asked “${asked.slice(0, 80)}”, which Filament can't show (${why}); it heard “${heard}”`);
  }
  // Ask the chat client to run one of its tools; resolves with the parsed result from the client's next request. The
  // signal withdraws it: an action not handed out yet never is, and an answer that comes anyway settles nothing.
  /**
   * @param {LiveTurn} turn
   * @param {{ kind: string, call: { name: string, input: any } | null, parse?: ((text: string, isError: boolean) => any) | null,
   *   fireAndForget?: boolean, signal?: AbortSignal | null }} ask
   * @returns {Promise<any>}
   */
  askClient(turn, { kind, call, parse = null, fireAndForget = false, signal = null }) {
    if (!call)
      return Promise.reject(Object.assign(new Error("the client has no tool for this"), { code: -32000 }));
    /** @type {ClientAction} */
    const action = /** @type {any} */ ({
      id: newActionId(),
      kind,
      name: call.name,
      input: call.input,
      parse,
      createdAt: Date.now(),
      settled: false,
      handedOut: false,
    });
    action.promise = new Promise((res, rej) => {
      action.resolve = res;
      action.reject = rej;
    });
    if (fireAndForget) action.promise.catch(() => {});
    turn.request(action);
    if (signal) {
      const withdraw = () => turn.fail(action.id, Object.assign(new Error("the agent no longer waits for it"), { code: "CLIENT_ABANDONED" }));
      if (signal.aborted) withdraw();
      else {
        signal.addEventListener("abort", withdraw, { once: true });
        // Settled, it lets go: a signal made with AbortSignal.any is kept by Node while a listener waits on it.
        const off = () => signal.removeEventListener("abort", withdraw);
        action.promise.then(off, off);
      }
    }
    return action.promise;
  }
  /**
   * Permission for something Filament is about to do itself on the agent's behalf (a local write or command): in a
   * harness session the switch judges it as the loop's call (HarnessV3-ACP AC3-2); otherwise the upstream's policy.
   * `chat`: the agent's session is a harness chat's. With no turn of it running, nothing stands for the person's switch
   * and the upstream's policy is not theirs, so Filament does nothing for the agent (the bug report's P1).
   * → where the switch judged it, the fence Filament's hands keep its write, edit or delete to, as the loop's own write
   * (agent/turn.js `runHandFn`): the chat's folder, held to it but in Full access or on a yes to a change outside it
   * (A2b); null where the upstream's policy judged it, which knows no folder.
   * @param {LiveTurn | null | undefined} turn @param {any} upstream @param {string} kind @param {string} title
   * @param {{ chat?: boolean }} [o] @returns {Promise<import("../tools/local-hands.js").Fence | null>}
   */
  async permitLocal(turn, upstream, kind, title, { chat = false } = {}) {
    if (chat && (!turn || turn.done))
      throw Object.assign(new Error(`refused: no turn of the harness chat runs to judge it, so Filament did not ${describeToolCall({ kind, title })}`), { code: -32000 });
    const acp = this.latestAcp.get(upstream.id) || upstream.acp || {};
    const policy = this.policyOf(acp, upstream.id);
    const options = [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "reject", name: "Reject", kind: "reject_once" },
    ];
    const agentName = (upstream.name || upstream.id).replace(" (agent via ACP)", "");
    const calls = loopCalls({ kind, title }, upstream.id);
    if (turn?.permits && !turn.done && Array.isArray(calls)) {
      const j = await this.judged(turn, calls, { agent: agentName, what: `have Filament ${describeToolCall({ kind, title })}`, call: null });
      if (j.outcome === "run") return { root: String(turn.conv?.cwd || ""), fenced: j.mode !== "auto" && !j.outside };
      throw Object.assign(new Error(j.outcome === "refused" ? `refused: ${j.why} refused it` : j.outcome === "declined" ? "refused by the user" : "the question was not answered"), { code: -32000 });
    }
    // A read is no question `ask` puts to you, as the agent's own reads never are: it goes by allow-once, unsaid. A word
    // that is none of the policies asks for every request, a read too, and refuses it where nobody can be asked.
    const asks = askingPolicy(policy) && (policy !== "ask" || kind !== "read");
    if (asks && turn && !turn.done && turn.bridge !== "off" && turn.clientTools.has("ask")) {
      const question = `${agentName} wants Filament to ${describeToolCall({ kind, title })}. Allow it?`;
      try {
        const id = await this.askClient(turn, {
          kind: "permission",
          call: turn.clientTools.buildAsk({ question, header: "Permission", options }),
          parse: (t) => ClientToolset.parseAskAnswer(t, options, question, turn.clientTools.askShown(options)),
        });
        if (id !== "allow") throw new Error("refused by the user");
        return null;
      } catch (/** @type {any} */ e) {
        throw Object.assign(new Error(`refused: ${e.message}`), { code: -32000 });
      }
    }
    const d = choosePermission(policy === "ask" ? "allow-once" : policy, {
      toolCall: { kind, title },
      options,
    });
    if (d.outcome.optionId !== "allow")
      throw Object.assign(new Error(isPolicy(policy) ? `refused by Filament's permission policy (${policy})` : `refused by ${policyRefused(policy)}`), { code: -32000 });
    // Allowed once as the agent's own requests are when nobody can be asked, and said as theirs are (the bug
    // report's P2).
    if (asks && turn && !turn.done) noteUnanswerable(turn);
    return null;
  }
  // Time out actions the client never answered; forget turns that ended long ago.
  sweepTurns(now = Date.now()) {
    for (const [sid, t] of this.turns) {
      if (!t.done && t.detachedAt && t.waiting.length && now - t.detachedAt > t.clientWaitMs) {
        const n = t.abandon(
          `the client did not answer within ${Math.round(t.clientWaitMs / 60000)} min`,
          "CLIENT_TIMEOUT",
        );
        this.log(
          "warn",
          `[bridge] ${String(sid).slice(0, 8)}: ${n} client action(s) abandoned after ${Math.round((now - t.detachedAt) / 60000)} min without an answer`,
        );
      }
      if (t.done && now - (t.endedAt || t.startedAt) > 30 * 60_000) this.turns.delete(sid);
    }
  }
}

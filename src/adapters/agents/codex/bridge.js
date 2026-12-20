// @ts-check
// Codex through its app-server (HarnessV3-ACP AC2-1). One `codex app-server` per upstream, started on first use and
// closed when idle. A chat is a Codex thread, named in a session map that survives a restart: a new chat starts one
// (`thread/start`), a known one goes on in it, resumed when this process has not loaded it (`thread/resume`). A thread
// started for a chat with history is seeded from Filament's archive as history items (`thread/inject_items`). A turn
// is `turn/start`, read by ./items.js into the events every bridge speaks, so a Codex turn draws the cards a Claude
// turn draws. Codex's approvals are answered by the upstream's permission policy, which also sets Codex's own approval
// policy and sandbox — in a harness session by the session's switch (HarnessV3-ACP AC3-2), which sets the sandbox as
// each turn starts; Filament never sets up Codex's sandbox. The account, its plan's windows, its credits and reset
// credits come from Codex itself (`account/read`, `account/rateLimits/*`), in the one shape every agent's account
// takes (core/agent-limits.js): they go on each turn's record and to the server's store (HarnessV3-ACP AC3-6).
// Filament's standing context goes in a thread's developer instructions as it opens, and Filament's own tools — memory's,
// the task graph's — reach it as an MCP server in the thread's config (HarnessV3-ACP AC4). Only the app-server's stable
// API is used.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { pushNote, appendNotes } from "../../../core/notes.js";
import { SummaryRefusal } from "../../../core/failure.js";
import { limitsKey, withLifts } from "../../../core/tool-limits.js";
import { readToml } from "../../../core/toml.js";
import { estimateTokens } from "../../../core/tokens.js";
import { flattenMessages, isUserTurn } from "../../../core/wire/flatten.js";
import { ADDS_HEADER, ADDS_NOTHING_LINE, conversationKey } from "../../../core/conversation.js";
import { agentLaunchEnv, agentTitle, catalogueSignIn, signInAdvice } from "../../../core/catalogues.js";
import { CODEX_WAKES } from "../../../core/memory-channels-probed.js";
import { accountRecord, codexCredits, codexIdentity, codexMain, codexResetCredits, codexWindows, mergeWindows, sameIdentity } from "../../../core/agent-limits.js";
import { LiveTurn, TurnBridge, WAKE_IMAGES, addressGiven, addressKept, askingPolicy, describeToolCall, isPolicy, mcpAddress, noteUnanswerable, policyRefused, preToolDecision } from "../turn-bridge.js";
import { ENVELOPES_TOOL, MESSAGE_HEAD, STEER_HEAD, authoredPrompt, besideAgain, besidePrompt, compacted, contextFingerprint, contextUpdate, filamentMessage, givenNote, givenRecord, givenSays, givenTools, memoryChanges, notHeldIn, openedWith, ownRead, promptFor, readingFor, said, standingFor, standingText, nextPrompt, stateOf, steeringAgain } from "../context.js";
import { fromCodexQuestion, fromElicitation, toCodexQuestion, toElicitation } from "../asks.js";
import { ClientToolset } from "../client-bridge.js";
import { determineCwd, extractAttachments, findSession } from "../acp/bridge.js";
import { filamentsDoor } from "../acp/toolset.js";
import { modelLabels, typedName } from "../acp/negotiate.js";
import { countTaken, doorBlocks, missedTurns, modeBlocks, ownTurnsSeen, recounted, seenWithin, told, tookWithin } from "../acp/prompt.js";
import { addedBlocks } from "../../../core/added-folders.js";
import { toolsOffBlocks } from "../../../core/tools-off.js";
import { MCP_CHANGE_BLOCK, mcpChangeNote } from "../../../core/mcp-change.js";
import { COMPACTED_WORDS, EARLIER_WORDS, compactionOf, earlierTriesOf, lineOf, moveFor, owes, seenOf, takenInOwes } from "../compactions.js";
import { idleDropOp, idleStep } from "../idle.js";
import { pointerLeadOf } from "../../../core/pointer.js";
import { sessionSaves, writeWhole } from "../whole-file.js";
import { CodexProcess, codexProfile } from "./app-server.js";
import { CODEX_LIFTS, CODEX_SCHEMA_BYTES, codexServers, serversFor } from "../chat-servers.js";
import { PROBE_WAIT_MS, agentEnv } from "../agent-process.js";
import { createCodexReader, powershellCommand, readsOnly } from "./items.js";
import { CODEX_HOOK_MOST, FILAMENT_SERVER, codexHookAnswer, codexHookFlags, hookTrustOf } from "./hooks.js";

/** @typedef {import("../../../core/notes.js").Note} Note */
/**
 * A chat's thread, as the session map keeps it.
 * @typedef {{ sessionId: string, upstreamId: string, cwd: string, turns: number, lastUsed: number, idleMs: number,
 *   modelId: string | null, mode: string, title: string | null, seenUserTurns: number | null, policy: string | null,
 *   effort?: string | null, context?: { used: number, size?: number } | null, placed?: { at: number, hash: string },
 *   given?: import("../context.js").ContextState, toolsGraph?: boolean, toolsMemory?: boolean, toolsReport?: boolean, toolsAsksLead?: string, toolsLaunch?: string, toolsVisuals?: boolean, toolsArtifacts?: boolean, toolsThread?: boolean, toolsFlow?: boolean, toolsBrowser?: boolean, toolsSkills?: boolean, toolsSpace?: boolean, toolsOffNamed?: string[], toolsMcp?: string, toolsShape?: string | null, toolsDoor?: import("../../../core/ports.js").McpDoor | null,
 *   sessionPurpose?: "chat" | "worker" | "job", mcpToken?: string | null, basedOn?: number, before?: any, made?: boolean, fresh?: boolean, partial?: boolean, harness?: boolean,
 *   instructed?: import("../context.js").ContextState["sys"],
 *   opened?: any, chatServers?: string[], fenced?: boolean, ownAtDoor?: boolean, said?: { model: string, asked: string | null } | null,
 *   threadSpeed?: "standard" | "fast" | null, readOnlySaid?: boolean, mcpHeard?: string[] }} CodexConv
 *   `said`: the model the thread said it is on as it last opened, with the one it was asked for then.
 *   `readOnlySaid`: the chat was told that Codex works read-only in it (`#sandboxNote`).
 *   `partial`: the thread holds less than the chat, for good (../compactions.js `owes`).
 *   `given`: what the thread has of Filament's context; `instructed`: the blocks of it its newest open named in its
 *   instructions, which Codex rebuilds the thread's from as it compacts (`codexCompacted`). `toolsGraph`: whether it was given the task graph's tool as it
 *   last opened; `toolsMemory`, memory's tools (D4 of 11-01); `toolsReport`, a graph task's report (AC6-1); `toolsAsksLead`, the id of the team's worker whose ask_lead it was given before teams became orchestrators (the plan's p8), which opens it again once, "" for none; `toolsLaunch`, the
 *   word of what the session offered of Filament's sub-agents (HarnessV4_Tasks E12 step 2), "" for nothing;
 *   `toolsShape`, Codex's probed limits by name as the thread opened, which Filament's own tools are shaped for (core/tool-shape.js);
 *   `toolsDoor`, its door to the chat's servers at Filament's MCP door as it opened (http/mcp.js, s6 g-door);
 *   `toolsVisuals`, the visual tools (HarnessV4_Visuals_Plan E16); `toolsArtifacts`, the artifact tool
 *   (HarnessV4_Artifacts_Plan E18); `toolsThread`, the thread tool (app/threads.js); `toolsFlow`, the flow tool (OA3); `toolsBrowser`, the browser (HarnessV4_AgentTools_Plan AT-D7); `toolsSkills`, the skill tool (HarnessV4_Skills_Plan S1-1); `toolsSpace`, the space tool, its project's Space made and on (the owner's of 11-08, h3); `toolsMcp`, the chat's own MCP servers by their key
 *   (`chatKeyOf`, HarnessV4_Overnight_Plan OV-D18), "" for none. `mcpToken`: the
 *   token of the address of Filament's MCP server it was given then, which its record on disk leaves out
 *   (`keptThread`). `basedOn`: the chat's compaction it stands on; `before`: the
 *   thread from before that compaction, while an undo can bring it back (AC5-1). `made`: a thread Filament made, the
 *   fork Codex's own compaction keeps for Undo, deleted once let go (AC5-5). `fresh`: a thread Filament started that has
 *   not had the chat yet, which the next turn hands it (the bug report's L21). `harness`: a harness chat's, whose
 *   record outlives idleness (`idleStep`). `chatServers`: which of the servers it was opened with are the chat's own,
 *   which its record on disk leaves out (`keptThread`). `fenced`: another machine's agents' chat's (`theirsOff`).
 *   `ownAtDoor`: its last turn gave its upstream's own servers at Filament's door with the chat's (s6 g-agy), so a
 *   resume outside a turn gives none of them (`#openAgain`). `mcpHeard`: the chat's own servers, by name, its
 *   conversation last went by (TS-04): its record on disk keeps them, which hold no secret.
 */
/**
 * Codex compacted the thread: it keeps the user's messages whole, lets go of what Filament said beside them, and
 * rebuilds its instructions from those its newest open named.
 * @param {import("../context.js").ContextState} state @param {CodexConv} conv
 */
function codexCompacted(state, conv) {
  compacted(state);
  if (!conv.instructed) return;
  state.sys = stateOf({ sys: conv.instructed }).sys;
  delete state.left;
}

/** What steers of the blocks an open named (its role, the chat's goal and mode), as a word two opens are told apart by. @param {CodexConv["instructed"]} named */
const steeringOf = (named) =>
  Object.entries(named || {})
    .filter(([, h]) => h.steers)
    .map(([id, h]) => `${id}:${h.hash}`)
    .sort()
    .join(" ");

/** Filament's own server among the servers a thread is opened with, by its key in Codex's config. */
const OWN_SERVER = `mcp_servers.${FILAMENT_SERVER}`;
/**
 * Codex's feature that keeps a client's developer items through its compactions, held off in a thread given Filament's
 * context whatever the person's config says: what goes beside a prompt is for that prompt alone.
 */
const CODEX_BESIDE_GOES = Object.freeze({ "features.retain_client_developer_messages": false });
/**
 * A thread opened without the project's AGENTS.md, where the chat's instruction files are off (app/acp-turn.js
 * `instructionsOffNext`): Codex puts them in a thread as it starts it and as it compacts it, from its newest open's
 * config, so a loaded thread opened again with this keeps its bytes and its next compaction goes without them. Its
 * account folder's AGENTS.md stays, as no switch of its keeps that out (probed 12-17: `codex debug prompt-input` 0.163.0).
 */
const CODEX_DOCS_OFF = Object.freeze({ project_doc_max_bytes: 0 });
/**
 * The key of a thread's config that trusts hooks by their hash: Filament's own (codex/hooks.js), in a thread opened with
 * its server, beside the person's own trust, which it joins.
 */
const HOOKS_STATE = "hooks.state";
/** Whether a thread as its app-server holds it trusts Filament's hooks. @param {any} opened  what it was opened with */
const hooksIn = (opened) => !!opened?.config?.[HOOKS_STATE];
/**
 * Codex's own sub-agents (its multi_agent tools: spawn_agent, send_input, wait_agent and the rest), off as a thread
 * opens where Filament's agent tool or its team stands in for them (the owner's of 11-10: "have other agents stop from
 * spawning their sub agents"), as Claude Code's are (acp/toolset.js `CLAUDE_OWN_AGENTS`): its features, as `-c
 * features.<name>=false` sets them (read in Codex 0.163.0: `multi_agent` on by default, `multi_agent_v2` beside it).
 */
export const CODEX_OWN_AGENTS_OFF = Object.freeze({ "features.multi_agent": false, "features.multi_agent_v2": false });
/**
 * The thread config that holds back each kind of Codex's own tools Filament's stand in for, as Codex 0.163.0's source
 * reads it (rust-v0.163.0) and the parity probe's `heldBack` verified with no model called (`tools.held.<kind>`):
 * - its sub-agents (all six of multi_agent v2's): `agents.enabled` false is config/mod.rs `multi_agent_version_override`'s
 *   Disabled, ahead of the version its model asks for — the features alone left a model on v2 with them — and
 *   `multi_agent_v2` off, which would override it;
 * - its wakes (sleep): the `sleep_tool` feature, spec_plan.rs's gate on it;
 * - its asks (request_user_input and its async twin): `tools.experimental_request_user_input.enabled`.
 */
export const CODEX_HOLDS = Object.freeze({
  subagents: Object.freeze({ ...CODEX_OWN_AGENTS_OFF, "agents.enabled": false }),
  wakes: Object.freeze({ "features.sleep_tool": false }),
  ask: Object.freeze({ "tools.experimental_request_user_input.enabled": false }),
});
/**
 * Codex's own tools by the loop's switch that stands for them (k13, the parity contract's SS-28), as Claude Code's are
 * (acp/toolset.js `CLAUDE_HELD_FOR`): a chat whose person switched one off has its thread opened without them, and its
 * standing context names them. Each with the config that holds them back, verified as `CODEX_HOLDS` is (the parity
 * probe's `heldBack`, `tools.held.switch.<name>`): its questions as a sub-agent goes without them, its web search by
 * its top-level `web_search` mode (protocol config_types.rs `WebSearchMode::Disabled`). Its shell and its patches are
 * its only hands, which no switch takes from it; its plan tool is off unless the person's own config turns it on.
 */
export const CODEX_HELD_FOR = Object.freeze({
  ask: Object.freeze({ tools: Object.freeze(["request_user_input", "request_user_input_async"]), config: CODEX_HOLDS.ask }),
  web_search: Object.freeze({ tools: Object.freeze(["web_search"]), config: Object.freeze({ web_search: "disabled" }) }),
});
/**
 * The loop's switches whose flip opens a thread again (`toolsMoved` below), its prompt cache written anew, so the print
 * asks first (k13, agent/prefix.js): the visuals', the artifacts', the thread and flow tools' and the project's
 * Space. Codex keeps its own tools, whatever the loop's hands, and Filament's checklist with the plan for now. And what
 * of Filament's the thread is given whose coming or going opens it again (k19, prefix.js `AGENT_GIVES`): the browser,
 * memory's tools and the skill tool.
 */
export const CODEX_SESSION_SWITCHES = Object.freeze(["show_visual", "artifact", "space", "flow", "thread", "browser", "memory", "skill"]);
/** @typedef {keyof typeof CODEX_HOLDS} CodexHeld */
/** Each kind of Codex's own tools held back, as a thread's record says it. @type {Record<CodexHeld, string>} */
const HELD_WORDS = Object.freeze({ subagents: "sub-agents", wakes: "sleep", ask: "question to the person" });
/**
 * The kinds of Codex's own tools a thread was opened holding back: those whose config it was opened with whole.
 * @param {any} opened  what it was opened with @returns {CodexHeld[]}
 */
const heldIn = (opened) => /** @type {CodexHeld[]} */ (Object.keys(CODEX_HOLDS)).filter((k) => Object.entries(CODEX_HOLDS[k]).every(([key, v]) => opened?.config?.[key] === v));
/** Whether a thread was opened without Codex's own sub-agents. @param {any} opened  what it was opened with */
const ownOffIn = (opened) => heldIn(opened).includes("subagents");
/** Every config key that holds back Codex's own tools, for Filament's tools or by a switch of the person's. */
const HOLD_KEYS = Object.freeze([...new Set([...Object.values(CODEX_HOLDS), ...Object.values(CODEX_HELD_FOR).map((h) => h.config)].flatMap((c) => Object.keys(c)))]);
/** Whether `config` holds `part` whole. @param {Record<string, unknown>} part @param {Record<string, unknown> | undefined} config */
const holdsWhole = (part, config) => Object.entries(part).every(([k, v]) => config?.[k] === v);
/**
 * What of Codex's own a config holds back, in the record's words: each kind by its name, the tools of a switch that no
 * kind holds by its tools'. @param {Record<string, unknown> | undefined} config
 */
const heldSaid = (config) => {
  const kinds = /** @type {CodexHeld[]} */ (Object.keys(CODEX_HOLDS)).filter((k) => holdsWhole(CODEX_HOLDS[k], config));
  const tools = Object.values(CODEX_HELD_FOR).filter((h) => holdsWhole(h.config, config) && !kinds.some((k) => CODEX_HOLDS[k] === h.config)).flatMap((h) => h.tools);
  return [...kinds.map((k) => HELD_WORDS[k]), ...tools].join(", ") || "nothing";
};
const workerHistoryProblem = "Shared Codex history is blocked by default. In Settings › Coding agents › Codex, choose Set up private workers for new workers or Share worker history to allow workers in Recents.";
/** @param {Record<string, unknown>} env */
const codexHome = (env) => {
  const key = process.platform === "win32" ? Object.keys(env).findLast((k) => k.toUpperCase() === "CODEX_HOME") : "CODEX_HOME";
  return key ? String(env[key] ?? "").trim() : "";
};
/** A candidate for separate storage. The bridge checks the actual folders again before sending.
 * @param {any} upstream @param {readonly any[]} upstreams */
const workerProfile = (upstream, upstreams) => {
  const home = String(upstream.acp?.home || "").trim();
  if (!home || !isAbsolute(home) || codexHome(agentLaunchEnv(upstream)) !== home) return null;
  const usual = join(homedir(), ".codex");
  const personal = String(process.env.CODEX_HOME || "").trim() || usual;
  const others = new Set([usual, personal]);
  for (const peer of upstreams) {
    if (peer.type !== "codex" || peer.id === upstream.id) continue;
    const folder = codexHome(agentLaunchEnv(peer));
    if (folder) others.add(folder);
  }
  for (const dir of others) if (!relative(home, dir)) return null;
  return { home, others: [...others] };
};
/** @param {ReturnType<typeof workerProfile>} candidate */
async function separateFolder(candidate) {
  if (!candidate) return null;
  const [profile, ...ordinary] = await Promise.all([
    realpath(candidate.home).catch(() => null),
    ...candidate.others.map((dir) => realpath(dir).catch((e) => e.code === "ENOENT" ? dir : null)),
  ]);
  return profile && ordinary.every((dir) => dir && relative(profile, dir)) ? profile : null;
}

const profileChanged = () => Object.assign(new Error("The Codex profile changed. Reconnect this account before running a worker."), { code: "WORKER_HISTORY_BLOCKED" });
/** The CODEX_HOME the upstream's process reads: its own, else the person's. @param {any} upstream */
const codexHomeOf = (upstream) => codexHome(agentLaunchEnv(upstream)) || String(process.env.CODEX_HOME || "").trim() || join(homedir(), ".codex");
/** The person's own Codex config: its `config.toml`, in the CODEX_HOME the upstream's process reads. @param {any} upstream */
const codexConfigFile = (upstream) => join(codexHomeOf(upstream), "config.toml");
/**
 * The servers of the person's own Codex config (`codexConfigFile`), switched off by name for a thread of another
 * machine's agents' chat (app/acp-turn.js `fenced`): Codex starts them for any thread it opens, and an `enabled` key of
 * each turns one off however Codex lays a thread's config over its own. A file that is there but cannot be read refuses
 * the thread in words, as its servers would start unseen. `ownGiven`: the thread is given Filament's own server, whose
 * name a server of theirs of that name gives way to.
 * @param {any} upstream @param {boolean} ownGiven
 * @returns {Record<string, false>}
 */
function theirsOff(upstream, ownGiven) {
  const file = codexConfigFile(upstream);
  let doc;
  try {
    doc = readToml(readFileSync(file, "utf8"));
  } catch (/** @type {any} */ e) {
    if (e?.code === "ENOENT") return {};
    throw new Error(`Codex's config (${file}) could not be read, so the MCP servers it names could not be kept from another machine's agents' chat: ${String(e?.message || e).slice(0, 160)}`);
  }
  const named = doc.mcp_servers && typeof doc.mcp_servers === "object" && !Array.isArray(doc.mcp_servers) ? Object.keys(doc.mcp_servers) : [];
  return Object.fromEntries(named.filter((n) => !ownGiven || `mcp_servers.${n}` !== OWN_SERVER).map((n) => [`mcp_servers.${n}.enabled`, /** @type {false} */ (false)]));
}
/**
 * What is said to point a provider built into Codex at another address: a variable it starts with, and a key at the
 * top of its config (the review of 11-11 names them; nothing of this repository shows Codex reading either, and no drive
 * did). Filament reads them only to say on a turn's record that such a provider cannot carry its ask (`addsNothingAt`).
 */
const BUILT_IN_ADDRESS = Object.freeze({ variable: "OPENAI_BASE_URL", key: "openai_base_url" });
/**
 * Filament's ask to add nothing (proxy-twice, core/conversation.js `addsNothing`) as a header of each provider of the
 * person's own Codex config (`codexConfigFile`) whose address is Filament's door, as Settings › Connect sets one up: a
 * thread's model calls that come back through the door get none of Filament's additions again, its memory, context and
 * tools given it already. A key of the thread's config each (`asks`), the provider's own headers kept beside it; a
 * provider elsewhere is given nothing, and one whose headers name the ask already keeps its own, as Claude Code's do
 * (acp/toolset.js `withAddsNothing`). A provider whose name holds a dot is left out, as a dotted key cannot name it.
 * `door`: whether an address is Filament's (acp/toolset.js `filamentsDoor`: any place Filament is reached at, as the
 * address Settings › Connect writes is the one its page was opened at); nothing is weighed where it is not known.
 * `unread`: the file is there and could not be read, with why — its providers go unasked, and the turn's record says so;
 * a file that is not there has none to ask. `builtIn`: what points a provider built into Codex at Filament's door
 * (`BUILT_IN_ADDRESS`), each in words: such a provider has no entry among the config's own, and Filament knows no key
 * of a thread's config that gives it a header, so it is left unasked and the record says that too.
 * @param {any} upstream @param {((url: string) => boolean) | null} door
 * @returns {{ asks: Record<string, string>, unread: string | null, builtIn: string[] }}
 */
function addsNothingAt(upstream, door) {
  if (!door) return { asks: {}, unread: null, builtIn: [] };
  const file = codexConfigFile(upstream);
  /** @type {Record<string, any>} */
  let doc = {};
  let unread = null;
  try {
    doc = readToml(readFileSync(file, "utf8"));
  } catch (/** @type {any} */ e) {
    if (e?.code !== "ENOENT") unread = `its config (${file}) could not be read (${String(e?.message || e).slice(0, 160)})`;
  }
  const providers = doc.model_providers && typeof doc.model_providers === "object" && !Array.isArray(doc.model_providers) ? doc.model_providers : {};
  /** @param {unknown} h */
  const names = (h) => (h && typeof h === "object" ? Object.keys(h) : []).some((k) => k.toLowerCase() === ADDS_HEADER);
  const asks = Object.fromEntries(
    Object.entries(providers)
      .filter(([id, p]) => !id.includes(".") && typeof p?.base_url === "string" && door(p.base_url) && !names(p.http_headers) && !names(p.env_http_headers))
      .map(([id]) => [`model_providers.${id}.http_headers.${ADDS_HEADER}`, "none"]),
  );
  // The variable as Codex starts with it: its launch's, else the one it inherits unless its upstream takes it out, its
  // name in any case on Windows.
  const started = agentEnv(agentLaunchEnv(upstream), upstream.acp?.envRemove).env;
  const variable = process.platform === "win32" ? Object.entries(started).find(([k]) => k.toUpperCase() === BUILT_IN_ADDRESS.variable)?.[1] : started[BUILT_IN_ADDRESS.variable];
  const key = doc[BUILT_IN_ADDRESS.key];
  const builtIn = [
    ...(typeof variable === "string" && door(variable) ? [`${BUILT_IN_ADDRESS.variable} in its environment`] : []),
    ...(typeof key === "string" && door(key) ? [`${BUILT_IN_ADDRESS.key} in its config (${file})`] : []),
  ];
  return { asks, unread, builtIn };
}
/** Whether a key of a thread's config is Filament's ask of a provider (`addsNothingAt`). @param {string} k */
const askKey = (k) => k.startsWith("model_providers.") && k.endsWith(`.http_headers.${ADDS_HEADER}`);
/**
 * A thread's record as written to disk: of the MCP servers it was opened with, Filament's own alone, by its address
 * without its token, the thread's capability (`addressKept`); the record holds no token either. The chat's own servers
 * (HarnessV4_Overnight_Plan OV-D18) and the upstream's own (`acp.mcpServers`), whose env and headers may carry a
 * secret, are left out. A thread resumed from it after a restart (`#openAgain`) is given its upstream's servers again
 * from the configuration and Filament's own a new token; it has none of the chat's, and the chat's next turn opens it
 * again with them (its `toolsMcp` kept empty).
 * @param {CodexConv} c
 * @returns {CodexConv}
 */
const keptThread = (c) => {
  const names = Array.isArray(c.chatServers) ? c.chatServers : [];
  const { mcpToken: _token, ...rest } = c;
  const before = c.before ? keptThread(c.before) : c.before;
  if (!c.opened?.config) return { ...rest, before };
  const config = Object.fromEntries(
    Object.entries(c.opened.config)
      .filter(([k]) => k === OWN_SERVER || !k.startsWith("mcp_servers."))
      .map(([k, v]) => [k, k === OWN_SERVER && typeof v?.url === "string" ? { ...v, url: addressKept(v.url) } : v]),
  );
  return { ...rest, before, opened: { ...c.opened, config }, ...(names.length ? { toolsMcp: "", chatServers: [] } : {}) };
};
/**
 * What Codex says of the account it runs on: who (`none` when signed out), its plan's windows, its credits and reset
 * credits, why it last stopped, and when that was last heard.
 * @typedef {{ identity: import("../../../core/agent-limits.js").Identity,
 *   windows: import("../../../core/agent-limits.js").PlanWindow[],
 *   credits: import("../../../core/agent-limits.js").Credits | null,
 *   resetCredits: import("../../../core/agent-limits.js").ResetCredits | null, reached: string | null,
 *   at: number }} CodexAccount
 */

/** How long a model list is kept before Codex is asked again. */
const MODELS_TTL = 3600_000;
/**
 * How long Codex lets one call of Filament's tools run (its server entry's `tool_timeout_sec`, Codex's own config): the
 * agent's wait for its sub-agents answers within it (HarnessV3-ACP AC6-4).
 */
const TOOL_TIMEOUT_SEC = 600;
/**
 * What Filament's server entry asks of how Codex offers its tools (TL-03): loaded up front, never left to a search of
 * its tools (codex-rs 0.163 spec_plan.rs: a server's `omit_tools_from` takes the deferred surface away, so its tools are
 * direct, in code mode too). The parity probe reads that it holds (`ownPrompt`, the trait `tools.upfrontByConfig`). A
 * Codex before it reads no such key, and leaves them deferred.
 */
export const CODEX_UPFRONT = Object.freeze({ omit_tools_from: Object.freeze(["deferred"]) });
/**
 * The longest Codex's hook waits for the turn's reader to read what Codex says first, on its stream (`#hookReadUp`): as
 * long as a call over MCP waits to see its call (agent-run.js `CALL_SEEN_MS`).
 */
const CALL_END_MS = 2000;
const short = (/** @type {unknown} */ id) => String(id || "").slice(0, 8);
/** The words an approval question is phrased for, by what Codex asks. */
const ASKS = /** @type {const} */ (["command", "file", "permissions"]);
/**
 * What Codex asks before one of an MCP server's tools runs (its `mcp_tool_call` approval): the server, the tool by the
 * name its question says, and the arguments. A question Codex words otherwise (an app's) names the tool by its title.
 * @param {any} params
 */
function mcpToolAsked(params) {
  const meta = params._meta;
  const tool = /to run tool "(.+)"\?$/.exec(String(params.message || ""))?.[1] || String(meta.tool_title || "a tool");
  return { server: String(params.serverName || ""), tool, input: meta.tool_params && typeof meta.tool_params === "object" ? meta.tool_params : {} };
}
/**
 * Codex's ways to sign in (HarnessV3-ACP AC3-7): ChatGPT's page, which returns to this computer, a code typed on that
 * page in another computer's browser, and an OpenAI API key pasted here (the review of 11-10: someone with a key alone
 * could not sign in), which Codex keeps in its own folder.
 * @type {import("../../../core/ports.js").SignInWay[]}
 */
const CODEX_WAYS = [
  { id: "chatgpt", name: "ChatGPT", description: "Sign in on ChatGPT's page, in this computer's browser", kind: "browser" },
  { id: "chatgpt-code", name: "ChatGPT on another device", description: "For a browser on another computer: open ChatGPT's page there and type the code it shows here", kind: "browser", far: true },
  { id: "api-key", name: "OpenAI API key", description: "Paste a key from your OpenAI account: Codex keeps it in its own folder, and Filament keeps none", kind: "key", label: "OpenAI API key" },
];
/**
 * Codex's own CLI sign-in, `codex login`, for where its app-server can't start: the catalogue's (the configured
 * program, with the options before its `app-server` kept, in the account's folder).
 * @param {any} u
 * @returns {import("../../../core/ports.js").SignInWay}
 */
function codexLogin(u) {
  const own = /** @type {NonNullable<ReturnType<typeof catalogueSignIn>>} */ (catalogueSignIn(u));
  return { id: "cli", description: "Its own CLI's sign-in, in a terminal", kind: "terminal", ...own };
}

/**
 * Filament's permission policy as Codex's own approval policy and sandbox. `allow-all` needs no approvals and has full
 * access. `read-only` and `reject` keep Codex read-only and bring Filament every command Codex does not know to be safe,
 * and so does a word that is none of the policies, which lets nothing be written unasked (`askingPolicy`). `allow-once`
 * and `ask` let it write in the project folder where its sandbox is set up (Codex itself makes that read-only where it
 * is not, as on Windows until the person sets it up) and bring Filament anything else.
 * @param {string} policy
 * @returns {{ approvalPolicy: "never" | "untrusted", sandbox: "danger-full-access" | "read-only" | "workspace-write" }}
 */
export function codexPolicy(policy) {
  if (policy === "allow-all") return { approvalPolicy: "never", sandbox: "danger-full-access" };
  if (policy === "read-only" || policy === "reject" || !isPolicy(policy)) return { approvalPolicy: "untrusted", sandbox: "read-only" };
  return { approvalPolicy: "untrusted", sandbox: "workspace-write" };
}

/**
 * The session's switch as Codex's approval policy and sandbox (HarnessV3-ACP AC3-2): Codex asks Filament before each
 * change and each command it does not know to be safe, in every mode, so the session's rules hold in auto too; the
 * sandbox follows the mode — read-only's reads only, auto's full access, the project folder's otherwise.
 * @param {string} mode  the switch's mode as the turn starts
 * @returns {{ approvalPolicy: "untrusted", sandbox: "danger-full-access" | "read-only" | "workspace-write" }}
 */
const switchPolicy = (mode) => ({ approvalPolicy: "untrusted", sandbox: mode === "read-only" ? "read-only" : mode === "auto" ? "danger-full-access" : "workspace-write" });

/**
 * Said to Codex as a thread opens under a switch that only reads, on Windows. Codex reads through its shell, which is
 * PowerShell there; Filament judges each script before it runs (adapters/tools/read-only-powershell.js: cmdlets that
 * read and literal Git reads), and Codex tells its model only that a refused one was rejected — never why, nor what would run.
 */
export const READS_ON_WINDOWS =
  "This session only reads, and Filament judges each command before it runs. In PowerShell use Get-Content, Get-ChildItem, Select-String, Select-Object, Measure-Object, Sort-Object, Get-Item, Test-Path, Resolve-Path and Get-Location, on any path but Filament's data folder, credentials folders and secret files outside the working folder. In the repository root, try git status, git diff --stat or git log -5 --oneline with literal arguments. Other programs (rg, node, python) and writes are refused. A refusal reaches you as rejected by the user even when nobody was asked.";

/** A sandbox mode as the policy object a turn takes, and as a thread reports it. @param {string} mode */
const sandboxPolicy = (mode) =>
  mode === "danger-full-access"
    ? { type: "dangerFullAccess" }
    : mode === "read-only"
      ? { type: "readOnly", networkAccess: false }
      : { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };

/** A thread setting describes the default only. Neither the listing nor the turn result proves what was served.
 * @param {unknown} tier @returns {"fast" | "standard" | null} */
const speedOf = (tier) => tier === "priority" ? "fast" : tier === "default" ? "standard" : null;

/** The stable turn/start override was verified from 0.163.0. Use the actual handshake, never the profile fallback.
 * @param {string} version @param {any} item @returns {import("../../../core/routing.js").CodexSpeedOffer} */
function speedOffer(version, item) {
  const supported = Number(/^0\.(\d+)\.\d+$/.exec(version)?.[1]) >= 163;
  const fast = supported && Array.isArray(item?.serviceTiers) && item.serviceTiers.some((/** @type {any} */ t) => t?.id === "priority");
  const def = speedOf(item?.defaultServiceTier);
  return { supported, fast, default: def === "fast" && !fast ? null : def };
}

/** @param {string} message @param {boolean} [beforePrompt] */
const speedUnavailable = (message, beforePrompt = false) => Object.assign(new Error(message), { code: "CODEX_SPEED_UNAVAILABLE", beforePrompt });

/** @param {string} version @param {any[]} items @param {string | null} model */
function offerFor(version, items, model) {
  return speedOffer(version, items.find((m) => m?.id && !m.hidden && (model ? model === (m.model || m.id) : m.isDefault)));
}

/** Only turn/start takes this override. Setting serviceTier would also change future turns.
 * @param {string} choice @param {import("../../../core/routing.js").CodexSpeedOffer} offer */
function speedForTurn(choice, offer) {
  if (choice === "inherit") return {};
  if (!offer.supported)
    throw speedUnavailable("This Codex version cannot confirm per-turn speed support. Update Codex or set Speed to Inherit.", true);
  if (choice === "standard") return { serviceTierForTurn: "default" };
  if (choice !== "fast" || !offer.fast)
    throw speedUnavailable("Codex did not offer Fast for this model on this account. Refresh its models or choose Standard or Inherit.", true);
  return { serviceTierForTurn: "priority" };
}

/** The names a client can ask for: each model, and each model with an effort it takes. @param {any[]} items */
export function expandCodexModels(items) {
  /** @type {string[]} */
  const names = [];
  for (const m of items || []) {
    if (!m?.id || m.hidden) continue;
    names.push(String(m.id));
    for (const e of m.supportedReasoningEfforts || []) if (e?.reasoningEffort) names.push(`${m.id}-${e.reasoningEffort}`);
  }
  return [...new Set(names)];
}

/**
 * A model name from the route (`gpt-6-astra`, `gpt-6-astra-high`, `auto`) as Codex's model and effort. `auto`, or a
 * name Codex does not offer, leaves the model to Codex (its default); an effort the model does not take is left out.
 * Each says so: a line for the record, or a note the person may be told — always told when they typed the name on the
 * upstream's card (`typed`, its `models`: HarnessV4_Tasks E9).
 * @param {string} modelId @param {string | null} effort @param {any[]} items @param {readonly string[]} [typed]
 * @returns {{ model: string | null, effort: string | null, notes: (string | Note)[] }}
 */
export function selectCodexModel(modelId, effort, items, typed = []) {
  /** @type {(string | Note)[]} */
  const notes = [];
  const list = (Array.isArray(items) ? items : []).filter((m) => m?.id && !m.hidden);
  const wanted = String(modelId || "").trim();
  const def = list.find((m) => m.isDefault) || null;
  /** @param {any} m @returns {string[]} */
  const effortsOf = (m) => (m?.supportedReasoningEfforts || []).map((/** @type {any} */ e) => String(e?.reasoningEffort || "")).filter(Boolean);
  /** The effort, when the model takes it. @param {any} m @param {string | null} e */
  const take = (m, e) => {
    if (!e || !m) return e || null;
    if (effortsOf(m).includes(e)) return e;
    const offers = effortsOf(m);
    notes.push({ kind: "effort-not-applied", effort: e, reason: offers.length ? `${m.id} offers ${offers.join("/")}` : `${m.id} has no effort setting` });
    return null;
  };
  /** @param {any} m @param {string | null} e */
  const say = (m, e) => `codex: model ${m.id}${e ? ` (effort ${e})` : ""}`;
  if (!wanted || /^(auto|default)$/i.test(wanted)) {
    const e = take(def, effort);
    notes.push(def ? `${say(def, e)}, Codex's default` : "codex: model Codex's default");
    return { model: null, effort: e, notes };
  }
  if (!list.length) {
    notes.push(`codex: model ${wanted} (model list unavailable; sent as is)`);
    return { model: wanted, effort: effort || null, notes };
  }
  const exact = list.find((m) => m.id === wanted || m.model === wanted);
  if (exact) {
    const e = take(exact, effort);
    notes.push(say(exact, e));
    return { model: String(exact.model || exact.id), effort: e, notes };
  }
  // `<model>-<effort>`: the longest model id the name begins with, and an effort that model takes.
  const base = list.filter((m) => wanted.startsWith(`${m.id}-`)).sort((a, b) => b.id.length - a.id.length)[0];
  const suffix = base ? wanted.slice(base.id.length + 1) : "";
  if (base && effortsOf(base).includes(suffix)) {
    notes.push(say(base, suffix));
    return { model: String(base.model || base.id), effort: suffix, notes };
  }
  const e = take(def, effort);
  // A typed name, whatever effort Filament left on the id (acp/negotiate.js `typedName`): named without it.
  const card = typedName(wanted, typed);
  notes.push({ kind: "model-not-offered", model: card ? wanted.slice(0, card.length) : wanted, offers: list.map((m) => String(m.id)), keeping: def ? String(def.id) : "Codex's default", ...(card ? { typed: true } : {}) });
  return { model: null, effort: e, notes };
}

/**
 * A failed turn's error, as an Error the failure reader sorts (acp/failures.js reads `data.errorKind`): Codex's own
 * kind (`codexErrorInfo`), a word or an object named by its one key.
 * @param {any} err
 */
export function codexError(err) {
  const info = err?.codexErrorInfo;
  const kind = typeof info === "string" ? info : info && typeof info === "object" ? Object.keys(info)[0] || "" : "";
  const details = typeof err?.additionalDetails === "string" ? err.additionalDetails.trim() : "";
  const words = String(err?.message || "Codex's turn failed");
  return Object.assign(new Error(details ? `${words}: ${details}` : words), { code: "CODEX_TURN", data: { errorKind: kind } });
}

/**
 * An app-server whose handshake failed, in words that say what to do: a program that could not be run is an install to
 * do; Codex that ran and stopped said why, in its own words.
 * @param {CodexProcess} proc @param {any} e
 */
function startError(proc, e) {
  const unrun = !!proc.exitInfo && "error" in proc.exitInfo;
  return Object.assign(
    new Error(
      unrun
        ? `Codex could not be run (${e.message}). Install it with \`npm install -g @openai/codex\`, or set the upstream's command, then try again.`
        : `Codex's app-server did not start: ${e.message}. Run \`codex app-server\` in a terminal to see its whole message.`,
    ),
    { code: "CODEX_START" },
  );
}

/**
 * A message of the client's history as an item of Codex's history, in the words every reader but the agent's session
 * they were said to reads (flatten.js `shared`). @param {{ role: string, text: string, shared?: string }} m
 */
const historyItem = (m) =>
  m.role === "assistant"
    ? { type: "message", role: "assistant", content: [{ type: "output_text", text: m.text }] }
    : { type: "message", role: "user", content: [{ type: "input_text", text: m.shared ?? m.text }] };
/** Filament's own words as an item of Codex's history: the developer's, which its compaction lets go of. @param {string} text */
const developerItem = (text) => ({ type: "message", role: "developer", content: [{ type: "input_text", text }] });

/** Split only after counting the original turns, including the ones a developer item takes whole. @param {any} m */
function historyItems(m) {
  if (!m.authored) return m.shared === "" ? [] : [historyItem(m)];
  const { filament, person } = m.authored;
  return [...(filament.length ? [developerItem(filamentMessage(filament))] : []), ...(person ? [historyItem({ role: "user", text: person })] : [])];
}

export class CodexBridge extends TurnBridge {
  /** Pictures interrupted after the notice was accepted, only for this live thread.
   * @type {WeakMap<CodexConv, import("../turn-bridge.js").SteerImage[]>} */
  #pictures = new WeakMap();

  /** @param {{ log?: (level: string, msg: string) => void, stateFile?: string | null, profiles?: { put: (id: string, p: any) => void } | null, upstreams?: () => readonly any[] }} [o] */
  constructor({ log = () => {}, stateFile = null, profiles = null, upstreams } = {}) {
    super({ log });
    this.upstreams = upstreams;
    this.stateFile = stateFile;
    /** Where Codex's profile is kept, beside the ACP agents' (the ACP bridge's store). */
    this.profiles = profiles;
    /** @type {Map<string, CodexConv>} conversation key -> its thread */
    this.convs = new Map();
    /** @type {Map<string, CodexProcess>} upstream id -> its app-server */
    this.procs = new Map();
    /** @type {Map<string, CodexAccount>} upstream id -> its account, as Codex last said */
    this.accounts = new Map();
    /**
     * MCP token -> where Filament's tools stand, while a thread opens with it: Codex connects to its MCP servers as the
     * thread starts or resumes, before the thread is the chat's. `confined`: the opening turn's caller reaches its own
     * project's sessions alone; `by` and `space`, the sub-agent it is and a card without the Space; `held`, Codex's own
     * sub-agents off beside Filament's. @type {Map<string, { cwd: string, upstream: any, chain: string | null, results?: string | null, graph: boolean, report: boolean, launch: boolean, held?: boolean, visuals?: boolean, artifacts?: boolean, thread?: boolean, flow?: boolean, browser?: boolean, skills?: boolean, leftOut?: boolean, confined: boolean, by?: any, space?: boolean, shape?: string | null, door?: import("../../../core/ports.js").McpDoor | null, at: number }>}
     */
    this.pendingMcp = new Map();
    /**
     * What the door to a thread's chat servers reaches, in words for its context (http/mcp.js `doorWords`, s6 g-door):
     * the server sets it. @type {(door: import("../../../core/ports.js").McpDoor | null | undefined) => Promise<string | null>}
     */
    this.toolDoorFor = async () => null;
    /**
     * Upstream id -> the key of a reset credit being spent, kept until Codex says how it went: a second press after a
     * timeout is the same attempt, never a second credit. @type {Map<string, string>}
     */
    this.resetKeys = new Map();
    /**
     * Upstream id -> the ChatGPT sign-in under way in its app-server (HarnessV3-ACP AC3-7): Codex's id for it, the
     * app-server running it, and how its waiter is told it ended.
     * @type {Map<string, { loginId: string, proc: CodexProcess, end: (r: { ok: boolean, error: string | null }) => void }>}
     */
    this.logins = new Map();
    /** @type {Map<string, { at: number, items: any[], names: string[], labels: Record<string, import("../../../core/ports.js").ModelLabel>, caps: Record<string, import("../../../core/routing.js").DiscoveredCaps> }>} */
    this.modelCache = new Map();
    /** @type {((id: string, caps: Record<string, import("../../../core/routing.js").DiscoveredCaps> | null) => void) | null} */
    this.onOffers = null;
    /** The last 200 approval decisions, for the Agents page. @type {any[]} */
    this.permissionLog = [];
    /** The turns being read now. @type {Set<{ proc: CodexProcess, reader: ReturnType<typeof createCodexReader>, turn: LiveTurn }>} */
    this.readers = new Set();
    /** Fork thread -> its reader, while Codex writes Filament's summary in it (HarnessV3-ACP AC5-4). @type {Map<string, ReturnType<typeof createCodexReader>>} */
    this.summaries = new Map();
    /** The chats a summary is being written for: Filament's tools refuse their calls meanwhile (AC5-4). @type {Set<CodexConv>} */
    this.writing = new Set();
    /** Fork thread -> its reader, while it weighs the person's note beside a running turn (k16, `#weighFork`). @type {Map<string, ReturnType<typeof createCodexReader>>} */
    this.weighs = new Map();
    /** The address each weighing fork was given, by its token: its chat's thread and the turn it was forked under (`#weighAt`). @type {Map<string, { conv: CodexConv, parent: LiveTurn | null }>} */
    this.weighing = new Map();
    /** A chat's thread -> what reads it while Codex compacts it, asked to (HarnessV3-ACP AC5-5). @type {Map<string, { read: (method: string, params: any) => void }>} */
    this.compacting = new Map();
    /** The archive's version of a chat, for seeding a new thread (the server's hook; null without memory). */
    /** @type {((args: any, opts: any) => any) | null} */
    this.archivedTranscript = null;
    /** Agent lifecycle as durable operations (the server's hook). @type {((title: string, opts?: any) => void) | null} */
    this.onOp = null;
    /**
     * Where Filament is reached (the server's hook, its `ownPlaces`): every port it listens on, this machine's names and
     * addresses, where Tailscale serves it. A provider of Codex's config at any of them is Filament's door
     * (`addsNothingAt`). Without it, only the address a turn was given Filament's own server at is known.
     * @type {(() => { ports: number[], names: string[], origins: string[] }) | null}
     */
    this.ownPlaces = null;
    this.#load();
    this.timer = setInterval(() => this.sweep(), 60000);
    this.timer.unref?.();
  }

  #load() {
    if (!this.stateFile) return;
    try {
      const j = JSON.parse(readFileSync(this.stateFile, "utf8"));
      for (const [k, c] of Object.entries(j.conversations || {})) this.convs.set(k, /** @type {CodexConv} */ (c));
    } catch (/** @type {any} */ e) {
      if (e?.code !== "ENOENT") this.log("warn", `[codex] could not restore the thread map from ${this.stateFile} (${e.message}); every chat starts a new thread`);
    }
  }
  #saves = sessionSaves(() => this.#write());
  #save() {
    if (this.stateFile) this.#saves.save();
  }
  finishSaves() {
    return this.#saves.close();
  }
  /**
   * Write the thread map now, a save still waiting with it. → once a write that holds it is in place, or failed, which
   * the log says; it never rejects.
   * @returns {Promise<void>}
   */
  #write() {
    if (!this.stateFile) return Promise.resolve();
    let text;
    try {
      text = JSON.stringify({ version: 1, conversations: Object.fromEntries([...this.convs].filter(([, c]) => c.sessionPurpose !== "job").map(([k, c]) => [k, keptThread(c)])) }, null, 1);
    } catch (/** @type {any} */ e) {
      this.log("warn", `[codex] could not save the thread map: ${e.message}`);
      return Promise.resolve();
    }
    // Written beside the map, then put in its place, off the thread (whole-file.js): a write cut short leaves the map as
    // it was, never torn.
    return writeWhole(this.stateFile, text, (e) => this.log("warn", `[codex] could not save the thread map: ${e.message}`));
  }
  /** @param {string} title @param {any} [opts] */
  #op(title, opts) {
    try {
      this.onOp?.(title, opts);
    } catch {
      /* observability must never break an agent turn */
    }
  }

  /**
   * The upstream's app-server, started on first use: its handshake, its profile kept, its account read. A turn asking
   * (`turn`) runs on it from now, before the handshake and its thread open, and keeps to it to its end, a second
   * attempt of it included, even once it is let go of (the bug report's H11). A turn waits for the handshake until
   * its stop (`signal`); anyone else is a probe and waits `PROBE_WAIT_MS` (HarnessV3-FailurePoints FP-D2).
   * @param {any} upstream @param {{ turn?: LiveTurn | null, signal?: AbortSignal | null }} [o] @returns {Promise<CodexProcess>}
   */
  async getProcess(upstream, { turn = null, signal = null } = {}) {
    const waiting = turn ? { waitMs: 0, signal } : { waitMs: PROBE_WAIT_MS };
    // A turn names the wait while Codex starts (HarnessV3-FailurePoints §5.1 item 2).
    /** @param {CodexProcess} proc */
    const starting = (proc) => {
      if (turn && !proc.initResult) turn.emit({ type: "step", step: "starting" });
    };
    if (turn?.proc && !turn.proc.exited) {
      starting(turn.proc);
      await turn.proc.initialize(waiting);
      return turn.proc;
    }
    const running = this.procs.get(upstream.id);
    if (running && !running.exited) {
      running.lastUsed = Date.now();
      if (turn) turn.proc = running;
      starting(running);
      await running.initialize(waiting); // a second caller waits for the handshake the first one started
      return running;
    }
    const acp = upstream.acp || {};
    this.latestAcp.set(upstream.id, acp);
    // With Filament's hooks as its launch flags (codex/hooks.js), which run in no thread but those Filament trusts them
    // in. A Codex that ran and stopped by itself before its handshake — one that refuses the flags — starts again without
    // them, once: its threads go without Filament's hooks, which its turns say (`hookTrust`). A handshake that timed out
    // or was answered with an error is none of theirs: it fails as it would without them.
    let proc = this.#launch(upstream, acp, turn, true);
    starting(proc);
    try {
      await proc.initialize(waiting);
    } catch (/** @type {any} */ e) {
      // A stop ended the turn's wait: the handshake goes on, for whoever comes next.
      if (signal?.aborted) throw e;
      // Ended by itself — not by Filament (`ended`: a stop, one let go of) — and as it was before `#unstarted` ends it.
      const stopped = proc.exited && !proc.ended;
      const was = { exited: proc.exited, ended: proc.ended, initPromise: proc.initPromise };
      if (!this.#unstarted(upstream, proc) && stopped) {
        proc = this.#launch(upstream, acp, turn, false);
        proc.hookTrust = Promise.resolve({ why: `Codex did not start with them (${String(e.message).slice(0, 160)})` });
        try {
          await proc.initialize(waiting);
        } catch (/** @type {any} */ again) {
          if (signal?.aborted) throw again;
          this.startHeard(upstream.id, acp.command || "codex", proc, again);
          this.#unstarted(upstream, proc);
          throw startError(proc, again);
        }
      } else {
        this.startHeard(upstream.id, acp.command || "codex", was, e);
        throw startError(proc, e);
      }
    }
    this.startHeard(upstream.id, acp.command || "codex", proc);
    this.profiles?.put(upstream.id, codexProfile(proc.version));
    // What trusts Filament's hooks in a thread's config, as Codex lists them (`hooks/list`): read once a process, before
    // any thread of it opens (`#hookTrust`).
    await this.#hookTrust(proc, signal);
    await this.#readAccount(upstream, proc).catch((e) => this.log("debug", `[codex] account/read: ${e.message}`));
    return proc;
  }
  /**
   * An app-server started for the upstream, its requests served and its end heard; `hooked`: with Filament's hooks as
   * its launch flags. A turn asking runs on it from now.
   * @param {any} upstream @param {any} acp @param {LiveTurn | null} turn @param {boolean} hooked
   */
  #launch(upstream, acp, turn, hooked) {
    const own = Array.isArray(acp.args) && acp.args.length ? acp.args : ["app-server"];
    const flags = hooked ? codexHookFlags() : [];
    const proc = new CodexProcess({ command: acp.command || "codex", args: [...own, ...flags], env: agentLaunchEnv(upstream), envRemove: acp.envRemove, log: this.log }).start();
    proc.hookFlags = flags;
    const key = `${upstream.id}|app-server`;
    this.modelCache.delete(upstream.id);
    this.procs.set(upstream.id, proc);
    if (turn) turn.proc = proc;
    this.#serve(proc, upstream);
    proc.on("exit", (/** @type {any} */ info) => {
      if (this.procs.get(upstream.id) === proc) this.procs.delete(upstream.id);
      const login = this.logins.get(upstream.id);
      if (login?.proc === proc) {
        this.logins.delete(upstream.id);
        login.end({ ok: false, error: "Codex's app-server stopped before the sign-in finished" });
      }
      this.#op(`agent process ${key} exited (code ${info?.code ?? "?"}${info?.signal ? ", signal " + info.signal : ""})`, {
        sub: "exit",
        level: info?.code === 0 || info?.code == null ? "info" : "warn",
        detail: { key, code: info?.code ?? null, signal: info?.signal || null, stderrLines: proc.stderr.length },
        ref: { upstreamId: upstream.id },
      });
    });
    this.log("info", `[codex] started ${proc.spec.resolved} ${own.slice(-2).join(" ")}${hooked ? " (with Filament's hooks)" : ""}`);
    return proc;
  }
  /**
   * An app-server whose handshake failed, let go of: whether its program could not be run at all — an install to do,
   * which no second start mends.
   * @param {any} upstream @param {CodexProcess} proc
   */
  #unstarted(upstream, proc) {
    proc.kill();
    if (this.procs.get(upstream.id) === proc) this.procs.delete(upstream.id);
    return !!proc.exitInfo && "error" in proc.exitInfo;
  }
  /**
   * What trusts Filament's hooks in a thread's config, from the app-server's list of its hooks (codex/hooks.js
   * `hookTrustOf`), or why none does — said in the log once, and on each turn that goes without them.
   * @param {CodexProcess} proc
   * @returns {Promise<import("./hooks.js").HookTrust | { why: string }>}
   */
  async #readHookTrust(proc) {
    /** @type {import("./hooks.js").HookTrust | { why: string }} */
    let trust;
    try {
      trust = hookTrustOf(await proc.request("hooks/list", { cwds: [homedir()] }, PROBE_WAIT_MS));
    } catch (/** @type {any} */ e) {
      trust = { why: `Codex did not list its hooks (${String(e?.message ?? e).slice(0, 160)})` };
    }
    if ("why" in trust) this.log("info", `[codex] Filament's hooks go to none of this app-server's threads: ${trust.why}`);
    return trust;
  }
  /**
   * The trust of Filament's hooks that a thread of the app-server is opened with, or why it has none to give: read
   * once its handshake is done, whoever comes first — the turn that started it may have been stopped before it read it
   * —, and waited for until the asker's stop.
   * @param {CodexProcess} proc @param {AbortSignal | null} [signal]
   * @returns {Promise<import("./hooks.js").HookTrust | { why: string }>}
   */
  async #hookTrust(proc, signal = null) {
    if (!proc.hookTrust && proc.initResult) proc.hookTrust = this.#readHookTrust(proc);
    if (!proc.hookTrust) return { why: "Codex's list of its hooks was not read" };
    return proc.waitFor(proc.hookTrust, { waitMs: 0, signal, what: "its list of hooks" });
  }

  /** The app-server's own requests, and its notifications to their turn. @param {CodexProcess} proc @param {any} upstream */
  #serve(proc, upstream) {
    for (const what of ASKS)
      proc.onRequest(
        what === "command" ? "item/commandExecution/requestApproval" : what === "file" ? "item/fileChange/requestApproval" : "item/permissions/requestApproval",
        (params, { signal }) => this.#approve(upstream, what, params || {}, signal),
      );
    proc.onRequest("item/tool/requestUserInput", (params, { signal }) => this.#question(upstream, params || {}, signal));
    proc.onRequest("mcpServer/elicitation/request", (params, { signal }) => this.#elicit(upstream, params || {}, signal));
    proc.on("notification", (/** @type {string} */ method, /** @type {any} */ params) => this.#hear(proc, upstream, method, params || {}));
  }

  /** @param {CodexProcess} proc @param {any} upstream @param {string} method @param {any} params */
  #hear(proc, upstream, method, params) {
    if (method === "account/rateLimits/updated") return this.#mergeLimits(upstream.id, params.rateLimits, false);
    if (method === "account/login/completed") return this.#loginEnded(upstream, proc, params);
    if (method === "account/updated") {
      if (this.procs.get(upstream.id) !== proc) return;
      proc.accountRevision++;
      this.modelCache.delete(upstream.id);
      this.onOffers?.(upstream.id, null);
      this.#readAccount(upstream, proc).catch((e) => this.log("debug", `[codex] account/read: ${e.message}`));
      return;
    }
    const tid = String(params.threadId || params.thread?.id || "");
    if (!tid) return;
    // A fork writing Filament's summary (AC5-4) or weighing the person's note (k16), and any thread it starts, are that
    // fork's own; a thread compacting itself, asked to (AC5-5), its compaction's.
    for (const r of [...this.summaries.values(), ...this.weighs.values()]) if (r.owns(tid, params)) return r.read(method, params);
    const compacting = this.compacting.get(tid);
    if (compacting) return compacting.read(method, params);
    if (method === "thread/settings/updated" && params.threadSettings && Object.hasOwn(params.threadSettings, "serviceTier")) {
      for (const c of this.convs.values()) if (c.upstreamId === upstream.id && c.sessionId === tid) c.threadSpeed = speedOf(params.threadSettings.serviceTier);
    }
    if (method === "thread/name/updated" && typeof params.threadName === "string" && params.threadName.trim())
      for (const c of this.convs.values()) if (c.sessionId === tid) c.title = params.threadName.trim().slice(0, 120);
    const here = [...this.readers].filter((r) => r.proc === proc);
    // The thread's own turn first, then the turn whose sub-agent it is. A thread nobody owns may be a sub-agent's whose
    // spawn call is not matched yet: the one turn waiting for one takes it, but never a chat's own thread, nor a thread
    // Codex says has no parent.
    const expecting = here.filter((r) => r.reader.expecting());
    const orphan = !proc.loaded.has(tid) && !(method === "thread/started" && !params.thread?.parentThreadId);
    const owner =
      here.find((r) => r.reader.threadId === tid) ||
      here.find((r) => r.reader.owns(tid, params)) ||
      (orphan && expecting.length === 1 ? expecting[0] : null);
    owner?.reader.read(method, params);
  }

  /**
   * A sign-in Codex says ended: the account is read again, then the sign-in's waiter is told how it went.
   * @param {any} upstream @param {CodexProcess} proc @param {any} params
   */
  #loginEnded(upstream, proc, params) {
    const read = this.#readAccount(upstream, proc).catch((e) => this.log("debug", `[codex] account/read: ${e.message}`));
    const l = this.logins.get(upstream.id);
    if (!l || l.proc !== proc || (params.loginId && params.loginId !== l.loginId)) return;
    this.logins.delete(upstream.id);
    const ok = params.success === true;
    void read.then(() => l.end({ ok, error: ok ? null : String(params.error || "the sign-in did not finish") }));
  }

  /** The live turn a thread's request is for: the thread's own, or the turn whose sub-agent the thread is. @param {string} threadId */
  #turnOf(threadId) {
    const own = this.turns.get(threadId);
    if (own && !own.done) return own;
    for (const r of this.readers) if (r.reader.owns(threadId, null)) return r.turn;
    return null;
  }

  /**
   * One of Codex's approvals: a command, a file change, more access, or an MCP server's tool (Codex's question before
   * it runs). In a harness session the session's switch
   * answers it (HarnessV3-ACP AC3-2): read as the loop's calls and judged as the loop judges its own, a yes is Codex's
   * allow-once — never its "for this chat", which would keep the grant in Codex instead of Filament. Plan mode reads
   * only, whatever the switch says. Otherwise the upstream's policy answers: under `ask` the person decides through the
   * client's question tool when the turn has one, and it is otherwise allowed once with a note; under a word that is
   * none of the policies the person decides the same way, and it is otherwise refused. A command or a change the answer
   * keeps from running ends saying why (the reader's `notRun`).
   * @param {any} upstream @param {(typeof ASKS)[number] | "mcp"} what @param {any} params @param {AbortSignal} signal
   */
  async #approve(upstream, what, params, signal) {
    const turn = /** @type {any} */ (this.#turnOf(String(params.threadId || "")));
    const policy = turn?.policy || this.policyOf(this.latestAcp.get(upstream.id) || upstream.acp || {}, upstream.id);
    const call = this.#askedFor(what, params);
    const agentName = String(upstream.name || upstream.id);
    const switched = !!turn?.permits && !turn.plan && !turn.done;
    // A fork writing Filament's summary (HarnessV3-ACP AC5-4), or weighing the person's note (k16), reads only: whatever
    // it asks is refused.
    const writing = [...this.summaries.values()].some((r) => r.owns(String(params.threadId || ""), null));
    const weighs = [...this.weighs.values()].some((r) => r.owns(String(params.threadId || ""), null));
    let allow = false;
    let how = policy;
    /** How a command or a change the answer keeps from running ends: the person's no declines it, a refusal refuses it
     *  (`why`: what refused it), and a question a stop or a hang-up left unanswered stops it with the turn.
     *  @type {{ how: "declined" | "refused" | "stopped", why: string } | null} */
    let kept = null;
    if (writing || weighs) {
      how = weighs ? "refused: a fork of the thread weighs the person's message, and reads only" : "refused: Codex writes Filament's summary, which reads only";
      kept = { how: "refused", why: weighs ? "Filament, as the fork weighs the person's message" : "Filament, as Codex writes its summary" };
    } else if (switched) {
      const j = await this.judged(turn, this.#loopCallsOf(upstream, what, params), { agent: agentName, what: describeToolCall(call), call: params.itemId ? String(params.itemId) : null, signal });
      allow = j.outcome === "run";
      how = `the session's switch (${j.mode}): ${j.outcome}`;
      // A request Codex withdrew is Codex's to end.
      if (j.outcome === "refused" || j.outcome === "declined") kept = { how: j.outcome, why: j.outcome === "refused" ? String(j.why || "") : "" };
      else if (j.outcome === "cancelled" && !signal?.aborted) kept = { how: "stopped", why: "" };
    } else if (askingPolicy(policy) && turn && !turn.done && turn.bridge !== "off" && turn.clientTools.has("ask")) {
      const options = [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ];
      const question = `${agentName} wants to ${describeToolCall(call)}. Allow it?`;
      try {
        const id = await this.askClient(turn, {
          kind: "permission",
          call: turn.clientTools.buildAsk({ question, header: "Permission", options }),
          parse: (/** @type {string} */ t) => ClientToolset.parseAskAnswer(t, options, question, turn.clientTools.askShown(options)),
        });
        allow = id === "allow";
        how = id ? "asked the user" : "asked the user (no clear answer)";
        if (id === "reject") kept = { how: "declined", why: "" };
      } catch (/** @type {any} */ e) {
        how = `asked the user (${e.message})`;
      }
    } else {
      allow =
        policy === "allow-all" ||
        policy === "allow-once" ||
        policy === "ask" ||
        (policy === "read-only" && what === "command" && readsOnly(params.commandActions));
      if (!allow) kept = { how: "refused", why: turn?.plan ? "plan mode" : policyRefused(policy) };
      if (policy === "ask") {
        how = "ask (client has no question tool; allowed once)";
        if (turn && !turn.done) noteUnanswerable(turn);
      } else if (!isPolicy(policy)) how = `"${policy}", none of the policies: nobody to ask, refused`;
    }
    /** Codex's decision, in its own words. A question left unanswered declines it and stops the turn (Codex's `cancel`).
     *  A yes is Codex's once, under every policy, an MCP tool's elicitation too: its "for this session" would keep the
     *  grant in Codex, and a policy changed since would go unheard for what it covers. */
    const decision =
      what === "permissions"
        ? allow ? "granted" : "refused"
        : allow ? "accept" : kept?.how === "stopped" ? "cancel" : "decline";
    this.#permissionSaid(String(upstream.id), how, call, decision);
    if (what === "mcp") return { action: decision, content: null };
    if (what !== "permissions") {
      // Said before the answer goes, so the item Codex ends as declined ends saying why.
      if (kept && params.itemId) this.#readerOf(String(params.threadId || ""))?.notRun(String(params.itemId), kept.how, kept.why);
      return { decision };
    }
    const p = params.permissions || {};
    if (decision === "refused") return { permissions: {}, scope: "turn" };
    return { permissions: { network: p.network ?? null, fileSystem: p.fileSystem ?? null }, scope: "turn" };
  }

  /**
   * How one of Codex's requests was answered, on the log, the permission log and the operations' record.
   * @param {string} upstreamId @param {string} how @param {{ title: string, kind: string }} call @param {string} decision
   */
  #permissionSaid(upstreamId, how, call, decision) {
    this.log("info", `[codex] approval (${how}) ${call.title} -> ${decision}`);
    this.permissionLog.push({ at: Date.now(), upstream: upstreamId, policy: how, title: call.title, kind: call.kind, decision });
    if (this.permissionLog.length > 200) this.permissionLog.shift();
    this.#op(`agent permission on ${upstreamId}: ${call.kind} → ${decision}`, {
      sub: "permission",
      detail: { upstream: upstreamId, policy: how, kind: call.kind, decision },
      ref: { upstreamId },
    });
  }

  /**
   * Codex's hook before one of its commands, answered by the session's switch where the switch refuses it (TL-17), as
   * the command's approval would be (`#approve`): Codex runs Filament's hook before its approval of the same command and
   * asks nothing for one the hook refused, the hook's reason being the refused call's result its model reads (the traits
   * `hooks.preToolBeforeApproval`, `hooks.preToolDenySkipsApproval`), where an approval's decline reads "Rejected by
   * user" whatever Filament says. So the switch's refusal goes by the hook, in the words Filament's own loop gives its
   * model ("Not run: this session is read-only…"), and its card says why (the reader's `hookRefused`). The hook is
   * handed the command alone (`hooks.preToolCommand`; codex-rs exec_command.rs `pre_tool_use_payload`): not the folder
   * its model may name for it, nor the shell, Codex's own on Windows being PowerShell. So it refuses only what the
   * switch refuses however Codex may run it, as a bash command and as a PowerShell script alike, in the session's
   * folder as Claude Code's hook is judged; anything else, a question among it, is the approval's to judge, which names
   * both. Plan mode is its policy's, as at the approval; Codex's own edits and other tools stay judged at their
   * approvals.
   * @param {LiveTurn} turn @param {any} c  the thread's conversation @param {any} payload  the hook's
   * @param {Promise<boolean> | null} [sent]  whether the hook's answer reached Codex (`HookHold.sent`)
   * @returns {Promise<object | null>}  the hook's refusal, or null for none
   */
  async #refusedAtHook(turn, c, payload, sent = null) {
    const t = /** @type {any} */ (turn);
    if (!t.permits || t.plan || t.done || String(payload?.tool_name || "") !== "Bash") return null;
    const command = payload?.tool_input?.command;
    if (typeof command !== "string" || !command.trim()) return null;
    /** @type {import("../turn-bridge.js").LoopCall[][]} */
    const readings = [[{ name: "bash", input: { command } }], [{ name: "powershell", input: { command } }]];
    if (!readings.every((calls) => this.judgeNow(turn, calls) === "refuse")) return null;
    const id = String(payload?.tool_use_id || "");
    const call = { kind: "execute", title: command };
    const agent = String(c.upstreamId);
    const j = await this.judged(turn, readings[process.platform === "win32" ? 1 : 0], { agent, what: describeToolCall(call), call: id || null, signal: t.over?.signal ?? null });
    if (j.outcome !== "refused") return null;
    this.#permissionSaid(agent, `the session's switch (${j.mode}): refused, at its pre-tool hook`, call, "decline");
    const said = j.text || `Not run: ${j.why || "Filament"} refused it.`;
    this.#cardsRefused(c, payload, { how: "refused", why: String(j.why || ""), said }, sent);
    return preToolDecision("deny", said);
  }

  /**
   * The cards of a call of the thread's own refused at Codex's hook before it, which Codex starts no item for: drawn by
   * the turn's reader as the call's item would have drawn them, ended as refused (items.js `hookRefused`) — once the
   * refusal reached Codex (`sent`), as a hook the door answered `{}` in its place (hung up, or late) leaves the call to
   * Codex, which may run it and draw it itself. A call the hook names no id of draws none.
   * @param {any} c  the thread's conversation @param {any} payload  the hook's
   * @param {import("../turn-bridge.js").HookRefusal} r @param {Promise<boolean> | null} [sent]
   */
  #cardsRefused(c, payload, r, sent = null) {
    const id = String(payload?.tool_use_id || "");
    if (!id) return;
    const draw = () => this.#readerOf(String(c.sessionId))?.hookRefused(id, String(payload?.tool_name || ""), payload?.tool_input, r);
    if (sent) void sent.then((ok) => ok && draw());
    else draw();
  }

  /** The reader of the turn a thread's notifications go to: its own, or the turn whose sub-agent it is. @param {string} threadId */
  #readerOf(threadId) {
    return [...this.readers].find((r) => r.reader.owns(threadId, null))?.reader || null;
  }

  /**
   * Codex's hook held, CALL_END_MS at most for each, until the turn's reader has read what Codex's stream says before
   * it, the hook coming over Filament's server: the hook's thread, where it is not the turn's own (a sub-agent's starts
   * on the stream before its first call); then, of the turn's own thread, the end of the call a hook after it names
   * (the trait `hooks.postToolItems`), or as the turn would end, the end of its last message, which that hook names by
   * its words (`hooks.stopAfterMessage`). So the hook is answered knowing whose call it is and what the call owes. A
   * wait in vain — Codex's stream far behind, or a kind of hook the probe never saw keep that order — is said on the
   * turn's record and in the log, the hook answered all the same, and the turn waits no more for what it waited for:
   * that thread, that tool's calls, its last message. A stop of the turn or of the hook ends the wait unsaid.
   * @param {LiveTurn} live @param {any} c  the thread's conversation @param {ReturnType<typeof createCodexReader>} reader
   * @param {string} event @param {any} payload @param {(AbortSignal | null | undefined)[]} signals
   * @returns {Promise<"own" | "sub" | "none">}  whose the hook is: the turn's own thread's, a sub-agent thread's of it,
   *   or a thread the stream never said was either
   */
  async #hookReadUp(live, c, reader, event, payload, signals) {
    const t = /** @type {any} */ (live);
    /** What a wait of the turn's ran out for: waited for no more. @type {Set<string>} */
    const gaveUp = (t.hookGaveUp ||= new Set());
    /**
     * Until `read`, unless the turn gave up on `key`; one in vain gives up on it, said. @param {string} key
     * @param {(ms: number, signals: (AbortSignal | null | undefined)[]) => Promise<boolean>} read @param {string} what
     */
    const waited = async (key, read, what) => {
      if (gaveUp.has(key)) return false;
      if (await read(CALL_END_MS, signals)) return true;
      if (signals.some((s) => s?.aborted)) return false;
      gaveUp.add(key);
      (t.notes ||= []).push(`codex: ${what}`);
      this.log("info", `[codex] ${short(c.sessionId)}: ${what}`);
      return false;
    };
    const waitedFor = `${CALL_END_MS / 1000} s waited`;
    const tid = String(payload?.session_id || "");
    if (tid && tid !== c.sessionId && tid !== reader.threadId) {
      const known = await waited(`thread:${tid}`, (ms, s) => reader.threadKnown(tid, ms, s), `a hook of thread ${short(tid)} came before Codex's stream had said whose it was (${waitedFor}): it and its thread's later hooks carry on, Filament's hooks answering the turn's own thread's calls alone`);
      return known || reader.owns(tid, null) ? "sub" : "none";
    }
    const call = event === "PostToolUse" ? String(payload?.tool_use_id || "") : "";
    const tool = String(payload?.tool_name || "a tool");
    if (call) await waited(`call:${tool}`, (ms, s) => reader.itemEnd(call, ms, s), `a hook after a ${tool} call came before Codex's stream had said the call ended (${waitedFor}): what its end brought up goes with a later hook, and the hooks after its later ${tool} calls this turn wait for none`);
    const words = event === "Stop" && typeof payload?.last_assistant_message === "string" ? payload.last_assistant_message : "";
    if (words) await waited("said", (ms, s) => reader.saidEnd(words, ms, s), `the hook as its turn would end came before Codex's stream had said its last message ended (${waitedFor}), and was answered without it`);
    return "own";
  }

  /**
   * What one of Codex's approvals asks to do, as the loop's calls the session's switch judges (HarnessV3-ACP AC3-2): a
   * command is `bash` — or `powershell`, with the script alone, the program Codex names and the folder it runs in,
   * where Codex wraps it in PowerShell (`powershellCommand`) — and the network a running command wants to reach
   * `web_fetch`; a file change writes each of its
   * files (`write` a new one, `edit` any other); input to a running command, and more access than the sandbox gives,
   * are judged as an MCP call is, as Codex's own tools (`mcp__codex__permissions`); an MCP server's tool as itself.
   * @param {any} upstream @param {(typeof ASKS)[number] | "mcp"} what @param {any} params
   * @returns {import("../turn-bridge.js").LoopCall[]}
   */
  #loopCallsOf(upstream, what, params) {
    if (what === "mcp") {
      const { server, tool, input } = mcpToolAsked(params);
      return [{ name: `mcp__${server}__${tool}`, input }];
    }
    const own = (/** @type {string} */ tool, /** @type {any} */ input) => [{ name: `mcp__${upstream.id}__${tool}`, input }];
    if (what === "command") {
      const command = String(params.command || "");
      if (params.kind === "writeStdin") return own("write_stdin", { input: command });
      const net = params.networkApprovalContext;
      if (net?.host) return [{ name: "web_fetch", input: { url: `${String(net.protocol || "https").replace(/^socks5.*/, "socks5")}://${net.host}` } }];
      const ps = powershellCommand(command);
      if (ps) return [{ name: "powershell", input: { command: ps.script, program: ps.program, ...(params.cwd ? { cwd: String(params.cwd) } : {}) } }];
      return [{ name: "bash", input: { command } }];
    }
    if (what === "file") {
      const files = this.#readerOf(String(params.threadId || ""))?.itemOf(String(params.itemId || ""))?.files || [];
      return files.length ? files.map((f) => ({ name: f.tool, input: f.input })) : [{ name: "edit", input: { path: String(params.grantRoot || "") } }];
    }
    return own("permissions", { ...(params.permissions || {}), ...(params.reason ? { reason: String(params.reason) } : {}) });
  }

  /** What an approval is for, as a call a question can name. @param {(typeof ASKS)[number] | "mcp"} what @param {any} params */
  #askedFor(what, params) {
    if (what === "command") return { kind: "execute", title: String(params.command || params.reason || "a command") };
    if (what === "mcp") {
      const { server, tool } = mcpToolAsked(params);
      return { kind: "other", title: `run ${tool} from the ${server} MCP server` };
    }
    if (what === "file") {
      const files = this.#readerOf(String(params.threadId || ""))?.itemOf(String(params.itemId || ""))?.files || [];
      return { kind: "edit", title: files.map((f) => f.path).filter(Boolean).join(", ") || String(params.grantRoot || "files") };
    }
    const p = params.permissions || {};
    const fs = p.fileSystem || {};
    const wants = [
      p.network?.enabled ? "reach the network" : "",
      (fs.write || []).length ? `write to ${fs.write.join(", ")}` : "",
      (fs.read || []).length ? `read ${fs.read.join(", ")}` : "",
    ].filter(Boolean);
    return { kind: "other", title: wants.join(" and ") || `have more access${params.reason ? ` (${params.reason})` : ""}` };
  }

  /**
   * A question Codex asks the person (`requestUserInput`; HarnessV3-ACP AC2-4), answered by the chosen labels and the
   * person's words, each by its question's id. One with nothing to ask is skipped at once, with a note.
   * @param {any} upstream @param {any} params @param {AbortSignal} signal
   */
  async #question(upstream, params, signal) {
    const turn = this.#turnOf(String(params.threadId || ""));
    const form = fromCodexQuestion(params, { agent: String(upstream.name || upstream.id) });
    if (typeof form !== "string") return toCodexQuestion(form, await this.askPerson(turn, form, { signal }));
    this.unaskable(turn, "a question", form, "Skipped");
    return { answers: {} };
  }

  /**
   * An MCP server's elicitation Codex relays (HarnessV3-ACP AC2-4): its form, or a link to open, put to the person,
   * with the server that asks beside it. Codex says nothing when a link completes: the person's answer settles it.
   * Codex's own question before an MCP server's tool runs comes this way too, as a form that asks nothing: it is one of
   * Codex's approvals, answered as the others are (AC4's drive).
   * @param {any} upstream @param {any} params @param {AbortSignal} signal
   */
  async #elicit(upstream, params, signal) {
    if (params._meta?.codex_approval_kind === "mcp_tool_call") return this.#approve(upstream, "mcp", params, signal);
    const turn = this.#turnOf(String(params.threadId || ""));
    const server = String(params.serverName || "an MCP server");
    const form = fromElicitation(params, { agent: String(upstream.name || upstream.id) });
    if (typeof form === "string") {
      this.unaskable(turn, String(params.message || `a question from ${server}`), form, "Declined");
      return { action: "decline", content: null };
    }
    form.detail = `asked by its MCP server “${server}”`;
    const a = toElicitation(form, await this.askPerson(turn, form, { signal }));
    return { action: a.action, content: a.content ?? null };
  }

  /**
   * What Codex says of its account now, and its plan once signed in: its windows, credits and reset credits, read
   * whole. @param {any} upstream @param {CodexProcess} proc
   */
  async #readAccount(upstream, proc) {
    const r = await proc.request("account/read", { refreshToken: false }, 15000);
    const prev = this.accounts.get(upstream.id);
    const identity = codexIdentity(r?.account || null, r?.requiresOpenaiAuth === true);
    // What was said of the plan is this account's while it is the same one (a read of it that fails keeps it);
    // another account's is not.
    const same = sameIdentity(prev?.identity, identity);
    /** @type {CodexAccount} */
    const a = {
      identity,
      windows: same ? prev?.windows || [] : [],
      credits: same ? (prev?.credits ?? null) : null,
      resetCredits: same ? (prev?.resetCredits ?? null) : null,
      reached: same ? (prev?.reached ?? null) : null,
      at: Date.now(),
    };
    this.accounts.set(upstream.id, a);
    this.heardAccount(upstream.id, {
      source: "account/read",
      identity,
      noWindows:
        identity.kind === "api-key"
          ? "An OpenAI API key has no plan windows: it is billed by the token"
          : identity.kind === "external"
            ? `${identity.label} has no plan windows`
            : null,
    });
    if (identity.kind === "account") await this.#readLimits(upstream, proc);
    return a;
  }

  /** The plan read whole: a reading that fails keeps what was said. @param {any} upstream @param {CodexProcess} proc */
  async #readLimits(upstream, proc) {
    try {
      const read = await proc.request("account/rateLimits/read", undefined, 15000);
      this.#mergeLimits(upstream.id, codexMain(read), true, codexResetCredits(read?.rateLimitResetCredits));
    } catch (/** @type {any} */ e) {
      this.log("debug", `[codex] account/rateLimits/read: ${e.message}`);
    }
  }

  /**
   * A reading of the plan, merged: a whole one (`account/rateLimits/read`) or Codex's sparse update, whose missing
   * fields keep what was known. Another allowance's (a model's own) is not the plan's.
   * @param {string} upstreamId @param {any} rl @param {boolean} whole
   * @param {import("../../../core/agent-limits.js").ResetCredits | null} [resetCredits]
   */
  #mergeLimits(upstreamId, rl, whole, resetCredits = null) {
    const a = this.accounts.get(upstreamId);
    if (!a || !rl || typeof rl !== "object" || (rl.limitId && rl.limitId !== "codex")) return;
    const windows = codexWindows(rl);
    // A null slot on a complete read retires it. A sparse notification or an
    // unreadable slot cannot erase a limit that still applies.
    const complete = whole && windows.length > 0 &&
      ["primary", "secondary"].every((id) => rl[id] === null || windows.some((w) => w.id === id));
    a.windows = mergeWindows(a.windows, windows, complete);
    const credits = codexCredits(rl);
    if (credits) a.credits = credits;
    if (resetCredits) a.resetCredits = resetCredits;
    // Why the plan stopped: a whole reading says it, or that it hasn't; an update that leaves it out says nothing.
    const reached = rl.rateLimitReachedType ? String(rl.rateLimitReachedType) : whole ? null : undefined;
    if (reached !== undefined) a.reached = reached;
    if (rl.planType && a.identity.kind === "account") a.identity = codexIdentity({ type: "chatgpt", email: a.identity.email, planType: rl.planType }, true);
    a.at = Date.now();
    this.heardAccount(upstreamId, {
      source: whole ? "account/rateLimits/read" : "account/rateLimits/updated",
      ...(complete ? { whole: true } : {}),
      identity: a.identity,
      windows,
      credits,
      resetCredits,
      ...(reached !== undefined ? { reached } : {}),
    });
  }

  /** The account as a turn's record keeps it, or null when Codex has not said or nobody is signed in. @param {string} upstreamId */
  #accountRecord(upstreamId) {
    const a = this.accounts.get(upstreamId);
    if (!a || a.identity.kind === "none") return null;
    return accountRecord(a.identity, a.windows, a.at, { credits: a.credits, resetCredits: a.resetCredits, reached: a.reached });
  }

  /**
   * Codex's account before a turn: read again when it was signed out (a sign-in in a terminal since counts), and a
   * turn refused in words while it still is. A plan that stopped, or a window that was spent, is read again too: its
   * reset may have come. @param {any} upstream @param {CodexProcess} proc
   */
  async #signedIn(upstream, proc) {
    const was = this.accounts.get(upstream.id);
    const a = was && was.identity.kind !== "none" ? was : await this.#readAccount(upstream, proc);
    if (a === was && a.identity.kind === "account" && (a.reached || a.windows.some((w) => (w.usedPercent ?? 0) >= 100))) await this.#readLimits(upstream, proc);
    if (a.identity.kind === "none")
      throw Object.assign(
        new Error(`${agentTitle(upstream)} is not signed in. ${signInAdvice(upstream, process.platform)}, then send your message again.`),
        { code: "CODEX_AUTH", data: { errorKind: "unauthorized" } },
      );
    return a;
  }

  /** @param {any} upstream @param {{ force?: boolean }} [o] */
  async listModels(upstream, { force = false } = {}) {
    const c = this.modelCache.get(upstream.id);
    if (c && !force && Date.now() - c.at < MODELS_TTL) return { names: c.names, items: c.items, labels: c.labels, caps: c.caps, source: "cache" };
    const proc = await this.getProcess(upstream);
    const revision = proc.accountRevision;
    /** @type {any[]} */
    const items = [];
    /** @type {string | null} */
    let cursor = null;
    for (let page = 0; page < 5; page++) {
      const r = await proc.request("model/list", { limit: 100, includeHidden: false, ...(cursor ? { cursor } : {}) }, 30000);
      items.push(...(Array.isArray(r?.data) ? r.data : []));
      cursor = r?.nextCursor || null;
      if (!cursor) break;
    }
    if (revision !== proc.accountRevision || proc !== this.procs.get(upstream.id)) throw new Error("The Codex account changed during model discovery. Refresh its models.");
    const names = expandCodexModels(items);
    const labels = modelLabels(items);
    const caps = Object.fromEntries(items.flatMap((m) => {
      const codexSpeed = speedOffer(proc.version, m);
      return expandCodexModels([m]).map((id) => [id, { codexSpeed }]);
    }));
    this.modelCache.set(upstream.id, { at: Date.now(), items, names, labels, caps });
    this.onOffers?.(upstream.id, caps);
    return { names, items, labels, caps, source: "model/list" };
  }

  /** A known refusal before a worker takes a seat. @param {any} upstream */
  workerProblem(upstream) {
    return upstream.acp?.shareWorkerHistory === true || workerProfile(upstream, this.upstreams?.() ?? []) ? null : workerHistoryProblem;
  }

  /**
   * Codex saves resumable threads under CODEX_HOME. Only a separate account folder keeps
   * them out of the usual profile.
   * @param {any} upstream
   * @returns {Promise<"separate" | "shared" | "blocked">}
   */
  async workerHistory(upstream) {
    if (await separateFolder(workerProfile(upstream, this.upstreams?.() ?? []))) return "separate";
    return upstream.acp?.shareWorkerHistory === true ? "shared" : "blocked";
  }

  /** @param {any} upstream @param {CodexProcess} proc */
  #workerGuard(upstream, proc) {
    const home = codexHome(proc.env);
    const share = upstream.acp?.shareWorkerHistory === true;
    if (home !== codexHome(agentLaunchEnv(upstream))) throw profileChanged();
    const current = () => {
      const all = this.upstreams?.() ?? [upstream];
      const now = all.find((u) => u.id === upstream.id);
      if (!now || now.type !== "codex" || now.enabled === false || home !== codexHome(agentLaunchEnv(now))) throw profileChanged();
      return { candidate: workerProfile(now, all), shared: share && now.acp?.shareWorkerHistory === true };
    };
    /** @type {string | null | undefined} */
    let folder;
    return async () => {
      const { candidate, shared } = current();
      const path = await separateFolder(candidate);
      const latest = current();
      if (!path && !(shared && latest.shared)) throw Object.assign(new Error(workerHistoryProblem), { code: "WORKER_HISTORY_BLOCKED" });
      if (folder !== undefined && folder !== path) throw profileChanged();
      if (path && !isDeepStrictEqual(candidate, latest.candidate)) throw profileChanged();
      folder = path;
    };
  }

  /** The threads Codex knows, newest first, its sub-agents' left out. @param {any} upstream */
  async listSessions(upstream) {
    try {
      const proc = await this.getProcess(upstream);
      const r = await proc.request("thread/list", { limit: 50 }, 30000);
      // Keep a chat's /resume and #id out of a worker's live thread and its compaction undo.
      const workers = new Set();
      for (const c of this.convs.values()) {
        if (c.sessionPurpose !== "worker") continue;
        for (let at = c; at; at = at.before) workers.add(at.sessionId);
      }
      const sessions = (Array.isArray(r?.data) ? r.data : [])
        .filter((/** @type {any} */ t) => t?.id && !t.parentThreadId && !workers.has(t.id))
        .map((/** @type {any} */ t) => ({
          sessionId: String(t.id),
          cwd: t.cwd || null,
          title: t.name || t.preview || null,
          updatedAt: t.updatedAt || t.createdAt ? new Date(Number(t.updatedAt || t.createdAt) * 1000).toISOString() : null,
        }));
      return { ok: true, sessions };
    } catch (/** @type {any} */ e) {
      return { ok: false, error: e.message, sessions: [] };
    }
  }

  /**
   * A chat set to a thread Codex already has (`/resume`): resumed at its next turn, standing on the chat's newest
   * compaction as the command's request names it (AC5-1).
   * @param {any} args
   */
  async attach({ upstream, format, body, cwdHint, conversationId, sessionId, headers = {} }) {
    const flat = flattenMessages(format, body);
    const { cwd } = determineCwd(upstream.acp || {}, flat, cwdHint);
    const l = await this.listSessions(upstream);
    if (!l.ok) return { ok: false, error: l.error };
    const { found, candidates } = findSession(l.sessions, sessionId);
    if (!found)
      return {
        ok: false,
        error:
          candidates.length > 1
            ? `"${sessionId}" matches ${candidates.length} Codex threads; use more of the id or title`
            : `no Codex thread matches "${sessionId}" (${l.sessions.length} known; /sessions lists them)`,
      };
    // A thread from elsewhere holds none of a chat that had turns before it (`takenInOwes`).
    this.convs.set(conversationKey(upstream.id, cwd, flat, conversationId), { ...this.#newConv(upstream, found.sessionId, found.cwd || cwd, found.title, compactionOf(headers, upstream.id) ?? 0), ...(takenInOwes(flat, headers) ? { partial: true } : {}) });
    this.#save();
    return { ok: true, session: found, cwd: found.cwd || cwd };
  }

  /**
   * @param {any} upstream @param {string} threadId @param {string} cwd @param {string | null} title
   * @param {number} basedOn  the chat's compaction the thread stands on (AC5-1)
   * @returns {CodexConv}
   */
  #newConv(upstream, threadId, cwd, title, basedOn) {
    return {
      sessionId: threadId,
      upstreamId: upstream.id,
      cwd,
      turns: 0,
      lastUsed: Date.now(),
      idleMs: Math.max(1, Number(upstream.acp?.sessionIdleMinutes) || 240) * 60000,
      modelId: null,
      mode: "agent",
      title: title || null,
      seenUserTurns: null,
      policy: null,
      basedOn,
    };
  }

  /** @param {any} upstream */
  async offer(upstream) {
    try {
      const m = await this.listModels(upstream);
      const efforts = [...new Set(m.items.flatMap((/** @type {any} */ i) => (i.supportedReasoningEfforts || []).map((/** @type {any} */ e) => String(e?.reasoningEffort || ""))))].filter(Boolean);
      const proc = this.procs.get(upstream.id);
      return { ok: true, profile: codexProfile(proc?.version || ""), commands: [], models: m.names, currentModel: null, modes: ["agent", "plan"], efforts, params: [] };
    } catch (/** @type {any} */ e) {
      return { ok: false, error: e.message, commands: [], models: [], modes: ["agent", "plan"], efforts: [] };
    }
  }

  /** The connection test: Codex starts, says its account, lists its models. @param {any} upstream */
  async test(upstream) {
    const t0 = Date.now();
    try {
      const proc = await this.getProcess(upstream);
      const a = await this.#readAccount(upstream, proc);
      const m = await this.listModels(upstream, { force: true });
      return {
        ok: true,
        ms: Date.now() - t0,
        command: proc.spec.resolved,
        agent: { name: "codex", version: proc.version },
        profile: codexProfile(proc.version),
        signedIn: a.identity.kind !== "none",
        auth:
          a.identity.kind === "none"
            ? `not signed in. ${signInAdvice(upstream, process.platform)}`
            : `${a.identity.label}${a.identity.email || a.identity.detail ? ` (${a.identity.email || a.identity.detail})` : ""}`,
        modes: ["agent", "plan"],
        currentModel: m.items.find((/** @type {any} */ i) => i.isDefault)?.id || null,
        models: m.items.length,
        sample: m.items.slice(0, 12).map((/** @type {any} */ i) => i.id).join(", "),
        efforts: [...new Set(m.items.flatMap((/** @type {any} */ i) => (i.supportedReasoningEfforts || []).map((/** @type {any} */ e) => e?.reasoningEffort)))].filter(Boolean),
        cwd: determineCwd(upstream.acp || {}, [], null).cwd,
      };
    } catch (/** @type {any} */ e) {
      return { ok: false, ms: Date.now() - t0, error: e.message, code: e.code };
    }
  }

  /** Codex's account and its plan read afresh, at the person's word (*Check now*). @param {any} upstream */
  async checkAccount(upstream) {
    await this.#readAccount(upstream, await this.getProcess(upstream));
  }

  /**
   * One of the account's reset credits spent, at the person's word (HarnessV3-ACP AC3-6): Codex resets the plan's
   * spent windows, which are then read again. The attempt keeps its key until Codex answers, so pressing again after
   * a timeout never spends a second credit. Resolves with Codex's word: `reset`, `nothingToReset`, `noCredit` or
   * `alreadyRedeemed`.
   * @param {any} upstream
   * @returns {Promise<string>}
   */
  async useResetCredit(upstream) {
    const proc = await this.getProcess(upstream);
    const key = this.resetKeys.get(upstream.id) || randomUUID();
    this.resetKeys.set(upstream.id, key);
    const r = await proc.request("account/rateLimitResetCredit/consume", { idempotencyKey: key }, 20000);
    this.resetKeys.delete(upstream.id);
    this.#op(`a reset credit asked for on ${upstream.id}: ${r?.outcome}`, {
      sub: "reset-credit",
      level: r?.outcome === "reset" ? "info" : "warn",
      detail: { outcome: r?.outcome },
      ref: { upstreamId: upstream.id },
    });
    await this.#readAccount(upstream, proc).catch((e) => this.log("debug", `[codex] account/read: ${e.message}`));
    return String(r?.outcome || "");
  }

  /** Codex's ways to sign in, each through its app-server (HarnessV3-ACP AC3-7). */
  async signInWays() {
    return CODEX_WAYS;
  }
  /** Codex signs out of its own (`account/logout`). */
  signsOut() {
    return true;
  }
  /**
   * Codex's own ChatGPT sign-in, in the account's app-server (HarnessV3-ACP AC3-7): `account/login/start` names the
   * page to open — or, `chatgpt-code`, a page and a code to type there, for a browser on another computer, which the
   * first page's return to this one can't reach — and `account/login/completed` ends it. One sign-in an account at a
   * time: a new one takes the last one's place. Where its app-server can't start, the error names `codex login` to run
   * in a terminal instead. An OpenAI API key (`api-key`) goes to `account/login/start` alone, which signs Codex in at
   * once and keeps the key in its CODEX_HOME; the account is read then, and nothing waits: no page, nothing kept here.
   * @param {any} upstream @param {{ way?: string, key?: string }} [o]
   * @returns {Promise<{ url: string | null, code: string | null, done: Promise<{ ok: boolean, error: string | null }> }>}
   *   `done`: how it ended; no error and not signed in is a sign-in cancelled
   */
  async signIn(upstream, { way = "chatgpt", key = "" } = {}) {
    const device = way === "chatgpt-code";
    const withKey = way === "api-key";
    const proc = await this.getProcess(upstream).catch((/** @type {any} */ e) => {
      // `codex login` in a terminal signs in on ChatGPT's page: no way for a key pasted here.
      throw e.code === "CODEX_START" && !withKey ? Object.assign(e, { instead: codexLogin(upstream) }) : e;
    });
    await this.cancelSignIn(upstream);
    if (withKey) {
      if (!key) throw new Error("no key given: paste the OpenAI API key to sign Codex in with");
      await proc.request("account/login/start", { type: "apiKey", apiKey: key }, 30000);
      await this.#readAccount(upstream, proc).catch((e) => this.log("debug", `[codex] account/read: ${e.message}`));
      return { url: null, code: null, done: Promise.resolve({ ok: true, error: null }) };
    }
    const r = await proc.request("account/login/start", { type: device ? "chatgptDeviceCode" : "chatgpt" }, 30000);
    const url = String((device ? r?.verificationUrl : r?.authUrl) || "");
    const loginId = String(r?.loginId || "");
    if (!url || !loginId) throw new Error(`Codex started no sign-in (account/login/start answered without ${device ? "its page and code" : "its page"})`);
    /** @type {(r: { ok: boolean, error: string | null }) => void} */
    let end = () => {};
    /** @type {Promise<{ ok: boolean, error: string | null }>} */
    const done = new Promise((res) => (end = res));
    this.logins.set(upstream.id, { loginId, proc, end });
    return { url, code: device ? String(r?.userCode || "") || null : null, done };
  }

  /** The sign-in under way stopped at the person's word. @param {any} upstream @returns {Promise<boolean>} */
  async cancelSignIn(upstream) {
    const l = this.logins.get(upstream.id);
    if (!l) return false;
    this.logins.delete(upstream.id);
    if (!l.proc.exited)
      await l.proc.request("account/login/cancel", { loginId: l.loginId }, 15000).catch((e) => this.log("debug", `[codex] account/login/cancel: ${e.message}`));
    l.end({ ok: false, error: null });
    return true;
  }

  /** Codex signed out of its account (`account/logout`). @param {any} upstream */
  async signOut(upstream) {
    const proc = await this.getProcess(upstream);
    await proc.request("account/logout", undefined, 30000);
  }

  /**
   * The upstream's app-server let go of (HarnessV3-ACP AC3-7): a sign-in made outside it (`codex login` in a
   * terminal) is read by the next one. One with a turn running ends when its turns do; its threads load again in the
   * next.
   * @param {string} upstreamId
   */
  letGo(upstreamId) {
    const p = this.procs.get(upstreamId);
    if (!p) return;
    this.procs.delete(upstreamId);
    if (this.runsOn(p)) p.retire = true;
    else p.kill();
  }

  /**
   * When an upstream's Codex was last used (ms; 0 where none is known): the newest of its threads' last use, which their
   * kept records carry over a restart, and of its app-server's last request. An update of its program waits an hour past
   * it (app/agent-updates.js), so no chat's prompt cache is lost to the move.
   * @param {string} upstreamId
   */
  lastUsedOf(upstreamId) {
    let at = this.procs.get(upstreamId)?.lastUsed || 0;
    for (const c of this.convs.values()) if (c.upstreamId === upstreamId) at = Math.max(at, c.lastUsed || 0);
    return at;
  }

  /** What is known about an upstream's Codex: its version, the account it runs on. @param {string} upstreamId */
  processInfo(upstreamId) {
    const p = this.procs.get(upstreamId);
    const a = this.accounts.get(upstreamId);
    if (!p && !a) return null;
    return {
      agent: p ? { name: "codex", title: "Codex", version: p.version } : null,
      identity: a?.identity ?? null,
      processes: p && !p.exited ? 1 : 0,
      pid: p?.child?.pid ?? null,
      models: [],
    };
  }

  status() {
    const now = Date.now();
    return {
      permissions: this.permissionLog.slice(-50).reverse(),
      processes: [...this.procs.entries()].map(([id, p]) => ({
        key: `${id}|app-server`,
        command: p.spec.resolved,
        // Its own args, not the flags that give Filament's hooks (codex/hooks.js), which it says apart.
        args: p.spec.args.slice(0, p.spec.args.length - p.hookFlags.length).slice(-4),
        ...(p.hookFlags.length ? { hooks: true } : {}),
        pid: p.child?.pid,
        startedAt: p.startedAt,
        idleMs: now - p.lastUsed,
        exited: p.exited,
        stderr: p.stderr.slice(-8).map((l) => String(l).trim().slice(0, 300)),
      })),
      conversations: [...this.convs.entries()].map(([key, c]) => {
        const t = this.turns.get(c.sessionId);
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
          commands: [],
          live: !!this.procs.get(c.upstreamId)?.loaded.has(c.sessionId),
          bridge: t?.bridgeEffective || null,
          bridgeConfigured: t?.bridge || null,
          bridgeNote: null,
          steering: false,
          clientTools: t?.clientTools?.summary?.() || null,
        };
      }),
      turns: [...this.turns.values()].map((t) => t.describe()),
    };
  }

  /** @param {string} key */
  killProcess(key) {
    const id = String(key).replace(/\|app-server$/, "");
    const p = this.procs.get(id);
    if (!p || key !== `${id}|app-server`) return false;
    p.kill();
    this.procs.delete(id);
    this.#op(`agent process ${key} was killed from the console`, { sub: "kill", level: "warn", detail: { key }, ref: { upstreamId: id } });
    return true;
  }

  /**
   * Let go of a chat's thread in the app-server that has it loaded, unless another chat still holds it. One Filament
   * made — the fork Codex's own compaction kept for Undo (AC5-5), never loaded — is deleted where Codex deletes one.
   * Settled once Codex answered, or at once where there is nothing to let go of.
   * @param {CodexConv} c @returns {Promise<void>}
   */
  #unload(c) {
    if (c.made) return this.#dropMade(c);
    const p = this.procs.get(c.upstreamId);
    if (!p || p.exited || !p.loaded.has(c.sessionId)) return Promise.resolve();
    for (const other of this.convs.values()) if (other !== c && other.sessionId === c.sessionId) return Promise.resolve();
    p.loaded.delete(c.sessionId);
    p.opened.delete(c.sessionId);
    return p.request("thread/unsubscribe", { threadId: c.sessionId }, 15000).then(
      () => {},
      (/** @type {any} */ e) => this.log("debug", `[codex] thread/unsubscribe ${short(c.sessionId)}: ${e.message}`),
    );
  }
  /**
   * A thread Filament made, let go of: deleted, where Codex deletes one, through the app-server that holds it — the
   * upstream's, or one let go of under the compaction that made it. Settled once Codex answered, or at once.
   * @param {CodexConv} c @param {any} [p]
   */
  #dropMade(c, p = this.procs.get(c.upstreamId)) {
    if (!p || p.exited || !codexProfile(p.version).sessions.delete) return Promise.resolve();
    return p.request("thread/delete", { threadId: c.sessionId }, 15000).then(
      () =>
        this.#op(`deleted the thread kept from before Codex's own compaction, on ${c.upstreamId} (${short(c.sessionId)})`, {
          sub: "delete",
          detail: { upstream: c.upstreamId, method: "thread/delete", sessionId: c.sessionId },
          ref: { upstreamId: c.upstreamId, sessionId: c.sessionId },
        }),
      (/** @type {any} */ e) => this.log("debug", `[codex] thread/delete ${short(c.sessionId)}: ${e.message}`),
    );
  }
  /** @param {string} key */
  forgetConversation(key) {
    const c = this.convs.get(key);
    if (!c) return false;
    this.convs.delete(key);
    this.#save();
    this.#unload(c);
    return true;
  }
  /** @param {any} args */
  peekByRequest({ upstream, format, body, cwdHint, conversationId }) {
    const flat = flattenMessages(format, body);
    const { cwd } = determineCwd(upstream.acp || {}, flat, cwdHint);
    return this.convs.get(conversationKey(upstream.id, cwd, flat, conversationId)) || null;
  }
  /** @param {any} args */
  forgetByRequest({ upstream, format, body, cwdHint, conversationId }) {
    const flat = flattenMessages(format, body);
    const { cwd } = determineCwd(upstream.acp || {}, flat, cwdHint);
    return this.forgetConversation(conversationKey(upstream.id, cwd, flat, conversationId));
  }
  /**
   * A chat whose job is over for now (a sub-agent's exchange): Codex unloads its thread, so nothing of Codex's stands
   * in the chat's folder, and the chat keeps the thread, which its next message resumes. Settled once Codex answered.
   * @param {any} args
   */
  async restByRequest(args) {
    const c = this.peekByRequest(args);
    if (c && !c.made) await this.#unload(c);
  }

  /**
   * Chats idle past their limit let go of their threads (`idleStep`): an outside client's is dropped, a harness chat's
   * keeps its thread, which its next message opens again. An app-server idle 90 minutes with no recent chat closes.
   */
  sweep(now = Date.now()) {
    let dropped = 0;
    for (const [k, c] of this.convs) {
      const step = idleStep(c, now, this.inUse(k));
      if (step === "drop") {
        this.convs.delete(k);
        this.#unload(c);
        this.#op(...idleDropOp(c, now));
        dropped++;
      } else if (step === "rest" && !c.made) this.#unload(c);
    }
    if (dropped) this.#save();
    for (const [tok, p] of this.pendingMcp) if (now - p.at > 30 * 60_000) this.pendingMcp.delete(tok);
    // What an address no thread holds any more, nor one opening, answered its agent is no fork's to be answered.
    this.releaseOpened(new Set([...[...this.convs.values()].map((c) => c.mcpToken), ...this.pendingMcp.keys()]));
    // Codex's process stops once it has gone 90 minutes unasked and none of its chats has work queued or running, or
    // was used in the last 30.
    for (const [id, p] of this.procs)
      if (
        now - p.lastUsed > 90 * 60_000 &&
        ![...this.convs].some(([k, c]) => c.upstreamId === id && (this.inUse(k) || now - c.lastUsed < 30 * 60_000))
      ) {
        p.kill();
        this.procs.delete(id);
      }
    this.sweepTurns(now);
    return dropped;
  }
  /**
   * Its app-servers end, each with its tree, those it had let go of too (`stopLetGo`). → once their kills are carried
   * out, for a stop to wait on: on Windows a folder a thread works in stays held until its process has ended
   * (t-idle-eperm, t-stop-all).
   * @returns {Promise<void>}
   */
  shutdown() {
    clearInterval(this.timer);
    // The map is written as it stands, the chats with work running used until now: a save still waiting would end with
    // the process (the bug report's H10).
    this.usedUntilNow(this.convs);
    // The stop waits for the write too.
    const written = this.#saves.flush();
    const kills = [...this.procs.values()].map((p) => p.kill());
    this.procs.clear();
    return Promise.all([written, ...kills, this.stopLetGo()]).then(() => {});
  }

  /** Resolves with the finished turn, or with { clientAction, turn } when the turn needs the client's hands first. @param {any} opts */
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
    });
    const prev = this.turnQueues.get(convKey) || Promise.resolve();
    const at = { flat, convKey, cwd, turn };
    const mine = prev
      .catch(() => {})
      .then(() => {
        turn.checkSession(opts, this.convs.get(convKey));
        return this.#runTurn(opts, at);
      })
      .catch((e) =>
        this.retrySeed(e, opts, turn, {
          session: "thread",
          drop: () => {
            const conv = this.convs.get(convKey);
            if (!conv) return;
            this.convs.delete(convKey);
            this.#save();
            this.#unload(conv);
          },
          again: (o) => this.#runTurn({ ...opts, ...o }, "body" in o ? { ...at, flat: flattenMessages(opts.format, o.body) } : at),
        }),
      )
      .finally(() => {
        if (turn.sessionPurpose === "job" && this.convs.get(convKey)?.sessionPurpose === "job") this.forgetConversation(convKey);
      });
    this.turnQueues.set(convKey, mine);
    return this.trackTurn(turn, mine, () => {
      if (this.turnQueues.get(convKey) === mine) this.turnQueues.delete(convKey);
    });
  }

  /**
   * Whether the bridge keeps a thread for a harness chat (HarnessV4_Tasks C26): the one the chat's next turn goes on
   * in, open in the app-server or resumed by its id. False where it keeps none — the chat never ran on Codex, its
   * record is gone, or the chat was compacted under it since (`base`) — so that turn starts a new thread, seeded from
   * the harness's composition of the chat.
   * @param {import("../../../core/ports.js").AgentChat} where
   */
  holds(where) {
    const conv = this.convs.get(this.#chatKey(where));
    return !!conv && !conv.fresh && moveFor(conv, where.base ?? null).move !== "fresh";
  }
  /**
   * Where Codex keeps its own record of the thread a harness chat goes on in (the lead's X12 D1): the thread's id and
   * the `sessions` folder of the CODEX_HOME its process reads, where its rollout is, and whether the thread holds less
   * than the chat for good (`partial`, ../compactions.js `owes`). Null where the bridge keeps no thread for the chat.
   * @param {import("../../../core/ports.js").AgentChat} where
   */
  record(where) {
    const conv = this.convs.get(this.#chatKey(where));
    return conv && !conv.fresh ? { session: conv.sessionId, folder: join(codexHomeOf(where.upstream), "sessions"), partial: !!conv.partial } : null;
  }
  /**
   * The id of the thread a harness chat's next turn goes on in (`holds`), as its turns' facts name it: the one a
   * compaction of Codex's own was made in, where that row names it (the lead's reply to lt_bdb559f7). Null where the
   * bridge keeps none.
   * @param {import("../../../core/ports.js").AgentChat} where
   */
  session(where) {
    return this.holds(where) ? String(this.convs.get(this.#chatKey(where))?.sessionId || "") || null : null;
  }
  /**
   * How Codex can write Filament's summary of a harness chat (HarnessV3-ACP AC5-4): in a fork of the chat's thread, as
   * its app-server holds it open — the thread itself stays as it was, for Undo. Null with no such thread: nothing warm
   * to write from; nor where it holds less than the chat (`owes`): its summary would stand for less, and a switch takes
   * the next way (the lead's X12 B3).
   * @param {import("../../../core/ports.js").AgentChat} where
   * @returns {"fork" | null}
   */
  summarizes(where) {
    const conv = this.convs.get(this.#chatKey(where));
    if (!conv || owes(conv) || !this.#ownAt(conv, where.upstream) || moveFor(conv, where.base ?? null).move !== "stay") return null;
    return codexProfile(this.#versionAt(where.upstream)).sessions.fork ? "fork" : null;
  }
  /**
   * Whether a way of Codex's own resumes the chat's thread first (HarnessV4_Tasks C33): no app-server holds it now —
   * Filament restarted, or the idle one was let go — and its record says how it was opened.
   * @param {import("../../../core/ports.js").AgentChat} where
   */
  closed(where) {
    const conv = this.convs.get(this.#chatKey(where));
    return !!conv && this.#ownAt(conv, where.upstream) === "closed" && moveFor(conv, where.base ?? null).move === "stay";
  }
  /** The app-server's version where one runs, else none: the profile of the schema Filament speaks. @param {any} upstream */
  #versionAt(upstream) {
    const proc = this.procs.get(upstream.id);
    return proc && !proc.exited ? proc.version || "" : "";
  }
  /** Codex's probed limits on the version its app-server runs, by name (core/tool-limits.js `limitsKey`). @param {string} upstreamId */
  #shapeOf(upstreamId) {
    const limits = this.#limitsAt({ id: upstreamId });
    return limits ? limitsKey(limits) : null;
  }
  /**
   * Codex's probed limits on the version its app-server runs, with the cuts its server entries lift (`CODEX_LIFTS`):
   * what its tools are shaped for. Null where none were probed. @param {any} upstream
   */
  #limitsAt(upstream) {
    const limits = codexProfile(this.#versionAt(upstream)).toolLimits;
    return limits ? withLifts(limits, CODEX_LIFTS) : null;
  }
  /**
   * Where the chat's thread stands for a way of Codex's own: "open" in the app-server, "closed" where none holds it
   * and its record keeps what it was opened with (`opened`) — resumed first then (`#openAgain`) — else null.
   * @param {any} conv @param {any} upstream @returns {"open" | "closed" | null}
   */
  #ownAt(conv, upstream) {
    const proc = this.procs.get(upstream.id);
    if (proc && !proc.exited && proc.opened.has(conv.sessionId)) return "open";
    return conv.opened && !conv.fresh ? "closed" : null;
  }
  /**
   * The chat's thread resumed in the app-server, started where none runs, with what it was last opened with: as a turn
   * resumes it, outside one. A stop ends the wait; a thread Codex no longer has fails in its words.
   * @param {any} upstream @param {any} conv @param {AbortSignal | null} signal
   */
  async #openAgain(upstream, conv, signal) {
    const proc = await this.getProcess(upstream, { signal });
    if (proc.opened.has(conv.sessionId)) return proc;
    const release = await this.lockSession(conv.sessionId, signal);
    try {
      if (signal?.aborted) throw new Error("stopped before the thread was opened");
      // What the record on disk leaves out (`keptThread`) is given again: the upstream's own servers as the
      // configuration holds them now, where it names none of theirs, ahead of the rest as a turn's open gives them;
      // and Filament's own server a new token, which the thread holds from then on — its next turn goes on there. Another
      // machine's agents' chat's is given none of its upstream's, and those of the person's own Codex config off again.
      // Filament's ask to add nothing goes to the providers whose address is Filament's door as the person's config holds
      // them now (`addsNothingAt`): at Filament's places, else — no server told them — at the address its own server was
      // given at, and to none where it was given none.
      // The trust of Filament's hooks as this app-server holds them now (codex/hooks.js): another process's hashes, a
      // version since, trust nothing; a thread with Filament's server takes this one's.
      const held = Object.fromEntries(Object.entries(conv.opened?.config || {}).filter(([k]) => !askKey(k) && k !== HOOKS_STATE));
      const trust = held[OWN_SERVER] ? await this.#hookTrust(proc, signal) : null;
      if (trust && !("why" in trust)) held[HOOKS_STATE] = trust.state;
      // A thread whose turns gave its upstream's own servers at Filament's door with the chat's (`ownAtDoor`, s6 g-agy) is
      // given none of them here: its next turn gives them again as it gives the chat's.
      const upstreamServers = conv.fenced
        ? theirsOff(upstream, !!held[OWN_SERVER])
        : conv.ownAtDoor
          ? {}
          : codexServers(serversFor(upstream.acp || {}, [], { title: agentTitle(upstream), http: true, cwd: true }).servers);
      const own = held[OWN_SERVER];
      const again = typeof own?.url === "string" ? addressGiven(own.url) : null;
      if (again) conv.mcpToken = again.token;
      const { asks } = addsNothingAt(upstream, filamentsDoor(this.ownPlaces, typeof own?.url === "string" ? own.url : null));
      conv.opened = {
        ...conv.opened,
        config: { ...Object.fromEntries(Object.entries(upstreamServers).filter(([k]) => !(k in held))), ...held, ...asks, ...(again ? { [OWN_SERVER]: { ...own, url: again.url } } : {}) },
      };
      const resumed = await proc.request("thread/resume", { threadId: conv.sessionId, cwd: conv.cwd, excludeTurns: true, ...conv.opened }, 0, signal);
      conv.threadSpeed = speedOf(resumed?.serviceTier);
      proc.loaded.add(conv.sessionId);
      proc.opened.set(conv.sessionId, conv.opened);
      this.#op(`resumed a Codex thread on ${upstream.id} (${short(conv.sessionId)})`, {
        sub: "resume",
        detail: { upstream: upstream.id, method: "thread/resume", sessionId: conv.sessionId },
        ref: { upstreamId: upstream.id, sessionId: conv.sessionId },
      });
    } finally {
      release();
    }
    return proc;
  }
  /** A harness chat's conversation, keyed as `run` keys its turns. @param {{ upstream: any, cwdHint?: string | null, conversationId: string }} where */
  #chatKey({ upstream, cwdHint, conversationId }) {
    return conversationKey(upstream.id, determineCwd(upstream.acp || {}, [], cwdHint).cwd, [], conversationId);
  }
  /**
   * Codex writes Filament's summary of a harness chat (HarnessV3-ACP AC5-4), prompted with `instruction`, after the
   * chat's turns: in an ephemeral fork of its thread, opened as the thread was — its developer instructions, Filament's
   * MCP server — on the model and effort its turns ran, so Codex reads its warm cache; let go of after. Read-only: in
   * Codex's read-only sandbox, whatever it asks refused, and Filament's own tools refusing their calls. No clock ends it
   * (HarnessV3-FailurePoints §4 B): a stop does.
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
    if (!conv || !this.#ownAt(conv, upstream)) throw new Error("Codex holds no open thread of this chat to write the summary in");
    const proc = await this.#openAgain(upstream, conv, signal);
    this.writing.add(conv);
    try {
      const r = await this.#askFork(proc, upstream, conv, { config: proc.opened.get(conv.sessionId)?.config, text: instruction, signal, held: this.summaries, what: "for Filament's summary", stopped: "stopped while Codex wrote the summary" });
      return { text: r.text, how: "fork", usage: r.usage };
    } finally {
      this.writing.delete(conv);
    }
  }
  /**
   * A fork of a chat's thread, asked once: its words and what it spent. Ephemeral, opened as the thread was — its
   * developer instructions, `config` (Filament's server among it, where the thread has it) — on the model and effort its
   * turns run, so Codex reads its warm cache; in Codex's read-only sandbox, whatever it asks refused (`#approve`), and
   * none of Filament's hooks trusted in it (codex/hooks.js): it is none of a turn's. Its reader is kept in `held` while
   * it runs (its notifications go there), `what` says what it is for on the record, and a stop interrupts its turn,
   * `stopped` saying so. Let go of however it ends; the app-server is not let go of meanwhile (the bug report's P3).
   * @param {CodexProcess} proc @param {any} upstream @param {CodexConv} conv
   * @param {{ config: Record<string, unknown> | undefined, text: string, signal: AbortSignal | null, held: Map<string, ReturnType<typeof createCodexReader>>, what: string, stopped: string, serviceTierForTurn?: string, question?: { current: () => boolean, model: string, effort: string | null, images: import("../../../core/media.js").SteerImage[] } }} o
   * @returns {Promise<{ text: string, usage: ReturnType<ReturnType<typeof createCodexReader>["usage"]>["usage"] }>}
   */
  async #askFork(proc, upstream, conv, { config, text, signal, held, what, stopped, serviceTierForTurn, question }) {
    const model = question ? question.model : conv.modelId;
    const effort = question ? question.effort : conv.effort;
    const settings = proc.opened.get(conv.sessionId);
    const out = { text: "", tools: [], linesAdded: 0, linesRemoved: 0, title: null, agentModel: null, error: null };
    let forkId = "";
    /** @type {ReturnType<typeof createCodexReader> | null} */
    let reader = null;
    /** @type {() => void} */
    let unhook = () => {};
    let moved = false;
    let interrupted = false;
    const interrupt = () => {
      const turnId = reader?.turnId();
      if (!turnId || interrupted) return;
      interrupted = true;
      void proc.request("turn/interrupt", { threadId: forkId, turnId }, 15000).catch(() => {});
    };
    signal?.addEventListener("abort", interrupt, { once: true });
    const free = this.working(proc, upstream.id);
    const separate = (/** @type {string} */ id) => id && id !== conv.sessionId && !proc.loaded.has(id) && !this.weighs.has(id) && !this.summaries.has(id);
    const late = (/** @type {any} */ reply) => {
      const id = String(reply?.thread?.id || "");
      if (separate(id) && !proc.exited) void proc.request("thread/unsubscribe", { threadId: id }, 15000).catch(() => {});
    };
    try {
      const made = await proc.request(
        "thread/fork",
        { ...settings, ...(config ? { config: Object.fromEntries(Object.entries(config).filter(([k]) => k !== HOOKS_STATE)) } : {}), threadId: conv.sessionId, cwd: conv.cwd, ephemeral: true, excludeTurns: true, approvalPolicy: "untrusted", sandbox: "read-only", ...(model ? { model } : {}) },
        0,
        signal,
        late,
      );
      const id = String(made?.thread?.id || "");
      if (!separate(id)) throw new Error("Codex did not return a separate thread for the fork.");
      forkId = id;
      if (question && (made.thread.ephemeral !== true || made.thread.forkedFromId !== conv.sessionId || made.model !== model ||
        made.sandbox?.type !== "readOnly" || made.approvalPolicy !== "untrusted" || !question.current()))
        throw new Error("Codex could not confirm a temporary read-only fork of this thread on the same model. The question was not sent.");
      const r = createCodexReader({
        threadId: forkId, out, onEvent: () => {}, notes: [], turn: { bridgePlan: () => false }, version: proc.version,
        onRerouted: (name) => {
          if (question && name !== model) {
            moved = true;
            interrupt();
          }
        },
      });
      reader = r;
      held.set(forkId, r);
      this.#op(`forked a Codex thread on ${upstream.id} ${what} (${short(forkId)})`, {
        sub: "fork",
        detail: { upstream: upstream.id, method: "thread/fork", sessionId: forkId, from: conv.sessionId },
        ref: { upstreamId: upstream.id, sessionId: forkId },
      });
      if (signal?.aborted) throw new Error("stopped before Codex was asked");
      const input = [{ type: "text", text, text_elements: [] }, ...(question?.images || []).map((p) => ({ type: "image", url: `data:${p.mediaType};base64,${p.data}` }))];
      const res = await proc.request("turn/start", { threadId: forkId, input, ...(effort ? { effort } : {}), ...(serviceTierForTurn ? { serviceTierForTurn } : {}) });
      r.turnId(String(res?.turn?.id || ""));
      // A stop while the turn was being started had no turn to interrupt yet.
      if (signal?.aborted || moved) interrupt();
      const exit = proc.ending(`its fork ${what}`);
      unhook = exit.unhook;
      const ended = /** @type {any} */ (await Promise.race([r.ended, exit.gone]));
      if (moved) throw new Error("Codex moved the side question to another model. Filament stopped the fork without retrying.");
      if (signal?.aborted || String(ended?.status) === "interrupted") throw new Error(stopped);
      const failure = ended?.error || out.error;
      const kind = failure && codexError(failure).data.errorKind;
      const usage = r.usage().usage;
      if (held === this.summaries && (kind === "misalignmentPolicyViolation" || kind === "cyberPolicy" || ended?.stopReason === "refusal"))
        throw new SummaryRefusal({ category: kind || null, explanation: null }, ended?.id || r.turnId(), null, agentTitle(upstream), usage);
      if (String(ended?.status) === "failed") throw codexError(failure);
      return { text: out.text, usage };
    } finally {
      unhook();
      signal?.removeEventListener("abort", interrupt);
      if (forkId) held.delete(forkId);
      // An app-server let go of meanwhile stops once the fork is let go of.
      void (forkId && !proc.exited
        ? proc.request("thread/unsubscribe", { threadId: forkId }, 15000).catch((e) => this.log("debug", `[codex] thread/unsubscribe ${short(forkId)}: ${e.message}`))
        : Promise.resolve()
      ).finally(free);
    }
  }

  /**
   * Keep the identity of the confirmed turn, without keeping its reader or reopening a thread that has since closed.
   * @param {string} key @param {CodexConv} conv @param {CodexProcess} proc @param {string} upstreamId
   * @param {{ name: string | null }} selected @param {string | null} effort @param {string | undefined} tier
   * @returns {import("../turn-bridge.js").SideFork}
   */
  #sideFork(key, conv, proc, upstreamId, selected, effort, tier) {
    const parent = new WeakRef(conv);
    const processRef = new WeakRef(proc);
    const revision = proc.accountRevision;
    const id = conv.sessionId;
    return async (text, images, signal, same) => {
      const thread = this.convs.get(key);
      const server = this.procs.get(upstreamId);
      const model = selected.name;
      const current = () => selected.name === model && same() && this.convs.get(key) === thread && thread?.sessionId === id && this.turns.get(id)?.conv === thread &&
        this.procs.get(upstreamId) === server && !!server && !server.exited && server.accountRevision === revision && server.loaded.has(id);
      if (!model || !thread || !server || thread !== parent.deref() || server !== processRef.deref() || !current())
        throw new Error("Codex no longer holds this thread on the original account. Wait for another reply.");
      const config = /** @type {Record<string, any>} */ (server.opened.get(id)?.config || {});
      const given = addressGiven(addressKept(String(config[OWN_SERVER]?.url || "")));
      if (!given) throw new Error("This Codex thread cannot give the fork a separate tool connection.");
      this.weighing.set(given.token, { conv: thread, parent: null });
      try {
        const r = await this.#askFork(server, { id: upstreamId }, thread, {
          config: { ...config, [OWN_SERVER]: { ...config[OWN_SERVER], url: given.url } },
          text, signal, serviceTierForTurn: tier, held: this.weighs, what: "for a side question",
          stopped: "The side question was stopped.", question: { model, effort, images, current },
        });
        return { text: r.text, usage: r.usage, model, effort };
      } finally {
        this.weighing.delete(given.token);
      }
    };
  }

  /**
   * Whether a fork of a running turn's thread may weigh the person's note now (k16 for Codex, the turn's `steer.fork`,
   * MT-20): true, or why not in words — the turn is ending, no app-server holds its thread open, its version forks no
   * thread, or the thread was opened without Filament's server, whose address a fork is given one of its own of.
   * Codex 0.163 forks a thread while a turn of it runs, the fork reading the turn's prompt and the calls before it with
   * the thread's instructions and tools (the traits `fork.midTurn`, `fork.history`, `fork.sameStart`).
   * @param {LiveTurn} turn @returns {true | string}
   */
  #forkable(turn) {
    const t = /** @type {any} */ (turn);
    if (t.done) return "the turn is ending";
    const proc = t.proc;
    if (!proc || proc.exited) return "no app-server of Codex's holds its thread open now";
    if (!codexProfile(proc.version).sessions.fork) return "this version of Codex forks no thread";
    const own = /** @type {any} */ (proc.opened.get(String(t.conv?.sessionId || ""))?.config?.[OWN_SERVER]);
    if (typeof own?.url !== "string" || !addressGiven(addressKept(own.url))) return "the thread holds no address of Filament's to give a fork its own";
    return true;
  }
  /**
   * A fork of a running turn's thread weighs the person's note while Codex works on (k16 for Codex, the forked steer,
   * MT-20): forked as the thread stands (`#askFork`), Filament's server at an address of the fork's own (`#weighAt`),
   * so nothing it calls is taken for the turn's and its calls are refused but reading; prompted once; → its words and
   * what it spent. A stop (`signal`) interrupts it; it is let go of however it ends.
   * @param {LiveTurn} turn @param {any} upstream @param {string} prompt @param {AbortSignal} signal @param {string} [serviceTierForTurn]
   * @returns {Promise<{ text: string, usage: { input: number, cacheRead: number, cacheWrite: number, output: number } | null }>}
   */
  async #weighFork(turn, upstream, prompt, signal, serviceTierForTurn) {
    const can = this.#forkable(turn);
    if (can !== true) throw new Error(can);
    const t = /** @type {any} */ (turn);
    const conv = /** @type {CodexConv} */ (t.conv);
    const proc = /** @type {CodexProcess} */ (t.proc);
    const config = /** @type {Record<string, any>} */ (proc.opened.get(conv.sessionId)?.config || {});
    const given = /** @type {{ url: string, token: string }} */ (addressGiven(addressKept(String(config[OWN_SERVER].url))));
    this.weighing.set(given.token, { conv, parent: turn });
    try {
      const r = await this.#askFork(proc, upstream, conv, { config: { ...config, [OWN_SERVER]: { ...config[OWN_SERVER], url: given.url } }, text: prompt, signal, serviceTierForTurn, held: this.weighs, what: "to weigh the person's message", stopped: "stopped while the fork weighed the message" });
      return { text: r.text, usage: r.usage ? { input: r.usage.input, cacheRead: r.usage.cacheRead, cacheWrite: r.usage.cacheWrite, output: r.usage.output } : null };
    } finally {
      this.weighing.delete(given.token);
    }
  }

  /**
   * Whether Codex compacts a harness chat's thread itself when asked (HarnessV3-ACP AC5-5: `thread/compact/start`), as
   * its app-server holds the thread open: "fork" where its version forks a thread, which keeps the thread from before
   * for Undo; else "session". Null with no such thread, one the chat's next turn leaves (`base`), or a version without
   * it.
   * @param {import("../../../core/ports.js").AgentChat} where
   * @returns {"fork" | "session" | null}
   */
  compacts(where) {
    const conv = this.convs.get(this.#chatKey(where));
    if (!conv || !this.#ownAt(conv, where.upstream) || moveFor(conv, where.base ?? null).move !== "stay") return null;
    const p = codexProfile(this.#versionAt(where.upstream));
    return !p.reportsCompaction ? null : p.sessions.fork ? "fork" : "session";
  }
  /**
   * Codex compacts a harness chat's thread itself (HarnessV3-ACP AC5-5), queued after the chat's turns: forked first
   * where it forks one and `fork` asks — the copy, kept on disk and not loaded, is the thread from before — then
   * `thread/compact/start`, which takes no instructions, its compaction a turn of its own. Once Codex says it
   * compacted, `record` lists it and names the row the thread stands on from then on, and the fork stays on the record
   * as the thread from before it, for Undo; a failure, a stop or a refusal from `record` deletes the fork. No clock ends
   * it (HarnessV3-FailurePoints §4 B): a stop does.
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
  async #compactOwn({ upstream, fork, record, base = null, signal = null, onEvent = null }, convKey) {
    const conv = this.convs.get(convKey);
    if (!conv || !this.#ownAt(conv, upstream)) throw new Error("Codex holds no open thread of this chat to compact");
    if (moveFor(conv, base).move !== "stay") throw new Error("the chat's next message leaves this thread (a compaction was undone, or made since): nothing to compact in it");
    const proc = await this.#openAgain(upstream, conv, signal);
    // Its app-server says for itself whether this version has a compaction of its own.
    if (!codexProfile(proc.version).reportsCompaction) throw new Error("Codex has no compaction of its own that Filament can ask for in this version");
    const tid = conv.sessionId;
    const out = { text: "", tools: [], linesAdded: 0, linesRemoved: 0, title: null, agentModel: null, error: null };
    let forkId = "";
    let compactedNow = false;
    /** Codex's own id of the compaction, its item's: one compaction is one row of the chat's, whoever writes it. */
    let compactionId = "";
    /** @type {ReturnType<typeof createCodexReader> | null} */
    let reader = null;
    /** @type {{ read: (method: string, params: any) => void } | null} */
    let hearing = null;
    /** @type {() => void} */
    let unhook = () => {};
    let interrupted = false;
    // Its turn is named only once Codex starts it (`thread/compact/start` answers without one): a stop before then
    // interrupts it as it starts.
    const interrupt = () => {
      const turnId = reader?.turnId();
      if (!turnId || interrupted) return;
      interrupted = true;
      void proc.request("turn/interrupt", { threadId: tid, turnId }, 15000).catch(() => {});
    };
    signal?.addEventListener("abort", interrupt, { once: true });
    // Another chat's turn on the thread (each resumed it) ends first (the bug report's X5).
    const release = await this.lockSession(tid, signal);
    // The app-server is not let go of while Codex compacts (the bug report's P3).
    const free = this.working(proc, upstream.id);
    const started = Date.now();
    try {
      if (signal?.aborted) throw new Error("stopped before Codex was asked");
      if (fork && codexProfile(proc.version).sessions.fork) {
        const made = await proc.request("thread/fork", { threadId: tid, cwd: conv.cwd, ephemeral: false, excludeTurns: true }, 0, signal);
        forkId = String(made?.thread?.id || "");
        if (!forkId) throw new Error("Codex forked no thread (its thread/fork answered without one)");
        // Kept on disk, not loaded: an undo resumes it.
        await proc.request("thread/unsubscribe", { threadId: forkId }, 15000).catch((e) => this.log("debug", `[codex] thread/unsubscribe ${short(forkId)}: ${e.message}`));
        this.#op(`forked a Codex thread on ${upstream.id}: the thread from before its own compaction (${short(forkId)})`, {
          sub: "fork",
          detail: { upstream: upstream.id, method: "thread/fork", sessionId: forkId, from: tid },
          ref: { upstreamId: upstream.id, sessionId: forkId },
        });
      }
      if (signal?.aborted) throw new Error("stopped before Codex was asked");
      const r = createCodexReader({
        threadId: tid,
        out,
        onEvent: (/** @type {any} */ ev) => {
          if (ev.type !== "compaction") return;
          if (ev.id) compactionId = String(ev.id);
          onEvent?.(ev);
        },
        notes: [],
        turn: { bridgePlan: () => false },
        version: proc.version,
        onCompacted: () => (compactedNow = true),
      });
      reader = r;
      hearing = {
        read: (method, params) => {
          r.read(method, params);
          if (signal?.aborted) interrupt();
        },
      };
      this.compacting.set(tid, hearing);
      await proc.request("thread/compact/start", { threadId: tid });
      if (signal?.aborted) interrupt();
      const exit = proc.ending("its compaction");
      unhook = exit.unhook;
      const ended = /** @type {any} */ (await Promise.race([r.ended, exit.gone]));
      // A compaction Codex finished stands, even with a stop that came too late for it.
      if (!compactedNow) {
        if (signal?.aborted || String(ended?.status) === "interrupted") throw new Error("stopped while Codex compacted");
        if (String(ended?.status) === "failed") throw codexError(ended?.error || out.error);
        throw new Error("its compaction ended without a compaction");
      }
      // What the thread holds now, where Codex counted it as its compaction ended.
      const held = r.held();
      /** @type {import("../../../core/ports.js").AgentOwnCompaction} */
      const facts = { tokensBefore: Number(conv.context?.used) || 0, tokensAfter: held?.used || 0, ms: Date.now() - started, usage: r.usage().usage, forked: !!forkId, instructed: false, ...(compactionId ? { compactionId } : {}), session: tid, ...(owes(conv) ? { owes: true } : {}) };
      // The thread as it stood before, with what it had of Filament's context then.
      const was = forkId ? { ...conv, sessionId: forkId, given: conv.given ? stateOf(conv.given) : conv.given, before: conv.before ?? null, made: true } : null;
      if (held) conv.context = { ...(conv.context || {}), used: held.used, ...(held.size ? { size: held.size } : {}) };
      // What Filament said ahead of its prompts may be summarised away: the next prompt says it again (AC4-1).
      if (conv.given) codexCompacted(conv.given, conv);
      const id = record(facts);
      if (was) conv.before = was;
      conv.basedOn = id;
      this.#save();
      forkId = "";
      return facts;
    } finally {
      unhook();
      signal?.removeEventListener("abort", interrupt);
      if (hearing && this.compacting.get(tid) === hearing) this.compacting.delete(tid);
      release();
      // An app-server let go of meanwhile stops once the thread it made is let go of.
      void (forkId ? this.#dropMade({ ...conv, sessionId: forkId, made: true }, proc) : Promise.resolve()).finally(free);
    }
  }

  /**
   * Where Filament's tools stand for a thread given this MCP token (HarnessV3-ACP AC4-2, AC4-5): its chat's session and
   * the turn running in it, and the graph's tool where the thread was given it. Codex runs its own commands and edits,
   * so the file tools are never its (`native: false`). A fork weighing the person's note holds an address of its own
   * (`#weighAt`). Null for a token no thread has.
   * @param {string} token @returns {import("../../../core/ports.js").McpContext | null}
   */
  contextForMcpToken(token) {
    if (!token) return null;
    const w = this.weighing.get(token);
    if (w) return this.#weighAt(w);
    // What it answered the thread as Codex listed it, which a fork of it is answered (`#weighAt`).
    const opened = this.keepsOpened(token);
    for (const c of this.convs.values()) if (c.mcpToken === token) return { ...this.#mcpAt(c), opened };
    const p = this.pendingMcp.get(token);
    return p ? { opened, conv: null, turn: null, cwd: p.cwd, upstream: p.upstream, native: false, chain: p.chain, results: p.results ?? null, turnId: null, graph: p.graph, report: p.report, launch: p.launch, held: p.launch === true && p.held === true, visuals: p.visuals === true, artifacts: p.artifacts === true, thread: p.thread === true, flow: p.flow === true, browser: p.browser === true, skills: p.skills === true, leftOut: p.leftOut === true, confined: p.confined === true, by: p.by ?? null, ...(p.space === false ? { space: false } : {}), patienceMs: TOOL_TIMEOUT_SEC * 1000, shape: p.shape ?? this.#shapeOf(String(p.upstream?.id || "")), door: p.door ?? null, emit: null } : null;
  }
  /**
   * Where Filament's tools stand for a chat's thread (`contextForMcpToken`).
   * @param {CodexConv} c @returns {import("../../../core/ports.js").McpContext}
   */
  #mcpAt(c) {
    const turn = this.turns.get(c.sessionId) || null;
    const live = turn && !turn.done ? turn : null;
    return {
      conv: c,
      turn,
      cwd: c.cwd,
      upstream: { id: c.upstreamId, name: c.upstreamId, acp: this.latestAcp.get(c.upstreamId) || {} },
      native: false,
      chain: turn?.toolsAt?.chain ?? null,
      // The conversation's key at Filament's MCP door, the one the thread's answers are kept whole under (s6 g-results).
      results: turn?.toolsAt?.door ?? null,
      turnId: live?.toolsAt?.turn ?? null,
      graph: c.toolsGraph === true,
      report: c.toolsReport === true,
      launch: !!c.toolsLaunch,
      // Codex's own sub-agents off beside Filament's (`CODEX_OWN_AGENTS_OFF`), so the words say so plainly.
      held: !!c.toolsLaunch && ownOffIn(c.opened),
      visuals: c.toolsVisuals === true,
      artifacts: c.toolsArtifacts === true,
      thread: c.toolsThread === true,
      flow: c.toolsFlow === true,
      browser: c.toolsBrowser === true,
      skills: c.toolsSkills === true,
      // The sub-agent, and a card without the Space, as its newest turn says them: the token the thread opened with
      // goes as it opens (the bug hunt of 11-08: its calls were nobody's, and the Space its card has none of given).
      by: turn?.toolsAt?.by ?? null,
      ...(turn?.toolsAt?.space === false ? { space: false } : {}),
      // A chat Memory settings leave out, as its newest turn says: none of memory's tools.
      leftOut: turn?.toolsAt?.leftOut === true,
      // A caller that reaches its own project's sessions alone, as its newest turn says; with none to place the caller
      // (a restart, a turn ended long ago), unsaid: Filament's server keeps memory's tools to the project then.
      ...(turn ? { confined: turn.toolsAt?.confined === true } : {}),
      patienceMs: TOOL_TIMEOUT_SEC * 1000,
      // What Filament's own tools are shaped for: Codex's probed limits by name (core/tool-shape.js), as the thread opened
      // with them, so its list never moves with a version that names other ones; else as its app-server runs now.
      shape: c.toolsShape ?? this.#shapeOf(c.upstreamId),
      // Its door to the chat's servers at Filament's MCP door, as the thread opened (s6 g-door).
      door: c.toolsDoor ?? null,
      // What the call says once it is done goes to the request it came in under, should the turn end meanwhile (`sayer`).
      emit: live ? live.sayer() : null,
      // A call of Filament's own that acts for the agent — the browser — judged by the chat's switch (AT-D7).
      permit: (/** @type {any[]} */ calls, /** @type {string} */ what, /** @type {{ signal?: AbortSignal | null } | undefined} */ o) => this.permitCalls(live, { id: c.upstreamId, name: c.upstreamId }, calls, what, o),
      judgeNow: (/** @type {any[]} */ calls) => this.judgeNow(live, calls),
      modeNow: () => this.modeNow(live),
      // A command's ask on another machine, put to the person on the turn's card (the remote-agents plan's c-tools),
      // and the session's rule that asks first for one.
      askPerson: (/** @type {any} */ form, /** @type {any} */ o) => this.askPerson(live, form, o),
      rulesAsk: (/** @type {any[]} */ calls) => this.rulesAsk(live, calls),
      // A fork of the thread writes Filament's summary (AC5-4): Filament's tools refuse their calls.
      writing: this.writing.has(c),
      // Its hooks, where the thread trusts Filament's (codex/hooks.js): calls of the hook tool, answered by the running
      // turn (its `toolsAt.hookAnswer`, app/acp-turn.js) through the hook door, in Codex's words; none between turns.
      // A fault of Filament's own in answering one is said on that turn's record, once a turn. The thread's trust is
      // read off the process the turn runs on, which may have been let go of since (`letGo`), else the upstream's.
      // A hook of a sub-agent thread of Codex's own, which opens with its thread's config, is none of the turn's
      // calls: it carries on, said once on the record — the turn's objection, its owed words and its turn-end are its
      // main thread's. Codex says on its stream what a hook is about before it runs the hook, which comes over this
      // server: the hook waits for the turn's reader to have read it (`#hookReadUp`).
      ...(hooksIn((live?.proc ?? this.procs.get(c.upstreamId))?.opened.get(c.sessionId))
        ? {
            hookTool: codexHookAnswer,
            hookAnswer:
              live && typeof live.toolsAt?.hookAnswer === "function"
                ? async (/** @type {string} */ event, /** @type {any} */ payload, /** @type {import("../turn-bridge.js").HookHold} */ o = {}) => {
                    const reader = [...this.readers].find((r) => r.turn === live)?.reader;
                    const whose = reader ? await this.#hookReadUp(live, c, reader, event, payload, [o.signal, live.over.signal]) : "own";
                    if (whose === "none") return {};
                    if (whose === "sub") {
                      const t = /** @type {any} */ (live);
                      if (!t.subHooked) (t.notes ||= []).push("codex: the hooks of a sub-agent thread of Codex's own carried on: Filament's hooks answer its main thread's calls alone");
                      t.subHooked = true;
                      return {};
                    }
                    const own = live.toolsAt?.hookAnswer;
                    if (typeof own !== "function") return {};
                    if (event !== "PreToolUse") return own(event, payload, o);
                    // A call the turn's own rules refuse — the person's objection, their pre-tool hooks, the sleep rule —
                    // Codex starts no item for: its cards are drawn here, ended as the turn refused it (`hookRefused`).
                    /** @type {import("../turn-bridge.js").HookRefusal | null} */
                    let refusal = null;
                    const said = /** @type {any} */ (await own(event, payload, { ...o, refused: (r) => void (refusal = r) }));
                    const decided = said?.hookSpecificOutput?.permissionDecision;
                    // Drawn as the call the hooks left it: one rewritten before its refusal, as rewritten.
                    const r = /** @type {import("../turn-bridge.js").HookRefusal | null} */ (refusal);
                    if (decided === "deny" && r) this.#cardsRefused(c, r.input ? { ...payload, tool_input: r.input } : payload, r, o.sent);
                    // Before a call the turn's own answer leaves undecided, the session's switch (`#refusedAtHook`); before
                    // one the person's hooks rewrote, the switch judges the call as it will run, as the loop's judges a
                    // rewrite: this hook is Filament's last word on it before it runs, and Codex's approval may ask nothing.
                    const rewrite = decided === "allow" ? said.hookSpecificOutput.updatedInput : undefined;
                    if (decided && !rewrite) return said;
                    return (await this.#refusedAtHook(live, c, rewrite ? { ...payload, tool_input: rewrite } : payload, o.sent)) || said;
                  }
                : null,
            hookFault: live
              ? (/** @type {string} */ why) => {
                  if (live.hookFaulted || live.done) return;
                  live.hookFaulted = true;
                  // The turn's notes (`#turnOn`), which its record keeps.
                  const t = /** @type {any} */ (live);
                  (t.notes ||= []).push(`codex: ${why}`);
                }
              : null,
          }
        : {}),
    };
  }
  /**
   * Where Filament's tools stand for a fork that weighs the person's note beside a running turn (k16 for Codex, MT-20):
   * as for the thread it was forked from, under the turn it was forked under — its chat, its flags —, and answered the
   * words and tools the thread's address was as Codex listed them (`asOpened`, `ownOpened`), so its prompt is the
   * thread's, which the provider's cache holds; but bound to no turn: none of its calls is the turn's, nothing it says
   * reaches the turn's events, it asks nobody, its calls are refused but reading (http/mcp.js `weighs`), and no hook of
   * Filament's runs in it: its hooks are its own (`ownHooks`), with no handle to answer them, so one that came would be
   * said as a fault (http/agent-hooks.js).
   * @param {{ conv: CodexConv, parent: LiveTurn | null }} w @returns {import("../../../core/ports.js").McpContext}
   */
  #weighAt(w) {
    const { hookTool: _tool, hookAnswer: _answer, hookFault: _fault, ...base } = /** @type {any} */ (this.#mcpAt(w.conv));
    return { ...base, asOpened: this.ownOpened.get(String(w.conv.mcpToken || "")) ?? null, turn: null, turnId: null, emit: null, permit: null, judgeNow: null, modeNow: null, askPerson: null, rulesAsk: null, writing: !w.parent, weighs: !!w.parent, ownHooks: true };
  }

  /**
   * One turn: the thread found or started, what it missed handed over as history, `turn/start`, and Codex's
   * notifications read until it completes. The thread's lock, once the turn takes it, is let go of at its end.
   * @param {any} opts @param {{ flat: any[], convKey: string, cwd: string, turn: any }} at
   */
  async #runTurn(opts, at) {
    const held = { release: () => {} };
    try {
      return await this.#turnOn(opts, at, held);
    } catch (/** @type {any} */ e) {
      // A stop that ended a wait on Codex's answer — its start, the thread opened, its history handed over — ends the
      // turn as Codex's own interrupt does (HarnessV3-FailurePoints §4 B).
      if (!opts.signal?.aborted || e?.name !== "AbortError") throw e;
      const { turn, cwd } = at;
      const notes = turn.notes || [];
      notes.push(`codex: ${e.message}`);
      return { tools: [], stopReason: "cancelled", sessionId: null, reused: false, seeded: false, resumed: false, cwd, notes, structured: turn.structured || [], bridge: turn.bridgeEffective ?? null, steering: false };
    } finally {
      held.release();
    }
  }
  /**
   * The turn's work (`#runTurn`): `held.release` lets go of the thread's lock once the turn takes it.
   * @param {any} opts @param {{ flat: any[], convKey: string, cwd: string, turn: any }} ctx
   * @param {{ release: () => void }} held
   */
  async #turnOn(opts, { flat, convKey, cwd, turn }, held) {
    const { upstream, modelId, format, body, cwdHint, headers = {}, signal, conversationId = null, effort = null, resumeSessionId = null } = opts;
    const { mcpBase = null, context = null, bare = false, ownTurns = 0 } = opts;
    const acp = upstream.acp || {};
    this.latestAcp.set(upstream.id, acp);
    const onEvent = turn.emit;
    const lastIdx = flat.map((m) => m.role).lastIndexOf("user");
    const last = lastIdx >= 0 ? flat[lastIdx] : { role: "user", text: "Continue." };
    const history = flat.slice(0, lastIdx >= 0 ? lastIdx : flat.length);
    const where = determineCwd(acp, flat, cwdHint);
    /** @type {string[]} */
    const notes = [];
    /** @type {import("../../../core/notes.js").Positioned[]} */
    const structured = [];
    turn.notes = notes;
    turn.structured = structured;
    pushNote(notes, structured, { kind: "cwd", cwd, where: where.where, blocked: where.blocked, ignored: where.ignored });
    notes.push(`codex: conversation ${convKey} (${conversationId ? "client session id" : "fingerprint of the first message"})`);
    const reminders = flat.reduce((n, m) => n + (m.reminders || 0), 0);
    if (reminders) notes.push(`codex: ${reminders} <system-reminder> block(s) from the client removed (they address the client's own model, not the agent)`);
    const proc = await this.getProcess(upstream, { turn, signal });
    const revision = proc.accountRevision;
    const worker = turn.sessionPurpose === "worker" ? this.#workerGuard(upstream, proc) : null;
    const wake = CODEX_WAKES[proc.version];
    if (worker) await worker();
    // A previous account notification may still have its account/read in flight.
    if (opts.beforePrompt && revision) await this.#readAccount(upstream, proc);
    await this.#signedIn(upstream, proc);
    // What trusts Filament's hooks in a thread this turn opens with Filament's server (codex/hooks.js).
    const hookTrust = await this.#hookTrust(proc, signal);
    const requested = turn.sessionPurpose === "job" ? "inherit" : opts.codexSpeed ?? "inherit";
    const inherited = turn.sessionPurpose === "worker" && opts.codexSpeedInherited === true;
    const models = await this.listModels(upstream, { force: requested === "fast" }).catch((e) => {
      if (requested === "fast" && !inherited) throw speedUnavailable("Codex could not check Fast on this account. Refresh its models and try again.");
      notes.push(`codex: model list unavailable (${String(e.message).slice(0, 120)})`);
      return { items: [], names: [] };
    });
    const sel = selectCodexModel(modelId, effort, models.items, upstream.models || []);
    /** A pending message is for one selection. Do not send it on the usual fallback. @param {typeof sel} selection */
    const unavailable = (selection) => selection.notes.some((n) => typeof n !== "string" && (n.kind === "model-not-offered" || n.kind === "effort-not-applied"));
    const missing = sel.notes.some((n) => typeof n !== "string" && n.kind === "model-not-offered");
    if (requested !== "inherit" && missing && !inherited)
      throw speedUnavailable("Codex did not offer this model. Choose an available model before setting its speed.", true);
    const offer = offerFor(proc.version, models.items, sel.model);
    /** Only a parent's preference can yield. Never request priority on a fallback model. @param {typeof offer} target */
    const choiceFor = (target, fallback = false) => {
      if (!inherited || requested === "inherit") return requested;
      if (!target.supported) return "inherit";
      return requested === "fast" && (!target.fast || fallback) ? "standard" : requested;
    };
    const choice = choiceFor(offer, missing);
    if (choice !== requested) notes.push(`codex: inherited speed ${requested} is unavailable for this worker. Using ${choice === "inherit" ? "the Codex default" : "Standard"}.`);
    const speed = speedForTurn(choice, offer);
    const checkAccount = (sending = false) => {
      const changed = revision !== proc.accountRevision || proc !== this.procs.get(upstream.id);
      if (worker && changed) throw Object.assign(new Error("The Codex account changed while preparing the worker."), { code: "ACCOUNT_CHANGED" });
      if (requested !== "inherit" && changed)
        throw speedUnavailable("The Codex account changed while preparing the turn. Check the account and speed before trying again.");
      if (!opts.beforePrompt) return;
      if (changed) throw Object.assign(new Error("The Codex account changed while preparing the turn."), { code: "ACCOUNT_CHANGED" });
      opts.beforePrompt(this.#accountRecord(upstream.id), sending);
    };
    if (opts.beforePrompt && (!models.items.length || unavailable(sel)))
      throw Object.assign(new Error("Codex could not confirm the selected model and effort on this account."), { code: "ACCOUNT_CHANGED" });
    if (opts.reserved && unavailable(sel)) throw new Error("Codex did not offer the selected model and effort. The waiting messages were not sent.");
    for (const n of sel.notes) typeof n === "string" ? notes.push(n) : pushNote(notes, structured, n);
    const mode = /^(plan|ask|read-only)$/i.test(String(opts.mode || acp.mode || "agent")) ? "plan" : "agent";
    // Plan mode reads only, whatever the policy or the switch: Codex's sandbox read-only, every command it does not
    // know to be safe brought to Filament, and only reads allowed. In a harness session the session's switch answers
    // Codex otherwise (AC3-2), and its mode as the turn starts sets the sandbox.
    const policy = mode === "plan" ? "read-only" : this.policyOf(acp, upstream.id);
    const switched = mode !== "plan" && turn.permits ? String(turn.permits.mode()) : null;
    const want = switched ? switchPolicy(switched) : codexPolicy(policy);
    turn.policy = policy;
    turn.plan = mode === "plan";
    if (mode === "plan") notes.push("codex: plan mode: Codex reads only (its sandbox read-only, its commands asked of Filament)");
    if (switched) notes.push(`codex: the session's switch (${switched}) answers Codex: it asks before each change and each command it does not know to be safe, in a ${want.sandbox} sandbox`);
    turn.bridgeEffective = turn.bridge === "off" ? "off" : "prompts";
    if (turn.bridge === "full" || turn.bridge === "native")
      notes.push(`codex: client bridge ${turn.bridge} is not available for Codex, which runs its own commands and edits; its plan and its questions still reach the client`);
    const sysText = acp.forwardSystemPrompt === true ? history.filter((m) => m.role === "system").map((m) => m.text).join("\n\n") : "";
    // Filament's own tools reach a thread as an MCP server in its config, as it opens: memory's while their switch is
    // on — never for a chat Memory settings leave out (D4 of 11-01) — the task graph's while the session's is (AC4-2,
    // AC4-5). The dotted key adds Filament's server beside the
    // person's own; `mcp_servers` whole would replace theirs. Codex runs them without asking (`approve`): Filament
    // judges its tools where they act, as it does an ACP agent's calls to them (turn-bridge `loopCalls`). Codex's own
    // way (`auto`) asks the person before each call of a tool that doesn't say it only reads (AC4's drive).
    const memoryWanted = !turn.toolsAt?.none && !turn.toolsAt?.leftOut && !!this.agentTools?.memoryOn();
    const graphWanted = !!turn.toolsAt?.graph;
    // A graph task's sub-agent's report (AC6-1): its thread is its own, opened for it.
    const reportWanted = !!turn.toolsAt?.report;
    // What the session offers Codex of Filament's sub-agents (HarnessV4_Tasks E12 step 2, E15 step 3), as one word: a
    // plain chat's agent tool, and whom it may ask.
    const launchWanted = String(turn.toolsAt?.launch || "");
    // A harness chat shows the agent's visuals (HarnessV4_Visuals_Plan E16).
    const visualsWanted = !!turn.toolsAt?.visuals;
    // And makes its artifacts (HarnessV4_Artifacts_Plan E18).
    const artifactsWanted = !!turn.toolsAt?.artifacts;
    // And designs flows beside its chat, where it is its own agent (OA3), and starts threads of it (app/threads.js).
    const threadWanted = !!turn.toolsAt?.thread;
    const flowWanted = !!turn.toolsAt?.flow;
    // And its agents drive the chat's browser (HarnessV4_AgentTools_Plan AT-D7).
    const browserWanted = !!turn.toolsAt?.browser;
    // And its chat offers skills (HarnessV4_Skills_Plan S1-1).
    const skillsWanted = !!turn.toolsAt?.skills;
    // And its chat's project has its Space, made and switched on (the owner's of 11-08, h3): made partway through, it
    // reaches the thread at the next message; switched off or deleted, it goes the same way.
    const spaceWanted = !!turn.toolsAt?.spaceOn;
    // A sub-agent of Filament's is served Filament's tools as one on Claude Code is (acp/toolset.js): its
    // background_command, and its envelope to whoever launched it.
    const subWanted = !!turn.toolsAt?.by;
    const wantMcp = !!mcpBase && (subWanted || memoryWanted || graphWanted || reportWanted || !!launchWanted || visualsWanted || artifactsWanted || threadWanted || flowWanted || browserWanted || skillsWanted || spaceWanted);
    // Codex's own tools held back where Filament's stand in for them (`CODEX_HOLDS`), as Claude Code's are
    // (acp/toolset.js `blocked`): its sub-agents where Filament's agent tool is given, and in every sub-agent;
    // its sleep where Filament's server serves a chat's agent, which comes back with come_back, or a sub-agent, whose run
    // ends with its report; and a sub-agent's question to the person,
    // as the loop's sub-agent goes without ask.
    /** @type {Record<CodexHeld, boolean>} */
    const holds = { subagents: subWanted || (wantMcp && !!launchWanted), wakes: wantMcp && (!!launchWanted || subWanted), ask: subWanted };
    const heldKinds = /** @type {CodexHeld[]} */ (Object.keys(CODEX_HOLDS)).filter((k) => holds[k]);
    const ownHeld = holds.subagents;
    // The person's switches off (`loop.tools`) that stand for Codex's own tools (`CODEX_HELD_FOR`, k13, SS-28): its
    // thread opens without them, as the loop goes without its own hand, and its standing context names them.
    const switchedOff = new Set(Array.isArray(turn.toolsAt?.off) ? turn.toolsAt.off : []);
    const offFor = Object.entries(CODEX_HELD_FOR).filter(([sw]) => switchedOff.has(sw));
    const offNamed = [...new Set(offFor.flatMap(([, h]) => h.tools))];
    /** What of Codex's own the thread is opened holding back: for Filament's tools, and by the person's switches. */
    const holdConfig = Object.assign({}, ...heldKinds.map((k) => CODEX_HOLDS[k]), ...offFor.map(([, h]) => h.config));
    // The standing context (AC4-1) goes in the developer instructions at every open, after the client's own: the chat's
    // instruction files as they stand now (k5b) — what a thread loaded again read otherwise is said beside its prompt.
    // The chat's Read-only mode stands in it, as for an ACP agent (acp/prompt.js `modeBlocks`, SS-29): the switch where a
    // harness chat's turn has one, else the upstream's policy — so a refusal it brings is no answer of the person's, and
    // Codex's compaction of its thread leaves it in place (CP-06). So do the chat's added folders, which a thread takes no
    // other way (SS-02, core/added-folders.js): its sandbox bounds what it writes, not what it reads. A change goes
    // beside the next prompt (below).
    const sessionMode = () => this.modeNow(turn) ?? (this.policyOf(acp, upstream.id) === "read-only" ? "read-only" : null);
    // And the tools its person's switches keep from it, as the thread holds them back (SS-28, `toolsOffBlocks`).
    // The person's own MCP servers (HarnessV4_Overnight_Plan OV-D15, OV-D16): the card's and the chat's, one dotted
    // config key each beside Filament's, so the servers in the person's own Codex config stay. Codex asks before each
    // call of theirs its own way, which reaches the chat's switch.
    // Another machine's agents' chat (app/acp-turn.js `fenced`) is given none of them, and those of the person's own
    // Codex config are off (`theirsOff`).
    const fenced = turn.toolsAt?.agentsChat === true;
    // Each at an address that names Codex's probed limits, so Filament's MCP door shapes their tools for its program
    // (core/tool-shape.js, s6 g-shape) — and, given Filament's own server, that the thread has its door (s6 g-door).
    const limits = this.#limitsAt(upstream);
    const shape = limits ? limitsKey(limits) : null;
    const chat = serversFor(acp, turn.toolsAt?.mcp, { title: agentTitle(upstream), http: true, cwd: true, fenced, clocks: true, shape: { limits, base: String(mcpBase || ""), door: wantMcp } });
    // The thread's door to the chat's servers (http/mcp.js, s6 g-door): Filament's server lists it, its index reaches
    // them, and its words in the standing context name what Codex was not given.
    /** @type {import("../../../core/ports.js").McpDoor | null} */
    const door = wantMcp && chat.door.length && turn.toolsAt?.door ? { chat: String(turn.toolsAt.door), servers: chat.door, shape, split: null } : null;
    const doored = async (/** @type {import("../../../core/ports.js").McpDoor | null | undefined} */ d) => (context && d ? doorBlocks(await this.toolDoorFor(d).catch(() => null)) : []);
    const ownBlocks = (/** @type {readonly string[]} */ named) => (context ? [...modeBlocks(sessionMode()), ...toolsOffBlocks(named), ...addedBlocks(turn.toolsAt?.dirs || [])] : []);
    const opening = [...standingFor(context, givenTools({ graph: wantMcp && graphWanted, launch: wantMcp && !!launchWanted, skills: wantMcp && skillsWanted, thread: wantMcp && threadWanted }), ownHeld), ...ownBlocks(offNamed), ...(await doored(door))];
    const naming = Object.fromEntries(opening.map((b) => [b.id, contextFingerprint(b)]));
    const readsBy = switched === "read-only" && process.platform === "win32" ? READS_ON_WINDOWS : "";
    const devText = [sysText, standingText(opening), readsBy].filter(Boolean).join("\n\n");
    const settings = { approvalPolicy: want.approvalPolicy, sandbox: want.sandbox, ...(sel.model ? { model: sel.model } : {}), ...(devText ? { developerInstructions: devText } : {}) };
    /** A token for this open: what a thread connects with stands for the tools it is given now. */
    const mcpToken = wantMcp ? randomBytes(12).toString("hex") : null;
    // A side agent's compaction line, handed as Claude Code's is: Codex compacts its thread by itself once a turn's
    // context crosses it (`model_auto_compact_token_limit`), in the middle of a turn. A main chat's line is weighed by
    // Filament between turns.
    const sideLine = headers?.["x-filament-subagent"] ? lineOf(headers) : null;
    // Its model calls that the person's own config sends through Filament's door ask it to add nothing (`addsNothingAt`):
    // the door known by Filament's places, a turn given no address of Filament's too, else by the turn's own.
    const doorAsk = addsNothingAt(upstream, filamentsDoor(this.ownPlaces, mcpBase));
    const docsOff = turn.toolsAt?.instructionsOffNext === true;
    const own = { ...codexServers(chat.servers), ...(fenced ? theirsOff(upstream, !!mcpToken) : {}), ...(sideLine ? { model_auto_compact_token_limit: sideLine } : {}), ...(context ? CODEX_BESIDE_GOES : {}), ...(docsOff ? CODEX_DOCS_OFF : {}), ...holdConfig, ...doorAsk.asks };
    const openWith = () => {
      if (!mcpToken) return Object.keys(own).length ? { ...settings, config: own } : settings;
      this.pendingMcp.set(mcpToken, { cwd, upstream: { id: upstream.id, name: upstream.name || upstream.id, acp }, chain: turn.toolsAt?.chain ?? null, results: turn.toolsAt?.door ? String(turn.toolsAt.door) : null, graph: graphWanted, report: reportWanted, launch: !!launchWanted, held: ownHeld, visuals: visualsWanted, artifacts: artifactsWanted, thread: threadWanted, flow: flowWanted, browser: browserWanted, skills: skillsWanted, ...(turn.toolsAt?.leftOut ? { leftOut: true } : {}), confined: turn.toolsAt?.confined === true, ...(turn.toolsAt?.by ? { by: turn.toolsAt.by } : {}), ...(turn.toolsAt?.space === false ? { space: false } : {}), shape, door, at: Date.now() });
      // Filament's hooks, which call its server (codex/hooks.js), trusted in the thread that has it: the turn's words
      // mid-turn go with them (`hooked` below).
      const trusted = "why" in hookTrust ? {} : { [HOOKS_STATE]: hookTrust.state };
      return { ...settings, config: { ...own, [OWN_SERVER]: { url: mcpAddress(String(mcpBase), mcpToken), default_tools_approval_mode: "approve", tool_timeout_sec: TOOL_TIMEOUT_SEC, tool_input_schema_max_bytes: CODEX_SCHEMA_BYTES, omit_tools_from: [...CODEX_UPFRONT.omit_tools_from] }, ...trusted } };
    };

    // The compaction this agent's session of the chat stands on, as a harness turn names it (AC5-1, HarnessV4_Tasks
    // A8): the chat's newest, or a newer one of Filament's copy alone that moved it; null for anyone else's request.
    const base = compactionOf(headers, upstream.id);
    /** @type {CodexConv | null} */
    let conv = this.convs.get(convKey) || null;
    // The chat was told that Codex works read-only in it (`#sandboxNote`): a thread that replaces this one keeps that.
    const toldReadOnly = conv?.readOnlySaid === true;
    /** What the thread's sandbox has to tell the chat (`#sandboxNote`), said once the turn's session is up. @type {any} */
    let sandboxSaid = null;
    let resumed = false;
    let reused = false;
    /** The thread Codex could not resume, whose new one this turn starts. */
    let resumeLost = false;
    let started = false;
    /** The thread was opened again with empty instructions, to let go of the ones its last open named. */
    let unnamed = false;
    const verifyWorker = async (sending = false) => {
      try {
        await worker?.();
        signal?.throwIfAborted();
        checkAccount(sending);
      } catch (e) {
        if (started && this.convs.get(convKey) === conv) this.forgetConversation(convKey);
        throw e;
      }
    };
    /** What `thread/start` or `thread/resume` answered, when this turn opened the thread. @type {any} */
    let opened = null;
    if (resumeSessionId && !(conv && conv.sessionId.startsWith(resumeSessionId))) {
      const l = await this.listSessions(upstream);
      const { found, candidates } = l.ok ? findSession(l.sessions, resumeSessionId) : { found: null, candidates: [] };
      if (!found) {
        notes.push(`codex: no Codex thread matches "${resumeSessionId}"; starting a new one`);
        onEvent({ type: "text", own: true, text: `⚠ No Codex thread matches "${resumeSessionId}"${candidates.length > 1 ? " uniquely" : ""} (Home → Agents lists them). Continuing in a new one.\n\n` });
      } else {
        conv = { ...this.#newConv(upstream, found.sessionId, found.cwd || cwd, found.title, base ?? 0), ...(takenInOwes(flat, headers) ? { partial: true } : {}) };
        this.convs.set(convKey, conv);
        resumed = true;
        notes.push(`codex: resumed Codex thread ${short(found.sessionId)}${found.title ? ` “${String(found.title).slice(0, 60)}”` : ""}`);
      }
    }
    // A thread standing on a compaction other than the chat's newest gives way (AC5-1): to the thread from before,
    // where an undo brought the chat back to it, else to a fresh one. Once a turn runs on the compacted thread, those
    // from before can no longer come back.
    /** The chat's servers, by name, the conversation of a thread let go last went by: a fresh one goes on from them (TS-04). @type {string[] | null} */
    let heardWas = null;
    if (conv && !resumed) {
      const step = moveFor(conv, base);
      if (step.move === "back") {
        notes.push(`codex: back to thread ${short(step.to.sessionId)}, from before the compaction undone (thread ${short(conv.sessionId)} let go)`);
        conv = { ...step.to, made: false };
        this.convs.set(convKey, conv);
      } else if (step.move === "fresh") {
        notes.push(`codex: the chat was compacted since thread ${short(conv.sessionId)} started: it is let go, and a fresh thread starts from the compaction`);
        this.convs.delete(convKey);
        heardWas = conv.mcpHeard ?? null;
        conv = null;
      } else if (step.gone.length) conv.before = null;
      for (const c of step.gone) this.#unload(c);
    }
    // Two chats can share one thread (each resumed it): the turn acts on it (opens it again, hands it history, starts
    // on it) once the turn running on it has ended. Codex takes a message sent meanwhile into the running turn, so the
    // other chat's turn answered it, and this one waited for an end that never came (the bug report's X5). A stop
    // while it waits ends it there, the thread untouched.
    if (conv) {
      held.release = await this.lockSession(conv.sessionId, signal);
      if (signal?.aborted)
        return { tools: [], stopReason: "cancelled", sessionId: conv.sessionId, reused: false, seeded: false, resumed, cwd: conv.cwd || cwd, notes, structured, bridge: turn.bridgeEffective, steering: false };
    }
    // Whether it has the task graph or memory's tools (the chat left out or taken back in, memory's tools switched),
    // what Filament's agent tool offers it, the
    // project's Space, or the visuals' or the artifacts' switch, changed since the thread opened — or a
    // thread a team's worker opened with ask_lead before teams became orchestrators, or the chat's own MCP servers (OV-D18): it opens again, with the
    // tools it takes now —
    // Codex keeps a loaded thread's MCP servers as they were. So it does where a sub-agent's compaction line is other
    // than the one its thread opened with (none, where nobody knew its window yet): Codex keeps a loaded thread's
    // auto-compact limit as it opened.
    const toolsMoved = !!conv && ((conv.toolsGraph === true) !== (wantMcp && graphWanted) || (conv.toolsMemory === true) !== (wantMcp && memoryWanted) || (conv.toolsVisuals === true) !== (wantMcp && visualsWanted) || (conv.toolsArtifacts === true) !== (wantMcp && artifactsWanted) || (conv.toolsThread === true) !== (wantMcp && threadWanted) || (conv.toolsFlow === true) !== (wantMcp && flowWanted) || (conv.toolsBrowser === true) !== (wantMcp && browserWanted) || (conv.toolsSkills === true) !== (wantMcp && skillsWanted) || (conv.toolsSpace === true) !== (wantMcp && spaceWanted) || String(conv.toolsLaunch || "") !== (wantMcp ? launchWanted : "") || !!conv.toolsAsksLead);
    const chatMoved = !!conv && String(conv.toolsMcp || "") !== chat.key;
    const lineHeld = conv ? (proc.opened.get(conv.sessionId)?.config?.model_auto_compact_token_limit ?? null) : null;
    const lineMoved = !!conv && !!sideLine && lineHeld !== sideLine;
    // The chat's instruction files switched since the thread opened: Codex keeps a loaded thread's config as it opened,
    // and would put the project's AGENTS.md back as it next compacts (`CODEX_DOCS_OFF`).
    const docsMoved = !!conv && proc.opened.has(conv.sessionId) && (proc.opened.get(conv.sessionId)?.config?.project_doc_max_bytes === 0) !== docsOff;
    // Another machine's agents' chat whose Full control was switched since the thread opened (app/acp-turn.js `fenced`):
    // Codex keeps a loaded thread's MCP servers as they were, the person's own config's on or off with them.
    const fenceMoved = !!conv && (conv.fenced === true) !== fenced;
    // A thread loaded holding back other of its own tools than this turn wants held — for Filament's, or by the person's
    // switches: Codex keeps a loaded thread's features and tools as it opened.
    const heldWas = conv && proc.opened.has(conv.sessionId) ? proc.opened.get(conv.sessionId)?.config || {} : null;
    const ownMoved = !!heldWas && HOLD_KEYS.some((k) => heldWas[k] !== holdConfig[k]);
    // What steers it changed since its newest open named it: Codex rebuilds a thread's instructions from that open's as
    // it compacts, and Filament would say the change again in the middle of each turn that did.
    const steerMoved = !!conv && steeringOf(conv.instructed) !== steeringOf(naming);
    if (conv && proc.loaded.has(conv.sessionId) && (toolsMoved || chatMoved || lineMoved || fenceMoved || ownMoved || steerMoved || docsMoved)) {
      proc.loaded.delete(conv.sessionId);
      proc.opened.delete(conv.sessionId);
      await proc.request("thread/unsubscribe", { threadId: conv.sessionId }, 0, signal).catch((e) => this.log("debug", `[codex] thread/unsubscribe ${short(conv?.sessionId)}: ${e.message}`));
      const why = [toolsMoved && "the task graph, memory's tools, what Filament's agent tool offers it, the project's Space, or the visuals' or the artifacts' switch,", chatMoved && "the chat's own MCP servers"].filter(Boolean);
      if (why.length) notes.push(`codex: thread ${short(conv.sessionId)} opened again: ${why.join(" and ")} changed the tools it takes`);
      if (fenceMoved) notes.push(`codex: thread ${short(conv.sessionId)} opened again: another machine's agents' chat, its Full control switched ${fenced ? "off" : "on"}, takes the person's own Codex MCP servers ${fenced ? "off" : "on"}`);
      if (lineMoved) notes.push(`codex: thread ${short(conv.sessionId)} opened again: it opened with ${lineHeld ? `a compaction line of ${Number(lineHeld).toLocaleString()} tokens` : "no compaction line"}, and Codex keeps a loaded thread's auto-compact limit as it opened`);
      if (ownMoved && !toolsMoved) notes.push(`codex: thread ${short(conv.sessionId)} opened again: it opened holding back Codex's own ${heldSaid(heldWas || {})}, and holds back its ${heldSaid(holdConfig)} now`);
      if (docsMoved) notes.push(`codex: thread ${short(conv.sessionId)} opened again: the chat's instruction files are ${docsOff ? "off" : "on"} now, and Codex keeps a loaded thread's project docs as it opened: its next compaction goes ${docsOff ? "without" : "with"} the project's AGENTS.md`);
      if (steerMoved) notes.push(`codex: thread ${short(conv.sessionId)} opened again: what steers it changed (its role, the chat's goal or mode), and Codex rebuilds a thread's instructions from its newest open's as it compacts`);
    }
    if (opts.refreshAccount) await opts.refreshAccount();
    if (conv && proc.loaded.has(conv.sessionId)) {
      reused = true;
      if (!resumed) notes.push(`codex: thread ${short(conv.sessionId)} reused (turn ${conv.turns + 1})`);
    } else if (conv) {
      // An open that names no instructions leaves Codex the last named: empty ones let go of blocks that all went.
      unnamed = !devText && Object.keys(conv.instructed || {}).length > 0;
      const openSettings = unnamed ? { ...openWith(), developerInstructions: "" } : openWith();
      onEvent({ type: "step", step: "resuming" });
      if (worker) await verifyWorker();
      else if (opts.beforePrompt) checkAccount();
      try {
        opened = await proc.request("thread/resume", { threadId: conv.sessionId, cwd: conv.cwd || cwd, excludeTurns: true, ...openSettings }, 0, signal);
        proc.loaded.add(conv.sessionId);
        proc.opened.set(conv.sessionId, openSettings);
        reused = true;
        this.#op(`resumed a Codex thread on ${upstream.id} (${short(conv.sessionId)})`, {
          sub: "resume",
          detail: { upstream: upstream.id, method: "thread/resume", sessionId: conv.sessionId },
          ref: { upstreamId: upstream.id, sessionId: conv.sessionId },
        });
        if (!resumed) notes.push(`codex: thread ${short(conv.sessionId)} loaded again`);
      } catch (/** @type {any} */ e) {
        if (signal?.aborted) throw e;
        if (turn.sessionPurpose === "worker") {
          throw Object.assign(new Error(`Codex could not resume the worker's thread ${short(conv.sessionId)}. Check the original account and try again. No new thread was started. ${String(e.message).slice(0, 120)}`, { cause: e }), { code: "WORKER_RESUME_FAILED" });
        }
        notes.push(`codex: could not resume thread ${short(conv.sessionId)} (${String(e.message).slice(0, 120)}); starting a new one`);
        resumeLost = true;
        this.convs.delete(convKey);
        heardWas = conv?.mcpHeard ?? null;
        conv = null;
        resumed = false;
      }
    }
    if (!conv) {
      const openSettings = openWith();
      onEvent({ type: "step", step: "opening" });
      const temporary = turn.sessionPurpose === "job";
      // A stop can win the race with thread/start. Release even a thread whose id arrived after the caller left.
      const release = (/** @type {any} */ reply) => {
        const id = reply?.thread?.id;
        if (id) void proc.request("thread/unsubscribe", { threadId: id }, 15000).catch((e) => this.log("debug", `[codex] thread/unsubscribe ${short(id)}: ${e.message}`));
      };
      if (worker) await verifyWorker();
      else if (opts.beforePrompt) checkAccount();
      opened = await proc.request("thread/start", { cwd, ...openSettings, ephemeral: temporary }, 0, signal, temporary ? release : null);
      const threadId = String(opened?.thread?.id || "");
      if (!threadId) throw new Error("Codex started no thread (thread/start answered without one)");
      if (temporary && opened.thread.ephemeral !== true) {
        release(opened);
        turn.requireTemporary(upstream, false);
      }
      proc.loaded.add(threadId);
      proc.opened.set(threadId, openSettings);
      started = true;
      const title = String(last.text || "").replace(/\s+/g, " ").trim().slice(0, 60) || null;
      // Fresh until the chat goes in: a turn stopped first leaves the next to hand it over (the bug report's L21).
      conv = { ...this.#newConv(upstream, threadId, cwd, title, base ?? 0), sessionPurpose: turn.sessionPurpose, fresh: true };
      this.convs.set(convKey, conv);
      this.#op(`started a Codex thread on ${upstream.id} (${short(threadId)})`, {
        sub: "new",
        detail: { upstream: upstream.id, method: "thread/start", sessionId: threadId, mode },
        ref: { upstreamId: upstream.id, sessionId: threadId },
      });
      notes.push(`codex: new Codex thread ${short(threadId)}`);
    }
    const threadId = conv.sessionId;
    // Workers also keep their session through idle sweeps, for follow-ups after a rest or restart.
    conv.sessionPurpose = turn.sessionPurpose;
    if (base != null || turn.sessionPurpose === "worker") conv.harness = true;
    if (mcpToken) this.pendingMcp.delete(mcpToken);
    if (opened) {
      // The model the thread says it is on as it opens, with the one it was asked for then: the thread's own word,
      // which a turn asked for the same model is answered by whatever it was asked.
      conv.threadSpeed = speedOf(opened.serviceTier);
      conv.said = opened.model ? { model: String(opened.model), asked: sel.model || null } : null;
      if (toldReadOnly) conv.readOnlySaid = true;
      sandboxSaid = await this.#sandboxNote(proc, opened, want, notes, conv);
      if (sideLine) notes.push(`codex: given its own compaction line, ${sideLine.toLocaleString()} tokens (its auto-compact limit): it makes room by itself when a turn crosses it`);
      const toDoor = Object.keys(doorAsk.asks).map((k) => k.split(".")[1]);
      if (toDoor.length) notes.push(`codex: its model calls to Filament's door (its provider${toDoor.length > 1 ? "s" : ""} ${toDoor.join(", ")}) ask Filament to add nothing (${ADDS_NOTHING_LINE}): the thread has Filament's additions already`);
      // What could not be asked is said, never left silent: a config Filament's reader of TOML could not read, and a
      // provider built into Codex that a variable or a key points at Filament's door.
      if (doorAsk.unread) notes.push(`codex: ${doorAsk.unread}: Filament cannot tell whether a provider of it points at Filament's door, so none carries its ask to add nothing (${ADDS_NOTHING_LINE}), and model calls that go there get Filament's additions again`);
      for (const by of doorAsk.builtIn) notes.push(`codex: ${by} is Filament's door, and Filament knows no key of a thread's config that gives a provider built into Codex a header: model calls that go there by it do not ask Filament to add nothing (${ADDS_NOTHING_LINE}), and get Filament's additions again`);
      conv.mcpToken = mcpToken;
      // What the thread was opened with (HarnessV4_Tasks C33): a way of Codex's own — its compaction, its summary —
      // resumes the thread with the same where no app-server holds it (a restart, an idle one let go).
      conv.opened = proc.opened.get(conv.sessionId) || null;
      conv.chatServers = (turn.toolsAt?.mcp || []).map((m) => m.name).filter((n) => !!conv.opened?.config?.[`mcp_servers.${n}`]);
      conv.ownAtDoor = (turn.toolsAt?.mcp || []).some((m) => m.own === true && conv.chatServers?.includes(m.name));
      // The chat's servers its conversation last went by (TS-04): a thread opened again with others — Codex keeps its
      // history —, or one that begins from the chat after the one let go (`heardWas`), is told at its prompt
      // (`mcpChangeNote` below). One the chat never held goes by what it opened with, as one resumed by its id does.
      conv.mcpHeard ??= heardWas ?? [...(conv.chatServers || [])];
      conv.toolsGraph = wantMcp && graphWanted;
      conv.toolsShape = wantMcp ? shape : null;
      conv.toolsDoor = door;
      conv.toolsMemory = wantMcp && memoryWanted;
      conv.toolsReport = wantMcp && reportWanted;
      conv.toolsAsksLead = "";
      conv.toolsLaunch = wantMcp ? launchWanted : "";
      conv.toolsVisuals = wantMcp && visualsWanted;
      conv.toolsArtifacts = wantMcp && artifactsWanted;
      conv.toolsThread = wantMcp && threadWanted;
      conv.toolsFlow = wantMcp && flowWanted;
      conv.toolsBrowser = wantMcp && browserWanted;
      conv.toolsSkills = wantMcp && skillsWanted;
      conv.toolsSpace = wantMcp && spaceWanted;
      conv.toolsOffNamed = offNamed;
      if (offNamed.length) notes.push(`codex: the thread opened without Codex's own ${offNamed.join(", ")}: the developer switched ${offFor.map(([sw]) => sw).join(", ")} off for this chat, and its standing context names them`);
      conv.toolsMcp = chat.key;
      notes.push(...chat.words);
      conv.fenced = fenced;
      if (fenced) notes.push("codex: the MCP servers of the person's own Codex config are off: the thread is another machine's agents' chat");
      // The chat's added folders (OV-D23) take no field of a thread: Codex's sandbox reads anywhere, Filament's judge of
      // its commands takes them as readable, and its standing context names them (SS-02, `ownBlocks`).
      if (turn.toolsAt?.dirs?.length) notes.push(`codex: the chat's added folders are readable to Codex as they stand: its sandbox reads anywhere, and Filament's judge of its commands takes ${turn.toolsAt.dirs.join(", ")} as readable`);
      if (mcpToken) {
        notes.push(`codex: Filament's MCP server given to the thread: ${[memoryWanted ? "memory's tools" : "", conv.toolsGraph ? "the task graph's" : "", conv.toolsReport ? "the task's report" : "", conv.toolsLaunch ? "Filament's agent tool" : "", conv.toolsVisuals ? "the visual tools" : "", conv.toolsArtifacts ? "the artifact tool" : ""].filter(Boolean).join(" and ")}`);
        notes.push(
          hooksIn(conv.opened)
            ? "codex: Filament's hooks trusted in the thread (before and after each call, as its turn would end, before it compacts): Filament's words mid-turn go with them"
            : `codex: Filament's hooks are not given to the thread — ${"why" in hookTrust ? hookTrust.why : "unsaid"}: Filament's words mid-turn go into its running turn`,
        );
      }
    }
    // What the thread has of Filament's context (AC4-1). Its model reads the instructions it started with until Codex
    // compacts it, which rebuilds them from its newest open's (`instructed`): what changed goes beside its prompts.
    const sentPrompt = nextPrompt(conv, context, format, body, last);
    conv.given = sentPrompt.given;
    if (started) openedWith(conv.given, opening);
    if (opened && (started || devText || unnamed)) conv.instructed = naming;
    // What Codex read itself of the instruction files (k5b): a new thread read them now; one loaded again keeps what it
    // read as it started.
    ownRead(conv.given, context, started ? "new" : opened ? "load" : null);
    readingFor(conv, context);
    const has = givenTools({ graph: conv?.toolsGraph === true, launch: !!conv?.toolsLaunch, skills: conv?.toolsSkills === true, thread: conv?.toolsThread === true });
    // In the words for its own sub-agents as the thread holds them, on or off (`CODEX_OWN_AGENTS_OFF`).
    const standing = [...standingFor(context, has, ownOffIn(conv.opened), conv.given), ...ownBlocks(conv.toolsOffNamed || []), ...(await doored(conv.toolsDoor))];
    let update = context ? contextUpdate(conv.given, standing) : null;
    // A thread already loaded keeps the settings it was opened with: a policy, or a switch, changed since goes with
    // this turn.
    const setting = switched ? `switch:${switched}` : policy;
    const override = !opened && conv.policy !== setting ? { approvalPolicy: want.approvalPolicy, sandboxPolicy: sandboxPolicy(want.sandbox) } : {};
    conv.policy = setting;
    turn.sessionId = threadId;
    turn.conv = conv;
    this.takeSession(threadId, turn, onEvent);

    // What the thread did not see, handed over as its history: the chat so far for a fresh thread (a harness chat's:
    // the harness's composition of it, compacted or not, AC5-1 and AC-R1; an outside client's: the archive's version
    // first), the turns another model answered since its last for a known one.
    // An earlier try of this message that the chat kept is one turn with it (HarnessV4_Tasks B8): counted once.
    const tried = earlierTriesOf(headers);
    const userTurns = flat.filter(isUserTurn).length - tried;
    // The copy took a new start under this thread since it last counted: the harness's count is the one.
    if (recounted(conv, seenOf(headers))) notes.push("codex: Filament's copy of the chat starts from a compaction made since this thread's last prompt, while the thread went on: its place in the copy is the harness's count");
    // What the person said while the thread's last turn ran is in that turn, and the thread heard it there.
    const within = seenWithin(conv, history);
    if (within) notes.push(`codex: ${within} message(s) sent while Codex's last turn ran are in that turn: the thread heard them there, so they are not handed back`);
    // A later prompt of the request's own turn hands back nothing of that turn (`ownTurnsSeen`).
    const unread = ownTurnsSeen(conv, userTurns, ownTurns);
    if (unread) notes.push(`codex: ${unread} message(s) of this turn's own before Filament's words were not counted as the thread's: they are its own, so they are not handed back`);
    const seen = conv.seenUserTurns;
    const behind = reused && !resumed && seen != null && userTurns - 1 > seen;
    let seeded = false;
    let archiveSeed = "";
    /** @type {any[]} */
    let carry = [];
    /** @type {string} */
    let carried = "";
    if (bare) notes.push("codex: the earlier conversation was too long for Codex (overflow): this new thread goes on without it");
    else if (conv.fresh && acp.seedHistory !== false) {
      const arch =
        base == null && acp.seedFromArchive !== false && typeof this.archivedTranscript === "function"
          ? this.#archivedSeed({ format, body, headers, cwdHint, model: body?.model || "" }, acp, last.text || "")
          : null;
      const prior = history.filter((m) => m.role !== "system");
      if (arch) {
        archiveSeed = `${EARLIER_WORDS}:\n\n${arch.text}`;
        carry = [developerItem(archiveSeed)];
        carried = `seeded from Filament's archive (${arch.view} view): ${arch.turns} turn(s), ~${arch.tokens} tokens${arch.dropped ? `, ${arch.dropped} older turn(s) dropped to fit the ${arch.budget}-token budget` : ""}`;
      } else if (prior.length && base != null) {
        // The harness's composition whole: each call with its whole input, each result whole (HarnessV4_Tasks A7).
        const all = flattenMessages(format, body, { whole: true, authors: true }).slice(0, history.length).filter((m) => m.role !== "system");
        carry = all.flatMap(historyItems);
        const what = `the harness's composition, ${prior.length} message(s), ~${estimateTokens(all.map((/** @type {any} */ m) => m.text).join("\n\n"))} tokens`;
        carried = base ? `seeded from the chat as its compaction ${base} left it: ${what}` : `seeded from the whole chat: ${what}`;
      } else if (prior.length) {
        carry = prior.flatMap(historyItems);
        carried = `seeded with the client's ${prior.length} earlier message(s)${acp.seedFromArchive === false ? " (acp.seedFromArchive is off)" : " (no archived turns for this chat)"}`;
      }
      seeded = carry.length > 0;
      // Its copy starting where Codex compacted its own context and handed no summary over (core/pointer.js): the new
      // thread holds none of what the lost one kept of the turns before it, and the turn says so (the P0 handoff's
      // nativeguard), as the copy's first line tells Codex.
      const pointed = resumeLost && base != null ? pointerLeadOf(String(prior.find((m) => m.role === "user")?.text || "").split("\n")[0]) : null;
      if (pointed) notes.push(`codex: the new thread starts from Filament's copy, which begins where ${pointed.by} compacted its own context and handed no summary over: the turns before it are not in the new thread (the archive keeps them whole)`);
    } else if (acp.catchUp !== false && behind) {
      const missed = missedTurns(base != null ? flattenMessages(format, body, { whole: true, authors: true }).slice(0, history.length) : history, seen).filter((/** @type {any} */ m) => m.role !== "system");
      // Stop can land between the developer item and turn/start. Only the marked part at that turn went out.
      const first = missed.find(isUserTurn);
      if (first?.authored?.filament.length && conv.placed?.at === seen + 1) {
        const block = { id: "filament", text: filamentMessage(first.authored.filament) };
        if (contextFingerprint(block).hash === conv.placed.hash) first.authored = { ...first.authored, filament: [] };
      }
      carry = missed.flatMap(historyItems);
      carried = `${missed.filter(isUserTurn).length} turn(s) handled elsewhere since this thread's last turn were handed over so Codex catches up`;
    }
    // Turns of the chat the thread is left without for good — another engine's, with its catch-up off, or the chat
    // before a new thread that goes on without it (`bare`, or its seed off) —: it holds less than the chat from here on
    // (`told`, ../compactions.js `owes`).
    const skipped = conv.fresh ? !seeded && history.some((/** @type {any} */ m) => m.role !== "system") : behind && acp.catchUp === false;
    // The prompt's blocks, as a thread that begins from the chat's history takes them where it does (`promptFor`). What
    // the history handed over says already goes with the prompt once: there (`notHeldIn`).
    // The chat's MCP servers changed since the conversation last went by them (TS-04): the loop's note, among the
    // prompt's blocks, until a prompt that carries it goes out. Only a harness chat's thread is given
    // Filament's context; Codex connects to the servers itself, so none is said as not answering.
    const mcpNote = context && conv.mcpHeard ? mcpChangeNote(conv.mcpHeard, conv.chatServers || [], [], () => "its tools") : null;
    const changes = memoryChanges(context, conv.given, standing, update);
    const authored = authoredPrompt(sentPrompt.context);
    const historyText = carry.flatMap((/** @type {any} */ it) => (Array.isArray(it?.content) ? it.content : []).map((/** @type {any} */ p) => String(p?.text ?? ""))).join("\n\n");
    const promptBlocks = (withChanges = true) => notHeldIn([
      ...(withChanges ? changes?.blocks || [] : []), ...promptFor(context, has, seeded, withChanges ? changes?.turn : undefined),
      ...(mcpNote ? [{ id: MCP_CHANGE_BLOCK, text: mcpNote.text }] : []), ...(authored?.block ? [authored.block] : []),
    ], historyText);
    let kept = promptBlocks();
    for (const id of kept.held) notes.push(`codex: what the ${id} block says came with the thread's ${seeded ? "seed" : "catch-up"} — not said again with its prompt`);
    let promptText = authored?.person ?? String(sentPrompt.last.text || "Continue.");
    const beside = besidePrompt(update, kept.blocks, !promptText);
    // The thread has the chat before this message once its history went in (or it was owed none), and the message once
    // it goes out (`told`): a turn stopped between told it only the first (the bug report's L21). History Codex refused
    // goes in the prompt, and with it.
    let inPrompt = false;
    if (opts.refreshAccount) await opts.refreshAccount(carry.length > 0);
    if (!worker) checkAccount();
    else if (carry.length || beside) await verifyWorker();
    if (carry.length)
      try {
        await proc.request("thread/inject_items", { threadId, items: carry }, 0, signal);
        notes.push(`codex: ${carried}, as the thread's history`);
      } catch (/** @type {any} */ e) {
        if (signal?.aborted) throw e;
        const text = carry.map(it => {
          const words = it.content[0].text;
          if (it.role === "developer") return "### Filament (earlier turn)\n" + words.slice(MESSAGE_HEAD.length + 2);
          return `### ${it.role === "assistant" ? "Assistant" : "User"}\n${words}`;
        }).join("\n\n");
        inPrompt = true;
        const head = seeded ? (base ? COMPACTED_WORDS : EARLIER_WORDS) : "Meanwhile, this conversation continued with another assistant (you did not see these turns; continue from them, do not repeat them)";
        const prior = archiveSeed || head + ":\n\n" + text;
        promptText = promptText ? `${prior}\n\n---\nLatest user message:\n\n${promptText}` : prior;
        notes.push(`codex: ${carried}, in the user role (Codex refused them as history: ${String(e.message).slice(0, 120)})`);
      }
    // The history step is kept whole where it is taken, before anything that may still stop the turn (the lead's H3): the
    // turns counted as the thread's, and those it is left without for good (`skipped`, ../compactions.js `owes`). A stop
    // after it leaves the thread with the credit it was given (the bug report's L21), never short of the mark.
    if (!inPrompt) {
      conv.seenUserTurns = history.filter(isUserTurn).length - tried;
      if (skipped) conv.partial = true;
      delete conv.placed;
      delete conv.fresh;
    }
    // History can take time. Recheck a handoff before its continuation reaches the thread.
    if (carry.length && authored?.block) {
      if (opts.refreshAccount) await opts.refreshAccount(true);
      signal?.throwIfAborted();
      if (worker) await verifyWorker();
      else checkAccount();
    }
    // Codex keeps whole user messages through compaction: this context goes beside the prompt, never in it.
    const att = extractAttachments(format, sentPrompt.body, { image: true, embeddedContext: false });
    let besideSaid = false;
    if (beside)
      try {
        await proc.request("thread/inject_items", { threadId, items: [developerItem(beside)] }, 0, signal);
        besideSaid = true;
        if (authored?.block && !inPrompt) {
          conv.placed = { at: userTurns, hash: contextFingerprint(authored.block).hash };
          this.#save();
        }
        changes?.sent();
        changes?.mark();
        if (update) said(conv.given, standing, update);
      } catch (/** @type {any} */ e) {
        if (signal?.aborted) throw e;
        // Never in the person's message (the owner's of 12-14 and 12-20): Codex keeps a user's message whole through its
        // compactions, so Filament's words there would ride every request after. What changed stays owed, for a later
        // turn's developer item, and the thread's next open names what stands; a turn with nothing of the person's has
        // nothing to send.
        const why = String(e.message).slice(0, 120);
        if (!promptText && !att.inlineText && !att.blocks.length && !this.#pictures.get(conv)?.length)
          throw new Error(`Codex refused Filament's message for this turn as a developer item (${why}), and Filament puts none of its words in your messages: the turn did not start`);
        kept = { blocks: [], held: kept.held };
        update = null;
        notes.push(`codex: Filament's context was not given this turn: Codex refused it as a developer item (${why}), and none of it goes in the user role; what changed stays owed`);
      }
    const given = givenRecord({ opened: opened ? opening : null, update, recall: kept.blocks, held: kept.held });
    if (given && givenSays(given)) notes.push(givenNote("codex", given, "Codex's developer instructions", besideSaid ? "a developer item" : ""));
    appendNotes(notes, structured, att);
    const pictures = this.#pictures.get(conv);
    const input = [
      ...(promptText || att.inlineText ? [{ type: "text", text: promptText + att.inlineText, text_elements: [] }] : []),
      ...(pictures || []).map(p => ({ type: "image", url: `data:${p.mediaType};base64,${p.data}` })),
      ...att.blocks.map((/** @type {any} */ b) => ({ type: "image", url: b.data ? `data:${b.mimeType};base64,${b.data}` : b.uri })),
    ];

    const out = {
      text: "",
      wakeOwed: false,
      [WAKE_IMAGES]: /** @type {import("../turn-bridge.js").SteerImage[]} */ ([]),
      /** @type {any[]} */ tools: [],
      /** @type {string | null} */ stopReason: null,
      sessionId: threadId,
      reused,
      seeded,
      resumed,
      cwd: conv.cwd || cwd,
      notes,
      structured,
      linesAdded: 0,
      linesRemoved: 0,
      bridge: turn.bridgeEffective,
      steering: false,
      // Filament's envelope tool reached the thread (HarnessV4_Envelopes_Plan EN3): without it a result comes whole.
      opensEnvelopes: has(ENVELOPES_TOOL),
      /** @type {any} */ usage: null,
      /** @type {any} */ context: null,
      // Who Codex runs as and the model, from the turn's start, so a turn that fails keeps them (HarnessV3-ACP AC2-5).
      // The model: the thread's own word where it opened asked for what this turn asks (`conv.said`) — another than
      // the one asked for is the one that answers —, else the one asked for; a turn Codex moves names its own
      // (items.js `model/rerouted`).
      codexSpeed: { choice, ...(choice !== requested ? { inherited: requested } : {}), thread: conv.threadSpeed ?? null, served: null },
      /** @type {any} */ account: this.#accountRecord(upstream.id),
      /** @type {string | null} */ agentModel: (conv.said && conv.said.asked === (sel.model || null) ? conv.said.model : null) || sel.model || conv.modelId || null,
      /** @type {string | null} */ title: null,
      /** @type {any} */ error: null,
      ...(given ? { given } : {}),
      // Where Codex makes room by itself (acp/bridge.js `pointOf` says Claude Code's): a side agent's line is its
      // thread's auto-compact limit, which the thread holds by now — opened with it, or opened again for it above.
      ...(sideLine ? { point: { at: sideLine, line: sideLine } } : {}),
    };
    let answered = false;
    /** @param {any} ev */
    const heard = (ev) => {
      if (ev?.type === "text" || ev?.type === "thought" || ev?.type === "tool") answered = true;
      // A compaction of a thread that holds less than the whole chat (`owes`) is said for that: Filament's copy of the
      // chat does not start from it.
      return onEvent(ev?.type === "compaction" && !ev.subagent && owes(conv) ? { ...ev, partial: true } : ev);
    };
    const state = /** @type {import("../context.js").ContextState} */ (conv.given);
    /** Codex compacted the thread during this turn, after the turn's prompt (AC-R4). */
    let compactedHere = false;
    const mcpWas = conv.mcpHeard;
    const counted = context?.authored?.wakeOnly ? userTurns - 1 : userTurns;
    let accepting = true;
    /** @type {(id: string) => void} */
    let resolveStart = () => {};
    /** @type {Promise<string>} */
    const startedAs = new Promise((resolve) => (resolveStart = resolve));
    // An accepted developer item belongs to the thread even if the turn ends before its blank steer.
    /** @type {Set<Promise<void>>} */
    const pending = new Set();
    const track = (/** @type {Promise<void>} */ p) => {
      pending.add(p);
      const done = () => pending.delete(p);
      p.then(done, done);
      return p;
    };
    /** @param {import("../turn-bridge.js").SteerImage[]} [images] */
    const wakeNow = async (images = []) => {
      const expectedTurnId = await startedAs;
      const input = images.length
        ? images.map(p => ({ type: "image", url: `data:${p.mediaType};base64,${p.data}` }))
        : [{ type: "text", text: wake?.blankSteer ? "" : "Continue.", text_elements: [] }];
      try {
        if (expectedTurnId && !signal?.aborted) {
          await proc.request("turn/steer", { threadId, expectedTurnId, input }, 15_000, signal);
          return;
        }
      } catch (/** @type {any} */ e) {
        if (!signal?.aborted) notes.push(`codex: Codex accepted the notice but refused its wake (${String(e.message).slice(0, 120)}). Only the wake${images.length ? " with pictures" : ""} is due.`);
      }
      out.wakeOwed = true;
      out[WAKE_IMAGES].push(...images);
    };
    let againSaid = false;
    // What went beside the prompt, as the compacted thread lacks it, into the running turn: Codex reads it at its next
    // step. None of it counts as said, so the next prompt says the standing context's part once more. Memory's briefing
    // is not among it: the one rebuilt on this compaction goes with that prompt alone (context.js `reseat`).
    const sayAgain = () => {
      if (againSaid) return;
      againSaid = true;
      const text = besideAgain(contextUpdate({ ...state, reseat: undefined }, standing), kept.blocks);
      if (!text) return;
      const window = state.said;
      const replay = proc.request("thread/inject_items", { threadId, items: [developerItem(text)] }, 15_000, signal).then(
        async () => {
          if (state.said === window && !state.changes && kept.blocks.some(b => b.id === "changes")) changes?.replayed();
          notes.push("codex: Codex compacted the thread before its model read Filament's context for this message: said again in the turn, for its next step");
          if (!input.length && authored?.block) await wakeNow();
        },
        (/** @type {any} */ e) => {
          if (signal?.aborted) return;
          if (mcpNote) conv.mcpHeard = mcpWas;
          notes.push(`codex: Codex compacted the thread before its model read Filament's context for this message, and refused it again (${String(e.message).slice(0, 120)})`);
        },
      );
      track(replay);
    };
    // A reroute can arrive after turn/start. Retain just the latest model with the fork, never the whole reader.
    const sideModel = { name: out.agentModel };
    const reader = createCodexReader({
      threadId,
      out,
      onEvent: heard,
      onRerouted: (name) => { sideModel.name = name; },
      notes,
      turn,
      version: proc.version,
      onCompacted: () => {
        compactedHere = true;
        codexCompacted(state, conv);
        // Before its model's first word: what went beside the prompt went with the rest of what Codex let go of.
        if (besideSaid && !answered) sayAgain();
      },
    });
    const entry = { proc, reader, turn };
    this.readers.add(entry);
    turn.cancel = async () => {
      const id = reader.turnId();
      if (id) await proc.request("turn/interrupt", { threadId, turnId: id }, 15000).catch(() => {});
    };
    const onAbort = () => void turn.cancel();
    signal?.addEventListener("abort", onAbort, { once: true });
    /** @type {() => void} */
    let unhook = () => {};
    try {
      // A stop or a hang-up while the thread was being readied: the message never goes out.
      if (signal?.aborted) {
        out.stopReason = "cancelled";
        return out;
      }
      // The turn's run starts here, with the turn's facts as they stand: a turn that fails keeps them (HarnessV3-ACP
      // AC2-5). The person's words go into the running turn (`turn/steer`, AC3-1), naming it: one that has ended, or
      // one Codex keeps to itself (a review, a compaction), refuses them, and they go as the next message. What it
      // takes, the thread has: a later turn's catch-up counts it. The pictures they carry go with them, as a turn's
      // own do (HarnessV4_Tasks C22).
      // Filament's own words mid-turn go with the thread's hooks where it trusts Filament's (codex/hooks.js) and the turn
      // answers them, as Claude Code's do (k3): steered into its running turn, its model reads them as the person's. The
      // person's objection refuses its next command or MCP call with the hook before it (MT-19): Codex names no message
      // of its calls, so the one alone (agent-run.js `messageOf`). Words steered while its Stop hook runs reach its model
      // within the turn, as the user's, once the hook lets it end (the parity probe's `lateSteer`, Codex 0.163): the
      // person's objection to its last reply goes in there (`atStop`, TE-02). A patch its model runs through its shell Codex
      // applies itself, its hooks seeing the command alone (`shellPatches`). A hook's rewrite of a call it runs as given,
      // asking its own approval of it after (`rewrites`, the probe's `hookRewrite`).
      // What its model read from them is the thread's, as what its steer took is (`countTaken`).
      const hooked = hooksIn(proc.opened.get(threadId)) && typeof turn.toolsAt?.hookAnswer === "function" ? { hooks: /** @type {const} */ (true), hookMost: CODEX_HOOK_MOST, vetoes: /** @type {const} */ (true), atStop: /** @type {const} */ (true), hookAfterEnd: /** @type {const} */ (true), shellPatches: /** @type {const} */ (true), rewrites: /** @type {const} */ (true), heard: (/** @type {string} */ text) => tookWithin(conv, counted, text) } : {};
      // A fork of the thread weighs the person's note while Codex works on (k16, MT-20), where its version forks a thread
      // and Filament's hooks reach the turn: the fork's verdict goes to Codex with them, as Filament's own words do.
      const forks = !!hooked.hooks && codexProfile(proc.version).sessions.fork ? { fork: { can: () => this.#forkable(turn), weigh: async (/** @type {string} */ prompt, /** @type {AbortSignal} */ s) => {
        checkAccount();
        return this.#weighFork(turn, upstream, prompt, s, speed.serviceTierForTurn);
      } } } : {};
      // Each `turn/start` names its model and effort: a change of the chat's the turn follows from its next prompt, in
      // the same thread (`follows`, app/acp-turn.js `followInTurn`).
      /** @type {import("../turn-bridge.js").Steer} */
      const steer = {
        at: "live",
        images: true,
        follows: "prompt",
        accepts: (name, level) => {
          const items = this.modelCache.get(upstream.id)?.items ?? models.items;
          const next = selectCodexModel(name, level, items, upstream.models || []);
          if (unavailable(next)) return false;
          try {
            checkAccount();
            const target = offerFor(proc.version, items, next.model);
            speedForTurn(choiceFor(target), target);
            return true;
          } catch (e) {
            return /** @type {Error} */ (e).message;
          }
        },
        ...hooked,
        ...forks,
        // What of its standing context steers it, said again right after its own compaction took it (context.js).
        ...(context ? { again: () => steeringAgain(state, standing, update) } : {}),
        send: countTaken(conv, counted, async (text, images, by, words, frames, framesSent) => {
          const expectedTurnId = await startedAs;
          if (!accepting || !expectedTurnId || turn.done || signal?.aborted) return false;
          const notices = by === "filament" ? [text] : frames;
          if (notices.length) {
            const item = developerItem([STEER_HEAD, ...notices].join("\n\n"));
            const placed = proc.request("thread/inject_items", { threadId, items: [item] }, 15_000, signal);
            if (by === "filament") {
              await track(placed.then(() => wakeNow(images)));
              return true;
            }
            await track(placed.then(() => { framesSent?.(); }));
            if (!accepting || turn.done || signal?.aborted) return false;
          }
          const person = words || (images.length || wake?.blankSteer ? "" : "Continue.");
          const input = [
            ...(person || !images.length ? [{ type: "text", text: person, text_elements: [] }] : []),
            ...images.map((p) => ({ type: "image", url: `data:${p.mediaType};base64,${p.data}` })),
          ];
          // No clock, and a stop does not end the wait: the words went, and whether Codex took them is its answer.
          await proc.request("turn/steer", { threadId, input, expectedTurnId });
          return true;
        }),
      };
      // The reader notes where the working tree stands before Codex hears the message; a stop meanwhile ends here.
      await onEvent({ type: "session", sessionId: threadId, cwd: out.cwd, rawMessages: false, facts: out, steer });
      // Said now, on the run the session's event opened; a turn that ended before it leaves it for the thread's next open.
      if (sandboxSaid) {
        onEvent(sandboxSaid);
        conv.readOnlySaid = true;
      }
      if (opts.refreshAccount) await opts.refreshAccount(carry.length > 0);
      if (signal?.aborted) {
        resolveStart("");
        out.stopReason = "cancelled";
        return out;
      }
      if (worker) await verifyWorker(true);
      else checkAccount(true);
      // The thread has the message once it goes out (the bug report's L21).
      told(conv, { userTurns: counted, command: false, skipped });
      delete conv.placed;
      if (mcpNote) {
        conv.mcpHeard = [...(conv.chatServers || [])];
        notes.push(`codex: told ${agentTitle(upstream)} the chat's MCP servers changed since its last turn (${[mcpNote.gone.length ? `gone: ${mcpNote.gone.join(", ")}` : "", mcpNote.added.length ? `new: ${mcpNote.added.join(", ")}` : ""].filter(Boolean).join("; ")})`);
      }
      // No signal: a stop while the turn is being started waits for its id, to interrupt it.
      const start = (/** @type {typeof input} */ items) => proc.request("turn/start", { threadId, input: items, ...(sel.model ? { model: sel.model } : {}), ...(sel.effort ? { effort: sel.effort } : {}), ...speed, ...override });
      const startWithLine = (why = "has no confirmed support for") => {
        notes.push(`codex: Codex ${why} empty input. Started with “Continue.” in the user role.`);
        return start([{ type: "text", text: "Continue.", text_elements: [] }]);
      };
      /** @param {any} e */
      const refusedEmpty = e => !e?.data?.errorKind && (e?.code === -32602 || e?.code === -32600)
        && /empty input|input.*(?:empty|at least one)|no input|(?:missing|required).*input/i.test(e.message);
      const startTurn = async () => {
        if (input.length) return start(input);
        if (!wake?.emptyStart) return startWithLine();
        try { return await start([]); }
        catch (/** @type {any} */ e) {
          if (!refusedEmpty(e)) throw e;
          signal?.throwIfAborted();
          if (worker) await verifyWorker(true);
          else checkAccount(true);
          return startWithLine("refused");
        }
      };
      const starting = startTurn().catch((/** @type {any} */ e) => {
        resolveStart("");
        if (!signal?.aborted && e?.name !== "AbortError" && choice !== "inherit" && typeof e?.code === "number" && !e.data?.errorKind && !refusedEmpty(e))
          throw speedUnavailable(`Codex refused the turn with Speed set to ${choice}. ${e.message}`);
        throw e;
      });
      // The message is out: the turn says so until Codex's first word (HarnessV3-FailurePoints §5.1 item 2).
      if (!beside) changes?.sent();
      else if (!besideSaid) context?.memory?.recordRecall?.();
      onEvent({ type: "step", step: "sent" });
      const res = await starting;
      if (pictures) this.#pictures.delete(conv);
      reader.turnId(String(res?.turn?.id || ""));
      resolveStart(reader.turnId() || "");
      if (reader.turnId() && out.agentModel && revision === proc.accountRevision && codexProfile(proc.version).sessions.fork && turn.sessionPurpose === "chat")
        onEvent({ type: "side-fork", ask: this.#sideFork(convKey, conv, proc, upstream.id, sideModel, sel.effort || null, speed.serviceTierForTurn) });
      // A stop while the turn was being started had no turn to interrupt yet.
      if (signal?.aborted) await turn.cancel();
      const exit = proc.ending("the turn");
      unhook = exit.unhook;
      const ended = /** @type {any} */ (await Promise.race([reader.ended, exit.gone]));
      accepting = false;
      if (pending.size) await Promise.allSettled(pending);
      // The plan's windows as Codex last said them, a failed turn's too: one that hit the limit shows the window
      // that ran out.
      out.account = this.#accountRecord(upstream.id);
      if (String(ended?.status) === "failed") throw codexError(ended?.error || out.error);
      out.stopReason = String(ended?.status) === "interrupted" ? "cancelled" : "end_turn";
      const u = reader.usage();
      out.usage = u.usage;
      out.context = u.context;
      if (reader.unmatched()) notes.push(`codex: ${reader.unmatched()} sub-agent thread(s) of this turn were never matched to the call that started them; their work is not on the cards`);
      conv.turns++;
      conv.lastUsed = Date.now();
      conv.modelId = out.agentModel || conv.modelId;
      conv.mode = mode;
      conv.effort = sel.effort || null;
      if (out.context) conv.context = out.context; // the last fill Codex reported, for /status and /compact
      // What the prompt itself said is the thread's — unless Codex compacted after it, and its summary may have dropped
      // it (AC-R4). What went beside it was the thread's as it went in.
      if (!beside && !compactedHere) changes?.mark();
      if (update && !besideSaid) said(state, standing, update, compactedHere);
      this.#save();
      return out;
    } catch (e) {
      // What its model calls spent as Codex reported them, and its context as the newest left it: a turn that failed, or
      // lost its app-server, after some keeps them in its facts.
      const u = reader.usage();
      out.usage = u.usage;
      out.context = u.context;
      // The chat is idle from its turn's end, a failed turn's too (the bug report's H8): idle from before the turn, a
      // sweep would take the thread a "continue" goes on in.
      conv.lastUsed = Date.now();
      this.#save();
      // A seeded first turn refused before any answer may go again, its seed compacted or none (`retrySeed`).
      if (seeded && !answered && !bare && e && typeof e === "object") /** @type {any} */ (e).seededUnanswered = true;
      throw e;
    } finally {
      accepting = false;
      if ((signal?.aborted || out.stopReason === "cancelled") && out[WAKE_IMAGES].length) this.#pictures.set(conv, out[WAKE_IMAGES]);
      unhook();
      this.readers.delete(entry);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  /**
   * The sandbox the thread got, when it is not the one asked for: Codex makes workspace-write read-only where its own
   * sandbox is not set up, and on Windows says why. Filament leaves that setup to the person. The record says it at
   * every open; the chat is told too (the review of 11-10: only the record said it, and the person never saw why Codex
   * wrote nothing): → the notice for it, which the turn says once its session is up — said as the thread opened, ahead
   * of the session's event, a harness chat had no run to draw it on yet (the re-read of 11-11). Once for the chat
   * (`readOnlySaid`), whatever opens its thread again — a restart, an idle thread, a change of its tools —, and again
   * once a thread of it has opened able to write. Its words follow what Codex asks: under allow-all it asks nothing, so
   * what its sandbox refuses reaches nobody.
   * @param {CodexProcess} proc @param {any} opened
   * @param {{ approvalPolicy: string, sandbox: string }} want  what the thread was asked to open with
   * @param {string[]} notes @param {CodexConv} conv
   * @returns {Promise<{ type: "agent-notice", severity: string, title: string, description: string } | null>}
   */
  async #sandboxNote(proc, opened, want, notes, conv) {
    const got = String(opened?.sandbox?.type || "");
    const wanted = sandboxPolicy(want.sandbox).type;
    if (got && got !== "readOnly") conv.readOnlySaid = false;
    if (!got || got === wanted) return null;
    let why = "";
    if (process.platform === "win32" && want.sandbox === "workspace-write") {
      const r = await proc.request("windowsSandbox/readiness", undefined, 15000).catch(() => null);
      if (r?.status && r.status !== "ready") why = `: Codex's Windows sandbox is ${r.status === "notConfigured" ? "not set up" : "out of date"} (Codex's own setup turns it on; Filament never changes the machine's security setup)`;
    }
    notes.push(`codex: Codex runs this thread with a ${got} sandbox, not ${wanted}${why}`);
    if (got !== "readOnly" || conv.readOnlySaid) return null;
    const description = want.approvalPolicy === "never" ? "under the allow-all policy it asks for nothing, so the changes and commands its sandbox refuses fail there, and none comes to Filament" : "its changes and commands come to Filament to approve, one by one";
    return { type: "agent-notice", severity: "warning", title: `Codex works read-only in this chat${why}`, description };
  }

  /**
   * The archived version of this chat, for seeding a new thread (the same hook the other bridges read). Null when there
   * is nothing to seed from; never throws, as a memory failure must not stop a turn.
   * @param {any} args @param {any} acp @param {string} newestText
   */
  #archivedSeed({ format, body, headers, cwdHint, model }, acp, newestText) {
    try {
      return (
        this.archivedTranscript?.(
          { format, body, headers: headers || {}, cwdHint: cwdHint || "", model: model || "", newestText },
          { view: acp.seedView || "chat", budgetTokens: Number(acp.seedBudgetTokens) > 0 ? Number(acp.seedBudgetTokens) : 0 },
        ) || null
      );
    } catch (/** @type {any} */ e) {
      this.log("warn", `[codex] archived seed unavailable (${String(e.message).slice(0, 120)})`);
      return null;
    }
  }
}

// @ts-check
// The conformance harness's judge (the parity program, c3): an item of the core contract is met for an agent when its
// words reached that agent's model on a channel the contract allows, framed as it requires, in the session it is for.
// A scripted session per agent (test/parity/harness.test.js) logs where Filament handed words to the agent's program —
// its boundaries — and the agent's recorded traits (traits.js) say what the program does with each: a queued prompt
// read as the person's, a permission answer's words dropped, a hook's context said as a hook's. Nothing here assumes
// what an agent does; an agent nobody probed is read by what its protocol alone guarantees, and the result says so.
import { budgetFill, modelTools } from "../model-tools.js";
import { STEERING_HEAD, carryOnParts } from "../relay-words.js";
import { toolLimitsOf, withLifts } from "../tool-limits.js";
import { CONTRACT } from "./contract.js";
import { SENDER_NOT_SAID, trait } from "./traits.js";

/** @typedef {import("./contract.js").ContractItem} ContractItem */
/** @typedef {import("./contract.js").Channel} Channel */
/** @typedef {import("./contract.js").Framing} Framing */
/** @typedef {import("./contract.js").SessionKind} SessionKind */
/** @typedef {import("./traits.js").TraitRecord} TraitRecord */

/**
 * The agents the harness plays: Filament's own loop, and each kind of coding agent it runs. `traits` names the agent's
 * records in test/fixtures/agent-traits (null: none kept, so its protocol's guarantees alone); `script` the agent whose
 * scripted session it runs, where its fake plays another's (`scriptOf`): Grok Build, Copilot CLI and GLM Agent take any
 * other ACP agent's, each under its own program's name, judged by its own records.
 * @type {ReadonlyArray<{ id: string, name: string, traits: string | null, script?: string }>}
 */
export const AGENTS = Object.freeze([
  { id: "native", name: "Filament's own loop", traits: null },
  { id: "claude-code", name: "Claude Code", traits: "claude-code" },
  { id: "codex", name: "Codex", traits: "codex" },
  { id: "antigravity", name: "Antigravity", traits: "antigravity-acp" },
  { id: "grok-build", name: "Grok Build", traits: "grok-build", script: "acp" },
  { id: "copilot", name: "Copilot CLI", traits: "github-copilot-cli", script: "acp" },
  { id: "glm", name: "GLM Agent", traits: "glm-acp-agent", script: "acp" },
  { id: "acp", name: "Any other ACP agent", traits: null },
]);
/** The agent whose scripted session an agent of the harness runs (`script`): its own, else the one its fake plays. @param {string} agent */
export const scriptOf = (agent) => AGENTS.find((a) => a.id === agent)?.script || agent;
/**
 * The harness's parts (test/parity/<part>.js), in the order they run: the session's start, a turn's start and end,
 * mid-turn, memory, wakes, and the tools of a chat's server past every agent's limits.
 */
export const PARTS = Object.freeze(["start", "turns", "midturn", "memory", "wakes", "tools"]);

/**
 * Why a run of some agents or parts alone (a comma list each, `agents` by their ids, `parts` by their names) cannot be
 * run, in words, or "" where it can: a name the harness has no agent or part by would run nothing of it and judge
 * nothing, and say nothing was lost. An agent's traits' name (`antigravity-acp`) is told the agent's.
 * @param {{ agents?: string, parts?: string }} asked @param {string} [agentsBy] @param {string} [partsBy]  what names each list
 */
export function unknownNames({ agents = "", parts = "" }, agentsBy = "agents", partsBy = "parts") {
  const names = (/** @type {string} */ v) => v.split(",").map((s) => s.trim()).filter(Boolean);
  /** @type {string[]} */
  const said = [];
  for (const [by, given, known, ofAgents] of /** @type {const} */ ([
    [agentsBy, agents, AGENTS.map((a) => a.id), true],
    [partsBy, parts, PARTS, false],
  ])) {
    if (given && !names(given).length) said.push(`${by} names none: it takes ${known.join(", ")}`);
    const unknown = names(given).filter((n) => !known.includes(n));
    if (!unknown.length) continue;
    const of = unknown.map((n) => {
      const a = ofAgents ? AGENTS.find((x) => x.traits === n) : null;
      return a ? `${n} (the traits of ${a.id})` : n;
    });
    said.push(`${by} has no ${of.join(", ")}: it takes ${known.join(", ")}`);
  }
  return said.join("; ");
}

/**
 * Where Filament hands words to an agent's program, as the fakes log it. The native loop's program is Filament itself,
 * so its boundaries are the parts of its model request.
 */
export const BOUNDARIES = Object.freeze({
  system: "the standing context a session opens with, in the agent's own system channel (the native loop's system prompt)",
  "first-prompt": "the standing context ahead of the first prompt, for an agent with no system channel",
  update: "what changed in the standing context, ahead of the next prompt",
  prompt: "Filament's blocks on the person's message as a turn starts, or beside it where the agent takes them there (Codex's developer item)",
  queued: "a prompt queued at the agent while it works",
  "carry-on": "the prompt Filament carries a coding agent's turn on with once it cancelled the turn at a step (Grok Build / Cursor from 2.0): each part under whose it says it is",
  steer: "words sent into the running turn, including the developer item beside a Codex steer",
  "tool-tail": "words at the end of Filament's next tool answer to the agent",
  "tool-answer": "a tool's own answer",
  permission: "the answer to the agent's permission ask, with Filament's words beside it",
  hook: "an answer to one of the agent's own hooks",
  round: "the native loop's block between its model's steps",
  "turn-end": "the native loop's words that keep a turn going as it would end",
  "own-turn": "the prompt of a turn Filament started by itself",
  "summary-ask": "what Filament asks a compaction to keep",
  "mcp-instructions": "the instructions Filament's MCP server answers its initialize with, which an agent's own program may put before its model",
  options:"what a session opens with besides words: the tools offered, held back and loaded up front, its settings",
  "model-tools": "the tools every MCP server a session opens with listed to the agent's program, whole (facts.servers), or the tools the native loop's request declares (facts.model): what reaches a coding agent's model of them is its probed limits played on them (`modelToolsOf`)",
  "served-answer": "a chat server's tool's answer as it reached the agent's program, whole: its program hands its model what its limits let through (core/model-tools.js modelReads)",
  call: "a call the agent's model made, as Filament's gate, rules, hooks, record and page saw it (facts.name)",
});

/** @typedef {keyof typeof BOUNDARIES} Boundary */

/**
 * What was seen at a boundary in one step of the scripted session. `by: "agent"` marks what the agent's own program
 * puts before its model (an instruction file it reads itself), recorded from its traits, not sent by Filament.
 * @typedef {object} Observation
 * @property {string} step The scripted step it was seen in.
 * @property {Boundary} boundary
 * @property {string} [text] The words handed over.
 * @property {boolean} [developer] A developer item, recorded separately from user input.
 * @property {SessionKind} [session] The session it went to (default: the person's own chat).
 * @property {"filament" | "agent"} [by]
 * @property {string} [event] The hook a `hook` boundary answered (PreToolUse, PostToolUse, UserPromptSubmit, PreInvocation, Stop).
 * @property {Record<string, unknown>} [facts] What an `options` boundary carried, by name.
 */

/**
 * The hooks a `hook` boundary can answer: the channel each answer's words ride, and the trait saying they reach the
 * model. A pre-tool hook's refusal is a refused call's words; a stop hook's reason keeps the turn going.
 * @type {Readonly<Record<string, { channel: Channel, reaches: string }>>}
 */
const HOOKS = Object.freeze({
  PreToolUse: { channel: "refusal", reaches: "hooks.preToolDenyReachesModel" },
  PostToolUse: { channel: "hook-context", reaches: "hooks.postToolContextReachesModel" },
  UserPromptSubmit: { channel: "hook-context", reaches: "hooks.promptContextReachesModel" },
  // Before a model call (Antigravity's PreInvocation): what it injects is read after the results of the calls before it.
  PreInvocation: { channel: "hook-context", reaches: "hooks.preModelContextReachesModel" },
  Stop: { channel: "turn-end", reaches: "hooks.stopReasonReachesModel" },
});

/**
 * Whether a probe saw an agent's program call a hook of Filament's: over HTTP (Claude Code's settings hooks), as a tool
 * of Filament's MCP server (Codex's `mcp_tool` hooks, codex/hooks.js), or as a command of Filament's relay that posts to
 * its hook door (Antigravity's `.agents/hooks.json`, acp/agy-hooks.js).
 * @param {TraitRecord | null} record
 */
export function callsFilamentHooks(record) {
  return ["hooks.http", "hooks.mcpTool", "hooks.relay"].some((name) => trait(record, name, false) === true);
}

/**
 * Whether a probe saw an agent's program give its model the instructions of Filament's MCP server: any server's, or
 * those of a server whose tools load up front for its config entry, as Filament's entry asks (`tools.upfrontByConfig`,
 * which TL-03 holds a session to; Codex's: a server's instructions describe its tools where they are said).
 * @param {TraitRecord | null} record
 */
export function instructionsReach(record) {
  const entry = trait(record, "tools.upfrontByConfig", false);
  return trait(record, "mcp.instructionsReachModel", false) === true || (trait(record, "mcp.instructionsReachModelUpfront", false) === true && !!entry && typeof entry === "object");
}

/**
 * A server as an agent's program was served it (a `model-tools` observation's `facts.servers`): its tools whole as it
 * listed them, `alwaysLoad` where one is marked to load up front, and the keys of its entry in the session's config
 * that say how the program treats it (Codex's `omit_tools_from`, `tool_timeout_sec`); `tools` null where it gave no list.
 * @typedef {{ name: string, transport: string, entry: Record<string, unknown>, address?: string, problem?: string,
 *   tools: { name: string, description: string, inputSchema: any, alwaysLoad: boolean }[] | null }} ServedTo
 */

/**
 * What an agent's program puts before its model of the servers it was served, from its traits: its probed limits
 * (core/tool-limits.js) played on each tool (core/model-tools.js), a tool up front where its program loads it so — its
 * mark, where a probe saw the program load a marked tool up front (`tools.alwaysLoadUpfront`), or its server's entry,
 * where a probe saw an entry do it (`tools.upfrontByConfig`). Null where no probe measured its limits: not taken to
 * be whole. `skills`: those its program read by itself for the session (a `model-tools` observation's `facts.skills`),
 * which fill a budget they share with them (s6 g-agy). `lifts`: the ways of lifting a cut its session was opened with
 * (core/tool-limits.js `withLifts`), each cut then held no more where its probe found that way lifts it.
 * @param {TraitRecord | null} record @param {readonly ServedTo[]} servers
 * @param {readonly import("../model-tools.js").AgentSkill[]} [skills] @param {{ schema?: readonly string[], description?: readonly string[] }} [lifts]
 * @returns {import("../model-tools.js").ModelTool[] | null}
 */
export function modelToolsOf(record, servers, skills = [], lifts = {}) {
  const limits = limitsGiven(record, lifts);
  return limits ? modelTools(limits, servedAs(record, servers), { skills }) : null;
}

/**
 * An agent's probed limits less the cuts its session's `lifts` lift, null where no probe measured them.
 * @param {TraitRecord | null} record @param {{ schema?: readonly string[], description?: readonly string[] }} lifts
 */
const limitsGiven = (record, lifts) => {
  const limits = record ? toolLimitsOf(record) : null;
  return limits ? withLifts(limits, lifts) : null;
};

/**
 * What of an agent's budget for its servers' tools the session's fill leaves, played as `modelToolsOf` plays them
 * (core/model-tools.js `budgetFill`): each tool's weight, and the bytes left once what it declares and the session's
 * skills filled it. Null where its program keeps them all, or no probe measured its limits.
 * @param {TraitRecord | null} record @param {readonly ServedTo[]} servers @param {readonly import("../model-tools.js").AgentSkill[]} [skills]
 * @param {{ schema?: readonly string[], description?: readonly string[] }} [lifts]
 */
export function budgetFillOf(record, servers, skills = [], lifts = {}) {
  const limits = limitsGiven(record, lifts);
  return limits ? budgetFill(limits, servedAs(record, servers), { skills }) : null;
}

/**
 * The servers an agent's program was served, as its play takes them: each tool up front where its program loads it so
 * (`modelToolsOf`). @param {TraitRecord | null} record @param {readonly ServedTo[]} servers
 */
function servedAs(record, servers) {
  const marked = trait(record, "tools.alwaysLoadUpfront", false) === true;
  const byConfig = trait(record, "tools.upfrontByConfig", false);
  const entryUp = (/** @type {Record<string, unknown>} */ entry) => !!byConfig && typeof byConfig === "object" && Object.entries(byConfig).every(([k, v]) => JSON.stringify(entry?.[k]) === JSON.stringify(v));
  return servers.filter((s) => Array.isArray(s.tools)).map((s) => ({ name: s.name, tools: (s.tools || []).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, upfront: (marked && t.alwaysLoad) || entryUp(s.entry) })) }));
}

/**
 * How an agent's model reads what was handed at a boundary: the contract's channel, the framing it arrives in, and
 * whether Filament's words reach the model at all (`why` where they do not).
 * @typedef {{ channel: Channel, framing: Framing, reaches: boolean, why?: string }} Reading
 */

/**
 * Whether the words at `at` of a prompt stand inside a block of Filament's, which the agent's model reads as Filament's.
 * Filament writes each block as paragraphs of their own: one opens with "[Filament" at a paragraph's start and closes
 * with the "]" that ends a paragraph, so the brackets of the words it carries (a command's, a terminal's colours, the
 * person's) open or close none.
 * @param {string} text @param {number} at
 */
function inFilamentBlock(text, at) {
  let open = text.lastIndexOf("[Filament", at);
  while (open > 0 && !text.startsWith("\n\n", open - 2)) open = text.lastIndexOf("[Filament", open - 1);
  if (open < 0) return false;
  for (let close = text.indexOf("]", open); close >= 0; close = text.indexOf("]", close + 1))
    if (close === text.length - 1 || text.startsWith("\n\n", close + 1)) return at <= close;
  return true;
}

/**
 * Whose words stand at `at` of the prompt that carried a coding agent's turn on (`carry-on`), read back by the module
 * that writes it (core/relay-words.js `carryOnParts`): a part's whose its head says, the lines around them Filament's
 * own; the person's where the prompt is none it writes, as a prompt is read with nothing to say otherwise.
 * @param {string} text @param {number} at @returns {"person" | "filament"}
 */
function carriedBy(text, at) {
  const parts = carryOnParts(text);
  if (!parts) return "person";
  return parts.find((p) => at >= p.at && at < p.at + p.text.length)?.by ?? "filament";
}

/**
 * Whether the words at `at` of what rode a tool's answer stand in a message of the developer's that Filament relayed
 * there, under the head the loop's own results carry one with (core/relay-words.js `STEERING_HEAD`): a paragraph of its
 * own, which the agent's model reads as theirs. @param {string} text @param {number} at
 */
function inRelay(text, at) {
  const para = text.lastIndexOf("\n\n", at);
  return text.startsWith(STEERING_HEAD, para < 0 ? 0 : para + 2);
}

/**
 * What an agent's program does with a boundary, from its traits. The native loop's program is Filament: each boundary
 * reads as itself. A trait no probe recorded is read as the protocol's guarantee alone: a prompt is the person's
 * message, and a permission answer carries no words of the client's to the model. `words`: the text seen there and
 * where the words judged begin in it — a coding agent's turn goes on with a prompt, which its model reads as its
 * person's message but for the blocks Filament's bracket names as its own; and a tool's answer is Filament's but for
 * a message of the developer's it relays there.
 * @param {Boundary} boundary
 * @param {{ native: boolean, record: TraitRecord | null, event?: string, developer?: boolean, words?: { text: string, at: number } }} who
 * @returns {Reading}
 */
export function readingOf(boundary, { native, record, event, developer, words }) {
  const as = (/** @type {Channel} */ channel, /** @type {Framing} */ framing = "filament") => ({ channel, framing, reaches: true });
  const dropped = (/** @type {Channel} */ channel, /** @type {string} */ why) => ({ channel, framing: /** @type {Framing} */ ("filament"), reaches: false, why });
  switch (boundary) {
    case "system":
      return as("system");
    case "first-prompt":
    case "update":
      return as("context-update");
    case "prompt":
      return as("message");
    case "queued":
    case "steer": {
      if (native) return as("round");
      if (developer) return as("queued-prompt");
      // A prompt that reaches the agent mid-turn is its person's next message unless a probe saw it said otherwise: a
      // model that named no sender for it said nothing of how it reads it.
      const sentBy = trait(record, "queuedPrompt.sentBy");
      if (sentBy === null) return dropped("queued-prompt", "a probe saw a prompt queued while it works never reach its model");
      const unsaid = typeof sentBy !== "string" || sentBy === SENDER_NOT_SAID;
      return as("queued-prompt", unsaid || /\buser\b/i.test(sentBy) ? "person" : "filament");
    }
    // Filament's own prompt between the turn's steps, once it cancelled the turn at one: no prompt queued into a running
    // turn, which the agent would frame as the person's, but the round of an agent that takes no words while it works,
    // each part read as whose it says it is — as a prompt that keeps a turn going is read by Filament's blocks.
    case "carry-on":
      return as("round", words ? carriedBy(words.text, words.at) : "person");
    case "tool-tail":
    case "tool-answer":
      return as("tool-answer", !native && words && inRelay(words.text, words.at) ? "person" : "filament");
    case "permission": {
      const reaches = trait(record, "refusal.metaReachesModel");
      if (native || reaches === true) return as("refusal");
      if (reaches === false) return dropped("refusal", `${record?.agent}@${record?.version} gives its model its own words for a refusal, not Filament's`);
      return dropped("refusal", record ? `no probe saw ${record.agent}@${record.version} give its model Filament's words for a refusal` : "ACP carries no words of the client's on a refusal to the model");
    }
    case "hook": {
      const hook = HOOKS[event || ""];
      if (!hook) throw new Error(`a hook boundary names its hook: ${event}`);
      const of = record ? `${record.agent}@${record.version}` : "";
      if (!callsFilamentHooks(record)) return dropped(hook.channel, of ? `no probe saw ${of} call a hook of Filament's` : "ACP has no hooks");
      if (trait(record, hook.reaches, false) !== true) return dropped(hook.channel, `no probe saw ${of} give its model what its ${event} hook said`);
      return as(hook.channel);
    }
    case "round":
      return as("round");
    case "turn-end":
      return as("turn-end", !native && !developer && words && !inFilamentBlock(words.text, words.at) ? "person" : "filament");
    case "own-turn":
      return as("wake");
    case "summary-ask":
      return as("summary", "none");
    case "mcp-instructions":
      if (instructionsReach(record)) return as("system");
      return dropped("system", record ? `no probe saw ${record.agent}@${record.version} give its model an MCP server's instructions` : "ACP leaves an MCP server's instructions to the agent");
    case "options":
    case "model-tools":
      return as("tool-list", "none");
    // Words no marker can find as the model reads them: its program's limits say what of them it is handed.
    case "served-answer":
      return dropped("tool-answer", "what of a server's answer reaches its model is its program's limits' to say, which TL-22 plays on it");
    case "call":
      return dropped("tool-list", "a call its model made carries no words to it");
  }
  throw new Error(`no reading for the boundary ${boundary}`);
}

/**
 * How the harness finds an item in what was observed: the step that brings it about, and either the words that show
 * it arrived (`marker`: any of them, as Filament words an item one way for its own loop and another for a coding
 * agent) or a test of what the step's observations hold (tool lists, settings). `own` names the trait that says the
 * agent's own program gives its model the item, where Filament need not; `ownOff` the trait that holds the variables
 * which switch that off where its program gives it to some of its models only (`{ name: value }`): Filament's words
 * count where the session was opened with them (its options' `claude.env`), as its model is then told once. `na` gives
 * the reason an item has no meaning for an agent, or null. `needs` names the agents whose observations a test holds the
 * agent's to (`ctx.all`): a run without them judges the item not at all.
 * @typedef {object} Probe
 * @property {string} step
 * @property {Marker} [marker]
 * @property {Marker[]} [every] Words that must each arrive, each as a marker does: an item of several parts.
 * @property {(seen: Observation[], ctx: JudgeContext) => { met: boolean, why: string }} [test]
 * @property {string} [own]
 * @property {string} [ownOff]
 * @property {(ctx: JudgeContext) => string | null} [na]
 * @property {string[]} [needs]
 */

/**
 * @typedef {object} JudgeContext
 * @property {string} agent One of AGENTS' ids.
 * @property {TraitRecord | null} record The agent's traits, or null where none were kept.
 * @property {Record<string, Observation[]>} [all] What every agent was handed, by agent: a probe's test sees each one's
 *   observations of its own step, the reference an item "as the native loop has it" is held to among them.
 * @property {ContractItem} [item] The item a probe's test judges: the channels it may ride, as `arrived` reads them.
 */

/** @typedef {{ result: "met" | "not met" | "na", why: string, channel?: Channel }} Result */
/** Words that show an item arrived: any of a list. @typedef {string | RegExp | (string | RegExp)[]} Marker */

/** Where a marker's words begin in a text — the first of a list's that it holds —, or -1. @param {Marker} marker @param {string} text @returns {number} */
const whereHolds = (marker, text) => {
  if (!Array.isArray(marker)) return typeof marker === "string" ? text.indexOf(marker) : text.search(marker);
  for (const m of marker) {
    const at = whereHolds(m, text);
    if (at >= 0) return at;
  }
  return -1;
};

/**
 * One item's result for an agent. Met where an observation of the probe's step, in a session the item is for, carries
 * its marker on a boundary the agent reads as an allowed channel, framed as the item asks, Filament's words reaching
 * the model; or where the probe's test holds. Otherwise not met, with what was seen instead.
 * @param {ContractItem} item
 * @param {Probe} probe
 * @param {Observation[]} observations Everything the scripted session saw, every step.
 * @param {JudgeContext} ctx
 * @returns {Result}
 */
export function judge(item, probe, observations, ctx) {
  const na = probe.na?.(ctx);
  if (na) return { result: "na", why: na };
  const sessions = item.sessions || ["main"];
  const seen = observations.filter((o) => o.step === probe.step && sessions.includes(o.session || "main"));
  if (probe.test) {
    const all = Object.fromEntries(Object.entries(ctx.all || {}).map(([a, os]) => [a, os.filter((o) => o.step === probe.step)]));
    const { met, why } = probe.test(seen, { ...ctx, all, item });
    return { result: met ? "met" : "not met", why };
  }
  const markers = probe.every || (probe.marker ? [probe.marker] : []);
  if (!markers.length) throw new Error(`${item.id}: a probe needs a marker or a test`);
  const native = ctx.agent === "native";
  if (!native && probe.own && trait(ctx.record, probe.own, false) === true) return { result: "met", why: `by its own program (${probe.own})`, channel: "system" };
  const unprobed = !native && probe.own && trait(ctx.record, probe.own) === undefined ? `; no probe recorded whether its own program gives it (${probe.own})` : "";
  const found = markers.map((m) => arrived(item, m, seen, native, { ...ctx, step: probe.step }));
  const missing = found.map((f, i) => (f.result === "met" ? null : markers.length > 1 ? `${String(markers[i])}: ${f.why}` : f.why)).filter(Boolean);
  if (!missing.length) {
    const why = [...new Set(found.map((f) => f.why))].join("; ");
    const twice = !native && probe.ownOff ? ownStands(trait(ctx.record, probe.ownOff), seen) : "";
    return twice ? { result: "not met", why: `${why}; ${twice}` } : { ...found[0], why };
  }
  return { result: "not met", why: `${missing.join("; ")}${unprobed}` };
}

/**
 * Where an agent's own program gives its model an item Filament's words gave it too: the variables that switch its own
 * off (`off`, a trait's `{ name: value }`) the session was opened without, in the words of a judgement; "" where it was
 * opened with them all, or no probe found any.
 * @param {unknown} off @param {Observation[]} seen
 */
function ownStands(off, seen) {
  if (!off || typeof off !== "object") return "";
  const env = /** @type {any} */ (seen.filter((o) => o.boundary === "options" && (o.session || "main") === "main").at(-1)?.facts)?.claude?.env || {};
  const unset = Object.entries(off).filter(([name, value]) => env[name] !== value);
  return unset.length ? `its own program tells it too: the session was opened without ${unset.map(([name, value]) => `${name}=${value}`).join(", ")}` : "";
}

/**
 * Whether one marker arrived: on an observation that carries it, read by the agent as an allowed channel, framed as the
 * item asks; else what was seen of it instead.
 * @param {ContractItem} item @param {Marker} marker @param {Observation[]} seen @param {boolean} native
 * @param {JudgeContext & { step: string }} ctx
 * @returns {Result}
 */
function arrived(item, marker, seen, native, ctx) {
  /** @type {string[]} */
  const instead = [];
  for (const o of seen) {
    const text = o.text || "";
    const at = whereHolds(marker, text);
    if (at < 0) continue;
    const r = readingOf(o.boundary, { native, record: ctx.record, event: o.event, developer: o.developer, words: { text, at } });
    if (!r.reaches) instead.push(`at ${o.boundary}, but ${r.why}`);
    else if (!item.channels.includes(r.channel)) instead.push(`on ${r.channel}, which it may not ride`);
    // The native loop frames each of its blocks itself — Filament's bracketed, the developer's named as theirs.
    else if (!native && item.framing !== "none" && r.framing !== item.framing) instead.push(`on ${r.channel}, read as the ${r.framing}'s`);
    else return { result: "met", why: `on ${r.channel}${o.by === "agent" ? ", read by the agent itself" : ""}`, channel: r.channel };
  }
  if (instead.length) return { result: "not met", why: `sent ${[...new Set(instead)].join("; ")}` };
  return { result: "not met", why: seen.length ? "never sent" : `nothing seen in step ${ctx.step}` };
}

/**
 * Every item of the contract judged for one agent. Every item needs a probe: one missing is a fault of the harness,
 * never a silent pass.
 * @param {Record<string, Probe>} probes
 * @param {Observation[]} observations
 * @param {JudgeContext} ctx `all`: what every agent was handed, every step, which each probe's test reads for its
 *   own step
 * @returns {Record<string, Result>}
 */
export function judgeAll(probes, observations, ctx) {
  const unknown = Object.keys(probes).filter((id) => !CONTRACT.some((i) => i.id === id));
  if (unknown.length) throw new Error(`probes for no contract item: ${unknown.join(", ")}`);
  /** @type {Record<string, Result>} */
  const out = {};
  for (const item of CONTRACT) {
    const probe = probes[item.id];
    if (!probe) throw new Error(`${item.id} has no probe`);
    out[item.id] = judge(item, probe, observations, ctx);
  }
  return out;
}

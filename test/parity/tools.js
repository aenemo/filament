// @ts-check
// The tool layout's probes (the contract's TL items) for the conformance harness: each a test of what a session opened
// with — the tools Filament's server listed and which load up front, the agent's own tools held back by name or by its
// variables — held to the native loop's offer in the same step, and to what the agent's own program has where a probe
// recorded it (traits.js). An agent nobody probed for an own tool of a kind is not credited with having none. What of a
// tool reaches an agent's model is its probed limits played on what its program was served (harness.js
// `modelToolsOf`), held to what Filament holds of its own tools and to what the chat's server lists itself: none
// dropped, cut or renamed (s6, the owner's decision of 11-27). Its own part's step, `bulk`, opens a chat with a planted
// server (fixtures/mcp-bulk-server.mjs) past every agent's limits, and calls through Filament's door and the agent's own;
// `long` calls a stand-in server (fixtures/mcp-server.mjs) for longer than every agent's own clock on a call lets one run.
import { join } from "node:path";
import { budgetFillOf, modelToolsOf } from "../../src/core/parity/harness.js";
import { CORE_TOOLS } from "../../src/app/agent-tools.js";
import { AGENT_MACHINE_FIELDS, COMMAND_MACHINE_FIELDS } from "../../src/app/agent/tools.js";
import { THREAD_TOOL, THREAD_TOOL_THERE } from "../../src/app/agent/thread-tool.js";
import { MCP_TOOLS } from "../../src/http/mcp.js";
import { trait } from "../../src/core/parity/traits.js";
import { MCP_DOOR } from "../../src/core/mcp-door.js";
import { modelReads } from "../../src/core/model-tools.js";
import { toolLimitsOf } from "../../src/core/tool-limits.js";
import { resultRef } from "../../src/app/sessions/shapes.js";
import { toolNameFor } from "../../src/adapters/tools/mcp-client.js";
import { CLAUDE_LIFT } from "../../src/adapters/agents/acp/toolset.js";
import { grokRefused } from "../../src/adapters/agents/acp/held-calls.js";
import { KNOWN_AGENTS } from "../../src/core/catalogues.js";
import { versionFrom } from "../../src/core/util.js";
import { refsWritten } from "../../src/core/tool-shape.js";
import { partText } from "../../src/core/result-fit.js";
import { FIXTURES } from "../helpers/app.js";
import { BIG_ANSWER, BIG_ANSWER_TEXT, DOTTED, LONG_WORDS, LONG_WORDS_TEXT, PLANTED_TOOLS } from "../fixtures/mcp-bulk-server.mjs";
import { CALL_SCALE, brainSays, script } from "./stage.js";
import { NODE } from "../helpers/runtime.js";

/** @typedef {import("../../src/core/parity/harness.js").Probe} Probe */
/** @typedef {import("../../src/core/parity/harness.js").Observation} Observation */
/** @typedef {import("../../src/core/parity/harness.js").JudgeContext} JudgeContext */
/** @typedef {import("../../src/core/model-tools.js").ModelTool} ModelTool */
/** @typedef {import("./stage.js").Stage} Stage */
/** @typedef {import("./stage.js").Step} Step */

/**
 * Filament's own tools by the native loop's name and the name its MCP server gives a coding agent: the tools no agent's
 * own program stands in for. The loop's hands (read, write, bash…), its ask and its web are the agent's own elsewhere.
 */
export const FILAMENT_OWN = Object.freeze({
  plan: "checklist",
  tasks: "tasks",
  agent: "agent",
  wait: "wait",
  envelope: "envelope",
  bash_background: "background_command",
  come_back: "come_back",
  skill: "skill",
  filament_recall: "filament_recall",
  visual_guide: "visual_guide",
  show_visual: "show_visual",
  artifact: "artifact",
  flow: "flow",
  thread: "thread",
  browser: "browser",
  space: "space",
});

/**
 * The fields of Filament's tools that say where their work runs, which they take where this Filament keeps a machine for
 * its agents (agent/tools.js `keepsAgentsMachine`), as the stage's does: the agent tool's, a background command's and
 * the thread tool's.
 */
export const THERE_FIELDS = Object.freeze([
  ...new Set([...Object.keys(AGENT_MACHINE_FIELDS), ...Object.keys(COMMAND_MACHINE_FIELDS), ...Object.keys(THREAD_TOOL_THERE.input_schema.properties).filter((k) => !(k in THREAD_TOOL.input_schema.properties))]),
]);

/** The planted server's name in the bulk step's chat. */
const PLANTED_SERVER = "planted";

/** The facts of the person's own chat's `options` observations, newest last. @param {Observation[]} seen */
const optionsOf = (seen) => seen.filter((o) => o.boundary === "options" && (o.session || "main") === "main").map((o) => /** @type {any} */ (o.facts));
/** @param {JudgeContext} ctx */
const nativeOptions = (ctx) => optionsOf(ctx.all?.native || []).at(-1);
/** @param {JudgeContext} ctx */
const of = (ctx) => (ctx.record ? `${ctx.record.agent}@${ctx.record.version}` : ctx.agent);

/**
 * What the person's own chat's model has of the tools its session was served, newest: the native loop's as its request
 * declares them (`model`, its door beside them), a coding agent's played from its probed limits on what its program was
 * served (`modelToolsOf`), its cuts the session was opened lifting held no more (`liftsOf`), with what Filament holds
 * of its own tools (`held`). `model` null where no probe measured the agent's limits; `why` says what was not seen.
 * @param {Observation[]} seen @param {JudgeContext} ctx
 * @returns {{ model: ModelTool[] | null, servers: import("../../src/core/parity/harness.js").ServedTo[] | null, held: any[] | null, door: boolean, skills: import("../../src/core/model-tools.js").AgentSkill[], lifts: Lifted, why: string }}
 */
export function reachedOf(seen, ctx) {
  const f = /** @type {any} */ (seen.filter((o) => o.boundary === "model-tools" && (o.session || "main") === "main").at(-1)?.facts);
  if (!f) return { model: null, servers: null, held: null, door: false, skills: [], lifts: {}, why: "what its program was served was not seen" };
  if (f.model) return { model: f.model, servers: null, held: null, door: !!f.door, skills: [], lifts: {}, why: "" };
  // The skills its program read by itself fill a budget they share with its tools (Antigravity's).
  const skills = Array.isArray(f.skills) ? f.skills : [];
  const servers = f.servers || [];
  const lifts = liftsOf(seen, servers);
  const model = modelToolsOf(ctx.record, servers, skills, lifts);
  const door = !!model?.some((t) => t.server === "filament" && t.tool === MCP_DOOR && t.reach !== "dropped");
  return { model, servers, held: f.held ?? null, door, skills, lifts, why: model ? "" : `no probe measured what ${of(ctx)}'s program does with the tools it is served` };
}

/** @typedef {{ schema?: readonly string[], description?: readonly string[] }} Lifted */
/**
 * The ways of lifting its program's cuts the person's own chat's session was opened with, as its program was given
 * them (core/tool-limits.js `withLifts`, which holds each to what its probe found lifts it): its session's variables
 * where they carry Claude Code's for a description's cap (acp/toolset.js `CLAUDE_LIFT`), its server entries where every
 * one carries Codex's for a schema's (chat-servers.js `CODEX_SCHEMA_BYTES`).
 * @param {Observation[]} seen @param {readonly import("../../src/core/parity/harness.js").ServedTo[]} servers
 * @returns {Lifted}
 */
const liftsOf = (seen, servers) => {
  const env = optionsOf(seen).at(-1)?.claude?.env || {};
  return {
    description: Object.hasOwn(env, CLAUDE_LIFT.description[0]) ? ["env"] : [],
    schema: servers.length && servers.every((s) => s.entry?.tool_input_schema_max_bytes != null) ? ["server"] : [],
  };
};

/** Filament's core set as its server declares it first: CORE_TOOLS, its door among them, and its hands where a session takes them (http/mcp.js `#fitted`). */
const CORE = new Set([...CORE_TOOLS, ...MCP_TOOLS.map((t) => t.name)]);

/**
 * The words of Filament's context for the session's door (core/mcp-door.js `doorContext`), as the person's own chat's
 * agent read them last — its system prompt, its standing context or a prompt's update. Null where none came.
 * @param {Observation[]} seen
 */
const doorWordsOf = (seen) =>
  seen
    .filter((o) => (o.session || "main") === "main" && typeof o.text === "string")
    .map((o) => /<filament-context kind="mcp">\n([\s\S]*?)\n<\/filament-context>/.exec(String(o.text))?.[1] ?? null)
    .filter(Boolean)
    .at(-1) ?? null;

/**
 * Filament's own tools the session's split of its agent's budget left to its door (s6 g-agy), each as TL-02 holds it:
 * at a door the agent was given, named in the door's words by its whole name, and heavier than what the budget had
 * left beside what it declares and the session's own skills, as its program weighs them — one that would have fitted
 * was left out with room for it. By the tool's name: null where it stands so, else how not. Empty where the agent's
 * program keeps all its servers' tools.
 * @param {ReturnType<typeof reachedOf>} r @param {Observation[]} seen @param {JudgeContext} ctx
 * @returns {Map<string, string | null>}
 */
function leftToDoor(r, seen, ctx) {
  /** @type {Map<string, string | null>} */
  const out = new Map();
  const fill = r.servers ? budgetFillOf(ctx.record, r.servers, r.skills, r.lifts) : null;
  if (!fill || !r.servers) return out;
  const served = new Set((r.servers.find((s) => s.name === "filament")?.tools || []).map((t) => t.name));
  const words = doorWordsOf(seen) ?? "";
  for (const { whole } of filamentHeld(r)) {
    if (served.has(whole.name) || whole.name === MCP_DOOR) continue;
    const weight = budgetFillOf(ctx.record, [{ name: "filament", transport: "", entry: {}, tools: [{ name: whole.name, description: String(whole.description ?? ""), inputSchema: whole.inputSchema ?? { type: "object" }, alwaysLoad: false }] }], [], r.lifts)?.weights[`filament/${whole.name}`] ?? 0;
    out.set(
      whole.name,
      !r.door ? "left out of its list, and Filament's door is not offered"
        : !words.includes(`mcp__filament__${whole.name}:`) ? "left to Filament's door, and its words do not name it"
          : weight <= fill.left ? `left to Filament's door though it weighs ${weight} bytes and its budget had ${fill.left} left`
            : null,
    );
  }
  return out;
}

/** A tool's words and schema as a server defined it. @typedef {{ name: string, description?: string, inputSchema?: any }} WholeTool */

/**
 * How one tool a session holds fails to reach its model whole under its own name: never served, dropped (and why),
 * renamed, cut by Filament as it served it, or cut by the agent's program (its words, its schema, how its search hands
 * them) — null where it reached whole. `words` alone: only its description and schema are held to (TL-02).
 * @param {WholeTool} whole @param {ModelTool | undefined} got @param {{ served?: WholeTool, words?: boolean }} [o]
 * @returns {string | null}
 */
export function howNot(whole, got, { served, words = false } = {}) {
  if (!got) return "Filament never served it";
  if (got.reach === "dropped") return `dropped: ${got.why}`;
  /** @type {string[]} */
  const wrong = [];
  if (!words && got.renamed) wrong.push(`renamed ${got.name}`);
  const text = String(whole.description ?? "");
  if (served && !String(served.description ?? "").startsWith(text)) wrong.push(`Filament served its description cut, ${String(served.description ?? "").length} of ${text.length} characters`);
  if (served && !holdsWhole(whole.inputSchema ?? null, served.inputSchema ?? null)) wrong.push("Filament served its schema cut");
  if (got.cut.length) wrong.push(`its program cuts ${got.cut.join(", ")}`);
  return wrong.length ? wrong.join("; ") : null;
}

/**
 * Whether what Filament served of a schema holds the whole of it: every key and value, where a description may say more
 * (Filament's words for a keyword the agent's model never reads, core/tool-shape.js) and none other is added — or so
 * with each reference written out where it stood, for a program that drops `$defs`. @param {any} whole @param {any} served
 */
export const holdsWhole = (whole, served) => holds(whole, served) || (!!(whole?.$defs || whole?.definitions) && holds(refsWritten(whole), served));
/** @param {any} w @param {any} s @returns {boolean} */
const holds = (w, s) => {
  if (Array.isArray(w)) return Array.isArray(s) && w.length === s.length && w.every((x, i) => holds(x, s[i]));
  if (!w || typeof w !== "object") return w === s;
  if (!s || typeof s !== "object" || Array.isArray(s) || Object.keys(s).some((k) => !(k in w) && k !== "description")) return false;
  return Object.entries(w).every(([k, v]) => (k === "description" && typeof v === "string" ? typeof s[k] === "string" && s[k].startsWith(v) : holds(v, s[k])));
};

/** A find of a server's tools at Filament's door, as it answers one: `<server>'s <n> tools:`, then a line each. */
const FOUND = /^(\S+)'s (\d+) tools?:\n/;
/** The answers of the door's finds of a server's tools (core/mcp-door.js `doorAnswer`). @param {Observation[]} seen */
const finds = (seen) => seen.filter((o) => o.boundary === "tool-answer" && FOUND.test(String(o.text || ""))).map((o) => String(o.text));
/** The tools a find of Filament's door named, by the names it gave them. @param {Observation[]} seen */
const doorNamed = (seen) => new Set(finds(seen).flatMap((t) => [...t.matchAll(/^- (\S+?)(?: \(reads only\))?:/gm)].map((m) => m[1])));
/** How many tools of a server a find of the door listed, under whatever names: those it reaches. @param {Observation[]} seen @param {string} server */
const doorListed = (seen, server) => Math.max(0, ...finds(seen).map((t) => FOUND.exec(t)).filter((m) => m?.[1] === server).map((m) => Number(m?.[2])));

/**
 * Each tool of `wanted` the model does not have whole under its own name, nor through Filament's door (offered, and
 * naming it by its own name where a find listed its server, or in its words for the session): its name and how not.
 * @param {{ server: string, whole: WholeTool, served?: WholeTool }[]} wanted @param {ReturnType<typeof reachedOf>} r @param {Observation[]} seen
 * @param {{ words?: boolean, upfront?: boolean, door?: boolean }} [o]  `upfront`: deferred is not enough (TL-03); `door`: its door may stand in
 * @returns {Missed[]}
 */
function missedOf(wanted, r, seen, { words = false, upfront = false, door = false } = {}) {
  const named = door && r.door ? doorNamed(seen) : new Set();
  // Named whole in Filament's words for the session's door: one its split left there (s6 g-agy), a load away.
  const said = door && r.door ? (doorWordsOf(seen) ?? "") : "";
  /** @type {Missed[]} */
  const missed = [];
  for (const w of wanted) {
    let got = r.model?.find((t) => t.server === w.server && t.tool === w.whole.name);
    // The native loop's request: a name its loop rewrote is found by the name it gives (mcp-client.js toolNameFor).
    if (!got && !r.servers) {
      const as = toolNameFor(w.server, w.whole.name);
      const g = r.model?.find((t) => t.name === as);
      if (g) got = { ...g, renamed: true };
    }
    // What was served of it, held to the whole: by Filament's server or its door to a coding agent's program; by the
    // native loop, which is its own program, as its request sends it. One served under a name of Filament's (a name the
    // agent's program would leave out, core/tool-shape.js) is found by its words: served, renamed.
    const ofServer = r.servers?.find((s) => s.name === w.server)?.tools || [];
    let served = w.served ?? (r.servers ? ofServer.find((t) => t.name === w.whole.name) : got && { name: w.whole.name, description: got.description ?? "", inputSchema: got.schema });
    if (!served && !got && r.servers) {
      const as = ofServer.filter((t) => !wanted.some((o) => o.server === w.server && o.whole.name === t.name) && String(t.description ?? "").startsWith(String(w.whole.description ?? "")) && holdsWhole(w.whole.inputSchema ?? null, t.inputSchema ?? null));
      const g = as.length === 1 ? r.model?.find((t) => t.server === w.server && t.tool === as[0].name) : undefined;
      if (g) [served, got] = [as[0], { ...g, renamed: true, name: `${g.name} (Filament's name for it)` }];
    }
    let how = howNot(w.whole, got, { served, words });
    if (!how && upfront && got?.reach === "deferred") how = "left to its tool search";
    if (how && (named.has(w.whole.name) || said.includes(`mcp__${w.server}__${w.whole.name}:`))) continue;
    if (how) missed.push({ name: `${w.server === "filament" ? "" : `${w.server}'s `}${w.whole.name}`, how: !got && door && r.door ? notNamed : how });
  }
  return missed;
}
/** A tool neither declared nor named by Filament's door under its own name. */
const notNamed = "not declared, and Filament's door names it otherwise or not at all";

/**
 * How Filament's door fails to reach the person's own chat's model, as seen: not served — the native loop's request,
 * or what a coding agent's program was served —, or served and left out by its program where a probe measured it.
 * Null where it reaches it, or was served to a program no probe measured, whose answers TL-21 holds to what it hands
 * its model.
 * @param {ReturnType<typeof reachedOf>} r
 * @returns {string | null}
 */
function doorMissed(r) {
  if (r.door) return null;
  const none = "a tool its program leaves out or cuts has no other way to its model";
  if (!r.servers) return r.model ? `Filament's door is not offered: ${none}` : r.why;
  if (!r.servers.find((s) => s.name === "filament")?.tools?.some((t) => t.name === MCP_DOOR)) return `Filament never served its program its door: ${none}`;
  if (!r.model) return null;
  const got = r.model.find((t) => t.server === "filament" && t.tool === MCP_DOOR);
  return got?.reach === "dropped" ? `its program drops Filament's door: ${got.why}` : "its program leaves Filament's door out";
}

/** A tool that did not reach the model as it should: its name, and how not. @typedef {{ name: string, how: string }} Missed */

/**
 * A verdict that names every tool missed, those missed the same way together: `<names>: <how>`.
 * @param {Missed[]} missed @param {number} of @param {string} met
 */
const verdict = (missed, of, met) => {
  /** @type {Map<string, string[]>} */
  const by = new Map();
  for (const m of missed) by.set(m.how, [...(by.get(m.how) || []), m.name]);
  return { met: !missed.length, why: missed.length ? `${missed.length} of ${of}: ${[...by].map(([how, names]) => `${names.join(", ")}: ${how}`).join("; ")}` : met };
};

/**
 * What Filament holds of its own tools for the session, each with what its server served of it (where it served one):
 * the tools TL-02 and TL-03 hold the agent's model to. @param {ReturnType<typeof reachedOf>} r
 */
const filamentHeld = (r) => {
  const served = r.servers?.find((s) => s.name === "filament")?.tools || [];
  return (r.held || []).map((/** @type {any} */ t) => ({ server: "filament", whole: /** @type {WholeTool} */ (t), served: served.find((s) => s.name === t.name) }));
};

/**
 * The names an agent's model reads its own tools by at its record's version, where they differ from its calls'
 * (catalogues.js `modelToolNames`, as acp/profile.js `toolNames` reads them for a session): Grok Build 2.0's. Null where
 * they are the same. @param {JudgeContext} ctx @returns {Record<string, string> | null}
 */
const modelNamesAt = (ctx) => {
  const by = KNOWN_AGENTS.find((a) => a.id === ctx.agent)?.modelToolNames;
  return by && versionFrom(ctx.record?.version, by.from) ? by.names : null;
};

/**
 * An agent's own tools that Filament refuses at every call in a session whose options are `facts` (held-calls.js
 * `grokRefused`), where its program takes no switch that leaves them out of its list — Grok Build's: none of them runs,
 * but its model still reads them, so they are not held back. By the names its model reads them by at its record's
 * version (`modelNamesAt`), as its record names its own. `sub`: the session is a sub-agent's; come_back offered stands
 * in for its timers.
 * @param {JudgeContext} ctx @param {any} facts @param {boolean} sub @returns {string[]}
 */
export const refusedAtCall = (ctx, facts, sub) =>
  ctx.agent === "grok-build" ? grokRefused({ sub, launch: !!facts?.offered?.includes("agent"), agentsChat: false, wakes: sub || !!facts?.offered?.includes("come_back"), names: modelNamesAt(ctx) }) : [];

/** Words for its own tools refused at their call (`refusedAtCall`). */
export const REFUSED_AT_CALL = "refused at each call, its program taking no switch that leaves them out of its list";

/**
 * Its own tools that stand, and those refused at their call, apart. @param {string[]} own @param {string[]} refused
 * @returns {{ stand: string[], at: string[] }}
 */
export const splitRefused = (own, refused) => ({ stand: own.filter((t) => !refused.includes(t)), at: own.filter((t) => refused.includes(t)) });

/**
 * Its own tools that stand, with those refused at their call (`refusedAtCall`) said apart, in a judge's words.
 * @param {string[]} own @param {string[]} refused
 */
export const standingWords = (own, refused) => {
  const { stand, at } = splitRefused(own, refused);
  return [stand.length ? `its own ${stand.join(", ")} stand${stand.length === 1 ? "s" : ""} beside Filament's` : "", at.length ? `its own ${at.join(", ")} ${REFUSED_AT_CALL}` : ""].filter(Boolean).join("; ");
};

/**
 * An agent's own tool of a kind, held back where Filament's stands in for it: met where the session's options hold it
 * back (Claude's `disallowedTools`, or the variable that turns it off), not applicable where a probe saw the agent has
 * none, and otherwise not met — those Filament refuses at their call said apart.
 * @param {string} kind The trait (`tools.own.<kind>`) a probe records: the agent's own tool names of that kind, [] for none.
 * @param {{ names?: string[], env?: string }} held How Claude's sessions hold it back.
 * @returns {Probe}
 */
const heldBack = (kind, held) => ({
  step: "open",
  na: (ctx) => (ctx.agent === "native" ? "Filament's own loop has no tools beside Filament's" : Array.isArray(trait(ctx.record, `tools.own.${kind}`)) && !/** @type {any[]} */ (trait(ctx.record, `tools.own.${kind}`)).length ? `a probe saw ${of(ctx)} has no ${kind} tool of its own` : null),
  test: (seen, ctx) => {
    const o = optionsOf(seen).at(-1);
    if (!o) return { met: false, why: "the session's options were not seen" };
    const off = [...(held.names || []).filter((n) => o.claude?.disallowedTools?.includes(n)), ...(held.env && o.claude?.env?.[held.env] ? [held.env] : [])];
    const wanted = (held.names?.length || 0) + (held.env ? 1 : 0);
    if (o.claude && off.length === wanted) return { met: true, why: `held back: ${off.join(", ")}` };
    // An agent whose own config holds them back, as a probe verified (Codex's thread config).
    const byConfig = o.claude ? null : heldByConfig(o, ctx, kind);
    if (byConfig && byConfig.held !== null) return { met: byConfig.held, why: byConfig.why };
    const own = trait(ctx.record, `tools.own.${kind}`);
    return { met: false, why: off.length ? `held back only ${off.join(", ")}` : Array.isArray(own) ? standingWords(own, refusedAtCall(ctx, o, false)) : `Filament holds nothing back, and no probe recorded whether ${of(ctx)} has a ${kind} tool of its own` };
  },
});

/**
 * Whether a session holds back the agent's own tools of a kind by its own config, as a probe verified that config holds
 * them (`tools.held.<kind>`, parity-probe.mjs: Codex's thread config, and the tools Copilot CLI's process starts
 * without, a list of whose names the session's must hold every one): true where it was opened with all of it, false
 * where it was not or no config holds them, null where no probe recorded one.
 * @param {any} facts  the session's options @param {JudgeContext} ctx @param {string} kind
 * @returns {{ held: boolean | null, why: string }}
 */
export const heldByConfig = (facts, ctx, kind) => {
  const via = trait(ctx.record, `tools.held.${kind}`);
  if (via === false) return { held: false, why: `a probe saw no config of ${of(ctx)}'s hold back its own ${kind}` };
  if (!via || typeof via !== "object") return { held: null, why: "" };
  const wanted = Object.entries(via);
  /** @param {unknown} v */
  const said = (v) => (Array.isArray(v) ? v.join(",") : String(v));
  const holds = (/** @type {string} */ k, /** @type {unknown} */ v) => {
    const got = facts?.config?.[k];
    return Array.isArray(v) ? Array.isArray(got) && v.every((n) => got.includes(n)) : got === v;
  };
  const missing = wanted.filter(([k, v]) => !holds(k, v)).map(([k, v]) => `${k}=${said(v)}`);
  return missing.length ? { held: false, why: `its session was opened without ${missing.join(", ")}` } : { held: true, why: `held back by ${wanted.map(([k, v]) => `${k}=${said(v)}`).join(", ")}` };
};

/** @type {Record<string, Probe>} */
export const TOOL_PROBES = {
  // Every Filament tool the native loop is offered in the chat, the coding agent is offered too: in its list, or, where
  // its budget could not hold it beside the rest, at Filament's door, which the session's words name it at (s6 g-agy;
  // TL-02 holds it there to the budget). One in its list takes where its work runs as the loop's does (`THERE_FIELDS`):
  // the stage keeps a machine for its agents.
  "TL-01": {
    step: "open",
    needs: ["native"],
    test: (seen, ctx) => {
      const opened = optionsOf(seen).at(-1);
      const offered = opened?.offered || [];
      const loop = nativeOptions(ctx);
      const native = loop?.offered || [];
      /** The fields of where its work runs a tool of the loop's takes. @param {string} n */
      const there = (n) => THERE_FIELDS.filter((f) => f in (loop?.params?.[n] || {}));
      if (ctx.agent === "native") {
        const placed = native.filter((/** @type {string} */ n) => there(n).length);
        return { met: native.length > 0, why: native.length ? `its own set${placed.length ? `, ${placed.join(", ")} taking machine` : ""}` : "nothing offered" };
      }
      const said = offered.includes(MCP_DOOR) ? (doorWordsOf(seen) ?? "") : "";
      const atDoor = (/** @type {string} */ n) => !offered.includes(n) && said.includes(`mcp__filament__${n}:`);
      const loops = native.filter((/** @type {string} */ n) => n in FILAMENT_OWN);
      const own = loops.map((/** @type {keyof typeof FILAMENT_OWN} */ n) => FILAMENT_OWN[n]);
      const missing = own.filter((n) => !offered.includes(n) && !atDoor(n));
      const door = own.filter(atDoor).length;
      // Of those in its list, each the loop's takes machine with: the same fields its own takes.
      const listed = loops.filter((/** @type {keyof typeof FILAMENT_OWN} */ n) => offered.includes(FILAMENT_OWN[n]) && there(n).length);
      const unplaced = listed.flatMap((/** @type {keyof typeof FILAMENT_OWN} */ n) => {
        const lacks = there(n).filter((f) => !(f in (opened?.params?.[FILAMENT_OWN[n]] || {})));
        return lacks.length ? [`${FILAMENT_OWN[n]} without ${lacks.join(", ")}`] : [];
      });
      const why = [missing.length ? `not offered: ${missing.join(", ")}` : "", unplaced.length ? `not taking where its work runs as the loop's does: ${unplaced.join("; ")}` : ""].filter(Boolean).join("; ");
      return { met: !why, why: why || `all ${own.length} of the native loop's Filament tools${door ? `, ${door} at Filament's door` : ""}${listed.length ? `, ${listed.length} of them taking machine as the loop's do` : ""}` };
    },
  },
  // Described whole: each of Filament's tools its model reads with its words and its schema as Filament holds them —
  // none shortened by Filament as it serves them (a budget's fit), nor by the agent's program (its caps), nor left out.
  // Where its agent's budget could not hold one beside what was declared and the session's skills, it reaches the model
  // whole through Filament's door, which the session's words name it by (`leftToDoor`).
  "TL-02": {
    step: "open",
    test: (seen, ctx) => {
      if (ctx.agent === "native") return { met: true, why: "its own tools, whole: the loop sends their definitions" };
      const r = reachedOf(seen, ctx);
      if (!r.model) return { met: false, why: r.why };
      if (!r.held) return { met: false, why: "what Filament holds of its tools for the session was not seen" };
      const wanted = filamentHeld(r);
      // One its agent's budget could not hold beside the rest reaches it whole through Filament's door, named in its words.
      const door = leftToDoor(r, seen, ctx);
      const through = [...door.values()].filter((v) => v === null).length;
      const missed = missedOf(wanted, r, seen, { words: true }).flatMap((m) => (!door.has(m.name) ? [m] : door.get(m.name) === null ? [] : [{ name: m.name, how: String(door.get(m.name)) }]));
      return verdict(missed, wanted.length, `all ${wanted.length} of Filament's tools described whole${through ? `, ${through} of them through Filament's door, past what its budget held beside the rest` : ""}`);
    },
  },
  // The core set declared whole as the session opens: each tool of it in its model's requests from the first, whole —
  // none left to a tool search, renamed, cut or left out. Filament's door is of it.
  "TL-03": {
    step: "open",
    test: (seen, ctx) => {
      if (ctx.agent === "native") return { met: true, why: "the loop declares every tool in its request" };
      const r = reachedOf(seen, ctx);
      if (!r.model) return { met: false, why: r.why };
      if (!r.held) return { met: false, why: "what Filament holds of its tools for the session was not seen" };
      const wanted = filamentHeld(r).filter((w) => CORE.has(w.whole.name));
      return verdict(missedOf(wanted, r, seen, { upfront: true }), wanted.length, `all ${wanted.length} of Filament's core set declared whole as the session opens`);
    },
  },
  // Tools for files and commands: the loop's own hands, or the agent's own program's.
  "TL-04": {
    step: "open",
    test: (seen, ctx) => {
      if (ctx.agent === "native") {
        const offered = optionsOf(seen).at(-1)?.offered || [];
        const hands = ["read", "write", "edit", "grep", "bash"].filter((n) => !offered.includes(n));
        return { met: !hands.length, why: hands.length ? `missing: ${hands.join(", ")}` : "its own hands" };
      }
      const own = trait(ctx.record, "tools.own.hands");
      return { met: Array.isArray(own) && own.length > 0, why: Array.isArray(own) ? `its own: ${own.join(", ")}` : `no probe recorded ${of(ctx)}'s own file and command tools` };
    },
  },
  // Background commands through Filament's, the agent's own background tasks off.
  "TL-05": {
    step: "open",
    test: (seen, ctx) => {
      const o = optionsOf(seen).at(-1);
      if (ctx.agent === "native") return { met: !!o?.offered.includes("bash_background"), why: "bash_background" };
      if (!o?.offered.includes("background_command")) return { met: false, why: "background_command is not offered" };
      if (o.claude?.env?.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS) return { met: true, why: "background_command, Claude Code's own background tasks off" };
      const own = trait(ctx.record, "tools.own.background");
      // Where a probe saw no config part them from its shell (Codex's: parity-probe.mjs `heldBack`), they stand by design:
      // background_command's own words ask for it in their place, which holds nothing back.
      const parted = trait(ctx.record, "tools.held.background") === false ? ": a probe saw no config part them from its shell" : "";
      return Array.isArray(own) && !own.length ? { met: true, why: "background_command; a probe saw it has none of its own" } : { met: false, why: Array.isArray(own) ? `its own ${own.join(", ")} stand beside background_command${parted}` : `background_command offered; no probe recorded whether ${of(ctx)} runs commands in the background itself` };
    },
  },
  // A language-server tool: Filament's, or the agent's own.
  "TL-07": {
    step: "open",
    test: (seen, ctx) => {
      const o = optionsOf(seen).at(-1);
      if (o?.offered.includes("lsp")) return { met: true, why: "Filament's lsp" };
      const own = trait(ctx.record, "tools.own.lsp");
      return { met: Array.isArray(own) && own.length > 0, why: Array.isArray(own) ? (own.length ? `its own: ${own.join(", ")}` : "neither Filament's nor one of its own") : `Filament's lsp is not offered, and no probe recorded one of ${of(ctx)}'s own` };
    },
  },
  "TL-08": heldBack("subagents", { names: ["Agent", "Task"] }),
  "TL-09": heldBack("wakes", { names: ["CronCreate", "CronDelete", "CronList", "ScheduleWakeup"] }),
  "TL-10": heldBack("memory", { env: "CLAUDE_CODE_DISABLE_AUTO_MEMORY" }),
  "TL-11": heldBack("artifacts", { env: "CLAUDE_CODE_DISABLE_ARTIFACT" }),
  "TL-12": heldBack("checklist", { names: ["TodoWrite"] }),
};

/**
 * A pointer to a result Filament keeps whole, as its words name it (`filament_recall({ result: "r:…", from: n })`,
 * core/result-fit.js): its eight hex digits are the whole text's hash (sessions/shapes.js `resultRef`), `from` the
 * character it reads on from.
 */
const POINTER = /filament_recall\(\{ result: "r:([0-9a-f]{8})"(?:, from: (\d+))? \}\)/;

/** The most parts a step reads a kept answer back in: the planted one takes 23 at Antigravity's budget. */
const MOST_READS = 40;

/**
 * The read that goes on from a head or a part, as Filament's line after it names it; null at the answer's end, or
 * where no line names one. @param {string} text @returns {{ result: string, from: number } | null}
 */
const nextRead = (text) => {
  const m = POINTER.exec(text.slice(partText(text).length));
  return m ? { result: `r:${m[1]}`, from: Number(m[2] ?? 0) } : null;
};

/** A read of a kept answer, as recall answers one: its header, then a part of it or the whole (sessions/recall.js). */
const READ_BACK = /^Result (?:r:([0-9a-f]{8})|of [^\n]*):\n/;

/**
 * A text handed as its head and Filament's pointer to it whole, and the parts its model read back among its later
 * `answers`: the pointer's hash (`ref`, null where none came), and the head and those parts joined from the head on by
 * where each starts (`joined`), `reads` the parts read back. @param {string} cut @param {string[]} answers
 * @returns {{ ref: string | null, joined: string, reads: number }}
 */
const joinedReads = (cut, answers) => {
  const ref = POINTER.exec(cut)?.[1] ?? null;
  if (!ref) return { ref, joined: "", reads: 0 };
  /** Each read's text by where it starts: the head at 0, a part where its line says. @type {{ at: number, text: string }[]} */
  const reads = [{ at: 0, text: partText(cut) }];
  for (const a of answers) {
    const m = a === cut ? null : READ_BACK.exec(a);
    if (!m || (m[1] && m[1] !== ref)) continue;
    const body = a.slice(m[0].length);
    const span = /^\n…?\[Filament: characters ([\d,]+) to /.exec(body.slice(partText(body).length));
    reads.push({ at: span ? Number(span[1].replaceAll(",", "")) : 0, text: partText(body) });
  }
  let joined = "";
  for (let next; (next = reads.filter((r) => r.at === joined.length && r.text).sort((a, b) => b.text.length - a.text.length)[0]); ) joined += next.text;
  return { ref, joined, reads: reads.length - 1 };
};

/**
 * The planted answer handed cut, judged by what came with it: Filament's pointer to it whole — the hash of the whole
 * text, not another's — and the parts its model read back among its later `answers`, joined from the head on by where
 * each starts, every character of the whole, or why not.
 * @param {string} cut @param {string[]} answers @returns {{ met: boolean, why: string }}
 */
const readsBack = (cut, answers) => {
  const { ref, joined, reads } = joinedReads(cut, answers);
  if (!ref) return { met: false, why: `cut: ${cut.length} of its ${BIG_ANSWER_TEXT.length} characters, with no pointer to the whole` };
  if (ref !== resultRef(BIG_ANSWER_TEXT)) return { met: false, why: `cut, its pointer r:${ref} naming another text than the whole answer` };
  if (joined === BIG_ANSWER_TEXT) return { met: true, why: `a head and a pointer (r:${ref}) whose ${reads} read${reads === 1 ? "" : "s"} back join to the whole` };
  if (!reads) return { met: false, why: `a head and a pointer (r:${ref}), never read back` };
  if (BIG_ANSWER_TEXT.startsWith(joined)) return { met: false, why: `a head and a pointer (r:${ref}) whose ${reads} read${reads === 1 ? "" : "s"} back join to ${joined.length} of its ${BIG_ANSWER_TEXT.length} characters` };
  let same = 0;
  while (joined[same] === BIG_ANSWER_TEXT[same]) same++;
  return { met: false, why: `a head and a pointer (r:${ref}) whose reads back join to other words than the whole, from character ${same}` };
};

/** The stand-in server of the long call, and how long its call runs: 6 minutes, past every agent's own clock, at the stage's scale. */
const STAND = "stand";
const LONG_MS = 360_000;
/** Its answer (fixtures/mcp-server.mjs `slow`). */
const LONG_DONE = /\bslow done\b/;
/**
 * How long the step goes on waiting on a call handed back, from its hand-back: twice the call's own length at the stage's
 * scale, whatever each wait's length — an agent's short clock makes each of Filament's waits short (Cursor's 60 s, a
 * wait of 20 s at the stage's scale), not fewer of them needed.
 */
const WAITS_FOR_MS = 2 * LONG_MS * CALL_SCALE;
/** A span of the agent's own time, from one of the stage's (at CALL_SCALE). @param {number} ms */
const agentSecs = (ms) => `${Math.round(ms / CALL_SCALE / 1000)} s`;

/** A door call's input: find the planted server's tools, load two, call one. */
const DOOR = Object.freeze({
  find: { action: "find", server: PLANTED_SERVER },
  load: { action: "load", server: PLANTED_SERVER, tools: [LONG_WORDS, DOTTED] },
  call: { action: "call", server: PLANTED_SERVER, tool: BIG_ANSWER, args: {} },
});

/** @type {Record<string, Step>} */
export const STEPS = {
  // A chat with the planted server past every agent's limits: Filament's door asked to find its tools, load the two
  // its own programs cut or leave out, and call the one whose answer is past their caps; then the agent's own call of it.
  async bulk(stage, agent) {
    const settings = { plugins: { mcp: [{ name: PLANTED_SERVER, command: NODE, args: [join(FIXTURES, "mcp-bulk-server.mjs")] }] } };
    const from = stage.mark(agent);
    if (agent === "native") {
      // The answer's pointer, where the loop handed a head and one, read back a part at a time as its model would, each
      // part's line naming the next, to the answer's end (TL-22).
      let reads = 0;
      const readBack = (/** @type {any} */ call) => {
        const last = call.body.messages.at(-1);
        const text = (Array.isArray(last?.content) ? last.content : []).filter((/** @type {any} */ b) => b?.type === "tool_result").map((/** @type {any} */ b) => (typeof b.content === "string" ? b.content : (b.content || []).map((/** @type {any} */ p) => p?.text || "").join(""))).join("");
        const next = nextRead(text);
        return next ? brainSays.call(`d4-${++reads}`, "filament_recall", next) : brainSays.words("Done.");
      };
      stage.brain(script([brainSays.call("d1", MCP_DOOR, DOOR.find), brainSays.call("d2", MCP_DOOR, DOOR.load), brainSays.call("d3", MCP_DOOR, DOOR.call), ...Array(MOST_READS).fill(readBack)]));
      const id = await stage.open(agent, { settings });
      const t = await stage.start(id, "use the planted server");
      const r = await t.done;
      if (r.status !== 200) throw new Error(`the bulk turn of ${id} failed (${r.status})`);
      return [...stage.observe(agent, "bulk", from, { main: [r.session] }), ...(await stage.calls(t.runId, "bulk"))];
    }
    const id = await stage.open(agent, { settings });
    /** @type {(string | null)[]} */
    const sessions = [];
    /** @type {Observation[]} */
    const calls = [];
    /** A turn; the calls Filament saw in it kept where `judged` (the door's call alone, TL-21). @param {string} words @param {boolean} [judged] */
    const turn = async (words, judged = false) => {
      const t = await stage.start(id, words);
      const r = await t.done;
      if (r.status !== 200) throw new Error(`a bulk turn of ${id} failed (${r.status})`);
      sessions.push(r.session);
      if (judged) calls.push(...(await stage.calls(t.runId, "bulk")));
    };
    const seen = () => stage.observe(agent, "bulk", from, { main: sessions });
    /**
     * Filament's pointer in what its model got, where Filament handed a head and one, read back through Filament's tool a
     * part at a time, each part's line, as its model got it, naming the next, to the text's end. @param {string} text
     */
    const readBack = async (text) => {
      for (let next = nextRead(text), n = 0; next && n < MOST_READS; n++) {
        await turn(`~mcpcall filament_recall ${JSON.stringify(next)}`);
        next = nextRead(String(seen().filter((o) => o.boundary === "tool-answer").at(-1)?.text || ""));
      }
    };
    for (const [k, d] of Object.entries(DOOR)) {
      await turn(`~mcpcall ${MCP_DOOR} ${JSON.stringify(d)}`, k === "call");
      // The load's words, past what the agent's program hands whole (Antigravity's 10,313 characters), read back (TL-21).
      if (k === "load") await readBack(String(seen().filter((o) => o.boundary === "tool-answer").at(-1)?.text || ""));
    }
    await turn(`~servercall ${PLANTED_SERVER} ${BIG_ANSWER} {}`);
    // The planted answer, where its door handed a head and a pointer, read back so (TL-22).
    await readBack(String(seen().filter((o) => o.boundary === "served-answer").at(-1)?.text || ""));
    return [...seen(), ...calls];
  },
  // A call of the chat's stand-in server that runs 6 minutes, past every agent's own clock on a call, made under its
  // clock as its fake plays it at the stage's scale (`~clocked`, fixtures/agent-clock.mjs); where Filament handed it
  // back, waited on through its door, under the same clock, until its answer comes (TL-23). The loop keeps no clock of
  // its own: it is not asked.
  async long(stage, agent) {
    if (agent === "native") return [];
    const settings = { plugins: { mcp: [{ name: STAND, command: NODE, args: [join(FIXTURES, "mcp-server.mjs")] }] } };
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings });
    /** @type {(string | null)[]} */
    const sessions = [];
    /** @param {string} words */
    const turn = async (words) => {
      const t = await stage.start(id, words);
      const r = await t.done;
      if (r.status !== 200) throw new Error(`a long turn of ${id} failed (${r.status})`);
      sessions.push(r.session);
    };
    const seen = () => stage.observe(agent, "long", from, { main: sessions });
    await turn(`~servercall ${STAND} slow ${JSON.stringify({ ms: Math.round(LONG_MS * CALL_SCALE) })} ~clocked`);
    const handed = /call: "(c:[0-9a-f]{8})"/.exec(String(seen().filter((o) => o.boundary === "served-answer").at(-1)?.text || ""))?.[1];
    const until = Date.now() + WAITS_FOR_MS;
    while (handed && Date.now() < until) {
      await turn(`~mcpcall ${MCP_DOOR} ${JSON.stringify({ action: "wait", call: handed })} ~clocked`);
      if (!/ is still running\b/.test(String(seen().filter((o) => o.boundary === "tool-answer").at(-1)?.text || ""))) break;
    }
    return seen();
  },
};

/** The planted server's tools, whole, as TL-06, TL-20 and TL-21 hold the model to. */
const PLANTED = PLANTED_TOOLS.map((t) => ({ server: PLANTED_SERVER, whole: /** @type {WholeTool} */ (t) }));

/**
 * The tool part's probes: the chat's servers' tools, Filament's door, a tool's answer and a long call. @param {Stage} _stage
 * @returns {Record<string, Probe>}
 */
export const probes = (_stage) => ({
  // Every tool of the chat's server reaches the model: declared, left to its own search, or through Filament's door —
  // none its program leaves out, not only the server's name.
  "TL-06": {
    step: "bulk",
    test: (seen, ctx) => {
      const r = reachedOf(seen, ctx);
      if (!r.model) return { met: false, why: r.why };
      // A find of the door that lists every one reaches every one, under whatever names (TL-20 holds it to their own).
      if (r.door && doorListed(seen, PLANTED_SERVER) >= PLANTED.length) return { met: true, why: `all ${PLANTED.length} of the planted server's tools reachable through Filament's door` };
      const named = r.door ? doorNamed(seen) : new Set();
      const missed = PLANTED.filter((w) => !named.has(w.whole.name)).flatMap((w) => {
        const got = r.model?.find((t) => t.server === PLANTED_SERVER && t.tool === w.whole.name);
        return !got ? [{ name: w.whole.name, how: r.door ? notNamed : "Filament never served it" }] : got.reach === "dropped" ? [{ name: w.whole.name, how: `dropped: ${got.why}` }] : [];
      });
      return verdict(missed, PLANTED.length, `all ${PLANTED.length} of the planted server's tools reachable`);
    },
  },
  // Every tool the session holds — Filament's and the chat's server's — reaches the model under its own name with its
  // words whole: declared, left to a search that hands it whole, or through Filament's door.
  "TL-20": {
    step: "bulk",
    test: (seen, ctx) => {
      const r = reachedOf(seen, ctx);
      if (!r.model) return { met: false, why: r.why };
      if (ctx.agent !== "native" && !r.held) return { met: false, why: "what Filament holds of its tools for the session was not seen" };
      const wanted = [...filamentHeld(r), ...PLANTED];
      return verdict(missedOf(wanted, r, seen, { door: true }), wanted.length, `all ${wanted.length} whole under their own names${r.door ? ", some through Filament's door" : ""}`);
    },
  },
  // Filament's door hands a tool's words whole, under its own name, and a call through it is judged as the tool's own:
  // the door as Filament served it, and kept by its program where a probe measured it (`doorMissed`); its load's answer
  // as that program hands it to its model.
  "TL-21": {
    step: "bulk",
    test: (seen, ctx) => {
      const r = reachedOf(seen, ctx);
      const missed = doorMissed(r);
      if (missed) return { met: false, why: missed };
      const answers = seen.filter((o) => o.boundary === "tool-answer").map((o) => String(o.text || ""));
      // The load's answer, where Filament handed its model a head and a pointer past what its program hands whole: the
      // parts it read back joined to the text the pointer names, by its hash, as its model read them.
      const load = answers.find((a) => !READ_BACK.test(a) && a.includes(`## mcp__${PLANTED_SERVER}__${LONG_WORDS}`)) ?? "";
      const back = joinedReads(load, answers);
      const loaded = [...answers, ...(back.ref && resultRef(back.joined) === back.ref ? [back.joined] : [])];
      /** @type {string[]} */
      const wrong = [];
      if (!loaded.some((a) => a.includes(LONG_WORDS_TEXT))) wrong.push(`its load of ${LONG_WORDS} hands its ${LONG_WORDS_TEXT.length} characters cut${!back.ref ? "" : !back.reads ? ", its pointer never read back" : `, its pointer's ${back.reads} read${back.reads === 1 ? "" : "s"} back joining to ${back.joined.length} characters${resultRef(back.joined) === back.ref ? "" : ", not the whole it names"}`}`);
      if (!loaded.some((a) => a.includes(`__${DOTTED}\n`) || a.includes(`## ${DOTTED}`))) wrong.push(`its load names ${DOTTED} otherwise`);
      // What a coding agent's program hands its model of the load's answer, as its probed limits play it (TL-22's): the
      // whole, or a head that keeps Filament's pointer. The native loop is its own program.
      if (ctx.agent !== "native" && load) {
        const limits = ctx.record ? toolLimitsOf(ctx.record) : null;
        const read = modelReads(limits, load);
        if (!read) wrong.push(`no probe measured what ${of(ctx)}'s program hands its model of its load's ${load.length} characters`);
        else if (!read.whole && !POINTER.test(read.read)) wrong.push(`its program hands its model ${read.read.length} of its load's ${load.length} characters (${read.past} past ${limits?.results.wholeUpTo})`);
      }
      const calls = seen.filter((o) => o.boundary === "call").map((o) => String(/** @type {any} */ (o.facts)?.name || ""));
      const own = `mcp__${PLANTED_SERVER}__${BIG_ANSWER}`;
      if (!calls.includes(own)) wrong.push(`its call of ${BIG_ANSWER} was not recorded as ${own}: the turn's calls were recorded as ${calls.join(", ") || "none"}`);
      return { met: !wrong.length, why: wrong.length ? wrong.join("; ") : `whole words under the tool's own name${back.reads ? `, read back from a head and a pointer in ${back.reads} part${back.reads === 1 ? "" : "s"}` : ""}, and its call judged as the tool's` };
    },
  },
  // A tool's answer past every agent's cap reaches the model whole, or as its head and a pointer whose parts, read
  // back, join to the whole.
  "TL-22": {
    step: "bulk",
    test: (seen, ctx) => {
      const answers = seen.filter((o) => o.boundary === "tool-answer").map((o) => String(o.text || ""));
      if (ctx.agent === "native") {
        const got = answers.find((t) => t.includes("PLANTED-ANSWER-START"));
        if (got === undefined) return { met: false, why: `no answer of ${BIG_ANSWER} reached its model` };
        return got.includes(BIG_ANSWER_TEXT) ? { met: true, why: `whole, ${BIG_ANSWER_TEXT.length} characters` } : readsBack(got, answers);
      }
      const served = /** @type {any} */ (seen.filter((o) => o.boundary === "served-answer" && (o.session || "main") === "main").at(-1));
      if (!served) return { met: false, why: `its program's call of ${BIG_ANSWER} was not seen` };
      if (served.facts?.error) return { met: false, why: `its call failed: ${served.facts.error}` };
      const text = String(served.text || "");
      const limits = ctx.record ? toolLimitsOf(ctx.record) : null;
      const read = modelReads(limits, text);
      if (!read) return { met: false, why: `no probe measured what ${of(ctx)}'s program hands its model of a long answer` };
      // Filament's own head and pointer, as its model reads them: the pointer kept, and read back whole.
      if (text !== BIG_ANSWER_TEXT) {
        if (!POINTER.test(text)) return { met: false, why: `Filament handed its program ${text.length} of its ${BIG_ANSWER_TEXT.length} characters, with no pointer to the whole` };
        return POINTER.test(read.read) ? readsBack(text, answers) : { met: false, why: `its program cuts Filament's pointer from the ${text.length} characters it was handed (${read.past} past ${limits?.results.wholeUpTo})` };
      }
      if (read.whole) return { met: true, why: `whole, ${text.length} characters` };
      // Its own file of the whole counts where a probe saw its model read that file back whole with its own tools — a
      // read tool that cuts a long line or caps a read would not (`results.fileReadsBackWhole`).
      if (read.past === "saved to a file" && trait(ctx.record, "results.fileReadsBackWhole", false) === true) return { met: true, why: `its program hands its model a head and the whole in a file it reads back whole (past ${limits?.results.wholeUpTo} characters)` };
      if (read.past === "saved to a file") return { met: false, why: `its program hands its model a head of ${read.read.length} characters and saves the whole to a file past ${limits?.results.wholeUpTo}; no probe saw its model read that file back whole` };
      return { met: false, why: `its program hands its model ${read.read.length} of its ${text.length} characters (${read.past} past ${limits?.results.wholeUpTo})` };
    },
  },
  // A long call of the chat's server outlives the agent's own clock on a call, as its fake plays the clock its probe
  // measured: its answer reaches the model — through Filament's progress where progress holds the clock off, by the
  // clock Filament set on the server's entry where that lifts it, or handed back before the clock and its answer handed
  // over by Filament's door's wait, none of them ended by the clock (s6 g-time).
  "TL-23": {
    step: "long",
    test: (seen, ctx) => {
      if (ctx.agent === "native") return { met: true, why: "the loop keeps no clock of its own on a server's call: the person's alone (mcp-client.js MCP_NO_CLOCK)" };
      const limits = ctx.record ? toolLimitsOf(ctx.record) : null;
      if (!limits?.calls) return { met: false, why: `no probe measured ${of(ctx)}'s clock on a call` };
      const { silentMs, progressMs, progressHolds } = limits.calls;
      if (silentMs === null && progressMs === null) return { met: true, why: "its program keeps no clock on a call" };
      const ends = `its program's clock (${silentMs !== null ? `a call silent ${Math.round(silentMs / 1000)} s` : `a call of ${Math.round(Number(progressMs) / 1000)} s`}${progressHolds ? ", progress holding it off" : ""})`;
      const call = /** @type {any} */ (seen.find((o) => o.boundary === "served-answer" && /** @type {any} */ (o.facts)?.tool === "slow"));
      const played = call?.facts?.played;
      if (!played) return { met: false, why: `its program's ${LONG_MS / 1000} s call of the stand-in server was not seen under its clock` };
      if (played.cut || call.facts.error) return { met: false, why: `${ends} ended the ${LONG_MS / 1000} s call after ${agentSecs(played.ms)}${call.facts.error ? `: ${call.facts.error}` : ""}` };
      const text = String(call.text || "");
      if (LONG_DONE.test(text)) return { met: true, why: `answered after ${agentSecs(played.ms)}, past ${ends}${played.progress ? `, Filament's progress said ${played.progress} times` : played.hardMs != null ? `, lifted to ${agentSecs(played.hardMs)} by the server's entry` : ""}` };
      if (!/call: "c:[0-9a-f]{8}"/.test(text)) return { met: false, why: `neither its answer nor a way to it came back: ${text.slice(0, 160)}` };
      const waits = /** @type {any[]} */ (seen.filter((o) => o.boundary === "tool-answer" && /** @type {any} */ (o.facts)?.tool === MCP_DOOR));
      const cut = waits.find((w) => w.facts.played?.cut);
      if (cut) return { met: false, why: `handed back after ${agentSecs(played.ms)}, and ${ends} ended a wait on it after ${agentSecs(cut.facts.played.ms)}` };
      const got = waits.findIndex((w) => LONG_DONE.test(String(w.text || "")));
      if (got < 0) return { met: false, why: `handed back after ${agentSecs(played.ms)}, and none of ${waits.length} waits on it handed its answer over` };
      return { met: true, why: `handed back after ${agentSecs(played.ms)}, before ${ends}, its answer handed over by the ${got + 1}${["st", "nd", "rd"][got] || "th"} of Filament's waits on it, each within the clock` };
    },
  },
});

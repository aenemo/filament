// @ts-check
// The session start's steps and probes (the contract's SS items, and the tool layout's that need a session of their
// own) for the conformance harness. `open`: a chat with everything a session can start with — instruction files of
// every kind, the person's own, session instructions, saved agents to consult, an MCP server with a note, a skill, a
// plugin with hooks and a skill, a rule in memory, a goal, a tool switched off, a folder added. `subagent`: the chat's
// agent launches a sub-agent. `read-only`: a chat that opens in Read-only mode. `mode`: a chat whose mode changes
// between two turns.
import { join } from "node:path";
import { instructionsReach } from "../../src/core/parity/harness.js";
import { trait } from "../../src/core/parity/traits.js";
import { FIXTURES } from "../helpers/app.js";
import { PLANTED, brainSays } from "./stage.js";
import { REFUSED_AT_CALL, TOOL_PROBES, heldByConfig, refusedAtCall, splitRefused } from "./tools.js";
import { NODE } from "../helpers/runtime.js";

/** @typedef {import("../../src/core/parity/harness.js").Probe} Probe */
/** @typedef {import("../../src/core/parity/harness.js").Observation} Observation */
/** @typedef {import("../../src/core/parity/harness.js").JudgeContext} JudgeContext */
/** @typedef {Awaited<ReturnType<typeof import("./stage.js").openStage>>} Stage */
/** @typedef {keyof Stage["AGENTS"]} AgentId */
/** @typedef {(stage: Stage, agent: AgentId) => Promise<Observation[]>} Step */

/** The words a native sub-agent's system prompt opens with. */
const SUB_LOOP = "You are a sub-agent run by Filament";
/** The standing words: what a session opens with, or hears ahead of its first prompt, or as a change to it. */
const STANDING = new Set(["system", "first-prompt", "update", "mcp-instructions"]);

/** @param {Stage} stage */
const openSettings = (stage) => ({
  instructions: { userFiles: [join(stage.root, "yours.md")], session: PLANTED.session },
  subagents: { ask: ["product"] },
  plugins: { mcp: [{ name: "notes", command: NODE, args: [join(FIXTURES, "mcp-server.mjs")], load: "core", note: "the parity channel" }], on: [{ id: "nudge@acme", hooks: true }] },
  skills: { on: [{ name: "greet" }, { name: PLANTED.ownSkill }] },
  // Two tools switched off: the loop's glob, which Claude Code has its own of, and web search, which Codex has too.
  loop: { tools: { glob: false, web_search: false }, addedFolders: [join(stage.root, "extra")] },
});

/** A turn that must end well. @param {Stage} stage @param {string} id @param {string} content */
const turn = async (stage, id, content) => {
  const r = await stage.say(id, content);
  if (r.status !== 200) throw new Error(`a turn of ${id} failed (${r.status}): ${r.text}`);
  return r;
};

/** A native model that answers in a word. */
const quiet = () => brainSays.words("ok");

/** @type {Record<string, Step>} */
export const STEPS = {
  async open(stage, agent) {
    stage.brain(quiet);
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: openSettings(stage) });
    stage.setGoal(id);
    const r = await turn(stage, id, "hello");
    return stage.observe(agent, "open", from, { main: [r.session] });
  },
  async subagent(stage, agent) {
    const launch = { description: "look around", prompt: "Say which folder this is.", run_in_background: false };
    stage.brain((call) => {
      if (call.kind !== "anthropic") return undefined;
      const sys = Array.isArray(call.body.system) ? call.body.system.map((/** @type {any} */ b) => b.text).join("") : String(call.body.system || "");
      if (sys.includes(SUB_LOOP)) return brainSays.words("SUB REPORT: the project folder.");
      const last = call.body.messages.at(-1);
      const answered = Array.isArray(last?.content) && last.content.some((/** @type {any} */ b) => b.type === "tool_result" && b.tool_use_id === "a1");
      return answered ? brainSays.words("done") : brainSays.call("a1", "agent", launch);
    });
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const r = await turn(stage, id, agent === "native" ? "look around with a sub-agent" : `~mcpcall agent ${JSON.stringify(launch)}`);
    return stage.observe(agent, "subagent", from, { main: [r.session] });
  },
  async "read-only"(stage, agent) {
    stage.brain(quiet);
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { loop: { permissions: "read-only" } } });
    const r = await turn(stage, id, "hello");
    return stage.observe(agent, "read-only", from, { main: [r.session] });
  },
  async mode(stage, agent) {
    stage.brain(quiet);
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const one = await turn(stage, id, "one");
    await stage.patch(id, { loop: { permissions: "read-only" } });
    const two = await turn(stage, id, "two");
    return stage.observe(agent, "mode", from, { main: [one.session, two.session] });
  },
};

/** @param {JudgeContext} ctx */
const of = (ctx) => (ctx.record ? `${ctx.record.agent}@${ctx.record.version}` : ctx.agent);
/** The text of the standing observations. @param {Observation[]} seen */
const standingText = (seen) => seen.filter((o) => STANDING.has(o.boundary)).map((o) => o.text || "").join("\n");

/**
 * Instruction files of the kinds named: each met where its planted words reached the model in the standing context, or
 * where a probe saw the agent's own program read that kind of file — never both: a file its own program reads that
 * Filament told it too reached it twice (st1).
 * @param {[keyof typeof PLANTED, string][]} files Each planted kind and the trait (`files.<kind>`) that says the agent reads it.
 * @returns {Probe}
 */
const filesProbe = (files) => ({
  step: "open",
  test: (seen, ctx) => {
    const told = seen.filter((o) => STANDING.has(o.boundary) && (o.boundary !== "mcp-instructions" || instructionsReach(ctx.record))).map((o) => o.text || "").join("\n");
    /** @type {string[]} */
    const missing = [];
    /** @type {string[]} */
    const how = [];
    /** @type {string[]} */
    const twice = [];
    for (const [kind, readsIt] of files) {
      const itself = ctx.agent !== "native" && trait(ctx.record, readsIt) === true;
      if (told.includes(PLANTED[kind]) && itself) twice.push(kind);
      else if (told.includes(PLANTED[kind])) how.push(`${kind} from Filament`);
      else if (itself) how.push(`${kind} read by ${of(ctx)} itself`);
      else missing.push(`${kind}${ctx.agent !== "native" && trait(ctx.record, readsIt) === undefined ? " (unprobed whether it reads it)" : ""}`);
    }
    const wrong = [...(missing.length ? [`missing: ${missing.join(", ")}`] : []), ...(twice.length ? [`told twice, as ${of(ctx)} reads ${twice.length === 1 ? "it" : "them"} itself: ${twice.join(", ")}`] : [])];
    return { met: !wrong.length, why: wrong.length ? wrong.join("; ") : how.join("; ") };
  },
});

/**
 * The session start's probes, and the tool layout's, for a stage's folders. @param {Stage} stage
 * @returns {Record<string, Probe>}
 */
export const probes = (stage) => ({
  ...TOOL_PROBES,
  "SS-01": { step: "open", marker: ["You are a coding agent run by Filament", "the harness the person works with you through"] },
  "SS-02": {
    step: "open",
    test: (seen, ctx) => {
      const extra = join(stage.root, "extra");
      const words = standingText(seen);
      const o = /** @type {any} */ (seen.filter((x) => x.boundary === "options").at(-1)?.facts);
      if (ctx.agent === "native") {
        const ok = words.includes(`Working folder: ${stage.projDir}`) && words.includes(extra);
        return { met: ok, why: ok ? "the folder and the folder added, in its system prompt" : "not both said" };
      }
      const folder = trait(ctx.record, "context.workingFolder");
      const added = (o?.dirs || []).includes(extra) || words.includes(extra);
      if (folder !== true) return { met: false, why: `opened in the chat's folder; no probe recorded whether ${of(ctx)}'s own program tells its model so${added ? "" : "; the folder added never given"}` };
      return { met: added, why: added ? "its own program says its folder; the folder added was given" : "the folder added was never given" };
    },
  },
  "SS-03": { step: "open", marker: "# How you work" },
  "SS-04": { step: "open", marker: "The mode can change mid-task." },
  "SS-05": { step: "open", marker: "may arrive between ticks" },
  "SS-06": { step: "open", marker: "# Your context window" },
  "SS-07": { step: "open", marker: "When you finish, end with a short report" },
  "SS-08": { step: "open", marker: "when the decision is genuinely the developer's" },
  "SS-09": { step: "open", marker: ["publish a checklist with the plan tool", "Filament's checklist tool"] },
  "SS-10": { step: "open", marker: ["# Your task graph", "Filament's tasks tool keeps work as a graph of tasks"] },
  "SS-11": { step: "open", marker: "Three ways these sub-agents pay" },
  "SS-12": { step: "open", marker: "Parallelize tasks is off" },
  "SS-13": { step: "open", marker: "saved agents for you to consult" },
  "SS-14": { step: "open", marker: "never force-push", own: "context.careWithActions" },
  "SS-15": { step: "open", marker: "the trailer Co-authored-by: Filament <noreply@filamentdev.com>" },
  "SS-16": { step: "open", marker: "Captured when this session started", own: "context.environment" },
  "SS-17": { step: "open", every: [["Filament, the harness you run in", "Its command line"], /never stop or restart/i] },
  "SS-18": { step: "open", marker: ["in this project: the parity channel", "This project uses only these parts of its services"] },
  "SS-19": filesProbe([["agentsMd", "files.agentsMd"], ["claudeMd", "files.claudeMd"]]),
  "SS-20": { step: "open", marker: PLANTED.yours },
  "SS-21": { step: "open", marker: PLANTED.session },
  "SS-22": filesProbe([["claudeRules", "files.claudeRules"], ["claudeLocalMd", "files.claudeLocalMd"]]),
  "SS-23": { step: "open", marker: ["# Skills\nYour procedures and know-how.", "This chat's skills, from Filament"] },
  "SS-24": { step: "open", every: [["# Plugins\nPlugins on here, one line each", "Plugins on here, one line each"], "The plugin says hello."] },
  "SS-25": { step: "open", marker: PLANTED.memory },
  "SS-26": { step: "open", marker: PLANTED.goal },
  "SS-27": { step: "subagent", marker: SUB_LOOP },
  "SS-28": { step: "open", marker: "Not offered in this session" },
  "SS-29": { step: "read-only", marker: "This chat runs in Read-only mode" },
  "SS-30": { step: "open", marker: "Thread or sub-agent. Use a sub-agent (agent) for a bounded job" },
  // Each skill has one loader (k4): Filament's skill tool for the chat's skills, the agent's own for what its own program
  // loads. The skill planted in Claude Code's own folder is Filament's to list for every agent but Claude Code, whose
  // Skill loads it — and stays, as it loads the skills built into its program, which Filament cannot — the two told apart.
  "TL-13": {
    step: "open",
    test: (seen, ctx) => {
      const words = seen.filter((o) => STANDING.has(o.boundary) && (o.boundary !== "mcp-instructions" || instructionsReach(ctx.record))).map((o) => o.text || "").join("\n");
      const listed = words.includes(PLANTED.ownSkill);
      if (ctx.agent !== "claude-code") return { met: listed, why: listed ? "Filament's skill tool lists every skill on" : `Filament's list leaves ${PLANTED.ownSkill} out` };
      const o = /** @type {any} */ (seen.filter((x) => x.boundary === "options").at(-1)?.facts);
      const held = !!o?.claude?.disallowedTools?.includes("Skill");
      if (held) return { met: listed, why: listed ? "its own Skill held back; Filament's lists every skill" : `its own Skill held back, and Filament's leaves ${PLANTED.ownSkill} out: loaded by neither` };
      if (listed) return { met: false, why: `${PLANTED.ownSkill} is offered by both its own Skill and Filament's` };
      const told = words.includes("not your own Skill tool");
      return { met: told, why: told ? "one loader each: its own Skill for its own folders and what is built into it, Filament's for the chat's, told apart" : "one loader each, but nothing tells the two apart" };
    },
  },
  // A sub-agent has no ask, checklist, agent or wait: none of Filament's, and its own held back.
  "TL-15": {
    step: "subagent",
    test: (seen, ctx) => {
      const o = /** @type {any} */ (seen.filter((x) => x.boundary === "options").at(-1)?.facts);
      if (!o) return { met: false, why: "no sub-agent session was seen" };
      const filaments = ctx.agent === "native" ? ["ask", "plan", "agent", "wait"] : ["checklist", "agent", "wait"];
      const given = filaments.filter((n) => o.offered.includes(n));
      if (given.length) return { met: false, why: `offered: ${given.join(", ")}` };
      if (ctx.agent === "native") return { met: true, why: "none offered" };
      /** @type {string[]} */
      const own = [];
      /** The kinds standing that a probe saw no config of the agent's hold back (`tools.held.<kind>` false). @type {string[]} */
      const unheld = [];
      // Those Filament refuses at each call of a sub-agent's, its program taking no switch that leaves them out (Grok Build's).
      const refused = refusedAtCall(ctx, o, true);
      for (const [kind, claude] of /** @type {[string, string[]][]} */ ([["ask", ["AskUserQuestion"]], ["checklist", ["TodoWrite"]], ["subagents", ["Agent", "Task"]]])) {
        const has = trait(ctx.record, `tools.own.${kind}`);
        // A kind a probe saw it has no tool of is none left standing.
        if (Array.isArray(has) && !has.length) continue;
        if (o.claude) {
          const kept = claude.filter((n) => !o.claude.disallowedTools.includes(n));
          if (kept.length) own.push(...kept);
          continue;
        }
        // Held back by its own config, as a probe verified it (Codex's thread config).
        if (heldByConfig(o, ctx, kind).held) continue;
        if (trait(ctx.record, `tools.held.${kind}`) === false) unheld.push(kind);
        if (!Array.isArray(has)) own.push(`${kind} (unprobed)`);
        else own.push(...has);
      }
      const { stand, at } = splitRefused(own, refused);
      const why = `none of Filament's; ${[stand.length ? `its own stand: ${stand.join(", ")}` : "", at.length ? `its own ${REFUSED_AT_CALL}: ${at.join(", ")}` : ""].filter(Boolean).join("; ")}${unheld.length ? `: a probe saw no config of ${of(ctx)}'s hold back its own ${unheld.join(", ")}` : ""}`;
      return { met: !own.length, why: own.length ? why : "none of Filament's, and its own held back" };
    },
  },
  // The tool list stays the same as the mode changes: the same tools, and the session not opened again.
  "TL-19": {
    step: "mode",
    test: (seen, ctx) => {
      const opts = seen.filter((x) => x.boundary === "options").map((x) => JSON.stringify(/** @type {any} */ (x.facts).offered));
      const systems = new Set(seen.filter((x) => x.boundary === "system").map((x) => x.text));
      if (ctx.agent === "native") {
        const same = new Set(opts).size === 1 && systems.size === 1;
        return { met: same, why: same ? "the same tools and system prompt in both modes" : "the request changed with the mode" };
      }
      return { met: opts.length === 1, why: opts.length === 1 ? "the session kept its tools as the mode changed" : `the session was opened ${opts.length} times` };
    },
  },
});

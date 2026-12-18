// @ts-check
// The first request of a session not born yet, weighed part by part (HarnessV3-NewTask NT-D5/D6/D8): the New Task
// board's figures. Each part comes from the function the turn itself uses — the engine rule the parse stage asks
// (`harnessRunsLoop`), the loop's system prompt (`loopSystem`), its tool set (`loopToolArgs`), memory's and recall's
// tool definitions, the window and the compaction line every request of the session is measured by. What only the
// first turn can know is said, not guessed: memory's briefing and recall are built from the first message (their
// ceilings, `upTo`), and an MCP server's tools are counted once it connects (the servers are named). Nothing here
// calls a model or writes anything (NT-D11): it reads the instruction files, the skill folders and memory's counts.
import { estimateTokens } from "../../core/tokens.js";
import { parseModelSuffix } from "../../core/shaping.js";
import { modelCapsFor } from "../../core/model-caps.js";
import { sessionWindowFor } from "../../core/model-families.js";
import { findRoute, findUpstream } from "../../core/routing.js";
import { agentLaunchEnv, agentOwnAsk, agentOwnContext, agentOwnInstructions, agentOwnWakes, nativeCapable } from "../../core/catalogues.js";
import { agentEnv } from "../../adapters/agents/agent-process.js";
import { BRIEFING_TOKENS, isAgentUpstream } from "../../core/schema.js";
import { harnessRunsLoop } from "../engine.js";
import { loopSystem } from "../agent/system.js";
import { coderEnvironmentText, environmentSummary } from "../agent/environment.js";
import { instructionsBlock, ownReads } from "../agent/instructions.js";
import { careBlock, environmentBlock, instructionsBlocks, workBlock } from "../agent-context.js";
import { addedFoldersOf, loopConfig, disabledTools, parseAgentModel } from "../agent/turn.js";
import { launchesNow, loopToolArgs } from "../agent/tools.js";
import { THREAD } from "../agent/thread-tool.js";
import { SPACE } from "../agent/space.js";
import { SKILL_TOOL, SKILL_TOOL_NAME, calledNotes, loadSkills, triggeredSkills } from "../agent/skills.js";
import { browserOffered } from "../agent/browser-tool.js";
import { spaceable } from "../../core/space.js";
import { memoryToolDefs, recallToolDef } from "../memory-tools.js";
import { usableWindow } from "./compaction.js";
import { mcpServerProblem } from "../../services/session-settings.js";

/**
 * The loop's switches that reach a coding agent (acp-turn.js `toolsAt`; the owner's look of 10-24): Filament's browser,
 * pictures, artifacts, Space, flows, threads, its come-back and its ask for a secret ride its MCP server on the
 * chat's own switches (agent-tools.js `comesBack`, x50; `asksSecrets`). The rest of the loop's tools are the agent's own
 * to do — files, commands, the web's fetch and search, questions, plans.
 */
export const AGENT_REACHES = Object.freeze(["browser", "show_visual", "artifact", SPACE, "flow", "thread", "come_back", "secret"]);

/**
 * Which engine the session's turns will reach (NT-D8): a coding agent's own route, the agent loop (the harness runs a
 * plain route on it — the parse stage's rule), or the plain model where the loop does not run it (its route's own
 * upstream is switched off: the loop itself is always on, the owner's of 11-09). `none` says why nothing would answer.
 * @param {any} cfg @param {string} name
 * @returns {{ kind: "loop" | "model" | "agent" | "none", model: string | null, why?: string }}
 */
export function draftEngine(cfg, name) {
  const n = String(name || "").trim();
  if (!n) return { kind: "none", model: null, why: "no model chosen yet" };
  const base = parseModelSuffix(n, cfg.rules).base;
  const agentName = parseAgentModel(n)?.model;
  if (agentName) return { kind: "loop", model: agentName };
  const route = findRoute(cfg, base) || findRoute(cfg, n);
  if (!route) return { kind: "none", model: n, why: `no route matches "${n}" — add one on the Routes page` };
  if (isAgentUpstream(findUpstream(cfg, route.upstream))) return { kind: "agent", model: n };
  return harnessRunsLoop(cfg, n, base) ? { kind: "loop", model: n } : { kind: "model", model: n };
}

/**
 * Whether a coding agent's turns work with Filament's hands — its Read, Write, Edit, Bash, Glob and Grep in place of
 * the agent's own: its upstream's client bridge is native, and the agent can switch its own off (toolset.js).
 * @param {any} cfg @param {string | null | undefined} name
 */
function nativeHands(cfg, name) {
  const up = upstreamOf(cfg, name);
  return !!up && up.acp?.clientBridge === "native" && nativeCapable(up.acp, up);
}

/** The upstream a model name's route reaches, or null. @param {any} cfg @param {string | null | undefined} name */
function upstreamOf(cfg, name) {
  const n = String(name || "").trim();
  const route = n ? findRoute(cfg, parseModelSuffix(n, cfg.rules).base) || findRoute(cfg, n) : null;
  return route ? findUpstream(cfg, route.upstream) : null;
}

/**
 * The anatomy of the first request, and the choices the board draws (NT-D5, NT-D9).
 * `environment` is the folder's capture (HarnessV3-SystemPrompt): the loop names it, the model and the window in its
 * prompt, so the prompt part weighs the section the first turn sends.
 * `asks`: the saved agents the draft's agent may ask (its `subagents.ask`, HarnessV4_Tasks E15 step 3), which its
 * prompt lists (tools.js `launchesNow`) and speaks of; `paired`, the machines kept for its agents, where the caller
 * knows them.
 * `mcpTested`: an MCP server's last test in Settings › MCP servers, by its spec, or null. The space tool rides where
 * the draft belongs to a project, as the turn offers it (team_v2_plan TV2-D7; app/agent/space.js).
 * @param {{ cfg: any, eff: any, cwd: string, projectId: string, text?: string, memory?: any, modelProblem?: ((name: string) => string | null) | null,
 *   environment?: import("../agent/environment.js").EnvironmentFacts | null,
 *   asks?: readonly import("../agent/tools.js").Askable[], places?: readonly import("../agent/tools.js").Askable[], paired?: readonly string[] | null,
 *   mcpTested?: ((spec: any) => { ok: boolean, words: string } | null) | null,
 *   spaceMade?: ((project: string) => boolean) | null, excluded?: string | null, outside?: boolean, metaParallel?: boolean,
 *   agentProfile?: ((upstreamId: string) => any) | null }} a
 *   `spaceMade`: whether a project has a Space (10-29: one the person made) — the space tool rides only there; none
 *   given, every project's chat has it. `excluded`: why Memory settings leave the chat out (memory/brain.js
 *   `capturedOut`), or null — none of memory's parts ride its first request there — no briefing, no recall, no memory
 *   tools (D4 of 11-01) — while the recall tool does, which reads the chat's own record; the answer's `memory.out`
 *   says why. `outside`: a chat outside a project, in Everything's folder (app/everything.js) — its memory counts
 *   what holds everywhere too (`memory.knows.everywhere`), what it draws on beside Everything's own.
 *   `agentProfile`: what a coding agent's program declared at its last start (acp/profile.js `readProfile`), whose
 *   tool names the work block's own question tool takes, as acp-turn.js gives it
 */
export function startAnatomy({ cfg, eff, cwd, projectId, text = "", memory = null, modelProblem = null, environment = null, asks = [], places = [], paired = null, mcpTested = null, spaceMade = null, excluded = null, outside = false, metaParallel = false, agentProfile = null }) {
  const name = String(eff?.model?.name || "").trim();
  const engine = draftEngine(cfg, name);
  const w = engine.model ? sessionWindowFor(cfg, engine.model, eff?.model?.window) : { tokens: 0, source: null };
  const windowTokens = Number(w.tokens) || 0;
  const comp = eff?.context?.compaction || {};
  const loop = engine.kind === "loop";
  // A $<name> in the draft names a skill its agent loads with the skill tool as it needs it (agent/turn.js); a plugin's
  // command it names rides its message whole, as the turn sends it.
  const skillsBase = loop ? loadSkills(eff) : null;
  const commands = skillsBase ? calledNotes(skillsBase, String(text || "")).filter((c) => c.skill.kind === "command") : [];
  const message = estimateTokens([String(text || ""), ...commands.map((c) => c.text)].join("\n\n"));

  // --- the loop's furniture: its prompt, the instructions and skills, its tools (only the loop sends them) ---
  const al = loopConfig(cfg.agentLoop || {}, eff?.loop || null);
  const off = disabledTools(al.tools);
  // What the turn leaves out besides the person's switches: the space tool, where the draft's project has no Space.
  const space = spaceable(projectId) && (!spaceMade || spaceMade(projectId));
  const sendOff = [...off, ...(space ? [] : [SPACE])];
  // The reader model behind delegate_read: offered under the loop's own rule — switched off, the loop itself, or a
  // model the loop would refuse leaves the tool out.
  let readerModel = String(al.readerModel || "").trim();
  if (readerModel && (off.includes("delegate_read") || parseAgentModel(readerModel) || modelProblem?.(readerModel))) readerModel = "";
  const webDoc = eff?.plugins?.web || null;
  const web = webDoc ? { fetch: webDoc.fetch === true, search: webDoc.search === true } : null;
  // The agent's browser, on the session's switch (HarnessV4_Browser_Plan BR-D5): its tool and its prompt's line.
  const browser = browserOffered(eff, off);
  const wordsOnly = loop && !!engine.model && modelCapsFor(cfg, engine.model)?.tools?.available === false;
  // Its tools take machine as the turn's do, a fact of the chat and not of what is paired (a18b); who its agent tool
  // launches is its prompt's, as the turn says it: none paired where the caller names none (`paired`).
  const machines = !wordsOnly && (!off.includes("agent") || !off.includes("bash_background") || !off.includes(THREAD));
  const launches = off.includes("agent") ? "" : launchesNow({ asks, places, machines: machines ? paired ?? [] : null }, "your tools");
  const sys = loop ? loopSystem({ cfg, noTools: wordsOnly, doc: eff, root: cwd, readerModel, off: sendOff, web, mcp: [], environment, model: engine.model || "", window: windowTokens, graph: true, asks: asks.length > 0 && !off.includes("agent"), launches, added: addedFoldersOf(cfg, eff?.loop?.addedFolders).folders, browser, skillSet: skillsBase, metaParallel }) : null;
  // The skill tool rides where the Library or the plugins on hold a skill, after the loop's own and its MCP tools, as
  // the turn sends it (B4; prompt version 54).
  const own = loop && !wordsOnly
    ? [
        // A chat's own agent may come back to it later (agent/come-back.js).
        ...loopToolArgs({ delegateRead: !!readerModel, disabled: sendOff, web, graph: true, browser, comeBack: true, machines }),
        ...(sys && sys.skillSet.skills.length + (sys.skillSet.library?.length ?? 0) > 0 && !sendOff.includes(SKILL_TOOL_NAME) ? [SKILL_TOOL] : []),
      ]
    : [];
  // The system prompt split three ways that add up to what the loop sends: the instruction block without the skills
  // (the files and the session's text), the skills it carries (the catalogue and the plugins on), and the
  // rest — the loop's own prompt, its Environment section included.
  const systemTokens = sys ? estimateTokens(sys.text) : 0;
  const blockTokens = sys?.instr ? estimateTokens(sys.instr.text) : 0;
  const plainTokens = sys ? estimateTokens(instructionsBlock(eff, cwd).text) : 0;
  const servers = (Array.isArray(eff?.plugins?.mcp) ? eff.plugins.mcp : []).filter((m) => m && !mcpServerProblem(m));
  const mcp = servers.map((m) => String(m.name || "server"));
  // Each server's last test, for the Tools card's dot (HarnessV4_Settings_Plan HC-26): null where none ran.
  const mcpTests = Object.fromEntries(servers.map((m) => {
    const t = mcpTested?.(m) || null;
    return [String(m.name), t ? { ok: !!t.ok, words: String(t.words || "") } : null];
  }));
  // A plugin's servers, by the plugin each came with (HarnessV4_SpacesPlugins_Plan B5): its chip says so.
  const mcpFrom = Object.fromEntries(servers.filter((m) => typeof m.plugin === "string").map((m) => [String(m.name), String(m.plugin)]));

  // --- memory: what rides on the first request, and its ceilings ---
  const memCfg = cfg.memory || {};
  const auto = { briefingTokens: BRIEFING_TOKENS, turnTokens: 300, tools: true, ...(memCfg.autopilot || {}) };
  const memGlobal = memCfg.enabled === true;
  // Memory's autopilot recalls and offers tools; off (Memory settings), the turns are recorded and nothing is added.
  const autopilot = memGlobal && auto.enabled !== false;
  const memOn = memGlobal && eff?.memory?.enabled !== false;
  const memReady = !!memory?.archive;
  // A chat Memory settings leave out (`excluded`) has none of memory's parts, as its turns carry none (D4 of 11-01) —
  // the recall tool aside, which reads the chat's own record, kept there too.
  const memIn = memReady && !excluded;
  // A coding agent gets memory's briefing and recall through its own channels, and memory's tools over
  // Filament's MCP server (HarnessV3-ACP AC4-1, AC4-2) — never the recall tool, which reads what only the loop leaves.
  const agent = engine.kind === "agent";
  // The skills on here, as the loop's prompt read them, else read for the board.
  const skillSet = sys?.skillSet || loadSkills(eff);
  // What Filament hands it beside its own tools, as its turn decides (acp-turn.js `toolsAt`): each on the chat's own
  // switch, the Space where the chat has a project. `hands`: whose files and commands it works with.
  const switchedOff = (/** @type {string} */ n) => eff?.loop?.tools?.[n] === false;
  const agentAdds = agent
    ? AGENT_REACHES.filter((n) => (n === "browser" ? browserOffered(eff, switchedOff(n) ? [n] : []) : !switchedOff(n) && (n !== SPACE || space)))
    : [];
  const adds = memIn && autopilot && memOn;
  const memTools = !wordsOnly && adds && eff?.memory?.tools !== false && auto.tools !== false ? memoryToolDefs("anthropic") : [];
  const recall = !wordsOnly && memReady && !agent ? [recallToolDef("anthropic")] : [];
  const briefingUpTo = adds && eff?.memory?.briefing !== false ? Math.max(300, Number(auto.briefingTokens) || BRIEFING_TOKENS) : 0;
  const turnTokens = Number(eff?.memory?.turnTokens ?? auto.turnTokens ?? 300) || 0;
  // The first turn's per-turn recall, the brain's rule (`turnBudget`): memory's turn budget where the briefing recalls on
  // the same words, half again where the session turns the briefing off.
  const recallUpTo = adds && eff?.memory?.turnBlock !== false ? Math.round(turnTokens * (briefingUpTo ? 1 : 1.5)) : 0;
  let knows = null;
  try {
    const row = memReady ? memory.archive.projects().find((/** @type {any} */ p) => p.id === projectId) : null;
    knows = { memories: Number(row?.items) || 0, dossier: Number(row?.dossier) || null };
  } catch {
    knows = null;
  }
  // Outside a project, the memories that hold everywhere, as Library › Memory › Everywhere counts them: the briefing
  // names the user's word among them, and recall reaches them as it reaches every project's.
  if (knows && outside) {
    try {
      knows = { ...knows, everywhere: Number(memory.claimScopes?.()?.find((/** @type {any} */ s) => s.project === null)?.claims) || 0 };
    } catch {}
  }

  // A coding agent's: the chat's files its own program does not read, and the session's text, in its standing context
  // (acp-turn.js); those it reads itself are named. Another machine's agents' chat never starts here. With the files off
  // (`instructions.load`), Filament tells none, and those it still reads are the ones its program has no way to skip.
  const agentUp = agent ? upstreamOf(cfg, engine.model) : null;
  const filesOff = eff?.instructions?.load === false;
  const agentInstr = agent && cwd ? instructionsBlock(eff, cwd, { own: ownReads(agentOwnInstructions(agentUp, agentEnv(agentLaunchEnv(agentUp), agentUp?.acp?.envRemove).env), { off: filesOff }) }) : null;
  const shownInstr = sys?.instr || agentInstr;
  // A coding agent's prompt is its own program's: what Filament adds to it is the loop's working rules, in the main
  // agent's words, and what its own program leaves out — care with actions, the environment as captured (catalogues.js
  // `agentOwnContext`, s4-standing), as acp-turn.js gives them.
  const seat = "main";
  const ownSays = agent ? agentOwnContext(agentUp) : null;
  const workTokens =
    agent && ownSays
      ? estimateTokens(
          [workBlock(seat, agentOwnAsk(agentUp, agentUp?.id ? (agentProfile?.(String(agentUp.id)) ?? null) : null), agentOwnWakes(agentUp)).text, ...(ownSays.care ? [] : [careBlock(seat).text]), ...(!ownSays.environment && environment ? [environmentBlock(coderEnvironmentText(environment)).text] : [])].join("\n\n"),
        )
      : 0;
  const tools = [...own, ...memTools, ...recall];
  const toolTokens = tools.length ? estimateTokens(JSON.stringify(tools)) : 0;
  const parts = [
    { id: "prompt", tokens: Math.max(0, systemTokens - blockTokens) + workTokens },
    { id: "instructions", tokens: agentInstr ? estimateTokens(instructionsBlocks(agentInstr).map((b) => b.text).join("\n\n")) : Math.min(plainTokens, blockTokens) },
    { id: "skills", tokens: Math.max(0, blockTokens - plainTokens) },
    { id: "tools", tokens: toolTokens },
    { id: "memory", tokens: briefingUpTo + recallUpTo, upTo: true },
    { id: "message", tokens: message },
  ];
  return {
    engine,
    window: { tokens: windowTokens || null, source: windowTokens ? w.source || null : null },
    line: { percent: Number(comp.thresholdPercent) || 85, tokens: windowTokens ? usableWindow(windowTokens, comp) : null },
    parts,
    // What the loop itself measures as its fixed part (its window event's `fixed`): the system prompt and its own
    // tools — the figure a test holds the board to on a real first turn.
    loopFixed: sys ? systemTokens + toolTokens : 0,
    // What the prompt's Environment tells the agent, in the board's few words (null when the loop sends none).
    environment: sys?.environment ? environmentSummary(environment) : null,
    // `theirs`: a coding agent's, the files its own program reads; `off`: the chat's instruction files are off.
    instructions: shownInstr
      ? { files: shownInstr.files.map((f) => ({ file: f.file, chars: f.chars, truncated: !!f.truncated, ...(f.from ? { from: f.from } : {}) })), missing: shownInstr.missing, sessionChars: shownInstr.sessionChars || 0, ...(agentInstr ? { theirs: agentInstr.theirs } : {}), off: filesOff }
      : { files: [], missing: [], sessionChars: 0, off: filesOff },
    // The skills on here: the loop's prompt lists them, a coding agent's skill tool offers them; plain chat takes none,
    // and its card still names those on here, greyed, so none reads as none on.
    skills: {
      on: (Array.isArray(eff?.skills?.on) ? eff.skills.on : []).filter((/** @type {any} */ s) => s?.enabled !== false).map((/** @type {any} */ s) => String(s?.name)),
      // A plugin's skill says its plugin: on where the plugin is, it has no switch of its own here.
      list: skillSet.skills.map((k) => ({ name: k.name, description: k.description, ...(k.plugin ? { plugin: k.plugin } : {}) })),
      // Those on here the draft names as $<name>: its agent loads each as it needs it (agent/turn.js).
      triggered: triggeredSkills(skillSet.skills, String(text || "")).map((k) => k.name),
      problems: skillSet.problems,
    },
    tools: {
      offered: own.map((t) => String(t.name)),
      off,
      ...(agent ? { adds: agentAdds, hands: nativeHands(cfg, engine.model) ? "native" : "own" } : {}),
      memory: memTools.length,
      recall: recall.length > 0,
      mcp,
      mcpTests,
      mcpFrom,
    },
    // `out`: why Memory settings leave the chat out, in their words, or null.
    memory: { global: memGlobal, autopilot, on: memOn, ready: memReady, briefing: briefingUpTo, recall: recallUpTo, tools: memTools.length > 0, knows, out: excluded || null },
  };
}

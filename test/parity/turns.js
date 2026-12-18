// @ts-check
// A turn's start and end, and the task graph's answers (the contract's TS, TE and GR items), for the conformance
// harness: each step brings an item about on a chat of its own, through Filament's own way to it — the person's
// settings, their message and its body's options, another chat's letter, a fold, a move, a switch of model, the agent's
// own calls of Filament's tools —, and its probe finds what reached the agent. A coding agent makes one call of
// Filament's a turn (its fake's `~mcpcall`), so a step that walks the task graph does it a turn a call on every agent.
// A turn that ends with a command of the chat's running arms Filament's check-in on it a minute later (400 ms on the
// stage where the step brings it about, `stage.checksIn`; a real minute elsewhere): a step that leaves one stops it —
// after that check-in, where the step brings it about —, so no wake of its chat reaches a later step.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runningShellsOf, startCommandShell, stopShell } from "../../src/adapters/tools/hands.js";
import { SHELL } from "../../src/adapters/tools/shell.js";
import { COMPACTION_SYSTEM } from "../../src/app/sessions/compaction.js";
import { PLAN_OFFER_WAITS } from "../../src/app/sessions/service.js";
import { IDLE_AT_END_MARK, REPORT_ASK } from "../../src/core/task-graph.js";
import { DATE_MARK } from "../../src/core/date-words.js";
import { FIXTURES } from "../helpers/app.js";
import { until } from "../helpers/wait.js";
import { judge, scriptOf } from "../../src/core/parity/harness.js";
import { SUB_LOOP, brainSays, systemOf } from "./stage.js";
import { NODE } from "../helpers/runtime.js";

/** @typedef {import("../../src/core/parity/harness.js").Probe} Probe */
/** @typedef {import("../../src/core/parity/harness.js").Observation} Observation */
/** @typedef {import("./stage.js").Stage} Stage */
/** @typedef {import("./stage.js").Step} Step */
/** @typedef {import("./stage.js").AgentId} AgentId */

/** A command that runs until it is stopped. */
const LONG = SHELL.kind === "cmd" ? `node -e "setInterval(()=>{},1000)"` : "sleep 120";
/** The hook fixture, as a chat's hooks run it. */
const HOOK = `node "${join(FIXTURES, "hook.mjs")}"`;
/** How ts-07's AGENTS.md reads once the person rewrote it between two turns. */
const TS07_NOW = "PARITY-TS07: answer in French.";
/** A task graph of one task the agent does itself. */
const LEXER = { action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer" }] };
/** What Filament's skill tool says of a skill the person calls by name (agent/skills.js `SKILL_TOOL`, TS-06). */
const SKILL_BY_NAME = "A $<name> in the person's message names a skill: load it by that name";

/** A call of one of Filament's tools, as a coding agent's fake is told to make it. @param {string} tool @param {any} input */
const mcp = (tool, input) => `~mcpcall ${tool} ${JSON.stringify(input)}`;

/** A turn that must end well. @param {Stage} stage @param {string} id @param {string} content @param {Record<string, unknown>} [extra] */
const turn = async (stage, id, content, extra = {}) => {
  const r = await stage.say(id, content, extra);
  if (r.status !== 200) throw new Error(`a turn of ${id} failed (${r.status}): ${r.text}`);
  return r;
};

/** A message's words: its text blocks, as one text. @param {any} m */
const wordsOf = (m) => (typeof m?.content === "string" ? m.content : (m?.content || []).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => String(b.text)).join("\n"));
/** The calls a message carries the results of, by id. @param {any} m @returns {string[]} */
const answeredIn = (m) => (Array.isArray(m?.content) ? m.content.filter((/** @type {any} */ b) => b?.type === "tool_result").map((/** @type {any} */ b) => String(b.tool_use_id)) : []);

/**
 * The native loop's model scripted by what each call was handed, whatever else Filament asks it between: a call that
 * carries a result by the id of the call answered (`then`), one that carries none by the first of `on`'s words its
 * newest message holds — a turn's first, the person's —, else a word; a sub-agent's calls by `sub`, a compaction's by
 * a summary. Each reply, or a function of the call that returns one.
 * @param {{ on?: Record<string, any>, then?: Record<string, any>, sub?: (call: any) => any }} script
 * @returns {(call: any) => any}
 */
const plays = ({ on = {}, then = {}, sub = () => brainSays.words("SUB REPORT: done.") }) => (call) => {
  if (call.kind !== "anthropic") return undefined;
  const sys = systemOf(call.body);
  if (sys.startsWith(COMPACTION_SYSTEM.slice(0, 60))) return brainSays.words("SUMMARY: the work so far.");
  if (sys.includes(SUB_LOOP)) return sub(call);
  const last = (call.body.messages || []).at(-1);
  const ids = answeredIn(last);
  const reply = ids.length ? then[ids.find((i) => i in then) ?? ""] : Object.entries(on).find(([w]) => wordsOf(last).includes(w))?.[1];
  if (reply === undefined) return brainSays.words("Done.");
  return typeof reply === "function" ? reply(call) : reply;
};

let called = 0;
/**
 * The person's words for a turn whose agent calls one of Filament's tools: the native model scripted to call it and
 * then answer in a word, a coding agent's fake told to make the call.
 * @param {Stage} stage @param {AgentId} agent @param {string} tool @param {any} input
 */
const callWords = (stage, agent, tool, input) => {
  const words = `PARITY call ${++called}:`;
  if (agent !== "native") return `${words} ${mcp(tool, input)}`;
  stage.brain(plays({ on: { [words]: brainSays.call(`u${called}`, tool, input) }, then: { [`u${called}`]: brainSays.words("ok") } }));
  return words;
};
/** Such a turn, once it ends. @param {Stage} stage @param {AgentId} agent @param {string} id @param {string} tool @param {any} input */
const calling = (stage, agent, id, tool, input) => turn(stage, id, callWords(stage, agent, tool, input));

/** A command of the chat's main agent, running until it is stopped. @param {Stage} stage @param {string} id */
const command = (stage, id) => startCommandShell(LONG, stage.projDir, { session: id, agent: null }, { onEnd: () => {} });
/**
 * Every command of the chat's still running stopped, its end nobody's to hear (hands.js `stopShell`): no wake comes of
 * it. Filament lets go of each at once, as the stop begins; its process's end, which takes a while on Windows, is not
 * waited for. @param {string} id
 */
const stopCommands = (id) => {
  for (const s of runningShellsOf(id)) void stopShell(s.id, { session: id, agent: null }).catch(() => {});
};
/**
 * The check-in a turn that ended with the chat's command running armed: its turn, the chat's `n`th, waited for, and
 * the command stopped before the next one is due. @param {Stage} stage @param {string} id @param {number} n
 */
const checkedIn = async (stage, id, n) => {
  await stage.turns(id, n);
  stopCommands(id);
};

/**
 * A letter to a chat from another chat's agent, written with Filament's envelope tool, the person there naming the
 * chat it may write to: the writer on another kind of agent than the one it writes to, so what the writer was handed is
 * no part of what the step reads.
 * @param {Stage} stage @param {string} to @param {AgentId} toAgent @param {string} subject
 */
const letter = async (stage, to, toAgent, subject) => {
  const by = toAgent === "claude-code" ? "codex" : "claude-code";
  const from = await stage.open(by);
  const r = await stage.say(from, `[the other chat](chat:${to}) ${mcp("envelope", { to, subject, text: `${subject} Answer when you can.` })}`);
  if (r.status !== 200 || !r.text.includes("mcp:Sent")) throw new Error(`no letter from ${by} to ${to} (${r.status}): ${r.text}`);
};

/**
 * The file a plain ACP agent's held turn waits for: its own and its step's, as each agent on that script runs the step
 * in turn and the one before leaves its file there. @param {Stage} stage @param {string} agent @param {string} step
 */
const holdFile = (stage, agent, step) => join(stage.root, `${agent}-${step}.go`);
/**
 * Words that hold a coding agent's turn open while something comes into it: Claude's takes words as it works and ends
 * on them (`~steerable`), as Codex's does on its steer and Antigravity's on a prompt sent while it works — its steps
 * calls of Filament's tools, whose answers carry Filament's words (`~agycall`); and a plain ACP agent's turn once a
 * file is there — by the script each runs (`scriptOf`).
 * @param {Stage} stage @param {Exclude<AgentId, "native">} agent @param {string} step
 */
const holding = (stage, agent, step) =>
  ({ "claude-code": "~steerable", codex: "~steer", antigravity: `~agysteer ~agycall tasks ${JSON.stringify({ action: "show" })}`, acp: `~waitfor ${holdFile(stage, agent, step)}` })[
    /** @type {Exclude<AgentId, "native" | "grok-build" | "copilot" | "glm">} */ (scriptOf(agent))
  ];
/**
 * A held turn, once its prompt reached the agent: its run, to send words into, and what it left once it ends.
 * @param {Stage} stage @param {Exclude<AgentId, "native">} agent @param {string} id @param {string} step
 */
const held = async (stage, agent, id, step) => {
  const from = stage.mark(agent);
  const run = await stage.start(id, holding(stage, agent, step));
  await until(() => stage.observe(agent, step, from).some((o) => o.boundary === "prompt"), `${agent}'s held turn to begin`);
  return run;
};
/**
 * A held turn let go: the plain agent's file written, Claude's, Codex's and Antigravity's turns
 * given a step — Filament sends the words that came in at the agent's next one — and one that ends only on words that
 * went in, past `ms` with none, stopped as the person stops a turn. Antigravity's ends on the person's words alone —
 * Filament's ride its step's answer —: where it goes on past that step, the person's words end it at its next one.
 * @param {Stage} stage @param {Exclude<AgentId, "native">} agent @param {string} step @param {{ runId: string, done: Promise<any> }} run @param {number} ms
 */
const letGo = async (stage, agent, step, run, ms) => {
  if (scriptOf(agent) === "acp") writeFileSync(holdFile(stage, agent, step), "");
  else stage.gate(agent);
  let over = false;
  run.done.then(() => (over = true));
  if (agent === "antigravity") {
    await until(async () => over || (await stage.events(run.runId)).some((e) => e.type === "tool-end" && /^tick_/.test(String(e.id))), "Antigravity's step");
    if (!(await until(() => over, "Antigravity's turn to end on what went in", { timeoutMs: 2_000 }).catch(() => false))) {
      await stage.steer(run.runId, { kind: "note", text: "then stop", from: "harness" });
      stage.gate(agent);
    }
  }
  try {
    await until(() => over, `${agent}'s held turn to end`, { timeoutMs: ms });
  } catch {
    await stage.steer(run.runId, { kind: "stop" });
  }
  return run.done;
};
/** Until a run shows its turn's end waiting on what it launched. @param {Stage} stage @param {string} runId */
const waiting = (stage, runId) =>
  until(async () => (await stage.events(runId)).some((e) => e.type === "waiting" || (e.type === "turn-state" && e.to === "waiting")), `${runId} to wait on what it launched`, { timeoutMs: 20_000 });
/** A promise and the hand that keeps it. @returns {{ p: Promise<void>, open: () => void }} */
const opened = () => {
  /** @type {() => void} */
  let open = () => {};
  const p = new Promise((r) => (open = () => r(undefined)));
  return { p, open };
};
/** A folder of its own for a step's chat, under the project. @param {Stage} stage @param {string} step @param {AgentId} agent */
const folderOf = (stage, step, agent) => {
  const dir = join(stage.projDir, "turns", `${step}-${agent}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** @type {Record<string, Step>} */
export const STEPS = {
  // What came between turns rides the message: the saved agents the person named for it to consult.
  async "ts-01"(stage, agent) {
    stage.brain(plays({}));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { subagents: { ask: ["product"] } } });
    const r = await turn(stage, id, "Which way should the login go?");
    return stage.observe(agent, "ts-01", from, { main: [r.session] });
  },
  // A plan offered on its card, and a turn Filament starts itself before the person chose: its check-in on the command
  // the turn left running.
  async "ts-02"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    stage.checksIn(id);
    command(stage, id);
    const r = await calling(stage, agent, id, "tasks", { action: "offer", depth: "deep" });
    const wakeFrom = stage.mark(agent);
    await checkedIn(stage, id, 2);
    return stage.observe(agent, "ts-02", from, { main: [r.session], wakeFrom });
  },
  // The person's prompt-submit hook says something.
  async "ts-03"(stage, agent) {
    stage.brain(plays({}));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { hooks: [{ on: "prompt-submit", command: `${HOOK} exit 0 PARITY-HOOK: the build is green` }] } });
    const r = await turn(stage, id, "hello");
    return stage.observe(agent, "ts-03", from, { main: [r.session] });
  },
  // The chat's MCP server taken off between two turns, as the person's settings do.
  async "ts-04"(stage, agent) {
    stage.brain(plays({}));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { plugins: { mcp: [{ name: "notes", command: NODE, args: [join(FIXTURES, "mcp-server.mjs")] }] } } });
    const one = await turn(stage, id, "one");
    await stage.patch(id, { plugins: { mcp: [] } });
    // A coding agent's chat asks whether to go on in its session as it is: the person's Send as it is.
    const two = await turn(stage, id, "two", { sendAsIs: true });
    return stage.observe(agent, "ts-04", from, { main: [one.session, two.session] });
  },
  // The person moves the chat to a worktree of its own between two turns (the move sheet's Move).
  async "ts-05"(stage, agent) {
    stage.brain(plays({}));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const one = await turn(stage, id, "one");
    const name = `ts05-${agent}`;
    const at = `/api/sessions/${encodeURIComponent(id)}/move`;
    const plan = await (await stage.shim.api(`${at}?name=${name}`)).json();
    await stage.shim.api(at, { method: "POST", body: { to: { name }, files: (plan.goes || []).map((/** @type {any} */ f) => f.path) } });
    // A coding agent's chat asks whether to start its new session there from Filament's copy whole: Send as it is.
    const two = await turn(stage, id, "two", { sendAsIs: true });
    const seen = stage.observe(agent, "ts-05", from, { main: [one.session, two.session] });
    // The worktree and its branch go: the project's other chats are not told of them as left over.
    try {
      stage.git("worktree", "remove", "--force", `${stage.projDir}-${name}`);
      stage.git("branch", "-D", name);
    } catch {}
    return seen;
  },
  // The person calls a skill of their Library by its name. The loop sends it whole only where the turn offers no skill
  // tool to load it with: there, on a model that takes no tools. A coding agent is offered Filament's skill tool, and
  // loads it by its name itself (TS-06's probe).
  async "ts-06"(stage, agent) {
    stage.brain(plays({}));
    const from = stage.mark(agent);
    const id = await stage.open(agent, agent === "native" ? { model: "agent/brain-plain" } : {});
    const r = await turn(stage, id, "$greet the developer, please");
    return stage.observe(agent, "ts-06", from, { main: [r.session] });
  },
  // The chat's folder's AGENTS.md rewritten between two turns.
  async "ts-07"(stage, agent) {
    stage.brain(plays({}));
    const dir = folderOf(stage, "ts-07", agent);
    writeFileSync(join(dir, "AGENTS.md"), "PARITY-TS07: answer in English.\n");
    const from = stage.mark(agent);
    const id = await stage.open(agent, { cwd: dir });
    const one = await turn(stage, id, "one");
    writeFileSync(join(dir, "AGENTS.md"), `${TS07_NOW}\n`);
    const two = await turn(stage, id, "two");
    return stage.observe(agent, "ts-07", from, { main: [one.session, two.session] });
  },
  // A file the agent read, changed by the person before its next turn (Codex reads two with one command).
  async "ts-08"(stage, agent) {
    const dir = folderOf(stage, "ts-08", agent);
    writeFileSync(join(dir, "a.txt"), "a\n");
    writeFileSync(join(dir, "b.txt"), "b\n");
    const from = stage.mark(agent);
    const id = await stage.open(agent, { cwd: dir });
    const one = agent === "native" ? await calling(stage, agent, id, "read", { path: "a.txt" }) : await turn(stage, id, agent === "codex" ? "~readboth" : "~readslashed a.txt");
    writeFileSync(join(dir, "a.txt"), "a\nand more by the person\n");
    writeFileSync(join(dir, "b.txt"), "B\n");
    const two = await turn(stage, id, "two");
    return stage.observe(agent, "ts-08", from, { main: [one.session, two.session] });
  },
  // A command still running, and the chat's context compacted since — the person's Compact folding the loop's turns, a
  // coding agent's own compaction of the context it keeps itself —: the next turn's start says what is open.
  async "ts-09"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    /** @type {(string | null)[]} */
    const sessions = [];
    if (agent === "native") {
      // A fold keeps the newest finished turn whole and frees only what tools' answers took: a turn with calls of
      // Filament's skill tool, then another. Two calls, as the stage reads a request past a compaction only where it
      // holds fewer messages than the one before, and a turn of one call folds to as many as the next turn adds.
      stage.brain(plays({ on: { "PARITY-TS09": brainSays.call("ts09a", "skill", { name: "greet" }) }, then: { ts09a: brainSays.call("ts09b", "skill", { name: "greet" }), ts09b: brainSays.words("ok") } }));
      sessions.push((await turn(stage, id, "PARITY-TS09: greet the developer")).session);
      stage.brain(plays({}));
      sessions.push((await turn(stage, id, "two")).session);
      command(stage, id);
      const fold = await (await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/compact`, { method: "POST", body: { method: "fold" } })).json();
      if (!fold?.ok) throw new Error(`the chat's turns were not folded: ${JSON.stringify(fold)}`);
    } else {
      sessions.push((await turn(stage, id, "one")).session);
      sessions.push((await turn(stage, id, "~compact")).session);
      command(stage, id);
    }
    sessions.push((await turn(stage, id, "where do things stand?")).session);
    // Stopped as the turn ends, before the check-in it armed looks for a command still running.
    stopCommands(id);
    return stage.observe(agent, "ts-09", from, { main: sessions });
  },
  // A letter from another chat lands before the chat's first turn.
  async "ts-10"(stage, agent) {
    stage.brain(plays({}));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    await letter(stage, id, agent, "Is the parser yours?");
    const r = await turn(stage, id, "hello");
    return stage.observe(agent, "ts-10", from, { main: [r.session] });
  },
  // The task graph through its life, a call a turn: added, its task started and left untouched for three turns — the
  // idle and quiet words —, done, and the graph left open — the all-done words, in the answer and at the next start.
  async "ts-11"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    /** @type {(string | null)[]} */
    const sessions = [];
    sessions.push((await calling(stage, agent, id, "tasks", LEXER)).session);
    sessions.push((await calling(stage, agent, id, "tasks", { action: "start", ids: ["t1"] })).session);
    stage.brain(plays({}));
    for (const words of ["three", "four"]) sessions.push((await turn(stage, id, words)).session);
    sessions.push((await calling(stage, agent, id, "tasks", { action: "done", id: "t1", summary: "The lexer reads every token." })).session);
    stage.brain(plays({}));
    sessions.push((await turn(stage, id, "six")).session);
    return stage.observe(agent, "ts-11", from, { main: sessions });
  },
  // The chat moves to this agent from another kind (to the native loop from Claude Code, to a coding agent from the
  // native loop) with its task graph open: the person's switch of model, sent as it is.
  async "ts-12"(stage, agent) {
    const was = agent === "native" ? "claude-code" : "native";
    const from = stage.mark(agent);
    const id = await stage.open(was);
    await calling(stage, was, id, "tasks", LEXER);
    stage.brain(plays({}));
    const r = await turn(stage, id, "go on", { settingsPatch: { model: { name: stage.AGENTS[agent].model } }, sendAsIs: true });
    return stage.observe(agent, "ts-12", from, { main: [r.session] });
  },
  // Two turns of one session with a midnight between them, on the stage's clock (`daysOn`): a coding agent's program
  // keeps its own, which the stage does not move.
  async "ts-13"(stage, agent) {
    stage.brain(plays({}));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const one = await turn(stage, id, "one");
    stage.daysOn(1);
    try {
      const two = await turn(stage, id, "two");
      return stage.observe(agent, "ts-13", from, { main: [one.session, two.session] });
    } finally {
      stage.daysOn(0);
    }
  },
  // The person types /plan.
  async "ts-14"(stage, agent) {
    stage.brain(plays({}));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const r = await turn(stage, id, "/plan the parser", { plan: true });
    return stage.observe(agent, "ts-14", from, { main: [r.session] });
  },
  // A sub-agent launched in the background, still working as the turn would end: the turn waits for its report.
  async "te-01"(stage, agent) {
    const late = opened();
    const sub = async () => {
      await late.p;
      return brainSays.words("SUB REPORT: the folder holds the project.");
    };
    const launch = { description: "Map it", prompt: "Say which folder this is.", run_in_background: true };
    stage.brain(plays({ on: { "map it in the background": brainSays.call("l1", "agent", launch) }, then: { l1: brainSays.words("Launched; its report comes.") }, sub }));
    const from = stage.mark(agent);
    // A coding agent's sub-agents run on the native loop's model, whose answer the step holds.
    const id = await stage.open(agent, agent === "native" ? {} : { settings: { subagents: { pool: [{ model: "brain-model", seats: 4 }] } } });
    const run = await stage.start(id, agent === "native" ? "map it in the background" : mcp("agent", launch));
    await waiting(stage, run.runId);
    late.open();
    const r = await run.done;
    return stage.observe(agent, "te-01", from, { main: [r.session] });
  },
  // The person objects while the agent writes its final reply. Claude Code takes a veto (k2): it comes once its last call
  // ended, as its last words wait to go; so does Codex, whose hooks Filament runs (`~hooked`: a command, its words, then
  // its end once its gate `done` is open). Antigravity calls Filament's hooks before its calls and as its turn would end
  // (t-agy-turn-hooks): its turn runs a command, says its words on it, and ends once its gate `agydone` is open
  // (`~agyrun … ~done`), its Stop hook then taking the objection in. Another coding agent's session runs no hook of
  // Filament's: its run takes their objection at its next ask (bridge.js `#askRuled`), and one its held turn ended
  // without asking goes in the prompt its turn's end sends (acp-turn.js `lateStill`).
  async "te-02"(stage, agent) {
    const objection = { kind: "veto", text: "PARITY-TE02: no, keep the old name", from: "chat" };
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    if (agent === "native") {
      const known = opened();
      /** @type {string} */
      let runId = "";
      stage.brain(plays({ on: { "rename the parser": async () => (await known.p, await stage.steer(runId, objection), brainSays.words("Renamed it to reader.")) } }));
      const run = await stage.start(id, "rename the parser");
      runId = run.runId;
      known.open();
      const r = await run.done;
      return stage.observe(agent, "te-02", from, { main: [r.session] });
    }
    if (agent === "claude-code") {
      const run = await stage.start(id, "~queue");
      stage.gate(agent, "q1");
      stage.gate(agent, "q2");
      await until(async () => (await stage.events(run.runId)).some((e) => e.type === "tool-end" && e.id === "q2"), "its last call's end");
      await stage.steer(run.runId, objection);
      stage.gate(agent, "end");
      const r = await run.done;
      return stage.observe(agent, "te-02", from, { main: [r.session] });
    }
    if (agent === "codex" || agent === "antigravity") {
      const run = await stage.start(id, agent === "codex" ? "~hooked echo renamed" : "~agyrun echo renamed ~done");
      await until(async () => (await stage.events(run.runId)).some((e) => e.type === "tool-end"), "its last call's end");
      await stage.steer(run.runId, objection);
      stage.gate(agent, agent === "codex" ? "done" : "agydone");
      const r = await run.done;
      return stage.observe(agent, "te-02", from, { main: [r.session] });
    }
    const run = await held(stage, agent, id, "te-02");
    const took = await stage.steer(run.runId, objection);
    if (took.status !== 200) throw new Error(`the objection was not taken (${took.status}): ${JSON.stringify(took.body)}`);
    const r = await letGo(stage, agent, "te-02", run, 10_000);
    return stage.observe(agent, "te-02", from, { main: [r.session] });
  },
  // A letter from another chat lands while the agent works, and stays sealed as its turn would end.
  async "te-03"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    if (agent === "native") {
      stage.brain(plays({ on: { "read the readme": async () => (await letter(stage, id, agent, "A question from Ops"), brainSays.call("r1", "read", { path: "AGENTS.md" })) }, then: { r1: brainSays.words("Read it.") } }));
      const r = await turn(stage, id, "read the readme");
      return stage.observe(agent, "te-03", from, { main: [r.session] });
    }
    const run = await held(stage, agent, id, "te-03");
    await letter(stage, id, agent, "A question from Ops");
    const r = await letGo(stage, agent, "te-03", run, 10_000);
    return stage.observe(agent, "te-03", from, { main: [r.session] });
  },
  // A sub-agent ends with a command it started still running.
  async "te-04"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    if (agent === "native") {
      const sub = (/** @type {any} */ call) => ((call.body.messages || []).some((/** @type {any} */ m) => answeredIn(m).length) ? brainSays.words("SUB REPORT: the server runs.") : brainSays.call("s1", "bash_background", { command: LONG, grace: 0.1 }));
      stage.brain(plays({ on: { "start the server with a helper": brainSays.call("a1", "agent", { description: "Start the server", prompt: "Start the server and leave it running.", run_in_background: false }) }, then: { a1: brainSays.words("The server is up.") }, sub }));
      const r = await turn(stage, id, "start the server with a helper");
      const seen = stage.observe(agent, "te-04", from, { main: [r.session] });
      stopCommands(id);
      return seen;
    }
    // The coding agent's own sub-agent starts it with Filament's background_command; its run holds while it runs.
    const prompt = `Start the server. ${mcp("background_command", { command: LONG, description: "the server" })}`;
    const run = await stage.start(id, mcp("agent", { description: "Start the server", prompt, run_in_background: false }));
    await until(async () => {
      if (!runningShellsOf(id).length) return false;
      const subs = /** @type {any[]} */ ((await (await stage.shim.api("/api/runs?limit=200")).json()).runs || []).filter((x) => x.parentId === run.runId);
      for (const s of subs) if ((await stage.events(s.id)).some((e) => e.type === "turn-state" && e.to === "waiting") || s.endedAt != null) return true;
      return false;
    }, "the sub-agent's turn to end with its command running", { timeoutMs: 20_000 });
    stopCommands(id);
    const r = await run.done;
    return stage.observe(agent, "te-04", from, { main: [r.session] });
  },
  // A task of the graph goes to a sub-agent, which ends without its report. The native loop plans the graph: under a
  // chat's own agent a task's sub-agent runs on the planner's model, and a coding agent's own graph gives a task no worker
  // (its tasks call takes no `by`), so a task's agent on a coding agent is an orchestrator's worker, on the agent's model
  // the chat's pool names (core/worker-model.js).
  async "te-05"(stage, agent) {
    const native = agent === "native";
    const map = { action: "add", goal: "Map the folder", tasks: [{ id: "t1", name: "Map the folder", by: "explorer", goal: "Name every file in the folder", steps: ["List the files"], acceptance: "Every file is named" }] };
    stage.brain(plays({ on: { "PARITY map:": brainSays.call("g1", "tasks", map) }, then: { g1: brainSays.words("Its report comes.") }, sub: () => brainSays.words("I looked around.") }));
    const from = stage.mark(agent);
    const id = await stage.open("native", { settings: native ? { subagents: { pool: [{ model: "" }] } } : { model: { meta: "orchestrator" }, subagents: { pool: [{ model: stage.AGENTS[agent].model, seats: 1 }] } } });
    await turn(stage, id, "PARITY map:");
    const asked = () => stage.observe(agent, "te-05", from, { others: "task" }).some((o) => o.session === "task" && (o.text || "").includes(REPORT_ASK)) || null;
    await until(asked, "the task's sub-agent to be asked for its report", { timeoutMs: 15_000 }).catch(() => null);
    return stage.observe(agent, "te-05", from, { others: "task" });
  },
  // The person's turn-end hook blocks the turn's end once.
  async "te-06"(stage, agent) {
    stage.brain(plays({}));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { hooks: [{ on: "turn-end", command: `${HOOK} block PARITY-TE06: run the tests first` }] } });
    const r = await turn(stage, id, "hello");
    return stage.observe(agent, "te-06", from, { main: [r.session] });
  },
  // A turn that would end with its own task started and nothing at work on it: told so once (n6).
  async "te-07"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const one = await calling(stage, agent, id, "tasks", LEXER);
    const two = await calling(stage, agent, id, "tasks", { action: "start", ids: ["t1"] });
    return stage.observe(agent, "te-07", from, { main: [one.session, two.session] });
  },
  // A call that names a task the graph has not: refused whole.
  async "gr-02"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const one = await calling(stage, agent, id, "tasks", LEXER);
    const two = await calling(stage, agent, id, "tasks", { action: "start", ids: ["t1", "t9"] });
    return stage.observe(agent, "gr-02", from, { main: [one.session, two.session] });
  },
  // Two ready tasks of the agent's own, each writing its own file.
  async "gr-03"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const add = {
      action: "add",
      goal: "Ship the parser",
      tasks: [
        { id: "a", name: "Write the lexer", writes: ["src/lexer.js"], steps: ["Read tokens"] },
        { id: "b", name: "Write the docs", writes: ["docs/parser.md"], steps: ["Describe the grammar"] },
      ],
    };
    const r = await calling(stage, agent, id, "tasks", add);
    return stage.observe(agent, "gr-03", from, { main: [r.session] });
  },
  // A task with a check marked done: the check runs in a copy of the folder, and its verdict — held until the turn
  // ended — comes back.
  async "gr-04"(stage, agent) {
    const gate = join(stage.root, `gr-04-${agent}.go`).replace(/\\/g, "/");
    const check = `node -e "setInterval(()=>{if(require('fs').existsSync(process.argv[1]))process.exit(0)},20)" "${gate}"`;
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    /** @type {(string | null)[]} */
    const sessions = [];
    sessions.push((await calling(stage, agent, id, "tasks", { action: "add", goal: "Fix the lock", tasks: [{ id: "t1", name: "Fix the lock", check: [check] }] })).session);
    sessions.push((await calling(stage, agent, id, "tasks", { action: "start", ids: ["t1"] })).session);
    const run = await stage.start(id, callWords(stage, agent, "tasks", { action: "done", id: "t1", summary: "Held the lock." }));
    // The turn ends with its check running, or waits on it (the native loop's): the check ends then.
    let over = false;
    run.done.then(() => (over = true));
    await until(async () => over || (await stage.events(run.runId)).some((e) => e.type === "waiting" || (e.type === "turn-state" && e.to === "waiting")), "the turn to end or wait on its check", { timeoutMs: 20_000 });
    const ended = over;
    const wakeFrom = stage.mark(agent);
    writeFileSync(gate, "");
    sessions.push((await run.done).session);
    // A turn that ended before its check did is woken by its verdict.
    if (ended) await stage.turns(id, 4);
    return stage.observe(agent, "gr-04", from, { main: sessions, ...(ended ? { wakeFrom } : {}) });
  },
  // A wait with the agent's own task started and nothing else at work.
  async "gr-05"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    /** @type {(string | null)[]} */
    const sessions = [];
    sessions.push((await calling(stage, agent, id, "tasks", LEXER)).session);
    sessions.push((await calling(stage, agent, id, "tasks", { action: "start", ids: ["t1"] })).session);
    sessions.push((await calling(stage, agent, id, "wait", { seconds: 1 })).session);
    return stage.observe(agent, "gr-05", from, { main: sessions });
  },
};

/** @param {Stage} stage @returns {Record<string, Probe>} */
export const probes = (stage) => (
  void stage,
  {
    "TS-01": { step: "ts-01", marker: "[Filament: the developer named saved agents for you to consult:" },
    "TS-02": { step: "ts-02", marker: PLAN_OFFER_WAITS },
    "TS-03": { step: "ts-03", marker: "[prompt-submit hook " },
    "TS-04": { step: "ts-04", marker: "[Filament: the MCP servers changed since your last turn" },
    "TS-05": { step: "ts-05", marker: "moved this chat from" },
    // A skill the person called by name (the owner's of 11-07, kept 11-26): whole where the turn offers no skill tool;
    // where Filament's is offered, whose words say a $<name> names one to load, never whole — the agent loads it.
    "TS-06": {
      step: "ts-06",
      test: (seen) => {
        const whole = seen.find((o) => (o.text || "").includes("The person called $greet"));
        const tool = seen.find((o) => o.boundary === "options" && /** @type {any} */ (o.facts)?.offered?.includes("skill"));
        const loads = !!tool && String(/** @type {any} */ (tool.facts).descriptions?.skill || "").includes(SKILL_BY_NAME);
        if (!loads) return whole ? { met: true, why: `whole, on ${whole.boundary}: the turn offers no skill tool` } : { met: false, why: "never sent, and no skill tool says to load it by its name" };
        if (whole) return { met: false, why: `sent whole on ${whole.boundary}, though Filament's skill tool loads it by its name` };
        const heard = seen.some((o) => o.boundary !== "options" && (o.text || "").includes("$greet the developer"));
        return heard ? { met: true, why: "the person's $greet reached it, and Filament's skill tool says to load a $<name> by that name: not sent whole" } : { met: false, why: "the person's $greet never reached it" };
      },
    },
    // How the file reads now, at the next turn's start: the loop's note keeps the old text in its prompt and says the new
    // one after it; a coding agent's standing block of the file is said again, whole.
    "TS-07": { step: "ts-07", marker: TS07_NOW },
    "TS-08": { step: "ts-08", marker: "you read changed since — the developer" },
    "TS-09": { step: "ts-09", marker: "now: apply a change that waits" },
    "TS-10": { step: "ts-10", marker: "still sealed, oldest first" },
    // The idle words go once, at whichever reaches the agent first: as its turn would end where it hears that (TE-07, n6),
    // else at the next turn's start.
    "TS-11": { step: "ts-11", every: ["[Filament: where you are — your task graph", ["was left running as your last turn ended", IDLE_AT_END_MARK], "turns with no checkpoint — keep one", "done, and it is still open. Weigh what was done against"] },
    "TS-12": { step: "ts-12", marker: "[Filament handed these over as this chat moved to you from " },
    "TS-13": { step: "ts-13", marker: DATE_MARK, own: "context.dateChangeReminder" },
    "TS-14": { step: "ts-14", marker: "This turn is read-only" },
    "TE-01": { step: "te-01", marker: "Its report:" },
    // Every agent takes an objection: by a hook of Filament's before its calls (k2), else at its ask (`#askRuled`); a run
    // that takes none fails the step, saying so.
    "TE-02": {
      step: "te-02",
      test: (seen, ctx) => {
        const frame = "(objection, arrived after your reply)";
        const words = "PARITY-TE02: no, keep the old name";
        const split = ctx.agent === "codex";
        if (split) {
          const note = seen.find(o => o.developer && o.text?.includes(frame));
          if (!note || note.text?.includes(words) || !seen.some(o => !o.developer && o.boundary === note.boundary && o.text === words))
            return { met: false, why: "the objection needs its developer frame and the person's words alone on the same step" };
        }
        if (!ctx.item) throw new Error("missing objection contract");
        const result = judge(ctx.item, { step: "te-02", every: split ? [words] : [frame, words] }, seen, ctx);
        return { met: result.result === "met", why: result.why };
      },
    },
    "TE-03": { step: "te-03", marker: "now with Filament's envelope tool, or end your turn" },
    "TE-04": { step: "te-04", marker: "[Filament: commands you started in the background still run:" },
    "TE-05": { step: "te-05", marker: REPORT_ASK },
    "TE-06": { step: "te-06", marker: "[Filament turn-end hook " },
    "TE-07": { step: "te-07", marker: IDLE_AT_END_MARK },
    "GR-01": { step: "ts-11", marker: /weigh what was done against/i },
    "GR-02": { step: "gr-02", marker: /nothing of this call changed/i },
    "GR-03": { step: "gr-03", marker: /The graph lets .+ run side by side/ },
    "GR-04": { step: "gr-04", every: [["Filament runs its check in a copy of", "Filament ran the check in a copy of the folder"], /passed its check|did not pass its check/] },
    "GR-05": { step: "gr-05", marker: "as your own work: no sub-a" },
  }
);


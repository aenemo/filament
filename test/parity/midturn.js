// @ts-check
// What reaches an agent while its turn runs (the contract's MT items), for the conformance harness: each step brings an
// item about on a chat of its own, and its probe finds what reached the agent. Filament's own loop is scripted call by
// call, and hears an item on the next call's result or in the block beside the results. A coding agent hears it its
// own way in, as it takes words while it works (`nextStep`): Claude Code queued at its next step, Codex steered into its
// turn, Antigravity — which takes words only in a prompt that takes its turn over — and an ACP agent that takes no words
// while it works at the end of Filament's next tool answer to it; and what waits for it in Filament (a
// report, a command's end) in the answer of its own wait (`waited`). A queued prompt or a steer reads as the person's
// next message, which no mid-turn item may ride: the judge says so, item by item.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keepComeBack, peekShellExits, runningShellsOf, stopShell } from "../../src/adapters/tools/hands.js";
import { WAITS_LONG_MS } from "../../src/app/agent/still-open.js";
import { QUIET_MARK } from "../../src/core/quiet.js";
import { STALE_MARK } from "../../src/core/drift.js";
import { judge, readingOf, scriptOf } from "../../src/core/parity/harness.js";
import { trait } from "../../src/core/parity/traits.js";
import { FIXTURES, anthropicReply } from "../helpers/app.js";
import { gate, until } from "../helpers/wait.js";
import { brainSays, script } from "./stage.js";
import { NODE } from "../helpers/runtime.js";

/** @typedef {import("../../src/core/parity/harness.js").Probe} Probe */
/** @typedef {import("../../src/core/parity/harness.js").Observation} Observation */
/** @typedef {import("./stage.js").Stage} Stage */
/** @typedef {import("./stage.js").Step} Step */
/** @typedef {import("./stage.js").AgentId} AgentId */
/** @typedef {import("../../src/core/parity/harness.js").Marker} Marker */

/** How long a step gives Filament to say what it has at the agent's next step before it ends the turn itself. */
const HEARD_MS = 4_000;
/** The call of Filament's own a coding agent makes at its next step, whose answer's end carries words for it. */
const SHOW = `~mcplate ~mcpcall tasks ${JSON.stringify({ action: "show" })}`;
/** The same call, as a prompt names it after another (`~mcpthen`). @type {[string, Record<string, unknown>]} */
const SHOW_CALL = ["tasks", { action: "show" }];
/** The call of its own that opens each of the ACP fake's turns: a read of the README. */
const OPENING_READ = "t1";
/** The same call as Antigravity's next steps, each a tick of its `~agysteer` turn (fake-acp-agent.mjs `~agycall`). */
const AGY_SHOW = `~agycall tasks ${JSON.stringify({ action: "show" })}`;
/** The person's post-tool hook (fixtures/hook.mjs), which notes each call it saw. */
const HOOK = `node "${join(FIXTURES, "hook.mjs")}" note`;

/** Whether `text` carries `marker`, as the judge reads one. @param {Marker} marker @param {string} text @returns {boolean} */
const has = (marker, text) => (Array.isArray(marker) ? marker.some((m) => has(m, text)) : typeof marker === "string" ? text.includes(marker) : marker.test(text));

/** A file of the project's, as the person writes it. @param {Stage} stage @param {string} path @param {string} text */
const put = (stage, path, text) => {
  mkdirSync(join(stage.projDir, path, ".."), { recursive: true });
  writeFileSync(join(stage.projDir, path), text);
};

/** A turn that must end well. @param {Stage} stage @param {string} id @param {string} content @param {Record<string, unknown>} [extra] */
const turn = async (stage, id, content, extra = {}) => {
  const r = await stage.say(id, content, extra);
  if (r.status !== 200) throw new Error(`a turn of ${id} failed (${r.status}): ${r.text}`);
  return r;
};

/** Until the run has begun the call `call`. @param {Stage} stage @param {string} runId @param {string} call */
const began = (stage, runId, call) => until(async () => (await stage.events(runId)).some((e) => e.type === "tool-start" && e.id === call), `${call} of ${runId} to begin`);

/** Until the run's calls named have ended. @param {Stage} stage @param {string} runId @param {string[]} ids */
const ended = (stage, runId, ids) => until(async () => {
  const events = await stage.events(runId);
  return ids.every((id) => events.some((e) => e.type === "tool-end" && e.id === id));
}, `${ids.join(", ")} of ${runId} to end`);

/**
 * A coding agent's turn that makes `calls` (its fake's scripted steps), then takes one step more, at which Filament says
 * what it has for that step its own way in: Claude Code queued at its next step (`~queue`, its steps held at their gates
 * until the words came), Codex steered into its turn (`~steer`, its next call a tick), Antigravity at the end of
 * Filament's next tool answer (`~agysteer`, its next call one of Filament's tools: `AGY_SHOW`), the person's words in a
 * prompt that takes its turn over, an ACP agent at the end of Filament's next tool answer (`SHOW`) — one with no way
 * into its running turn hearing that call in its prompt where the turn launched (`NO_WAY_IN`). `between`: what happens
 * once the calls named in `after` ended, before that step — the person's words into the turn among it. `heard`: the
 * words Filament says there; a turn they never reach — Codex's and Antigravity's wait for words — is ended once Filament
 * had its chance. `launch`: the turn is one that launched a background sub-agent (`LAUNCH`) and holds for the report it owes,
 * the calls going into it as the person's words. → the agent session the chat's turn ran in.
 * @param {Stage} stage @param {AgentId} agent @param {string} id @param {string} calls
 * @param {{ between?: (runId: string) => unknown, after?: string[], heard?: Marker, launch?: boolean }} [o]
 * @returns {Promise<string | null>}
 */
async function nextStep(stage, agent, id, calls, { between, after = [], heard, launch = false } = {}) {
  if (agent === "native") throw new Error("a coding agent's next step: the native loop's model is scripted call by call");
  const from = stage.mark(agent);
  /** Whether the words came: false at once where the step names none. */
  const told = async () => !!heard && (await until(() => stage.observe(agent, "", from).some((o) => has(heard, o.text || "")), "Filament's words at the agent's next step", { timeoutMs: HEARD_MS }).catch(() => false));
  /** The turn the calls run in. @param {string} content */
  const begin = async (content) => {
    if (!launch) return stage.start(id, content);
    // Codex's turn launches as its first call and goes on as `content` says, a step at each tick, as the fake's steer
    // turn takes `~mcpcall` first: its next call comes after what happens between, never its turn's end first.
    if (agent === "codex") return launched(stage, agent, id, LAUNCH, content);
    // An agent with no way into its running turn hears its next call in its prompt, after the launch: held at its gate
    // (`~thengate`) until what happens between went.
    if (NO_WAY_IN.has(scriptOf(agent))) return launched(stage, agent, id, LAUNCH, `${calls} ~thengate ~mcplate`, [SHOW_CALL]);
    const t = await launched(stage, agent, id);
    await stage.steer(t.runId, { kind: "note", text: content, from: "harness" });
    return t;
  };
  if (agent === "claude-code") {
    const t = await begin(`${calls} ~queue`);
    await ended(stage, t.runId, after);
    await began(stage, t.runId, "q1");
    await between?.(t.runId);
    stage.gate(agent, "q1");
    await told();
    stage.gate(agent, "q2");
    stage.gate(agent, "end");
    return (await t.done).session;
  }
  if (agent === "codex" || agent === "antigravity") {
    const t = await begin(agent === "codex" ? `~steer ${calls}` : `${calls} ~agysteer ${AGY_SHOW}`);
    await stage.working(t.runId);
    await ended(stage, t.runId, after);
    await between?.(t.runId);
    stage.gate(agent);
    // Its next call ended: Filament's words for it went then, where it had any. Where none came, the person's words end
    // the turn, as they end one of these turns of the fakes', at its next call — Antigravity's whether they came or not:
    // words that ride its call's answer end no turn of its.
    // A call its hook before it refused (Codex's, the person's objection) never runs: its refusal is its end.
    const ticked = until(
      async () => (await stage.events(t.runId)).some((e) => e.type === "tool-end" && /^tick_/.test(String(e.id))) || stage.observe(agent, "", from).some((o) => o.boundary === "hook" && o.event === "PreToolUse"),
      "the agent's next call",
    );
    if ((await Promise.race([ticked, t.done.then(() => "over")])) !== "over" && (!(await told()) || agent === "antigravity")) {
      await stage.steer(t.runId, { kind: "note", text: "then stop", from: "harness" });
      stage.gate(agent);
    }
    return (await t.done).session;
  }
  if (!between && !launch) return (await turn(stage, id, `${calls} ${SHOW}`)).session;
  // Its call waits for its gate: what happens between goes before it, once the fake's read of the README that opens
  // each of its turns ended.
  const t = await begin(`${calls} ~mcpgate ${SHOW}`);
  await stage.working(t.runId);
  await ended(stage, t.runId, [OPENING_READ, ...after]);
  await between?.(t.runId);
  stage.gate(agent, "mcp");
  return (await t.done).session;
}

/**
 * Filament's own loop's turn, with words going into its run (`body`, as the page sends them) while its model decides
 * round 1, whose reply is `first` — a call, so the round has a boundary to read them at; `rest`, the replies after.
 * → what the turn left.
 * @param {Stage} stage @param {string} id @param {string} content @param {Record<string, unknown>} body @param {any} first @param {any[]} [rest]
 */
async function loopHears(stage, id, content, body, first, rest = []) {
  /** @type {(runId: string) => void} */
  let ran = () => {};
  const run = /** @type {Promise<string>} */ (new Promise((r) => (ran = r)));
  stage.brain(script([async () => (await stage.steer(await run, body), first), ...rest]));
  const t = await stage.start(id, content);
  ran(t.runId);
  return t.done;
}

/**
 * The person's words (`body`, as the page sends them) into a turn of the agent's while it works, at its next step: the
 * loop's at its round's boundary, a coding agent's its own way in (`nextStep`). A way in that refuses them — a veto to a
 * coding agent, a note to an agent that takes no words while it works — sends nothing. `heard`: what Filament says with
 * them. A watcher's guidance goes as Filament's own words go, never as the person's. → the agent session the chat's
 * turn ran in, the loop's none.
 * @param {Stage} stage @param {AgentId} agent @param {string} id @param {Record<string, unknown>} body @param {Marker} [heard]
 */
async function personSays(stage, agent, id, body, heard) {
  if (agent === "native") return (await loopHears(stage, id, "go on", body, brainSays.call("w1", "write", { path: "mt-words/a.txt", content: "a\n" }))).session;
  // Grok Build 2 takes the person's words once its own call ends. Its session keeps the work through a cancel,
  // and Filament carries the same turn on with the words. Watcher guidance still rides a tool answer.
  if (agent === "grok-build" && body.kind === "note" && body.from === "chat") {
    const t = await stage.start(id, "~steps");
    await began(stage, t.runId, "c_step1");
    await stage.steer(t.runId, body);
    stage.gate(agent, "step");
    return (await t.done).session;
  }
  return nextStep(stage, agent, id, "", { between: (runId) => stage.steer(runId, body), heard });
}

/** A background sub-agent the chat's agent launches. */
const LAUNCH = { description: "Map it", prompt: "List the files of the folder.", run_in_background: true };
/** The wait a coding agent's turn makes for its sub-agent's report (agent-inbox.js `wait`). */
const WAIT = { seconds: 30 };
/**
 * The agents whose way into a running turn takes none of the person's words (acp-turn.js `none`): what a step would
 * send into the turn goes in its prompt. By the script each runs (`scriptOf`), as both sets.
 */
const NO_WAY_IN = new Set(["acp"]);
/**
 * The agents whose session runs no hook of Filament's before its calls, their own program asking before a command it
 * runs (the plain ACP agents): Filament's rules meet a call at that ask (bridge.js
 * `#askRuled`), so a command a step has one run, its prompt has it ask to run (`~askbash`).
 */
const ASKS = new Set(["acp"]);
/** Where a coding agent's sub-agents run: on the native loop's scripted model, so a step holds them as it holds the loop's. */
const POOL = { subagents: { pool: [{ model: "brain-model", seats: 4 }] } };

/**
 * A coding agent's turn that launches a background sub-agent (`LAUNCH`), once the launch's answer reached the agent, as
 * its fake logs it: the run names a call of Filament's tools by the tool only where the agent says it (Claude Code,
 * Codex). `then`: what the turn's prompt says ahead of the launch, which its fake does after it; `after`: calls of
 * Filament's tools its prompt names after the launch, made one after another (`~mcpthen`).
 * @param {Stage} stage @param {AgentId} agent @param {string} id
 * @param {Record<string, unknown>} [launch] @param {string} [then] @param {[string, Record<string, unknown>][]} [after]
 */
async function launched(stage, agent, id, launch = LAUNCH, then = "", after = []) {
  const at = stage.mark(agent);
  const more = after.map(([tool, input]) => `\n~mcpthen ${tool} ${JSON.stringify(input)}`).join("");
  const t = await stage.start(id, `${then.trim() ? `${then.trim()} ` : ""}~mcpcall agent ${JSON.stringify(launch)}${more}`);
  await until(() => stage.observe(agent, "", at).some((o) => o.boundary === "tool-answer"), "the launch's answer, at the agent");
  return t;
}

/**
 * A coding agent's turn that launches a background sub-agent (`LAUNCH`, run on the loop's model, `POOL`) and, held by
 * the report it owes, waits for it with Filament's wait (agent-inbox.js `wait`): the person's words — `calls`, calls of
 * Filament's tools first where a step names them, one after another, then the wait's — go into the turn as it holds, and what came for the
 * agent meanwhile is said in the wait's answer. `meanwhile`: what happens once the wait has begun — the sub-agent let go
 * to report among it; it is let go after, where it was not. An agent with no way into its running turn (`NO_WAY_IN`)
 * hears those calls in its prompt instead, after the launch, as its model would make them. A way in that refuses the
 * words never waits: its sub-agent is let go at once. → what the turn left.
 * @param {Stage} stage @param {AgentId} agent @param {string} id @param {{ open: () => void }} sub  the gate its sub-agent waits at
 * @param {{ calls?: [string, Record<string, unknown>][], meanwhile?: (runId: string) => unknown }} [o]
 */
async function waited(stage, agent, id, sub, { calls = [], meanwhile } = {}) {
  // When a call reaches Filament's tools, as its MCP server hands it over: the run shows a call of Filament's only as it
  // ends where the agent's own message is what draws it (Claude's) or it is announced whole at its end (Antigravity), so a wait's start is timed here. What the agent is handed is read from its fake's log all the same.
  const tools = /** @type {any} */ (stage.shim.app).acp.agentTools;
  const was = tools.call;
  /** The calls the agent made, by its tool, in order: each one's answer to come. @type {Map<string, Promise<unknown>[]>} */
  const made = new Map();
  tools.call = (/** @type {string} */ name, /** @type {any} */ args, /** @type {any} */ ctx) => {
    const r = was(name, args, ctx);
    made.set(name, [...(made.get(name) || []), r]);
    return r;
  };
  /** @type {[string, Record<string, unknown>][]} */
  const ahead = NO_WAY_IN.has(scriptOf(agent)) ?[...calls, ["wait", WAIT]] : [];
  /** @type {any} */
  let t;
  /**
   * A call of Filament's tools into the turn as the person's words, once Filament took it: its answer to come, or null
   * where the agent's way in refused the words. @param {string} tool @param {Record<string, unknown>} input
   */
  const into = async (tool, input) => {
    const n = made.get(tool)?.length ?? 0;
    if ((await stage.steer(t.runId, { kind: "note", text: `~mcpcall ${tool} ${JSON.stringify(input)}`, from: "harness" })).status !== 200) return null;
    await until(() => (made.get(tool)?.length ?? 0) > n, `${tool}, at Filament`);
    return { answer: made.get(tool)?.[n] };
  };
  try {
    t = await launched(stage, agent, id, LAUNCH, "", ahead);
    if (ahead.length) {
      await until(() => made.has("wait"), "wait, at Filament");
      await meanwhile?.(t.runId);
    } else {
      let took = true;
      for (const c of calls) {
        const r = await into(...c);
        if (!r) {
          took = false;
          break;
        }
        await r.answer;
      }
      if (took && (await into("wait", WAIT))) await meanwhile?.(t.runId);
    }
  } finally {
    tools.call = was;
  }
  sub.open();
  return t.done;
}

/** Whether a request of the native loop's model answers a call: its newest message carries a tool's result. @param {any} call */
const answered = (call) => {
  const content = call.body?.messages?.at(-1)?.content;
  return Array.isArray(content) && content.some((/** @type {any} */ b) => b?.type === "tool_result");
};
/** What a fork that weighs the person's message is asked (agent/steer-fork.js), which tells its request from the loop's. */
const FORK_ASK = "The person's message, sent while the agent worked:";
/** What is still open, said where a sub-agent's change waited long in the turn (agent/still-open.js `openWords`). */
const MT04_WORDS = "A sub-agent's change still waits for you to apply it";
/** What is said of a file the agent read that changed since (agent/stale.js). */
const MT07_WORDS = "you read changed since — the developer";
/** The person's words that reach a coding agent bare: the word in them that shows they came. */
const MT18_WORDS = "PARITY-MT18: use the notes folder.";
/** The person's objection to the calls the agent just proposed, and what Filament's refusal of them says with it. */
const MT19_WORDS = "PARITY-MT19: not that file";
const MT19_SAID = "Not run: the developer objected before it ran";

/** @type {Record<string, Step>} */
export const STEPS = {
  // A second file changed with no checklist or task graph.
  async "mt-01"(stage, agent) {
    stage.brain(script([brainSays.call("w1", "write", { path: "mt01/a.txt", content: "a\n" }), brainSays.call("w2", "write", { path: "mt01/b.txt", content: "b\n" })]));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const session = agent === "native" ? (await turn(stage, id, "write a.txt and b.txt")).session : await nextStep(stage, agent, id, "~twoedits", { heard: "keep neither a checklist nor a task graph" });
    return stage.observe(agent, "mt-01", from, { main: [session] });
  },
  // A file changed outside every open task's writes while a task of its own runs: its graph put in place as its tasks
  // tool puts it (graph-runner `apply`, the agent's crew), then its edits.
  async "mt-02"(stage, agent) {
    const native = agent === "native";
    stage.brain(script([brainSays.call("w1", "write", { path: "mt02/a.txt", content: "a\n" }), brainSays.call("w2", "write", { path: "mt02/b.txt", content: "b\n" })]));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const graphs = /** @type {any} */ (stage.shim.app).graphs;
    graphs.apply(id, { action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer", writes: [native ? "mt02/a.txt" : "a.txt"] }] }, { crew: "agent" });
    graphs.apply(id, { action: "start", ids: ["t1"] }, { crew: "agent" });
    const session = native ? (await turn(stage, id, "write a.txt and b.txt")).session : await nextStep(stage, agent, id, "~twoedits", { heard: "which no open task's writes name" });
    return stage.observe(agent, "mt-02", from, { main: [session] });
  },
  // The same command fails three times in a row, nothing changed between.
  async "mt-03"(stage, agent) {
    const fails = { command: 'node -e "process.exit(1)"' };
    stage.brain(script([brainSays.call("b1", "bash", fails), brainSays.call("b2", "bash", fails), brainSays.call("b3", "bash", fails)]));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const session = agent === "native" ? (await turn(stage, id, "run it until it passes")).session : await nextStep(stage, agent, id, "~threefails", { heard: "failed a third time in a row" });
    return stage.observe(agent, "mt-03", from, { main: [session] });
  },
  // A sub-agent's change waits for its apply a long while inside a turn, nothing said of it: the long while is the
  // clock what is still open is weighed by run ahead once the turn began (`stillOpenAhead`). The change is the registry's
  // word of it, as nudge-parity-e2e.test.js has it: a sub-agent's run in a worktree of its own, its change counted and
  // left there, is the heavy way to it.
  async "mt-04"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const reg = /** @type {any} */ (stage.shim.app).subagents;
    const { openWork, get } = reg;
    reg.openWork = (/** @type {string} */ chain, /** @type {any} */ o) => (chain === id ? [{ id: "sa_parity04", description: "add export", running: false, files: 2 }] : openWork(chain, o));
    reg.get = (/** @type {string} */ sa) => (sa === "sa_parity04" ? { chainId: id, status: "done", endedAt: Date.now() - 3_600_000, work: { pending: 2, sig: "b1:h1" } } : get(sa));
    const long = () => stage.stillOpenAhead(WAITS_LONG_MS);
    try {
      stage.brain(script([() => (long(), brainSays.call("r1", "read", { path: "AGENTS.md" }))]));
      const session = agent === "native" ? (await turn(stage, id, "read on")).session : await nextStep(stage, agent, id, "", { between: long, heard: MT04_WORDS });
      return stage.observe(agent, "mt-04", from, { main: [session] });
    } finally {
      Object.assign(reg, { openWork, get });
      stage.stillOpenAhead(0);
    }
  },
  // Errors the chat's language server finds in a file the agent just wrote: the server warmed by a first ask, then the
  // write. A coding agent edits a file the server flags.
  async "mt-05"(stage, agent) {
    put(stage, "mt05/app.js", "export function main() {}\n");
    put(stage, "mt05/bad.js", "bad(); // ERROR: bad is not defined\n");
    const settings = { lsp: { servers: [{ name: "fake", command: NODE, args: [join(FIXTURES, "fake-lsp.mjs")], extensionToLanguage: { ".js": "javascript" } }] } };
    stage.brain(script([brainSays.call("s1", "lsp", { action: "symbols", path: "mt05/app.js" }), brainSays.call("w1", "write", { path: "mt05/new.js", content: "bad(); // ERROR: bad is not defined\n" })]));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings });
    const session = agent === "native" ? (await turn(stage, id, "write new.js")).session : await nextStep(stage, agent, id, agent === "codex" ? "~editfile mt05/bad.js" : "~editnative mt05/bad.js");
    return stage.observe(agent, "mt-05", from, { main: [session] });
  },
  // A background command prints a line the agent watches for and ends, and the time it set to come back comes: the
  // loop's command started with its watch, the come-back set as a restart keeps one (hands.js `keepComeBack`, its time a
  // moment ahead) — the come_back tool's time is a minute at least —, all three waiting for its next step. A coding
  // agent's commands go through Filament's background_command, whose end carries its output whole, so a watched line it shows
  // is not told again: a server, watched, prints its line and runs on, and a build ends, as the agent waits on its
  // sub-agent once the time it set to come back has come — the build's end in the wait's answer, the server's line and
  // the come-back where its next step can take them (Claude's hook after the wait).
  async "mt-06"(stage, agent) {
    const go = join(stage.root, "gates", `mt06-${agent}`);
    const built = join(stage.root, "gates", `mt06-${agent}-built`);
    /** A node one-liner that waits for `gate`, then prints `line` — and runs on, with `on`. @param {string} gate @param {string} line @param {boolean} [on] */
    const once = (gate, line, on = false) => `node -e "const f=require('fs');const t=setInterval(()=>{if(f.existsSync(process.argv[1])){clearInterval(t);console.log('${line}')${on ? ";setInterval(()=>{},1000)" : ""}}},20)" "${gate.replace(/\\/g, "/")}"`;
    // It prints its line and exits once the step lets it.
    const command = once(go, "BUILD READY");
    const sub = gate();
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: POOL });
    /** @type {any} */
    let done;
    try {
      if (agent === "native") {
        const owner = { session: id, agent: null };
        stage.brain(script([
          brainSays.call("b1", "bash_background", { command, watch: "BUILD READY", grace: 0.1 }),
          async () => {
            writeFileSync(go, "");
            keepComeBack(id, { id: "parity06", at: Date.now() + 50, setAt: Date.now() - 10 * 60_000, note: "look at the build" });
            await until(() => ["exit", "lines", "wake"].every((k) => peekShellExits(owner).some((x) => x.kind === k)), "the command's end, its watched line and the come-back");
            return brainSays.call("r1", "read", { path: "AGENTS.md" });
          },
        ]));
        done = await turn(stage, id, "build it in the background");
      } else {
        stage.brain(script([], { sub: async () => (await sub.promise, brainSays.words("SUB REPORT: two files.")) }));
        const owner = { session: id, agent: null };
        try {
          done = await waited(stage, agent, id, sub, {
            calls: [
              ["background_command", { command: once(go, "BUILD READY", true), description: "Serve it", watch: "BUILD READY" }],
              ["background_command", { command: once(built, "built"), description: "Build it" }],
            ],
            meanwhile: async () => {
              keepComeBack(id, { id: "parity06", at: Date.now() + 50, setAt: Date.now() - 10 * 60_000, note: "look at the build" });
              await until(() => peekShellExits(owner).some((x) => x.kind === "wake"), "the come-back");
              writeFileSync(go, "");
              await until(() => peekShellExits(owner).some((x) => x.kind === "lines"), "the server's watched line");
              writeFileSync(built, "");
            },
          });
        } finally {
          // The server runs on: its stop is nobody's to hear (hands.js `opBashKill`).
          for (const r of runningShellsOf(id)) await stopShell(r.id, owner).catch(() => {});
        }
      }
    } finally {
      // A command the step never got to let go ends all the same.
      writeFileSync(go, "");
      writeFileSync(built, "");
    }
    return stage.observe(agent, "mt-06", from, { main: [done.session] });
  },
  // A file the agent read changed under it — the person's edit — before its next step.
  async "mt-07"(stage, agent) {
    put(stage, "mt07/notes.txt", "one\n");
    const change = () => writeFileSync(join(stage.projDir, "mt07", "notes.txt"), "one\ntwo, the person's\n");
    stage.brain(script([brainSays.call("r1", "read", { path: "mt07/notes.txt" }), () => (change(), brainSays.call("r2", "read", { path: "mt05/app.js" }))]));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    // Codex reads the file with its shell, a command that names what it reads.
    const reads = agent === "codex" ? "~readfile mt07/notes.txt" : "~readslashed mt07/notes.txt";
    // The person's change comes after Filament saw the file as the agent read it: a coding agent's read is seen once its
    // call ended, a look that takes a moment more (acp-turn.js `sightingsTaken`).
    const later = async () => {
      await /** @type {any} */ (stage.shim.app).sightingsTaken(id);
      change();
    };
    const session = agent === "native" ? (await turn(stage, id, "read the notes")).session : await nextStep(stage, agent, id, reads, { after: [agent === "codex" ? "rf_mt07_notes_txt" : "rs1"], between: later, heard: MT07_WORDS });
    return stage.observe(agent, "mt-07", from, { main: [session] });
  },
  // The agent's work reaches a subfolder with an instruction file of its own.
  async "mt-08"(stage, agent) {
    put(stage, "mt08/AGENTS.md", "PARITY-FOLDER: use the ui kit here.\n");
    put(stage, "mt08/app.js", "export const app = 1;\n");
    stage.brain(script([brainSays.call("r1", "read", { path: "mt08/app.js" })]));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const session = agent === "native" ? (await turn(stage, id, "read the ui")).session : await nextStep(stage, agent, id, agent === "codex" ? "~readfile mt08/app.js" : "~readslashed mt08/app.js");
    return stage.observe(agent, "mt-08", from, { main: [session] });
  },
  // A background sub-agent's report, whole, as the agent waits for it — and Filament's agent tool's answer on the way.
  async "mt-09"(stage, agent) {
    const sub = gate();
    stage.brain(script([brainSays.call("a1", "agent", LAUNCH), brainSays.call("w1", "wait", { seconds: 30 })], { sub: async () => (await sub.promise, brainSays.words("SUB REPORT: two files.")) }));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: POOL });
    /** @type {any} */
    let done;
    if (agent === "native") {
      const t = await stage.start(id, "map it in the background, then wait");
      await until(async () => (await stage.events(t.runId)).some((e) => e.type === "tool-start" && e.name === "wait"), "the loop's wait");
      sub.open();
      done = await t.done;
    } else done = await waited(stage, agent, id, sub);
    return stage.observe(agent, "mt-09", from, { main: [done.session] });
  },
  // A background sub-agent's report lands while the agent works: sealed, its line at the next step.
  async "mt-10"(stage, agent) {
    const sub = gate();
    /** @type {string} */
    let chat = "";
    const reported = () => until(async () => (await (await stage.shim.api(`/api/sessions/${encodeURIComponent(chat)}/subagents`)).json()).subagents?.some((/** @type {any} */ s) => s.status === "done"), "the sub-agent's report");
    stage.brain(script([brainSays.call("a1", "agent", LAUNCH), async () => (sub.open(), await reported(), brainSays.call("r1", "read", { path: "mt17/seed.txt" }))], { sub: async () => (await sub.promise, brainSays.words("SUB REPORT: two files.")) }));
    const from = stage.mark(agent);
    chat = await stage.open(agent, { settings: POOL });
    const session = agent === "native" ? (await turn(stage, chat, "map it in the background, and read on")).session : await nextStep(stage, agent, chat, "", { launch: true, between: async () => (sub.open(), await reported()), heard: "sealed — from" });
    return stage.observe(agent, "mt-10", from, { main: [session] });
  },
  // The person's words while a task of the agent's own runs: what came cuts into it.
  async "mt-11"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const graphs = /** @type {any} */ (stage.shim.app).graphs;
    graphs.apply(id, { action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer" }] }, { crew: "agent" });
    graphs.apply(id, { action: "start", ids: ["t1"] }, { crew: "agent" });
    const session = await personSays(stage, agent, id, { kind: "note", text: "Also fix the docs.", from: "chat" }, "this came while you are on");
    return stage.observe(agent, "mt-11", from, { main: [session] });
  },
  // The person applies a sub-agent's change from the page while the agent works: a sub-agent the page launched wrote a
  // file in a worktree of its own, and its change waits; the apply goes in as the agent's step runs.
  async "mt-12"(stage, agent) {
    const path = `mt12/${agent}.txt`;
    stage.brain(script([], { sub: (call) => (answered(call) ? brainSays.words("WROTE IT") : brainSays.call("sw1", "write", { path, content: "made\n" })) }));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: POOL });
    const subs = `/api/sessions/${encodeURIComponent(id)}/subagents`;
    const r = await stage.shim.api(subs, { method: "POST", body: { prompt: `Write ${path}.`, description: "Writer", deliver: false } });
    if (r.status !== 200) throw new Error(`the page's launch: ${r.status} ${await r.text()}`);
    const sa = String((await r.json()).subagent.id);
    await until(async () => (await (await stage.shim.api(subs)).json()).subagents?.some((/** @type {any} */ s) => s.id === sa && s.status === "done" && s.work?.pending > 0), "the sub-agent's change, waiting");
    const apply = async () => {
      const a = await stage.shim.api(`${subs}/${sa}/apply`, { method: "POST", body: {} });
      if (a.status !== 200) throw new Error(`the page's apply: ${a.status} ${await a.text()}`);
    };
    stage.brain(script([async () => (await apply(), brainSays.call("r1", "read", { path: "AGENTS.md" }))]));
    const session = agent === "native" ? (await turn(stage, id, "read on")).session : await nextStep(stage, agent, id, "", { between: apply, heard: "read again before you edit" });
    return stage.observe(agent, "mt-12", from, { main: [session] });
  },
  // A shell sleep while a background sub-agent of the agent's runs: the loop's, at the call. A coding agent's own
  // shell's sleep, in the turn its launch holds: put to Filament as its permission (its fake's `~permbash`; Antigravity's
  // run_command, asked as agy asks before every command, `~agyrun`), or Codex's command run with its hooks around it
  // (`~shell`), which Codex asks no approval of where its sandbox runs it. An agent with no hook of Filament's before its
  // calls asks to run it after the launch, as its prompt says (`ASKS`): its sub-agent is let go once that ask was answered.
  async "mt-15"(stage, agent) {
    const sub = gate();
    stage.brain(script([brainSays.call("a1", "agent", LAUNCH), brainSays.call("s1", "bash", { command: "sleep 30" }), brainSays.call("w1", "wait", { seconds: 30 })], { sub: async () => (await sub.promise, brainSays.words("SUB REPORT: two files.")) }));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: POOL });
    const native = agent === "native";
    const asks = ASKS.has(scriptOf(agent));
    let t;
    try {
      t = native ? await stage.start(id, "map it in the background, and sleep meanwhile") : await launched(stage, agent, id, LAUNCH, asks ? "~askbash sleep 30" : "");
      const { runId } = t;
      if (native) await until(async () => (await stage.events(runId)).some((e) => e.type === "tool-start" && e.name === "wait"), "the loop's wait");
      else {
        if (!asks) {
          const sleeps = agent === "codex" ? "~shell sleep 30" : agent === "antigravity" ? "~agyrun sleep 30" : "~permbash sleep 30";
          const r = await stage.steer(runId, { kind: "note", text: sleeps, from: "harness" });
          if (r.status !== 200) throw new Error(`the sleep was not taken (${r.status}): ${JSON.stringify(r.body)}`);
        }
        // The prompt can arrive well before the command. Hold the worker through the decision, whatever it is.
        await until(async () => (await stage.events(runId)).some((e) => e.type === "tool-end" && e.name?.toLowerCase() === "bash"), "the sleep's command to end");
      }
    } finally {
      sub.open();
    }
    const done = await t.done;
    return stage.observe(agent, "mt-15", from, { main: [done.session] });
  },
  // A sub-agent of the loop's runs git in the workspace Filament gave it, a patch of the folder, which moves to a git
  // worktree for it. A coding agent has no such step: a sub-agent it launches through Filament runs as a coding agent
  // in a worktree from the start (workspace-kind.js, rule 5), or on Filament's loop, the native loop's column.
  async "mt-16"(stage, agent) {
    if (agent !== "native") return [];
    const top = { description: "Find the top", prompt: "Say where the repository's top is.", run_in_background: false };
    stage.brain(script([brainSays.call("a1", "agent", top)], { sub: (call) => (answered(call) ? brainSays.words("SUB REPORT: the top.") : brainSays.call("b1", "bash", { command: "git rev-parse --show-toplevel" })) }));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const done = await turn(stage, id, "have a sub-agent find the top");
    return stage.observe(agent, "mt-16", from, { main: [done.session] });
  },
  // The person's message while the agent works.
  async "mt-18"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const session = await personSays(stage, agent, id, { kind: "note", text: MT18_WORDS, from: "chat" }, MT18_WORDS);
    return stage.observe(agent, "mt-18", from, { main: [session] });
  },
  // The person's objection to the calls the model just proposed. Antigravity's reaches the next command it asks to run
  // (agy asks before every one): its model proposes it once the objection waits (`~agyrun ~tick`), and its turn, ended at
  // the refusal, goes on with the developer's words. Another agent with no hook of Filament's before its calls hears it
  // at its next ask (`ASKS`): a command after a call of Filament's tools, which waits at its gate as the objection comes.
  async "mt-19"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const veto = { kind: "veto", text: MT19_WORDS, from: "chat" };
    if (ASKS.has(scriptOf(agent))) {
      const session = await nextStep(stage, agent, id, "~askbash rm -rf build", { between: async (runId) => {
        const r = await stage.steer(runId, veto);
        if (r.status !== 200) throw new Error(`the objection was not taken (${r.status}): ${JSON.stringify(r.body)}`);
      } });
      return stage.observe(agent, "mt-19", from, { main: [session] });
    }
    if (agent === "antigravity") {
      const prompt = "~agyrun ~tick rm -rf build";
      const t = await stage.start(id, prompt);
      // Its model proposes nothing before the tick: the turn is at work once its prompt reached agy. Where the step
      // fails, the stage stops the turn (`runStep`), whose wait would take the next step's tick.
      await until(() => stage.observe(agent, "", from).some((o) => (o.text || "").includes(prompt)), "the prompt, at the agent");
      const r = await stage.steer(t.runId, veto);
      if (r.status !== 200) throw new Error(`the objection was not taken (${r.status}): ${JSON.stringify(r.body)}`);
      stage.gate(agent, "agyrun");
      return stage.observe(agent, "mt-19", from, { main: [(await t.done).session] });
    }
    const session = await personSays(stage, agent, id, veto);
    return stage.observe(agent, "mt-19", from, { main: [session] });
  },
  // The person's message while the agent works, weighed aside (the page's weigh): a fork of the turn reads it and
  // writes the agent a letter, which the agent opens. The loop's replies say what they read from the provider's cache,
  // so a fork pays; the fork, on the loop's own system prompt, is told by what it is asked. Claude Code's is weighed by a
  // fork of its session (k16): its call read its cache (`~cached`), and its fork's verdict asks for more work (`~more`),
  // its letter sealed for Claude, which Filament wakes it with; its fake opens it with Filament's envelope tool at its
  // next prompt, as the loop's script opens its own. Any other coding agent's turn weighs no note: it goes in as one.
  async "mt-20"(stage, agent) {
    const said = { kind: "note", text: "Read the docs folder too.", from: "chat", weigh: true };
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    // Claude's session and Codex's thread fork (k16): the fork's letter, opened at the next turn, says it.
    if (agent === "claude-code" || agent === "codex") {
      const t = await stage.start(id, agent === "codex" ? "~hooked ~cached" : "~cached ~queue");
      await until(async () => (await stage.events(t.runId)).some((e) => e.type === "round-cache"), "its call, read from its cache");
      await stage.steer(t.runId, { ...said, text: `${said.text} ~more` });
      await until(async () => (await stage.events(t.runId)).some((e) => e.type === "steer-aside" && e.as !== "weighing"), "the fork's verdict");
      for (const g of agent === "codex" ? ["done"] : ["q1", "q2", "end"]) stage.gate(agent, g);
      const first = (await t.done).session;
      const opened = await stage.start(id, `~mcpcall envelope ${JSON.stringify({ count: 1 })}`);
      return stage.observe(agent, "mt-20", from, { main: [first, (await opened.done).session] });
    }
    // What reaches another coding agent at its next step is the person's words, where its way in takes them.
    if (agent !== "native") return stage.observe(agent, "mt-20", from, { main: [await personSays(stage, agent, id, said, said.text)] });
    /** A call whose reply read the conversation from the provider's cache. @param {string} callId @param {string} name @param {any} input */
    const cached = (callId, name, input) => anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [{ type: "tool_use", id: callId, name, input }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 } });
    /** @type {(runId: string) => void} */
    let ran = () => {};
    const run = /** @type {Promise<string>} */ (new Promise((r) => (ran = r)));
    const loop = script([
      cached("r1", "read", { path: "AGENTS.md" }),
      async () => {
        const runId = await run;
        await stage.steer(runId, said);
        await until(async () => (await stage.events(runId)).some((e) => e.type === "steer-aside" && e.as !== "weighing"), "the fork's verdict");
        return cached("r2", "read", { path: "AGENTS.md" });
      },
      cached("e1", "envelope", { count: 1 }),
    ]);
    stage.brain((call) => (call.kind === "anthropic" && JSON.stringify(call.body?.messages?.at(-1) ?? "").includes(FORK_ASK) ? brainSays.words("Verdict: work\nLetter: The person wants the docs read too: take them after this.") : loop(call)));
    const t = await stage.start(id, "read on");
    ran(t.runId);
    return stage.observe(agent, "mt-20", from, { main: [(await t.done).session] });
  },
  // A watcher's guidance into the chat it reviews, as the watcher's guidance reaches a running turn (app/watchers/
  // guidance.js: its words under its title, from the watcher).
  async "mt-21"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const session = await personSays(stage, agent, id, { kind: "note", text: "Run the tests before you go on.", from: "watcher", title: "Reviewer" }, "a watcher the person switched on to review this chat");
    return stage.observe(agent, "mt-21", from, { main: [session] });
  },
  // The person overrules what a saved agent the chat's agent consulted answered (its card's Overrule): the note names
  // whose answer, as the page finds it in the registry.
  async "mt-22"(stage, agent) {
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const session = await personSays(stage, agent, id, { kind: "note", text: "Ship it today, not Friday.", from: "chat", overrules: [{ agentId: "sa_parity22", exchange: 1, name: "PM" }] }, "the developer overrules");
    return stage.observe(agent, "mt-22", from, { main: [session] });
  },
  // A long stretch of steps with no word to the person: the loop's eight reads, past its five (agentLoop.quietSteps), a
  // coding agent's six runs, a step each (the fakes' `~quietruns`), which Filament counts off its updates.
  async "mt-23"(stage, agent) {
    stage.brain(script(Array.from({ length: 8 }, (_, i) => brainSays.call(`r${i + 1}`, "read", { path: "AGENTS.md" }))));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const session = agent === "native" ? (await turn(stage, id, "look around")).session : await nextStep(stage, agent, id, "~quietruns 6");
    return stage.observe(agent, "mt-23", from, { main: [session] });
  },
  // A checklist left stale while other work goes on: its first item still doing, its second pending, as three files are
  // written (core/drift.js STALE_FILES). A coding agent's edits are told it once its turn hears the sign (k11).
  async "mt-24"(stage, agent) {
    const items = [{ text: "Write a.txt", status: "doing" }, { text: "Write b.txt", status: "pending" }];
    stage.brain(script([brainSays.call("p1", "plan", { items }), ...["a", "b", "c"].map((f, i) => brainSays.call(`w${i + 1}`, "write", { path: `mt24/${f}.txt`, content: `${f}\n` })), brainSays.call("r1", "read", { path: "AGENTS.md" })]));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    if (agent !== "native") await turn(stage, id, `~mcpcall checklist ${JSON.stringify({ items })}`);
    const session = agent === "native" ? (await turn(stage, id, "write a.txt, b.txt and c.txt")).session : await nextStep(stage, agent, id, "~threeedits", { heard: STALE_MARK });
    return stage.observe(agent, "mt-24", from, { main: [session] });
  },
  // The person's post-tool hook on the agent's read: what it says rides the call's result. Codex has no read tool of its
  // own: the hook is on the command it reads with, as Filament names it (plugin-hooks.js `filamentCall`).
  async "mt-17"(stage, agent) {
    put(stage, "mt17/seed.txt", "seed\n");
    stage.brain(script([brainSays.call("r1", "read", { path: "mt17/seed.txt" })]));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { hooks: [{ on: "post-tool", tool: agent === "codex" ? "bash" : "read", command: HOOK }] } });
    const session = agent === "native" ? (await turn(stage, id, "read the seed")).session : await nextStep(stage, agent, id, agent === "codex" ? "" : "~readslashed mt17/seed.txt");
    return stage.observe(agent, "mt-17", from, { main: [session] });
  },
};

/** @param {Stage} stage @returns {Record<string, Probe>} */
export const probes = (stage) => (void stage, {
  "MT-01": { step: "mt-01", marker: "[Filament: this work has more than one step — you changed a second file" },
  "MT-02": { step: "mt-02", marker: "which no open task's writes name" },
  "MT-03": { step: "mt-03", marker: "failed a third time in a row, and nothing Filament saw changed between them" },
  "MT-04": { step: "mt-04", marker: MT04_WORDS },
  "MT-05": { step: "mt-05", marker: /The language server (finds|found) / },
  // Each of the three: the command's end — the loop's shell, a coding agent's command —, the line it watched for, and
  // the come-back.
  "MT-06": { step: "mt-06", every: [[/\[Filament: background shell [^\n]* exited with code/, "[Filament: your background command"], "printed a line you watch for", "[Filament: the time you set has come"] },
  "MT-07": { step: "mt-07", marker: MT07_WORDS, own: "files.changeNoticedMidTurn" },
  "MT-08": { step: "mt-08", marker: '<folder-instructions file="mt08/AGENTS.md">' },
  "MT-09": { step: "mt-09", marker: "\n\nIts report:\nSUB REPORT: two files." },
  "MT-10": { step: "mt-10", marker: "sealed — from your background sub-agent" },
  "MT-11": { step: "mt-11", marker: "[Filament: this came while you are on" },
  "MT-12": { step: "mt-12", marker: "read again before you edit" },
  // Filament's agent tool answers a background launch in its words: how its report comes, and never to sleep or poll.
  "MT-14": { step: "mt-09", marker: "call wait — never sleep or poll" },
  "MT-15": { step: "mt-15", marker: "Not run: this command only sleeps" },
  "MT-16": {
    step: "mt-16",
    marker: "[Filament: your workspace became a git worktree",
    na: (ctx) => (ctx.agent === "native" ? null : "a sub-agent it launches through Filament runs as a coding agent in a git worktree from the start (workspace-kind.js, rule 5), or on Filament's loop, which the native loop's column covers"),
  },
  "MT-17": { step: "mt-17", marker: /\[hook [^\n]*: saw post-tool of (read|bash)\]/ },
  // The person's words reach Claude, Codex and Antigravity bare: the words themselves show they came.
  "MT-18": { step: "mt-18", marker: MT18_WORDS },
  // The objection refuses the calls it reached in the developer's words: the loop's own refusal, and a coding agent's
  // through its hook before a call — Filament's refusal there, as the loop's is, quoting the developer's words as theirs.
  "MT-19": {
    step: "mt-19",
    test: (seen, ctx) => {
      const native = ctx.agent === "native";
      const said = seen.filter((o) => (o.text || "").includes(MT19_SAID) && (o.text || "").includes(MT19_WORDS));
      /** @type {string[]} */
      const instead = [];
      for (const o of said) {
        const r = readingOf(o.boundary, { native, record: ctx.record, event: o.event });
        if (r.reaches && r.channel === "refusal") return { met: true, why: native || o.boundary !== "hook" ? "on refusal" : `on refusal, through its ${o.event} hook: the developer's words, quoted as theirs` };
        // Where its own program ended its turn at the refusal (Antigravity's), the prompt that carried it on.
        if (r.reaches && r.channel === "turn-end" && ctx.item?.channels.includes("turn-end")) return { met: true, why: "on the prompt that carried its turn on past the refused call: the developer's words, quoted as theirs" };
        instead.push(r.reaches ? `on ${r.channel}, which it may not ride` : `at ${o.boundary}, but ${r.why}`);
      }
      return { met: false, why: instead.length ? `sent ${[...new Set(instead)].join("; ")}` : seen.length ? "never sent" : "nothing seen in step mt-19" };
    },
  },
  // A fork weighs the note where the agent's program forks a session beside its running turn (Claude's, Codex's thread);
  // one whose program declares no fork (agy 1.5.15's session capabilities) is out of reach, and the judge says so: its
  // note goes in as the person's words (MT-18).
  "MT-20": {
    step: "mt-20",
    test: (seen, ctx) => {
      if (!ctx.item) throw new Error("MT-20's test is handed its item");
      const r = judge(ctx.item, { step: "mt-20", marker: "While you worked, the person wrote" }, seen, ctx);
      if (r.result === "met") return { met: true, why: r.why };
      const caps = ctx.agent === "native" ? null : trait(ctx.record, "acp.sessionCapabilities");
      const unforked = Array.isArray(caps) && !caps.includes("fork");
      return { met: false, why: unforked ? `${r.why}: out of reach — ${ctx.record ? `${ctx.record.agent}@${ctx.record.version}` : ctx.agent} declares no session fork (its session capabilities: ${caps.join(", ")}), so no fork can weigh the note beside its turn, which takes it as the person's words` : r.why };
    },
  },
  "MT-21": { step: "mt-21", marker: "a watcher the person switched on to review this chat" },
  "MT-22": { step: "mt-22", marker: "[Filament: the developer overrules PM's answer" },
  // A stretch of steps with no words to the person (core/quiet.js). Claude Code's own program says it to its model in
  // its own words (its silent-turn reminder) on some of its models, by a probe's record (scripts/parity-probe.mjs
  // `reminders`): Filament's words count where its session holds that off, so the model is told once.
  "MT-23": { step: "mt-23", marker: QUIET_MARK, own: "context.silentTurnReminder", ownOff: "context.silentTurnReminderOff" },
  "MT-24": { step: "mt-24", marker: STALE_MARK },
});

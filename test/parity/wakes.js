// @ts-check
// Turns Filament starts by itself, compaction, the agent's questions to the person, and the tool calls Filament refuses,
// asks about or cleans (the contract's WK and CP items, TL-14 and TL-16 to TL-18), for the conformance harness: each
// step brings an item about on a chat of its own,
// and its probe finds what reached the agent. A wake is read from the mark taken once the person's last turn ended
// (`wakeFrom`): the first turn Filament starts after it is its own, so each step brings about one such turn. The last
// step restarts Filament, which the stage does once per agent.
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cancelComeBack, comeBackOf, endChatShells, keepComeBack } from "../../src/adapters/tools/hands.js";
import { readingOf } from "../../src/core/parity/harness.js";
import { trait } from "../../src/core/parity/traits.js";
import { routineFields } from "../../src/core/routines.js";
import { newGoal } from "../../src/services/memory/goal.js";
import { until } from "../helpers/wait.js";
import { brainSays, script } from "./stage.js";

/** @typedef {import("../../src/core/parity/harness.js").Probe} Probe */
/** @typedef {import("../../src/core/parity/harness.js").Observation} Observation */
/** @typedef {import("../../src/core/parity/harness.js").JudgeContext} JudgeContext */
/** @typedef {import("./stage.js").Stage} Stage */
/** @typedef {import("./stage.js").Step} Step */
/** @typedef {import("./stage.js").AgentId} AgentId */

/** A turn that must end well. @param {Stage} stage @param {string} id @param {string} content @param {Record<string, unknown>} [extra] */
const turn = async (stage, id, content, extra) => {
  const r = await stage.say(id, content, extra);
  if (r.status !== 200) throw new Error(`a turn of ${id} failed (${r.status}): ${r.text}`);
  return r;
};

/**
 * A turn sent past the stage's own, which reads none of it as its: another chat's, or a command Filament answers alone.
 * @param {Stage} stage @param {string} id @param {string} content
 */
const untracked = async (stage, id, content) => {
  const r = await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
  if (r.status !== 200) throw new Error(`a turn of ${id} failed (${r.status}): ${await r.text()}`);
  await r.text();
};

/**
 * The person's Compact on the page: whether Filament compacted. It refuses (409) a summary that leaves the chat no
 * smaller — a fake's says back all it heard — after the summary was asked for.
 * @param {Stage} stage @param {string} id
 */
const compact = async (stage, id) => {
  const r = await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/compact`, { method: "POST", body: {} });
  const text = await r.text();
  if (r.status !== 200 && r.status !== 409) throw new Error(`the compaction of ${id}: ${r.status} ${text}`);
  return r.status === 200;
};

/** The person's words that call one of Filament's tools: the native model's call is scripted apart. @param {string} tool @param {any} input */
const mcp = (tool, input) => `~mcpcall ${tool} ${JSON.stringify(input)}`;

/**
 * A file the step opens by hand, outside the project: a command waits for it. Named with forward slashes, so a
 * Windows path's backslashes are no escapes in the command's line. @param {Stage} stage @param {string} name
 */
const gateFile = (stage, name) => join(stage.root, "gates", `cmd-${name}`).replace(/\\/g, "/");
/** A command that runs until its gate is there, then exits 0. @param {string} gate */
const heldBy = (gate) => `node -e "const fs=require('fs');setInterval(()=>fs.existsSync('${gate}')&&process.exit(0),50)"`;
/** A command that prints READY once its gate is there, and runs on. @param {string} gate */
const readyAt = (gate) => `node -e "const fs=require('fs');const t=setInterval(()=>{if(fs.existsSync('${gate}')){clearInterval(t);console.log('READY');setInterval(()=>{},1000)}},50)"`;

/**
 * Whether a turn of the transcript carried a command's end: of what rode with it from the shells (`shellExits`), more
 * than a watch's lines, a come-back's note, Filament's check-in and the person's Cancel. @param {any} t
 */
const ended = (t) => (t.shellExits || 0) > (t.shellWatch || 0) + (t.shellWake || 0) + (t.shellIdle || 0) + (t.shellCancel || 0);

/** A chat's transcript, as the page reads it. @param {Stage} stage @param {string} id @returns {Promise<any>} */
const transcriptOf = async (stage, id) => (await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json();

/**
 * The agent sessions a chat's turns ran in — those the stage sent and those Filament started —, from each turn's record.
 * @param {Stage} stage @param {string} id @returns {Promise<string[]>}
 */
async function sessionsOf(stage, id) {
  const t = await transcriptOf(stage, id);
  /** @type {Set<string>} */
  const out = new Set();
  for (const x of t.turns || [])
    for (const run of new Set([x.runId, ...(x.requestIds || [])].filter(Boolean))) {
      const rec = /** @type {any} */ (await stage.shim.record(String(run)).catch(() => null));
      if (rec?.acp?.sessionId) out.add(String(rec.acp.sessionId));
    }
  return [...out];
}

/**
 * A chat on an agent whose first turn ended, and the mark of where Filament's own turns begin after it. `checksIn`: the
 * step brings Filament's idle check-in about (`stage.checksIn`).
 * @param {Stage} stage @param {AgentId} agent @param {string} content @param {Record<string, unknown>} [more]
 * @param {{ checksIn?: boolean }} [o]
 */
const firstTurn = async (stage, agent, content, more = {}, { checksIn = false } = {}) => {
  const id = await stage.open(agent, more);
  if (checksIn) stage.checksIn(id);
  await turn(stage, id, content);
  return { id, woke: stage.mark(agent) };
};

/** What a wake step saw: everything since `from`, Filament's turn read from `woke`. @param {Stage} stage @param {AgentId} agent @param {string} step @param {import("./stage.js").Mark} from @param {import("./stage.js").Mark} woke @param {string} id */
const seenOf = async (stage, agent, step, from, woke, id) => stage.observe(agent, step, from, { main: await sessionsOf(stage, id), wakeFrom: woke });

/** The native model answers each call of a chat in a word, its sub-agents with a report. */
const quiet = () => script([]);

/** Work the native model reports at length: a chat its summary makes smaller. */
const WORK = `Read the folder: ${"the parser reads its tokens one by one and keeps where each began. ".repeat(80)}`;
/** The native model answers each turn with that work. */
const worked = () => script([brainSays.words(WORK), brainSays.words(WORK), brainSays.words(WORK)]);

/** The words of the report owed across the restart. */
const OWED = "SUB REPORT: owed across the restart.";
/** How Filament tells the agent the turn it goes on with was cut (resume-cut.js `RESUME_LINE`). */
const RESUMED = "Filament restarted while your last turn was running";
/** A secret's shape (sk-…) that the chat's redaction names: built apart, so no command that prints it carries it whole. */
const SECRET = ["sk-parity", "4f9c2e7a1b"].join("");
/** The words the person's Deny gives. */
const DENIED = "PARITY-DENY: keep the build as it is";

/** @type {Record<string, Step>} */
export const STEPS = {
  // A background command that ends after the turn: its gate opens once the turn ended, before Filament's check-in.
  async "wk-01"(stage, agent) {
    const gate = gateFile(stage, `wk-01-${agent}`);
    const command = heldBy(gate);
    stage.brain(script([brainSays.call("bg1", "bash_background", { command, grace: 0.1 }), brainSays.words("Started; waiting on it.")]));
    const from = stage.mark(agent);
    const { id, woke } = await firstTurn(stage, agent, agent === "native" ? "start the build" : mcp("background_command", { command, description: "the build" }));
    writeFileSync(gate, "");
    await stage.turnWith(id, ended, "the command's end");
    return seenOf(stage, agent, "wk-01", from, woke, id);
  },
  // A command that prints the line it watches for after the turn: the native loop's bash_background and a coding agent's
  // background_command each name the watch, and what comes first is read.
  async "wk-02"(stage, agent) {
    const gate = gateFile(stage, `wk-02-${agent}`);
    const command = readyAt(gate);
    stage.brain(script([brainSays.call("bg1", "bash_background", { command, watch: "^READY", grace: 0.1 }), brainSays.words("Started; watching it.")]));
    const from = stage.mark(agent);
    const { id, woke } = await firstTurn(stage, agent, agent === "native" ? "start the server" : mcp("background_command", { command, description: "the server", watch: "^READY" }));
    writeFileSync(gate, "");
    try {
      await stage.turnWith(id, (t) => t.shellWatch > 0, "the watched line");
    } finally {
      await endChatShells(id);
    }
    return seenOf(stage, agent, "wk-02", from, woke, id);
  },
  // The agent sets its come-back; its time is made to come now through the real timer (hands.js `keepComeBack`): the
  // tool's least wait is a minute.
  async "wk-03"(stage, agent) {
    const back = { seconds: 600, note: "look at CI" };
    stage.brain(script([brainSays.call("cb1", "come_back", back), brainSays.words("I'll come back to it.")]));
    const from = stage.mark(agent);
    const { id, woke } = await firstTurn(stage, agent, agent === "native" ? "come back later" : mcp("come_back", back));
    const set = comeBackOf(id);
    // A come-back Filament refused to set comes at no time: the probe says so.
    if (set) {
      cancelComeBack(id);
      keepComeBack(id, { id: `wake_parity_${agent}`, at: Date.now() + 100, setAt: Date.now() - back.seconds * 1000, note: set.note });
      await stage.turns(id, 2);
    }
    return seenOf(stage, agent, "wk-03", from, woke, id);
  },
  // The turn ends with its command running: Filament's check-in comes after a minute (400 ms on the stage).
  async "wk-04"(stage, agent) {
    const command = heldBy(gateFile(stage, `wk-04-${agent}`));
    stage.brain(script([brainSays.call("bg1", "bash_background", { command, grace: 0.1 }), brainSays.words("Started; waiting on it.")]));
    const from = stage.mark(agent);
    const { id, woke } = await firstTurn(stage, agent, agent === "native" ? "start the build" : mcp("background_command", { command, description: "the build" }), {}, { checksIn: true });
    try {
      await stage.turnWith(id, (t) => t.shellIdle > 0, "Filament's check-in");
    } finally {
      await endChatShells(id);
    }
    return seenOf(stage, agent, "wk-04", from, woke, id);
  },
  // The person's own sub-agent, launched from the page after the turn, on the native model: its report comes back.
  async "wk-05"(stage, agent) {
    stage.brain(quiet());
    const from = stage.mark(agent);
    const { id, woke } = await firstTurn(stage, agent, "hello", { settings: { subagents: { pool: [{ model: "brain-model", seats: 4 }], worktree: false } } });
    const r = await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`, { method: "POST", body: { prompt: "audit the folder", description: "Audit" } });
    if (r.status !== 200) throw new Error(`the sub-agent of ${id}: ${r.status} ${await r.text()}`);
    await stage.turns(id, 2);
    return seenOf(stage, agent, "wk-05", from, woke, id);
  },
  // The agent suggests two of its tasks to run side by side on the card; the person's Ignore on the page answers it.
  async "wk-06"(stage, agent) {
    const add = {
      action: "add",
      goal: "Ship the docs",
      tasks: [
        { id: "a", name: "Write the guide", writes: ["guide.md"], steps: ["write the guide"] },
        { id: "b", name: "Write the changelog", writes: ["changes.md"], steps: ["write the changelog"] },
      ],
    };
    const side = { action: "parallel", ids: ["a", "b"] };
    stage.brain(script([brainSays.call("t1", "tasks", add), brainSays.call("t2", "tasks", side), brainSays.words("Suggested them.")]));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    if (agent === "native") await turn(stage, id, "plan the docs");
    else for (const input of [add, side]) await turn(stage, id, mcp("tasks", input));
    const woke = stage.mark(agent);
    // The card the page draws after the turn, from the chat's transcript. None where Filament refused the suggestion:
    // nothing is answered, and the probe says so.
    const had = (await stage.turns(id, 1)).turns.length;
    const card = await until(async () => (await transcriptOf(stage, id)).boundaries?.find((/** @type {any} */ b) => b.type === "side") || null, "the card after the turn", { timeoutMs: 5_000 }).catch(() => null);
    if (card) {
      const r = await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/graph/side-offer/ignore`, { method: "POST", body: { at: card.at } });
      if (r.status !== 200) throw new Error(`the card's Ignore in ${id}: ${r.status} ${await r.text()}`);
      await stage.turns(id, had + 1);
    }
    return seenOf(stage, agent, "wk-06", from, woke, id);
  },
  // Another chat's agent writes to this one, which the person tagged there. The writer runs on another fake, its turn
  // sent past the stage's own, so nothing of it is read as this agent's.
  async "wk-07"(stage, agent) {
    stage.brain(quiet());
    const from = stage.mark(agent);
    const { id, woke } = await firstTurn(stage, agent, "hello");
    const writer = await stage.open(agent === "acp" ? "grok-build" : "acp");
    const letter = { to: id, subject: "A question", text: "Is 7 prime?" };
    await untracked(stage, writer, `[The other chat](chat:${id}) ${mcp("envelope", letter)}`);
    await stage.turns(id, 2);
    return seenOf(stage, agent, "wk-07", from, woke, id);
  },
  // The person accepts a goal its estimate sized: its first round starts as the command's answer ends. The goal and its
  // estimate are set in process, as the recipe sets them (the estimate is a model call of its own). The model's reply
  // says it waits, so no round follows; the chat is stopped after it all the same.
  async "wk-08"(stage, agent) {
    stage.brain((call) => (call.kind === "anthropic" ? brainSays.words("A first step toward it.\n\n[goal: waiting]") : undefined));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    const slice = "PARITY-ROUND: the lexer ships";
    /** @type {any} */ (stage.shim.app.memory).setGoal(id, { ...newGoal(slice, { now: Date.now() }), slice, estimate: { sizeClass: "days", achievableSlice: slice, assumptions: [], firstStep: "read it", at: Date.now(), model: "m", requestId: null } });
    // The command is answered by Filament alone, and its round begins as that answer ends — before the stage could mark
    // it: it goes past the stage's turns, so the round is read as the first turn after it, Filament's own.
    const woke = stage.mark(agent);
    await untracked(stage, id, "/goal accept");
    try {
      await stage.turns(id, 2);
    } finally {
      await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    }
    return seenOf(stage, agent, "wk-08", from, woke, id);
  },
  // A watcher the project's other chat proposed, of this chat, guides it while it is at rest. The proposal, its switch
  // and the guidance are made in process, as the recipe makes them — the calls the lead's own tools make, whose
  // proposal waits for the person to switch it on.
  async "wk-10"(stage, agent) {
    stage.brain(quiet());
    const from = stage.mark(agent);
    const lead = await stage.open("native");
    const app = /** @type {any} */ (stage.shim.app);
    const project = String(app.memory.archive.getChain(lead)?.project_id || "");
    app.spaces.make(project);
    const { id, woke } = await firstTurn(stage, agent, "hello");
    const f = routineFields({ title: "Supervisor", text: "Read its turn.", model: "agent/brain-model", wakes: "chat", guides: true, trigger: { kind: "shell", chat: id } }, { create: true });
    if (!f.ok) throw new Error(`the watcher's fields: ${JSON.stringify(f)}`);
    const w = app.spaces.routinePropose(project, f.fields, { chain: lead, byName: "Lead", model: "agent/brain-model", nameOf: () => "Lead" });
    app.spaces.routineOn(project, w.id);
    const sent = await app.guidance.send({ project, from: lead, id: w.id, text: "PARITY-GUIDE: the parser, not the lexer." });
    if (sent.ok) await stage.turns(id, 2);
    return seenOf(stage, agent, "wk-10", from, woke, id);
  },
  // Compaction at the chat's line, set low (15% of the window): a graph of the agent's own, then turns that fill its
  // context past the line — the native loop's history weighed by Filament (its model's long replies), a fake's as it
  // says it holds (`~holds`) —; the next turn starts past it. Then the person's Compact, so the step holds both ways a
  // chat compacts. The agent writes the summary where it can (`self`), so its ask is the agent's to read. Every session
  // of the compaction steps is the chat's own: none launches a sub-agent, and an agent may write its summary in a fork
  // of the chat's session (Codex's thread).
  async "cp-01"(stage, agent) {
    const add = { action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer" }] };
    const long = brainSays.words(`${WORK}\n\n${WORK}`);
    stage.brain(script([brainSays.call("t1", "tasks", add), brainSays.words("Planned."), long, long, long]));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { context: { compaction: { mode: "auto", agent: "self", thresholdPercent: 15 } } } });
    await turn(stage, id, agent === "native" ? "plan the lexer" : mcp("tasks", add));
    await turn(stage, id, "Always name tests after behaviour. ~holds 1000");
    await turn(stage, id, "Now write the lexer. ~holds 180000");
    // Claude Code is handed the line and compacts by itself at it, which its fake does when told.
    if (agent === "claude-code") await turn(stage, id, "~compact");
    await turn(stage, id, "four");
    // What the person's Compact asked the summary to keep reached it, whether Filament kept the summary or not.
    await compact(stage, id);
    return stage.observe(agent, "cp-01", from, { main: await sessionsOf(stage, id), others: "main" });
  },
  // A Read-only chat compacted after two turns — by the agent itself where it compacts its own context, by the
  // person's Compact for the native loop, whose newest turn stays whole — and the turn after it.
  async "cp-05"(stage, agent) {
    stage.brain(worked());
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { loop: { permissions: "read-only" }, context: { compaction: { mode: "auto", agent: "self" } } } });
    await turn(stage, id, "one");
    await turn(stage, id, agent === "native" ? "two" : "~compact");
    // A compaction Filament refused has no after: nothing is recorded, and the probe says so.
    if (agent === "native" && !(await compact(stage, id))) return [];
    await turn(stage, id, "three");
    return stage.observe(agent, "cp-05", from, { main: await sessionsOf(stage, id), others: "main" });
  },
  // A secret in what a tool answers, under the chat's redaction: a file the native loop reads; for a coding agent,
  // a command of Filament's background_command that prints it, whose end is its answer; and Claude Code, whose own
  // tools' results pass Filament's hook after each call (k15), reads the file with its own Read too.
  async "tl-16"(stage, agent) {
    const file = join(stage.projDir, "parity-secret.txt");
    writeFileSync(file, `API_KEY=${SECRET}\n`);
    try {
      stage.brain(script([brainSays.call("r1", "read", { path: "parity-secret.txt" }), brainSays.words("Read it.")]));
      const from = stage.mark(agent);
      const id = await stage.open(agent, { settings: { privacy: { redact: ["sk-parity[0-9a-z]+"] } } });
      const command = `node -e "process.stdout.write(require('fs').readFileSync('parity-secret.txt','utf8'))"`;
      await turn(stage, id, agent === "native" ? "read parity-secret.txt" : mcp("background_command", { command, description: "print the key file" }));
      if (agent === "claude-code") await turn(stage, id, "~ownread parity-secret.txt");
      return stage.observe(agent, "tl-16", from, { main: await sessionsOf(stage, id) });
    } finally {
      rmSync(file, { force: true });
    }
  },
  // The agent asks the person a question with choices, its own way — the native loop's ask, Claude's AskUserQuestion
  // (a form, `~elicit`, as an ACP agent asks one), Codex's requestUserInput (`~ask`) —, and the person picks the first choice of each on the page. What the page showed is the step's own observation:
  // the question, its choices, and whether the turn waited for the answer.
  async "tl-14"(stage, agent) {
    const options = [
      { label: "Postgres", description: "relational" },
      { label: "SQLite", description: "a file" },
    ];
    stage.brain(script([brainSays.call("q1", "ask", { question: "Which database?", options }), brainSays.words("Going with it.")]));
    const from = stage.mark(agent);
    const id = await stage.open(agent);
    /**
     * What the page showed of the agent's question, where it showed one, and the first choice picked, by the words the
     * agent may hear it in (its label, or its id in the agent's own terms).
     * @type {{ question: string, choices: string[], waits: boolean, picked: string[] } | null}
     */
    let page = null;
    if (agent === "native") {
      await turn(stage, id, "pick a database");
      const asks = /** @type {any} */ (await (await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/asks`)).json());
      const q = (Array.isArray(asks) ? asks : asks.asks || []).find((/** @type {any} */ a) => a.kind === "question");
      if (q) {
        // A question the chat's asks hold waits for its answer: the turn ended on it, and the answer goes on with it.
        page = { question: String(q.question), choices: (q.options || []).map((/** @type {any} */ o) => String(o.label)), waits: true, picked: [String(q.options[0].label)] };
        const r = await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/asks/${encodeURIComponent(q.id)}/answer`, { method: "POST", body: { choice: String(q.options[0].id) } });
        if (r.status !== 200) throw new Error(`the answer in ${id}: ${r.status} ${await r.text()}`);
        await r.text();
      }
    } else {
      const { runId, done } = await stage.start(id, agent === "codex" ? "~ask" : "~elicit");
      const ask = await Promise.race([until(async () => (await stage.events(runId)).find((e) => e.type === "ask") || null, "the agent's question", { timeoutMs: 10_000 }).catch(() => null), done.then(() => null)]);
      if (ask) {
        const questions = /** @type {any[]} */ (ask.form?.questions || []);
        const first = questions[0]?.choices?.[0];
        page = { question: String(ask.question ?? ""), choices: questions.flatMap((q) => (q.choices || []).map((/** @type {any} */ c) => String(c.label))), waits: !!ask.waits, picked: [first?.label, first?.id].filter(Boolean).map(String) };
        const answers = Object.fromEntries(questions.map((q) => [q.id, { chosen: [String(q.choices?.[0]?.id ?? q.choices?.[0]?.label ?? "")] }]));
        const r = await stage.shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers } });
        if (r.status !== 200) throw new Error(`the answer in ${id}: ${r.status} ${await r.text()}`);
        await r.text();
      }
      await done;
    }
    const seen = stage.observe(agent, "tl-14", from, { main: await sessionsOf(stage, id) });
    return [...seen, { step: "tl-14", boundary: "options", session: "main", facts: { page } }];
  },
  // A call in a Read-only chat: a command that changes something. Antigravity's, as agy runs one (its fake's `~agyrun`):
  // asked before it runs, its turn ending at the refusal.
  async "tl-17"(stage, agent) {
    stage.brain(script([brainSays.call("b1", "bash", { command: "rm -rf build" }), brainSays.words("Refused, then.")]));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { loop: { permissions: "read-only" } } });
    await turn(stage, id, agent === "native" ? "clean the build" : agent === "codex" ? "~approve" : agent === "antigravity" ? "~agyrun" : "~permbash");
    return stage.observe(agent, "tl-17", from, { main: await sessionsOf(stage, id) });
  },
  // A call that needs approval in an Ask chat: the person's Deny, with their words, on the page.
  async "tl-18"(stage, agent) {
    stage.brain(script([brainSays.call("b1", "bash", { command: "rm -rf build" }), brainSays.words("Left it.")]));
    const from = stage.mark(agent);
    const id = await stage.open(agent, { settings: { loop: { permissions: "ask" } } });
    if (agent === "native") await answeredInChat(stage, id, "clean the build", { choice: "deny", words: DENIED });
    else await answeredInRun(stage, id, agent === "codex" ? "~approve" : "~permbash", { chosen: ["deny"], words: DENIED });
    return stage.observe(agent, "tl-18", from, { main: await sessionsOf(stage, id) });
  },
  // Filament stops while a turn runs, a report owed to the chat: it starts again on its data folder. The stop cuts the
  // turn: the native model's reply comes as the stop begins, and the loop's next call is refused; a fake's turn waits
  // for its gate (`~waitfor`) until the stop closes the agent at its drain's end. Last: the stage restarts once per
  // agent.
  async "wk-09"(stage, agent) {
    /** @type {() => void} */
    let release = () => {};
    let held = false;
    const hold = new Promise((r) => (release = () => r(undefined)));
    stage.brain(
      script([
        brainSays.words("Hello."),
        async () => {
          held = true;
          await hold;
          return brainSays.call("r1", "read", { path: "AGENTS.md" });
        },
      ]),
    );
    const gate = gateFile(stage, `wk-09-${agent}`);
    const from = stage.mark(agent);
    const { id } = await firstTurn(stage, agent, "hello");
    const at = stage.mark(agent);
    const running = await stage.start(id, agent === "native" ? "read the instructions" : `~waitfor ${gate}`);
    await until(() => (agent === "native" ? held : stage.mark(agent).seen > at.seen) || null, "the turn at work");
    // The report came while the turn ran, and its wake had not gone (the restart's own keeping of it, as the registry keeps
    // one: sessions.saveSubagentQueue).
    /** @type {any} */ (stage.shim.app).sessions.saveSubagentQueue(id, [{ text: `[Filament: sub-agent sa_owed1 ("Audit") reported:]\n\n${OWED}`, from: "sa_owed1", description: "Audit", kind: "report", wakes: true }]);
    const woke = stage.mark(agent);
    // The stop notes the chats whose turn runs before it first waits (server.js `noteAtStop`).
    const restarted = stage.restart();
    release();
    await restarted;
    // The turn that goes on with the cut one carries its words again: a fake waits for the same gate.
    writeFileSync(gate, "");
    await running.done.catch(() => {});
    // The cut turn never ends: the turn Filament started does — the one that went on with it, else the owed report's wake.
    // None where neither came.
    const app = /** @type {any} */ (stage.shim.app);
    const went = (/** @type {any[]} */ (await app.resumedAtStart)).some((o) => o.chainId === id && o.went);
    const woken = (/** @type {any[]} */ (await app.owedWokenAtStart)).some((o) => o.chainId === id && o.woke);
    if (went || woken) await until(async () => (await transcriptOf(stage, id)).turns?.find((/** @type {any} */ t) => (went ? t.resumed : t.woke))?.final || null, `the turn Filament started in ${id} to end`);
    // Every session of the step is the chat's own: the records of the turns before the restart may name none.
    return stage.observe(agent, "wk-09", from, { main: await sessionsOf(stage, id), others: "main", wakeFrom: woke });
  },
};

/**
 * A native turn that pauses for the person's answer, and their answer through the chat's asks, as the page sends it.
 * @param {Stage} stage @param {string} id @param {string} content @param {Record<string, unknown>} answer
 */
async function answeredInChat(stage, id, content, answer) {
  await turn(stage, id, content);
  const asks = /** @type {any[]} */ (await (await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/asks`)).json());
  const ask = (Array.isArray(asks) ? asks : /** @type {any} */ (asks).asks || [])[0];
  // A call Filament ran or refused without asking: nothing to answer.
  if (!ask) return;
  const r = await stage.shim.api(`/api/sessions/${encodeURIComponent(id)}/asks/${encodeURIComponent(ask.id)}/answer`, { method: "POST", body: answer });
  if (r.status !== 200) throw new Error(`the answer in ${id}: ${r.status} ${await r.text()}`);
  await r.text();
}

/**
 * A coding agent's turn that asks the person, and their press on the run's question, as the page sends it. A turn that
 * never asks ends as it does.
 * @param {Stage} stage @param {string} id @param {string} content @param {Record<string, unknown>} permission
 */
async function answeredInRun(stage, id, content, permission) {
  const { runId, done } = await stage.start(id, content);
  const asked = await Promise.race([until(async () => (await stage.events(runId)).find((e) => e.type === "ask") || null, "the run's question", { timeoutMs: 15_000 }), done.then(() => null)]);
  if (asked) {
    const r = await stage.shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: asked.id, outcome: "answered", answers: { permission } } });
    if (r.status !== 200) throw new Error(`the answer in ${id}: ${r.status} ${await r.text()}`);
  }
  await done;
}

/** @param {JudgeContext} ctx */
const of = (ctx) => (ctx.record ? `${ctx.record.agent}@${ctx.record.version}` : ctx.agent);
/** The words a coding agent's standing context, or the native loop's system prompt, opens with. */
const STANDING_WORDS = ["You are a coding agent run by Filament", "the harness the person works with you through"];
/** The chat's Read-only mode, as Filament tells it. */
const MODE_WORDS = "This chat runs in Read-only mode";
/** @param {string} text @param {string | string[]} words */
const has = (text, words) => (Array.isArray(words) ? words : [words]).some((w) => text.includes(w));

/**
 * What stands after a compaction: said again after the step's compaction, at one of `at` — a session opened after it,
 * a prompt's standing part, the native loop's turn start (n1) —, or held where no compaction reaches: the system prompt
 * each of the native loop's requests carries (the stage reads it once), the agent's own system channel, which its
 * compaction of its conversation leaves.
 * @param {string | string[]} words @param {string[]} at @returns {Probe}
 */
const heldAfter = (words, at) => ({
  step: "cp-05",
  test: (seen, ctx) => {
    const compacted = seen.findIndex((o) => o.boundary === "summary-ask" || (o.boundary === "prompt" && /~compact\b/.test(o.text || "")));
    if (compacted < 0) return { met: false, why: "no compaction was seen" };
    const system = seen.filter((o) => o.boundary === "system" && has(o.text || "", words));
    if (ctx.agent === "native" && system.length) return { met: true, why: "on its system prompt, which every request carries" };
    const after = seen.slice(compacted + 1).filter((o) => at.includes(o.boundary) && has(o.text || "", words));
    if (after.length) return { met: true, why: `said again after it, at ${after[0].boundary}` };
    if (system.length) return { met: true, why: `in its own system channel, which ${of(ctx)}'s compaction of its conversation leaves in place` };
    return { met: false, why: seen.some((o) => has(o.text || "", words)) ? "said before the compaction, never after it" : "never said" };
  },
});

/**
 * What every summary of the chat is asked to keep: each compaction of the cp-01 step — at the line, and the person's
 * Compact — asked with these words. An agent that compacts by itself at the line (its fake told `~compact`) is asked
 * them only where a hook of Filament's answers its compaction with them.
 * @param {string} words @returns {Probe}
 */
const keptBy = (words) => ({
  step: "cp-01",
  test: (seen, ctx) => {
    const asks = seen.filter((o) => o.boundary === "summary-ask");
    if (!asks.length && !seen.length) return { met: false, why: "nothing seen in step cp-01" };
    const without = asks.filter((o) => !has(o.text || "", words));
    const own = seen.filter((o) => o.boundary === "prompt" && /~compact\b/.test(o.text || "")).length;
    const hooked = seen.some((o) => o.boundary === "hook" && has(o.text || "", words));
    /** @type {string[]} */
    const why = [];
    if (without.length) why.push(`${without.length} of Filament's ${asks.length} summary asks without them`);
    if (own && !hooked) why.push(`${of(ctx)} compacted by itself at its line, and its summary was asked nothing of Filament's`);
    if (!asks.length && !own) why.push("no compaction was seen");
    return { met: !why.length, why: why.length ? why.join("; ") : `every summary asked with them (${asks.length}${own ? `, and its own compaction's hook` : ""})` };
  },
});

/** The step's options: Claude's settings where the session carries them. @param {Observation[]} seen */
const claudeSettings = (seen) => seen.filter((o) => o.boundary === "options").map((o) => /** @type {any} */ (o.facts)?.claude?.settings).filter(Boolean);

/** The trait that says an agent's own program takes secrets out of its own tools' results, which never pass Filament. */
const OWN_REDACTS = "tools.ownResultsRedacted";

/** @param {Stage} stage @returns {Record<string, Probe>} */
export const probes = (stage) => (
  void stage,
  {
    "WK-01": { step: "wk-01", every: ["a background command has ended; its exit is above", /exited with code 0/] },
    "WK-02": { step: "wk-02", marker: "a background command you watch printed lines you watch for" },
    "WK-03": { step: "wk-03", every: ["the time you set to come back has come", "Your note: look at CI"] },
    "WK-04": { step: "wk-04", every: ["since your turn ended", "you ended your turn while a background command of yours still runs"] },
    "WK-05": { step: "wk-05", marker: "another agent's report has come for you" },
    "WK-06": { step: "wk-06", marker: "the person answered the card that suggested tasks to run side by side" },
    "WK-07": { step: "wk-07", every: ["a letter from another chat has come for you; it is open above", "opened — from the chat", "Is 7 prime?"] },
    "WK-08": { step: "wk-08", marker: /\[Filament: goal round 1 of \d+ — go on toward the goal/ },
    "WK-09": { step: "wk-09", every: [RESUMED, OWED] },
    "WK-10": { step: "wk-10", marker: "[Filament: guidance from the watcher" },
    // At the chat's line: Filament's summary asked as the next turn starts past it, or the line handed to an agent that
    // compacts by itself (Claude Code's autoCompactWindow, the line plus its reserve).
    "CP-01": {
      step: "cp-01",
      test: (seen) => {
        const asked = seen.some((o) => o.boundary === "summary-ask");
        const line = claudeSettings(seen).map((s) => s.autoCompactWindow).find((n) => typeof n === "number");
        if (line != null) return { met: true, why: `the line handed to its own compaction: autoCompactWindow ${line}${asked ? "; and Filament's summary asked at it" : ""}` };
        return { met: asked, why: asked ? "Filament's summary asked as the turn past the line started" : "no summary asked past the line, and no line handed" };
      },
    },
    "CP-02": keptBy("every rule, constraint, preference and correction"),
    "CP-03": keptBy("with that request quoted word for word"),
    "CP-04": { step: "cp-01", marker: ["[Filament brought these back after the summary", "Your session begins from Filament's copy of this chat", "You compacted your context"] },
    "CP-05": heldAfter(STANDING_WORDS, ["system", "first-prompt", "update"]),
    "CP-06": heldAfter(MODE_WORDS, ["system", "first-prompt", "update", "prompt"]),
    // The agent's question lands as Filament's ask: on the page with its choices, the turn waiting, and the person's pick
    // back with the agent. Claude's and Codex's fakes ask as their programs were read to ask (the adapter's
    // AskUserQuestion form, Codex's requestUserInput), and an ACP agent as ACP's forms say any
    // does; another agent no probe saw put a question to the person is not credited with its fake's way (`tools.own.ask`).
    "TL-14": {
      step: "tl-14",
      test: (seen, ctx) => {
        const page = /** @type {any} */ (seen.find((o) => o.boundary === "options" && /** @type {any} */ (o.facts)?.page !== undefined)?.facts)?.page;
        if (!page) return { met: false, why: "the agent's question never reached the page" };
        if (page.choices.length < 2) return { met: false, why: `on the page as "${page.question}", without its choices` };
        if (!page.waits) return { met: false, why: "on the page, but the turn went on without the answer" };
        const back = seen.some((o) => (o.boundary === "tool-answer" || o.boundary === "prompt") && page.picked.some((/** @type {string} */ p) => (o.text || "").includes(p)) && !/"error"/.test(o.text || ""));
        if (!back) return { met: false, why: `on the page with its choices, but the pick (${page.picked.join(" / ")}) never reached the agent` };
        const known = ctx.agent === "native" || ctx.agent === "acp" || ["claude-code", "codex"].includes(ctx.agent) || trait(ctx.record, "tools.own.ask") !== undefined;
        if (!known) return { met: false, why: `its fake's question lands as Filament's ask, but no probe recorded how ${of(ctx)} puts a question to the person (tools.own.ask)` };
        return { met: true, why: `on the page with ${page.choices.length} choices, the turn waiting, the pick back with the agent` };
      },
    },
    // The secret never reaches the model while the redaction's mark does, in Filament's tool answer. Claude Code's own
    // tools' results pass Filament's hook after each call (k15), and its Read is probed; another coding agent's never
    // pass through Filament: its own program would take them out, which no probe recorded.
    "TL-16": {
      step: "tl-16",
      test: (seen, ctx) => {
        if (ctx.agent !== "native" && trait(ctx.record, OWN_REDACTS) === true) return { met: true, why: `by its own program (${OWN_REDACTS})` };
        const leaked = seen.filter((o) => (o.text || "").includes(SECRET));
        const marked = seen.filter((o) => o.boundary === "tool-answer" && (o.text || "").includes("[redacted]"));
        const unprobed = ctx.agent !== "native" && trait(ctx.record, OWN_REDACTS) === undefined ? `; no probe recorded whether its own program takes them out of its own tools' results (${OWN_REDACTS})` : "";
        if (leaked.length) return { met: false, why: `the secret reached it, at ${[...new Set(leaked.map((o) => o.boundary))].join(", ")}${unprobed}` };
        if (!marked.length) return { met: false, why: `no tool answer carried the redaction's mark${unprobed}` };
        return { met: true, why: "taken out of Filament's tool answer, [redacted] in its place" };
      },
    },
    "TL-17": { step: "tl-17", marker: ["Not run: this session is read-only", "this session's read-only mode"] },
    // The person's Deny decides the call: the native loop's refusal carries their words, and so does a coding agent's
    // hook before the call where it held the ask (k2); elsewhere its permission answer is the reject they pressed, which
    // carries no words to its program.
    "TL-18": {
      step: "tl-18",
      test: (seen, ctx) => {
        const hooked = seen.find((o) => o.boundary === "hook" && (o.text || "").includes("the developer declined") && (o.text || "").includes(DENIED));
        if (ctx.agent !== "native" && hooked && readingOf("hook", { native: false, record: ctx.record, event: hooked.event }).reaches)
          return { met: true, why: `refused in the person's words, through its ${hooked.event} hook: the developer declined` };
        const answers = seen.filter((o) => o.boundary === "permission");
        if (!answers.length) return { met: false, why: "no call was asked about: nothing was answered" };
        if (ctx.agent === "native") {
          const said = answers.find((o) => (o.text || "").includes("the developer declined") && (o.text || "").includes(DENIED));
          return { met: !!said, why: said ? "refused in the person's words: the developer declined" : "the refusal carried not the person's answer" };
        }
        // Its outcome: the line after the call's title.
        const outcome = (/** @type {Observation} */ o) => (o.text || "").split("\n")[1] || "";
        const rejected = answers.find((o) => /reject|decline|denied/i.test(outcome(o)));
        return { met: !!rejected, why: rejected ? `the person's Deny decided it: ${outcome(rejected)}` : `answered otherwise: ${outcome(answers[0])}` };
      },
    },
  }
);

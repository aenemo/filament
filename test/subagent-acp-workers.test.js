// @ts-check
// HarnessV3-ACP AC6-1 and AC6-2: a sub-agent whose model is a coding agent runs as that agent. The words that tell the
// agent its part, its asker and how its turn ended, alone (app/agent-worker.js), and a turn that goes on within its
// request, its prompts joined into one (app/agent-followon.js); then on the live app, a chat whose agent launches its
// sub-agents on a fake agent (fixtures/fake-acp-agent.mjs, Claude's shape): a reviewer in the session's folder, told its
// part through the agent's system channel, its run under the agent's turn; a builder in its own worktree whose work the
// agent applies, whose follow-up goes on in the same agent session, how each did kept as a sub-agent's outcome, and
// which is held to its worktree; one the agent messages, which hears whose message it is, and one it stops; one the
// developer launched, whose command waits for them; one whose command nobody can approve; a graph task's sub-agent
// under an orchestrator (a plain chat's graph runs on its planner's own model, the owner's word of 10-26), which reports
// through Filament's tool, or is asked for its report once when its turn ends without it, and keeps the report it gave
// though its agent then fails; and one whose agent's login is billed by use, its spend on its card. Until Teams went
// (the plan's p8) a team's lead launched the live ones; a lead's review of a plan and its answer to a worker's waiting
// call went with Teams.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PROMPT } from "../src/app/agent/prompt.js";
import { unattendedAsk } from "../src/app/agent/tools.js";
import { NOBODY_TO_ASK, ROLE_BLOCK, SHIM, deniedWords, workerAsker, workerNote, workerStatus, workerWords } from "../src/app/agent-worker.js";
import { strayWords } from "../src/app/agent-permits.js";
import { taskWorktreePath } from "../src/adapters/git/worktree.js";
import { SUBAGENT_NOTES } from "../src/app/agent/subagents.js";
import { copyState } from "./helpers/copies.js";
import { ALWAYS_REASON, fromJudged } from "../src/adapters/agents/asks.js";
import { SHIPPED_CARDS, shippedCard } from "../src/services/agent-cards.js";
import { REPORT_ASK, REPORT_IN } from "../src/core/task-graph.js";
import { followedBody, joinTurns } from "../src/app/agent-followon.js";
import { createAgentTools } from "../src/app/agent-tools.js";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { houseAuth } from "../src/services/house.js";
import { CodexBridge } from "../src/adapters/agents/codex/bridge.js";
import { FAKE_ACP_AGENT, FIXTURES, anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { hookedIn } from "./helpers/fake-calls.js";

const FAKE_CODEX = join(FIXTURES, "fake-codex-app-server.mjs");
const FAKE_SDK = pathToFileURL(join(FIXTURES, "fake-cursor-sdk.mjs")).href;

// ---- the worker's part, its asker and its end, alone ----------------------------------------------------------------

/** A shipped card, as a host carries it. @param {string} tag @returns {any} */
const card = (tag) => shippedCard(tag);

// (fails before: yes — a coding agent serving the developer's own launch read that nobody can approve a call for it)
test("a sub-agent the developer launched, served by a coding agent: its part says a call that needs approval waits for them; one the agent launched reads that it is refused", () => {
  const mine = workerWords({ id: "sa_9", card: card("builder"), readOnly: false, asks: true, task: null });
  const agents = workerWords({ id: "sa_9", card: card("builder"), readOnly: false, asks: false, task: null });
  assert.ok(mine.includes(PROMPT.attendedPermission) && !mine.includes(PROMPT.subagentPermission));
  assert.ok(agents.includes(PROMPT.subagentPermission) && !agents.includes(PROMPT.attendedPermission));
  assert.equal(mine.replace(PROMPT.attendedPermission, PROMPT.subagentPermission), agents);
});

test("a plain sub-agent's part: its own role, the read-only line where a call holds it to reading, its permission words and its report — no lead to message it", () => {
  const held = workerWords({ id: "sa_1", card: card("builder"), readOnly: true, asks: false, task: null });
  for (const line of [PROMPT.subagentRole, PROMPT.subagentReadOnly, PROMPT.subagentPermission, PROMPT.subagentReport]) assert.ok(held.includes(line), line);
  assert.ok(!/\blead\b/.test(held), "no lead to message it");
  const general = workerWords({ id: "sa_2", card: card("builder"), readOnly: false, asks: false, task: { id: "t1", review: false } });
  assert.ok(!general.includes(PROMPT.subagentReadOnly) && general.includes(PROMPT.taskReport));
  // (fails before: yes — a sub-agent had no card: Scout read the one read-only line, and no words of its own)
  const reviewer = workerWords({ id: "sa_3", card: card("reviewer"), readOnly: false, asks: false, task: null });
  assert.ok(reviewer.includes(`${PROMPT.subagentRole}\n${SHIPPED_CARDS.reviewer.thinks}\n`) && !reviewer.includes(PROMPT.subagentReadOnly), "its card's words say it only reads");
  // (fails before: yes — the owner's list of 11-08: a coding agent's reviewer whose test run was refused heard no reason,
  // since a refused request carries none, and kept trying)
  const reads = workerWords({ id: "sa_4", card: card("reviewer"), readOnly: false, asks: false, task: null, may: "read" });
  assert.ok(reads.includes(`${SHIPPED_CARDS.reviewer.thinks}\n${PROMPT.subagentReadsRun}\n`), "one that may only read hears what runs, whatever its card says");
  assert.ok(!workerWords({ id: "sa_5", card: card("builder"), readOnly: false, asks: false, task: null, may: "edit" }).includes(PROMPT.subagentReadsRun));
});

test("a worker's asker: a permission the switch asks about waits for the developer where they can answer; elsewhere it is refused in the loop's words; anything else nobody answers", async () => {
  /** @type {any[]} */
  const asked = [];
  /** @type {any} */
  let answer = { text: "yes", allow: true };
  const registry = { ask: async (/** @type {string} */ id, /** @type {any} */ q) => (asked.push({ id, q }), answer) };
  const judged = fromJudged({ agent: "Fake", tool: "bash", words: "May I run this command? `rm -rf build`", command: "rm -rf build", reason: "it deletes files", offer: { itemId: 3, tool: "bash", shape: "rm -rf *" } });
  const worker = { id: "sa_1", card: card("builder"), readOnly: false, asks: true, task: null };
  const ask = workerAsker(registry, worker);
  assert.deepEqual(await ask(judged, "q1", null), { outcome: "answered", answers: { permission: { chosen: ["allow"] } } });
  assert.deepEqual(asked, [{ id: "sa_1", q: { tool: "bash", args: "rm -rf build", question: "May I run this command? `rm -rf build`", command: "rm -rf build", reason: "it deletes files", offer: { itemId: 3, tool: "bash", shape: "rm -rf *" } } }]);
  answer = { text: "No — clean it with the script instead." };
  assert.deepEqual(await ask(judged, "q2", null), { outcome: "answered", answers: { permission: { chosen: ["deny"], words: "No — clean it with the script instead." } } });
  // (fails before: yes — its agent hears a no as a reject alone, so the developer's words were lost;
  // HarnessV3-TaskGraph-v2 TG2-D41) The words of a no are told, for its turn to say.
  /** @type {[string, string][]} */
  const told = [];
  const telling = workerAsker(registry, worker, (words, from) => told.push([words, from]));
  answer = { text: "No — clean it with the script instead." };
  await telling(judged, "q2b", null);
  // (fails before: yes — t-ask-told: nothing said the words were told, so the turn's end carried them again)
  answer = { text: "no — keep the build folder" };
  assert.deepEqual(await telling(judged, "q2c", null), { outcome: "answered", answers: { permission: { chosen: ["deny"], words: "no — keep the build folder" } }, told: true });
  answer = { text: "yes", allow: true };
  assert.deepEqual(await telling(judged, "q2d", null), { outcome: "answered", answers: { permission: { chosen: ["allow"] } } });
  assert.deepEqual(told, [
    ["The developer said no to your bash call (rm -rf build), so it was not run: No — clean it with the script instead.", "developer"],
    ["The developer said no to your bash call (rm -rf build), so it was not run: no — keep the build folder", "developer"],
  ]);
  assert.equal(deniedWords("edit", "", "not that file"), "The developer said no to your edit call, so it was not run: not that file");
  answer = { text: "Switched to Full access", modeSwitch: true };
  assert.deepEqual(await ask(judged, "q3", null), { outcome: "switched" });
  answer = null;
  assert.equal(await ask(judged, "q4", null), null, "a wait its stop ended: no answer");
  // An edit shows the files it changes, as the loop's worker shows its call.
  const change = (/** @type {string} */ file) => ({ file, patch: "", added: 1, removed: 0, created: true, deleted: false, every: false, omitted: 0 });
  answer = { text: "yes", allow: true };
  asked.length = 0;
  await ask(fromJudged({ agent: "Fake", tool: "edit", words: "May I edit a.txt?", changes: [change("a.txt"), change("b.txt")], changesLeft: 3 }), "q9", null);
  assert.deepEqual(asked.map((x) => x.q), [{ tool: "edit", args: "a.txt, b.txt, 3 more", question: "May I edit a.txt?" }]);
  // (fails before: yes — the cut-fields rule, group A 8: the files of a no were cut at 160 characters together)
  answer = { text: "not those" };
  told.length = 0;
  const deep = `src/${"a-very-deep-folder/".repeat(10)}x.ts`;
  await telling(fromJudged({ agent: "Fake", tool: "edit", words: "May I edit them?", changes: [change(deep), change(`${deep}.map`)], changesLeft: 2 }), "q10", null);
  assert.deepEqual(told, [[`The developer said no to your edit call (${deep}, ${deep}.map, 2 more), so it was not run: not those`, "developer"]]);
  answer = null;
  // Where nobody can answer — a sub-agent the agent launched — the loop's words refuse it.
  asked.length = 0;
  assert.deepEqual(await workerAsker(registry, { ...worker, asks: false })(judged, "q6", null), { outcome: "answered", answers: { permission: { chosen: ["deny"], words: unattendedAsk("bash", null, "subagent") } }, reason: NOBODY_TO_ASK.subagent });
  // One that started by itself (AG-262): nobody launched it, so its words send the call to the developer's reading.
  assert.deepEqual(await workerAsker(registry, { ...worker, asks: false, self: true })(judged, "q7", null), { outcome: "answered", answers: { permission: { chosen: ["deny"], words: unattendedAsk("bash", null, "self") } }, reason: NOBODY_TO_ASK.self });
  assert.equal(NOBODY_TO_ASK.self, "it started by itself, and nobody is asked for it");
  assert.deepEqual(asked, [], "nobody was asked");
  // A question has nobody to answer it mid-task; a link is declined.
  const question = /** @type {any} */ ({ kind: "question", from: "elicitation", agent: "Fake", title: "Which?", detail: "", call: null, questions: [], plan: null, link: null, judged: null });
  assert.deepEqual(await ask(question, "q7", null), { outcome: "skipped", reason: "nobody could be asked here", nobody: true });
  assert.deepEqual(await ask({ ...question, kind: "link", link: { url: "https://x", id: "l" } }, "q8", null), { outcome: "declined" });
});

// (fails before: yes — the second read of 11-10: a sub-agent's agent that offers only to always allow a call asked as a
// plain Allow, its question's words drawn nowhere, so a yes kept a session-long grant in that agent unsaid)
test("a worker's agent that offers only to always allow it: its ask says so, beside any reason it had", async () => {
  /** @type {any[]} */
  const asked = [];
  const registry = { ask: async (/** @type {string} */ id, /** @type {any} */ q) => (asked.push(q), { text: "yes", allow: true }) };
  const worker = { id: "sa_1", card: card("builder"), readOnly: false, asks: true, task: null };
  const ask = workerAsker(registry, worker);
  await ask(fromJudged({ agent: "Qoder", tool: "bash", words: "May I run make?", command: "make", always: true }), "q1", null);
  await ask(fromJudged({ agent: "Qoder", tool: "bash", words: "May I run rm?", command: "rm x", reason: "it deletes files", always: true }), "q2", null);
  await ask(fromJudged({ agent: "Qoder", tool: "bash", words: "May I run ls?", command: "ls" }), "q3", null);
  assert.deepEqual(asked.map((q) => [q.always, q.reason]), [[true, ALWAYS_REASON], [true, `it deletes files; ${ALWAYS_REASON}`], [undefined, undefined]]);
});

test("a message to a worker's agent says whose it is, as the loop's worker hears one", () => {
  assert.equal(workerNote({ text: "Check the docs too.", from: "agent" }), "Message from the main agent, relayed by Filament (1 message). Acknowledge what you heard in your next reply before acting on it:\n- Check the docs too.");
  assert.equal(workerNote({ text: "Hurry.", from: "harness" }), "Message from the developer, relayed by Filament (1 message). Acknowledge what you heard in your next reply before acting on it:\n- Hurry.");
  // Filament's own word — why a call was refused, or since TG2-D59 that it is stuck — under its own head, nobody's
  // message relayed.
  assert.equal(workerNote({ text: "That file is in your worktree.", from: SHIM }), "Word from Filament, which runs this session and answers your permission requests (1 message). Acknowledge what you heard in your next reply before acting on it:\n- That file is in your worktree.");
});

test("how a worker's agent turn ended, in the registry's words", () => {
  const ended = (/** @type {any} */ o) => workerStatus({ stopped: false, hungUp: false, stopReason: "end_turn", ...o });
  assert.deepEqual(
    [ended({}), ended({ stopped: true, stopReason: "cancelled" }), ended({ hungUp: true }), ended({ stopReason: "refusal" }), ended({ stopReason: "cancelled" }), ended({ stopReason: "max_tokens" }), ended({ stopReason: "max_turn_requests" }), ended({ stopReason: null })],
    ["done", "stopped", "aborted", "failed", "failed", "budget-stopped", "budget-stopped", "done"],
  );
});

// (fails before: no — a guard the mutation pass asked for: a next prompt that dropped what the agent had said, and a
// joined turn that kept only the later prompt's output tokens or lines added, passed every test)
test("a turn that goes on within its request: the next prompt follows the turn so far as the archive keeps it, and the turn the record keeps adds up both prompts", () => {
  const body = { model: "coder-1", messages: [{ role: "user", content: "run t2" }] };
  const soFar = { work: [{ role: "assistant", content: [{ type: "text", text: "Looking." }] }, { role: "user", content: [{ type: "text", text: "and the docs" }] }], final: [{ type: "text", text: "Looked at both." }] };
  assert.deepEqual(followedBody(body, soFar, "Report, please.").messages, [{ role: "user", content: "run t2" }, ...soFar.work, { role: "assistant", content: soFar.final }, { role: "user", content: "Report, please." }]);
  assert.deepEqual(followedBody(body, { work: [], final: [] }, "Report, please.").messages, [{ role: "user", content: "run t2" }, { role: "user", content: "Report, please." }], "an agent that said nothing adds no empty answer");
  const usage = (/** @type {number} */ n) => ({ input: n, output: n + 1, cacheRead: n + 2, cacheWrite: n + 3, total: 4 * n + 6 });
  const a = { reused: false, seeded: true, resumed: false, stopReason: "end_turn", notes: ["a"], structured: [], usage: usage(10), modelUsage: [{ model: "m", input: 10, output: 11, cacheRead: 12, cacheWrite: 13 }], linesAdded: 3, linesRemoved: 1 };
  const b = { reused: true, seeded: false, resumed: true, stopReason: "max_tokens", notes: ["b"], structured: [{ kind: "plan" }], usage: usage(20), modelUsage: [{ model: "m", input: 20, output: 21, cacheRead: 22, cacheWrite: 23 }, { model: "n", input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }], linesAdded: 5 };
  assert.deepEqual(joinTurns(a, b), {
    reused: false, seeded: true, resumed: false, stopReason: "max_tokens", notes: ["a", "b"], structured: [{ kind: "plan" }],
    usage: { input: 30, output: 32, cacheRead: 34, cacheWrite: 36, total: 132 },
    modelUsage: [{ model: "m", input: 30, output: 32, cacheRead: 34, cacheWrite: 36 }, { model: "n", input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }],
    linesAdded: 8, linesRemoved: 1,
  });
});

// (fails before: no — a guard the mutation pass asked for: a report from a session that works on no task of the
// graph's went in, and passed every test)
test("a graph task's report: offered to a run on a task, and taken there; one from a session on no task is refused, one that does not read says why, and one after its run ended has nothing to report to", async () => {
  const tools = createAgentTools({ memory: null, memoryToolsOn: () => false, graphs: () => null, turns: createAgentTurns(), subagents: () => null });
  const at = { chain: "c1", turn: null, graph: false, report: true, team: false, cwd: "/w", upstream: "cli" };
  assert.deepEqual([tools.list(at).map((t) => t.name), tools.list({ ...at, report: false })], [["report"], []]);
  const report = { status: "done", did: "Mapped a.txt.", met: true, evidence: "a.txt is listed" };
  /** @type {any[]} */
  const told = [];
  const emit = (/** @type {any} */ ev) => told.push(ev);
  assert.deepEqual(await tools.call("report", report, { ...at, report: false, emit }), { text: "Not run: this session works on no task of the graph's.", isError: true });
  assert.deepEqual(await tools.call("report", { ...report, did: "" }, { ...at, emit }), { text: "report needs did: what you did, in a few lines", isError: true });
  assert.deepEqual(await tools.call("report", report, { ...at, emit: null }), { text: "Not run: your task's run has ended, so there is nothing to report to.", isError: true });
  assert.equal(told.length, 0, "nothing reached a run");
  assert.deepEqual(await tools.call("report", report, { ...at, emit }), { text: REPORT_IN });
  assert.deepEqual(told.map((e) => [e.type, e.report.did, e.report.met]), [["task-report", "Mapped a.txt.", true]]);
});

// ---- on the live app ------------------------------------------------------------------------------------------------

/** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
let up;
/** @type {Awaited<ReturnType<typeof startApp>>} */
let shim;
/** @type {string} */
let folder;
/** @type {string} */
let logs;

// What the chat's agent launches with its agent tool, in the background, each by the words of its turn.
const SCOUT = { description: "Map the folder", prompt: "List the files of the folder.", subagent_type: "reviewer" };
const BUILD = { description: "Write the out file", prompt: "Write the out file. ~writefile" };
const STEER = { description: "Wait for word", prompt: "Wait for word. ~steerable" };
const HANG = { description: "Work on and on", prompt: "Work on and on: hang" };
const TOLD = "Check the docs folder too.";
const REPORTED = { status: "done", did: "Mapped a.txt.", met: true, evidence: "a.txt is listed" };
const REPORTS = { id: "t1", name: "Map with a report", by: "explorer", goal: "the files are known", steps: [`~mcpcall report ${JSON.stringify(REPORTED)}`], acceptance: "each file is listed" };
const SILENT = { id: "t2", name: "Map without one", by: "explorer", goal: "the files are known", steps: ["List the files"], acceptance: "each file is listed" };
// A graph task's sub-agent that gives its report, then its agent dies.
const CRASHES = { id: "t1", name: "Report, then crash", by: "explorer", goal: "the files are known", steps: [`~mcpcall report ${JSON.stringify(REPORTED)} ~crash`], acceptance: "each file is listed" };
// A graph task's sub-agent that works until the developer's word comes into its turn, then ends without its report.
const HEARS = { id: "t1", name: "Hear the developer", by: "explorer", goal: "the files are known", steps: ["~steerable"], acceptance: "each file is listed" };
// The same, for the developer's command sent before their words: its agent's own, which waits for its turn's end.
const HOLDS = { id: "t1", name: "Hold the developer's command", by: "explorer", goal: "the files are known", steps: ["~steerable"], acceptance: "each file is listed" };
// A graph task's sub-agent whose agent fails its prompt after a call, the first time its words are sent.
const FAILS = { id: "t1", name: "Fail after a call", by: "explorer", goal: "the files are known", steps: ["~failonce b2 List the files"], acceptance: "each file is listed" };
// A graph task's sub-agent whose turn spends and ends without its report, and whose agent fails the prompt that asks it.
const SPENDS = { id: "t1", name: "Spend, then fail when asked", by: "explorer", goal: "the files are known", steps: ["~priced ~failsecond List the files"], acceptance: "each file is listed" };
// The same on Codex's and Cursor's fakes.
const FAILS_NEXT = { id: "t1", name: "Spend, then fail when asked", by: "explorer", goal: "the files are known", steps: ["~nextfails List the files"], acceptance: "each file is listed" };
// A graph task's sub-agent whose turn spends and ends without its report, and whose agent spends again answering the
// prompt that asks it.
const PRICED_TWICE = { id: "t1", name: "Spend, and again when asked", by: "explorer", goal: "the files are known", steps: ["~priced ~pricesecond List the files"], acceptance: "each file is listed" };
// A graph task's sub-agent that loads a skill with Filament's tool, compacts its own context with no step after, and
// ends without its report.
const COMPACTS = { id: "t1", name: "Compact, then end", by: "explorer", goal: "the files are known", steps: ["~skillfirst filament-setup ~compactthen List the files"], acceptance: "each file is listed" };

/** @param {any} content */
const textOf = (content) => (typeof content === "string" ? content : (content || []).filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => b.text).join(""));
/** A JSONL file's lines, parsed. @param {string} file */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

before(async () => {
  folder = mkdtempSync(join(tmpdir(), "filament-agent-workers-"));
  logs = mkdtempSync(join(tmpdir(), "filament-agent-workers-logs-"));
  mkdirSync(join(logs, "plain"));
  writeFileSync(join(logs, "plain", "a.txt"), "source");
  mkdirSync(join(logs, "personal"));
  symlinkSync(join(logs, "personal"), join(logs, "alias"), process.platform === "win32" ? "junction" : "dir");
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: folder, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  git("init", "-q");
  git("config", "core.autocrlf", "false");
  writeFileSync(join(folder, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  up = await fakeUpstream(async (call) => {
    const b = call.body || {};
    const all = JSON.stringify(b.messages || []);
    const model = String(b.model || "");
    const blocks = (/** @type {any[]} */ list, stop = "end_turn") => anthropicReply("", { model, stop, blocks: list, usage: { input_tokens: 5, output_tokens: 3 } });
    const say = (/** @type {string} */ text) => blocks([{ type: "text", text }]);
    const use = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => blocks([{ type: "tool_use", id, name, input }], "tool_use");
    // Each session below has one sub-agent of its agent's: its report, and its launch.
    const reported = () => /\[Filament: your background sub-agent (sa_[0-9a-f]{8})/.exec(all);
    const launched = () => /Launched sub-agent (sa_[0-9a-f]{8})/.exec(all);
    // The graphs below are an orchestrator's (the owner's word of 10-26: under a plain session's agent a graph task runs on
    // the planner's own model, so a task's agent on a coding agent is an orchestrator's worker). A graph on an agent: it
    // waits for both tasks' ends.
    if (all.includes("run the graph on an agent")) {
      if (!all.includes("toolu_graph")) return use("toolu_graph", "tasks", { action: "add", goal: "Map it on an agent", tasks: [REPORTS, SILENT] });
      return say(all.includes("[Filament: task t1 ") && all.includes("[Filament: task t2 ") ? "GRAPH DONE" : "Waiting for the graph.");
    }
    // A graph whose task's agent dies after its report.
    if (all.includes("run the crashing graph")) {
      if (!all.includes("toolu_crashgraph")) return use("toolu_crashgraph", "tasks", { action: "add", goal: "Report, then fail", tasks: [CRASHES] });
      return say(all.includes("[Filament: task t1 ") ? "CRASH GRAPH DONE" : "Waiting for the graph.");
    }
    // A graph whose task's agent fails after a call: it waits for the task's end,
    // and for its second once the developer sent the task back.
    if (all.includes("run the failing graph")) {
      if (!all.includes("toolu_failgraph")) return use("toolu_failgraph", "tasks", { action: "add", goal: "Fail, then go again", tasks: [FAILS] });
      return say(all.split("[Filament: task t1 ").length - 1 >= (all.includes("see the new try through") ? 2 : 1) ? "FAIL GRAPH DONE" : "Waiting for the graph.");
    }
    // A graph whose task's agent hears the developer, then gives no report.
    if (all.includes("run the heard graph")) {
      if (!all.includes("toolu_heardgraph")) return use("toolu_heardgraph", "tasks", { action: "add", goal: "Hear the developer", tasks: [HEARS] });
      return say(all.includes("[Filament: task t1 ") ? "HEARD GRAPH DONE" : "Waiting for the graph.");
    }
    // The same on Codex's and Cursor's fakes.
    if (all.includes("run the next-failing graph")) {
      if (!all.includes("toolu_nextgraph")) return use("toolu_nextgraph", "tasks", { action: "add", goal: "Spend, then fail", tasks: [FAILS_NEXT] });
      return say(all.includes("[Filament: task t1 ") ? "NEXT GRAPH DONE" : "Waiting for the graph.");
    }
    // A graph whose task's agent spends, gives no report, and spends again answering the prompt that asks for it.
    if (all.includes("run the twice-priced graph")) {
      if (!all.includes("toolu_twicegraph")) return use("toolu_twicegraph", "tasks", { action: "add", goal: "Spend twice", tasks: [PRICED_TWICE] });
      return say(all.includes("[Filament: task t1 ") ? "TWICE GRAPH DONE" : "Waiting for the graph.");
    }
    // A graph whose task's agent spends, gives no report, and fails the prompt that asks for it.
    if (all.includes("run the spending graph")) {
      if (!all.includes("toolu_spendgraph")) return use("toolu_spendgraph", "tasks", { action: "add", goal: "Spend, then fail", tasks: [SPENDS] });
      return say(all.includes("[Filament: task t1 ") ? "SPEND GRAPH DONE" : "Waiting for the graph.");
    }
    // A graph whose task's agent compacts its own context, takes no step after, and gives no report.
    if (all.includes("run the compacting graph")) {
      if (!all.includes("toolu_compactgraph")) return use("toolu_compactgraph", "tasks", { action: "add", goal: "Compact, then end", tasks: [COMPACTS] });
      return say(all.includes("[Filament: task t1 ") ? "COMPACT GRAPH DONE" : "Waiting for the graph.");
    }
    if (all.includes("run the holding graph")) {
      if (!all.includes("toolu_holdgraph")) return use("toolu_holdgraph", "tasks", { action: "add", goal: "Hold the developer's command", tasks: [HOLDS] });
      return say(all.includes("[Filament: task t1 ") ? "HOLDING GRAPH DONE" : "Waiting for the graph.");
    }
    // The chat's agent launches a sub-agent on the agent, waits for its report, and says it saw it.
    if (all.includes("scout with an agent")) return reported() ? say("AGENT SAW THE SCOUT") : launched() ? use("toolu_wait_sc", "wait", { seconds: 60 }) : use("toolu_scout", "agent", SCOUT);
    // A builder whose change it applies once its follow-up is answered.
    if (all.includes("build with an agent")) {
      if (all.includes("Applied the changes of sub-agent")) return say("AGENT DONE: out.txt is in.");
      if (all.includes("toolu_wait_more")) return use("toolu_apply", "agent", { agent_id: /** @type {RegExpExecArray} */ (reported())[1], apply_changes: true });
      if (all.includes("took your follow-up")) return use("toolu_wait_more", "wait", { seconds: 60 });
      const built = reported();
      if (built) return use("toolu_more", "agent", { agent_id: built[1], prompt: "Say it once more." });
      return launched() ? use("toolu_wait_b", "wait", { seconds: 60 }) : use("toolu_build", "agent", BUILD);
    }
    const fwd = folder.split("\\").join("/");
    // A builder whose agent asks to write a file in the developer's folder, by its full path.
    if (all.includes("stray with an agent")) return reported() ? say("AGENT HEARD THE STRAY BUILDER") : launched() ? use("toolu_wait_st", "wait", { seconds: 60 }) : use("toolu_stray", "agent", { description: "Write past the worktree", prompt: `~permwrite ${fwd}/stray.txt ~hears` });
    // And one whose agent, with its shell, writes a file there, and tries the same command once more.
    if (all.includes("reach with an agent")) return reported() ? say("AGENT HEARD THE REACHING BUILDER") : launched() ? use("toolu_wait_re", "wait", { seconds: 60 }) : use("toolu_reach", "agent", { description: "Run past the worktree", prompt: `~permbash echo hi > ${fwd}/reach.txt ~hears ~again` });
    // And one whose agent asks to read a file in the developer's folder, by its full path.
    if (all.includes("peek with an agent")) return reported() ? say("AGENT HEARD THE PEEKING BUILDER") : launched() ? use("toolu_wait_pk", "wait", { seconds: 60 }) : use("toolu_peek", "agent", { description: "Read past the worktree", prompt: `~permread ${fwd}/README.md ~hears` });
    // The agent messages its sub-agent, and stops one, once the agent is at its task: its run is there to reach.
    if (all.includes("message the agent")) {
      if (reported()) return say("AGENT HEARD BACK");
      const on = launched();
      if (!on) return use("toolu_steer", "agent", STEER);
      if (all.includes("toolu_msg")) return use("toolu_wait_m2", "wait", { seconds: 60 });
      await until(async () => promptsWith(STEER.prompt).length > 0, "the agent to take its task", { timeoutMs: 20_000 });
      return blocks([{ type: "tool_use", id: "toolu_msg", name: "agent", input: { agent_id: on[1], prompt: TOLD } }, { type: "tool_use", id: "toolu_wait_m", name: "wait", input: { seconds: 60 } }], "tool_use");
    }
    if (all.includes("stop the agent")) {
      if (reported()) return say("AGENT STOPPED IT");
      const on = launched();
      if (!on) return use("toolu_hang", "agent", HANG);
      if (all.includes("toolu_stop")) return use("toolu_wait_x", "wait", { seconds: 60 });
      await until(async () => promptsWith(HANG.prompt).length > 0, "the agent to take its task", { timeoutMs: 20_000 });
      return use("toolu_stop", "agent", { agent_id: on[1], stop: true });
    }
    // The plain session's agent: a sub-agent whose command nobody can approve.
    // The same, its agent offering only to always allow the call.
    if (all.includes("build it with a sub-agent")) return all.includes("toolu_subalways") ? say("AGENT HEARD THE BUILDER") : use("toolu_subalways", "agent", { run_in_background: false, description: "Build it", prompt: "~permalways" });
    if (all.includes("clean it with a sub-agent")) return all.includes("toolu_sub") ? say("AGENT HEARD THE SUB-AGENT") : use("toolu_sub", "agent", { run_in_background: false, description: "Clean the build", prompt: "~permbash" });
    return say("MODEL ANSWER");
  });
  shim = await startApp({ memory: true, keep: true, configure, overrides: { cursorSdkLoader: () => import(FAKE_SDK) } });
});
after(async () => {
  await shim.stop();
  await up.close();
  // Waited for: on Windows a worker's process can hold the folder a moment after the stop (the full suites of 10-25
  // and 10-27: EPERM within 40 ms — rmSync's own maxRetries never retried).
  await removeDirs(folder, logs, shim.dataDir);
});

/** @param {any} cfg @param {{ dataDir: string }} ctx */
function configure(cfg, { dataDir }) {
  cfg.upstreams = [
    { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "m-1": { input: 1, output: 1, contextTokens: 200000 } } },
    {
      id: "cli",
      name: "cli",
      type: "acp",
      enabled: true,
      acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_STEERING: "1", FAKE_ACP_CALLS: join(logs, "calls.jsonl"), FAKE_ACP_LOG: join(logs, "prompts.jsonl"), FAKE_ACP_TICK_DIR: join(logs, "ticks") }, cwdDefault: dataDir, permissions: "allow-all", clientBridge: "full" },
    },
    // Claude's adapter on an API key: its turns are billed by use.
    {
      id: "paid",
      name: "paid",
      type: "acp",
      enabled: true,
      acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_AUTH: "key", FAKE_ACP_CALLS: join(logs, "calls.jsonl"), FAKE_ACP_LOG: join(logs, "prompts.jsonl") }, cwdDefault: dataDir, permissions: "allow-all", clientBridge: "full" },
    },
  ];
  // An agent that closes a session it is asked to, and opens one again without its history (Claude Code's, Codex's).
  cfg.upstreams.push({
    id: "closer",
    name: "closer",
    type: "acp",
    enabled: true,
    acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "close,resume", FAKE_ACP_CALLS: join(logs, "closer-calls.jsonl"), FAKE_ACP_LOG: join(logs, "closer-prompts.jsonl") }, cwdDefault: dataDir, permissions: "allow-all", clientBridge: "full" },
  });
  // Claude's adapter whose every turn runs its Stop hook as it would end, as Claude Code's does (k3).
  cfg.upstreams.push({
    id: "stopper",
    name: "stopper",
    type: "acp",
    enabled: true,
    acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_STOP_HOOK: "1", FAKE_ACP_CALLS: join(logs, "stopper-calls.jsonl"), FAKE_ACP_LOG: join(logs, "stopper-prompts.jsonl") }, cwdDefault: dataDir, permissions: "allow-all", clientBridge: "full" },
  });
  // An agent nobody is signed in to: its login is read from its own folder, which holds none.
  cfg.upstreams.push({
    id: "out",
    name: "out",
    type: "acp",
    enabled: true,
    acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_HOME_LOGIN: "1", CLAUDE_CONFIG_DIR: join(logs, "no-login") }, cwdDefault: dataDir, permissions: "allow-all", clientBridge: "full" },
  });
  // Workers on Codex and on Cursor's SDK. The Codex is one that lists no hooks: a task's report is asked of it by a prompt
  // of its own, as its turn ended without one — with Filament's hooks, its Stop hook asks it, as Claude's does.
  cfg.upstreams.push(
    { id: "leader", name: "Leader", type: "acp", enabled: true,
      acp: { command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_MCP_CAPS: "http" }, cwdDefault: dataDir, permissions: "allow-all", clientBridge: "full" } },
    { id: "personal", name: "Personal", type: "codex", enabled: true, acp: { command: process.execPath, args: [FAKE_CODEX], env: { CODEX_HOME: join(logs, "personal"), FAKE_CODEX_CALLS: join(logs, "personal.jsonl") }, cwdDefault: dataDir, permissions: "allow-all" } },
    { id: "alias", name: "Alias", type: "codex", enabled: true, acp: { command: process.execPath, args: [FAKE_CODEX], home: join(logs, "alias"), env: { FAKE_CODEX_CALLS: join(logs, "alias.jsonl") }, cwdDefault: dataDir, permissions: "allow-all" } },
    { id: "cxw", name: "cxw", type: "codex", enabled: true, acp: { command: process.execPath, args: [FAKE_CODEX], home: dataDir, env: { FAKE_CODEX_HOOKS: "0", FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_TIERS: "1", FAKE_CODEX_CALLS: join(logs, "cxw.jsonl") }, cwdDefault: dataDir, permissions: "allow-all" } },
    { id: "curw", name: "curw", type: "cursor-sdk", enabled: true, apiKey: "ck-test", acp: { cwdDefault: dataDir, permissions: "allow-all" } },
  );
  cfg.routes = [
    { match: "leader-*", upstream: "leader", upstreamModel: "{model}", enabled: true },
    { match: "personal-*", upstream: "personal", upstreamModel: "gpt-6-astra", enabled: true },
    { match: "alias-*", upstream: "alias", upstreamModel: "gpt-6-astra", enabled: true },
    { match: "terraw-*", upstream: "cxw", upstreamModel: "gpt-5.6-terra", enabled: true },
    { match: "cxw-*", upstream: "cxw", upstreamModel: "gpt-6-astra", enabled: true },
    { match: "curw-*", upstream: "curw", upstreamModel: "composer-2.5", enabled: true },
    { match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true },
    { match: "coder-*", upstream: "cli", upstreamModel: "{model}", enabled: true },
    { match: "closer-*", upstream: "closer", upstreamModel: "{model}", enabled: true },
    { match: "stopper-*", upstream: "stopper", upstreamModel: "{model}", enabled: true },
    { match: "out-*", upstream: "out", upstreamModel: "{model}", enabled: true },
    { match: "paid-*", upstream: "paid", upstreamModel: "{model}", enabled: true },
    // A worker's agent with a provider as its route's backup.
    { match: "backedw-*", upstream: "cli", upstreamModel: "{model}", enabled: true, fallbacks: [{ upstream: "m", upstreamModel: "m-1" }] },
  ];
  cfg.agentLoop = { enabled: true, permissions: "edit", roots: [folder, join(logs, "plain")], readerModel: "" };
  cfg.memory.autopilot = { enabled: false };
}

/** A harness session in the repository, its sub-agents on the fake agent, started without the card that asks first. @param {any} [settings] */
const newSession = async (settings = { subagents: { pool: [{ model: "coder-1", seats: 4 }], parallelize: true } }, model = "m-1", cwd = folder) => {
  const r = await shim.api("/api/sessions", { method: "POST", body: { cwd, model, preset: "plain", settings } });
  assert.equal(r.status, 200, await r.clone().text());
  return String((await r.json()).id);
};
/** One harness turn, answered whole. @param {string} id @param {string} content */
const turn = async (id, content) => {
  const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
  assert.equal(r.status, 200, await r.clone().text());
  return { text: textOf((await r.json()).content), id: String(r.headers.get("x-filament-request-id")) };
};
/** The session's sub-agents. @param {string} id */
const subagentsOf = async (id) => /** @type {any[]} */ ((await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json()).subagents);
/** A run, through the run's route. @param {string} runId */
const runOf = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}`)).json()).run;
/** A run's events so far. @param {string} runId */
const runEvents = async (runId) => /** @type {any[]} */ ((await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0`)).json()).events || []);
/** The fake agent's prompts whose words carry `marker`. @param {string} marker */
const promptsWith = (marker) => lines(join(logs, "prompts.jsonl")).filter((p) => String(p.text).includes(marker));
/** The head of the prompt that carries an agent's turn on past a call kept from running (refusal-words.js `refusedPrompt`). */
const CARRIED = "[Filament: a call of yours was not run.";

test("a sub-agent whose model is a coding agent runs as that agent: in an agent session of its own, in the session's folder, told its part through the agent's system channel; its run hangs off the agent's turn, and its report reaches the agent", async () => {
  const id = await newSession();
  const mark = up.received.length;
  const t = await turn(id, "scout with an agent");
  assert.equal(t.text, "AGENT SAW THE SCOUT");

  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.engine, sa.model, sa.card.tag, sa.may, sa.status], ["acp", "coder-1", "reviewer", "read", "done"]);
  // The agent heard the brief in a session of its own, in the session's folder (a reviewer changes nothing: no worktree).
  const [prompt] = promptsWith(SCOUT.prompt);
  assert.equal(prompt.cwd, folder);
  assert.ok(prompt.text.endsWith(SCOUT.prompt), `its brief, nothing of its session's conversation:
${prompt.text}`);
  const opened = lines(join(logs, "calls.jsonl")).find((c) => c.method === "session/new" && c.sessionId === prompt.sessionId);
  const system = String(opened?.system || "");
  assert.ok(system.includes(`<filament-context kind="${ROLE_BLOCK}">`) && system.includes(SHIPPED_CARDS.reviewer.thinks), "its part rode the agent's system channel");
  // Its run: a sub-agent's, under the agent's turn, the agent's own events on it.
  const run = await runOf(String(sa.runId || sa.exchanges?.at(-1)?.runId));
  assert.deepEqual([run.kind, run.parentId, run.meta?.engine, run.meta?.subagent, run.meta?.card], ["subagent", t.id, "acp", sa.id, "reviewer"]);
  // (fails before: no — a guard the mutation pass asked for: a sub-agent's own calls that never reached its card on the
  // run that launched it passed every test)
  const onTurn = await runEvents(t.id);
  const card = onTurn.find((e) => e.type === "subagent-start" && e.agentId === sa.id);
  assert.ok(card && onTurn.some((e) => e.type === "subagent-tool-start" && e.parent === card.parent), "its agent's call, on its card on the agent's run");
  // The report: the agent's closing words, in the chat's next request.
  const asked = up.received.slice(mark).filter((c) => JSON.stringify(c.body?.messages || []).includes("scout with an agent"));
  assert.match(JSON.stringify(asked.at(-1)?.body.messages), /\[Filament: your background sub-agent sa_[0-9a-f]{8} .*echo\(1\): /);
  // Nothing of its conversation is the session's: one turn, the agent's.
  const archive = /** @type {any} */ (shim.app).memory.archive;
  assert.equal(archive.getTurns(archive.getChain(id).id).length, 1);
});

test("a builder on a coding agent works in its own worktree, which the agent applies; its follow-up goes on in the same agent session; and how each exchange went is kept as a sub-agent's outcome", async (ctx) => {
  // Memory keeps a run's outcome where its autopilot is on (M7-D51).
  const autopilot = /** @type {any} */ (shim.app).config.memory.autopilot;
  Object.assign(autopilot, { enabled: true, tools: false });
  ctx.after(() => Object.assign(autopilot, { enabled: false }));
  const id = await newSession();
  const t = await turn(id, "build with an agent");
  assert.equal(t.text, "AGENT DONE: out.txt is in.");

  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.engine, sa.card.tag, sa.status, sa.work?.applied, sa.exchanges.length], ["acp", "builder", "done", 1, 2]);
  const worktree = String(await taskWorktreePath(folder, sa.id));
  const [built] = promptsWith(BUILD.prompt);
  const [more] = promptsWith("Say it once more.");
  assert.equal(built.cwd.replace(/\\/g, "/"), worktree.replace(/\\/g, "/"), "it worked in its own worktree");
  assert.deepEqual([more.sessionId, more.cwd], [built.sessionId, built.cwd], "its follow-up went on in its agent session");
  assert.ok(built.text.startsWith(SUBAGENT_NOTES.worktree), `its worktree's note and its brief, nothing of its session's conversation:
${built.text}`);
  assert.match(String(sa.exchanges[0].report), /^wrote echo\(1\): /);
  assert.match(String(sa.exchanges[1].report), /^echo\(2\): /);
  // Its write went through Filament's hands into the worktree; the agent's apply brought it into the folder.
  assert.equal(readFileSync(join(folder, "out.txt"), "utf8"), "hello from agent");
  assert.equal(copyState(worktree), "parked", "its copy is parked for its next question");

  const rows = /** @type {any} */ (shim.app.memory).archive.outcomes.list({ since: 0, kind: "subagent" }).filter((/** @type {any} */ o) => o.agent === "builder" && sa.exchanges.some((/** @type {any} */ x) => x.runId === o.request_id));
  assert.deepEqual(rows.map((/** @type {any} */ o) => [o.request_id, o.model, o.ended]).sort(), sa.exchanges.map((/** @type {any} */ x) => [x.runId, "coder-1", "done"]).sort());
});

// (fails before: yes — the session's switch ran a Builder's write to a file in the developer's folder, so its change
// landed past the apply, and it was never told where its worktree is: HarnessV3-TaskGraph-v2 §12.18, V2-0b's drive)
test("a builder on a coding agent is held to its worktree: it is told the folder by name, a file it asks to write in the developer's folder is refused, on its record, and it hears from Filament where the same file is", async () => {
  const id = await newSession();
  const t = await turn(id, "stray with an agent");
  assert.equal(t.text, "AGENT HEARD THE STRAY BUILDER");
  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.engine, sa.card.tag, sa.status], ["acp", "builder", "done"]);
  const slashed = (/** @type {string} */ p) => p.split("\\").join("/");
  const worktree = slashed(String(await taskWorktreePath(folder, sa.id)));
  const [built] = promptsWith("/stray.txt ~hears");
  assert.equal(slashed(built.cwd), worktree, "it worked in its own worktree");
  // Its worktree's note, then the folder by name, then its brief.
  assert.ok(slashed(built.text).startsWith(`${SUBAGENT_NOTES.worktree}\n${slashed(SUBAGENT_NOTES.agentWorktree(built.cwd, folder))}\n`), built.text);
  assert.equal(
    SUBAGENT_NOTES.agentWorktree("W:/t", "P:/proj"),
    "[Filament: your worktree is W:/t. It holds the project's files at the same paths as the developer's folder, P:/proj: where the conversation above or your brief names a file there, the one you read, change and run things on is at the same path under your worktree. Your own tools take full paths: a change to a file outside your worktree is refused (the system temp folder aside, for scratch files of your own), and so is a read or a command in the developer's folder. The commands Filament starts for you (background_command, a terminal it serves) get FILAMENT_WORKTREE and FILAMENT_PROJECT, these two folders, in their environment.]",
  );
  // The write was refused, whatever the session's mode or rules: nobody was asked. Its agent heard only a no: the
  // word that says where the same file is came from Filament, with its hook as its turn would end (k3), as Filament's.
  const stray = `${slashed(folder)}/stray.txt`;
  const word = strayWords({ path: stray }, built.cwd, folder);
  assert.ok(word.includes(`The same file is ${join(built.cwd, "stray.txt")} `), word);
  assert.equal(sa.exchanges[0].report, `permwrite: reject heard:${workerNote({ text: word, from: SHIM })}`);
  assert.deepEqual(hookedIn(join(logs, "calls.jsonl")).filter((w) => w.includes("stray.txt")), [workerNote({ text: word, from: SHIM })], "said once");
  assert.deepEqual(lines(join(logs, "calls.jsonl")).filter((c) => c.method === "queued prompt" && String(c.words).includes("stray.txt")), [], "never queued as a principal's words");
  const rec = await (await shim.api(`/api/requests/${encodeURIComponent(sa.exchanges[0].runId)}`)).json();
  const judged = [...new Set([...((rec.request || rec).priorChanges || []), ...((rec.request || rec).changes || [])].filter((/** @type {string} */ c) => c.startsWith("permission: ")).map(slashed))];
  // (The scripted agent titles every write "Write notes.md"; the file it asked for is the one the refusal names.)
  assert.deepEqual(judged, [`permission: cli asked to write notes.md — refused: ${stray} is outside the worktree it works in (${worktree}), and its change is read from there`], judged.join("\n"));
  assert.ok(!(await runEvents(t.id)).some((e) => e.type === "subagent-ask"), "no question went to the developer");
  assert.equal(existsSync(join(folder, "stray.txt")), false);
});

// (fails before: yes — the switch asked the developer about the command as about any, and their yes wrote the file in
// their folder, past the apply: HarnessV3-TaskGraph-v2 §12.18, TG2-D38)
test("a builder on a coding agent whose command writes a file in the developer's folder: refused each time it tries with nobody asked, on its record, and it hears from Filament where its command belongs, once", async () => {
  const id = await newSession();
  const t = await turn(id, "reach with an agent");
  assert.equal(t.text, "AGENT HEARD THE REACHING BUILDER");
  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.engine, sa.card.tag, sa.status], ["acp", "builder", "done"]);
  const slashed = (/** @type {string} */ p) => p.split("\\").join("/");
  const [built] = promptsWith("/reach.txt ~hears ~again");
  const command = `echo hi > ${slashed(folder)}/reach.txt`;
  const word = strayWords({ command }, built.cwd, folder);
  // It asked twice and was refused twice; the word, the same both times, was said to it once.
  assert.equal(sa.exchanges[0].report, `permbash: reject heard:${workerNote({ text: word, from: SHIM })}`);
  assert.deepEqual(hookedIn(join(logs, "calls.jsonl")).filter((w) => w.includes("Filament refused your command")), [workerNote({ text: word, from: SHIM })], "said once, with its hook (k3)");
  assert.deepEqual(lines(join(logs, "calls.jsonl")).filter((c) => c.method === "queued prompt" && String(c.words).includes("Filament refused your command")), [], "never queued as a principal's words");
  const rec = await (await shim.api(`/api/requests/${encodeURIComponent(sa.exchanges[0].runId)}`)).json();
  const all = (rec.request || rec).changes?.length ? (rec.request || rec).changes : (rec.request || rec).priorChanges || [];
  const judged = all.filter((/** @type {string} */ c) => c.startsWith("permission: "));
  const refused = `permission: cli asked to run \`${command}\` — refused: its command reaches the developer's folder (${folder}), outside the worktree it works in (${built.cwd}): its commands run on its worktree's files`;
  assert.deepEqual(judged, [refused, refused], judged.join("\n"));
  assert.ok(!(await runEvents(t.id)).some((e) => e.type === "subagent-ask"), "no question went to the developer");
  assert.equal(existsSync(join(folder, "reach.txt")), false);
});

// (fails before: yes — the switch ran a worker's read of the developer's folder, so it read the developer's copy, not
// its own with its changes: HarnessV3-TaskGraph-v2 §12.18, TG2-D39)
test("a builder on a coding agent that asks to read a file in the developer's folder: refused with nobody asked, on its record, and it hears from Filament where the same file is", async () => {
  const id = await newSession();
  const t = await turn(id, "peek with an agent");
  assert.equal(t.text, "AGENT HEARD THE PEEKING BUILDER");
  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.engine, sa.card.tag, sa.status], ["acp", "builder", "done"]);
  const slashed = (/** @type {string} */ p) => p.split("\\").join("/");
  const [built] = promptsWith("/README.md ~hears");
  const asked = `${slashed(folder)}/README.md`;
  const word = strayWords({ path: asked, read: "file" }, built.cwd, folder);
  assert.equal(word, `Filament refused your read of ${asked}: that is the developer's folder, and you work in your own worktree, where your own changes are. The same file is ${join(built.cwd, "README.md")} — read that one.`);
  assert.equal(sa.exchanges[0].report, `permread: reject heard:${workerNote({ text: word, from: SHIM })}`);
  const rec = await (await shim.api(`/api/requests/${encodeURIComponent(sa.exchanges[0].runId)}`)).json();
  const judged = [...new Set([...((rec.request || rec).priorChanges || []), ...((rec.request || rec).changes || [])].filter((/** @type {string} */ c) => c.startsWith("permission: ")))];
  assert.deepEqual(judged, [`permission: cli asked to read README.md — refused: ${asked} is the developer's folder, outside the worktree it works in (${built.cwd}), which holds the same files with its own changes`], judged.join("\n"));
  assert.ok(!(await runEvents(t.id)).some((e) => e.type === "subagent-ask"), "no question went to the developer");
});

test("a sub-agent the developer launched on a coding agent: the command the switch asks about waits for the developer, and their yes runs it", async () => {
  const id = await newSession();
  const S = `/api/sessions/${encodeURIComponent(id)}`;
  const launched = await shim.api(`${S}/subagents`, { method: "POST", body: { prompt: "~permbash", description: "Clean the build", deliver: false } });
  assert.equal(launched.status, 200, await launched.clone().text());
  const sid = String((await launched.json()).subagent.id);
  const waiting = await until(async () => (await subagentsOf(id)).find((s) => s.id === sid && s.progress?.asking && s.runId) || null, "its agent to wait for the developer's answer", { timeoutMs: 30_000 });
  assert.deepEqual([waiting.engine, waiting.progress.asking.tool, waiting.progress.asking.args], ["acp", "bash", "rm -rf build"]);
  const yes = await shim.api(`${S}/subagents/${encodeURIComponent(sid)}/answer`, { method: "POST", body: { answer: "yes", allow: true } });
  assert.equal(yes.status, 200, await yes.clone().text());
  const sa = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "its exchange to end");
  assert.deepEqual([sa.status, sa.exchanges[0].report], ["done", "permbash: allow-once"]);
});

test("a sub-agent on a coding agent that the agent messages hears whose message it is, in its running turn", async () => {
  const id = await newSession();
  const t = await turn(id, "message the agent");
  assert.equal(t.text, "AGENT HEARD BACK");
  const [sa] = await subagentsOf(id);
  assert.equal(sa.exchanges[0].report, `heard:${workerNote({ text: TOLD, from: "agent" })}`, "its closing words");
  // (fails before: yes — the message went by `_session/steering`, which interrupts Claude's work at once:
  // HarnessV3-FailurePoints §7.2)
  const calls = lines(join(logs, "calls.jsonl")).filter((c) => String(c.words).includes(TOLD));
  assert.deepEqual(calls.map((c) => c.method), ["queued prompt"], "queued at its agent while it worked, once, and nothing interrupted it");
});

test("a sub-agent on a coding agent that the agent stops: its agent's turn is cancelled, and the agent hears it stopped as it asked", async () => {
  const id = await newSession();
  const t = await turn(id, "stop the agent");
  assert.equal(t.text, "AGENT STOPPED IT");
  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.engine, sa.status], ["acp", "stopped"]);
  const run = await runOf(String(sa.runId));
  assert.equal(run.status, "stopped", "its agent's turn ended at the stop");
  // (fails before: no — a guard the mutation pass asked for: the sub-agent's end lost who stopped it, so the agent heard
  // it stopped as by someone else, and passed every test)
  const heard = up.received.map((c) => JSON.stringify(c.body?.messages || [])).filter((m) => m.includes("stop the agent")).at(-1) || "";
  assert.ok(heard.includes(`(\\"${HANG.description}\\") was stopped as you asked.`), heard.slice(-600));
});

test("a coding agent reviewing a plain folder keeps its session while its verification copy is replaced", async () => {
  const dir = join(logs, "plain");
  const id = await newSession(undefined, "m-1", dir);
  const at = `/api/sessions/${id}/subagents`;
  const set = async (may = "copy") => {
    const r = await shim.api("/api/agents/reviewer", { method: "PUT", body: { may } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  await set();
  try {
    const first = await shim.api(at, { method: "POST", body: { worker: "reviewer", prompt: "Verify plain project.", deliver: false } });
    assert.equal(first.status, 200, await first.clone().text());
    const sid = String((await first.json()).subagent.id);
    for (const n of [1, 2]) {
      if (n === 2) {
        const more = await shim.api(`${at}/${sid}/follow-up`, { method: "POST", body: { prompt: "Verify plain follow-up." } });
        assert.equal(more.status, 200, await more.clone().text());
      }
      const agent = await until(async () => {
        const sa = (await subagentsOf(id)).find(a => a.id === sid);
        return sa && sa.exchanges.length === n && sa.status !== "running" ? sa : null;
      }, "plain verification");
      assert.equal(agent.status, "done", agent.exchanges[n - 1].error);
      assert.equal(agent.may, "copy");
      assert.equal(agent.engine, "acp");
    }
    const [a, b] = promptsWith("Verify plain");
    assert.ok(a.sessionId);
    assert.notEqual(a.cwd, dir);
    assert.deepEqual([a.sessionId, a.cwd], [b.sessionId, b.cwd]);
    assert.ok(!existsSync(a.cwd));
  } finally {
    await set("read");
  }
});

// (fails before: yes — every worker unconditionally took the parent chat's speed)
test("Codex speed follows the worker row across a follow-up and stays independent across chats", async () => {
  const starts = () => lines(join(logs, "cxw.jsonl")).filter((c) => c.method === "turn/start");
  const since = starts().length;
  /** @param {string} name @param {string | undefined} speed @param {(string | undefined)[]} expected */
  const run = async (name, speed, expected, parent = "cxw-1") => {
    const row = { model: "cxw-1", codexSpeed: speed };
    const id = await newSession({ model: { codexSpeed: "fast" }, subagents: { pool: [row] } }, parent);
    const root = `/api/sessions/${encodeURIComponent(id)}`;
    const at = root + "/subagents";
    const launch = await shim.api(at, { method: "POST", body: { worker: "reviewer", prompt: name + " first", deliver: false } });
    assert.equal(launch.status, 200, await launch.clone().text());
    const sid = String((await launch.json()).subagent.id);
    /** @param {number} n */
    const done = async (n) => {
      const sa = await until(async () => {
        const x = (await subagentsOf(id)).find((s) => s.id === sid);
        return x && x.exchanges.length === n && x.status !== "running" ? x : null;
      }, "Codex worker " + name);
      assert.equal(sa.status, "done", sa.exchanges[n - 1].error);
      const rec = await (await shim.api(`/api/requests/${encodeURIComponent(sa.exchanges[n - 1].runId)}`)).json();
      const choice = speed ?? (parent === "m-1" ? "inherit" : n === 1 ? "fast" : "standard");
      assert.deepEqual((rec.request || rec).acp.codexSpeed, { choice, thread: null, served: null });
      assert.deepEqual(sa.exchanges[n - 1].codexSpeed, (rec.request || rec).acp.codexSpeed);
    };
    await done(1);
    const patch = { model: { codexSpeed: "standard" }, subagents: { pool: [{ model: row.model, codexSpeed: "fast" }] } };
    const edited = await shim.api(root + "/settings", { method: "PATCH", body: { patch } });
    assert.equal(edited.status, 200, await edited.clone().text());
    const more = await shim.api(`${at}/${sid}/follow-up`, { method: "POST", body: { prompt: name + " again" } });
    assert.equal(more.status, 200, await more.clone().text());
    await done(2);
    const sent = starts().slice(since).filter((c) => JSON.stringify(c.params.input).includes(name));
    assert.deepEqual(sent.map((c) => c.params.serviceTierForTurn), expected);
    assert.equal(new Set(sent.map((c) => c.params.threadId)).size, 1);
  };
  await Promise.all([run("red-worker", "standard", ["default", "default"]), run("blue-worker", "inherit", [undefined, undefined]), run("green-worker", undefined, ["priority", "default"]), run("idle-worker", undefined, [undefined, undefined], "m-1")]);
});

// (fails before: yes — inheriting Fast could prevent a worker without priority from starting)
test("Codex speed inherited from the chat can fall back to Standard on the worker's own model", async () => {
  const prompt = "Read at the available speed";
  const id = await newSession({ model: { codexSpeed: "fast" }, subagents: { pool: [{ model: "terraw-1" }] } }, "cxw-1");
  const launch = await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`, { method: "POST", body: { prompt, worker: "reviewer", deliver: false } });
  assert.equal(launch.status, 200, await launch.clone().text());
  const sid = String((await launch.json()).subagent.id);
  const sa = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "a worker without Fast");
  assert.deepEqual([sa.status, sa.model], ["done", "terraw-1"], sa.exchanges[0].error);
  assert.deepEqual(sa.exchanges[0].codexSpeed, { choice: "standard", inherited: "fast", thread: null, served: null });
  const sent = lines(join(logs, "cxw.jsonl")).filter((c) => c.method === "turn/start" && JSON.stringify(c.params.input).includes(prompt));
  assert.deepEqual(sent.map((c) => [c.params.model, c.params.serviceTierForTurn]), [["gpt-5.6-terra", "default"]]);
});

// (fails before: yes — an unoffered tier ended the launch before the next approved row had its turn)
test("Codex speed skips an unoffered Fast on a new worker and takes the next row's Standard", async () => {
  const prompt = "Review the next available row";
  const rows = [{ model: "terraw-1", codexSpeed: "fast" }, { model: "cxw-1", codexSpeed: "standard" }];
  const id = await newSession({ subagents: { byCard: { reviewer: rows } } });
  const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
  const launch = await shim.api(at, { method: "POST", body: { prompt, worker: "reviewer", deliver: false } });
  assert.equal(launch.status, 200, await launch.clone().text());
  const sid = String((await launch.json()).subagent.id);
  const sa = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "a worker at Standard");
  assert.deepEqual([sa.status, sa.model], ["done", "cxw-1"]);
  assert.match(sa.models.failed[0].why, /did not offer Fast/);
  const sent = lines(join(logs, "cxw.jsonl")).filter((c) => c.method === "turn/start" && JSON.stringify(c.params.input).includes(prompt));
  assert.deepEqual(sent.map((c) => [c.params.model, c.params.serviceTierForTurn]), [["gpt-6-astra", "default"]]);
});

// (fails before: yes — the first model failed inside the bridge after taking the worker's only launch)
test("a worker list skips a blocked profile before dispatch and says why", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "personal-1", seats: 1 }, { model: "coder-1", seats: 1 }] } });
  const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
  const launched = await shim.api(at, { method: "POST", body: { prompt: "Check the folder", description: "Check it", worker: "reviewer", deliver: false } });
  assert.equal(launched.status, 200, await launched.clone().text());
  const sid = String((await launched.json()).subagent.id);
  const sa = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "the worker to finish");
  assert.deepEqual([sa.model, sa.status], ["coder-1", "done"]);
  assert.deepEqual(sa.models.passed.map((/** @type {any} */ p) => p.model), ["personal-1"]);
  assert.match(sa.models.passed[0].why, /Share worker history/);
  assert.deepEqual(lines(join(logs, "personal.jsonl")), []);
});

// (fails before: yes — an alias of another account's folder was offered as private)
test("a worker list moves on once when an alias is found before the first prompt", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "alias-1", seats: 1 }, { model: "coder-1", seats: 1 }] } });
  const prompt = "Check the aliased folder";
  const launched = await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`, { method: "POST", body: { prompt, worker: "reviewer", deliver: false } });
  assert.equal(launched.status, 200, await launched.clone().text());
  const sid = String((await launched.json()).subagent.id);
  const sa = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "the worker on the next account");
  assert.deepEqual([sa.model, sa.status], ["coder-1", "done"]);
  assert.deepEqual(sa.models.failed.map((/** @type {any} */ p) => p.model), ["alias-1"]);
  assert.match(sa.models.failed[0].why, /Share worker history/);
  assert.equal(lines(join(logs, "alias.jsonl")).some((c) => c.method === "thread/start"), false);
  assert.equal(promptsWith(prompt).length, 1);
});

// (fails before: yes — a known refusal was reported as a started worker)
test("a single blocked worker model refuses at launch without changing the chat model", async () => {
  const id = await newSession(undefined, "personal-1");
  const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
  const launched = await shim.api(at, { method: "POST", body: { model: "personal-1", prompt: "Check it", worker: "reviewer", deliver: false } });
  assert.equal(launched.status, 400);
  assert.match((await launched.json()).error, /Share worker history/);
  assert.deepEqual(await subagentsOf(id), []);
  const calls = () => lines(join(logs, "personal.jsonl")).filter((c) => c.method === "turn/start");
  assert.equal(calls().length, 0);
  await turn(id, "Ordinary chat control");
  assert.equal(calls().length, 1);
  assert.match(JSON.stringify(calls()[0].params.input), /Ordinary chat control/);
});

test("a mixed worker list keeps routing, privacy and Fast refusals distinct", async () => {
  const opened = () => lines(join(logs, "cxw.jsonl")).filter((c) => c.method === "thread/start").length;
  const before = opened();
  const rows = [{ model: "unrouted-1" }, { model: "personal-1" }, { model: "terraw-1", codexSpeed: "fast" }];
  const id = await newSession({ subagents: { byCard: { reviewer: rows } } });
  const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
  const prompt = "Check only the listed rows";
  const launched = await shim.api(at, { method: "POST", body: { worker: "reviewer", prompt, deliver: false } });
  assert.equal(launched.status, 200, await launched.clone().text());
  const sid = (await launched.json()).subagent.id;
  const sa = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "the worker to check Fast");
  assert.deepEqual([sa.model, sa.status, sa.exchanges.length], ["terraw-1", "failed", 1]);
  assert.deepEqual(sa.models.passed.map((/** @type {any} */ p) => p.model), ["unrouted-1", "personal-1"]);
  assert.match(sa.models.passed[0].why, /route/i);
  assert.match(sa.models.passed[1].why, /Share worker history/);
  assert.match(sa.exchanges[0].error, /did not offer Fast/);
  assert.equal(opened(), before);
  assert.deepEqual(sa.models.failed, []);
  for (const name of ["personal", "cxw"]) {
    assert.equal(lines(join(logs, name + ".jsonl")).some((c) => JSON.stringify(c).includes(prompt)), false);
  }
});

/** @param {string} account @param {boolean} shareWorkerHistory */
async function shareHistory(account, shareWorkerHistory) {
  const r = await shim.api(`/api/agent-accounts/${account}`, { method: "PATCH", body: { shareWorkerHistory } });
  assert.equal(r.status, 200, await r.clone().text());
}

for (const account of ["personal", "alias"]) {
  test(`a worker on ${account} waits without a seat, then starts once on a separate profile`, async () => {
    const model = account + "-1";
    const id = await newSession({ subagents: { pool: [{ model, seats: 1 }] } });
    const base = "/api/sessions/" + id;
    const prompt = "Wait for profile " + account;
    const launched = await shim.api(base + "/subagents", { method: "POST", body: { workerChoices: true, prompt, worker: "reviewer", deliver: false } });
    assert.equal(launched.status, 202, await launched.clone().text());
    const { choice } = await launched.json();
    assert.deepEqual([choice.model, choice.upstream, choice.state], [model, account, "waiting"]);
    assert.deepEqual((await (await shim.api(base + "/worker-choices")).json()).choices, [choice]);
    assert.equal(JSON.stringify(choice).includes(logs), false);
    assert.deepEqual(await subagentsOf(id), []);
    const at = base + "/worker-choices/" + choice.id;
    assert.equal((await shim.api(at, { method: "POST", body: { answer: "yes" } })).status, 400);
    const pending = await (await shim.api(base + "/subagents?heads=1")).json();
    assert.deepEqual(pending.workerChoices, [choice]);
    const { target } = await (await shim.api(at + "?model=cxw-1")).json();
    const start = () => shim.api(at, { method: "POST", body: { answer: "start", model: "cxw-1", version: target.version } });
    const replies = await Promise.all([start(), start()]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409], JSON.stringify(await Promise.all(replies.map((r) => r.json()))));
    const sa = await until(async () => {
      const rows = await subagentsOf(id);
      return rows.length && rows[0].status !== "running" ? rows[0] : null;
    }, "the chosen worker");
    assert.deepEqual([sa.model, sa.status], ["cxw-1", "done"]);
    const [after] = (await (await shim.api(base + "/worker-choices")).json()).choices;
    assert.deepEqual([after.state, after.model, after.agent, after.upstream], ["started", "cxw-1", sa.id, "cxw"]);
    assert.equal((await (await shim.api(base + "/subagents?heads=1")).json()).workerChoices?.length || 0, 0);
    for (const name of [account, "cxw"]) {
      const seen = lines(join(logs, name + ".jsonl")).filter((c) => c.method === "turn/start" && JSON.stringify(c.params.input).includes(prompt));
      assert.equal(seen.length, name === account ? 0 : 1);
    }
  });
}

for (const model of ["m-1", "leader-1"]) {
  test(`the ${model} parent finishes normally when the person cancels a blocked worker`, async () => {
    const content = model === "m-1" ? "clean it with a sub-agent"
      : `~mcpcall agent ${JSON.stringify({ description: "Map the folder", prompt: "List files", subagent_type: "reviewer" })}`;
    const id = await newSession({ subagents: { pool: [{ model: "personal-1" }] } }, model);
    const base = "/api/sessions/" + id;
    const parent = shim.api(base + "/turns", { method: "POST", body: { content, workerChoices: true, stream: false } });
    const choice = await until(() => shim.app.subagents.workerChoices(id)[0], "the choice for " + model);
    assert.equal(choice.state, "waiting");
    const reply = await shim.api(base + "/worker-choices/" + choice.id, { method: "POST", body: { answer: "cancel" } });
    assert.equal(reply.status, 200, await reply.clone().text());
    const result = await parent;
    assert.equal(result.status, 200, await result.clone().text());
    const words = textOf((await result.json()).content);
    assert.ok(words, "the main turn still answered");
    assert.deepEqual(await subagentsOf(id), []);
    assert.equal(shim.app.subagents.workerChoices(id)[0].state, "cancelled");
  });
}

test("unattended calls do not open a history choice", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "personal-1" }] } });
  const result = await shim.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    content: "clean it with a sub-agent", workerChoices: true, unattended: true, stream: false,
  } });
  assert.equal(result.status, 200, await result.clone().text());
  assert.equal(textOf((await result.json()).content), "AGENT HEARD THE SUB-AGENT");
  assert.deepEqual(shim.app.subagents.workerChoices(id), []);
  assert.deepEqual(await subagentsOf(id), []);
});

test("Catch me up opens the right answer only after its worker starts", async () => {
  const id = await newSession();
  const base = "/api/sessions/" + id;
  const held = await shim.api(base + "/subagents", { method: "POST", body: {
    start: "catchup", prompt: "What changed?", workerChoices: true, model: "personal-1",
  } });
  assert.equal(held.status, 202, await held.clone().text());
  const { choice } = await held.json();
  assert.equal(choice.catchUp, true);
  assert.equal(choice.agent, undefined);
  const at = base + "/worker-choices/" + choice.id;
  const { target } = await (await shim.api(at + "?model=m-1")).json();
  const started = await shim.api(at, { method: "POST", body: { answer: "start", model: "m-1", version: target.version } });
  assert.equal(started.status, 200, await started.clone().text());
  const receipt = (await started.json()).choice;
  assert.equal(receipt.catchUp, true);
  assert.equal(receipt.agent, (await subagentsOf(id))[0].id);
});

test("a worker preview checks the exact model and profile without starting or consuming the choice", async () => {
  const id = await newSession();
  const base = "/api/sessions/" + id;
  const launch = await shim.api(base + "/subagents", { method: "POST", body: {
    workerChoices: true, prompt: "Review the parser", model: "personal-1", worker: "reviewer", deliver: false,
  } });
  assert.equal(launch.status, 202, await launch.clone().text());
  const { choice } = await launch.json();
  const at = base + "/worker-choices/" + choice.id;
  const preview = (model = "") => shim.api(at + "?model=" + encodeURIComponent(model));
  const privateRow = await preview("cxw-1");
  assert.equal(privateRow.status, 200, await privateRow.clone().text());
  const { target } = await privateRow.json();
  assert.deepEqual([target.model, target.upstream, target.history], ["cxw-1", "cxw", "separate"]);
  assert.ok(target.version);
  assert.equal(JSON.stringify(target).includes(logs), false);
  assert.match((await (await preview("alias-1")).json()).error, /history/i);
  assert.match((await (await preview()).json()).error, /history/i);
  assert.match((await (await preview("unrouted-1")).json()).error, /route/i);
  const provider = (await (await preview("m-1")).json()).target;
  assert.equal(provider.history, null);
  assert.notEqual(provider.version, target.version);
  assert.deepEqual(await subagentsOf(id), []);
  assert.deepEqual((await (await shim.api(base + "/worker-choices")).json()).choices, [choice]);
  const changed = await shim.api(at, { method: "POST", body: { answer: "start", model: "m-1", version: target.version } });
  assert.equal(changed.status, 409);
  assert.match((await changed.json()).error, /changed/i);
  assert.deepEqual(await subagentsOf(id), []);
  assert.equal((await preview("m-1")).status, 200);
  assert.deepEqual((await (await shim.api(base + "/worker-choices")).json()).choices, [choice]);
  assert.ok((await shim.app.subagents.answerWorker(id, choice.id, null)).ok);
  assert.equal((await preview("m-1")).status, 409);
});

test("a one-worker provider choice leaves the Codex pool and history alone", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "personal-1" }] } });
  const base = "/api/sessions/" + id;
  const request = () => shim.api(base + "/subagents", { method: "POST", body: {
    workerChoices: true, prompt: "Check the local parser", worker: "reviewer", deliver: false,
  } });
  const asked = await request();
  assert.equal(asked.status, 202, await asked.clone().text());
  const { choice } = await asked.json();
  const at = base + "/worker-choices/" + choice.id;
  const { target } = await (await shim.api(at + "?model=m-1")).json();
  const answer = await shim.api(at, { method: "POST", body: { answer: "start", model: "m-1", version: target.version } });
  assert.equal(answer.status, 200, await answer.clone().text());
  const sid = (await answer.json()).choice.agent;
  const sa = await until(async () => {
    const row = (await subagentsOf(id)).find((s) => s.id === sid);
    return row && row.status !== "running" ? row : null;
  }, "the provider worker");
  assert.deepEqual([sa.model, sa.status], ["m-1", "done"]);
  const again = await request();
  assert.equal(again.status, 202, await again.clone().text());
  const pending = (await again.json()).choice;
  assert.equal(pending.model, "personal-1");
  assert.ok((await shim.app.subagents.answerWorker(id, pending.id, null)).ok);
});

test("a history choice cannot grant sharing or take an unavailable route", async () => {
  const id = await newSession();
  const base = "/api/sessions/" + id;
  const request = (model = "personal-1") => shim.api(base + "/subagents", { method: "POST", body: { workerChoices: true, prompt: "No consent", model, worker: "reviewer" } });
  assert.equal((await request("unrouted-1")).status, 400);
  for (const model of ["personal-1", "unrouted-1"]) {
    const asked = await request();
    assert.equal(asked.status, 202, await asked.clone().text());
    const { choice } = await asked.json();
    const r = await shim.api(base + "/worker-choices/" + choice.id, { method: "POST", body: { answer: "start", model } });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, model === "personal-1" ? /history/i : /route/i);
  }
  assert.deepEqual(await subagentsOf(id), []);
});

test("the named profile can share after an explicit change and an opted-in list still uses an available worker", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "personal-1" }, { model: "coder-1" }] } });
  const base = "/api/sessions/" + id;
  const body = { workerChoices: true, prompt: "Review settings", worker: "reviewer", deliver: false };
  const fallback = await shim.api(base + "/subagents", { method: "POST", body });
  assert.equal(fallback.status, 200, await fallback.clone().text());
  assert.equal((await fallback.json()).subagent.model, "coder-1");
  const ask = await shim.api(base + "/subagents", { method: "POST", body: { ...body, model: "personal-1" } });
  assert.equal(ask.status, 202, await ask.clone().text());
  const at = base + "/worker-choices/" + (await ask.json()).choice.id;
  await shareHistory("personal", true);
  try {
    const { target } = await (await shim.api(at + "?model=personal-1")).json();
    const start = (/** @type {string} */ version) => shim.api(at, { method: "POST", body: { answer: "start", model: "personal-1", version } });
    const missing = await shim.api(at, { method: "POST", body: { answer: "start", model: "personal-1" } });
    assert.equal(missing.status, 409);
    assert.match((await missing.json()).error, /preview/i);
    const answer = await start(target.version);
    assert.equal(answer.status, 200, await answer.clone().text());
    const sid = (await answer.json()).choice.agent;
    const sa = await until(async () => {
      const row = (await subagentsOf(id)).find((s) => s.id === sid);
      return row && row.status !== "running" ? row : null;
    }, "shared history");
    assert.deepEqual([sa.model, sa.status], ["personal-1", "done"]);
  } finally {
    await shareHistory("personal", false);
  }
});

test("a worker preview does not reserve permission to share the profile", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "personal-1" }, { model: "coder-1" }] } });
  const registry = shim.app.subagents;
  const spec = { origin: /** @type {const} */ ("agent"), chainId: id, worker: "reviewer", prompt: "Check after the profile change", deliver: false };
  await shareHistory("personal", true);
  try {
    const preview = registry.launch({ ...spec, dry: true });
    if (!preview.ok) assert.fail(preview.error);
    assert.equal(preview.dry?.model, "personal-1");
  } finally {
    await shareHistory("personal", false);
  }
  const pinned = registry.launch({ ...spec, model: "personal-1" });
  if (pinned.ok) assert.fail("The pinned worker must not start on either profile");
  assert.match(pinned.error, /Share worker history/);
  const preview = registry.launch({ ...spec, dry: true });
  if (!preview.ok) assert.fail(preview.error);
  assert.equal(preview.dry?.model, "coder-1");
  assert.equal(promptsWith(spec.prompt).length, 0);
  assert.deepEqual(await subagentsOf(id), []);
  const next = registry.launch(spec);
  if (!next.ok) assert.fail(next.error);
  await next.done;
  const rows = await subagentsOf(id);
  assert.deepEqual(rows.map((s) => [s.id, s.model, s.status]), [[next.id, "coder-1", "done"]]);
  assert.equal(promptsWith(spec.prompt).length, 1);
  assert.equal(lines(join(logs, "personal.jsonl")).some((c) => JSON.stringify(c).includes(spec.prompt)), false);
});

// (fails before: yes — a blocked follow-up was accepted and failed inside the bridge)
for (const account of ["personal", "alias"]) {
  test(`blocking ${account} history after a worker runs refuses its follow-up without handing it to the next model`, async () => {
    const id = await newSession({ subagents: { pool: [{ model: `${account}-1`, seats: 1 }, { model: "coder-1", seats: 1 }] } });
    const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
    await shareHistory(account, true);
    try {
      const launched = await shim.api(at, { method: "POST", body: { prompt: "Read the folder", worker: "reviewer", deliver: false } });
      assert.equal(launched.status, 200, await launched.clone().text());
      const sid = String((await launched.json()).subagent.id);
      const sa = await until(async () => {
        const x = (await subagentsOf(id)).find((s) => s.id === sid);
        return x && x.status !== "running" ? x : null;
      }, "the first model to finish");
      assert.deepEqual([sa.model, sa.status], [`${account}-1`, "done"]);
      await shareHistory(account, false);
      const prompt = "Read the private follow-up";
      const r = await shim.api(`${at}/${sid}/follow-up`, { method: "POST", body: { prompt } });
      if (account === "personal") {
        assert.equal(r.status, 400, await r.clone().text());
        assert.match((await r.json()).error, /Share worker history/);
        assert.equal((await subagentsOf(id))[0].exchanges.length, 1);
      } else {
        // The folder alias is discovered by the bridge after dispatch.
        assert.equal(r.status, 200, await r.clone().text());
        const finished = await until(async () => {
          const [x] = await subagentsOf(id);
          return x.exchanges.length === 2 && x.status !== "running" ? x : null;
        }, "refusal before the second prompt");
        assert.deepEqual([finished.model, finished.status], ["alias-1", "failed"]);
        assert.match(finished.exchanges[1].error, /Share worker history/);
      }
      assert.equal(promptsWith(prompt).length, 0);
      assert.equal(lines(join(logs, `${account}.jsonl`)).some((c) => JSON.stringify(c).includes(prompt)), false);
    } finally {
      await shareHistory(account, false);
    }
  });
}

// (fails before: yes — the scheduler waited for a busy slot when sharing was blocked)
test("a blocked planner reports the worker refusal without holding the graph open", async () => {
  const id = await newSession(undefined, "personal-1");
  const { graphs } = /** @type {any} */ (shim.app);
  const r = graphs.apply(id, { action: "add", goal: "Inspect the folder", tasks: [REPORTS] });
  assert.ok(r.ok, r.error);
  try {
    graphs.attach(id, { runId: "blocked-planner", cwd: folder, model: "personal-1", mode: null, thinking: null });
    const task = /** @type {any} */ (shim.app.memory).archive.getChain(id).meta.graph.tasks[0];
    assert.equal(task.state, "failed");
    assert.match(task.why, /planner.*Share worker history/i);
    assert.equal(graphs.owes(id), null);
    assert.deepEqual(await subagentsOf(id), []);
  } finally {
    graphs.detach(id, "blocked-planner");
  }
});

// (fails before: yes — account restrictions appeared only when launching the card)
test("worker card health reflects blocked profiles while the same model can lead a chat", async () => {
  const model = "personal-1";
  const save = async (/** @type {string} */ tag, /** @type {any} */ body) => {
    const res = await shim.api("/api/agents/" + tag, { method: "PUT", body });
    assert.equal(res.status, 200, await res.clone().text());
  };
  try {
    await save("reviewer", { models: [model, "coder-1"] });
    await save("orchestrator", { models: [model], workers: { models: [model], byCard: { reviewer: [{ model }, { model: "coder-1" }] } } });
    const listed = await (await shim.api("/api/agents")).json();
    assert.equal(listed.problems.orchestrator, undefined);
    assert.equal(listed.fallbacks.reviewer?.model, "coder-1");
    assert.match(listed.workerProblems.orchestrator.default, /Share worker history/);
    assert.equal(listed.workerFallbacks.orchestrator.byCard.reviewer.model, "coder-1");
    const status = await (await shim.api("/api/subagents/model-problem?model=" + model)).json();
    assert.equal(status.problem, null);
    assert.equal(status.workerProblem, listed.workerProblems.orchestrator.default);
  } finally {
    await save("reviewer", { models: [] });
    await save("orchestrator", { models: [], workers: null });
  }
});

// (fails before: no — a guard the mutation pass asked for: a worker's spend on an agent billed by use was kept as $0,
// and passed every test)
test("a sub-agent whose agent's login is billed by use: what its turn cost is its spend, on its card", async () => {
  // The agent says who it runs as beside its first turns: asked first, so the sub-agent's turn knows how it is billed.
  const checked = await shim.api("/api/agent-accounts/paid/check", { method: "POST" });
  assert.equal((await checked.json()).agent?.account?.identity?.billing, "metered");
  const id = await newSession({ subagents: { pool: [{ model: "paid-1", seats: 4 }] } });
  const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
  const launched = await shim.api(at, { method: "POST", body: { prompt: "~priced", description: "Map it at a price", worker: "reviewer", deliver: false } });
  assert.equal(launched.status, 200, await launched.clone().text());
  const sid = String((await launched.json()).subagent.id);
  const sa = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "its exchange to end");
  assert.deepEqual([sa.engine, sa.status, sa.exchanges[0].spentUsd], ["acp", "done", 0.0309]);
});

// (fails before: no — a guard for the review of sa_94fe0839, which feared the agent's failed end said before a backup
// served the request: a sub-agent's run has no other candidate, its agent's turn the last, so its end is said once)
test("a sub-agent whose coding agent fails before its first word on a route with a provider backup ends failed, said once: its run asks no backup", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "backedw-1", seats: 4 }] } });
  const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
  const launched = await shim.api(at, { method: "POST", body: { prompt: "~quietspend List the files", description: "Fail quietly", worker: "reviewer", deliver: false } });
  assert.equal(launched.status, 200, await launched.clone().text());
  const sid = String((await launched.json()).subagent.id);
  const sub = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "its exchange to end");
  const ex = sub.exchanges[0];
  assert.deepEqual([sub.status, ex.error], ["failed", "Internal error: the model's server failed mid-turn"], "its agent's end, the run's one");
  const got = await shim.record(String(ex.runId));
  const rec = got.request || got;
  assert.deepEqual([rec.upstream, rec.attempt, rec.failover ?? null], ["cli", 1, null], "no backup asked");
  assert.equal(/** @type {any} */ (shim.app).usage.records.some((/** @type {any} */ r) => r.parentRequest === rec.id), false, "nothing handed on");
});

// (fails before: yes — the review of b1f4c556b: a failed turn's report said $0 and 0 tokens, and its run's end said
// neither tokens nor a cost, though its record kept what it spent)
test("a sub-agent on a coding agent billed by use whose turn fails after it spent: its report and its run's end say what it spent", async () => {
  const checked = await shim.api("/api/agent-accounts/paid/check", { method: "POST" });
  assert.equal((await checked.json()).agent?.account?.identity?.billing, "metered");
  const id = await newSession({ subagents: { pool: [{ model: "paid-1", seats: 4 }] } });
  const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
  const launched = await shim.api(at, { method: "POST", body: { prompt: "~spentfail", description: "Spend, then fail", worker: "reviewer", deliver: false } });
  assert.equal(launched.status, 200, await launched.clone().text());
  const sid = String((await launched.json()).subagent.id);
  const sub = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "its exchange to end");
  const ex = sub.exchanges[0];
  assert.deepEqual([sub.engine, sub.status, ex.spentUsd, ex.tokensIn, ex.tokensOut], ["acp", "failed", 0.0123, 2900, 40], "its report: what its turn cost, and its tokens");
  const run = await runOf(String(sub.runId));
  assert.deepEqual([run.status, run.summary?.inputTokens, run.summary?.outputTokens, run.summary?.childCostUsd], ["error", 600, 40, 0.0123], "its run's end");
});

test("a plain session's sub-agent on a coding agent: nobody can approve its command mid-task, so the switch's question is refused in the loop's words", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "coder-1", seats: 4 }] } });
  const carriedBefore = promptsWith(CARRIED).length;
  const t = await turn(id, "clean it with a sub-agent");
  assert.equal(t.text, "AGENT HEARD THE SUB-AGENT");
  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.engine, sa.team, sa.status], ["acp", null, "done"]);
  // Its agent hears the reject alone (the fixture repeats its `_meta`, which a model never reads): nobody else tells it
  // the loop's words for it, so its turn goes on with them (s4r-ask), as the loop's model reads them in the call's result.
  assert.ok(promptsWith(CARRIED).slice(carriedBefore).some((p) => String(p.text).includes(unattendedAsk("bash", null, "subagent"))), "the loop's words carried its turn on");
  const run = await runOf(String(sa.runId));
  assert.deepEqual([run.kind, run.parentId], ["subagent", t.id]);
  // (fails before: yes — the record said "the person declined" of a question nobody was put; found by E15 step 1's
  // drive, a sub-agent on Codex)
  const rec = await shim.record(String(sa.runId));
  const notes = [...(rec.priorChanges || []), ...(rec.changes || [])].map(String);
  assert.ok(notes.some((n) => /^permission: .*'s request to .* — refused: a sub-agent has nobody to ask \(edit mode\)$/.test(n)), notes.join("\n"));
  assert.ok(!notes.some((n) => /the person declined/.test(n)), "nobody was asked");
  assert.ok(notes.some((n) => /^acp: .+'s turn ended past a call kept from running, its model told none of Filament's words for it: the turn went on with them$/.test(n)), notes.join("\n"));
});

// (fails before: yes — the re-read's finding 17: nothing drove an agent that offers only to always allow its call where
// nobody can be asked, so the words that say why it was refused — its offer, not the mode — were never read)
test("a plain session's sub-agent on a coding agent that offers only to always allow its call: refused with nobody asked, in words that say it offered only an always", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "coder-1", seats: 4 }] } });
  const carriedBefore = promptsWith(CARRIED).length;
  const t = await turn(id, "build it with a sub-agent");
  assert.equal(t.text, "AGENT HEARD THE BUILDER");
  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.engine, sa.status], ["acp", "done"]);
  // Nobody else tells its agent why: its turn goes on with the loop's words for it (s4r-ask).
  assert.ok(promptsWith(CARRIED).slice(carriedBefore).some((p) => String(p.text).includes("a sub-agent cannot ask for it")), "the loop's words carried its turn on");
  const end = (await runEvents(String(sa.runId))).find((e) => e.type === "tool-end" && e.id === "ca1");
  assert.equal(end?.refused, true, JSON.stringify(end));
  assert.match(String(end?.reason), /^Filament, as the agent offered only an always-allow and a sub-agent has nobody to ask/);
  const rec = await shim.record(String(sa.runId));
  const notes = [...(rec.priorChanges || []), ...(rec.changes || [])].map(String);
  assert.ok(notes.some((n) => /^permission: .*'s request to .*make.* — refused: a sub-agent has nobody to ask \(edit mode\)$/.test(n)), notes.join("\n"));
  assert.ok(!notes.some((n) => /declined|keeps this always-allow/.test(n)), "nobody was asked, and no always is kept");
});

// (fails before: yes — the agent's session stayed open after the exchange, for hours: Claude Code keeps a process per
// open session, standing in the sub-agent's worktree, so on Windows the folder could not go and the follow-up failed
// on it; found by E15 step 1's drive)
test("a sub-agent on a coding agent that closes sessions: its exchange ends with its agent session closed and its copy parked, and its follow-up opens the same session again in the same folder", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "closer-1", seats: 4 }] } });
  const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
  const calls = () => lines(join(logs, "closer-calls.jsonl"));
  const launched = await shim.api(at, { method: "POST", body: { prompt: "~writefile", description: "Write the out file", deliver: false } });
  assert.equal(launched.status, 200, await launched.clone().text());
  const sid = String((await launched.json()).subagent.id);
  const sub = async () => /** @type {any} */ ((await subagentsOf(id)).find((s) => s.id === sid));
  await until(async () => (await sub()).status !== "running", "its exchange to end");
  const first = await sub();
  assert.deepEqual([first.engine, first.status, first.shares, first.work?.open], ["acp", "done", null, false]);
  assert.match(String(first.exchanges[0].report), /^wrote echo\(1\): /);
  const worktree = String(await taskWorktreePath(folder, sid));
  const [wrote] = lines(join(logs, "closer-prompts.jsonl"));
  assert.equal(wrote.cwd.replace(/\\/g, "/"), worktree.replace(/\\/g, "/"), "it worked in its own worktree");
  assert.deepEqual(calls().filter((c) => c.sessionId === wrote.sessionId).map((c) => c.method).filter((m) => /^session\/(new|close|resume|load)$/.test(m)), ["session/new", "session/close"], "its agent closed the session as the exchange ended");
  assert.equal(copyState(worktree), "parked", "and its copy parked for its next question");

  const more = await shim.api(`${at}/${sid}/follow-up`, { method: "POST", body: { prompt: "Say it once more." } });
  assert.equal(more.status, 200, await more.clone().text());
  await until(async () => (await sub()).exchanges.length === 2 && (await sub()).status !== "running", "its follow-up to end");
  const second = await sub();
  assert.deepEqual([second.status, second.exchanges[1].status, second.exchanges[1].error ?? null], ["done", "done", null]);
  const [, again] = lines(join(logs, "closer-prompts.jsonl"));
  assert.deepEqual([again.sessionId, again.cwd], [wrote.sessionId, wrote.cwd], "the follow-up went on in its agent session, in its worktree checked out again");
  assert.deepEqual(calls().filter((c) => c.sessionId === wrote.sessionId).map((c) => c.method).filter((m) => /^session\/(new|close|resume|load)$/.test(m)), ["session/new", "session/close", "session/resume", "session/close"], "opened again without a new session, and closed with the follow-up's end");
  assert.equal(copyState(worktree), "parked");
});

// (fails before: no — a guard: E15 step 1's drive could not show it live, every account on the owner's machine
// being signed in)
test("a sub-agent on a coding agent nobody is signed in to: its exchange fails in the words that say where to sign in", async () => {
  const id = await newSession({ subagents: { pool: [{ model: "out-1", seats: 4 }] } });
  const at = `/api/sessions/${encodeURIComponent(id)}/subagents`;
  const launched = await shim.api(at, { method: "POST", body: { prompt: "hello", description: "Signed out", worker: "reviewer", deliver: false } });
  assert.equal(launched.status, 200, await launched.clone().text());
  const sid = String((await launched.json()).subagent.id);
  const sub = await until(async () => {
    const x = (await subagentsOf(id)).find((s) => s.id === sid);
    return x && x.status !== "running" ? x : null;
  }, "its exchange to end");
  assert.deepEqual([sub.engine, sub.status, sub.exchanges[0].report || ""], ["acp", "failed", ""]);
  assert.match(String(sub.exchanges[0].error), /^out is not signed in\. Sign in under Settings → Coding agents in Filament's harness/);
});

test("a graph task's sub-agent on a coding agent reports through Filament's report tool, as the loop's does; one whose turn ends without its report is asked for it once, in the same agent session, and its task fails", async () => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model: "coder-1", seats: 1 }] } });
  const t = await turn(id, "run the graph on an agent");
  assert.ok(t.text.endsWith("GRAPH DONE"), t.text);
  const g = /** @type {any} */ (shim.app).memory.archive.getChain(id).meta.graph;
  assert.deepEqual(g.tasks.map((/** @type {any} */ x) => [x.id, x.state]), [["t1", "done"], ["t2", "failed"]]);
  assert.deepEqual([g.tasks[0].report?.status, g.tasks[0].report?.did, g.tasks[0].report?.met], ["done", REPORTED.did, true], "the report its agent gave through the tool");
  const subs = await subagentsOf(id);
  assert.deepEqual(subs.map((s) => [s.task, s.engine]).sort(), [["t1", "acp"], ["t2", "acp"]]);
  assert.ok(String(subs.find((s) => s.task === "t1").exchanges[0].report).startsWith(`mcp:${REPORT_IN} `), "the tool answered as the loop's does");
  // The report was asked of the one that gave none, once, in its own agent session — never of the one that gave it.
  const [silent] = promptsWith(`Your task: t2 — ${SILENT.name}`);
  // (fails before: no — a guard the mutation pass asked for: sub-agents that shared their session's agent session
  // passed every test)
  assert.notEqual(promptsWith("Your task: t1 — ")[0]?.sessionId, silent.sessionId, "each sub-agent in an agent session of its own");
  // (fails before: no — a guard the mutation pass asked for: a sub-agent handed its session's task graph passed every
  // test) — a task's sub-agent reports on its task; the graph is its planner's.
  const system = String(lines(join(logs, "calls.jsonl")).find((c) => c.method === "session/new" && c.sessionId === silent.sessionId)?.system || "");
  assert.ok(system.includes(`<filament-context kind="${ROLE_BLOCK}">`) && !system.includes(`<filament-context kind="tasks">`), "its part, and none of the graph's");
  const asked = lines(join(logs, "prompts.jsonl")).filter((p) => String(p.text).includes(REPORT_ASK));
  assert.deepEqual(asked.map((p) => p.sessionId), [silent.sessionId]);
  assert.ok((await shim.record(String(subs.find((s) => s.task === "t2").runId))).changes.includes("acp: asked cli for its task's report — its turn would have ended without one"));
});

// (fails before: yes — k3's TE-05: the ask went as a prompt after the agent's turn had ended, which its model reads as the
// person's message)
test("where the coding agent's turn runs its Stop hook, a graph task's sub-agent that would end without its report is asked for it with that hook, once — no prompt after it", async () => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model: "stopper-1", seats: 1 }] } });
  const t = await turn(id, "run the graph on an agent");
  assert.ok(t.text.endsWith("GRAPH DONE"), t.text);
  const g = /** @type {any} */ (shim.app).memory.archive.getChain(id).meta.graph;
  assert.deepEqual(g.tasks.map((/** @type {any} */ x) => [x.id, x.state]), [["t1", "done"], ["t2", "failed"]]);
  const prompts = lines(join(logs, "stopper-prompts.jsonl"));
  const silent = prompts.find((p) => String(p.text).includes(`Your task: t2 — ${SILENT.name}`));
  assert.ok(silent, prompts.map((p) => p.text).join("\n---\n"));
  assert.deepEqual(prompts.filter((p) => p.sessionId === silent.sessionId).length, 1, "its brief alone: no prompt after its turn");
  const stops = lines(join(logs, "stopper-calls.jsonl")).filter((c) => c.method === "hook" && c.event === "Stop" && c.sessionId === silent.sessionId).map((c) => JSON.parse(c.answer));
  assert.deepEqual(stops, [{ decision: "block", reason: REPORT_ASK }, {}], "asked once");
  const reporter = prompts.find((p) => String(p.text).includes("Your task: t1 — "));
  const theirs = lines(join(logs, "stopper-calls.jsonl")).filter((c) => c.method === "hook" && c.event === "Stop" && c.sessionId === reporter?.sessionId).map((c) => JSON.parse(c.answer));
  assert.deepEqual(theirs, [{}], "never of the one that gave it");
  const subs = await subagentsOf(id);
  assert.ok((await shim.record(String(subs.find((s) => s.task === "t2").runId))).changes.includes("acp: asked stopper for its task's report with its Stop hook — its turn would have ended without one"));
});

// (fails before: yes — the re-review of 11-11, finding 8: the prompt that asks for the report went without what comes
// back after the agent's compaction, which then waited for a turn that a task's sub-agent never has)
test("a graph task's sub-agent on a coding agent that compacted with no step after and gave no report: the prompt that asks for it carries what comes back first", async () => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model: "coder-1", seats: 1 }] } });
  const t = await turn(id, "run the compacting graph");
  assert.ok(t.text.endsWith("COMPACT GRAPH DONE"), t.text);
  const [sa] = await subagentsOf(id);
  const [first] = promptsWith(`Your task: t1 — ${COMPACTS.name}`);
  const asked = lines(join(logs, "prompts.jsonl")).filter((p) => p.sessionId === first.sessionId && String(p.text).includes(REPORT_ASK));
  assert.equal(asked.length, 1, "asked once");
  const text = String(asked[0].text);
  assert.ok(text.startsWith("[Filament: You compacted your context just now, and its summary may have left out what stands: here are the skills you had loaded. ") && text.includes("\n\n<skills>\n- filament-setup\n</skills>"), text);
  assert.ok(text.endsWith(`\n\n${REPORT_ASK}`), text);
  const notes = (await shim.record(String(sa.exchanges[0].runId))).changes;
  assert.ok(notes.includes("acp: what comes back after cli's compaction went with the prompt that asked for its task's report"), notes.join("\n"));
});

// (fails before: yes — the review of b1f4c556b: the failed turn's record kept the failing prompt's facts alone, so the
// first prompt's tokens, joined into the turn's result, were dropped and the record kept 0)
test("a graph task's sub-agent on a coding agent whose report, asked for, fails: its record keeps what its first prompt spent", async () => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model: "coder-1", seats: 1 }] } });
  const t = await turn(id, "run the spending graph");
  assert.ok(t.text.endsWith("SPEND GRAPH DONE"), t.text);
  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.engine, sa.status], ["acp", "failed"]);
  const got = await shim.record(String(sa.exchanges[0].runId));
  const rec = got.request || got;
  assert.deepEqual([rec.status, rec.tokens.input, rec.tokens.output, rec.tokens.cacheRead, rec.tokens.cacheWrite], ["error", 10, 46, 100, 2000], "its first prompt's spend");
});

// (fails before: yes — with each prompt's run its own cost, the turn joined kept the later prompt's alone, 0.0309 of the
// two prompts' 0.0618; no against the running total booked whole, which held both)
test("a graph task's sub-agent on Claude asked for its report books both its prompts' runs: each one's own cost, added", async () => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model: "coder-1", seats: 1 }] } });
  const t = await turn(id, "run the twice-priced graph");
  assert.ok(t.text.endsWith("TWICE GRAPH DONE"), t.text);
  const [sa] = await subagentsOf(id);
  const got = await shim.record(String(sa.exchanges[0].runId));
  const rec = got.request || got;
  assert.deepEqual([rec.tokens.input, rec.tokens.output, rec.listCost], [20, 92, 0.0618], "both prompts' tokens, and both runs' cost");
});

/** A graph of one task run on `model`, by the agent's words `run`: the failed sub-agent's record. @param {string} model @param {string} run @param {string} done */
const failedTaskRecord = async (model, run, done) => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model, seats: 1 }] } });
  const t = await turn(id, run);
  assert.ok(t.text.endsWith(done), t.text);
  const [sa] = await subagentsOf(id);
  assert.equal(sa.status, "failed");
  const got = await shim.record(String(sa.exchanges[0].runId));
  return got.request || got;
};

// (fails before: yes — the review of b1f4c556b: its failure's close booked the failing prompt's facts alone, so Codex's and
// Cursor's sub-agents kept none of what their first prompt spent; restored, that close gives 0 here)
test("a graph task's sub-agent on Codex or on Cursor whose report, asked for, fails: its record keeps what its first prompt spent", async (t) => {
  const runs = t.mock.method(CodexBridge.prototype, "run");
  for (const [model, want] of /** @type {const} */ ([["cxw-1", [900, 0, 12]], ["curw-1", [120, 100, 30]]])) {
    const rec = await failedTaskRecord(model, "run the next-failing graph", "NEXT GRAPH DONE");
    if (model === "cxw-1") {
      assert.ok(runs.mock.calls.length);
      for (const { arguments: [o] } of runs.mock.calls) {
        assert.match(o.conversationId, /^subagent:/);
        assert.equal(o.sessionPurpose, "worker");
        assert.equal(o.resumeSessionId, null);
      }
    }
    assert.deepEqual([rec.status, rec.tokens.input, rec.tokens.cacheRead, rec.tokens.output], ["error", ...want], `${model}'s first prompt's spend`);
  }
});

/**
 * The worker's agent makes its next call: what the developer typed waits in Filament for it (HarnessV4_Tasks C34). It
 * has made it once the file is gone.
 */
const nextCall = async () => {
  mkdirSync(join(logs, "ticks"), { recursive: true });
  writeFileSync(join(logs, "ticks", "tick"), "");
  await until(() => !existsSync(join(logs, "ticks", "tick")) || null, "the agent's next call");
};

// (fails before: no — a guard the mutation pass asked for: the developer's note, which a task's agent hears wrapped in
// whose it is, was looked for in the history in its wrapping, so the prompt asking for the report handed the note back
// to the agent as another assistant's turn, and passed every test)
test("a graph task's sub-agent on a coding agent that took the developer's note mid-task is asked for its report without the note handed back", async () => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model: "coder-1", seats: 1 }] } });
  const pending = turn(id, "run the heard graph");
  const sa = await until(async () => (await subagentsOf(id)).find((s) => s.task === "t1" && s.runId) || null, "the task's sub-agent to run", { timeoutMs: 30_000 });
  await until(async () => promptsWith(`Your task: t1 — ${HEARS.name}`).length > 0, "its agent to take its task", { timeoutMs: 20_000 });
  const r = await shim.api(`/api/runs/${encodeURIComponent(String(sa.runId))}/steer`, { method: "POST", body: { kind: "note", text: TOLD, from: "harness" } });
  assert.equal(r.status, 200, await r.clone().text());
  await nextCall();
  assert.ok((await pending).text.endsWith("HEARD GRAPH DONE"));
  const [task] = promptsWith(`Your task: t1 — ${HEARS.name}`);
  const asked = lines(join(logs, "prompts.jsonl")).filter((p) => p.sessionId === task.sessionId && String(p.text).includes(REPORT_ASK));
  assert.equal(asked.length, 1);
  assert.ok(!asked[0].text.includes("Meanwhile"), asked[0].text);
});

// (fails before: yes — the command stood first in the queue and ended the deliveries there: the developer's words after
// it never reached the task's agent, which went on waiting for them; and each prompt of the turn's after its first,
// the report's ask among them, said the command held once more)
test("a graph task's sub-agent on a coding agent holds the developer's command for its run's end, said once across its prompts, and takes the words sent after it", async () => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model: "coder-1", seats: 1 }] } });
  const pending = turn(id, "run the holding graph");
  const sa = await until(async () => (await subagentsOf(id)).find((s) => s.task === "t1" && s.runId) || null, "the task's sub-agent to run", { timeoutMs: 30_000 });
  await until(async () => promptsWith(`Your task: t1 — ${HOLDS.name}`).length > 0, "its agent to take its task", { timeoutMs: 20_000 });
  const runId = String(sa.runId);
  /** The developer's note to the task's run; its id. @param {string} text */
  const note = async (text) => {
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text, from: "harness" } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).message.id);
  };
  // A first word, taken and answered: by then the agent has published its commands, as it does once its session opens.
  const first = await note("Look at the tests first ~again");
  await nextCall();
  await until(async () => (await runEvents(runId)).some((e) => e.type === "round-start" && e.round === 2) || null, "its agent to answer the first word");
  const held = await note("/review the diff");
  const words = await note(TOLD);
  await nextCall();
  await until(async () => (await runEvents(runId)).some((e) => e.type === "steer-read" && e.ids.includes(words)), "its agent to take the words");
  assert.ok((await pending).text.endsWith("HOLDING GRAPH DONE"));
  const reads = (await runEvents(runId)).filter((e) => e.type === "steer-read" || e.type === "steer-unread").map((e) => [e.type, e.ids]);
  assert.deepEqual(reads, [["steer-read", [first]], ["steer-read", [words]], ["steer-unread", [held]]], "the command waits for the run's end");
  const rec = await shim.record(runId);
  assert.ok(rec.changes.includes("acp: asked cli for its task's report — its turn would have ended without one"), rec.changes.join("\n"));
  const said = rec.changes.filter((/** @type {string} */ c) => c === "acp: /review is cli's own command: sent while it worked, it waits for the turn's end and goes as the next message, as typed");
  assert.equal(said.length, 1, rec.changes.join("\n"));
});

// (fails before: no — a guard the mutation pass asked for: a run named for no sub-agent waiting went on as a plain
// turn, and passed every test)
test("a run named for a sub-agent the registry is not waiting for is refused: nothing reaches the agent", async () => {
  const before = lines(join(logs, "prompts.jsonl")).length;
  // As the registry posts a sub-agent's run: Filament's own call, with the house key alone.
  const headers = { "content-type": "application/json", ...houseAuth(), "x-filament-subagent": "sa_nobody", "x-filament-subagent-of": "owner" };
  const r = await fetch(`${shim.url}/v1/messages`, { method: "POST", headers, body: JSON.stringify({ model: "coder-1", max_tokens: 100, messages: [{ role: "user", content: "who waits?" }] }) });
  assert.equal(r.status, 409);
  assert.match(JSON.stringify(await r.json()), /no sub-agent sa_nobody is waiting for its run/);
  assert.equal(lines(join(logs, "prompts.jsonl")).length, before);
});

// (fails before: no — a guard the mutation pass asked for: a sub-agent's run that failed lost the report its agent had
// given, and passed every test) — last here: its agent's process dies.
// (fails before: yes — HarnessV4_Tasks B2: a coding agent's worker kept none of its tool calls in Filament's copy of its
// conversation, and a failed one none of its words: its task's try said nothing of what it did, and the worker that
// took the task next was briefed with how it ended alone)
test("a graph task's sub-agent on a coding agent that fails after a call: its try keeps the call and its last words, and the next worker's brief says them", async () => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model: "coder-1", seats: 1 }] } });
  const t = await turn(id, "run the failing graph");
  assert.ok(t.text.endsWith("FAIL GRAPH DONE"), t.text);
  const [first] = await subagentsOf(id);
  assert.deepEqual([first.task, first.engine, first.status, first.exchanges[0].toolCalls], ["t1", "acp", "failed", 2]);
  const tried = /** @type {any} */ (shim.app).memory.archive.getChain(id).meta.graph.tasks[0];
  assert.deepEqual([tried.state, tried.report?.calls, tried.report?.callsMade, tried.report?.words], ["failed", ["Read README.md", "Edit src/app.js"], 2, "half done"]);
  // The developer sends it back to a new sub-agent, which starts with the next turn.
  const sent = await shim.api(`/api/sessions/${encodeURIComponent(id)}/graph/tasks/t1/start`, { method: "POST", body: { fresh: true } });
  assert.deepEqual([sent.status, (await sent.json()).waits], [200, "turn"]);
  const again = await turn(id, "see the new try through");
  assert.ok(again.text.endsWith("FAIL GRAPH DONE"), again.text);
  const [brief] = promptsWith("An earlier try at this task ended");
  assert.ok(brief && brief.sessionId !== promptsWith(`Your task: t1 — ${FAILS.name}`)[0].sessionId, "a new sub-agent, in an agent session of its own");
  assert.match(String(brief.text), /An earlier try at this task ended: [^\n]+\nIts last words: half done\nIts tool calls:\n- Read README\.md\n- Edit src\/app\.js\n/);
});

test("a graph task's sub-agent whose agent dies after giving its report: its run fails in the failure's words, and its task keeps the report", async () => {
  const id = await newSession({ model: { meta: "orchestrator" }, subagents: { pool: [{ model: "coder-1", seats: 1 }] } });
  const t = await turn(id, "run the crashing graph");
  assert.ok(t.text.endsWith("CRASH GRAPH DONE"), t.text);
  const [sa] = await subagentsOf(id);
  assert.deepEqual([sa.task, sa.status], ["t1", "failed"]);
  assert.match(String(sa.exchanges[0].error), /agent process exited \(code 3\)/);
  const g = /** @type {any} */ (shim.app).memory.archive.getChain(id).meta.graph;
  assert.deepEqual([g.tasks[0].report?.did, g.tasks[0].report?.met], [REPORTED.did, true], "the report its agent gave before it died");
});

// @ts-check
// The signs that an agent drifts from its work (core/drift.js; the owner's of 11-10: state signals only, no step counter),
// said to Filament's loop on a call's result and to a coding agent at its next step (checkpoint.js "action").
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STALE_FILES, changedSecond, driftChanged, driftKept, failedAgain, failingLine, listMoved, listStale, newDriftState, outsideLine, refusalLine, refusedAgain, staleListLine } from "../src/core/drift.js";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { createGraphRunner } from "../src/app/agent/graph-runner.js";
import { changesWhatFailed, toolSetFor } from "../src/app/agent/tools.js";
import { outsideOwnWrites } from "../src/core/task-graph.js";

test("the same command failing a third time in a row with nothing changed between is a sign once; a change, a pass or another command starts its count again", () => {
  const s = newDriftState();
  assert.deepEqual([failedAgain(s, "npm test", true), failedAgain(s, "npm  test", true), failedAgain(s, "npm test", true)], [false, false, true], "its blanks as one");
  assert.equal(failedAgain(s, "npm test", true), false, "once a turn");
  const t = newDriftState();
  const twice = () => [failedAgain(t, "npm test", true), failedAgain(t, "npm test", true)];
  twice();
  driftChanged(t);
  assert.equal(failedAgain(t, "npm test", true), false, "a file changed between");
  twice();
  failedAgain(t, "npm test", false);
  assert.deepEqual(twice(), [false, false], "a pass between");
  failedAgain(t, "npm install", true);
  assert.equal(failedAgain(t, "npm test", true), false, "another command between, which may have changed a file");
  assert.equal(failedAgain(t, "", true), false, "no command");
  // (changed with the owner's of 12-10: one form for both kinds of agent, Filament's brackets — the loop's follows the
  // round's results, where memory tells "[Filament:" from the person's words; the harness article audit)
  assert.match(failingLine("npm test"), /^\[Filament: `npm test` failed a third time in a row, .*say so to the person\.\]$/);
});

// (fails before: yes — the review of 11-11, d-fails: a run was counted by its command's words alone, so `npm test` failing
// once in each of three packages — Codex names the folder of each command — was one command failing a third time)
test("the same command failing in another folder is another run: three folders are no third time in a row, three runs in one are", () => {
  const s = newDriftState();
  assert.deepEqual(["packages/a", "packages/b", "packages/c"].map((where) => failedAgain(s, "npm test", true, where)), [false, false, false], "once in each of three folders");
  assert.deepEqual([failedAgain(s, "npm test", true, "packages/c"), failedAgain(s, "npm test", true, "packages/c")], [false, true], "three times in the last of them");
  const t = newDriftState();
  assert.deepEqual([failedAgain(t, "npm test", true, "packages/a"), failedAgain(t, "npm test", true, "packages/a"), failedAgain(t, "npm test", true)], [false, false, false], "a run that names no folder is not the one that named one");
  assert.deepEqual([failedAgain(t, "npm test", true), failedAgain(t, "npm test", true)], [false, true], "and counts by its command, as the loop's runs do");
});

// (fails before: yes — the review of 11-11, d-fails: the line said "with nothing changed between: run as it is, it will
// fail the same way" — what Filament cannot know: it sees its agent's calls, not a service that came up meanwhile)
test("the failing line says what Filament saw, and promises no outcome", () => {
  const words = "Filament: `npm test` failed a third time in a row, and nothing Filament saw changed between them. Before you run it again, find the cause — read what it said, and the code it names — and where you cannot, say so to the person.";
  // (changed with the owner's of 12-10: one form, Filament's brackets, for the loop as for a coding agent)
  assert.equal(failingLine("npm test"), `[${words}]`);
  assert.equal(failingLine("npm  test "), `[${words}]`);
  assert.doesNotMatch(failingLine("npm test"), /will fail|the same way|with nothing changed/);
});

// (fails before: no — a refactor's guard, the review of 11-11: the loop and a coding agent's turn each wrote the count of
// the files a turn changed, and now ask one function)
test("a turn's second changed file is its second, once: a file changed again is none, and past the second none is asked", () => {
  const changed = new Set();
  assert.equal(changedSecond(changed, "/p/a.txt"), false, "the first");
  assert.equal(changedSecond(changed, "/p/a.txt"), false, "the same file again");
  assert.equal(changedSecond(changed, ""), false, "no file");
  assert.equal(changedSecond(changed, "/p/b.txt"), true, "the second");
  assert.equal(changedSecond(changed, "/p/c.txt"), false, "past the second");
  assert.deepEqual([...changed], ["/p/a.txt", "/p/b.txt"], "and none is kept past it");
});

// (fails before: no — the rule's own rows; a coding agent's calls through it are coder-nudges.test.js's, which failed
// first: the review of 11-11 found the coding path counted a failed run a third time though a sub-agent's change was
// applied between; a lead's worker apply and its tasks' merge went with Teams, the plan's p8)
test("what starts a failed command's count again is one rule: a change, a command, another server's tool not said to only read, a sub-agent's change applied", () => {
  for (const name of ["write", "edit", "bash", "powershell", "bash_background"]) assert.equal(changesWhatFailed(name), true, name);
  assert.equal(changesWhatFailed("mcp__github__create_issue", "mutate", {}), true, "another server's tool");
  assert.equal(changesWhatFailed("mcp__github__get_issue", "read", {}), false, "one said to only read");
  assert.equal(changesWhatFailed("agent", "mutate", { agent_id: "sa_1", apply_changes: true }), true, "a sub-agent's change applied");
  for (const [name, input] of /** @type {[string, any][]} */ ([["read", { path: "a.js" }], ["agent", { agent_id: "sa_1", prompt: "go on" }], ["tasks", { action: "show" }], ["filament_memory_search", { query: "x" }], ["background_command", { id: "bg_1" }]]))
    assert.equal(changesWhatFailed(name, "mutate", input), false, `${name} ${JSON.stringify(input)}`);
});

/**
 * A loop turn whose model makes the calls `script` gives, a command failing as `fails` says: the requests it sent.
 * `graph`: the turn's graph, as turn.js hands it; `tools`: the tools it offers, the agent's own unless given.
 * @param {{ calls: any[][], fails: (command: string) => boolean, graph?: any, root?: string, tools?: any }} o
 */
async function loopTurn({ calls, fails, graph = null, root = tmpdir(), tools = toolSetFor({ delegateRead: false }) }) {
  /** @type {any[]} */
  const sent = [];
  const out = await runAgentTurn(/** @type {any} */ ({
    model: "m",
    root,
    readerModel: "",
    maxTokens: 100,
    thinking: null,
    costOf: () => 0,
    runHand: async (/** @type {string} */ name, /** @type {any} */ input) => {
      if (name === "bash" && fails(String(input.command))) throw Object.assign(new Error(`${input.command} failed`), { exitCode: 1 });
      return `${name} ran`;
    },
    delegateRead: null,
    permissions: null,
    rules: [],
    hooks: null,
    mcpReadOnly: new Set(),
    previewChars: 200,
    messages: [{ role: "user", content: "make the tests pass" }],
    system: "s",
    tools,
    modeNow: () => "auto",
    mailbox: null,
    graph,
    tree: null,
    onEvent: () => {},
    sink: { blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() {}, count() { return 0; } },
    signal: null,
    resume: null,
    call: async (/** @type {any} */ { body }) => {
      sent.push(structuredClone(body));
      const next = calls[sent.length - 1];
      const content = next ? next.map((c, i) => ({ type: "tool_use", id: `c${sent.length}_${i}`, name: c[0], input: c[1] })) : [{ type: "text", text: "Done." }];
      return { ok: true, status: 200, json: { content, usage: { input_tokens: 10, output_tokens: 5 } }, id: null, upstream: "m", retryAfter: null, shouldRetry: null };
    },
  }));
  /** The result the request `n` (1-based) carried for the call before it. @param {number} n */
  const result = (n) => {
    const last = sent[n - 1]?.messages?.at(-1);
    const b = (Array.isArray(last?.content) ? last.content : []).find((/** @type {any} */ x) => x?.type === "tool_result");
    return typeof b?.content === "string" ? b.content : JSON.stringify(b?.content ?? "");
  };
  /** What Filament said after the results the request `n` (1-based) carried: their message's text blocks. @param {number} n */
  const said = (n) => {
    const last = sent[n - 1]?.messages?.at(-1);
    return (Array.isArray(last?.content) ? last.content : []).filter((/** @type {any} */ x) => x?.type === "text").map((/** @type {any} */ x) => x.text).join("\n\n");
  };
  return { out, sent, result, said };
}

// (fails before: yes — the owner's of 11-10, drift: the same failing command run again and again with nothing changed was
// said to nobody)
test("the loop: the third failed run of the same command in a row, with only reads between, carries the line on its result, once", async () => {
  const test3 = ["bash", { command: "npm test" }];
  const look = ["read", { path: "src/a.js" }];
  const { out, result, said } = await loopTurn({ calls: [[test3], [look], [test3], [test3], [test3]], fails: () => true });
  assert.equal(out.status, "done", JSON.stringify(out.notes));
  assert.ok(!said(4).includes("failed a third time"), said(4));
  assert.ok(said(5).endsWith(failingLine("npm test")), said(5));
  // (changed with the owner's of 12-10: the line follows the round's results in a block of its own — the harness article
  // audit; so do this file's other loop lines)
  assert.ok(!result(5).includes("failed a third time"), "the command's result is its own");
  assert.ok(!said(6).includes("failed a third time"), "once");
  assert.ok(out.notes.includes("agent: `npm test` failed a third time in a row, and nothing Filament saw changed between them — Filament said so on its result"), out.notes.join("\n"));
  // A write between, or another command, which may have changed a file: no sign.
  for (const between of [["write", { path: "fix.txt", content: "x" }], ["bash", { command: "npm install" }]]) {
    const changed = await loopTurn({ calls: [[test3], [test3], [between], [test3]], fails: (c) => c === "npm test" });
    assert.ok(!changed.said(5).includes("failed a third time"), `${between[0]}: ${changed.said(5)}`);
  }
});

// (fails before: yes — the review of the drift signals, d-fails: a sub-agent's change applied into the folder between two
// failed runs read as nothing changed; a team's lead's worker apply and its tasks' merge went with Teams, the plan's p8)
test("the loop: a sub-agent's change applied between two failed runs starts the count again", async () => {
  const test3 = ["bash", { command: "npm test" }];
  // The agent's tools with its graph: its apply of a sub-agent's change.
  const own = { tools: toolSetFor({ delegateRead: false, graph: true }), graph: { apply: () => ({ ok: false, error: "nothing here" }), open: () => null, hasOpen: () => true } };
  const apply = ["agent", { agent_id: "sa_1", apply_changes: true }];
  const { sent, said } = await loopTurn({ calls: [[test3], [apply], [test3], [apply], [test3]], fails: () => true, ...own });
  assert.ok(!JSON.stringify(sent).includes("not available here"), "the agent tool is offered");
  assert.ok(!said(6).includes("failed a third time"), said(6));
  // A follow-up, or a mark that the change is in already, writes nothing: the count goes on.
  for (const between of [["agent", { agent_id: "sa_1", prompt: "go on" }], ["agent", { agent_id: "sa_1", mark_applied: true }]]) {
    const { said } = await loopTurn({ calls: [[test3], [between], [test3], [between], [test3]], fails: () => true, ...own });
    assert.ok(said(6).endsWith(failingLine("npm test")), `${JSON.stringify(between[1])}: ${said(6)}`);
  }
});

/**
 * A graph runner over one chat, "c1", its graph kept in memory: the runner, and its graph as kept. `atWork`: the chats
 * whose sub-agents work now. `kept`: what the chat keeps, for a second runner over the same chat — Filament started again.
 * @param {{ atWork?: () => string[], kept?: { meta: Record<string, any> } }} [o]
 */
function rig({ atWork = () => /** @type {string[]} */ ([]), kept = { meta: {} } } = {}) {
  const archive = {
    metaOf: (/** @type {string} */ id, /** @type {readonly string[]} */ keys) => (id === "c1" ? Object.fromEntries(keys.filter((k) => kept.meta[k] !== undefined).map((k) => [k, kept.meta[k]])) : null),
    mergeMeta: (/** @type {string} */ id, /** @type {Record<string, any>} */ patch) => (id === "c1" ? (kept.meta = structuredClone({ ...kept.meta, ...patch })) : null),
    openGraphs: () => [],
  };
  const registry = { slots: () => 4, tell: () => {}, stop: () => ({ ok: true }), resumable: () => null, launch: () => ({ ok: false, error: "no launches here" }), guard: () => {}, atWork };
  const runner = createGraphRunner({ archive, registry: /** @type {any} */ (registry), events: { publish: () => {} }, log: () => {} });
  /** @param {any} input */
  const apply = (input) => {
    const r = /** @type {any} */ (runner.apply("c1", input));
    assert.ok(r.ok, JSON.stringify(r));
    return r;
  };
  return { runner, apply, kept, graph: () => kept.meta.graph };
}

const LEXER = { action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer", writes: ["src/lexer.js", "test/lexer.test.js"] }, { id: "t2", name: "Write the docs", writes: ["docs/**"] }, { id: "t3", name: "Look around" }] };

// (fails before: yes — the owner's of 11-10, drift: a change outside every open task's writes, while the agent's own
// task named its files, was said to nobody)
test("a file the planner changed outside every open task's writes, while its own task that named writes runs, is said once a task", () => {
  const folder = join(tmpdir(), "drift-folder");
  const r = rig();
  r.apply(LEXER);
  assert.equal(r.runner.outside("c1", "src/util.js", folder), null, "no task of its own runs");
  r.apply({ action: "start", ids: ["t3"] });
  assert.equal(r.runner.outside("c1", "src/util.js", folder), null, "its running task named no writes");
  r.apply({ action: "start", ids: ["t1"] });
  assert.equal(r.runner.outside("c1", join(folder, "src", "lexer.js"), folder), null, "within its writes");
  assert.equal(r.runner.outside("c1", "docs/lexer.md", folder), null, "an open task's writes name it: the work may have moved there");
  assert.equal(r.runner.outside("c1", join(folder, "..", "elsewhere.txt"), folder), null, "outside the folder");
  const said = r.runner.outside("c1", join(folder, "src", "util.js"), folder);
  assert.deepEqual(said, { path: "src/util.js", tasks: [{ id: "t1", name: "Write the lexer", writes: ["src/lexer.js", "test/lexer.test.js"] }] });
  assert.equal(r.runner.outside("c1", "src/more.js", folder), null, "once a task");
  assert.equal(
    outsideLine(/** @type {any} */ (said)),
    `[Filament: you changed src/util.js, which no open task's writes name, while you are on t1 "Write the lexer", whose writes are src/lexer.js, test/lexer.test.js. Where the work grew, name it in a task's writes or add a task for it (tasks change, tasks add); where it did not, go back to t1's own files.]`,
  );
  // A file a merge or an apply brought into its folder while it ran is no change of its own to judge.
  const g = r.graph();
  const brought = { ...g, tasks: g.tasks.map((/** @type {any} */ t) => (t.id === "t1" ? { ...t, brought: ["src/merged.js"] } : t)) };
  assert.deepEqual(outsideOwnWrites(brought, "src/merged.js"), []);
  assert.deepEqual(outsideOwnWrites(brought, "src/other.js").map((t) => t.id), ["t1"]);
});

// (fails before: yes — the same, for the loop)
test("the loop: a write outside every open task's writes carries the line on its result, once a task", async () => {
  const root = join(tmpdir(), "drift-loop");
  const r = rig();
  r.apply(LEXER);
  r.apply({ action: "start", ids: ["t1"] });
  const graph = { apply: () => ({ ok: false, error: "x" }), open: () => null, hasOpen: () => true, outside: (/** @type {string} */ f, /** @type {string} */ d) => r.runner.outside("c1", f, d) };
  const write = (/** @type {string} */ path) => [["write", { path, content: "x" }]];
  const { out, said } = await loopTurn({ calls: [write("src/lexer.js"), write("src/util.js"), write("src/more.js")], fails: () => false, graph, root });
  assert.ok(!said(2).includes("no open task's writes"), said(2));
  const line = outsideLine({ path: "src/util.js", tasks: [{ id: "t1", name: "Write the lexer", writes: ["src/lexer.js", "test/lexer.test.js"] }] });
  assert.ok(said(3).endsWith(line), said(3));
  assert.ok(!said(4).includes("no open task's writes"), "once a task");
  assert.ok(out.notes.includes("agent: write changed src/util.js outside every open task's writes while on t1 — Filament said so on its result"), out.notes.join("\n"));
});

// (fails before: yes — the review of 11-11, d-writes: the runner kept which tasks were told by the chat and the task's id,
// for as long as Filament ran, so one told was told again once Filament started again)
test("a task told of a file outside the writes keeps that itself: a start of Filament tells it none again", () => {
  const folder = join(tmpdir(), "drift-folder");
  const r = rig();
  r.apply({ action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer", writes: ["src/lexer.js"] }] });
  r.apply({ action: "start", ids: ["t1"] });
  assert.deepEqual(r.runner.outside("c1", "src/util.js", folder)?.tasks.map((t) => t.id), ["t1"]);
  // Filament started again: a runner anew over what the chat keeps.
  assert.equal(rig({ kept: r.kept }).runner.outside("c1", "src/more.js", folder), null, "once a task, whichever runner");
  assert.equal(r.graph().tasks[0].outsideTold, true, "kept on the task");
  // A coding agent's line goes at its next step: unmarked until it went, then told by the tasks it named.
  const c = rig();
  c.apply({ action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer", writes: ["src/lexer.js"] }] });
  c.apply({ action: "start", ids: ["t1"] });
  assert.ok(c.runner.outside("c1", "src/util.js", folder, { mark: false }));
  assert.ok(c.runner.outside("c1", "src/util.js", folder, { mark: false }), "not told until its line went");
  c.runner.outsideSaid("c1", ["t1"]);
  assert.equal(c.runner.outside("c1", "src/util.js", folder, { mark: false }), null);
  assert.equal(rig({ kept: c.kept }).runner.outside("c1", "src/util.js", folder, { mark: false }), null, "nor once Filament started again");
});

// (fails before: yes — the review of 11-11, d-writes: told by the chat and the task's id, the chat's next graph's task
// that took the id of one told was never told)
test("a later graph's task that takes the id of one told of a file outside the writes is another task: it is told", () => {
  const folder = join(tmpdir(), "drift-folder");
  const r = rig();
  r.apply({ action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer", writes: ["src/lexer.js"] }] });
  r.apply({ action: "start", ids: ["t1"] });
  assert.deepEqual(r.runner.outside("c1", "src/util.js", folder)?.tasks.map((t) => t.id), ["t1"]);
  r.apply({ action: "done", id: "t1", summary: "Wrote it" });
  r.apply({ action: "close", reason: "The lexer is written." });
  r.apply({ action: "add", goal: "Ship the parser", tasks: [{ id: "t1", name: "Write the parser", writes: ["src/parser.js"] }] });
  r.apply({ action: "start", ids: ["t1"] });
  assert.deepEqual(r.runner.outside("c1", "src/util.js", folder), { path: "src/util.js", tasks: [{ id: "t1", name: "Write the parser", writes: ["src/parser.js"] }] });
});

// (fails before: yes — the owner's of 11-10, drift, d-idle: a turn that ended with a task of the planner's own running and
// nothing at work on it went unsaid; through the app, still-open-retold's test of both kinds)
test("a turn's end leaves the planner's running tasks idle only where nothing is at work: a sub-agent of its chat's, its commands", () => {
  const IDLE = "t1 was left running as your last turn ended, with nothing at work on it";
  let working = /** @type {string[]} */ ([]);
  const r = rig({ atWork: () => working });
  r.apply({ action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer" }] });
  r.apply({ action: "start", ids: ["t1"] });
  const where = () => String(r.runner.where("c1"));
  working = ["c1"];
  r.runner.turnEnded("c1");
  assert.ok(!where().includes(IDLE), "a sub-agent of its chat's at work");
  working = ["c2"];
  r.runner.turnEnded("c1", { commands: true });
  assert.ok(!where().includes(IDLE), "a command of its at work");
  // (fails before: yes — the review of the drift signals: come_back has the agent end its turn, and its task was idle)
  r.runner.turnEnded("c1", { comeBack: true });
  assert.ok(!where().includes(IDLE), "a come-back it set, which wakes it");
  r.runner.turnEnded("c1");
  assert.ok(where().includes(IDLE), "another chat's sub-agent is no work on its tasks");
  r.runner.turnEnded("c1", { commands: true });
  assert.ok(!where().includes(IDLE), "a later end with something at work clears the mark, unsaid");
  r.runner.turnEnded("c1");
  assert.ok(String(r.runner.begin("c1")).includes(IDLE), "the turn's start says it");
  assert.ok(!where().includes(IDLE), "once said, the mark goes");
  r.runner.turnEnded("c1");
  assert.ok(!where().includes(IDLE), "once a task");
});

// (fails before: yes — n4, the parity contract's MT-24: a checklist left with work open while files changed under it was
// said to nobody; Claude Code reminds its own model of a list gone stale)
test("a checklist that stands still, work open on it, while three files change is a sign once, until the list moves", () => {
  const s = newDriftState();
  const open = () => 2;
  assert.equal(STALE_FILES, 3);
  assert.deepEqual([listStale(s, "a", "a.txt", open), listStale(s, "a", "./a.txt", open), listStale(s, "b", "b.txt", open), listStale(s, "c", "c.txt", open)], [false, false, false, true], "a file changed again is no new one");
  assert.deepEqual([...s.sinceList.values()], ["a.txt", "b.txt", "c.txt"], "each as its call first named it");
  assert.equal(listStale(s, "d", "d.txt", open), false, "once until the list moves");
  listMoved(s);
  assert.deepEqual(["e", "f", "g"].map((k) => listStale(s, k, `${k}.txt`, open)), [false, false, true], "it moved: counted again");
  // No work open on it, or no list: never — asked only once the files reach the count.
  const t = newDriftState();
  let asked = 0;
  assert.deepEqual(["a", "b", "c", "d"].map((k) => listStale(t, k, k, () => (asked++, 0))), [false, false, false, false]);
  assert.equal(asked, 2);
  assert.equal(
    staleListLine({ files: ["a.txt", "b.txt", "c.txt", "d.txt"], open: 1 }),
    "[Filament: your checklist has not moved while you changed 4 files (a.txt, b.txt, c.txt and 1 more), and 1 of its items is still doing or pending. Tick what is done, or clean the list where it no longer matches the work; where it does, go on.]",
  );
  assert.match(staleListLine({ files: ["a", "b", "c"], open: 2 }), /^\[Filament: .* 2 of its items are still doing or pending\..*\]$/);
});

// (fails before: yes — the same, on the loop)
test("the loop: a checklist left with work open while three files change carries the line on the third's result, once; one kept current, all done, or a stretch of reading carries none", async () => {
  const plan = (/** @type {string[]} */ statuses) => ["plan", { items: statuses.map((status, i) => ({ text: `Write ${"abcd"[i]}.txt`, status })) }];
  const w = (/** @type {string} */ f) => ["write", { path: f, content: "x\n" }];
  const never = () => false;
  const MARK = "your checklist has not moved";
  const stale = await loopTurn({ calls: [[plan(["doing", "pending", "pending"])], [w("a.txt")], [w("b.txt")], [w("c.txt")], [w("d.txt")]], fails: never });
  assert.equal(stale.out.status, "done", JSON.stringify(stale.out.notes));
  assert.ok(!stale.said(4).includes(MARK), stale.said(4));
  assert.ok(stale.said(5).endsWith(staleListLine({ files: ["a.txt", "b.txt", "c.txt"], open: 3 })), stale.said(5));
  assert.ok(!stale.said(6).includes(MARK), "once");
  assert.ok(stale.out.notes.includes("agent: the checklist stood still, 3 items open, while 3 files changed — Filament asked on write's result to tick or clean it"), stale.out.notes.join("\n"));
  // Kept current: each item ticked as its file is written.
  const kept = await loopTurn({ calls: [[plan(["doing", "pending", "pending"])], [w("a.txt")], [plan(["done", "doing", "pending"])], [w("b.txt")], [plan(["done", "done", "doing"])], [w("c.txt")], [w("d.txt")]], fails: never });
  assert.ok(!JSON.stringify(kept.sent).includes(MARK), "a list that moves between the files is no stale one");
  // All done: no work open on it, whatever changes after.
  const done = await loopTurn({ calls: [[plan(["done", "done"])], [w("a.txt")], [w("b.txt")], [w("c.txt")], [w("d.txt")]], fails: never });
  assert.ok(!JSON.stringify(done.sent).includes(MARK));
  // A long stretch of reading moves no file.
  const reading = await loopTurn({ calls: [[plan(["doing", "pending"])], ...Array.from({ length: 12 }, () => [["read", { path: "src/a.js" }]])], fails: never });
  assert.ok(!JSON.stringify(reading.sent).includes(MARK));
});

// (fails before: yes — the review of n4: with the graph on, the count came from the turn's own copy of the list, which a
// tasks call's ticks never reach, and a move was read by the action's word, not by what the call changed)
test("the loop, its checklist on the graph: a tick through the tasks tool, in any of its words, moves the list, a look moves none, and the line counts the items as the graph keeps them", async () => {
  /** A loop's graph on a runner of its own, as turn.js hands it. */
  const onGraph = () => {
    const r = rig();
    return {
      apply: (/** @type {any} */ input) => /** @type {any} */ (r.runner.apply("c1", input)),
      open: () => r.runner.open("c1"),
      hasOpen: () => r.runner.hasOpen("c1"),
      plan: (/** @type {any[]} */ items, /** @type {string | undefined} */ task) => r.runner.plan("c1", items, task ? { task } : undefined),
      checklistOpen: () => r.runner.checklistOpen("c1"),
    };
  };
  const tools = toolSetFor({ delegateRead: false, graph: true });
  const plan = (/** @type {string[]} */ statuses) => ["plan", { items: statuses.map((status, i) => ({ text: `Write ${"abc"[i]}`, status })) }];
  const w = (/** @type {string} */ f) => ["write", { path: f, content: "x\n" }];
  const never = () => false;
  const MARK = "your checklist has not moved";
  // "complete" is the graph's word for done: p1 ticks, the list moved, and three files after it the graph's two open
  // items are said, not the three the turn's copy still shows.
  const ticked = await loopTurn({ calls: [[plan(["doing", "pending", "pending"])], [w("a.txt")], [w("b.txt")], [["tasks", { action: "complete", id: "p1", summary: "a written" }]], [w("c.txt")], [w("d.txt")], [w("e.txt")]], fails: never, graph: onGraph(), tools });
  for (const n of [2, 3, 4, 5, 6, 7]) assert.ok(!ticked.said(n).includes(MARK), `two files, then a tick: nothing yet — ${n}: ${ticked.said(n)}`);
  assert.ok(!ticked.result(5).startsWith("Error"), ticked.result(5));
  assert.ok(ticked.said(8).endsWith(staleListLine({ files: ["c.txt", "d.txt", "e.txt"], open: 2 })), ticked.said(8));
  // A call that only looks moves nothing.
  const looked = await loopTurn({ calls: [[plan(["doing", "pending"])], [w("a.txt")], [w("b.txt")], [["tasks", { action: "show" }]], [w("c.txt")]], fails: never, graph: onGraph(), tools });
  assert.ok(looked.said(6).endsWith(staleListLine({ files: ["a.txt", "b.txt", "c.txt"], open: 2 })), looked.said(6));
  // Every item ticked through the tasks tool: the graph holds none open, whatever the turn's copy says.
  const allTicked = await loopTurn({ calls: [[plan(["doing", "pending"])], [["tasks", { action: "done", id: "p1", summary: "a written" }]], [["tasks", { action: "finish", id: "p2", summary: "b written" }]], [w("a.txt")], [w("b.txt")], [w("c.txt")]], fails: never, graph: onGraph(), tools });
  assert.ok(!JSON.stringify(allTicked.sent).includes(MARK), allTicked.result(4));
});

// (fails before: no — a guard the review of n4 asked for, its design said: a single item at work that spans three files
// is told once — the line asks nothing where the list still matches the work)
test("one item at work across three files is told once, and asked only to tick or clean where the list no longer matches", async () => {
  const one = await loopTurn({ calls: [[["plan", { items: [{ text: "Fix the parser", status: "doing" }] }]], ...["src/parser.js", "test/parser.test.js", "docs/parser.md", "src/lexer.js"].map((f) => [["write", { path: f, content: "x\n" }]])], fails: () => false });
  assert.ok(one.said(5).endsWith(staleListLine({ files: ["src/parser.js", "test/parser.test.js", "docs/parser.md"], open: 1 })), one.said(5));
  assert.match(one.said(5), /where it does, go on\.\]$/);
  assert.ok(!one.said(6).includes("your checklist has not moved"), "once");
});

test("a drift watch kept as plain data goes on where it was: a paused turn's count, its commands told, its told mark and its refusals", () => {
  const s = newDriftState();
  const open = () => 1;
  listStale(s, "a", "a.txt", open);
  listStale(s, "b", "b.txt", open);
  failedAgain(s, "npm test", true);
  refusedAgain(s, "tasks", "pause", "pause needs id", 1);
  const kept = JSON.parse(JSON.stringify(driftKept(s)));
  const back = newDriftState(kept);
  assert.equal(listStale(back, "c", "c.txt", open), true, "the third file, across the pause");
  assert.deepEqual([...back.sinceList.values()], ["a.txt", "b.txt", "c.txt"]);
  assert.equal(listStale(newDriftState(JSON.parse(JSON.stringify(driftKept(back)))), "d", "d.txt", open), false, "told stays told");
  assert.deepEqual([failedAgain(back, "npm test", true), failedAgain(back, "npm test", true)], [false, true], "the failed runs count on too");
  assert.equal(refusedAgain(back, "tasks", "pause", "pause needs id", 2), 2, "and a refusal's");
  assert.deepEqual(driftKept(newDriftState(/** @type {any} */ ({ fails: -2, said: "x", sinceList: [["k"]], staleTold: "yes", refused: [["k"], ["j", { n: 2 }]] }))), { command: "", fails: 0, said: [], sinceList: [], staleTold: false, refused: [] }, "what is not its shape is none of it");
});

const PAUSE_REFUSED = 'pause needs id: the task to pause (you sent ""). Send {"action":"pause","id":"t1","checkpoint":"…"}';

// (fails before: yes — the P0 handoff of 12-19, item 8: chat aiu7zreo's planner sent the same refused tasks call 26 rounds
// on, each round the whole context again, and nothing told it so)
test("a call of Filament's own tools refused again in the same words is a sign at the second, then at each doubling; a pass of that tool starts it again", () => {
  const s = newDriftState();
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((round) => refusedAgain(s, "tasks", "pause", PAUSE_REFUSED, round)), [0, 2, 0, 4, 0, 0, 0, 8]);
  // What names the call's own things — quoted words, ids, numbers — is no other refusal.
  const t = newDriftState();
  assert.equal(refusedAgain(t, "tasks", "done", 'no task "t1" on the graph; t12 is the newest of 14'), 0);
  assert.equal(refusedAgain(t, "tasks", "done", 'no task "fix-login" on the graph; t3 is the newest of 3'), 2, "the same words");
  assert.equal(refusedAgain(t, "tasks", "start", 'no task "t1" on the graph; t12 is the newest of 14'), 0, "another action is another call");
  assert.equal(refusedAgain(t, "agent", "", 'no task "t1" on the graph; t12 is the newest of 14'), 0, "another tool is another call");
  // Another tool's pass, and another refusal of the same tool, leave the count; a pass of the tool starts it again.
  const u = newDriftState();
  refusedAgain(u, "tasks", "pause", PAUSE_REFUSED);
  refusedAgain(u, "agent", "", null);
  refusedAgain(u, "tasks", "keep", "keep needs title");
  assert.equal(refusedAgain(u, "tasks", "pause", PAUSE_REFUSED), 2, "an agent going back and forth between two wrong calls");
  refusedAgain(u, "tasks", "show", null);
  assert.deepEqual([refusedAgain(u, "tasks", "pause", PAUSE_REFUSED), refusedAgain(u, "tasks", "keep", "keep needs title")], [0, 0], "a pass of the tool between");
  assert.equal(refusedAgain(u, "", "pause", PAUSE_REFUSED), 0, "no tool");
});

// (fails before: yes — the calls of one round are sent before any answer came: two alike are one mistake)
test("calls of one round count once; with no round each counts; a turn remembers 50 refusals at most, the oldest going first", () => {
  const s = newDriftState();
  assert.deepEqual([refusedAgain(s, "agent", "", "check needs words", 3), refusedAgain(s, "agent", "", "check needs words", 3), refusedAgain(s, "agent", "", "check needs words", 3)], [0, 0, 0]);
  assert.equal(refusedAgain(s, "agent", "", "check needs words", 4), 2, "the next round");
  const t = newDriftState();
  assert.deepEqual([refusedAgain(t, "agent", "", "check needs words"), refusedAgain(t, "agent", "", "check needs words")], [0, 2]);
  const u = newDriftState();
  for (let i = 0; i <= 50; i++) refusedAgain(u, "tasks", `act${i}`, "no such action");
  assert.equal(u.refused.size, 50);
  assert.deepEqual([refusedAgain(u, "tasks", "act0", "no such action"), refusedAgain(u, "tasks", "act50", "no such action")], [0, 2], "the first gone, the newest kept");
});

// (fails before: yes — a paused turn's count went with it)
test("refusals kept as plain data count on across a pause; the line names the call and the count, and promises nothing", () => {
  const s = newDriftState();
  refusedAgain(s, "tasks", "pause", PAUSE_REFUSED, 1);
  const back = newDriftState(JSON.parse(JSON.stringify(driftKept(s))));
  assert.equal(refusedAgain(back, "tasks", "pause", PAUSE_REFUSED, 1), 0, "its round kept");
  assert.equal(refusedAgain(back, "tasks", "pause", PAUSE_REFUSED, 2), 2);
  assert.equal(
    refusalLine("tasks", "pause", 2),
    "[Filament: your `tasks pause` call was refused twice in the same words, with no tasks call passing between. Read why before you send it again: where it names a field or gives the call's form, send it that way; where it says to wait, or that what you named is gone or not yours to do, go on with other work, or tell the person.]",
  );
  assert.match(refusalLine("agent", undefined, 8), /^\[Filament: your `agent` call was refused 8 times in the same words, with no agent call passing between\./);
});

/** A graph that refuses every call but show, in the words a pause with no id gets. */
const refusingGraph = () => ({
  apply: (/** @type {any} */ i) => (i.action === "show" ? { ok: true, changed: false, text: "t1 doing" } : { ok: false, error: PAUSE_REFUSED }),
  open: () => null,
  hasOpen: () => true,
});

// (fails before: yes — the P0 handoff of 12-19, item 8)
test("the loop: a tasks call refused again in the same words carries the line on its round's results at the second and the fourth; the turn ends as its model ends it", async () => {
  const pause = ["tasks", { action: "pause", id: "", checkpoint: "c" }];
  const look = ["read", { path: "src/a.js" }];
  const tools = toolSetFor({ delegateRead: false, graph: true });
  const { out, said, result } = await loopTurn({ calls: [[pause], [look], [pause], [pause], [pause]], fails: () => false, graph: refusingGraph(), tools });
  assert.equal(out.status, "done", JSON.stringify(out.notes));
  assert.ok(result(2).includes("pause needs id"), result(2));
  assert.ok(!said(2).includes("was refused"), said(2));
  assert.ok(said(4).endsWith(refusalLine("tasks", "pause", 2)), said(4));
  assert.ok(!result(4).includes("was refused"), "the call's result is its own");
  assert.ok(!said(5).includes("was refused"), said(5));
  assert.ok(said(6).endsWith(refusalLine("tasks", "pause", 4)), said(6));
  assert.ok(out.notes.includes("agent: its tasks call was refused 2 times in the same words — Filament said so on its result"), out.notes.join("\n"));
  // A look at the graph between passes; two alike in one round are one; a command failing is no refusal of Filament's.
  assert.ok(!(await loopTurn({ calls: [[pause], [["tasks", { action: "show" }]], [pause]], fails: () => false, graph: refusingGraph(), tools })).said(4).includes("was refused"));
  const pair = await loopTurn({ calls: [[pause, pause], [pause]], fails: () => false, graph: refusingGraph(), tools });
  assert.ok(!pair.said(2).includes("was refused"), pair.said(2));
  assert.ok(pair.said(3).endsWith(refusalLine("tasks", "pause", 2)), pair.said(3));
  const test2 = ["bash", { command: "npm test" }];
  assert.ok(!(await loopTurn({ calls: [[test2], [test2]], fails: () => true })).said(3).includes("was refused"));
});

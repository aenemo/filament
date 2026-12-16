// @ts-check
// A fork takes a copy of its chat's plan (X1 of 12-16, the lead's answers of that day): the task graph and every note
// kept behind it, as they stand in the chat it forked from — which keeps its own, open and as it was. What was at work
// there stays there, paused in the copy with its words. A fork at an earlier turn names what was added or changed there
// since; one whose files are as they were at that turn takes those tasks as not done. Its planner hears all of it at
// the fork's first turn.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as tg from "../src/core/task-graph.js";
import { createGraphRunner } from "../src/app/agent/graph-runner.js";
import { createGraphNotes } from "../src/app/agent/graph-notes.js";
import { createTaskNotes } from "../src/services/task-notes.js";
import { startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";

const T0 = Date.UTC(2026, 11, 16, 9, 0);
const MIN = 60_000;
/** When turn 1 of the chat ended: its calls came before, turn 2's after. */
const END1 = T0 + 10 * MIN;
/** @param {any} r @returns {any} */
const ok = (r) => (assert.ok(r.ok, JSON.stringify(r)), r);
/** @param {any} g @param {string} id @returns {any} */
const task = (g, id) => g.tasks.find((/** @type {any} */ t) => t.id === id);
/** A graph after these calls, each at its time and in its turn. @param {[any, number, number][]} calls @returns {any} */
const after_ = (calls) => calls.reduce((g, [c, at, turn]) => ok(tg.applyTasks(g, c, { at, turn })).graph, /** @type {any} */ (null));
const PLAN = { action: "add", goal: "Ship the parser", tasks: [{ id: "lexer", name: "Write the lexer" }, { id: "parser", name: "Write the parser", needs: ["lexer"] }, { id: "docs", name: "The docs", by: "sub-agent", goal: "docs", steps: ["write"], acceptance: "written", writes: ["README.md"] }] };
/**
 * Turn 1 adds the plan and does the lexer; turn 2 does the parser and adds the tests. @returns {any}
 */
const twoTurns = () =>
  after_([
    [PLAN, T0 + MIN, 1],
    [{ action: "start", ids: ["lexer"] }, T0 + 2 * MIN, 1],
    [{ action: "done", id: "lexer", summary: "the lexer is written" }, T0 + 5 * MIN, 1],
    [{ action: "start", ids: ["parser"] }, T0 + 12 * MIN, 2],
    [{ action: "done", id: "parser", summary: "the parser is written" }, T0 + 20 * MIN, 2],
    [{ action: "add", tasks: [{ id: "tests", name: "Test the parser", needs: ["parser"] }] }, T0 + 25 * MIN, 2],
  ]);
const FROM = { chain: "c1", title: "The parser" };

describe("the core", () => {
  // (fails before: yes — X1: a fork took no plan, and nothing told a task's change after a turn)
  test("a task added or changed after a turn is told by its turn and its times; one kept before Filament timed changes by those it has", () => {
    const g = twoTurns();
    assert.deepEqual(g.tasks.map((/** @type {any} */ t) => [t.id, tg.sinceTurn(t, 1, END1)]), [["lexer", null], ["parser", "changed"], ["docs", null], ["tests", "added"]]);
    const byRunner = { ...task(g, "docs"), changedAt: END1 + MIN };
    assert.equal(tg.sinceTurn(byRunner, 1, END1), "changed", "a change Filament timed after the turn's end");
    const untimed = { ...task(g, "lexer"), state: "done", endedAt: null, changedTurn: 1 };
    assert.equal(tg.sinceTurn(untimed, 1, END1), null, "nothing tells a change it made with no time");
  });

  // (fails before: yes — X1)
  test("a fork at the chat's newest turn takes the plan as it stands; the chat's own is the same object, untouched", () => {
    const g = twoTurns();
    const before = JSON.stringify(g);
    const f = tg.forkedGraph(g, { at: T0 + 40 * MIN, from: FROM, turn: 2, end: T0 + 30 * MIN, files: "now" });
    assert.equal(JSON.stringify(g), before, "the source's graph as it was");
    assert.deepEqual(f.graph.tasks.map((/** @type {any} */ t) => [t.id, t.state]), [["lexer", "done"], ["parser", "done"], ["docs", "waiting"], ["tests", "waiting"]]);
    assert.deepEqual([f.graph.goal, f.graph.startedAt, f.graph.closed, f.graph.rev], [g.goal, g.startedAt, null, 0]);
    assert.deepEqual(f.graph.from?.fork, { turn: 2, files: "now", since: [], stayed: [], untimed: true });
    assert.deepEqual(f.notes, []);
    const words = tg.forkedLines(f.graph, FROM, /** @type {any} */ (f.graph.from?.fork)).join("\n");
    assert.match(words, /^- Forked from the chat "The parser" at its turn 2, with its plan and the notes kept behind it as they stand there now; this fork's files are as they stand now\.\n {2}Nothing of it was added or changed there after turn 2\./);
  });

  // (fails before: yes — X1)
  test("a fork at an earlier turn takes the plan as it stands now, and names exactly what was added or changed after its turn", () => {
    const g = twoTurns();
    const f = tg.forkedGraph(g, { at: T0 + 40 * MIN, from: FROM, turn: 1, end: END1, files: "now" });
    assert.deepEqual(f.graph.tasks.map((/** @type {any} */ t) => [t.id, t.state]), [["lexer", "done"], ["parser", "done"], ["docs", "waiting"], ["tests", "waiting"]], "the folder is shared as it stands: so is the plan");
    assert.deepEqual(f.graph.from?.fork?.since, [{ id: "parser", how: "changed", state: "done" }, { id: "tests", how: "added", state: "waiting" }]);
    const words = String(tg.whereText(f.graph));
    assert.match(words, /\n {2}Added or changed there after turn 1: parser changed \(done\), tests added \(waiting\)\./, words);
    assert.doesNotMatch(words, /lexer (?:added|changed)|docs (?:added|changed)/, "none from before");
  });

  // (fails before: yes — X1)
  test("a task at work in the chat it forked from waits paused in the copy, its words behind it; the chat's own run as it was", () => {
    const working = tg.launched(twoTurns(), "docs", "sa-1", T0 + 31 * MIN, "sub-agent");
    assert.ok(working);
    const before = JSON.stringify(working);
    const f = tg.forkedGraph(/** @type {any} */ (working), { at: T0 + 40 * MIN, from: FROM, turn: 2, end: T0 + 30 * MIN, files: "now" });
    assert.equal(JSON.stringify(working), before);
    assert.equal(task(working, "docs").state, "running", "the chat's own sub-agent runs on");
    assert.deepEqual([task(f.graph, "docs").state, task(f.graph, "docs").checkpoint?.n], ["paused", 1]);
    assert.deepEqual(tg.jobs(f.graph), [], "nothing of it starts in the fork");
    assert.deepEqual(f.notes, [{ task: "docs", title: task(f.graph, "docs").checkpoint.title, text: 'At work in "The parser" as this chat forked from it: its work stayed there, and cannot go on from this fork.' }]);
    assert.deepEqual(f.graph.from?.fork?.stayed, ["docs"]);
    assert.match(String(tg.whereText(f.graph)), /\n {2}At work there as it forked, and paused here: docs — that work stayed there, and cannot go on from this fork\./);
  });

  // (fails before: yes — X1, the lead's answer of 12-16 on a fork whose files are as they were at its turn)
  test("files as they were at the turn: a task done before stays done, one done after is paused with its words and no check's verdict, one added after is not started", () => {
    const g = twoTurns();
    const checked = { ...g, tasks: g.tasks.map((/** @type {any} */ t) => (t.id === "parser" ? { ...t, evidence: "the tests pass", verdict: { kind: "passed", runs: [], unrun: [], output: "", words: "", back: 0, at: T0 + 21 * MIN } } : t)) };
    const f = tg.forkedGraph(checked, { at: T0 + 40 * MIN, from: FROM, turn: 1, end: END1, files: "turn" });
    assert.deepEqual(f.graph.tasks.map((/** @type {any} */ t) => [t.id, t.state]), [["lexer", "done"], ["parser", "paused"], ["docs", "waiting"], ["tests", "waiting"]]);
    assert.deepEqual([task(f.graph, "parser").verdict, task(f.graph, "parser").evidence, task(f.graph, "parser").endedAt], [null, undefined, null], "its check's verdict and evidence stay behind");
    assert.equal(task(f.graph, "lexer").summary, "the lexer is written");
    assert.deepEqual(f.notes.map((n) => [n.task, n.text]), [
      ["parser", `Changed after turn 1 in "The parser"; this fork's files are as they were at turn 1: check whether its work is here before going on.`],
      ["tests", 'Added after turn 1 in "The parser".'],
    ]);
    assert.ok(task(f.graph, "parser").checkpoint, "the paused one's words are its checkpoint");
    assert.equal(task(f.graph, "tests").checkpoint, undefined);
    const words = String(tg.whereText(f.graph));
    assert.match(words, /this fork's files are as they were at turn 1, and notes kept since may tell of work they do not hold\./);
    assert.match(words, /parser changed \(done there, paused here\), tests added \(waiting\)/);
  });

  // (fails before: no — held, and nothing held it: the review of d55c7e38e's mutations F9 and F10)
  test("a task is told added by its add's time where it kept no turn, and changed by its turn where no time says so", () => {
    const g = twoTurns();
    assert.equal(tg.sinceTurn({ ...task(g, "tests"), addedTurn: undefined }, 1, END1), "added", "its add's time alone");
    assert.equal(tg.sinceTurn({ ...task(g, "lexer"), changedTurn: 2 }, 1, END1), "changed", "its turn alone");
  });

  // (fails before: no — held, and nothing held it: the review's F3, F13 and F15)
  test("the copy keeps nothing that was the chat's own: no folder a task stood in, no offer, nothing its answers told, its revisions counted afresh", () => {
    const g = twoTurns();
    const own = /** @type {any} */ ({ ...g, rev: 7, offer: { kind: "plan", at: T0 }, told: { stop: true }, tasks: g.tasks.map((/** @type {any} */ t) => (t.id === "parser" ? { ...t, base: "abc123" } : t)) });
    const f = tg.forkedGraph(own, { at: T0 + 40 * MIN, from: FROM, turn: 2, end: T0 + 30 * MIN, files: "now" });
    assert.deepEqual([f.graph.rev, "offer" in f.graph, "told" in f.graph, task(f.graph, "parser").base], [0, false, false, null]);
  });

  // (fails before: no — held, and nothing held it: the review's F4)
  test("a task whose change waits in the chat it forked from — for an Apply that did not merge, or a rebase — waits paused in the copy", () => {
    const g = twoTurns();
    const waits = /** @type {any} */ ({
      ...g,
      tasks: g.tasks.map((/** @type {any} */ t) =>
        t.id === "docs" ? { ...t, state: "failed", failures: { cause: "merge", count: 1 } } : t.id === "tests" ? { ...t, resume: { agent: "sa-2" }, earlier: { rebased: true } } : t,
      ),
    });
    const f = tg.forkedGraph(waits, { at: T0 + 40 * MIN, from: FROM, turn: 2, end: T0 + 30 * MIN, files: "now" });
    assert.deepEqual([f.graph.from?.fork?.stayed, task(f.graph, "docs").state, task(f.graph, "tests").state], [["docs", "tests"], "paused", "paused"]);
  });

  // (fails before: no — held, and nothing held it: the review's F5)
  test("a fork that shares the files as they stand leaves a task added since as it stands there, and says nothing of it", () => {
    const g = twoTurns();
    const tested = /** @type {any} */ ({ ...g, tasks: g.tasks.map((/** @type {any} */ t) => (t.id === "tests" ? { ...t, state: "done", startedAt: T0 + 26 * MIN, endedAt: T0 + 28 * MIN, summary: "tested" } : t)) });
    const f = tg.forkedGraph(tested, { at: T0 + 40 * MIN, from: FROM, turn: 1, end: END1, files: "now" });
    assert.deepEqual([task(f.graph, "tests").state, task(f.graph, "tests").summary, f.notes], ["done", "tested", []]);
  });

  // (fails before: no — held, and nothing held it: the review's F7)
  test("files as they were at the turn: a task not started yet, changed since, still waits, with its words", () => {
    const g = twoTurns();
    const edited = /** @type {any} */ ({ ...g, tasks: g.tasks.map((/** @type {any} */ t) => (t.id === "docs" ? { ...t, changedTurn: 2 } : t)) });
    const f = tg.forkedGraph(edited, { at: T0 + 40 * MIN, from: FROM, turn: 1, end: END1, files: "turn" });
    assert.equal(task(f.graph, "docs").state, "waiting");
    assert.match(String(f.notes.find((n) => n.task === "docs")?.text), /^Changed after turn 1 in "The parser"/);
  });

  // (fails before: yes — a graph kept before changedAt has no time of Filament's changes)
  test("a graph kept before Filament timed changes says its times do not reach back; a change with no time keeps its state", () => {
    const g = twoTurns();
    const old = { ...g, tasks: g.tasks.map((/** @type {any} */ t) => (t.id === "lexer" ? { ...t, endedAt: null } : t)) };
    const f = tg.forkedGraph(old, { at: T0 + 40 * MIN, from: FROM, turn: 1, end: END1, files: "turn" });
    assert.equal(task(f.graph, "lexer").state, "done");
    assert.match(String(tg.whereText(f.graph)), /Some of its tasks were kept before Filament timed each change: a change Filament made to one of them then \(a sub-agent's end, a check\) is not counted\./);
    const timed = { ...g, tasks: g.tasks.map((/** @type {any} */ t) => ({ ...t, changedAt: t.addedAt })) };
    assert.equal(tg.forkedGraph(timed, { at: T0 + 40 * MIN, from: FROM, turn: 1, end: END1, files: "now" }).graph.from?.fork?.untimed, false);
  });
});

describe("the runner", () => {
  // (fails before: yes — X1: the fork had no graph and none of its lead's notes)
  test("a fork copies the plan and every note behind it, each a copy of its own; the chat's own plan and notes as they were; each change kept takes its time", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-plan-fork-"));
    try {
      let clock = T0 + 40 * MIN;
      const store = createTaskNotes({ dir, now: () => clock });
      /** @type {Map<string, any>} */
      const meta = new Map([["c1", {}], ["c2", {}]]);
      const archive = {
        /** @param {string} id @param {readonly string[]} keys */
        metaOf: (id, keys) => Object.fromEntries(keys.filter((k) => meta.get(id)?.[k] !== undefined).map((k) => [k, meta.get(id)[k]])),
        /** @param {string} id @param {Record<string, any>} patch */
        mergeMeta: (id, patch) => (meta.set(id, structuredClone({ ...meta.get(id), ...patch })), meta.get(id)),
        openGraphs: () => [],
      };
      const registry = { launch: () => ({ ok: false, error: "none" }), slots: () => 4, tell: () => {}, stop: () => ({ ok: true }), resumable: () => null, checkProblem: () => null, guard: () => {} };
      const runner = createGraphRunner({ archive: /** @type {any} */ (archive), registry: /** @type {any} */ (registry), events: { publish: () => {} }, log: () => {}, now: () => clock, notes: createGraphNotes({ notes: store }) });
      const working = /** @type {any} */ (tg.launched(twoTurns(), "docs", "sa-1", T0 + 31 * MIN, "sub-agent"));
      meta.get("c1").graph = { ...working, rev: 7 };
      ok(store.keepNote("c1", working.startedAt, null, { title: "Plan", text: "# The plan", by: "the agent" }));
      ok(store.keepNote("c1", working.startedAt, "lexer", { title: "Where", text: "the lexer's corner cases", by: "the agent" }));
      const source = JSON.stringify(meta.get("c1"));
      const r = runner.fork("c1", "c2", { title: "The parser", turn: 2, end: T0 + 30 * MIN, files: "now" });
      assert.deepEqual(r && r.ok ? [r.tasks, r.files, r.fork.stayed] : r, [4, 4, ["docs"]]);
      assert.equal(JSON.stringify(meta.get("c1")), source, "the chat's own plan byte for byte");
      const copy = meta.get("c2").graph;
      assert.deepEqual([copy.from.chain, copy.closed, task(copy, "docs").state], ["c1", null, "paused"]);
      assert.equal(store.note("c2", copy.startedAt, null, "Plan")?.text, "# The plan");
      assert.equal(store.note("c2", copy.startedAt, "lexer", "Where")?.text, "the lexer's corner cases");
      assert.match(String(store.note("c2", copy.startedAt, "docs", task(copy, "docs").checkpoint.title)?.text), /^At work in "The parser"/);
      assert.equal(store.note("c1", copy.startedAt, "docs", task(copy, "docs").checkpoint.title), null, "the fork's words are its own");
      ok(store.keepNote("c2", copy.startedAt, null, { title: "Plan", text: "# The fork's plan", by: "the agent" }));
      ok(store.keepNote("c1", copy.startedAt, "lexer", { title: "Where", text: "changed in the source", by: "the agent" }));
      assert.equal(store.note("c1", copy.startedAt, null, "Plan")?.text, "# The plan", "a keep in the fork reaches no note of the source's");
      assert.equal(store.note("c2", copy.startedAt, "lexer", "Where")?.text, "the lexer's corner cases", "nor one in the source the fork's");
      // The fork's keep timed what it changed alone: the rest kept the times they had.
      assert.deepEqual(copy.tasks.map((/** @type {any} */ t) => [t.id, t.changedAt ?? null]), [["lexer", null], ["parser", null], ["docs", T0 + 40 * MIN], ["tests", null]]);
      assert.equal(runner.fork("c2", "c3", { title: "", turn: 1, end: END1, files: "now" })?.ok, true);
      meta.get("c1").graph = { ...working, closed: { at: clock, reason: "done" } };
      assert.equal(runner.fork("c1", "c4", { title: "", turn: 1, end: END1, files: "now" }), null, "a closed plan goes with no fork");
    } finally {
      void removeDirs(dir);
    }
  });

  // (fails before: yes — the review of b5b6b5d49 (T1): x-sec-chat passed whole with the parent's src, so nothing held
  // that a turn's start times no change of a task it only counts, or tells the planner was left idle)
  test("a turn's start counts a running task's turns and tells the planner it was left idle, and times no change of its work", () => {
    const meta = new Map([["c1", /** @type {any} */ ({})]]);
    const archive = {
      /** @param {string} id @param {readonly string[]} keys */
      metaOf: (id, keys) => Object.fromEntries(keys.filter((k) => meta.get(id)?.[k] !== undefined).map((k) => [k, meta.get(id)[k]])),
      /** @param {string} id @param {Record<string, any>} patch */
      mergeMeta: (id, patch) => (meta.set(id, structuredClone({ ...meta.get(id), ...patch })), meta.get(id)),
      openGraphs: () => [],
    };
    const registry = { launch: () => ({ ok: false, error: "none" }), slots: () => 4, tell: () => {}, stop: () => ({ ok: true }), resumable: () => null, checkProblem: () => null, guard: () => {} };
    const runner = createGraphRunner({ archive: /** @type {any} */ (archive), registry: /** @type {any} */ (registry), events: { publish: () => {} }, log: () => {}, now: () => T0 + 50 * MIN });
    const g = twoTurns();
    const changedAt = T0 + 12 * MIN;
    meta.get("c1").graph = { ...g, rev: 3, tasks: g.tasks.map((/** @type {any} */ t) => (t.id === "parser" ? { ...t, state: "running", endedAt: null, summary: "", idle: true, changedAt } : t)) };
    runner.opening("c1").begun();
    const parser = task(meta.get("c1").graph, "parser");
    assert.deepEqual([parser.quiet, parser.idleTold, parser.idle, parser.changedAt], [1, true, undefined, changedAt]);
  });

  // (the review of b5b6b5d49: a mark of what the planner was told, added to a task later and left out of TOLD_MARKS,
  // would be timed as a change of its work, and a fork at an earlier turn would name the task changed)
  test("every field of a task is its work or what its planner was told of it: a new one is named one or the other here", () => {
    const WORK = [
      "id", "name", "needs", "writes", "acceptance", "check", "checkBy", "verdict", "by", "goal", "steps", "state", "summary", "why", "addedAt",
      "startedAt", "endedAt", "agent", "tries", "resume", "failures", "unreviewed", "note", "report", "earlier", "rebases", "overlapped", "merged",
      "stopped", "spentUsd", "ranAs", "review", "reviews", "reviewer", "step", "overruled", "overruledBy", "gate", "run", "items", "result",
      "progress", "checklist", "took", "item", "blocked", "list", "againAt", "thread", "foundBy", "checkpoint", "evidence", "changed",
      "changedMore", "base", "side", "helper", "slot", "proposed", "under", "round", "addedTurn", "changedTurn", "changedAt", "brought",
      "uncommitted", "pendingPaths", "workspace",
    ];
    const source = readFileSync(new URL("../src/core/task-graph.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const block = source.slice(source.indexOf("@typedef {object} Task\n"), source.indexOf("*/", source.indexOf("@typedef {object} Task\n")));
    /** Each property's name, past its type's braces, however they nest. @type {string[]} */
    const fields = [];
    for (const at of block.matchAll(/@property \{/g)) {
      let i = /** @type {number} */ (at.index) + "@property {".length;
      for (let depth = 1; depth; i++) depth += block[i] === "{" ? 1 : block[i] === "}" ? -1 : 0;
      fields.push(/** @type {string} */ (/^\s*\[?([A-Za-z_]\w*)/.exec(block.slice(i))?.[1]));
    }
    assert.ok(fields.length > 60, `${fields.length} fields read`);
    assert.deepEqual(fields.filter((f) => !tg.TOLD_MARKS.includes(f)).sort(), [...WORK].sort(), "a field neither named here nor in TOLD_MARKS");
    assert.deepEqual(tg.TOLD_MARKS.filter((f) => !fields.includes(f)), [], "a told mark no task holds");
  });
});

describe("end to end: a fork through a real Filament", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** A request's newest tool result's text, by its call's id. @param {any} body @param {string} id */
  const resultOf = (body, id) => {
    const b = (body?.messages?.at(-1)?.content || []).find?.((/** @type {any} */ x) => x?.type === "tool_result" && x.tool_use_id === id);
    return b ? (typeof b.content === "string" ? b.content : (b.content || []).map((/** @type {any} */ x) => x.text || "").join("")) : null;
  };
  /** @param {any[]} blocks @param {string} [stop] */
  const reply = (blocks, stop = "end_turn") => anthropicReply("", { model: "brain-model", stop, blocks });
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-plan-fork-app-"));
    up = await fakeUpstream(async (c) => {
      if (c.kind !== "anthropic") return undefined;
      const body = c.body || {};
      if (!(body.tools || []).length) return anthropicReply("A title", { model: "brain-model" });
      if (resultOf(body, "start") !== null) return reply([{ type: "text", text: "On it." }]);
      if (resultOf(body, "keep") !== null) return reply([{ type: "tool_use", id: "start", name: "tasks", input: { action: "start", ids: ["lexer"] } }], "tool_use");
      if (resultOf(body, "add") !== null) return reply([{ type: "tool_use", id: "keep", name: "tasks", input: { action: "keep", title: "Plan", text: "# The plan" } }], "tool_use");
      if (JSON.stringify(body.messages.at(-1)).includes("Plan the parser")) return reply([{ type: "tool_use", id: "add", name: "tasks", input: { ...PLAN, tasks: PLAN.tasks.slice(0, 2) } }], "tool_use");
      // A chat in a repository: its plan, then a file written, so its turn leaves a snapshot a fork checks out.
      if (resultOf(body, "write") !== null) return reply([{ type: "text", text: "Written." }]);
      if (resultOf(body, "plan") !== null) return reply([{ type: "tool_use", id: "write", name: "write", input: { path: "notes.md", content: "turn one\n" } }], "tool_use");
      if (JSON.stringify(body.messages.at(-1)).includes("Plan the notes")) return reply([{ type: "tool_use", id: "plan", name: "tasks", input: { action: "add", goal: "The notes", tasks: [{ id: "notes", name: "Write the notes" }] } }], "tool_use");
      return reply([{ type: "text", text: "ok" }]);
    });
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await up?.close();
    await removeDirs(shim?.dataDir, root);
  });
  /** @param {string} id */
  const graphOf = async (id) => /** @type {any} */ ((await (await shim.api(`/api/sessions/${encodeURIComponent(id)}`)).json()).inForce?.graph ?? null);

  // (fails before: no — held, and nothing held it: the review of d55c7e38e's mutation F11, the fork's files always taken
  // as they stand)
  test("a fork with a worktree checked out from its turn's snapshot takes the plan as of files that were at that turn", async () => {
    const repo = join(root, "repo");
    mkdirSync(repo);
    const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: repo, windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "readme.md"), "the notes\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: repo, model: "agent/brain-model", preset: "plain", settings: { loop: { permissions: "auto" } } } });
    const path = `/api/sessions/${encodeURIComponent(String((await created.json()).id))}`;
    for (const content of ["Plan the notes", "Thanks"]) assert.equal((await shim.api(`${path}/turns`, { method: "POST", body: { stream: false, content } })).status, 200);
    const r = await shim.api(`${path}/fork`, { method: "POST", body: { atTurn: 1, worktree: true } });
    assert.equal(r.status, 200, await r.clone().text());
    const fork = await r.json();
    assert.ok(fork.tree?.worktree, JSON.stringify(fork.tree));
    assert.deepEqual([fork.graph?.fork?.files, fork.graph?.fork?.turn], ["turn", 1]);
  });

  // (fails before: yes — X1: "No graph yet" in the fork, and its lead's notes were gone from it)
  test("a fork takes a copy of the plan and its notes, the chat's own staying open as it was; a worktree asked for with no snapshot shares the files as they stand", async () => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { loop: { permissions: "auto" } } } });
    const id = String((await created.json()).id);
    const path = `/api/sessions/${encodeURIComponent(id)}`;
    for (const content of ["Plan the parser", "Thanks"]) assert.equal((await shim.api(`${path}/turns`, { method: "POST", body: { stream: false, content } })).status, 200);
    const own = JSON.stringify(await graphOf(id));
    const r = await shim.api(`${path}/fork`, { method: "POST", body: { atTurn: 2 } });
    assert.equal(r.status, 200, await r.clone().text());
    const fork = await r.json();
    assert.deepEqual([fork.graph?.ok, fork.graph?.tasks, fork.graph?.fork?.files, fork.graph?.fork?.turn], [true, 2, "now", 2]);
    const copy = await graphOf(fork.chainId);
    assert.deepEqual([copy.tasks.map((/** @type {any} */ t) => [t.id, t.state]), copy.from?.chain, copy.closed], [[["lexer", "paused"], ["parser", "waiting"]], id, null]);
    assert.equal(JSON.stringify(await graphOf(id)), own, "the chat's own plan, open and as it was");
    const note = await (await shim.api(`/api/sessions/${encodeURIComponent(fork.chainId)}/graph/kept?note=Plan`)).json();
    assert.equal(note?.note?.text, "# The plan");
    const tree = await (await shim.api(`${path}/fork`, { method: "POST", body: { atTurn: 1, worktree: true } })).json();
    assert.match(String(tree.tree?.note), /has no working-tree snapshot/);
    assert.equal(tree.graph?.fork?.files, "now", "no files of turn 1 to check out: the fork shares them as they stand");
    // Its planner hears it in the fork's next turn.
    up.reset();
    assert.equal((await shim.api(`/api/sessions/${encodeURIComponent(fork.chainId)}/turns`, { method: "POST", body: { stream: false, content: "Go on" } })).status, 200);
    const asked = up.received.find((c) => (c.body?.tools || []).length && JSON.stringify(c.body.messages.at(-1)).includes("Go on"));
    assert.match(JSON.stringify(asked?.body.messages.at(-1)), /Forked from the chat/);
  });
});

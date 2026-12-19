// @ts-check
// A tasks call whose other fields come at their empty defaults ("", 0, false, []) reads as the call alone (the P0
// handoff of 12-19, item 8): OpenAI's Responses API made the tool strict where its schema left strict unsaid, and chat
// aiu7zreo's planner sent every field so — keep with from:0, read with text:"", pause with ids:[] beside its id — each
// refused though it said nothing more. A field that holds a value is refused where the action takes none, as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TASKS_TOOL } from "../src/app/agent/tools.js";
import { applyTasks } from "../src/core/task-graph.js";

const T0 = Date.UTC(2026, 11, 19, 12, 0);
/**
 * The call with every field of the tool's it leaves out at its empty default, as a strict schema has the model send
 * it. An enum's field is left out: its empty value is one of its words, which a model picks.
 * @param {Record<string, any>} call
 */
const filled = (call) => {
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, p] of Object.entries(/** @type {Record<string, any>} */ (TASKS_TOOL.input_schema.properties)))
    if (!p.enum) out[k] = p.type === "string" ? "" : p.type === "integer" ? 0 : p.type === "boolean" ? false : [];
  return { ...out, ...call };
};
/** @param {any} graph @param {Record<string, any>} call */
const run = (graph, call) => applyTasks(graph, call, { at: T0 });
/** @param {any} r */
const okGraph = (r) => {
  assert.ok(r.ok, JSON.stringify(r));
  return r.graph;
};

// (fails before: yes — the filled keep, read, find, pause, done by its entries and change were refused)
test("each action's call, its other fields at their empty defaults, does what the call alone does", () => {
  const g0 = okGraph(run(null, { action: "add", goal: "Fix the login redirect", tasks: [{ id: "t1", name: "Find the cause" }, { id: "t2", name: "Fix it", needs: ["t1"] }] }));
  const g1 = okGraph(run(g0, { action: "start", ids: ["t1"] }));
  /** @type {[any, Record<string, any>][]} */
  const calls = [
    [g0, { action: "show" }],
    [g0, { action: "start", ids: ["t1"] }],
    [g0, { action: "start", id: "t1" }],
    [g1, { action: "keep", id: "t1", title: "Checkpoint", text: "where it stands" }],
    [g1, { action: "read", id: "t1", title: "Checkpoint" }],
    [g1, { action: "find", words: "retry backoff" }],
    [g1, { action: "pause", id: "t1", checkpoint: "the cause is in the router" }],
    [g1, { action: "done", id: "t1", summary: "found it" }],
    [g1, { action: "done", tasks: [{ id: "t1", summary: "found it" }] }],
    [g1, { action: "change", tasks: [{ id: "t2", name: "Fix it in the router", needs: ["t1"] }] }],
    [g1, { action: "drop", ids: ["t2"], reason: "not needed" }],
    [g1, { action: "close", reason: "done" }],
  ];
  for (const [graph, call] of calls) {
    const alone = run(graph, call);
    assert.ok(alone.ok, `${JSON.stringify(call)}: ${JSON.stringify(alone)}`);
    assert.deepEqual(run(graph, filled(call)), alone, JSON.stringify(call));
  }
  // A change's task given needed_by empty: add's field, and nothing in it.
  const change = { action: "change", tasks: [{ id: "t2", name: "Fix it in the router", needed_by: [] }] };
  assert.deepEqual(run(g1, change), run(g1, { action: "change", tasks: [{ id: "t2", name: "Fix it in the router" }] }));
});

// (fails before: no — a guard: a value where the action takes none is still the mistake it was)
test("a field that holds a value is still refused where the action takes none; no id at all is still asked for", () => {
  const g0 = okGraph(run(null, { action: "add", goal: "Fix the login redirect", tasks: [{ id: "t1", name: "Find the cause" }, { id: "t2", name: "Fix it", needs: ["t1"] }] }));
  const g1 = okGraph(run(g0, { action: "start", ids: ["t1"] }));
  /** @param {any} graph @param {Record<string, any>} call */
  const error = (graph, call) => {
    const r = /** @type {any} */ (run(graph, call));
    assert.equal(r.ok, false, JSON.stringify(call));
    return String(r.error);
  };
  assert.match(error(g1, { action: "keep", id: "t1", title: "c", text: "w", from: 3 }), /from is read's/);
  assert.match(error(g1, { action: "read", id: "t1", title: "c", text: "words" }), /text is keep's/);
  assert.match(error(g1, { action: "find", words: "retry", title: "c" }), /title is read's/);
  assert.match(error(g1, { action: "change", tasks: [{ id: "t2", name: "n", needed_by: ["t1"] }] }), /needed_by is add's/);
  assert.match(error(g1, { action: "pause", ids: [], id: "", checkpoint: "c" }), /^pause needs id/);
  assert.match(error(g1, { action: "drop", ids: [], reason: "r" }), /^drop needs ids/);
});

// @ts-check
// Agents a turn starts after it took another model run on it (the owner's of 12-05: "i should be able to switch models
// and efforts in a running turn"): the loop hands its sub-agent door and its graph what it runs on now (turn.js
// `runsNow`), read at each launch, where they took the model and thinking it began on. One running already keeps its
// own. Through the app: a sub-agent the agent launches after the switch runs on the new model. The graph's runner: a
// task started while the turn runs on another model starts on it.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createGraphRunner } from "../src/app/agent/graph-runner.js";
import { startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const CHILD = "You are a sub-agent run by Filament";

// (fails before: yes — the graph's runner started every task on the model the turn began on)
test("the graph's runner: a task started while the turn runs on another model starts on it, its thinking with it; a turn that never moves starts its tasks on its own", () => {
  /** @type {Map<string, any>} */
  const chains = new Map([["c1", { id: "c1", meta: {} }], ["c2", { id: "c2", meta: {} }]]);
  /** @type {any[]} */
  const launches = [];
  const registry = {
    launch: (/** @type {any} */ spec) => (launches.push(spec), { ok: true, id: `sa-${launches.length}`, done: new Promise(() => {}) }),
    resumeTask: () => ({ ok: false, error: "no" }),
    slots: () => 4,
    tell: () => {},
    stop: () => ({ ok: true }),
    resumable: () => null,
    checkProblem: () => null,
    guard: () => {},
  };
  const archive = {
    /** @param {string} id @param {readonly string[]} keys */
    metaOf: (id, keys) => {
      const c = chains.get(id);
      return c ? Object.fromEntries(keys.filter((k) => c.meta?.[k] !== undefined).map((k) => [k, c.meta[k]])) : null;
    },
    mergeMeta: (/** @type {string} */ id, /** @type {any} */ patch) => {
      const c = chains.get(id);
      c.meta = structuredClone({ ...c.meta, ...patch });
      return c.meta;
    },
    openGraphs: () => [],
  };
  let t = 1000;
  const runner = createGraphRunner({ archive, registry: /** @type {any} */ (registry), events: { publish: () => {} }, log: () => {}, now: () => t++ });
  /** @param {string} id */
  const task = (id) => ({ id, name: `Map ${id}`, by: "explorer", goal: `Know ${id}`, steps: [`Read ${id}`], acceptance: `${id} is known` });
  /** @type {{ model: string, thinking: any }} */
  let now = { model: "m-old", thinking: { type: "enabled", budget_tokens: 2048 } };
  assert.ok(runner.apply("c1", { action: "add", goal: "Ship", tasks: [task("t1")] }).ok);
  runner.attach("c1", { runId: "turn-1", cwd: "/p", mode: null, model: "m-old", thinking: { type: "enabled", budget_tokens: 2048 }, runsNow: () => now });
  now = { model: "m-new", thinking: null };
  assert.ok(runner.apply("c1", { action: "add", tasks: [task("t2")] }).ok);
  assert.deepEqual(launches.map((s) => [s.task?.id, s.parentModel, s.thinking]), [["t1", "m-old", { type: "enabled", budget_tokens: 2048 }], ["t2", "m-new", null]]);
  // (fails before: no — a guard: one that hands no `runsNow` (a coding agent's turn) starts on what it began on)
  assert.ok(runner.apply("c2", { action: "add", goal: "Ship", tasks: [task("t1")] }).ok);
  runner.attach("c2", { runId: "turn-2", cwd: "/p", mode: null, model: "m-own", thinking: null });
  assert.deepEqual(launches.slice(2).map((s) => [s.task?.id, s.parentModel]), [["t1", "m-own"]]);
});

describe("through the app: a sub-agent the agent launches after it took another model", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  before(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "filament-switch-subagents-")));
    writeFileSync(join(root, "small.txt"), "a small file\n");
    up = await fakeUpstream(async (call) => brain(call));
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 } } },
          { id: "n", name: "n", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "other-model": { input: 1, output: 1, contextTokens: 200000 } } },
        ];
        cfg.routes = [
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "other-*", upstream: "n", upstreamModel: "{model}", enabled: true },
        ];
        cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    removeTreeSync(root);
  });

  /** A request's newest message's text, its tool results' among it. @param {any} body */
  const lastOf = (body) => JSON.stringify(body?.messages?.at(-1)?.content ?? "");
  const done = (/** @type {string} */ model, /** @type {string} */ text) => anthropicReply(text, { model, usage: { input_tokens: 30, output_tokens: 7 } });
  const calls = (/** @type {string} */ model, /** @type {any[]} */ blocks) => anthropicReply("", { model, stop: "tool_use", blocks, usage: { input_tokens: 30, output_tokens: 7 } });

  // (fails before: yes — the sub-agent door launched on the model the turn began on: its rounds went to brain-model)
  test("it runs on the new model; the round that launched it went there too", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const at = `/api/sessions/${encodeURIComponent(String((await made.json()).id))}`;
    let main = 0;
    brain = async (call) => {
      if (call.kind !== "anthropic") return undefined;
      const b = call.body;
      if (!(b.tools || []).length) return done(b.model, "A title");
      if (JSON.stringify(b.system ?? "").includes(CHILD)) return done(b.model, "SUB REPORT");
      main++;
      if (main === 1) {
        const set = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { name: "other-model" } } } });
        assert.equal(set.status, 200, await set.clone().text());
        const pending = (await (await shim.api(`${at}/switch`)).json()).switch?.pending;
        const answer = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: pending?.id } });
        assert.equal(answer.status, 200, await answer.clone().text());
        return calls(b.model, [{ type: "tool_use", id: "r1", name: "read", input: { path: "small.txt" } }]);
      }
      if (!lastOf(b).includes("SUB REPORT")) return calls(b.model, [{ type: "tool_use", id: "ag-1", name: "agent", input: { run_in_background: false, description: "Look", prompt: "Say what small.txt holds.", subagent_type: "reviewer" } }]);
      return done(b.model, "MAIN DONE");
    };
    up.reset();
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: "read small.txt, then have a sub-agent look", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.match(await r.text(), /MAIN DONE/);
    const rounds = up.received.filter((c) => c.kind === "anthropic" && (c.body.tools || []).length);
    const of = (/** @type {boolean} */ child) => rounds.filter((c) => JSON.stringify(c.body.system ?? "").includes(CHILD) === child).map((c) => c.body.model);
    assert.deepEqual(of(false), ["brain-model", "other-model", "other-model"], "the main agent's rounds: the switch taken at the second");
    assert.deepEqual(of(true), ["other-model"], "the sub-agent launched after it runs on the new model");
  });

  // (fails before: yes — the turn's graph started its tasks on the model the turn began on)
  test("a task its graph starts after it runs on the new model", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const at = `/api/sessions/${encodeURIComponent(String((await made.json()).id))}`;
    let main = 0;
    let added = false;
    brain = async (call) => {
      if (call.kind !== "anthropic") return undefined;
      const b = call.body;
      if (!(b.tools || []).length) return done(b.model, "A title");
      if (JSON.stringify(b.system ?? "").includes(CHILD)) return done(b.model, "TASK REPORT");
      main++;
      if (main === 1) {
        const set = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { name: "other-model" } } } });
        assert.equal(set.status, 200, await set.clone().text());
        const pending = (await (await shim.api(`${at}/switch`)).json()).switch?.pending;
        const answer = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: pending?.id } });
        assert.equal(answer.status, 200, await answer.clone().text());
        return calls(b.model, [{ type: "tool_use", id: "r1", name: "read", input: { path: "small.txt" } }]);
      }
      if (!added) {
        added = true;
        return calls(b.model, [{ type: "tool_use", id: "tk-1", name: "tasks", input: { action: "add", goal: "Know small.txt", tasks: [{ id: "t1", name: "Read it", by: "explorer", goal: "Know what small.txt holds", steps: ["Read small.txt"], acceptance: "its words are said" }] } }]);
      }
      return done(b.model, "MAIN DONE");
    };
    up.reset();
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: "read small.txt, then plan a look at it", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    await r.text();
    const task = up.received.filter((c) => c.kind === "anthropic" && (c.body.tools || []).length && JSON.stringify(c.body.system ?? "").includes(CHILD)).map((c) => c.body.model);
    assert.ok(task.length > 0 && task.every((m) => m === "other-model"), `the task's sub-agent runs on the new model: ${task}`);
  });
});

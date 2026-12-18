// @ts-check
// "Teams, improved and kept" (11-03), the roster's shrink: four agents ship beside the two orchestrators — Product (PM
// and Designer in one), End user, Builder (Helper, Builder, Engineer and Tester in one) and Reviewer (Scout, Reviewer,
// Hunter, Checker and Skeptic in one). The main agent's own two kinds are builder and reviewer. What a person kept that
// names a card Filament does not ship falls back as it is, never translated, and says in words which card does its work.
// The teams that seated these cards, and their Leads, went with Teams (the plan's p8).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OWN_WORKERS, SHIPPED_CARDS, createAgentCardStore } from "../src/services/agent-cards.js";
import { AGENT_TOOL, launchKinds, launchesNow, workerFor } from "../src/app/agent/tools.js";
import { createSubagentRegistry } from "../src/app/agent/subagents.js";
import { createSavedFlows } from "../src/services/saved-flows.js";
import { checkFlow, flowOf } from "../src/core/flow.js";
import { SUBAGENT_STARTS } from "../src/services/subagent-starts.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const GONE = ["pm", "designer", "engineer", "skeptic", "helper", "scout", "tester", "hunter", "checker"];

// (fails before: yes — twenty cards shipped: five to think with, the six Leads, seven that did a session's work, two that start by themselves)
describe("the cards that ship", () => {
  // (fails before: yes — the owner's word of 11-05: Explainer and Watcher shipped, starting by themselves; and until the
  // plan's p8, the Leads of Builders and BugHunters)
  test("Product, End user, Builder and Reviewer, and the two orchestrators; the nine folded into them are gone, and the two that started by themselves, and the teams' Leads", () => {
    assert.deepEqual(Object.keys(SHIPPED_CARDS), ["product", "enduser", "builder", "reviewer", "orchestrator", "bughunter"]);
    const store = createAgentCardStore({ dataDir: null });
    assert.deepEqual(
      ["product", "enduser", "builder", "reviewer"].map((t) => [t, store.find(t)?.name, store.find(t)?.may, store.find(t)?.model]),
      [
        ["product", "Product", "edit", null],
        ["enduser", "End user", "copy", null],
        ["builder", "Builder", "edit", null],
        ["reviewer", "Reviewer", "read", null],
      ],
      "Product edits in its own copy as PM and Designer did; Builder edits as Helper, Engineer and Tester did; Reviewer reads as Scout, Hunter, Checker and Skeptic did — none names a model of its own",
    );
    for (const t of [...GONE, "explainer", "watcher", "buildlead", "huntlead"]) assert.equal(store.find(t), null, `${t} ships no more`);
    // The words of each merged card cover the work of those it took in.
    const thinks = (/** @type {string} */ t) => String(store.find(t)?.thinks);
    for (const w of ["where a thing is", "review a change", "hunt bugs", "check claims", "Confirmed, Plausible or Dismissed", "second look"]) assert.ok(thinks("reviewer").includes(w), `Reviewer: ${w}`);
    for (const w of ["a feature, a fix, or the tests for one", "A test must be able to fail", "Never call tested what you did not run"]) assert.ok(thinks("builder").includes(w), `Builder: ${w}`);
    for (const w of ["smallest version worth having", "what they see first"]) assert.ok(thinks("product").includes(w), `Product: ${w}`);
  });
});

// (fails before: yes — the main agent's own two were helper and scout)
describe("the main agent's own two kinds", () => {
  test("builder, the default, and reviewer, which reads: the agent tool's kinds, the task graph's workers and the quick starts", () => {
    assert.deepEqual([...OWN_WORKERS], ["builder", "reviewer"]);
    const kind = /** @type {any} */ (AGENT_TOOL.input_schema.properties).subagent_type;
    // The kinds are named beside the tool, never in it (a18b): its field takes any, checked at the call.
    assert.equal(kind.enum, undefined);
    assert.equal(launchesNow({}, "your tools"), "Who Filament's agent tool launches now (subagent_type): builder (the default): your tools under this session's permission mode. reviewer: read-only; it searches and reads, never changes anything.");
    assert.deepEqual(launchKinds().own.map((o) => [o.tag, o.name, o.may]), [["builder", "Builder", "edit"], ["reviewer", "Reviewer", "read"]]);
    assert.deepEqual([workerFor([], ""), workerFor([], "reviewer"), workerFor([], "builder"), workerFor([], "scout"), workerFor([], "helper")], ["builder", "reviewer", "builder", null, null]);
    assert.deepEqual(Object.values(SUBAGENT_STARTS).map((s) => [s.id, s.worker, s.may]), [["ask", "reviewer", "read"], ["job", "builder", "edit"], ["review", "reviewer", "read"], ["catchup", "reviewer", "read"]]);
  });
});

describe("a card that ships, set in place under a tag Filament does not ship", () => {
  test("is skipped, and the cards that ship stand as they ship", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-roster-shrink-"));
    try {
      writeFileSync(join(dir, "agents.json"), JSON.stringify({ version: 1, agents: {}, shipped: { scout: { model: "m-cheap" }, reviewer: { models: ["m-strong"] } } }));
      /** @type {string[]} */
      const logs = [];
      const store = createAgentCardStore({ dataDir: dir, log: (_l, m) => logs.push(m) });
      assert.equal(store.find("scout"), null);
      assert.deepEqual(store.find("reviewer")?.models, ["m-strong"], "a card that ships keeps what was set on it");
      assert.ok(logs.some((m) => m.includes("scout (set in place)")), logs.join("\n"));
    } finally {
      removeTreeSync(dir);
    }
  });

});

// (fails before: yes — the review of 11-03: a card of yours under a tag a card that ships took, or one a save would
// refuse, was skipped as it was read, and the next save of any card wrote agents.json without it, gone for good)
describe("a card of yours that cannot be used now", () => {
  test("is kept as saved through every save, listed with why and what it holds, given way to by a card saved under its tag, deleted on your word", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-roster-shrink-"));
    try {
      const mine = { name: "My product", goodFor: "Says what to build first", thinks: "You weigh it.", may: "read", createdAt: 5, updatedAt: 5 };
      const odd = { name: "Odd", goodFor: "Anything", may: "all" };
      writeFileSync(join(dir, "agents.json"), JSON.stringify({ version: 1, agents: { product: mine, odd } }));
      /** @type {string[]} */
      const logs = [];
      const store = createAgentCardStore({ dataDir: dir, log: (_l, m) => logs.push(m) });
      assert.deepEqual(store.held().map((h) => [h.tag, h.name, h.why]), [
        ["product", "My product", "Product ships under `@product` now: make your card again under another tag"],
        ["odd", "Odd", "may must be one of read, copy, edit: read only, run in its own copy with nothing kept, or edit in its own copy"],
      ]);
      assert.match(logs.join("\n"), /2 agents of yours in agents\.json cannot be used now, kept as saved/);
      // Rule 2: nothing reads it as the card that ships.
      assert.equal(store.find("product")?.name, "Product");
      const c = store.held()[0].card;
      assert.deepEqual([c.name, c.goodFor, c.thinks, c.may, c.models, c.mayRun], ["My product", "Says what to build first", "You weigh it.", "read", [], []], "what it holds, as an editor opens it to make it again");
      const file = () => JSON.parse(readFileSync(join(dir, "agents.json"), "utf8")).agents;
      store.create({ tag: "notes", name: "Notes", goodFor: "Takes notes" });
      assert.deepEqual([file().product, file().odd], [mine, odd], "a save of another card writes each back as it was saved");
      store.create({ tag: "my-product", name: "My product", goodFor: "Says what to build first" });
      assert.deepEqual(store.held().map((h) => h.tag), ["product", "odd"], "made again under a tag of its own: the kept one stays until you delete it");
      // A card saved under a kept one's tag takes its place.
      store.create({ tag: "odd", name: "Odd", goodFor: "Anything" });
      assert.deepEqual([store.held().map((h) => h.tag), file().odd.may], [["product"], "read"]);
      assert.deepEqual(store.remove("product"), { tag: "product", name: "My product", kept: true });
      assert.deepEqual([store.held(), "product" in file(), store.find("product")?.shipped], [[], false, true], "gone on your word; the card that ships stays");
      assert.throws(() => store.remove("product"), { status: 403 });
    } finally {
      removeTreeSync(dir);
    }
  });
});

// (fails before: yes — a saved flow's box for PM drew and started as one; once PM was gone, its words said only that no
// agent was called "pm")
describe("a saved flow that names a card Filament does not ship", () => {
  test("loads as it was kept; its draft cannot start, and the box says it needs the card that does that card's work", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-roster-shrink-"));
    try {
      mkdirSync(dir, { recursive: true });
      const steps = [{ why: "First", boxes: [{ id: "plan", kind: "agent", agent: "pm", words: "Plan it", needs: [] }] }, { why: "Then", boxes: [{ id: "check", kind: "agent", agent: "reviewer", words: "Check it", needs: ["plan"] }] }];
      writeFileSync(join(dir, "flows-saved.json"), JSON.stringify({ version: 1, flows: { old: { name: "Old", steps, at: 1 } } }));
      const saved = createSavedFlows({ dataDir: dir });
      const kept = /** @type {any} */ (saved.find("old"));
      assert.deepEqual(kept.steps[0].boxes.map((/** @type {any} */ b) => b.agent), ["pm"], "kept as it was saved");
      const cards = createAgentCardStore({ dataDir: null }).list().filter((c) => !c.meta).map((c) => ({ tag: c.tag, name: c.name }));
      const roster = { cards };
      const flow = flowOf({ title: kept.name, goal: "Ship it", steps: kept.steps }, roster, { id: "f1", chainId: "c1", at: 1 });
      assert.equal(flow.steps[0].boxes[0].agent, "pm", "no card read in its place");
      assert.equal(checkFlow(flow, roster), 'the box for "pm" needs a card — PM is now part of Product: pick Product for this box');
    } finally {
      removeTreeSync(dir);
    }
  });
});

// (fails before: yes — a sub-agent kept from the Scout card went on as Scout after a restart, with no word that the card was gone)
describe("a sub-agent kept from a card Filament does not ship", () => {
  test("loads after a restart, its thread readable; a follow-up or a Retry says the card is gone and which takes its place; a launch as it says so too", async () => {
    const root = mkdtempSync(join(tmpdir(), "filament-roster-shrink-"));
    try {
      /** @type {any[]} */
      const kept = [];
      /** @param {any} [context] */
      const registryOf = (context = {}) => {
        /** @type {ReturnType<typeof createSubagentRegistry>} */
        const registry = createSubagentRegistry({
          config: () => ({ agentLoop: {} }),
          log: () => {},
          events: { publish: () => {} },
          runs: null,
          now: Date.now,
          context: {
            settings: () => ({ subagents: { pool: [{ model: "", seats: 4 }] }, loop: { permissions: "edit" } }),
            session: () => ({ cwd: root, model: "m", projectId: "p1" }),
            view: async () => ({ text: "", turns: 1 }),
            brief: async () => null,
            modelProblem: () => null,
            mark: (/** @type {string} */ _c, /** @type {any} */ m) => ({ ...m, afterTurn: 1 }),
            saveThread: (/** @type {string} */ _c, /** @type {any} */ t) => void kept.push(structuredClone(t)),
            ...context,
          },
          call: async ({ body, headers = {} }) => {
            const id = headers["x-filament-subagent"];
            registry.attach(id, "run-1");
            registry.finish(id, { status: "done", error: null, report: "Found it in parse.js.", convo: [...body.messages, { role: "assistant", content: [{ type: "text", text: "Found it in parse.js." }] }], rounds: 1, toolCalls: 0, tokensIn: 10, tokensOut: 5, spentUsd: 0, roundIds: ["run-1"] });
            return { ok: true, status: 200, json: { content: [{ type: "text", text: "Found it in parse.js." }], usage: { input_tokens: 10, output_tokens: 5 } }, id: "run-1", upstream: "m", retryAfter: null, shouldRetry: null };
          },
        });
        return registry;
      };
      const first = registryOf();
      const r = /** @type {any} */ (first.launch({ origin: "owner", chainId: "c1", prompt: "where do we parse dates?", description: "Find the parser", worker: "reviewer", may: "read", background: true }));
      assert.ok(r.ok, JSON.stringify(r));
      await r.done;
      // As a Filament that shipped Scout kept it.
      const thread = { ...structuredClone(kept.at(-1)), card: { tag: "scout", name: "Scout", thinks: "You are a scout: you find and read, and change nothing.", may: "read" } };
      const again = registryOf({ loadThreads: () => [thread] });
      const row = again.list("c1").find((s) => s.id === r.id);
      assert.deepEqual([row?.card.tag, row?.card.name, row?.status], ["scout", "Scout", "done"], "it loads as it was kept");
      assert.equal(again.detail(r.id)?.exchanges[0].report, "Found it in parse.js.", "its thread reads as it was");
      const words = `sub-agent ${r.id} ran as Scout, which is gone — Scout is now part of Reviewer: launch Reviewer to go on with its work; its thread stays to read`;
      assert.deepEqual(again.followUp(r.id, { prompt: "and where do we format them?", chainId: "c1" }), { ok: false, error: words });
      assert.deepEqual(again.followUp(r.id, { prompt: "", chainId: "c1", again: true }), { ok: false, error: words }, "a Retry too");
      assert.deepEqual(again.launch({ origin: "owner", chainId: "c1", prompt: "where?", description: "Find it", as: "scout" }), { ok: false, error: "there is no agent `@scout` — Scout is now part of Reviewer: launch Reviewer in its place" });
      assert.equal(again.get(r.id)?.status, "done", "nothing ran");
      // (fails before: yes — the review of ee5d1c212: a kept Explainer or Watcher thread went on from its saved words)
      const retired = { ...structuredClone(kept.at(-1)), card: { tag: "explainer", name: "Explainer", thinks: "You explain the report.", may: "read" } };
      const later = registryOf({ loadThreads: () => [retired] });
      assert.deepEqual(later.followUp(r.id, { prompt: "and why?", chainId: "c1" }), { ok: false, error: `sub-agent ${r.id} ran as Explainer, which is gone — Explainer ships no more; its thread stays to read` });
    } finally {
      removeTreeSync(root);
    }
  });
});

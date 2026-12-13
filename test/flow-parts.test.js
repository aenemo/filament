// @ts-check
// What Flow changes in what exists (HarnessV4_Flow_Plan F2; HarnessV4_OneAgent_Plan OA3): the registry takes a flow's
// box (`origin: "flow"`) — it waits for a seat where none is free (FL-D20), and its report goes to its flow, never
// aside — and a flow's start's notice for the main agent (OA-D8); and a flow's end goes to the main agent as a message of
// Filament's own (app/result-delivery.js), kept by whoever sends it. An orchestrator box's chat and its worktree are
// flow-runner.test.js's.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createSubagentRegistry } from "../src/app/agent/subagents.js";
import { createAgentCardStore } from "../src/services/agent-cards.js";
import { saveOwnCards } from "./helpers/flow-cards.js";
import { createResultDelivery } from "../src/app/result-delivery.js";

const root = tmpdir();
const NOW = Date.UTC(2026, 9, 22, 9, 0, 0);
const settle = () => new Promise((r) => setImmediate(r));
const settled = async (n = 20) => {
  for (let i = 0; i < n; i++) await settle();
};

/**
 * A registry over one chat whose model's limit, on its row, is `most`; each launch's request waits until the test lets it go (`finish`).
 * What it keeps aside for the developer and the marks it leaves in the chat are seen.
 * @param {{ most?: number, answer?: string }} [o]
 */
function registryWorld({ most = 1, answer = "PLAN: a tray first." } = {}) {
  const w = {
    /** @type {Map<string, () => void>} */ gates: new Map(),
    /** @type {string | null} */ workerProblem: null,
    /** @type {string[]} */ posted: [],
    /** @type {any[][]} */ held: [],
    /** @type {any[]} */ marks: [],
    /** @type {any[]} */ calls: [],
    /** @type {ReturnType<typeof createSubagentRegistry>} */ registry: /** @type {any} */ (null),
    /** @param {string} id */
    finish: async (id) => {
      for (let i = 0; i < 200 && !w.gates.has(id); i++) await settle();
      /** @type {() => void} */ (w.gates.get(id))();
      await settled();
    },
  };
  let n = 0;
  const cards = createAgentCardStore({ dataDir: null });
  saveOwnCards(cards);
  w.registry = createSubagentRegistry({
    now: () => NOW,
    config: () => ({ agentLoop: { subagents: { slots: [{ upstream: "zai", model: "flash", n: most }] } } }),
    log: () => {},
    events: { publish: () => {} },
    runs: null,
    context: {
      card: (tag) => cards.find(tag),
      settings: () => ({ subagents: { pool: [{ model: "flash" }], view: "none" }, loop: { permissions: "edit" } }),
      session: () => ({ cwd: root, model: "main", projectId: "p1" }),
      view: async () => ({ text: "", turns: 0 }),
      brief: async () => null,
      modelProblem: () => null,
      workerProblem: () => w.workerProblem,
      modelFacts: (name) => ({ problem: null, limit: null, at: { upstream: "zai", model: name }, seen: null }),
      agentOf: () => null,
      mark: (_chainId, m) => {
        w.marks.push(m);
        return { ...m, afterTurn: 1 };
      },
      saveHeld: (_chainId, list) => w.held.push(list),
    },
    call: async ({ body, headers = {} }) => {
      const id = headers["x-filament-subagent"];
      w.calls.push(body);
      w.posted.push(id);
      const runId = `run-${++n}`;
      w.registry.attach(id, runId);
      await new Promise((res) => w.gates.set(id, () => res(undefined)));
      w.registry.finish(id, { status: "done", error: null, report: answer, convo: [...body.messages, { role: "assistant", content: [{ type: "text", text: answer }] }], rounds: 1, toolCalls: 0, tokensIn: 10, tokensOut: 5, spentUsd: 0.01, roundIds: [runId] });
      return { ok: true, status: 200, json: { content: [{ type: "text", text: answer }], usage: { input_tokens: 10, output_tokens: 5 } }, id: runId, upstream: "zai", retryAfter: null, shouldRetry: null };
    },
  });
  return w;
}
/** A flow's box, as its runner launches it: drawn Reads only here, no verb (OA1). @param {string} as @param {Record<string, any>} [more] @returns {any} */
const BOX = (as, more = {}) => ({ origin: "flow", chainId: "c1", as, may: "read", prompt: `[Filament: you are one box of a flow]\n\nYour part: ${as}'s view`, description: `Flow: ${as}`, deliver: false, waits: true, ...more });

describe("the registry takes a flow's box (F2)", () => {
  // (fails before: yes — a launch past the chat's number was refused: `waits` was a lead's worker's alone)
  test("a box with no free seat waits for one, its card saying why, and starts once a seat frees", async () => {
    const w = registryWorld({ most: 1 });
    const a = /** @type {any} */ (w.registry.launch(BOX("pm")));
    const b = /** @type {any} */ (w.registry.launch(BOX("designer")));
    assert.deepEqual([a.ok, b.ok], [true, true], String(b.error || ""));
    await settled();
    assert.deepEqual(w.posted, [a.id], "the second waits, its request not sent");
    assert.equal(String(w.registry.get(b.id)?.waiting?.words), "flash, 1 of 1 busy");
    // The person's own ask is still refused in words, as today.
    const own = /** @type {any} */ (w.registry.launch({ origin: "owner", chainId: "c1", as: "skeptic", prompt: "Doubt it" }));
    assert.equal(own.ok, false);
    await w.finish(a.id);
    assert.deepEqual(w.posted, [a.id, b.id], "a seat freed: the waiting box started");
    await w.finish(b.id);
  });

  // (fails before: yes — the last seat vanished and the queued box kept waiting forever)
  test("a queued box whose worker account was blocked ends with the reason before sending", async () => {
    const w = registryWorld({ most: 1 });
    const a = /** @type {any} */ (w.registry.launch(BOX("pm")));
    const b = /** @type {any} */ (w.registry.launch(BOX("designer")));
    await settled();
    assert.ok(w.registry.get(b.id)?.waiting);
    w.workerProblem = "Shared history blocked";
    await w.finish(a.id);
    assert.deepEqual(w.posted, [a.id]);
    assert.equal(w.registry.get(b.id)?.status, "failed");
    assert.equal(await b.room, false);
    assert.equal((await b.done).error, w.workerProblem);
    w.workerProblem = null;
    const c = /** @type {any} */ (w.registry.launch(BOX("designer")));
    await w.finish(c.id);
    assert.deepEqual(w.posted, [a.id, c.id], "only the fresh launch took the seat");
    const retry = w.registry.followUp(b.id, { chainId: "c1", prompt: "", again: true });
    assert.ok(retry.ok);
    await settled();
    assert.equal(w.registry.get(b.id)?.waiting, null, "an explicit retry occupies its slot");
    const d = /** @type {any} */ (w.registry.launch(BOX("pm")));
    await settled();
    assert.deepEqual(w.posted, [a.id, c.id, b.id]);
    await w.finish(b.id);
    await w.finish(d.id);
  });

  // (fails before: yes — its report ended "held": kept aside for the developer's Send, among the 20 a chat keeps)
  test("its report goes to its flow: delivery flow, nothing kept aside, no mark in the chat, the report on its outcome", async () => {
    const w = registryWorld({ most: 4 });
    const a = /** @type {any} */ (w.registry.launch(BOX("pm")));
    assert.equal(a.ok, true);
    await w.finish(a.id);
    const o = await a.done;
    assert.equal(o.report, "PLAN: a tray first.");
    const row = w.registry.get(a.id);
    assert.equal(row?.origin, "flow");
    assert.equal(row?.exchanges.at(-1)?.delivery, "flow");
    assert.equal(row?.aside, true, "it is the developer's: the main agent never hears it by itself");
    assert.deepEqual(w.held, [], "no report waits aside for a Send");
    assert.deepEqual(w.marks, [], "no dispatch or arrival mark in the chat: the flow's card shows it");
  });

  // (OA-D8: a flow's start is told to the main agent with its next message, as a launch notice is)
  test("a flow's start's notice waits for the chat's next message, by itself: no sub-agent, no mark, no call", () => {
    const w = registryWorld();
    assert.equal(/** @type {any} */ ("sideCall" in w.registry), false, "the page's side call is gone with the chip");
    w.registry.notice("c1", { text: "[Filament: the person started a flow beside this chat: …]", description: 'the flow "Plan"' });
    assert.deepEqual(w.registry.peekQueued("c1").map((d) => [d.kind, d.from, d.description, d.text.slice(0, 41)]), [["notice", "", 'the flow "Plan"', "[Filament: the person started a flow besi"]]);
    assert.deepEqual([w.calls.length, w.marks.length, w.held.length], [0, 0, 0]);
  });
});

/**
 * A result delivery over a fake chat: `busy`, its turn holds the chat; `steers`, that turn takes words. What was steered
 * into the turn and what went as a turn of its own are seen.
 * @param {{ busy?: boolean, steers?: boolean }} [o]
 */
function deliveryWorld({ busy = false, steers = false } = {}) {
  const w = {
    /** @type {{ chain: string, text: string }[]} */ steered: [],
    /** @type {{ chain: string, text: string }[]} */ sent: [],
    busy,
    steers,
    /** @type {ReturnType<typeof createResultDelivery>} */ results: /** @type {any} */ (null),
  };
  /** @type {import("../src/app/result-delivery.js").ResultReach} */
  const reach = {
    busy: () => w.busy,
    post: async (chain, text) => {
      w.sent.push({ chain, text });
      return { status: 200, body: null };
    },
    steer: (chain, text) => {
      if (!w.steers) return { ok: false, error: "no" };
      w.steered.push({ chain, text });
      return { ok: true };
    },
  };
  w.results = createResultDelivery({ sessions: {}, registry: () => null, reach, settleMs: 0 });
  return w;
}

describe("a message of Filament's own to the main agent (F2: the flow's end)", () => {
  test("into the running turn where it takes words; else a turn of its own", async () => {
    const steering = deliveryWorld({ busy: true, steers: true });
    assert.equal(await steering.results.deliver("c1", { id: "f1", text: "the end", sent: () => {} }), "steered");
    assert.deepEqual(steering.steered, [{ chain: "c1", text: "the end" }]);
    const free = deliveryWorld();
    assert.equal(await free.results.deliver("c1", { id: "f1", text: "the end", sent: () => {} }), "sent");
    assert.deepEqual(free.sent, [{ chain: "c1", text: "the end" }]);
  });
  // (fails before: yes — a waiting message noted its going on the chat its id named: a flow's id names none, so the
  // flow never heard it went)
  test("held while a turn holds the chat, sent once it ends — and whoever sent it hears so", async () => {
    const w = deliveryWorld({ busy: true, steers: false });
    /** @type {any[]} */
    const heard = [];
    assert.equal(await w.results.deliver("c1", { id: "f1", text: "the end", sent: (how, why) => heard.push([how, why]) }), "waits");
    assert.deepEqual(w.sent, []);
    w.busy = false;
    w.results.released("c1");
    await settled();
    assert.deepEqual(w.sent, [{ chain: "c1", text: "the end" }]);
    assert.deepEqual(heard, [["sent", undefined]]);
  });
});

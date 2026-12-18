// @ts-check
// A turn of Filament's loop that took another model while it ran (the owner's of 12-05: "i should be able to switch
// models and efforts in a running turn") names the model it ended on wherever the turn's model is read, and every model
// it ran on with what each did: its facts (the footer's model, the models its rounds ran on with their calls, tokens and
// cost), its record (the model, the window it ended in), its row (what the next turn's switch question and its handoff
// read), and its run (the left bar's model, a `switched` mark at the round, read again after a restart). The next turn
// on the model it ended on asks no switch question; one on a third model offers the summary of the model that answered
// last, from its cache, read off that model's own rounds after a restart too.
import { countedUpstream } from "./helpers/counted-upstream.js";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { foldTurnFacts } from "../src/core/turn-facts.js";
import { createEventBus } from "../src/services/events.js";
import { createRunLog, RUN_EVENT_FIELDS, RUN_EVENT_TYPE_LIST } from "../src/services/runs.js";
import { factsLine } from "../src/ui/harness/lib/labels.js";
import { startApp, fakeUpstream, anthropicReply, TEST_ENVIRONMENT } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

let seq = 0;
/** A finished record. @param {any} o */
const rec = ({ start, ms = 100, ...rest }) => ({
  id: `r${++seq}`,
  ts: new Date(start).toISOString(),
  totalMs: ms,
  status: "ok",
  stopReason: "end_turn",
  upstream: "m",
  tokens: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 },
  cost: 0.01,
  changes: [],
  ...rest,
});
/** A round of the loop's turn `parent` on `model`. @param {any} parent @param {number} start @param {string} model @param {any} tokens @param {number} cost */
const round = (parent, start, model, tokens, cost) => rec({ start, agentOf: parent.id, model, upstreamModel: model, tokens, cost });
/** The models a fold lists, as the footer reads them. @param {any} f */
const listed = (f) => (f.models || []).map((/** @type {any} */ m) => [m.model, m.calls, m.input, m.output, m.cacheRead, m.cacheWrite, m.costUsd]);

describe("a loop turn's facts name every model its rounds ran on", () => {
  // (fails before: yes — the facts kept the models a coding agent counted alone: a loop turn's rounds on two models
  // were one sum under the model the turn began on)
  test("its rounds by model with their calls, tokens and cost, the same in any order; a sub-agent's call is none of them", () => {
    const parent = rec({ start: 1000, ms: 9000, model: "agent/brain-model", upstream: "agent-loop", upstreamModel: "other-model", agent: { status: "done", rounds: 3 } });
    const rounds = [
      round(parent, 2000, "brain-model", { input: 100, output: 10, cacheRead: 400, cacheWrite: 50 }, 0.01),
      round(parent, 3000, "brain-model", { input: 20, output: 30, cacheRead: 450, cacheWrite: 30 }, 0.02),
      round(parent, 4000, "other-model", { input: 500, output: 5, cacheRead: 0, cacheWrite: 400, cacheWrite1h: 0 }, 0.04),
    ];
    const side = rec({ start: 3500, subagentOf: parent.id, model: "side-model", upstreamModel: "side-model", tokens: { input: 900, output: 90, cacheRead: 0, cacheWrite: 0 }, cost: 0.5 });
    const as = (/** @type {any} */ r) => (r === parent ? { own: true } : r === side ? {} : { round: true });
    const fold = (/** @type {any[]} */ order) => order.reduce((f, r) => foldTurnFacts(f, r, as(r)), null);
    const forward = fold([parent, ...rounds, side]);
    const backward = fold([side, ...[...rounds].reverse(), parent]);
    const want = [
      ["brain-model", 2, 120, 40, 850, 80, 0.03],
      ["other-model", 1, 500, 5, 0, 400, 0.04],
    ];
    assert.deepEqual(listed(forward), want, "most written first");
    assert.deepEqual(listed(backward), want, "whichever record finished first");
    assert.equal(forward.model, "other-model", "the turn's model is the one it ended on");
    const other = forward.models.find((/** @type {any} */ m) => m.model === "other-model");
    assert.deepEqual([other.cacheSeen, other.cacheWrite1h], [900, 0], "what its cache readout reads: its own prompt's cache numbers and how long its writes live");
    assert.ok(Math.abs(forward.costUsd - 0.57) < 1e-9, "the turn's cost is everything it spent, the sub-agent's call among it");
  });

  // (fails before: yes — a loop turn listed no model)
  test("a turn whose rounds ran on one model lists it alone", () => {
    const parent = rec({ start: 1000, ms: 5000, model: "agent/brain-model", upstream: "agent-loop", upstreamModel: "brain-model", agent: { status: "done", rounds: 2 } });
    let f = foldTurnFacts(null, round(parent, 2000, "brain-model", { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 }, 0.001), { round: true });
    f = foldTurnFacts(f, round(parent, 3000, "brain-model", { input: 10, output: 2, cacheRead: 0, cacheWrite: 0 }, 0.002), { round: true });
    f = foldTurnFacts(f, parent, { own: true });
    assert.deepEqual(listed(f), [["brain-model", 2, 20, 3, 0, 0, 0.003]]);
  });

  // (fails before: yes — a loop turn's one model read "its agent counted the turn's tokens on" it, a coding agent's words)
  test("the footer: one model says nothing more; two say the models its rounds ran on, in the loop's words", () => {
    const one = { model: "brain-model", upstream: "agent-loop", models: [{ model: "brain-model", output: 3, calls: 2 }] };
    const said = factsLine(one).find((s) => s.id === "model");
    assert.equal(said?.title, "answered by brain-model on agent-loop");
    assert.equal(factsLine(one).find((s) => s.id === "models"), undefined);
    const two = { model: "other-model", upstream: "agent-loop", models: [{ model: "brain-model", output: 40, calls: 2 }, { model: "other-model", output: 5, calls: 1 }] };
    const model = factsLine(two).find((s) => s.id === "model");
    assert.match(String(model?.text), / \+1$/);
    assert.equal(model?.title, "answered by other-model on agent-loop — its rounds ran on 2 models: brain-model (40 out), other-model (5 out)");
    const models = factsLine(two).find((s) => s.id === "models");
    assert.match(String(models?.title), /^the models this turn's rounds ran on, most written first: brain-model \(40 out\), other-model \(5 out\)\. More than one: the chat's model was switched while the turn ran, or a backup took a round over$/);
  });
});

describe("the run of a turn that took another model", () => {
  // (fails before: yes — the run's model was the one it started on, for good: the left bar named the model it had left)
  test("a switched mark retags the run's model, said on the feed, and read so again from its file after a restart", async () => {
    assert.ok(RUN_EVENT_TYPE_LIST.includes("switched"));
    assert.match(RUN_EVENT_FIELDS.switched, /^round, kind \(effort\|model\), changed, model, words — agent: /);
    const dir = mkdtempSync(join(tmpdir(), "filament-switch-runs-"));
    try {
      const bus = createEventBus();
      /** @type {any[]} */
      const moved = [];
      bus.subscribe("runs", (/** @type {any} */ p) => moved.push(p));
      const knobs = () => ({ observability: { runEvents: { persist: true, retentionDays: 7, maxPerRun: 100, keepRuns: 50 } } });
      const first = createRunLog({ events: bus, dataDir: dir, config: knobs });
      for (const id of ["turn-1", "turn-2"]) {
        first.startRun({ id, kind: "agent-turn", title: "agent/brain-model", meta: { model: "brain-model", chain: "c1" } });
        bus.publish(`run:${id}`, { type: "switched", round: 2, kind: "model", changed: ["model"], model: "other-model", words: "the model from brain-model to other-model" });
      }
      assert.equal(first.getRun("turn-1")?.meta?.model, "other-model");
      assert.equal(first.getRun("turn-1")?.meta?.chain, "c1", "the rest of its meta kept");
      assert.equal(first.listRuns({ limit: 10 }).find((r) => r.id === "turn-1")?.meta?.model, "other-model", "as the runs list says it (the left bar's Now)");
      await new Promise((r) => setTimeout(r, 1300));
      assert.equal(moved.filter((p) => p.type === "run-moved" && p.id === "turn-1").length, 2, "its row said moved at its start, and again as its model moved");
      // One ends; the other is left open, as a process that dies leaves its turn.
      first.endRun("turn-1", { status: "done" });
      await first.close();
      const again = createRunLog({ events: createEventBus(), dataDir: dir, config: knobs });
      assert.deepEqual([again.getRun("turn-1")?.meta?.model, again.getRun("turn-1")?.meta?.chain], ["other-model", "c1"]);
      assert.equal((await again.openOnDisk("agent-turn")).find((o) => o.id === "turn-2")?.meta?.model, "other-model", "the turn left open, as a restart reads it");
      await again.close();
    } finally {
      removeTreeSync(dir);
    }
  });
});

/**
 * brain-model and third-model on one provider; other-model, with half their window at twice their price, on another.
 * @param {any} cfg @param {string} root @param {string} url
 */
const configure = (cfg, root, url) => {
  cfg.upstreams = [
    { id: "m", name: "m", type: "anthropic", baseUrl: url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 }, "third-model": { input: 1, output: 1, contextTokens: 200000 } } },
    { id: "n", name: "n", type: "anthropic", baseUrl: url, apiKey: "s", enabled: true, pricing: { "other-model": { input: 2, output: 2, contextTokens: 100000 } } },
  ];
  cfg.routes = [
    { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
    { match: "third-*", upstream: "m", upstreamModel: "{model}", enabled: true },
    { match: "other-*", upstream: "n", upstreamModel: "{model}", enabled: true },
  ];
  cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "edit", roots: [root], readerModel: "" };
};
/** A folder holding four big files to read. */
const folder = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filament-switch-records-")));
  for (let i = 1; i <= 4; i++) writeFileSync(join(root, `big${i}.txt`), `BIG-${i} ${"z ".repeat(12000)}`);
  return root;
};
const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
/**
 * A reply that read the provider's cache and wrote to it, for an hour's life or for five minutes'.
 * @param {any[]} blocks @param {string} stop @param {string} model @param {boolean} hour
 */
const cached = (blocks, stop, model, hour) =>
  anthropicReply("", { model, stop, blocks, usage: { input_tokens: 30, output_tokens: 7, cache_read_input_tokens: 4, cache_creation_input_tokens: 2, cache_creation: { ephemeral_1h_input_tokens: hour ? 2 : 0, ephemeral_5m_input_tokens: hour ? 0 : 2 } } });
/** A chat on Filament's loop on brain-model: its admin path. @param {Awaited<ReturnType<typeof startApp>>} app @param {string} root */
const newChat = async (app, root) => {
  const made = await app.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain" } });
  assert.equal(made.status, 200, await made.clone().text());
  return `/api/sessions/${encodeURIComponent(String((await made.json()).id))}`;
};
/** The chat's model set to `name`. @param {Awaited<ReturnType<typeof startApp>>} app @param {string} at @param {string} name */
const setModel = async (app, at, name) => {
  const set = await app.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { name } } } });
  assert.equal(set.status, 200, await set.clone().text());
};
/**
 * The provider's answers: brain-model reads the big files one by one, writing an hour's cache, and at its fourth round's
 * call the chat is switched to other-model, answered step; other-model and third-model end the turn, writing five
 * minutes'.
 * @param {() => { app: Awaited<ReturnType<typeof startApp>> | null, at: string }} chat  the chat as it stands
 */
const answers = (chat) => {
  let read = 0;
  return async (/** @type {any} */ call) => {
    const b = call.body;
    if (call.kind !== "anthropic") return undefined;
    if (!(b.tools || []).length) return anthropicReply("A title", { model: b.model });
    if (b.model !== "brain-model") return cached([{ type: "text", text: `done on ${b.model}` }], "end_turn", b.model, false);
    read++;
    const { app, at } = chat();
    if (read === 4 && app) {
      await setModel(app, at, "agent/other-model");
      const pending = (await (await app.api(`${at}/switch`)).json()).switch?.pending;
      assert.equal(pending?.kind, "model", JSON.stringify(pending));
      const answer = await app.api(`${at}/switch`, { method: "POST", body: { when: "step", id: pending.id } });
      assert.equal(answer.status, 200, await answer.clone().text());
    }
    return cached([toolUse(`t${read}`, "read", { path: `big${read}.txt` })], "tool_use", b.model, true);
  };
};

describe("through the app: a turn that took another model, and the turns after it", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  /** @type {{ app: Awaited<ReturnType<typeof startApp>> | null, at: string }} */
  let c = { app: null, at: "" };
  before(async () => {
    root = folder();
    up = await countedUpstream(answers(() => c));
    shim = await startApp({ memory: true, environment: TEST_ENVIRONMENT, configure: (cfg) => configure(cfg, root, up.url) });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  // (fails before: yes — the record, the facts, the row and the run named brain-model, the model the turn began on, in
  // the window it began in; the next turn on other-model was asked about a switch from brain-model, and one on a third
  // model was offered brain-model's summary)
  test("the turn names the model it ended on and both it ran on; the next turn on it asks nothing, one on a third model offers its summary", async () => {
    c = { app: shim, at: await newChat(shim, root) };
    const at = c.at;
    up.reset();
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: "read the big files one by one", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.match(await r.text(), /done on other-model/);
    const reqId = String(r.headers.get("x-filament-request-id"));
    const rounds = up.received.filter((c) => c.kind === "anthropic" && (c.body.tools || []).length).map((c) => c.body.model);
    assert.deepEqual(rounds, ["brain-model", "brain-model", "brain-model", "brain-model", "other-model"]);

    // The record: the model it ended on, in the window it ended in.
    const record = await shim.record(reqId);
    assert.equal(record.upstreamModel, "other-model");
    assert.deepEqual([record.context?.window, record.context?.usable], [100000, 85000], "other-model's window and its line (brain-model's: 200,000 and 170,000)");
    // The facts: the footer's model and the models its rounds ran on, each with its calls and cost.
    const transcript = await (await shim.api(`${at}/transcript`)).json();
    const row = transcript.turns.at(-1);
    assert.equal(row.facts.model, "other-model");
    assert.deepEqual(row.facts.models.map((/** @type {any} */ m) => [m.model, m.calls]), [["brain-model", 4], ["other-model", 1]]);
    for (const m of row.facts.models) assert.ok(m.costUsd > 0, `${m.model} priced`);
    // Its row: what answered it, named as the turn was asked (`agent/<model>`).
    assert.equal(/** @type {any} */ (shim.app).memory.archive.turnBodies(record.memory.chain).at(-1)?.model, "agent/other-model");
    // The run: its model, and where it switched.
    const page = await (await shim.api(`/api/runs/${reqId}/events?since=0&limit=5000`)).json();
    assert.equal(page.run.meta.model, "other-model");
    const mark = page.events.find((/** @type {any} */ e) => e.type === "switched");
    assert.deepEqual([mark?.round, mark?.kind, mark?.model, mark?.words], [5, "model", "other-model", "the model from brain-model to other-model (through n)"]);

    // A third model: the card offers the summary of the model that answered last, from its cache. Its name and the
    // summary's writer are read off the turn's row (what answered it), its model off its facts.
    await setModel(shim, at, "agent/third-model");
    const asked = await shim.api(`${at}/turns`, { method: "POST", body: { content: "go on", stream: false } });
    assert.equal(asked.status, 409, await asked.clone().text());
    const q = (await asked.json()).switchQuestion;
    assert.deepEqual([q?.from?.name, q?.from?.model, q?.handoff?.by], ["other-model", "other-model", "other-model"], JSON.stringify(q));
    assert.equal(q.handoff.cache?.state, "warm", "its cache, as the request it kept warm says it");

    // Back on the model the turn ended on: nothing to ask.
    await setModel(shim, at, "agent/other-model");
    up.reset();
    const next = await shim.api(`${at}/turns`, { method: "POST", body: { content: "go on", stream: false } });
    assert.equal(next.status, 200, await next.clone().text());
    assert.match(await next.text(), /done on other-model/);
  });
});

// (fails before: yes — the cache the card read after a restart was the turn's whole: brain-model's writes to an hour's
// cache stood for other-model's five minutes')
test("after a restart, the card reads the cache of the model that answered last off that model's own rounds", async () => {
  const root = folder();
  /** @type {{ app: Awaited<ReturnType<typeof startApp>> | null, at: string }} */
  let c = { app: null, at: "" };
  const up = await countedUpstream(answers(() => c));
  const first = await startApp({ memory: true, keep: true, environment: TEST_ENVIRONMENT, configure: (cfg) => configure(cfg, root, up.url) });
  /** @type {Awaited<ReturnType<typeof startApp>> | null} */
  let second = null;
  let firstStopped = false;
  try {
    c = { app: first, at: await newChat(first, root) };
    const r = await first.api(`${c.at}/turns`, { method: "POST", body: { content: "read the big files one by one", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.match(await r.text(), /done on other-model/);
    await first.stop();
    firstStopped = true;
    second = await startApp({ memory: true, dataDir: first.dataDir, environment: TEST_ENVIRONMENT, configure: (cfg) => configure(cfg, root, up.url) });
    c = { app: second, at: c.at };
    await setModel(second, c.at, "agent/third-model");
    const asked = await second.api(`${c.at}/turns`, { method: "POST", body: { content: "go on", stream: false } });
    assert.equal(asked.status, 409, await asked.clone().text());
    const q = (await asked.json()).switchQuestion;
    assert.equal(q?.handoff?.by, "other-model", JSON.stringify(q));
    assert.deepEqual([q.handoff.cache?.state, q.handoff.cache?.ttlMs], ["warm", 5 * 60_000], "other-model's writes, five minutes'");
  } finally {
    if (!firstStopped) await first.stop();
    await second?.stop();
    await up.close();
    await removeDirs(first.dataDir, root);
  }
});

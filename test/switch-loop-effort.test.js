// @ts-check
// A change of a chat's level, speed or tier taken by Filament's loop at the turn's next step (the owner's of 12-05: "i
// should be able to switch models and efforts in a running turn"): the loop takes it between rounds and sends the rest
// of the turn on it, the agent told with its newest results and the record saying from which round; through the app,
// the effort the person changed while round one's call was out, answered step, is the second round's on the wire, with
// the system prompt and the tools byte for byte as they were.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runAgentTurn, switchedLine } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { switchWords } from "../src/core/switch-kind.js";
import { startApp, fakeUpstream, anthropicReply, TEST_ENVIRONMENT } from "./helpers/app.js";
import { readEvents, until } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** What a turn runs on, at a level, speed and tier. @param {string | null} effort @param {boolean} [fast] @param {boolean} [flex] */
const on = (effort, fast = false, flex = false) => ({ upstream: "m", agent: false, agentKey: null, base: "brain-model", effort, fast, flex, window: null });

// (fails before: yes — no words for a switch: nothing told the agent or the record what moved)
test("switchWords: the level from and to, fast mode and the flex tier on or off, the model's own level where none is asked", () => {
  assert.equal(switchWords(["effort"], on("high"), on("low")), "the effort from high to low");
  assert.equal(switchWords(["effort"], on(null), on("max")), "the effort from the model's default to max");
  assert.equal(switchWords(["fast"], on("high"), on("high", true)), "fast mode on");
  assert.equal(switchWords(["effort", "flex"], on("high", false, true), on("low")), "the effort from high to low and the flex tier off");
  assert.equal(switchWords(["effort", "fast", "flex"], on("low"), on("high", true, true)), "the effort from low to high, fast mode on and the flex tier on");
  assert.ok(!switchedLine("x").includes("—"), "an agent reads it: no em dash (the owner's tool plan of 11-08)");
});

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const reply = (/** @type {any[]} */ content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 10, output_tokens: 5 } }, id: null });
const sink = { blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } };
const TOOLS = toolSetFor({ delegateRead: false });
/** The profile a turn on `model` sends. @param {string} model */
const profileOn = (model) => ({ model, system: "the prompt", tools: TOOLS, maxTokens: 4000, thinking: null });
const TOOK = /** @type {import("../src/app/agent/loop.js").SwitchTaken} */ ({ kind: "effort", changed: ["effort"], from: on("high"), to: on("low"), model: "brain-model-low" });

/**
 * A turn of three rounds, two of which read a file, whose switch is taken as the round numbered `at` begins (1 is the
 * turn's first): the bodies it sent, when the switch was asked for against when the profile was read, and its notes.
 * @param {number} at
 */
const turnSwitchedAt = async (at) => {
  /** @type {any[]} */
  const bodies = [];
  /** @type {string[]} */
  const order = [];
  let now = profileOn("brain-model-high");
  let starts = 0;
  const out = await runAgentTurn({
    // In blocks, as a session's message comes: words could be pushed on it.
    messages: [{ role: "user", content: [{ type: "text", text: "go" }] }],
    modeNow: () => "auto",
    root: tmpdir(),
    readerModel: "",
    profile: () => (order.push("profile"), now),
    takeSwitch: () => {
      order.push("switch");
      if (++starts !== at) return null;
      now = profileOn("brain-model-low");
      return TOOK;
    },
    call: async ({ body }) => {
      bodies.push(structuredClone(body));
      return bodies.length <= 2 ? reply([toolUse(`r${bodies.length}`, "read", { path: "a.txt" })]) : reply([{ type: "text", text: "Done." }]);
    },
    costOf: () => 0,
    runHand: async (/** @type {string} */ name) => `${name} ran`,
    delegateRead: null,
    mailbox: { read: () => [] },
    permissions: null,
    tree: null,
    onEvent: () => {},
    previewChars: 0,
    sink,
    signal: null,
    resume: null,
  });
  assert.equal(out.status, "done");
  return { bodies, order, notes: out.notes };
};
/** The text blocks of a body's newest message. @param {any} body */
const newestTexts = (body) => {
  const m = body.messages.at(-1);
  return Array.isArray(m.content) ? m.content.filter((/** @type {any} */ c) => c.type === "text").map((/** @type {any} */ c) => c.text) : [String(m.content)];
};

describe("the loop takes a switch at a round's start", () => {
  // (fails before: yes — the loop took no switch: every round went out on the profile the turn began with)
  test("taken as the second round begins: that round and the next go out on it, the agent told with the newest results, the record saying from which round", async () => {
    const { bodies, order, notes } = await turnSwitchedAt(2);
    assert.deepEqual(bodies.map((b) => b.model), ["brain-model-high", "brain-model-low", "brain-model-low"]);
    assert.deepEqual(order.slice(1), ["switch", "profile", "switch", "profile", "switch", "profile"], "the switch is asked for at each round's start, before the profile is read; the turn's first read takes none");
    const line = switchedLine("the effort from high to low");
    assert.equal(line, "(Filament: while this turn ran, the person switched the effort from high to low for the steps from here on.)");
    const second = bodies[1].messages.at(-1);
    assert.deepEqual([second.content[0].type, second.content.at(-1)], ["tool_result", { type: "text", text: line }], "after the results of the round it follows");
    assert.equal(bodies[2].messages.filter((/** @type {any} */ m) => JSON.stringify(m).includes(line)).length, 1, "told once, and kept where it was told");
    assert.ok(notes.includes("agent: the effort from high to low from round 2, as the person chose while the turn ran"), notes.join("\n"));
  });

  // (fails before: yes — as above; and the person's own message must carry no words of Filament's)
  test("taken before the turn's first round: every round on it, and nothing to tell the agent, which wrote nothing at the old one", async () => {
    const { bodies, notes } = await turnSwitchedAt(1);
    assert.deepEqual(bodies.map((b) => b.model), ["brain-model-low", "brain-model-low", "brain-model-low"]);
    assert.deepEqual(newestTexts(bodies[0]), ["go"], "the person's message as they sent it");
    assert.ok(!JSON.stringify(bodies).includes("the person switched"));
    assert.ok(notes.includes("agent: the effort from high to low from round 1, as the person chose while the turn ran"));
  });
});

describe("through the app: the effort changed while round one's call is out", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  before(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "filament-switch-effort-")));
    writeFileSync(join(root, "small.txt"), "a small file\n");
    up = await fakeUpstream(async (call) => brain(call));
    shim = await startApp({
      memory: true,
      environment: TEST_ENVIRONMENT,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 } } }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    removeTreeSync(root);
  });
  /** A chat on the loop at `effort`, and its admin path. @param {string} effort */
  const chat = async (effort) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { model: { effort } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    return { id, at: `/api/sessions/${encodeURIComponent(id)}` };
  };
  /**
   * A turn whose first call, while it is out, has the chat's effort set to `to` and the change answered `when`: its
   * rounds as the provider received them, and its record.
   * @param {{ id: string, at: string }} c @param {string} to @param {"step" | "next"} when
   */
  const turnChangedMidway = async (c, to, when) => {
    let calls = 0;
    brain = async (call) => {
      if (!(call.body.tools || []).length) return anthropicReply("A title", { model: "brain-model" });
      calls++;
      if (calls === 1) {
        const set = await shim.api(`${c.at}/settings`, { method: "PATCH", body: { patch: { model: { effort: to } } } });
        assert.equal(set.status, 200, await set.clone().text());
        const pending = (await (await shim.api(`${c.at}/switch`)).json()).switch?.pending;
        assert.equal(pending?.kind, "effort", JSON.stringify(pending));
        const answer = await shim.api(`${c.at}/switch`, { method: "POST", body: { when, id: pending.id } });
        assert.equal(answer.status, 200, await answer.clone().text());
        return anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [toolUse("r1", "read", { path: "small.txt" })], usage: { input_tokens: 30, output_tokens: 7 } });
      }
      return anthropicReply("", { model: "brain-model", blocks: [{ type: "text", text: "Done." }], usage: { input_tokens: 30, output_tokens: 7 } });
    };
    up.reset();
    const r = await shim.api(`${c.at}/turns`, { method: "POST", body: { content: "read small.txt", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    const reqId = r.headers.get("x-filament-request-id");
    await r.json();
    const rounds = up.received.filter((x) => x.kind === "anthropic" && (x.body.tools || []).length).map((x) => x.body);
    return { rounds, rec: reqId ? await shim.record(reqId) : null };
  };
  const bare = (/** @type {any} */ v) => JSON.stringify(v, (k, x) => (k === "cache_control" ? undefined : x));

  // (fails before: yes — the turn ran every round on the effort it began with; the change waited for the next turn)
  test("answered step: the second round goes out at the new level, its system prompt and tools byte for byte, and the turn runs on it", async () => {
    const c = await chat("high");
    const feed = readEvents(await shim.api("/api/events"));
    try {
      await until(() => feed.events.some((e) => e.data?.type === "hello") || null, "the feed to open");
      const { rounds, rec } = await turnChangedMidway(c, "low", "step");
      assert.deepEqual(rounds.map((b) => b.output_config?.effort), ["high", "low"], "the level on the wire, round by round");
      assert.ok(rec.lastPrompt.changes.some(c => c.at === "output_config.effort" && c.event === "effort"), JSON.stringify(rec.lastPrompt));
      assert.equal(rec.lastPrompt.unexplained, 0);
      assert.deepEqual(rounds.map((b) => b.model), ["brain-model", "brain-model"], "the same model");
      assert.equal(bare(rounds[1].system), bare(rounds[0].system), "the system prompt as it was");
      assert.equal(bare(rounds[1].tools), bare(rounds[0].tools), "the tools as they were");
      const newest = rounds[1].messages.at(-1).content;
      assert.deepEqual([newest[0].type, newest.at(-1).text], ["tool_result", switchedLine("the effort from high to low")]);
      assert.ok((rec?.changes || []).includes("agent: the effort from high to low from round 2, as the person chose while the turn ran"), (rec?.changes || []).join("\n"));
      const taken = await until(() => feed.events.find((e) => e.data?.type === "switch" && e.data.chainId === c.id && e.data.switched)?.data || null, "the switch taken, on the feed");
      assert.deepEqual([taken.switched.kind, taken.switched.name, taken.on.name, taken.pending], ["effort", "agent/brain-model-low", "agent/brain-model-low", null]);
      // Every turn's end says what it ran on is said no more (sessions/service.js; test/switch-midturn-server.test.js):
      // here with no move owed, and nothing left untaken, the newest word before it the switch taken.
      const ended = await until(() => feed.events.find((e) => e.data?.type === "switch" && e.data.chainId === c.id && e.data.ended)?.data || null, "the turn's end, on the feed");
      assert.equal(ended.moves, undefined, "no move owed");
      const words = feed.events.filter((e) => e.data?.type === "switch" && e.data.chainId === c.id).map((e) => e.data);
      assert.deepEqual([words.at(-2)?.switched?.id, words.at(-2)?.pending], [taken.switched.id, null], "nothing left untaken at the turn's end");
    } finally {
      await feed.stop();
    }
  });

  /**
   * The chat's next turn, answered in words: the settings row its head names (the hash it opens under), or null.
   * @param {{ id: string, at: string }} c
   */
  const nextTurn = async (c) => {
    brain = () => anthropicReply("", { model: "brain-model", blocks: [{ type: "text", text: "ok" }], usage: { input_tokens: 30, output_tokens: 7 } });
    up.reset();
    const r = await shim.api(`${c.at}/turns`, { method: "POST", body: { content: "again", stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    await r.json();
    return r.headers.get("x-filament-settings-boundary");
  };
  /** The settings rows between the chat's turns, as the transcript says them. @param {{ at: string }} c */
  const settingsRows = async (c) => (await (await shim.api(`${c.at}/transcript`)).json()).boundaries.filter((/** @type {any} */ b) => b.type === "settings").map((/** @type {any} */ b) => ({ beforeTurn: b.beforeTurn, changes: b.changes }));

  // (fails before: no — a change answered next waited for the next turn before too, under its settings row; pinned
  // beside the step)
  test("answered next: the turn ends at the level it began with, and the next turn runs at the new one, under the row that says it", async () => {
    const c = await chat("high");
    const { rounds } = await turnChangedMidway(c, "low", "next");
    assert.deepEqual(rounds.map((b) => b.output_config?.effort), ["high", "high"]);
    assert.ok(!JSON.stringify(rounds).includes("the person switched"));
    assert.ok(await nextTurn(c), "the next turn's head names the row it opens under");
    assert.equal(up.received.filter((x) => x.kind === "anthropic").at(-1)?.body.output_config?.effort, "low");
    assert.deepEqual(await settingsRows(c), [{ beforeTurn: 2, changes: [{ path: "model.effort", to: "low" }] }]);
    const archive = /** @type {NonNullable<typeof shim.app.memory.archive>} */ (shim.app.memory.archive);
    assert.equal(archive.turnBodies(c.id)[0].meta?.switchedTo, undefined, "a turn that took no switch keeps nothing of one");
  });

  // (fails before: yes — the row between the two turns said the effort again, which the turn before took at its step
  // and its own marker says: "Effort: Low" over the next turn, live and in the transcript)
  test("answered step: the next turn opens under no settings row, the change said where the turn took it", async () => {
    const c = await chat("high");
    await turnChangedMidway(c, "low", "step");
    assert.equal(await nextTurn(c), null, "the next turn's head names no row");
    assert.deepEqual(await settingsRows(c), []);
  });

  // (fails before: yes — the row said the context's results policy beside the level the turn took; and a row that
  // weighed no level would say nothing of the one set after the turn)
  test("answered step, and more changed after the turn: the row says what moved since the turn took the change, a level it never ran on among it", async () => {
    const c = await chat("high");
    await turnChangedMidway(c, "low", "step");
    const set = await shim.api(`${c.at}/settings`, { method: "PATCH", body: { patch: { context: { results: "status" } } } });
    assert.equal(set.status, 200, await set.clone().text());
    assert.ok(await nextTurn(c));
    assert.deepEqual(await settingsRows(c), [{ beforeTurn: 2, changes: [{ path: "context.results", to: "status" }] }]);
    const c2 = await chat("high");
    await turnChangedMidway(c2, "low", "step");
    const max = await shim.api(`${c2.at}/settings`, { method: "PATCH", body: { patch: { model: { effort: "max" } } } });
    assert.equal(max.status, 200, await max.clone().text());
    assert.ok(await nextTurn(c2), "a level the turn never ran on is a change between turns");
    assert.deepEqual(await settingsRows(c2), [{ beforeTurn: 2, changes: [{ path: "model.effort", to: "max" }] }]);
  });
});

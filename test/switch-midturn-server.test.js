// @ts-check
// A change of a chat's model or effort made while its turn runs (the owner's of 12-05: "i should be able to switch
// models and efforts in a running turn"), on the server: the running turn holds what it runs on, each write of the
// chat's settings weighs the change against it (sessions/service.js `weighSwitch`, core/switch-kind.js), the events
// feed says it, the person answers it (POST /sessions/:id/switch), and the turn reads it at its steps (`pre.switching`).
// The service over a real archive with a fake pipeline that holds the turn, then the whole app with the fake ACP agent.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryService } from "../src/services/memory/index.js";
import { sidecar } from "../src/adapters/sidecar/index.js";
import { createSessions } from "../src/app/sessions/service.js";
import { sessionRoutes } from "../src/http/admin/sessions.js";
import { createRouter } from "../src/http/router.js";
import { runsOnOf } from "../src/app/sessions/switch-runs-on.js";
import { FAKE_ACP_AGENT, copyFakeAcp, startApp } from "./helpers/app.js";
import { readEvents, removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const dir = mkdtempSync(join(tmpdir(), "filament-switch-"));
const folder = mkdtempSync(join(dir, "project-"));
let clock = 1_758_000_000_000;
const now = () => (clock += 1000);

class FakeRes {
  constructor() {
    /** @type {Record<string, string>} */
    this.headers = {};
    /** @type {number | null} */
    this.status = null;
    this.body = "";
    this.headersSent = false;
    this.writableEnded = false;
    this.destroyed = false;
  }
  /** @param {string} k @param {unknown} v */
  setHeader(k, v) { this.headers[k.toLowerCase()] = String(v); }
  /** @param {string} k */
  getHeader(k) { return this.headers[k.toLowerCase()]; }
  /** @param {number} status @param {Record<string, unknown>} [h] */
  writeHead(status, h = {}) {
    this.status = status;
    for (const [k, v] of Object.entries(h)) this.headers[k.toLowerCase()] = String(v);
    this.headersSent = true;
    return this;
  }
  /** @param {string} chunk */
  write(chunk) { this.body += chunk; }
  end(chunk = "") { this.body += chunk; this.writableEnded = true; }
  on() {}
  json() { return JSON.parse(this.body); }
}
/** @returns {any} */
const fakeReq = () => ({ headers: { "x-api-key": "k" }, method: "POST", socket: { remoteAddress: "127.0.0.1" }, on() {} });
const deferred = () => {
  /** @type {(v?: unknown) => void} */
  let resolve = () => {};
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};

// Models on Filament's loop through two providers, one switched off, and on two logins of one coding agent. A change
// asks the person, as before Settings › Experimental › Ask before a handoff (the owner's of 12-07): a test of Filament's
// own answer turns it off itself.
const cfg = {
  server: { host: "127.0.0.1" },
  rules: { effort: { suffixes: ["low", "medium", "high"] } },
  agentLoop: { permissions: "edit" },
  memory: { enabled: true },
  experimental: { askHandoff: true },
  upstreams: [
    { id: "anth", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: "k" },
    { id: "anth2", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: "k" },
    { id: "off", name: "Off", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: "k", enabled: false },
    { id: "cc-a", type: "acp", acp: { command: "claude-agent-acp" } },
    { id: "cc-b", type: "acp", acp: { command: "claude-agent-acp" } },
    { id: "gk", type: "acp", acp: { command: "some-acp-agent" } },
    { id: "gb", type: "acp", acp: { command: "grok" } },
  ],
  routes: [
    { match: "opus", upstream: "anth" },
    { match: "sonnet", upstream: "anth" },
    { match: "haiku", upstream: "anth2" },
    { match: "gone", upstream: "off" },
    { match: "a/*", upstream: "cc-a", upstreamModel: "{1}" },
    { match: "b/*", upstream: "cc-b", upstreamModel: "{1}" },
    { match: "g/*", upstream: "gk", upstreamModel: "{1}" },
    { match: "x/*", upstream: "gb", upstreamModel: "{1}" },
  ],
};
const config = { get: () => cfg };
const memory = new MemoryService({ sidecar, getConfig: config.get, dataDir: dir, log: () => {}, selfBase: () => "http://127.0.0.1:20399", now });
memory.start();
const archive = /** @type {any} */ (memory.archive);
/** The sessions the settings writes are weighed by, as server.js wires memory's `onSessionEvent`. @type {any} */
let current = null;
memory.onSessionEvent = (chainId, payload) => {
  if (payload?.type === "settings") current?.weighSwitch(chainId);
};
after(async () => {
  await memory.shutdown();
  await removeDirs(dir);
});

/** A pipeline that archives each turn once its gate opens, its `pre` kept. @param {() => { promise: Promise<unknown> }} gateNow */
function heldPipeline(gateNow) {
  /** @type {any[]} */
  const calls = [];
  return {
    calls,
    /** @param {any} _req @param {any} res @param {any} _format @param {any} pre */
    async handle(_req, res, _format, pre) {
      calls.push({ pre });
      await gateNow().promise;
      const chainId = pre.headers["x-filament-chain"];
      const rid = `req-${calls.length}`;
      const t = archive.beginTurn(chainId, { requestId: rid, model: pre.body.model, upstream: "fake", userMessage: pre.body.messages.at(-1) });
      memory.afterReply({ chainId, turnId: t.turnId, requestId: rid, finalMessage: { role: "assistant", content: [{ type: "text", text: "Done." }] } });
      res.writeHead(200, { "content-type": "application/json", "x-filament-request-id": rid });
      res.end(JSON.stringify({ type: "message", role: "assistant", content: [{ type: "text", text: "Done." }] }));
    },
  };
}

/**
 * A chat on `model` with a turn held in the pipeline: its sessions, the hook the turn reads, what was said on the feed,
 * the turn's end, and the chat's next turn, held the same way (`again`). `feed(false)` has the feed fail every event after
 * it records it, as a feed that throws would.
 * @param {string} model @param {{ settingsPatch?: any, content?: string }} [o]
 */
async function held(model, { settingsPatch, content = "go" } = {}) {
  let gate = deferred();
  const pipe = heldPipeline(() => gate);
  /** @type {any[]} */
  const said = [];
  let feedUp = true;
  /** @param {string} chainId @param {any} e */
  const publish = (chainId, e) => {
    said.push({ chainId, ...e });
    if (!feedUp) throw new Error("the feed is down");
  };
  const s = createSessions(/** @type {any} */ ({ memory, config, pipeline: pipe, ops: { record() {} }, log: () => {}, forkSession: async () => ({}), publish, now }));
  current = s;
  const { id } = s.create({ cwd: folder, model });
  /** @type {Promise<unknown>} */
  let running = Promise.resolve();
  /** @param {string} words @param {any} [patch] */
  const start = async (words, patch) => {
    running = s.turn(id, { content: words, ...(patch ? { settingsPatch: patch } : {}) }, fakeReq(), /** @type {any} */ (new FakeRes()));
    const n = pipe.calls.length + 1;
    await until(() => pipe.calls.length === n || null, "the turn to reach the pipeline");
    return pipe.calls[n - 1].pre.switching;
  };
  const t = { s, id, hook: await start(content, settingsPatch), switches: () => said.filter((e) => e.type === "switch" && e.chainId === id), feed: (/** @type {boolean} */ up) => void (feedUp = up), end: async () => {
    gate.resolve();
    await running;
  }, again: async (/** @type {string} */ words) => {
    gate = deferred();
    t.hook = await start(words);
  } };
  return t;
}

/** What a turn on `model` runs on, at the chat's own effort. @param {string} model @param {string | null} [effort] */
const on = (model, effort = null) => /** @type {NonNullable<ReturnType<typeof runsOnOf>>} */ (runsOnOf(cfg, { model: { name: model, effort } })).runsOn;
/** A refusal of the service with its status and words. @param {number} status @param {RegExp} words */
const refused = (status, words) => (/** @type {any} */ e) => e.status === status && words.test(e.message);

describe("the switch on the server", () => {
  // (fails before: yes — the hook weighed and said with no guard: since the loop asks it at each of its steps, a feed
  // that failed as a step asked failed the turn there)
  test("a feed that fails never fails the turn: a step's weighing hands nothing for it, and a switch the turn took stands", async () => {
    const t = await held("opus");
    const anth = /** @type {any} */ (cfg.upstreams.find((u) => u.id === "anth"));
    try {
      t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
      // Its provider switched off while the change waits: a config write the step's weighing finds, and says.
      anth.enabled = false;
      t.feed(false);
      assert.equal(t.hook.now(), null, "weighed, its saying failed: nothing handed, nothing thrown");
      t.feed(true);
      assert.match(String(t.s.switchOf(t.id)?.pending?.problem), /switched off/, "weighed all the same");
      delete anth.enabled;
      const pending = t.s.switchOf(t.id)?.pending;
      t.s.answerSwitch(t.id, { when: "step", id: pending?.id });
      const to = t.hook.now();
      assert.equal(to?.kind, "effort");
      t.feed(false);
      assert.equal(t.hook.switched(Number(to?.id)), true, "taken, though the feed could not say it");
      t.feed(true);
      assert.deepEqual(t.s.switchOf(t.id), { on: { name: "opus-high", ...on("opus", "high") }, takes: null, pending: null, moving: null });
    } finally {
      delete anth.enabled;
      await t.end();
    }
  });

  // (fails before: yes — nothing weighed a change of the model or effort while a turn ran: it waited for the next turn)
  test("an effort changed mid-turn is a switch the feed says, which the turn follows only once the person says step, then runs on", async () => {
    const t = await held("opus");
    try {
      assert.deepEqual(t.s.switchOf(t.id), { on: { name: "opus", ...on("opus") }, takes: null, pending: null, moving: null }, "the turn holds what it runs on, nothing pending");
      assert.equal(t.hook.now(), null);
      t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
      const pending = { id: 1, kind: "effort", changed: ["effort"], cache: "rewrites", account: false, name: "opus-high", to: on("opus", "high"), problem: null, follows: null, carry: null, cannot: null, stays: null, set: { "model.effort": "high" }, asks: true };
      assert.deepEqual(t.switches().map((e) => e.pending), [null, pending], "said as the turn started, then once, unanswered");
      assert.equal(t.hook.now(), null, "unanswered: the turn runs on as it was");
      assert.deepEqual(t.s.answerSwitch(t.id, { when: "next" }).pending, { ...pending, follows: false });
      assert.equal(t.hook.now(), null, "next: the change waits for the next turn");
      assert.deepEqual(t.s.answerSwitch(t.id, { when: "step", id: 1 }).pending, { ...pending, follows: true });
      assert.equal(t.switches().length, 4, "each answer said");
      const to = t.hook.now();
      assert.deepEqual(to, { id: 1, kind: "effort", changed: ["effort"], cache: "rewrites", account: false, name: "opus-high", from: on("opus"), to: on("opus", "high"), carry: null });
      assert.equal(t.hook.switched(2), false, "not the change it was handed");
      assert.equal(t.hook.switched(1), true);
      assert.deepEqual(t.s.switchOf(t.id), { on: { name: "opus-high", ...on("opus", "high") }, takes: null, pending: null, moving: null }, "it runs on the change now");
      assert.deepEqual(t.switches().at(-1), { chainId: t.id, type: "switch", switched: { id: 1, kind: "effort", name: "opus-high" }, on: { name: "opus-high", ...on("opus", "high") }, takes: null, pending: null, moving: null });
      assert.equal(t.hook.switched(1), false, "once");
      assert.equal(t.hook.now(), null);
    } finally {
      await t.end();
    }
    assert.equal(t.s.switchOf(t.id), null, "the turn ended: nothing runs to switch");
    assert.throws(() => t.s.answerSwitch(t.id, { when: "step" }), refused(409, /^no turn runs in this chat/));
  });

  // (fails before: yes — the hook had no word that weighed nothing: a coding agent's turn weighed its switch, and read every
  // call it made, at each call's end, with no change waiting (the review of 12-06))
  test("asked says, without weighing, whether a change the person said step to waits: never where now would hand none", async () => {
    const t = await held("opus");
    try {
      assert.equal(t.hook.asked(), false, "nothing changed");
      t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
      assert.equal(t.hook.asked(), false, "unanswered");
      t.s.answerSwitch(t.id, { when: "next" });
      assert.equal(t.hook.asked(), false, "the next turn's");
      t.s.answerSwitch(t.id, { when: "step" });
      assert.equal(t.hook.asked(), true, "step");
      // Another change than the one answered is a change of its own, to answer.
      t.s.patchSettings(t.id, { patch: { model: { effort: "low" } } });
      assert.deepEqual([t.hook.asked(), t.hook.now()], [false, null]);
      t.s.answerSwitch(t.id, { when: "step" });
      const to = t.hook.now();
      assert.equal(t.hook.asked(), true);
      t.hook.switched(Number(to?.id));
      assert.equal(t.hook.asked(), false, "taken: nothing waits");
      t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
      t.s.answerSwitch(t.id, { when: "step" });
      t.hook.cannot(Number(t.hook.now()?.id), "its provider refused");
      assert.equal(t.hook.asked(), false, "one the turn cannot follow waits for the next turn");
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — the review of 12-05: a change handed and then taken back before the turn took it could still be
  // confirmed by a later `switched`, the turn's `now` having said none since)
  test("what the turn runs on is what it last took: a change taken back before it reads it again is never confirmed", async () => {
    const t = await held("opus");
    try {
      t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
      const id = t.s.switchOf(t.id)?.pending?.id;
      t.s.answerSwitch(t.id, { when: "step" });
      assert.equal(t.hook.now()?.id, id);
      t.s.patchSettings(t.id, { unset: ["model.effort"] });
      assert.equal(t.hook.now(), null, "taken back: nothing to follow");
      assert.equal(t.hook.switched(id), false, "the turn read none since: it never took it");
      assert.equal(t.s.switchOf(t.id)?.on?.name, "opus");
      // Taken by the turn before its next read, a change made meanwhile is weighed against what it runs on now.
      t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
      const again = t.s.switchOf(t.id)?.pending?.id;
      t.s.answerSwitch(t.id, { when: "step" });
      assert.equal(t.hook.now()?.id, again);
      t.s.patchSettings(t.id, { unset: ["model.effort"] });
      assert.equal(t.hook.switched(again), true, "it runs on what it took");
      const back = t.s.switchOf(t.id);
      assert.deepEqual([back?.on?.name, back?.pending?.kind, back?.pending?.name, back?.pending?.follows], ["opus-high", "effort", "opus", null], "the change back is the person's to answer");
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — the review of 12-05: each turn counted its changes from 1, so an answer to the turn before's
  // landed on the next turn's change; and its end said nothing of the change it never took)
  test("a change's id is never another turn's, and a turn that ends with one untaken says it gone", async () => {
    const t = await held("opus");
    t.s.patchSettings(t.id, { patch: { model: { name: "sonnet" } } });
    const first = t.s.switchOf(t.id)?.pending?.id;
    await t.end();
    assert.deepEqual(t.switches().at(-1), { chainId: t.id, type: "switch", ended: true, on: null, pending: null, moving: null });
    await t.again("on");
    try {
      assert.equal(t.s.switchOf(t.id)?.on?.name, "sonnet", "the next turn runs on the change");
      t.s.patchSettings(t.id, { patch: { model: { name: "haiku" } } });
      const second = t.s.switchOf(t.id)?.pending?.id;
      assert.notEqual(second, first);
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step", id: first }), refused(409, /^the change moved since/));
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — a turn that ended with nothing pending said nothing of its end, a change it took at its step or
  // none: a page that heard or read what it ran on kept it into the next turn, which may run on another model)
  test("every turn's end says what it ran on is said no more: one that took a change at its step, and one nothing changed in", async () => {
    const t = await held("opus");
    t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
    const id = Number(t.s.switchOf(t.id)?.pending?.id);
    t.s.answerSwitch(t.id, { when: "step", id });
    t.hook.now();
    assert.equal(t.hook.switched(id), true);
    await t.end();
    const ended = { chainId: t.id, type: "switch", ended: true, on: null, pending: null, moving: null };
    assert.deepEqual(t.switches().at(-1), ended);
    await t.again("on");
    const said = t.switches().length;
    await t.end();
    assert.deepEqual(t.switches().slice(said), [ended], "a turn nothing changed in");
  });

  // (fails before: yes — the Cache card's `same` weighed the settings' model while a turn ran: a change made meanwhile
  // said the chat had moved while the turn still sent where the ledger's last request went)
  test("while a turn runs, where its next request goes is where it sends: the settings' change once it takes it, or once it ends", async () => {
    const t = await held("opus");
    try {
      memory.spendAdd(t.id, { model: "opus", upstream: "anth", at: 5_000, inputTokens: 100 });
      assert.deepEqual(t.s.settingsOf(t.id).cache?.same, { at: 5_000, is: true });
      t.s.patchSettings(t.id, { patch: { model: { name: "sonnet" } } });
      assert.deepEqual(t.s.settingsOf(t.id).cache?.same, { at: 5_000, is: true }, "the turn still sends to opus");
      const id = Number(t.s.switchOf(t.id)?.pending?.id);
      t.s.answerSwitch(t.id, { when: "step", id });
      t.hook.now();
      assert.equal(t.hook.switched(id), true);
      assert.deepEqual(t.s.settingsOf(t.id).cache?.same, { at: 5_000, is: false }, "it took sonnet: its next request goes there");
      t.s.patchSettings(t.id, { patch: { model: { name: "opus" } } });
      assert.deepEqual(t.s.settingsOf(t.id).cache?.same, { at: 5_000, is: false }, "a change back it has not taken: it still sends to sonnet");
    } finally {
      await t.end();
    }
    assert.deepEqual(t.s.settingsOf(t.id).cache?.same, { at: 5_000, is: true }, "ended: the settings' opus");
  });

  // (fails before: no — e55311afc weighed the settings' model, whose name carries no level; it fails on the first cut of
  // the running turn's read, as the review found: the name a turn runs on carries its level ("opus-high"), which no route
  // matches whole, so a turn that took an effort at its step was said to send nowhere the ledger knows)
  test("a turn that took another level of its model at its step still sends to that model", async () => {
    const t = await held("opus");
    try {
      memory.spendAdd(t.id, { model: "opus", upstream: "anth", at: 6_000, inputTokens: 100 });
      t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
      const id = Number(t.s.switchOf(t.id)?.pending?.id);
      t.s.answerSwitch(t.id, { when: "step", id });
      t.hook.now();
      assert.equal(t.hook.switched(id), true);
      assert.equal(t.s.switchOf(t.id)?.on?.name, "opus-high", "what it runs on carries its level");
      assert.deepEqual(t.s.settingsOf(t.id).cache?.same, { at: 6_000, is: true });
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — the review of 12-05: a `/set model.effort` typed as the message wrote the chat's settings while
  // its own turn ran, and that turn, which reaches no model, was said to have a switch waiting)
  test("a command's turn reaches no model: the settings it writes are no switch of it", async () => {
    const t = await held("opus", { content: "/set model.effort high" });
    try {
      assert.equal(t.hook, undefined, "the turn is handed no switch");
      t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
      assert.equal(t.s.switchOf(t.id), null);
      assert.deepEqual(t.switches(), [], "nothing said");
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step" }), refused(409, /^the turn that runs sends no model a message/));
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — no switch was weighed)
  test("the newest change wins: an answer is the change's it answered, a change back clears it, and other knobs are no switch", async () => {
    const t = await held("opus");
    try {
      t.s.patchSettings(t.id, { patch: { model: { name: "sonnet" } } });
      assert.equal(t.s.switchOf(t.id)?.pending?.kind, "model");
      assert.deepEqual(t.s.switchOf(t.id)?.pending?.changed, ["model"]);
      t.s.answerSwitch(t.id, { when: "step", id: 1 });
      t.s.patchSettings(t.id, { patch: { model: { effort: "low" } } });
      const p = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([p?.id, p?.kind, p?.name, p?.follows], [2, "model", "sonnet-low", null], "a newer change, unanswered");
      assert.equal(t.hook.now(), null, "the turn follows none it was not told to");
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step", id: 1 }), refused(409, /^the change moved since/));
      const said = t.switches().length;
      t.s.patchSettings(t.id, { patch: { model: { maxTokens: 1000 } } });
      assert.equal(t.switches().length, said, "a write of another knob says nothing");
      assert.equal(t.s.switchOf(t.id)?.pending?.id, 2, "and keeps the change as it stood");
      t.s.patchSettings(t.id, { patch: { model: { name: "opus" } }, unset: ["model.effort"] });
      assert.equal(t.s.switchOf(t.id)?.pending, null, "back to what the turn runs on: none");
      assert.equal(t.switches().at(-1)?.pending, null, "said");
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step" }), refused(409, /^nothing to switch/));
      assert.throws(() => t.s.answerSwitch(t.id, { when: "soon" }), refused(400, /^when is "step"/));
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — a turn handed a change it could not follow had no way to say so: the change stood answered step,
  // said to be followed, and was never taken)
  test("a change the turn cannot follow is said with why, waits for the next turn as one answered next does, and step has the turn weigh it again", async () => {
    const why = "sonnet takes no tools, and the turn runs with them";
    const t = await held("opus");
    try {
      t.s.patchSettings(t.id, { patch: { model: { name: "sonnet" } } });
      const id = Number(t.s.switchOf(t.id)?.pending?.id);
      t.s.answerSwitch(t.id, { when: "step", id });
      assert.equal(t.hook.cannot(id, why), false, "not handed yet");
      assert.equal(t.hook.now()?.kind, "model");
      assert.equal(t.hook.cannot(id + 1, why), false, "not the change it was handed");
      assert.equal(t.hook.cannot(id, why), true);
      const p = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([p?.id, p?.follows, p?.cannot], [id, false, why]);
      assert.deepEqual(t.switches().at(-1)?.pending?.cannot, why, "said on the feed");
      assert.equal(t.hook.now(), null, "never handed again");
      assert.equal(t.hook.switched(id), false, "nor taken");
      assert.equal(t.s.answerSwitch(t.id, { when: "next", id }).pending?.cannot, why, "next stands, as it would");
      // What kept it may be gone since (the model's row now says it takes tools): step has the turn weigh it again.
      const asked = t.s.answerSwitch(t.id, { when: "step", id }).pending;
      assert.deepEqual([asked?.follows, asked?.cannot], [true, null]);
      assert.equal(t.hook.now()?.id, id, "handed again");
      assert.equal(t.hook.cannot(id, why), true, "and said again where it still stands");
      assert.equal(t.s.switchOf(t.id)?.pending?.cannot, why);
      t.s.patchSettings(t.id, { patch: { model: { effort: "low" } } });
      const newer = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([newer?.name, newer?.follows, newer?.cannot], ["sonnet-low", null, null], "a newer change is the person's to answer anew");
    } finally {
      await t.end();
    }
    await t.again("on");
    try {
      assert.equal(t.s.switchOf(t.id)?.on?.name, "sonnet-low", "the next turn runs on it");
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — no switch was weighed)
  test("a move to a coding agent is an engine switch: it carries a form of the chat, and the turn never switches inside", async () => {
    const t = await held("opus");
    try {
      t.s.patchSettings(t.id, { patch: { model: { name: "a/opus" } } });
      const p = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([p?.kind, p?.changed, p?.cache, p?.account], ["engine", ["upstream", "agent", "model"], "cold", false]);
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step", carry: "everything" }), refused(400, /^into a coding agent, carry is one of words, fold, fold\+2, plain, handoff, side$/));
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step", carry: "send" }), refused(400, /^into a coding agent, carry is one of/), "the loop's own send is the loop's");
      // A summary written first goes into a coding agent too, as the switch's card between turns offers it (A7).
      assert.equal(t.s.answerSwitch(t.id, { when: "step", carry: "handoff" }).pending?.carry, "handoff");
      assert.equal(t.s.answerSwitch(t.id, { when: "step", carry: "fold" }).pending?.carry, "fold");
      const to = t.hook.now();
      assert.deepEqual([to?.kind, to?.carry, to?.name], ["engine", "fold", "a/opus"]);
      assert.equal(t.hook.switched(to?.id), false, "a run cannot cross engines: the turn ends, and the next starts on it");
      assert.equal(t.s.answerSwitch(t.id, { when: "next" }).pending?.carry, null, "next carries nothing");
      t.s.patchSettings(t.id, { patch: { model: { name: "opus", effort: "high" } } });
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step", carry: "fold" }), refused(400, /^only a move to another engine/));
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — the hook had no `moving`, and an answer after the turn's engine said it moves was taken, the
  // move fixed with the carry it was handed)
  test("a move the turn's engine says it ends for is said once, and an answer after it is refused", async () => {
    const t = await held("opus");
    try {
      t.s.patchSettings(t.id, { patch: { model: { name: "a/opus" } } });
      t.s.answerSwitch(t.id, { when: "step", carry: "fold" });
      const to = t.hook.now();
      assert.equal(t.hook.moving?.(Number(to?.id) + 1), null, "not the change handed");
      assert.match(String(t.hook.moving?.(Number(to?.id))), /^\(Filament: the chat moved to \S+ here, while this turn ran/);
      assert.equal(t.hook.moving?.(Number(to?.id)), null, "once");
      assert.deepEqual(t.s.switchOf(t.id)?.moving, { id: to?.id, name: "a/opus", carry: "fold" }, "a read says the move, as the feed said it");
      assert.throws(() => t.s.answerSwitch(t.id, { when: "next" }), refused(409, /^the turn ends at this step for the move to a\/opus/));
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step", carry: "plain" }), refused(409, /^the turn ends at this step/));
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — a change a coding agent follows only at its next turn was offered at its next step, recommended,
  // the step taken, and the turn refused it there)
  test("a coding agent's turn follows a move alone inside the turn: another model or level of its own stays, said from its weighing, its step refused", async () => {
    // An ACP agent whose cancel no probe found keeping its turn's work (core/catalogues.js `agentFollowsInTurn`).
    const t = await held("g/grok-4");
    try {
      t.s.patchSettings(t.id, { patch: { model: { name: "g/grok-code" } } });
      const p = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([p?.kind, p?.stays], ["model", "gk takes a change of its model or effort at its next turn, not inside the one running: Filament has not seen it keep a turn's work when paused at a step"]);
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step" }), refused(409, /^gk takes a change of its model or effort at its next turn, not inside the one running: Filament has not seen it keep a turn's work when paused at a step: the change waits for the next turn$/));
      assert.equal(t.hook.now(), null, "never handed");
      assert.equal(t.s.answerSwitch(t.id, { when: "next" }).pending?.follows, false, "next is taken");
      t.s.patchSettings(t.id, { patch: { model: { name: "opus" } } });
      const move = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([move?.kind, move?.stays], ["engine", null], "a move to Filament's loop it follows");
      assert.equal(t.s.answerSwitch(t.id, { when: "step", carry: "send" }).pending?.follows, true);
      assert.equal(t.hook.now()?.kind, "engine");
    } finally {
      await t.end();
    }
    const loop = await held("opus");
    try {
      loop.s.patchSettings(loop.id, { patch: { model: { name: "sonnet" } } });
      assert.equal(loop.s.switchOf(loop.id)?.pending?.stays, null, "Filament's loop follows every change");
    } finally {
      await loop.end();
    }
    // Claude Code's cancel keeps its turn's work (from its adapter 0.93.0): its own model is followed at its next step,
    // where an older adapter says its next turn takes it (test/switch-acp.test.js).
    const cc = await held("a/opus");
    try {
      cc.s.patchSettings(cc.id, { patch: { model: { name: "a/sonnet" } } });
      assert.deepEqual([cc.s.switchOf(cc.id)?.pending?.kind, cc.s.switchOf(cc.id)?.pending?.stays], ["model", null]);
    } finally {
      await cc.end();
    }
  });

  // (fails before: yes — nothing was said of a turn's switch before a change was made: the page's pickers said a change
  // of a coding agent's model or effort reached its next turn alone, wrong for Codex, Claude Code and Grok Build / Cursor,
  // which follow it at the turn's next step)
  test("each turn says as it starts what it runs on and the parts of a change of its own its engine follows inside it", async () => {
    for (const [model, takes] of /** @type {const} */ ([["opus", null], ["g/grok-4", []], ["a/opus", ["model", "effort"]], ["x/opus", ["model", "effort"]]])) {
      const t = await held(model);
      try {
        const began = t.switches()[0];
        assert.deepEqual([began?.on?.name, began?.takes, began?.pending, began?.moving], [model, takes, null, null], model);
        assert.deepEqual(t.s.switchOf(t.id)?.takes, takes, `${model}: a read says the same`);
      } finally {
        await t.end();
      }
    }
  });

  // (fails before: yes — Claude Code's own model was never followed inside its turn; and the review of 12-05: the first cut
  // of this change followed a model of another window, under the compaction line its session holds for the turn's)
  test("a coding agent's model of another window than its turn's stays for its next turn, said with both windows", async () => {
    const t = await held("a/opus");
    try {
      t.s.patchSettings(t.id, { patch: { model: { name: "a/opus[1m]" } } });
      const p = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([p?.kind, p?.stays], ["model", "cc-a keeps the compaction line of the window its turn began in (a window nobody named yet) for this turn, so a/opus[1m] (1,000,000 tokens) goes in at its next turn"]);
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step" }), refused(409, /goes in at its next turn: the change waits for the next turn$/));
      assert.equal(t.hook.now(), null, "never handed");
    } finally {
      await t.end();
    }
    // Grok Build / Cursor holds no compaction line of its session's (core/catalogues.js `agentHoldsLineInTurn`): followed.
    const gb = await held("x/opus");
    try {
      gb.s.patchSettings(gb.id, { patch: { model: { name: "x/opus[1m]" } } });
      assert.deepEqual([gb.s.switchOf(gb.id)?.pending?.kind, gb.s.switchOf(gb.id)?.pending?.stays], ["model", null]);
    } finally {
      await gb.end();
    }
  });

  // (fails before: yes — no switch was weighed)
  test("another login of the same coding agent is an engine switch said as an account's", async () => {
    const t = await held("a/opus");
    try {
      assert.equal(t.s.switchOf(t.id)?.on?.agentKey, "claude-code");
      t.s.patchSettings(t.id, { patch: { model: { name: "b/opus" } } });
      const p = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([p?.kind, p?.account], ["engine", true]);
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — the owner's of 12-07: a change while the turn ran waited on a card's answer, "it should be
  // automatic and seamless")
  test("Ask before a handoff off: a change is taken at the turn's next step unasked, a move too; one no turn could run on, or its engine takes at its next turn, waits for it; an answer given stands", async () => {
    cfg.experimental.askHandoff = false;
    try {
      const t = await held("opus");
      try {
        /** @type {string[]} */
        const bound = [];
        t.hook.attach({ follow: (/** @type {{name:string} | null} */ p) => { if (p) bound.push(p.name); } });
        t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
        assert.equal(bound.at(-1), "opus-high", "bind before the next read");
        assert.deepEqual([t.s.switchOf(t.id)?.pending?.follows, t.s.switchOf(t.id)?.pending?.asks], [true, false], "taken, nobody asked");
        assert.equal(t.hook.now()?.name, "opus-high", "handed at its next step");
        assert.equal(t.s.answerSwitch(t.id, { when: "next" }).pending?.follows, false, "an answer from a shell stands");
        assert.equal(t.s.switchOf(t.id)?.pending?.follows, false, "weighed again, still");
        t.s.patchSettings(t.id, { patch: { model: { name: "gone", effort: null } } });
        assert.deepEqual([t.s.switchOf(t.id)?.pending?.problem != null, t.s.switchOf(t.id)?.pending?.follows], [true, null], "no turn could run on it: it waits");
        assert.equal(t.hook.now(), null);
        t.s.patchSettings(t.id, { patch: { model: { name: "a/opus" } } });
        assert.deepEqual([t.s.switchOf(t.id)?.pending?.kind, t.s.switchOf(t.id)?.pending?.follows, t.s.switchOf(t.id)?.pending?.carry], ["engine", true, null], "a move, its carry picked as its turn starts");
        assert.equal(t.hook.now()?.kind, "engine");
        // `filament set` without --now: its change waits for the next turn, said in the write itself.
        t.s.patchSettings(t.id, { patch: { model: { name: "sonnet" } }, runningTurn: "next" });
        assert.deepEqual([t.s.switchOf(t.id)?.pending?.name, t.s.switchOf(t.id)?.pending?.follows], ["sonnet", false], "the command's next turn");
        assert.ok(!bound.includes("sonnet"), "no transient reservation during a next-turn write");
        assert.equal(t.hook.now(), null);
      } finally {
        await t.end();
      }
      const g = await held("g/grok-4");
      try {
        g.s.patchSettings(g.id, { patch: { model: { name: "g/grok-code" } } });
        const p = g.s.switchOf(g.id)?.pending;
        assert.deepEqual([!!p?.stays, p?.follows], [true, null], "its engine takes it at its next turn: it waits");
        assert.equal(g.hook.now(), null);
      } finally {
        await g.end();
      }
    } finally {
      cfg.experimental.askHandoff = true;
    }
  });

  // (fails before: yes — the review of 12-07: with Ask before a handoff off, a level or a model changed in your defaults
  // was taken at the next step by every turn running on them, where a card nobody answered let each finish as it ran;
  // and `filament set` without --now put back a change the page had made, or one it made nothing of)
  test("Ask before a handoff off: only a change made on the chat itself is taken unasked; one from your defaults waits for each chat's next turn; a command's next turn holds its own change alone", async () => {
    cfg.experimental.askHandoff = false;
    const c = /** @type {any} */ (cfg);
    try {
      const t = await held("opus");
      try {
        c.sessions = { defaults: { model: { effort: "high" } } };
        t.s.weighSwitch(t.id);
        assert.deepEqual([t.s.switchOf(t.id)?.pending?.name, t.s.switchOf(t.id)?.pending?.follows], ["opus-high", false], "from your defaults: its next turn");
        assert.equal(t.hook.now(), null);
        delete c.sessions;
        t.s.weighSwitch(t.id);
        assert.equal(t.s.switchOf(t.id)?.pending ?? null, null);
        // The page's change, then a command's write of another knob without --now: the change waiting is the two, and it
        // waits for the next turn whatever it joins (the lead's X2) — the step Filament had taken waits too, said so.
        t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
        assert.equal(t.s.switchOf(t.id)?.pending?.follows, true);
        t.s.patchSettings(t.id, { patch: { model: { name: "sonnet" } }, runningTurn: "next" });
        const joined = t.s.switchOf(t.id)?.pending;
        assert.deepEqual([joined?.name, joined?.follows, joined?.waited], ["sonnet-high", false, true], "joined by a command's next turn: it waits, the step before it too");
        assert.equal(t.hook.now(), null);
        // A command's write that changes nothing leaves the change waiting as it is.
        t.s.patchSettings(t.id, { patch: { model: { name: "sonnet" } }, runningTurn: "next" });
        assert.equal(t.s.switchOf(t.id)?.pending?.follows, false);
      } finally {
        delete c.sessions;
        await t.end();
      }
    } finally {
      cfg.experimental.askHandoff = true;
    }
  });

  // (fails before: yes — the lead's X2: two `filament set` writes without --now while a turn ran, the model then its
  // level; the second weighed a change of its own, which Filament took at the turn's next step by itself, and the turn
  // moved — the command had said it goes on there)
  test("X2: writes without --now wait for the next turn whatever they join: the model then its level, each next, and no step is handed the move", async () => {
    cfg.experimental.askHandoff = false;
    try {
      const t = await held("opus");
      try {
        t.s.patchSettings(t.id, { patch: { model: { name: "a/opus" } }, runningTurn: "next" });
        t.s.patchSettings(t.id, { patch: { model: { effort: "high" } }, runningTurn: "next" });
        const p = t.s.switchOf(t.id)?.pending;
        assert.deepEqual([p?.kind, p?.follows], ["engine", false], "both wait for the next turn");
        assert.equal(t.hook.now(), null, "no step is handed the move");
        t.s.weighSwitch(t.id);
        assert.equal(t.hook.now(), null, "weighed again, still none");
      } finally {
        await t.end();
      }
    } finally {
      cfg.experimental.askHandoff = true;
    }
  });

  // (fails before: yes — the lead's X2, its second case: a write without --now while no turn could run on the change left
  // it unanswered, and once the change could run, the same change weighed again was taken at the next step)
  test("X2: a write without --now no turn could run on yet still waits once it can", async () => {
    cfg.experimental.askHandoff = false;
    const gone = /** @type {any} */ (cfg.upstreams.find((u) => u.id === "off"));
    try {
      const t = await held("opus");
      try {
        t.s.patchSettings(t.id, { patch: { model: { name: "gone" } }, runningTurn: "next" });
        assert.deepEqual([t.s.switchOf(t.id)?.pending?.problem != null, t.s.switchOf(t.id)?.pending?.follows], [true, false], "no turn could run on it: it waits");
        gone.enabled = true;
        t.s.weighSwitch(t.id);
        const p = t.s.switchOf(t.id)?.pending;
        assert.deepEqual([p?.name, p?.problem, p?.follows], ["gone", null, false], "it can run now, and still waits for the next turn");
        assert.equal(t.hook.now(), null);
      } finally {
        await t.end();
      }
    } finally {
      gone.enabled = false;
      cfg.experimental.askHandoff = true;
    }
  });

  // (fails before: yes — the lead's X2 on 12-16, Ask before a handoff on: a write without --now left the card asking,
  // its step one press away, while the command said the turn goes on there)
  test("X2, Ask before a handoff on: a write without --now answers the card next; the person's step still moves the turn, and none moves it otherwise", async () => {
    const t = await held("opus");
    try {
      t.s.patchSettings(t.id, { patch: { model: { name: "a/opus" } }, runningTurn: "next" });
      const p = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([p?.kind, p?.asks, p?.follows], ["engine", true, false], "answered next: the card says From its next turn");
      assert.equal(t.hook.now(), null, "no press, no move");
      assert.equal(t.s.answerSwitch(t.id, { when: "step", id: p?.id }).pending?.follows, true, "the person's step");
      assert.equal(t.hook.now()?.kind, "engine", "handed at its next step");
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — the lead's X2: a write without --now that joined a change the person had answered step to left
  // that step standing, and the turn moved at its next step though the command said it goes on there)
  test("X2: a write without --now joining a step answered before makes that step wait too, said so; the person's step takes it back in one answer", async () => {
    const t = await held("opus");
    try {
      t.s.patchSettings(t.id, { patch: { model: { name: "a/opus" } } });
      const asked = t.s.switchOf(t.id)?.pending;
      assert.equal(t.s.answerSwitch(t.id, { when: "step", id: asked?.id }).pending?.follows, true);
      t.s.patchSettings(t.id, { patch: { model: { effort: "high" } }, runningTurn: "next" });
      const p = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([p?.kind, p?.follows, p?.waited], ["engine", false, true], "the step answered before waits for the next turn, said so");
      assert.equal(t.hook.now(), null);
      // The page's change of another knob while the command's level still waits: the step answered before waits still.
      t.s.patchSettings(t.id, { patch: { model: { name: "a/sonnet" } } });
      const moved = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([moved?.name, moved?.follows, moved?.waited], ["a/sonnet-high", false, true], "another change, the wait and its words kept");
      assert.equal(t.hook.now(), null);
      // The page writes the level the command set: its value takes the command's place, the wait ends, and the card asks.
      t.s.patchSettings(t.id, { patch: { model: { effort: "low" } } });
      const asks = t.s.switchOf(t.id)?.pending;
      assert.deepEqual([asks?.name, asks?.follows, asks?.waited], ["a/sonnet-low", null, undefined], "the wait and its words gone");
      const again = t.s.answerSwitch(t.id, { when: "step", id: asks?.id }).pending;
      assert.deepEqual([again?.follows, again?.waited], [true, undefined], "taken back");
      assert.equal(t.hook.now()?.kind, "engine");
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — the lead's X2: a write without --now of the value the chat had from your defaults weighed the
  // same change, which kept its answer: the card still asked, or the step answered before stood and the turn moved)
  test("X2: a write without --now of a value the chat had from below answers the change next too, a step answered before waiting", async () => {
    const c = /** @type {any} */ (cfg);
    try {
      const t = await held("opus");
      try {
        c.sessions = { defaults: { model: { effort: "high" } } };
        t.s.weighSwitch(t.id);
        assert.equal(t.s.switchOf(t.id)?.pending?.follows, null, "from your defaults: the card asks");
        t.s.patchSettings(t.id, { patch: { model: { effort: "high" } }, runningTurn: "next" });
        const p = t.s.switchOf(t.id)?.pending;
        assert.deepEqual([p?.name, p?.follows, p?.waited], ["opus-high", false, undefined], "answered next; no step was answered before");
      } finally {
        await t.end();
      }
      delete c.sessions;
      const u = await held("opus");
      try {
        c.sessions = { defaults: { model: { effort: "high" } } };
        u.s.weighSwitch(u.id);
        const asked = u.s.switchOf(u.id)?.pending;
        assert.equal(u.s.answerSwitch(u.id, { when: "step", id: asked?.id }).pending?.follows, true);
        u.s.patchSettings(u.id, { patch: { model: { effort: "high" } }, runningTurn: "next" });
        const p = u.s.switchOf(u.id)?.pending;
        assert.deepEqual([p?.id, p?.follows, p?.waited], [asked?.id, false, true], "the same change, its step waiting, said so");
        assert.equal(u.hook.now(), null);
      } finally {
        await u.end();
      }
    } finally {
      delete c.sessions;
    }
  });

  // (fails before: no — the lead's mutation pass on X2 (Y6): an answer to a change whose step waited kept that word, and
  // the card and the line went on saying the step answered before waits of a change the person had just answered)
  test("X2: an answer to a change whose step waited clears that word, at its next step or for the next turn", async () => {
    for (const when of ["step", "next"]) {
      const t = await held("opus");
      try {
        t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
        assert.equal(t.s.answerSwitch(t.id, { when: "step", id: t.s.switchOf(t.id)?.pending?.id }).pending?.follows, true);
        t.s.patchSettings(t.id, { patch: { model: { effort: "low" } }, runningTurn: "next" });
        const waited = t.s.switchOf(t.id)?.pending;
        assert.deepEqual([waited?.follows, waited?.waited], [false, true], when);
        const view = t.s.answerSwitch(t.id, { when, id: waited?.id });
        assert.deepEqual([view.pending?.follows, view.pending?.waited], [when === "step", undefined], when);
        assert.equal(t.s.switchOf(t.id)?.pending?.waited, undefined, when);
      } finally {
        await t.end();
      }
    }
  });

  // (fails before: no — pins that a write without --now joins only a change that moves a knob it set: the lead's X2)
  test("X2, Ask before a handoff off: a write without --now that moves nothing of the change waiting leaves its answer", async () => {
    cfg.experimental.askHandoff = false;
    try {
      const t = await held("opus");
      try {
        t.s.patchSettings(t.id, { patch: { model: { name: "sonnet", effort: "high" } } });
        assert.deepEqual([t.s.switchOf(t.id)?.pending?.name, t.s.switchOf(t.id)?.pending?.follows], ["sonnet-high", true]);
        // The command takes the level back to what the turn runs on: the model the page changed is no change of its.
        t.s.patchSettings(t.id, { unset: ["model.effort"], runningTurn: "next" });
        const p = t.s.switchOf(t.id)?.pending;
        assert.deepEqual([p?.name, p?.follows, p?.waited], ["sonnet", true, undefined]);
        assert.equal(t.hook.now()?.kind, "model");
      } finally {
        await t.end();
      }
    } finally {
      cfg.experimental.askHandoff = true;
    }
  });

  // (fails before: yes — the lead's X2: a write's wait must end where its knob is written again, or the change is answered
  // with a step; past that, Filament takes the change as Ask before a handoff says)
  test("X2, Ask before a handoff off: a write's wait ends at the page's write of its knob, or at a step answer", async () => {
    cfg.experimental.askHandoff = false;
    try {
      const t = await held("opus");
      try {
        t.s.patchSettings(t.id, { patch: { model: { effort: "high" } }, runningTurn: "next" });
        assert.equal(t.s.switchOf(t.id)?.pending?.follows, false);
        // The page writes the same knob: its value takes the command's place, and Filament takes it at the next step.
        t.s.patchSettings(t.id, { patch: { model: { effort: "low" } } });
        assert.deepEqual([t.s.switchOf(t.id)?.pending?.follows, t.hook.now()?.kind], [true, "effort"], "the page's change, taken");
        t.s.patchSettings(t.id, { patch: { model: { name: "sonnet" } }, runningTurn: "next" });
        const joined = t.s.switchOf(t.id)?.pending;
        assert.deepEqual([joined?.follows, joined?.waited, t.hook.now()], [false, true, null], "Filament's step waits with it");
        assert.equal(t.s.answerSwitch(t.id, { when: "step", id: joined?.id }).pending?.follows, true);
        // A step answer ends every wait: the page's change after it is taken at the next step.
        t.s.patchSettings(t.id, { patch: { model: { effort: "high" } } });
        const after = t.s.switchOf(t.id)?.pending;
        assert.deepEqual([after?.name, after?.follows, after?.waited], ["sonnet-high", true, undefined]);
        assert.equal(t.hook.now()?.kind, "model");
      } finally {
        await t.end();
      }
    } finally {
      cfg.experimental.askHandoff = true;
    }
  });

  // (fails before: yes — no switch was weighed)
  test("a model no turn could run on now is said with why, and the turn is never told step to it", async () => {
    const t = await held("opus");
    try {
      t.s.patchSettings(t.id, { patch: { model: { name: "gone" } } });
      const p = t.s.switchOf(t.id)?.pending;
      assert.equal(p?.problem, 'its upstream "Off" is switched off. Switch it on on the Upstreams page.');
      assert.throws(() => t.s.answerSwitch(t.id, { when: "step" }), refused(409, /^the turn cannot run on gone: its upstream "Off" is switched off/));
      assert.equal(t.s.answerSwitch(t.id, { when: "next" }).pending?.follows, false, "next is taken");
      t.s.patchSettings(t.id, { patch: { model: { name: "nowhere" } } });
      assert.equal(t.s.switchOf(t.id)?.pending?.problem, 'no route takes the model "nowhere"');
      assert.equal(t.hook.now(), null);
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — no switch was weighed; and weighed on the route alone, a route edited while the turn ran read as
  // the person's switch to another provider)
  test("only a change of the switch knobs is a switch: a route moved while the turn runs is none", async () => {
    const t = await held("opus");
    const route = /** @type {any} */ (cfg.routes.find((r) => r.match === "opus"));
    try {
      route.upstream = "anth2";
      t.s.patchSettings(t.id, { patch: { model: { maxTokens: 2000 } } });
      assert.equal(t.s.switchOf(t.id)?.pending, null, "the person changed no model, level, speed, tier nor window");
      t.s.patchSettings(t.id, { patch: { model: { effort: "low" } } });
      assert.deepEqual(t.s.switchOf(t.id)?.pending?.changed, ["upstream", "effort"], "a change of theirs is weighed on the routes as they stand");
    } finally {
      route.upstream = "anth";
      await t.end();
    }
  });

  // (fails before: yes — the reservation picked the stripped name's route even for a listed model id)
  test("a switch reserves the primary for the model as the pipeline reads it", () => {
    const listed = {
      ...cfg,
      routes: [...cfg.routes, { match: "opus-high", upstream: "anth2", upstreamModel: "{model}" }],
      upstreams: cfg.upstreams.map((u) => u.id === "anth2" ? { ...u, models: ["opus-high"] } : u),
    };
    const picked = runsOnOf(listed, { model: { name: "opus-high", effort: "low" } });
    assert.deepEqual([picked?.runsOn.upstream, picked?.runsOn.base, picked?.runsOn.effort, picked?.problem], ["anth2", "opus-high", "low", null]);
    const plain = runsOnOf(cfg, { model: { name: "opus-high" } });
    assert.deepEqual([plain?.runsOn.upstream, plain?.runsOn.base, plain?.runsOn.effort], ["anth", "opus", "high"]);
    const exact = { ...listed, rules: { effort: { ...cfg.rules.effort, stripSuffix: false } } };
    assert.equal(runsOnOf(exact, { model: { name: "opus", effort: "high" } })?.runsOn.upstream, "anth2");
  });

  // (fails before: yes — read off the name the turn sends, a level kept on the routed name read as another model)
  test("where the routes keep the level on the name (rules.effort.stripSuffix off), a level's change is an effort switch", () => {
    const kept = { ...cfg, rules: { effort: { suffixes: ["low", "medium", "high"], stripSuffix: false } } };
    const from = /** @type {any} */ (runsOnOf(kept, { model: { name: "opus" } })).runsOn;
    const to = /** @type {any} */ (runsOnOf(kept, { model: { name: "opus", effort: "high" } })).runsOn;
    assert.deepEqual([from.base, to.base, to.effort], ["opus", "opus", "high"]);
  });

  // (fails before: no — a turn's own settingsPatch was always written before it ran; pins that it is what the turn runs on)
  test("what a message's own settingsPatch set is what its turn runs on, no switch", async () => {
    const t = await held("opus", { settingsPatch: { model: { effort: "high" } } });
    try {
      assert.deepEqual(t.s.switchOf(t.id), { on: { name: "opus-high", ...on("opus", "high") }, takes: null, pending: null, moving: null });
    } finally {
      await t.end();
    }
  });

  // (fails before: yes — the rows were not there)
  test("the rows: GET says the switch or null, POST answers it, refused in words with its status", async () => {
    const t = await held("opus");
    const a = /** @type {any} */ ({ memory, usage: {}, ops: { record() {} }, sessions: t.s, config });
    const route = createRouter(sessionRoutes(a));
    /** @param {string} method @param {any} [body] */
    const call = async (method, body) => {
      const path = `/sessions/${t.id}/switch`;
      const m = route(method, path);
      const res = new FakeRes();
      await m?.handler({ req: fakeReq(), res, url: new URL(`http://x${path}`), path, method, params: m.params, json: async () => body }, a);
      return [res.status, res.json()];
    };
    try {
      const [s0, b0] = await call("GET");
      assert.deepEqual([s0, b0.switch.pending], [200, null]);
      const [s1, b1] = await call("POST", { when: "step" });
      assert.deepEqual([s1, b1.error], [409, "nothing to switch: the turn runs on the chat's model and effort as they stand"]);
      t.s.patchSettings(t.id, { patch: { model: { name: "haiku" } } });
      const [s2, b2] = await call("POST", { when: "step", id: 1 });
      assert.deepEqual([s2, b2.ok, b2.switch.pending.kind, b2.switch.pending.changed, b2.switch.pending.follows], [200, true, "model", ["upstream", "model"], true]);
      const [s3, b3] = await call("POST", null);
      assert.equal(s3, 400, JSON.stringify(b3));
    } finally {
      await t.end();
    }
    const [s4, b4] = await call("GET");
    assert.deepEqual([s4, b4], [200, { switch: null }]);
  });
});

/** A program named `name` that runs the fake ACP agent. @param {string} root @param {string} name */
const programNamed = (root, name) => {
  const d = join(root, name);
  mkdirSync(d);
  if (process.platform === "win32") {
    copyFakeAcp(d);
    writeFileSync(join(d, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(d, `${name}.cmd`);
  }
  writeFileSync(join(d, name), `#!/bin/sh\nexec "${NODE}" "${FAKE_ACP_AGENT}" "$@"\n`);
  chmodSync(join(d, name), 0o755);
  return join(d, name);
};
/** @param {string} file */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

describe("through the app: the chat's effort changed in its settings while its agent's turn runs", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-switch-app-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    const command = programNamed(root, "claude-agent-acp");
    shim = await startApp({
      configure: (c) => {
        c.upstreams = [{ id: "ag", name: "ag", type: "acp", acp: { command, args: [], env: { FAKE_ACP_LOG: join(root, "prompts.jsonl"), FAKE_ACP_STEP_GATE: join(root, "step") }, cwdDefault: projDir, permissions: "allow-all", hints: false } }];
        c.routes = [{ match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true }];
        c.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  // (fails before: yes — a settings write mid-turn was weighed by nothing: no switch on the feed, no row to answer it)
  test("the write is weighed as it lands and said on the feed; the row answers it; the turn's end lets it go", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-a", preset: "plain" } })).json()).id);
    const at = `/api/sessions/${encodeURIComponent(id)}`;
    const prompts = () => lines(join(root, "prompts.jsonl")).map((p) => String(p.text));
    const feed = readEvents(await shim.api("/api/events"));
    try {
      await until(() => feed.events.some((e) => e.data?.type === "hello") || null, "the feed to open");
      const running = shim.api(`${at}/turns`, { method: "POST", body: { content: "~steps", stream: false } });
      await until(() => prompts().includes("~steps") || null, "the turn under way");
      const set = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { effort: "high" } } } });
      assert.equal(set.status, 200, await set.clone().text());
      const said = await until(() => feed.events.find((e) => e.data?.type === "switch" && e.data.chainId === id && e.data.pending)?.data || null, "the switch on the feed");
      const began = feed.events.find((e) => e.data?.type === "switch" && e.data.chainId === id)?.data;
      assert.deepEqual([began?.on?.name, began?.takes, began?.pending], ["ag/fake-a", ["model", "effort"], null], "said as the turn started: what it runs on, and the parts of a change its agent (Claude Code's program) follows inside the turn");
      assert.deepEqual([said.pending?.kind, said.pending?.name, said.on?.name], ["effort", "ag/fake-a-high", "ag/fake-a"]);
      const answer = await shim.api(`${at}/switch`, { method: "POST", body: { when: "next", id: said.pending.id } });
      assert.equal(answer.status, 200, await answer.clone().text());
      assert.equal((await answer.json()).switch.pending.follows, false);
      writeFileSync(join(root, "step"), "");
      const res = await running;
      assert.equal(res.status, 200, await res.clone().text());
      assert.deepEqual(await (await shim.api(`${at}/switch`)).json(), { switch: null }, "no turn runs: nothing to switch");
      const late = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step" } });
      assert.equal(late.status, 409);
    } finally {
      await feed.stop();
    }
  });
});

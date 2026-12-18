// @ts-check
// A change of a chat's model or effort made while Codex's turn runs (the owner's of 12-05: "i should be able to switch
// models and efforts in a running turn ... for coding agent create a new session in that coding agent ..."): Codex names
// the model and the effort at each `turn/start` on its thread (core/catalogues.js `agentFollowsInTurn`), so the person
// may say step to another of its models or levels. Once a call of its own ended with none running, its turn is
// interrupted — no stop, nothing of it undone — and goes on at once in the same thread on the change, its agent told what
// moved (fixtures/fake-codex-app-server.mjs: `~steer`, a command at each tick). The turn weighs the model that answers
// against the one it switched to, and keeps the window Codex names under that model's name. A change Codex does not
// send at its next step (fast mode) waits for the next turn; one that would set another mode is said it cannot.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { besideIn } from "./helpers/fake-calls.js";
import { startApp } from "./helpers/app.js";
import { readEvents, removeDirs, until } from "./helpers/wait.js";
import { agentFollowsInTurn } from "../src/core/catalogues.js";
import { switchedInTurnLine } from "../src/app/sessions/switch-question.js";
import { runShow } from "../src/cli/set.js";
import { NODE } from "./helpers/runtime.js";

const FAKE_CODEX = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-codex-app-server.mjs");

/** A JSONL file's lines. @param {string} file @returns {any[]} */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

describe("Codex follows a change of the chat's model or effort inside its running turn", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-switch-codex-"));
  const projDir = join(root, "project");
  const calls = join(root, "codex-calls.jsonl");
  /** Where a test says Codex's next call comes (FAKE_CODEX_TICK_DIR). */
  const ticks = join(root, "ticks");
  /** @param {string} [dataDir] */
  const start = (dataDir) =>
    startApp({
      dataDir,
      memory: true,
      keep: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "codex", name: "Codex", type: "codex", acp: { command: NODE, args: [FAKE_CODEX], env: { FAKE_CODEX_CALLS: calls, FAKE_CODEX_TICK_DIR: ticks, FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_TIERS: "switch", FAKE_CODEX_THREAD_TIER: "priority" }, cwdDefault: projDir, permissions: "allow-all" } }];
        cfg.routes = [{ match: "codex/*", upstream: "codex", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  before(async () => {
    mkdirSync(projDir);
    mkdirSync(ticks);
    shim = await start();
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root, shim.dataDir);
  });
  /** A chat on `model`, with `patch` over its settings: its admin path and id. @param {string} model @param {any} [patch] */
  const newChat = async (model, patch = null) => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const at = `/api/sessions/${encodeURIComponent(id)}`;
    if (patch) await settings(at, patch);
    return { at, id };
  };
  /** The chat's settings changed, as the pickers change them. @param {string} at @param {any} patch */
  const settings = async (at, patch) => {
    const r = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  /** The switch of the chat's running turn. @param {string} at */
  const switchOf = async (at) => (await (await shim.api(`${at}/switch`)).json()).switch;
  /** The person's answer to the change that stands: step. @param {string} at */
  const step = async (at) => {
    const now = await switchOf(at);
    assert.ok(now?.pending, `a change waits: ${JSON.stringify(now)}`);
    return shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: now.pending.id } });
  };
  /**
   * A harness turn, as the page sends one: its run's id, its reply's stream to come, and the words it said so far (`said`,
   * its text deltas). @param {string} id @param {string} content
   */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    let raw = "";
    const reply = (async () => {
      const text = new TextDecoder();
      for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (res.body))) raw += text.decode(chunk, { stream: true });
      return raw;
    })();
    const said = () =>
      [...raw.matchAll(/^data: (\{.*\})$/gm)]
        .map(([, d]) => JSON.parse(d))
        .filter((d) => d.type === "content_block_delta" && d.delta?.type === "text_delta")
        .map((d) => d.delta.text)
        .join("");
    return { runId: String(res.headers.get("x-filament-request-id")), reply, said };
  };
  /** @param {string} runId @returns {Promise<any[]>} */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** What the turn's record says of it: its agent's notes and Filament's own. @param {any} rec @returns {string[]} */
  const notesOf = (rec) => [...(rec.changes || []), ...(rec.priorChanges || [])].map(String);
  /** Said where a hook after a call lands on a prompt whose stream never says that call ended (codex/bridge.js `#hookReadUp`). */
  const LATE_HOOK = /a hook after a \S+ call came before Codex's stream had said the call ended/;
  /** Codex's first round has begun: its turn runs. @param {string} runId */
  const working = (runId) => until(async () => (await runEvents(runId)).some((e) => e.type === "round-start" && e.round === 1), "Codex's turn to run");
  /** Codex's next call: a command that ends at once, its step. */
  const tick = async () => {
    writeFileSync(join(ticks, "tick"), "");
    await until(() => !existsSync(join(ticks, "tick")) || null, "Codex's next call");
  };
  /** The turn's record, once its run is on it. @param {string} runId */
  const recordOf = (runId) =>
    until(async () => {
      const r = await shim.record(runId);
      return r?.acp?.run ? r : null;
    }, `${runId}'s record`);
  /** What Codex was asked from `since` on: each `turn/start` and `turn/interrupt`. @param {number} since */
  const asked = (since) =>
    lines(calls)
      .slice(since)
      .filter((c) => c.method === "turn/start" || c.method === "turn/interrupt")
      .map((c) => (c.method === "turn/start" ? { start: c.params.threadId, model: c.params.model ?? null, effort: c.params.effort ?? null, text: c.params.input?.[0]?.text ?? "" } : { interrupt: c.params.threadId }));

  /** @param {string} runId @param {string} text */
  const note = async (runId, text, picture = false) => {
    const images = picture ? [{ name: "one.png", mediaType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" }] : [];
    const res = await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text, from: "harness", images } });
    assert.equal(res.status, 200, await res.clone().text());
    return String((await res.json()).message.id);
  };
  /** @param {boolean} enabled */
  const confirmation = async (enabled) => {
    const r = await shim.api("/api/config/fields", { method: "PATCH", body: { set: { "experimental.askHandoff": enabled } } });
    assert.equal(r.status, 200, await r.clone().text());
  };

  test("a steer alone still reaches the running Codex turn at its next tool", async () => {
    const { id } = await newChat("codex/gpt-6-astra");
    const since = lines(calls).length;
    const { runId, reply, said } = await turn(id, "~steer");
    await working(runId);
    const key = await note(runId, "alone-marker");
    await tick();
    await reply;
    assert.ok(said().includes("heard:alone-marker"), said());
    assert.equal(asked(since).length, 1);
    assert.deepEqual((await runEvents(runId)).filter((e) => e.type === "steer-read").flatMap((e) => e.ids), [key]);
  });

  // (fails before: yes — tool start released the person's note into the old turn and marked it read
  // before the hook ended, and the new model's first input contained only the switch line)
  for (const ask of [true, false]) for (const early of [false, true]) {
    test(`pending steer ${early ? "before" : "after"} a switch reaches the selected Codex model once (ask: ${ask})`, async () => {
      const phases = ["tool", "hook", "interrupt", "start"];
      const release = (/** @type {string} */ phase) => rmSync(join(ticks, "hold-" + phase), { force: true });
      const reached = (/** @type {string} */ phase) => until(() => existsSync(join(ticks, "at-" + phase)), "Codex at " + phase);
      /** @type {Awaited<ReturnType<typeof turn>> | null} */
      let run = null;
      if (!ask) await confirmation(false);
      try {
        const { at, id } = await newChat("codex/gpt-6-astra");
        const since = lines(calls).length;
        run = await turn(id, "~steer");
        const { runId, reply } = run;
        await working(runId);
        const marker = "~again marker-first";
        const first = early ? await note(runId, marker) : null;
        await settings(at, { model: { name: "codex/gpt-5.6-terra" } });
        const choice = (await switchOf(at)).pending;
        assert.equal(choice.asks, ask);
        if (ask) assert.equal((await step(at)).status, 200);
        const now = (await switchOf(at)).pending;
        assert.deepEqual([now.id, now.follows], [choice.id, true]);
        const ids = [first ?? await note(runId, marker), await note(runId, "~again marker-second", early)];
        const wire = () => lines(calls).slice(since).filter((c) => c.method?.startsWith("turn/"));
        const read = (/** @type {any[]} */ events) => events.filter((e) => e.type === "steer-read").flatMap((e) => e.ids);
        const before = [];
        for (const phase of phases) writeFileSync(join(ticks, "hold-" + phase), "");
        await tick();
        for (const phase of phases) {
          if (phase === "interrupt") {
            await until(async () => existsSync(join(ticks, "at-interrupt")) || read(await runEvents(runId)).length, "the switch or an early read");
            const premature = read(await runEvents(runId));
            assert.deepEqual(premature, [], JSON.stringify({ change: choice.id, ids, premature, methods: wire().map((c) => c.method) }));
          }
          await reached(phase);
          if (phase === "tool" || phase === "hook") {
            const type = phase === "tool" ? "tool-start" : "tool-end";
            await until(async () => (await runEvents(runId)).some((e) => e.type === type), type);
          }
          before.push({ phase, methods: wire().map((c) => c.method), read: read(await runEvents(runId)) });
          release(phase);
        }
        await until(async () => (await runEvents(runId)).at(-1)?.status === "done", "the new turn to finish");
        await reply;
        run = null;
        const events = await runEvents(runId);
        const [outgoing, cut, incoming, ...more] = asked(since);
        const info = JSON.stringify({ change: choice.id, ids, before, events: events.filter((e) => ["switched", "steer-read"].includes(e.type)).map((e) => [e.type, e.n, e.ids]) });
        const start = ["turn/start"];
        const interrupted = [...start, "turn/interrupt"];
        assert.deepEqual(before.map((b) => b.methods), [start, start, interrupted, [...interrupted, ...start]], info);
        assert.deepEqual(before.flatMap((b) => b.read), [], info);
        assert.deepEqual([outgoing.model, cut.interrupt, incoming.start, incoming.model, more], ["gpt-6-astra", outgoing.start, outgoing.start, "gpt-5.6-terra", []]);
        const input = wire().filter((c) => c.method === "turn/start")[1].params.input;
        assert.deepEqual(JSON.stringify(input).match(/marker-\w+/g), ["marker-first", "marker-second"]);
        assert.equal(input.filter((/** @type {any} */ b) => b.type === "image").length, early ? 1 : 0);
        assert.deepEqual(read(events), ids, info);
        assert.equal(wire().filter((c) => c.method === "turn/steer").length, 0, info);
        const next = await turn(id, "continue normally");
        await next.reply;
        const later = wire().filter((c) => c.method === "turn/start").at(-1).params;
        assert.equal(later.threadId, outgoing.start);
        assert.match(JSON.stringify(later.input), /continue normally/);
        assert.doesNotMatch(JSON.stringify(later.input), /marker-first|marker-second|base64,/);
      } finally {
        for (const phase of phases) {
          release(phase);
          rmSync(join(ticks, "at-" + phase), { force: true });
        }
        if (run) {
          await shim.api(`/api/runs/${encodeURIComponent(run.runId)}/steer`, { method: "POST", body: { kind: "stop", force: true } });
          await run.reply;
        }
        if (!ask) await confirmation(true);
      }
    });
  }

  // A level missing from this model's offer made the selection fall back to the default.
  test("a refused Codex effort never carries the steer on a substitute model", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra");
    const since = lines(calls).length;
    const { runId, reply } = await turn(id, "~steer");
    try {
      await working(runId);
      await settings(at, { model: { name: "codex/gpt-5.6-terra", effort: "high" } });
      assert.equal((await step(at)).status, 200);
      await note(runId, "keep-marker");
      await tick();
      await until(async () => (await switchOf(at))?.pending?.cannot || asked(since).length > 1, "the selected effort checked");
      assert.doesNotMatch(JSON.stringify(asked(since)), /keep-marker/);
      assert.match((await switchOf(at))?.pending?.cannot || "", /effort|offered/);
    } finally {
      await shim.api(`/api/runs/${runId}/steer`, { method: "POST", body: { kind: "stop", force: true } });
      await reply;
    }
    const log = await runEvents(runId);
    assert.ok(log.some((e) => e.type === "steer-return" && !e.uncertain));
    assert.ok(!log.some((e) => e.type === "steer-read" && e.kinds.includes("note")));
  });

  // An interrupt in flight used to go on with the abandoned choice or leave the note behind.
  test("a newer approved choice during the interrupt takes the edited steer once", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra", { model: { effort: "low" } });
    const since = lines(calls).length;
    const { runId, reply } = await turn(id, "~steer");
    const hold = join(ticks, "hold-interrupt");
    const gate = join(ticks, "at-interrupt");
    try {
      await working(runId);
      await settings(at, { model: { name: "codex/gpt-5.6-terra" } });
      const old = (await switchOf(at)).pending.id;
      assert.equal((await step(at)).status, 200);
      const msg = await note(runId, "stale-marker");
      writeFileSync(hold, "");
      await tick();
      await until(() => existsSync(gate), "interrupt");
      await settings(at, { model: { effort: "medium" } });
      assert.equal((await shim.api(at + "/switch", { method: "POST", body: { id: old, when: "step" } })).status, 409);
      assert.equal((await step(at)).status, 200);
      const edit = await shim.api(`/api/runs/${runId}/steer/${msg}`, { method: "PATCH", body: { text: "edited-marker" } });
      assert.equal(edit.status, 200, await edit.clone().text());
      rmSync(hold, { force: true });
      await reply;
      const [, , start, ...rest] = asked(since);
      assert.deepEqual([start.model, start.effort, rest], ["gpt-5.6-terra", "medium", []]);
      assert.deepEqual(start.text.match(/\w+-marker/g), ["edited-marker"]);
      assert.deepEqual((await runEvents(runId)).filter((e) => e.type === "steer-read").flatMap((e) => e.ids), [msg]);
    } finally {
      rmSync(hold, { force: true });
      rmSync(gate, { force: true });
      if (!(await runEvents(runId)).at(-1)?.status) await shim.api(`/api/runs/${runId}/steer`, { method: "POST", body: { kind: "stop", force: true } });
      await reply;
    }
  });

  test("the catalogue: Codex sends a model and an effort at its next step; no other agent does", () => {
    assert.deepEqual(agentFollowsInTurn({ type: "codex" }), ["model", "effort"]);
    assert.deepEqual(agentFollowsInTurn({ type: "acp", acp: { command: "claude-code-acp" } }), []);
    assert.deepEqual(agentFollowsInTurn({ type: "cursor-sdk" }), []);
    // Filament's lines to an agent carry no em dash.
    for (const line of [switchedInTurnLine("the effort from low to high", true), switchedInTurnLine("the effort from low to high", false), switchedInTurnLine(null, true)]) assert.ok(!line.includes("\u2014") && line.startsWith("[Filament: "), line);
  });

  // (fails before: yes — the server said Codex takes a change of its model or effort at its next turn, and refused the
  // step; the turn ran to its end at the level it began on. And with the turn cut as Codex's stream said its call ended,
  // the hook after that call landed on the next prompt, which waited for an end its stream never says)
  test("another effort: the turn is interrupted at its next step and goes on in the same thread at the new level, the agent told what moved", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra", { model: { effort: "low" } });
    const since = lines(calls).length;
    const { runId, reply } = await turn(id, "~steer");
    await working(runId);
    await settings(at, { model: { effort: "high" } });
    const now = await switchOf(at);
    assert.deepEqual([now.pending.kind, now.pending.changed, now.pending.stays], ["effort", ["effort"], null], "Codex takes it inside the turn");
    const r = await step(at);
    assert.equal(r.status, 200, await r.clone().text());
    await tick();
    const words = await reply;
    const moved = "the effort from low to high";
    const line = switchedInTurnLine(moved, true);
    const [first, cut, next, ...more] = asked(since);
    assert.deepEqual([first.model, first.effort], ["gpt-6-astra", "low"]);
    assert.deepEqual(cut, { interrupt: first.start }, "its turn interrupted once its call ended");
    assert.deepEqual([next.start, next.model, next.effort], [first.start, "gpt-6-astra", "high"], "the same thread, at the new level");
    assert.equal(next.text, "");
    assert.ok(besideIn(calls).at(-1)?.includes(line), "the switch instruction is a developer item");
    assert.deepEqual(more, [], "nothing more");
    assert.ok(words.includes(`Echo: ${line}`), "the turn goes on: Codex answers the words it was told");
    assert.ok(!/stopped this turn/.test(words), "no stop of anyone's");
    const evs = await runEvents(runId);
    const marks = evs.filter((e) => e.type === "switched");
    assert.deepEqual(
      marks.map((e) => [e.kind, e.changed, e.model, e.words]),
      [["effort", ["effort"], "gpt-6-astra-high", moved]],
    );
    const lastBefore = Math.max(...evs.filter((e) => e.type === "round-start" && e.n < marks[0].n).map((e) => e.round));
    assert.equal(marks[0].round, lastBefore + 1, "marked at the round Codex's next output opens");
    assert.equal(evs.at(-1).status, "done");
    const rec = await recordOf(runId);
    assert.equal(rec.upstreamModel, "gpt-6-astra-high");
    assert.ok(rec.priorChanges.some((/** @type {string} */ c) => c.startsWith(`acp: ${moved} from Codex's next step on`)), rec.priorChanges.join("\n"));
    assert.ok(!notesOf(rec).some((n) => LATE_HOOK.test(n)), "the step ended with the hook after its call: " + notesOf(rec).join("\n"));
    assert.equal(await switchOf(at), null, "the turn ended: nothing waits");
  });

  // (fails before: yes — the turn was cut as Codex's stream said the call ended, ahead of the hook after it, which
  // landed on the next prompt with Filament's words: they went to a turn Codex had already cut)
  test("Filament's words go with the hook after Codex's call: the switch waits for its next step, whose hook carries none", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra", { model: { effort: "low" } });
    const since = lines(calls).length;
    const { runId, reply, said } = await turn(id, "~steer");
    await working(runId);
    await settings(at, { model: { effort: "high" } });
    assert.equal((await step(at)).status, 200);
    const sent = await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text: "~again The build on main went red.", from: "filament" } });
    assert.equal(sent.status, 200, await sent.clone().text());
    const note = String((await sent.json()).message.id);
    const read = async () => (await runEvents(runId)).some((e) => e.type === "steer-read" && e.ids?.includes(note)) || null;
    const heard = "heard:~again The build on main went red.";
    await tick();
    await until(read, "the note read with the hook after Codex's call");
    await until(() => said().includes(heard) || null, "Codex to answer the note");
    assert.deepEqual(asked(since).filter((c) => c.interrupt), [], "not cut at the step whose hook carried words");
    assert.ok((await switchOf(at))?.pending, "the change still waits");
    await tick();
    await reply;
    const line = switchedInTurnLine("the effort from low to high", true);
    const [first, cut, next, ...more] = asked(since);
    assert.deepEqual([first.effort, cut, next.start, next.effort, more], ["low", { interrupt: first.start }, first.start, "high", []]);
    assert.equal(next.text, "");
    assert.ok(besideIn(calls).at(-1)?.includes(line), "the switch instruction is a developer item");
    assert.ok(said().indexOf(heard) < said().indexOf(`Echo: ${line}`), said());
    assert.ok(!notesOf(await recordOf(runId)).some((n) => LATE_HOOK.test(n)));
  });

  // (fails before: yes — the step was refused; and with the turn's model left as it began, the model that answered read
  // as another model than the chat's, said under the turn, and the window Codex named was kept under the old model's name)
  test("another model: the turn goes on in the same thread on it, which answers as the chat's model, its window kept under its name", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra");
    const since = lines(calls).length;
    const { runId, reply } = await turn(id, "~steer");
    await working(runId);
    await settings(at, { model: { name: "codex/gpt-5.6-terra" } });
    assert.equal((await switchOf(at)).pending.kind, "model");
    assert.equal((await step(at)).status, 200);
    await tick();
    const words = await reply;
    const [first, cut, next] = asked(since);
    assert.deepEqual([first.model, cut, next.start, next.model], ["gpt-6-astra", { interrupt: first.start }, first.start, "gpt-5.6-terra"]);
    const line = switchedInTurnLine("the model from codex/gpt-6-astra to codex/gpt-5.6-terra", true);
    assert.ok(words.includes(`Echo: ${line}`), words);
    const rec = await recordOf(runId);
    assert.deepEqual([rec.upstreamModel, rec.acp.agentModel, rec.acp.otherModel], ["gpt-5.6-terra", "gpt-5.6-terra", undefined], "no other model answered");
    assert.deepEqual((await runEvents(runId)).filter((e) => e.type === "switched").map((e) => [e.kind, e.model]), [["model", "gpt-5.6-terra"]]);
    const windows = await until(() => {
      const file = join(shim.dataDir, "models-cache.json");
      const kept = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).agentWindows?.codex : null;
      return kept && Object.keys(kept).some((k) => k.includes("terra")) ? kept : null;
    }, "the window Codex named, kept");
    assert.deepEqual(Object.entries(windows).filter(([k]) => k.includes("terra")).map(([, v]) => v), [400_000]);
  });

  // (fails before: yes — the step was refused; and a prompt naming no level of its own would go on at the one the turn
  // began on, which Codex reads where the model's id names none)
  test("the effort back to the model's default: the turn goes on naming none, at Codex's own level", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra", { model: { effort: "high" } });
    const since = lines(calls).length;
    const { runId, reply } = await turn(id, "~steer");
    await working(runId);
    await settings(at, { model: { effort: null } });
    const now = await switchOf(at);
    assert.deepEqual([now.pending.kind, now.pending.changed], ["effort", ["effort"]]);
    assert.equal((await step(at)).status, 200);
    await tick();
    const words = await reply;
    const [first, cut, next, ...more] = asked(since);
    assert.deepEqual([first.model, first.effort, cut, next.start, next.model, next.effort, more], ["gpt-6-astra", "high", { interrupt: first.start }, first.start, "gpt-6-astra", null, []]);
    assert.ok(words.includes(`Echo: ${switchedInTurnLine("the effort from high to the model's default", true)}`), words);
  });

  // (fails before: yes — the step was refused; and the note of the model that answered named the model the turn began
  // on as the chat's, not the one it switched to)
  test("Codex moving the switched turn to another model is said against the model switched to", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra");
    const { runId, reply } = await turn(id, "~steer ~nextreroute");
    await working(runId);
    await settings(at, { model: { name: "codex/gpt-5.6-terra" } });
    assert.equal((await step(at)).status, 200);
    await tick();
    await reply;
    const rec = await recordOf(runId);
    assert.deepEqual([rec.acp.agentModel, rec.acp.otherModel?.chosen, rec.acp.otherModel?.answered], ["gpt-6-nano", "gpt-5.6-terra", "gpt-6-nano"]);
  });

  // (fails before: yes — no part of a change was weighed apart: Codex either followed every change of its own kind or none)
  // (fails before: yes — the old turn was interrupted before the new model refused Fast)
  test("Codex speed keeps the turn running when a proposed model has no Fast", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra");
    await settings(at, { model: { codexSpeed: "fast" } });
    const since = lines(calls).length;
    const { runId, reply } = await turn(id, "~steer");
    await working(runId);
    try {
      await settings(at, { model: { name: "codex/gpt-5.6-terra" } });
      assert.equal((await step(at)).status, 200);
      await tick();
      await until(async () => (await switchOf(at))?.pending?.cannot || asked(since).some((c) => c.interrupt), "a switch decision");
      assert.match((await switchOf(at))?.pending?.cannot || "", /Fast/);
    } finally {
      if (!asked(since).some((c) => c.interrupt)) {
        await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text: "then stop", from: "harness" } });
        await tick();
      }
      await reply;
    }
    assert.deepEqual(asked(since).map((c) => c.model), ["gpt-6-astra"]);
  });

  // (fails before: yes — the CLI and /status could not distinguish the last request from the next)
  test("Codex speed status keeps the last request separate from the current setting in chat and CLI", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra", { model: { codexSpeed: "fast" } });
    const first = await turn(id, "hello");
    await first.reply;
    await settings(at, { model: { codexSpeed: "standard" } });
    await shim.stop();
    shim = await start(shim.dataDir);
    const sent = () => lines(calls).filter((m) => m.method === "turn/start").length;
    const beforeStatus = sent();
    assert.ok(beforeStatus > 0);
    const status = await turn(id, "/status");
    await status.reply;
    assert.match(status.said(), /Codex speed.*Standard.*Fast requested.*unconfirmed/i);
    const cli = await runShow({ get: async (/** @type {string} */ path) => (await shim.api("/api" + path)).json() }, { words: ["model.codexSpeed"], flags: { chat: id } });
    assert.match(cli.lines.join("\n"), /Codex speed.*Standard.*Fast requested.*unconfirmed/i);
    assert.deepEqual(cli.json.codexSpeed.last, { choice: "fast", thread: "fast", served: null });
    assert.equal(cli.json.codexSpeed.choice, "standard");
    assert.equal(sent(), beforeStatus, "checking speed after restart spends no turn");
    assert.equal((await (await shim.api(at + "/settings")).json()).codexSpeed, undefined, "ordinary reads need no turn lookup");
  });

  test("Codex speed waits for the next turn and leaves the running turn and its prompt alone", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra-high");
    const since = lines(calls).length;
    const { runId, reply } = await turn(id, "~steer");
    await working(runId);
    try {
      await settings(at, { model: { codexSpeed: "fast" } });
      const now = await switchOf(at);
      assert.deepEqual(now.pending.changed, ["codexSpeed"]);
      assert.equal(now.pending.cache, "keeps");
      assert.match(now.pending.stays, /next turn/);
      assert.equal((await step(at)).status, 409);
    } finally {
      await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text: "then stop", from: "harness" } });
      await tick();
      await reply;
    }
    assert.deepEqual(asked(since).filter((c) => c.interrupt), []);
    for (const codexSpeed of ["fast", "standard", "inherit"]) {
      if (codexSpeed !== "fast") await settings(at, { model: { codexSpeed } });
      const next = await turn(id, "go " + codexSpeed);
      await next.reply;
      const rec = await recordOf(next.runId);
      const receipt = { choice: codexSpeed, thread: "fast", served: null };
      assert.deepEqual(rec.acp.codexSpeed, receipt);
      assert.notEqual(rec.speed, "fast");
      const transcript = await (await shim.api(at + "/transcript")).json();
      assert.deepEqual(transcript.turns.at(-1)?.facts?.codexSpeed, receipt);
    }
    const starts = lines(calls).slice(since).filter((c) => c.method === "turn/start");
    assert.deepEqual(starts.map((c) => c.params.serviceTierForTurn), [undefined, "priority", "default", undefined]);
    assert.equal(new Set(starts.map((c) => c.params.threadId)).size, 1);
    assert.ok(starts.every((c) => c.params.effort === "high"));
  });

  test("fast mode, which Codex does not send at its next step, waits for the next turn: the step is refused and the turn runs on", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra");
    const since = lines(calls).length;
    const { runId, reply } = await turn(id, "~steer");
    await working(runId);
    await settings(at, { model: { fast: true } });
    const why = "Codex takes a change of its model or effort inside the running turn, any other at its next turn";
    const now = await switchOf(at);
    assert.deepEqual([now.pending.changed, now.pending.stays], [["fast"], why]);
    const r = await step(at);
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, `${why}: the change waits for the next turn`);
    await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text: "then stop", from: "harness" } });
    await tick();
    await reply;
    assert.deepEqual(asked(since).filter((c) => c.interrupt), [], "never interrupted");
    assert.deepEqual((await runEvents(runId)).filter((e) => e.type === "switched"), []);
  });

  // (fails before: yes — the step was refused as for any change of Codex's own model)
  test("a name that sets another mode is said it cannot be followed inside the turn, which runs on uninterrupted", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra");
    const since = lines(calls).length;
    const feed = readEvents(await shim.api("/api/events"));
    try {
      await until(() => feed.events.some((e) => e.data?.type === "hello"), "the feed to open");
      const { runId, reply } = await turn(id, "~steer");
      await working(runId);
      await settings(at, { model: { name: "codex/gpt-6-astra@plan" } });
      assert.equal((await step(at)).status, 200);
      await tick();
      const why = "Codex changes its mode at its next turn";
      await until(() => feed.events.some((e) => e.data?.type === "switch" && e.data.chainId === id && e.data.pending?.cannot === why), "the turn to say it cannot");
      await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text: "then stop", from: "harness" } });
      await tick();
      await reply;
      assert.deepEqual(asked(since).filter((c) => c.interrupt), [], "never interrupted");
      assert.deepEqual(asked(since).filter((c) => c.start).length, 1, "one prompt");
    } finally {
      await feed.stop();
    }
  });

  // (fails before: yes — the picker kept the first account's offer across an account/updated notification)
  test("Codex speed drops a stale Fast offer on an account change and refuses without replay", async () => {
    const { at, id } = await newChat("codex/gpt-6-astra");
    const offer = async (refresh = false) => {
      const j = await (await shim.api("/api/models?all=1" + (refresh ? "&refresh=1" : ""))).json();
      return j.families.find((/** @type {any} */ f) => f.id === "codex/gpt-6-astra")?.codexSpeed;
    };
    assert.equal((await offer(true))?.fast, true);
    const change = await turn(id, "~account-change");
    await change.reply;
    assert.equal((await offer())?.fast, false);
    const since = lines(calls).length;
    await settings(at, { model: { codexSpeed: "fast" } });
    const refused = await shim.api(at + "/turns", { method: "POST", body: { content: "must wait", stream: true, runEvents: true } });
    assert.match(await refused.text(), /did not offer Fast/);
    assert.deepEqual(asked(since), []);
    await settings(at, { model: { codexSpeed: "standard" } });
    const next = await turn(id, "go ahead");
    await next.reply;
    assert.equal(asked(since).length, 1);
    assert.equal((await offer())?.supported, true);
    assert.equal((await offer())?.fast, false);
  });
});

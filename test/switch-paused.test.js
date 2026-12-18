// @ts-check
// A turn of Filament's loop that paused on a question, answered after the person switched the chat's model (the owner's
// of 12-05: "i should be able to switch models and efforts in a running turn"): the answer resumes it on the model the
// chat names now, as every turn's start reads it. The conversation it paused with goes on as it was, but for the old
// model's thinking, which another model cannot read and its provider refuses: it leaves, as it does when a switch the
// turn takes at its next step moves it to another model, and so it does on the same model through another provider. A
// level of the same model keeps it. A pause resumed from the archive after a restart keeps the model its replies were
// written on and the provider they came from, and weighs it the same.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** @param {any} cfg @param {string} root @param {string} url */
const configure = (cfg, root, url) => {
  cfg.upstreams = [
    { id: "m", name: "m", type: "anthropic", baseUrl: url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 }, "brain-two": { input: 1, output: 1, contextTokens: 200000 } } },
    { id: "n", name: "n", type: "anthropic", baseUrl: url, apiKey: "s", enabled: true, pricing: { "other-model": { input: 1, output: 1, contextTokens: 200000 } } },
  ];
  cfg.routes = [
    { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
    { match: "other-*", upstream: "n", upstreamModel: "{model}", enabled: true },
  ];
  cfg.memory.autopilot = { enabled: false };
  cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
};
/** The thinking blocks a request carries. @param {any} body */
const thoughts = (body) => (body.messages || []).flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content.filter((/** @type {any} */ b) => b?.type === "thinking") : []));
/** Asks a question with its thinking at the first call of a turn; answers once its result came back. @param {any} call */
const asker = (call) => {
  if (call.kind !== "anthropic") return undefined;
  const b = call.body;
  if (!(b.tools || []).length) return anthropicReply("A title", { model: b.model });
  const last = b.messages.at(-1);
  const answered = Array.isArray(last?.content) && last.content.some((/** @type {any} */ x) => x?.type === "tool_result");
  if (answered) return anthropicReply("DONE", { model: b.model, usage: { input_tokens: 30, output_tokens: 7 } });
  return anthropicReply("", { model: b.model, stop: "tool_use", blocks: [{ type: "thinking", thinking: "weighing the names", signature: "sig-1" }, { type: "tool_use", id: "q1", name: "ask", input: { question: "x or y? I recommend x." } }], usage: { input_tokens: 30, output_tokens: 7 } });
};
/** @param {Awaited<ReturnType<typeof startApp>>} app @param {string} id @param {string} content */
const turnOf = async (app, id, content) => {
  const r = await app.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
  assert.equal(r.status, 200, await r.clone().text());
  await r.text();
  return app.record(String(r.headers.get("x-filament-request-id")));
};
/** @param {Awaited<ReturnType<typeof startApp>>} app @param {string} id @param {any} model */
const setModel = async (app, id, model) => {
  const r = await app.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { model } } });
  assert.equal(r.status, 200, await r.clone().text());
};
const LEFT = "agent: 1 thinking block of brain-model's left out: the turn paused on it and goes on on other-model, which cannot read it";

describe("a paused turn answered after the chat's model was switched", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  before(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "filament-switch-paused-")));
    up = await fakeUpstream(async (call) => asker(call));
    shim = await startApp({ memory: true, configure: (cfg) => configure(cfg, root, up.url) });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    removeTreeSync(root);
  });
  /** @param {any} model */
  const chat = async (model) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { model: { thinking: { budget: 2048 }, ...model } } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };

  // (fails before: yes — the old model's signed thinking went to the new model, whose provider refuses it)
  test("to another model: it goes on there, the call and its answer kept, the old model's thinking left out and said", async () => {
    const id = await chat({});
    assert.equal((await turnOf(shim, id, "pick a name")).agent.status, "paused");
    await setModel(shim, id, { name: "other-model" });
    up.reset();
    const rec = await turnOf(shim, id, "x");
    const rounds = up.received.filter((c) => c.kind === "anthropic" && (c.body.tools || []).length).map((c) => c.body);
    assert.deepEqual(rounds.map((b) => b.model), ["other-model"]);
    assert.deepEqual(thoughts(rounds[0]), [], "no thinking of brain-model's");
    const sent = JSON.stringify(rounds[0].messages);
    assert.ok(sent.includes("\"id\":\"q1\"") && sent.includes("\"tool_use_id\":\"q1\""), "the question's call and its answer, by its id");
    assert.ok((rec.changes || []).includes(LEFT), (rec.changes || []).join("\n"));
  });

  // (fails before: no — a guard: a level of the same model reads its own thinking)
  test("to another level of the same model: its thinking stays", async () => {
    const id = await chat({ effort: "high" });
    assert.equal((await turnOf(shim, id, "pick a name")).agent.status, "paused");
    await setModel(shim, id, { effort: "low" });
    up.reset();
    const rec = await turnOf(shim, id, "x");
    const rounds = up.received.filter((c) => c.kind === "anthropic" && (c.body.tools || []).length).map((c) => c.body);
    assert.deepEqual([rounds.map((b) => b.model), rounds.map((b) => b.output_config?.effort)], [["brain-model"], ["low"]]);
    assert.deepEqual(thoughts(rounds[0]).map((t) => t.signature), ["sig-1"]);
    assert.ok(!(rec.changes || []).some((c) => /thinking block.* left out/.test(c)), (rec.changes || []).join("\n"));
  });

  // (fails before: yes — the same model's name went on through the provider its route names now, its thinking with it)
  test("to the same model through another provider, its route moved while the question waited: its thinking left out", async () => {
    const id = await chat({});
    assert.equal((await turnOf(shim, id, "pick a name")).agent.status, "paused");
    const cfg = (await (await shim.api("/api/state")).json()).config;
    /** @param {string} upstream */
    const routeTo = async (upstream) => {
      const routes = cfg.routes.map((/** @type {any} */ r) => (r.match === "brain-*" ? { ...r, upstream } : r));
      const put = await shim.api("/api/config", { method: "PUT", body: { ...cfg, routes } });
      assert.equal(put.status, 200, await put.clone().text());
    };
    await routeTo("n");
    try {
      up.reset();
      const rec = await turnOf(shim, id, "x");
      const rounds = up.received.filter((c) => c.kind === "anthropic" && (c.body.tools || []).length).map((c) => c.body);
      assert.deepEqual([rounds.map((b) => b.model), thoughts(rounds[0])], [["brain-model"], []]);
      assert.ok((rec.changes || []).includes("agent: 1 thinking block of brain-model's left out: the turn paused on it through m and goes on through n, which cannot read it"), (rec.changes || []).join("\n"));
    } finally {
      await routeTo("m");
    }
  });
});

// (fails before: yes — the archived pause kept no model: its waiting reply's thinking went to the new model)
test("after a restart, from the archived pause, to another model through the same provider: the old model's thinking left out too", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filament-switch-paused-archive-")));
  const up = await fakeUpstream(async (call) => asker(call));
  const first = await startApp({ memory: true, keep: true, configure: (cfg) => configure(cfg, root, up.url) });
  /** @type {Awaited<ReturnType<typeof startApp>> | null} */
  let second = null;
  let firstStopped = false;
  try {
    const made = await first.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { model: { thinking: { budget: 2048 } } } } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    assert.equal((await turnOf(first, id, "pick a name")).agent.status, "paused");
    await setModel(first, id, { name: "brain-two" });
    await first.stop();
    firstStopped = true;
    second = await startApp({ memory: true, dataDir: first.dataDir, configure: (cfg) => configure(cfg, root, up.url) });
    up.reset();
    const rec = await turnOf(second, id, "x");
    assert.ok((rec.changes || []).includes("agent: resumed from the archived pause (this process kept no paused turn of it)"), (rec.changes || []).join("\n"));
    const rounds = up.received.filter((c) => c.kind === "anthropic" && (c.body.tools || []).length).map((c) => c.body);
    assert.deepEqual(rounds.map((b) => b.model), ["brain-two"]);
    assert.deepEqual(thoughts(rounds[0]), []);
    assert.ok((rec.changes || []).includes("agent: 1 thinking block of brain-model's left out: the turn paused on it and goes on on brain-two, which cannot read it"), (rec.changes || []).join("\n"));
  } finally {
    if (!firstStopped) await first.stop();
    await second?.stop();
    await up.close();
    await removeDirs(first.dataDir, root);
  }
});

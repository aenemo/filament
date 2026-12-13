// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";

const words = (/** @type {any} */ s) => (typeof s === "string" ? s : s.map((/** @type {any} */ b) => b.text).join("\n"));

test("the approved Goal reaches the first round, an edited round on another model after restart, and the next window", async () => {
  const root = mkdtempSync(join(tmpdir(), "filament-goal-delivery-"));
  const objective = "Read the parser.\n    " + "Example. ".repeat(250) + "\nKeep the source intact 🧭";
  const edit = "List names only.\n    " + "字".repeat(620) + "\nDo not open any files.";
  const estimate = { sizeClass: "days", achievableSlice: "Review the parser", assumptions: ["Local files"], firstStep: "Read parser.js" };
  /** @type {any[]} */
  const calls = [];
  let sized = "";
  const up = await fakeUpstream(({ kind, body }) => {
    if (kind !== "anthropic") return;
    if (/You size a software goal/.test(JSON.stringify(body.system))) {
      sized = words(body.messages.at(-1).content);
      return anthropicReply(JSON.stringify(estimate), { model: body.model });
    }
    if (body.tools?.length) calls.push(body);
    return anthropicReply("Checked. [goal: done]", { model: body.model });
  });
  const configure = (/** @type {any} */ cfg) => {
    cfg.memory.models.summarizer = "brain-model";
    cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: {
      "brain-model": { contextTokens: 200_000, windows: [8192] }, "brain-other": { contextTokens: 200_000, windows: [1024, 8192] },
    } }];
    cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
    cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
  };
  let shim = await startApp({ memory: true, keep: true, configure });
  try {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model" } });
    assert.equal(created.status, 200);
    const { id } = await created.json();
    const path = "/api/sessions/" + encodeURIComponent(id);
    const send = async (/** @type {string} */ content) => {
      const res = await shim.api(path + "/turns", { method: "POST", body: { content, stream: false } });
      if (!res.ok) assert.fail(await res.text());
      return words((await res.json()).content);
    };
    const peek = async () => {
      const info = await (await shim.api(path)).json();
      return (info.inForce || info.truth.inForce).goal;
    };
    const memory = () => /** @type {any} */ (shim.app).memory;
    const setWindow = async (/** @type {number | null} */ size, model = "") => {
      const res = await shim.api(path + "/settings", { method: "PATCH", body: { patch: { "model.window": size, ...(model ? { "model.name": model } : {}) } } });
      if (!res.ok) assert.fail(await res.text());
    };
    const finished = () => until(() => memory().goalFor(id)?.drive?.halted?.kind === "done", "round done");
    const proposed = await send("/goal " + objective);
    assert.ok(sized.endsWith(objective));
    const first = await peek();
    assert.ok(first.instructions.includes(objective) && first.instructions.includes(estimate.firstStep));
    assert.ok(proposed.includes(first.instructions));
    await setWindow(8192);
    assert.match(await send("/goal accept @" + first.revision), /still proposed.*8192 token window/);
    assert.equal(memory().goalFor(id).status, "proposed");
    assert.equal(calls.length, 0);
    await setWindow(null);
    await send("/goal accept @" + first.revision);
    await finished();
    assert.equal(calls.length, 1);
    assert.ok(words(calls[0].system).includes(first.instructions));
    const changed = await send("/goal slice " + edit);
    const next = await peek();
    assert.ok(changed.includes(next.instructions));
    assert.ok(next.instructions.includes(objective) && next.instructions.includes(edit));
    assert.ok(!next.instructions.includes(estimate.firstStep));
    await shim.stop();
    shim = await startApp({ memory: true, dataDir: shim.dataDir, configure });
    assert.equal((await peek()).instructions, next.instructions);
    await setWindow(1024, "agent/brain-other");
    assert.match(await send("/goal go @" + next.revision), /1024 token window/);
    await setWindow(8192);
    assert.match(await send("/goal go @" + next.revision), /did not resume.*8192 token window/);
    assert.equal(memory().goalFor(id).drive.round, 1);
    assert.equal(calls.length, 1);
    await setWindow(null);
    await send("/goal go @" + next.revision);
    await finished();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].model, "brain-other");
    const latest = words(calls[1].messages.at(-1).content);
    assert.equal(latest.split(next.instructions).length, 2);
    assert.ok(!latest.includes(estimate.firstStep));
    assert.ok(words(calls[1].system).includes(first.instructions), "the earlier pin stays byte-identical");
    memory().archive.addCompaction(id, { fromTurn: 1, toTurn: memory().archive.newestTurnN(id), summaryText: "Checked", kind: "plain", method: "summary", window: "harness" });
    await send("Continue");
    assert.ok(words(calls[2].system).includes(next.instructions));
    assert.ok(!JSON.stringify(calls[2]).includes(estimate.firstStep));
    await send("/goal done");
    await send("What remains?");
    assert.match(words(calls[3].messages.at(-1).content), /no longer stands/);
    assert.deepEqual(calls[3].system, calls[2].system);
  } finally {
    await shim.stop();
    await up.close();
    await removeDirs(shim.dataDir, root);
  }
});

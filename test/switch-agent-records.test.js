// @ts-check
// A coding agent's turn that took another of its models while it ran (the owner's of 12-05: "i should be able to switch
// models and efforts in a running turn") names the one it ended on wherever its model is read after it, as a turn of
// Filament's loop does (test/switch-records.test.js): its row, its facts, its outcome; what it launches from the switch
// on runs on it (acp-turn.js `nameNow`, read by its sub-agent door, an orchestrator's workers among them, as the loop's
// `runsNow`); and the footer's line on a coding agent's turn counted on two models names the switch among the causes.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { factsLine } from "../src/ui/harness/lib/labels.js";
import { FAKE_ACP_AGENT, copyFakeAcp, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

/**
 * A program of an agent's name, as the catalogue knows Claude Code by its program: the fake beside a shim of npm's kind
 * on Windows, whose script Filament runs with its own Node; elsewhere a script. @param {string} root @param {string} name
 */
const programNamed = (root, name) => {
  const dir = join(root, name);
  mkdirSync(dir);
  if (process.platform === "win32") {
    copyFakeAcp(dir);
    writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(dir, `${name}.cmd`);
  }
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${NODE}" "${FAKE_ACP_AGENT}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};

// (fails before: yes — the line said more than one model was the agent's own doing, which a switch the person made is not)
test("the footer: a coding agent's turn counted on two models names the person's switch among the causes", () => {
  const facts = { model: "fake-b", upstream: "cm", models: [{ model: "fake-a", output: 40 }, { model: "fake-b", output: 30 }] };
  const title = factsLine(facts).find((s) => s.id === "models")?.title || "";
  assert.match(title, /More than one: the chat's model was switched while the turn ran, or the agent's own doing, an agent of its own on another model or a retry on another model when the session's declined the request$/);
});

describe("a coding agent's turn that took another model while it ran", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  const gate = () => join(root, "step");
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-switch-agent-records-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    const command = programNamed(root, "claude-agent-acp");
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [
          {
            id: "cm",
            name: "cm",
            type: "acp",
            acp: { command, args: [], modelSelection: "session", env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_CLAUDE_VERSION: "0.114.0", FAKE_ACP_SESSION_CAPS: "resume,close", FAKE_ACP_STEP_GATE: gate() }, cwdDefault: projDir, permissions: "allow-all", hints: false },
          },
        ];
        cfg.routes = [{ match: "cm/*", upstream: "cm", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        // Memory on, which keeps how each model's work went (its outcomes).
        cfg.memory.autopilot = { enabled: true };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });
  const archive = () => /** @type {any} */ (shim.app.memory.archive);

  // (fails before: yes — its row and its outcome named cm/fake-a, the model it began on, and the sub-agent it launched
  // after the switch ran on cm/fake-a too)
  test("its row, facts and outcome name the model it ended on, and a sub-agent it launches after the switch runs on it", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cm/fake-a", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const at = `/api/sessions/${encodeURIComponent(id)}`;
    rmSync(gate(), { force: true });
    const launch = JSON.stringify({ description: "Map it", prompt: "list the files", run_in_background: false });
    const res = await shim.api(`${at}/turns`, { method: "POST", body: { content: `~steps ~keptcall agent ${launch}`, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    const runId = String(res.headers.get("x-filament-request-id"));
    const reply = res.text();
    await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on || null, "the turn under way");
    const patched = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { name: "cm/fake-b" } } } });
    assert.equal(patched.status, 200, await patched.clone().text());
    const pending = (await (await shim.api(`${at}/switch`)).json()).switch?.pending;
    assert.deepEqual([pending?.kind, pending?.stays], ["model", null]);
    const stepped = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: pending.id } });
    assert.equal(stepped.status, 200, await stepped.clone().text());
    writeFileSync(gate(), "");
    const words = await reply;
    assert.match(words, /kept:step 1 heard:.* mcp:/s);
    const evs = (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
    assert.deepEqual(evs.filter((/** @type {any} */ e) => e.type === "switched").map((/** @type {any} */ e) => e.model), ["fake-b"]);
    assert.deepEqual(evs.filter((/** @type {any} */ e) => e.type === "subagent-start").map((/** @type {any} */ e) => e.model), ["cm/fake-b"], "launched after the switch: on the model the turn runs on now");
    const row = await until(() => archive().turnBodies(id).find((/** @type {any} */ t) => t.finished) || null, "the turn's row, finished");
    assert.deepEqual([row.model, row.meta?.facts?.model], ["cm/fake-b", "fake-b"]);
    // The turn's own, not the outcome of the sub-agent it launched, which is kept on the same turn.
    const outcome = await until(() => archive().outcomes.list({ since: 0 }).find((/** @type {any} */ o) => o.turn_id === row.turnId && o.kind === "turn") || null, "the turn's outcome");
    assert.equal(outcome.model, "cm/fake-b");
  });

  // (fails before: yes — the team's calls launched each worker on the model the lead's turn began on; an orchestrator,
  // which took a lead's place, names no worker model here, so its worker takes its backing model as it is now)
  test("run as an orchestrator: a worker it launches after the switch runs on the model the turn runs on now", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "cm/fake-a", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const at = `/api/sessions/${encodeURIComponent(id)}`;
    const led = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { meta: "orchestrator" } } } });
    assert.equal(led.status, 200, await led.clone().text());
    rmSync(gate(), { force: true });
    const order = JSON.stringify({ subagent_type: "builder", description: "Read a", prompt: "list the folder", run_in_background: false });
    const res = await shim.api(`${at}/turns`, { method: "POST", body: { content: `~steps ~keptcall agent ${order}`, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    const runId = String(res.headers.get("x-filament-request-id"));
    const reply = res.text();
    await until(async () => (await (await shim.api(`${at}/switch`)).json()).switch?.on || null, "the turn under way");
    const patched = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { name: "cm/fake-b" } } } });
    assert.equal(patched.status, 200, await patched.clone().text());
    const pending = (await (await shim.api(`${at}/switch`)).json()).switch?.pending;
    const stepped = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: pending?.id } });
    assert.equal(stepped.status, 200, await stepped.clone().text());
    writeFileSync(gate(), "");
    assert.match(await reply, /kept:step 1 heard:.* mcp:/s);
    const evs = (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
    const workers = evs.filter((/** @type {any} */ e) => e.type === "subagent-start");
    assert.deepEqual(workers.map((/** @type {any} */ e) => e.model), ["cm/fake-b"]);
  });
});

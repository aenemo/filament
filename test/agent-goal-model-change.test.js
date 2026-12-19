// A goal's round on a coding agent whose model changed on its session (the owner's of 12-19: a turn nobody attends after
// the change takes the handoff order, as a person's message does): past the instant line room is made first, and the
// round goes on a fresh session on the new model; a Stop on that room holds the goal.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, startApp } from "./helpers/app.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";
import { newGoal } from "../src/services/memory/goal.js";
import { removeDirs, until } from "./helpers/wait.js";

describe("a goal's round after a coding agent's model changed", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-agent-goal-model-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        const env = { FAKE_ACP_CALLS: join(root, "calls.jsonl"), FAKE_ACP_LOG: join(root, "prompts.jsonl"), FAKE_ACP_SESSION_CAPS: "resume,close" };
        // An agent whose summary waits for the gate's file, its prompts apart.
        const gated = { ...env, FAKE_ACP_LOG: join(root, "sg-prompts.jsonl"), FAKE_ACP_SUMMARY_GATE: join(root, "summary-gate") };
        cfg.upstreams = [
          { id: "ag", name: "ag", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "sg", name: "sg", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env: gated, cwdDefault: projDir, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = [
          { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
          { match: "sg/*", upstream: "sg", upstreamModel: "{1}", enabled: true },
        ];
        cfg.memory.autopilot = { enabled: false };
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    writeFileSync(join(root, "summary-gate"), "");
    await shim?.stop();
    await removeDirs(root);
  });
  /** @param {string} id @param {string} content */
  const send = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, content } });
    assert.equal(r.status, 200, `${content}: ${await r.clone().text()}`);
  };
  /** The prompts `agent` heard, each with its session and model. @param {string} agent @returns {{ sessionId: string, model: string | null, text: string }[]} */
  const prompts = (agent) => readFileSync(join(root, agent === "sg" ? "sg-prompts.jsonl" : "prompts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  /** @param {string} id */
  const goal = (id) => /** @type {any} */ (shim.app).memory.goalFor(id);
  /**
   * A chat of `agent`'s on fake-a whose turns weigh past a 500-token instant line, its agent holding 40,000 tokens, its
   * model then changed to fake-b, and a goal proposed for it: the chat, and the session its turns ran in.
   * @param {string} agent
   */
  const grown = async (agent) => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: `${agent}/fake-a`, preset: "plain", settings: { context: { compaction: { instantTokens: 500 } } } } });
    assert.equal(created.status, 200, await created.clone().text());
    const id = String((await created.json()).id);
    await send(id, `one ~holds 5000 ${"words ".repeat(800)}`);
    await send(id, "two ~holds 40000");
    const session = prompts(agent).at(-1)?.sessionId;
    const moved = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { model: { name: `${agent}/fake-b` } } } });
    assert.equal(moved.status, 200, await moved.clone().text());
    const slice = "the lexer ships";
    /** @type {any} */ (shim.app).memory.setGoal(id, { ...newGoal(slice, { now: Date.now() }), slice, estimate: { sizeClass: "days", achievableSlice: slice, assumptions: [], firstStep: "read it", at: Date.now(), model: "m", requestId: null } });
    return { id, session };
  };

  // (fails before: yes — the round went on in the session, which wrote all it held to the new model's cache; and the room
  // made for it held the round back as the person's)
  test("room is made first, and the round goes on a fresh session on the new model", async () => {
    const { id, session } = await grown("ag");
    await send(id, "/goal accept");
    await until(() => prompts("ag").some((p) => p.sessionId !== session && p.model === "fake-b") || null, "the round on the new model");
    assert.ok(prompts("ag").some((p) => p.sessionId === session && p.model === "fake-a" && String(p.text).startsWith("[Filament: this conversation has reached its compaction line.")), "the summary written on the old model, from its cache");
    // The chat's Stop holds the goal: no round after.
    assert.equal((await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} })).status, 200);
  });

  // (fails before: yes — as above: no room was made, so none could be stopped)
  test("its room stopped: the round does not go, and the goal holds", async () => {
    const { id, session } = await grown("sg");
    await send(id, "/goal accept");
    await until(() => prompts("sg").some((p) => p.sessionId === session && String(p.text).startsWith("[Filament: this conversation has reached its compaction line.")), "the summary being written");
    const stop = await shim.api(`/api/sessions/${encodeURIComponent(id)}/compact/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    writeFileSync(join(root, "summary-gate"), "");
    const halted = await until(() => goal(id)?.drive?.halted || null, "the goal held", { timeoutMs: 20_000 });
    assert.equal(halted.kind, "stopped", JSON.stringify(halted));
    assert.ok(!prompts("sg").some((p) => p.model === "fake-b"), "the round did not go");
  });
});

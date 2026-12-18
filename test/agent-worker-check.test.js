// @ts-check
// Universal worker check + 2x auto-bounce on the generic agent tool (native loop and coding agents),
// live watchParts status lines on timed-out wait, and widened watch.js factual report flags.
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSubagentRegistry } from "../src/app/agent/subagents.js";
import { createLaunchTurn } from "../src/app/agent-launch.js";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { AGENT_TOOL, coderAgentToolFor, toolSetFor } from "../src/app/agent/tools.js";
import { waitsOn } from "../src/app/agent/watch-lines.js";
import { deferred } from "./helpers/registry.js";
import { until } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** @type {string[]} */
const made = [];
after(() => {
  for (const d of made)
    try {
      removeTreeSync(d);
    } catch {}
});

/** @param {string} cwd @param {string[]} args */
const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
  }).trim();

const PARSE = "exports.parse = (s) => s.split(',');\n";
const FIXED = "exports.parse = (s) => (s ? s.split(',') : []);\n";

const repo = () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-agent-check-"));
  made.push(dir);
  git(dir, "init", "-q");
  git(dir, "config", "core.autocrlf", "false");
  writeFileSync(join(dir, "parse.js"), PARSE);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  return dir;
};

const plainFolder = () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-agent-check-plain-"));
  made.push(dir);
  writeFileSync(join(dir, "parse.js"), PARSE);
  return dir;
};

/**
 * @typedef {(o: { host: any, body: any, relay: (e: any) => void }) => Promise<{ status: string, report: string, stoppedBy?: string }> | { status: string, report: string, stoppedBy?: string }} Run
 * @typedef {(command: string, root: string, signal: AbortSignal) => Promise<{ exit: number | null, output: string, stopped: boolean }> | { exit: number | null, output: string, stopped: boolean }} Check
 */

/** @param {string} dir @param {{ permissions?: string, rules?: any[], cards?: Record<string, any> }} [o] */
const harness = (dir, { permissions = "edit", rules = [], cards = {} } = {}) => {
  /** @type {{ body: any, host: any }[]} */
  const posts = [];
  /** @type {{ command: string, root: string, files: string[] }[]} */
  const checked = [];
  /** @type {Run[]} */
  const runs = [];
  /** @type {Check[]} */
  const checks = [];
  /** @type {any[]} */
  const steers = [];
  const clock = { at: 1_000_000 };
  const doc = { subagents: { pool: [{ model: "", seats: 8 }], ask: Object.keys(cards) }, loop: { permissions, rules } };
  /** @type {ReturnType<typeof createSubagentRegistry>} */
  const registry = createSubagentRegistry({
    config: () => ({ agentLoop: {} }),
    log: () => {},
    events: { publish: () => {} },
    runs: /** @type {any} */ ({
      steer: (/** @type {string} */ runId, /** @type {any} */ m) => {
        steers.push({ runId, ...m });
        return { ok: true };
      },
    }),
    now: () => clock.at,
    runCheck: async (command, { root, signal }) => {
      checked.push({ command, root, files: readdirSync(root).filter((f) => f !== ".git").sort() });
      const next = checks.shift();
      return next ? next(command, root, signal) : { exit: 0, output: "PASS all\n", stopped: false };
    },
    context: {
      settings: () => structuredClone(doc),
      session: () => ({ cwd: dir, model: "m-session", projectId: null, client: "harness" }),
      card: (tag) => cards[tag] || null,
      view: async () => null,
      brief: async () => null,
      modelProblem: () => null,
      mark: () => null,
      folderProblem: () => null,
    },
    call: async ({ body, headers = {} }) => {
      const id = String(headers["x-filament-subagent"]);
      const host = registry.hostOf(id);
      posts.push({ body, host });
      const runId = `run-${posts.length}`;
      registry.attach(id, runId);
      const script = runs.shift() || /** @type {Run} */ (() => ({ status: "done", report: "Done." }));
      const end = await script({ host, body, relay: (e) => registry.relay(id, e) });
      registry.finish(id, {
        status: end.status,
        error: null,
        report: end.report,
        stoppedBy: end.stoppedBy ?? null,
        convo: [...body.messages, { role: "assistant", content: [{ type: "text", text: end.report }] }],
        rounds: 1,
        toolCalls: 1,
        tokensIn: 1,
        tokensOut: 1,
        spentUsd: 0.01,
        roundIds: [runId],
      });
      return { ok: true, status: 200, json: { content: [{ type: "text", text: end.report }] }, id: runId, upstream: "m", retryAfter: null, shouldRetry: null };
    },
  });
  const door = registry.openTurn({ chainId: "c1", runId: "turn-1", cwd: dir, mode: null, model: "m-session", thinking: null, fork: null, emit: () => {}, round: () => 1 });
  /** @param {any} input @param {{ coder?: boolean }} [o] */
  const call = (input, { coder = false } = {}) =>
    door.subagents.run({ id: "toolu_1", input, emit: () => {}, signal: new AbortController().signal, stopSignal: new AbortController().signal, coder });
  return { registry, door, call, posts, checked, runs, checks, steers, clock, doc };
};

/** @param {any} post */
const textsIn = (post) =>
  (post.body.messages || []).flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content.map((/** @type {any} */ b) => String(b?.text || "")) : [String(m.content || "")])).join("\n\n");

describe("generic agent tool: check + 2x auto-bounce", () => {
  test("both loop and coder agent schemas expose check and reason with no em dashes", () => {
    for (const tool of [AGENT_TOOL, coderAgentToolFor({ asks: [] })]) {
      const p = /** @type {any} */ (tool.input_schema.properties);
      assert.equal(p.check.type, "array");
      assert.deepEqual([p.check.minItems, p.check.maxItems], [1, 5]);
      assert.equal(p.reason.type, "string");
      assert.doesNotMatch(p.check.description, /—|--/);
      assert.doesNotMatch(p.reason.description, /—|--/);
    }
  });

  test("validates check on shape, card permissions, rules, follow-ups, stop, machine, and read-only sessions", async () => {
    const dir = repo();
    const copyCard = { tag: "runner", name: "Runner", goodFor: "Runs in a copy", thinks: "Run it.", may: "copy", toolsOff: [], models: [], efforts: {}, sees: { view: "none", running: false, changes: null }, mayRun: [] };
    const h = harness(dir, { cards: { runner: copyCard }, rules: [{ tool: "bash", pattern: "rm *", verdict: "deny" }] });
    await assert.rejects(h.call({ description: "x", prompt: "y", check: [] }), /check must be one to five commands/);
    await assert.rejects(h.call({ description: "x", prompt: "y", check: ["a", "b", "c", "d", "e", "f"] }), /check must be one to five commands/);
    await assert.rejects(h.call({ description: "x", prompt: "y", subagent_type: "reviewer", check: ["npm test"] }), /reviewer changes nothing/);
    await assert.rejects(h.call({ description: "x", prompt: "y", subagent_type: "runner", check: ["npm test"] }), /nothing it changes is kept/);
    await assert.rejects(h.call({ description: "x", prompt: "y", check: ["npm install"] }), /installs packages/);
    await assert.rejects(h.call({ description: "x", prompt: "y", check: ["npm test; true"] }), /joins its parts with ;/);
    await assert.rejects(h.call({ description: "x", prompt: "y", check: ["rm foo"] }), /refused by this session's rule/);
    await assert.rejects(h.call({ description: "x", prompt: "y", machine: "mac", check: ["npm test"] }), /check runs in a local worktree/);
    await assert.rejects(h.call({ description: "x", prompt: "y", reason: "because" }), /reason goes with apply_changes/);
    await assert.rejects(h.call({ description: "x", agent_id: "sa_1", apply_changes: true, check: ["npm test"] }), /check goes with a launch/);
    h.door.close();

    const ro = harness(dir, { permissions: "read-only" });
    await assert.rejects(ro.call({ description: "x", prompt: "y", check: ["npm test"] }), /this session is read-only/);
    ro.door.close();
  });

  test("runs check in worktree, grants it in prompt using 'the agent', bounces failures up to twice, and enforces reason on failed apply", async () => {
    const dir = repo();
    const h = harness(dir);
    h.runs.push(
      ({ host }) => {
        writeFileSync(join(host.workdir, "parse.js"), FIXED);
        return { status: "done", report: "First try." };
      },
      () => ({ status: "done", report: "Second try." }),
      () => ({ status: "done", report: "Third try." }),
    );
    h.checks.push(
      () => ({ exit: 1, output: "FAIL 1\n", stopped: false }),
      () => ({ exit: 1, output: "FAIL 2\n", stopped: false }),
      () => ({ exit: 1, output: "FAIL 3\n", stopped: false }),
    );

    const launched = await h.call({ description: "Fix parser", prompt: "Fix empty input", check: ["npm test"], run_in_background: true });
    assert.equal(launched.ok, true);
    assert.match(launched.text, /It may run without asking, in its worktree: `npm test`; Filament runs its check — `npm test` — once it reports\./);
    const id = /** @type {RegExpMatchArray} */ (launched.text.match(/sa_[0-9a-f]{8}/))[0];
    await h.registry.settled(id);

    assert.equal(h.posts.length, 3, "initial run + 2 auto-bounces");
    assert.match(textsIn(h.posts[0]), /the agent that launched you lets you run these commands in your worktree without waiting for anyone's answer/);
    assert.match(textsIn(h.posts[1]), /before the agent heard of it\. It failed:[\s\S]*FAIL 1[\s\S]*The agent hears your report once the check passes, or after Filament has sent it back to you twice — this is the first time\./);
    assert.match(textsIn(h.posts[2]), /FAIL 2[\s\S]*this is the second time\./);

    const [report] = h.door.inbox.take();
    assert.match(report.text, /Filament ran its check after it reported: `npm test` failed \(exit 1, 1 s\), the third run — it went back to the worker twice, with the output each time\. The end of its output:\nFAIL 3\n\nApply it only with a reason \(agent with apply_changes and reason\), or follow up on it\./);

    // Follow-up refuses check override.
    await assert.rejects(h.call({ description: "x", agent_id: id, prompt: "retry", check: ["npm test"] }), /follow-up keeps the check/);

    // Apply without reason is refused; apply with reason succeeds.
    const noReason = await h.call({ description: "apply", agent_id: id, apply_changes: true });
    assert.equal(noReason.ok, false);
    assert.match(noReason.text, /Nothing applied: Filament's check of sub-agent sa_[0-9a-f]{8}'s change failed \(`npm test`, exit 1\)\. Apply it anyway with reason/);
    const withReason = await h.call({ description: "apply", agent_id: id, apply_changes: true, reason: "known flaky test" });
    assert.equal(withReason.ok, true, withReason.text);
    assert.match(withReason.note, /over its failed check \(`npm test`, exit 1\), for this reason: known flaky test/);
    h.door.close();
  });

  test("foreground (coder default) launch with check bounces once and returns green verdict in tool result", async () => {
    const dir = repo();
    const h = harness(dir);
    h.runs.push(
      ({ host }) => {
        writeFileSync(join(host.workdir, "parse.js"), FIXED);
        return { status: "done", report: "First try." };
      },
      () => ({ status: "done", report: "Fixed after bounce." }),
    );
    h.checks.push(
      () => ({ exit: 1, output: "ERR once\n", stopped: false }),
      () => ({ exit: 0, output: "PASS all\n", stopped: false }),
    );

    const res = await h.call({ description: "Fix parser", prompt: "Fix empty input", check: ["npm test"] }, { coder: true });
    assert.equal(res.ok, true);
    assert.equal(h.posts.length, 2, "initial run + 1 bounce before green");
    assert.match(res.text, /Fixed after bounce\.\n\nFilament ran its check after it reported: `npm test` passed \(exit 0, 1 s\), after going back to the worker once with a failing run's output\. The end of its output:\nPASS all/);

    const id = /** @type {RegExpMatchArray} */ (res.text.match(/sa_[0-9a-f]{8}/))[0];
    // Passing check refuses unnecessary reason, accepts plain apply.
    const extraReason = await h.call({ description: "apply", agent_id: id, apply_changes: true, reason: "not needed" });
    assert.equal(extraReason.ok, false);
    assert.match(extraReason.text, /no check of sub-agent sa_[0-9a-f]{8}'s change failed/);
    const applied = await h.call({ description: "apply", agent_id: id, apply_changes: true });
    assert.equal(applied.ok, true, applied.text);
    h.door.close();
  });

  test("non-git folder reports check could not run without throwing", async () => {
    const dir = plainFolder();
    const h = harness(dir);
    const launched = await h.call({ description: "Fix parser", prompt: "Fix empty input", check: ["npm test"], run_in_background: true });
    assert.equal(launched.ok, true);
    assert.match(launched.text, /Its check does nothing here: it works in your folder, not a worktree of its own/);
    const id = /** @type {RegExpMatchArray} */ (launched.text.match(/sa_[0-9a-f]{8}/))[0];
    await h.registry.settled(id);
    const [report] = h.door.inbox.take();
    assert.match(report.text, /Filament did not run its check: the worker shared your folder/);
    h.door.close();
  });
});

describe("widened watch.js factual flags on generic workers", () => {
  test("editing worker claiming tests pass without running a command after edit gets Filament saw flag; read-only reviewer does not", async () => {
    const dir = repo();
    const h = harness(dir);
    h.runs.push(
      ({ host, relay }) => {
        writeFileSync(join(host.workdir, "parse.js"), FIXED);
        relay({ type: "tool-start", id: "w1", name: "edit", args: join(host.workdir, "parse.js") });
        relay({ type: "tool-end", id: "w1", name: "edit", ok: true });
        return { status: "done", report: "Fixed it; tests pass." };
      },
      () => ({ status: "done", report: "I verified that parse.js handles commas." }),
    );

    const builderRes = await h.call({ description: "Fix parser", prompt: "Fix empty input" }, { coder: true });
    assert.match(builderRes.text, /Filament saw: it says "tests pass", and no command ran to its end after its last change \(parse\.js\)\./);

    const reviewerRes = await h.call({ description: "Review parser", prompt: "Check parse.js", subagent_type: "reviewer" }, { coder: true });
    assert.doesNotMatch(reviewerRes.text, /Filament saw/, "read-only reviewer saying 'verified' is not flagged");
    h.door.close();
  });

  test("worker failing the same command 3 times in a row with no edit gets factual report flag and NO mid-run ask_lead steer", async () => {
    const dir = repo();
    const h = harness(dir);
    h.runs.push(({ relay }) => {
      for (const i of [1, 2, 3]) {
        relay({ type: "tool-start", id: `b${i}`, name: "bash", args: "npm test" });
        relay({ type: "tool-end", id: `b${i}`, name: "bash", ok: false, exitCode: 1 });
      }
      return { status: "done", report: "Could not get it green." };
    });

    const res = await h.call({ description: "Run tests", prompt: "Fix it" }, { coder: true });
    assert.match(res.text, /Filament saw: it ran `npm test` 3 times in a row failing with no edit in between\./);
    assert.deepEqual(h.steers, [], "non-team worker never receives mid-run ask_lead steer");
    h.door.close();
  });

  test("read-only reviewer reproducing a failing command 3x gets no failing-streak false positive", async () => {
    const dir = repo();
    const h = harness(dir);
    h.runs.push(async ({ relay }) => {
      for (let i = 1; i <= 3; i++) {
        relay({ type: "tool-start", id: `c${i}`, name: "bash", args: "npm test" });
        relay({ type: "tool-end", id: `c${i}`, exitCode: 1 });
      }
      return { status: "done", report: "Reproduced the failure 3 times." };
    });
    const res = await h.call({ description: "Repro bug", prompt: "Reproduce", subagent_type: "reviewer" }, { coder: true });
    assert.doesNotMatch(res.text, /Filament saw:/);
    h.door.close();
  });

  test("apply_changes with reason for an unknown agent_id says no such sub-agent", async () => {
    const dir = repo();
    const h = harness(dir);
    const res = await h.call({ agent_id: "sa_deadbeef", apply_changes: true, reason: "testing" });
    assert.equal(res.ok, false);
    assert.match(res.text, /no work of sub-agent sa_deadbeef waits/i);
    assert.doesNotMatch(res.text, /no check of sub-agent/);
    h.door.close();
  });

  test("foreground bounce preserves withinMs detach patience and delivers report without re-hooking parent abort", async () => {
    const dir = repo();
    const h = harness(dir);
    const bounceGate = deferred();
    h.runs.push(
      ({ host }) => {
        writeFileSync(join(host.workdir, "parse.js"), FIXED);
        return { status: "done", report: "First try." };
      },
      async () => {
        await bounceGate.promise;
        return { status: "done", report: "Fixed after bounce." };
      },
    );
    h.checks.push(
      () => ({ exit: 1, output: "FAIL 1\n", stopped: false }),
      () => ({ exit: 0, output: "PASS\n", stopped: false }),
    );
    const abortCtrl = new AbortController();
    const res = await h.door.subagents.run({
      id: "t-fg-bounce",
      input: { description: "Fix parser", prompt: "Fix", check: ["npm test"] },
      signal: abortCtrl.signal,
      stopSignal: abortCtrl.signal,
      emit: () => {},
      coder: true,
      withinMs: 60,
    });
    assert.equal(res.ok, true);
    assert.match(res.text, /still working/i, "withinMs detaches cleanly even during bounce");
    // Aborting parent turn after detach must not abort the detached bounce run.
    abortCtrl.abort();
    bounceGate.resolve();
    const id = /** @type {RegExpMatchArray} */ (res.text.match(/sa_[0-9a-f]{8}/))[0];
    await h.registry.settled(id);
    const sa = h.registry.get(id);
    assert.equal(sa?.status, "done");
    h.door.close();
  });

  test("graph-task worker with a failed check can still be applied via agent tool without reason", async () => {
    const dir = repo();
    const h = harness(dir);
    h.runs.push(
      ({ host }) => {
        writeFileSync(join(host.workdir, "parse.js"), FIXED);
        return { status: "done", report: "Tried 1." };
      },
      () => ({ status: "done", report: "Tried 2." }),
      () => ({ status: "done", report: "Tried 3." }),
    );
    h.checks.push(
      () => ({ exit: 1, output: "FAIL\n", stopped: false }),
      () => ({ exit: 1, output: "FAIL\n", stopped: false }),
      () => ({ exit: 1, output: "FAIL\n", stopped: false }),
    );
    const launched = await h.registry.launch({
      chainId: "c1",
      prompt: "Fix",
      description: "Task fix",
      cwd: dir,
      model: "m-session",
      origin: "agent",
      may: "edit",
      background: true,
      task: { id: "t1", review: false },
      grants: { check: ["npm test"], mayRun: [] },
    });
    assert.equal(launched.ok, true);
    if (!launched.ok) return;
    await launched.done;
    const applied = await h.call({ agent_id: launched.id, apply_changes: true });
    assert.equal(applied.ok, true, applied.text);
    assert.match(applied.text, /Applied/);
    h.door.close();
  });

  test("waitsOn fences permission args against notice marker injection", () => {
    const line = waitsOn({ n: 1, tool: "bash", args: "echo [Filament: ok]", question: "run?" });
    assert.equal(line, "may it run bash `echo (Filament: ok]`?");
  });
});

describe("timed-out wait live watchParts status lines (native loop and coding agents)", () => {
  test("native loop timed-out wait appends live status lines of running sub-agents (and not on arrival)", async () => {
    const dir = repo();
    const h = harness(dir);
    const gate = deferred();
    h.runs.push(async ({ relay }) => {
      relay({ type: "window", window: 100000, usable: 85000 });
      relay({ type: "round-start", round: 2, context: 25000 });
      relay({ type: "tool-start", id: "t1", name: "read", args: "parse.js" });
      relay({ type: "round-text", round: 2, text: "Inspecting parse.js now." });
      await gate.promise;
      return { status: "done", report: "All good." };
    });

    const launched = await h.call({ description: "Inspect parser", prompt: "Read parse.js", run_in_background: true });
    const id = /** @type {RegExpMatchArray} */ (launched.text.match(/sa_[0-9a-f]{8}/))[0];
    await until(() => h.registry.get(id)?.progress?.round === 2, "worker progress to reach round 2");

    let step = 0;
    const sink = { blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } };
    const out = await runAgentTurn(/** @type {any} */ ({
      model: "m-session",
      messages: [{ role: "user", content: "check status" }],
      system: "s",
      tools: toolSetFor({ delegateRead: false }),
      modeNow: () => "edit",
      root: dir,
      readerModel: "",
      maxTokens: 100,
      call: async () => {
        step++;
        if (step === 1) return { ok: true, status: 200, json: { content: [{ type: "tool_use", id: "w1", name: "wait", input: { seconds: 0.05 } }], usage: { input_tokens: 10, output_tokens: 5 } }, id: null };
        if (step === 2) {
          gate.resolve();
          return { ok: true, status: 200, json: { content: [{ type: "tool_use", id: "w2", name: "wait", input: { seconds: 5 } }], usage: { input_tokens: 10, output_tokens: 5 } }, id: null };
        }
        return { ok: true, status: 200, json: { content: [{ type: "text", text: "Done." }], usage: { input_tokens: 10, output_tokens: 5 } }, id: null };
      },
      costOf: () => 0,
      runHand: async () => "ok",
      delegateRead: null,
      mailbox: { read: () => [] },
      permissions: null,
      tree: null,
      onEvent: () => {},
      previewChars: 0,
      sink,
      signal: null,
      resume: null,
      subagents: h.door.subagents,
      inbox: h.door.inbox,
    }));
    assert.equal(out.status, "done");
    const firstWait = String(out.work[1].content[0].content);
    assert.match(firstWait, new RegExp(`Waited \\d+ s and nothing arrived; the sub-agents are still running\\. Call wait again, or carry on with other work — a report reaches you the moment it lands\\.\\n\\nSub-agents still running \\(1\\):\\n- builder ${id} \\("Inspect parser"\\): round 2 · last tool read \`parse\\.js\` · context ≈25,000 of 100,000 tokens \\(25%\\) · newest words: "Inspecting parse\\.js now\\."$`));
    const secondWait = String(out.work[3].content[0].content);
    assert.doesNotMatch(secondWait, /Sub-agents still running/, "arrival wait does not append timed-out status block");
    h.door.close();
  });

  test("coding agent timed-out wait appends identical live watchParts status lines", async () => {
    const dir = repo();
    const h = harness(dir);
    const gate = deferred();
    h.runs.push(async ({ relay }) => {
      relay({ type: "round-start", round: 3 });
      relay({ type: "tool-start", id: "t1", name: "bash", args: "npm test" });
      await gate.promise;
      return { status: "done", report: "Done." };
    });

    const turn = createLaunchTurn({
      registry: h.registry,
      door: h.door,
      chainId: "c1",
      emit: () => {},
      note: () => {},
      mailbox: () => null,
      signal: new AbortController().signal,
      stopSignal: new AbortController().signal,
    });
    const launched = await turn.call("agent", { description: "Run suite", prompt: "Run npm test", run_in_background: true });
    const id = /** @type {RegExpMatchArray} */ (launched.text.match(/sa_[0-9a-f]{8}/))[0];
    await until(() => h.registry.get(id)?.progress?.round === 3, "worker progress to reach round 3");

    const waited = await turn.call("wait", { seconds: 1 }, { patienceMs: 60_000 });
    assert.match(waited.text, new RegExp(`Waited \\d+ s and nothing arrived; Filament's sub-agents are still running\\. Call wait again, or carry on with other work\\.\\n\\nSub-agents still running \\(1\\):\\n- builder ${id} \\("Run suite"\\): round 3 · model call \\d+ s · nothing streamed yet · last tool bash \`npm test\`$`));
    gate.resolve();
    await h.registry.settled(id);
    turn.close();
  });
});

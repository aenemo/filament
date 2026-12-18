// @ts-check
// Phase 0 of the owner's 11-09 plan for big repos, for a coding agent (t-coder-batch): the calls of Filament's agent
// tool it asks together share one snapshot of the folder, as a round's agent calls do in the loop
// (subagent-batch-snapshot.test.js). Together is what the agent's own word says: Claude's raw messages name each call's
// model message and list its calls in order, so the calls of one message one after another, with no call of another
// tool between, are one batch (agent-run.js `batchOf`). No other agent names the model message of a call — an ACP
// update names none, a Codex item neither —, so their launches take a snapshot each, as before. The launch turn
// (agent-launch.js) numbers each batch for the registry's door and ends it once its run says none of it is still to
// come, or once a call of it changed the folder.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentRun } from "../src/app/agent-run.js";
import { createLaunchTurn } from "../src/app/agent-launch.js";
import { PROMPT } from "../src/app/agent/prompt.js";
import { FAKE_ACP_AGENT, anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

/** A raw `assistant` message of the main thread, as Claude's adapter relays one: blocks of model message `msg`. @param {string} msg @param {any[]} content @param {string | null} [parent] */
const said = (msg, content, parent = null) => ({ type: "raw", message: { type: "assistant", parent_tool_use_id: parent, message: { id: msg, role: "assistant", content } } });
/** A call of a tool, as a block of its message. @param {string} id @param {string} name */
const use = (id, name) => ({ type: "tool_use", id, name, input: {} });
const AGENT = "mcp__filament__agent";
/** The raw `user` message that carries a call's result. @param {string} id */
const result = (id) => ({ type: "raw", message: { type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "done" }] } } });
/** A run of an agent that sends its raw messages (Claude), or not. @param {boolean} rawMessages */
const runOf = (rawMessages) => createAgentRun({ publish: () => {}, sink: { breakBlock: () => 0 }, rawMessages, callsUnnamed: !rawMessages });
/** Whether a promise has settled, once what is queued has run. @param {Promise<unknown>} p */
const settled = async (p) => {
  let done = false;
  void p.then(() => (done = true));
  await new Promise((r) => setImmediate(r));
  return done;
};

// ---- agent-run.js: which calls are asked together, and when none of them is still to come -----------------------------

describe("the calls of Filament's agent tool a coding agent asked together (agent-run.js batchOf)", () => {
  // (fails before: yes — the run knew no batch: batchOf did not exist, and every launch of a coding agent took its own
  // snapshot)
  test("Claude's calls of one message one after another are one batch; a call of another tool between, or another message, begins the next", async () => {
    const run = runOf(true);
    run.take(said("msg_1", [{ type: "text", text: "Two builders." }, use("a", AGENT)]));
    run.take(said("msg_1", [use("b", AGENT)]));
    run.take(said("msg_1", [use("x", "Bash")]));
    run.take(said("msg_1", [use("c", AGENT)]));
    run.take(said("msg_2", [use("d", AGENT)]));
    const [a, b, c, d] = await Promise.all(["a", "b", "c", "d"].map((id) => run.batchOf(id)));
    assert.ok(a && c && d, "each has a batch");
    assert.equal(b, a, "one message's calls one after another");
    assert.notEqual(c, a, "past a call of another tool");
    assert.notEqual(d, c, "another message");
    assert.equal(await run.batchOf("x"), null, "a call of another tool is none's");
    // A batch is over once none can join it and each of its calls has its result.
    assert.equal(await settled(a.over), false);
    run.take(result("a"));
    assert.equal(await settled(a.over), false, "b has no result yet");
    run.take(result("b"));
    assert.equal(await settled(a.over), true, "both answered, and x came after them");
    run.take(result("x"));
    run.take(result("c"));
    assert.equal(await settled(c.over), true, "another message came after it");
    run.take(result("d"));
    assert.equal(await settled(d.over), false, "its message may still ask more");
    await run.close({ status: "done" });
    assert.equal(await settled(d.over), true, "the turn's end ends it");
  });

  // (fails before: yes — the same)
  test("a sub-agent's own call, and a message Claude names no id for, ask nothing together; an agent that sends no raw messages has no batch at all", async () => {
    const run = runOf(true);
    run.take(said("msg_1", [use("n1", AGENT)], "toolu_task"));
    run.take(said("", [use("u1", AGENT), use("u2", AGENT)]));
    assert.deepEqual(await Promise.all(["n1", "u1", "u2"].map((id) => run.batchOf(id))), [null, null, null]);
    await run.close({ status: "done" });
    const plain = runOf(false);
    plain.take({ type: "tool", id: "p1", toolName: AGENT, title: AGENT, kind: "other", status: "pending" });
    assert.equal(await plain.batchOf("p1"), null, "null at once: nothing names its message");
    await plain.close({ status: "done" });
  });
});

// ---- agent-launch.js: the batch handed to the registry's door, and its end ----------------------------------------

describe("a coding agent's launches through its launch turn (agent-launch.js)", () => {
  /**
   * A launch turn over a door that records what each launch was asked and each batch it was told is over.
   * @param {(id: string) => any} batchOf @param {(id: string) => boolean} [wrote]
   */
  const turnOf = (batchOf, wrote = () => false) => {
    /** @type {{ id: string, batch: number | null }[]} */
    const runs = [];
    /** @type {number[]} */
    const over = [];
    let k = 0;
    const door = /** @type {any} */ ({
      subagents: {
        run: async (/** @type {any} */ o) => {
          runs.push({ id: o.id, batch: o.batch ?? null });
          return { ok: true, text: "launched", spentUsd: 0, toolCalls: 0, roundIds: [], wrote: wrote(o.id), note: "agent: launched" };
        },
        batchOver: (/** @type {number} */ n) => over.push(n),
      },
      inbox: { take: () => [], owed: () => false, wait: () => new Promise(() => {}) },
      close: () => {},
    });
    const turn = createLaunchTurn({ registry: /** @type {any} */ ({}), door, chainId: "c1", emit: () => {}, note: () => {}, mailbox: () => null, signal: new AbortController().signal, stopSignal: new AbortController().signal, callOf: async () => ({ id: `toolu_${++k}`, round: 1 }), batchOf: async (id) => batchOf(id) });
    return { turn, runs, over };
  };
  /** A batch as a run hands it out, and its end. */
  const batch = () => {
    /** @type {() => void} */
    let end = () => {};
    const over = new Promise((/** @type {(v?: void) => void} */ r) => (end = r));
    return { b: { over }, end };
  };

  // (fails before: yes — the launch turn passed no batch: each launch of a coding agent was its own pass's)
  test("the calls of one batch go to the door under one number, another batch under its own; the door hears its end once its run says so", async () => {
    const one = batch();
    const two = batch();
    const of = /** @type {Record<string, any>} */ ({ toolu_1: one.b, toolu_2: one.b, toolu_3: two.b, toolu_4: null });
    const t = turnOf((id) => of[id]);
    for (let i = 0; i < 4; i++) await t.turn.call("agent", { description: "x", prompt: "y" });
    assert.deepEqual(t.runs, [{ id: "toolu_1", batch: 1 }, { id: "toolu_2", batch: 1 }, { id: "toolu_3", batch: 2 }, { id: "toolu_4", batch: null }]);
    assert.deepEqual(t.over, [], "nothing ends before its run says so");
    one.end();
    await settled(one.b.over);
    assert.deepEqual([...new Set(t.over)], [1]);
    two.end();
    await settled(two.b.over);
    assert.deepEqual([...new Set(t.over)], [1, 2]);
  });

  // (fails before: yes — the same)
  test("a call of the batch that changed the folder ends it at once: a launch after it sees the change", async () => {
    const one = batch();
    const t = turnOf(() => one.b, (id) => id === "toolu_1");
    await t.turn.call("agent", { agent_id: "sa_00000001", apply_changes: true });
    assert.deepEqual(t.over, [1], "ended as the apply came back");
    await t.turn.call("agent", { description: "x", prompt: "y" });
    assert.deepEqual(t.runs.map((r) => r.batch), [1, 1], "the door begins the number's batch anew (subagents.js batchOf)");
  });
});

// ---- through the app, on a fake Claude Code over its bridge ---------------------------------------------------------

describe("through the app", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */ let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */ let shim;
  /** @type {string} */ let folder;
  /** @type {{ promise: Promise<void>, resolve: () => void }} */
  let gate;
  const held = () => {
    /** @type {() => void} */
    let resolve = () => {};
    const promise = new Promise((/** @type {(v?: void) => void} */ r) => (resolve = r));
    gate = { promise, resolve };
  };
  /** @param {string[]} args */
  const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
  /** A sub-agent's base: the snapshot of the folder its copy was made from. @param {string} id */
  const baseOf = (id) => {
    try {
      return git("rev-parse", "--verify", "-q", `refs/filament/subagents/${id}/base`);
    } catch {
      return "";
    }
  };
  const subagentsOf = async (/** @type {string} */ id) => (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json()).subagents || [];
  /** Builders in the background, each held working until the test lets them report. */
  const BUILDER = JSON.stringify({ description: "Change a", prompt: "HOLD then change a.txt", subagent_type: "builder", run_in_background: true });
  /**
   * A turn of the agent's whose launches are held working: the base of each once both have their copy; then the turn
   * let go to its end.
   * @param {string} content
   */
  const basesOfTurn = async (content) => {
    held();
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "coder-1", preset: "plain", settings: { subagents: { pool: [{ model: "m-1", seats: 4 }], workspace: "worktree" } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    const subs = await until(async () => {
      const all = await subagentsOf(id);
      return all.length === 2 && all.every((/** @type {any} */ s) => baseOf(s.id)) ? all : null;
    }, "both builders' copies", { timeoutMs: 60_000 });
    const bases = subs.map((/** @type {any} */ s) => baseOf(s.id));
    gate.resolve();
    await res.text();
    return bases;
  };

  before(async () => {
    folder = mkdtempSync(join(tmpdir(), "filament-coder-batch-"));
    git("init", "-q");
    git("config", "core.autocrlf", "false");
    writeFileSync(join(folder, "a.txt"), "one\n");
    git("add", "-A");
    git("commit", "-qm", "init");
    // An edit not committed: a snapshot of the folder is a commit of its own.
    writeFileSync(join(folder, "a.txt"), "edited, not committed\n");
    held();
    up = await fakeUpstream(async (call) => {
      const b = call.body || {};
      const sys = Array.isArray(b.system) ? b.system.map((/** @type {any} */ x) => x?.text ?? "").join("\n") : String(b.system || "");
      const say = (/** @type {string} */ text) => anthropicReply("", { model: String(b.model || ""), stop: "end_turn", blocks: [{ type: "text", text }], usage: { input_tokens: 5, output_tokens: 3 } });
      if (sys.includes(String(PROMPT.subagentRole))) {
        if (JSON.stringify(b.messages || []).includes("HOLD")) await gate.promise;
        return say("SUB REPORT: a.txt");
      }
      return say("MODEL ANSWER");
    });
    shim = await startApp({
      configure: (cfg, { dataDir }) => {
        // `cli` as Claude's adapter is: its raw messages beside its updates, Filament's server over HTTP.
        const cli = { id: "cli", name: "cli", type: "acp", enabled: true, acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SESSION_CAPS: "resume,close" }, cwdDefault: dataDir, permissions: "allow-all", clientBridge: "full" } };
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "m-1": { input: 1, output: 1, contextTokens: 200000 } } }, cli];
        cfg.routes = [
          { match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "coder-*", upstream: "cli", upstreamModel: "{model}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [folder], readerModel: "" };
      },
    });
  });
  after(async () => {
    gate.resolve();
    await shim?.stop();
    await up?.close();
    await removeDirs(folder);
  });

  // (fails before: yes — the launch turn passed no batch: the second call, asked once the first was answered, took a
  // snapshot of its own, of the same folder)
  test("two calls of the agent tool in one message share one snapshot of the folder", async () => {
    const bases = await basesOfTurn(`~mcptwice agent ${BUILDER}`);
    assert.equal(new Set(bases).size, 1, `one snapshot: ${bases.join(", ")}`);
    assert.equal(git("show", `${bases[0]}:a.txt`), "edited, not committed", "of the folder as it stood");
  });

  // (fails before: no — a guard: a call of the agent's next message, made once the first was answered, never joins it)
  test("two calls in two messages take a snapshot each", async () => {
    const bases = await basesOfTurn(`~rawmcp ~mcpcall agent ${BUILDER}\n~mcpthen agent ${BUILDER}`);
    assert.equal(new Set(bases).size, 2, `two snapshots: ${bases.join(", ")}`);
  });
});

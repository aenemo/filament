// @ts-check
// A chat's model or effort switched while its turns run, end to end (the owner's of 12-05: "i should be able to switch
// models and efforts in a running turn"; the plan's vf-e2e): one chat through every engine, as the page and the CLI
// drive it over the admin API, each change made while a turn runs and answered step on its card. Filament's loop takes
// a level and then another model inside one turn, then a model on another provider and wire after two quick changes;
// it moves into Claude Code carrying the turn folded; Claude Code takes a level, then a model, each inside its own
// turn; and the chat moves back to the loop. Every turn's record, the feed and what each model was sent agree on what
// it ran on, and a change made and taken back, or answered and then stopped, moves nothing. Each case is pinned
// alone beside its code (test/switch-loop-effort, switch-loop-model, switch-move, switch-acp, switch-codex,
// switch-paused, switch-subagents, switch-records): this file proves they hold together in one chat.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { switchedLine } from "../src/app/agent/loop.js";
import { movedLine, movedOnLine, switchedInTurnLine } from "../src/app/sessions/switch-question.js";
import { carryOnParts } from "../src/core/relay-words.js";
import { startApp, fakeUpstream, anthropicReply, openaiReply, copyFakeAcp, FAKE_ACP_AGENT, TEST_ENVIRONMENT } from "./helpers/app.js";
import { readEvents, removeDirs, until } from "./helpers/wait.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const thought = (/** @type {string} */ sig) => ({ type: "thinking", thinking: `weighing it (${sig})`, signature: sig });
/** A reply's usage kept under the calibration's floor, so it teaches the estimator nothing. */
const SMALL = { input_tokens: 30, output_tokens: 7, cache_read_input_tokens: 4, cache_creation_input_tokens: 2 };
/** JSON lines of a file, oldest first. @param {string} file */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** Every thinking signature a body's conversation holds. @param {any} body */
const thoughts = (body) => body.messages.flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : [])).filter((/** @type {any} */ b) => b?.type === "thinking").map((/** @type {any} */ b) => b.signature);
const bare = (/** @type {any} */ v) => JSON.stringify(v, (k, x) => (k === "cache_control" ? undefined : x));
/** A body's system prompt as one text. @param {any} body */
const systemOf = (body) => (Array.isArray(body.system) ? body.system.map((/** @type {any} */ b) => b.text || "").join("") : String(body.system || ""));
/** The words of a message. @param {any} m */
const words = (m) => (Array.isArray(m?.content) ? m.content.map((/** @type {any} */ b) => b?.text || "").join("") : String(m?.content || ""));

/**
 * A program of an agent's name: the fake beside a shim of npm's kind on Windows, whose script Filament runs with its
 * own Node; elsewhere a script. @param {string} root @param {string} name
 */
const programNamed = (root, name) => {
  const dir = join(root, name);
  mkdirSync(dir);
  if (process.platform === "win32") {
    copyFakeAcp(dir);
    writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(dir, `${name}.cmd`);
  }
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${scriptNode() || "node"}" "${FAKE_ACP_AGENT}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};

describe("one chat switched while its turns run, through every engine", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let project = "";
  /** What a `~steps` turn's first step waits for. */
  let gate = "";
  /** What the providers answer a request with tools, per turn. @type {(call: any) => Promise<any> | any} */
  let brain = () => undefined;
  /**
   * What `brain` threw: an assertion made while a turn runs, which the fake provider would answer as its own failure,
   * and the turn retry past. Each turn's end throws the first.
   * @type {unknown[]}
   */
  const slips = [];
  before(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "filament-switch-e2e-")));
    project = join(root, "project");
    mkdirSync(project);
    writeFileSync(join(project, "small.txt"), "SMALL-TEXT\n");
    gate = join(root, "cc-step");
    up = await fakeUpstream(async (/** @type {any} */ call) => {
      if (call.kind !== "anthropic" && call.kind !== "openai") return undefined;
      if (!(call.body.tools || []).length) return call.kind === "openai" ? openaiReply("A title", { model: call.body.model }) : anthropicReply("A title", { model: call.body.model });
      try {
        return await brain(call);
      } catch (e) {
        slips.push(e);
        throw e;
      }
    });
    const command = programNamed(root, "claude-agent-acp");
    shim = await startApp({
      memory: true,
      environment: TEST_ENVIRONMENT,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 }, "brain-other": { input: 1, output: 1, contextTokens: 200000 } } },
          { id: "o", name: "o", type: "openai-compatible", baseUrl: `${up.url}/v1`, apiKey: "s", enabled: true, pricing: { "gpt-model": { input: 1, output: 1, contextTokens: 200000 } } },
          // The fake as Claude's adapter of a version whose cancel keeps its turn's work: its session's model and effort
          // as config options (FAKE_ACP_CONFIG), haiku among its models as a custom option, its window named as sonnet's
          // is, so that Claude Code takes it inside its turn (a window nobody named waits for its session to open again).
          { id: "cc", name: "cc", type: "acp", pricing: { haiku: { contextTokens: 200000 } }, acp: { command, args: [], modelSelection: "session", env: { FAKE_ACP_LOG: join(root, "cc-prompts.jsonl"), FAKE_ACP_CLAUDE: "1", FAKE_ACP_CLAUDE_VERSION: "0.114.0", FAKE_ACP_SESSION_CAPS: "resume,close", FAKE_ACP_CONFIG: "1", FAKE_ACP_STEP_GATE: gate, ANTHROPIC_CUSTOM_MODEL_OPTION: "haiku" }, cwdDefault: project, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = [
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "gpt-*", upstream: "o", upstreamModel: "{model}", enabled: true },
          { match: "cc/*", upstream: "cc", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  /** A chat on the loop on brain-model with `settings`: its id and admin path. @param {any} settings */
  const newChat = async (settings) => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: project, model: "agent/brain-model", preset: "plain", settings } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    return { id, at: `/api/sessions/${encodeURIComponent(id)}` };
  };
  /** The chat's model knobs patched, as a pick in the pickers writes them. @param {string} at @param {any} model */
  const pick = async (at, model) => {
    const r = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model } } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  /** The chat's switch as it stands. @param {string} at */
  const switchOf = async (at) => (await (await shim.api(`${at}/switch`)).json()).switch;
  /** An answer to the switch: its response. @param {string} at @param {any} body */
  const answer = (at, body) => shim.api(`${at}/switch`, { method: "POST", body });
  /**
   * The person's answer to the change that stands: step, with `carry`. → the change.
   * @param {string} at @param {string | null} [carry]
   */
  const step = async (at, carry = null) => {
    const now = await switchOf(at);
    assert.ok(now?.pending, `a change waits: ${JSON.stringify(now)}`);
    const r = await answer(at, { when: "step", id: now.pending.id, ...(carry ? { carry } : {}) });
    assert.equal(r.status, 200, await r.clone().text());
    return now.pending;
  };
  /**
   * A turn as the page sends one, the person's message: its words and its run's events.
   * @param {string} at @param {string} content @param {() => void} [whileRunning]
   */
  const turn = async (at, content, whileRunning) => {
    const going = shim.api(`${at}/turns`, { method: "POST", body: { content, stream: false } });
    whileRunning?.();
    const r = await going;
    if (slips.length) throw slips.splice(0)[0];
    assert.equal(r.status, 200, await r.clone().text());
    const runId = String(r.headers.get("x-filament-request-id"));
    const text = await r.text();
    const events = (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events || [];
    return { text, runId, events };
  };
  /** The switches a run's events say it took: kind, what moved, and the round it went on from. @param {any[]} events */
  const switchedIn = (events) => events.filter((e) => e.type === "switched").map((e) => [e.kind, e.model, e.round]);
  /** The chat's turns as the archive keeps them. @param {string} id */
  const turns = (id) => /** @type {NonNullable<typeof shim.app.memory.archive>} */ (shim.app.memory.archive).turnBodies(id);
  /** Until the chat has `n` finished turns, the turns Filament started among them. @param {string} id @param {number} n */
  const finished = async (id, n) => {
    const all = await until(() => (turns(id).filter((t) => t.finished).length >= n ? turns(id) : null), `${n} finished turns`, { timeoutMs: 20_000 });
    if (slips.length) throw slips.splice(0)[0];
    return all;
  };
  /** What Claude Code was sent: each prompt's words, its session's model and effort then. */
  const sentToCc = () => lines(join(root, "cc-prompts.jsonl")).map((p) => ({ text: String(p.text), model: p.config?.model ?? null, effort: p.config?.effort ?? null }));
  /**
   * A `~steps` turn of Claude Code's, `change` picked while its first step runs and answered step with `carry`.
   * @param {string} at @param {any} change @param {string | null} [carry]
   */
  const ccTurnSwitched = async (at, change, carry = null) => {
    rmSync(gate, { force: true });
    const since = sentToCc().length;
    /** @type {any} */
    let pending = null;
    const out = await turn(at, "~steps", () => {
      pending = (async () => {
        try {
          await until(() => sentToCc().length > since || null, "Claude Code's turn under way");
          await pick(at, change);
          return await step(at, carry);
        } finally {
          writeFileSync(gate, "");
        }
      })();
    });
    return { ...out, pending: await pending, sent: sentToCc().slice(since) };
  };

  // (fails before: yes — every change of the model or effort waited for the chat's next turn, and a move to another
  // engine for the person's next message: no turn here took one inside it)
  test("turn after turn: two changes inside a loop turn, another wire, into Claude Code, inside its turns, and back; each turn's record, the feed and every request agree", async () => {
    const feed = readEvents(await shim.api("/api/events"));
    try {
      await until(() => feed.events.some((e) => e.data?.type === "hello") || null, "the feed to open");
      const { id, at } = await newChat({ model: { effort: "high", thinking: { budget: 2048 } } });

      // 1. The loop on brain-model at high: the level to low as its first round is out, then another model of the same
      // provider as its second is. Each is taken at the next round's start.
      /** @type {any[]} */
      const one = [];
      brain = async (call) => {
        one.push(call.body);
        if (one.length === 1) {
          await pick(at, { effort: "low" });
          assert.equal((await step(at)).kind, "effort");
        }
        if (one.length === 2) {
          await pick(at, { name: "brain-other" });
          assert.equal((await step(at)).kind, "model");
        }
        if (one.length <= 2) return anthropicReply("", { model: call.body.model, stop: "tool_use", blocks: [thought(`sig-${one.length}`), toolUse(`r${one.length}`, "read", { path: "small.txt" })], usage: SMALL });
        return anthropicReply("Done on brain-other.", { model: call.body.model, usage: SMALL });
      };
      const t1 = await turn(at, "read small.txt twice");
      assert.match(t1.text, /Done on brain-other\./);
      assert.deepEqual(one.map((b) => [b.model, b.output_config?.effort]), [["brain-model", "high"], ["brain-model", "low"], ["brain-other", "low"]], "each round on what it was switched to");
      assert.equal(bare(one[1].system), bare(one[0].system), "a level keeps the system prompt byte for byte");
      assert.equal(bare(one[1].tools), bare(one[0].tools), "and the tools");
      assert.equal(bare(one[2].tools), bare(one[1].tools), "another model the tools too");
      assert.deepEqual([thoughts(one[1]), thoughts(one[2])], [["sig-1"], []], "a level keeps the thinking; another model is sent none of the old model's");
      assert.ok(JSON.stringify(one[2].messages).includes('"tool_use_id":"r2"'), "the calls and their results go with the turn");
      assert.ok(words(one[1].messages.at(-1)).includes(switchedLine("the effort from high to low")), "the agent told of the level");
      assert.ok(words(one[2].messages.at(-1)).includes(switchedLine("the model from brain-model to brain-other")), "and of the model");
      assert.deepEqual(switchedIn(t1.events), [["effort", "brain-model-low", 2], ["model", "brain-other-low", 3]], "the run says where each was taken");

      // 2. The loop on brain-other: two changes picked quickly as its first round is out, the first answered too late;
      // the newest, a model on another provider and wire, is taken.
      /** @type {any[]} */
      const two = [];
      brain = async (call) => {
        two.push(call);
        if (two.length === 1) {
          await pick(at, { name: "brain-model" });
          const first = (await switchOf(at)).pending;
          await pick(at, { name: "gpt-model" });
          const late = await answer(at, { when: "step", id: first.id });
          assert.equal(late.status, 409, "an answer to a change a newer one replaced is refused");
          assert.equal((await step(at)).kind, "model");
          return anthropicReply("", { model: call.body.model, stop: "tool_use", blocks: [thought("sig-o"), toolUse("t1", "read", { path: "small.txt" })], usage: SMALL });
        }
        return openaiReply("Done on gpt-model.", { model: call.body.model });
      };
      const t2 = await turn(at, "read it once more");
      assert.match(t2.text, /Done on gpt-model\./);
      assert.deepEqual(two.map((c) => [c.kind, c.body.model]), [["anthropic", "brain-other"], ["openai", "gpt-model"]], "no card between turns: the turn before ended on the model the chat names");
      const gpt = two[1].body;
      assert.match(systemOf({ system: gpt.messages.find((/** @type {any} */ m) => m.role === "system")?.content }), /- Model: gpt-model, through Filament/);
      assert.ok(gpt.messages.some((/** @type {any} */ m) => m.role === "assistant" && m.tool_calls?.[0]?.id === "t1") && gpt.messages.some((/** @type {any} */ m) => m.role === "tool" && m.tool_call_id === "t1"), "the call and its result, by its id, on the other wire");
      assert.ok(!JSON.stringify(gpt.messages).includes("weighing it"), "no thinking of a model of the other wire");
      assert.deepEqual(switchedIn(t2.events).map(([k]) => k), ["model"]);

      // 3. The loop on gpt-model: a move into Claude Code, carried folded, as its first round is out. The turn ends at
      // its next round, and Filament starts the next on Claude Code by itself.
      /** @type {any[]} */
      const three = [];
      brain = async (call) => {
        three.push(call);
        await pick(at, { name: "cc/sonnet" });
        const sw = await switchOf(at);
        assert.deepEqual([sw.pending.kind, sw.takes], ["engine", null], "a move; the loop's turn follows every change of its own");
        await step(at, "fold");
        return openaiReply("", { model: call.body.model, finish: "tool_calls", toolCalls: [{ id: "u1", type: "function", function: { name: "read", arguments: JSON.stringify({ path: "small.txt" }) } }] });
      };
      const t3 = await turn(at, "and read it on gpt-model");
      assert.equal(three.length, 1, "no round went out after the move");
      assert.ok(t3.text.includes(movedLine("cc")), "the reply closes on where the chat went");
      const moved = await finished(id, 4);
      assert.deepEqual(moved[2].meta?.moved, { to: "cc/sonnet-low", carry: "fold" }, "where it went by the name the switch said, its level on it");
      // The turn it moved from named as the switch names what a turn runs on: the model at its level.
      assert.deepEqual([moved[3].meta?.by, moved[3].meta?.facts?.upstream, words(moved[3].user)], ["switch", "cc", movedOnLine("gpt-model-low", "cc") + "and read it on gpt-model"]);
      assert.equal(moved[3].meta?.switchFrom, 3);
      const handed = sentToCc();
      assert.equal(handed.length, 1);
      assert.equal(handed[0].text.split("and read it on gpt-model").length - 1, 1, "only the continuing message carries the question");
      assert.ok(handed[0].text.includes(movedOnLine("gpt-model-low", "cc")), "Claude Code's fresh session is handed the turn that moved");
      assert.match(handed[0].text, /\[Filament folded this turn: 2 tool calls shown one line each/, "folded, as the person chose");
      assert.ok(handed[0].text.includes(switchedLine("the model from brain-model to brain-other")), "where a turn switched stays where it was told");
      assert.deepEqual([handed[0].model, handed[0].effort], ["sonnet", "low"], "on the model and level the chat names");

      // 4. Claude Code, a level up while its first step runs: the same session set on it at its next step, the same
      // turn going on there.
      const t5 = await ccTurnSwitched(at, { effort: "high" });
      assert.deepEqual([t5.pending.kind, t5.pending.stays], ["effort", null]);
      assert.deepEqual(t5.sent.map((s) => [s.model, s.effort]), [["sonnet", "low"], ["sonnet", "high"]]);
      assert.equal(carryOnParts(t5.sent[1].text)?.[0]?.text, switchedInTurnLine("the effort from low to high", false));
      assert.match(t5.text, /kept:step 1 heard:/, "the turn goes on from the step it was at");
      assert.deepEqual(switchedIn(t5.events).map(([k]) => k), ["effort"]);

      // 5. Claude Code, another of its models while its first step runs.
      const t6 = await ccTurnSwitched(at, { name: "cc/haiku" });
      assert.deepEqual([t6.pending.kind, t6.pending.stays], ["model", null]);
      assert.deepEqual(t6.sent.map((s) => [s.model, s.effort]), [["sonnet", "high"], ["haiku", "high"]]);
      assert.equal(carryOnParts(t6.sent[1].text)?.[0]?.text, switchedInTurnLine("the model from cc/sonnet to cc/haiku", false));
      assert.deepEqual(switchedIn(t6.events).map(([k]) => k), ["model"]);

      // 6. Back to Filament's loop while Claude Code's first step runs: its turn is cut once that step's call ended, and
      // the loop goes on, sent the chat as it is.
      /** @type {any[]} */
      const back = [];
      brain = async (call) => {
        back.push(call.body);
        return anthropicReply("Done on the loop again.", { model: call.body.model, usage: SMALL });
      };
      const t7 = await ccTurnSwitched(at, { name: "agent/brain-model" }, "send");
      assert.equal(t7.pending.kind, "engine");
      assert.ok(t7.text.includes(movedLine("brain-model-high")), "the reply closes on where the chat went");
      assert.match(t7.text, /"model":"cc\/haiku-high"/, "the reply names the model the turn ended on");
      assert.ok(!t7.text.includes("all steps done"), "the agent's second step never ran to its end");
      const all = await finished(id, 8);
      assert.deepEqual([all[7].meta?.by, all[7].meta?.facts?.upstream, words(all[7].user)], ["switch", "agent-loop", movedOnLine("cc", "brain-model-high") + "~steps"]);
      assert.equal(all[7].meta?.switchFrom, 7);
      assert.equal(back.length, 1);
      assert.equal(back[0].model, "brain-model");
      assert.equal(words(back[0].messages.at(-1)).split("~steps").length - 1, 1, "the loop gets the question in its current turn");
      assert.ok(JSON.stringify(back[0].messages).includes("step 1 done"), "the loop reads what Claude Code did before the move");

      // Every turn's row names the model it ended on, by the chat's name for it; the moves and the turns Filament started
      // are said where they ran.
      assert.deepEqual(
        all.map((t) => [t.meta?.by || "person", t.meta?.facts?.upstream, t.model, t.meta?.moved?.to || null]),
        [
          ["person", "agent-loop", "agent/brain-other-low", null],
          ["person", "agent-loop", "gpt-model-low", null],
          ["person", "agent-loop", "gpt-model-low", "cc/sonnet-low"],
          ["switch", "cc", "cc/sonnet-low", null],
          ["person", "cc", "cc/sonnet-high", null],
          ["person", "cc", "cc/haiku-high", null],
          ["person", "cc", "cc/haiku-high", "agent/brain-model-high"],
          ["switch", "agent-loop", "agent/brain-model-high", null],
        ],
      );
      // By the name a turn runs on, its level on it, as a turn that took no switch names its own.
      assert.deepEqual(all.slice(0, 2).map((t) => t.meta?.facts?.model), ["brain-other-low", "gpt-model-low"], "the loop's turns name the model each ended on");
      assert.equal(await switchOf(at), null, "no turn runs, and nothing waits");

      // The feed said each turn's switch as it started: what it ran on, and what its engine follows inside it.
      const starts = /** @type {any[]} */ (
        await until(() => {
          const s = feed.events.map((e) => e.data).filter((d) => d?.type === "switch" && d.chainId === id && d.on && !d.switched && !d.ended && !d.pending && !d.moving);
          return s.length >= 8 ? s : null;
        }, "each turn's start, on the feed")
      );
      assert.deepEqual(
        starts.map((d) => [d.on.upstream, d.takes]),
        [["m", null], ["m", null], ["o", null], ["cc", ["model", "effort"]], ["cc", ["model", "effort"]], ["cc", ["model", "effort"]], ["cc", ["model", "effort"]], ["m", null]],
      );
      const taken = feed.events.map((e) => e.data).filter((d) => d?.type === "switch" && d.chainId === id && d.switched);
      assert.deepEqual(taken.map((d) => d.switched.kind), ["effort", "model", "model", "effort", "model"], "each change taken inside a turn, said once");
    } finally {
      await feed.stop();
    }
  });

  // (fails before: yes — a change picked while a turn ran waited for its next turn: there was nothing to take back,
  // answer or stop)
  test("a change picked and taken back moves nothing; one answered step and then stopped ends the turn where it was, and the next turn runs on it", async () => {
    const { id, at } = await newChat({ model: { effort: "high" } });
    /** @type {any[]} */
    const rounds = [];
    brain = async (call) => {
      rounds.push(call.body);
      if (rounds.length === 1) {
        await pick(at, { name: "brain-other" });
        const first = (await switchOf(at)).pending;
        await pick(at, { name: "agent/brain-model" });
        assert.equal((await switchOf(at)).pending, null, "the model back as the turn runs on it: nothing waits");
        assert.equal((await answer(at, { when: "step", id: first.id })).status, 409, "the change taken back is answered no more");
        return anthropicReply("", { model: call.body.model, stop: "tool_use", blocks: [toolUse("r1", "read", { path: "small.txt" })], usage: SMALL });
      }
      return anthropicReply("Done.", { model: call.body.model, usage: SMALL });
    };
    const a = await turn(at, "read small.txt");
    assert.deepEqual(rounds.map((b) => [b.model, b.output_config?.effort]), [["brain-model", "high"], ["brain-model", "high"]]);
    assert.ok(!JSON.stringify(rounds[1].messages).includes("the person switched"), "the agent told nothing");
    assert.deepEqual(switchedIn(a.events), []);

    rounds.length = 0;
    brain = async (call) => {
      rounds.push(call.body);
      if (rounds.length === 1) {
        await pick(at, { effort: "low" });
        assert.equal((await step(at)).follows, null, "said before the answer");
        assert.equal((await switchOf(at)).pending.follows, true, "the turn follows it at its next step");
        const stop = await shim.api(`${at}/stop`, { method: "POST", body: {} });
        assert.equal(stop.status, 200, await stop.clone().text());
        return anthropicReply("", { model: call.body.model, stop: "tool_use", blocks: [toolUse("r2", "read", { path: "small.txt" })], usage: SMALL });
      }
      return anthropicReply("Done.", { model: call.body.model, usage: SMALL });
    };
    const b = await turn(at, "read it again");
    assert.equal(rounds.length, 1, "the Stop won: no round went out at the new level");
    assert.deepEqual(switchedIn(b.events), []);
    const kept = await finished(id, 2);
    assert.ok(kept[1].meta?.stopped, "the turn ended stopped");
    assert.equal(kept[1].meta?.moved, undefined);

    rounds.length = 0;
    brain = async (call) => {
      rounds.push(call.body);
      return anthropicReply("Done at low.", { model: call.body.model, usage: SMALL });
    };
    const c = await turn(at, "once more");
    assert.match(c.text, /Done at low\./, "no card between turns for a level of the same model");
    assert.deepEqual(rounds.map((r) => [r.model, r.output_config?.effort]), [["brain-model", "low"]], "the next turn runs at the level picked");
  });
});

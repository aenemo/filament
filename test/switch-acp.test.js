// @ts-check
// A change of a chat's model or effort made while an ACP agent's turn runs (the owner's of 12-05: "i should be able to
// switch models and efforts in a running turn"), on an agent whose cancel keeps what its turn did (the catalogue's
// `cancelKeepsWorkFrom`: Claude Code from its adapter 0.93.0; Grok Build / Cursor from 2.0): once a call of its own
// ended with none still running and nothing of the person's on its way to it, its turn is cancelled there
// (acp/room-step.js `follow`), its session set on the change as a turn's start sets its model and effort
// (configure.js), and the same turn goes on in the same run, its agent told what moved (fixtures/fake-acp-agent.mjs
// `~steps`: a session that keeps a cancelled turn's steps for the prompt that carries it on). A change the session
// cannot take there is said it cannot, and the agent's next turn runs on it.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, copyFakeAcp, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { createRoomStep } from "../src/adapters/agents/acp/room-step.js";
import { restoreSession } from "../src/adapters/agents/acp/configure.js";
import { agentFollowsInTurn, agentHoldsLineInTurn } from "../src/core/catalogues.js";
import { SWITCH_GONE, carryOnParts } from "../src/core/relay-words.js";
import { switchedInTurnLine } from "../src/app/sessions/switch-question.js";
import { stepLooks } from "../src/app/acp-turn.js";
import { NODE } from "./helpers/runtime.js";

const quiet = () => {};
/** JSON lines of a file, oldest first. @param {string} file */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** A request's body. @param {string} text */
const bodyOf = (text) => ({ model: "m", max_tokens: 100, messages: [{ role: "user", content: text }] });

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
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${NODE}" "${FAKE_ACP_AGENT}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};

describe("the step a switch is followed at", () => {
  /** A step over a sink, its cancels counted, whether a call runs, room is owed and a switch waits set by the test. */
  const stepOf = () => {
    const at = { cancels: 0, running: false, due: false, moves: false };
    const room = createRoomStep({ cancel: () => void at.cancels++, running: () => at.running, due: () => at.due, follow: () => at.moves });
    const sink = room.watch(() => {});
    return { room, sink, at };
  };
  const ended = { type: "tool", id: "c1", status: "completed" };

  // (fails before: yes — no step of a coding agent's turn followed a change of the chat's model or effort)
  test("a switch waiting at a call's end with none running: one cancel, taken once, words held until the turn goes on", async () => {
    const { room, sink, at } = stepOf();
    at.moves = true;
    at.running = true;
    sink(ended);
    assert.equal(at.cancels, 0, "never mid-call");
    at.running = false;
    sink({ ...ended, kind: "switch_mode" });
    sink({ ...ended, parentToolCallId: "task1" });
    assert.equal(at.cancels, 0, "never at the call that proposes a plan, nor inside one of the agent's own tasks");
    sink(ended);
    sink({ ...ended, id: "c2" });
    assert.equal(at.cancels, 1, "once");
    let went = false;
    const waiting = room.idle().then(() => (went = true));
    await new Promise((r) => setImmediate(r));
    assert.equal(went, false, "words wait while the step is cut");
    assert.deepEqual([room.take(), room.moved(), room.moved()], [false, true, false], "cut for the switch, not for room");
    room.went();
    await waiting;
    assert.equal(went, true);
  });

  // (fails before: yes — as above)
  test("room and a switch due at one step share its cancel; a switch is followed once room stops, neither once the turn ends", () => {
    const { room, sink, at } = stepOf();
    at.due = true;
    at.moves = true;
    sink(ended);
    assert.deepEqual([at.cancels, room.take(), room.moved()], [1, true, true]);
    room.went();
    room.stop();
    sink({ type: "usage", usage: { used: 9_000 } });
    sink({ ...ended, id: "c2" });
    assert.deepEqual([at.cancels, room.take(), room.moved()], [2, false, true], "room stopped, the switch still followed");
    room.went();
    room.end();
    sink({ ...ended, id: "c3" });
    assert.equal(at.cancels, 2, "nothing is cut once the bridge carries the turn on no more");
  });

  // (fails before: yes — as above)
  test("what the agent says it holds while the turn is cut for a switch counts for the room made at its next step", () => {
    const { room, sink, at } = stepOf();
    at.due = true;
    sink(ended);
    assert.deepEqual([at.cancels, room.take()], [1, true], "room made");
    room.went();
    at.moves = true;
    sink({ ...ended, id: "c2" });
    assert.deepEqual([at.cancels, room.take(), room.moved()], [2, false, true], "room waits for what the agent holds after it; the switch is followed");
    sink({ type: "usage", usage: { used: 150_000 } });
    room.went();
    at.moves = false;
    sink({ ...ended, id: "c3" });
    assert.deepEqual([at.cancels, room.take()], [3, true], "held past the line again: room at the next step");
  });

  // (fails before: yes — the review of 12-05: Claude's adapter drops a steer that a cancel finds unread)
  test("words steered in hold the switch until the agent's echo of them", () => {
    const { room, sink, at } = stepOf();
    at.moves = true;
    room.steered("and the tests too");
    sink(ended);
    assert.equal(at.cancels, 0);
    sink({ type: "raw", message: { type: "user", message: { role: "user", content: [{ type: "text", text: "and the tests too" }] } } });
    sink({ ...ended, id: "c2" });
    assert.equal(at.cancels, 1);
  });

  // (fails before: yes — every call's end read every call of the turn, and asked for a switch, with no room on and none
  // waiting (the review of 12-06))
  test("a step reads nothing of the turn where no room is made and no change waits; it reads it where either may be owed", () => {
    const at = { reads: 0, asks: 0, waits: false, cancels: 0 };
    const room = createRoomStep({ cancel: () => void at.cancels++, roomed: false, waits: () => at.waits, running: () => (at.reads++, false), due: () => false, follow: () => (at.asks++, true) });
    const sink = room.watch(() => {});
    for (let i = 0; i < 100; i++) sink({ ...ended, id: `c${i}` });
    assert.deepEqual([at.reads, at.asks, at.cancels], [0, 0, 0]);
    at.waits = true;
    sink({ ...ended, id: "c100" });
    assert.deepEqual([at.reads, at.asks, at.cancels], [1, 1, 1], "a change waits: the step reads the turn and follows it");
    // Room made in the turn reads it at each step, as before any switch.
    const lined = { reads: 0 };
    const roomed = createRoomStep({ cancel: () => {}, roomed: true, waits: () => false, running: () => (lined.reads++, false), due: () => false });
    const sink2 = roomed.watch(() => {});
    sink2(ended);
    sink2({ ...ended, id: "c2" });
    assert.equal(lined.reads, 2);
  });

  // (fails before: yes — as above: acp-turn.js read every call of the turn at each one's end before it asked for a switch)
  test("a coding agent's turn looks for a switch at its step only where one was said step to, reading its calls last", () => {
    let quiets = 0;
    const quiet = () => (quiets++, true);
    const hook = (/** @type {boolean} */ asked) => /** @type {any} */ ({ asked: () => asked, now: () => assert.fail("never weighed here"), switched: () => false, cannot: () => false });
    assert.equal(stepLooks(hook(false), false, quiet), false);
    assert.equal(stepLooks(null, false, quiet), false);
    assert.equal(stepLooks(hook(true), true, quiet), false, "one under way");
    assert.equal(quiets, 0, "none of its calls read");
    assert.equal(stepLooks(hook(true), false, quiet), true);
    assert.equal(stepLooks(hook(true), false, () => false), false, "a call still runs");
    assert.equal(quiets, 1);
  });

  // (fails before: yes — the catalogue said Codex alone follows a change inside its turn)
  test("the catalogue: an agent whose cancel keeps its turn's work follows a model or an effort inside it", () => {
    assert.deepEqual(agentFollowsInTurn({ type: "acp", acp: { command: "claude-agent-acp" } }), ["model", "effort"]);
    assert.deepEqual(agentFollowsInTurn({ type: "acp", acp: { command: "grok" } }), ["model", "effort"], "Grok Build / Cursor, the 2.0 Filament installs");
    assert.deepEqual(agentFollowsInTurn({ type: "acp", acp: { command: "some-acp-agent" } }), [], "an agent no drive saw keep a paused turn's work");
    assert.deepEqual(agentFollowsInTurn({ type: "acp", acp: { command: "agent" } }), [], "Cursor's retired CLI, an agent made by hand now");
    assert.deepEqual(agentFollowsInTurn({ type: "cursor-sdk" }), []);
    assert.ok(!SWITCH_GONE.includes("\u2014") && SWITCH_GONE.startsWith("[Filament: "), "an agent reads it: no em dash");
  });

  // (fails before: yes — no agent was said to keep its turn's compaction line, so every coding agent's model of another
  // window waited for its next turn, Codex's too)
  test("the catalogue: Claude Code alone keeps its turn's compaction line, Codex sizes its own context to each model", () => {
    assert.equal(agentHoldsLineInTurn({ type: "acp", acp: { command: "claude-agent-acp" } }), true);
    assert.equal(agentHoldsLineInTurn({ type: "acp", acp: { command: "grok" } }), false, "Grok Build / Cursor");
    assert.equal(agentHoldsLineInTurn({ type: "codex" }), false);
    assert.equal(agentHoldsLineInTurn({ type: "cursor-sdk" }), false);
  });
});

describe("Claude Code's turn, its model or effort switched while it runs", () => {
  let dir = "";
  let program = "";
  /** Grok Build / Cursor, by its program's name. */
  let grokProgram = "";
  /** @type {AcpBridge} */ let bridge;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "filament-switch-acp-"));
    program = programNamed(dir, "claude-agent-acp");
    grokProgram = programNamed(dir, "grok");
    bridge = new AcpBridge(/** @type {any} */ ({ log: quiet, stateFile: join(dir, "acp-sessions.json") }));
  });
  after(async () => {
    bridge.shutdown();
    await removeDirs(dir);
  });
  /** An upstream of the fake Claude adapter, its session's model and effort config options (`FAKE_ACP_CONFIG`) unless `env` says otherwise. @param {string} id @param {Record<string, string>} [env] @param {any} [acp] */
  const up = (id, env = {}, acp = { modelSelection: "session" }) => ({
    id,
    name: id,
    type: "acp",
    acp: {
      command: program,
      args: [],
      env: { FAKE_ACP_LOG: join(dir, `${id}-prompts.jsonl`), FAKE_ACP_CLAUDE: "1", FAKE_ACP_CLAUDE_VERSION: "0.114.0", FAKE_ACP_SESSION_CAPS: "resume,close", FAKE_ACP_CONFIG: "1", FAKE_ACP_STEP_GATE: join(dir, `${id}-step`), ...env },
      cwdDefault: dir,
      permissions: "allow-all",
      ...acp,
    },
  });
  /**
   * An upstream of the fake as Grok Build / Cursor 2.0, which keeps a cancelled turn's work, its model's parameters as
   * its session's options as Cursor's retired CLI offered them (`FAKE_ACP_PARAMS`). @param {string} id
   */
  const paramsUp = (id) => {
    const u = up(id, { FAKE_ACP_CLAUDE: "", FAKE_ACP_CLAUDE_VERSION: "", FAKE_ACP_CONFIG: "", FAKE_ACP_GROK: "2", FAKE_ACP_PARAMS: "1" }, {});
    return { ...u, acp: { ...u.acp, command: grokProgram } };
  };
  /** What an upstream's agent was sent, in order: each prompt's words, and its session's model and settings then. @param {string} id */
  const sentTo = (id) => lines(join(dir, `${id}-prompts.jsonl`)).map((p) => ({ text: String(p.text), model: p.model, config: p.config }));

  test("automatic accounts reject an ACP fallback at launch", async () => {
    for (const [modelId, effort] of [["missing", "high"], ["opus[1m]", "max"]]) {
      const upstream = up("auto-" + effort);
      await assert.rejects(bridge.run({
        upstream, modelId, effort, format: "anthropic", body: bodyOf("wait"), conversationId: upstream.id,
        signal: new AbortController().signal, onEvent: quiet, beforePrompt: quiet,
      }), { code: "ACCOUNT_CHANGED" });
      assert.equal(sentTo(upstream.id).length, 0);
    }
  });

  /**
   * A `~steps` turn on `modelId` and `effort`, whose switch hands `ask` (a change or none) from as its first step runs,
   * which then ends. `onEvent`: what the test does with each event besides keeping it.
   * @param {any} upstream @param {{ modelId: string, effort?: string | null, ask: any, onEvent?: (e: any, state: { ask: any }) => void, text?: string }} o
   */
  const stepped = async (upstream, { modelId, effort = null, ask, onEvent, text: said = "~steps" }) => {
    /** @type {any[]} */
    const events = [];
    const state = { ask: /** @type {any} */ (null) };
    const seen = { asked: 0, took: /** @type {number[]} */ ([]), cannot: /** @type {[number, string][]} */ ([]) };
    const follow = {
      asked: () => (seen.asked++, state.ask),
      took: (/** @type {number} */ id) => (seen.took.push(id), state.ask?.id === id ? `[Filament: switched as asked ${id}.]` : null),
      // A change said it cannot is handed no more, as the chat's switch keeps it for the next turn.
      cannot: (/** @type {number} */ id, /** @type {string} */ why) => {
        seen.cannot.push([id, why]);
        state.ask = null;
      },
    };
    const run = bridge.run({
      upstream,
      modelId,
      effort,
      format: "anthropic",
      body: bodyOf(said),
      conversationId: upstream.id,
      signal: new AbortController().signal,
      onEvent: (/** @type {any} */ e) => {
        events.push(e);
        onEvent?.(e, state);
      },
      follow,
    });
    await until(() => events.some((e) => e.type === "tool" && e.id === "c_step1") || null, "the turn's first step under way");
    state.ask = ask;
    writeFileSync(join(dir, `${upstream.id}-step`), "");
    const out = await run;
    return { out, seen, steer: events.find((e) => e.type === "session")?.steer, text: events.filter((e) => e.type === "text").map((e) => e.text).join("") };
  };
  /** @param {string} text */
  const escaped = (text) => text.replace(/[[\].()]/g, "\\$&");

  // (fails before: yes — the agent ran its turn to its end at the level it began on)
  test("another effort: cancelled at its next step, its session set on it, and the same turn goes on, told what moved", async () => {
    const { out, seen, steer, text } = await stepped(up("effort"), { modelId: "sonnet", effort: "low", ask: { id: 1, modelId: "sonnet", effort: "high" } });
    assert.equal(steer?.follows, "step", "the bridge follows the change itself");
    const sent = sentTo("effort");
    assert.deepEqual(sent.map((s) => s.config?.effort), ["low", "high"], "the prompt that carries the turn on goes at the new level");
    const words = "[Filament: switched as asked 1.]";
    assert.deepEqual(carryOnParts(sent[1].text), [{ text: words, by: "filament", at: sent[1].text.length - words.length }], "said as Filament's");
    assert.match(text, new RegExp(`kept:step 1 heard:${escaped(words)}$`), "the step it finished kept");
    assert.deepEqual([seen.took, seen.cannot, out.stopReason], [[1], [], "end_turn"]);
    assert.deepEqual(out.notes.filter((/** @type {string} */ n) => n.startsWith("acp: model ")), ["acp: model sonnet (effort low)", "acp: model sonnet (effort high)"], "set as a turn's start sets it");
  });

  // (fails before: yes — as above)
  test("another model: the session is set on it in the same run", async () => {
    const { out, seen } = await stepped(up("model"), { modelId: "sonnet", effort: "low", ask: { id: 2, modelId: "opus[1m]", effort: "low" } });
    assert.deepEqual(sentTo("model").map((s) => s.config?.model), ["sonnet", "opus[1m]"]);
    assert.deepEqual([seen.took, out.stopReason], [[2], "end_turn"]);
    assert.deepEqual(out.notes.filter((/** @type {string} */ n) => n.startsWith("acp: model ")), ["acp: model sonnet (effort low)", "acp: model opus[1m] (effort low)"]);
  });

  // (fails before: yes — as above; a change back to the model's default would set nothing, the session kept on high)
  test("back to the model's default level: the session's own level is set", async () => {
    await stepped(up("default"), { modelId: "sonnet", effort: "high", ask: { id: 3, modelId: "sonnet", effort: null } });
    assert.deepEqual(sentTo("default").map((s) => s.config?.effort), ["high", "default"]);
  });

  // (fails before: yes — as above)
  test("a change made again while the session is set: the session follows it as it stands, and the turn takes that one", async () => {
    const { seen } = await stepped(up("again"), {
      modelId: "sonnet",
      effort: "low",
      ask: { id: 4, modelId: "sonnet", effort: "high" },
      onEvent: (e, state) => {
        if (e.type === "step" && e.step === "effort" && e.to === "high") state.ask = { id: 5, modelId: "sonnet", effort: "xhigh" };
      },
    });
    assert.deepEqual(sentTo("again").map((s) => s.config?.effort), ["low", "xhigh"]);
    assert.deepEqual(seen.took, [5]);
  });

  // (fails before: yes — as above)
  test("a change taken back while the session is set: it is set back as it stood, the turn told the change was not made", async () => {
    const { out, seen } = await stepped(up("back"), {
      modelId: "sonnet",
      effort: "low",
      ask: { id: 6, modelId: "sonnet", effort: "high" },
      onEvent: (e, state) => {
        if (e.type === "step" && e.step === "effort" && e.to === "high") state.ask = null;
      },
    });
    const sent = sentTo("back");
    assert.deepEqual(sent.map((s) => s.config?.effort), ["low", "low"]);
    assert.equal(carryOnParts(sent[1].text)?.[0]?.text, SWITCH_GONE);
    assert.deepEqual(seen.took, []);
    assert.deepEqual(out.notes.filter((/** @type {string} */ n) => /^acp: (?:model|effort) /.test(n)), ["acp: model sonnet (effort low)", "acp: model sonnet (effort high)", "acp: effort high -> low (set back: the change of the chat's model or effort was not made)"], "set on it, then back by its own value");
  });

  // (fails before: yes — nothing was followed inside the turn; and the first cut of this change took a change the
  // session refused part of, the agent told it runs on it and the record saying so, its session on the model alone)
  test("a change the session takes part of: said it cannot, with why, and the session set back as it stood", async () => {
    const { out, seen } = await stepped(up("part"), { modelId: "sonnet", effort: "low", ask: { id: 13, modelId: "opus[1m]", effort: "max" } });
    const sent = sentTo("part");
    assert.deepEqual(sent.map((s) => [s.config?.model, s.config?.effort]), [["sonnet", "low"], ["sonnet", "low"]], "its model set back, its level never moved");
    assert.deepEqual(seen.cannot, [[13, "part's session did not take it inside the turn, as opus[1m] offers default/low/high/xhigh: its next turn starts on it"]]);
    assert.deepEqual(seen.took, []);
    assert.equal(carryOnParts(sent[1].text)?.[0]?.text, SWITCH_GONE);
    assert.ok(out.notes.includes("acp: model opus[1m] -> sonnet (set back: the change of the chat's model or effort was not made)"), out.notes.join("\n"));
  });

  // (fails before: yes — the level asked was the one asked before, so its miss on the new model went unread: the change
  // was taken, the agent told it runs on opus[1m] at max, which no model of this agent offers)
  test("another model at the level asked before, which the new model does not take: said it cannot, and set back", async () => {
    const { out, seen } = await stepped(up("samelevel"), { modelId: "sonnet", effort: "max", ask: { id: 14, modelId: "opus[1m]", effort: "max" } });
    assert.deepEqual(seen.took, []);
    assert.deepEqual(seen.cannot, [[14, "samelevel's session did not take it inside the turn, as opus[1m] offers default/low/high/xhigh: its next turn starts on it"]]);
    assert.deepEqual(sentTo("samelevel").map((s) => s.config?.model), ["sonnet", "sonnet"], "set back to the model it ran on");
    assert.equal(out.stopReason, "end_turn");
  });

  // (fails before: yes — a second read of the review of 12-06's fix: a model with no level setting at all was read as one
  // that refused the level, so a move to it was never followed inside the turn, while its next turn runs on it the same)
  test("model's parameters as options: another model with no level setting at all, the chat's level as it was: taken in the same run, its level said not applied", async () => {
    const { out, seen } = await stepped(paramsUp("nolevels"), { modelId: "grok-4.6", effort: "high", ask: { id: 16, modelId: "composer-2.5", effort: "high" } });
    assert.deepEqual([seen.took, seen.cannot, out.stopReason], [[16], [], "end_turn"]);
    assert.deepEqual(sentTo("nolevels").map((s) => s.config?.model ?? null), [null, "composer-2.5"]);
    assert.ok(out.notes.some((/** @type {string} */ n) => /effort high not applied: composer-2\.5 has no effort setting/.test(n)), out.notes.join("\n"));
  });

  // (fails before: yes — the set back was said made and the turn went on as on sonnet, its session on opus[1m])
  test("a session not set back after a change it did not take ends the turn, saying so", async () => {
    await assert.rejects(stepped(up("stuck", { FAKE_ACP_STUCK_ON: "opus[1m]" }), { modelId: "sonnet", effort: "low", ask: { id: 15, modelId: "opus[1m]", effort: "max" } }), (/** @type {any} */ e) => {
      assert.match(String(e?.message), /^stuck's session did not take a change of the chat's model or effort inside the turn, and was not set back to what the turn ran on \(sonnet, low\): the turn ends here, and the chat's next turn sets the session on its model as it stands$/);
      return true;
    });
    assert.deepEqual(sentTo("stuck").map((s) => s.config?.model), ["sonnet"], "nothing more was sent to it");
  });

  // (fails before: yes — nothing was followed inside the turn; and the first cut of this change set the session's mode
  // with it, as the turn began on it, taking the agent out of the plan mode it had moved into)
  test("the agent's own move into its plan mode while the turn runs stays: the change sets its model and effort alone", async () => {
    const calls = join(dir, "plan-calls.jsonl");
    const { out, seen } = await stepped(up("plan", { FAKE_ACP_CALLS: calls }), { modelId: "sonnet", effort: "low", ask: { id: 10, modelId: "sonnet", effort: "high" }, text: "~steps ~stepplan" });
    assert.deepEqual(sentTo("plan").map((s) => s.config?.effort), ["low", "high"]);
    assert.deepEqual(seen.took, [10]);
    assert.deepEqual(lines(calls).filter((c) => c.method === "session/set_mode").map((c) => c.modeId), ["bypassPermissions"], "the turn's start alone sets its mode");
    assert.equal(out.notes.filter((/** @type {string} */ n) => /^acp: mode\b/.test(n)).length, 1, `nor says one: ${out.notes.join(" | ")}`);
  });

  // (fails before: no — a guard: what the session cannot take inside the turn is said, and the turn runs on as it was;
  // the typed name's guard was out of reach of an agent with a model option in the first cut of this change)
  test("a model the agent takes only as its process starts, by a name no session is set to, or in a process of its own: said it cannot, no cancel", async () => {
    const arg = await stepped(up("arg", { FAKE_ACP_CONFIG: "" }, {}), { modelId: "fake-a", ask: { id: 7, modelId: "fake-b", effort: null } });
    assert.deepEqual(sentTo("arg").map((s) => s.text), ["~steps"]);
    assert.deepEqual(arg.seen.cannot, [[7, "arg takes its model as its process starts, so its next turn runs on fake-b"]]);
    const named = await stepped(up("named"), { modelId: "sonnet", ask: { id: 8, modelId: "default", effort: null } });
    assert.deepEqual(sentTo("named").map((s) => s.text), ["~steps"]);
    assert.deepEqual(named.seen.cannot, [[8, "named sets no model by the name default inside its session, so its next turn runs on it"]]);
    // A name typed on the card that Claude Code does not list runs in a process of its own (`#customModel`), its
    // session's model option all the same.
    const typed = await stepped({ ...up("typed"), models: ["claude-fable-5-2"] }, { modelId: "sonnet", effort: "low", ask: { id: 14, modelId: "claude-fable-5-2", effort: "low" } });
    assert.deepEqual(sentTo("typed").map((s) => s.text), ["~steps"]);
    assert.deepEqual(typed.seen.cannot, [[14, "typed runs claude-fable-5-2 in a process of its own, so its next turn runs on it"]]);
  });

  // (fails before: yes — Cursor's CLI ran its turn to its end at the level it began on; and a guard: a change back to the
  // model's default level, which its session names none of, is said it cannot, the turn not cut for it)
  test("model's parameters as options: another level set as its model's parameter in the same run; one back to the model's default said it cannot", async () => {
    const { out, seen, steer } = await stepped(paramsUp("levels"), { modelId: "grok-4.6", effort: "high", ask: { id: 11, modelId: "grok-4.6", effort: "low" } });
    assert.equal(steer?.follows, "step");
    assert.deepEqual(sentTo("levels").map((s) => s.config?.effort ?? null), [null, "low"], "the session's own high, then low");
    assert.deepEqual([seen.took, out.stopReason], [[11], "end_turn"]);
    const back = await stepped(paramsUp("levelsback"), { modelId: "grok-4.6", effort: "low", ask: { id: 12, modelId: "grok-4.6", effort: null } });
    assert.deepEqual(sentTo("levelsback").map((s) => s.text), ["~steps"], "no cut");
    assert.deepEqual(back.seen.cannot, [[12, "levelsback's session names no default level to go back to inside the turn"]]);
  });

  // (fails before: no — a guard: an adapter older than the first one probed keeps no cancelled turn's work)
  test("an adapter older than the first probed follows nothing inside the turn", async () => {
    const { seen, steer } = await stepped(up("older", { FAKE_ACP_CLAUDE_VERSION: "0.92.0" }), { modelId: "sonnet", effort: "low", ask: { id: 9, modelId: "sonnet", effort: "high" } });
    assert.equal(steer?.follows, undefined);
    assert.deepEqual([seen.asked, sentTo("older").map((s) => s.text)], [0, ["~steps"]]);
  });
});

describe("through the app: Claude Code follows a change of the chat's effort or model inside its running turn", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  /** @param {string} id */
  const gate = (id) => join(root, `${id}-step`);
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-switch-acp-app-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    const command = programNamed(root, "claude-agent-acp");
    /** @param {string} id @param {Record<string, string>} env */
    const upstream = (id, env) => ({ id, name: id, type: "acp", acp: { command, args: [], modelSelection: "session", env: { FAKE_ACP_LOG: join(root, `${id}-prompts.jsonl`), FAKE_ACP_CLAUDE: "1", FAKE_ACP_CLAUDE_VERSION: "0.114.0", FAKE_ACP_SESSION_CAPS: "resume,close", FAKE_ACP_STEP_GATE: gate(id), ...env }, cwdDefault: projDir, permissions: "allow-all", hints: false } });
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [upstream("cc", { FAKE_ACP_CONFIG: "1" }), upstream("cm", {}), upstream("old", { FAKE_ACP_CONFIG: "1", FAKE_ACP_CLAUDE_VERSION: "0.92.0" })];
        cfg.routes = ["cc", "cm", "old"].map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });
  /** A chat on `model`, its effort `effort`: its admin path and id. @param {string} model @param {string | null} [effort] */
  const newChat = async (model, effort = null) => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = String((await made.json()).id);
    const at = `/api/sessions/${encodeURIComponent(id)}`;
    if (effort) await settings(at, { model: { effort } });
    return { at, id };
  };
  /** @param {string} at @param {any} patch */
  const settings = async (at, patch) => {
    const r = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  /** @param {string} at */
  const switchOf = async (at) => (await (await shim.api(`${at}/switch`)).json()).switch;
  /** The person's answer to the change that stands: step. @param {string} at */
  const step = async (at) => {
    const now = await switchOf(at);
    assert.ok(now?.pending, `a change waits: ${JSON.stringify(now)}`);
    const r = await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: now.pending.id } });
    assert.equal(r.status, 200, await r.clone().text());
    return now.pending;
  };
  /** A harness turn, as the page sends one: its run's id and its reply's stream. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    const reply = res.text();
    return { runId: String(res.headers.get("x-filament-request-id")), reply };
  };
  /** @param {string} runId @returns {Promise<any[]>} */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** What an upstream's agent was sent: each prompt's words and its session's settings then. @param {string} id */
  const sentTo = (id) => lines(join(root, `${id}-prompts.jsonl`)).map((p) => ({ text: String(p.text), model: p.model, config: p.config }));
  /**
   * A `~steps` turn of `chat` on upstream `up`, the change `change` made and said step to while its first step runs.
   * @param {string} up @param {{ at: string, id: string }} chat @param {any} change
   */
  const switchedWhileRunning = async (up, chat, change) => {
    rmSync(gate(up), { force: true });
    const since = sentTo(up).length;
    const { runId, reply } = await turn(chat.id, "~steps");
    await until(() => sentTo(up).length > since || null, "the turn under way");
    await settings(chat.at, change);
    const pending = await step(chat.at);
    writeFileSync(gate(up), "");
    const words = await reply;
    return { runId, words, pending, sent: sentTo(up).slice(since) };
  };

  // (fails before: yes — the new prompt named the effort change alone)
  test("pending steers go to Claude at its new effort, in order, and are read there", async () => {
    const chat = await newChat("cc/sonnet", "low");
    rmSync(gate("cc"), { force: true });
    const since = sentTo("cc").length;
    const { runId, reply } = await turn(chat.id, "~steps");
    const ids = [];
    const notes = ["marker-one", "marker-two"];
    try {
      await until(() => sentTo("cc").length > since || null, "the turn under way");
      await settings(chat.at, { model: { effort: "high" } });
      await step(chat.at);
      for (const text of notes) {
        const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text, from: "harness" } });
        assert.equal(r.status, 200, await r.clone().text());
        ids.push((await r.json()).message.id);
      }
      assert.ok(!(await runEvents(runId)).some((e) => e.type === "steer-read"));
    } finally {
      writeFileSync(gate("cc"), "");
      await reply;
    }
    const sent = sentTo("cc").slice(since);
    assert.deepEqual(sent.map((s) => s.config?.effort), ["low", "high"]);
    assert.deepEqual(sent[1].text.match(/marker-\w+/g), notes);
    const events = await runEvents(runId);
    assert.deepEqual(events.filter((e) => e.type === "steer-read").flatMap((e) => e.ids), ids);
    assert.ok(events.findIndex((e) => e.type === "steer-read") > events.findIndex((e) => e.type === "switched"));
    await (await turn(chat.id, "continue normally")).reply;
    const later = sentTo("cc").slice(since + 2);
    assert.equal(later.length, 1);
    assert.match(later[0].text, /continue normally/);
    assert.doesNotMatch(later[0].text, /marker-one|marker-two/);
  });

  // (fails before: yes — the server said Claude Code takes a change of its effort at its next turn and refused the step;
  // the turn ran to its end at the level it began on)
  test("another effort: the turn goes on at its next step at the new level, the agent told what moved", async () => {
    const chat = await newChat("cc/sonnet", "low");
    const { runId, words, pending, sent } = await switchedWhileRunning("cc", chat, { model: { effort: "high" } });
    assert.deepEqual([pending.kind, pending.stays], ["effort", null], "Claude Code takes it inside the turn");
    const moved = "the effort from low to high";
    const line = switchedInTurnLine(moved, false);
    assert.deepEqual(sent.map((s) => s.config?.effort), ["low", "high"]);
    assert.equal(carryOnParts(sent[1].text)?.[0]?.text, line);
    assert.ok(words.includes(`kept:step 1 heard:${line}`), words);
    const evs = await runEvents(runId);
    // The agent's model id as a turn's start renders the chat's name (engine.js `agentTurnModel`): its level on it.
    assert.deepEqual(evs.filter((e) => e.type === "switched").map((e) => [e.kind, e.changed, e.model, e.words]), [["effort", ["effort"], "sonnet-high", moved]]);
    assert.equal(evs.at(-1).status, "done");
    const rec = await until(async () => {
      const r = await shim.record(runId);
      return r?.acp?.run ? r : null;
    }, "the turn's record");
    assert.ok(rec.priorChanges.some((/** @type {string} */ c) => c.startsWith(`acp: ${moved} from `) && c.includes("'s next step on (sonnet-high, effort high)")), rec.priorChanges.join("\n"));
    assert.equal(await switchOf(chat.at), null, "the turn ended: nothing waits");
  });

  // (fails before: yes — as above)
  test("another model: the session is set on it, and the turn goes on on it", async () => {
    const chat = await newChat("cm/fake-a");
    const { runId, words, sent } = await switchedWhileRunning("cm", chat, { model: { name: "cm/fake-b" } });
    assert.deepEqual(sent.map((s) => s.model), ["fake-a", "fake-b"]);
    assert.ok(words.includes(`kept:step 1 heard:${switchedInTurnLine("the model from cm/fake-a to cm/fake-b", false)}`), words);
    assert.deepEqual((await runEvents(runId)).filter((e) => e.type === "switched").map((e) => [e.kind, e.model]), [["model", "fake-b"]]);
  });

  // (fails before: yes — the card offered the step to an adapter older than the first probed, which keeps no cancelled
  // turn's work: the step was taken, and only the turn said at it that it could not)
  test("an adapter older than the first probed: the card says from the change that its next turn takes it, and why; the step is refused, and the next turn runs on it", async () => {
    const chat = await newChat("old/sonnet", "low");
    rmSync(gate("old"), { force: true });
    const { reply } = await turn(chat.id, "~steps");
    // The chat's first turn on it: its adapter's version is read from its start, which the turn's own start made.
    await until(() => sentTo("old").length > 0 || null, "the turn under way");
    await settings(chat.at, { model: { effort: "high" } });
    const now = await switchOf(chat.at);
    const why = "old takes a change of its model or effort at its next turn, not inside the one running: its adapter 0.92.0 is older than 0.93.0, the first seen to keep a turn's work when paused at a step";
    assert.deepEqual([now?.takes, now?.pending?.kind, now?.pending?.stays], [[], "effort", why]);
    const r = await shim.api(`${chat.at}/switch`, { method: "POST", body: { when: "step", id: now.pending.id } });
    assert.equal(r.status, 409, await r.clone().text());
    assert.equal((await r.json()).error, `${why}: the change waits for the next turn`);
    writeFileSync(gate("old"), "");
    const words = await reply;
    assert.ok(words.includes("all steps done"), "the turn ran to its end as it was");
    assert.deepEqual(sentTo("old").map((s) => s.config?.effort), ["low"]);
    const next = await shim.api(`/api/sessions/${encodeURIComponent(chat.id)}/turns`, { method: "POST", body: { content: "one more", stream: false } });
    assert.equal(next.status, 200, await next.clone().text());
    assert.equal(sentTo("old").at(-1)?.config?.effort, "high", "its next turn runs on it");
  });
});

describe("a session set back after a change it did not take", () => {
  /** An answer to a set naming the session's options as the agent has them. @param {string} model @param {string} effort */
  const offer = (model, effort) => ({
    configOptions: [
      { id: "model", type: "select", currentValue: model, options: [{ value: "default" }, { value: "opus[1m]" }, { value: "sonnet" }] },
      { id: "effort", type: "select", currentValue: effort, options: [{ value: "default" }, { value: "low" }, { value: "high" }] },
    ],
  });
  /** A session on opus[1m] at high whose agent answers every set with `answer`. @param {any} answer */
  const on = (answer) => ({
    proc: { request: async () => answer },
    conv: { sessionId: "s", modelConfig: true, modelConfigId: "model", modelId: "opus[1m]", effortOptions: ["default", "low", "high"], effortConfigId: "effort", effort: "high" },
  });

  // (fails before: yes — the model it asked was recorded over the one the answer named, and the set back said whole)
  test("an answer naming another model than the one asked: not set back, the session's model as the agent named it", async () => {
    const { proc, conv } = on(offer("opus[1m]", "low"));
    /** @type {string[]} */
    const notes = [];
    assert.equal(await restoreSession({ proc, conv, was: { model: "sonnet", params: [["effort", "low"]] }, notes }), false);
    assert.equal(conv.modelId, "opus[1m]");
    assert.ok(notes.includes("acp: model sonnet not set back (the agent answered that it is on opus[1m])"), notes.join("\n"));
  });

  // (fails before: yes — the option was said set back whatever the answer named)
  test("an answer naming another value of an option than the one asked: not set back", async () => {
    const { proc, conv } = on(offer("sonnet", "high"));
    conv.modelId = "sonnet";
    /** @type {string[]} */
    const notes = [];
    assert.equal(await restoreSession({ proc, conv, was: { model: "sonnet", params: [["effort", "low"]] }, notes }), false);
    assert.equal(conv.effort, "high");
    assert.ok(notes.includes("acp: effort low not set back (the agent answered that it is on high)"), notes.join("\n"));
  });

  // (fails before: no — kept: an answer that names what was asked, or none, is a set back made)
  test("an answer naming what was asked, or naming nothing, is a set back made", async () => {
    const named = on(offer("sonnet", "low"));
    assert.equal(await restoreSession({ ...named, was: { model: "sonnet", params: [["effort", "low"]] }, notes: [] }), true);
    assert.deepEqual([named.conv.modelId, named.conv.effort], ["sonnet", "low"]);
    const bare = on({});
    assert.equal(await restoreSession({ ...bare, was: { model: "sonnet", params: [["effort", "low"]] }, notes: [] }), true);
    assert.deepEqual([bare.conv.modelId, bare.conv.effort], ["sonnet", "low"]);
  });

  // (fails before: yes — a second read of the review of 12-06's fix: the agent's name for the model asked, in its own
  // case, was read as another model, and the turn ended as if its session stood on neither)
  test("an answer naming the model asked in another case is a set back made, the model kept as Filament names it", async () => {
    const { proc, conv } = on(offer("Sonnet", "low"));
    /** @type {string[]} */
    const notes = [];
    assert.equal(await restoreSession({ proc, conv, was: { model: "sonnet", params: [["effort", "low"]] }, notes }), true);
    assert.equal(conv.modelId, "sonnet");
    assert.ok(notes.includes("acp: model opus[1m] -> sonnet (set back: the change of the chat's model or effort was not made)"), notes.join("\n"));
  });
});

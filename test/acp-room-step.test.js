// @ts-check
// The owner's of 12-05: "i reduced the compaction line to 40% and the context was already over 50% so setting the
// compaction line to 40% did not compact the content and the context is still growing". Claude Code takes its chat's
// line as its session opens (agent-compaction-line.test.js), so a line moved under what it holds while its turn runs,
// or one under the least window it takes, waited for the turn's end. Filament now pauses the turn at its next step (a
// call ended, none still running), has the agent compact in the same session, and carries the turn on with its word of
// it (adapters/agents/acp/room-step.js). The step's own rules; then the bridge against its fake, a program named as
// Claude's adapter at a version probed, so the catalogue's `cancelKeepsWorkFrom` holds for it; then through the app, the
// line moved by the session's settings while the turn runs.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, copyFakeAcp, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { readProfile } from "../src/adapters/agents/acp/profile.js";
import { createUpdateReader } from "../src/adapters/agents/acp/updates.js";
import { createRoomStep } from "../src/adapters/agents/acp/room-step.js";
import { COMPACTION_HEADER, LINE_HEADER } from "../src/adapters/agents/compactions.js";
import { carryOnParts, roomWords } from "../src/core/relay-words.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { NODE } from "./helpers/runtime.js";

const quiet = () => {};
/** JSON lines of a file, oldest first. @param {string} file */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** A request's body. @param {string} text */
const bodyOf = (text) => ({ model: "m", max_tokens: 100, messages: [{ role: "user", content: text }] });
/** A harness turn's headers: the chat's newest compaction, and the line its session is handed. @param {number} line */
const harness = (line) => ({ [COMPACTION_HEADER]: "0", [LINE_HEADER]: String(line) });
/** What carries the turn on once it compacted. */
const MADE = roomWords();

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

describe("the step room is made at", () => {
  /** A room step over a sink that keeps what it is handed, its cancels counted, whether a call runs and room is owed set by the test. */
  const stepOf = () => {
    /** @type {any[]} */
    const seen = [];
    const at = { cancels: 0, running: false, due: true };
    const room = createRoomStep({ cancel: () => void at.cancels++, running: () => at.running, due: () => at.due });
    const sink = room.watch((ev) => void seen.push(ev));
    return { room, sink, seen, at };
  };
  const ended = { type: "tool", id: "c1", status: "completed" };

  // (fails before: yes — nothing made room while a coding agent's turn ran past a line it was not handed)
  test("a call that ends with none still running, room owed: the turn is cancelled once and taken up once; words wait until it goes on", async () => {
    const { room, sink, seen, at } = stepOf();
    sink(ended);
    assert.deepEqual([at.cancels, seen], [1, [ended]], "the call's end is said first, then the turn is cancelled");
    sink({ ...ended, id: "c2" });
    assert.equal(at.cancels, 1, "once: room is being made");
    let went = false;
    const waiting = room.idle().then(() => (went = true));
    await new Promise((r) => setImmediate(r));
    assert.equal(went, false, "words wait while room is made");
    assert.deepEqual([room.take(), room.take()], [true, false]);
    room.went();
    await waiting;
    assert.equal(went, true);
    sink({ ...ended, id: "c3" });
    assert.equal(at.cancels, 1, "not on the count from before the compaction");
    sink({ type: "usage", usage: { used: 90_000 } });
    sink({ ...ended, id: "c4" });
    assert.equal(at.cancels, 2, "a later step may make room again, once the agent said what it holds");
  });

  // (fails before: yes — the review of 12-05: a call inside one of Claude's own background tasks ended as a step of the
  // turn's thread, and a count from before a compaction made room again where the agent said none after it)
  test("never at a call inside one of the agent's own tasks; after room, not again until a count after it", () => {
    const { room, sink, seen, at } = stepOf();
    sink({ ...ended, parentToolCallId: "task1" });
    assert.equal(at.cancels, 0);
    sink(ended);
    assert.equal(at.cancels, 1);
    sink({ type: "usage", usage: { used: 150_000 } });
    sink({ type: "compaction", id: "u1", state: "completed" });
    assert.equal(room.made()?.held, undefined, "a count before it completed is not what it left");
    room.take();
    room.went();
    sink({ type: "usage", subagent: "sa1", usage: { used: 9_000 } });
    sink({ ...ended, id: "c2" });
    assert.equal(at.cancels, 1, "no count of its own thread since the compaction (a sub-agent's is its own): none is made on the one before it");
    sink({ type: "usage", usage: { used: 18_000 } });
    sink({ ...ended, id: "c3" });
    assert.equal(at.cancels, 2, "the count after the compaction is fresh");
    assert.ok(seen.some((e) => e.type === "usage" && e.usage.used === 150_000), "counts pass as they are");
  });

  // (fails before: yes — as above)
  test("never mid-call, never at a sub-agent's call, never where nothing is owed, never once stopped", async () => {
    const { room, sink, at } = stepOf();
    at.running = true;
    sink(ended);
    at.running = false;
    sink({ ...ended, subagent: "sa1" });
    sink({ type: "tool", id: "c1", status: "in_progress" });
    sink({ type: "text", text: "hm" });
    at.due = false;
    sink(ended);
    assert.equal(at.cancels, 0);
    at.due = true;
    room.stop();
    sink(ended);
    assert.deepEqual([at.cancels, room.take()], [0, false]);
    await room.idle();
  });

  // (fails before: yes — the agent's `/compact` said `manual`, so the record said the person asked for it)
  test("the compaction made is the line's: said without `manual`, kept for the bridge; one of the agent's own passes as it is", () => {
    const { room, sink, seen } = stepOf();
    const own = { type: "compaction", id: "auto1", state: "completed", manual: true };
    sink(own);
    assert.deepEqual([seen, room.made()], [[own], null], "not while no room is being made");
    sink(ended);
    sink({ type: "compaction", id: "u1", state: "started", manual: true });
    sink({ type: "compaction", id: "u1", state: "completed", manual: true });
    sink({ type: "compaction", id: "u1", tokensBefore: 150_000, tokensAfter: 18_000, manual: true });
    sink({ type: "compaction", id: "s1", state: "completed", manual: true, subagent: "sa1" });
    assert.ok(seen.slice(2, 5).every((e) => !("manual" in e)), JSON.stringify(seen));
    assert.equal(seen[5].manual, true, "a sub-agent's is its own");
    assert.deepEqual(room.made(), { type: "compaction", id: "u1", state: "completed", tokensBefore: 150_000, tokensAfter: 18_000 });
  });

  // (fails before: yes — no words said why a turn was paused at its line)
  test("Filament's word the turn goes on with: compacted, or why not, the conversation as it was", () => {
    assert.equal(MADE, "[Filament: your context reached the compaction line the person set, so your turn was paused and your context compacted: the summary above stands for your work before it.]");
    assert.equal(roomWords("Not enough messages to compact."), "[Filament: your context reached the compaction line the person set, so your turn was paused for you to compact it, and the compaction did not happen (Not enough messages to compact.). Your conversation is as it was.]");
  });

  // (fails before: yes — the review of 12-05: a cancel as the call that proposes a plan ends would end its answer, Claude's
  // adapter dropping the plan's way on)
  test("never at the end of the call that proposes a plan", () => {
    const { sink, at } = stepOf();
    sink({ ...ended, kind: "switch_mode" });
    assert.equal(at.cancels, 0);
    sink({ ...ended, id: "c2", kind: "execute" });
    assert.equal(at.cancels, 1);
  });

  // (fails before: yes — the review of 12-05: Claude's adapter drops a steer that a cancel finds unread)
  test("words steered in make no room until the agent's echo of them; words it never took leave the step free", () => {
    const { room, sink, at } = stepOf();
    /** The agent's raw user message of its own thread. @param {any[]} content */
    const echo = (content) => ({ type: "raw", message: { type: "user", parent_tool_use_id: null, isReplay: true, message: { role: "user", content } } });
    room.steered(" and the tests ");
    room.steered("", 2);
    const untaken = room.steered("never taken");
    sink(ended);
    sink(echo([{ type: "text", text: "something else" }]));
    sink(echo([{ type: "tool_result", tool_use_id: "c1", content: "and the tests" }]));
    sink({ type: "raw", message: { type: "user", parent_tool_use_id: "c9", message: { role: "user", content: [{ type: "text", text: "and the tests" }] } } });
    sink(ended);
    assert.equal(at.cancels, 0, "none read yet: another's words, a call's result and a sub-agent's prompt are no echo of them");
    sink(echo([{ type: "text", text: "and the tests" }]));
    sink(echo([{ type: "image" }, { type: "image" }]));
    sink(ended);
    assert.equal(at.cancels, 0, "one still unread");
    untaken();
    sink(ended);
    assert.equal(at.cancels, 1, "the agent read every word it took");
  });

  // (fails before: yes — the review of 12-05: a sub-agent session's count came untagged, so it read as the agent's own
  // thread's count after a compaction)
  test("a sub-agent session's count says whose it is; what the agent's own thread holds is its own count alone", () => {
    /** @type {any[]} */
    const events = [];
    const conv = { sessionId: "s" };
    const read = createUpdateReader({ out: { tools: [] }, conv, turn: { bridgePlan: () => null }, onEvent: (/** @type {any} */ e) => void events.push(e), notes: [] });
    read({ sessionUpdate: "usage_update", used: 150_000, size: 200_000 });
    read({ sessionUpdate: "usage_update", used: 9_000, size: 200_000 }, { subagent: "sa1" });
    assert.deepEqual(events.filter((e) => e.type === "usage").map((e) => [e.usage.used, e.subagent]), [[150_000, undefined], [9_000, "sa1"]]);
    assert.equal(/** @type {any} */ (conv).usedSeen, 150_000);
  });

  // (fails before: yes — the catalogue said nothing of Claude Code's cancel; probed on 0.93.0 and 0.114.0 since)
  test("the catalogue: Claude Code's cancel keeps what its turn did, from the first version probed", () => {
    const confirmed = confirmedOf({ type: "acp", acp: { command: "claude-agent-acp" } });
    assert.equal(confirmed.cancelKeepsWorkFrom, "0.93.0");
    /** @param {string | undefined} version */
    const keeps = (version) => readProfile({ agentInfo: { name: "@agentclientprotocol/claude-agent-acp", version } }, confirmed).cancelKeepsWork;
    assert.deepEqual([keeps("0.114.0"), keeps("0.93.0"), keeps("0.92.0"), keeps(undefined)], [true, true, false, false]);
  });

  // (fails before: yes — the lead's X14c: a cancel in the work words queued in the turn run under was never probed, so
  // no room was made there) The catalogue's version is the one the probe's record says it of; the fake's `~queue` turn
  // does as that record says (a cancel keeps its steps, the turn's prompt answered on the words' echo), which the bridge's
  // turn-15 test below runs against.
  test("the catalogue: a cancel in the work queued words run under keeps it, from the version probed, as its record says", () => {
    const confirmed = confirmedOf({ type: "acp", acp: { command: "claude-agent-acp" } });
    assert.equal(confirmed.queueCancelKeepsWorkFrom, "0.117.1");
    const record = JSON.parse(readFileSync(new URL("./fixtures/agent-traits/claude-code@0.117.1.json", import.meta.url), "utf8"));
    const trait = record.traits["queue.cancelKeepsWork"];
    assert.equal(trait?.value, true, JSON.stringify(trait));
    for (const said of ["turn: end_turn", "words: cancelled", "went into its summary request", "held the summary"]) assert.ok(String(trait.seen).includes(said), `${said} — ${trait.seen}`);
    /** @param {string | undefined} version */
    const keeps = (version) => readProfile({ agentInfo: { name: "@agentclientprotocol/claude-agent-acp", version } }, confirmed).queueCancelKeepsWork;
    assert.deepEqual([keeps("0.117.1"), keeps("0.118.0"), keeps("0.114.0"), keeps(undefined)], [true, true, false, false]);
  });
});

describe("Claude Code's turn, its line moved under what it holds", () => {
  let dir = "";
  let program = "";
  /** @type {AcpBridge} */ let bridge;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "filament-acp-room-step-"));
    program = programNamed(dir, "claude-agent-acp");
    bridge = new AcpBridge(/** @type {any} */ ({ log: quiet, stateFile: join(dir, "acp-sessions.json") }));
  });
  after(async () => {
    bridge.shutdown();
    await removeDirs(dir);
  });
  /** @param {string} id @param {Record<string, string>} [env] @param {string} [command] */
  const up = (id, env = {}, command = program) => ({
    id,
    name: id,
    type: "acp",
    acp: {
      command,
      args: command === program ? [] : [FAKE_ACP_AGENT],
      env: { FAKE_ACP_LOG: join(dir, `${id}-prompts.jsonl`), FAKE_ACP_CLAUDE: "1", FAKE_ACP_CLAUDE_VERSION: "0.114.0", FAKE_ACP_SESSION_CAPS: "resume,close", FAKE_ACP_OWN_COMPACT: "1", FAKE_ACP_STEP_GATE: join(dir, `${id}-step`), ...env },
      cwdDefault: dir,
      permissions: "allow-all",
    },
  });
  /** The prompts an upstream's agent was sent, in order. @param {string} id */
  const prompts = (id) => lines(join(dir, `${id}-prompts.jsonl`)).map((p) => String(p.text));
  /**
   * A `~steps` turn whose session is handed `line`, the line moved to `moveTo` while its first step runs, which then
   * ends. `first`: what the test does while that step runs; `during`: what it does once room is being made, before the
   * agent's compaction may end.
   * @param {any} upstream @param {{ line: number, moveTo: number | null, chat: string, held?: number,
   *   first?: (o: { steer: any }) => Promise<void>, during?: (o: { steer: any, ac: AbortController }) => Promise<void> }} o
   */
  const stepped = async (upstream, { line, moveTo, chat, held = 150_000, first, during }) => {
    /** @type {any[]} */
    const events = [];
    let lineNow = /** @type {number | null} */ (line);
    const ac = new AbortController();
    const run = bridge.run({ upstream, modelId: "fake-a", format: "anthropic", body: bodyOf(`~steps ~holds ${held}`), conversationId: chat, headers: harness(line), signal: ac.signal, onEvent: (/** @type {any} */ e) => void events.push(e), lineNow: () => lineNow });
    await until(() => events.some((e) => e.type === "tool" && e.id === "c_step1") || null, "the turn's first step under way");
    lineNow = moveTo;
    await first?.({ steer: events.find((e) => e.type === "session")?.steer });
    writeFileSync(join(dir, `${upstream.id}-step`), "");
    if (during) {
      await until(() => prompts(upstream.id).includes("/compact") || null, "the agent asked to compact");
      await during({ steer: events.find((e) => e.type === "session")?.steer, ac });
    }
    const out = await run;
    return { out, events, text: events.filter((e) => e.type === "text").map((e) => e.text).join("") };
  };

  // (fails before: yes — the line moved to 40% waited for the turn's end, the agent working on past it)
  test("at its next step the turn is paused, the agent compacts in its session, and the same turn goes on, told why", async () => {
    const { out, events, text } = await stepped(up("moved"), { line: 170_000, moveTo: 80_000, chat: "moved" });
    const sent = prompts("moved");
    assert.deepEqual(sent.slice(0, 2), ["~steps ~holds 150000", "/compact"]);
    assert.deepEqual(carryOnParts(sent[2]), [{ text: MADE, by: "filament", at: sent[2].length - MADE.length }], "carried on with Filament's word, said as Filament's");
    assert.equal(sent.length, 3, "one turn: nothing else was sent");
    assert.match(text, new RegExp(`kept:step 1 heard:${MADE.replace(/[[\].()]/g, "\\$&")}$`), "the step it finished kept through the compaction");
    assert.equal(out.stopReason, "end_turn");
    assert.ok(out.notes.some((/** @type {string} */ n) => /'s context reached the chat's compaction line \(80,000 tokens\) in its turn: Filament paused it once a call ended, had it compact \(120,000 → 18,000 tokens\), and it went on$/.test(n)), out.notes.join("\n"));
    const compacted = events.filter((e) => e.type === "compaction");
    assert.ok(compacted.some((e) => e.state === "completed"), JSON.stringify(compacted));
    assert.ok(compacted.every((e) => !("manual" in e)), "the line's compaction, not one the person asked for");
    assert.deepEqual(out.point, { at: 170_000, line: 170_000, step: true }, "the turn's facts say Filament makes room at its next step");
  });

  // (fails before: no — a guard: the line over what the agent holds, or no catalogue word that its cancel keeps the work)
  test("no room while the line stands over what it holds, nor for an agent whose cancel is not known to keep its work", async () => {
    await stepped(up("over"), { line: 170_000, moveTo: 160_000, chat: "over" });
    assert.deepEqual(prompts("over"), ["~steps ~holds 150000"]);
    const plain = await stepped(up("plain", {}, NODE), { line: 170_000, moveTo: 80_000, chat: "plain" });
    assert.deepEqual(prompts("plain"), ["~steps ~holds 150000"], "an agent of another name runs on past the line");
    assert.equal(plain.out.point?.step, undefined);
    const older = await stepped(up("older", { FAKE_ACP_CLAUDE_VERSION: "0.92.0" }), { line: 170_000, moveTo: 80_000, chat: "older" });
    assert.deepEqual(prompts("older"), ["~steps ~holds 150000"], "an adapter older than the first one probed runs on past the line");
    assert.equal(older.out.point?.step, undefined);
  });

  // (fails before: yes — as above)
  test("a compaction that fails: the turn goes on as it was, told why; one that leaves it past the line makes no more room in the turn", async () => {
    const failed = await stepped(up("fails", { FAKE_ACP_OWN_COMPACT: "fail" }), { line: 170_000, moveTo: 80_000, chat: "fails" });
    const words = roomWords("Not enough messages to compact.");
    assert.equal(carryOnParts(prompts("fails")[2])?.[0]?.text, words);
    assert.ok(failed.out.notes.some((/** @type {string} */ n) => n.endsWith("the compaction Filament paused it for did not happen (Not enough messages to compact.): it went on as it was, and Filament checks the line again before the next message")), failed.out.notes.join("\n"));
    const kept = await stepped(up("keeps", { FAKE_ACP_OWN_COMPACT: "keeps" }), { line: 170_000, moveTo: 80_000, chat: "keeps" });
    assert.equal(carryOnParts(prompts("keeps")[2])?.[0]?.text, MADE);
    assert.ok(kept.out.notes.some((/** @type {string} */ n) => n.endsWith("compacted at the chat's compaction line and still holds 175,000 tokens, past the 80,000-token line: no more room is made in this turn, and Filament checks the line again before the next message")), kept.out.notes.join("\n"));
  });

  // (fails before: yes — the review of 12-05: a line under what a compaction leaves had the agent compact again after
  // little work, each time a whole pass over its context)
  test("a compaction that leaves half the line or more held is the last made in the turn", async () => {
    const near = await stepped(up("near"), { line: 170_000, moveTo: 30_000, chat: "near" });
    assert.equal(carryOnParts(prompts("near")[2])?.[0]?.text, MADE);
    assert.ok(near.out.notes.some((/** @type {string} */ n) => n.endsWith("compacted at the chat's compaction line and holds 18,000 tokens after it, half the 30,000-token line or more: another compaction would come after little work, so no more room is made in this turn, and Filament checks the line again before the next message")), near.out.notes.join("\n"));
    const roomy = await stepped(up("roomy"), { line: 170_000, moveTo: 40_000, chat: "roomy" });
    assert.ok(!roomy.out.notes.some((/** @type {string} */ n) => /no more room is made in this turn/.test(n)), "18,000 of a 40,000-token line leaves room");
  });

  // (fails before: yes — the review of 12-05: the agent's refusal of the `/compact` request failed the whole turn)
  test("a `/compact` the agent refuses: the turn goes on as it was, told why", async () => {
    const { out } = await stepped(up("refused", { FAKE_ACP_OWN_COMPACT: "refuse" }), { line: 170_000, moveTo: 80_000, chat: "refused" });
    assert.equal(out.stopReason, "end_turn");
    const sent = prompts("refused");
    assert.deepEqual(sent.slice(0, 2), ["~steps ~holds 150000", "/compact"]);
    const said = carryOnParts(sent[2])?.[0]?.text;
    assert.match(String(said), /^\[Filament: your context reached the compaction line the person set, so your turn was paused for you to compact it, and the compaction did not happen \(.*compaction is unavailable.*\)\. Your conversation is as it was\.\]$/);
    assert.ok(out.notes.some((/** @type {string} */ n) => /the compaction Filament paused it for did not happen \(.*compaction is unavailable.*\): it went on as it was/.test(n)), out.notes.join("\n"));
  });

  // (fails before: yes — the review of 12-05: a cancel before the agent read words steered in would drop them)
  test("words steered in while a call runs: room waits for the agent to read them, at the step after", async () => {
    /** @type {any} */
    let took = null;
    const { text } = await stepped(up("steered", { FAKE_ACP_STEERING: "1" }), {
      line: 170_000,
      moveTo: 80_000,
      chat: "steered",
      first: async ({ steer }) => {
        took = await steer.interrupt("and the tests too");
      },
    });
    assert.equal(took, true, "taken into the running turn");
    const sent = prompts("steered");
    assert.deepEqual(sent.slice(0, 2), ["~steps ~holds 150000", "/compact"]);
    assert.equal(carryOnParts(sent[2])?.[0]?.text, MADE);
    assert.match(text, /kept:step 1,step 2 heard:/, "room made at the step after the agent read the words, not at the one they came in");
  });

  // (fails before: yes — the edge cases of 12-05: a prompt queued while the agent compacts would run ahead of the turn's)
  test("words sent while the agent compacts wait for the turn to go on, then go into it", async () => {
    const gate = join(dir, "words-compact");
    /** @type {Promise<any> | null} */
    let took = null;
    await stepped(up("words", { FAKE_ACP_OWN_COMPACT_GATE: gate }), {
      line: 170_000,
      moveTo: 80_000,
      chat: "words",
      during: async ({ steer }) => {
        took = steer.send("and the tests too");
        await new Promise((r) => setTimeout(r, 300));
        assert.deepEqual(prompts("words"), ["~steps ~holds 150000", "/compact"], "nothing sent while it compacts");
        writeFileSync(gate, "");
      },
    });
    const sent = prompts("words");
    assert.equal(carryOnParts(sent[2])?.[0]?.text, MADE);
    assert.match(sent[3], /and the tests too/, "the words after the prompt that carries the turn on");
    assert.ok(await took, "taken");
  });

  // (fails before: yes — as above: a stop while the agent compacts)
  test("a stop while the agent compacts ends the turn there: nothing carries it on, and words held meanwhile are handed back", async () => {
    const gate = join(dir, "stop-compact");
    /** @type {Promise<any> | null} */
    let took = null;
    const { out } = await stepped(up("stops", { FAKE_ACP_OWN_COMPACT_GATE: gate }), {
      line: 170_000,
      moveTo: 80_000,
      chat: "stops",
      during: async ({ steer, ac }) => {
        took = steer.send("one more thing");
        ac.abort();
      },
    });
    assert.equal(out.stopReason, "cancelled");
    assert.deepEqual(prompts("stops"), ["~steps ~holds 150000", "/compact"]);
    assert.equal(await took, false, "handed back: they go as the next message");
  });

  // (fails before: yes — the review of 12-05: a call of Claude's own answer to a background task, after the turn's prompt
  // was answered, made room there: a cancel of a cycle no prompt of the turn's ran, and words held until the turn ended)
  test("no room in Claude's own cycle once the turn's prompt was answered: words sent then go at once", async () => {
    /** @type {any[]} */
    const events = [];
    const ac = new AbortController();
    const run = bridge.run({ upstream: up("after"), modelId: "fake-a", format: "anthropic", body: bodyOf("~background-stuck ~holds 150000"), conversationId: "after", headers: harness(170_000), signal: ac.signal, onEvent: (/** @type {any} */ e) => void events.push(e), lineNow: () => 80_000 });
    await until(() => events.some((e) => e.type === "tool" && e.id === "b_r1" && e.status === "completed") || null, "Claude's own answer read a file");
    const steer = events.find((e) => e.type === "session")?.steer;
    void steer.send("and one more");
    await until(() => prompts("after").some((p) => /and one more/.test(p)) || null, "the words went at once");
    ac.abort();
    await run;
    assert.ok(!prompts("after").includes("/compact"), prompts("after").join(" | "));
  });

  // (fails before: yes — the owner's of 12-16, chat 4wtlhhsi turn 15 (the lead's X14c): words queued while the turn ran
  // were taken in, Claude's adapter answered the turn's own prompt on their echo, and no step of the cycle that ran them
  // made room: the agent held 579k past a 400k line, the page silent)
  /**
   * Turn 15 of chat 4wtlhhsi, replayed: a `~queue3` turn holding 150,000, its line moved from 170,000 to 80,000 and words
   * queued while its first step runs, which Claude takes in at that step's end; then its second step ends, and the
   * third and the turn's end follow where no room was made. `words`: what is queued, in order.
   * @param {string} id @param {Record<string, string>} [env] @param {string[]} [words]
   */
  const queuedTurn = async (id, env = {}, words = ["and the tests too"]) => {
    const gate = join(dir, `${id}-gate`);
    mkdirSync(gate);
    const calls = join(dir, `${id}-calls.jsonl`);
    const upstream = up(id, { FAKE_ACP_QUEUE_GATE: gate, FAKE_ACP_QUEUE_STEP_MS: "150", FAKE_ACP_CLAUDE_VERSION: "0.117.1", FAKE_ACP_CALLS: calls, ...env });
    /** @type {any[]} */
    const events = [];
    let lineNow = 170_000;
    const run = bridge.run({ upstream, modelId: "fake-a", format: "anthropic", body: bodyOf("~queue3 ~holds 150000"), conversationId: id, headers: harness(170_000), onEvent: (/** @type {any} */ e) => void events.push(e), lineNow: () => lineNow });
    await until(() => events.some((e) => e.type === "tool" && e.id === "q1") || null, "the turn's first step under way");
    lineNow = 80_000;
    const steer = events.find((e) => e.type === "session")?.steer;
    const took = words.map((w) => steer.send(w));
    await until(() => lines(calls).filter((c) => c.method === "queued prompt").length === words.length || null, "the words queued at the agent");
    writeFileSync(join(gate, "q1"), "");
    await until(() => events.some((e) => e.type === "tool" && e.id === "q2") || null, "the cycle that took the words at its next step");
    writeFileSync(join(gate, "q2"), "");
    // Where no room is made, the turn runs on to its end.
    await until(() => prompts(id).includes("/compact") || events.some((e) => e.type === "tool" && e.id === "q3") || null, "room made, or the step after");
    for (const f of ["q3", "end"]) writeFileSync(join(gate, f), "");
    const out = await run;
    return { out, events, took: await Promise.all(took) };
  };

  test("words queued in the turn: no room while the agent has not taken them, said once; room in the cycle that runs them", async () => {
    const { out, events, took } = await queuedTurn("queued");
    assert.deepEqual(took, [true], "taken into the running work");
    const sent = prompts("queued");
    assert.deepEqual(sent.slice(0, 2), ["~queue3 ~holds 150000", "/compact"], sent.join(" | "));
    assert.deepEqual(carryOnParts(sent[2]), [{ text: MADE, by: "filament", at: sent[2].length - MADE.length }]);
    assert.equal(sent.length, 3, "one turn: nothing else was sent");
    const text = events.filter((e) => e.type === "text").map((e) => e.text).join("");
    assert.match(text, /heard:and the tests too /, "the words ran in the turn");
    assert.match(text, new RegExp(`kept:q1,q2 heard:${MADE.replace(/[[\].()]/g, "\\$&")}$`), "the steps of both cycles kept through the compaction");
    assert.equal(out.stopReason, "end_turn");
    const unmade = events.filter((e) => e.type === "room-unmade");
    assert.deepEqual(unmade, [{ type: "room-unmade", held: 150_000, line: 80_000, why: "words" }], "said once, at the step the words waited");
    assert.equal(out.notes.filter((/** @type {string} */ n) => /no room was made at its step/.test(n)).length, 1, out.notes.join("\n"));
    assert.ok(out.notes.some((/** @type {string} */ n) => /'s context reached the chat's compaction line \(80,000 tokens\) in its turn: Filament paused it once a call ended, had it compact \(120,000 → 18,000 tokens\), and it went on$/.test(n)), out.notes.join("\n"));
    assert.deepEqual(out.point, { at: 170_000, line: 170_000, step: true });
  });

  // (fails before: yes — as above) Room made in the work the words ran under that still leaves the agent past the line:
  // the turn's end does not say none was made.
  test("room made in the work queued words run under, the agent still past the line after it: no word that none was made", async () => {
    const { out } = await queuedTurn("queuedkeeps", { FAKE_ACP_OWN_COMPACT: "keeps" });
    assert.deepEqual(prompts("queuedkeeps").slice(0, 2), ["~queue3 ~holds 150000", "/compact"]);
    assert.ok(out.notes.some((/** @type {string} */ n) => n.endsWith("compacted at the chat's compaction line and still holds 175,000 tokens, past the 80,000-token line: no more room is made in this turn, and Filament checks the line again before the next message")), out.notes.join("\n"));
    assert.ok(!out.notes.some((/** @type {string} */ n) => /no room made in it/.test(n)), out.notes.join("\n"));
    assert.deepEqual(out.point, { at: 170_000, line: 170_000, step: true });
  });

  // (fails before: yes — the P0 review of 12-18, finding 6: the first words' answer, which came before the cut, was read
  // after the turn went on, and the turn ended as it said)
  test("two words queued, room made in the second's work: the turn ends as it went on, the answer to the first read before it", async () => {
    const { out, events, took } = await queuedTurn("queuedtwo", { FAKE_ACP_KEPT_STOP: "refusal" }, ["and the tests too", "and the docs"]);
    assert.deepEqual(took, [true, true], "both taken into the running work");
    const sent = prompts("queuedtwo");
    assert.deepEqual(sent.slice(0, 2), ["~queue3 ~holds 150000", "/compact"], sent.join(" | "));
    assert.match(events.filter((e) => e.type === "text").map((e) => e.text).join(""), new RegExp(`kept:q1,q2 heard:${MADE.replace(/[[\].()]/g, "\\$&")}$`));
    assert.equal(out.stopReason, "refusal", "the prompt the turn went on with was refused, the turn's last answer");
    // (fails before: no — a guard the mutation pass asked for) What the first word's cycle spent, as its answer says it
    // (the fake's STEP_USAGE, 10 in), is the turn's: one word queued spends that less.
    const one = await queuedTurn("queuedone", { FAKE_ACP_KEPT_STOP: "refusal" });
    assert.equal(out.usage.input - one.out.usage.input, 10, `${JSON.stringify(out.usage)} against ${JSON.stringify(one.out.usage)}`);
  });

  // (fails before: no — a guard the mutation pass asked for: on an adapter whose cancel in the work queued words run under
  // no probe read, words it took into the running work hold room off until their cycle ends, as before X14c)
  test("words taken into the work on an adapter no probe read for it: no room until their cycle ends, said once", async () => {
    const { out, events, took } = await queuedTurn("joined", { FAKE_ACP_CLAUDE_VERSION: "0.114.0", FAKE_ACP_QUEUE_JOINS: "1" });
    assert.deepEqual(took, [true], "taken into the running work");
    assert.deepEqual(prompts("joined"), ["~queue3 ~holds 150000"], "no `/compact`");
    assert.match(events.filter((e) => e.type === "text").map((e) => e.text).join(""), /heard:and the tests too /);
    assert.equal(out.stopReason, "end_turn");
    assert.deepEqual(events.filter((e) => e.type === "room-unmade"), [{ type: "room-unmade", held: 150_000, line: 80_000, why: "words" }]);
    assert.deepEqual(out.point, { at: 170_000, line: 170_000 }, "the line was not held in it");
  });

  // (fails before: yes — the lead's X14c: room owed and not made was said nowhere, the turn's facts saying Filament made
  // room at its step all the same) Words queued in a `~steps` turn, which Claude runs after it: they wait the turn
  // through, at each of its steps.
  test("words that wait the whole turn: room owed is said once for its reason; the turn ends saying none was made, its facts no step", async () => {
    const calls = join(dir, "waits-calls.jsonl");
    /** @type {Promise<any> | null} */
    let took = null;
    const { out, events } = await stepped(up("waits", { FAKE_ACP_CALLS: calls, FAKE_ACP_CLAUDE_VERSION: "0.117.1" }), {
      line: 170_000,
      moveTo: 80_000,
      chat: "waits",
      first: async ({ steer }) => {
        took = steer.send("~mute and one more");
        await until(() => lines(calls).some((c) => c.method === "queued prompt") || null, "the words queued at the agent");
      },
    });
    assert.equal(await took, "after", "run after the turn's own cycle");
    assert.ok(!prompts("waits").includes("/compact"), prompts("waits").join(" | "));
    assert.deepEqual(events.filter((e) => e.type === "room-unmade"), [{ type: "room-unmade", held: 150_000, line: 80_000, why: "words" }], "once, though both steps found them waiting");
    assert.equal(out.notes.filter((/** @type {string} */ n) => /no room was made at its step: words the person sent wait for it to take them in\. Filament tries again at its next step$/.test(n)).length, 1, out.notes.join("\n"));
    assert.ok(out.notes.some((/** @type {string} */ n) => n.endsWith("'s turn ended past the chat's compaction line with no room made in it (words the person sent wait for it to take them in): Filament checks the line again before the next message")), out.notes.join("\n"));
    assert.deepEqual(out.point, { at: 170_000, line: 170_000 }, "the line was not held in it");
  });

  // (fails before: yes — the review of 12-05: a stop by the turn's own cancel, with no signal (a hang-up, a message that
  // takes its place), had the turn carried on after it)
  test("a stop by the turn's own cancel while the agent compacts ends the turn there too", async () => {
    const gate = join(dir, "hangup-compact");
    const { out } = await stepped(up("hangup", { FAKE_ACP_OWN_COMPACT_GATE: gate }), {
      line: 170_000,
      moveTo: 80_000,
      chat: "hangup",
      during: async () => {
        const live = /** @type {any} */ ([...bridge.turns.values()].find((t) => !t.done));
        await live.cancel();
      },
    });
    assert.equal(out.stopReason, "cancelled");
    assert.deepEqual(prompts("hangup"), ["~steps ~holds 150000", "/compact"], "nothing carried the turn on");
  });
});

describe("through the app: the line moved in the session's settings while its agent's turn runs", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-acp-room-step-app-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    const command = programNamed(root, "claude-agent-acp");
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{ id: "ag", name: "ag", type: "acp", acp: { command, args: [], env: { FAKE_ACP_LOG: join(root, "prompts.jsonl"), FAKE_ACP_CLAUDE: "1", FAKE_ACP_CLAUDE_VERSION: "0.114.0", FAKE_ACP_SESSION_CAPS: "resume,close", FAKE_ACP_OWN_COMPACT: "1", FAKE_ACP_STEP_GATE: join(root, "step") }, cwdDefault: projDir, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  // (fails before: yes — the owner's of 12-05: the line set to 40% mid-turn did not compact, the context growing on)
  test("the agent compacts at its next step, in the same turn; its session, opened before its window was known, keeps none, so its facts say Filament's step and no point of its own", async () => {
    const id = String((await (await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-a", preset: "plain" } })).json()).id);
    /** @param {string} content */
    const say = (content) => shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    const prompts = () => lines(join(root, "prompts.jsonl")).map((p) => String(p.text));
    // Its first turn names its 200,000-token window: the next names 85% of it, which the live session takes once its
    // cache is gone (the lead's X14d); until then Filament holds the line itself.
    const first = await say("one ~holds 1000");
    assert.equal(first.status, 200, await first.clone().text());
    const running = say("~steps ~holds 150000");
    await until(() => prompts().includes("~steps ~holds 150000") || null, "the turn under way");
    const set = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { context: { compaction: { thresholdPercent: 40 } } } } });
    assert.equal(set.status, 200, await set.clone().text());
    writeFileSync(join(root, "step"), "");
    const res = await running;
    assert.equal(res.status, 200, await res.clone().text());
    const sent = prompts();
    assert.deepEqual(sent.slice(-3, -1), ["~steps ~holds 150000", "/compact"]);
    assert.equal(carryOnParts(String(sent.at(-1)))?.[0]?.text, MADE);
    const tr = await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json();
    assert.deepEqual(tr.turns.at(-1)?.facts?.context?.point, { at: null, line: null, step: true });
  });
});

// @ts-check
// HarnessV3-TaskGraph-v2 TG2-D43: your message ends the agent's wait for its sub-agents. A coding agent's wait ended
// only on a message that came while it ran: one queued before it began — sent while the agent decided to wait, or one
// it is yet to read — held the wait to its time, and an agent that takes your words only as its next message waited
// again and again while they sat there. Now a message of yours that waits for the agent ends its wait at once, in the
// words of how it reaches the agent: at its next step, "Filament hands it to you next"; only as its next message, "end
// your reply now". Each ends one wait: a later one answers as before, saying the message still waits. The agent's own
// command, held for the turn's end, ends none, so a wait never spins. The loop's own wait ends at once on a message
// queued before it began (agent-wait.test.js: "a message typed while the model decides to wait ends the wait before it
// starts"): its wait is the loop's, and that test pins it. A team's lead waited so too, until Teams went (the plan's
// p8): its tests are the main agent's now. A plain chat's agent with Filament's tools is handed the message in a tool's
// tail (tool-tail.test.js); one that takes it only as its next message is read here through `reach`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEventBus } from "../src/services/events.js";
import { createRunLog } from "../src/services/runs.js";
import { createLaunchTurn } from "../src/app/agent-launch.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const STEP = "Waited 0 s: the developer sent you a message — Filament hands it to you next.";
const REPLY = "Waited 0 s: the developer sent you a message, and it reaches you only as your next message: end your reply now — Filament's sub-agents keep running, and Filament wakes you with it.";
const STILL = "The developer's message still waits for you: end your reply to read it.";

/**
 * A coding agent's turn over a run log's own mailbox, its sub-agents running: a door whose reports the test holds, and
 * how each message reaches the agent as the test says (`reach`, by its words).
 * @param {(text: string) => "step" | "reply" | null} reachOf
 */
const setUp = (reachOf) => {
  const dir = mkdtempSync(join(tmpdir(), "filament-agent-wait-"));
  const runs = createRunLog({ events: createEventBus(), dataDir: dir, config: () => ({ observability: { runEvents: { persist: false } } }), ops: { record: () => {} } });
  runs.startRun({ id: "agent-1", kind: "coding-agent", meta: { steer: "next" } });
  const mb = runs.mailbox("agent-1");
  /** What waits at the door. @type {any[]} */
  const due = [];
  const door = /** @type {any} */ ({ subagents: {}, inbox: { take: () => due.splice(0), arrival: () => new Promise(() => {}), owed: () => new Promise(() => {}), back: () => {} }, close() {} });
  const reach = (/** @type {any} */ m) => (m.kind === "note" ? reachOf(m.text) : null);
  const turn = createLaunchTurn({ registry: /** @type {any} */ ({}), door, chainId: "c1", emit: () => {}, note: () => {}, mailbox: () => mb, reach, signal: new AbortController().signal, stopSignal: new AbortController().signal });
  /** The developer's message to the agent's run. @param {string} text */
  const say = (text) => {
    const r = runs.steer("agent-1", { kind: "note", text, from: "harness" });
    assert.equal(r.ok, true);
    return /** @type {any} */ (r).message;
  };
  /** The agent's wait, its answer's text. @param {number} seconds */
  const wait = async (seconds) => (await turn.call("wait", { seconds }, { patienceMs: 120_000 })).text;
  const done = () => {
    runs.close();
    removeTreeSync(dir);
  };
  return { turn, mb, due, door, say, wait, done, reach };
};

// (fails before: yes — a message queued before the wait began held it to its time)
test("a message of yours queued before the agent's wait began ends it at once, where the agent takes it at its next step", async () => {
  const t = setUp(() => "step");
  try {
    t.say("Check the docs folder too.");
    const t0 = Date.now();
    const said = await t.wait(30);
    assert.ok(Date.now() - t0 < 2_000, `it waited ${Date.now() - t0} ms of its 30 s`);
    assert.equal(said, STEP);
    // A new one, while it waits, ends it too — as before.
    t.mb.took(/** @type {any} */ (t.mb.peek(() => true)));
    const waiting = t.wait(30);
    t.say("And the tests.");
    assert.equal(await waiting, STEP);
  } finally {
    t.done();
  }
});

// (fails before: yes — the wait said "Filament hands it to you next" of a message that comes only once the reply ends,
// and the next wait held to its time while it sat there)
test("one that reaches the agent only as its next message ends the wait with end your reply now; a second wait holds, and says the message still waits", async () => {
  const t = setUp(() => "reply");
  try {
    t.say("Check the docs folder too.");
    assert.equal(await t.wait(30), REPLY);
    const again = await t.wait(1);
    assert.equal(again, `Waited 1 s and nothing arrived; Filament's sub-agents are still running. Call wait again, or carry on with other work. ${STILL}`);
    // A message that came after it is new: it ends the next wait at once, in its own words.
    const waiting = t.wait(30);
    t.say("And the tests.");
    assert.equal(await waiting, REPLY);
    // Read at last — its reply ended, and Filament handed both over — nothing still waits.
    t.mb.read();
    assert.ok(!(await t.wait(1)).includes(STILL));
  } finally {
    t.done();
  }
});

// (fails before: no — a guard: a held command that ended a wait would spin the agent's waits)
test("the agent's own command, held for the turn's end, never ends a wait, and is no message that still waits", async () => {
  const t = setUp((text) => (text.startsWith("/") ? null : "step"));
  try {
    t.say("/review the diff");
    const said = await t.wait(1);
    assert.equal(said, "Waited 1 s and nothing arrived; Filament's sub-agents are still running. Call wait again, or carry on with other work.");
    assert.ok(!said.includes(STILL));
  } finally {
    t.done();
  }
});

// (fails before: no — a guard: a message that came with a report was said by neither)
test("reports that come with a message are said first, and the message then ends the agent's next wait", async () => {
  const t = setUp(() => "reply");
  try {
    t.due.push({ text: "[Filament: sub-agent sa_1 finished.]", from: "sa_1", description: "Map it", kind: "report", exchange: 0, wrote: false, spentUsd: 0, toolCalls: 1, roundIds: [] });
    t.say("Check the docs folder too.");
    const first = await t.wait(30);
    assert.ok(first.startsWith("Waited 0 s: one message from Filament:\n\n[Filament: sub-agent sa_1 finished.]"), first);
    assert.equal(await t.wait(30), REPLY);
  } finally {
    t.done();
  }
});

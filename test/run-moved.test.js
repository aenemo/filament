// @ts-check
// Each run's move on the feed (services/runs.js `sayMoved`, the `runs` topic's `run-moved`): its start and its end at
// once, and a chat's own turn's standing — its round, its calls, its state, what it asks — at most once each
// RUN_MOVED_MS, as it stands then; never its words, a command's output, nor a sub-agent's calls. A harness page hears
// these in place of every record and operation of the server's (http/events.js), and its left bar reads the runs list
// again as a run comes or goes, a turn's line as it moves (sidebar.js `runMoved`, now-list.js `runMoved`).
// (fails before: yes — no run's move was said: the page read the whole runs list again at every model call's start and
// finish and every operation, a read a second while four agents worked)
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEventBus } from "../src/services/events.js";
import { createRunLog, RUN_MOVED_MS, STANDING_TYPES } from "../src/services/runs.js";
import { FOLD_TYPES } from "../src/ui/harness/lib/now.js";
import { createNow } from "../src/ui/harness/now-list.js";
import { fakeH, fakeDrawIn, textOf } from "./helpers/fake-dom.js";
import { mockTimers } from "./helpers/clock.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/**
 * A run log on its own bus, with what the feed's `runs` topic was said.
 * @param {{ persist?: boolean, dir?: string }} [o]
 */
function logged({ persist = false, dir = mkdtempSync(join(tmpdir(), "filament-run-moved-")) } = {}) {
  const bus = createEventBus();
  /** @type {any[]} */
  const said = [];
  bus.subscribe("runs", (/** @type {any} */ p) => void said.push(p));
  const runs = createRunLog({ events: bus, dataDir: dir, config: () => ({ observability: { runEvents: { persist } } }) });
  return { bus, runs, said, dir, done: () => (runs.close(), removeTreeSync(dir)) };
}

test("a run's start and end are said at once; a turn's standing at most once a beat, as it stands then; its words and output never", (t) => {
  mockTimers(t.mock.timers, { apis: ["setTimeout"] });
  const { bus, runs, said, done } = logged();
  runs.startRun({ id: "t1", kind: "agent-turn", title: "Turn", meta: { chain: "c1" } });
  assert.deepEqual(said, [{ type: "run-moved", id: "t1", kind: "agent-turn", chain: "c1", status: "running", events: 1 }], "its start, at once");
  said.length = 0;
  bus.publish("run:t1", { type: "round-start", round: 1 });
  bus.publish("run:t1", { type: "round-text", round: 1, text: "Looking" });
  bus.publish("run:t1", { type: "tool-start", round: 1, id: "c", name: "bash" });
  bus.publish("run:t1", { type: "tool-output", round: 1, id: "c", text: "…" });
  assert.equal(said.length, 0, "nothing before the beat is over");
  t.mock.timers.tick(RUN_MOVED_MS);
  assert.deepEqual(said, [{ type: "run-moved", id: "t1", kind: "agent-turn", chain: "c1", status: "running", events: 5 }], "once, with its newest count");
  said.length = 0;
  for (let i = 0; i < 50; i++) bus.publish("run:t1", { type: "tool-output", round: 1, id: "c", text: `line ${i}` });
  bus.publish("run:t1", { type: "round-thinking", round: 1, thinking: "…" });
  t.mock.timers.tick(RUN_MOVED_MS * 4);
  assert.equal(said.length, 0, "a command's output and the words move nothing a list of runs draws");
  bus.publish("run:t1", { type: "tool-end", round: 1, id: "c" });
  bus.publish("run:t1", { type: "ask", round: 2, kind: "question", id: "a1", waits: true });
  runs.endRun("t1", { status: "paused" });
  assert.deepEqual(said.map((w) => [w.status, w.events]), [["paused", runs.getRun("t1")?.events]], "a word that waited goes with the end, which is said at once");
  t.mock.timers.tick(RUN_MOVED_MS * 2);
  assert.equal(said.length, 1, "nothing after the end");
  done();
});

test("a sub-agent's run is said at its start and end alone; a run an earlier process left open, as its end is written", async (t) => {
  mockTimers(t.mock.timers, { apis: ["setTimeout"] });
  const { bus, runs, said, done } = logged();
  runs.startRun({ id: "s1", kind: "subagent", title: "Helper", meta: { chain: "c2" } });
  for (const type of STANDING_TYPES) bus.publish("run:s1", { type, round: 1, id: "x" });
  t.mock.timers.tick(RUN_MOVED_MS * 2);
  runs.endRun("s1", { status: "done" });
  assert.deepEqual(said.map((w) => [w.id, w.kind, w.chain, w.status]), [["s1", "subagent", "c2", "running"], ["s1", "subagent", "c2", "done"]]);
  done();
  // A turn whose process ended without its end: the next one writes its end, and says it.
  const first = logged({ persist: true });
  first.runs.startRun({ id: "t9", kind: "agent-turn", title: "Cut", meta: { chain: "c9" } });
  first.bus.publish("run:t9", { type: "round-start", round: 1 });
  await first.runs.close();
  const next = logged({ persist: true, dir: first.dir });
  assert.equal(await next.runs.closeOnDisk("t9", { status: "aborted" }), true);
  assert.deepEqual(next.said.map((w) => [w.id, w.kind, w.chain, w.status]), [["t9", "agent-turn", "c9", "aborted"]]);
  next.done();
});

test("the run log says a turn moved for the events the left bar's Now reads, and the bar reads the list again only as a run comes, goes or changes state", () => {
  assert.deepEqual([...STANDING_TYPES].sort(), [...FOLD_TYPES].sort(), "the run log's standing is what Now's fold reads");
  const bar = readFileSync(new URL("../src/ui/harness/sidebar.js", import.meta.url), "utf8");
  assert.match(bar, /if \(msg\?\.type === "run-moved"\) runMoved\(msg\);/);
  assert.doesNotMatch(bar, /msg\?\.type === "op"|msg\?\.type === "start"|msg\?\.type === "finish"/, "no record or operation reads the list");
  assert.match(bar, /function runMoved\(msg\) \{\n\s+const id = String\(msg\.id \|\| ""\);\n\s+const row = \(state\.runs \|\| \[\]\)\.find\([^\n]*\);\n\s+if \(!row \|\| row\.status !== msg\.status \|\| row\.kind !== msg\.kind\) return void loadRunsSoon\(\);\n\s+void now\.runMoved\(id, Number\(msg\.events\) \|\| 0\);\n\s+\}/);
});

test("Now reads a moved turn's fold alone, from the event it read last, a read at a time; a sub-agent's run or a count it has read, nothing", async () => {
  const t = Date.now();
  /** The addresses asked, and each read's answer, given when the test says. @type {{ url: string, answer: (events: any[]) => void }[]} */
  const reads = [];
  const call = /** @type {any} */ ((/** @type {string} */ url) =>
    url.startsWith("/runs/") ? new Promise((resolve) => reads.push({ url, answer: (events) => resolve({ events }) })) : Promise.resolve({ subagents: [] }));
  const now = createNow({
    h: /** @type {any} */ (fakeH), drawIn: fakeDrawIn, call, chats: () => ({ title: "Ship the parser", project: "app", when: t, unread: false }),
    unread: () => new Set(), holders: () => new Map(), onOpen: () => {}, onSeen: () => {},
  });
  const list = /** @type {any} */ ([
    { id: "r1", kind: "agent-turn", status: "running", startedAt: t, endedAt: null, events: 2, meta: { chain: "c1", model: "opus" } },
    { id: "s1", kind: "subagent", status: "running", startedAt: t, endedAt: null, events: 9, meta: { chain: "c1" } },
  ]);
  const updated = now.update(list);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(reads.map((r) => r.url), ["/runs/r1/events?since=0&limit=240"], "the list's turn, read as the list lands");
  reads.shift()?.answer([{ n: 1, type: "run-start" }, { n: 2, type: "round-start", round: 1 }]);
  await updated;
  // The turn runs a command: the feed says it moved, and its fold is read on from its second event.
  const moved = now.runMoved("r1", 4);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(reads.map((r) => r.url), ["/runs/r1/events?since=2&limit=240"]);
  // It moves twice more while that read is on its way: one read after it, from where it got to.
  const again = [now.runMoved("r1", 5), now.runMoved("r1", 6)];
  reads.shift()?.answer([{ n: 3, type: "round-text", round: 1 }, { n: 4, type: "tool-start", round: 1, id: "c", name: "bash", card: { kind: "bash", command: "npm test" } }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(reads.map((r) => r.url), ["/runs/r1/events?since=4&limit=240"], "the two moves meanwhile: one read");
  reads.shift()?.answer([{ n: 5, type: "tool-output", round: 1, id: "c", text: "ok" }, { n: 6, type: "turn-state", from: "acting", to: "acting" }]);
  await Promise.all([moved, ...again]);
  assert.match(textOf(now.el), /round 1/, "its row says where it stands");
  // A count already read, and a sub-agent's run, read nothing.
  await now.runMoved("r1", 6);
  await now.runMoved("s1", 12);
  await now.runMoved("gone", 3);
  assert.deepEqual(reads, []);
});

test("closed, the log says nothing that waited", () => {
  mockTimers(mock.timers, { apis: ["setTimeout"] });
  try {
    const { bus, runs, said, done } = logged();
    runs.startRun({ id: "t2", kind: "coding-agent", title: "Turn", meta: { chain: "c3" } });
    bus.publish("run:t2", { type: "turn-state", from: "idle", to: "planning" });
    said.length = 0;
    done();
    mock.timers.tick(RUN_MOVED_MS * 2);
    assert.deepEqual(said, []);
  } finally {
    mock.timers.reset();
  }
});

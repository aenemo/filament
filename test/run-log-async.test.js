// @ts-check
// The run files' writer off the server's thread (services/runs.js `toFile`): a run's file is opened, written and its
// big bodies kept through the disk the log is handed, each run's writes in the order its events were numbered, while the
// thread goes on. A held disk call holds the writer alone: the events logged meanwhile wait in the ring, served whole
// from there, and land after it in order; the index the writer keeps of the lines as they land finds a page where a
// fresh read of the file finds it; no line on disk names a body that is not there yet. What waits is read as the file
// will hold it, a key redacted, from the moment it is recorded; and a file that takes no write for long is said, once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEventBus } from "../src/services/events.js";
import { createRunLog, eventJson, RUN_DISK } from "../src/services/runs.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const scratch = () => mkdtempSync(join(tmpdir(), "filament-run-async-"));
const knobs = (/** @type {any} */ over = {}) => () => ({ observability: { runEvents: { persist: true, retentionDays: 7, maxPerRun: 50, keepRuns: 10, ...over } } });

/**
 * The disk the run log writes through (`RUN_DISK`), each call of `name` held until `release`, counted as it is asked.
 * @param {"open" | "writeFile"} name
 */
function holding(name) {
  /** @type {() => void} */
  let open = () => {};
  const gate = new Promise((r) => (open = () => r(undefined)));
  const held = {
    asked: 0,
    released: false,
    release() {
      held.released = true;
      open();
    },
  };
  /** @type {any} */
  const real = RUN_DISK;
  const disk = /** @type {import("../src/services/runs.js").RunDisk} */ ({
    ...RUN_DISK,
    [name]: async (/** @type {any[]} */ ...args) => {
      held.asked++;
      await gate;
      return real[name](...args);
    },
  });
  return { disk, held };
}

/** A run file's lines, parsed; none where there is no file. @param {string} dir @param {string} id */
const linesOf = (dir, id) => {
  const file = join(dir, "runs", `${id}.jsonl`);
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
};

/**
 * The pages a run log and a fresh one over the same folder give from each of `sinces`: what the log found by the index
 * its writer kept, what the fresh one by an index of the file read afresh.
 * @param {any} runs @param {string} dir @param {string} id @param {number[]} sinces @param {number} limit
 */
const pagesBoth = (runs, dir, id, sinces, limit) => {
  const fresh = createRunLog({ events: createEventBus(), dataDir: dir, config: knobs() });
  try {
    return sinces.map((since) => [runs.events(id, { since, limit })?.events, fresh.events(id, { since, limit })?.events]);
  } finally {
    void fresh.close();
  }
};

// (fails before: yes — the log took no disk: it opened its file and wrote each line on the thread (openSync, writeSync),
// so nothing waited on the held open: it was never asked, and the file held all 601 lines before the timer ran)
test("a run's file open held: the thread goes on, the events logged meanwhile are served from the ring and land after it in order, the index's offsets exact", async () => {
  const dir = scratch();
  const bus = createEventBus();
  const { disk, held } = holding("open");
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), disk });
  try {
    runs.startRun({ id: "r", kind: "agent-turn" });
    for (let i = 1; i <= 300; i++) bus.publish("run:r", { type: "tool-output", round: 1, id: "c1", text: `line ${i}` });
    // A timer set as the open is held, and more events while it waits: it fires on time, the open still held.
    const t0 = Date.now();
    const fired = new Promise((r) => setTimeout(() => r(Date.now() - t0), 20));
    for (let i = 301; i <= 600; i++) bus.publish("run:r", { type: "tool-output", round: 1, id: "c1", text: `line ${i}` });
    const late = /** @type {number} */ (await fired) - 20;
    assert.deepEqual([held.asked, held.released], [1, false], "the timer ran while the open was held");
    assert.ok(late < 1000, `on time (${late} ms late)`);
    assert.deepEqual(linesOf(dir, "r"), [], "nothing on disk yet");
    const meanwhile = /** @type {any} */ (runs.events("r", { since: 0, limit: 50000 }));
    assert.deepEqual([meanwhile.gap, meanwhile.events.length], [null, 601], "every event, from the ring: none it holds alone is let go of past maxPerRun");
    assert.deepEqual(
      meanwhile.events.map((/** @type {any} */ e) => e.n),
      Array.from({ length: 601 }, (_, i) => i + 1),
    );
    assert.deepEqual(/** @type {any} */ (runs.events("r", { since: 300, limit: 3 })).events.map((/** @type {any} */ e) => e.text), ["line 300", "line 301", "line 302"]);

    held.release();
    await runs.settled();
    const lines = linesOf(dir, "r");
    assert.deepEqual(
      lines.map((e) => e.n),
      Array.from({ length: 601 }, (_, i) => i + 1),
      "every event on file once, in the order it was numbered",
    );
    assert.deepEqual(lines, meanwhile.events, "as the ring served them");
    assert.equal(/** @type {any} */ (runs.getRun("r")).events, 601);
    // The ring is back to its 50; the rest is read from the file at the offsets the writer noted as its lines landed,
    // across the index's marks (one every 256 lines).
    const sinces = [0, 1, 99, 255, 256, 257, 300, 301, 511, 512, 513, 540];
    for (const [i, [mine, fresh]] of pagesBoth(runs, dir, "r", sinces, 10).entries()) {
      assert.deepEqual(mine, fresh, `from ${sinces[i]}: as a fresh read of the file finds it`);
      assert.deepEqual(
        mine.map((/** @type {any} */ e) => e.n),
        Array.from({ length: 10 }, (_, k) => sinces[i] + k + 1),
      );
    }
    runs.endRun("r");
    await runs.settled();
    assert.deepEqual(linesOf(dir, "r").at(-1)?.type, "run-end", "its end, after them");
  } finally {
    held.release();
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: yes — the log took no disk: it kept the body with writeFileSync and appended the line at once, so the
// held write was never asked and the file held the graph's line and every tick after it before the timer ran)
test("a big body's write held: the events after it wait for it and land after it, the index right; a reader meanwhile gets the whole event, and no line on disk names a body not there", async () => {
  const dir = scratch();
  const bus = createEventBus();
  const { disk, held } = holding("writeFile");
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs({ maxPerRun: 20 }), disk });
  const graph = { pad: "g".repeat(300_000) };
  const body = join(dir, "runs", "bodies", "big", "2.json");
  try {
    runs.startRun({ id: "big", kind: "agent-turn" });
    bus.publish("run:big", { type: "graph", round: 1, graph });
    for (let i = 1; i <= 50; i++) bus.publish("run:big", { type: "tick", i });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual([held.asked, held.released], [1, false], "the body's write asked, and held while the timer ran");
    assert.deepEqual(
      linesOf(dir, "big").map((e) => e.type),
      ["run-start"],
      "the line before it written; the graph's and the ticks' wait for its body",
    );
    assert.equal(existsSync(body), false);
    const all = /** @type {any} */ (runs.events("big", { since: 0, limit: 50000 }));
    assert.deepEqual([all.gap, all.events.length], [null, 52], "every event, the ring past maxPerRun: none it holds alone is let go of");
    assert.deepEqual(all.events[1].graph, graph, "the graph whole, from the body on its way");
    const bare = /** @type {any} */ (runs.events("big", { since: 1, limit: 1, bodies: false })).events[0];
    assert.deepEqual([bare.type, bare.graph, bare.body, bare.truncated > 300_000], ["graph", undefined, true, true], "its envelope where no body is asked for");
    // A reader of the file alone (another process's, a fresh log's) finds the run as far as its file holds it.
    assert.deepEqual(pagesBoth(runs, dir, "big", [0], 100)[0][1]?.map((/** @type {any} */ e) => e.type), ["run-start"]);

    held.release();
    await runs.settled();
    const lines = linesOf(dir, "big");
    assert.deepEqual(
      lines.map((e) => e.n),
      Array.from({ length: 52 }, (_, i) => i + 1),
      "in the order they were numbered: the graph's line, then the ticks",
    );
    assert.deepEqual([lines[1].type, lines[1].body, lines[1].graph], ["graph", true, undefined], "the graph's line names its body");
    assert.deepEqual(JSON.parse(readFileSync(body, "utf8")).graph, graph, "which is there");
    // The ring is back to its 20; the rest is read from the file at the offsets the writer noted.
    const sinces = [0, 1, 2, 3, 10, 25];
    for (const [i, [mine, fresh]] of pagesBoth(runs, dir, "big", sinces, 5).entries()) {
      assert.deepEqual(mine, fresh, `from ${sinces[i]}: as a fresh read of the file finds it`);
      assert.deepEqual(
        mine.map((/** @type {any} */ e) => e.n),
        Array.from({ length: 5 }, (_, k) => sinces[i] + k + 1),
      );
    }
    assert.deepEqual(/** @type {any} */ (runs.events("big", { since: 1, limit: 1 })).events[0].graph, graph, "the graph whole, from its body on disk");
  } finally {
    held.release();
    await runs.close();
    removeTreeSync(dir);
  }
});

const KEY = "Authorization: Bearer sk-ant-api03-verysecretkeyvalue1234567890";
const SECRET = /verysecretkeyvalue/;

// (fails before: yes — the ring held each event as published while its run ran, so the key came back from events() and
// to a viewer; since the file is written off the thread, so did the ended run's last events until their write landed;
// and getRun() and the list kept the title and the end's summary as given while the run stayed in memory)
test("a run is read redacted from the moment each event is recorded — while it runs, and in the hold of its end's write: its events, getRun, the list, a viewer", async () => {
  const dir = scratch();
  const bus = createEventBus();
  const { disk, held } = holding("open");
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), disk });
  /** @type {string[]} */
  const viewed = [];
  const graph = { pad: "g".repeat(300_000), note: KEY };
  /** What every reader is given now, as one text: the run's events whole and as envelopes, its meta, the list, a viewer's. */
  const readers = () => JSON.stringify([runs.events("k", { since: 0, limit: 50000 }), runs.events("k", { since: 0, bodies: false }), runs.getRun("k"), runs.listRuns(), viewed]);
  try {
    runs.startRun({ id: "k", kind: "agent-turn", title: `deploy with ${KEY}` });
    runs.subscribe("k", (e) => void viewed.push(eventJson(e)));
    bus.publish("run:k", { type: "tool-end", round: 1, id: "c1", name: "bash", ok: false, preview: `401 from gateway: ${KEY}` });
    bus.publish("run:k", { type: "graph", round: 1, graph });
    assert.doesNotMatch(readers(), SECRET, "while it runs");
    runs.endRun("k", { status: "error", summary: { error: `the gateway said ${KEY}` } });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual([held.asked, held.released, linesOf(dir, "k")], [1, false, []], "its file's open held: no line of it written, its end's neither");
    const inHold = readers();
    assert.doesNotMatch(inHold, SECRET, "in the hold of its end's write");
    const events = /** @type {any} */ (runs.events("k", { since: 0, limit: 50000 })).events;
    assert.deepEqual(
      events.map((/** @type {any} */ e) => e.type),
      ["run-start", "tool-end", "graph", "run-end"],
    );
    assert.equal(events[1].preview, "401 from gateway: Authorization: Bearer sk-ant-…", "each event there, its key cut");
    assert.deepEqual([events[2].graph.pad.length, events[2].graph.note], [300_000, "Authorization: Bearer sk-ant-…"], "the graph whole, from the body on its way");
    assert.deepEqual([runs.getRun("k")?.title, runs.getRun("k")?.summary], ["deploy with Authorization: Bearer sk-ant-…", { error: "the gateway said Authorization: Bearer sk-ant-…" }]);

    held.release();
    await runs.settled();
    const onDisk = readFileSync(join(dir, "runs", "k.jsonl"), "utf8") + readFileSync(join(dir, "runs", "bodies", "k", "3.json"), "utf8");
    assert.doesNotMatch(onDisk, SECRET, "nor on disk");
    assert.deepEqual(/** @type {any} */ (runs.events("k", { since: 0, limit: 50000 })).events, events, "read from its file as it was read in the hold");
    assert.doesNotMatch(readers(), SECRET);
  } finally {
    held.release();
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: yes — the review of 0.9.87: the log's close waited for its queued writes with no end of its own, and the
// server's stop went on past it at 3 s, the events that had not landed lost with the process and said nowhere)
test("closed over a disk that takes no write: its wait ends at its time, and the log says how many events did not reach their files", async () => {
  const dir = scratch();
  const bus = createEventBus();
  const { disk, held } = holding("open");
  /** @type {string[]} */
  const said = [];
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), disk, log: (level, msg) => void said.push(`${level}: ${msg}`) });
  try {
    runs.startRun({ id: "s", kind: "agent-turn" });
    bus.publish("run:s", { type: "tick", i: 1 });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(held.asked, 1);
    const ended = await Promise.race([runs.close({ waitMs: 1000 }).then(() => "ended"), new Promise((r) => setTimeout(() => r("held"), 5000))]);
    assert.equal(ended, "ended", "the disk holds the stop no longer than its wait");
    assert.deepEqual(
      said.filter((s) => /did not reach their files/.test(s)),
      ["warn: run log: 2 of the runs' events did not reach their files in the 1 s the stop waits for them: the disk took no write. Those runs read as cut off at the last line their files hold."],
    );
  } finally {
    held.release();
    await runs.settled();
    removeTreeSync(dir);
  }
});

// (fails before: yes — nothing said it: a disk that never answered grew the ring with every event, in silence, and
// memory() counted no event waiting)
test("a run's file that takes no write for 30 s is said once in the log, as an event comes; memory() counts what waits", async () => {
  const dir = scratch();
  const bus = createEventBus();
  const { disk, held } = holding("open");
  let clock = 1_000_000;
  /** @type {string[]} */
  const said = [];
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), disk, now: () => clock, log: (level, msg) => void said.push(`${level}: ${msg}`) });
  const waitSaid = () => said.filter((s) => /has taken no write/.test(s));
  try {
    runs.startRun({ id: "w", kind: "agent-turn" });
    bus.publish("run:w", { type: "tick", i: 1 });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual([held.asked, runs.memory().waiting], [1, 2], "the start and the tick, in the write the open holds");
    clock += 29_000;
    bus.publish("run:w", { type: "tick", i: 2 });
    assert.deepEqual(waitSaid(), [], "under 30 s: nothing said");
    clock += 2_000;
    bus.publish("run:w", { type: "tick", i: 3 });
    assert.deepEqual(waitSaid(), ["warn: run log: w's file has taken no write for 31 s: the disk does not answer, and 4 of the run's events wait for it in memory"]);
    clock += 60_000;
    for (let i = 4; i <= 10; i++) bus.publish("run:w", { type: "tick", i });
    assert.deepEqual([waitSaid().length, runs.memory().waiting], [1, 11], "said once; every event since waits, none dropped");
    held.release();
    await runs.settled();
    assert.equal(runs.memory().waiting, 0);
    assert.deepEqual(
      linesOf(dir, "w").map((e) => e.n),
      Array.from({ length: 11 }, (_, i) => i + 1),
      "every one lands, in order",
    );
    assert.equal(waitSaid().length, 1);
  } finally {
    held.release();
    await runs.close();
    removeTreeSync(dir);
  }
});

/** → what `p` gave, or "pending" where it gave nothing within `ms`. @param {Promise<unknown>} p @param {number} ms */
const within = (p, ms) => {
  /** @type {any} */
  let timer;
  return Promise.race([p, new Promise((r) => (timer = setTimeout(() => r("pending"), ms)))]).finally(() => clearTimeout(timer));
};
/** A disk call that fails as `code` says. @param {string} code */
const refused = (code) => async () => {
  throw Object.assign(new Error(`${code}: refused by the test`), { code });
};

// (fails before: yes — the entry a late event made from its ended run's file was let go of by its own making, its writer
// not asked yet: the next late event made it again from the file, which did not hold the first yet, and both were 3)
test("two events after an ended run's end, past keepRuns, the first still on its way: numbered on from its file, none twice", async () => {
  const dir = scratch();
  const bus = createEventBus();
  let clock = 1_000_000;
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), now: () => ++clock });
  try {
    for (let i = 0; i <= 10; i++) {
      runs.startRun({ id: `r${i}`, kind: "agent-turn" });
      runs.endRun(`r${i}`);
    }
    await runs.settled();
    assert.equal(runs.memory().runs, 10, "the oldest left memory");
    bus.publish("run:r0", { type: "note", i: 1 });
    bus.publish("run:r0", { type: "note", i: 2 });
    await runs.settled();
    assert.deepEqual(
      linesOf(dir, "r0").map((e) => [e.n, e.type, e.afterEnd ?? false]),
      [
        [1, "run-start", false],
        [2, "run-end", false],
        [3, "note", true],
        [4, "note", true],
      ],
    );
  } finally {
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: yes — settled() waited for the boot-time sweep, which waits for sweepAfter: here never)
test("settled() is the files' writes, not a sweep that has not begun: a sweepAfter that never settles holds no one", async () => {
  const dir = scratch();
  const bus = createEventBus();
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), sweepAfter: new Promise(() => {}) });
  try {
    runs.startRun({ id: "s", kind: "agent-turn" });
    bus.publish("run:s", { type: "tick" });
    // The boot-time sweep has begun its wait for sweepAfter.
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(await within(runs.settled().then(() => "settled"), 2000), "settled");
    assert.deepEqual(linesOf(dir, "s").map((e) => e.type), ["run-start", "tick"], "its writes done");
  } finally {
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: yes — the ring kept the envelope of an event whose line did not land, its body read from a file no line
// names: once that body went, as the sweep takes one, a read gave the envelope alone)
test("a line that fails after its body was kept: the ring keeps its event whole, whatever becomes of the body", async () => {
  const dir = scratch();
  const bus = createEventBus();
  let failed = 0;
  const disk = /** @type {import("../src/services/runs.js").RunDisk} */ ({
    ...RUN_DISK,
    write: async (/** @type {number} */ fd, /** @type {Buffer} */ buf, /** @type {number} */ at, /** @type {number} */ length) => {
      if (!failed && buf.includes('"type":"graph"')) {
        failed++;
        throw Object.assign(new Error("EIO: i/o error, write"), { code: "EIO" });
      }
      return RUN_DISK.write(fd, buf, at, length);
    },
  });
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), disk });
  const graph = { pad: "g".repeat(300_000) };
  try {
    runs.startRun({ id: "b", kind: "agent-turn" });
    await runs.settled();
    bus.publish("run:b", { type: "graph", round: 1, graph });
    await runs.settled();
    const body = join(dir, "runs", "bodies", "b", "2.json");
    assert.deepEqual([failed, existsSync(body), linesOf(dir, "b").map((e) => e.type)], [1, true, ["run-start"]], "its body kept, its line not");
    rmSync(body);
    const got = /** @type {any} */ (runs.events("b", { since: 1, limit: 1 })).events[0];
    assert.deepEqual([got.type, got.graph], ["graph", graph], "whole, from the ring");
  } finally {
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: yes — closeOnDisk answered from the file's size as a stat read it after the write: a stat the disk
// refused read as no growth, so an end that landed answered false)
test("closeOnDisk answers from whether its end's line landed: a stat the disk refuses after it changes nothing", async () => {
  const dir = scratch();
  const first = createRunLog({ events: createEventBus(), dataDir: dir, config: knobs() });
  first.startRun({ id: "open", kind: "subagent" });
  await first.close();
  const second = createRunLog({ events: createEventBus(), dataDir: dir, config: knobs(), disk: { ...RUN_DISK, stat: refused("EBUSY") } });
  try {
    assert.equal(await second.closeOnDisk("open", { status: "aborted" }), true);
    assert.deepEqual(linesOf(dir, "open").map((e) => e.type), ["run-start", "run-end"]);
  } finally {
    await second.close();
    removeTreeSync(dir);
  }
});

// (fails before: no — a guard: closeOnDisk answers once its end's line is written, not before)
test("closeOnDisk waits for its end's write: held, it has not answered; released, true, the end its file's last line", async () => {
  const dir = scratch();
  const first = createRunLog({ events: createEventBus(), dataDir: dir, config: knobs() });
  first.startRun({ id: "open", kind: "subagent" });
  await first.close();
  const { disk, held } = holding("open");
  const second = createRunLog({ events: createEventBus(), dataDir: dir, config: knobs(), disk });
  try {
    const answer = second.closeOnDisk("open", { status: "aborted" });
    assert.equal(await within(answer, 50), "pending", "its write held");
    assert.deepEqual([held.asked, linesOf(dir, "open").map((e) => e.type)], [1, ["run-start"]]);
    held.release();
    assert.equal(await answer, true);
    assert.deepEqual(linesOf(dir, "open").map((e) => e.type), ["run-start", "run-end"]);
  } finally {
    held.release();
    await second.close();
    removeTreeSync(dir);
  }
});

// (fails before: no — a guard: an ended run whose file has not taken its lines yet stays in memory past keepRuns, its
// ring the one copy of them, and leaves once they land)
test("past keepRuns, ended runs whose lines wait for their files stay in memory, read whole, until the lines land", async () => {
  const dir = scratch();
  const bus = createEventBus();
  const { disk, held } = holding("open");
  let clock = 1_000_000;
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), disk, now: () => ++clock });
  try {
    for (let i = 0; i <= 10; i++) {
      runs.startRun({ id: `r${i}`, kind: "agent-turn" });
      bus.publish(`run:r${i}`, { type: "tick", i });
      runs.endRun(`r${i}`);
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual([held.asked, runs.memory().runs], [11, 11], "none let go of: each one's lines wait");
    assert.deepEqual(/** @type {any} */ (runs.events("r0", { since: 0 })).events.map((/** @type {any} */ e) => e.type), ["run-start", "tick", "run-end"]);
    held.release();
    await runs.settled();
    assert.equal(runs.memory().runs, 10, "the oldest leaves once its file holds it");
    assert.deepEqual(/** @type {any} */ (runs.events("r0", { since: 0 })).events.map((/** @type {any} */ e) => e.type), ["run-start", "tick", "run-end"], "read from its file");
  } finally {
    held.release();
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: no — a guard: three appends that fail in a row leave the run in memory only, said once; nothing more is
// asked of the disk for it, and every event is read whole from its ring, a big one whose body was never written too)
test("three appends that fail leave the run in memory only, said once, its events whole in its ring", async () => {
  const dir = scratch();
  const bus = createEventBus();
  let writes = 0;
  /** @type {string[]} */
  const said = [];
  const disk = /** @type {import("../src/services/runs.js").RunDisk} */ ({
    ...RUN_DISK,
    write: async () => {
      writes++;
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    },
  });
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), disk, log: (level, msg) => void said.push(`${level}: ${msg}`) });
  const graph = { pad: "g".repeat(300_000) };
  try {
    runs.startRun({ id: "f", kind: "agent-turn" });
    await runs.settled();
    bus.publish("run:f", { type: "tick", i: 1 });
    await runs.settled();
    // The third write fails with the graph's behind it.
    bus.publish("run:f", { type: "tick", i: 2 });
    await Promise.resolve();
    bus.publish("run:f", { type: "graph", round: 1, graph });
    await runs.settled();
    bus.publish("run:f", { type: "tick", i: 3 });
    await runs.settled();
    assert.equal(writes, 3, "nothing asked of the disk after the third");
    assert.equal(said.filter((s) => /f could not be appended .*this run stays in memory only/.test(s)).length, 1, said.join("\n"));
    const events = /** @type {any} */ (runs.events("f", { since: 0 })).events;
    assert.deepEqual(events.map((/** @type {any} */ e) => e.type), ["run-start", "tick", "tick", "graph", "tick"]);
    assert.deepEqual(events[3].graph, graph, "whole");
    assert.deepEqual([runs.memory().waiting, existsSync(join(dir, "runs", "bodies", "f", "4.json"))], [0, false]);
  } finally {
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: no — a guard: the offsets the writer notes as lines land, over many writes of one held file and a body
// among them, find each page where a fresh read of the file finds it)
test("offsets across several writes of a held file, a body among them: each page where a fresh read finds it", async () => {
  const dir = scratch();
  const bus = createEventBus();
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs() });
  try {
    runs.startRun({ id: "o", kind: "agent-turn" });
    let i = 0;
    for (let w = 0; w < 6; w++) {
      for (let k = 0; k < 70; k++) bus.publish("run:o", { type: "tick", i: ++i, pad: "p".repeat(w * 10) });
      if (w === 2) bus.publish("run:o", { type: "graph", round: 1, graph: { pad: "g".repeat(300_000) } });
      await runs.settled();
    }
    const last = /** @type {any} */ (runs.getRun("o")).events;
    assert.equal(last, 422);
    const sinces = [0, 1, 69, 70, 71, 140, 210, 211, 212, 255, 256, 257, 300, 400, last - 5];
    for (const [j, [mine, fresh]] of pagesBoth(runs, dir, "o", sinces, 10).entries()) {
      assert.deepEqual(mine, fresh, `from ${sinces[j]}: as a fresh read of the file finds it`);
      assert.deepEqual(
        mine.map((/** @type {any} */ e) => e.n),
        Array.from({ length: Math.min(10, last - sinces[j]) }, (_, k) => sinces[j] + k + 1),
      );
    }
  } finally {
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: yes — a payload that would not serialise was counted as the disk's failure: three of them left the run
// in memory only, its later events on no file, and the ring held each as published)
test("an event whose payload will not serialise is read and filed as its envelope, said once; the disk failed at nothing", async () => {
  const dir = scratch();
  const bus = createEventBus();
  /** @type {string[]} */
  const said = [];
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs(), log: (level, msg) => void said.push(`${level}: ${msg}`) });
  try {
    runs.startRun({ id: "u", kind: "agent-turn" });
    for (let i = 1; i <= 3; i++) bus.publish("run:u", { type: "tool-end", round: 1, id: `c${i}`, name: "probe", size: BigInt(i), preview: KEY });
    bus.publish("run:u", { type: "tick" });
    const read = /** @type {any} */ (runs.events("u", { since: 0 })).events;
    assert.doesNotMatch(JSON.stringify(read, (_k, v) => (typeof v === "bigint" ? `${v}n` : v)), SECRET, "nor its words, as it is published");
    await runs.settled();
    const lines = linesOf(dir, "u");
    assert.deepEqual(
      lines.map((e) => [e.n, e.type, e.id ?? null, e.unkept ?? false]),
      [
        [1, "run-start", null, false],
        [2, "tool-end", "c1", true],
        [3, "tool-end", "c2", true],
        [4, "tool-end", "c3", true],
        [5, "tick", null, false],
      ],
    );
    assert.deepEqual(read, lines, "read as it is filed");
    assert.deepEqual(
      [said.filter((s) => /kept as its envelope alone/.test(s)).length, said.filter((s) => /could not be/.test(s))],
      [1, []],
      said.join("\n"),
    );
  } finally {
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: yes — the redaction cut a quoted secret at its escaped quote and left JSON that would not parse: the
// event was then read as published, its secret whole)
test("a secret whose value holds an escaped quote is redacted whole: never read raw, the event whole around it", async () => {
  const dir = scratch();
  const bus = createEventBus();
  const runs = createRunLog({ events: bus, dataDir: dir, config: knobs() });
  try {
    runs.startRun({ id: "q", kind: "agent-turn" });
    bus.publish("run:q", { type: "tool-start", round: 1, id: "c1", name: "login", input: { user: "me", password: 'a"verysecretkeyvalue' } });
    const read = /** @type {any} */ (runs.events("q", { since: 1 })).events[0];
    assert.deepEqual([read.type, read.input], ["tool-start", { user: "me", password: "[redacted]" }]);
    await runs.settled();
    assert.deepEqual(linesOf(dir, "q")[1].input, { user: "me", password: "[redacted]" }, "filed so");
  } finally {
    await runs.close();
    removeTreeSync(dir);
  }
});

// (fails before: yes — getRun and the list gave the run's meta and parent as the producer gave them while it stayed in
// memory; only its title and its end's summary were redacted)
test("a run's meta and parent are read redacted from its start: getRun, the list", async () => {
  const dir = scratch();
  const runs = createRunLog({ events: createEventBus(), dataDir: dir, config: knobs() });
  try {
    runs.startRun({ id: "m", kind: "agent-turn", parentId: `p ${KEY}`, meta: { chain: "c1", note: KEY } });
    assert.doesNotMatch(JSON.stringify([runs.getRun("m"), runs.listRuns()]), SECRET);
    assert.deepEqual(/** @type {any} */ (runs.getRun("m")).meta, { chain: "c1", note: "Authorization: Bearer sk-ant-…" });
  } finally {
    await runs.close();
    removeTreeSync(dir);
  }
});

// @ts-check
// The composer's speed gauge reads the figure the tray reads (the owner's of 12-19: "the tps showing inside the tray
// widget seems more accurate … composer pill showing totally wrong one and is not updating"): the model call in
// flight's speed while it writes (services/records.js `writingRate`), said on its turn's run as `speed`.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageStore } from "../src/services/records.js";
import { speedOnRuns } from "../src/app/live-speed.js";
import { startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** A model call that streams 40 characters every 50 ms for 400 ms, its progress as the store says it. @param {UsageStore} store @param {any} meta */
const streamed = async (store, meta) => {
  const rec = store.start(meta);
  store.firstByte(rec);
  for (let i = 1; i <= 8; i++) {
    store.progress(rec, { outChars: 40 * i });
    await sleep(50);
  }
  return rec;
};

describe("a model call's speed", () => {
  // (fails before: yes — the progress said no speed: the composer's gauge measured one of its own, which counted what the
  // stream never showed and went wrong)
  test("its progress says its speed while it writes, the figure the tray reads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-live-speed-"));
    const store = new UsageStore({ dataDir: dir, options: {} });
    /** @type {any[]} */
    const said = [];
    store.on("event", (e) => e.type === "progress" && said.push(e));
    try {
      const rec = await streamed(store, { model: "m", source: "agent-tick" });
      // The throttle says what it held back once its second ends.
      await until(() => said.length >= 2 && said.at(-1).tps > 0, "a figure said");
      const live = store.live().find((r) => r.id === rec.id);
      assert.equal(said[0].tps, null, "before a quarter second of writing: none");
      assert.equal(said.at(-1).tps, live?.liveTpsWriting, "the live list's own figure");
      assert.ok(said.at(-1).tps > 100 && said.at(-1).tps < 300, `about 200 tokens a second: ${said.at(-1).tps}`);
    } finally {
      await removeDirs(dir);
    }
  });

  // (fails before: yes — no run heard a speed; and the review of 12-19: a figure the same as the last went unsaid, so on
  // a steady stream the gauge read the model as not writing)
  test("said on the run of its turn — a loop's call on its turn's, a coding agent's turn record on its own — each figure as it streams, the same as the last or not; never a run that is not open", () => {
    /** @type {[string, any][]} */
    const sent = [];
    const runs = { getRun: (/** @type {string} */ id) => (id === "t1" ? { endedAt: null } : id === "old" ? { endedAt: 5 } : null) };
    const hear = speedOnRuns(runs, { publish: (topic, payload) => sent.push([topic, payload]) });
    const progress = (/** @type {any} */ record, /** @type {any} */ tps) => hear({ type: "progress", record, quietMs: 0, tps });
    progress({ id: "c1", agentOf: "t1" }, 52.34);
    progress({ id: "c1", agentOf: "t1" }, 52.3);
    progress({ id: "c2", agentOf: "t1" }, null);
    progress({ id: "c2", agentOf: "t1" }, 0);
    hear({ type: "first-byte", record: { id: "c3", agentOf: "t1" } });
    progress({ id: "x" }, 40);
    progress({ id: "c4", agentOf: "old" }, 40);
    // A coding agent's turn record is its run.
    progress({ id: "t1" }, 60);
    assert.deepEqual(sent, [["run:t1", { type: "speed", tps: 52.3 }], ["run:t1", { type: "speed", tps: 52.3 }], ["run:t1", { type: "speed", tps: 60 }]], "each figure, on an open run alone");
  });

  // (fails before: yes — nothing said it on the run)
  test("Filament says it on the running turn's run, as a page following the run hears it", async () => {
    const shim = await startApp({});
    try {
      const app = /** @type {any} */ (shim.app);
      app.runs.startRun({ id: "turn-speed", kind: "agent-turn" });
      await streamed(app.usage, { model: "m", source: "agent-tick", agentOf: "turn-speed" });
      const speeds = await until(() => {
        const s = app.runs.events("turn-speed").events.filter((/** @type {any} */ e) => e.type === "speed");
        return s.length ? s : null;
      }, "the run's speed");
      assert.ok(speeds.at(-1).tps > 0, JSON.stringify(speeds));
    } finally {
      await shim.stop();
    }
  });
});

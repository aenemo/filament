// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { mockTimers } from "./helpers/clock.js";
import { withSummaryClock } from "../src/core/summary-clock.js";

test("a summary's clock resets on each chunk and stops only a silent writer", async t => {
  mockTimers(t.mock.timers, { apis: ["setTimeout"] });
  const stop = new AbortController();
  const states = [];
  const stalled = withSummaryClock(stop.signal, async (signal, received) => {
    for (let n = 0; n < 4; n++) {
      t.mock.timers.tick(80_000);
      states.push(signal.aborted);
      received();
    }
    t.mock.timers.tick(90_000);
    states.push(signal.aborted);
    return "partial";
  });
  await assert.rejects(stalled, /no data for 90 seconds/);
  assert.deepEqual(states, [false, false, false, false, true]);
  assert.equal(stop.signal.aborted, false);
  assert.equal(await withSummaryClock(stop.signal, async () => "fallback"), "fallback");
  stop.abort(new Error("stopped by the developer"));
  await assert.rejects(withSummaryClock(stop.signal, async () => assert.fail()), /stopped by the developer/);
});

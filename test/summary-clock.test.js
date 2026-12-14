// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { mockTimers } from "./helpers/clock.js";
import { withSummaryClock } from "../src/core/summary-clock.js";
import { withRetries } from "../src/core/retry.js";
import { summaryAttempt } from "../src/app/internal-call.js";

test("the writer's idle limit omits queue and retry waits and starts fresh on each attempt", async t => {
  mockTimers(t.mock.timers, { apis: ["setTimeout"] });
  const states = /** @type {boolean[]} */ ([]);
  const queue = /** @type {boolean[]} */ ([]);
  let attempts = 0;
  const result = withRetries(() => summaryAttempt(async ({ signal, onQueue, onBytes }) => {
    attempts++;
    onQueue?.(/** @type {any} */ ({ words: "queued" }));
    t.mock.timers.tick(180000);
    states.push(!!signal?.aborted);
    onQueue?.(null);
    t.mock.timers.tick(80000);
    onBytes?.();
    t.mock.timers.tick(80000);
    states.push(!!signal?.aborted);
    return { ok: attempts === 2, status: attempts === 1 ? 429 : 200, shouldRetry: attempts === 1, json: {}, id: null, upstream: "busy", retryAfter: 120 };
  }, { body: {}, onQueue: q => queue.push(!!q) }, 90000), {
    onWait: w => { if (w) queueMicrotask(() => t.mock.timers.tick(w.waitMs)); },
  });
  assert.equal((await result).r.ok, true);
  assert.deepEqual(states, [false, false, false, false]);
  assert.deepEqual(queue, [true, false, true, false]);
});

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

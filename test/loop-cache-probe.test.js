// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { promptCache } from "./helpers/prompt-cache.js";
import { invalidAt, signed, text, use } from "./helpers/loop-wire.js";
import { cacheProbe, probeResult } from "./helpers/cache-probe.js";

test("the cache probe reports a refusal without exposing the provider's words", () => {
  const row = probeResult(400, { error: { message: "messages.5.content.0: private diagnostic, first at messages.2.content.1" } });
  assert.deepEqual(row, { status: 400, refused: true, pointer: ["messages.5.content.0", "messages.2.content.1"], cacheRead: 0, cacheWrite: 0 });
  const malformed = probeResult(200, { usage: { cache_read_input_tokens: "private", cache_creation_input_tokens: -1 } });
  assert.deepEqual(malformed, { status: 200, refused: false, pointer: [], cacheRead: 0, cacheWrite: 0 });
});

test("a refusal stops the probe at the first paid attempt", async () => {
  const rows = [];
  let calls = 0;
  await assert.rejects(cacheProbe("claude-sonnet-4-6", async () => {
    calls++;
    return { status: 400, json: { error: { message: "messages.3.content.0: private diagnostic" } } };
  }, row => rows.push(row)), /Provider refused/);
  assert.equal(calls, 1);
  assert.deepEqual(rows, [{ request: 1, stage: "wake", status: 400, refused: true, pointer: ["messages.3.content.0"], cacheRead: 0, cacheWrite: 0 }]);
});

for (const issue of ["unsigned", "bad count", "extra tool"]) test("the cache probe stops before another request after " + issue, async () => {
  const cache = promptCache();
  let calls = 0;
  await assert.rejects(cacheProbe("claude-sonnet-4-6", async body => {
    const { read, write } = cache(body);
    const n = ++calls;
    const out = signed(body.messages, n <= 2 || (n === 3 && issue === "extra tool")
      ? use("probe" + n, "read", { path: n === 1 ? "three.txt" : "a.txt" }) : text());
    if (issue === "unsigned" && n === 2) out.json.content.shift();
    Object.assign(out.json.usage, { cache_creation_input_tokens: write, cache_read_input_tokens: issue === "bad count" && n === 3 ? "private" : read });
    return { status: 200, json: out.json };
  }, () => {}), issue === "unsigned" ? /signed/ : issue === "bad count" ? /cache counts/ : /without tools/);
  assert.equal(calls, issue === "unsigned" ? 2 : 3);
});

for (const miss of [false, true]) test(miss ? "a partial hit after restart fails the probe" :
  "the isolated probe crosses a real in-turn fold, restart and warm start with a local transport", async () => {
  const cache = promptCache();
  const seen = [];
  const rows = [];
  const run = cacheProbe("claude-sonnet-4-6", async body => {
    assert.equal(body.model, "claude-sonnet-4-6");
    assert.equal(invalidAt(body.messages), -1);
    assert.ok(["adaptive", "enabled"].includes(body.thinking?.type));
    const { read, write } = cache(body);
    const n = seen.push(body);
    const out = signed(body.messages, n <= 2 ? use("probe" + n, "read", { path: n === 1 ? "three.txt" : "a.txt" }) : text());
    Object.assign(out.json.usage, { cache_creation_input_tokens: write, cache_read_input_tokens: read - Number(miss && n === 4) });
    return { status: 200, json: out.json };
  }, row => rows.push(row));
  if (miss) await assert.rejects(run, /missed part/);
  else await run;
  assert.equal(seen.length, 4);
  assert.equal(rows.length, seen.length);
  assert.ok(rows.every(r => r.status === 200 && !r.refused));
  assert.equal(rows[3].cacheRead, rows[2].cacheRead + rows[2].cacheWrite - Number(miss));
  assert.ok(rows[3].cacheRead > 0);
});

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
    const out = signed(body, n <= 2 || (n === 3 && issue === "extra tool")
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
    assert.equal(invalidAt(body), -1);
    assert.ok(["adaptive", "enabled"].includes(body.thinking?.type));
    const { read, write } = cache(body);
    const n = seen.push(body);
    const out = signed(body, n <= 2 ? use("probe" + n, "read", { path: n === 1 ? "three.txt" : "a.txt" }) : text());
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

// (fails before: yes — R2/X13: the renewed briefing led the system, and the request after the fold read nothing)
test("the probe fails where the request after the fold reads nothing from cache", async () => {
  const cache = promptCache();
  let n = 0;
  await assert.rejects(cacheProbe("claude-sonnet-4-6", async body => {
    const { read, write } = cache(body);
    n++;
    const out = signed(body, n <= 2 ? use("probe" + n, "read", { path: n === 1 ? "three.txt" : "a.txt" }) : text());
    Object.assign(out.json.usage, { cache_creation_input_tokens: write + (n === 2 ? read : 0), cache_read_input_tokens: n === 2 ? 0 : read });
    return { status: 200, json: out.json };
  }, () => {}), /read nothing from cache/);
  assert.equal(n, 2, "it stops at the request after the fold");
});

for (const [model, thinking] of [["claude-fable-5-2", "adaptive"], ["claude-sonnet-4-5", "enabled"]]) {
  for (const refuses of [false, true]) test(model + " in-turn retry probe reports " + (refuses ? "a missing thinking refusal" : "acceptance"), async () => {
    const calls = [], rows = [];
    const run = cacheProbe(model, async body => {
      calls.push(body);
      assert.equal(body.thinking.type, thinking);
      if (thinking === "enabled") assert.ok(body.thinking.budget_tokens > 0);
      if (calls.length === 1) return { status: 200, json: signed(body, use("one")).json };
      assert.equal(calls.length, 2);
      assert.deepEqual(body.messages.at(-2).content.map(b => b.type), ["tool_use"]);
      assert.equal(body.messages.at(-1).content[0].tool_use_id, "one");
      if (refuses) return { status: 400, json: { error: { message: "messages.1.content.0: Expected thinking or redacted_thinking, but found tool_use. private information" } } };
      return { status: 200, json: signed(body, text()).json };
    }, row => rows.push(row), { retry: true });
    if (refuses) await assert.rejects(run, /expected thinking/);
    else await run;
    assert.deepEqual(rows.map(r => r.stage), ["read", "retry"]);
    assert.equal(rows[1].refused, refuses);
    assert.equal(rows[1].expectedThinking, refuses);
    assert.equal(rows[1].thinking, thinking);
    assert.doesNotMatch(JSON.stringify(rows), /private|tool_use|alpha/);
  });
}

test("the in-turn retry probe stops after a wrong tool, before any second transport call", async () => {
  let seen = 0;
  await assert.rejects(cacheProbe("claude-fable-5-2", async body => {
    seen++;
    return { status: 200, json: signed(body, use("one", "read", { path: "wrong.txt" })).json };
  }, () => {}, { retry: true }), /read of a\.txt/);
  assert.equal(seen, 1);
});

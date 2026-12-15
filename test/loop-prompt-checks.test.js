// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { text, use, signed, wireChat, ticks } from "./helpers/loop-wire.js";

for (const api of ["anthropic", "openai", "responses"]) {
  test(`a loop turn compares the actual ${api} request to the last accepted send across restart`, () => wireChat({
    configure: cfg => {
      if (api !== "anthropic") Object.assign(cfg.upstreams[0], { type: "openai", wireApi: api === "responses" ? "responses" : "chat-completions" });
      cfg.observability.storeBodies = "none";
    },
  }, async chat => {
    const sent = await chat.send("first private string");
    const first = ticks(chat).at(-1);
    const check = first?.promptChecks?.at(-1);
    assert.equal(check?.wire, api);
    assert.equal(check.previous, null);
    assert.equal(first.promptCheckFailed, undefined);
    assert.equal(check.unexplained, 0);
    assert.equal(check.messages, (sent.input || sent.messages).length);
    assert.equal(check.toolsChars, JSON.stringify(sent.tools).length);
    assert.ok(check.systemChars > 0);
    assert.equal(first.shapedBody, undefined);
    await chat.restart();
    await chat.send("second private string");
    const next = ticks(chat).at(-1).promptChecks.at(-1);
    assert.equal(next.previous, first.id);
    assert.deepEqual(next.changes, []);
    assert.equal(next.unexplained, 0);
    assert.equal(next.draftMismatch, undefined);
    assert.doesNotMatch(JSON.stringify(next), /private string|MODEL ANSWER/);
  }));
}

test("a rounds fold cannot explain a changed message before the current opening", async () => {
  let step = 0;
  await wireChat({
    answer: (body) => {
      const { messages, system } = body;
      if (JSON.stringify(system).includes("compaction summaries") || JSON.stringify(messages.at(-1)).includes("this turn has reached the compaction line"))
        return signed(body, text("<summary>Read a.txt.</summary>"));
      if (++step < 4) return signed(body, use("read" + step));
      if (step === 4) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 99999 tokens > 5000 maximum" } } };
      return signed(body, text());
    },
  }, async chat => {
    /** @type {any[]} */
    const messages = [{ role: "user", content: [text("previous question")] }];
    for (let i = 0; i < 7; i++) {
      messages.push({ role: "assistant", content: [use("old" + i)] });
      messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: "old" + i, content: "older result ".repeat(50) }] });
    }
    messages.push({ role: "assistant", content: [text()] }, { role: "user", content: [text("read the file again")] });
    const response = await chat.app.house("/v1/messages", { model: "agent/brain-model", max_tokens: 200, messages },
      { "x-filament-cwd": chat.root, "x-session-id": "outside-fold" });
    assert.equal(response.status, 200, await response.text());
    const check = ticks(chat).at(-1).promptChecks.at(-1);
    assert.ok(check.changes.some(c => c.event === "rounds"), JSON.stringify(check.changes));
    const earlier = check.changes.find(c => c.at === "messages.2.content.0");
    assert.ok(earlier, JSON.stringify(check.changes));
    assert.equal(earlier.event, "cleared");
    assert.equal(check.unexplained, 0);
  });
});

for (const attributed of [false, true]) test("a worker's round never replaces its parent's accepted prompt" +
  (attributed ? " even with the parent's turn ID" : ""), () => wireChat({
  answer: (body, n) => n === 1 ? signed(body, use("worker", "agent", {
    description: "Check a fixture", prompt: "Summarize the sample", context: "fork", run_in_background: false,
  })) : signed(body, text()),
}, async chat => {
  const { archive, id } = chat;
  // Exercise a memory adapter that also returns the launching turn as the worker's turn.
  let linked = false;
  if (attributed) {
    const memory = chat.app.app.memory;
    const prepare = memory.prepare.bind(memory);
    memory.prepare = async (...args) => {
      const prep = await prepare(...args);
      if (!prep?.launchTurn || !args[0]?.headers?.["x-filament-subagent"]) return prep;
      linked = true;
      return { ...prep, turn: prep.launchTurn };
    };
  }
  const keep = archive.keepPrompt.bind(archive);
  const saved = [];
  archive.keepPrompt = (chain, window, prompt) => {
    saved.push([chain, window, prompt.id]);
    keep(chain, window, prompt);
  };
  await chat.send("consult a helper");
  assert.equal(linked, attributed);
  assert.equal(chat.rounds.length, 3);
  assert.match(JSON.stringify(chat.rounds[1].messages), /from here on you are a sub-agent/);
  const [first, , last] = ticks(chat);
  assert.deepEqual(saved, [[id, "harness", first.id], [id, "harness", last.id]]);
  assert.equal(archive.lastPrompt(id, "harness").id, last.id);
  await chat.send("and next");
  const check = ticks(chat).at(-1).promptChecks.at(-1);
  assert.equal(check.previous, last.id);
  assert.equal(check.changed, 0);
}));

test("every round is measured, including an unaccepted request that must never become the baseline", () => wireChat({
  answer: (body, i) => i === 1 ? signed(body, use("read1")) :
    i === 2 ? { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation." } } } :
      signed(body, text()),
}, async chat => {
  await chat.send("read a.txt");
  const rows = ticks(chat);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].status, "error");
  for (const row of rows.slice(1)) assert.equal(row.promptChecks?.at(-1).previous, rows[0].id);
  assert.equal(rows[2].promptChecks.at(-1).messages, 3);
}));

test("a failed provider and the provider that answered each have a comparison on the same record", () => wireChat({
  configure: cfg => {
    cfg.rules.resilience.failover = true;
    cfg.upstreams.push({ ...cfg.upstreams[0], id: "backup", name: "backup" });
    cfg.routes[0].fallbacks = [{ upstream: "backup", upstreamModel: "brain-backup" }];
  },
  answer: (body, i) => i === 1
    ? { status: 503, json: { type: "error", error: { type: "overloaded_error", message: "overloaded" } } }
    : signed(body, text()),
}, async chat => {
  await chat.send("answer on the second provider");
  const tick = ticks(chat).at(-1);
  assert.deepEqual(tick.promptChecks.map(c => [c.previous, c.provider]), [[null, "m"], [null, "backup"]]);
  const kept = chat.archive.lastPrompt(chat.id, "harness");
  assert.equal(kept.id, tick.id);
  assert.equal(kept.provider, "backup");
  assert.equal(kept.model, "brain-backup");
}));

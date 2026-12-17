// @ts-check
// #9 (reviewer-report.md): the thinking a turn asks rides every one of its requests unchanged, as long as its settings
// hold — a change of it writes the provider's cached conversation again. A round near the window had its reply's room
// clamped under the thinking budget and went without thinking; a max_tokens edit that clamps the budget, and a budget a
// switch at the next step brings, went on the record as unexplained.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { requestHistory } from "../src/app/agent/request-history.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { thinkingLine } from "../src/app/sessions/compaction.js";
import { compose } from "../src/app/sessions/compose.js";
import { resolveSettings } from "../src/services/session-settings.js";
import { replyHeadroom, THINKING_MIN } from "../src/core/tokens.js";
import { signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";

const toolUse = (/** @type {string} */ id) => ({ type: "tool_use", id, name: "read", input: { path: `${id}.txt` } });
const reply = (/** @type {any[]} */ content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 0, output_tokens: 5 } }, id: null });
const sink = () => ({ blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } });
const THINKS = { type: "enabled", budget_tokens: 4000 };

/**
 * One turn of the loop that reads `reads` files of some thousand tokens each, on a 12,000-token window whose line is at
 * 85%, thinking on a 4,000-token budget. @param {{ reads?: number, fixed?: number, promptHistory?: any }} o
 */
async function run({ reads = 9, fixed = 0, promptHistory = undefined }) {
  /** @type {any[]} */
  const bodies = [];
  let n = 0;
  let summaries = 0;
  const out = await runAgentTurn(/** @type {any} */ ({
    model: "m", messages: [{ role: "user", content: [{ type: "text", text: "read them all" }] }], system: "s",
    tools: toolSetFor({ delegateRead: false }), modeNow: () => "edit", root: tmpdir(), readerModel: "",
    maxTokens: 8000, thinking: THINKS,
    call: async (/** @type {any} */ c) => {
      bodies.push(structuredClone(c.body));
      return ++n <= reads ? reply([toolUse(`r${n}`)]) : reply([{ type: "text", text: "Done." }]);
    },
    costOf: () => 0, runHand: async () => "words ".repeat(700), delegateRead: null, mailbox: { read: () => [] },
    permissions: null, tree: null, onEvent: () => {}, previewChars: 0, sink: sink(), signal: null, resume: null,
    ...(promptHistory ? { promptHistory } : {}),
    compact: {
      usable: 10_200, window: 12_000, target: 5_100, source: "operator", fixed, factor: null,
      summarize: async () => { summaries++; return { text: "SUMMARY-OF-THE-READS", by: "m" }; },
    },
  }));
  return { out, bodies, summaries };
}

// (fails before: yes — the rounds past 8,000 of the 12,000 had their reply's room clamped to 4,000 or less, at or under
// the budget, and went without thinking: the provider wrote the whole conversation again)
test("a turn that nears its window keeps its thinking on every round: the line makes room first", async () => {
  const { out, bodies, summaries } = await run({});
  assert.equal(out.status, "done");
  for (const b of bodies) {
    assert.deepEqual(b.thinking, THINKS, `every round thinks as the turn asks (max_tokens ${b.max_tokens})`);
    assert.ok(b.max_tokens > THINKS.budget_tokens, "and leaves room past the budget for the answer");
  }
  assert.ok(summaries >= 1, "the line made room");
});

test("the line a thinking request compacts at leaves the window room for the budget, the reply floor and the fit's headroom", () => {
  assert.equal(thinkingLine(170_000, 200_000, 16_000), 170_000, "the line set, where past it there is room");
  assert.equal(thinkingLine(85_000, 100_000, 16_000), 100_000 - 16_000 - THINKING_MIN - replyHeadroom(100_000));
  assert.equal(thinkingLine(85_000, 100_000, 0), 85_000, "no budget, the line set");
  assert.equal(thinkingLine(85_000, 0, 16_000), 85_000, "no window known, the line set");
  assert.equal(thinkingLine(17_000, 20_000, 16_000), 3_000, "never under the lowest line the slider takes");
});

// (fails before: yes — the round went without thinking and nothing said why: the record called it unexplained)
test("where no room can be made, a round goes without thinking and the record and the notes say the window's why", async () => {
  /** @type {boolean[]} */
  const said = [];
  const { out, bodies } = await run({ reads: 1, fixed: 9_000, promptHistory: { thinkingRoom: (/** @type {boolean} */ off) => said.push(off) } });
  assert.equal(out.status, "done");
  assert.ok(bodies.every((b) => !b.thinking), "the window leaves no room for the budget");
  assert.deepEqual(said, bodies.map(() => true));
  assert.match(String(out.notes), /without thinking: the window leaves .* under its 4,000-token thinking budget/);
});

/** A finished turn that read a big file. @param {number} n */
const bigTurn = (n) => ({
  turnId: 100 + n, n, meta: {},
  user: { role: "user", content: [{ type: "text", text: `turn ${n}` }] },
  work: [
    { role: "assistant", content: [{ type: "tool_use", id: `t${n}`, name: "read", input: { path: `f${n}.txt` } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: `t${n}`, content: "x".repeat(24_000) }] },
  ],
  final: { role: "assistant", content: [{ type: "text", text: `Turn ${n} done.` }] },
});

// (fails before: yes — the composer set a loop turn's budget to what the room left, another every turn the history grew)
test("near the window the composer clamps max_tokens and leaves a loop turn's thinking as its settings say", async () => {
  const settings = resolveSettings({ session: { model: { thinking: { budget: 8000 } } } }).effective;
  const args = { turns: [bigTurn(1), bigTurn(2)], settings, newUser: { role: "user", content: [{ type: "text", text: "go on" }] }, model: "m", window: 20_000, maxTokens: 16_000 };
  const loop = await compose({ ...args, native: { model: "m", upstream: "local" } });
  assert.ok(loop.body.max_tokens <= 8000, `the reply's room clamped to what the window leaves: ${loop.body.max_tokens}`);
  assert.deepEqual(loop.body.thinking, { type: "enabled", budget_tokens: 8000 }, "each round weighs its own room");
  assert.equal(loop.report.overLine, true, "the line, lowered for the budget, says to make room first");
  const sent = await compose(args);
  assert.ok(sent.body.thinking.budget_tokens < sent.body.max_tokens, "a body sent as composed keeps the budget under max_tokens");
});

/** One request of the watch, as the pipeline inspects it, accepted. */
function send(/** @type {any} */ watch, /** @type {string} */ id, /** @type {any} */ body) {
  const row = /** @type {any} */ ({ id, upstream: "local", upstreamModel: "test" });
  watch.sending(body)(row, body, "anthropic", JSON.stringify(body));
  watch.accepted(id);
  return row.promptChecks.at(-1);
}
const body = (/** @type {any} */ thinking) => ({ system: [{ type: "text", text: "s" }], tools: [], messages: [{ role: "user", content: "go" }], ...(thinking ? { thinking } : {}) });

test("the record: a round without the turn's thinking for want of room is the window's, and so is its return", () => {
  const watch = requestHistory({ parent: {}, scope: { head: 0, budget: 4000 } });
  send(watch, "one", body(THINKS));
  watch.thinkingRoom(true);
  assert.deepEqual(send(watch, "two", body(null)).changes.map((/** @type {any} */ c) => [c.at, c.event]), [["thinking", "window"]]);
  assert.equal(send(watch, "three", body(null)).changed, 0, "the rounds after it go as it went");
  watch.thinkingRoom(false);
  assert.deepEqual(send(watch, "four", body(THINKS)).changes.map((/** @type {any} */ c) => [c.at, c.event]), [["thinking", "window"]]);
  const other = requestHistory({ parent: {}, scope: { head: 0, budget: 4000 } });
  send(other, "one", body(THINKS));
  assert.equal(send(other, "two", body(null)).unexplained, 1, "a change nobody said is still unexplained");
});

/** The changes of every request the chat sent, at the thinking setting. @param {any} chat */
const atThinking = (chat) => ticks(chat).flatMap((r) => r.promptChecks || []).flatMap((c) => c.changes).filter((c) => c.at === "thinking").map((c) => c.event);

// (fails before: yes — the reviewer's 9a: the composer clamped the budget under the new max_tokens, and the record's
// scope held no max_tokens to explain it)
test("a max_tokens edit that clamps the thinking budget is the reasoning's change on the record", async () => {
  await wireChat({ strict: true, settings: { model: { thinking: { budget: 8000, keepInHistory: true } } } }, async (chat) => {
    assert.equal((await chat.send("first")).thinking?.budget_tokens, 8000);
    const r = await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch: { model: { maxTokens: 4000 } } } });
    assert.equal(r.status, 200);
    const second = await chat.send("second");
    assert.ok(second.thinking?.budget_tokens < 4000, `the budget clamped under max_tokens: ${JSON.stringify(second.thinking)}`);
    assert.deepEqual(atThinking(chat), ["effort"]);
  });
});

// (fails before: yes — the reviewer's 9b: the switch took the new budget and told the record only the level)
test("a budget a switch at the next step brings is the reasoning's change on the record", async () => {
  let change = async () => {};
  await wireChat({
    strict: true,
    settings: { model: { thinking: { budget: 4000, keepInHistory: true } } },
    configure(cfg) { cfg.upstreams[0].pricing["brain-model"].windows = [100_000, 200_000]; },
    async answer(body, n) {
      if (n === 2) {
        await change();
        return signed(body, use("step"));
      }
      return signed(body, text());
    },
  }, async (chat) => {
    change = async () => {
      const patch = { model: { window: 100_000, thinking: { budget: 8000, keepInHistory: true } } };
      assert.equal((await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch } })).status, 200);
      const pending = (await (await chat.app.api(chat.api + "/switch")).json()).switch.pending;
      assert.equal((await chat.app.api(chat.api + "/switch", { method: "POST", body: { when: "step", id: pending.id } })).status, 200);
    };
    await chat.send("first");
    await chat.send("second");
    assert.deepEqual(chat.rounds.map((b) => b.thinking?.budget_tokens), [4000, 4000, 8000]);
    assert.deepEqual(atThinking(chat), ["effort"]);
  });
});

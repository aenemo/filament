// @ts-check
// A turn's ratio — what the provider counted over Filament's estimate at the factor then learned — is kept with that
// factor (the P0 handoff's `relearn` hazard). Where no count of the history stands (a rewrite, a fold, the loop's own
// rounds), the estimate is scaled at the factor the ratio was learned at, and the ratio carried into the turn is said
// again at the factor in force; a ratio is banded as what it says of the plain estimate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { compose } from "../src/app/sessions/compose.js";
import { contextRatio } from "../src/core/tokens.js";
import { resolveSettings } from "../src/services/session-settings.js";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";

const words = (/** @type {string} */ mark, /** @type {number} */ n) => `${mark} ${"lorem ipsum dolor sit amet consectetur ".repeat(n)}`;

// (fails before: yes — a ratio was banded as it stood: 0.2 learned at ×2.27, 0.45 of the plain estimate, read as 1)
test("a ratio is banded by what it says of the plain estimate", () => {
  assert.equal(contextRatio(0.2, 2.27), 0.2, "0.45 of the plain estimate");
  assert.equal(contextRatio(0.2), 1, "a fifth of it");
  assert.equal(contextRatio(1.5, 2.27), 1, "over three times it");
  assert.equal(contextRatio(1.5, null), 1.5);
  assert.equal(contextRatio(undefined, 2.27), 1);
});

/** A finished turn: a question and its answer, each some 1,500 tokens. @param {number} n */
const turnOf = (n) => ({
  turnId: 100 + n,
  n,
  user: { role: "user", content: [{ type: "text", text: words(`turn ${n}:`, 250) }] },
  work: [],
  final: { role: "assistant", content: [{ type: "text", text: words(`answer ${n}:`, 250) }] },
  meta: /** @type {any} */ ({}),
});
const NEW = { role: "user", content: [{ type: "text", text: "and then?" }] };

// (fails before: yes — the ratio turn 1 learned at the plain estimate scaled the estimate at ×2.27 learned since, and
// went on into the loop as it was)
test("where no count of the history stands, a ratio scales the estimate at its own factor, and is said again at today's", async () => {
  const native = { model: "m", upstream: "local" };
  const turns = [1, 2].map(turnOf);
  const input = { turns, model: "agent/m", newUser: NEW, window: 1_000_000, fixed: 500, settings: resolveSettings({ session: {} }).effective, native };
  /** @param {number | null} factor */
  const whole = async (factor) => {
    const { report } = await compose({ ...input, factor });
    return { whole: report.sentTokens + report.fixedTokens, ratio: report.contextRatio ?? null };
  };
  const plain = (await whole(null)).whole;
  const high = (await whole(2.27)).whole;
  assert.ok(high > plain * 2, `${high} against ${plain}`);
  // A receipt of another history than this one (rewritten since): its ratio stands, its count does not.
  const receipt = (/** @type {number} */ ratio, /** @type {number | null} */ factor) => ({ ...native, prefix: "another history", reply: "another reply", input: 50_000, output: 0, ratio, factor });

  // Learned at the plain estimate, the factor ×2.27 since.
  turns[1].meta = { facts: { context: { receipt: receipt(1.3, null) } } };
  const rose = await whole(2.27);
  assert.ok(Math.abs(rose.whole - plain * 1.3) <= 1, `scaled at the plain estimate: ${rose.whole} against ${plain} × 1.3`);
  assert.ok(Math.abs(Number(rose.ratio) - (plain * 1.3) / high) < 1e-9, `the ratio said at ×2.27: ${rose.ratio}`);

  // Learned at ×2.27, and still ×2.27: 0.45 of the plain estimate stands.
  turns[1].meta = { facts: { context: { receipt: receipt(0.2, 2.27) } } };
  const same = await whole(2.27);
  assert.ok(Math.abs(same.whole - high * 0.2) <= 1, `${same.whole} against ${high} × 0.2`);
  assert.equal(same.ratio, 0.2);
});

const reply = (/** @type {any[]} */ content, /** @type {number} */ input) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: input, output_tokens: 5 } }, id: null });
const sink = () => ({ blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } });

/** What the loop holds the conversation at as its first round starts, given what compose handed it. @param {Record<string, any>} compact */
async function firstHeld(compact) {
  /** @type {any[]} */
  const seen = [];
  const out = await runAgentTurn(/** @type {any} */ ({
    model: "m", system: "s", tools: toolSetFor({ delegateRead: false }), modeNow: () => "edit", root: tmpdir(), readerModel: "", maxTokens: 100,
    costOf: () => 0, delegateRead: null, mailbox: { read: () => [] }, permissions: null, tree: null, previewChars: 0, sink: sink(), signal: null, resume: null,
    messages: [
      { role: "user", content: [{ type: "text", text: "turn 1" }] },
      { role: "assistant", content: [{ type: "text", text: words("EARLIER", 600) }] },
      { role: "user", content: [{ type: "text", text: "and now?" }] },
    ],
    call: async () => reply([{ type: "text", text: "Done." }], 1000),
    runHand: async () => "",
    onEvent: (/** @type {any} */ e) => seen.push(e),
    compact: { usable: 10_000_000, window: 20_000_000, target: 5_000_000, source: "operator", fixed: 0, summarize: async () => ({ text: "S", by: "m" }), ...compact },
  }));
  assert.equal(out.status, "done", JSON.stringify(out.error || out.notes));
  return Number(seen.find((e) => e.type === "round-start")?.context);
}

// (fails before: yes — the loop banded the ratio compose handed it as it stood, and started the turn at 1)
test("the loop starts a turn at the ratio compose hands it, banded with its factor", async () => {
  const unscaled = await firstHeld({ factor: 2.27 });
  const scaled = await firstHeld({ factor: 2.27, ratio: 0.2 });
  assert.ok(unscaled > 0 && Math.abs(scaled - unscaled * 0.2) <= 1, `${scaled} against ${unscaled} × 0.2`);
});

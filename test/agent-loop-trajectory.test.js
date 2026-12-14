// @ts-check
// HarnessV2 D7: whatever way a turn ends, what the loop hands the archive — `work` then `final` — must be a valid
// conversation: roles alternating from the developer's message, every tool_use answered, the final the reply that
// closed the turn. The loop is driven directly here with a scripted model call and no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { profileFor } from "../src/app/agent/profile.js";
import { memoryToolDefs, recallToolDef } from "../src/app/memory-tools.js";
import { CLEARED_TEXT, trajectoryProblem } from "../src/app/sessions/shapes.js";
import { SummaryRefusal } from "../src/core/failure.js";
import { REPORT_CHARS } from "../src/core/fold.js";
import { roundsLead, ROUNDS_LINE } from "../src/app/sessions/compaction.js";
import { estimateBodyTokens, estimateTokens } from "../src/core/tokens.js";

const toolUse = (id, name, input) => ({ type: "tool_use", id, name, input });
const reply = (content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 0, output_tokens: 5 } }, id: null });
// The LoopSink contract in full: `count` feeds the round-start's blocksBefore for card placement.
const sink = { blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } };

/** @param {Partial<import("../src/app/agent/loop.js").LoopArgs>} over */
const args = (over) =>
  /** @type {import("../src/app/agent/loop.js").LoopArgs} */ ({
    model: "m",
    messages: [{ role: "user", content: "go" }],
    system: "s",
    // The offered set is the loop's contract (a tool it did not offer is answered, never run), so the scripted
    // model's calls name tools from the real set — mode-invariant since the gate took over.
    tools: toolSetFor({ delegateRead: false }),
    modeNow: () => "edit",
    root: tmpdir(),
    readerModel: "",
    maxTokens: 100,
    call: async () => reply([{ type: "text", text: "Done." }]),
    costOf: () => 0,
    runHand: async (name) => `${name} ran`,
    delegateRead: null,
    mailbox: { read: () => [] },
    permissions: null,
    tree: null,
    onEvent: () => {},
    previewChars: 0,
    sink,
    signal: null,
    resume: null,
    ...over,
  });

/** The turn as the archive would hold it, checked as a conversation. */
const archived = (out, user = { role: "user", content: "go" }) =>
  trajectoryProblem({ turnId: 1, n: 1, user, work: out.work, final: { role: "assistant", content: out.final }, meta: {} });

test("done: the rounds are the work, the closing reply alone is the final", async () => {
  let n = 0;
  const out = await runAgentTurn(args({
    call: async () => (++n === 1 ? reply([{ type: "text", text: "Reading." }, toolUse("r1", "read", { path: "a.txt" })]) : reply([{ type: "text", text: "Done." }])),
  }));
  assert.equal(out.status, "done");
  assert.deepEqual(out.work.map((m) => m.role), ["assistant", "user"]);
  assert.deepEqual(out.work[0].content.map((b) => b.type), ["text", "tool_use"]);
  assert.equal(out.work[1].content[0].tool_use_id, "r1");
  assert.deepEqual(out.final, [{ type: "text", text: "Done." }], "the first round's words are in the work, not repeated in the final");
  assert.equal(archived(out), null);
});

test("a stop heard while the model decided answers the reply's calls with 'Not run' so no tool_use is left open", async () => {
  let reads = 0;
  const out = await runAgentTurn(args({
    call: async () => reply([toolUse("r1", "read", { path: "a.txt" }), toolUse("r2", "read", { path: "b.txt" })]),
    mailbox: { read: () => (++reads === 1 ? [{ kind: "stop", text: "enough" }] : []) },
  }));
  assert.equal(out.status, "stopped");
  assert.deepEqual(out.work.map((m) => m.role), ["assistant", "user"]);
  assert.deepEqual(out.work[1].content.map((b) => [b.tool_use_id, b.is_error]), [["r1", true], ["r2", true]]);
  assert.match(out.work[1].content[0].content, /Not run: the developer stopped the turn/);
  assert.equal(out.final.length, 1);
  assert.match(out.final[0].text, /the developer stopped this turn/);
  assert.equal(archived(out), null);
});

test("a resumed turn stopped at the gate: the answered call's result and 'Not run' for the rest close the parked reply", async () => {
  const parked = { role: "assistant", content: [toolUse("c1", "bash", { command: "echo hi" }), toolUse("r2", "read", { path: "a.txt" })] };
  let reads = 0;
  const out = await runAgentTurn(args({
    messages: [{ role: "user", content: "go" }, parked, { role: "user", content: "yes" }],
    mailbox: { read: () => (++reads === 1 ? [{ kind: "stop", text: "enough" }] : []) },
    resume: {
      answer: "yes",
      allow: true,
      paused: { kind: "permission", convo: [{ role: "user", content: "go" }, parked], results: [], pending: parked.content[0], remaining: [parked.content[1]], round: 1, plan: null, root: tmpdir(), readerModel: "", heard: [], baseLen: 1, workFrom: 1 },
    },
  }));
  assert.equal(out.status, "stopped");
  assert.deepEqual(out.work.map((m) => m.role), ["assistant", "user"], "the parked reply, then one message answering both of its calls");
  assert.equal(out.work[0], parked);
  const results = out.work[1].content;
  assert.deepEqual(results.map((b) => b.tool_use_id), ["c1", "r2"]);
  assert.equal(results[0].content, "bash ran", "the developer's yes ran the pending command");
  assert.match(results[1].content, /Not run: the developer stopped the turn/);
  assert.equal(archived(out, { role: "user", content: "yes" }), null);
});

test("a pause: the parked reply is the last work message and the question is the final (the caller parks the reply with the pause)", async () => {
  const out = await runAgentTurn(args({
    // A command that does more than read: in Edit mode one that only reads runs without asking (HarnessV3-Launch LD-D11).
    call: async () => reply([{ type: "text", text: "I need a command." }, toolUse("c1", "bash", { command: "npm test" })]),
  }));
  assert.equal(out.status, "paused");
  assert.ok(out.pause);
  assert.equal(out.work.length, 1);
  assert.equal(out.work[0].role, "assistant");
  assert.match(out.final[0].text, /May I run this command\? `npm test`/);
  // agent/turn.js drops the dangling reply from the archived work (it is parked with the pause), leaving user + final.
  assert.equal(trajectoryProblem({ turnId: 1, n: 1, user: { role: "user", content: "go" }, work: [], final: { role: "assistant", content: out.final }, meta: {} }), null);
});

test("a receipt includes cache reads, writes and the reply, with only new results estimated", async () => {
  const starts = /** @type {any[]} */ ([]);
  const calls = /** @type {any[]} */ ([]);
  const out = await runAgentTurn(args({
    maxTokens: 8000,
    compact: { usable: 30000, window: 32000, fixed: 350, target: 15000, source: "operator", summarize: async () => ({ text: "", by: "" }) },
    onEvent: e => { if (e.type === "round-start") starts.push(e); },
    call: async ({ body }) => {
      calls.push(structuredClone(body));
      if (calls.length === 2) return { ...reply([]), json: { content: [{ type: "text", text: "Done." }], usage: { input_tokens: 27100, output_tokens: 5 } } };
      const usage = { input_tokens: 100, cache_read_input_tokens: 25000, cache_creation_input_tokens: 1000, output_tokens: 50 };
      return { ...reply([]), json: { content: [toolUse("r", "read", { path: "f" })], usage } };
    },
    runHand: async () => "small",
  }));
  assert.equal(out.status, "done");
  assert.equal(starts.length, 2);
  const extra = estimateBodyTokens({ messages: calls[1].messages.slice(-1) });
  assert.equal(starts[1].context, 26150 + extra);
  assert.equal(calls[1].max_tokens, 32000 - starts[1].context);
  assert.equal(out.totals.contextTokens, 27100);
});

const sizedText = (/** @type {number} */ n) => "w".repeat(Math.ceil(n * 10000 / estimateTokens("w".repeat(10000))));

for (const bias of [1, 1.07]) test(`a cut without text or calls reweighs the report delivered on its last tool result (bias ${bias})`, async () => {
  const calls = /** @type {any[]} */ ([]);
  const starts = /** @type {number[]} */ ([]);
  const report = sizedText(bias === 1 ? 20000 : 120000);
  let due = false;
  const memoryTools = [...memoryToolDefs("anthropic"), recallToolDef("anthropic")];
  const tools = toolSetFor({ delegateRead: false });
  const toolWeight = estimateTokens(JSON.stringify([...tools, ...memoryTools]));
  const system = sizedText(25000 - toolWeight);
  const profile = profileFor({ routes: [], upstreams: [], rules: {} }, {
    model: "m", tools, memoryTools, system, maxTokens: 100, thinking: null, window: { tokens: 200000, source: "operator" }, chatTtl: null,
  });
  const actual = (/** @type {any[]} */ messages) => Math.round((estimateTokens(system) + toolWeight + estimateBodyTokens({ messages })) * bias);
  const out = await runAgentTurn(args({
    profile: () => profile,
    messages: [{ role: "user", content: sizedText(5000) }],
    compact: { usable: 170000, window: 200000, fixed: profile.fixed, target: 80000, source: "operator", summarize: async () => ({ text: "", by: "" }) },
    onEvent: e => { if (e.type === "round-start") starts.push(e.context); },
    inbox: /** @type {any} */ ({
      hold: () => null,
      owed: () => null,
      take: () => {
        if (!due) return [];
        due = false;
        return [{ kind: "report", text: report, from: "worker", description: "findings", spentUsd: 0, toolCalls: 0, roundIds: [] }];
      },
    }),
    call: async ({ body }) => {
      calls.push(body.messages.slice());
      if (calls.length === 1) return reply([toolUse("r", "read", { path: "file" })]);
      if (calls.length === 3) return reply([{ type: "text", text: "Done." }]);
      due = true;
      const usage = { input_tokens: actual(body.messages), output_tokens: 100 };
      return { ...reply([]), json: { content: [], stop_reason: "max_tokens", usage } };
    },
  }));
  assert.equal(out.status, "done", JSON.stringify(out.error));
  assert.equal(calls.length, 3);
  assert.ok(calls[2].at(-1).content.at(-1).text === report);
  const count = actual(calls[2]);
  if (bias === 1) assert.equal(starts[2], count);
  assert.ok(Math.abs(starts[2] - count) < count * 0.05, `after rewrite: ${starts[2]} estimated, ${count} counted`);
  assert.notEqual(calls[1].at(-1), calls[2].at(-1));
  assert.equal(calls[1].at(-1).content.length, 1);
});

for (const window of [128000, 200000, 1000000]) {
  for (const scenario of ["together", "no hand", "unavailable", "recovers"]) {
    test(`the ${window} window holds its line with memory and tools: ${scenario}`, async () => {
      const usable = Math.floor(window * 0.85), fixed = 40000;
      const failures = scenario === "unavailable" ? Infinity : scenario === "recovers" ? 3 : 0;
      const old = sizedText(usable * (scenario === "no hand" ? 0.5 : Math.min(0.5, 0.76 - fixed / usable)));
      const chunk = sizedText(usable * 0.024);
      const starts = /** @type {number[]} */ ([]);
      const attempts = /** @type {number[]} */ ([]);
      const folds = /** @type {any[]} */ ([]);
      let hands = 0;
      const out = await runAgentTurn(args({
        messages: [{ role: "user", content: "earlier" }, { role: "assistant", content: old },
          { role: "user", content: "go\n<filament-memory kind=\"turn\">" + sizedText(1200) + "</filament-memory>" }],
        compact: {
          window, usable, fixed, target: usable / 2, source: "operator",
          earlier: scenario === "no hand" ? null : async () => {
            hands++;
            return { fromTurn: 1, toTurn: 1, method: "summary", note: "summary", history: [{ role: "user", content: "old" }, { role: "assistant", content: "Done." }] };
          },
          summarize: async () => {
            attempts.push(starts.length);
            if (attempts.length <= failures) throw new Error("writer unavailable");
            return { text: "Progress.", by: "m" };
          },
        },
        call: async ({ body }) => {
          const n = starts.length + 1;
          const input = fixed + estimateBodyTokens(body);
          starts.push(input);
          const blocks = n > 100 ? [{ type: "text", text: "Done." }]
            : scenario === "unavailable" ? [toolUse("r" + n, "read", { path: "a.txt" })]
            : [toolUse("w" + n, "write", { path: "a.txt", content: chunk })];
          const r = reply(blocks);
          r.json.usage = { input_tokens: input, output_tokens: estimateBodyTokens({ messages: [{ role: "assistant", content: blocks }] }) };
          return r;
        },
        runHand: async () => scenario === "unavailable" ? chunk : "written",
        onEvent: (e) => { if (e.type === "compaction" && e.toRound) folds.push(e); },
      }));
      const growth = starts[1] - starts[0];
      assert.equal(out.status, "done", JSON.stringify({ attempts, last: starts.at(-1) }));
      assert.equal(hands, scenario === "no hand" ? 0 : 1);
      assert.ok(attempts.length > 0 && attempts.length <= 1 + 100 * growth / (usable / 10), JSON.stringify(attempts));
      if (scenario === "recovers") assert.ok(attempts.length >= 4);
      if (scenario !== "unavailable") assert.ok(folds.length >= 2);
      assert.ok(Math.max(...starts) <= window);
      // During a writer outage, write inputs cannot be cleared. Each failed attempt can cost another tenth.
      const normally = scenario === "recovers" ? starts.slice(attempts[3]) : starts;
      const allowance = scenario === "no hand" ? usable / 10 : 0;
      assert.ok(Math.max(...normally) <= usable + allowance + growth, JSON.stringify({ peak: Math.max(...normally), usable, growth, attempts }));
      if (scenario === "recovers") {
        for (let i = 1; i <= 3; i++) {
          const peak = Math.max(...starts.slice(attempts[i - 1], attempts[i]));
          assert.ok(peak <= Math.max(usable, starts[attempts[i - 1]]) + usable / 10 + growth);
        }
      }
      for (const fold of folds) assert.ok(fold.tokensAfter < fold.tokensBefore);
    });
  }
}

for (const self of [false, true]) test("only the oldest replaceable result needed for room is cleared after a refusal" + (self ? " in a worker" : ""), async () => {
  const tools = ["ask", "agent", "envelope", "skill", "filament_memory_search", "read", "grep", "read"];
  const work = tools.flatMap((name, i) => [
    { role: "assistant", content: [toolUse("t" + i, name, {})] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t" + i, content: name + i + sizedText(1400) }] },
  ]);
  const events = /** @type {any[]} */ ([]);
  const out = await runAgentTurn(args({
    goesOn: { work, round: tools.length },
    compact: { ...writer([]), self, usable: 20000, window: 50000, target: 10000, fixed: 20500 - estimateBodyTokens({ messages: work }),
      summarize: async () => { throw new SummaryRefusal({ category: "declined" }, "r"); } },
    onEvent: (e) => { if (e.type === "compaction") events.push(e); },
  }));
  assert.equal(out.status, "done");
  assert.deepEqual(events.map(e => e.result), ["refused", "cleared"]);
  assert.equal(events[1].cleared, 1);
  assert.ok(events[1].tokensAfter < 20000);
  for (const [i, original] of work.entries()) {
    if (i === 11) assert.equal(out.work[i].content[0].content, CLEARED_TEXT);
    else assert.deepEqual(out.work[i], original, "preserve " + tools[Math.floor(i / 2)]);
  }
});

for (const archive of [true, false]) test("a local fold keeps the answer, report, letter and skill in order" + (archive ? " with recall" : " without recall"), async () => {
  const keep = [
    ["ask_user", "Use Postgres 17, never SQLite. " + "a".repeat(300)],
    ["agent", "Review found a schema mismatch. " + "b".repeat(2400)],
    ["envelope", "Wait for the migration. " + "c".repeat(500)],
    ["skill", "Read the schema before editing. " + "d".repeat(REPORT_CHARS) + "ARCHIVED-TAIL"],
  ];
  const calls = [...keep, ["read", "LARGE-READ-" + sizedText(700)], ["write", "LARGE-WRITE-" + sizedText(700)], ["read", "newest"]];
  const work = calls.flatMap(([name, content], i) => [
    { role: "assistant", content: [toolUse("t" + i, name, name === "write" ? { path: "output", content: sizedText(23000) } : { path: "input" })] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t" + i, content }] },
  ]);
  let saved = "", next = "";
  const out = await runAgentTurn(args({
    goesOn: { work, round: calls.length },
    compact: { ...writer([]), usable: 20000, target: 10000, window: 50000, fixed: 1000,
      keepRounds: archive ? async text => { saved = text; return "87654321"; } : null,
      summarize: async () => { throw new SummaryRefusal({ category: "declined" }, "r"); } },
    call: async ({ body }) => {
      next = body.messages[2].content[0].text;
      assert.ok(1000 + estimateBodyTokens(body) < 20000);
      return reply([{ type: "text", text: "done" }]);
    },
  }));
  assert.equal(out.status, "done");
  let at = -1;
  for (const [name, content] of keep) {
    const index = next.indexOf(content.slice(0, REPORT_CHARS));
    assert.ok(index > at, name);
    at = index;
  }
  assert.match(next, /read input.*KB[\s\S]*write output.*KB/);
  assert.doesNotMatch(next, /LARGE-READ-|LARGE-WRITE-|ARCHIVED-TAIL/);
  assert.equal(saved.includes("ARCHIVED-TAIL"), archive);
  assert.equal(next.includes("r:87654321"), archive);
});

test("a clear that cannot bring the request under the line changes nothing and reports once", async () => {
  const events = /** @type {any[]} */ ([]);
  const bodies = /** @type {any[]} */ ([]);
  const out = await runAgentTurn(args({
    call: reading({ to: 8 }, bodies),
    runHand: async () => sizedText(900),
    compact: { ...writer([]), usable: 20000, window: 40000, target: 10000, fixed: 19600,
      summarize: async () => { throw new SummaryRefusal({ category: "declined" }, "r"); } },
    onEvent: (e) => { if (e.type === "compaction") events.push(e); },
  }));
  assert.equal(out.status, "done");
  assert.equal(events.filter(e => e.result === "held").length, 1);
  assert.equal(events.filter(e => e.result === "refused").length, 1);
  assert.equal(events.filter(e => e.result === "cleared").length, 0);
  assert.ok(!JSON.stringify(bodies).includes(CLEARED_TEXT));
});

for (const archive of [true, false]) test("a fold too small to buy one more round leaves the request intact" + (archive ? " with recall" : " without recall"), async () => {
  const events = /** @type {any[]} */ ([]);
  let calls = 0, saves = 0;
  const out = await runAgentTurn(args({
    compact: { ...writer([]), usable: 20000, window: 30000, target: 10000, fixed: 16600,
      blockedWriter: () => true,
      keepRounds: archive ? async () => { saves++; return "12345678"; } : null },
    call: async () => reply(++calls > 2 ? [{ type: "text", text: "Done." }]
      : [toolUse("w" + calls, "write", { path: "file", content: sizedText(calls === 1 ? 900 : 2600) })]),
    onEvent: e => { if (e.type === "compaction") events.push(e); },
  }));
  assert.equal(out.status, "done");
  assert.deepEqual(events.map(e => e.method || e.result), ["held"]);
  assert.equal(saves, 0);
  assert.deepEqual(answered({ messages: out.work }), ["w1", "w2"]);
});

test("a local fold counts what comes back with it before rewriting cached work", async () => {
  const events = /** @type {any[]} */ ([]);
  let calls = 0, attached = 0;
  const out = await runAgentTurn(args({
    compact: { ...writer([]), usable: 20000, window: 30000, target: 10000, fixed: 14000,
      blockedWriter: () => true,
      reattach: () => {
        attached++;
        return { text: sizedText(1600), files: [], plan: false, graph: false };
      } },
    call: async () => reply(++calls > 2 ? [{ type: "text", text: "Done." }]
      : [toolUse("w" + calls, "write", { path: "file", content: sizedText(calls === 1 ? 3700 : 2600) })]),
    onEvent: e => { if (e.type === "compaction" || e.type === "compacting") events.push(e); },
  }));
  assert.equal(out.status, "done");
  assert.equal(attached, 1);
  assert.deepEqual(events.map(e => e.method || e.result), ["held"]);
  assert.deepEqual(answered({ messages: out.work }), ["w1", "w2"]);
});

for (const store of ["saved", "absent", "failed", "empty"]) test(`a declined writer cannot fill the window with previous folds of long replies (store ${store})`, async () => {
  const fixed = 40000, chunk = sizedText(2600);
  const counts = /** @type {number[]} */ ([]), saved = /** @type {string[]} */ ([]), folds = /** @type {any[]} */ ([]);
  let tries = 0;
  const out = await runAgentTurn(args({
    compact: { window: 128000, usable: 108800, fixed, target: 54400, source: "operator",
      keepRounds: store === "absent" ? null : async text => {
        if (store === "failed") throw new Error("storage unavailable");
        if (store === "empty") return "";
        saved.push(text);
        return String(saved.length).padStart(8, "0");
      },
      summarize: async () => { tries++; throw new SummaryRefusal({ category: "declined" }, "r"); } },
    call: async ({ body }) => {
      const n = counts.push(fixed + estimateBodyTokens(body));
      if (n > 1) assert.ok(answered(body).includes("r" + (n - 1)), "the last round is still whole");
      if (store !== "saved") {
        const sent = JSON.stringify(body.messages);
        for (let i = 1; i < n; i++) assert.ok(sent.includes("Reading file " + i + ". " + chunk), `missing reply ${i} in request ${n}`);
        assert.doesNotMatch(sent, /filament_recall/);
      }
      const blocks = n > 160 ? [{ type: "text", text: "Done." }] : [
        { type: "text", text: "Reading file " + n + ". " + chunk },
        toolUse("r" + n, "read", { path: "file" + n }),
      ];
      const r = reply(blocks);
      r.json.usage = { input_tokens: counts[n - 1], output_tokens: estimateBodyTokens({ messages: [{ role: "assistant", content: blocks }] }) };
      return r;
    },
    runHand: async () => "read",
    onEvent: e => { if (e.type === "compaction" && e.method === "fold") folds.push(e); },
  }));
  const peak = Math.max(...counts);
  if (store !== "saved") {
    assert.ok(folds.every(e => !e.saved && e.summary.includes(chunk)), "no shortened reply without a saved original");
    assert.ok(folds.length <= 1 && folds.every(e => e.tokensBefore > 128000 && e.tokensAfter <= 128000));
    assert.equal(out.status, "stopped");
    assert.equal(tries, 1);
    assert.equal(JSON.stringify(out.work).split(chunk).length - 1, counts.length, "every reply remains in the turn");
    return;
  }
  assert.equal(out.status, "done", JSON.stringify({ peak, tries, calls: counts.length, folds: folds.length }));
  assert.deepEqual([counts.length, tries, saved.length], [161, 1, folds.length]);
  assert.ok(peak < 115000 && folds.length > 4);
  assert.ok(folds.every(e => estimateTokens(e.summary) <= 13600 && !e.summary.includes(chunk)));
  const reachable = new Set();
  const follow = (/** @type {string} */ text) => {
    for (const [, ref] of text.matchAll(/r:(\d{8})/g)) if (!reachable.has(ref)) {
      reachable.add(ref);
      follow(saved[Number(ref) - 1]);
    }
  };
  follow(folds.at(-1).summary);
  assert.equal(reachable.size, saved.length, "recall can still reach every earlier fold");
  assert.ok(saved.some(s => s.includes("filament_recall")), "a previous head was displaced");
  assert.ok(folds.every(e => e.saved));
  assert.ok(saved.every(s => s.includes(chunk)));
});

for (const store of ["absent", "failed", "empty", "saved"]) test(`a mixed turn can stub writes even when all its replies exceed the fold budget (store ${store})`, async () => {
  const fixed = 40000, chunk = sizedText(2600);
  const counts = /** @type {number[]} */ ([]), folds = /** @type {any[]} */ ([]);
  const prose = (/** @type {number} */ n) => `reply-${n}-${chunk}-end`;
  const out = await runAgentTurn(args({
    compact: { window: 128000, usable: 108800, fixed, target: 54400, source: "operator",
      keepRounds: store === "absent" ? null : async () => {
        if (store === "failed") throw new Error("storage unavailable");
        return store === "saved" ? "12345678" : "";
      },
      summarize: async () => { throw new SummaryRefusal({ category: "declined" }, "r"); } },
    call: async ({ body }) => {
      const n = counts.push(fixed + estimateBodyTokens(body));
      if (store !== "saved") {
        const sent = JSON.stringify(body.messages);
        for (let i = 4; i < n; i += 4) assert.ok(sent.includes(prose(i)), `missing reply ${i} in request ${n}`);
        assert.doesNotMatch(sent, /filament_recall/);
      }
      const blocks = n > 160 ? [{ type: "text", text: "Done." }] : n % 4
        ? [toolUse("w" + n, "write", { path: "file", content: chunk })]
        : [{ type: "text", text: prose(n) }, toolUse("r" + n, "read", { path: "file" })];
      const r = reply(blocks);
      r.json.usage = { input_tokens: counts[n - 1], output_tokens: estimateBodyTokens({ messages: [{ role: "assistant", content: blocks }] }) };
      return r;
    },
    runHand: async () => "ok",
    onEvent: e => { if (e.type === "compaction" && e.method === "fold") folds.push(e); },
  }));
  assert.ok(counts.length > 80, `stopped after ${counts.length} calls`);
  assert.ok(folds.length && folds.every(e => e.saved === (store === "saved")));
  for (const e of folds) assert.ok(e.tokensAfter + 2600 < 108800 || (e.tokensBefore > 128000 && e.tokensAfter <= 128000));
  assert.equal(out.status, store === "saved" ? "done" : "stopped");
  if (store === "saved") assert.equal(counts.length, 161);
  else assert.match(out.final[0].text, /context window/);
});

for (const [window, usable, size] of [[128000, 108800, 2600], [1000000, 400000, 10000]]) {
  for (const outage of ["declined", "unavailable", "recovers"]) {
    test(`large writes finish below the ${usable} line plus one retry interval when the writer ${outage}`, async () => {
      const fixed = 40000, chunk = sizedText(size);
      const counts = /** @type {number[]} */ ([]);
      const events = /** @type {any[]} */ ([]);
      const saved = /** @type {string[]} */ ([]);
      const hooks = /** @type {number[]} */ ([]);
      const none = async () => [];
      let tries = 0;
      const out = await runAgentTurn(args({
        hooks: {
          pre: none, post: none, turnEnd: none, sessionStart: none, promptSubmit: none, subagentEnd: none, readBackBeforeDone: false,
          preCompact: async (_door, r) => { hooks.push(r); return []; },
        },
        compact: {
          window, usable, fixed, target: usable / 2, source: "operator",
          keepRounds: async text => { saved.push(text); return String(saved.length).padStart(8, "0"); },
          summarize: async () => {
            tries++;
            if (outage === "declined") throw new SummaryRefusal({ category: "declined" }, "r");
            if (outage === "unavailable" || tries <= 2) throw new Error("writer unavailable");
            return { text: "Progress.", by: "m" };
          },
        },
        call: async ({ body }) => {
          const input = fixed + estimateBodyTokens(body);
          const n = counts.push(input);
          const blocks = n > 100 ? [{ type: "text", text: "Done." }] : [
            { type: "text", text: "Writing file " + n + "." },
            toolUse("w" + n, "write", { path: "file" + n, content: chunk }),
          ];
          const r = reply(blocks);
          r.json.usage = { input_tokens: input, output_tokens: estimateBodyTokens({ messages: [{ role: "assistant", content: blocks }] }) };
          return r;
        },
        runHand: async () => "written",
        onEvent: e => { if (e.type === "compaction") events.push(e); },
      }));
      const peak = Math.max(...counts);
      assert.equal(out.status, "done", JSON.stringify({ peak, tries, calls: counts.length }));
      assert.equal(counts.length, 101);
      assert.ok(peak <= usable * 1.1 + counts[1] - counts[0], String(peak));
      assert.equal(archived(out), null);
      const local = events.filter(e => e.method === "fold");
      assert.ok(local.length >= (outage === "recovers" ? 1 : 2));
      assert.equal(saved.length, local.length);
      let failed = 0;
      for (const e of events) {
        if (e.result === "empty") failed++;
        if (e.method !== "fold") continue;
        if (outage !== "declined") assert.equal(failed, 2);
        failed = 0;
        assert.equal(e.by, undefined);
        assert.equal(hooks.filter(r => r === e.round).length, 1);
        assert.equal(e.costUsd, 0);
        assert.match(e.reason, outage === "declined" ? /declined/ : /twice/);
        assert.equal(e.toRound, e.round - 3);
        assert.match(e.summary, /No model wrote/);
        assert.match(e.summary, /filament_recall.*r:00000001/);
        assert.match(e.summary, /write.*file1.*written/);
        assert.equal(e.summary.split("Writing file 1.").length, 2);
        assert.ok(!e.summary.includes(chunk));
        assert.ok(e.tokensAfter < e.tokensBefore);
      }
      assert.ok(saved[0].includes(chunk));
      assert.ok(!saved[0].includes('file' + (local[0].toRound + 1) + '"'));
      if (outage === "declined") assert.equal(tries, 1);
      if (outage === "recovers") assert.ok(events.some(e => e.by === "m" && e.round > local[0].round));
    });
  }
}

test("an unblocked chat cannot override a refusal in the running turn", async () => {
  let calls = 0, attempts = 0, folds = 0;
  const out = await runAgentTurn(args({
    call: async () => reply(++calls > 120 ? [{ type: "text", text: "done" }] : [toolUse("w" + calls, "write", { path: "a", content: sizedText(900) })]),
    compact: { ...writer([]), usable: 20000, window: 25000, target: 10000, fixed: 1000, blockedWriter: () => false,
      summarize: async () => { attempts++; throw new SummaryRefusal({ category: "declined" }, "r"); } },
    onEvent: e => { if (e.type === "compaction" && e.method === "fold") folds++; },
  }));
  assert.equal(out.status, "done");
  assert.equal(attempts, 1);
  assert.ok(folds > 2);
});

test("a local fold keeps cleared results for recall and leaves private thinking out", async () => {
  const saved = /** @type {string[]} */ ([]);
  const events = /** @type {any[]} */ ([]);
  let calls = 0;
  const out = await runAgentTurn(args({
    call: async () => {
      const n = ++calls;
      if (n > 15) return reply([{ type: "text", text: "Done." }]);
      if (n > 4) return reply([toolUse("w" + n, "write", { path: "out", content: sizedText(1800) })]);
      return reply([{ type: "thinking", thinking: "HIDDEN", signature: "SIGNED" }, toolUse("r" + n, "read", { path: "old" })]);
    },
    runHand: async name => name === "read" ? "original read " + sizedText(3000) : "written",
    compact: { ...writer([]), usable: 20000, window: 23000, target: 10000, fixed: 9500,
      keepRounds: async text => { saved.push(text); return "12345678"; },
      summarize: async () => { throw new SummaryRefusal({ category: "declined" }, "r"); } },
    onEvent: e => { if (e.type === "compaction") events.push(e); },
  }));
  assert.equal(out.status, "done");
  assert.ok(events.some(e => e.result === "cleared"));
  assert.equal(events.filter(e => e.method === "fold").length, saved.length);
  assert.match(saved[0], /original read/);
  assert.ok(!saved[0].includes(CLEARED_TEXT));
  assert.doesNotMatch(saved[0], /HIDDEN|SIGNED/);
});

test("a hard window folds older work even when clearing every old read cannot reach the line", async () => {
  const events = /** @type {any[]} */ ([]);
  const out = await runAgentTurn(args({
    call: reading({ to: 6 }, []),
    runHand: async () => sizedText(1400),
    compact: { ...writer([]), usable: 20000, window: 23000, target: 10000, fixed: 18800,
      summarize: async () => { throw new SummaryRefusal({ category: "declined" }, "r"); } },
    onEvent: e => { if (e.type === "compaction" && e.method === "fold") events.push(e); },
  }));
  assert.equal(out.status, "done");
  assert.deepEqual(foldedRounds(events), [[1, 2], [3, 4]]);
  assert.ok(events.every(e => e.tokensBefore > 23000 && e.tokensAfter <= 23000));
  assert.equal(new Set(events.map(e => e.round)).size, events.length);
  assert.deepEqual(answered({ messages: out.work }), ["r5", "r6"]);
  assert.doesNotMatch(events[0].summary, /filament_recall/);
});

test("the window takes priority over a writer retry and a failed save preserves prose without a false pointer", async () => {
  let calls = 0, attempts = 0;
  const events = /** @type {any[]} */ ([]);
  const prose = "Before" + sizedText(400) + "after";
  const out = await runAgentTurn(args({
    call: async () => reply(++calls > 2 ? [{ type: "text", text: "Done." }] : [{ type: "text", text: prose }, toolUse("w" + calls, "write", { path: "f", content: sizedText(7000) })]),
    compact: { ...writer([]), usable: 20000, window: 23000, target: 10000, fixed: 10000,
      keepRounds: async () => { throw new Error("store unavailable"); },
      summarize: async () => { attempts++; throw new Error("writer unavailable"); } },
    onEvent: e => { if (e.type === "compaction" && e.method === "fold") events.push(e); },
  }));
  assert.equal(out.status, "done");
  assert.equal(attempts, 1);
  assert.equal(events.length, 1);
  assert.match(events[0].reason, /window/);
  assert.equal(events[0].saved, false);
  assert.ok(events[0].summary.includes(prose));
  assert.doesNotMatch(events[0].summary, /filament_recall/);
  assert.deepEqual(answered({ messages: out.work }), ["w2"]);
});

for (const store of ["absent", "failed", "saved"]) test(`a full local fold displaces reports only with recall (store ${store})`, async () => {
  const work = Array.from({ length: 16 }, (_, i) => [
    { role: "assistant", content: [toolUse("a" + i, "agent", {})] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "a" + i, content: "report-" + i + "-" + "a".repeat(7800) }] },
  ]).flat();
  let saved = "", sent = "";
  const out = await runAgentTurn(args({
    goesOn: { work, round: 16 },
    compact: { ...writer([]), usable: 20000, target: 10000, window: 24000, fixed: 1000,
      keepRounds: store === "absent" ? null : async text => {
        if (store === "failed") throw new Error("storage unavailable");
        saved = text;
        return "12345678";
      },
      summarize: async () => { throw new SummaryRefusal({ category: "declined" }, "r"); } },
    call: async ({ body }) => {
      sent = JSON.stringify(body.messages);
      return reply([{ type: "text", text: "done" }]);
    },
  }));
  if (store === "saved") {
    assert.equal(out.status, "done");
    assert.match(saved, /report-0-/);
    assert.doesNotMatch(sent, /report-0-/);
    assert.match(sent, /r:12345678/);
    assert.match(sent, /report-15-/);
  } else {
    assert.equal(out.status, "stopped");
    assert.equal(sent, "");
    assert.match(JSON.stringify(out.work), /report-0-/);
  }
});

test("a newest round larger than the window still stops before another request", async () => {
  let calls = 0;
  const out = await runAgentTurn(args({
    call: async () => reply([toolUse("w" + ++calls, "write", { path: "f", content: sizedText(25000) })]),
    compact: { ...writer([]), usable: 20000, window: 23000, target: 10000, fixed: 1000 },
  }));
  assert.equal(out.status, "stopped");
  assert.match(out.final[0].text, /23,000-token context window and compaction cannot make the request fit/);
  assert.equal(calls, 1);
});

test("a failing writer waits for a tenth of the line in new work", async () => {
  const attempts = /** @type {number[]} */ ([]);
  let calls = 0;
  const out = await runAgentTurn(args({
    call: async () => reply(++calls > 31 ? [{ type: "text", text: "done" }] : [toolUse("w" + calls, "write", { path: "a", content: sizedText(900) })]),
    compact: { ...writer([]), usable: 20000, window: 100000, target: 10000, fixed: 9000,
      summarize: async () => { attempts.push(calls); throw new Error("writer unavailable"); } },
  }));
  assert.equal(out.status, "done");
  assert.ok(attempts.length > 1 && attempts.length <= 8, JSON.stringify(attempts));
  for (let i = 1; i < attempts.length; i++) assert.ok(attempts[i] - attempts[i - 1] >= 3);
});

for (const [size, gap] of [[900, 3], [400, 5]]) {
  test(`failed summaries exclude the kept rounds from new work (${size} tokens)`, async () => {
    const attempts = /** @type {number[]} */ ([]);
    let calls = 0;
    const out = await runAgentTurn(args({
      call: async () => reply(++calls > 49 ? [{ type: "text", text: "done" }] : [toolUse("w" + calls, "write", { path: "a", content: sizedText(size) })]),
      compact: { ...writer([]), usable: 20000, window: 100000, target: 10000, fixed: 1000,
        summarize: async () => { attempts.push(calls); throw new Error("writer unavailable"); } },
    }));
    assert.equal(out.status, "done");
    assert.ok(attempts.length >= 2, JSON.stringify(attempts));
    assert.equal(attempts[1] - attempts[0], gap, JSON.stringify(attempts));
  });
}

test("an oversized rounds summary does not replace the rounds or retry without growth", async () => {
  let attempts = 0;
  const out = await runAgentTurn(args({
    call: reading({ to: 9 }, []),
    runHand: async () => sizedText(900),
    compact: { ...writer([]), usable: 20000, window: 40000, target: 10000, fixed: 14900,
      summarize: async () => { attempts++; return { text: sizedText(14000), by: "m" }; } },
  }));
  assert.equal(out.status, "done");
  assert.equal(attempts, 1);
  assert.ok(!JSON.stringify(out.work).includes(ROUNDS_LINE));
});

test("the hard window allows a fold with less than a tenth available", async () => {
  const asks = /** @type {any[]} */ ([]);
  const out = await runAgentTurn(args({
    call: reading({ to: 2 }, []),
    runHand: async () => sizedText(680),
    compact: { ...writer(asks), usable: 20000, window: 20100, target: 10000, fixed: 19000 },
  }));
  assert.equal(out.status, "done");
  assert.equal(asks.length, 1);
});

test("the provider's count keeps a long turn and its earlier history below the line", async () => {
  const usable = 400000, fixed = 40000, factor = 0.8;
  const text = (/** @type {number} */ n) => "w".repeat(Math.ceil(n * 10000 / estimateTokens("w".repeat(10000))));
  const starts = /** @type {number[]} */ ([]);
  const counts = /** @type {number[]} */ ([]);
  const folds = /** @type {any[]} */ ([]);
  const writing = new Set();
  const begins = /** @type {any[]} */ ([]);
  const hooks = /** @type {number[]} */ ([]);
  const none = async () => [];
  let simultaneous = false;
  const out = await runAgentTurn(args({
    hooks: {
      pre: none, post: none, turnEnd: none, sessionStart: none, promptSubmit: none, subagentEnd: none, readBackBeforeDone: false,
      preCompact: async (_door, r) => { hooks.push(r); return []; },
    },
    messages: [{ role: "user", content: "older" }, { role: "assistant", content: text(217000) }, { role: "user", content: "go" }],
    compact: {
      window: 1000000, usable, fixed, factor, target: usable / 2, source: "operator",
      earlier: async () => {
        writing.add("history");
        await new Promise(resolve => setImmediate(resolve));
        simultaneous = writing.has("work");
        return { fromTurn: 1, toTurn: 1, method: "summary", note: "summarized", history: [{ role: "user", content: "older" }, { role: "assistant", content: "Summary." }] };
      },
      summarize: async () => {
        writing.add("work");
        return { text: "Progress.", by: "m" };
      },
    },
    call: async ({ body }) => {
      const input = Math.ceil(1.07 * (fixed + estimateBodyTokens(body, "conversation", factor)));
      counts.push(input);
      const n = counts.length;
      const r = reply(n > 80 ? [{ type: "text", text: "Done." }] : [toolUse("r" + n, "read", { path: n + ".txt" })]);
      r.json.usage = { input_tokens: input, output_tokens: 20 };
      return r;
    },
    runHand: async () => text(9400),
    onEvent: (e) => {
      if (e.type === "round-start") starts.push(e.context);
      if (e.type === "compaction") folds.push(e);
      if (e.type === "compacting" && e.chars == null) begins.push(e);
    },
  }));
  assert.equal(out.status, "done");
  assert.equal(counts.length, 81);
  assert.ok(Math.max(...counts) < usable, "largest provider request: " + Math.max(...counts));
  assert.ok(folds.some(f => f.earlier) && folds.some(f => f.toRound));
  assert.ok(folds[0].earlier && folds[0].toRound && folds[0].together);
  assert.equal(folds.filter(e => e.round === folds[0].round).length, 1);
  assert.equal(begins.filter(e => e.together).length, 1);
  assert.deepEqual(hooks, folds.map(e => e.round));
  assert.deepEqual(begins.map(e => e.round), hooks);
  assert.equal(folds[0].tokensAfter, starts[folds[0].round]);
  assert.equal(simultaneous, true);
  assert.equal(folds.filter(f => f.earlier).length, 1);
  assert.equal(folds.find(f => f.toRound).toRound, folds[0].round - 3, "three recent rounds fit when earlier turns give way too");
  assert.ok(counts[folds[0].round] <= usable / 2);
});

// (fails before: yes — the fold at the line waited for 2,000 tokens of growth: a turn whose folds landed just under its
// line folded a round every round. The live drive of 2026-10-12, where the session's line and its target were the same)
test("a high floor still permits a fold when another tenth of the line can give way", async () => {
  const LINE = 20000;
  /** @type {any[]} */ const sized = [];
  // What a character of a message and of a tool's result weighs on the loop's own measure: one turn that only reads.
  const base = { usable: 1e9, target: 0, window: 1e9, source: /** @type {const} */ ("operator"), fixed: 0, summarize: async () => ({ text: "S", by: "w" }) };
  await runAgentTurn(args({ messages: [{ role: "user", content: "x".repeat(40000) }], compact: base, onEvent: (e) => sized.push(e) }));
  const perChar = Number(sized.find((e) => e.type === "round-start")?.context) / 40000;
  assert.ok(perChar > 0, "the loop measured its start");
  const chars = (/** @type {number} */ tokens) => Math.round(tokens / perChar);
  /** @type {any[]} */ const bodies = [];
  /** @type {any[]} */ const events = [];
  // The turn begins at seven tenths of the line on words it cannot fold, and each of eight reads adds some 3,000 tokens.
  const out = await runAgentTurn(args({
    messages: [{ role: "user", content: "x".repeat(chars(LINE * 0.7)) }],
    call: reading({ to: 8 }, bodies),
    runHand: async () => "z".repeat(chars(3000)),
    compact: { ...base, usable: LINE, target: LINE / 2, window: LINE * 10 },
    onEvent: (e) => events.push(e),
  }));
  assert.equal(out.status, "done");
  const folds = events.filter((e) => e.type === "compaction" && e.toRound);
  assert.ok(events.filter(e => e.type === "round-start").every(e => e.context < LINE), "no request over the line");
  assert.equal(folds.length, 7);
  assert.ok(folds.every(f => f.tokensAfter < LINE && f.tokensBefore - f.tokensAfter > LINE / 10));
  assert.ok(!JSON.stringify(bodies.at(-1)).includes("[Old tool result content cleared]"));
  assert.ok(JSON.stringify(bodies.at(-1).messages.at(-1)).includes("z".repeat(5000)), "the newest result stays whole");
  assert.equal(archived(out, { role: "user", content: "x".repeat(chars(LINE * 0.7)) }), null);
});

test("roomy folds still free half a line and restore at most a tenth of the line", async () => {
  const usable = 20000;
  const rooms = /** @type {number[]} */ ([]);
  const folds = /** @type {any[]} */ ([]);
  const out = await runAgentTurn(args({
    call: reading({ to: 15 }, []),
    runHand: async () => "z".repeat(14000),
    compact: {
      ...writer([]), usable, target: usable / 2, window: 200000,
      reattach: ({ room }) => {
        rooms.push(Number(room));
        return { files: [], text: "", plan: false, graph: false };
      },
    },
    onEvent: e => { if (e.type === "compaction" && e.toRound) folds.push(e); },
  }));
  assert.equal(out.status, "done");
  assert.ok(folds.length >= 2);
  assert.deepEqual(rooms, folds.map(() => usable / 10));
  for (const [i, f] of folds.entries()) {
    assert.ok(f.tokensAfter <= usable / 2);
    if (i) assert.ok(f.tokensBefore >= folds[i - 1].tokensAfter + usable / 2);
  }
});

// The loop's fold mid-turn: the head it leaves, the rounds it counts and their numbers (the bug report's L1, L2, L6).
const TOO_LONG = { ok: false, status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 99999 tokens > 5000 maximum" } }, id: null };
/**
 * A model whose call n is round `from + n - 1`, reading f<round>.txt up to round `to` and closing after; the call
 * `refuse` names is refused for size, and the round it was is asked again. Every request lands in `bodies`.
 * @param {{ from?: number, to: number, refuse?: number }} o @param {any[]} bodies
 */
const reading = ({ from = 1, to, refuse = 0 }, bodies) => async (/** @type {any} */ { body }) => {
  bodies.push(structuredClone(body));
  const n = bodies.length;
  if (n === refuse) return TOO_LONG;
  const k = from + (refuse && n > refuse ? n - 2 : n - 1);
  return k <= to ? reply([toolUse(`r${k}`, "read", { path: `f${k}.txt` })]) : reply([{ type: "text", text: "Done." }]);
};
for (const change of /** @type {const} */ (["effort", "model"])) {
  test(`a manual Compact after a refusal and a change of ${change}`, async () => {
    const bodies = /** @type {any[]} */ ([]);
    const events = /** @type {any[]} */ ([]);
    let requests = 0;
    const from = { base: "brain", upstream: "a", agent: false, agentKey: null, effort: "high", fast: false, flex: false, window: null };
    const to = change === "effort" ? { ...from, effort: "low" } : { ...from, base: "next" };
    const out = await runAgentTurn(args({
      call: reading({ to: 6 }, bodies), mailbox: compacting([3, 5], bodies),
      takeSwitch: () => bodies.length === 4 ? { kind: change, changed: [change], model: to.base, from, to } : null,
      compact: { ...writer([]), summarize: async () => {
        if (++requests === 1) throw new SummaryRefusal({ category: "declined" }, "r", 0.04);
        return { text: "new summary", by: to.base };
      } },
      onEvent: e => { if (e.type === "compaction") events.push(e); },
    }));
    assert.equal(out.status, "done");
    assert.equal(requests, change === "effort" ? 1 : 2);
    assert.equal(events.length, 2);
    assert.equal(events[0].result, "refused");
    if (change === "effort") assert.match(events[1].error, /Try the same model again/);
    else assert.equal(events[1].summary, "new summary");
  });
}

/** A mailbox that hands the loop a Compact once the model has answered each call `at` names. @param {number[]} at @param {any[]} bodies */
const compacting = (at, bodies) => {
  const given = new Set();
  return {
    read: (/** @type {any} */ only) => {
      if (only || !at.includes(bodies.length) || given.has(bodies.length)) return [];
      given.add(bodies.length);
      return [{ kind: "compact", text: "" }];
    },
  };
};
/** The fold's writer: what it was asked lands in `asks`, and its summary is numbered by the ask. @param {any[]} asks */
const writer = (asks) => ({
  usable: 0,
  target: 0,
  window: 0,
  source: /** @type {const} */ ("operator"),
  fixed: 0,
  summarize: async (/** @type {string} */ transcript, /** @type {any} */ o) => {
    asks.push({ transcript, rounds: [o.fromRound, o.toRound] });
    return { text: `SUMMARY-${asks.length}`, by: "w" };
  },
});
/** The rounds each fold said it took. @param {any[]} events */
const foldedRounds = (events) => events.filter((e) => e.type === "compaction" && e.fromRound != null).map((e) => [e.fromRound, e.toRound]);
/** The calls a request's results answer. @param {any} body */
const answered = (body) => body.messages.flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : [])).filter((/** @type {any} */ b) => b?.type === "tool_result").map((/** @type {any} */ b) => b.tool_use_id);

// (fails before: yes — the second fold took the first one's summary and its acknowledgment for a round: it folded them
// alone, said it took round 3, and kept rounds 3–5 whole; and the turn's work went person, summary, acknowledgment,
// reply: two user messages, then two replies, so the archive could not send the turn again)
test("a fold counts the rounds after an earlier fold's head, never the head, and the turn's work alternates as the archive sends it again", async () => {
  /** @type {any[]} */ const bodies = [];
  /** @type {any[]} */ const asks = [];
  /** @type {any[]} */ const events = [];
  const out = await runAgentTurn(args({ call: reading({ to: 6 }, bodies), mailbox: compacting([3, 5], bodies), compact: writer(asks), onEvent: (e) => events.push(e) }));
  assert.equal(out.status, "done");
  assert.deepEqual(foldedRounds(events), [[1, 2], [3, 4]], "a Compact at round 4 keeps round 3, one at round 6 keeps round 5");
  assert.equal(asks[1].transcript, 'Summary of earlier rounds:\nSUMMARY-1\n## Round 3\nTool call read: {"path":"f3.txt"}\nResult: read ran\n## Round 4\nTool call read: {"path":"f4.txt"}\nResult: read ran');
  assert.deepEqual(bodies[5].messages.map((/** @type {any} */ m) => m.role), ["user", "assistant", "user", "assistant", "user"]);
  assert.deepEqual(answered(bodies[5]), ["r5"], "round 6 is sent with round 5 whole and no other");
  assert.deepEqual(out.work.slice(0, 2).map((m) => [m.role, m.content[0].text]), [["assistant", ROUNDS_LINE], ["user", roundsLead(1, 4, "SUMMARY-2")]], "one summary stands for rounds 1–4");
  assert.equal(archived(out), null);
});

// (fails before: yes — after a fold the overflow recovery folded the summary and its acknowledgment alone, called that
// compacted, and sent the request the provider had refused again, rounds 3–5 whole)
test("the overflow recovery after a fold folds whole rounds, the newest kept, before it sends again", async () => {
  /** @type {any[]} */ const bodies = [];
  /** @type {any[]} */ const asks = [];
  /** @type {any[]} */ const events = [];
  const out = await runAgentTurn(args({ call: reading({ to: 5, refuse: 6 }, bodies), mailbox: compacting([3], bodies), compact: writer(asks), onEvent: (e) => events.push(e) }));
  assert.equal(out.status, "done");
  assert.deepEqual(answered(bodies[5]), ["r3", "r4", "r5"], "round 6 as the provider refused it");
  assert.deepEqual(foldedRounds(events), [[1, 2], [3, 4]]);
  assert.deepEqual(answered(bodies[6]), ["r5"], "and as it went again");
  assert.equal(archived(out), null);
});

// (fails before: yes — the fold's rounds were read off the loop's counter, which at the overflow door had the refused
// round already: a fold of round 1 said rounds 1–2)
test("a size refusal leaves all the newest round's parallel reads whole", async () => {
  let calls = 0;
  const out = await runAgentTurn(args({
    call: async () => {
      if (++calls === 1) return reply([toolUse("old", "read", { path: "old" })]);
      if (calls === 2) return reply(Array.from({ length: 7 }, (_, i) => toolUse("r" + i, "read", { path: "f" + i })));
      if (calls === 3) return TOO_LONG;
      return reply([{ type: "text", text: "done" }]);
    },
    compact: { ...writer([]), blockedWriter: () => true },
    runHand: async () => sizedText(700),
  }));
  assert.equal(out.status, "done");
  assert.equal(out.work.at(-1).content.filter(b => b.content === sizedText(700)).length, 7);
});

for (const blocked of [true, false]) test(`size refusal folds before the one retry when the writer is ${blocked ? "blocked" : "unavailable"}`, async () => {
  const events = /** @type {any[]} */ ([]);
  const saved = /** @type {string[]} */ ([]);
  const bodies = /** @type {any[]} */ ([]);
  const n = blocked ? 5 : 8;
  let attempts = 0;
  const out = await runAgentTurn(args({
    call: async ({ body }) => {
      const call = bodies.push(structuredClone(body));
      if (call <= n) return reply([toolUse("r" + call, "read", { path: "f" + call })]);
      return answered(body).length > 1 ? TOO_LONG : reply([{ type: "text", text: "done" }]);
    },
    runHand: async () => "original result " + sizedText(500),
    compact: { ...writer([]), blockedWriter: () => blocked,
      keepRounds: async text => { saved.push(text); return "87654321"; },
      summarize: async () => { attempts++; throw new Error("no writer"); } },
    onEvent: e => { if (e.type === "compaction") events.push(e); },
  }));
  assert.equal(out.status, "done");
  assert.equal(attempts, blocked ? 0 : 1);
  assert.equal(bodies.length, n + 2);
  assert.deepEqual(answered(bodies.at(-1)), ["r" + n]);
  assert.deepEqual(foldedRounds(events), [[1, n - 1]]);
  assert.match(events.find(e => e.method === "fold").reason, /provider refused/);
  const recovery = events.find(e => e.why === "overflow-refusal");
  assert.equal(recovery.cleared, n - 5);
  assert.equal(recovery.folded, true);
  assert.equal(recovery.local, true);
  assert.match(out.notes.join(" "), /retrying once.*folded without a model/);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].split("original result ").length - 1, n - 1);
  assert.ok(!saved[0].includes(CLEARED_TEXT));
  assert.equal(archived(out), null);
});

test("a fold at the overflow door names the rounds it took, not the one refused", async () => {
  /** @type {any[]} */ const bodies = [];
  /** @type {any[]} */ const events = [];
  const out = await runAgentTurn(args({ call: reading({ to: 4, refuse: 5 }, bodies), compact: writer([]), onEvent: (e) => events.push(e) }));
  assert.equal(out.status, "done");
  assert.deepEqual(foldedRounds(events), [[1, 1]], "four rounds, three kept: round 1 alone");
  assert.equal(bodies[5].messages[2].content[0].text, roundsLead(1, 1, "SUMMARY-1"));
});

// (fails before: yes — a resumed turn's work was numbered from round 1: a fold of the reply that asked, round 3, said
// rounds 1–3)
test("a fold in a resumed turn's work names its rounds by their numbers in the turn", async () => {
  const go = { role: "user", content: "go" };
  const round = (/** @type {number} */ k) => [{ role: "assistant", content: [toolUse(`r${k}`, "read", { path: `f${k}.txt` })] }, { role: "user", content: [{ type: "tool_result", tool_use_id: `r${k}`, content: "read ran" }] }];
  const parked = { role: "assistant", content: [toolUse("c3", "bash", { command: "npm test" })] };
  const convo = [go, ...round(1), ...round(2), parked];
  /** @type {any[]} */ const later = [];
  /** @type {any[]} */ const asks = [];
  /** @type {any[]} */ const events = [];
  const resumed = await runAgentTurn(args({
    messages: [...convo, { role: "user", content: "yes" }],
    call: reading({ from: 4, to: 6 }, later),
    mailbox: compacting([3], later),
    compact: writer(asks),
    onEvent: (e) => events.push(e),
    resume: {
      answer: "yes",
      allow: true,
      paused: { kind: "permission", convo, results: [], pending: parked.content[0], remaining: [], round: 3, plan: null, root: tmpdir(), readerModel: "", heard: [], baseLen: 1, workFrom: 5 },
    },
  }));
  assert.equal(resumed.status, "done");
  assert.deepEqual(foldedRounds(events), [[3, 3]], "the reply that asked is round 3: rounds 4–6 kept");
  assert.match(asks[0].transcript, /^## Round 3\nTool call bash: /);
  assert.deepEqual(resumed.work.slice(0, 2).map((m) => [m.role, m.content[0].text]), [["assistant", ROUNDS_LINE], ["user", roundsLead(3, 3, "SUMMARY-1")]]);
  assert.equal(archived(resumed, { role: "user", content: "yes" }), null);
});

// (fails before: yes — Filament had no moment for Claude's PreCompact: a fold told no hook, 10-27)
test("a fold tells its pre-compact hooks first, with what set it off — the person's Compact is manual — and none of them stops it", async () => {
  /** @type {any[]} */ const bodies = [];
  /** @type {any[]} */ const asks = [];
  /** @type {any[]} */ const events = [];
  /** @type {any[]} */ const told = [];
  const none = async () => [];
  const hooks = {
    pre: none, post: none, turnEnd: none, sessionStart: none, promptSubmit: none, subagentEnd: none, readBackBeforeDone: false,
    preCompact: async (/** @type {"manual" | "auto"} */ trigger) => {
      told.push({ trigger, summariesAsked: asks.length });
      return [{ on: /** @type {const} */ ("pre-compact"), tool: null, command: "backup.sh", verdict: /** @type {const} */ ("block"), note: "not now", args: null, ms: 1, exit: 2, timedOut: false }];
    },
  };
  const out = await runAgentTurn(args({ call: reading({ to: 4 }, bodies), mailbox: compacting([3], bodies), compact: writer(asks), hooks, onEvent: (e) => events.push(e) }));
  assert.equal(out.status, "done");
  assert.deepEqual(told, [{ trigger: "manual", summariesAsked: 0 }], "told once, before the summary was asked for");
  assert.equal(asks.length, 1, "the fold went on: a pre-compact hook blocks nothing");
  assert.deepEqual(events.filter((e) => e.type === "hook").map((e) => [e.on, e.command]), [["pre-compact", "backup.sh"]]);
  assert.ok(out.notes.some((n) => /^hook: pre-compact backup\.sh → block \(exit 2, 1 ms\) — not now$/.test(n)), out.notes.join("\n"));
});

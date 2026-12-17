// @ts-check
// I2 (X12, the lead's spec J1–J10): a running turn of Filament's own loop in an Instant-fold chat folds its own older
// rounds with no model call — every text whole and in order, one line per call, the results behind one recall pointer,
// the newest round whole — where it used to ask a writer for a summary at every line (11 summary requests in a
// 13-round turn reading twelve files).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { estimateBodyTokens } from "../src/core/tokens.js";
import { roundCompactionWords, roundCompactingWords } from "../src/ui/harness/lib/labels.js";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { pointerOf } from "../src/core/result-fit.js";
import { foldLead, foldLeadOf, roundsSummaryOf } from "../src/app/sessions/compaction.js";
import { compactionWords, newestCompaction } from "../src/core/run-work.js";

const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
const sysOf = (/** @type {any} */ b) => (Array.isArray(b.system) ? b.system.map((/** @type {any} */ x) => x?.text ?? "").join("\n") : String(b.system || ""));
const lastText = (/** @type {any} */ m) => (typeof m?.content === "string" ? m.content : (m?.content || []).filter((/** @type {any} */ c) => c?.type === "text").map((/** @type {any} */ c) => c.text).join("\n"));
const REPLY = "<analysis>\nNOTES\n</analysis>\n<summary>\nSUMMARY-OF-EARLIER-ROUNDS\n</summary>";
const ASK = "Read all twelve files.";
/** The model's words in round `n`, a line break and double spaces inside: a fold keeps them as a chat's fold does, its
 * ends trimmed, so a cut inside would show. */
const words = (/** @type {number} */ n) => `  Starting ${n}.\n${"Keep my words.  ".repeat(40)}Finished ${n}.  `;

/**
 * One chat on the loop, an earlier turn then the turn under test: round n reads file-n and says `words(n)`; the turn
 * ends after `files` reads. `lines`: the lines each file holds, about 40 characters each.
 * @param {{ files?: number, lines?: number, window?: number, percent?: number, method?: string }} [o]
 */
async function drive({ files = 12, lines = 300, window = 100_000, percent = 50, method = "fold" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "filament-instant-mid-"));
  const names = Array.from({ length: files }, (_, i) => `file-${i + 1}.txt`);
  for (const name of names) writeFileSync(join(root, name), Array.from({ length: lines }, (_, i) => `RESULT-${name} line ${i} some words`).join("\n"));
  /** @type {any[]} the turn's round requests */
  const rounds = [];
  const calls = { summary: 0, earlier: 0, first: 0 };
  const up = await fakeUpstream((call) => {
    const b = call.body;
    const usage = { input_tokens: estimateBodyTokens(b, "request"), output_tokens: 50 };
    const newest = lastText(b.messages?.at(-1));
    if (/^\[Filament: (this turn has reached the compaction line|the developer asked to compact)/.test(newest)) {
      calls.summary++;
      return anthropicReply(REPLY, { model: "brain-model", usage });
    }
    if (sysOf(b).includes("compaction summaries")) {
      if (/## Round \d/.test(JSON.stringify(b.messages))) calls.summary++;
      else calls.earlier++;
      return anthropicReply(REPLY, { model: "brain-model", usage });
    }
    if (!JSON.stringify(b.messages).includes(ASK)) {
      calls.first++;
      return anthropicReply("Hello.", { model: "brain-model", usage });
    }
    rounds.push(b);
    const n = rounds.length;
    return n > files ? anthropicReply("Done.", { model: "brain-model", usage })
      : anthropicReply("", { model: "brain-model", usage, stop: "tool_use", blocks: [{ type: "text", text: words(n) }, toolUse(`r${n}`, "read", { path: names[n - 1] })] });
  });
  const shim = await startApp({
    memory: true,
    configure: (cfg) => {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: window } } }];
      cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.memory.autopilot = { enabled: false };
      cfg.memory.capture = { turns: true, learn: false };
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
    },
  });
  const close = async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  };
  try {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain", settings: { context: { compaction: { method, mode: "auto", thresholdPercent: percent } } } } });
    assert.equal(made.status, 200, await made.clone().text());
    const id = (await made.json()).id;
    const hi = await shim.api(`/api/sessions/${id}/turns`, { method: "POST", body: { content: "Say hello.", stream: false } });
    assert.equal(hi.status, 200, await hi.text());
    const res = await shim.api(`/api/sessions/${id}/turns`, { method: "POST", body: { content: ASK, stream: false } });
    assert.equal(res.status, 200, await res.text());
    const runId = String(res.headers.get("x-filament-request-id"));
    const events = (await (await shim.api(`/api/runs/${runId}/events?since=0&limit=1000`)).json()).events;
    return { shim, id, runId, rounds, calls, events, names, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/** What recall holds under a pointer, its parts read to the end. @param {any} d @param {string} ref */
const recalled = (d, ref) => {
  let whole = "";
  for (let from = 0; ;) {
    const part = String(d.shim.app.sessions.recallFor(d.id, { result: ref, from }).text);
    const next = /\n…\[Filament: characters [\d,]+ to ([\d,]+) of [\d,]+; .* reads the next part\]$/.exec(part);
    whole += next ? part.slice(0, next.index) : part.replace(/\n\[Filament: characters [\d,]+ to [\d,]+ of [\d,]+: the answer's end\]$/, "");
    if (!next) return whole;
    from = Number(next[1].replace(/,/g, ""));
  }
};

/** Where the turn's work starts in a request: after the person's message. @param {any} body */
const workAt = (body) => body.messages.findIndex((/** @type {any} */ m) => m.role === "user" && JSON.stringify(m.content).includes(ASK)) + 1;

// (fails before: yes — the loop asked a writer for a summary at every line, whatever the chat's method)
test("a fold chat's running turn folds its older rounds at the line with no model call, every text whole and the newest round whole", async () => {
  const d = await drive();
  try {
    assert.deepEqual(d.calls, { summary: 0, earlier: 0, first: 1 }, "no summary and no earlier writer");
    assert.equal(d.rounds.length, 13);
    const folds = d.events.filter((/** @type {any} */ e) => e.type === "compaction" && e.toRound > 0);
    assert.ok(folds.length >= 2, JSON.stringify(d.events.filter((/** @type {any} */ e) => e.type === "compaction")));
    const window = d.events.find((/** @type {any} */ e) => e.type === "window");
    for (const fold of folds) {
      assert.equal(fold.method, "fold");
      assert.equal(fold.instant, true);
      assert.equal(fold.costUsd, 0);
      assert.ok(fold.tokensBefore - fold.tokensAfter >= window.usable / 10 && fold.tokensAfter < window.usable, JSON.stringify([fold, window]));
      const prev = d.rounds[fold.round - 1];
      const next = d.rounds[fold.round];
      // The cache: nothing ahead of the turn's work moved.
      for (const k of ["system", "tools"]) assert.equal(JSON.stringify(next[k]), JSON.stringify(prev[k]), k);
      const at = workAt(next);
      assert.ok(at > 2, "the earlier turn rides ahead of the turn's message");
      assert.equal(JSON.stringify(next.messages.slice(0, at)), JSON.stringify(prev.messages.slice(0, at)));
      const text = JSON.stringify(next.messages.slice(at));
      for (let n = 1; n <= fold.toRound; n++) {
        assert.ok(text.includes(JSON.stringify(words(n).trim()).slice(1, -1)), `round ${n}'s words whole`);
        assert.equal(text.split(`⚙ read ${d.names[n - 1]} `).length, 2, `one line for round ${n}'s call`);
        assert.ok(!text.includes(`RESULT-${d.names[n - 1]}`), `round ${n}'s result folded`);
      }
      assert.ok(text.includes(`RESULT-${d.names[fold.toRound]}`), "the newest round's result stays whole");
      // What comes back after it is the overflow door's few lines, no file (the lead's decision B).
      assert.doesNotMatch(text, /brought these back/);
      const refs = [...new Set(text.match(/r:[a-f0-9]{8}/g) || [])];
      assert.equal(refs.length, 1, "one pointer");
      const saved = recalled(d, refs[0]);
      for (let n = 1; n <= fold.toRound; n++) assert.ok(saved.includes(`RESULT-${d.names[n - 1]}`), `recall holds round ${n}'s result`);
      assert.match(roundCompactionWords(fold), /folded · no model call/);
    }
  } finally {
    await d.close();
  }
});

// ---- the loop driven directly: a scripted model call, no network ------------------------------------------------
const reply = (/** @type {any[]} */ content) => ({ ok: true, status: 200, json: { content, usage: { input_tokens: 0, output_tokens: 5 } }, id: null });
const sink = () => ({ blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() { this.blocks += 1; }, count() { return this.blocks; } });
const TOO_LONG = { ok: false, status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 99999 tokens > 5000 maximum" } }, id: null };
const AGENT_TOOL = { name: "agent", description: "Launch a sub-agent.", input_schema: { type: "object", properties: {} } };
const say = (/** @type {number} */ n) => `Round ${n}: I read f${n}.txt and go on.`;
/** A head's text, the fold's first message after the model's line. @param {any} body */
const headOf = (body) => String(body.messages[2]?.content?.[0]?.text ?? "");
/** A fold head's lines, after its lead. @param {any} body */
const linesOf = (body) => String(foldLeadOf(headOf(body))?.body);
const none = async () => [];

/**
 * One turn of the loop in an Instant-fold chat: round n says `words(n)` and calls `act(n)`, a read of f<n>.txt unless
 * said otherwise, whose result is RESULT-n and `size` words; then its closing words. `refuse`: the request the provider
 * refuses for size; `mail(n)`: what reaches the mailbox while request n runs; `compact`: the config's own properties,
 * getters kept live.
 * @param {{ usable?: number, window?: number, reads?: number, words?: (n: number) => string, act?: (n: number) => any, size?: number | ((n: number) => number),
 *   refuse?: number, mail?: (n: number) => any[], compact?: Record<string, any>, history?: any[] }} [o]
 */
async function loop({ usable = 6000, window = 200_000, reads = 12, words = say, act = (n) => toolUse(`r${n}`, "read", { path: `f${n}.txt` }), size = 1000, refuse = 0, mail = () => [], compact = {}, history = [] } = {}) {
  const sizeOf = (/** @type {number} */ n) => (typeof size === "function" ? size(n) : size);
  let heard = 0;
  let readCount = 0;
  /** @type {any[]} */
  const bodies = [];
  /** @type {any[]} */
  const events = [];
  /** @type {Map<string, string>} */
  const store = new Map();
  /** @type {string[]} */
  const hooks = [];
  /** @type {any[]} */
  const box = [];
  let n = 0;
  let summaries = 0;
  const config = {
    usable, window, target: Math.floor(usable / 2), source: "operator", fixed: 0, factor: null, method: "fold", stubChars: 160,
    keepRounds: async (/** @type {string} */ text) => {
      const ref = pointerOf(text);
      store.set(ref, text);
      return ref;
    },
    readRounds: async (/** @type {string} */ ref) => {
      readCount++;
      return store.get(ref) ?? null;
    },
    reattach: () => ({ text: "", files: [], plan: false, graph: false, heard: () => void heard++ }),
    summarize: async () => {
      summaries++;
      return { text: "SUMMARY-OF-THIS-TURN'S-STEPS", by: "m" };
    },
  };
  Object.defineProperties(config, Object.getOwnPropertyDescriptors(compact));
  const out = await runAgentTurn(/** @type {any} */ ({
    model: "m",
    messages: [...history, { role: "user", content: [{ type: "text", text: "the turn's message" }] }],
    system: "s",
    tools: [...toolSetFor({ delegateRead: false }), AGENT_TOOL],
    modeNow: () => "edit",
    root: tmpdir(),
    readerModel: "",
    maxTokens: 100,
    call: async (/** @type {any} */ c) => {
      bodies.push(structuredClone(c.body));
      if (bodies.length === refuse) return TOO_LONG;
      n++;
      box.push(...mail(n));
      return n <= reads ? reply([{ type: "text", text: words(n) }, act(n)]) : reply([{ type: "text", text: "Done." }]);
    },
    costOf: () => 0,
    runHand: async (/** @type {string} */ _name, /** @type {any} */ input) => `RESULT-${/\d+/.exec(String(input?.path))?.[0]} ${"word ".repeat(sizeOf(Number(/\d+/.exec(String(input?.path))?.[0])))}`,
    subagents: { run: async (/** @type {any} */ o) => ({ text: `REPORT-OF-${o.id}: the sub-agent found the answer`, ok: true, spentUsd: 0, toolCalls: 0, roundIds: [], note: "agent: a sub-agent reported" }) },
    delegateRead: null,
    mailbox: {
      read: (/** @type {any} */ f) => {
        const got = f ? box.filter(f) : box.slice();
        for (const m of got) box.splice(box.indexOf(m), 1);
        return got;
      },
    },
    hooks: {
      pre: none, post: none, turnEnd: none, sessionStart: none, promptSubmit: none, subagentEnd: none, readBackBeforeDone: false,
      preCompact: async (/** @type {string} */ door) => { hooks.push(door); return []; },
    },
    permissions: null,
    tree: null,
    onEvent: (/** @type {any} */ e) => events.push(e),
    previewChars: 0,
    sink: sink(),
    signal: null,
    compact: config,
  }));
  const folds = events.filter((e) => e.type === "compaction" && e.instant && e.toRound > 0);
  return { out, bodies, events, store, hooks, folds, summaries: () => summaries, heard: () => heard, reads: () => readCount };
}

// (fails before: yes — every fold was a writer's summary, and a second one summarized the first)
test("a second fold extends the first: its lines stay byte for byte, the new rounds' follow, one pointer holds every round; the pre-compact hook runs", async () => {
  const r = await loop();
  assert.equal(r.out.status, "done");
  assert.equal(r.summaries(), 0);
  assert.ok(r.folds.length >= 2, JSON.stringify(r.events.filter((e) => e.type === "compaction")));
  assert.deepEqual(r.hooks, r.folds.map(() => "auto"), "the pre-compact hook ran for each fold");
  const [one, two] = r.folds.map((f) => r.bodies[f.round]);
  for (const k of ["system", "tools"]) assert.deepEqual(two[k], r.bodies[0][k]);
  assert.deepEqual(two.messages[0], r.bodies[0].messages[0], "the turn's message as it was sent");
  const first = foldLeadOf(headOf(one));
  const second = foldLeadOf(headOf(two));
  assert.deepEqual(first && { from: first.from, to: first.to, held: first.held, shortened: first.shortened }, { from: 1, to: r.folds[0].toRound, held: 1, shortened: false });
  assert.deepEqual(second && { from: second.from, to: second.to, held: second.held }, { from: 1, to: r.folds[1].toRound, held: 1 });
  assert.ok(linesOf(two).startsWith(`${linesOf(one)}\n`), "the first fold's lines, byte for byte");
  const text = JSON.stringify(two.messages);
  assert.deepEqual([...new Set(text.match(/r:[a-f0-9]{8}/g))], [`r:${second?.ref}`], "one pointer");
  const payload = String(r.store.get(String(second?.ref)));
  for (let n = 1; n <= r.folds[1].toRound; n++) {
    assert.ok(payload.includes(`RESULT-${n} `), `recall holds round ${n}`);
    assert.ok(text.includes(say(n)), `round ${n}'s words`);
    assert.ok(!text.includes(`RESULT-${n} `), `round ${n}'s result folded`);
  }
  assert.ok(text.includes(`RESULT-${r.folds[1].toRound + 1} `), "the newest round whole");
});

// (fails before: yes — a sub-agent's report went into a writer's summary, or with a fold's stub as its first words)
test("a folded round keeps a sub-agent's report as a chat's fold keeps it; a read's result goes", async () => {
  const r = await loop({ act: (n) => (n === 1 ? toolUse("a1", "agent", { prompt: "look", description: "looker" }) : toolUse(`r${n}`, "read", { path: `f${n}.txt` })) });
  const text = headOf(r.bodies[r.folds[0].round]);
  assert.match(text, /⚙ agent \(looker\) reported:\nREPORT-OF-a1: the sub-agent found the answer/);
  assert.match(text, /⚙ read f2\.txt → /);
  assert.ok(!text.includes("RESULT-2 "));
});

// (fails before: yes — no fold kept its originals for a later one to carry)
test("where recall no longer holds the earlier fold's originals the fold goes on: its lead says those rounds are no longer held", async () => {
  const r = await loop({ compact: { readRounds: async () => null } });
  assert.ok(r.folds.length >= 2);
  const [one, two] = r.folds.map((f) => r.bodies[f.round]);
  const a = r.folds[0].toRound;
  const b = r.folds[1].toRound;
  const lead = headOf(two).split("\n", 1)[0];
  const ref = String(foldLeadOf(lead)?.ref);
  assert.equal(lead, foldLead({ from: 1, to: b, ref, held: a + 1 }));
  assert.match(lead, new RegExp(`The originals of rounds 1–${a} are no longer held; filament_recall\\(\\{ result: "r:${ref}" \\}\\) brings back rounds ${a + 1}–${b} in full\\.\\]$`));
  assert.ok(linesOf(two).startsWith(`${linesOf(one)}\n`), "the earlier lines stay");
  const payload = String(r.store.get(ref));
  assert.ok(payload.includes(`RESULT-${a + 1} `) && !payload.includes("RESULT-1 "), "the pointer holds the rounds after them");
});

// A turn of long words and short results: a fold would free little and leave it over the line.
const long = (/** @type {number} */ n) => `Round ${n}: ${"a long thought kept whole ".repeat(200)}end of ${n}.`;

// (fails before: yes — a writer summarized the text, and the line asked again at every round)
test("a fold not worth a rewrite writes nothing: recall holds nothing, the conversation stays as it was, and the turn goes on past its line, said once", async () => {
  const r = await loop({ words: long, size: 10, reads: 10 });
  assert.equal(r.out.status, "done");
  assert.equal(r.summaries(), 0);
  assert.equal(r.store.size, 0, "nothing went to recall");
  assert.deepEqual(r.folds, []);
  assert.ok(r.bodies.every((b) => !JSON.stringify(b).includes("[Filament folded")), "no request was rewritten");
  for (let k = 1; k < r.bodies.length; k++) assert.deepEqual(r.bodies[k].messages.slice(0, r.bodies[k - 1].messages.length - 1), r.bodies[k - 1].messages.slice(0, -1), `request ${k + 1} extends request ${k}`);
  const held = r.events.filter((e) => e.type === "compaction" && e.result === "held");
  assert.equal(held.length, 1, "said once");
  assert.equal(held[0].instant, true);
  assert.match(roundCompactionWords(held[0]), /Instant fold keeps every text and the newest round whole/);
  const last = JSON.stringify(r.bodies.at(-1).messages);
  for (let n = 1; n <= 10; n++) assert.ok(last.includes(long(n)), `round ${n}'s words whole`);
});

// The fold's weighing (J5), each criterion alone: the line is set from the loop's own figures in a run with no line, and
// a Compact at the same step shows what folding rounds 1–4 frees there.
/** @param {number} size */
async function figures(size) {
  const free = await loop({ usable: 1e6, words: long, size, reads: 8 });
  const at = (/** @type {number} */ n) => Number(free.events.find((e) => e.type === "round-start" && e.round === n)?.context);
  const asked = await loop({ usable: 1e6, words: long, size, reads: 6, mail: (n) => (n === 5 ? [{ kind: "compact", text: "", from: "harness" }] : []) });
  const fold = asked.events.find((e) => e.type === "compaction" && e.toRound === 4);
  return { five: at(5), six: at(6), frees: fold.tokensBefore - fold.tokensAfter, before: fold.tokensBefore };
}
// (fails before: yes — a writer summarized at the line whatever the fold would free)
test("at the line the fold is made only where it frees a tenth of the line and leaves the request under it", async () => {
  // Lands under the line but frees less than a tenth of it.
  const small = await figures(60);
  assert.equal(small.before, small.six);
  const line = small.six - Math.floor(small.frees / 2);
  assert.ok(small.five < line && small.six - small.frees < line && small.frees < line / 10, JSON.stringify({ small, line }));
  const little = await loop({ usable: line, words: long, size: 60, reads: 8 });
  assert.equal(little.store.size, 0, "not made");
  assert.deepEqual(little.folds, []);
  // Frees a tenth of it but leaves the request over it.
  const big = await figures(300);
  const under = big.six - big.frees - 100;
  assert.ok(big.five < under && big.frees >= under / 10, JSON.stringify({ big, under }));
  const over = await loop({ usable: under, words: long, size: 300, reads: 8 });
  assert.equal(over.store.size, 0, "not made");
  assert.deepEqual(over.folds, []);
  for (const r of [little, over]) assert.equal(r.events.filter((e) => e.type === "compaction" && e.result === "held").length, 1);
});

// (fails before: yes — the line asked a writer to summarize the turn's rounds before the earlier turns gave way)
test("where the fold is not worth it, the earlier turns give way by the chat's method, and the turn's rounds stay whole", async () => {
  let asked = 0;
  const composed = [
    { role: "user", content: [{ type: "text", text: "[Filament folded turns 1–2.]\nEARLIER-TURNS-FOLDED" }] },
    { role: "assistant", content: [{ type: "text", text: "Understood." }] },
  ];
  const old = "old history ".repeat(1500);
  const r = await loop({
    words: long, size: 10, reads: 6,
    history: [{ role: "user", content: [{ type: "text", text: "turn 1" }] }, { role: "assistant", content: [{ type: "text", text: old }] }, { role: "user", content: [{ type: "text", text: "turn 2" }] }, { role: "assistant", content: [{ type: "text", text: old }] }],
    compact: { earlier: async () => { asked++; return { history: composed, fromTurn: 1, toTurn: 2, method: "fold", note: "compaction: turns 1–2 folded" }; } },
  });
  assert.equal(r.out.status, "done");
  assert.equal(asked, 1);
  assert.equal(r.summaries(), 0);
  assert.equal(r.store.size, 0, "no fold of the turn's rounds");
  // Its long words reach the line again later: the turn goes on past it, said once.
  assert.deepEqual(r.events.filter((e) => e.type === "compaction").map((e) => (e.earlier ? "earlier" : e.result || "fold")), ["earlier", "held"]);
  const last = JSON.stringify(r.bodies.at(-1).messages);
  assert.ok(last.includes("EARLIER-TURNS-FOLDED") && !last.includes("old history"));
  for (let n = 1; n <= 6; n++) assert.ok(last.includes(long(n)), `round ${n}'s words whole`);
});

// (fails before: yes — past the window a writer summarized; the local fold said "No model wrote this fold")
test("past the window the fold shortens the oldest text to fit, its lead says so, and recall holds it whole", async () => {
  const r = await loop({ words: long, size: 10, reads: 12, window: 9000 });
  assert.equal(r.out.status, "done", JSON.stringify(r.out));
  assert.equal(r.summaries(), 0);
  const fold = r.folds.find((f) => f.shortened);
  assert.ok(fold, JSON.stringify(r.events.filter((e) => e.type === "compaction")));
  assert.ok(fold.tokensAfter <= 3000, "it lands at the fold's target, half the line: no rewrite at every round");
  const lead = foldLeadOf(headOf(r.bodies[fold.round]));
  assert.equal(lead?.shortened, true);
  assert.match(headOf(r.bodies[fold.round]), /^\[Filament folded rounds 1–\d+ of this turn to fit the context window: tool results removed and the oldest text shortened\. filament_recall/);
  assert.ok(String(r.store.get(String(lead?.ref))).includes(JSON.stringify(long(1)).slice(1, -1)), "recall holds round 1's words whole");
  assert.match(roundCompactionWords(fold), /folded · no model call .* · tool results removed, the oldest text shortened to fit the window/);
  // A newest round past the target alone: the fold lands under the line, not merely in the window.
  const big = await loop({ words: long, size: (n) => (n === 6 ? 2400 : 10), reads: 12, window: 9000 });
  const under = big.folds.find((f) => f.shortened);
  assert.ok(under && under.tokensBefore > 9000 && under.tokensAfter > 3000 && under.tokensAfter < 6000, JSON.stringify(big.events.filter((e) => e.type === "compaction")));
});

// (fails before: yes — a size refusal in a fold chat was answered by a writer's summary)
test("a size refusal in a fold chat folds the older rounds with no model call before the retry", async () => {
  const r = await loop({ usable: 100_000, reads: 4, refuse: 4 });
  assert.equal(r.out.status, "done");
  assert.equal(r.summaries(), 0);
  const mark = r.events.find((e) => e.type === "compaction" && e.why === "overflow-refusal");
  assert.deepEqual([mark?.folded, mark?.instant], [true, true]);
  assert.match(roundCompactionWords(mark), /older rounds folded with no model call before the retry/);
  assert.equal(r.folds.length, 1);
  assert.match(headOf(r.bodies[4]), /^\[Filament folded rounds 1–2 of this turn: their tool results removed, every text kept whole\./);
});

// (fails before: yes — Compact asked a writer for a summary whatever the chat's method)
test("Compact during a fold chat's turn folds its older rounds with no model call; with one round there is nothing to fold", async () => {
  const r = await loop({ usable: 100_000, reads: 4, mail: (n) => (n === 3 ? [{ kind: "compact", text: "", from: "harness" }] : []) });
  assert.equal(r.summaries(), 0);
  assert.deepEqual(r.hooks, ["manual"]);
  assert.equal(r.folds.length, 1);
  assert.deepEqual([r.folds[0].manual, r.folds[0].fromRound, r.folds[0].toRound], [true, 1, 2]);
  assert.match(roundCompactionWords(r.folds[0]), /^⌁ Rounds 1–2 folded · no model call · .* · tool results removed, text kept whole · on your request$/);
  assert.ok(r.events.some((e) => e.type === "compacting" && e.instant && roundCompactingWords(e) === "⌁ Folding this turn's older rounds, no model call…"));
  const none = await loop({ usable: 100_000, reads: 2, mail: (n) => (n === 1 ? [{ kind: "compact", text: "", from: "harness" }] : []) });
  const little = none.events.find((e) => e.type === "compaction");
  assert.deepEqual([little?.result, little?.instant, little?.manual], ["little", true, true]);
  assert.equal(roundCompactionWords(little), "⌁ Compact asked — folding this turn's older rounds would free no room yet; nothing was folded");
  assert.equal(none.store.size, 0);
  // A fold that would make the request bigger is no room made either: a round whose sub-agent's report it keeps whole.
  const grows = await loop({
    usable: 100_000, reads: 3, words: () => "ok",
    act: (n) => (n === 1 ? toolUse("a1", "agent", {}) : toolUse(`r${n}`, "read", { path: `f${n}.txt` })),
    mail: (n) => (n === 2 ? [{ kind: "compact", text: "", from: "harness" }] : []),
  });
  assert.deepEqual(grows.events.filter((e) => e.type === "compaction").map((e) => [e.result, e.instant]), [["little", true]]);
  assert.equal(grows.store.size, 0);
});

// (fails before: yes — the loop's config carried no method; a side agent compacting by itself is unchanged)
test("the method is read as it stands each round, and a side agent in a fold chat compacts by itself", async () => {
  let summarized = false;
  const r = await loop({
    compact: {
      get method() { return summarized ? "fold" : "summary"; },
      summarize: async () => { summarized = true; return { text: "SUMMARY-OF-THIS-TURN'S-STEPS", by: "m" }; },
    },
  });
  assert.ok(summarized, "the first line went to the writer");
  const fold = r.folds[0];
  assert.ok(fold, "a later line folded with no model call");
  const head = headOf(r.bodies[fold.round]);
  const lead = foldLeadOf(head);
  assert.ok(lead && lead.held > 1, head.slice(0, 300));
  assert.ok(String(lead?.body).startsWith("SUMMARY-OF-THIS-TURN'S-STEPS\n"), "the summary stays, byte for byte");
  const side = await loop({ compact: { self: true } });
  assert.ok(side.summaries() > 0);
  assert.deepEqual(side.folds, []);
});

// (fails before: yes — what comes back said what is open and marked it heard whether the fold went in or not)
test("what is open is heard only with a fold that goes in", async () => {
  const made = await loop();
  assert.ok(made.folds.length >= 2);
  assert.equal(made.heard(), made.folds.length, "once a fold");
  const not = await loop({ words: long, size: 10, reads: 10 });
  assert.deepEqual(not.folds, []);
  assert.equal(not.heard(), 0, "a fold not made heard nothing");
});

// (fails before: yes — the earlier fold's originals were read at every round the turn sat past its line)
test("a turn held past its line reads nothing back: the earlier fold's originals are read once a fold is made", async () => {
  // Reads first, then long words: folds while they free room, then a stretch past the line where none is worth it.
  const r = await loop({ reads: 16, size: (n) => (n <= 6 ? 1000 : 10), words: (n) => (n <= 6 ? say(n) : long(n)) });
  assert.ok(r.folds.length >= 2);
  const held = r.events.filter((e) => e.type === "compaction" && e.result === "held");
  assert.equal(held.length, 1);
  assert.ok(r.bodies.length - held[0].round > 3, "several rounds past the line");
  assert.equal(r.reads(), r.folds.length - 1, "one read for each fold after the first");
});

// (fails before: yes — the shortened form went in with nothing to bring its text back)
test("where recall cannot keep the originals, past the window the fold goes in with every text whole, and the turn stops where no more room is freed", async () => {
  const r = await loop({ usable: 8500, window: 9000, words: long, size: 60, reads: 14, compact: { keepRounds: async () => { throw new Error("full"); } } });
  const [fold] = r.folds;
  assert.ok(fold && fold.tokensBefore > 9000 && fold.tokensAfter > 8500 && fold.tokensAfter <= 9000, JSON.stringify(r.events.filter((e) => e.type === "compaction")));
  assert.deepEqual([fold.saved, !!fold.shortened], [false, false]);
  assert.match(headOf(r.bodies[fold.round]), /^\[Filament folded rounds 1–\d+ of this turn: their tool results removed, every text kept whole\. Their originals are not held\.\]/);
  assert.equal(r.out.status, "stopped");
  assert.ok(r.bodies.every((b) => !JSON.stringify(b).includes("to fit the context window")), "nothing shortened");
  const last = JSON.stringify(r.bodies.at(-1).messages);
  for (let n = 1; n < r.bodies.length; n++) assert.ok(last.includes(long(n)), `round ${n}'s words whole`);
});

// (fails before: yes — a writer taking over after a fold summarized its lines without the pointer to their rounds)
test("a fold chat switched to summary mid-turn hands the fold's lead, its pointer with it, to the writer", async () => {
  /** @type {string[]} */
  const asked = [];
  let folded = false;
  const r = await loop({
    words: (n) => `${say(n)} ${"I keep this note whole. ".repeat(20)}`,
    compact: {
      get method() { return folded ? "summary" : "fold"; },
      keepRounds: async (/** @type {string} */ text) => { folded = true; return pointerOf(text); },
      summarize: async (/** @type {string} */ transcript) => { asked.push(transcript); return { text: "SUMMARY-OF-THIS-TURN'S-STEPS", by: "m" }; },
    },
  });
  assert.ok(r.folds.length >= 1 && asked.length >= 1, JSON.stringify(r.events.filter((e) => e.type === "compaction")));
  assert.ok(asked[0].includes(headOf(r.bodies[r.folds[0].round])), "the fold's head whole, its pointer with it");
  // A writer that declines: the loop's own fold keeps the fold's head whole above its lines.
  let switched = false;
  const local = await loop({
    reads: 16, size: (n) => (n <= 6 ? 1000 : 10), words: (n) => (n <= 6 ? say(n) : long(n)),
    compact: {
      get method() { return switched ? "summary" : "fold"; },
      keepRounds: async (/** @type {string} */ text) => { switched = true; return pointerOf(text); },
      blockedWriter: () => switched,
    },
  });
  const later = local.events.find((e) => e.type === "compaction" && !e.instant && e.toRound > 0);
  assert.ok(local.folds.length >= 1 && later, JSON.stringify(local.events.filter((e) => e.type === "compaction")));
  assert.ok(headOf(local.bodies[later.round]).includes(headOf(local.bodies[local.folds[0].round])));
});

test("the fold's lead, read back; the page's words for an Instant fold", () => {
  const cases = [
    [{ from: 1, to: 4, ref: "0123abcd" }, '[Filament folded rounds 1–4 of this turn: their tool results removed, every text kept whole. filament_recall({ result: "r:0123abcd" }) brings the rounds back in full.]'],
    [{ from: 1, to: 1, ref: "0123abcd" }, '[Filament folded round 1 of this turn: its tool results removed, every text kept whole. filament_recall({ result: "r:0123abcd" }) brings the rounds back in full.]'],
    [{ from: 1, to: 9, ref: "0123abcd", shortened: true }, '[Filament folded rounds 1–9 of this turn to fit the context window: tool results removed and the oldest text shortened. filament_recall({ result: "r:0123abcd" }) brings the rounds back whole.]'],
    [{ from: 1, to: 9, ref: "0123abcd", held: 5 }, '[Filament folded rounds 1–9 of this turn: their tool results removed, every text kept whole. The originals of rounds 1–4 are no longer held; filament_recall({ result: "r:0123abcd" }) brings back rounds 5–9 in full.]'],
    [{ from: 1, to: 9, ref: null }, "[Filament folded rounds 1–9 of this turn: their tool results removed, every text kept whole. Their originals are not held.]"],
  ];
  for (const [o, want] of /** @type {[any, string][]} */ (cases)) {
    assert.equal(foldLead(o), want);
    assert.deepEqual(foldLeadOf(`${want}\nlines`), { from: o.from, to: o.to, ref: o.ref, held: o.ref ? o.held ?? o.from : o.from, shortened: !!o.shortened, body: "lines" });
    // A writer's summary is read as one; a fold's lines are no summary (a later transcript cuts them as any words).
    assert.equal(roundsSummaryOf(`${want}\nlines`), null);
  }
  assert.equal(foldLeadOf("[Filament compacted rounds 1–4 of this turn into the summary below. Carry on from it where the work stands, without recapping it.]\nS"), null);
  const e = { type: "compaction", fromRound: 3, toRound: 7, tokensBefore: 45_000, tokensAfter: 22_000, method: "fold", instant: true, saved: true, costUsd: 0 };
  assert.equal(roundCompactionWords(e), "⌁ Rounds 3–7 folded · no model call · 45k → 22k · tool results removed, text kept whole");
  assert.equal(roundCompactionWords({ ...e, saved: false }), "⌁ Rounds 3–7 folded · no model call · 45k → 22k · tool results removed, text kept whole · originals not saved");
  // A reader beside the running turn hears a fold as one (fails before: yes — "Filament summarized this turn's rounds").
  const beside = newestCompaction([{ ...e, round: 8, summary: "LINES" }]);
  assert.equal(compactionWords(/** @type {any} */ (beside)), "[Filament folded this turn's rounds up to round 7 here to make room, with no model call: their tool results are gone from the agent's window, and this fold stands for them:]\n\nLINES");
});

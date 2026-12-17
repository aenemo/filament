// @ts-check
// HarnessV3-Launch LD-D6 (2026-10-03): one number for the window, everywhere — on the page. The meter shows what the
// session holds now: a call stopped before the provider counted it is no figure (F23: the meter fell to 0 % after a
// Stop), and once a compaction was written since the newest model turn the figure is the server's measure of the next
// request (F20: the meter read 8 % before Compact now and 8 % after). Every percent in the popover is a share of the
// window (F10). And a turn Filament answers itself is not compacted at its start: which messages those are is read once,
// for the chat-command stage and the sessions service alike.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as history from "../src/ui/harness/conversation/history.js";
import * as context from "../src/ui/harness/widgets/context.js";
import { lift } from "./helpers/app-lift.js";
import { chatCommandOf } from "../src/app/commands/recognize.js";
import { fakeH, fakeDrawIn, textOf } from "./helpers/fake-dom.js";
import { startApp, fakeUpstream, anthropicReply } from "./helpers/app.js";

const { heldFigure, recordHeld, factsHeld, factsAfterCompaction, windowFacts, contextWidget } = context;
const { lastReplySpeed, meterTurnOf } = history;

// (fails before: yes — a record that measured nothing was the figure: 0, "known")
test("a record that measured nothing is no figure: the facts stand, else the estimate", () => {
  const stopped = { tokens: { input: 0, output: 0 } };
  assert.equal(recordHeld(stopped), 0);
  assert.equal(recordHeld({ tokens: { input: 100, cacheRead: 900 } }), 1000);
  assert.equal(recordHeld({ tokens: { input: 1 } }, { input_tokens: 10, cache_read_input_tokens: 20 }), 30, "the reply's usage before the columns");
  assert.deepEqual(heldFigure({ rec: stopped, facts: { held: 300 }, estimate: 7 }), { tokens: 300, known: true });
  assert.deepEqual(heldFigure({ rec: stopped, estimate: 7 }), { tokens: 7, known: false });
  assert.deepEqual(heldFigure({ facts: { held: 0 }, estimate: 7 }), { tokens: 7, known: false }, "facts that counted nothing either");
  assert.equal(factsHeld({ held: 1000, context: { held: 9000 } }), 9000, "an agent turn's newest round");
  assert.equal(factsHeld(null), 0);
});

// (fails before: yes — the speed came from the meter's last measurement, even on a rewound turn)
test("the composer's last Codex request follows the visible reply even without a token count", () => {
  const speed = { choice: "standard", thread: "fast", served: null };
  const reply = { status: "done", facts: { upstream: "cx", codexSpeed: speed } };
  const rewound = { status: "done", rewound: { at: 1 }, facts: { upstream: "cx", codexSpeed: { choice: "fast" } } };
  const turns = [reply, rewound, { command: true }, { status: "streaming" }];
  assert.deepEqual(lastReplySpeed(turns, "cx"), speed);
  assert.equal(lastReplySpeed(turns, "other"), null);
  assert.equal(lastReplySpeed([...turns, { status: "stopped" }], "cx"), null);
  assert.deepEqual(lastReplySpeed([{ status: "done", rec: { upstream: "cx", acp: { codexSpeed: speed } } }], "cx"), speed);
});

// (fails before: yes — the stopped turn was the meter's turn)
test("the meter's turn is the newest that measured something; one the page cannot judge yet still counts", () => {
  const model = { n: 1, status: "done", facts: { held: 300 }, requestId: "r1" };
  const stopped = { n: 2, status: "stopped", facts: { held: 0 }, requestId: "r2" };
  const unread = { n: 3, status: "done", requestId: "r3" };
  /** @param {any} t */
  const heldOf = (t) => (t.facts ? factsHeld(t.facts) : null);
  assert.equal(meterTurnOf([model, stopped], heldOf), model, "the Stop keeps the figure before it");
  assert.equal(meterTurnOf([model, stopped, unread], heldOf), unread, "a record not read yet is asked for, not skipped");
  assert.equal(meterTurnOf([stopped], heldOf), null, "nothing measured: nothing held");
});

// (fails before: yes — none of it existed; the meter kept the last request's figure through a compaction)
test("a newer compaction outranks a receipt until a turn measures again", () => {
  const done = { n: 9, status: "done", facts: { held: 90_000 }, boundariesAfter: /** @type {any[]} */ ([]) };
  const row = { type: "compaction", id: 4, afterTurn: 9, method: "summary", detail: { after: 32_000, exact: false } };
  const live = { n: 10, status: "streaming", boundaries: [row] };
  const turns = [done, live];
  const picked = () => history.meterCompactionOf(turns, meterTurnOf(turns, t => factsHeld(t.facts)));
  assert.equal(picked(), row);
  const fold = { ...row, id: 5, method: "fold", detail: { after: 25_000, exact: true } };
  done.boundariesAfter.push(fold, { ...row, id: 7, detail: { copy: true, after: 3 } }, { ...row, id: 8, method: "own", detail: { during: 9, after: 4 } });
  assert.equal(picked(), fold, "later copy-only records never took over the session");
  history.afterCompactionUndo(turns, 5, 4);
  assert.equal(picked(), row);
  Object.assign(live, { status: "done", facts: { held: 33_000 } });
  assert.equal(picked(), null, "the next measured turn stands");
  live.rewound = true;
  done.boundariesAfter.push(row);
  assert.equal(picked(), row, "a rewound turn cannot replace a measured row");
  done.boundariesAfter.pop();
  live.rewound = false;
  Object.assign(live, { status: "stopped", facts: { held: 0 } });
  assert.equal(picked(), row, "a stop with no count keeps the after figure");
  history.afterCompactionUndo(turns, 4, null);
  assert.equal(picked(), null);
  const partial = { ...row, id: 10, kind: "autofit", afterTurn: 3, at: 50 };
  done.startedAt = 20;
  done.endedAt = 30;
  done.boundariesAfter.push(partial);
  assert.equal(picked(), partial, "autofit can cover only a prefix but measures the whole chat");
  partial.at = 10;
  assert.equal(picked(), null);
});

test("a compaction count on the feed arrives before its full response, without losing text or restoring Undo", () => {
  const t = { n: 1, status: "done", boundariesAfter: [] };
  const chat = { turns: [t] };
  const { placeCompaction } = lift(["placeCompaction", "undoOnlyOn"], {
    ...history, state: { currentId: "c" }, chatOf: () => chat, transcript: { drawBoundaries() {} }, bustPreview() {},
  });
  const row = { type: "compaction", id: 7, method: "summary", afterTurn: 1, detail: { after: 12500 }, undoable: true };
  placeCompaction(chat, { ...row, partial: true });
  assert.equal(history.meterCompactionOf(chat.turns, t).detail.after, 12500);
  history.afterCompactionCost(chat.turns, 7, { calls: 1, paid: null, list: null });
  history.undoEnded(chat.turns);
  placeCompaction(chat, { ...row, text: "Summary" });
  placeCompaction(chat, { ...row, partial: true });
  assert.equal(t.boundariesAfter.length, 1);
  const [b] = t.boundariesAfter;
  assert.deepEqual([b.text, b.detail.cost.calls, b.undoable], ["Summary", 1, false]);
  const read = [{ n: 1, status: "done" }];
  for (const heard of chat.rowsHeard) history.afterCompactionPlaced(read, heard.row);
  assert.equal(read[0].boundariesAfter[0].text, "Summary", "a transcript requested before the response cannot lose the text");
});

test("the Compact response wins before a queued turn starts and a late preview cannot undo it", async () => {
  const row = { type: "compaction", id: 3, afterTurn: 1, method: "summary", detail: { after: 24_000, exact: false } };
  const done = { n: 1, status: "done", rec: { tokens: { input: 85_000 } }, boundariesAfter: /** @type {any[]} */ ([]) };
  /** @type {{ live: { meter?: { tokens: number } } | null, [key: string]: any }} */
  const chat = { chainId: "c", turns: [done], live: null, view: { settings: { window: { tokens: 100_000 }, flat: { "context.compaction.thresholdPercent": 85 } } } };
  const figures = {};
  const composer = {
    setFacts: facts => Object.assign(figures, { facts, liveHeld: 0 }),
    setRecord: rec => Object.assign(figures, { rec, liveHeld: 0 }),
    setLiveHeld: tokens => { figures.liveHeld = tokens; },
    setCall() {}, setUsedAt() {}, setLiveOut() {}, setRunWindow() {}, setMove() {},
  };
  const previews = [];
  const { paintMeter, compactAsk, compactionUndone } = lift([
    "paintMeter", "meterRecords", "meterBack", "compactAsk", "placeCompaction", "undoOnlyOn", "compactionUndone",
    "previewKeyOf", "previewCache", "bustPreview",
  ], {
    ...history, ...context, composer, state: { currentId: "c" }, chatOf: () => chat, sessionChat: () => chat,
    opening: new WeakSet(), POPPED: "", plainPreview: () => new Promise(resolve => previews.push(resolve)),
    api: async () => ({ boundary: row, compaction: row }), widgets: { paint() {} }, transcript: { drawBoundaries() {} },
    compactionFacts: () => "", compactionWords: () => "", toast() {}, repaintContextHow() {},
  });
  const held = () => heldFigure(figures).tokens;
  paintMeter(chat);
  assert.equal(held(), 85_000);
  assert.equal(await compactAsk(chat, { sending: true }), true);
  assert.equal(held(), 24_000, "without awaiting the next dry composition");
  assert.deepEqual([figures.facts.context.window, figures.facts.context.usable, figures.facts.context.verdict, figures.facts.context.estimated], [100_000, 85_000, null, true]);
  chat.live = {};
  paintMeter(chat);
  previews[0]({ current: { compactedSince: true, whole: 70_000 } });
  await Promise.resolve();
  assert.equal(held(), 24_000, "a turn is live without a first receipt");
  chat.live.meter = { tokens: 25_000 };
  paintMeter(chat);
  assert.equal(held(), 25_000, "a late notification cannot erase a live count");
  chat.live = null;
  compactionUndone(chat, 3, null);
  previews[1]({ current: { compactedSince: true, whole: 24_000 } });
  await Promise.resolve();
  assert.equal(held(), 85_000, "an answer requested before Undo no longer owns the meter");
  done.boundariesAfter.push({ ...row, id: 4, method: "own", detail: {} });
  paintMeter(chat);
  assert.ok(figures.facts.unsaid && !figures.rec, "the agent gave no after count");
  done.boundariesAfter[0].detail.after = 22000;
  paintMeter(chat);
  assert.equal(held(), 22000);
  assert.equal(figures.facts.context.source, "agent");
});

// (fails before: yes — the lead's X12 D2, D3: after a change of model the meter weighed the newest turn's count in the
// next model's window, and nothing said the move the next message makes)
test("a move to another reader waits beside the meter: its window held until the preview says, then the move, weighed once per state", async () => {
  const done = { n: 1, status: "done", settingsHash: "h1", facts: { held: 64_000, context: { held: 64_000, window: 200_000 } }, boundariesAfter: [] };
  /** @type {any} */
  const chat = { chainId: "c", turns: [done], live: null, view: { settings: { hash: "h2", window: { tokens: 1_000_000 } } } };
  /** @type {any[]} */
  const moves = [];
  const composer = { setFacts() {}, setRecord() {}, setLiveHeld() {}, setCall() {}, setUsedAt() {}, setLiveOut() {}, setRunWindow() {}, setMove: (/** @type {any} */ m) => moves.push(m) };
  /** @type {((p: any) => void)[]} */
  const previews = [];
  /** @type {string[]} */
  const asked = [];
  /** @type {(r: any) => void} */
  let answer = () => {};
  const { paintMeter } = lift(["paintMeter", "meterRecords", "meterBack", "weighMove", "previewKeyOf", "previewCache"], {
    ...history, ...context, composer, state: { currentId: "c" }, chatOf: () => chat, sessionChat: () => chat,
    opening: new WeakSet(), POPPED: "", plainPreview: () => new Promise(resolve => previews.push(resolve)),
    api: (/** @type {string} */ path) => (asked.push(path), new Promise(resolve => { answer = resolve; })),
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  paintMeter(chat);
  assert.deepEqual(moves.at(-1), { pending: true }, "the settings changed since the newest turn: whether they move the chat is not known yet");
  previews[0]({ current: { whole: 9_000, window: 1_000_000 }, moving: { fromAgent: true } });
  await settle();
  assert.deepEqual([moves.at(-1), asked], [{ fromAgent: true }, ["/sessions/c/switch/next"]], "the side that answered last at once, then the move asked for");
  const move = { from: "Codex", to: "m-2", loop: true, fromAgent: true, way: "fold", by: null, starts: 9_000, window: 1_000_000, usable: 850_000 };
  answer({ move });
  await settle();
  assert.deepEqual(moves.at(-1), move);
  paintMeter(chat);
  assert.deepEqual(moves.at(-1), move, "a repaint of the same state keeps the move");
  previews[1]({ current: { whole: 9_000 }, moving: { fromAgent: true } });
  await settle();
  assert.deepEqual(asked, ["/sessions/c/switch/next"], "weighed once per state");
  chat.live = {};
  paintMeter(chat);
  assert.equal(moves.at(-1), null, "a turn running: the gauge is the running reader's");
  chat.live = null;
  chat.view.settings.hash = "h1";
  paintMeter(chat);
  assert.equal(moves.at(-1), null, "the settings of the newest turn: nothing moves, nothing waits");
  previews[2]({ current: { whole: 64_000 } });
  await settle();
  assert.deepEqual([moves.at(-1), chat.move?.value], [null, null]);
});

test("after a compaction the meter reads the server's measure of the next request: exact, with no stale verdict", () => {
  assert.equal(factsAfterCompaction({ compactedSince: false, whole: 900 }), null, "nothing compacted since the last turn: its request stands");
  assert.equal(factsAfterCompaction(null), null);
  const after = factsAfterCompaction({ compactedSince: true, tokens: 600, fixed: 300, whole: 900, window: 10000, usable: 8500 });
  assert.deepEqual(heldFigure({ facts: after, estimate: 7 }), { tokens: 900, known: true }, "drawn exact, not as an estimate");
  const view = { settings: {}, facts: { context: { window: 10000, usable: 8500, verdict: "over" } } };
  assert.deepEqual(windowFacts(view, { rec: null, facts: after }), { window: 10000, source: null, usable: 8500, verdict: null }, "the last request's verdict is not the next one's");
  const app = readFileSync("src/ui/harness/app.js", "utf8");
  assert.match(app, /const after = factsAfterCompaction\(p\?\.current\) \|\| factsOfFreshStart\(p\?\.current\);/, "paintMeter reads the preview");
  assert.match(app, /meterTurnOf\(chat\.turns, \(t\) => /, "and judges each turn by what it measured");
  const body = (/** @type {string} */ head) => app.slice(app.indexOf(head), app.indexOf("\n}\n", app.indexOf(head)));
  assert.match(body("async function compactAsk("), /if \(chatOf\(state\.currentId\) === chat\) paintMeter\(chat\);\s*return true;/, "compactNow repaints the meter");
  assert.match(body("function compactionUndone("), /if \(!open\) return;[^]*\bpaintMeter\(chat\);$/, "an Undo, here or in another tab, repaints the open chat's meter");
});

/** The Context instrument over a live figure the test hands it. @param {any} live */
const panelOf = (live) => {
  /** @type {any} */
  const ctx = {
    view: () => ({ settings: { window: { tokens: 200000, source: "operator" }, flat: { "context.compaction.thresholdPercent": 85 } }, facts: null }),
    hasSession: () => true,
    live: () => live,
    compact() {},
    dryRun() {},
    scrollToTurn: () => true,
  };
  return /** @type {any} */ (contextWidget(ctx, { h: /** @type {any} */ (fakeH), drawIn: fakeDrawIn })).panel(fakeH, () => {});
};
/** Every node under `el` whose class list holds `cls`. @param {any} el @param {string} cls @returns {any[]} */
const findAll = (el, cls, out = /** @type {any[]} */ ([])) => {
  if (!el || typeof el !== "object") return out;
  if (String(el.attrs?.class || "").split(/\s+/).includes(cls)) out.push(el);
  for (const k of el.kids || []) findAll(k, cls, out);
  return out;
};

// (fails before: yes — the legend said each part's share of what was used: System & tools 63 %)
test("every percent in the popover is a share of the window, as the arcs are", () => {
  // An agent turn that ended at 9,000 of a 200,000-token window: system and tools 5,700, the rest the conversation.
  const comp = { userText: 400, assistantText: 400, toolUse: 400, toolResult: 8000, thinking: 0, subagents: 4000, system: 12000, tools: 8000 };
  const rec = { tokens: { input: 100, cacheRead: 900 }, view: { historyTokens: 500, shapedTokens: 500, composition: { userText: 400, system: 12000, tools: 8000 } }, context: { window: 200000, last: { held: 9000, rounds: 3, composition: comp } } };
  const body = panelOf({ rec, usage: null, facts: null, liveOut: 0, estimate: 0, streaming: false });
  const rows = Object.fromEntries(findAll(body, "inst-legend-row").map((r) => [textOf(findAll(r, "inst-legend-label")[0]), textOf(findAll(r, "inst-legend-share")[0] || {})]));
  assert.deepEqual(rows, { "System & tools": "3%", Messages: "<1%", "Tool work": "1%", "Sub-agents": "<1%", "Room to your line": "" }, JSON.stringify(rows));
});

// (fails before: yes — nothing said where a figure with no parts came from)
test("a figure measured after a compaction says so in the popover, drawn exact", () => {
  const facts = factsAfterCompaction({ compactedSince: true, whole: 9000, window: 200000, usable: 170000 });
  const body = panelOf({ rec: null, usage: null, facts, liveOut: 0, estimate: 0, streaming: false });
  const text = textOf(body);
  assert.match(text, /Measured after the compaction: the next request as Filament composes it now/);
  assert.match(text, /9K of 200K/, "no ≈: the server's measure, not the loop's running estimate");
  assert.doesNotMatch(text, /≈/);
});

// (fails before: yes — the sessions service read a command by its first character, so "/tmp/x …" was one)
test("which messages are Filament's own commands: read once, in the stage's order", () => {
  const memory = {
    cfg: () => ({ commands: { prefix: "@mem" } }),
    isOpen: () => true,
  };
  /** @param {string} text @param {boolean} [situated] */
  const kind = (text, situated = true) => chatCommandOf(text, { memory, situated })?.kind ?? null;
  assert.equal(kind("/autofit 10"), "autofit");
  assert.equal(kind("/autofit"), "autofit");
  assert.equal(kind("@mem status"), "mem");
  assert.equal(kind("@mem status", false), null, "`@mem` is memory's reading");
  // (fails before: yes — the owner's rules of 10-31: /trim answered a client's chat; there is no such command now)
  assert.equal(kind("/trim now"), null, "no /trim: the model's words");
  assert.equal(kind("/compact"), "compact");
  assert.equal(kind("/view keep 2"), null, "no /view: there is no choice of how earlier turns go");
  assert.equal(kind("/set loop.resultCapChars 9000"), "settings");
  assert.equal(kind("/preset plain"), null, "no /preset: there are no presets (the owner's of 11-07)");
  assert.equal(kind("/subagent list"), "subagent");
  assert.equal(kind("/goal ship it"), "goal");
  assert.equal(kind("/tmp/out.txt came out empty — why?"), null, "a path is the model's");
  assert.equal(kind("@src/app.js — what does it do?"), null, "so is a mention");
  assert.equal(kind("/status"), null, "the status trio hangs on the route: each caller reads it");
});

// (fails before: no — it pins the stage's own reading, which the mutation pass found unpinned once the reading moved)
test("a request memory stays out of: `@mem …` is the model's words, sent on untouched; `/trim …` is the model's everywhere", async () => {
  const up = await fakeUpstream((call) => (call.kind === "anthropic" ? anthropicReply("from the model", { model: String(call.body?.model || "m") }) : undefined));
  // The operator keeps memory away from m-1 (Memory settings, excluded models): its requests are never situated. m-2's
  // are, so `@mem` there is Filament's to answer; `/trim` is no command of Filament's (the owner's rules of 10-31).
  const shim = await startApp({
    configure: (cfg) => {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
      cfg.routes = [{ match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.memory = { ...cfg.memory, capture: { ...cfg.memory?.capture, excludeModels: ["m-1"] } };
    },
  });
  try {
    for (const [text, situatedToo] of [["@mem status", false], ["/trim now", true]]) {
      for (const [model, theModels] of [["m-1", true], ["m-2", situatedToo]]) {
        up.reset();
        const r = await shim.post("/v1/messages", { model, max_tokens: 64, messages: [{ role: "user", content: text }] });
        const body = await r.text();
        assert.equal(r.status, 200, body);
        assert.equal(/from the model/.test(body), theModels, `${text} to ${model}: ${theModels ? "the model answered" : "Filament answered"} — ${body.slice(0, 200)}`);
        assert.equal(up.received.filter((c) => c.kind === "anthropic").length, theModels ? 1 : 0, `${text} to ${model}`);
      }
    }
  } finally {
    await shim.stop();
    await up.close();
  }
});

// (fails before: yes — the map's header weighed the history alone, a strategy card said a bare number, and the
// anatomy's percents were shares of the request; proposal_ux M5: the map is the Next request pane's)
test("the Next request pane weighs the whole request: Filament's part, the conversation and the draft, on the window's scale", () => {
  const src = readFileSync("src/ui/harness/panes/next-request.js", "utf8");
  assert.match(src, /key: "fixed".*title: "[^"]*prompt[^"]*tools[^"]*[Gg]oal/);
  assert.match(src, /const values = \{ fixed: Number\(c\.fixed\) \|\| 0, conversation: Number\(c\.tokens\) \|\| 0, draft: draftTokens \};/, "the parts: the loop's, the history, your draft");
  assert.match(src, /const whole = parts\.reduce\(\(n, p\) => n \+ p\.value, 0\);/, "the figure is the whole request");
  assert.match(src, /` of \$\{fmt\.n\(win\)\} tokens · \$\{Math\.min\(100, Math\.round\(\(whole \/ win\) \* 100\)\)\}%`/, "its percent is a share of the window");
  assert.match(src, /\{ total: win \|\| whole, tall: true, notch: win && c\.usable \? Number\(c\.usable\) \/ win : null \}/, "the bar on the window's scale, the line where room is made");
});

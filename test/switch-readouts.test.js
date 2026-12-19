// @ts-check
// What the page reads of a chat's running turn follows what that turn runs on, as its run says it, and the settings once
// it ends (the owner's of 12-05: "i should be able to switch models and efforts in a running turn"): a change of the
// chat's model or effort made while it runs moves the settings and the pickers at once, and the turn only at its next
// step or its end. The Context ring's window and the model it names, the meter's reading of a coding agent's session,
// the coder named and whose plan the chat spends, the session's model the pool reads, and the pickers' line saying when
// a change picked reaches the turn.
import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { windowFace, windowFacts } from "../src/ui/harness/widgets/context.js";
import { switchRunsLine } from "../src/ui/harness/conversation/interaction.js";
import { createModelSelect } from "../src/ui/harness/composer/model.js";
import { createEffortControl } from "../src/ui/harness/composer/effort.js";
import { createComposer } from "../src/ui/harness/composer/composer.js";
import { prettyModel } from "../src/ui/harness/lib/families.js";
import { WIDGETS } from "../src/ui/harness/widgets/registry.js";
import { stubDocument } from "./helpers/dom-stub.js";
import { fakeH, fakeDrawIn, textOf } from "./helpers/fake-dom.js";
import { APP_SRC, lift } from "./helpers/app-lift.js";

const g = /** @type {any} */ (globalThis);
/** @type {ReturnType<typeof stubDocument>} */
let doc;
beforeEach(() => {
  doc = stubDocument();
  const kept = new Map();
  g.localStorage = { getItem: (/** @type {string} */ k) => kept.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => kept.set(k, v), removeItem: (/** @type {string} */ k) => kept.delete(k) };
});
afterEach(() => {
  delete g.localStorage;
  doc.restore();
});

/** What a loop turn runs on: Claude Opus 5.5 at High. */
const ON = Object.freeze({ upstream: "anthropic", agent: false, base: "claude-opus-5-5", effort: "high", fast: false, flex: false, window: 200_000, name: "anthropic/claude-opus-5-5" });
/** The same model at Low. @type {any} */
const EFFORT = Object.freeze({ id: 3, kind: "effort", changed: ["effort"], cache: "rewrites", account: false, name: "anthropic/claude-opus-5-5", to: { ...ON, effort: "low" }, problem: null, follows: null, carry: null, cannot: null, stays: null });
/** A move to Claude Code, a coding agent: another engine. @type {any} */
const ENGINE = Object.freeze({ id: 5, kind: "engine", changed: ["agent", "upstream"], cache: "cold", account: false, name: "cc/claude-sonnet-5-5", to: { upstream: "cc", agent: true, agentKey: "cc", base: "claude-sonnet-5-5", effort: null, fast: false, flex: false }, problem: null, follows: null, carry: null, cannot: null, stays: null });

// (fails before: yes — the ring read the settings' window while a turn ran: a change of the model made meanwhile drew
// the turn against the new model's window and line before it ran on it)
describe("the Context ring while a turn runs", () => {
  /** The settings' window: other-model's 100,000, from its upstream's card. */
  const VIEW = { settings: { window: { tokens: 100_000, source: "operator", model: "other-model" }, flat: { "context.compaction.thresholdPercent": 80 } }, facts: null };
  /** The window a loop turn's run said it runs against: brain-model's 200,000 tokens, its line at 170,000. */
  const RUNS = { window: 200_000, source: "builtin", usable: 170_000 };
  const LIVE = { rec: null, usage: null, facts: null, liveOut: 0, estimate: 0, streaming: true, liveHeld: 120_000, liveOutBase: 0, agent: false };

  test("the window its run says it runs against, with its source and line; the settings' once it ends", () => {
    assert.deepEqual(windowFacts(VIEW, { ...LIVE, runWindow: RUNS }), { window: 200_000, source: "builtin", usable: 170_000, verdict: null });
    assert.deepEqual(windowFacts(VIEW, { ...LIVE, streaming: false, runWindow: RUNS }), { window: 100_000, source: "operator", usable: null, verdict: null }, "ended: the settings'");
    // A run that says it knows no window holds no line: the settings' window drawn here was a line the turn did not hold
    // (the P0 review of 12-19: a 258K line on the ring while the turn weighed by nothing).
    assert.deepEqual(windowFacts(VIEW, { ...LIVE, runWindow: { ...RUNS, window: null } }), { window: null, source: "builtin", usable: null, verdict: null }, "a run that knows no window: none");
    assert.deepEqual(windowFacts(VIEW, { ...LIVE, runWindow: null }), { window: 100_000, source: "operator", usable: null, verdict: null });
  });

  test("a coding agent's own named window still wins over what its run says Filament reads for it", () => {
    assert.deepEqual(windowFacts(VIEW, { ...LIVE, agent: true, liveWindow: 150_000, runWindow: RUNS }), { window: 150_000, source: "agent", usable: null, verdict: null });
  });

  test("the share and the line are the run's: 120K of brain-model's 200K, under its line, where other-model's 100K would be past it", () => {
    const ran = windowFace(VIEW, { ...LIVE, runWindow: RUNS });
    assert.deepEqual([ran.window, ran.fill, ran.tone, ran.line?.tokens], [200_000, 0.6, "", 160_000]);
    const settings = windowFace(VIEW, { ...LIVE, runWindow: null });
    assert.deepEqual([settings.window, settings.fill, settings.tone], [100_000, 1, "error"], "what the ring said before");
  });

  // (fails before: yes — the popover said the settings' model and window while the turn ran on another; with the run's
  // window read alone, it named that window by the settings' model: "Other Model · 200K window")
  test("the popover names the window by the model the turn runs on, the settings' once it ends", () => {
    const state = { live: /** @type {any} */ ({ ...LIVE, runWindow: RUNS }) };
    const ctx = /** @type {any} */ ({ view: () => VIEW, hasSession: () => true, live: () => state.live, turns: () => [], subagents: { sessionModel: () => "brain-model" } });
    const spec = WIDGETS.context(ctx, { h: fakeH, drawIn: fakeDrawIn });
    assert.ok(textOf(spec.panel?.(fakeH, () => {})).includes(`${prettyModel("brain-model")} · 200K window`));
    state.live = { ...LIVE, streaming: false, runWindow: null };
    assert.ok(textOf(spec.panel?.(fakeH, () => {})).includes(`${prettyModel("other-model")} · 100K window`));
  });
});

// (fails before: yes — the pickers said nothing of a turn running: a pick moved the chip, and nothing said the turn
// ran on as it was until its step or its end)
describe("what the pickers say while a turn runs", () => {
  const sw = (/** @type {any} */ pending) => /** @type {any} */ ({ on: ON, pending, move: null });

  test("nothing running, or nothing said of what it runs on: no line", () => {
    assert.equal(switchRunsLine({ runs: null, sw: null }), null);
    assert.equal(switchRunsLine({ runs: "", sw: { on: null, pending: null, move: null } }), null);
  });

  // (fails before: yes — the owner's of 12-19, "no need to show this line": with no change made the pickers said what
  // the turn runs on and how a change would reach it, the card over the box asking once one is)
  test("no change made: no line, on the loop and on a coding agent", () => {
    assert.equal(switchRunsLine({ runs: "claude-opus-5-5", sw: null }), null);
    const agentOn = /** @type {any} */ ({ upstream: "cc", agent: true, agentKey: "cc", base: "claude-sonnet-5-5", effort: null, fast: false, flex: false, name: "cc/claude-sonnet-5-5" });
    assert.equal(switchRunsLine({ runs: "claude-sonnet-5-5", sw: { on: agentOn, takes: ["model", "effort"], pending: null, move: null } }), null);
    assert.equal(switchRunsLine({ runs: "claude-sonnet-5-5", sw: { on: agentOn, takes: [], pending: null, move: null } }), null);
    assert.equal(switchRunsLine({ runs: null, sw: sw(null) }), null);
  });

  // (fails before: yes — the Product review of 12-14: "this turn goes on on Claude Opus 5.5 to its end")
  test("a change made: at the next step once chosen, else from the next turn, the card's step offered while unanswered", () => {
    const runs = "claude-opus-5-5";
    assert.equal(switchRunsLine({ runs, sw: sw(EFFORT) }), "You changed the effort from High to Low: this turn finishes on Claude Opus 5.5, and the next turn takes the change. Choose its next step on the card over the box to switch sooner.");
    assert.equal(switchRunsLine({ runs, sw: sw({ ...EFFORT, follows: true }) }), "You changed the effort from High to Low: this turn takes it at its next step.");
    assert.equal(switchRunsLine({ runs, sw: sw({ ...EFFORT, follows: false }) }), "You changed the effort from High to Low: this turn finishes on Claude Opus 5.5, and the next turn takes the change.");
    for (const why of [{ stays: "cc-a takes a change of its model or effort at its next turn" }, { cannot: "its provider refused" }, { problem: "no route takes it" }]) {
      assert.equal(switchRunsLine({ runs, sw: sw({ ...EFFORT, follows: true, ...why }) }), "You changed the effort from High to Low: this turn finishes on Claude Opus 5.5, and the next turn takes the change.", `none at its step: ${JSON.stringify(why)}`);
      assert.equal(switchRunsLine({ runs, sw: sw({ ...EFFORT, ...why }) }), "You changed the effort from High to Low: this turn finishes on Claude Opus 5.5, and the next turn takes the change.", `unanswered, none at its step to offer: ${JSON.stringify(why)}`);
    }
  });

  test("a move to another engine: the turn ends at its next step once chosen, else runs to its end", () => {
    const runs = "claude-opus-5-5";
    assert.equal(switchRunsLine({ runs, sw: sw({ ...ENGINE, follows: true }) }), "You changed the model from Claude Opus 5.5 to Claude Sonnet 5.5: this turn ends at its next step, and the next starts there.");
    assert.equal(switchRunsLine({ runs, sw: sw(ENGINE) }), "You changed the model from Claude Opus 5.5 to Claude Sonnet 5.5: this turn finishes on Claude Opus 5.5, and the next turn takes the change. Choose its next step on the card over the box to move sooner.");
  });

  test("the model chip and the tuning chip carry the line on their titles, the chips' faces the setting's", () => {
    const model = createModelSelect({});
    model.set("claude-opus-5-5");
    const plain = model.el.title;
    model.setRunning("You changed the effort from High to Low: this turn takes it at its next step.");
    assert.equal(model.el.title, `${plain}\nYou changed the effort from High to Low: this turn takes it at its next step.`);
    model.setRunning(null);
    assert.equal(model.el.title, plain);
    const tune = createEffortControl({});
    const btn = /** @type {any} */ (tune.el).querySelector(".effort-btn");
    const was = btn.title;
    tune.setRunning("You changed the effort from High to Low: this turn takes it at its next step.");
    assert.equal(btn.title, `${was}\nYou changed the effort from High to Low: this turn takes it at its next step.`);
    tune.setRunning(null);
    assert.equal(btn.title, was);
  });
});

// (fails before: yes — the meter read a coding agent's session by the picked model whatever ran: a loop turn read as an
// agent's once the picker moved to one, and the composer kept nothing of what the turn ran on)
describe("the composer's figures follow the running turn", () => {
  /** @param {Record<string, any>} [more] */
  const box = (more = {}) => {
    const host = /** @type {any} */ (doc.document.createElement("div"));
    let moved = 0;
    const c = createComposer(host, { onSend: () => true, onStop: () => {}, getChat: () => ({ chainId: "c1", turns: [] }), onRunMoved: () => void moved++, ...more });
    c.setModels([{ id: "cc-a/opus", codingAgent: true }, { id: "brain-model" }]);
    return { c, host, moved: () => moved };
  };

  test("whether the meter reads a coding agent's session: the run's while it runs and is known, the picker's otherwise", () => {
    const { c, moved } = box();
    c.setModel("cc-a/opus");
    assert.equal(c.live().agent, true, "the picked model, a coding agent's");
    const before = moved();
    c.setLive(true, null);
    assert.equal(c.live().agent, true, "its run not known yet: the picker's");
    c.setLive(true, { kind: "agent-turn" });
    assert.equal(c.live().agent, false, "the turn is Filament's loop's, whatever was picked since");
    c.setModel("brain-model");
    c.setModel("cc-a/opus");
    assert.equal(c.live().agent, false, "a pick meanwhile moves no reading of the running turn");
    c.setLive(false, null);
    assert.equal(c.live().agent, true, "ended: the picked model's");
    assert.equal(moved() - before, 3, "each change of the turn said");
  });

  test("the window the turn runs against, as its run says it, until it ends", () => {
    const { c } = box();
    c.setLive(true, { kind: "agent-turn" });
    const runs = { window: 200_000, source: "builtin", usable: 170_000 };
    c.setRunWindow(runs);
    assert.deepEqual(c.live().runWindow, runs);
    c.setLive(false, null, "done");
    assert.equal(c.live().runWindow, null, "the turn ended: nothing runs");
  });

  test("the line reaches both pickers", () => {
    const { c, host } = box();
    c.setModel("brain-model");
    c.setRunsLine("You changed the effort from High to Low: this turn takes it at its next step.");
    assert.match(host.querySelector(".model-chip").title, /\nYou changed the effort from High to Low: this turn takes it at its next step\.$/);
    assert.match(host.querySelector(".effort-btn").title, /\nYou changed the effort from High to Low: this turn takes it at its next step\.$/);
    c.setRunsLine(null);
    assert.doesNotMatch(host.querySelector(".model-chip").title, /This turn runs/);
  });
});

// (fails before: yes — the page read the chat's setting, or the model it last sent, for what a running turn ran on: the
// coder named, whose plan was said and the pickers knew nothing of a switch the turn took)
describe("the page: what a running turn runs on, as its run says it", () => {
  const page = (/** @type {Record<string, any>} */ more = {}) => {
    /** @type {Map<string, any>} */
    const chats = new Map();
    let picked = "brain-model";
    const seen = { windows: /** @type {any[]} */ ([]), lines:/** @type {any[]} */ ([]), notices: /** @type {any[]} */ ([]), refreshed: /** @type {string[]} */ ([]), drawn: /** @type {string[]} */ ([]) };
    const scope = {
      state: {
        currentId: "c1",
        holders: new Map(),
        models: [{ id: "cc-a/opus", codingAgent: true, upstream: "cc-a" }, { id: "brain-model" }],
        accounts: [{ upstream: "cc-a", agentName: "Claude Code" }, { upstream: "cc-b", agentName: "Claude Code (work)" }],
      },
      chatOf: (/** @type {string} */ id) => chats.get(id) || null,
      composer: {
        setLive: () => {},
        setLiveOut: () => {},
        setLiveHeld: () => {},
        setRunWindow: (/** @type {any} */ w) => seen.windows.push(w),
        setRunsLine: (/** @type {any} */ l) => seen.lines.push(l),
        setPlanNotice: (/** @type {any} */ n) => seen.notices.push(n),
        modelName: () => picked,
      },
      noticeOf: (/** @type {any} */ row) => (row ? `plan of ${row.upstream}` : null),
      widgets: { paint: () => {} },
      transcript: { drawSwitching: (/** @type {any} */ c) => seen.drawn.push(c.id) },
      refreshSessionDoc: async (/** @type {any} */ c) => void seen.refreshed.push(c.id),
      viewOnlyPage: () => false,
      switchRunsLine,
      prettyModel,
      ...more,
    };
    const app = lift(["runKnown", "runningModelOf", "runAgentOf", "meterHears", "meterBack", "agentOf", "chosenAgent", "spendsAgent", "coderNameOf", "runMoved", "paintRunsLine", "switchHeard"], scope);
    /** @param {string} id @param {Record<string, any>} [f] */
    const chat = (id, f = {}) => {
      /** @type {any} */
      const c = { id, chainId: `k-${id}`, live: null, view: { settings: { engine: { coder: null } } }, ...f };
      chats.set(id, c);
      return c;
    };
    return { app, chat, seen, pick: (/** @type {string} */ m) => void (picked = m) };
  };

  test("its start's model and window, then a switch it took: the shown chat's composer hears each, another's keeps them for when shown", () => {
    const { app, chat, seen } = page();
    const c1 = chat("c1");
    const live = /** @type {any} */ ({ events: [] });
    c1.live = live;
    app.runKnown(c1, live, { kind: "agent-turn", meta: { model: "brain-model" } });
    assert.equal(seen.windows.at(-1), null, "no window said yet");
    assert.equal(app.runningModelOf(c1), "brain-model");
    app.meterHears(c1, live, { type: "window", window: 200_000, source: "builtin", usable: 170_000 });
    assert.deepEqual(seen.windows.at(-1), { window: 200_000, source: "builtin", usable: 170_000 });
    const painted = seen.lines.length;
    app.meterHears(c1, live, { type: "switched", round: 5, kind: "model", changed: ["model"], model: "other-model", words: "the model from brain-model to other-model" });
    assert.equal(app.runningModelOf(c1), "other-model");
    assert.equal(seen.lines.length, painted + 1, "the pickers' line drawn again at once");
    assert.equal(seen.lines.at(-1), null, "no change waits: none");
    app.meterHears(c1, live, { type: "window", window: 100_000, source: "operator", usable: 85_000 });
    assert.deepEqual(seen.windows.at(-1), { window: 100_000, source: "operator", usable: 85_000 });
    // Another chat's run: kept on its turn, said once it is shown.
    const c2 = chat("c2");
    const other = /** @type {any} */ ({ events: [] });
    c2.live = other;
    const said = [seen.windows.length, seen.lines.length];
    app.runKnown(c2, other, { kind: "agent-turn", meta: { model: "third-model" } });
    app.meterHears(c2, other, { type: "window", window: 64_000, source: "endpoint", usable: 50_000 });
    app.meterHears(c2, other, { type: "switched", round: 2, kind: "model", changed: ["model"], model: "fourth-model", words: "" });
    assert.deepEqual([seen.windows.length, seen.lines.length], said, "not the shown chat's");
    assert.equal(app.runningModelOf(c2), "fourth-model");
    app.meterBack(other);
    assert.deepEqual(seen.windows.at(-1), { window: 64_000, source: "endpoint", usable: 50_000 });
    // A run read again later (a follow from its start) keeps the newest switch's model.
    app.runKnown(c1, live, { kind: "agent-turn", meta: {} });
    assert.equal(live.model, "other-model");
  });

  // (fails before: yes — e55311afc read no model of a running turn; the first cut of this change read the run's model
  // whole, and so named a coding agent's turn by the agent's own id for it, where every other readout names the model as
  // Filament does: the review's finding)
  test("a coding agent's run names its agent's own id: the model is the setting's until a change, then the server's word", () => {
    const { app, chat, seen, pick } = page();
    pick("cc-a/opus");
    const c1 = chat("c1", { live: { runKind: "coding-agent", model: "claude-opus-4-1-20250805", upstream: "cc-a", agent: "Claude Code" } });
    assert.equal(app.runningModelOf(c1), "cc-a/opus", "the shown chat's setting, as the composer has it");
    app.paintRunsLine(c1);
    assert.equal(seen.lines.at(-1), null, "no change waits: none");
    c1.switching = { on: { name: "cc-a/sonnet" }, pending: null, move: null };
    assert.equal(app.runningModelOf(c1), "cc-a/sonnet", "a change made since: what the server says it runs on");
    const c2 = chat("c2", { model: "cc-a/haiku", live: { runKind: "coding-agent", model: "claude-haiku-4-5", upstream: "cc-a" } });
    assert.equal(app.runningModelOf(c2), "cc-a/haiku", "another chat: the model it last sent");
    // Filament's loop: its run's model wins over the server's word, which a switch it took then catches up to.
    const c3 = chat("c3", { live: { runKind: "agent-turn", model: "brain-model" }, switching: { on: { name: "other-model" } } });
    assert.equal(app.runningModelOf(c3), "brain-model");
    c3.live = { runKind: "agent-turn", model: null };
    assert.equal(app.runningModelOf(c3), "other-model", "its run named none: the server's word");
    // Nothing runs, or its run is not known yet: none.
    assert.equal(app.runningModelOf(chat("c4")), "");
    assert.equal(app.runningModelOf(chat("c5", { live: { runKind: null } })), "");
  });

  test("the coder and whose plan: the running turn's agent, none for the loop, the setting's once it ends", () => {
    const { app, chat, seen, pick } = page();
    const c1 = chat("c1", { view: { settings: { engine: { coder: "cc-a" } } } });
    pick("cc-a/opus");
    assert.equal(app.coderNameOf(c1), "Claude Code", "nothing runs: the setting's agent");
    app.runMoved();
    assert.equal(seen.notices.at(-1), "plan of cc-a");
    // A loop turn runs (the chat was moved to the agent while it ran): no coder, no plan spent.
    c1.live = { runKind: "agent-turn", model: "brain-model" };
    assert.equal(app.coderNameOf(c1), "");
    app.runMoved();
    assert.equal(seen.notices.at(-1), null);
    // Another login of the agent runs the turn: its account's.
    c1.live = { runKind: "coding-agent", upstream: "cc-b", agent: "Claude Code" };
    assert.equal(app.coderNameOf(c1), "Claude Code (work)");
    app.runMoved();
    assert.equal(seen.notices.at(-1), "plan of cc-b");
    // An agent the page keeps no account of: named by its run.
    c1.live = { runKind: "coding-agent", upstream: "cc-z", agent: "Codex" };
    assert.equal(app.coderNameOf(c1), "Codex");
    assert.equal(app.spendsAgent(), null);
    // Its run not known yet: the setting's.
    c1.live = { runKind: null };
    assert.equal(app.coderNameOf(c1), "Claude Code");
  });

  // (fails before: yes — the page kept no word of what a turn's engine follows, and said every coding agent's turn took
  // a change of its own model or effort at its next turn alone)
  test("the pickers' line: a coding agent's turn as its start said what its engine follows, let go at its end", () => {
    const { app, chat, seen } = page();
    const c1 = chat("c1", { live: { runKind: "coding-agent", model: "gpt-6", upstream: "cx", agent: "Codex" } });
    const on = { upstream: "cx", agent: true, agentKey: "codex", base: "gpt-6", effort: null, fast: false, flex: false, window: null, name: "cx/gpt-6" };
    app.switchHeard(c1, { type: "switch", on, takes: ["model", "effort"], pending: null, moving: null });
    assert.deepEqual([c1.switching.takes, seen.lines.at(-1)], [["model", "effort"], null]);
    app.switchHeard(c1, { type: "switch", on: { ...on, upstream: "gk", agentKey: "grok", name: "gk/grok-4" }, takes: [], pending: null, moving: null });
    assert.deepEqual([c1.switching.takes, seen.lines.at(-1)], [[], null]);
    app.switchHeard(c1, { type: "switch", ended: true, on: null, pending: null, moving: null });
    assert.equal(c1.switching.takes, null, "its end: what the next turn's engine follows is its own to say");
  });

  test("the pickers' line: what the run runs on and the change made, none with nothing running, none on a view-only page", () => {
    const { app, chat, seen } = page();
    const c1 = chat("c1");
    app.paintRunsLine(c1);
    assert.equal(seen.lines.at(-1), null);
    c1.live = { runKind: "agent-turn", model: "claude-opus-5-5" };
    c1.switching = { on: ON, pending: EFFORT, move: null };
    app.runMoved();
    assert.match(String(seen.lines.at(-1)), /^You changed the effort from High to Low: this turn finishes on Claude Opus 5\.5, and the next turn takes the change/);
    c1.live = { runKind: null };
    app.paintRunsLine(c1);
    assert.equal(seen.lines.at(-1), null, "its run not known yet");
    const viewOnly = page({ viewOnlyPage: () => true });
    const v = viewOnly.chat("c1", { live: { runKind: "agent-turn", model: "brain-model" } });
    viewOnly.app.paintRunsLine(v);
    assert.equal(viewOnly.seen.lines.at(-1), null);
  });

  test("the feed's word of the switch draws the line again, and a change the turn took reads the settings again for the cache's next request", () => {
    const { app, chat, seen } = page();
    const c1 = chat("c1", { live: { runKind: "agent-turn", model: "claude-opus-5-5" } });
    app.switchHeard(c1, { type: "switch", on: ON, pending: EFFORT, moving: null });
    assert.match(String(seen.lines.at(-1)), /^You changed the effort from High to Low/);
    assert.deepEqual(seen.refreshed, []);
    app.switchHeard(c1, { type: "switch", switched: { id: 3, kind: "effort", name: EFFORT.name }, on: { ...ON, effort: "low" }, pending: null, moving: null });
    assert.deepEqual(seen.refreshed, ["c1"]);
    assert.equal(seen.lines.at(-1), null, "the change taken: none waits");
    const c2 = chat("c2", { live: { runKind: "agent-turn", model: "brain-model" } });
    const lines = seen.lines.length;
    app.switchHeard(c2, { type: "switch", switched: { id: 1, kind: "effort", name: "brain-model-low" }, on: ON, pending: null, moving: null });
    assert.deepEqual([seen.lines.length, seen.refreshed], [lines, ["c1"]], "another chat's: read when it is shown");
  });

  test("the wiring: the session's model the pool reads, the run's engine for Compact, the card's agent, a gap's read", () => {
    assert.match(APP_SRC, /sessionModel: \(\) => \{\s*const c = sessionChat\(\);\s*return baseModelOf\(runningModelOf\(c\) \|\| composer\.modelName\(\) \|\| c\?\.model \|\| ""\);\s*\}/);
    assert.equal(APP_SRC.match(/\.runKind \? (chat\.)?live\.runKind === "coding-agent" : codingAgentModel\(chat\.model\)/g)?.length, 2, "the card's summon and the compact steer");
    assert.match(APP_SRC, /const agentName = chosenAgent\(\)\?\.agentName \|\| "The agent";/, "the card asks of the message being sent");
    assert.match(APP_SRC, /who: \(chat\.live\?\.runKind === "coding-agent" \? coderNameOf\(chat\) : agentOf\(chat\.model\)\?\.agentName\) \|\| "The agent", tasks: chat\.agentTasks/);
    assert.match(APP_SRC, /onRunMoved: \(\) => runMoved\(\),/);
    assert.match(APP_SRC, /c\.switching\?\.pending \|\| c\.switching\?\.on\)\) void readSwitch\(c, \{ gap: true \}\);/);
  });
});

// @ts-check
// Who runs on what (the owner's plan of 11-05: three places at most — a card in Library, this chat's Agents tab, a
// launch's pick): each agent, the list it runs on in this chat and whose it is, and the writes of this chat's own rows
// (`subagents.byCard`).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { RUNS_FOOT, createRunsOn, rowsAhead, runsOnLines, runsOnSub, runsOnWrite } from "../src/ui/harness/widgets/runs-on.js";
import { fakeH, textOf } from "./helpers/fake-dom.js";
import { runsOnSubOf } from "./helpers/views-io.js";

const CARDS = [
  { tag: "security", name: "Security", models: ["zai/glm-5.3", "kimi-k2"], efforts: { "kimi-k2": "high" } },
  { tag: "docs", name: "Docs", model: null },
  { tag: "reviewer", name: "Reviewer", model: null },
];
/** Rows of one model, for the writes in flight. */
const FLASH_ROWS = [{ model: "zai/glm-5.3-flash" }];

/** @param {Record<string, any>} [o] */
const io = (o = {}) => {
  /** @type {any[]} */
  const writes = [];
  const st = { byCard: o.byCard ?? {} };
  return {
    writes,
    st,
    io: {
      cards: () => CARDS,
      byCard: () => st.byCard,
      setByCard: (/** @type {any} */ next) => { writes.push(["byCard", next]); st.byCard = next || {}; },
      everyone: () => o.pool ?? [{ model: "zai/glm-5.3-flash" }],
      main: () => "glm-5.3",
      models: () => [],
    },
  };
};

describe("who runs on what", () => {
  // (fails before: yes — the owner's plan of 11-05: a chat set a card's models nowhere but in Library)
  test("each agent: this chat's own rows, else Library's, else this chat's list", () => {
    const { io: o } = io({ byCard: { reviewer: [{ model: "kimi-k2", effort: "low" }] } });
    const lines = runsOnLines(o);
    assert.deepEqual(lines.map((l) => [l.id, l.whose, l.rows]), [
      ["card:security", "library", [{ model: "zai/glm-5.3" }, { model: "kimi-k2", effort: "high" }]],
      ["card:docs", "everyone", [{ model: "zai/glm-5.3-flash" }]],
      ["card:reviewer", "chat", [{ model: "kimi-k2", effort: "low" }]],
    ]);
    assert.equal(runsOnSub(lines), "1 set in this chat");
    assert.equal(runsOnSub(runsOnLines(io().io)), "As in Library, else this chat's list");
    assert.deepEqual(runsOnLines({ ...io().io, everyone: () => undefined }).map((l) => [l.id, l.whose, l.rows]), [["card:security", "library", [{ model: "zai/glm-5.3" }, { model: "kimi-k2", effort: "high" }]], ["card:docs", "everyone", [{ model: "" }]], ["card:reviewer", "everyone", [{ model: "" }]]], "no list of its own: this chat's, the main agent's model");
  });

  // (fails before: yes — the owner's of 11-06: in a coding agent's chat Builder's and Reviewer's places skipped the
  // nameless row, and a place with none named said its launch named the model; they run on the agent's own model now,
  // as the loop's run on its main agent's)
  test("a coding agent's places run on its own model", () => {
    const cards = [...CARDS, { tag: "planner", name: "Planner", models: ["kimi-k2"], efforts: { "kimi-k2": "max" } }];
    const base = { ...io().io, cards: () => cards };
    const KIMI = [{ model: "kimi-k2", effort: "max" }];
    const NAMELESS = [{ model: "" }];
    const always = cards.map((c) => (c.tag === "docs" || c.tag === "reviewer" ? { ...c, always: true } : c));
    // As the Agents tab once told it a coding agent's chat (`coder`, `asks`), which it reads no more.
    const told = /** @type {any} */ ({ coder: () => true, asks: () => [] });
    const places = runsOnLines({ ...base, ...told, cards: () => always, everyone: () => NAMELESS, byCard: () => ({ docs: [{ model: "" }], reviewer: [{ model: "" }, { model: "kimi-k2" }] }) });
    assert.deepEqual(places.map((l) => [l.id, l.whose, l.rows]), [
      ["card:security", "library", [{ model: "zai/glm-5.3" }, { model: "kimi-k2", effort: "high" }]],
      ["card:docs", "chat", NAMELESS],
      ["card:reviewer", "chat", [{ model: "" }, { model: "kimi-k2" }]],
      ["card:planner", "library", KIMI],
    ]);
    /** @type {any[]} */
    const chips = [];
    const poolChip = (/** @type {any} */ cio) => {
      const c = { io: cio, el: fakeH("button", { class: "pool-chip" }), paint() {}, open() {} };
      chips.push(c);
      return c;
    };
    const r = createRunsOn({ ...base, ...told, cards: () => always, everyone: () => NAMELESS }, { h: /** @type {any} */ (fakeH), poolChip: /** @type {any} */ (poolChip) });
    r.paint();
    /** @type {any} */ (r.el).querySelector(".runs-on-head").dispatch("click");
    const docsChip = chips.find((c) => c.io.label === "What Docs runs on in this chat");
    assert.deepEqual([docsChip.io.main(), docsChip.io.mainWords, docsChip.io.rows()], ["glm-5.3", undefined, NAMELESS], "the nameless row is the main agent's model");
  });

  // (fails before: yes — the review of 11-05: Use the default with nothing of this chat's wrote anyway, and the editor's
  // foot said a card's model beat the rows this chat sets for it)
  test("Use the default writes only where this chat has rows; the editor's foot says this chat's come first", () => {
    const { io: o, writes } = io();
    /** @type {any[]} */
    const chips = [];
    const poolChip = (/** @type {any} */ cio) => {
      const c = { io: cio, el: fakeH("button", { class: "pool-chip" }), paint() {}, open() {} };
      chips.push(c);
      return c;
    };
    const r = createRunsOn({ ...o, cards: () => CARDS.map((c) => (c.tag === "docs" ? { ...c, always: true } : c)), everyone: () => [{ model: "" }] }, { h: /** @type {any} */ (fakeH), poolChip: /** @type {any} */ (poolChip) });
    r.paint();
    /** @type {any} */ (r.el).querySelector(".runs-on-head").dispatch("click");
    const [security, docs] = chips;
    docs.io.onUseDefault();
    security.io.onUseDefault();
    assert.deepEqual(writes, [], "Library's hold already: nothing to drop");
    assert.deepEqual([security.io.foot, docs.io.foot], [RUNS_FOOT, RUNS_FOOT]);
    assert.equal(security.io.from().title, "Security: as in Library. A change here is this chat's own.");
  });

  // (fails before: yes — the review of 11-05: the Agents tab built a second edit on the settings the server had answered
  // last, so an edit made while the first was on its way dropped the first)
  test("a write not answered yet is read until its answer is in, unless a newer one took its place; each chat's apart", async () => {
    const ahead = rowsAhead();
    /** @type {((v?: any) => void)[]} */
    const answers = [];
    const go = () => new Promise((r) => { answers.push(r); });
    const first = ahead.write("c1 subagents.byCard", { docs: FLASH_ROWS }, go);
    assert.deepEqual([ahead.read("c1 subagents.byCard", null), ahead.read("c2 subagents.byCard", "its own")], [{ docs: FLASH_ROWS }, "its own"]);
    const second = ahead.write("c1 subagents.byCard", { docs: FLASH_ROWS, reviewer: FLASH_ROWS }, go);
    answers[0]();
    await first;
    assert.deepEqual(ahead.read("c1 subagents.byCard", { docs: FLASH_ROWS }), { docs: FLASH_ROWS, reviewer: FLASH_ROWS }, "the first's answer leaves the newer");
    answers[1]();
    await second;
    assert.equal(ahead.read("c1 subagents.byCard", "as the server says"), "as the server says");
    await assert.rejects(ahead.write("c1 subagents.byCard", {}, () => Promise.reject(new Error("refused"))), /refused/);
    assert.equal(ahead.read("c1 subagents.byCard", "as the server says"), "as the server says", "a write that failed goes too");
  });

  test("a line set writes the whole map, each row at its effort; one dropped leaves the others, and none left is no map", () => {
    const { io: o } = io({ byCard: { reviewer: [{ model: "kimi-k2" }] } });
    const [security, , reviewer] = runsOnLines(o);
    assert.deepEqual(runsOnWrite(o, security, [{ model: "cx/astra", codexSpeed: "standard" }]), { reviewer: [{ model: "kimi-k2" }], security: [{ model: "cx/astra", codexSpeed: "standard" }] });
    assert.deepEqual(runsOnWrite(o, security, [{ model: "zai/glm-5.3", effort: "max" }]), { reviewer: [{ model: "kimi-k2" }], security: [{ model: "zai/glm-5.3", effort: "max" }] });
    assert.equal(runsOnWrite(o, reviewer, null), null);
  });

  test("folded under one row that says how many are set here; opened, a row each with its list's chip, whose editor writes this chat's own", () => {
    const { io: o, writes } = io({ byCard: { reviewer: [{ model: "kimi-k2" }] } });
    /** @type {any[]} */
    const chips = [];
    const poolChip = (/** @type {any} */ cio) => {
      const c = { io: cio, el: fakeH("button", { class: "pool-chip" }), painted: 0, paint() { c.painted++; }, open() {} };
      chips.push(c);
      return c;
    };
    const r = createRunsOn(o, { h: /** @type {any} */ (fakeH), poolChip: /** @type {any} */ (poolChip) });
    r.paint();
    const el = /** @type {any} */ (r.el);
    const head = el.querySelector(".runs-on-head");
    const list = el.querySelector(".runs-on-list");
    assert.deepEqual([textOf(head), list.classList.contains("hidden"), chips.length, head.attrs["aria-expanded"]], ["Who runs on what|1 set in this chat", true, 0, "false"], "folded: no chip made");
    head.dispatch("click");
    assert.deepEqual([list.classList.contains("hidden"), head.attrs["aria-expanded"], chips.length, chips.every((c) => c.painted === 1)], [false, "true", 3, true]);
    // Whose list it is, under each row's name (the look of 11-05: on the chip it pushed the list out).
    assert.deepEqual(chips.map((c) => [runsOnSubOf(el, c), c.io.label, "tag" in c.io]), [
      ["Library", "What Security runs on in this chat", false],
      ["Everyone else", "What Docs runs on in this chat", false],
      ["This chat", "What Reviewer runs on in this chat", false],
    ]);
    chips[1].io.onChange([{ model: "kimi-k2", seats: Infinity, effort: "low" }]);
    chips[2].io.onUseDefault();
    assert.deepEqual(writes, [
      ["byCard", { reviewer: [{ model: "kimi-k2" }], docs: [{ model: "kimi-k2", effort: "low" }] }],
      ["byCard", { docs: [{ model: "kimi-k2", effort: "low" }] }],
    ]);
    r.paint();
    assert.equal(chips.length, 6, "what it says changed: drawn again");
    r.paint();
    assert.equal(chips.length, 6, "nothing changed: the chips stand, an open editor's anchor with them");
  });

  test("orchestrator worker precedence: chat byCard > session all-workers pool > orchestrator byCard > orchestrator workers > Library card > inherited pool; meta cards excluded", () => {
    const orch = {
      tag: "orchestrator",
      name: "Orchestrator",
      meta: true,
      workers: {
        models: ["orch-default"],
        efforts: { "orch-default": "medium" },
        byCard: { reviewer: [{ model: "orch-reviewer", effort: "high" }] },
      },
    };
    const cardsWithMeta = [
      ...CARDS,
      orch,
    ];
    // Without session-layer pool override (`ownList: () => false`):
    // - reviewer uses orchestrator per-card override ("metaCard")
    // - security and docs use orchestrator default worker list ("metaWorkers") ahead of Library card
    const base = {
      ...io({ pool: [{ model: "global-pool" }] }).io,
      cards: () => cardsWithMeta,
      meta: () => orch,
      ownList: () => false,
    };
    const fromOrch = runsOnLines(base);
    assert.deepEqual(fromOrch.map((l) => [l.id, l.whose, l.metaName, l.rows]), [
      ["card:security", "metaWorkers", "Orchestrator", [{ model: "orch-default", effort: "medium" }]],
      ["card:docs", "metaWorkers", "Orchestrator", [{ model: "orch-default", effort: "medium" }]],
      ["card:reviewer", "metaCard", "Orchestrator", [{ model: "orch-reviewer", effort: "high" }]],
    ], "orchestrator cards are filtered out and active orchestrator worker defaults + per-card overrides apply");
    assert.equal(runsOnSub(fromOrch, "Orchestrator"), "As Orchestrator and Library set them");

    // With session-layer all-workers override (`ownList: () => true`):
    // - chat per-card override (docs) still wins ("chat")
    // - session-layer pool overrides orchestrator per-card (reviewer), orchestrator defaults, and Library card (security) ("chatPool")
    const withAllOverride = runsOnLines({
      ...base,
      byCard: () => ({ docs: [{ model: "chat-docs" }] }),
      everyone: () => [{ model: "chat-all-workers", effort: "low" }],
      ownList: () => true,
    });
    assert.deepEqual(withAllOverride.map((l) => [l.id, l.whose, l.rows]), [
      ["card:security", "chatPool", [{ model: "chat-all-workers", effort: "low" }]],
      ["card:docs", "chat", [{ model: "chat-docs" }]],
      ["card:reviewer", "chatPool", [{ model: "chat-all-workers", effort: "low" }]],
    ]);
    assert.equal(runsOnSub(withAllOverride, "Orchestrator"), "1 set in this chat");

    const allPoolOnly = runsOnLines({
      ...base,
      byCard: () => ({}),
      everyone: () => [{ model: "chat-all-workers" }],
      ownList: () => true,
    });
    assert.equal(runsOnSub(allPoolOnly, "Orchestrator"), "All workers overridden in this chat");
  });
});

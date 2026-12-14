// @ts-check
// Now, in the left bar (now-list.js): the agents at work under a chat's row open their own threads, and the row of the
// chat open now is marked (the owner's word of 10-22: a press on Now marked nothing where they pressed, and a worker's
// line under its row did nothing). The bar's own Now decides where its chats stand: here or under their project, never
// both (the Designer's of 10-27, on the owner's words: "two same things showing at the same time is not a good design").
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeH, fakeDrawIn, textOf } from "./helpers/fake-dom.js";
import { createNow } from "../src/ui/harness/now-list.js";

const mk = /** @type {any} */ (fakeH);
/** Every node under `el` that carries the class, in order. @param {any} el @param {string} c @returns {any[]} */
const every = (el, c) => {
  /** @type {any[]} */
  const out = [];
  /** @param {any} n */
  const walk = (n) => {
    for (const k of n?.kids || []) {
      if (!k || typeof k !== "object") continue;
      if (String(k.attrs?.class || "").split(/\s+/).includes(c)) out.push(k);
      walk(k);
    }
  };
  walk(el);
  return out;
};

/** Now over a fake Filament: a chat at work with two hunters its agent started, and another chat at work. @param {{ current: string | null }} open */
async function huntNow(open) {
  const t = Date.now();
  const runs = [
    { id: "r1", kind: "agent-turn", status: "running", startedAt: t - 60_000, endedAt: null, events: 1, meta: { chain: "c1", model: "opus" } },
    { id: "s1", kind: "subagent", status: "running", startedAt: t - 30_000, endedAt: null, events: 1, meta: { chain: "c1" } },
    { id: "r2", kind: "agent-turn", status: "running", startedAt: t - 90_000, endedAt: null, events: 1, meta: { chain: "c2", model: "opus" } },
  ];
  /** @param {string} id @param {string} task */
  const hunter = (id, task) => ({ id, origin: "agent", status: "running", card: { tag: "hunter", name: "Hunter" }, description: task, exchanges: [{ description: task, startedAt: t - 20_000, endedAt: null }], startedAt: t - 20_000, progress: {} });
  /** @param {string} p */
  const call = async (p) => (p.startsWith("/sessions/c1/subagents") ? { subagents: [hunter("sa_1", "Hunt the parser"), hunter("sa_2", "Hunt the store")] } : { events: [] });
  /** @type {Record<string, any>} */
  const chats = { c1: { title: "Hunt the bugs", project: "filament", when: t, unread: false }, c2: { title: "Release notes", project: "site", when: t, unread: false } };
  /** @type {[string, string | null][]} */
  const opened = [];
  const now = createNow({ h: mk, drawIn: fakeDrawIn, call: /** @type {any} */ (call), chats: (c) => chats[c] || null, unread: () => new Set(), holders: () => new Map(), onOpen: (r) => void opened.push([r.chain, r.thread]), onSeen: () => {}, current: () => open.current,
    ...("marked" in open ? { marked: () => /** @type {any} */ (open).marked } : {}) });
  await now.update(/** @type {any} */ (runs));
  return { now, opened };
}

// (fails before: yes — a worker's line under its row was no button: a press did nothing)
test("an agent at work under its chat's row opens its own thread, by a press or Enter", async () => {
  const { now, opened } = await huntNow({ current: null });
  const lines = every(now.el, "now-under");
  // Each by its card's name (lib/agent-words.js `workerCalled`).
  assert.deepEqual(lines.map((l) => [textOf(l.kids[1]), l.attrs.role, l.attrs.title]), [
    ["Hunter · Hunt the parser", "button", "Open its thread: Hunter · Hunt the parser"],
    ["Hunter · Hunt the store", "button", "Open its thread: Hunter · Hunt the store"],
  ]);
  lines[0].dispatch("click");
  lines[1].dispatch("keydown", { key: "Enter" });
  assert.deepEqual(opened, [["c1", "sa_1"], ["c1", "sa_2"]], "each its thread, in its chat");
  every(now.el, "now-row")[0].dispatch("click");
  assert.deepEqual(opened.at(-1), ["c1", null], "the chat's row opens its chat, as before");
});

// (fails before: yes — the open chat was marked under Projects only)
test("the row of the chat open now is marked, and the mark follows the chat", async () => {
  const open = { current: /** @type {string | null} */ (null) };
  const { now } = await huntNow(open);
  const marks = () => every(now.el, "now-row").map((r) => [textOf(r).split("|")[0], r.attrs.class.includes("is-current"), r.attrs["aria-current"] ?? null]);
  // A chat keeps its title on the row (the Designer's of 10-27).
  assert.deepEqual(marks(), [["Hunt the bugs", false, null], ["Release notes", false, null]]);
  open.current = "c1";
  now.refresh();
  assert.deepEqual(marks(), [["Hunt the bugs", true, "page"], ["Release notes", false, null]]);
  open.current = "c2";
  now.refresh();
  assert.deepEqual(marks(), [["Hunt the bugs", false, null], ["Release notes", true, "page"]], "drawn again when only the open chat moved");
});

// (fails before: yes — the reviewer of the Designer's walk fixes, 10-29: with a Space on screen, the chat behind it stayed
// marked in Now, though the bar's other rows were not)
test("the mark is the page's: a chat open behind a Space is not marked in Now, and is again once the Space is left", async () => {
  const open = { current: /** @type {string | null} */ ("c2"), marked: /** @type {string | null} */ (null) };
  const { now } = await huntNow(open);
  const marked = () => every(now.el, "now-row").filter((r) => r.attrs.class.includes("is-current")).map((r) => textOf(r).split("|")[0]);
  assert.deepEqual(marked(), [], "a Space on screen: no chat marked");
  open.marked = "c2";
  now.refresh();
  assert.deepEqual(marked(), ["Release notes"]);
});

test("only your own failed launch needs you until seen, even alongside a failed helper in the same chat", async () => {
  const t = Date.now();
  const failed = { id: "f1", origin: "agent", status: "failed", card: { tag: "helper", name: "Helper" }, description: "Check the tests", startedAt: t - 90_000, progress: null, exchanges: [{ description: "Check the tests", startedAt: t - 90_000, endedAt: t - 30_000, outcome: { report: "", stoppedBy: null, failure: { said: "the connection was reset" } } }] };
  /** @param {string} p */
  const call = async (p) => (p.startsWith("/sessions/c1/subagents") ? { subagents: [failed, { ...failed, id: "mine", origin: "owner" }] } : { events: [] });
  const seen = new Set();
  /** @type {[string, string | null][]} */
  const opened = [];
  const now = createNow({ h: mk, drawIn: fakeDrawIn, call: /** @type {any} */ (call), chats: (c) => (c === "c1" ? { title: "Fix the rail", project: "filament", when: t, unread: false } : null), unread: () => new Set(), holders: () => new Map(), onOpen: (r) => void opened.push([r.chain, r.thread]), onSeen: () => {}, seen: (r) => seen.has(r.id) });
  await now.update(/** @type {any} */ ([{ id: "s1", kind: "subagent", status: "failed", startedAt: t - 90_000, endedAt: t - 30_000, events: 1, meta: { chain: "c1" } }]));
  const row = () => every(now.el, "now-row").find((r) => String(r.attrs.class).includes("is-needs"));
  assert.equal(now.needs, 1);
  assert.match(textOf(row()), /^Helper · for Fix the rail\|filament\|failed: the connection was reset\|1m$/);
  row().attrs.onclick();
  assert.deepEqual(opened, [["c1", "mine"]]);
  // Its run gone from the list: the chat's threads are kept, read on its quiet half minute, and it still needs you.
  await now.update([]);
  assert.equal(now.needs, 1);
  // Seen in the Agents tab: it goes, and with no run of the chat's in the list its threads are let go.
  seen.add("mine");
  now.refresh();
  assert.equal(now.needs, 0);
  await now.update([]);
  seen.clear();
  now.refresh();
  assert.equal(now.needs, 0, "its threads let go: nothing of it is left to show");
});

// (fails before: yes — the owner's words of 10-27: a working chat stood in Now and under its project, selected in both)
test("the bar's own Now: a working chat stands here, not while the pointer holds the bar; its turn over it stays while open, then its quiet minute; folded, none", async () => {
  const t = Date.now();
  const running = { id: "r1", kind: "agent-turn", status: "running", startedAt: t - 60_000, endedAt: null, events: 1, meta: { chain: "c1", model: "opus" } };
  /** @type {Record<string, any>} */
  const chats = { c1: { title: "Fix the rail", project: "filament", when: t, unread: false } };
  const bar = { held: 0, current: /** @type {string | null} */ ("c1"), moved: 0, menus: /** @type {string[]} */ ([]) };
  const now = createNow({
    h: mk, drawIn: fakeDrawIn, call: /** @type {any} */ (async () => ({ events: [] })), chats: (c) => chats[c] || null, unread: () => new Set(), holders: () => new Map(),
    onOpen: () => {}, onSeen: () => {}, current: () => bar.current,
    place: true, held: () => bar.held, onMoved: () => { bar.moved++; }, onMenu: (r) => void bar.menus.push(r.chain),
  });
  const rows = () => every(now.el, "now-row");
  bar.held = Date.now() + 10_000;
  await now.update(/** @type {any} */ ([running]));
  assert.deepEqual([now.stands("c1"), rows().length, now.works, bar.moved], [false, 0, 1, 0], "held: it waits under its project, though Now counts it");
  bar.held = 0;
  now.refresh();
  assert.deepEqual([now.stands("c1"), rows().map((r) => r.attrs["data-chain"]), bar.moved], [true, ["c1"], 1], "the hold over, it stands here and the bar is told");
  rows()[0].dispatch("contextmenu");
  assert.deepEqual(bar.menus, ["c1"], "its row carries the chat's menu");
  await now.update(/** @type {any} */ ([{ ...running, status: "done", endedAt: Date.now() }]));
  assert.deepEqual([now.stands("c1"), rows().map((r) => r.attrs.class.includes("is-stay")), textOf(rows()[0]).split("|").slice(0, 3)], [true, [true], ["Fix the rail", "filament", "finished"]], "its turn over, the chat open stays, under Done, seen");
  bar.current = null;
  now.refresh();
  assert.equal(now.stands("c1"), true, "left, it stays its quiet minute");
  every(now.el, "now-head")[0].attrs.onclick();
  assert.deepEqual([now.stands("c1"), rows().length], [false, 0], "folded, every chat stays home");
  every(now.el, "now-head")[0].attrs.onclick();
  assert.equal(now.stands("c1"), false, "opened again, a quiet chat does not rise by itself");
});

// (fails before: yes — seen on ui-polish's scratch Filament of 12-01: Now folded, its head was drawn "Nothing running"
// before the runs list came, and stayed so, disabled, up to a minute while chats worked and waited: what folded Now
// draws holds no row, so the redraw key, read from that, never moved)
test("folded, the bar's Now's head says what needs you as the runs list moves, and unfolds on a press", async () => {
  const g = /** @type {any} */ (globalThis);
  const had = Object.prototype.hasOwnProperty.call(g, "localStorage") ? { v: g.localStorage } : null;
  /** @type {Map<string, string>} */
  const stored = new Map([["harness.sidebar.nowOpen", "0"]]);
  g.localStorage = { getItem: (/** @type {string} */ k) => stored.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => void stored.set(k, v), removeItem() {} };
  try {
    const t = Date.now();
    const run = (/** @type {string} */ id, /** @type {string} */ chain, /** @type {string} */ status) => ({ id, kind: "agent-turn", status, startedAt: t - 60_000, endedAt: null, events: 1, meta: { chain, model: "opus" } });
    /** @type {Record<string, any>} */
    const chats = { c1: { title: "Fix the rail", project: "filament", when: t, unread: false }, c2: { title: "Pick the CDN", project: "filament", when: t, unread: false } };
    const call = async (/** @type {string} */ p) => (p.includes("/runs/r2/") ? { events: [{ n: 1, type: "ask", kind: "question", id: "a1", question: "Which CDN?", ts: t }] } : { events: [] });
    const now = createNow({
      h: mk, drawIn: fakeDrawIn, call: /** @type {any} */ (call), chats: (c) => chats[c] || null, unread: () => new Set(), holders: () => new Map(),
      onOpen: () => {}, onSeen: () => {}, current: () => null, place: true, held: () => 0, onMoved: () => {},
    });
    const head = () => every(now.el, "now-head")[0];
    await now.update([]);
    assert.deepEqual([textOf(head()), head().attrs.disabled], ["Now|Nothing running", ""], "nothing yet: the quiet line");
    await now.update(/** @type {any} */ ([run("r1", "c1", "running"), run("r2", "c2", "paused")]));
    assert.equal(String(head().attrs.class).includes("is-quiet"), false, "a chat works and one waits: not quiet");
    assert.deepEqual([textOf(head()), head().attrs.disabled, head().attrs["aria-expanded"]], ["Now|1", undefined, "false"], "folded, how many need you");
    assert.deepEqual([now.stands("c1"), now.stands("c2"), every(now.el, "now-row").length], [false, false, 0], "folded, they stay home");
    head().attrs.onclick();
    assert.deepEqual([stored.get("harness.sidebar.nowOpen"), every(now.el, "now-row").map((r) => r.attrs["data-chain"]).sort()], ["1", ["c1", "c2"]], "a press unfolds it, its chats in it");
  } finally {
    if (had) g.localStorage = had.v;
    else delete g.localStorage;
  }
});

// (fails before: yes — nothing kept which failures were seen)
test("a failure seen is kept by this browser, by its try: one asked again and failed again is new", async () => {
  /** @type {Map<string, string>} */
  const store = new Map();
  /** @type {any} */ (globalThis).localStorage = { getItem: (/** @type {string} */ k) => store.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => void store.set(k, v) };
  try {
    const { failureSeen, markFailureSeen } = await import("../src/ui/harness/lib/failures-seen.js");
    const once = { id: "f1", exchanges: [{}] };
    assert.equal(failureSeen(once), false);
    markFailureSeen(once);
    assert.deepEqual([failureSeen(once), JSON.parse(String(store.get("harness.failuresSeen")))], [true, ["f1:0"]]);
    assert.equal(failureSeen({ id: "f1", exchanges: [{}, {}] }), false, "its second try's failure is new");
  } finally {
    delete (/** @type {any} */ (globalThis)).localStorage;
  }
});

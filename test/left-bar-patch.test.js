// @ts-check
// The left bar while chats work (the performance audit of 10-29, C1): the bar was drawn anew whole every five seconds by
// the page's tick, at every turn that began or ended in any chat, and twice after each read of the list — each draw
// rebuilt every row and measured every one twice for its moves. Now its rows say their ages again in place, a turn
// that begins or ends draws that chat's rows and its project's marks alone (a chat that comes to Now or goes home is
// still a move, drawn whole), and Now reads a turn's log, or a chat's threads, only where the runs list says it moved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stubDocument } from "./helpers/dom-stub.js";
import { fakeH, fakeDrawIn } from "./helpers/fake-dom.js";
import { until } from "./helpers/wait.js";

/** Every element under `el` that wears the class, in order. @param {any} el @param {string} cls @returns {any[]} */
const all = (el, cls) => [...(el.classList?.contains(cls) ? [el] : []), ...[...(el.children || [])].flatMap((k) => all(k, cls))];
/** A chat's row in the list. @param {any} host @param {string} chain */
const rowOf = (host, chain) => all(host, "sess-row").find((r) => r.getAttribute("data-chain") === chain) || null;

// (fails before: yes — a turn that began in one chat drew the whole bar again: every row made anew)
test("a turn that begins or ends in a chat that stays home draws its row and its project's mark, not the bar; the tick says the ages in place", async () => {
  const doc = stubDocument();
  const g = /** @type {any} */ (globalThis);
  const had = { EventSource: g.EventSource, fetch: g.fetch, addEventListener: g.addEventListener, removeEventListener: g.removeEventListener, localStorage: g.localStorage };
  const d = /** @type {any} */ (document);
  d.addEventListener = () => {};
  d.removeEventListener = () => {};
  /** @type {any} */
  let feed = null;
  g.EventSource = class {
    constructor() {
      /** @type {((e: { data: string }) => void) | null} */
      this.onmessage = null;
      feed = this;
    }
    addEventListener() {}
    close() {}
  };
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  // Now folded: every chat stays in its project, so a turn that begins moves none.
  g.localStorage = { getItem: (/** @type {string} */ k) => (k === "harness.sidebar.nowOpen" ? "0" : null), setItem() {}, removeItem() {} };
  const at = new Date(Date.now() - 5 * 60_000).toISOString();
  const sessions = [
    { id: "c1", title: "First chat", when: at, project: "p1", cwd: "/x", ranOn: { model: "opus-xhigh", agentModel: "claude-opus-5-5", agent: "claude-code" } },
    { id: "c2", title: "Second chat", when: at, project: "p1", cwd: "/x" },
  ];
  /** The teams' chats on a chat's side, as `kind=team` lists them. @type {any[]} */
  const teams = [];
  let listReads = 0;
  let failWhole = false;
  /** The chats read alone (`ids=`), each read's, and the reads' addresses. @type {string[]} */
  const alone = [];
  /** @type {string[]} */
  const aloneAsked = [];
  /** A read alone waits on it while it is set. @type {Promise<void> | null} */
  let aloneHeld = null;
  g.fetch = async (/** @type {string} */ url) => {
    const u = String(url);
    const ids = /[?&]ids=([^&]*)/.exec(u);
    if (!ids && u.includes("/memory/sessions?limit=200")) {
      listReads++;
      if (failWhole) throw new Error("the server is away");
    }
    const named = ids ? decodeURIComponent(ids[1]).split(",") : null;
    // A list of its own each read, as a read of the server's is.
    const listed = named ? [...sessions, ...teams].filter((s) => named.includes(s.id)) : u.includes("kind=team") ? [...teams] : [...sessions];
    if (named) {
      alone.push(named.join(","));
      aloneAsked.push(u);
      const held = aloneHeld;
      if (held) await held;
    }
    return { ok: true, status: 200, json: async () => ({ sessions: listed, projects: [{ id: "p1", name: "/x" }], runs: [] }) };
  };
  try {
    const { createSidebar } = await import("../src/ui/harness/sidebar.js");
    const host = document.createElement("div");
    let atWork = 0;
    /** The chats a row's press opened, as it handed them. @type {any[]} */
    const opened = [];
    const sb = createSidebar(/** @type {any} */ (host), { onNew() {}, onSettings() {}, onHide() {}, onSelectChat() {}, onOpen: (/** @type {any} */ s) => void opened.push(s), onChanged() {}, onAtWork: () => void atWork++ });
    await sb.load();
    const first = rowOf(host, "c1");
    const second = rowOf(host, "c2");
    const head = all(host, "sess-group")[0]?.children[0];
    assert.ok(first && second && head, `both chats drawn under their project: ${String(host.textContent).slice(0, 300)}`);
    assert.equal(all(head, "proj-live").length, 0, "nobody works in it yet");
    // Another window's turn begins in the first chat.
    const untouched = second.textContent;
    feed.onmessage({ data: JSON.stringify({ type: "turn", chainId: "c1", holder: { window: "w2", client: "opencode", label: "OpenCode" } }) });
    assert.equal(rowOf(host, "c2"), second, "the other chat's row stands as it was drawn");
    assert.equal(second.textContent, untouched);
    // Drawn again in place (the owner's of 11-01: a row made anew under a resting pointer blinked, and lost its press).
    assert.equal(rowOf(host, "c1"), first, "the chat that works is drawn again, in the row that stood");
    // (fails before: yes — ui-marks: a spinner stood in its lead, which names whose model it runs on)
    const marks = (/** @type {any} */ row) => all(row, "mk").map((m) => [m.getAttribute("data-maker"), m.classList.contains("run")]);
    assert.deepEqual(marks(rowOf(host, "c1")), [["anthropic", true]], "…its maker's mark in its turning ring");
    assert.equal(all(head, "proj-live").length, 1, "its project's head marks it");
    assert.match(String(head.getAttribute("aria-label")), /1 working in it$/);
    assert.equal(atWork, 1);
    // It ends: the same, back.
    const reads = listReads;
    feed.onmessage({ data: JSON.stringify({ type: "turn", chainId: "c1", holder: null }) });
    assert.equal(rowOf(host, "c2"), second);
    assert.deepEqual(marks(rowOf(host, "c1")), [["anthropic", false]]);
    assert.equal(all(head, "proj-live").length, 0);
    // A turn let go reads its chat again a moment later (its title may have moved), alone, and that draws the bar once.
    // (fails before: yes — the performance pass of 11-30: each turn's end anywhere read every chat, project and team's
    // chat again)
    sessions[0] = { ...sessions[0], title: "First chat, retitled" };
    await until(() => alone.length > 0, "the chat read again once the turn was let go");
    await until(() => /First chat, retitled/.test(String(rowOf(host, "c1")?.textContent)), "the read drawn");
    assert.deepEqual(alone, ["c1"], "that chat alone");
    assert.match(aloneAsked[0], /kind=interactive,fork,team&archived=all&ids=c1$/, "of every kind the bar shows, the teams and the archived with them");
    assert.equal(listReads, reads, "never the whole list");
    assert.equal(rowOf(host, "c1"), first, "in the row that stood");
    // This page's own turn ends: its chat read at once. A read asked again meanwhile is the newer one's to put: the older
    // answer, landing after it, is let go (fails before: yes — the review of 11-30: it drew the older name over the newer).
    /** @type {() => void} */
    let letGo = () => {};
    aloneHeld = new Promise((r) => { letGo = r; });
    sessions[1] = { ...sessions[1], title: "Second chat, as first read" };
    sb.chatsMoved(["c2"]);
    await until(() => alone.length === 2, "the first read asked");
    aloneHeld = null;
    sessions[1] = { ...sessions[1], title: "Second chat, as read again" };
    sb.chatsMoved(["c2"]);
    await until(() => /as read again/.test(String(rowOf(host, "c2")?.textContent)), "the newer read drawn");
    letGo();
    await new Promise((r) => setTimeout(r, 10));
    assert.match(String(rowOf(host, "c2")?.textContent), /as read again/, "the older answer let go");
    assert.equal(rowOf(host, "c2"), second, "in the row that stood");
    // A chat the list does not hold, in a project it knows — one another window started — comes in as its first turn
    // begins, read alone (fails before: yes — it came at its turn's end alone, with a read of the whole list).
    sessions.push({ id: "c3", title: "Third chat", when: at, project: "p1", cwd: "/x" });
    feed.onmessage({ data: JSON.stringify({ type: "turn", chainId: "c3", holder: { window: "w2", client: "opencode", label: "OpenCode" } }) });
    await until(() => rowOf(host, "c3"), "its row drawn");
    assert.deepEqual(alone.slice(3), ["c3"], "read alone");
    assert.equal(listReads, reads, "never the whole list");
    assert.equal(rowOf(host, "c1"), first);
    // A team's chat beside a chat comes under its row the same way (fails before: yes — a team's turn read every chat).
    teams.push({ id: "t1", kind: "team", title: "Reviewers", when: new Date().toISOString(), beside: { main: "c1", name: "Reviewers" } });
    feed.onmessage({ data: JSON.stringify({ type: "turn", chainId: "t1", holder: { window: "w2", client: "opencode", label: "OpenCode" } }) });
    await until(() => all(host, "sess-side").some((r) => r.getAttribute("data-key") === "side:t1"), "the team's row under its chat");
    assert.deepEqual(alone.slice(4), ["t1"]);
    assert.equal(listReads, reads, "never the whole list");
    // A chat of a project the bar does not know is read with the whole list, which brings the projects.
    sessions.push({ id: "c4", title: "Fourth chat", when: at, project: "p9", cwd: "/y" });
    feed.onmessage({ data: JSON.stringify({ type: "turn", chainId: "c4", holder: null }) });
    await until(() => listReads > reads, "the whole list read");
    assert.deepEqual(alone.slice(5), ["c4"], "read alone first, which could not place it");
    assert.equal(rowOf(host, "c1"), first);
    // The tick: each age said again where it stands, no row made anew.
    const rows = [rowOf(host, "c1"), rowOf(host, "c2")];
    const age = all(rows[1], "sess-age")[0];
    age.textContent = "stale";
    sb.paintAges();
    assert.equal(age.textContent, "5m");
    assert.deepEqual([rowOf(host, "c1"), rowOf(host, "c2")], rows);
    // A whole draw of the bar — a chat chosen, a read of the list — keeps each row whose draw would be the same as it
    // stands, untouched, and draws the others over theirs (fails before: yes — the performance pass of 11-30: every row
    // was made anew and drawn over the one that stood). A row kept acts on its chat as the newest read has it.
    rows[1].setAttribute("data-page", "kept");
    sessions[0] = { ...sessions[0], title: "First chat, once more" };
    sessions[1] = { ...sessions[1], seen: "newest" };
    await sb.load();
    assert.equal(rowOf(host, "c2"), rows[1]);
    assert.equal(rows[1].getAttribute("data-page"), "kept", "the row whose draw is the same, untouched");
    assert.equal(rowOf(host, "c1"), rows[0], "the other drawn over the row that stood");
    assert.match(String(rows[0].textContent), /once more/);
    rows[1].dispatch("click");
    assert.equal(opened.at(-1)?.seen, "newest", "its press opens the chat as the newest read has it");
    // A read of the list that failed says so in its place; the next turn's end anywhere reads the list whole again, which
    // heals it (fails before: yes — the review of 11-30: the chat was read alone, the failure's words left standing).
    failWhole = true;
    await sb.load();
    assert.match(String(host.textContent), /the sessions list failed/);
    failWhole = false;
    const asked = alone.length;
    feed.onmessage({ data: JSON.stringify({ type: "turn", chainId: "c1", holder: null }) });
    await until(() => !/the sessions list failed/.test(String(host.textContent)), "the list read again");
    assert.equal(alone.length, asked, "whole, not the chat alone");
    assert.ok(rowOf(host, "c1"));
  } finally {
    for (const [k, v] of Object.entries(had)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
    doc.restore();
  }
});

// (fails before: yes — the page's five-second tick drew the bar whole, and a read of the list drew it twice: the list's
// own draw, then the page's `onChanged` drew it again)
test("the page's tick and a read of the list draw the bar no more than they must", () => {
  const app = readFileSync("src/ui/harness/app.js", "utf8");
  const changed = app.slice(app.indexOf("  onChanged: () => {"), app.indexOf("  onReveal: () =>"));
  assert.ok(changed.length > 0);
  assert.doesNotMatch(changed, /sidebar\.draw/, "a read of the list was drawn by the list");
  const tick = app.slice(app.indexOf("  window.setInterval(() => {\n    sidebar."), app.indexOf("}, 5000);"));
  assert.match(tick, /sidebar\.paintAges\(\);/);
  assert.doesNotMatch(tick, /sidebar\.draw/);
});

// (fails before: yes — the performance pass of 11-30: a new chat drew the bar whole twice, once as it was shown and once
// after)
test("a new chat draws the bar once, as it is shown", () => {
  const app = readFileSync("src/ui/harness/app.js", "utf8");
  const made = app.slice(app.indexOf("function newChat("), app.indexOf("function setChooserFolder("));
  assert.ok(made.includes("selectChat(chat.id);"), "newChat found");
  assert.doesNotMatch(made, /sidebar\.drawOpen\(\)/);
  const shown = app.slice(app.indexOf("function selectChat("), app.indexOf("function setTitle("));
  assert.equal(shown.match(/sidebar\.drawOpen\(\);/g)?.length, 1, "selectChat draws it");
});

// (fails before: yes — every poll read each followed turn's log again, and each working chat's threads, whether or not
// the runs list said they had moved)
test("Now reads a turn's log, and a chat's threads, only where the runs list says it moved", async () => {
  // Imported here: the page's API binds the `fetch` of when it loads, and the test above stands one in first.
  const { createNow } = await import("../src/ui/harness/now-list.js");
  const t = Date.now();
  /** @type {string[]} */
  const asked = [];
  /** The turn's newest event, as its log holds it. */
  let newest = 0;
  const call = async (/** @type {string} */ p) => {
    asked.push(p.replace(/\?.*$/, ""));
    if (p.startsWith("/sessions/")) return { subagents: [{ id: "sa_1", origin: "owner", status: "running", description: "Look", exchanges: [{ description: "Look", startedAt: t - 10_000, endedAt: null }], startedAt: t - 10_000, progress: {} }] };
    const since = Number(/since=(\d+)/.exec(p)?.[1] || 0);
    return { events: Array.from({ length: Math.max(0, newest - since) }, (_, i) => ({ n: since + i + 1, type: "tool-start", round: 1, id: `c${since + i + 1}`, name: "read" })) };
  };
  const now = createNow({ h: /** @type {any} */ (fakeH), drawIn: fakeDrawIn, call: /** @type {any} */ (call), chats: () => ({ title: "Fix it", project: "filament", when: t, unread: false }), unread: () => new Set(), holders: () => new Map(), onOpen() {}, onSeen() {} });
  /** @param {number} events @param {number} subEvents */
  const runs = (events, subEvents) => /** @type {any} */ ((newest = events), [
    { id: "r1", kind: "agent-turn", status: "running", startedAt: t - 60_000, endedAt: null, events, meta: { chain: "a" } },
    { id: "s1", kind: "subagent", status: "running", startedAt: t - 10_000, endedAt: null, events: subEvents, meta: { chain: "a" } },
  ]);
  await now.update(runs(2, 4));
  assert.deepEqual(asked.sort(), ["/runs/r1/events", "/sessions/a/subagents"], "the first poll reads both");
  asked.length = 0;
  await now.update(runs(2, 4));
  assert.deepEqual(asked, [], "nothing moved: nothing read");
  await now.update(runs(5, 4));
  assert.deepEqual(asked, ["/runs/r1/events"], "the turn moved on: its log from where it was read");
  asked.length = 0;
  await now.update(runs(5, 6));
  assert.deepEqual(asked, ["/sessions/a/subagents"], "a thread's run moved: its threads read again");
});

// (fails before: yes — the drive of 11-01: a thread's run ending was the one move not read, nothing of the chat running
// any more, so Now said "1 agent at work" for up to half a minute after the agent had answered)
test("Now reads a chat's threads again as the last of their runs ends: its agent is at work no more", async () => {
  const { createNow } = await import("../src/ui/harness/now-list.js");
  const t = Date.now();
  /** @type {string[]} */
  const asked = [];
  let status = "running";
  const call = async (/** @type {string} */ p) => {
    asked.push(p.replace(/\?.*$/, ""));
    if (p.startsWith("/sessions/")) return { subagents: [{ id: "sa_1", origin: "agent", status, runId: "s1", description: "Ship or wait", exchanges: [{ description: "Ship or wait", runId: "s1", startedAt: t - 10_000, endedAt: status === "running" ? null : t - 1_000 }], startedAt: t - 10_000, progress: {} }] };
    return { events: [] };
  };
  const now = createNow({ h: /** @type {any} */ (fakeH), drawIn: fakeDrawIn, call: /** @type {any} */ (call), chats: () => ({ title: "Decide the launch", project: "app", when: t, unread: false }), unread: () => new Set(), holders: () => new Map(), onOpen() {}, onSeen() {} });
  const turn = { id: "r1", kind: "agent-turn", status: "done", startedAt: t - 60_000, endedAt: t - 2_000, events: 3, meta: { chain: "a" } };
  const sub = (/** @type {boolean} */ ended) => ({ id: "s1", kind: "subagent", status: ended ? "done" : "running", startedAt: t - 10_000, endedAt: ended ? t - 1_000 : null, events: ended ? 5 : 4, meta: { chain: "a", subagent: "sa_1" } });
  await now.update(/** @type {any} */ ([turn, sub(false)]));
  assert.deepEqual([now.works, asked.includes("/sessions/a/subagents")], [1, true], "its agent at work: the chat at work with it");
  asked.length = 0;
  // Its run ended; its record says so a moment later — once Filament has captured its work and handed its report on.
  await now.update(/** @type {any} */ ([turn, sub(true)]));
  assert.deepEqual([asked, now.works], [["/sessions/a/subagents"], 1], "its run ended: its threads read again at once, at work as its record says");
  asked.length = 0;
  await now.update(/** @type {any} */ ([turn, sub(true)]));
  assert.deepEqual([asked, now.works], [["/sessions/a/subagents"], 1], "a record behind its run is read again at every poll");
  asked.length = 0;
  status = "done";
  await now.update(/** @type {any} */ ([turn, sub(true)]));
  assert.deepEqual([asked, now.works], [["/sessions/a/subagents"], 0], "its record caught up: at work no more");
  asked.length = 0;
  await now.update(/** @type {any} */ ([turn, sub(true)]));
  assert.deepEqual([asked, now.works], [[], 0], "then nothing moved: nothing read");
});

// (fails before: yes — the review of 11-01: a worker whose run had ended while Filament ran the check its brief gave —
// minutes, maybe — read as behind its run: at work no more, and its threads read again at every poll)
test("a thread Filament runs the check of is at work still, and read again no oftener than its runs move", async () => {
  const { createNow } = await import("../src/ui/harness/now-list.js");
  const t = Date.now();
  /** @type {string[]} */
  const asked = [];
  const call = async (/** @type {string} */ p) => {
    asked.push(p.replace(/\?.*$/, ""));
    if (p.startsWith("/sessions/")) return { subagents: [{ id: "sa_1", origin: "agent", status: "running", runId: "s1", description: "Fix the parser", exchanges: [{ description: "Fix the parser", runId: "s1", startedAt: t - 10_000, endedAt: null }], startedAt: t - 10_000, progress: { check: { command: "npm test", began: t - 500 } } }] };
    return { events: [] };
  };
  const now = createNow({ h: /** @type {any} */ (fakeH), drawIn: fakeDrawIn, call: /** @type {any} */ (call), chats: () => ({ title: "Fix the parser", project: "app", when: t, unread: false }), unread: () => new Set(), holders: () => new Map(), onOpen() {}, onSeen() {} });
  const list = /** @type {any} */ ([
    { id: "r1", kind: "agent-turn", status: "done", startedAt: t - 60_000, endedAt: t - 2_000, events: 3, meta: { chain: "a" } },
    { id: "s1", kind: "subagent", status: "done", startedAt: t - 10_000, endedAt: t - 1_000, events: 5, meta: { chain: "a", subagent: "sa_1" } },
  ]);
  await now.update(list);
  assert.deepEqual([now.works, asked], [1, ["/sessions/a/subagents"]], "its check runs: at work, the chat with it");
  asked.length = 0;
  await now.update(list);
  assert.deepEqual([now.works, asked], [1, []], "nothing moved: nothing read");
});

// (fails before: yes — the review of 11-01: a check's end moves nothing in the runs list, so its agent read at work up
// to half a minute after its record closed; the feed says so at once)
test("Now reads a chat's threads again at the next poll once the feed says one moved — as a check Filament ran ends", async () => {
  const { createNow } = await import("../src/ui/harness/now-list.js");
  const t = Date.now();
  /** @type {string[]} */
  const asked = [];
  let status = "running";
  /** @type {(() => void) | null} */
  let midRead = null;
  const call = async (/** @type {string} */ p) => {
    asked.push(p.replace(/\?.*$/, ""));
    if (!p.startsWith("/sessions/")) return { events: [] };
    const said = { subagents: [{ id: "sa_1", origin: "agent", status, runId: "s1", description: "Fix the parser", exchanges: [{ description: "Fix the parser", runId: "s1", startedAt: t - 10_000, endedAt: status === "running" ? null : t }], startedAt: t - 10_000, progress: status === "running" ? { check: { command: "npm test", began: t - 500 } } : {} }] };
    midRead?.();
    return said;
  };
  const now = createNow({ h: /** @type {any} */ (fakeH), drawIn: fakeDrawIn, call: /** @type {any} */ (call), chats: () => ({ title: "Fix the parser", project: "app", when: t, unread: false }), unread: () => new Set(), holders: () => new Map(), onOpen() {}, onSeen() {} });
  const list = /** @type {any} */ ([
    { id: "r1", kind: "agent-turn", status: "done", startedAt: t - 60_000, endedAt: t - 2_000, events: 3, meta: { chain: "a" } },
    { id: "s1", kind: "subagent", status: "done", startedAt: t - 10_000, endedAt: t - 1_000, events: 5, meta: { chain: "a", subagent: "sa_1" } },
  ]);
  await now.update(list);
  assert.deepEqual([now.works, asked], [1, ["/sessions/a/subagents"]], "its check runs: at work");
  asked.length = 0;
  // The feed says its thread moved while a read asked before is on its way: that read's word is older than the feed's.
  now.threadsMoved("b");
  midRead = () => { midRead = null; now.threadsMoved("a"); };
  now.threadsMoved("a");
  await now.update(list);
  assert.deepEqual([now.works, asked], [1, ["/sessions/a/subagents"]], "the feed's word: read at the next poll, a chat Now reads no threads of left alone");
  asked.length = 0;
  status = "done";
  await now.update(list);
  assert.deepEqual([now.works, asked], [0, ["/sessions/a/subagents"]], "the feed spoke again mid-read: read once more, its check over");
  asked.length = 0;
  await now.update(list);
  assert.deepEqual([now.works, asked], [0, []], "then nothing moved: nothing read");
  // The bar hands Now the feed's word on each thread (the `subagents` topic's `subagent`, published at every change).
  assert.match(readFileSync("src/ui/harness/sidebar.js", "utf8"), /if \(msg\?\.type === "subagent" && msg\.chainId\) now\.threadsMoved\(String\(msg\.chainId\)\);/);
});

// (fails before: yes — the bar's Now read a working chat's threads at each call of each of its agents, as their runs'
// events moved: four agents at work, the chat's list read every second, for lines that say none of their calls)
test("the bar's Now, which hears the feed, reads a chat's threads as one begins, asks or ends — not at each of its calls", async () => {
  const { createNow } = await import("../src/ui/harness/now-list.js");
  const t = Date.now();
  /** @type {string[]} */
  const asked = [];
  /** @type {any} */
  let asking = null;
  const call = async (/** @type {string} */ p) => {
    asked.push(p.replace(/\?.*$/, ""));
    if (!p.startsWith("/sessions/")) return { events: [] };
    return { subagents: [{ id: "sa_1", origin: "owner", status: "running", runId: "s1", description: "Clean the build", exchanges: [{ description: "Clean the build", runId: "s1", startedAt: t - 10_000, endedAt: null }], startedAt: t - 10_000, progress: { round: 1, tool: null, asking } }] };
  };
  const now = createNow({ h: /** @type {any} */ (fakeH), drawIn: fakeDrawIn, call: /** @type {any} */ (call), chats: () => ({ title: "Ship it", project: "app", when: t, unread: false }), unread: () => new Set(), holders: () => new Map(), onOpen() {}, onSeen() {}, hearsProgress: true });
  const runs = (/** @type {number} */ events) => /** @type {any} */ ([
    { id: "r1", kind: "agent-turn", status: "done", startedAt: t - 60_000, endedAt: t - 12_000, events: 3, meta: { chain: "a" } },
    { id: "s1", kind: "subagent", status: "running", startedAt: t - 10_000, endedAt: null, events, meta: { chain: "a", subagent: "sa_1" } },
  ]);
  /** The feed's progress of the thread. @param {number} round @param {any} a */
  const progress = (round, a) => now.progressHeard({ type: "subagent-progress", chainId: "a", id: "sa_1", progress: { round, tool: a ? null : { name: "bash", args: "sleep 1" }, asking: a } });
  await now.update(runs(4));
  assert.deepEqual([asked, now.needs, now.works], [["/sessions/a/subagents"], 0, 1], "the first poll reads its threads: the chat at work with its agent");
  asked.length = 0;
  for (let round = 2; round <= 4; round++) {
    progress(round, null);
    await now.update(runs(round + 3));
  }
  assert.deepEqual(asked, [], "three calls, its run's events moving at each: nothing read");
  asking = { tool: "bash", args: "rm -rf build", question: "" };
  progress(5, asking);
  await now.update(runs(8));
  assert.deepEqual([asked, now.needs], [["/sessions/a/subagents"], 1], "it asks you: read at the next poll, its row under Needs you");
  asked.length = 0;
  progress(5, { ...asking });
  await now.update(runs(9));
  assert.deepEqual([asked, now.needs], [[], 1], "its ask stands: nothing more read");
  asking = null;
  progress(6, null);
  await now.update(runs(10));
  assert.deepEqual([asked, now.needs], [["/sessions/a/subagents"], 0], "answered: read again, its row gone");
  // The bar's own Now hears the feed; the tray's card, which reads at its ticks alone, reads at each move of the runs
  // (the test above).
  const bar = readFileSync("src/ui/harness/sidebar.js", "utf8");
  assert.match(bar, /hearsProgress: true,/);
  assert.match(bar, /\n\s+now\.progressHeard\(msg\);\n/);
});

// (fails before: yes — the quick draw of the open chat's change (`drawOpen`, the performance pass of 12-04) drew a row
// again only from the list it shows: the row of a chat that had left it, a new chat closed before its session was made,
// was passed over and stood in the bar)
test("the open chat's row, gone from what the bar shows as another is opened, goes with it", async () => {
  const doc = stubDocument();
  const g = /** @type {any} */ (globalThis);
  const had = { EventSource: g.EventSource, fetch: g.fetch, addEventListener: g.addEventListener, removeEventListener: g.removeEventListener, localStorage: g.localStorage };
  const d = /** @type {any} */ (document);
  d.addEventListener = () => {};
  d.removeEventListener = () => {};
  g.EventSource = class {
    addEventListener() {}
    close() {}
  };
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.localStorage = { getItem: (/** @type {string} */ k) => (k === "harness.sidebar.nowOpen" ? "0" : null), setItem() {}, removeItem() {} };
  const at = new Date(Date.now() - 5 * 60_000).toISOString();
  const sessions = [{ id: "c1", title: "First chat", when: at, project: "p1", cwd: "/x" }];
  g.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions: [...sessions], projects: [{ id: "p1", name: "/x" }], runs: [] }) });
  const { state } = await import("../src/ui/harness/state.js");
  const was = state.currentId;
  try {
    const { createSidebar } = await import("../src/ui/harness/sidebar.js");
    // A new chat with its first turn sent, no session made for it yet: its row is the page's own.
    state.chats.set("k1", /** @type {any} */ ({ id: "k1", chainId: null, cwd: "/x", title: "A new chat", createdAt: Date.now(), turns: [{ n: 1, past: false }] }));
    state.currentId = "k1";
    const host = document.createElement("div");
    const sb = createSidebar(/** @type {any} */ (host), { onNew() {}, onSettings() {}, onHide() {}, onSelectChat() {}, onOpen() {}, onChanged() {} });
    await sb.load();
    assert.ok(rowOf(host, "local:k1") && rowOf(host, "c1"), "the new chat's row and the list's");
    // It is closed, and the list's chat opened.
    state.chats.delete("k1");
    state.chats.set("o1", /** @type {any} */ ({ id: "o1", chainId: "c1", cwd: "/x", turns: [] }));
    state.currentId = "o1";
    sb.drawOpen();
    assert.equal(rowOf(host, "local:k1"), null, "its row gone");
    assert.ok(rowOf(host, "c1"), "the open chat's row stands");
  } finally {
    state.chats.delete("k1");
    state.chats.delete("o1");
    state.currentId = was;
    for (const [k, v] of Object.entries(had)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
    doc.restore();
  }
});

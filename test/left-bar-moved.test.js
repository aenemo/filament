// @ts-check
// The left bar reads what moved, not the whole list (the performance pass of 11-30): a turn's end reads its chat alone
// (left-bar-patch.test.js), and so does every other change the feed names a chat of — its settings written (renamed,
// pinned, archived, marked read) in another window or by an agent, or the list moved (`sessions-moved`: deleted, moved,
// forked). A change that names none — a project's, an import — and the feed come back after a gap read the whole list.
// A file of its own: the page's one events stream and its API's `fetch` are the first bar's of a file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stubDocument } from "./helpers/dom-stub.js";
import { until } from "./helpers/wait.js";

/** Every element under `el` that wears the class, in order. @param {any} el @param {string} cls @returns {any[]} */
const all = (el, cls) => [...(el.classList?.contains(cls) ? [el] : []), ...[...(el.children || [])].flatMap((k) => all(k, cls))];
/** A chat's row in the list. @param {any} host @param {string} chain */
const rowOf = (host, chain) => all(host, "sess-row").find((r) => r.getAttribute("data-chain") === chain) || null;

// (fails before: yes — a chat renamed, pinned, archived or deleted in another window stood as it was until a turn ended
// somewhere, which read the whole list; a feed back after a gap read nothing)
test("the bar reads the chats a change names alone, the whole list where it names none or the feed came back", async () => {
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
  g.localStorage = { getItem: (/** @type {string} */ k) => (k === "harness.sidebar.nowOpen" ? "0" : null), setItem() {}, removeItem() {} };
  const at = new Date(Date.now() - 5 * 60_000).toISOString();
  const sessions = [
    { id: "c1", title: "First chat", when: at, project: "p1", cwd: "/x" },
    { id: "c2", title: "Second chat", when: at, project: "p1", cwd: "/x" },
  ];
  let listReads = 0;
  /** The chats read alone (`ids=`), each read's. @type {string[]} */
  const alone = [];
  /** A read alone waits on it while it is set. @type {Promise<void> | null} */
  let aloneHeld = null;
  g.fetch = async (/** @type {string} */ url) => {
    const u = String(url);
    const ids = /[?&]ids=([^&]*)/.exec(u);
    if (!ids && u.includes("/memory/sessions?limit=200")) listReads++;
    const named = ids ? decodeURIComponent(ids[1]).split(",") : null;
    const listed = named ? sessions.filter((s) => named.includes(s.id)) : u.includes("kind=team") ? [] : [...sessions];
    if (named) {
      alone.push(named.join(","));
      const held = aloneHeld;
      if (held) await held;
    }
    return { ok: true, status: 200, json: async () => ({ sessions: listed, projects: [{ id: "p1", name: "/x" }], runs: [] }) };
  };
  /** @param {any} msg */
  const say = (msg) => feed.onmessage({ data: JSON.stringify(msg) });
  try {
    const { createSidebar } = await import("../src/ui/harness/sidebar.js");
    const host = document.createElement("div");
    const sb = createSidebar(/** @type {any} */ (host), { onNew() {}, onSettings() {}, onHide() {}, onSelectChat() {}, onOpen() {}, onChanged() {} });
    await sb.load();
    say({ type: "hello" });
    const first = rowOf(host, "c1");
    assert.ok(first && rowOf(host, "c2"), "both chats drawn");
    let reads = listReads;
    // Renamed in another window: its settings written, the feed says so — that chat read alone.
    sessions[1] = { ...sessions[1], title: "Second chat, renamed elsewhere" };
    say({ type: "settings", chainId: "c2", hash: "h2" });
    await until(() => /renamed elsewhere/.test(String(rowOf(host, "c2")?.textContent)), "the rename drawn");
    assert.deepEqual(alone, ["c2"]);
    assert.equal(listReads, reads, "never the whole list");
    // Deleted in another window: read alone, it is gone from the list it stood in — the whole list read, without it.
    sessions.shift();
    say({ type: "sessions-moved", chainIds: ["c1"] });
    await until(() => !rowOf(host, "c1"), "its row gone");
    assert.deepEqual(alone.slice(1), ["c1"]);
    assert.equal(listReads, reads + 1, "the whole list read once");
    // A project's change, an import: any chat may have moved — the whole list, once for a burst.
    reads = listReads;
    say({ type: "sessions-moved", chainIds: null });
    say({ type: "sessions-moved", chainIds: null });
    await until(() => listReads > reads, "the whole list read");
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(listReads, reads + 1, "once");
    assert.equal(alone.length, 2, "nothing alone");
    // The feed came back after a gap it said nothing of: the whole list. Its first hello was the page's start.
    reads = listReads;
    say({ type: "hello" });
    await until(() => listReads > reads, "the whole list read once the feed came back");
    // A chat read alone after a whole read was asked, landing first, stands as it was read as the whole read lands, not
    // taken back for a moment (fails before: yes — the review of 11-30: the whole read's older row was drawn until the
    // chat's read again).
    /** @type {() => void} */
    let letGo = () => {};
    const wholeHeld = new Promise((r) => { letGo = () => r(undefined); });
    const fetchWas = g.fetch;
    g.fetch = async (/** @type {string} */ url) => {
      const answer = await fetchWas(url);
      if (!/[?&]ids=/.test(String(url)) && String(url).includes("/memory/sessions?limit=200")) await wholeHeld;
      return answer;
    };
    const loading = sb.load();
    sessions[0] = { ...sessions[0], title: "Second chat, newest" };
    sb.chatsMoved(["c2"]);
    await until(() => /newest/.test(String(rowOf(host, "c2")?.textContent)), "the chat's read drawn");
    letGo();
    await loading;
    assert.match(String(rowOf(host, "c2")?.textContent), /newest/, "the whole read's older row never drawn over it");
    await until(() => alone.length === 4, "and read once more, the newest of the two reads unknown here");
    g.fetch = fetchWas;
    // More chats than the server reads at once: a read for each hundred.
    aloneHeld = new Promise(() => {});
    const many = Array.from({ length: 150 }, (_, i) => `m${i}`);
    sb.chatsMoved(many);
    await until(() => alone.length === 6, "two reads");
    assert.deepEqual(alone.slice(4).map((x) => x.split(",").length), [100, 50]);
  } finally {
    for (const [k, v] of Object.entries(had)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
    doc.restore();
  }
});

// (fails before: yes — the review of 11-30: a send's end in the open chat, the commonest turn's end, read the whole list)
test("a send's end reads its chat's row alone", () => {
  const app = readFileSync("src/ui/harness/app.js", "utf8");
  const start = app.indexOf("  const undone = chat.undoneIds || new Set();");
  const stop = app.indexOf("\n}", start);
  assert.ok(start >= 0 && stop > start);
  const end = app.slice(start, stop);
  assert.match(end, /headerModule\.refreshGit\(\);/);
  assert.match(end, /sidebar\.chatsMoved\(\[chat\.chainId\]\);\n {2}nowIn\(chat\);/);
  assert.doesNotMatch(end, /sidebar\.load\(/);
  const owed = app.slice(app.indexOf("  // The read this send's end owes (`hydrateAfterSend`)"), app.indexOf("  // The view follows the turn (D7)"));
  assert.ok(owed.length > 0);
  assert.doesNotMatch(owed, /sidebar\.load\(/, "its row is read once, below");
});

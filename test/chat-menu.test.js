// @ts-check
// A chat's one menu (lib/chat-menu.js; the owner's of 12-19, "the right click is different than the drop down from top
// bar"): the left bar's right-click on its row and its name's menu in the header list the same items, in one order,
// each doing it with its own hands — the header the left bar's for what only the list does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stubDocument } from "./helpers/dom-stub.js";
import { chatMenuItems } from "../src/ui/harness/lib/chat-menu.js";

const noop = () => {};
/** Every element under `el` that wears the class, in order. @param {any} el @param {string} cls @returns {any[]} */
const all = (el, cls) => [...(el.classList?.contains(cls) ? [el] : []), ...[...(el.children || [])].flatMap((k) => all(k, cls))];
/** A chat's row in the list. @param {any} host @param {string} chain */
const rowOf = (host, chain) => all(host, "sess-row").find((r) => r.getAttribute("data-chain") === chain) || null;
/** Every action, each a no-op. @type {import("../src/ui/harness/lib/chat-menu.js").MenuActs} */
const acts = {
  pin: noop, rename: noop, archive: noop, unarchive: noop, markUnread: noop, detach: noop, copyPath: noop, copyChatPath: noop, copyId: noop,
  fork: noop, child: { why: null, run: noop }, loadInto: noop, moves: [{ label: "Move to project…", icon: "folder", onClick: noop }], worktree: noop, watch: { can: true, run: noop },
  reload: noop, hidden: { n: 2, show: noop }, remove: noop,
};
const chat = { has: true, pinned: false, archived: false, thread: true, live: false, viewOnly: false };
/** @param {any[]} items */
const labels = (items) => items.map((i) => (i.type === "separator" ? "—" : i.label));
const WHOLE = ["Pin", "Rename…", "Archive", "Mark as unread", "Detach from its lead", "—", "Copy path", "Copy chat path", "Copy session ID", "—",
  "Fork…", "New child thread…", "Load into a new chat", "Move to project…", "Move to a worktree…", "Watch this chat…", "Reload session", "Show 2 hidden agent cards", "—", "Delete chat…"];

// (fails before: yes — there was no one menu: the header built its own and the left bar its own)
test("one order: what the chat is, its paths, what makes or moves a chat, Delete last; a view-only page copies and reloads", () => {
  assert.deepEqual(labels(chatMenuItems(chat, acts)), WHOLE);
  assert.deepEqual(labels(chatMenuItems({ ...chat, thread: false, pinned: true, archived: true }, { ...acts, hidden: { n: 0, show: noop } })).slice(0, 4), ["Unpin", "Rename…", "Unarchive", "Mark as unread"]);
  assert.deepEqual(labels(chatMenuItems({ ...chat, viewOnly: true }, acts)), ["Copy path", "Copy chat path", "Copy session ID", "—", "Reload session"]);
  const live = chatMenuItems({ ...chat, live: true }, acts).find((i) => i.label === "Move to a worktree…");
  assert.deepEqual([live.disabled, live.desc], [true, "not while a turn runs"]);
  // (fails before: yes — the owner's of 12-19: no thread was the person's to make)
  const deep = chatMenuItems(chat, { ...acts, child: { why: "threads go 2 levels deep, and this is a thread at the deepest", run: noop } }).find((i) => i.label === "New child thread…");
  assert.deepEqual([deep.disabled, deep.desc], [true, "threads go 2 levels deep, and this is a thread at the deepest"]);
});

// (fails before: yes — as above)
test("an item the side cannot do here stands off and says why; an unborn chat's are off but its folder's path", () => {
  const { markUnread, detach, child, loadInto, moves, remove, ...own } = acts;
  const items = chatMenuItems(chat, own);
  assert.deepEqual(labels(items), WHOLE, "the same items");
  for (const w of ["Mark as unread", "Detach from its lead", "New child thread…", "Load into a new chat", "Move to project…", "Delete chat…"]) {
    const it = items.find((i) => i.label === w);
    assert.deepEqual([w, it.disabled, it.desc], [w, true, "once the left bar lists this chat"]);
  }
  const unborn = chatMenuItems({ ...chat, has: false, thread: false }, own).filter((i) => i.type !== "separator");
  assert.deepEqual(unborn.filter((i) => !i.disabled).map((i) => i.label), ["Copy path"]);
});

// (fails before: yes — the owner's screenshots of 12-19: the header's had Copy chat path, Reload session, Move to a
// worktree… and Watch this chat…; the row's Mark as unread, Load into a new chat and Delete chat…, in another order)
test("the header's menu and the row's list the same items, in the same order, each on or off alike", async () => {
  const doc = stubDocument();
  const g = /** @type {any} */ (globalThis);
  const had = { EventSource: g.EventSource, fetch: g.fetch, addEventListener: g.addEventListener, removeEventListener: g.removeEventListener, localStorage: g.localStorage };
  const d = /** @type {any} */ (document);
  d.addEventListener = noop;
  d.removeEventListener = noop;
  g.EventSource = class {
    constructor() {
      this.onmessage = null;
    }
    addEventListener() {}
    close() {}
  };
  g.addEventListener = noop;
  g.removeEventListener = noop;
  // Now folded: every chat stays in its project.
  g.localStorage = { getItem: (/** @type {string} */ k) => (k === "harness.sidebar.nowOpen" ? "0" : null), setItem: noop, removeItem: noop };
  const when = new Date().toISOString();
  const sessions = [
    { id: "lead", title: "Ship remote access v2", when, project: "p1", cwd: "/x", native: true },
    // Finished since you looked: it stands as a line of its own, not behind its lead's finished line.
    { id: "t1", title: "Owner gate on every path", when, project: "p1", cwd: "/x", native: true, threadOf: "lead", unread: true },
  ];
  g.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions, projects: [{ id: "p1", name: "/x", cwd: "/x" }], runs: [] }) });
  try {
    const { createSidebar } = await import("../src/ui/harness/sidebar.js");
    const { createHeader } = await import("../src/ui/harness/header.js");
    const host = /** @type {any} */ (document.createElement("div"));
    doc.document.body.append(host);
    const sb = createSidebar(host, {
      onNew: noop, onSettings: noop, onHide: noop, onSelectChat: noop, onOpen: noop, onChanged: noop,
      openActs: () => ({ reload: noop, worktree: noop, watch: { can: true, run: noop }, hidden: { n: 0, show: noop } }),
    });
    await sb.load();
    const hd = /** @type {any} */ (createHeader(/** @type {any} */ ({
      onFork: noop, onReload: noop, onRenamed: noop, onArchived: noop, getChat: () => null, onToast: noop, platform: () => "win32", onOpenFolder: noop,
      onMove: noop, watchable: () => true, onWatch: noop, closedCards: () => 0, onShowClosedCards: noop, listActs: () => sb.listActs("t1"),
    })));
    doc.document.body.append(hd.el);
    hd.setChat({ chainId: "t1", cwd: "/x" });
    /** The menu last opened: each item's words and whether it is off. */
    const opened = () => {
      const m = doc.document.body.querySelectorAll(".zc-menu").at(-1);
      return /** @type {any[]} */ (m?.querySelectorAll(".zc-menu-item") || []).map((i) => [(i.querySelector(".zc-menu-label-line") || i.querySelector(".zc-menu-text"))?.textContent, i.hasAttribute("disabled")]);
    };
    hd.el.querySelector(".c-title-btn").dispatch("keydown", { key: "Enter", preventDefault() {} });
    const header = opened();
    for (const m of doc.document.body.querySelectorAll(".zc-menu")) m.remove();
    // Its lead opened, as its chevron opens it: the thread's row drawn.
    all(rowOf(host, "lead"), "row-fold")[0].dispatch("click");
    rowOf(host, "t1").dispatch("contextmenu", { preventDefault() {} });
    const row = opened();
    assert.deepEqual(header, row);
    assert.deepEqual(header.map(([w]) => w), ["Pin", "Rename…", "Archive", "Mark as unread", "Detach from its lead", "Copy path", "Copy chat path", "Copy session ID",
      "Fork…", "New child thread…", "Load into a new chat", "Move to a worktree…", "Watch this chat…", "Reload session", "Delete chat…"], "a thread moves with its lead: no Move to project…");
    assert.deepEqual(header.filter(([, off]) => off), [], "each on, in both");
  } finally {
    for (const [k, v] of Object.entries(had)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
    doc.restore();
  }
});

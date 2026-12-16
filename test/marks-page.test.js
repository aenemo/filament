// @ts-check
// The left bar's marks as a press sets them (X10 of 12-16): a press sends the state its button or menu offered, and
// the chat is drawn as the server's answer has it, never as the page sent it.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { stubDocument } from "./helpers/dom-stub.js";
import { until } from "./helpers/wait.js";

// The page's API keeps the `fetch` it found when it loaded: one that hands each call to the test's stand-in of the
// moment, in place before any of the page loads.
/** @type {(url: string, init?: any) => Promise<any>} */
let fetchNow = async (url) => {
  throw new Error(`no stand-in answers ${url}`);
};
const realFetch = globalThis.fetch;
globalThis.fetch = /** @type {any} */ ((/** @type {string} */ url, /** @type {any} */ init) => fetchNow(url, init));
process.on("exit", () => {
  globalThis.fetch = realFetch;
});

/** Every element under `el` that wears the class, in order. @param {any} el @param {string} cls @returns {any[]} */
const all = (el, cls) => [...(el.classList?.contains(cls) ? [el] : []), ...[...(el.children || [])].flatMap((k) => all(k, cls))];

/** @type {ReturnType<typeof stubDocument>} */
let doc;
beforeEach(() => {
  doc = stubDocument();
});
afterEach(() => doc.restore());

/**
 * The left bar over a stand-in Filament: its list reads answer `sessions` as they stand, and a write of a chat's settings
 * is kept in `writes` and answered with what the server holds then (`holds`, the knobs' flat paths), which the list's
 * next read shows too.
 * @param {any[]} sessions @param {(patch: any) => Record<string, boolean>} holds
 * @param {(t: { sb: any, host: any, writes: any[] }) => Promise<void>} fn
 */
async function withBar(sessions, holds, fn) {
  const g = /** @type {any} */ (globalThis);
  const had = { EventSource: g.EventSource, addEventListener: g.addEventListener, removeEventListener: g.removeEventListener, localStorage: g.localStorage };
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
  /** @type {any[]} */
  const writes = [];
  fetchNow = async (url, init) => {
    if (init?.method === "PATCH") {
      const patch = JSON.parse(init.body).patch;
      writes.push([String(url), patch]);
      const flat = holds(patch);
      const id = /\/sessions\/([^/]+)\/settings/.exec(String(url))?.[1];
      const s = sessions.find((x) => x.id === id);
      if (s) Object.assign(s, { pinned: flat["display.pinned"] === true, unread: flat["display.unread"] === true });
      return { ok: true, status: 200, json: async () => ({ ok: true, flat }) };
    }
    // An archived chat is left out of a list but one that asks for the archived, as the server's is.
    const listed = String(url).includes("archived=all") ? sessions : sessions.filter((s) => !s.archived);
    const ids = /[?&]ids=([^&]*)/.exec(String(url));
    const named = ids ? decodeURIComponent(ids[1]).split(",") : null;
    return { ok: true, status: 200, json: async () => ({ sessions: listed.filter((s) => !named || named.includes(s.id)).map((s) => ({ ...s })), projects: [{ id: "p1", name: "/x" }], runs: [] }) };
  };
  try {
    const { createSidebar } = await import("../src/ui/harness/sidebar.js");
    const host = document.createElement("div");
    doc.document.body.append(host);
    const sb = createSidebar(/** @type {any} */ (host), { onNew() {}, onSettings() {}, onHide() {}, onSelectChat() {}, onOpen() {}, onChanged() {}, onToast() {} });
    await fn({ sb, host, writes });
  } finally {
    for (const [k, v] of Object.entries(had)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  }
}

const at = () => new Date(Date.now() - 5 * 60_000).toISOString();
/** A chat's row. @param {any} host @param {string} chain */
const rowOf = (host, chain) => all(host, "sess-row").find((r) => r.getAttribute("data-chain") === chain) || null;
/** The open menu's item of these words. @param {string} label */
const itemOf = (label) => all(doc.document.body, "zc-menu-item").find((r) => String(r.textContent).includes(label)) || null;

// (fails before: no — held: what each press sends is what its button or its menu offered, and the bar draws the list
// as the server then has it)
test("the row's Pin and the menu's Pin and Unpin send what they offered, and the row is drawn as the server has it", async () => {
  const sessions = [{ id: "c1", title: "First chat", when: at(), project: "p1", cwd: "/x", pinned: false }];
  await withBar(sessions, (patch) => ({ "display.pinned": patch.display.pinned }), async ({ sb, host, writes }) => {
    await sb.load();
    const pin = all(rowOf(host, "c1"), "pin")[0];
    assert.equal(pin.getAttribute("title"), "Pin chat");
    pin.click();
    await until(() => rowOf(host, "c1")?.classList.contains("pinned"), "the row drawn pinned");
    assert.deepEqual(writes.map(([, p]) => p.display.pinned), [true]);
    rowOf(host, "c1").dispatch("contextmenu");
    assert.ok(itemOf("Unpin"), "the menu offers Unpin");
    itemOf("Unpin").click();
    await until(() => !rowOf(host, "c1")?.classList.contains("pinned"), "the row drawn unpinned");
    assert.deepEqual(writes.map(([, p]) => p.display.pinned), [true, false]);
  });
});

// (fails before: yes — X6, the owner's words: "archive is not even working on that chat, i tried three times": the chat
// open in the tab, archived at the first press, was drawn as a new chat's row, and its menu offered Archive again)
test("a chat open in this tab that is archived is drawn as archived, and its menu offers Unarchive", async () => {
  const { state } = await import("../src/ui/harness/state.js");
  const sessions = [
    { id: "c1", title: "First chat", when: at(), project: "p1", cwd: "/x" },
    { id: "c9", title: "Archived chat", when: at(), project: "p1", cwd: "/x", archived: true },
  ];
  state.chats.set("t9", /** @type {any} */ ({ id: "t9", chainId: "c9", title: "Archived chat", turns: [{ past: false }], cwd: "/x", createdAt: Date.now() }));
  try {
    await withBar(sessions, () => ({}), async ({ sb, host }) => {
      await sb.load();
      const row = rowOf(host, "c9");
      assert.ok(row, String(host.textContent).slice(0, 300));
      assert.equal(all(row, "row-archived").map((x) => String(x.textContent)).includes("archived"), true, "its row says archived");
      row.dispatch("contextmenu");
      const labels = all(doc.document.body, "zc-menu-item").map((x) => String(x.textContent).trim());
      assert.ok(labels.includes("Unarchive"), labels.join(", "));
      assert.ok(!labels.includes("Archive"), "no Archive of a chat archived already");
    });
  } finally {
    state.chats.delete("t9");
  }
});

// (fails before: yes — X10's class: the bar marked the chat unread whatever the server answered)
test("Mark as unread draws the chat as the server's answer has it", async () => {
  const sessions = [{ id: "c1", title: "First chat", when: at(), project: "p1", cwd: "/x", unread: false }];
  await withBar(sessions, () => ({ "display.unread": false }), async ({ sb, host, writes }) => {
    await sb.load();
    rowOf(host, "c1").dispatch("contextmenu");
    itemOf("Mark as unread").click();
    await until(() => writes.length === 1, "the write");
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(writes[0][1], { display: { unread: true } });
    assert.equal(rowOf(host, "c1").classList.contains("unr"), false, "the server's answer: read");
  });
});

// @ts-check
// Settings › Archived chats (HarnessV4_Settings_Plan HS-6, HS-D74, HC-78 and HC-124 to HC-126): every archived chat
// with its project and age and an Unarchive, the archived projects likewise, a chat's title the way into it, and the
// words when nothing is archived. Built on the stub document over a scripted admin API that keeps the archive's state.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stubDocument } from "./helpers/dom-stub.js";
import { renderArchived, NOTHING_ARCHIVED, chatMeta, projectMeta } from "../src/ui/harness/settings/archived.js";
import { DESCRIPTIONS, SECTIONS } from "../src/ui/harness/settings/page.js";

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
/** @type {ReturnType<typeof stubDocument>} */
let doc;
beforeEach(() => { doc = stubDocument(); });
afterEach(() => doc.restore());

/** The archive as the server keeps it: two chats (one archived), two projects (one archived). */
function archive() {
  const sessions = [
    { id: "s1", title: "Fix the tray", projectName: "filament", cwd: "H:\\filament", when: "", archived: true },
    { id: "s2", title: "Live chat", projectName: "filament", cwd: "H:\\filament", when: "", archived: false },
  ];
  const projects = [
    { id: "p1", name: "old-site", cwd: "D:\\old-site", chains: 3, archived: true },
    { id: "p2", name: "filament", cwd: "H:\\filament", chains: 2, archived: false },
  ];
  /** @type {[string, string, any][]} */
  const calls = [];
  /** @param {string} path @param {any} [o] */
  const api = async (path, o = {}) => {
    calls.push([o.method || "GET", path, o.body]);
    if (path.startsWith("/memory/sessions?")) {
      assert.match(path, /archived=only/);
      return { sessions: sessions.filter((s) => s.archived) };
    }
    if (path === "/memory/projects") return { projects };
    const chat = /^\/sessions\/([^/]+)\/settings$/.exec(path);
    if (chat) {
      const s = sessions.find((x) => x.id === decodeURIComponent(chat[1]));
      if (s) s.archived = o.body.patch.display.archived;
      return { ok: true };
    }
    const proj = /^\/memory\/projects\/([^/]+)\/archive$/.exec(path);
    if (proj) {
      const p = projects.find((x) => x.id === decodeURIComponent(proj[1]));
      if (p) p.archived = o.body.archived;
      return { ok: true };
    }
    throw new Error(`unscripted ${path}`);
  };
  return { sessions, projects, calls, api };
}

/** @param {any} body */
const rows = (body) => body.querySelectorAll(".arch-row").map((/** @type {any} */ r) => [r.querySelector(".settings-row-label").textContent, r.querySelector(".settings-row-desc").textContent]);

// (fails before: yes — HC-78: archived chats were seen only through the sidebar's filter, mixed with the rest)
test("each archived chat and project is listed with its words; a chat's title opens it", async () => {
  const a = archive();
  const body = /** @type {any} */ (doc.document.createElement("div"));
  doc.document.body.append(body);
  renderArchived(body, {}, { api: a.api });
  assert.equal(body.textContent, "Reading the archive…");
  await settle();
  assert.deepEqual(body.querySelectorAll(".nset-h").map((/** @type {any} */ x) => x.textContent), ["Chats", "Projects"]);
  assert.deepEqual(rows(body), [["Fix the tray", "filament"], ["old-site", "D:\\old-site · 3 chats"]]);
  assert.equal(body.querySelector(".arch-open").attrs.get("href"), "#/task/s1", "HC-126: the title is the chat's address");
  assert.ok(SECTIONS.findIndex((s) => s.id === "archived") === SECTIONS.findIndex((s) => s.id === "shortcuts") + 1, "under Basics, after Keyboard Shortcuts");
});

// (fails before: yes — HC-124)
test("Unarchive brings a chat or a project back: it leaves the list, the sidebar reads again, a toast says so", async () => {
  const a = archive();
  /** @type {string[]} */
  const toasts = [];
  let sidebar = 0;
  const body = /** @type {any} */ (doc.document.createElement("div"));
  doc.document.body.append(body);
  renderArchived(body, { onToast: (m) => toasts.push(m), onSessions: () => sidebar++ }, { api: a.api });
  await settle();
  body.querySelectorAll(".arch-row")[0].querySelector("button").dispatch("click");
  await settle();
  assert.deepEqual(a.calls.find(([m]) => m === "PATCH"), ["PATCH", "/sessions/s1/settings", { patch: { display: { archived: false } } }]);
  assert.deepEqual(rows(body), [["old-site", "D:\\old-site · 3 chats"]]);
  body.querySelector(".arch-row button").dispatch("click");
  await settle();
  assert.deepEqual(a.calls.find(([m]) => m === "POST"), ["POST", "/memory/projects/p1/archive", { archived: false }]);
  // (fails before: yes — r-itself, 11-12: an archived project runs nothing by itself, and the one page that lists what
  // is archived said neither that nor that bringing it back sets it going again)
  assert.deepEqual(toasts, ["chat unarchived — the sidebar lists it again", "project unarchived — the sidebar lists it and its chats again, and what runs by itself in it goes again"]);
  assert.equal(DESCRIPTIONS.archived, "The chats and projects you archived: nothing Filament starts by itself runs in one until you bring it back. Unarchive one and the sidebar lists it again; a chat's title opens it.");
  assert.equal(sidebar, 2);
  // (HC-125) Nothing archived any more.
  assert.deepEqual(body.querySelectorAll(".nset-h").map((/** @type {any} */ x) => x.textContent), ["Chats"]);
  assert.equal(body.querySelector(".nset-note").textContent, NOTHING_ARCHIVED);
});

// (fails before: yes — the answer's threads were never read: a chat brought back with the threads its Archive all
// archived with it said "chat unarchived" alone)
test("a chat brought back with the threads Archive all archived with it says so, by its name and how many", async () => {
  const a = archive();
  /** @type {string[]} */
  const toasts = [];
  /** The server's answer to Unarchive names the threads that came back with the chat. @param {string} path @param {any} [o] */
  const api = async (path, o = {}) => {
    const r = await a.api(path, o);
    return o.method === "PATCH" ? { ...r, threadsBack: ["t1", "t2"] } : r;
  };
  const body = /** @type {any} */ (doc.document.createElement("div"));
  doc.document.body.append(body);
  renderArchived(body, { onToast: (m) => toasts.push(m) }, { api });
  await settle();
  body.querySelectorAll(".arch-row")[0].querySelector("button").dispatch("click");
  await settle();
  assert.deepEqual(toasts, ["Fix the tray and its 2 threads are back — the sidebar lists them again"]);
});

// (fails before: yes — the answer's folders not made were never read: "chat unarchived — the sidebar lists it again")
test("a chat brought back whose folder git did not make again says so, where and why", async () => {
  const a = archive();
  /** @type {string[]} */
  const toasts = [];
  const notMade = [{ id: "c1", folder: "C:\\work\\app-thread-tray", branch: "thread/tray", error: "fatal: invalid reference: thread/tray" }];
  /** @param {string} path @param {any} [o] */
  const api = async (path, o = {}) => {
    const r = await a.api(path, o);
    return o.method === "PATCH" ? { ...r, foldersNotMade: notMade } : r;
  };
  const body = /** @type {any} */ (doc.document.createElement("div"));
  doc.document.body.append(body);
  renderArchived(body, { onToast: (m) => toasts.push(m) }, { api });
  await settle();
  body.querySelectorAll(".arch-row")[0].querySelector("button").dispatch("click");
  await settle();
  assert.deepEqual(toasts, ["Fix the tray is back, but git did not make a folder again — app-thread-tray on thread/tray (fatal: invalid reference: thread/tray): a message there tries again — the sidebar lists it again"]);
});

// (fails before: yes — X6's follow-up: an archived chat opened from Settings › Archived offered Archive in its header's
// menu, which had nothing left to do, and no way back but Settings)
test("an open archived chat's header menu offers Unarchive: it brings the chat back and says so, then offers Archive", async () => {
  const real = globalThis.fetch;
  /** @type {[string, string, any][]} */
  const asked = [];
  globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url, /** @type {any} */ init = {}) => {
    const method = init.method || "GET";
    asked.push([method, String(url), init.body ? JSON.parse(init.body) : null]);
    // What archiving would do (no threads to ask about), the archive done, and the chat brought back with its thread.
    const answer = /\/archive$/.test(String(url)) ? (method === "GET" ? { lead: { id: "s1", title: "Fix the tray" }, threads: [] } : { archived: ["s1"] }) : { ok: true, threadsBack: ["t1"] };
    return { ok: true, status: 200, json: async () => answer };
  });
  try {
    const { createHeader } = await import("../src/ui/harness/header.js");
    /** @type {string[]} */
    const toasts = [];
    let moved = 0;
    const noop = () => {};
    const hd = /** @type {any} */ (createHeader(/** @type {any} */ ({ onFork: noop, onReload: noop, onRenamed: noop, onArchived: () => void moved++, getChat: () => null, onToast: (/** @type {string} */ m) => toasts.push(m), platform: () => "win32", onOpenFolder: noop })));
    doc.document.body.append(hd.el);
    const chat = { chainId: "s1", archived: true };
    hd.setChat(chat);
    hd.titleEl.textContent = "Fix the tray";
    /** The chat menu's labels, the menu opened. */
    const items = () => {
      hd.el.querySelector(".c-title-btn").dispatch("keydown", { key: "Enter", preventDefault() {} });
      return /** @type {any[]} */ (doc.document.body.querySelectorAll(".zc-menu").at(-1)?.querySelectorAll(".zc-menu-item") || []);
    };
    // An item with no description is its label alone.
    const label = (/** @type {any} */ i) => i.querySelector(".zc-menu-label-line")?.textContent ?? i.textContent;
    const unarchive = items().find((i) => label(i) === "Unarchive");
    assert.ok(unarchive, "Unarchive in the menu of an archived chat");
    unarchive.dispatch("click");
    await settle();
    assert.deepEqual(asked.find(([m]) => m === "PATCH")?.slice(2), [{ patch: { display: { archived: false } } }]);
    assert.match(String(asked.find(([m]) => m === "PATCH")?.[1]), /\/sessions\/s1\/settings$/);
    assert.deepEqual([toasts.at(-1), moved, chat.archived], ["Fix the tray and its thread are back — the sidebar lists them again", 1, false]);
    const back = items();
    assert.deepEqual(back.map(label).filter((l) => /archive/i.test(String(l))), ["Archive"], "brought back: Archive again");
    // Archived again from the same menu: the chat holds it, and the menu offers Unarchive once more.
    back.find((i) => label(i) === "Archive").dispatch("click");
    await settle();
    assert.deepEqual([asked.at(-1)?.[0], chat.archived, moved], ["POST", true, 2]);
    assert.deepEqual(items().map(label).filter((l) => /archive/i.test(String(l))), ["Unarchive"]);
    // The page reads whether the chat shown is archived with its goal, as the server says it (GET /sessions/:id/goal).
    const app = readFileSync(new URL("../src/ui/harness/app.js", import.meta.url), "utf8");
    assert.match(app, /const truth = await apiShared\(`\/sessions\/\$\{encodeURIComponent\(chainId\)\}\/goal`[^\n]*\n[^]{0,400}?\n    chat\.archived = !!truth\?\.archived;\n/);
  } finally {
    globalThis.fetch = real;
  }
});

// (fails before: yes — the bug hunt of 10-30, the archived list's Low: the page read the newest 200 archived chats alone, so every one past them was on no page)
test("every archived chat is listed, past the first page of the list", async () => {
  const many = Array.from({ length: 450 }, (_, i) => ({ id: `a${i}`, title: `Chat ${i}`, projectName: "p", cwd: "H:\\p", when: "", archived: true }));
  /** @type {string[]} */
  const reads = [];
  const api = async (/** @type {string} */ path) => {
    if (path.startsWith("/memory/sessions?")) {
      reads.push(path);
      const q = new URLSearchParams(path.slice(path.indexOf("?") + 1));
      assert.deepEqual([q.get("kind"), q.get("archived")], ["interactive,fork", "only"]);
      const offset = Number(q.get("offset") || 0);
      return { sessions: many.slice(offset, offset + Number(q.get("limit") || 20)) };
    }
    if (path === "/memory/projects") return { projects: [] };
    throw new Error(`unscripted ${path}`);
  };
  const body = /** @type {any} */ (doc.document.createElement("div"));
  doc.document.body.append(body);
  renderArchived(body, {}, { api });
  await settle();
  const listed = rows(body);
  assert.equal(listed.length, 450);
  assert.deepEqual([listed[0], listed.at(-1)], [["Chat 0", "p"], ["Chat 449", "p"]]);
  assert.equal(reads.length, 3, "a page at a time");
});

test("the words under a row", () => {
  assert.equal(chatMeta({ cwd: "H:\\x", when: "" }), "H:\\x");
  assert.equal(chatMeta({}), "No project");
  assert.equal(projectMeta({ cwd: "D:\\a", chains: 1 }), "D:\\a · 1 chat");
  assert.equal(projectMeta({ chains: 0 }), "0 chats");
});

test("a failed read says so in place", async () => {
  const body = /** @type {any} */ (doc.document.createElement("div"));
  doc.document.body.append(body);
  renderArchived(body, {}, { api: async () => { throw new Error("the archive is off"); } });
  await settle();
  assert.equal(body.querySelector(".set-error").textContent, "The archive could not be read: the archive is off");
});

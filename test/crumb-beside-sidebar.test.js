// @ts-check
// The chat's crumb in the sidebar's top row while the sidebar shows (the owner's of 11-01: "on left side we have this
// empty space in collapse button and settings button ... when the side bar is open we move the git worktree related
// thing and chat menu ... over there but when side bar is collapsed or hidden we show that exactly the way they
// currently show ... when side bar is opened we move the tabs to the left as well and the reason being on macbook laptop
// we have this notch and dynamic island in the center that will get in the way"). The real shell, header and sidebar
// are drawn on the stub document.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stubDocument } from "./helpers/dom-stub.js";

const g = /** @type {any} */ (globalThis);
/** @type {ReturnType<typeof stubDocument>} */
let doc;
/** @type {Record<string, any>} */
const had = {};
const STUBS = {
  EventSource: class { addEventListener() {} close() {} },
  addEventListener: () => {},
  removeEventListener: () => {},
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  fetch: async () => ({ ok: true, status: 200, json: async () => ({ sessions: [], projects: [], runs: [] }) }),
};
before(() => {
  doc = stubDocument();
  for (const [k, v] of Object.entries(STUBS)) {
    had[k] = Object.prototype.hasOwnProperty.call(g, k) ? g[k] : undefined;
    g[k] = v;
  }
  const d = /** @type {any} */ (doc.document);
  d.addEventListener ||= () => {};
  d.removeEventListener ||= () => {};
});
after(() => {
  for (const k of Object.keys(STUBS)) {
    if (had[k] === undefined) delete g[k];
    else g[k] = had[k];
  }
  doc.restore();
});

/** The shell, a stand-in for the sidebar's room, and where the crumb stands. */
const drawn = async () => {
  const { createShell } = await import("../src/ui/harness/shell.js");
  const noop = () => {};
  const root = document.createElement("div");
  const shell = /** @type {any} */ (createShell(/** @type {any} */ (root), { onHeader: { onFork: noop, onReload: noop, onRenamed: noop, onArchived: noop, onToast: noop, getChat: () => null } }));
  doc.document.body.append(root);
  const slot = /** @type {any} */ (document.createElement("div"));
  shell.setCrumbSlot(slot);
  const left = shell.header.el.querySelector(".c-left");
  const crumb = shell.header.el.querySelector(".c-crumb") || slot.querySelector(".c-crumb");
  return { shell, slot, left, crumb: () => crumb };
};

// (fails before: yes — the crumb stood in the header whatever the sidebar did, the tabs centred in the room it left)
test("the sidebar shown: the crumb stands in its top row and the tabs at the header's left; hidden, both as before", async () => {
  const { shell, slot, left, crumb } = await drawn();
  // The stub's row measures nothing, so the window reads too narrow and the sidebar folds by itself: as folded.
  // A narrow page's ← stands before it, shown there alone (test/narrow-layout.test.js).
  assert.equal(left.children[0].className, "ghost icon hdr-back");
  assert.equal(left.children[1], crumb(), "folded: the crumb first in the header's left, as ever");
  assert.equal(shell.header.el.classList.contains("crumb-away"), false);
  shell.setSidebar(true);
  assert.equal(crumb().parentNode, slot, "shown: in the sidebar's top row");
  assert.ok(slot.contains(shell.titleEl) && slot.contains(shell.folderLeaf), "the one crumb moves, with its title and folder name");
  // …and the linked chats' chip after them (thread-ui.test.js), then a thread's pills (thread-head.test.js), each hidden
  // in a chat no thread links.
  assert.deepEqual(left.children.map((/** @type {any} */ c) => c.className), ["ghost icon hdr-back", "c-mid", "c-thread hidden", "c-run hidden"], "the header's left holds the tabs");
  assert.equal(shell.header.el.classList.contains("crumb-away"), true, "the tabs stand at its left (`.crumb-away`)");
  shell.setSidebar(false);
  assert.equal(left.children[1], crumb(), "hidden: back in the header, after ← and before the tabs");
  assert.equal(slot.children.length, 0);
  assert.equal(shell.header.el.classList.contains("crumb-away"), false);
});

// (fails before: yes — no crumb in the sidebar to keep from a screen)
test("under a full-frame screen the crumb in the sidebar is inert, as the header is; a chat menu open on it closes as it moves", async () => {
  const { shell, slot } = await drawn();
  shell.setSidebar(true);
  shell.setScreen(true);
  assert.equal(slot.inert, true);
  shell.setScreen(false);
  assert.equal(slot.inert, false);
  // The chat menu, opened on the name, with the crumb in the sidebar; the sidebar hidden (Ctrl+B) takes the crumb back.
  const name = /** @type {any} */ (shell.titleEl).parentNode;
  name.dispatch("click", { detail: 0 });
  assert.ok(doc.document.body.querySelector(".zc-menu"), "the chat menu is open");
  shell.setSidebar(false);
  assert.equal(doc.document.body.querySelector(".zc-menu"), null, "closed with the move, never left where the name was");
});

// (fails before: yes — the room between Hide and Settings was an empty spacer)
test("the sidebar's top row: Hide, the room for the crumb, Settings; the page hands that room to the shell", async () => {
  const { createSidebar } = await import("../src/ui/harness/sidebar.js");
  const host = /** @type {any} */ (document.createElement("div"));
  const sb = /** @type {any} */ (createSidebar(host, /** @type {any} */ ({ onNew() {}, onSettings() {}, onHide() {}, onSelectChat() {}, onOpen() {}, onChanged() {} })));
  const top = host.querySelector(".sess-top");
  assert.deepEqual(top.children.map((/** @type {any} */ c) => c.getAttribute("aria-label") || c.className), ["Hide sidebar", "sess-top-crumb", "Settings"]);
  assert.equal(sb.crumbSlot, top.children[1]);
  const app = readFileSync("src/ui/harness/app.js", "utf8");
  // (The desk's guest is made between, once the bar is: lib/desk-guest.js.)
  assert.match(app, /\}, shell\.collapsedRail\);[\s\S]{0,1600}?shell\.setCrumbSlot\(sidebar\.crumbSlot\);/);
  const css = readFileSync("src/ui/harness.css", "utf8");
  assert.match(css, /\.sess-top-crumb \{ position: relative; flex: 1 1 auto; min-width: 0; display: flex; align-items: center; \}/, "it takes the row's room, cut as it needs");
  // Unseen under a screen, and while another machine's chat stands over the column (shell.js `setGuest`).
  assert.match(css, /\.app-shell\.screen-up \.sess-top-crumb, \.app-shell\.guest-up \.sess-top-crumb \{ visibility: hidden; \}/);
  assert.match(css, /\.c-bar\.crumb-away \.c-mid \{ justify-content: flex-start; \}/);
  // The shell moves it whenever it paints the sidebar's state: the folded rail and a hidden bar are one there.
  // A Mac's window buttons at that row's left end keep it in the header (the owner's of 11-08), painted again as they show.
  const shell = readFileSync("src/ui/harness/shell.js", "utf8");
  // Compact, the sidebar is the chats' page and the crumb the chat page's header's (test/narrow-layout.test.js).
  assert.match(shell, /const sideHidden = chatOnly \|\| \(compact \? !listUp : !userOpen \|\| autoCollapsed\);[\s\S]*?header\.crumbIn\(sideHidden \|\| compact \|\| lightsAtLeft\(\) \? null : crumbSlot\);/);
  assert.match(shell, /function lightsAtLeft\(\) \{\n\s*return document\.documentElement\.classList\.contains\("app-frame-left"\);/);
  assert.match(shell, /onShown: \(\) => \{\n(?:\s*\/\/[^\n]*\n)?\s*paintLayout\(\);\n\s*if \(titleBar\) return;/);
});

// (fails before: yes — the review of 11-01, then the drive: in the sidebar's row the folder chip, held near half the
// row, laid its 180 px field out past its box, over the chat's name; and the tabs, alone at the header's left, lost
// their words at the widths that made room for the crumb beside them)
test("the breadcrumb stays in the sidebar's row, and the header's tabs use the space it frees", () => {
  const css = readFileSync("src/ui/harness.css", "utf8");
  assert.match(css, /\.sess-top-crumb \{ position: relative; flex: 1 1 auto; min-width: 0; display: flex; align-items: center; \}/);
  assert.doesNotMatch(css, /\.ws-chip:focus-within/, "the folder has no editing overlay");
  const views = readFileSync("src/ui/harness/views/views.css", "utf8");
  // Beside the crumb, as before — the rules as weighty as they were, so a tab popped out on top keeps its own padding.
  assert.match(views, /@container hdr-left \(max-width: 600px\) \{\n\s*:where\(\.c-bar:not\(\.crumb-away\)\) \.view-tab:not\(\.is-on\) \.view-tab-label \{ display: none; \}\n\s*:where\(\.c-bar:not\(\.crumb-away\)\) \.view-tab:not\(\.is-on\) \{ padding: 0 10px; \}\n\}/);
  assert.match(views, /@container hdr-left \(max-width: 440px\) \{\n\s*:where\(\.c-bar:not\(\.crumb-away\)\) \.view-tab-label \{ display: none; \}\n\s*:where\(\.c-bar:not\(\.crumb-away\)\) \.view-tab \{ padding: 0 10px; \}\n\}/);
  // Alone, the crumb's 220 px are theirs.
  assert.match(views, /@container hdr-left \(max-width: 380px\) \{\n\s*:where\(\.c-bar\.crumb-away\) \.view-tab:not\(\.is-on\) \.view-tab-label \{ display: none; \}\n\s*:where\(\.c-bar\.crumb-away\) \.view-tab:not\(\.is-on\) \{ padding: 0 10px; \}\n\}/);
  assert.match(views, /@container hdr-left \(max-width: 220px\) \{\n\s*:where\(\.c-bar\.crumb-away\) \.view-tab-label \{ display: none; \}\n\s*:where\(\.c-bar\.crumb-away\) \.view-tab \{ padding: 0 10px; \}\n\}/);
});

// (fails before: yes — the screens' pass of 12-02: at the left bar's usual width a thread's "Thread" tag after its name cut
// the name to "Owner …", though the header's chip says "Thread of …" all the same)
test("in the sidebar's row a thread's tag gives way to its name where the row is narrow", () => {
  const css = readFileSync("src/ui/harness.css", "utf8");
  assert.match(css, /\.sess-top-crumb \{ container: top-crumb \/ inline-size; \}/);
  assert.match(css, /@container top-crumb \(max-width: 320px\) \{ \.c-thread-tag \{ display: none; \} \}/);
  // The header's own crumb keeps it: the rule is the sidebar row's alone.
  assert.doesNotMatch(css, /^\.c-thread-tag \{[^}]*display: none/m);
});

// (fails before: yes — clicking the breadcrumb unfolded an editable field over the chat title)
test("the folder breadcrumb only displays the folder, and its hover card still shows the path", async () => {
  const { shell, crumb } = await drawn();
  const chip = crumb().querySelector(".ws-chip");
  const card = () => doc.document.body.querySelector(".ws-card");
  shell.folderIn.value = "H:\\app";
  assert.equal(chip.tagName.toLowerCase(), "span");
  assert.equal(chip.querySelector("input"), null);
  assert.equal(chip.querySelector("datalist"), null);
  chip.dispatch("click");
  assert.equal(card(), null, "clicking does not open an editor or a menu");
  chip.dispatch("pointerenter");
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(card()?.querySelector(".ws-path")?.textContent, "H:\\app");
  chip.dispatch("pointerleave");
  assert.equal(card(), null);
});

test("dragging beyond the minimum hides the sidebar on release and keeps its previous width", async (t) => {
  const kept = new Map();
  t.mock.method(g.localStorage, "getItem", (/** @type {string} */ key) => kept.get(key) ?? null);
  t.mock.method(g.localStorage, "setItem", (/** @type {string} */ key, /** @type {string} */ value) => kept.set(key, value));
  const { shell } = await drawn();
  shell.setSidebar(true);
  const grip = shell.root.querySelector(".side-gutter").querySelector(".zc-resize");
  /** @param {string} type @param {number} x */
  const send = (type, x, pointerId = 1) => grip.dispatch("pointer" + type, { pointerId, clientX: x, button: 0 });
  send("down", 264);
  send("move", 390);
  send("up", 390);
  assert.equal(shell.sidebarHost.style.width, "390px");
  for (const end of ["cancel", "up"]) {
    send("down", 390);
    send("move", 154);
    send("up", 154, 2);
    assert.equal(shell.sidebarOpen, true);
    send(end, 154);
    assert.equal(shell.sidebarOpen, end === "cancel");
    assert.equal(kept.get("filament.harness.sidebar.width"), "390");
  }
  const restored = (await drawn()).shell;
  assert.equal(restored.sidebarOpen, false);
  const width = g.window.innerWidth;
  try {
    g.window.innerWidth = 720;
    restored.setSidebar(true);
    assert.equal(restored.sidebarHost.style.width, "360px", "a narrower window caps the restored width");
    assert.equal(kept.get("filament.harness.sidebar.width"), "390");
    restored.setSidebar(false);
  } finally {
    g.window.innerWidth = width;
  }
  restored.setSidebar(true);
  assert.equal(restored.sidebarHost.style.width, "390px");
  const next = restored.root.querySelector(".side-gutter").querySelector(".zc-resize");
  next.dispatch("keydown", { key: "Home" });
  assert.equal(restored.sidebarOpen, true);
  assert.equal(restored.sidebarHost.style.width, "264px");
  next.dispatch("pointerdown", { pointerId: 3, button: 0, clientX: 264 });
  next.dispatch("pointermove", { pointerId: 3, clientX: 108 });
  next.dispatch("pointermove", { pointerId: 3, clientX: 258 });
  next.dispatch("pointerup", { pointerId: 3, clientX: 258 });
  assert.equal(restored.sidebarOpen, true);
  assert.equal(kept.get("filament.harness.sidebar.width"), "264");
});

// (fails before: yes — X10: the press read the server's pin and sent its opposite, whatever the page had offered, and
// drew what it sent)
test("pinning sends the opposite of what the page shows and stays with the chat selected as it was pressed, even when another chat opens", async (t) => {
  const { shell } = await drawn();
  const header = shell.header;
  const writes = /** @type {any[]} */ ([]);
  const held = Promise.withResolvers();
  const sent = Promise.withResolvers();
  t.mock.method(g, "fetch", async (/** @type {string} */ url, /** @type {any} */ init) => {
    const pinned = init?.method === "PATCH" ? JSON.parse(init.body).patch.display.pinned : null;
    if (init?.method === "PATCH") writes.push([url, pinned]);
    if (url.endsWith("/sessions/first/settings")) {
      sent.resolve(true);
      await held.promise;
    }
    return { ok: true, status: 200, json: async () => ({ flat: { "display.pinned": pinned } }) };
  });
  const first = { chainId: "first", pinned: false, pinChangedAt: 0 };
  const second = { chainId: "second", pinned: true };
  header.setChat(first);
  const pin = header.togglePinned();
  await sent.promise;
  header.setChat(second);
  held.resolve(true);
  await pin;
  await header.togglePinned();
  assert.deepEqual(writes, [["/api/sessions/first/settings", true], ["/api/sessions/second/settings", false]]);
  header.setChat(first);
  assert.deepEqual([first.pinned, second.pinned], [true, false], "the cached chats reflect the writes on return");
  assert.ok(first.pinChangedAt > 0);
});

// (fails before: yes — X10: the page said Pinned and drew the chat pinned after a write the server answered with it
// unpinned)
test("a pin is drawn as the server answers it, never as the page sent it", async (t) => {
  const { shell } = await drawn();
  const header = shell.header;
  t.mock.method(g, "fetch", async () => ({ ok: true, status: 200, json: async () => ({ pinned: false, flat: { "display.pinned": false } }) }));
  const chat = { chainId: "kept", pinned: false, pinChangedAt: 0 };
  header.setChat(chat);
  await header.togglePinned();
  assert.equal(chat.pinned, false, "the server's answer: still unpinned");
});

test("without saved preferences the sidebar still fits and keeps the preferred width", async () => {
  const { shell } = await drawn();
  const width = g.window.innerWidth;
  try {
    shell.setSidebar(true);
    const grip = shell.root.querySelector(".side-gutter").querySelector(".zc-resize");
    grip.dispatch("keydown", { key: "End" });
    const wide = shell.sidebarHost.style.width;
    shell.setSidebar(false);
    g.window.innerWidth = 800;
    shell.setSidebar(true);
    assert.equal(shell.sidebarHost.style.width, "400px");
    shell.setSidebar(false);
    g.window.innerWidth = width;
    shell.setSidebar(true);
    assert.equal(shell.sidebarHost.style.width, wide);
  } finally {
    g.window.innerWidth = width;
  }
});

// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { stubDocument, stubFocus } from "./helpers/dom-stub.js";
import { until } from "./helpers/wait.js";

/** @param {import("node:test").TestContext} t */
async function bar(t, now = false) {
  const doc = stubDocument();
  const unfocus = stubFocus();
  window.setTimeout = /** @type {any} */ (() => 0);
  const g = /** @type {any} */ (globalThis);
  const body = /** @type {any} */ (document.body);
  const home = { id: "p1", name: "Home", cwd: "/home" };
  const dest = { id: "p2", name: "Next", cwd: "/next" };
  const projects = /** @type {any[]} */ ([home, dest, { id: "none", name: "None" }, { id: "gone", archived: true, name: "Gone", cwd: "/gone" }]);
  const chat = { id: "c1", title: "First chat", native: true, project: home.id, cwd: home.cwd, when: new Date().toISOString() };
  /** @type {any[]} */
  const sessions = [chat, { ...chat, id: "c2", title: "Other chat", pinned: true }];
  /** @type {any[]} */
  const calls = [], moved = [], opened = [];
  let release = () => {};
  const firstPreview = new Promise((resolve) => { release = () => resolve(null); });
  let reply = () => {};
  const pendingReply = new Promise((resolve) => { reply = () => resolve(null); });
  const holds = { draws: 0, first: false, pending: false, fail: false, list: false, reread: false, reply: false, review: false, reset: /** @type {string[]} */ ([]), release, answer: reply };
  const requests = /** @type {string[]} */ ([]);
  const mocks = {
    EventSource: class { addEventListener() {} close() {} },
    addEventListener() {}, removeEventListener() {},
    HTMLElement: body.constructor,
    requestAnimationFrame: (/** @type {Function} */ fn) => fn(0),
    CSS: { escape: String },
    localStorage: { getItem: (/** @type {string} */ k) => k === "harness.sidebar.nowOpen" && !now ? "0" : null, setItem() {}, removeItem() {} },
    fetch: async (/** @type {string} */ url, /** @type {any} */ init) => {
      let out = {};
      if (url.includes("/attach") || url.includes("/child")) {
        const b = JSON.parse(init.body);
        const row = sessions.find((s) => url.includes("/" + s.id + "/"));
        calls.push({ [url.includes("/attach") ? "attach" : "child"]: row.id, ...b });
        if (url.includes("/attach")) {
          out = { id: row.id, lead: b.lead, from: row.threadOf || null };
          row.threadOf = b.lead;
        } else {
          const made = { ...chat, id: "c9", title: b.title || "", project: row.project, cwd: row.cwd, threadOf: row.id, pinned: false };
          sessions.push(made);
          out = { ok: true, thread: { id: "c9", title: b.title, model: "m", effort: null, folder: row.cwd }, told: b.tell };
        }
      } else if (url.includes("/move")) {
        const b = JSON.parse(init.body);
        calls.push(b);
        if (holds.fail && !b.preview) return { ok: false, status: 409, json: async () => ({ error: "Open a fresh preview." }) };
        if (holds.first && calls.length === 1) await firstPreview;
        const row = sessions.find((s) => url.includes("/" + s.id + "/move"));
        const target = b.undo ? home : b.outside ? { id: "noneHere", name: "No Project", cwd: "/app/Everything" } : dest;
        out = { id: row.id, from: row.project, fromName: row.projectName || "Home", fromCwd: row.cwd, to: target.id,
          name: target.name, cwd: target.cwd, resolvedCwd: target.cwd, make: !!b.outside, items: 1,
          memories: [{ id: 5, kind: "fact", text: "Uses parcels." }], reset: b.undo ? (holds.review ? ["loop.rules"] : []) : holds.reset,
          fromResolvedCwd: row.cwd, fromPermissions: "edit", permissions: holds.review ? "auto" : "edit",
          originalReset: b.undo ? holds.reset : undefined,
          version: "checked", undo: b.preview ? b.undo : b.undo || b.lead ? null : "receipt",
          ...(b.lead ? { lead: { id: b.lead, title: "Lead there" }, leaves: row.threadOf || null, ...(b.preview ? {} : { relinked: { id: row.id, lead: b.lead, from: null } }) } : {}) };
        if (!b.preview) Object.assign(row, { project: target.id, projectName: target.name, cwd: target.cwd, projectMove: b.undo || b.lead ? null : "receipt", ...(b.lead ? { threadOf: b.lead } : {}) });
        if (b.outside && !b.preview && !projects.some((p) => p.outside)) projects.push({ ...target, name: "Everything", outside: true });
        if (holds.reply && !b.preview) await pendingReply;
      } else {
        out = { sessions: url.includes("kind=team") ? [] : structuredClone(sessions), projects: structuredClone(projects), runs: [] };
        if (url.includes("/memory/sessions?") && !url.includes("kind=team")) {
          requests.push(url);
          if (holds.list) await firstPreview;
          else if (holds.reread) await pendingReply;
        }
      }
      return { ok: true, status: 200, json: async () => out };
    },
  };
  const had = Object.fromEntries(Object.keys(mocks).map((k) => [k, g[k]]));
  Object.assign(g, mocks);
  t.after(() => {
    for (const [key, value] of Object.entries(had)) {
      if (value === undefined) delete g[key];
      else g[key] = value;
    }
    unfocus();
    doc.restore();
  });
  const { createSidebar } = await import("../src/ui/harness/sidebar.js");
  const host = /** @type {any} */ (document.createElement("div"));
  body.append(host);
  const sb = createSidebar(host, /** @type {any} */ ({
    onNew() {}, onSettings() {}, onHide() {}, onSelectChat() {}, onOpen: (/** @type {any} */ x) => opened.push(x.id), onChanged() { holds.draws++; },
    movePending: () => holds.pending,
    onProjectMove: (/** @type {any} */ r) => moved.push(r),
  }));
  await sb.load();
  const row = (id = "c1") => host.querySelector('.sess-row[data-chain="' + id + '"]');
  const item = (/** @type {string} */ label) => [...body.querySelectorAll('[role="menuitem"], button')].find((b) => b.textContent === label);
  const drag = (id = "c1") => {
    const scroller = host.querySelector(".sess-scroll");
    const types = /** @type {string[]} */ ([]);
    const dataTransfer = { types, setData: (/** @type {string} */ type) => types.push(type) };
    const src = row(id);
    src.dispatch("dragstart", { dataTransfer });
    return (/** @type {any} */ target) => {
      assert.ok(target);
      let accepted = false;
      const ev = { target, dataTransfer, preventDefault: () => { accepted = true; } };
      scroller.dispatch("dragover", ev);
      if (accepted) scroller.dispatch("drop", ev);
      src.dispatch("dragend");
      return accepted;
    };
  };
  return { sb, host, body, chat, sessions, row, item, calls, moved, opened, projects, drag, holds, requests };
}

function choose(value = "") {
  const select = /** @type {any} */ (document.querySelector(".move-project select"));
  select.value = value;
  select.dispatch("change");
}

test("a desktop review link opens a current preview only for the named chat, source and receipt", async (t) => {
  const { sb, body, calls, item, moved } = await bar(t);
  const { inline } = await import("../src/ui/harness/lib/md-stream.js");
  const { chatLinks } = await import("../src/ui/harness/lib/chat-open.js");
  chatLinks(body, { reviewMove: sb.reviewMove });
  const click = (/** @type {string} */ link) => {
    const html = inline(link);
    const match = /data-chat-move="([^"]+)"/.exec(html);
    assert.ok(match, html);
    const button = document.createElement("button");
    button.setAttribute("data-chat-move", match[1]);
    body.dispatch("click", { button: 0, target: button });
  };
  for (const text of ["`[Review move](move:c1/p1/to-p2)`", "[Approve](move:c1/p1/to-p2)", "[Review move](move:c1/p1/to-../p2)"])
    assert.doesNotMatch(inline(text), /data-chat-move/);
  click("[Review move](move:c1/p2/to-p1)");
  click("[Review move](move:c1/p1/to-gone)");
  assert.equal(calls.length, 0);
  click("[Review move](move:c1/p1/outside)");
  await until(() => item("Move chat")?.disabled === false, "No Project preview");
  item("Cancel").click();
  click("[Review move](move:c1/p1/to-p2)");
  await until(() => item("Move chat")?.disabled === false, "destination preview");
  assert.deepEqual(calls, [{ outside: true, preview: true }, { to: "p2", preview: true }]);
  assert.equal(moved.length, 0);
  item("Move chat").click();
  await until(() => moved.length === 1, "desktop confirmation");
  click("[Review Undo](move:c1/p2/undo-stale)");
  click("[Review move](move:c1/p1/outside)");
  assert.equal(calls.length, 3);
  click("[Review Undo](move:c1/p2/undo-receipt)");
  await until(() => item("Undo move")?.disabled === false, "review Undo");
  assert.deepEqual(calls[3], { undo: "receipt", preview: true });
  assert.equal(moved.length, 1);
  item("Cancel").click();
});

test("a review link can name a chat beyond the visible page without replacing a sidebar search", async (t) => {
  const { sb, chat, sessions, calls, item, requests, row } = await bar(t);
  await sb.load("First chat");
  sessions.push({ ...chat, id: "older", title: "Website layout" });
  await sb.reviewMove("older/p1/to-p2");
  assert.ok(requests.at(-1)?.includes("ids=older"));
  assert.equal(row("older"), null);
  await until(() => item("Move chat")?.disabled === false, "older chat preview");
  assert.deepEqual(calls, [{ to: "p2", preview: true }]);
  item("Cancel").click();
});

test("the keyboard opens a neutral project chooser with No Project last, and Cancel leaves the chat alone", async (t) => {
  const { row, body, calls, item } = await bar(t);
  const chat = row();
  assert.ok(chat);
  chat.focus();
  chat.dispatch("keydown", { key: "F10", shiftKey: true });
  const move = item("Move to project…");
  assert.ok(move, body.textContent);
  move.click();
  const chooser = body.querySelector(".move-project select");
  assert.equal(document.activeElement, chooser);
  assert.deepEqual([...chooser.children].map((p) => p.textContent), ["Choose a project", "Next", "No Project"]);
  assert.equal(item("Move chat").disabled, true);
  assert.equal(calls.length, 0);
  choose();
  await until(() => calls.length === 1, "No Project preview");
  assert.deepEqual(calls, [{ outside: true, preview: true }]);
  item("Cancel").click();
  assert.equal(document.activeElement, chat);
  assert.equal(calls.length, 1);
});

// (fails before: yes — a project had no drop target or shared confirmation)
test("dropping a pinned chat on a folded project shows its folder, settings and memories, then offers Undo", async (t) => {
  const { body, host, calls, moved, row, drag, item, holds } = await bar(t);
  holds.reset = ["loop.rules"];
  const group = host.querySelector('[data-project="p2"]');
  group.open = false;
  group.dispatch("toggle");
  const scroller = host.querySelector(".sess-scroll");
  scroller.scrollTop = 41;
  assert.ok(drag("c2")(group.querySelector(".proj")));
  await until(() => item("Move chat")?.disabled === false, "ready");
  assert.deepEqual(calls, [{ to: "p2", preview: true }]);
  const text = body.querySelector(".move-details").textContent;
  for (const term of ["/next", "loop.rules", "Uses parcels.", "Files and changes stay", "/home", "1 memory", "Edit"]) assert.ok(text.includes(term), text);
  item("Move chat").click();
  await until(() => moved.length && row("c2")?.classList.contains("pinned") && item("Undo"), "moved");
  assert.deepEqual(calls[1], { to: "p2", version: "checked" });
  assert.equal(moved[0].id, "c2");
  assert.ok(row("c2").hasAttribute("data-just-moved"));
  assert.match(body.textContent, /Moved to Next\. 1 memory went with it\. Files stayed in \/home/);
  assert.equal(scroller.scrollTop, 41);
  assert.equal(host.querySelector('[data-project="p2"]').open, false);
  await until(() => row("c2").querySelector(".chat-more"), "pinned menu");
  row("c2").querySelector(".chat-more").click();
  const undo = item("Undo move…");
  assert.ok(undo);
  undo.click();
  await until(() => item("Undo move")?.disabled === false, "return preview");
  assert.deepEqual(calls[2], { undo: "receipt", preview: true });
  assert.match(body.querySelector(".move-details").textContent, /\/home/);
  assert.match(body.querySelector(".move-details").textContent, /original move.*loop.rules/);
  item("Undo move").click();
  await until(() => moved.length === 2, "returned");
  assert.deepEqual(calls[3], { undo: "receipt" });
  assert.equal(moved[1].to, "p1");
});

// (fails before: yes — No Project could be absent, and there was no guarded chat drag)
test("only a chat drag can choose a different project, including No Project before first use", async (t) => {
  const { calls, row, drag, host, item, sessions, sb } = await bar(t);
  let swallowed = false;
  const target = host.querySelector('[data-project="p2"]').querySelector("summary");
  for (const type of ["Files", "application/x-project"]) {
    host.querySelector(".sess-scroll").dispatch("dragover", {
      target, dataTransfer: { types: [type] }, preventDefault: () => { swallowed = true; },
    });
    assert.equal(swallowed, false);
  }
  assert.equal(drag()(host.querySelector('[data-project="p1"]').querySelector("summary")), false);
  assert.equal(calls.length, 0);
  assert.ok(drag()(host.querySelector(".project-drops").lastElementChild));
  await until(() => calls.length, "preview");
  assert.deepEqual(calls, [{ outside: true, preview: true }]);
  item("Cancel").click();
  sessions[0].threads = 1;
  sessions[1].threadOf = "c1";
  await sb.load();
  // A lead moves to no project with its threads; it is still dragged, onto a chat of its project (the owner's of 12-19).
  assert.equal(row().getAttribute("draggable"), "true");
  assert.equal(drag()(host.querySelector('[data-project="p2"]').querySelector("summary")), false);
  assert.ok(host.querySelector(".project-drops").classList.contains("hidden"), "no project to drop it on");
  row().dispatch("contextmenu");
  assert.equal(item("Move to project…"), undefined);
});

// (fails before: yes — the owner's of 12-19, "i should be able to drag another threads into any other thread which will
// just make it a child of that thread": a row took no chat)
test("a chat dragged over another's row: the row says whether it becomes its thread and why not; dropped, it is one, its lead's threads open", async (t) => {
  const { host, calls, row, drag, sessions, sb } = await bar(t);
  sessions.push({ ...sessions[0], id: "c3", title: "Their chat", fromAgents: { name: "Box" } });
  // Unread, a thread stands under its lead rather than behind its finished line.
  sessions[0].unread = true;
  await sb.load();
  /** The marks a dragover on a row leaves, the drag still on. @param {string} id @param {string} over */
  const marks = (id, over) => {
    const types = /** @type {string[]} */ ([]);
    const dataTransfer = { types, setData: (/** @type {string} */ type) => types.push(type) };
    row(id).dispatch("dragstart", { dataTransfer });
    let accepted = false;
    host.querySelector(".sess-scroll").dispatch("dragover", { target: row(over), dataTransfer, preventDefault: () => { accepted = true; } });
    const said = [accepted, row(over).getAttribute("data-drop"), row(over).getAttribute("data-drop-why")];
    row(id).dispatch("dragend");
    assert.equal(row(over).hasAttribute("data-drop"), false, "the mark goes with the drag");
    return said;
  };
  assert.deepEqual(marks("c2", "c1"), [true, "ok", null]);
  assert.deepEqual(marks("c2", "c3"), [false, "no", "not under a chat of another machine's agents"]);
  // Onto the pinned chat: under it in Pinned, its threads opened to show it.
  assert.ok(drag("c1")(row("c2")));
  await until(() => calls.length, "attached");
  assert.deepEqual(calls, [{ attach: "c1", lead: "c2" }]);
  await until(() => row("c1")?.classList.contains("is-thread"), "drawn under its lead, its threads open");
});

// (fails before: yes — as above: "if i am moving a threads from another project first it will move that from the
// project to targer project and then make it as a child of target thread")
test("a chat dropped on a chat of another project: the move's preview names the lead, and the move makes it the thread", async (t) => {
  const { calls, row, drag, sessions, sb, item, body, moved } = await bar(t);
  sessions.push({ ...sessions[0], id: "c3", title: "Lead there", project: "p2", cwd: "/next" });
  await sb.load();
  assert.ok(drag("c1")(row("c3")));
  await until(() => item("Move and make a thread")?.disabled === false, "ready");
  assert.deepEqual(calls, [{ to: "p2", lead: "c3", preview: true }]);
  assert.equal(body.querySelector(".move-project select"), null, "its project is its lead's");
  assert.match(body.querySelector(".move-details").textContent, /BecomesA thread of Lead there. No Undo: a thread moves with its lead./);
  item("Move and make a thread").click();
  await until(() => moved.length, "moved");
  assert.deepEqual(calls[1], { to: "p2", lead: "c3", version: "checked" });
  assert.match(body.textContent, /Moved to Next and made a thread of Lead there. 1 memory went with it./);
  assert.equal(item("Undo"), undefined, "no Undo");
});

// (fails before: yes — the owner's of 12-19, "right click on a thread and also create a child thread … an option about
// informing the main thread", off by default)
test("New child thread… asks its name and whether to tell its lead, unticked; made, the thread opens", async (t) => {
  const { calls, row, item, body, opened } = await bar(t);
  row("c1").dispatch("contextmenu");
  [...body.querySelectorAll(".zc-menu-item")].find((/** @type {any} */ i) => i.querySelector(".zc-menu-label-line")?.textContent === "New child thread…").click();
  const box = body.querySelector(".child-thread .child-tell-box");
  assert.equal(box.checked, false, "off by default");
  assert.match(body.querySelector(".child-thread .child-tell").textContent, /^Tell “First chat” it started, with its id$/);
  body.querySelector(".child-thread .zc-input").value = "By hand";
  box.checked = true;
  item("Create").click();
  await until(() => opened.length, "opened");
  assert.deepEqual([calls, opened], [[{ child: "c1", title: "By hand", tell: true }], ["c9"]]);
  assert.equal(body.querySelector(".child-thread"), null, "the sheet closed");
});

// (fails before: yes — no move preview could be cancelled or superseded)
test("changing the selection ignores a late preview, and a send queued meanwhile blocks confirmation", async (t) => {
  const { calls, row, holds, item, body } = await bar(t);
  holds.first = true;
  row().dispatch("contextmenu");
  item("Move to project…").click();
  choose();
  const chooser = body.querySelector(".move-project select");
  chooser.value = "p2";
  chooser.dispatch("change");
  await until(() => item("Move chat")?.disabled === false, "second preview");
  holds.release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(body.querySelector(".move-details").textContent, /\/next/);
  holds.pending = true;
  item("Move chat").click();
  assert.match(body.querySelector(".move-details").textContent, /message is waiting/);
  assert.equal(calls.length, 2);
  item("Cancel").click();
});

// (fails before: a retry required changing the selection, impossible for Undo or a single destination)
test("a failed move offers a fresh preview without resubmitting, and Cancel ignores its late answer", async (t) => {
  const { row, calls, holds, moved, body, item } = await bar(t);
  holds.fail = true;
  row().querySelector(".chat-more").click();
  item("Move to project…").click();
  choose();
  await until(() => item("Move chat")?.disabled === false, "ready");
  item("Move chat").click();
  await until(() => body.querySelector(".move-details").textContent.includes("Open a fresh preview."), "refused");
  assert.equal(item("Move chat").disabled, true);
  assert.ok(item("Refresh preview"), body.querySelector(".move-details").textContent);
  holds.fail = false;
  item("Refresh preview").click();
  await until(() => item("Move chat")?.disabled === false, "ready again");
  assert.deepEqual(calls, [{ outside: true, preview: true }, { outside: true, version: "checked" }, { outside: true, preview: true }]);
  assert.deepEqual(moved, []);
  item("Cancel").click();
  holds.first = true;
  calls.length = 0;
  row().dispatch("keydown", { key: "ContextMenu" });
  item("Move to project…").click();
  choose();
  item("Cancel").click();
  holds.release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(item("Move chat"), undefined);
  assert.equal(calls.length, 1);
});

// (fails before: a drag with no dragend left another set of targets and Choose project selected No Project)
test("restarting a lost drag clears the old targets and Choose project opens a project", async (t) => {
  const { drag, host, row, calls, item } = await bar(t);
  const strip = host.querySelector(".project-drops");
  drag();
  const drop = drag();
  assert.equal(strip.children.length, 2);
  assert.ok(drop(strip.firstElementChild));
  assert.equal(calls.length, 0);
  choose("p2");
  await until(() => calls.length, "project preview");
  assert.deepEqual(calls[0], { to: "p2", preview: true });
  item("Cancel").click();
  drag();
  row().dispatch("dragend");
  assert.equal(strip.children.length, 0);
  assert.ok(strip.classList.contains("hidden"));
});

// (fails before: the first read to start could write last, and a move cleared the search)
test("an old list cannot undo the visible move and a filtered list keeps its query", async (t) => {
  const { sb, holds, requests, sessions, row, item, host, moved } = await bar(t);
  holds.list = true;
  const before = requests.length;
  const stale = sb.load();
  await until(() => requests.length > before, "old read out");
  holds.list = false;
  sessions[0].project = "p2";
  sessions[0].cwd = "/next";
  await sb.load();
  holds.release();
  await stale;
  assert.ok(host.querySelector('[data-project="p2"]').contains(row()));
  await sb.load("First chat");
  row().dispatch("contextmenu");
  item("Move to project…").click();
  choose();
  await until(() => item("Move chat")?.disabled === false, "can move");
  item("Move chat").click();
  await until(() => moved.length && requests.length > before + 3, "filtered read after move");
  assert.match(requests.at(-1) || "", /q=First%20chat/);
});

// (fails before: the chat in Now had no keyboard move and its project chip would stay behind)
test("a chat in Now can move and undo without losing its place or appearing twice", async (t) => {
  const { host, row, sb, sessions, item, moved, calls } = await bar(t, true);
  sessions[0].unread = true;
  sessions[0].projectName = "Home";
  await sb.load();
  const current = () => host.querySelector('.now-row[data-chain="c1"]');
  assert.equal(current()?.querySelector(".now-proj")?.textContent, "Home");
  assert.ok(!row());
  current().dispatch("keydown", { key: "ContextMenu" });
  item("Move to project…").click();
  const chooser = document.querySelector(".move-project select");
  /** @type {any} */ (chooser).value = "p2";
  /** @type {any} */ (chooser).dispatch("change");
  await until(() => item("Move chat")?.disabled === false, "ready");
  item("Move chat").click();
  await until(() => moved.length && current()?.querySelector(".now-proj")?.textContent === "Next", "moved chip");
  assert.ok(!row());
  const undo = item("Undo");
  undo.click();
  undo.click();
  await until(() => moved.length === 2 && current()?.querySelector(".now-proj")?.textContent === "Home", "returned chip");
  assert.deepEqual(calls.slice(2), [{ undo: "receipt", preview: true }, { undo: "receipt" }]);
  assert.ok(!row());
});

test("Undo asks for review before changing settings and a message waiting still blocks it", async (t) => {
  const { row, item, calls, moved, holds, body } = await bar(t);
  row().dispatch("contextmenu");
  item("Move to project…").click();
  choose("p2");
  await until(() => item("Move chat")?.disabled === false, "ready");
  item("Move chat").click();
  await until(() => moved.length === 1, "moved");
  holds.review = true;
  item("Undo").click();
  await until(() => item("Undo move")?.disabled === false, "needs review");
  assert.match(body.querySelector(".move-details").textContent, /changes from Edit automatically to Full access.*loop.rules/);
  assert.equal(body.querySelector(".move-warn").textContent, "Full access");
  assert.ok(calls.slice(2).every((b) => b.preview && b.undo === "receipt"));
  holds.pending = true;
  item("Undo move").click();
  assert.match(body.querySelector(".move-details").textContent, /message is waiting/);
  assert.equal(moved.length, 1);
  item("Cancel").click();
});

test("Undo reviews settings lost on the way out even when the way back resets nothing", async (t) => {
  const { row, item, calls, moved, holds, body } = await bar(t);
  holds.reset = ["Always run", "loop.addedFolders"];
  row().dispatch("contextmenu");
  item("Move to project…").click();
  choose("p2");
  await until(() => item("Move chat")?.disabled === false, "ready");
  item("Move chat").click();
  await until(() => moved.length === 1, "moved");
  item("Undo").click();
  await until(() => moved.length > 1 || item("Undo move")?.disabled === false, "review return");
  assert.equal(moved.length, 1);
  assert.match(body.querySelector(".move-details").textContent, /restore.*Always run.*loop.addedFolders/);
  assert.deepEqual(calls.slice(2), [{ undo: "receipt", preview: true }]);
  item("Cancel").click();
});

test("after a new turn the menu explains Undo and offers a fresh move back", async (t) => {
  const { sessions, sb, row, item, calls, body } = await bar(t);
  sessions[0].previousProject = "p2";
  await sb.load();
  row().dispatch("contextmenu");
  assert.match(body.textContent, /This chat has a new turn/);
  assert.equal(item("Undo move…"), undefined);
  item("Move back to Next…").click();
  await until(() => item("Move chat")?.disabled === false, "ready");
  assert.deepEqual(calls, [{ to: "p2", preview: true }]);
  item("Cancel").click();
});

// (fails before: a late move reply could repaint the destination after another window had undone it)
test("a newer list wins over a late move reply, even while its follow-up read waits", async (t) => {
  const { sb, row, item, sessions, holds, host, moved, requests } = await bar(t);
  holds.reply = true;
  const home = structuredClone(sessions[0]);
  const target = host.querySelector('[data-project="p2"]');
  row().dispatch("contextmenu");
  item("Move to project…").click();
  const select = /** @type {any} */ (document.querySelector(".move-project select"));
  select.value = "p2";
  select.dispatch("change");
  await until(() => item("Move chat")?.disabled === false, "preview");
  item("Move chat").click();
  await until(() => sessions[0].project === "p2", "move committed");
  sessions[0] = home;
  await sb.load();
  holds.list = true;
  const before = requests.length;
  holds.answer();
  await until(() => moved.length && requests.length > before, "late response");
  assert.ok(!target.contains(row()));
  assert.ok(host.querySelector('[data-project="p1"]').contains(row()));
  row().dispatch("contextmenu");
  assert.ok(!item("Undo move…"));
  const beforeDraw = holds.draws;
  holds.release();
  await until(() => holds.draws > beforeDraw, "follow-up read drawn");
  assert.ok(host.querySelector('[data-project="p1"]').contains(row()));
});

// (fails before: the moved row's remembered focus could end up inside a folded project)
test("moving the focused chat opens its new group and keeps focus and scroll", async (t) => {
  const { host, moved, row, item } = await bar(t);
  const target = host.querySelector('[data-project="p2"]');
  target.open = false;
  target.dispatch("toggle");
  const scroller = host.querySelector(".sess-scroll");
  scroller.scrollTop = 46;
  row().focus();
  row().dispatch("keydown", { key: "F10", shiftKey: true });
  item("Move to project…").click();
  const select = /** @type {any} */ (document.querySelector(".move-project select"));
  select.value = "p2";
  select.dispatch("change");
  await until(() => item("Move chat")?.disabled === false, "ready");
  item("Move chat").click();
  await until(() => moved.length && host.querySelector('[data-project="p2"]').contains(row()), "moved");
  assert.ok(host.querySelector('[data-project="p2"]').open);
  assert.equal(document.activeElement, row());
  assert.equal(scroller.scrollTop, 46);
});

// (fails before: the managed folder kept its storage name in Now after a move)
test("No Project is named consistently after first use without hiding a real project called Everything", async (t) => {
  const { sb, sessions, projects, host, item, body } = await bar(t, true);
  projects.push({ id: "managed", name: "Everything", cwd: "/data/Everything", outside: true });
  projects.push({ id: "other", name: "Everything", cwd: "/work/Everything" });
  Object.assign(sessions[0], { unread: true, project: "managed", cwd: "/data/Everything", projectName: "Everything" });
  await sb.load();
  const current = host.querySelector('.now-row[data-chain="c1"]');
  assert.equal(current.querySelector(".now-proj").textContent, "No Project");
  assert.equal(host.querySelector('[data-project="managed"]').querySelector(".proj").textContent, "No Project");
  current.dispatch("contextmenu");
  item("Move to project…").click();
  const select = body.querySelector(".move-project select");
  assert.deepEqual([...select.children].map((p) => p.textContent), ["Choose a project", "Everything", "Home", "Next"]);
  item("Cancel").click();
});

// (fails before: a refresh while the dialog was open left the moved row in a collapsed group)
test("first use of No Project reveals the moved chat even if the list arrives before the reply", async (t) => {
  const { sb, row, item, sessions, holds, host, moved, body } = await bar(t);
  holds.reply = true;
  row().dispatch("contextmenu");
  item("Move to project…").click();
  choose();
  await until(() => item("Move chat")?.disabled === false, "ready");
  item("Move chat").click();
  await until(() => sessions[0].project === "noneHere", "move committed");
  await sb.load();
  const group = host.querySelector('[data-project="noneHere"]');
  group.open = false;
  group.dispatch("toggle");
  body.focus();
  holds.answer();
  await until(() => moved.length, "move received");
  const target = host.querySelector('[data-project="noneHere"]');
  assert.ok(target.open);
  assert.ok(target.contains(row()));
  assert.equal(document.activeElement, row());
});

// (fails before: an older list dropped the identity of the newly made No Project folder)
test("a list from before the first move cannot hide No Project while the new read waits", async (t) => {
  const { sb, row, item, sessions, holds, moved, requests } = await bar(t);
  const { startFolder } = await import("../src/ui/harness/state.js");
  holds.list = true;
  const before = requests.length;
  const stale = sb.load();
  await until(() => requests.length > before, "original list requested");
  holds.list = false;
  holds.reread = true;
  row().dispatch("contextmenu");
  item("Move to project…").click();
  choose();
  await until(() => item("Move chat")?.disabled === false, "ready");
  item("Move chat").click();
  await until(() => moved.length && requests.length > before + 1, "read requested after move");
  holds.release();
  await stale;
  const whileWaiting = startFolder(sessions[0].cwd);
  const draws = holds.draws;
  holds.answer();
  await until(() => holds.draws > draws, "latest read drawn");
  assert.equal(whileWaiting, "");
  assert.equal(startFolder(sessions[0].cwd), "");
});

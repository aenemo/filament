// @ts-check
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";
import { until } from "./helpers/wait.js";

const html = `<!doctype html><html lang="en" class="theme-zai-dark"><meta charset="utf-8">
<link rel="stylesheet" href="/ui/harness/zc.css">
<link rel="stylesheet" href="/ui/harness.css">
<link rel="stylesheet" href="/ui/harness/instruments.css">
<link rel="stylesheet" href="/ui/harness/settings/settings.css">
<link rel="stylesheet" href="/ui/harness/views/views.css">
<link rel="stylesheet" href="/ui/harness/aqua.css">
<body class="harness">
<button id="trigger">Move to project…</button>
<div id="reply" class="md"></div>
<script type="module">
  import { state } from "/ui/harness/state.js";
  import { createProjectMoves } from "/ui/harness/move-project.js";
  import { chatLinks } from "/ui/harness/lib/chat-open.js";
  import { mdChat } from "/ui/harness/lib/md-stream.js";
  const from = { id: "home", name: "Studio", cwd: "/work/" + "a".repeat(98) };
  const to = { id: "next", name: "Website", cwd: "/work/website" };
  state.projects = [from, to];
  const chat = { native: true, id: "chat", title: "Update the navigation", project: from.id, cwd: from.cwd };
  const moves = createProjectMoves({ allowed: () => true, session: () => chat, pending: () => false, spaces: () => new Set(),
    moved: r => Object.assign(chat, { project: r.to, cwd: r.cwd, projectMove: r.undo }) });
  chatLinks(document, { reviewMove: moves.review });
  reply.innerHTML = mdChat("[Review move](move:chat/home/to-next)\\n\\n").html.join("");
  window.calls = [];
  window.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    const [a, b] = body.undo ? [to, from] : [from, to];
    return Response.json({ id: chat.id, from: a.id, fromCwd: a.cwd, fromResolvedCwd: a.cwd, to: b.id, name: b.name,
      cwd: b.cwd, resolvedCwd: b.cwd, reset: [], fromPermissions: "edit", permissions: "edit", items: 1,
      memories: [{ id: 1, kind: "fact", text: "Use indigo on the navigation bar." }], version: "v1",
      undo: body.preview ? body.undo : body.undo ? null : "saved" });
  };
  window.find = s => document.querySelector(s);
  trigger.onclick = () => moves.items(chat)[0].onClick();
</script>`;

describe("Project move dialog in Chrome", { skip: chromeSkip }, () => {
  const { page, send, press } = chromePage(html, "!!window.calls");
  test("the reply opens a preselected preview and Escape returns to the same button", async () => {
    await page("find('#reply button').focus()");
    await press("Enter");
    await until(() => page("!!find('.move-details summary')"), "review link");
    assert.equal(await page("find('.move-project select').value"), "next");
    await press("Escape");
    assert.equal(await page("document.activeElement === find('#reply button') && !find('.move-project')"), true);
    assert.deepEqual(await page("calls"), [{ to: "next", preview: true }]);
  });
  for (const width of [1100, 360]) test(`keyboard move and receipt at ${width}px`, async () => {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 640, deviceScaleFactor: 1, mobile: false });
    await page("document.querySelector('.zc-toast-stack')?.replaceChildren()");
    await page("calls.length = 0; trigger.focus()");
    await press("Enter");
    assert.equal(await page("document.activeElement === find('.move-project select') && !calls.length"), true);
    await press("Escape");
    assert.equal(await page("document.activeElement === trigger && !find('.move-project')"), true);
    await press("Enter");
    const key = async (/** @type {string} */ key, /** @type {number} */ windowsVirtualKeyCode) => {
      for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
    };
    await key("ArrowDown", 40);
    await until(() => page("!!find('.move-details summary')"), "preview");
    await key("Tab", 9);
    assert.equal(await page("document.activeElement === find('summary')"), true);
    await press("Enter");
    assert.equal(await page("find('details').open"), true);
    assert.equal(await page(`['.move-project','.move-body','.move-details'].every(s => find(s).scrollWidth <= find(s).clientWidth + 1)
      && find('.zc-dialog-foot').getBoundingClientRect().bottom <= innerHeight`), true);
    await key("Tab", 9);
    await key("Tab", 9);
    assert.equal(await page("document.activeElement.textContent"), "Move chat");
    await press("Enter");
    await until(() => page("!!find('.zc-toast-act')"), "Undo");
    assert.equal(await page("find('.zc-toast').scrollWidth <= find('.zc-toast').clientWidth + 1"), true);
    await page("find('.zc-toast-act').focus()");
    await press("Enter");
    await until(() => page("calls.length === 4"), "reversal");
    assert.deepEqual(await page("calls.slice(2)"), [{ undo: "saved", preview: true }, { undo: "saved" }]);
    await until(() => page("!find('.zc-toast-act')"), "receipt dismissed");
  });
});

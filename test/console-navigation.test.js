// @ts-check
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./helpers/app.js";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";
import { until } from "./helpers/wait.js";

describe("console bookmarks in Chrome", { skip: chromeSkip }, () => {
  const { page, send } = chromePage("<!doctype html><title>Ready</title>", "document.title === 'Ready'");
  // (fails before: yes — a saved Assistant bookmark opened its page and read its models and session)
  test("an old Assistant bookmark opens Home on load and in history, keeping unrelated preferences", async () => {
    const host = await startApp();
    const title = 'document.querySelector("#page-title")?.textContent';
    const shown = (/** @type {string} */ name) => until(async () => (await page(title)) === name, name);
    try {
      await send("Page.navigate", { url: host.url + "/#usage" });
      await shown("Usage");
      await page(`Object.assign(localStorage, {
        "filament.assistant.session": "old",
        "filament.assistant.model": "old-model",
        "filament.home.pane": "health",
        "filament.theme": "dark",
        "filament.chat.model": "chosen",
        "assistant.model": "unrelated"
      }); history.replaceState(null, "", "#assistant"); location.reload()`);
      await until(() => page(`["Home", "Assistant"].includes(${title})`), "the bookmarked page");
      assert.equal(await page(title), "Home");
      assert.equal(await page('document.querySelector("#btn-assistant") === null'), true);
      assert.deepEqual(await page(`["filament.assistant.session", "filament.assistant.model", "filament.home.pane", "filament.theme", "filament.chat.model", "assistant.model"].map(k => localStorage.getItem(k))`),
        [null, null, "health", "dark", "chosen", "unrelated"]);
      await page('location.hash = "usage"');
      await shown("Usage");
      await page('location.hash = "assistant"');
      await shown("Home");
      await page("history.back()");
      await shown("Usage");
      await page("history.forward()");
      await shown("Home");
      assert.equal(await page("location.hash"), "#overview:health");
      assert.doesNotMatch(await page('document.querySelector("#view").innerText'), /failed to render|Unknown page/i);
      assert.deepEqual(await page('performance.getEntriesByType("resource").map(e => new URL(e.name).pathname).filter(p => p.startsWith("/api/assistant/"))'), []);
    } finally {
      await send("Page.navigate", { url: "about:blank" });
      await host.stop();
    }
  });
});

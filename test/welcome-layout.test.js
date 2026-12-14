// @ts-check
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";

const PAGE = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="/ui/harness/zc.css">
<link rel="stylesheet" href="/ui/harness.css">
<link rel="stylesheet" href="/ui/harness/settings/settings.css">
<link rel="stylesheet" href="/ui/harness/views/welcome.css">
<link rel="stylesheet" href="/ui/harness/aqua.css">
<body class="harness"><script type="module">
  import { openWelcome, stepAt } from "/ui/harness/views/welcome.js";
  const listen = () => () => {};
  const agents = { listen, now: () => ({ entries: [{ id: "codex", name: "Codex", state: "ready" }] }) };
  const accounts = { listen, rows: () => [] };
  const api = async path => path === "/providers" ? { providers: [{ id: "anthropic", name: "Anthropic" }] } : {};
  window.begin = (id, options = {}, read = api) => openWelcome({ step: stepAt(id), agents, accounts, ...options }, { api: read });
  window.showStep = async id => {
    const tour = begin(id);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await document.fonts.ready;
    const rail = document.querySelector(".wel-rail").getBoundingClientRect();
    const step = document.querySelector(".wel-step.on").getBoundingClientRect();
    const labels = [...document.querySelectorAll(".wel-row-name, .wel-row-state, .prov-ptile-name")];
    const clipped = labels.filter(n => !n.clientWidth || n.scrollWidth > n.clientWidth + 1).map(n => n.textContent);
    const visible = step.left >= rail.left - 1 && step.right <= rail.right + 1;
    const nav = document.querySelector(".wel-rail");
    const overflow = nav.scrollWidth - nav.clientWidth;
    tour.close();
    return { visible, overflow, clipped, labels: labels.map(n => n.textContent) };
  };
</script>`;

describe("welcome tour on narrow screens", { skip: chromeSkip }, () => {
  const { page, send, press } = chromePage(PAGE, "typeof window.showStep === 'function'");
  test("at 320px the footer fits, and the keyboard can go to keys, back and skip", async () => {
    await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 640, deviceScaleFactor: 1, mobile: false });
    try {
      const result = await page(`(async () => {
        window.tour = begin("connect");
        await document.fonts.ready;
        const foot = document.querySelector(".wel-foot");
        const bounds = document.querySelector(".wel-sheet").getBoundingClientRect();
        return [...foot.querySelectorAll("button")].map(b => {
          const r = b.getBoundingClientRect();
          return [b.innerText, r.left >= bounds.left && r.right <= bounds.right && b.scrollWidth <= b.clientWidth + 1];
        });
      })()`);
      assert.deepEqual(result, [["Skip", true], ["Back", true], ["Next", true]]);
      await press("Enter");
      assert.equal(await page("!!document.querySelector('.wel-keys')"), true);
      await press("ArrowLeft");
      assert.equal(await page("!!document.querySelector('.wel-agents')"), true);
      await page("document.querySelector('.wel-foot button').focus()");
      await press("Enter");
      assert.equal(await page("!!document.querySelector('.wel-sheet')"), false);
    } finally {
      await page("window.tour?.close()");
    }
  });

  test("Ready keeps focus on the same Change button when discovery finishes", async () => {
    const result = await page(`(async () => {
      let refresh;
      let count = 0;
      const tour = begin("ready", { onCatalogue: fn => { refresh = fn; return () => {}; } },
        async path => path === "/start" ? { connected: { ok: true, models: ++count } } : {});
      try {
        const frame = () => new Promise(requestAnimationFrame);
        await frame();
        const change = document.querySelector('.wel-summary [data-step="model"] button');
        change.focus();
        refresh();
        await frame();
        return [document.activeElement === change, document.querySelector(".wel-summary p").textContent];
      } finally { tour.close(); }
    })()`);
    assert.deepEqual(result, [true, "2 models can answer"]);
  });

  test("a picker already open when sign-in finishes keeps its search and shows the new account", async () => {
    const result = await page(`(async () => {
      let update, refresh;
      let signedOut = true;
      const accounts = {
        rows: () => [{ upstream: "cx", account: { signedOut } }],
        listen: fn => { update = fn; return () => {}; },
      };
      const models = [{ id: "local/model", upstream: "local" }, { id: "cx/astra", upstream: "cx" }];
      const tour = begin("model", { accounts, onCatalogue: fn => { refresh = fn; return () => {}; } },
        async path => path.startsWith("/models") ? { models } : {});
      try {
        const frame = () => new Promise(requestAnimationFrame);
        await frame();
        document.querySelector(".wel-model .model-chip").click();
        const search = document.querySelector(".mp-search-input");
        search.value = "astra";
        search.dispatchEvent(new Event("input"));
        const found = () => document.querySelector(".mp-row")?.dataset.key || null;
        const before = found();
        signedOut = false;
        update?.();
        await frame();
        const after = found();
        refresh({ models: models.slice(0, 1) });
        await frame();
        return [before, after, found(), search.value, document.activeElement === search];
      } finally { tour.close(); }
    })()`);
    assert.deepEqual(result, [null, "row:cx:cx/astra", null, "astra", true]);
  });

  test("signing out of the last account removes the open picker and focuses a way back", async () => {
    const result = await page(`(async () => {
      let update;
      let signedOut = false;
      const accounts = {
        rows: () => [{ upstream: "cx", account: { signedOut } }],
        listen: fn => { update = fn; return () => {}; },
      };
      const tour = begin("model", { accounts }, async path =>
        path.startsWith("/models") ? { models: [{ id: "cx/astra", upstream: "cx" }] } : {});
      try {
        await new Promise(requestAnimationFrame);
        document.querySelector(".wel-model .model-chip").click();
        const open = !!document.querySelector(".mp-row");
        signedOut = true;
        update();
        await new Promise(requestAnimationFrame);
        return [open, !!document.querySelector(".mp-row"), document.activeElement?.innerText];
      } finally { tour.close(); }
    })()`);
    assert.deepEqual(result, [true, false, "Coding agents"]);
  });

  // A status could run under Connect or Change even when the sheet itself fit.
  for (const [id, expected] of [["connect", "Installed, not connected"], ["byok", "Anthropic"], ["ready", "None connected"]]) {
    test(`${id} keeps its labels and active step visible at 320px`, async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 640, deviceScaleFactor: 1, mobile: false });
      const result = await page(`showStep("${id}")`);
      assert.ok(result.labels.includes(expected), result.labels.join(", "));
      assert.deepEqual(result.clipped, []);
      assert.equal(result.visible, true);
      assert.equal(result.overflow, 0, "all step buttons fit without horizontal scrolling");
    });
  }
});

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

  test("the Memory review fits at 320px and Escape cancels without leaving the step", async () => {
    await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 640, deviceScaleFactor: 1, mobile: false });
    try {
      const result = await page(`(async () => {
        const memory = { kind: "agent", destinations: ["Codex · Work"], agents: ["Codex · Work"] };
        window.tour = begin("memory", {}, async path =>
          path === "/memory/status" ? { enabled: true } : path === "/models?all=1&memory=1"
            ? { models: [{ id: "cx/astra", memory }] } : {});
        await new Promise(requestAnimationFrame);
        await document.fonts.ready;
        const buttons = [...document.querySelectorAll(".wel-memory button")];
        const clipped = () => [...document.querySelectorAll(".wel-memory :is(.wel-row-state, .mset-review, button)")]
          .filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map(n => n.className);
        const before = clipped();
        buttons.find(b => b.innerText === "Review model").click();
        return [document.activeElement.innerText, before, clipped()];
      })()`);
      assert.deepEqual(result, ["Cancel", [], []]);
      await press("Escape");
      assert.equal(await page("document.querySelector('.wel-memory .mset-review')?.hidden"), true);
      assert.equal(await page("document.activeElement.innerText"), "Review model");
    } finally {
      await page("window.tour?.close()");
    }
  });

  test("Settings gives the Memory controls room beside an open sidebar and keeps a way back", async () => {
    await send("Emulation.setDeviceMetricsOverride", { width: 1210, height: 780, deviceScaleFactor: 1, mobile: false });
    const results = await page(`(async () => {
      const { renderMemory } = await import("/ui/harness/settings/memory.js");
      const host = document.createElement("div");
      host.className = "app-shell";
      host.innerHTML = '<div class="settings"><nav class="settings-nav"></nav><div class="settings-main"><div class="settings-top"><button class="settings-back">Back</button></div><div class="settings-body"></div></div></div>';
      document.body.append(host);
      const panel = host.querySelector(".settings");
      try {
        const target = { kind: "agent", destinations: ["Codex"], agents: ["Codex"] };
        renderMemory(panel.querySelector(".settings-body"), {}, {
          bus: () => () => {},
          api: async path => path === "/memory/models" ? { models: { summarizer: "cx/astra", now: "cx/astra" } }
            : path === "/models?all=1&memory=1" ? { models: [{ id: "cx/astra", memory: target }] } : {},
        });
        await new Promise(requestAnimationFrame);
        await document.fonts.ready;
        return [260, 465, 600, 900].map(width => {
          panel.style.width = width + "px";
          const visible = selector => !!panel.querySelector(selector).offsetWidth;
          const buttons = [...panel.querySelectorAll(".mset-models button")];
          const fit = buttons.some(b => b.innerText === "Pause learning") &&
            buttons.every(b => b.offsetWidth && b.getBoundingClientRect().right <= panel.getBoundingClientRect().right);
          const back = visible(".settings-back");
          const nav = visible(".settings-nav");
          panel.classList.add("list-up");
          const list = visible(".settings-nav");
          panel.classList.remove("list-up");
          return [width, fit, back, nav, list];
        });
      } finally { host.remove(); }
    })()`);
    assert.deepEqual(results, [[260, true, true, false, true], [465, true, true, false, true],
      [600, true, false, true, true], [900, true, false, true, true]]);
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

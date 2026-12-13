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
  window.showStep = async id => {
    const tour = openWelcome({ step: stepAt(id), agents, accounts }, { api });
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await document.fonts.ready;
    const rail = document.querySelector(".wel-rail").getBoundingClientRect();
    const step = document.querySelector(".wel-step.on").getBoundingClientRect();
    const labels = [...document.querySelectorAll(".wel-row-name, .wel-row-state, .prov-ptile-name")];
    const clipped = labels.filter(n => !n.clientWidth || n.scrollWidth > n.clientWidth + 1).map(n => n.textContent);
    const visible = step.left >= rail.left - 1 && step.right <= rail.right + 1;
    tour.close();
    return { visible, clipped, labels: labels.map(n => n.textContent) };
  };
</script>`;

describe("welcome tour on narrow screens", { skip: chromeSkip }, () => {
  const { page, send } = chromePage(PAGE, "typeof window.showStep === 'function'");
  // A status could run under Connect or Change even when the sheet itself fit.
  for (const [id, expected] of [["connect", "Installed, not connected"], ["byok", "Anthropic"], ["ready", "None connected"]]) {
    test(`${id} keeps its labels and active step visible at 320px`, async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 640, deviceScaleFactor: 1, mobile: false });
      const result = await page(`showStep("${id}")`);
      assert.ok(result.labels.includes(expected), result.labels.join(", "));
      assert.deepEqual(result.clipped, []);
      assert.equal(result.visible, true);
    });
  }
});

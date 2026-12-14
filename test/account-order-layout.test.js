// @ts-check
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";

const PAGE = `<!doctype html><html data-motion="off"><meta charset="utf-8">
<link rel="stylesheet" href="/ui/harness/zc.css">
<link rel="stylesheet" href="/ui/harness.css">
<link rel="stylesheet" href="/ui/harness/instruments.css">
<link rel="stylesheet" href="/ui/lib/settings/settings.css">
<link rel="stylesheet" href="/ui/harness/settings/settings.css">
<link rel="stylesheet" href="/ui/harness/library/library.css">
<link rel="stylesheet" href="/ui/harness/aqua.css">
<body class="harness"><script>
  const originalFetch = window.fetch;
  window.fetch = (url, options) => String(url).endsWith("/account-priorities/codex/preview")
    ? Promise.resolve(Response.json({ chosen: { upstream: "work" }, current: "home", backup: "home", rows: [] }))
    : originalFetch(url, options);
</script><script type="module">
  import { createModelSelect } from "/ui/harness/composer/model.js";
  let automatic;
  const picker = createModelSelect({
    accountChoice: () => ({ model: "codex/gpt-test", automatic, save: async () => true }),
  });
  document.body.append(picker.el);
  picker.setModels([{ id: "codex/gpt-test", upstream: "home" }]);
  picker.set("codex/gpt-test");
  const rows = ["home", "work"].map(upstream => ({
    upstream, agent: "codex", agentName: "Codex", label: upstream.padEnd(40, "W"),
    priority: { policy: { order: ["home", "work"] }, failover: true, askHandoff: true },
  }));
  window.measure = async (theme, active) => {
    automatic = active ? "codex" : null;
    const frame = () => new Promise(requestAnimationFrame);
    document.documentElement.className = theme;
    picker.setAccounts([]);
    picker.open();
    picker.setAccounts(rows);
    await frame();
    await document.fonts.ready;
    const button = document.querySelector(".mp-account");
    const fits = el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1 &&
      el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0;
    const note = document.querySelector(".mp-account-note");
    const pickerFits = [button, button.parentElement, note].every(fits);
    const preview = active ? note.textContent.includes("Next turn") : button.textContent.includes(rows[0].label);
    button.click();
    await frame();
    const names = [...document.querySelectorAll(".acl-name")];
    const sheetFits = names.length === 2 && names.every((el, i) => el.textContent.endsWith(rows[i].label) && fits(el));
    document.querySelector(".zc-dialog-x").click();
    return { pickerFits, sheetFits, preview, scheme: getComputedStyle(document.documentElement).colorScheme };
  };
</script>`;

describe("account order layout", { skip: chromeSkip }, () => {
  const { page, send } = chromePage(PAGE, "typeof window.measure === 'function'");
  for (const [width, theme] of [[390, "light"], [540, "dark"]]) {
    test(`long account names fit in the open picker and the order at ${width}px`, async () => {
      await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
      for (const automatic of [false, true]) {
        const measured = await page(`measure("theme-zai-${theme}", ${automatic})`);
        assert.deepEqual(measured, { pickerFits: true, sheetFits: true, preview: true, scheme: theme });
      }
    });
  }
});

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
  const frame = () => new Promise(requestAnimationFrame);
  async function response(data) {
    await frame();
    await frame();
    return Response.json(data);
  }
  window.fetch = (url, options) => String(url).endsWith("/account-priorities/codex/preview")
    ? response({ chosen: { upstream: "work" }, current: "home", backup: "home", rows: [] })
    : originalFetch(url, options);
</script><script type="module">
  import { createModelSelect } from "/ui/harness/composer/model.js";
  async function settled(ready, what) {
    const deadline = performance.now() + 5000;
    do {
      await frame();
      if (ready()) return;
    } while (performance.now() < deadline);
    throw new Error("Still waiting for " + what);
  }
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
  window.paid = async () => {
    const preview = window.fetch;
    const writes = [];
    const until = Date.now() - 900_000;
    const paymentRows = (active) => rows.map((r) => ({
      ...r, account: { identity: { email: "work@example.com" }, windows: [] },
      priority: { ...r.priority, payment: r.upstream === "work"
        ? { billing: "metered", review: active ? null : "work-review", until: active ? until : null, remainingMs: active ? 900_000 : null }
        : { billing: "plan" } },
    }));
    window.fetch = (url, o) => {
      if (!String(url).endsWith("/agent-accounts/work/payment")) return preview(url, o);
      writes.push([o.method, o.body ? JSON.parse(o.body) : null]);
      return response({ payment: paymentRows(o.method === "POST")[1].priority.payment });
    };
    const paymentReady = () => settled(() => document.querySelector(".acl-paid:not([aria-disabled=true])"), "the payment decision");
    const action = () => document.querySelector(".acl-paid-action");
    picker.setAccounts(paymentRows(false));
    picker.open();
    document.querySelector(".mp-account").click();
    await settled(action, "the payment button");
    action().focus();
    action().click();
    const confirm = document.querySelector(".acl-consent");
    const fits = confirm.scrollWidth <= confirm.clientWidth + 1 && confirm.getBoundingClientRect().bottom <= innerHeight;
    confirm.querySelector(".zc-dialog-foot button").click();
    await paymentReady();
    const cancelled = writes.length === 0 && document.activeElement === action();
    action().click();
    const before = Date.now();
    document.querySelectorAll(".acl-consent .zc-dialog-foot button")[1].click();
    await paymentReady();
    const localExpiry = [before, Date.now()].map(t => new Date(t + 900_000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    const active = action().textContent === "Revoke" && document.querySelector(".acl-sheet").textContent.includes("Approved until")
      && localExpiry.some(time => action().parentElement.textContent.includes(time));
    picker.setAccounts(paymentRows(true));
    picker.setAccounts(paymentRows(false));
    await frame();
    const expired = action().textContent === "Allow paid use…" && !document.querySelector(".acl-sheet").textContent.includes("Approved until");
    picker.setAccounts(paymentRows(true));
    await frame();
    document.querySelector(".acl-return").click();
    action().focus();
    action().click();
    await paymentReady();
    const restored = document.activeElement?.textContent === "Check again";
    document.querySelector(".zc-dialog-x").click();
    window.fetch = preview;
    return { fits, cancelled, active, expired, restored, writes };
  };
  window.measure = async (theme, active) => {
    automatic = active ? "codex" : null;
    document.documentElement.className = theme;
    picker.setAccounts([]);
    picker.open();
    picker.setAccounts(rows);
    await settled(() => {
      const note = document.querySelector(".mp-account-note");
      return note && (!active || note.textContent !== "Account");
    }, "the account preview");
    await document.fonts.ready;
    const button = document.querySelector(".mp-account");
    const fits = el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1 &&
      el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0;
    const note = document.querySelector(".mp-account-note");
    const pickerFits = [button, button.parentElement, note].every(fits);
    const preview = active ? note.textContent.includes("Next turn") : button.textContent.includes(rows[0].label);
    button.click();
    await settled(() => document.querySelector(".acl-rank"), "the account order");
    const names = [...document.querySelectorAll(".acl-name")];
    const sheetFits = names.length === 2 && names.every((el, i) => el.textContent.endsWith(rows[i].label) && fits(el));
    document.querySelector(".zc-dialog-x").click();
    return { pickerFits, sheetFits, preview, scheme: getComputedStyle(document.documentElement).colorScheme };
  };
</script>`;

describe("account order layout", { skip: chromeSkip }, () => {
  const { page, send } = chromePage(PAGE, "typeof window.measure === 'function'");
  test("payment in the picker requires a decision and follows expiry while open", async () => {
    await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 680, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(await page("paid()"), {
      fits: true, cancelled: true, active: true, expired: true, restored: true,
      writes: [["POST", { billing: "metered", review: "work-review", durationMs: 900_000, uncapped: true }], ["DELETE", null]],
    });
  });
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

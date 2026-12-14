// @ts-check
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";

const PAGE = `<!doctype html><html class="theme-zai-dark"><meta charset="utf-8">
<link rel="stylesheet" href="/ui/harness/zc.css">
<link rel="stylesheet" href="/ui/harness.css">
<link rel="stylesheet" href="/ui/harness/aqua.css">
<body class="harness"><main class="cards" style="margin-left:16px"></main>
<script type="module">
  import { archivedRows } from "/ui/harness/conversation/tools/render.js";
  const base = { name: "bash", isError: true, exitCode: 1 };
  const tools = [
    { ...base, input: { command: "rg -n elm src | Select-Object -First 1" }, result: "app.js:2:elm", commandNote: "limited" },
    { ...base, input: { command: "npm test -- " + "long".repeat(60) }, result: "Failed" },
    { ...base, name: "grep", input: { pattern: "elm" }, result: "", commandNote: "no-match" },
    { ...base, name: "grep", input: { pattern: "elm" }, exitCode: 2, result: "rg: missing file" },
  ];
  window.draw = outcomes => {
    const main = document.querySelector("main");
    main.className = outcomes ? "sav-tools" : "cards";
    main.replaceChildren(...archivedRows(tools, { outcomes }));
    document.querySelectorAll("details").forEach(e => e.open = true);
  };
  draw(false);
</script>`;

describe("grouped command outcomes in narrow chats", { skip: chromeSkip }, () => {
  const { page } = chromePage(PAGE, "!!document.querySelector('.tool-children .tool-status')");
  for (const width of [198, 268, 390]) for (const worker of [false, true]) test(`the ${worker ? "worker" : "chat"} keeps statuses and failures visible at ${width}px`, async () => {
    const result = await page(`(() => {
      draw(${worker});
      const main = document.querySelector("main");
      main.style.width = "${width}px";
      const bounds = main.getBoundingClientRect();
      const labels = [...document.querySelectorAll(".tool-status,.tool-outcome")];
      return labels.map(e => [e.innerText, Math.round(e.getBoundingClientRect().right - bounds.right)]);
    })()`);
    assert.deepEqual(result.map(([label]) => label), ["1 failed", "Results limited", worker ? "exit 1" : "Failed", "1 failed", "No matches", "Failed"]);
    assert.ok(result.every(([, over]) => over <= 0), JSON.stringify(result));
    const layout = await page(`(() => {
      const badge = [...document.querySelectorAll(".tool-status")].find(e => e.textContent === "Results limited");
      const arrow = badge.parentElement.querySelector(".tool-chev").getBoundingClientRect();
      const rect = badge.getBoundingClientRect();
      const facts = badge.parentElement.querySelector(".tool-secondary").getBoundingClientRect();
      return { beside: arrow.x >= rect.right && arrow.y < rect.bottom && arrow.bottom > rect.y, below: facts.y >= rect.bottom };
    })()`);
    assert.ok(layout.beside, "the disclosure arrow stays beside Results limited");
    assert.ok(layout.below, "command details stay below the label");
    const exits = await page(`[...document.querySelectorAll(".tool-secondary")].flatMap(e => {
      const node = [...e.childNodes].find(n => n.textContent.includes("exit "));
      if (!node) return [];
      const text = node.firstChild || node;
      const start = text.textContent.indexOf("exit ");
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + 6);
      return range.getBoundingClientRect().right <= e.getBoundingClientRect().right + 1;
    })`);
    assert.deepEqual(exits, Array(worker ? 3 : 4).fill(true));
  });
});

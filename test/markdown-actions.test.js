// @ts-check
// Real rendered buttons, synthetic local answers and an in-memory clipboard.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";
import { agentRow } from "./helpers/side-view.js";
import { until } from "./helpers/wait.js";

const first = "  alpha < beta && gamma\n\n  delta ";
const second = "const snow = '❄';";
const answer = ["Before", "```text", first, "```", "Between", "```js", second, "```", "After"].join("\n");
const row = agentRow("sa_1", { card: { tag: "reviewer", name: "Reviewer" },
  exchanges: [{ prompt: "Review these.", by: "owner", startedAt: 1000, endedAt: 2000, status: "done", delivery: "held", report: answer }] });

const PAGE = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="/ui/harness/zc.css">
<link rel="stylesheet" href="/ui/harness.css">
<link rel="stylesheet" href="/ui/harness/settings/settings.css">
<link rel="stylesheet" href="/ui/harness/panes/panes.css">
<link rel="stylesheet" href="/ui/harness/views/side.css">
<link rel="stylesheet" href="/ui/harness/aqua.css">
<div id="timeline"></div><div id="reviewer"></div><div id="file"></div><div id="plan"></div><div id="guest"></div>
<script type="module">
  import { prefs } from "/ui/harness/prefs.js";
  import { h } from "/ui/lib/dom.js";
  import { agentAskBlock } from "/ui/harness/conversation/agent-ask.js";
  import { createTimeline, blockEl } from "/ui/harness/conversation/timeline.js";
  import { guestConversation, subagentConversation } from "/ui/harness/subagent-viewer.js";
  import { renderCodeViewer } from "/ui/harness/panes/code-viewer.js";
  const answer = ${JSON.stringify(answer)};
  const subagent = ${JSON.stringify(row)};
  window.prefs = prefs;
  window.writes = [];
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { writes.push(text); } } });
  document.execCommand = () => false;
  window.fetch = async url => {
    const path = String(url).split("?")[0];
    if (path === "/api/sessions/c1/subagents/sa_1") return Response.json({ subagent });
    if (path === "/api/files/read") return Response.json({ kind: "text", content: answer });
    return Response.json({}, { status: 404 });
  };
  const chat = createTimeline(timeline, {});
  const turn = { n: 1, status: "done", blocks: [{ type: "text", text: answer }], steers: [], segments: [], startedAt: 1000 };
  chat.render({ turns: [turn], live: null });
  const main = { state: () => "idle", outside: () => null, start() {}, write() {} };
  let conv;
  window.reopen = () => {
    conv?.close();
    conv = subagentConversation({ chainId: "c1", id: "sa_1", toast() {}, main });
    reviewer.replaceChildren(conv.body);
    conv.mount(reviewer);
  };
  reopen();
  const child = guestConversation({ id: "run_1~toolu_1", toast() {}, follow(id, io) {
    const promise = Promise.resolve().then(() => {
      io.onRun({ id, kind: "coding-agent", status: "running", meta: { agent: "Claude Code" } });
      const ev = { round: 3, parent: "toolu_1" };
      io.onEvent({ ...ev, n: 1, ts: 1000, type: "subagent-start", prompt: "Review these.", agent: "Explore" });
      io.onEvent({ ...ev, n: 2, ts: 2000, type: "subagent-end", ok: true, status: "done", report: answer });
      io.onRunEnd("done");
    });
    return { promise, stop() {} };
  } });
  guest.append(child.body);
  child.mount(guest);
  const tail = { text: "" };
  const live = blockEl(tail);
  timeline.querySelector(".transcript").append(live.el);
  window.stream = text => { tail.text = text; live.flush(); return live.el; };
  plan.append(agentAskBlock(h, { form: { kind: "plan", plan: { text: answer } } }, {}));
  renderCodeViewer(file, { cwd: "/sample", path: "example.md" });
  window.cards = id => Array.from(document.querySelectorAll("#" + id + " .code-block"));
</script>`;

describe("Markdown actions in Chrome", { skip: chromeSkip }, () => {
  const { page, press, send } = chromePage(PAGE, '!!window.cards && ["timeline", "reviewer", "file", "plan", "guest"].every(id => cards(id).length === 2)');
  for (const view of ["timeline", "reviewer", "file", "plan", "guest"]) {
    test(view + " copies only the pressed block and wraps it once", async () => {
      const result = await page(`(() => {
        const [a, b] = cards("${view}");
        const start = writes.length;
        const wrap = () => [a, b].map(el => getComputedStyle(el.querySelector("pre code")).whiteSpace);
        const icon = (card, name) => card.querySelector(name + " svg").dispatchEvent(new MouseEvent("click", { bubbles: true }));
        icon(a, ".code-copy");
        b.querySelector(".code-copy").click();
        icon(b, ".code-wrap");
        const wrapped = wrap();
        b.querySelector(".code-wrap").click();
        return { copies: writes.slice(start), wrapped, restored: wrap() };
      })()`);
      assert.deepEqual(result, { copies: [first, second], wrapped: ["pre", "pre-wrap"], restored: ["pre", "pre"] });
    });
  }

  for (const view of ["timeline", "reviewer"]) {
    test(view + " lets the pointer reach Copy through the visible layout", async () => {
      const { x, y, start } = await until(() => page(`(async () => {
        await document.fonts.ready;
        const button = cards("${view}")[0].querySelector(".code-copy");
        button.scrollIntoView({ block: "center", behavior: "instant" });
        const r = button.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        if (!button.contains(document.elementFromPoint(x, y))) return false;
        window.hit = false;
        button.addEventListener("click", e => { window.hit = e.isTrusted; }, { once: true });
        return { x, y, start: writes.length };
      })()`), view + " Copy button under the pointer");
      for (const type of ["mousePressed", "mouseReleased"])
        await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
      assert.deepEqual(await page(`writes.slice(${start})`), [first]);
      assert.equal(await page("window.hit"), true);
    });
  }

  test("a reopened reviewer nested under the transcript handles each Enter once", async () => {
    const start = await page(`(() => {
      timeline.querySelector(".transcript").append(reviewer);
      reopen();
      return writes.length;
    })()`);
    await until(() => page('cards("reviewer").length === 2'), "the reopened reviewer to draw its answer");
    await page(`cards("reviewer")[0].querySelector(".code-copy").focus()`);
    await press("Enter");
    await page(`cards("reviewer")[0].querySelector(".code-wrap").focus()`);
    await press("Enter");
    assert.deepEqual(await page(`writes.slice(${start})`), [first]);
    assert.deepEqual(await page(`cards("reviewer").map(c => c.querySelector(".code-wrap").getAttribute("aria-pressed"))`), ["true", "false"]);
    await page("document.body.append(reviewer)");
  });

  test("a streamed fence copies the current text and keeps working after closing", async () => {
    const closed = "```text\nshort and longer\n```";
    const lines = ["```text\nshort", closed, closed + "\n\nMore"];
    const copied = await page(`(() => {
      const start = writes.length;
      for (const text of ${JSON.stringify(lines)}) {
        stream(text).querySelector(".code-copy").click();
      }
      return writes.slice(start);
    })()`);
    assert.deepEqual(copied, ["short", "short and longer", "short and longer"]);
  });

  test("email, ticket and prompt drafts copy independently before and after wrapping", async () => {
    const email = "Subject: Café ☕\n\nHi Noor,\n\n  A < B & C.  \n\nThanks,\n林";
    const ticket = "\n\tPlease keep **this** and <b>that</b> literal.\n";
    const prompt = "Explain this code.\n```js\nconst x = 42;\n```\nThen summarize this line.\n" + "λ".repeat(240);
    const drafts = [email, ticket, prompt, email];
    const source = drafts.map(text => ["Suggested wording", "````draft", text, "````", "Commentary"].join("\n")).join("\n\n");
    const result = await page(`(() => {
      const start = writes.length;
      const el = stream(${JSON.stringify(source)});
      el.style.width = "260px";
      const drafts = [...el.querySelectorAll(".code-block")];
      const wide = drafts[2].querySelector("pre");
      const overflow = () => wide.scrollWidth > wide.clientWidth;
      const before = overflow();
      const font = getComputedStyle(wide.querySelector("code"));
      const body = getComputedStyle(el);
      const readable = font.fontFamily === body.fontFamily && font.fontSize === body.fontSize;
      for (const d of drafts) d.querySelector(".code-copy").click();
      drafts[2].querySelector(".code-wrap").click();
      drafts[2].querySelector(".code-copy").click();
      const pressed = drafts.map(d => d.querySelector(".code-wrap").getAttribute("aria-pressed"));
      const after = overflow();
      el.style.width = "";
      return { copies: writes.slice(start), before, after, readable, pressed };
    })()`);
    assert.deepEqual(result, { copies: [...drafts, prompt], before: false, after: true, readable: true,
      pressed: ["true", "true", "false", "true"] });
  });

  test("Performance mode keeps the open draft plain and the closed one copyable", async () => {
    const result = await page(`(() => {
      const previous = prefs.get("performanceMode");
      try {
        prefs.set("performanceMode", true);
        const open = ${JSON.stringify("```draft\nSubject: Weekend\n\nA < B")};
        const card = stream(open);
        const plain = card.querySelector(".md-plain")?.textContent;
        const openButtons = card.querySelectorAll("button").length;
        stream(open + ${JSON.stringify("\n```")});
        const wrap = card.querySelector(".code-wrap");
        wrap.click();
        stream(open + ${JSON.stringify("\n```\n\nCommentary")});
        const copy = card.querySelector(".code-copy");
        copy.click();
        return { plain, openButtons, same: wrap === card.querySelector(".code-wrap"),
          pressed: wrap.getAttribute("aria-pressed"), label: copy.getAttribute("aria-label"), copied: writes.at(-1) };
      } finally { prefs.set("performanceMode", previous); }
    })()`);
    assert.deepEqual(result, { plain: "```draftSubject: WeekendA < B", openButtons: 0, same: true,
      pressed: "false", label: "Copy draft", copied: "Subject: Weekend\n\nA < B" });
  });

  test("refusing both clipboard paths explains the failed copy", async () => {
    const error = await page(`(async () => {
      const write = navigator.clipboard.writeText;
      navigator.clipboard.writeText = async () => { throw new DOMException("Denied", "NotAllowedError"); };
      try {
        cards("file")[0].querySelector(".code-copy").click();
        await new Promise(r => setTimeout(r, 0));
        return document.querySelector(".zc-toast.err")?.textContent;
      } finally { navigator.clipboard.writeText = write; }
    })()`);
    assert.match(error, /Could not copy the code: (the browser did not allow it|the page was not in focus)/);
  });
});

// @ts-check
// The message box keeps the browser's undo (the bug hunt of 11-02, sa_99f2d575): a paste whose lines end with a new line
// — lines copied from an editor almost always do — and Shift+Enter went in through the browser's own inserts, and then
// the box drew itself again over what Chrome wrote: Ctrl+Z took back neither them nor the words typed before. Driven in
// a real Chrome (headless, over its DevTools protocol, on a throwaway profile): the box as the harness loads it, from
// src/ui, in a page of its own; real keys for typing, Shift+Enter, Backspace and Ctrl+Z, and a paste's own
// `beforeinput` with its plain text (the machine's clipboard is never touched). Without a Chrome or an Edge the suite
// says so and skips.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";

// The box in a page of its own, styled as the harness styles it (harness.css's `.composer-input`), one line 20px high.
// Each time the box draws itself again (`replaceChildren`, what its `draw` does) is counted.
const PAGE = `<!doctype html><meta charset="utf-8">
<style>.composer-input { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 20px; font: 16px/20px sans-serif; width: 400px; }</style>
<div id="host"></div>
<script type="module">
  import { createRichBox, textOfNodes } from "/ui/harness/composer/rich-box.js";
  window.textOfNodes = textOfNodes;
  const box = createRichBox();
  document.getElementById("host").append(box);
  const draw = box.replaceChildren.bind(box);
  window.redraws = 0;
  box.replaceChildren = (...nodes) => { window.redraws++; draw(...nodes); };
  window.box = box;
</script>`;

describe("the message box, in Chrome, keeps the browser's undo", { skip: chromeSkip }, () => {
  const { page, press, type } = chromePage(PAGE, "!!window.box");
  const undo = () => press("z", { ctrl: true });
  /** A paste of plain text, its `beforeinput` as the browser sends it. @param {string} words */
  const paste = (words) =>
    page(`(() => { const d = new DataTransfer(); d.setData("text/plain", ${JSON.stringify(words)}); box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", dataTransfer: d, bubbles: true, cancelable: true })); })()`);
  /** The box as it stands: its text, the times it drew itself again since `fresh`, the lines it shows. @returns {Promise<{ value: string, redraws: number, lines: number }>} */
  const now = () => page(`({ value: box.value, redraws: window.redraws, lines: Math.round(box.getBoundingClientRect().height / 20) })`);
  /** The box empty and focused, its count of redraws at nought; words typed into it where given. @param {string} [typed] */
  const fresh = async (typed = "") => {
    await page(`box.value = ""; box.focus(); window.redraws = 0`);
    if (typed) await type(typed);
  };

  // (fails before: yes — Chrome's line break at the end is two new lines, "abc" "\n" "\n"; the box drew itself again
  // over them, and Ctrl+Z took back neither the new line nor the words typed before it)
  test("Shift+Enter at the end of the words: its new line and its line, the box as Chrome left it, and Ctrl+Z takes back the new line, then the words", async () => {
    await fresh("abc");
    await press("Enter", { shift: true });
    assert.deepEqual(await now(), { value: "abc\n", redraws: 0, lines: 2 });
    await type("d");
    assert.equal((await now()).value, "abc\nd", "the words go on in the new line");
    await undo();
    assert.equal((await now()).value, "abc\n");
    await undo();
    assert.equal((await now()).value, "abc", "the new line taken back");
    await undo();
    assert.equal((await now()).value, "", "the words typed before it too");
  });

  // (fails before: yes — the paste went in as "one\ntwo\n" with no line break after it: read back it lost its last new
  // line, and the box drew itself again from the words)
  test("a paste whose lines end with a new line, at the end: its words and its last line, the box as Chrome left it, and Ctrl+Z takes it back, then the words typed before", async () => {
    await fresh("ab");
    await paste("one\ntwo\n");
    assert.deepEqual(await now(), { value: "abone\ntwo\n", redraws: 0, lines: 3 });
    await undo();
    assert.equal((await now()).value, "ab", "the paste taken back");
    await undo();
    assert.equal((await now()).value, "", "the words typed before it too");
  });

  // (fails before: yes — the whole box selected, the paste took its words but not its last line break, which Chrome
  // dropped: one new line short, the box was drawn again)
  test("a paste ending with a new line over the whole box, and Shift+Enter after the box's last line break: no redraw, and Ctrl+Z takes each back", async () => {
    await fresh("ab");
    await press("Enter", { shift: true });
    await press("a", { ctrl: true });
    await paste("x\n");
    assert.deepEqual(await now(), { value: "x\n", redraws: 0, lines: 2 });
    await press("Enter", { shift: true });
    assert.deepEqual(await now(), { value: "x\n\n", redraws: 0, lines: 3 });
    await undo();
    assert.equal((await now()).value, "x\n");
    await undo();
    assert.equal((await now()).value, "ab\n", "the words the paste replaced");
  });

  // (fails before: yes — Backspace of a last line's one character, or of a new line at the end, leaves Chrome's own line
  // break at the end of the box, which the box drew again: Ctrl+Z took nothing back)
  test("Backspace at the end, where Chrome leaves a line break of its own: no redraw, and Ctrl+Z puts back what it took", async () => {
    await fresh("abc");
    await press("Enter", { shift: true });
    await type("d");
    await press("Backspace");
    assert.deepEqual(await now(), { value: "abc\n", redraws: 0, lines: 2 });
    await press("Backspace");
    assert.deepEqual(await now(), { value: "abc", redraws: 0, lines: 1 });
    await undo();
    assert.equal((await now()).value, "abc\nd", "both Backspaces, one step of Chrome's undo");
    await undo();
    assert.equal((await now()).value, "abc\n", "then the word typed");
  });

  // (fails before: yes — a Hunter's of 11-02: the whole box selected and deleted, Chrome leaves a line break of its own,
  // which the box drew away for its placeholder to show: Ctrl+Z put nothing back, and the empty draft was kept)
  test("the whole box deleted, where Chrome leaves a line break of its own: no redraw, marked empty, and Ctrl+Z puts the words back", async () => {
    await fresh("abc");
    await press("a", { ctrl: true });
    await press("Backspace");
    const gone = await page(`({ value: box.value, redraws: window.redraws, empty: box.classList.contains("is-empty"), kids: [...box.childNodes].map((n) => n.nodeName) })`);
    assert.deepEqual(gone, { value: "", redraws: 0, empty: true, kids: ["BR"] }, "as Chrome left it, its placeholder's mark on");
    await undo();
    assert.deepEqual(await page(`({ value: box.value, empty: box.classList.contains("is-empty") })`), { value: "abc", empty: false });
  });

  test("Shift+Enter in the middle of the words, and a paste of lines there: no redraw, and Ctrl+Z takes each back", async () => {
    await fresh("abcd");
    await page(`box.setSelectionRange(2, 2)`);
    await press("Enter", { shift: true });
    assert.deepEqual(await now(), { value: "ab\ncd", redraws: 0, lines: 2 });
    await paste("one\ntwo\n");
    assert.deepEqual(await now(), { value: "ab\none\ntwo\ncd", redraws: 0, lines: 4 });
    await undo();
    assert.equal((await now()).value, "ab\ncd");
    await undo();
    assert.equal((await now()).value, "abcd");
  });

  test("what the box must draw it still draws: a tag's words typed become the chat's link", async () => {
    await fresh("see ");
    await type("[agent](chat:abc123)");
    const after = await page(`({ value: box.value, redraws: window.redraws, link: box.querySelector("[data-tag]")?.getAttribute("data-chat") })`);
    assert.deepEqual(after, { value: "see [agent](chat:abc123)", redraws: 1, link: "abc123" });
  });

  // (fails before: no — the caret was read from a copy of the range before it; this holds the read in place, which no
  // longer copies the box at every key, to the copy's at every point)
  test("the caret read in place is the offset a copy of the range reads, at every point of a box with lines, a tagged chat and Chrome's own markup", async () => {
    await fresh();
    const read = () =>
      page(`(() => {
        const s = getSelection();
        const points = [];
        const walk = (n) => {
          const end = n.nodeType === 3 ? n.data.length : n.childNodes.length;
          for (let i = 0; i <= end; i++) points.push([n, i]);
          for (const k of n.childNodes) walk(k);
        };
        walk(box);
        const out = [];
        for (const [n, i] of points) {
          s.setBaseAndExtent(n, i, n, i);
          const r = document.createRange();
          r.setStart(box, 0);
          r.setEnd(n, i);
          out.push([box.selectionStart, textOfNodes(r.cloneContents().childNodes, false).length]);
          // A selection from the box's start to the point: its end read the same way.
          s.setBaseAndExtent(box, 0, n, i);
          out.push([box.selectionEnd, textOfNodes(r.cloneContents().childNodes, false).length]);
        }
        return out;
      })()`);
    await page(`box.value = "ab\\ncd [agent](chat:abc123) ef\\n\\ngh\\n"; box.focus()`);
    const drawn = await read();
    assert.ok(drawn.length > 20, "points in the box as it draws itself");
    assert.deepEqual(drawn.filter(([a, b]) => a !== b), [], "the box as it draws itself");
    // Chrome's own markup within it: a block of its own, a span around words, as an insert may leave them.
    await page(`box.innerHTML = "ab<div>cd <span>e<b>f</b></span></div><div><br></div>gh"; box.focus()`);
    const chromes = await read();
    assert.deepEqual(chromes.filter(([a, b]) => a !== b), [], "markup the browser wrote");
  });
});

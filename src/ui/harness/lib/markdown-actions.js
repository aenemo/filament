// @ts-check
import { copyText } from "./clipboard.js";

/** Listen on the view that owns the Markdown, including blocks added as a reply streams.
 * @param {Event} e */
export function onCodeClick(e) {
  const button = /** @type {Element | null} */ (e.target)?.closest?.("button.code-copy, button.code-wrap");
  const block = button?.closest(".code-block");
  if (!button || !block) return;
  e.stopPropagation(); // A conversation can itself be inside the transcript.
  if (button.classList.contains("code-wrap")) {
    button.setAttribute("aria-pressed", String(block.classList.toggle("wrap")));
  } else {
    const what = block.getAttribute("data-lang") === "draft" ? "the draft" : "the code";
    void copyText(block.querySelector("pre")?.textContent || "", { what, el: button });
  }
}

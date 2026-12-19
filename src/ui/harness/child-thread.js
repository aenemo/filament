// @ts-check
// New child thread… (the owner's of 12-19, a chat's menu): an empty thread of the chat the person starts themselves, in
// its folder on its model (app/threads.js `child`), named, or named by its first message as a new chat is. Its lead's
// agent is told of it, with its id, only where the person ticks it (off by default). Made, it opens for its first
// message.
import { h } from "../lib/dom.js";
import { api } from "./lib/api.js";
import { dialog } from "./lib/ui.js";

/**
 * @param {{ id: string, title?: string | null, preview?: string | null }} lead  the chat's row
 * @param {(id: string) => unknown} made  the thread made, by its id: the page opens it
 */
export function newChildThread(lead, made) {
  const name = String(lead.title || lead.preview || "").trim() || "this chat";
  const input = /** @type {HTMLInputElement} */ (h("input", { class: "zc-input", type: "text", maxlength: "120", placeholder: "Named by its first message", "aria-label": "Its name" }));
  const tell = /** @type {HTMLInputElement} */ (h("input", { type: "checkbox", class: "child-tell-box" }));
  tell.checked = false;
  const why = h("p", { class: "child-why hidden", role: "alert" });
  let saving = false;
  const create = async () => {
    if (saving) return;
    saving = true;
    try {
      /** @type {any} */
      const r = await api(`/sessions/${encodeURIComponent(lead.id)}/child`, { method: "POST", body: { title: input.value, tell: tell.checked } });
      d.close(true);
      await made(String(r.thread.id));
    } catch (e) {
      saving = false;
      why.textContent = String(/** @type {any} */ (e)?.message || e);
      why.classList.remove("hidden");
      input.focus();
    }
  };
  const d = dialog({
    title: "New child thread",
    description: `A thread of “${name}”, in its folder and on its model. You write its first message.`,
    cls: "child-thread",
    body: h("div", { class: "flex flex-col gap-2" },
      input,
      h("label", { class: "child-tell" }, tell, h("span", {}, `Tell “${name}” it started, with its id`)),
      why),
    guard: () => !saving,
    actions: [
      { label: "Cancel", variant: "outline", onClick: () => d.close() },
      { label: "Create", onClick: () => void create() },
    ],
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void create();
    }
  });
  input.focus();
}

// @ts-check
import { prettyModel } from "./families.js";

export const AUTOMATIC_LEARNING = "Automatic uses an eligible provider for the chat’s compaction model or chat model. It skips coding agent accounts.";

/** @typedef {{ kind: string, agents: string[], destinations: string[] }} Target */
/** @param {Target} target */
export function learningNotice(target) {
  const where = target.destinations.join(", ");
  return `Memory sends chat text to ${where}.` + (target.agents.length
    ? ` Calls through ${target.agents.join(", ")} use account quota and may incur charges. Filament requests a temporary session.`
    : target.kind === "local-provider" && target.destinations.length === 1 ? " This server runs on this machine." : " Provider charges may apply.");
}

/** @param {{ m: typeof import("../../lib/dom.js").h, picker: typeof import("../composer/model.js").createModelSelect, models: any[], families: any[], saved: string,
 * defaultDesc: string, save: (body: { summarizer: string, reviewed?: Target }) => Promise<void>, align?: "start" | "end" }} o */
export function learningPicker({ m, picker, models, families, saved, defaultDesc, save, align }) {
  const paused = saved === "off";
  const current = paused || saved === "auto" ? "" : saved;
  const review = m("div", { class: "mset-review", role: "group", "aria-label": "Review Memory model", hidden: "" });
  let busy = false;
  /** @param {string} name @param {Target} [reviewed] */
  async function commit(name, reviewed) {
    if (busy) return;
    busy = true;
    review.hidden = true;
    pick.setLocked("Saving…");
    pause.disabled = true;
    try {
      await save({ summarizer: name, ...(reviewed ? { reviewed } : {}) });
    } finally {
      busy = false;
      pick.setLocked(null);
      pause.disabled = false;
    }
  }
  /** @type {HTMLElement} */
  let trigger;
  function cancel() {
    if (review.hidden) return false;
    review.hidden = true;
    review.replaceChildren();
    trigger?.focus?.();
    return true;
  }
  /** @param {string} name @param {HTMLElement} [origin] */
  function choose(name, origin) {
    trigger = origin || pick.el;
    pick.set(current);
    if (busy) return;
    const model = models.find((row) => row.id === name);
    if (!model) return;
    const target = model.memory;
    if (!target?.agents?.length && !model?.codingAgent && !(target?.destinations?.length > 1)) return void commit(name, target);
    if (!target) {
      review.replaceChildren("Reload to check this agent before choosing it.");
      review.hidden = false;
      return;
    }
    const back = action("Cancel", cancel);
    const confirm = action("Use this model", () => void commit(name, target), true);
    review.replaceChildren(m("strong", {}, prettyModel(name)), m("span", {}, learningNotice(target)),
      m("div", { class: "mset-actions" }, back, confirm));
    review.hidden = false;
    back.focus?.();
  }
  /** @param {string} label @param {() => void} onclick */
  function action(label, onclick, primary = false) {
    return m("button", { class: `zc-btn zc-btn-v-${primary ? "default" : "ghost"} zc-btn-s-sm`, type: "button", onclick }, label);
  }
  review.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
  });
  const pick = picker({
    onChange: choose, onUseDefault: () => void commit(""), defaultDesc, align,
    blank: paused || !models.length ? "Choose model" : "Automatic",
  });
  pick.el.setAttribute("aria-label", "Memory's model");
  pick.setModels(models);
  pick.setFamilies(families);
  pick.set(current);
  const pause = action(paused ? "Use automatic" : current ? "Pause learning" : "Don’t learn yet", () => void commit(paused ? "" : "off"));
  return { pick, pause, review, choose, cancel };
}

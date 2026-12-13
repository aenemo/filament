// @ts-check
// One preview for the chat menu, dropping on a project and returning a chat to its previous folder.
import { h } from "../lib/dom.js";
import { api } from "./lib/api.js";
import { ICONS } from "./lib/icons.js";
import { MODES } from "./composer/mode.js";
import { dialog, toast } from "./lib/ui.js";
import { state } from "./state.js";

/** @param {any} s @param {Set<string>} spaces */
export function moveChoices(s, spaces) {
  const outside = state.outsideProject;
  const projects = (state.projects || []).filter((p) => p.id && p.id !== "none" && p.cwd &&
    !p.archived && !p.outside && p.id !== outside?.id && p.id !== s.project && !spaces.has(p.id));
  const choices = projects.map((p) => ({ id: String(p.id), name: String(p.name || p.cwd), cwd: String(p.cwd), outside: false }));
  choices.sort((a, b) => a.name.localeCompare(b.name) || a.cwd.localeCompare(b.cwd));
  if (!outside?.archived && s.project !== outside?.id)
    choices.push({ id: outside?.id || "", name: "No Project", cwd: outside?.cwd || "", outside: true });
  return choices;
}

const changed = "This chat or project changed. Open the move again.";
const pending = "A message is waiting in this chat. Send or remove it before moving the chat.";
const post = (/** @type {string} */ id, /** @type {any} */ body) => api(`/memory/sessions/${encodeURIComponent(id)}/move`, { method: "POST", body });
const count = (/** @type {number} */ n) => n === 1 ? "1 memory" : n + " memories";

/** @param {any} plan */
function effects(plan) {
  const from = MODES.find((m) => m.id === plan.fromPermissions);
  const mode = MODES.find((m) => m.id === plan.permissions);
  const changes = from && mode && from !== mode;
  return h("dl", {},
    h("dt", {}, "Moves"), h("dd", {}, plan.items ? h("details", {},
      h("summary", {}, "This chat and " + count(plan.items)),
      ...plan.memories.map((/** @type {any} */ m) => h("p", {}, h("strong", {}, m.kind + " "), m.text))) : "Just this chat. No memories move."),
    h("dt", {}, "Stays"), h("dd", {}, "Files and changes stay in ", h("code", {}, plan.fromCwd),
      plan.undo ? ". Undo doesn’t restore approvals or cleared settings." : ". Approvals don’t transfer.",
      plan.originalReset?.length ? h("p", {}, "Settings affected by the original move", h("br"), h("code", {}, plan.originalReset.join(", "))) : null),
    h("dt", {}, "Works in"), h("dd", {}, h("code", {}, plan.cwd),
      plan.resolvedCwd !== plan.cwd ? h("p", {}, "Resolves to ", h("code", {}, plan.resolvedCwd)) : null,
      plan.make ? h("p", {}, "Filament will set up the No Project folder.") : null),
    h("dt", {}, "Changes"), h("dd", {}, "The instructions and permissions for ", h("strong", {}, plan.name), " apply.",
      mode ? h("p", {}, changes ? "Permission mode changes from " + from.label + " to " : "Permission mode stays ",
        h("strong", { class: changes && mode.warn ? "move-warn" : "" }, mode.label), ".") : null,
      plan.reset.length ? h("details", {}, h("summary", {}, "Settings that change"), h("code", {}, plan.reset.join(", ")),
        plan.undo ? null : h("p", {}, "Undo won’t restore cleared settings.")) : null));
}

/** @param {any} plan @param {any} back */
function exactReturn(plan, back) {
  return back.id === plan.id && back.to === plan.from && back.from === plan.to &&
    back.cwd === plan.fromCwd && back.resolvedCwd === plan.fromResolvedCwd && back.fromCwd === plan.cwd &&
    back.fromResolvedCwd === plan.resolvedCwd && back.permissions === plan.fromPermissions &&
    !back.make && !plan.reset.length && !back.originalReset?.length && !back.reset.length &&
    back.items === plan.items && back.memories.length === plan.items &&
    back.memories.every((/** @type {any} */ m, /** @type {number} */ i) => {
      const prev = plan.memories[i];
      return prev?.id === m.id && prev.kind === m.kind && prev.text === m.text;
    });
}

/**
 * @param {{ allowed: () => boolean, session: (id: string) => any, spaces: () => Set<string>,
 *   menu: (s: any, anchor: HTMLElement) => void, pending: (id: string) => boolean,
 *   moved: (r: any, submitted: any) => void }} o
 */
export function createProjectMoves(o) {
  let arrival = { id: "", project: "", until: 0 };
  const returning = new Set();
  /** @param {any} s */
  const eligible = (s) => !!(o.allowed() && s?.native && s.project && s.project !== "none" && s.cwd &&
    !s.archived && !s.threadOf && !s.threads && !s.continues && !s.fromAgents && !s.remoteThread &&
    !s.there && !s.beside && (!s.kind || s.kind === "interactive" || s.kind === "fork"));

  /** @param {any} result @param {any} submitted @param {any} plan */
  function finish(result, submitted, plan) {
    arrival = { id: result.id, project: result.to, until: Date.now() + 2000 };
    o.moved(result, submitted);
    const live = o.session(result.id);
    if (live && live.project !== result.to) return toast(changed, "err");
    const what = result.items ? count(result.items) + " went with it." : "No memories moved.";
    toast(`${result.undo ? "Moved" : "Moved back"} to ${result.name}. ${what} Files stayed in ${plan.fromCwd}.`, "", result.undo ? {
      action: { label: "Undo", onClick: () => void undoNow(plan, result.undo) },
    } : {});
  }

  /** @param {any} plan @param {string} undo */
  async function undoNow(plan, undo) {
    const id = plan.id;
    if (returning.has(id)) return;
    const current = () => {
      const s = o.session(id);
      if (!eligible(s) || s.project !== plan.to || s.cwd !== plan.cwd || s.projectMove !== undo) throw new Error(changed);
      if (o.pending(id)) throw new Error(pending);
      return s;
    };
    returning.add(id);
    try {
      current();
      const back = await post(id, { undo, preview: true });
      const submitted = current();
      if (back.undo !== undo) throw new Error(changed);
      if (!exactReturn(plan, back)) return open(submitted, undefined, undo, back);
      const result = await post(id, { undo });
      finish(result, submitted, back);
    } catch (/** @type {any} */ e) {
      toast(String(e?.message || e), "err");
    } finally {
      returning.delete(id);
    }
  }

  /** @param {any} s @param {string | undefined} [target] @param {string} [undo] @param {any} [review] */
  function open(s, target, undo, review) {
    const id = String(s.id);
    const here = () => {
      const live = o.session(id);
      return eligible(live) && live.project === s.project && live.cwd === s.cwd && (!undo || live.projectMove === undo);
    };
    if (!here()) return toast(changed, "err");
    const choices = moveChoices(s, o.spaces());
    if (!undo && target !== undefined && !choices.some((p) => p.id === target)) return toast(changed, "err");
    const select = h("select", { class: "set-select", "aria-label": "Destination project", onchange: () => void preview() },
      h("option", { value: "*", disabled: "" }, "Choose a project"),
      ...choices.map((p) => h("option", { value: p.id, label: p.cwd ? p.name + " · " + p.cwd : p.name }, p.name)));
    select.value = target ?? "*";
    const details = h("div", { class: "move-details", "aria-live": "polite" });
    const body = h("div", { class: "move-body" }, undo ? null : select, details);
    let saving = false, request = 0;
    /** @type {any} */
    let ready = null;
    const sheet = dialog({
      title: undo ? "Undo move" : "Move to project", body, cls: "move-project",
      description: s.title || s.preview || "Untitled chat", glyph: h("span", { class: "move-glyph", html: ICONS.folder }),
      guard: () => !saving, onClose: () => { request++; },
      actions: [
        { label: "Cancel", variant: "outline", onClick: () => sheet.close() },
        { label: undo ? "Undo move" : "Move chat", onClick: () => void apply() },
      ],
    });
    const confirm = /** @type {HTMLButtonElement} */ (sheet.el.querySelector(".zc-dialog-foot")?.lastElementChild);
    if (!undo) select.focus();
    const problem = (/** @type {any} */ e) => {
      ready = null;
      confirm.disabled = true;
      details.replaceChildren(h("p", { role: "alert" }, String(e?.message || e)));
      if (here() && (undo || choices.length)) details.append(h("button", {
        type: "button", class: "outline", onclick: () => void preview(),
      }, "Refresh preview"));
    };
    async function preview(initial = null) {
      if (saving) return;
      const asked = ++request;
      ready = null;
      confirm.disabled = true;
      if (!here()) return problem(changed);
      if (!undo && select.value === "*" && choices.length) return details.replaceChildren();
      const choice = choices.find((p) => p.id === select.value);
      if (!undo && !choice) return problem("Add another project first.");
      if (o.pending(id)) return problem(pending);
      const input = undo ? { undo } : choice?.outside ? { outside: true } : { to: choice?.id };
      details.replaceChildren(h("p", {}, "Checking the working folder…"));
      try {
        const plan = initial ?? await post(id, { ...input, preview: true });
        if (asked !== request) return;
        if (!here() || plan.id !== id || plan.from !== s.project || (undo ? plan.undo !== undo : choice?.id && plan.to !== choice.id))
          return problem(changed);
        details.replaceChildren(effects(plan));
        ready = { plan, body: undo ? input : { ...input, version: plan.version } };
        confirm.disabled = false;
      } catch (e) {
        if (asked === request) problem(e);
      }
    }
    async function apply() {
      if (!ready || saving) return;
      if (!here()) return problem(changed);
      if (o.pending(id)) return problem(pending);
      saving = true;
      confirm.disabled = select.disabled = true;
      const submitted = o.session(id);
      let result;
      try {
        result = await post(id, ready.body);
      } catch (e) {
        saving = select.disabled = false;
        return problem(e);
      }
      if (ready.body.outside && !state.outsideProject) state.outsideProject = { id: result.to, cwd: result.cwd };
      sheet.close(true);
      finish(result, submitted, ready.plan);
    }
    void preview(review);
  }

  /** @param {any} s */
  function items(s) {
    if (!eligible(s)) return [];
    const list = /** @type {any[]} */ ([{ label: "Move to project…", icon: "folder", onClick: () => open(s) }]);
    if (s.projectMove) list.push({ label: "Undo move…", icon: "undo", onClick: () => open(s, undefined, s.projectMove) });
    else if (s.previousProject) {
      list.push({ label: "Undo move", icon: "undo", disabled: true, desc: "This chat has a new turn." });
      const back = moveChoices(s, o.spaces()).find((p) => p.id === s.previousProject);
      if (back) list.push({ label: "Move back to " + back.name + "…", icon: "folder", onClick: () => open(s, back.id) });
    }
    return list;
  }

  // Only a drag that started on a local chat in this bar may claim a drop. No file or chat text is put on the drag.
  const type = "application/x-filament-chat-move";
  const strip = h("div", { class: "project-drops hidden" });
  /** @type {{ source: any, ids: Set<string> } | null} */
  let drag = null;
  /** @type {HTMLElement | null} */
  let lit = null;
  /** @param {HTMLElement | null} el */
  function highlight(el) {
    if (lit === el) return;
    lit?.classList.remove("move-over");
    lit = el;
    el?.classList.add("move-over");
  }
  function end() {
    if (!drag) return;
    drag = null;
    for (const event of ["dragend", "drop", "pointerdown", "blur"]) removeEventListener(event, end);
    highlight(null);
    strip.classList.add("hidden");
    strip.replaceChildren();
  }
  /** @param {DragEvent} e */
  function over(e) {
    if (!drag || !e.dataTransfer?.types.includes(type)) return;
    const el = /** @type {HTMLElement} */ (e.target)?.closest?.("[data-move-to]");
    const to = el?.getAttribute("data-move-to");
    if (to == null || (to !== "*" && !drag.ids.has(to))) return highlight(null);
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    highlight(/** @type {HTMLElement} */ (el));
    if (e.type === "drop") {
      const source = drag.source;
      end();
      open(source, to === "*" ? undefined : to);
    }
  }
  /** @param {string} id */
  function row(id) {
    const session = o.session(id);
    if (!eligible(session)) return null;
    return {
      attrs: {
        draggable: "true",
        "data-just-moved": arrival.id === id && session.project === arrival.project && Date.now() < arrival.until ? "" : null,
        ondragstart: (/** @type {DragEvent} */ e) => {
          end();
          const s = o.session(id);
          if (!eligible(s) || !e.dataTransfer) return e.preventDefault();
          const choices = moveChoices(s, o.spaces());
          if (!choices.length) return e.preventDefault();
          e.dataTransfer.setData(type, "move");
          e.dataTransfer.effectAllowed = "move";
          drag = { source: s, ids: new Set(choices.map((p) => p.id)) };
          for (const event of ["dragend", "drop", "pointerdown", "blur"]) addEventListener(event, end);
          const outside = choices.find((p) => p.outside);
          if (choices.some((p) => !p.outside)) strip.append(h("div", { "data-move-to": "*" }, "Choose project…"));
          if (outside) strip.append(h("div", { "data-move-to": outside.id }, "No Project"));
          strip.classList.remove("hidden");
        },
        ondragend: end,
      },
      button: h("button", {
        type: "button", class: "ghost icon chat-more", "aria-label": "Chat actions", "aria-haspopup": "menu", html: ICONS.ellipsis,
        onkeydown: (/** @type {KeyboardEvent} */ e) => e.stopPropagation(),
        onclick: (/** @type {MouseEvent} */ e) => {
          e.stopPropagation();
          const s = o.session(id);
          if (s) o.menu(s, /** @type {HTMLElement} */ (e.currentTarget));
        },
      }),
    };
  }
  /** @param {string} ref */
  function review(ref) {
    const [id, from, action] = ref.split("/");
    const s = o.session(id);
    if (!eligible(s) || s.project !== from) return toast(changed, "err");
    if (action.startsWith("undo-")) {
      if (!s.projectMove || s.projectMove !== action.slice(5)) return toast(changed, "err");
      return open(s, undefined, s.projectMove);
    }
    const target = moveChoices(s, o.spaces()).find((p) => p.outside ? action === "outside" : action === "to-" + p.id);
    if (!target) return toast(changed, "err");
    open(s, target.id);
  }

  return { row, items, eligible, review, strip, over, leave: () => highlight(null) };
}

// @ts-check
// One preview for the chat menu, dropping on a project and returning a chat to its previous folder.
import { h } from "../lib/dom.js";
import { api } from "./lib/api.js";
import { ICONS } from "./lib/icons.js";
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
    choices.unshift({ id: outside?.id || "", name: "No Project", cwd: outside?.cwd || "", outside: true });
  return choices;
}

/**
 * @param {{ allowed: () => boolean, session: (id: string) => any, spaces: () => Set<string>,
 *   menu: (s: any, anchor: HTMLElement) => void, pending: (id: string) => boolean,
 *   moved: (r: any, submitted: any) => void }} o
 */
export function createProjectMoves(o) {
  /** @param {any} s */
  const eligible = (s) => !!(o.allowed() && s?.native && s.project && s.project !== "none" && s.cwd &&
    !s.archived && !s.threadOf && !s.threads && !s.continues && !s.fromAgents && !s.remoteThread &&
    !s.there && !s.beside && (!s.kind || s.kind === "interactive" || s.kind === "fork"));

  /** @param {any} s @param {string | undefined} [target] @param {string} [undo] */
  function open(s, target, undo) {
    const id = String(s.id);
    const here = () => {
      const live = o.session(id);
      return eligible(live) && live.project === s.project && live.cwd === s.cwd && (!undo || live.projectMove === undo);
    };
    const changed = "This chat or project changed. Open the move again.";
    if (!here()) return toast(changed, "err");
    const choices = moveChoices(s, o.spaces());
    if (!undo && target !== undefined && !choices.some((p) => p.id === target)) return toast(changed, "err");
    const selected = target ?? choices[0]?.id;
    const names = new Set(choices.map((p) => p.name));
    const select = h("select", { "aria-label": "Destination project", onchange: () => void preview() },
      ...choices.map((p) => h("option", { value: p.id }, names.size < choices.length && p.cwd ? p.name + " · " + p.cwd : p.name)));
    select.value = selected ?? "";
    const details = h("div", { class: "move-details", "aria-live": "polite" });
    const body = h("div", { class: "move-body" },
      h("strong", {}, s.title || s.preview || "Untitled chat"),
      undo ? null : h("label", {}, "Move to", select), details);
    let saving = false, request = 0;
    /** @type {any} */
    let ready = null;
    const sheet = dialog({
      title: undo ? "Undo move" : "Move to project", body, cls: "move-project",
      guard: () => !saving, onClose: () => { request++; },
      actions: [
        { label: "Cancel", variant: "outline", onClick: () => sheet.close() },
        { label: undo ? "Undo move" : "Move chat", onClick: () => void apply() },
      ],
    });
    const confirm = /** @type {HTMLButtonElement} */ (sheet.el.querySelector(".zc-dialog-foot")?.lastElementChild);
    if (!undo) select.focus();
    const post = (/** @type {any} */ body) => api(`/memory/sessions/${encodeURIComponent(id)}/move`, { method: "POST", body });
    const problem = (/** @type {any} */ e) => {
      ready = null;
      confirm.disabled = true;
      details.replaceChildren(h("p", { role: "alert" }, String(e?.message || e)));
      if (here() && (undo || choices.length)) details.append(h("button", {
        type: "button", class: "outline", onclick: () => void preview(),
      }, "Refresh preview"));
    };
    const pending = "A message is waiting in this chat. Send or remove it before moving the chat.";
    async function preview() {
      const asked = ++request;
      ready = null;
      confirm.disabled = true;
      if (!here()) return problem(changed);
      const choice = choices.find((p) => p.id === select.value);
      if (!undo && !choice) return problem("Add another project first.");
      if (o.pending(id)) return problem(pending);
      const input = undo ? { undo } : choice?.outside ? { outside: true } : { to: choice?.id };
      details.replaceChildren(h("p", {}, "Checking the working folder…"));
      try {
        const plan = await post({ ...input, preview: true });
        if (asked !== request) return;
        if (!here() || plan.id !== id || plan.from !== s.project || (undo ? plan.undo !== undo : choice?.id && plan.to !== choice.id))
          return problem(changed);
        const memories = plan.memories || [];
        details.replaceChildren(
          h("p", {}, plan.fromName, " → ", h("strong", {}, plan.name)),
          h("div", {}, "Next working folder", h("code", {}, plan.cwd),
            plan.resolvedCwd !== plan.cwd ? h("code", {}, "Resolves to " + plan.resolvedCwd) : null),
          ...(plan.make ? [h("p", {}, "Filament will set up the No Project folder.")] : []),
          h("p", {}, "Files and changes stay where they are. The destination’s instructions and permissions apply. Approvals do not move or return with Undo."),
          ...(plan.reset.length ? [h("p", {}, "Settings that change", h("code", {}, plan.reset.join(", ")))] : []),
          memories.length ? h("details", {}, h("summary", {}, `Memories that move (${memories.length})`),
            ...memories.map((/** @type {any} */ m) => h("p", {}, h("strong", {}, m.kind + " "), m.text)))
            : h("p", {}, "No memories move."));
        ready = undo ? input : { ...input, version: plan.version };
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
        result = await post(ready);
      } catch (e) {
        saving = select.disabled = false;
        return problem(e);
      }
      if (ready.outside && !state.outsideProject) state.outsideProject = { id: result.to, cwd: result.cwd };
      sheet.close(true);
      o.moved(result, submitted);
      toast(`Chat moved to ${result.name}.`, "", result.undo ? {
        action: { label: "Undo", onClick: () => open(o.session(id) || s, undefined, result.undo) },
      } : {});
    }
    void preview();
  }

  /** @param {any} s */
  function items(s) {
    if (!eligible(s)) return [];
    const list = [{ label: "Move to project…", icon: "folder", onClick: () => open(s) }];
    if (s.projectMove) list.push({ label: "Undo move…", icon: "undo", onClick: () => open(s, undefined, s.projectMove) });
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
      const choice = to === "*" ? moveChoices(source, o.spaces()).find((p) => !p.outside)?.id : to;
      if (choice === undefined) return toast("The project list changed. Choose a project again.", "err");
      open(source, choice);
    }
  }
  /** @param {string} id */
  function row(id) {
    if (!eligible(o.session(id))) return null;
    return {
      attrs: {
        draggable: "true",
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
          if (outside) strip.append(h("div", { "data-move-to": outside.id }, "No Project"));
          if (choices.some((p) => !p.outside)) strip.append(h("div", { "data-move-to": "*" }, "Choose project…"));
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
  return { row, items, eligible, strip, over, leave: () => highlight(null) };
}

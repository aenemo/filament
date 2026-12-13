// @ts-check
// A flow's box, changed on its sheet (HarnessV4_Flow_Plan F5; the F0 mock's "Edit a box"; HarnessV4_OneAgent_Plan
// OA3): who it is — one of your agents, at its own level or reading only, one of your orchestrators, or your own review — what
// it is asked, which boxes before it it needs (their results are what it is handed, OA-D5), what it sees of your chat
// (its card's choice unless you change it, FL-D7), what it runs on (FL-D13), and whether an agent box is the flow's
// gate (never the first step, needing what it checks: the server says so in words where it is not). Done writes the
// flow's steps through its edit route; nothing runs. A new box comes the same way, at a step's end or as a step of its
// own. And Save as a flow… (F6): the steps kept under a name, to start again on other words.
import { h } from "../../lib/dom.js";
import { ICONS } from "../lib/icons.js";
import { dialog, menu } from "../lib/ui.js";
import { kids } from "../widgets/kit.js";
import { toggle } from "../lib/fields.js";
import { cardIcon, cardTone } from "../lib/agent-cards.js";
import { createModelSelect } from "../composer/model.js";
import { effortChip } from "../lib/effort-chip.js";
import { KIND_TIPS, stepsBody, writeTip } from "../lib/flow.js";

/** @typedef {typeof h} Mk */
/** @typedef {import("../lib/flow.js").Flow} Flow */
/**
 * @typedef {{ id: string, kind: "agent" | "team" | "review", agent: string, meta?: boolean, team?: string, words: string, needs: string[], gate: boolean, readOnly: boolean,
 *   model: string | null, effort?: string, sees: string | null }} BoxBody  `id` "" for a new box: the server gives it one;
 *   `effort` where one is picked; `team` the key of a team's box not moved yet
 */
/** @typedef {{ why: string, boxes: BoxBody[] }} StepBody */

/** What a worker agent box may see of the chat, as its sheet offers it; null is its card's choice. */
export const CARD_SEES = Object.freeze([
  { id: "", label: "Its card's choice", title: "What its card says it sees, as when you ask it yourself" },
  { id: "none", label: "Nothing of this chat", title: "Only the workflow's words and the results it needs" },
  { id: "folded", label: "This chat folded", title: "Each turn's words, one line per tool call, and its reply" },
]);
/** What an orchestrator box reads of the chat; null is the main chat's record. */
export const ORCH_SEES = Object.freeze([
  { id: "", label: "The chat's record", title: "It reads the main chat's record first, alongside the workflow's hand-off" },
  { id: "words", label: "Only the workflow's words", title: "None of the chat: it reads the workflow's words and the results it needs alone" },
]);

/**
 * A new box's first shape: your first worker agent (else first orchestrator), needing what it is given.
 * @param {readonly { tag: string, meta?: boolean }[]} cards @param {string[]} [needs] @returns {BoxBody}
 */
export function newBox(cards, needs = []) {
  const c = cards.find((x) => !x.meta) || cards[0] || null;
  if (c) return { id: "", kind: "agent", agent: c.tag, ...(c.meta ? { meta: true } : {}), words: "", needs: [...needs], gate: false, readOnly: false, model: null, sees: null };
  return { id: "", kind: "agent", agent: "", words: "", needs: [...needs], gate: false, readOnly: false, model: null, sees: null };
}

/** @param {readonly StepBody[]} steps @returns {StepBody[]} */
const copyOf = (steps) => steps.map((s) => ({ why: s.why || "", boxes: s.boxes.map((b) => ({ ...b, needs: [...(b.needs || [])] })) }));

/**
 * The steps after a box's sheet's Done: the box in its place, at its step's end, or in a step of its own after the last.
 * @param {readonly StepBody[]} steps @param {number} step @param {number | null} index @param {BoxBody} box
 */
export function withBox(steps, step, index, box) {
  const out = copyOf(steps);
  if (step >= out.length) out.push({ why: "", boxes: [box] });
  else if (index == null || index < 0) out[step].boxes.push(box);
  else out[step].boxes[index] = box;
  return out;
}
/**
 * The steps without a box; a step it leaves empty goes. A box that needed it needs what it needed instead, so what it
 * is handed still comes from before it.
 * @param {readonly StepBody[]} steps @param {number} step @param {number} index
 */
export function withoutBox(steps, step, index) {
  const gone = steps[step]?.boxes[index];
  const out = copyOf(steps).map((s, i) => (i === step ? { ...s, boxes: s.boxes.filter((_, j) => j !== index) } : s)).filter((s) => s.boxes.length);
  if (!gone?.id) return out;
  for (const s of out) for (const b of s.boxes) {
    if (!b.needs.includes(gone.id)) continue;
    b.needs = [...new Set(b.needs.flatMap((n) => (n === gone.id ? gone.needs || [] : [n])))].filter((n) => n !== b.id);
  }
  return out;
}

/**
 * Open a box's sheet. `index` null: a new box at the step's end; a `step` past the last: a new step.
 * @param {{ flow: Flow, step: number, index: number | null, cards: () => { tag: string, name: string, goodFor?: string, may?: string, meta?: boolean, from?: string | null }[],
 *   models: () => any[],
 *   families?: () => any[], accounts?: () => any[],
 *   write: (steps: StepBody[]) => Promise<boolean> }} io  `write`: the flow's steps through its edit route — true once
 *   the server took them, else it said why; `models`, `families`, `accounts`: the catalogue as the page has it, for
 *   Runs on's picker
 * @param {{ h?: Mk, dialog?: typeof dialog, menu?: typeof menu, modelSelect?: typeof createModelSelect }} [o]  the tests'
 *   fake DOM, dialog, menu and model picker
 */
export function openBoxSheet(io, o = {}) {
  const mk = o.h || h;
  const open = o.dialog || dialog;
  const openMenu = o.menu || menu;
  /** @param {string} name @param {string} [cls] */
  const glyph = (name, cls = "inst-ic") => mk("span", { class: cls, "aria-hidden": "true", html: ICONS[/** @type {keyof typeof ICONS} */ (name)] || "" });
  const steps = /** @type {StepBody[]} */ (copyOf(/** @type {any} */ (stepsBody(io.flow))));
  const fresh = io.index == null || io.step >= steps.length;
  // The boxes before its step, each with its step: what it may need.
  const earlier = steps.slice(0, Math.min(io.step, steps.length)).flatMap((s, i) => s.boxes.map((b) => ({ box: b, step: i })));
  const nameIn = (/** @type {string} */ id) => io.flow.steps.flatMap((s) => s.boxes).find((b) => b.id === id)?.name || id;
  /** @type {BoxBody} */
  const box = fresh
    ? newBox(io.cards(), io.step > 0 ? (steps[Math.min(io.step, steps.length) - 1]?.boxes || []).map((b) => b.id) : [])
    : { ...steps[io.step].boxes[/** @type {number} */ (io.index)] };
  const words = mk("textarea", { class: "fl-input fl-sheet-words", rows: "4", maxlength: "2000", placeholder: "What this box is asked: its part of the workflow", "aria-label": "What it is asked", oninput: () => { box.words = String(/** @type {any} */ (words).value || ""); } });
  /** @type {any} */ (words).value = box.words;
  const body = mk("div", { class: "fl-sheet" });
  const note = mk("p", { class: "fl-note is-warn hidden" });
  let saving = false;

  const card = () => io.cards().find((c) => c.tag === box.agent) || null;
  const isMeta = () => box.kind === "agent" && (card()?.meta === true || box.meta === true);
  const nameOf = () => (box.kind === "review" ? "Your review" : card()?.name || box.agent || "Pick who");
  const where = fresh
    ? io.step >= steps.length ? `a new step, step ${steps.length + 1}` : `step ${io.step + 1}, beside the others`
    : `step ${io.step + 1}`;
  /** A face: your review's, an orchestrator's, or a worker agent's card. @param {Pick<BoxBody, "kind" | "agent" | "meta">} b @param {string} size */
  const faceOf = (b, size) => {
    if (b.kind === "review") return mk("span", { class: `pf ${size} t-gray`, "aria-hidden": "true" }, glyph("user", "pf-ic"));
    const c = io.cards().find((x) => x.tag === b.agent) || null;
    const tone = c ? cardTone(c) : b.meta ? "purple" : "gray";
    const ic = c ? cardIcon(c) : b.meta ? "crown" : "bot";
    return mk("span", { class: `pf ${size} t-${tone}`, "aria-hidden": "true" }, glyph(ic, "pf-ic"));
  };

  /** Who it is: your orchestrators, your worker agents, and your own review. @param {any} anchor */
  const pickWho = (anchor) => {
    const all = io.cards();
    const orchestrators = all.filter((c) => c.meta);
    const workers = all.filter((c) => !c.meta);
    const pick = (/** @type {"agent" | "review"} */ as, /** @type {string} */ id, /** @type {boolean} */ nextMeta = false) => {
      const wasMeta = isMeta();
      // A team's box not moved yet takes the one picked in its team's place (core/flow.js `boxFrom` reads `team` first).
      delete box.team;
      if (as !== box.kind || nextMeta !== wasMeta) delete box.effort;
      if (as === "review") {
        delete box.meta;
        Object.assign(box, { kind: "review", agent: "", gate: false, readOnly: false, sees: null, model: null });
      } else {
        Object.assign(box, {
          kind: "agent",
          agent: id,
          ...(nextMeta ? { meta: true, gate: false } : {}),
          sees: box.kind === "agent" && nextMeta === wasMeta ? box.sees : null,
          model: box.kind === "agent" && nextMeta === wasMeta ? box.model : null,
        });
        if (!nextMeta) delete box.meta;
      }
      paint();
    };
    openMenu([
      ...(orchestrators.length ? [{ type: "label", label: "Orchestrators: lead a thread and delegate" }, ...orchestrators.map((c) => ({ type: "radio", label: c.name, desc: c.goodFor || "", icon: cardIcon(c), checked: box.kind === "agent" && box.agent === c.tag, onClick: () => pick("agent", c.tag, true) }))] : []),
      ...(workers.length ? [{ type: "label", label: "Worker agents" }, ...workers.map((c) => ({ type: "radio", label: c.name, desc: c.goodFor || "", icon: cardIcon(c), checked: box.kind === "agent" && box.agent === c.tag, onClick: () => pick("agent", c.tag, false) }))] : []),
      { type: "label", label: "You" },
      { type: "radio", label: "Your review", desc: KIND_TIPS.review, icon: "user", checked: box.kind === "review", onClick: () => pick("review", "") },
    ], { anchor, width: 340 });
  };
  /** What it sees of the chat. @param {any} anchor */
  const pickSees = (anchor) => {
    const meta = isMeta();
    const list = meta ? ORCH_SEES : CARD_SEES;
    openMenu(list.map((x) => ({ type: "radio", label: x.label, desc: x.title, checked: (box.sees || "") === x.id || (meta && !box.sees && x.id === ""), onClick: () => { box.sees = x.id || null; paint(); } })), { anchor, width: 340 });
  };
  // What it runs on, in the standard model picker: one picker for a worker box and one for an orchestrator box.
  const pickerOf = o.modelSelect || createModelSelect;
  /** @type {Record<string, ReturnType<typeof createModelSelect>>} */
  const pickers = {};
  const runsOn = () => {
    const meta = isMeta();
    const key = meta ? "orchestrator" : "worker";
    const p = pickers[key] || (pickers[key] = pickerOf({
      onChange: (name) => { box.model = name || null; paint(); },
      onUseDefault: () => { box.model = null; paint(); },
      defaultDesc: meta ? "Its orchestrator's backing models, else this chat's model" : "This chat's rows for its card, else its card's models, else this chat's list, else the main agent's model",
      blank: meta ? "Its orchestrator's models" : "Its card's model",
    }));
    p.el.setAttribute("aria-label", "Runs on");
    p.el.classList.toggle("is-default", !box.model);
    p.setModels(io.models() || []);
    p.setFamilies(io.families?.() || []);
    p.setAccounts(io.accounts?.() || []);
    p.set(box.model || "");
    return p.el;
  };
  // How hard it thinks beside its model.
  const effort = effortChip({
    label: "How hard it thinks",
    value: box.effort || "",
    onChange: (l) => { if (l) box.effort = l; else delete box.effort; paint(); },
    model: () => box.model || "",
    families: () => io.families?.() || [],
    inherit: () => (isMeta()
      ? { level: "", words: "As its orchestrator says", desc: "As its orchestrator says, else as the main agent thinks" }
      : { level: "", words: "As its card says", desc: "As its card says, else as the main agent thinks" }),
    mk,
    menu: openMenu,
  });

  /** A row of the sheet: its label, its control. @param {string} label @param {...any} control */
  const row = (label, ...control) => mk("div", { class: "fl-srow" }, mk("span", { class: "fl-sl" }, label), ...kids(control));
  /** A popup button with its words. @param {string} words @param {string} title @param {(anchor: any) => void} fn */
  const popup = (words, title, fn) => {
    const b = mk("button", { class: "fl-popup", type: "button", title, onclick: () => fn(b) }, mk("span", {}, words), glyph("chevronsUpDown", "fl-popup-ic"));
    return b;
  };
  /** One need, ticked or not. @param {string} id @param {string} name @param {string} line @param {boolean} broken */
  const needEl = (id, name, line, broken) => {
    const on = box.needs.includes(id);
    const tick = mk("input", { type: "checkbox", class: "fl-need-tick", "aria-label": `Needs ${name}`, ...(on ? { checked: "" } : {}), onchange: () => {
      box.needs = on ? box.needs.filter((n) => n !== id) : [...box.needs, id];
      paint();
    } });
    const b = earlier.find((x) => x.box.id === id)?.box;
    return mk("label", { class: `fl-need${broken ? " is-broken" : ""}` }, tick, b ? faceOf(b, "s16") : null, mk("span", { class: "fl-need-n" }, name), mk("span", { class: "fl-q" }, line));
  };
  /** Which boxes before it it needs: their results are what it is handed, with your words. */
  const needsOf = () => {
    if (io.step === 0) return [mk("p", { class: "fl-shint" }, "Nothing: the first step is handed your words alone.")];
    const broken = box.needs.filter((n) => !earlier.some((x) => x.box.id === n));
    return [
      mk("div", { class: "fl-needs-list", role: "group", "aria-label": "It needs" },
        ...earlier.map((x) => needEl(x.box.id, nameIn(x.box.id), `step ${x.step + 1}`, false)),
        ...broken.map((n) => needEl(n, nameIn(n), "not before it: untick it, or move a box", true))),
      mk("p", { class: "fl-shint" }, box.needs.length ? "It is handed your words and these results, nothing else." : "It is handed your words alone."),
    ];
  };

  function paint() {
    const c = card();
    const meta = isMeta();
    const sees = (meta ? ORCH_SEES : CARD_SEES).find((x) => x.id === (box.sees || "")) || null;
    const roMeta = meta && c?.may === "read";
    const review = box.kind === "review";
    const tipKey = review ? "review" : meta ? "orchestrator" : "agent";
    body.replaceChildren(...kids([
      mk("div", { class: "fl-sheet-head" }, faceOf(box, "s32"), mk("div", {}, mk("div", { class: "fl-sheet-t" }, nameOf()), mk("div", { class: "fl-q" }, where))),
      row("Who", popup(nameOf(), "One of your orchestrators, one of your worker agents, or your own review", pickWho)),
      mk("p", { class: "fl-shint" }, KIND_TIPS[tipKey]),
      mk("div", { class: "fl-srow is-col" }, mk("span", { class: "fl-sl" }, review ? "What you look at" : "What it is asked"), words),
      mk("div", { class: "fl-srow is-col" }, mk("span", { class: "fl-sl" }, "It needs"), ...needsOf()),
      review ? null : row("It sees", popup(sees?.label || (meta ? "The chat's record" : "Its card's choice"), sees?.title || "", pickSees)),
      review ? null : row("Runs on", runsOn(), (effort.set(box.effort || ""), effort.el)),
      meta
        ? row("Reads only", toggle(mk, roMeta || box.readOnly, "Reads only", () => { if (!roMeta) { box.readOnly = !box.readOnly; paint(); } }), mk("span", { class: "fl-shint is-inline" }, roMeta ? "this orchestrator reads only as it is" : box.readOnly ? "it changes no file of your project" : writeTip({})))
        : null,
      box.kind === "agent" && !meta
        ? row("Reads only", toggle(mk, box.readOnly, "Reads only", () => { box.readOnly = !box.readOnly; paint(); }), mk("span", { class: "fl-shint is-inline" }, box.readOnly ? "it reads, and changes nothing" : "at its card's own level"))
        : null,
      box.kind === "agent" && !meta
        ? row("A gate", toggle(mk, box.gate, "A gate", () => { box.gate = !box.gate; paint(); }), mk("span", { class: "fl-shint is-inline" }, box.gate ? "its answer begins with its verdict; the steps after it wait for go" : "never the first step: it checks the boxes it needs"))
        : null,
      note,
      mk("div", { class: "fl-sheet-foot" }, ...kids([
        fresh ? null : mk("button", { class: "inst-btn is-quiet is-red", type: "button", onclick: () => void remove() }, "Remove the box"),
        mk("span", { class: "th-sp" }),
        mk("button", { class: "inst-btn", type: "button", onclick: () => d.close(true) }, "Cancel"),
        mk("button", { class: "inst-btn is-primary", type: "button", onclick: () => void done() }, fresh ? "Add" : "Done"),
      ])),
    ]));
  }
  /** @param {StepBody[]} next */
  const write = async (next) => {
    if (saving) return;
    saving = true;
    const ok = await io.write(next);
    saving = false;
    if (ok) d.close(true);
  };
  const done = async () => {
    box.words = String(/** @type {any} */ (words).value || "").trim();
    if (box.kind !== "review" && !box.agent) return say("Pick who this box is: one of your orchestrators or worker agents, or your review");
    if (box.kind !== "review" && !box.words) return say("Say what this box is asked: its part of the workflow");
    if (box.kind === "review" && !box.needs.length) return say("Tick what you review: the boxes whose results you look at");
    await write(withBox(steps, io.step, fresh ? null : io.index, box));
  };
  const remove = async () => {
    if (fresh || io.index == null) return;
    await write(withoutBox(steps, io.step, io.index));
  };
  /** @param {string} words */
  const say = (words) => {
    note.replaceChildren(words);
    note.classList.remove("hidden");
  };

  paint();
  const d = open({ title: fresh ? "A new box" : "Change the box", body, wide: false });
  return { body, box, done, remove, close: () => d.close(true) };
}

/**
 * Save as a flow… (F6): its steps under a name, to start again from Agents › Flows on other words. Its words stay its own.
 * @param {{ name: string, copy?: boolean, save: (name: string, copy: boolean) => Promise<boolean> }} io @param {{ h?: Mk, dialog?: typeof dialog }} [o]
 */
export function openSaveSheet(io, o = {}) {
  const mk = o.h || h;
  const open = o.dialog || dialog;
  const name = mk("input", { class: "fl-input", type: "text", maxlength: "80", "aria-label": "Its name" });
  /** @type {any} */ (name).value = io.copy ? "" : io.name;
  const replace = io.copy ? mk("input", { type: "checkbox" }) : null;
  let saving = false;
  const go = async () => {
    const n = String(/** @type {any} */ (name).value || "").trim();
    if (!n || saving) return;
    saving = true;
    const ok = await io.save(n, !!replace && !/** @type {HTMLInputElement} */ (replace).checked);
    saving = false;
    if (ok) d.close(true);
  };
  const body = mk("div", { class: "fl-sheet" },
    mk("p", { class: "fl-shint is-wide" }, "Save the steps, agents, instructions and dependencies for reuse in Agents › Workflows. The objective and results stay in this chat. Remove any issue details you added to the steps first."),
    mk("label", { class: "fl-field" }, mk("span", { class: "fl-field-l" }, "Its name"), name),
    ...(replace ? [mk("label", { class: "fl-note" }, replace, "Allow replacing my saved workflow if the name matches")] : []),
    mk("div", { class: "fl-sheet-foot" }, mk("span", { class: "th-sp" }),
      mk("button", { class: "inst-btn", type: "button", onclick: () => d.close(true) }, "Cancel"),
      mk("button", { class: "inst-btn is-primary", type: "button", onclick: () => void go() }, "Save")));
  const d = open({ title: io.copy ? "Save a copy" : "Save as a workflow", body });
  return { body, go };
}

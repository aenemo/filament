// @ts-check
// Library › Agents (HarnessV4_Tasks E15 steps 2, 4, 6 and 7; proposal_ux §4.15, phase 7; U13, "Agents, one thing"; the
// plan's p8, Teams became orchestrators): the orchestrators you pick in a chat's model picker and the worker agents you
// keep across chats, made and changed here — one page, no tabs (U13-D4). An agent is kept as a card: the tag you type
// after @, its name, the line that says what it is good for, how it thinks, what it may do, the model it runs on and
// what it sees of the chat. One kind of worker agent (HarnessV4_OneAgent_Plan OA1): any can be asked, and does what its
// card's level lets it. The page, top to bottom: the Orchestrators; the Agents — yours first —, one list; under them,
// Every sub-agent: how soon each compacts (`agentLoop.subagents.lineMost`), a row of Filament's settings as Settings
// draws them. A card says in chips what it may do, what it sees, its model where it names one; where its own model
// cannot run an agent now, it says why. Its foot holds its one tick, "Your agent may use it" (step 3, U13-D9): the
// ticked agents are whom the main agent of every chat that chose no list of its own may ask by itself — Builder and
// Reviewer say in grey that it always can, and your copy of either takes its place where the copy is ticked —, and its
// Edit: every part of a card changes there, a shipped one's too, in place (HarnessV4_ShippedAgents_Plan SA4): a part of
// a shipped card you changed carries its "changed" mark and Put back, and where Filament's words for it moved since you
// changed it, a line says so with Show and Take Filament's; the card says "changed by you", and Put back as it ships
// gives it back whole. Its tools are switches that only take away (SA2). Pressed, a card opens across its row to its
// whole, with who uses it — the starts that launch it — and Make a copy, and Delete on yours, Put back as it ships on a
// shipped one you changed. A card names its models first choice first (the owner's 10-19 list): the next takes over
// where one cannot run, has no room or its provider fails; where its first cannot run now, the card says the one it
// runs on meanwhile. How to use them, beside New orchestrator… and New agent… at the page's head, opens the guide over
// the lists — how you use them, in a chat, never from here, and a word on the coding agents' own sub-agents, which
// Filament shows but does not keep —, closed until it is pressed. One column, its grids as wide as the page lets them
// (the owner's redesign of 11-09); New agent… ends the Agents only where none is yours. The editor opens in a sheet
// over the page (editor-sheet.js), its parts groups of rows: its foot says why Save waits, or a refusal in the server's
// words, and a model is checked as it is picked; Esc or × with a change asks first. A copy needs a tag of its own and
// saves nothing until Save. Delete asks first on the sheet. Built with an injected `h`, `api`, model picker, sheet and
// dialog, so it runs on the fake DOM.
import { h } from "../../lib/dom.js";
import { api } from "../lib/api.js";
import { ICONS } from "../lib/icons.js";
import { confirmDialog } from "../lib/ui.js";
import { prettyModel, codexSpeedName } from "../lib/families.js";
import { keepingFocus } from "../lib/keep-focus.js";
import { createModelSelect } from "../composer/model.js";
import { cardIcon, cardTone, parallelWriters, listed, seesWords, askAfter, usedByWords, skillsWords, toolsOffWords, CHANGE_WORDS, COPY_HOLDS, MAY_WORDS, NO_WORDS, ORCHESTRATOR_MAY_WORDS, RUNS_HINT, SKILL_LOAD_WORDS, TOOL_WORDS } from "../lib/agent-cards.js";
import { workerSpeedOf } from "../lib/pool.js";
import { effortChip, workerSpeedChip } from "../lib/effort-chip.js";
import { SUBAGENT_VIEW_WORDS } from "../../lib/context-words.js";
import { effortsIn, modelList } from "./model-list.js";
import { line as formRow, openEditorSheet, part, shippedMarks } from "./editor-sheet.js";
import { mountConfigPage } from "../lib/config-rows.js";
import { keptField } from "../lib/fields.js";

/** The share of a limit from which a count says it is near. */
const NEAR = 0.9;
/** A tag as a save takes it: 2 to 24 letters, digits and dashes, starting with a letter. */
const TAG = /^[a-z][a-z0-9-]{1,23}$/;
/** What a card that names no model runs on (HarnessV4_Tasks E23-D6, U13-D8): the chat's list, for its launch. */
const NO_MODEL = "Same as the main agent, unless this chat sets its own";
/** What an orchestrator that names no backing model runs on. */
const NO_BACKING = "Use the chat's current model";
/** What an orchestrator's workers run on when its default worker list is empty. */
const NO_WORKERS = "Each worker's card, else the chat's list";
/** What the editor says of an orchestrator's backing models. */
const BACKING_HINT = "First choice first: if empty, uses whatever model the chat currently runs on. You can still switch the backing model or effort mid-chat (even mid-turn).";
/** What the editor says of a card's models. */
const MODELS_HINT = "First choice first: where one cannot run now, has no room, or its provider fails, the next takes over. None: the main agent's, unless this chat sets its own.";
/** What the editor says under a worker's Skills. */
const SKILLS_HINT = "Skills from your Library that come with it wherever it runs, whoever starts it: you, your agent or an orchestrator. In full: its whole text is in its instructions from the start. On demand: it sees the skill's name and what it is for, and loads it when its work needs it.";
/** What the editor says under an orchestrator's Skills. */
const ORCH_SKILLS_HINT = "Skills from your Library it leads with, in every chat that picks it. In full: its whole text from the start. On demand: its name and what it is for, loaded when the work needs it. Its workers carry their own cards' skills: attach those on each worker.";
/** The most of a skill's description Add a skill's choice shows after its name. */
const SKILL_CHOICE_CHARS = 70;
/** A skill as Add a skill's choice says it: its name, and what it is for cut to a line. @param {{ name: string, description: string }} s */
const skillChoiceWords = (s) => {
  const d = s.description;
  return !d ? s.name : `${s.name} — ${d.length > SKILL_CHOICE_CHARS ? `${d.slice(0, SKILL_CHOICE_CHARS - 1).trimEnd()}…` : d}`;
};
/** A change's choices under "and the code changes, as a patch:". */
const CHANGE_SHORT = Object.freeze({ turn: "the last turn's", uncommitted: "everything uncommitted" });
/** A card's models, first choice first: a card from before the list names one or none. @param {any} c @returns {string[]} */
const modelsOf = (c) => (Array.isArray(c?.models) ? c.models : c?.model ? [c.model] : []);
/**
 * How each one is used — always in a chat, never from this page (team_v2_plan §10 O5, U13-D2): a glyph, its tone, its
 * name and a line, a word between backticks set as code.
 */
const USES = Object.freeze([
  { icon: "crown", tone: "purple", name: "Pick an orchestrator", line: "— choose one under the model picker's Orchestrators tab to lead a chat or a thread, keep your context lean, and delegate to workers." },
  // The owner's of 12-11: a chat run as one of the agents, Product, Reviewer or one of yours.
  { icon: "bot", tone: "green", name: "Run a chat as one", line: "— choose it under the model picker's Custom tab: the chat's own agent takes its words and skills, on its models, and your permission mode decides what it may change. Standard agent there leaves it." },
  { icon: "atSign", tone: "indigo", name: "Ask", line: "— start a message with `@product is this worth it?` and the answer is yours alone. Name it later in a message to your agent, and the answer goes to your agent too. The line over the box says who gets it, and on which model, before you send." },
  { icon: "wrench", tone: "blue", name: "Start one beside you", line: "— the chat's Agents tab › New agent, or tell your agent: “send a reviewer to find where we parse dates”." },
  // The owner's words of 10-19: asking for an agent on a model and an effort "is not documented in Agents and teams".
  { icon: "slidersHorizontal", tone: "teal", name: "Pick its model", line: "— say it in your words, “send a reviewer on GLM 5.3 Flash at high effort to find where we parse dates”, or type `/subagent model=\"GLM 5.3 Flash\" effort=high` and the task. Any model Filament lists, at the provider you name." },
  { icon: "bot", tone: "gray", name: "Your agent by itself", line: "— only what you let it use: Builder and Reviewer always. Ticks here count in every chat; a chat can change its own on its Agents tab." },
]);
/** How to use them's panel, which its button opens. */
const GUIDE_ID = "lib-guide";
/** What asking an agent does, by its level (OA1): its answer, and what becomes of what it changes. */
const ASKED_DOES = Object.freeze({
  read: "it answers, and changes nothing",
  copy: "it answers, or does the work in its own copy of the project, and nothing it changes there is kept",
  edit: "it answers, or does the work in its own copy of the project, and what it changes waits there for you to apply",
});
/** What a new card sees until its maker says otherwise (services/agent-cards.js): what it is asked, alone. */
const NEW_SEES = Object.freeze({ view: "none", running: false, changes: null });
/** What a card sees, in a chip, by its view past "none". */
const SEES_CHIP = Object.freeze({ folded: "Sees the chat folded", window: "Sees your agent's context" });
/** A worker card's fields, in the order an edit sends them — every one a shipped card sets in place too (SA1). */
const CARD_FIELDS = /** @type {const} */ (["name", "goodFor", "thinks", "skills", "may", "models", "sees", "mayRun", "toolsOff"]);
/** An orchestrator card's fields, in the order an edit sends them. */
const ORCH_FIELDS = /** @type {const} */ (["name", "goodFor", "thinks", "skills", "may", "models", "toolsOff", "workers"]);
/** Each field as the editor names it, for its Put back. @type {Readonly<Record<string, string>>} */
const FIELD_LABELS = Object.freeze({ name: "Name", goodFor: "Good for", thinks: "How it thinks", skills: "Skills", may: "May do", models: "Model", sees: "Sees", mayRun: "Runs without asking", toolsOff: "Its tools", workers: "Workers" });
/** Orchestrator field names where the editor uses orchestrator-specific section titles. @type {Readonly<Record<string, string>>} */
const ORCH_FIELD_LABELS = Object.freeze({ ...FIELD_LABELS, may: "Permissions", models: "Backing model" });
/** Each field in a sentence: what of a shipped card you changed. @type {Readonly<Record<string, string>>} */
const CHANGED_WORDS = Object.freeze({ name: "its name", goodFor: "what it is good for", thinks: "how it thinks", skills: "its skills", may: "what it may do", models: "its models", efforts: "how hard it thinks on each", sees: "what it sees", mayRun: "the commands it runs without asking", toolsOff: "its tools", workers: "its workers" });
/** Canonical orchestrator worker settings shape for comparisons and saves. @param {any} w */
const normalizeWorkers = (w) => {
  const models = Array.isArray(w?.models) ? w.models.map(String).filter(Boolean) : [];
  const efforts = effortsIn(models, w?.efforts);
  const rawBy = w?.byCard && typeof w.byCard === "object" ? w.byCard : {};
  /** @type {Record<string, { model: string, effort?: string, codexSpeed?: string }[]>} */
  const byCard = {};
  for (const tag of Object.keys(rawBy).sort()) {
    const rows = Array.isArray(rawBy[tag]) ? rawBy[tag] : [];
    const clean = rows.map((/** @type {any} */ r) => ({
      model: String(r?.model ?? "").trim(),
      ...(r?.effort ? { effort: String(r.effort) } : {}),
      ...workerSpeedOf(r?.codexSpeed),
    }));
    if (clean.length) byCard[tag] = clean;
  }
  const ask = Array.isArray(w?.ask) ? [...new Set(w.ask.map(String).filter(Boolean))].sort() : null;
  return { models, efforts, byCard, ask, parallelize: w?.parallelize === true };
};
/** The levels, lowest first: a level raised past the one its words were written for asks whether they still hold. */
const MAY_RANK = Object.freeze({ read: 0, copy: 1, edit: 2 });
/** What the editor asks of a card whose level you raise while how it thinks stays as written (the plan's case 8). @type {Readonly<Record<string, string>>} */
const RAISED = Object.freeze({
  read: "How it thinks was written for an agent that changes nothing: change its words too?",
  copy: "How it thinks was written for an agent whose changes are not kept: change its words too?",
});
/** Whether two values of a field are the same, as the editor holds them. @param {unknown} a @param {unknown} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** A card's field as the editor's values hold it. @param {any} card @param {string} k */
const fieldOf = (card, k) =>
  k === "models" ? modelsOf(card)
    : k === "sees" ? { view: card.sees?.view || "none", running: !!card.sees?.running, changes: card.sees?.changes || null }
      : k === "mayRun" || k === "toolsOff" ? [...(card[k] || [])]
        : k === "skills" ? (card.skills || []).map((/** @type {any} */ s) => ({ name: String(s.name), load: String(s.load) }))
          : k === "workers" ? normalizeWorkers(card.workers)
            : String(card[k] ?? "");
/** What of a shipped card you changed, in a sentence: "how it thinks and what it may do". @param {any} c */
const changedWords = (c) => listed((c.set || []).map((/** @type {string} */ k) => CHANGED_WORDS[k] || k));
/** The tools a card goes without, by name. @param {readonly string[] | undefined} off */
const toolNames = (off) => (off || []).map((id) => TOOL_WORDS[id]?.name || id);
/** @param {number} n */
const count = (n) => n.toLocaleString("en-US");
/** @param {unknown} e */
const errText = (e) => String(/** @type {any} */ (e)?.message || e);
/** What a card sees, as its chip says it: what it is asked, unless it sees more. @param {any} c */
const seesChip = (c) => {
  const v = String(c.sees?.view || "none");
  const base = /** @type {Record<string, string>} */ (SEES_CHIP)[v] || "Sees what it is asked";
  return c.sees?.changes ? `${base} + a patch` : base;
};
/** How soon every sub-agent compacts: the setting, its row's name and its words. */
const LINE_PATH = "agentLoop.subagents.lineMost";
const LINE_LABEL = "Sub-agents compact by";
const LINE_DESC = "How much a sub-agent's context holds before it compacts, in thousands of tokens, or 85% of its model's window where that is less. No ceiling: 85% of the window alone. A change holds for the sub-agents started after it; one already running keeps its own.";
/** Settings search's words for this page (settings/search.js, HS-D68): the setting it draws. */
export const SEARCH_ROWS = Object.freeze([{ path: LINE_PATH, label: LINE_LABEL, desc: LINE_DESC }]);
/** Tokens in thousands, as the row says them: 400000 is "400K". @param {number} n */
const thousands = (n) => `${(n / 1000).toLocaleString("en-US")}K`;
/** The ceiling in words, as a toast says it. @param {unknown} v */
const lineWords = (v) => (Number(v) === 0 ? "no ceiling, 85% of the window" : `${thousands(Number(v))} tokens`);

/**
 * @param {HTMLElement} body
 * @param {{ onToast?: (msg: string, kind?: string) => void, onChanged?: () => void, start?: string | null, acts?: HTMLElement | null }} [cb]
 *   `onChanged`: an agent or an orchestrator was made, changed or deleted, or a list changed; `start`: "new" opens on
 *   a new agent's editor, "new-orchestrator" on a new orchestrator's; `acts`: the page's head, where New orchestrator…
 *   and New agent… stand — else a bar at the top of `body`
 * @param {{ h?: typeof h, api?: (path: string, o?: any) => Promise<any>, modelSelect?: typeof createModelSelect, confirm?: typeof confirmDialog,
 *   dialog?: typeof import("../lib/ui.js").dialog, menu?: Parameters<typeof import("../lib/effort-chip.js").effortChip>[0]["menu"] }} [io]  `dialog`: what an editor's sheet opens on
 */
export function renderLibraryAgents(body, cb = {}, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const pickModel = io.modelSelect || createModelSelect;
  const ask = io.confirm || confirmDialog;
  const toast = cb.onToast || (() => {});
  const changed = cb.onChanged || (() => {});
  const start = cb.start || null;
  const acts = cb.acts || null;

  /**
   * The editor open, and where the page stood when it opened; what opened it — the head's New orchestrator… or New
   * agent…, else the Agents' own New agent…; its sheet, and what draws its pickers again. `edit` on a shipped card sets
   * it in place.
   * @typedef {{ mode: "new" | "copy" | "edit", card: any, top: number, at: "bar" | null, meta?: boolean, sheet: { close: (force?: boolean) => void } | null, refresh?: () => void }} Editing
   */
  const st = {
    /** @type {any} */ data: null,
    /** @type {string | null} */ failed: null,
    /** @type {any[]} */ catalogue: [],
    /** The catalogue's families: the efforts each model takes. @type {any[]} */ families: [],
    /** Cards opened to their whole, by tag. @type {Set<string>} */ open: new Set(),
    /** Whether How to use them is open: closed until it is pressed. */ guide: false,
    /** @type {Editing | null} */ editing: null,
  };
  /**
   * The page as painted, for focus to come back to: each card's face and acts, the Agents' New agent… (none where some
   * agent is yours), the head's New orchestrator… and New agent…, How to use them.
   */
  const openers = {
    /** @type {Map<string, Record<string, HTMLElement | null>>} */ cards: new Map(),
    /** @type {HTMLElement | null} */ add: null,
    /** @type {HTMLElement | null} */ addOrchestrator: null,
    /** @type {HTMLElement | null} */ addAgent: null,
    /** @type {HTMLElement | null} */ guide: null,
  };

  /** @param {string} name @param {string} [cls] */
  const glyph = (name, cls = "tset-ic") => m("span", { class: cls, "aria-hidden": "true", html: ICONS[/** @type {keyof typeof ICONS} */ (name)] || "" });
  const cards = () => [...(st.data?.shipped || []), ...(st.data?.saved || []), ...(st.data?.plugins || [])];
  /** Every worker card available for delegation overrides or ask lists: no orchestrator. */
  const workerCards = () => cards().filter((c) => !c.meta);
  /** Real provider and coding-agent models only: orchestrators can never be picked as backing or worker models. */
  const nonMetaCatalogue = () => (st.catalogue || []).filter((x) => !x?.meta && !String(x?.id || "").startsWith("meta:"));
  /** A card's name by its tag, or the tag. @param {string} tag */
  const nameOf = (tag) => cards().find((c) => c.tag === tag)?.name || `@${tag}`;
  /** A worker card's models in words: "GLM-5.3, then Kimi K3", or what it runs on with none. @param {any} c */
  const modelWords = (c) => (modelsOf(c).length ? modelsOf(c).map((x) => prettyModel(x)).join(", then ") : NO_MODEL);
  /** An orchestrator's backing models in words. @param {any} c */
  const backingModelWords = (c) => (modelsOf(c).length ? modelsOf(c).map((x) => prettyModel(x)).join(", then ") : NO_BACKING);
  /** An orchestrator's default worker models in words. @param {any} w */
  const workerModelsWords = (w) => {
    const list = Array.isArray(w?.models) ? w.models : [];
    return list.length ? list.map((/** @type {string} */ x) => prettyModel(x)).join(", then ") : NO_WORKERS;
  };
  /** A per-worker override's rows in words. @param {readonly { model: string, effort?: string, codexSpeed?: string }[]} rows */
  const byCardRowWords = (rows) =>
    rows.map((r) => `${r.model ? prettyModel(r.model) : "Same as backing model"}${r.effort ? ` (${r.effort})` : ""}${r.codexSpeed ? ` · Speed ${codexSpeedName(r.codexSpeed)}` : ""}`).join(", then ");
  /**
   * Full summary of an orchestrator's worker delegation settings; one that only reads (`may`) runs no parallel editing
   * workers, its switch on or not (lib/agent-cards.js `parallelWriters`). @param {any} w @param {string} may
   */
  const workerSummaryWords = (w, may) => {
    const norm = normalizeWorkers(w);
    const parts = [workerModelsWords(norm)];
    const overrides = Object.entries(norm.byCard);
    if (overrides.length) parts.push(`overrides: ${overrides.map(([t, rows]) => `${nameOf(t)} → ${byCardRowWords(rows)}`).join("; ")}`);
    parts.push(norm.ask === null ? "uses chat's worker list" : norm.ask.length ? `may use ${listed(norm.ask.map(nameOf))}` : "Builder and Reviewer only");
    parts.push(may === "read" ? "edits nothing" : norm.parallelize ? "parallel edits on" : "asks before parallel edits");
    return parts.join(" · ");
  };
  /** Where a card's first model cannot run now and another of its list can: that one, and those passed. @param {any} c */
  const fallbackOf = (c) => st.data?.fallbacks?.[c.tag] || null;
  /** What a write answers of the cards' models: why none can run, the one each runs on meanwhile. @param {any} r */
  const tookModels = (r) => {
    st.data.problems = r.problems || {};
    st.data.fallbacks = r.fallbacks || {};
    st.data.workerProblems = r.workerProblems || {};
    st.data.workerFallbacks = r.workerFallbacks || {};
  };
  /** The two agents your agent has in every session: Builder and Reviewer. @returns {string[]} */
  const always = () => st.data?.always || [];
  /** Whose place a card takes where your agent may use it: a copy of Builder or Reviewer. @param {any} c @returns {string | null} */
  const placeOf = (c) => (!c.shipped && always().includes(c.from) ? c.from : null);
  /** The Library's skills a card may carry, by name and what each is for (`GET /agents` `library`). @returns {{ name: string, description: string, previous?: string }[]} */
  const library = () => st.data?.library || [];
  const skillsByName = () => {
    const held = new Map(library().map((s) => [s.name.toLowerCase(), s]));
    for (const s of library()) if (s.previous) held.set(s.previous.toLowerCase(), s);
    return held;
  };
  /** The skills of a card the Library no longer holds: left out where it runs, until they are back. @param {any} c @returns {string[]} */
  const skillsGone = (c) => {
    if (!c.skills?.length) return [];
    const held = skillsByName();
    return c.skills.map((/** @type {any} */ s) => String(s.name)).filter((/** @type {string} */ n) => !held.has(n.toLowerCase()));
  };
  /** A card's skills in words, each with how it loads: "release-checks in full and pr-review on demand". @param {any} c */
  const skillsListWords = (c) => listed((c.skills || []).map((/** @type {any} */ s) => `${s.name} ${(SKILL_LOAD_WORDS[s.load]?.name || s.load).toLowerCase()}`));

  // ---- every sub-agent ---------------------------------------------------------------------------------------------
  /**
   * What holds for every sub-agent, in every chat, under the Agents: how soon each compacts. Its rows are Filament's
   * settings as Settings draws them (lib/config-rows.js) — where the value comes from, Reset, kept at once and read again
   * after each write —, drawn once into this part, which each paint of the page puts back in its place.
   */
  const everyRows = m("div", { class: "aset-every-rows" });
  mountConfigPage(everyRows, { onToast: toast }, io, {
    rows: (kit) => [kit.field(LINE_PATH, { label: LINE_LABEL, desc: `${LINE_DESC} Filament's default: ${thousands(Number(kit.leaf(LINE_PATH)?.default))} tokens.`, control: (label) => lineControl(kit, label) })],
  });
  /**
   * Sub-agents compact by: a number of thousands of tokens, kept on Enter or when left, refused in words under the least
   * the setting takes (its schema leaf's `least`, never a copy here); No ceiling sets 0, and unticked puts Filament's
   * default back.
   * @param {import("../lib/config-rows.js").ConfigKit} kit @param {string} label
   */
  function lineControl(kit, label) {
    const least = Number(kit.leaf(LINE_PATH)?.least) || 0;
    const v = kit.value(LINE_PATH);
    const now = typeof v === "number" ? v : Number(kit.leaf(LINE_PATH)?.default);
    const none = now === 0;
    const said = (/** @type {any} */ r) => `${label}: ${lineWords(r.values?.[LINE_PATH])}`;
    const amount = none
      ? null
      : keptField(m, String(now / 1000), async (s) => {
        const n = Number(s);
        const tokens = Math.round(n * 1000);
        if (!s || !Number.isFinite(n) || tokens < least) {
          toast(`${label}: ${thousands(least)} tokens or more, or No ceiling`, "err");
          return false;
        }
        return kit.write({ set: { [LINE_PATH]: tokens } }, said);
      }, { class: "zc-input nset-num", inputmode: "decimal", "aria-label": `${label}, in thousands of tokens` });
    const box = m("input", { type: "checkbox", "aria-label": "No ceiling", ...(none ? { checked: "" } : {}), onchange: () => void kit.write(none ? { unset: [LINE_PATH] } : { set: { [LINE_PATH]: 0 } }, said) });
    return m("div", { class: "aset-line" },
      amount,
      amount ? m("span", { class: "aset-line-unit" }, "K tokens") : null,
      m("label", { class: "nset-check" }, box, m("span", {}, "No ceiling")));
  }
  /** The part itself: its head, then its rows. */
  const everySec = () =>
    m("section", { class: "lib-sec aset-every", "aria-label": "Every sub-agent" },
      m("div", { class: "lib-sec-h" }, m("h3", { class: "lib-sec-name" }, "Every sub-agent"), m("span", { class: "lib-quiet" }, "in every chat: those you start, and those your agent starts")),
      everyRows);

  // ---- whom your agent may use by itself -------------------------------------------------------------------------
  /** The ticked tags whose card exists: a write names no agent that is gone. */
  const ticked = () => (st.data?.ask || []).filter((/** @type {string} */ t) => cards().some((c) => c.tag === t));
  /** @param {any} c @param {boolean} on */
  async function setAsk(c, on) {
    try {
      const r = await call("/subagents/ask", { method: "PUT", body: { tags: askAfter(ticked(), c.tag, on) } });
      st.data.ask = r.ask;
      const place = placeOf(c);
      const there = place ? `: there it takes ${nameOf(place)}'s place` : "";
      toast(on
        ? `Your agent may use ${c.name}, in every chat that chose no list of its own${there}`
        : `Your agent no longer uses ${c.name} by itself`);
      changed();
    } catch (e) {
      toast(errText(e), "err");
    }
    paint();
    openers.cards.get(c.tag)?.ask?.focus({ preventScroll: true });
  }

  // ---- the cards --------------------------------------------------------------------------------------------------
  /** One row of a card's whole. @param {string} label @param {any[]} value */
  const fact = (label, ...value) => m("div", { class: "aset-fact" }, m("span", { class: "aset-fact-label" }, label), m("span", { class: "aset-fact-value" }, ...value));
  /** A chip on a card's face. @param {string} icon @param {string} words @param {string} tone @param {string} [title] */
  const chip = (icon, words, tone, title = "") =>
    m("span", { class: `lib-chip${tone ? ` ${tone}` : ""}`, ...(title ? { title } : {}) }, icon ? glyph(icon, "lib-chip-ic") : null, words);
  /** The skills a card carries, in a chip: amber where the Library no longer holds one of them; none with none. @param {any} c */
  const skillsChip = (c) => {
    if (!c.skills?.length) return null;
    const gone = skillsGone(c);
    return chip("wandSparkles", skillsWords(c.skills), gone.length ? "is-warn" : "", `It carries ${skillsListWords(c)}${gone.length ? ` · not in your Library now: ${listed(gone)}` : ""}`);
  };
  /**
   * What a card's face says in chips: for an orchestrator, its permission ceiling, backing model, worker model or
   * override summary, parallel flag and tools off; for a worker card, what it may do, what it sees, its model and tools
   * off.
   * @param {any} c
   */
  const chipsOf = (c) => {
    const list = modelsOf(c);
    const fb = fallbackOf(c);
    if (c.meta) {
      const w = normalizeWorkers(c.workers);
      const wfb = st.data.workerFallbacks?.[c.tag]?.default || null;
      const overrideCount = Object.keys(w.byCard).length;
      return m("span", { class: "lib-chips" },
        c.may === "read" ? chip("lock", "Reads only", "is-read", ORCHESTRATOR_MAY_WORDS.read)
          : c.may === "copy" ? chip("gitBranch", "Runs in its own copy", "is-copy", MAY_WORDS.copy)
            : chip("pencil", "Follows chat mode", "is-edit", ORCHESTRATOR_MAY_WORDS.edit),
        fb ? chip("layers", `${prettyModel(fb.model)} for now`, "is-warn", `${prettyModel(fb.passed[0]?.model || "")} cannot run now`)
          : list.length ? chip("layers", list.length > 1 ? `${prettyModel(list[0])}, then ${list.length - 1} more` : prettyModel(list[0]), "", backingModelWords(c))
            : chip("layers", "Chat's model", "", NO_BACKING),
        wfb ? chip("users", `Workers: ${prettyModel(wfb.model)} for now`, "is-warn", `${prettyModel(wfb.passed[0]?.model || "")} cannot run now`)
          : w.models.length ? chip("users", `Workers: ${prettyModel(w.models[0])}${w.models.length > 1 ? `, +${w.models.length - 1}` : ""}`, "", workerModelsWords(w))
            : overrideCount ? chip("users", `${overrideCount} worker override${overrideCount === 1 ? "" : "s"}`, "", workerSummaryWords(w, c.may)) : null,
        parallelWriters(c) ? chip("zap", "Parallel workers", "", "Runs parallel file-editing workers without a confirmation card") : null,
        skillsChip(c),
        c.toolsOff?.length ? chip("circleSlash", toolsOffWords(c.toolsOff), "", `It goes without ${listed(toolNames(c.toolsOff))}: switched off on its card`) : null);
    }
    const view = String(c.sees?.view || "none");
    return m("span", { class: "lib-chips" },
      c.may === "read" ? chip("lock", "Reads only", "is-read", MAY_WORDS.read)
        : c.may === "copy" ? chip("gitBranch", "Runs in its own copy", "is-copy", MAY_WORDS.copy)
          : chip("pencil", "Changes files", "is-edit", `${MAY_WORDS.edit}${c.mayRun?.length ? " · it runs some commands without asking" : ""}`),
      chip(view === "none" ? "eyeOff" : "eye", seesChip(c), "", seesWords(c.sees)),
      fb ? chip("layers", `${prettyModel(fb.model)} for now`, "is-warn", `${prettyModel(fb.passed[0]?.model || "")} cannot run now`)
        : list.length ? chip("layers", list.length > 1 ? `${prettyModel(list[0])}, then ${list.length - 1} more` : prettyModel(list[0]), "", modelWords(c)) : null,
      skillsChip(c),
      c.toolsOff?.length ? chip("circleSlash", toolsOffWords(c.toolsOff), "", `It goes without ${listed(toolNames(c.toolsOff))}: switched off on its card`) : null);
  };
  /** Whether a card has any backing or worker model health problem. @param {any} c */
  const hasAnyProblem = (c) => {
    if (st.data.problems?.[c.tag]) return true;
    if (!c.meta) return false;
    const wp = st.data.workerProblems?.[c.tag];
    return !!(wp?.default || Object.keys(wp?.byCard || {}).length);
  };
  /** Health / fallback notes for an orchestrator's worker models and per-worker overrides. @param {any} c */
  const workerProblemNotes = (c) => {
    if (!c.meta) return [];
    const wp = st.data.workerProblems?.[c.tag] || {};
    const wfb = st.data.workerFallbacks?.[c.tag] || {};
    /** @type {any[]} */
    const out = [];
    if (wp.default) out.push(m("p", { class: "aset-problem lib-card-problem", role: "note" }, `Default worker models cannot run now: ${wp.default}`));
    else if (wfb.default) out.push(m("p", { class: "aset-hint lib-card-fallback", role: "note" }, `${prettyModel(wfb.default.passed[0]?.model || "")} cannot run now (${wfb.default.passed[0]?.why || ""}): default workers run on ${prettyModel(wfb.default.model)} meanwhile`));
    for (const [wTag, why] of Object.entries(wp.byCard || {}))
      out.push(m("p", { class: "aset-problem lib-card-problem", role: "note" }, `${nameOf(wTag)} worker cannot run now: ${why}`));
    for (const [wTag, fb] of Object.entries(wfb.byCard || {}))
      out.push(m("p", { class: "aset-hint lib-card-fallback", role: "note" }, `${prettyModel(fb.passed[0]?.model || "")} cannot run now (${fb.passed[0]?.why || ""}): ${nameOf(wTag)} runs on ${fb.model ? prettyModel(fb.model) : "the backing model"} meanwhile`));
    return out;
  };
  /** @param {any} c */
  const card = (c) => {
    const open = st.open.has(c.tag);
    const place = placeOf(c);
    const problem = hasAnyProblem(c);
    // A plugin's agent is read from its files (B3): no Edit or Delete here — Make a copy to change it.
    const plug = c.plugin ? String(c.plugin) : "";
    // A shipped card's Edit sets it in place, every part of it but its tag (SA1).
    // Each of these writes a card, so a view-only device's page offers none (harness.css `.view-only [data-writes]`).
    const change = plug ? null : m("button", { class: "sm", type: "button", "data-writes": "", ...(c.shipped ? { title: "Every part of it, in place: a part you change carries Put back" } : {}), onclick: () => edit("edit", c) }, "Edit");
    const copy = open ? m("button", { class: "sm", type: "button", "data-writes": "", ...(plug ? { title: "A copy of its card, yours to change, on this page" } : {}), onclick: () => edit("copy", c) }, "Make a copy") : null;
    const del = open && !c.shipped && !plug ? m("button", { class: "sm ghost tset-del", type: "button", "data-writes": "", "aria-label": `Delete ${c.name}`, onclick: () => void remove(c) }, "Delete") : null;
    const mine = new Set(c.set || []);
    const back = open && c.shipped && mine.size ? m("button", { class: "sm ghost", type: "button", "data-writes": "", title: `What you changed — ${changedWords(c)} — put back`, onclick: () => void putBackCard(c) }, "Put back as it ships") : null;
    /** A fact's " — changed by you", where that part of a shipped card is yours. @param {string} k */
    const yours = (k) => (mine.has(k) ? m("span", { class: "aset-hint" }, " — changed by you") : null);
    const gone = skillsGone(c);
    // Its skills, each with how it loads, and those the Library no longer holds.
    const skillsFact = c.skills?.length
      ? fact("Skills", skillsListWords(c), gone.length ? m("span", { class: "aset-hint" }, ` — not in your Library now, so left out: ${listed(gone)}`) : null, yours("skills"))
      : null;
    // The face opens the card to its whole, across its row.
    const face = m("button", {
      class: "lib-card-face",
      type: "button",
      "aria-expanded": open ? "true" : "false",
      title: open ? "Fold the card" : c.meta ? "The whole orchestrator: how it thinks, its backing model, and how it delegates to workers" : "The whole card: how it thinks, what it may do and sees, and who uses it",
      onclick: () => {
        if (!st.open.delete(c.tag)) st.open.add(c.tag);
        paint();
      },
    },
    m("span", { class: "lib-card-head" },
      glyph(cardIcon(c), `team-tile is-sm lib-tile is-${cardTone(c)}`),
      m("span", { class: "lib-card-who" }, m("span", { class: "lib-card-name" }, c.name), m("code", { class: "lib-tag" }, `@${c.tag}`)),
      plug ? m("span", { class: "lib-mark", title: `It comes with the plugin ${plug}: Library › Plugins & Connectors` }, `from ${plug.split("@")[0]}`)
        : !c.shipped ? m("span", { class: "lib-mark" }, "yours")
        : mine.size ? m("span", { class: "lib-mark", title: `It ships with Filament; you changed ${changedWords(c)}` }, "changed by you") : null),
    m("span", { class: "lib-card-line" }, c.goodFor),
    chipsOf(c));
    // The quick starts that launch it.
    const used = usedByWords(st.data.usedBy?.[c.tag]);
    // Builder and Reviewer are your agent's in every chat; orchestrators are picked in the model picker instead of ticked.
    const own = c.shipped && always().includes(c.tag);
    const tick = !c.meta && !own ? m("input", { type: "checkbox", "aria-label": `Your agent may use ${c.name}`, onchange: () => void setAsk(c, !!(/** @type {any} */ (tick)).checked) }) : null;
    if (tick) tick.checked = (st.data.ask || []).includes(c.tag);
    const detail = open
      ? c.meta
        ? m("div", { class: "tset-detail lib-card-detail" },
          c.moved?.length ? m("p", { class: "aset-hint lib-card-moved", role: "note" }, `Filament's words for ${listed(c.moved.map((/** @type {string} */ k) => CHANGED_WORDS[k] || k))} changed since you changed ${c.moved.length > 1 ? "them" : "it"}: Edit shows Filament's`) : null,
          fact("Thinks", c.thinks ? m("p", { class: "tset-persona" }, c.thinks) : m("span", { class: "aset-hint" }, NO_WORDS), yours("thinks")),
          skillsFact,
          fact("Permissions", c.may === "read" ? ORCHESTRATOR_MAY_WORDS.read : c.may === "copy" ? MAY_WORDS.copy : ORCHESTRATOR_MAY_WORDS.edit, yours("may")),
          c.toolsOff?.length ? fact("Goes without", listed(toolNames(c.toolsOff)), m("span", { class: "aset-hint" }, " — switched off on its card"), yours("toolsOff")) : null,
          fact("Backing model", backingModelWords(c),
            modelsOf(c).length > 1 ? m("span", { class: "aset-hint" }, " — the next takes over where one cannot run, has no room or fails") : null,
            yours("models")),
          fact("Workers", workerSummaryWords(c.workers, c.may), yours("workers")),
          fact("Used in", "Model picker › Orchestrators — leads a chat or a thread, and delegates to workers"),
          c.from ? m("div", { class: "tset-d-foot" }, m("span", { class: "tset-from" }, `A copy of ${nameOf(c.from)}`)) : null,
          m("div", { class: "lib-acts lib-card-more" }, copy, del, back))
        : m("div", { class: "tset-detail lib-card-detail" },
          c.moved?.length ? m("p", { class: "aset-hint lib-card-moved", role: "note" }, `Filament's words for ${listed(c.moved.map((/** @type {string} */ k) => CHANGED_WORDS[k] || k))} changed since you changed ${c.moved.length > 1 ? "them" : "it"}: Edit shows Filament's`) : null,
          fact("Thinks", c.thinks ? m("p", { class: "tset-persona" }, c.thinks) : m("span", { class: "aset-hint" }, NO_WORDS), yours("thinks")),
          skillsFact,
          fact("May do", MAY_WORDS[c.may] || c.may, m("span", { class: "aset-hint" }, " — one ask may lower it, never raise it"), yours("may")),
          c.mayRun?.length ? fact("Runs without asking", ...c.mayRun.map((/** @type {string} */ x) => m("code", { class: "tset-code aset-run" }, x)), m("span", { class: "aset-hint" }, " — in its own copy only"), yours("mayRun")) : null,
          c.toolsOff?.length ? fact("Goes without", listed(toolNames(c.toolsOff)), m("span", { class: "aset-hint" }, " — switched off on its card"), yours("toolsOff")) : null,
          fact("Model", modelWords(c),
            modelsOf(c).length > 1 ? m("span", { class: "aset-hint" }, " — the next takes over where one cannot run, has no room or fails") : null,
            yours("models"),
            c.may === "read" && !modelsOf(c).length ? m("span", { class: "aset-hint" }, " — a different model family from your agent's gives a more independent view") : null),
          fact("Sees", seesWords(c.sees), yours("sees")),
          fact("Asked", `${ASKED_DOES[c.may] || ASKED_DOES.read}; its answer comes to you, and stays with you until you send it on; one your agent asks reports to your agent`),
          plug ? fact("Comes with", `The plugin ${plug}, read from its files: it is asked only in the chats where its plugin is on, on the chat's model. Make a copy to change it.`) : null,
          used ? fact("Used by", used) : null,
          place ? m("p", { class: "aset-place" }, `A copy of ${nameOf(place)}: where your agent may use it, it takes ${nameOf(place)}'s place`) : null,
          c.from && !place ? m("div", { class: "tset-d-foot" }, m("span", { class: "tset-from" }, `A copy of ${nameOf(c.from)}`)) : null,
          m("div", { class: "lib-acts lib-card-more" }, copy, del, back))
      : null;
    const foot = m("div", { class: "lib-card-bar" },
      c.meta
        ? m("span", { class: "lib-always", title: "Pick this orchestrator in a chat or thread's model picker under Orchestrators" }, glyph("layers", "lib-always-ic"), "In model picker")
        : tick
          ? m("label", { class: "lib-tick" }, tick, "Your agent may use it")
          : own ? m("span", { class: "lib-always", title: "Builder and Reviewer are your agent's in every chat" }, glyph("check", "lib-always-ic"), "Your agent can always use it") : null,
      m("span", { class: "lib-gap" }),
      change);
    const el = m("article", { class: `tset-card lib-card${open ? " is-open" : ""}${problem ? " is-off" : ""}`, "data-tag": c.tag, "aria-label": `${c.name}, @${c.tag}` },
      face,
      problemNote(c),
      ...workerProblemNotes(c),
      detail,
      foot);
    openers.cards.set(c.tag, { card: el, face, edit: change, copy, ask: tick });
    return el;
  };
  /** Why a card cannot run now, or the model it runs on meanwhile; nothing where it runs as it says. @param {any} c */
  const problemNote = (c) => {
    const problem = st.data.problems?.[c.tag] || null;
    const fb = fallbackOf(c);
    return problem
      ? m("p", { class: "aset-problem lib-card-problem", role: "note" }, modelsOf(c).length > 1 ? `${c.name} cannot run now: none of its models can — ${problem}` : `${c.name} cannot run on “${prettyModel(c.model)}” now: ${problem}`)
      : fb
        ? m("p", { class: "aset-hint lib-card-fallback", role: "note" }, `${prettyModel(fb.passed[0]?.model || "")} cannot run now (${fb.passed[0]?.why || ""}): ${c.name} runs on ${prettyModel(fb.model)} meanwhile`)
        : null;
  };
  /** A part's head: its name, how many it holds and what its cards are. @param {string} name @param {number} n @param {string} what */
  const head = (name, n, what) => m("div", { class: "lib-sec-h" }, m("h3", { class: "lib-sec-name" }, name), m("span", { class: "lib-sec-n" }, String(n)), m("span", { class: "lib-quiet" }, what));
  /** A word between backticks set as code. @param {string} line */
  const coded = (line) => line.split("`").map((s, i) => (i % 2 ? m("code", { class: "lib-tag" }, s) : s));
  /**
   * How they are used — in a chat, never from here (team_v2_plan §10 O5, U13-D2): each way where it is done, and the
   * coding agents' own. Behind the head's How to use them, closed until it is pressed (the owner's redesign of 11-09);
   * its × closes it, the keys back on that button.
   */
  const guide = () => {
    const shut = m("button", { class: "ghost icon lib-guide-x", type: "button", "aria-label": "Close how to use them", title: "Close", html: ICONS.x,
      onclick: () => {
        st.guide = false;
        paint();
        openers.guide?.focus({ preventScroll: true });
      } });
    return m("section", { class: "lib-panel lib-guide", id: GUIDE_ID, "aria-label": "How you use them — in a chat" },
      m("div", { class: "lib-panel-h" }, glyph("messageCircle", "team-tile is-sm lib-tile is-blue"), m("h3", { class: "lib-panel-name" }, "How you use them — in a chat"), m("span", { class: "th-sp" }), shut),
      m("div", { class: "lib-where-list", role: "list" },
        ...USES.map((w) => m("div", { class: "lib-where-row", role: "listitem" },
          glyph(w.icon, `team-tile is-xs lib-tile is-${w.tone}`),
          m("p", { class: "lib-where-line" }, m("b", {}, w.name), " ", ...coded(w.line))))),
      codingOwn());
  };
  /** The Agents' New agent…, where none of the agents is yours yet. */
  const newTile = () => m("button", { class: "lib-new", type: "button", "data-writes": "", title: "One card: its tag, its name, how it thinks and what it may do. Saving starts nothing.", onclick: () => edit("new", null) }, glyph("plus", "lib-new-ic"), "New agent…");
  /** Orchestrators selectable in a chat or thread's model picker: yours first, then shipped (Orchestrator, Bug Hunter). */
  const orchestratorsList = () => {
    const metas = [...(st.data.saved || []), ...(st.data.shipped || [])].filter((c) => !!c.meta);
    return m("section", { class: "lib-sec aset-orchestrators", "aria-label": "Orchestrators" },
      head("Orchestrators", metas.length, "pick one in a chat's model picker to lead work and delegate"),
      m("div", { class: "lib-grid" }, ...metas.map(card)));
  };
  // Every worker agent shown, as people in a list (team_v2_plan §10 O5): yours first, then plugins, then shipped;
  // with none of yours, New agent… ends them — else it is the head's alone.
  const agentsList = () => {
    // A plugin's agents after yours (HarnessV4_SpacesPlugins_Plan B3): read from its files, each marked with its plugin.
    const all = [...(st.data.saved || []), ...(st.data.plugins || []), ...(st.data.shipped || [])].filter((c) => !c.meta);
    openers.add = (st.data.saved || []).some((/** @type {any} */ c) => !c.meta) ? null : newTile();
    return m("section", { class: "lib-sec aset-agents", "aria-label": "Worker agents" },
      head("Worker agents", all.length, "any of them can be asked or delegated to"),
      m("div", { class: "lib-grid" }, ...all.map(card)),
      openers.add ? m("div", { class: "lib-new-row" }, openers.add, m("span", { class: "lib-quiet" }, "None of these is yours yet: make one, or Edit one that ships.")) : null,
      heldCards());
  };
  /**
   * Your agents the file keeps that cannot be used now — one under a tag a card that ships holds, one a save would refuse
   * — each with why, Make a copy, which opens the editor on what it holds under a tag of its own, and Delete. Null with
   * none.
   */
  const heldCards = () => {
    /** @type {{ tag: string, name: string, why: string, card: any }[]} */
    const held = st.data.held || [];
    if (!held.length) return null;
    const one = held.length === 1;
    return m("div", { class: "lib-held", role: "list", "aria-label": "Your agents that cannot be used now" },
      m("p", { class: "lib-note-row" }, glyph("info", "lib-note-ic"), `Kept as you saved ${one ? "it" : "them"}, not usable now for the reason on ${one ? "its row" : "each row"}: make ${one ? "it" : "one"} again with Make a copy, under a tag of its own, or delete ${one ? "it" : "one"}.`),
      ...held.map((h) => {
        const copy = m("button", { class: "sm", type: "button", "data-writes": "", title: "The editor, on what it holds: give it a tag of its own", onclick: () => edit("copy", { ...h.card, name: h.card?.name || h.name, tag: h.tag, kept: true }) }, "Make a copy");
        openers.cards.set(`kept ${h.tag}`, { copy });
        return m("div", { class: "lib-held-row", role: "listitem", "data-tag": h.tag },
          m("span", { class: "lib-held-name" }, `${h.name} (@${h.tag})`),
          m("span", { class: "lib-quiet lib-held-why", title: h.why }, h.why),
          copy,
          m("button", { class: "sm", type: "button", "data-writes": "", "aria-label": `Delete ${h.name}, kept as saved`, onclick: () => void removeKept(h) }, "Delete"));
      }));
  };
  /** The coding agents' own sub-agents: shown when they run, never kept here — the guide's last word. */
  const codingOwn = () =>
    m("div", { class: "lib-where-row lib-own", role: "note", "aria-label": "Coding agents' own" },
      glyph("squareTerminal", "team-tile is-xs lib-tile is-gray"),
      m("p", { class: "lib-where-line" }, m("b", {}, "Coding agents' own"), " — Claude Code starts sub-agents of its own: general-purpose, Explore, Plan. They show in a chat's Agents tab tagged ",
        m("span", { class: "lib-own-tag" }, "Claude Code's own"), ", with Stop; Filament keeps none of them and cannot change them."));
  /** The page's head: How to use them, then New orchestrator… and New agent…. */
  const newButtons = () => {
    const guide = m("button", { class: `th-link-btn lib-ag-guide${st.guide ? " is-on" : ""}`, type: "button", "aria-expanded": st.guide ? "true" : "false", "aria-controls": GUIDE_ID,
      title: "How you pick an orchestrator or ask an agent, in a chat", onclick: () => { st.guide = !st.guide; paint(); } }, glyph("circleHelp", "th-btn-ic"), "How to use them");
    const addOrchestrator = m("button", { class: "th-brief lib-ag-new", type: "button", "data-writes": "", title: "An orchestrator selectable in the model picker: its instructions, backing model and worker delegation settings. Saving starts nothing.", onclick: () => edit("new", null, "bar", true) }, glyph("plus", "th-btn-ic"), "New orchestrator…");
    const addAgent = m("button", { class: "th-brief lib-ag-new", type: "button", "data-writes": "", title: "One card: its tag, its name, how it thinks and what it may do. Saving starts nothing.", onclick: () => edit("new", null, "bar", false) }, glyph("plus", "th-btn-ic"), "New agent…");
    Object.assign(openers, { guide, addOrchestrator, addAgent });
    return [guide, addOrchestrator, addAgent];
  };

  /** @param {any} c */
  async function remove(c) {
    const ok = await ask({
      title: `Delete ${c.name} (@${c.tag})?`,
      description: c.meta
        ? "Chats already using it keep their history and only read from their next turn, until each picks another orchestrator, a Custom agent or Standard agent. This cannot be undone."
        : "Answers it already gave stay in their chats under its name; a chat that runs as it (Custom) only reads from its next turn, until it picks another. This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    // Focus goes to the card that stood after it, else the one before, as the page was drawn.
    const order = [...openers.cards.keys()];
    const at = order.indexOf(c.tag);
    const near = [...order.slice(at + 1), ...order.slice(0, Math.max(0, at)).reverse()];
    try {
      const r = await call(`/agents/${encodeURIComponent(c.tag)}`, { method: "DELETE" });
      st.data.saved = r.saved;
      if (r.shipped) st.data.shipped = r.shipped;
      st.data.ask = r.ask;
      tookModels(r);
      st.open.delete(c.tag);
      toast(`${c.name} is deleted`);
      paint();
      (near.map((t) => openers.cards.get(t)?.face).find(Boolean) || (c.meta ? openers.addOrchestrator : openers.add || openers.addAgent))?.focus({ preventScroll: true });
      changed();
    } catch (e) {
      toast(errText(e), "err");
    }
  }

  /** One of yours kept as saved, deleted on your word: focus goes to New agent…. @param {{ tag: string, name: string }} h */
  async function removeKept(h) {
    const ok = await ask({
      title: `Delete ${h.name} (@${h.tag})?`,
      description: "It is kept as you saved it, and no chat can use it. This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      const r = await call(`/agents/${encodeURIComponent(h.tag)}`, { method: "DELETE" });
      st.data.saved = r.saved;
      if (r.shipped) st.data.shipped = r.shipped;
      if (r.ask) st.data.ask = r.ask;
      st.data.held = r.held;
      tookModels(r);
      toast(`${h.name} is deleted`);
      paint();
      (openers.add || openers.addAgent)?.focus({ preventScroll: true });
      changed();
    } catch (e) {
      toast(errText(e), "err");
    }
  }

  /**
   * A shipped card put back as it ships, every part of it, on the person's word (SA-D2): false where they said no. A
   * refusal is thrown, for the caller to say where it was pressed. @param {any} c @returns {Promise<boolean>}
   */
  async function putBackAll(c) {
    const ok = await ask({
      title: `Put back ${c.name} as it ships?`,
      description: `What you changed of it goes: ${changedWords(c)}. This cannot be undone.`,
      confirmLabel: "Put back",
      destructive: true,
    });
    if (!ok) return false;
    const r = await call(`/agents/${encodeURIComponent(c.tag)}`, { method: "PUT", body: { reset: true } });
    if (r.shipped) st.data.shipped = r.shipped;
    tookModels(r);
    toast(`${c.name} is as it ships`);
    changed();
    return true;
  }
  /** The card's own Put back as it ships, from its whole: the keys stay on its face. @param {any} c */
  async function putBackCard(c) {
    try {
      if (!(await putBackAll(c))) return;
    } catch (e) {
      toast(errText(e), "err");
      return;
    }
    paint();
    openers.cards.get(c.tag)?.face?.focus({ preventScroll: true });
  }

  // ---- the editor --------------------------------------------------------------------------------------------------
  /**
   * An editor opened in its sheet over the page (editor-sheet.js), the page left where it stood behind it. One already
   * open keeps its place: what it holds is not thrown away unsaved.
   * @param {"new" | "copy" | "edit"} mode @param {any} c
   * @param {"bar" | null} [at]  what opened it, for focus to come back to: the head's New agent/orchestrator…
   * @param {boolean} [meta]  for `mode === "new"`: whether to create an orchestrator instead of a worker agent
   */
  function edit(mode, c, at = null, meta = false) {
    if (st.editing) {
      toast("Save or cancel the editor that is open first");
      return;
    }
    /** @type {Editing} */
    const e = { mode, card: c, top: body.scrollTop, at, meta: mode === "new" ? meta : !!c?.meta, sheet: null };
    st.editing = e;
    const ed = editor();
    e.refresh = ed.refresh;
    e.sheet = openEditorSheet({ m, dialog: io.dialog, confirm: ask, title: ed.title, tile: ed.tile, sub: ed.sub, body: ed.body, foot: ed.foot, dirty: ed.dirty, onClose: () => { if (st.editing === e) settle(e); } });
    ed.first.focus({ preventScroll: true });
  }
  /**
   * The sheet closed, saved or not: the page drawn again where it stood, focus on what opened the editor, or on the
   * agent a save made, brought into sight.
   * @param {any} [made]
   */
  const close = (made) => {
    const e = st.editing;
    if (!e) return;
    st.editing = null;
    e.sheet?.close(true);
    settle(e, made);
  };
  /** @param {Editing} e @param {any} [made] */
  function settle(e, made) {
    const { mode, card: c, top, at: where, meta } = e;
    st.editing = null;
    paint();
    body.scrollTop = top;
    const at = (/** @type {string} */ tag) => openers.cards.get(tag);
    if (made) at(made.tag)?.card?.scrollIntoView({ block: "nearest" });
    const back = made ? at(made.tag)?.edit
        : mode === "new" ? (meta ? openers.addOrchestrator : where === "bar" ? openers.addAgent : openers.add || openers.addAgent)
          : at(c.kept ? `kept ${c.tag}` : c.tag)?.[mode];
    back?.focus({ preventScroll: true });
  }

  /** The editor of what `st.editing` names, and the field it opens on. */
  function editor() {
    const { mode, card: c, meta: editMeta } = /** @type {Editing} */ (st.editing);
    const isMeta = mode === "new" ? !!editMeta : !!c?.meta;
    const limits = st.data.limits;
    // A shipped card, set in place (SA1, SA4): each field as it ships — what its Put back gives —, and the fields whose
    // shipped words Filament changed since you changed them.
    const shipped = mode === "edit" && !!c?.shipped;
    const ships = shipped ? { ...c, ...(c.ships || {}) } : null;
    const moved = new Set(shipped ? c.moved || [] : []);
    /** @type {readonly string[]} */
    const fields = isMeta ? ORCH_FIELDS : CARD_FIELDS;
    /** Each field's marks on a shipped card, made once and shown as the editor stands (`paintMarks`). @type {Map<string, ReturnType<typeof shippedMarks>>} */
    const marks = new Map(shipped ? fields.map((k) => /** @type {const} */ ([k, fieldMark(k)])) : []);
    /** A field's "changed" mark and its Put back, where it stands beside the field's name. @param {string} k */
    const mineAt = (k) => marks.get(k)?.slot || null;
    /** A field's line under it: Filament's words for it moved since you changed it. @param {string} k */
    const movedAt = (k) => marks.get(k)?.line || null;
    /** A row's label, with its field's mark on a shipped card. @param {string} text @param {string} k */
    const labelled = (text, k) => (shipped ? m("span", { class: "ed-label-with" }, text, mineAt(k)) : text);
    let busy = false;
    // Esc is the sheet's: it asks before it throws a change away (a page's own keys see it only where no sheet does).
    const keys = (/** @type {KeyboardEvent} */ e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); }
      else if (e.key === "Escape") { e.preventDefault(); st.editing?.sheet?.close(); }
    };
    const typed = () => { paintCount(); mark(); };
    const line = (/** @type {string} */ label, /** @type {string} */ value, /** @type {Record<string, string>} */ more = {}) => {
      const el = m("input", { class: "zc-input tset-input", type: "text", "aria-label": label, autocomplete: "off", spellcheck: "false", oninput: typed, onkeydown: keys, ...more });
      el.value = value;
      return el;
    };
    const tagIn = line("Tag", "", { placeholder: isMeta ? "architect" : "security", maxlength: String(limits.tag) });
    const nameIn = line("Name", mode === "new" ? "" : c.name);
    const goodIn = line("Good for", mode === "new" ? "" : c.goodFor);
    const thinksIn = m("textarea", { class: "zc-input tset-area", rows: "7", "aria-label": "How it thinks", oninput: typed, onkeydown: keys });
    thinksIn.value = mode === "new" ? "" : c.thinks;
    const thinksHint = m("span", { class: "tset-hint" });
    const thinksCount = m("span", { class: "tset-count" });

    // What it may do: for a worker, one of three levels; for an orchestrator, follows chat mode (edit) or read-only ceiling.
    /** @type {string} */
    let may = mode === "new" ? (isMeta ? "edit" : "read") : c.may;
    /** @type {Map<string, HTMLInputElement>} */
    const levels = new Map();
    const mayChoices = isMeta ? ["edit", "read", ...(may === "copy" ? ["copy"] : [])] : (st.data.may || ["read"]);
    const levelList = m("div", { class: "aset-levels", role: "radiogroup", "aria-label": isMeta ? "Permissions" : "May do" },
      ...mayChoices.map((/** @type {string} */ id) => {
        const r = m("input", { type: "radio", name: "aset-may", value: id, onchange: () => { may = id; paintLevel(); mark(); } });
        levels.set(id, /** @type {any} */ (r));
        return m("label", { class: "aset-check" }, r, isMeta ? (ORCHESTRATOR_MAY_WORDS[id] || MAY_WORDS[id] || id) : (MAY_WORDS[id] || id));
      }));
    const access = m("p", { class: "tset-hint aset-access", "aria-live": "polite" });
    const holds = m("p", { class: "tset-hint" }, COPY_HOLDS);
    // What it runs without asking in its own copy (decision 21, AG-267): one command a line; none where it only reads.
    const runsIn = m("textarea", { class: "zc-input tset-area aset-runs", rows: "3", "aria-label": "Runs without asking", spellcheck: "false", placeholder: "npm test", oninput: () => mark(), onkeydown: keys });
    runsIn.value = mode === "new" ? "" : (c.mayRun || []).join("\n");
    const runsBox = m("div", { class: "ed-row is-wide aset-runs-box" }, m("div", { class: "aset-sublabel" }, "Runs without asking", mineAt("mayRun")), m("p", { class: "tset-hint" }, RUNS_HINT), runsIn, movedAt("mayRun"));
    /** The commands as typed: one a line, blanks and repeats left out. */
    const runLines = () => [...new Set(String(runsIn.value).split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];

    // Its models, first choice first (the owner's 10-19 list); none — the chat's list (or chat's backing model for an
    // orchestrator). Each is checked as it is picked: the reason it cannot run now stands under it before Save.
    /** @type {string[]} */
    const models = mode === "new" ? [] : [...modelsOf(c)];
    /** How hard it thinks on each: the list's rows' efforts, changed in place. @type {Record<string, string>} */
    const efforts = mode === "new" ? {} : effortsIn(models, c.efforts);
    const modelHint = m("span", { class: "tset-hint" }, "A different model family from your agent's gives a more independent view. ");
    /** What each model's check said: why it cannot run an agent now, or why that could not be checked. @type {Map<string, { problem?: string, workerProblem?: string, unchecked?: string }>} */
    const heard = new Map();
    /** Repaint every model list in this editor when a health check resolves. */
    let paintLists = () => list.paint();
    /** @param {string} name */
    const check = (name) => {
      if (!name || heard.has(name)) return;
      heard.set(name, {});
      call(`/subagents/model-problem?model=${encodeURIComponent(name)}`)
        .then((r) => { heard.set(name, { problem: r?.problem, workerProblem: r?.workerProblem }); paintLists(); })
        .catch((e) => { heard.set(name, { unchecked: errText(e) }); paintLists(); });
    };
    /** Health note renderer for any model priority list in this editor. @param {() => readonly string[]} getList */
    const noteFor = (getList, worker = true) => (/** @type {string} */ name, /** @type {number} */ at) => {
      if (!name) return null;
      const h = heard.get(name);
      if (h?.unchecked) return m("p", { class: "aset-problem", role: "status" }, m("span", { class: "aset-hint" }, `Whether an agent can run on “${prettyModel(name)}” could not be checked: ${h.unchecked}`));
      const problem = h?.problem || (worker && h?.workerProblem);
      if (!problem) return null;
      const all = getList();
      return m("p", { class: "aset-problem", role: "status" }, `An agent cannot run on “${prettyModel(name)}” now: ${problem}`,
        m("span", { class: "aset-hint" }, at < all.length - 1 ? " — it can still be saved; the next on the list runs meanwhile." : " — it can still be saved; its card says this until the model can run one."));
    };
    const list = modelList({
      m,
      models,
      most: limits.models || 6,
      catalogue: nonMetaCatalogue,
      pick: pickModel,
      efforts,
      families: () => st.families,
      ...(isMeta ? { inherit: () => ({ level: "", words: "The model's default", desc: "Uses the chat's or model's default effort level" }) } : {}),
      ...(io.menu ? { menu: io.menu } : {}),
      none: isMeta ? NO_BACKING : "Same as the main agent, unless this chat sets its own",
      changed: () => { models.forEach(check); mark(); },
      note: noteFor(() => models, !isMeta),
    });
    models.forEach(check);

    // Orchestrator worker delegation settings (`workers`): default worker models + efforts, per-worker overrides +
    // efforts, askable worker cards, and parallel file-editing toggle.
    const wInit = normalizeWorkers(mode === "new" ? null : c.workers);
    /** @type {string[]} */
    const wModels = [...wInit.models];
    /** @type {Record<string, string>} */
    const wEfforts = effortsIn(wModels, wInit.efforts);
    const wList = isMeta
      ? modelList({
          m,
          models: wModels,
          most: limits.models || 6,
          catalogue: nonMetaCatalogue,
          pick: pickModel,
          efforts: wEfforts,
          families: () => st.families,
          ...(io.menu ? { menu: io.menu } : {}),
          none: NO_WORKERS,
          changed: () => { wModels.forEach(check); mark(); },
          note: noteFor(() => wModels),
        })
      : null;
    if (isMeta) wModels.forEach(check);

    /** Per-worker overrides (`workers.byCard`): tag -> [{ model, effort, codexSpeed }]. @type {Map<string, { model: string, effort: string, codexSpeed?: string }[]>} */
    const byCard = new Map(Object.entries(wInit.byCard).map(([t, rows]) => [t, rows.map((r) => ({ ...r, effort: r.effort || "" }))]));
    if (isMeta) for (const rows of byCard.values()) for (const r of rows) if (r.model) check(r.model);
    const byCardEl = m("div", { class: "aset-bycard" });
    const addByCard = m("select", {
      class: "set-select",
      "aria-label": "Add a worker override",
      onchange: () => {
        const tag = String(addByCard.value);
        if (!tag) return;
        byCard.set(tag, [{ model: "", effort: "" }]);
        paintByCard();
        mark();
      },
    });
    function paintByCard() {
      if (!isMeta) return;
      const most = limits.models || 6;
      const entries = [...byCard.entries()].map(([wTag, rows]) => {
        const foundCard = cards().find((x) => x.tag === wTag);
        const wCard = foundCard || { tag: wTag, name: nameOf(wTag) };
        const wName = wCard.name || wTag;
        const rowNodes = rows.flatMap((r, i) => {
          const sel = pickModel({
            blank: "Same as backing model",
            onChange: (picked) => {
              if (!picked) return;
              const dup = rows.findIndex((x, idx) => idx !== i && x.model === picked);
              if (dup >= 0) rows.splice(dup, 1);
              if (picked !== r.model) {
                r.effort = "";
                delete r.codexSpeed;
              }
              r.model = picked;
              check(picked);
              paintByCard();
              mark();
            },
          });
          sel.setModels(nonMetaCatalogue());
          if (r.model) sel.set(r.model);
          const ef = effortChip({
            label: `How hard ${wName} thinks on ${r.model ? prettyModel(r.model) : "backing model"}`,
            value: r.effort || "",
            onChange: (level) => {
              r.effort = level || "";
              mark();
            },
            model: () => r.model || models[0] || "",
            families: () => st.families || [],
            inherit: () => ({ level: "", words: "The backing model's", desc: "Thinks as hard as the orchestrator's backing model" }),
            mk: m,
            ...(io.menu ? { menu: io.menu } : {}),
          });
          const hasBacking = rows.some((x, idx) => idx !== i && x.model === "");
          const useBacking = r.model && !hasBacking
            ? m("button", { class: "ed-link", type: "button", "aria-label": `Use backing model for ${wName}`, onclick: () => { r.model = ""; r.effort = ""; delete r.codexSpeed; paintByCard(); mark(); } }, "Use backing")
            : null;
          const takeOut = rows.length > 1
            ? m("button", { class: "sm ghost tset-del", type: "button", "aria-label": `Take ${r.model ? prettyModel(r.model) : "Same as backing model"} out of ${wName}`, onclick: () => { rows.splice(i, 1); paintByCard(); mark(); } }, "Take out")
            : null;
          const noteEl = r.model ? noteFor(() => rows.map((x) => x.model))(r.model, i) : null;
          return [
            m("div", { class: "aset-bycard-row", "data-model": r.model || "" },
              m("span", { class: "tset-model-n" }, i ? "then" : "first"),
              sel.el,
              ef.el,
              workerSpeedChip({
                model: r.model || models[0] || "", families: st.families, label: `Codex speed for ${wName}`,
                value: r.codexSpeed, mk: m, menu: io.menu,
                onChange: (speed) => {
                  if (speed) r.codexSpeed = speed;
                  else delete r.codexSpeed;
                  paintByCard();
                  mark();
                },
              }),
              useBacking,
              takeOut),
            noteEl,
          ].filter(Boolean);
        });
        let addRow = null;
        if (rows.length < most) {
          const addSel = pickModel({
            blank: "Add a backup",
            onChange: (picked) => {
              if (!picked || rows.some((x) => x.model === picked)) return;
              rows.push({ model: picked, effort: "" });
              check(picked);
              paintByCard();
              mark();
            },
          });
          addSel.setModels(nonMetaCatalogue());
          const addBacking = !rows.some((x) => x.model === "")
            ? m("button", { class: "ed-link", type: "button", "aria-label": `Add backing model fallback for ${wName}`, onclick: () => { rows.push({ model: "", effort: "" }); paintByCard(); mark(); } }, "+ Backing model")
            : null;
          addRow = m("div", { class: "aset-bycard-row is-add" }, m("span", { class: "tset-model-n" }, "then"), addSel.el, addBacking);
        }
        return m("div", { class: "aset-bycard-card", "data-worker": wTag },
          m("div", { class: "aset-bycard-h" },
            glyph(cardIcon(wCard), `team-tile is-xs lib-tile is-${cardTone(wCard)}`),
            m("span", { class: "aset-bycard-name" }, wName),
            m("code", { class: "lib-tag" }, `@${wTag}`),
            !foundCard ? m("span", { class: "tset-hint" }, "(no longer available)") : null,
            m("span", { class: "th-sp" }),
            m("button", { class: "sm ghost tset-del", type: "button", "aria-label": `Remove override for ${wName}`, onclick: () => { byCard.delete(wTag); paintByCard(); mark(); } }, "Remove")),
          m("div", { class: "aset-bycard-rows" }, ...rowNodes, addRow));
      });
      byCardEl.replaceChildren(...entries);
      const free = workerCards().filter((w) => !byCard.has(w.tag));
      addByCard.replaceChildren(
        m("option", { value: "", selected: "" }, "Add a worker override…"),
        ...free.map((w) => m("option", { value: w.tag }, `${w.name} (@${w.tag})`)),
      );
      addByCard.value = "";
      addByCard.toggleAttribute("hidden", !free.length);
    }

    // Askable worker cards (`workers.ask`): null = chat default, [] / [...] = explicit subset.
    let askCustom = Array.isArray(wInit.ask);
    /** @type {Set<string>} */
    const askSet = new Set(Array.isArray(wInit.ask) ? wInit.ask : []);
    const askModeIn = m("select", {
      class: "set-select",
      "aria-label": "Worker agents it may use",
      onchange: () => {
        askCustom = askModeIn.value === "custom";
        paintAsk();
        mark();
      },
    },
    m("option", { value: "", ...(askCustom ? {} : { selected: "" }) }, "Follow the chat's default list"),
    m("option", { value: "custom", ...(askCustom ? { selected: "" } : {}) }, "Choose specific worker agents"));
    askModeIn.value = askCustom ? "custom" : "";
    const askBox = m("div", { class: "aset-ask-list" });
    function paintAsk() {
      if (!isMeta) return;
      askBox.toggleAttribute("hidden", !askCustom);
      if (!askCustom) {
        askBox.replaceChildren();
        return;
      }
      const available = workerCards();
      const known = new Set(available.map((w) => w.tag));
      const choices = available.filter((w) => !(w.shipped && always().includes(w.tag)));
      const missing = [...askSet].filter((t) => !known.has(t)).sort();
      askBox.replaceChildren(
        m("p", { class: "tset-hint" }, "Builder and Reviewer are always available."),
        ...choices.map((w) => {
          const cb2 = /** @type {HTMLInputElement} */ (m("input", {
            type: "checkbox",
            "aria-label": `May use ${w.name}`,
            onchange: () => {
              if (cb2.checked) askSet.add(w.tag);
              else askSet.delete(w.tag);
              mark();
            },
          }));
          cb2.checked = askSet.has(w.tag);
          return m("label", { class: "aset-check" }, cb2, `${w.name} (@${w.tag})`);
        }),
        ...missing.map((t) => {
          const cb2 = /** @type {HTMLInputElement} */ (m("input", {
            type: "checkbox",
            "aria-label": `Remove unavailable worker @${t}`,
            onchange: () => {
              if (cb2.checked) askSet.add(t);
              else askSet.delete(t);
              mark();
            },
          }));
          cb2.checked = askSet.has(t);
          return m("label", { class: "aset-check is-missing" }, cb2, `@${t} (no longer available)`);
        }),
      );
    }

    // Parallel file-editing workers (`workers.parallelize`).
    let parallelize = wInit.parallelize === true;
    const parallelIn = /** @type {HTMLInputElement} */ (m("input", {
      class: "ios-switch",
      type: "checkbox",
      role: "switch",
      "aria-label": "Run parallel file-editing workers",
      onchange: () => {
        parallelize = !!parallelIn.checked;
        mark();
      },
    }));
    parallelIn.checked = parallelize;

    if (isMeta) {
      paintLists = () => {
        list.paint();
        wList?.paint();
        paintByCard();
      };
    }

    // What it sees (worker cards only): a new card sees what it is asked, alone, until a choice here is made.
    const sees = { ...(mode === "new" ? NEW_SEES : c.sees) };
    const viewIn = m("select", { class: "set-select", "aria-label": "What it sees of the session", onchange: () => { sees.view = viewIn.value; paintRunning(); mark(); } },
      ...SUBAGENT_VIEW_WORDS.filter((v) => (st.data.views || []).includes(v.id)).map((v) => m("option", { value: v.id, ...(v.id === sees.view ? { selected: "" } : {}) }, `${v.name} — ${v.line}`)));
    viewIn.value = sees.view;
    const runningIn = m("input", { class: "ios-switch", type: "checkbox", role: "switch", "aria-label": "And the turn running now", onchange: () => { sees.running = !!runningIn.checked; mark(); } });
    runningIn.checked = !!sees.running;
    // The context window holds the turn running now already: the box says so, and asks nothing.
    const paintRunning = () => {
      const held = sees.view === "window";
      runningIn.disabled = held;
      runningIn.title = held ? "The context window has the turn running now in it" : "";
    };
    paintRunning();
    const changesIn = m("select", { class: "set-select", "aria-label": "And a change, as a patch", onchange: () => { sees.changes = changesIn.value || null; mark(); } },
      m("option", { value: "", ...(sees.changes ? {} : { selected: "" }) }, "none"),
      // The label says "as a patch" already: each choice is the change alone.
      ...(st.data.changes || []).map((/** @type {string} */ id) => m("option", { value: id, ...(id === sees.changes ? { selected: "" } : {}) }, CHANGE_SHORT[id] || CHANGE_WORDS[id] || id)));
    changesIn.value = sees.changes || "";

    // Its tools (SA2): each on unless switched off here. A switch takes a tool away, never gives one (SA-D4); writing
    // files is the level's.
    /** @type {string[]} */
    const toolIds = st.data.tools || Object.keys(TOOL_WORDS);
    /** @type {Set<string>} */
    const off = new Set(mode === "new" ? [] : c.toolsOff || []);
    const tools = toolIds.map((id) => {
      const words = TOOL_WORDS[id] || { name: id, line: "" };
      const sw = /** @type {HTMLInputElement} */ (m("input", { class: "ios-switch", type: "checkbox", role: "switch", "aria-label": words.name, onchange: () => { if (sw.checked) off.delete(id); else off.add(id); mark(); } }));
      const sub = m("span", {});
      return { id, words, sw, sub, row: formRow(m, { label: words.name, sub }, sw) };
    });
    /** The switches as `off` stands, each line as the level says it: one that reads only reads with its shell too. */
    const paintTools = () => {
      for (const t of tools) {
        t.sw.checked = !off.has(t.id);
        t.sub.replaceChildren(may === "read" && t.words.read ? t.words.read : t.words.line);
      }
    };
    // Its skills (the owner's of 12-11): the Library's, in the order added, each In full or On demand — a new one In
    // full —, as many as you like. One the Library no longer holds stays, said so, until it is taken out.
    /** @type {{ name: string, load: string }[]} */
    const skillRows = mode === "new" ? [] : /** @type {any} */ (fieldOf(c, "skills"));
    /** @type {string[]} */
    const skillLoads = st.data.skillLoads || Object.keys(SKILL_LOAD_WORDS);
    const skillsEl = m("div", { class: "aset-skills" });
    const skillsNone = m("p", { class: "tset-hint" });
    /** Each row's controls, by its skill, for the keys to go to. @type {Map<string, { on: () => HTMLElement | undefined, out: HTMLElement }>} */
    const skillKeys = new Map();
    const addSkill = /** @type {HTMLSelectElement} */ (m("select", {
      class: "set-select aset-skill-add",
      "aria-label": "Add a skill",
      onchange: () => {
        const name = String(addSkill.value);
        if (!name || skillRows.some((r) => r.name.toLowerCase() === name.toLowerCase())) return;
        skillRows.push({ name, load: "full" });
        paintSkills();
        mark();
        skillKeys.get(name)?.on()?.focus({ preventScroll: true });
      },
    }));
    /** Add a skill's row, under the skills: why there is nothing to add, where there is not. */
    const skillsAdd = m("div", { class: "ed-row is-add" }, addSkill, skillsNone);
    /** A skill's two ways to load: one Tab stop, the arrows move it (mcp-list.js's Tools). @param {{ name: string, load: string }} r */
    const loadSeg = (r) => {
      /** @type {Map<string, HTMLElement>} */
      const btns = new Map();
      const paintSeg = () => {
        for (const [id, b] of btns) {
          b.classList.toggle("on", id === r.load);
          b.setAttribute("aria-checked", id === r.load ? "true" : "false");
          b.setAttribute("tabindex", id === r.load ? "0" : "-1");
        }
      };
      const pickLoad = (/** @type {string} */ id) => { r.load = id; paintSeg(); mark(); };
      const el = m("div", {
        class: "set-seg aset-skill-load",
        role: "radiogroup",
        "aria-label": `How ${r.name} loads`,
        onkeydown: (/** @type {KeyboardEvent} */ e) => {
          const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          const next = skillLoads[(skillLoads.indexOf(r.load) + step + skillLoads.length) % skillLoads.length];
          pickLoad(next);
          btns.get(next)?.focus();
        },
      }, ...skillLoads.map((id) => {
        const b = m("button", { class: "set-seg-btn", type: "button", role: "radio", "data-load": id, title: SKILL_LOAD_WORDS[id]?.line || "", onclick: () => pickLoad(id) }, SKILL_LOAD_WORDS[id]?.name || id);
        btns.set(id, b);
        return b;
      }));
      paintSeg();
      return { el, on: () => btns.get(r.load) };
    };
    /** The skills as `skillRows` stands: a row each — its name, what it is for, how it loads, Take out —, then Add a skill. */
    function paintSkills() {
      const held = skillsByName();
      skillKeys.clear();
      skillsEl.replaceChildren(...skillRows.map((r, i) => {
        const s = held.get(r.name.toLowerCase());
        const out = m("button", { class: "sm ghost tset-del", type: "button", "aria-label": `Take ${s?.name || r.name} out`, onclick: () => {
          skillRows.splice(i, 1);
          paintSkills();
          mark();
          // The keys go to the row that took its place, else the one before, else Add a skill.
          (skillKeys.get(skillRows[i]?.name ?? skillRows[i - 1]?.name ?? "")?.out || addSkill).focus({ preventScroll: true });
        } }, "Take out");
        const seg = loadSeg(r);
        skillKeys.set(r.name, { on: seg.on, out });
        return formRow(m, {
          label: m("span", { class: "aset-skill-name" }, s?.name || r.name),
          sub: !s ? "Not in your Library now: left out where it runs, until it is back"
            : s.description ? m("span", { class: "aset-skill-desc", title: s.description }, s.description) : null,
          cls: `aset-skill${s ? "" : " is-missing"}`,
        }, m("div", { class: "aset-skill-ctl" }, seg.el, out));
      }));
      const free = library().filter((s) => !skillRows.some((r) => held.get(r.name.toLowerCase()) === s));
      addSkill.replaceChildren(
        m("option", { value: "", selected: "" }, skillRows.length ? "Add another skill…" : "Add a skill…"),
        ...free.map((s) => m("option", { value: s.name, ...(s.description ? { title: s.description } : {}) }, skillChoiceWords(s))));
      addSkill.value = "";
      addSkill.toggleAttribute("hidden", !free.length);
      skillsNone.replaceChildren(!library().length ? "Your Library has no skills yet: add one in Library › Skills, then attach it here." : !free.length ? "Every skill in your Library is attached." : "");
    }

    // A level raised while how it thinks stays as written: its words may say otherwise (the plan's case 8).
    const raised = m("p", { class: "tset-hint aset-raised", role: "note", hidden: "" });
    const error = m("p", { class: "tset-error", role: "alert" });
    const note = m("p", { class: "tset-why" });
    const save = m("button", { class: "zc-btn zc-btn-v-default", type: "button", "data-writes": "", onclick: () => void submit() }, "Save");

    /** The levels, and what goes with one that changes anything, as `may` stands. */
    function paintLevel() {
      for (const [id, r] of levels) r.checked = id === may;
      // One that only reads runs no editing workers: its switch rests, kept for when it may change files again.
      parallelIn.disabled = isMeta && may === "read";
      parallelIn.title = parallelIn.disabled ? "A read-only orchestrator runs no file-editing workers" : "";
      access.replaceChildren(may === "read"
        ? "Reads files. With Shell on, it can inspect Git history and diffs. It can run an assigned task check in a separate copy if the chat permits it. Shared dependency folders can change."
        : may === "copy"
          ? "Use this for tests and builds. The agent can write in a disposable copy under the chat’s permissions. Only its report comes back."
          : "The agent can return changes for you to apply. Without a Git commit, it may edit the chat’s folder directly.");
      holds.toggleAttribute("hidden", isMeta || may === "read");
      runsBox.toggleAttribute("hidden", isMeta || may === "read");
      paintTools();
    }
    thinksHint.replaceChildren(isMeta
      ? "Its instructions as the chat's orchestrator: how it plans, delegates to workers, and verifies results. Injected cache-safely at turn start."
      : "Its own paragraph, or nothing: with nothing it works as your agent would, on what it is asked. Asked by its tag, Filament adds the rest: its verdict or its result first, then its reasons and evidence.");

    const currentWorkers = () => normalizeWorkers({
      models: [...wModels],
      efforts: effortsIn(wModels, wEfforts),
      byCard: Object.fromEntries(byCard),
      ask: askCustom ? [...askSet] : null,
      parallelize,
    });
    const values = () => ({
      tag: String(tagIn.value).trim().replace(/^@/, "").toLowerCase(),
      name: String(nameIn.value).trim(),
      goodFor: String(goodIn.value).trim(),
      thinks: String(thinksIn.value).trim(),
      skills: skillRows.map((r) => ({ name: r.name, load: r.load })),
      may,
      models: [...models],
      efforts: effortsIn(models, efforts),
      sees: { view: sees.view, running: !!sees.running, changes: sees.changes || null },
      // One that only reads runs nothing of its own: what the box holds goes with the choice.
      mayRun: isMeta || may === "read" ? [] : runLines(),
      toolsOff: toolIds.filter((id) => off.has(id)),
      ...(isMeta ? { workers: currentWorkers() } : {}),
    });
    /**
     * An edit's body: only what changed, in the fields' order. A field of a shipped card you had changed, now as it
     * ships again, is sent as null: put back, as the server's log then says it.
     * @param {ReturnType<typeof values>} v
     */
    const changes = (v) => {
      const now = /** @type {Record<string, unknown>} */ (v);
      const diff = Object.fromEntries(fields.filter((k) => !same(now[k], fieldOf(c, k)))
        .map((k) => [k, shipped && (c.set || []).includes(k) && same(now[k], fieldOf(ships, k)) ? null : now[k]]));
      // Its models go with their efforts: a list of names alone is read as none set.
      const effortsChanged = !same(v.efforts, effortsIn(modelsOf(c), c.efforts)) || ("models" in diff && Object.keys(v.efforts).length);
      return { ...diff, ...(effortsChanged ? { efforts: v.efforts } : {}) };
    };
    /**
     * A new card's body: its efforts only where it names some — its models, names alone, say none —, and its skills
     * where it carries some, or is a copy of a card that does: a copy given none takes its card's.
     * @param {ReturnType<typeof values>} v
     */
    const made = ({ efforts: e, sees: s, mayRun: mr, workers: w, skills: sk, ...v }) => {
      const own = { ...(Object.keys(e).length ? { efforts: e } : {}), ...(sk.length || c?.skills?.length ? { skills: sk } : {}) };
      return isMeta ? { ...v, meta: true, ...own, workers: w } : { ...v, sees: s, mayRun: mr, ...own };
    };
    const why = () => {
      const v = values();
      if (mode === "edit" && !Object.keys(changes(v)).length) return "Nothing has changed yet";
      if (mode !== "edit") {
        if (!v.tag)
          return isMeta
            ? (mode === "copy" ? `A copy of ${c.name} needs a tag of its own` : "An orchestrator needs a tag")
            : (mode === "copy" ? `A copy of ${c.name} needs a tag of its own: what you will type after @` : "An agent needs a tag: what you type after @");
        if (!TAG.test(v.tag)) return "A tag is 2 to 24 letters, digits and dashes, and starts with a letter";
        const taken = cards().find((x) => x.tag === v.tag);
        if (taken) return `@${v.tag} is taken by ${taken.name}`;
        // One made again from a card kept as saved names no card it copies: each of its skills is added anew, so one
        // the Library no longer holds is refused, as the server would.
        const gone = mode === "copy" && c.kept ? skillsGone(v) : [];
        if (gone.length) return `Take ${listed(gone)} out first: not in your Library now`;
      }
      if (!v.name || !v.goodFor) return isMeta ? "An orchestrator needs a name and what it is good for" : "An agent needs a name and what it is good for";
      return null;
    };
    const mark = () => {
      const no = why();
      save.toggleAttribute("disabled", busy || !!no);
      note.replaceChildren(...(no ? [no] : []));
      paintMarks();
      const from = mode === "new" ? "" : String(c.may || "");
      const verifies = may === "copy" && shipped && c.tag === "reviewer" && c.thinks === ships?.thinks;
      const up = !!from && !verifies && (MAY_RANK[/** @type {keyof typeof MAY_RANK} */ (may)] ?? 0) > (MAY_RANK[/** @type {keyof typeof MAY_RANK} */ (from)] ?? 0)
        && !!String(c.thinks || "").trim() && String(thinksIn.value).trim() === String(c.thinks || "").trim();
      raised.toggleAttribute("hidden", !up);
      raised.replaceChildren(up ? RAISED[from] || "" : "");
    };
    /** Each field's marks as the editor stands: "changed" while it differs from how it ships, Filament's moved words while it is yours. */
    function paintMarks() {
      if (!shipped) return;
      const now = /** @type {Record<string, unknown>} */ (values());
      for (const [k, x] of marks) x.paint(!same(now[k], fieldOf(ships, k)), moved.has(k));
    }
    /** A field's marks on a shipped card (editor-sheet.js): "changed" and Put back, Filament's moved words. @param {string} k */
    function fieldMark(k) {
      return shippedMarks(m, { label: (isMeta ? ORCH_FIELD_LABELS[k] : FIELD_LABELS[k]) || k, ships: shipsWords(k), back: () => putBack(k) });
    }
    /** A field as a shipped card ships it, in words: what Show gives. @param {string} k */
    function shipsWords(k) {
      const s = /** @type {any} */ (fieldOf(ships, k));
      return k === "may" ? (isMeta ? ORCHESTRATOR_MAY_WORDS[s] || MAY_WORDS[s] || s : MAY_WORDS[s] || s)
        : k === "models" ? (isMeta ? backingModelWords({ models: s }) : modelWords({ models: s }))
          : k === "sees" ? seesWords(s)
            : k === "mayRun" ? (s.length ? s.join(" · ") : "none")
              : k === "skills" ? (s.length ? skillsListWords({ skills: s }) : "None")
                : k === "toolsOff" ? (s.length ? `Without ${listed(toolNames(s))}` : "Every tool its level gives")
                  : k === "workers" ? workerSummaryWords(s, /** @type {any} */ (fieldOf(ships, "may")))
                    : s || NO_WORDS;
    }
    /** A field of a shipped card put back in the editor as it ships; Save keeps it so. The keys go to its control. @param {string} k */
    function putBack(k) {
      const s = /** @type {any} */ (fieldOf(ships, k));
      /** @type {any} */
      let at = null;
      if (k === "name") { nameIn.value = s; at = nameIn; }
      else if (k === "goodFor") { goodIn.value = s; at = goodIn; }
      else if (k === "thinks") { thinksIn.value = s; paintCount(); at = thinksIn; }
      else if (k === "may") { may = s; paintLevel(); at = levels.get(may); }
      else if (k === "models") {
        models.splice(0, models.length, ...s);
        // Its rows' efforts as it ships, with them.
        for (const x of Object.keys(efforts)) delete efforts[x];
        Object.assign(efforts, effortsIn(s, ships?.efforts));
        models.forEach(check);
        list.paint();
        at = list.el.querySelector?.(".model-chip");
      }
      else if (k === "sees") { Object.assign(sees, s); viewIn.value = s.view; runningIn.checked = !!s.running; changesIn.value = s.changes || ""; paintRunning(); at = viewIn; }
      else if (k === "mayRun") { runsIn.value = s.join("\n"); at = runsIn; }
      else if (k === "skills") {
        skillRows.splice(0, skillRows.length, ...s);
        paintSkills();
        at = skillKeys.get(skillRows[0]?.name ?? "")?.on() || addSkill;
      }
      else if (k === "toolsOff") { off.clear(); for (const id of s) off.add(id); paintTools(); at = tools[0]?.sw; }
      else if (k === "workers" && isMeta) {
        wModels.splice(0, wModels.length, ...s.models);
        for (const x of Object.keys(wEfforts)) delete wEfforts[x];
        Object.assign(wEfforts, effortsIn(s.models, s.efforts));
        wModels.forEach(check);
        wList?.paint();
        byCard.clear();
        for (const [t, rows] of Object.entries(s.byCard || {})) {
          byCard.set(t, /** @type {any[]} */ (rows).map((r) => ({ model: r.model, effort: r.effort || "", ...workerSpeedOf(r.codexSpeed) })));
          for (const r of /** @type {any[]} */ (rows)) if (r.model) check(r.model);
        }
        paintByCard();
        askCustom = Array.isArray(s.ask);
        askSet.clear();
        for (const t of Array.isArray(s.ask) ? s.ask : []) askSet.add(t);
        askModeIn.value = askCustom ? "custom" : "";
        paintAsk();
        parallelize = s.parallelize === true;
        parallelIn.checked = parallelize;
        at = wList?.el.querySelector?.(".model-chip") || parallelIn;
      }
      mark();
      at?.focus?.({ preventScroll: true });
    }
    const paintCount = () => {
      const n = String(thinksIn.value).trim().length;
      thinksCount.replaceChildren(`${count(n)} / ${count(limits.thinks)}`);
      thinksCount.classList.toggle("is-near", n >= limits.thinks * NEAR && n <= limits.thinks);
      thinksCount.classList.toggle("is-over", n > limits.thinks);
    };
    async function submit() {
      if (busy || why()) return;
      const v = values();
      busy = true;
      mark();
      error.replaceChildren();
      try {
        const r = mode === "edit"
          ? await call(`/agents/${encodeURIComponent(c.tag)}`, { method: "PUT", body: changes(v) })
          : await call("/agents", { method: "POST", body: mode === "copy" && !c.kept ? { from: c.tag, ...made(v) } : made(v) });
        st.data.saved = r.saved;
        // A card kept under the tag it was saved under gives way to it.
        if (r.held) st.data.held = r.held;
        if (r.shipped) st.data.shipped = r.shipped;
        if (r.ask) st.data.ask = r.ask;
        tookModels(r);
        const a = r.agent;
        toast(mode === "edit"
            ? `${a.name} is saved`
            : isMeta
              ? `${a.name} is saved: pick it in a chat or thread's model picker under Orchestrators`
              : `${a.name} is saved: start a message with @${a.tag} to ask it, or tick “Your agent may use it” for your agent to use it`);
        close(mode === "edit" ? null : a);
        changed();
      } catch (e) {
        busy = false;
        error.replaceChildren(errText(e));
        mark();
      }
    }
    paintLevel();
    paintSkills();
    paintByCard();
    paintAsk();
    paintCount();
    mark();
    /** What a close would throw away: anything that differs from what the editor opened with. */
    const opened = JSON.stringify(values());
    const dirty = () => !busy && JSON.stringify(values()) !== opened;
    const foot = m("div", { class: "ed-foot" },
      error,
      note,
      m("button", { class: "zc-btn zc-btn-v-secondary", type: "button", onclick: () => close() }, "Cancel"),
      save);
    const tileCard = c || (isMeta ? { meta: true } : null);
    const tile = glyph(cardIcon(tileCard), `team-tile lib-tile ed-tile is-${cardTone(tileCard)}`);
    const refresh = () => paintLists();
    // A shipped card's Put back all: every part of it as it ships, on your word (SA-D2).
    const plain = !(c?.set || []).length;
    const resetAll = shipped
      ? m("button", { class: "sm ghost", type: "button", "data-writes": "", ...(plain ? { disabled: "" } : {}), title: plain ? "It is as it ships" : "Every part of it as it ships", onclick: () => void putBackWhole() }, "Put back all")
      : null;
    async function putBackWhole() {
      if (busy) return;
      busy = true;
      mark();
      error.replaceChildren();
      try {
        if (await putBackAll(c)) close();
        else {
          busy = false;
          mark();
        }
      } catch (e) {
        busy = false;
        error.replaceChildren(errText(e));
        mark();
      }
    }
    const body = isMeta
      ? [
          part(m, "", [
            mode === "edit"
              ? formRow(m, { label: "Tag", sub: "It stays: chats and workflows name it" }, m("code", { class: "tset-code aset-tag" }, `@${c.tag}`))
              : formRow(m, { label: "Tag", sub: "Short identifier for this orchestrator" }, tagIn),
            formRow(m, { label: labelled("Name", "name") }, nameIn),
            movedAt("name"),
            formRow(m, { label: labelled("Good for", "goodFor"), sub: "One line: what to use it for" }, goodIn),
            movedAt("goodFor"),
          ], "Selectable in a chat or thread's model picker under Orchestrators."),
          part(m, "How it thinks", [m("div", { class: "ed-row is-wide" }, thinksIn, thinksCount), movedAt("thinks")], thinksHint, mineAt("thinks")),
          part(m, "Skills", [skillsEl, skillsAdd, movedAt("skills")], ORCH_SKILLS_HINT, mineAt("skills")),
          part(m, "Permissions", [m("div", { class: "ed-row is-wide" }, levelList, raised), movedAt("may")], "A read-only orchestrator changes no files while preserving Full-access read scope.", mineAt("may")),
          part(m, "Backing model", [m("div", { class: "ed-row is-wide" }, list.el), movedAt("models")], BACKING_HINT, mineAt("models")),
          part(m, "Workers", [
            formRow(m, { label: "Default worker models", sub: "First choice first when a worker has no override below", wide: true }, wList?.el),
            formRow(m, { label: "Per-worker model overrides", sub: "Pin specific worker agents to their own model and effort, or choose “Same as backing model”", wide: true }, byCardEl, addByCard),
            formRow(m, { label: "Worker agents it may use", sub: "Saved worker cards this orchestrator may launch by itself", wide: true }, askModeIn, askBox),
            formRow(m, { label: "Run parallel file-editing workers", sub: "Launch multiple editing workers at once without pausing for a confirmation card. A chat can override this." }, parallelIn),
            movedAt("workers"),
          ], "Chat-level worker overrides on the Agents tab still win over these defaults.", mineAt("workers")),
          part(m, "Its tools", [...tools.map((t) => t.row), movedAt("toolsOff")],
            "A switch takes a tool away, never gives one: where a chat switches one off, it is off there too. On a coding agent these reach the tools Filament hands it, and its own shell and web calls it asks before making.",
            mineAt("toolsOff")),
          shipped ? part(m, "", [formRow(m, { label: "As it ships", sub: plain ? "Nothing of it is changed" : `What you changed of it — ${changedWords(c)} — put back` }, resetAll)]) : null,
        ]
      : [
          part(m, "", [
            mode === "edit"
              ? formRow(m, { label: "Tag", sub: "It stays: answers already in your chats name it" }, m("code", { class: "tset-code aset-tag" }, `@${c.tag}`))
              : formRow(m, { label: "Tag", sub: "What you type after @" }, tagIn),
            formRow(m, { label: labelled("Name", "name") }, nameIn),
            movedAt("name"),
            formRow(m, { label: labelled("Good for", "goodFor"), sub: "One line: what to use it for" }, goodIn),
            movedAt("goodFor"),
          ], "Any agent can be asked."),
          part(m, "How it thinks", [m("div", { class: "ed-row is-wide" }, thinksIn, thinksCount), movedAt("thinks")], thinksHint, mineAt("thinks")),
          part(m, "Skills", [skillsEl, skillsAdd, movedAt("skills")], SKILLS_HINT, mineAt("skills")),
          part(m, "May do", [m("div", { class: "ed-row is-wide" }, levelList, access, holds, raised), movedAt("may"), runsBox], "Whoever asks it. One ask may lower it, never raise it.", mineAt("may")),
          part(m, "Its tools", [...tools.map((t) => t.row), movedAt("toolsOff")],
            "A switch takes a tool away, never gives one: where a chat switches one off, it is off there too. Writing files is its level's — May do. On a coding agent these reach the tools Filament hands it, and its own shell and web calls it asks before making.",
            mineAt("toolsOff")),
          part(m, "Model", [m("div", { class: "ed-row is-wide" }, list.el), movedAt("models")], m("span", {}, modelHint, MODELS_HINT), mineAt("models")),
          part(m, "Sees", [
            formRow(m, { label: "Of the chat", sub: "One ask or launch can choose otherwise" }, viewIn),
            formRow(m, { label: "And the turn running now" }, runningIn),
            formRow(m, { label: "And the code changes, as a patch" }, changesIn),
            movedAt("sees"),
          ], null, mineAt("sees")),
          shipped ? part(m, "", [formRow(m, { label: "As it ships", sub: plain ? "Nothing of it is changed" : `What you changed of it — ${changedWords(c)} — put back` }, resetAll)]) : null,
        ];
    return {
      title: mode === "new" ? (isMeta ? "New orchestrator" : "New agent") : mode === "copy" ? `A copy of ${c.name}` : `Edit ${c.name}`,
      tile,
      sub: mode === "new" ? (isMeta ? "Saving starts nothing: pick it in a chat or thread's model picker under Orchestrators." : "Saving starts nothing: you ask it in a chat.")
        : mode === "copy" && c.kept ? `Made again from ${c.name}, kept as you saved it: it needs a tag of its own. Saving starts nothing.`
        : mode === "copy" ? `From ${c.name}: it needs a tag of its own. Saving starts nothing.`
          : shipped ? `@${c.tag} ships with Filament: every part of it is yours to change, and Put back gives Filament's again` : `@${c.tag}`,
      body,
      foot,
      dirty,
      first: mode === "edit" ? nameIn : tagIn,
      refresh,
    };
  }

  // ---- the page ----------------------------------------------------------------------------------------------------
  function paint() {
    if (st.failed) {
      acts?.replaceChildren();
      body.replaceChildren(m("div", { class: "tset-failed" },
        m("p", { class: "set-error" }, `The agents could not be read: ${st.failed}`),
        m("button", { class: "sm", type: "button", onclick: () => void load() }, "Try again")));
      return;
    }
    if (!st.data) {
      body.replaceChildren(m("p", { class: "set-note" }, "Loading…"));
      return;
    }
    openers.cards.clear();
    const news = newButtons();
    if (acts) keepingFocus(acts, () => acts.replaceChildren(...news));
    // The page is drawn again whole — a card opened, a tick — and the control that had the focus is a
    // new node after it: the keyboard's place is put back on the one that sits where it sat.
    // One page (U13-D4), one column (the owner's redesign of 11-09): How to use them where it is open, Orchestrators,
    // Agents, and what holds for every sub-agent.
    keepingFocus(body, () => body.replaceChildren(m("div", { class: "lib-ag" },
      acts ? null : m("div", { class: "lib-ag-bar" }, m("span", { class: "lib-gap" }), ...news),
      st.guide ? guide() : null,
      orchestratorsList(),
      agentsList(),
      everySec())));
  }

  /** The cards, read again: who uses each and whose model cannot run with them. */
  async function read() {
    st.failed = null;
    try {
      st.data = await call("/agents");
    } catch (e) {
      st.failed = errText(e);
    }
  }
  async function load() {
    await read();
    paint();
    // Opened on a new agent's or orchestrator's editor: its sheet over the page, once read.
    if (!st.failed && start === "new") edit("new", null);
    if (!st.failed && start === "new-orchestrator") edit("new", null, null, true);
  }

  paint();
  void load();
  call("/models?all=1")
    .then((c) => {
      st.catalogue = c?.models || c?.data || [];
      st.families = c?.families || [];
      st.editing?.refresh?.();
    })
    .catch(() => {});
}

// @ts-check
import { onBus } from "../lib/bus.js";
import { closeOverlaysFor } from "../lib/ui.js";
import { h } from "../../lib/dom.js";
import { api } from "../lib/api.js";
import { routeFor } from "../lib/router.js";
import { createModelSelect } from "../composer/model.js";
import { AUTOMATIC_LEARNING, learningNotice, learningPicker } from "../lib/memory-learning.js";
import { effortChip } from "../lib/effort-chip.js";
import { row } from "./rows.js";
import { renderMemoryChats, SEARCH_ROWS as CHATS_ROWS } from "./memory-chats.js";
import { renderMemoryEngine, SEARCH_ROWS as ENGINE_ROWS } from "./memory-engine.js";

/** Settings search's words for the page (search.js, HS-D68): its own rows, then a project's and the engine's, each
 *  checked against its code by a test. */
export const SEARCH_ROWS = Object.freeze([
  { label: "Model", words: "memory model summarizer side learns with effort curator" },
  { label: "Other agents", words: "memory door mcp connect" },
  { label: "What memory holds", words: "claims memories dossier questions library browse" },
  ...CHATS_ROWS,
  ...ENGINE_ROWS,
]);

/** What memory's model does, under its row. */
export const SIDE_WORDS = "Memory reads finished chats to save useful details for each project. You can also turn on chat naming in Settings › Experimental.";
/** What memory calls where no model is set. */
export const UNSET_WORDS = AUTOMATIC_LEARNING;

/**
 * @param {HTMLElement} body
 * @param {{ onToast?: (msg: string, kind?: string) => void, getChain?: () => string | undefined }} [cb]
 * @param {{ h?: typeof h, api?: (path: string, o?: any) => Promise<any>, modelSelect?: typeof createModelSelect, bus?: typeof import("../lib/bus.js").onBus, menu?: any }} [io]
 *   `menu`: what opens the effort chip's menu
 */
export function renderMemory(body, cb = {}, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const pickModel = io.modelSelect || createModelSelect;
  const toast = cb.onToast || (() => {});

  const st = {
    enabled: true,
    missingList: false,
    /** @type {any} */ target: null,
    /** @type {any} */ models: null,
    /** The models a route answers, as the composer's picker offers them. @type {any[]} */ catalogue: [],
    /** The catalogue's families: the efforts each model takes, for the effort's chip. @type {any[]} */ families: [],
  };
  const modelsEl = m("div", { class: "mset-models" });

  /** @param {Record<string, any>} want */
  async function setModels(want) {
    const n = ++reading;
    try {
      const r = await call("/memory/models", { method: "POST", body: want });
      if (n !== reading) return refresh();
      if (r?.models) {
        st.models = r.models;
        st.enabled = r.enabled !== false;
        st.target = r.target;
      }
    } catch (/** @type {any} */ e) {
      toast(e?.body?.error || e?.message || String(e), "err");
      return refresh();
    }
    paintModels();
  }

  let reading = 0;
  /** @type {HTMLElement | null} */
  let control = null;
  function paintModels() {
    const restore = control && (closeOverlaysFor(control) || modelsEl.contains?.(document.activeElement));
    const md = st.models;
    if (!md) return modelsEl.replaceChildren();
    const on = md.summarizer !== "off";
    const set = on && md.summarizer !== "auto" ? String(md.summarizer || "") : "";
    const { pick, pause, review } = learningPicker({
      m, picker: pickModel, models: st.catalogue, families: st.families, saved: md.summarizer || "",
      defaultDesc: UNSET_WORDS, save: setModels,
    });
    control = pick.el;
    const target = st.target || st.catalogue.find((x) => x.id === set)?.memory;
    const chip = effortChip({
      label: "Memory's effort",
      value: md.effort || "",
      onChange: (level) => void setModels({ effort: level }),
      model: () => set || md.now || "",
      families: () => st.families,
      inherit: () => ({ level: "low", desc: "Memory reads and files what a session teaches; it does not solve" }),
      mk: m,
      ...(io.menu ? { menu: io.menu } : {}),
    });
    chip.el.hidden = !on;
    const reason = md.whyNone && !md.whyNone.includes("Settings") ? md.whyNone : "";
    const desc = !st.enabled ? "Memory is off. Your learning preferences will apply when you turn it on."
      : !on ? "Learning is off. Chat history is still available. Choose a model or use automatic learning to resume."
      : set && md.whyNone && !md.now ? `Learning paused. ${md.whyNone} Your choice is saved.`
      : set ? target ? `${SIDE_WORDS} ${learningNotice(target)}` : SIDE_WORDS
      : md.now ? `${UNSET_WORDS} Outside a chat, Memory uses ${md.now}.`
      : `${UNSET_WORDS} ${reason || "Connect a provider or choose a supported coding agent to start learning."}`;
    modelsEl.replaceChildren(
      row("Model", desc, m("div", { class: "mset-pick" }, pick.el, chip.el, pause), { h: m }),
      review,
      ...(st.missingList ? [m("button", { class: "ghost sm", type: "button", onclick: () => void refresh() }, "Retry model list")] : []),
    );
    if (restore) pick.el.focus?.();
  }

  // A project left out of memory, and what memory does with its chats, first; then its model, the way to its door for
  // other agents — Settings › Connect other apps', where the other apps are (the owner's of 11-09) —, where what it
  // holds went, and its engine.
  const chatsEl = m("div", { class: "mset-chats" });
  const engineEl = m("div", { class: "mset-engine" });
  const agents = row(
    "Other agents",
    "Claude Code, Codex and any other agent can use this memory too: the command that gives them its door is in Connect other apps.",
    m("a", { class: "inst-link mset-connect", href: routeFor("settings", { section: "connect" }) }, "Settings › Connect other apps"),
    { h: m },
  );
  const holds = row(
    "What memory holds",
    "Its memories, each workspace's dossier, its questions and how models did there moved to the Library: what Filament keeps for you across chats.",
    m("a", { class: "inst-link mset-library", href: routeFor("library", { page: "memory" }) }, "Library › Memory"),
    { h: m },
  );
  body.replaceChildren(chatsEl, modelsEl, agents, holds, engineEl);
  renderMemoryChats(chatsEl, cb, io);
  renderMemoryEngine(engineEl, cb, io);
  async function refresh() {
    const n = ++reading;
    try {
      const [r, c] = await Promise.all([call("/memory/models"), call("/models?all=1&memory=1").catch(() => null)]);
      if (n !== reading || modelsEl.isConnected === false) return;
      st.models = r.models;
      st.enabled = r.enabled !== false;
      st.target = r.target;
      st.missingList = !c;
      st.catalogue = c?.models || c?.data || [];
      st.families = c?.families || [];
      paintModels();
    } catch (/** @type {any} */ e) {
      if (n !== reading) return;
      modelsEl.replaceChildren(m("span", {}, e?.message || "Couldn’t read Memory models."),
        m("button", { class: "ghost sm", type: "button", onclick: () => void refresh() }, "Try again"));
    }
  }
  const events = io.bus || onBus;
  const off = events((msg) => {
    if (modelsEl.isConnected === false) return void off();
    if (["coding-agents", "models-discovered", "config-changed", "hello"].includes(msg.type)) void refresh();
  });
  void refresh();
}

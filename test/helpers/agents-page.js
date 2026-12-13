// @ts-check
// Library › Agents on the fake DOM, over a thin stand-in for the admin routes with the real card store behind them.
// Filament's settings the page draws (Every sub-agent) go through the real field writes over a configuration kept in
// memory. Every call is recorded. agents-page.test.js drives the orchestrators, the worker agents and How to use them
// with it.
import { renderLibraryAgents } from "../../src/ui/harness/library/agents.js";
import { schemaAsJson } from "../../src/core/schema.js";
import { defaultConfig } from "../../src/config.js";
import { changeFields } from "../../src/app/config-fields.js";
import { CARD_MAY, CARD_VIEWS, CARD_CHANGES, CARD_LIMITS, CARD_SKILL_LOADS, CARD_TOOLS, OWN_WORKERS, createAgentCardStore } from "../../src/services/agent-cards.js";
import { SUBAGENT_STARTS } from "../../src/services/subagent-starts.js";
import { fakeH, textOf, buttonsOf } from "./fake-dom.js";
import { modelSelects } from "./views-io.js";

/** Every node under `n` that `pred` picks. @param {any} n @param {(x: any) => boolean} pred @param {any[]} [out] @returns {any[]} */
export const all = (n, pred, out = []) => {
  if (n && typeof n === "object") {
    if (pred(n)) out.push(n);
    for (const k of n.kids || []) all(k, pred, out);
  }
  return out;
};
/** Every node under `n` wearing a class. @param {any} n @param {string} cls */
export const every = (n, cls) => all(n, (x) => String(x.attrs?.class || "").split(/\s+/).includes(cls) || !!x.classList?.contains?.(cls));
/** The first. @param {any} n @param {string} cls */
export const one = (n, cls) => every(n, cls)[0];
/** The button under `n` whose words are these. @param {any} n @param {string} words */
export const btn = (n, words) => buttonsOf(n).find((b) => textOf(b) === words);
/** A field, by its label. @param {any} n @param {string} label */
export const field = (n, label) => all(n, (x) => ["input", "textarea", "select"].includes(x.tag) && x.attrs?.["aria-label"] === label)[0];
/** Type into a field as a person does. @param {any} f @param {string} value */
export const type = (f, value) => {
  f.value = value;
  f.dispatch("input", { target: f });
};
/** Pick an option of a select as a person does. @param {any} f @param {string} value */
export const pick = (f, value) => {
  f.value = value;
  f.dispatch("change", { target: f });
};
export const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
};

/**
 * The page on the fake DOM. `saved`: your agents to start with; `refuse(method, path, body)`: an answer in words that
 * refuses a call instead; `confirm`: the sheet's answer; `start`: what the page opens on; `ask`: the tags ticked to
 * start with; `problems`: why a model cannot run an agent now, by the model's name; `failRead`: the read that fails
 * until `heal`; `hold(method, path)`: a promise a write waits on before it answers; `acts`: the page's head, where its
 * New… buttons go, else a bar in the page; `dataDir`: the folder the store reads its file from — an agents file of the
 * test's own — else none; `config`: Filament's settings changed from its defaults before the page reads them;
 * `library`: the Library's skills a card may carry, by name and what each is for — a save refuses one added that it
 * does not hold, as the server's store does.
 * @param {{ saved?: any[], refuse?: (method: string, path: string, body: any) => any, confirm?: boolean, start?: string,
 *   failRead?: boolean, ask?: string[], problems?: Record<string, string>, workerProblems?: Record<string, string>,
 *   hold?: (method: string, path: string) => Promise<void> | null,
 *   acts?: any, dataDir?: string, config?: (cfg: any) => void,
 *   catalogue?: any[], families?: any[], library?: { name: string, description: string }[] }} [o]
 */
export async function openAgents(o = {}) {
  const library = o.library || [];
  const skillNamed = (/** @type {string} */ name) => library.find((s) => s.name.toLowerCase() === name.toLowerCase())?.name ?? null;
  const cardStore = createAgentCardStore({ dataDir: o.dataDir ?? null, now: () => 1, skillNamed });
  for (const c of o.saved || []) cardStore.create(c);
  let failRead = !!o.failRead;
  /** @type {[string, string, any][]} */
  const calls = [];
  /** @type {[string, string | undefined][]} */
  const toasts = [];
  /** @type {any[]} */
  const sheets = [];
  let changed = 0;
  const saved = () => cardStore.list().filter((c) => !c.shipped);
  /**
   * As the list's route says it: each card none of whose models can run an agent now, with why (each one's, of a
   * list), and each whose first cannot while another can — the one it runs on meanwhile, and those passed.
   */
  const modelsNow = () => {
    /** @type {Record<string, string>} */
    const problems = {};
    /** @type {Record<string, { model: string, passed: { model: string, why: string }[] }>} */
    const fallbacks = {};
    /** @type {Record<string, { default?: string, byCard?: Record<string, string> }>} */
    const workerProblems = {};
    /** @type {Record<string, { default?: { model: string, passed: { model: string, why: string }[] }, byCard?: Record<string, { model: string, passed: { model: string, why: string }[] }> }>} */
    const workerFallbacks = {};
    /** @param {readonly string[]} list */
    const healthOf = (list) => {
      const whys = list.map((m) => ({ model: m, why: m ? o.problems?.[m] ?? null : null }));
      const at = whys.findIndex((w) => !w.why);
      if (list.length && at < 0) return { problem: list.length === 1 ? String(whys[0].why) : whys.map((w) => `${w.model}: ${w.why}`).join("; "), fallback: null };
      if (at > 0) return { problem: null, fallback: { model: list[at], passed: whys.slice(0, at).map((w) => ({ model: w.model, why: String(w.why) })) } };
      return { problem: null, fallback: null };
    };
    for (const c of cardStore.list()) {
      const own = healthOf(c.models || []);
      if (own.problem) problems[c.tag] = own.problem;
      else if (own.fallback) fallbacks[c.tag] = own.fallback;
      if (c.meta && c.workers) {
        const def = healthOf(c.workers.models || []);
        if (def.problem) (workerProblems[c.tag] ??= {}).default = def.problem;
        else if (def.fallback) (workerFallbacks[c.tag] ??= {}).default = def.fallback;
        for (const [wTag, rows] of Object.entries(c.workers.byCard || {})) {
          const h = healthOf(rows.map((r) => r.model));
          if (h.problem) ((workerProblems[c.tag] ??= {}).byCard ??= {})[wTag] = h.problem;
          else if (h.fallback) ((workerFallbacks[c.tag] ??= {}).byCard ??= {})[wTag] = h.fallback;
        }
      }
    }
    return { problems, fallbacks, workerProblems, workerFallbacks };
  };
  /** Who uses each card, as the list's route says it. */
  const usedBy = () => {
    /** @type {Record<string, { starts: any[] }>} */
    const out = {};
    const of = (/** @type {string} */ tag) => (out[tag] ??= { starts: [] });
    for (const s of Object.values(SUBAGENT_STARTS)) of(s.worker).starts.push({ id: s.id, name: s.name });
    return out;
  };
  let ask = [...(o.ask || [])];
  /** Filament's settings as the server keeps them: each save moves the version on, and every version is kept. */
  const settings = (() => {
    let cfg = /** @type {any} */ (defaultConfig());
    o.config?.(cfg);
    let version = 1;
    const kept = new Map([[version, structuredClone(cfg)]]);
    return {
      get: () => cfg,
      set: (/** @type {any} */ c) => { cfg = c; },
      save: () => { version++; kept.set(version, structuredClone(cfg)); },
      version: () => version,
      at: (/** @type {number} */ v) => kept.get(v) ?? null,
    };
  })();
  const api = async (/** @type {string} */ path, /** @type {any} */ init = {}) => {
    const method = init.method || "GET";
    calls.push([method, path, init.body]);
    await o.hold?.(method, path);
    const no = o.refuse?.(method, path, init.body);
    if (no) throw Object.assign(new Error(no.error), { status: no.status, body: no });
    try {
      if (method === "GET" && path === "/agents") {
        if (failRead) throw Object.assign(new Error("Filament is not answering"), { status: 0 });
        return { shipped: cardStore.list().filter((c) => c.shipped), saved: saved(), held: cardStore.held(), ask: [...ask], always: [...OWN_WORKERS], usedBy: usedBy(), ...modelsNow(), may: [...CARD_MAY], views: [...CARD_VIEWS], changes: [...CARD_CHANGES], tools: [...CARD_TOOLS], skillLoads: [...CARD_SKILL_LOADS], library: library.map((s) => ({ ...s })), limits: CARD_LIMITS };
      }
      const checked = /^\/subagents\/model-problem\?model=(.+)$/.exec(path)?.[1];
      if (method === "GET" && checked) return { model: decodeURIComponent(checked), problem: o.problems?.[decodeURIComponent(checked)] ?? null, workerProblem: o.workerProblems?.[decodeURIComponent(checked)] };
      if (method === "PUT" && path === "/subagents/ask") {
        ask = [...init.body.tags];
        return { ok: true, ask: [...ask] };
      }
      if (method === "GET" && path === "/schema") return schemaAsJson();
      if (method === "GET" && path === "/state") return { configVersion: settings.version(), config: structuredClone(settings.get()) };
      if (method === "PATCH" && path === "/config/fields") return { ok: true, ...changeFields(settings, init.body), version: settings.version() };
      if (method === "GET" && path === "/models?all=1") return { models: o.catalogue ?? [{ id: "glm-5.3" }, { id: "grok-4.6" }], families: o.families ?? [] };
      if (method === "POST" && path === "/agents") return { ok: true, agent: cardStore.create(init.body), saved: saved(), held: cardStore.held(), ...modelsNow() };
      const tag = /^\/agents\/([^/]+)$/.exec(path)?.[1];
      if (tag && method === "PUT") {
        const agent = cardStore.update(decodeURIComponent(tag), init.body);
        return { ok: true, agent, ...(agent.shipped ? { shipped: cardStore.list().filter((c) => c.shipped) } : {}), saved: saved(), ...modelsNow() };
      }
      if (tag && method === "DELETE") {
        const gone = cardStore.remove(decodeURIComponent(tag));
        if (!("kept" in gone)) ask = ask.filter((t) => t !== gone.tag);
        return { ok: true, removed: gone.tag, shipped: cardStore.list().filter((c) => c.shipped), saved: saved(), held: cardStore.held(), ask: [...ask], ...modelsNow() };
      }
    } catch (/** @type {any} */ e) {
      throw Object.assign(new Error(e.message), { status: e.status, body: { error: e.message } });
    }
    throw Object.assign(new Error(`no route ${method} ${path}`), { status: 404, body: {} });
  };
  const pickers = modelSelects();
  const confirm = async (/** @type {any} */ d) => {
    sheets.push(d);
    return o.confirm ?? true;
  };
  /**
   * The editors' sheet (editor-sheet.js) as lib/ui.js's dialog opens it: its tile, title and line over its body, its
   * guard asked on a close that is not forced — Esc, × —, gone from the list once closed.
   * @type {{ o: any, el: any, closed: boolean, close: (force?: boolean) => void }[]}
   */
  const dialogs = [];
  const dialog = (/** @type {any} */ d) => {
    const el = fakeH("div", { class: "zc-dialog", role: "dialog", "aria-label": d.title },
      d.glyph || null, fakeH("h2", { class: "zc-dialog-title" }, d.title), d.description ? fakeH("p", { class: "zc-dialog-desc" }, d.description) : null, d.body);
    /** @type {{ o: any, el: any, closed: boolean, close: (force?: boolean) => void }} */
    const self = {
      o: d,
      el,
      closed: false,
      close: (force = false) => {
        if (self.closed || (!force && d.guard && !d.guard())) return;
        self.closed = true;
        dialogs.splice(dialogs.indexOf(self), 1);
        d.onClose?.();
      },
    };
    dialogs.push(self);
    return self;
  };
  const body = /** @type {any} */ (fakeH("div", {}));
  /** The menus an effort chip opened, newest last: each its items. @type {any[][]} */
  const menus = [];
  const menu = (/** @type {any[]} */ items) => void menus.push(items);
  const page = renderLibraryAgents(body, { onToast: (msg, kind) => toasts.push([msg, kind]), onChanged: () => { changed++; }, start: o.start, acts: o.acts || null }, { h: /** @type {any} */ (fakeH), api, modelSelect: /** @type {any} */ (pickers.make), confirm, dialog: /** @type {any} */ (dialog), menu: /** @type {any} */ (menu) });
  await settle();
  return {
    body, calls, toasts, sheets, pickers, store: cardStore, page, dialogs, menus,
    /** Filament's settings as saved now. */
    config: () => settings.get(),
    /** The editor's sheet open, whole — its title, its parts, its foot — or undefined. */
    editor: () => dialogs.at(-1)?.el,
    /** The open editor's title. */
    title: () => textOf(one(dialogs.at(-1)?.el, "zc-dialog-title")),
    /** The open editor's sheet closed the way Esc and × close it: asked first where something changed. */
    dismiss: () => dialogs.at(-1)?.close(),
    changed: () => changed,
    /** What the page changed: every call but a read. */
    writes: () => calls.filter(([m]) => m !== "GET"),
    heal: () => { failRead = false; },
    /** The model picker standing under a node — the open editor's, say. @param {any} n */
    chipIn: (n) => pickers.made.findLast((c) => all(n, (x) => x === c.el).length > 0),
    /** A part of the page by its name: Orchestrators, Agents (the worker agents), Every sub-agent. @param {string} name */
    part: (name) => all(body, (x) => x.tag === "section" && x.attrs?.["aria-label"] === name)[0],
  };
}

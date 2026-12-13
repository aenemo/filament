// @ts-check
// A connector's Details (Product's redesign of 12-10, mocks 12 and 13): one sheet that says what the row has no room for,
// opened from the row's name, ⋯ › Details… and the Details button of a row that fails. It opens on the problem — the
// test's words and what the program printed, with Test again and Edit its settings… —, then the sign-in and each
// account kept at the address (signed in or out, the places that use it, Sign out… or Sign in and Forget…), where it is
// on (lib/where.js, the Where popover's list), the settings one place picks for itself (Settings for ▾: the account,
// how its tools reach Filament's own agent, the note its agents are told), its tools, and how it runs. The row's ⋯
// keeps the everyday few; what moved here is said once, beside what it acts on.
// The list (lib/mcp-list.js) hands it the row as it stands after each draw and its own acts — test, edit, sign in, the
// sign-in's waits —, which it also uses on the row; what a place picks for itself is written here, at that place. The
// helpers of lib/mcp-list.js are used at call time only (the two import each other). Built with an injected `h`, `api`,
// sheet and menu, so it runs on the fake DOM.
import { h } from "../../lib/dom.js";
import { api } from "./api.js";
import { ICONS } from "./icons.js";
import { menu, pageViewOnly, sheet } from "./ui.js";
import { whereList } from "./where.js";
import { connectorTile } from "./connector-pick.js";
import { segStep } from "../widgets/kit.js";
import { LOAD_FOR, LOAD_WORDS, MAIN_ACCOUNT, NOTE_MAX, OLD_SSE, agoWords, joinArgs, layerWords, loadOf, namesAccount, needsWords, reachLine, selectedHere, signInOf, statusOf } from "./mcp-list.js";

/** How many tools the Tools part names before it counts the rest. */
export const TOOLS_SHOWN = 24;

/** What Settings for says of a note at a place that takes none (your defaults, a chat). */
export const NOTE_WHERE = "Pick a Space or a project: its agents are told what of it they use, like which database.";

/** A place's key as Settings for and the where routes name it. @param {string} scope */
const layerOfScope = (scope) => (scope === "all" ? "global" : scope.startsWith("project:") ? "project" : "session");

/** The host a server's address names, as its sign-in says it. @param {string} url */
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * What stops a connector working, for the top of its Details, or null: its test's words and what the program printed
 * before it ended; the chat's agent that could not reach it; a plugin's value it waits for.
 * @param {any} row @param {number} [now]
 * @returns {{ kind: "test" | "reach" | "waits", words: string, output?: string } | null}
 */
export function problemOf(row, now = Date.now()) {
  if (row.plugin && row.waits?.length) return { kind: "waits", words: `${needsWords(row.waits)} before it works.` };
  if (row.selected && row.readiness?.blocked) return { kind: "reach", words: row.readiness.words };
  const t = row.test;
  const r = row.reach;
  if (r?.problem && (!t || r.at > t.at)) return { kind: "reach", words: String(/** @type {any} */ (reachLine(row, now))?.text || r.problem) };
  if (t && !t.ok && !t.signIn) return { kind: "test", words: String(t.words || "Its test failed"), ...(t.output ? { output: String(t.output) } : {}) };
  return null;
}

/**
 * The Tools part's line: how many, how many only read, and when they were listed; or why none are listed.
 * @param {any} test  the row's last test @param {number} now
 */
export function toolsLine(test, now) {
  if (!test) return "Not listed since Filament started: Test lists them.";
  if (!test.ok) return test.signIn ? "Not listed until you sign in." : "Not listed: its last test failed.";
  const tools = test.tools || [];
  const reading = tools.filter((/** @type {any} */ t) => t.readOnly).length;
  return `${tools.length} tool${tools.length === 1 ? "" : "s"}${tools.length ? `, ${reading} only read` : ""} · tested ${agoWords(test.at, now)}`;
}

/**
 * How it runs, row by row (label, words, whether the words are code): what it starts or the address it reaches, the
 * folder, the keys it carries by name alone, its time limits, the old way of reaching it, the plugin it comes with,
 * whose list keeps it, and what it stands over.
 * @param {any} row
 * @returns {[string, string, boolean][]}
 */
export function runsRows(row) {
  const s = row.spec || {};
  /** @type {[string, string, boolean][]} */
  const out = [];
  if (s.url) out.push(["Address", String(s.url), true]);
  else if (s.command) {
    out.push(["Program", [s.command, joinArgs(s.args)].filter(Boolean).join(" "), true]);
    out.push(["Folder", s.cwd ? String(s.cwd) : "the chat's folder", !!s.cwd]);
  }
  const keys = Object.keys((s.url ? s.headers : s.env) || {});
  if (keys.length) out.push([s.url ? "Headers" : "Keys and settings", keys.map((k) => `${k} ••••••••`).join(", "), true]);
  const start = Number(s.startupTimeoutSec) > 0 ? `${s.startupTimeoutSec} s to start` : "15 s to start";
  const call = Number(s.toolTimeoutSec) > 0 ? `${s.toolTimeoutSec} s a call` : "no limit for a call";
  if (s.url || s.command) out.push(["Time limits", `${start}, ${call}`, false]);
  if (row.sse) out.push(["Reached", OLD_SSE, false]);
  if (row.plugin) out.push(["Comes with", `the ${row.pluginTitle || row.plugin} plugin`, false]);
  else if (row.from) out.push(["Kept in", `the list for ${layerWords(row.from, row)}`, false]);
  if (row.replaces && row.replaces !== "plugin") out.push(["Replaces", `the connector of this name from ${layerWords(row.replaces, row)}`, false]);
  if (row.hides) out.push(["Keeps out", `${row.hides.title || row.hides.plugin}'s connector of this name`, false]);
  return out;
}

/**
 * Each account kept at the server's address, for the Sign-in part: its state, and the places that sign in as it
 * (`/mcp-servers/where?name=`'s `account` at each), the one the place shown uses marked. An account a place picks with
 * no sign-in kept is listed too, as not signed in. A plugin's connector is read at each place as its list reads it,
 * the account each picks with it. Where the read names no place for the one shown uses — a chat's own list — that
 * place is named.
 * @param {any} row @param {any} where  the where read, or null
 * @param {string} place  the place the list shows, in words
 * @returns {{ name: string, state: "in" | "ended" | "none", used: string[], here: boolean }[]}
 */
export function accountsOf(row, where, place) {
  const s = row.signIn || {};
  // The account this place signs in as: the sign-in's own names another while that one's page waits.
  const mine = String(row.account || s.account || MAIN_ACCOUNT);
  const names = [...new Set([...(s.accounts || []), mine])];
  const labelOf = (/** @type {any} */ p) => (p.kind === "all" ? "All chats" : String(p.label));
  return names.map((name) => {
    const used = (where?.places || []).filter((/** @type {any} */ p) => where.at?.[p.place]?.on && where.at[p.place].account === name).map(labelOf);
    if (name === mine && !used.length) used.push(place);
    const state = /** @type {"in" | "ended" | "none"} */ (s.states?.[name] || "none");
    return { name, state, used, here: name === mine };
  });
}

/**
 * The sheet, open.
 * @param {{ name: string, scope: string, place: string, row: () => any, item: import("./where.js").WhereItem | null, now?: () => number,
 *   watch: (fn: (rows: any[]) => void) => () => void, onChange: () => void, onToast?: (msg: string, kind?: string) => void,
 *   acts: { test: (row: any) => Promise<void> | void, disable?: (row: any) => Promise<void> | void, edit?: (row: any) => void, remove?: (row: any) => void, removePlugin?: (row: any) => void,
 *     openPlugin?: (id: string) => void, finish?: (row: any) => void, signIn: (row: any, account?: string, pick?: boolean) => Promise<void> | void,
 *     signOut: (row: any, account: string, forget: boolean) => Promise<void> | void, another: (row: any) => void, cancel: (row: any) => void, again: (row: any) => void } }} o
 *   `name`: the connector's; `scope`: the place the list shows, `place` its name ("All chats", "Lumen", "this chat");
 *   `row`: the row as the list holds it now, null once it is gone; `item`: its Where (lib/where.js), the row's Where
 *   button's; `watch`: each draw of the list's rows; `onChange`: the list read again after a write here
 * @param {{ h?: typeof h, api?: (path: string, o?: any) => Promise<any>, sheet?: typeof sheet, menu?: typeof menu }} [io]
 * @returns {{ close: () => void, el: any }}
 */
export function openConnectorDetails(o, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const openMenu = io.menu || menu;
  const toast = o.onToast || (() => {});
  const now = o.now || Date.now;
  const enc = encodeURIComponent;
  /** A small button; `x.writes`: it changes what Filament keeps or starts the server, so a view-only device's page offers it not. */
  const btn = (/** @type {string} */ label, /** @type {string} */ variant, /** @type {() => void} */ onClick, /** @type {Record<string, any>} */ x = {}) =>
    m("button", { class: `zc-btn zc-btn-v-${variant} zc-btn-s-sm${x.cls ? ` ${x.cls}` : ""}`, type: "button", onclick: onClick, ...(x.key ? { "data-key": x.key } : {}), ...(x.writes ? { "data-writes": "" } : {}), ...(x.title ? { title: x.title } : {}) },
      x.html ? m("span", { class: "zc-btn-ic", html: x.html }) : null, m("span", { class: "zc-btn-label" }, label));
  const part = (/** @type {string} */ key, /** @type {string} */ title, /** @type {any} */ sub, /** @type {any[]} */ kids) =>
    m("section", { class: "mcpd-part", "data-key": key }, m("div", { class: "mcpd-part-h" }, m("b", {}, title), sub ? m("span", { class: "mcpd-sub" }, sub) : null), ...kids);

  let row = o.row();
  /** The where read: every place, and the account each signs in as. @type {any} */
  let where = null;

  const head = m("div", { class: "mcpd-head" });
  const problem = m("div", { class: "mcpd-slot" });
  const signPart = m("div", { class: "mcpd-slot" });
  const tools = m("div", { class: "mcpd-slot" });
  const reach = m("div", { class: "mcpd-slot" });
  const runs = m("div", { class: "mcpd-slot" });
  const foot = m("div", { class: "mcpd-foot" });

  // Where it's on: the Where popover's list, read once open and again after each of its writes. A connector's read is
  // the where read the accounts and Settings for's places come from, kept as it is read; a plugin's connector follows
  // its plugin, so the list is its plugin's and the where read is made apart.
  const own = o.item?.kind === "connector";
  const item = o.item && own ? { ...o.item, read: async () => { const w = await /** @type {any} */ (o.item).read(); where = w; draw(); return w; } } : o.item;
  const whereEl = item
    ? whereList(item, { head: m("div", { class: "mcpd-part-h" }, m("b", {}, "Where it's on")), cls: "lib-where-pop mcpd-where", shown: o.scope, fold: true, onChange: o.onChange, onToast: toast }, { h: m })
    : null;

  // ---- Settings for ▾: what one place picks for itself -----------------------------------------------------------
  /** The place Settings for shows: the list's, until another is picked. */
  let at = o.scope;
  /** The row as that place's list has it, where it is not the list's own. @type {any} */
  let atRow = null;
  /** That place's list is being read. */
  let reading = false;
  /** What the settings were last drawn from, so a draw of the list's that changed none of it leaves a note being typed. */
  let drawnFrom = "";
  const settings = m("div", { class: "mcpd-slot" });

  /** The place Settings for shows, in words. */
  const atName = () => {
    if (at === o.scope) return o.place;
    const p = (where?.places || []).find((/** @type {any} */ x) => x.place === at);
    return !p ? at : p.kind === "all" ? "All chats" : String(p.label);
  };
  /** The place Settings for shows, inside a sentence, as the list's own toasts say it. */
  const atSaid = () => (at === "all" ? "all chats" : atName());
  /** That place's row: the list's own where it shows that place. */
  const rowAt = () => (at === o.scope ? row : atRow);

  async function readAt() {
    if (at === o.scope) return;
    const asked = at;
    try {
      const got = await call(`/mcp-servers?scope=${enc(asked)}`);
      // Another place picked meanwhile: its own read draws it.
      if (asked !== at) return;
      atRow = (got.servers || []).find((/** @type {any} */ s) => s.name === o.name) || null;
    } catch (e) {
      if (asked !== at) return;
      atRow = null;
      toast(String(/** @type {any} */ (e)?.message || e), "err");
    }
    reading = false;
    drawSettings(true);
  }

  /**
   * One of the place's picks written at that place, then the list and this part read again.
   * @param {Record<string, any>} body @param {string} said
   */
  async function writeAt(body, said) {
    // The place it is written at, whatever is picked by the time it answers (the review of 12-10: the answer was kept
    // as the row of the place picked meanwhile).
    const asked = at;
    try {
      const got = await call(`/mcp-servers/${enc(asked)}/${enc(o.name)}`, { method: "PUT", body });
      const fresh = (got.servers || []).find((/** @type {any} */ s) => s.name === o.name) || null;
      if (asked === o.scope) {
        if (fresh) row = fresh;
      } else if (asked === at) atRow = fresh;
      toast(said);
      o.onChange();
      void readWhere();
    } catch (e) {
      toast(String(/** @type {any} */ (e)?.message || e), "err");
    }
    draw();
    drawSettings(true);
  }

  /** Settings for's place picker: the list's place, then every place the where read names. @param {any} anchor */
  function pickPlace(anchor) {
    const places = where?.places || [];
    const item = (/** @type {string} */ place, /** @type {string} */ label, /** @type {string} */ note) => ({ type: "radio", label, note, checked: at === place, onClick: () => {
      at = place;
      atRow = null;
      reading = place !== o.scope;
      drawSettings(true);
      void readAt();
    } });
    const spaces = places.filter((/** @type {any} */ p) => p.kind === "space");
    const projects = places.filter((/** @type {any} */ p) => p.kind === "project" && !p.archived);
    const nameOf = (/** @type {string} */ k) => String(places.find((/** @type {any} */ p) => p.place === k)?.label || "");
    openMenu([
      ...(layerOfScope(o.scope) === "session" ? [item(o.scope, "This chat", "its own"), { type: "separator" }] : []),
      item("all", "All chats", "every chat"),
      ...(spaces.length ? [{ type: "separator" }, { type: "label", label: "Spaces" }, ...spaces.map((/** @type {any} */ p) => item(p.place, String(p.label), `${p.shows ?? 0} project${p.shows === 1 ? "" : "s"}`))] : []),
      ...(projects.length ? [{ type: "separator" }, { type: "label", label: "Projects" }, ...projects.map((/** @type {any} */ p) => item(p.place, String(p.label), p.space ? `in ${nameOf(p.space)}` : ""))] : []),
    ], { anchor, align: "start" });
  }

  /**
   * Settings for's controls as drawn last, by their keys: drawn anew — a pick written, another place read —, the one
   * the focus was on has it again, else the one it falls to (the review of 12-10: each draw dropped it on the page).
   * @type {Map<string, any>}
   */
  let keyed = new Map();
  /** Where the focus goes from a control drawn no more: a Reset gone with its pick, the account's pick gone with the place's accounts. */
  const FOCUS_FALLS = /** @type {Record<string, string>} */ ({ "account-reset": "account", "load-reset": "load" });
  /** The focus on the control of `key` as drawn now, or on the one it falls to; Settings for's place at the last. @param {string} key */
  const refocus = (key) => {
    for (let k = key; k; k = k === "place" ? "" : FOCUS_FALLS[k] || "place") {
      const el = keyed.get(k);
      if (el) return void el.focus?.();
    }
  };

  /** @param {boolean} [force]  drawn again even where nothing it shows changed */
  function drawSettings(force = false) {
    const r = rowAt();
    const from = JSON.stringify([at, r?.account, r?.pickedHere, r?.load, r?.loadHere, r?.note, r?.noteAt, r?.own, r?.signIn?.accounts]);
    if (!force && from === drawnFrom) return;
    drawnFrom = from;
    const active = /** @type {any} */ (globalThis).document?.activeElement;
    const had = active ? [...keyed].find(([, el]) => el === active)?.[0] || "" : "";
    keyed = new Map();
    const keep = (/** @type {string} */ key, /** @type {any} */ el) => (keyed.set(key, el), el);
    const name = atName();
    const lens = keep("place", m("button", { class: "lib-lens-btn", type: "button", "aria-haspopup": "menu", title: "Each place can pick its own", onclick: () => pickPlace(lens) },
      m("span", { class: "lib-lens-ic", "aria-hidden": "true", html: ICONS.mapPin }), name, m("span", { class: "lib-lens-chev", "aria-hidden": "true", html: ICONS.chevronDown })));
    const headEl = m("div", { class: "mcpd-part-h" }, m("b", {}, "Settings for"), lens, m("span", { class: "mcpd-sub" }, "each place can pick its own"));
    if (!r) {
      settings.replaceChildren(m("section", { class: "mcpd-part", "data-key": "settings" }, headEl,
        m("p", { class: "mcpd-quiet" }, reading ? "Reading…" : `${o.name} is not in the list for ${atSaid()}: there is nothing to pick for it there.`)));
      if (had) refocus(had);
      return;
    }
    const said = atSaid();
    const picked = (/** @type {boolean} */ on) => (on && !r.own ? m("span", { class: "mcps-chip is-here" }, `picked for ${name}`) : null);
    /** @type {any[]} */
    const rows = [];
    // The account, where the address keeps more than one or the place signs in as another than main.
    const sign = signInOf(r);
    // The one this place signs in as: the sign-in's own names another while that one's page waits.
    const uses = String(r.account || r.signIn?.account || MAIN_ACCOUNT);
    const accounts = [...new Set([...(r.signIn?.accounts || []), uses])];
    if (sign.can && (accounts.length > 1 || r.pickedHere)) {
      // A menu, as Settings for's place: a pick is written once it is made (the review of 12-10: a select wrote each
      // account its arrow keys passed, as Windows changes a closed one). On a view-only device's page it says the
      // account and opens nothing: each pick writes.
      const pick = keep("account", m("button", { class: "lib-lens-btn mcpd-account", type: "button", "aria-haspopup": "menu", "aria-label": `The account ${name} signs in as: ${uses}`, onclick: () => pageViewOnly() ? undefined : openMenu(accounts.map((a) => ({ type: "radio", label: a, checked: a === uses, writes: true, onClick: () => {
        if (a !== uses) void writeAt({ account: a }, `${o.name} signs in as ${a} for ${said}; from the next message`);
      } })), { anchor: pick, align: "start" }) }, uses, m("span", { class: "lib-lens-chev", "aria-hidden": "true", html: ICONS.chevronDown })));
      rows.push(m("dt", {}, "Account"), m("dd", {}, pick, picked(!!r.pickedHere),
        r.pickedHere && !r.own ? keep("account-reset", btn("Reset", "ghost", () => void writeAt({ account: null }, `${o.name}'s account for ${said} is back to the one it inherits; from the next message`), { title: `Back to the account ${name} inherits`, key: "account-reset", writes: true })) : null));
    }
    // How its tools reach Filament's own agent: a radio group, the one picked its Tab stop, the arrows picking the next.
    // On a view-only device's page it says which, and a pick writes nothing.
    const load = loadOf(r);
    const LOADS = /** @type {const} */ (["on-demand", "core"]);
    const setLoad = (/** @type {typeof LOADS[number]} */ l) => {
      if (l !== load && !pageViewOnly()) void writeAt({ load: l }, `${o.name}: ${LOAD_WORDS[l].name.toLowerCase()} for ${said}; from the next message`);
    };
    const seg = m("div", { class: "mcpd-seg", role: "radiogroup", "aria-label": "Tools for Filament's agent", onkeydown: (/** @type {KeyboardEvent} */ e) => {
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = /** @type {typeof LOADS[number]} */ (segStep(LOADS.map((id) => ({ id })), load, step));
      keyed.get(`load-${next}`)?.focus?.();
      setLoad(next);
    } },
      ...LOADS.map((l) => keep(`load-${l}`, m("button", { type: "button", role: "radio", class: load === l ? "on" : "", "aria-checked": load === l ? "true" : "false", tabindex: load === l ? "0" : "-1", "data-key": `load-${l}`, onclick: () => setLoad(l) }, LOAD_WORDS[l].name))));
    keyed.set("load", keyed.get(`load-${load}`));
    rows.push(m("dt", {}, "Tools for Filament's agent"), m("dd", {}, m("div", { class: "mcpd-inline" }, seg, picked(!!r.loadHere),
      r.loadHere && !r.own ? keep("load-reset", btn("Reset", "ghost", () => void writeAt({ load: null }, `${o.name}'s tools load for ${said} as it inherits; from the next message`), { title: `Back to what ${name} inherits`, key: "load-reset", writes: true })) : null),
      m("p", { class: "mcpd-hint" }, LOAD_FOR)));
    // What of it the place uses, said to its agents: a project's or a Space's.
    if (layerOfScope(at) === "project") {
      const mine = r.noteAt === "project" ? String(r.note || "") : "";
      const field = keep("note", m("textarea", { class: "zc-input mcps-input mcps-note", rows: "2", maxlength: String(NOTE_MAX), spellcheck: "true", placeholder: "Channels, a team, a project, like #proj-api, #proj-api-alerts", "aria-label": `What ${name} uses of ${o.name}` }));
      field.value = mine;
      const save = keep("note-save", btn("Save", "outline", () => {
        const note = String(field.value || "").replace(/\s+/g, " ").trim();
        void writeAt({ note }, note ? `${name}'s chats are told what it uses of ${o.name}; from the next message` : `${name} says nothing of its own about ${o.name} now; from the next message`);
      }, { key: "note-save", writes: true }));
      const beneath = r.note && r.noteAt !== "project" ? m("p", { class: "mcpd-hint" }, `From ${layerWords(String(r.noteAt), r)}: “${r.note}”. Saved here, ${name}'s words go over it.`) : null;
      rows.push(m("dt", {}, "Note for agents"), m("dd", {}, field, beneath,
        m("div", { class: "mcpd-inline" }, m("p", { class: "mcpd-hint" }, `Every chat in ${name} is told this beside ${o.name}'s tools. It guides the agent; it is no wall: ${o.name} still lets it reach what its account can. ${NOTE_MAX} characters at most.`), save)));
    } else rows.push(m("dt", {}, "Note for agents"), m("dd", {}, m("p", { class: "mcpd-quiet" }, NOTE_WHERE)));
    settings.replaceChildren(m("section", { class: "mcpd-part", "data-key": "settings" }, headEl, m("dl", { class: "mcpd-kv" }, ...rows)));
    if (had) refocus(had);
  }

  // ---- the parts drawn from the row ------------------------------------------------------------------------------

  /** The where read again: through the Where list for a connector of yours, apart for a plugin's. */
  async function readWhere() {
    if (own) return void (await whereEl?.read());
    try {
      where = await call(`/mcp-servers/where?name=${enc(o.name)}`);
    } catch {
      where = null;
    }
    draw();
  }

  function draw() {
    const st = statusOf(row, layerOfScope(o.scope), now(), o.place);
    const editable = !!row.spec && !row.plugin;
    // Off with its plugin, nothing of it reaches the place to test.
    const ready = !!row.spec && !row.waits?.length && !row.pluginOff && !row.needsSetup;
    head.replaceChildren(
      m("span", { class: "mcps-letter is-lg", "aria-hidden": "true" }, connectorTile(row)),
      m("div", { class: "mcpd-title" }, m("h3", {}, o.name), m("div", { class: `mcps-st is-${st.cls}`, ...(st.title ? { title: st.title } : {}) }, m("b", {}, st.lead), st.rest ? ` ${st.rest}` : null)));

    const p = problemOf(row, now());
    problem.replaceChildren(...(p
      ? [m("div", { class: `mcpd-problem is-${p.kind === "waits" ? "warn" : "bad"}`, "data-key": "problem", role: "alert" },
        m("p", {}, m("b", {}, p.words), p.output ? " What it printed:" : null),
        p.output ? m("pre", { class: "mcpd-out" }, p.output) : null,
        m("div", { class: "mcpd-inline" },
          selectedHere(row) && o.acts.disable ? btn(`Disable for ${o.place}`, "outline", () => void o.acts.disable?.(row), { writes: true }) : null,
          p.kind === "waits" && o.acts.finish ? btn("Finish setup…", "default", () => o.acts.finish?.(row), { writes: true }) : null,
          p.kind !== "waits" && editable && o.acts.edit ? btn("Edit its settings…", "outline", () => o.acts.edit?.(row), { writes: true }) : null,
          p.kind !== "waits" && ready ? btn("Test again", "outline", () => void o.acts.test(row), { html: ICONS.zap, writes: true }) : null))]
      : []));

    // The sign-in: each account kept at the address, its state and who uses it.
    const sign = signInOf(row);
    const s = row.signIn;
    if (!sign.can) signPart.replaceChildren();
    // Nothing kept at its address, and it has not asked: many work with no sign-in; one may be offered all the same.
    else if (!s)
      signPart.replaceChildren(part("sign", "Sign-in", `on ${hostOf(String(row.spec?.url || ""))}`, [
        m("div", { class: "mcpd-inline" }, m("span", { class: "mcpd-quiet" }, "It has not asked for one."), btn("Sign in", "outline", () => void o.acts.signIn(row, "", true), { html: ICONS.logIn, writes: true })),
      ]));
    else {
      const waiting = s.state === "waiting";
      // The account whose page waits: no act of its own until it ends.
      const waitingAs = waiting ? String(s.account || MAIN_ACCOUNT) : "";
      const accounts = accountsOf(row, where, o.place).map((a) => {
        const chip = a.state === "in" ? m("span", { class: "mcps-chip is-ok" }, "Signed in") : a.state === "ended" ? m("span", { class: "mcps-chip is-warn" }, "Signed out") : m("span", { class: "mcps-chip" }, "Not signed in");
        const used = a.used.length ? `used by ${a.used.join(", ")}` : "used by no place";
        const why = a.here && a.state === "ended" && s.why ? ` · ${s.host} ended the sign-in: ${s.why}` : "";
        const acts = a.name === waitingAs
          ? []
          : a.state === "in"
            ? [btn("Sign out…", "ghost", () => void o.acts.signOut(row, a.name, false), { writes: true })]
            : [
              btn("Sign in", a.here ? "default" : "outline", () => void o.acts.signIn(row, a.here ? "" : a.name, a.here), { html: ICONS.logIn, writes: true }),
              ...(a.state === "ended" ? [btn("Forget…", "ghost", () => void o.acts.signOut(row, a.name, true), { writes: true })] : []),
            ];
        return m("div", { class: "mcpd-acct", "data-key": `acct:${a.name}` },
          m("span", { class: "mcps-letter is-sm", "aria-hidden": "true", html: ICONS.user }),
          m("div", { class: "mcps-text" }, m("div", { class: "mcps-label" }, m("span", { class: "mcps-name" }, a.name), chip), m("div", { class: "mcps-meta" }, `${used}${why}`)),
          m("span", { class: "mcps-ctl" }, ...acts));
      });
      const wait = waiting
        ? m("div", { class: "mcpd-inline mcpd-wait" }, m("span", { class: "mcpd-quiet" }, `Waiting for you on ${s.host}'s page${namesAccount(row) ? ` as ${waitingAs}` : ""}…`),
          btn("Open the page again", "ghost", () => o.acts.again(row)), btn("Cancel", "ghost", () => o.acts.cancel(row), { writes: true }))
        : null;
      signPart.replaceChildren(part("sign", "Sign-in", `on ${s.host}`, [
        wait,
        m("div", { class: "mcpd-list" }, ...accounts),
        waiting ? null : m("button", { class: "mcps-link mcpd-another", type: "button", "data-writes": "", onclick: () => o.acts.another(row) }, "Sign in with another account…"),
      ]));
    }

    // Its tools, as its last test listed them: those that only read marked.
    const t = row.test;
    const list = t?.ok ? t.tools || [] : [];
    tools.replaceChildren(...(row.spec
      ? [part("tools", "Tools", toolsLine(t, now()), [
        list.length
          ? m("div", { class: "mcpd-tools" }, ...list.slice(0, TOOLS_SHOWN).map((/** @type {any} */ x) => m("span", { class: `mcpd-tool${x.readOnly ? " is-ro" : ""}`, title: x.readOnly ? "Only reads" : "Can change things" }, x.name)),
            list.length > TOOLS_SHOWN ? m("span", { class: "mcpd-quiet" }, `and ${list.length - TOOLS_SHOWN} more`) : null)
          : !t && ready ? btn("List them", "outline", () => void o.acts.test(row), { html: ICONS.zap, writes: true }) : null,
      ])]
      : []));

    // How the chat's agent was last given it, in a chat's own list.
    const reached = reachLine(row, now());
    reach.replaceChildren(...(reached ? [part("reach", "In this chat", null, [m("p", { class: `mcpd-line${reached.bad ? " is-bad" : ""}`, ...(reached.title ? { title: reached.title } : {}) }, reached.text)])] : []));

    runs.replaceChildren(part("runs", "How it runs", null, [
      // Its plugin's name and the way to its sheet on one line: a value's parts otherwise stand one under another.
      m("dl", { class: "mcpd-kv" }, ...runsRows(row).flatMap(([k, v, mono]) => [m("dt", {}, k), m("dd", { class: mono ? "mcps-mono" : "" },
        k === "Comes with" && o.acts.openPlugin ? m("span", {}, v, " · ", m("button", { class: "mcps-link", type: "button", onclick: () => o.acts.openPlugin?.(String(row.plugin)) }, "Plugin details…")) : v)])),
    ]));

    // As the row's ⋯ says it: one of yours this place holds, or a plugin that brings this connector alone, uninstalled.
    foot.replaceChildren(
      ...(row.own && o.acts.remove ? [btn("Remove…", "ghost", () => o.acts.remove?.(row), { html: ICONS.trash2, cls: "is-danger", writes: true })] : []),
      ...(row.plugin && row.pluginOnly && o.acts.removePlugin ? [btn("Remove…", "ghost", () => o.acts.removePlugin?.(row), { html: ICONS.trash2, cls: "is-danger", writes: true })] : []),
      ...(editable && o.acts.edit ? [btn(row.own ? "Edit…" : `Edit for ${o.place}…`, "ghost", () => o.acts.edit?.(row), { html: ICONS.pencil, writes: true })] : []),
      m("span", { class: "lib-gap" }),
      ...(ready ? [btn(t ? "Test again" : "Test", "outline", () => void o.acts.test(row), { html: ICONS.zap, writes: true })] : []),
      btn("Close", "outline", () => panel.close()));
    drawSettings();
  }

  const body = m("div", { class: "mcpd-body" }, problem, signPart, whereEl ? m("section", { class: "mcpd-part", "data-key": "where" }, whereEl.el) : null, settings, tools, reach, runs);
  // Each draw of the list's rows: this row as it stands now; gone, the sheet closes.
  const stop = o.watch((rows) => {
    const next = rows.find((r) => r.name === o.name && r.plugin === row.plugin && !r.orphan) || null;
    if (!next) return void panel.close();
    row = next;
    draw();
  });
  // Over the sheet the list stands in, where it stands in one (a Space's Connectors, a chat's settings): that sheet and its
  // list stay, and so does the following of a sign-in started here.
  const panel = (io.sheet || sheet)({ label: `${o.name} details`, class: "mcpd-sheet", head, body, foot, onClose: () => stop(), over: true });
  draw();
  void whereEl?.read();
  if (!own) void readWhere();
  return { close: () => panel.close(), el: body };
}

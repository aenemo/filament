// @ts-check
// The Where button and its popover (the owner's of 12-10, Product's Library redesign 02, 03, 10, 11, 19): a row's
// labelled button says where an item is on, in words ("Always on · off in Lumen"), where a bare switch hid which place a
// picker above had set; pressed, it opens every place, All chats, each Space of yours and each project, each with its
// switch, whether it follows the place beneath ("as Work") or says its own ("Off · set here") with a Reset, and at its
// foot what a chat may say for itself. One module for Library › Skills and Library › Plugins & Connectors: an item's kind
// (a skill, a connector, a plugin) brings its words, its read (the per-entry where routes) and its write. The popover
// reads again after each write and draws in place; a list redrawn under it keeps its button by `data-key`, so it stays
// open. Built with an injected `h`, `api` and popover, so it runs on the fake DOM.
import { h, standing } from "../../lib/dom.js";
import { api } from "./api.js";
import { ICONS } from "./icons.js";
import { popover } from "./ui.js";

/**
 * A place the popover lists, as the where routes answer it (app/plugin-places.js `GridPlace`): All chats, a Space of
 * yours with how many projects it shows, or a project with the Space it is in.
 * @typedef {{ place: string, label: string, kind: "all" | "space" | "project", shows?: number, space?: string, archived?: boolean }} WherePlace
 */
/**
 * Where an item stands at a place: `on` as its chats get it, `set` the place's own word (null: none, it follows the
 * place beneath), `from` that place (`filament` for what Filament turns on itself); a kind adds its own (a connector's
 * `own`, `switchedHere`, `pickedHere`, `loadHere`, `noteHere`, `unread`; a plugin's `hooks`).
 * @typedef {{ on: boolean, set: boolean | null, from: string | null } & Record<string, any>} WhereState
 */
/**
 * Every place's state; a plugin's says how many of its hooks Filament runs (`hooks`).
 * @typedef {{ places: WherePlace[], at: Record<string, WhereState>, chats: { on: number, off: number }, hooks?: number }} Where
 */
/** @typedef {"skill" | "connector" | "plugin"} WhereKind */
/**
 * An item the popover shows: its kind and name, its read and its write (`on: null` takes a place's word back), and
 * what the kind knows beyond the place's word. `floor`: something beneath All chats turns it on (Filament's own skill),
 * so All chats has a Reset too; `held`: why a place's switch cannot be pressed, or null; `resettable`: whether a place's
 * own word can be taken back (a connector a place holds itself has nothing beneath to go back to); `note`: more words on
 * a place's state.
 * @typedef {{ kind: WhereKind, name: string, read: () => Promise<Where>, write: (place: string, on: boolean | null) => Promise<any>,
 *   floor?: boolean, held?: (s: WhereState, p: WherePlace) => string | null, resettable?: (s: WhereState, p: WherePlace) => boolean,
 *   note?: (s: WhereState, p: WherePlace) => string }} WhereItem
 */

/**
 * Each kind's words: on and off, the button's word where nothing turns it on, its exceptions, the popover's head and foot
 * (by the item's name and what its where says: a plugin's hooks, only where it has some).
 */
export const KIND_WORDS = Object.freeze({
  skill: Object.freeze({ on: "Always on", off: "When tagged", nowhere: "When tagged", onIn: "Always on in", but: "off in", head: (/** @type {string} */ n) => `Where $${n} is always on`, foot: (/** @type {string} */ n, /** @type {Where} */ _w) => `Everywhere it's off, it still works when you tag it: $${n}.`, chat: "A chat can also turn it off for itself, in its settings." }),
  connector: Object.freeze({ on: "On", off: "Off", nowhere: "Off", onIn: "On in", but: "not in", head: (/** @type {string} */ n) => `Where ${n} is on`, foot: (/** @type {string} */ _n, /** @type {Where} */ _w) => "", chat: "A chat can also switch it off for itself, in its settings." }),
  plugin: Object.freeze({ on: "On", off: "Off", nowhere: "On nowhere yet", onIn: "On in", but: "not in", head: (/** @type {string} */ n) => `Where ${n} is on`, foot: (/** @type {string} */ _n, /** @type {Where} */ w) => (w.hooks ? "Turned on somewhere, its hooks run there as they do in the place beneath; its page lets them run or stops them." : ""), chat: "A chat can also switch it off for itself, in its settings." }),
});

/** "2 projects", "1 Space", "3 places". @param {{ kind?: string }[]} list */
const placesWord = (list) => {
  const n = list.length;
  const kinds = new Set(list.map((p) => p.kind));
  const word = kinds.size === 1 && kinds.has("project") ? "project" : kinds.size === 1 && kinds.has("space") ? "Space" : "place";
  return `${n} ${word}${n === 1 ? "" : "s"}`;
};

/**
 * A Where button's words and look at the place a page shows (the owner's call 1 of 12-10: the state in words, not a bare
 * switch). Shown for All chats: on or not there, and the places that say otherwise, one by its name, more counted;
 * shown for a place: on or not there, `here` where that place says so itself. `via`: a connector a plugin brings, which
 * follows its plugin ("On with Sentry tools"). `chats`: how many chats turn it on in their own settings, which name it
 * where no place does ("On in 2 chats", not "On nowhere yet").
 * @param {WhereKind} kind
 * @param {{ on: boolean, set?: boolean | null, others?: { label: string, kind?: string, on: boolean }[], filament?: boolean, via?: string, chats?: number }} s
 *   at the place shown; `others`: the Spaces and projects whose own word says on or off (All chats shown)
 * @param {string} [shown]  the place the page shows, "all" by default
 * @returns {{ words: string, cls: "" | "on" | "some", here: boolean }}
 */
export function whereButtonWords(kind, s, shown = "all") {
  const w = KIND_WORDS[kind];
  if (s.via) return { words: `${s.on ? w.on : w.off} with ${s.via}`, cls: s.on ? "on" : "", here: false };
  const here = shown !== "all" && s.set != null;
  if (shown !== "all") return { words: `${s.on ? w.on : w.off} here`, cls: s.on ? "on" : "", here };
  const odd = (s.others || []).filter((o) => o.on !== s.on);
  const name = odd.length === 1 ? odd[0].label : placesWord(odd);
  if (s.on && !odd.length) return { words: s.filament ? `${w.on} · Filament's default` : w.on, cls: "on", here: false };
  if (s.on) return { words: `${w.on} · ${w.but} ${name}`, cls: "some", here: false };
  if (odd.length) return { words: `${w.onIn} ${name}`, cls: "some", here: false };
  if (s.chats) return { words: `${w.onIn} ${s.chats} chat${s.chats === 1 ? "" : "s"}`, cls: "some", here: false };
  return { words: w.nowhere, cls: "", here: false };
}

/**
 * A place's state in the popover's words: All chats says on or off (Filament's default where it alone turns it on);
 * another place its own word ("Off · set here"), or the place it follows ("as Work").
 * @param {WhereState} s @param {WherePlace} p @param {(key: string) => string} nameOf  a place's name by its key
 */
export function placeStateWords(s, p, nameOf) {
  const on = s.on ? "On" : "Off";
  if (p.kind === "all") return s.set == null && s.from === "filament" ? "On · Filament's default" : on;
  if (s.set != null) return `${s.set ? "On" : "Off"} · set here`;
  return `as ${s.from && s.from !== "filament" ? nameOf(s.from) : "All chats"}`;
}

/** A place's name in the popover: All chats with a capital, a Space or a project by its label. @param {WherePlace | undefined} p */
const placeName = (p) => (!p ? "" : p.kind === "all" ? "All chats" : p.label);

/** @param {string} s */
const enc = (s) => encodeURIComponent(s);

/**
 * A skill's item: its where, and its switch at a place (POST /skills/:name/on). `shipped`: one of Filament's own, on
 * beneath All chats unless your defaults say otherwise.
 * @param {string} name @param {{ shipped?: boolean, call?: (path: string, o?: any) => Promise<any> }} [o]
 * @returns {WhereItem}
 */
export function skillItem(name, { shipped = false, call = api } = {}) {
  return {
    kind: "skill",
    name,
    floor: shipped,
    read: () => call(`/skills/${enc(name)}/where`),
    write: (place, on) => call(`/skills/${enc(name)}/on`, { method: "POST", body: { place, on } }),
  };
}

/**
 * A plugin's item: its where, and its switch at a place (POST /plugins/installed/:id/on), its hooks unsaid, so they run
 * there as they do beneath (app/plugin-places.js `turn`).
 * @param {string} id @param {string} title @param {{ call?: (path: string, o?: any) => Promise<any> }} [o]
 * @returns {WhereItem}
 */
export function pluginItem(id, title, { call = api } = {}) {
  return {
    kind: "plugin",
    name: title || id,
    read: () => call(`/plugins/installed/${enc(id)}/where`),
    write: (place, on) => call(`/plugins/installed/${enc(id)}/on`, { method: "POST", body: { place, on } }),
  };
}

/**
 * A connector of yours: its where, and its switch at a place (PUT /mcp-servers/:scope/:name `{ enabled }`; null takes
 * the place's switch back alone, its account, loading and note kept: the owner's call 13). A place where nothing holds
 * it, here or beneath, has no switch to press; one that holds it itself has nothing to go back to.
 * @param {string} name @param {{ call?: (path: string, o?: any) => Promise<any>, plugin?: string }} [o]
 * @returns {WhereItem}
 */
export function connectorItem(name, { call = api, plugin } = {}) {
  return {
    kind: "connector",
    name,
    floor: !!plugin,
    read: () => call(`/mcp-servers/where?name=${enc(name)}`),
    write: (place, on) => call(`/mcp-servers/${enc(place)}/${enc(name)}`, { method: "PUT", body: { enabled: on } }),
    held: (s) => plugin ? (s.plugin === plugin ? null : "This plugin does not supply the connector here") : (!s.own && s.set == null && !s.from && !s.on ? "Nothing here or beneath holds it: add it here to use it" : null),
    resettable: (s) => s.set != null && !s.own && (!plugin || s.plugin === plugin),
    note: (s) =>
      [s.own ? "its own here" : "", s.pickedHere ? "account picked here" : "", s.loadHere ? "tool loading set here" : "", s.noteHere ? "a note here" : "", s.unread ? "its list here is not read" : ""]
        .filter(Boolean)
        .join(" · "),
  };
}

/**
 * The Where button: the item's state in words, and its popover on a press. `data-key` keeps it through a list's draw in
 * place, so its popover stays open over a redraw its own write asked for. The popover hangs off the button that stands on
 * the page (`standing`): drawn in place, the one this draw made gives the one that stood its words and handler, and is
 * never on the page itself.
 * @param {WhereItem} item
 * @param {{ words: string, cls: string, here: boolean }} look  `whereButtonWords`
 * @param {{ shown?: string, onChange?: () => void, onToast?: (msg: string, kind?: string) => void, key?: string }} [o]
 * @param {{ h?: typeof h, popover?: typeof popover }} [io]
 */
export function whereButton(item, look, o = {}, io = {}) {
  const m = io.h || h;
  const btn = m(
    "button",
    {
      class: `lib-where${look.cls ? ` ${look.cls}` : ""}${look.here ? " here" : ""}`,
      type: "button",
      "data-key": o.key || `where:${item.kind}:${item.name}`,
      "aria-haspopup": "dialog",
      title: `Where ${item.kind === "skill" ? `$${item.name}` : item.name} is on: every place, and its switch there`,
      onclick: () => void openWhere(item, { ...o, anchor: standing(btn) }, io),
    },
    m("span", { class: "lib-where-dot", "aria-hidden": "true" }),
    look.words,
    m("span", { class: "lib-where-chev", "aria-hidden": "true", html: ICONS.chevronDown }),
  );
  return btn;
}

/**
 * The places a fold leaves out, in words: "Every Space and project follows All chats." where none says its own word,
 * else "The other 4 Spaces and projects follow what they inherit." @param {WherePlace[]} rest @param {boolean} some
 */
export function foldedWords(rest, some) {
  const kinds = new Set(rest.map((p) => p.kind));
  /** @param {boolean} many */
  const word = (many) => {
    const s = many ? "s" : "";
    return kinds.size > 1 ? `Space${s} and project${s}` : kinds.has("space") ? `Space${s}` : `project${s}`;
  };
  if (!some) return `Every ${word(false)} follows All chats.`;
  return rest.length === 1 ? `The other ${word(false)} follows what it inherits.` : `The other ${rest.length} ${word(true)} follow what they inherit.`;
}

/**
 * Every place an item can be on, each with its state, its switch and its Reset, drawn into `el` when `read` is called
 * and again after each write: the Where popover's body, and a skill page's Where it's always on card. `head`: what heads
 * it; `fold`: All chats and the places that say their own word alone, the others counted, until Show every place;
 * `onDraw`: after each draw (the popover places itself). A write's refusal is said, and it reads again so what it shows
 * is what stands.
 * @param {WhereItem} item
 * @param {{ head: any, cls?: string, fold?: boolean, shown?: string, onChange?: () => void, onToast?: (msg: string, kind?: string) => void, onDraw?: () => void }} o
 * @param {{ h?: typeof h }} [io]
 * @returns {{ el: any, read: () => Promise<void> }}
 */
export function whereList(item, o, io = {}) {
  const m = io.h || h;
  const w = KIND_WORDS[item.kind];
  const shownAs = item.kind === "skill" ? `$${item.name}` : item.name;
  const body = m("div", { class: o.cls || "lib-where-pop" }, o.head, m("div", { class: "lib-where-say" }, "Reading where it is on…"));
  let busy = false;
  /** Every place shown, not only those a fold keeps. */
  let full = !o.fold;
  /** @type {Where | null} */
  let last = null;

  /** @param {Where} where */
  const draw = (where) => {
    last = where;
    /** @type {Map<string, WherePlace>} */
    const byKey = new Map((where.places || []).map((p) => [p.place, p]));
    const nameOf = (/** @type {string} */ k) => placeName(byKey.get(k)) || k;
    /** @param {WherePlace} p */
    const row = (p) => {
      const s = where.at?.[p.place] || { on: false, set: null, from: null };
      const heldWhy = item.held?.(s, p) || null;
      const canReset = s.set != null && (p.kind !== "all" || !!item.floor) && (item.resettable ? item.resettable(s, p) : true);
      // What a Reset goes back to: a project's Space where the Space says so itself, else All chats (Filament's default
      // beneath All chats). The where routes name no place beneath one that says its own word.
      const beneath = p.kind === "all" ? (s.plugin ? "its plugin" : "Filament's default") : p.space && where.at?.[p.space]?.set != null ? nameOf(p.space) : "All chats";
      const more = item.note?.(s, p) || "";
      const sub = [p.kind === "space" ? `${p.shows ?? 0} project${p.shows === 1 ? "" : "s"}` : p.space ? `in ${nameOf(p.space)}` : "", p.archived ? "archived" : ""].filter(Boolean).join(" · ");
      return m(
        "div",
        { class: `lib-place${o.shown && o.shown !== "all" && p.place === o.shown ? " cur" : ""}`, "data-key": p.place },
        m("span", { class: "lib-place-name" }, placeName(p), sub ? m("small", {}, sub) : null),
        canReset
          ? m("button", { class: "lib-place-reset", type: "button", "data-writes": "", title: `Back to what it inherits from ${beneath}`, html: ICONS.rotateCcw, onclick: () => void put(p, null, beneath) }, "Reset")
          : null,
        m("span", { class: `lib-place-state${s.set != null && p.kind !== "all" ? " here" : ""}`, ...(more ? { title: more } : {}) }, placeStateWords(s, p, nameOf), more ? ` · ${more}` : null),
        m("button", {
          class: `set-switch${s.on ? " on" : ""}${s.set == null && p.kind !== "all" ? " inh" : ""}`,
          type: "button",
          role: "switch",
          "data-writes": "",
          "aria-checked": s.on ? "true" : "false",
          "aria-label": `${shownAs} in ${placeName(p)}`,
          ...(heldWhy ? { disabled: "", title: heldWhy } : {}),
          onclick: () => void put(p, !s.on),
        }),
      );
    };
    const places = where.places || [];
    const kept = (/** @type {WherePlace} */ p) => !p.archived || where.at?.[p.place]?.set != null;
    const spaces = places.filter((p) => p.kind === "space" && kept(p));
    const projects = places.filter((p) => p.kind === "project" && kept(p));
    const chats = where.chats || { on: 0, off: 0 };
    /** "2 chats turn it off", "1 chat turns it on". @param {number} n @param {string} what */
    const chatsDo = (n, what) => `${n} chat${n === 1 ? " turns" : "s turn"} it ${what}`;
    const own = chats.on || chats.off ? ` Now ${[chats.on ? chatsDo(chats.on, "on") : "", chats.off ? chatsDo(chats.off, "off") : ""].filter(Boolean).join(" and ")} for themselves.` : "";
    const foot = m("div", { class: "lib-where-foot" }, [w.foot(item.name, where), `${w.chat}${own}`].filter(Boolean).join(" "));
    /** The line that opens or folds the places. @param {any} words @param {string} label @param {boolean} to */
    const fold = (words, label, to) =>
      m("div", { class: "lib-place is-fold" }, m("span", { class: "lib-place-name" }, ...(words ? [words] : [])), m("button", { class: "lib-where-more", type: "button", onclick: () => { full = to; if (last) draw(last); } }, label));
    const others = [...spaces, ...projects];
    const saying = others.filter((p) => where.at?.[p.place]?.set != null);
    if (!full) {
      // Folded: All chats, and the places that say their own word; the rest counted.
      const rest = others.filter((p) => !saying.includes(p));
      body.replaceChildren(o.head, ...places.filter((p) => p.kind === "all").map(row), ...saying.map(row), ...(rest.length ? [fold(foldedWords(rest, saying.length > 0), "Show every place", true)] : []), foot);
    } else
      body.replaceChildren(
        o.head,
        ...places.filter((p) => p.kind === "all").map(row),
        ...(spaces.length ? [m("div", { class: "lib-where-label" }, "Spaces"), ...spaces.map(row)] : []),
        ...(projects.length ? [m("div", { class: "lib-where-label" }, "Projects"), ...projects.map(row)] : []),
        ...(o.fold && others.length > saying.length ? [fold("", "Show fewer", false)] : []),
        foot,
      );
    o.onDraw?.();
  };

  const read = async () => {
    try {
      draw(await item.read());
    } catch (e) {
      body.replaceChildren(o.head, m("div", { class: "lib-where-say err" }, String(/** @type {any} */ (e)?.message || e)));
      o.onDraw?.();
    }
  };

  /**
   * A place's switch pressed or its Reset: written, then read again; the page hears it changed.
   * @param {WherePlace} p @param {boolean | null} on @param {string} [beneath]  what a Reset goes back to
   */
  const put = async (p, on, beneath = "") => {
    if (busy) return;
    busy = true;
    body.classList.add("busy");
    try {
      await item.write(p.place, on);
      o.onToast?.(
        on === null
          ? `Back to what ${placeName(p)} inherits${beneath ? ` from ${beneath}` : ""} for ${shownAs}, from each chat's next message.`
          : `${shownAs} is ${on ? (item.kind === "skill" ? "always on" : "on") : item.kind === "skill" ? "on only when tagged" : "off"} in ${placeName(p)}, from each chat's next message.`,
      );
      o.onChange?.();
    } catch (e) {
      o.onToast?.(String(/** @type {any} */ (e)?.message || e), "err");
    } finally {
      busy = false;
      body.classList.remove("busy");
      await read();
    }
  };

  return { el: body, read };
}

/**
 * The popover: every place with its state and switch (`whereList`), read when it opens and again after each write.
 * @param {WhereItem} item
 * @param {{ anchor: any, shown?: string, onChange?: () => void, onToast?: (msg: string, kind?: string) => void }} o
 * @param {{ h?: typeof h, popover?: typeof popover }} [io]
 * @returns {Promise<{ el: any, close: () => void }>}
 */
export async function openWhere(item, o, io = {}) {
  const m = io.h || h;
  const open = io.popover || popover;
  const w = KIND_WORDS[item.kind];
  /** @type {any} */
  let pop = null;
  const head = m("div", { class: "lib-where-h" }, m("span", { "aria-hidden": "true", html: ICONS.mapPin }), w.head(item.name));
  const list = whereList(item, { head, shown: o.shown, onChange: o.onChange, onToast: o.onToast, onDraw: () => pop?.place?.() }, io);
  pop = open(o.anchor, list.el, { width: 400, label: w.head(item.name) });
  await list.read();
  return pop;
}

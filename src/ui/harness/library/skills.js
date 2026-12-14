// @ts-check
// Library › Skills (HarnessV4_Skills_Plan S1-6; Product's Library redesign 01–03 of 12-10): your skills, for every
// agent — Filament's own, Claude Code, Codex and Cursor. Any skill works in a chat when a message tags it ($name); the
// few kept always on are a line each in every chat's prompt, and the box at the top says which and what they cost. The
// list is a view: Show for (lib/show-for.js) picks the place whose chats it shows, and each row's Where button
// (lib/where.js) says in words where it is always on and opens every place's switch, so no switch writes to a place a
// picker above had set. Three groups: yours (Copy, Open, Update from git, Remove from Filament in ⋯), those your
// plugins bring (on wherever their plugin is), and Filament's own; the search goes over all three. The list draws in
// place (dom.js `morphChildren`), so a Where popover stays open over the redraw its write asks for. Add skill, and a
// first visit's three ways to add one, open Add a skill (library/add-skill.js) on a tab: a link or a folder, what the
// coding agents keep, or a new one written here; what it adds is on nowhere, tagged when needed. A first visit shows
// How skills work too. A skill opens as a page of its own (`#/library/skills/<name>`, library/skill-page.js). Built with
// an injected `h`, `api`, menu, popover and dialogs, so it runs on the fake DOM.
import { h, morphChildren, standing } from "../../lib/dom.js";
import { api } from "../lib/api.js";
import { copyText } from "../lib/clipboard.js";
import { ICONS } from "../lib/icons.js";
import { confirmDialog, dialog, menu } from "../lib/ui.js";
import { changeWords, showFor } from "../lib/show-for.js";
import { pluginItem, skillItem, whereButton, whereButtonWords } from "../lib/where.js";
import { browseFolder } from "../lib/folder-browse.js";
import { openAddSkill, repoWords } from "./add-skill.js";
import { routeFor } from "../lib/router.js";

/**
 * The injected parts. `base64`: a picked file's bytes as base64 (the page's FileReader); `copy`: text to the clipboard,
 * said as it went (lib/clipboard.js); `store`: where How skills work keeps that it was seen (the page's localStorage);
 * `popover`: the Where buttons' (lib/ui.js); `drawIn`: how a draw goes into the list, in place (dom.js `morphChildren`,
 * the page's) or a fake DOM's own.
 * @typedef {{ h?: typeof h, api?: (path: string, o?: any) => Promise<any>, menu?: typeof menu, dialog?: typeof dialog,
 *   confirm?: typeof confirmDialog, go?: (hash: string) => void, browse?: typeof browseFolder,
 *   base64?: (file: any) => Promise<string>, later?: (fn: () => void, ms: number) => void, lastModel?: () => string,
 *   copy?: import("../lib/clipboard.js").Copier, store?: { getItem: (k: string) => string | null, setItem: (k: string, v: string) => void } | null,
 *   popover?: typeof import("../lib/ui.js").popover, drawIn?: (host: any, nodes: any[]) => void }} SkillsIo
 */

/**
 * How skills work, its two cards (Product's Library redesign 01 of 12-10): the two ways a skill reaches a chat, each as
 * it looks there, and what it costs. `icon`: its glyph's name (lib/icons.js).
 */
export const HOW_CARDS = Object.freeze([
  { title: "Tag it in a message", icon: "tag", example: ["Check the build before Friday's cut ", "$release-checks"], words: "Type $ in the message box and pick one, or write its name after $ or /. The agent loads it for that message. It costs nothing until you tag it, so it suits skills you use now and then." },
  { title: "Always on", icon: "zap", prompt: ["Skills you can load:", "release-checks — Checklist before tagging a release…", "pr-review — Review a pull request the way the team…"], words: "Its one line sits in the agent's prompt in every chat where it's on, and the agent loads the whole skill by itself when a request needs it. Each costs its line in every message: keep the few you use all the time." },
]);
/** Under the cards. */
export const HOW_FOOT = "Nothing is pasted into your message: the agent loads the skill itself, unless the model takes no tools. A skill can include other skills; the agent loads those too when the work needs them.";
/** Always on with none on at the place. */
export const NONE_ON = "Nothing is always on yet, and every skill below works when you tag it. Turn one on when you'd want the agent to know it in most chats.";
/** Whether How skills work was seen: it opens on the first visit only. */
const HOW_SEEN = "filament.skills.howSeen";

/** "1 book", "3 books". @param {number} n @param {string} word */
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** "a", "a and b", "a, b and c". @param {string[]} list */
const andWords = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/**
 * The app whose own folder a skill was linked from, by the name the server gives it (`fromWords`; FB 6: the page holds
 * no table of the agents' names), or "" for a folder, a copy or a skill made here.
 * @param {{ kind: string, from: string, fromWords?: string }} s
 */
export const appOf = (s) => (s.kind === "linked" && s.from !== "folder" ? s.fromWords || s.from : "");
/** A skill's glyph, by where it came from. @param {{ kind: string, from: string, fromWords?: string }} s */
export const glyphOf = (s) => (s.kind === "made" ? ICONS.wandSparkles : s.kind === "git" ? ICONS.gitBranch : s.kind === "shipped" ? ICONS.bookOpen : appOf(s) ? ICONS.bot : ICONS.folder);

/**
 * What a row says under a skill's words (Product's redesign 02–03): where it came from, and, where the list shows a
 * place, where its state there comes from ("as Work", "Filament's default") or where else it is always on. A place's
 * own word is the row's chip, not said here.
 * @param {{ kind: string, from: string, fromWords?: string, url?: string, path: string, on?: { on: boolean, here: boolean, from: string | null },
 *   places?: { place: string, label: string, kind?: string, on: boolean }[] }} s  as GET /skills answers it
 * @param {string} [shown]  the place the list shows
 * @returns {string[]}
 */
export function metaWords(s, shown = "all") {
  const app = appOf(s);
  const from = s.kind === "made" ? ["Made in Filament"] : s.kind === "git" ? ["From git", repoWords(s.url || "")] : s.kind === "shipped" ? ["Comes with Filament"] : app ? [`From ${app}'s folder`] : ["From a folder", s.path];
  if (shown === "all" || s.on?.here) return from.filter(Boolean);
  const name = (/** @type {{ place: string, label: string, kind?: string }} */ p) => (p.place === "all" ? "All chats" : p.label);
  if (s.on?.on) {
    const beneath = (s.places || []).find((p) => p.place === s.on?.from);
    return [...from, s.on.from === "filament" ? "Filament's default" : `as ${beneath ? name(beneath) : "All chats"}`].filter(Boolean);
  }
  const elsewhere = (s.places || []).filter((p) => p.on && p.place !== "all" && p.place !== shown);
  return [...from, elsewhere.length === 1 ? `always on in ${name(elsewhere[0])}` : elsewhere.length ? `always on in ${elsewhere.length} places` : ""].filter(Boolean);
}

/**
 * The places a skill is on, and those that turn it off, in words: "on for all chats, Unity Game · off for Work"; none
 * where it is on nowhere — a tag loads it all the same. Add to skill… (library/skill-add.js) says it of the skill picked.
 * @param {{ label: string, on: boolean }[]} places
 */
export function whereWords(places) {
  const on = (places || []).filter((p) => p.on).map((p) => p.label);
  const off = (places || []).filter((p) => !p.on).map((p) => p.label);
  return on.length ? `on for ${on.join(", ")}${off.length ? ` · off for ${off.join(", ")}` : ""}` : "";
}

/** What a plugin brings, in its block's head: "brings 2 skills and a command". @param {{ skills: string[], commands: string[] }} p */
export function bringsWords(p) {
  const s = p.skills.length;
  const c = p.commands.length;
  return `brings ${andWords([s ? count(s, "skill") : "", c === 1 ? "a command" : c ? count(c, "command") : ""].filter(Boolean))}`;
}

/**
 * The first visit's card on what the coding agents keep on this computer: how many could be added, and whose; null
 * where none could. @param {{ label: string, skills: { added?: boolean, clash?: string | null }[] }[] | null} agents
 */
export function agentsCard(agents) {
  const free = (/** @type {{ added?: boolean, clash?: string | null }} */ f) => !f.added && !f.clash;
  const keeping = (agents || []).filter((a) => a.skills.some(free));
  const n = keeping.reduce((k, a) => k + a.skills.filter(free).length, 0);
  if (!n) return null;
  return { n, words: `${andWords(keeping.map((a) => a.label))} ${keeping.length === 1 ? "keeps" : "keep"} ${count(n, "skill")} on this computer, each for itself. Bring them in and every agent gets them.` };
}

/**
 * Skills in the order the page lists them: by their names' words, the marks between them read alike, so
 * `game-art` comes before `game_rules` (`_` sorts before `-` otherwise). The agent's own list keeps its
 * order (app/agent/skills.js), which a running chat's prompt was cached with.
 * @param {{ name: string }} a @param {{ name: string }} b
 */
export const byName = (a, b) => a.name.localeCompare(b.name, "en", { ignorePunctuation: true }) || a.name.localeCompare(b.name);

/**
 * Under Filament's own skills as tags: which are always on at the place shown, and that the rest work when tagged.
 * @param {{ name: string, on?: { on: boolean, from: string | null } }[]} shipped @param {string} [shown]
 */
export function shippedHint(shipped, shown = "all") {
  const on = shipped.filter((s) => s.on?.on);
  const open = "Open one to read it or change where it's on.";
  if (!on.length) return `Each works when you tag it. ${open}`;
  const why = on.every((s) => s.on?.from === "filament") ? " by Filament's default" : shown === "all" ? "" : " here";
  const rest = on.length < shipped.length ? "; the rest work when you tag them." : ".";
  return `${andWords(on.map((s) => `$${s.name}`))} ${on.length === 1 ? "is" : "are"} always on${why}${rest} ${open}`;
}

/**
 * What Remove from Filament… says first, by where the skill came from; a made one's page names its books.
 * @param {{ kind: string, from: string, fromWords?: string, books?: any[] }} s
 */
export function removeWords(s) {
  if (s.kind === "git") return "Filament's copy goes.";
  if (s.kind === "made") return s.books?.length ? `Its folder in Filament goes with everything in it: its SKILL.md and its ${count(s.books.length, "book")}.` : "Its folder in Filament goes with everything in it.";
  const app = appOf(s);
  return app ? `The files stay in ${app}'s folder; ${app} keeps loading it.` : "The folder stays; Filament stops reading it.";
}

/** Always on's head: how many, and what their lines cost every message. @param {number} n @param {number} tokens */
export function onWords(n, tokens) {
  return n ? `${count(n, "skill")}${tokens ? ` · about ${tokens} tokens in every message` : ""}` : "";
}

/**
 * What an Update did: the commit it moved to, and the skills new in the repository, added on nowhere.
 * @param {string} name @param {{ changed: boolean, before: string, now: string, added?: { name: string }[] }} r
 */
export function updatedWords(name, r) {
  const fresh = (r.added || []).map((s) => s.name);
  const head = r.changed ? `${name} is up to date: ${r.before} → ${r.now}.` : `${name} was up to date already.`;
  return fresh.length ? `${head} New in it: ${fresh.join(", ")}.` : head;
}

/** A place with more skills on than a chat lists. @param {string} place @param {number} count @param {number} most */
export function overWords(place, count, most) {
  return `${place} has ${count} skills on: its chats get the first ${most}, and ${count - most} are left out.`;
}

/** An error's words. @param {unknown} e */
const errText = (e) => String(/** @type {any} */ (e)?.message || e);
/**
 * A small button; `key`: its `data-key`, for a list drawn in place; `writes`: it changes what Filament keeps, so a
 * view-only device's page offers it not (harness.css `.view-only [data-writes]`).
 */
const btn = (/** @type {typeof h} */ m, /** @type {string} */ label, /** @type {string} */ variant, /** @type {() => void} */ onClick, /** @type {Record<string, any>} */ extra = {}) =>
  m("button", { class: `zc-btn zc-btn-v-${variant} zc-btn-s-sm${extra.cls ? ` ${extra.cls}` : ""}`, type: "button", onclick: onClick, ...(extra.key ? { "data-key": extra.key } : {}), ...(extra.writes ? { "data-writes": "" } : {}), ...(extra.disabled ? { disabled: "" } : {}), ...(extra.title ? { title: extra.title, ...(label ? {} : { "aria-label": extra.title }) } : {}) },
    extra.html ? m("span", { class: "zc-btn-ic", html: extra.html }) : null, label ? m("span", { class: "zc-btn-label" }, label) : null);

/** The place the list last showed, for Back to Skills from a skill's page (Hunter's find: it came back on All chats). */
let lastPlace = "all";
/** The place Library › Skills last showed: `all` or `project:<id>`. */
export const skillsPlace = () => lastPlace;

/**
 * The list.
 * @param {HTMLElement} body
 * @param {{ onToast?: (msg: string, kind?: string) => void, start?: string | null, acts?: HTMLElement | null, line?: HTMLElement | null }} [cb]
 *   `start`: "project:<id>" shows that project or Space (a Space's ⋯ › Skills…); `acts`: the title row, where Add skill
 *   stands; `line`: the page's line under its title, which the list writes with its How skills work, else its own
 * @param {SkillsIo} [io]
 */
export function renderSkills(body, cb = {}, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const openMenu = io.menu || menu;
  const openDialog = io.dialog || dialog;
  const confirm = io.confirm || confirmDialog;
  const drawIn = io.drawIn || morphChildren;
  const go = io.go || ((/** @type {string} */ hash) => { location.hash = hash; });
  const toast = (/** @type {string} */ msg, /** @type {string} */ kind = "") => cb.onToast?.(msg, kind || undefined);
  const copy = io.copy || copyText;
  const store = io.store !== undefined ? io.store : (() => { try { return globalThis.localStorage || null; } catch { return null; } })();
  // How skills work opens on the first visit, after the ways to add a skill, and is there to open after.
  const firstVisit = (() => { try { return !store?.getItem(HOW_SEEN); } catch { return false; } })();
  let howOpen = firstVisit;
  try { store?.setItem(HOW_SEEN, "1"); } catch {}
  /** The place shown: "all", or `project:<id>`. */
  let shown = "all";
  /** @type {import("../lib/show-for.js").ShownPlace | null} */
  let picked = null;
  /** @type {any} */
  let data = null;
  let failed = "";
  /** The list's reads asked, counted: an answer is drawn only while no read was asked after it — another place picked, or the same read again after a write (the review of 12-10: two quick switches drew the first's answer last). */
  let asked = 0;
  /** The skills whose Update from git is under way: ⋯ says so, and takes no second press. @type {Set<string>} */
  const updating = new Set();
  let filter = "";
  /** Filament's own as rows, each with its Where button, rather than tags. */
  let shippedRows = false;
  /** What the coding agents keep on this computer, read while you have no skills of your own. @type {any[] | null} */
  let found = null;
  const whereIo = { h: m, ...(io.popover ? { popover: io.popover } : {}) };
  const host = m("div", { class: "skl" });

  const lens = showFor({
    gets: "what's always on",
    onToast: cb.onToast,
    onPick: (place, p) => {
      shown = place;
      picked = p;
      lastPlace = place;
      void refresh();
    },
  }, io);
  // The field stays where it is through every draw, so it keeps the focus and the next letter (Hunter's find: the
  // whole list was painted again, field and all, on each letter).
  const field = m("input", { class: "zc-input skl-filter", type: "search", placeholder: "Search your skills", "aria-label": "Search your skills", oninput: (/** @type {any} */ e) => { filter = String(e.target.value || ""); draw(); } });
  // The page's line: what a skill is, how it is used, and How skills work; its example is one of the list's.
  const example = m("span", {});
  const howLink = m("button", { class: "skl-how-link", type: "button", "aria-expanded": howOpen ? "true" : "false", onclick: () => { howOpen = !howOpen; draw(); } }, "How skills work");
  const lead = cb.line || m("p", { class: "lib-line" });
  lead.replaceChildren("How-tos your agents follow. Any skill works when you tag it in a message", example, ". Keep the few you use all the time ", m("b", {}, "always on"), ", so the agent knows them in every chat. ", howLink);
  cb.acts?.replaceChildren(btn(m, "Add skill", "default", () => openAdd(), { html: ICONS.plus, writes: true }));
  body.replaceChildren(
    ...(cb.line ? [] : [lead]),
    m("div", { class: "skl-toolbar" }, lens.el, m("span", { class: "lib-gap" }), m("label", { class: "skl-search" }, m("span", { class: "skl-search-ic", "aria-hidden": "true", html: ICONS.search }), field)),
    lens.strip,
    host,
  );
  lens.start(/^project:/.test(String(cb.start || "")) ? String(cb.start).slice("project:".length) : null);

  const yours = () => /** @type {any[]} */ (data?.skills || []).filter((s) => s.kind !== "shipped").sort(byName);
  const shipped = () => /** @type {any[]} */ (data?.skills || []).filter((s) => s.kind === "shipped").sort(byName);
  const placeLabel = () => (picked ? picked.name : "All chats");
  const open = (/** @type {string} */ name) => go(routeFor("library", { page: "skills", scope: name }));

  async function refresh() {
    const mine = ++asked;
    const want = shown;
    try {
      const got = await call(`/skills?place=${encodeURIComponent(want)}`);
      if (mine !== asked) return;
      data = got;
      failed = "";
    } catch (e) {
      if (mine !== asked) return;
      failed = errText(e);
      // The rows shown are the place's they were read for: a place that could not be read says why, never shows
      // another's Where buttons, which would say another place's state (Hunter's find).
      if (data?.place?.place !== want) data = null;
    }
    if (data && !yours().length && found == null) {
      found = [];
      try {
        found = (await call(`/skills-found?place=${encodeURIComponent(want)}`)).agents || [];
      } catch {}
      if (want !== shown) return;
    }
    if (data && shown !== "all") lens.say(changeWords(changesHere()));
    draw();
  }

  /** The skills and plugins whose own word at the place shown turns them on or off there. */
  const changesHere = () => [
    ...(data?.skills || []).filter((/** @type {any} */ s) => s.on?.here).map((/** @type {any} */ s) => ({ name: s.name, on: !!s.on.on })),
    ...(data?.plugins || []).flatMap((/** @type {any} */ p) => {
      const at = (p.places || []).find((/** @type {any} */ x) => x.place === shown);
      return at ? [{ name: p.title || p.name, on: !!at.on, plugin: true }] : [];
    }),
  ];

  /** @param {any} s */
  async function update(s) {
    if (updating.has(s.name)) return;
    updating.add(s.name);
    try {
      const r = await call(`/skills/${encodeURIComponent(s.name)}/update`, { method: "POST", body: {} });
      toast(updatedWords(s.name, r));
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      updating.delete(s.name);
    }
    await refresh();
  }

  /** @param {any} s */
  async function remove(s) {
    if (!(await confirm({ title: `Remove ${s.name} from Filament?`, description: `It goes off every chat. ${removeWords(s)}`, confirmLabel: "Remove", destructive: true }))) return;
    try {
      await call(`/skills/${encodeURIComponent(s.name)}`, { method: "DELETE" });
      toast(`${s.name} is removed from Filament.`);
    } catch (e) {
      toast(errText(e), "err");
    }
    await refresh();
  }

  /** A tag, to paste in a message: `$name`. @param {string} tag */
  async function copyTag(tag) {
    await copy(tag, { what: tag, next: "paste it in a message and the agent loads the skill for that message" });
  }

  /** Copy beside a name, always shown. @param {string} tag */
  const copyBtn = (tag) => m("button", { class: "skl-copy", type: "button", "data-key": "copy", title: `Copy ${tag}: paste it in a message and the agent loads it`, "aria-label": `Copy ${tag}`, html: ICONS.copy, onclick: () => void copyTag(tag) });
  /** A skill as a tag, which opens it; lit where it is always on. @param {any} s */
  const tagEl = (s) => m("button", { class: `skl-tag${s.on?.on ? " on" : ""}`, type: "button", "data-key": `tag:${s.name}`, title: `Open ${s.name}`, onclick: () => open(s.name) }, `$${s.name}`);
  /** A section's head. @param {string} title @param {string} sub @param {any} [act] */
  const secHead = (title, sub, act = null) => m("div", { class: "skl-sec-h" }, m("h3", { class: "skl-sec-t" }, title), sub ? m("span", { class: "skl-sec-sub" }, sub) : null, act ? m("span", { class: "skl-sec-acts" }, act) : null);

  /**
   * A skill's row: its tag (which opens it) with Copy, Set for <place> where the place shown says so itself, its
   * words, where it came from; its Where button and ⋯ (Copy, Open, Update from git, Remove from Filament…).
   * @param {any} s
   */
  function rowEl(s) {
    const look = whereButtonWords("skill", { on: !!s.on?.on, set: s.on?.here ? !!s.on.on : null, others: (s.places || []).filter((/** @type {any} */ p) => p.place !== "all"), filament: s.on?.from === "filament" }, shown);
    // The menu hangs off the button that stands on the page (`standing`): drawn in place, this draw's is the newest.
    const more = m("button", { class: "skl-more", type: "button", "data-key": "more", title: `More for ${s.name}`, "aria-label": `More for ${s.name}`, html: ICONS.ellipsis, onclick: () =>
      openMenu([
        { label: `Copy $${s.name}`, icon: "copy", onClick: () => void copyTag(`$${s.name}`) },
        { label: "Open", icon: "bookOpen", onClick: () => open(s.name) },
        s.kind === "git" ? { label: updating.has(s.name) ? "Updating…" : "Update from git", icon: "refreshCw", disabled: updating.has(s.name), writes: true, onClick: () => void update(s) } : null,
        ...(s.kind !== "shipped" ? [{ type: "separator" }, { label: "Remove from Filament…", icon: "trash2", variant: "destructive", writes: true, onClick: () => void remove(s) }] : []),
      ].filter(Boolean), { anchor: standing(more), align: "end" }) });
    const meta = metaWords(s, shown);
    return m("div", { class: "skl-row", "data-key": `skill:${s.name}` },
      m("span", { class: "skl-tile", "aria-hidden": "true", html: glyphOf(s) }),
      m("div", { class: "skl-main" },
        m("div", { class: "skl-row-name" },
          m("button", { class: "skl-name", type: "button", title: `Open ${s.name}`, onclick: () => open(s.name) }, `$${s.name}`),
          copyBtn(`$${s.name}`),
          shown !== "all" && s.on?.here ? m("span", { class: "skl-chip is-here" }, `Set for ${placeLabel()}`) : null),
        s.description ? m("div", { class: "skl-desc", title: s.description }, s.description) : null,
        meta.length ? m("div", { class: "skl-meta" }, ...meta.flatMap((w, i) => (i ? [m("span", { class: "skl-meta-sep", "aria-hidden": "true" }, "·"), w] : [w]))) : null,
        s.there === false ? m("div", { class: "skl-bad" }, m("span", { class: "skl-bad-ic", "aria-hidden": "true", html: ICONS.circleAlert }), "Its folder is gone: no chat gets it until it's back.") : null),
      m("span", { class: "skl-ctl" }, whereButton(skillItem(s.name, { shipped: s.kind === "shipped", call }), look, { shown, onChange: () => void refresh(), onToast: cb.onToast }, whereIo), more));
  }

  /**
   * One of a plugin's skills or commands: its tag (a command's typed as `/name`), what it is for; off where its plugin
   * is off at the place shown. @param {any} p @param {string} name @param {"skill" | "command"} kind
   */
  const partEl = (p, name, kind) => {
    const words = String(p.about?.[kind === "skill" ? "skills" : "commands"]?.[name] || "");
    const tag = kind === "skill" ? `$${name}` : `/${name}`;
    return m("div", { class: `skl-row is-part${p.on ? "" : " is-off"}`, "data-key": `${kind}:${name}` },
      m("span", { class: "skl-tile is-sm", "aria-hidden": "true", html: kind === "skill" ? ICONS.wandSparkles : ICONS.squareSlash }),
      m("div", { class: "skl-main" },
        m("div", { class: "skl-row-name" }, m("span", { class: "skl-part-name" }, tag), kind === "skill" ? copyBtn(tag) : null),
        words ? m("div", { class: "skl-desc", title: words }, words) : null),
      kind === "command" ? m("span", { class: "skl-cap is-faint" }, "A command: type it in a message") : null);
  };

  /**
   * A plugin's block: its name, what it brings, its Where button (the whole plugin on or off at a place) and the way to
   * its page; its skills and commands under it, on wherever it is (no switch of their own).
   * @param {{ p: any, skills: string[], commands: string[] }} x  the plugin, and its parts the search leaves
   */
  const pluginEl = ({ p, skills, commands }) => {
    const at = (p.places || []).find((/** @type {any} */ x) => x.place === shown);
    const look = whereButtonWords("plugin", { on: !!p.on, set: at ? !!at.on : null, others: (p.places || []).filter((/** @type {any} */ x) => x.place !== "all") }, shown);
    return m("div", { class: "skl-plugin", "data-key": `plugin:${p.id}` },
      m("div", { class: "skl-plugin-h" },
        m("span", { class: "skl-tile is-sm", "aria-hidden": "true", html: ICONS.puzzle }),
        m("b", { class: "skl-plugin-name" }, p.title || p.name),
        m("span", { class: "skl-chip" }, "plugin"),
        m("span", { class: "skl-cap" }, `${bringsWords(p)}${p.on ? "" : ` · off for ${placeLabel()}`}`),
        m("span", { class: "lib-gap" }),
        whereButton(pluginItem(p.id, p.title || p.name, { call }), look, { shown, onChange: () => void refresh(), onToast: cb.onToast }, whereIo),
        btn(m, "Open plugin ›", "ghost", () => go(routeFor("library", { page: "plugins", scope: p.id })), { key: "open" })),
      ...skills.map((n) => partEl(p, n, "skill")),
      ...commands.map((n) => partEl(p, n, "command")));
  };

  /** Always on at the place shown: its skills as tags, what their lines cost every message, and what that means. */
  function alwaysOnEl() {
    // In the lists' order: yours, then Filament's own.
    const on = [...yours(), ...shipped()].filter((s) => s.on?.on);
    const plugins = /** @type {any[]} */ (data.plugins || []).filter((p) => p.on);
    const tokens = on.reduce((n, s) => n + (Number(s.lineTokens) || 0), 0);
    return m("div", { class: "skl-ao", "data-key": "ao" },
      m("span", { class: "skl-ao-tile", "aria-hidden": "true", html: ICONS.zap }),
      m("div", { class: "skl-ao-main" },
        m("div", { class: "skl-ao-h" }, m("b", {}, `Always on in ${placeLabel()}`), on.length ? m("span", { class: "skl-cap" }, onWords(on.length, tokens)) : null),
        on.length
          ? m("div", { class: "skl-tags" },
              ...on.flatMap((s) => [tagEl(s), ...(s.on.from === "filament" ? [m("span", { class: "skl-cap is-faint", "data-key": `why:${s.name}` }, "Filament's default")] : [])]),
              ...(plugins.length ? [m("span", { class: "skl-cap is-faint", "data-key": "plugins" }, `plus the skills of ${andWords(plugins.map((p) => p.title || p.name))}`)] : []))
          : null,
        m("p", { class: "skl-ao-say" }, on.length ? `Each is one line in every chat's prompt${shown === "all" ? "" : ` in ${placeLabel()}`}, so the agent can load it by itself when a request needs it. Every other skill works when you tag it.` : NONE_ON)));
  }

  /** How skills work: the two ways a skill reaches a chat, as each looks there; Hide closes it. */
  function howEl() {
    return m("section", { class: "skl-sec", "data-key": "how" },
      secHead("How skills work", firstVisit ? "shown on your first visit; the link at the top opens it again" : "", btn(m, "Hide", "ghost", () => { howOpen = false; draw(); /** @type {any} */ (howLink).focus?.(); }, { key: "hide" })),
      m("div", { class: "skl-how" },
        ...HOW_CARDS.map((c) => m("div", { class: "skl-how-card" },
          m("div", { class: "skl-how-h" }, m("span", { class: "skl-how-ic", "aria-hidden": "true", html: /** @type {Record<string, string>} */ (ICONS)[c.icon] || "" }), c.title),
          c.example ? m("div", { class: "skl-fake" }, c.example[0], m("span", { class: "skl-tagged" }, c.example[1])) : null,
          c.prompt ? m("div", { class: "skl-fake is-prompt" }, ...c.prompt.flatMap((l, i) => (i ? [m("br"), l] : [l]))) : null,
          m("p", {}, c.words))),
        m("p", { class: "skl-how-foot" }, HOW_FOOT)));
  }

  /** The first visit's three ways to add a skill; the coding agents' card only where they keep one to add. */
  function addCardsEl() {
    const theirs = agentsCard(found);
    const card = (/** @type {string} */ key, /** @type {string} */ glyph, /** @type {string} */ title, /** @type {string} */ words, /** @type {any} */ act) =>
      m("div", { class: "skl-add-card", "data-key": key }, m("span", { class: "skl-tile", "aria-hidden": "true", html: glyph }), m("b", {}, title), m("p", {}, words), act);
    return m("div", { class: "skl-adds" },
      card("link", ICONS.link, "A skill someone sent you", "Paste its git address, or pick its folder on this computer. Filament adds every skill it holds.", btn(m, "Add from a link or folder", "default", () => openAdd("link"), { key: "go", writes: true })),
      theirs ? card("agents", ICONS.bot, "Your agents' skills", theirs.words, btn(m, `Choose from ${theirs.n}…`, "outline", () => openAdd("agents"), { key: "go", writes: true })) : null,
      card("new", ICONS.pencil, "Write your own", "Make a skill in Filament: write its steps, and give it books (PDFs and notes) to look things up in.", btn(m, "New skill…", "outline", () => openAdd("new"), { key: "go", writes: true })));
  }

  function draw() {
    const mine = yours();
    const ours = shipped();
    const plugins = /** @type {any[]} */ (data?.plugins || []);
    const total = mine.length + ours.length + plugins.reduce((n, p) => n + p.skills.length + p.commands.length, 0);
    const says = total > 1 ? `Search all ${total} skills` : "Search your skills";
    field.setAttribute("placeholder", says);
    field.setAttribute("aria-label", says);
    const ex = (mine[0] || ours[0])?.name;
    example.replaceChildren(...(ex ? [", like ", m("code", { class: "skl-tagged" }, `$${ex}`)] : []));
    howLink.setAttribute("aria-expanded", howOpen ? "true" : "false");
    if (!data) {
      drawIn(host, [failed ? m("p", { class: "mcps-failed", "data-key": "failed" }, failed) : m("p", { class: "mcps-quiet", "data-key": "quiet" }, "Reading your skills…")]);
      return;
    }
    // A name searched as the rows show it, its tag ($name, /name), finds it; a plugin's name finds all it brings.
    const q = filter.trim().toLowerCase().replace(/^[$/]/, "");
    const hit = (/** @type {any[]} */ ...words) => !q || words.some((w) => String(w || "").toLowerCase().includes(q));
    const mineHit = mine.filter((s) => hit(s.name, s.description));
    const oursHit = ours.filter((s) => hit(s.name, s.description));
    const pluginsHit = plugins
      .map((p) => {
        const whole = hit(p.title, p.name);
        return { p, skills: p.skills.filter((/** @type {string} */ n) => whole || hit(n, p.about?.skills?.[n])), commands: p.commands.filter((/** @type {string} */ n) => whole || hit(n, p.about?.commands?.[n])) };
      })
      .filter((x) => !q || x.skills.length || x.commands.length);
    // With none of yours, the ways to add one come first, How skills work after them (Product's 01).
    const cardsFirst = !mine.length && !q;
    drawIn(host, [
      data.count > data.most ? m("p", { class: "mcps-unread", "data-key": "over" }, overWords(placeLabel(), data.count, data.most)) : null,
      q ? null : alwaysOnEl(),
      howOpen && !q && !cardsFirst ? howEl() : null,
      cardsFirst || mineHit.length
        ? m("section", { class: "skl-sec", "data-key": "yours" },
            secHead("Yours", mine.length ? `${mine.length} · ${shown === "all" ? "skills you added or made" : `as ${placeLabel()}'s chats get them`}` : "none yet"),
            mine.length ? m("div", { class: "skl-list" }, ...mineHit.map(rowEl)) : addCardsEl())
        : null,
      howOpen && cardsFirst ? howEl() : null,
      pluginsHit.length ? m("section", { class: "skl-sec", "data-key": "plugins" }, secHead("From your plugins", "on wherever their plugin is on"), ...pluginsHit.map(pluginEl)) : null,
      oursHit.length
        ? m("section", { class: "skl-sec", "data-key": "shipped" },
            secHead("Comes with Filament", `${ours.length} · how-tos about Filament itself, read-only`, q ? null : btn(m, shippedRows ? "Show as tags" : "Show as a list", "ghost", () => { shippedRows = !shippedRows; draw(); }, { key: "as" })),
            shippedRows || q
              ? m("div", { class: "skl-list", "data-key": "rows" }, ...oursHit.map(rowEl))
              : m("div", { class: "skl-ship", "data-key": "tags" }, m("div", { class: "skl-tags is-box" }, ...ours.map(tagEl)), m("p", { class: "skl-hint" }, shippedHint(ours, shown))))
        : null,
      q && !mineHit.length && !oursHit.length && !pluginsHit.length ? m("p", { class: "mcps-quiet", "data-key": "none" }, "No skill holds those words.") : null,
    ].filter(Boolean));
  }

  /**
   * Add a skill (library/add-skill.js), on the tab asked for: what it adds is on nowhere, tagged when needed; what it
   * makes opens on its page.
   * @param {import("./add-skill.js").AddTab} [tab]
   */
  function openAdd(tab = "link") {
    openAddSkill(
      { tab, place: shown, placeName: picked?.name || "", onToast: toast, onAdded: () => { found = null; void refresh(); }, onMade: (name) => open(name) },
      { h: m, api: call, dialog: openDialog, menu: openMenu, go, ...(io.browse ? { browse: io.browse } : {}) },
    );
  }
}

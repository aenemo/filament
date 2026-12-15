// @ts-check
// Cursor's CLI became Grok Build / Cursor (the owner's of 12-10): Grok Build 2.0 signs in with a Cursor account, offers
// that plan's models and says what Cursor's CLI never did (its exact tokens, each model's window), so Filament retired
// Cursor's CLI card (core/catalogues.js `RETIRED_AGENTS`). Once, at start, what named Cursor's CLI moves onto Grok
// Build / Cursor, and a record of it is kept (`cursor-moved.json`) so it moves once: a connection to Cursor's CLI made
// by hand after it stays as made, an agent made by hand. One an install seeded, off and holding nothing of the
// person's, went already as the settings were read (services/config/store.js `withoutRetiredAgents`): nothing to move.
// - The settings (`moveCursorConfig`, as they are read, before anything runs): each connection to Cursor's CLI goes, and
//   Grok Build / Cursor's own connection stands in its place, on where Cursor's was, with the variables Cursor's set
//   that it sets none of (CURSOR_API_KEY: 2.0 signs in with it), and the models typed on Cursor's card, hidden from the
//   pickers or priced there, by their Grok Build names. Cursor's routes serve Grok Build / Cursor; its `<prefix>/*` one is
//   kept off the model list (`listed: false`), after Grok Build / Cursor's own route, so a name a client of Filament's
//   still sends resolves, while the pickers offer each model once, under Grok Build / Cursor's prefix. Every other name
//   the settings hold that ran on Cursor's CLI (your defaults, memory's models, sub-agent slots, fallbacks) is Grok Build
//   / Cursor's: a name another route took before Cursor's stays as it was.
// - The chats' and projects' own settings, and Library › Agents' cards, that name one (`moveCursorChats`,
//   `moveCursorCards`), by the same rule read on the settings as they stand: a name the kept `<prefix>/*` route takes.
// A model's Grok Build name is its Cursor name without Cursor's `cursor-` (`cursor-grok-4.6-medium` is `grok-4.6-medium`,
// read as grok-4.6 at medium effort); an effort or fast Grok Build does not offer is said where a turn asks for it.
// What moved is said in the log and kept in the record.
import { tryRemoveFileSync } from "../files/remove-tree.js";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KNOWN_AGENTS, agentRoute, agentUpstream, entryOf } from "../core/catalogues.js";
import { findRoute, placeAgentRoute } from "../core/routing.js";
import { isAgentUpstream } from "../core/schema.js";
import { flatten, unflatten } from "../services/session-settings.js";

export const CURSOR_MOVED_FILE = "cursor-moved.json";
/** The agent Cursor's connections move onto. */
const TO = "grok-build";
/** A route that takes every name under one prefix (`cursor/*`). */
const WILD = /^[^/*]+\/\*$/;

/**
 * What the move did, as its record keeps it: the steps done, the connections moved (their ids, the prefixes their
 * routes named their models by, and Grok Build / Cursor's prefix they took), and what it said.
 * @typedef {{ at: number, config: boolean, chats: boolean, cards: boolean, ids: string[], prefixes: string[], to: string, said: string[] }} CursorMoved
 */

/** @param {unknown} v @returns {string[]} */
const stringsOf = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === "string") : []);

/**
 * The record as the data folder holds it; a fresh one where it holds none. Written whole or not at all (`keep`): one
 * that does not read was changed by hand, and a fresh record over it could move a connection made since: nothing more
 * moves until it reads.
 * @param {string} dataDir @returns {CursorMoved}
 */
export function cursorMovedOf(dataDir) {
  const file = join(dataDir, CURSOR_MOVED_FILE);
  if (!existsSync(file)) return { at: 0, config: false, chats: false, cards: false, ids: [], prefixes: [], to: TO, said: [] };
  /** @type {any} */
  let j;
  try {
    j = JSON.parse(readFileSync(file, "utf8"));
  } catch {}
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error(`cursor moved: ${CURSOR_MOVED_FILE} does not read as JSON, so nothing more moves until it does`);
  return {
    at: Number(j.at) || 0,
    config: j.config === true,
    chats: j.chats === true,
    cards: j.cards === true,
    ids: stringsOf(j.ids),
    prefixes: stringsOf(j.prefixes),
    to: typeof j.to === "string" && j.to ? j.to : TO,
    said: stringsOf(j.said),
  };
}

/** The record written whole, through a file of its own renamed over it. @param {string} dataDir @param {CursorMoved} moved */
function keep(dataDir, moved) {
  const file = join(dataDir, CURSOR_MOVED_FILE);
  mkdirSync(dataDir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(moved, null, 2), { flush: true });
    renameSync(tmp, file);
  } catch (e) {
    tryRemoveFileSync(tmp);
    throw e;
  }
}

/** A model's Grok Build name, from its name on Cursor's CLI: without Cursor's own `cursor-`. @param {string} id */
export const grokModelOf = (id) => String(id).replace(/^cursor-/i, "");

/**
 * The name a model of a moved connection goes by now: `<prefix>/<id>` of one of its prefixes is Grok Build / Cursor's
 * `<to>/<its Grok Build id>`; null for any other.
 * @param {string} name @param {readonly string[]} prefixes @param {string} to  Grok Build / Cursor's prefix
 * @returns {string | null}
 */
export function movedName(name, prefixes, to) {
  const slash = name.indexOf("/");
  if (slash <= 0) return null;
  const prefix = name.slice(0, slash).toLowerCase();
  if (!prefixes.some((p) => p.toLowerCase() === prefix)) return null;
  const rest = name.slice(slash + 1);
  return rest ? `${to}/${grokModelOf(rest)}` : null;
}

/**
 * `value` with every name of a moved connection's models in it renamed (`rename`), keys too, and every `upstream`
 * that names a moved connection naming Grok Build / Cursor's: the same value where nothing changed.
 * @param {unknown} value @param {(s: string) => string | null} rename @param {ReadonlySet<string>} ids @param {string} toId
 * @returns {any}
 */
export function renamedIn(value, rename, ids, toId) {
  if (typeof value === "string") return rename(value) ?? value;
  if (Array.isArray(value)) {
    const next = value.map((v) => renamedIn(v, rename, ids, toId));
    return next.some((v, i) => v !== value[i]) ? next : value;
  }
  if (!value || typeof value !== "object") return value;
  let changed = false;
  /** @type {Record<string, unknown>} */
  const next = {};
  for (const [k, v] of Object.entries(value)) {
    const key = rename(k) ?? k;
    const was = k === "upstream" && typeof v === "string" && ids.has(v) ? toId : renamedIn(v, rename, ids, toId);
    if (key !== k || was !== v) changed = true;
    // A key renamed onto one the object holds already keeps the one that was there.
    if (key !== k && Object.hasOwn(value, key)) continue;
    next[key] = was;
  }
  return changed ? next : value;
}

/**
 * The rename of the names that run on a moved connection: one a route of `cfg` sends to it (`runsMoved`) under one of its
 * prefixes, by Grok Build / Cursor's name; any other, a name another route took before Cursor's, stays.
 * @param {any} cfg @param {(route: any) => boolean} runsMoved @param {readonly string[]} prefixes @param {string} to
 * @returns {(s: string) => string | null}
 */
function renameOn(cfg, runsMoved, prefixes, to) {
  return (s) => {
    const next = movedName(s, prefixes, to);
    if (!next) return null;
    const r = findRoute(cfg, s);
    return r && runsMoved(r) ? next : null;
  };
}

/** A list with what `more` adds that it lacks, case aside, in their order. @param {readonly string[]} list @param {readonly string[]} more */
const joined = (list, more) => {
  const seen = new Set(list.map((x) => x.toLowerCase()));
  return [...list, ...more.filter((x) => !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()))];
};

/**
 * No agent connected from ACP's registry: a connection to Cursor's CLI is the one its install seeded, or one of its
 * program's.
 */
const NO_REGISTRY = new Set();

/**
 * The connections to Cursor's CLI in a config: those `entryOf` reads as its (its seeded id, or a program of its:
 * core/catalogues.js `RETIRED_SEEDS`), which keeps Cursor's SDK apart, no connection of its CLI's, so it stays.
 * @param {any} cfg
 */
const cursorConnections = (cfg) => (Array.isArray(cfg?.upstreams) ? cfg.upstreams : []).filter((/** @type {any} */ u) => isAgentUpstream(u) && entryOf(u, NO_REGISTRY) === "cursor");

/**
 * The settings with every connection to Cursor's CLI moved onto Grok Build / Cursor (pure): null where there is none.
 * @param {any} cfg  normalized settings
 * @returns {{ cfg: any, ids: string[], prefixes: string[], to: string, on: boolean } | null}
 */
export function cursorConfigMoved(cfg) {
  const ups = Array.isArray(cfg?.upstreams) ? cfg.upstreams : [];
  const moving = cursorConnections(cfg);
  if (!moving.length) return null;
  const grok = /** @type {import("../core/catalogues.js").KnownAgent} */ (KNOWN_AGENTS.find((a) => a.id === TO));
  const ids = new Set(moving.map((/** @type {any} */ u) => String(u.id)));
  const on = moving.some((/** @type {any} */ u) => u.enabled !== false && !u.acp?.turnedOff && !u.acp?.accountOff);
  const routes = Array.isArray(cfg.routes) ? cfg.routes : [];
  // The prefixes its routes named its models by (`cursor/*`, or one of the person's own).
  const prefixes = [...new Set(routes.filter((/** @type {any} */ r) => ids.has(r.upstream) && WILD.test(String(r.match || ""))).map((/** @type {any} */ r) => String(r.match).slice(0, -2)))];
  // Grok Build / Cursor's own connection: the one there, else as an install seeds it.
  const was = ups.find((/** @type {any} */ u) => u.id === TO) || null;
  const base = was || agentUpstream(grok, { enabled: on });
  /** @type {Record<string, string>} */
  const env = {};
  /** @type {string[]} */
  let models = [];
  /** @type {string[]} */
  let hidden = [];
  /** @type {Record<string, any>} */
  const pricing = {};
  for (const u of moving) {
    for (const [k, v] of Object.entries(u.acp?.env || {})) if (!Object.hasOwn(env, k)) env[k] = String(v);
    models = joined(models, (u.models || []).map(String).map(grokModelOf));
    hidden = joined(hidden, (u.hiddenModels || []).map(String).map(grokModelOf));
    for (const [k, v] of Object.entries(u.pricing || {})) if (!Object.hasOwn(pricing, grokModelOf(k))) pricing[grokModelOf(k)] = v;
  }
  const own = base.acp?.env || {};
  const target = {
    ...base,
    ...(on ? { enabled: true } : {}),
    acp: { ...base.acp, ...(on ? { turnedOff: false } : {}), env: { ...env, ...own } },
    models: joined((base.models || []).map(String), models),
    ...(hidden.length || base.hiddenModels?.length ? { hiddenModels: joined((base.hiddenModels || []).map(String), hidden) } : {}),
    ...(Object.keys(pricing).length || base.pricing ? { pricing: { ...pricing, ...(base.pricing || {}) } } : {}),
  };
  // Grok Build / Cursor's prefix: its own route's, else its seeded one's.
  const ownRoute = routes.find((/** @type {any} */ r) => r.upstream === TO && WILD.test(String(r.match || "")));
  const to = ownRoute ? String(ownRoute.match).slice(0, -2) : grok.prefix;
  // A name that ran on Cursor's CLI: one these settings' routes sent to it.
  const rename = renameOn(cfg, (r) => ids.has(r.upstream), prefixes, to);
  const nextRoutes = routes.map((/** @type {any} */ r) => {
    // Another route's own words stay: its match is no model's name.
    if (!ids.has(r.upstream)) return { ...renamedIn(r, rename, ids, TO), match: r.match };
    // Its `<prefix>/*` kept off the list for the names still sent; any other route of its serves Grok Build / Cursor.
    return { ...renamedIn(r, rename, ids, TO), match: r.match, upstream: TO, ...(WILD.test(String(r.match || "")) ? { listed: false } : {}) };
  });
  // Grok Build / Cursor's own route: placed as detection places an agent's, before the catch-all, turned on where
  // Cursor's was.
  const fresh = ownRoute ? null : agentRoute(grok, { enabled: true });
  if (fresh) {
    const star = nextRoutes.findIndex((/** @type {any} */ r) => r.match === "*");
    nextRoutes.splice(star >= 0 ? star : nextRoutes.length, 0, fresh);
  } else if (on && ownRoute.enabled === false) nextRoutes[routes.indexOf(ownRoute)] = { ...nextRoutes[routes.indexOf(ownRoute)], enabled: true };
  // Ahead of the routes kept for Cursor's names, so the first route to it, which an account added beside it copies and
  // the pages read its prefix from, is its own: it takes no name of theirs, so their names resolve by the kept routes.
  const ownAt = nextRoutes.findIndex((/** @type {any} */ r) => r.upstream === TO && r.listed !== false && r.match === `${to}/*`);
  const keptAt = nextRoutes.findIndex((/** @type {any} */ r) => r.upstream === TO && r.listed === false);
  if (ownAt > keptAt && keptAt >= 0) nextRoutes.splice(keptAt, 0, ...nextRoutes.splice(ownAt, 1));
  // And above a broader route that would catch its names (`grok-*`), as detection moves an agent's.
  placeAgentRoute(nextRoutes, TO, to, fresh || ownRoute);
  const rest = Object.fromEntries(Object.entries(cfg).filter(([k]) => k !== "upstreams" && k !== "routes").map(([k, v]) => [k, renamedIn(v, rename, ids, TO)]));
  const upstreams = ups.filter((/** @type {any} */ u) => !ids.has(String(u.id)) && u.id !== TO).map((/** @type {any} */ u) => renamedIn(u, rename, ids, TO));
  // Grok Build / Cursor's in the place it had, else where Cursor's first was.
  const at = was ? ups.filter((/** @type {any} */ u) => !ids.has(String(u.id))).indexOf(was) : ups.filter((/** @type {any} */ u, /** @type {number} */ i) => i < ups.indexOf(moving[0]) && !ids.has(String(u.id))).length;
  upstreams.splice(Math.min(at, upstreams.length), 0, target);
  return { cfg: { ...rest, upstreams, routes: nextRoutes }, ids: [...ids], prefixes, to, on };
}

/**
 * The settings' move (`cursorConfigMoved`), once: done, the record says so and nothing is read again, so a connection to
 * Cursor's CLI made since stays. `config`: the store, whose settings it replaces and saves. What it moves is kept before
 * the save, so a record or a save that fails halfway leaves the next start what moved; a value of a Cursor connection
 * this secret.key cannot open holds the move until it can, as moving would lose it.
 * @param {{ dataDir: string, config: { get: () => any, set: (c: any) => void, save: () => void, unreadable?: () => string[] }, log?: (level: string, msg: string) => void }} o
 * @returns {CursorMoved}
 */
export function moveCursorConfig({ dataDir, config, log = () => {} }) {
  const moved = cursorMovedOf(dataDir);
  if (moved.config) return moved;
  const cfg = config.get();
  const lost = (config.unreadable?.() || []).filter((place) => cursorConnections(cfg).some((/** @type {any} */ u) => place.startsWith(`upstreams.${u.id}.`)));
  if (lost.length) {
    log("warn", `cursor moved: your Cursor connection waits to move onto Grok Build / Cursor: ${lost.join(", ")} cannot be opened with this secret.key, and moving it would lose it. It moves at a start where it opens`);
    return moved;
  }
  const r = cursorConfigMoved(cfg);
  const step = { ...moved, at: Date.now(), ids: r?.ids || moved.ids, prefixes: r?.prefixes || moved.prefixes, to: r?.to || moved.to };
  if (r) {
    keep(dataDir, step);
    config.set(r.cfg);
    config.save();
  }
  const said = r
    ? [
        `Cursor's CLI is Grok Build / Cursor now: your Cursor connection moved there${r.on ? "" : " (off, as it was)"}. Install Grok Build 2.0 on its card where it asks, and sign in there with your Cursor account`,
        "On a Cursor plan Grok Build offers each model at one effort and without fast (grok-4.7 at medium): an effort or -fast asked for is said as not applied",
      ]
    : [];
  const next = { ...step, config: true, said: [...moved.said, ...said] };
  keep(dataDir, next);
  for (const s of said) log("info", `cursor moved: ${s}`);
  return next;
}

/**
 * What renaming changed in a settings layer, as its write: each setting whose value changed, whole (a knob holds a map
 * whole: `flatten`), and those a renamed key took the place of, unset; null where nothing changed. The rest is never
 * written back, so a sealed value stays as the layer keeps it.
 * @param {any} settings @param {any} next @returns {{ patch: any, unset: string[] } | null}
 */
export function layerChange(settings, next) {
  if (next === settings) return null;
  const was = flatten(settings);
  const now = flatten(next);
  /** @type {Record<string, unknown>} */
  const set = {};
  for (const [k, v] of Object.entries(now)) if (JSON.stringify(was[k]) !== JSON.stringify(v)) set[k] = v;
  const unset = Object.keys(was).filter((k) => !(k in now));
  return Object.keys(set).length || unset.length ? { patch: unflatten(set), unset } : null;
}

/**
 * The rename of what the settings' move left for the chats and the cards: a name the settings as they stand send through
 * a route kept for Cursor's names (`listed: false`, to Grok Build / Cursor).
 * @param {CursorMoved} moved @param {any} cfg
 */
const keptRename = (moved, cfg) => renameOn(cfg, (r) => r.upstream === TO && r.listed === false, moved.prefixes, moved.to);

/**
 * The chats' and projects' own settings that name a model of a moved connection, by Grok Build / Cursor's names, once,
 * after the settings moved: each setting that changed alone (`layerChange`). `patch`: a chat's settings write
 * (memory's `patchSessionSettings`); `patchProject`: a project's (`patchProjectSettings`); `cfg`: the settings as they
 * stand.
 * @param {{ dataDir: string, archive: any, cfg: () => any, patch: (id: string, change: { patch: any, unset: string[] }) => { errors?: string[] }, patchProject: (id: string, change: { patch: any, unset: string[] }) => { errors?: string[] }, log?: (level: string, msg: string) => void }} o
 * @returns {CursorMoved}
 */
export function moveCursorChats({ dataDir, archive, cfg, patch, patchProject, log = () => {} }) {
  const moved = cursorMovedOf(dataDir);
  if (moved.chats || !moved.config) return moved;
  const ids = new Set(moved.ids);
  const rename = keptRename(moved, cfg());
  let chats = 0;
  let projects = 0;
  let failed = 0;
  /** @type {Set<string>} */
  const seen = new Set();
  /**
   * One layer renamed and written: counted as moved, or failed and said.
   * @param {"chat" | "project"} kind @param {string} id @param {any} settings
   * @param {(id: string, change: { patch: any, unset: string[] }) => { errors?: string[] } | undefined} write
   */
  const moveLayer = (kind, id, settings, write) => {
    if (seen.has(`${kind}:${id}`)) return;
    seen.add(`${kind}:${id}`);
    const change = layerChange(settings, renamedIn(settings, rename, ids, TO));
    if (!change) return;
    const r = write(id, change);
    if (r?.errors?.length) {
      log("warn", `cursor moved: ${kind} ${id} stays as it was (${r.errors.join("; ")})`);
      failed++;
    } else if (kind === "chat") chats++;
    else projects++;
  };
  for (const p of moved.prefixes) {
    for (const { id, settings } of archive.chainLayers({ has: `${p}/` })) moveLayer("chat", id, settings, patch);
    for (const { id, settings } of archive.projectLayers?.() || []) if (JSON.stringify(settings).includes(`${p}/`)) moveLayer("project", id, settings, patchProject);
  }
  const said = [
    ...(chats ? [chats === 1 ? "A chat on Cursor runs on Grok Build / Cursor now" : `${chats} chats on Cursor run on Grok Build / Cursor now`] : []),
    ...(projects ? [projects === 1 ? "A project's model is Grok Build / Cursor's now" : `${projects} projects' models are Grok Build / Cursor's now`] : []),
    ...(failed ? [`Not moved: ${failed === 1 ? "one chat's or project's settings" : `${failed} chats' or projects' settings`} could not be written (the log says why); their Cursor names still run on Grok Build / Cursor`] : []),
  ];
  const next = { ...moved, at: Date.now(), chats: true, said: [...moved.said, ...said] };
  keep(dataDir, next);
  for (const s of said) log(s.startsWith("Not moved") ? "warn" : "info", `cursor moved: ${s}`);
  return next;
}

/**
 * Library › Agents' cards that name a model of a moved connection, by Grok Build / Cursor's names, once, after the
 * settings moved. A card the store refuses is said and left as it was. `cfg`: the settings as they stand.
 * @param {{ dataDir: string, cards: { list: () => any[], update: (tag: string, update: any) => any }, cfg: () => any, log?: (level: string, msg: string) => void }} o
 * @returns {CursorMoved}
 */
export function moveCursorCards({ dataDir, cards, cfg, log = () => {} }) {
  const moved = cursorMovedOf(dataDir);
  if (moved.cards || !moved.config) return moved;
  const ids = new Set(moved.ids);
  const rename = keptRename(moved, cfg());
  let n = 0;
  /** @type {string[]} */
  const said = [];
  if (moved.prefixes.length)
    for (const card of cards.list()) {
      /** @type {Record<string, unknown>} */
      const update = {};
      for (const k of ["models", "efforts", "workers"]) {
        const next = renamedIn(card[k], rename, ids, TO);
        if (next !== card[k]) update[k] = next;
      }
      if (!Object.keys(update).length) continue;
      try {
        cards.update(card.tag, update);
        n++;
      } catch (/** @type {any} */ e) {
        if (!e?.status) throw e;
        said.push(`Not moved: ${card.name || card.tag}'s models: ${String(e?.message || e).replace(/\.$/, "")}`);
      }
    }
  if (n) said.unshift(n === 1 ? "An agent card's Cursor models are Grok Build / Cursor's now" : `${n} agent cards' Cursor models are Grok Build / Cursor's now`);
  const next = { ...moved, at: Date.now(), cards: true, said: [...moved.said, ...said] };
  keep(dataDir, next);
  for (const s of said) log(s.startsWith("Not moved") ? "warn" : "info", `cursor moved: ${s}`);
  return next;
}

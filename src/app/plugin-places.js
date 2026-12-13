// @ts-check
// Where a plugin is on (HarnessV4_SpacesPlugins_Plan B3, B5; the Designer's §6 E, "Turn on for: All chats · Work · A
// project…"): your defaults, a project's (a Space's) or a chat's `plugins.on`, each written through its layer's one
// writer, as Settings › MCP servers writes `plugins.mcp`. Turned on at a place, a plugin is on in every chat there unless
// a narrower layer turns it off — a Space of your own's in the projects it shows too (the owner's word of 10-26) —;
// turned off where a broader layer has it on, the place says so with `enabled: false`; its hooks are a switch of their
// own (PL-D3). Uninstalled, it is taken off your defaults, every project and every chat.
import { PLUGINS_ON, mergePluginsOn, pluginOnProblem } from "../services/session-settings.js";

/**
 * A place a plugin is turned on at, as the sheet names it.
 * @typedef {{ place: string, at: "global" | "project" | "session", projectId: string | null, chainId: string | null, label: string, cwd?: string, model?: string }} PluginPlace
 */
/**
 * A place a page lists where a setting is kept: your defaults (`all`), a Space of your own with how many projects it
 * shows, or a project with the Space it is in; an archived one says so.
 * @typedef {{ place: string, label: string, kind: "all" | "space" | "project", shows?: number, space?: string, archived?: boolean }} GridPlace
 */
/**
 * Where an entry stands at a place: `on` as its chats get it; `set` the place's own word (true on, false off, null
 * none: it inherits); `from` where it inherits it from, the narrowest place beneath that names it (`filament` for what
 * Filament turns on itself), null where none does; and what the merge adds (a plugin's `hooks`).
 * @typedef {{ on: boolean, set: boolean | null, from: string | null } & Record<string, unknown>} GridState
 */
/**
 * Every place, each entry's state at each by its key, and how many chats' own lists turn each on and off.
 * @typedef {{ places: GridPlace[], states: Record<string, Record<string, GridState>>, chats: Record<string, { on: number, off: number }> }} Grid
 */
/**
 * Where one entry stands at every place (the Where popover's): the places, its state at each by place, and how many
 * chats' own lists turn it on and off.
 * @typedef {{ places: GridPlace[], at: Record<string, GridState>, chats: { on: number, off: number } }} Where
 */

/** @param {number} status @param {string} message */
const refused = (status, message) => Object.assign(new Error(message), { status });

/**
 * Every place a page lists where a setting is kept (the Where popover, the owner's of 12-10), from one read of the
 * projects: your defaults, each Space of your own with how many projects it shows, then each project with the Space
 * above it. Each comes with the settings layers its chats read, broadest first, its own last, as the resolver stacks
 * them (`placesOf`): a Space's own chats read no Space above it.
 * @param {{ memory: any, config: { get: () => any }, ownName?: (projectId: string) => string | null }} deps
 * @param {{ open?: boolean }} [o]  credentials opened, for a list that is validated as the resolver reads it
 * @returns {{ place: GridPlace, chain: { place: string, at: "global" | "space" | "project", settings: any }[] }[]}
 */
export function everyPlace({ memory, config, ownName = () => null }, { open = false } = {}) {
  const a = memory?.archive;
  const heads = /** @type {{ id: string, cwd: string, name: string, archived: boolean, settings: any }[]} */ (a?.projectLayers?.({ open }) || []);
  const layerOf = new Map(heads.map((p) => [p.id, p.settings]));
  /** The Space of your own a project's chats read beneath it, as the resolver finds it. @type {Map<string, string | null>} */
  const above = new Map(heads.map((p) => {
    const s = a?.spaceOf?.(p.id) || null;
    return [p.id, s && s !== p.id ? s : null];
  }));
  const archived = (/** @type {{ archived: boolean }} */ p) => (p.archived ? { archived: true } : {});
  const all = { place: "all", at: /** @type {const} */ ("global"), settings: config.get()?.sessions?.defaults };
  const own = (/** @type {string} */ id) => ({ place: `project:${id}`, at: /** @type {const} */ ("project"), settings: layerOf.get(id) });
  /** @type {{ place: GridPlace, chain: { place: string, at: "global" | "space" | "project", settings: any }[] }[]} */
  const rows = [{ place: { place: "all", label: "all chats", kind: "all" }, chain: [all] }];
  for (const p of heads.filter((x) => ownName(x.id))) {
    const shows = heads.filter((x) => above.get(x.id) === p.id).length;
    rows.push({ place: { place: `project:${p.id}`, label: String(ownName(p.id)), kind: "space", shows, ...archived(p) }, chain: [all, own(p.id)] });
  }
  for (const p of heads.filter((x) => !ownName(x.id))) {
    const s = above.get(p.id) || null;
    const space = s && layerOf.has(s) ? [{ place: `project:${s}`, at: /** @type {const} */ ("space"), settings: layerOf.get(s) }] : [];
    rows.push({ place: { place: `project:${p.id}`, label: p.name || p.cwd || p.id, kind: "project", ...(space.length ? { space: `project:${s}` } : {}), ...archived(p) }, chain: [all, ...space, own(p.id)] });
  }
  return rows;
}

/**
 * The places a list setting is kept at — your defaults, a Space of your own, a project, a chat — each read and written
 * through its layer's one writer: `plugins.on` here, `skills.on` (app/skill-places.js) the same way.
 * @param {{ sessions: any, memory: any, config: { get: () => any }, ownName?: (projectId: string) => string | null }} deps
 *   `sessions`: each layer's one writer (`patchDefaults`, `patchProjectSettings`, `patchSettings`) and a chat's facts
 *   (`launchInfo`); `ownName`: a Space of your own's name where the project is one
 * @param {string} knob  the setting's dotted path
 * @param {string} via  who a chat's change is said to come from
 */
export function placeLayers({ sessions, memory, config, ownName = () => null }, knob, via) {
  const [head, tail] = knob.split(".");
  /** A layer's list, nested or dotted; none where it holds none. @param {any} layer @returns {any[]} */
  const listIn = (layer) => {
    const v = layer?.[head]?.[tail] ?? layer?.[knob];
    return Array.isArray(v) ? v : [];
  };
  const archive = () => {
    const a = memory?.archive;
    if (!a) throw refused(503, "no archive: a project's and a chat's settings are kept in it");
    return a;
  };

  /** The place a word names: `all`, `project:<id>` or `chat:<id>`. @param {unknown} place @returns {PluginPlace} */
  function placeOf(place) {
    const s = String(place ?? "").trim();
    if (s === "all") return { place: "all", at: "global", projectId: null, chainId: null, label: "all chats" };
    const m = /^(project|chat):(.+)$/.exec(s);
    if (!m) throw refused(400, "say the place: all, project:<id> or chat:<id>");
    if (m[1] === "project") {
      const p = archive().getProject(m[2]);
      if (!p) throw refused(404, "There is no such project.");
      return { place: `project:${p.id}`, at: "project", projectId: p.id, chainId: null, cwd: p.cwd, label: ownName(p.id) || p.name || p.cwd || p.id };
    }
    const info = sessions.launchInfo(m[2]);
    if (!info) throw refused(404, "There is no such chat.");
    return { place: `chat:${m[2]}`, at: "session", projectId: info.projectId || null, chainId: m[2], cwd: info.cwd, model: info.model, label: "this chat" };
  }

  /**
   * The lists a place reads, broadest first, its own last, each with the place it is: your defaults, the Space of
   * your own that shows the project (its plugins reach the projects it shows, the owner's word of 10-26), the
   * project's, the chat's. @param {PluginPlace} p @returns {{ place: string, list: any[] }[]}
   */
  function placesOf(p) {
    const out = [{ place: "all", list: listIn(config.get()?.sessions?.defaults) }];
    const project = p.at !== "global" && p.projectId && archive().getProject(p.projectId) ? p.projectId : null;
    const space = project ? archive().spaceOf?.(project) || null : null;
    if (space && space !== project) out.push({ place: `project:${space}`, list: listIn(archive().projectSettings(space)) });
    if (project) out.push({ place: `project:${project}`, list: listIn(archive().projectSettings(project)) });
    if (p.at === "session" && p.chainId) out.push({ place: p.place, list: listIn(archive().chainSettings(p.chainId)) });
    return out;
  }
  /** The lists alone, broadest first, its own last. @param {PluginPlace} p */
  const layersOf = (p) => placesOf(p).map((x) => x.list);

  /** A place's own list written through its one writer; none left, the layer inherits again. @param {PluginPlace} p @param {any[]} next */
  function write(p, next) {
    const change = next.length ? { patch: { [knob]: next } } : { unset: [knob] };
    if (p.at === "global") sessions.patchDefaults(change);
    else if (p.at === "project") sessions.patchProjectSettings(p.projectId, change);
    else sessions.patchSettings(p.chainId, change, { via });
  }

  /**
   * Every place a page lists, each layer read once (the Where popover, the owner's of 12-10): your defaults, each Space
   * of your own, each project, with where every entry stands at each and how many chats' own lists name it. A place's
   * lists are the ones its chats read, broadest first (`placesOf`), so what it says is what they get. `keyOf` names a
   * well-formed entry (null for one the merge skips), `merge` is the layers' own, `base` the lists beneath your
   * defaults (Filament's own skills), `extra` what a merged entry adds to its state (a plugin's hooks); `only` one key,
   * whose state is given at every place whether or not a layer names it, and no other's.
   * @param {{ keyOf: (e: any) => string | null, merge: (lists: (readonly any[])[]) => any[], base?: (readonly any[])[], extra?: (merged: any) => Record<string, unknown>, only?: string | null }} o
   * @returns {Grid}
   */
  function grid({ keyOf, merge, base = [], extra = () => ({}), only = null }) {
    const beneath = base.map((list) => ({ place: "filament", list }));
    const rows = everyPlace({ memory, config, ownName }).map((r) => ({ place: r.place, chain: [...beneath, ...r.chain.map((l) => ({ place: l.place, list: /** @type {readonly any[]} */ (listIn(l.settings)) }))] }));
    /** @type {Record<string, { on: number, off: number }>} */
    const chats = {};
    for (const c of memory?.archive?.chainLayers?.({ has: head }) || [])
      for (const e of listIn(c.settings)) {
        const k = keyOf(e);
        if (k && (only === null || k === only)) (chats[k] ||= { on: 0, off: 0 })[e.enabled === false ? "off" : "on"]++;
      }
    const keys = new Set(only === null ? Object.keys(chats) : [only]);
    if (only === null) for (const r of rows) for (const { list } of r.chain) for (const e of list) if (keyOf(e)) keys.add(/** @type {string} */ (keyOf(e)));
    /** @type {Record<string, Record<string, GridState>>} */
    const states = {};
    for (const r of rows) {
      const merged = new Map(merge(r.chain.map((x) => x.list)).map((x) => [keyOf(x), x]));
      const own = /** @type {{ place: string, list: readonly any[] }} */ (r.chain.at(-1));
      for (const k of keys) {
        const here = own.list.find((e) => keyOf(e) === k);
        let from = null;
        for (let i = r.chain.length - 2; !here && i >= 0 && !from; i--) if (r.chain[i].list.some((e) => keyOf(e) === k)) from = r.chain[i].place;
        (states[k] ||= {})[r.place.place] = { on: merged.has(k), set: here ? here.enabled !== false : null, from, ...extra(merged.get(k) || null) };
      }
    }
    return { places: rows.map((r) => r.place), states, chats };
  }

  /**
   * An entry taken off your defaults, every project and every chat that names it (a plugin uninstalled, a skill
   * removed): a chat's own word left behind would turn on again whatever comes back under that name (Hunter's find).
   * @param {(e: any) => boolean} names
   */
  function forget(names) {
    const drop = (/** @type {PluginPlace} */ p, /** @type {any[]} */ list) => {
      if (list.some(names)) write(p, list.filter((e) => !names(e)));
    };
    drop(placeOf("all"), listIn(config.get()?.sessions?.defaults));
    const a = memory?.archive;
    for (const pr of a?.projectLayers?.() || []) drop({ place: `project:${pr.id}`, at: "project", projectId: pr.id, chainId: null, label: "" }, listIn(pr.settings));
    for (const c of a?.chainLayers?.({ has: knob.split(".")[0] }) || []) drop({ place: `chat:${c.id}`, at: "session", projectId: null, chainId: c.id, label: "" }, listIn(c.settings));
  }

  return { placeOf, placesOf, layersOf, write, grid, forget };
}

/**
 * @param {{ sessions: any, memory: any, config: { get: () => any }, ownName?: (projectId: string) => string | null }} deps
 *   as `placeLayers` takes them
 */
export function createPluginPlaces(deps) {
  const { placeOf, placesOf, layersOf, write, grid, forget } = placeLayers(deps, PLUGINS_ON, "Plugins");
  /** The grid's word for plugins: each by its id, with its hooks as they run. */
  const byId = { keyOf: (/** @type {any} */ e) => (pluginOnProblem(e) ? null : e.id), merge: mergePluginsOn, extra: (/** @type {any} */ m) => ({ hooks: !!m?.hooks }) };

  const api = {
    /**
     * A plugin turned on or off at a place, its hooks switched there: the place's own entry is what makes the
     * difference from the layers beneath it, and goes where it makes none; `on: null` takes the place's own word back,
     * to what it inherits. Its hooks, unsaid, stay as they run there: where it is on, as now; turned on, as beneath
     * (the owner's of 12-10: turning a plugin on somewhere new never stops hooks that ran there). → where it stands at
     * that place now.
     * @param {string} id @param {{ place: unknown, on: unknown, hooks?: unknown }} o
     */
    turn(id, { place, on, hooks }) {
      if (on !== null && typeof on !== "boolean") throw refused(400, "say on: true, false, or null for what it inherits");
      if (hooks != null && typeof hooks !== "boolean") throw refused(400, "hooks is true or false");
      const p = placeOf(place);
      const layers = layersOf(p);
      const own = layers.pop() || [];
      const rest = own.filter((e) => e?.id !== id);
      if (on === null) {
        write(p, rest);
        return api.at(id, p.place);
      }
      const beneath = mergePluginsOn(layers).find((x) => x.id === id) || null;
      const now = mergePluginsOn([...layers, own]).find((x) => x.id === id) || null;
      // Off beneath by a broader place's word (a project that turned it off under its Space): turning it on here says
      // so, since an entry that only names it keeps what is beneath.
      const offBeneath = !beneath && layers.some((l) => l.some((e) => e?.id === id));
      const wantHooks = on && (typeof hooks === "boolean" ? hooks : now ? now.hooks : !!beneath?.hooks);
      /** @type {any} */
      let entry = null;
      if (on) entry = beneath && beneath.hooks === wantHooks ? null : { id, ...(offBeneath ? { enabled: true } : {}), ...(wantHooks ? { hooks: true } : beneath?.hooks ? { hooks: false } : {}) };
      else entry = beneath ? { id, enabled: false } : null;
      write(p, entry ? [...rest, entry] : rest);
      return api.at(id, p.place);
    },

    /** The plugins on at a place, as its chats get them: what the place's Connectors list shows the servers of. @param {unknown} place */
    onAt(place) {
      return mergePluginsOn(layersOf(placeOf(place)));
    },

    /** Where a plugin stands at a place: on or not, its hooks, and whether the place itself says so. @param {string} id @param {unknown} place */
    at(id, place) {
      const p = placeOf(place);
      const layers = layersOf(p);
      const now = mergePluginsOn(layers).find((x) => x.id === id) || null;
      const own = (layers.at(-1) || []).some((e) => e?.id === id);
      return { place: p.place, label: p.label, on: !!now, hooks: !!now?.hooks, here: own };
    },

    /** The project and working folder a connector reads here. @param {unknown} place */
    contextOf(place) {
      const p = placeOf(place);
      return { project: p.projectId, cwd: p.cwd || "", ...(p.model ? { model: p.model } : {}) };
    },

    /**
     * The narrowest place, of those a chat at `place` reads, whose own list turns the plugin on — where its values are
     * set for it (Finish setup… on a chat's row, the Designer's of 10-26); null where it is not on there.
     * @param {string} id @param {unknown} place
     */
    placeOn(id, place) {
      const layers = placesOf(placeOf(place));
      for (let i = layers.length - 1; i >= 0; i--) {
        const e = layers[i].list.find((x) => x?.id === id);
        if (e) return e.enabled === false ? null : layers[i].place;
      }
      return null;
    },

    /**
     * Where a plugin stands at every place, each layer read once (`grid`), its `hooks` at each as they run there: the
     * Where popover's.
     * @param {string} id
     * @returns {Where}
     */
    where(id) {
      const g = grid({ ...byId, only: id });
      return { places: g.places, at: g.states[id], chats: g.chats[id] || { on: 0, off: 0 } };
    },

    /**
     * Where each plugin is turned on or off — your defaults, each Space and each project whose own layer says so —, by
     * its id, with its hooks as they run there, and how many chats' own lists turn it on and off; each layer read once
     * for every plugin.
     * @returns {{ on: Record<string, { place: string, label: string, kind: GridPlace["kind"], on: boolean, hooks: boolean }[]>, chats: Record<string, { on: number, off: number }> }}
     */
    everywhere() {
      const g = grid(byId);
      /** @type {Record<string, { place: string, label: string, kind: GridPlace["kind"], on: boolean, hooks: boolean }[]>} */
      const on = {};
      for (const [id, at] of Object.entries(g.states))
        for (const p of g.places) {
          const s = at[p.place];
          if (s && s.set !== null) (on[id] ||= []).push({ place: p.place, label: p.label, kind: p.kind, on: s.set, hooks: s.on && s.hooks === true });
        }
      return { on, chats: g.chats };
    },

    /** An uninstalled plugin taken off your defaults and every project that names it. @param {string} id */
    forget(id) {
      forget((e) => e?.id === id);
    },
  };
  return api;
}

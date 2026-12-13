// @ts-check
// The connectors' picker (the owner's word of 10-26: "some well know connectors like github, linear … should be easy
// like Claude code to add … maybe sync with claude code or codex"; the Designer's of 10-26): the plugins the
// marketplaces Filament already reads list (app/plugin-sources.js) — Claude Code's first, then Codex's, then those added —
// that bring an MCP server, one row per service, found by name. Nothing here is kept by hand: what a plugin brings is
// read in its marketplace's folder where it stands there, or looked at in its repository in the background — its JSON
// files alone (app/plugins.js `look`) — and kept in `plugins/looks.json` by its source and commit, or until its
// marketplace moves where it names no commit. Add installs it as the Plugins page does and turns it on at the place,
// its hooks off; what it still needs there — a token, a sign-in — is the sheet's next step. Get plugins' cards (Product's
// Library redesign of 12-10) read the same looks, a repository's not kept yet looked at in the background, the page shown
// before the rest (the owner's of 12-10: Anthropic's directory's cards, which the picker never reads, said nothing of
// what they bring): each says the plugin installed that it is and what it brings.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { safeEnv } from "../adapters/tools/hands.js";
import { launcherFiles, launcherName, pluginLaunch } from "../adapters/tools/plugin-launch.js";
import { sourceKey } from "../core/plugins.js";
import { DIRECTORY_MARKET } from "./plugin-sources.js";

/** How many looks run at once; how long a look without a commit, or one that failed, is trusted; the most kept. */
const LOOKS_AT_ONCE = 4;
const HEAD_LOOK_MS = 7 * 24 * 3600_000;
const FAILED_LOOK_MS = 3600_000;
const LOOKS_KEPT = 3000;
/** A kept look includes each connector's declared default. */
const LOOKS_VERSION = 3;
/** How long a look in a folder of this computer is trusted before it is read again. */
const FOLDER_LOOK_MS = 60_000;
/** How many plugins a search names that are not read yet the picker shows. */
const PENDING_SHOWN = 12;

/** @param {unknown} e */
const said = (e) => String(/** @type {any} */ (e)?.message || e);
/** @param {number} status @param {string} message */
const refused = (status, message) => Object.assign(new Error(message), { status });

/**
 * One connector the picker offers: its marketplace (`from` its id, `market` its name in words, `marketFrom` whose it
 * is), its plugin's name and words, the apps here that have it, the plugin installed in Filament that is it (null for
 * none), where that is on for the place (`here`, `all` from your defaults, null), its servers — where each connects or
 * what it runs, and the values it needs —, and what else the plugin brings.
 * @typedef {{ from: string, market: string, marketFrom: "claude" | "codex" | "added", name: string, title: string, line: string,
 *   installedIn: string[], plugin: string | null, on: "here" | "all" | null, onIn?: string,
 *   servers: { name: string, remote: boolean, host: string, runs: string, program: string, missing: boolean, readiness?: import("../adapters/tools/plugin-launch.js").Readiness }[], needs: string[],
 *   more: { skills: number, hooks: number, commands: number, agents: number } }} ConnectorRow
 */

/**
 * A plugin a search names whose connectors are not known yet: its marketplace's words, and whether it is still read
 * (`reading`) or could not be (`failed`, `why`).
 * @typedef {{ from: string, market: string, marketFrom: "claude" | "codex" | "added", name: string, title: string, line: string,
 *   state: "reading" | "failed", why?: string }} PendingRow
 */

/** @typedef {import("./plugins.js").PluginLook} PluginLook */

/**
 * What a plugin brings, by how many of each part, for Get plugins' cards: its MCP servers, language servers, skills,
 * the hooks Filament runs, commands and agents.
 * @typedef {{ servers: number, lsp: number, skills: number, hooks: number, commands: number, agents: number }} PluginBrings
 */

/**
 * A plugin to read a card of: how its folder is read (`kind`, Claude's format or Codex's) and where its marketplace
 * stands (`updated`, which a look without a commit is kept by), the id it has installed, and its entry.
 * @typedef {{ kind: "claude" | "codex", updated: string, id: string, entry: import("../core/plugins.js").MarketEntry }} CardOf
 */

/** Where a marketplace's plugins are read: Claude's format or Codex's. @param {{ id: string }} market @returns {"claude" | "codex"} */
const kindOf = (market) => (market.id.startsWith("codex/") ? "codex" : "claude");

/**
 * A server's address's host: a `${NAME:-default}` in it read as its default; "" where a value you give makes the host
 * (`${SOURCEGRAPH_ENDPOINT}/.api/mcp`).
 * @param {string} url
 */
export function hostOf(url) {
  try {
    const host = new URL(String(url).replace(/\$\{[A-Za-z_][\w.]*:-([^}]*)\}/g, "$1").replace(/\$\{[^}]*\}/g, "value.invalid")).host;
    return host.includes("value.invalid") ? "" : host;
  } catch {
    return "";
  }
}

/** What a look's server runs or connects to, in a line, 200 characters at most. @param {Record<string, any>} spec */
const runsOf = (spec) => {
  const line = spec.url ? String(spec.url) : [spec.command, ...(Array.isArray(spec.args) ? spec.args : [])].filter(Boolean).join(" ");
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

/** A program by the name a person knows it, where that is not its own (the Designer's of 10-26). @type {Record<string, string>} */
const PROGRAM_NAMES = { npx: "Node.js", node: "Node.js", uvx: "uv", uv: "uv", bun: "Bun", bunx: "Bun", docker: "Docker", php: "PHP", python: "Python", python3: "Python", py: "Python" };

/**
 * Show the installed connector's check where available. Otherwise check only what the source makes known here.
 * @param {Record<string, any>} spec @param {Parameters<typeof pluginLaunch>[1]} options
 * @param {import("../adapters/tools/plugin-launch.js").Readiness | null} [installed]  null means checked and ready
 */
export function programOf(spec, options, installed) {
  if (!spec.command || spec.url) return { program: "", missing: false };
  const base = launcherName(spec.command).replace(/\.(exe|cmd|bat|com)$/i, "");
  const readiness = installed === undefined ? pluginLaunch(spec, { ...options, preview: true }).readiness : installed;
  return { program: PROGRAM_NAMES[base.toLowerCase()] || base, missing: readiness?.kind === "launcher", ...(readiness ? { readiness } : {}) };
}

/**
 * The picker's list and its Add; Get plugins' pages and what is found, with their cards.
 * @param {{ dataDir: string,
 *   sources: { allEntries: () => { markets: import("./plugin-sources.js").MarketView[], entries: { market: import("./plugin-sources.js").MarketView, entry: import("../core/plugins.js").MarketEntry, installedIn: string[] }[] },
 *     entry: (id: string, name: string) => { market: { id: string, name: string, title: string }, entry: import("../core/plugins.js").MarketEntry }, add: (input: unknown) => Promise<any>,
 *     entries: (id: string, o?: { q?: string, limit?: number, offset?: number }) => { market: { id: string, name: string, updated: string }, total: number, plugins: any[] },
 *     found: () => { claude: { installed: (import("./plugin-sources.js").InstalledView & { addFrom: string })[] }, codex: { installed: (import("./plugin-sources.js").InstalledView & { addFrom: string })[] } } },
 *   plugins: { look: (entry: import("../core/plugins.js").MarketEntry, kind: "claude" | "codex") => Promise<PluginLook>, list: () => any[], get: (id: string) => any,
 *     install: (o: { from: string, name: string }) => Promise<any>, setupAt: (id: string, place: unknown, project?: string | null, server?: string, context?: { cwd?: string, model?: string }) => { on: Set<string>, needs: import("../core/plugin-parts.js").UserValue[], readiness?: Map<string, import("../adapters/tools/plugin-launch.js").Readiness | null> } },
 *   places: { turn: (id: string, o: { place: unknown, on: unknown, hooks?: unknown }) => any,
 *     at: (id: string, place: unknown) => { place: string, label: string, on: boolean, here: boolean }, contextOf?: (place: unknown) => { project: string | null, cwd: string, model?: string },
 *     placeOn?: (id: string, place: unknown) => string | null },
 *   env?: Record<string, string | undefined>, now?: () => number, log?: (level: string, msg: string) => void, atOnce?: number }} o
 */
export function createConnectorCatalogue({ dataDir, sources, plugins, places, env = process.env, now = Date.now, log = () => {}, atOnce = LOOKS_AT_ONCE }) {
  const file = join(dataDir, "plugins", "looks.json");
  /** @type {Record<string, { at: number, look?: PluginLook, error?: string }>} */
  let kept = {};
  try {
    const doc = JSON.parse(readFileSync(file, "utf8"));
    if (doc?.version === LOOKS_VERSION && doc.looks && typeof doc.looks === "object" && !Array.isArray(doc.looks)) kept = doc.looks;
  } catch {
    // None kept yet, or a file that is not JSON: looked at again.
  }
  /** Looks in folders of this computer, read again after a minute. @type {Map<string, { at: number, look: PluginLook | null, error: string }>} */
  const folders = new Map();
  /** Looks waiting or under way, by key. @type {Map<string, () => Promise<void>>} */
  const waiting = new Map();
  const running = new Set();
  /** @type {ReturnType<typeof setTimeout> | null} */
  let writeSoon = null;

  function write() {
    writeSoon = null;
    const keys = Object.keys(kept);
    if (keys.length > LOOKS_KEPT) for (const k of keys.sort((a, b) => kept[a].at - kept[b].at).slice(0, keys.length - LOOKS_KEPT)) delete kept[k];
    try {
      mkdirSync(join(dataDir, "plugins"), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify({ version: LOOKS_VERSION, looks: kept }), { flush: true });
      renameSync(`${file}.tmp`, file);
    } catch (e) {
      log("warn", `connectors: the looks at plugins were not kept (${said(e).slice(0, 160)})`);
    }
  }
  const keepSoon = () => {
    if (writeSoon) return;
    writeSoon = setTimeout(write, 500);
    writeSoon.unref?.();
  };

  /** A repository's plugin's key: its source and folder, at its commit — or at its branch as its marketplace stands (`updated`). @param {string} updated @param {import("../core/plugins.js").PluginSource} s */
  const keyOf = (updated, s) => {
    const g = /** @type {any} */ (s);
    return `${sourceKey(s)}#${g.path || ""}@${g.sha || `${g.ref || "HEAD"}~${updated}`}`;
  };

  /** Whether a kept look still holds. @param {{ at: number, look?: PluginLook, error?: string }} k @param {import("../core/plugins.js").PluginSource} s */
  const fresh = (k, s) => (k.error ? now() - k.at < FAILED_LOOK_MS : /** @type {any} */ (s).sha ? true : now() - k.at < HEAD_LOOK_MS);

  function pump() {
    while (running.size < atOnce && waiting.size) {
      const [key, job] = /** @type {[string, () => Promise<void>]} */ (waiting.entries().next().value);
      waiting.delete(key);
      running.add(key);
      void job().finally(() => {
        running.delete(key);
        pump();
      });
    }
  }

  /**
   * The looks queued by these keys read before the rest, in this order: what is asked for now — the plugins a search
   * names, the cards of the page shown — is read in seconds, not after the hundreds queued before it.
   * @param {string[]} keys
   */
  function readFirst(keys) {
    const ahead = keys.filter((k) => waiting.has(k));
    if (!ahead.length) return;
    const jobs = new Map(waiting);
    waiting.clear();
    for (const k of ahead) waiting.set(k, /** @type {() => Promise<void>} */ (jobs.get(k)));
    for (const [k, job] of jobs) if (!waiting.has(k)) waiting.set(k, job);
  }

  /**
   * A repository's plugin's look: kept, or queued — null while it is read, or the one kept before while an old one
   * is read again.
   * @param {{ kind: "claude" | "codex", updated: string, entry: import("../core/plugins.js").MarketEntry }} e
   * @returns {{ look: PluginLook | null, error: string, reading: boolean }}
   */
  function lookOf({ kind, updated, entry }) {
    const s = entry.source;
    if (s.kind !== "github" && s.kind !== "git") return { look: null, error: "Filament does not fetch it", reading: false };
    const key = keyOf(updated, s);
    const k = kept[key];
    if (k && fresh(k, s)) return { look: k.look || null, error: k.error || "", reading: false };
    if (!waiting.has(key) && !running.has(key))
      waiting.set(key, async () => {
        try {
          kept[key] = { at: now(), look: await plugins.look(entry, kind) };
        } catch (e) {
          kept[key] = { at: now(), error: said(e).slice(0, 240) };
        }
        keepSoon();
      });
    return { look: k?.look || null, error: "", reading: true };
  }

  /**
   * The looks in folders read first, so one list has them all: each in its format (`kind`), kept by its folder and where
   * its marketplace stands (`updated`).
   * @param {{ kind: "claude" | "codex", updated: string, entry: import("../core/plugins.js").MarketEntry }[]} entries
   */
  async function readFolders(entries) {
    await Promise.all(entries.filter((e) => e.entry.source.kind === "path").map(async ({ kind, updated, entry }) => {
      const s = /** @type {{ kind: "path", path: string }} */ (entry.source);
      const key = `${s.path}@${updated}`;
      const had = folders.get(key);
      if (had && now() - had.at < FOLDER_LOOK_MS && (had.look || had.error)) return;
      try {
        folders.set(key, { at: now(), look: await plugins.look(entry, kind), error: "" });
      } catch (e) {
        folders.set(key, { at: now(), look: null, error: said(e).slice(0, 240) });
      }
    }));
  }

  /**
   * The plugins installed in Filament, by id; by name for one with a connector installed from another source
   * (`byName`), and for any (`named`).
   */
  function installedNow() {
    /** @type {any[]} */
    let list = [];
    try {
      list = plugins.list();
    } catch (e) {
      log("warn", `connectors: the plugins installed could not be read (${said(e).slice(0, 160)})`);
    }
    const ids = new Set(list.map((p) => String(p.id)));
    /** @type {Map<string, string>} */
    const byName = new Map();
    /** @type {Map<string, string>} */
    const named = new Map();
    for (const p of list) {
      if (!named.has(p.name)) named.set(String(p.name), String(p.id));
      if (p.parts?.servers?.length && !byName.has(p.name)) byName.set(String(p.name), String(p.id));
    }
    return { ids, byName, named };
  }

  /**
   * Get plugins' cards: for each plugin, the plugin installed in Filament that it is — its own id, else one of its name
   * from another source, so Add… does not install it twice — and what it brings: a folder's read where it stands, a
   * repository's as it is kept, else looked at in the background as the picker's are, these before the rest, the card
   * saying so (`reading`) until its look is in; null where it cannot be read.
   * @param {CardOf[]} list @returns {Promise<{ installed: string, brings: PluginBrings | null, reading?: true }[]>}
   */
  async function cards(list) {
    await readFolders(list);
    const inst = installedNow();
    /** @type {string[]} */
    const first = [];
    const got = list.map(({ kind, updated, id, entry }) => {
      const s = entry.source;
      /** @type {PluginLook | null | undefined} */
      let look = null;
      let reading = false;
      if (s.kind === "path") look = folders.get(`${s.path}@${updated}`)?.look;
      else if (s.kind === "github" || s.kind === "git") {
        ({ look, reading } = lookOf({ kind, updated, entry }));
        if (reading) first.push(keyOf(updated, s));
      }
      return {
        installed: inst.ids.has(id) ? id : inst.named.get(entry.name) || "",
        brings: look ? { servers: look.servers.length, lsp: look.lsp, skills: look.skills, hooks: look.hooks, commands: look.commands, agents: look.agents } : null,
        ...(reading ? { reading: /** @type {const} */ (true) } : {}),
      };
    });
    readFirst(first);
    pump();
    return got;
  }

  /**
   * Where a plugin is on for the place: `here`, `all` (beneath it, seen from a project), or null; `onIn`, the Space of
   * your own above the project, by its name, where it is on from there.
   * @param {string} id @param {string} place @returns {{ on: "here" | "all" | null, onIn?: string }}
   */
  function onFor(id, place) {
    try {
      const at = places.at(id, place);
      if (!at.on) return { on: null };
      if (at.here || place === "all") return { on: "here" };
      const from = places.placeOn?.(id, place) || "all";
      return from === "all" ? { on: "all" } : { on: "all", onIn: places.at(id, from).label };
    } catch {
      return { on: null };
    }
  }

  const api = {
    /**
     * The connectors the marketplaces list, for the picker, found by `q`: each with where it is on for the place; how
     * many each marketplace's owner offers; how many plugins are still being read of those read from a repository
     * (`reading` of `readable`); the plugins `q` names that are not read yet or could not be (`pending`); and whether
     * there is any marketplace at all.
     * @param {{ q?: string, place?: string }} [o]
     */
    async list({ q = "", place = "all" } = {}) {
      const { markets, entries } = sources.allEntries();
      await readFolders(entries.map((e) => ({ kind: kindOf(e.market), updated: e.market.updated, entry: e.entry })));
      const inst = installedNow();
      const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
      const check = { env: safeEnv({ env }), isFile: launcherFiles() };
      let context;
      /** @type {ConnectorRow[]} */
      const rows = [];
      /** The plugins the search names whose connectors are not known yet — still read, or not readable (the owner's of
       *  10-31: "users might end up mistaking that connector doesn't exist"): a plugin's name and words are its
       *  marketplace's, known before its repository is read. @type {PendingRow[]} */
      const later = [];
      /** The queued looks of those still read, each by its row: read before the rest, as the rows are ranked. @type {Map<string, PendingRow>} */
      const wanted = new Map();
      const seen = new Set();
      let reading = 0;
      let readable = 0;
      let failed = 0;
      for (const e of entries) {
        const s = e.entry.source;
        let look = null;
        /** @type {"reading" | "failed" | ""} */
        let state = "";
        let why = "";
        if (s.kind === "path") {
          const had = folders.get(`${s.path}@${e.market.updated}`);
          look = had?.look || null;
          if (!look && had?.error) {
            failed++;
            state = "failed";
            why = had.error;
          }
        } else {
          if (s.kind === "github" || s.kind === "git") readable++;
          const got = lookOf({ kind: kindOf(e.market), updated: e.market.updated, entry: e.entry });
          look = got.look;
          if (!look && got.reading) {
            reading++;
            state = "reading";
          }
          if (!look && got.error && s.kind !== "unknown") {
            failed++;
            state = "failed";
            why = got.error;
          }
        }
        if (!look && state && words.length && words.every((w) => `${e.entry.name} ${e.entry.title} ${e.entry.description}`.toLowerCase().includes(w))) {
          /** @type {PendingRow} */
          const row = { from: e.market.id, market: e.market.title || e.market.name, marketFrom: e.market.from, name: e.entry.name, title: e.entry.title || e.entry.name, line: e.entry.description, state, ...(why ? { why } : {}) };
          later.push(row);
          if (state === "reading") wanted.set(keyOf(e.market.updated, s), row);
        }
        if (!look || !look.servers.length) continue;
        // Its name to show: the manifest's own where it gives one, else its marketplace's ("GitHub").
        const title = look.title && look.title.toLowerCase() !== e.entry.name.toLowerCase() ? look.title : e.entry.title || e.entry.name;
        // One row per service: a second plugin of the same name, or of the same name to show, is left out.
        if (seen.has(e.entry.name) || seen.has(`title:${title.toLowerCase()}`)) continue;
        seen.add(e.entry.name);
        seen.add(`title:${title.toLowerCase()}`);
        const id = `${e.entry.name}@${e.market.name}`;
        const plugin = inst.ids.has(id) ? id : inst.byName.get(e.entry.name) || null;
        let needs = look.asks.filter((a) => a.required && a.default == null && !(a.env && env[a.key]));
        let installed;
        if (plugin) {
          try {
            context ??= places.contextOf?.(place);
            installed = plugins.setupAt(plugin, place, context?.project, "", context);
            needs = installed.needs;
          } catch {
            // Its record is gone between two reads: what its look says.
          }
        }
        rows.push({
          from: e.market.id,
          market: e.market.title || e.market.name,
          marketFrom: e.market.from,
          name: e.entry.name,
          title,
          line: e.entry.description || look.description,
          installedIn: e.installedIn,
          plugin,
          ...(plugin ? onFor(plugin, place) : { on: null }),
          servers: look.servers.map((x) => ({
            name: x.name, ...(x.spec.enabled === false ? { enabled: false } : {}), remote: !!x.spec.url,
            host: x.spec.url ? hostOf(String(x.spec.url)) : "", runs: runsOf(x.spec),
            ...programOf(x.spec, { ...check, desktop: x.desktop, root: s.kind === "path" ? s.path : "" }, plugin === id ? installed?.readiness?.get(x.name) : undefined),
          })),
          needs: needs.map((a) => a.title),
          more: { skills: look.skills, hooks: look.hooks, commands: look.commands, agents: look.agents },
        });
      }
      const first = words[0] || "";
      const rank = (/** @type {{ name: string, title: string }} */ r) => (first && (r.name.toLowerCase().startsWith(first) || r.title.toLowerCase().startsWith(first)) ? 0 : 1);
      const byRank = (/** @type {{ name: string, title: string }} */ a, /** @type {{ name: string, title: string }} */ b) => rank(a) - rank(b) || a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
      // One row a name, none for a service a row has; the first few. Those still read go to the head of the queue in the
      // order their rows stand, so the plugin you look for is read in seconds, not after the hundreds before it.
      const pending = later.filter((p, i) => !seen.has(p.name) && later.findIndex((x) => x.name === p.name) === i).sort(byRank).slice(0, PENDING_SHOWN);
      if (String(q).trim().length >= 2) readFirst([...wanted.keys()].sort((a, b) => byRank(/** @type {PendingRow} */ (wanted.get(a)), /** @type {PendingRow} */ (wanted.get(b)))));
      pump();
      const counts = { claude: 0, codex: 0, added: 0 };
      for (const r of rows) counts[r.marketFrom]++;
      const hay = (/** @type {ConnectorRow} */ r) => `${r.name} ${r.title} ${r.line} ${r.servers.map((x) => x.host).join(" ")}`.toLowerCase();
      const found = rows.filter((r) => words.every((w) => hay(r).includes(w)));
      found.sort(byRank);
      return { none: !markets.length, markets: markets.map((m) => ({ id: m.id, from: m.from, title: m.title || m.name })), counts, reading, readable, failed, total: rows.length, connectors: found, pending };
    },

    /**
     * A connector added at a place: its plugin installed where it is not yet — as the Plugins page installs it, at its
     * commit — and turned on there, its hooks off. → the setup step: its servers and what they still need there.
     * @param {{ from: string, name: string, place: string }} o
     */
    async add({ from, name, place }) {
      const { market, entry } = sources.entry(String(from || ""), String(name || ""));
      const inst = installedNow();
      const own = `${entry.name}@${market.name}`;
      let id = inst.ids.has(own) ? own : inst.byName.get(entry.name) || "";
      if (!id) id = String((await plugins.install({ from: String(from), name: String(name) })).id);
      places.turn(id, { place, on: true, hooks: false });
      log("info", `connectors: ${id} turned on for ${place}`);
      return api.setup(id, place);
    },

    /**
     * What a connector's plugin needs at a place before it works: its servers — the name each has in Filament, where it
     * connects or what it runs — and the values none of the places sets.
     * @param {string} id @param {string} place @param {string} [server]
     */
    setup(id, place, server = "") {
      const p = plugins.get(id);
      const at = places.at(id, place);
      const context = places.contextOf?.(place);
      const setup = plugins.setupAt(id, place, context?.project, server, context);
      return {
        plugin: id,
        title: p.title,
        place: at.place,
        label: at.label,
        on: at.on,
        servers: (p.parts?.servers || []).filter((/** @type {any} */ s) => setup.on.has(s.as)).map((/** @type {any} */ s) => {
          const readiness = setup.readiness?.get(s.name);
          return { name: s.as, remote: !!s.remote, host: s.remote ? hostOf(s.runs) : "", runs: s.runs, program: "", missing: readiness?.kind === "launcher", ...(readiness ? { readiness } : {}) };
        }),
        needs: setup.needs,
      };
    },

    /**
     * A page of a source's plugins for Get plugins (the sources' `entries`), each with its card (`cards`), and how many
     * of them are still read (`reading`): asked for again, the page has what came in.
     * @param {string} id @param {{ q?: string, limit?: number, offset?: number }} [o]
     */
    async entries(id, o = {}) {
      const page = sources.entries(id, o);
      const m = page.market;
      const got = await cards(page.plugins.map((/** @type {any} */ entry) => ({ kind: kindOf(m), updated: m.updated, id: `${entry.name}@${m.name}`, entry })));
      return { ...page, reading: got.filter((c) => c.reading).length, plugins: page.plugins.map((/** @type {any} */ p, /** @type {number} */ i) => ({ ...p, ...got[i] })) };
    },

    /**
     * Everything found for Get plugins (the sources' `found`), each plugin Claude Code, Claude Desktop or Codex has with
     * its card (`cards`): what it brings read in the folder the app keeps it in, and the id it has installed here — of
     * Anthropic's directory where Add… installs it from there, else of its own marketplace.
     */
    async found() {
      const f = sources.found();
      /** @param {import("./plugin-sources.js").InstalledView & { addFrom: string }} p @returns {CardOf} */
      const cardOf = (p) => ({
        kind: p.from === "codex" ? "codex" : "claude",
        updated: "",
        id: `${p.name}@${p.addFrom === "directory" ? DIRECTORY_MARKET : p.marketplace}`,
        entry: { name: p.name, title: p.title, description: p.description, version: p.version, category: "", author: "", homepage: "", source: p.path ? { kind: "path", path: p.path } : { kind: "unknown", said: "no folder" } },
      });
      const [claude, codex] = await Promise.all([cards(f.claude.installed.map(cardOf)), cards(f.codex.installed.map(cardOf))]);
      return {
        ...f,
        claude: { ...f.claude, installed: f.claude.installed.map((p, i) => ({ ...p, ...claude[i] })) },
        codex: { ...f.codex, installed: f.codex.installed.map((p, i) => ({ ...p, ...codex[i] })) },
      };
    },

    /** With no marketplace on this computer: Anthropic's, the one Claude Code uses, added from its GitHub repository. */
    async fetchAnthropic() {
      return sources.add("anthropics/claude-plugins-official");
    },

    /** The looks waiting and under way (for tests). */
    busy() {
      return waiting.size + running.size;
    },
  };
  return api;
}

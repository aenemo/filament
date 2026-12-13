// @ts-check
// Settings › MCP servers, the server half (HarnessV4_Settings_Plan HS-1): your servers in one place, for all chats, a
// project or one chat (HS-D6). Each answer is the list as that place resolves it — the layers beneath added up by
// name (HS-D7), each server with the layer it comes from, whether it is on, and its last test — with every credential
// as the placeholder (HS-D8). Each write changes one entry of one layer against the layer as stored at that moment,
// through that layer's one writer, so two windows never lose each other's servers (HC-25). Test connects, lists the
// tools and closes (HS-D9); its answer is kept in memory for the page's dot until Filament stops. Import from other
// apps (HS-6, HS-D75) reads Claude Desktop's, Cursor's and Codex's files when asked, and again on Save: what it found
// reaches the page masked, and the picks are written from the files themselves.
import { homedir } from "node:os";
import { readFile } from "node:fs/promises";
import { launcherName } from "../../adapters/tools/plugin-launch.js";
import { connectMcp, reachKey, specKey, stdioProblem } from "../../adapters/tools/mcp-client.js";
import { ACCOUNT_RE, MAIN_ACCOUNT, accountOf, accountWords, addressOf } from "../../core/oauth.js";
import { flatten, mergePluginsOn, PLUGINS_ON, mcpEntryProblem, mcpServerProblem, validateLayer, MCP_CLOCKS_MOST } from "../../services/session-settings.js";
import { LOADS, MCP_KNOB, NOTE_MAX, isPick, isSwitch, loadOf, maskEntry, mergeServers, noteOf, restoreList, serversOn, specOf, withAccount, withNote } from "../../services/mcp-servers.js";
import { foundIn, foundSources, nameFrom, sameKey } from "./mcp-found.js";
import { pluginSearchEnv } from "../agent-plugins.js";
import { everyPlace } from "../plugin-places.js";
import { refusal } from "./service.js";

/** @typedef {import("../../services/mcp-servers.js").Layer} Layer */
/** @typedef {import("../../services/mcp-servers.js").MergedServer} MergedServer */
/**
 * Where a list is read or written: your defaults (`all`), a project's layer, or a chat's own, with the folder a test
 * starts a server in and the words the page says it in (`label`: a project by its name alone, as every page says it).
 * @typedef {{ scope: string, at: Layer, projectId: string | null, chainId: string | null, cwd: string, model?: string, label: string }} Place
 */
/**
 * A test's answer: the tools (`readOnly` where the server vouches it only reads), or what failed in words. `signIn`: the server asks for a sign-in Filament does not hold (HC-142).
 * @typedef {{ ok: boolean, at: number, words: string, tools?: { name: string, readOnly: boolean }[], output?: string, signIn?: boolean }} TestResult
 */

/** The stored list of one layer, nested or dotted; [] when it holds none. @param {any} layer @returns {any[]} */
const listIn = (layer) => {
  const v = flatten(layer && typeof layer === "object" ? layer : {})[MCP_KNOB];
  return Array.isArray(v) ? v : [];
};

/**
 * A failed test in words (HC-7 to HC-10): what the person can act on, from the client's own error.
 * @param {any} e  the client's error @param {Record<string, any>} spec
 * @returns {{ words: string, output?: string, signIn?: boolean }}
 */
export function testWords(e, spec) {
  const msg = String(e?.message || e || "");
  if (!spec.url) return { words: stdioProblem(e, launcherName(spec.command) || "The launcher", /[\\/]/.test(spec.command || "")) };
  // A server that asks for a sign-in Filament does not hold, or whose sign-in could not be renewed (HC-142, HC-148).
  if (e?.data?.signIn) {
    const why = String(e.data.words || "");
    return { words: why ? `${why[0].toUpperCase()}${why.slice(1)}` : "It needs you to sign in", signIn: true };
  }
  const http = /HTTP (\d{3})/.exec(msg);
  if (http && (http[1] === "401" || http[1] === "403"))
    return { words: `The server refused: ${http[1]}. Check the Authorization header.` };
  if (http) return { words: `The server answered HTTP ${http[1]}${msg.includes(" — ") ? `: ${msg.slice(msg.indexOf(" — ") + 3)}` : ""}.` };
  const late = /did not answer within (\d+) s/.exec(msg);
  if (late) return { words: `No answer in ${late[1]} s.` };
  const unreached = /(\S+ could not be reached.*)$/s.exec(msg);
  if (unreached) return { words: `${unreached[1]}.` };
  const named = typeof spec?.name === "string" ? spec.name : "";
  return { words: (named ? msg.replace(new RegExp(`^(MCP server )?${named}:? `), "") : msg) || "the test failed, and the client said nothing of why" };
}

/** A file's text, or null when nothing is there. @param {string} path @returns {Promise<string | null>} */
async function readText(path) {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if (/** @type {any} */ (e)?.code === "ENOENT" || /** @type {any} */ (e)?.code === "ENOTDIR") return null;
    throw e;
  }
}

/** The word a found server's name takes after it when another app's server of that name came first. */
const SOURCE_WORD = Object.freeze({ "claude-desktop": "claude", cursor: "cursor", codex: "codex" });

/**
 * @param {{ sessions: any, memory: any, config: { get: () => any }, tests?: Map<string, TestResult>, reach?: ReturnType<typeof import("../mcp-reach.js").createMcpReach> | null, connect?: typeof connectMcp, tested?: (chat: string | null, spec: import("../../adapters/tools/mcp-client.js").McpSpec) => void,
 *   now?: () => number, home?: string, appData?: string, codexHome?: string, platform?: string, read?: (path: string) => Promise<string | null>,
 *   signIns?: ReturnType<typeof import("./mcp-sign-in.js").createMcpSignIns> | null, ownName?: (projectId: string) => string | null,
 *   pluginDefaults?: () => Map<string, any[]>, pluginServers?: (p: Place) => import("../plugins.js").PluginServer[], pluginsOff?: (p: Place) => (import("../plugins.js").PluginServer & { offHere?: boolean })[],
 *   log?: (level: string, msg: string) => void }} deps
 *   `sessions`: the sessions service — each layer's one writer (`patchDefaults`, `patchProjectSettings`,
 *   `patchSettings`) and a chat's folder (`launchInfo`)
 *   `tests`: each server's last test by `specKey`, shared with the New Task board (HarnessV4_Settings_Plan HC-26)
 *   `reach`: how each chat's agent was last given its servers (app/mcp-reach.js, s6 g-ui), on a chat's rows
 *   `home`, `appData`, `codexHome`, `platform`: where the other apps keep their files; `read`: a file's text, null when
 *   none is there
 *   `signIns`: the sign-ins to remote servers (HS-7): each HTTP row's state, a test's token, Sign in and Sign out
 *   `ownName`: a Space of the person's own's name where the project is one (E50): its list says "Work", not "project Work"
 *   `pluginServers`: the servers the plugins on at a place bring (app/plugins.js `serversAt`): the broadest layer of
 *   its list, each a row marked with its plugin, which the place may test, sign in to, load and switch, never edit
 *   `pluginsOff`: the servers of the plugins installed that bring connectors alone and are off at a place (app/plugins.js
 *   `serversOff`), each with whether the place itself turned its plugin off (`offHere`): rows of the list, off, so a
 *   plugin standing for its connector stays where it was switched off, as one of yours does
 *   `log`: where a place's plugins that could not be read are said
 */
export function createMcpServers({ sessions, memory, config, tests = new Map(), reach = null, tested, connect = connectMcp, now = Date.now, home = homedir(), appData = "", codexHome = "", platform = process.platform, read = readText, signIns = null, ownName = () => null, pluginDefaults, pluginServers = () => [], pluginsOff = () => [], log = () => {} }) {
  const archive = () => {
    const a = memory?.archive;
    if (!a) throw refusal(503, "no archive: a project's and a chat's servers are kept in it");
    return a;
  };

  /**
   * The place a scope names: `all`, `project:<id>` or `chat:<id>`.
   * @param {unknown} scope @returns {Place}
   */
  function placeOf(scope) {
    const s = String(scope ?? "").trim();
    if (s === "all" || s === "") return { scope: "all", at: "global", projectId: null, chainId: null, cwd: "", label: "all chats" };
    const m = /^(project|chat):(.+)$/.exec(s);
    if (!m) throw refusal(400, `scope must be all, project:<id> or chat:<id>, not "${s}"`);
    if (m[1] === "project") {
      const p = archive().getProject(m[2]);
      if (!p) throw refusal(404, "no such project");
      return { scope: `project:${p.id}`, at: "project", projectId: p.id, chainId: null, cwd: String(p.cwd || ""), label: ownName(p.id) || String(p.name || p.cwd || p.id) };
    }
    const info = sessions.launchInfo(m[2]);
    if (!info) throw refusal(404, "no such session");
    return { scope: `chat:${m[2]}`, at: "session", projectId: info.projectId, chainId: m[2], cwd: String(info.cwd || ""), model: info.model, label: "this chat" };
  }

  /**
   * The layers a place keeps, broadest first, each with its stored list. A layer whose list the resolver does not read
   * (an entry it refuses, written by hand) says why, and adds nothing: the chats run as if it held none.
   * @param {Place} p
   */
  function storedOf(p) {
    const cfg = config.get();
    /** @type {{ at: Layer, list: any[], unread: string[] }[]} */
    const out = [];
    const put = (/** @type {"global" | "space" | "project" | "session"} */ at, /** @type {any[]} */ list) => void out.push(layerAt(at, list));
    put("global", listIn(cfg?.sessions?.defaults));
    const project = p.projectId && archive().getProject(p.projectId) ? p.projectId : null;
    // The Space of your own that shows the project: its connectors reach the project's chats (the owner's word of 10-26).
    const space = spaceAbove(p);
    if (space) put("space", listIn(archive().projectSettings(space)));
    if (project) put("project", listIn(archive().projectSettings(project)));
    if (p.at === "session" && p.chainId) put("session", listIn(archive().chainSettings(p.chainId)));
    return out;
  }

  /**
   * A kept layer as the chats read it: its list, and what the resolver refuses in it — a list refused adds nothing.
   * @param {"global" | "space" | "project" | "session"} at @param {any[]} list @returns {{ at: Layer, list: any[], unread: string[] }}
   */
  const layerAt = (at, list) => ({ at, list, unread: validateLayer({ [MCP_KNOB]: list }, { at: at === "space" ? "project" : at }).errors });

  /** The Space of your own above a place's project, or null — a Space's own place has none. @param {Place} p */
  const spaceAbove = (p) => {
    if (!p.projectId || !archive().getProject(p.projectId)) return null;
    const space = archive().spaceOf?.(p.projectId) || null;
    return space && space !== p.projectId ? space : null;
  };

  /** What was said in the log of the plugins that could not be read: each once, as every list read asks again. */
  const unreadSaid = new Set();
  /**
   * The plugins at a place that could not be read, said in the log once (the review of 12-10: their connectors left
   * the list with no word anywhere). A plugin's own connectors that cannot be read are said by app/plugins.js.
   * @param {string} what @param {string} place @param {unknown} e
   */
  const unread = (what, place, e) => {
    const line = `mcp-servers: ${what} at ${place} could not be read (${String(/** @type {any} */ (e)?.message || e).slice(0, 160)}); its list goes on without them`;
    if (unreadSaid.has(line) || unreadSaid.size >= 200) return;
    unreadSaid.add(line);
    log("warn", line);
  };

  /**
   * The servers the plugins on at a place bring; none where they cannot be read, said in the log.
   * @param {Place} p @returns {import("../plugins.js").PluginServer[]}
   */
  function pluginsAt(p) {
    try {
      return pluginServers(p);
    } catch (e) {
      unread("the plugins on", p.scope, e);
      return [];
    }
  }

  /** The servers of the plugins bringing connectors alone that are off at a place; none where they cannot be read, said in the log. @param {Place} p */
  function offAt(p) {
    try {
      return pluginsOff(p);
    } catch (e) {
      unread("the plugins off", p.scope, e);
      return [];
    }
  }

  /**
   * The layers a place reads, broadest first: its plugins' servers that are filled in, then the layers it keeps.
   * @param {Place} p @param {import("../plugins.js").PluginServer[]} [ps]  its plugins' servers, where read already
   */
  function layersOf(p, ps = pluginsAt(p)) {
    return [pluginLayer(ps), ...storedOf(p)];
  }

  /**
   * The plugins' servers as a layer beneath all a place keeps: those filled in.
   * @param {import("../plugins.js").PluginServer[]} ps @returns {{ at: Layer, list: any[], unread: string[] }}
   */
  const pluginLayer = (ps) => ({ at: "plugin", list: ps.flatMap((s) => (s.spec ? [s.spec] : [])), unread: [] });

  /** Switches also apply before setup. Only use these declarations for Where, never to connect.
   * @param {import("../plugins.js").PluginServer[]} ps */
  const declarations = (ps) => ps.map((s) => ({ ...s.shown, plugin: s.plugin }));

  /** A recovery action must still refer to the same plugin (or a direct connector).
   * @param {Place} p @param {string} name @param {unknown} owner */
  function checkOwner(p, name, owner) {
    const row = list(p.scope).servers.find((r) => r.name === name && !r.orphan);
    if (!row || ("plugin" in row ? row.plugin : null) !== owner) throw refusal(409, "This connector changed. Open its details again.");
  }

  /** The place's own layer's stored list. @param {Place} p */
  const ownList = (p) => layersOf(p).find((l) => l.at === p.at)?.list || [];

  /**
   * The place that holds a layer a place reads: your defaults, the Space above, the project, the chat itself.
   * @param {Place} p @param {Layer} at @returns {string | null}
   */
  function holderOf(p, at) {
    if (at === "global") return "all";
    if (at === "space") return `project:${spaceAbove(p)}`;
    if (at === "project") return p.projectId ? `project:${p.projectId}` : null;
    if (at === "session") return p.scope;
    return null;
  }

  /**
   * One server as the page shows it: its spec with credentials as the placeholder, where it comes from, and its test.
   * A plugin's shows the spec its plugin writes — no value of yours in it — with its plugin; one of yours that takes a
   * plugin's server's name says which plugin's it keeps out (`hides`).
   * @param {MergedServer} s @param {Place} p @param {import("../plugins.js").PluginServer} [theirs]  a plugin's server of its name
   */
  function rowOf(s, p, theirs) {
    const fromPlugin = s.from === "plugin" && !!theirs;
    const signIn = s.spec?.url ? signIns?.stateOf(String(s.spec.url), /** @type {any} */ (s.spec.headers), s.spec.account, p.scope) || null : null;
    const last = s.spec ? tests.get(specKey(/** @type {any} */ (s.spec))) || null : null;
    const spec = fromPlugin ? /** @type {Record<string, any>} */ (maskEntry(theirs.shown)) : s.spec ? /** @type {Record<string, any>} */ (maskEntry(s.spec)) : null;
    return {
      name: s.name,
      kind: spec ? (spec.url ? "http" : "stdio") : null,
      ...(spec ? { spec } : {}),
      ...(fromPlugin ? { plugin: theirs.plugin, pluginTitle: theirs.title, pluginOnly: theirs.only, pluginPlace: theirs.onPlace ?? null } : theirs && !s.orphan ? { hides: { plugin: theirs.plugin, title: theirs.title } } : {}),
      sse: spec?.type === "sse",
      from: s.from,
      ...(fromPlugin && theirs.readiness ? { readiness: theirs.readiness } : {}),
      ...(fromPlugin && (theirs.individual || (s.switchedAt && s.switchedAt !== "plugin")) ? { individual: true } : {}),
      on: s.on,
      switchedAt: s.switchedAt,
      replaces: s.replaces,
      orphan: s.orphan,
      // This place holds the server's spec (Edit and Remove act on it) or its switch (Clear puts the inherited back).
      own: s.from === p.at && !s.orphan,
      switchedHere: s.switchedAt === p.at && s.from !== p.at,
      // The account it signs in with here, and whether this place picked it over the layers beneath (S4b).
      account: accountWords(s.spec?.account),
      pickedHere: s.pickedAt === p.at,
      // How its tools reach Filament's own agent here, and whether this place set it over the layers beneath (E49).
      load: loadOf(s.spec),
      loadHere: s.loadAt === p.at,
      // What of it the place uses, said to every agent beside its tools, and the layer that said it last.
      note: noteOf(s.spec),
      noteAt: s.noteAt ?? (noteOf(s.spec) ? s.from : null),
      test: last?.signIn && signIn?.state === "in" ? null : last,
      // Its sign-in, of the account it uses, for a server reached over HTTP that carries no Authorization of its own
      // (HS-D83, HS-D91, S4b).
      ...(s.spec?.url ? { signIn } : {}),
    };
  }

  /**
   * A plugin's server that does not run at the place, its row off: one on there that waits for a value its plugin needs,
   * with what it waits for; or one whose plugin, bringing connectors alone, is off there (`off`), with whether the place
   * itself turned it off (`offHere`).
   * @param {import("../plugins.js").PluginServer & { offHere?: boolean }} s @param {{ off?: boolean }} [o]
   */
  function idleRow(s, { off = false } = {}) {
    const spec = /** @type {Record<string, any>} */ (maskEntry(s.shown));
    return {
      name: s.name, kind: spec.url ? "http" : "stdio", spec, plugin: s.plugin, pluginTitle: s.title, pluginOnly: s.only, pluginPlace: off ? null : s.onPlace ?? null,
      ...(s.readiness ? { readiness: s.readiness } : {}),
      ...(off ? { pluginOff: true, offHere: !!s.offHere } : {}), waits: off ? [] : s.waits,
      sse: spec.type === "sse", from: "plugin", on: false, switchedAt: null, replaces: null, orphan: false, own: false, switchedHere: false,
      account: "", pickedHere: false, load: loadOf(null), loadHere: false, note: "", noteAt: null, test: null,
    };
  }

  /**
   * The list a place resolves, as Settings › MCP servers draws it.
   * @param {unknown} scope
   */
  function list(scope) {
    const p = placeOf(scope);
    const ps = pluginsAt(p);
    const theirs = new Map(ps.map((s) => [s.name, s]));
    const layers = layersOf(p, ps);
    const offs = offAt(p).filter((s) => !theirs.has(s.name));
    // A plugin's server still waiting for a value has no spec yet, nor one whose plugin is off here: a pick for its name
    // is no orphan, it stands with its row.
    const merged = mergeServers(layers.filter((l) => !l.unread.length)).filter((s) => !(s.orphan && (theirs.has(s.name) || offs.some((x) => x.name === s.name))));
    const space = spaceAbove(p);
    // A row that names the Space above (from it, switched or picked there) says it by its name.
    const named = space ? { spaceId: space, spaceName: ownName(space) || "its Space" } : {};
    // An edited row cannot inherit another address's or account's failure.
    const rows = [...merged.filter((s) => s.from !== "plugin"), ...merged.filter((s) => s.from === "plugin")].map((s) => {
      const given = s.on && s.spec && p.chainId ? reach?.matching(p.chainId, s.name, reachKey(/** @type {any} */ (s.spec), signIns?.auth)) : null;
      const row = rowOf(s, p, theirs.get(s.name));
      const recoverable = given?.challenge && row.signIn && row.account === row.signIn.account && row.signIn.state !== "in";
      return { ...row, ...named, ...(given?.reach ? { reach: given.reach } : {}), ...(recoverable ? { recoverable: true } : {}) };
    });
    const pending = ps.filter((s) => !s.spec && !merged.some((m) => m.name === s.name));
    const choices = pending.length ? mergeServers([{ at: "plugin", list: declarations(pending) }, ...layers.slice(1).filter((l) => !l.unread.length)]) : [];
    const waiting = pending.map((s) => {
      const choice = choices.find((c) => c.name === s.name);
      const switchedAt = choice?.switchedAt ?? null;
      const individual = !!s.individual || !!(switchedAt && switchedAt !== "plugin");
      return { ...idleRow(s), ...named, individual, switchedAt, switchedHere: switchedAt === p.at,
        ...(s.readiness?.blocked ? { selected: !!choice?.on, waits: [] } : choice?.on ? {} : { waits: [], needsSetup: true }) };
    });
    const off = offs.filter((s) => !merged.some((m) => m.name === s.name)).map((s) => ({ ...idleRow(s, { off: true }), ...named }));
    return {
      scope: p.scope,
      at: p.at,
      label: p.label,
      projectId: p.projectId,
      // A Space of your own's list: its rows say "this Space" where a project's say "this project".
      ...(p.at === "project" && p.projectId && ownName(p.projectId) ? { ownSpace: true } : {}),
      // The Space of your own whose connectors this project's chats get: a row from it says its name.
      ...(space ? { space: { id: space, name: ownName(space) || "its Space" } } : {}),
      servers: [...rows, ...waiting, ...off],
      // Where a sign-in's page sends the browser back to, shown before any sign-in for an app made by hand on a service's
      // site (Product's redesign of 12-10, 16).
      ...(signIns ? { signInBack: signIns.backAt() } : {}),
      // A layer the chats do not read, why, and the place that holds it (`scope`): there the page offers to take out
      // what the chats cannot read (`tidy`), and the rest of its list is read again.
      unread: layers.filter((l) => l.unread.length).map((l) => ({ at: l.at, errors: l.unread, scope: holderOf(p, l.at) })),
      held: ownList(p).length > 0,
    };
  }

  /**
   * The place's layer written whole through its one writer: the list, or nothing when it is empty (the layer
   * inherits again).
   * @param {Place} p @param {any[]} next
   */
  function write(p, next) {
    const change = next.length ? { patch: { [MCP_KNOB]: next } } : { unset: [MCP_KNOB] };
    if (p.at === "global") sessions.patchDefaults(change);
    else if (p.at === "project") sessions.patchProjectSettings(p.projectId, change);
    else sessions.patchSettings(p.chainId, change, { via: "MCP servers" });
  }

  /** A plugin's default may change on update. Its explicit switches stand until Reset, even where
   * the current default agrees. A server waiting for setup can still be switched.
   * @param {Place} p @param {string} name @param {boolean} on */
  function follows(p, name, on) {
    const lower = beneath(p, name);
    if (lower) return lower.from !== "plugin" && lower.on === on;
    if (pluginsAt(p).some((s) => s.name === name)) return false;
    throw refusal(404, `no server named ${name} reaches ${p.label}`);
  }

  /**
   * The server of a name as the layers beneath the place merge it, or null.
   * @param {Place} p @param {string} name
   */
  function beneath(p, name) {
    const below = layersOf(p).filter((l) => l.at !== p.at && !l.unread.length);
    const s = mergeServers(below).find((x) => x.name === name);
    return s && !s.orphan ? s : null;
  }

  /**
   * The place's list with the account a server signs in with picked (HarnessV4_Space_Plan S4b): on a server the place
   * holds, its entry's `account`; on an inherited one, the place's own `{ name, account }` beside its switch — taken
   * away where it picks what the layers beneath pick, or where `account` is null (a connector's Details' Reset).
   * @param {Place} p @param {string} key @param {unknown} account
   */
  function picked(p, key, account) {
    const want = accountOf(account);
    if (want && !ACCOUNT_RE.test(want)) throw refusal(400, `An account's name is letters, digits, space, . _ -, 32 at most ("${MAIN_ACCOUNT}" is the first's), not "${want.slice(0, 40)}"`);
    const cur = ownList(p);
    const at = cur.findIndex((e) => e && e.name === key);
    const mine = at >= 0 ? cur[at] : null;
    if (mine && !isSwitch(mine) && !isPick(mine)) {
      if (typeof mine.url !== "string") throw refusal(400, `${key} runs on this computer: it signs in its own way, with no account of Filament's`);
      if (account === null) throw refusal(400, `${p.label} holds ${key} itself: there is no pick beneath to go back to`);
      return cur.with(at, withAccount(mine, want));
    }
    const below = beneath(p, key);
    if (!below?.spec) throw refusal(404, `no server named ${key} reaches ${p.label}`);
    if (typeof below.spec.url !== "string") throw refusal(400, `${key} runs on this computer: it signs in its own way, with no account of Filament's`);
    const { account: _was, ...rest } = mine || { name: key };
    const entry = account === null || accountOf(below.spec.account) === want ? rest : { ...rest, account: want || MAIN_ACCOUNT };
    const empty = Object.keys(entry).every((k) => k === "name");
    return empty ? cur.filter((_, i) => i !== at) : at >= 0 ? cur.with(at, entry) : [...cur, entry];
  }

  /**
   * The place's list with how a server's tools reach Filament's own agent set (E49): on a server the place holds, its
   * entry's `load` — none for on demand, the default —; on an inherited one, the place's own `{ name, load }` beside its
   * switch and its account — taken away where it says what the layers beneath say, or where `load` is null.
   * @param {Place} p @param {string} key @param {unknown} load
   */
  function loaded(p, key, load) {
    if (load !== null && !LOADS.includes(/** @type {any} */ (load))) throw refusal(400, `A server's load is ${LOADS.map((l) => `"${l}"`).join(" or ")}, not "${String(load).slice(0, 40)}"`);
    const cur = ownList(p);
    const at = cur.findIndex((e) => e && e.name === key);
    const mine = at >= 0 ? cur[at] : null;
    if (mine && !isSwitch(mine) && !isPick(mine)) {
      if (load === null) throw refusal(400, `${p.label} holds ${key} itself: there is no pick beneath to go back to`);
      const { load: _was, ...rest } = mine;
      return cur.with(at, load === "core" ? { ...rest, load } : rest);
    }
    const below = beneath(p, key);
    if (!below?.spec) throw refusal(404, `no server named ${key} reaches ${p.label}`);
    const { load: _was, ...rest } = mine || { name: key };
    const entry = load === null || loadOf(below.spec) === load ? rest : { ...rest, load };
    const empty = Object.keys(entry).every((k) => k === "name");
    return empty ? cur.filter((_, i) => i !== at) : at >= 0 ? cur.with(at, entry) : [...cur, entry];
  }

  /**
   * The place's list with what of a server it uses said (the owner's word of 10-26: Slack's channels for this project):
   * on a server the place holds, its entry's `note`; on an inherited one, the place's own `{ name, note }` beside its
   * switch and its other picks — taken away where it says what the layers beneath say. An empty note takes the place's
   * own away: what the layers beneath say stands again.
   * @param {Place} p @param {string} key @param {unknown} note
   */
  function noted(p, key, note) {
    if (typeof note !== "string" || note.length > NOTE_MAX) throw refusal(400, `What ${p.label} uses of ${key} is words, ${NOTE_MAX} characters at most`);
    const said = noteOf({ note });
    const cur = ownList(p);
    const at = cur.findIndex((e) => e && e.name === key);
    const mine = at >= 0 ? cur[at] : null;
    if (mine && !isSwitch(mine) && !isPick(mine)) return cur.with(at, withNote(mine, said));
    const below = beneath(p, key);
    if (!below?.spec) throw refusal(404, `no server named ${key} reaches ${p.label}`);
    const { note: _was, ...rest } = mine || { name: key };
    const entry = !said || noteOf(below.spec) === said ? rest : { ...rest, note: said };
    const empty = Object.keys(entry).every((k) => k === "name");
    return empty ? cur.filter((_, i) => i !== at) : at >= 0 ? cur.with(at, entry) : [...cur, entry];
  }

  /**
   * The place's list with its own switch of an inherited server taken back (the owner's of 12-10: Reset in the Where
   * popover undoes only the switch): a switch alone goes, a pick keeps its account, load and note without it. A server
   * the place holds is its own, with nothing beneath to go back to: refused in words. → `cur` itself where the place
   * says nothing of it.
   * @param {Place} p @param {string} key @param {any[]} cur  the place's own list
   */
  function unswitched(p, key, cur) {
    const at = cur.findIndex((e) => e && e.name === key);
    if (at < 0) return cur;
    const mine = cur[at];
    if (isSwitch(mine)) return cur.filter((_, i) => i !== at);
    if (isPick(mine)) {
      if (typeof mine.enabled !== "boolean") return cur;
      const { enabled: _was, ...pick } = mine;
      return cur.with(at, pick);
    }
    throw refusal(409, `${p.label} holds ${key} itself, with nothing beneath to go back to: switch it on or off, or remove it`);
  }

  /**
   * The account a server of a name signs in with at a place now — its own entry's, the place's pick, or the one beneath
   * it —; "" for main.
   * @param {Place} p @param {string} name
   */
  function accountHere(p, name) {
    const s = mergeServers(layersOf(p).filter((l) => !l.unread.length)).find((x) => x.name === name && x.spec && !x.orphan);
    return accountOf(s?.spec?.account);
  }
  /**
   * A server as the editor sends it — which says no account: the ⋯ picks one — with the account it signs in with here
   * kept (found by the Hunter on S4b: Edit and Save, or Test, signed a project picking "work" in as main).
   * @param {Place} p @param {string} key @param {Record<string, any>} entry
   */
  const keepAccount = (p, key, entry) => ("account" in entry ? entry : withAccount(entry, accountHere(p, key)));
  /**
   * A server as an editor sends it with its load kept where it names none (E49): the place's own entry's — an editor
   * that knows no load changes none —; on demand, the default, said by no field.
   * @param {Record<string, any> | null} mine @param {Record<string, any>} entry
   */
  const keepLoad = (mine, entry) => {
    const load = "load" in entry ? entry.load : mine && !isSwitch(mine) && !isPick(mine) ? mine.load : undefined;
    const { load: _was, ...rest } = entry;
    return load === undefined || load === "on-demand" ? rest : { ...rest, load };
  };
  /**
   * A server as an editor sends it with its note kept where it names none: the place's own entry's — the editor knows
   * no note; the ⋯ says it. @param {Record<string, any> | null} mine @param {Record<string, any>} entry
   */
  const keepNote = (mine, entry) => ("note" in entry || !mine || isSwitch(mine) || isPick(mine) || !noteOf(mine) ? entry : { ...entry, note: noteOf(mine) });
  /**
   * A server as an editor sends it with what the page's editor does not show kept where it names none — the tools it
   * turns off, and whether it is steady (an IDE's connector, jetbrains/ FilamentIdeTools) —: the place's own entry's.
   * Null, false or none named takes one back; anything else is the entry's, which the write weighs (mcpServerProblem).
   * @param {Record<string, any> | null} mine @param {Record<string, any>} entry
   */
  const keepUnshown = (mine, entry) => {
    let out = entry;
    for (const k of ["toolsOff", "steady"]) {
      if (k in out) {
        const v = out[k];
        if (v == null || v === false || (Array.isArray(v) && !v.length)) {
          const { [k]: _none, ...rest } = out;
          out = rest;
        }
      } else if (mine && !isSwitch(mine) && !isPick(mine) && mine[k] != null) out = { ...out, [k]: mine[k] };
    }
    return out;
  };
  /**
   * A server as an editor sends it with its clocks (s6 g-client): each the entry names, null for none; each it does not
   * name, the place's own entry's — an editor that shows no clock changes none.
   * @param {Record<string, any> | null} mine @param {Record<string, any>} entry
   */
  const keepClocks = (mine, entry) => {
    const out = { ...entry };
    for (const [k] of MCP_CLOCKS_MOST) {
      if (!(k in entry) && mine && !isSwitch(mine) && !isPick(mine) && mine[k] != null) out[k] = mine[k];
      if (out[k] == null) delete out[k];
    }
    return out;
  };

  /**
   * Add, change or switch one server in a place. `entry` is a server (`{ command … }` or `{ url … }`, credentials the
   * page did not change as the placeholder, the account it signs in with here kept where it names none), only
   * `{ enabled }`: a switch, which on a server this place holds is kept on it and on an inherited one is this place's
   * own `{ name, enabled }` — beside its pick, where it has one; dropped when it says what the layers beneath already
   * say —, `{ enabled: null }`: that switch taken back, its picks kept (`unswitched`), only `{ account }`: the account
   * it signs in with here (S4b, `picked`), only `{ load }`: how its tools reach Filament's own agent here (E49,
   * `loaded`), or only `{ note }`: what of it the place uses (`noted`); `{ account: null }` and `{ load: null }` take
   * the place's pick back. A changed name renames the place's own server.
   * @param {unknown} scope @param {string} name @param {any} entry
   */
  function put(scope, name, entry) {
    const p = placeOf(scope);
    const next = planned(p, String(name || ""), entry);
    if (next) write(p, next);
    return list(p.scope);
  }

  /**
   * The place's own list as `put` would leave it, written nowhere — what the press weighs (`startsWith`) and `put`
   * writes; null where nothing changes. Refused in words as `put` is.
   * @param {Place} p @param {string} key @param {any} entry @returns {any[] | null}
   */
  function planned(p, key, entry) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw refusal(400, "a JSON object is required: a server ({ command, args?, env?, cwd? } or { url, headers? }), { enabled }, { account }, { load } or { note }");
    if (typeof entry.enabled === "boolean" && entry.owner !== undefined) checkOwner(p, key, entry.owner);
    if (entry.enabled === null) {
      if (Object.keys(entry).some((k) => k !== "enabled" && k !== "name")) throw refusal(400, "a switch taken back says { enabled: null } alone");
      const cur = ownList(p);
      const next = unswitched(p, key, cur);
      return next !== cur ? next : null;
    }
    const only = !("command" in entry) && !("url" in entry) && entry.enabled === undefined;
    if ((typeof entry.account === "string" || entry.account === null) && only) return picked(p, key, entry.account);
    if ("load" in entry && only && entry.account === undefined) return loaded(p, key, entry.load);
    if ("note" in entry && only && entry.account === undefined && entry.load === undefined) return noted(p, key, entry.note);
    const cur = ownList(p);
    const at = cur.findIndex((e) => e && e.name === key);
    const mine = at >= 0 ? cur[at] : null;
    const switchOnly = typeof entry.enabled === "boolean" && !("command" in entry) && !("url" in entry);
    /** @type {any[]} */
    let next;
    if (switchOnly) {
      if (mine && isPick(mine)) {
        const { enabled: _was, ...pick } = mine;
        next = cur.with(at, follows(p, key, entry.enabled) ? pick : { ...pick, enabled: entry.enabled });
      } else if (mine && !isSwitch(mine)) {
        const { enabled: _was, ...spec } = mine;
        next = cur.with(at, entry.enabled ? spec : { ...spec, enabled: false });
      } else {
        next = follows(p, key, entry.enabled) ? cur.filter((_, i) => i !== at) : at >= 0 ? cur.with(at, { name: key, enabled: entry.enabled }) : [...cur, { name: key, enabled: entry.enabled }];
      }
    } else {
      const newName = typeof entry.name === "string" && entry.name ? entry.name : key;
      if (newName !== key && cur.some((e) => e && e.name === newName)) throw refusal(409, `${p.label} already has a server named ${newName}`);
      // The credentials kept for the server by its name before any rename: this place's own, then the nearest beneath.
      const sources = [mine, ...layersOf(p).filter((l) => l.at !== p.at).reverse().map((l) => l.list.find((e) => e && e.name === key))].map((e) => (e ? [e] : null));
      const r = restoreList([keepClocks(mine, keepUnshown(mine, keepNote(mine, keepLoad(mine, keepAccount(p, key, { ...entry, name: key })))))], sources);
      if (r.errors.length) throw refusal(400, r.errors.join("; "), { errors: r.errors });
      const server = { ...r.list[0], name: newName };
      // A switch the place held stays the server's state, unless the entry says its own.
      if (typeof entry.enabled !== "boolean" && mine && mine.enabled === false) server.enabled = false;
      if (server.enabled === true) delete server.enabled;
      const problem = mcpEntryProblem(server);
      if (problem) throw refusal(400, `server ${newName} ${problem}`);
      next = at >= 0 ? cur.with(at, server) : [...cur, server];
    }
    return next;
  }

  /**
   * Take one entry out of a place: its own server, or its switch for an inherited one. A server the place does not
   * hold is refused in words: it comes from beneath, where it is removed, or it is switched off here.
   * @param {unknown} scope @param {string} name
   */
  function remove(scope, name) {
    const p = placeOf(scope);
    const cur = ownList(p);
    const key = String(name || "");
    const gone = cur.find((e) => e && e.name === key);
    if (!gone) throw refusal(404, `${p.label} holds no server named ${key}: switch it off here, or remove it where it comes from`);
    write(p, cur.filter((e) => !(e && e.name === key)));
    // Its sign-ins go with it — every account at its address —, unless your list for all chats, a project's or a chat's
    // still names the address (HS-D90, HC-152, S4b).
    const signedOut = typeof gone.url === "string" && signIns && signIns.stateOf(gone.url, gone.headers) && !addressNamed(gone.url) ? signIns.signOutEvery(gone.url).signedOut : false;
    return { ...list(p.scope), ...(signedOut ? { signedOut: true } : {}) };
  }

  /**
   * Whether your list for all chats, any project's or any chat's names a server at an address (HC-152) — a chat's too
   * since a chat's server picks an account (found by the Hunter on S4b: removed from all chats, a chat's own server
   * there lost its sign-in).
   * @param {string} url
   */
  function addressNamed(url) {
    const want = addressOf(url);
    const same = (/** @type {any} */ e) => {
      try {
        return !!e && typeof e.url === "string" && addressOf(e.url) === want;
      } catch {
        return false;
      }
    };
    const a = memory?.archive;
    const lists = [
      listIn(config.get()?.sessions?.defaults),
      ...(a ? a.projects().map((/** @type {any} */ pr) => listIn(a.projectSettings(pr.id))) : []),
      ...(a?.chainLayers ? a.chainLayers({ open: true, has: "mcp" }).map((/** @type {any} */ c) => listIn(c.settings)) : []),
    ];
    return lists.some((l) => l.some(same));
  }

  /**
   * The server of a name as a place resolves it, its credentials open: what a sign-in starts from.
   * @param {Place} p @param {string} name
   */
  function serverIn(p, name) {
    const s = mergeServers(layersOf(p).filter((l) => !l.unread.length)).find((x) => x.name === name && x.spec && !x.orphan);
    if (!s?.spec) throw refusal(404, `no server named ${name} reaches ${p.label}`);
    if (typeof s.spec.url !== "string" || !s.spec.url) throw refusal(400, `${name} runs on this computer: only a server reached over HTTP signs in`);
    return /** @type {{ url: string, headers?: Record<string, string>, account?: string }} */ (s.spec);
  }

  /**
   * A server a project's chats have, by its name, its credentials open — what a dashboard of the project's Space reads
   * or calls (HarnessV4_Space_Plan S4a) —, with the folder it starts in; or why there is none, in words.
   * @param {string} projectId @param {string} name
   * @returns {{ ok: true, spec: Record<string, any>, cwd: string } | { ok: false, error: string }}
   */
  function serverFor(projectId, name) {
    /** @type {Place} */
    let p;
    try {
      p = placeOf(`project:${projectId}`);
    } catch {
      return { ok: false, error: "its project is no longer kept" };
    }
    const s = mergeServers(layersOf(p).filter((l) => !l.unread.length)).find((x) => x.name === name);
    // A Space of the person's own is said as a Space: its Connectors add its servers (E50).
    const own = ownName(projectId);
    if (!s || s.orphan || !s.spec)
      return { ok: false, error: own ? `${name} is no MCP server of this Space's chats (its Connectors, or Library › Plugins & Connectors for all chats)` : `${name} is no MCP server of this project's chats (Library › Plugins & Connectors, for all chats or this project)` };
    if (!s.on) return { ok: false, error: `${name} is switched off for this ${own ? "Space (its Connectors)" : "project (Library › Plugins & Connectors)"}` };
    return { ok: true, spec: s.spec, cwd: p.cwd || home };
  }

  /** Check the current connector independently of its browser wait, which itself checks this binding. @param {Place} p */
  function challenged(p) {
    const chat = p.chainId;
    if (!chat) throw refusal(400, "Choose a chat to check its connectors.");
    const matches = [];
    if (reach && reach.of(chat).size) {
      const ps = pluginsAt(p);
      for (const s of mergeServers(layersOf(p, ps).filter((l) => !l.unread.length))) {
        if (!s.on || s.orphan || !s.spec || typeof s.spec.url !== "string") continue;
        const id = reach.matching(chat, s.name, reachKey(/** @type {any} */ (s.spec), signIns?.auth))?.challenge;
        if (!id) continue;
        const plugin = s.from === "plugin" ? ps.findLast((x) => x.name === s.name && x.spec)?.plugin : undefined;
        matches.push({ name: s.name, id, plugin, url: s.spec.url, headers: /** @type {any} */ (s.spec.headers), account: s.spec.account });
      }
    }
    return matches;
  }

  /**
   * The chat can act only on sign-in requests from its own active connectors. Never send the server spec,
   * registration details, other accounts or a pending browser page with a warning.
   * @param {unknown} scope
   */
  function recovery(scope) {
    const p = placeOf(scope);
    const notices = [];
    for (const s of challenged(p)) {
      const status = signIns?.stateOf(s.url, s.headers, s.account);
      if (!status || status.state === "in") continue;
      const { host, account, state } = status;
      notices.push({ name: s.name, host, account, state, id: s.id, ...(s.plugin ? { plugin: s.plugin } : {}) });
    }
    return { scope: p.scope, notices };
  }

  /** @returns {NonNullable<typeof signIns>} */
  const wired = () => {
    if (!signIns) throw refusal(503, "sign-ins to MCP servers are not wired in this Filament");
    return signIns;
  };

  /**
   * Start signing in to a place's server (HS-7, HC-143): the address of its page to open, and the id to ask after. As
   * the account the place picks; with `account`, as that one (S4b: Sign in with another account…), which the place
   * picks once the sign-in is done.
   * @param {unknown} scope @param {string} name
   * @param {{ clientId?: string, clientSecret?: string, remote?: boolean, account?: string, pick?: boolean, recovery?: unknown }} [o]  `clientId`,
   *   `clientSecret`: the client a person made, for a server that lets no app register (HS-D86); `remote`: the page is
   *   on another computer; `pick: false`: an account kept at the address signed in again, the place's pick left as it
   *   is (a connector's Details: Sign in on an account another place uses)
   */
  async function signIn(scope, name, o = {}) {
    const s = wired();
    const p = placeOf(scope);
    const key = String(name || "");
    const { account: other, pick = true, recovery: id, ...rest } = o;
    const named = typeof other === "string" && other.trim() !== "";
    const recovering = id !== undefined;
    if (recovering && !recovery(p.scope).notices.some((n) => n.name === key && n.id === id && (!named || accountWords(other) === n.account)))
      throw refusal(409, "This sign-in request has changed. Check the chat’s connectors again.");
    const spec = serverIn(p, key);
    const original = specKey(/** @type {any} */ (spec));
    const active = () => {
      try {
        const here = placeOf(p.scope);
        if (!recovering) return specKey(/** @type {any} */ (serverIn(here, key))) === original;
        return challenged(here).some((n) => n.name === key && n.id === id);
      } catch {
        return false; // The chat can disappear while the browser is open.
      }
    };

    const account = named ? accountOf(other) : accountOf(spec.account);
    const onDone = typeof id === "string" && p.chainId
      ? () => reach?.signedIn(String(p.chainId), key, id, reachKey(/** @type {any} */ (spec), s.auth))
      : pick && named && account !== accountOf(spec.account) ? () => write(p, picked(p, key, account)) : undefined;
    // `from`: the place that asked, whose rows alone show a wait for an account they do not use (Hunter on S4b).
    return s.start({ name: key, url: spec.url, headers: spec.headers || {}, ...rest, account, active, recovery: recovering, from: String(p.scope), ...(onDone ? { onDone } : {}) });
  }

  /**
   * Sign out of the account a place's server uses at its address (HS-D90, HC-151, S4b), or of `account`, another kept
   * there (a connector's Details lists each): for every place that uses it; the address's other accounts stay.
   * @param {unknown} scope @param {string} name @param {unknown} [account]
   */
  function signOut(scope, name, account) {
    const p = placeOf(scope);
    const spec = serverIn(p, String(name || ""));
    const r = wired().signOut(spec.url, typeof account === "string" && account.trim() ? account : spec.account);
    return { ...list(p.scope), signedOut: r.signedOut, told: r.told };
  }

  /** A place back to what it inherits: its own list gone. @param {unknown} scope */
  function reset(scope) {
    const p = placeOf(scope);
    if (ownList(p).length) write(p, []);
    return list(p.scope);
  }

  /**
   * Whether taking a place's own entries out — one server's (`name`), or its whole list — starts what did not run, there
   * or where its layer is read beneath (`startsAt`): a switch off taken back, its own server taken away where one beneath
   * runs, or a list the chats could not read that reads without the entry. Such a removal is a press, as a switch turned
   * on is (r-doors, 11-12; the bug hunt of 12-10: Remove and Reset were weighed as narrowing; the review of 12-10: an
   * unread list, and the places beneath, were left out of the weighing).
   * @param {unknown} scope @param {string | null} [name]
   */
  function startsWithout(scope, name = null) {
    const p = placeOf(scope);
    return startsAt(p, name === null ? [] : ownList(p).filter((e) => !(e && e.name === name)));
  }

  /**
   * Whether a `put` would start a server where none ran: weighed by the list it would leave (`planned`), as a removal
   * is — a switch on, a server added or changed, or a list the chats could not read that reads again. Refused in words
   * where `put` would be.
   * @param {unknown} scope @param {string} name @param {any} entry
   */
  function startsWith(scope, name, entry) {
    const p = placeOf(scope);
    const next = planned(p, String(name || ""), entry);
    return !!next && startsAt(p, next);
  }

  /**
   * Whether `next` kept as a place's own list starts a server where none ran: at the place, and at each place whose chats
   * read its layer beneath their own — under your defaults every Space, project and chat with a list of its own; under
   * a Space the projects it shows and their chats; under a project its chats —, each read as its chats read it, the
   * written layer read again (a list the resolver refused may read now, and its servers with it). A place that cannot
   * be read (a chat gone) runs nothing, and is passed. What runs is weighed whatever account it signs in as: an account
   * picked starts no program and reaches no new address (press.js: a pick alone is no press).
   * @param {Place} p @param {any[]} next
   */
  function startsAt(p, next) {
    const scopes = [p.scope];
    if (p.at !== "session") {
      for (const r of everyPlace({ memory, config, ownName }, { open: true })) if (r.place.place !== p.scope) scopes.push(r.place.place);
      for (const c of memory?.archive?.chainLayers?.({ has: "mcp" }) || []) scopes.push(`chat:${c.id}`);
    }
    for (const scope of scopes) {
      /** @type {Place} */
      let q;
      try {
        q = placeOf(scope);
      } catch {
        continue;
      }
      const stored = storedOf(q);
      const held = (/** @type {{ at: Layer }} */ l) => l.at !== "plugin" && holderOf(q, l.at) === p.scope;
      if (!stored.some(held)) continue;
      const theirs = pluginLayer(pluginsAt(q));
      const running = (/** @type {typeof stored} */ ls) => new Set(serversOn(mergeServers([theirs, ...ls].filter((l) => !l.unread.length))).map((s) => specKey(/** @type {any} */ ({ ...s, account: "" }))));
      const before = running(stored);
      const after = running(stored.map((l) => (held(l) ? layerAt(/** @type {"global" | "space" | "project" | "session"} */ (l.at), next) : l)));
      if ([...after].some((k) => !before.has(k))) return true;
    }
    return false;
  }

  /**
   * A place's own list with what the chats cannot read taken out (a layer written by hand that the resolver refuses
   * whole): each entry it refuses, and a name said twice kept at its last word. → the list, now read, and what went
   * with why; refused in words where what is left is still not read.
   * @param {unknown} scope
   */
  function tidy(scope) {
    const p = placeOf(scope);
    const cur = ownList(p);
    /** @type {{ name: string, why: string }[]} */
    const dropped = [];
    /** @type {any[]} */
    const kept = [];
    cur.forEach((e, i) => {
      const problem = mcpEntryProblem(e);
      const name = typeof e?.name === "string" && e.name ? e.name : `entry ${i + 1}`;
      if (problem) dropped.push({ name, why: problem });
      else if (cur.slice(i + 1).some((x) => x?.name === e.name && !mcpEntryProblem(x))) dropped.push({ name, why: "named again later in the list, whose word is kept" });
      else kept.push(e);
    });
    // A place is your defaults, a project or a chat (`placeOf`), never a plugin's layer or a Space above.
    const { errors } = validateLayer({ [MCP_KNOB]: kept }, { at: /** @type {"global" | "project" | "session"} */ (p.at) });
    if (errors.length) throw refusal(400, `The list for ${p.label} is still not read: ${errors.join("; ")}`);
    if (dropped.length) write(p, kept);
    return { ...list(p.scope), dropped };
  }

  /**
   * Where a server of yours stands at every place (the Where popover's, the owner's of 12-10): your defaults, each Space
   * of your own and each project, as their chats get it, each layer read once; and how many chats' own lists switch it
   * on or off. At each: `on`; `set` the place's own word (its own server's switch, or its switch of one beneath; null
   * where it says none); `from` the place beneath whose word it follows; `own`, `switchedHere`, and the picks the
   * place keeps beside its switch (`pickedHere`, `loadHere`, `noteHere`), which a Reset keeps; `account`, the one a
   * server over the web signs in as there; `unread` where the place's own list is not read. A plugin supplies the default
   * for its connectors beneath these lists.
   * @param {unknown} name
   */
  function where(name) {
    const key = String(name ?? "");
    if (!key) throw refusal(400, "say the server's name: ?name=<name>");
    // A plugin's server stands at each place as its list reads it — on where its plugin is, with the account the place
    // picks for it (a connector's Details' Sign-in part, which names the places signing in as each account).
    const read = placesRead();
    const at = Object.fromEntries(read.map((r) => [r.place.place, standing(r, key)]));
    const chats = { on: 0, off: 0 };
    for (const c of memory?.archive?.chainLayers?.({ has: "mcp" }) || [])
      for (const e of listIn(c.settings))
        if (e?.name === key && !mcpEntryProblem(e)) {
          if (typeof e.enabled === "boolean") chats[e.enabled ? "on" : "off"]++;
          else if (!isPick(e)) chats.on++;
        }
    return { name: key, places: read.map((r) => r.place), at, chats };
  }

  /**
   * Every place read once for `where` and `whereAll`: its layers, each with what the resolver refuses in it, and the
   * servers its chats get from those it reads, with plugin declarations underneath.
   */
  function placesRead() {
    const defaults = pluginDefaults?.();
    return everyPlace({ memory, config, ownName }, { open: true }).map((r) => {
      /** @type {{ at: Layer, place: string | null, list: any[], unread: string[] }[]} */
      const layers = r.chain.map((l) => {
        const list = listIn(l.settings);
        return { at: l.at, place: l.place, list, unread: validateLayer({ [MCP_KNOB]: list }, { at: l.at === "space" ? "project" : l.at }).errors };
      });
      const list = defaults
        ? mergePluginsOn(r.chain.map(({ settings }) => settings?.plugins?.on ?? settings?.[PLUGINS_ON])).flatMap(({ id }) => defaults.get(id) || [])
        : pluginLayerAt(r.place.place);
      layers.unshift({ at: "plugin", place: null, list, unread: [] });
      return { place: r.place, layers, merged: mergeServers(layers.filter((l) => !l.unread.length)) };
    });
  }

  /** The switches of connectors the plugins on here bring, even before setup. @param {string} scope */
  function pluginLayerAt(scope) {
    try {
      return declarations(pluginsAt(placeOf(scope)));
    } catch (e) {
      unread("the place", scope, e);
      return [];
    }
  }

  /**
   * Where one server stands at one place read (`where`'s answer at it).
   * @param {ReturnType<typeof placesRead>[number]} r @param {string} key
   */
  function standing(r, key) {
    const mine = /** @type {(typeof r.layers)[number]} */ (r.layers.at(-1));
    const s = r.merged.find((x) => x.name === key) || null;
    const real = s && !s.orphan ? s : null;
    const own = !!real && real.from === mine.at;
    const switchedHere = !!s && !own && s.switchedAt === mine.at;
    const beneath = real && !own && !switchedHere ? r.layers.find((l) => l.at === (real.switchedAt ?? real.from))?.place ?? null : null;
    return {
      on: !!real && real.on,
      set: own || switchedHere ? /** @type {NonNullable<typeof s>} */ (s).on : null,
      from: beneath,
      own,
      switchedHere,
      ...(real?.from === "plugin" ? { plugin: real.spec?.plugin } : {}),
      pickedHere: s?.pickedAt === mine.at,
      loadHere: s?.loadAt === mine.at,
      noteHere: s?.noteAt === mine.at,
      ...(real && typeof real.spec?.url === "string" ? { account: accountWords(real.spec.account) } : {}),
      ...(mine.unread.length ? { unread: /** @type {const} */ (true) } : {}),
    };
  }

  /**
   * Where every server of yours stands at every place, each place read once (the Library list's Where buttons, which
   * say the places whose own word differs: "On · not in Lumen"): by name, at each place, `on`, `set` and `from` as
   * `where` says them. Keep a plugin’s switches apart from an unrelated server of the same name.
   */
  function whereAll() {
    const read = placesRead();
    const names = new Set(read.flatMap((r) => r.merged.filter((s) => !s.orphan && s.from !== "plugin").map((s) => s.name)));
    const pluginNames = new Set(read.flatMap((r) => r.merged.filter((s) => s.from === "plugin").map((s) => s.name)));
    const pluginStates = Object.fromEntries([...pluginNames].map((name) => {
      const entries = read.map((r) => {
        const s = standing(r, name);
        const plugin = s.plugin ?? null;
        return [r.place.place, { plugin, on: !!plugin && s.on, set: plugin ? s.set : null }];
      });
      return [name, Object.fromEntries(entries)];
    }));
    /** @type {Record<string, Record<string, { on: boolean, set: boolean | null, from: string | null }>>} */
    const states = {};
    for (const name of names) {
      states[name] = {};
      for (const r of read) {
        const { on, set, from } = standing(r, name);
        states[name][r.place.place] = { on, set, from };
      }
    }
    return { places: read.map((r) => r.place), states, pluginStates };
  }

  /**
   * Test a server as written (HS-D9): connect in the folder the place's chats would start it in, list the tools, close.
   * A credential the page sends as the placeholder is the one kept for the server of that name in the place or
   * beneath it. The answer is kept by the spec, for the list's dot; a remote server that answers with no sign-in held
   * no longer asks for one.
   * @param {unknown} scope @param {any} entry
   * @returns {Promise<TestResult>}
   */
  async function test(scope, entry) {
    const p = placeOf(scope);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw refusal(400, "a JSON object is required: the server to test");
    /** @type {Record<string, any>} */
    let spec;
    let declared;
    let plugin;
    // A chat sends no spec. Re-resolve the enabled row before connecting and before reporting success.
    const recovered = () => {
      const here = placeOf(scope);
      const row = mergeServers(layersOf(here).filter((l) => !l.unread.length)).find((s) => s.name === entry.name && s.on && !s.orphan);
      const current = row?.spec;
      if (!here.chainId || !current || typeof current.url !== "string" ||
          !reach?.restored(here.chainId, entry.name, entry.recovery, reachKey(/** @type {any} */ (current), signIns?.auth)) ||
          signIns?.stateOf(current.url, /** @type {any} */ (current.headers), current.account)?.state !== "in")
        throw refusal(409, "The chat’s connector or sign-in changed. Check its connectors again.");
      return current;
    };
    if (entry.recovery !== undefined) {
      spec = recovered();
    } else if (entry.plugin === true) {
      // A plugin's server, by its name: as the place starts it, its values and picks in — the page never holds them.
      const ps = pluginsAt(p);
      const layers = layersOf(p, ps).filter((l) => !l.unread.length);
      const effective = mergeServers(layers).find((x) => x.name === entry.name && !x.orphan);
      const s = effective?.from === "plugin" ? effective : null;
      const origin = ps.findLast((x) => x.name === entry.name && !!x.spec === !!s);
      if (entry.owner !== undefined && (entry.owner !== origin?.plugin || (effective && !s)))
        throw refusal(409, "This connector changed. Open its details again.");
      if (!s) {
        if (!effective && origin?.readiness?.blocked) return { ok: false, at: now(), words: origin.readiness.words };
      }
      if (!s?.spec) throw refusal(404, `no plugin's connector named ${String(entry.name ?? "")} reaches ${p.label}`);
      if (entry.ifOn === true && !s.on) throw refusal(409, `${s.name} is off here.`);
      spec = s.spec;
      declared = origin?.shown;
      plugin = origin?.plugin;
    } else {
      const sources = layersOf(p).reverse().map((l) => [l.list.find((e) => e && e.name === entry.name)].filter(Boolean));
      // Tested as the account it signs in with here, where the editor's entry names none.
      const r = restoreList([typeof entry.name === "string" ? keepAccount(p, entry.name, entry) : entry], sources);
      if (r.errors.length) throw refusal(400, r.errors.join("; "), { errors: r.errors });
      spec = specOf(r.list[0]);
    }
    const problem = mcpServerProblem(spec);
    if (problem) throw refusal(400, `server ${spec.name ?? ""} ${problem}`.replace(/\s+/g, " "));
    /** @type {TestResult} */
    let result;
    try {
      const env = entry.plugin === true && !spec.url && p.model ? pluginSearchEnv(config.get(), p.model) : null;
      const conn = await connect(/** @type {any} */ (spec), { cwd: p.cwd || home, auth: signIns?.auth || null, ...(env ? { env } : {}) });
      try {
        const tools = conn.tools.map((t) => ({ name: t.tool, readOnly: t.readOnly }));
        const reading = tools.filter((t) => t.readOnly).length;
        result = { ok: true, at: now(), tools, words: `${tools.length} tool${tools.length === 1 ? "" : "s"}${tools.length ? `: ${reading} only read` : ""}` };
        if (typeof spec.url === "string") signIns?.answered(spec.url, spec.account);
      } finally {
        await conn.close();
      }
    } catch (e) {
      result = { ok: false, at: now(), ...testWords(e, declared || spec) };
    }
    if (entry.recovery !== undefined && result.ok) recovered();
    if (result.ok) {
      if (p.chainId) reach?.tested(p.chainId, spec.name, reachKey(/** @type {any} */ (spec), signIns?.auth), plugin);
      tested?.(p.chainId, /** @type {any} */ (spec));
    }
    tests.set(specKey(/** @type {any} */ (spec)), result);
    return result;
  }

  /**
   * The list again once each remote server it has on, untested and with no sign-in held, was asked whether it wants
   * one (the sign-ins' `look`, once each since Filament started): a row that asks now says so before anyone presses
   * anything. `changed` where one asks now. Waits `wait` at most; a slow server is left to its test.
   * @param {unknown} scope @param {number} [wait]
   */
  async function look(scope, wait = 8000) {
    const p = placeOf(scope);
    const s = signIns;
    const specs = s
      ? mergeServers(layersOf(p).filter((l) => !l.unread.length))
          .filter((x) => x.on && !x.orphan && typeof x.spec?.url === "string" && !tests.get(specKey(/** @type {any} */ (x.spec))) && !s.stateOf(String(x.spec.url), /** @type {any} */ (x.spec.headers), x.spec.account, p.scope))
          .map((x) => /** @type {Record<string, any>} */ (x.spec))
      : [];
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const late = new Promise((done) => {
      timer = setTimeout(() => done([]), wait);
    });
    const asks = /** @type {boolean[]} */ (await Promise.race([Promise.all(specs.map((spec) => /** @type {NonNullable<typeof s>} */ (s).look(spec.url, spec.headers, spec.account))), late]));
    clearTimeout(timer);
    return { ...list(p.scope), changed: asks.some(Boolean) };
  }

  /**
   * The other apps' files, read now: each file's state, and its servers with the name each comes in under (HS-D77). A
   * name another app's server took first takes the app's word after it; the same server twice is offered once; one
   * named Filament is Filament's own server, which every chat has.
   */
  async function readFound() {
    const sources = foundSources({ home, appData, codexHome, platform });
    /** @type {Map<string, { key: string, label: string }>} the offered names so far: each spec's content and its app */
    const offered = new Map();
    const out = [];
    for (const source of sources) {
      /** @type {{ state: "found" | "missing" | "unreadable", why?: string, servers: any[] }} */
      let got;
      try {
        const text = await read(source.path);
        got = text === null ? { state: "missing", servers: [] } : { state: "found", servers: foundIn(source, text) };
      } catch (e) {
        got = { state: "unreadable", why: String(/** @type {any} */ (e)?.message || e), servers: [] };
      }
      const servers = got.servers.map((f) => {
        const key = sameKey(f.spec);
        let name = nameFrom(f.from);
        if (name === "filament") return { ...f, name, mark: "own" };
        const earlier = [...offered].find(([, o]) => o.key === key);
        if (earlier) return { ...f, name: earlier[0], mark: "repeat", sameIn: earlier[1].label };
        if (offered.has(name)) {
          const word = SOURCE_WORD[source.id];
          const base = `${name.slice(0, 31 - word.length)}-${word}`;
          name = base;
          for (let n = 2; offered.has(name); n++) name = `${base.slice(0, 31 - String(n).length)}-${n}`;
        }
        offered.set(name, { key, label: source.label });
        return { ...f, name, mark: "new" };
      });
      out.push({ source, ...got, servers });
    }
    return out;
  }

  /**
   * What Import from other apps offers a place (HS-D75, HC-79, HC-127 to HC-133): each file — found, not there, or not
   * read and why — and its servers, each new, the same as one the place has, under a name of the place's it would
   * replace, or Filament's own; credentials as the placeholder. The files are read now, and only now.
   * @param {unknown} scope
   */
  async function scan(scope) {
    const p = placeOf(scope);
    // Your own lists only: what Import brings is yours, beside any plugin's.
    const mine = mergeServers(storedOf(p).filter((l) => !l.unread.length)).filter((s) => s.spec && !s.orphan);
    const sameAs = new Map(mine.map((s) => [sameKey(/** @type {Record<string, any>} */ (s.spec)), s.name]));
    const names = new Set(mine.map((s) => s.name));
    const found = await readFound();
    return {
      scope: p.scope,
      label: p.label,
      sources: found.map(({ source, state, why, servers }) => ({
        id: source.id,
        label: source.label,
        path: source.path,
        state,
        ...(why ? { why } : {}),
        servers: servers.map((f) => {
          const yours = f.mark === "new" ? sameAs.get(sameKey(f.spec)) : undefined;
          const mark = yours ? "same" : f.mark === "new" && names.has(f.name) ? "taken" : f.mark;
          return {
            from: f.from,
            name: f.name,
            kind: f.spec.url ? "http" : "stdio",
            spec: maskEntry({ name: f.name, ...f.spec }),
            mark,
            ...(yours ? { yours } : mark === "taken" ? { yours: f.name } : {}),
            ...(f.sameIn ? { sameIn: f.sameIn } : {}),
            notes: f.notes,
          };
        }),
      })),
    };
  }

  /**
   * The picked servers written into a place (HC-132, HC-134): the files are read again, so a credential never comes
   * from the page; a pick whose server left its file is named in `gone`, and the rest are added.
   * @param {unknown} scope @param {unknown} picks  `[{ source, name }]`, the names the scan offered
   */
  async function bring(scope, picks) {
    const p = placeOf(scope);
    if (!Array.isArray(picks) || !picks.length || picks.some((x) => !x || typeof x.source !== "string" || typeof x.name !== "string"))
      throw refusal(400, "picks must be a list of { source, name }, the servers to add");
    const found = await readFound();
    /** @type {string[]} */
    const added = [];
    /** @type {string[]} */
    const gone = [];
    /** @type {{ name: string, error: string }[]} */
    const failed = [];
    for (const pick of picks) {
      const at = found.find((f) => f.source.id === pick.source);
      const f = at?.servers.find((s) => s.name === pick.name && s.mark === "new");
      if (!at || !f) {
        gone.push(`${at?.source.label || pick.source}'s ${pick.name}`);
        continue;
      }
      try {
        put(p.scope, f.name, { name: f.name, ...f.spec });
        added.push(f.name);
      } catch (e) {
        failed.push({ name: f.name, error: String(/** @type {any} */ (e)?.message || e) });
      }
    }
    return { ...list(p.scope), added, gone, failed };
  }

  /**
   * The lists a chat's place keeps, broadest first, the unread ones left out: what a turn takes a plugin's server's
   * switch, account and load from (app/plugins.js `into`). A chat not made yet reads its project's.
   * @param {{ project: string | null, chat: string | null }} where
   * @returns {{ at: Layer, list: any[] }[]}
   */
  function layersAt({ project, chat }) {
    /** @type {Place | null} */
    let p = null;
    if (chat) {
      try {
        p = placeOf(`chat:${chat}`);
      } catch {
        p = null;
      }
    }
    if (!p && project && memory?.archive?.getProject(project)) p = placeOf(`project:${project}`);
    return storedOf(p || placeOf("all")).filter((l) => !l.unread.length).map(({ at, list }) => ({ at, list }));
  }

  return { list, recovery, put, remove, reset, tidy, where, whereAll, startsWithout, startsWith, test, look, placeOf, scan, bring, signIn, signOut, serverFor, layersAt };
}

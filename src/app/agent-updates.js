// @ts-check
// Vetted updates of the coding agents' programs (u3): Filament keeps up to date by itself the programs of the agents it
// can check offline — Claude Code's ACP adapter and Codex, npm's packages, in Filament's own folder (the install the
// person made for the whole computer stays theirs), and Antigravity, from Google's feed. Two minutes after the start
// and every six hours, while Settings › Coding agents' switch is on (`codingAgents.autoUpdate`), it looks at each
// agent: the version this Filament release was tested with (adapters/agents/tested.js), where it is newer than the one
// the agent runs, it takes at once, its whole tested tree; past it, only with the second switch on
// (`codingAgents.newest`), a newer release — npm's latest below the catalogue's `updateHold`, the feed's — once it has
// known it for two days (`SETTLE_MS`: a bad release is mostly found and pulled by then). Either it installs aside with
// no terminal and none of npm's install scripts, checks on a stand-in model (adapters/agents/vet/check.js), and moves the agent's
// accounts to once it passed, no turn runs on the agent and nobody has used it for an hour, so no chat's prompt cache is
// lost to the move. Asked on the agent's card (`update`), it takes the same way at once and moves as soon as no turn
// runs; the newest release it may move to is the card's Update, read again as the page opens where it is six hours old,
// or ten minutes after a read that failed (`readIfStale`), whatever the switch says. An account that runs a program the person named themselves is left as it is, and so is its agent; an install
// from the card and an update never run at once. What it found is kept in `<data dir>/agents/updates.json`: when each
// version was first seen, each version checked — one that failed is tried again only under another Filament, or when
// asked, unless it failed for want of time or could not be installed (tried again at later looks, `TRIES` times) —,
// the one waiting to be moved to (checked again under another Filament, but for that Filament's own tested program),
// and the one moved from with what each account ran, to put back: a version moved to whose program fails to start twice
// before its first good start (the bridges' `onStart`) is put back, and never moved to again — as Put back on the
// agent's card does. While Filament's own update downloads, the programs the next release was tested with are installed
// and checked beside it (`prepare`), each waiting for that release apart from what waits here (`ahead`), and that
// release takes them as its own, installed and checked already; Filament's update waits on none of it. At a release's
// first start each agent moves to what waits for it, or to the program that release was tested with, installed and
// checked then, before its turns go on (`beforeTurns`): a turn on it waits meanwhile, said in its chat (`heldFor`).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KNOWN_AGENTS, TESTED_ASSET, TESTED_MAX_BYTES } from "../core/catalogues.js";
import { isHttps } from "../core/https-only.js";
import { cut } from "../core/text.js";
import { newerVersion, versionFrom } from "../core/util.js";
import { newestRelease } from "../adapters/agents/npm-versions.js";
import { ownTested, readTested, testedHash, testedInstallable } from "../adapters/agents/tested.js";
import { CHECKED, STEP_WORDS } from "../adapters/agents/vet/check.js";
import { failure } from "./config-change.js";

/** @typedef {import("../adapters/agents/installs.js").Installable} Installable */
/** @typedef {import("../adapters/agents/installs.js").Receipt} Receipt */
/** @typedef {import("../adapters/agents/vet/check.js").CheckStep} CheckStep */
/**
 * Where a version fell short: a step of the check, its install (`install`), or the move of the accounts to it (`move`).
 * @typedef {CheckStep | "install" | "move"} UpdateStep
 */
/**
 * A version's check: passed, or the step it did not meet and why — `transient` where that may pass at another try (an
 * install, a step not met in its time, a move), `tries` the times it failed so under this Filament —; when, and under
 * which Filament.
 * @typedef {{ ok: true, at: number, filament: string }
 *   | { ok: false, step: UpdateStep, why: string, transient: boolean, tries: number, at: number, filament: string }} Checked
 */
/**
 * What an agent's accounts ran before a move, to put back: its version, Filament's receipt of it (null: the program
 * installed for the whole computer), and each account's command and arguments as they were.
 * @typedef {{ version: string, receipt: Receipt | null, upstreams: Record<string, { command: string | null, args: string[] | null }> }} Previous
 */
/**
 * A move to a version: the version, the one it moved from, when, and the command its accounts run now; until that
 * program first answers its handshake (`proven`), the starts it failed in a row (`failures`) and the last one's words.
 * @typedef {{ version: string, from: string, at: number, command: string, proven: boolean, failures: number, why: string | null }} Moved
 */
/**
 * A version put back: the one moved to, the one put back to, when, why, and whether the person asked for it.
 * @typedef {{ version: string, to: string, at: number, why: string, asked: boolean }} PutBack
 */
/**
 * An agent as the updater keeps it: the newest release it may move to as last read (none: null), and when (`newest`),
 * or why the last read failed (`unread`); when each release was first seen as the newest; its versions checked; the one
 * that passed, waiting to be moved to (`next`: how it installs, whether the person asked for it, and for a release's
 * tested program the hash that names it, `tested`, by which it is read back from that set); the program the next
 * Filament was tested with, installed and checked for it (`ahead`: its version, its hash, that Filament's version, and
 * its check, kept apart from this Filament's own until it is this one's), which this one never moves to; what the last
 * move moved from, and the move; the last put back; the versions put back, never moved to again.
 * @typedef {{ newest: { version: string | null, at: number } | null, unread: { why: string, at: number } | null,
 *   seen: Record<string, number>, checked: Record<string, Checked>,
 *   next: { version: string, installable: Installable, asked: boolean, tested?: string } | null,
 *   ahead: { version: string, tested: string, for: string, checked: { ok: true, at: number, filament: string } } | null,
 *   previous: Previous | null, moved: Moved | null, putBack: PutBack | null, refused: string[] }} AgentState
 */
/**
 * Where an agent's updates stand, as its card says it: the newest release it may move to (never one put back) and when
 * that was last read (`readAt`: null before any read), or why it couldn't be read; whether its Update was asked for
 * and is under way; the version installed and checked now (`checkingFor`: the next Filament it is readied for, where it
 * is), the version its turns wait for at this release's first start and the step it is at (`beforeTurns`), the one
 * waiting to be moved to, the one waiting for the next Filament (`ahead`: that one's own as it starts), the newest
 * that failed and why (`again`: it is tried again at a later look), the last move (`due`: it failed to start enough to
 * be put back once no turn runs, and nothing refused that this run) and the version it moved from (which Put back
 * takes it back to), the last put back, the versions put back.
 * @typedef {{ newest: string | null, readAt: number | null, unread: string | null, asked: boolean, checking: string | null,
 *   checkingFor: string | null, beforeTurns: { version: string, step: "waiting" | "installing" | "checking" | "moving" } | null,
 *   waiting: { version: string, asked: boolean } | null, ahead: { version: string, for: string } | null,
 *   failed: { version: string, step: UpdateStep, why: string, at: number, again: boolean } | null,
 *   moved: (Moved & { due: boolean }) | null, previous: string | null, putBack: PutBack | null, refused: string[] }} UpdatesView
 */

/** The first look after Filament starts, and the time between looks. */
export const FIRST_LOOK_MS = 2 * 60_000;
export const LOOK_EVERY_MS = 6 * 3600_000;
/** How soon a newest release that couldn't be read is read again as the page opens: a good read stands a look's time. */
export const READ_AGAIN_MS = 10 * 60_000;
/** How long a release is known before Filament installs it by itself: a bad one is mostly found and pulled by then. */
export const SETTLE_MS = 2 * 24 * 3600_000;
/** How long nobody may have used an agent before it is moved to a new version: the longest a prompt cache lasts. */
export const QUIET_MS = 3600_000;
/** How often a version waiting is looked at to be moved to. */
export const MOVE_EVERY_MS = 5 * 60_000;
/** An install's time at most: npm's or a download's that hangs ends there. */
export const INSTALL_MS = 15 * 60_000;
/** The tries of a version whose failure may pass at another (`transient`), under one Filament. */
export const TRIES = 3;
/** The starts a version moved to may fail in a row, before its first good one, before it is put back. */
export const FAILED_STARTS = 2;
/** The checks, and the first sightings, kept for each agent: its newest versions'. */
const KEPT = 12;
/** A release: three numbers, nothing after them. */
const RELEASE = /^\d{1,6}\.\d{1,6}\.\d{1,9}$/;
/** Newest first. @param {string} x @param {string} y */
const newestFirst = (x, y) => (newerVersion(x, y) ? -1 : newerVersion(y, x) ? 1 : 0);
/** @param {unknown} err */
const words = (err) => cut(String(/** @type {any} */ (err)?.message || err), 300);
/** The newest `KEPT` of a record by version. @template T @param {Record<string, T>} r */
const newestKept = (r) => {
  for (const v of Object.keys(r).sort(newestFirst).slice(KEPT)) delete r[v];
};

/**
 * How a version installs as kept, checked against the agent it is of: npm's package the catalogue names, at that
 * version; or a program to download, each system's at an https address, for an agent Filament installs from its
 * maker's feed. Null where it isn't so.
 * @param {import("../core/catalogues.js").KnownAgent} a @param {string} version @param {any} x @returns {Installable | null}
 */
function installableOf(a, version, x) {
  if (x?.id !== a.id || x.version !== version) return null;
  if (a.install && "npm" in a.install)
    return x.npx?.name === a.install.npm && x.npx.version === version && !x.uvx && !x.binary ? { id: a.id, version, npx: { name: a.install.npm, version, args: [], env: {} }, uvx: null, binary: null } : null;
  const programs = x.binary && typeof x.binary === "object" && !Array.isArray(x.binary) ? Object.values(x.binary) : [];
  return !x.npx && !x.uvx && programs.length && programs.every((p) => isHttps(p?.archive)) ? { id: a.id, version, npx: null, uvx: null, binary: x.binary } : null;
}

/**
 * Whether Filament may move an agent's accounts to another version: each runs its program by one of the catalogue's
 * names for it, or Filament's own copy (`own`: its receipt's command) — none a program the person named themselves.
 * @param {import("../core/catalogues.js").KnownAgent} a @param {any[]} ups @param {string | null} own
 */
export function movable(a, ups, own) {
  const names = [a.command, ...(a.programs || [])];
  return ups.every((u) => !u.acp?.command || names.includes(u.acp.command) || u.acp.command === own);
}

/**
 * An agent's state as `updates.json` keeps it, checked; an empty one where it isn't one. A version waiting that passed
 * under another Filament waits no more: it is checked again by this one. One that is a release's tested program is kept
 * by its hash alone (`tested`), its tree read back from this Filament's set (`t`), where that names the same program —
 * this Filament's own then, whichever Filament checked it. So is one readied for a Filament still to come (`ahead`):
 * where this Filament's set names that tree, it is this one's own, waiting here, its check with it, where nothing else
 * does (the Filament before readied it for this one, `prepare`); else it is kept for the later Filament it was readied
 * for, and forgotten once that one is no later than this.
 * @param {import("../core/catalogues.js").KnownAgent} a @param {any} raw @param {string} filament
 * @param {import("../adapters/agents/tested.js").TestedAgent | null} t @returns {AgentState}
 */
function stateFrom(a, raw, filament, t) {
  /** @type {AgentState} */
  const s = { newest: null, unread: null, seen: {}, checked: {}, next: null, ahead: null, previous: null, moved: null, putBack: null, refused: [] };
  if (!raw || typeof raw !== "object") return s;
  const w = raw.newest;
  if (w && Number.isFinite(w.at) && (w.version === null || RELEASE.test(w.version))) s.newest = { version: w.version, at: Number(w.at) };
  if (typeof raw.unread?.why === "string") s.unread = { why: raw.unread.why, at: Number(raw.unread.at) || 0 };
  for (const [v, at] of Object.entries(raw.seen || {})) if (RELEASE.test(v) && Number.isFinite(at)) s.seen[v] = Number(at);
  for (const [v, c] of Object.entries(raw.checked || {})) {
    if (!RELEASE.test(v) || typeof c?.filament !== "string") continue;
    const at = Number(c.at) || 0;
    if (c.ok === true) s.checked[v] = { ok: true, at, filament: c.filament };
    else if (c.ok === false && typeof c.step === "string" && typeof c.why === "string")
      s.checked[v] = { ok: false, step: c.step, why: c.why, transient: c.transient === true, tries: Math.max(1, Number(c.tries) || 1), at, filament: c.filament };
  }
  const n = raw.next;
  const tested = typeof n?.tested === "string" ? n.tested : null;
  const installable = !n || !RELEASE.test(n.version) ? null : tested ? (t && t.version === n.version && testedHash(t) === tested ? testedInstallable(t) : null) : installableOf(a, n.version, n.installable);
  const passed = installable ? s.checked[n.version] : null;
  if (installable && passed?.ok && (passed.filament === filament || tested)) s.next = { version: n.version, installable, asked: n.asked === true, ...(tested ? { tested } : {}) };
  const h = raw.ahead;
  const c = h?.checked;
  if (h && RELEASE.test(h.version) && typeof h.tested === "string" && typeof h.for === "string" && c?.ok === true && typeof c.filament === "string") {
    /** @type {{ ok: true, at: number, filament: string }} */
    const checked = { ok: true, at: Number(c.at) || 0, filament: c.filament };
    const own = t && t.version === h.version && testedHash(t) === h.tested ? testedInstallable(t) : null;
    if (own && !s.next) {
      s.next = { version: h.version, installable: own, asked: false, tested: h.tested };
      s.checked[h.version] = checked;
    } else if (s.next?.version !== h.version && newerVersion(h.for, filament)) s.ahead = { version: h.version, tested: h.tested, for: h.for, checked };
  }
  const p = raw.previous;
  if (p && RELEASE.test(p.version) && p.upstreams && typeof p.upstreams === "object")
    s.previous = { version: p.version, receipt: p.receipt?.id === a.id && typeof p.receipt.command === "string" ? p.receipt : null, upstreams: p.upstreams };
  const m = raw.moved;
  if (m && RELEASE.test(m.version) && typeof m.from === "string" && typeof m.command === "string")
    s.moved = { version: m.version, from: m.from, at: Number(m.at) || 0, command: m.command, proven: m.proven === true, failures: Math.max(0, Number(m.failures) || 0), why: typeof m.why === "string" ? m.why : null };
  const b = raw.putBack;
  if (b && RELEASE.test(b.version) && typeof b.to === "string" && typeof b.why === "string") s.putBack = { version: b.version, to: b.to, at: Number(b.at) || 0, why: b.why, asked: b.asked === true };
  if (Array.isArray(raw.refused)) s.refused = raw.refused.filter((/** @type {unknown} */ v) => typeof v === "string" && RELEASE.test(v));
  return s;
}

/**
 * @param {{
 *   dir: string,
 *   config: import("../core/ports.js").ConfigStore,
 *   destinationFor: (u: any) => any,
 *   installs: ReturnType<typeof import("../adapters/agents/installs.js").createInstalls>,
 *   registry: { view: () => { agents: import("../adapters/agents/registry.js").RegistryAgent[] }, refresh: (o?: { staleOnly?: boolean }) => Promise<void> },
 *   agents: { entry: (id: string) => import("./coding-agents.js").Entry | null, installing: (id: string) => boolean,
 *     moveTo: (id: string, r: Receipt) => Promise<void>,
 *     moveBack: (id: string, back: { receipt: Receipt | null, from: Receipt, upstreams: Previous["upstreams"] }) => Promise<void> },
 *   check: typeof import("../adapters/agents/vet/check.js").checkProgram,
 *   fetch?: typeof fetch,
 *   tested?: () => import("../adapters/agents/tested.js").TestedSet,
 *   filament: string,
 *   publish: (id: string) => void,
 *   log: (level: string, msg: string) => void,
 *   env?: Record<string, string | undefined>,
 *   now?: () => number,
 * }} o
 *   `dir`: `<data dir>/agents`; `agents`: Settings › Coding agents' entries, whether one installs from its card now, and
 *   the move of an agent's accounts (app/coding-agents.js); `check`: the offline check; `tested`: the agents' programs
 *   this Filament was tested with (its build's own set); `filament`: this Filament's
 *   version, which a check is kept under; `publish`: an agent's updates changed (its card hears it); `env`: Filament's
 *   environment, whose `FILAMENT_AGENT_UPDATES=0` keeps the looks off whatever the switch says (the test runner's does)
 */
export function createAgentUpdates({ dir, config, destinationFor, installs, registry, agents, check, fetch: get = globalThis.fetch, tested = ownTested, filament, publish, log, env = process.env, now = Date.now }) {
  const file = join(dir, "updates.json");
  /** When this Filament started: a chat used before it may hold a prompt cache still, which its records may not say. */
  const startedAt = now();
  /** Whether this Filament's own set was said in the log as unreadable: said once, its agents then updated as having none. */
  let testedUnread = false;
  /**
   * The program this Filament was tested with for agent `id`, or null: none named, or a set that can't be read (a
   * build's fault, said once in the log).
   * @param {string} id
   */
  function testedOf(id) {
    try {
      return tested().agents[id] || null;
    } catch (err) {
      if (!testedUnread) log("warn", `agent updates: ${words(err)}: the agents are updated as if it named none`);
      testedUnread = true;
      return null;
    }
  }
  /** `updates.json` as the last Filament here left it, or null. @type {any} */
  const left = (() => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  })();
  /**
   * Whether this start is a release's first here: another Filament wrote `updates.json` last (one before this record
   * names none). None at all is no update's start: the first look takes what this Filament was tested with.
   */
  const releaseStart = !!left && typeof left === "object" && left.filament !== filament;
  /**
   * The Filament `updates.json` is written under: the one before, until this release's first start has done its work
   * (`beforeTurns`), so a start cut short is its first again; this one from then on.
   * @type {string | null}
   */
  let writtenAs = releaseStart ? (typeof left.filament === "string" ? left.filament : null) : filament;
  /** @type {Record<string, AgentState>} */
  const states = read(left);
  /**
   * An agent's version being installed and checked now, the next Filament it is readied for (null: this one's), the
   * step it is at, and its stop.
   * @type {Map<string, { version: string, for: string | null, step: "installing" | "checking", stop: AbortController }>}
   */
  const busy = new Map();
  /**
   * The agents whose turns wait at this release's first start (`beforeTurns`), by id: the version each moves to, the
   * step it is at (`waiting` for its turn among the installs, then `installing`, `checking`, `moving`), whether a turn
   * went on without it (`skipped`: then its turns all go on, and it moves as any version waiting does), the turns'
   * listeners, and the end they wait for.
   * @type {Map<string, { version: string, step: "waiting" | "installing" | "checking" | "moving", skipped: boolean, heard: Set<() => void>, done: Promise<void>, end: () => void }>}
   */
  const holding = new Map();
  /** @type {ReturnType<typeof setTimeout>[]} */
  const timers = [];
  let stopped = false;
  /** The work under way, one install and check at a time: what comes next waits for it. */
  let chain = Promise.resolve();
  /**
   * The moves under way — to a version waiting, or back from one —, one at a time, apart from the installs and checks:
   * a Put back never waits for an install. A move never takes an agent whose version is being installed (`busy`).
   */
  let moves = Promise.resolve();
  /** The round of looks under way, which another round asked meanwhile joins. @type {Promise<void> | null} */
  let looking = null;
  /** The agents whose Update the person asked for, until it has looked and moved where it may. @type {Set<string>} */
  const wanted = new Set();

  /**
   * Each agent's state as `updates.json` keeps it (`j`, parsed). A program readied for another Filament that is neither
   * this one's nor kept for a later one is let go, as the log says.
   * @param {any} j @returns {Record<string, AgentState>}
   */
  function read(j) {
    /** @type {Record<string, AgentState>} */
    const out = {};
    for (const id of Object.keys(CHECKED)) {
      const a = KNOWN_AGENTS.find((x) => x.id === id);
      if (!a) continue;
      const s = (out[id] = stateFrom(a, j?.agents?.[id], filament, testedOf(id)));
      const h = j?.agents?.[id]?.ahead;
      if (RELEASE.test(h?.version) && typeof h?.for === "string" && !s.ahead && s.next?.version !== h.version)
        log("info", `agent updates: ${id} ${h.version} as readied for Filament ${cut(h.for, 40)} isn't this Filament's program: it is let go`);
    }
    return out;
  }
  function save() {
    // A tested program waiting is kept by its hash: its tree is the set's, read back from it (`stateFrom`).
    const kept = Object.fromEntries(Object.entries(states).map(([id, s]) => [id, s.next?.tested ? { ...s, next: { version: s.next.version, asked: s.next.asked, tested: s.next.tested } } : s]));
    try {
      mkdirSync(dir, { recursive: true });
      // Under the Filament that wrote it, by which the next start knows whether it is a release's first (`releaseStart`).
      writeFileSync(`${file}.tmp`, JSON.stringify({ ...(writtenAs ? { filament: writtenAs } : {}), agents: kept }, null, 2), { flush: true });
      renameSync(`${file}.tmp`, file);
    } catch (err) {
      log("warn", `agent updates: ${file} could not be written (${words(err)})`);
    }
  }
  /** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  function inTurn(fn) {
    const run = chain.then(fn, fn);
    chain = run.then(() => {}, () => {});
    return run;
  }
  /** A move, in turn with the other moves alone. @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  function inMoves(fn) {
    const run = moves.then(fn, fn);
    moves = run.then(() => {}, () => {});
    return run;
  }
  /** Whether Filament looks for updates by itself: Settings › Coding agents' switch, unless its environment says no. */
  const autoOn = () => env.FILAMENT_AGENT_UPDATES !== "0" && config.get().codingAgents?.autoUpdate !== false;
  /** Whether a look also takes a release past the tested one (Settings › Coding agents' second switch). */
  const newestOn = () => config.get().codingAgents?.newest === true;
  /**
   * The program this Filament was tested with for agent `id`, where it is newer than the version it runs and never put
   * back, as it installs on this computer: none where the set names none for it, or no download for this system.
   * @param {string} id @param {string} runs
   * @returns {{ version: string, installable: Installable, tested: string } | null}
   */
  function testedNewer(id, runs) {
    const t = testedOf(id);
    if (!t || !newerVersion(t.version, runs) || states[id]?.refused.includes(t.version)) return null;
    const installable = testedInstallable(t);
    return installable ? { version: t.version, installable, tested: testedHash(t) } : null;
  }

  /**
   * The folders of an agent's versions an update keeps (installs' `kept`): the one being installed, the one waiting,
   * the one waiting for the next Filament, and the one the last move moved from, where Filament installed it.
   * @param {string} id @returns {string[]}
   */
  function kept(id) {
    const s = states[id];
    if (!s) return [];
    const from = s.previous?.receipt ? installs.folderOf(s.previous.receipt) : null;
    return [busy.get(id)?.version, s.next?.version, s.ahead?.version, from].filter((v) => typeof v === "string");
  }

  /**
   * What an agent's accounts run, where Filament may move them: its catalogue entry, its accounts and the version they
   * run. Null where it has no account, its program isn't here, or an account runs a program the person named
   * themselves, which Filament leaves as it is.
   * @param {string} id
   */
  function standing(id) {
    const a = KNOWN_AGENTS.find((x) => x.id === id);
    const e = a ? agents.entry(id) : null;
    if (!a || !e || !e.upstreams.length || e.gone || e.state === "missing") return null;
    const ups = (config.get().upstreams || []).filter((/** @type {any} */ u) => e.upstreams.includes(u.id));
    if (!movable(a, ups, installs.receipt(id)?.command || null)) return null;
    // Antigravity's: the version it said at its last start, where it changed under Filament's install.
    const runs = a.install && "npm" in a.install ? e.runs : e.changed?.runs || e.installed?.version || null;
    return runs ? { a, ups, runs } : null;
  }

  /**
   * The newest release Filament may move an agent to, and how it installs; null where none is known. Throws, in words,
   * where its source can't be read — npm's, or a feed whose copy is stale and whose read again failed.
   * @param {import("../core/catalogues.js").KnownAgent} a
   * @returns {Promise<{ version: string, installable: Installable } | null>}
   */
  async function newest(a) {
    const hold = a.updateHold?.from || null;
    if (a.install && "npm" in a.install) {
      const pkg = a.install.npm;
      const version = await newestRelease(get, pkg, hold);
      return version ? { version, installable: { id: a.id, version, npx: { name: pkg, version, args: [], env: {} }, uvx: null, binary: null } } : null;
    }
    await registry.refresh({ staleOnly: true });
    const r = registry.view().agents.find((x) => x.id === a.id);
    if (r?.unread) throw new Error(r.unread);
    if (!r?.binary || !RELEASE.test(r.version) || (hold && !newerVersion(hold, r.version))) return null;
    return { version: r.version, installable: { id: r.id, version: r.version, npx: null, uvx: null, binary: r.binary } };
  }

  /**
   * An agent's newest release read, and kept for its card with when it was read (`newest`; none found is kept so too),
   * or why it couldn't be (`unread`), which the read then throws. Its card hears it where that changed what it says.
   * @param {string} id @param {import("../core/catalogues.js").KnownAgent} a
   */
  async function readNewest(id, a) {
    const s = states[id];
    const said = () => `${s.newest?.version ?? ""}|${s.unread?.why ?? ""}`;
    const was = said();
    try {
      const found = await newest(a);
      s.newest = { version: found?.version ?? null, at: now() };
      s.unread = null;
      return found;
    } catch (err) {
      s.unread = { why: words(err), at: now() };
      throw err;
    } finally {
      save();
      if (said() !== was) publish(id);
    }
  }

  /** The reads for the cards under way, which another asked meanwhile joins. @type {Promise<void> | null} */
  let reading = null;
  /**
   * The newest releases read for Settings › Coding agents as it opens, where the last read is older than a look's
   * time (`LOOK_EVERY_MS`), or failed `READ_AGAIN_MS` ago — whatever the switch says, so a card offers its Update with
   * the switch off; never under `FILAMENT_AGENT_UPDATES=0`. Nothing is installed.
   */
  function readIfStale() {
    if (stopped || env.FILAMENT_AGENT_UPDATES === "0") return Promise.resolve();
    reading ||= (async () => {
      for (const id of Object.keys(states)) {
        const s = states[id];
        const due = s.unread ? s.unread.at + READ_AGAIN_MS : (s.newest?.at || 0) + LOOK_EVERY_MS;
        if (stopped || now() < due) continue;
        const st = standing(id);
        if (st) await readNewest(id, st.a).catch((err) => log("warn", `agent updates: ${id}'s newest release could not be read (${words(err)})`));
      }
    })()
      .catch((err) => log("warn", `agent updates: the newest releases could not be read (${words(err)})`))
      .finally(() => (reading = null));
    return reading;
  }

  /**
   * A version's check kept, and said in the log; a failure that may pass at another try counted under this Filament.
   * @param {string} id @param {string} version
   * @param {{ ok: true } | { ok: false, step: UpdateStep, why: string, transient: boolean }} c
   */
  function record(id, version, c) {
    const s = states[id];
    const was = s.checked[version];
    const tries = was && !was.ok && was.filament === filament ? was.tries + 1 : 1;
    s.checked[version] = c.ok ? { ok: true, at: now(), filament } : { ...c, tries, at: now(), filament };
    newestKept(s.checked);
    if (c.ok) log("info", `agent updates: ${id} ${version} passed Filament's check`);
    else log("warn", `agent updates: ${id} ${version} did not ${didNot(c.step)}: ${c.why}${c.transient && tries < TRIES ? " (tried again at the next look)" : ""}`);
  }
  /** What a version did not do, as the log says it. @param {UpdateStep} step */
  const didNot = (step) => (step === "install" ? "install" : step === "move" ? "take its accounts" : STEP_WORDS[step]);

  /**
   * An agent looked at. The version this Filament was tested with, where it is newer than the one the agent runs, is
   * taken at once; past it, with the second switch on (`newestOn`), a newer release known for `SETTLE_MS` — the newer of
   * the two where both are. Never one put back, and not one that failed under this Filament, unless that may pass at
   * another try or the person asked. What is taken is installed aside and checked; one that passes waits to be moved
   * to. Asked, the newest release is taken however new. npm's or the feed's newest that can't be read stops a look only
   * where no tested version goes on without it.
   * @param {string} id @param {boolean} asked
   */
  async function look(id, asked) {
    const first = standing(id);
    if (!first) return;
    /** @type {{ version: string, installable: Installable } | null} */
    let found = null;
    try {
      found = await readNewest(id, first.a);
    } catch (err) {
      if (asked || !testedNewer(id, first.runs)) throw err;
      log("warn", `agent updates: ${id}'s newest release could not be read (${words(err)}); the version this Filament was tested with goes on`);
    }
    // As it stands now: a move may have ended while npm or the feed was read. From here to the install's start nothing
    // waits, so no move comes between.
    const st = standing(id);
    const s = states[id];
    if (stopped || !st) return;
    const newer = found && newerVersion(found.version, st.runs) && !s.refused.includes(found.version) ? found : null;
    // The version Filament's receipt names already: its copy is there, and accounts not on it are their card's.
    if (newer && installs.receipt(id)?.version !== newer.version && !(newer.version in s.seen)) {
      s.seen[newer.version] = now();
      newestKept(s.seen);
      save();
    }
    const mine = testedNewer(id, st.runs);
    const settled = newer && (asked || (newestOn() && now() - (s.seen[newer.version] ?? now()) >= SETTLE_MS)) ? newer : null;
    // The newer of the two; the tested tree where both name one version, the card's Update too. Asked, the newest alone.
    /** @type {{ version: string, installable: Installable, tested: string | null } | null} */
    const take = settled && (!mine || newerVersion(settled.version, mine.version)) ? { ...settled, tested: null } : asked && !settled ? null : mine;
    if (!take || installs.receipt(id)?.version === take.version) return;
    // What waits stays where a look of Filament's own would take less: the version the person asked for, or a newer one.
    if (!asked && s.next && (s.next.asked || newerVersion(s.next.version, take.version))) return;
    // The same program waiting already: asked, it is the person's now.
    if (s.next?.version === take.version && (asked || !take.tested || s.next.tested === take.tested)) {
      if (asked && !s.next.asked) {
        s.next.asked = true;
        save();
        publish(id);
      }
      return;
    }
    // The tree readied for the next Filament, where this one was tested with it too: installed and checked already, it
    // waits here now. In turn with the moves, as a move under way sets what waits as it ends.
    if (take.tested && s.ahead?.version === take.version && s.ahead.tested === take.tested) {
      await inMoves(async () => {
        const h = s.ahead;
        if (h?.version !== take.version || h.tested !== take.tested) return;
        if (!asked && s.next && (s.next.asked || newerVersion(s.next.version, take.version))) return;
        s.next = { version: take.version, installable: take.installable, asked: asked || !!s.next?.asked, tested: take.tested };
        s.checked[take.version] = h.checked;
        newestKept(s.checked);
        s.ahead = null;
        save();
        await installs.dropOthers(id);
        publish(id);
      });
      return;
    }
    await installAside(id, st, take, { asked, ahead: null });
  }

  /**
   * A version installed aside and checked, then, where it passed, waiting to be moved to (`next`: whether the person
   * asked for it, and for a release's tested program its hash), or, readied for the next Filament (`prepare`), waiting
   * for that one (`ahead`: its version). A look doesn't take one that failed under this Filament, unless that may pass
   * at another try or the person asked; a readying does, as the next Filament's first look would, and its check is kept
   * apart from this Filament's (`ahead`'s own where it passed, the log alone where it didn't: the next Filament checks
   * it again). Never beside an install from its card.
   * @param {string} id @param {{ a: import("../core/catalogues.js").KnownAgent, runs: string }} st
   * @param {{ version: string, installable: Installable, tested: string | null }} take
   * @param {{ asked: boolean, ahead: string | null }} o
   */
  async function installAside(id, st, take, { asked, ahead }) {
    const s = states[id];
    const was = s.checked[take.version];
    if (was && !was.ok && was.filament === filament && !asked && !ahead && (!was.transient || was.tries >= TRIES)) return;
    const which = ahead ? `, the version Filament ${ahead} was tested with,` : take.tested ? ", the version this Filament was tested with," : "";
    // Never beside an install from its card: both write its folders, and each deletes those it doesn't keep.
    if (agents.installing(id)) {
      if (ahead) log("info", `agent updates: ${id} ${take.version}${which} isn't readied: its card installs it now. Filament ${ahead} takes it at its first look`);
      return;
    }
    // Another tree of a version waiting (the tested one where npm's or the feed's waits, this Filament's where the next
    // one's waits) goes into the same folder: what waits there is forgotten first, so an install that fails half way
    // leaves nothing waiting on a folder it emptied.
    if (s.next?.version === take.version || s.ahead?.version === take.version) {
      if (s.next?.version === take.version) s.next = null;
      if (s.ahead?.version === take.version) {
        const gives = `agent updates: ${id} ${take.version} as readied for Filament ${s.ahead.for} gives way to the tree of it`;
        log("info", ahead ? `${gives} Filament ${ahead} was tested with` : `${gives} this Filament takes: Filament ${s.ahead.for} takes its own at its first look`);
        s.ahead = null;
      }
      save();
    }
    /**
     * Its check kept: this Filament's own (`record`), or a readying's, said in the log.
     * @param {{ ok: true } | { ok: false, step: UpdateStep, why: string, transient: boolean }} c
     */
    const outcome = (c) => {
      if (!ahead) return record(id, take.version, c);
      if (c.ok) log("info", `agent updates: ${id} ${take.version}${which} passed Filament's check: it waits for Filament ${ahead}${s.ahead ? `, in place of ${s.ahead.version} readied for Filament ${s.ahead.for}` : ""}`);
      else log("warn", `agent updates: ${id} ${take.version}${which} did not ${didNot(c.step)}: ${c.why}. Filament ${ahead} checks it again at its first look`);
    };
    const stop = new AbortController();
    busy.set(id, { version: take.version, for: ahead, step: "installing", stop });
    try {
      stepped(id);
      const p = installs.plan(take.installable, { scripts: false });
      if (!p) return outcome({ ok: false, step: "install", why: "Filament has no way to install it on this computer", transient: false });
      log("info", `agent updates: ${id} ${take.version}${which} installs beside ${st.runs}, to be checked`);
      const limit = AbortSignal.timeout(INSTALL_MS);
      /** @type {string} */
      let command;
      try {
        command = await installs.installQuietly(p, { say: () => {}, signal: AbortSignal.any([stop.signal, limit]) });
      } catch (err) {
        if (stop.signal.aborted) return;
        return outcome({ ok: false, step: "install", why: limit.aborted ? `the install took longer than ${INSTALL_MS / 60_000} minutes` : words(err), transient: true });
      }
      const b = busy.get(id);
      if (b) b.step = "checking";
      stepped(id);
      /** @type {import("../adapters/agents/vet/check.js").CheckResult} */
      let r;
      try {
        r = await check({ id, command, args: [...st.a.args], version: take.version, signal: stop.signal, log });
      } catch (err) {
        if (stop.signal.aborted) return;
        throw err;
      }
      if (!r.ok) return outcome({ ok: false, step: r.step, why: r.why, transient: r.slow });
      outcome({ ok: true });
      if (!ahead) s.next = { version: take.version, installable: take.installable, asked: asked || !!s.next?.asked, ...(take.tested ? { tested: take.tested } : {}) };
      else if (take.tested) s.ahead = { version: take.version, tested: take.tested, for: ahead, checked: { ok: true, at: now(), filament } };
    } finally {
      busy.delete(id);
      save();
      // A version that failed goes, and one waiting that a newer one replaced; a stop leaves its folder to the next start.
      if (!stopped) await installs.dropOthers(id);
      publish(id);
    }
  }

  /**
   * The version waiting forgotten — a failure kept where there was one — and its folder deleted.
   * @param {string} id @param {{ step: UpdateStep, why: string, transient: boolean } | null} failed
   */
  async function forget(id, failed) {
    const s = states[id];
    if (failed && s.next) record(id, s.next.version, { ok: false, ...failed });
    s.next = null;
    save();
    await installs.dropOthers(id);
    publish(id);
  }

  /**
   * An agent moved to the version waiting, where it may be now: no install from its card runs and no turn runs on it,
   * and — unless the person asked for it — the switch is on and nobody has used it for an hour (`QUIET_MS`), since this
   * Filament started at the earliest. What waits for the next Filament (`ahead`) never moves here. Its receipt then
   * names the version and its accounts run it (app/coding-agents.js `moveTo`) — a move that can't be made puts the
   * receipt back as it was —, and what they ran is kept to put back. Answers whether it moved. `quiet: false`: at this
   * release's first start, before the agent's turns go on (`beforeTurns`), whoever used it last.
   * @param {string} id @param {{ quiet?: boolean }} [o]
   */
  async function moveIfQuiet(id, { quiet = true } = {}) {
    const s = states[id];
    if (!s || busy.has(id) || agents.installing(id)) return false;
    // The switch turned off: what waits for the next Filament is forgotten, and what waits here but the person's
    // Update's version; their folders with them (a move deletes those nothing keeps).
    if (!autoOn() && s.ahead) {
      s.ahead = null;
      save();
      publish(id);
      if (!s.next) return installs.dropOthers(id).then(() => false);
    }
    if (!s.next) return false;
    if (!s.next.asked && !autoOn()) return forget(id, null).then(() => false);
    const st = standing(id);
    if (!st || st.ups.some((/** @type {any} */ u) => destinationFor(u).agent.running(u.id))) return false;
    if (!s.next.asked && quiet) {
      const used = Math.max(startedAt, ...st.ups.map((/** @type {any} */ u) => destinationFor(u).agent.lastUsedOf?.(u.id) || 0));
      if (now() - used < QUIET_MS) return false;
    }
    const next = s.next;
    // The person updated it some other way meanwhile, to this version or past it: nothing to move to.
    if (!newerVersion(next.version, st.runs)) return forget(id, null).then(() => false);
    const p = installs.plan(next.installable);
    if (!p) return forget(id, { step: "install", why: "Filament has no way to install it on this computer", transient: false }).then(() => false);
    const before = installs.receipt(id);
    /** @type {Previous} */
    const previous = { version: st.runs, receipt: before, upstreams: Object.fromEntries(st.ups.map((/** @type {any} */ u) => [u.id, { command: u.acp?.command ?? null, args: u.acp?.args ? [...u.acp.args] : null }])) };
    /** @type {Receipt} */
    let r;
    try {
      r = installs.settle(p);
    } catch (err) {
      return forget(id, { step: "install", why: words(err), transient: true }).then(() => false);
    }
    // Kept (`kept`) before the move, which deletes the folders of its versions nothing keeps.
    const was = s.previous;
    s.previous = previous;
    try {
      await agents.moveTo(id, r);
    } catch (err) {
      s.previous = was;
      installs.putReceipt(id, before);
      return forget(id, { step: "move", why: words(err), transient: true }).then(() => false);
    }
    s.moved = { version: r.version, from: st.runs, at: now(), command: r.command, proven: false, failures: 0, why: null };
    s.putBack = null;
    s.next = null;
    save();
    log("info", `agent updates: ${id} moved from ${st.runs} to ${r.version}${next.asked ? ", as asked on its card" : ""}`);
    publish(id);
    return true;
  }

  /** An agent's accounts, as the configuration has them now. @param {string} id @returns {any[]} */
  function upstreamsOf(id) {
    const e = agents.entry(id);
    return e ? (config.get().upstreams || []).filter((/** @type {any} */ u) => e.upstreams.includes(u.id)) : [];
  }

  /**
   * A start of an agent's program, as its bridge heard it (`onStart`): the first good one of a version moved to ends its
   * probation; one it failed before that counts, and at `FAILED_STARTS` in a row it is put back once no turn runs on it.
   * @param {string} upstreamId @param {{ ok: boolean, command: string, why: string | null }} start
   */
  function started(upstreamId, start) {
    if (stopped) return;
    for (const [id, s] of Object.entries(states)) {
      const m = s.moved;
      if (!m || m.proven || start.command !== m.command) continue;
      if (start.ok) m.proven = true;
      else {
        m.failures += 1;
        m.why = start.why || "it did not start";
        log("warn", `agent updates: ${id} ${m.version} failed to start on ${upstreamId} (${m.why})${m.failures >= FAILED_STARTS ? `: ${m.from} is put back once no turn runs on it` : ""}`);
      }
      save();
      if (!m.proven && m.failures >= FAILED_STARTS) void inMoves(() => putBackIfDue(id));
      return;
    }
  }
  /** The versions whose put back by itself was refused under this Filament (`<id>@<version>`): tried again by the next, or the card's Put back. @type {Set<string>} */
  const backRefused = new Set();
  /** Whether a turn runs on an agent now, or an install from its card. @param {string} id */
  const working = (id) => agents.installing(id) || upstreamsOf(id).some((u) => destinationFor(u).agent.running(u.id));
  /**
   * A version moved to that failed to start `FAILED_STARTS` times before its first good start, put back once no turn
   * runs on the agent and no install from its card. Never throws: a refusal is said in the log.
   * @param {string} id
   */
  async function putBackIfDue(id) {
    const m = states[id]?.moved;
    if (stopped || !m || m.proven || m.failures < FAILED_STARTS || backRefused.has(`${id}@${m.version}`)) return;
    try {
      if (working(id)) return;
      await putBack(id, { why: `it failed to start ${m.failures} times: ${m.why}`, asked: false });
    } catch (err) {
      backRefused.add(`${id}@${m.version}`);
      log("warn", `agent updates: ${id} could not be put back from ${m.version} (${words(err)})`);
    }
  }

  /**
   * An agent put back to the version its last move moved it from, at the person's word (`asked`) or as that version
   * failed to start — never under a running turn or beside an install from its card: its receipt as it was (or none,
   * for the program installed for the whole computer), each account still on the version moved to on what it ran
   * (app/coding-agents.js `moveBack`, which refuses where that program is gone — the receipt then stays the moved-to
   * one's), that version never moved to again, its folder deleted. A move the receipt no longer names (an install from
   * the card since) is forgotten instead: nothing of it is left to put back.
   * @param {string} id @param {{ why: string, asked: boolean }} o
   */
  async function putBack(id, { why, asked }) {
    const s = states[id];
    const m = s?.moved;
    const prev = s?.previous;
    const name = agents.entry(id)?.name || id;
    if (!m || !prev) throw failure(400, `Filament hasn't moved ${name} to a version it can put back`);
    if (agents.installing(id)) throw failure(409, `${name} is being installed: put it back once that ends`);
    if (working(id)) throw failure(409, `a turn is running on ${name}: put it back once it ends`);
    const from = installs.receipt(id);
    if (from?.command !== m.command) {
      s.moved = null;
      s.previous = null;
      save();
      publish(id);
      throw failure(409, `${name} changed since Filament moved it to ${m.version}: nothing of that move is left to put back`);
    }
    const back = prev.receipt ? installs.receiptFrom(id, prev.receipt) : null;
    if (prev.receipt && !back) throw failure(400, `what ${name} ran before ${m.version} can't be read back`);
    if (back && !existsSync(back.command)) throw failure(400, `${name} ${prev.version} isn't on this computer any more`);
    installs.putReceipt(id, back);
    try {
      await agents.moveBack(id, { receipt: back, from, upstreams: prev.upstreams });
    } catch (err) {
      installs.putReceipt(id, from);
      throw err;
    }
    s.refused = [...new Set([...s.refused, m.version])];
    s.putBack = { version: m.version, to: prev.version, at: now(), why, asked };
    s.moved = null;
    s.previous = null;
    save();
    await installs.dropOthers(id);
    log(asked ? "info" : "warn", `agent updates: ${id} put back from ${m.version} to ${prev.version} (${why})`);
    publish(id);
  }

  /** Each version waiting moved to, and each that failed to start put back, where it may be. */
  async function moveAll() {
    for (const id of Object.keys(states)) {
      if (stopped) return;
      try {
        await putBackIfDue(id);
        await moveIfQuiet(id);
      } catch (err) {
        log("warn", `agent updates: ${id} could not be moved (${words(err)})`);
      }
    }
  }

  /** A round: every agent looked at in turn, then each version waiting moved to where it may be. Nothing while the switch is off. */
  function lookAll() {
    if (stopped || !autoOn()) return Promise.resolve();
    looking ||= inTurn(async () => {
      for (const id of Object.keys(states)) {
        if (stopped) return;
        try {
          await look(id, false);
        } catch (err) {
          log("warn", `agent updates: ${id}'s newer versions could not be looked for (${words(err)})`);
        }
      }
      await inMoves(moveAll);
    }).finally(() => (looking = null));
    return looking;
  }

  /**
   * The person's Update on an agent's card: its newest release installed aside and checked now, however new and
   * whatever the switch says, one that failed before checked again; moved to as soon as no turn runs on it (else at the
   * next look at what waits, every five minutes). Its card says it is asked for (`wanted`) from now until it has
   * looked and moved where it may. Answers once it is done; throws, in words, where its newer versions can't be looked
   * for.
   * @param {string} id
   */
  function update(id) {
    if (!Object.hasOwn(states, id)) return Promise.reject(new Error(`Filament doesn't update ${id} itself`));
    wanted.add(id);
    publish(id);
    return inTurn(async () => {
      if (stopped) return;
      await look(id, true);
      await inMoves(() => moveIfQuiet(id));
    }).finally(() => {
      wanted.delete(id);
      publish(id);
    });
  }

  /**
   * The programs the next Filament was tested with, readied while its update downloads (the owner's of 12-03: each
   * update of Filament brings the agents' programs it was tested with, and adds no wait to it): `raw`, that release's set
   * as its update fetched it (services/updates.js `fetchTested`), read whole or refused in words, and each of its
   * programs newer than the one its agent runs installed aside and checked, in turn with the looks, then waiting for
   * that Filament (`ahead`), apart from what waits here, which it never touches: this one never moves to what it wasn't
   * tested with, and the next takes each as its own where its set names the same tree (`stateFrom`), installed and
   * checked already, and moves to it as to any. Nothing while the switch is off. → whether it readies them: their
   * installs go on after, and what can't be readied is said in the log (the next Filament takes it at its first look).
   * @param {string} version  the next Filament's @param {unknown} raw
   */
  function prepare(version, raw) {
    if (!newerVersion(version, filament)) throw failure(400, `Filament ${version} isn't newer than this one (${filament})`);
    if (Buffer.byteLength(JSON.stringify(raw ?? null)) > TESTED_MAX_BYTES) throw failure(400, `Filament ${version}'s ${TESTED_ASSET} is more than ${TESTED_MAX_BYTES / 1024 / 1024} MB: it was not read`);
    /** @type {import("../adapters/agents/tested.js").TestedSet} */
    let set;
    try {
      set = readTested(raw);
    } catch (err) {
      throw failure(400, `Filament ${version}'s ${TESTED_ASSET}: ${words(err)}`);
    }
    if (stopped || !autoOn()) return false;
    const ids = Object.keys(states).filter((id) => Object.hasOwn(set.agents, id));
    void inTurn(async () => {
      for (const id of ids) {
        if (stopped) return;
        try {
          await ready(id, set.agents[id], version);
        } catch (err) {
          log("warn", `agent updates: ${id}'s program Filament ${version} was tested with could not be readied (${words(err)})`);
        }
      }
    });
    return true;
  }

  /**
   * One program of the next Filament's set readied (`prepare`): where it is newer than the version its agent runs and
   * not one Filament's receipt names already. Not one waiting here as that tree (the next Filament reads it back by its
   * hash); one readied already as that tree now waits for this Filament. Not one put back, one with no download for
   * this system, or one whose folder another tree of it waiting here holds, each said in the log.
   * @param {string} id @param {import("../adapters/agents/tested.js").TestedAgent} t @param {string} version  the next Filament's
   */
  async function ready(id, t, version) {
    const st = standing(id);
    const s = states[id];
    if (stopped || !st || !newerVersion(t.version, st.runs) || installs.receipt(id)?.version === t.version) return;
    const not = `agent updates: ${id} ${t.version}, the version Filament ${version} was tested with, isn't readied:`;
    if (s.refused.includes(t.version)) return log("info", `${not} it was put back, and isn't moved to again`);
    const installable = testedInstallable(t);
    if (!installable) return log("info", `${not} it has no download for this system`);
    const tested = testedHash(t);
    if (s.next?.version === t.version && s.next.tested === tested) return;
    if (s.next?.version === t.version) return log("info", `${not} another tree of it waits to be moved to here. Filament ${version} takes its own at its first look`);
    if (s.ahead?.version === t.version && s.ahead.tested === tested) {
      if (s.ahead.for !== version) {
        s.ahead.for = version;
        save();
        publish(id);
      }
      return;
    }
    await installAside(id, st, { version: t.version, installable, tested }, { asked: false, ahead: version });
  }

  /** An agent's step heard: its card, and the turns that wait for it at this release's first start. @param {string} id */
  function stepped(id) {
    publish(id);
    for (const f of holding.get(id)?.heard ?? []) f();
  }

  /** This release's first start's work (`beforeTurns`), once begun. @type {Promise<void> | null} */
  let atStart = null;
  /**
   * This release's first start (`releaseStart`): each agent whose program this Filament was tested with is newer than
   * the one it runs moves to it before its turns go on — the turns a restart cut that go on by themselves, a wake, a
   * routine, the person's message — whoever used it last (the owner's of 12-03: Filament goes on with the threads that
   * were running as it restarts, so the agents' programs are updated first, and the person is told). Where the Filament
   * before readied it as its update downloaded (`prepare`), the move alone; else it is installed and checked first, once
   * the start's sweep of the agents' folders (`after`) is done, which would take a folder an install writes into. One
   * agent after another, as every install and check goes (`inTurn`), those readied first. Until an agent's move ends, a
   * turn on one of its accounts waits for it (`heldFor`), said in its chat, unless the person sends one without it, on
   * the program that runs: its turns all go on then, and it moves as any version waiting does. A program that fails to
   * install, its check or its move is said on its card and in the log, and its turns go on with the program that ran.
   * While the switch is off, only the person's own Update of it that waits; nothing at another start. → its end, which
   * never rejects; `updates.json` is written under this Filament from then on, unless Filament stopped meanwhile.
   * @param {Promise<unknown>} [after]
   */
  function beforeTurns(after = Promise.resolve()) {
    if (atStart) return atStart;
    /** @type {[string, { a: import("../core/catalogues.js").KnownAgent, runs: string }, { version: string, installable: Installable, tested: string | null } | null][]} */
    const plans = [];
    const on = autoOn();
    if (releaseStart && !stopped)
      for (const id of Object.keys(states)) {
        try {
          const st = standing(id);
          if (!st) continue;
          const s = states[id];
          // A tree waiting under its hash is this Filament's own (`stateFrom` reads back no other's at another's start).
          const waits = s.next?.tested && newerVersion(s.next.version, st.runs) && (on || s.next.asked) ? s.next : null;
          const mine = on ? testedNewer(id, st.runs) : null;
          // As a look would take it over what waits (`look`): none asked for, none newer, and not the same tree waiting
          // already; never one its receipt names already.
          const take = mine && installs.receipt(id)?.version !== mine.version && !(waits && (waits.asked || newerVersion(waits.version, mine.version) || waits.tested === mine.tested)) ? mine : null;
          const to = take?.version ?? waits?.version;
          if (!to) continue;
          /** @type {() => void} */
          let end = () => {};
          const done = new Promise((/** @type {(v: void) => void} */ r) => (end = r));
          holding.set(id, { version: to, step: "waiting", skipped: false, heard: new Set(), done, end });
          plans.push([id, st, take]);
          log("info", `agent updates: this is Filament ${filament}'s first start here: ${id} moves to ${to} before its turns go on`);
        } catch (err) {
          log("warn", `agent updates: ${id} could not be read at Filament ${filament}'s first start here (${words(err)}): its turns go on as they are`);
        }
      }
    plans.sort(([, , x], [, , y]) => Number(!!x) - Number(!!y));
    const work = plans.length
      ? inTurn(async () => {
          await after.catch(() => {});
          for (const [id, st, take] of plans) await startOne(id, st, take);
        })
      : Promise.resolve();
    atStart = work.finally(() => {
      if (!releaseStart || stopped) return;
      writtenAs = filament;
      save();
    });
    return atStart;
  }

  /**
   * One agent's move at this release's first start (`beforeTurns`): its program installed and checked first where it
   * isn't (`take`), then moved to; its turns let go at the end, whatever came of it. One sent without it before its
   * install began is left to the looks, so it holds up no other agent's turns.
   * @param {string} id @param {{ a: import("../core/catalogues.js").KnownAgent, runs: string }} st
   * @param {{ version: string, installable: Installable, tested: string | null } | null} take
   */
  async function startOne(id, st, take) {
    const h = holding.get(id);
    try {
      if (take && !stopped && !h?.skipped) await installAside(id, st, take, { asked: false, ahead: null });
      if (stopped || !h || h.skipped || !states[id].next) return;
      h.step = "moving";
      stepped(id);
      // Never under a turn: one that waits for nothing (the agent's own, an outside client's) leaves it waiting. Every
      // other way it isn't moved forgets what waited, and says why.
      const moved = await inMoves(() => moveIfQuiet(id, { quiet: false }));
      if (!moved && states[id].next?.version === h.version) log("info", `agent updates: ${id} wasn't moved to ${h.version} before its turns went on (a turn ran on it, or an install from its card): it moves as any version waiting does`);
    } catch (err) {
      log("warn", `agent updates: ${id} could not be moved before its turns went on (${words(err)})`);
    } finally {
      holding.delete(id);
      h?.end();
      publish(id);
    }
  }

  /**
   * What a turn on account `upstreamId` waits for before it starts, at this release's first start (`beforeTurns`): its
   * agent's name, the version it moves to, the step it is at, its end, a listener of its steps (→ its removal), and the
   * person's Send without it (`skip`: every turn on the agent goes on with the program that runs, and it moves as any
   * version waiting does; one already moving goes on to its end, which `skip` answers then). Null where nothing holds it.
   * @param {string} upstreamId
   */
  function heldFor(upstreamId) {
    const id = Object.keys(states).find((x) => holding.has(x) && agents.entry(x)?.upstreams.includes(upstreamId));
    const h = id ? holding.get(id) : null;
    if (!id || !h || h.skipped) return null;
    return {
      agent: agents.entry(id)?.name || id,
      version: h.version,
      step: () => busy.get(id)?.step ?? h.step,
      done: h.done,
      /** @param {() => void} f */
      on: (f) => (h.heard.add(f), () => void h.heard.delete(f)),
      skip: () => {
        if (h.step === "moving") return h.done;
        if (!h.skipped) log("info", `agent updates: a turn on ${id} went on with the program that runs: its turns all go on, and it moves to ${h.version} later`);
        // An install under way goes on, and the move then waits as any version waiting does; one not begun is left to
        // the looks (`startOne`). Nothing holds its turns from now on.
        h.skipped = true;
        h.end();
        publish(id);
        return Promise.resolve();
      },
    };
  }

  /** @param {string} id @returns {UpdatesView | null} */
  function of(id) {
    const s = states[id];
    if (!s) return null;
    const failed = Object.entries(s.checked)
      .filter(([v, c]) => !c.ok && !s.refused.includes(v))
      .sort(([x], [y]) => newestFirst(x, y))[0];
    const f = failed && !failed[1].ok ? { version: failed[0], c: failed[1] } : null;
    const v = s.newest?.version;
    const m = s.moved;
    const h = holding.get(id);
    return {
      newest: v && !s.refused.includes(v) ? v : null,
      readAt: s.newest?.at ?? null,
      unread: s.unread?.why ?? null,
      asked: wanted.has(id),
      checking: busy.get(id)?.version ?? null,
      checkingFor: busy.get(id)?.for ?? null,
      beforeTurns: h && !h.skipped ? { version: h.version, step: busy.get(id)?.step ?? h.step } : null,
      waiting: s.next ? { version: s.next.version, asked: s.next.asked } : null,
      ahead: s.ahead ? { version: s.ahead.version, for: s.ahead.for } : null,
      failed: f ? { version: f.version, step: f.c.step, why: f.c.why, at: f.c.at, again: f.c.transient && (f.c.filament !== filament || f.c.tries < TRIES) } : null,
      moved: m ? { ...m, due: !m.proven && m.failures >= FAILED_STARTS && !backRefused.has(`${id}@${m.version}`) } : null,
      previous: s.previous?.version ?? null,
      putBack: s.putBack,
      refused: [...s.refused],
    };
  }

  /** The looks start: the first two minutes from now, then every six hours; a version waiting is looked at every five minutes. */
  function start() {
    if (stopped || timers.length) return;
    timers.push(setTimeout(() => void lookAll(), FIRST_LOOK_MS), setInterval(() => void lookAll(), LOOK_EVERY_MS), setInterval(() => void inMoves(moveAll), MOVE_EVERY_MS));
    for (const t of timers) t.unref?.();
  }
  /** The server's stop: no look starts, and an install or check under way ends with what it started. */
  function stop() {
    stopped = true;
    for (const t of timers.splice(0)) clearTimeout(t);
    for (const b of busy.values()) b.stop.abort(new Error("Filament stops"));
    for (const h of holding.values()) h.end();
  }

  return {
    kept,
    of,
    /** A release boundary crossed at this startup. Older update records predate the version field.
     * @param {string} version */
    upgradedPast: (version) => releaseStart && versionFrom(filament, version) && (left.filament == null || newerVersion(version, left.filament)),
    /**
     * Whether Filament looks for updates by itself, whether its environment keeps the switch from turning that on, and
     * whether a look also takes a release past the tested one (Settings › Coding agents' second switch).
     */
    auto: () => ({ on: autoOn(), held: env.FILAMENT_AGENT_UPDATES === "0", newest: newestOn() }),
    update,
    prepare,
    /**
     * The program this Filament was tested with for agent `id`, as it installs on this computer, which a first install
     * from its card takes (app/coding-agents.js): null where its set names none, none for this system, or it was put back.
     * @param {string} id @returns {{ version: string, installable: Installable } | null}
     */
    tested(id) {
      const t = testedOf(id);
      const installable = t && !states[id]?.refused.includes(t.version) ? testedInstallable(t) : null;
      return t && installable ? { version: t.version, installable } : null;
    },
    readIfStale,
    beforeTurns,
    heldFor,
    started,
    /** The card's Put back: in turn with the other moves, never waiting for an install. @param {string} id */
    putBack: (id) => inMoves(() => putBack(id, { why: "asked on its card", asked: true })),
    lookAll,
    moveWaiting: () => inMoves(moveAll),
    start,
    stop,
  };
}

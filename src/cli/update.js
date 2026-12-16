// @ts-check
// `filament update` (the remote plan's sv-update): Filament for servers, as install.sh installed it — each version in a
// folder of its own under one folder (~/.local/share/filament, or $XDG_DATA_HOME/filament), `current` the link to the
// one that runs —, or install.ps1 on a Windows host (%LOCALAPPDATA%\filament, `current` a junction, bin\filament.cmd its
// launcher), updated where it is. The newest release of the repository its build-info.json names (or --version's),
// the tarball of the kind installed — with the memory engine, or without — for the machine its build is for (Linux x64
// or arm64, Windows x64, a Mac with Apple silicon), checked by the SHA-512 that machine's latest-server*.yml gives,
// unpacked beside the version that runs and renamed into place, then `current` moved to it in one rename. As the
// download begins, the agents' programs a newer release was tested with go to the Filament that runs, which installs
// them beside it (`readyAgents`); the update waits on that a few seconds past its own work at most (`here.readyMs`).
// systemd's Filament restarts on it once no turn runs (filament restart's own way: --force does not wait, and restarts
// one that does not answer too; --wait asks again until nothing runs, where it would be refused, and watches a start of
// systemd's own meanwhile as a restart's); one started by hand is told to start again. The version current points at
// already, where systemd runs another — its restart refused before —, is restarted on. The version before is kept, and --back
// points current at it again; older ones are removed, as install.sh removes them — one that cannot be is said. Nothing
// is half done: a download, a checksum, a glibc or an unpack that fails leaves current and the versions as they were,
// and the folder it worked in goes. A version systemd starts that does not come up is left for the one before: current
// pointed back, that one started, said in one line with what stands. On a Windows host its scheduled task's runner does
// what systemd does here (service.js), and on a Mac launchd's, and its restart says "service". Before a version starts
// on the data folder another wrote, the update says which stores' files it does not read and what it does with them
// (`unreadOf`). A checkout updates with git pull; the Filament app updates itself.
import { cleanupWarning, removeTree, removeFileSync, tryRemoveFileSync, removeTreeSync } from "../files/remove-tree.js";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isCheckout } from "../services/config/store.js";
import { STORE_FILES, STORE_FILES_BEFORE, asidesOf, setAside, setAsideIn, unreadBy } from "../services/store-files.js";
import { toDisk } from "../services/on-disk.js";
import { fetchInstaller, fetchTested, isNewer, lookForUpdate, serverAsset, serverTarball } from "../services/updates.js";
import { CliError, EXIT, clientAt, connect, whereFilament } from "./client.js";
import { processRuns, takeStartLock } from "./listening.js";
import { ownerHeaders } from "../services/owner.js";
import { UNIT, mainPid, onMac, onPath, onWindows, runTool, serviceNow, serviceSupervisor, tools, underSystemd, upWords } from "./service.js";
import { pause } from "./flows.js";
import { SUPERVISOR as TASK_SUPERVISOR } from "./service-task.js";
import { RUNTIME } from "../core/runtime.js";

/** The file at a server build's top that says what it is (scripts/dist-server.mjs MARKER). */
const MARKER = "build-info.json";

/** Whether the build for `target` is a Windows host's. @param {string} [target] */
const forWindows = (target = "") => target.startsWith("win32-");

/** A build's launcher in its bin folder, by the machine it is for: filament.cmd on Windows (scripts/dist-server.mjs layoutOf). @param {string} [target] */
const launcherOf = (target) => (forWindows(target) ? "filament.cmd" : "filament");

/**
 * The installer of the server builds for `windows` or Linux, and the one command that runs it from `repo`'s releases.
 * @param {boolean} windows @param {string} repo  owner/repo
 */
const installerOf = (windows, repo) =>
  windows
    ? { name: "install.ps1", run: `irm https://github.com/${repo}/releases/latest/download/install.ps1 | iex` }
    : { name: "install.sh", run: `curl -fsSL https://github.com/${repo}/releases/latest/download/install.sh | sh` };

/** How long the look at the releases waits on GitHub. */
const LOOK_MS = 30_000;

/** How long the Filament that runs is waited on to answer, before its restart: a busy one can take seconds. */
const ANSWER_MS = 10_000;

/** A release's version, as --version takes it (a v before it is taken too). */
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/** A client of the data folder's Filament that did not answer yet, with its owner key where it listens, read at each call. @param {string} dataDir */
const ownClientOf = (dataDir) => {
  const url = whereFilament(dataDir).url;
  return clientAt(url, null, fetch, undefined, { headers: () => ownerHeaders(dataDir, url) });
};

/** This Filament's own folder: a version's, where install.sh installed it — its launcher followed the links to it. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * What the update reads of this machine and of the Filament it runs from — a test's stand-ins: `root` this Filament's
 * folder, `glibc` this machine's, `fetch` how the releases are asked, `idleMs` how often a restart that waits (--wait)
 * asks again whether nothing runs, `readyMs` how long the handing over of the agents' programs a release was tested
 * with (`readyAgents`) may go on past the update's own work, which waits no longer on it: what isn't handed over by
 * then is said, and the new Filament takes those programs itself at its first look.
 * @type {{ root: string, glibc: () => string | null, fetch: typeof fetch, idleMs: number, readyMs: number }}
 */
export const here = { root: ROOT, glibc: glibcHere, fetch: (url, init) => fetch(url, init), idleMs: 5000, readyMs: 5000 };

/**
 * This machine's glibc as major.minor, read as install.sh reads it: getconf, else ldd's first line; null where the C
 * library is another, or neither says.
 */
function glibcHere() {
  const conf = spawnSync("getconf", ["GNU_LIBC_VERSION"], { encoding: "utf8", windowsHide: true });
  let v = /^glibc (\S+)/.exec(String(conf.stdout || "").trim())?.[1] || "";
  if (!v) {
    const ldd = spawnSync("ldd", ["--version"], { encoding: "utf8", windowsHide: true });
    const first = `${ldd.stdout || ""}${ldd.stderr || ""}`.split("\n")[0].trim();
    if (/GLIBC|GNU libc/.test(first)) v = first.split(/\s+/).pop() || "";
  }
  return /^\d+\.\d+/.exec(v)?.[0] || null;
}

/** Whether the glibc `a` is older than `b`, each major.minor. @param {string} a @param {string} b */
const older = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return x[0] < y[0] || (x[0] === y[0] && (x[1] || 0) < (y[1] || 0));
};

/** A folder's name as a version's: digits first, three parts, nothing a path could climb out by (install.sh's is_version). @param {string} n */
const isVersion = (n) => /^\d+\.\d+\.\d+[0-9A-Za-z.+-]*$/.test(n);

/** A build's build-info.json, or null. @param {string} dir @returns {any} */
const buildOf = (dir) => {
  try {
    return JSON.parse(readFileSync(join(dir, MARKER), "utf8"));
  } catch {
    return null;
  }
};

/** A path's real one, links followed; null where there is none. @param {string} p */
const realOf = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

/** Whether `p` is a link (a junction on Windows). @param {string} p */
const isLink = (p) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

/** Why a file call failed, in a word: its code where it has one. @param {any} e */
const whyNot = (e) => e?.code || e?.message || String(e);

/** A step of a way back, run: "" where it went, else why it did not (`whyNot`) — never thrown over the failure it follows. @param {() => void} step */
const undone = (step) => {
  try {
    step();
    return "";
  } catch (e) {
    return String(whyNot(e));
  }
};

/** Whether the folder `dir` is the build of the tarball `name`: its build-info.json names that file (install.sh's built_from). @param {string} dir @param {string} name */
const builtFrom = (dir, name) => {
  const build = buildOf(dir);
  return !isLink(dir) && build?.file === name && existsSync(join(dir, "bin", launcherOf(build.target)));
};

/**
 * The install this Filament is: its version's folder, the folder of its versions (`base`), its version, its kind, the
 * machine its build is for and the repository its releases are in. Refused in words where it is none install.sh
 * installed. `moved`: current may point at another server build of its versions — an update's, which this Filament
 * restarts on once no turn runs (`createSelfUpdate`); `pointed`: the version current points at; `runtime`: the one
 * this Filament runs on (core/runtime.js).
 * @param {string} root @param {{ moved?: boolean, runtime?: import("../core/runtime.js").Runtime }} [o]
 * @returns {{ dir: string, base: string, version: string, pointed: string, engine: boolean, target: string, owner: string, repo: string }}
 */
function installOf(root, { moved = false, runtime = RUNTIME } = {}) {
  const dir = resolve(root);
  const build = buildOf(dir);
  if (build?.kind !== "server") {
    if (isCheckout(dir)) throw new CliError(`This Filament runs from a checkout (${dir}): git pull updates it, then filament restart.`, EXIT.failed);
    if (runtime.electron || existsSync(join(dir, "desktop", "main.js"))) throw new CliError("The Filament app updates itself: Settings › About's Check now, or its tray's Check for updates.", EXIT.failed);
    throw new CliError(`This Filament (${dir}) is no server build: filament update updates Filament for servers, as ${installerOf(process.platform === "win32", "").name} installs it.`, EXIT.failed);
  }
  const owner = String(build.releases?.owner || ""),
    repo = String(build.releases?.repo || "");
  const named = build.releases?.provider === "github" && /^[\w.-]+$/.test(owner) && /^[\w.-]+$/.test(repo);
  const base = dirname(dir),
    version = basename(dir);
  const at = isLink(join(base, "current")) ? realOf(join(base, "current")) : null;
  const ours = !!at && (at === realOf(dir) || (moved && dirname(at) === realOf(base) && buildOf(at)?.kind === "server"));
  if (build.version !== version || !ours) {
    const by = installerOf(forWindows(build.target), named ? `${owner}/${repo}` : "invertibleMatrix/filament");
    throw new CliError(`This Filament for servers (${dir}) is not where ${by.name} installs it — a version's folder, with current beside it pointing at it: ${by.name} installs one (${by.run}), which filament update then updates.`, EXIT.failed);
  }
  if (!named) throw new CliError(`This build's ${MARKER} names no GitHub repository its releases are published to: there is nowhere to look for an update.`, EXIT.failed);
  return { dir, base, version, pointed: basename(/** @type {string} */ (at)), engine: build.engine !== false, target: String(build.target || ""), owner, repo };
}

/**
 * `current` in `base` pointed at the version `version` — by its name, as install.sh links it — in one rename: a link
 * made beside it, then renamed over it. Windows renames no link over another (a junction there, which needs no
 * developer mode, and holds a full path alone: the version's): the old one goes first, and is made again where the
 * new one cannot take its place. What it throws is why the new link did not take its place, whatever failed after; the
 * link made beside it never stays; and where the old one could not be made again, the error's `gone` says why:
 * nothing is at current's path then.
 * @param {string} base @param {string} version
 */
function point(base, version) {
  const link = join(base, "current");
  const next = `${link}.new-${process.pid}`;
  /** The link made beside it, taken away: one that cannot be says nothing over what failed before it. */
  const drop = () => {
    try {
      unlinkSync(next);
    } catch {}
  };
  if (isLink(next)) unlinkSync(next);
  if (process.platform === "win32") symlinkSync(join(base, version), next, "junction");
  else symlinkSync(version, next, "dir");
  try {
    renameSync(next, link);
  } catch (e) {
    if (process.platform !== "win32") {
      drop();
      throw e;
    }
    /** @type {string} */
    let was;
    try {
      was = readlinkSync(link);
      unlinkSync(link);
    } catch {
      // The old one stays where it cannot be taken away: the rename's own error is the one to say.
      drop();
      throw e;
    }
    try {
      renameSync(next, link);
    } catch (/** @type {any} */ again) {
      drop();
      try {
        symlinkSync(was, link, "junction");
      } catch (lost) {
        throw Object.assign(again, { gone: whyNot(lost) });
      }
      throw again;
    }
  }
}

/**
 * The links an update that ended before its rename left beside current (`point`'s `current.new-<pid>`; install.sh
 * makes its own by that name), taken away where the process that made one runs no more — a crash, a kill, the power.
 * One whose process runs is another update at work, and stays; so does one that cannot be taken away, which stops
 * nothing. Looked for where an update is about to change the folder, never by a look (--check).
 * @param {string} base
 */
function sweepLinks(base) {
  for (const n of readdirSync(base)) {
    const pid = Number(/^current\.new-(\d+)$/.exec(n)?.[1]);
    if (!pid || pid === process.pid || processRuns(pid) || !isLink(join(base, n))) continue;
    try {
      unlinkSync(join(base, n));
    } catch {}
  }
}

/**
 * What stands where current could not be pointed away from the version `from`: it still points at it, or — Windows,
 * the old link not made again (`point`'s `gone`) — nothing is at its path, said with the command that makes it.
 * @param {string} base @param {string} from @param {any} e
 */
const stands = (base, from, e) => (e?.gone ? `current is gone — the link it was could not be made again (${e.gone}): make it with mklink /J "${join(base, "current")}" "${join(base, from)}"` : `it still points at ${from}`);

/** A folder renamed aside in `base` to be removed (install.ps1 names its own alike), which a run cut short may leave. */
const ASIDE = /^\.prune-[0-9a-f]{8}$/;

/**
 * current moved from `before` to `version`: every other version's folder removed — a folder named as a version that
 * holds a server build's build-info.json, as install.sh's prune — and said, older or newer: `--back` goes to the one
 * before, the one other kept (`keptOf`). Each is renamed aside first: Windows renames no folder a running Filament has a
 * file open in, so one still running there (started by hand, never restarted) is kept whole, said, never half removed.
 * One that cannot be removed is said, and the rest goes on: current has moved, and the restart is still to come. What
 * a run cut short left aside goes too. → the versions removed.
 * @param {string} base @param {string} version @param {string} before @param {(s: string) => void} say
 */
function prune(base, version, before, say) {
  /** @type {string[]} */
  const removed = [];
  for (const n of readdirSync(base).sort()) {
    const d = join(base, n);
    if (ASIDE.test(n) && !isLink(d)) {
      undone(() => removeTreeSync(d));
      continue;
    }
    if (n === version || n === before || !isVersion(n) || isLink(d) || !existsSync(join(d, MARKER))) continue;
    const gone = join(base, `.prune-${randomBytes(4).toString("hex")}`);
    try {
      renameSync(d, gone);
    } catch (e) {
      say(`Filament ${n} is kept, in use (${whyNot(e)}): a Filament still runs from it, or a program has a file in it open. An update to another version removes it.`);
      continue;
    }
    try {
      removeTreeSync(gone);
    } catch (e) {
      say(`Filament ${n} could not be all removed (${whyNot(e)}): remove ${gone} by hand.`);
      continue;
    }
    removed.push(n);
    say(`Removed Filament ${n}, not one of the two kept (${d}).`);
  }
  return removed;
}

/** The tar that unpacks: Windows' own bsdtar, where Git Bash's GNU tar would read C: as a host (dist-server.mjs's tarBin). */
const tarBin = () => {
  if (process.platform === "win32") {
    const t = join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
    if (existsSync(t)) return t;
  }
  return "tar";
};

/** The tarball at `file` unpacked into `into` by the system's tar, as install.sh unpacks it: "" or why not. @param {string} file @param {string} into */
function untar(file, into) {
  const r = spawnSync(tarBin(), ["-xzf", file, "-C", into], { encoding: "utf8", windowsHide: true });
  return r.status === 0 ? "" : r.error?.message || String(r.stderr || "").trim().split("\n").pop() || `exit code ${r.status}`;
}

/**
 * The release `update` put in place beside the version `from`: downloaded into a folder of its own in `base`, checked
 * by its SHA-512, unpacked there, its glibc weighed against this machine's, renamed into <base>/<version>, and current
 * moved to it. Any of it that fails leaves current and the versions as they were, said in words; the folder goes either
 * way. Where the way back from a failure fails as well, that failure is still the one said, with what the way back
 * could not undo. A link a crashed update left beside current goes first (`sweepLinks`). → the version's folder.
 * @param {import("./commands.js").Run} r @param {{ base: string, version: string }} install
 * @param {import("../services/updates.js").Update} update @param {(s: string) => void} say
 */
async function putInPlace(r, { base, version: from }, update, say) {
  const dir = join(base, update.version);
  /** @param {string} why @param {string} [left]  what of the way back failed and what that leaves, where some of it did */
  const refuse = (why, left = "") => new CliError(`Filament ${update.version} was not installed: ${why}${left ? `, and ${left}. current` : ". Nothing changed — current"} still points at ${from}.`, EXIT.failed);
  sweepLinks(base);
  const work = mkdtempSync(join(base, ".update-"));
  try {
    say(`Downloading Filament ${update.version} (${update.name}${update.size ? `, ${(update.size / 1024 / 1024).toFixed(1)} MB` : ""})…`);
    /** @type {string} */
    let file;
    try {
      file = await fetchInstaller(update, work, { fetchImpl: here.fetch, signal: r.signal });
    } catch (/** @type {any} */ e) {
      if (r.signal?.aborted) throw new CliError(`Stopped: nothing changed — current still points at ${from}.`, EXIT.interrupted);
      throw refuse(String(e?.message || e));
    }
    const unpack = join(work, "unpack");
    mkdirSync(unpack);
    const torn = untar(file, unpack);
    if (torn) throw refuse(`tar could not unpack ${update.name} (${torn})`);
    removeFileSync(file);
    const top = join(unpack, update.name.replace(/\.tar\.gz$/, ""));
    const build = buildOf(top);
    if (build?.kind !== "server" || build.version !== update.version || !existsSync(join(top, "bin", launcherOf(build.target)))) throw refuse(`${update.name} holds no Filament ${update.version} for servers to run`);
    // node-pty binds to the glibc it was built on: on an older one Filament starts, and no terminal does. The one that
    // runs here does: it stays. A Linux build's alone: a Mac's and a Windows host's have none.
    const glibc = String(build.target || "").startsWith("linux-") ? here.glibc() : null;
    const built = /^\d+\.\d+/.exec(String(build.glibc || ""))?.[0];
    if (glibc && built && older(glibc, built)) throw refuse(`it was built on glibc ${built}, and this machine has ${glibc} — Filament would start, but no terminal would open`);
    // The version's folder comes in by one rename, from beside it: a half one is never at its path. One there that is
    // not this build (the other tarball of the version, or one damaged) is set aside, and back if the rename fails.
    const old = join(work, "old");
    // Windows renames no folder a running Filament has a file open in.
    if (isLink(dir)) throw refuse(`${dir} is a link or junction`);
    if (existsSync(dir))
      try {
        renameSync(dir, old);
      } catch (e) {
        throw refuse(`${dir}, there already, could not be set aside (${whyNot(e)}): a Filament runs from it, or a program has a file in it open`);
      }
    const aside = () => existsSync(old) || isLink(old);
    /** The one set aside, back at the version's path. */
    const putBack = () => {
      if (aside()) renameSync(old, dir);
    };
    // A step of the way back can fail too: what failed first stays the failure said, the way back's beside it, with
    // what it leaves — the one set aside goes with the folder worked in.
    try {
      renameSync(top, dir);
    } catch (e) {
      const back = undone(putBack);
      throw refuse(`${dir} could not be put in place (${whyNot(e)})`, back && `what was there before could not be put back (${back}) and is gone`);
    }
    try {
      point(base, update.version);
    } catch (/** @type {any} */ e) {
      const away = undone(() => renameSync(dir, top));
      const back = away ? "" : undone(putBack);
      const left = away
        ? `its folder could not be taken away again (${away}): it stays in ${dir}${aside() ? ", in the place of the one that was there" : ""}`
        : back && `what was at ${dir} before could not be put back (${back}) and is gone`;
      if (e?.gone) throw new CliError(`Filament ${update.version} was not installed: current could not be pointed at it (${whyNot(e)}), and ${stands(base, from, e)}${left ? `; ${left}` : ""}.`, EXIT.failed);
      throw refuse(`current could not be pointed at it (${whyNot(e)})`, left);
    }
  } finally {
    await removeTree(work).catch(cleanupWarning);
  }
  return dir;
}

/** How many files a line about the stores names before it counts the rest. */
const FILES_NAMED = 3;

/**
 * What the build in `dir` reads of the stores' files: its own table (its services/store-files.js, read where it is),
 * or, for a build from before it carried one (`before`), what every such build read. Null where its table does not
 * read: nothing is said of it.
 * @param {string} dir @returns {Promise<{ stores: Record<string, any>, before: boolean } | null>}
 */
async function storesOf(dir) {
  const table = join(dir, "src", "services", "store-files.js");
  if (!existsSync(table)) return { stores: STORE_FILES_BEFORE, before: true };
  try {
    const m = await import(pathToFileURL(table).href);
    return m?.STORE_FILES && typeof m.STORE_FILES === "object" ? { stores: m.STORE_FILES, before: false } : null;
  } catch {
    return null;
  }
}

/** How long the start lock of a Filament just stopped is waited for: Windows ends a process a moment after it is told to. */
const LOCK_WAIT_MS = 5_000;

/**
 * The data folder's start lock, taken for the update; asked again for up to LOCK_WAIT_MS where a Filament holds it, as
 * the one just stopped may yet. @param {string} dataDir @param {AbortSignal} [signal]
 */
async function startLockOf(dataDir, signal) {
  for (const until = Date.now() + LOCK_WAIT_MS; ; await pause(250, signal)) {
    const lock = await takeStartLock(dataDir);
    if (lock.ok || Date.now() >= until) return lock;
  }
}

/**
 * Before Filament `to` starts on the data folder `from` ran on (r-itself, 11-12): each store's files of a version
 * `to` does not read, a line a store — the version they are, the one it reads, and what it does with them (`said`). A
 * build that carries the rule (services/store-files.js) sets each aside whole and starts with none, or with its own
 * from before. One from before the rule starts empty over it, and takes nothing back: a copy of each is kept beside it
 * here, first — a copy is safe while a Filament runs, and an update cut off later (its session dropped) leaves it kept —
 * under the name the rule gives one set aside. `keep` looks at the data folder again once the Filament that ran has
 * stopped: a copy of what was saved since, and its own file put in place for it, where a build that carries the rule set
 * it aside (a copy; the one set aside stays), once what is in place has its copy beside it. Its files in place are put
 * in place only once no Filament runs on the data folder (`stopped`, its start lock held meanwhile, so none starts), and
 * under one that runs, what to put in place once it stops is said. → what to say and what to keep, null where neither.
 * Nothing here stops an update: what cannot be read or copied is said, or goes unsaid.
 * @param {string} dataDir @param {string} dir  `to`'s folder @param {string} to @param {string} from @param {AbortSignal} [signal]
 * @returns {Promise<{ said: string[], keep: ((stopped: boolean) => Promise<string[]>) | null } | null>}
 */
async function unreadOf(dataDir, dir, to, from, signal) {
  const theirs = await storesOf(dir);
  if (!theirs) return null;
  /**
   * The data folder as it stands: the files `to` does not read, by store and by the version found there; for a build
   * from before the rule, its own files set aside, each to be put in place for it — never over a file in place that
   * has no copy beside it (one it reads, or one that names no version).
   */
  const look = () => {
    /** @type {Map<string, ReturnType<typeof unreadBy>>} */
    const groups = new Map();
    for (const u of unreadBy(dataDir, theirs.stores)) groups.set(`${u.key}\n${u.found}`, [...(groups.get(`${u.key}\n${u.found}`) || []), u]);
    const unread = new Set([...groups.values()].flat().map((f) => f.path));
    /** @type {{ name: string, path: string, own: string }[]} */
    const owns = [];
    if (theirs.before)
      for (const s of Object.values(theirs.stores)) {
        const names = s.file ? [s.file] : s.dir ? setAsideIn(join(dataDir, s.dir), s.version).map((n) => `${s.dir}/${n}`) : [];
        for (const name of names) {
          const path = join(dataDir, name);
          const own = asidesOf(path, s.version)[0];
          if (own && (!existsSync(path) || unread.has(path))) owns.push({ name, path, own });
        }
      }
    return { groups: [...groups.values()], owns };
  };
  /** @param {string[]} names @param {number} [most] */
  const named = (names, most = FILES_NAMED) => (names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);
  /** The files in place a copy of what each holds now is beside: one kept here, or before. @type {Set<string>} */
  const copied = new Set();
  /**
   * A copy of each of `files` kept beside it, where the newest beside it does not hold what it holds now. → the copy of
   * each that holds it (`at`), those kept here, and those that could not be, with why.
   * @param {ReturnType<typeof unreadBy>} files
   */
  const copyOf = (files) => {
    /** @type {string[]} */
    const at = [];
    /** @type {{ name: string, aside: string }[]} */
    const kept = [];
    /** @type {string[]} */
    const not = [];
    for (const f of files)
      try {
        const last = asidesOf(f.path, f.found)[0];
        if (last && readFileSync(join(dirname(f.path), last)).equals(readFileSync(f.path))) at.push(last);
        else {
          const aside = setAside(f.path, f.found, { copy: true });
          at.push(aside);
          kept.push({ name: f.name, aside });
        }
        copied.add(f.path);
      } catch (e) {
        not.push(`${f.name} (${whyNot(e)})`);
      }
    return { at, kept, not };
  };
  const now = look();
  /** @type {string[]} */
  const said = [];
  for (const files of now.groups) {
    const { key, found, reads } = files[0];
    const row = theirs.stores[key];
    const many = files.length > 1;
    const mine = Object.values(STORE_FILES).some((m) => m.file === row.file && m.dir === row.dir && String(m.version) === found);
    const taker = mine ? `Filament ${from}` : `a build that reads version ${found}`;
    const head = `${named(files.map((f) => f.name))} ${many ? "are" : "is"} version ${found}, which Filament ${to} does not read (it reads version ${reads}):`;
    if (!theirs.before) {
      const own = files.filter((f) => asidesOf(f.path, reads).length).length;
      const starts = typeof row.starts === "string" ? row.starts : "none of it";
      said.push(`${head} it sets ${many ? "each" : "the file"} aside whole under its version's name (${files[0].name}.v${found}.<when>), saves nothing over it, and starts with ${own === files.length ? "the one it saved before" : own ? `the one it saved before where it has one, else ${starts}` : starts}. ${taker[0].toUpperCase()}${taker.slice(1)} takes ${many ? "each" : "it"} back when it runs again.`);
      continue;
    }
    const { at, not } = copyOf(files);
    const copies = at.length ? ` A copy of ${many ? "each" : "it"} is kept beside it first (${named(at)}), which ${taker} takes back when it runs again.` : "";
    const none = not.length ? ` No copy of ${named(not)} could be kept: copy ${not.length > 1 ? "them" : "it"} away before Filament ${to} starts.` : "";
    said.push(`${head} ${many ? "for each, " : ""}it ${row.does}.${copies}${none}`);
  }
  if (!theirs.before || (!now.groups.length && !now.owns.length)) return said.length ? { said, keep: null } : null;
  /** @param {boolean} stopped */
  const keep = async (stopped) => {
    const { groups, owns } = look();
    /** @type {string[]} */
    const lines = [];
    copied.clear();
    for (const files of groups) {
      const { kept, not } = copyOf(files);
      if (kept.length) lines.push(`A copy of ${named(kept.map((k) => k.name))} as ${kept.length > 1 ? "they are" : "it is"} now is kept beside ${kept.length > 1 ? "each" : "it"}: ${named(kept.map((k) => k.aside))}.`);
      if (not.length) lines.push(`No copy of ${named(not)} could be kept: copy ${not.length > 1 ? "them" : "it"} away before Filament ${to} starts.`);
    }
    const put = owns.filter((o) => !existsSync(o.path) || copied.has(o.path));
    if (!put.length) return lines;
    const them = put.length > 1;
    const lock = stopped ? await startLockOf(dataDir, signal) : null;
    if (!lock?.ok) {
      const over = put.map((o) => `${o.name.slice(0, o.name.lastIndexOf("/") + 1)}${o.own} over ${o.name}`);
      lines.push(`${named(put.map((o) => o.name))} ${them ? "are" : "is"} not put in place for Filament ${to} while a Filament may run on this data folder: once none runs, and before ${to} starts, copy ${named(over, Infinity)} in ${dataDir} — ${to} is from before this rule, and takes nothing back by itself.`);
      return lines;
    }
    /** Its own files put back, and what each was set aside as. @type {string[]} */
    const back = [];
    /** @type {string[]} */
    const from_ = [];
    try {
      for (const o of put)
        try {
          // Copied beside it, on the disk, then put in its place: a crash leaves the file as it was, never torn (x92).
          copyFileSync(join(dirname(o.path), o.own), `${o.path}.back`);
          toDisk(`${o.path}.back`);
          renameSync(`${o.path}.back`, o.path);
          back.push(o.name);
          from_.push(o.own);
        } catch {}
    } finally {
      lock.release();
    }
    const many = back.length > 1;
    if (back.length) lines.push(`${named(back)} ${many ? "are" : "is"} in place again as Filament ${to} reads ${many ? "them" : "it"} (from ${named(from_)}, which ${many ? "stay beside them" : "stays beside it"}): ${to} is from before this rule, and takes nothing back by itself.`);
    return lines;
  };
  return { said, keep };
}

/**
 * The process the service runs Filament as (service.js `mainPid`: systemd's unit's, or the runner's of Windows' task or
 * a Mac's launchd): its pid, 0 where it runs none or no systemd is here, null where systemd could not say.
 * @param {AbortSignal | undefined} signal @param {string} dataDir @returns {Promise<number | null>}
 */
async function unitPid(signal, dataDir) {
  if (!onWindows() && !onMac() && !onPath("systemctl")) return 0;
  return mainPid(signal, dataDir);
}

/** The service that runs Filament here, in words. */
const serviceWords = () => (onWindows() ? "its scheduled task" : onMac() ? "launchd" : "systemd");

/** The command that restarts the service's Filament at once, cutting what runs: the runner's own, or systemctl's. */
const restartNow = () => (onWindows() || onMac() ? "filament restart --force" : `systemctl --user restart ${UNIT}`);

/**
 * Filament restarted on the version current points at now, where something starts it again: systemd's, by filament
 * restart's own way — once no turn runs, unless --force; refused while one runs, the update stays and that is said
 * (exit 5). One systemd runs that does not answer — hung, or too busy to — is restarted by --force all the same, and
 * else goes on, said (exit 1): it cannot be asked to stop once idle. One started by hand is told to start again; none
 * that runs, said. One systemd started that did not come up is left for `from`, the version before (`goBack`); where
 * another version than `version` answers, current stays and that is said. What `version` does not read of the data
 * folder is said first, a copy of each newer file kept then (`unreadOf`). The rest kept of it for a build from before
 * the stores' rule is done once the Filament that ran has stopped, before `version` starts — between the restart's stop
 * and its start —, or where none runs; where one runs on (a turn runs, it was started by hand, it does not answer),
 * nothing it reads is touched, and what is left to do is said. → how it went.
 * @param {import("./commands.js").Run} r @param {{ base: string, version: string, from: string }} to @param {(s: string) => void} say
 * @returns {Promise<"systemd" | "service" | "by-hand" | "not-running">}
 */
async function restartOn(r, to, say) {
  /** @type {Awaited<ReturnType<typeof unreadOf>>} */
  let unread = null;
  try {
    unread = await unreadOf(r.dataDir, join(to.base, to.version), to.version, to.from, r.signal);
  } catch {}
  for (const s of unread?.said || []) say(s);
  const keeps = unread?.keep;
  let kept = false;
  /** What is kept of the data folder for `to.version`, done once and said: files in place touched only where `stopped`. @param {boolean} stopped */
  const keep = keeps
    ? async (/** @type {boolean} */ stopped) => {
        if (kept) return;
        kept = true;
        try {
          for (const s of await keeps(stopped)) say(s);
        } catch {}
      }
    : null;
  try {
    return await restarted(r, to, say, keep);
  } finally {
    await keep?.(false);
  }
}

/**
 * `restartOn`'s restart, its ways and words. `keep`, where something is kept of the data folder: done with `stopped`
 * between the restart's stop and its start (service.js `underSystemd`'s `between`), or where no Filament runs.
 * @param {import("./commands.js").Run} r @param {{ base: string, version: string, from: string }} to @param {(s: string) => void} say
 * @param {((stopped: boolean) => Promise<void>) | null} keep
 * @returns {Promise<"systemd" | "service" | "by-hand" | "not-running">}
 */
async function restarted(r, { base, version, from }, say, keep) {
  /** systemd's restart, to `version`. @param {import("./client.js").Client} of */
  const restart = async (of) => {
    try {
      await underSystemd({ ...r, out: say }, of, "restart", version, keep ? () => keep(true) : undefined);
    } catch (/** @type {any} */ e) {
      if (e?.notUp) throw await goBack(r, { base, version, from }, e.notUp);
      if (e?.another) throw new CliError(`Filament ${version} is installed, and current points at it; ${e.message}`, EXIT.failed);
      throw e;
    }
  };
  /** @type {import("./client.js").Client | null} */
  let client = null;
  try {
    client = await connect(r.dataDir, { timeoutMs: ANSWER_MS, signal: r.signal });
  } catch (/** @type {any} */ e) {
    if (e?.code === EXIT.interrupted) throw e;
  }
  if (!client) {
    const pid = await unitPid(r.signal, r.dataDir);
    if (pid === 0) {
      say(`No Filament answers now: it runs ${version} at its next start.`);
      await keep?.(true);
      return "not-running";
    }
    const url = whereFilament(r.dataDir).url;
    // One systemd could not say is no Filament that stopped: it is said, never taken for done.
    const mute =
      pid === null
        ? `no Filament answered at ${url} within ${ANSWER_MS / 1000} seconds, and systemd could not say whether its unit runs`
        : `${serviceWords()} runs a Filament (process ${pid}) that did not answer at ${url} within ${ANSWER_MS / 1000} seconds`;
    if (r.flags.force !== true)
      throw new CliError(`Filament ${version} is installed, and current points at it; ${mute}, so ${pid === null ? "nothing is restarted" : "it goes on"} — ${restartNow()} starts ${version} now, and cuts what runs.`, EXIT.failed);
    say(`${mute}: --force restarts it.`);
    // --force restarts the unit at once and asks nothing of Filament: its answer once it runs again is waited for at
    // the data folder's address.
    await restart(ownClientOf(r.dataDir));
    return serviceSupervisor();
  }
  if (client.state?.supervisor === serviceSupervisor()) {
    /** The Filament asked to stop once idle: the one that answered last. */
    let runs = client;
    /** Its process, as systemd said it once it refused (--wait): a start of systemd's own is another. */
    let old = 0;
    for (let told = false; ; ) {
      try {
        await restart(runs);
        return serviceSupervisor();
      } catch (/** @type {any} */ e) {
        if (e?.code !== EXIT.busy) throw e;
        if (r.flags.wait !== true)
          throw new CliError(`Filament ${version} is installed, and current points at it; the Filament that runs (${runs.version}) goes on — ${e.message}. filament restart starts ${version} once no turn runs (--force restarts it now, and cuts what runs).`, EXIT.busy);
        // --wait: asked again every `here.idleMs`, said once, until nothing runs.
        if (!told) say(`Filament ${version} is installed, and current points at it; the Filament that runs (${runs.version}) goes on while it works — ${e.message}: it restarts on ${version} once nothing runs.`);
        told = true;
        // Where systemd could not say, the process it said last stands: none is taken for a start of its own.
        old = (await unitPid(r.signal, r.dataDir)) ?? old;
      }
      await pause(here.idleMs, r.signal);
      /** @type {import("./client.js").Client | "not-running" | null} */
      let now = null;
      try {
        now = await connect(r.dataDir, { timeoutMs: ANSWER_MS, signal: r.signal });
      } catch (/** @type {any} */ e) {
        if (e?.code === EXIT.interrupted) throw e;
      }
      now ??= await cameBack(r, { base, version, from }, old);
      if (now === "not-running") {
        say(`No Filament answers now: it runs ${version} at its next start.`);
        await keep?.(true);
        return "not-running";
      }
      // Started again meanwhile — systemd's, after a crash or someone's restart — on the version current points at.
      if (now.version === version) return serviceSupervisor();
      runs = now;
    }
  }
  if (client.state?.supervisor === "plugin")
    say(`Filament ${client.version} runs at ${client.url}, started by the JetBrains plugin: it runs ${version} once it is started again — the plugin restarts it once no turn runs.`);
  else say(`Filament ${client.version} runs at ${client.url}, started by hand: it runs ${version} once it is started again — filament stop, then filament start.`);
  return "by-hand";
}

/**
 * The way back from `version`, which systemd started and which did not come up (`why`: service.js `upWords`): current
 * pointed at `from` again, and systemd's unit restarted on it at once. → the update's failure, one line that says what
 * stands — the version current points at and the one that runs —, and where the way back failed, what it left: current
 * still on `version` (or gone), or on `from`, which did not start either.
 * @param {import("./commands.js").Run} r @param {{ base: string, version: string, from: string }} to @param {string} why
 */
async function goBack(r, { base, version, from }, why) {
  const tried = `Filament ${version} did not come up — ${why} —,`;
  try {
    point(base, from);
  } catch (e) {
    return new CliError(`${tried} and current could not be pointed back at ${from} (${whyNot(e)}): ${stands(base, version, e)} — filament update --back goes back to ${from}, filament service status shows its log.`, EXIT.failed);
  }
  let ran = "";
  try {
    await underSystemd({ ...r, flags: { ...r.flags, force: true }, out: (s) => void (ran = s) }, ownClientOf(r.dataDir), "restart", from);
  } catch (/** @type {any} */ e) {
    if (e?.code === EXIT.interrupted) return e;
    return new CliError(`${tried} so current points at ${from} again, and ${from} did not start in its place either — ${e.notUp ? `${e.notUp}: filament service status shows its log.` : e.message}`, EXIT.failed);
  }
  return new CliError(`${tried} so current points at ${from} again: ${ran} ${version} is kept beside it (${join(base, version)}) — filament service status shows its log.`, EXIT.failed);
}

/**
 * --wait, where no Filament answered while it waited: systemd's unit watched for up to `tools.upMs`, as a restart's
 * Filament is (service.js `upOf`). One that answers is handed back; one stopped is "not-running", which runs `version`
 * at its next start. A start of systemd's own meanwhile — `version`, which current points at, after the one that ran
 * ended or was restarted — that ended as it started, or ran and did not answer in that time, is left for `from`
 * (`goBack`); the one that ran (`old`), silent all that time, goes on, said as one that does not answer is. A read
 * systemd could not answer is no word: what it said last stands, and where it said none all the while and nothing
 * answered, that is said, and nothing goes back.
 * @param {import("./commands.js").Run} r @param {{ base: string, version: string, from: string }} to @param {number} old
 * @returns {Promise<import("./client.js").Client | "not-running">}
 */
async function cameBack(r, to, old) {
  let started = 0;
  let pid = 0;
  /** Whether systemd said a word on its unit while it was watched. */
  let heard = false;
  for (const end = Date.now() + tools.upMs; Date.now() < end; ) {
    try {
      const c = await connect(r.dataDir, { timeoutMs: ANSWER_MS, signal: r.signal });
      if (c.state?.supervisor === serviceSupervisor()) return c;
    } catch (/** @type {any} */ e) {
      if (e?.code === EXIT.interrupted || r.signal?.aborted) throw e;
    }
    // The unit's main process (0: none) and the service's word on it (service.js `serviceNow`).
    const u = await serviceNow(r.signal, r.dataDir);
    // One systemd cannot say is watched on, never taken for one that stopped: what it last said stands.
    if (u.active) {
      heard = true;
      pid = u.pid;
      if (u.active === "failed") throw await goBack(r, to, upWords(true));
      if (!pid && u.active === "inactive") return "not-running";
      if (pid && pid !== old && !started) started = pid;
      else if (started && pid !== started) throw await goBack(r, to, upWords(true));
    }
    await pause(500, r.signal);
  }
  if (!heard && !started)
    throw new CliError(
      `Filament ${to.version} is installed, and current points at it; no Filament answered at ${whereFilament(r.dataDir).url} within ${tools.upMs / 1000} seconds, and systemd could not say whether its unit runs — filament service status says where it stands, and ${restartNow()} starts ${to.version}.`,
      EXIT.failed,
    );
  if (started || !pid) throw await goBack(r, to, upWords(!pid));
  throw new CliError(
    `Filament ${to.version} is installed, and current points at it; ${serviceWords()} runs a Filament (process ${pid}) that did not answer at ${whereFilament(r.dataDir).url} within ${tools.upMs / 1000} seconds, so it goes on — ${restartNow()} starts ${to.version} now, and cuts what runs.`,
    EXIT.failed,
  );
}

/** The version kept beside `version` to go back to: the newest other version's folder holding a server build. @param {string} base @param {string} version */
function keptOf(base, version) {
  const kept = readdirSync(base).filter((n) => {
    const build = isVersion(n) && n !== version && !isLink(join(base, n)) ? buildOf(join(base, n)) : null;
    return build?.kind === "server" && existsSync(join(base, n, "bin", launcherOf(build.target)));
  });
  return kept.sort((a, b) => (isNewer(a, b) ? -1 : isNewer(b, a) ? 1 : 0))[0] || null;
}

/** current pointed at the version `to`, kept in `base`: refused in words where it can't be. @param {string} base @param {string} to @param {string} from */
function pointAt(base, to, from) {
  sweepLinks(base);
  try {
    point(base, to);
  } catch (e) {
    throw new CliError(`current could not be pointed at ${to} (${whyNot(e)}): ${stands(base, from, e)}.`, EXIT.failed);
  }
}

/**
 * `filament update [--check | --version <v> | --back] [--force | --wait] [--json]`.
 * @param {import("./commands.js").Run} r @returns {Promise<number | void>}
 */
export async function runUpdate(r) {
  /** What was said, for --json: each line in its `said`. @type {string[]} */
  const said = [];
  try {
    return await updating(r, said);
  } catch (e) {
    // --json keeps its lines for an answer that never comes now: they go ahead of the failure's words.
    for (const s of said) r.err(s);
    throw e;
  }
}

/** `filament update`'s work, its lines kept in `said` where --json asks. @param {import("./commands.js").Run} r @param {string[]} said @returns {Promise<number | void>} */
async function updating(r, said) {
  if (r.flags.machine || r.flags.url) throw new CliError("update runs on the machine Filament runs on: run it there (ssh <machine> filament update)", EXIT.usage);
  if (r.words.length) throw new CliError("usage: filament update [--check | --version <v> | --back] [--force | --wait]", EXIT.usage);
  if (r.flags.force !== undefined && r.flags.wait !== undefined) throw new CliError("--force restarts it now, --wait once nothing runs: one or the other", EXIT.usage);
  const named = r.flags.version;
  const asked = typeof named === "string" ? named.replace(/^v/, "") : "";
  if (named !== undefined && !VERSION.test(asked)) throw new CliError("--version takes a release's version: --version 1.2.3", EXIT.usage);
  if (r.flags.back !== undefined && (named !== undefined || r.flags.check !== undefined)) throw new CliError("--back goes back to the version kept beside: it takes no --version or --check", EXIT.usage);
  const { base, version: installed, engine, target, owner, repo } = installOf(here.root, { runtime: r.runtime });
  const json = r.flags.json === true;
  /** @param {string} s */
  const say = (s) => void (json ? said.push(s) : r.out(s));
  /** @param {Record<string, any>} value */
  const report = (value) => void (json && r.out(JSON.stringify({ ...value, said }, null, 2)));

  if (r.flags.back !== undefined) {
    const to = keptOf(base, installed);
    if (!to) throw new CliError(`No other version is kept in ${base} to go back to: Filament ${installed} is the only one.`, EXIT.failed);
    pointAt(base, to, installed);
    say(`current points at Filament ${to} again (${join(base, to)}); ${installed} is kept beside it — filament update --back goes back to it.`);
    const removed = prune(base, to, installed, say);
    const restart = await restartOn(r, { base, version: to, from: installed }, say);
    return report({ result: "back", from: installed, version: to, dir: join(base, to), kept: installed, removed, restart });
  }

  /**
   * The version current points at, where systemd runs another — an update whose restart was refused, or let go —:
   * restarted on it, as an update's restart is. → whether it was.
   */
  const catchUp = async () => {
    /** @type {import("./client.js").Client | null} */
    let runs = null;
    try {
      runs = await connect(r.dataDir, { timeoutMs: ANSWER_MS, signal: r.signal });
    } catch (/** @type {any} */ e) {
      if (e?.code === EXIT.interrupted) throw e;
    }
    if (!runs || runs.state?.supervisor !== serviceSupervisor() || !runs.version || runs.version === installed) return false;
    say(`Filament ${installed} is installed, and current points at it; the Filament that runs is ${runs.version}: it restarts on ${installed}.`);
    const restart = await restartOn(r, { base, version: installed, from: runs.version }, say);
    report({ result: "restarted", from: runs.version, version: installed, restart });
    return true;
  };

  if (asked === installed) {
    if (r.flags.check === undefined && (await catchUp())) return;
    if (json) return void r.out(JSON.stringify({ result: "installed", installed }, null, 2));
    return void r.out(`Filament ${installed} is installed, and current points at it: nothing changed.`);
  }
  // One kept beside, of the kind installed: pointed at again, with nothing asked of the releases.
  if (asked && r.flags.check === undefined && builtFrom(join(base, asked), serverTarball(asked, engine, target))) {
    pointAt(base, asked, installed);
    say(`Filament ${asked} was kept in ${join(base, asked)}: current points at it again; ${installed} is kept beside it — filament update --back goes back to it.`);
    const removed = prune(base, asked, installed, say);
    const restart = await restartOn(r, { base, version: asked, from: installed }, say);
    return report({ result: "kept", from: installed, version: asked, engine, dir: join(base, asked), kept: installed, removed, restart });
  }

  /** @type {{ update: import("../services/updates.js").Update<"server"> | null, why: string, newest?: boolean }} */
  let found;
  const signal = r.signal ? AbortSignal.any([r.signal, AbortSignal.timeout(LOOK_MS)]) : AbortSignal.timeout(LOOK_MS);
  try {
    found = await lookForUpdate({ current: installed, owner, repo, kind: "server", asset: serverAsset(engine, target), version: asked, fetchImpl: here.fetch, signal });
  } catch (/** @type {any} */ e) {
    if (r.signal?.aborted) throw new CliError("Stopped: nothing changed.", EXIT.interrupted);
    throw new CliError(e?.name === "TimeoutError" ? `GitHub didn't answer within ${LOOK_MS / 1000} seconds: nothing changed.` : `GitHub was not reached (${e?.message || e}): nothing changed.`, EXIT.failed);
  }
  const { update, why, newest } = found;
  if (!update) {
    if (!newest) throw new CliError(why, EXIT.failed);
    if (r.flags.check === undefined && (await catchUp())) return;
    if (json) return void r.out(JSON.stringify({ result: "newest", installed, repo: `${owner}/${repo}` }, null, 2));
    return void r.out(`Filament ${installed} is already the newest release of ${owner}/${repo}: nothing to update.`);
  }
  if (r.flags.check !== undefined) {
    if (json) return void r.out(JSON.stringify({ result: "available", installed, version: update.version, file: update.name, size: update.size, page: update.page }, null, 2));
    return void r.out(`Filament ${update.version} is ${isNewer(update.version, installed) ? "out" : "published"} (this one is ${installed}): filament update${asked ? ` --version ${update.version}` : ""} installs it.`);
  }

  const dir = join(base, update.version);
  if (isLink(dir)) throw new CliError(`Filament ${update.version} was not installed because ${dir} is a link or junction. Nothing changed.`, EXIT.failed);
  const kept = builtFrom(dir, update.name);
  const cut = new AbortController();
  const agents = isNewer(update.version, installed) ? readyAgents(r, update, cut.signal) : Promise.resolve("");
  if (kept) {
    pointAt(base, update.version, installed);
    say(`Filament ${update.version} was kept in ${dir}: current points at it again; ${installed} is kept beside it — filament update --back goes back to it.`);
  } else {
    await putInPlace(r, { base, version: installed }, update, say);
    say(`Filament ${update.version}${engine ? "" : ", without its memory engine,"} is installed in ${dir}, and current points at it; ${installed} is kept beside it — filament update --back goes back to it.`);
  }
  const late = setTimeout(() => cut.abort(), here.readyMs);
  const readied = await agents.finally(() => clearTimeout(late));
  if (readied) say(readied);
  const removed = prune(base, update.version, installed, say);
  const restart = await restartOn(r, { base, version: update.version, from: installed }, say);
  return report({ result: kept ? "kept" : "updated", from: installed, version: update.version, engine, dir, kept: installed, removed, restart });
}

/**
 * The agents' programs `update`'s release was tested with (services/updates.js `fetchTested`), handed to the Filament
 * that runs on this data folder as the update's download begins (app/agent-updates.js `prepare`): it installs those
 * newer than its agents run beside the download, and the new Filament takes them as its own. Nothing waits on the
 * installs: a restart that comes first cuts them, and the new Filament installs them itself; `cut` ends the handing
 * over itself (`here.readyMs`). → the line that says how it went, or none where no Filament runs here or the release
 * carries none; never a failure of the update.
 * @param {import("./commands.js").Run} r @param {import("../services/updates.js").Update} update @param {AbortSignal} cut
 * @returns {Promise<string>}
 */
async function readyAgents(r, update, cut) {
  if (!update.agents) return "";
  const v = update.version;
  const what = `The agents' programs Filament ${v} was tested with`;
  const stop = r.signal ? AbortSignal.any([r.signal, cut]) : cut;
  /** A step `stop` ends, where it doesn't heed it itself (the look at the Filament that runs). @template T @param {Promise<T>} p @returns {Promise<T>} */
  const heeding = (p) =>
    new Promise((ok, no) => {
      if (stop.aborted) return no(stop.reason);
      const end = () => no(stop.reason);
      stop.addEventListener("abort", end, { once: true });
      p.then(ok, no).finally(() => stop.removeEventListener("abort", end));
    });
  try {
    const set = await fetchTested(update, { fetchImpl: here.fetch, signal: AbortSignal.any([stop, AbortSignal.timeout(LOOK_MS)]) });
    const runs = await heeding(connect(r.dataDir, { timeoutMs: ANSWER_MS, signal: stop }));
    const j = await runs.post("/coding-agents/prepare", { version: v, set }, { timeoutMs: ANSWER_MS });
    return j?.readying === true
      ? `${what} install in the Filament that runs, those newer than its agents run, and ${v} takes them as its own; any a restart cuts short, it installs itself.`
      : `${what} aren't installed by the Filament that runs: it updates no agents' programs by itself (Settings › Coding agents).`;
  } catch (/** @type {any} */ e) {
    if (e?.code === EXIT.noFilament || r.signal?.aborted) return "";
    if (cut.aborted) return `${what} weren't handed to the Filament that runs within ${here.readyMs / 1000} seconds of its update: it installs them itself once it runs.`;
    return `${what} weren't readied (${e?.message || e}): it installs them itself once it runs.`;
  }
}

/** The unit an update asked for from another machine runs in: systemd's, beside Filament's own, which its restart stops. */
export const UPDATE_UNIT = "filament-update";

/**
 * What the unit runs: `filament update …` with its answer kept beside `$1` — its lines (`.json`, --json's), its words
 * where it failed (`.log`) and its exit code (`.code`) —, for `state` to read once this Filament runs again.
 */
export const UPDATE_SCRIPT = 'f=$1; shift; "$@" >"$f.json" 2>"$f.log"; echo $? >"$f.code"';

/**
 * A word of the unit's command as systemd-run hands it on: systemd expands `$` in it as in an ExecStart= line's (a
 * word that is `$NAME`, and `${NAME}` anywhere; `$$` is one `$`), so every `$` goes doubled and the shell gets the
 * word as written — the script, and a folder's name that holds one. @param {string} w
 */
export const unexpanded = (w) => w.replace(/\$/g, "$$$$");

/**
 * What a Windows host's update runs, by Node (`node -e`): what `UPDATE_SCRIPT` does by sh — the command after `$1` run
 * with its answer kept beside it (`.json`, `.log`, `.code`).
 */
export const UPDATE_RUNNER = [
  'const { spawnSync } = require("node:child_process");',
  'const fs = require("node:fs");',
  "const [f, cmd, ...args] = process.argv.slice(1);",
  'const out = fs.openSync(`${f}.json`, "w");',
  'const err = fs.openSync(`${f}.log`, "w");',
  'const r = spawnSync(cmd, args, { stdio: ["ignore", out, err], windowsHide: true });',
  'if (r.error) fs.writeSync(err, String(r.error.message));',
  'fs.writeFileSync(`${f}.code`, String(r.status ?? 1));',
].join("\n");

/**
 * A program started apart from this Filament, as a Windows host's or a Mac's update runs: detached (a session of its
 * own on a Mac), no console, nothing of it held here, so the restart it makes ends this process and never it. → its
 * pid. @param {string} file @param {string[]} args
 */
const launchApart = (file, args) => {
  const child = spawn(file, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  return child.pid || 0;
};

/** The most of an update's words `state` says. */
const WORDS_MAX = 4000;

/**
 * @typedef {{ can: boolean, why: string | null, version: string | null }} CanUpdate
 * @typedef {{ version: string | null, at: number, code: number | null, report: any, words: string }} LastUpdate
 *   `version`: the one asked (null: the newest); `code`: its exit code, null while it runs or where none was kept;
 *   `report`: what --json said; `words`: what it said where it failed
 */

/**
 * This Filament updated on the person's word from another machine — the desktop app's Update Filament (the remote desk's
 * s3d): `filament update [--version <v>] --wait --json` run by systemd in a unit of its own (`UPDATE_UNIT`), never as a
 * child of this Filament, which systemd's restart takes down with its own unit (its KillMode). The update waits until no
 * turn runs to restart (--wait), and goes back to the version before where the new one does not come up, as it does
 * when typed there. On a Windows host run by its scheduled task, and a Mac run by launchd, the update is a process apart
 * (`UPDATE_RUNNER`), its pid kept with its start. `can`: whether it can here — a server build install.sh (or install.ps1)
 * installed, run by systemd with systemd-run on the PATH, or by the runner of the Windows task or a Mac's launchd —, and
 * why not in words. `state`: whether one runs, and
 * how the last one went (`<dataDir>/update/last.*`). `start`: one started → the version asked; refused in words with a
 * status (`{ status, message }`).
 * @param {{ dataDir: string, supervisor: string | null, root?: () => string, run?: typeof runTool, now?: () => number, launch?: (file: string, args: string[]) => number }} o
 *   `root`: this Filament's folder (`here.root`), `run`: how systemd's tools are run, `launch`: how a Windows host's
 *   or a Mac's update is started apart (→ its pid)
 */
export function createSelfUpdate({ dataDir, supervisor, root = () => here.root, run = runTool, now = Date.now, launch = launchApart }) {
  // A Windows host's (s3f7) or a Mac's (s3e4): the runner of its scheduled task or launchd runs this Filament, and no
  // unit holds the update — it runs apart from this Filament instead (`launch`: a session of its own on a Mac, which
  // launchd's end of the job's process group does not reach), and outlives the restart, which ends this process alone.
  const windows = supervisor === TASK_SUPERVISOR;
  const dir = join(dataDir, "update");
  const at = (/** @type {string} */ ext) => join(dir, `last.${ext}`);
  /** @param {number} status @param {string} message */
  const refusal = (status, message) => Object.assign(new Error(message), { status });
  /** @returns {CanUpdate} */
  const can = () => {
    /** @type {ReturnType<typeof installOf>} */
    let install;
    try {
      // Current moved to another version — an update's, waiting to restart on it — is still this install.
      install = installOf(root(), { moved: true });
    } catch (/** @type {any} */ e) {
      return { can: false, why: String(e?.message || e), version: null };
    }
    const version = install.version;
    if (windows) return { can: true, why: null, version };
    if (supervisor !== "systemd")
      return { can: false, why: `Filament ${version} here was started by hand, not by its service: filament update there updates it (filament service install runs it under systemd, a Windows host's scheduled task, or a Mac's launchd).`, version };
    if (!onPath("systemd-run")) return { can: false, why: "There is no systemd-run on this machine's PATH to update Filament with: filament update there updates it.", version };
    return { can: true, why: null, version };
  };
  /** @param {string} ext */
  const read = (ext) => {
    try {
      return readFileSync(at(ext), "utf8");
    } catch {
      return null;
    }
  };
  /** @returns {LastUpdate | null} */
  const last = () => {
    let started = null;
    try {
      started = JSON.parse(read("started") || "null");
    } catch {}
    if (!started || typeof started !== "object") return null;
    const code = read("code");
    let report = null;
    try {
      report = JSON.parse(read("json") || "null");
    } catch {}
    const words = String(read("log") || "").trim();
    return {
      version: typeof started.version === "string" ? started.version : null,
      at: Number(started.at) || 0,
      code: code === null || !/^\d+$/.test(code.trim()) ? null : Number(code.trim()),
      report,
      words: words.length > WORDS_MAX ? `…${words.slice(-WORDS_MAX)}` : words,
    };
  };
  /**
   * Whether its unit runs now; on a Windows host or a Mac, whether the process it started runs, its exit code not kept yet.
   */
  const running = async () => {
    if (windows) {
      if (read("code") !== null) return false;
      let pid = 0;
      try {
        pid = Number(JSON.parse(read("started") || "null")?.pid) || 0;
      } catch {}
      return pid > 0 && processRuns(pid);
    }
    return /^(active|activating|reloading)$/.test((await run("systemctl", ["--user", "is-active", UPDATE_UNIT])).out.trim());
  };
  /** @param {string | null} version @returns {Promise<{ ok: true, version: string | null }>} */
  const begin = async (version) => {
    const asked = version ? String(version).replace(/^v/, "") : null;
    if (asked !== null && !VERSION.test(asked)) throw refusal(400, "version takes a release's version: 1.2.3");
    if (await running()) throw refusal(409, "An update runs here already: it says how it went once it ends.");
    const c = can();
    if (!c.can) throw refusal(409, String(c.why));
    // An update installed and not restarted on — current moved from the version that runs —: that one restarted on
    // alone. Another, older or newer, would go over it, and prune the folder of the Filament that runs (`prune`).
    const pointed = installOf(root(), { moved: true }).pointed;
    if (pointed !== c.version && asked !== pointed)
      throw refusal(409, `Filament ${pointed} is installed here, and current points at it (${c.version} runs until it restarts): filament restart there starts ${pointed}, and an update goes on from there.`);
    if (asked === c.version) throw refusal(409, `Filament ${asked} runs here already: nothing to update.`);
    if (asked !== null && c.version && isNewer(c.version, asked)) throw refusal(409, `Filament ${c.version} runs here, newer than ${asked}: filament update --version ${asked} there goes back to it.`);
    mkdirSync(dir, { recursive: true });
    for (const ext of ["code", "json", "log"]) removeFileSync(at(ext));
    writeFileSync(at("started"), JSON.stringify({ version: asked, at: now() }));
    const base = installOf(root(), { moved: true }).base;
    const words = ["--data-dir", dataDir, "update", ...(asked ? ["--version", asked] : []), "--wait", "--json"];
    if (windows) {
      // The build current points at, its own Node and filament.js: what the runner starts next.
      const node = onMac() ? join(base, "current", "node", "bin", "node") : join(base, "current", "node", "node.exe");
      let pid = 0;
      try {
        pid = launch(node, ["-e", UPDATE_RUNNER, join(dir, "last"), node, join(base, "current", "bin", "filament.js"), ...words]);
      } catch (/** @type {any} */ e) {
        tryRemoveFileSync(at("started"));
        throw refusal(502, `The update could not be started: ${e?.message || e}`);
      }
      writeFileSync(at("started"), JSON.stringify({ version: asked, at: now(), pid }));
      return { ok: true, version: asked };
    }
    const cli = join(base, "current", "bin", "filament");
    const p = await run("systemd-run", [
      "--user",
      "--collect",
      "--quiet",
      `--unit=${UPDATE_UNIT}`,
      "--",
      ...["/bin/sh", "-c", UPDATE_SCRIPT, "sh", join(dir, "last"), cli, ...words].map(unexpanded),
    ]);
    if (p.code !== 0) {
      tryRemoveFileSync(at("started"));
      throw refusal(502, `systemd-run did not start the update: ${(p.err || p.out || `exit ${p.code}`).split("\n")[0].trim()}`);
    }
    return { ok: true, version: asked };
  };
  /** Whether a start is under way: one asked meanwhile would find none running yet, and start a second beside it. */
  let starting = false;
  return {
    can,
    /** @returns {Promise<{ running: boolean, last: LastUpdate | null }>} */
    state: async () => ({ running: await running(), last: last() }),
    /**
     * An update started: to `version`, or the newest where none is named; never to one older than the one that runs.
     * The command line current points at runs it — the version an update waiting to restart installed, where one did.
     * One at a time: another asked while one starts is refused as one that runs.
     * @param {string | null} [version] @returns {Promise<{ ok: true, version: string | null }>}
     */
    async start(version = null) {
      if (starting) throw refusal(409, "An update runs here already: it says how it went once it ends.");
      starting = true;
      try {
        return await begin(version);
      } finally {
        starting = false;
      }
    },
  };
}

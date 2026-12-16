// @ts-check
// Antigravity's plan quota (HarnessV3-ACP AC3-6), as agy reports it itself. agy says nothing of its plan's quota over
// ACP; from 1.5.22 its own `agy usage --json` prints each group of models with its weekly and 5-hour limits (read live
// on 12-03), which Filament runs and reads (core/agent-limits.js `agyQuotaWindows`): the unmodified program through a
// command it offers, as Antigravity's terms allow. Filament reads nothing of agy's sign-in and asks Google nothing
// itself. The command takes no folder of its own (neither `--gemini-dir` nor `--app-data-dir`), so it reports the
// computer's main Google sign-in alone. Run outside ACP, agy starts its own updater whatever its variables say, and
// the updater replaces the program it ran from where Google's feed names a newer one. So a program runs here from a
// name of its own: one Filament downloaded from its version's folder (`<version>/usage/`), the person's own from a
// folder of Filament's (`<data dir>/agents/usage/<upstream>/`) — a copy, on Windows too: a hard link shares its file
// with the program, and the updater moves the name aside and writes its own in its place, so a link made again there
// meanwhile would be written through. The updater may replace that name, and the next read makes it again, so neither
// the program Filament checked nor the person's own is what it replaces — but where what it put there is Google's own
// release, checked against Google's release feed as Filament checks its downloads, which stays and runs: the updater
// finds itself current then, and downloads nothing more. The updater outlives the report and is left to finish: ended,
// its download would start over at the next read. What it holds of a folder of Filament's meanwhile stays for a later
// read (`clear`, `letGo`), and a name it holds is run from a folder of its own (`runFrom`). A program that answers
// nothing from a name of its own where it does where it is — one that loads files beside it — runs where it is
// (`runOf`): its updater may replace it then, as it does when the person runs it.

import { removeTree } from "../../files/remove-tree.js";
import { createHash, randomBytes } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, open, readdir, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { agyQuotaWindows, printedJson } from "../../core/agent-limits.js";
import { agentEnv, onPath, resolveAgentCommand } from "./agent-process.js";
import { archiveKind } from "./installs.js";
import { firstLine, runReport } from "./program-report.js";

/** What agy is run with: its report of the plan's quota, as JSON. */
export const USAGE_ARGS = Object.freeze(["usage", "--json"]);
/** The longest a report is waited for: agy gives it within a second. */
export const USAGE_WAIT_MS = 30_000;
/** How long a read waits for Google's release feed where it reads it again. */
const FEED_WAIT_MS = 10_000;
/** agy's words where nobody is signed in: "Please sign in to view account usage." */
const SIGN_IN = /\bsign in to view account usage\b/i;
/** The folder beside a version's program that holds the name a report runs it by. */
const APART = "usage";
/** What a run's folder keeps of the program in it beside it: how it was made, by which a restart knows it. */
const RECORD = "made.json";
const WIN = process.platform === "win32";

/**
 * agy's report of its plan's quota: the plan's windows, or nobody signed in with Google on this computer.
 * @typedef {{ signedIn: true, windows: import("../../core/agent-limits.js").PlanWindow[] } | { signedIn: false }} AgyUsage
 */
/**
 * A run's folder's record of the program in it: the file as it stood once made (`made`), and the program it stands in
 * for as it stood then (`of`) — a copy of it, or Google's release the updater put there (`release`).
 * @typedef {{ made: string, of: string, release?: boolean }} RunRecord
 */
/**
 * Google's release feed as agy-feed.js keeps it: the newest release for this computer, whether it is stale, and a read
 * of it again.
 * @typedef {{ view: () => { release: { version: string, url: string, sha512: string } | null }, stale: () => boolean,
 *   refresh: () => Promise<void> }} ReleaseFeed
 */

/** A file as compared: its volume and number, its size and last write. @param {import("node:fs").BigIntStats} s */
const stateOf = (s) => `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}`;

/** A promise's end, whichever it is, or `ms` later at the latest. @param {Promise<unknown>} p @param {number} ms */
const within = (p, ms) =>
  new Promise((done) => {
    const timer = setTimeout(done, ms);
    timer.unref?.();
    const over = () => {
      clearTimeout(timer);
      done(undefined);
    };
    p.then(over, over);
  });

/** A file's SHA-512 in hex, read as a stream. @param {string} file @returns {Promise<string>} */
const sha512Of = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha512");
    createReadStream(file)
      .on("data", (b) => hash.update(b))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });

/**
 * Whether a run that ended by itself never got to be agy: the system's loader ended it — on Windows with a status of a
 * process that died as it loaded (0xC…: a library beside it missing), elsewhere with the loader's exit 127 or a signal
 * nobody sent it (dyld's abort).
 * @param {{ code: number | null }} r
 */
const loaderEnded = (r) => r.code === null || (WIN ? r.code >= 0xc0000000 : r.code === 127);

/** Whether a file starts with `#!`: a script, whose interpreter runs it. @param {string} file */
async function isScript(file) {
  const f = await open(file, "r");
  try {
    const b = Buffer.alloc(2);
    const { bytesRead } = await f.read(b, 0, 2, 0);
    return bytesRead === 2 && b.toString("latin1") === "#!";
  } finally {
    await f.close();
  }
}

/**
 * Antigravity's report of its plan's quota, read by running agy's `usage --json` (`read`). Its programs' names of
 * their own are kept under `dir` (`<data dir>/agents/usage`) for the person's own agy, by upstream, and in a version's
 * folder for one Filament downloaded (`downloaded`, installs.js); `feed` is Google's release feed (agy-feed.js), by
 * which what agy's updater put in such a folder is known to be Google's own release. `copy`: a test's stand-in for the
 * volume's copy.
 * @param {{ dir: string, downloaded?: (command: string) => { program: string, folder: string } | null,
 *   feed?: ReleaseFeed | null, log?: (level: string, msg: string) => void,
 *   copy?: (from: string, to: string, mode: number) => Promise<void> }} o
 */
export function createAgyUsage({ dir, downloaded = () => null, feed = null, log = () => {}, copy: copyTo = copyFile }) {
  /** A run's folder -> the making of its program under way, one at a time. @type {Map<string, Promise<unknown>>} */
  const making = new Map();
  /** A file's state -> its SHA-512, each file hashed once as it stands. @type {Map<string, Promise<string>>} */
  const hashes = new Map();
  /**
   * A program, by its path -> where a run of it got to be agy as it stood then (`state`): from a name of its own
   * (`apart`), or only where it is (`runOf`).
   * @type {Map<string, { state: string, apart: boolean }>}
   */
  const ranAs = new Map();

  /**
   * `fn` once the work on `folder` before it is done: two reads never make, or take away, each other's program.
   * @template T @param {string} folder @param {() => Promise<T>} fn @returns {Promise<T>}
   */
  const inTurn = (folder, fn) => {
    const now = (making.get(folder) || Promise.resolve()).then(fn, fn);
    const after = now.then(() => {}, () => {});
    making.set(folder, after);
    void after.then(() => {
      if (making.get(folder) === after) making.delete(folder);
    });
    return now;
  };

  /** The folder an upstream's own agy runs from: its id where that is a plain name. @param {string} upstream */
  const ownFolder = (upstream) => join(dir, /^[\w-][\w.-]{0,99}$/.test(upstream) ? upstream : createHash("sha256").update(upstream).digest("hex").slice(0, 16));

  /** @param {string} folder @returns {Promise<RunRecord | null>} */
  const recordOf = async (folder) => {
    try {
      const r = JSON.parse(await readFile(join(folder, RECORD), "utf8"));
      return typeof r?.made === "string" && typeof r?.of === "string" ? r : null;
    } catch {
      return null;
    }
  };
  /** @param {string} folder @param {RunRecord} r */
  const keepRecord = async (folder, r) => {
    const tmp = join(folder, `${RECORD}.${randomBytes(4).toString("hex")}.tmp`);
    await writeFile(tmp, JSON.stringify(r), { flush: true });
    await rename(tmp, join(folder, RECORD));
  };

  /** What is in a run's folder but `keep`, taken away; one still running stays for a later read. @param {string} folder @param {string[]} keep */
  const clear = async (folder, keep) => {
    if (!(await lstat(folder).catch(() => null))?.isDirectory()) return;
    for (const name of await readdir(folder).catch(() => [])) if (!keep.includes(name)) await removeTree(join(folder, name)).catch(() => {});
  };

  /** @param {string} file @param {import("node:fs").BigIntStats} s */
  const hashOf = (file, s) => {
    const key = `${file}|${stateOf(s)}`;
    let h = hashes.get(key);
    if (!h) {
      h = sha512Of(file);
      h.catch(() => hashes.delete(key));
      hashes.set(key, h);
      while (hashes.size > 16) hashes.delete(/** @type {string} */ (hashes.keys().next().value));
    }
    return h;
  };

  /**
   * Whether the file at `at` is Google's own release for this computer: its SHA-512 the one Google's release feed gives
   * — the program's own where the feed's download is the program (Windows'); a tarball's elsewhere, which says nothing
   * of the program in it, so none is. A feed gone stale is read again first, once, where the file is not the release it
   * names.
   * @param {string} at @param {import("node:fs").BigIntStats} s
   */
  const googles = async (at, s) => {
    if (!feed) return false;
    const was = feed.view().release;
    if (was && archiveKind(was.url) !== "raw") return false;
    const hash = await hashOf(at, s).catch(() => null);
    if (!hash) return false;
    if (was && hash === was.sha512) return true;
    if (!feed.stale()) return false;
    await within(feed.refresh(), FEED_WAIT_MS);
    const now = feed.view().release;
    return !!now && archiveKind(now.url) === "raw" && hash === now.sha512;
  };

  /**
   * The name a report runs `program` by, in `folder`: the one there where it still is the copy made of it, unchanged
   * since (its record), or Google's own release agy's updater put there (`googles`); else a copy made again, a free
   * clone where the volume makes one. What else is there goes, but for a file still running, which a later read takes.
   * Where the name is held (what the updater put there still open), this read runs from a folder of its own inside.
   * @param {string} program  the program, by its real path @param {string} folder
   * @returns {Promise<string>}
   */
  const runFrom = async (program, folder) => {
    const name = basename(program);
    const at = join(folder, name);
    const vetted = await stat(program, { bigint: true });
    await mkdir(folder, { recursive: true });
    if (!(await lstat(folder)).isDirectory()) throw new Error("The usage folder is a link.");
    const s = await stat(at, { bigint: true }).catch(() => null);
    if (s) {
      const r = await recordOf(folder);
      if (r && r.made === stateOf(s) && r.of === stateOf(vetted)) {
        await clear(folder, [name, RECORD]);
        return at;
      }
      if (await googles(at, s)) {
        await keepRecord(folder, { made: stateOf(s), of: stateOf(vetted), release: true });
        await clear(folder, [name, RECORD]);
        log("info", `agy usage: the program agy's updater put in ${folder} is Google's own release: it stays`);
        return at;
      }
    }
    await clear(folder, [name]);
    const made = `${at}.${randomBytes(4).toString("hex")}.new`;
    await copyTo(program, made, constants.COPYFILE_FICLONE);
    for (let i = 0; ; i++) {
      try {
        await rename(made, at);
        break;
      } catch (/** @type {any} */ e) {
        // Windows can hold a program briefly after it exits. Keep the copy for the next queued read.
        if (WIN && i < 3 && ["EBUSY", "EACCES", "EPERM"].includes(e.code)) {
          await delay(25 * 2 ** i);
          continue;
        }
        const apart = join(folder, randomBytes(4).toString("hex"));
        await mkdir(apart);
        await rename(made, join(apart, name));
        return join(apart, name);
      }
    }
    await keepRecord(folder, { made: stateOf(await stat(at, { bigint: true })), of: stateOf(vetted) });
    return at;
  };

  /**
   * The program a command starts, by its real path, where it is a program of its own that runs from anywhere: an .exe
   * or .com on Windows, a file that is no script elsewhere. Null for one started through another — npm's shim through
   * Node, a script through cmd.exe or its `#!` line —, which finds its files from where it is and so runs as it is.
   * @param {string} command @param {Record<string, string>} env @returns {Promise<string | null>}
   */
  const programOf = async (command, env) => {
    const r = resolveAgentCommand(command, [], env);
    if (r.args.length) return null;
    const file = isAbsolute(r.file) ? r.file : WIN ? null : onPath(r.file, env);
    const real = file ? await realpath(file).catch(() => null) : null;
    if (!real) return null;
    if (WIN) return /\.(exe|com)$/i.test(real) ? real : null;
    return (await isScript(real).catch(() => true)) ? null : real;
  };

  /** A folder no read runs from now, taken away; one held — agy's updater still running from it — stays for a later read. @param {string} folder */
  const letGo = (folder) => inTurn(folder, () => removeTree(folder)).catch(() => {});

  /**
   * A report run for an upstream's command (`start`), in a folder of Filament's own: a program Filament downloaded from
   * its version's folder, the person's own program from the upstream's folder under `dir`, a script or shim as it is
   * (its upstream's folder no longer used then, and taken away). The name is made and the program started from it in
   * the folder's turn, so no other read takes the name away first. A program not yet seen to start from its name that
   * never gets to be agy there — it can't start, or the system's loader ends it (`loaderEnded`) — is run where it is,
   * once: where it gets to be agy there, the name of its own is what failed it (a program that loads files beside it),
   * and it runs where it is from then on, while it stands as it does — its updater free to replace it there, as when the
   * person runs it. A failure of agy's own (an exit of its own) is never run again. → what the run came to.
   * @param {string} upstream @param {string} command @param {Record<string, string>} env
   * @param {(run: { file: string, args: string[], cwd: string }) => ReturnType<typeof runReport>} start
   * @returns {Promise<import("./program-report.js").Ran>}
   */
  const runOf = async (upstream, command, env, start) => {
    const own = ownFolder(upstream);
    const installed = downloaded(command);
    const program = installed ? installed.program : await programOf(command, env);
    const folder = installed ? join(installed.folder, APART) : own;
    const s = program ? await stat(program, { bigint: true }).catch(() => null) : null;
    const state = s ? stateOf(s) : null;
    const was = program ? ranAs.get(program) : undefined;
    const asItIs = async () => {
      await mkdir(dir, { recursive: true });
      return start({ ...resolveAgentCommand(command, [...USAGE_ARGS], env), cwd: dir }).done;
    };
    if (installed) await letGo(own);
    if (!program || (was?.state === state && !was.apart)) {
      await letGo(folder);
      return asItIs();
    }
    const run = await inTurn(folder, async () => {
      const at = await runFrom(program, folder).catch((e) => {
        throw new Error(`the program agy reports from couldn't be made (${e?.code || e?.message || e})`);
      });
      const r = start({ ...resolveAgentCommand(at, [...USAGE_ARGS], env), cwd: dirname(at) });
      return { started: await r.started, done: r.done };
    });
    if (!state || was?.state === state) return run.done;
    // Filament's own end of it (its time, its stop) is no failure of the name's.
    const apart = run.started ? await run.done : null;
    if (apart && !loaderEnded(apart)) {
      ranAs.set(program, { state, apart: true });
      return apart;
    }
    const there = await asItIs().catch(() => null);
    if (!there || loaderEnded(there)) return apart || run.done;
    ranAs.set(program, { state, apart: false });
    log("info", `agy usage: ${program} doesn't start from a name of its own, and runs where it is while it stands as it does: agy's updater may replace it there`);
    return there;
  };

  return {
    /**
     * agy's report of its plan's quota (`<program> usage --json`) for an upstream, run with its launch environment from
     * a name of its own (`runOf`). `waitMs` at most; its stop (`signal`) ends it with what it started. Its answer is
     * never logged; the first line of its errors is a failure's reason, which Check now says and the debug log keeps.
     * → the plan's windows, or nobody signed in (it exits 1 in its sign-in words); throws, in a short reason, where it
     * failed.
     * @param {{ upstream: string, command: string, env?: Record<string, unknown>, envRemove?: unknown, waitMs?: number,
     *   signal?: AbortSignal }} o
     * @returns {Promise<AgyUsage>}
     */
    async read({ upstream, command, env = {}, envRemove = [], waitMs = USAGE_WAIT_MS, signal }) {
      const launch = agentEnv(env, envRemove).env;
      const { code, out, err } = await runOf(upstream, command, launch, (run) => runReport(run.file, run.args, { env: launch, cwd: run.cwd, waitMs, signal, program: "agy", what: "agy usage" }));
      if (code === 0) {
        const answer = printedJson(out);
        if (!answer) throw new Error("agy usage's answer wasn't JSON");
        const data = answer.command?.data;
        if (!Array.isArray(data?.groups)) throw new Error("agy usage's answer named no quota");
        return { signedIn: true, windows: agyQuotaWindows(data) };
      }
      if (code === 1 && SIGN_IN.test(err)) return { signedIn: false };
      const said = firstLine(err);
      throw new Error(`agy usage failed (${code == null ? "it was ended" : `exit code ${code}`})${said ? `: ${said}` : ""}`);
    },
    /**
     * Let go of the folders of upstreams no longer configured, with the program each ran from. Called at start and on
     * every save of the config.
     * @param {{ id: string }[]} upstreams
     */
    async retain(upstreams) {
      if (!(await lstat(dir).catch(() => null))?.isDirectory()) return;
      const kept = new Set(upstreams.map((u) => ownFolder(String(u.id))));
      for (const name of await readdir(dir).catch(() => [])) {
        const folder = join(dir, name);
        if (!kept.has(folder)) await inTurn(folder, () => removeTree(folder)).catch(() => {});
      }
    },
  };
}

/** @typedef {ReturnType<typeof createAgyUsage>} AgyUsageReader */

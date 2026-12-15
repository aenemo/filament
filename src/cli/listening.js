// @ts-check
// Where a running Filament listens, for the command line (the owner's of 11-05: "a full Filament CLI that drives and
// controls Filament"): the server writes `listening.json` in its data folder once it listens — its address, its process
// and its version — and takes it away as it stops. `filament status` and every command that asks the server reads it,
// so a port picked at start (`--port 0`) or changed since is found, never guessed from the config. A file whose process
// is gone (Filament was killed) is no Filament.
import { removeFileSync, tryRemoveFileSync } from "../files/remove-tree.js";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The file's name, in the data folder. */
export const LISTENING_FILE = "listening.json";

/**
 * A file written whole: beside it first and on the disk, then renamed over it, so a read meanwhile (the CLI's, filament
 * update's) never finds it cut short, nor a crash (x92). Written in place where the rename is refused.
 * @param {string} file @param {string} text
 */
export const writeWhole = (file, text) => {
  const part = `${file}.${process.pid}.part`;
  try {
    writeFileSync(part, text, { flush: true });
    renameSync(part, file);
  } catch {
    tryRemoveFileSync(part);
    writeFileSync(file, text, { flush: true });
  }
};

/**
 * What the file says. `url`: where this machine reaches it — a wildcard host is 127.0.0.1, an IPv6 address bracketed.
 * @typedef {{ url: string, host: string, port: number, pid: number, version: string, startedAt: number }} Listening
 */

/**
 * The URL this machine reaches a listener at. @param {string} host @param {number} port
 */
export function listeningUrl(host, port) {
  const h = String(host || "").trim();
  const at = !h || h === "0.0.0.0" || h === "::" || h === "[::]" ? "127.0.0.1" : h.includes(":") && !h.startsWith("[") ? `[${h}]` : h;
  return `http://${at}:${port}`;
}

/**
 * Write it, whole, as the server listens. What fails is the caller's to log: a Filament that cannot write it still serves.
 * @param {string} dataDir @param {Omit<Listening, "url">} o
 */
export function writeListening(dataDir, o) {
  /** @type {Listening} */
  const row = { url: listeningUrl(o.host, o.port), ...o };
  writeWhole(join(dataDir, LISTENING_FILE), `${JSON.stringify(row, null, 2)}\n`);
  return row;
}

/**
 * Take it away, as the server stops — only where it is this process's: a second Filament's on the same folder stays.
 * @param {string} dataDir @param {number} pid
 */
export function removeListening(dataDir, pid) {
  const now = readListening(dataDir, { alive: () => true });
  if (now && now.pid !== pid) return;
  removeFileSync(join(dataDir, LISTENING_FILE));
}

/** Whether a process runs. @param {number} pid */
export const processRuns = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (/** @type {any} */ e) {
    // EPERM: it runs, as another user's.
    return e?.code === "EPERM";
  }
};

/**
 * What the file says, or null: none, unreadable, or its process gone.
 * @param {string} dataDir @param {{ alive?: (pid: number) => boolean }} [o]
 * @returns {Listening | null}
 */
export function readListening(dataDir, { alive = processRuns } = {}) {
  try {
    const row = JSON.parse(readFileSync(join(dataDir, LISTENING_FILE), "utf8"));
    if (!row || typeof row.url !== "string" || !Number.isInteger(row.port) || !Number.isInteger(row.pid)) return null;
    return alive(row.pid) ? row : null;
  } catch {
    return null;
  }
}

/**
 * The start lock's name, in the data folder: the Filament that starts there holds it from before it opens anything —
 * its config, its devices, its archive — until it ends. `listening.json` comes only once it listens, and a first start
 * opens memory for a minute or more before that (the hunt on x46).
 */
export const START_LOCK = "filament.lock";
/** The exit of a start refused because another Filament of its data folder starts or runs there (the app waits for it). */
export const STARTED_ALREADY = 6;

/**
 * A lock's words, as a lock reads them: its pid, when it was taken (null where it does not say) and the rest it says.
 * @typedef {{ pid: number, startedAt: number | null } & Record<string, unknown>} LockRow
 */

/** What is at `file`: its words, and the lock they are (null where they are not, or not yet); null where nothing is. @param {string} file @returns {{ text: string, row: LockRow | null } | null} */
const readLock = (file) => {
  /** @type {string} */
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  try {
    const row = JSON.parse(text);
    return { text, row: row && Number.isInteger(row.pid) && row.pid > 0 ? { ...row, startedAt: Number.isFinite(row.startedAt) ? row.startedAt : null } : null };
  } catch {
    return { text, row: null };
  }
};

/** What the lock says, or null: none, or not (yet) a lock. @param {string} file */
const lockOf = (file) => readLock(file)?.row ?? null;

/** The boot this machine runs, as Linux names it. */
const BOOT_ID = "/proc/sys/kernel/random/boot_id";

/**
 * A process's making, as Linux tells it: the boot it was made in and its start in that boot's ticks — another process
 * has the same pid, never the same making, and no clock is read. Null elsewhere, and where it cannot be read.
 * @param {number} pid
 */
export function processMade(pid) {
  if (process.platform === "win32") return null;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // Its fields past its name, which may hold spaces and parentheses: the 22nd, its start, is the 20th of them.
    const ticks = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
    const boot = readFileSync(BOOT_ID, "utf8").trim();
    return boot && /^\d+$/.test(ticks) ? `${boot}:${ticks}` : null;
  } catch {
    return null;
  }
}

/** This process's making (`processMade`), read once: its locks say it. @type {string | null | undefined} */
let madeHere;
/** This process's making, as its locks say it (`made`); none where the system does not tell it. */
export const ownMade = () => (madeHere === undefined ? (madeHere = processMade(process.pid)) : madeHere) ?? undefined;

/**
 * How much later than its lock was written its holder may read as made, by the machine's clock: ps says a whole
 * second's age, read a moment after it looked, and a clock may be set back a little.
 */
export const MADE_SLACK_MS = 5_000;

/**
 * Whose a pid a lock or a row names is now: "holder", its process's yet; "gone", ended, or another process's, given
 * that pid since (Windows gives one again soon, and the next boot gives its first processes the last boot's);
 * "unsure", where nothing tells.
 * @typedef {"holder" | "gone" | "unsure"} Holder
 */

/** How long the system's table's word on a holder that runs is kept: a look that comes often reads it once a while. */
const TOLD_MS = 5_000;
/** The table's words, by pid and when the row was written: a gone one's for good, the rest for TOLD_MS. @type {Map<string, { who: Holder, at: number }>} */
const told = new Map();

/**
 * Whose the pid a lock or a row names is (`Holder`). A row that says its holder's making (`made`) is told by it; on
 * Windows and macOS one written before the process under its pid was made (its `startedAt`, past MADE_SLACK_MS) is
 * another's, as the system's table says when each was made (left-running.js `listProcesses`) — its word kept a while,
 * but where `fresh` asks it now (before an end). Never by Linux's table, which counts from its boot by a clock that may
 * have been set since (a Pi's, at its first network). Unsure: a row that says neither, or a table that could not be read.
 * @param {number} pid @param {{ startedAt?: unknown, made?: unknown }} [row] @param {{ fresh?: boolean }} [o]
 * @returns {Promise<Holder>}
 */
export async function holderOf(pid, row = {}, { fresh = false } = {}) {
  if (!processRuns(pid)) return "gone";
  const made = typeof row.made === "string" ? processMade(pid) : null;
  if (made) return made === row.made ? "holder" : "gone";
  if ((process.platform !== "win32" && process.platform !== "darwin") || typeof row.startedAt !== "number" || !Number.isFinite(row.startedAt)) return "unsure";
  const key = `${pid}:${row.startedAt}`;
  const kept = fresh ? null : told.get(key);
  if (kept && (kept.who === "gone" || Date.now() - kept.at < TOLD_MS)) return kept.who;
  const { listProcesses } = await import("../adapters/agents/left-running.js");
  const table = await listProcesses();
  const p = table.find((x) => x.pid === pid);
  // Not in a table read whole: it ended meanwhile. A table that could not be read says nothing.
  /** @type {Holder} */
  const who = p ? (p.startedAt <= row.startedAt + MADE_SLACK_MS ? "holder" : "gone") : table.length ? "gone" : "unsure";
  told.set(key, { who, at: Date.now() });
  return who;
}

/** Whether a lock's holder runs (`holderOf`): where nothing tells, the pid alone. @param {number} pid @param {{ startedAt?: unknown, made?: unknown }} [row] */
export const holderRuns = async (pid, row = {}) => (await holderOf(pid, row)) !== "gone";

/**
 * Whether a Filament holds the data folder's start lock now — one starting there, or running —: its holder runs
 * (`holderRuns`). A lock whose holder is gone is held by no one: the next start takes it over.
 * @param {string} dataDir
 */
export async function startLockHeld(dataDir) {
  const row = lockOf(join(dataDir, START_LOCK));
  return !!row && (await holderRuns(row.pid, row));
}

/**
 * Take the data folder's start lock for this process, before anything in the folder is opened: a second Filament on one
 * folder raced the first on its files while the first opened memory, before either listened (`takeLock`).
 * @param {string} dataDir
 * @param {{ pid?: number, alive?: (pid: number, row: LockRow) => boolean | Promise<boolean>, now?: () => number, pause?: (ms: number) => unknown }} [o]
 */
export function takeStartLock(dataDir, o = {}) {
  try {
    mkdirSync(dataDir, { recursive: true });
  } catch {}
  return takeLock(join(dataDir, START_LOCK), o);
}

/**
 * A lock file taken for this process: made only where none is, and on the disk at once, as a file renamed is (`row`,
 * its words — the pid, when and its making, or a caller's own that say the pid). A lock whose holder is gone (killed,
 * crashed: `holderRuns`) is taken over; one just made, its words not yet written, is read again a moment later first.
 * One taken over is removed under a claim on its very words, which one process holds at a time, and only where it
 * says them still: another's lock — one that took it over first — is never removed, nor moved, so two that found the
 * same gone lock never both hold it. A folder that takes no lock file (read-only, say) is unlocked: what fails there
 * says itself.
 * @param {string} file
 * @param {{ pid?: number, alive?: (pid: number, row: LockRow) => boolean | Promise<boolean>, now?: () => number, pause?: (ms: number) => unknown, row?: { pid: number } & Record<string, any> }} [o]
 * @returns {Promise<{ ok: true, release: () => void } | { ok: false, pid: number, startedAt: number | null, file: string }>}
 */
export async function takeLock(file, { pid = process.pid, alive = holderRuns, now = Date.now, pause = (ms) => new Promise((r) => setTimeout(r, ms)), row } = {}) {
  const words = `${JSON.stringify(row || { pid, startedAt: now(), made: pid === process.pid ? ownMade() : undefined })}\n`;
  const release = () => {
    if (lockOf(file)?.pid === pid) removeFileSync(file);
  };
  /** What is at `at`, read again a moment later where its words are not yet a lock's; null where nothing is. @param {string} at */
  const look = async (at) => {
    let seen = readLock(at);
    for (let looks = 0; seen && !seen.row && looks < 5; looks++) {
      await pause(100);
      seen = readLock(at);
    }
    return seen;
  };
  /** Whether what was seen is another process's that runs. @param {{ row: LockRow | null } | null} seen */
  const holds = async (seen) => !!seen?.row && seen.row.pid !== pid && (await alive(seen.row.pid, seen.row));
  /**
   * The gone lock that says `text` removed, where it says it still, under a claim on those words: made only where none
   * is, so of those that found it one at a time removes it. A claim whose process is gone is passed for the next, never
   * removed while the lock may stand; once it does not, no claim on its words holds anything, and each goes. False where
   * the lock stands: another's claim on it that runs, or one that could not be removed.
   * @param {string} text
   */
  const clear = async (text) => {
    const key = createHash("sha256").update(text).digest("hex").slice(0, 16);
    for (let n = 0; ; n++) {
      try {
        writeFileSync(`${file}.${key}.${n}.claim`, words, { flag: "wx", flush: true });
      } catch (/** @type {any} */ e) {
        if (e?.code !== "EEXIST" || (await holds(await look(`${file}.${key}.${n}.claim`)))) return false;
        continue;
      }
      try {
        if (readLock(file)?.text === text) removeFileSync(file);
      } catch {}
      const gone = readLock(file)?.text !== text;
      for (let k = gone ? 0 : n; k <= n; k++)
        try {
          removeFileSync(`${file}.${key}.${k}.claim`);
        } catch {}
      return gone;
    }
  };
  for (let tries = 0; tries < 4; tries++) {
    try {
      writeFileSync(file, words, { flag: "wx", flush: true });
      return { ok: true, release };
    } catch (/** @type {any} */ e) {
      if (e?.code !== "EEXIST") return { ok: true, release: () => {} };
    }
    const seen = await look(file);
    if (!seen) continue;
    if (seen.row && (await holds(seen))) return { ok: false, pid: seen.row.pid, startedAt: seen.row.startedAt, file };
    // Its holder gone, never a lock, or this very process's (a pid used again): taken over.
    if (!(await clear(seen.text))) await pause(100);
  }
  const held = lockOf(file);
  return { ok: false, pid: held?.pid ?? 0, startedAt: held?.startedAt ?? null, file };
}

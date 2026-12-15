// @ts-check
// Some Electron versions descend through Windows junctions during a recursive removal.
// Inspect the path itself at every level. Only real directories are opened, links go by unlink.
import { chmodSync, lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import { chmod, lstat, readdir, realpath, rmdir, unlink } from "node:fs/promises";
import { checkParent, plainPath } from "./plain-path.js";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const AGAIN = new Set(["EBUSY", "EPERM", "ENOTEMPTY", "EMFILE", "ENFILE"]);

/** Strip trailing separators so lstat never follows a directory link. @param {string} path */
function rootOf(path) {
  const at = resolve(path);
  if (!path || dirname(at) === at) throw new Error("A tree removal needs a path below the root.");
  return at;
}

/** Git packs can be read-only on Windows. Never change permissions through a link.
 * @param {import("node:fs").Stats} st */
function writable(st) {
  if (st.isSymbolicLink()) return 0;
  const needs = st.isDirectory() ? 0o700 : process.platform === "win32" && st.isFile() ? 0o200 : 0;
  return (st.mode & needs) === needs ? 0 : (st.mode & 0o777) | needs;
}

/** @param {NodeJS.ErrnoException} e */
function onlyMissing(e) {
  if (e.code !== "ENOENT") throw e;
  return null;
}

/** Keep removing siblings of a held file and report the original failure after all writes finish. */
function failures() {
  /** @type {NodeJS.ErrnoException | undefined} */
  let first;
  /** @type {NodeJS.ErrnoException | undefined} */
  let missing;
  return {
    record(/** @type {NodeJS.ErrnoException} */ error) {
      if (error.code === "ENOENT") missing ??= error;
      else first ??= error;
    },
    check() { if (first) throw first; return missing; },
  };
}

/** @param {string} path */
async function removeOnce(path) {
  const pending = [path];
  const dirs = [];
  const errors = failures();
  while (pending.length) {
    /** @type {Map<string, Promise<string>>} */
    const parents = new Map();
    await Promise.all(pending.splice(-16).map(async at => {
      try {
        const parent = dirname(at);
        const physical = parents.get(parent) ?? realpath(parent);
        parents.set(parent, physical);
        checkParent(parent, await physical);
        const st = await lstat(at);
        const mode = writable(st);
        if (mode) await chmod(at, mode);
        if (st.isSymbolicLink() || !st.isDirectory()) return await unlink(at);
        const names = await readdir(at);
        checkParent(at, await realpath(at));
        dirs.push(at);
        for (const name of names) pending.push(join(at, name));
      } catch (/** @type {any} */ e) {
        errors.record(e);
      }
    }));
  }
  for (const dir of dirs.reverse()) {
    try {
      checkParent(dir, await realpath(dir));
      await rmdir(dir);
    } catch (/** @type {any} */ e) { errors.record(e); }
  }
  const missing = errors.check();
  if (missing && await lstat(path).catch(onlyMissing)) throw missing;
}

/** Retry only the whole tree. The total wait is at most delayMs × tries × (tries + 1) / 2.
 * @param {string} path @param {{ tries?: number, delayMs?: number, within?: string }} [o] */
export async function removeTree(path, { tries = 0, delayMs = 100, within } = {}) {
  const named = rootOf(path);
  const parent = await realpath(dirname(named)).catch(onlyMissing);
  if (!parent) return;
  if (within) {
    if (!plainPath(dirname(named), within)) throw new Error("Cannot remove outside the managed folder.");
    // The first realpath yielded. Reject a parent that changed during the lookup.
    try {
      checkParent(parent, realpathSync.native(dirname(named)));
    } catch (/** @type {any} */ e) {
      onlyMissing(e);
      return;
    }
  }
  const root = join(parent, basename(named));
  for (let n = 1; ; n++) {
    try {
      return await removeOnce(root);
    } catch (/** @type {any} */ e) {
      if (n > tries || !AGAIN.has(e?.code)) throw e;
      await sleep(n * delayMs);
    }
  }
}

/** A synchronous caller gets one pass, without blocking to wait for held files. @param {string} path */
export function removeTreeSync(path) {
  const named = rootOf(path);
  let root;
  try {
    root = join(realpathSync.native(dirname(named)), basename(named));
  } catch (/** @type {any} */ e) {
    onlyMissing(e);
    return;
  }
  const pending = [root];
  let checked = "";
  const dirs = [];
  const errors = failures();
  while (pending.length) {
    const at = /** @type {string} */ (pending.pop());
    try {
      const parent = dirname(at);
      if (checked !== parent) {
        checkParent(parent, realpathSync.native(parent));
        checked = parent;
      }
      const st = lstatSync(at);
      const mode = writable(st);
      if (mode) chmodSync(at, mode);
      if (st.isSymbolicLink() || !st.isDirectory()) unlinkSync(at);
      else {
        const names = readdirSync(at);
        checkParent(at, realpathSync.native(at));
        checked = at;
        dirs.push(at);
        for (const name of names) pending.push(join(at, name));
      }
    } catch (/** @type {any} */ e) {
      errors.record(e);
    }
  }
  for (const dir of dirs.reverse()) {
    try {
      checkParent(dir, realpathSync.native(dir));
      rmdirSync(dir);
    } catch (/** @type {any} */ e) { errors.record(e); }
  }
  const missing = errors.check();
  if (missing && lstatSync(root, { throwIfNoEntry: false })) throw missing;
}

/** Remove a single file or link without Electron's synchronous rm retries. @param {string} path */
export function removeFileSync(path) {
  try {
    unlinkSync(path);
  } catch (/** @type {any} */ e) {
    if (e.code !== "ENOENT") throw e;
  }
}

/** Fail if a writer has put anything in the folder since the caller checked. @param {string} path */
export function removeEmptyDirSync(path) {
  rmdirSync(rootOf(path));
}

/** A failure after the operation succeeded must not turn it into a failed operation. */
export function cleanupWarning(error) {
  if (error?.code !== "ENOENT") process.emitWarning(`Could not finish cleanup (${error?.syscall || "remove"}, ${error?.code || "unknown error"}).`, { code: "FILAMENT_CLEANUP" });
}

/** Best-effort cleanup of a temporary file. @param {string} path */
export function tryRemoveFileSync(path) {
  try {
    removeFileSync(path);
  } catch (e) {
    cleanupWarning(e);
  }
}

/** Clean up after an async operation even if some files have to wait for a sweep.
 * @param {string} path @param {string} [within] */
export async function tryRemoveTree(path, within) {
  try {
    await removeTree(path, { within });
    return true;
  } catch (e) {
    cleanupWarning(e);
    return false;
  }
}

/** For best-effort sweeps that can leave a held file until next time. @param {string} path @param {string} [within] */
export function tryRemoveTreeSync(path, within) {
  try {
    if (within && !plainPath(dirname(resolve(path)), within)) throw new Error("Cannot remove outside the managed folder.");
    removeTreeSync(path);
    return true;
  } catch (e) {
    cleanupWarning(e);
    return false;
  }
}

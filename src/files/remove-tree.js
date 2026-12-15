// @ts-check
// Some Electron versions descend through Windows junctions during a recursive removal.
// Inspect the path itself at every level. Only real directories are opened, links go by unlink.
import { chmodSync, lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import { chmod, lstat, readdir, realpath, rmdir, unlink } from "node:fs/promises";
import { checkParent } from "./plain-path.js";
import { dirname, join, resolve } from "node:path";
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

/** Keep removing siblings of a held file and report the original failure after all writes finish. */
function failures() {
  /** @type {NodeJS.ErrnoException | undefined} */
  let first;
  return {
    record(/** @type {NodeJS.ErrnoException} */ error) {
      if (error.code !== "ENOENT") first ??= error;
    },
    check() { if (first) throw first; },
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
      checkParent(dirname(dir), await realpath(dirname(dir)));
      await rmdir(dir);
    } catch (/** @type {any} */ e) { errors.record(e); }
  }
  errors.check();
}

/** Retry only the whole tree. The total wait is at most delayMs × tries × (tries + 1) / 2.
 * @param {string} path @param {{ tries?: number, delayMs?: number }} [o] */
export async function removeTree(path, { tries = 0, delayMs = 100 } = {}) {
  const root = rootOf(path);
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
  const pending = [rootOf(path)];
  const dirs = [];
  const errors = failures();
  while (pending.length) {
    const at = /** @type {string} */ (pending.pop());
    try {
      checkParent(dirname(at), realpathSync.native(dirname(at)));
      const st = lstatSync(at);
      const mode = writable(st);
      if (mode) chmodSync(at, mode);
      if (st.isSymbolicLink() || !st.isDirectory()) unlinkSync(at);
      else {
        const names = readdirSync(at);
        checkParent(at, realpathSync.native(at));
        dirs.push(at);
        for (const name of names) pending.push(join(at, name));
      }
    } catch (/** @type {any} */ e) {
      errors.record(e);
    }
  }
  for (const dir of dirs.reverse()) {
    try {
      checkParent(dirname(dir), realpathSync.native(dirname(dir)));
      rmdirSync(dir);
    } catch (/** @type {any} */ e) { errors.record(e); }
  }
  errors.check();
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
  rmdirSync(path);
}

/** For best-effort sweeps that can leave a held file until next time. @param {string} path */
export function tryRemoveTreeSync(path) {
  try {
    removeTreeSync(path);
    return true;
  } catch {
    return false;
  }
}

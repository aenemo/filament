// @ts-check
import { lstatSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/** macOS exposes these system folders through /private. @param {string} path */
export const physical = path => process.platform === "darwin" ? path.replace(/^\/(tmp|var|etc)(?=\/|$)/, "/private/$1") : path;

/** Check an owned folder and its children, allowing the user's layout above it.
 * @param {string} path @param {string} [root] */
export function plainPath(path, root = path) {
  const start = resolve(root);
  const rel = relative(start, resolve(path));
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) return false;
  let at = start;
  for (const name of ["", ...rel.split(sep).filter(Boolean)]) {
    if (name) at = resolve(at, name);
    const st = lstatSync(at, { throwIfNoEntry: false });
    if (!st) break;
    if (st.isSymbolicLink()) return false;
  }
  return true;
}

/**
 * Whether a file stands on disk under this very spelling of its name, each folder on its way too: a disk that ignores
 * case finds it under another spelling as well. One whose folder cannot be read stands.
 * @param {string} root @param {string} path  below `root`, "/" between its names
 */
export function spelledOnDisk(root, path) {
  let dir = root;
  for (const name of path.split("/")) {
    try {
      if (!readdirSync(dir).includes(name)) return false;
    } catch (/** @type {any} */ e) {
      return e?.code !== "ENOENT" && e?.code !== "ENOTDIR";
    }
    dir = join(dir, name);
  }
  return true;
}

/**
 * Whether a file stands on disk under one name alone, so a write through it changes no other (a hard link's): a count
 * the disk does not tell is no proof. @param {{ nlink: number }} st
 */
export const oneName = (st) => st.nlink === 1;

/**
 * A file's permission bits where git keeps it executable or not: execute set wherever read is, or cleared, the rest as
 * `mode` has them. @param {number} mode @param {boolean} exec
 */
export const gitMode = (mode, exec) => (exec ? mode | ((mode & 0o444) >> 2) : mode & ~0o111);

/** Recheck queued work against its physical parent before deletion.
 * @param {string} parent @param {string} real */
export function checkParent(parent, real) {
  if (relative(parent, real)) throw new Error("Cannot remove through a linked folder: " + parent);
}

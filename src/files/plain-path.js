// @ts-check
import { lstatSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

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

/** Recheck queued work against its physical parent before deletion.
 * @param {string} parent @param {string} real */
export function checkParent(parent, real) {
  if (relative(parent, real)) throw new Error("Cannot remove through a linked folder: " + parent);
}

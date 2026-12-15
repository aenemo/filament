// @ts-check
import { lstatSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

/** macOS exposes these system folders through /private. @param {string} path */
export const physical = path => process.platform === "darwin" ? path.replace(/^\/(tmp|var|etc)(?=\/|$)/, "/private/$1") : path;

/** Allow missing components when preparing a new folder, never a link in an existing one.
 * @param {string} path */
export function plainPath(path) {
  const parts = [];
  for (let p = physical(resolve(path)); p !== dirname(p); p = dirname(p)) parts.push(p);
  for (const p of parts.reverse()) {
    const st = lstatSync(p, { throwIfNoEntry: false });
    if (!st) break;
    if (st.isSymbolicLink()) return false;
  }
  return true;
}

/** Recheck queued work against its physical parent before deletion.
 * @param {string} parent @param {string} real */
export function checkParent(parent, real) {
  if (relative(physical(parent), real)) throw new Error("Cannot remove through a linked folder: " + parent);
}

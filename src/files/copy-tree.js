// @ts-check
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** @param {string} root @param {string} path */
function inside(root, path) {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

/** @typedef {{ path: string, target: string, dest: string }} Link */

/** Node reports the same mode for both kinds of broken Windows links. Read their directory bits together.
 * @param {Link[]} links */
function keepBroken(links) {
  if (!links.length) return;
  const shell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const command = [
    '$ErrorActionPreference = "Stop"',
    "[Console]::InputEncoding = [Text.Encoding]::UTF8",
    "foreach ($p in (ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd()))) { [IO.File]::GetAttributes($p).HasFlag([IO.FileAttributes]::Directory) }",
  ].join("\n");
  const kinds = execFileSync(shell, ["-NoProfile", "-NonInteractive", "-Command", command], {
    input: JSON.stringify(links.map(l => l.path)), encoding: "utf8", windowsHide: true, timeout: 10_000, stdio: "pipe",
  }).trim().split(/\r?\n/);
  if (kinds.length !== links.length || kinds.some(k => k !== "True" && k !== "False")) throw new Error("Cannot tell which kind of link to back up.");
  links.forEach(({ target, dest }, i) => keepLink(target, dest, kinds[i] === "True"));
}

/** @param {string} target @param {string} dest @param {boolean} dir */
function keepLink(target, dest, dir) {
  symlinkSync(target, dest, dir ? (isAbsolute(target) ? "junction" : "dir") : "file");
}

/**
 * Copy to a fresh path or empty folder. Only "inside" materializes links, with the same filter on resolved targets.
 * @param {string} from @param {string} to
 * @param {{ links: "skip" | "keep" | "inside", filter?: (relativePath: string) => boolean }} options
 */
export function copyTreeSync(from, to, { links, filter }) {
  const source = join(realpathSync.native(dirname(resolve(from))), basename(resolve(from)));
  const requested = resolve(to);
  const st = lstatSync(source);
  if (st.isSymbolicLink()) {
    if (links === "skip") return;
    if (links !== "keep") throw new Error("The copy source is a link.");
  }

  const root = st.isSymbolicLink() ? source : realpathSync.native(source);
  const parent = dirname(requested);
  let base = parent;
  while (!lstatSync(base, { throwIfNoEntry: false }) && dirname(base) !== base) base = dirname(base);
  if (!statSync(base).isDirectory()) throw new Error("Unsafe copy destination.");
  const physical = realpathSync.native(base);
  if (inside(root, physical)) throw new Error("Unsafe copy destination.");
  const dest = resolve(physical, relative(base, requested));
  const existing = lstatSync(dest, { throwIfNoEntry: false });
  if (existing && (!existing.isDirectory() || !st.isDirectory() || readdirSync(dest).length)) {
    throw new Error("A copy needs an empty destination.");
  }
  mkdirSync(dirname(dest), { recursive: true });

  const copying = new Set();
  /** @type {Link[]} */
  const broken = [];
  /** @param {string} path @param {string} out */
  function copy(path, out) {
    let entry = lstatSync(path);
    if (entry.isSymbolicLink()) {
      if (links === "skip") return;
      if (links === "keep") {
        const target = readlinkSync(path);
        if (process.platform !== "win32") return keepLink(target, out, false);
        const st = statSync(path, { throwIfNoEntry: false });
        if (st) keepLink(target, out, st.isDirectory());
        else broken.push({ path, target, dest: out });
        return;
      }
      if (links !== "inside") throw new Error("Choose how to copy links.");
      let target;
      try {
        target = realpathSync.native(path);
      } catch {
        return;
      }
      if (!inside(root, target) || (filter && !filter(relative(root, target)))) return;
      entry = lstatSync(target);
      if (entry.isDirectory() && copying.has(target)) return;
      path = target;
    }
    if (entry.isFile()) return copyFileSync(path, out, constants.COPYFILE_EXCL);
    if (!entry.isDirectory()) throw new Error("Only regular files, folders and links can be copied.");
    if (out !== dest || !existing) mkdirSync(out, { mode: (entry.mode & 0o777) | 0o700 });
    copying.add(path);
    try {
      for (const name of readdirSync(path)) {
        const child = join(path, name);
        if (!filter || filter(relative(root, child))) copy(child, join(out, name));
      }
    } finally {
      copying.delete(path);
    }
  }
  copy(root, dest);
  keepBroken(broken);
}

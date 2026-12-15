// @ts-check
// Disposable workers can verify a folder before it has a Git history.
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fewAtOnce } from "../../core/at-once.js";
import { credentialFolderOf, privateKeyIn, secretFileOf } from "../../core/secret-files.js";
import { removeTree } from "../tools/remove-tree.js";
import { git } from "./snapshot.js";
import { DEPENDENCY_DIRS, gitBytes } from "./worktree.js";

const prefix = "filament-verify-";
const marker = ".filament-verification";
/** @param {string} path */
const outside = path => isAbsolute(path) || path === ".." || path.startsWith(".." + sep);
/** @type {Map<string, { id: string, source: string }>} */
const active = new Map();

/** The worker's specific temporary checkout is valid only while held. @param {string} root @param {string} id */
export function verificationSource(root, id) {
  const live = active.get(root);
  return live && live.id === id ? live.source : "";
}

/** Sweep only marked copies whose host process has exited. @param {string} [temp] */
export async function sweepVerificationCopies(temp = tmpdir()) {
  for (const name of await readdir(temp)) {
    const pid = /^filament-verify-([1-9]\d*)-[A-Za-z0-9]{6}$/.exec(name)?.[1];
    if (!pid) continue;
    try { process.kill(Number(pid), 0); continue; }
    catch (/** @type {any} */ e) { if (e.code !== "ESRCH") continue; }
    const dir = join(temp, name);
    if (!(await lstat(dir).catch(() => null))?.isDirectory()) continue;
    if ((await lstat(join(dir, marker)).catch(() => null))?.isFile())
      await removeTree(dir, { tries: 3 }).catch(() => {});
  }
}

/** @param {string} file @param {string} to @param {import("node:fs").Stats} st @param {AbortSignal | null} signal */
async function copyRegular(file, to, st, signal) {
  signal?.throwIfAborted();
  if (relative(file, await realpath(file))) return "unavailable";
  // Check and copy the same open file, including when a link or directory changed during the scan.
  const input = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const seen = await input.stat();
    if (seen.dev !== st.dev || seen.ino !== st.ino || seen.size !== st.size || !seen.isFile()) return "unavailable";
    const head = Buffer.alloc(Math.min(seen.size, 4096));
    const { bytesRead } = await input.read(head, 0, head.length, 0);
    if (privateKeyIn(head.toString("utf8", 0, bytesRead))) return "excluded";
    await mkdir(dirname(to), { recursive: true });
    const output = await open(to, "wx", seen.mode & 0o777);
    try {
      if (seen.size) await output.writeFile(input.createReadStream({ start: 0, end: seen.size - 1, autoClose: false }), { signal: signal ?? undefined });
    } finally {
      await output.close();
    }
    const after = await input.stat();
    if (after.size !== seen.size || after.mtimeMs !== seen.mtimeMs) {
      await rm(to);
      return "unavailable";
    }
    return "copied";
  } finally {
    await input.close();
  }
}

/**
 * Use Git's ignore rules even outside a repository. The temporary index never touches the original folder.
 * @param {string} folder
 * @param {import("./snapshot.js").RepoPlace} found
 * @param {(path: string) => boolean} allowed
 * @param {AbortSignal | null} signal
 * @param {string} [worker]
 */
export async function verificationCopy(folder, found, allowed, signal, worker = "") {
  if (found.head || (!found.repo && !found.error.startsWith("not a git repository"))) return null;
  signal?.throwIfAborted();
  const cwd = await realpath(folder);
  const repo = found.repo && await realpath(found.repo);
  const source = repo && allowed(repo) ? repo : cwd;
  const sub = relative(source, cwd);
  if (outside(sub) || !allowed(cwd) || !allowed(source))
    throw new Error("Choose a project folder within the chat's allowed folders");
  if (source === dirname(source) || !relative(await realpath(homedir()), source) || credentialFolderOf(cwd) || cwd.split(sep).some(p => p.toLowerCase() === ".git"))
    throw new Error("Choose a project folder outside Git metadata and credentials. Filament cannot copy a drive or home folder");
  signal?.throwIfAborted();
  const temp = await realpath(tmpdir());
  const fromSource = relative(source, temp);
  if (!outside(fromSource))
    throw new Error("Choose a project outside the parent of the system temporary folder");
  const home = await mkdtemp(join(temp, prefix + process.pid + "-"));
  const project = join(home, "project");
  const root = join(project, sub);
  const close = async () => {
    active.delete(root);
    await removeTree(home, { tries: 3 });
  };
  try {
    await writeFile(join(home, marker), "", { flag: "wx" });
    await mkdir(root, { recursive: true });
    // Bound Git discovery inside the copy even when the machine's temporary folder is inside another repository.
    const init = await git(["init", "-q", "--template=", project], { cwd: home, signal });
    signal?.throwIfAborted();
    if (init.code) throw new Error(init.error || init.err || "Cannot prepare Git's file list");
    const args = found.repo ? [] : ["--git-dir=" + join(project, ".git"), "--work-tree=" + source];
    const result = await gitBytes([...args, "ls-files", "-z", "--cached", "--others", "--exclude-standard",
      ...DEPENDENCY_DIRS.map(n => "--exclude=" + n + "/"), "--", "."], { cwd: source, signal });
    signal?.throwIfAborted();
    if (result.code) throw new Error(result.err.trim() || "Cannot list project files");
    const names = [...new Set(result.out.toString("utf8").split("\0").filter(Boolean))];
    const paths = names.filter(name => !isAbsolute(name) && !secretFileOf(name) &&
      !name.split(/[\\/]/).some(p => !p || p === ".." || p === "." || p.toLowerCase() === ".git" || DEPENDENCY_DIRS.includes(p)));
    const tooLarge = "The verification copy exceeds 2 GiB or 100,000 files. Exclude generated files in .gitignore or open a smaller folder";
    if (paths.length > 100_000) throw new Error(tooLarge);
    let skipped = 0, bytes = 0, copied = 0;
    // Only source races may be skipped. A write failure must never leave a partial file in a launched copy.
    const files = await fewAtOnce(paths, async name => {
      signal?.throwIfAborted();
      if (bytes > 2 * 1024 ** 3) return null;
      const file = resolve(source, name);
      const st = await lstat(file).catch((/** @type {any} */ e) => {
        if (!["ENOENT", "EBUSY", "EPERM"].includes(e.code)) throw e;
        skipped++;
        return null;
      });
      if (!st?.isFile()) return null;
      bytes += st.size;
      if (bytes > 2 * 1024 ** 3) throw new Error(tooLarge);
      return { name, file, st };
    });
    // Let every pending write finish before removing a failed copy.
    /** @type {unknown} */
    let failure;
    await fewAtOnce(files, async entry => {
      if (failure || !entry) return;
      try {
        const result = await copyRegular(entry.file, join(project, entry.name), entry.st, signal);
        if (result === "copied") copied++;
        if (result === "unavailable") skipped++;
      } catch (/** @type {any} */ e) {
        if (e.path === entry.file && ["ENOENT", "EBUSY", "EPERM"].includes(e.code) && ["open", "realpath", "lstat"].includes(e.syscall)) skipped++;
        else failure ??= e;
      }
    });
    if (failure) throw failure;
    signal?.throwIfAborted();
    if (!copied) throw new Error("This folder has no project files available to verify");
    if (worker) active.set(root, { id: worker, source });
    const warning = skipped ? `Filament skipped ${skipped} unavailable file${skipped === 1 ? "" : "s"} while preparing this copy.` : "";
    return { root, close, warning };
  } catch (e) {
    await close();
    throw e;
  }
}

// @ts-check
// Disposable workers can verify a folder before it has a Git history.
import { removeTree } from "../../files/remove-tree.js";
import { constants, realpath as byLinks } from "node:fs";
import { promisify } from "node:util";
import { setImmediate as breathe } from "node:timers/promises";
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fewAtOnce } from "../../core/at-once.js";
import { credentialFolderOf, privateKeyIn, secretFileOf } from "../../core/secret-files.js";
import { git } from "./snapshot.js";
import { DEPENDENCY_DIRS, gitBytes, linkDependencies } from "./worktree.js";

const prefix = "filament-verify-";
const marker = ".filament-verification";
const maxBytes = 2 * 1024 ** 3;
const tooLarge = "The verification copy exceeds 2 GiB or 100,000 files. Exclude generated files in .gitignore or open a smaller folder";
const unavailable = new Set(["ENOENT", "EBUSY", "EPERM", "EACCES"]);
const fencePath = promisify(byLinks);
/** @param {string} path */
const outside = (path) => isAbsolute(path) || path === ".." || path.startsWith(".." + sep);
// A coding agent keys its session by cwd. A follow-up recreates the folder, never its prior contents.
/** @type {WeakMap<{ id: string }, string>} */
const homes = new WeakMap();
/** @type {Map<string, { id: string, source: string }>} */
const active = new Map();

/** The worker's specific temporary checkout is valid only while held. @param {string} root @param {string} id */
export function verificationSource(root, id) {
  const live = active.get(root);
  return live && live.id === id ? live.source : "";
}

/** @type {Map<string, { timer: NodeJS.Timeout, removing?: Promise<void> }>} */
const retry = new Map();

/** @param {string} dir */
async function marked(dir) {
  return (await lstat(dir).catch(() => null))?.isDirectory() && (await lstat(join(dir, marker)).catch(() => null))?.isFile();
}

/** Keep the marker until all project files are gone. @param {string} dir */
async function discard(dir) {
  try {
    if ((await lstat(dir).catch(() => null))?.isDirectory()) await removeTree(join(dir, "project"), { tries: 3 });
    await removeTree(dir, { tries: 3 });
  } catch (e) {
    const timer = setTimeout(() => {
      const job = retry.get(dir);
      if (job?.timer !== timer) return;
      job.removing = marked(dir).then(async (held) => {
        if (held) await discard(dir);
        retry.delete(dir);
      }).catch(() => {});
    }, 30_000);
    timer.unref();
    retry.set(dir, { timer });
    throw e;
  }
}

// An ACP process can hold its cwd open on Windows. Take the marked home back from its cleanup timer.
/** @param {string} dir */
async function reclaim(dir) {
  await retry.get(dir)?.removing;
  const job = retry.get(dir);
  if (!job) return false;
  clearTimeout(job.timer);
  retry.delete(dir);
  return marked(dir);
}

/** Keep only the real directories leading to the worker's cwd. @param {string} home @param {string} root */
async function emptyCopy(home, root) {
  let dir = home;
  for (const keep of [...relative(home, root).split(sep), ""]) {
    const entries = await readdir(dir, { withFileTypes: true });
    let child = "";
    for (const entry of entries) {
      if (dir === home && entry.name === marker) continue;
      const path = join(dir, entry.name);
      if (entry.name === keep && entry.isDirectory()) child = path;
      else await removeTree(path, { tries: 3 });
    }
    if (!child) return;
    dir = child;
  }
}

/** Sweep only marked copies whose host process has exited. @param {string} [temp] */
export async function sweepVerificationCopies(temp = tmpdir()) {
  for (const name of await readdir(temp)) {
    const pid = /^filament-verify-([1-9]\d*)-[A-Za-z0-9]{6}$/.exec(name)?.[1];
    if (!pid) continue;
    try { process.kill(Number(pid), 0); continue; }
    catch (/** @type {any} */ e) { if (e.code !== "ESRCH") continue; }
    const dir = join(temp, name);
    if (!retry.has(dir) && await marked(dir)) await discard(dir).catch(() => {});
  }
}

/** @param {string} file @param {string} to @param {import("node:fs").Stats} st @param {AbortSignal | null} signal */
async function copyRegular(file, to, st, signal) {
  signal?.throwIfAborted();
  if (relative(file, await realpath(file))) return "link";
  // Check and copy the same open file, including when a link or directory changed during the scan.
  const input = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const seen = await input.stat();
    if (seen.dev !== st.dev || seen.ino !== st.ino || seen.size !== st.size || !seen.isFile()) return "unavailable";
    const head = Buffer.alloc(Math.min(seen.size, 4096));
    const { bytesRead } = await input.read(head, 0, head.length, 0);
    if (bytesRead !== head.length) return "unavailable";
    if (privateKeyIn(head.toString("utf8", 0, bytesRead))) return "excluded";
    await mkdir(dirname(to), { recursive: true });
    const output = await open(to, "wx", seen.mode & 0o777);
    try {
      if (seen.size === head.length) await output.writeFile(head, { signal: signal ?? undefined });
      else await output.writeFile(input.createReadStream({ start: 0, end: seen.size - 1, autoClose: false }), { signal: signal ?? undefined });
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

/** @param {string[]} args @param {string} source @param {AbortSignal | null} signal @param {string[]} [dependencies] */
async function listing(args, source, signal, dependencies) {
  const paths = dependencies?.map((d) => ":(exclude,literal)" + relative(source, d).split(sep).join("/")) || [];
  const result = await gitBytes([...args, "--", ".", ...paths], { cwd: source, signal, maxBuffer: 32 * 1024 ** 2 });
  signal?.throwIfAborted();
  if (result.cut) {
    if (dependencies) return { count: null, names: [] };
    throw new Error("The file list exceeded 32 MiB or took over a minute. Exclude generated files in .gitignore or open a smaller folder");
  }
  if (result.code) throw new Error(result.err.trim() || "Cannot list project files");
  let count = 0;
  for (let i = result.out.indexOf(0); i >= 0; i = result.out.indexOf(0, i + 1)) {
    if (++count > 100_000 && !dependencies) throw new Error(tooLarge);
    if (count % 16384 === 0) {
      await breathe();
      signal?.throwIfAborted();
    }
  }
  return { count, names: dependencies ? [] : result.out.toString("utf8").split("\0").filter(Boolean) };
}

/** @param {number} count @param {string} what */
const counted = (count, what) => count ? count + " " + what + (count === 1 ? "" : "s") : "";

/**
 * Use Git's ignore rules even outside a repository. The temporary index never touches the original folder.
 * @param {string} folder
 * @param {import("./snapshot.js").RepoPlace} found
 * @param {(path: string) => boolean} allowed
 * @param {AbortSignal | null} signal
 * @param {{ id: string }} [worker]
 */
export async function verificationCopy(folder, found, allowed, signal, worker) {
  if (found.head || (!found.repo && !found.error.startsWith("not a git repository"))) return null;
  signal?.throwIfAborted();
  // Check the same drive spelling as the folder fence. Compare native paths to catch links in the walk.
  const where = await fencePath(folder);
  const repo = found.repo ? await fencePath(found.repo) : "";
  const user = await realpath(homedir());
  const cwd = await realpath(where);
  const base = repo && allowed(repo) ? await realpath(repo) : "";
  const place = base && base !== dirname(base) && relative(user, base) ? repo : where;
  const source = place === where ? cwd : base;
  const sub = relative(source, cwd);
  if (outside(sub) || !allowed(where) || !allowed(place))
    throw new Error("Choose a project folder within the chat's allowed folders");
  if (source === dirname(source) || !relative(user, source) || credentialFolderOf(cwd) || cwd.split(sep).some(p => p.toLowerCase() === ".git"))
    throw new Error("Choose a project folder outside Git metadata and credentials. Filament cannot copy a drive or home folder");
  signal?.throwIfAborted();
  const temp = await fencePath(tmpdir());
  const fromSource = relative(source, await realpath(temp));
  if (!outside(fromSource))
    throw new Error("Choose a project outside the parent of the system temporary folder");
  const prior = worker && homes.get(worker);
  signal?.throwIfAborted();
  const reuse = prior && await reclaim(prior);
  const home = prior || await mkdtemp(join(temp, prefix + process.pid + "-"));
  if (prior && !reuse) await mkdir(prior, { mode: 0o700 });
  if (worker) homes.set(worker, home);
  const project = join(home, "project");
  const root = join(project, sub);
  /** @type {Promise<void> | undefined} */
  let closing;
  const close = () => {
    if (closing) return closing;
    active.delete(root);
    closing = discard(home);
    return closing;
  };
  try {
    if (reuse) await emptyCopy(home, root);
    else await writeFile(join(home, marker), "", { flag: "wx" });
    signal?.throwIfAborted();
    await mkdir(root, { recursive: true });
    // Bound Git discovery inside the copy even when the machine's temporary folder is inside another repository.
    const init = await git(["init", "-q", "--template=", project], { cwd: home, signal });
    signal?.throwIfAborted();
    if (init.code) throw new Error(init.error || init.err || "Cannot prepare Git's file list");
    const args = found.repo ? [] : ["--git-dir=" + join(project, ".git"), "--work-tree=" + source];
    const list = [...args, "ls-files", "-z", "--others", "--exclude-standard", ...DEPENDENCY_DIRS.map((n) => "--exclude=" + n + "/")];
    const { names } = await listing([...list, "--cached"], source, signal);
    const dirs = [...new Set([source, cwd])].flatMap((root) => DEPENDENCY_DIRS.map((name) => join(root, name)));
    const { count: ignored } = await listing([...list, "--ignored", "--directory", "--no-empty-directory"], source, signal, dirs);
    const paths = new Set();
    let secrets = 0, keys = 0, links = 0, skipped = 0, bytes = 0, copied = 0;
    for (const [i, name] of names.entries()) {
      if (i % 512 === 0) {
        await breathe();
        signal?.throwIfAborted();
      }
      if (isAbsolute(name) || name.split(/[\\/]/).some((p) => !p || p === ".." || p === "." || p.toLowerCase() === ".git" || DEPENDENCY_DIRS.includes(p))) continue;
      if (secretFileOf(join(source, name))) secrets++;
      else paths.add(name);
    }
    // Only source races may be skipped. A write failure must never leave a partial file in a launched copy.
    const files = await fewAtOnce([...paths], async (name) => {
      signal?.throwIfAborted();
      if (bytes > maxBytes) return null;
      const file = resolve(source, name);
      const st = await lstat(file).catch((/** @type {any} */ e) => {
        if (!unavailable.has(e.code)) throw e;
        skipped++;
        return null;
      });
      if (st?.isSymbolicLink()) links++;
      if (!st?.isFile()) return null;
      bytes += st.size;
      if (bytes > maxBytes) throw new Error(tooLarge);
      return { name, file, st };
    });
    // Let every pending write finish before removing a failed copy.
    /** @type {unknown} */
    let failure;
    await fewAtOnce(files, async (entry) => {
      if (failure || !entry) return;
      try {
        const result = await copyRegular(entry.file, join(project, entry.name), entry.st, signal);
        if (result === "copied") copied++;
        if (result === "unavailable") skipped++;
        if (result === "link") links++;
        if (result === "excluded") keys++;
      } catch (/** @type {any} */ e) {
        if (e.path === entry.file && unavailable.has(e.code) && ["open", "realpath", "lstat"].includes(e.syscall)) skipped++;
        else failure ??= e;
      }
    });
    if (failure) throw failure;
    signal?.throwIfAborted();
    if (!copied) throw new Error("This folder has no project files available to verify");
    const shared = await linkDependencies(source, cwd, project, true);
    signal?.throwIfAborted();
    const existing = await Promise.all(dirs.map((d) => lstat(d).catch(() => null)));
    const lost = existing.filter(Boolean).length - shared.length;
    const missing = [counted(skipped, "unavailable file"), ignored == null ? "ignored paths (count unavailable)" : counted(ignored, "ignored path"), counted(secrets, "secret file name"),
      counted(keys, "private key"), counted(links, "link"), counted(lost, "dependency folder")].filter(Boolean);
    const warning = [
      missing.length && "Filament skipped " + missing.join(", ") + ".",
      shared.length && "This copy shares " + [...new Set(shared.map((d) => basename(d)))].join(", ") + " with the original. Writes there persist.",
    ].filter(Boolean).join(" ");
    if (worker) active.set(root, { id: worker.id, source: place });
    return { root, close, warning, verification: true };
  } catch (e) {
    await close();
    throw e;
  }
}

// @ts-check
// A repository's worktree records, read and written in one line per repository (x94). git keeps a record of each
// worktree under its git folder's `worktrees` (its gitdir, commondir, HEAD, a `locked` mark while it is made), and reads
// every record in `git worktree list`, as every `add`, `remove` and `move` starts, and as a branch is deleted. It writes
// a new record a file at a time, its `locked` mark deleted last, and deletes one a file at a time; a read that meets one
// half made, or on Windows one another process is deleting, gives up ("failed to read .git/worktrees/<name>/commondir",
// or its `locked`): archiving a thread and its thread at once kept one of their folders, a thread brought back with its
// own thread left one folder not made again, and a list read meanwhile said the repository could not be read. A call
// that writes or deletes a record (git's add, remove and move, and Filament's own drop of a record whose folder is gone)
// runs alone in its repository's line; the calls that only read the records (a list, a branch's delete) run beside one
// another. Each that runs alone is short: an add makes the record with nothing checked out, its files written after it
// outside the line (`addThenCheckout`), a remove here takes a record whose folder was moved aside first, a move renames
// a folder. The line is this Filament's: another program's git is no part of it.
import { cleanupWarning, removeTree } from "../../files/remove-tree.js";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { normalizeCwd } from "../../core/project-id.js";

/** Git may name a parent by its physical path. The checkout itself may have moved aside.
 * @param {string} record @param {string} dest */
export function namesCopy(record, dest) {
  try {
    const file = join(record, "gitdir");
    if (!lstatSync(dirname(record)).isDirectory() || !lstatSync(record).isDirectory() || !lstatSync(file).isFile()) return false;
    const dot = resolve(record, readFileSync(file, "utf8").trim());
    const there = dirname(dot);
    const expected = join(realpathSync.native(dirname(dest)), basename(dest), ".git");
    const named = join(realpathSync.native(dirname(there)), basename(there), basename(dot));
    return !relative(expected, named);
  } catch {
    return false;
  }
}

/** @param {string} dir */
export function folderId(dir) {
  const st = lstatSync(resolve(dir), { bigint: true });
  if (!st.isDirectory()) throw new Error("The worktree folder changed: " + dir);
  return st.dev + ":" + st.ino;
}

/** A crash after rename leaves a checkout that may hold edits. Report only a matching Git record.
 * @param {string} path @param {string} [id] */
export async function interruptedRemoval(path, id) {
  const prefix = "." + basename(path) + ".filament-removing-";
  const parent = dirname(path);
  let names;
  try {
    names = await readdir(parent);
  } catch (/** @type {any} */ error) {
    return error.code === "ENOENT" ? null : "Cannot check for an interrupted removal in " + parent;
  }
  for (const name of names) {
    if (!name.startsWith(prefix) || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(name.slice(prefix.length))) continue;
    const aside = join(parent, name);
    const found = checkoutId(aside);
    if (found && (!id || found.id === id) && namesCopy(found.record, path))
      return "Removal was interrupted. The worktree is still at " + aside;
  }
  return null;
}

/** Pin both ends before a snapshot or a wait for the repository's turn.
 * @param {string} path */
export function checkoutId(path) {
  try {
    const folder = folderId(path);
    const dot = join(path, ".git");
    if (!lstatSync(dot).isFile()) return null;
    const named = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dot, "utf8"))?.[1];
    if (!named) return null;
    const record = resolve(path, named);
    return { folder, record, id: folderId(record) };
  } catch {}
  return null;
}

/** @param {string} common @param {string} path @param {{ record: string, id: string }} expected */
export function recordProblem(common, path, { record, id }) {
  if (folderId(dirname(record)) !== folderId(join(common, "worktrees")) || folderId(record) !== id || !namesCopy(record, path))
    return "The worktree record changed: " + path;
  if (lstatSync(join(record, "locked"), { throwIfNoEntry: false })) return "The worktree is locked: " + path;
  if (lstatSync(join(record, "modules"), { throwIfNoEntry: false })) return "The worktree holds private submodule data: " + path;
  return null;
}

/**
 * The git folder a repository's folders share, read from the disk as git finds it from a folder, as a key: a git
 * folder itself (bare, or one named, or a worktree's record) as it names its own; else the nearest `.git` at or above
 * the folder — `<folder>/.git` where it is a folder; where it is a worktree's file, the record its `gitdir:` names and
 * that record's `commondir` —, so a folder inside a repository's (a chat's subfolder) keys its repository. A record
 * whose `commondir` cannot be read is keyed by where git keeps every record, `<common>/worktrees/<name>`. A folder in
 * none, one whose `.git` file names no git folder, or one that cannot be read, is its own key. Each as the filesystem
 * resolves it, so a name reached through a junction or a link keys the folder it reaches; as named where it does not
 * resolve. Read off the server's thread: a folder on a share that does not answer holds no request.
 * @param {string} at  a folder of the repository's: its main folder, a worktree's, one inside either, or a git folder
 * @returns {Promise<string>}
 */
export async function commonOf(at) {
  const dir = resolve((await commonPath(at)) || at);
  return normalizeCwd(await realpath(dir).then(
    (real) => real.replace(/^\\\\\?\\(?=[A-Za-z]:)/, ""),
    () => dir,
  ));
}

/** The path before case folding. Only a real repository can own a record. @param {string} at */
async function commonPath(at) {
  try {
    const from = resolve(at);
    /** @type {string | null} */
    let gitDir = null;
    for (let dir = from; ; dir = dirname(dir)) {
      const dot = join(dir, ".git");
      const st = await stat(dot).catch(() => null);
      if (st?.isDirectory()) gitDir = dot;
      else if (st?.isFile()) {
        const named = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(dot, "utf8"))?.[1];
        if (!named) return null;
        gitDir = resolve(dir, named);
      } else if (dir === from && (await stat(join(dir, "HEAD")).then((s) => s.isFile(), () => false))) gitDir = dir;
      if (gitDir || dirname(dir) === dir) break;
    }
    if (!gitDir) return null;
    const dir = gitDir;
    return await readFile(join(dir, "commondir"), "utf8").then(
      (s) => resolve(dir, s.trim()),
      (/** @type {any} */ e) => (e?.code !== "ENOENT" && basename(dirname(dir)) === "worktrees" ? dirname(dirname(dir)) : dir),
    );
  } catch {
    return null;
  }
}

/**
 * Each repository's line, by its git folder (`commonOf`): the reads under way (`shared`), the newest call that runs
 * alone, as settled (`alone`), and how many of its calls have not ended (`n`), which lets it go at none.
 * @type {Map<string, { shared: Set<Promise<void>>, alone: Promise<void>, n: number }>}
 */
const lines = new Map();

/**
 * `p` settled, or `signal` stopped the wait; it listens for the stop only while it waits: a signal may outlive many
 * waits. @param {Promise<unknown>} p @param {AbortSignal | null} signal
 */
const untilStopped = (p, signal) => {
  if (!signal) return p;
  if (signal.aborted) return Promise.resolve();
  /** @type {() => void} */
  let stopped = () => {};
  const stop = new Promise((r) => (stopped = () => r(undefined)));
  signal.addEventListener("abort", stopped, { once: true });
  return Promise.race([p, stop]).finally(() => signal.removeEventListener("abort", stopped));
};

/**
 * `fn`, a call that reads or writes a repository's worktree records, in its turn in that repository's line, which it
 * joins once its repository's git folder is read (`commonOf`). `alone` (one that writes or deletes a record): after
 * every call that joined before it has ended, and before any that joins after it starts. Else (a read): once the newest
 * call that runs alone that joined before it has ended, beside the other reads. Its answer is `fn`'s, its throw too.
 * Null, `fn` not run, where `signal` stopped the wait: it leaves its place, and a call that joined after it still waits
 * for those under way before it. `fn` never joins its own repository's line: it would wait for itself.
 * @template T @param {string} at  a folder of the repository's @param {{ alone: boolean }} how
 * @param {AbortSignal | null} signal @param {() => Promise<T>} fn
 * @returns {Promise<T | null>}
 */
export async function worktreeRecordsUnless(at, { alone }, signal, fn) {
  if (signal?.aborted) return null;
  const key = await commonOf(at);
  let line = lines.get(key);
  if (!line) lines.set(key, (line = { shared: new Set(), alone: Promise.resolve(), n: 0 }));
  const l = line;
  l.n++;
  const before = alone ? Promise.allSettled([l.alone, ...l.shared]) : l.alone;
  /** @type {() => void} */
  let done = () => {};
  /** @type {Promise<void>} */
  const mine = new Promise((r) => (done = () => r()));
  // Its place settles once the calls before it and its own have ended: a stopped one ends its own part at once.
  const settled = before.then(() => mine);
  if (alone) l.alone = settled;
  else {
    l.shared.add(settled);
    void settled.then(() => l.shared.delete(settled));
  }
  void settled.then(() => {
    if (--l.n === 0 && lines.get(key) === l) lines.delete(key);
  });
  try {
    await untilStopped(before, signal);
    if (signal?.aborted) return null;
    return await fn();
  } finally {
    done();
  }
}

/**
 * `fn` in its turn in its repository's line (`worktreeRecordsUnless`), with no stop to leave the wait.
 * @template T @param {string} at  a folder of the repository's @param {{ alone: boolean }} how @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function worktreeRecords(at, how, fn) {
  return /** @type {T} */ (await worktreeRecordsUnless(at, how, null, fn));
}

/**
 * A worktree made as git's `worktree add` makes one, in two steps, so that a checkout's while holds no call of the line:
 * `add` (git's add with `--no-checkout`, which reads the records and writes its own, and whatever must go with that
 * record in one step, a stale record of `dest` dropped first) alone in its turn, then `fill` (the checkout in its
 * folder, `reset --hard` as git's add runs it) outside the line. A fill that fails takes back what the add made, as
 * git's failed add does: the folder, then its record, alone (`forgetWorktree`). The step that failed and its answer,
 * else the fill's.
 * @template {{ code: number }} R
 * @param {string} at  a folder of the repository's @param {string} dest  the new worktree's folder
 * @param {() => Promise<R>} add @param {() => Promise<R>} fill
 * @returns {Promise<{ step: "add" | "checkout", r: R }>}
 */
export async function addThenCheckout(at, dest, add, fill) {
  const a = await worktreeRecords(at, { alone: true }, add);
  if (a.code !== 0) return { step: "add", r: a };
  const f = await fill();
  if (f.code !== 0) await forgetWorktree(at, dest);
  return { step: "checkout", r: f };
}

/** The words of the checkout's own reset, after the config a call gives first: `reset --hard` as git's add runs it. */
export const CHECKOUT_RESET = Object.freeze(["reset", "--hard", "--no-recurse-submodules", "--quiet"]);

/**
 * A worktree a checkout left half made goes: its folder, then git's record of it, which its `.git` file names, alone
 * in the line. A record is dropped only where git keeps its records (`<common>/worktrees/<name>`), and only once the
 * folder is gone.
 * @param {string} at  a folder of the repository's @param {string} dest
 */
export async function forgetWorktree(at, dest) {
  try {
    const common = await commonPath(at);
    const expected = checkoutId(dest);
    if (!common || !expected) return;
    const { record } = expected;
    if (recordProblem(common, dest, expected)) return;
    await removeTree(dest);
    await worktreeRecords(at, { alone: true }, async () => {
      if (lstatSync(dest, { throwIfNoEntry: false }) || recordProblem(common, dest, expected)) return;
      await removeTree(record);
    });
  } catch (e) {
    cleanupWarning(e);
  }
}

/** How many repositories' lines hold a call now: none once every call has ended. */
export const linesHeld = () => lines.size;

/** How many calls the line of the repository `at` is in holds now, running or waiting. @param {string} at */
export const callsIn = async (at) => lines.get(await commonOf(at))?.n ?? 0;

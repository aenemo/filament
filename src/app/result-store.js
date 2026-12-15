// @ts-check
// The answers Filament keeps whole for each conversation (s6 g-results). An agent's program, or the native loop, may
// take only a head of a tool's answer. The whole is kept here under its pointer, `r:<hash8>` (core/result-fit.js), which
// `filament_recall` reads back a part at a time. A binary part a program would drop or garble is kept here too, as a
// file its model may read. Each conversation's answers sit on disk in a folder of their own, named by its key's hash,
// whatever the person's memory switch says, so a pointer in a chat's history reads back after a restart; recall reads
// them by that conversation's key alone (a fork's by its own and its parents', sessions/recall.js). Past a
// conversation's share the oldest go first. At start, and every few hours, folders
// untouched past their idle time go, then the oldest past the whole share.
import { removeTree } from "../files/remove-tree.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, utimesSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { shortHash } from "../core/hash.js";
import { pointerOf } from "../core/result-fit.js";

/** One conversation's share of the store. */
export const RESULTS_PER_KEY_BYTES = 64 * 1024 * 1024;
/** The whole store's share. */
export const RESULTS_TOTAL_BYTES = 1024 * 1024 * 1024;
/** How long a conversation's answers stay with nothing read or kept. */
export const RESULTS_IDLE_MS = 30 * 86_400_000;
/** How often the store is swept while Filament runs. */
const SWEEP_EVERY_MS = 6 * 3_600_000;
/** How long the last recalled answer stays warm in RAM for consecutive paginated reads before release. */
const LAST_READ_TTL_MS = 60_000;
/** A kept part's name (`putFile`): its bytes' hash and its extension. A whole answer's, `<pointer>.txt`, is none. */
const FILED = /^[0-9a-f]{12}\.[a-z0-9]{1,8}$/i;

/** @typedef {import("../core/ports.js").ResultStore} ResultStore */

/**
 * The store at `dir`. `perKey`, `total`, `idleMs`: its shares and how long an untouched conversation's answers stay.
 * @param {{ dir: string, perKey?: number, total?: number, idleMs?: number, now?: () => number, log?: (level: string, msg: string) => void, sweepEveryMs?: number | null, lastReadTtlMs?: number }} o
 * @returns {ResultStore}
 */
export function createResultStore({ dir, perKey = RESULTS_PER_KEY_BYTES, total = RESULTS_TOTAL_BYTES, idleMs = RESULTS_IDLE_MS, now = Date.now, log = () => {}, sweepEveryMs = SWEEP_EVERY_MS, lastReadTtlMs = LAST_READ_TTL_MS }) {
  /** A conversation's folder, by its key's hash: a key may hold any character. @param {string} key */
  const folderOf = (key) => join(dir, shortHash(`results\0${key}`, 24));
  /** Each folder's writes one after another, so what its share counts is what it holds. @type {Map<string, Promise<unknown>>} */
  const queues = new Map();
  /** @template T @param {string} folder @param {() => Promise<T>} fn @returns {Promise<T>} */
  const serial = (folder, fn) => {
    const run = (queues.get(folder) || Promise.resolve()).then(fn, fn);
    const settled = run.catch(() => {});
    queues.set(folder, settled);
    void settled.then(() => queues.get(folder) === settled && queues.delete(folder));
    return run;
  };
  /** A folder's files, oldest first, with their sizes. @param {string} folder */
  const filesOf = async (folder) => {
    const names = await readdir(folder).catch(() => /** @type {string[]} */ ([]));
    const files = await Promise.all(names.map(async (n) => ({ path: join(folder, n), st: await stat(join(folder, n)).catch(() => null) })));
    return files.flatMap((f) => (f.st?.isFile() ? [{ path: f.path, bytes: f.st.size, at: f.st.mtimeMs }] : [])).sort((a, b) => a.at - b.at);
  };
  /** Each folder's newest file time, ms, as this store last set it or found it on disk. @type {Map<string, number>} */
  const newest = new Map();
  /** Tracked total bytes per conversation folder so writes well below `perKey` skip full `readdir` + `stat` scans. @type {Map<string, number>} */
  const folderBytes = new Map();
  /**
   * Async version of `markNewest` used on async `put`/`putFile`/`getAsync` paths so updating mtime never blocks the
   * event loop with sync `readdirSync`/`statSync`/`utimesSync`.
   * @param {string} folder @param {string} path
   */
  const markNewestAsync = async (folder, path) => {
    let last = newest.get(folder);
    if (last === undefined) {
      last = 0;
      const names = await readdir(folder).catch(() => null);
      if (!names) return false;
      const stats = await Promise.all(names.map((n) => stat(join(folder, n)).catch(() => null)));
      for (const st of stats) if (st) last = Math.max(last, st.mtimeMs);
    }
    for (const step of [1, 1000, 2000]) {
      const t = new Date(Math.max(now(), last + step));
      try {
        await utimes(path, t, t);
        const at = (await stat(path)).mtimeMs;
        if (at > last) {
          newest.set(folder, at);
          return true;
        }
      } catch {
        return false;
      }
    }
    return false;
  };
  /**
   * Marks `path` the newest of its folder: its time strictly past every other file's there, so the share takes them
   * in the order they were kept or read. Their clock alone would not: Windows gives files written within one tick
   * (some 15 ms) one time, some file systems keep whole seconds (or two), and a clock may step back. False where its time
   * could not be set: its place stays as it was.
   * @param {string} folder @param {string} path
   */
  const markNewest = (folder, path) => {
    let last = newest.get(folder);
    if (last === undefined) {
      last = 0;
      let names = /** @type {string[]} */ ([]);
      try {
        names = readdirSync(folder);
      } catch {
        return false;
      }
      for (const n of names)
        try {
          last = Math.max(last, statSync(join(folder, n)).mtimeMs);
        } catch {
          /* gone as it was looked at */
        }
    }
    // A step a file system's grain rounds away is taken again a second on, then two.
    for (const step of [1, 1000, 2000]) {
      const t = new Date(Math.max(now(), last + step));
      try {
        utimesSync(path, t, t);
        const at = statSync(path).mtimeMs;
        if (at > last) {
          newest.set(folder, at);
          return true;
        }
      } catch {
        return false;
      }
    }
    return false;
  };
  /**
   * The answer read last, so a model reading one a part at a time reads its file once: what a name holds never changes
   * (`keep`). Expires after `lastReadTtlMs` of inactivity so a 64 MiB result is not retained indefinitely in RAM.
   * @type {{ path: string, text: string } | null}
   */
  let lastRead = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let lastReadTimer = null;
  const clearLastRead = () => {
    lastRead = null;
    if (lastReadTimer) {
      clearTimeout(lastReadTimer);
      lastReadTimer = null;
    }
  };
  /** @param {string} path @param {string} text */
  const setLastRead = (path, text) => {
    lastRead = { path, text };
    if (lastReadTimer) clearTimeout(lastReadTimer);
    if (lastReadTtlMs > 0 && Number.isFinite(lastReadTtlMs)) {
      lastReadTimer = setTimeout(() => {
        lastRead = null;
        lastReadTimer = null;
      }, lastReadTtlMs);
      lastReadTimer.unref?.();
    }
  };
  /** Past its share, a folder's oldest go, never `kept`, the one just written. @param {string} folder @param {string} kept */
  const trim = async (folder, kept) => {
    const files = await filesOf(folder);
    let bytes = files.reduce((n, f) => n + f.bytes, 0);
    for (const f of files) {
      if (bytes <= perKey) break;
      if (f.path === kept) continue;
      await rm(f.path, { force: true });
      if (lastRead?.path === f.path) clearLastRead();
      bytes -= f.bytes;
    }
    folderBytes.set(folder, bytes);
  };
  let temps = 0;
  /**
   * Write a file of a conversation's, its folder's share kept: whole or not at all — written beside it, then put in its
   * place —, so a read, a restart or a crash never meets it cut. One there already with the same bytes is only marked
   * used; one with other bytes under the same name (two answers whose pointers meet) is refused, never written over:
   * its pointer reads the answer it was given for. One past the whole share is refused too: keeping it would take
   * every other answer of the conversation, the pointers its model still holds among them.
   * @param {string} key @param {string} name @param {string | Uint8Array} data
   */
  const keep = (key, name, data) => {
    const folder = folderOf(key);
    const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (bytes.length > perKey) return Promise.reject(new Error(`it is ${bytes.length} bytes, past a conversation's share of ${perKey}`));
    return serial(folder, async () => {
      await mkdir(folder, { recursive: true });
      const path = join(folder, name);
      const there = await readFile(path).catch(() => null);
      if (there) {
        if (!there.equals(bytes)) throw new Error(`another answer is kept under ${name}`);
        await markNewestAsync(folder, path);
        return path;
      }
      const temp = join(folder, `.${name}.${process.pid}.${++temps}.part`);
      try {
        await writeFile(temp, bytes, { mode: 0o600, flush: true });
        await rename(temp, path);
      } catch (e) {
        await rm(temp, { force: true });
        throw e;
      }
      await markNewestAsync(folder, path);
      const tracked = folderBytes.get(folder);
      if (tracked !== undefined && tracked + bytes.length <= perKey) {
        folderBytes.set(folder, tracked + bytes.length);
      } else {
        await trim(folder, path);
      }
      return path;
    });
  };
  const sweep = async () => {
    const folders = await readdir(dir).catch(() => /** @type {string[]} */ ([]));
    /** @type {{ folder: string, path: string, bytes: number, at: number }[]} */
    const all = [];
    for (const f of folders) {
      const folder = join(dir, f);
      // In the folder's own line, after any write queued for it: one kept as the sweep looked is never taken with it.
      const files = await serial(folder, async () => {
        const files = await filesOf(folder);
        const last = files.length ? files[files.length - 1].at : 0;
        if (files.length && now() - last <= idleMs) {
          folderBytes.set(folder, files.reduce((n, x) => n + x.bytes, 0));
          return files;
        }
        await removeTree(folder).catch((e) => log("warn", `[results] ${folder} could not be swept: ${e?.message || e}`));
        folderBytes.delete(folder);
        newest.delete(folder);
        if (lastRead && dirname(lastRead.path) === folder) clearLastRead();
        return [];
      });
      for (const x of files) all.push({ folder, ...x });
    }
    let bytes = all.reduce((n, f) => n + f.bytes, 0);
    for (const f of all.sort((a, b) => a.at - b.at)) {
      if (bytes <= total) break;
      await rm(f.path, { force: true });
      if (lastRead?.path === f.path) clearLastRead();
      const prev = folderBytes.get(f.folder);
      if (prev !== undefined) folderBytes.set(f.folder, Math.max(0, prev - f.bytes));
      bytes -= f.bytes;
    }
  };
  const timer = sweepEveryMs ? setInterval(() => void sweep().catch(() => {}), sweepEveryMs) : null;
  timer?.unref?.();
  return {
    /** Keep a whole answer for a conversation: its pointer, the hash of its text. */
    async put(key, text) {
      const ref = pointerOf(text);
      await keep(key, `${ref}.txt`, text);
      return ref;
    },
    /**
     * A conversation's answer by its pointer (eight hex digits, with or without `r:`), or null where it keeps none by
     * it. Read where it is asked, as the chat's record is (sessions/recall.js), and marked used, so its share keeps it.
     */
    get(key, ref) {
      const want = String(ref || "").trim().replace(/^r:/i, "").toLowerCase();
      if (!/^[0-9a-f]{8}$/.test(want)) return null;
      const folder = folderOf(key);
      const path = join(folder, `${want}.txt`);
      if (lastRead?.path === path) {
        setLastRead(path, lastRead.text);
        markNewest(folder, path);
        return lastRead.text;
      }
      if (!existsSync(path)) return null;
      try {
        const text = readFileSync(path, "utf8");
        setLastRead(path, text);
        // Where its time can't be set it keeps its place: only its place in the share moves.
        markNewest(folder, path);
        return text;
      } catch {
        return null;
      }
    },
    /**
     * Asynchronous read of a conversation's answer by its pointer, avoiding sync disk reads and mtime updates on the
     * event loop for up to 64 MiB stored results.
     */
    async getAsync(key, ref) {
      const want = String(ref || "").trim().replace(/^r:/i, "").toLowerCase();
      if (!/^[0-9a-f]{8}$/.test(want)) return null;
      const folder = folderOf(key);
      const path = join(folder, `${want}.txt`);
      if (lastRead?.path === path) {
        setLastRead(path, lastRead.text);
        await markNewestAsync(folder, path);
        return lastRead.text;
      }
      try {
        const text = await readFile(path, "utf8");
        setLastRead(path, text);
        await markNewestAsync(folder, path);
        return text;
      } catch {
        return null;
      }
    },
    /** Keep a binary part as a file its model may read: its path, named by its bytes' hash. */
    putFile(key, bytes, ext) {
      const safe = String(ext || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 8) || "bin";
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const hash = createHash("sha256").update(buf).digest("hex").slice(0, 12);
      return keep(key, `${hash}.${safe}`, buf);
    },
    /** Resident cache metrics for `services/memory-log.js` census. */
    memory() {
      let bytes = 0;
      for (const n of folderBytes.values()) bytes += n;
      return { folders: folderBytes.size, bytes, lastReadBytes: lastRead ? lastRead.text.length : 0 };
    },
    /** Whether `path` is a part `putFile` kept for `key`: in that conversation's own folder, under a kept part's name. */
    filed(key, path) {
      const at = resolve(String(path || ""));
      const same = (/** @type {string} */ a, /** @type {string} */ b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
      return FILED.test(basename(at)) && same(dirname(at), resolve(folderOf(key))) && existsSync(at);
    },
    sweep,
    close() {
      if (timer) clearInterval(timer);
      clearLastRead();
    },
  };
}

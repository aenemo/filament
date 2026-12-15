// @ts-check
// A worker can stop before its first scan or between retries. Its pool owns cleanup after the first unlink.
import { opendir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const FILE = /^filament-spawn-(\d+)-\d+-\d+(?:-[a-f0-9]{16})?\.(?:stdout|stderr)$/;
const RETRY_MS = [250, 1000, 4000];
const MAX_WAITING = 256;
const PASS_FILES = 8;
const PASS_MS = 2;

/** @param {number} pid */
function gone(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === "ESRCH";
  }
}

export function outputCleanup() {
  /** @type {Map<string, {at: number, attempt: number}>} */
  const waiting = new Map();
  /** @type {NodeJS.Timeout | undefined} */
  let timer;

  /** @param {string} path @param {number} [attempt] */
  function retry(path, attempt = 0) {
    if (attempt >= RETRY_MS.length || waiting.size >= MAX_WAITING || waiting.has(path)) return;
    waiting.set(path, { at: performance.now() + RETRY_MS[attempt], attempt: attempt + 1 });
    timer ??= setInterval(pass, 250).unref();
  }

  /** @param {string} path @param {number} [attempt] */
  async function remove(path, attempt = 0) {
    try {
      await unlink(path);
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== "ENOENT") retry(path, attempt);
    }
  }

  function pass() {
    const until = performance.now() + PASS_MS;
    let left = Math.min(PASS_FILES, waiting.size);
    for (const [path, next] of waiting) {
      if (!left-- || performance.now() >= until) break;
      waiting.delete(path);
      if (next.at > performance.now()) waiting.set(path, next);
      else void remove(path, next.attempt);
    }
    if (!waiting.size) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  /** @param {string} dir */
  async function sweep(dir) {
    /** @type {Map<number, boolean>} */
    const dead = new Map();
    try {
      let until = performance.now() + PASS_MS;
      let left = PASS_FILES;
      for await (const entry of await opendir(dir)) {
        if (!left || performance.now() >= until) {
          // Let a short command exit between batches even when the directory still has entries.
          await delay(5, undefined, { ref: false });
          until = performance.now() + PASS_MS;
          left = PASS_FILES;
        }
        const owner = Number(FILE.exec(entry.name)?.[1]);
        if (!owner || owner === process.pid || !entry.isFile()) continue;
        if (!dead.has(owner)) dead.set(owner, gone(owner));
        if (dead.get(owner)) {
          await remove(join(dir, entry.name));
          left--;
        }
      }
    } catch {}
  }

  return { retry, remove, sweep };
}

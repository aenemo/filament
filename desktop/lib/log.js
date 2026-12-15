// @ts-check
// The desktop app's server writes to `<dataDir>\desktop\server.log` what it would print to a terminal, with the app's
// own lines among them (HarnessV3-Native NA2): kept to a few megabytes, the older half moved to `server.log.1`. Plain
// Node (NA-D13).
import { removeFileSync } from "../../src/files/remove-tree.js";
import { appendFileSync, closeSync, mkdirSync, openSync, readSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";

/** Past this the log starts again, the old one kept beside it once. */
export const LOG_MAX_BYTES = 5 * 1024 * 1024;

/**
 * A writer for one log file. A write that fails is lost, never thrown: a log must not stop the app. The file's size is
 * read once and counted on as it is written. With `batch` (the app's own process, whose thread draws its windows too),
 * what is written in one turn of the event loop is appended together as it ends, one append for all of it; `flushSync`
 * appends what waits at once (before the app quits, before the log's tail is read for a dialog). Every append is made
 * whole before the next, so the file holds each line in the order it was written, and nothing is ever on its way.
 * @param {string} file @param {{ max?: number, now?: () => Date, batch?: boolean }} [o]
 * @returns {{ write: (text: string) => void, line: (text: string) => void, flushSync: () => void }}
 */
export function createLog(file, { max = LOG_MAX_BYTES, now = () => new Date(), batch = false } = {}) {
  let made = false;
  /** The file's size as written so far: null until it is read, and after a write that failed. @type {number | null} */
  let size = null;
  /** What waits for this turn of the event loop to end (`batch`). @type {string[]} */
  let held = [];
  /** @type {ReturnType<typeof setImmediate> | null} */
  let soon = null;

  /** @param {string} text */
  const append = (text) => {
    try {
      if (!made) {
        mkdirSync(dirname(file), { recursive: true });
        made = true;
      }
      if (size === null) {
        try {
          size = statSync(file).size;
        } catch {
          size = 0;
        }
      }
      const bytes = Buffer.byteLength(text);
      if (size + bytes > max && size > 0) {
        removeFileSync(`${file}.1`);
        renameSync(file, `${file}.1`);
        size = 0;
      }
      appendFileSync(file, text);
      size += bytes;
    } catch {
      size = null;
    }
  };

  const flushSync = () => {
    if (soon) {
      clearImmediate(soon);
      soon = null;
    }
    if (!held.length) return;
    const text = held.join("");
    held = [];
    append(text);
  };

  /** @param {string} text */
  const write = (text) => {
    if (!batch) return append(text);
    held.push(text);
    soon ??= setImmediate(flushSync);
  };

  return {
    write,
    line: (text) => write(`[desktop] ${now().toISOString()} ${text}\n`),
    flushSync,
  };
}

/**
 * What Filament itself said last, for a dialog: the log's last `n` lines that are not the app's own, each cut at 200
 * characters, read from its last 16 kB. A log that does not read is none.
 * @param {string} file @param {number} [n]
 * @returns {string[]}
 */
export function serverTail(file, n = 6) {
  let text = "";
  try {
    const size = statSync(file).size;
    const fd = openSync(file, "r");
    try {
      const want = Math.min(size, 16 * 1024);
      const buf = Buffer.alloc(want);
      readSync(fd, buf, 0, want, size - want);
      text = buf.toString("utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    return [];
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("[desktop] "));
  return lines.slice(-n).map((l) => (l.length > 200 ? `${l.slice(0, 199)}…` : l));
}

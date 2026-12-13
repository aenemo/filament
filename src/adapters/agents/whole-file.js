// @ts-check
// A file a bridge keeps whole, written off the server's thread: the map of chats to agent sessions each of the three
// bridges keeps (acp/sessions.js, codex/bridge.js, cursor-sdk.js), written again as a turn ends and as an agent says
// something new of its session. Written synchronously, the thread waited while the disk made the file beside it and
// moved it into place: on Windows under a busy disk 20-72 ms at the 95th percentile, past 100 ms at times, and every
// stream, hook and timer of every chat waited with it.
//
// A text goes into a file beside the file, flushed to the disk, then is moved into its place, so a write cut short or a
// crash leaves the file as it was or the new one, never torn (x92). The writes of one file, by its path, go one at a
// time in the order they were asked, so an earlier text never lands over a later one. Each text is the whole file: of
// the texts asked while a write is under way, the next write takes the newest alone, which holds what the others would
// have.
import { rename, writeFile } from "node:fs/promises";

/**
 * Each file's writes, by its path: `text`, the newest text no write has taken yet; `next`, the write that will take it,
 * not begun; `tail`, the newest write asked, begun or not; `failed`, what to say of a write that fails, as its newest
 * asker says it.
 * @type {Map<string, { text: string, next: Promise<void> | null, tail: Promise<void>, failed: (e: Error) => void }>}
 */
const files = new Map();

/**
 * Each bridge writes its map as shutdown starts, then may hear more as its agents exit. Finish those saves once
 * the server has drained the agents. No timer or late turn of the old instance may overwrite the next one's map.
 * @param {() => Promise<void>} write
 */
export function sessionSaves(write) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  let closed = false;
  let last = Promise.resolve();
  function flush() {
    if (closed) return last;
    clearTimeout(timer);
    timer = undefined;
    last = write();
    return last;
  }
  return {
    save() {
      if (closed) return;
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), 300);
      timer.unref?.();
    },
    flush,
    close() {
      if (timer) flush();
      closed = true;
      return last;
    },
  };
}

/**
 * `text` written as the whole of `file`, after the writes of it asked before. → once a write that holds it, or a newer
 * text, has put it in place, or failed (`failed` is told): it never rejects.
 * @param {string} file @param {string} text @param {(e: Error) => void} failed
 * @returns {Promise<void>}
 */
export function writeWhole(file, text, failed) {
  let f = files.get(file);
  if (!f) files.set(file, (f = { text, next: null, tail: Promise.resolve(), failed }));
  f.text = text;
  f.failed = failed;
  if (f.next) return f.next;
  const at = f;
  const next = at.tail.then(async () => {
    at.next = null;
    const tmp = `${file}.tmp`;
    try {
      await writeFile(tmp, at.text, { flush: true });
      await rename(tmp, file);
    } catch (/** @type {any} */ e) {
      // Its words' failure is theirs: the writes after this one go on all the same.
      try {
        at.failed(e);
      } catch {}
    }
    if (!at.next && files.get(file) === at) files.delete(file);
  });
  at.next = next;
  at.tail = next;
  return next;
}

/**
 * → once every write of `file` asked so far has ended: what a reader of the file waits on before reading it.
 * @param {string} file @returns {Promise<void>}
 */
export const settled = (file) => files.get(file)?.tail ?? Promise.resolve();

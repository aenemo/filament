// @ts-check
// A file Filament keeps survives a crash whole (x92): on the owner's PC one crash left devices.json as 1,687 bytes of
// zeros and daily-usage.json unreadable, and every pairing had to be made again. A store writes its file beside itself
// and renames it into place; the system may keep the rename and lose the bytes it had not written to the disk yet, so
// the file beside is written with Node's `flush` (fsync before it closes) first. A crash then leaves the old file or the
// new one. Node's own option is the one way every layer reaches (no module of ours is shared by services and adapters,
// and core touches no disk); this ratchet holds every store to it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs, { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDevices } from "../src/services/devices.js";
import { loadKey } from "../src/services/config/secrets.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** @param {string} dir @param {string[]} [out] @returns {string[]} */
const walk = (dir, out = []) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules" && e.name !== "vendor") walk(p, out);
    } else if (/\.(js|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
};
/** The files that write Filament's own: the server's layers and the desktop app (the page writes no file). */
const FILES = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "desktop")), ...walk(join(ROOT, "bin"))]
  .map((p) => relative(ROOT, p).split("\\").join("/"))
  .filter((f) => !f.startsWith("src/ui/"))
  .sort();

/**
 * A call's arguments, each as its text, from `at` (just past its "(") to its own ")": split at the commas outside any
 * bracket, string or template. Null where the call never closes.
 * @param {string} text @param {number} at @returns {string[] | null}
 */
function argsAt(text, at) {
  /** @type {string[]} */
  const args = [];
  /** @type {string[]} what closes each one open: ")", "]", "}", or a quote */
  const open = [];
  let start = at;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    const top = open.at(-1);
    if (top === "`" || top === '"' || top === "'") {
      if (c === "\\") i++;
      else if (c === top) open.pop();
      else if (top === "`" && c === "$" && text[i + 1] === "{") {
        open.push("}");
        i++;
      }
      continue;
    }
    if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      // A comment among the arguments: its words are no code (an apostrophe in one would open a string).
      const end = text[i + 1] === "/" ? text.indexOf("\n", i) : text.indexOf("*/", i + 2) + 1;
      if (end <= 0) return null;
      // One ahead of an argument is none of its text.
      if (!text.slice(start, i).trim()) start = end + 1;
      i = end;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") open.push(c);
    else if (c === "(") open.push(")");
    else if (c === "[") open.push("]");
    else if (c === "{") open.push("}");
    else if (c === ")" || c === "]" || c === "}") {
      if (!open.length) {
        if (text.slice(start, i).trim()) args.push(text.slice(start, i).trim());
        return args;
      }
      open.pop();
    } else if (c === "," && !open.length) {
      args.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  return null;
}

/**
 * Each call of `names` in `text` (not a method of something else's): its name and arguments, null where they could
 * not be read. @param {string} text @param {RegExp} names
 */
const callsOf = (text, names) =>
  [...text.matchAll(new RegExp(`(?<![.\\w])(?:${names.source})\\(`, "g"))].map((m) => ({ name: m[0].slice(0, -1), line: text.slice(0, m.index).split("\n").length, args: argsAt(text, /** @type {number} */ (m.index) + m[0].length) }));

// (fails before: yes — no store flushed its file before the rename: a crash could keep the rename and lose the bytes)
test("every file a store writes beside its own and renames into place is flushed to the disk first", () => {
  /** @type {string[]} */
  const unflushed = [];
  /** @type {string[]} */
  const unread = [];
  let pairs = 0;
  for (const f of FILES) {
    const text = readFileSync(join(ROOT, f), "utf8");
    // Renamed into place, or linked there where it must replace no file another named meanwhile (secret.key).
    const renames = callsOf(text, /renameSync|rename|linkSync/);
    const writes = callsOf(text, /writeFileSync|writeFile|createWriteStream/);
    for (const c of [...renames, ...writes]) if (!c.args) unread.push(`${f}:${c.line} ${c.name}`);
    const moved = new Set(renames.map((c) => c.args?.[0]).filter(Boolean));
    for (const w of writes) {
      if (!w.args) continue;
      // A stream's options follow its path; a write's follow its data.
      const options = w.args.slice(w.name === "createWriteStream" ? 1 : 2).join(",");
      // An append to a log its rotation renames is no file written to replace another.
      if (!moved.has(w.args[0]) || /\bflags?:\s*["']a\+?["']/.test(options)) continue;
      pairs++;
      // writeFileSync with an encoding named takes Node's fast way for text, which flushes nothing whatever it is
      // asked (nodejs/node#60552): text goes with the encoding left to its default.
      if (!/\bflush:\s*true\b/.test(options) || (w.name === "writeFileSync" && /\bencoding\b|^\s*["']/.test(options))) unflushed.push(`${f}:${w.line} ${w.args[0]}`);
    }
  }
  assert.deepEqual(unread, [], "every write and rename read whole");
  assert.deepEqual(unflushed, [], "written with { flush: true }, no encoding named, before the rename");
  // The ratchet reads what it holds: a parse that found none would pass with nothing checked.
  assert.ok(pairs >= 69, `${pairs} writes renamed into place found`);
});

// (fails before: yes — the review of x92: an apostrophe in a comment among the arguments, or a call that never closed,
// let a write pass unread)
test("the ratchet reads a call's arguments past strings, templates and comments, and says where it cannot", () => {
  const text = 'writeFileSync(`${f(a, b)}.tmp`, ")(", // the file\'s text\n { mode: 0o600, flush: true /* fsync, then close */ }) + 1';
  assert.deepEqual(argsAt(text, "writeFileSync(".length), ["`${f(a, b)}.tmp`", '")("', "{ mode: 0o600, flush: true /* fsync, then close */ }"]);
  assert.equal(argsAt("rename(tmp, file", "rename(".length), null, "never closed: unread, never passed");
  assert.deepEqual(callsOf("fs.renameSync(a, b); renameSync(c, d)", /renameSync|rename/).map((c) => c.args), [["c", "d"]], "another's method is none of these");
});

/**
 * What a store did to the disk, in order, while `act` ran: each flush, rename and link, by the file's name.
 * @param {() => void} act @returns {string[]}
 */
function diskSteps(act) {
  /** @type {string[]} */
  const steps = [];
  /** @type {Map<number, string>} */
  const named = new Map();
  const was = { openSync: fs.openSync, fsyncSync: fs.fsyncSync, renameSync: fs.renameSync, linkSync: fs.linkSync };
  fs.openSync = /** @type {any} */ ((/** @type {any} */ p, /** @type {any} */ flags, /** @type {any} */ mode) => {
    const fd = was.openSync(p, flags, mode);
    named.set(fd, String(p).split(/[\\/]/).at(-1) || "");
    return fd;
  });
  fs.fsyncSync = (fd) => {
    steps.push(`flush ${named.get(fd) ?? fd}`);
    return was.fsyncSync(fd);
  };
  fs.renameSync = (from, to) => {
    steps.push(`rename ${String(from).split(/[\\/]/).at(-1)} → ${String(to).split(/[\\/]/).at(-1)}`);
    return was.renameSync(from, to);
  };
  fs.linkSync = (from, to) => {
    steps.push(`link ${String(from).split(/[\\/]/).at(-1)} → ${String(to).split(/[\\/]/).at(-1)}`);
    return was.linkSync(from, to);
  };
  syncBuiltinESMExports();
  try {
    act();
  } finally {
    Object.assign(fs, was);
    syncBuiltinESMExports();
  }
  return steps;
}

// (fails before: yes — the pairing was renamed into place unflushed, as the crash of 11-15 found it; and secret.key was
// written in place, where a crash could leave a key that opens none of the secrets sealed with it)
test("a pairing's devices.json and a new secret.key reach the disk before they take their names", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-whole-"));
  try {
    const devices = createDevices({ dataDir: dir });
    const open = devices.startPairing({ scope: "full" });
    assert.deepEqual(diskSteps(() => assert.equal(devices.claim(open.code, { name: "Laptop" }).ok, true)), ["flush devices.json.tmp", "rename devices.json.tmp → devices.json"]);
    const steps = diskSteps(() => loadKey(dir));
    assert.equal(steps.length, 2, steps.join("; "));
    assert.match(steps[0], /^flush secret\.key\.\d+\.tmp$/);
    assert.match(steps[1], /^link secret\.key\.\d+\.tmp → secret\.key$/);
    assert.equal(loadKey(dir)?.length, 32, "the key kept is the one read back");
    assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith(".tmp")), [], "nothing left beside");
  } finally {
    removeTreeSync(dir);
  }
});

// (fails before: yes — two Filaments starting at once on a new folder each wrote a key and renamed it into place, so the
// key named first was replaced, and what that Filament sealed with it opened with no key on the disk)
test("a new secret.key never replaces one another start named meanwhile: the key it goes on with is the one kept", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-whole-"));
  const file = join(dir, "secret.key");
  const theirs = randomBytes(32);
  const was = fs.fsyncSync;
  // The other start names its key while this one's is still on its way to the disk.
  fs.fsyncSync = (fd) => {
    was(fd);
    if (!fs.existsSync(file)) fs.writeFileSync(file, `${theirs.toString("base64")}\n`);
  };
  syncBuiltinESMExports();
  try {
    assert.deepEqual(loadKey(dir), theirs, "the key named first");
  } finally {
    fs.fsyncSync = was;
    syncBuiltinESMExports();
  }
  try {
    assert.equal(readFileSync(file, "utf8").trim(), theirs.toString("base64"), "kept on the disk");
    assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith(".tmp")), [], "nothing left beside");
  } finally {
    removeTreeSync(dir);
  }
});

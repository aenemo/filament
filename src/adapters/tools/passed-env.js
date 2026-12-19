// @ts-check
// The variables the person passes to commands whatever their names read like (`agentLoop.envPass`, r-hands of 11-12),
// and each one's value. Until 12-19 a name passed what Filament's own environment held, and nothing else: one set after
// Filament started — the desktop app's, started once at sign-in — reached no command until Filament started again, a
// name with no value passed nothing and said nothing, and the secret card had no place for a key a command needs (the
// owner's of 12-19). Now a name's value is, in order: the one the person pasted on the card or in Settings, sealed in
// Filament (`sealedFrom`, services/app-secrets.js); Filament's own environment's; the person's own environment as it
// stands now — on Windows their user variables, then the system's, as a program started now gets them; on macOS
// launchd's (`launchctl getenv`), as a program the Dock starts gets them. A sealed value is hidden wherever a command
// says it (`sealedHider`). The hands import nothing above them: the composition root says where the names and the
// sealed values are read (server.js).
import { execFile } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hider } from "../../core/app-secrets.js";

/**
 * Where a name's value comes from: sealed in Filament, Filament's own environment, the person's (Windows' user or
 * system variables, macOS launchd's), or nowhere.
 * @typedef {"sealed" | "filament" | "user" | "system" | "launchd" | null} PassedFrom
 * @typedef {{ name: string, listed: string, value: string | null, from: PassedFrom }} Passed
 *   `name` as a command's environment spells it (Filament's own spelling where it holds the name), `listed` as the list does
 * @typedef {(name: string, o?: { platform?: string }) => { value: string, from: "user" | "system" | "launchd" } | null} PersonEnv
 */

/** Where the names are read from; from nowhere, until `envPassFrom` says. @type {() => unknown} */
let namesOf = () => [];
/**
 * The names the person passes to commands are read from `fn`, at each command: the setting holds live, a name written
 * into it reaches the next command started. Answers how to take that back.
 * @param {() => unknown} fn @returns {() => void}
 */
export const envPassFrom = (fn) => {
  namesOf = fn;
  return () => {
    if (namesOf === fn) namesOf = () => [];
  };
};
/** The names read now: a list's strings, none where the read fails or gives no list. @returns {string[]} */
export const envPassNow = () => {
  try {
    const list = namesOf();
    return Array.isArray(list) ? list.filter((n) => typeof n === "string") : [];
  } catch {
    return [];
  }
};

/** Where the sealed values are read from, by name; none until `sealedFrom` says. @type {() => unknown} */
let sealedOf = () => ({});
/**
 * The values the person pasted for the names, sealed in Filament, are read from `fn` at each command. Answers how to
 * take that back. @param {() => unknown} fn @returns {() => void}
 */
export const sealedFrom = (fn) => {
  sealedOf = fn;
  return () => {
    if (sealedOf === fn) sealedOf = () => ({});
  };
};
/** The sealed values now, by name; none where the read fails. @returns {Record<string, string>} */
export const sealedNow = () => {
  try {
    const v = sealedOf();
    return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "string")) : {};
  } catch {
    return {};
  }
};

/** How long the person's environment as read is taken for theirs before it is read again. */
export const FRESH_MS = 5000;
/** How long a program that reads it may take: past that it is stopped, and the read before it stands. */
export const READ_MS = 3000;
/** A name the person's environment is asked for: an environment variable's, as Windows and POSIX take them. */
const LOOKABLE = /^[A-Za-z_][A-Za-z0-9_().-]{0,254}$/;
/** Where Windows keeps the person's variables and the system's, in the order a program started now reads them. */
const HIVES = /** @type {const} */ ([
  ["HKCU\\Environment", "user"],
  ["HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment", "system"],
]);

/**
 * @typedef {{ value: string, from: "user" | "system" | "launchd" }} PersonValue
 * @typedef {{ at: number, platform: string, asked: Set<string> | null, found: Map<string, PersonValue> }} PersonRead
 */
/**
 * The person's environment as last read: each value and where it is set, by its name as the platform reads one; when,
 * on which platform, and the names asked where they are read one by one (macOS). Read without blocking Filament: a
 * read is two programs on Windows, about 35 ms that would hold every chat.
 * @type {PersonRead | null}
 */
let person = null;
/** The read under way, if one is. @type {Promise<void> | null} */
let reading = null;

/**
 * What a program says, or null where it fails or takes past `ms`: then it is stopped, and its answer waited for no
 * longer, so a program that hangs holds no command (memory of 12-15: frozen reg.exe processes on the owner's machine).
 * @param {string} file @param {string[]} args @param {number} [ms] @returns {Promise<string | null>}
 */
export const said = (file, args, ms = READ_MS) =>
  new Promise((done) => {
    let settled = false;
    /** @param {string | null} v */
    const end = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(v);
    };
    const child = execFile(file, args, { encoding: "utf8", windowsHide: true }, (err, out) => end(err ? null : String(out)));
    const timer = setTimeout(() => {
      child.kill();
      end(null);
    }, ms);
  });

/** A REG_EXPAND_SZ value with its %NAME%s read from Filament's own environment, as Windows reads them. @param {string} s */
const expanded = (s) =>
  s.replace(/%([^%]+)%/g, (all, n) => {
    const k = Object.keys(process.env).find((x) => x.toUpperCase() === String(n).toUpperCase());
    return k ? String(process.env[k] ?? "") : all;
  });
/** A `.reg` file's quoted text, its `\\` and `\"` read back. @param {string} s */
const unquoted = (s) => s.replace(/\\(.)/g, "$1");

/**
 * The text values of a `.reg` file as `reg export` writes it (what `reg query` says is in the console's code page,
 * which loses every letter past it): REG_SZ as written, REG_EXPAND_SZ (`hex(2):`, UTF-16 bytes over lines that end in
 * `\`) with its %NAME%s read; values of other kinds are none.
 * @param {string} text @returns {[string, string][]}
 */
export function regValues(text) {
  /** @type {[string, string][]} */
  const out = [];
  for (const line of text.replace(/^\uFEFF/, "").replace(/\\\r?\n[ \t]*/g, "").split(/\r?\n/)) {
    const m = /^"((?:[^"\\]|\\.)*)"=(.*)$/.exec(line);
    if (!m) continue;
    const sz = /^"((?:[^"\\]|\\.)*)"$/.exec(m[2]);
    const hex = /^hex\(2\):([0-9a-fA-F,]*)$/.exec(m[2]);
    if (sz) out.push([unquoted(m[1]), unquoted(sz[1])]);
    else if (hex) out.push([unquoted(m[1]), expanded(Buffer.from(hex[1].split(",").filter(Boolean).map((b) => parseInt(b, 16))).toString("utf16le").replace(/\0+$/, ""))]);
  }
  return out;
}

/**
 * Each hive's values, in HIVES' order, by name in capitals: a user's value stands before the system's of the same name,
 * and an empty one is none. A hive that could not be read (null) keeps what the read before found there.
 * @param {readonly (string | null)[]} texts  each hive's `.reg` text @param {Map<string, PersonValue> | null} [was]
 * @returns {Map<string, PersonValue>}
 */
export function hiveValues(texts, was = null) {
  /** @type {Map<string, PersonValue>} */
  const found = new Map();
  HIVES.forEach(([, from], i) => {
    const text = texts[i];
    /** @type {[string, PersonValue][]} */
    const entries = text == null ? [...(was || [])].filter(([, v]) => v.from === from) : regValues(text).map(([k, value]) => [k.toUpperCase(), { value, from }]);
    for (const [k, v] of entries) if (v.value && !found.has(k)) found.set(k, v);
  });
  return found;
}

/** How many hives were read, to name each read's file. */
let exports = 0;
/** A hive as `reg export` writes it, or null where it could not be read. @param {string} reg @param {string} hive */
async function exported(reg, hive) {
  const file = join(tmpdir(), `filament-env-${process.pid}-${++exports}.reg`);
  try {
    if ((await said(reg, ["export", hive, file, "/y"])) == null) return null;
    return await readFile(file, "utf16le");
  } catch {
    return null;
  } finally {
    await rm(file, { force: true }).catch(() => {});
  }
}

/** The person's Windows variables, the user's then the system's, from the registry. @param {Map<string, PersonValue> | null} was */
async function fromRegistry(was) {
  const reg = join(process.env.SystemRoot || process.env.windir || "C:\\Windows", "System32", "reg.exe");
  return hiveValues(await Promise.all(HIVES.map(([hive]) => exported(reg, hive))), was);
}

/**
 * The names' values in launchd's environment, what a program the Dock starts gets; a name whose read failed keeps the
 * value the read before found. @param {string[]} names @param {Map<string, PersonValue> | null} was
 */
async function fromLaunchd(names, was) {
  /** @type {Map<string, PersonValue>} */
  const found = new Map();
  const outs = await Promise.all(names.map((n) => said("/bin/launchctl", ["getenv", n])));
  names.forEach((n, i) => {
    const out = outs[i];
    const kept = out == null ? was?.get(n) : null;
    const value = out == null ? null : out.replace(/\r?\n$/, "");
    if (kept) found.set(n, kept);
    else if (value) found.set(n, { value, from: "launchd" });
  });
  return found;
}

/**
 * The person's environment read again where the read before is older than FRESH_MS, or is another platform's, or (macOS)
 * asked none of `names`; done at once where it holds, or where no name is passed or the system keeps none to read
 * (Linux: a shell's files are no environment). A read that fails leaves the one before standing. A command awaits it
 * before it starts (hands.js `runHand`), so a value set a moment ago reaches it.
 * @param {{ platform?: string, names?: readonly string[] }} [o] @returns {Promise<void>}
 */
export function personEnvFresh({ platform = process.platform, names = envPassNow() } = {}) {
  if (!names.length || (platform !== "win32" && platform !== "darwin")) return Promise.resolve();
  const asked = platform === "darwin" ? names.filter((n) => LOOKABLE.test(n)) : null;
  const was = person;
  if (was && was.platform === platform && Date.now() - was.at < FRESH_MS && (!asked || asked.every((n) => was.asked?.has(n)))) return Promise.resolve();
  reading ??= (async () => {
    const before = was?.platform === platform ? was.found : null;
    const found = platform === "win32" ? await fromRegistry(before) : await fromLaunchd(/** @type {string[]} */ (asked), before);
    person = { at: Date.now(), platform, asked: asked && new Set(asked), found };
  })()
    .catch(() => {})
    .finally(() => {
      reading = null;
    });
  return reading;
}

/**
 * A name's value in the person's own environment as last read, and where it is set; null where it is not, or where
 * this system keeps none to read. A read older than FRESH_MS is read again meanwhile (`personEnvFresh`), never waited
 * for here.
 * @type {PersonEnv}
 */
export function personEnv(name, { platform = process.platform } = {}) {
  if (!LOOKABLE.test(name) || (platform !== "win32" && platform !== "darwin")) return null;
  void personEnvFresh({ platform });
  if (person?.platform !== platform) return null;
  return person.found.get(platform === "win32" ? name.toUpperCase() : name) ?? null;
}

/**
 * Each name the person passes, with its value and where it came from (`PassedFrom`): sealed, then `env`'s, then the
 * person's own environment now. Filament's own names are none of them, and a name listed twice is one.
 * @param {{ env?: Record<string, string | undefined>, names?: readonly string[], sealed?: Record<string, string>, platform?: string, person?: PersonEnv }} [o]
 * @returns {Passed[]}
 */
export function passedOf({ env = process.env, names = envPassNow(), sealed = sealedNow(), platform = process.platform, person = personEnv } = {}) {
  const fold = (/** @type {string} */ k) => (platform === "win32" ? k.toUpperCase() : k);
  /** @type {Map<string, [string, string]>} */
  const own = new Map();
  for (const [k, v] of Object.entries(env)) if (typeof v === "string") own.set(fold(k), [k, v]);
  const typed = new Map(Object.entries(sealed).map(([k, v]) => [fold(k), v]));
  /** @type {Passed[]} */
  const out = [];
  const seen = new Set();
  for (const name of names) {
    const f = fold(name);
    if (!name || seen.has(f) || f.startsWith("FILAMENT_")) continue;
    seen.add(f);
    const pasted = typed.get(f);
    if (typeof pasted === "string") {
      out.push({ name, listed: name, value: pasted, from: "sealed" });
      continue;
    }
    const had = own.get(f);
    if (had) {
      out.push({ name: had[0], listed: name, value: had[1], from: "filament" });
      continue;
    }
    const found = person(name, { platform });
    out.push(found ? { name, listed: name, value: found.value, from: found.from } : { name, listed: name, value: null, from: null });
  }
  return out;
}

/** The last hider made, by the values it hides. @type {{ key: string, hide: ReturnType<typeof hider> } | null} */
let lastHider = null;
/**
 * What hides the sealed values of the names passed now in what a command says (core/app-secrets.js `hider`): each in
 * each of its forms, as an app's secrets are hidden in what its commands say.
 * @param {{ names?: readonly string[], sealed?: Record<string, string>, platform?: string }} [o]
 */
export function sealedHider({ names = envPassNow(), sealed = sealedNow(), platform = process.platform } = {}) {
  const fold = (/** @type {string} */ k) => (platform === "win32" ? k.toUpperCase() : k);
  const listed = new Set(names.map(fold));
  const values = Object.fromEntries(Object.entries(sealed).filter(([k]) => listed.has(fold(k))));
  const key = JSON.stringify(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : 1)));
  if (lastHider?.key !== key) lastHider = { key, hide: hider(values) };
  return lastHider.hide;
}

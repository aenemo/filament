// @ts-check
// The coding agents Filament installs from ACP's registry (HarnessV3-ACP AC3-8): each at the registry's exact version,
// in a folder of its own, `<data dir>/agents/installed/<id>/<version>`, so Filament can update and remove it end to
// end. An npm package goes in with npm's prefix there (a tested tree, with npm's `ci` from its lock), a Python one with
// uv's tool folders there, a program to download
// unpacked into `program` there. What an install left is its receipt, `<id>/install.json`: the version, the command
// that starts the agent (its full path), and the registry's arguments and environment for it. The install itself runs
// in a terminal the person sees (the app's, or one of their own where none opens here; a program's download is the
// terminal's task, which Filament does itself); here it is planned, a program downloaded, and, once it ended well,
// found and settled; an update Filament makes by itself installs with no terminal (`installQuietly`). A folder no
// receipt names — an older version, an agent removed, an install stopped half way — is deleted when Filament next
// starts where it can't be now (Windows keeps a running program's files), but an update's own: a version checked and
// waiting to be moved to, the one moved from (`kept`).
import { removeFileSync, removeTree } from "../../files/remove-tree.js";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, statSync, writeFileSync } from "node:fs";
import { open, readdir, readlink, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { commandLine } from "../../core/catalogues.js";
import { getHttps } from "../../core/https-only.js";
import { killTree } from "../tools/kill-tree.js";
import { agentEnv, commandExists, resolveAgentCommand } from "./agent-process.js";
import { isAgentId, platformTarget } from "./registry.js";

/**
 * How long a folder Filament lets go of is waited for: a program it stopped just now (an old version's, a check's) may
 * hold its files a moment longer on Windows. Ten tries, 16.5 s at most (remove-tree.js).
 */
const FREED = { tries: 10, delayMs: 300 };

/** @typedef {import("./registry.js").RegistryAgent} RegistryAgent */
/** @typedef {import("./registry.js").ProgramWay} ProgramWay */
/**
 * A version of an agent as an install is planned from: a registry agent's entry, or an agent of the catalogue's npm
 * package at a version of it (app/agent-updates.js), which goes into Filament's own folder as a registry agent's does.
 * `lock`: the package's whole tree as a Filament release tested it (tested.js), which it installs exactly.
 * @typedef {Pick<RegistryAgent, "id" | "version" | "npx" | "uvx" | "binary"> & { lock?: Record<string, import("./tested.js").LockEntry> }} Installable
 */
/**
 * An install as planned: the agent and its version, the way, the folder, the installer with its arguments and the
 * variables it runs with, the line a person would type (a program's: its download's address); how the agent starts
 * once installed (`start`); for a program, its download for this computer (`program`); for an npm package's tested
 * tree, that tree (`lock`), which `stage` writes into the folder for npm's `ci` to install.
 * @typedef {{ id: string, version: string, way: "npx" | "uvx" | "binary", package: string, folder: string, argv: string[],
 *   env: Record<string, string>, line: string, start: { args: string[], env: Record<string, string> }, program?: ProgramWay,
 *   lock?: Record<string, import("./tested.js").LockEntry> }} InstallPlan
 */
/**
 * What an install left: the agent's version, how it was installed (a program's `package` is its download's address),
 * and the command that starts it, with the registry's arguments and environment for that version; for a program
 * Filament downloaded, the program as it settled it (`program`: its size and when it was last written), by which a
 * program that changed under it since — one that updated itself (agy run outside ACP) — is known (`changed`).
 * @typedef {{ id: string, version: string, way: "npx" | "uvx" | "binary", package: string, command: string, args: string[],
 *   env: Record<string, string>, at: number, program?: ProgramStat }} Receipt
 */
/** A program's file as it stands: its size in bytes, and when it was last written (ms). @typedef {{ size: number, mtimeMs: number }} ProgramStat */
/** What a program's download says as it goes, and the stop of the terminal it runs in. @typedef {{ say: (text: string) => void, signal: AbortSignal }} TaskIo */

/** A program's download at most: the registry's largest are a few hundred megabytes. */
export const PROGRAM_MAX_BYTES = 500 * 1024 * 1024;
/** What a program run here may print at most: an archive's list of names, an installer's words. */
export const OUTPUT_MAX_BYTES = 16 * 1024 * 1024;
/** A command's name, as a file's: letters, digits, dots, dashes, underscores. */
const COMMAND = /^[\w-](?:[\w.-]{0,62}[\w-])?$/;
/** @param {string} a @param {string} b */
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** A path strictly inside `base`. @param {string} base @param {string} p */
const within = (base, p) => {
  const r = relative(base, p);
  return !!r && !r.startsWith("..") && !isAbsolute(r);
};
/** A name in an archive that unpacks where it's put: no root, no drive, no `..`. @param {string} name */
const staysIn = (name) => {
  const n = name.replace(/\\/g, "/");
  return !n.startsWith("/") && !/^[a-z]:/i.test(n) && !n.split("/").includes("..");
};
/**
 * A name in an archive that unpacks under another entry that is no folder, which only a link can be: unzip would write
 * it through the link, wherever that leads, before `linkOut` sees it. Null where none does. Names are compared in any
 * case, as a Mac's disk takes them.
 * @param {string[]} names @returns {string | null}
 */
export const throughLink = (names) => {
  const clean = (/** @type {string} */ n) => n.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/{2,}/g, "/").toLowerCase();
  const files = new Set(names.map(clean).filter((n) => n && !n.endsWith("/")));
  for (const name of names) {
    const n = clean(name);
    const parts = n.replace(/\/$/, "").split("/");
    // A folder named as a file is too: no archive made for real holds both.
    for (let i = 1; i < parts.length + (n.endsWith("/") ? 1 : 0); i++) if (files.has(parts.slice(0, i).join("/"))) return name;
  }
  return null;
};
/**
 * Where a program's command is once its download is unpacked into `<folder>/program`: the registry's `cmd`
 * (`./bin\devin.exe`, `harn.exe`) read with either separator. Null for one that names no file inside it.
 * @param {string} folder @param {string} cmd @returns {string | null}
 */
function programCommand(folder, cmd) {
  const root = join(folder, "program");
  const rel = cmd.replace(/\\/g, "/");
  if (!rel || rel.startsWith("/") || /^[a-z]:/i.test(rel)) return null;
  const file = resolve(root, rel);
  return within(root, file) ? file : null;
}
/** How a download is unpacked, by its address's name: a zip, a tarball, or a program as it is. @param {string} url */
export const archiveKind = (url) => {
  const name = new URL(url).pathname.toLowerCase();
  return name.endsWith(".zip") ? "zip" : /\.(tar|tar\.gz|tgz|tar\.xz|txz|tar\.bz2|tbz2?|tar\.zst)$/.test(name) ? "tar" : "raw";
};
/** The file a download is kept in while it's checked: its address's name, where that is a plain file's. @param {string} url */
const archiveName = (url) => {
  let n = "";
  try {
    n = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
  } catch {}
  return /^[\w+-][\w.+-]{0,119}$/.test(n) && n.toLowerCase() !== "program" ? n : "download";
};
/** A size as a download's progress says it. @param {number} n */
const sizeWords = (n) => (n < 1024 * 1024 ? `${n} bytes` : `${(n / (1024 * 1024)).toFixed(1)} MB`);

/** A program's file as it stands now (`ProgramStat`), or null where it is not there. @param {string} file @returns {ProgramStat | null} */
function statOf(file) {
  try {
    const s = statSync(file);
    return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : null;
  } catch {
    return null;
  }
}

/**
 * A program run to its end, its output read: what it printed, or why it failed in words. Its stop (the terminal's, or
 * the server's for an install with none) ends it with what it started, and so does printing more than `most` bytes,
 * which fails it. `env` and `cwd`: an installer's.
 * @param {string} file @param {string[]} args @param {AbortSignal} signal @param {string} what  what it does, said in a failure
 * @param {{ env?: Record<string, string>, cwd?: string, most?: number }} [o]
 * @returns {Promise<string>}
 */
function runTool(file, args, signal, what, { env, cwd, most = OUTPUT_MAX_BYTES } = {}) {
  return new Promise((done, fail) => {
    if (signal.aborted) return fail(signal.reason);
    const child = spawn(file, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], ...(env ? { env } : {}), ...(cwd ? { cwd } : {}) });
    const stop = () => void killTree(child);
    signal.addEventListener("abort", stop, { once: true });
    /** @type {Buffer[]} */
    const out = [];
    let size = 0;
    let over = false;
    let err = "";
    child.stdout.on("data", (/** @type {Buffer} */ b) => {
      if (over) return;
      size += b.length;
      if (size <= most) return void out.push(b);
      over = true;
      out.length = 0;
      stop();
    });
    child.stderr.on("data", (/** @type {Buffer} */ b) => void (err = (err + b).slice(-2000)));
    child.on("error", (e) => {
      signal.removeEventListener("abort", stop);
      fail(signal.aborted ? signal.reason : new Error(`${basename(file)} couldn't ${what} it (${e.message})`));
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", stop);
      if (signal.aborted) return fail(signal.reason);
      if (over) return fail(new Error(`${basename(file)} couldn't ${what} it: it printed more than ${sizeWords(most)}`));
      if (code === 0) return done(Buffer.concat(out).toString("utf8"));
      // An installer may say its failure on its output alone, and say more after it (npm's log's whereabouts).
      const lines = (err.trim() || Buffer.concat(out).toString("utf8").trim()).split(/\r?\n/).filter(Boolean);
      const said = lines.find((l) => /\b(ERR!|error)\b/i.test(l) && !/complete log|ERR! code\b/i.test(l)) || lines.pop() || `it ended with code ${code}`;
      fail(new Error(`${basename(file)} couldn't ${what} it: ${said.slice(0, 300)}`));
    });
  });
}

/**
 * A link among `root`'s files that leads outside it, by its name there; null where none does: a symbolic link to a
 * place outside, or a hard link to a file with a name outside — one with more names than `root` holds for it.
 * @param {string} root
 */
export function linkOut(root) {
  const folders = [root];
  /** The files of more than one name, by their disk and their number on it: one name of each, its names here, all its names. @type {Map<string, { name: string, here: number, all: bigint }>} */
  const named = new Map();
  for (let d = folders.pop(); d; d = folders.pop())
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isSymbolicLink()) {
        if (!within(root, resolve(dirname(f), readlinkSync(f)))) return relative(root, f);
      } else if (e.isDirectory()) folders.push(f);
      else if (e.isFile()) {
        const s = statSync(f, { bigint: true });
        if (s.nlink < 2n) continue;
        const key = `${s.dev}:${s.ino}`;
        const file = named.get(key) || { name: relative(root, f), here: 0, all: s.nlink };
        file.here += 1;
        named.set(key, file);
      }
    }
  for (const file of named.values()) if (BigInt(file.here) < file.all) return file.name;
  return null;
}

/**
 * Async variant of `linkOut(root)` used during archive unpacking so large extracted trees do not block the event loop.
 * @param {string} root @returns {Promise<string | null>}
 */
export async function linkOutAsync(root) {
  const folders = [root];
  /** @type {Map<string, { name: string, here: number, all: bigint }>} */
  const named = new Map();
  for (let d = folders.pop(); d; d = folders.pop()) {
    const entries = await readdir(d, { withFileTypes: true });
    for (const e of entries) {
      const f = join(d, e.name);
      if (e.isSymbolicLink()) {
        if (!within(root, resolve(dirname(f), await readlink(f)))) return relative(root, f);
      } else if (e.isDirectory()) folders.push(f);
      else if (e.isFile()) {
        const s = await stat(f, { bigint: true });
        if (s.nlink < 2n) continue;
        const key = `${s.dev}:${s.ino}`;
        const file = named.get(key) || { name: relative(root, f), here: 0, all: s.nlink };
        file.here += 1;
        named.set(key, file);
      }
    }
  }
  for (const file of named.values()) if (BigInt(file.here) < file.all) return file.name;
  return null;
}

/**
 * The command an npm package's `bin` names for the agent: the package's own name (without its scope)
 * for a lone script; a lone command; else the one named as the package or as the agent; else the first, where all run
 * one file. Null where none can be told.
 * @param {string} id @param {string} pkg @param {unknown} bin @returns {string | null}
 */
export function npmCommandName(id, pkg, bin) {
  const base = pkg.split("/").pop() || pkg;
  if (typeof bin === "string") return COMMAND.test(base) ? base : null;
  if (!bin || typeof bin !== "object") return null;
  const entries = Object.entries(bin)
    .filter(([k, v]) => COMMAND.test(k) && typeof v === "string")
    .sort(([a], [b]) => byText(a, b));
  if (entries.length === 1) return entries[0][0];
  const names = new Set(entries.map(([k]) => k));
  if (names.has(base)) return base;
  if (names.has(id)) return id;
  return entries.length && new Set(entries.map(([, v]) => v)).size === 1 ? entries[0][0] : null;
}

/**
 * The installs kept under `dir` (`<data dir>/agents/installed`); a program's download fetched with `fetch`, at most
 * `maxBytes`, and what a program run for it prints read to `outputBytes`. `kept`: the folders of an agent's versions
 * kept beside the one its receipt names, by their names — an update checked and waiting to be moved to, the version it
 * was moved from (app/agent-updates.js).
 * @param {{ dir: string, platform?: string, arch?: string, fetch?: typeof fetch, maxBytes?: number, outputBytes?: number,
 *   log?: (level: string, msg: string) => void, now?: () => number, kept?: (id: string) => readonly string[] }} o
 */
export function createInstalls({ dir, platform = process.platform, arch = process.arch, fetch: get = globalThis.fetch, maxBytes = PROGRAM_MAX_BYTES, outputBytes = OUTPUT_MAX_BYTES, log = () => {}, now = Date.now, kept = () => [] }) {
  const win = platform === "win32";
  /** This computer as the registry names systems. */
  const target = platformTarget(platform, arch);
  /** @param {string} id */
  const receiptFile = (id) => join(dir, id, "install.json");
  /** A path inside `dir`. @param {string} p */
  const inside = (p) => within(dir, p);

  /**
   * How a registry agent's version is installed here: npm's package where it has one, else uv's, else its program to
   * download for this computer; null where the registry has no build for it, or names a command outside its download.
   * `again`: the version installed already goes in again (its program gone, or changed under it), into a folder of its
   * own beside the one its receipt names (`<version>+<when>`), as an update does: a download that fails or is stopped
   * leaves the program there as it was, and its processes run on from it until the install settles. `scripts: false`:
   * npm runs none of the packages' own install scripts — an update Filament makes by itself, which no one watches. An
   * npm package with its tested tree (`lock`, tested.js) installs that tree exactly, with npm's `ci` in its folder, which
   * checks each tarball against the integrity the tree names; never with the packages' scripts, as it was tested; and
   * every package of the tree whatever this computer's npm is set to (`legacy-peer-deps` or an `omit` would leave its
   * peers or its optional ones out), its registry and proxy the person's own, as the integrity holds a mirror's to it.
   * @param {Installable} agent @param {{ again?: boolean, scripts?: boolean }} [o] @returns {InstallPlan | null}
   */
  function plan(agent, { again = false, scripts = true } = {}) {
    if (!isAgentId(agent.id)) return null;
    const folder = join(dir, agent.id, again ? `${agent.version}+${now().toString(36)}` : agent.version);
    if (agent.npx && agent.lock) {
      // Its folder named, so the line a person runs in a shell of their own installs there, wherever they stand.
      const argv = ["npm", "ci", "--prefix", folder, "--ignore-scripts", "--no-audit", "--no-fund", "--legacy-peer-deps=false", "--include=optional", "--include=peer"];
      return { id: agent.id, version: agent.version, way: "npx", package: agent.npx.name, folder, argv, env: {}, line: commandLine(argv, {}, platform), start: { args: agent.npx.args, env: agent.npx.env }, lock: agent.lock };
    }
    if (agent.npx) {
      const argv = ["npm", "install", "--global", ...(scripts ? [] : ["--ignore-scripts"]), "--prefix", folder, `${agent.npx.name}@${agent.npx.version}`];
      return { id: agent.id, version: agent.version, way: "npx", package: agent.npx.name, folder, argv, env: {}, line: commandLine(argv, {}, platform), start: { args: agent.npx.args, env: agent.npx.env } };
    }
    if (agent.uvx) {
      const argv = ["uv", "tool", "install", "--force", `${agent.uvx.name}==${agent.uvx.version}`];
      const env = { UV_TOOL_DIR: join(folder, "tools"), UV_TOOL_BIN_DIR: join(folder, "bin") };
      return { id: agent.id, version: agent.version, way: "uvx", package: agent.uvx.name, folder, argv, env, line: commandLine(argv, env, platform), start: { args: agent.uvx.args, env: agent.uvx.env } };
    }
    const program = target && agent.binary ? agent.binary[target] || null : null;
    if (program && programCommand(folder, program.cmd))
      return { id: agent.id, version: agent.version, way: "binary", package: program.archive, folder, argv: [], env: {}, line: program.archive, start: { args: program.args, env: program.env }, program };
    return null;
  }

  /**
   * What lists and unpacks an archive here: Windows' own tar (bsdtar, from Windows 10 on) for a zip and a tarball
   * alike, never one the PATH puts first (Git's GNU tar reads no zip); elsewhere tar for a tarball, and for a zip unzip,
   * else bsdtar, else tar (macOS's is bsdtar). Throws, in words, where there is none.
   * @param {"zip" | "tar"} kind @returns {{ file: string, list: (archive: string) => string[], unpack: (archive: string, to: string) => string[] }}
   */
  function unpacker(kind) {
    const tarArgs = { list: (/** @type {string} */ a) => ["-tf", a], unpack: (/** @type {string} */ a, /** @type {string} */ to) => ["-xf", a, "-C", to] };
    if (win) {
      const tar = join(process.env.SystemRoot || process.env.windir || "C:\\Windows", "System32", "tar.exe");
      if (!existsSync(tar)) throw new Error(`unpacking it needs Windows' own tar (${tar}), which isn't on this computer`);
      return { file: tar, ...tarArgs };
    }
    // A program started from the desktop may have a short PATH: the system's folders are looked in too.
    const tool = (/** @type {string} */ name) => (commandExists(name) ? resolveAgentCommand(name).file : ["/usr/bin", "/bin"].map((d) => join(d, name)).find((f) => existsSync(f)) || null);
    const unzip = kind === "zip" ? tool("unzip") : null;
    if (unzip) return { file: unzip, list: (a) => ["-Z1", a], unpack: (a, to) => ["-q", "-o", a, "-d", to] };
    const tar = (kind === "zip" && tool("bsdtar")) || tool("tar");
    if (!tar) throw new Error(`unpacking it needs ${kind === "zip" ? "unzip" : "tar"}, which isn't on this computer`);
    return { file: tar, ...tarArgs };
  }

  /**
   * A download fetched into `file`, over https only — its address and each redirect, followed by hand and checked
   * (core/https-only.js) — at most `maxBytes`, its progress said as it comes. Answers its sha256 and its sha512, in hex.
   * @param {string} url @param {string} file @param {TaskIo} io @returns {Promise<{ sha256: string, sha512: string }>}
   */
  async function fetchTo(url, file, { say, signal }) {
    const { res } = await getHttps(get, url, { signal }, { what: "the download" });
    if (!res.ok) throw new Error(`its address answered ${res.status}`);
    const total = Number(res.headers.get("content-length") || 0);
    const tooBig = new Error(`the download is larger than ${sizeWords(maxBytes)}`);
    if (total > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw tooBig;
    }
    const reader = res.body?.getReader();
    if (!reader) throw new Error("its address sent nothing");
    const hash = createHash("sha256");
    const hash512 = createHash("sha512");
    const out = await open(file, "w");
    let size = 0;
    let saidAt = 0;
    // Said over its own line, the rest of it cleared: a size said in megabytes is shorter than one in bytes.
    const progress = () => `\r\x1b[K  ${sizeWords(size)}${total ? ` of ${sizeWords(total)}  ${Math.floor((size * 100) / total)}%` : ""}`;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          throw tooBig;
        }
        hash.update(value);
        hash512.update(value);
        await out.write(value);
        if (Date.now() - saidAt > 250) {
          saidAt = Date.now();
          say(progress());
        }
      }
      // On the disk before it is checked and named: a crash never leaves a program cut short at its command (x92).
      await out.sync();
    } finally {
      await out.close();
    }
    say(`${progress()}\r\n`);
    return { sha256: hash.digest("hex"), sha512: hash512.digest("hex") };
  }

  /**
   * A program's download (`plan`'s `binary` way), run as its install terminal's task: fetched (`fetchTo`), its checksum
   * checked where the registry gives one — or the maker's feed, a sha512 (agy-feed.js) —, each of its entries checked
   * to unpack inside `<folder>/program` and then
   * unpacked there — a program that comes as it is copied there under its command's name — and its command found where
   * the registry names it. Throws, in words, at the first thing wrong; the version's folder goes when the install ends
   * so (`dropOthers`).
   * @param {InstallPlan} p @param {TaskIo} io
   */
  async function download(p, io) {
    const { say, signal } = io;
    const program = p.program;
    const command = program ? programCommand(p.folder, program.cmd) : null;
    if (!program || !command) throw new Error(`${p.id} has no program to download for this computer`);
    const kind = archiveKind(program.archive);
    const tool = kind === "raw" ? null : unpacker(kind);
    const root = join(p.folder, "program");
    await removeTree(root, FREED);
    mkdirSync(p.folder, { recursive: true });
    const file = join(p.folder, archiveName(program.archive));
    try {
      say(`Downloading ${program.archive}\r\n`);
      const sha = await fetchTo(program.archive, file, io);
      const from = program.from || "ACP's registry";
      if (program.sha512 && sha.sha512 !== program.sha512)
        throw new Error(`its checksum isn't the one ${from} gives (sha512 ${sha.sha512.slice(0, 12)}…, not ${program.sha512.slice(0, 12)}…): nothing was installed`);
      if (program.sha256 && sha.sha256 !== program.sha256)
        throw new Error(`its checksum isn't the one ${from} gives (sha256 ${sha.sha256.slice(0, 12)}…, not ${program.sha256.slice(0, 12)}…): nothing was installed`);
      say(program.sha512 || program.sha256 ? `Its checksum is the one ${from} gives.\r\n` : `${from} gives no checksum for it: it isn't checked.\r\n`);
      if (!tool) {
        mkdirSync(dirname(command), { recursive: true });
        await rename(file, command);
      } else {
        const names = (await runTool(tool.file, tool.list(file), signal, "read", { most: outputBytes })).split(/\r?\n/).filter(Boolean);
        const out = names.find((n) => !staysIn(n));
        if (out) throw new Error(`the download holds ${out}, which would unpack outside its folder: nothing was installed`);
        // A zip's folders are named with their `/`, so a name under one without it is a link's; unzip writes through one,
        // where tar (bsdtar, GNU tar) won't — and a tarball may name its folders without it (the review of 11-10).
        const under = kind === "zip" ? throughLink(names) : null;
        if (under) throw new Error(`the download holds ${under}, which would unpack through a link: nothing was installed`);
        say(`Unpacking ${basename(file)}…\r\n`);
        mkdirSync(root, { recursive: true });
        await runTool(tool.file, tool.unpack(file, root), signal, "unpack", { most: outputBytes });
        const link = await linkOutAsync(root);
        if (link) {
          await removeTree(root, FREED);
          throw new Error(`the download holds ${link}, a link that leads outside its folder: nothing was installed`);
        }
      }
    } finally {
      await rm(file, { force: true });
    }
    if (!existsSync(command)) throw new Error(`the download holds no ${program.cmd}, the command ACP's registry names`);
    if (!win) chmodSync(command, 0o755);
    say(`Installed: ${command}\r\n`);
  }

  /**
   * A tested tree's install made ready (`plan`'s `lock`): its folder, and in it the package.json that asks for the
   * package at its version and the package-lock.json that holds the tree, which npm's `ci` installs. Nothing for any
   * other plan.
   * @param {InstallPlan} p
   */
  function stage(p) {
    if (!p.lock) return;
    mkdirSync(p.folder, { recursive: true });
    const name = `filament-agent-${p.id}`;
    const top = { name, version: "0.0.0", dependencies: { [p.package]: p.version } };
    writeFileSync(join(p.folder, "package.json"), JSON.stringify({ ...top, private: true }, null, 2));
    writeFileSync(join(p.folder, "package-lock.json"), JSON.stringify({ name, version: "0.0.0", lockfileVersion: 3, requires: true, packages: { "": top, ...p.lock } }, null, 2));
  }

  /**
   * Where npm put the package's command: its `bin`, read from the package it installed — under the folder's own
   * `node_modules` for a tested tree (`lock`), else under npm's prefix there.
   * @param {InstallPlan} p
   */
  function npmCommand(p) {
    const root = win || p.lock ? join(p.folder, "node_modules", p.package) : join(p.folder, "lib", "node_modules", p.package);
    /** @type {any} */
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    } catch {
      throw new Error(`the install ended, but ${p.package} isn't in ${p.folder}`);
    }
    const name = npmCommandName(p.id, p.package, manifest?.bin);
    if (!name) throw new Error(`${p.package} names no command Filament can tell is the agent's`);
    const bin = p.lock ? join(p.folder, "node_modules", ".bin") : win ? p.folder : join(p.folder, "bin");
    const command = join(bin, win ? `${name}.cmd` : name);
    if (!existsSync(command)) throw new Error(`the install ended, but ${p.package}'s command ${name} isn't where npm puts it`);
    return command;
  }

  /** Where uv put the agent's command: one named as the agent, as its package, or as that without `-acp`. @param {InstallPlan} p */
  function uvCommand(p) {
    const names = [...new Set([p.id, p.package, p.package.replace(/-acp$/, "")])].filter((n) => COMMAND.test(n));
    const command = names.map((n) => join(p.folder, "bin", win ? `${n}.exe` : n)).find((f) => existsSync(f));
    if (!command) throw new Error(`the install ended, but uv made none of the commands ${names.join(", ")} in ${join(p.folder, "bin")}`);
    return command;
  }

  /** Where a program's download put its command. @param {InstallPlan} p */
  function programFound(p) {
    const command = p.program ? programCommand(p.folder, p.program.cmd) : null;
    if (!command || !existsSync(command)) throw new Error(`the download ended, but its command ${p.program?.cmd || ""} isn't in ${join(p.folder, "program")}`);
    return command;
  }

  /** An install's command, where its installer puts it. Throws, in words, where it isn't there. @param {InstallPlan} p */
  const commandOf = (p) => (p.way === "npx" ? npmCommand(p) : p.way === "uvx" ? uvCommand(p) : programFound(p));

  /**
   * An install run with no terminal, as an update Filament makes by itself (app/agent-updates.js): npm's or uv's
   * installer with the plan's variables, in its folder, or a program's download (`download`). Its stop (`io.signal`)
   * ends it and what it started. Answers the install's command; throws, in words, as it failed — the version's folder
   * goes at the next `dropOthers`.
   * @param {InstallPlan} p @param {TaskIo} io @returns {Promise<string>}
   */
  async function installQuietly(p, io) {
    if (p.way === "binary") await download(p, io);
    else {
      mkdirSync(p.folder, { recursive: true });
      stage(p);
      const env = agentEnv(p.env).env;
      const run = resolveAgentCommand(p.argv[0], p.argv.slice(1), env);
      io.say(`${p.line}\r\n`);
      await runTool(run.file, run.args, io.signal, "install", { env, cwd: p.folder, most: outputBytes });
    }
    return commandOf(p);
  }

  /**
   * An install that ended well, settled: its command found where its installer puts it, and its receipt written.
   * Throws, in words, where the command isn't there.
   * @param {InstallPlan} p @returns {Receipt}
   */
  function settle(p) {
    const command = commandOf(p);
    const program = p.way === "binary" ? statOf(command) : null;
    /** @type {Receipt} */
    const receipt = { id: p.id, version: p.version, way: p.way, package: p.package, command, args: p.start.args, env: p.start.env, at: now(), ...(program ? { program } : {}) };
    putReceipt(p.id, receipt);
    log("info", `agents: ${p.id} ${p.version} installed (${command})`);
    return receipt;
  }

  /**
   * An agent's receipt written as it is given, or taken away (null): as it stood before a move that could not be made,
   * or before the version moved to, put back (app/agent-updates.js).
   * @param {string} id @param {Receipt | null} r
   */
  function putReceipt(id, r) {
    if (!isAgentId(id) || (r && r.id !== id)) throw new Error(`no receipt of ${id} can be written`);
    const file = receiptFile(id);
    if (!r) return removeFileSync(file);
    writeFileSync(`${file}.tmp`, JSON.stringify(r, null, 2), { flush: true });
    renameSync(`${file}.tmp`, file);
  }

  /**
   * The command an install left, where it ended well: what `settle` finds, its receipt not written — an install the
   * person ran in a terminal of their own, before Connect settles it. Null where there is none, and for a program's
   * download, which Filament settles as it ends: one found half way would be its command alone.
   * @param {InstallPlan} p @returns {string | null}
   */
  function found(p) {
    if (p.way === "binary" || !existsSync(p.folder)) return null;
    try {
      return p.way === "npx" ? npmCommand(p) : uvCommand(p);
    } catch {
      return null;
    }
  }

  /** The receipt of an agent Filament installed; null for one it didn't, or one whose receipt is not its. @param {string} id @returns {Receipt | null} */
  function receipt(id) {
    if (!isAgentId(id)) return null;
    try {
      return receiptFrom(id, JSON.parse(readFileSync(receiptFile(id), "utf8")));
    } catch {
      return null;
    }
  }
  /**
   * A receipt as read, checked to be the agent's: its command inside Filament's folder, its arguments and variables
   * words. Null where it isn't — one kept to put back too (app/agent-updates.js).
   * @param {string} id @param {any} r @returns {Receipt | null}
   */
  function receiptFrom(id, r) {
    const ok =
      isAgentId(id) &&
      r?.id === id &&
      typeof r.version === "string" &&
      (r.way === "npx" || r.way === "uvx" || r.way === "binary") &&
      typeof r.package === "string" &&
      typeof r.command === "string" &&
      inside(r.command) &&
      Array.isArray(r.args) &&
      r.args.every((/** @type {unknown} */ a) => typeof a === "string") &&
      !!r.env && typeof r.env === "object" && Object.values(r.env).every((v) => typeof v === "string");
    if (!ok) return null;
    const program = r.way === "binary" && Number.isFinite(r.program?.size) && Number.isFinite(r.program?.mtimeMs) ? { size: Number(r.program.size), mtimeMs: Number(r.program.mtimeMs) } : null;
    return { id, version: r.version, way: r.way, package: r.package, command: r.command, args: [...r.args], env: { ...r.env }, at: Number(r.at) || 0, ...(program ? { program } : {}) };
  }

  /** Check a downloaded program against an already-read receipt. @param {Receipt | null} r */
  function changedFrom(r) {
    if (!r?.program) return null;
    const now = statOf(r.command);
    return now && (now.size !== r.program.size || now.mtimeMs !== r.program.mtimeMs) ? { was: r.program, now } : null;
  }

  /**
   * A program Filament downloaded that changed since it settled it: its file is another size, or was written since —
   * agy's own updater replaces it in place when it runs outside ACP (s4-probe-agy: 1.5.15 became 1.5.18), and a
   * person may have put another there. → how it stood and how it stands, or null: one unchanged, one gone (`gone` says
   * that), one installed some other way, or settled before Filament kept how it stood.
   * @param {string} id @returns {{ was: ProgramStat, now: ProgramStat } | null}
   */
  function changed(id) {
    return changedFrom(receipt(id));
  }

  /** The name of the version's folder a receipt's command is in (`1.5.15`, a version put back `1.5.15+<when>`). @param {Receipt} r */
  const folderOf = (r) => relative(join(dir, r.id), r.command).split(/[\\/]/)[0];

  /**
   * The program Filament downloaded that `command` names, by its path alone — any version's unpacked program
   * (`<id>/<version>/program/…`): the one its receipt names, one an update has settled before its upstreams moved to it,
   * one kept to Put back — and the folder of that version, where a run of it apart from Filament's turns keeps a name of
   * its own for it (agy-usage.js). Null for any other command: one installed some other way, or the person's own.
   * @param {string} command @returns {{ program: string, folder: string } | null}
   */
  function downloaded(command) {
    if (!command || !isAbsolute(command) || !inside(command)) return null;
    const [id, version, unpacked = "", ...rest] = relative(dir, command).split(/[\\/]/);
    if (!isAgentId(id) || !version || (win ? unpacked.toLowerCase() : unpacked) !== "program" || !rest.length) return null;
    return { program: resolve(command), folder: join(dir, id, version) };
  }

  /** Every agent Filament installed, by its receipt. @returns {Receipt[]} */
  function all() {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .map((name) => receipt(name))
      .filter((r) => r !== null);
  }

  /**
   * A folder deleted, or why it stays until the next start. `freed`: one a program Filament stopped just now may still
   * hold a moment, waited for (`FREED`); else tried once.
   * @param {string} folder @param {boolean} [freed] @returns {Promise<string | null>}  null once gone
   */
  async function drop(folder, freed = true) {
    try {
      await removeTree(folder, freed ? FREED : {});
      return null;
    } catch (/** @type {any} */ e) {
      log("warn", `agents: ${folder} could not be deleted (${String(e?.message || e).slice(0, 160)}); it goes when Filament next starts`);
      return `${folder} is still in use: it is deleted when Filament next starts`;
    }
  }

  /**
   * An agent Filament installed, removed from this computer: its receipt, then its folder.
   * @param {string} id @returns {Promise<{ folder: string | null, kept: string | null }>}  the folder deleted, or why it stays
   */
  async function remove(id) {
    if (!isAgentId(id) || !existsSync(join(dir, id))) return { folder: null, kept: null };
    await rm(receiptFile(id), { force: true });
    const kept = await drop(join(dir, id));
    return { folder: kept ? null : join(dir, id), kept };
  }

  /**
   * The folders of an agent's versions neither its receipt nor `kept` names: an update's old one, an install that failed
   * or was stopped. Kept: the folder its receipt's command is in (a version put back is in `<version>+<when>`), and an
   * update's own (`kept`). `freed`: as `drop`'s.
   * @param {string} id @param {Receipt | null | undefined} [known] @param {boolean} [freed]
   * @returns {Promise<string[]>}  why each that stays does
   */
  async function dropOthers(id, known = undefined, freed = true) {
    if (!isAgentId(id) || !existsSync(join(dir, id))) return [];
    const r = known === undefined ? receipt(id) : known;
    const keep = new Set(kept(id));
    if (r) keep.add(folderOf(r));
    /** @type {string[]} */
    const stays = [];
    for (const v of readdirSync(join(dir, id), { withFileTypes: true }))
      if (v.isDirectory() && !keep.has(v.name)) {
        const why = await drop(join(dir, id, v.name), freed);
        if (why) stays.push(why);
      }
    return stays;
  }

  /**
   * At Filament's start: what no receipt names goes — an agent's other versions, an agent with no receipt at all — but
   * an update's own folders (`kept`); a program that changed since it was settled (`changed`) is said in the log. Each
   * folder is tried once: no program of this Filament's runs from them yet, so one still held is held by a program from
   * before (one an earlier Filament left running, one the person runs), which no wait frees. It stays until the next
   * start, said in the log, so the agents' updates at a release's first start, which wait for this sweep, never wait on it.
   */
  async function sweep() {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || !isAgentId(e.name)) continue;
      const r = receipt(e.name);
      const moved = changedFrom(r);
      if (moved) log("warn", `agents: ${e.name}'s program changed since Filament installed it (${moved.was.size} bytes then, ${moved.now.size} now): its turns run on what is there`);
      if (r || kept(e.name).length) await dropOthers(e.name, r, false);
      else await drop(join(dir, e.name), false);
    }
  }

  return { plan, stage, download, installQuietly, commandOf, settle, putReceipt, found, receipt, receiptFrom, folderOf, downloaded, changed, all, remove, dropOthers, sweep };
}

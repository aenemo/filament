// @ts-check
// Instructions (HarnessV2 §5.6): the project's instruction files (`instructions.files`, relative to the working folder,
// fenced inside it) and the session's own text (`instructions.session`) as one block at the end of the loop's own
// prompt, before memory's part. Byte-stable for the same bytes on disk — a file that changes changes the prompt, and the turn's record
// carries the block's hash so the change is visible. A missing file is skipped and named; a file over the cap is cut
// with the cut said. Skills (§5.6 too) ride the same block: the catalogue, the same every turn; a skill the message calls rides that message whole (agent/turn.js).
// As Claude Code reads them (the Designer's answer of 10-27): the person's own files (`instructions.userFiles`, none by
// default) come first, wherever the chat works; the project's files are looked for in the chat's folder and each folder
// above it up to the top of its repository, outermost first; a file the same as one told before it is told once. A
// folder below the chat's is told its files when the agent first reads or changes a file there (`folderInstructions`),
// with the round's results.
// One source for every agent (the parity plan's k5): a coding agent is given, in its standing context, the chat's files
// its own program does not read (`own`, from the catalogue: core/catalogues.js `ownInstructions`), so it ends up with
// what the loop has, none of it twice. What it read itself is pinned as it read it (`ownPin`, kept with its session's
// context: adapters/agents/context.js `ownRead`): the files left to it are those it read then, and one of them that
// changed since is told as it reads now, as the loop is told of a file that changed (`instructionsChanged`).
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { markdownUnder, resolveInside } from "../../adapters/tools/fs-fence.js";
import { globToRegExp } from "../../core/path-glob.js";
import { keptReads } from "../../services/kept-reads.js";

export const INSTRUCTIONS_FILE_CAP = 24_000;
export const INSTRUCTIONS_SESSION_CAP = 12_000;
/** What one round's folder notes carry at most: a file past it is named, and told when the agent next works there. */
export const FOLDER_NOTES_CAP = 48_000;
/** How many folders up the walk to a repository's top looks before the chat's folder stands alone. */
const UP_LIMIT = 64;
/** How many imports deep a chain of `@path` is followed, as Claude Code's documentation says it follows them. */
const IMPORT_HOPS = 5;
/** Each part's heading, the loop's and a coding agent's alike (agent-context.js `instructionsBlocks`). */
export const INSTRUCTIONS_HEADS = Object.freeze({ yours: "# The user's instructions for every project", project: "# Project instructions", session: "# Session instructions" });

/**
 * What a coding agent's own program reads of the instruction files, as `instructionsBlock` takes it (`ownReads`): the
 * names it reads in the chat's folder and those it reads in each folder above it (`up`) and below it as its work reaches
 * there (`below`), the full paths of the files it reads wherever it works (its account folder's), whether it reads
 * the files they import, and when it reads them again besides as a new session opens (`again`).
 * @typedef {{ files: readonly string[], up: readonly string[], below: readonly string[], home: readonly string[], imports: boolean, again: readonly import("../../core/catalogues.js").OwnAgain[] }} OwnReads
 */
/**
 * One part of the block, as a coding agent is given it, a part to a standing block: one of the person's own files, one
 * of the project's, or the session's text (`file` "").
 * @typedef {{ kind: "yours" | "project" | "session", file: string, text: string }} InstructionsSection
 */

/**
 * @typedef {object} InstructionsBlock
 * @property {string} text  the block, "" when nothing applies
 * @property {{ file: string, chars: number, truncated: boolean, from?: "yours" | "above" }[]} files  the files told, in
 *   the block's order: the person's own (`from: "yours"`, by the path they wrote), the folders' above the chat's
 *   (`"above"`, named from it: ../AGENTS.md), then the chat's folder's own
 * @property {string[]} missing  listed files found in no folder of the walk (or unreadable, or outside it)
 * @property {string[]} yoursMissing  the person's own files not found
 * @property {{ file: string, as: string }[]} same  files told once: each holds what `as`, told before it, holds — or,
 *   with `own`, what a file the agent's own program reads holds
 * @property {string[]} theirs  with `own`: the chat's files the agent's own program reads, by name or as a file it reads
 *   imports them, left to it
 * @property {InstructionsSection[]} sections  what the block tells, part by part
 * @property {number} sessionChars
 * @property {string | null} hash  sha256 of the block, 12 hex characters; null when the block is empty
 * @property {Record<string, { file: string, text: string | null, folder?: true }>} read  every file the block looked for, by
 *   its full path: the name it is told by, and its text as read — null where there was none —; what a chat keeps
 *   (`kept`). A listed folder it looked in is marked `folder`, its text its files' paths from it, one a line, in order.
 * @property {import("../../adapters/agents/context.js").OwnPin | null} pin  with `own`: what the agent's own program
 *   reads, as the files stand now (`ownPin`)
 * @property {{ file: string, text: string | null }[]} changed  with `own`: the chat's files the agent read itself that
 *   changed since (`pinned`), each as it reads now, capped as a section is — null for one that is gone
 */

/** A list knob's paths, each a non-empty string. @param {unknown} v @returns {string[]} */
const pathsOf = (v) => (Array.isArray(v) ? v.filter((f) => typeof f === "string" && f.trim()) : []);

/**
 * The instruction files a chat reads: the project's names (`instructions.files`) and the person's own
 * (`instructions.userFiles`) — none of either where the chat's switch is off (`instructions.load`).
 * @param {any} doc  the effective settings document
 * @returns {{ files: string[], userFiles: string[] }}
 */
export function instructionFiles(doc) {
  const on = doc?.instructions?.load !== false;
  return { files: on ? pathsOf(doc?.instructions?.files) : [], userFiles: on ? pathsOf(doc?.instructions?.userFiles) : [] };
}

/**
 * Whether a chat reads its instruction files (`instructions.load`), as what it stands on was written with it: kept on its
 * chain by the compaction it stands on (`head`), so the switch moved in a running chat holds from its next compaction, as
 * an edit of a file does (the owner's of 11-07 and 12-17) — no prompt nor agent session is written again for it, and what
 * it turned off is not told again after that compaction. A turn with no chat of its own reads the switch as it stands.
 * @param {any} doc  the effective settings document
 * @param {{ archive: { metaOf?: (chain: string, keys: string[]) => any, mergeMeta: (chain: string, patch: object) => unknown }, chain: string, head: number } | null} at
 * @returns {boolean}
 */
export function instructionsOn(doc, at) {
  const now = doc?.instructions?.load !== false;
  if (!at) return now;
  const kept = at.archive.metaOf?.(at.chain, ["instructionsLoad"])?.instructionsLoad;
  if (Number(kept?.head) === at.head && typeof kept?.on === "boolean") return kept.on;
  at.archive.mergeMeta(at.chain, { instructionsLoad: { head: at.head, on: now } });
  return now;
}

/**
 * The instruction files' texts, kept while each stands: a turn reads them up to three times, and a round that touched
 * files again. One past 256 KB, some ten times what its section tells of it (INSTRUCTIONS_FILE_CAP), is read each time.
 */
const textsKept = keptReads((text) => text, { bytes: 256 << 10 });

/** A file's text (`textsKept`); null where there is none to read: gone, a folder, unreadable. @param {string} abs */
const textAt = (abs) => {
  try {
    const st = statSync(abs);
    return st.isFile() ? textsKept.read(abs, st) : null;
  } catch {
    return null;
  }
};

/** A list entry as a name is told by: `/` between its folders, no `/` at its end. @param {string} name */
const slashed = (name) => String(name).replace(/\\/g, "/").replace(/\/+$/, "");

/** A front matter value's items, split at the commas no `{}` or `[]` holds, each unquoted. @param {string} v */
const itemsOf = (v) => {
  /** @type {string[]} */
  const out = [];
  let depth = 0;
  let at = 0;
  for (let i = 0; i <= v.length; i++) {
    const c = v[i];
    if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth = Math.max(0, depth - 1);
    else if ((c === "," && depth === 0) || i === v.length) {
      const item = v.slice(at, i).trim().replace(/^(["'])(.*)\1$/, "$2").trim();
      if (item) out.push(item);
      at = i + 1;
    }
  }
  return out;
};

/**
 * A rule file as Claude Code reads one (a listed folder's, n5): its front matter's `paths` — globs, as `- a` lines, as
 * `[a, b]` or as `a, b`, each from the folder that holds the listed folder — makes it hold only for work on a file one
 * of them matches; with none it holds always. `body`: what is told of it, its front matter left out.
 * @param {string} text @returns {{ paths: string[], body: string }}
 */
export function ruleOf(text) {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const m = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) return { paths: [], body: src };
  const lines = (m[1] || "").split(/\r?\n/).map(uncommented);
  /** @type {string[]} */
  const paths = [];
  for (let i = 0; i < lines.length; i++) {
    const kv = /^paths\s*:\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let v = kv[1].trim();
    let j = i + 1;
    // A flow list may run over lines, its bracket on the key's line or the next (as a formatter leaves a long one).
    if (!v && j < lines.length && lines[j].trim().startsWith("[")) v = lines[j++].trim();
    if (v.startsWith("[")) {
      while (!v.includes("]") && j < lines.length) v += ` ${lines[j++].trim()}`;
      paths.push(...itemsOf(v.slice(1, v.includes("]") ? v.lastIndexOf("]") : v.length)));
    } else if (v) paths.push(...itemsOf(v));
    else for (; j < lines.length && /^\s*(?:-(?:\s|$)|$)/.test(lines[j]); j++) paths.push(...itemsOf(lines[j].replace(/^\s*-\s*/, "")));
  }
  return { paths, body: src.slice(m[0].length) };
}

/** A front matter line without its comment: from a `#` after a space, or at its start, outside quotes. @param {string} line */
const uncommented = (line) => {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#" && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) return line.slice(0, i).trimEnd();
  }
  return line;
};

/** A file's text as it is told: cut at the cap, the cut said. @param {string} file @param {string} text */
const capped = (file, text) =>
  text.length > INSTRUCTIONS_FILE_CAP ? `${text.slice(0, INSTRUCTIONS_FILE_CAP)}\n…[Filament: ${file} cut at ${INSTRUCTIONS_FILE_CAP.toLocaleString()} of ${text.length.toLocaleString()} characters]` : text;

/** What two files are compared by: their text, line endings aside. @param {string} text */
const sameKey = (text) => text.replace(/\r\n/g, "\n");
/** What a pin keeps of a file's text: its hash, line endings aside. @param {string} text */
const sameOf = (text) => createHash("sha256").update(sameKey(text)).digest("hex").slice(0, 16);

/** A path as two spellings of one file compare: Windows names a file the same in any case. @param {string} p */
const keyOf = (p) => (process.platform === "win32" ? p.toLowerCase() : p);

/**
 * Where one of the person's own files is: `~` is their home folder, and a path that names no root is read from it too.
 * @param {string} p @param {string} [home]
 */
export function yourFilePath(p, home = homedir()) {
  const s = String(p).trim();
  if (s === "~") return home;
  if (/^~[\\/]/.test(s)) return join(home, s.slice(2));
  return isAbsolute(s) ? s : join(home, s);
}

/**
 * The folders whose instruction files a chat working in `root` is told from its start: each folder above it up to the
 * top of its repository — the nearest that holds `.git`, a folder or a worktree's file — outermost first, `root` last;
 * outside a repository, `root` alone. A walk to the drive's root, as Claude Code's is, would tell each of Filament's
 * worktrees, which sit inside the main checkout, the checkout's files again.
 * @param {string} root @returns {string[]}
 */
export function foldersUp(root) {
  const start = resolve(root);
  const chain = [start];
  for (let dir = start, n = 0; n < UP_LIMIT; n++) {
    if (existsSync(join(dir, ".git"))) return chain;
    const up = dirname(dir);
    if (up === dir) break;
    chain.unshift(up);
    dir = up;
  }
  return [start];
}

/**
 * The files an instruction file names to import, as Claude Code reads one: `@path` at a line's start or after a space,
 * outside code, from the file's own folder (`~/` from the person's home). Full paths, of files there are. Where
 * Markdown leaves a doubt the import is not counted — a file counted here is one Filament leaves to the agent, and one
 * told twice costs less than one lost: an indented line, a code span of any number of backticks, a fenced block (in a
 * quote too, closed only by a bare fence as long), an HTML comment.
 * @param {string} text @param {string} dir  the importing file's folder @param {string} home
 * @returns {string[]}
 */
export function importsOf(text, dir, home) {
  /** @type {string[]} */
  const out = [];
  let fence = "";
  for (const raw of text.replace(/<!--[\s\S]*?(?:-->|$)/g, " ").split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:>\s?)+/, "");
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] || "";
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length).trim()) fence = "";
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    if (/^(?: {4}|\t)/.test(raw)) continue;
    for (const m of line.replace(/(`+)[\s\S]*?\1|`+/g, " ").matchAll(/(?:^|\s)@(\S+)/g)) {
      const p = m[1];
      const abs = /^~[\\/]/.test(p) ? join(home, p.slice(2)) : resolve(dir, p);
      if (textAt(abs) != null) out.push(abs);
    }
  }
  return out;
}

/**
 * What an agent's own program reads, from the catalogue's word for its agent (core/catalogues.js `agentOwnInstructions`):
 * the files it reads in its account's folder at their full paths — none counted in another machine's agents' chat
 * (`fenced`), whose blocks tell none of the person's own files: Filament says nothing of theirs there, not even a change
 * of one (`ownPin` pins none). Claude Code reads none of them there either (its fence's `settingSources`); Codex still
 * reads its own `~/.codex/AGENTS.md` and skills, which no switch of its keeps out (x-codex-home: `codex debug
 * prompt-input` 0.163.0 shows them under every config override), as its sandbox reads the person's files anyway. Null
 * for an agent the catalogue says nothing of: it is given every file. Where the chat's instruction files are off
 * (`off`, `instructions.load`), what its session is opened still reading (the catalogue's `off`): none, its account
 * folder's alone, or — an agent with no way to start without them — all of them still.
 * @param {{ own: import("../../core/catalogues.js").OwnInstructions, folder: string | null } | null} of
 * @param {{ home?: string, fenced?: boolean, off?: boolean }} [o]
 * @returns {OwnReads | null}
 */
export function ownReads(of, { home = homedir(), fenced = false, off = false } = {}) {
  if (!of) return null;
  const keeps = off ? of.own.off : undefined;
  const at = keeps === "none" ? undefined : of.own.home;
  const folder = at && !fenced ? of.folder || yourFilePath(at.folder, home) : null;
  const project = !keeps;
  return {
    files: project ? [...of.own.files] : [],
    up: project ? [...(of.own.up || [])] : [],
    below: project ? [...(of.own.below || [])] : [],
    home: folder && at ? at.files.map((f) => join(folder, f)) : [],
    imports: keeps !== "none" && of.own.imports === true,
    again: [...(of.own.again || [])],
  };
}

/** Whether a path is `dir` or inside it. @param {string} dir @param {string} abs */
const inside = (dir, abs) => {
  const r = relative(dir, abs);
  return !r.startsWith("..") && !isAbsolute(r);
};

/**
 * What a coding agent's own program reads of the instruction files working in `root`, as they stand now: each file
 * there is, by its full path (`keyOf`), with the name it is told by and its text's hash — its account folder's, the
 * names it reads in the folders of the walk (`up` above the chat's), and the files those import, where it imports.
 * @param {OwnReads} own @param {string} root @param {string} [home]
 * @returns {import("../../adapters/agents/context.js").OwnPin}
 */
export function ownPin(own, root, home = homedir()) {
  const chain = root ? foldersUp(root) : [root];
  /** A file of the agent's own by a name: from the chat's folder where it is in the walk's top, else from the person's home. @param {string} abs */
  const nameOf = (abs) => (inside(chain[0] || resolve("."), abs) || !inside(home, abs) ? relative(root ? resolve(root) : resolve("."), abs) : `~/${relative(home, abs)}`).split(sep).join("/");
  /** @type {import("../../adapters/agents/context.js").OwnPin} */
  const pin = {};
  /** The paths looked at, there or not. */
  const looked = new Set();
  /** @type {[string, string][]} */
  let wave = [...own.home.map((abs) => /** @type {[string, string]} */ ([abs, nameOf(abs)]))];
  for (const [i, folder] of chain.entries()) {
    const up = chain.length - 1 - i;
    for (const file of up ? own.up : own.files) {
      try {
        const abs = resolveInside(folder, file);
        // A folder it reads (Claude Code's `.claude/rules`) is each of its files, as the block lists them (`markdownUnder`).
        const rels = markdownUnder(abs);
        if (rels) for (const r of rels) wave.push([join(abs, ...r.split("/")), walkedName(up, `${slashed(file)}/${r}`)]);
        else wave.push([abs, walkedName(up, file)]);
      } catch {}
    }
  }
  // Claude Code asks before it imports a file outside the folder it works in, and over ACP nobody answers: only those
  // inside it are counted as read.
  const work = resolve(root || ".");
  for (let hop = 0; wave.length; hop++) {
    /** @type {[string, string][]} */
    const next = [];
    for (const [abs, file] of wave) {
      if (looked.has(keyOf(abs))) continue;
      looked.add(keyOf(abs));
      const text = textAt(abs);
      if (text == null) continue;
      pin[keyOf(abs)] = { file, hash: sameOf(text) };
      if (own.imports && hop < IMPORT_HOPS) for (const p of importsOf(text, dirname(abs), home)) if (inside(work, p)) next.push([p, nameOf(p)]);
    }
    wave = next;
  }
  return pin;
}

/** A file of the walk by the name it is told by: from the folder `up` folders above the chat's. @param {number} up @param {string} file */
const walkedName = (up, file) => (up ? `${"../".repeat(up)}${file}` : file);

/**
 * @param {any} doc  the effective settings document
 * @param {string} root  the working folder
 * @param {{ extra?: string[], home?: string, kept?: InstructionsBlock["read"] | null, own?: OwnReads | null, pinned?: import("../../adapters/agents/context.js").OwnPin | null }} [o]
 *   `extra`: more sections to ride the block (skills), already formatted; `home`: the folder `~` names in the person's
 *   own paths; `kept`: the files as a chat's prompt was written with them (`read`), told as they were — a file the chat
 *   did not look for is read from disk; `own`: what a coding agent's own program reads, left to it (`theirs`) — and a
 *   file of the chat's that holds what one of those holds is told as the same (`same`); `pinned`: what it read as it
 *   last read them (`ownPin`), in place of what it would read now — a file of the chat's it read that changed since is
 *   told as it reads now (`changed`)
 * @returns {InstructionsBlock}
 */
export function instructionsBlock(doc, root, { extra = [], home = homedir(), kept = null, own = null, pinned = null } = {}) {
  const { files: names, userFiles } = instructionFiles(doc);
  /** @type {InstructionsBlock["read"]} */
  const read = {};
  /** A file's text, as the chat keeps it or from disk, recorded as read. @param {string} abs @param {string} file */
  const at = (abs, file) => {
    const text = kept && Object.hasOwn(kept, abs) ? kept[abs].text : textAt(abs);
    read[abs] = { file, text };
    return text;
  };
  /**
   * A listed folder's files (`markdownUnder`), each by its full path and the name it is told by: as the chat kept the folder
   * where it looked there — a file put there since moves no byte of the prompt, and is said on a message
   * (`instructionsChanged`) —, else from disk; recorded as looked at, its files' paths in order. Null where it is no
   * folder, or the chat kept a file there. @param {string} abs @param {string} file  the name it is told by
   * @returns {{ abs: string, file: string }[] | null}
   */
  const listed = (abs, file) => {
    const mark = kept && Object.hasOwn(kept, abs) ? kept[abs] : null;
    /** @type {string[] | null} */
    let rels = null;
    if (!mark) rels = markdownUnder(abs);
    else if (mark.folder) rels = mark.text ? mark.text.split("\n") : [];
    // Nothing was there as the chat looked: a folder made since is one it saw empty, each file in it said as it
    // appears (`instructionsChanged`; the n5 review, sa_b6ff1a32).
    else if (mark.text == null) rels = markdownUnder(abs) ? [] : null;
    if (!rels) return null;
    read[abs] = { file, text: rels.join("\n"), folder: true };
    return rels.map((r) => ({ abs: join(abs, ...r.split("/")), file: `${file}/${r}` }));
  };
  /** @type {InstructionsBlock["files"]} */
  const found = [];
  /** @type {string[]} */
  const yoursMissing = [];
  /** @type {InstructionsBlock["same"]} */
  const same = [];
  /** What each text told was told as, by its hash (`sameOf`). @type {Map<string, string>} */
  const told = new Map();
  /** @type {InstructionsSection[]} */
  const parted = [];
  /**
   * A file's section, or null where a file told before it holds the same.
   * @param {string} file @param {string} text @param {"yours" | "above"} [from]
   */
  const section = (file, text, from) => {
    const was = told.get(sameOf(text));
    if (was !== undefined) {
      same.push({ file, as: was });
      return null;
    }
    told.set(sameOf(text), file);
    found.push({ file, chars: text.length, truncated: text.length > INSTRUCTIONS_FILE_CAP, ...(from ? { from } : {}) });
    const body = capped(file, text).trimEnd();
    parted.push({ kind: from === "yours" ? "yours" : "project", file, text: body });
    return `## ${file}\n${body}`;
  };
  const chain = root ? foldersUp(root) : [root];
  // What the agent's own program read (`own`): as it read them (`pinned`), else as they stand now. What it read is the
  // text a file of the chat's would be told as the same of.
  const pin = own ? ownPin(own, root, home) : null;
  const held = own ? (pinned ?? pin) : null;
  for (const r of Object.values(held || {})) if (!told.has(r.hash)) told.set(r.hash, r.file);
  /** @type {string[]} */
  const left = [];
  /** @type {InstructionsBlock["changed"]} */
  const changed = [];
  /** The paths said changed. */
  const saidChanged = new Set();
  /**
   * A file of the chat's that the agent read itself, by the name it is told by: whether it is there now — left to it —,
   * and, where it changed since it was read, how it reads now. False for a file it did not read.
   * @param {string} abs @param {string} file
   */
  const theirs = (abs, file) => {
    const was = held?.[keyOf(abs)];
    if (!was) return false;
    const text = textAt(abs);
    if ((text == null || sameOf(text) !== was.hash) && !saidChanged.has(keyOf(abs))) {
      saidChanged.add(keyOf(abs));
      changed.push({ file, text: text == null ? null : capped(file, text).trimEnd() });
    }
    if (text != null) left.push(file);
    return true;
  };
  /**
   * A listed folder's rules that hold always, each a section; one whose front matter names the files it holds for is
   * told as the work reaches one (`folderInstructions`), and those the agent reads itself are left to it.
   * @param {{ abs: string, file: string }[]} rules @param {"yours" | "above"} [from]
   */
  const ruleSections = (rules, from) => {
    /** @type {string[]} */
    const out = [];
    for (const r of rules) {
      if (theirs(r.abs, r.file)) continue;
      const text = at(r.abs, r.file);
      if (text == null) continue;
      const rule = ruleOf(text);
      if (rule.paths.length || !rule.body.trim()) continue;
      const s = section(r.file, rule.body, from);
      if (s) out.push(s);
    }
    return out;
  };
  /** @type {string[]} */
  const yours = [];
  for (const file of userFiles) {
    const abs = yourFilePath(file, home);
    const rules = listed(abs, slashed(file));
    if (rules) {
      yours.push(...ruleSections(rules, "yours"));
      continue;
    }
    if (theirs(abs, file)) {
      if (textAt(abs) == null) yoursMissing.push(file);
      continue;
    }
    const text = at(abs, file);
    if (text == null) yoursMissing.push(file);
    else {
      const s = section(file, text, "yours");
      if (s) yours.push(s);
    }
  }
  /** @type {string[]} */
  const sections = [];
  /** The names found in some folder of the walk. */
  const seen = new Set();
  for (const [i, folder] of chain.entries()) {
    const up = chain.length - 1 - i;
    for (const file of names) {
      let text = null;
      try {
        const abs = resolveInside(folder, file);
        const rules = listed(abs, walkedName(up, slashed(file)));
        if (rules) {
          seen.add(file);
          sections.push(...ruleSections(rules, up ? "above" : undefined));
          continue;
        }
        if (theirs(abs, walkedName(up, file))) {
          if (textAt(abs) != null) seen.add(file);
          continue;
        }
        text = at(abs, walkedName(up, file));
      } catch {}
      if (text == null) continue;
      seen.add(file);
      const s = up ? section(walkedName(up, file), text, "above") : section(file, text);
      if (s) sections.push(s);
    }
  }
  const missing = names.filter((f) => !seen.has(f));
  const session = typeof doc?.instructions?.session === "string" ? doc.instructions.session.trim() : "";
  const sessionText = session.length > INSTRUCTIONS_SESSION_CAP ? `${session.slice(0, INSTRUCTIONS_SESSION_CAP)}\n…[Filament: cut at ${INSTRUCTIONS_SESSION_CAP.toLocaleString()} characters]` : session;
  if (session) parted.push({ kind: "session", file: "", text: sessionText });
  const parts = [];
  if (yours.length) parts.push(`${INSTRUCTIONS_HEADS.yours}\n${yours.join("\n\n")}`);
  if (sections.length) parts.push(`${INSTRUCTIONS_HEADS.project}\n${sections.join("\n\n")}`);
  if (session) parts.push(`${INSTRUCTIONS_HEADS.session}\n${sessionText}`);
  for (const x of extra) if (x && String(x).trim()) parts.push(String(x).trim());
  const text = parts.join("\n\n");
  // Switched off, what its program still reads is all of what it reads, the chat's list told nothing (`ownReads`).
  const still = doc?.instructions?.load === false ? Object.values(held || {}).map((r) => r.file) : left;
  return { text, files: found, missing, yoursMissing, same, theirs: [...new Set(still)], sections: parted, sessionChars: session.length, hash: text ? createHash("sha256").update(text).digest("hex").slice(0, 12) : null, read, pin, changed };
}

/**
 * The instruction files that changed since a chat's prompt was written with them (`kept`, as `read` gave it), each as a
 * note for the person's next message — the prompt keeps their old text until the chat's next compaction, so what the
 * provider caches holds (the owner's of 11-07) —, said once a text: `told` holds the texts said, by path, as hashes.
 * One told of and then back as the prompt has it is said so, once: what was told of it since no longer holds.
 * @param {InstructionsBlock["read"]} kept @param {InstructionsBlock["read"]} now  the same files read from disk
 * @param {Record<string, string>} told
 * @returns {{ path: string, hash: string, text: string }[]}
 */
export function instructionsChanged(kept, now, told) {
  /** @type {{ path: string, hash: string, text: string }[]} */
  const out = [];
  /** A text's hash; none — a file gone, or a rule no prompt holds — is told apart from an empty file. @param {string | null} text */
  const hashOf = (text) => (text == null ? "gone" : createHash("sha256").update(text).digest("hex").slice(0, 12));
  // Each path as two spellings of one file compare (`keyOf`): a file renamed in case alone, or listed so, is the same
  // file on Windows.
  /** @template T @param {Record<string, T>} o @returns {Map<string, T>} */
  const byKey = (o) => new Map(Object.entries(o).map(([p, v]) => [keyOf(p), v]));
  const keptAt = byKey(kept);
  const nowAt = byKey(now);
  const toldAt = byKey(told);
  // A listed folder's mark is no file — nor is a place the chat found nothing that holds a folder now —: what it holds
  // that the chat did not look at, a rule put there since, is one that appeared (n5); one said so and gone since is
  // said gone (`told`).
  const dirs = Object.keys(kept).filter((p) => kept[p].folder || (kept[p].text == null && nowAt.get(keyOf(p))?.folder));
  /** @param {string} p */
  const dirOf = (p) => dirs.find((d) => keyOf(p).startsWith(`${keyOf(d)}${sep}`)) ?? null;
  /** @type {[string, { file: string, text: string | null }][]} */
  const files = Object.entries(kept).filter(([p]) => !dirs.includes(p));
  for (const [p, r] of Object.entries(now)) if (!r.folder && !keptAt.has(keyOf(p)) && dirOf(p)) files.push([p, { file: r.file, text: null }]);
  for (const p of Object.keys(told)) {
    const d = !keptAt.has(keyOf(p)) && !nowAt.has(keyOf(p)) ? dirOf(p) : null;
    if (d) files.push([p, { file: `${slashed(kept[d].file)}/${relative(d, p).split(sep).join("/")}`, text: null }]);
  }
  // A rule is in the prompt by its body, and only one that holds always: one that holds for the files it names is told
  // as the work reaches one, as it reads then (`folderInstructions`).
  /** @param {string | null} t */
  const always = (t) => {
    const rule = t == null ? null : ruleOf(t);
    return rule && !rule.paths.length ? rule.body : null;
  };
  for (const [path, r] of files) {
    const rule = !!dirOf(path);
    const nowText = nowAt.get(keyOf(path))?.text ?? null;
    const was = rule ? always(r.text) : r.text;
    const is = rule ? always(nowText) : nowText;
    const toldOf = toldAt.get(keyOf(path));
    if (is === was || (is != null && was != null && sameKey(is) === sameKey(was))) {
      const back = hashOf(was);
      if (toldOf && toldOf !== back)
        out.push({ path, hash: back, text: was == null ? `[Filament: ${r.file} is gone again, as it was when this chat's instructions were written: what was said of it since no longer holds.]` : `[Filament: ${r.file} reads again as this chat's instructions have it: what was said of it since no longer holds.]` });
      continue;
    }
    const hash = hashOf(is);
    if (toldOf === hash) continue;
    // A rule whose front matter now names the files it holds for, or names them no more: said in its own words.
    if (rule && r.text != null && nowText != null && (was == null) !== (is == null)) {
      out.push({
        path,
        hash,
        text:
          is == null
            ? `[Filament: ${r.file} changed since this chat's instructions were written: it now holds only for the files that match ${ruleOf(nowText).paths.join(", ")}, and is told as your work first reaches one; what it said for every file no longer holds.]`
            : `[Filament: ${r.file} changed since this chat's instructions were written: it held only for the files it named, and now holds for every file. The chat's instructions keep no text of it until the chat's next compaction, and this is what holds now.\n\n${capped(r.file, is).trimEnd()}\n]`,
      });
      continue;
    }
    const said = was == null ? "appeared" : "changed";
    const head = `[Filament: ${r.file} ${said} since this chat's instructions were written; they keep ${was == null ? "no text of it" : "its old text"} until the chat's next compaction, and this is what holds now.`;
    const body = is == null ? " It is gone: what it said no longer holds.]" : `${was == null ? "" : " It reads now:"}\n\n${capped(r.file, is).trimEnd()}\n]`;
    out.push({ path, hash, text: `${head}${body}` });
  }
  return out;
}

/**
 * Where each of the person's own files stands, for the settings row's lines — found, with its size, or not there — and
 * Claude Code's own file, offered where this computer has one. Sizes only: nothing of what a file says.
 * @param {unknown} paths @param {string} [home]
 * @returns {{ files: { path: string, found: boolean, chars?: number }[], offer: { path: string, chars: number } | null }}
 */
export function yourFilesCheck(paths, home = homedir()) {
  /** @param {string} p */
  const look = (p) => {
    const text = textAt(yourFilePath(p, home));
    return text == null ? { path: p, found: false } : { path: p, found: true, chars: text.length };
  };
  const claude = look("~/.claude/CLAUDE.md");
  return { files: pathsOf(paths).map(look), offer: claude.found ? { path: claude.path, chars: claude.chars || 0 } : null };
}

/** The line a folder's file is told under — what the conversation is searched for, so it is told once while it holds it. @param {string} file */
export const folderNoteHead = (file) => `<folder-instructions file="${file}">`;

/**
 * A file's words as its note tells them: a `folder-instructions` tag among them is written as text (`&lt;`), as memory's
 * blocks write a Filament tag (brain.js `memoryBlock`), so none ends its note early, nor reads as another file told.
 * @param {string} text
 */
const asNoteText = (text) => text.replace(/<(\s*\/?\s*folder-instructions)/gi, "&lt;$1");

/**
 * A file told as the work reached it (`folderInstructions`): `holds`, the folder below the chat's whose file it is;
 * `paths`, for a rule that holds for the files it names, its globs.
 * @typedef {{ file: string, as: string, how: "read" | "edit" | "write", chars: number, truncated: boolean, text: string, holds?: string, paths?: string[] }} FolderTold
 */

const DID = Object.freeze({ read: "read", edit: "edited", write: "wrote" });

/**
 * The instruction files of the folders below the chat's own that a round worked in (the Designer's answer of 10-27, as
 * Claude Code reads a subfolder's CLAUDE.md): for each file the round read, edited or wrote — a search's hit or a
 * command's is no work there — each folder between the chat's folder and the file's, outermost first, its
 * `instructions.files` (a listed folder's rules that hold always among them), each told once while the conversation
 * holds it (`told`: a compaction that drops the note makes it untold again). Then the rules that hold for that file
 * alone (`ruleOf`'s paths, n5), as Claude Code reads them: of the listed folders in each folder of the walk
 * (`foldersUp`), in those between, and of the person's own (`userFiles`), each matched from the folder that holds the
 * listed one — the person's from the chat's — but the ones the agent's own program reads in the chat's folder
 * (`theirs`). A file the round read itself is not told again; one the same as another of its folder is told once; past
 * FOLDER_NOTES_CAP a file is named, to be told when the agent next works there.
 * @param {string} root  the chat's folder
 * @param {string[]} names  the instruction files' names, as `instructions.files` lists them
 * @param {{ path: string, how: "read" | "edit" | "write" }[]} worked  the round's calls in order, each path as given
 * @param {{ has: (head: string) => boolean, add: (head: string) => void }} told  the heads the conversation holds
 * @param {{ redact?: (s: string) => string, userFiles?: unknown, home?: string, theirs?: readonly string[] }} [o]  `redact`:
 *   what a file's text passes through, as a read's does; `userFiles`: the person's own, as `instructions.userFiles`
 *   lists them; `theirs`: the names the agent's own program reads in the chat's folder
 * @returns {{ text: string, told: FolderTold[], left: string[] }}
 */
export function folderInstructions(root, names, worked, told, { redact = (s) => s, userFiles = [], home = homedir(), theirs = [] } = {}) {
  /** @type {FolderTold[]} */
  const out = [];
  /** @type {string[]} */
  const left = [];
  const yours = pathsOf(userFiles);
  if (!root || (!names.length && !yours.length) || !worked.length) return { text: "", told: out, left };
  const top = resolve(root);
  const readHere = new Set(worked.filter((w) => w.how === "read").map((w) => keyOf(resolve(top, w.path))));
  const looked = new Set();
  let room = FOLDER_NOTES_CAP;
  /** @param {string} file */
  const leave = (file) => void (left.includes(file) || left.push(file));
  /** @typedef {{ base: string, abs: string, file: string }} Listed  a listed folder: the folder its rules' globs are read from, its path, the name it is told by */
  /** The listed folders whose rules hold for any file of the chat's folder: the walk's, and the person's own. @type {Listed[]} */
  const above = foldersUp(top).flatMap((folder, i, walk) => {
    const up = walk.length - 1 - i;
    return names.flatMap((name) => {
      if (!up && theirs.some((t) => slashed(t) === slashed(name))) return [];
      try {
        return [{ base: folder, abs: resolveInside(folder, name), file: walkedName(up, slashed(name)) }];
      } catch {
        return [];
      }
    });
  });
  for (const f of yours) above.push({ base: top, abs: yourFilePath(f, home), file: slashed(f) });
  /** Each listed folder's rules that hold for the files they name, by its path. @type {Map<string, { abs: string, file: string, paths: string[], res: RegExp[], text: string }[]>} */
  const scoped = new Map();
  /** @param {string} abs  the listed folder @param {string} file  the name it is told by */
  const scopedIn = (abs, file) => {
    const had = scoped.get(keyOf(abs));
    if (had) return had;
    /** @type {{ abs: string, file: string, paths: string[], res: RegExp[], text: string }[]} */
    const got = [];
    for (const r of markdownUnder(abs) || []) {
      const at = join(abs, ...r.split("/"));
      const text = textAt(at);
      const rule = text == null ? null : ruleOf(text);
      if (rule?.paths.length && rule.body.trim()) got.push({ abs: at, file: `${file}/${r}`, paths: rule.paths, res: rule.paths.map(globToRegExp), text: rule.body });
    }
    scoped.set(keyOf(abs), got);
    return got;
  };
  for (const w of worked) {
    const path = resolve(top, w.path);
    const rel = relative(top, path);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
    const as = rel.split(sep).join("/");
    const steps = rel.split(sep).slice(0, -1);
    /** The listed folders of the folders between, for the rules below. @type {Listed[]} */
    const between = [];
    for (let i = 1; i <= steps.length; i++) {
      const folder = steps.slice(0, i).join("/");
      const dir = join(top, ...steps.slice(0, i));
      for (const name of names) {
        try {
          between.push({ base: dir, abs: resolveInside(dir, name), file: `${folder}/${slashed(name)}` });
        } catch {}
      }
      if (looked.has(keyOf(folder))) continue;
      looked.add(keyOf(folder));
      /** @type {{ file: string, abs: string, head: string, rule?: true }[]} */
      const here = [];
      for (const name of names) {
        try {
          const abs = resolveInside(dir, name);
          const rels = markdownUnder(abs);
          if (rels) for (const r of rels) here.push({ file: `${folder}/${slashed(name)}/${r}`, abs: join(abs, ...r.split("/")), head: folderNoteHead(`${folder}/${slashed(name)}/${r}`), rule: true });
          else if (existsSync(abs)) here.push({ file: `${folder}/${slashed(name)}`, abs, head: folderNoteHead(`${folder}/${slashed(name)}`) });
        } catch {}
      }
      if (!here.length || here.every((f) => told.has(f.head))) continue;
      /** The texts of this folder told or held already. */
      const texts = new Set();
      for (const f of here) {
        const whole = textAt(f.abs);
        const rule = f.rule && whole != null ? ruleOf(whole) : null;
        // A rule that names the files it holds for is told below, as the work reaches one.
        if (rule?.paths.length) continue;
        const text = rule ? rule.body : whole;
        if (text == null || (rule && !text.trim())) continue;
        if (told.has(f.head) || readHere.has(keyOf(f.abs))) {
          texts.add(sameKey(text));
          continue;
        }
        if (texts.has(sameKey(text))) {
          told.add(f.head);
          continue;
        }
        const body = capped(f.file, redact(text));
        if (body.length > room) {
          leave(f.file);
          continue;
        }
        room -= body.length;
        texts.add(sameKey(text));
        told.add(f.head);
        out.push({ file: f.file, as, how: w.how, chars: text.length, truncated: text.length > INSTRUCTIONS_FILE_CAP, text: body, holds: folder });
      }
    }
    for (const l of [...above, ...between]) {
      const from = relative(l.base, path).split(sep).join("/");
      if (!from || from.startsWith("../") || isAbsolute(from)) continue;
      for (const r of scopedIn(l.abs, l.file)) {
        const head = folderNoteHead(r.file);
        if (told.has(head) || readHere.has(keyOf(r.abs)) || !r.res.some((re) => re.test(from))) continue;
        const body = capped(r.file, redact(r.text));
        if (body.length > room) {
          leave(r.file);
          continue;
        }
        room -= body.length;
        told.add(head);
        out.push({ file: r.file, as, how: w.how, chars: r.text.length, truncated: r.text.length > INSTRUCTIONS_FILE_CAP, text: body, paths: r.paths });
      }
    }
  }
  const notes = out.map(
    (t) =>
      `${folderNoteHead(t.file)}\nTold as you ${DID[t.how]} ${t.as}: ${t.paths ? `this rule holds for your work on the files that match ${t.paths.join(", ")}` : `these hold for your work in ${t.holds} and the folders below it`}, beside the project's instructions.\n\n${asNoteText(t.text.trimEnd())}\n</folder-instructions>`,
  );
  if (left.length) notes.push(`The folders you worked in also hold ${left.join(", ")}, not told here for room: read ${left.length === 1 ? "it" : "them"} before you change files there.`);
  return { text: notes.join("\n\n"), told: out, left };
}

// @ts-check
// A Codex item as the call Filament draws for it: a command, a file change, an MCP tool, a web search, an image.
// Pure, and read twice: by the bridge as Codex reports a turn it runs (adapters/agents/codex/items.js), and by the
// import as it reads a chat Codex kept on disk (services/memory/import/codex.js) — so a chat brought in shows the
// cards a chat run here shows. An item is in the app-server's shape: `{ type, id, … }`, camelCase.

/**
 * One file change as the loop's call the session's switch judges, and its card shows (HarnessV3-ACP, AC3's drive D5):
 * a new file's text to write, a deletion, or an update's own patch. @param {any} change
 */
export function changeInput(change) {
  const path = String(change?.kind?.move_path || change?.path || "");
  const kind = String(change?.kind?.type || "update");
  if (kind === "add") return { path, content: String(change?.diff ?? "") };
  if (kind === "delete") return { path, deleted: true };
  return { path, patch: String(change?.diff ?? "") };
}

/** What Codex's wording leaves outside quotes: the characters no shell reads more into. */
const PLAIN_WORD = /[A-Za-z0-9_+\-./:@\],=%^]/;

/** Read Codex's shell-quoted argv. Return null for unknown syntax.
 * @param {string} command @returns {string[] | null} */
export function argvOf(command) {
  /** @type {string[]} */
  const out = [];
  /** @type {string | null} */
  let w = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === " ") {
      if (w !== null) out.push(w);
      w = null;
    } else if (c === "'") {
      const j = command.indexOf("'", i + 1);
      if (j < 0) return null;
      w = (w ?? "") + command.slice(i + 1, j);
      i = j;
    } else if (c === '"') {
      let j = i + 1;
      let inner = "";
      for (; j < command.length && command[j] !== '"'; j++) {
        if (command[j] === "\\" && /["\\$`]/.test(command[j + 1] ?? "")) j++;
        inner += command[j];
      }
      if (j >= command.length) return null;
      w = (w ?? "") + inner;
      i = j;
    } else if (PLAIN_WORD.test(c)) w = (w ?? "") + c;
    else return null;
  }
  if (w !== null) out.push(w);
  return out;
}

/** PowerShell's own switches Codex may put before its script: the bare ones, and the one that takes a value. */
const PS_BARE = new Set(["-noprofile", "-nop", "-nologo", "-nol", "-noninteractive", "-noni"]);
const PS_VALUED = new Set(["-executionpolicy", "-ep", "-ex"]);

/** Only unwrap complete PowerShell -Command invocations with known switches.
 * @param {string} command @returns {{ program: string, script: string } | null} */
export function powershellCommand(command) {
  const argv = argvOf(String(command ?? ""));
  if (!argv || argv.length < 3 || !/^(powershell|pwsh)(\.exe)?$/i.test(argv[0].split(/[\\/]/).pop() || "")) return null;
  for (let k = 1; k < argv.length; k++) {
    const word = argv[k].toLowerCase();
    if (word === "-command" || word === "-c") {
      const script = argv.slice(k + 1).join(" ");
      return script.trim() && script.trim() !== "-" ? { program: argv[0], script } : null;
    }
    if (PS_VALUED.has(word)) k++;
    else if (!PS_BARE.has(word)) return null;
  }
  return null;
}

/** @param {any} item */
export function commandNote(item) {
  if (item.status === "declined") return "declined";
  if (item.status === "cancelled" || item.status === "interrupted") return "stopped";
  const output = item.aggregatedOutput;
  if (item.exitCode !== 1 || !["failed", "completed"].includes(item.status) || typeof output !== "string" ||
      output.length > 32768 || item.stderr || item.error || item.commandActions?.length > 1) return;

  const command = String(item.command || "");
  const ps = powershellCommand(command);
  const argv = ps ? null : argvOf(command);
  const bash = argv?.length === 3 && /^(?:\/(?:usr\/)?bin\/)?bash$/.test(argv[0]) && ["-c", "-lc"].includes(argv[1]);
  const script = ps?.script ?? (bash ? argv[2] : command);
  if (/[\r\n$\x60]/.test(script)) return;
  const limit = ps && /\|\s*Select-Object\s+-First\s+([1-9]\d*)\s*$/i.exec(script);
  const words = argvOf(limit ? script.slice(0, limit.index) : script);
  if (!words || words.length < 2 || !/^(?:\/(?:usr\/)?bin\/)?rg(?:\.exe)?$/.test(words[0])) return;
  if (words.some((w) => /^(?:-[^-]*v|--(?:invert-match|no-messages|files|files-without-match|type-list|pre|help|version)(?:=|$))/.test(w))) return;
  if (!limit) return output === "" ? "no-match" : undefined;

  // PowerShell can stop a native search early. Count only numbered matches, never diagnostic lines.
  if (!words.includes("-n") && !words.includes("--line-number")) return;
  const lines = output.replace(/\r?\n$/, "").split(/\r?\n/);
  if (lines.length === Number(limit[1]) && lines.every((s) => !/^rg:/i.test(s) && /^(?:[^:\r\n]+:)?\d+:/.test(s))) return "limited";
}

/**
 * A command's card. Codex reads each command for what it does (`commandActions`): one that only reads a file, lists
 * a folder or searches reads as that call, as Codex's own app shows it; anything else is a command. Each carries the
 * folder Codex ran it in (`cwd`), which says where the agent works (HarnessV4_Git_Plan GW-D68).
 * @param {any} item
 * @returns {{ toolName: string, kind: string, title: string, rawInput: Record<string, unknown>, locations?: { path: string }[] }}
 */
export function commandCall(item) {
  const command = String(item?.command ?? "");
  const actions = Array.isArray(item?.commandActions) ? item.commandActions : [];
  const only = actions.length === 1 ? actions[0] : null;
  const ran = typeof item?.cwd === "string" && item.cwd ? { cwd: item.cwd } : {};
  if (only?.type === "read" && only.path)
    return { toolName: "read", kind: "read", title: `Read ${only.path}`, rawInput: { file_path: String(only.path), ...ran }, locations: [{ path: String(only.path) }] };
  if (only?.type === "listFiles")
    return { toolName: "ls", kind: "read", title: `List ${only.path || "."}`, rawInput: { pattern: String(only.path || "."), ...ran } };
  if (only?.type === "search" && only.query)
    return { toolName: "grep", kind: "search", title: `Search ${only.query}`, rawInput: { pattern: String(only.query), ...(only.path ? { path: String(only.path) } : {}), ...ran } };
  return { toolName: "bash", kind: "execute", title: command, rawInput: { command, ...ran } };
}

/**
 * A file change's card: a new file is written, a deleted one deleted, any other change (a move too) an edit of the file
 * it leaves. @param {any} change
 * @returns {{ toolName: string, kind: string, title: string, rawInput: Record<string, unknown>, locations?: { path: string }[] }}
 */
export function fileCall(change) {
  const path = String(change?.kind?.move_path || change?.path || "");
  const kind = String(change?.kind?.type || "update");
  if (kind === "add") return { toolName: "write", kind: "edit", title: `Write ${path}`, rawInput: { file_path: path } };
  if (kind === "delete") return { toolName: "", kind: "delete", title: "Delete", rawInput: {}, locations: [{ path }] };
  return { toolName: "edit", kind: "edit", title: `Edit ${path}`, rawInput: { file_path: path } };
}

/**
 * A call's card for the items that are one call: an MCP tool, a dynamic tool, a web search, an image looked at or
 * made, a pause. Null for an item that is no call.
 * @param {any} item
 * @returns {{ toolName: string, kind: string, title: string, rawInput: any, locations?: { path: string }[] } | null}
 */
export function itemCall(item) {
  switch (item?.type) {
    case "mcpToolCall":
      return { toolName: `mcp__${item.server}__${item.tool}`, kind: item.readOnlyHint ? "read" : "other", title: String(item.tool || "tool"), rawInput: item.arguments ?? {} };
    case "dynamicToolCall":
      return { toolName: String(item.tool || "tool"), kind: "other", title: String(item.tool || "tool"), rawInput: item.arguments ?? {} };
    case "webSearch": {
      const query = String(item.query || item.action?.query || item.action?.url || "");
      return { toolName: "web_search", kind: "fetch", title: `Search the web: ${query}`, rawInput: { query } };
    }
    case "imageView":
      return { toolName: "read", kind: "read", title: `Read ${item.path}`, rawInput: { file_path: String(item.path || "") }, locations: [{ path: String(item.path || "") }] };
    case "imageGeneration":
      return { toolName: "image_generation", kind: "other", title: "Generate an image", rawInput: { prompt: String(item.revisedPrompt || "") } };
    case "sleep":
      return { toolName: "", kind: "other", title: `Wait ${Math.round((Number(item.durationMs) || 0) / 1000)} s`, rawInput: {} };
    default:
      return null;
  }
}

/**
 * The files an `apply_patch` call's patch changes, by its headers (`*** Add File: <path>`, `*** Update File: <path>`
 * with a `*** Move to: <path>` after it where it moves, `*** Delete File: <path>`), in the shape of a file change's
 * changes (`fileCall`). @param {string} patch
 * @returns {{ path: string, kind: { type: "add" | "update" | "delete", move_path?: string } }[]}
 */
export function patchChanges(patch) {
  return patchFiles(patch).map(({ path, kind }) => ({ path, kind }));
}

/**
 * One file of a patch as `readPatch` reads it: its path as the patch names it, what it does (`kind`, a file change's),
 * a new file's text (`content`), an update's hunks (`PatchHunk`), and the patch's own lines of the file (`section`),
 * its header first.
 * @typedef {{ path: string, kind: { type: "add" | "update" | "delete", move_path?: string }, content?: string,
 *   hunks?: PatchHunk[], section: string[] }} PatchFile
 */
/**
 * One hunk of an update: the text it replaces and the text it leaves (`old`: its context and `-` lines; `new`: its
 * context and `+` lines), those lines apart (`oldLines`, `newLines`: a hunk that replaces one empty line and one that
 * only adds both replace ""), the line it is sought after (`anchor`: its `@@ <line>`, null for a bare `@@` or none),
 * whether it holds at the file's end (`eof`: `*** End of File`), and its own lines in the patch (`lines`).
 * @typedef {{ old: string, new: string, oldLines: string[], newLines: string[], anchor: string | null, eof: boolean, lines: string[] }} PatchHunk
 */

/** Rust's whitespace (`char::is_whitespace`, Unicode's White_Space), which codex-rs trims patch lines of: JS's own trim takes U+FEFF and leaves U+0085. */
const RUST_SPACE = "\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const RUST_TRIM = new RegExp(`^[${RUST_SPACE}]+|[${RUST_SPACE}]+$`, "g");
const RUST_TRIM_END = new RegExp(`[${RUST_SPACE}]+$`);
/** A line trimmed as Rust's `str::trim` trims it. @param {string} s */
const rustTrim = (s) => s.replace(RUST_TRIM, "");
/** And as its `trim_end`. @param {string} s */
const rustTrimEnd = (s) => s.replace(RUST_TRIM_END, "");

const PATCH_BEGIN = "*** Begin Patch";
const PATCH_END = "*** End Patch";
const PATCH_ENVIRONMENT = "*** Environment ID:";
const PATCH_ADD = "*** Add File: ";
const PATCH_DELETE = "*** Delete File: ";
const PATCH_UPDATE = "*** Update File: ";
const PATCH_MOVE = "*** Move to: ";
const PATCH_EOF = "*** End of File";

/**
 * An `apply_patch` call's patch read as Codex reads it (codex-rs apply-patch parser.rs and streaming_parser.rs at
 * rust-v0.163.0, the lenient mode it runs in): the text trimmed, a heredoc around it (`<<'EOF'` … `EOF`) taken off,
 * `*** Begin Patch`, an `*** Environment ID:` line where it names one, each file (`PatchFile`), `*** End Patch`. A
 * header matches on its line trimmed — inside an update on its line's end trimmed alone, so a context line that reads as
 * one stays a context line. Null for a patch Codex refuses whole, which changes nothing: no begin or end where they go,
 * a line no file takes, an update with no hunk or a hunk with no line, words after its end.
 * @param {string} patch @returns {{ files: PatchFile[], environment: string | null } | null}
 */
export function readPatch(patch) {
  // Rust's `lines` takes one CR off each line; its streaming parser takes another off each but the last.
  const all = rustTrim(String(patch ?? "")).split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  const bounded = (/** @type {string[]} */ ls) => ls.length > 0 && rustTrim(ls[0]) === PATCH_BEGIN && rustTrim(/** @type {string} */ (ls.at(-1))) === PATCH_END;
  const heredoc = all.length >= 4 && ["<<EOF", "<<'EOF'", '<<"EOF"'].includes(all[0]) && /** @type {string} */ (all.at(-1)).endsWith("EOF");
  const lines = bounded(all) ? all : heredoc && bounded(all.slice(1, -1)) ? all.slice(1, -1) : null;
  if (!lines) return null;
  /** @type {PatchFile[]} */
  const files = [];
  /** @type {string | null} */
  let environment = null;
  /** Where the reading stands: as codex-rs's streaming parser's modes (a field: the reading's steps set it). */
  const reading = { mode: /** @type {"start" | "add" | "delete" | "update" | "ended"} */ ("start") };
  /** The mode as a step left it: a header read just now may have moved it. */
  const modeNow = () => reading.mode;
  /** Whether the last hunk of the update being read ended at the file's end (`*** End of File`). */
  let atEof = false;
  /** The file being read. */
  const current = () => /** @type {PatchFile} */ (files.at(-1));
  const hunkEmpty = (/** @type {{ old: string[], new: string[] } | undefined} */ h) => !!h && !h.old.length && !h.new.length;
  /** The hunks of the update being read, as codex-rs keeps them: its lines apart. @type {{ old: string[], new: string[], anchor: string | null, eof: boolean, lines: string[] }[]} */
  let chunks = [];
  /** An update's hunks once its last is read. */
  const closeUpdate = () => {
    const f = files.at(-1);
    if (f?.kind.type === "update" && !f.hunks) f.hunks = chunks.map((c) => ({ old: c.old.join("\n"), new: c.new.join("\n"), oldLines: c.old, newLines: c.new, anchor: c.anchor, eof: c.eof, lines: c.lines }));
  };
  /** codex-rs `ensure_update_hunk_is_not_empty`: false where the update being read can end no file. */
  const updateWhole = () => !(reading.mode === "update" && (!chunks.length || hunkEmpty(chunks.at(-1))));
  /** A header, the end, or the environment's line: true where the line was one, null where Codex refuses the patch. @param {string} t */
  const header = (t) => {
    if (reading.mode === "start" && t.startsWith(PATCH_ENVIRONMENT)) {
      const id = rustTrim(t.slice(PATCH_ENVIRONMENT.length));
      if (environment !== null || !id) return null;
      environment = id;
      return true;
    }
    const kind = t === PATCH_END ? "end" : t.startsWith(PATCH_ADD) ? "add" : t.startsWith(PATCH_DELETE) ? "delete" : t.startsWith(PATCH_UPDATE) ? "update" : null;
    if (!kind) return false;
    if (!updateWhole()) return null;
    closeUpdate();
    if (kind === "end") return ((reading.mode = "ended"), true);
    const path = t.slice(kind === "add" ? PATCH_ADD.length : kind === "delete" ? PATCH_DELETE.length : PATCH_UPDATE.length);
    files.push({ path, kind: { type: kind }, ...(kind === "add" ? { content: "" } : {}), section: [] });
    chunks = [];
    atEof = false;
    reading.mode = kind;
    return true;
  };
  for (let i = 1; i < lines.length; i++) {
    const line = i < lines.length - 1 && lines[i].endsWith("\r") ? lines[i].slice(0, -1) : lines[i];
    const t = rustTrim(line);
    // The last line ends the patch, as codex-rs's `finish` reads it.
    if (i === lines.length - 1 && t === PATCH_END) {
      if (reading.mode === "ended") break;
      if (header(t) !== true) return null;
      break;
    }
    if (reading.mode === "ended") {
      if (t) return null;
      continue;
    }
    if (reading.mode !== "update") {
      const h = header(t);
      if (h === null) return null;
      if (h) {
        if (modeNow() !== "ended" && modeNow() !== "start") current().section.push(line);
        continue;
      }
      if (reading.mode === "add" && line.startsWith("+")) {
        const f = current();
        f.content += `${line.slice(1)}\n`;
        f.section.push(line);
        continue;
      }
      return null;
    }
    // An update's lines: its headers matched on the line's end trimmed alone.
    const u = rustTrimEnd(line);
    const h = header(u);
    if (h === null) return null;
    if (h) {
      if (modeNow() !== "ended") current().section.push(line);
      continue;
    }
    const f = current();
    f.section.push(line);
    const last = chunks.at(-1);
    const marks = u === "@@" || u.startsWith("@@ ");
    if (atEof) {
      if (!u) continue;
      if (!marks) return null;
    }
    if (!chunks.length && !f.kind.move_path && u.startsWith(PATCH_MOVE)) {
      f.kind.move_path = u.slice(PATCH_MOVE.length);
      continue;
    }
    if (marks && hunkEmpty(last)) return null;
    if (marks) {
      chunks.push({ old: [], new: [], anchor: u === "@@" ? null : u.slice(3), eof: false, lines: [line] });
      atEof = false;
      continue;
    }
    if (u === PATCH_EOF) {
      if (hunkEmpty(last)) return null;
      if (last) (last.lines.push(line), (last.eof = true));
      atEof = !!last;
      continue;
    }
    const body = line === "" ? "" : line.startsWith(" ") || line.startsWith("+") || line.startsWith("-") ? line.slice(1) : null;
    if (body === null) return null;
    if (!chunks.length) chunks.push({ old: [], new: [], anchor: null, eof: false, lines: [] });
    const c = /** @type {(typeof chunks)[number]} */ (chunks.at(-1));
    c.lines.push(line);
    if (!line.startsWith("+")) c.old.push(body);
    if (!line.startsWith("-")) c.new.push(body);
  }
  return reading.mode === "ended" ? { files, environment } : null;
}

/**
 * A patch Codex's model runs through its shell, which Codex applies itself, its apply_patch's hooks never run, the
 * command's alone (codex-rs apply-patch invocation.rs `extract_apply_patch_from_bash` at rust-v0.163.0): the whole
 * script one statement, `apply_patch` (or `applypatch`) with a heredoc and nothing else, or `cd <folder> &&` before it —
 * the folder a word, a quoted string or a raw string, the command after it with words of its own where it has any. →
 * the heredoc's body and that folder; null for any other command, which Codex runs as one.
 * @param {string} command @returns {{ patch: string, cd: string | null } | null}
 */
export function shellPatch(command) {
  const text = String(command ?? "");
  const head = SHELL_PATCH_CD.exec(text) || SHELL_PATCH.exec(text);
  if (!head?.groups) return null;
  const g = head.groups;
  const delimiter = /^['"]/.test(g.delimiter) ? g.delimiter.slice(1, -1) : g.delimiter.replace(/\\/g, "");
  const rest = text.slice(head[0].length).split("\n");
  for (let i = 0; i < rest.length; i++) {
    const line = (g.strip === "-" ? rest[i].replace(/^\t+/, "") : rest[i]).replace(/\r$/, "");
    if (line !== delimiter) continue;
    // Nothing after its end: the heredoc's statement the script's only one.
    if (rest.slice(i + 1).join("\n").trim()) return null;
    const cd = g.cd ? (/^['"]/.test(g.cd) ? g.cd.slice(1, -1) : g.cd) : null;
    return { patch: rest.slice(0, i).join("\n"), cd };
  }
  return null;
}
/** A heredoc's start, as bash's grammar reads one: `<<` or `<<-`, its delimiter a word or quoted, `;` after it where one ends the statement. */
const HEREDOC = String.raw`[ \t]*<<(?<strip>-?)[ \t]*(?<delimiter>'[^'\n]+'|"[^"\n]+"|[^\s'"<>|&;()]+)[ \t]*;?[ \t]*\r?\n`;
const SHELL_PATCH = new RegExp(String.raw`^\s*(?:apply_patch|applypatch)${HEREDOC}`);
const SHELL_PATCH_CD = new RegExp(String.raw`^\s*cd[ \t]+(?<cd>'[^'\n]*'|"[^"$\x60\\\n]*"|[^\s'"&|;<>()$\x60\\]+)[ \t]*&&\s*(?:apply_patch|applypatch)(?:[ \t]+[^\s'"<>|&;()]+)*${HEREDOC}`);

/**
 * The command Codex applies as this patch itself, `shellPatch` turned round: `apply_patch` with the patch in a quoted
 * heredoc whose delimiter no line of it is, after `cd <folder> &&` where it names one, the folder a raw string or a
 * quoted one. Null where none reads back as the patch in that folder (a folder with both quotes in it).
 * @param {string} patch @param {string | null} [cd] @returns {string | null}
 */
export function shellPatchCommand(patch, cd = null) {
  const body = patch.endsWith("\n") ? patch.slice(0, -1) : patch;
  const lines = body.split("\n").map((l) => l.replace(/\r$/, ""));
  let delimiter = "EOF";
  for (let n = 1; lines.includes(delimiter); n++) delimiter = `EOF${n}`;
  const folder = cd === null ? "" : !/['\n]/.test(cd) ? `'${cd}'` : !/["$`\\\n]/.test(cd) ? `"${cd}"` : null;
  if (folder === null) return null;
  const command = `${folder ? `cd ${folder} && ` : ""}apply_patch <<'${delimiter}'\n${body}\n${delimiter}`;
  const back = shellPatch(command);
  return back && back.patch === body && back.cd === cd ? command : null;
}

/**
 * The files an `apply_patch` call's patch changes (`readPatch`), none for one Codex refuses.
 * @param {string} patch @returns {PatchFile[]}
 */
export function patchFiles(patch) {
  return readPatch(patch)?.files ?? [];
}

/**
 * A patch made of these files' sections, as `readPatch` reads one: its begin, its environment's line where it names one,
 * each section, its end. @param {readonly (readonly string[])[]} sections @param {string | null} [environment]
 */
export function patchText(sections, environment = null) {
  return [PATCH_BEGIN, ...(environment ? [`${PATCH_ENVIRONMENT} ${environment}`] : []), ...sections.flat(), PATCH_END, ""].join("\n");
}

/**
 * A file's section of a patch, `readPatch` turned round: a new file's text, a deletion, an update's hunks, a move with
 * them. A hunk the file's hunks as the patch had them (`was`) pair with, one for one, stays where the patch put it: its
 * own lines where it stands as it was, else — the text it replaces as it was — its anchor (`@@ <line>`) and its
 * end-of-file mark kept; the lines its two sides share at their start and end its context, a side it left as it was
 * read in that side's own lines. One whose text it replaces the hook changed is the loop's edit of that text, a bare
 * `@@` Codex seeks it after the hunk before at (the review sa_197fcce9: an anchor kept before a text the hook widened to
 * take in the anchor's line was sought after that line, and never found); so is one paired with none. Null for what no
 * patch makes: a file's text that does not end with a line break, an update that changes nothing, a hunk that neither
 * replaces nor leaves a line, hunks that no longer pair with the patch's where one of those was placed by an anchor or
 * the file's end.
 * @param {{ path: string, kind: { type: "add" | "update" | "delete", move_path?: string }, content?: string, hunks?: { old: string, new: string }[] }} f
 * @param {readonly PatchHunk[]} [was]
 * @returns {string[] | null}
 */
export function patchSection(f, was = []) {
  if (f.kind.type === "delete") return [`${PATCH_DELETE}${f.path}`];
  if (f.kind.type === "add") {
    const text = String(f.content ?? "");
    if (text && !text.endsWith("\n")) return null;
    return [`${PATCH_ADD}${f.path}`, ...(text ? text.slice(0, -1).split("\n").map((l) => `+${l}`) : [])];
  }
  const hunks = f.hunks || [];
  if (!hunks.length) return null;
  const paired = hunks.length === was.length;
  if (!paired && was.some((w) => w.anchor !== null || w.eof)) return null;
  /** A side's lines: as the patch had them where it stands so, else its text's. @param {string} text @param {string | undefined} had @param {string[] | undefined} lines */
  const side = (text, had, lines) => (lines && had === text ? lines : text ? text.split("\n") : []);
  /** @type {string[]} */
  const out = [`${PATCH_UPDATE}${f.path}`, ...(f.kind.move_path ? [`${PATCH_MOVE}${f.kind.move_path}`] : [])];
  for (let i = 0; i < hunks.length; i++) {
    const h = hunks[i];
    const w = paired ? was[i] : undefined;
    if (w && w.old === h.old && w.new === h.new) {
      out.push(...w.lines);
      continue;
    }
    const before = side(h.old, w?.old, w?.oldLines);
    const after = side(h.new, w?.new, w?.newLines);
    if (!before.length && !after.length) return null;
    /** Where the patch placed the text it replaces, kept with that text. */
    const placed = w && w.old === h.old ? w : null;
    let head = 0;
    while (head < before.length && head < after.length && before[head] === after[head]) head++;
    let tail = 0;
    while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
    out.push(
      placed?.anchor != null ? `@@ ${placed.anchor}` : "@@",
      ...before.slice(0, head).map((l) => ` ${l}`),
      ...before.slice(head, before.length - tail).map((l) => `-${l}`),
      ...after.slice(head, after.length - tail).map((l) => `+${l}`),
      ...before.slice(before.length - tail).map((l) => ` ${l}`),
      ...(placed?.eof ? [PATCH_EOF] : []),
    );
  }
  return out;
}

/**
 * The cards of a call Codex's hook before it names, for one that hook refused, which Codex starts no item for: by its
 * hook's tool (codex-rs: `Bash` for a command, `apply_patch` for a patch — handed as `{ command }` — and an MCP server's
 * tool as `mcp__<server>__<tool>`), each the card its item would have drawn. A patch is a card a file, its id as a file
 * change's cards are (`<id>#<n>`); a patch no header of which reads, one card of the call. Ids keyed by the hook's.
 * @param {string} id  the call's id, as the hook names it @param {string} tool @param {any} input
 * @returns {{ id: string, call: { toolName: string, kind: string, title: string, rawInput: any, locations?: { path: string }[] } }[]}
 */
export function hookCalls(id, tool, input) {
  if (tool === "Bash") return [{ id, call: commandCall({ command: String(input?.command ?? "") }) }];
  if (tool === "apply_patch") {
    const files = patchChanges(String(input?.command ?? ""));
    if (files.length) return files.map((change, i) => ({ id: `${id}#${i}`, call: fileCall(change) }));
    return [{ id, call: { toolName: "apply_patch", kind: "edit", title: "Apply a patch", rawInput: input ?? {} } }];
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (mcp) return [{ id, call: itemCall({ type: "mcpToolCall", server: mcp[1], tool: mcp[2], arguments: input ?? {} }) || { toolName: tool, kind: "other", title: tool, rawInput: input ?? {} } }];
  return [{ id, call: { toolName: tool || "tool", kind: "other", title: tool || "tool", rawInput: input ?? {} } }];
}

/**
 * What a finished call said, for its card: an MCP result's content, a dynamic tool's text, an image's file, or why
 * Codex could not make it. @param {any} item
 */
export function itemResult(item) {
  if (item?.type === "mcpToolCall") return item.error?.message ? [{ type: "text", text: String(item.error.message) }] : item.result?.content || [];
  if (item?.type === "dynamicToolCall")
    return (item.contentItems || []).filter((/** @type {any} */ c) => c?.type === "inputText").map((/** @type {any} */ c) => ({ type: "text", text: String(c.text || "") }));
  if (item?.type === "imageGeneration" && item.failure)
    return [{ type: "text", text: item.failure.type === "usageLimitExceeded" ? "Not made: the plan's image limit is reached." : `Not made (${item.failure.type}).` }];
  if (item?.type === "imageGeneration") return item.savedPath ? [{ type: "text", text: `Saved ${item.savedPath}` }] : [];
  // An image Codex looked at: its file, which the run log copies as the call ends, for the card (HarnessV4_Tasks U9).
  if (item?.type === "imageView" && item.path) return [{ type: "image", path: String(item.path) }];
  return [];
}

/** Whether a finished item failed: by its status, or as its kind says a failure (an image's, Codex could not make). @param {any} item */
export function itemFailed(item) {
  if (String(item?.status || "") === "failed") return true;
  if (item?.type === "dynamicToolCall") return item.success === false;
  if (item?.type === "mcpToolCall") return !!item.error;
  if (item?.type === "imageGeneration") return !!item.failure;
  return false;
}

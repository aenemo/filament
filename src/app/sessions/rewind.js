// @ts-check
// Rewind in place (the owner's word of 10-27; the Designer's design): a chat goes back to before one of the person's
// messages — its files, its conversation, or both — as Claude Code's /rewind does, and nothing is lost. The turns stay
// in the archive, out of every request, folded into one line that opens as a fork (memory's `markRewound`, D11); the
// files as they stood are a snapshot, and Undo puts both back until the next message is sent.
//
// The files: each one the chat's agents changed from that turn on goes back to how it was just before the first of
// those turns changed it (the round's starting snapshot, turn-tree.js) — what Claude Code's checkpoints keep. A file
// that changed while a command ran in a place other chats work in too is no one's for sure: left as it is, and said so
// (changes.js `during`); one outside any repository has no snapshot to come back from. Before anything moves, each
// place is snapshotted under a ref and every file's old content is read: a write that fails then puts back what had
// moved, and the answer says nothing did.
import { createHash } from "node:crypto";
import { removeFileSync } from "../../files/remove-tree.js";
import { gitMode, oneName, spelledOnDisk } from "../../files/plain-path.js";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ownChangesOf } from "../../adapters/git/changes.js";
import { dropRefs } from "../../adapters/git/footprint.js";
import { OWN_CONFIG, baseEnv, git, gitProgram, snapshotTree } from "../../adapters/git/snapshot.js";
import { execFileOffThread } from "../../adapters/git/spawn-pool.js";
import { linkInTheWay } from "../../adapters/git/worktree.js";
import { placeKey } from "../turn-tree.js";

/** What a rewind takes back: the files and the conversation, the conversation alone, or the files alone. */
export const REWIND_WAYS = Object.freeze(/** @type {const} */ (["both", "conversation", "files"]));

/** The files one git call names at most, under Windows' command-line limit. */
const PATHS_PER_CALL = 100;

/**
 * @typedef {import("../../core/types.js").RoundChange} RoundChange
 * @typedef {{ mode: string, type: string, sha: string }} Entry  a path's entry in a commit
 * @typedef {"changed" | "deleted" | "restored" | "renamed"} RewindKind  changed back; deleted, new since; brought back,
 *   deleted since; renamed back
 * @typedef {{ place: string, path: string, oldPath: string | null, from: string | null, kind: RewindKind, via?: "command", paths: string[], expected: (Entry | undefined)[] }} RewindFile
 *   The paths to restore from `from`, and their expected entries when the backup is taken.
 * @typedef {{ files: RewindFile[], left: { place: string, path: string, turn: number | null }[], outside: string[],
 *   cannot: { place: string, path: string, why: string }[], errors: { place: string, error: string }[] }} FilesPlan
 * @typedef {ReturnType<typeof import("../worktree-apply.js").stageRewind>["stage"]} Stage
 * @typedef {{ place: string, path: string, eol?: "crlf" | "lf" | null, after?: string | null, mode?: number | null }} Spot  a file a rewind wrote or removed, as git
 *   names it in its place; `eol`, the line endings it had before (`eolOf`)
 * @typedef {{ repo: string, ref: string, commit: string }} Kept  a place's snapshot from before a rewind, under its ref
 */

/**
 * The rounds a rewind to before turn `from` takes back: those of every turn from it on, a rewound one's too — its
 * files stayed where only its conversation went — but never the chat's moves (GW-D88).
 * @param {readonly RoundChange[]} rounds  the chain's, each with its `turn` @param {number} from
 */
export const roundsFrom = (rounds, from) => rounds.filter((r) => Number(r.turn) >= from && r.base !== "move");

/** @param {string} s */
const firstLine = (s) => String(s || "").split(/\r?\n/)[0].slice(0, 200);

/**
 * Each path's entry in a commit, where it has one (`commit` null: the empty tree, which has none). A path that is a
 * folder there has none: git names it as a tree only where none of its files is asked with it.
 * @param {string} place @param {string | null} commit @param {readonly string[]} paths
 * @returns {Promise<{ ok: true, entries: Map<string, Entry> } | { ok: false, error: string }>}
 */
async function entriesAt(place, commit, paths) {
  /** @type {Map<string, Entry>} */
  const entries = new Map();
  if (!commit || !paths.length) return { ok: true, entries };
  for (let i = 0; i < paths.length; i += PATHS_PER_CALL) {
    const r = await git(["ls-tree", "-z", "--full-tree", commit, "--", ...paths.slice(i, i + PATHS_PER_CALL)], { cwd: place });
    if (r.code !== 0) return { ok: false, error: firstLine(r.err || r.error || `git ls-tree exited ${r.code}`) };
    for (const rec of r.out.split("\0")) {
      const m = /^(\d{6}) (\w+) ([0-9a-f]+)\t([\s\S]+)$/.exec(rec);
      if (m && m[2] !== "tree") entries.set(m[4], { mode: m[1], type: m[2], sha: m[3] });
    }
  }
  return { ok: true, entries };
}

/**
 * One `git cat-file` of a commit's file, its bytes whole, its process — the git `gitProgram` finds — started on a
 * thread of the spawn pool: a rewind reads two a file, and a few hundred starts on the server's thread would hold every
 * request.
 * @param {string} place @param {string[]} args
 * @returns {Promise<{ ok: true, data: Buffer } | { ok: false, error: string }>}
 */
async function catFile(place, args) {
  const program = await gitProgram();
  const { failure: e, stdout, stderr } = await execFileOffThread(
    program.file,
    [...OWN_CONFIG, "cat-file", ...args],
    { cwd: place, env: program.env(baseEnv()), encoding: /** @type {const} */ ("buffer"), maxBuffer: 512 * 1024 * 1024, windowsHide: true, timeout: 60_000 },
  );
  return e ? { ok: false, error: firstLine(stderr.toString("utf8") || e.message) } : { ok: true, data: stdout };
}

/** A file's line endings on disk: "crlf" where it has any CRLF, "lf" where it has none; null where it is not there. @param {string} abs */
export function eolOf(abs) {
  try {
    return readFileSync(abs).includes("\r\n") ? "crlf" : "lf";
  } catch {
    return null;
  }
}

/**
 * A file's content in a commit as it stood on disk. A snapshot stores a file as the repository's filters clean it, so
 * where they change only its line endings (`core.autocrlf`, `eol` attributes) the bytes it had are not kept: the file
 * gets back the endings it had (`eol`, read from disk), else those a checkout gives it. Any other filter (LFS) gives
 * what a checkout writes; none gives the bytes as stored.
 * @param {string} place @param {string} commit @param {Entry} entry @param {string} path @param {"crlf" | "lf" | null} eol
 * @returns {Promise<{ ok: true, data: Buffer } | { ok: false, error: string }>}
 */
async function contentAt(place, commit, entry, path, eol) {
  const [raw, out] = await Promise.all([catFile(place, ["blob", entry.sha]), catFile(place, ["--filters", `${commit}:${path}`])]);
  if (!raw.ok) return raw;
  if (!out.ok || raw.data.equals(out.data)) return raw;
  const endingsOnly = out.data.toString("latin1").replace(/\r\n/g, "\n") === raw.data.toString("latin1");
  return endingsOnly && eol === "lf" ? raw : out;
}

/** An entry a rewind writes as a file: a link or a submodule it leaves to the person. @param {Entry | null | undefined} e */
const plainFile = (e) => !e || (e.type === "blob" && (e.mode === "100644" || e.mode === "100755"));
/**
 * Why a file is left where a link on disk stands in the way of its write (worktree.js `linkInTheWay`): git reads
 * through some — a junction on Windows — and the write would land wherever it points.
 */
const LINKED = Object.freeze({ here: "a link, which Filament leaves to you", out: "a folder on its way is a link out of the project, which Filament leaves to you" });
/**
 * The spots whose names in one place differ by case alone: two names to git, one file on a disk that ignores case.
 * @template {{ place: string, path: string }} S @param {readonly S[]} spots @returns {Set<S>}
 */
function caseTwins(spots) {
  /** @type {Map<string, Set<string>>} */
  const names = new Map();
  const keyOf = (/** @type {S} */ s) => `${s.place}\n${s.path.toLowerCase()}`;
  for (const s of spots) names.set(keyOf(s), (names.get(keyOf(s)) || new Set()).add(s.path));
  return new Set(spots.filter((s) => /** @type {Set<string>} */ (names.get(keyOf(s))).size > 1));
}
/** @param {Entry | null | undefined} a @param {Entry | null | undefined} b */
const same = (a, b) => (!a && !b) || (!!a && !!b && a.sha === b.sha && a.mode === b.mode);

/**
 * What a rewind to before a turn does to the files, read now: from that turn's rounds on (`roundsFrom`), each agent's
 * own file back to before its first change there. Leave shared and subsequent edits alone (`left`).
 * What was written outside any repository has no snapshot (`outside`). A link — in git's
 * entries, or on disk in the way of its write —, a submodule, or a place whose rounds started from its last commit
 * rather than a snapshot — Filament cannot tell how it was — listed as not put back (`cannot`). A file already as it
 * was is in none of them.
 * @param {readonly RoundChange[]} rounds  the rounds to take back, in the order taken
 * @param {{ alone?: Set<string> | null }} [o]  the places only this chat works in (GW-D57)
 * @returns {Promise<FilesPlan>}
 */
export async function planFiles(rounds, { alone = null } = {}) {
  // A rewind takes back the chat's work, its helpers' with its agent's: one writer, whose spans of a file join up.
  const own = await ownChangesOf(rounds.map((r) => ({ ...r, agent: "" })), { alone });
  /** @type {FilesPlan} */
  const plan = {
    files: [],
    left: [],
    outside: [...new Set(own.outside.map((o) => o.path))],
    cannot: [],
    errors: [...own.errors],
  };
  // A file by its name as git keeps it: two that differ by case alone are two files to git (`caseTwins`).
  const keyOf = (place, path) => join(place, path);
  const kept = new Set();
  /** @param {string} place @param {string} path @param {number | null} [turn] */
  const keep = (place, path, turn = null) => {
    const key = keyOf(place, path);
    if (kept.has(key)) return;
    kept.add(key);
    plan.left.push({ place, path, turn });
  };
  for (const f of own.during) keep(f.place, f.path, f.turn);
  const fromHead = new Set(own.places.filter((p) => p.start === "head").map((p) => p.place));
  /** @type {Map<string, typeof own.files>} */
  const byPlace = new Map();
  for (const f of own.files) byPlace.set(f.place, [...(byPlace.get(f.place) || []), f]);
  for (const [place, files] of byPlace) {
    if (fromHead.has(place)) {
      for (const f of files) plan.cannot.push({ place, path: f.path, why: "no snapshot from before the turn: Filament cannot tell how it was" });
      continue;
    }
    const now = await snapshotTree(place, { name: "rewind-look", message: "Filament: the files as a rewind looks at them", keep: false });
    if (!now.ok || !now.at) {
      plan.errors.push({ place, error: now.error || "git could not read the folder as it stands" });
      continue;
    }
    // Compare each file at its own last write. A later snapshot of the folder can already include someone else's edit.
    const pathsOf = (f) => f.oldPath ? [f.path, f.oldPath] : [f.path];
    // A file restored once must not be restored again by a helper or the other end of a rename.
    const claimed = new Set();
    for (const f of files) for (const p of pathsOf(f)) {
      const key = keyOf(place, p);
      if (claimed.has(key)) keep(place, p);
      claimed.add(key);
    }
    const nowE = await entriesAt(place, now.at, [...new Set(files.flatMap(pathsOf))]);
    if (!nowE.ok) {
      plan.errors.push({ place, error: nowE.error });
      continue;
    }
    /** @type {Map<string | null, Set<string>>} */
    const needed = new Map();
    for (const f of files) for (const at of [f.from, f.to]) {
      const set = needed.get(at) || new Set();
      for (const p of pathsOf(f)) set.add(p);
      needed.set(at, set);
    }
    /** @type {Map<string | null, Map<string, Entry>>} */
    const snapshots = new Map();
    for (const [at, paths] of needed) {
      const r = await entriesAt(place, at, [...paths]);
      if (r.ok) snapshots.set(at, r.entries);
      else plan.errors.push({ place, error: r.error });
    }
    for (const f of files) {
      const was = snapshots.get(f.from);
      const last = snapshots.get(f.to);
      if (!was || !last) continue;
      const renamed = !!f.oldPath && f.oldPath !== f.path;
      const spots = renamed ? [/** @type {string} */ (f.oldPath), f.path] : [f.path];
      if (spots.some((p) => !plainFile(was.get(p)) || !plainFile(nowE.entries.get(p)))) {
        plan.cannot.push({ place, path: f.path, why: "a link or a submodule, which Filament leaves to you" });
        continue;
      }
      const linked = spots.map((p) => linkInTheWay(place, join(place, p))).find(Boolean);
      if (linked) {
        plan.cannot.push({ place, path: f.path, why: LINKED[linked] });
        continue;
      }
      if (spots.some((p) => !nowE.entries.has(p) && spelledOnDisk(place, p))) {
        plan.cannot.push({ place, path: f.path, why: "the snapshot missed a file on disk, so Undo could not recover it" });
        continue;
      }
      if (spots.every((p) => same(was.get(p), nowE.entries.get(p)))) continue;
      if (f.also || spots.some((p) => kept.has(keyOf(place, p)) || !same(last.get(p), nowE.entries.get(p)))) {
        keep(place, f.path);
        if (renamed) keep(place, /** @type {string} */ (f.oldPath));
        continue;
      }
      const why = secondName(place, spots);
      if (why) {
        plan.cannot.push({ place, path: f.path, why });
        continue;
      }
      const kind = renamed && was.get(/** @type {string} */ (f.oldPath)) && !was.get(f.path) ? "renamed" : !was.get(f.path) ? "deleted" : !nowE.entries.get(f.path) ? "restored" : "changed";
      plan.files.push({ place, path: f.path, oldPath: renamed ? f.oldPath : null, from: f.from, kind, ...(f.via && { via: f.via }), paths: spots, expected: spots.map((p) => last.get(p)) });
    }
  }
  return plan;
}

const digest = (data) => data === null ? null : createHash("sha256").update(data).digest("hex");

/**
 * Why a file to put back cannot be, as the disk holds it: another name for the same file, which its write would change
 * too, or a read the disk refused. "" where neither. @param {string} place @param {string[]} spots
 */
function secondName(place, spots) {
  try {
    const shared = spots.some((p) => {
      const st = lstatSync(join(place, p), { throwIfNoEntry: false });
      return !!st?.isFile() && !oneName(st);
    });
    return shared ? "another name on disk is the same file, which putting it back would change too" : "";
  } catch (/** @type {any} */ e) {
    return `the folder would not let it be read (${e?.code || firstLine(e?.message || String(e))})`;
  }
}

/** @param {Spot} spot @param {boolean} [twin]  another spot's name differs from its own by case alone (`caseTwins`) */
function capture(spot, twin = false) {
  const abs = join(spot.place, spot.path);
  if (linkInTheWay(spot.place, abs)) throw new Error(spot.path + " changed to a link.");
  const stat = !twin || spelledOnDisk(spot.place, spot.path) ? lstatSync(abs, { throwIfNoEntry: false }) : undefined;
  if (!stat) return { after: null, mode: null };
  if (!stat.isFile() || !oneName(stat)) throw new Error(spot.path + " is no longer a regular, unshared file.");
  return { after: digest(readFileSync(abs)), mode: stat.mode & 0o777 };
}

/** @param {Spot} spot @param {boolean} [twin] */
function checkCurrent(spot, twin = false) {
  const current = capture(spot, twin);
  if (spot.after === undefined) throw new Error("This older rewind has no record of the file after the change. Undo would risk newer edits to " + spot.path + ".");
  if (current.after !== spot.after || (process.platform !== "win32" && current.mode !== spot.mode))
    throw new Error(spot.path + " changed. Its newer edits are safe.");
}

/**
 * A spot as the disk holds it after a write to it failed: null where it is as it was (`after`, `mode`), undefined
 * where the disk will not say. @param {Spot} spot @param {boolean} twin
 * @returns {{ after: string | null, mode: number | null } | null | undefined}
 */
function leftOnDisk(spot, twin) {
  try {
    const now = capture(spot, twin);
    return now.after === spot.after && (process.platform === "win32" || now.mode === spot.mode) ? null : now;
  } catch {
    return undefined;
  }
}

/**
 * The spots put as they are in each place's commit — read first, every one, then written or removed. One a link on
 * disk stands in the way of (`LINKED`) stops them all before anything moves: its write would land where the link
 * points. Where a write fails, what had moved is put back as `undo` holds it, and the answer says so. A spot's `eol` is
 * the line endings it gets back where the snapshot kept none (`contentAt`); left out, those it has on disk now.
 * @param {readonly (Spot & { commit: string | null })[]} spots
 * @param {Map<string, string> | null} undo  each place's commit as it stood before, to go back to on a failure
 * @param {Stage} [stage] @param {() => string | null} [current]  why the files may not move now, in words; null where they may
 * @returns {Promise<{ ok: true, moved: Spot[] } | { ok: false, error: string, moved?: Spot[] }>}  `moved`: each spot with
 *   the endings it had; on a failure, those it wrote whole (no `undo`), or those it could not put back as they were
 */
async function putAs(spots, undo, stage, current) {
  /** @type {{ place: string, path: string, abs: string, data: Buffer | null, exec: boolean, eol: "crlf" | "lf" | null }[]} */
  const writes = [];
  for (const s of spots) {
    const abs = join(s.place, s.path);
    const linked = linkInTheWay(s.place, abs);
    if (linked) return { ok: false, error: `${s.path}: ${LINKED[linked]}` };
    const currentEol = eolOf(abs);
    const eol = s.eol !== undefined ? s.eol : currentEol;
    const e = await entriesAt(s.place, s.commit, [s.path]);
    if (!e.ok) return { ok: false, error: `${s.path} could not be read as it was (${e.error})` };
    const entry = e.entries.get(s.path) || null;
    if (!entry) {
      writes.push({ place: s.place, path: s.path, abs, data: null, exec: false, eol: currentEol });
      continue;
    }
    const c = await contentAt(s.place, /** @type {string} */ (s.commit), entry, s.path, eol);
    if (!c.ok) return { ok: false, error: `${s.path} could not be read as it was (${c.error})` };
    writes.push({ place: s.place, path: s.path, abs, data: c.data, exec: entry.mode === "100755", eol: currentEol });
  }
  const changed = current?.();
  if (changed) return { ok: false, error: `${changed} Nothing moved.` };
  const twins = caseTwins(spots);
  // Removals first: on a disk that ignores case, removing a name after its twin by case was written removes that file.
  const order = [...writes.keys()].sort((i, j) => Number(writes[j].data == null) - Number(writes[i].data == null));
  if (stage) {
    try {
      const moved = order.map((i) => ({ place: writes[i].place, path: writes[i].path, eol: writes[i].eol, ...stage.put(spots[i], writes[i].data, writes[i].exec, twins.has(spots[i])) }));
      return { ok: true, moved };
    } catch (/** @type {any} */ e) {
      return { ok: false, error: e.message };
    }
  }
  try {
    for (const spot of spots) checkCurrent(spot, twins.has(spot));
  } catch (/** @type {any} */ e) {
    return { ok: false, error: e.message };
  }
  /** @type {Spot[]} */
  const done = [];
  for (const i of order) {
    const w = writes[i];
    const twin = twins.has(spots[i]);
    let began = false;
    try {
      checkCurrent(spots[i], twin);
      began = true;
      if (w.data == null) {
        if ((twin ? spelledOnDisk(w.place, w.path) : existsSync(w.abs)) && !lstatSync(w.abs).isDirectory()) removeFileSync(w.abs);
      } else {
        mkdirSync(dirname(w.abs), { recursive: true });
        writeFileSync(w.abs, w.data, { flag: spots[i].after === null ? "wx" : "w" });
        if (process.platform !== "win32") {
          // Git keeps a file executable or not: the bits set, or cleared, as its mode was.
          const mode = lstatSync(w.abs).mode & 0o777;
          const wanted = gitMode(mode, w.exec);
          if (wanted !== mode) chmodSync(w.abs, wanted);
        }
      }
      done.push({ place: w.place, path: w.path, eol: w.eol, after: digest(w.data), mode: w.data === null ? null : lstatSync(w.abs).mode & 0o777 });
    } catch (/** @type {any} */ e) {
      const why = `${w.path} could not be ${w.data == null ? "removed" : "written"} (${firstLine(e?.message || String(e))})`;
      // Whether its file moved is the disk's to say, however far the write got: one that failed partway goes back too,
      // and one the disk will not say of is named to check by hand.
      const now = began ? leftOnDisk(spots[i], twin) : null;
      const moved = now ? [...done, { place: w.place, path: w.path, eol: w.eol, ...now }] : done;
      const unsure = now === undefined ? [{ place: w.place, path: w.path, eol: w.eol }] : [];
      if (!moved.length && !unsure.length) return { ok: false, error: `Nothing moved: ${why}` };
      if (!undo) return { ok: false, error: why, moved: done };
      const back = moved.length ? await putAs(moved.map((d) => ({ ...d, commit: undo.get(d.place) || null })), null) : null;
      if (back?.ok && !unsure.length) {
        const asTheyWere = !now ? `the ${done.length} put back before it are as they were` : done.length ? `it and the ${done.length} put back before it are as they were` : "it is as it was";
        return { ok: false, error: `Nothing moved: ${why}, and ${asTheyWere}` };
      }
      // What the roll-back did not reach stays as this left it.
      const stuck = [...(back?.ok ? [] : moved.filter((m) => !back?.moved?.some((d) => d.place === m.place && d.path === m.path))), ...unsure];
      const n = stuck.length;
      return { ok: false, error: `${why}, and ${n === 1 ? "1 file" : `${n} files`} could not be put back as ${n === 1 ? "it was" : "they were"} — ${stuck.map((d) => d.path).join(", ")}. Check ${n === 1 ? "it" : "them"} by hand; the rest are as they were`, moved: stuck };
    }
  }
  return { ok: true, moved: done };
}

/**
 * Whether a place's snapshot holds each spot as the disk does: none under a folder it left out (any, for a set's whole
 * write), and each there or not as it is on disk (`after`; one with none known is not asked). Names that differ by case
 * alone are counted together: one file on a disk that ignores case, which a snapshot keeps under either name. → its
 * entries of them, and the first it does not hold so (`off`).
 * @param {string} place @param {{ at?: string | null, left?: { path: string }[] }} s @param {readonly Spot[]} here @param {boolean} whole
 * @returns {Promise<{ ok: true, entries: Map<string, Entry>, off: Spot | undefined } | { ok: false, error: string }>}
 */
async function holdsAsTheyStand(place, s, here, whole) {
  // A folder left out holds a spot as the disk names it: case folded where the system's paths ignore it (Windows).
  const fold = (/** @type {string} */ p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const under = (/** @type {string} */ folder) => here.some((x) => `${fold(x.path)}/`.startsWith(`${fold(folder)}/`));
  if (s.left?.some(({ path }) => whole || under(path))) return { ok: false, error: "The snapshot left out files in " + place };
  const held = await entriesAt(place, s.at || null, here.map((x) => x.path));
  if (!held.ok) return held;
  const twins = caseTwins(here);
  const off = here.find((x) => {
    if (x.after === undefined) return false;
    const names = twins.has(x) ? here.filter((y) => y.path.toLowerCase() === x.path.toLowerCase()) : [x];
    return names.filter((y) => y.after != null).length !== names.filter((y) => held.entries.has(y.path)).length;
  });
  return { ok: true, entries: held.entries, off };
}

/**
 * Let go of the snapshots a rewind kept before it wrote (`putBack`'s `kept`), once it ended with nothing moved. A ref
 * moved since stays.
 * @param {readonly Kept[]} kept
 */
export async function letGo(kept) {
  for (const k of kept) await dropRefs(k.repo, [k]);
}

/**
 * Put a plan's files back: each place snapshotted first under its own ref (`ref`, a name under the snapshots' prefix:
 * what Undo comes back to), then every file as it was. A rewind that ends with nothing moved keeps none of them; one
 * that leaves files as it wrote them keeps them, to check those against.
 * @param {FilesPlan} plan @param {{ name: string, stage?: Stage, current?: () => string | null }} o
 * @returns {Promise<{ ok: true, places: { place: string, pre: string }[], spots: Spot[], kept: Kept[] } | { ok: false, error: string }>}
 */
export async function putBack(plan, { name, stage, current }) {
  const spots = plan.files.flatMap((f) => f.paths.map((path, i) => ({ place: f.place, path, commit: f.from, expected: f.expected[i] })));
  // Check the backup against the plan, then check the exact bytes again immediately before writing.
  const twins = caseTwins(spots);
  try {
    for (const spot of spots) Object.assign(spot, stage ? stage.capture(spot, twins.has(spot)) : capture(spot, twins.has(spot)));
  } catch (/** @type {any} */ e) {
    return { ok: false, error: e.message };
  }
  /** @type {Map<string, string>} */
  const pre = new Map();
  /** @type {Kept[]} */
  const kept = [];
  /** @param {string} error */
  const none = async (error) => (await letGo(kept), { ok: /** @type {const} */ (false), error });
  const places = new Set(plan.files.map((f) => f.place));
  for (const place of places) {
    // Worktrees of one repository share its refs: each place's snapshot under a name of its own.
    const s = await snapshotTree(place, { name: places.size > 1 ? `${name}-in-${placeKey(place)}` : name, message: "Filament: the files as they stood before a rewind", keep: true });
    if (!s.ok || !s.at) return none(`Nothing moved: the folder ${place} could not be snapshotted first (${s.error || "unknown"})`);
    if (s.ref && s.commit && s.repo) kept.push({ repo: s.repo, ref: s.ref, commit: s.commit });
    const here = spots.filter((x) => x.place === place);
    const held = await holdsAsTheyStand(place, s, here, !!stage);
    if (!held.ok) return none(held.error);
    const moved = held.off || here.find((x) => !same(x.expected, held.entries.get(x.path)));
    if (moved) return none(moved.path + " changed after the preview. Nothing moved.");
    pre.set(place, s.at);
  }
  const r = await putAs(spots, pre, stage, current);
  if (!r.ok) return r.moved?.length ? { ok: false, error: r.error } : none(r.error);
  return { ok: true, places: [...pre].map(([place, at]) => ({ place, pre: at })), spots: r.moved, kept };
}

/**
 * Undo a rewind's files: each spot it wrote or removed as the snapshot taken before it holds it. Each place is
 * snapshotted first, so a write that fails puts back what had moved before it.
 * @param {readonly Spot[]} spots @param {readonly { place: string, pre: string }[]} places
 * @param {Stage} [stage] @param {() => string | null} [current]  why the files may not move now, in words (`putAs`)
 */
export async function putForward(spots, places, stage, current) {
  const pre = new Map(places.map((p) => [p.place, p.pre]));
  if (spots.some((s) => !pre.get(s.place) || (stage && s.after === undefined))) {
    return { ok: /** @type {const} */ (false), error: "The rewind is missing a file snapshot." };
  }
  /** @type {Map<string, string> | null} */
  let undo = null;
  if (!stage) {
    undo = new Map();
    for (const place of new Set(spots.map((s) => s.place))) {
      const s = await snapshotTree(place, { name: "undo-look", message: "Filament: the files as an Undo of a rewind finds them", keep: false });
      if (!s.ok || !s.at) return { ok: /** @type {const} */ (false), error: `Nothing moved: the folder ${place} could not be snapshotted first (${s.error || "unknown"})` };
      const held = await holdsAsTheyStand(place, s, spots.filter((x) => x.place === place), false);
      if (!held.ok) return { ok: /** @type {const} */ (false), error: held.error };
      if (held.off) return { ok: /** @type {const} */ (false), error: `${held.off.path} is not in the folder's snapshot as it stands, so a write that failed could not put it back. Nothing moved.` };
      undo.set(place, s.at);
    }
  }
  return putAs(spots.map((s) => ({ ...s, commit: pre.get(s.place) || null })), undo, stage, current);
}

/** The words for each kind, as the confirm and the note say them. @type {Record<RewindKind, string>} */
export const KIND_WORDS = Object.freeze({ changed: "changed back", deleted: "deleted — new since", restored: "brought back — deleted since", renamed: "renamed back" });

/**
 * The line that rides the chat's next message after a rewind that took one side back and left the other (the
 * Designer's design): the agent's view of the files, or of its own turns, is no longer what stands. Null for a rewind
 * of both, or of files where none moved.
 * @param {{ what: string, turn: number, to?: number | null, spots?: readonly Spot[], kept?: readonly string[] }} o
 * @returns {string | null}
 */
export function rewindNote({ what, turn, to = null, spots = [], kept = [] }) {
  const names = (/** @type {readonly string[]} */ list) => {
    const u = [...new Set(list)];
    return u.length > 12 ? `${u.slice(0, 12).join(", ")} and ${u.length - 12} more` : u.join(", ");
  };
  if (what === "files" && spots.length)
    return `[Filament: the person put the files back to how they were before their message of turn ${turn}; the conversation still holds those turns, but what they changed in these files is undone: ${names(spots.map((s) => s.path))}. Read a file again before you rely on what you knew of it.]`;
  if (what === "conversation") {
    const span = to != null && to !== turn ? `turns ${turn}–${to} are` : `turn ${turn} is`;
    return `[Filament: the person rewound the conversation to before their message of turn ${turn}: ${span} out of it. The files ${kept.length ? `those turns changed were kept as they are: ${names(kept)}` : "were kept as they are"}. Read a file again before you rely on it.]`;
  }
  return null;
}

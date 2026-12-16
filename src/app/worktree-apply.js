// @ts-check
// One review for a worker, with each path relative to the chat's set root. Git only sees local paths.
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { gitMode, oneName, spelledOnDisk } from "../files/plain-path.js";
import { DIFF_BYTES, applyTaskWork, changedFiles, compareApply, diffTaskWork, prepareTaskWork, previewApply, rebaseMarks } from "../adapters/git/worktree.js";
import { snapshotTree } from "../adapters/git/snapshot.js";
import { cleanSubmodule } from "../adapters/git/worktree-set.js";
import { fewAtOnce } from "../core/at-once.js";

/** @typedef {import("./worktree-sets.js").WorkerSet} WorkerSet */
/** @typedef {import("../adapters/git/worktree-set.js").WorktreeSet} WorktreeSet */
/** @typedef {import("../adapters/git/worktree.js").ApplyConflict} Conflict */
/** @typedef {import("../adapters/git/worktree.js").SeenYours} Seen */
/** @typedef {import("../adapters/git/worktree.js").Preview & {yours: Seen}} Review */
/** @typedef {{repo: string, path: string, before: Buffer | null, mode: number | null, bytes: Buffer | null, exec: boolean}} Write */
/** @typedef {import("../services/memory/archive.js").Archive} Archive */
/** @typedef {(which: "before" | "after") => Promise<string>} Open */
/** @typedef {{choices?: Readonly<Record<string, import("../adapters/git/worktree.js").ApplyChoice>>, yours?: Readonly<Seen> | null, overlap?: import("../adapters/git/worktree.js").OverlapWay | null, signal?: AbortSignal, check?: (open: Open, review: Review) => Promise<boolean>}} Options */
/** @typedef {{ok: false, conflicts: Conflict[], stuck?: string[], yours?: Seen}} Refused */
/** @typedef {{ok: true, files: Review["files"], came: Review["came"]} | Refused} Result */

/** @param {WorkerSet} set */
export async function workerMarks(set) {
  const paths = [];
  for (const m of set.members) {
    if (m.base === m.head) continue;
    for (const path of await rebaseMarks(m.repo, m.head, m.base)) paths.push(m.prefix + "/" + path);
  }
  return paths;
}

/** @param {WorkerSet} set */
export async function workerFiles(set) {
  const files = [];
  for (const m of set.members) {
    for (const f of await changedFiles(m.repo, m.base, m.head)) files.push({ ...f, path: m.prefix + "/" + f.path });
  }
  return files;
}

/** @param {WorkerSet} set @param {import("../adapters/git/worktree.js").HeldOf | null} held @param {string | null} [path] */
export async function workerDiff(set, held, path = null) {
  const files = [];
  const back = [];
  let diff = "";
  let limit = DIFF_BYTES;
  for (const m of set.members) {
    if (m.base === m.head) continue;
    const prefix = m.prefix + "/";
    if (path !== null && !path.startsWith(prefix)) continue;
    const all = await changedFiles(m.repo, m.base, m.head);
    const local = path === null ? all : all.filter((f) => prefix + f.path === path);
    if (!local.length) continue;
    const leave = held ? await held(m.repo, m.base, m.head, local) : [];
    for (const f of local) files.push({ ...f, path: prefix + f.path });
    for (const f of leave) back.push({ ...f, path: prefix + f.path });
    if (limit < 0) continue;
    const part = await diffTaskWork(m.repo, m.base, m.head, { prefix, limit, path: path === null ? null : local[0].path, leave: leave.map((f) => f.path) });
    limit -= Buffer.byteLength(part);
    diff += part;
  }
  if (path !== null && !files.length) throw new Error("This file is not in the pending change.");
  return { files, diff, held: back };
}

/** @param {WorkerSet} set @param {string} path */
export async function workerCompare(set, path) {
  const m = set.members.find((m) => path.startsWith(m.prefix + "/"));
  if (!m) return { ok: /** @type {const} */ (false), error: "Choose a file in one of the worker's repositories." };
  const r = await compareApply(m.repo, m, path.slice(m.prefix.length + 1));
  return r.ok ? { ...r, path } : r;
}

/** @template T @param {Readonly<Record<string, T>>} entries @param {string} prefix */
function within(entries, prefix) {
  return Object.fromEntries(Object.entries(entries).filter(([path]) => path.startsWith(prefix)).map(([path, value]) => [path.slice(prefix.length), value]));
}

/** @param {Options} options @param {string} prefix */
function local(options, prefix) {
  return { choices: within(options.choices || {}, prefix), yours: options.yours ? within(options.yours, prefix) : null, overlap: options.overlap };
}

/** @param {WorkerSet} set @param {Options} options @param {boolean} preview */
export async function planWorker(set, options, preview) {
  /** @type {Review} */
  const review = { files: [], came: [], conflicts: [], yours: {} };
  /** @type {Write[]} */
  const writes = [];
  for (const m of set.members) {
    options.signal?.throwIfAborted();
    const prefix = m.prefix + "/";
    const opt = local(options, prefix);
    const r = preview ? await previewApply(m.repo, m, opt) : await prepareTaskWork(m.repo, m, opt);
    if ("conflicts" in r) {
      for (const c of r.conflicts) review.conflicts.push({ ...c, path: prefix + c.path });
      for (const [path, sha] of Object.entries(r.yours || {})) review.yours[prefix + path] = sha;
    }
    if ("files" in r) {
      for (const f of r.files) review.files.push({ ...f, path: prefix + f.path });
      for (const c of r.came) review.came.push({ ...c, path: prefix + c.path });
    }
    if ("steps" in r) for (const s of r.steps) writes.push({
      repo: m.repo, path: prefix + s.f.path, before: s.before, mode: s.mode, bytes: s.bytes, exec: s.f.dstMode === "100755",
    });
  }
  return { review, writes };
}

/** @param {WorktreeSet} saved @param {AbortSignal} [signal] */
async function inputs(saved, signal) {
  return fewAtOnce(saved.members, async (m) => {
    for (const child of m.children) await cleanSubmodule({ folder: child.dest }, signal ?? null);
    const snap = await snapshotTree(m.dest, { name: "proposed", previous: m.base, keep: false, signal });
    if (!snap.ok || !snap.at || snap.left?.length) throw new Error("Could not capture the checked files in " + m.dest);
    return snap.at;
  });
}

/** Only the disposable copy sees the proposed changes during checks. Both lanes are made from
 * one capture, including local edits and untracked inputs. A check cannot choose its own root.
 * @param {WorkerSet} set @param {Options} options @param {Review} review @param {Write[]} writes
 * @param {() => Promise<{root: string, id: string, close: () => Promise<void>}>} lane
 * @param {(id: string) => WorktreeSet} read
 * @returns {Promise<Refused | {ok: true, saved: WorktreeSet} | null>} */
export async function checkWorker(set, options, review, writes, lane, read) {
  if (!options.check) return null;
  /** @type {Map<string, Awaited<ReturnType<typeof lane>>>} */
  const opened = new Map();
  /** @type {Open} */
  const open = async (which) => {
    const had = opened.get(which);
    if (had) return had.root;
    const copy = await lane();
    opened.set(which, copy);
    const saved = read(copy.id);
    if (!saved.disposable || saved.root !== copy.root || saved.members.length !== set.members.length ||
        set.members.some((m, i) => saved.members[i].id !== m.id || saved.members[i].folder !== m.repo || saved.members[i].dest !== join(copy.root, m.prefix))) {
      throw new Error("The check needs the same repositories as the proposed merge.");
    }
    if (which === "after") {
      const came = [];
      for (const m of set.members) {
        const r = await applyTaskWork(join(copy.root, m.prefix), m, local(options, m.prefix + "/"));
        if (!r.ok) throw new Error("The proposed merge changed in " + m.prefix + ". Review it again.");
        for (const c of r.came) came.push({ ...c, path: m.prefix + "/" + c.path });
      }
      if (JSON.stringify(came) !== JSON.stringify(review.came)) throw new Error("The merge changed during preparation. Review it again.");
      for (const file of writes) {
        const abs = join(copy.root, file.path);
        try {
          const bytes = readFileSync(abs);
          if (!file.bytes?.equals(bytes)) throw new Error("The checked contents changed in " + file.path);
        } catch (/** @type {any} */ e) {
          if (file.bytes !== null || e.code !== "ENOENT") throw e;
        }
      }
    }
    return copy.root;
  };
  try {
    await open("after");
    const after = opened.get("after");
    if (!after) throw new Error("The proposed merge was not checked.");
    const saved = read(after.id);
    const before = await inputs(saved, options.signal);
    if (!await options.check(open, review)) return { ok: false, conflicts: [{ path: ".", why: "The combined check did not pass." }] };
    const tested = await inputs(saved, options.signal);
    for (const [i, m] of set.members.entries()) {
      const changed = await changedFiles(saved.members[i].dest, before[i], tested[i], { signal: options.signal });
      // Generated output is fine. Rewriting a source or recreating a proposed deletion is not.
      const input = changed.find((f) => f.srcMode !== "000000" || writes.some((w) => w.path === m.prefix + "/" + f.path));
      if (input) return { ok: false, conflicts: [{ path: m.prefix + "/" + input.path, why: "The check changed a source file. Review it again." }] };
    }
    return { ok: true, saved };
  } finally {
    const closed = await Promise.allSettled([...opened.values()].map((copy) => copy.close()));
    for (const r of closed) if (r.status === "rejected") throw r.reason;
  }
}

/** @param {WorkerSet} set @param {WorktreeSet} saved @param {AbortSignal} [signal] @returns {Promise<Refused | null>} */
export async function verifyInputs(set, saved, signal) {
  const changed = await fewAtOnce(set.members, async (m, i) => {
    const member = saved.members[i];
    const now = await snapshotTree(m.repo, { name: "verify-apply", keep: false, previous: member.base, signal });
    return !now.ok || now.left?.length || now.at !== member.base ? m.prefix : null;
  });
  const path = changed.find(Boolean);
  return path ? { ok: false, conflicts: [{ path, why: "The folder changed while checking. Check the merge again." }] } : null;
}

/** A journal records exact checkout bytes, including any line ending conversion. Recovery only
 * undoes a write if the file still has its intended contents and permissions.
 * @typedef {Omit<Write, "bytes" | "exec"> & {after: string | null, permissions: number | null}} Original */

/** @param {Buffer | null} bytes */
const digest = (bytes) => bytes === null ? null : createHash("sha256").update(bytes).digest("hex");

/** Recheck every directory just before a write, including when replaying an interrupted operation.
 * @param {WorktreeSet} run @param {{repo: string, path: string}} file */
function current(run, { repo, path }) {
  const abs = join(run.root, path);
  const rel = relative(repo, abs);
  /** @param {WorktreeSet["members"]} members @returns {WorktreeSet["members"][number] | undefined} */
  const deepest = (members) => {
    const m = members.find((m) => abs.startsWith(m.dest + sep));
    return m && (deepest(m.children) || m);
  };
  const member = deepest(run.members);
  if (!member || member.dest !== repo || !run.edit?.heads[repo] || !rel || rel.startsWith(".." + sep) || rel.split(sep).some((part) => part.toLowerCase() === ".git") ||
      relative(run.root, abs).split(sep).join("/") !== path || !abs.startsWith(repo + sep)) throw new Error("Unexpected repository path.");
  let dir = run.root;
  const root = lstatSync(dir, { bigint: true });
  if (!root.isDirectory() || root.isSymbolicLink() || run.rootId !== root.dev + ":" + root.ino) throw new Error("The root changed.");
  try {
    for (const part of path.split("/").slice(0, -1)) {
      dir = join(dir, part);
      const st = lstatSync(dir, { bigint: true });
      if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("A directory changed.");
      if (dir === repo && member.directory !== st.dev + ":" + st.ino) {
        throw new Error("The checkout changed.");
      }
    }
    const st = lstatSync(abs);
    if (!st.isFile() || !oneName(st)) throw new Error("A link or directory is in the way.");
    return { abs, bytes: readFileSync(abs), mode: st.mode & 0o777 };
  } catch (/** @type {any} */ e) {
    if (e.code !== "ENOENT" || !(dir === repo || dir.startsWith(repo + sep)) || !lstatSync(repo).isDirectory()) throw e;
    return { abs, bytes: null, mode: null };
  }
}

/** @param {string} abs @param {Buffer | null} data @param {number | null} mode */
function write(abs, data, mode) {
  if (data == null) unlinkSync(abs);
  else {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, data);
    if (mode != null && process.platform !== "win32") chmodSync(abs, mode);
  }
}

/** @param {Archive} archive @param {WorktreeSet} run @param {() => void} [publish] */
function finish(archive, run, publish) {
  const done = { ...run, phase: "ready", error: "" };
  delete done.edit;
  archive.transaction(() => {
    archive.keepWorktreeSet(done);
    archive.keepWorktreeEdits(run.id, []);
    publish?.();
  });
}

/** Run in reverse, including the last attempted file. A mismatched file is left for review.
 * @param {Archive} archive @param {WorktreeSet} run */
export function undoChanges(archive, run) {
  if (!run.edit || run.phase !== "applying") throw new Error("No merge to recover.");
  /** @type {(Original | {restored: true})[]} */
  const records = archive.worktreeEdits(run.id, run.edit.started);
  if (records.length !== run.edit.started) throw new Error("Incomplete rollback record for " + run.root);
  const stuck = [];
  for (const [i, file] of records.entries()) {
    if ("restored" in file) continue;
    try {
      const { abs, bytes, mode } = current(run, file);
      const now = digest(bytes);
      if (now !== digest(file.before) || mode !== file.mode) {
        // A stop after intent but before confirmation leaves authorship uncertain, even for identical bytes.
        if (run.edit.started - i > run.edit.written || now !== file.after || (process.platform !== "win32" && mode !== file.permissions)) {
          stuck.push(file.path);
          continue;
        }
        write(abs, file.before, file.mode);
      }
      archive.restoredWorktreeEdit(run.id, run.edit.started - 1 - i);
    } catch {
      stuck.push(file.path);
    }
  }
  if (stuck.length) {
    run.error = "Some files could not be restored safely. Check " + stuck.join(", ") + " in " + run.root;
    archive.keepWorktreeSet(run);
  } else finish(archive, run);
  return stuck;
}

/** No yield between the last read and write. Persist intent before each file, so a restart
 * cannot restore a file that the stopped operation never reached.
 * @param {Archive} archive @param {WorktreeSet} run @param {Record<string, string>} heads
 * @param {Write[]} writes @param {() => void} [publish] @returns {Refused | null} */
export function writeChanges(archive, run, heads, writes, publish) {
  if (!writes.length) {
    if (publish) archive.transaction(publish);
    return null;
  }
  const originals = writes.map(({ bytes, exec, ...original }) => ({
    ...original, after: digest(bytes), permissions: bytes == null ? null : gitMode(original.mode ?? (0o666 & ~process.umask()), exec),
  }));
  const pending = { ...run, phase: "applying", edit: { heads, started: 0, written: 0 } };
  archive.transaction(() => {
    archive.keepWorktreeSet(pending);
    archive.keepWorktreeEdits(run.id, originals);
  });
  let path = ".";
  try {
    for (const [i, file] of writes.entries()) {
      path = file.path;
      pending.edit.started = i + 1;
      let abs;
      try {
        archive.keepWorktreeSet(pending);
        const held = current(pending, file);
        if (held.mode !== file.mode || (held.bytes == null ? file.before != null : !file.before?.equals(held.bytes))) throw new Error("The file changed during the merge.");
        abs = held.abs;
      } catch (e) {
        pending.edit.started = i;
        archive.keepWorktreeSet(pending);
        throw e;
      }
      write(abs, file.bytes, originals[i].permissions);
      pending.edit.written = i + 1;
    }
    finish(archive, pending, publish);
    return null;
  } catch (e) {
    const stuck = undoChanges(archive, pending);
    return { ok: false, conflicts: [{ path, why: e instanceof Error ? e.message : String(e) }], ...(stuck.length ? { stuck } : {}) };
  }
}

/** Stage the exact bytes for a rewind or its inverse. The postimage kept with each spot is
 * what a later Undo may replace, even after a restart.
 * @param {WorktreeSet} run @param {Record<string,string>} heads */
export function stageRewind(run, heads) {
  /** @type {Write[]} */
  const writes = [];
  const pending = { ...run, edit: { heads, started: 0, written: 0 } };
  /** @param {import("./sessions/rewind.js").Spot} spot */
  const fileOf = (spot) => ({ repo: spot.place, path: relative(run.root, join(spot.place, spot.path)).split(sep).join("/") });
  /**
   * A spot as it stands under its own name: one whose name differs from another spot's by case alone (`twin`,
   * rewind.js `caseTwins`) may stand under that one's on a disk that ignores case.
   * @param {import("./sessions/rewind.js").Spot} spot @param {boolean} twin
   */
  const held = (spot, twin) => {
    const now = current(pending, fileOf(spot));
    return twin && !spelledOnDisk(spot.place, spot.path) ? { ...now, bytes: null, mode: null } : now;
  };
  /** @param {import("./sessions/rewind.js").Spot} spot @param {boolean} [twin] */
  const capture = (spot, twin = false) => {
    const { bytes, mode } = held(spot, twin);
    return { after: digest(bytes), mode };
  };
  /** @param {import("./sessions/rewind.js").Spot} spot @param {Buffer | null} data @param {boolean} exec @param {boolean} [twin] */
  const put = (spot, data, exec, twin = false) => {
    const file = fileOf(spot);
    const { bytes, mode } = held(spot, twin);
    if (digest(bytes) !== spot.after || (process.platform !== "win32" && mode !== spot.mode)) {
      throw new Error(file.path + " changed. Save that edit before trying again.");
    }
    if (bytes !== null || data !== null) writes.push({ ...file, before: bytes, mode, bytes: data, exec });
    return { after: digest(data), mode: data === null ? null : gitMode(mode ?? (0o666 & ~process.umask()), exec) };
  };
  return { stage: { capture, put }, writes };
}

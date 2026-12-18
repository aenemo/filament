// @ts-check
// The plan for a coordinated checkout. Each member keeps its own base. No repository is asked to
// reserve a branch or a folder until the name and the layout have been checked across the whole set.
import { lstat, mkdir, mkdtemp, open, readdir, readlink, rename, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fewAtOnce } from "../../core/at-once.js";
import { folderKey, smallFile } from "./discover.js";
import { cleanupWarning, removeTree } from "../../files/remove-tree.js";
import { badName, checkDetachedFiles, leftBehind, parseWorktrees, rememberBranch, removeWorktreeRecord, worktreeFolder } from "./places.js";
import { firstLine, git, gitWithoutHooks, repoPlaceOf, snapshotTree } from "./snapshot.js";
import { worktreeRecords, worktreeRecordsUnless } from "./worktree-records.js";
import { SKIP_LFS, batchSnapshot, gitBytes, guardCheckout } from "./worktree.js";

/**
 * @typedef {{ id: string, folder: string, common: string, identity: string, head: string, origins?: string[] }} Source
 * @typedef {{ home: string, projectId: string, revision: string, members: readonly Source[], parentSet?: string, projectHome?: string }} Selection
 * @typedef {{ name: string, detached?: boolean, bases?: Record<string, string>, refuse?: (folder: string) => string | null, signal?: AbortSignal | null }} PlanOptions
 */

/** @param {string} file */
async function present(file) {
  try {
    await lstat(file);
    return true;
  } catch (/** @type {any} */ e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}

/** @param {Source} member */
export async function checkSource(member, pinned = true) {
  const place = await repoPlaceOf(member.folder);
  if (!place.repo || folderKey(place.repo) !== folderKey(member.folder) || !place.common || folderKey(place.common) !== folderKey(member.common) ||
      (pinned && place.head !== member.head)) throw new Error("The checkout changed. Read it again before starting: " + member.folder);
  const st = await stat(member.common, { bigint: true });
  if (String(st.dev) + ":" + String(st.ino) !== member.identity) throw new Error("The repository changed: " + member.folder);
}

/** Relative links without a climb cannot lead out of a newly checked out tree, even through another link.
 * @param {string} target @param {string} path */
function checkLink(target, path) {
  if (!target || isAbsolute(target) || /^[\\/]|^[a-z]:/i.test(target) || target.split(/[\\/]/).includes("..")) {
    throw new Error("A link or junction could leave the isolated checkout: " + path);
  }
}

/** Walk without following a junction before asking Git for untracked files on Windows. Prune ignored
 * directories unless the index still tracks files below them, and check only the links Git would capture: one it
 * ignores is never taken. @param {string} cwd @param {AbortSignal | null} signal */
export async function checkLinks(cwd, signal) {
  const index = await gitBytes(["ls-files", "--cached", "-z"], { cwd, signal });
  if (index.code !== 0) throw new Error("Cannot inspect paths before capture: " + cwd);
  const tracked = new Set();
  for (const path of index.out.toString("utf8").split("\0")) {
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) tracked.add(path.slice(0, i));
  }
  let level = [""];
  while (level.length) {
    signal?.throwIfAborted();
    const dirs = [];
    const links = [];
    for (const dir of level) {
      if (dir && await present(join(cwd, dir, ".git"))) continue;
      for (const e of await readdir(join(cwd, dir), { withFileTypes: true })) {
        if (e.name.toLowerCase() === ".git") continue;
        const path = dir ? dir + "/" + e.name : e.name;
        if (e.isSymbolicLink()) links.push(path);
        else if (e.isDirectory()) dirs.push(path);
      }
    }
    if (!dirs.length && !links.length) break;
    const skip = await gitBytes(["check-ignore", "--stdin", "-z"], { cwd, input: Buffer.from([...dirs, ...links].join("\0") + "\0"), signal });
    if (skip.code !== 0 && skip.code !== 1) throw new Error("Cannot inspect ignored paths: " + cwd);
    const ignored = new Set(skip.out.toString("utf8").split("\0"));
    for (const path of links) if (!ignored.has(path)) checkLink(await readlink(join(cwd, path)), path);
    level = dirs.filter((d) => !ignored.has(d) || tracked.has(d));
  }
}

/** Read pins from Git objects. A .gitmodules URL or update command is never used.
 * @param {string} cwd @param {string} commit @param {AbortSignal | null} [signal] */
export async function pinsAt(cwd, commit, signal = null) {
  const tree = await gitBytes(["ls-tree", "-rz", commit], { cwd, signal });
  if (tree.code !== 0) throw new Error("Cannot inspect submodules and links in " + cwd);
  const pins = [];
  for (const line of tree.out.toString("utf8").split("\0")) {
    if (!line.startsWith("160000 ") && !line.startsWith("120000 ")) continue;
    const [meta, path] = line.split("\t");
    if (!path || line !== meta + "\t" + path || /[\\:\r\n\uFFFD]/.test(path) ||
        path.split("/").some((p) => !p || p === "." || p === ".." || p.toLowerCase() === ".git")) {
      throw new Error("Unsupported link or submodule path in " + cwd);
    }
    const [, type, head] = meta.split(" ");
    if (type === "commit") pins.push({ path, head });
    else {
      const target = await gitBytes(["cat-file", "blob", head], { cwd, signal });
      if (target.code !== 0) throw new Error("Cannot inspect a link in " + cwd);
      checkLink(target.out.toString("utf8"), path);
    }
  }
  return pins;
}

/** Never place a member in another's tree. Preserve the project's relative layout wherever possible.
 * @param {Selection} selection @param {string} root */
function destinations({ home, members }, root) {
  /** @type {string[]} */
  const used = [];
  /** @param {string} path */
  const conflicts = (path) => {
    const key = folderKey(path);
    return used.some((p) => p === key || p.startsWith(key + sep) || key.startsWith(p + sep));
  };
  return members.map(({ folder }) => {
    const rel = relative(home, folder);
    const local = rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
    const name = basename(folder);
    if (!name || name.toLowerCase() === ".git") throw new Error("Choose a named checkout folder: " + folder);
    let dest = join(root, local ? rel : name);
    for (let i = 2; conflicts(dest); i++) dest = join(root, name + "-" + i);
    used.push(folderKey(dest));
    return dest;
  });
}

/** Only local branches can name a base. Never pass a user's revision expression to Git.
 * @param {string} folder @param {AbortSignal | null} [signal] */
export async function worktreeBranches(folder, signal = null) {
  const r = await git(["for-each-ref", "--format=%(refname)%09%(objectname)%09%(HEAD)", "refs/heads/"], { cwd: folder, signal });
  if (r.code !== 0 || r.cut) throw new Error("Could not read the branches in " + folder);
  const heads = new Map();
  let current = null;
  for (const line of r.out.split(/\r?\n/)) {
    const [ref, commit, mark] = line.split("\t");
    if (!ref.startsWith("refs/heads/") || !commit) continue;
    const branch = ref.slice("refs/heads/".length);
    heads.set(branch, commit);
    if (mark === "*") current = branch;
  }
  return { heads, current };
}

/** @param {string} name @param {string} other */
const collides = (name, other) => other === name || other.startsWith(name + "/") || name.startsWith(other + "/");

/** @param {Selection} selection @param {PlanOptions} options */
export async function planWorktreeSet(selection, { name, bases = {}, detached = false, refuse = () => null, signal = null }) {
  const problem = badName(name);
  if (problem) throw new Error("Invalid branch name: " + problem);
  if (!selection.members.length) throw new Error("Select the repositories to check out.");
  if (!bases || typeof bases !== "object" || Array.isArray(bases) ||
      Object.keys(bases).some((id) => detached || typeof bases[id] !== "string" || !selection.members.some((m) => m.id === id))) {
    throw new Error("Choose a local base branch for a selected repository.");
  }
  const taken = new Set();
  const facts = await fewAtOnce([...selection.members], async (m) => {
    signal?.throwIfAborted();
    await checkSource(m);
    if (detached) await checkLinks(m.folder, signal);
    const { heads, current } = await worktreeBranches(m.folder, signal);
    const chosen = Object.hasOwn(bases, m.id);
    const from = chosen ? bases[m.id] : current;
    const base = chosen ? heads.get(from) : m.head;
    if (!base) throw new Error("The selected local branch is missing in " + m.folder);
    const pins = await pinsAt(m.folder, base, signal);
    let conflict = false;
    for (const branch of heads.keys()) {
      const key = branch.toLowerCase();
      taken.add(key);
      if (collides(name.toLowerCase(), key)) conflict = true;
    }
    const left = await leftBehind(m.folder);
    if (!left.ok) throw new Error(left.error);
    return { ...m, from, ...(chosen ? { baseHead: base } : {}), ...(conflict ? { conflict } : {}), uncommitted: left.count, pins };
  });

  for (let i = 1; i <= 99; i++) {
    signal?.throwIfAborted();
    const candidate = i === 1 ? name : name + "-" + i;
    if (badName(candidate)) break;
    const key = candidate.toLowerCase();
    if (!detached && [...taken].some((b) => collides(key, b))) continue;
    const root = worktreeFolder(selection.home, candidate);
    const no = refuse(root);
    if (no) throw new Error(no);
    if (await present(root)) continue;
    const dest = destinations(selection, root);
    const members = facts.map((m, j) => ({ ...m, dest: dest[j] }));
    return { ...selection, root, name: candidate, branch: detached ? null : candidate, members };
  }
  throw new Error("There is no common free branch and folder name. Choose another name.");
}

/**
 * @typedef {Awaited<ReturnType<typeof planWorktreeSet>>} SetPlan
 * @typedef {SetPlan["members"][number] & { base: string, commit: string, held: boolean, record: string, directory?: string, checkedOut: boolean, removing?: boolean, parked?: boolean, error?: string, children: Member[] }} Member
 * @typedef {Omit<SetPlan, "members"> & { id: string, owner: string, version: number, phase: string, rootId: string, error: string, members: Member[], disposable?: true, edit?: {heads: Record<string, string>, started: number, written: number} }} WorktreeSet
 * @typedef {{ save: () => void, permit: () => Promise<void> }} Control
 */

/** @param {string} dir */
export async function directoryId(dir) {
  const st = await lstat(resolve(dir), { bigint: true });
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("The worktree folder changed: " + dir);
  return String(st.dev) + ":" + String(st.ino);
}

/** @param {Awaited<ReturnType<typeof git>>} result @param {string} what */
function checked(result, what) {
  if (result.code !== 0 || result.cut) throw new Error(what + ": " + (firstLine(result.error || result.err || result.out) || "Git did not finish."));
  return result.out;
}

/** @param {WorktreeSet} run @param {Member} m */
const hold = (run, m) => "refs/filament/sets/" + run.id + "/" + m.id;
/** @param {WorktreeSet} run @param {Member} m */
const reason = (run, m) => "Filament set " + run.id + " member " + m.id;
/** @param {WorktreeSet} run @param {Member} m */
const aside = (run, m) => join(run.root, ".filament-removing-" + m.id);
/** @param {WorktreeSet} run @param {Member} m */
const detached = (run, m) => join(run.root, ".filament-deleting-" + m.id);

/** The final rename preserves the saved directory identity, even after Git has dropped its record.
 * @param {WorktreeSet} run @param {Member} m */
async function checkDetached(run, m) {
  if (!m.removing || !m.parked || !m.record || !m.directory ||
      await directoryId(run.root) !== run.rootId || await directoryId(detached(run, m)) !== m.directory) {
    throw new Error("The worktree folder changed: " + detached(run, m));
  }
}

/** @param {WorktreeSet} run @param {Member} m */
async function finishDetached(run, m) {
  const pending = detached(run, m);
  await checkSource(m, false);
  if (await present(join(pending, ".git")) && !(await lstat(join(pending, ".git"))).isFile()) {
    throw new Error("The detached checkout has a different Git folder: " + pending);
  }
  await checkDetachedFiles(m.common, pending, m.commit, "set");
  await checkDetached(run, m);
  await removeTree(pending);
}

/** Check the saved layout before following paths from a recovered set. @param {WorktreeSet} run */
export function checkLayout(run) {
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
  const paths = destinations(run, run.root);
  /** @param {Member} m @param {string} dest @returns {boolean} */
  function valid(m, dest) {
    return uuid.test(m.id) && oid.test(m.base) && oid.test(m.commit) && m.dest === dest &&
      folderKey(dest).startsWith(folderKey(run.root) + sep) && m.children.every((child, i) => {
        const pin = m.pins[i];
        return pin && pin.head === child.base && child.commit === child.base &&
          child.folder === join(m.folder, pin.path) && folderKey(child.folder).startsWith(folderKey(m.folder) + sep) &&
          valid(child, join(dest, pin.path));
      });
  }
  if (!uuid.test(run.id) || badName(run.name) || (run.branch !== null && run.branch !== run.name) ||
      !isAbsolute(run.home) || run.root !== worktreeFolder(run.home, run.name) ||
      !run.members.length || run.members.some((m, i) => !valid(m, paths[i]))) {
    throw new Error("Invalid saved worktree set.");
  }
}

/** @param {{ folder: string }} source @param {AbortSignal | null} signal */
export async function cleanSubmodule(source, signal) {
  await checkIndex(source.folder, signal);
  const status = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=all", "--ignore-submodules=none"], { cwd: source.folder, signal });
  if (checked(status, "Could not check the submodule")) throw new Error("A submodule has changes which a builder cannot copy: " + source.folder);
}

/** Git status and worktree remove both trust assume-unchanged and skip-worktree. Do not discard
 * a file or promise to copy all edits while Git is allowed to hide them.
 * @param {string} cwd @param {AbortSignal | null} [signal] */
async function checkIndex(cwd, signal = null) {
  const files = await gitBytes(["ls-files", "-v", "-z"], { cwd, signal });
  if (files.code !== 0 || /(?:^|\0)[a-zS] /.test(files.out.toString("latin1"))) {
    throw new Error("Git's index may hide changes. Check assume-unchanged and skip-worktree in " + cwd);
  }
}

/** A worker's files can change after its report. Never reset a staged edit or remove an ignored file.
 * @param {string} cwd @param {string} head @param {boolean} removing */
export async function checkReport(cwd, head, removing) {
  await checkIndex(cwd);
  await checkLinks(cwd, null);
  const snap = await snapshotTree(cwd, { name: "verify-worker", previous: head, keep: false });
  if (!snap.ok || snap.left?.length || snap.at !== head) throw new Error("The worker's files changed since its report in " + cwd);
  if (removing) {
    const staged = await git(["diff", "--cached", "--quiet", "HEAD", "--"], { cwd });
    const ignored = await git(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"], { cwd });
    if (staged.code !== 0 || checked(ignored, "Could not check ignored files")) throw new Error("The worker has staged or ignored files in " + cwd);
  }
}

/** A retained creation record starts with the null old object ID. An empty log or one
 * starting mid-history can result from expiry. Never use either to authorize deletion.
 * @param {Member} m @param {string} branch */
async function expiredCreation(m, branch) {
  // A missing log can mean a replacement branch created with logging off. Git's
  // log format omits the old ID, so require an actual file and inspect its prefix.
  const path = join(m.common, "logs", branch);
  if (!(await lstat(path).catch(() => null))?.isFile()) return false;
  const file = await open(path, "r");
  try {
    const prefix = Buffer.alloc(m.base.length + 1);
    const { bytesRead } = await file.read(prefix, 0, prefix.length, 0);
    if (bytesRead === 0) return true;
    const old = prefix.toString("ascii", 0, m.base.length);
    return bytesRead === prefix.length && prefix[m.base.length] === 32 && /^[a-f0-9]+$/.test(old) && !/^0+$/.test(old);
  } finally {
    await file.close();
  }
}

/** Check both refs written in the one transaction, including after a crash before its checkpoint.
 * @param {WorktreeSet} run @param {Member} m @param {boolean} [restore] */
export async function checkHold(run, m, restore = false) {
  const ref = hold(run, m);
  const branch = run.branch && "refs/heads/" + run.branch;
  const list = checked(await git(["for-each-ref", "--format=%(refname) %(objectname) %(symref)", ref, ...(branch ? [branch] : [])],
    { cwd: m.folder }), "Could not check the saved base");
  const refs = new Map(list.split(/\r?\n/).map((line) => {
    const [name, oid, sym] = line.split(" ");
    return [name, sym ? "" : oid];
  }));
  if (!refs.has(ref) && !restore && !m.record) return false;
  if (refs.get(ref) !== m.base || (branch && (restore ? refs.get(branch) !== m.commit : !refs.get(branch)))) {
    throw new Error("The branch or its saved base changed in " + m.folder);
  }
  if (branch) {
    const marker = reason(run, m);
    const entry = await git(["log", "-g", "-1", "--format=%gs", "--fixed-strings", "--grep-reflog=" + marker, branch, "--"], { cwd: m.folder });
    const keeping = run.phase === "ready" || run.phase === "archiving" || run.phase === "restoring";
    if (entry.code === 0 && entry.out === marker) return true;
    if (entry.code !== 0 || entry.out || !keeping || !m.held || !await expiredCreation(m, branch)) {
      throw new Error("Could not verify who created the branch in " + m.folder);
    }
  }
  return true;
}

/** @param {Member} m @param {AbortSignal | null} signal @param {string | null} [batch] */
export async function builderBase(m, signal, batch = null) {
  await checkSource(m);
  await checkIndex(m.folder, signal);
  await checkLinks(m.folder, signal);
  const snap = batch ? await batchSnapshot(m.folder, batch, m.id, signal) : await snapshotTree(m.folder, { name: "set-" + m.id, keep: false, signal });
  if (!snap.ok || !snap.at || snap.left?.length) throw new Error(snap.error || "The entire working folder could not be captured: " + m.folder);
  if (snap.parent !== m.head) throw new Error("The checkout changed during capture: " + m.folder);
  if (JSON.stringify(await pinsAt(m.folder, snap.at, signal)) !== JSON.stringify(m.pins)) throw new Error("The builder cannot copy a changed submodule or embedded repository: " + m.folder);
  await checkSource(m);
  return snap.at;
}

/** The lock reason and Git's private record identify the owned worktree, even after a restart.
 * @param {WorktreeSet} run @param {Member} m */
export async function memberRecord(run, m) {
  const directory = await directoryId(m.dest);
  if (m.directory && directory !== m.directory) throw new Error("The worktree folder changed: " + m.dest);
  const dot = await smallFile(join(m.dest, ".git"), 8192);
  const entry = /^gitdir: ([^\r\n]+)\s*$/.exec(dot);
  const record = entry && resolve(m.dest, entry[1]);
  if (!record || folderKey(dirname(record)) !== folderKey(join(m.common, "worktrees"))) throw new Error("Unexpected worktree record: " + m.dest);
  const id = await directoryId(record);
  const common = (await smallFile(join(record, "commondir"), 8192)).trim();
  const back = (await smallFile(join(record, "gitdir"), 8192)).trim();
  const locked = await present(join(record, "locked")) ? await smallFile(join(record, "locked"), 8192) : null;
  const unlocked = locked === null && m.removing && m.record === id;
  const registered = m.parked && m.removing && m.dest === detached(run, m) ? aside(run, m) : m.dest;
  if ((m.record && id !== m.record) || folderKey(resolve(record, back)) !== folderKey(join(registered, ".git")) ||
      folderKey(resolve(record, common)) !== folderKey(m.common) || (!unlocked && locked?.trim() !== reason(run, m))) {
    throw new Error("The worktree's ownership changed: " + m.dest);
  }
  return { id, record, unlocked, directory };
}

/** @param {WorktreeSet} run @param {Member} m */
async function ownRecord(run, m) {
  const saved = await memberRecord(run, m);
  const dir = await repoPlaceOf(m.dest);
  if (!dir.repo || folderKey(dir.repo) !== folderKey(m.dest) || !dir.common || folderKey(dir.common) !== folderKey(m.common) ||
      !dir.gitDir || folderKey(dir.gitDir) !== folderKey(saved.record)) throw new Error("Git no longer identifies this checkout: " + m.dest);
  return { ...saved, head: dir.head };
}

/** @param {WorktreeSet} run @param {Member} m @param {Control} control */
export async function reconcileMember(run, m, { permit }) {
  await worktreeRecords(m.folder, { alone: true }, async () => {
    await permit();
    m.held = await checkHold(run, m);
    if (!m.held) return;
    const cwd = m.folder;
    const trees = checked(await git(["worktree", "list", "--porcelain", "-z"], { cwd }), "Could not list worktrees");
    const paths = new Set(parseWorktrees(trees).map((w) => folderKey(w.path)));
    const moved = m.removing && paths.has(folderKey(aside(run, m)));
    const pending = detached(run, m);
    if (m.parked && m.removing && await present(pending)) {
      await checkDetached(run, m);
      if (paths.has(folderKey(pending)) || paths.has(folderKey(m.dest)) || await present(m.dest) || await present(aside(run, m))) {
        throw new Error("The worktree folder is occupied: " + pending);
      }
      // With a record, restore its checkout for the usual lock and clean checks. Otherwise finish cleanup.
      if (moved) {
        await memberRecord(run, { ...m, dest: pending });
        await rename(pending, aside(run, m));
      } else await finishDetached(run, m);
    }
    const at = moved ? { ...m, dest: aside(run, m) } : m;
    if (!paths.has(folderKey(at.dest))) {
      if (m.record && (!m.removing || await present(m.dest) || await present(aside(run, m)))) throw new Error("The worktree record disappeared: " + m.dest);
      m.record = "";
      m.directory = "";
      m.parked = m.removing = m.checkedOut = false;
      return;
    }
    if (await directoryId(run.root) !== run.rootId) throw new Error("The worktree set's folder changed.");
    const record = await ownRecord(run, at);
    if (record.unlocked) checked(await gitWithoutHooks(["worktree", "lock", "--reason", reason(run, m), at.dest], { cwd }), "Could not lock " + at.dest);
    m.record = record.id;
    m.directory = record.directory;
    m.parked = m.removing = !!moved;
    // Between worktree add --no-checkout and read-tree Git reports the entire tree as deleted.
    // Complete only an empty, never handed out checkout. Leave any partial or edited tree for inspection.
    if (!moved && !m.checkedOut && record.head === m.commit && (await readdir(m.dest)).every((file) => file === ".git")) {
      const seeded = await present(join(record.record, "index"));
      if (seeded) checked(await git(["diff-index", "--cached", "--quiet", m.commit, "--"], { cwd: m.dest }), "The unfinished index changed");
      await fill(run, m, permit, true, seeded);
    }
  });
}

/** Create the private base reference and, on a branched start, the new branch together. A name taken
 * since the preview makes the transaction fail. Never remove a branch on the strength of its name.
 * @param {WorktreeSet} run @param {Member} m @param {Control} control @param {AbortSignal | null} signal */
export async function createMember(run, m, { permit, save }, signal, submodule = false, files = m.commit) {
  const cwd = m.folder;
  const added = await worktreeRecordsUnless(cwd, { alone: true }, signal, async () => {
    await permit();
    await checkSource(m, !m.held);
    if (await directoryId(run.root) !== run.rootId) throw new Error("The destination changed: " + run.root);
    let dir = run.root;
    for (const part of relative(run.root, dirname(m.dest)).split(sep).filter(Boolean)) {
      dir = join(dir, part);
      await mkdir(dir).catch((/** @type {any} */ e) => { if (e.code !== "EEXIST") throw e; });
      await directoryId(dir);
    }
    if (await present(m.dest)) {
      await directoryId(m.dest);
      if (!submodule || (await readdir(m.dest)).length) throw new Error("The destination changed: " + m.dest);
    }
    signal?.throwIfAborted();
    if (!m.held) {
      const verify = m.baseHead && m.from ? "verify refs/heads/" + m.from + " " + m.baseHead + "\n" : "";
      const input = verify + "create " + hold(run, m) + " " + m.base + "\n" + (run.branch ? "create refs/heads/" + run.branch + " " + m.base + "\n" : "");
      checked(await gitWithoutHooks(["update-ref", "--no-deref", "--create-reflog", "-m", reason(run, m), "--stdin"], { cwd, input }), "Could not reserve the base in " + cwd);
      m.held = true;
      save();
      signal?.throwIfAborted();
    }
    await permit();
    await checkHold(run, m, true);
    const where = run.branch ? [m.dest, run.branch] : ["--detach", m.dest, m.commit];
    checked(await gitWithoutHooks(["worktree", "add", "--no-checkout", "--lock", "--reason", reason(run, m), ...where], { cwd }), "Could not add " + m.dest);
    const record = await ownRecord(run, m);
    m.record = record.id;
    m.directory = record.directory;
    save();
    if (record.head !== m.commit) throw new Error("The branch moved while adding " + m.dest);
    if (m.from && run.branch) rememberBranch(record.record, m.from);
    return true;
  });
  if (!added) throw new Error("Worktree creation stopped.");
  await fill(run, m, permit, !run.branch, false, files);
  save();
}

/** @param {WorktreeSet} run @param {Member} m @param {Control["permit"]} permit @param {boolean} pointers */
async function fill(run, m, permit, pointers, seeded = false, files = m.commit) {
  // Build an index for the new checkout and write only missing files. Do not reset files another process put there.
  await permit();
  const { record, head } = await ownRecord(run, m);
  if (head !== m.commit || (!seeded && await present(join(record, "index")))) throw new Error("The checkout or its index changed: " + m.dest);
  const opts = { cwd: m.dest, timeoutMs: 300000, env: pointers ? { GIT_LFS_SKIP_SMUDGE: "1" } : undefined };
  const local = ["--git-dir=" + record, "--work-tree=" + m.dest, "-c", "submodule.recurse=false"];
  if (!seeded) checked(await gitWithoutHooks([...local, "read-tree", m.commit], opts), "Could not prepare " + m.dest);
  await ownRecord(run, m);
  if (files === m.commit) {
    await guardCheckout(m.dest, files);
    checked(await gitWithoutHooks([...local, ...(pointers ? SKIP_LFS : []), "checkout-index", "--all"], opts), "Could not check out " + m.dest);
  } else {
    // The real index stays at the developer's commit. Materialize the turn's files
    // from a separate index so its uncommitted edits stay uncommitted.
    const dir = await mkdtemp(join(record, "fork-"));
    const index = join(dir, "index");
    const temp = { ...opts, env: { GIT_INDEX_FILE: index } };
    try {
      checked(await gitWithoutHooks([...local, "read-tree", files], temp), "Could not read the snapshot for " + m.dest);
      await ownRecord(run, m);
      await guardCheckout(m.dest, files);
      checked(await gitWithoutHooks([...local, "checkout-index", "--all"], temp), "Could not check out " + m.dest);
    } finally {
      await removeTree(dir, { tries: 3 }).catch(cleanupWarning);
    }
  }
  m.checkedOut = true;
}

/** A turn may use a checkout with edits and commits, but never a substitute folder or branch.
 * @param {WorktreeSet} run @param {Member} m */
export async function memberHead(run, m) {
  const { head } = await ownRecord(run, m);
  const ref = await git(["symbolic-ref", "-q", "HEAD"], { cwd: m.dest });
  if (!head || (run.branch ? ref.code !== 0 || ref.out !== "refs/heads/" + run.branch : ref.code !== 1 || head !== m.base)) {
    throw new Error("The worktree is on a different branch or commit: " + m.dest);
  }
  return head;
}

/** @param {WorktreeSet} run @param {Member} m */
export async function cleanMember(run, m, files = m.commit) {
  await checkSource(m, false);
  if (await directoryId(run.root) !== run.rootId) throw new Error("The worktree set's folder changed.");
  await checkHold(run, m);
  const head = await memberHead(run, m);
  if (files !== m.commit) {
    await checkReport(m.dest, files, true);
    return head;
  }
  await checkIndex(m.dest);
  const status = await git(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=all", "--ignored=matching", "--ignore-submodules=none"], { cwd: m.dest });
  if (checked(status, "Could not check " + m.dest)) throw Object.assign(new Error("The worktree still has changes or ignored files: " + m.dest), { uncommitted: true });
  return head;
}

/** @param {WorktreeSet} run @param {Member} m @param {Control} control */
export async function removeMember(run, m, { save, permit }) {
  await worktreeRecords(m.folder, { alone: true }, async () => {
    await permit();
    // Git reports a missing gitlink directory as a deletion. Put back just the empty placeholder
    // left by checkout-index, after removing the child's checkout and verifying the parent.
    if (!m.parked && m.children.length) {
      await ownRecord(run, m);
      for (const child of m.children) {
        await directoryId(dirname(child.dest));
        if (!await present(child.dest)) await mkdir(child.dest);
        await directoryId(child.dest);
        if ((await readdir(child.dest)).length) throw new Error("The submodule folder still has files: " + child.dest);
      }
    }
    const cwd = m.folder;
    m.removing = true;
    save();
    await permit();
    const parked = aside(run, m);
    let at = m.parked ? { ...m, dest: parked } : m;
    const head = await cleanMember(run, at);
    if (head !== m.commit) throw new Error("The checkout changed before removal: " + m.dest);
    if (!m.parked && await present(parked)) throw new Error("The temporary folder is occupied: " + parked);
    checked(await gitWithoutHooks(["worktree", "unlock", at.dest], { cwd }), "Could not unlock " + at.dest);
    try {
      // Move with Git so its record still points back after a crash. Writers using the original
      // path can no longer add ignored files between the last inspection and the removal.
      if (!m.parked) {
        checked(await gitWithoutHooks(["worktree", "move", m.dest, parked], { cwd }), "Could not move aside " + m.dest);
        m.parked = true;
        at = { ...m, dest: parked };
        save();
      }
      await permit();
      if (await cleanMember(run, at) !== m.commit) throw new Error("The checkout changed before removal: " + parked);
      const pending = detached(run, m);
      if (await present(pending)) throw new Error("The temporary folder is occupied: " + pending);
      await rename(parked, pending);
      const moved = { ...m, dest: pending };
      try {
        if (await cleanMember(run, moved) !== m.commit) throw new Error("The checkout changed before removal: " + pending);
        await checkDetached(run, m);
        const failure = await removeWorktreeRecord(cwd, parked, await memberRecord(run, moved), { withoutHooks: true });
        if (failure !== null) throw new Error("Could not remove " + parked + ": " + failure);
      } catch (error) {
        if (!await present(parked) && await memberRecord(run, moved).catch(() => null)) await rename(pending, parked);
        throw error;
      }
      await checkDetached(run, m);
      await finishDetached(run, m);
    } catch (error) {
      const record = await ownRecord(run, at).catch(() => null);
      if (record?.unlocked) {
        const lock = await gitWithoutHooks(["worktree", "lock", "--reason", reason(run, m), at.dest], { cwd });
        checked(lock, String(error) + ". Could not restore the lock on " + at.dest);
      }
      throw error;
    }
    m.record = "";
    m.directory = "";
    m.parked = m.removing = false;
    m.checkedOut = false;
    save();
  });
}

/** @param {WorktreeSet} run @param {Member} m @param {Control} control */
export async function releaseMember(run, m, { save, permit }) {
  if (run.phase !== "discarding") throw new Error("Only discarding a set can release its refs.");
  await worktreeRecords(m.folder, { alone: true }, async () => {
    await permit();
    await checkSource(m, false);
    const cwd = m.folder;
    const refs = ["delete " + hold(run, m) + " " + m.base];
    if (run.branch) {
      const trees = checked(await git(["worktree", "list", "--porcelain", "-z"], { cwd }), "Could not list worktrees");
      if (parseWorktrees(trees).some((w) => w.branch === run.branch)) throw new Error("The branch is still checked out: " + run.branch);
      refs.push("delete refs/heads/" + run.branch + " " + m.base);
    }
    await checkHold(run, m, true);
    checked(await gitWithoutHooks(["update-ref", "--no-deref", "--stdin"], { cwd, input: refs.join("\n") + "\n" }), "The branch or its base changed");
    m.held = false;
    save();
  });
}

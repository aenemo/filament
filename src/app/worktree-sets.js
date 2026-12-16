// @ts-check
// A repository set has a durable owner before the first checkout. Each checkpoint is synchronous and short.
// A failure stops new acquisitions, waits for any in progress, and keeps uncertain ownership visible.
import { removeTree } from "../files/remove-tree.js";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, rmdir } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fewAtOnce } from "../core/at-once.js";
import { findUpstream } from "../core/routing.js";
import { agentFolders } from "../adapters/agents/acp/bridge.js";
import { agentSessionOf } from "./engine.js";
import { folderKey } from "../adapters/git/discover.js";
import {
  builderBase, checkHold, checkLayout, checkLinks, checkReport, cleanMember, cleanSubmodule, createMember, directoryId, memberHead, pinsAt, planWorktreeSet,
  reconcileMember, releaseMember, removeMember,
} from "../adapters/git/worktree-set.js";
import { captureTaskWork, changedFiles, keepTaskWork, redoOnto, resetLane } from "../adapters/git/worktree.js";
import { createProjectRepositories } from "./project-repositories.js";
import { checkWorker, planWorker, stageRewind, verifyInputs, workerFiles, writeChanges, undoChanges } from "./worktree-apply.js";
import { allMembers, snapshotAt } from "./worktree-folders.js";
import { newFolderRefusal } from "./agent/turn.js";

/** @typedef {import("../adapters/git/worktree-set.js").WorktreeSet} WorktreeSet */
/** @typedef {import("../adapters/git/worktree-set.js").SetPlan} SetPlan */
/** @typedef {import("../adapters/git/worktree-set.js").Member} Member */
/** @typedef {(run: WorktreeSet) => string} Bind */
/** @typedef {{name: string, made?: boolean, preview?: string, repositories: {revision: string, ids: string[], bases?: Record<string,string>}}} StartRequest */
/** @typedef {(run: WorktreeSet) => Promise<void>} PrepareFiles */
/** @typedef {Map<string, {head: string, base: string, files?: string}>} Snapshots */
/** @typedef {{signal?: AbortSignal | null, bind?: Bind | null, prepareFiles?: PrepareFiles | null, snapshots?: Snapshots, batch?: string | null}} CreateOptions */
/** @typedef {CreateOptions & {owner?: string, detached?: boolean, history?: Record<string,{head: string, at: string}>}} DeriveOptions */
/** @typedef {{id: string, prefix: string, repo: string, dest: string, base: string, head: string}} WorkerMember */
/** @typedef {{id: string, root: string, members: WorkerMember[], remote?: {owner: string, rootId: string}}} WorkerSet */
/** @typedef {{set: WorkerSet, base: string, head: string, files: import("../adapters/git/worktree.js").ChangedFile[]}} WorkerReport */

/** Used for comparing checks with a whole result, never passed to Git.
 * @param {WorkerSet} set */
function versionOf(set, base = false) {
  const commits = set.members.map((m) => [m.id, base ? m.base : m.head]);
  return "set-" + createHash("sha256").update(JSON.stringify(commits)).digest("hex");
}

/** A second request (including recovery) cannot start while a Git write is in flight. */
const active = new Set();
/** A child holds its parent against removal but leaves it available to readers. */
const deriving = new Set();
/** @param {string} id */
const unavailable = (id) => active.has(id) && !deriving.has(id);
/** Starts on the same parent pick a free branch one after another, across service instances.
 * @type {Map<string, Promise<WorktreeSet>>} */
const starting = new Map();

/** @param {SetPlan["members"][number]} m @returns {Member} */
const pending = (m) => ({ ...m, base: m.baseHead ?? m.head, commit: m.baseHead ?? m.head, held: false, record: "", checkedOut: false, children: [] });

/** A gitlink always names a detached checkout, even in a branched set.
 * @param {WorktreeSet} run @param {Member | null} parent */
const scope = (run, parent) => parent ? { ...run, branch: null } : run;

/** @template T @param {string} id @param {() => Promise<T>} work */
async function exclusive(id, work) {
  if (active.has(id)) throw new Error("The worktree set is busy.");
  active.add(id);
  try { return await work(); }
  finally { active.delete(id); }
}

/** Work in common-directory order, never holding a record lock across another acquisition.
 * @param {WorktreeSet} run @param {(m: Member) => Promise<void>} work @param {AbortSignal | null} [signal] */
async function together(run, work, signal = null) {
  let failed = false;
  /** @type {unknown} */
  let error;
  await fewAtOnce([...run.members].sort((a, b) => a.common.localeCompare(b.common)), async (m) => {
    if (failed) return;
    try {
      signal?.throwIfAborted();
      await work(m);
    } catch (e) {
      if (!failed) error = e;
      failed = true;
    }
  });
  if (failed) throw error;
  signal?.throwIfAborted();
}

/** Check the directories between repositories before removing even the first checkout.
 * @param {WorktreeSet} run @param {boolean} [clearOutput] */
async function checkRoot(run, clearOutput = false) {
  if (await directoryId(run.root) !== run.rootId) throw new Error("The worktree set's root changed.");
  const dirs = new Set([run.root]);
  const names = new Set();
  for (const { dest } of run.members) {
    for (let path = dest; path !== run.root; path = dirname(path)) {
      const parent = dirname(path);
      if (parent === path) throw new Error("Invalid worktree layout.");
      names.add(folderKey(path));
      dirs.add(parent);
    }
  }
  for (const dir of dirs) {
    await directoryId(dir);
    for (const name of await readdir(dir)) {
      const path = join(dir, name);
      if (names.has(folderKey(path))) continue;
      if (!clearOutput || !run.disposable || name.toLowerCase() === ".git") {
        throw Object.assign(new Error("A file or folder is outside the checkouts: " + path), { uncommitted: true });
      }
      // A private check starts with empty intervening directories. Never clean a chat's files here.
      if (await directoryId(run.root) !== run.rootId) throw new Error("The check's root changed.");
      await directoryId(dir);
      await removeTree(path);
    }
  }
}

/** Only remove empty folders. An extra file belongs to whoever left it there. @param {WorktreeSet} run */
async function removeRoot(run) {
  if (!run.rootId) return;
  const current = await directoryId(run.root).catch((/** @type {any} */ e) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
  if (current === null) {
    run.rootId = "";
    return;
  }
  if (current !== run.rootId) throw new Error("The worktree set's root changed.");
  const dirs = new Set();
  for (const m of run.members) {
    for (let dir = dirname(m.dest); dir !== run.root; dir = dirname(dir)) {
      if (dirname(dir) === dir) throw new Error("Invalid worktree layout.");
      dirs.add(dir);
    }
  }
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      await directoryId(dir);
      await rmdir(dir);
    } catch (/** @type {any} */ e) { if (e.code !== "ENOENT") throw e; }
  }
  await rmdir(run.root);
  run.rootId = "";
}

/**
 * @param {{ config: { get: () => any }, memory: { archive: import("../services/memory/archive.js").Archive },
 *   inUse: (owner: string, root: string, id: string) => string | null }} deps
 */
export function createWorktreeSets({ config, memory, inUse }) {
  const repositories = createProjectRepositories({ config, memory });

  /** An archived child needs its parent again only on restore. Never discard that parent.
   * @param {WorktreeSet} run @param {boolean} [discard] */
  function checkUse(run, discard = run.phase === "discarding") {
    const why = inUse(run.owner, run.root, run.id);
    if (why) throw new Error(why);
    const child = memory.archive.worktreeSets().find((other) =>
      other.parentSet === run.id && (discard || !other.branch || other.phase !== "archived"));
    if (child) throw new Error("The worktree set " + (child.branch || child.root) + " still uses these checkouts.");
  }

  /** @param {WorktreeSet} run */
  function validate(run) {
    checkLayout(run);
    const no = newFolderRefusal(config.get(), run.root, { from: run.home });
    if (no) throw new Error(no);
  }

  /** @param {string} id @returns {WorktreeSet} */
  function read(id) {
    const run = id && memory.archive.worktreeSets(id)[0];
    if (!run) throw new Error("No such worktree set.");
    return run;
  }
  /** @param {WorktreeSet} run */
  const save = (run) => memory.archive.keepWorktreeSet(run);

  /** Recheck the current grants after waiting in Git's per-repository queue.
   * @param {WorktreeSet} run @param {Member} m @param {Member | null} parent */
  function control(run, m, parent) {
    return {
      save: () => save(run),
      async permit() {
        await repositories.confirm(m, parent);
        validate(run);
        if (run.phase === "archiving" || run.phase === "discarding") checkUse(run);
        else if (await directoryId(run.root) !== run.rootId) throw new Error("The worktree set's root changed.");
      },
    };
  }

  /** Verify every pin from the initialized local checkout before reserving a branch.
   * @param {WorktreeSet} run @param {Member} m @param {Member | null} parent @param {AbortSignal | null} signal */
  async function prepare(run, m, parent, signal) {
    signal?.throwIfAborted();
    await repositories.confirm(m, parent);
    if (run.phase === "restoring") {
      await checkHold(scope(run, parent), m, true);
      if (m.pins.length !== m.children.length) throw new Error("An archived submodule is missing.");
    } else {
      for (const pin of m.pins) {
        const folder = join(m.folder, pin.path);
        const source = await repositories.submodule(m, folder).catch((e) => {
          throw new Error("Initialize the local submodule at " + folder + " before starting. " + e.message);
        });
        if (source.head !== pin.head) throw new Error("The local submodule is at a different commit: " + folder);
        if (!run.branch) await cleanSubmodule(source, signal);
        const pins = await pinsAt(folder, pin.head, signal);
        m.children.push(pending({ ...source, folder, id: randomUUID(), dest: join(m.dest, pin.path), pins, from: null, uncommitted: null }));
      }
    }
    for (const child of m.children) await prepare(run, child, m, signal);
  }

  /** @param {WorktreeSet} run @param {Member} m @param {Member | null} parent @param {AbortSignal | null} signal */
  async function checkout(run, m, parent, signal, files = m.commit) {
    signal?.throwIfAborted();
    await createMember(scope(run, parent), m, control(run, m, parent), signal, !!parent, files);
    for (const child of m.children) await checkout(run, child, m, signal);
  }

  /** No member can be handed to a caller before all the others have finished.
   * @param {WorktreeSet} run @param {Member} m @param {Member | null} parent */
  async function verifyNew(run, m, parent, files = m.commit) {
    await repositories.confirm(m, parent);
    if (!m.checkedOut || m.children.length !== m.pins.length || await cleanMember(scope(run, parent), m, files) !== m.commit) {
      throw new Error("The checkout changed before launch: " + m.dest);
    }
    for (const child of m.children) await verifyNew(run, child, m);
  }

  /** @param {import("../adapters/git/worktree-set.js").Selection} selection @param {import("../adapters/git/worktree-set.js").PlanOptions} options */
  const plan = (selection, options) => planWorktreeSet(selection, {
    ...options, refuse: (dest) => newFolderRefusal(config.get(), dest, { from: selection.home }),
  });

  /** @param {WorktreeSet} run @param {unknown} error */
  function left(run, error) {
    run.error = error instanceof Error ? error.message : String(error);
    save(run);
    throw Object.assign(new Error(run.error + " The worktree set needs attention."), { setId: run.id });
  }

  /** A failed child protects its enclosing checkout from removal.
   * @param {WorktreeSet} run @param {Member[]} members @param {Member | null} parent */
  async function release(run, members, parent) {
    const errors = [];
    const group = scope(run, parent);
    for (const m of [...members].reverse()) {
      delete m.error;
      try {
        await release(run, m.children, m);
        const gate = control(run, m, parent);
        await reconcileMember(group, m, gate);
        save(run);
        if (m.record) await removeMember(group, m, gate);
        if (m.held && run.phase === "discarding") await releaseMember(group, m, gate);
      } catch (error) {
        m.error = error instanceof Error ? error.message : String(error);
        errors.push(m.error);
      }
    }
    if (errors.length) throw new Error(errors.join("\n"));
  }

  /** @param {WorktreeSet} run */
  async function unwind(run) {
    validate(run);
    checkUse(run);
    await release(run, run.members, null);
    checkUse(run);
    await removeRoot(run);
    if (run.phase === "discarding") memory.archive.forgetWorktreeSet(run);
    else {
      run.phase = "archived";
      run.error = "";
      save(run);
    }
  }

  /** @param {WorktreeSet} run @param {CreateOptions} [options] */
  async function make(run, { signal = null, bind = null, prepareFiles = null, snapshots, batch } = {}) {
    const restoring = run.phase === "restoring";
    try {
      validate(run);
      signal?.throwIfAborted();
      await together(run, (m) => prepare(run, m, null, signal), signal);
      if (!restoring && (!run.branch || snapshots)) await together(run, async (m) => {
        const prior = snapshots?.get(m.id);
        if (run.branch && !prior) throw new Error("Missing snapshot for " + m.folder);
        if (prior && prior.head !== m.head) throw new Error("The source branch moved during the check: " + m.folder);
        m.base = m.commit = prior?.base || await builderBase(m, signal, batch);
      }, signal);
      validate(run);
      save(run);
      signal?.throwIfAborted();
      await mkdir(run.root);
      run.rootId = await directoryId(run.root);
      save(run);
      await together(run, (m) => checkout(run, m, null, signal, snapshots?.get(m.id)?.files), signal);
      await together(run, (m) => verifyNew(run, m, null, snapshots?.get(m.id)?.files), signal);
      if (snapshots && !run.branch) for (const m of run.members) snapshots.set(m.id, { head: m.head, base: m.base });
      if (prepareFiles) {
        await prepareFiles(run);
        if (await directoryId(run.root) !== run.rootId) throw new Error("The worktree set's root changed.");
        await together(run, async (m) => {
          await repositories.confirm(m);
          if (await memberHead(run, m) !== m.commit) throw new Error("The checkout changed before launch: " + m.dest);
        }, signal);
      }
      validate(run);
      // The first chat and the set belong to each other in the same commit. Until it lands the
      // durable state is still "creating", which startup can unwind without an orphan chat.
      return memory.archive.transaction(() => {
        const ready = { ...run, phase: "ready", error: "" };
        if (bind) ready.owner = bind(ready);
        if (!ready.owner || typeof ready.owner !== "string") throw new Error("The worktree set has no owner.");
        save(ready);
        return ready;
      });
    } catch (error) {
      run.phase = restoring ? "archiving" : "discarding";
      save(run);
      try {
        if (run.rootId) await unwind(run);
        else if (restoring) {
          run.phase = "archived";
          save(run);
        } else memory.archive.forgetWorktreeSet(run);
      } catch (e) {
        const why = error instanceof Error ? error.message : String(error);
        const cleanup = e instanceof Error ? e.message : String(e);
        run.error = why + " Cleanup at " + run.root + " needs attention. " + cleanup;
        save(run);
        throw Object.assign(error instanceof Error ? error : new Error(), { message: run.error, setId: run.id });
      }
      throw error;
    }
  }

  /** @param {SetPlan} prepared @param {string} owner @param {CreateOptions} [options] */
  async function create(prepared, owner, options = {}) {
    if (!owner) throw new Error("A worktree set needs an owner.");
    options.signal?.throwIfAborted();
    /** @type {WorktreeSet} */
    const run = {
      ...prepared, id: randomUUID(), owner, version: 0, phase: "creating", rootId: "", error: "",
      ...(!prepared.branch && options.snapshots ? { disposable: /** @type {const} */ (true) } : {}),
      members: prepared.members.map(pending),
    };
    const keys = ["folder:" + folderKey(run.root)];
    if (run.branch) for (const m of run.members) keys.push("branch:" + folderKey(m.common) + ":" + run.branch.toLowerCase());
    memory.archive.keepWorktreeSet(run, keys.sort());
    return exclusive(run.id, () => make(run, options));
  }

  /** @param {string} cwd @param {StartRequest} request @param {string} model @param {AbortSignal | null} signal */
  async function planStart(cwd, request, model, signal) {
    const { name, repositories: selected } = request;
    if (!selected || typeof selected.revision !== "string" || !Array.isArray(selected.ids) || typeof name !== "string") {
      throw Object.assign(new Error("Choose a worktree name and the repositories to include."), { status: 400 });
    }
    const selection = await repositories.freeze(cwd, selected.revision, selected.ids);
    const prepared = await plan(selection, { name: name.trim(), signal, bases: selected.bases });
    const cfg = config.get();
    const agent = model && agentSessionOf(cfg, model);
    if (agent && !agentFolders(findUpstream(cfg, agent)?.acp).permitted(prepared.root)) {
      throw Object.assign(new Error("The new worktree is outside this coding agent's allowed folders. Choose another agent or project."), { status: 403 });
    }
    const members = prepared.members.map((m) => ({
      id: m.id, folder: m.folder, dest: m.dest, from: m.from, base: m.baseHead ?? m.head,
      uncommitted: m.uncommitted, submodules: m.pins.length, conflict: !!m.conflict,
    }));
    const preview = createHash("sha256").update(JSON.stringify([selection.revision, prepared.name, prepared.root,
      members.map((m) => [m.id, m.dest, m.from, m.base])])).digest("hex");
    return { prepared, view: { name: prepared.name, root: prepared.root, members, preview } };
  }

  /** @param {string} cwd @param {StartRequest} request @param {string} [model] */
  async function preview(cwd, request, model = "") {
    const { prepared, view } = await planStart(cwd, request, model, null);
    if (prepared.members.some((m) => m.pins.length)) {
      const run = { ...prepared, id: "", owner: "", version: 0, phase: "creating", rootId: "", error: "", members: prepared.members.map(pending) };
      await together(run, (m) => prepare(run, m, null, null));
    }
    return view;
  }

  /** @param {string} cwd @param {StartRequest} request @param {Bind} bind @param {AbortSignal} signal @param {string} [model] */
  async function start(cwd, request, bind, signal, model = "") {
    const { prepared, view } = await planStart(cwd, request, model, signal);
    if (prepared.name !== request.name.trim() && request.made !== true) {
      throw Object.assign(new Error("That branch or folder is taken. Choose another name."), { status: 409, extra: { free: prepared.name } });
    }
    if (request.preview !== undefined && request.preview !== view.preview) {
      throw Object.assign(new Error("The worktree preview changed. Check the branches and folders again."), { status: 409 });
    }
    return create(prepared, "pending-" + randomUUID(), { bind, signal });
  }

  /** Verify every saved member, including initialized submodules. @param {WorktreeSet} run */
  async function verifyMembers(run, checked = false) {
    /** @type {Map<string, string>} */
    const heads = new Map();
    /** @param {Member} m @param {Member | null} parent */
    async function verify(m, parent) {
      if (!m.checkedOut || !m.record || !m.directory || m.children.length !== m.pins.length) throw new Error("Incomplete checkout: " + m.dest);
      await repositories.confirm(m, parent);
      if (checked && parent) await cleanSubmodule({ folder: m.dest }, null);
      heads.set(m.dest, await memberHead(scope(run, parent), m));
      for (const child of m.children) await verify(child, m);
    }
    await together(run, (m) => verify(m, null));
    return Object.fromEntries(heads);
  }

  /** @param {string} id @param {string} cwd */
  async function verified(id, cwd) {
    const run = read(id);
    validate(run);
    if (run.phase !== "ready" || unavailable(id) || folderKey(cwd) !== folderKey(run.root) || await directoryId(run.root) !== run.rootId) {
      throw new Error(run.error || "The worktree set is not ready.");
    }
    const heads = await verifyMembers(run);
    if (read(id).version !== run.version || unavailable(id)) throw new Error("The worktree set changed during launch.");
    return { run, heads };
  }

  /** @param {string} id @param {string} cwd */
  async function ready(id, cwd) {
    return (await verified(id, cwd)).run;
  }

  /** Only the saved, active set at this exact root. Never infer membership from a directory listing.
   * @param {string} root @param {string} [id] @returns {Promise<import("../core/transfer-set.js").SourceSet | null>} */
  async function remoteSource(root, id) {
    const found = id || memory.archive.worktreeSets().find((s) => s.phase === "ready" && folderKey(s.root) === folderKey(root))?.id;
    if (!found) return null;
    const run = await ready(found, root);
    return { id: run.id, root: run.root, rootId: run.rootId, members: run.members.map((m) => ({
      id: m.id, prefix: relative(run.root, m.dest).split(sep).join("/"), repo: m.dest,
    })) };
  }

  /** Branch a thread from the current commits, or snapshot the current files for a detached worker.
   * Never resolve the project's picker again. Its members and their commits can have changed.
   * @param {string} id @param {string} cwd @param {string} name
   * @param {DeriveOptions} options */
  async function derive(id, cwd, name, options) {
    const makeChild = () => child(id, cwd, name, options);
    const next = (starting.get(id) || Promise.resolve()).then(makeChild, makeChild);
    starting.set(id, next);
    try { return await next; }
    finally { if (starting.get(id) === next) starting.delete(id); }
  }

  /** @param {string} id @param {string} cwd @param {string} name @param {DeriveOptions} options */
  async function child(id, cwd, name, { owner = "", signal = null, bind = null, detached = false, prepareFiles = null, snapshots, batch, history }) {
    if (!bind && !owner) throw new Error("The copy needs a chat or worker.");
    signal?.throwIfAborted();
    const parent = await ready(id, cwd);
    return exclusive(id, async () => {
      if (read(id).version !== parent.version) throw new Error("The parent worktree set changed.");
      deriving.add(id);
      if (detached || prepareFiles) await checkRoot(parent);
      const members = await fewAtOnce(parent.members, async (m) => {
        signal?.throwIfAborted();
        const head = await memberHead(parent, m);
        const source = { id: m.id, common: m.common, identity: m.identity, folder: m.dest };
        await repositories.confirm(source);
        return { ...source, head, origins: [...(m.origins || []), m.folder] };
      });
      const prepared = await plan({
        projectId: parent.projectId, revision: parent.revision, home: parent.root, parentSet: id,
        projectHome: parent.projectHome || parent.home, members,
      }, { name, signal, detached });
      if (history) {
        if (detached || snapshots || prepareFiles || !bind) throw new Error("A historical fork needs its own branches.");
        snapshots = new Map();
        /** @param {Member} m @param {boolean} sub */
        function at(m, sub) {
          const path = relative(parent.root, m.dest).split(sep).join("/");
          const commit = snapshotAt(history, path);
          if (!commit || (sub && (m.base !== commit.head || m.base !== commit.at))) {
            throw new Error("The turn has no usable snapshot of " + path);
          }
          for (const child of m.children) at(child, true);
          return commit;
        }
        for (const [i, m] of prepared.members.entries()) {
          const from = parent.members[i];
          if (from.id !== m.id) throw new Error("The snapshot's repositories changed.");
          const commit = at(from, false);
          for (const ref of new Set([commit.at, commit.head])) {
            if (JSON.stringify(await pinsAt(m.folder, ref, signal)) !== JSON.stringify(m.pins)) {
              throw new Error("The snapshot has different submodule pins in " + m.folder);
            }
          }
          snapshots.set(m.id, { head: m.head, base: commit.head, files: commit.at });
        }
      }
      return create(prepared, owner || "pending-" + randomUUID(), { signal, bind, prepareFiles, snapshots, batch });
    }).finally(() => deriving.delete(id));
  }

  /** Recheck ownership of all copies before cleaning any. An ordinary worker or chat must
   * never reach this reset. @param {WorktreeSet} run */
  async function resetCheck(run) {
    validate(run);
    checkUse(run);
    if (!run.disposable || run.phase !== "ready" || run.branch || !run.parentSet || !/^check-[a-f0-9-]{36}$/.test(run.owner) ||
        !run.name.startsWith(run.owner.slice(0, 18)) || await directoryId(run.root) !== run.rootId) throw new Error("The check's copy changed.");
    /** @param {Member} m @param {Member | null} parent */
    async function verify(m, parent) {
      if (!m.directory || !m.record || !m.checkedOut || m.children.length !== m.pins.length) throw new Error("Incomplete check copy.");
      await repositories.confirm(m, parent);
      await checkHold(run, m);
      await memberHead(run, m);
      await checkLinks(m.dest, null);
      for (const child of m.children) await verify(child, m);
    }
    await together(run, (m) => verify(m, null));
    checkUse(run);
    await checkRoot(run, true);
    /** @param {Member} m */
    async function reset(m) {
      for (const child of m.children) await reset(child);
      await memberHead(run, m);
      const back = await resetLane(m, m.base, { disposable: true });
      if (!back.ok) throw new Error(back.error);
      await cleanMember(run, m);
    }
    await together(run, reset);
  }

  /** A worker's check uses the commits it reported. Command lanes share the first lane's snapshots.
   * @param {string} id @param {string} cwd @param {AbortSignal} signal @param {WorkerSet} [capture] */
  function checks(id, cwd, signal, capture) {
    /** @type {Snapshots} */
    const snapshots = new Map();
    if (capture) {
      const run = read(id);
      if (capture.id !== id || capture.root !== cwd || run.branch || run.members.length !== capture.members.length) {
        throw new Error("The check needs the worker's complete result.");
      }
      for (const [i, m] of run.members.entries()) {
        const result = capture.members[i];
        if (result.id !== m.id || result.dest !== m.dest || !result.head) throw new Error("The worker's checkouts changed.");
        snapshots.set(m.id, { head: m.base, base: result.head });
      }
    }
    return async () => {
      const owner = "check-" + randomUUID();
      const lane = await derive(id, cwd, owner.slice(0, 18), { owner, signal, detached: true, snapshots });
      const reset = async () => {
        const run = read(lane.id);
        if (run.branch || run.owner !== owner || run.parentSet !== id || run.version !== lane.version) throw new Error("The check's copy changed.");
        await resetCheck(run);
      };
      return {
        root: lane.root, id: lane.id, reset: () => exclusive(lane.id, reset),
        close: () => exclusive(lane.id, async () => {
          await reset();
          await putAway(lane.id, true);
        }),
      };
    };
  }

  /** @param {string} id @param {string} cwd @param {string} owner @param {AbortSignal | null} signal @param {string | null} [batch] */
  async function worker(id, cwd, owner, signal, batch = null) {
    const run = await derive(id, cwd, owner, { detached: true, owner, signal, batch });
    const members = run.members.map((m) => ({
      id: m.id, prefix: relative(run.root, m.dest).split(sep).join("/"),
      repo: m.folder, dest: m.dest, base: m.base, head: m.base,
    }));
    const set = { id: run.id, root: run.root, members };
    return { set, base: versionOf(set) };
  }

  /** @param {WorkerSet} set @param {string} owner @param {string} parent */
  async function workerReady(set, owner, parent) {
    const run = await ready(set.id, set.root);
    if (run.owner !== owner || run.branch || run.parentSet !== parent || run.members.length !== set.members.length ||
        run.members.some((m, i) => m.id !== set.members[i].id || m.dest !== set.members[i].dest || m.folder !== set.members[i].repo ||
          relative(run.root, m.dest).split(sep).join("/") !== set.members[i].prefix)) {
      throw new Error("The worker's checkouts changed.");
    }
    return run;
  }

  /** Keep each member's commit in its own repository. Publish the new result only after all
   * captures succeed. A failure leaves the working files and ownership records in place.
   * @param {WorkerSet} set @param {string} owner @param {string} parent */
  async function captureWorker(set, owner, parent) {
    const run = await workerReady(set, owner, parent);
    await checkRoot(run);
    const members = [];
    const files = [];
    for (const [i, member] of set.members.entries()) {
      const m = run.members[i];
      await checkLinks(m.dest, null);
      for (const sub of m.children) await cleanMember(scope(run, m), sub);
      const wt = { repo: m.folder, dest: m.dest, workdir: m.dest, base: member.base, linked: [] };
      const result = await captureTaskWork(wt, { id: owner, previous: member.head, complete: true });
      if (!result.ok) throw new Error(member.prefix + ": " + result.error);
      members.push({ ...member, head: result.head });
      for (const file of result.files) files.push({ ...file, path: member.prefix + "/" + file.path });
    }
    const next = { ...set, members };
    return { set: next, files, head: versionOf(next) };
  }

  /** @param {WorkerSet} set @param {string} owner @param {string} parent @param {string} cwd */
  async function targets(set, owner, parent, cwd) {
    const { run, heads } = await verified(parent, cwd);
    if (set.remote) {
      if (set.remote.owner !== owner || set.id !== parent || set.root !== run.root || set.remote.rootId !== run.rootId) throw new Error("The remote work belongs to another workspace.");
    } else await workerReady(set, owner, parent);
    if (run.members.length !== set.members.length || run.members.some((m, i) =>
      m.id !== set.members[i].id || m.dest !== set.members[i].repo || relative(run.root, m.dest).split(sep).join("/") !== set.members[i].prefix)) {
      throw new Error("The worker's change belongs to another set of repositories.");
    }
    return { run, heads };
  }

  /** @param {WorkerSet} set @param {string} owner @param {string} parent @param {string} cwd
   * @param {import("./worktree-apply.js").Options} [options] */
  async function previewWorker(set, owner, parent, cwd, options = {}) {
    await targets(set, owner, parent, cwd);
    return (await planWorker(set, options, true)).review;
  }

  /** @param {WorkerSet} set @param {string} owner @param {string} parent @param {string} cwd
   * @param {import("./worktree-apply.js").Options} [options] @returns {Promise<import("./worktree-apply.js").Result>} */
  async function applyWorker(set, owner, parent, cwd, options = {}) {
    const { run, heads } = await targets(set, owner, parent, cwd);
    const { review, writes } = await planWorker(set, options, false);
    if (review.conflicts.length) return { ok: false, conflicts: review.conflicts, yours: review.yours };
    const checked = await checkWorker(set, options, review, writes, checks(parent, cwd, options.signal || new AbortController().signal), read);
    if (checked && !checked.ok) return checked;
    return exclusive(parent, async () => {
      validate(run);
      const now = await verifyMembers(run, !!checked);
      if (checked) {
        const changed = await verifyInputs(set, checked.saved, options.signal);
        if (changed) return changed;
      }
      if (read(parent).version !== run.version || await directoryId(cwd) !== run.rootId || Object.keys(heads).some((p) => now[p] !== heads[p])) {
        throw new Error("The target repositories changed. Review them again.");
      }
      options.signal?.throwIfAborted();
      const refused = writeChanges(memory.archive, run, heads, writes);
      return refused || { ok: true, files: review.files, came: review.came };
    });
  }

  /** Replace only files in a captured worker. The worker stays detached at its initial commit.
   * @param {WorkerSet} set @param {string} owner @param {string} parent @param {WorkerSet | null} next
   * @param {() => void} publish @param {(() => Promise<void>) | null} [beforeWrite] */
  async function moveWorker(set, owner, parent, next, publish, beforeWrite = null) {
    const run = await workerReady(set, owner, parent);
    return exclusive(run.id, async () => {
      await checkRoot(run);
      if (!next) checkUse(run);
      const change = { ...set, members: set.members.map((m, i) => ({
        ...m, repo: m.dest, base: m.head, head: next ? next.members[i].head : run.members[i].base,
      })) };
      const { review, writes } = await planWorker(change, {}, false);
      if (review.conflicts.length) throw new Error("The worker's copy changed in " + review.conflicts[0].path);
      const heads = await verifyMembers(run, true);
      await fewAtOnce(set.members, (m) => checkReport(m.dest, m.head, !next));
      if (beforeWrite) await beforeWrite();
      if (read(run.id).version !== run.version) throw new Error("The worker changed during preparation.");
      const refused = writeChanges(memory.archive, run, heads, writes, publish);
      if (refused) throw new Error(read(run.id).error || refused.conflicts[0].path + ": " + refused.conflicts[0].why);
      if (!next) {
        const discarding = read(run.id);
        try { await unwind(discarding); } catch (e) { left(discarding, e); }
      }
    });
  }

  /** Prepare all commits without moving refs. Sync refuses overlaps, whereas send-back materializes
   * text markers so the worker can resolve them. A refused follow-up puts its old report back.
   * @param {WorkerSet} set @param {string} owner @param {string} parent @param {string} cwd @param {boolean} sync
   * @param {(report: WorkerReport) => void} publish */
  async function rebaseWorker(set, owner, parent, cwd, sync, publish) {
    const { run, heads } = await targets(set, owner, parent, cwd);
    await checkRoot(run);
    const marked = [];
    const left = [];
    const members = [];
    const came = [];
    for (const [i, m] of set.members.entries()) {
      const source = run.members[i];
      for (const sub of source.children) await cleanSubmodule({ folder: sub.dest }, null);
      const base = await builderBase({ ...source, folder: m.repo, head: heads[m.repo] }, null);
      const result = await redoOnto(m.repo, base, m, { message: "Filament: sub-agent " + owner + "'s work, redone on your folder" });
      if (!result.ok) throw new Error(m.prefix + ": " + result.error);
      for (const p of result.marked) marked.push(m.prefix + "/" + p);
      for (const c of result.left) left.push({ ...c, path: m.prefix + "/" + c.path });
      for (const f of await changedFiles(m.repo, m.base, base)) came.push(m.prefix + "/" + f.path);
      members.push({ ...m, base, head: result.commit });
    }
    if (left.length || (sync && marked.length)) {
      const paths = [...marked, ...left.map((c) => c.path + " (" + c.why + ")")];
      throw new Error("Nothing was synced. Resolve the overlaps in " + paths.join(", ") + " first.");
    }
    const next = { ...set, members };
    const files = await workerFiles(next);
    if (!sync && !files.length) throw new Error("The folder already has the entire change.");
    /** @param {WorkerSet} target */
    const pin = async (target) => {
      for (const m of target.members) if (!await keepTaskWork(m.repo, owner, m)) throw new Error("Git could not keep " + m.prefix);
    };
    const baseline = { ...run, members: run.members.map((m, i) => ({ ...m, base: members[i].base })) };
    const report = { set: next, base: versionOf(next, true), head: versionOf(next), files };
    try {
      await pin(next);
      await moveWorker(set, owner, parent, next, () => publish(report), async () => {
        const now = await verifyMembers(run, true);
        if (read(parent).version !== run.version || Object.keys(heads).some((p) => now[p] !== heads[p]) || await verifyInputs(set, baseline)) {
          throw new Error("The folder changed while syncing. Try again.");
        }
      });
    } catch (e) {
      await pin(set);
      throw e;
    }
    const restore = async () => {
      const prior = { set, base: versionOf(set, true), head: versionOf(set), files: await workerFiles(set) };
      await moveWorker(next, owner, parent, set, () => publish(prior));
      await pin(set);
    };
    return { ok: /** @type {const} */ (true), ...report, marked, left, came, restore };
  }

  /** @param {WorkerSet} set @param {string} owner @param {string} parent */
  async function releaseWorker(set, owner, parent) {
    await workerReady(set, owner, parent);
    if ((await workerFiles(set)).length) throw new Error("There are unapplied changes.");
    await moveWorker(set, owner, parent, null, () => {
      const run = read(set.id);
      run.phase = "discarding";
      save(run);
    });
  }

  /** @param {string} id @param {boolean} discard */
  async function inspectSet(id, discard) {
    const run = read(id);
    if (run.phase !== "ready") throw new Error("The worktree set is not ready.");
    validate(run);
    checkUse(run, discard);
    /** @param {Member} m @param {Member | null} parent */
    async function inspect(m, parent) {
      await repositories.confirm(m, parent);
      for (const child of m.children) await inspect(child, m);
      const group = scope(run, parent);
      const head = await cleanMember(discard ? { ...group, phase: "discarding" } : group, m);
      if (discard && head !== m.base) throw new Error("The branch has new commits. Keep it by archiving instead.");
      if (head !== m.commit && JSON.stringify(await pinsAt(m.dest, head)) !== JSON.stringify(m.pins)) {
        throw new Error("The branch's submodule pins changed. Keep this set open.");
      }
      m.commit = head;
    }
    await together(run, (m) => inspect(m, null));
    await checkRoot(run);
    checkUse(run, discard);
    return run;
  }

  /** @param {string} id @param {boolean} discard */
  async function putAway(id, discard) {
    const run = await inspectSet(id, discard);
    run.phase = discard ? "discarding" : "archiving";
    save(run);
    try { await unwind(run); } catch (e) { left(run, e); }
  }

  /** @param {WorktreeSet} run */
  function sourceSet(run) {
    if (!run.parentSet) return null;
    const parent = read(run.parentSet);
    if (!parent.branch || parent.root !== run.home || parent.projectId !== run.projectId ||
        (parent.projectHome || parent.home) !== run.projectHome) throw new Error("The parent worktree set changed.");
    return parent;
  }

  /** @param {string} id @returns {Promise<WorktreeSet>} */
  async function restore(id) {
    const run = read(id);
    if (run.phase !== "archived") throw new Error("The worktree set has not been archived.");
    validate(run);
    const parent = sourceSet(run);
    if (parent) {
      if (parent.phase === "archived") await exclusive(parent.id, () => restore(parent.id));
      await ready(parent.id, run.home);
      // Mark the child restoring before the parent's next archive can start.
      if (active.has(parent.id) || read(parent.id).phase !== "ready") throw new Error("The parent worktree set is busy.");
    }
    run.phase = "restoring";
    save(run);
    return make(run);
  }

  /** Rewind commits the chat's new history and the journal's completion together. A commit that fails says whether
   * files may stand as it wrote them (`moved`): its roll-back did not finish, and the set waits on `recover`.
   * @param {string} id @param {string} cwd @param {string} owner @param {string} projectId */
  async function rewind(id, cwd, owner, projectId) {
    const { run, heads } = await verified(id, cwd);
    if (run.owner !== owner || run.projectId !== projectId) throw new Error("The checkout belongs to another chat.");
    const { stage, writes } = stageRewind(run, heads);
    /** @param {unknown} e @returns {never} */
    const stopped = (e) => {
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { moved: memory.archive.worktreeSets(id)[0]?.phase === "applying" });
    };
    /** @template T @param {() => T} publish */
    const commit = async (publish) => exclusive(id, async () => {
      validate(run);
      const now = await verifyMembers(run);
      if (read(id).version !== run.version || await directoryId(cwd) !== run.rootId || Object.keys(heads).some((p) => now[p] !== heads[p])) {
        throw new Error("The checkout changed while preparing the rewind.");
      }
      /** @type {{result?: T}} */
      const change = {};
      const failed = writeChanges(memory.archive, run, heads, writes, () => { change.result = publish(); });
      if (failed) throw new Error(read(id).error || failed.conflicts[0].path + ": " + failed.conflicts[0].why);
      return /** @type {T} */ (change.result);
    }).catch(stopped);
    return { stage, commit };
  }

  /** Resume the inverse operation. A partly made set was never handed to a chat.
   * @param {string} id */
  async function recover(id) {
    const run = read(id);
    if (run.phase === "applying") {
      validate(run);
      const heads = await verifyMembers(run);
      if (!run.edit || await directoryId(run.root) !== run.rootId || Object.keys(heads).some((p) => run.edit?.heads[p] !== heads[p])) {
        throw new Error("The checkouts changed during the interrupted apply. Check " + run.root);
      }
      const stuck = undoChanges(memory.archive, run);
      if (stuck.length) throw new Error(run.error);
      return;
    }
    if (run.phase === "ready" && run.disposable) {
      await resetCheck(run);
      return putAway(id, true);
    }
    if (run.phase === "creating") run.phase = "discarding";
    if (run.phase === "restoring") run.phase = "archiving";
    if (run.phase !== "archiving" && run.phase !== "discarding") throw new Error("No interrupted operation for this worktree set.");
    save(run);
    try { await unwind(run); } catch (e) { left(run, e); }
  }

  /** A child uses its parent's checkouts as sources but belongs to the original project.
   * @param {WorktreeSet} run @param {{home: string, projectId: string}} project */
  const belongs = (run, project) => run.projectId === project.projectId &&
    folderKey(run.parentSet ? run.projectHome || "" : run.home) === folderKey(project.home) &&
    (run.branch || (run.parentSet && !run.disposable && memory.archive.orphanedWorker(run.owner)));

  /** @param {WorktreeSet} run */
  function nextAction(run) {
    if (active.has(run.id)) return null;
    if (run.phase === "ready") return run.branch ? "archive" : "discard";
    if (run.phase === "archived") return "restore";
    return ["creating", "archiving", "restoring", "discarding", "applying"].includes(run.phase) ? "recover" : null;
  }

  /** @param {WorktreeSet} run */
  const discardable = (run) => !!run.parentSet && nextAction(run) === "archive" &&
    run.members.every((m) => m.commit === m.base) && memory.archive.orphanedWorktreeSet(run.id, run.owner);

  /** Progress reads only checkpoints. Check actual folders on a requested inspection.
   * @param {WorktreeSet} run @param {boolean} details */
  async function describe(run, details) {
    const { id, version, phase, branch, root, error } = run;
    let action = nextAction(run);
    let reason = "";
    let restoreParent = false;
    try {
      validate(run);
      if (phase === "archived") {
        const parent = sourceSet(run);
        restoreParent = parent?.phase === "archived";
        if (parent && !restoreParent && parent.phase !== "ready") throw new Error("Check the parent worktree set " + parent.branch + " first.");
      }
      if (details && phase === "ready" && await directoryId(root) !== run.rootId) throw new Error("The worktree set's root changed.");
    } catch (e) {
      reason = e instanceof Error ? e.message : String(e);
      action = null;
    }
    const members = await fewAtOnce(run.members, async (m) => {
      const row = { id: m.id, folder: m.folder, dest: m.dest, base: m.base, from: m.from };
      const all = allMembers([m]);
      let issue = m.error || "";
      if (details && !reason && (phase === "ready" || phase === "archived")) {
        try {
          if (phase === "ready") await verifyMembers({ ...run, members: [m] });
          else if (!restoreParent) await prepare({ ...run, phase: "restoring" }, m, null, null);
        } catch (e) {
          issue = e instanceof Error ? e.message : String(e);
        }
      }
      const state = issue ? "error" : phase === "archived" ? "archived"
        : m.removing ? "removing" : all.every((part) => part.checkedOut) ? "ready"
        : m.record ? "checking-out" : m.held ? "reserved" : "pending";
      return { ...row, state, error: issue };
    });
    if (action && action !== "recover" && members.some((m) => m.error)) action = null;
    return { id, version, phase, branch: branch || run.name, root, error: reason || error, members, busy: active.has(id), action,
      ...(action === "archive" && discardable(run) ? { discardable: true } : {}) };
  }

  /** @param {{cwd?: string, chain?: string, details?: boolean}} filter */
  async function list({ cwd, chain, details = false }) {
    const project = chain && memory.archive.worktreeProjectOf(chain);
    if (chain && !project) return { sets: [] };
    const here = await repositories.project(project ? project.home : cwd || "");
    const key = chain && memory.archive.worktreeSetOf(chain);
    if (chain && !key) return { sets: [] };
    const rows = memory.archive.worktreeSets(key || undefined).filter((run) => belongs(run, here));
    const sets = [];
    for (const run of rows) sets.push(await describe(run, details));
    return { cwd: here.home, sets };
  }

  /** Recheck project, action and version together before taking the same lock used by startup.
   * @param {{cwd: string, id: string, version: number, action: string}} input */
  async function manage({ cwd, id, version, action }) {
    if (!id || typeof id !== "string" || !Number.isInteger(version) || !["archive", "restore", "recover", "discard"].includes(action)) {
      throw Object.assign(new Error("Choose a worktree set and its current action."), { status: 400 });
    }
    const here = await repositories.project(cwd);
    /** @type {WorktreeSet | undefined} */
    const run = memory.archive.worktreeSets(id)[0];
    if (!run || !belongs(run, here)) throw Object.assign(new Error("No such worktree set in this project."), { status: 404 });
    if (action === "discard" && !run.parentSet) throw Object.assign(new Error("Only a deleted chat's child set can be discarded."), { status: 400 });
    if (run.version !== version || (nextAction(run) !== action && !(action === "discard" && discardable(run)))) {
      throw new Error("The worktree set changed or is busy. Refresh it and try again.");
    }
    validate(run);
    await exclusive(id, async () => {
      if (action === "archive" || action === "discard") return putAway(id, action === "discard");
      if (action === "restore") return restore(id);
      // An interrupted apply needs its worker copy. Only cleanup removes checkouts.
      const why = inUse(run.owner, run.root, run.id);
      if (why) throw new Error(why);
      await recover(id);
    });
    return { ok: true };
  }

  return {
    plan, create, read, preview, start, list, manage, ready, remoteSource, derive, checks, worker, workerReady, captureWorker, targets, previewWorker, applyWorker, rebaseWorker, releaseWorker, rewind,
    places: async (/** @type {string} */ id, /** @type {string} */ cwd) => allMembers((await ready(id, cwd)).members).map((m) => m.dest),
    canArchive: (/** @type {string} */ id) => inspectSet(id, false),
    restore: (/** @type {string} */ id) => exclusive(id, () => restore(id)),
    recover: (/** @type {string} */ id) => exclusive(id, () => recover(id)),
    archive: (/** @type {string} */ id) => exclusive(id, () => putAway(id, false)),
    discard: (/** @type {string} */ id) => exclusive(id, () => putAway(id, true)),
  };
}

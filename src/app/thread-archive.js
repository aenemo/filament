// @ts-check
// A thread archived, brought back or detached (the owner's design of 11-30, "Left bar, limits and threads", screen 8;
// the owner's answers of 12-02). Archiving a chat whose agent started threads asks the person first — the page's
// dialog, read from `plan` —: Archive all archives every thread under it with it, threads of threads too; Only this
// chat leaves them as they are (`archive`). A thread archived, so or any other way, has the worktree Filament made for
// it (app/threads.js `threadTree`) put away and its branch kept — unless git would lose what the folder holds
// (uncommitted or untracked files), it is locked or holds submodules, it is on another branch now, or a chat works in
// it: then its folder stays, and `plan` says so beforehand. Brought back, by Unarchive or by a message of the person's,
// its folder is made again on its branch, its project's template copied in again, before a turn of it runs (`back`).
// A chat brought back, however it was, brings back with it the threads its Archive all archived with it
// (`archivedWith`), each folder made again; a thread archived or brought back on its own stays as it is.
// A folder Filament did not make for the thread — one it shares with its lead — is never put away. Detach (`detach`)
// takes a thread from its lead: a chat of its own; Attach (`attach`) makes a chat the thread of another (the owner's
// of 12-19: a chat dragged onto another in the left bar).
//
// A folder goes as the places' Remove takes a worktree away (places.js `removeWorktree`): moved aside, git's record of
// it dropped by `git worktree remove`, then the folder deleted with each link inside taken as a link. git's own remove
// of the folder follows a junction on Windows, and a template's link to the main folder's node_modules is one (GW-D35).
// What git's remove without --force refuses — uncommitted or untracked files, a lock, submodules — is refused here first
// (places.js `heldBack`); nothing is forced. Each chat's folder is worked on one step at a time (`inTurn`): an archive
// and a bring-back that follow each other close run in their order. The steps of chats whose folders are worktrees of
// one repository run side by side, and git's writes of its worktrees' records one at a time, in the line of those
// records that places.js joins (worktree-records.js).
import { existsSync } from "node:fs";
import { normalizeCwd } from "../core/project-id.js";
import { attachProblem, leadNotice } from "../core/threads.js";
import { placeInfo } from "../adapters/git/inspect.js";
import { heldBack, madeFrom, putBack, readWorktree, removeWorktree, worktreesOf } from "../adapters/git/places.js";

/**
 * Whether Detach puts a thread's folder away as archiving it does. The owner's answer of 12-02: it does not — the
 * chat lives on as a chat of its own, and works where it worked.
 */
export const DETACH_PUTS_FOLDER_AWAY = false;

/**
 * @param {number} status @param {string} message
 * @param {Record<string, unknown>} [extra]  facts the refusal's answer carries beside its words, for a caller to read
 */
const refused = (status, message, extra) => Object.assign(new Error(message), { status, ...(extra ? { extra } : {}) });

/**
 * A thread's worktree as app/threads.js keeps it on its chat (`threadTree`): its repository's main folder, its folder,
 * its branch, and the place it was made from, whose template it copied in. `away`: archiving put its folder away;
 * `from`, the branch it was made from, read as it went (places.js `madeFrom`), kept for when it is made again.
 * @typedef {{ main: string, folder: string, branch: string, place?: string, away?: boolean, from?: string | null }} KeptTree
 */
/**
 * What archiving a chat does to the folder Filament made for it: put away (`away`), or kept and why, in words —
 * `uncommitted`, where it holds changes git would lose.
 * @typedef {{ away: true } | { away: false, why: string, uncommitted: boolean }} FolderFate
 */
/**
 * One chat as the archive's dialog reads it (`plan`): its name; the branch it works on where that is its own, not the
 * folder of the chat it is a thread of, with how far that branch is ahead of its base as the header reads it
 * (inspect.js `placeInfo`, whole); and what archiving it does to its folder — null where Filament made none for it.
 * @typedef {{ id: string, title: string, branch: string | null, base: string | null, ahead: number | null, folder: FolderFate | null }} PlanRow
 */
/**
 * What archiving did to one chat's folder: put away, or kept and why.
 * @typedef {{ id: string, branch: string } & FolderFate} FolderDone
 */
/**
 * A thread's folder that archiving put away and git did not make again as it came back: where, on which branch, and
 * git's words. Its next turn tries again first, and is refused in git's words where git still does not (`ready`).
 * @typedef {{ folder: string, branch: string, error: string }} FolderNotMade
 */

/**
 * A chat made a thread of another: it, its new lead, and the lead it was a thread of before, null for none.
 * @typedef {{ id: string, lead: string, from: string | null }} Relinked
 */

/**
 * @param {{
 *   archive: () => any,
 *   worktreeSets?: () => ReturnType<typeof import("./worktree-sets.js").createWorktreeSets>,
 *   cwdOf: (id: string) => string | null,
 *   setArchived: (id: string, on: boolean) => { errors: string[] },
 *   unlink: (id: string) => { id: string, lead: string } | null,
 *   attach: (id: string, lead: string) => Relinked,
 *   relinked?: (done: Relinked) => void,
 *   tell?: (id: string, text: string) => void,
 *   chatsIn: (folders: string[]) => Map<string, { id: string, name: string, home: boolean }[]>,
 *   projects?: () => string[],
 *   atWork?: () => Set<string>,
 *   template?: (chatId: string, tree: { main: string, folder: string, branch: string, place: string }) => unknown,
 *   untemplate?: (chatId: string, why: string) => Promise<unknown> | unknown,
 *   log?: (level: string, msg: string) => void,
 * }} deps
 *   `archive`: memory's, read at each call (chats, their meta, the thread links); `cwdOf`: the folder a chat works in;
 *   `setArchived`: the chat put in the archive or brought back as the page's Archive writes it (memory's
 *   `patchSessionSettings`), which says so to the server, whose hook calls `archived` or `unarchived` here; `unlink`:
 *   the thread's link to its lead taken away (memory's `detachThread`); `attach`: a chat made a thread of another, its
 *   link to the lead it had given way (memory's `attachThread`); `relinked`: a chat made a thread of another, by
 *   `attach` or by its move to its new lead's project (sessions/project-move.js `lead`), for the server to say again
 *   what each lead waits on; `tell`: a notice of Filament's to a chat's agent at its next turn; `chatsIn`: the chats not archived whose folder
 *   is in each folder, or whose agents wrote there (memory's); `projects`: the projects' folders; `atWork`: the chats at
 *   work now; `template` and `untemplate`: its project's template copied into its folder made again, and a copy still
 *   running into it ended (sessions/copies.js)
 */
export function createThreadArchive(deps) {
  const log = deps.log || (() => {});

  /** A chat's name as the dialog and the log say it. @param {string} id */
  const titleOf = (id) => {
    const c = deps.archive().getChain(id);
    return String(c?.title || c?.preview || "");
  };
  /** @param {Relinked} done */
  const relinked = (done) => {
    ownAgain(done.id);
    deps.relinked?.(done);
    deps.tell?.(done.id, leadNotice({ id: done.lead, title: titleOf(done.lead) }));
  };
  /** @param {string} id */
  const archivedOf = (id) => !!deps.archive().metaOf(id, ["archived"])?.archived;
  /** Only a chat that owns a derived branch may put it away. Shared forks and reviewers use it
   * where it stands. @param {string} id */
  const setFor = (id) => {
    const key = deps.worktreeSets && deps.archive().worktreeSetOf?.(id);
    if (!key || !deps.worktreeSets) return null;
    const sets = deps.worktreeSets();
    const run = deps.archive().worktreeSets(key)[0];
    return run?.parentSet && run.branch ? { sets, run, branch: run.branch } : null;
  };
  /** @param {string} id */
  const ownSet = (id) => {
    const set = setFor(id);
    return set?.run.owner === id ? set : null;
  };
  /** @param {any} error @returns {FolderFate} */
  const keptSet = (error) => ({ away: false, why: String(error.message || error), uncommitted: error.uncommitted === true });
  /** The worktree kept on a thread's chat; null for none. @param {string} id @returns {KeptTree | null} */
  const treeOf = (id) => {
    const t = deps.archive().metaOf(id, ["threadTree"])?.threadTree;
    return t && typeof t === "object" && [t.main, t.folder, t.branch].every((x) => typeof x === "string" && x) ? t : null;
  };
  /** A thread's worktree kept again as it stands now. @param {string} id @param {KeptTree} tree */
  const keepTree = (id, tree) => {
    const { main, folder, branch, place, away, from } = tree;
    deps.archive().mergeMeta(id, { threadTree: { main, folder, branch, ...(place ? { place } : {}), ...(away ? { away: true } : {}), ...(from ? { from } : {}) } });
  };
  /**
   * The chat whose Archive all archived a thread with it (`archivedWith`), which brings it back with itself; null for
   * none. @param {string} id @returns {string | null}
   */
  const withOf = (id) => {
    const w = deps.archive().metaOf(id, ["archivedWith"])?.archivedWith;
    return typeof w === "string" && w ? w : null;
  };
  /** A chat archived, brought back or detached on its own: no chat brings it back with itself. @param {string} id */
  const ownAgain = (id) => {
    if (withOf(id)) deps.archive().mergeMeta(id, { archivedWith: undefined });
  };
  /**
   * Every thread under a chat, threads of threads too, each before its own, the newest first at each step; one met
   * again is not walked twice. Archived ones among them.
   * @param {string} id @returns {string[]}
   */
  const threadsUnder = (id) => {
    const a = deps.archive();
    /** @type {string[]} */
    const out = [];
    const seen = new Set([id]);
    /** @param {string} at */
    const walk = (at) => {
      for (const t of a.threadsOf(at).started) {
        if (seen.has(t)) continue;
        seen.add(t);
        out.push(t);
        walk(t);
      }
    };
    walk(id);
    return out;
  };
  /** Whether a folder is `folder` or inside it. @param {string | null | undefined} p @param {string} folder */
  const inside = (p, folder) => {
    const k = normalizeCwd(folder);
    const n = normalizeCwd(p || "");
    return !!n && (n === k || n.startsWith(`${k}/`));
  };
  /** A chat as a refusal names it. @param {string} name */
  const named = (name) => (name ? `“${name}”` : "an untitled chat");

  /**
   * Who keeps a thread's folder from going but the thread itself, in words, or null: a chat at work there, its own
   * included; a project whose folder is in it; a chat whose folder is in it — one not archived, or a thread under this
   * one, archived or not, which would find no folder when brought back. A chat whose agents only wrote there holds
   * nothing: what it wrote is committed on the branch, or uncommitted, which keeps the folder of itself.
   * @param {string} id @param {string} folder
   * @returns {{ working: string[], why: string | null }}  `working`: the chats at work there, by name, for `heldBack`
   */
  const usersOf = (id, folder) => {
    const busy = deps.atWork?.() || new Set();
    const chats = (deps.chatsIn([folder]).get(folder) || []).filter((c) => String(c.id) !== id);
    const working = [...(busy.has(id) ? [titleOf(id)] : []), ...chats.filter((c) => busy.has(String(c.id))).map((c) => c.name)].map((n) => n || "an untitled chat");
    const projects = (deps.projects?.() || []).filter((p) => inside(p, folder));
    if (projects.length) return { working, why: projects.length === 1 ? `the project at ${projects[0]} is in it` : `${projects.length} projects are in it` };
    const homes = new Map(chats.filter((c) => c.home).map((c) => [String(c.id), c.name]));
    for (const t of threadsUnder(id)) if (!homes.has(t) && inside(deps.cwdOf(t), folder)) homes.set(t, titleOf(t));
    const names = [...homes.values()];
    return { working, why: names.length ? (names.length === 1 ? `${named(names[0])} works in it` : `${names.length} chats work in it`) : null };
  };

  /**
   * What archiving a thread would do to its folder now: kept, and why, where git lists no worktree of its branch
   * there, `heldBack` holds it — what git's remove would refuse, a chat at work there —, or someone else's work is in it
   * (`usersOf`); else put away. `lists`: the reads of each repository's worktrees, one per repository.
   * @param {string} id @param {KeptTree} tree @param {Map<string, ReturnType<typeof worktreesOf>>} [lists]
   * @returns {Promise<FolderFate>}
   */
  const fateOf = async (id, tree, lists = new Map()) => {
    /** @param {string} why @param {boolean} [uncommitted] @returns {FolderFate} */
    const kept = (why, uncommitted = false) => ({ away: false, why, uncommitted });
    const key = normalizeCwd(tree.main);
    let listed = lists.get(key);
    if (!listed) lists.set(key, (listed = worktreesOf(tree.main)));
    const wt = await listed;
    if (!wt.ok) return kept(wt.error || "git could not read its repository");
    const w = wt.worktrees.find((x) => !x.main && normalizeCwd(x.path) === normalizeCwd(tree.folder));
    if (!w) return kept("git lists no worktree there");
    if (w.branch !== tree.branch) return kept(`it is on ${w.branch || "no branch"} now, not its own branch ${tree.branch}`);
    const p = await readWorktree(w, { into: wt.worktrees.find((x) => x.main)?.branch || null });
    const users = usersOf(id, tree.folder);
    const why = heldBack(p, users.working) || users.why;
    return why ? kept(why, !!p.uncommitted?.files) : { away: true };
  };

  /**
   * The work on each chat's folder, one step at a time per chat: what is queued runs after the step before it ends,
   * however that ended. Let go of once the last ends. @type {Map<string, Promise<any>>}
   */
  const steps = new Map();
  /**
   * @template T @param {string} id @param {() => Promise<T>} fn @param {T} failed  the answer where it throws
   * @returns {Promise<T>}
   */
  const inTurn = (id, fn, failed) => {
    const run = () =>
      fn().catch((/** @type {any} */ e) => {
        log("warn", `threads: ${id}'s folder: ${e?.message || e}`);
        return failed;
      });
    const next = (steps.get(id) || Promise.resolve()).then(run, run);
    steps.set(id, next);
    void next.finally(() => {
      if (steps.get(id) === next) steps.delete(id);
    });
    return next;
  };

  /**
   * A thread archived: its folder put away where `fateOf` lets it go, its branch kept; the branch it was made from kept
   * with it, and the putting away marked before the folder moves, so a stop part way leaves it to be made again. Null
   * for a chat with no folder of Filament's, one whose folder is gone already, or one `goes` no longer holds for — an
   * archived one brought back meanwhile.
   * @param {string} id @param {() => boolean} goes @returns {Promise<FolderDone | null>}
   */
  const putAway = async (id, goes) => {
    const own = ownSet(id);
    if (own && goes() && own.run.phase === "ready") {
      try {
        await own.sets.archive(own.run.id);
        return { id, branch: own.branch, away: true };
      } catch (e) { return { id, branch: own.branch, ...keptSet(e) }; }
    }
    const tree = treeOf(id);
    if (!tree || !goes() || !existsSync(tree.folder)) return null;
    const fate = await fateOf(id, tree);
    if (!fate.away) {
      log("info", `threads: ${id}, archived, keeps its folder ${tree.folder}: ${fate.why}`);
      return { id, branch: tree.branch, ...fate };
    }
    // A copy of its template still going into it ends first: nothing writes into the folder as it goes.
    await deps.untemplate?.(id, "its thread was archived");
    keepTree(id, { ...tree, away: true, from: madeFrom(tree.folder) });
    const gone = await removeWorktree(tree.main, tree.folder);
    if (!gone.ok) {
      keepTree(id, { ...tree, away: false, from: null });
      log("warn", `threads: ${id}, archived, keeps its folder ${tree.folder}: ${gone.error}`);
      return { id, branch: tree.branch, away: false, why: gone.error, uncommitted: false };
    }
    log("info", `threads: ${id}, archived: its folder ${tree.folder} put away, its branch ${tree.branch} kept${gone.left ? `; what could not be deleted is at ${gone.left}` : ""}`);
    return { id, branch: tree.branch, away: true };
  };

  /**
   * The threads whose folder archiving put away and git did not make again at the last try, by id: the folder, its
   * branch and git's words (`notMade`). One is dropped once its folder is there again. @type {Map<string, FolderNotMade>}
   */
  const notMade = new Map();
  /**
   * A thread's folder archiving put away, made again where it was on its branch (`git worktree add`), the branch it was
   * made from kept beside it again and its project's template copied in; one there already is only marked back. Why
   * not, in words, where git refuses — its branch gone, something else at its folder —, kept till it is made
   * (`notMade`).
   * @param {string} id @returns {Promise<{ ok: true } | { ok: false, error: string }>}
   */
  const makeAgain = async (id) => {
    const own = setFor(id);
    if (own?.run.phase === "archived") {
      try {
        await own.sets.restore(own.run.id);
        notMade.delete(own.run.owner);
        return { ok: true };
      } catch (/** @type {any} */ e) {
        notMade.set(own.run.owner, { folder: own.run.root, branch: own.branch, error: e.message });
        return { ok: false, error: "Could not restore this thread's worktree set. " + e.message };
      }
    }
    const tree = treeOf(id);
    if (!tree?.away) {
      notMade.delete(id);
      return { ok: true };
    }
    const back = { main: tree.main, folder: tree.folder, branch: tree.branch, ...(tree.place ? { place: tree.place } : {}) };
    if (existsSync(tree.folder)) {
      keepTree(id, back);
      notMade.delete(id);
      return { ok: true };
    }
    const r = await putBack(tree.main, { path: tree.folder, branch: tree.branch, head: "", from: tree.from || null });
    if (!r.ok) {
      log("warn", `threads: ${id}'s folder ${tree.folder} was not made again on ${tree.branch}: ${r.error}`);
      notMade.set(id, { folder: tree.folder, branch: tree.branch, error: r.error });
      return { ok: false, error: `its folder ${tree.folder} was put away as it was archived, and git did not make it again on ${tree.branch}: ${r.error}` };
    }
    notMade.delete(id);
    keepTree(id, back);
    if (back.place)
      try {
        deps.template?.(id, { main: back.main, folder: back.folder, branch: back.branch, place: back.place });
      } catch (/** @type {any} */ e) {
        log("warn", `threads: ${id}'s worktree template was not copied in again (${e?.message || e})`);
      }
    log("info", `threads: ${id}'s folder ${tree.folder} made again on its branch ${tree.branch}`);
    return { ok: true };
  };

  /** An archived thread's folder put away, in its turn. @param {string} id */
  const put = (id) => inTurn(id, () => putAway(id, () => archivedOf(id)), /** @type {FolderDone | null} */ (null));
  /** The chats `archive` is archiving now: the server's hook leaves their folders to it. @type {Set<string>} */
  const archiving = new Set();
  /** @param {string} id */
  const back = (id) => inTurn(setFor(id)?.run.owner || id, () => makeAgain(id), /** @type {{ ok: true } | { ok: false, error: string }} */ ({ ok: false, error: "its folder could not be made again: Filament's log says why" }));
  /** Once the steps on a chat's folder queued so far have ended. @param {string} id @returns {Promise<void>} */
  const settledOf = (id) => (steps.get(id) || Promise.resolve()).then(() => {});
  /** The threads under a chat its Archive all archived with it, archived still. @param {string} id */
  const archivedWith = (id) => threadsUnder(id).filter((t) => withOf(t) === id && archivedOf(t));
  /**
   * A chat brought back, and with it the threads its Archive all archived with it (`archivedWith`), each as the page's
   * Unarchive writes it: the server's hook says each is its own again and makes its folder again (`unarchived`), which
   * this waits for. A thread archived on its own stays. → the threads brought back.
   * @param {string} id @returns {Promise<string[]>}
   */
  const bringThreads = async (id) => {
    /** @type {string[]} */
    const brought = [];
    for (const t of archivedWith(id)) {
      const r = deps.setArchived(t, false);
      if (r.errors.length) {
        log("warn", `threads: ${t}, archived with ${id}, was not brought back with it (${r.errors.join("; ")})`);
        continue;
      }
      brought.push(t);
    }
    await Promise.all(brought.map(settledOf));
    if (brought.length) log("info", `threads: ${id} brought back, and with it ${brought.length} thread${brought.length === 1 ? "" : "s"} archived with it`);
    return brought;
  };

  /**
   * One chat as the dialog reads it (`PlanRow`). `places`: the reads of this plan, one per folder; `lists`, of its
   * repositories' worktrees, one per repository (`fateOf`).
   * @param {string} id @param {Map<string, Promise<import("../adapters/git/inspect.js").PlaceInfo | null>>} places
   * @param {Map<string, ReturnType<typeof worktreesOf>>} lists
   * @returns {Promise<PlanRow>}
   */
  const rowOf = async (id, places, lists) => {
    /** @param {string | null} cwd */
    const read = (cwd) => {
      if (!cwd) return Promise.resolve(null);
      let p = places.get(cwd);
      if (!p) places.set(cwd, (p = placeInfo(cwd, { whole: true }).catch(() => null)));
      return p;
    };
    const set = ownSet(id);
    if (set) {
      /** @type {FolderFate | null} */
      let folder = null;
      if (set.run.phase === "ready") {
        try { await set.sets.canArchive(set.run.id); folder = { away: true }; }
        catch (e) { folder = keptSet(e); }
      }
      return { id, title: titleOf(id), branch: set.branch, base: null, ahead: null, folder };
    }
    const lead = deps.archive().threadsOf(id).from;
    const [p, l] = await Promise.all([read(deps.cwdOf(id)), lead ? read(deps.cwdOf(lead)) : null]);
    // Its own branch: its place is not the one of the chat it is a thread of.
    const own = !!p?.ok && !!p.place && !!p.branch && !(l?.ok && l.place && normalizeCwd(l.place) === normalizeCwd(p.place));
    const tree = treeOf(id);
    const folder = tree && !tree.away && existsSync(tree.folder) ? await fateOf(id, tree, lists) : null;
    return { id, title: titleOf(id), branch: own ? p?.branch ?? null : null, base: own ? p?.base ?? null : null, ahead: own ? p?.ahead ?? null : null, folder };
  };

  return {
    /**
     * What archiving a chat would do, for the page's dialog: the chat itself, and each thread under it not archived
     * yet, threads of threads too (`PlanRow`). Reads only.
     * @param {string} id @returns {Promise<{ lead: PlanRow, threads: PlanRow[] }>}
     */
    async plan(id) {
      const chainId = String(id || "");
      if (!(deps.archive().hasChain ? deps.archive().hasChain(chainId) : deps.archive().getChain(chainId))) throw refused(404, "no such session");
      const under = threadsUnder(chainId).filter((t) => !archivedOf(t));
      const places = new Map();
      const lists = new Map();
      const rows = await Promise.all([chainId, ...under].map((x) => rowOf(x, places, lists)));
      return { lead: rows[0], threads: rows.slice(1) };
    },
    /**
     * A chat archived, and with `threads` every thread under it not archived yet (Archive all), else it alone (Only
     * this chat) — each as the page's Archive writes it. Each thread Archive all takes is marked archived with it
     * (`archivedWith`), to come back with it; the chat itself is its own. → the chats archived, and what became of each
     * thread's folder, once each is settled, and `already` where the chat itself was archived before, which a press of
     * Archive on a row that had not heard so asks (X6: the page and the command said "archived" of nothing done).
     * Refused where the chat itself could not be archived; a thread that could not be is logged.
     * @param {string} id @param {{ threads?: boolean }} [o]
     * @returns {Promise<{ archived: string[], folders: FolderDone[], already?: true }>}
     */
    async archive(id, { threads = false } = {}) {
      const chainId = String(id || "");
      if (!(deps.archive().hasChain ? deps.archive().hasChain(chainId) : deps.archive().getChain(chainId))) throw refused(404, "no such session");
      const already = archivedOf(chainId);
      const ids = [chainId, ...(threads ? threadsUnder(chainId).filter((t) => !archivedOf(t)) : [])];
      /** @type {string[]} */
      const archived = [];
      /** @type {Promise<FolderDone | null>[]} */
      const going = [];
      for (const x of ids) {
        if (archivedOf(x)) continue;
        // The write says so to the server, whose hook would put its folder away (`archived`): this does, to answer
        // what became of it.
        archiving.add(x);
        let r;
        try {
          r = deps.setArchived(x, true);
        } finally {
          archiving.delete(x);
        }
        if (r.errors.length) {
          if (x === chainId) throw refused(400, `it could not be archived: ${r.errors.join("; ")}`);
          log("warn", `threads: ${x}, under ${chainId}, could not be archived with it (${r.errors.join("; ")})`);
          continue;
        }
        if (x === chainId) ownAgain(x);
        else deps.archive().mergeMeta(x, { archivedWith: chainId });
        archived.push(x);
        going.push(put(x));
      }
      const folders = /** @type {FolderDone[]} */ ((await Promise.all(going)).filter(Boolean));
      return { archived, folders, ...(already ? { already: /** @type {const} */ (true) } : {}) };
    },
    /**
     * A thread detached from its lead: a chat of its own, letters between the two no longer flowing. Its folder stays
     * (`DETACH_PUTS_FOLDER_AWAY`). Refused where the chat is no thread.
     * @param {string} id @returns {Promise<{ id: string, lead: string }>}
     */
    async detach(id) {
      const chainId = String(id || "");
      if (!(deps.archive().hasChain ? deps.archive().hasChain(chainId) : deps.archive().getChain(chainId))) throw refused(404, "no such session");
      const done = deps.unlink(chainId);
      // `noThread`: told apart from a 409 of a chat another tab writes in, which a command line reads as busy.
      if (!done) throw refused(409, "this chat is no thread: it has no lead to detach from", { noThread: true });
      log("info", `threads: ${chainId} detached from its lead ${done.lead}`);
      // Archived with its lead, it is no thread of the lead now: its own, it stays as it is when the lead comes back.
      ownAgain(chainId);
      // Put away, its next turn makes it again (`ready`).
      if (DETACH_PUTS_FOLDER_AWAY) await inTurn(chainId, () => putAway(chainId, () => true), null);
      return done;
    },
    /**
     * A chat made a thread of another (`lead`), as Detach's inverse: refused in words where it cannot be
     * (core/threads.js `attachProblem`, with `cannot`), and where the two are in different projects (`move`, with its lead's
     * `project`): it moves to that project with its lead named (sessions/project-move.js), which makes it the thread in
     * the same step. Already its thread, nothing changes (`already`). Its folder stays where it works.
     * @param {string} id @param {string} lead @returns {Relinked & { already?: true }}
     */
    attach(id, lead) {
      const chainId = String(id || "");
      const to = String(lead || "");
      const a = deps.archive();
      if (!a.hasChain(chainId) || !a.hasChain(to)) throw refused(404, "no such session");
      if (a.threadsOf(chainId).from === to) return { id: chainId, lead: to, from: to, already: true };
      const problem = attachProblem(a, chainId, to);
      // `cannot`: told apart from a 409 of a chat another tab writes in, which a command line reads as busy.
      if (problem) throw refused(409, `it cannot be made a thread of that chat: ${problem}`, { cannot: true });
      const project = a.chainHead(to)?.project_id ?? null;
      if (a.chainHead(chainId)?.project_id !== project)
        throw refused(409, "it is in another project than its new lead: move it to that project with its lead named, which makes it the thread", { move: true, project });
      const done = deps.attach(chainId, to);
      log("info", `threads: ${chainId} made a thread of ${to}${done.from ? ` (a thread of ${done.from} before)` : ""}`);
      relinked(done);
      return done;
    },
    /**
     * A chat made a thread of another, here or by its move to its lead's project: its own again where an Archive all of
     * the lead it had archived it, what each lead waits on said again, and its agent told whose thread it is now and
     * how to write it, at its next turn (core/threads.js `leadNotice`). @param {Relinked} done
     */
    relinked: (done) => relinked(done),
    /**
     * The server heard a chat archived, otherwise than by `archive`: archived on its own, no chat brings it back with
     * itself; its folder put away where it is a thread's. @param {string} id
     */
    archived: (id) => {
      const chainId = String(id);
      if (archiving.has(chainId)) return;
      ownAgain(chainId);
      void put(chainId);
    },
    /**
     * The server heard a chat brought back, however it was: its own again; its folder made again where archiving put
     * it away; and the threads its Archive all archived with it brought back too (`bringThreads`). @param {string} id
     */
    unarchived: (id) => {
      const chainId = String(id);
      ownAgain(chainId);
      void back(chainId);
      void inTurn(chainId, () => bringThreads(chainId), /** @type {string[]} */ ([]));
    },
    /**
     * The threads under a chat its Archive all archived with it, archived still: those that come back with it.
     * @param {string} id @returns {string[]}
     */
    archivedWith: (id) => archivedWith(String(id || "")),
    /**
     * A chat's folder that archiving put away and that is not there again: where, on which branch, and why git did not
     * make it (`FolderNotMade`) — for a chat brought back, once its steps have settled. Null where its folder is there,
     * or Filament made none for it.
     * @param {string} id @returns {FolderNotMade | null}
     */
    notMade: (id) => {
      const chainId = String(id || "");
      const set = setFor(chainId);
      if (set && set.run.phase !== "ready") return notMade.get(set.run.owner) || { folder: set.run.root, branch: set.branch, error: set.run.error || "The worktree set has not been restored." };
      const tree = treeOf(chainId);
      if (!tree?.away) return null;
      return notMade.get(chainId) || { folder: tree.folder, branch: tree.branch, error: "its folder could not be made again: Filament's log says why" };
    },
    /**
     * A thread's folder there before a turn of it runs: made again where archiving put it away (`makeAgain`), after
     * whatever step on it runs now. Answers at once for a chat Filament made no folder for.
     * @param {string} id @returns {Promise<{ ok: true } | { ok: false, error: string }>}
     */
    ready(id) {
      const chainId = String(id || "");
      const set = setFor(chainId);
      if (!steps.has(set?.run.owner || chainId) && !treeOf(chainId)?.away && set?.run.phase !== "archived") return Promise.resolve({ ok: true });
      return back(chainId);
    },
    /**
     * Once the steps on a chat's folder queued so far have ended — the threads brought back with it, and their folders,
     * among them. @param {string} id @returns {Promise<void>}
     */
    settled: async (id) => {
      await settledOf(String(id));
      const set = setFor(id);
      if (set && set.run.owner !== id) await settledOf(set.run.owner);
    },
  };
}

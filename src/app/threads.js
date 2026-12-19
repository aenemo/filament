// @ts-check
// Threads at work (core/threads.js; the owner's of 11-09 and 11-11): a chat's agent starts a chat of its own, linked to
// its own — an advisor it writes for reviews, a worker it hands a part to —, on the model, provider and effort it names,
// in its own folder or another: one no project holds yet is asked for whatever a write there would do (Full access
// aside), another project's as a write there would be. Where it would work in its starter's folder and may write, it
// works on a branch of its own, in a git worktree made from that folder's last commit (the owner's design of 11-30).
// The thread may no more than its starter (its asking settings, tool switches and privacy copied whole); a model named
// with its coding agent's mode, or whose route sets one, is refused. Its first message is the starter's brief, posted as Filament's own turn; with `notify`, its first finished
// reply comes back to the starter as a letter, owed across a restart (`threadStart` on its chat, `reconcile`). Threads
// go THREAD_LIMITS.depth levels deep: a thread starts threads, one at the deepest level none (`standingOf`); how many a
// chat starts has no limit (the owner's of 12-19). A routine's run, a chat of another machine's agents, a team's, and a
// sub-agent start none. The person starts one too (`child`): empty, in its lead's own folder, its first message theirs.
import { removeEmptyDirSync } from "../files/remove-tree.js";
import { mkdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { commonOf } from "../adapters/git/worktree-records.js";
import { normalizeCwd } from "../core/project-id.js";
import { SUBAGENT_EFFORTS } from "../core/schema.js";
import { holdsToReading, parallelWriters } from "../core/meta-words.js";
import { headChars } from "../core/text.js";
import { inNotice, unnoticed } from "../core/notices.js";
import { THREAD_LIMITS, briefBlock, briefProblem, threadBranch, threadDepth } from "../core/threads.js";
import { ADDED_FOLDERS_MAX, namesMode } from "../services/session-settings.js";
import { LETTER_CHARS } from "./letters.js";

/** @param {number} status @param {string} message */
const refused = (status, message) => Object.assign(new Error(message), { status });

/** How long a brief's turn is given to be refused before the thread counts as started. */
const STARTS_MS = 1500;
/** What a start from a thread at the deepest level is told. @param {string} from  the chat that started it */
const tooDeep = (from) =>
  `a thread of a thread starts none of its own, as threads go ${THREAD_LIMITS.depth} levels deep: say in your reply which thread you would start and why, or ask your lead for it in a letter (Filament's envelope tool, to: "${from}")`;

/**
 * What a start asks for: its title, orchestrator preset (`as`), model and who serves it, effort, folder, brief, whether
 * its first reply comes back as a letter, and the machine it runs on (`machine`: another machine kept for this
 * Filament's agents, where its folder is a path there; none for this one).
 * @typedef {{ title?: unknown, as?: unknown, model?: unknown, provider?: unknown, effort?: unknown, folder?: unknown, brief?: unknown, notify?: unknown, machine?: unknown }} ThreadStart
 */
/**
 * A thread started: its chat, title, the model it runs on, its folder, whether that folder became a project now
 * (`made`), and whether the person was asked for the folder and said yes (`asked`). `meta`: the orchestrator preset
 * leading it, when started as one. `branch`: the branch of the worktree
 * of its own it works in, null for none. `shares`: why it works in its starter's own folder, on its files as they are —
 * "named" (the start named that folder), "reads" (it may only read), or why git could make it no worktree there —; null
 * where it does not. `machine`: one started on another machine (app/remote-threads.js), `id` its stand-in here: that
 * machine's name, its chat there, the mode it runs in there (`mode`, as that machine's grants let the lead's, `sent`;
 * null where it says none), whether it works in a copy of the lead's folder sent there, and what of the lead's
 * settings stays here (its allow rules and added folders); `asked` there is the person's yes for that copy.
 * @typedef {{ id: string, title: string, model: string, effort: string | null, meta?: { tag: string, name: string } | null, folder: string, branch: string | null, shares: string | null, made: boolean, asked: boolean, notify: boolean,
 *   machine?: { name: string, chat: string, mode: string | null, sent: string | null, copy: boolean, stays: { allows: number, folders: number } } }} ThreadStarted
 */
/**
 * A worktree made for a thread, as places.js `ownWorktree` makes one: what takes it back, and where the chat works in it.
 * @typedef {{ main: string, folder: string, branch: string, cwd: string, place: string, setId?: string }} ThreadTree
 */
/**
 * What a start made for its thread beside its chat, which goes back with a thread that did not start: the folders it
 * created for a folder that was not there, deepest first (`dirs`), and the project made for a folder no project held
 * (`project`, its id).
 * @typedef {{ dirs: string[], project: string | null }} ThreadMade
 */
/**
 * The folder a start asks the person for: one no project holds yet, or that is not there (`fresh`), else a project's
 * that is not its starter's own folder.
 * @typedef {{ folder: string, fresh: boolean }} ThreadFolder
 */
/**
 * What a start asks of the turn its call is in, for a folder that is not its starter's own (`folder`): the person's
 * yes, asked for as agent/thread-tool.js `folderVerdict` says — `asked` false where the chat's mode runs it unasked —,
 * or thrown, with why the thread may not start there. The loop judged and asked before the call ran (agent/loop.js
 * `admit`); a coding agent's call asks on its turn's card (agent/thread-tool.js `folderAskOf`). None where no turn runs.
 * `mode`: the permission mode that turn runs in now. A turn Filament holds to reading — a plan's, a watcher's wake —
 * runs so whatever its chat's own mode says, and a thread it starts reads only too: a chat of its own would else do
 * what the turn that started it may not. `send`: the person's yes for a project's first copy to another machine, for a
 * thread there, asked on the turn's card (agent/thread-tool.js `sendAskOf`): their Allow alone sends it. `signal`: the
 * turn's stop, which stops a copy on its way.
 * @typedef {{ folder?: ((at: ThreadFolder) => Promise<{ asked: boolean }>) | null, mode?: (() => string | null) | null,
 *   send?: ((o: import("./agent/remote-agents.js").SendAsk) => Promise<boolean>) | null, signal?: AbortSignal | null }} ThreadCtx
 */

/**
 * @param {{
 *   sessions: { create: (args: any) => any, launchInfo: (id: string) => any, settingsOf: (id: string) => any, folderProject: (cwd: string) => { home: string, projectId: string, known: boolean },
 *     besideFacts: (id: string) => { busy: boolean, asking?: boolean, last: { text: string, why: string, failed?: boolean, stopped?: boolean, endedAt?: number | null } | null } },
 *   archive: () => any,
 *   worktreeSets?: () => ReturnType<typeof import("./worktree-sets.js").createWorktreeSets>,
 *   registry: () => any,
 *   chatEffortOf: (model: string, wanted: string, asked: boolean) => { name: string, effort: string | null },
 *   postTurn: (chainId: string, body: any) => Promise<{ status: number, body: any }>,
 *   letters: { notice: (from: string, l: { to: string, subject: string, text: string }) => { ok: boolean, text: string }, firstReply: (chainId: string, l: { subject: string, text: string }) => boolean },
 *   started?: (starterId: string, threadId: string) => void,
 *   remove: (chainId: string) => Promise<unknown>,
 *   dropProject?: (projectId: string) => Promise<unknown>,
 *   folderOk: (folder: string) => { ok: boolean, why: string | null },
 *   modeOf?: (model: string) => string | null,
 *   upstreamOf?: (model: string) => string | null,
 *   places?: { own: (cwd: string, name: string) => Promise<({ ok: true } & ThreadTree) | { ok: false, outside: string } | { ok: false, error: string, cannot?: "roots" | "lacks" }>, takeBack: (made: { main: string, folder: string, branch: string }) => Promise<string | null>,
 *     template?: (chatId: string, made: ThreadTree) => unknown, untemplate?: (chatId: string, why: string) => unknown },
 *   remote?: { start: (o: import("./remote-threads.js").RemoteStart) => Promise<ThreadStarted> } | null,
 *   agentCards?: () => { list: () => import("../services/agent-cards.js").AgentCard[], find: (tag: string) => import("../services/agent-cards.js").AgentCard | null } | null,
 *   parallelFor?: (chainId: string) => boolean,
 *   log?: (level: string, msg: string) => void,
 *   wait?: (ms: number) => Promise<void>,
 * }} deps
 *   `folderOk`: whether a folder is one chats may work in (agent/turn.js `folderVerdict`): `why` "missing" for one not
 *   there. `started`: a thread started, its brief's post taken — the pages showing its starter draw it on their card.
 *   `modeOf`: the mode a turn on a model sets its coding agent to, its route's own included (engine.js
 *   `agentModeOf`), null for none. `upstreamOf`: the provider or coding agent a model's turns go to (engine.js
 *   `upstreamOfModel`), which a model named alone runs at first. `places`: a thread's own worktree made (`own`, as a
 *   team's flow box's: under the folders Filament may work in; `outside` where its folder is in no repository, or one
 *   with no commit yet; `cannot`, a refusal no git puts right), taken back, its project's template copied in and that copy ended; none (a test's), a
 *   thread shares its starter's folder. `remote`: a thread started on another machine (app/remote-threads.js), once
 *   this machine's checks passed and its slot is taken; none, and a start that names a machine is refused
 *   `dropProject`: a project deleted with its Space (memory's `deleteProject`), for one a start made that holds no chat
 *   once its thread did not start (`ThreadMade`); none, and it stays.
 */
export function createThreads(deps) {
  const log = deps.log || (() => {});
  const wait = deps.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));

  /**
   * What a chat may do as it stands, to set on its thread: its mode, rules, commands refused, second look and the
   * folders added to its own for reading (`loop.addedFolders`),
   * its tool switches, and what of it memory may learn, index and must redact — each from where its document takes it,
   * so the thread may no more than its starter whatever its own project says. Its rules are its starter's own: those a
   * lead on another machine keeps the starter to (marked `lead`, which no layer holds) keep the thread too, through the
   * keeps it is made with (sessions' `create`). `deepest`: the thread is at the deepest level threads go, so it starts
   * none: its thread tool is off, and its agent is never offered it, nor the prompt's words that name it.
   * @param {string} id @param {boolean} deepest
   */
  const askingOf = (id, deepest) => {
    const eff = deps.sessions.settingsOf(id)?.effective || {};
    const loop = eff.loop || {};
    const rules = Array.isArray(loop.rules) ? loop.rules.filter((/** @type {any} */ r) => r?.lead !== true) : loop.rules;
    const privacy = eff.privacy || {};
    const kept = {
      ...(privacy.bashDeny != null ? { bashDeny: privacy.bashDeny } : {}),
      ...(privacy.learn != null ? { learn: privacy.learn } : {}),
      ...(privacy.index != null ? { index: privacy.index } : {}),
      ...(privacy.redact != null ? { redact: privacy.redact } : {}),
    };
    const tools = deepest ? { ...(loop.tools && typeof loop.tools === "object" ? loop.tools : {}), thread: false } : loop.tools;
    return {
      loop: {
        ...(loop.permissions != null ? { permissions: loop.permissions } : {}),
        ...(rules != null ? { rules } : {}),
        ...(loop.secondLook != null ? { secondLook: loop.secondLook } : {}),
        // Its starter's layers add up; one layer holds so many, and the thread's own takes the first of them.
        ...(Array.isArray(loop.addedFolders) ? { addedFolders: loop.addedFolders.slice(0, ADDED_FOLDERS_MAX) } : {}),
        ...(tools != null ? { tools } : {}),
      },
      ...(Object.keys(kept).length ? { privacy: kept } : {}),
    };
  };

  /**
   * Where a chat stands among the threads' links (the archive's `threadsOf(...).from`), walked up from it: how many
   * levels of threads deep it is (core/threads.js `threadDepth`: 0 for a chat that is no thread, 1 for a thread, 2 for
   * a thread's thread) and the chat that started it (`from`). A link back to a chat the walk passed, a loop only a
   * broken archive holds, counts as deeper than threads go: such a chat starts none.
   * @param {any} a  the archive @param {string} id
   * @returns {{ depth: number, from: string | null }}
   */
  const standingOf = (a, id) => {
    const fromOf = (/** @type {string} */ x) => a.threadsOf?.(x)?.from ?? null;
    const depth = threadDepth(fromOf, id);
    if (depth === Infinity) log("warn", `threads: the links above chat ${id} lead back to a chat they passed; it starts no thread`);
    return { depth, from: fromOf(id) };
  };
  /**
   * A chat's effort for a thread on `on`, as a sub-agent inherits it (subagents.js `mainEffort`): the chat's setting,
   * else the level its model's name spells; null where it cannot be read. @param {string} chainId @param {string | null} on
   * @returns {{ level: string, asked: boolean } | null}
   */
  const mainEffortOf = (chainId, on) => {
    try {
      return deps.registry()?.mainEffort?.(chainId, on) ?? null;
    } catch {
      return null;
    }
  };

  /** The folder a start names, whole; "" for none. @param {unknown} v */
  const folderIn = (v) => {
    const f = String(v ?? "").trim();
    if (!f) return "";
    if (!isAbsolute(f)) throw refused(400, `folder is a whole path, as ${process.platform === "win32" ? "C:\\work\\site" : "/home/you/site"}; "${f.slice(0, 80)}" is not one`);
    return resolve(f);
  };

  /** The nearest folder of a path that is there. @param {string} p */
  const nearest = (p) => {
    let at = p;
    for (;;) {
      try {
        if (statSync(at).isDirectory()) return at;
      } catch {}
      const up = dirname(at);
      if (up === at) return at;
      at = up;
    }
  };

  /**
   * A start as it stands, kept on its thread's chat (`threadStart`) from before its brief is posted until it is settled
   * — its brief's turn began; with `notify`, its first reply went to its starter —, so a restart finds it (`reconcile`):
   * `content`, the brief as posted; `answered`, its call answered that it started; `tree`, the worktree made for it;
   * `made`, the folders and project made for it (`ThreadMade`). Bookkeeping, logged where it fails.
   * @param {string} id
   * @param {{ starter: string, title: string, notify: boolean, content: unknown[], answered?: boolean, tree?: { main: string, folder: string, branch: string }, made?: ThreadMade } | undefined} start
   */
  const keepStart = (id, start) => {
    try {
      deps.archive().mergeMeta(id, { threadStart: start });
    } catch (/** @type {any} */ e) {
      log("warn", `threads: ${id}'s start could not be ${start ? "kept for a restart" : "settled"} (${e?.message || e})`);
    }
  };

  /**
   * The threads whose first reply is owed to their starter (`notify`), by the thread's id: sent as a turn of the thread
   * lets go of its chat (`released`). The post answers at its head, while the turn has only begun: the real Filament's
   * said "no reply" of every first turn (the trial of 11-11). `starting`: its brief's post has not answered yet, so a
   * turn's end waits for it (`let`: one came meanwhile) — a brief refused at once owes nothing.
   * @type {Map<string, { starter: string, title: string, starting: boolean, let: boolean }>}
   */
  const owed = new Map();
  /**
   * A first reply as a letter holds it: its agent's words, with no notice of Filament's in them (core/notices.js
   * `unnoticed`) — whole, or its head and where the rest is, where it is more than a letter's LETTER_CHARS.
   * @param {string} id @param {string} text
   */
  const replyLetter = (id, text) => {
    const words = unnoticed(text);
    if (words.length <= LETTER_CHARS) return words;
    const rest = `\n\n[Filament: its reply is ${words.length.toLocaleString("en-US")} characters, more than a letter holds: this is how it begins, and the rest is in its chat (${id}).]`;
    return `${headChars(words, LETTER_CHARS - rest.length)}${rest}`;
  };
  /**
   * A thread's first reply, or why there is none, as Filament's letter from it to its starter (letters.js `notice`):
   * never counted among its agent's letters, nor refused past them. The debt is settled. @param {string} id @param {string} text
   */
  const notifyNow = (id, text) => {
    const o = owed.get(id);
    if (!o) return;
    owed.delete(id);
    const sent = deps.letters.notice(id, { to: o.starter, subject: `${o.title}: its first reply`, text });
    if (!sent.ok) log("warn", `threads: ${id}'s first reply did not reach ${o.starter} (${sent.text})`);
    keepStart(id, undefined);
  };
  /**
   * A worktree made for a thread that is not there to use it goes back, its branch with it (places.js `takeBack`): what
   * stays is logged. @param {{ main: string, folder: string, branch: string, setId?: string } | null | undefined} tree
   */
  const takeBackTree = async (tree) => {
    if (tree?.setId) {
      try {
        if (!deps.worktreeSets) throw new Error("Worktree sets are unavailable.");
        await deps.worktreeSets().discard(tree.setId);
      } catch (/** @type {any} */ e) { log("warn", "threads: the worktree set stays in " + tree.folder + " (" + e.message + ")"); }
      return;
    }
    if (!tree || !deps.places) return;
    const stays = await deps.places.takeBack(tree).catch((/** @type {any} */ e) => String(e?.message || e));
    log(stays ? "warn" : "info", `threads: the worktree ${tree.folder} taken back${stays ? `; ${stays}` : ""}`);
  };
  /** A kept start's worktree, as `keepStart` wrote it; null for none. @param {any} t */
  const keptTree = (t) =>
    t && typeof t === "object" && typeof t.main === "string" && typeof t.folder === "string" && typeof t.branch === "string" && t.main && t.folder && t.branch
      ? { main: t.main, folder: t.folder, branch: t.branch, ...(typeof t.setId === "string" ? { setId: t.setId } : {}) }
      : null;
  /**
   * A start's folder that is not there, made: the folders created for it, deepest first, from it up to the first that
   * was not there (`mkdirSync`'s answer) — none where another made it meanwhile. @param {string} folder @returns {string[]}
   */
  const makeFolder = (folder) => {
    const first = mkdirSync(folder, { recursive: true });
    if (!first) return [];
    /** @type {string[]} */
    const dirs = [];
    for (let at = resolve(folder); ; at = dirname(at)) {
      dirs.push(at);
      if (normalizeCwd(at) === normalizeCwd(resolve(first)) || dirname(at) === at) return dirs;
    }
  };
  /** A kept start's folders and project made, as `keepStart` wrote them; null for none. @param {any} m @returns {ThreadMade | null} */
  const keptMade = (m) => {
    if (!m || typeof m !== "object") return null;
    const dirs = Array.isArray(m.dirs) ? m.dirs.filter((/** @type {unknown} */ d) => typeof d === "string" && isAbsolute(d)) : [];
    const project = typeof m.project === "string" && m.project ? m.project : null;
    return dirs.length || project ? { dirs, project } : null;
  };
  /**
   * What a start made beside a thread that is not there to use it goes back (`ThreadMade`), once its chat is gone: its
   * project where no chat is in it now — deleting a project deletes its chats, so it is asked in the same step —, then
   * each folder it created, deepest first, while it is empty; one that holds anything stays, with those above it. A
   * project that stays — a chat is in it, which works in its folder — keeps its folders too. What stays is logged.
   * @param {ThreadMade | null | undefined} made
   */
  const takeBackMade = async (made) => {
    if (!made) return;
    if (made.project) {
      const project = made.project;
      /** @type {boolean} */
      let held;
      try {
        held = (deps.archive().chainsForProject?.(project, { limit: 1 }) ?? [null]).length > 0;
      } catch {
        held = true;
      }
      const gone =
        !held && !!deps.dropProject
          ? await deps.dropProject(project).then(
            () => true,
            (/** @type {any} */ e) => (log("warn", `threads: the project ${project} made for a thread that did not start stays (${e?.message || e})`), false),
          )
          : false;
      if (!gone) {
        if (held) log("info", `threads: the project ${project} made for a thread that did not start stays, its folder with it: a chat is in it`);
        return;
      }
      log("info", `threads: the project ${project} made for a thread that did not start taken back`);
    }
    for (const dir of made.dirs)
      try {
        removeEmptyDirSync(dir);
      } catch (/** @type {any} */ e) {
        if (e?.code === "ENOENT") continue;
        log("info", `threads: ${dir}, made for a thread that did not start, stays (${e?.code === "ENOTEMPTY" || e?.code === "EEXIST" ? "something is in it" : e?.code || e?.message || e})`);
        return;
      }
  };

  /** A post refused as Filament stops: its turn waits for the next start, which posts it again. @param {{ status: number, body: any }} r */
  const restarting = (r) => r.status === 503 && !!r.body?.restarting;
  /** Why a post was refused, in its own words. @param {{ status: number, body: any }} r */
  const refusalOf = (r) => String(r.body?.error || `HTTP ${r.status}`);
  /**
   * A thread whose call answered that it started, and whose brief was then refused — past the start's wait, or posted
   * again as Filament started —: taken back, its worktree and what its start made with it, and its starter told by
   * Filament's letter (letters.js `notice`), as it was told the thread started. @param {string} id @param {{ starter: string, title: string }} o
   * @param {string} why @param {{ main: string, folder: string, branch: string } | null} tree @param {ThreadMade | null} made
   */
  const briefLost = async (id, o, why, tree, made) => {
    owed.delete(id);
    const text = `The thread "${inNotice(o.title)}" (${id}) did not start after all: its first turn was refused (${why}). Filament took it back${tree ? `, with its worktree and the branch ${tree.branch}` : ""}. Start it again, on another model if that was why.`;
    const sent = deps.letters.notice(id, { to: o.starter, subject: `${o.title}: it did not start`, text });
    if (!sent.ok) log("warn", `threads: ${id}'s starter was not told it did not start (${sent.text})`);
    if (tree) await Promise.resolve(deps.places?.untemplate?.(id, "its thread did not start")).catch(() => {});
    const gone = await deps.remove(id).then(
      () => true,
      (/** @type {any} */ e) => (log("warn", `threads: ${id}, a thread whose brief was refused, stays (${e?.message || e})`), false),
    );
    if (!gone) return;
    await takeBackTree(tree);
    await takeBackMade(made);
  };
  /**
   * As Filament starts: a thread whose call answered that it started, and whose brief's turn had not begun as Filament
   * stopped (its worktree's template still copying in, say), gets its brief posted now, its first reply owed again.
   * @param {string} id @param {{ starter: string, title?: unknown, notify?: unknown, tree?: unknown, made?: unknown }} start @param {unknown[]} content
   */
  const briefAgain = (id, start, content) => {
    const title = String(start.title || "");
    const debt = start.notify === true ? { starter: start.starter, title, starting: true, let: false } : null;
    if (debt) owed.set(id, debt);
    log("info", `threads: ${id}'s brief posted again: Filament stopped after its start answered, before its first turn began`);
    void deps.postTurn(id, { content, by: "thread" }).then(
      (r) => {
        if (r.status >= 300) {
          if (restarting(r)) owed.delete(id);
          else void briefLost(id, { starter: start.starter, title }, refusalOf(r), keptTree(start.tree), keptMade(start.made));
        } else if (debt) {
          debt.starting = false;
          if (debt.let) sendOwed(id);
        } else keepStart(id, undefined);
      },
      (/** @type {any} */ e) => {
        owed.delete(id);
        log("warn", `threads: ${id}'s brief could not be posted again (${e?.message || e}); the next start tries again`);
      },
    );
  };
  /** @param {string} why */
  const noReply = (why) => `Its first turn ended with no reply${why ? ` (${why})` : ""}. Open the chat to see why.`;

  /**
   * A turn of a thread that owes its first reply let go of its chat: sent now, read from its newest turn, or why there
   * is none. It waits on while the chat is at work, while a question of its turn waits for the person — its words are
   * no reply —, and where the turn was cut off before any reply, which a turn of Filament's own goes on from.
   * @param {string} id
   */
  const sendOwed = (id) => {
    const o = owed.get(id);
    if (!o) return;
    if (o.starting) {
      o.let = true;
      return;
    }
    let f;
    try {
      f = deps.sessions.besideFacts(id);
    } catch (/** @type {any} */ e) {
      log("warn", `threads: ${id}'s first reply could not be read (${e?.message || e})`);
      return;
    }
    if (f.busy || f.asking || !f.last) return;
    const l = f.last;
    if (!l.text && !l.failed && !l.stopped && !l.endedAt) return;
    notifyNow(id, l.text ? replyLetter(id, l.text) : noReply(l.why || (l.stopped ? "it was stopped" : "")));
  };

  /**
   * A thread of a chat on another machine that owes that chat its first reply (`agentLead.owes`, kept as it started:
   * http/admin/sessions.js): read as a local thread's is (`sendOwed`) as a turn of it lets go of its chat, and put in
   * its outbox for that machine (letters.js `firstReply`, which puts it there once). The debt is kept on the chat, so a
   * restart owes it still (`reconcile`). → whether it owes it still.
   * @param {string} id
   */
  const sendOwedThere = (id) => {
    let m;
    try {
      m = deps.archive().metaOf(id, ["agentDevice", "agentLead"]);
    } catch {
      return false;
    }
    if (typeof m?.agentDevice !== "string" || m?.agentLead?.owes !== true) return false;
    let f;
    try {
      f = deps.sessions.besideFacts(id);
    } catch (/** @type {any} */ e) {
      log("warn", `threads: ${id}'s first reply could not be read (${e?.message || e})`);
      return true;
    }
    if (f.busy || f.asking || !f.last) return true;
    const l = f.last;
    if (!l.text && !l.failed && !l.stopped && !l.endedAt) return true;
    const title = String(deps.archive().getChain?.(id)?.title || "") || "untitled";
    const text = l.text ? replyLetter(id, l.text) : noReply(l.why || (l.stopped ? "it was stopped" : ""));
    if (!deps.letters.firstReply(id, { subject: `${title}: its first reply`, text })) {
      log("warn", `threads: ${id}'s first reply waits: its outbox for its lead's machine is full`);
      return true;
    }
    try {
      deps.archive().updateMeta(
        id,
        (/** @type {any} */ meta) => {
          if (meta.agentLead && typeof meta.agentLead === "object") delete meta.agentLead.owes;
        },
        ["agentLead"],
      );
    } catch (/** @type {any} */ e) {
      log("warn", `threads: ${id}'s first reply went, and its debt could not be settled (${e?.message || e})`);
    }
    return false;
  };

  /**
   * Where a start works: the folder it names (`named`), else its starter's; whether chats may work there now (`there`,
   * "missing" for one to be made); whether a project holds it, and whether it is its starter's own — or the refusal, in
   * words.
   * @param {any} info  the starter's launch info @param {ThreadStart} input
   * @returns {{ folder: string, named: boolean, there: { ok: boolean, why: string | null }, known: boolean, own: boolean, setId: string | null }}
   */
  const placeOf = (info, input) => {
    const named = folderIn(input.folder);
    const folder = named || String(info.cwd || "");
    if (!folder) throw refused(400, "this chat has no folder: name the thread's");
    const there = deps.folderOk(folder);
    if (!there.ok && there.why !== "missing") throw refused(403, `the thread cannot work in ${folder}: ${there.why === "outside" ? "it is under no folder listed in agentLoop.roots" : there.why}`);
    if (!there.ok) {
      const parent = deps.folderOk(nearest(folder));
      if (!parent.ok) throw refused(403, `the thread cannot work in ${folder}: ${parent.why === "outside" ? "it is under no folder listed in agentLoop.roots" : parent.why}`);
    }
    const own = normalizeCwd(folder) === normalizeCwd(info.cwd);
    const setId = own && info.worktreeSet ? info.worktreeSet : null;
    if (setId && (!there.ok || !deps.worktreeSets)) throw refused(409, "The starter's worktree set is unavailable.");
    return { folder, named: !!named, there, known: !!setId || (there.ok && deps.sessions.folderProject(folder).known), own, setId };
  };
  /**
   * The worktree of its own a thread works in, in place of its starter's folder (`start`): made from that folder's last
   * commit on thread/<its title> — the first free name from it — as a team's flow box's is made. Where none can be —
   * the folder is in no git repository or one with no commit yet, a folder beside it would be under no folder Filament
   * may work in, the commit lacks the subfolder the chat works in — the thread shares the folder, and `shares` says why
   * in its own words (no colon: the page reads them back); any other failure is git's, and refuses the start in words,
   * never a quiet share of what the thread was to keep apart.
   * @param {string} folder @param {string} title
   * @returns {Promise<{ tree: ThreadTree, shares: null } | { tree: null, shares: string }>}
   */
  const treeOf = async (folder, title) => {
    const places = /** @type {NonNullable<typeof deps.places>} */ (deps.places);
    const got = await places.own(folder, threadBranch(title, Date.now()));
    if (got.ok) return { tree: { main: got.main, folder: got.folder, branch: got.branch, cwd: got.cwd, place: got.place }, shares: null };
    if ("outside" in got) return { tree: null, shares: got.outside };
    if ("cannot" in got && got.cannot === "roots") return { tree: null, shares: "a folder beside it would be under no folder Filament may work in" };
    if ("cannot" in got && got.cannot === "lacks") return { tree: null, shares: "its last commit lacks the folder this chat works in" };
    throw refused(500, `its worktree could not be made (${got.error}): put right what git says, or name this chat's folder (folder: "${folder}") for it to work on this chat's files`);
  };
  /** Per-repository worktree-creation queues: starts in one repo serialize so duplicate titles pick free names, while unrelated repos run in parallel. @type {Map<string, Promise<void>>} */
  const makingByRepo = new Map();
  /** @param {string} folder @param {string} title */
  const ownTree = async (folder, title) => {
    const key = await commonOf(folder);
    const prev = makingByRepo.get(key) || Promise.resolve();
    const made = prev.then(() => treeOf(folder, title));
    const tail = made.then(
      () => {},
      () => {},
    );
    makingByRepo.set(key, tail);
    tail.finally(() => {
      if (makingByRepo.get(key) === tail) makingByRepo.delete(key);
    });
    return made;
  };
  /** The folder a place asks the person for; null for its starter's own, a project's. @param {ReturnType<typeof placeOf>} p @returns {ThreadFolder | null} */
  const askedFor = (p) => (!p.known ? { folder: p.folder, fresh: true } : !p.own ? { folder: p.folder, fresh: false } : null);

  /**
   * Resolve the card a thread runs as from `as` or `model` (supporting `meta:<tag>`, `@<tag>`, tag, or exact name): an
   * orchestrator, or — by `as` or `meta:` alone — a worker card, which the thread runs as a Custom agent in its own mode
   * (the owner's of 12-11), as a chat picks one under the model picker's Custom tab. A model named alone that is a
   * worker card's name stays a model's name. Refuses a plugin's card (a copy of it is yours), and meta-in-meta when
   * both `as` and a `meta:` model are passed. When `remote` is true and `as` (or `meta:<tag>`) is not found locally,
   * passes the tag forward so the remote machine validates it against its own `/remote/me` lists (allowing remote-only
   * cards of its own).
   * @param {string} asInput @param {string} modelInput @param {string} providerInput @param {{ remote?: boolean }} [o]
   * @returns {{ metaCard: { tag: string, name: string, meta?: boolean, may?: string, shipped?: boolean, models?: readonly string[], efforts?: Readonly<Record<string, string>>, workers?: { parallelize?: boolean } | null } | null, backingNamed: string }}
   */
  const resolveMeta = (asInput, modelInput, providerInput, { remote = false } = {}) => {
    const store = deps.agentCards?.() || null;
    const cards = store ? store.list() : [];
    const listOf = (/** @type {any[]} */ list) => list.map((c) => `${c.tag} (${c.name})`).join(", ") || "none";
    const metaList = () => `orchestrators: ${listOf(cards.filter((c) => c.meta && !c.plugin))}; agents: ${listOf(cards.filter((c) => !c.meta && !c.plugin))}`;
    /** A card a thread can run as, or the refusal: a plugin's is its plugin's to change, as the Custom tab offers none. @param {any} card */
    const runnable = (card) => {
      if (card.plugin) throw refused(400, `"${card.name}" (${card.tag}) comes with the plugin ${card.plugin}: make a copy of it in Library › Agents to run a thread as it`);
      return card;
    };
    /** @param {string} word */
    const cleanTag = (word) => word.replace(/^(?:meta:|@)/i, "").trim().toLowerCase();
    /** @param {string} word */
    const lookupCard = (word) => {
      const cleaned = cleanTag(word);
      if (!cleaned) return null;
      return store?.find(cleaned) || cards.find((c) => c.tag === cleaned) || cards.find((c) => c.name.toLowerCase() === cleaned) || null;
    };
    const isMetaPrefix = (/** @type {string} */ s) => /^meta:[a-z0-9-]+$/i.test(s);
    if (asInput) {
      const card = lookupCard(asInput);
      if (!card) {
        if (remote) {
          const tag = cleanTag(asInput);
          if (!/^[a-z][a-z0-9-]{1,23}$/.test(tag)) throw refused(400, `invalid agent tag "${asInput}"`);
          if (modelInput && isMetaPrefix(modelInput)) throw refused(400, "model names a backing model when as names the agent the thread runs as; another cannot back it");
          return { metaCard: { tag, name: tag, shipped: false, models: [], efforts: {} }, backingNamed: modelInput };
        }
        throw refused(400, `no orchestrator or agent is called "${asInput}": ${metaList()}`);
      }
      if (modelInput) {
        if (isMetaPrefix(modelInput)) throw refused(400, "model names a backing model when as names the agent the thread runs as; another cannot back it");
        const maybe = !providerInput && !modelInput.includes("/") ? lookupCard(modelInput) : null;
        if (maybe?.meta) throw refused(400, "model names a backing model when as names the agent the thread runs as; an orchestrator cannot back it");
      }
      return { metaCard: runnable(card), backingNamed: modelInput };
    }
    if (modelInput && isMetaPrefix(modelInput)) {
      const card = lookupCard(modelInput);
      if (!card) {
        if (remote) {
          const tag = cleanTag(modelInput);
          if (!/^[a-z][a-z0-9-]{1,23}$/.test(tag)) throw refused(400, `invalid agent tag "${modelInput.slice(5)}"`);
          if (providerInput) throw refused(400, "provider names who serves a backing model: pass as for the agent the thread runs as and model with provider for its backing model");
          return { metaCard: { tag, name: tag, shipped: false, models: [], efforts: {} }, backingNamed: "" };
        }
        throw refused(400, `no orchestrator or agent is called "${modelInput.slice(5)}": ${metaList()}`);
      }
      if (providerInput) throw refused(400, "provider names who serves a backing model: pass as for the agent the thread runs as and model with provider for its backing model");
      return { metaCard: runnable(card), backingNamed: "" };
    }
    if (modelInput && !providerInput && !modelInput.includes("/")) {
      const card = lookupCard(modelInput);
      if (card?.meta) return { metaCard: runnable(card), backingNamed: "" };
    }
    return { metaCard: null, backingNamed: modelInput };
  };

  /**
   * What a start needs, read and judged before anyone is asked and anything is made: its starter, brief, orchestrator,
   * model and effort, title, place and where its starter stands among the links (`standingOf`) — or the refusal, in
   * words.
   * @param {string} starterId @param {ThreadStart} input
   */
  const checked = async (starterId, input) => {
    const a = deps.archive();
    const id = String(starterId || "");
    const starter = a?.chainHead?.(id) ?? a?.getChain?.(id);
    if (!starter) throw refused(404, "no such session");
    if (starter.kind === "team") throw refused(400, "a team's chat starts no thread: its main chat's agent does");
    const theirs = a.metaOf?.(starter.id, ["agentDevice", "routine", "remoteThread"]) || {};
    if (typeof theirs.agentDevice === "string") throw refused(403, "a chat of another machine's agents starts no thread on this machine");
    // A thread's stand-in for its chat on another machine (app/remote-threads.js): its agent runs there, and starts its
    // threads there.
    if (theirs.remoteThread && typeof theirs.remoteThread === "object")
      throw refused(403, `this thread runs on ${String(theirs.remoteThread.machine?.name || "another machine")}, and starts its threads there: write in it there, or send it a letter with the envelope tool`);
    // A routine's run is nobody's chat to answer in: it would start threads with nobody's word between them.
    if (theirs.routine) throw refused(403, "a routine's run starts no thread: say in your reply which thread you would start and why, for its person to read");
    // Threads go THREAD_LIMITS.depth levels deep, as sub-agents go one under a chat: a thread hands parts of its
    // workstream to threads of its own, and one at the deepest level starts none, so no chain of chats grows with nobody
    // there to follow it.
    const stands = standingOf(a, starter.id);
    if (stands.depth >= THREAD_LIMITS.depth) throw refused(403, tooDeep(String(stands.from)));
    const problem = briefProblem(input.brief);
    if (problem) throw refused(400, problem);
    const brief = String(input.brief).replace(/\r\n?/g, "\n").trim();
    const info = deps.sessions.launchInfo(starter.id) || {};
    // Its orchestrator and backing model: `as` or a meta-model name selects an orchestrator preset; `model` (with
    // optional `provider`) overrides its backing model, else the orchestrator's priority models, else the starter's.
    const asInput = String(input.as ?? "").trim();
    const rawModel = String(input.model ?? "").trim();
    const provider = String(input.provider ?? "").trim();
    const machine = String(input.machine ?? "").trim();
    const { metaCard, backingNamed: named } = resolveMeta(asInput, rawModel, provider, { remote: !!machine });
    if (provider && !named) throw refused(400, "provider names who serves the thread's model: name the model too");
    if (namesMode(named)) throw refused(400, "name the model alone: a thread asks as its starter does, so its coding agent's mode is not named");
    const wanted = input.effort == null || String(input.effort).trim() === "" ? null : String(input.effort).trim().toLowerCase();
    if (wanted && !SUBAGENT_EFFORTS.includes(wanted)) throw refused(400, `effort is one of ${SUBAGENT_EFFORTS.join(", ")}`);
    const title = String(input.title ?? "").replace(/\s+/g, " ").trim().slice(0, THREAD_LIMITS.title) || brief.split("\n")[0].replace(/\s+/g, " ").slice(0, THREAD_LIMITS.title);
    // Its effort where the start names none: its starter's, as a sub-agent inherits it (subagents.js `mainEffort`): the
    // chat's setting, else the level its model's name spells; "model" for none (the owner's of 12-02: the same model,
    // provider and effort as its starter's, unless the start names them).
    /** @param {string | null} on  the model the thread runs on */
    const inherited = (on) => mainEffortOf(starter.id, on);
    // On another machine (app/remote-threads.js): its model, mode, orchestrator and folder are that machine's to say,
    // read as it starts; nothing here is asked of this machine's models or folders.
    if (machine) {
      if (!deps.remote) throw refused(400, "this Filament starts no thread on another machine");
      if (provider) throw refused(400, `provider names who serves a model on this machine: a thread on ${machine} runs on a model named alone, as list_models with machine lists that machine's`);
      const metaModels = !named && Array.isArray(metaCard?.models) ? metaCard.models : [];
      const models = [...new Set([...metaModels, info.full, info.model].filter(Boolean).map(String))];
      const inh = wanted ? null : inherited(null)?.level ?? null;
      const hasMetaEfforts = !wanted && !named && !!metaCard?.efforts && Object.keys(metaCard.efforts).length > 0;
      const level = wanted ?? (hasMetaEfforts ? null : inh);
      const there = {
        machine,
        model: named || null,
        models,
        effort: level && level !== "model" ? level : null,
        ...(hasMetaEfforts ? { efforts: metaCard.efforts } : {}),
        ...(hasMetaEfforts && inh && inh !== "model" ? { fallbackEffort: inh } : {}),
        // `custom`: a worker card of this machine's, run as a Custom agent there; left out for a tag this machine has no
        // card of, which that machine's own lists judge.
        ...(metaCard ? { meta: { tag: metaCard.tag, name: metaCard.name, may: metaCard.may, shipped: metaCard.shipped, ...(typeof metaCard.meta === "boolean" ? { custom: !metaCard.meta } : {}) } } : {}),
        folder: String(input.folder ?? "").trim(),
        cwd: String(info.cwd || ""),
        ...(info.worktreeSet ? { worktreeSet: info.worktreeSet } : {}),
      };
      return { there, starter, brief, title, stands, lead: null, place: null, metaCard };
    }
    const own = String(info.full || info.model || "");
    let model = own;
    /** @type {string | null} */
    let cardEffort = null;
    if (named) {
      // A model named alone runs at its starter's provider first, where that serves it.
      const prefer = provider || !own ? null : (deps.upstreamOf?.(own) ?? null);
      const c = (await deps.registry()?.modelChoice?.(named, provider || null, prefer)) || { model: null, why: "Filament cannot read its models now" };
      if (!c.model) throw refused(400, `${named} cannot run now (${c.why}): name another model, or leave it out for this chat's`);
      model = String(c.model);
      // A name with no mode in it whose route sets one names it all the same (the second read of 11-12).
      const routed = deps.modeOf?.(model) ?? null;
      if (routed) throw refused(400, `${named} sets its coding agent's mode (${routed}) by its route, and a thread asks as its starter does: name another model, or leave it out for this chat's`);
    } else if (metaCard?.models?.length) {
      const prefer = own ? (deps.upstreamOf?.(own) ?? null) : null;
      for (const raw of metaCard.models) {
        if (!raw || namesMode(raw)) continue;
        const c = (await deps.registry()?.modelChoice?.(raw, null, prefer)) || null;
        if (!c?.model) continue;
        const picked = String(c.model);
        if (namesMode(picked) || deps.modeOf?.(picked)) continue;
        model = picked;
        cardEffort = typeof metaCard.efforts?.[raw] === "string" && metaCard.efforts[raw] ? metaCard.efforts[raw] : null;
        break;
      }
    }
    if (!model) throw refused(400, "this chat has no model to start a thread on: name one");
    const main = wanted || cardEffort ? null : inherited(model);
    const chosenEffort = wanted ?? cardEffort;
    const lead = chosenEffort
      ? (chosenEffort !== "model" ? deps.chatEffortOf(model, chosenEffort, true) : { name: model, effort: null })
      : main && main.level !== "model"
        ? deps.chatEffortOf(model, main.level, main.asked)
        : { name: model, effort: null };
    const place = placeOf(info, input);
    return { there: null, starter, brief, lead, place, title, stands, metaCard };
  };

  return {
    /**
     * The folder a start would ask the person for (`start`'s `folder`): one no project holds yet, or one not there yet
     * (`fresh`), or a project's that is not its starter's own; null where it asks for none — and where the start is
     * refused for its place, which says why in its own words. Asks nothing, makes nothing: the loop judges the call by
     * it before it runs (agent/loop.js `judgedAs`).
     * @param {string} starterId @param {ThreadStart} input @returns {ThreadFolder | null}
     */
    asks(starterId, input) {
      // A folder on another machine is that machine's to judge (its fence); a copy sent there is asked as it goes.
      if (String(input?.machine ?? "").trim()) return null;
      try {
        return askedFor(placeOf(deps.sessions.launchInfo(String(starterId || "")) || {}, input || {}));
      } catch {
        return null;
      }
    },
    /**
     * Why a start would be refused whatever the person answers — its starter, its limit, its brief, its model, its
     * place —, in the start's own words; null where it would go on to ask or to start. Counts nothing, asks nothing:
     * the loop reads it before it asks the person for a folder (agent/loop.js `admit`).
     * @param {string} starterId @param {ThreadStart} input @returns {Promise<string | null>}
     */
    async refusal(starterId, input) {
      try {
        await checked(starterId, input || {});
        return null;
      } catch (/** @type {any} */ e) {
        if (Number.isInteger(e?.status)) return String(e.message);
        throw e;
      }
    },
    /**
     * A chat's turn let go of it (server.js, as its holder goes): a thread whose first reply is owed sends it now
     * (`sendOwed`); one still at work, or waiting for the person's answer, waits for its next.
     * @param {string} chainId
     */
    released(chainId) {
      sendOwed(String(chainId || ""));
      sendOwedThere(String(chainId || ""));
    },
    /**
     * As Filament starts: the starts a stop left unsettled (`threadStart` on each thread's chat). One whose brief never
     * became a turn is taken back, its worktree and what it made with it, where its call never answered that it
     * started — nobody heard of it —; where it did, its brief is posted now (`briefAgain`). One that owes its first
     * reply owes it again, sent now where its turn has ended; any other is settled.
     * @returns {{ back: number, owes: number }}  how many it took back, and how many still owe a reply
     */
    reconcile() {
      const a = deps.archive();
      let back = 0;
      for (const { id, start } of a.threadStarts()) {
        const theirs = typeof start?.starter === "string" && a.threadsOf(id).from === start.starter;
        if (!(Number(a.newestTurnN(id)) > 0)) {
          const content = Array.isArray(start?.content) && start.content.length ? start.content : null;
          if (start?.answered === true && content && theirs) {
            briefAgain(id, start, content);
            continue;
          }
          back++;
          const tree = keptTree(start?.tree);
          const made = keptMade(start?.made);
          void deps.remove(id).then(
            async () => {
              await takeBackTree(tree);
              await takeBackMade(made);
            },
            (/** @type {any} */ e) => log("warn", `threads: ${id}, a thread that never got its brief, stays (${e?.message || e})`),
          );
        } else if (start?.notify === true && theirs) {
          owed.set(id, { starter: start.starter, title: String(start.title || ""), starting: false, let: false });
          sendOwed(id);
        } else keepStart(id, undefined);
      }
      // A thread of a chat on another machine whose first reply a stop left owed: sent now where its turn has ended.
      const there = (a.leadsOwed?.() || []).filter((id) => sendOwedThere(id)).length;
      return { back, owes: owed.size + there };
    },
    /**
     * A thread started by a chat's agent, or refused in words: what refuses it whatever the person answers first
     * (`checked`), then the person's yes for its folder, then the chat and its brief.
     * @param {string} starterId @param {ThreadStart} input @param {ThreadCtx} [ctx]
     * @returns {Promise<ThreadStarted>}
     */
    async start(starterId, input, ctx = {}) {
      const c = await checked(starterId, input || {});
      const { starter, brief, title, stands } = c;
      if (c.there) {
        // On another machine, in the lead's mode now (its turn's, held to reading where it is), kept to what the lead's
        // settings narrow; its stand-in here is linked as any thread.
        const effective = deps.sessions.settingsOf(starter.id)?.effective || {};
        const remote = /** @type {NonNullable<typeof deps.remote>} */ (deps.remote);
        const t = await remote.start({ ...c.there, starter: { id: starter.id, title: String(starter.title || "") }, brief, title, notify: input?.notify === true, mode: ctx.mode?.() || effective.loop?.permissions || null, effective, ctx });
        deps.started?.(starter.id, t.id);
        return t;
      }
      const { lead, place, metaCard } = c;
      const { folder, there } = place;
      // Its folder: the starter's, unless it names one. One no project holds yet becomes one only on the person's
      // yes, Full access aside; another project's is asked for as a write there would be. One that is not there is
      // made then, where chats may work.
      const at = askedFor(place);
      let asked = false;
      if (at) {
        if (!ctx.folder) throw refused(403, `${at.fresh ? "a new project folder" : "another folder than this chat's own"} needs the person's yes, and no turn of this chat runs now to ask it`);
        try {
          asked = (await ctx.folder(at)).asked === true;
        } catch (/** @type {any} */ e) {
          throw refused(403, `the thread did not start in ${folder}: ${String(e?.message || e)}`);
        }
      }
      let made = false;
      /** What this start makes beside its chat, which goes back with a thread that does not start. @type {ThreadMade} */
      const ours = { dirs: [], project: null };
      if (!there.ok) {
        ours.dirs = makeFolder(folder);
        made = true;
      }
      const asking = askingOf(starter.id, stands.depth + 1 >= THREAD_LIMITS.depth);
      // Its starter's turn held to reading holds the thread so (`ThreadCtx.mode`), over the chat's own mode.
      const loop = ctx.mode?.() === "read-only" ? { ...asking.loop, permissions: "read-only" } : asking.loop;
      // An agent-started orchestrator thread never grants itself parallel writing sub-agents when its starter chat
      // does not have parallelize consent (`parallelFor(starter.id)` false).
      const starterParallel = deps.parallelFor ? deps.parallelFor(starter.id) : (deps.sessions.settingsOf(starter.id)?.effective?.subagents?.parallelize === true);
      const holdParallel = parallelWriters(metaCard) && !starterParallel;
      const modelSettings = { ...(lead.effort ? { effort: lead.effort } : {}), ...(metaCard ? { meta: metaCard.tag } : {}) };
      const settings = { ...asking, loop, ...(holdParallel ? { subagents: { parallelize: false } } : {}), ...(Object.keys(modelSettings).length ? { model: modelSettings } : {}) };
      // Its own branch (the owner's design of 11-30: two threads editing the same files is the real risk): one its
      // starter's folder would hold works in a worktree of its own. One that may only read (including a read-only
      // orchestrator such as Bug Hunter) shares the folder and reads uncommitted edits while preserving `readsAs`; one
      // run as a Custom agent works in the starter's mode, whatever its card's level.
      const reads = loop.permissions === "read-only" || holdsToReading(metaCard);
      const separate = !place.named && there.ok && !reads;
      const own = !place.setId && separate && deps.places ? await ownTree(folder, title) : null;
      /** @type {ThreadTree | null} */
      let tree = own?.tree ?? null;
      const shares = place.named ? (place.own ? "named" : null) : reads ? "reads" : (own?.shares ?? null);
      let cwd = tree ? tree.cwd : folder;
      /** The project made with the chat, for a folder no project held: null where one held it, or none is there now. */
      const projectMade = () => {
        if (place.known) return null;
        try {
          const p = deps.sessions.folderProject(cwd);
          return p.known ? p.projectId : null;
        } catch {
          return null;
        }
      };
      /** @type {{ id: string }} */
      let chat;
      try {
        const args = { model: lead.name, title, settings, thread: starter.id };
        if (place.setId) {
          if (!deps.worktreeSets) throw refused(409, "Worktree sets are unavailable.");
          const sets = deps.worktreeSets();
          if (separate) {
            const child = await sets.derive(place.setId, folder, threadBranch(title, Date.now()), {
              signal: ctx.signal,
              bind: (set) => deps.sessions.create({ ...args, cwd: set.root, worktreeSet: set }).id,
            });
            chat = { id: child.owner };
            cwd = child.root;
            tree = { main: folder, folder: cwd, branch: child.name, cwd, place: folder, setId: child.id };
          } else {
            const set = await sets.ready(place.setId, folder);
            chat = deps.sessions.create({ ...args, cwd: set.root, worktreeSet: set });
          }
        } else chat = deps.sessions.create({ ...args, cwd });
      } catch (e) {
        await takeBackTree(tree);
        await takeBackMade({ ...ours, project: projectMade() });
        throw e;
      }
      ours.project = projectMade();
      const madeKept = ours.dirs.length || ours.project ? ours : null;
      const notify = input.notify === true;
      const content = [briefBlock({ from: starter.id, title: starter.title || "", brief })];
      // Its worktree, kept on its chat for as long as the chat is (`threadTree`), apart from its start's record, which
      // goes once the start is settled: what archiving the thread puts away and bringing it back makes again
      // (app/thread-archive.js). A chat with none shares a folder that is not Filament's to put away.
      if (tree && !tree.setId)
        try {
          deps.archive().mergeMeta(chat.id, { threadTree: { main: tree.main, folder: tree.folder, branch: tree.branch, place: tree.place } });
        } catch (/** @type {any} */ e) {
          log("warn", `threads: ${chat.id}'s worktree could not be kept on its chat, so archiving it leaves its folder (${e?.message || e})`);
        }
      // Pin read-only protection on a shared-folder read-only orchestrator thread so it stays fail-closed even if the
      // custom orchestrator card is later deleted or edited to `may: "edit"`.
      if (holdsToReading(metaCard))
        try {
          deps.archive().mergeMeta(chat.id, { readOnlyMeta: true });
        } catch (/** @type {any} */ e) {
          log("warn", `threads: ${chat.id}'s readOnlyMeta pin could not be kept (${e?.message || e})`);
        }
      // Kept before the brief is posted, the reply owed before its turn can end: a turn that ends within the post's
      // wait, and a restart, find both.
      const treeKept = tree ? { main: tree.main, folder: tree.folder, branch: tree.branch, ...(tree.setId ? { setId: tree.setId } : {}) } : null;
      /** @type {{ starter: string, title: string, notify: boolean, content: unknown[], answered?: boolean, tree?: { main: string, folder: string, branch: string }, made?: ThreadMade }} */
      let kept = { starter: starter.id, title, notify, content, ...(treeKept ? { tree: treeKept } : {}), ...(madeKept ? { made: madeKept } : {}) };
      keepStart(chat.id, kept);
      // Its project's template copied in, as a new chat's worktree has it: its first turn waits for the copy. One that
      // cannot begin leaves the thread on the branch as made.
      if (tree && !tree.setId)
        try {
          deps.places?.template?.(chat.id, tree);
        } catch (/** @type {any} */ e) {
          log("warn", `threads: ${chat.id}'s worktree template was not copied in (${e?.message || e})`);
        }
      const debt = notify ? { starter: starter.id, title, starting: true, let: false } : null;
      if (debt) owed.set(chat.id, debt);
      const posting = deps.postTurn(chat.id, { content, by: "thread" });
      // A brief its thread refuses at once (a model that cannot answer) takes the thread back and says why.
      const early = await Promise.race([posting.catch((/** @type {any} */ e) => ({ status: 502, body: { error: String(e?.message || e) } })), wait(STARTS_MS).then(() => null)]);
      if (early && (early.status < 200 || early.status >= 300)) {
        owed.delete(chat.id);
        // Its template still copying in ends first: the worktree is taken back from under no copy.
        if (tree) await Promise.resolve(deps.places?.untemplate?.(chat.id, "its thread could not start")).catch(() => {});
        const gone = await deps.remove(chat.id).then(
          () => true,
          (/** @type {any} */ e) => (log("warn", `threads: a thread that could not start stays (${e?.message || e})`), false),
        );
        if (gone) {
          await takeBackTree(tree);
          await takeBackMade(madeKept);
        }
        throw refused(early.status >= 400 && early.status < 500 ? early.status : 502, `the thread could not start: ${String(early.body?.error || `HTTP ${early.status}`)}`);
      }
      // Its call answers that it started: from here a restart that finds no turn of it posts its brief again.
      kept = { ...kept, answered: true };
      keepStart(chat.id, kept);
      deps.started?.(starter.id, chat.id);
      // A post refused past its wait takes the thread back and tells its starter (`briefLost`); one refused as
      // Filament stops, or one cut by it, stays kept for the next start.
      const late = (/** @type {{ status: number, body: any }} */ r) => {
        if (restarting(r)) owed.delete(chat.id);
        else void briefLost(chat.id, { starter: starter.id, title }, refusalOf(r), treeKept, madeKept);
      };
      if (debt) {
        // A post cut with no answer — Filament stopping as it went, its socket dropped — may have begun its turn all
        // the same: its reply stays owed, here as its turn lets go and kept for a restart, as one refused as Filament
        // stops is (`restarting`).
        void posting.then(
          (r) => {
            if (r.status >= 300) late(r);
          },
          (e) => log("warn", `threads: ${chat.id}'s brief's post was cut with no answer (${e?.message || e}); its first reply stays owed`),
        );
        debt.starting = false;
        if (debt.let) sendOwed(chat.id);
      } else
        void posting.then(
          (r) => {
            if (r.status < 300) keepStart(chat.id, undefined);
            else late(r);
          },
          () => {},
        );
      log("info", `threads: ${starter.id} started thread ${chat.id}${metaCard ? ` as ${metaCard.tag}` : ""} on ${lead.name} in ${cwd}${made ? " (made)" : ""}${tree ? ` on its branch ${tree.branch}` : ""}`);
      return { id: chat.id, title, model: lead.name, effort: lead.effort, ...(metaCard ? { meta: { tag: metaCard.tag, name: metaCard.name } } : {}), folder: cwd, branch: tree?.branch ?? null, shares, made: made || !place.known, asked, notify };
    },
    /**
     * A thread the person starts of a chat themselves (the owner's of 12-19, the chat's menu › New child thread…): empty,
     * its first message theirs to write, on its lead's model and effort and asking as its lead does (`askingOf`), in its
     * lead's own folder — on its branch or in its worktree, never one of its own (the owner's word). Refused where its
     * lead starts no thread: a team's chat, one Filament keeps but does not run, another machine's agents', one that
     * runs on another machine, an archived one, or one at the deepest level threads go. Its agent is told nothing here:
     * its caller says whose thread it is.
     * @param {string} leadId @param {{ title?: unknown }} [input]
     * @returns {Promise<{ id: string, title: string, model: string, effort: string | null, folder: string }>}
     */
    async child(leadId, input = {}) {
      const a = deps.archive();
      const id = String(leadId || "");
      const lead = a?.chainHead?.(id) ?? a?.getChain?.(id);
      if (!lead) throw refused(404, "no such session");
      if (lead.kind === "team") throw refused(400, "a team's chat starts no thread: its main chat does");
      if (lead.native === false) throw refused(400, "a chat Filament keeps but does not run starts no thread");
      const theirs = a.metaOf?.(lead.id, ["agentDevice", "remoteThread", "archived"]) || {};
      if (typeof theirs.agentDevice === "string") throw refused(403, "a chat of another machine's agents starts no thread on this machine");
      if (theirs.remoteThread && typeof theirs.remoteThread === "object")
        throw refused(403, `this thread runs on ${String(theirs.remoteThread.machine?.name || "another machine")}: start its threads there`);
      if (theirs.archived) throw refused(409, "this chat is archived: bring it back first");
      const stands = standingOf(a, lead.id);
      if (stands.depth >= THREAD_LIMITS.depth) throw refused(403, `threads go ${THREAD_LIMITS.depth} levels deep, and this chat is a thread at the deepest`);
      const title = String(input.title ?? "").replace(/\s+/g, " ").trim().slice(0, THREAD_LIMITS.title);
      const info = deps.sessions.launchInfo(lead.id) || {};
      const folder = String(info.cwd || "");
      if (!folder) throw refused(400, "this chat has no folder for its thread to work in");
      const model = String(info.full || info.model || "");
      if (!model) throw refused(400, "this chat has no model for its thread to start on");
      const main = mainEffortOf(lead.id, model);
      const on = main && main.level !== "model" ? deps.chatEffortOf(model, main.level, main.asked) : { name: model, effort: null };
      const asking = askingOf(lead.id, stands.depth + 1 >= THREAD_LIMITS.depth);
      const settings = { ...asking, ...(on.effort ? { model: { effort: on.effort } } : {}) };
      const args = { model: on.name, ...(title ? { title } : { autoTitle: true }), settings, thread: lead.id };
      /** @type {{ id: string }} */
      let chat;
      let cwd = folder;
      if (info.worktreeSet) {
        if (!deps.worktreeSets) throw refused(409, "The worktree set this chat works in is unavailable.");
        const set = await deps.worktreeSets().ready(info.worktreeSet, folder);
        cwd = set.root;
        chat = deps.sessions.create({ ...args, cwd, worktreeSet: set });
      } else chat = deps.sessions.create({ ...args, cwd });
      deps.started?.(lead.id, chat.id);
      log("info", `threads: the person started thread ${chat.id} of ${lead.id} on ${on.name} in ${cwd}`);
      return { id: chat.id, title, model: on.name, effort: on.effort, folder: cwd };
    },
  };
}

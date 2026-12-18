// @ts-check
// The branch a thread on another machine keeps in its lead's repository (the remote threads plan's rt2d), as a local
// thread's worktree keeps its own: thread/<its title>, made at the commit the lead's folder was on as its copy went,
// with the folder as it went on it where it held changes not committed (`asSentOf`): what the thread worked from. What
// the thread changes in its copy there comes back as captures (remote-agents.js `takeBack`), commits built on the copy
// sent, which carries none of the project's history; so each capture's change is redone on the branch (worktree.js
// `redoOnto`), one commit a bring back. The branch moves only from where it stands as the change is redone, never while
// a worktree has it checked out, and the lead's folder, its index and HEAD are never touched. The copy sent and the
// newest capture are held under the stand-in's refs, so git keeps them for the next bring back.
import { worktreesOf } from "./places.js";
import { firstLine, git, gitWithoutHooks, refNameOf } from "./snapshot.js";
import { changedFiles, redoOnto } from "./worktree.js";

/** Where a thread's commits are held in its lead's repository: `<stand-in>/sent`, the copy sent; `/back`, its newest capture. */
export const THREAD_REF_PREFIX = "refs/filament/threads/";
/** How far a taken name counts up for a free one: `name-2` … */
const FREE_MAX = 99;
/** A commit's id. */
const SHA = /^[0-9a-f]{40,64}$/;

/** @param {{ err?: string, error?: string | null, out?: string, code: number }} r */
const gitSaid = (r) => firstLine(r.err || r.error || r.out || `git exited ${r.code}`);

/**
 * Where a thread's branch stands, or why it may not move: gone (`kind` "gone"), checked out in a worktree, whose files
 * would stand behind it once it moved (`kind` "out"), or git failing to say (`again`).
 * @param {string} repo @param {string} branch
 * @returns {Promise<{ ok: true, tip: string } | { ok: false, error: string, kind?: "gone" | "out", again?: true }>}
 */
export async function threadBranchAt(repo, branch) {
  const r = await git(["rev-parse", "--verify", "-q", `refs/heads/${branch}^{commit}`], { cwd: repo });
  const tip = String(r.out || "");
  if (r.code === 1 && !r.error && !tip) return { ok: false, kind: "gone", error: "it is gone from this repository" };
  if (r.code !== 0 || !SHA.test(tip)) return { ok: false, again: true, error: `git could not read it: ${gitSaid(r)}` };
  const trees = await worktreesOf(repo);
  if (!trees.ok) return { ok: false, again: true, error: `git could not list this repository's worktrees: ${trees.error}` };
  const out = trees.worktrees.find((w) => w.branch === branch);
  if (out) return { ok: false, kind: "out", error: `it is checked out in ${out.path}, whose files would stand behind it once it moved: check another branch out there` };
  return { ok: true, tip };
}

/**
 * The commit a thread's branch is made at: its lead's commit as its copy went (`head`), and on it, where the folder
 * held changes not committed, the folder as it went (`sent`) as one commit — less what stayed here (`left`: a file too
 * large, a junction's files), each as `head` has it, so none reads as deleted on the branch. → the commit, `head`
 * itself for a folder that held none.
 * @param {string} repo @param {{ head: string, sent: string, left: readonly { path: string }[], message: string }} o
 * @returns {Promise<{ ok: true, commit: string } | { ok: false, error: string }>}
 */
export async function asSentOf(repo, { head, sent, left, message }) {
  const stayed = left.map((l) => String(l.path).replace(/\/+$/, "")).filter(Boolean);
  const r = await redoOnto(repo, head, { base: head, head: sent }, { message, skip: (p) => stayed.some((s) => p === s || p.startsWith(`${s}/`)) });
  return r.ok ? { ok: true, commit: r.commit } : r;
}

/**
 * A thread's branch made at `at`: `name`, else the first free name from it (`name-2`, …), each made only where no
 * branch of it is, so two starts never take one. → its name, or why none was made.
 * @param {string} repo @param {string} name @param {string} at
 * @returns {Promise<{ ok: true, branch: string } | { ok: false, error: string }>}
 */
export async function makeThreadBranch(repo, name, at) {
  for (let i = 1; i <= FREE_MAX; i++) {
    const branch = i === 1 ? name : `${name}-${i}`;
    const made = await gitWithoutHooks(["update-ref", `refs/heads/${branch}`, at, ""], { cwd: repo });
    if (made.code === 0) return { ok: true, branch };
    const there = await git(["rev-parse", "--verify", "-q", `refs/heads/${branch}`], { cwd: repo });
    if (there.code !== 0) return { ok: false, error: `git did not make the branch ${branch}: ${gitSaid(made)}` };
  }
  return { ok: false, error: `${name} and the ${FREE_MAX - 1} names after it are branches already` };
}

/**
 * A thread's commit held under its stand-in's refs (`sent`, `back`), so git keeps it. → whether it is.
 * @param {string} repo @param {string} standIn @param {"sent" | "back" | "tip"} name @param {string} commit
 */
export async function holdThreadCommit(repo, standIn, name, commit) {
  return (await gitWithoutHooks(["update-ref", `${THREAD_REF_PREFIX}${refNameOf(standIn)}/${name}`, commit], { cwd: repo })).code === 0;
}

/** The commit a thread's stand-in holds as `name`, or null for an absent ref. @param {string} repo @param {string} standIn @param {"sent" | "back" | "tip"} name */
export async function heldThreadCommit(repo, standIn, name) {
  const r = await git(["rev-parse", "--verify", "-q", `${THREAD_REF_PREFIX}${refNameOf(standIn)}/${name}^{commit}`], { cwd: repo });
  if (r.code === 1 && !r.error && !r.out && !r.err) return null;
  if (r.code !== 0 || !SHA.test(r.out)) throw Object.assign(new Error("Could not read the thread's " + name + " ref. " + gitSaid(r)), { kind: "cut" });
  return r.out;
}

/**
 * A thread's holds let go (`holdThreadCommit`), its stand-in gone: git may prune the copy sent and its captures, and
 * its branch keeps what came onto it. → what stays, in words, or null.
 * @param {string} repo @param {string} standIn
 * @returns {Promise<string | null>}
 */
export async function dropThreadHolds(repo, standIn) {
  const holds = await git(["for-each-ref", "--format=%(refname)", `${THREAD_REF_PREFIX}${refNameOf(standIn)}/`], { cwd: repo });
  const refs = holds.code === 0 ? String(holds.out).split(/\r?\n/).filter(Boolean) : [];
  const gone = holds.code === 0 && refs.length ? await gitWithoutHooks(["update-ref", "--stdin"], { cwd: repo, input: refs.map((r) => `delete ${r}\n`).join("") }) : null;
  return holds.code !== 0 || (gone && gone.code !== 0) ? `its holds on the copy sent stay: ${gitSaid(gone && gone.code !== 0 ? gone : holds)}` : null;
}

/**
 * A thread's branch and holds let go, its start taken back: the branch only where it still stands at `at`, where it
 * was made, and no worktree has it checked out, so nothing the person or the thread put on it goes. → what stays, in
 * words, or null.
 * @param {string} repo @param {string} standIn @param {{ branch: string, at: string }} o
 * @returns {Promise<string | null>}
 */
export async function dropThreadBranch(repo, standIn, { branch, at }) {
  /** @type {string[]} */
  const stays = [];
  const holds = await dropThreadHolds(repo, standIn);
  if (holds) stays.push(holds);
  const stands = await threadBranchAt(repo, branch);
  if (!stands.ok) {
    if (stands.kind !== "gone") stays.push(`the branch ${branch} stays: ${stands.error}`);
  } else if (stands.tip !== at) stays.push(`the branch ${branch} stays: it holds commits made on it since`);
  else {
    const dropped = await gitWithoutHooks(["update-ref", "-d", `refs/heads/${branch}`, at], { cwd: repo });
    if (dropped.code !== 0) stays.push(`the branch ${branch} stays: ${gitSaid(dropped)}`);
  }
  return stays.length ? stays.join("; ") : null;
}

/**
 * A thread's change (`from`→`to`: the copy sent and its first capture, or one capture and the next) redone on its
 * branch's tip as one commit (`redoOnto`), and the branch moved to it from that tip alone. Refused where the branch may
 * not move (`threadBranchAt`), read again just before it moves; `again` where it moved meanwhile, or git failed to
 * redo it. → its tip now (`moved` false where nothing came onto it), the files left with git's conflict markers, and
 * what came back but stays off it (`left`).
 * @param {string} repo @param {{ branch: string, from: string, to: string, message: string }} o
 * @returns {Promise<{ ok: true, tip: string, moved: boolean, marked: string[], left: { path: string, why: string }[] } | { ok: false, error: string, kind?: "gone" | "out", again?: true }>}
 */
export async function carryOntoBranch(repo, { branch, from, to, message }) {
  const at = await threadBranchAt(repo, branch);
  if (!at.ok) return at;
  const redone = await redoOnto(repo, at.tip, { base: from, head: to }, { message, words: { place: `the branch ${branch}`, them: "the branch" } });
  if (!redone.ok) return { ok: false, again: true, error: redone.error };
  const left = redone.left.map((l) => ({ path: l.path, why: l.why }));
  if (redone.commit === at.tip) return { ok: true, tip: at.tip, moved: false, marked: [], left };
  // Checked out while its change was redone: its folder would stand behind it.
  const still = await threadBranchAt(repo, branch);
  if (!still.ok) return still;
  const moved = await gitWithoutHooks(["update-ref", `refs/heads/${branch}`, redone.commit, at.tip], { cwd: repo });
  if (moved.code !== 0) return { ok: false, again: true, error: `it moved while the thread's work was redone on it (${gitSaid(moved)})` };
  return { ok: true, tip: redone.commit, moved: true, marked: redone.marked, left };
}

/** @typedef {{id: string, prefix: string, repo: string, base: string, head: string}} ThreadMember */
/** Reserve a common name and record each starting point alongside its branch. A collision releases
 * only the reservations from this attempt, with their original tips as the condition.
 * @param {string} id @param {string} name @param {ThreadMember[]} members
 * @param {{path: string}[]} left @param {string} message */
export async function makeThreadGroup(id, name, members, left, message) {
  const refs = THREAD_REF_PREFIX + refNameOf(id);
  const starts = [];
  for (const m of members) {
    const prefix = m.prefix + "/";
    const stays = left.filter((f) => f.path.startsWith(prefix)).map((f) => ({ path: f.path.slice(prefix.length) }));
    const at = await asSentOf(m.repo, { head: m.head, sent: m.base, left: stays, message });
    if (!at.ok) throw new Error(prefix + " " + at.error);
    starts.push({ ...m, tip: at.commit });
  }
  for (let n = 1; n <= FREE_MAX; n++) {
    const branch = n === 1 ? name : name + "-" + n;
    const made = [];
    let done = false;
    try {
      for (const m of starts) {
        const input = [`create refs/heads/${branch} ${m.tip}`, `create ${refs}/sent ${m.base}`, `create ${refs}/tip ${m.tip}`, ""].join("\n");
        const r = await gitWithoutHooks(["update-ref", "--stdin"], { cwd: m.repo, input });
        if (r.code !== 0) {
          const taken = await git(["show-ref", "--verify", "--quiet", "refs/heads/" + branch], { cwd: m.repo });
          if (taken.code !== 0) throw new Error(m.prefix + " " + gitSaid(r));
          break;
        }
        made.push(m);
      }
      if (made.length === starts.length) {
        done = true;
        return { branch, starts };
      }
    } finally {
      if (!done) {
        const stayed = await Promise.all(made.map((m) => dropThreadBranch(m.repo, id, { branch, at: m.tip })));
        if (stayed.some(Boolean)) throw new Error(stayed.filter(Boolean).join(" "));
      }
    }
  }
  throw new Error("No common branch name is free for this thread.");
}

/** @typedef {{ prefix: string, head: string, marked: string[], left: {path: string, why: string}[] }} ThreadReview */

/** Prepare every change first, each redone on its branch's tip as it stands, the person's commits on it kept, as one
 * repository's is (`carryOntoBranch`). A per-repository ref transaction moves the branch and its checkpoint
 * together, so a retry after interruption continues from the last capture actually carried there.
 * Keep the warnings with the capture they describe before moving any branch.
 * @param {string} id @param {string} branch @param {ThreadMember[]} members @param {string} message
 * @param {{ previous?: ThreadReview[], stage?: (review: ThreadReview[]) => void }} [o] */
export async function carryThreadGroup(id, branch, members, message, { previous = [], stage } = {}) {
  const refs = THREAD_REF_PREFIX + refNameOf(id);
  const plans = [];
  /** @type {ThreadReview[]} */
  const review = [];
  const prior = [];
  const tips = [];
  /** @param {ThreadMember} m */
  const branchTip = async (m) => {
    const at = await threadBranchAt(m.repo, branch);
    if (!at.ok) throw Object.assign(new Error(m.prefix + " " + at.error), { kind: at.again ? "cut" : "refused" });
    return at.tip;
  };
  for (const m of members) {
    const current = await branchTip(m);
    const tip = await heldThreadCommit(m.repo, id, "tip");
    if (!tip || m.base !== await heldThreadCommit(m.repo, id, "sent")) throw new Error("The thread branch changed in " + m.prefix);
    const last = await heldThreadCommit(m.repo, id, "back");
    const from = last ?? m.base;
    const kept = previous.find((r) => r.prefix === m.prefix && r.head === from);
    if (from === m.head) {
      if (kept) review.push(kept);
      tips.push({ prefix: m.prefix, tip: current });
      continue;
    }
    const next = await redoOnto(m.repo, current, { base: from, head: m.head }, { message, words: { place: "the branch " + branch, them: "the branch" } });
    if (!next.ok) throw Object.assign(new Error(m.prefix + " " + next.error), { kind: "cut" });
    const marked = next.marked.map((path) => m.prefix + "/" + path);
    const left = next.left.map((l) => ({ path: m.prefix + "/" + l.path, why: l.why }));
    if (kept) {
      // A newer capture only supersedes the review for paths it changed. Either checkpoint
      // may be the one Git kept if we stop between the following ref transactions.
      prior.push(kept);
      const files = await changedFiles(m.repo, from, m.head).catch((e) => { throw Object.assign(e, { kind: "cut" }); });
      const touched = new Set(files.map((f) => m.prefix + "/" + f.path));
      marked.push(...kept.marked.filter((path) => !touched.has(path)));
      left.push(...kept.left.filter((l) => !touched.has(l.path)));
    }
    if (marked.length || left.length) review.push({ prefix: m.prefix, head: m.head, marked, left });
    plans.push({ m, last, tip, current, commit: next.commit });
    tips.push({ prefix: m.prefix, tip: next.commit });
  }
  if (plans.length) stage?.([...review, ...prior]);
  for (const { m, last, tip, current, commit } of plans) {
    if (await branchTip(m) !== current) throw new Error("Review " + m.prefix + " before bringing this thread back. Its branch changed.");
    const input = [
      `update refs/heads/${branch} ${commit} ${current}`,
      `update ${refs}/tip ${commit} ${tip}`,
      last ? `update ${refs}/back ${m.head} ${last}` : `create ${refs}/back ${m.head}`,
      "",
    ].join("\n");
    const wrote = await gitWithoutHooks(["update-ref", "--stdin"], { cwd: m.repo, input });
    if (wrote.code !== 0) throw Object.assign(new Error("Bring back stopped at " + m.prefix + ". Retry to finish. " + gitSaid(wrote)), { kind: "cut" });
  }
  return { tips, review, moved: plans.some((p) => p.current !== p.commit), marked: review.flatMap((r) => r.marked), left: review.flatMap((r) => r.left) };
}

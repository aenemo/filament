// @ts-check
// A thread on another machine's branch here (the remote threads plan's rt2d, adapters/git/thread-branch.js): made at
// its lead's folder as its copy went (its commit, with what it held not committed on it) under the first free name;
// what the thread changed in its copy there (the copy sent, then each capture: commits with none of the project's
// history) redone on it, one commit a bring back, from its tip alone, never while a worktree has it checked out, and
// never in the lead's folder; taken back only where nothing came onto it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { THREAD_REF_PREFIX, asSentOf, carryThreadGroup, makeThreadGroup, carryOntoBranch, dropThreadBranch, heldThreadCommit, holdThreadCommit, makeThreadBranch, threadBranchAt } from "../src/adapters/git/thread-branch.js";
import { redoOnto } from "../src/adapters/git/worktree.js";
import { removeDirs } from "./helpers/wait.js";

const base = mkdtempSync(join(tmpdir(), "filament-thread-branch-"));
after(() => removeDirs(base));

/** @param {string} cwd @param {...string} args */
const gitIn = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
let n = 0;
/** A lead's repository: readme.md, committed once. */
const repoOf = () => {
  const d = join(base, `r${++n}`);
  mkdirSync(d);
  gitIn(d, "init", "-q", "-b", "main");
  writeFileSync(join(d, "readme.md"), "one\n");
  gitIn(d, "add", ".");
  gitIn(d, "commit", "-q", "-m", "first");
  return d;
};
/**
 * A commit whose tree is `files` alone (those `exec` names executable), on `parents`, as a copy sent or a capture there
 * is made: no branch, index or folder of the repository's touched.
 * @param {string} repo @param {Record<string, string>} files @param {string[]} [parents] @param {string[]} [exec]
 */
const commitOf = (repo, files, parents = [], exec = []) => {
  const env = { ...process.env, GIT_INDEX_FILE: join(base, `index-${++n}`) };
  const run = (/** @type {string[]} */ args, input = "") => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repo, env, input, encoding: "utf8" }).trim();
  for (const [path, text] of Object.entries(files)) run(["update-index", "--add", "--cacheinfo", `${exec.includes(path) ? "100755" : "100644"},${run(["hash-object", "-w", "--stdin"], text)},${path}`]);
  return run(["commit-tree", run(["write-tree"]), ...parents.flatMap((p) => ["-p", p]), "-m", "snapshot"]);
};
/** @param {string} repo @param {string} rev @param {string} path */
const show = (repo, rev, path) => gitIn(repo, "show", `${rev}:${path}`);

test("a thread retries an unreadable workspace but respects a branch checked out by the person", async () => {
  const repo = repoOf();
  const head = gitIn(repo, "rev-parse", "HEAD");
  const member = { id: "game", prefix: "game", repo, head, base: head };
  const { branch } = await makeThreadGroup("read", "thread/read", [member], [], "start");
  // Only a missing ref means there is no earlier capture. A failed Git read must stop a replay.
  assert.equal(await heldThreadCommit(repo, "read", "back"), null);
  await assert.rejects(heldThreadCommit(join(repo, "missing"), "read", "tip"), { kind: "cut" });
  await assert.rejects(carryThreadGroup("read", branch, [{ ...member, repo: join(repo, "missing") }], "return"), { kind: "cut" });
  gitIn(repo, "switch", branch);
  await assert.rejects(carryThreadGroup("read", branch, [member], "return"),
    (/** @type {any} */ e) => e.kind !== "cut" && /checked out/.test(e.message));
});

test("a thread return interrupted in the second repository resumes without repeating the first commit", async () => {
  const members = ["client", "server"].map((prefix) => {
    const repo = repoOf();
    const head = gitIn(repo, "rev-parse", "HEAD");
    const base = commitOf(repo, { "readme.md": "one\n" });
    return { id: prefix, prefix, repo, head, base };
  });
  const id = "interrupted";
  const { branch } = await makeThreadGroup(id, "thread/two", members, [], "start");
  const changed = members.map((m) => ({ ...m, head: commitOf(m.repo, { "readme.md": m.prefix + "\n" }, [m.base]) }));
  const tip = (/** @type {number} */ i) => gitIn(members[i].repo, "rev-parse", branch);
  const before = tip(1);
  const lock = join(members[1].repo, ".git", "refs", "heads", branch + ".lock");
  writeFileSync(lock, "", { flag: "wx" });
  try {
    await assert.rejects(carryThreadGroup(id, branch, changed, "bring"), { message: /stopped at server/, kind: "cut" });
  } finally {
    unlinkSync(lock);
  }
  assert.equal(tip(1), before);
  const done = tip(0);
  assert.equal(show(members[0].repo, done, "readme.md"), "client");
  const result = await carryThreadGroup(id, branch, changed, "retry");
  assert.equal(result.moved, true);
  assert.equal(tip(0), done);
  assert.equal(show(members[1].repo, branch, "readme.md"), "server");
  assert.deepEqual(result.tips, members.map((m, i) => ({ prefix: m.prefix, tip: tip(i) })));
  assert.equal((await carryThreadGroup(id, branch, changed, "again")).moved, false);
});

// (fails before: yes — the range read for 0.9.94: a commit of the person's on one member's thread branch stopped every
// bring back after it, in each repository, for good)
test("a group thread's work comes onto its branches after the person committed on one of them, theirs kept", async () => {
  const members = ["client", "server"].map((prefix) => {
    const repo = repoOf();
    const head = gitIn(repo, "rev-parse", "HEAD");
    return { id: prefix, prefix, repo, head, base: commitOf(repo, { "readme.md": "one\n" }) };
  });
  const id = "theirs";
  const { branch } = await makeThreadGroup(id, "thread/theirs", members, [], "start");
  const [client] = members;
  gitIn(client.repo, "switch", "-q", branch);
  writeFileSync(join(client.repo, "notes.md"), "mine\n");
  gitIn(client.repo, "add", "notes.md");
  gitIn(client.repo, "commit", "-q", "-m", "the person's");
  const mine = gitIn(client.repo, "rev-parse", "HEAD");
  gitIn(client.repo, "switch", "-q", "main");
  const changed = members.map((m) => ({ ...m, head: commitOf(m.repo, { "readme.md": m.prefix + "\n" }, [m.base]) }));
  const result = await carryThreadGroup(id, branch, changed, "bring");
  assert.equal(result.moved, true);
  assert.equal(show(client.repo, branch, "readme.md"), "client");
  assert.equal(show(client.repo, branch, "notes.md"), "mine");
  assert.equal(gitIn(client.repo, "rev-parse", `${branch}~1`), mine);
  assert.equal(show(members[1].repo, branch, "readme.md"), "server");
  // The next capture goes on from there; one with nothing new moves nothing.
  const again = changed.map((m) => ({ ...m, head: commitOf(m.repo, { "readme.md": m.prefix + " two\n" }, [m.head]) }));
  assert.equal((await carryThreadGroup(id, branch, again, "more")).moved, true);
  assert.equal(show(client.repo, branch, "readme.md"), "client two");
  assert.equal((await carryThreadGroup(id, branch, again, "same")).moved, false);
});

// (fails before: yes — rt2d: a thread on another machine had no branch here)
test("a thread's branch is made under the first free name, each start its own; one git refuses is said", async () => {
  const r = repoOf();
  const head = gitIn(r, "rev-parse", "HEAD");
  assert.deepEqual(await makeThreadBranch(r, "thread/hello", head), { ok: true, branch: "thread/hello" });
  assert.deepEqual(await makeThreadBranch(r, "thread/hello", head), { ok: true, branch: "thread/hello-2" });
  assert.equal(gitIn(r, "rev-parse", "refs/heads/thread/hello-2"), head);
  const r2 = repoOf();
  gitIn(r2, "branch", "thread");
  const refused = await makeThreadBranch(r2, "thread/hello", gitIn(r2, "rev-parse", "HEAD"));
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? "" : refused.error, /^git did not make the branch thread\/hello: /);
});

// (fails before: yes — rt2d; its first commit was the lead's HEAD alone, so the lead's uncommitted edits read on it as the thread's)
test("its branch starts at the lead's folder as the copy went, what stayed here as HEAD has it; what the thread changed comes on top, one commit a bring back; the lead's folder, index and HEAD untouched", async () => {
  const r = repoOf();
  writeFileSync(join(r, "big.bin"), "big\n");
  gitIn(r, "add", "big.bin");
  gitIn(r, "commit", "-q", "-m", "big");
  const head = gitIn(r, "rev-parse", "HEAD");
  // The lead's folder as its copy went: readme.md changed and notes.md new, neither committed; big.bin stayed here.
  writeFileSync(join(r, "readme.md"), "one\nlead\n");
  writeFileSync(join(r, "notes.md"), "lead's\n");
  const sent = commitOf(r, { "readme.md": "one\nlead\n", "notes.md": "lead's\n" });
  const asSent = await asSentOf(r, { head, sent, left: [{ path: "big.bin" }], message: "Filament: your folder as it went" });
  assert.ok(asSent.ok, JSON.stringify(asSent));
  assert.equal(gitIn(r, "rev-parse", `${asSent.commit}^`), head, "a branch of the project's own history");
  assert.deepEqual([show(r, asSent.commit, "readme.md"), show(r, asSent.commit, "notes.md"), show(r, asSent.commit, "big.bin")], ["one\nlead", "lead's", "big"]);
  const made = await makeThreadBranch(r, "thread/work", asSent.commit);
  assert.ok(made.ok);
  const first = commitOf(r, { "readme.md": "one\nlead\ntwo\n", "notes.md": "lead's\nthread's\n", "made.txt": "made\n" }, [sent]);
  const one = await carryOntoBranch(r, { branch: "thread/work", from: sent, to: first, message: "Filament: the thread's first" });
  assert.ok(one.ok && one.moved, JSON.stringify(one));
  assert.equal(gitIn(r, "rev-parse", "refs/heads/thread/work"), one.tip);
  assert.equal(gitIn(r, "rev-parse", `${one.tip}^`), asSent.commit);
  assert.equal(gitIn(r, "log", "-1", "--format=%s", one.tip), "Filament: the thread's first");
  // Its own commit holds the thread's change alone: the lead's edits are the commit before.
  assert.equal(gitIn(r, "diff", "--name-only", asSent.commit, one.tip), "made.txt\nnotes.md\nreadme.md");
  assert.deepEqual([show(r, one.tip, "readme.md"), show(r, one.tip, "notes.md"), show(r, one.tip, "made.txt"), show(r, one.tip, "big.bin")], ["one\nlead\ntwo", "lead's\nthread's", "made", "big"]);
  assert.deepEqual([one.left, one.marked], [[], []]);
  // The lead's folder as it was: its HEAD, its index, its files.
  assert.equal(gitIn(r, "rev-parse", "HEAD"), head);
  assert.equal(gitIn(r, "diff", "--cached", "--name-only"), "");
  assert.deepEqual([readFileSync(join(r, "readme.md"), "utf8"), readFileSync(join(r, "notes.md"), "utf8")], ["one\nlead\n", "lead's\n"]);
  // Its next turn's: on the tip it left; a file's mode changed alone comes too.
  const second = commitOf(r, { "readme.md": "one\nlead\ntwo\n", "notes.md": "lead's\nthread's\n", "made.txt": "made\n", "second.txt": "2\n" }, [sent, first], ["made.txt"]);
  const two = await carryOntoBranch(r, { branch: "thread/work", from: first, to: second, message: "Filament: the thread's second" });
  assert.ok(two.ok && two.moved);
  assert.equal(gitIn(r, "rev-parse", `${two.tip}^`), one.tip);
  assert.deepEqual([show(r, two.tip, "second.txt"), show(r, two.tip, "made.txt")], ["2", "made"]);
  assert.match(gitIn(r, "ls-tree", two.tip, "made.txt"), /^100755 /);
  const same = await carryOntoBranch(r, { branch: "thread/work", from: second, to: second, message: "nothing" });
  assert.deepEqual(same, { ok: true, tip: two.tip, moved: false, marked: [], left: [] });
  // A folder that held nothing uncommitted: the branch starts at its commit itself.
  const clean = await asSentOf(r, { head, sent: commitOf(r, { "readme.md": "one\n", "big.bin": "big\n" }), left: [], message: "m" });
  assert.deepEqual(clean, { ok: true, commit: head });
  // A sub-agent's rebase leaves out a file its folder lacks: it was deleted there since.
  const left = await redoOnto(r, head, { base: sent, head: first }, { message: "a rebase" });
  assert.ok(left.ok);
  assert.deepEqual(left.left, [{ path: "notes.md", why: "it changed it; it is gone from your folder", kind: "gone" }]);
});

// (fails before: yes — rt2d)
test("its branch moves from its tip alone: one the person changed on it is redone on, one checked out in a worktree or gone is refused in words", async () => {
  const r = repoOf();
  const head = gitIn(r, "rev-parse", "HEAD");
  const sent = commitOf(r, { "readme.md": "one\n" });
  const first = commitOf(r, { "readme.md": "one\n", "a.txt": "a\n" }, [sent]);
  await makeThreadBranch(r, "thread/x", head);
  assert.deepEqual(await threadBranchAt(r, "thread/x"), { ok: true, tip: head });
  // The person put a commit of their own on it: the thread's work comes on top, theirs kept.
  const wt = join(base, `wt${++n}`);
  gitIn(r, "worktree", "add", "-q", wt, "thread/x");
  writeFileSync(join(wt, "theirs.txt"), "theirs\n");
  gitIn(wt, "add", ".");
  gitIn(wt, "commit", "-q", "-m", "theirs");
  const theirs = gitIn(wt, "rev-parse", "HEAD");
  const out = await carryOntoBranch(r, { branch: "thread/x", from: sent, to: first, message: "m" });
  assert.equal(out.ok, false);
  assert.equal(out.ok ? "" : out.kind, "out");
  assert.match(out.ok ? "" : out.error, /^it is checked out in .+, whose files would stand behind it once it moved: check another branch out there$/);
  assert.equal(gitIn(r, "rev-parse", "refs/heads/thread/x"), theirs, "not moved");
  gitIn(r, "worktree", "remove", "--force", wt);
  const on = await carryOntoBranch(r, { branch: "thread/x", from: sent, to: first, message: "m" });
  assert.ok(on.ok && on.moved);
  assert.equal(gitIn(r, "rev-parse", `${on.tip}^`), theirs);
  assert.deepEqual([show(r, on.tip, "theirs.txt"), show(r, on.tip, "a.txt")], ["theirs", "a"]);
  gitIn(r, "branch", "-D", "thread/x");
  const gone = await carryOntoBranch(r, { branch: "thread/x", from: sent, to: first, message: "m" });
  assert.deepEqual(gone, { ok: false, kind: "gone", error: "it is gone from this repository" });
});

// (fails before: yes — rt2d)
test("a start taken back takes its branch where nothing came onto it, and its holds always", async () => {
  const r = repoOf();
  const head = gitIn(r, "rev-parse", "HEAD");
  const sent = commitOf(r, { "readme.md": "one\n" });
  await makeThreadBranch(r, "thread/back", head);
  assert.equal(await holdThreadCommit(r, "st1", "sent", sent), true);
  assert.equal(gitIn(r, "for-each-ref", "--format=%(objectname)", `${THREAD_REF_PREFIX}st1/`), sent, "git keeps the copy sent");
  assert.equal(await heldThreadCommit(r, "st1", "sent"), sent);
  assert.equal(await heldThreadCommit(r, "st1", "back"), null);
  assert.equal(await dropThreadBranch(r, "st1", { branch: "thread/back", at: head }), null);
  assert.equal(gitIn(r, "branch", "--list", "thread/back"), "");
  assert.equal(gitIn(r, "for-each-ref", `${THREAD_REF_PREFIX}st1/`), "");
  // Work on it: it stays.
  await makeThreadBranch(r, "thread/kept", head);
  await holdThreadCommit(r, "st2", "sent", sent);
  const on = await carryOntoBranch(r, { branch: "thread/kept", from: sent, to: commitOf(r, { "readme.md": "two\n" }, [sent]), message: "m" });
  assert.ok(on.ok && on.moved);
  assert.equal(await dropThreadBranch(r, "st2", { branch: "thread/kept", at: head }), "the branch thread/kept stays: it holds commits made on it since");
  assert.equal(gitIn(r, "rev-parse", "refs/heads/thread/kept"), on.tip);
  assert.equal(gitIn(r, "for-each-ref", `${THREAD_REF_PREFIX}st2/`), "");
  // Gone already: nothing to say.
  gitIn(r, "branch", "-D", "thread/kept");
  assert.equal(await dropThreadBranch(r, "st2", { branch: "thread/kept", at: head }), null);
});

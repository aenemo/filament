// @ts-check
// A repository's worktree records in one line (adapters/git/worktree-records.js, x94): a call that writes or deletes a
// record (an add, a remove, a move, a drop) runs alone, the calls that only read the records beside one another, each
// repository's line found from any of its folders, a junction's name among them, and a stop leaves its wait; a
// worktree is added in two steps, its checkout outside the line, and a checkout that fails takes back what the add made.
// Over real repositories: worktrees removed at once while their list is read all go, where git on Windows gave up
// reading a record another remove was deleting and a thread's folder stayed; a helper's copy waits for a thread's
// worktree made meanwhile, and a thread's worktree for no copy's files. Git calls are held where they end
// (helpers/git-fault.js), on the spawn pool's threads and this one, armed before any starts.
import { describe, test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { getEventListeners } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHECKOUT_RESET, addThenCheckout, callsIn, commonOf, linesHeld, worktreeRecords, worktreeRecordsUnless } from "../src/adapters/git/worktree-records.js";
import { ownWorktree, removeWorktree, worktreesOf } from "../src/adapters/git/places.js";
import { git } from "../src/adapters/git/snapshot.js";
import { lastCheckout, takeTaskWorktree } from "../src/adapters/git/worktree.js";
import { gitFaultsHere } from "./helpers/git-fault.js";
import { gate, scaledMs, until } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** Git calls held in this process, armed before the pool starts its first thread. */
const faults = gitFaultsHere();
/** A promise's answer, or "late" past `ms`. @template T @param {Promise<T>} p @param {number} ms @returns {Promise<T | "late">} */
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms, "late").unref())]);

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
/** @param {string} cwd @param {string[]} args */
const run = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV, windowsHide: true }).trim();
/** @type {string[]} */
const made = [];
const fresh = (/** @type {string} */ prefix) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  made.push(d);
  return d;
};
after(() => {
  for (const d of made) removeTreeSync(d);
});
/** A repository with one commit, in its own folder. */
const repoIn = () => {
  const root = fresh("filament-records-");
  const repo = join(root, "repo");
  mkdirSync(repo);
  run(repo, ["init", "-q", "-b", "main"]);
  run(repo, ["config", "core.autocrlf", "false"]);
  writeFileSync(join(repo, "a.txt"), "a\n");
  run(repo, ["add", "-A"]);
  run(repo, ["commit", "-q", "-m", "one"]);
  return { root, repo };
};
/** A stretch in which nothing should start. */
const none = () => new Promise((r) => setTimeout(r, scaledMs(100)));
/** A repository on `main` with a few files committed, in a folder as the filesystem spells it, beside its worktrees. */
const filesRepo = () => {
  const dir = join(realpathSync.native(fresh("filament-records-files-")), "proj");
  mkdirSync(join(dir, "src"), { recursive: true });
  run(dir, ["init", "-q", "-b", "main"]);
  run(dir, ["config", "core.autocrlf", "false"]);
  for (let i = 0; i < 20; i++) writeFileSync(join(dir, "src", `f${i}.txt`), `file ${i}\n`);
  run(dir, ["add", "-A"]);
  run(dir, ["commit", "-qm", "init"]);
  return { dir, head: run(dir, ["rev-parse", "HEAD"]), records: join(dir, ".git", "worktrees") };
};

describe("the line of a repository's worktree records", () => {
  test("one repository's line, found from its main folder, a worktree, its git folder or a worktree's record", async () => {
    const { root, repo } = repoIn();
    const wt = join(root, "wt");
    run(repo, ["worktree", "add", "-q", "--detach", wt, "HEAD"]);
    const record = run(wt, ["rev-parse", "--absolute-git-dir"]);
    const key = await commonOf(repo);
    assert.equal(await commonOf(wt), key);
    assert.equal(await commonOf(join(repo, ".git")), key);
    assert.equal(await commonOf(record), key);
    const other = repoIn();
    assert.notEqual(await commonOf(other.repo), key, "another repository has a line of its own");
    const plain = fresh("filament-records-plain-");
    assert.equal(await commonOf(plain), await commonOf(plain), "a folder in no repository is its own key");
    assert.notEqual(await commonOf(plain), key);
  });

  // (fails before: yes — a folder inside a repository's was keyed as itself, so a chat working in a subfolder read the
  // records in a line apart from the remove and the drop its repository's folder ran)
  test("a subfolder of the main folder or of a worktree is in its repository's line, as git finds the repository from it", async () => {
    const { root, repo } = repoIn();
    const wt = join(root, "wt");
    run(repo, ["worktree", "add", "-q", "--detach", wt, "HEAD"]);
    for (const sub of [join(repo, "src", "deep"), join(wt, "src")]) mkdirSync(sub, { recursive: true });
    const key = await commonOf(repo);
    assert.equal(await commonOf(join(repo, "src", "deep")), key);
    assert.equal(await commonOf(join(wt, "src")), key);
    assert.equal(await commonOf(join(repo, ".git", "refs")), key, "a folder inside the git folder too");
    /** @type {string[]} */
    const seen = [];
    const d = gate();
    const del = worktreeRecords(repo, { alone: true }, async () => (seen.push("delete"), await d.promise));
    await until(() => seen.length === 1, "the deletion to run");
    const read = worktreeRecords(join(wt, "src"), { alone: false }, async () => void seen.push("read"));
    await none();
    assert.deepEqual(seen, ["delete"], "a read from a worktree's subfolder waits for its repository's deletion");
    d.open();
    await Promise.all([del, read]);
    assert.deepEqual(seen, ["delete", "read"]);
  });

  test("a deletion runs alone: after the reads that joined before it, before those that joined after it; reads run together", async () => {
    const { root, repo } = repoIn();
    const wt = join(root, "wt");
    run(repo, ["worktree", "add", "-q", "--detach", wt, "HEAD"]);
    /** @type {string[]} */
    const seen = [];
    const r1 = gate();
    const r2 = gate();
    const d = gate();
    const read1 = worktreeRecords(repo, { alone: false }, async () => (seen.push("read1"), await r1.promise, "r1"));
    const read2 = worktreeRecords(wt, { alone: false }, async () => (seen.push("read2"), await r2.promise, "r2"));
    await until(() => seen.length === 2, "two reads, from two of its folders, to run at once");
    const del = worktreeRecords(join(repo, ".git"), { alone: true }, async () => (seen.push("delete"), await d.promise, "d"));
    await until(async () => (await callsIn(repo)) === 3, "the deletion to join the line");
    const read3 = worktreeRecords(repo, { alone: false }, async () => (seen.push("read3"), "r3"));
    await until(async () => (await callsIn(repo)) === 4, "the third read to join the line");
    r1.open();
    await none();
    assert.deepEqual(seen, ["read1", "read2"], "the deletion waits for every read before it");
    r2.open();
    await until(() => seen.includes("delete"), "the deletion to run once the reads before it ended");
    await none();
    assert.deepEqual(seen, ["read1", "read2", "delete"], "a read that joined after the deletion waits for it");
    d.open();
    assert.deepEqual(await Promise.all([read1, read2, del, read3]), ["r1", "r2", "d", "r3"]);
    assert.deepEqual(seen, ["read1", "read2", "delete", "read3"]);
    assert.equal(linesHeld(), 0, "the line goes once its calls have ended");
  });

  test("another repository's calls wait for none of this one's", async () => {
    const a = repoIn();
    const b = repoIn();
    const held = gate();
    const del = worktreeRecords(a.repo, { alone: true }, () => held.promise);
    let ran = false;
    await worktreeRecords(b.repo, { alone: false }, async () => (ran = true));
    assert.equal(ran, true);
    held.open();
    await del;
  });

  test("a call's throw is its own: the line goes on after it", async () => {
    const { repo } = repoIn();
    await assert.rejects(
      worktreeRecords(repo, { alone: true }, async () => {
        throw new Error("no");
      }),
      /no/,
    );
    assert.equal(await worktreeRecords(repo, { alone: false }, async () => "next"), "next");
    assert.equal(linesHeld(), 0);
  });

  test("a worktree added in two steps holds its files; a checkout that fails takes back the folder and git's record", async () => {
    const { root, repo } = repoIn();
    const good = join(root, "good");
    const ok = await addThenCheckout(
      repo,
      good,
      () => git(["worktree", "add", "--no-checkout", "--detach", good, "HEAD"], { cwd: repo }),
      () => git([...CHECKOUT_RESET], { cwd: good }),
    );
    assert.equal(ok.r.code, 0);
    assert.equal(ok.step, "checkout");
    assert.equal(existsSync(join(good, "a.txt")), true, "its files are checked out");
    assert.equal(run(good, ["status", "--porcelain"]), "", "and its index is the commit's");

    const bad = join(root, "bad");
    const failed = await addThenCheckout(
      repo,
      bad,
      () => git(["worktree", "add", "--no-checkout", "--detach", bad, "HEAD"], { cwd: repo }),
      async () => ({ code: 1, out: "", err: "no room", error: "" }),
    );
    assert.equal(failed.step, "checkout");
    assert.equal(failed.r.err, "no room");
    assert.equal(existsSync(bad), false, "its folder went");
    const listed = run(repo, ["worktree", "list", "--porcelain"]);
    assert.doesNotMatch(listed, /^worktree .*\/bad$/m, "git lists it no more");
    assert.match(listed, /^worktree .*\/good$/m);

    const refused = await addThenCheckout(
      repo,
      good,
      () => git(["worktree", "add", "--no-checkout", "--detach", good, "HEAD"], { cwd: repo }),
      async () => ({ code: 0, out: "", err: "", error: "" }),
    );
    assert.equal(refused.step, "add", "an add git refuses is said as the add's");
    assert.notEqual(refused.r.code, 0);
    assert.equal(existsSync(join(good, "a.txt")), true, "and takes nothing back");
  });

  // Sixteen at once: with no line, git on Windows gave up on a record another remove was deleting in about half the runs.
  test("worktrees removed at once while their list is read all go", async () => {
    const { root, repo } = repoIn();
    const paths = Array.from({ length: 16 }, (_, i) => join(root, `wt${i}`));
    for (const p of paths) run(repo, ["worktree", "add", "-q", "--detach", p, "HEAD"]);
    const lists = Array.from({ length: 16 }, () => worktreesOf(repo));
    const gone = await Promise.all(paths.map((p) => removeWorktree(repo, p)));
    for (const [i, g] of gone.entries()) assert.deepEqual(g, { ok: true, left: null }, `wt${i} went`);
    for (const l of await Promise.all(lists)) assert.equal(l.ok, true, l.error || "");
    assert.deepEqual((await worktreesOf(repo)).worktrees.map((w) => w.main), [true], "only the main folder is left");
    for (const p of paths) assert.equal(existsSync(p), false);
  });

  // (fails before: yes — an add ran beside the reads: git's add writes its record a file at a time and deletes its
  // `locked` mark last, and a list read meanwhile gave up ("fatal: failed to read '.git/worktrees/<name>/locked'"), in
  // 1 list and 2 adds of 300 rounds of 16 adds beside 16 lists under load, none of 200 with the adds alone; here, "a
  // list waits for the add under way")
  test("an add runs alone: a list waits for the add under way, and the next add for that list", async () => {
    const { root, repo } = repoIn();
    const dest = join(root, "wt");
    const held = gate();
    /** @type {string[]} */
    const seen = [];
    const add = addThenCheckout(
      repo,
      dest,
      async () => {
        seen.push("add");
        const r = await git(["worktree", "add", "--no-checkout", "--detach", dest, "HEAD"], { cwd: repo });
        await held.promise;
        return r;
      },
      () => git([...CHECKOUT_RESET], { cwd: dest }),
    );
    await until(() => seen.includes("add"), "the add in its turn");
    const list = worktreeRecords(repo, { alone: false }, async () => (seen.push("list"), git(["worktree", "list", "--porcelain"], { cwd: repo })));
    await until(async () => (await callsIn(repo)) === 2, "the list to join the line");
    const next = join(root, "wt2");
    const second = worktreeRecords(repo, { alone: true }, async () => (seen.push("add2"), git(["worktree", "add", "-q", "--detach", next, "HEAD"], { cwd: repo })));
    await until(async () => (await callsIn(repo)) === 3, "the second add to join the line");
    await none();
    assert.deepEqual(seen, ["add"], "a list waits for the add under way");
    held.open();
    const [made, listed, added] = await Promise.all([add, list, second]);
    assert.deepEqual(seen, ["add", "list", "add2"], "and the next add for the list before it");
    assert.equal(made.r.code, 0);
    assert.equal(added.code, 0);
    assert.equal(listed.code, 0, listed.err);
    assert.match(listed.out, /^worktree .*\/wt$/m, "the list read the add whole");
    assert.equal(existsSync(join(dest, "a.txt")), true, "its files are checked out after its turn");
  });

  // (fails before: yes — the line was keyed by the git folder as named, and the name through the junction did not wait:
  // "the other name waits for its turn")
  test("two names of one repository's git folder, one through a junction, share its line; a stop leaves the wait and the next still waits for the call under way", async () => {
    const r = filesRepo();
    const link = join(fresh("filament-records-link-"), "via");
    symlinkSync(r.dir, link, process.platform === "win32" ? "junction" : "dir");
    /** @type {string[]} */
    const order = [];
    const held = gate();
    const a = worktreeRecords(join(r.dir, ".git"), { alone: true }, async () => {
      order.push("a");
      await held.promise;
      order.push("a ends");
    });
    await until(() => order.length > 0, "the first in its turn");
    // Each joins once its git folder is read: one at a time, so they join in this order.
    const stop = new AbortController();
    const b = worktreeRecordsUnless(join(link, ".git"), { alone: true }, stop.signal, async () => order.push("b"));
    await until(async () => (await callsIn(r.dir)) === 2, "the junction's git folder to join the line");
    const c = worktreeRecords(link, { alone: false }, async () => order.push("c"));
    await until(async () => (await callsIn(r.dir)) === 3, "the junction's folder to join the line");
    assert.equal(await within(c, scaledMs(200)), "late", "the other name waits for its turn");
    stop.abort();
    assert.equal(await b, null, "a stopped wait answers at once, its work not run");
    assert.equal(await within(c, scaledMs(200)), "late", "the next still waits for the call under way");
    held.open();
    await Promise.all([a, c]);
    assert.deepEqual(order, ["a", "a ends", "c"]);
  });
});

describe("a repository's copies and its worktrees in the line of its records", () => {
  // (fails before: yes — a thread's make held a turn of its own (places.js) and a helper's copy one of its own
  // (worktree.js): with the make held, the copy's `git worktree add` ran meanwhile, its record written beside the make's,
  // "the copy's record is not written while the thread's make holds the line")
  test("a helper's copy waits for a thread's worktree made in its repository, a stop leaves the wait, and both are made whole", async () => {
    const r = filesRepo();
    // The make holds the line alone from its name's check through its branch and its record: held at its branch.
    const branch = faults.arm({ match: { has: ["branch", "th-one"] }, hold: true });
    const make = ownWorktree(r.dir, "th-one");
    assert.notEqual(await within(branch.reached, 30_000), "late", "the make holds the line");
    try {
      const first = takeTaskWorktree(r.dir, { id: "sa_first", commit: r.head, base: r.head });
      assert.equal(await within(first, scaledMs(400)), "late", "the copy waits");
      assert.equal(existsSync(join(r.records, "sa_first")), false, "the copy's record is not written while the thread's make holds the line");
      // A copy stopped while it waits answers at once, the make still held; its record never written.
      const stop = new AbortController();
      const stopped = takeTaskWorktree(r.dir, { id: "sa_stopped", commit: r.head, base: r.head, signal: stop.signal });
      await until(() => getEventListeners(stop.signal, "abort").length > 0, "the stopped copy to wait for its turn", { timeoutMs: 30_000 });
      stop.abort();
      assert.deepEqual(await within(stopped, 10_000), { ok: false, error: "it was stopped while its copy was made", kind: "failed" });
      assert.equal(existsSync(join(r.records, "sa_stopped")), false);
      assert.equal(await within(first, scaledMs(200)), "late", "the first copy still waits for the make under way");
      branch.go();
      const [m, c] = await Promise.all([make, first]);
      assert.ok(m.ok && "folder" in m, JSON.stringify(m));
      assert.ok(c.ok, JSON.stringify(c));
      assert.equal(run(m.folder, ["symbolic-ref", "--short", "HEAD"]), "th-one");
      assert.equal(run(m.folder, ["status", "--porcelain"]), "", "the thread's worktree is checked out whole");
      assert.equal(readdirSync(join(m.folder, "src")).length, 20);
      assert.equal(run(c.wt.dest, ["status", "--porcelain"]), "", "the copy is checked out whole");
      assert.deepEqual(readdirSync(r.records).sort(), ["proj-th-one", "sa_first"]);
    } finally {
      branch.go();
    }
  });

  // (fails before: yes — with the line alone and no queue of copies' checkouts, the second copy's record and files were
  // made while the first's files were held: "the second copy waits for the first's checkout")
  test("two copies of a repository check out one at a time, and a thread's worktree made during a copy's checkout is not held behind it", async () => {
    const r = filesRepo();
    // The first copy's files are held where git has written them: the copy holds its home's checkouts, not the line.
    const files = faults.arm({ match: { has: [...CHECKOUT_RESET] }, hold: true });
    const first = takeTaskWorktree(r.dir, { id: "sa_one", commit: r.head, base: r.head });
    assert.notEqual(await within(files.reached, 30_000), "late", "the first copy checks out");
    try {
      // A taking listens for its stop, while nothing holds the line, only where it waits for its home's checkouts.
      const stop = new AbortController();
      const second = takeTaskWorktree(r.dir, { id: "sa_two", commit: r.head, base: r.head, signal: stop.signal });
      await until(() => getEventListeners(stop.signal, "abort").length > 0, "the second copy to wait for its turn", { timeoutMs: 30_000 });
      const thread = await within(ownWorktree(r.dir, "th-during"), 30_000);
      assert.ok(thread !== "late" && thread.ok && "folder" in thread, `the thread's worktree is made during the copy's checkout: ${JSON.stringify(thread)}`);
      assert.equal(run(thread.folder, ["status", "--porcelain"]), "", "the thread's worktree is checked out whole");
      assert.equal(await within(second, scaledMs(200)), "late", "the second copy waits for the first's checkout");
      assert.equal(existsSync(join(r.records, "sa_two")), false, "its record is not made while the first checks out");
      const letGo = Date.now();
      files.go();
      const [a, b] = await Promise.all([first, second]);
      const ended = Date.now();
      for (const c of [a, b]) {
        assert.ok(c.ok, JSON.stringify(c));
        assert.equal(run(c.wt.dest, ["status", "--porcelain"]), "", "the copy is checked out whole");
      }
      assert.deepEqual(readdirSync(r.records).sort(), ["proj-th-during", "sa_one", "sa_two"]);
      // The newest checkout's time is the second's own, its wait for the first left out: all of it after the first was
      // let go.
      const took = await lastCheckout(r.dir);
      assert.ok(took && took.ms <= ended - letGo, JSON.stringify({ took, sinceLetGo: ended - letGo }));
    } finally {
      files.go();
    }
  });
});

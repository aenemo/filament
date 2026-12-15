// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { copyMeta } from "./helpers/copies.js";
import { checkoutSparse, widenCone } from "../src/adapters/git/sparse.js";
import { gitRuns } from "./helpers/git-runs.js";
import { checkDetachedFiles, removeWorktree, markFork, worktreesOf, heldBack, readWorktree, forksOf, removeFork } from "../src/adapters/git/places.js";
import { forgetWorktree, worktreeRecords } from "../src/adapters/git/worktree-records.js";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { createPluginSources } from "../src/app/plugin-sources.js";
import { createSkillStore } from "../src/app/skill-store.js";
import { addWorktree, git as runGit } from "../src/adapters/git/snapshot.js";
import { directoryId } from "../src/adapters/git/worktree-set.js";
import { basename, dirname, join } from "node:path";
import { removeTree, removeTreeSync } from "../src/files/remove-tree.js";
import { guardCheckout, letGoCopy, pruneTaskWorktrees, untilCopyFree, openTaskWorktree, releaseTaskWorktree, removeTaskWorktree, resetLane, sweepAside, widenTaskWorktree } from "../src/adapters/git/worktree.js";
import { copyUp, copyUpMany, entriesOf, openPatch, promotePatch } from "../src/adapters/git/patch.js";
import { checkoutCopy } from "../src/adapters/git/send.js";
import { createProjectRepositories } from "../src/app/project-repositories.js";
import { createWorktreeSets } from "../src/app/worktree-sets.js";
import { Archive } from "../src/services/memory/archive.js";

function fixture(t, directory) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-reuse-")));
  t.after(() => removeTree(root, { tries: 5 }));
  const home = join(root, "project");
  const repo = join(home, "member");
  const target = join(root, "outside");
  const relative = directory ? "tracked/keep" : "tracked";
  const sentinel = join(target, "keep");
  mkdirSync(target);
  mkdirSync(repo, { recursive: true });
  if (directory) mkdirSync(join(repo, "tracked"));
  writeFileSync(sentinel, "original");
  writeFileSync(join(repo, relative), "committed");
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
    { cwd: repo, windowsHide: true, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("add", "--", "tracked");
  git("commit", "-qm", "first");
  const commit = git("rev-parse", "HEAD");
  const replace = (dir, name = "tracked") => {
    const entry = join(dir, name);
    removeTreeSync(entry);
    symlinkSync(target, entry, process.platform === "win32" ? "junction" : "dir");
    assert.ok(lstatSync(entry).isSymbolicLink());
  };
  const kept = () => {
    assert.ok(existsSync(sentinel), "the link target still holds its file");
    assert.equal(readFileSync(sentinel, "utf8"), "original");
  };
  const checkedOut = dir => {
    kept();
    assert.ok(!lstatSync(join(dir, "tracked")).isSymbolicLink());
    assert.equal(readFileSync(join(dir, relative), "utf8"), "committed");
  };
  return { root, home, repo, git, commit, replace, kept, checkedOut };
}

for (const directory of [true, false]) {
  const path = directory ? "directory" : "file";
  for (const kind of ["parked copy", "free copy", "command lane"]) {
    test(`a ${kind} clears the link alone when a tracked ${path} became a junction`, async t => {
      const { repo, commit, replace, kept, checkedOut } = fixture(t, directory);
      const id = "sa_00000001";
      const opened = await openTaskWorktree(repo, { id });
      assert.ok(opened.ok, !opened.ok ? opened.error : "");
      let wt = opened.wt;
      replace(wt.dest);
      if (kind === "command lane") {
        const r = await resetLane(wt, commit);
        kept();
        assert.ok(r.ok, JSON.stringify(r));
      } else {
        const free = kind === "free copy";
        await releaseTaskWorktree(wt, free ? "free" : "parked");
        const next = await openTaskWorktree(repo, { id: free ? "sa_00000002" : id });
        kept();
        assert.ok(next.ok, !next.ok ? next.error : "");
        if (free) assert.ok(!existsSync(wt.dest));
        wt = next.wt;
      }
      checkedOut(wt.dest);
      await removeTaskWorktree(wt);
    });
  }

  test(`a remote checkout clears a junction replacing a tracked ${path}`, async t => {
    const { root, repo, git, commit, replace, kept, checkedOut } = fixture(t, directory);
    const mirror = join(root, "mirror");
    git("clone", "-q", "--bare", repo, mirror);
    const dir = join(root, "remote");
    const take = () => checkoutCopy(mirror, dir, commit, { pin: "1" });
    assert.deepEqual(await take(), { ok: true, commit });
    replace(dir);
    const result = await take();
    kept();
    assert.deepEqual(result, { ok: true, commit });
    checkedOut(dir);
  });

  test(`a worktree set refuses a link inserted at a tracked ${path} before checkout`, async t => {
    const { root, home, repo, replace, kept } = fixture(t, directory);
    const archive = new Archive({ file: ":memory:" });
    t.after(() => archive.close());
    const deps = { config: { get: () => ({ agentLoop: { roots: [root] } }) }, memory: { archive }, inUse: () => null };
    const repos = createProjectRepositories(deps);
    const { revision } = await repos.read(home);
    const selection = await repos.save({ cwd: home, revision, folders: [repo] });
    const frozen = await repos.freeze(home, selection.revision, selection.members.map(m => m.id));
    const sets = createWorktreeSets(deps);
    const save = archive.keepWorktreeSet.bind(archive);
    let inserted = false;
    archive.keepWorktreeSet = (run, keys) => {
      save(run, keys);
      const m = (/** @type {any} */ (run)).members[0];
      if (!inserted && m.directory && !m.checkedOut) {
        inserted = true;
        replace(m.dest);
      }
    };
    const prepared = await sets.plan(frozen, { name: "late" });
    await assert.rejects(sets.create(prepared, "chat"), /link|junction/i);
    assert.ok(inserted);
    kept();
  });
}

// Only the named fixture file is held. The original method remains available to every other test.
for (const kind of ["marketplace", "skill"]) {
  test(`refreshing a ${kind} clone does not follow a junction at a tracked path`, async t => {
    const { root, repo, git, replace, checkedOut } = fixture(t, true);
    const opts = { dataDir: join(root, "data"), home: root };
    writeFileSync(join(repo, "SKILL.md"), "---\nname: example\ndescription: test\n---\nexample");
    writeFileSync(join(repo, "marketplace.json"), JSON.stringify({ name: "example", plugins: [] }));
    git("add", "--", "SKILL.md", "marketplace.json");
    git("commit", "-qm", "manifest");
    const local = pathToFileURL(repo).href;
    if (kind === "marketplace") {
      const sources = createPluginSources(opts);
      const market = await sources.add(local);
      replace(market.root);
      await sources.refresh(market.id.slice("added/".length));
      checkedOut(market.root);
    } else {
      const store = createSkillStore({ ...opts, git: (args, o) => runGit(args.map(a => a === "https://github.com/example/pack.git" ? local : a), o) });
      const { added } = await store.addGit({ url: "example/pack" });
      replace(added[0].path);
      await store.update("example");
      checkedOut(added[0].path);
    }
  });
}

test("a command lane preserves literal replacement characters", async t => {
  const { repo, git } = fixture(t, false);
  const name = dir => join(dir, "a\uFFFDb");
  writeFileSync(name(repo), "replacement");
  git("add", "-A");
  git("commit", "-qm", "names");
  const opened = await openTaskWorktree(repo, { id: "sa_00000010" });
  assert.ok(opened.ok, !opened.ok ? opened.error : "");
  const result = await resetLane(opened.wt, git("rev-parse", "HEAD"));
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(readFileSync(name(opened.wt.dest), "utf8"), "replacement");
});

test("a checkout can clear a link at a Unix byte name", { skip: process.platform === "win32" }, async t => {
  const { repo, git, root, kept } = fixture(t, false);
  const bytes = Buffer.concat([Buffer.from(repo + "/"), Buffer.from([0xff, 0x62])]);
  try {
    writeFileSync(bytes, "bytes");
    git("add", "-A");
    fs.unlinkSync(bytes);
    symlinkSync(join(root, "outside"), bytes, "dir");
    await guardCheckout(repo, "HEAD", { clear: true });
    assert.ok(!existsSync(bytes));
    kept();
  } finally {
    if (existsSync(bytes)) fs.unlinkSync(bytes);
  }
});

test("the same link can have two spellings across a case-only rename", { skip: process.platform !== "win32" }, async t => {
  const { repo, git, replace, kept } = fixture(t, true);
  const opened = await openTaskWorktree(repo, { id: "sa_00000013" });
  assert.ok(opened.ok, !opened.ok ? opened.error : "");
  replace(opened.wt.dest);
  git("mv", "tracked", "moving");
  git("mv", "moving", "Tracked");
  git("commit", "-qm", "rename");
  const result = await resetLane(opened.wt, git("rev-parse", "HEAD"));
  assert.ok(result.ok, JSON.stringify(result));
  kept();
  assert.equal(readFileSync(join(opened.wt.dest, "Tracked/keep"), "utf8"), "committed");
});

test("a command lane refuses a substituted checkout before a reset", async t => {
  const { repo, git, commit } = fixture(t, false);
  const opened = await openTaskWorktree(repo, { id: "sa_00000011" });
  assert.ok(opened.ok, !opened.ok ? opened.error : "");
  const { dest } = opened.wt;
  writeFileSync(join(repo, "tracked"), "unsaved");
  fs.unlinkSync(join(dest, ".git"));
  writeFileSync(join(dest, ".git"), "gitdir: " + git("rev-parse", "--absolute-git-dir") + "\n");
  const result = await resetLane(opened.wt, commit);
  assert.equal(readFileSync(join(repo, "tracked"), "utf8"), "unsaved");
  assert.ok(!result.ok, JSON.stringify(result));
});

test("a command lane catches a nested junction under a different spelling of the tracked path", async t => {
  const { root, repo, git, kept } = fixture(t, true);
  mkdirSync(join(repo, "tracked", "nested"));
  writeFileSync(join(repo, "tracked", "nested", "keep"), "committed");
  git("add", "--", "tracked");
  git("commit", "-qm", "nested");
  const opened = await openTaskWorktree(repo, { id: "sa_00000008" });
  assert.ok(opened.ok, !opened.ok ? opened.error : "");
  const dir = join(opened.wt.dest, "tracked");
  removeTreeSync(join(dir, "nested"));
  const win = process.platform === "win32";
  symlinkSync(join(root, "outside"), join(dir, win ? "NESTED" : "nested"), win ? "junction" : "dir");
  const result = await resetLane(opened.wt, git("rev-parse", "HEAD"));
  kept();
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(readFileSync(join(dir, "nested", "keep"), "utf8"), "committed");
  await removeTaskWorktree(opened.wt);
});

test("a new lock while waiting to forget a failed checkout protects its record", async t => {
  const { root, repo, git, commit } = fixture(t, false);
  const dest = join(root, "checkout");
  git("worktree", "add", "-q", "--detach", dest, commit);
  const record = git("-C", dest, "rev-parse", "--absolute-git-dir");
  let finish;
  await worktreeRecords(repo, { alone: true }, async () => {
    finish = forgetWorktree(repo, dest);
    for (let n = 0; existsSync(dest) && n < 500; n++) await delay(10);
    assert.ok(!existsSync(dest));
    writeFileSync(join(record, "locked"), "keep");
  });
  await finish;
  assert.equal(readFileSync(join(record, "locked"), "utf8"), "keep");
});

test("a checkout stops before unlinking anything when Git cannot list the incoming tree", async t => {
  const { repo, replace, kept } = fixture(t, true);
  replace(repo);
  await assert.rejects(guardCheckout(repo, "missing-tree", { clear: true }), /Cannot check paths before checkout/);
  assert.ok(lstatSync(join(repo, "tracked")).isSymbolicLink());
  kept();
});

test("opening and widening a sparse copy keep submodules out of both checkouts", async t => {
  const { root, git, repo } = fixture(t, true);
  const dest = join(root, "copy");
  mkdirSync(join(repo, "start"));
  writeFileSync(join(repo, "start", "file"), "first");
  git("add", "start");
  git("commit", "-qm", "start");
  git("worktree", "add", "--detach", "--no-checkout", dest, "HEAD");
  const record = git("-C", dest, "rev-parse", "--absolute-git-dir");
  const config = ["-c", "submodule.recurse=true"];
  const { runs } = await gitRuns(async () => {
    assert.deepEqual(await checkoutSparse(dest, ["start"], { config }), { ok: true });
    assert.equal(existsSync(join(dest, "tracked")), false);
    assert.equal((await widenCone(dest, record, ["tracked"], { config })).ok, true);
    assert.equal(readFileSync(join(dest, "tracked", "keep"), "utf8"), "committed");
  }, args => args);
  const updates = runs.filter(args => args.includes("read-tree") && args.includes("-mu"));
  assert.equal(updates.length, 2);
  for (const args of updates)
    assert.equal(args.filter(arg => arg.startsWith("submodule.recurse=")).at(-1), "submodule.recurse=false");
});

test("one checkout listing covers the incoming tree and the changed index", async t => {
  const { repo, git, commit, replace, kept } = fixture(t, true);
  const added = join(repo, "staged");
  git("rm", "-rq", "tracked");
  mkdirSync(added);
  writeFileSync(join(added, "keep"), "staged");
  git("add", "staged");
  replace(repo);
  replace(repo, "staged");
  const { runs } = await gitRuns(() => guardCheckout(repo, commit, { clear: true }));
  kept();
  for (const path of ["tracked", "staged"])
    assert.equal(lstatSync(join(repo, path), { throwIfNoEntry: false }), undefined);
  assert.equal(runs.filter(([cmd]) => cmd === "ls-files" || cmd === "ls-tree").length, 1);
});

test("a command lane protects a junction on a path only its former index knows", async t => {
  const { repo, commit, replace, kept, git } = fixture(t, true);
  const opened = await openTaskWorktree(repo, { id: "sa_00000004" });
  assert.ok(opened.ok, !opened.ok ? opened.error : "");
  git("rm", "-rq", "tracked");
  git("commit", "-qm", "remove old folder");
  const next = git("rev-parse", "HEAD");
  assert.notEqual(commit, next);
  replace(opened.wt.dest);
  const result = await resetLane(opened.wt, next);
  kept();
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(lstatSync(join(opened.wt.dest, "tracked"), { throwIfNoEntry: false }), undefined);
  await removeTaskWorktree(opened.wt);
});

test("a sparse copy refuses to bring files in through a replaced folder", async t => {
  const { repo, git, replace, kept } = fixture(t, true);
  const start = join(repo, "start");
  mkdirSync(start);
  writeFileSync(join(start, "readme"), "first");
  writeFileSync(join(repo, "tracked", "second"), "second");
  git("add", "start", "tracked");
  git("commit", "-qm", "add a second folder");
  const opened = await openTaskWorktree(start, { id: "sa_00000005", kind: "sparse" });
  assert.ok(opened.ok, !opened.ok ? opened.error : "");
  const dir = opened.wt.dest;
  assert.equal(opened.wt.kind, "sparse");
  assert.ok(!existsSync(join(dir, "tracked")));
  replace(dir);
  const result = await widenTaskWorktree(dir, ["tracked"]);
  kept();
  assert.equal(existsSync(join(dir, "tracked", "second")), false);
  assert.ok(!result.ok && /link/i.test(result.error), JSON.stringify(result));
  await removeTaskWorktree(opened.wt);
});

for (const batch of [false, true]) test(`copying ${batch ? "a batch" : "one file"} into an overlay refuses a linked parent`, async t => {
  const { repo, root, replace } = fixture(t, true);
  const path = "tracked/second";
  writeFileSync(join(repo, path), "second");
  const opened = await openPatch(repo, { id: "sa_00000012" });
  assert.ok(opened.ok, !opened.ok ? opened.error : "");
  const { wt } = opened;
  replace(wt.dest);
  const entries = await entriesOf(wt, [path]);
  assert.ok(entries.has(path));
  const copy = batch ? copyUpMany(wt, [path], entries) : copyUp(wt, path);
  await assert.rejects(copy, /linked|link in/i);
  assert.ok(!existsSync(join(root, "outside", "second")));
});

test("bringing ignored files into a checkout skips its shared dependency folder", async t => {
  const { repo, git } = fixture(t, true);
  const id = "sa_00000006";
  writeFileSync(join(repo, ".gitignore"), "node_modules/\nbuild/\n");
  git("add", ".gitignore");
  git("commit", "-qm", "ignore dependencies");
  mkdirSync(join(repo, "node_modules"));
  writeFileSync(join(repo, "node_modules", "local"), "local");
  const opened = await openPatch(repo, { id });
  assert.ok(opened.ok, !opened.ok ? opened.error : "");
  const { wt } = opened;
  for (const d of ["node_modules", "build"]) {
    mkdirSync(join(wt.dest, d));
    writeFileSync(join(wt.dest, d, "worker"), "created by worker");
  }
  const result = await promotePatch(wt, repo, { id });
  assert.ok(result.ok, !result.ok ? result.error : "");
  assert.equal(readFileSync(join(result.wt.dest, "build", "worker"), "utf8"), "created by worker");
  assert.ok(lstatSync(join(result.wt.dest, "node_modules")).isSymbolicLink());
  assert.ok(!existsSync(join(repo, "node_modules", "worker")));
  await removeTaskWorktree(result.wt);
});

test("a checkout reached through another name for its parent keeps the same identity", async t => {
  const { root, repo, git, commit } = fixture(t, true);
  const alias = join(root, "alias");
  const parent = join(root, "parent");
  mkdirSync(parent);
  symlinkSync(parent, alias, process.platform === "win32" ? "junction" : "dir");
  const dest = join(parent, "checkout");
  git("worktree", "add", "-q", "--detach", dest, commit);
  const named = join(alias, "checkout");
  assert.equal(await directoryId(dest), await directoryId(named));
  const removed = await removeWorktree(repo, named);
  assert.ok(removed.ok, JSON.stringify(removed));
  assert.ok(!existsSync(dest));
  assert.equal(git("worktree", "list", "--porcelain").split("worktree ").length, 2);
});

test("cleaning up leftovers refuses a link at the copies folder itself", async t => {
  const { repo, root } = fixture(t, false);
  const name = ".test.letting-go-ab01";
  const home = join(repo, ".git", "filament-worktrees");
  const outside = join(root, "outside");
  mkdirSync(join(outside, name));
  symlinkSync(outside, home, process.platform === "win32" ? "junction" : "dir");
  const swept = await sweepAside(repo, name);
  assert.ok(!swept.ok);
  assert.ok(existsSync(join(outside, name)));
  const copy = await openTaskWorktree(repo, { id: "sa_00000003" });
  assert.ok(!copy.ok);
  assert.ok(!existsSync(join(outside, "sa_00000003")));
});

for (const where of ["another repository", "another checkout", "private modules", "a locked record"]) {
  test(`a failed checkout leaves an uncertain record alone (${where})`, async t => {
    const { root, repo, git, commit } = fixture(t, false);
    const dest = join(root, "checkout");
    git("worktree", "add", "-q", "--detach", dest, commit);
    const record = git("-C", dest, "rev-parse", "--absolute-git-dir");
    let actual = record;
    if (where === "another repository") {
      actual = join(root, "outside", "worktrees", "checkout");
      mkdirSync(actual, { recursive: true });
      writeFileSync(join(actual, "gitdir"), join(dest, ".git"));
      fs.renameSync(join(dest, ".git"), join(dest, "old-dot"));
      writeFileSync(join(dest, ".git"), "gitdir: " + actual + "\n");
    } else if (where === "another checkout") {
      writeFileSync(join(record, "gitdir"), join(root, "elsewhere", ".git"));
    } else if (where === "private modules") mkdirSync(join(record, "modules"));
    else writeFileSync(join(record, "locked"), "keep");
    await forgetWorktree(repo, dest);
    assert.ok(existsSync(join(actual, "gitdir")), "kept Git's record");
    assert.ok(existsSync(join(dest, "tracked")), "kept the uncertain checkout");
  });
}

test("cleanup finds a checkout left between rename and record removal, preserving edits and ignoring impostors", async t => {
  const { root, repo, git, commit } = fixture(t, false);
  const dest = join(root, "checkout");
  git("worktree", "add", "-q", "--detach", dest, commit);
  markFork(dest, { chain: "test", commit });
  const prefix = join(root, ".checkout.filament-removing-");
  const aside = prefix + "01234567-89ab-4def-89ab-0123456789ab";
  mkdirSync(prefix + "00000000-0000-4000-8000-000000000000");
  fs.renameSync(dest, aside);
  writeFileSync(join(aside, "tracked"), "edited");
  const list = await worktreesOf(repo);
  const w = list.worktrees.find(w => !w.main);
  assert.ok(w);
  assert.ok(heldBack(await readWorktree(w), [])?.includes(aside));
  const forks = await forksOf(repo);
  assert.ok(forks.ok, forks.ok ? "" : forks.error);
  assert.equal(forks.forks.length, 1);
  const removed = await removeFork(repo, forks.forks[0]);
  assert.ok(!removed.ok && removed.error.includes(aside), JSON.stringify(removed));
  assert.equal(readFileSync(join(aside, "tracked"), "utf8"), "edited");
  const after = await forksOf(repo);
  assert.ok(after.ok, after.ok ? "" : after.error);
  assert.equal(after.forks.length, 1);
  const retry = await addWorktree(repo, { ref: commit, dest });
  assert.ok(!retry.ok && retry.error.includes(aside), JSON.stringify(retry));
  assert.equal(existsSync(dest), false);
  assert.equal(readFileSync(join(aside, "tracked"), "utf8"), "edited");
  const held = await forksOf(repo);
  assert.ok(held.ok && held.forks.length === 1);
});

test("a sparse checkout can widen with a tracked symlink in an existing folder", async t => {
  const { repo, git, kept } = fixture(t, true);
  const start = join(repo, "start");
  mkdirSync(start);
  try {
    symlinkSync("../tracked/keep", join(start, "mark"), "file");
  } catch (/** @type {any} */ e) {
    if (process.platform === "win32" && e.code === "EPERM") return t.skip("file symlinks not enabled");
    throw e;
  }
  writeFileSync(join(repo, "tracked", "another"), "widen here");
  git("-c", "core.symlinks=true", "add", "start", "tracked");
  git("commit", "-qm", "add a tracked symlink");
  assert.match(git("ls-tree", "HEAD", "start/mark"), /^120000 /);
  const made = await openTaskWorktree(start, { id: "sa_00000007", kind: "sparse" });
  assert.ok(made.ok, !made.ok ? made.error : "");
  assert.equal(made.wt.kind, "sparse");
  assert.ok(!existsSync(join(made.wt.dest, "tracked")));
  const leaf = join(made.wt.dest, "start", "mark");
  if (!lstatSync(leaf).isSymbolicLink()) {
    removeTreeSync(leaf);
    symlinkSync("../tracked/keep", leaf, "file");
  }
  const result = await widenTaskWorktree(made.wt.dest, ["tracked"]);
  assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(result.added, ["tracked"]);
  assert.ok(lstatSync(leaf).isSymbolicLink());
  assert.equal(readFileSync(leaf, "utf8"), "committed");
  kept();
  await removeTaskWorktree(made.wt);
});

function busy() {
  return Object.assign(new Error("held by another process"), { code: "EBUSY" });
}

test("an index still held after checking detached files cannot undo the check", async t => {
  const { repo, commit } = fixture(t, true);
  const unlink = fs.promises.unlink;
  let left = "";
  fs.promises.unlink = async file => {
    if (typeof file !== "string" || basename(file) !== "index" || !basename(dirname(file)).startsWith("filament-check-")) return unlink(file);
    left = dirname(file);
    throw busy();
  };
  syncBuiltinESMExports();
  try {
    await checkDetachedFiles(join(repo, ".git"), repo, commit, "set");
    assert.ok(left);
  } finally {
    fs.promises.unlink = unlink;
    syncBuiltinESMExports();
    if (left) await removeTree(left);
  }
});

test("a stuck Git record cannot strand a claim or stop the other cleanups", async t => {
  const { repo } = fixture(t, false);
  const home = join(repo, ".git", "filament-worktrees");
  const records = join(repo, ".git", "worktrees");
  const id = "sa_00000011";
  const orphan = join(home, id);
  mkdirSync(orphan, { recursive: true });
  for (const n of ["a", "b"]) {
    mkdirSync(join(records, n), { recursive: true });
    writeFileSync(join(records, n, "gitdir"), join(home, n, ".git"));
  }
  const unlink = fs.unlinkSync;
  const held = join(records, "a", "gitdir");
  let refused = 0;
  fs.unlinkSync = path => {
    if (path !== held) return unlink(path);
    refused++;
    throw busy();
  };
  syncBuiltinESMExports();
  try {
    await pruneTaskWorktrees(repo);
    assert.equal(refused, 1);
    assert.ok(!existsSync(join(records, "b")));
    assert.ok(!existsSync(orphan));
    await untilCopyFree(repo, id);
  } finally {
    fs.unlinkSync = unlink;
    syncBuiltinESMExports();
  }
  await pruneTaskWorktrees(repo);
  assert.ok(!existsSync(join(records, "a")));
});

test("after moving a copy aside, its held record is left for a sweep", async t => {
  const { repo } = fixture(t, false);
  const id = "sa_00000014";
  const opened = await openTaskWorktree(repo, { id });
  assert.ok(opened.ok);
  const { wt } = opened;
  await releaseTaskWorktree(wt, "parked");
  const at = copyMeta(wt.dest)?.at;
  assert.ok(at);
  const record = execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: wt.dest, windowsHide: true, encoding: "utf8" }).trim();
  const held = join(record, "gitdir");
  const unlink = fs.unlinkSync;
  let refused = 0;
  fs.unlinkSync = path => {
    if (path !== held) return unlink(path);
    refused++;
    throw busy();
  };
  syncBuiltinESMExports();
  try {
    const result = await letGoCopy(repo, id, { at, homes: () => true });
    assert.equal(refused, 1);
    assert.ok(result.ok);
    assert.ok(!existsSync(wt.dest));
    assert.ok(existsSync(held));
  } finally {
    fs.unlinkSync = unlink;
    syncBuiltinESMExports();
  }
  await pruneTaskWorktrees(repo);
  assert.ok(!existsSync(record));
});

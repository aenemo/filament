// @ts-check
// A set has one name, but a checkout of each member at its own commit. All repositories are disposable.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { removeDirs } from "./helpers/wait.js";
import { fakeLfs, useFakeLfs } from "./helpers/fake-lfs.js";
import { Archive } from "../src/services/memory/archive.js";
import { createProjectRepositories } from "../src/app/project-repositories.js";
import { planWorktreeSet } from "../src/adapters/git/worktree-set.js";
import { endBatch, openBatch } from "../src/adapters/git/worktree.js";
import { createWorktreeSets } from "../src/app/worktree-sets.js";
import { worktreeFolders } from "../src/app/worktree-folders.js";
import { NODE } from "./helpers/runtime.js";

const base = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-set-")));
after(() => removeDirs(base));
/** @param {string} cwd @param {string[]} args */
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", windowsHide: true }).trim();
const hasGit = (() => {
  try { return !!git(base, "--version"); } catch { return false; }
})();
/** @param {string} path @param {string} content */
function repo(path, content) {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  writeFileSync(join(path, "file.txt"), content);
  git(path, "add", ".");
  git(path, "commit", "-qm", "initial");
  return path;
}

/** @param {import("node:test").TestContext} t */
async function fixture(t) {
  const parent = mkdtempSync(join(base, "example-"));
  const home = join(parent, "game");
  const client = repo(join(home, "client"), "client");
  const server = repo(join(home, "services", "server"), "server");
  const outside = repo(join(parent, "client"), "shared");
  // Sealed at rest, as an archive is by default.
  const key = randomBytes(32);
  const archive = new Archive({ file: join(parent, "archive.db"), key });
  t.after(() => archive.close());
  const config = { get: () => ({ agentLoop: { roots: [parent] } }) };
  const sets = createProjectRepositories({ memory: { archive }, config });
  const { revision } = await sets.read(home);
  const selected = await sets.save({ cwd: home, revision, folders: [client, server, outside] });
  const freeze = () => sets.freeze(home, selected.revision, selected.members.map((m) => m.id));
  const deps = { config, memory: { archive }, inUse: () => null };
  return { parent, home, client, server, outside, archive, key, config, freeze, deps };
}

test("the whole plan chooses a common free name and preserves sibling paths without writes", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  git(f.client, "branch", "task/view");
  git(f.server, "branch", "task/view-2");
  mkdirSync(join(f.parent, "game-task-view-3"));
  git(f.outside, "branch", "task/view-4/child");
  git(f.server, "switch", "-q", "-c", "develop");
  writeFileSync(join(f.server, "file.txt"), "dirty");
  const frozen = await f.freeze();
  const p = await planWorktreeSet(frozen, { name: "task/view" });
  assert.equal(p.branch, "task/view-5");
  assert.equal(p.root, join(f.parent, "game-task-view-5"));
  assert.deepEqual(p.members.map((m) => m.dest), [join(p.root, "client"), join(p.root, "services", "server"), join(p.root, "client-2")]);
  assert.deepEqual(p.members.map((m) => m.from), ["main", "develop", "main"]);
  assert.deepEqual(p.members.map((m) => m.head), frozen.members.map((m) => m.head));
  assert.deepEqual(p.members.map((m) => m.uncommitted), [0, 1, 0]);
  assert.equal(existsSync(p.root), false);
  for (const m of p.members) assert.equal(git(m.folder, "branch", "--list", String(p.branch)), "");
  await assert.rejects(planWorktreeSet(frozen, { name: "../escape" }), /branch/);
  await assert.rejects(planWorktreeSet(frozen, { name: "valid", refuse: () => "outside roots" }), /outside roots/);
  git(f.client, "commit", "--allow-empty", "-qm", "moved");
  await assert.rejects(planWorktreeSet(frozen, { name: "valid" }), /changed/);
});

test("detached planning reserves no branch and can name duplicate checkouts by folder", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const p = await planWorktreeSet(await f.freeze(), { name: "main", detached: true });
  assert.equal(p.branch, null);
  assert.equal(basename(p.root), "game-main");
});

test("make, archive and restore a complete set only, keeping separate commits and dirty originals", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  writeFileSync(join(f.client, "file.txt"), "mine");
  const plan = await sets.plan(await f.freeze(), { name: "feature" });
  const run = await sets.create(plan, "chat");
  assert.equal(run.phase, "ready");
  assert.equal(run.members.length, 3);
  const [a, b] = run.members;
  assert.equal(readFileSync(join(a.dest, "file.txt"), "utf8"), "client");
  assert.equal(git(a.dest, "branch", "--show-current"), "feature");
  assert.equal(git(b.dest, "branch", "--show-current"), "feature");
  writeFileSync(join(b.dest, "file.txt"), "new work");
  await assert.rejects(sets.archive(run.id), /changes/);
  assert.ok(existsSync(a.dest), "preflight before removing anything");
  git(b.dest, "commit", "-qam", "changes");
  await sets.archive(run.id);
  assert.equal(existsSync(run.root), false);
  assert.equal(git(f.client, "branch", "--show-current"), "main");
  assert.equal(readFileSync(join(f.client, "file.txt"), "utf8"), "mine");
  assert.equal(readFileSync(join(f.server, "file.txt"), "utf8"), "server");
  const again = createWorktreeSets(f.deps);
  await again.restore(run.id);
  assert.equal(readFileSync(join(b.dest, "file.txt"), "utf8"), "new work");
  assert.equal(git(a.dest, "rev-parse", "HEAD"), a.head);
});

test("inspection checks the saved branch before offering to restore its set", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "saved" }), "chat");
  await sets.archive(run.id);
  git(f.server, "branch", "-m", "saved", "renamed");
  const [status] = (await sets.list({ cwd: f.home, details: true })).sets;
  assert.equal(status.members[0].state, "archived");
  assert.match(status.members[1].error, /saved base changed/);
  assert.equal(status.action, null);
  assert.equal(existsSync(run.root), false);
});

test("a detached set starts with the current files but never shares the dependency folder", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  writeFileSync(join(f.client, "file.txt"), "unstaged");
  writeFileSync(join(f.server, "extra.txt"), "new");
  writeFileSync(join(f.client, ".gitignore"), "node_modules/\n");
  mkdirSync(join(f.client, "node_modules"));
  const staged = git(f.client, "write-tree");
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "builder", detached: true }), "worker");
  const [a, b] = run.members;
  assert.equal(git(a.dest, "branch", "--show-current"), "");
  assert.equal(readFileSync(join(a.dest, "file.txt"), "utf8"), "unstaged");
  assert.equal(readFileSync(join(b.dest, "extra.txt"), "utf8"), "new");
  assert.equal(existsSync(join(a.dest, "node_modules")), false);
  assert.equal(git(f.client, "write-tree"), staged);
  assert.equal(git(a.dest, "status", "--porcelain"), "");
  await sets.discard(run.id);
  assert.equal(existsSync(run.root), false);
  assert.ok(existsSync(join(f.client, "node_modules")));
});

test("reserving a set is exclusive, and losing a Git branch race releases only our own reservations", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const plan = await sets.plan(await f.freeze(), { name: "topic" });
  git(f.server, "branch", "topic");
  await assert.rejects(sets.create(plan, "late"), /reserve/);
  assert.equal(git(f.server, "branch", "--list", "topic"), "topic");
  assert.equal(git(f.client, "branch", "--list", "topic"), "");
  assert.deepEqual(f.archive.worktreeSets(), []);
  const free = await sets.plan(await f.freeze(), { name: "topic" });
  const first = sets.create(free, "first");
  await assert.rejects(sets.create(free, "second"), /already reserved/);
  const run = await first;
  assert.equal(run.owner, "first");
  await sets.discard(run.id);
  await sets.discard((await sets.create(free, "third")).id);
  assert.throws(() => sets.read(""), /No such/);
});

test("recover between Git and SQLite writes, including after unlocking and after removal", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const restart = () => createWorktreeSets(f.deps);
  const sets = restart();
  const plan = await sets.plan(await f.freeze(), { name: "recover" });
  const run = await sets.create(plan, "chat");
  const [a, b, c] = run.members;
  run.phase = "creating";
  a.record = "";
  a.held = a.checkedOut = false;
  b.removing = true;
  git(b.folder, "worktree", "unlock", b.dest);
  c.removing = true;
  git(c.folder, "worktree", "unlock", c.dest);
  git(c.folder, "worktree", "remove", c.dest);
  f.archive.keepWorktreeSet(run);
  await restart().recover(run.id);
  assert.deepEqual(f.archive.worktreeSets(), []);
  assert.equal(existsSync(run.root), false);
  for (const m of run.members) assert.equal(git(m.folder, "branch", "--list", "recover"), "");
});

test("recovery preserves changes, drains other members and can be resumed after attention", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "keep" }), "chat");
  const [a, , c] = run.members;
  const extra = join(c.dest, "only-here.txt");
  writeFileSync(extra, "keep me");
  run.phase = "archiving";
  f.archive.keepWorktreeSet(run);
  await assert.rejects(sets.recover(run.id), /changes/);
  assert.match(sets.read(run.id).error, /changes/);
  assert.equal(readFileSync(extra, "utf8"), "keep me");
  assert.equal(existsSync(a.dest), false);
  unlinkSync(extra);
  await sets.recover(run.id);
  assert.equal(sets.read(run.id).phase, "archived");
  git(f.server, "commit", "--allow-empty", "-qm", "advance");
  git(f.server, "branch", "-f", "keep", "HEAD");
  await assert.rejects(sets.restore(run.id), /branch/);
  assert.equal(sets.read(run.id).phase, "archived");
  assert.equal(existsSync(run.root), false);
  assert.equal(git(f.server, "rev-parse", "keep"), git(f.server, "rev-parse", "HEAD"));
});

test("an interrupted restore returns to its archive, and a changed folder policy blocks cleanup", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  let roots = [f.parent];
  const sets = createWorktreeSets({ ...f.deps, config: { get: () => ({ agentLoop: { roots } }) } });
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "restore" }), "chat");
  assert.throws(() => sets.read(""), /No such/);
  roots = [f.home];
  await assert.rejects(sets.archive(run.id), /roots/);
  assert.equal(sets.read(run.id).phase, "ready");
  roots = [f.parent];
  run.phase = "restoring";
  f.archive.keepWorktreeSet(run);
  await sets.recover(run.id);
  assert.equal(sets.read(run.id).phase, "archived");
  await sets.restore(run.id);
  await sets.discard(run.id);
});

test("check cleanup after restart removes only the disposable set including ignored and root outputs", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "build" }), "chat");
  const open = sets.checks(run.id, run.root, new AbortController().signal);
  const lane = await open();
  const dir = sets.read(lane.id).members[0].dest;
  writeFileSync(join(dir, ".gitignore"), "dist/\n");
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist", "built.txt"), "output");
  writeFileSync(join(lane.root, "output.txt"), "result");
  writeFileSync(join(run.root, "keep.txt"), "mine");
  assert.deepEqual(f.archive.interruptedWorktreeSets(), [lane.id]);
  const restart = createWorktreeSets(f.deps);
  await restart.recover(lane.id);
  assert.equal(existsSync(lane.root), false);
  assert.equal(readFileSync(join(run.root, "keep.txt"), "utf8"), "mine");
  assert.deepEqual(f.archive.interruptedWorktreeSets(), []);
  unlinkSync(join(run.root, "keep.txt"));
  await restart.discard(run.id);
});

test("check lane resets the submodule between jobs", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const dep = repo(join(f.parent, "source"), "library");
  git(f.client, "-c", "protocol.file.allow=always", "submodule", "add", "-q", dep, "lib/dep");
  git(f.client, "commit", "-qam", "dependency");
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "build" }), "chat");
  const lane = await sets.checks(run.id, run.root, new AbortController().signal)();
  const file = join(lane.root, "client", "lib", "dep", "file.txt");
  writeFileSync(file, "first job");
  await lane.reset();
  assert.equal(readFileSync(file, "utf8"), "library");
  await lane.close();
  await sets.discard(run.id);
});

test("a failed bring keeps the retry choice and identifies any retained copy", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "build" }), "chat");
  await assert.rejects(sets.derive(run.id, run.root, "flow", {
    bind: () => assert.fail("Never launch from a partial copy"),
    async prepareFiles(row) {
      writeFileSync(join(row.members[0].dest, "file.txt"), "copied");
      throw Object.assign(new Error("second repository could not be copied"), { bring: true });
    },
  }), (/** @type {any} */ e) => {
    assert.equal(e.bring, true);
    assert.match(e.message, /second repository/);
    if (e.setId) assert.ok(e.message.includes(sets.read(e.setId).root));
    return true;
  });
});

test("submodules use the parent's local pin, preserve their own edits, and never fetch a URL", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const dep = repo(join(f.parent, "source"), "library");
  git(f.client, "-c", "protocol.file.allow=always", "submodule", "add", "-q", dep, "lib/dep");
  git(f.client, "config", "-f", ".gitmodules", "submodule.lib/dep.url", "https://invalid.invalid/never");
  git(f.client, "commit", "-qam", "dependency");
  const sets = createWorktreeSets(f.deps);
  const p = await sets.plan(await f.freeze(), { name: "with-dep" });
  const run = await sets.create(p, "chat");
  const copy = join(run.members[0].dest, "lib", "dep");
  const file = join(copy, "file.txt");
  const source = join(f.client, "lib", "dep");
  assert.equal(readFileSync(file, "utf8"), "library");
  assert.equal(git(copy, "branch", "--show-current"), "");
  assert.equal(git(copy, "rev-parse", "HEAD"), git(dep, "rev-parse", "HEAD"));
  writeFileSync(file, "local edit");
  assert.deepEqual(await sets.places(run.id, run.root), [run.members[0].dest, copy, ...run.members.slice(1).map((m) => m.dest)]);
  await assert.rejects(sets.archive(run.id), /changes/);
  assert.equal(readFileSync(join(source, "file.txt"), "utf8"), "library");
  writeFileSync(file, "library");
  await sets.archive(run.id);
  await sets.restore(run.id);
  assert.equal(readFileSync(file, "utf8"), "library");
  await sets.discard(run.id);
  writeFileSync(join(source, "file.txt"), "uncommitted");
  await assert.rejects(async () => sets.create(await sets.plan(await f.freeze(), { name: "builder", detached: true }), "worker"), /submodule/i);
  assert.deepEqual(f.archive.worktreeSets(), []);
});

test("a junction cannot carry other folders into a builder snapshot", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const other = join(f.parent, "other");
  mkdirSync(other);
  writeFileSync(join(other, "elsewhere.txt"), "not here");
  symlinkSync(other, join(f.client, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(async () => sets.create(await sets.plan(await f.freeze(), { name: "links", detached: true }), "worker"), /link|junction/i);
  assert.deepEqual(f.archive.worktreeSets(), []);
  assert.equal(readFileSync(join(other, "elsewhere.txt"), "utf8"), "not here");
});

// (fails before: yes — the range read for 0.9.94: a link git ignores, which no snapshot takes, refused every builder)
test("a link git ignores lets a builder start, and stays out of its copy", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const cache = join(f.parent, "cache");
  mkdirSync(cache);
  writeFileSync(join(cache, "dep.txt"), "a dependency");
  writeFileSync(join(f.client, ".gitignore"), "node_modules\n");
  symlinkSync(cache, join(f.client, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "ignored", detached: true }), "worker");
  assert.equal(existsSync(join(run.members[0].dest, "node_modules", "dep.txt")), false);
  await sets.discard(run.id);
  assert.equal(readFileSync(join(cache, "dep.txt"), "utf8"), "a dependency");
});

test("archive and discard leave every member ready if a file sits between the checkouts", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "loose" }), "chat");
  for (const file of [join(run.root, "notes.txt"), join(run.root, "services", "notes.txt")]) {
    writeFileSync(file, "keep this");
    await assert.rejects(sets.archive(run.id), /outside|extra|untracked/);
    await assert.rejects(sets.discard(run.id), /outside|extra|untracked/);
    assert.equal(sets.read(run.id).phase, "ready");
    assert.ok(run.members.every((m) => existsSync(join(m.dest, "file.txt"))));
    assert.equal(readFileSync(file, "utf8"), "keep this");
    unlinkSync(file);
  }
  await sets.discard(run.id);
});

test("the check of a builder verifies exactly its captured files across all members", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "feature" }), "chat");
  const { set } = await sets.worker(run.id, run.root, "builder", null);
  for (const m of set.members) writeFileSync(join(m.dest, "file.txt"), "at report");
  const captured = await sets.captureWorker(set, "builder", run.id);
  assert.equal(captured.files.length, 3);
  assert.equal(new Set(captured.files.map((file) => file.path)).size, 3);
  for (const m of set.members) writeFileSync(join(m.dest, "file.txt"), "later");
  const lane = await sets.checks(set.id, set.root, new AbortController().signal, captured.set)();
  for (const m of set.members) assert.equal(readFileSync(join(lane.root, m.prefix, "file.txt"), "utf8"), "at report");
  await lane.close();
});

/** @param {import("node:test").TestContext} t */
async function editedSet(t) {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "edits" }), "chat");
  const { set } = await sets.worker(run.id, run.root, "builder", null);
  for (const m of set.members) writeFileSync(join(m.dest, "file.txt"), "from " + m.prefix);
  const capture = await sets.captureWorker(set, "builder", run.id);
  return { ...f, sets, run, set: capture.set };
}

test("set apply preflights every repository and scopes each conflict choice to its own file", { skip: !hasGit }, async (t) => {
  const { sets, run, set } = await editedSet(t);
  const [a, b, c] = set.members;
  const current = () => set.members.map((m) => readFileSync(join(m.repo, "file.txt"), "utf8"));
  writeFileSync(join(b.repo, "file.txt"), "mine");
  git(b.repo, "add", "file.txt");
  writeFileSync(join(c.repo, "file.txt"), "other");
  const refs = () => set.members.map((m) => [git(m.repo, "rev-parse", "HEAD"), git(m.repo, "write-tree")]);
  const before = refs();
  const seen = await sets.previewWorker(set, "builder", run.id, run.root);
  const conflicts = [b.prefix + "/file.txt", c.prefix + "/file.txt"];
  assert.deepEqual(seen.conflicts.map((x) => x.path), conflicts);
  const refused = await sets.applyWorker(set, "builder", run.id, run.root);
  assert.ok(!refused.ok);
  assert.deepEqual(refused.conflicts, seen.conflicts);
  assert.deepEqual(current(), ["client", "mine", "other"]);
  const options = { choices: /** @type {const} */ ({ [conflicts[0]]: "yours", [conflicts[1]]: "its" }), yours: seen.yours };
  writeFileSync(join(c.repo, "file.txt"), "a later edit");
  const stale = await sets.applyWorker(set, "builder", run.id, run.root, options);
  assert.ok(!stale.ok);
  assert.deepEqual(stale.conflicts.map((x) => x.path), [conflicts[1]]);
  assert.deepEqual(current(), ["client", "mine", "a later edit"]);
  const latest = await sets.previewWorker(set, "builder", run.id, run.root);
  const out = await sets.applyWorker(set, "builder", run.id, run.root, { ...options, yours: latest.yours });
  assert.ok(out.ok);
  assert.deepEqual(out.files.map((f) => f.path), [a.prefix + "/file.txt", ...conflicts]);
  assert.deepEqual(current(), ["from " + a.prefix, "mine", "from " + c.prefix]);
  assert.deepEqual(refs(), before);
});

test("set apply checks the combined result first and refuses changes while checking", { skip: !hasGit }, async (t) => {
  const { sets, run, set, archive } = await editedSet(t);
  const [a, b, c] = set.members;
  const read = (/** @type {string} */ root) => set.members.map((m) => readFileSync(join(root, m.prefix, "file.txt"), "utf8"));
  const original = read(run.root);
  writeFileSync(join(b.repo, "local.txt"), "dirty");
  for (const stop of [true, false]) {
    let checked = false;
    const out = await sets.applyWorker(set, "builder", run.id, run.root, {
      check: async (open) => {
        const proposed = await open("after");
        const prior = await open("before");
        assert.deepEqual(read(proposed), set.members.map((m) => "from " + m.prefix));
        assert.deepEqual(read(prior), original);
        assert.deepEqual(read(run.root), original);
        assert.equal(readFileSync(join(proposed, b.prefix, "local.txt"), "utf8"), "dirty");
        writeFileSync(join(proposed, a.prefix, "build.log"), "test output");
        if (!stop) writeFileSync(join(c.repo, "other.txt"), "editor");
        checked = true;
        return !stop;
      },
    });
    assert.equal(checked, true);
    assert.ok(!out.ok);
    assert.match(out.conflicts[0].why, stop ? /check/i : /changed/i);
    assert.deepEqual(read(run.root), original);
    assert.equal(existsSync(join(a.repo, "build.log")), false);
    assert.equal(archive.worktreeSets().length, 2);
  }
  assert.equal(readFileSync(join(c.repo, "other.txt"), "utf8"), "editor");
});

test("set apply recovers after a process exit and retries only the unresolved files", { skip: !hasGit }, async (t) => {
  const { parent, archive, key, config, run, set, deps } = await editedSet(t);
  const script = join(parent, "apply.mjs");
  writeFileSync(script, `
    import { Archive } from ${JSON.stringify(new URL("../src/services/memory/archive.js", import.meta.url).href)};
    import { createWorktreeSets } from ${JSON.stringify(new URL("../src/app/worktree-sets.js", import.meta.url).href)};
    const archive = new Archive({ file: ${JSON.stringify(join(parent, "archive.db"))}, key: Buffer.from("${key.toString("hex")}", "hex") });
    const save = archive.keepWorktreeSet.bind(archive);
    archive.keepWorktreeSet = (state, resources) => {
      save(state, resources);
      if (state.edit?.started === 3) process.exit(73);
    };
    const sets = createWorktreeSets({ memory: { archive }, config: { get: () => (${JSON.stringify(config.get())}) }, inUse: () => null });
    await sets.applyWorker(${JSON.stringify(set)}, "builder", ${JSON.stringify(run.id)}, ${JSON.stringify(run.root)});
  `);
  const child = spawnSync(NODE, [script], { encoding: "utf8", windowsHide: true, timeout: 30000 });
  assert.equal(child.status, 73, child.stderr || String(child.error));
  const paths = set.members.map((m) => join(m.repo, "file.txt"));
  const read = () => paths.map((p) => readFileSync(p, "utf8"));
  const [a, b] = set.members.map((m) => "from " + m.prefix);
  assert.deepEqual(read(), [a, b, "shared"]);
  assert.deepEqual(archive.interruptedWorktreeSets(), [run.id]);
  const kept = archive.db.prepare("SELECT original FROM worktree_edits WHERE set_id = ?").all(run.id).map((r) => Buffer.from(/** @type {Uint8Array} */ (r.original)));
  assert.equal(kept.length, 3);
  for (const was of ["client", "server", "shared"]) assert.ok(!kept.some((k) => k.includes(was)), `${was} is sealed at rest`);
  writeFileSync(paths[0], "later");
  const same = "from " + set.members[2].prefix;
  writeFileSync(paths[2], same);
  const resumed = createWorktreeSets(deps);
  await assert.rejects(resumed.recover(run.id), /client\/file.txt/);
  assert.deepEqual(read(), ["later", "server", same]);
  assert.match(resumed.read(run.id).error, /client-2\/file.txt/);
  assert.equal(resumed.read(run.id).phase, "applying");
  assert.deepEqual(archive.interruptedWorktreeSets(), []);
  writeFileSync(paths[0], "client");
  writeFileSync(paths[1], b);
  writeFileSync(paths[2], "shared");
  const [pending] = (await resumed.list({ cwd: run.home })).sets;
  assert.equal(pending.action, "recover");
  await resumed.manage({ cwd: run.home, id: run.id, version: pending.version, action: "recover" });
  assert.deepEqual(read(), ["client", b, "shared"]);
  assert.equal(resumed.read(run.id).phase, "ready");
  assert.deepEqual(archive.worktreeEdits(run.id, 3), []);
});

test("an apply's originals read back as kept, sealed or kept plain by an earlier build", () => {
  const archive = new Archive({ file: ":memory:", key: randomBytes(32) });
  try {
    const was = Buffer.from("as it was");
    for (const id of ["now", "earlier"]) archive.keepWorktreeSet({ id, version: 0, phase: "applying" }, []);
    archive.keepWorktreeEdits("now", [{ path: "a/file.txt", before: was }, { path: "a/new.txt", before: null }]);
    assert.deepEqual(archive.worktreeEdits("now", 2), [{ path: "a/new.txt", before: null }, { path: "a/file.txt", before: was }]);
    archive.db.prepare("INSERT INTO worktree_edits (set_id, n, detail, original) VALUES (?, 0, ?, ?)").run("earlier", JSON.stringify({ path: "a/file.txt" }), was);
    assert.deepEqual(archive.worktreeEdits("earlier", 1), [{ path: "a/file.txt", before: was }]);
  } finally { archive.close(); }
});

test("set apply rechecks the destination after recording intent and leaves an intervening edit alone", { skip: !hasGit }, async (t) => {
  const { sets, archive, run, set } = await editedSet(t);
  const [a, b, c] = set.members.map((m) => join(m.repo, "file.txt"));
  const save = archive.keepWorktreeSet.bind(archive);
  archive.keepWorktreeSet = (state, resources) => {
    save(state, resources);
    if (state.id === run.id && sets.read(run.id).edit?.started === 2) {
      archive.keepWorktreeSet = save;
      writeFileSync(b, "editor");
    }
  };
  const result = await sets.applyWorker(set, "builder", run.id, run.root);
  assert.ok(!result.ok);
  assert.equal(result.conflicts[0].path, set.members[1].prefix + "/file.txt");
  assert.equal(result.stuck, undefined);
  assert.deepEqual([a, b, c].map((p) => readFileSync(p, "utf8")), ["client", "editor", "shared"]);
  assert.equal(sets.read(run.id).phase, "ready");
});

test("set apply checks a move and a deletion in different repositories without touching the index", { skip: !hasGit }, async (t) => {
  const { sets, run, set } = await editedSet(t);
  const [a, b, c] = set.members;
  renameSync(join(a.dest, "file.txt"), join(a.dest, "renamed.txt"));
  unlinkSync(join(b.dest, "file.txt"));
  const next = await sets.captureWorker(set, "builder", run.id);
  const index = () => set.members.map((m) => git(m.repo, "write-tree"));
  const original = index();
  const check = (/** @type {string} */ root) => {
    assert.equal(existsSync(join(root, a.prefix, "file.txt")), false);
    assert.equal(existsSync(join(root, b.prefix, "file.txt")), false);
    assert.equal(readFileSync(join(root, a.prefix, "renamed.txt"), "utf8"), "from " + a.prefix);
    assert.equal(readFileSync(join(root, c.prefix, "file.txt"), "utf8"), "from " + c.prefix);
  };
  const result = await sets.applyWorker(next.set, "builder", run.id, run.root, {
    check: async (open) => {
      check(await open("after"));
      assert.equal(readFileSync(join(a.repo, "file.txt"), "utf8"), "client");
      return true;
    },
  });
  assert.ok(result.ok);
  check(run.root);
  assert.deepEqual(index(), original);
});

test("set apply refuses a green check that rewrote the proposed source", { skip: !hasGit }, async (t) => {
  const { sets, run, set } = await editedSet(t);
  const [a, b] = set.members;
  const out = await sets.applyWorker(set, "builder", run.id, run.root, {
    check: async (open) => {
      writeFileSync(join(await open("after"), b.prefix, "file.txt"), "formatter output");
      return true;
    },
  });
  assert.ok(!out.ok);
  assert.match(out.conflicts[0].why, /changed/i);
  assert.equal(readFileSync(join(a.repo, "file.txt"), "utf8"), "client");
  assert.equal(readFileSync(join(b.repo, "file.txt"), "utf8"), "server");
});

test("sync rolls the copies back when storing the worker report fails", { skip: !hasGit }, async (t) => {
  const { run, set, sets } = await editedSet(t);
  for (const m of set.members) writeFileSync(join(m.repo, "new.txt"), "input");
  await assert.rejects(sets.rebaseWorker(set, "builder", run.id, run.root, true, () => {
    for (const m of set.members) assert.equal(readFileSync(join(m.dest, "new.txt"), "utf8"), "input");
    throw new Error("cannot save report");
  }), /cannot save report/);
  for (const m of set.members) {
    assert.equal(existsSync(join(m.dest, "new.txt")), false);
    assert.equal(readFileSync(join(m.dest, "file.txt"), "utf8"), "from " + m.prefix);
    assert.equal(readFileSync(join(m.repo, "new.txt"), "utf8"), "input");
  }
  assert.equal(sets.read(set.id).phase, "ready");
});

test("builders in one launch batch start from the same files in every repository", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "feature" }), "chat");
  openBatch(run.id);
  t.after(() => endBatch(run.id));
  for (const m of run.members) writeFileSync(join(m.dest, "new.txt"), "first");
  const a = await sets.worker(run.id, run.root, "builder-a", null, run.id);
  for (const m of run.members) writeFileSync(join(m.dest, "new.txt"), "later");
  const b = await sets.worker(run.id, run.root, "builder-b", null, run.id);
  for (const m of b.set.members) assert.equal(readFileSync(join(m.dest, "new.txt"), "utf8"), "first");
  assert.equal(a.base, b.base);
});

test("concurrent children of one set get separate branches and snapshots", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "parent" }), "chat");
  const both = await Promise.allSettled(["a", "b"].map((owner) => sets.derive(run.id, run.root, "thread/same", { owner })));
  const names = both.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value.branch;
  });
  assert.deepEqual(names.sort(), ["thread/same", "thread/same-2"]);
});

test("an archived child allows archiving its parent and restores its sources first", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const root = await sets.create(await sets.plan(await f.freeze(), { name: "parent" }), "chat");
  const child = await sets.derive(root.id, root.root, "thread/helper", { owner: "thread" });
  const leaf = await sets.derive(child.id, child.root, "fork", { owner: "file-chat" });
  /** @param {string} id @param {string} action */
  const act = (id, action) => sets.manage({ cwd: f.home, id, version: sets.read(id).version, action });
  await assert.rejects(act(root.id, "archive"), /thread\/helper/);
  assert.deepEqual((await sets.list({ cwd: f.outside })).sets, []);
  await assert.rejects(sets.manage({ cwd: f.outside, id: leaf.id, version: leaf.version, action: "archive" }), /No such/);
  const path = join(leaf.members[0].dest, "file.txt");
  writeFileSync(path, "commit on fork");
  git(leaf.members[0].dest, "commit", "-qam", "new work");
  await act(leaf.id, "archive");
  await act(child.id, "archive");
  await assert.rejects(sets.discard(root.id), /thread\/helper/);
  await act(root.id, "archive");
  const again = createWorktreeSets(f.deps);
  const { sets: rows } = await again.list({ cwd: f.home, details: true });
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.action === "restore"));
  await again.restore(leaf.id);
  assert.equal(readFileSync(path, "utf8"), "commit on fork");
  assert.equal((await again.ready(root.id, root.root)).branch, "parent");
  assert.equal((await again.ready(child.id, child.root)).branch, "thread/helper");
});

test("nested independent repositories get non-overlapping copies", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const tool = repo(join(f.client, "tools", "build"), "build");
  const projects = createProjectRepositories({ config: f.config, memory: { archive: f.archive } });
  const { revision } = await projects.read(f.home);
  const sel = await projects.save({ cwd: f.home, revision, folders: [f.client, tool] });
  const frozen = await projects.freeze(f.home, sel.revision, sel.members.map((m) => m.id));
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(frozen, { name: "tools" }), "chat");
  const [outer, inner] = run.members;
  assert.equal(existsSync(join(outer.dest, "tools", "build")), false);
  assert.equal(readFileSync(join(inner.dest, "file.txt"), "utf8"), "build");
  const folders = worktreeFolders(f.archive, run.id, run.root);
  assert.deepEqual(folders.servers([{ name: "build", cwd: tool }], assert.fail), [{ name: "build", cwd: inner.dest }]);
  await sets.discard(run.id);
  assert.equal(readFileSync(join(tool, "file.txt"), "utf8"), "build");
});

test("an occupied destination and a chat at work both stop removal, even after a restart", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  let busy = false;
  const sets = createWorktreeSets({ ...f.deps, inUse: () => busy ? "another chat is working here" : null });
  const p = await sets.plan(await f.freeze(), { name: "occupied" });
  mkdirSync(p.root);
  writeFileSync(join(p.root, "mine"), "here");
  await assert.rejects(sets.create(p, "owner"), /EEXIST/);
  assert.equal(readFileSync(join(p.root, "mine"), "utf8"), "here");
  assert.deepEqual(f.archive.worktreeSets(), []);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "busy" }), "chat");
  busy = true;
  await assert.rejects(sets.discard(run.id), /working/);
  assert.equal(sets.read(run.id).phase, "ready");
  run.phase = "archiving";
  f.archive.keepWorktreeSet(run);
  await assert.rejects(sets.recover(run.id), /working/);
  assert.ok(run.members.every((m) => existsSync(m.dest)));
  busy = false;
  await sets.recover(run.id);
  assert.equal(sets.read(run.id).phase, "archived");
});

test("cancellation at each write boundary drains acquisitions and releases only the new set", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const plan = await sets.plan(await f.freeze(), { name: "stopped" });
  const save = f.archive.keepWorktreeSet.bind(f.archive);
  for (const stage of ["reserved", "root", "held", "record", "checkedOut"]) {
    const abort = new AbortController();
    f.archive.keepWorktreeSet = (state, resources) => {
      save(state, resources);
      const run = /** @type {import("../src/adapters/git/worktree-set.js").WorktreeSet} */ (state);
      if (run.phase === "creating" && (stage === "reserved" || (stage === "root" && run.rootId) ||
          run.members.some((m) => stage === "held" ? m.held : stage === "record" ? m.record : stage === "checkedOut" && m.checkedOut))) abort.abort();
    };
    await assert.rejects(sets.create(plan, "chat", { signal: abort.signal }), /abort/i);
    assert.deepEqual(f.archive.worktreeSets(), [], stage);
    assert.equal(existsSync(plan.root), false, stage);
    for (const m of plan.members) {
      assert.equal(git(m.folder, "branch", "--list", "stopped"), "", stage);
      assert.equal(git(m.folder, "for-each-ref", "--format=%(refname)", "refs/filament/sets"), "", stage);
    }
  }
});

test("LFS files smudge for a branch and stay pointers for detached builders", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  /** @type {string[]} */
  const made = [];
  const lfs = fakeLfs(made);
  t.after(() => removeDirs(...made));
  useFakeLfs(f.client, lfs);
  writeFileSync(join(f.client, ".gitattributes"), "*.bin filter=lfs -text\n");
  writeFileSync(join(f.client, "level.bin"), "asset");
  git(f.client, "add", ".");
  git(f.client, "commit", "-qm", "asset");
  const sets = createWorktreeSets(f.deps);
  const branch = await sets.create(await sets.plan(await f.freeze(), { name: "lfs" }), "chat");
  assert.equal(readFileSync(join(branch.members[0].dest, "level.bin"), "utf8"), "asset");
  await sets.discard(branch.id);
  lfs.forget();
  const worker = await sets.create(await sets.plan(await f.freeze(), { name: "lfs", detached: true }), "worker");
  assert.match(readFileSync(join(worker.members[0].dest, "level.bin"), "utf8"), /^version https:\/\/git-lfs/);
  assert.deepEqual(lfs.smudged(), []);
  await sets.discard(worker.id);
});

test("archive refuses hidden index edits, foreign locks and ignored files before removing any member", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "protect" }), "chat");
  const [a, b] = run.members;
  writeFileSync(join(a.dest, ".gitignore"), "*.local\n");
  git(a.dest, "add", ".gitignore");
  git(a.dest, "commit", "-qm", "ignored");
  await assert.rejects(sets.discard(run.id), /new commits/);
  const ignored = join(a.dest, "unsaved.local");
  writeFileSync(ignored, "keep");
  await assert.rejects(sets.archive(run.id), /ignored/);
  unlinkSync(ignored);
  git(b.dest, "update-index", "--assume-unchanged", "file.txt");
  writeFileSync(join(b.dest, "file.txt"), "hidden");
  assert.equal(git(b.dest, "status", "--porcelain"), "");
  await assert.rejects(sets.archive(run.id), /index|hidden/);
  assert.equal(readFileSync(join(b.dest, "file.txt"), "utf8"), "hidden");
  git(b.dest, "update-index", "--no-assume-unchanged", "file.txt");
  writeFileSync(join(b.dest, "file.txt"), "server");
  git(a.folder, "worktree", "unlock", a.dest);
  git(a.folder, "worktree", "lock", "--reason", "someone else", a.dest);
  await assert.rejects(sets.archive(run.id), /ownership/);
  assert.ok(run.members.every((m) => existsSync(m.dest)));
});

test("a second process can recover a Git record made just before the creator exited", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const frozen = await f.freeze();
  const plan = await planWorktreeSet({ ...frozen, members: [frozen.members[0]] }, { name: "interrupted" });
  const db = join(f.parent, "interrupted.db");
  const script = join(f.parent, "start.mjs");
  writeFileSync(script, `
    import { Archive } from ${JSON.stringify(new URL("../src/services/memory/archive.js", import.meta.url).href)};
    import { createWorktreeSets } from ${JSON.stringify(new URL("../src/app/worktree-sets.js", import.meta.url).href)};
    const archive = new Archive({ file: ${JSON.stringify(db)} });
    const save = archive.keepWorktreeSet.bind(archive);
    archive.keepWorktreeSet = (run, resources) => {
      if (run.members[0].record) process.exit(73);
      save(run, resources);
    };
    const sets = createWorktreeSets({ memory: { archive }, config: { get: () => (${JSON.stringify(f.config.get())}) }, inUse: () => null });
    await sets.create(${JSON.stringify(plan)}, "interrupted");
  `);
  const child = spawnSync(NODE, [script], { encoding: "utf8", windowsHide: true, timeout: 30000 });
  assert.equal(child.status, 73, child.stderr || String(child.error));
  const archive = new Archive({ file: db });
  t.after(() => archive.close());
  const [saved] = archive.worktreeSets();
  assert.equal(saved.phase, "creating");
  assert.equal(saved.members[0].record, "");
  assert.ok(existsSync(join(plan.members[0].dest, ".git")));
  const sets = createWorktreeSets({ ...f.deps, memory: { archive } });
  await sets.recover(saved.id);
  assert.equal(existsSync(plan.root), false);
  assert.equal(git(f.client, "branch", "--list", "interrupted"), "");
  assert.deepEqual(archive.worktreeSets(), []);
});

/** @param {Archive} archive @param {(run: import("../src/adapters/git/worktree-set.js").WorktreeSet) => void} at */
function afterSave(archive, at) {
  const save = archive.keepWorktreeSet.bind(archive);
  archive.keepWorktreeSet = (state, resources) => {
    save(state, resources);
    at(/** @type {import("../src/adapters/git/worktree-set.js").WorktreeSet} */ (state));
  };
}

test("losing a branch's creation entry allows archive and restore but never discard", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "long-lived" }), "chat");
  const ref = "refs/heads/long-lived";
  git(f.client, "reflog", "expire", "--expire=now", ref);
  assert.equal(git(f.client, "reflog", "show", ref), "");
  git(f.client, "reflog", "exists", ref);
  await assert.rejects(sets.discard(run.id), /verify who created/);
  assert.ok(run.members.every((m) => existsSync(m.dest)));
  git(f.outside, "reflog", "expire", "--expire=now", ref);
  git(run.members[2].dest, "commit", "--allow-empty", "-qm", "later work");
  const tip = git(f.outside, "rev-parse", ref);
  await sets.archive(run.id);
  git(f.server, "reflog", "expire", "--expire=now", ref);
  const again = createWorktreeSets(f.deps);
  const status = await again.list({ cwd: f.home, details: true });
  assert.equal(status.sets[0].action, "restore");
  await again.restore(run.id);
  assert.equal(git(run.members[2].dest, "rev-parse", "HEAD"), tip);
  await again.archive(run.id);
  git(f.client, "update-ref", "-d", "refs/filament/sets/" + run.id + "/" + run.members[0].id);
  await assert.rejects(again.restore(run.id), /saved base/);
});

test("restore rejects a replacement branch even when its commit matches", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "same" }), "chat");
  await sets.archive(run.id);
  git(f.client, "branch", "-d", "same");
  git(f.client, "branch", "same");
  await assert.rejects(sets.restore(run.id), /branch/);
  assert.equal(git(f.client, "rev-parse", "same"), run.members[0].head);
  assert.equal(existsSync(run.root), false);
  git(f.client, "branch", "-d", "same");
  git(f.client, "-c", "core.logAllRefUpdates=false", "branch", "same");
  assert.equal(git(f.client, "rev-parse", "same"), run.members[0].head);
  await assert.rejects(sets.restore(run.id), /branch/);
  assert.equal(existsSync(run.root), false);
});

test("a grant revoked at the root checkpoint stops writes to the external member", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  let roots = [f.parent];
  const sets = createWorktreeSets({ ...f.deps, config: { get: () => ({ agentLoop: { roots } }) } });
  const p = await sets.plan(await f.freeze(), { name: "policy" });
  afterSave(f.archive, (run) => {
    if (run.phase === "creating" && run.rootId) roots = [f.home, p.root];
  });
  await assert.rejects(sets.create(p, "chat"), /roots/);
  assert.equal(git(f.outside, "branch", "--list", "policy"), "");
  roots = [f.parent];
  for (const run of f.archive.worktreeSets()) await sets.recover(run.id);
});

test("a swapped checkout cannot overwrite the index of another worktree", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const p = await sets.plan(await f.freeze(), { name: "swap" });
  writeFileSync(join(f.client, "file.txt"), "my edit");
  git(f.client, "add", "file.txt");
  const before = git(f.client, "write-tree");
  let swapped = false;
  afterSave(f.archive, (run) => {
    const m = run.members[0];
    if (!swapped && m.record) {
      swapped = true;
      renameSync(m.dest, m.dest + "-old");
      symlinkSync(f.client, m.dest, process.platform === "win32" ? "junction" : "dir");
    }
  });
  await assert.rejects(sets.create(p, "chat"));
  assert.ok(swapped);
  assert.equal(git(f.client, "write-tree"), before);
  assert.equal(readFileSync(join(f.client, "file.txt"), "utf8"), "my edit");
});

test("a late ignored file survives the removal checkpoint", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  writeFileSync(join(f.client, ".gitignore"), "*.local\n");
  git(f.client, "add", ".gitignore");
  git(f.client, "commit", "-qm", "ignored");
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "late" }), "chat");
  const path = join(run.members[0].dest, "unsaved.local");
  let written = false;
  afterSave(f.archive, (r) => {
    if (r.members[0].removing && !written) {
      writeFileSync(path, "mine");
      written = true;
    }
  });
  await assert.rejects(sets.discard(run.id), /ignored/);
  assert.equal(readFileSync(path, "utf8"), "mine");
  unlinkSync(path);
  await sets.recover(run.id);
  assert.equal(existsSync(run.root), false);
});

test("verify every member before handing out paths, including a checkout changed during setup", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const plan = await sets.plan(await f.freeze(), { name: "unready" });
  let changed = false;
  afterSave(f.archive, (r) => {
    const m = r.members[0];
    if (!changed && m.checkedOut) {
      changed = true;
      git(m.folder, "worktree", "unlock", m.dest);
    }
  });
  await assert.rejects(sets.create(plan, "owner"), /ownership/);
  const [saved] = f.archive.worktreeSets();
  assert.equal(saved.phase, "discarding");
  assert.ok(existsSync(plan.members[0].dest));
  assert.equal(existsSync(plan.members[1].dest), false);
});

test("recover after an interruption between moving a checkout and saving its new location", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "moved" }), "chat");
  const [m] = run.members;
  run.phase = "archiving";
  m.removing = true;
  f.archive.keepWorktreeSet(run);
  git(m.folder, "worktree", "unlock", m.dest);
  const parked = join(run.root, ".filament-removing-" + m.id);
  git(m.folder, "worktree", "move", m.dest, parked);
  const extra = join(parked, "mine");
  writeFileSync(extra, "late");
  await assert.rejects(sets.recover(run.id), /changes/);
  assert.equal(readFileSync(extra, "utf8"), "late");
  assert.equal(sets.read(run.id).members[0].parked, true);
  unlinkSync(extra);
  await sets.recover(run.id);
  assert.equal(sets.read(run.id).phase, "archived");
  assert.equal(existsSync(run.root), false);
});

test("recovery keeps edits made after Git dropped the record and refuses a replacement record", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const frozen = await f.freeze();
  const run = await sets.create(await sets.plan({ ...frozen, members: [frozen.members[0]] }, { name: "interrupt" }), "chat");
  run.phase = "archiving";
  const [m] = run.members;
  m.removing = m.parked = true;
  const parked = join(run.root, ".filament-removing-" + m.id);
  const pending = join(run.root, ".filament-deleting-" + m.id);
  git(m.folder, "worktree", "unlock", m.dest);
  git(m.folder, "worktree", "move", m.dest, parked);
  const record = git(parked, "rev-parse", "--absolute-git-dir");
  renameSync(parked, pending);
  f.archive.keepWorktreeSet(run);
  renameSync(record, join(f.parent, "saved"));
  git(m.folder, "worktree", "add", "--detach", "-q", parked);
  renameSync(parked, join(f.parent, "replacement"));
  await assert.rejects(sets.recover(run.id), /record|ownership|ENOENT/);
  assert.ok(existsSync(pending) && !existsSync(parked));
  git(m.folder, "worktree", "remove", parked);
  const file = join(pending, "file.txt");
  writeFileSync(file, "my edit");
  await assert.rejects(sets.recover(run.id), /changes/);
  assert.equal(readFileSync(file, "utf8"), "my edit");
  writeFileSync(file, "client");
  writeFileSync(join(pending, "late"), "untracked");
  await assert.rejects(sets.recover(run.id), /changes/);
  assert.equal(readFileSync(join(pending, "late"), "utf8"), "untracked");
  unlinkSync(join(pending, "late"));
  await sets.recover(run.id);
  assert.equal(sets.read(run.id).phase, "archived");
});

test("recover detached checkouts before and after Git forgets them, refusing a substitute", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const sets = createWorktreeSets(f.deps);
  const run = await sets.create(await sets.plan(await f.freeze(), { name: "detach" }), "chat");
  run.phase = "archiving";
  const [a, b, c] = run.members;
  const detached = (/** @type {typeof a} */ m) => join(run.root, ".filament-deleting-" + m.id);
  for (const m of run.members) {
    m.removing = m.parked = true;
    git(m.folder, "worktree", "unlock", m.dest);
    const parked = join(run.root, ".filament-removing-" + m.id);
    git(m.folder, "worktree", "move", m.dest, parked);
    renameSync(parked, detached(m));
    if (m !== a) git(m.folder, "worktree", "remove", parked);
  }
  const real = join(f.parent, "held");
  renameSync(detached(c), real);
  mkdirSync(detached(c));
  writeFileSync(join(detached(c), "mine"), "keep");
  f.archive.keepWorktreeSet(run);
  const restart = createWorktreeSets(f.deps);
  await assert.rejects(restart.recover(run.id), /folder changed/);
  assert.equal(readFileSync(join(detached(c), "mine"), "utf8"), "keep");
  assert.ok(!existsSync(detached(a)) && !existsSync(detached(b)));
  renameSync(detached(c), join(f.parent, "kept"));
  renameSync(real, detached(c));
  await restart.recover(run.id);
  assert.equal(restart.read(run.id).phase, "archived");
  assert.equal(existsSync(run.root), false);
});

test("starting Filament settles interrupted sets but leaves active and occupied checkouts alone", { skip: !hasGit }, async (t) => {
  const { startApp } = await import("./helpers/app.js");
  const f = await fixture(t);
  const configure = (/** @type {any} */ cfg) => { cfg.agentLoop.roots = [f.parent]; };
  const first = await startApp({ memory: true, keep: true, configure });
  const { dataDir } = first;
  t.after(() => removeDirs(dataDir));
  await first.stop();
  const db = join(dataDir, "mem", "archive.db");
  const archive = new Archive({ file: db });
  const sets = createWorktreeSets({ ...f.deps, memory: { archive } });
  const frozen = await f.freeze();
  const one = { ...frozen, members: [frozen.members[0]] };
  /** @param {string} name */
  const make = async (name) => sets.create(await sets.plan(one, { name }), name);
  const interrupted = await make("interrupted");
  const blocked = await make("blocked");
  const active = await make("active");
  try {
    interrupted.phase = "creating";
    blocked.phase = "archiving";
    archive.keepWorktreeSet(interrupted);
    archive.keepWorktreeSet(blocked);
    archive.ensureProject(blocked.members[0].dest, { name: "using this folder" });
  } finally { archive.close(); }
  const second = await startApp({ memory: true, keep: true, dataDir, configure });
  try {
    assert.equal((await second.api("/api/git/repositories?cwd=" + encodeURIComponent(f.home))).status, 200);
  } finally { await second.stop(); }
  const reopened = new Archive({ file: db });
  try {
    assert.deepEqual(reopened.worktreeSets(interrupted.id), []);
    assert.equal(existsSync(interrupted.root), false);
    assert.match(reopened.worktreeSets(blocked.id)[0].error, /project/);
    assert.equal(reopened.worktreeSets(active.id)[0].phase, "ready");
    for (const run of [blocked, active]) assert.equal(readFileSync(join(run.members[0].dest, "file.txt"), "utf8"), "client");
  } finally { reopened.close(); }
});

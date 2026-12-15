// @ts-check
// Link targets are outside the folder being removed but always inside this test's private root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire, syncBuiltinESMExports } from "node:module";
import fs, { renameSync } from "node:fs";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPlugins } from "../src/app/plugins.js";
import { createSkillStore } from "../src/app/skill-store.js";
import { createSkillLibrary } from "../src/app/skill-library.js";
import { pruneAgyHooks } from "../src/adapters/agents/acp/agy-hooks.js";
import { checkProgram } from "../src/adapters/agents/vet/check.js";
import { createProjectRepositories } from "../src/app/project-repositories.js";
import { createWorktreeSets } from "../src/app/worktree-sets.js";
import { Archive } from "../src/services/memory/archive.js";
import { gitFaultsHere } from "./helpers/git-fault.js";
import { removeEmptyDirSync, removeFileSync, removeTree, removeTreeSync } from "../src/files/remove-tree.js";
import { copyTreeSync } from "../src/files/copy-tree.js";
import { holdFiles } from "./helpers/held-files.js";
import { clearUpdates, fetchInstaller } from "../desktop/lib/updates.js";
import { createSpaceFiles } from "../src/services/space-files.js";

const win = process.platform === "win32";

// Run just the disposable link fixtures in Electron. The regular suite also exercises them on system Node.
if (win && !process.versions.electron) test("tree operations under the desktop runtime", () => {
  const electron = /** @type {string} */ (createRequire(import.meta.url)("electron"));
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  delete env.NODE_TEST_CONTEXT;
  for (const args of [
    ["test/tree-links.test.js"],
    ["--test-name-pattern=an update refuses a linked version folder|a version removed takes a junction", "test/server-update.test.js"],
  ]) {
    const r = spawnSync(electron, ["--test", "--test-reporter=spec", ...args], { env, windowsHide: true, encoding: "utf8", timeout: 180_000 });
    if (r.error) throw r.error;
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
});

/** @param {import("node:test").TestContext} t */
function fixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-tree-")));
  t.after(() => removeTree(root, { tries: 5, delayMs: 100 }));
  const target = join(root, "outside");
  const file = join(target, "keep");
  mkdirSync(target);
  writeFileSync(file, "original");
  const kept = () => assert.equal(readFileSync(file, "utf8"), "original");
  /** @param {string} path */
  const link = path => {
    mkdirSync(join(path, ".."), { recursive: true });
    symlinkSync(target, path, win ? "junction" : "dir");
  };
  return { root, link, kept };
}

for (const kind of /** @type {const} */ (["junction", "dir", "file"])) {
  if (kind === "junction" && !win) continue;
  for (const where of ["root", "outside", "inside", "broken"]) {
    test(`${kind} link ${where} with both removals and both copy policies`, async t => {
      const { root, kept } = fixture(t);
      for (const remove of [removeTree, removeTreeSync]) {
        const parent = join(root, "tree");
        const link = join(parent, "link");
        const source = where === "root" ? link : parent;
        const target = join(root, where === "inside" ? "tree/target" : where === "broken" ? "missing" : "outside");
        mkdirSync(parent);
        if (where === "inside") {
          mkdirSync(target);
          writeFileSync(join(target, "keep"), "original");
        }
        symlinkSync(kind === "file" ? join(target, "keep") : target, link, kind);
        for (const links of /** @type {const} */ (["skip", "keep"])) {
          const out = join(root, links);
          copyTreeSync(source, out, { links });
          const copy = where === "root" ? out : join(out, "link");
          const copied = lstatSync(copy, { throwIfNoEntry: false });
          if (links === "skip") assert.equal(copied, undefined);
          else {
            assert.ok(copied?.isSymbolicLink(), "copied as a link");
            assert.equal(readlinkSync(copy), readlinkSync(link));
          }
          if (where === "inside") assert.equal(readFileSync(join(out, "target", "keep"), "utf8"), "original");
          await remove(out);
          kept();
        }
        await remove(source);
        assert.equal(lstatSync(source, { throwIfNoEntry: false }), undefined);
        await remove(source);
        if (where === "root") rmdirSync(parent);
        kept();
      }
    });
  }
}

test("the sync and async removals can each remove a read-only file", async t => {
  const { root } = fixture(t);
  for (const remove of [removeTree, removeTreeSync]) {
    const dir = join(root, "readonly");
    mkdirSync(dir);
    const file = join(dir, "pack");
    writeFileSync(file, "read only");
    chmodSync(file, 0o444);
    await remove(dir);
    assert.ok(!existsSync(dir));
  }
});

test("a backup keeps a dangling folder link usable after its target returns", { skip: !win }, (t) => {
  const { root } = fixture(t);
  const target = join(root, "later");
  const link = join(root, "old");
  const dest = join(root, "new");
  symlinkSync(target, link, "junction");
  copyTreeSync(link, dest, { links: "keep" });
  mkdirSync(target);
  writeFileSync(join(target, "keep"), "restored");
  assert.deepEqual(readdirSync(dest), ["keep"]);
  assert.equal(readFileSync(join(dest, "keep"), "utf8"), "restored");
});

test("a backup preserves both kinds of broken Windows link in one folder", { skip: !win }, (t) => {
  const { root } = fixture(t);
  const target = join(root, "missing");
  const dir = join(root, "links");
  const dest = join(root, "copied");
  mkdirSync(dir);
  symlinkSync(target, join(dir, "dir & café"), "junction");
  symlinkSync(join(target, "file"), join(dir, "file"), "file");
  copyTreeSync(dir, dest, { links: "keep" });
  mkdirSync(target);
  writeFileSync(join(target, "file"), "restored");
  assert.deepEqual(readdirSync(join(dest, "dir & café")), ["file"]);
  assert.equal(readFileSync(join(dest, "file"), "utf8"), "restored");
});

test("a copy never writes through a destination link or into itself", (t) => {
  const { root, link, kept } = fixture(t);
  const from = join(root, "tree");
  mkdirSync(from);
  writeFileSync(join(from, "keep"), "copy");
  const dest = join(root, "dest");
  link(dest);
  mkdirSync(join(root, "outside", "nested"));
  for (const path of [dest, join(dest, "child"), join(dest, "nested", "new"), join(from, "child")]) {
    assert.throws(() => copyTreeSync(from, path, { links: "skip" }), /destination/);
    kept();
  }
});

test("macOS system temp paths reach the same directory through /private", { skip: process.platform !== "darwin" }, async (t) => {
  const { root } = fixture(t);
  const dest = mkdtempSync("/tmp/filament-copy-");
  t.after(() => removeTree(dest));
  copyTreeSync(join(root, "outside"), dest, { links: "skip" });
  assert.equal(readFileSync(join(dest, "keep"), "utf8"), "original");
});

test("a link above the tree cannot redirect either removal or a copy", async (t) => {
  const { root, link, kept } = fixture(t);
  const alias = join(root, "alias");
  link(alias);
  const nested = join(alias, "keep");
  await assert.rejects(removeTree(nested), /link/);
  assert.throws(() => removeTreeSync(nested), /link/);
  assert.throws(() => copyTreeSync(nested, join(root, "out"), { links: "inside" }), /link/);
  kept();
});

test("a directory replaced by a link during enumeration cannot redirect queued deletions", async (t) => {
  const { root, link, kept } = fixture(t);
  const tree = join(root, "tree");
  mkdirSync(tree);
  writeFileSync(join(tree, "keep"), "old");
  const read = fs.promises.readdir;
  fs.promises.readdir = /** @type {typeof read} */ (async (path) => {
    const names = await read(path);
    if (path === tree) {
      renameSync(tree, join(root, "moved"));
      link(tree);
    }
    return names;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(removeTree(tree), /link/);
    kept();
  } finally {
    fs.promises.readdir = read;
    syncBuiltinESMExports();
  }
});

test("file and empty-folder cleanup cannot erase a populated directory", (t) => {
  const { root } = fixture(t);
  const dir = join(root, "folder");
  const file = join(dir, "new");
  mkdirSync(dir);
  writeFileSync(file, "keep");
  assert.throws(() => removeFileSync(dir));
  assert.throws(() => removeEmptyDirSync(dir));
  assert.equal(readFileSync(file, "utf8"), "keep");
  removeFileSync(file);
  removeFileSync(file);
  removeEmptyDirSync(dir);
  assert.ok(!existsSync(dir));
});

test("a held file fails a synchronous removal without sleeping", { skip: !win }, async (t) => {
  const { root, kept } = fixture(t);
  const dir = join(root, "held");
  const file = join(dir, "open");
  mkdirSync(dir);
  writeFileSync(file, "held");
  const release = await holdFiles([file]);
  try {
    for (const run of [() => removeTreeSync(dir), () => removeFileSync(file)]) {
      const start = performance.now();
      assert.throws(run, { code: /^(EPERM|EACCES|EBUSY)$/ });
      const elapsed = performance.now() - start;
      t.diagnostic(`held file took ${elapsed.toFixed(2)} ms`);
      assert.ok(elapsed < 20);
    }
    assert.ok(existsSync(file));
  } finally {
    await release();
  }
  removeTreeSync(dir);
  kept();
});

test("a sweep never opens a linked update or Space folder", async (t) => {
  const { root, link, kept } = fixture(t);
  const dir = join(root, "linked");
  link(dir);
  clearUpdates(dir);
  kept();
  const update = { version: "1", name: "app.exe", url: "https://example.invalid/app", size: 1, sha512: "", page: "", kind: "test" };
  await assert.rejects(fetchInstaller(update, dir, { fetchImpl: async () => assert.fail("opened a linked update directory") }), /link/);
  const files = join(root, "files");
  link(join(files, "project"));
  const spaces = createSpaceFiles({ dir: files, now: () => Date.now() + 8_000_000 });
  assert.equal(spaces.sweep(() => new Set()), 0);
  kept();
});

test("removing a made skill leaves a linked package alone", t => {
  const { root, link, kept } = fixture(t);
  const dataDir = join(root, "data");
  const store = createSkillStore({ dataDir, home: root, shippedDir: join(root, "shipped"), env: {} });
  store.make({ name: "guide", description: "Read the guide" });
  const dir = join(dataDir, "skills", "made", "guide");
  link(join(dir, "node_modules", "shared"));
  assert.deepEqual(store.remove("guide"), { removed: "guide", files: true });
  assert.ok(!existsSync(dir));
  kept();
});

test("sweeping a plugin at startup removes its links only", t => {
  const { root, link, kept } = fixture(t);
  const pending = join(root, "plugins", "tmp");
  link(join(pending, "plugin", "dependency"));
  createPlugins({ dataDir: root, sources: { entry: () => assert.fail("startup needs no marketplace") } });
  assert.ok(!existsSync(pending));
  kept();
});

test("pruning Antigravity hooks leaves the target of a linked folder alone", t => {
  const { root, link, kept } = fixture(t);
  const dir = join(root, "hooks");
  const hook = join(dir, "old");
  link(hook);
  assert.deepEqual(pruneAgyHooks(dir, new Set()), [hook]);
  assert.ok(!existsSync(hook));
  kept();
});

test("removing a book leaves a link target under its parts alone", async t => {
  const { root, link, kept } = fixture(t);
  const skill = join(root, "skill");
  mkdirSync(skill);
  const book = join(root, "manual.md");
  writeFileSync(book, "# Project\nInstructions on how to start a project.\n");
  const books = createSkillLibrary();
  await books.add(skill, "project", { paths: [book] });
  const folder = join(skill, "references", "manual");
  assert.ok(existsSync(folder));
  link(join(folder, "shared"));
  await books.remove(skill, "project", "manual");
  assert.ok(!existsSync(folder));
  kept();
});

test("a program check sweeps only the links in a stale test home", async t => {
  const { root, link, kept } = fixture(t);
  const stale = join(root, "filament-check-old");
  link(join(stale, "linked"));
  utimesSync(stale, 1, 1);
  const saved = process.env;
  try {
    process.env = { ...saved, TMP: root, TEMP: root, TMPDIR: root };
    assert.equal(tmpdir(), root);
    const result = await checkProgram({ id: "codex", version: "1.0.0", command: join(root, "absent") });
    assert.equal(result.ok, false);
    assert.ok(!existsSync(stale));
    kept();
  } finally {
    process.env = saved;
  }
});

/** @param {import("node:test").TestContext} t */
async function worktreeFixture(t) {
  const faults = gitFaultsHere();
  const { root, link, kept } = fixture(t);
  const home = join(root, "project");
  const repo = join(home, "member");
  mkdirSync(repo, { recursive: true });
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: repo, windowsHide: true });
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, ".gitignore"), "cache\n");
  git("add", ".");
  git("commit", "-qm", "ignored folder");
  const archive = new Archive({ file: ":memory:" });
  t.after(() => archive.close());
  const deps = { config: { get: () => ({ agentLoop: { roots: [root] } }) }, memory: { archive }, inUse: () => null };
  const repos = createProjectRepositories(deps);
  const { revision } = await repos.read(home);
  const selection = await repos.save({ cwd: home, revision, folders: [repo] });
  const frozen = await repos.freeze(home, selection.revision, selection.members.map(m => m.id));
  const sets = createWorktreeSets(deps);
  const run = await sets.create(await sets.plan(frozen, { name: "late" }), "chat");
  return { faults, root, link, kept, sets, archive, run, git };
}

for (const late of ["an ignored junction", "a new file"]) test(`${late} after the parked clean check survives the final rename`, { skip: !win, timeout: 150_000 }, async t => {
  const { faults, link, kept, sets, archive, run } = await worktreeFixture(t);
  const save = archive.keepWorktreeSet.bind(archive);
  let inserted = false;
  /** @type {Promise<void> | undefined} */
  let after;
  archive.keepWorktreeSet = (state, resources) => {
    save(state, resources);
    const member = /** @type {typeof run} */ (state).members[0];
    if (!member.parked || after) return;
    const held = faults.arm({ match: { has: ["status", "--ignored=matching"] }, hold: true });
    after = held.reached.then(() => {
      try {
        const dir = join(run.root, ".filament-removing-" + member.id);
        if (late === "an ignored junction") link(join(dir, "cache"));
        else writeFileSync(join(dir, "late"), "mine");
        inserted = true;
      } finally {
        held.go();
      }
    });
  };
  await assert.rejects(sets.discard(run.id), /changes|ignored/);
  await after;
  assert.ok(inserted);
  const dir = join(run.root, ".filament-removing-" + run.members[0].id);
  if (late === "an ignored junction") assert.ok(lstatSync(join(dir, "cache")).isSymbolicLink());
  else assert.equal(readFileSync(join(dir, "late"), "utf8"), "mine");
  kept();
  removeTreeSync(join(dir, "cache"));
  removeFileSync(join(dir, "late"));
  await sets.recover(run.id);
  assert.ok(!existsSync(run.root));
  kept();
});

test("a refused removal restores the parked folder and its lock before recovery", { skip: !win, timeout: 150_000 }, async (t) => {
  const { faults, kept, sets, run, git } = await worktreeFixture(t);
  faults.arm({ match: { has: ["worktree", "remove"] }, args: ["rev-parse", "--verify", "refs/heads/absent"] });
  await assert.rejects(sets.discard(run.id), /Could not remove/);
  const member = sets.read(run.id).members[0];
  assert.ok(member.parked);
  assert.ok(existsSync(join(run.root, ".filament-removing-" + member.id, ".git")));
  assert.ok(!existsSync(join(run.root, ".filament-deleting-" + member.id)));
  assert.match(git("worktree", "list", "--porcelain").toString(), /locked Filament set/);
  const dir = join(run.root, ".filament-removing-" + member.id);
  const modules = join(execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: dir, windowsHide: true, encoding: "utf8" }).trim(), "modules");
  mkdirSync(modules);
  writeFileSync(join(modules, "keep"), "saved");
  await assert.rejects(sets.recover(run.id), /submodule/);
  assert.equal(readFileSync(join(modules, "keep"), "utf8"), "saved");
  removeTreeSync(modules);
  await sets.recover(run.id);
  assert.ok(!existsSync(run.root));
  kept();
});

test("a file written while Git removes the record survives, and partial cleanup can resume", { skip: !win, timeout: 150_000 }, async (t) => {
  const { faults, sets, run } = await worktreeFixture(t);
  const pending = join(run.root, ".filament-deleting-" + run.members[0].id);
  const file = join(pending, "late");
  const held = faults.arm({ match: { has: ["worktree", "remove"] }, hold: true });
  const after = held.reached.then(() => {
    try { writeFileSync(file, "mine"); } finally { held.go(); }
  });
  await assert.rejects(sets.discard(run.id), /changes/);
  await after;
  assert.equal(readFileSync(file, "utf8"), "mine");
  removeFileSync(file);
  removeFileSync(join(pending, ".gitignore"));
  await sets.recover(run.id);
  assert.ok(!existsSync(run.root));
});

test("a removal refusal reports a failed relock and stays recoverable", { skip: !win, timeout: 150_000 }, async (t) => {
  const { faults, sets, run } = await worktreeFixture(t);
  const args = ["rev-parse", "--verify", "refs/heads/absent"];
  const held = faults.arm({ match: { has: ["worktree", "remove"] }, args, hold: true });
  const after = held.reached.then(() => {
    faults.arm({ match: { has: ["worktree", "lock"] }, args });
    held.go();
  });
  await assert.rejects(sets.discard(run.id), /Could not remove.*lock/i);
  await after;
  assert.ok(sets.read(run.id).members[0].parked);
  await sets.recover(run.id);
  assert.ok(!existsSync(run.root));
});

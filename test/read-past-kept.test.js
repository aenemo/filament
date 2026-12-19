// @ts-check
// A read past the working folder short of Full access (the owner's of 12-19: a read lands anywhere, in every mode — and
// the review of 12-19: a key read in Read-only or Edit could leave with the agent's next fetch): Filament's data folder,
// the credentials folders and a secret's file by its name are kept, everything else is read. One rule for the loop's
// read, grep and glob and for a command that only reads; a worker in its worktree reads anywhere but the developer's
// folder, whose files differ from its copy.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { FILAMENT_KEPT, HOLDS_MAX, keepFromAgents, keptPast, walksIntoPast } from "../src/adapters/tools/fs-fence.js";
import { SECRET_FILE, keptPastOf } from "../src/core/secret-files.js";
import { readOnlyCommand } from "../src/adapters/tools/read-only-commands.js";
import { readOnlyPowerShell } from "../src/adapters/tools/read-only-powershell.js";
import { SHELL } from "../src/adapters/tools/shell.js";
import { runHand, safeEnv } from "../src/adapters/tools/hands.js";
import { createAgentPermits } from "../src/app/agent-permits.js";
import { gate, keptPastIn } from "../src/app/agent/tools.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const fw = (/** @type {string} */ p) => p.replaceAll("\\", "/");
const top = realpathSync(mkdtempSync(join(tmpdir(), "filament-read-past-")));
/** The chat's folder; a folder of the person's past it, holding a key, a secret's file and a sign-in; the data folder. */
const proj = join(top, "proj");
const away = join(top, "away");
const data = join(top, "data");
const key = join(away, ".ssh", "id_test");
const signIn = join(away, "AppData", "Roaming", "gcloud", "credentials.db");
/** A secret's file three folders down; a folder with one hidden by its name alone; a folder a wildcard picks in. */
const deep = join(top, "deep");
const dotted = join(top, "dotted");
const wild = join(top, "wild");
let release = () => {};

before(() => {
  for (const d of [proj, join(away, ".ssh"), join(away, "lib"), join(away, "AppData", "Roaming", "gcloud"), data, join(top, "bin"), join(deep, "a", "b"), dotted, wild]) mkdirSync(d, { recursive: true });
  writeFileSync(join(deep, "a", "b", "secrets.json"), '{"token":"kfind"}\n');
  writeFileSync(join(dotted, ".env"), "TOKEN=kfind\n");
  for (const f of ["a.txt", "server.pem", ".env"]) writeFileSync(join(wild, f), "kfind\n");
  writeFileSync(join(proj, "a.txt"), "a\n");
  writeFileSync(join(away, "notes.txt"), "far kfind\n");
  writeFileSync(join(away, "lib", "x.js"), "kfind\n");
  writeFileSync(key, "kfind key\n");
  writeFileSync(join(away, ".env"), "TOKEN=kfind\n");
  writeFileSync(signIn, "kfind sign-in\n");
  writeFileSync(join(data, "owner.key"), "kfind owner\n");
  symlinkSync(join(away, ".ssh"), join(proj, "keys"), "junction");
  release = keepFromAgents(data);
});
after(() => {
  release();
  removeTreeSync(top);
});

// (fails before: yes — there was no such rule: a read past the folder was refused short of Full access, or read whole)
// (changed with the review of 12-19: a coding agent's or Cargo's folder is a sign-in only as the home folder's own;
// another project's is its settings, as a copy to another machine reads it)
test("by its names: a credentials folder whole, a package cache's sign-ins alone, a coding agent's only as the home folder's own, a secret's file anywhere; what shows a secret's shape alone, and the rest, not", () => {
  const home = "C:/Users/me";
  for (const [p, want] of [
    [`${home}/.ssh/id_test`, ".ssh"], [`${home}/.aws/config`, ".aws"], [`${home}/.codex/config.toml`, ".codex"], [`${home}/AppData/Roaming/gcloud/credentials.db`, "appdata/roaming/gcloud"],
    [`${home}/.cargo/registry/src/x/lib.rs`, ""], [`${home}/.cargo/credentials.toml`, ".cargo"], [`${home}/.m2/repository/a.jar`, ""], [`${home}/.m2/settings.xml`, ".m2"],
    [`${home}/.gradle/caches/x.bin`, ""], [`${home}/.gradle/gradle.properties`, ".gradle"],
    [`${home}/.claude/settings.json`, ".claude"], ["D:/work/other/.claude/agents/a.md", ""], ["D:/work/other/.cursor/rules/x.mdc", ""], [`${home}/work/other/.gemini/settings.json`, ""],
    ["D:/work/other/.cargo/config.toml", ""], ["D:/work/other/.claude/settings.local.json", SECRET_FILE], [`${home}/work/other/.claude/.credentials.json`, SECRET_FILE], ["D:/work/other/.ssh/config", ".ssh"],
    ["D:/other/.env", SECRET_FILE], ["D:/other/.env.example", ""], ["D:/keys/id_ed25519.pub", ""], ["D:/other/notes.txt", ""],
  ]) assert.equal(keptPastOf(p, home), want, p);
});

// (fails before: yes — as above)
test("past the folder, by its path and where a link leads: the data folder, a key, a secret's file; inside the folder and the folders added to it, and the rest, nothing", () => {
  assert.equal(keptPast(key, [proj]), ".ssh");
  assert.equal(keptPast(join(away, ".env"), [proj]), SECRET_FILE);
  assert.equal(keptPast(join(data, "owner.key"), [proj]), FILAMENT_KEPT);
  assert.equal(keptPast(join(away, "notes.txt"), [proj]), "");
  assert.equal(keptPast(join(proj, "keys", "id_test"), [proj]), ".ssh", "a link inside the folder to a key past it");
  assert.equal(keptPast(join(away, ".env"), [proj, away]), "", "a folder added to it reads as the folder");
});

// (fails before: yes — as above)
// (changed with the review of 12-19: its tree is walked, for a key or a secret's file anywhere below, and where is said)
test("a search from a folder walks into what is kept where it is in one, holds the data folder or the home folder's credentials folders, or a key or a secret's file below where its walk goes; another does not", () => {
  /** @param {string} d @param {string[]} bases @param {any} [o] */
  const kept = (d, bases, o) => {
    const r = walksIntoPast(d, bases, o);
    return r === "many" ? r : (r?.kept ?? "");
  };
  assert.equal(kept(top, [proj]), FILAMENT_KEPT, "it holds the data folder");
  assert.equal(kept(join(away, ".ssh"), [proj]), ".ssh");
  assert.equal(kept(join(away, "lib"), [proj]), "");
  assert.notEqual(kept(homedir(), [proj]), "", "the home folder holds its credentials folders");
  assert.equal(kept(top, [top]), "", "a search of the chat's own folder");
  assert.deepEqual(walksIntoPast(deep, [proj]), { kept: SECRET_FILE, at: join(deep, "a", "b", "secrets.json") }, "three folders down");
  assert.equal(kept(dotted, [proj]), SECRET_FILE, "a hidden one, for a walk that enters hidden names");
  assert.equal(kept(dotted, [proj], { hidden: () => false }), "", "and none for one that passes over them, as rg's");
  // (fails before: no — a guard, the mutation pass of 12-19: the walk goes past the chat's own folders, never into them)
  const nest = realpathSync(mkdtempSync(join(tmpdir(), "filament-read-nest-")));
  try {
    const own = join(nest, "own");
    for (let i = 0; i <= HOLDS_MAX; i++) mkdirSync(join(own, `d${i}`), { recursive: true });
    writeFileSync(join(own, ".env"), "TOKEN=kfind\n");
    assert.equal(kept(nest, [own]), "", "a search from above the chat's folder: its keys are its own, and its size no reason to refuse");
    assert.equal(kept(nest, [proj]), SECRET_FILE, "the same folder past the chat's");
  } finally {
    removeTreeSync(nest);
  }
});

// (fails before: yes — with its reads landing anywhere, a command that only reads read a key past the folder in
// Read-only and Edit)
test("a command that only reads, its reads landing anywhere: past the folder, a key's or a secret's file, or a search that walks into one, is no read short of Full access; in Full access it is", () => {
  const cmd = (/** @type {string} */ c, /** @type {boolean} */ past, agentsDevice = false) => readOnlyCommand(c, { root: proj, shell: SHELL, env: safeEnv(), anywhere: true, past, agentsDevice });
  // (changed with the review of 12-19: a search's tree walked for a secret's file below, and a wildcard judged by the
  // names it picks; a yes lets one through)
  for (const c of [`cat ${fw(key)}`, `cat ${fw(join(away, ".env"))}`, `cat ${fw(join(data, "owner.key"))}`, `cat ${fw(join(proj, "keys", "id_test"))}`, `grep -r kfind ${fw(top)}`, `grep -r kfind ${fw(deep)}`, `cat ${fw(wild)}/*.pem`, `cat ${fw(wild)}/*`]) {
    const v = cmd(c, true);
    assert.equal(v.ok, false, c);
    assert.match(String(/** @type {any} */ (v).why), /which a read past the working folder reaches only in Full access or with the person's yes/, c);
    assert.deepEqual(cmd(c, false), { ok: true }, `${c}, in Full access`);
  }
  assert.deepEqual(cmd(`cat ${fw(join(away, "notes.txt"))}`, true), { ok: true });
  assert.deepEqual(cmd(`grep -r kfind ${fw(join(away, "lib"))}`, true), { ok: true });
  assert.deepEqual(cmd(`cat ${fw(wild)}/*.txt`, true), { ok: true }, "a wildcard that picks none of them");
  assert.equal(cmd(`cat ${fw(join(away, "notes.txt"))}`, true, true).ok, false, "another machine's agents read in their folder alone");
  const ps = (/** @type {string} */ s, /** @type {boolean} */ past) => readOnlyPowerShell(s, { root: proj, env: { PATH: join(top, "bin"), USERPROFILE: join(top, "home"), HOME: join(top, "home") }, anywhere: true, past });
  for (const s of [`Get-Content '${key}'`, `Get-ChildItem '${top}' -Recurse | Select-String 'kfind' -List | Select-Object -ExpandProperty Path`, `Get-ChildItem '${deep}' -Recurse | Select-String 'kfind' -List | Select-Object -ExpandProperty Path`, `Get-Content '${join(wild, ".e*")}'`]) {
    const v = ps(s, true);
    assert.equal(v.ok, false, s);
    assert.match(String(/** @type {any} */ (v).why), /which a read past the working folder reaches only in Full access or with the person's yes/, s);
    assert.deepEqual(ps(s, false), { ok: true }, `${s}, in Full access`);
  }
  assert.deepEqual(ps(`Get-Content '${join(away, "notes.txt")}'`, true), { ok: true });
  assert.deepEqual(ps(`Get-Content '${join(wild, "*.txt")}'`, true), { ok: true }, "a wildcard that picks none of them");
});

// (fails before: yes — unfenced, the loop's read, grep and glob read a key past the folder in Read-only and Edit)
test("the loop's read, grep and glob short of Full access: no path past the folder that is kept, and a search reports none of its files; in Full access, as before", async () => {
  const past = { root: proj, fenced: false, past: true };
  const full = { root: proj, fenced: false };
  await assert.rejects(() => runHand("read", { path: key }, past), /is in a credentials folder \(\.ssh\), which a read past the working folder reaches only in Full access or with the person's yes/);
  await assert.rejects(() => runHand("read", { path: join(data, "owner.key") }, past), /is in Filament's data folder, which a read past the working folder reaches only in Full access or with the person's yes/);
  await assert.rejects(() => runHand("grep", { pattern: "kfind", path: join(away, ".ssh") }, past), /is in a credentials folder/);
  assert.match(String(await runHand("read", { path: join(away, "notes.txt") }, past)), /far kfind/);
  assert.match(String(await runHand("read", { path: key }, full)), /kfind key/);
  for (const noRg of [false, true]) {
    const found = String(await runHand("grep", { pattern: "kfind", path: top, output: "files" }, { ...past, noRg, fullPaths: true }));
    assert.ok(found.includes("notes.txt") && found.includes("x.js"), `noRg ${noRg}: ${found}`);
    assert.ok(!found.includes("owner.key") && !found.includes("credentials.db"), `noRg ${noRg}: ${found}`);
    const all = String(await runHand("grep", { pattern: "kfind", path: top, output: "files" }, { ...full, noRg, fullPaths: true }));
    assert.ok(all.includes("owner.key") && all.includes("credentials.db"), `noRg ${noRg}, in Full access: ${all}`);
  }
  const listed = String(await runHand("glob", { pattern: "**/*", path: top }, past));
  assert.ok(listed.includes("notes.txt") && !listed.includes("owner.key") && !listed.includes("credentials.db"), listed);
  assert.ok(String(await runHand("glob", { pattern: "**/*", path: top }, full)).includes("owner.key"));
});

// (fails before: yes — the review of 12-19: with its reads landing anywhere, a worker's search from a folder above its
// worktree read the developer's folder, whose files differ from its copy)
// (changed with the review of 12-19: a top of its own, which holds no data folder — the refusal is the fence's —; its own
// search from such a folder, a command's by its path, and the developer's folder named as a device names a drive)
test("a worker held to its worktree: a search, its own or a command's, from a folder that holds the developer's folder is no read; one elsewhere is, as the chat's own agent's", () => {
  const above = realpathSync(mkdtempSync(join(tmpdir(), "filament-read-above-")));
  try {
    const folder = join(above, "dev");
    const worktree = join(folder, ".git", "filament-worktrees", "sa_1");
    mkdirSync(worktree, { recursive: true });
    writeFileSync(join(folder, "value.js"), "kfind\n");
    // A link elsewhere that leads into the developer's folder.
    symlinkSync(folder, join(above, "hatch"), "junction");
    const held = createAgentPermits({ rules: [], modeNow: () => "edit", learned: null, confine: worktree, folder });
    const judged = (/** @type {any} */ c) => held.judge([c], worktree).verdict;
    const calls = [
      { name: "bash", input: { command: "grep -r kfind ../../../.." } },
      { name: "bash", input: { command: `rg kfind ${fw(above)}` } },
      { name: "grep", input: { pattern: "kfind", path: above } },
      { name: "glob", input: { pattern: "**/*.js", path: "../../../.." } },
      { name: "read", input: { path: join(above, "hatch", "value.js") } },
      // A device's own name for a disk, which may lead anywhere on this computer.
      ...(process.platform === "win32"
        ? [
            { name: "read", input: { path: `\\\\?\\${join(folder, "value.js")}` } },
            { name: "read", input: { path: "\\\\?\\GLOBALROOT\\Device\\HarddiskVolume1\\value.js" } },
            { name: "bash", input: { command: "rg kfind '\\\\?\\GLOBALROOT\\Device\\HarddiskVolume1'" } },
          ]
        : []),
    ];
    for (const c of calls) assert.equal(judged(c), "refuse", JSON.stringify(c));
    assert.equal(judged({ name: "bash", input: { command: `grep -r kfind ${fw(join(away, "lib"))}` } }), "run", "elsewhere");
    assert.equal(judged({ name: "grep", input: { pattern: "kfind", path: join(away, "lib") } }), "run", "elsewhere, its own search");
    const mine = createAgentPermits({ rules: [], modeNow: () => "edit", learned: null });
    assert.equal(mine.judge([{ name: "bash", input: { command: `grep -r kfind ${fw(join(away, "lib"))}` } }], proj).verdict, "run");
  } finally {
    removeTreeSync(above);
  }
});

// (fails before: yes — the review of 12-19: Filament's own read of a key past the folder was refused in Edit, where a
// command that reads it asked; and a coding agent's own read of one ran unasked)
test("a read, a search or a listing of what is kept past the folder: asked in Edit, that call's yes alone; refused in Read-only, save a run held to reading under a mode that reads it; run in Full access; the rest past the folder runs", () => {
  /** @param {string} mode @param {string} name @param {any} input @param {any} [held] */
  const g = (mode, name, input, held = null) => /** @type {any} */ (gate(/** @type {any} */ (mode), name, input, null, undefined, null, proj, held, undefined, (i) => keptPastIn(name, i, proj, [])));
  const asked = g("edit", "read", { path: key });
  assert.deepEqual([asked.verdict, asked.outside], ["ask", true]);
  assert.match(asked.question, /^May I read .*id_test\? .*id_test is in a credentials folder \(\.ssh\), which a read past the working folder reaches only in Full access or with the person's yes\. Answer \/allow to read it this once/);
  assert.equal(g("edit", "grep", { pattern: "kfind", path: join(away, ".ssh") }).verdict, "ask");
  assert.equal(g("edit", "glob", { pattern: "*", path: data }).verdict, "ask");
  assert.equal(g("read-only", "read", { path: key }).verdict, "refuse");
  assert.equal(g("auto", "read", { path: key }).verdict, "run");
  const reads = () => ({ ok: true });
  assert.equal(g("read-only", "read", { path: key }, { mode: "auto", reads }).verdict, "run", "held to reading in a chat in Full access");
  assert.equal(g("read-only", "read", { path: key }, { mode: "edit", reads }).verdict, "ask", "held to reading in a chat in Edit");
  assert.equal(g("edit", "read", { path: join(away, "notes.txt") }).verdict, "run");
  assert.equal(g("edit", "grep", { pattern: "kfind", path: top }).verdict, "run", "a search that holds one runs, leaving it out");
  assert.equal(g("edit", "read", { path: join(proj, "a.txt") }).verdict, "run");
  // A coding agent's own read, judged by the session's switch.
  const mine = createAgentPermits({ rules: [], modeNow: () => "edit", learned: null });
  assert.equal(mine.judge([{ name: "read", input: { path: key } }], proj).verdict, "ask");
  assert.equal(mine.judge([{ name: "read", input: { path: join(away, "notes.txt") } }], proj).verdict, "run");
});

// @ts-check
// Bring back, the folder's side (app/remote-work.js `back`, adapters/git/worktree.js `applyTaskWork`): the person's
// folder is judged as it stands when each file is written, not as a look or the apply's plan read it before — a file
// they change as what came back is written stops it, said, what was written put back, and the next brings it in around
// their change —; and a choice made on a look's conflicts answers their file as that look read it, so one they changed
// since is asked again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitFaultsHere } from "./helpers/git-fault.js";
import { createRemoteWork } from "../src/app/remote-work.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** Git calls held in this process, armed before the pool starts its first thread. */
const armed = gitFaultsHere();

/** @param {string} cwd @param {...string} args */
const gitIn = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
const textOf = (/** @type {string} */ f) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const SEVEN = "1\n2\n3\n4\n5\n6\n7\n";

/**
 * A folder in git whose files `files` are committed, and the commit its chat made there of them (`there`), the folder
 * left at the first. @param {import("node:test").TestContext} t @param {Record<string, string>} files @param {Record<string, string>} there
 */
const repoWith = (t, files, there) => {
  const dir = mkdtempSync(join(tmpdir(), "filament-remote-work-local-"));
  t.after(() => removeTreeSync(dir));
  gitIn(dir, "init", "-q");
  gitIn(dir, "config", "core.autocrlf", "false");
  for (const [p, words] of Object.entries(files)) writeFileSync(join(dir, p), words);
  gitIn(dir, "add", "-A");
  gitIn(dir, "commit", "-q", "-m", "first");
  gitIn(dir, "checkout", "-q", "-b", "there");
  for (const [p, words] of Object.entries(there)) writeFileSync(join(dir, p), words);
  gitIn(dir, "add", "-A");
  gitIn(dir, "commit", "-q", "-m", "there");
  const head = gitIn(dir, "rev-parse", "HEAD");
  gitIn(dir, "checkout", "-q", "-");
  return { dir, head };
};

/**
 * A store over `dir` whose machine there is a stand-in, the record sent and its chat named: each send placed at the
 * folder's HEAD, each bring back `head`. @param {import("node:test").TestContext} t @param {string} dir @param {string} head
 */
const sentFrom = async (t, dir, head) => {
  const data = mkdtempSync(join(tmpdir(), "filament-remote-work-local-data-"));
  t.after(() => removeTreeSync(data));
  const remote = {
    placeForPerson: async (/** @type {string} */ m, /** @type {any} */ o) => {
      o.sent.has("machine-1", dir);
      return { machine: { id: "machine-1", name: m }, project: "widgets", repo: dir, commit: gitIn(dir, "rev-parse", "HEAD"), sub: "", files: 1, bytes: 1, left: [], copy: { id: "c1", folder: "/there/1" }, cwd: "/there/1", reused: false };
    },
    takeBack: async () => ({ commit: head, left: [] }),
    placesFor: async () => ({ here: true, machines: [] }),
  };
  const s = createRemoteWork({ dataDir: data, remote: /** @type {any} */ (remote) });
  const w = await s.send({ machine: "Studio", folder: dir });
  s.chat(w.id, "c-there");
  return { s, id: w.id };
};

// (fails before: yes — the outside review of 12-02: Bring back held to the capture there (`at`) and not to the folder
// here: a file the person saved after the apply read it was written over, their change gone unsaid)
test("a file the person changes as what came back is written stops the bring back, said, nothing written; the next brings it in around their change", async (t) => {
  const { dir, head } = repoWith(t, { "a.txt": SEVEN, "b.txt": "b\n" }, { "a.txt": "1\n2, there\n3\n4\n5\n6\n7\n", "b.txt": "b, there\n" });
  const { s, id } = await sentFrom(t, dir, head);
  // The apply holds what comes for a.txt, read out of git once its plan was made; the person saves a.txt meanwhile.
  const hold = armed.arm({ match: { has: ["cat-file", "--filters"] }, hold: true });
  const back = s.back(id);
  await hold.reached;
  writeFileSync(join(dir, "a.txt"), "1\n2\n3\n4\n5\n6, mine\n7\n");
  hold.go();
  const stopped = /** @type {any} */ (await back);
  assert.equal(stopped.ok, false, JSON.stringify(stopped));
  assert.equal(stopped.error, "1 file does not come through cleanly — a.txt: it changed in your folder as this came in, and stays as you have it: try again to bring it in as your folder stands now");
  assert.deepEqual([textOf(join(dir, "a.txt")), textOf(join(dir, "b.txt"))], ["1\n2\n3\n4\n5\n6, mine\n7\n", "b\n"], "theirs kept, nothing written");
  assert.equal(s.get(id)?.applied, "", "nothing marked as come");
  const came = /** @type {any} */ (await s.back(id));
  assert.equal(came.ok, true, JSON.stringify(came));
  assert.deepEqual(came.came, [{ path: "a.txt", how: "merged" }, { path: "b.txt", how: "took" }]);
  assert.deepEqual([textOf(join(dir, "a.txt")), textOf(join(dir, "b.txt"))], ["1\n2, there\n3\n4\n5\n6, mine\n7\n", "b, there\n"]);
});

// (fails before: yes — the outside review of 12-02: a choice named the file alone, so a file the person changed after
// a look showed it was written over all the same by Take its)
test("a choice answers the person's file as the look read it: one they changed since stops again, asked anew as it reads now", async (t) => {
  const { dir, head } = repoWith(t, { "a.txt": SEVEN }, { "a.txt": "1\n2, there\n3\n4\n5\n6\n7\n" });
  writeFileSync(join(dir, "a.txt"), "1\n2, mine\n3\n4\n5\n6\n7\n");
  const { s, id } = await sentFrom(t, dir, head);
  const look = /** @type {any} */ (await s.check(id));
  assert.deepEqual(look.conflicts.map((/** @type {any} */ c) => [c.path, c.kind]), [["a.txt", "lines"]]);
  // Their file changes again after the look, before Take its is pressed.
  writeFileSync(join(dir, "a.txt"), "1\n2, mine\n3\n4\n5\n6, mine too\n7\n");
  const again = /** @type {any} */ (await s.back(id, { choices: { "a.txt": "its" }, at: look.at, yours: look.yours }));
  assert.equal(again.ok, false, JSON.stringify(again));
  assert.equal(textOf(join(dir, "a.txt")), "1\n2, mine\n3\n4\n5\n6, mine too\n7\n", "nothing written");
  assert.deepEqual(again.conflicts.map((/** @type {any} */ c) => [c.path, c.kind]), [["a.txt", "lines"]], "asked again");
  assert.match(String(look.yours?.["a.txt"]), /^[0-9a-f]{40}$/, "their file as the look read it");
  assert.match(String(again.yours?.["a.txt"]), /^[0-9a-f]{40}$/);
  assert.notEqual(again.yours["a.txt"], look.yours["a.txt"], "as it reads now");
  // Chosen on it as it reads now: its version comes.
  const came = /** @type {any} */ (await s.back(id, { choices: { "a.txt": "its" }, at: again.at, yours: again.yours }));
  assert.equal(came.ok, true, JSON.stringify(came));
  assert.equal(textOf(join(dir, "a.txt")), "1\n2, there\n3\n4\n5\n6\n7\n");
});

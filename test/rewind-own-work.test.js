// @ts-check
// Undo takes back a chat's own work (the review of X4 at ea5e73420, group A): what its agent and its own helpers wrote,
// a rename by case alone, a write made after another chat's had ended, and a file it cannot put back said so before
// anything moves — each read end to end, through the turn's tree, the archive's rounds and the rewind's plan.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SNAPSHOT_REF_PREFIX, refNameOf } from "../src/adapters/git/snapshot.js";
import { createTurnTree, placeKey } from "../src/app/turn-tree.js";
import { planFiles, putBack, putForward, roundsFrom } from "../src/app/sessions/rewind.js";
import { startApp } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV, windowsHide: true }).trim();
/** A moment, so two records' times differ. */
const tick = () => new Promise((done) => setTimeout(done, 5));
/** @param {any} plan */
const lists = (plan) => ({ files: plan.files.map((/** @type {any} */ f) => f.path), left: plan.left.map((/** @type {any} */ f) => f.path), cannot: plan.cannot.map((/** @type {any} */ f) => f.path) });

describe("Undo takes back the chat's own work", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string[]} */
  const made = [];
  before(async () => {
    shim = await startApp({ memory: true });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(...made);
  });
  const memory = () => /** @type {any} */ (shim.app).memory;
  /** A repository with `files` committed. @param {Record<string, string>} files */
  const repo = (files) => {
    const root = mkdtempSync(join(tmpdir(), "filament-own-work-"));
    made.push(root);
    git(root, ["init", "-q", "-b", "main"]);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
    git(root, ["add", "."]);
    git(root, ["commit", "-q", "-m", "init"]);
    return root;
  };
  /** A chat in `root`, its turn 1 begun, and that turn's tree. @param {string} root @param {string} key @param {any} [o] */
  const chatTurn = (root, key, o = {}) => {
    const a = memory().archive;
    const chain = a.chainForKey(key, { cwd: root, client: "harness", model: "m" });
    const { turnId } = a.beginTurn(chain.id, { requestId: `${key}-1`, model: "m", upstream: "u", userMessage: { role: "user", content: "go" } });
    return { id: String(chain.id), tree: createTurnTree({ root, memory: memory(), chainId: chain.id, turnId, turnNo: 1, ...o }) };
  };
  /**
   * The turn that answers a chat's pause, a turn of its own, its tree going on from the pause as the archive keeps it.
   * @param {string} root @param {string} id
   */
  const answerTurn = (root, id) => {
    const a = memory().archive;
    const { turnId, n } = a.beginTurn(id, { requestId: `${id}-answer`, model: "m", upstream: "u", userMessage: { role: "user", content: "yes" } });
    return createTurnTree({ root, memory: memory(), chainId: id, turnId, turnNo: n, perRound: true, from: a.getChain(id).meta.paused.treeFrom });
  };
  /** A rewind of the chat's turn 1, planned as the session plans one. @param {string} id */
  const planOf = (id) => {
    const rounds = roundsFrom(memory().roundsOf(id).rounds, 1);
    return planFiles(rounds, { alone: memory().placesAlone(id, rounds.map((/** @type {any} */ r) => r.place)) });
  };

  // (fails before: yes — finding 7: the chat's agent and its own helper on one file took each other for another chat,
  // and the file was kept, never put back)
  test("a file the chat's agent and its own helper both wrote goes back as it was; one they left as it was is in no list", async () => {
    const root = repo({ "a.txt": "original\n", "b.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "b.txt")];
    const { id, tree } = chatTurn(root, "own-helper");
    await tree.begin();
    writeFileSync(a, "the agent\n");
    writeFileSync(b, "the agent\n");
    await tree.take(1, { own: [a, b] });
    writeFileSync(a, "its helper\n");
    writeFileSync(b, "original\n");
    await tree.take(2, { writes: [{ by: "sa_1", paths: [a, b] }] });
    writeFileSync(a, "the agent again\n");
    await tree.take(3, { own: [a] });
    const plan = await planOf(id);
    assert.deepEqual(lists(plan), { files: ["a.txt"], left: [], cannot: [] });
    const back = await putBack(plan, { name: `${id}/rewind-own` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    assert.deepEqual([readFileSync(a, "utf8"), readFileSync(b, "utf8")], ["original\n", "original\n"]);
  });

  /** The names "foo.txt" has in a folder, in any case. @param {string} root */
  const foo = (root) => readdirSync(root).filter((n) => n.toLowerCase() === "foo.txt");

  // (fails before: yes — finding 6, reopened by the review of group A: a rename by case alone that git's index saw was
  // kept by its own two names, and putting it back would write one name over the other)
  test("a file the chat's command renamed by its case alone goes back to its name, and Undo renames it again", async () => {
    const root = repo({ "foo.txt": "foo\n" });
    const { id, tree } = chatTurn(root, "case-rename", { perRound: true });
    await tree.before(1, { command: true });
    git(root, ["mv", "foo.txt", "Foo.txt"]);
    await tree.take(1, { command: true });
    const plan = await planOf(id);
    assert.deepEqual(lists(plan), { files: ["Foo.txt"], left: [], cannot: [] });
    const back = await putBack(plan, { name: `${id}/rewind-case` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    assert.deepEqual([foo(root), readFileSync(join(root, "foo.txt"), "utf8")], [["foo.txt"], "foo\n"]);
    const undo = await putForward(back.spots, back.places);
    assert.ok(undo.ok, !undo.ok ? undo.error : "");
    assert.deepEqual(foo(root), ["Foo.txt"]);
  });

  // (fails before: yes — the same, read as two files: the name it left and the name it came to, one file on a disk that
  // ignores case)
  test("a rename by case alone over two rounds, through another name, goes back to its name", async () => {
    const root = repo({ "foo.txt": "foo\n" });
    const { id, tree } = chatTurn(root, "case-rename-two", { perRound: true });
    await tree.before(1, { command: true });
    git(root, ["mv", "foo.txt", "foo.tmp"]);
    await tree.take(1, { command: true });
    await tree.before(2, { command: true });
    git(root, ["mv", "foo.tmp", "Foo.txt"]);
    await tree.take(2, { command: true });
    const plan = await planOf(id);
    assert.deepEqual([lists(plan).left, lists(plan).cannot, plan.errors], [[], [], []]);
    const back = await putBack(plan, { name: `${id}/rewind-case-two` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    assert.deepEqual([foo(root), readFileSync(join(root, "foo.txt"), "utf8"), readdirSync(root).includes("foo.tmp")], [["foo.txt"], "foo\n", false]);
  });

  // (fails before: no — a guard the review of group A's test table asked for: git told to tell case apart, as two names,
  // on a disk that does not)
  test("a rename by case alone in a repository told to tell case apart goes back to its name, and Undo renames it again", { skip: process.platform === "linux" && "a disk that tells case apart" }, async () => {
    const root = repo({ "foo.txt": "foo\n" });
    git(root, ["config", "core.ignorecase", "false"]);
    const { id, tree } = chatTurn(root, "case-rename-told", { perRound: true });
    await tree.before(1, { command: true });
    renameSync(join(root, "foo.txt"), join(root, "Foo.txt"));
    await tree.take(1, { command: true });
    const plan = await planOf(id);
    assert.deepEqual([lists(plan), plan.errors], [{ files: ["Foo.txt"], left: [], cannot: [] }, []]);
    const back = await putBack(plan, { name: `${id}/rewind-case-told` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    assert.deepEqual([foo(root), readFileSync(join(root, "foo.txt"), "utf8")], [["foo.txt"], "foo\n"]);
    const undo = await putForward(back.spots, back.places);
    assert.ok(undo.ok, !undo.ok ? undo.error : "");
    assert.deepEqual(foo(root), ["Foo.txt"]);
  });

  // (fails before: yes — finding 8: a round's overlap was read from its turn's start, so another chat's write that had
  // ended before this round began made this chat's own write shared, and kept)
  test("a write made after another chat's had ended is the chat's own to take back, though its turn began before", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const late = chatTurn(root, "began-first", { perRound: true });
    await tick();
    const early = chatTurn(root, "wrote-first");
    await early.tree.begin();
    writeFileSync(a, "the other chat\n");
    await early.tree.take(1, { own: [a] });
    await tick();
    await late.tree.before(1, { paths: [a] });
    writeFileSync(a, "the other chat\nthen mine\n");
    await late.tree.take(1, { own: [a] });
    assert.deepEqual(memory().roundsOf(early.id).rounds.map((/** @type {any} */ r) => r.met ?? null), [null], "the other chat's write met no window of this chat's");
    const plan = await planOf(late.id);
    assert.deepEqual(lists(plan), { files: ["a.txt"], left: [], cannot: [] });
    const back = await putBack(plan, { name: `${late.id}/rewind-late` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    assert.equal(readFileSync(a, "utf8"), "the other chat\n", "back to before its own write: the other chat's kept");
  });

  // (fails before: yes — finding 8: an Apply recorded on a turn begun long before measured its overlap from that
  // turn's start, and took a later chat's command credit from it)
  test("an Apply recorded on an older turn takes no credit from the chats that wrote alone since", async () => {
    const root = repo({ "a.txt": "original\n" });
    const older = chatTurn(root, "applies-later");
    await tick();
    const alone = chatTurn(root, "worked-alone", { perRound: true });
    memory().archive.mergeMeta(older.id, { archived: true });
    await alone.tree.before(1, { command: true });
    writeFileSync(join(root, "built.txt"), "built\n");
    await alone.tree.take(1, { command: true });
    const credit = () => memory().roundsOf(alone.id).rounds.map((/** @type {any} */ r) => r.commandAlone ?? null);
    assert.deepEqual(credit(), [true], "alone, its command's files are its own");
    await tick();
    memory().recordApplied(older.id, { place: memory().roundsOf(alone.id).rounds[0].place, agent: "sa_1", own: ["a.txt"], since: memory().archive.roundsNow() });
    assert.deepEqual(credit(), [true], "an Apply after it takes none of that from it");
  });

  // (fails before: yes — the review of group A, A5: a snapshot met again kept the time it was first taken, so a round
  // whose before found the tree its turn began with took its window from the turn's start)
  test("a round's window begins at its own before, though the tree it finds is the one its turn began with", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const mine = chatTurn(root, "began-early", { perRound: true });
    await mine.tree.begin();
    await tick();
    const other = chatTurn(repo({ "b.txt": "b\n" }), "wrote-and-undid");
    await other.tree.before(1, { paths: [a] });
    writeFileSync(a, "theirs\n");
    await other.tree.take(1, { own: [a] });
    writeFileSync(a, "original\n");
    await tick();
    await mine.tree.before(1, { paths: [a] });
    writeFileSync(a, "mine\n");
    await mine.tree.take(1, { own: [a] });
    assert.deepEqual(lists(await planOf(mine.id)), { files: ["a.txt"], left: [], cannot: [] });
  });

  // (fails before: yes — the review of group A, A6: a pause parked where each place stood and not since when, so the round
  // its answer took began at the answer's turn, after another chat had written there meanwhile)
  test("a round a pause cut in two begins at its own before, read back from the archive: a write meanwhile is kept", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const paused = chatTurn(root, "paused-round", { perRound: true });
    await paused.tree.before(1, { paths: [a] });
    writeFileSync(a, "mine\n");
    memory().archive.mergeMeta(paused.id, { paused: { treeFrom: paused.tree.next() } });
    await tick();
    const other = chatTurn(repo({ "b.txt": "b\n" }), "wrote-while-paused");
    await other.tree.before(1, { paths: [a] });
    writeFileSync(a, "mine\ntheirs\n");
    await other.tree.take(1, { own: [a] });
    await tick();
    await answerTurn(root, paused.id).take(1, { own: [a] });
    assert.deepEqual(lists(await planOf(paused.id)), { files: [], left: ["a.txt"], cannot: [] });
  });

  // (fails before: yes — the review of group A, A4: a round's credit asked whether another chat wrote since its turn's
  // tree began, not since the round's own window did)
  test("a command alone in a later round keeps its credit though another chat wrote, and left, earlier in the turn", async () => {
    const root = repo({ "a.txt": "original\n" });
    const mine = chatTurn(root, "credit-later", { perRound: true });
    await tick();
    const other = chatTurn(repo({ "b.txt": "b\n" }), "wrote-and-left", { perRound: true });
    const their = join(root, "theirs.txt");
    await other.tree.before(1, { paths: [their] });
    writeFileSync(their, "theirs\n");
    await other.tree.take(1, { own: [their] });
    memory().archive.mergeMeta(other.id, { archived: true });
    await tick();
    await mine.tree.before(2, { command: true });
    writeFileSync(join(root, "built.txt"), "built\n");
    await mine.tree.take(2, { command: true });
    assert.deepEqual(memory().roundsOf(mine.id).rounds.map((/** @type {any} */ r) => r.commandAlone ?? null), [true]);
  });

  // (fails before: yes — the review of group A, A3: an Apply's window began as it was recorded, after its writes, so a
  // command that ran alone meanwhile kept its credit and took the applied file back)
  test("an Apply's window begins before its first write: a command alone meanwhile takes none of its files", async () => {
    const root = repo({ "a.txt": "original\n" });
    const alone = chatTurn(root, "command-meanwhile", { perRound: true });
    const applier = chatTurn(repo({ "b.txt": "b\n" }), "applies-here");
    await alone.tree.before(1, { command: true });
    const since = memory().archive.roundsNow();
    writeFileSync(join(root, "applied.txt"), "applied\n");
    writeFileSync(join(root, "built.txt"), "built\n");
    await alone.tree.take(1, { command: true });
    const place = memory().roundsOf(alone.id).rounds[0].place;
    memory().recordApplied(applier.id, { place, agent: "sa_1", own: ["applied.txt"], since });
    assert.deepEqual(lists(await planOf(alone.id)), { files: [], left: ["applied.txt", "built.txt"], cannot: [] });
  });

  // (fails before: no — a guard the review of group A's test table asked for: an Apply in a chat with no turn yet is a
  // row of the chat's own, which keeps its window as one on a turn does)
  test("an Apply in a chat with no turn yet begins its window before its first write, as one on a turn does", async () => {
    const root = repo({ "a.txt": "original\n" });
    const alone = chatTurn(root, "command-before-their-turn", { perRound: true });
    const applier = memory().archive.chainForKey("applies-before-its-turn", { cwd: repo({ "b.txt": "b\n" }), client: "harness", model: "m" });
    await alone.tree.before(1, { command: true });
    const since = memory().archive.roundsNow();
    writeFileSync(join(root, "applied.txt"), "applied\n");
    writeFileSync(join(root, "built.txt"), "built\n");
    await alone.tree.take(1, { command: true });
    const place = memory().roundsOf(alone.id).rounds[0].place;
    memory().recordApplied(String(applier.id), { place, agent: "sa_1", own: ["applied.txt"], since });
    assert.equal(memory().archive.getTurns(String(applier.id)).length, 0);
    assert.deepEqual(lists(await planOf(alone.id)), { files: [], left: ["applied.txt", "built.txt"], cannot: [] });
  });

  // (fails before: yes — the review of group A, A7: a clock set back between a round's before and another chat's record
  // gave that record an earlier time, and the round never met the other chat's write)
  test("a clock set back between a round's before and another chat's record still meets that chat's write", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const mine = chatTurn(root, "clock-mine", { perRound: true });
    const other = chatTurn(repo({ "b.txt": "b\n" }), "clock-other");
    await mine.tree.before(1, { paths: [a] });
    const real = Date.now;
    Date.now = () => real() - 60_000;
    try {
      await other.tree.before(1, { paths: [a] });
      writeFileSync(a, "theirs\n");
      await other.tree.take(1, { own: [a] });
    } finally {
      Date.now = real;
    }
    writeFileSync(a, "theirs\nthen mine\n");
    await mine.tree.take(1, { own: [a] });
    assert.deepEqual(lists(await planOf(mine.id)), { files: [], left: ["a.txt"], cannot: [] });
  });

  // (fails before: yes — finding 10.6: a file with another name on disk was planned as one to put back, and putBack
  // then refused the whole rewind)
  test("a file with another name on disk is said as one Filament cannot put back, and the rest go back", async () => {
    const root = repo({ "a.txt": "original\n", "b.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "b.txt")];
    const { id, tree } = chatTurn(root, "hard-link");
    await tree.begin();
    writeFileSync(a, "changed\n");
    writeFileSync(b, "changed\n");
    await tree.take(1, { own: [a, b] });
    linkSync(a, join(root, "a-too.txt"));
    const plan = await planOf(id);
    assert.deepEqual(lists(plan), { files: ["b.txt"], left: [], cannot: ["a.txt"] });
    assert.equal(plan.cannot[0].why, "another name on disk is the same file, which putting it back would change too");
    const back = await putBack(plan, { name: `${id}/rewind-link` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    assert.deepEqual([readFileSync(a, "utf8"), readFileSync(b, "utf8")], ["changed\n", "original\n"]);
  });

  /**
   * Run `body` with lstat answering for one file as `as` says. @param {string} file
   * @param {(st: fs.Stats | undefined) => fs.Stats | undefined} as @param {() => Promise<any>} body
   */
  const lstatOf = async (file, as, body) => {
    const real = fs.lstatSync;
    /** @type {any} */ (fs).lstatSync = (/** @type {any[]} */ ...args) => (String(args[0]) === file ? as(/** @type {any} */ (real)(...args)) : /** @type {any} */ (real)(...args));
    syncBuiltinESMExports();
    try {
      return await body();
    } finally {
      /** @type {any} */ (fs).lstatSync = real;
      syncBuiltinESMExports();
    }
  };

  // (fails before: yes — the review of group A, A8: the second-name check ran before the unchanged one, so a file already
  // as it was, with another name, was said as one Filament cannot put back)
  test("a file already as it was is in no list, though another name on disk is the same file", async () => {
    const root = repo({ "a.txt": "original\n", "b.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "b.txt")];
    const { id, tree } = chatTurn(root, "linked-as-it-was");
    await tree.begin();
    writeFileSync(a, "changed\n");
    writeFileSync(b, "changed\n");
    await tree.take(1, { own: [a, b] });
    writeFileSync(a, "original\n");
    linkSync(a, join(root, "a-too.txt"));
    assert.deepEqual(lists(await planOf(id)), { files: ["b.txt"], left: [], cannot: [] });
  });

  // (fails before: yes — the review of group A, A8: the plan asked for more than one name where a set's write asks for
  // exactly one, so a file whose count of names the disk does not tell was planned, and its write then refused)
  test("a file whose count of names the disk does not tell is said as one Filament cannot put back, as a set's write says", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const { id, tree } = chatTurn(root, "names-untold");
    await tree.begin();
    writeFileSync(a, "changed\n");
    await tree.take(1, { own: [a] });
    const plan = await lstatOf(a, (st) => st && Object.assign(Object.create(Object.getPrototypeOf(st)), st, { nlink: 0 }), () => planOf(id));
    assert.deepEqual(lists(plan), { files: [], left: [], cannot: ["a.txt"] });
  });

  // (fails before: yes — the review of group A, A8: a file the disk would not let be read threw out of the plan, and the
  // preview failed whole)
  test("a file the disk will not let be read is said as one Filament cannot put back, in words", async () => {
    const root = repo({ "a.txt": "original\n", "b.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "b.txt")];
    const { id, tree } = chatTurn(root, "unreadable");
    await tree.begin();
    writeFileSync(a, "changed\n");
    writeFileSync(b, "changed\n");
    await tree.take(1, { own: [a, b] });
    const plan = await lstatOf(a, () => { throw Object.assign(new Error("resource busy or locked"), { code: "EBUSY" }); }, () => planOf(id));
    assert.deepEqual(lists(plan), { files: ["b.txt"], left: [], cannot: ["a.txt"] });
    assert.match(plan.cannot[0].why, /EBUSY/);
  });

  // (fails before: no — a guard the review of group A's test table asked for: the second-name check of a rename)
  test("a file the chat renamed whose new name has another name on disk is said as one Filament cannot put back, and the rest go back", async () => {
    const root = repo({ "a.txt": "original\n", "c.txt": "original\n" });
    const [a, b, c] = [join(root, "a.txt"), join(root, "b.txt"), join(root, "c.txt")];
    const { id, tree } = chatTurn(root, "renamed-linked");
    await tree.begin();
    renameSync(a, b);
    writeFileSync(c, "changed\n");
    await tree.take(1, { own: [a, b, c] });
    linkSync(b, join(root, "b-too.txt"));
    const plan = await planOf(id);
    assert.deepEqual(lists(plan), { files: ["c.txt"], left: [], cannot: ["b.txt"] });
    assert.equal(plan.cannot[0].why, "another name on disk is the same file, which putting it back would change too");
    const back = await putBack(plan, { name: `${id}/rewind-renamed-linked` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    assert.deepEqual([existsSync(a), readFileSync(b, "utf8"), readFileSync(c, "utf8")], [false, "original\n", "original\n"]);
  });

  // (fails before: yes — finding 11: a write back set the execute bit where git's mode had it, and never cleared it)
  test("a file whose execute bit the chat set goes back without it", { skip: process.platform === "win32" && "Windows keeps no execute bit" }, async () => {
    const root = repo({ "run.sh": "echo hi\n" });
    const file = join(root, "run.sh");
    const { id, tree } = chatTurn(root, "exec-bit");
    await tree.begin();
    chmodSync(file, 0o755);
    await tree.take(1, { own: [file] });
    const plan = await planOf(id);
    assert.deepEqual(lists(plan), { files: ["run.sh"], left: [], cannot: [] });
    const back = await putBack(plan, { name: `${id}/rewind-exec` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    assert.equal(statSync(file).mode & 0o111, 0);
  });

  // (fails before: yes — finding 11: an Undo whose second write failed left its first moved, and a second try then found
  // that file changed)
  test("an Undo whose write fails puts back what had moved before it, and one tried again goes whole", async () => {
    const root = repo({ "a.txt": "original\n", "b.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "b.txt")];
    const { id, tree } = chatTurn(root, "undo-fails");
    await tree.begin();
    writeFileSync(a, "changed\n");
    writeFileSync(b, "changed\n");
    await tree.take(1, { own: [a, b] });
    const back = await putBack(await planOf(id), { name: `${id}/rewind-undo` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    const write = fs.writeFileSync;
    /** @type {any} */ (fs).writeFileSync = (/** @type {any[]} */ ...args) => {
      if (String(args[0]) === b) throw Object.assign(new Error("the file is busy"), { code: "EBUSY" });
      return /** @type {any} */ (write)(...args);
    };
    syncBuiltinESMExports();
    /** @type {any} */
    let failed;
    try {
      failed = await putForward(back.spots, back.places);
    } finally {
      /** @type {any} */ (fs).writeFileSync = write;
      syncBuiltinESMExports();
    }
    assert.equal(failed.ok, false);
    assert.match(failed.error, /^Nothing moved: b\.txt could not be written .*, and the 1 put back before it are as they were$/);
    assert.deepEqual([readFileSync(a, "utf8"), readFileSync(b, "utf8")], ["original\n", "original\n"]);
    const again = await putForward(back.spots, back.places);
    assert.ok(again.ok, !again.ok ? again.error : "");
    assert.deepEqual([readFileSync(a, "utf8"), readFileSync(b, "utf8")], ["changed\n", "changed\n"]);
  });

  // (fails before: yes — the review of group A, the reviewer's fourth unconfirmed finding: a roll-back that itself failed
  // was said as one error inside another, and no word said which file was left as the rewind wrote it)
  test("a rewind whose roll-back fails too names the file left as it wrote it, and keeps its snapshot from before", async () => {
    const root = repo({ "a.txt": "original\n", "b.txt": "original\n", "c.txt": "original\n" });
    const [a, b, c] = [join(root, "a.txt"), join(root, "b.txt"), join(root, "c.txt")];
    const { id, tree } = chatTurn(root, "roll-back-fails");
    await tree.begin();
    for (const f of [a, b, c]) writeFileSync(f, "changed\n");
    await tree.take(1, { own: [a, b, c] });
    const plan = await planOf(id);
    const write = fs.writeFileSync;
    /** @type {Map<string, number>} */
    const writes = new Map();
    /** @type {any} */ (fs).writeFileSync = (/** @type {any[]} */ ...args) => {
      const at = String(args[0]);
      writes.set(at, (writes.get(at) || 0) + 1);
      if (at === c || (at === b && writes.get(at) === 2)) throw Object.assign(new Error("the file is busy"), { code: "EBUSY" });
      return /** @type {any} */ (write)(...args);
    };
    syncBuiltinESMExports();
    /** @type {any} */
    let failed;
    try {
      failed = await putBack(plan, { name: `${id}/rewind-stuck` });
    } finally {
      /** @type {any} */ (fs).writeFileSync = write;
      syncBuiltinESMExports();
    }
    assert.deepEqual([a, b, c].map((f) => readFileSync(f, "utf8")), ["changed\n", "original\n", "changed\n"]);
    assert.equal(failed.ok, false);
    assert.equal(failed.error, "c.txt could not be written (the file is busy), and 1 file could not be put back as it was — b.txt. Check it by hand; the rest are as they were");
    assert.notEqual(git(root, ["for-each-ref", `refs/filament/snapshots/${id}/rewind-stuck`]), "", "its snapshot from before, to check it against");
  });

  // (fails before: yes — the review of group A, A10: a file written whose mode could not then be set, or read, was not
  // counted as moved, so a rewind that stopped there left it put back and said nothing had moved)
  test("a write that lands and then fails to be finished is put back with those before it", async () => {
    const root = repo({ "a.txt": "original\n", "b.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "b.txt")];
    const { id, tree } = chatTurn(root, "write-unfinished");
    await tree.begin();
    writeFileSync(a, "changed\n");
    writeFileSync(b, "changed\n");
    await tree.take(1, { own: [a, b] });
    const plan = await planOf(id);
    const write = fs.writeFileSync;
    /** The first read of b.txt after its write fails, once: the next is the roll-back's. */
    let fails = 0;
    /** @type {any} */ (fs).writeFileSync = (/** @type {any[]} */ ...args) => {
      /** @type {any} */ (write)(...args);
      if (String(args[0]) === b && !fails) fails = 1;
    };
    syncBuiltinESMExports();
    /** @type {any} */
    let failed;
    try {
      failed = await lstatOf(b, (st) => {
        if (fails !== 1) return st;
        fails = 2;
        throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
      }, () => putBack(plan, { name: `${id}/rewind-unfinished` }));
    } finally {
      /** @type {any} */ (fs).writeFileSync = write;
      syncBuiltinESMExports();
    }
    assert.deepEqual([readFileSync(a, "utf8"), readFileSync(b, "utf8")], ["changed\n", "changed\n"]);
    assert.equal(failed.ok, false);
    assert.match(failed.error, /^Nothing moved: b\.txt could not be written \(operation not permitted\), and it and the 1 put back before it are as they were$/);
  });

  /**
   * `body` run with each file's `at`-th write failing, `part` of its bytes written first; one `unread` the disk then will
   * not read back. @param {Record<string, { at: number, part: number, unread?: boolean }>} faults @param {() => Promise<any>} body
   */
  const failingWrites = async (faults, body) => {
    const [write, read] = [fs.writeFileSync, fs.readFileSync];
    /** @type {Map<string, number>} */
    const writes = new Map();
    /** @type {any} */ (fs).writeFileSync = (/** @type {any[]} */ ...args) => {
      const at = String(args[0]);
      writes.set(at, (writes.get(at) || 0) + 1);
      if (writes.get(at) !== faults[at]?.at) return /** @type {any} */ (write)(...args);
      if (faults[at].part) write(at, Buffer.from(args[1]).subarray(0, faults[at].part));
      throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
    };
    /** @type {any} */ (fs).readFileSync = (/** @type {any[]} */ ...args) => {
      const at = String(args[0]);
      if (faults[at]?.unread && (writes.get(at) || 0) >= faults[at].at) throw Object.assign(new Error("the file is busy"), { code: "EBUSY" });
      return /** @type {any} */ (read)(...args);
    };
    syncBuiltinESMExports();
    try {
      return await body();
    } finally {
      Object.assign(fs, { writeFileSync: write, readFileSync: read });
      syncBuiltinESMExports();
    }
  };

  // (fails before: yes — the lead's finding on A10: a write that failed partway had changed its file, yet only one that
  // returned was counted, so the roll-back left it part-written and the answer said nothing moved)
  const both = { "a.txt": "changed\n", "b.txt": "changed\n" };
  for (const c of [
    { name: "a write that fails partway is put back with those before it, as the disk says it changed", key: "partway",
      edit: both, faults: { "b.txt": { at: 1, part: 3 } }, after: both,
      error: "Nothing moved: b.txt could not be written (no space left on device), and it and the 1 put back before it are as they were" },
    { name: "a file brought back whose write fails partway is removed again", key: "partway-new",
      edit: { "a.txt": null }, faults: { "a.txt": { at: 1, part: 3 } }, after: { "a.txt": null },
      error: "Nothing moved: a.txt could not be written (no space left on device), and it is as it was" },
    { name: "a write that fails partway, the disk then not reading it back, is named to check by hand", key: "partway-unread",
      edit: both, faults: { "b.txt": { at: 1, part: 3, unread: true } }, after: { "a.txt": "changed\n", "b.txt": "ori" }, kept: true,
      error: "b.txt could not be written (no space left on device), and 1 file could not be put back as it was — b.txt. Check it by hand; the rest are as they were" },
    // (fails before: no — a guard: a roll-back's own part-written file is not counted among those it put back)
    { name: "a roll-back whose own write fails partway names that file to check by hand", key: "partway-back",
      edit: both, faults: { "b.txt": { at: 1, part: 0 }, "a.txt": { at: 2, part: 3 } }, after: { "a.txt": "cha", "b.txt": "changed\n" }, kept: true,
      error: "b.txt could not be written (no space left on device), and 1 file could not be put back as it was — a.txt. Check it by hand; the rest are as they were" },
  ])
    test(c.name, async () => {
      const root = repo({ "a.txt": "original\n", "b.txt": "original\n" });
      const { id, tree } = chatTurn(root, c.key);
      await tree.begin();
      for (const [f, text] of Object.entries(c.edit)) text === null ? unlinkSync(join(root, f)) : writeFileSync(join(root, f), text);
      await tree.take(1, { own: Object.keys(c.edit).map((f) => join(root, f)) });
      const plan = await planOf(id);
      const faults = Object.fromEntries(Object.entries(c.faults).map(([f, x]) => [join(root, f), x]));
      const failed = await failingWrites(faults, () => putBack(plan, { name: `${id}/rewind-partway` }));
      assert.deepEqual(Object.keys(c.after).map((f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), "utf8") : null)), Object.values(c.after));
      assert.equal(failed.error, c.error);
      assert.equal(git(root, ["for-each-ref", `refs/filament/snapshots/${id}/rewind-partway`]) !== "", !!c.kept, "a snapshot from before, kept only where a file is left to check");
    });

  // (fails before: no — a guard: a file another writer changed before the rewind's write to it is not the rewind's to put back)
  test("a file another writer changes while a rewind writes is left as they made it, the rest put back", async () => {
    const root = repo({ "a.txt": "original\n", "b.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "b.txt")];
    const { id, tree } = chatTurn(root, "changed-under");
    await tree.begin();
    writeFileSync(a, "changed\n");
    writeFileSync(b, "changed\n");
    await tree.take(1, { own: [a, b] });
    const plan = await planOf(id);
    const write = fs.writeFileSync;
    /** @type {any} */ (fs).writeFileSync = (/** @type {any[]} */ ...args) => {
      /** @type {any} */ (write)(...args);
      if (String(args[0]) === a) write(b, "theirs\n");
    };
    syncBuiltinESMExports();
    /** @type {any} */
    let failed;
    try {
      failed = await putBack(plan, { name: `${id}/rewind-under` });
    } finally {
      /** @type {any} */ (fs).writeFileSync = write;
      syncBuiltinESMExports();
    }
    assert.deepEqual([readFileSync(a, "utf8"), readFileSync(b, "utf8")], ["changed\n", "theirs\n"]);
    assert.equal(failed.error, "Nothing moved: b.txt could not be written (b.txt changed. Its newer edits are safe.), and the 1 put back before it are as they were");
  });

  // (fails before: yes — the review of group A, A9: Undo's snapshot from before its writes was never asked whether it held
  // its files as they stood, so one it left out read as none, and the roll-back of a failed Undo removed it)
  test("an Undo whose snapshot leaves out a file it would write moves nothing, and a write that would fail removes none", async () => {
    const root = repo({ "a.txt": "original\n", "b.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "b.txt")];
    const { id, tree } = chatTurn(root, "undo-left-out");
    await tree.begin();
    writeFileSync(a, "changed\n");
    writeFileSync(b, "changed\n");
    await tree.take(1, { own: [a, b] });
    const back = await putBack(await planOf(id), { name: `${id}/rewind-left-out` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    git(root, ["rm", "-q", "--cached", "a.txt"]);
    writeFileSync(join(root, ".gitignore"), "a.txt\n");
    const write = fs.writeFileSync;
    /** @type {any} */ (fs).writeFileSync = (/** @type {any[]} */ ...args) => {
      if (String(args[0]) === b) throw Object.assign(new Error("the file is busy"), { code: "EBUSY" });
      return /** @type {any} */ (write)(...args);
    };
    syncBuiltinESMExports();
    /** @type {any} */
    let failed;
    try {
      failed = await putForward(back.spots, back.places);
    } finally {
      /** @type {any} */ (fs).writeFileSync = write;
      syncBuiltinESMExports();
    }
    assert.deepEqual([readdirSync(root).includes("a.txt") && readFileSync(a, "utf8"), readFileSync(b, "utf8")], ["original\n", "original\n"]);
    assert.equal(failed.ok, false);
    assert.match(failed.error, /^a\.txt is not in the folder's snapshot as it stands, .* Nothing moved\.$/);
  });

  // (fails before: yes — finding 11: each place's snapshot from before a rewind went under one name, and worktrees of
  // one repository share their refs, so the first one's was no longer kept)
  test("a rewind across two worktrees of one repository keeps each one's snapshot from before under a ref of its own, and Undo puts both forward", async () => {
    const root = repo({ "a.txt": "original\n" });
    const other = `${root}-worktree`;
    made.push(other);
    git(root, ["worktree", "add", "-q", "--detach", other]);
    const [here, there] = [join(root, "a.txt"), join(other, "a.txt")];
    const { id, tree } = chatTurn(root, "two-worktrees");
    await tree.begin();
    await tree.before(1, { paths: [here, there] });
    writeFileSync(here, "here\n");
    writeFileSync(there, "there\n");
    await tree.take(1, { own: [here, there] });
    const plan = await planOf(id);
    assert.equal(new Set(plan.files.map((/** @type {any} */ f) => f.place)).size, 2);
    const back = await putBack(plan, { name: `${id}/rewind-two` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    const kept = git(root, ["for-each-ref", "--format=%(objectname)", `refs/filament/snapshots/${id}/`]).split("\n");
    assert.deepEqual(back.places.map((p) => kept.includes(p.pre)), [true, true]);
    const undo = await putForward(back.spots, back.places);
    assert.ok(undo.ok, !undo.ok ? undo.error : "");
    assert.deepEqual([readFileSync(here, "utf8"), readFileSync(there, "utf8")], ["here\n", "there\n"]);
  });

  // (fails before: no — a guard the review of group A's test table asked for: an Undo's roll-back across two places, of
  // a file the rewind had removed and the Undo brought back)
  test("an Undo across two worktrees whose second write fails takes back the first, a file it brought back removed again", async () => {
    const root = repo({ "a.txt": "original\n" });
    const other = `${root}-worktree`;
    made.push(other);
    git(root, ["worktree", "add", "-q", "--detach", other]);
    const [added, there] = [join(root, "new.txt"), join(other, "a.txt")];
    const { id, tree } = chatTurn(root, "undo-two-places");
    await tree.begin();
    await tree.before(1, { paths: [added, there] });
    writeFileSync(added, "new\n");
    writeFileSync(there, "there\n");
    await tree.take(1, { own: [added, there] });
    const back = await putBack(await planOf(id), { name: `${id}/rewind-undo-two` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    assert.deepEqual([existsSync(added), readFileSync(there, "utf8")], [false, "original\n"]);
    const write = fs.writeFileSync;
    let writes = 0;
    /** @type {any} */ (fs).writeFileSync = (/** @type {any[]} */ ...args) => {
      if ([added, there].includes(String(args[0])) && ++writes === 2) throw Object.assign(new Error("the file is busy"), { code: "EBUSY" });
      return /** @type {any} */ (write)(...args);
    };
    syncBuiltinESMExports();
    /** @type {any} */
    let failed;
    try {
      failed = await putForward(back.spots, back.places);
    } finally {
      /** @type {any} */ (fs).writeFileSync = write;
      syncBuiltinESMExports();
    }
    assert.deepEqual([existsSync(added), readFileSync(there, "utf8")], [false, "original\n"]);
    assert.match(failed.error, /^Nothing moved: (new|a)\.txt could not be written \(the file is busy\), and the 1 put back before it are as they were$/);
  });

  // (fails before: yes — the review of group A, the reviewer's second unconfirmed finding: a rewind that stopped after a
  // place's snapshot from before was kept left that snapshot's ref behind, though nothing had moved)
  test("a rewind stopped at its second place moves nothing and leaves no snapshot of its own behind", async () => {
    const root = repo({ "a.txt": "original\n" });
    const other = `${root}-worktree`;
    made.push(other);
    git(root, ["worktree", "add", "-q", "--detach", other]);
    const [here, there] = [join(root, "a.txt"), join(other, "a.txt")];
    const { id, tree } = chatTurn(root, "second-place-changed");
    await tree.begin();
    await tree.before(1, { paths: [here, there] });
    writeFileSync(here, "here\n");
    writeFileSync(there, "there\n");
    await tree.take(1, { own: [here, there] });
    const plan = await planOf(id);
    assert.equal(new Set(plan.files.map((/** @type {any} */ f) => f.place)).size, 2);
    const last = /** @type {any} */ (plan.files.at(-1));
    writeFileSync(join(last.place, last.path), "newer\n");
    const r = await putBack(plan, { name: `${id}/rewind-second` });
    assert.match(r.ok ? "" : r.error, /changed after the preview\. Nothing moved\.$/);
    assert.equal(git(root, ["for-each-ref", `refs/filament/snapshots/${id}/rewind-*`]), "");
  });

  // (fails before: no — the review of the second batch (C5a): a later place whose snapshot fails stops the rewind as one
  // that changed does, the snapshot an earlier place kept let go)
  test("a rewind whose second place cannot be snapshotted moves nothing and leaves no snapshot of its own behind", async () => {
    const root = repo({ "a.txt": "original\n" });
    const other = `${root}-worktree`;
    made.push(other);
    git(root, ["worktree", "add", "-q", "--detach", other]);
    const [here, there] = [join(root, "a.txt"), join(other, "a.txt")];
    const { id, tree } = chatTurn(root, "second-place-unsnapshotted");
    await tree.begin();
    await tree.before(1, { paths: [here, there] });
    writeFileSync(here, "here\n");
    writeFileSync(there, "there\n");
    await tree.take(1, { own: [here, there] });
    const plan = await planOf(id);
    const name = `${id}/rewind-unsnapshotted`;
    // The second place's ref held by a lock another git left.
    const lock = join(git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), SNAPSHOT_REF_PREFIX + refNameOf(`${name}-in-${placeKey(/** @type {any} */ (plan.files.at(-1)).place)}`) + ".lock");
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, "");
    const r = await putBack(plan, { name });
    assert.match(r.ok ? "" : r.error, /^Nothing moved: the folder .+ could not be snapshotted first \(git update-ref failed: /);
    assert.equal(git(root, ["for-each-ref", `refs/filament/snapshots/${id}/rewind-*`]), "");
    assert.deepEqual([readFileSync(here, "utf8"), readFileSync(there, "utf8")], ["here\n", "there\n"]);
  });

  // (fails before: yes — the same finding: a rewind whose first write failed kept its snapshot from before)
  test("a rewind whose first write fails moves nothing and leaves no snapshot of its own behind", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const { id, tree } = chatTurn(root, "first-write-fails");
    await tree.begin();
    writeFileSync(a, "changed\n");
    await tree.take(1, { own: [a] });
    const plan = await planOf(id);
    const write = fs.writeFileSync;
    /** @type {any} */ (fs).writeFileSync = (/** @type {any[]} */ ...args) => {
      if (String(args[0]) === a) throw Object.assign(new Error("the file is busy"), { code: "EBUSY" });
      return /** @type {any} */ (write)(...args);
    };
    syncBuiltinESMExports();
    /** @type {any} */
    let failed;
    try {
      failed = await putBack(plan, { name: `${id}/rewind-busy` });
    } finally {
      /** @type {any} */ (fs).writeFileSync = write;
      syncBuiltinESMExports();
    }
    assert.equal(failed.error, "Nothing moved: a.txt could not be written (the file is busy)");
    assert.equal(git(root, ["for-each-ref", `refs/filament/snapshots/${id}/rewind-*`]), "");
  });

  // (fails before: yes — the review of group A, the reviewer's third unconfirmed finding: a folder the snapshot left out
  // was matched to the rewind's files by its exact spelling, though the disk ignores case, so the words said the file
  // changed after the preview)
  test("a folder the snapshot left out is said so, though its name on disk differs from the file's by case alone", { skip: process.platform !== "win32" && "a disk that ignores case" }, async () => {
    const root = repo({ "a.txt": "original\n" });
    const file = join(root, "New", "b.txt");
    const { id, tree } = chatTurn(root, "left-out-by-case");
    await tree.begin();
    mkdirSync(join(root, "New"));
    writeFileSync(file, "new\n");
    await tree.take(1, { own: [file] });
    const plan = await planOf(id);
    assert.deepEqual(lists(plan).files, ["New/b.txt"]);
    renameSync(join(root, "New"), join(root, "new"));
    git(join(root, "new"), ["init", "-q"]);
    const r = await putBack(plan, { name: `${id}/rewind-left-out` });
    assert.match(r.ok ? "" : r.error, /^The snapshot left out files in /);
    assert.equal(readFileSync(file, "utf8"), "new\n");
  });

  /** A repository whose folder dir holds a.txt and b.txt, beside c.txt. */
  const withDir = () => {
    const root = repo({ "c.txt": "original\n" });
    mkdirSync(join(root, "dir"));
    for (const f of ["a.txt", "b.txt"]) writeFileSync(join(root, "dir", f), "original\n");
    git(root, ["add", "."]);
    git(root, ["commit", "-q", "-m", "dir"]);
    return root;
  };

  // (fails before: yes — found by the lead's owed test for A1 (M9): a path that was a folder in the snapshot read as a file
  // where git was asked of it alone, so a rewind of a folder the chat replaced by a file stopped, reading it)
  test("a file the chat removed with its folder, a file of the folder's name in its place, goes back", async () => {
    const root = withDir();
    const [dir, a, b] = [join(root, "dir"), join(root, "dir", "a.txt"), join(root, "dir", "b.txt")];
    const { id, tree } = chatTurn(root, "folder-gone");
    await tree.begin();
    for (const f of [a, b]) unlinkSync(f);
    rmdirSync(dir);
    writeFileSync(dir, "a file\n");
    await tree.take(1, { own: [a, b, dir] });
    const plan = await planOf(id);
    assert.deepEqual(lists(plan).files.sort(), ["dir", "dir/a.txt", "dir/b.txt"]);
    const r = await putBack(plan, { name: `${id}/rewind-folder-gone` });
    assert.ok(r.ok, !r.ok ? r.error : "");
    // A file not on disk comes back with the endings a checkout gives it.
    assert.deepEqual([a, b].map((f) => readFileSync(f, "utf8").replace(/\r\n/g, "\n")), ["original\n", "original\n"]);
  });

  // (fails before: no — the same (M9, M9b): a folder on the way the disk will not list is not there where it is gone, and
  // stands where the disk will not say, its file refused in words and never written)
  for (const [code, back] of /** @type {[string, boolean][]} */ ([["ENOENT", true], ["EACCES", false], ["EBUSY", false]]))
    test(`a file the chat removed from a folder the disk lists with ${code} ${back ? "goes back" : "is refused in words, never written"}`, async () => {
      const root = withDir();
      const [dir, a, c] = [join(root, "dir"), join(root, "dir", "a.txt"), join(root, "c.txt")];
      const { id, tree } = chatTurn(root, `unlisted-${code}`);
      await tree.begin();
      unlinkSync(a);
      writeFileSync(c, "changed\n");
      await tree.take(1, { own: [a, c] });
      const readdir = fs.readdirSync;
      /** @type {any} */ (fs).readdirSync = (/** @type {any[]} */ ...args) => {
        if (String(args[0]) === dir) throw Object.assign(new Error(`${code}: the folder could not be read`), { code });
        return /** @type {any} */ (readdir)(...args);
      };
      syncBuiltinESMExports();
      /** @type {any} */
      let plan;
      try {
        plan = await planOf(id);
      } finally {
        /** @type {any} */ (fs).readdirSync = readdir;
        syncBuiltinESMExports();
      }
      assert.deepEqual({ ...lists(plan), files: lists(plan).files.sort() }, back ? { files: ["c.txt", "dir/a.txt"], left: [], cannot: [] } : { files: ["c.txt"], left: [], cannot: ["dir/a.txt"] });
      if (!back) assert.equal(plan.cannot[0].why, "the snapshot missed a file on disk, so Undo could not recover it");
      const r = await putBack(plan, { name: `${id}/rewind-unlisted` });
      assert.ok(r.ok, !r.ok ? r.error : "");
      assert.deepEqual([readFileSync(c, "utf8"), existsSync(a)], ["original\n", back]);
    });

  // (fails before: no — a guard the review of group A's test table asked for: a plan read through to its writes, with a
  // second file beside the one left out)
  test("a rewind whose file came to lie in a repository with no commit after the preview moves nothing, its other file included", async () => {
    const root = repo({ "a.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "sub", "b.txt")];
    const { id, tree } = chatTurn(root, "left-out-after-preview");
    await tree.begin();
    mkdirSync(join(root, "sub"));
    writeFileSync(a, "changed\n");
    writeFileSync(b, "new\n");
    await tree.take(1, { own: [a, b] });
    const plan = await planOf(id);
    assert.deepEqual(lists(plan).files.sort(), ["a.txt", "sub/b.txt"]);
    git(join(root, "sub"), ["init", "-q"]);
    const r = await putBack(plan, { name: `${id}/rewind-sub` });
    assert.match(r.ok ? "" : r.error, /^The snapshot left out files in /);
    assert.deepEqual([readFileSync(a, "utf8"), readFileSync(b, "utf8")], ["changed\n", "new\n"]);
    // The review of the second batch (C5b): the refusal keeps no snapshot of its own.
    assert.equal(git(root, ["for-each-ref", `refs/filament/snapshots/${id}/rewind-sub`]), "");
  });

  // (fails before: no — the review of the second batch (C2b): a folder left out holds the files under it, not those in a
  // folder whose name begins as its does)
  for (const [folder, back] of /** @type {[string, boolean][]} */ ([["a/bc", true], ["a/b/c", false]]))
    test(`a folder a/b the snapshot left out ${back ? "holds no file in a/bc, which goes back" : "holds a file in a/b/c, which stays"}`, async () => {
      const root = repo({ "a.txt": "original\n" });
      const file = join(root, ...folder.split("/"), "x.txt");
      const { id, tree } = chatTurn(root, `left-out-${folder}`);
      await tree.begin();
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "new\n");
      await tree.take(1, { own: [file] });
      const plan = await planOf(id);
      assert.deepEqual(lists(plan).files, [`${folder}/x.txt`]);
      mkdirSync(join(root, "a", "b"), { recursive: true });
      git(join(root, "a", "b"), ["init", "-q"]);
      const r = await putBack(plan, { name: `${id}/rewind-left-out-prefix` });
      assert.equal(r.ok ? "" : r.error, back ? "" : `The snapshot left out files in ${plan.files[0].place}`);
      assert.equal(existsSync(file), !back);
    });

  // (fails before: no — the same guard for Undo: its look at the folder goes through the same check)
  test("an Undo whose file came to lie in a repository with no commit moves nothing", async () => {
    const root = repo({ "a.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "sub", "b.txt")];
    const { id, tree } = chatTurn(root, "undo-left-out");
    await tree.begin();
    mkdirSync(join(root, "sub"));
    writeFileSync(a, "changed\n");
    writeFileSync(b, "new\n");
    await tree.take(1, { own: [a, b] });
    const back = await putBack(await planOf(id), { name: `${id}/rewind-undo-sub` });
    assert.ok(back.ok, !back.ok ? back.error : "");
    mkdirSync(join(root, "sub"), { recursive: true });
    git(join(root, "sub"), ["init", "-q"]);
    const undo = await putForward(back.spots, back.places);
    assert.match(undo.ok ? "" : undo.error, /^The snapshot left out files in /);
    assert.deepEqual([readFileSync(a, "utf8"), existsSync(b)], ["original\n", false]);
  });

  // (fails before: yes — finding 11: a renamed file kept from the rewind was kept by its new name alone)
  test("a file the chat renamed and someone changed since is kept by both its names", async () => {
    const root = repo({ "a.txt": "original\n" });
    const [a, b] = [join(root, "a.txt"), join(root, "b.txt")];
    const { id, tree } = chatTurn(root, "renamed-kept");
    await tree.begin();
    renameSync(a, b);
    await tree.take(1, { own: [a, b] });
    writeFileSync(b, "original\nsomeone's\n");
    const plan = await planOf(id);
    assert.deepEqual(lists(plan).left.sort(), ["a.txt", "b.txt"]);
  });

  // (fails before: yes — finding 1: another chat's command changed a file this chat named, inside this chat's window;
  // its row named nothing, so nothing marked the file, and Undo would have put it back over that command's change)
  test("a file another chat's command changed while this chat wrote it is kept", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const mine = chatTurn(root, "named-write", { perRound: true });
    const theirs = chatTurn(root, "their-command", { perRound: true });
    await mine.tree.before(1, { paths: [a] });
    writeFileSync(a, "mine\n");
    await theirs.tree.before(1, { command: true });
    writeFileSync(a, "mine\nand their command's\n");
    await theirs.tree.take(1, { command: true });
    await mine.tree.take(1, { own: [a] });
    assert.deepEqual(lists(await planOf(mine.id)), { files: [], left: ["a.txt"], cannot: [] });
  });

  // (fails before: yes — the lead's B-a: a file the chat's helper named in a round whose command ran with another chat
  // in the place was the helper's for the whole window, so another chat's command that changed it there went unseen)
  test("a file the chat's helper named while another chat's command changed it is kept", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const mine = chatTurn(root, "helper-named", { perRound: true });
    const theirs = chatTurn(root, "their-command-meanwhile", { perRound: true });
    await mine.tree.before(1, { command: true, paths: [a] });
    writeFileSync(a, "the helper's\n");
    await theirs.tree.before(1, { command: true });
    writeFileSync(a, "the helper's\nand their command's\n");
    await theirs.tree.take(1, { command: true });
    await mine.tree.take(1, { command: true, writes: [{ by: "sa_1", paths: [a] }] });
    assert.deepEqual(memory().roundsOf(mine.id).rounds.map((/** @type {any} */ r) => r.commandAlone ?? null), [null, null], "its command had no credit to lose");
    assert.deepEqual(lists(await planOf(mine.id)), { files: [], left: ["a.txt"], cannot: [] });
  });

  // (fails before: yes, on `met`, which is new; its plan was already so — pins that what git says another chat's
  // command changed is what is kept, not every file)
  test("a file another chat's command did not change while this chat wrote it is the chat's to take back", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const mine = chatTurn(root, "named-beside", { perRound: true });
    const theirs = chatTurn(root, "their-build", { perRound: true });
    await mine.tree.before(1, { paths: [a] });
    writeFileSync(a, "mine\n");
    await theirs.tree.before(1, { command: true });
    writeFileSync(join(root, "built.txt"), "built\n");
    await theirs.tree.take(1, { command: true });
    await mine.tree.take(1, { own: [a] });
    assert.equal(memory().roundsOf(mine.id).rounds[0].met?.length, 1, "their command met the round");
    assert.deepEqual(lists(await planOf(mine.id)), { files: ["a.txt"], left: [], cannot: [] });
  });

  // (fails before: yes — finding 3: a chat that wrote inside this chat's command window and was deleted before the
  // command was recorded left no record, so the command took that chat's file for its own)
  test("a deleted chat's write inside this chat's command window takes the command's credit away", async () => {
    const root = repo({ "a.txt": "original\n" });
    const mine = chatTurn(root, "alone-command", { perRound: true });
    await mine.tree.before(1, { command: true });
    const theirs = chatTurn(root, "came-and-went", { perRound: true });
    const their = join(root, "theirs.txt");
    await theirs.tree.before(1, { paths: [their] });
    writeFileSync(their, "theirs\n");
    await theirs.tree.take(1, { own: [their] });
    memory().archive.deleteChain(theirs.id);
    writeFileSync(join(root, "built.txt"), "built\n");
    await mine.tree.take(1, { command: true });
    const plan = await planOf(mine.id);
    assert.deepEqual(lists(plan), { files: [], left: ["built.txt", "theirs.txt"], cannot: [] });
    assert.ok(readFileSync(their, "utf8"), "the deleted chat's file stays");
  });

  // (fails before: no — X4's stamping took the credit as the late record landed; pins that the records read at plan
  // time still do, the chat deleted since: a command recorded alone is not enough)
  test("a command recorded alone loses its credit to a write recorded after it whose window was open across it", async () => {
    const root = repo({ "a.txt": "original\n" });
    const mine = chatTurn(root, "recorded-alone", { perRound: true });
    const theirs = chatTurn(repo({ "b.txt": "b\n" }), "open-across", { perRound: true });
    const their = join(root, "theirs.txt");
    await theirs.tree.before(1, { paths: [their] });
    await mine.tree.before(1, { command: true });
    writeFileSync(their, "theirs\n");
    writeFileSync(join(root, "built.txt"), "built\n");
    await mine.tree.take(1, { command: true });
    assert.deepEqual(memory().roundsOf(mine.id).rounds.map((/** @type {any} */ r) => r.commandAlone ?? null), [true], "alone as it was recorded");
    await theirs.tree.take(1, { own: [their] });
    memory().archive.deleteChain(theirs.id);
    assert.deepEqual(lists(await planOf(mine.id)), { files: [], left: ["built.txt", "theirs.txt"], cannot: [] });
  });

  // (fails before: yes — the lead's answer to the group B design: a writer whose change cannot be read is no writer to
  // trust; another chat's command whose snapshots are gone keeps every file this chat wrote beside it)
  test("another chat's command whose snapshots cannot be read keeps the file this chat wrote beside it", async () => {
    const root = repo({ "a.txt": "original\n" });
    const a = join(root, "a.txt");
    const mine = chatTurn(root, "beside-unread", { perRound: true });
    await mine.tree.before(1, { paths: [a] });
    writeFileSync(a, "mine\n");
    const theirs = chatTurn(root, "unread-command");
    const [{ id: turnId }] = memory().archive.getTurns(theirs.id);
    const gone = "0".repeat(40);
    memory().recordRoundChange(turnId, { place: git(root, ["rev-parse", "--show-toplevel"]), round: 1, agent: "", before: gone, after: gone, base: "round", own: [], command: true });
    await mine.tree.take(1, { own: [a] });
    assert.deepEqual(lists(await planOf(mine.id)), { files: [], left: ["a.txt"], cannot: [] });
  });
});

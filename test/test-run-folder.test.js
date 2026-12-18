// @ts-check
// npm test's runner (scripts/test.mjs) keeps a run's scratch in one folder of its own: every test file's temp folder,
// gone as the run ends with whatever they left there — its test files passing or failing, or the runner stopped by a
// signal —, a link in it removed as a link; a run killed before it could has its folder removed by the next run, as
// is one older than a day whatever its runner's id answers, and a run that still runs keeps its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { killTree } from "../src/adapters/tools/kill-tree.js";
import { removeTree } from "../src/files/remove-tree.js";
import { until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Past this a run under test is taken as stalled. */
const RUN_BOUND_MS = 90_000;

/**
 * A folder for runs' folders (their FILAMENT_TEST_TMP), and a folder outside it that holds a file: the test's own.
 * @param {import("node:test").TestContext} t
 */
const places = (t) => {
  const base = mkdtempSync(join(tmpdir(), "filament-runs-"));
  const outside = mkdtempSync(join(tmpdir(), "filament-outside-"));
  writeFileSync(join(outside, "kept.txt"), "kept");
  t.after(async () => {
    await removeTree(base, { tries: 10 });
    await removeTree(outside, { tries: 10 });
  });
  return { base, outside };
};

/**
 * `npm test -- <file>` in a process of its own, its runs' folders in `base`: the process, and its end (its exit code,
 * everything it printed). The runner this test runs in marks its own files' processes (NODE_TEST_CONTEXT): the run
 * under test is no such file. @param {string} base @param {string} outside @param {string} file
 */
const start = (base, outside, file) => {
  const { NODE_TEST_CONTEXT: _runner, ...env } = process.env;
  const run = spawn(NODE, [join(ROOT, "scripts", "test.mjs"), file], { cwd: ROOT, env: { ...env, FILAMENT_TEST_TMP: base, FILAMENT_TEST_OUTSIDE: outside }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = "";
  run.stdout.on("data", (c) => (out += c));
  run.stderr.on("data", (c) => (out += c));
  /** @type {Promise<{ code: number | null, out: string }>} */
  const ended = new Promise((done) => run.on("exit", (code) => done({ code, out })));
  return { run, ended };
};

/** The runs' folders in `base`. @param {string} base */
const runFolders = (base) => readdirSync(base).filter((n) => n.startsWith("filament-test-"));

// (fails before: yes — the runner handed its test files the system's temp folder and removed nothing of what they left
// there: 30,353 folders piled up in C:'s temp from 11-11 to 12-16)
test("a run's folder is its test files' temp folder, gone as the run ends with what they left there; a link in it goes as a link, what it points to kept", { timeout: RUN_BOUND_MS }, async (t) => {
  const { base, outside } = places(t);
  const r = await start(base, outside, "test/fixtures/run-folder/leaves.mjs").ended;
  assert.equal(r.code, 0, r.out);
  const temp = readFileSync(join(outside, "temp.txt"), "utf8");
  assert.equal(dirname(temp), base, "the test file's temp folder was the run's, in FILAMENT_TEST_TMP");
  assert.match(basename(temp), /^filament-test-\d+-[A-Za-z0-9]{6}$/);
  assert.deepEqual(runFolders(base), [], r.out);
  assert.equal(readFileSync(join(outside, "kept.txt"), "utf8"), "kept");
});

// (fails before: yes — a run killed before its end left its test files' folders for good, and no run removed them)
test("a run's folder is kept while its runner runs, through another run; killed, its folder goes with the next run, a link in it as a link", { timeout: RUN_BOUND_MS * 3 }, async (t) => {
  const { base, outside } = places(t);
  const held = start(base, outside, "test/fixtures/run-folder/holds.mjs");
  t.after(() => killTree(held.run));
  const folder = /** @type {string} */ (await until(() => runFolders(base).find((n) => n.startsWith(`filament-test-${held.run.pid}-`) && existsSync(join(base, n, "ready"))), "the held run's test file to be ready", { timeoutMs: RUN_BOUND_MS }));
  const other = await start(base, outside, "test/fixtures/run-folder/leaves.mjs").ended;
  assert.equal(other.code, 0, other.out);
  assert.deepEqual(runFolders(base), [folder], "a running run's folder is no other run's to remove");
  // Killed at once with everything it started: the runner's own end never runs.
  await killTree(held.run, { direct: () => held.run.kill("SIGKILL") });
  await held.ended;
  assert.ok(existsSync(join(base, folder, "held")), "the killed run removed nothing");
  const next = await start(base, outside, "test/fixtures/run-folder/leaves.mjs").ended;
  assert.equal(next.code, 0, next.out);
  assert.deepEqual(runFolders(base), [], next.out);
  assert.equal(readFileSync(join(outside, "kept.txt"), "utf8"), "kept");
});

// (fails before: yes — the review of a29200bcc: a dead runner's id the system gave another process kept its folder as
// long as that process lived, after a restart most of all)
test("a run's folder older than a day goes with the next run whatever its runner's id answers, a link in it as a link; a fresh one of a live id stays", { timeout: RUN_BOUND_MS }, async (t) => {
  const { base, outside } = places(t);
  const old = join(base, `filament-test-${process.pid}-aaaaaa`);
  const fresh = join(base, `filament-test-${process.pid}-bbbbbb`);
  for (const d of [old, fresh]) {
    mkdirSync(join(d, "left"), { recursive: true });
    symlinkSync(outside, join(d, "left", "outside"), "junction");
  }
  const twoDays = new Date(Date.now() - 2 * 24 * 3600_000);
  utimesSync(old, twoDays, twoDays);
  const r = await start(base, outside, "test/fixtures/run-folder/leaves.mjs").ended;
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(runFolders(base), [basename(fresh)], "the old one gone though this process lives; the fresh one kept");
  assert.equal(readFileSync(join(outside, "kept.txt"), "utf8"), "kept");
});

// (fails before: no — held, and nothing held it: the review of 24407d3b5's mutation S2, `gone` answering yes to any
// error, survived. A runner's id the system will not say of is a live process: only "no such process" lets it go early)
test("a fresh run's folder whose runner's id the system will not say of (EPERM) is kept, as a live run's is", { timeout: RUN_BOUND_MS }, async (t) => {
  const { base, outside } = places(t);
  // The system's own process, which an account other than root may not signal: Windows' System is 4, elsewhere init is 1.
  const pid = process.platform === "win32" ? 4 : 1;
  let said = "";
  try {
    process.kill(pid, 0);
  } catch (/** @type {any} */ e) {
    said = e.code;
  }
  if (said !== "EPERM") return t.skip(`process ${pid} answers ${said || "this account"} here, not EPERM`);
  const fresh = join(base, `filament-test-${pid}-cccccc`);
  mkdirSync(fresh);
  const r = await start(base, outside, "test/fixtures/run-folder/leaves.mjs").ended;
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(runFolders(base), [basename(fresh)]);
});

// (fails before: no — held: the runner removes its folder at any exit code)
test("a run whose test file fails ends with its exit code, and its folder goes all the same, a link in it as a link", { timeout: RUN_BOUND_MS }, async (t) => {
  const { base, outside } = places(t);
  const r = await start(base, outside, "test/fixtures/run-folder/fails.mjs").ended;
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /this test file fails/);
  assert.deepEqual(runFolders(base), [], r.out);
  assert.equal(readFileSync(join(outside, "kept.txt"), "utf8"), "kept");
});

// (fails before: no — held where the system sends signals; Windows sends a process no SIGINT but Ctrl-C at its
// console, which no test presses)
test("a runner stopped by SIGINT ends its test files' processes, removes its folder and exits 130", { timeout: RUN_BOUND_MS, skip: process.platform === "win32" ? "Windows sends a process no SIGINT a test can send" : false }, async (t) => {
  const { base, outside } = places(t);
  const held = start(base, outside, "test/fixtures/run-folder/holds.mjs");
  t.after(() => killTree(held.run));
  const folder = /** @type {string} */ (await until(() => runFolders(base).find((n) => existsSync(join(base, n, "ready"))), "the held run's test file to be ready", { timeoutMs: RUN_BOUND_MS }));
  const file = Number(readFileSync(join(base, folder, "ready"), "utf8"));
  held.run.kill("SIGINT");
  const r = await held.ended;
  assert.equal(r.code, 130, r.out);
  assert.deepEqual(runFolders(base), [], r.out);
  assert.throws(() => process.kill(file, 0), { code: "ESRCH" }, "its test file's process ended with it");
  assert.equal(readFileSync(join(outside, "kept.txt"), "utf8"), "kept");
});

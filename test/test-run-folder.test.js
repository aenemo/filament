// @ts-check
// npm test's runner (scripts/test.mjs) keeps a run's scratch in one folder of its own: every test file's temp folder,
// gone as the run ends with whatever they left there, a link in it removed as a link; a run killed before it could
// has its folder removed by the next run, and a run that still runs keeps its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { killTree } from "../src/adapters/tools/kill-tree.js";
import { removeTree } from "../src/files/remove-tree.js";
import { until } from "./helpers/wait.js";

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
  const run = spawn(process.execPath, [join(ROOT, "scripts", "test.mjs"), file], { cwd: ROOT, env: { ...env, FILAMENT_TEST_TMP: base, FILAMENT_TEST_OUTSIDE: outside }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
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

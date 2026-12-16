#!/usr/bin/env node
// `npm test`: Node's test runner over every test file, each in a process of its own, eight at a time. `npm test --
// test/a.test.js test/b.test.js` runs those files alone, named from the project's folder, as a change's covering tests
// run; an option passes on to `node --test` after them, its value after `=` (`--test-name-pattern=…`, and
// `--test-timeout=…` over the one below).
//
// No file holds the run. A file whose process still runs a minute after its tests ended is held by something it left
// open: what holds it is named, the file fails and its process ends (test/helpers/stall.js). A test or hook that never
// ends fails at TEST_TIMEOUT_MS (`--test-timeout`), five times the longest a test takes under the run's load.
//
// A run's scratch is the run's own: one folder, `<base>/filament-test-<pid>-<random>` (base: FILAMENT_TEST_TMP, else the
// system's temp folder), is every test file's temp folder (TEMP, TMP, TMPDIR), and goes as the run ends, whatever its
// test files left there and however it ends — links in it removed as links, never what they point to. A run killed
// before it could remove its folder has it removed by the next run, once its runner's process is gone or the folder is
// older than a day: no run lasts one, and the system may have given its id to another process since.
// Stopped by a signal (Ctrl-C, a kill, the terminal closed), the runner ends its test files' processes first. Windows
// sends a process no signal it can hear but Ctrl-C at its console, which no test can press: test/test-run-folder.test.js
// sends SIGINT where the system has it.
import { spawn } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { killTree } from "../src/adapters/tools/kill-tree.js";
import { removeTree } from "../src/files/remove-tree.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** How long one test, or one hook, may run before it fails. */
const TEST_TIMEOUT_MS = 5 * 60_000;
/** Where runs keep their folders. */
const BASE = resolve(process.env.FILAMENT_TEST_TMP || tmpdir());
/** A run's folder, by its runner's process id and mkdtemp's six characters. */
const RUN_FOLDER = /^filament-test-([1-9]\d*)-[A-Za-z0-9]{6}$/;
/** A run's folder older than this is no run's that runs, whatever its id answers: as check.js sweeps its rooms. */
const RUN_KEPT_MS = 24 * 3600_000;

/**
 * A run's folder removed, links as links; where it cannot be (a program a test started may still hold a file of it),
 * said in one line, and left to the next run. @param {string} dir
 */
const removeRun = (dir) =>
  removeTree(dir, { tries: 10 }).catch((/** @type {any} */ e) => {
    process.stderr.write(`test: could not remove the run's folder ${dir} (${e?.code || e?.message || e}): the next run removes it\n`);
  });

/** Whether a runner's process is gone, as the system says: one it will not say of is not. @param {number} pid */
const gone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (/** @type {any} */ e) {
    return e.code === "ESRCH";
  }
};

/** The folders of runs whose runner is gone, or older than a day, removed: any other is a run's that runs. */
async function sweep() {
  /** @type {string[]} */
  let names = [];
  try {
    names = readdirSync(BASE);
  } catch {
    return;
  }
  for (const name of names) {
    const pid = RUN_FOLDER.exec(name)?.[1];
    if (!pid) continue;
    const dir = join(BASE, name);
    const old = Date.now() - (lstatSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > RUN_KEPT_MS;
    if (old || gone(Number(pid))) await removeRun(dir);
  }
}

const asked = process.argv.slice(2);
// Options go ahead of the files: `node --test` takes whatever follows its first file for another file.
const options = asked.filter((a) => a.startsWith("-"));
const named = asked.filter((a) => !a.startsWith("-"));
const files = named.length ? named : ["test/*.test.js"];
const args = ["--test", "--test-concurrency=8", `--test-timeout=${TEST_TIMEOUT_MS}`, "--import", pathToFileURL(join(ROOT, "test", "helpers", "stall.js")).href, ...options, ...files];

mkdirSync(BASE, { recursive: true });
await sweep();
const scratch = mkdtempSync(join(BASE, `filament-test-${process.pid}-`));
// No Filament a test starts looks for its agents' updates on npm or Google's feed (app/agent-updates.js), whatever its
// settings: a test that is about them hands in its own. A run a test starts keeps its folder in this one's.
const temp = { FILAMENT_TEST_TMP: scratch, TEMP: scratch, TMP: scratch, TMPDIR: scratch };
const run = spawn(process.execPath, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, FILAMENT_AGENT_UPDATES: "0", ...temp } });

/** The signal that stopped the run, once one has. @type {NodeJS.Signals | null} */
let stopped = null;
let ending = false;
/** The run's end: its folder removed, then its exit. @param {number} code */
const end = async (code) => {
  if (ending) return;
  ending = true;
  await removeRun(scratch);
  process.exit(code);
};
run.on("error", (e) => {
  process.stderr.write(`test: node --test could not start: ${e.message}\n`);
  void end(1);
});
run.on("exit", (code, signal) => void end(stopped ? 128 + constants.signals[stopped] : (code ?? (signal ? 1 : 0))));
// Stopped (Ctrl-C, a kill, the terminal closed): the test files' processes end with everything they started, then the
// folder goes. A second signal ends the runner at once, its folder left to the next run.
for (const s of /** @type {const} */ (["SIGINT", "SIGTERM", "SIGHUP"]))
  process.on(s, () => {
    if (stopped) process.exit(128 + constants.signals[s]);
    stopped = s;
    void killTree(run);
  });

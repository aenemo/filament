// @ts-check
// A run's throwaway folders (test/helpers/scratch.js, t-parity-leak): its own folder goes as it exits, and one a run
// killed half way left goes at the next run's sweep, a live run's never.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse } from "node:path";
import { createInterface } from "node:readline";
import { SCRATCH, WORK_SCRATCH, alive, insideOf, scratchDir, sweepScratch, workScratchOf } from "./helpers/scratch.js";
import { until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const HELPER = new URL("./helpers/scratch.js", import.meta.url).href;

/**
 * A process that makes a stage's folder and says where; it stays until killed, or exits at once with `exits`.
 * @param {{ exits?: boolean }} [o] @returns {Promise<{ child: import("node:child_process").ChildProcess, dir: string }>}
 */
async function run({ exits = false } = {}) {
  const code = `import { scratchDir } from ${JSON.stringify(HELPER)}; console.log(scratchDir("filament-parity-")); ${exits ? "" : "setInterval(() => {}, 1000);"}`;
  const child = spawn(NODE, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const dir = await new Promise((done, fail) => {
    createInterface({ input: /** @type {any} */ (child.stdout) }).once("line", done);
    child.once("exit", (c) => fail(new Error(`it ended (${c}) before it said its folder`)));
  });
  return { child, dir: String(dir) };
}

/** @param {import("node:child_process").ChildProcess} child */
const ended = (child) => (child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((r) => child.once("exit", r)));

describe("a run's throwaway folders (test/helpers/scratch.js)", () => {
  // (fails before: yes — 36 parity stages had piled up in %TEMP% by 11-27, each from a run killed before its stop)
  test("a run killed half way leaves its folder only until the next sweep; a live run's stays; one that exits takes its own", async () => {
    const mine = scratchDir("filament-parity-");
    const killed = await run();
    const live = await run();
    try {
      assert.equal(dirname(dirname(killed.dir)), SCRATCH, "under the run's own folder there");
      killed.child.kill();
      await ended(killed.child);
      await until(() => !alive(/** @type {number} */ (killed.child.pid)), "the killed run's process to be gone");
      assert.ok(existsSync(killed.dir), "killed, it never ran its exit");
      const gone = await sweepScratch();
      assert.ok(gone.includes(dirname(killed.dir)), `swept: ${gone.join(", ")}`);
      assert.deepEqual([existsSync(killed.dir), existsSync(live.dir), existsSync(mine)], [false, true, true], "a live run's and this one's own stay");
    } finally {
      live.child.kill();
      await ended(live.child);
    }
    const done = await run({ exits: true });
    await ended(done.child);
    assert.equal(existsSync(dirname(done.dir)), false, "it took its own as it exited");
  });

  // (fails before: yes — a parity probe's agents worked in the system's temp, which on Windows lies in the person's
  // home, and Claude Code and Cursor's CLI read the instruction files of every folder above their own: the person's)
  test("the folders a probe's agents work in lie outside the person's home, a run's own under its own folder there", () => {
    const home = homedir();
    assert.equal(insideOf(workScratchOf(home, join(home, "AppData", "Local", "Temp"), ""), home), false, "a temp in the home leaves them outside it");
    const outside = join(parse(home).root, "probe-temp-outside");
    assert.equal(workScratchOf(join(parse(home).root, "probe-home"), outside, ""), join(outside, "filament-scratch"), "a temp outside the home keeps them");
    assert.deepEqual([insideOf(join(home, "a", "b"), home), insideOf(home, home), insideOf(`${home}-other`, home), insideOf(dirname(home), home)], [true, true, false, false]);
    const dir = scratchDir("filament-parity-", WORK_SCRATCH);
    assert.equal(dirname(dirname(dir)), WORK_SCRATCH, "under the run's own folder there");
  });

  // (fails before: yes — B2 §3: in a test run whose temp lay in the home, a probe's folders went to ProgramData, out of
  // the run's folder, which the run removes as it ends, and onto the system drive whatever drive the run was given)
  test("in a run's own folder (FILAMENT_TEST_TMP), the folders a probe's agents work in are the run's, wherever it lies", () => {
    const home = homedir();
    const run = join(home, "AppData", "Local", "Temp", "filament-test-1-abcdef");
    assert.equal(workScratchOf(home, dirname(run), run), join(run, "filament-scratch"));
    const named = process.env.FILAMENT_TEST_TMP;
    if (named) assert.equal(insideOf(WORK_SCRATCH, named), true, `${WORK_SCRATCH} in ${named}`);
  });
});

// @ts-check
// A test file that runs until it is stopped (test-run-folder.test.js): it leaves a link in its temp folder to a folder
// outside the run's (FILAMENT_TEST_OUTSIDE) — a junction on Windows —, then says it is ready in a file there, its
// process's id in it.
import { test } from "node:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a link left in the temp folder, then running on", async () => {
  const dir = join(tmpdir(), "held");
  mkdirSync(dir);
  symlinkSync(String(process.env.FILAMENT_TEST_OUTSIDE), join(dir, "outside"), "junction");
  writeFileSync(join(tmpdir(), "ready"), String(process.pid));
  await new Promise((r) => setTimeout(r, 10 * 60_000));
});

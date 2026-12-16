// @ts-check
// A test file that leaves its temp folder full (test-run-folder.test.js): a folder with a file, and in it a link to a
// folder outside the run's (FILAMENT_TEST_OUTSIDE) — a junction on Windows —, through which it says where its temp
// folder was (temp.txt).
import { test } from "node:test";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a folder and a link left in the temp folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "left-"));
  writeFileSync(join(dir, "left.txt"), "left");
  symlinkSync(String(process.env.FILAMENT_TEST_OUTSIDE), join(dir, "outside"), "junction");
  writeFileSync(join(dir, "outside", "temp.txt"), tmpdir());
});

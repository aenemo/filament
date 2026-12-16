// @ts-check
// A test file that fails (test-run-folder.test.js), having left a folder and a link to a folder outside the run's
// (FILAMENT_TEST_OUTSIDE) — a junction on Windows — in its temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a folder and a link left, then a failure", () => {
  const dir = mkdtempSync(join(tmpdir(), "left-"));
  writeFileSync(join(dir, "left.txt"), "left");
  symlinkSync(String(process.env.FILAMENT_TEST_OUTSIDE), join(dir, "outside"), "junction");
  assert.fail("this test file fails");
});

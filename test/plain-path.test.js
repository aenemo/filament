// @ts-check
// A file's permission bits where git keeps it executable or not (files/plain-path.js `gitMode`), which a rewind's
// write and a worktree set's both set: execute where read is, the rest as the umask left them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gitMode } from "../src/files/plain-path.js";

// (fails before: no — a guard the review of group A's test table asked for: the bits a write sets back, not only those
// it clears)
test("an executable file's mode gets execute wherever it has read, the umask's bits kept; one that is not loses execute", () => {
  assert.deepEqual([0o644, 0o640, 0o600, 0o444].map((m) => gitMode(m, true)), [0o755, 0o750, 0o700, 0o555]);
  assert.deepEqual([0o755, 0o750, 0o700, 0o644].map((m) => gitMode(m, false)), [0o644, 0o640, 0o600, 0o644]);
});

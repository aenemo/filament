// @ts-check
// npm test's runner (scripts/test.mjs, test/helpers/stall.js): a test file held open by what it left ends a moment past
// its tests, named and failed, and the run goes on; one still closing what its teardown began is no stall.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { killTree } from "../src/adapters/tools/kill-tree.js";
import { NODE } from "./helpers/runtime.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** The grace this run gives a file once its tests ended, short for the test. */
const GRACE_MS = 1500;
/** Past this the run under test is taken as stalled, ended and failed. */
const RUN_BOUND_MS = 90_000;

/**
 * `npm test -- <files>` in a process of its own, as a person runs it: its exit code, everything it printed, how long
 * it took. The runner this test runs in marks its own files' processes (NODE_TEST_CONTEXT): the run under test is no
 * such file. @param {string[]} files
 */
const runOf = (files) =>
  new Promise((done) => {
    const { NODE_TEST_CONTEXT: _runner, ...env } = process.env;
    const started = Date.now();
    const run = spawn(NODE, [join(ROOT, "scripts", "test.mjs"), ...files], { cwd: ROOT, env: { ...env, FILAMENT_TEST_STALL_MS: String(GRACE_MS) }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    run.stdout.on("data", (c) => (out += c));
    run.stderr.on("data", (c) => (out += c));
    const bound = setTimeout(() => void killTree(run), RUN_BOUND_MS);
    run.on("exit", (code) => {
      clearTimeout(bound);
      done({ code, out, ms: Date.now() - started });
    });
  });

/** @type {Promise<any> | null} */
let ran = null;
/** One run of the fixtures, which every test reads. @returns {Promise<{ code: number | null, out: string, ms: number }>} */
const both = () => (ran ||= runOf(["test/fixtures/stall/held.mjs", "test/fixtures/stall/closing.mjs", "test/fixtures/stall/timer.mjs"]));

// (fails before: yes — `node --test` waited on a file whose fake server kept a request open with no end: npm test
// stalled 8 minutes on agent-parity's relay test on 11-28, and a file like held.mjs held it until it was killed)
test("a file held open by a request it left ends a moment past its tests, naming what holds it, and fails", { timeout: RUN_BOUND_MS + 30_000 }, async () => {
  const r = await both();
  assert.ok(r.ms < RUN_BOUND_MS, `the run ended by itself (${r.ms} ms):\n${r.out}`);
  assert.equal(r.code, 1, r.out);
  const said = r.out.split(/\r?\n/).find((l) => l.startsWith("[stall] ") && l.includes("held.mjs"));
  assert.ok(said, r.out);
  assert.match(said, /held\.mjs still ran 1\.5 s after its tests ended, held by .*TCPSocketWrap.*\. Close it in the test's own teardown\.$/);
  assert.match(r.out, /✔ a request left open on a fake server/, "its test itself passed: the file fails for what it left");
});

// (fails before: yes — a stall said "held by Timeout" and no more: mcp-client.test.js's of 12-01, seen in two runs of
// five, named neither the timer nor its maker)
test("a file held by timers it left names where each was made, through the global and node:timers alike", { timeout: RUN_BOUND_MS + 30_000 }, async () => {
  const r = await both();
  const lines = r.out.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith("[stall] ") && l.includes("timer.mjs"));
  assert.ok(at >= 0, r.out);
  assert.match(lines[at], /timer\.mjs still ran 1\.5 s after its tests ended, held by 2 Timeout\. Close it in the test's own teardown\.$/);
  assert.deepEqual(
    lines.slice(at + 1, at + 3).map((l) => l.replace(/\\/g, "/")),
    ["[stall]   an interval of 60000 ms, made at TestContext.<anonymous> (test/fixtures/stall/timer.mjs:7:3)", "[stall]   a timer of 120000 ms, made at TestContext.<anonymous> (test/fixtures/stall/timer.mjs:8:3)"],
    r.out,
  );
});

// (fails before: no — held: a file whose process ends by itself a moment after its tests, as one still closing what
// its teardown began does, is said nothing of)
test("a file still closing what its teardown began is no stall: it passes, and nothing is said of it", { timeout: RUN_BOUND_MS + 30_000 }, async () => {
  const r = await both();
  assert.match(r.out, /✔ a program that runs on, started/, r.out);
  assert.ok(!r.out.split(/\r?\n/).some((l) => l.startsWith("[stall] ") && l.includes("closing.mjs")), r.out);
});

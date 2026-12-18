// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createSpawnPool, execFileOffThread, SPAWN_CHANNEL } from "../src/adapters/git/spawn-pool.js";
import { holdFiles } from "./helpers/held-files.js";
import { SELF, selfEnv } from "./helpers/runtime.js";

const git = spawnSync("git", ["--version"], { windowsHide: true }).status === 0;
const options = { windowsHide: true, timeout: 10_000 };

/** Give the pool and its sweep their own disposable folder. @param {import("node:test").TestContext} t */
function isolated(t) {
  const dir = mkdtempSync(join(tmpdir(), "filament-git-files-"));
  const saved = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR };
  Object.assign(process.env, { TMP: dir, TEMP: dir, TMPDIR: dir });
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name));
    rmdirSync(dir);
  });
  return dir;
}

test("a reused process, thread and call number leaves both old outputs intact, including a locked name", { skip: !git }, async (t) => {
  const dir = isolated(t);
  const pool = createSpawnPool({ threads: 1 });
  let thread = 0;
  const seen = (/** @type {any} */ m) => {
    if (m.event === "start") thread = m.thread;
  };
  const starts = channel(SPAWN_CHANNEL);
  starts.subscribe(seen);
  try {
    assert.equal((await pool.execFile("git", ["--version"], options)).failure, null);
  } finally {
    starts.unsubscribe(seen);
  }
  assert.ok(thread > 0);
  const old = [`filament-spawn-${process.pid}-${thread}-2.stderr`, `filament-spawn-${process.pid}-${thread}-3.stdout`];
  for (const name of old) writeFileSync(join(dir, name), "kept");
  const release = process.platform === "win32" ? await holdFiles([join(dir, old[0])]) : null;
  try {
    for (let i = 0; i < old.length; i++) {
      const r = await pool.execFile("git", ["--version"], options);
      assert.equal(r.failure, null);
      assert.match(r.stdout, /^git version/);
    }
  } finally {
    await release?.();
  }
  assert.deepEqual(readdirSync(dir).sort(), old);
  for (const name of old) assert.equal(readFileSync(join(dir, name), "utf8"), "kept");
});

test("locked files of a dead process add no per-call wait after the sweep", { skip: !git || process.platform !== "win32" }, async (t) => {
  const dir = isolated(t);
  const left = Array.from({ length: 6 }, (_, i) => join(dir, `filament-spawn-999999996-1-${i + 1}.stdout`));
  const swept = join(dir, "filament-spawn-999999996-1-7.stderr");
  for (const path of [...left, swept]) writeFileSync(path, "held");
  const release = await holdFiles(left);
  /** @type {number[]} */
  const times = [];
  let first = 0;
  try {
    for (const path of left) assert.throws(() => unlinkSync(path), { code: /^(EBUSY|EPERM|EACCES)$/ });
    assert.equal((await execFileOffThread("git", ["--version"], options)).failure, null);
    const start = performance.now();
    for (let i = 0; i < 70; i++) {
      if (i === 35) {
        for (let n = 0; n < 100 && existsSync(swept); n++) await delay(25);
        assert.equal(existsSync(swept), false, "the sweep ran before the second half");
      }
      const before = performance.now();
      const r = await execFileOffThread("git", ["--version"], options);
      times.push(performance.now() - before);
      if (before - start < 1000) first++;
      assert.equal(r.failure, null);
      assert.match(r.stdout, /^git version/);
    }
  } finally {
    await release();
  }
  const median = (/** @type {number[]} */ values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const baseline = median(times.slice(0, first));
  const after = median(times.slice(35));
  const slow = times.filter(ms => ms >= 2 * baseline);
  t.diagnostic(`${process.version} first ${first} median ${baseline.toFixed(1)} ms, last 35 median ${after.toFixed(1)} ms, max ${Math.max(...times).toFixed(1)} ms`);
  // Run this file by itself for the individual limit. Parallel suites compete for process starts.
  if (!process.env.NODE_TEST_CONTEXT) assert.deepEqual(slow, []);
  assert.ok(after < 2 * baseline, "the second half stays within twice the first second's median");
});

test("the sweep survives losing the pool's first thread before it reports a start", { skip: !git }, async (t) => {
  const dir = isolated(t);
  const path = join(dir, "filament-spawn-999999996-1-7.stderr");
  writeFileSync(path, "old");
  const pool = createSpawnPool({ url: new URL("./fixtures/spawn-thread-dies-before-told.js", import.meta.url), threads: 1 });
  const result = await pool.execFile("git", ["--version"], options);
  assert.equal(result.failure?.code, "ERR_SPAWN_THREAD");
  for (let n = 0; n < 150 && readdirSync(dir).length; n++) await delay(25);
  assert.deepEqual(readdirSync(dir), []);
});

test("a command can exit between batches of a sweep already under way", (t) => {
  const dir = isolated(t);
  for (let i = 0; i < 40; i++) writeFileSync(join(dir, `filament-spawn-999999996-1-${i}.stdout`), "old");
  const url = new URL("../src/adapters/git/spawn-cleanup.js", import.meta.url).href;
  const source = `import { outputCleanup } from ${JSON.stringify(url)};
    void outputCleanup().sweep(process.argv[1]).then(() => { process.exitCode = 2; });`;
  const p = spawnSync(SELF, ["--input-type=module", "-e", source, dir], { env: selfEnv(),
    windowsHide: true, timeout: 10_000, encoding: "utf8",
  });
  assert.equal(p.status, 0, p.stderr || "the process waited for the entire sweep");
  assert.ok(readdirSync(dir).length > 0);
});

test("an idle pool retries a transient lock and gives up on a persistent one", { skip: !git || process.platform !== "win32" }, async (t) => {
  const dir = isolated(t);
  const free = join(dir, "filament-spawn-999999996-1-1-0123456789abcdef.stdout");
  const busy = join(dir, "filament-spawn-999999996-1-2.stderr");
  const swept = join(dir, "filament-spawn-999999996-1-3.stdout");
  for (const path of [free, busy, swept]) writeFileSync(path, "held");
  const pool = createSpawnPool({ threads: 1 });
  const armed = t.mock.method(globalThis, "setInterval");
  const cleared = t.mock.method(globalThis, "clearInterval");
  const releaseBusy = await holdFiles([busy]);
  try {
    const release = await holdFiles([free]);
    try {
      assert.equal((await pool.execFile("git", ["--version"], options)).failure, null);
      for (let n = 0; n < 100 && existsSync(swept); n++) await delay(25);
      assert.equal(existsSync(swept), false);
      assert.equal(existsSync(free), true);
    } finally {
      await release();
    }
    // Three retries at increasing intervals, with no calls to trigger them.
    await delay(7000);
    assert.equal(existsSync(free), false);
    assert.equal(existsSync(busy), true);
    const timers = armed.mock.calls.map((c) => c.result);
    assert.ok(timers.length > 0);
    for (const timer of timers) assert.ok(cleared.mock.calls.some((c) => c.arguments[0] === timer), "no retries remain");
  } finally {
    await releaseBusy();
  }
  assert.equal((await pool.execFile("git", ["--version"], options)).failure, null);
  assert.equal(readFileSync(busy, "utf8"), "held", "a later call never retries an abandoned file");
});

// @ts-check
// A folder deleted with its tries bounded (files/remove-tree.js), the start's sweep of the agents' folders
// trying each once, and nothing in src/ or scripts/ handing Node's own retries to a recursive rm, which tries each
// folder of the tree again inside each try. A file a running program holds is one Windows refuses to delete; elsewhere
// a running program's file goes, so the held cases run on Windows alone.
import { removeTree } from "../src/files/remove-tree.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createInstalls } from "../src/adapters/agents/installs.js";
import { removeDirs, until } from "./helpers/wait.js";

const win = process.platform === "win32";
const HELD_ONLY = !win && "Windows alone refuses to delete a running program's file";

/**
 * A program running from `folder` until its end, so Windows holds its file: ping's own copy, pinging this computer for
 * a minute. → its end, once it has exited.
 * @param {string} folder @returns {Promise<() => Promise<void>>}
 */
async function holding(folder) {
  mkdirSync(folder, { recursive: true });
  const exe = join(folder, "held.exe");
  copyFileSync(join(process.env.SystemRoot || "C:\\Windows", "System32", "PING.EXE"), exe);
  const child = spawn(exe, ["-n", "60", "127.0.0.1"], { stdio: "ignore", windowsHide: true });
  await new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  return () =>
    new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once("exit", () => resolve());
      child.kill();
    });
}

// (fails before: yes — a new helper)
test("a tree goes whole, and a path not there is gone already", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-remove-tree-"));
  try {
    mkdirSync(join(dir, "a", "b", "c"), { recursive: true });
    writeFileSync(join(dir, "a", "b", "c", "f"), "x");
    writeFileSync(join(dir, "a", "g"), "y");
    await removeTree(join(dir, "a"), { tries: 3, delayMs: 10 });
    assert.equal(existsSync(join(dir, "a")), false);
    await removeTree(join(dir, "never"));
  } finally {
    await removeDirs(dir);
  }
});

// (fails before: yes — Node's maxRetries 4 with retryDelay 50 took 16 s here, (4 + 1)³ tries of the held file in all,
// where its waits are 0.5 s; a removal with the old option fails the bound)
test("a file a running program holds three folders down: tried again as a whole alone, so its waits are its bound; what came free is gone, and it goes once the program ends", { skip: HELD_ONLY, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-remove-tree-"));
  const top = join(dir, "1.4.5");
  const end = await holding(join(top, "program"));
  try {
    mkdirSync(join(top, "other"), { recursive: true });
    writeFileSync(join(top, "other", "x"), "free");
    writeFileSync(join(top, "notes.txt"), "free");
    const t0 = Date.now();
    const err = await removeTree(top, { tries: 4, delayMs: 50 }).then(
      () => null,
      (/** @type {any} */ e) => e,
    );
    const ms = Date.now() - t0;
    assert.ok(err && ["EPERM", "EBUSY"].includes(err.code), `refused for the held file: ${err?.code || err}`);
    assert.ok(ms < 2_000, `four tries 50 ms apart wait 0.5 s; this one took ${ms} ms`);
    assert.deepEqual(readdirSync(top), ["program"], "what came free is gone");
    assert.deepEqual(readdirSync(join(top, "program")), ["held.exe"]);
    await end();
    await until(
      () => removeTree(top, { tries: 4, delayMs: 50 }).then(() => !existsSync(top), () => false),
      "the folder to go once its program ended",
    );
  } finally {
    await end();
    await removeDirs(dir);
  }
});

// (fails before: yes — the sweep's removal tried each folder of the tree ten times inside each of its own ten tries, 300 ms
// longer each time: about 37 minutes on an agent's old version that an earlier Filament's process still ran from, and a
// release's first start waited for the sweep before it updated the agents, their turns with it)
test("at start, an agent's old version a program from before still runs from is tried once: the sweep ends at once, says so, and the folder goes at a start after the program ended", { skip: HELD_ONLY, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-installs-"));
  /** @type {string[]} */
  const logs = [];
  const ins = createInstalls({ dir, log: (level, msg) => void logs.push(`${level} ${msg}`) });
  mkdirSync(join(dir, "p", "2.0.0"), { recursive: true });
  writeFileSync(join(dir, "p", "2.0.0", "x"), "");
  writeFileSync(join(dir, "p", "install.json"), JSON.stringify({ id: "p", version: "2.0.0", way: "npx", package: "p", command: join(dir, "p", "2.0.0", "x"), args: [], env: {}, at: 1 }));
  const end = await holding(join(dir, "p", "1.0.0", "program"));
  try {
    const t0 = Date.now();
    await ins.sweep();
    const ms = Date.now() - t0;
    assert.ok(ms < 2_000, `the sweep took ${ms} ms`);
    assert.ok(existsSync(join(dir, "p", "1.0.0", "program", "held.exe")), "the held folder stays");
    assert.ok(logs.some((l) => l.startsWith(`warn agents: ${join(dir, "p", "1.0.0")} could not be deleted`)), logs.join("\n"));
    await end();
    await until(async () => (await ins.sweep(), !existsSync(join(dir, "p", "1.0.0"))), "the old version to go at a start once its program ended");
    assert.deepEqual(readdirSync(join(dir, "p")).sort(), ["2.0.0", "install.json"]);
  } finally {
    await end();
    await removeDirs(dir);
  }
});

// (fails before: yes — nine removals in src/, ten in scripts/ and one in test/ handed Node a recursive rm's maxRetries)
test("nothing in src/, scripts/ or test/ hands Node's own retries to a recursive rm: remove-tree.js bounds them", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  /** @type {string[]} */
  const offenders = [];
  /** @param {string} folder */
  const walk = (folder) => {
    for (const e of readdirSync(folder, { withFileTypes: true })) {
      const p = join(folder, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules") walk(p);
      } else if (/\.[cm]?js$/.test(e.name)) {
        for (const [o] of readFileSync(p, "utf8").matchAll(/\{[^{}]*\}/g))
          if (/\brecursive\s*:\s*true\b/.test(o) && /\bmaxRetries\b/.test(o)) offenders.push(`${relative(root, p)}: ${o.replace(/\s+/g, " ")}`);
      }
    }
  };
  for (const f of ["src", "scripts", "desktop", "test"]) walk(join(root, f));
  assert.deepEqual(offenders, []);
});

// (fails before: yes — the services removed their folders with Node's retries themselves,
// so server.js hands them remove-tree.js, and one it stopped handing would leave them a single try)
test("server.js hands the bounded removal to the services that delete folders", () => {
  const server = readFileSync(new URL("../src/server.js", import.meta.url), "utf8");
  assert.match(server, /createCopies\(\{[^}]*removeFolder: \(f\) => removeTree\(f,/);
  assert.match(server, /createAppSql\(\{[^}]*\bremoveTree\b/);
  assert.match(server, /createAppRuns\(\{[^}]*\bremoveTree\b/);
});

// @ts-check
// The app takes over the Filament the JetBrains plugin runs on its data folder (desktop/lib/takeover.js; the owner's of
// 12-11: people who try Filament in their IDE come to the app after, and that must not break them): asked to stop once
// no turn runs, again while one does; the app's own started once it has ended — its port free, its start lock let go
// (src/cli/listening.js `startLockHeld`). One newer than the app is left to its own update.
// (fails before: yes — the app attached to the plugin's Filament for good: its updates off, the plugin's server build
// running under it)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createTakeover, takesOver, TAKEOVER_ASK_MS } from "../desktop/lib/takeover.js";
import { START_LOCK, startLockHeld } from "../src/cli/listening.js";
import { removeDirs } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

test("taken over: the plugin's Filament on the app's folder, no newer than the app; never a service's, the app's or one by hand", () => {
  const found = (/** @type {string | null} */ supervisor, version = "0.9.92") => /** @type {const} */ ({ kind: "attach", version, dataDir: "/d", supervisor });
  assert.equal(takesOver(found("plugin"), "0.9.92"), true, "the same version");
  assert.equal(takesOver(found("plugin", "0.9.91"), "0.9.92"), true, "an older one");
  assert.equal(takesOver(found("plugin", "0.9.93"), "0.9.92"), false, "a newer one waits for the app's own update");
  for (const s of [null, "systemd", "service", "desktop", "tray"]) assert.equal(takesOver(found(s), "0.9.92"), false, String(s));
  assert.equal(takesOver({ kind: "start" }, "0.9.92"), false);
  assert.equal(takesOver({ kind: "refuse", why: "x" }, "0.9.92"), false);
});

/** A takeover on a clock of the test's, its calls kept: `answers` says what each ask of /api/shutdown gets. */
function rig(/** @type {number[]} */ answers) {
  let t = 1_000;
  let ended = false;
  /** @type {any[]} */
  const asked = [];
  /** @type {string[]} */
  const said = [];
  let started = 0;
  const takeover = createTakeover({
    ask: async (path, init) => {
      asked.push({ path, method: init?.method, body: JSON.parse(String(init?.body)) });
      return new Response("{}", { status: answers.shift() ?? 200 });
    },
    ended: async () => ended,
    start: () => void started++,
    log: (l) => void said.push(l),
    now: () => t,
  });
  return {
    takeover,
    asked,
    said,
    started: () => started,
    end: () => void (ended = true),
    later: (/** @type {number} */ ms) => void (t += ms),
  };
}

test("asked to stop once idle; a turn that runs is waited out, asked again every 30 s; once it has ended, the app's own starts", async () => {
  const r = rig([409, 409, 200]);
  assert.equal(await r.takeover.step(), "busy");
  assert.deepEqual(r.asked, [{ path: "/api/shutdown", method: "POST", body: { ifIdle: true } }], "once idle: never a turn cut");
  assert.equal(await r.takeover.step(), "idle", "not asked again at once");
  r.later(TAKEOVER_ASK_MS);
  assert.equal(await r.takeover.step(), "busy");
  r.later(TAKEOVER_ASK_MS);
  assert.equal(await r.takeover.step(), "asked");
  assert.equal(r.asked.length, 3);
  assert.equal(r.said.filter((l) => /runs a turn/.test(l)).length, 1, "the turn it ran said once");
  assert.equal(await r.takeover.step(), "waits", "said it stops: not started before it has ended");
  assert.equal(r.started(), 0);
  r.end();
  assert.equal(await r.takeover.step(), "started");
  assert.equal(r.started(), 1);
});

test("one that said it stops and has not ended in 30 s — started again by an old plugin, or slow — is asked again; a failed ask is tried at the next turn of 30 s", async () => {
  const r = rig([200, 200]);
  assert.equal(await r.takeover.step(), "asked");
  r.later(TAKEOVER_ASK_MS - 1);
  assert.equal(await r.takeover.step(), "waits");
  r.later(1);
  assert.equal(await r.takeover.step(), "asked", "asked again");
  assert.equal(r.asked.length, 2);
  const down = createTakeover({ ask: async () => Promise.reject(new Error("refused")), ended: async () => false, start: () => assert.fail("never started"), log: () => {} });
  assert.equal(await down.step(), "idle");
});

test("the start lock is held while its holder runs: a lock whose process is gone, or none, is held by no one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-takeover-"));
  try {
    assert.equal(await startLockHeld(dir), false, "no lock");
    writeFileSync(join(dir, START_LOCK), `${JSON.stringify({ pid: process.pid })}\n`);
    assert.equal(await startLockHeld(dir), true, "this process holds it");
    const child = spawn(NODE, ["-e", ""], { stdio: "ignore" });
    const pid = /** @type {number} */ (child.pid);
    await new Promise((r) => child.on("exit", r));
    writeFileSync(join(dir, START_LOCK), `${JSON.stringify({ pid })}\n`);
    assert.equal(await startLockHeld(dir), false, "its process ended");
  } finally {
    await removeDirs(dir);
  }
});

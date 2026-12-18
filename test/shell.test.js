// @ts-check
// HarnessV3-Tools TL1: the shells the command hands run (adapters/tools/shell.js). Which shell is found (Git Bash on
// Windows, cmd.exe without it, bash or sh elsewhere; PowerShell beside it on Windows), that a command reaches Git Bash
// byte for byte, that stopping a command stops everything it started — the forks Windows' process tree loses, and a
// shell started inside another — and how a PowerShell script runs: UTF-8, plain-text errors with the script's own line
// numbers, -Command's exit codes, no file left behind. The cmd.exe fallback runs for real through an injected shell.
// What runs on this machine is skipped where its shell is not here; nothing here stops a process it did not start.
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, utimesSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { findGitBash, resolveShell, resolvePowerShell, msysQuote, psScriptText, SHELL, POWERSHELL, SHELL_TAG, PS_SCRIPT_NAME, STOP_MS, commandGroup, startCommand, stopRounds, stopTagged, endTreesOf } from "../src/adapters/tools/shell.js";
import { EventEmitter } from "node:events";
import { KILL_MS, TASKKILL_MS, endsCarriedOut } from "../src/adapters/tools/kill-tree.js";
import { runHand as runHandRaw, safeEnv, sweepSpills, disposeBackgroundShells, powershellDescription, SHELLS_STOP_MS } from "../src/adapters/tools/hands.js";
import { DRAIN_MS, SHELL_STOP_MS, STOP_WAIT_MS } from "../src/core/stop-limits.js";
import { END_WAIT_MS } from "../desktop/lib/supervisor.js";
import { tools as serviceTools } from "../src/cli/service.js";
import { startApp } from "./helpers/app.js";
import { ruleFor, rulesFrom } from "../src/app/agent/rules.js";
import { gate, argSummary } from "../src/app/agent/tools.js";
import { permissionShape } from "../src/services/memory/permissions.js";
import { removeDirs, until } from "./helpers/wait.js";
import { runningWith } from "./helpers/processes.js";
import { windowsTable } from "../src/adapters/tools/proc-tree.js";
import { NODE, SELF, selfEnv } from "./helpers/runtime.js";

/** hands.js is untyped JS: its options are real, the inferred signature just does not know them. @type {(name: string, input: any, o: any) => Promise<string>} */
const runHand = /** @type {any} */ (runHandRaw);
const GIT_BASH = SHELL.kind === "git-bash";
const WIN = process.platform === "win32";
const root = mkdtempSync(join(tmpdir(), "filament-shell-"));
after(async () => {
  await disposeBackgroundShells();
  await removeDirs(root);
});

/** A fake filesystem for the resolvers: these files exist, nothing else. @param {string[]} files */
const only = (files) => (/** @type {string} */ p) => files.includes(p);

describe("which shell runs", () => {
  test("Git Bash is found from the git on the PATH — Git's cmd, bin or mingw64\\bin — then in the usual install folders; never WSL's bash", () => {
    const launcher = "C:\\Tools\\Git\\bin\\bash.exe";
    for (const gitDir of ["C:\\Tools\\Git\\cmd", "C:\\Tools\\Git\\bin", "C:\\Tools\\Git\\mingw64\\bin"])
      assert.equal(findGitBash({ env: { Path: `C:\\Windows\\System32;${gitDir}` }, isFile: only([win32.join(gitDir, "git.exe"), launcher]) }), launcher, gitDir);
    assert.equal(findGitBash({ env: { PATH: '"C:\\Tools\\Git\\cmd"' }, isFile: only(["C:\\Tools\\Git\\cmd\\git.exe", launcher]) }), launcher, "a quoted PATH entry");
    const pf = "C:\\Program Files\\Git\\bin\\bash.exe";
    assert.equal(findGitBash({ env: { PATH: "", ProgramFiles: "C:\\Program Files" }, isFile: only([pf]) }), pf, "no git on the PATH: Program Files");
    const user = "C:\\Users\\ada\\AppData\\Local\\Programs\\Git\\bin\\bash.exe";
    assert.equal(findGitBash({ env: { LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local" }, isFile: only([user]) }), user, "a per-user install");
    assert.equal(findGitBash({ env: { PATH: "C:\\Windows\\System32" }, isFile: only(["C:\\Windows\\System32\\bash.exe"]) }), null, "WSL's bash is not Git Bash");
  });

  test("the bash tool's shell: Git Bash, else cmd.exe, on Windows; /bin/bash, else /bin/sh, elsewhere", () => {
    const env = { PATH: "C:\\Git\\cmd", SystemRoot: "D:\\Win" };
    assert.deepEqual(resolveShell({ platform: "win32", env, isFile: only(["C:\\Git\\cmd\\git.exe", "C:\\Git\\bin\\bash.exe"]) }), { kind: "git-bash", name: "Git Bash", file: "C:\\Git\\bin\\bash.exe" });
    assert.deepEqual(resolveShell({ platform: "win32", env, isFile: only([]) }), { kind: "cmd", name: "cmd.exe", file: "D:\\Win\\System32\\cmd.exe" });
    assert.deepEqual(resolveShell({ platform: "linux", env: {}, isFile: only(["/bin/bash"]) }), { kind: "bash", name: "bash", file: "/bin/bash" });
    assert.deepEqual(resolveShell({ platform: "darwin", env: {}, isFile: only([]) }), { kind: "sh", name: "sh", file: "/bin/sh" });
  });

  test("the powershell tool's PowerShell: pwsh on the PATH, else Windows PowerShell 5.1; none elsewhere", () => {
    const legacy = "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const env = { PATH: "C:\\PS7", SYSTEMROOT: "D:\\Win" };
    assert.deepEqual(resolvePowerShell({ platform: "win32", env, isFile: only(["C:\\PS7\\pwsh.exe", legacy]) }), { kind: "pwsh", name: "PowerShell 7 (pwsh)", file: "C:\\PS7\\pwsh.exe" });
    assert.deepEqual(resolvePowerShell({ platform: "win32", env, isFile: only([legacy]) }), { kind: "powershell", name: "Windows PowerShell 5.1", file: legacy });
    assert.equal(resolvePowerShell({ platform: "win32", env, isFile: only([]) }), null);
    assert.equal(resolvePowerShell({ platform: "linux", env, isFile: only(["C:\\PS7\\pwsh.exe"]) }), null);
    assert.match(powershellDescription({ kind: "powershell", name: "", file: "" }), /It is Windows PowerShell 5\.1: no &&, \|\| \(use ; and if \(\$\?\) \{ … \}\), no ternary, no \?\?/);
    assert.match(powershellDescription({ kind: "pwsh", name: "", file: "" }), /It is PowerShell 7 \(pwsh\): &&, \|\|, the ternary and \?\? work\./);
  });
});

describe("a command reaches Git Bash byte for byte (TL-D2)", () => {
  test("the quoting: in double quotes, every backslash and double quote escaped", () => {
    assert.equal(msysQuote('say "hi" C:\\x\\'), '"say \\"hi\\" C:\\\\x\\\\"');
    assert.equal(msysQuote("it's src/* {a,b} ~"), '"it\'s src/* {a,b} ~"', "nothing else is touched: inside double quotes MSYS globs and expands nothing");
  });

  // (fails before: Node left a command without a space unquoted, and MSYS globbed it, expanded its braces and ~,
  // stripped its single quotes and split it at a newline — probed 2026-10-02)
  test("hostile text comes back exactly through a quoted heredoc", { skip: !GIT_BASH && "no Git Bash on this machine" }, async () => {
    const hostile = ["*.js", "src/*", "{a,b}", "~", "it's", 'say "hi"', "back\\slash", "trailing\\", 'quote\\"mid', "C:\\path\\", "%PATH% !x ^y &z |w <v >u", "tab\there", "line1\nline2", "日本 héllo ✓", "$HOME `id` $(echo x)", "\\\\server\\share\\*", 'a\\\\"b', "'single' \"double\" 'mixed\""];
    for (const s of hostile) {
      const out = await runHand("bash", { command: `cat <<'FILAMENT_EOF'\n${s}\nFILAMENT_EOF` }, { root });
      assert.equal(out, s, JSON.stringify(s));
    }
  });
});

/** The processes whose command line carries a marker, as Windows' own table lists them — read only, never stopped here. */
const running = runningWith;
/**
 * A sleep length no other process on the machine carries: 40 seconds (or `s`) and a random fraction, so a leak ends on
 * its own. @param {number} [s]
 */
const marker = (s = 40) => `${s}.${String(Math.random()).slice(2, 11).padEnd(9, "7")}`;
/**
 * The stop a call began, carried out: the call answers as its stop begins, and the stop is kept among the ends under
 * way until it is (kill-tree.js `endsCarriedOut`), within its own limit (STOP_MS). Then one look at Windows' table
 * says what is left: polled through the stop, looks that take 6 to 11 s each beside 128 CPU-bound processes on 32
 * cores (12-02) would say when the last one answered, not when the forks ended.
 */
const stopCarriedOut = () => endsCarriedOut(STOP_MS);

describe("stopping a command stops everything it started (TL-D3)", { skip: !(GIT_BASH && POWERSHELL) && "needs Git Bash and PowerShell" }, () => {
  // (fails before: taskkill /T from the shell missed what bash forked — Windows' process tree loses MSYS forks)
  test("a timeout takes the shell and its forks", async () => {
    const m = marker();
    await assert.rejects(() => runHand("bash", { command: `(sleep ${m} &) ; sleep ${m}; echo never`, timeout: 2 }, { root }), /timed out after 2 seconds/);
    await stopCarriedOut();
    assert.deepEqual(await running(m), [], "nothing left once the timeout's stop was carried out");
  });

  // (fails with one round: a fork that lands between the scan and its kill outlives the stop; fails before, under load:
  // yes — each pass was cut at 5 s while it still killed, and three such left the last forks running; fails before,
  // idle: yes, one run in four — each process a pass found was told by its maps, some 0.25 s apiece, so the passes took
  // 23 to 26 s of their 26 and the slower ran out with forks left)
  test("a command forking as fast as it can is stopped with every fork, those that land while the stop runs too", async () => {
    const m = marker(120);
    await assert.rejects(() => runHand("bash", { command: `while :; do (sleep ${m} &); done`, timeout: 2 }, { root }), /timed out after 2 seconds/);
    // The timeout answers as the stop begins. Its passes through some 100 forks, each told by its open files and killed
    // the MSYS way, take this machine about 3.5 s idle (12-02): 60 s still ends well before a fork's 120 s sleep would
    // end it alone.
    await until(async () => (await running(m)).length === 0, "every forked sleep to be gone", { timeoutMs: 60_000 });
  });

  // (fails when every tagged process is killed the MSYS way: a Windows program's own children are not MSYS's to see.
  // The inner node is detached: Node's job object would otherwise end it with its parent, however that one died.)
  test("a Windows program the command started is stopped with the programs it started in turn", async () => {
    const m = marker();
    const command = `node -e "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 40000)', '${m}'], { stdio: 'ignore', detached: true }); setTimeout(() => {}, 60000)"`;
    await assert.rejects(() => runHand("bash", { command, timeout: 3 }, { root }), /timed out after 3 seconds/);
    // The call answers as the stop begins, so this wait holds the whole stop, whose first look starts Git Bash: slow
    // under load (8 s ran out in a 16-file run of 11-27). 25 s still ends well before the inner node's own 40 s.
    await until(async () => (await running(m)).length === 0, "node and the node it started to be gone", { timeoutMs: 25_000 });
  });

  // (fails before: what a process printed after the call answered — here one no stop reaches, ticking until the stop
  // lets the pipes go — still reached the answered call's live tail)
  test("an answered call reads no more: nothing printed after it answered reaches the call", async () => {
    const m = marker();
    let answered = false;
    /** @type {string[]} */
    const late = [];
    const command = `(env -i /usr/bin/bash -c ': ${m}; while :; do echo tick; /usr/bin/sleep 0.02; done' &); sleep ${m}`;
    const call = runHand("bash", { command, timeout: 1 }, { root, onOutput: (/** @type {string} */ t) => answered && late.push(t) });
    await assert.rejects(() => call.finally(() => (answered = true)), /timed out after 1 seconds/);
    await until(async () => (await running(m)).length === 0, "the ticking process to die on the pipe let go", { timeoutMs: 10_000 });
    assert.deepEqual(late, []);
  });

  // (fails before: the untagged process kept the call's pipe — and with it the test's own process — open for good)
  // It is silent through the stop, then writes every half second: a write that lands while the stop still runs (it
  // runs longer under load) is drained unread, and the first after the pipe is let go is the one it dies on.
  test("a process no stop reaches — it cleared its environment, so carries no tag — dies on the pipe the stop let go", async () => {
    const m = marker();
    const command = `(env -i /usr/bin/bash -c ': ${m}; /usr/bin/sleep 2.5; for i in {1..80}; do echo late; /usr/bin/sleep 0.5; done' &); sleep ${m}`;
    await assert.rejects(() => runHand("bash", { command, timeout: 1 }, { root }), /timed out after 1 seconds/);
    await until(async () => (await running(m)).length === 0, "the untagged process to die on its next write", { timeoutMs: 10_000 });
  });

  test("the turn's stop takes them too", async () => {
    const m = marker();
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1500).unref();
    await assert.rejects(() => runHand("bash", { command: `(sleep ${m} &) ; sleep ${m}` }, { root, signal: stop.signal }), /stopped with the turn/);
    await stopCarriedOut();
    assert.deepEqual(await running(m), [], "nothing left once the turn's stop was carried out");
  });

  test("bash_kill stops a background shell with what it left running under nohup, and says so only once it has", async () => {
    const m = marker();
    const started = await runHand("bash_background", { command: `nohup sleep ${m} >/dev/null 2>&1 & sleep ${m}`, grace: 1 }, { root });
    const id = String(/bg_[0-9a-z]+/.exec(started)?.[0]);
    await until(async () => (await running(m)).filter((p) => p.name === "sleep.exe").length === 2, "both sleeps to run", { timeoutMs: 8000 });
    assert.equal(await runHand("bash_kill", { id }, { root }), `Background shell ${id} stopped.`);
    assert.deepEqual(await running(m), [], "nothing left the moment bash_kill answered");
  });

  // (fails before: yes — PowerShell gone, nothing walked to what it started: no tag MSYS can read, no live tree for /T)
  test("a stop of a PowerShell command whose shell ended stops what it left running, started with Start-Process", async () => {
    const m = marker();
    const c = startCommand(/** @type {any} */ (POWERSHELL), `Start-Process -WindowStyle Hidden -FilePath '${NODE}' -ArgumentList '-e', '"setTimeout(() => {}, 40000) /*${m}*/"'`, { cwd: root, env: safeEnv() });
    await new Promise((r) => (c.proc.exitCode !== null ? r(undefined) : c.proc.once("exit", r)));
    await until(async () => (await running(m)).length === 1, "the node it started to run", { timeoutMs: 15_000 });
    assert.equal(await c.stop(), "");
    assert.deepEqual(await running(m), [], "nothing left the moment the stop answered");
  });

  /** The most the command's 80 forks are given: one takes Git Bash a second or more on a machine under load. */
  const FORKS_MS = 60_000;
  /** The test's own time: its forks, its sleeps counted, and Filament's stop at its longest (STOP_WAIT_MS). */
  const FORKS_TEST_MS = FORKS_MS + 15_000 + STOP_WAIT_MS;
  // (fails before: yes — Filament's stop gave its shells' stop 3 s, and one of a command that forked 40 sleeps takes this
  // machine about 8 s: cut with Filament's process, it left them running, and a stop of no forks at all takes about 4 s)
  test("Filament's own stop waits for its background shells' stop: nothing of a command that forked 40 sleeps is left when it returns", { timeout: FORKS_TEST_MS }, async () => {
    const m = marker();
    const forked = join(root, `forked-${m}`);
    const app = await startApp();
    try {
      // The command says once its loop has forked all 40: Git Bash forks slowly, seconds each on a loaded machine.
      await runHand("bash_background", { command: `for i in $(seq 1 40); do (sleep ${m} &); done; echo > 'forked-${m}'; sleep ${m}`, grace: 1 }, { root });
      await until(() => existsSync(forked) || null, "the command to fork its 40 sleeps", { timeoutMs: FORKS_MS });
      await until(async () => (await running(m)).filter((p) => p.name === "sleep.exe").length === 41, "the 41 sleeps to run", { timeoutMs: 15_000 });
    } finally {
      await app.stop();
    }
    assert.deepEqual(await running(m), [], "nothing left the moment Filament's stop returned");
  });

  // (fails before the tags pass safeEnv: the inner Filament's shell lost the outer tag, and its forks outlived the stop)
  test("a shell started inside another — an agent running Filament's own tests — is stopped with the outer one", async () => {
    const m = marker();
    const inner = join(root, "inner.mjs");
    const hands = pathToFileURL(fileURLToPath(new URL("../src/adapters/tools/hands.js", import.meta.url))).href;
    writeFileSync(inner, `import { runHand } from ${JSON.stringify(hands)};\nawait runHand("bash", { command: "(sleep ${m} &) ; sleep ${m}", timeout: 60 }, { root: ${JSON.stringify(root)} }).catch(() => {});\n`);
    await assert.rejects(() => runHand("bash", { command: `node "${inner.replace(/\\/g, "/")}"`, timeout: 4 }, { root }), /timed out after 4 seconds/);
    await until(async () => (await running(m)).length === 0, "the inner shell's forks to be gone", { timeoutMs: 8000 });
  });
});

describe("a Windows stop's rounds (TL-D3)", () => {
  /**
   * The rounds over looks that answer in turn (the last repeated), each kill answering as `kills` say (ran through or
   * not) and ending the shell either way, as a taskkill /T cut while it walked the shell's tree does: how many looks
   * there were and what each kill was given.
   * @param {import("../src/adapters/tools/shell.js").Scan[]} looks @param {boolean[]} [kills] @param {{ ended?: boolean }} [o]
   */
  const rounds = async (looks, kills = [], { ended = false } = {}) => {
    const shell = /** @type {any} */ (new EventEmitter());
    Object.assign(shell, { pid: 100, exitCode: ended ? 0 : null, signalCode: null, kill: () => true });
    /** @type {string[][]} */
    const killed = [];
    let scans = 0;
    await stopRounds(shell, {
      scan: async () => looks[Math.min(scans++, looks.length - 1)],
      kill: async (roots) => {
        const through = kills[killed.push(roots.map((r) => String(r.pid))) - 1] ?? true;
        shell.exitCode = 1;
        return { through, why: through ? "" : "taskkill did not finish in 10 s" };
      },
      gone: async (/** @type {any} */ p) => p.exitCode !== null,
    });
    return { scans, killed };
  };
  const none = { seen: [], programs: [], sure: true };
  /** A believed look that found the MSYS process `n` (and killed it). @param {number} n */
  const finds = (n) => ({ seen: [`msys${n}`], programs: [], sure: true });

  test("a look believed that found nothing ends it where the shell had ended as it began: else the shell is killed with what it started under it, and looked for once more", async () => {
    assert.deepEqual(await rounds([none]), { scans: 2, killed: [["100"]] });
    assert.deepEqual(await rounds([none], [], { ended: true }), { scans: 1, killed: [] }, "a shell that ended takes no kill, and one round");
  });

  test("another round while a look finds any: the programs it named killed with the shell", async () => {
    assert.deepEqual(await rounds([{ seen: ["7"], programs: [{ pid: 7, notAfter: 1 }], sure: true }, none]), { scans: 2, killed: [["100", "7"]] });
  });

  // (fails before: yes — a pass that timed out, or could not start, was taken for one that found nothing, and the stop
  // ended there: what Git Bash forked, which only the pass reaches, was left running)
  test("a look cut short is no proof that nothing is left: another round looks again", async () => {
    assert.deepEqual(await rounds([{ seen: [], programs: [], sure: false }, none]), { scans: 2, killed: [["100"]] });
  });

  // (fails before: yes — a taskkill that hung held the stop for good, and one that failed ended it all the same; and
  // one cut short after it had ended the shell, the rest of whose tree it had not reached, was taken as done)
  test("a kill cut short is no proof either, the shell gone or not: another round", async () => {
    assert.deepEqual(await rounds([none, none], [false, true]), { scans: 2, killed: [["100"]] });
  });

  // (fails before: yes — t-wmi-stop: copies-route's stop gave up 5.7 s in, "still being found on the last pass", its
  // five rounds spent with most of the passes' time left)
  test("rounds whose believed look finds what it started go on while there is time for one: five of the others at most", async () => {
    assert.deepEqual((await rounds([finds(1), finds(2), finds(3), finds(4), finds(5), finds(6), finds(7), none])).scans, 8, "seven rounds that found, then a clean one");
    assert.deepEqual((await rounds([finds(1), { seen: [], programs: [], sure: false }])).scans, 6, "one that found, then five that could not be believed");
  });

  // (fails before: yes — the review of t-wmi-stop: each round that found anything went on, so a process kill -9 could
  // not end, found at every pass, held the stop until the passes' time was over)
  test("a look that finds only what earlier looks found is getting nowhere: five such rounds at most", async () => {
    assert.deepEqual((await rounds([finds(1)])).scans, 6, "the first that found it, then five that found it again");
    const again = { seen: ["msys1", "77"], programs: [{ pid: 77 }], sure: true };
    assert.deepEqual((await rounds([finds(1), again, again])).scans, 7, "one more where a look found a program besides");
  });

  // (fails before: yes — no look was handed the processes earlier ones were cut on: each began its walk again and was
  // cut on the same one, and a process that never answered held up every process after it at every pass)
  test("a process a look was cut on is looked at last by each look after it, the one cut on most lately last of all", async () => {
    const shell = /** @type {any} */ (new EventEmitter());
    Object.assign(shell, { pid: 100, exitCode: null, signalCode: null, kill: () => true });
    const cut = (/** @type {string} */ stuck) => ({ seen: [], programs: [], sure: false, stuck });
    const looks = [cut("5"), cut("9"), cut("5"), none];
    /** @type {string[][]} */
    const handed = [];
    await stopRounds(shell, {
      scan: async (_round, _until, last) => (handed.push([...last]), looks[Math.min(handed.length - 1, looks.length - 1)]),
      kill: async () => ((shell.exitCode = 1), { through: true, why: "" }),
      gone: async (/** @type {any} */ p) => p.exitCode !== null,
    });
    assert.deepEqual(handed, [[], ["5"], ["5", "9"], ["9", "5"]]);
  });

  test("five rounds at most, none begun once the passes' time is over: each pass is handed its end, and the last kill ends by STOP_MS", async () => {
    assert.deepEqual((await rounds([{ seen: ["msys1"], programs: [], sure: false }])).scans, 5);
    let t = 1000;
    /** @type {number[]} */
    const ends = [];
    // A pass that runs out the passes' time: the round's kill still comes, and no round after it.
    /** @type {string[][]} */
    const kills = [];
    const shell = /** @type {any} */ (new EventEmitter());
    Object.assign(shell, { pid: 100, exitCode: null, signalCode: null, kill: () => true });
    await stopRounds(shell, {
      scan: async (_round, until) => (ends.push(until - 1000), (t = until), { seen: ["msys1"], programs: [], sure: false }),
      kill: async (roots) => (kills.push(roots.map((r) => String(r.pid))), (shell.exitCode = 1), { through: true, why: "" }),
      gone: async (/** @type {any} */ p) => p.exitCode !== null,
      now: () => t,
    });
    assert.equal(ends.length, 1);
    assert.deepEqual(kills, [["100"]]);
    assert.ok(ends[0] > 0 && ends[0] + TASKKILL_MS + 2 * 2000 <= STOP_MS, "the passes leave the last kill and its waits their time within STOP_MS");
    assert.ok(ends[0] + KILL_MS <= STOP_MS, "the end of a pass cut at their end is over by STOP_MS too");
  });

  // (fails before: yes — the desktop app ended Filament 25 s into its stop, the drain's 20 s and a little: a stop of its
  // background commands after a drain was cut with its process, and left them running)
  test("whoever asked for Filament's stop waits as long as it can take: its drain, then its background commands' stop among its parts", () => {
    assert.equal(STOP_MS, SHELL_STOP_MS);
    assert.ok(SHELLS_STOP_MS >= SHELL_STOP_MS, "Filament's own stop waits for its shells' stop");
    // The drain, a sign-in's stop, the cut turns' ends, the shells', seven more parts of 3 s, memory's engine's 12 s, the
    // doors' 4 s and the ends still under way at its close (src/server.js `stop`).
    assert.ok(DRAIN_MS + 3000 + KILL_MS + SHELLS_STOP_MS + 1000 + 7 * 3000 + 12_000 + 4000 + KILL_MS < STOP_WAIT_MS, "room to spare");
    assert.equal(END_WAIT_MS, STOP_WAIT_MS, "the desktop app's supervisor");
    assert.equal(serviceTools.stopMs, STOP_WAIT_MS, "the service's runner");
  });
});

describe("a shell's tag passes the scrubbed environment; nothing else of Filament's does", () => {
  test("FILAMENT_SHELL_<16 hex> is kept, every other FILAMENT_ variable dropped", () => {
    const keys = ["FILAMENT_SHELL_0123456789abcdef", "FILAMENT_SHELL_token", "FILAMENT_OTHER"];
    for (const k of keys) process.env[k] = "1";
    try {
      const env = safeEnv();
      assert.equal(env.FILAMENT_SHELL_0123456789abcdef, "1");
      assert.ok(!("FILAMENT_SHELL_token" in env), "a name that only looks like a tag is not one");
      assert.ok(!("FILAMENT_OTHER" in env));
      assert.ok(SHELL_TAG.test("FILAMENT_SHELL_0123456789abcdef") && !SHELL_TAG.test("FILAMENT_SHELL_0123"));
    } finally {
      for (const k of keys) delete process.env[k];
    }
  });
});

describe("the powershell hand (TL-D4)", { skip: !POWERSHELL && "no PowerShell on this machine" }, () => {
  const ps = (/** @type {string} */ command, /** @type {any} */ extra = {}) => runHand("powershell", { command, ...extra }, { root });
  /** @param {string} command */
  const failure = async (command) => {
    try {
      await ps(command);
    } catch (/** @type {any} */ e) {
      return { code: e.exitCode, text: String(e.message) };
    }
    return { code: 0, text: "" };
  };
  /**
   * The script file in the temp folder that holds `command`, null while there is none. The test's command carries a
   * mark no other run's has, so the file is its own: other Filaments and test runs on the machine write and remove
   * theirs there meanwhile.
   * @param {string} command
   */
  const scriptOf = (command) =>
    readdirSync(tmpdir())
      .filter((n) => PS_SCRIPT_NAME.test(n))
      .map((n) => join(tmpdir(), n))
      .find((p) => {
        try {
          return readFileSync(p, "utf8") === psScriptText(command);
        } catch {
          return false; // removed since the listing
        }
      }) ?? null;

  // (fails before: no such hand; probed — -EncodedCommand wrote errors as #< CLIXML, -Command - read stdin in the OEM code page)
  test("UTF-8 out, the task folder as its working folder, `using` allowed on the first line", async () => {
    assert.equal(await ps("'héllo ✓ 日本'"), "héllo ✓ 日本\r");
    assert.equal((await ps("(Get-Location).Path")).trim().toLowerCase(), root.toLowerCase());
    assert.equal(await ps("using namespace System.Text\n[StringBuilder]::new('sb').ToString()"), "sb\r");
  });

  test("-Command's exit codes: exit N, 1 when the last command failed, 0 when a failure was not last", async () => {
    assert.deepEqual((await failure("'x'\nexit 3")).code, 3);
    const last = await failure("'x'\nGet-Item C:\\nope-not-here");
    assert.equal(last.code, 1);
    assert.match(last.text, /Cannot find path 'C:\\nope-not-here'/);
    assert.equal((await failure("throw 'boom'")).code, 1);
    assert.equal((await failure("cmd /c exit 5")).code, 1, "a native failure last is -Command's 1");
    assert.equal((await failure("if ($true) {\n 'a'\n")).code, 1, "a parse error fails");
    assert.equal(await ps("cmd /c exit 5\n'after'"), "after\r", "a failure that was not last is not the script's");
    assert.equal(await ps("'a' `"), "a\r", "a trailing backtick does not swallow the line that records the exit");
  });

  test("errors are plain text with the script's own line numbers, never CLIXML", async () => {
    const e = await failure("'one'\n'two'\nGet-Item C:\\nope3");
    assert.match(e.text, /filament-ps-[0-9a-z]+-[0-9a-z]+\.ps1:3 char:1/, e.text);
    assert.doesNotMatch(e.text, /CLIXML|<Objs/);
  });

  // Its own script file is found while it runs and must then be gone; no other run's file counts.
  // (fails before: no — the removal at the shell's exit was there; the count of every script file in the temp folder
  // this replaces also moved with other runs' files, and failed once on that. Without the removal its file stays.)
  test("a timeout stops it; no script file is left behind", async () => {
    const command = `Start-Sleep -Seconds 30 # ${randomBytes(8).toString("hex")}`;
    const t0 = Date.now();
    const ended = assert.rejects(ps(command, { timeout: 1 }), /timed out after 1 seconds?/);
    const own = /** @type {string} */ (await until(() => scriptOf(command), "its script file in the temp folder"));
    await ended;
    assert.ok(Date.now() - t0 < 6000, "answered at the timeout");
    await until(() => !existsSync(own), "its script file to be removed", { timeoutMs: 8000 });
  });
});

describe("cmd.exe, the fallback without Git for Windows, run for real", { skip: !WIN && "Windows only" }, () => {
  const cmd = resolveShell({ platform: "win32", env: { SystemRoot: String(process.env.SystemRoot || process.env.SYSTEMROOT || "C:\\Windows") }, isFile: (p) => existsSync(p) && !/bash\.exe$/i.test(p) });
  test("the injected shell is cmd.exe; quoted arguments survive it; exit codes and the folder are its", async () => {
    assert.equal(cmd.kind, "cmd");
    assert.equal((await runHand("bash", { command: "echo %CD%" }, { root, shell: cmd })).trim().toLowerCase(), root.toLowerCase());
    assert.equal((await runHand("bash", { command: 'node -e "console.log(\'two\', 1 + 1)"' }, { root, shell: cmd })).trim(), "two 2");
    await assert.rejects(() => runHand("bash", { command: "echo oops 1>&2 & exit /b 3" }, { root, shell: cmd }), (e) => {
      assert.equal(/** @type {any} */ (e).exitCode, 3);
      assert.match(String(/** @type {any} */ (e).message), /oops/);
      return true;
    });
  });
});

describe("a PowerShell script file a crash left behind is swept like a spill file", () => {
  test("past 30 minutes it goes; a younger one may be another Filament's and stays", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-sweep-ps-"));
    const old = join(dir, "filament-ps-mabc1234-9f8e.ps1");
    const young = join(dir, "filament-ps-mabc1299-1a2b.ps1");
    const other = join(dir, "notes-ps-old.ps1");
    for (const f of [old, young, other]) writeFileSync(f, "x");
    const now = Date.now();
    utimesSync(old, new Date(now - 40 * 60_000), new Date(now - 40 * 60_000));
    utimesSync(other, new Date(now - 40 * 60_000), new Date(now - 40 * 60_000));
    assert.equal(sweepSpills({ dir, now }), 1);
    assert.deepEqual([existsSync(old), existsSync(young), existsSync(other)], [false, true, true]);
    return removeDirs(dir);
  });

  // (fails before: yes — a stop's age file a crash left was never swept; and by its time alone, set back to its
  // command's start, a running pass's would be)
  test("a stop's age file goes 30 minutes after it was made, whatever time it was given", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-sweep-since-"));
    const age = join(dir, "filament-since-0a1b2c3d");
    writeFileSync(age, "");
    const now = Date.now();
    utimesSync(age, new Date(now - 3 * 60 * 60_000), new Date(now - 3 * 60 * 60_000));
    assert.equal(sweepSpills({ dir, now }), 0, "a running pass's, made just now");
    assert.equal(sweepSpills({ dir, now: now + 40 * 60_000 }), 1, "one 40 minutes on");
    assert.equal(existsSync(age), false);
    return removeDirs(dir);
  });
});

describe("a rule on bash speaks for powershell, and the gate asks for it (TL-D5)", () => {
  test("a deny on any segment refuses the script; privacy.bashDeny too", () => {
    const deny = [{ tool: "bash", pattern: "rm *", verdict: /** @type {const} */ ("deny") }];
    assert.equal(ruleFor(deny, "powershell", { command: "Get-Date; rm -r build" })?.verdict, "deny");
    assert.equal(ruleFor(deny, "powershell", { command: "Get-Date\nrm -r build" })?.verdict, "deny", "a new line is a segment");
    assert.equal(ruleFor(rulesFrom({ privacy: { bashDeny: ["curl *"] } }), "powershell", { command: "curl http://x" })?.verdict, "deny");
  });

  test("an allow covers a plain command, never a subexpression; a learned bash permission covers it too", () => {
    const allow = [{ tool: "bash", pattern: "npm test*", verdict: /** @type {const} */ ("allow") }];
    assert.equal(ruleFor(allow, "powershell", { command: "npm test" })?.verdict, "allow");
    assert.equal(ruleFor(allow, "powershell", { command: "npm test $(Remove-Item x)" })?.verdict, "gate", "$( ) is never covered");
    const learned = [{ tool: "bash", pattern: "npm test", verdict: /** @type {const} */ ("allow"), learned: true }];
    assert.equal(ruleFor(learned, "powershell", { command: "npm test -- --grep x" })?.verdict, "allow");
    assert.deepEqual(permissionShape("powershell", { command: "npm test -- --watch" }), { tool: "bash", shape: "npm test", text: "bash: npm test" }, "approvals count as bash's");
  });

  test("the gate: read-only refuses, edit asks in PowerShell's words, auto runs", () => {
    assert.equal(gate("read-only", "powershell", { command: "Get-Process" }).verdict, "refuse");
    const g = gate("edit", "powershell", { command: "Get-Process" });
    assert.equal(g.verdict, "ask");
    assert.equal(/** @type {any} */ (g).question, "May I run this PowerShell script? `Get-Process` — answer /allow to run it, or say what to do instead.");
    assert.equal(gate("auto", "powershell", { command: "Get-Process" }).verdict, "run");
    assert.equal(argSummary("powershell", { command: "Get-Process   -Name node" }), "Get-Process -Name node");
  });
});

describe("the Windows stop's passes (stopRounds)", () => {
  /** A spawned shell as Node holds it: its id, its end once `end()` is called. */
  const shellProc = () => {
    const p = /** @type {any} */ (new EventEmitter());
    Object.assign(p, { pid: 4242, exitCode: null, signalCode: null, kill: () => true });
    p.end = () => {
      p.exitCode = 1;
      p.emit("exit", 1, null);
    };
    return p;
  };
  /** The passes' io over fakes, each call kept: `looks` are the scans' answers in turn, the last repeated. */
  const ioOf = (/** @type {any} */ p, /** @type {any[]} */ looks, /** @type {{ kill?: (pids: string[]) => { through: boolean, why: string }, direct?: () => void }} */ o = {}) => {
    const calls = { scans: 0, kills: /** @type {string[][]} */ ([]), directs: 0, killedAfter: /** @type {number[]} */ ([]) };
    return {
      calls,
      io: {
        scan: async () => looks[Math.min(calls.scans++, looks.length - 1)],
        kill: async (/** @type {import("../src/adapters/tools/proc-tree.js").Root[]} */ roots) => {
          const pids = roots.map((r) => String(r.pid));
          calls.kills.push(pids);
          return o.kill ? o.kill(pids) : (p.end(), { through: true, why: "" });
        },
        gone: async (/** @type {any} */ q) => q.exitCode !== null,
        direct: () => (calls.directs++, o.direct?.()),
        killed: () => void calls.killedAfter.push(calls.kills.length),
      },
    };
  };
  const CLEAN = { seen: [], programs: [], sure: true };

  // (fails before: yes — the 11-26 full suite: a look that ran out of time found nothing, the stop ended there, and the
  // copies-route command's shell, bash and node lived on, its copy's folder busy and the suite held open)
  test("a look that ran out of time says nothing: the stop looks again, and a believed clean pass ends it", async () => {
    const p = shellProc();
    const { io, calls } = ioOf(p, [{ seen: [], programs: [], sure: false }, CLEAN]);
    assert.equal(await stopRounds(p, io), "");
    assert.deepEqual([calls.scans, calls.kills], [2, [["4242"]]]);
    // (fails before: yes — the pipes went only after every pass, and under load an untagged process held them past
    // the call's 10 s; the load run of 11-27) The first kill is told once, so the pipes go then.
    assert.deepEqual(calls.killedAfter, [1], "told once, after the first pass's kill");
  });

  // (fails before: yes — a taskkill that missed the shell was taken as done, with nothing looking again)
  test("a shell that outlives taskkill is ended directly, and the next pass looks for what it started", async () => {
    const p = shellProc();
    const { io, calls } = ioOf(p, [CLEAN, { seen: ["777"], programs: [{ pid: 777 }], sure: true }, CLEAN], { kill: () => ({ through: true, why: "taskkill exited 128" }), direct: () => p.end() });
    assert.equal(await stopRounds(p, io), "");
    assert.deepEqual([calls.directs, calls.scans, calls.kills], [1, 3, [["4242"], ["777"]]], "the program the second look found goes to taskkill");
  });

  // (fails before: yes — a command still coming up as its stop began forked while the first look walked: that clean
  // look ended the stop, which answered "" with both forked sleeps running; 5 of 44 stops begun within 0.15 s of the
  // start idle, 1 of 6 timeouts beside 128 CPU-bound processes, 12-02)
  test("a clean look begun while the shell ran proves nothing: the stop looks again once the shell has ended, and says where it could not", async () => {
    const p = shellProc();
    const { io, calls } = ioOf(p, [CLEAN, { seen: ["msys9", "msys10"], programs: [], sure: true }, CLEAN]);
    assert.equal(await stopRounds(p, io), "");
    assert.deepEqual([calls.scans, calls.kills], [3, [["4242"]]], "the forks the second look killed; the third, clean, ends it");
    // The passes' time runs out once the first round is over.
    const q = shellProc();
    const ticks = [0, 0];
    const late = ioOf(q, [CLEAN]);
    assert.equal(await stopRounds(q, { ...late.io, now: () => ticks.shift() ?? Number.MAX_SAFE_INTEGER }), "no look began after its shell ended");
    assert.equal(late.calls.scans, 1);
  });

  // (fails before: yes — the second read of x77: a look whose bash never started closed at once, found nothing, and was
  // believed)
  test("a real look is believed only where its end came through: one for a tag nobody carries is; one that closes without its end, or never starts, is not", { skip: !GIT_BASH && "no Git Bash on this machine" }, async () => {
    const tag = `FILAMENT_SHELL_${"0".repeat(16)}`;
    assert.deepEqual(await stopTagged(tag, SHELL.file, performance.now() + 30_000, 30_000), { seen: [], programs: [], sure: true });
    // A program that starts and ends at once, printing nothing of the look: node, refusing bash's arguments.
    assert.deepEqual(await stopTagged(tag, NODE, performance.now() + 30_000, 30_000), { seen: [], programs: [], sure: false });
    assert.deepEqual(await stopTagged(tag, join(root, "no-such-bash.exe"), performance.now() + 30_000, 30_000), { seen: [], programs: [], sure: false });
  });

  // (fails before: no — each was told by its maps alone, some 0.25 s apiece, which the forking loop's test shows; fails
  // without the maps after the open files: yes — the sleep with nothing open is named as a Windows program)
  test("a real look tells each tagged process by its open files, else by its maps: MSYS ones killed, one with nothing open too; a Windows program named by its Windows id, for its tree's end", { skip: !GIT_BASH && "no Git Bash on this machine" }, async () => {
    const m = marker();
    const tag = `FILAMENT_SHELL_${randomBytes(8).toString("hex")}`;
    const node = NODE.replace(/\\/g, "/");
    const command = `(exec 0<&- 1>&- 2>&- 3>&- 4>&- 5>&- 6>&- 7>&- 8>&- 9>&-; exec sleep ${m}) & sleep ${m} & "${node}" -e "setTimeout(() => {}, 40000)" ${m} & wait`;
    const shell = spawn(SHELL.file, ["-c", msysQuote(command)], { cwd: root, env: { ...safeEnv(), [tag]: "1" }, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true, argv0: "bash" });
    const named = (/** @type {{ pid: number, name: string }[]} */ ps, /** @type {string} */ name) => ps.filter((p) => p.name === name);
    try {
      /** @type {{ pid: number, name: string }[]} */
      let all = [];
      await until(async () => {
        all = await running(m);
        return named(all, "sleep.exe").length === 2 && named(all, "node.exe").length === 1;
      }, "both sleeps and node to run", { timeoutMs: 15_000 });
      const look = await stopTagged(tag, SHELL.file, performance.now() + 30_000, 30_000);
      assert.equal(look.sure, true);
      assert.deepEqual(look.programs, [{ pid: named(all, "node.exe")[0].pid }], "node, by its Windows id");
      assert.equal(look.seen.filter((w) => /^msys\d+$/.test(w)).length, 3, "the shell's bash and both sleeps, killed the MSYS way");
      await until(async () => named(await running(m), "sleep.exe").length === 0, "both sleeps to be gone", { timeoutMs: 8000 });
      assert.equal(named(await running(m), "node.exe").length, 1, "node, which the look only named, still runs");
      assert.equal((await endTreesOf(look.programs)).through, true);
    } finally {
      // What a failure above left: the tagged processes, and the shell while Node still holds it (its id its own).
      const rest = await stopTagged(tag, SHELL.file, performance.now() + 30_000, 30_000);
      await endTreesOf([...rest.programs, ...(shell.exitCode === null && shell.signalCode === null && shell.pid ? [{ pid: shell.pid }] : [])]);
    }
    await until(async () => (await running(m)).length === 0, "nothing of the command to be left", { timeoutMs: 8000 });
  });

  /** Git Bash's line run: what it printed. @param {string} line @returns {Promise<string>} */
  const bashOut = (line) =>
    new Promise((done) => {
      const b = spawn(SHELL.file, ["-c", msysQuote(line)], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, windowsVerbatimArguments: true, argv0: "bash" });
      let out = "";
      b.stdout?.on("data", (d) => (out += d));
      b.on("close", () => done(out.trim()));
      b.on("error", () => done(""));
    });
  /**
   * A process of the test's own, suspended (ntdll's NtSuspendProcess, through PowerShell): an MSYS process so held
   * answers no question MSYS asks it, as one wedged is. → PowerShell's exit code, 0 where it was.
   * @param {number} pid @returns {Promise<number | null>}
   */
  const suspend = (pid) =>
    new Promise((done) => {
      const script = `Add-Type -Namespace FilamentTest -Name Hold -MemberDefinition '[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(System.IntPtr h); [DllImport("kernel32.dll")] public static extern System.IntPtr OpenProcess(uint access, bool inherit, uint pid); [DllImport("kernel32.dll")] public static extern bool CloseHandle(System.IntPtr h);'; $h = [FilamentTest.Hold]::OpenProcess(0x800, $false, ${pid}); if ($h -eq [System.IntPtr]::Zero) { exit 2 }; $r = [FilamentTest.Hold]::NtSuspendProcess($h); [void][FilamentTest.Hold]::CloseHandle($h); exit $r`;
      const p = spawn(/** @type {any} */ (POWERSHELL).file, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { stdio: "ignore", windowsHide: true });
      p.on("exit", (code) => done(code));
      p.on("error", () => done(null));
    });

  // The wedged MSYS `sh` of 11-23 on the machine this was made on answered no read of its environment, each read given
  // up after MSYS's 1 s: a suspended sleep is held the same way, which the test shows before the look.
  // (fails before: yes — a look read every process MSYS knew, whenever made: the tagged sleep made before the age was
  // killed, the suspended one took a second of each pass, and the one put last was looked at in its turn)
  test("a real look passes over unread every process made before its age — one that answers nothing among them — and still kills those made after it, the one it is told to take last, last", { skip: (!GIT_BASH || !POWERSHELL) && "no Git Bash or PowerShell on this machine" }, async () => {
    const m = marker();
    const tag = `FILAMENT_SHELL_${randomBytes(8).toString("hex")}`;
    const msysSleep = join(dirname(dirname(SHELL.file)), "usr", "bin", "sleep.exe");
    /** @type {import("node:child_process").ChildProcess[]} */
    const mine = [];
    const sleep = (/** @type {boolean} */ tagged) => {
      const p = spawn(msysSleep, [m], { env: tagged ? { ...safeEnv(), [tag]: "1" } : safeEnv(), stdio: "ignore", windowsHide: true });
      mine.push(p);
      return p;
    };
    const gone = (/** @type {import("node:child_process").ChildProcess} */ p) => p.exitCode !== null || p.signalCode !== null;
    /** Its MSYS id, once MSYS knows it and it answers a read of its environment (it is up). @param {import("node:child_process").ChildProcess} p */
    const idOf = async (p) => /** @type {string} */ (await until(() => bashOut(`for d in /proc/[0-9]*; do read -r w 2>/dev/null < "$d/winpid" && [ "$w" = ${p.pid} ] && IFS= read -r -d "" v 2>/dev/null < "$d/environ" && [ "$v" != "<defunct>" ] && echo "\${d#/proc/}"; done`), "MSYS to know the sleep, up", { timeoutMs: 15_000 }));
    try {
      const wedged = sleep(false);
      const older = sleep(true);
      const wedgedId = await idOf(wedged);
      await idOf(older);
      assert.equal(await suspend(Number(wedged.pid)), 0, "the sleep suspended");
      assert.equal(await bashOut(`IFS= read -r -d "" v < /proc/${wedgedId}/environ; echo "$v"`), "<defunct>", "it answers no read of its environment");
      // An age past the start MSYS gave both, in whole seconds; the two after it are made once it has passed.
      const since = (Math.floor(Date.now() / 1000) + 1) * 1000;
      await until(() => Date.now() >= since, "the age to pass");
      const later = [sleep(true), sleep(true)];
      const [first, second] = [await idOf(later[0]), await idOf(later[1])].sort();
      const look = await stopTagged(tag, SHELL.file, performance.now() + 30_000, 30_000, undefined, { since, last: [first] });
      assert.equal(look.sure, true);
      assert.deepEqual(look.seen, [`msys${second}`, `msys${first}`], "both made after the age killed the MSYS way, the one put last after the other, though the walk comes to it first");
      await until(() => later.every(gone), "both to be gone", { timeoutMs: 8000 });
      assert.equal(gone(older), false, "the tagged sleep made before the age, never read, still runs");
    } finally {
      for (const p of mine)
        try {
          p.kill();
        } catch {}
      await until(() => mine.every(gone), "the test's sleeps to be gone", { timeoutMs: 8000 });
    }
  });

  // (fails before: yes — a cut killed Git Bash's launcher alone: the bash it started, blocked in its read, lived on,
  // as one blocked on its question to a wedged MSYS process lives as long as that process)
  test("a pass cut while its bash is blocked ends its tree: neither Git Bash's launcher nor the bash it started is left once the ends under way are carried out", { skip: !GIT_BASH && "no Git Bash on this machine" }, async () => {
    const dir = mkdtempSync(join(root, "cut-"));
    const [fifo, up, go, env] = ["block", "up", "go", "env.sh"].map((n) => join(dir, n).replace(/\\/g, "/"));
    assert.equal(await bashOut(`mkfifo '${fifo}' && echo made`), "made");
    // What the pass's bash runs before its line (bash reads the file BASH_ENV names first): it writes its Windows id,
    // keeps the pass from going quiet while the test finds it in Windows' table, and once told (`go`) reads the FIFO it
    // holds open, which nobody writes to — a read that never returns, as a question to a wedged MSYS process does not.
    writeFileSync(env, `exec 3<>'${fifo}'; read -r w < /proc/$$/winpid; echo "$w" > '${up}'; while [ ! -e '${go}' ]; do echo; read -t 0.2 -u 3; done; read -u 3\n`);
    const was = process.env.BASH_ENV;
    process.env.BASH_ENV = env;
    /** @type {Promise<import("../src/adapters/tools/shell.js").Scan>} */
    let pass;
    try {
      // The pass spawns its Git Bash within the call: the variable reaches that bash alone. Its quiet, 10 s, holds
      // Git Bash's start under load (1.6 to 6.7 s beside 128 CPU-bound processes, 12-02).
      pass = stopTagged(`FILAMENT_SHELL_${randomBytes(8).toString("hex")}`, SHELL.file, performance.now() + 30_000, 10_000);
    } finally {
      if (was === undefined) delete process.env.BASH_ENV;
      else process.env.BASH_ENV = was;
    }
    /** The pass's launcher and its bash, as Windows' table held them. @type {import("../src/adapters/tools/proc-tree.js").Proc[]} */
    let tree = [];
    /** Those of `tree` in a read of the table: each the same process, never another given its id since. */
    const leftOf = async () => {
      const t = await windowsTable({ waitMs: 30_000 });
      if (!t.procs) throw new Error(`Windows' process table could not be read (${t.why})`);
      return t.procs.filter((p) => tree.some((q) => q.pid === p.pid && q.startedAt === p.startedAt)).map((p) => p.pid);
    };
    try {
      const id = Number(
        await until(() => {
          try {
            const said = readFileSync(up, "utf8");
            return /^\d+\n$/.test(said) && said;
          } catch {
            return false;
          }
        }, "the pass's bash to say its Windows id", { timeoutMs: 15_000 }),
      );
      const t = await windowsTable({ waitMs: 30_000 });
      const bash = t.procs?.find((p) => p.pid === id);
      const launcher = t.procs?.find((p) => p.pid === bash?.ppid);
      assert.ok(bash && launcher, "the bash and its launcher in Windows' table");
      assert.equal(launcher.ppid, process.pid, "its launcher, the process the pass spawned");
      tree = [launcher, bash];
      writeFileSync(go, "");
      assert.equal((await pass).sure, false, "the pass, cut");
      await endsCarriedOut(KILL_MS);
      assert.deepEqual(await leftOf(), [], "neither the launcher nor the bash it started is left");
    } finally {
      // What a failure above left: a pass not cut yet is at its end (`until`); the processes as the table held them.
      await pass;
      await endsCarriedOut(KILL_MS);
      if (tree.length && (await leftOf()).length) await endTreesOf(tree.map((p) => ({ pid: p.pid, notAfter: p.startedAt })));
    }
  });

  // (fails before: yes — the stop took PowerShell for running as it began, so read nothing of Windows' table for what it
  // left: PowerShell ended while the first look ran, the round's kill found no shell to take, and the node it had started
  // with Start-Process — nobody's child from then, its tag one MSYS cannot read — ran on)
  test("a stop of a PowerShell command whose shell ends while the stop's first look runs stops what it left running", { skip: (!GIT_BASH || !POWERSHELL) && "no Git Bash or PowerShell on this machine" }, async () => {
    const m = marker();
    const dir = mkdtempSync(join(root, "ends-mid-"));
    const [fifo, go, gone, env] = ["hold", "go", "gone", "env.sh"].map((n) => join(dir, n).replace(/\\/g, "/"));
    assert.equal(await bashOut(`mkfifo '${fifo}' && echo made`), "made");
    const c = startCommand(
      /** @type {any} */ (POWERSHELL),
      `Start-Process -WindowStyle Hidden -FilePath '${NODE}' -ArgumentList '-e', '"setTimeout(() => {}, 40000) /*${m}*/"'; while (-not (Test-Path '${go}')) { Start-Sleep -Milliseconds 50 }`,
      { cwd: root, env: safeEnv() },
    );
    /** @type {Promise<string> | undefined} */
    let stopped;
    try {
      await until(async () => (await running(m)).length === 1, "the node it started to run", { timeoutMs: 15_000 });
      // What the first look's bash runs before its line (bash reads the file BASH_ENV names first): it tells PowerShell
      // to end, then keeps the look from going quiet until the test has seen that end.
      writeFileSync(env, `exec 3<>'${fifo}'; : > '${go}'; while [ ! -e '${gone}' ]; do echo; read -t 0.1 -u 3; done; exec 3<&-\n`);
      const was = process.env.BASH_ENV;
      process.env.BASH_ENV = env;
      try {
        // The look spawns its Git Bash within the call: the variable reaches that bash alone.
        stopped = c.stop();
      } finally {
        if (was === undefined) delete process.env.BASH_ENV;
        else process.env.BASH_ENV = was;
      }
      await new Promise((r) => (c.proc.exitCode !== null ? r(undefined) : c.proc.once("exit", r)));
      writeFileSync(gone, "");
      assert.equal(await stopped, "");
      assert.deepEqual(await running(m), [], "nothing left the moment the stop answered");
    } finally {
      writeFileSync(gone, "");
      await stopped;
      const read = Date.now();
      const rest = await running(m);
      if (rest.length) await endTreesOf(rest.map((p) => ({ pid: p.pid, notAfter: read })));
    }
  });

  test("a shell nothing ends: five rounds, then words that say so and why", async () => {
    const p = shellProc();
    const { io, calls } = ioOf(p, [CLEAN], { kill: () => ({ through: false, why: "taskkill did not finish in 10 s" }) });
    assert.equal(await stopRounds(p, io), "its shell (4242) still runs after its tree's end and a direct kill (taskkill did not finish in 10 s)");
    assert.equal(calls.scans, 5);
    const q = shellProc();
    q.end();
    const busy = ioOf(q, [{ seen: ["msys1"], programs: [], sure: true }]);
    assert.equal(await stopRounds(q, busy.io), "what it started was still being found on the last pass", "a shell gone, its forks still turning up");
  });
});

describe("a POSIX command's process group (commandGroup)", () => {
  /**
   * The system's kill as a group of id 77 answers it: a probe (signal 0) as `holds()` says, each other signal kept.
   * @param {() => boolean} holds
   */
  const system = (holds) => {
    /** @type {[number, string | number][]} */
    const sent = [];
    const signal = (/** @type {number} */ pid, /** @type {NodeJS.Signals | 0} */ sig) => {
      if (sig !== 0) return void sent.push([pid, sig]);
      if (!holds()) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
    };
    return { sent, signal };
  };
  /** Ten looks' time at a look each 10 ms. */
  const looks = () => new Promise((r) => setTimeout(r, 100));

  // (fails before: yes — a stop sent SIGKILL to the group of its shell's id however long since that shell ended: a kept
  // background shell's stop up to 5 minutes on, by which time that id may lead a later command's group)
  test("its group is signalled while its shell runs, and after it ended only while the group holds a process at every look: once seen empty, never again, though its id leads a group again", async () => {
    const running = system(() => true);
    assert.equal(commandGroup(77, { signal: running.signal, every: 10 }).kill("SIGKILL"), true);
    assert.deepEqual(running.sent, [[-77, "SIGKILL"]], "its shell runs: the group is its own");

    const left = system(() => true);
    const g = commandGroup(77, { signal: left.signal, every: 10 });
    g.shellEnded();
    await looks();
    assert.equal(g.kill("SIGKILL"), true);
    assert.deepEqual(left.sent, [[-77, "SIGKILL"]], "its shell ended, what it left still in the group: the group is still the command's");

    let holds = true;
    const reused = system(() => holds);
    const h = commandGroup(77, { signal: reused.signal, every: 10 });
    h.shellEnded();
    holds = false;
    await looks();
    holds = true;
    assert.equal(h.kill("SIGKILL"), false);
    assert.deepEqual(reused.sent, [], "seen empty by a look, then holding again under another's lead: never signalled");

    const empty = system(() => false);
    const e = commandGroup(77, { signal: empty.signal, every: 10 });
    e.shellEnded();
    assert.equal(e.kill("SIGKILL"), false);
    assert.deepEqual(empty.sent, [], "empty as its shell ended");
  });

  /** A shell that runs here as a POSIX one does: Git Bash on Windows, the bash tool's own elsewhere. */
  const posix = WIN ? (GIT_BASH ? { kind: /** @type {const} */ ("bash"), name: "bash", file: SHELL.file } : null) : SHELL;
  // (fails before: yes — as above, through a command's own stop: the stop of a command whose shell had ended, its group
  // seen empty since and its id leading another's group, sent that group SIGKILL)
  test("a command's stop after its shell ended: SIGKILL to its group while it holds what the command left, nothing once it was seen empty", { skip: !posix && "no POSIX shell here" }, async () => {
    const dir = mkdtempSync(join(root, "group-"));
    const watcher = join(dir, "watcher.mjs");
    // A watcher that reads what it is told and ends nothing: the commands here are stand-ins'.
    writeFileSync(watcher, `process.stdin.resume();\n`);
    // Each command's group as the system answers for it: a probe as `holding` says (holding, unless set), each other
    // signal to a group kept; signals to a process go to the system.
    const code = `
const { startCommand, watcherReports } = await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../src/adapters/tools/shell.js", import.meta.url))).href)});
watcherReports({ script: ${JSON.stringify(watcher)} });
const real = process.kill.bind(process);
const holding = new Map();
const sent = [];
process.kill = (pid, sig) => {
  if (pid >= 0) return real(pid, sig);
  if (sig !== 0) return void sent.push([-pid, sig]);
  if (holding.get(-pid) === false) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
  return true;
};
const shell = ${JSON.stringify(posix)};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ended = async (setUp) => {
  const c = startCommand(shell, "exit 0", { cwd: ${JSON.stringify(dir)}, env: process.env, platform: "linux" });
  await new Promise((r) => (c.proc.exitCode !== null ? r() : c.proc.once("exit", r)));
  await setUp(c.proc.pid);
  sent.length = 0;
  await c.stop();
  return sent.map(([pid, sig]) => (pid === c.proc.pid ? sig : "another"));
};
const out = {
  holds: await ended(async () => {}),
  reused: await ended(async (pid) => {
    holding.set(pid, false);
    await sleep(1200);
    holding.set(pid, true);
  }),
};
holding.clear();
console.log(JSON.stringify(out));
process.exit(0);`;
    const out = execFileSync(SELF, ["--input-type=module", "-e", code], { env: selfEnv(), encoding: "utf8", windowsHide: true, timeout: 60_000 });
    assert.deepEqual(JSON.parse(out.trim().split("\n").pop() || "{}"), { holds: ["SIGKILL"], reused: [] });
  });
});

test("psScriptText: a BOM, the script, a blank line a trailing backtick may take, the line that records the exit", () => {
  assert.equal(psScriptText("'a'"), "\uFEFF'a'\n\n$FILAMENT_OK = $?\n");
});

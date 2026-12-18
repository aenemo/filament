// @ts-check
// What ends Filament's commands where Filament ends without stopping them (adapters/tools/shell-reaper.js,
// t-shell-crash; its walk of Windows' process table is left-running.test.js's): the words its report makes, and, on this
// machine, a process that starts commands as Filament does and is killed with no stop, while a stop is under way, or
// while a stop begun after its shell ended is — nothing of its commands is left, and what was stopped is reported; and
// a watcher that cannot run is said once, and not started again at every command.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { POWERSHELL, reapedWords, SHELL, endOrphans, endTreesOf, watcherLaunch } from "../src/adapters/tools/shell.js";
import { KILL_MS } from "../src/adapters/tools/kill-tree.js";
import { windowsTable } from "../src/adapters/tools/proc-tree.js";
import { scratchDir } from "./helpers/scratch.js";
import { until } from "./helpers/wait.js";
import { processesNow, runningWith } from "./helpers/processes.js";
import { IN_THE_APP, NODE, ON_NODE, SELF, selfEnv } from "./helpers/runtime.js";

const SHELL_URL = new URL("../src/adapters/tools/shell.js", import.meta.url).href;
const REAPER_URL = new URL("../src/adapters/tools/shell-reaper.js", import.meta.url).href;
const KILL_TREE_URL = new URL("../src/adapters/tools/kill-tree.js", import.meta.url).href;

describe("what the watcher stopped, said at the next start (shell.js reapedWords)", () => {
  // (fails before: yes — nothing said what the watcher stopped, nor whether it could)
  test("its commands, the processes they left and what it could not tell, once: the report is gone once read", () => {
    const dir = scratchDir("filament-reaped-");
    const file = join(dir, "shells-reaped.json");
    assert.equal(reapedWords(file), null, "no report, no words");
    writeFileSync(file, JSON.stringify({ at: Date.UTC(2026, 10, 27, 9, 30), commands: 2, processes: 3, left: "" }));
    assert.equal(reapedWords(file), "shells: Filament ended 2026-11-27T09:30:00.000Z without stopping 2 commands; the watcher it leaves for that stopped them, with 3 processes they left running");
    assert.equal(existsSync(file), false);
    writeFileSync(file, JSON.stringify({ at: Date.UTC(2026, 10, 27, 9, 30), commands: 1, processes: 0, left: "the system's process table could not be read (no answer within 30 s)" }));
    assert.equal(reapedWords(file), "shells: Filament ended 2026-11-27T09:30:00.000Z without stopping 1 command; the watcher it leaves for that stopped them; it could not tell whether all of them ended: the system's process table could not be read (no answer within 30 s)");
    writeFileSync(file, "{ not json");
    assert.equal(reapedWords(file), null);
    assert.equal(existsSync(file), false, "a report it cannot read goes too");
  });
});

// (fails before: yes — the watcher's start read whether Filament runs in the app off the process: no test could set it)
test("the watcher runs on Filament's own program as Node — the app's told so by its variable, Node's as it is — detached, on its script", () => {
  const app = watcherLaunch("watch.js", IN_THE_APP, { PATH: "p" });
  assert.deepEqual([app.command, app.args, app.options.env, app.options.detached, app.options.windowsHide], [IN_THE_APP.execPath, ["watch.js"], { PATH: "p", ELECTRON_RUN_AS_NODE: "1" }, true, true]);
  const node = watcherLaunch("watch.js", ON_NODE, { PATH: "p" });
  assert.deepEqual([node.command, node.args, node.options.env], [ON_NODE.execPath, ["watch.js"], { PATH: "p" }]);
});

describe("a watcher that cannot run (shell.js startWatcher)", () => {
  // (fails before: yes — its end was unheard, and every command's lines started another)
  test("its end is said once with what it printed, and the commands of the next minute start none", async () => {
    const dir = scratchDir("filament-watcher-fault-");
    const starts = join(dir, "starts.txt");
    const script = join(dir, "broken-watcher.mjs");
    writeFileSync(script, `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(starts)}, "start\\n");\nconsole.error("this watcher cannot run");\nprocess.exit(3);\n`);
    const code = `
const { startCommand, SHELL, watcherReports } = await import(${JSON.stringify(SHELL_URL)});
const heard = [];
watcherReports({ script: ${JSON.stringify(script)}, log: (level, text) => heard.push({ level, text }) });
const run = () => new Promise((r) => startCommand(SHELL, "exit 0", { cwd: ${JSON.stringify(dir)}, env: process.env }).proc.once("close", r));
await run();
const t0 = Date.now();
while (!heard.length && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 50));
await run();
await run();
await new Promise((r) => setTimeout(r, 1000));
console.log(JSON.stringify(heard));`;
    const out = execFileSync(SELF, ["--input-type=module", "-e", code], { env: selfEnv(), encoding: "utf8", windowsHide: true, timeout: 60_000 });
    const heard = JSON.parse(out.trim().split("\n").pop() || "[]");
    assert.equal(heard.length, 1, out);
    assert.equal(heard[0].level, "warn");
    assert.match(heard[0].text, /ended by itself \(code 3\): this watcher cannot run; it starts again at a command from 60 s on$/);
    assert.equal(readFileSync(starts, "utf8"), "start\n", "started once, not at each command");
  });
});

/**
 * A watcher stand-in that writes "start", then each line it is told, to `log`; `once`: it exits after the first.
 * → its program. @param {string} dir @param {string} log @param {{ once?: boolean }} [o]
 */
const recordingWatcher = (dir, log, { once = false } = {}) => {
  const script = join(dir, once ? "watcher-once.mjs" : "watcher.mjs");
  writeFileSync(
    script,
    `import { appendFileSync } from "node:fs";\nimport { createInterface } from "node:readline";\nappendFileSync(${JSON.stringify(log)}, "start\\n");\ncreateInterface({ input: process.stdin }).on("line", (l) => {\n  if (!l.trim()) return;\n  appendFileSync(${JSON.stringify(log)}, l + "\\n");\n  ${once ? "process.exit(3);" : ""}\n});\n`,
  );
  return script;
};
/** What a recording watcher was told, in short: "start", "add <key>", "drop <key>". @param {string} log */
const toldIn = (log) =>
  (existsSync(log) ? readFileSync(log, "utf8") : "")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      if (l === "start") return l;
      const m = JSON.parse(l);
      return m.add ? `add ${m.add.key}` : m.drop ? `drop ${m.drop}` : l;
    });

describe("the watcher's list (shell.js listWithWatcher)", () => {
  // (fails before: yes — a POSIX command was listed by its group's id alone: a later command whose shell was given that
  // id once the group was empty was listed under the same key, and the earlier one's drop, at the end of its stop, let
  // the later one go, which the watcher then no longer ended)
  test("two commands listed under one group's id: the earlier one's drop lets the later one go no more", async () => {
    const dir = scratchDir("filament-watcher-keys-");
    const log = join(dir, "told.log");
    const script = recordingWatcher(dir, log);
    const code = `
const { listWithWatcher, watcherReports, flushWatcher } = await import(${JSON.stringify(SHELL_URL)});
watcherReports({ script: ${JSON.stringify(script)} });
const earlier = listWithWatcher({ key: "group-77", group: 77, at: 1 });
listWithWatcher({ key: "group-77", group: 77, at: 2 });
earlier.done();
await flushWatcher();
process.exit(0);`;
    execFileSync(SELF, ["--input-type=module", "-e", code], { env: selfEnv(), encoding: "utf8", windowsHide: true, timeout: 60_000 });
    await until(() => toldIn(log).some((l) => l.startsWith("drop ")), "the watcher to have been told the drop", { timeoutMs: 20_000 });
    // As the watcher keeps its list (shell-reaper.js): an add sets its key, a drop deletes it.
    const listed = new Set();
    for (const line of toldIn(log).slice(1)) {
      const [what, key] = line.split(" ");
      if (what === "add") listed.add(key);
      else listed.delete(key);
    }
    assert.equal(listed.size, 1, toldIn(log).join(" | "));
  });

  // (fails before: yes — a command done with started a watcher whose only line was its drop: one ended by itself was
  // started again a minute on with nothing listed for it to end)
  test("no watcher is started to be told a drop with nothing else listed; one is where a command is still listed, and is told of it", async () => {
    const dir = scratchDir("filament-watcher-drop-");
    const log = join(dir, "told.log");
    const script = recordingWatcher(dir, log, { once: true });
    // The watcher ends by itself after its first line; the clock is moved past each wait before it starts again.
    const code = `
const { listWithWatcher, watcherReports } = await import(${JSON.stringify(SHELL_URL)});
const real = Date.now;
let skew = 0;
Date.now = () => real() + skew;
const heard = [];
watcherReports({ script: ${JSON.stringify(script)}, log: (_l, t) => heard.push(t) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ends = async (n) => {
  const t0 = real();
  while (heard.length < n && real() - t0 < 20000) await sleep(50);
};
const a = listWithWatcher({ key: "a", group: 1, at: 1 });
await ends(1);
skew += 61000;
a.done();
await sleep(500);
const c = listWithWatcher({ key: "c", group: 3, at: 3 });
await ends(2);
listWithWatcher({ key: "d", group: 4, at: 4 });
skew += 61000;
c.done();
await ends(3);
process.exit(0);`;
    execFileSync(SELF, ["--input-type=module", "-e", code], { env: selfEnv(), encoding: "utf8", windowsHide: true, timeout: 90_000 });
    assert.deepEqual(toldIn(log), ["start", "add a#1", "start", "add c#2", "start", "add d#3"]);
  });
});

describe("what a dead shell left, ended (shell.js endOrphans)", () => {
  // (fails before: yes — each was named with the moment before the table was read: a process the table showed made
  // during that read was taken by the tree's end for another under its id, and where its parent had ended by then,
  // nothing walked to it)
  test("each process is ended as the table saw it, one made while the table was read too; a table not read is said", async () => {
    /** @type {import("../src/adapters/tools/proc-tree.js").Root[]} */
    const roots = [];
    let made = 0;
    const r = await endOrphans([{ pid: 10, at: 1_000, ended: 5_000 }], 10_000, {
      list: async () => {
        made = Date.now() + 50;
        return [
          { pid: 11, ppid: 10, startedAt: 2_000, name: "child.exe" },
          { pid: 12, ppid: 11, startedAt: made, name: "grandchild.exe" },
          { pid: 13, ppid: 10, startedAt: 6_000, name: "another's.exe" },
        ];
      },
      end: async (rs) => (roots.push(...rs), { through: true, why: "" }),
    });
    assert.deepEqual(r, { processes: 2, left: "" });
    assert.deepEqual(roots, [
      { pid: 11, notAfter: 2_001 },
      { pid: 12, notAfter: made + 1 },
    ]);
    const unread = await endOrphans([{ pid: 10, at: 1_000, ended: 5_000 }], 10_000, {
      list: async ({ log = () => {} } = {}) => (log("warn", "the system's process table could not be read (no answer within 30 s)"), []),
      end: async () => assert.fail("nothing to end"),
    });
    assert.deepEqual(unread, { processes: 0, left: "the system's process table could not be read (no answer within 30 s)" });
  });
});

/** The processes whose command line carries a marker, as Windows' own table lists them — read only. */
const running = runningWith;

/**
 * A process that starts, as Filament does, a Git Bash command that forks a sleep and sleeps, and a PowerShell command
 * that runs node — or, `left`, a Git Bash command that forks a sleep and exits, waited for —; says "started"; and,
 * with `stops`, begins the bash command's stop and exits `stops` ms into it — 0: as soon as what the stop told the
 * watcher is written, before its first look can end anything. Its watcher reports in `report`.
 * @param {string} m  the marker its programs carry @param {number | null} stops @param {string} report
 * @param {{ left?: boolean }} [o]
 */
async function filamentLike(m, stops, report, { left = false } = {}) {
  const cwd = scratchDir("filament-reaper-");
  const code = `
const { startCommand, SHELL, POWERSHELL, watcherReports, flushWatcher } = await import(${JSON.stringify(SHELL_URL)});
watcherReports({ file: ${JSON.stringify(report)} });
${
  left
    ? `const bash = startCommand(SHELL, "(sleep ${m} &) ; exit 0", { cwd: ${JSON.stringify(cwd)}, env: process.env });
await new Promise((r) => bash.proc.once("exit", r));`
    : `const bash = startCommand(SHELL, "(sleep ${m} &) ; sleep ${m}", { cwd: ${JSON.stringify(cwd)}, env: process.env });
startCommand(POWERSHELL, ${JSON.stringify(`& '${NODE}' -e 'setTimeout(() => {}, 120000) /*${m}*/'`)}, { cwd: ${JSON.stringify(cwd)}, env: process.env });`
}
console.log("started");
${stops === null ? "" : `process.stdin.once("data", async () => { void bash.stop(); ${stops ? `setTimeout(() => process.exit(0), ${stops});` : "await flushWatcher(); process.exit(0);"} });`}
setInterval(() => {}, 1000);`;
  const child = spawn(SELF, ["--input-type=module", "-e", code], { env: selfEnv(), stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  await new Promise((done, fail) => {
    createInterface({ input: /** @type {any} */ (child.stdout) }).once("line", done);
    child.once("exit", (c) => fail(new Error(`it ended (${c}) before it started its commands`)));
  });
  // The programs themselves, by name: Git Bash's launcher and its bashes carry the marker before PowerShell has started
  // its node, and so does this process's own code, which a kill then leaves nothing to orphan.
  const started = (/** @type {{ pid: number, name: string }[]} */ ps) => {
    const named = (/** @type {string} */ n) => ps.filter((p) => p.pid !== child.pid && p.name.toLowerCase() === n).length;
    return left ? named("sleep.exe") >= 1 : named("sleep.exe") >= 2 && named("node.exe") >= 1;
  };
  await until(async () => started(await running(m)), "its commands' sleeps and node to run", { timeoutMs: 20_000 });
  return child;
}

/** The watcher's report, once it is written. @param {string} file @returns {Promise<{ at: number, commands: number, processes: number, left: string }>} */
async function reportOf(file) {
  await until(() => existsSync(file), "the watcher's report", { timeoutMs: 60_000 });
  return JSON.parse(readFileSync(file, "utf8"));
}

/** @param {import("node:child_process").ChildProcess} child */
const ended = (child) => (child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((r) => child.once("exit", r)));

describe("a Filament that ends without stopping its commands (TL-D3, t-shell-crash)", { skip: !(SHELL.kind === "git-bash" && POWERSHELL) && "needs Git Bash and PowerShell" }, () => {
  // (fails before: yes — probed 11-27: Node's job object ended Git Bash's launcher and PowerShell alone; the bash under
  // the launcher, its forked sleep and the node PowerShell started lived on)
  test("killed with no stop: nothing of its commands is left, and its report says what was stopped", async () => {
    const m = String(90 + Math.random()).slice(0, 12);
    const report = join(scratchDir("filament-reaper-report-"), "shells-reaped.json");
    const child = await filamentLike(m, null, report);
    child.kill();
    await ended(child);
    await until(async () => (await running(m)).length === 0, "its commands to be ended", { timeoutMs: 60_000 });
    const r = await reportOf(report);
    assert.equal(r.commands, 2);
    // At least the node PowerShell ran, under its dead shell: what carries the tag in MSYS is its rounds' first.
    assert.ok(r.processes >= 1, JSON.stringify(r));
    assert.equal(r.left, "");
  });

  // (fails before: yes — the stop's scan died with it, and what it had not reached ran on)
  test("ended while a stop of a command is under way: nothing of its commands is left", async () => {
    const m = String(90 + Math.random()).slice(0, 12);
    const report = join(scratchDir("filament-reaper-report-"), "shells-reaped.json");
    const child = await filamentLike(m, 300, report);
    child.stdin?.write("stop\n");
    await ended(child);
    await until(async () => (await running(m)).length === 0, "its commands to be ended", { timeoutMs: 60_000 });
  });

  // (fails before: yes — the drops its stops wrote last were still on their way as it exited: the watcher looked
  // for those commands again, and reported them stopped)
  test("a clean end, its stops done and what it told the watcher written through: the watcher has nothing to stop, and reports nothing", async () => {
    const dir = scratchDir("filament-reaper-clean-");
    const report = join(dir, "shells-reaped.json");
    const code = `
const { startCommand, SHELL, watcherReports, flushWatcher } = await import(${JSON.stringify(SHELL_URL)});
watcherReports({ file: ${JSON.stringify(report)} });
const cmds = Array.from({ length: 4 }, () => startCommand(SHELL, "sleep 30", { cwd: ${JSON.stringify(dir)}, env: process.env }));
await new Promise((r) => setTimeout(r, 500));
await Promise.all(cmds.map((c) => c.stop()));
await flushWatcher();
console.log(process.pid);
process.exit(0);`;
    const pid = Number(execFileSync(SELF, ["--input-type=module", "-e", code], { env: selfEnv(), encoding: "utf8", windowsHide: true, timeout: 60_000 }).trim());
    // Its watcher, a child of a process gone, ends at its stdin's end: with something listed, only after looking for it.
    const watchers = async () => (await processesNow()).filter((p) => p.ppid === pid && p.commandLine?.includes("shell-reaper.js")).length;
    await until(async () => (await watchers()) === 0, "its watcher to end", { timeoutMs: 60_000 });
    assert.equal(existsSync(report), false, existsSync(report) ? readFileSync(report, "utf8") : "");
  });

  // (fails before the cut ended its pass's tree: yes — the watcher's first pass, cut while its bash was blocked, had
  // Git Bash's launcher alone killed, and that bash ran on past the watcher's exit. Fails with the watcher's wait for
  // its ends taken out: no, not reliably — the cut's end takes the bash in its first round, about 0.1 s, while the
  // watcher's own table read and report come after it; "the watcher's exit" below shows the wait itself.)
  test("a pass of its stop cut while its bash is blocked: once the watcher has exited, neither that pass's launcher nor its bash is left", async () => {
    const m = String(90 + Math.random()).slice(0, 12);
    const dir = scratchDir("filament-reaper-cut-");
    const report = join(dir, "shells-reaped.json");
    const [fifos, taken, up, go, blocked, bashEnv] = ["fifo", "taken", "up", "go", "blocked", "env.sh"].map((n) => join(dir, n).replace(/\\/g, "/"));
    for (const d of [fifos, taken, up, go, blocked]) mkdirSync(d);
    /** The FIFOs, one for each bash that may block: no pass before one blocked, each cut 5 s on at least, reaches 8. */
    const FIFOS = 8;
    execFileSync(join(dirname(dirname(SHELL.file)), "usr", "bin", "mkfifo.exe"), Array.from({ length: FIFOS }, (_, i) => `${fifos}/${i}`), { windowsHide: true });
    // What each pass's bash runs before its line (bash reads the file BASH_ENV names first). Until one blocks, each takes
    // a FIFO of its own, says itself — a file in `up` named by its Windows id — and keeps its pass from going quiet, until
    // the test, having found it in Windows' table, tells it to block (a file in `go` by its id) or another has blocked.
    // Told, it says so (a file in `blocked` by its id) and reads its FIFO, which it holds open and nobody writes to — a
    // read that never returns, as a question to a wedged MSYS process does not. Each file is made whole, its name its
    // word; a FIFO is taken by making its file in `taken`, which noclobber makes fail where it is there. A pass cut before
    // its bash blocked — on Git Bash's slow start under load, before or after it said itself — leaves the block to the
    // bash of a pass after it; the passes after one blocked go on to their line. No two bashes share a FIFO: one MSYS
    // reader of a FIFO killed while another holds it leaves the other's reads and close hung (probed 12-02, 5 of 8).
    writeFileSync(
      bashEnv,
      `read -r w < /proc/$$/winpid; blocks() { for b in '${blocked}'/*; do [ -e "$b" ]; return; done; }; if ! blocks; then f=; set -C; for i in ${Array.from({ length: FIFOS }, (_, i) => i).join(" ")}; do { : > '${taken}'/$i; } 2>/dev/null && { f='${fifos}'/$i; break; }; done; set +C; if [ -n "$f" ]; then exec 3<>"$f"; : > '${up}'/"$w"; until [ -e '${go}'/"$w" ] || blocks; do echo; read -t 0.2 -u 3; done; if [ -e '${go}'/"$w" ]; then : > '${blocked}'/"$w"; read -u 3; fi; exec 3<&-; fi; fi\n`,
    );
    // A process that starts a command as Filament does, its watcher with it: the watcher takes BASH_ENV, and so each
    // pass it makes; the command is given the environment without it.
    const code = `
const { startCommand, SHELL, watcherReports } = await import(${JSON.stringify(SHELL_URL)});
watcherReports({ file: ${JSON.stringify(report)} });
const env = { ...process.env };
delete env.BASH_ENV;
startCommand(SHELL, "sleep ${m}", { cwd: ${JSON.stringify(dir)}, env });
console.log("started");
setInterval(() => {}, 1000);`;
    const child = spawn(SELF, ["--input-type=module", "-e", code], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true, env: selfEnv({ ...process.env, BASH_ENV: bashEnv }) });
    /** Rows of Windows' table now. */
    const rows = async () => {
      const t = await windowsTable({ waitMs: 30_000 });
      if (!t.procs) throw new Error(`Windows' process table could not be read (${t.why})`);
      return t.procs;
    };
    /** Each process as the table held it: never another given its id since. @param {{ pid: number, startedAt: number }[]} ps */
    const leftOf = async (ps) => (await rows()).filter((p) => ps.some((q) => q.pid === p.pid && q.startedAt === p.startedAt)).map((p) => p.pid);
    /**
     * Each pass's launcher and bash the test told to block, as Windows' table held them, by the bash's Windows id.
     * @type {Map<string, import("../src/adapters/tools/proc-tree.js").Proc[]>}
     */
    const told = new Map();
    /** The ids of bashes that said themselves once their pass was cut: none to tell. */
    const passed = new Set();
    try {
      await new Promise((done, fail) => {
        createInterface({ input: /** @type {any} */ (child.stdout) }).once("line", done);
        child.once("exit", (c) => fail(new Error(`it ended (${c}) before it started its command`)));
      });
      await until(async () => (await running(m)).some((p) => p.pid !== child.pid && p.name.toLowerCase() === "sleep.exe"), "its command's sleep to run", { timeoutMs: 20_000 });
      const reaper = (await processesNow()).find((p) => p.ppid === child.pid && p.commandLine?.includes("shell-reaper.js"));
      assert.ok(reaper, "its watcher in Windows' table");
      child.kill();
      await ended(child);
      // Each bash that says itself, found in the table with its launcher, is told to block; one gone, or whose launcher
      // is gone, was on a pass cut meanwhile. Its pass's room: a pass that keeps from going quiet runs to the passes' end.
      const block = /** @type {string[]} */ (
        await until(async () => {
          const done = readdirSync(blocked);
          if (done.length) return done;
          const fresh = readdirSync(up).filter((n) => !told.has(n) && !passed.has(n));
          if (!fresh.length) return null;
          const now = await rows();
          for (const n of fresh) {
            const bash = now.find((p) => p.pid === Number(n));
            const launcher = now.find((p) => p.pid === bash?.ppid);
            if (!bash || !launcher) {
              passed.add(n);
              continue;
            }
            assert.equal(launcher.ppid, reaper.pid, "its launcher, the process the watcher's pass spawned");
            told.set(n, [launcher, bash]);
            writeFileSync(join(go, n), "");
          }
          return null;
        }, "a pass's bash to block", { timeoutMs: 60_000 })
      );
      assert.ok(block.every((n) => told.has(n)), "only a bash told blocked");
      await until(async () => (await leftOf([reaper])).length === 0, "the watcher to exit", { timeoutMs: 90_000 });
      assert.deepEqual(await leftOf([...told.values()].flat()), [], "neither the launcher nor the bash it started is left");
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      // What a failure above left: the passes' processes as the table held them, and its command's, by its marker.
      const tree = [...told.values()].flat();
      if (tree.length && (await leftOf(tree)).length) await endTreesOf(tree.map((p) => ({ pid: p.pid, notAfter: p.startedAt })));
      const read = Date.now();
      const rest = (await running(m)).filter((p) => p.pid !== child.pid);
      if (rest.length) await endTreesOf(rest.map((p) => ({ pid: p.pid, notAfter: read })));
    }
  });

  // (fails before: yes — its shell's end let it go, and the stop begun after it went unwatched: the sleep ran on)
  test("ended while a stop begun after its command's shell ended is under way: what the shell left is ended", async () => {
    const m = String(90 + Math.random()).slice(0, 12);
    const report = join(scratchDir("filament-reaper-report-"), "shells-reaped.json");
    const child = await filamentLike(m, 0, report, { left: true });
    child.stdin?.write("stop\n");
    await ended(child);
    await until(async () => (await running(m)).length === 0, "what its command left to be ended", { timeoutMs: 60_000 });
    assert.equal((await reportOf(report)).commands, 1);
  });
});

describe("the watcher's exit", () => {
  // (fails before: yes — the watcher exited straight after its reap, the ends it had begun still under way: a pass's
  // tree's end cut that way left the pass's bash running where the exit came first)
  test("it exits once the ends it began are carried out, KILL_MS at most", async () => {
    const dir = scratchDir("filament-reaper-ends-");
    const done = join(dir, "carried-out");
    // The watcher's own program, run as its own main, its stdin a pipe whose end it waits for, as Filament starts it;
    // with ends under way as that stdin ends — one that settles in 3 s, and one that never does.
    const code = `
const { keepEnding } = await import(${JSON.stringify(KILL_TREE_URL)});
const { writeFileSync } = await import("node:fs");
const { fileURLToPath } = await import("node:url");
process.argv[1] = fileURLToPath(${JSON.stringify(REAPER_URL)});
await import(${JSON.stringify(REAPER_URL)});
keepEnding(new Promise((r) => setTimeout(r, 3000)).then(() => writeFileSync(${JSON.stringify(done)}, "")));
keepEnding(new Promise(() => {}));
console.log("watching");`;
    const child = spawn(SELF, ["--input-type=module", "-e", code], { env: selfEnv(), stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    try {
      await new Promise((ready, fail) => {
        createInterface({ input: /** @type {any} */ (child.stdout) }).once("line", ready);
        child.once("exit", (c) => fail(new Error(`it ended (${c}) before it watched`)));
      });
      const t0 = Date.now();
      child.stdin?.end();
      const exited = await Promise.race([ended(child).then(() => true), new Promise((r) => (timer = setTimeout(r, KILL_MS + 20_000, false)))]);
      assert.ok(exited, "it exited by KILL_MS, with room for a loaded machine");
      assert.equal(existsSync(done), true, `the end that settled was carried out before it exited (${Date.now() - t0} ms)`);
    } finally {
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
  });
});

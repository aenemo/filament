// @ts-check
// Filament's service on a Windows host (s3f4), its parts that need no Task Scheduler: the task's XML as schtasks /Create
// reads it and /Query gives it back, a Windows command line's words, and the runner (`filament service run`) — run here
// for real, Filament played by a Node script whose control file says whether it runs on, ends at once, or finds another
// Filament of its data folder (exit 6). Each runs on any platform: the runner is Node's own.
// (fails before: yes — there was no service-task.js: a Windows host had no service, `filament service` refused there)
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownMade, processMade } from "../src/cli/listening.js";
import { SUPERVISOR, TASK, argWord, argWords, askStop, logTail, readTaskXml, runRunner, runnerAt, runnerOf, serviceFiles, taskOf, taskXml, unaskStop, writeTaskXml } from "../src/cli/service-task.js";
import { removeDirs } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

/** Whether a process runs. @param {number} pid */
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Waited for until `ok` holds, a few seconds at most. @param {() => any} ok @param {string} what */
const until = async (ok, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const v = await ok();
    if (v) return v;
  }
  assert.fail(`waited ${ms} ms for ${what}`);
};

/** A data folder, and Filament played by a script whose control file says what it does as it starts. */
const machine = () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-runner-"));
  const data = join(dir, "data");
  mkdirSync(data);
  const control = join(dir, "control");
  writeFileSync(control, "run");
  const script = join(dir, "filament.cjs");
  writeFileSync(
    script,
    [
      'const fs = require("fs");',
      `console.log("filament " + process.pid + " " + (process.env.FILAMENT_SUPERVISOR || "-") + " " + process.argv.slice(2).join(" "));`,
      `const mode = fs.readFileSync(${JSON.stringify(control)}, "utf8").trim();`,
      'if (mode === "crash") process.exit(1);',
      'if (mode === "taken") process.exit(6);',
      "setInterval(() => {}, 1000);",
      "",
    ].join("\n"),
  );
  const ac = new AbortController();
  return {
    dir,
    data,
    script,
    f: serviceFiles(data),
    /** @param {string} mode */
    mode: (mode) => writeFileSync(control, mode),
    ac,
    /** The runner, with a short wait between starts. @param {{ port?: number | null, park?: boolean, launch?: () => { command: string, args: string[] } }} [o] */
    run: (o = {}) => runRunner({ dataDir: data, launch: () => ({ command: NODE, args: [script] }), againMs: 50, signal: ac.signal, ...o }),
    async close() {
      ac.abort();
      const r = await runnerOf(data);
      if (r?.server) process.kill(r.server);
      await removeDirs(dir);
    },
  };
};

test("the task's XML: at boot, as the user without their password (S4U), once at a time, never stopped for its age — and read back whole, its words with spaces, quotes and a trailing backslash", () => {
  const argv = ["C:\\Users\\Ada Lovelace\\AppData\\Local\\filament\\current\\node\\node.exe", "C:\\Users\\Ada Lovelace\\AppData\\Local\\filament\\current\\bin\\filament.js"];
  const dataDir = 'D:\\data & "more"\\';
  const xml = taskXml({ argv, dataDir, port: 20555, user: "HOST\\ada" });
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-16"?>\r\n'), "CRLF lines, as Task Scheduler writes its own");
  for (const l of ["<BootTrigger>", "<UserId>HOST\\ada</UserId>", "<LogonType>S4U</LogonType>", "<RunLevel>LeastPrivilege</RunLevel>", "<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>", "<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>", "<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>", "<Interval>PT1M</Interval>", `<URI>${TASK}</URI>`])
    assert.ok(xml.includes(l), l);
  assert.match(xml, /<Arguments>[^<]*&amp; \\&quot;more\\&quot;[^<]*<\/Arguments>/, "& and quotes as XML writes them");
  const t = taskOf(xml);
  assert.deepEqual(t, { command: argv[0], args: [argv[1], "--data-dir", dataDir, "service", "run", "--port", "20555"], dataDir, enabled: true });
  // Task Scheduler's own /Query /XML: its Enabled false where /Change /DISABLE turned it off.
  assert.equal(taskOf(xml.replace("<Enabled>true</Enabled>\r\n    <Hidden>", "<Enabled>false</Enabled>\r\n    <Hidden>"))?.enabled, false);
  assert.equal(taskOf(null), null);
  assert.equal(taskOf(taskXml({ argv, dataDir: "D:\\d", user: "ada" }))?.args.includes("--port"), false, "no --port where none is given");
});

test("a Windows command line's words, as a program's argv reads them back", () => {
  for (const w of ["plain", "with space", 'a"quote', "trail\\", "trail space\\", 'both\\"', "", "C:\\Program Files\\x"]) assert.deepEqual(argWords(argWord(w)), [w], JSON.stringify(w));
  assert.deepEqual(argWords('a "b c" d\\\\"e f"'), ["a", "b c", "d\\e f"]);
});

test("the XML file: UTF-16 with its mark, as schtasks reads it, and read back; none, null", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-task-xml-"));
  try {
    const file = join(dir, "task.xml");
    const xml = taskXml({ argv: ["n.exe", "f.js"], dataDir: "D:\\Café", user: "ada" });
    writeTaskXml(file, xml);
    const b = readFileSync(file);
    assert.deepEqual([b[0], b[1]], [0xff, 0xfe]);
    assert.equal(readTaskXml(file), xml);
    assert.equal(readTaskXml(join(dir, "none.xml")), null);
  } finally {
    await removeDirs(dir);
  }
});

test("the runner: Filament started with its supervisor said and its output in server.log, started again after it ends by itself, and no more once a stop is asked — runner.json then gone, the stop file too", async () => {
  const m = machine();
  try {
    const done = m.run({ port: 20555 });
    const first = await until(async () => (await runnerOf(m.data))?.server, "Filament started");
    const run = await runnerOf(m.data);
    assert.ok(run && run.since > 0 && run.since <= Date.now(), "when it started");
    assert.deepEqual({ ...run, since: 0 }, { pid: process.pid, server: first, starts: 1, task: null, since: 0, parked: false });
    await until(() => logTail(m.data, 5).some((l) => l.startsWith(`filament ${first} `)), "its output in the log");
    assert.ok(logTail(m.data, 5).includes(`filament ${first} ${SUPERVISOR} start --data-dir ${m.data} --port 20555`), logTail(m.data, 5).join("\n"));
    process.kill(first);
    const second = await until(async () => {
      const s = (await runnerOf(m.data))?.server;
      return s !== first && s;
    }, "started again");
    assert.equal((await runnerOf(m.data))?.starts, 2);
    assert.ok(logTail(m.data, 10).some((l) => /^\[service\] \S+ Filament ended \(exit code \d+\): started again in 0 s$/.test(l)), logTail(m.data, 10).join("\n"));
    askStop(m.data);
    process.kill(second);
    await done;
    assert.ok(!existsSync(m.f.runner) && !existsSync(m.f.stop), "nothing left behind");
    assert.match(logTail(m.data, 1)[0], /Filament ended \(exit code \d+\), stopped as asked$/);
  } finally {
    await m.close();
  }
});

test("the runner: one that ends as it starts is started less and less often, each start counted; one that finds another Filament of its data folder (exit 6) waits half a minute; a stop asked while it waits ends it", async () => {
  const m = machine();
  try {
    m.mode("crash");
    const done = m.run();
    await until(async () => ((await runnerOf(m.data))?.starts ?? 0) >= 3, "three starts");
    const waits = logTail(m.data, 50)
      .map((l) => /started again in (\d+) s$/.exec(l)?.[1])
      .filter(Boolean);
    assert.ok(waits.length >= 2, logTail(m.data, 50).join("\n"));
    // A start under way may read the new mode yet: the count from here on is at least the one now.
    const crashed = /** @type {number} */ ((await runnerOf(m.data))?.starts);
    m.mode("taken");
    await until(() => logTail(m.data, 1)[0]?.endsWith("another Filament of this data folder runs (exit code 6): tried again in 30 s"), "exit 6 said");
    const starts = (await runnerOf(m.data))?.starts;
    askStop(m.data);
    await done;
    assert.ok(!existsSync(m.f.runner));
    assert.ok(starts && starts >= crashed, `${starts}\n${logTail(m.data, 50).join("\n")}`);
  } finally {
    await m.close();
  }
});

test("the runner: a stop asked before it starts stands no more (a start is asked for); another runner of the data folder that runs, it leaves alone; its signal ends it", async () => {
  const m = machine();
  const other = spawn(NODE, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    // Asked before this runner's process began.
    askStop(m.data);
    writeFileSync(m.f.stop, String(Math.floor(performance.timeOrigin) - 60_000));
    const done = m.run();
    await until(async () => (await runnerOf(m.data))?.server, "Filament started, the old stop taken back");
    const server = /** @type {number} */ ((await runnerOf(m.data))?.server);
    m.ac.abort();
    process.kill(server);
    await done;
    assert.ok(!existsSync(m.f.runner));
    writeFileSync(m.f.runner, JSON.stringify({ pid: other.pid, server: 0, starts: 3 }));
    await runRunner({ dataDir: m.data, launch: () => assert.fail("not started: another runner runs it"), againMs: 50 });
    assert.equal(JSON.parse(readFileSync(m.f.runner, "utf8")).pid, other.pid, "its runner.json stays");
  } finally {
    other.kill();
    await until(() => !alive(/** @type {number} */ (other.pid)), "the other gone");
    await m.close();
  }
});

// (fails before: yes — runner.json was judged by its pid alone: one whose pid another process holds now named a runner,
// which filament stop waited on for the stop's limit and then ended)
test("runner.json, judged by what tells the processes it names from others given their pids since: written before the process under its pid was made, it names no runner, that pid said; its own, surely, its Filament too; one that says neither its runner's making nor when it was written, by its pid alone", async () => {
  const m = machine();
  const other = spawn(NODE, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    const pid = /** @type {number} */ (other.pid);
    await until(() => alive(pid), "the other started");
    mkdirSync(m.f.dir, { recursive: true });
    // A runner's that ended a minute ago, in another boot: its pid another process's since.
    writeFileSync(m.f.runner, JSON.stringify({ pid, server: 0, starts: 1, since: Date.now() - 60_000, startedAt: Date.now() - 60_000, made: "another-boot:1" }));
    assert.equal(await runnerOf(m.data), null, "no runner");
    assert.deepEqual(await runnerAt(m.data), { run: null, other: pid, sure: false, named: null, serverNamed: null });
    const startedAt = Date.now();
    writeFileSync(m.f.runner, JSON.stringify({ pid: process.pid, server: pid, starts: 2, since: startedAt, startedAt, made: ownMade(), serverMade: processMade(pid) ?? undefined }));
    const own = await runnerAt(m.data);
    assert.deepEqual({ ...own, named: null, serverNamed: null }, { run: { pid: process.pid, server: pid, starts: 2, task: null, since: startedAt, parked: false }, other: 0, sure: true, named: null, serverNamed: null });
    assert.deepEqual([own.named?.pid, own.serverNamed?.pid], [process.pid, pid]);
    writeFileSync(m.f.runner, JSON.stringify({ pid, server: 0, starts: 3 }));
    assert.deepEqual(await runnerAt(m.data), { run: { pid, server: 0, starts: 3, task: null, since: 0, parked: false }, other: 0, sure: false, named: { pid, startedAt: undefined, made: undefined }, serverNamed: null });
  } finally {
    other.kill();
    await until(() => !alive(/** @type {number} */ (other.pid)), "the other gone");
    await m.close();
  }
});

// (fails before: yes — a stop asked while the runner's process started, before runner.json said it ran, found no runner
// to wait for; the runner then took it back as one asked before it, and started Filament: filament stop said it was
// stopped, and it ran)
test("the runner: a stop asked once its process began, before runner.json says it runs, stands — it starts no Filament, and ends; a Mac's parks", async () => {
  const m = machine();
  try {
    askStop(m.data);
    await m.run({ launch: () => assert.fail("no Filament started: a stop was asked") });
    assert.ok(!existsSync(m.f.runner) && !existsSync(m.f.stop), "nothing left behind");
    askStop(m.data);
    const parked = m.run({ park: true, launch: () => assert.fail("no Filament started: a stop was asked") });
    await until(async () => (await runnerOf(m.data))?.parked, "parked");
    assert.ok(existsSync(m.f.stop), "the stop stands while it is parked");
    m.ac.abort();
    await parked;
  } finally {
    await m.close();
  }
});

// (fails before: yes — a runner asked to stop ended: under launchd, which starts again a job that ends, nothing would
// have kept it stopped, nor started it at filament start)
test("the runner, parked (a Mac's, under launchd): a stop asked ends Filament and parks it, as runner.json says; the stop taken back, it starts Filament again; its signal (launchd's SIGTERM) asks Filament to end, and it ends after", async () => {
  const m = machine();
  try {
    const done = m.run({ park: true });
    const first = await until(async () => (await runnerOf(m.data))?.server, "Filament started");
    askStop(m.data);
    process.kill(first);
    await until(async () => (await runnerOf(m.data))?.parked, "parked");
    assert.deepEqual({ ...(await runnerOf(m.data)), since: 0 }, { pid: process.pid, server: 0, starts: 1, task: null, since: 0, parked: true });
    assert.ok(existsSync(m.f.stop), "the stop stands while it is parked");
    assert.match(logTail(m.data, 1)[0], /Filament stays stopped, as asked, until filament start$/);
    unaskStop(m.data);
    const second = await until(async () => (await runnerOf(m.data))?.server, "started again");
    assert.notEqual(second, first);
    assert.equal((await runnerOf(m.data))?.parked, false);
    assert.equal((await runnerOf(m.data))?.starts, 2);
    m.ac.abort();
    await done;
    await until(() => !alive(second), "its Filament asked to end, and ended");
    assert.ok(!existsSync(m.f.runner), "the runner ended after it");
  } finally {
    await m.close();
  }
});

// (fails before: yes — a stop asked as the runner started Filament, past its look at the stop file, was never seen: the
// Filament it started ran on, and the runner with it, waiting on it, until whoever asked killed the runner alone)
test("the runner: a stop asked as it starts Filament — past its look at the stop file — ends that Filament at once, and the runner ends", async () => {
  const m = machine();
  try {
    let asked = false;
    const done = m.run({
      launch: () => {
        // The stop comes as Filament is started: after the runner looked for one.
        if (!asked) askStop(m.data);
        asked = true;
        return { command: NODE, args: [m.script] };
      },
    });
    const ended = await Promise.race([done.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))]);
    assert.ok(ended, `the runner ended: ${logTail(m.data, 5).join("\n")}`);
    const started = logTail(m.data, 10)
      .map((l) => /Filament started \(process (\d+)\)$/.exec(l)?.[1])
      .filter(Boolean)
      .map(Number);
    assert.equal(started.length, 1, logTail(m.data, 10).join("\n"));
    await until(() => !alive(started[0]), "the Filament it started ended");
    assert.match(logTail(m.data, 1)[0], /stopped as asked$/);
    assert.ok(!existsSync(m.f.runner) && !existsSync(m.f.stop), "nothing left behind");
  } finally {
    await m.close();
  }
});

// (fails before: yes — two runners started at once each found no runner.json, as neither had written it yet, and both ran
// the data folder: the second's Filament found the first's (exit 6) and its runner tried again every 30 s, for good,
// runner.json the one or the other's — so a stop asked of one left the other's Filament running)
test("the runner: of two started at once on one data folder, one runs it and the other ends at once", async () => {
  const m = machine();
  /** @type {import("node:child_process").ChildProcess[]} */
  const runners = [];
  try {
    const go = join(m.dir, "go");
    const lib = new URL("../src/cli/service-task.js", import.meta.url).href;
    const runner = join(m.dir, "runner.mjs");
    writeFileSync(
      runner,
      [
        'import { existsSync, writeFileSync } from "node:fs";',
        `import { runRunner } from ${JSON.stringify(lib)};`,
        // Both loaded, then let go at one moment.
        `writeFileSync(${JSON.stringify(join(m.dir, "ready-"))} + process.pid, "");`,
        `while (!existsSync(${JSON.stringify(go)})) {}`,
        `await runRunner({ dataDir: ${JSON.stringify(m.data)}, againMs: 50, launch: () => ({ command: process.execPath, args: [${JSON.stringify(m.script)}] }) });`,
        "",
      ].join("\n"),
    );
    for (let i = 0; i < 2; i++) runners.push(spawn(NODE, [runner], { stdio: "ignore" }));
    await until(() => runners.every((c) => existsSync(join(m.dir, `ready-${c.pid}`))), "both runners loaded", 30_000);
    writeFileSync(go, "");
    const exits = runners.map((c) => new Promise((r) => c.once("exit", () => r(c.pid))));
    const first = await Promise.race([...exits, new Promise((r) => setTimeout(() => r(0), 8000))]);
    assert.ok(first, "one of the two ended");
    const run = await until(async () => {
      const r = await runnerOf(m.data);
      return r?.server && r;
    }, "the other runs Filament");
    assert.notEqual(run.pid, first, "runner.json is the one that runs");
    assert.ok(alive(run.pid));
    await new Promise((r) => setTimeout(r, 500));
    const started = logTail(m.data, 20).filter((l) => /Filament started \(process \d+\)$/.test(l));
    assert.equal(started.length, 1, logTail(m.data, 20).join("\n"));
    askStop(m.data);
    process.kill(run.server);
    await until(async () => !(await runnerOf(m.data)), "the runner ended as asked");
  } finally {
    for (const c of runners) c.kill();
    await m.close();
  }
});

test("the runner: a log past 5 MB is set aside as server.log.1 at a start", async () => {
  const m = machine();
  try {
    mkdirSync(m.f.dir, { recursive: true });
    writeFileSync(m.f.log, "x".repeat(5 * 1024 * 1024 + 1));
    const done = m.run();
    const server = await until(async () => (await runnerOf(m.data))?.server, "Filament started");
    assert.ok(existsSync(`${m.f.log}.1`));
    await until(() => readFileSync(m.f.log, "utf8").length > 0, "a new log begun");
    assert.ok(readFileSync(m.f.log, "utf8").length < 1000);
    askStop(m.data);
    process.kill(server);
    await done;
  } finally {
    await m.close();
  }
});

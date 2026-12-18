// @ts-check
// Windows' process table, and a process ended with everything under it, without WMI (adapters/tools/proc-tree.js,
// t-wmi-stop). taskkill /T and Get-CimInstance find children through WMI, which a busy machine slows past their time:
// under eight test files at a time taskkill overran its 10 s some 38 times a run, and with WMI saturated every stop
// failed at once. What the type prints is read here as words; on this machine a table is read, a tree is ended through
// its parent's id, an id named after its process was made is left alone, and a tree is ended while WMI is held busy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HELPER_NAME, endTrees, endTreesBy, helperMakes, procTreeReports, readEnd, readRows, runOutcome, useHelperDir, usePowerShell, windowsTable } from "../src/adapters/tools/proc-tree.js";
import { endWindowsTrees, killTree, TASKKILL_MS } from "../src/adapters/tools/kill-tree.js";
import { POWERSHELL } from "../src/adapters/tools/shell.js";
import { scratchDir } from "./helpers/scratch.js";
import { scaledMs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const ONLY_WIN = { skip: process.platform !== "win32" && "Windows' own table" };
// A process that starts another outside its own job, as a shell starts a program, writes that one's id to the file it
// is given, and waits. Killed alone, it leaves the other running.
const PARENT =
  'const c = require("child_process").spawn(process.execPath, ["-e", "setTimeout(()=>{},60000)"], { stdio: "ignore", detached: true, windowsHide: true }); require("fs").writeFileSync(process.argv[1], String(c.pid)); setTimeout(() => {}, 60000);';

/** @param {number} pid */
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * A parent and the process it started outside its job, both ended at the test's end where nothing ended them before.
 * @param {import("node:test").TestContext} t
 */
const family = async (t) => {
  const file = join(scratchDir("filament-proctree-"), "child");
  const parent = spawn(NODE, ["-e", PARENT, file], { stdio: "ignore", windowsHide: true });
  let child = 0;
  t.after(() => {
    for (const pid of [parent.pid, child]) if (pid && alive(pid)) process.kill(pid);
  });
  child = await until(() => {
    try {
      return Number(readFileSync(file, "utf8")) || 0;
    } catch {
      return 0;
    }
  }, "the parent to start its child", { timeoutMs: 20_000 });
  return { parent, pid: Number(parent.pid), child };
};

/** where.exe as PowerShell: it refuses PowerShell's arguments, so neither the type nor its helper's make loads. */
const brokenPowerShell = () => {
  const ps = join(scratchDir("filament-proctree-ps-"), "powershell.exe");
  copyFileSync(join(process.env.SystemRoot || "C:\\Windows", "System32", "where.exe"), ps);
  return ps;
};

test("the type's rows are read as processes: malformed lines left out, a command line whole", () => {
  const text = ["4\t0\t1764300000000\tSystem", "not a row", '77\t4\t1764300000123\tnode.exe\tnode -e "a b"', "88\tx\t1\tbad.exe", ""].join("\n");
  assert.deepEqual(readRows(text), [
    { pid: 4, ppid: 0, startedAt: 1764300000000, name: "System" },
    { pid: 77, ppid: 4, startedAt: 1764300000123, name: "node.exe" },
  ]);
  assert.deepEqual(
    readRows(text, true).map((p) => p.commandLine),
    ["", 'node -e "a b"'],
  );
});

test("an end's report in words: through only where its rounds settled with nothing left", () => {
  assert.deepEqual(readEnd("gone\t12\nended\t3\ndone\n", 10_000), { ran: true, through: true, why: "", ended: 3 });
  assert.deepEqual(readEnd("ended\t2\ntime\n", 10_000), { ran: true, through: false, why: "its tree's end did not settle in 10 s", ended: 2 });
  assert.deepEqual(readEnd("left\t40\tnode.exe\nleft\t41\tsvc.exe (access denied)\nended\t1\ndone\n", 10_000), {
    ran: true,
    through: false,
    why: "still running: node.exe (40), svc.exe (access denied) (41)",
    ended: 1,
  });
});

test("a run's end read: started only where it printed that the type loaded, or ran out of time; PowerShell's error in a line", () => {
  assert.deepEqual(runOutcome(null, "loaded\nrows", "", 10_000), { ok: true, out: "rows" });
  assert.deepEqual(runOutcome(null, "", "", 10_000), { ok: false, started: false, why: "the process table's type did not load" });
  const clixml = '#< CLIXML\r\n<Objs Version="1.1.0.1"><S S="Error">Cannot add type. Definition of new types is not supported in this language mode._x000D__x000A_</S></Objs>';
  assert.deepEqual(runOutcome(Object.assign(new Error("Command failed"), { code: 1 }), "", clixml, 10_000), {
    ok: false,
    started: false,
    why: "Cannot add type. Definition of new types is not supported in this language mode.",
  });
  assert.deepEqual(runOutcome(Object.assign(new Error("Command failed"), { code: 1 }), "loaded\n", "boom", 10_000), { ok: false, started: true, why: "boom" });
  assert.deepEqual(runOutcome(Object.assign(new Error("Command failed: powershell.exe -EncodedCommand JABF…"), { code: 2 }), "", "", 10_000), { ok: false, started: false, why: "Windows PowerShell exited 2" }, "not Node's words, which carry the script");
  assert.deepEqual(runOutcome(Object.assign(new Error("spawn C:\\x\\powershell.exe ENOENT"), { code: "ENOENT" }), "", "", 10_000), { ok: false, started: false, why: "spawn C:\\x\\powershell.exe ENOENT" });
  assert.deepEqual(runOutcome(Object.assign(new Error("killed"), { killed: true }), "", "", 10_000), { ok: false, started: true, why: "did not finish in 10 s" }, "out of time, it may have been on its way");
});

// (fails before: yes — t-wmi-stop: the table was read through Get-CimInstance, WMI's)
test("Windows' own table holds this process, with its parent, when it was made and its command line", ONLY_WIN, async () => {
  const t = await windowsTable({ waitMs: 30_000, commandLines: true });
  assert.ok(t.procs, "why" in t ? t.why : "");
  const me = t.procs.find((p) => p.pid === process.pid);
  assert.ok(me, "this process is listed");
  assert.equal(me.ppid, process.ppid);
  assert.ok(Math.abs(me.startedAt - (Date.now() - process.uptime() * 1000)) < 5_000, `made ${me.startedAt}, by Node's count ${Date.now() - process.uptime() * 1000}`);
  assert.match(String(me.commandLine), /proc-tree\.test\.js/);
  assert.equal((await windowsTable({ waitMs: 30_000 })).procs?.find((p) => p.pid === process.pid)?.commandLine, undefined, "no command lines where not asked for");
});

test("a tree is ended through its parent's id: the parent and what it started outside its job", ONLY_WIN, async (t) => {
  const f = await family(t);
  const r = await endTrees([{ pid: f.pid }], { waitMs: TASKKILL_MS });
  // Each of the two, and the console host Windows may have made the parent (conhost.exe, under it in the table).
  assert.deepEqual([r.ran, r.through, r.why, r.ended >= 2], [true, true, "", true], JSON.stringify(r));
  assert.deepEqual([alive(f.pid), alive(f.child)], [false, false], "both are gone as the end answers");
});

// (fails before: yes — taskkill was handed a bare id, and ended whatever process held it by then)
test("an id named before its process was made is another's: nothing under it is ended", ONLY_WIN, async (t) => {
  const f = await family(t);
  const r = await endTrees([{ pid: f.pid, notAfter: Date.now() - 60_000 }], { waitMs: TASKKILL_MS });
  assert.deepEqual(r, { ran: true, through: true, why: "", ended: 0 });
  assert.deepEqual([alive(f.pid), alive(f.child)], [true, true]);
  // Named as it is, it is the one: ended with what it started.
  assert.ok((await endTrees([{ pid: f.pid, notAfter: Date.now() }], { waitMs: TASKKILL_MS })).ended >= 2);
  assert.deepEqual([alive(f.pid), alive(f.child)], [false, false]);
});

// (fails before: yes — the review of t-wmi-stop: the deadline ended the rounds after the first, so a type that started
// late ended the whole tree and said "time", and the kill fell to the direct one, said as a failure)
test("an end whose type starts past its rounds' deadline ends the tree, looks once more, and runs through", ONLY_WIN, async (t) => {
  const f = await family(t);
  const r = await endTreesBy([{ pid: f.pid, notAfter: Date.now() }], Date.now() - 1, TASKKILL_MS);
  assert.deepEqual([r.through, r.why, r.ended >= 2], [true, "", true], JSON.stringify(r));
  assert.deepEqual([alive(f.pid), alive(f.child)], [false, false]);
});

// (fails before: yes — the review of t-wmi-stop: a type that could not run cost a PowerShell start at every kill, and
// nothing said that ending processes had fallen back to WMI)
test("where the type cannot run, trees end through taskkill, said once; it is not tried again for a while", ONLY_WIN, async (t) => {
  /** @type {string[]} */
  const said = [];
  procTreeReports({ log: (level, text) => void said.push(`${level} ${text}`) });
  // No helper made yet, and a PowerShell that can neither make it nor run the type.
  const ps = brokenPowerShell();
  usePowerShell(ps);
  useHelperDir(scratchDir("filament-proctree-helper-"));
  t.after(() => {
    usePowerShell(null);
    useHelperDir(null);
    procTreeReports({ log: () => {} });
  });
  const f = await family(t);
  // Room past TASKKILL_MS: the stand-in, a file copied a moment ago, may start seconds late on a busy machine (its
  // first run is scanned), and the type's tries and taskkill share the bound.
  assert.deepEqual(await endWindowsTrees([{ pid: f.pid, notAfter: Date.now() }], { waitMs: 3 * TASKKILL_MS }), { through: true, why: "" });
  assert.deepEqual([alive(f.pid), alive(f.child)], [false, false], "taskkill /T ended the tree");
  assert.equal(said.length, 2, said.join(" | "));
  assert.match(said[0], /^warn Filament's helper for Windows' process table could not be made \(its compile .+\): it reads the table through Windows PowerShell, which takes longer; it tries again in 10 min$/);
  const why = /^warn Windows' process table could not be read without WMI \((.+)\): Filament ends processes through taskkill \/T and lists them through Get-CimInstance, which a busy machine stalls; it tries again in 10 min$/.exec(said[1])?.[1];
  assert.ok(why, said[1]);
  // Taken away, a PowerShell started again would fail to start: the reason kept is the one said.
  rmSync(ps);
  assert.deepEqual(await windowsTable({ waitMs: 30_000 }), { procs: null, started: false, why });
  assert.equal(said.length, 2, "said once");
  // Tried again, it runs in PowerShell, the helper not tried again before its time: said too.
  usePowerShell(null);
  const makes = helperMakes();
  procTreeReports({ log: (level, text) => void said.push(`${level} ${text}`) });
  assert.ok((await windowsTable({ waitMs: 60_000 })).procs);
  assert.equal(helperMakes(), makes, "no make of the helper");
  assert.equal(said.length, 2, "a fresh start of the type says nothing");
});

// (fails before: yes — pf-tools: each read and each end started Windows PowerShell, which compiled the type for the
// call: 0.5 s a read, 0.3 s of it PowerShell's start)
test("the type is made once into a helper: two reads at once wait for one make, and reads and ends go on without PowerShell", ONLY_WIN, async (t) => {
  const dir = scratchDir("filament-proctree-helper-");
  useHelperDir(dir);
  t.after(() => {
    useHelperDir(null);
    usePowerShell(null);
  });
  const makes = helperMakes();
  const [a, b] = await Promise.all([windowsTable({ waitMs: 60_000 }), windowsTable({ waitMs: 60_000 })]);
  assert.ok(a.procs && b.procs, JSON.stringify([a, b]).slice(0, 300));
  assert.equal(helperMakes() - makes, 1, "one make");
  assert.deepEqual(readdirSync(dir), [HELPER_NAME], "nothing of the make left beside the helper");
  // PowerShell taken away: the helper alone reads the table, command lines too, and ends a tree.
  usePowerShell(brokenPowerShell());
  const f = await family(t);
  const table = await windowsTable({ waitMs: 30_000, commandLines: true });
  assert.match(String(table.procs?.find((p) => p.pid === process.pid)?.commandLine), /proc-tree\.test\.js/);
  assert.ok(table.procs?.some((p) => p.pid === f.child && p.ppid === f.pid), "the parent's child, under it");
  const r = await endTrees([{ pid: f.pid, notAfter: Date.now() }], { waitMs: TASKKILL_MS });
  assert.deepEqual([r.ran, r.through, r.why, r.ended >= 2], [true, true, "", true], JSON.stringify(r));
  assert.deepEqual([alive(f.pid), alive(f.child)], [false, false]);
});

// (fails before: yes — pf-tools: there was no helper to lose)
test("a helper found gone is made again, saying nothing; one taken as it is made, or found that will not run, is said once and not made again for a while; PowerShell reads meanwhile", ONLY_WIN, async (t) => {
  /** @type {string[]} */
  const said = [];
  procTreeReports({ log: (level, text) => void said.push(`${level} ${text}`) });
  const dir = scratchDir("filament-proctree-helper-");
  useHelperDir(dir);
  t.after(() => {
    useHelperDir(null);
    procTreeReports({ log: () => {} });
  });
  const file = join(dir, HELPER_NAME);
  // Windows can briefly keep the image mapped after the helper's exit.
  const takeAway = () => until(() => {
    try {
      unlinkSync(file);
      return true;
    } catch (/** @type {any} */ e) {
      if (!["EPERM", "EBUSY"].includes(e?.code)) throw e;
      return false;
    }
  }, "Windows to release the process helper");
  const read = async () => assert.ok((await windowsTable({ waitMs: 60_000 })).procs);
  await read();
  assert.ok(existsSync(file));
  // Found as a start finds it (another Filament made it), then the folder cleaned: this read goes through PowerShell,
  // and the next makes the helper again.
  useHelperDir(dir);
  await read();
  await takeAway();
  const makes = helperMakes();
  await read();
  await read();
  assert.equal(helperMakes() - makes, 1, "made again");
  assert.ok(existsSync(file));
  assert.deepEqual(said, []);
  // Made a moment ago and taken away: something takes it as it comes.
  await takeAway();
  await read();
  assert.equal(said.length, 1, said.join(" | "));
  assert.match(said[0], /^warn Filament's helper for Windows' process table was taken away \d+ s after it was made: it reads the table through Windows PowerShell, which takes longer; it tries again in 10 min$/);
  await read();
  assert.equal(helperMakes() - makes, 1, "not made again before its time");
  assert.equal(said.length, 1, "said once");
  // Found, a file under its name that is no program: put aside.
  useHelperDir(dir);
  said.length = 0;
  writeFileSync(file, "not a program");
  await read();
  assert.equal(existsSync(file), false, "put aside");
  assert.equal(said.length, 1, said.join(" | "));
  assert.match(said[0], /^warn Filament's helper for Windows' process table could not run \(could not start \(spawn UNKNOWN\)\): it reads the table through Windows PowerShell, which takes longer; it tries again in 10 min$/);
  await read();
  assert.equal(existsSync(file), false, "not made again before its time");
  assert.equal(said.length, 1, "said once");
});

// (fails before: yes — pf-tools: nothing made the helper, so nothing was left of it)
test("a make tidies its folder: parts of makes whose process ended, and other types' helpers unused for 30 days, go", ONLY_WIN, async () => {
  const dir = scratchDir("filament-proctree-helper-");
  useHelperDir(dir);
  try {
    // A process that has ended, its id in the name of a part it left.
    const gone = spawn(NODE, ["-e", ""], { stdio: "ignore", windowsHide: true });
    await new Promise((r) => gone.once("exit", r));
    const name = (/** @type {string} */ hash) => `filament-proctree-${hash}.exe`;
    for (const f of [`filament-proctree-aaaaaaaaaaaa-${gone.pid}-0badf00d.exe`, `filament-proctree-aaaaaaaaaaaa-${gone.pid}-0badf00d.cs`, `filament-proctree-aaaaaaaaaaaa-${process.pid}-0badf00d.cs`, name("bbbbbbbbbbbb"), name("cccccccccccc")]) writeFileSync(join(dir, f), "x");
    const old = new Date(Date.now() - 31 * 86_400_000);
    utimesSync(join(dir, name("bbbbbbbbbbbb")), old, old);
    assert.ok((await windowsTable({ waitMs: 60_000 })).procs);
    assert.deepEqual(readdirSync(dir).sort(), [`filament-proctree-aaaaaaaaaaaa-${process.pid}-0badf00d.cs`, name("cccccccccccc"), HELPER_NAME].sort(), "a running make's part, a helper used lately, and its own stay");
  } finally {
    useHelperDir(null);
  }
});

// (fails before: yes — beside these eight loops taskkill /T took 4.2 s to end this tree (11-28), past the kill's 3 s
// here, where Windows' own table took 0.6 s; under eight test files taskkill overran its 10 s some 38 times a run, and
// failed at once with HRESULT 0x80041032 where WMI was saturated)
test("a kill ends its tree while WMI is held busy, and says nothing", { ...ONLY_WIN, skip: ONLY_WIN.skip || (!POWERSHELL && "needs Windows PowerShell"), timeout: 120_000 }, async (t) => {
  // Eight loops that each ask WMI for the whole process table, as fast as it answers, for the test's length.
  const loops = Array.from({ length: 8 }, () =>
    spawn(String(POWERSHELL?.file), ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "while ($true) { $null = Get-CimInstance Win32_Process }"], { stdio: "ignore", windowsHide: true }),
  );
  t.after(() => {
    for (const l of loops) l.kill();
  });
  // They are at WMI once WMI's own host is busy with them: a moment after their PowerShell is up.
  await new Promise((r) => setTimeout(r, 3_000));
  const f = await family(t);
  /** @type {string[]} */
  const said = [];
  // A machine busy with more than this run gives it more (FILAMENT_TEST_WAIT_SCALE), as every wait.
  await killTree(f.parent, { warn: (w) => said.push(w), waitMs: scaledMs(3_000) });
  assert.deepEqual(said, [], "its tree's end ran through in its time");
  assert.deepEqual([alive(f.pid), alive(f.child)], [false, false]);
});

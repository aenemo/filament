// @ts-check
// filament service (the remote plan's sv-service): Filament for servers run by systemd's user manager — its unit, the
// calls that install, start, stop and remove it, its status and log, and `filament stop` / `filament restart` under
// it. systemd is played by stand-ins on the PATH — systemctl, loginctl and journalctl: one Node script that notes each
// call and answers as systemd would, its state in a file — and Filament by a server of the test's own, its
// listening.json in a data folder of its own; HOME is a throwaway folder and the platform Linux. On Windows, where no
// script runs by its name, the stand-ins run through Node (service.js `tools`); on Linux they run as systemd's would.
// (fails before: yes — there was no `filament service`: `filament service install` was no command, exit 2; `filament
// stop` under systemd posted /shutdown and systemd started Filament again 3 s on; About said nothing restarts it)
import { test, describe, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir, userInfo } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { processRuns, writeListening } from "../src/cli/listening.js";
import { EXIT } from "../src/cli/client.js";
import { runCli } from "../src/cli/main.js";
import { LABEL, launcherOf, plistArgs, plistText, raiseStopLimit, runService, startUnit, tools, unitText, unitWords } from "../src/cli/service.js";
import { TASK, argWord, readTaskXml, runnerOf, serviceFiles, taskOf, taskXml } from "../src/cli/service-task.js";
import { STOP_WAIT_MS } from "../src/core/stop-limits.js";
import { restartWords } from "../src/ui/harness/settings/about.js";
import { removeDirs } from "./helpers/wait.js";
import { IN_THE_APP, ON_NODE, NODE, SELF, selfEnv } from "./helpers/runtime.js";

const WIN = process.platform === "win32";
const ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * systemd, as its tools answer: systemctl --user, loginctl and journalctl, run with the tool's name and its words. Each
 * call is noted in the file FAKE_SYSTEMD_CALLS names, one line each; the state — the manager, the unit as the last
 * daemon-reload read it, whether it runs and its pid, lingering, the journal — is in FAKE_SYSTEMD's, written back only
 * where a call changes it (status's calls run at once). Written to a file as it is here, run by Node.
 * @param {any} require
 */
function fakeSystemd(require) {
  const fs = require("fs");
  const [tool, ...args] = process.argv.slice(2);
  const file = String(process.env.FAKE_SYSTEMD);
  fs.appendFileSync(String(process.env.FAKE_SYSTEMD_CALLS), `${JSON.stringify([tool, ...args])}\n`);
  const s = JSON.parse(fs.readFileSync(file, "utf8"));
  let changed = false;
  /** @param {string} [out] @param {number} [code] @param {string} [err] */
  const end = (out = "", code = 0, err = "") => {
    if (changed) fs.writeFileSync(file, JSON.stringify(s));
    if (out) process.stdout.write(`${out}\n`);
    if (err) process.stderr.write(`${err}\n`);
    process.exitCode = code;
  };
  const start = () => {
    changed = true;
    if (s.active === "active") return;
    // One that cannot start (crashes) ends as it starts: no main process, and systemd waits 3 s to start it again.
    if (s.crashes) return void Object.assign(s, { active: "activating", mainPid: 0, ranUnit: s.loaded });
    Object.assign(s, { active: "active", mainPid: ++s.pids, running: "systemd", ranUnit: s.loaded });
  };
  const stop = () => {
    changed = true;
    // systemd stops what it runs: one started by hand goes on.
    Object.assign(s, { active: "inactive", mainPid: 0, running: s.running === "systemd" ? null : s.running });
  };
  if (tool === "loginctl") {
    if (args.join(" ") !== `show-user ${s.user} -p Linger`) return end("", 1, `Unknown command ${args.join(" ")}.`);
    return s.linger === null ? end("", 1, `Failed to get user: User ${s.user} is not logged in or lingering.`) : end(`Linger=${s.linger ? "yes" : "no"}`);
  }
  if (tool === "journalctl") return end(s.journal.join("\n"));
  if (args[0] !== "--user") return end("", 1, "Failed to connect to bus: the system's, not the user's");
  if (s.manager !== true) return end("", 1, s.manager);
  const [verb, ...rest] = args.slice(1);
  if (verb === "show-environment")
    return end([`HOME=${s.home}`, `USER=${s.user}`, ...(s.path ? [`PATH=${s.path}`] : []), ...(s.xdgConfig ? [`XDG_CONFIG_HOME=${s.xdgConfig}`] : []), "LANG=C.UTF-8"].join("\n"));
  if (verb === "daemon-reload") {
    changed = true;
    s.loaded = fs.existsSync(s.unitFile) ? fs.readFileSync(s.unitFile, "utf8") : null;
    return end();
  }
  const unit = rest.find((w) => !w.startsWith("-"));
  if (unit !== "filament") return end("", 1, `Unit ${unit}.service not found.`);
  if (verb === "is-active") return end(s.active, s.active === "active" ? 0 : 3);
  if (verb === "is-enabled") return end(s.loaded ? s.enabled : "not-found", s.loaded && s.enabled === "enabled" ? 0 : 1);
  if (verb === "show" && rest.join(" ") === "filament -p MainPID --value") return end(String(s.mainPid));
  if (!s.loaded) return end("", 1, `Failed to ${verb} unit: Unit file filament.service does not exist.`);
  if (verb === "enable") {
    changed = true;
    s.enabled = "enabled";
    if (rest.includes("--now")) start();
    return end("", 0, `Created symlink ${s.home}/.config/systemd/user/default.target.wants/filament.service → ${s.unitFile}.`);
  }
  if (verb === "disable") {
    changed = true;
    s.enabled = "disabled";
    if (rest.includes("--now")) stop();
    return end("", 0, `Removed "${s.home}/.config/systemd/user/default.target.wants/filament.service".`);
  }
  if (verb === "start") return start(), end();
  if (verb === "stop") return stop(), end();
  if (verb === "restart") return stop(), start(), end();
  return end("", 1, `Unknown command verb '${verb}'.`);
}

/** The systemd folders a user's service gets on its PATH, as service.js adds them. */
const SYSTEM_PATH = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"];

/** A word as systemd reads it back: in quotes where it holds a space, a quote or a backslash. @param {string} w */
const q = (w) => (/[\s"'\\;]/.test(w) ? `"${w.replace(/[\\"]/g, "\\$&")}"` : w);

/**
 * A Linux server's machine, of the test's own: a HOME, a data folder, the stand-ins on a PATH of their own, systemd's
 * state, and a Filament that answers while the state says one runs — by hand, under the app, or under systemd —, at the
 * address its listening.json says. Its /api/shutdown ends it (busy: refused, as a turn running refuses it); under
 * systemd its unit then waits to start it again, which the stand-ins leave to the calls that follow.
 */
const serverMachine = async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-service-"));
  const home = join(dir, "home");
  const data = join(dir, "data");
  const bin = join(dir, "bin");
  for (const d of [home, data, bin]) mkdirSync(d, { recursive: true });
  const fake = join(dir, "fake-systemd.cjs");
  writeFileSync(fake, `(${fakeSystemd})(require);\n`);
  for (const tool of ["systemctl", "loginctl", "journalctl"]) {
    const file = join(bin, tool);
    writeFileSync(file, WIN ? "" : `#!/bin/sh\nexec "${NODE}" "${fake}" ${tool} "$@"\n`);
    if (!WIN) chmodSync(file, 0o755);
  }
  const stateFile = join(dir, "systemd.json");
  const callsFile = join(dir, "calls.jsonl");
  writeFileSync(callsFile, "");
  const unitFile = join(home, ".config", "systemd", "user", "filament.service");
  /** @type {Record<string, any>} */
  const initial = { manager: true, home, xdgConfig: null, path: null, user: "ada", unitFile, loaded: null, ranUnit: null, active: "inactive", enabled: "not-found", mainPid: 0, pids: 4241, running: null, busy: false, crashes: false, linger: false, journal: ["Nov 08 09:00:01 srv filament[4242]: Filament 9.9.9 listening on http://localhost:20300", "Nov 08 09:00:01 srv filament[4242]:   harness     : http://localhost:20300/ui/harness.html"] };
  writeFileSync(stateFile, JSON.stringify(initial));
  const read = () => JSON.parse(readFileSync(stateFile, "utf8"));
  /** @param {Record<string, any>} change */
  const set = (change) => writeFileSync(stateFile, JSON.stringify({ ...read(), ...change }));
  /** @type {{ method: string, path: string, body: any }[]} */
  const came = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const s = read();
      const path = String(req.url || "");
      const body = raw ? JSON.parse(raw) : null;
      came.push({ method: String(req.method), path, body });
      if (!s.running) {
        res.statusCode = 503;
        return void res.end(JSON.stringify({ error: "not running" }));
      }
      if (path === "/api/state") return void res.end(JSON.stringify({ version: "9.9.9", dataDir: data, uptimeMs: 1000, supervisor: s.running === "hand" ? null : s.running }));
      if (req.method === "POST" && path === "/api/shutdown") {
        if (body?.ifIdle === true && s.busy) {
          res.statusCode = 409;
          return void res.end(JSON.stringify({ ok: false, turns: 1, note: "not stopped: 1 turn running in “Fix the build”" }));
        }
        set({ running: null, mainPid: 0, active: s.running === "systemd" ? "activating" : s.active });
        return void res.end(JSON.stringify({ ok: true, inflight: 0, note: "stopping now" }));
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: `no ${req.method} ${path}` }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
  const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
  writeListening(data, { host: "127.0.0.1", port, pid: process.pid, version: "9.9.9", startedAt: 1 });
  return {
    dir,
    home,
    data,
    bin,
    fake,
    unitFile,
    came,
    url: `http://127.0.0.1:${port}`,
    read,
    set,
    /** The calls the stand-ins took, in order; each noted from here on. */
    calls: () => {
      const all = readFileSync(callsFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
      writeFileSync(callsFile, "");
      return /** @type {string[][]} */ (all);
    },
    /** On Node, as a server runs Filament, unless `o` says otherwise. @param {string[]} argv @param {{ runtime?: import("../src/core/runtime.js").Runtime }} [o] */
    async run(argv, o = {}) {
      /** @type {{ out: string[], err: string[], wrote: string }} */
      const said = { out: [], err: [], wrote: "" };
      const term = /** @type {any} */ ({ input: Readable.from([]), output: new PassThrough(), tty: false });
      const code = await runCli(argv, { dataDir: data, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s), write: (s) => (said.wrote += s), runtime: ON_NODE, ...o });
      return { code, out: said.out.join("\n"), err: said.err.join("\n"), wrote: said.wrote };
    },
    async close() {
      server.closeAllConnections();
      await new Promise((r) => server.close(() => r(undefined)));
      await removeDirs(dir);
    },
  };
};

/** The calls a first install makes, nothing running before it. */
const INSTALL_CALLS = [
  ["systemctl", "--user", "show-environment"],
  ["systemctl", "--user", "is-active", "filament"],
  ["systemctl", "--user", "daemon-reload"],
  ["systemctl", "--user", "enable", "--now", "filament"],
  ["loginctl", "show-user", "ada", "-p", "Linger"],
];
const MAIN_PID = ["systemctl", "--user", "show", "filament", "-p", "MainPID", "--value"];

describe("filament service, on a Linux server with systemd's user manager", () => {
  /** @type {PropertyDescriptor | undefined} */
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const NAMES = ["PATH", "HOME", "USER", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FAKE_SYSTEMD", "FAKE_SYSTEMD_CALLS", "FILAMENT_MACHINE"];
  /** @type {Record<string, string | undefined>} */
  const was = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
  const ownSpawn = tools.spawn;
  const ownSystem = tools.system;
  /** @type {Awaited<ReturnType<typeof serverMachine>>} */
  let m;

  before(() => {
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    // Windows runs no script by its name: each stand-in through Node, by the name it was found by.
    if (WIN) tools.spawn = /** @type {any} */ ((/** @type {string} */ file, /** @type {string[]} */ args, /** @type {any} */ o) => spawn(NODE, [m.fake, basename(file), ...args], o));
  });
  after(() => {
    if (platform) Object.defineProperty(process, "platform", platform);
    tools.spawn = ownSpawn;
    tools.system = ownSystem;
    for (const n of NAMES) {
      if (was[n] === undefined) delete process.env[n];
      else process.env[n] = was[n];
    }
  });
  beforeEach(async () => {
    m = await serverMachine();
    // The system's own folders hold no systemd here: the stand-ins on the PATH alone (a Linux machine's would answer).
    tools.system = [];
    for (const n of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "FILAMENT_MACHINE"]) delete process.env[n];
    Object.assign(process.env, { PATH: m.bin, HOME: m.home, USER: "ada", FAKE_SYSTEMD: join(m.dir, "systemd.json"), FAKE_SYSTEMD_CALLS: join(m.dir, "calls.jsonl") });
  });
  afterEach(async () => {
    await m.close();
  });

  test("install: the unit written — this checkout's Node and bin/filament.js on its data folder, systemd's restart and stop lines — then daemon-reload and enable --now; Filament answers under systemd, and lingering off is said with the line that turns it on", async () => {
    const r = await m.run(["service", "install"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), INSTALL_CALLS);
    const unit = readFileSync(m.unitFile, "utf8");
    assert.equal(m.read().ranUnit, unit, "systemd started the unit as written: daemon-reload came after it was");
    const lines = unit.split("\n");
    const exec = lines.find((l) => l.startsWith("ExecStart="))?.slice("ExecStart=".length) || "";
    assert.deepEqual(unitWords(exec), [ON_NODE.execPath, join(ROOT, "bin", "filament.js"), "start", "--data-dir", m.data]);
    if (!WIN) assert.equal(exec, `${ON_NODE.execPath} ${join(ROOT, "bin", "filament.js")} start --data-dir ${m.data}`);
    const path = [join(m.home, ".local", "bin"), dirname(ON_NODE.execPath), m.bin, ...SYSTEM_PATH].join(":");
    assert.ok(lines.includes(`Environment=${q(`PATH=${path}`)}`), unit);
    for (const l of ["[Unit]", "Description=Filament", "[Service]", "Environment=FILAMENT_SUPERVISOR=systemd", "Restart=always", "RestartSec=3", "KillMode=mixed", "KillSignal=SIGTERM", "[Install]", "WantedBy=default.target"])
      assert.ok(lines.includes(l), `${l}\n${unit}`);
    assert.match(unit, /^TimeoutStopSec=\d+$/m, "how long: its own test's");
    assert.ok(lines.indexOf("[Unit]") < lines.indexOf("[Service]") && lines.indexOf("[Service]") < lines.indexOf("[Install]"), unit);
    assert.match(r.out, /It runs this checkout, with this Node/);
    assert.match(r.out, new RegExp(`Filament 9\\.9\\.9 runs at ${m.url.replace(/\./g, "\\.")} under systemd: started as ada logs in, and again 3 s after it ends by itself\\.`), "lingering off: never said as started at boot");
    assert.match(r.out, /Lingering is off for ada: Filament starts as ada logs in, and stops as their last session ends \(the last SSH session, or WSL's last window, closed\), a turn that runs then with it\. To start it at boot with no one logged in, run: loginctl enable-linger ada \(some systems ask for sudo: sudo loginctl enable-linger ada\)\./);
    assert.ok(!m.came.some((c) => c.path === "/api/shutdown"), "nothing ran to stop");
  });

  test("install with --port, in the manager's XDG_CONFIG_HOME, lingering on: the port in its ExecStart, the unit where systemd reads it", async () => {
    const config = join(m.dir, "config");
    m.set({ xdgConfig: config, unitFile: join(config, "systemd", "user", "filament.service"), linger: true });
    // A port nothing listens on: the service's.
    const free = http.createServer();
    await new Promise((r) => free.listen(0, "127.0.0.1", () => r(undefined)));
    const port = /** @type {import("node:net").AddressInfo} */ (free.address()).port;
    await new Promise((r) => free.close(() => r(undefined)));
    const r = await m.run(["service", "install", "--port", String(port)]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.ok(!existsSync(m.unitFile), "not in HOME's .config: the manager reads its own XDG_CONFIG_HOME");
    const unit = readFileSync(join(config, "systemd", "user", "filament.service"), "utf8");
    assert.deepEqual(unitWords(/^ExecStart=(.*)$/m.exec(unit)?.[1] || "").slice(2), ["start", "--data-dir", m.data, "--port", String(port)]);
    assert.match(r.out, /under systemd: started at boot, and again 3 s after it ends by itself\./);
    assert.match(r.out, /Lingering is on for ada: Filament starts at boot, with no one logged in\./);
    assert.equal((await m.run(["service", "install", "--port", "0"])).code, EXIT.usage, "--port 0 picks another port at each start");
  });

  test("install where Filament runs by hand: refused while a turn runs, nothing written; then stopped once idle, and systemd runs it", async () => {
    m.set({ running: "hand", busy: true });
    const busy = await m.run(["service", "install"]);
    assert.equal(busy.code, EXIT.busy, `${busy.out}\n${busy.err}`);
    assert.match(busy.err, /1 turn running in “Fix the build”/);
    assert.ok(!existsSync(m.unitFile), "nothing written while it was refused");
    assert.deepEqual(m.calls(), [["systemctl", "--user", "show-environment"]]);
    m.set({ busy: false });
    const r = await m.run(["service", "install"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.came.filter((c) => c.path === "/api/shutdown").map((c) => c.body), [{ ifIdle: true }, { ifIdle: true }]);
    assert.match(r.out, new RegExp(`^Stopped the Filament that ran at ${m.url.replace(/\./g, "\\.")}, started by hand: systemd runs it from now on\\.`));
    assert.deepEqual(m.calls(), INSTALL_CALLS);
    assert.equal(m.read().running, "systemd");
  });

  test("install where the Filament app runs it: refused in words, nothing written", async () => {
    m.set({ running: "desktop" });
    const r = await m.run(["service", "install"]);
    assert.equal(r.code, EXIT.failed);
    assert.match(r.err, /The Filament app runs this data folder's Filament .*quit the app \(its tray's Quit\) first\./);
    assert.ok(!existsSync(m.unitFile));
    assert.ok(!m.came.some((c) => c.path === "/api/shutdown"), "the app's Filament is not stopped: the app would start it again");
  });

  test("install again: the same unit, nothing restarted; a new one (--port), the Filament systemd runs restarted on it once idle", async () => {
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    m.calls();
    const same = await m.run(["service", "install"]);
    assert.equal(same.code, EXIT.ok, `${same.out}\n${same.err}`);
    assert.match(same.out, /filament\.service \(as it was\)\./);
    assert.deepEqual(m.calls(), INSTALL_CALLS);
    assert.ok(!m.came.some((c) => c.path === "/api/shutdown"));
    const free = http.createServer();
    await new Promise((r) => free.listen(0, "127.0.0.1", () => r(undefined)));
    const port = /** @type {import("node:net").AddressInfo} */ (free.address()).port;
    await new Promise((r) => free.close(() => r(undefined)));
    const changed = await m.run(["service", "install", "--port", String(port)]);
    assert.equal(changed.code, EXIT.ok, `${changed.out}\n${changed.err}`);
    assert.match(changed.out, /\(in place of the one there\)/);
    assert.deepEqual(m.calls(), [...INSTALL_CALLS.slice(0, 4), MAIN_PID, MAIN_PID, ["systemctl", "--user", "start", "filament"], INSTALL_CALLS[4]]);
    assert.deepEqual(m.came.filter((c) => c.path === "/api/shutdown").map((c) => c.body), [{ ifIdle: true }]);
    assert.equal(m.read().ranUnit, readFileSync(m.unitFile, "utf8"), "it runs on the new unit");
    assert.equal(m.read().mainPid, 4243);
  });

  test("uninstall: stopped once idle, disabled, its unit removed and systemd reloaded; again, nothing installed is said", async () => {
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    m.calls();
    const r = await m.run(["service", "uninstall"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [["systemctl", "--user", "show-environment"], MAIN_PID, MAIN_PID, ["systemctl", "--user", "disable", "--now", "filament"], ["systemctl", "--user", "daemon-reload"]]);
    assert.deepEqual(m.came.filter((c) => c.path === "/api/shutdown").map((c) => c.body), [{ ifIdle: true }]);
    assert.ok(!existsSync(m.unitFile));
    assert.deepEqual([m.read().enabled, m.read().active, m.read().loaded], ["disabled", "inactive", null]);
    assert.match(r.out, /^Removed .*filament\.service: Filament is stopped, and starts no more at boot or after a crash\. filament start runs it by hand\.$/);
    const again = await m.run(["service", "uninstall"]);
    assert.equal(again.code, EXIT.ok);
    assert.match(again.out, /^No Filament service is installed here: there is no .*filament\.service\.$/);
    assert.deepEqual(m.calls(), [["systemctl", "--user", "show-environment"]]);
  });

  test("status: active and enabled, what it runs, lingering and its log's last lines — in words and as JSON; not installed, said", async () => {
    const none = await m.run(["service", "status", "--json"]);
    assert.equal(none.code, EXIT.ok, none.err);
    assert.deepEqual(JSON.parse(none.out).installed, false);
    assert.match((await m.run(["service"])).out, /^No Filament service is installed here \(no .*filament\.service\): filament service install runs Filament under systemd/);
    m.set({ linger: true });
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    m.calls();
    const words = await m.run(["service", "status"]);
    assert.equal(words.code, EXIT.ok, words.err);
    const exec = /^ExecStart=(.*)$/m.exec(readFileSync(m.unitFile, "utf8"))?.[1];
    assert.equal(
      words.out,
      [
        "Filament's service: active, enabled",
        `  unit     : ${m.unitFile}`,
        `  runs     : ${exec}`,
        `  filament : 9.9.9 answers at ${m.url}`,
        "  linger   : on — it starts at boot",
        "Its log's last lines (journalctl --user -u filament):",
        ...m.read().journal.map((/** @type {string} */ l) => `  ${l}`),
      ].join("\n"),
    );
    const sorted = (/** @type {string[][]} */ c) => c.map((x) => x.join(" ")).sort();
    assert.deepEqual(sorted(m.calls()), sorted([["systemctl", "--user", "show-environment"], ["systemctl", "--user", "is-active", "filament"], ["systemctl", "--user", "is-enabled", "filament"], ["loginctl", "show-user", "ada", "-p", "Linger"], ["journalctl", "--user", "-u", "filament", "-n", "20", "--no-pager"]]));
    const j = JSON.parse((await m.run(["service", "status", "--json"])).out);
    assert.deepEqual(
      { ...j, journal: j.journal.length },
      { installed: true, unit: m.unitFile, active: "active", enabled: "enabled", execStart: exec, dataDir: m.data, linger: true, filament: { version: "9.9.9", url: m.url, supervisor: "systemd" }, journal: 2, journalError: null },
    );
  });

  test("logs: journalctl --user -u filament -f, its lines as they come", async () => {
    const r = await m.run(["service", "logs"]);
    assert.equal(r.code, EXIT.ok, r.err);
    assert.equal(r.wrote, `${m.read().journal.join("\n")}\n`);
    assert.deepEqual(m.calls(), [["systemctl", "--user", "show-environment"], ["journalctl", "--user", "-u", "filament", "-f"]]);
  });

  test("filament stop under systemd: refused while a turn runs; else asked to stop once idle, then systemctl stops the unit; --force, systemctl at once", async () => {
    m.set({ loaded: "[Service]", active: "active", enabled: "enabled", running: "systemd", mainPid: 4242, busy: true });
    const busy = await m.run(["stop"]);
    assert.equal(busy.code, EXIT.busy, `${busy.out}\n${busy.err}`);
    assert.deepEqual(m.calls(), [MAIN_PID], "nothing stopped");
    m.set({ busy: false });
    const r = await m.run(["stop"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [MAIN_PID, MAIN_PID, ["systemctl", "--user", "stop", "filament"]]);
    assert.deepEqual(m.came.filter((c) => c.path === "/api/shutdown").map((c) => c.body), [{ ifIdle: true }, { ifIdle: true }]);
    assert.equal(m.read().active, "inactive", "systemd does not start it again: the stop was systemctl's");
    assert.equal(r.out, "Filament is stopped, and its systemd service with it: it starts again at the next boot or login, or now with filament start.");
    m.set({ active: "active", running: "systemd", mainPid: 4243, busy: true });
    const forced = await m.run(["stop", "--force"]);
    assert.equal(forced.code, EXIT.ok, `${forced.out}\n${forced.err}`);
    assert.deepEqual(m.calls(), [["systemctl", "--user", "stop", "filament"]]);
    assert.equal(m.came.filter((c) => c.path === "/api/shutdown").length, 2, "--force asks Filament nothing");
  });

  test("filament restart under systemd: once idle, ended, then systemctl starts it now, and it answers; --force, systemctl restart; one started by hand, refused in words", async () => {
    m.set({ loaded: "[Service]", active: "active", enabled: "enabled", running: "systemd", mainPid: 4242, pids: 4242 });
    const r = await m.run(["restart"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [MAIN_PID, MAIN_PID, ["systemctl", "--user", "start", "filament"]]);
    assert.equal(r.out, `Filament 9.9.9 runs again at ${m.url}, under systemd.`);
    assert.equal(m.read().mainPid, 4243);
    const forced = await m.run(["restart", "--force"]);
    assert.equal(forced.code, EXIT.ok, `${forced.out}\n${forced.err}`);
    assert.deepEqual(m.calls(), [["systemctl", "--user", "restart", "filament"]]);
    assert.equal(m.read().mainPid, 4244);
    m.set({ running: "hand" });
    const hand = await m.run(["restart"]);
    assert.equal(hand.code, EXIT.failed);
    assert.match(hand.err, /^filament restart: Nothing starts this Filament again once it stops — it was started by hand: filament stop, then filament start/);
    // The JetBrains plugin starts its Filament again while its IDE is open: asked to stop once idle, as the app's is.
    m.set({ running: "plugin" });
    m.calls();
    const plugin = await m.run(["restart"]);
    assert.equal(plugin.code, EXIT.ok, `${plugin.out}\n${plugin.err}`);
    assert.deepEqual(m.came.at(-1), { method: "POST", path: "/api/shutdown", body: { ifIdle: true } });
    assert.deepEqual(m.calls(), [], "never systemd's");
    assert.match(plugin.out, /^Filament is restarting: your JetBrains IDE's Filament plugin starts it again in a few seconds\.$/);
  });

  test("refused in words: on a Mac with no launchctl, with no systemctl, where the user manager does not answer, for another machine; filament service run, a Windows host's or a Mac's alone", async () => {
    try {
      Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
      const mac = await m.run(["service", "install"]);
      assert.equal(mac.code, EXIT.failed);
      assert.match(mac.err, /There is no launchctl here \(macOS's own, in \/bin\) to load Filament's LaunchAgent with\./);
    } finally {
      Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    }
    const run = await m.run(["service", "run"]);
    assert.equal(run.code, EXIT.usage);
    assert.match(run.err, /filament service run is what Filament's service runs on a Windows host or a Mac: on Linux, systemd runs filament start/);
    assert.deepEqual(m.calls(), [], "systemd is not asked");
    process.env.PATH = m.home;
    const bare = await m.run(["service", "install"]);
    assert.equal(bare.code, EXIT.failed);
    assert.match(bare.err, /There is no systemctl here, so no systemd to run Filament/);
    process.env.PATH = m.bin;
    m.set({ manager: "Failed to connect to bus: No such file or directory" });
    const wsl = await m.run(["service", "install"]);
    assert.equal(wsl.code, EXIT.failed);
    assert.match(wsl.err, /systemd's user manager does not answer here \(systemctl --user: Failed to connect to bus: No such file or directory\) — WSL without systemd/);
    const app = await m.run(["service", "install"], { runtime: IN_THE_APP });
    assert.equal(app.code, EXIT.failed);
    assert.match(app.err, /The Filament app runs Filament on this computer, and starts it again itself: a systemd service runs Filament for servers/);
    assert.ok(!existsSync(m.unitFile));
    assert.equal((await m.run(["service", "install", "--machine", "srv"])).code, EXIT.usage);
  });

  test("filament start, and filament restart with nothing running, where the unit is installed: systemctl starts it and it answers — never one by hand beside it; no unit, another data folder's or a disabled one: started as before", async () => {
    const said = /** @type {string[]} */ ([]);
    const start = (dataDir = m.data) => startUnit({ dataDir, flags: {}, runtime: ON_NODE, out: (s) => said.push(s) });
    assert.equal(await start(), false, "no unit: filament start runs Filament itself");
    assert.deepEqual(m.calls(), [["systemctl", "--user", "show-environment"]]);
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    assert.equal((await m.run(["stop"])).code, EXIT.ok);
    assert.equal(m.read().active, "inactive");
    m.calls();
    const STARTS = [["systemctl", "--user", "show-environment"], ["systemctl", "--user", "is-enabled", "filament"], ["systemctl", "--user", "start", "filament"]];
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: IN_THE_APP, out: (s) => said.push(s) }), false, "the app's command line: the app runs its own Filament, never a service");
    assert.deepEqual([m.calls(), said], [[], []]);
    assert.equal(await start(), true);
    assert.deepEqual(m.calls(), STARTS);
    assert.deepEqual([m.read().active, m.read().running], ["active", "systemd"]);
    assert.equal(said.join("\n"), `Filament 9.9.9 runs at ${m.url}, under systemd: filament stop stops it, filament service status says how it runs.`);
    // bin/filament.js's own start, as a server runs it: through systemctl, and it ends once Filament answers. (Linux alone:
    // elsewhere it would start a Filament of its own.)
    if (!WIN) {
      assert.equal((await m.run(["stop"])).code, EXIT.ok);
      m.calls();
      const { FILAMENT_SUPERVISOR: _by, ...env } = process.env;
      const child = spawn(SELF, [join(ROOT, "bin", "filament.js"), "start", "--data-dir", m.data], { env: selfEnv(env), stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      assert.equal(await new Promise((r) => child.on("close", r)), 0, `${out}\n${err}`);
      assert.equal(out.trim(), `Filament 9.9.9 runs at ${m.url}, under systemd: filament stop stops it, filament service status says how it runs.`, err);
      assert.deepEqual(m.calls(), STARTS);
      // The JetBrains plugin's start is no runner of its own: the unit runs Filament all the same.
      assert.equal((await m.run(["stop"])).code, EXIT.ok);
      m.calls();
      const byPlugin = spawn(SELF, [join(ROOT, "bin", "filament.js"), "start", "--data-dir", m.data], { env: selfEnv({ ...env, FILAMENT_SUPERVISOR: "plugin" }), stdio: ["ignore", "pipe", "pipe"] });
      let pluginOut = "";
      byPlugin.stdout.on("data", (d) => (pluginOut += d));
      assert.equal(await new Promise((r) => byPlugin.on("close", r)), 0, pluginOut);
      assert.deepEqual(m.calls(), STARTS);
    }
    assert.equal((await m.run(["stop"])).code, EXIT.ok);
    m.calls();
    const r = await m.run(["restart"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), STARTS);
    assert.equal(r.out, `Filament 9.9.9 runs at ${m.url}, under systemd: filament stop stops it, filament service status says how it runs.`);
    assert.equal((await m.run(["stop"])).code, EXIT.ok);
    // It ends as it starts: said at once, not after a minute.
    m.set({ crashes: true });
    m.calls();
    const crashed = await m.run(["restart"]);
    assert.equal(crashed.code, EXIT.failed);
    assert.deepEqual(m.calls(), [...STARTS, MAIN_PID]);
    // (fails before: yes — the re-read of 11-11, its finding 8: a restart put off by a turn, then one that ends as it
    // starts, named no way back to the version before)
    assert.equal(crashed.err, "filament restart: systemd started Filament, and it ended as it started: systemd starts it again every 3 s — filament service status shows its log, systemctl --user stop filament stops it; after an update, filament update --back goes back to the version before.");
    m.set({ crashes: false, active: "inactive" });
    assert.equal(await start(join(m.dir, "other")), false, "another data folder's Filament is not the unit's");
    m.set({ enabled: "disabled" });
    assert.equal(await start(), false, "a disabled unit is not started");
    assert.equal((await m.run(["restart"])).code, EXIT.noFilament, "nothing answers and no unit starts it: as before");
  });

  test("install where something other than Filament listens at the service's port — --port's, or the data folder's own: refused in words, nothing written or enabled", async () => {
    const foreign = net.createServer((s) => s.destroy());
    await new Promise((r) => foreign.listen(0, "127.0.0.1", () => r(undefined)));
    const port = /** @type {import("node:net").AddressInfo} */ (foreign.address()).port;
    try {
      const r = await m.run(["service", "install", "--port", String(port)]);
      assert.equal(r.code, EXIT.failed, `${r.out}\n${r.err}`);
      assert.equal(r.err, `filament service: Something other than this data folder's Filament listens at http://127.0.0.1:${port} — another program, or a Filament that refuses this folder's owner key —: the service would find its port taken, and fail at each start. Stop it, or give --port with a port nothing holds.`);
      assert.ok(!existsSync(m.unitFile));
      assert.deepEqual(m.calls(), [["systemctl", "--user", "show-environment"]]);
      // No Filament runs the data folder (no listening.json): its config's port is the service's.
      rmSync(join(m.data, "listening.json"));
      writeFileSync(join(m.data, "config.json"), JSON.stringify({ server: { port } }));
      const own = await m.run(["service", "install"]);
      assert.equal(own.code, EXIT.failed, `${own.out}\n${own.err}`);
      assert.match(own.err, new RegExp(`Something other than this data folder's Filament listens at http://127\\.0\\.0\\.1:${port} `));
      assert.ok(!existsSync(m.unitFile));
      assert.equal(m.read().enabled, "not-found");
    } finally {
      await new Promise((r) => foreign.close(() => r(undefined)));
    }
  });

  test("install whose Filament ends as it starts: stopped and disabled — no crash loop left enabled —, its unit kept and its log said; filament start then runs Filament itself", async () => {
    m.set({ crashes: true });
    const r = await m.run(["service", "install"]);
    assert.equal(r.code, EXIT.failed, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [...INSTALL_CALLS.slice(0, 4), MAIN_PID, ["systemctl", "--user", "disable", "--now", "filament"], ["journalctl", "--user", "-u", "filament", "-n", "10", "--no-pager"]]);
    assert.deepEqual([m.read().enabled, m.read().active], ["disabled", "inactive"]);
    assert.ok(existsSync(m.unitFile), "kept, for filament service status to show");
    assert.equal(
      r.err,
      [
        `filament service: systemd started Filament, and it ended as it started — so it is stopped and disabled, and systemd does not start it again and again; its unit stays in ${m.unitFile}. Once its cause is fixed, filament service install starts it again.`,
        "Its log's last lines (journalctl --user -u filament):",
        ...m.read().journal.map((/** @type {string} */ l) => `  ${l}`),
      ].join("\n"),
    );
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: ON_NODE, out: () => {} }), false, "a disabled unit: filament start runs Filament itself, its errors in sight");
  });

  test("uninstall where a Filament started by hand still runs its data folder: the unit removed, and what still runs said", async () => {
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    m.calls();
    m.set({ running: "hand", active: "activating", mainPid: 0 });
    const r = await m.run(["service", "uninstall"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [["systemctl", "--user", "show-environment"], ["systemctl", "--user", "disable", "--now", "filament"], ["systemctl", "--user", "daemon-reload"]]);
    assert.ok(!m.came.some((c) => c.path === "/api/shutdown"), "one started by hand is not systemd's to stop");
    assert.ok(!existsSync(m.unitFile));
    assert.equal(r.out, `Removed ${m.unitFile}: systemd starts Filament no more, at boot or after a crash. A Filament of its data folder still runs at ${m.url}, started by hand: filament stop stops it.`);
    // One the JetBrains plugin started is named so.
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    m.set({ running: "plugin", active: "activating", mainPid: 0 });
    const p = await m.run(["service", "uninstall"]);
    assert.equal(p.code, EXIT.ok, `${p.out}\n${p.err}`);
    assert.match(p.out, /, started by the JetBrains plugin: filament stop stops it\.$/);
  });

  // (fails before: yes — filament service install alone wrote the unit: one an install from before wrote kept
  // TimeoutStopSec=60 through every update, and systemd killed Filament 60 s into a stop that may take 85 s)
  test("a unit an older install wrote, its stop limit lower: brought up as its Filament starts, and systemd reads it again — its stop line alone; one that gives as much or more, or another data folder's, left as it is", async () => {
    const text = unitText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: m.data });
    const stopSec = Number(/^TimeoutStopSec=(\d+)$/m.exec(text)?.[1]);
    /** @param {string} t @param {number} sec */
    const giving = (t, sec) => t.replace(/^TimeoutStopSec=\d+$/m, `TimeoutStopSec=${sec}`);
    mkdirSync(dirname(m.unitFile), { recursive: true });
    writeFileSync(m.unitFile, giving(text, 60));
    assert.deepEqual(await raiseStopLimit(m.data), [`Filament's unit (${m.unitFile}) gave its stop 60 s, less than it may take: it gives ${stopSec} s now.`]);
    assert.equal(readFileSync(m.unitFile, "utf8"), text, "its stop line alone changed");
    assert.deepEqual(m.calls(), [["systemctl", "--user", "daemon-reload"]]);
    assert.equal(m.read().loaded, text, "systemd read it again");
    assert.deepEqual(await raiseStopLimit(m.data), [], "as much: nothing");
    writeFileSync(m.unitFile, giving(text, 600));
    assert.deepEqual(await raiseStopLimit(m.data), [], "more, the person's own: left");
    const other = giving(unitText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: join(m.dir, "other") }), 60);
    writeFileSync(m.unitFile, other);
    assert.deepEqual(await raiseStopLimit(m.data), [], "another data folder's");
    assert.equal(readFileSync(m.unitFile, "utf8"), other);
    assert.deepEqual(m.calls(), [], "systemd asked nothing more");
  });

  test("install reads systemd's own environment, not this shell's: its HOME's ~/.local/bin and its PATH in the unit's, its USER's lingering; systemctl found in the system's folders where the PATH has none", async () => {
    const shellHome = join(m.dir, "shell-home");
    mkdirSync(shellHome);
    m.set({ path: "/snap/bin:/usr/bin:/bin", linger: true });
    // sudo's, su's or a script's shell: another HOME and USER, and a PATH with no systemctl on it.
    Object.assign(process.env, { HOME: shellHome, USER: "root", PATH: m.home });
    tools.system = [m.bin];
    const r = await m.run(["service", "install"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), INSTALL_CALLS, "loginctl asked of the manager's user, ada");
    const unit = readFileSync(m.unitFile, "utf8");
    const path = [...new Set([join(m.home, ".local", "bin"), dirname(ON_NODE.execPath), m.home, "/snap/bin", "/usr/bin", "/bin", ...SYSTEM_PATH])].join(":");
    assert.ok(unit.split("\n").includes(`Environment=${q(`PATH=${path}`)}`), unit);
    assert.match(r.out, /Lingering is on for ada: Filament starts at boot, with no one logged in\./);
  });
});

/**
 * Task Scheduler, as schtasks.exe answers: /Query /XML, /Create /XML, /Run, /Change and /Delete of \Filament\Filament,
 * each call noted in FAKE_TASKS_CALLS's file; the task (its XML, whether enabled, whether registering is denied, as
 * without an administrator) in FAKE_TASKS's. /Run starts the task's runner — FAKE_RUNNER, which reads the task's data
 * folder and port from its XML — detached, as Task Scheduler runs it apart. Written to a file as it is here, run by Node.
 * @param {any} require
 */
function fakeSchtasks(require) {
  const fs = require("fs");
  const { spawn } = require("child_process");
  const [tool, ...args] = process.argv.slice(2);
  const file = String(process.env.FAKE_TASKS);
  fs.appendFileSync(String(process.env.FAKE_TASKS_CALLS), `${JSON.stringify([tool, ...args])}\n`);
  const s = JSON.parse(fs.readFileSync(file, "utf8"));
  const save = () => fs.writeFileSync(file, JSON.stringify(s));
  /** @param {string} [out] @param {number} [code] @param {string} [err] */
  const end = (out = "", code = 0, err = "") => {
    if (out) process.stdout.write(`${out}\r\n`);
    if (err) process.stderr.write(`${err}\r\n`);
    process.exitCode = code;
  };
  const NONE = "ERROR: The system cannot find the file specified.";
  const verb = args[0];
  if (args[args.indexOf("/TN") + 1] !== "\\Filament\\Filament") return end("", 1, NONE);
  if (verb === "/Query") return s.xml ? end(s.enabled ? s.xml : s.xml.replace("<Enabled>true</Enabled>\r\n    <Hidden>", "<Enabled>false</Enabled>\r\n    <Hidden>")) : end("", 1, NONE);
  if (s.denied) return end("", 1, "ERROR: Access is denied.");
  if (verb === "/Create") {
    const b = fs.readFileSync(args[args.indexOf("/XML") + 1]);
    if (b[0] !== 0xff || b[1] !== 0xfe) return end("", 1, "ERROR: The task XML is malformed.");
    Object.assign(s, { xml: b.subarray(2).toString("utf16le"), enabled: true });
    return save(), end('SUCCESS: The scheduled task "\\Filament\\Filament" has successfully been created or updated.');
  }
  if (!s.xml) return end("", 1, NONE);
  if (verb === "/Change") return (s.enabled = !args.includes("/DISABLE")), save(), end('SUCCESS: The parameters of scheduled task "\\Filament\\Filament" have been changed.');
  if (verb === "/Delete") return (s.xml = null), save(), end('SUCCESS: The scheduled task "\\Filament\\Filament" was successfully deleted.');
  if (verb === "/Run") {
    // One of the task at a time (its MultipleInstancesPolicy, IgnoreNew): a run while the runner it ran runs is ignored,
    // and said as run all the same.
    let runs = false;
    try {
      runs = !!s.ran && process.kill(s.ran, 0);
    } catch (/** @type {any} */ e) {
      runs = e?.code === "EPERM";
    }
    if (!runs) {
      const runner = spawn(process.execPath, [String(process.env.FAKE_RUNNER)], { detached: true, stdio: "ignore", windowsHide: true });
      runner.unref();
      s.ran = runner.pid;
      save();
    }
    return end('SUCCESS: Attempted to run the scheduled task "\\Filament\\Filament".');
  }
  return end("", 1, `ERROR: Invalid argument/option - '${verb}'.`);
}

/**
 * Filament, as the runner starts it (`start --data-dir <d> [--port <n>]`): at --port, else its config's, its
 * listening.json written once it listens; its state says the supervisor its environment names. /api/shutdown ends it
 * (busy, as the task's state says: refused where it asks once idle); crashes: it ends as it starts. Each request noted
 * in FAKE_TASKS_CAME's file.
 * @param {any} require
 */
function fakeFilament(require) {
  const fs = require("fs");
  const http = require("http");
  const path = require("path");
  const argv = process.argv.slice(2);
  const opt = (/** @type {string} */ n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const dataDir = String(opt("--data-dir"));
  const state = () => JSON.parse(fs.readFileSync(String(process.env.FAKE_TASKS), "utf8"));
  console.log(`Filament 9.9.9 (process ${process.pid}): ${argv.join(" ")}`);
  if (state().crashes) {
    console.error("Filament failed to start: the port is taken");
    process.exit(1);
  }
  const port = Number(opt("--port") || JSON.parse(fs.readFileSync(path.join(dataDir, "config.json"), "utf8")).server.port);
  const listening = path.join(dataDir, "listening.json");
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      fs.appendFileSync(String(process.env.FAKE_TASKS_CAME), `${JSON.stringify({ method: req.method, path: req.url, body, pid: process.pid })}\n`);
      if (req.url === "/api/state") return void res.end(JSON.stringify({ version: "9.9.9", dataDir, uptimeMs: 1000, supervisor: process.env.FILAMENT_SUPERVISOR || null }));
      if (req.method === "POST" && req.url === "/api/shutdown") {
        if (body?.ifIdle === true && state().busy) {
          res.statusCode = 409;
          return void res.end(JSON.stringify({ ok: false, turns: 1, note: "not stopped: 1 turn running in “Fix the build”" }));
        }
        // It ends as Filament's stop ends it (server.js `stop`): its listening.json gone, then its listener closed and
        // the connections it holds idle ended, then its process. A process that ends holding a connection has Windows
        // reset it, and a reset that comes before the CLI has read the answer takes the answer with it.
        // (fails before: yes — under load the CLI read "fetch failed" where its stop had been answered)
        return void res.end(JSON.stringify({ ok: true, inflight: 0, note: "stopping now" }), () => {
          fs.rmSync(listening, { force: true });
          server.close(() => process.exit(0));
          server.closeIdleConnections();
        });
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: `no ${req.method} ${req.url}` }));
    });
  });
  server.on("error", (/** @type {Error} */ e) => {
    console.error(`Filament failed to start: ${e.message}`);
    process.exit(1);
  });
  server.listen(port, "127.0.0.1", () => fs.writeFileSync(listening, JSON.stringify({ url: `http://127.0.0.1:${port}`, host: "127.0.0.1", port, pid: process.pid, version: "9.9.9", startedAt: Date.now() })));
}

/** A port nothing listens on, now. */
const freePort = async () => {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", () => r(undefined)));
  const port = /** @type {import("node:net").AddressInfo} */ (s.address()).port;
  await new Promise((r) => s.close(() => r(undefined)));
  return port;
};

/**
 * A Windows host of the test's own: a data folder whose config names a free port, schtasks.exe's stand-in on a PATH of
 * its own, Task Scheduler's state, and the runner the task runs — service-task.js's own, run apart as Task Scheduler
 * runs it, starting the Filament stand-in.
 */
const windowsHost = async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-service-win-"));
  const data = join(dir, "data");
  const bin = join(dir, "bin");
  for (const d of [data, bin]) mkdirSync(d, { recursive: true });
  const port = await freePort();
  writeFileSync(join(data, "config.json"), JSON.stringify({ server: { port } }));
  const fake = join(dir, "fake-schtasks.cjs");
  writeFileSync(fake, `(${fakeSchtasks})(require);\n`);
  writeFileSync(join(bin, "schtasks.exe"), "");
  if (!WIN) chmodSync(join(bin, "schtasks.exe"), 0o755);
  const filament = join(dir, "fake-filament.cjs");
  writeFileSync(filament, `(${fakeFilament})(require);\n`);
  const runner = join(dir, "runner.mjs");
  const lib = new URL("../src/cli/service-task.js", import.meta.url).href;
  writeFileSync(
    runner,
    [
      'import { readFileSync } from "node:fs";',
      `import { runRunner, taskOf } from ${JSON.stringify(lib)};`,
      'const t = taskOf(JSON.parse(readFileSync(String(process.env.FAKE_TASKS), "utf8")).xml);',
      'const at = t.args.indexOf("--port");',
      `await runRunner({ dataDir: String(t.dataDir), port: at >= 0 ? Number(t.args[at + 1]) : null, againMs: 100, task: [t.command, ...t.args], launch: () => ({ command: process.execPath, args: [${JSON.stringify(filament)}] }) });`,
      // Its process ends a moment after runner.json goes, as a Node ending does: FAKE_RUNNER_LINGER makes the moment long.
      'await new Promise((r) => setTimeout(r, Number(process.env.FAKE_RUNNER_LINGER || 0)));',
      "",
    ].join("\n"),
  );
  const stateFile = join(dir, "tasks.json");
  const callsFile = join(dir, "calls.jsonl");
  const cameFile = join(dir, "came.jsonl");
  writeFileSync(stateFile, JSON.stringify({ xml: null, enabled: false, denied: false, busy: false, crashes: false }));
  for (const f of [callsFile, cameFile]) writeFileSync(f, "");
  const read = () => JSON.parse(readFileSync(stateFile, "utf8"));
  /** @param {string} f */
  const lines = (f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return {
    dir,
    data,
    bin,
    fake,
    port,
    env: { FAKE_TASKS: stateFile, FAKE_TASKS_CALLS: callsFile, FAKE_TASKS_CAME: cameFile, FAKE_RUNNER: runner },
    read,
    /** @param {Record<string, any>} change */
    set: (change) => writeFileSync(stateFile, JSON.stringify({ ...read(), ...change })),
    /** schtasks' calls, in order, each noted from here on. */
    calls: () => {
      const all = lines(callsFile);
      writeFileSync(callsFile, "");
      return /** @type {string[][]} */ (all);
    },
    /** What the Filament stand-ins were asked to stop with: each /api/shutdown's body. */
    stops: () => lines(cameFile).filter((c) => c.path === "/api/shutdown").map((c) => c.body),
    /** On Node, as a server runs Filament, unless `o` says otherwise. @param {string[]} argv @param {{ runtime?: import("../src/core/runtime.js").Runtime }} [o] */
    async run(argv, o = {}) {
      /** @type {{ out: string[], err: string[], wrote: string }} */
      const said = { out: [], err: [], wrote: "" };
      const term = /** @type {any} */ ({ input: Readable.from([]), output: new PassThrough(), tty: false });
      const code = await runCli(argv, { dataDir: data, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s), write: (s) => (said.wrote += s), runtime: ON_NODE, ...o });
      return { code, out: said.out.join("\n"), err: said.err.join("\n"), wrote: said.wrote };
    },
    async close() {
      // The runner and its Filament ended, so their files go with the folder.
      const r = await runnerOf(data);
      for (const pid of [r?.server, r?.pid])
        if (pid)
          try {
            process.kill(pid);
          } catch {}
      for (const end = Date.now() + 5000; Date.now() < end && (await runnerOf(data)); ) await new Promise((res) => setTimeout(res, 50));
      await removeDirs(dir);
    },
  };
};

const SCHTASKS = (/** @type {string[]} */ ...args) => ["schtasks.exe", ...args];
const QUERY = SCHTASKS("/Query", "/TN", TASK, "/XML");
const RUN = SCHTASKS("/Run", "/TN", TASK);

describe("filament service, on a Windows host with Task Scheduler", () => {
  /** @type {PropertyDescriptor | undefined} */
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const NAMES = ["PATH", "FAKE_TASKS", "FAKE_TASKS_CALLS", "FAKE_TASKS_CAME", "FAKE_RUNNER", "FAKE_RUNNER_LINGER", "FILAMENT_MACHINE"];
  /** @type {Record<string, string | undefined>} */
  const was = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
  const own = { spawn: tools.spawn, windows: tools.windows, stopMs: tools.stopMs, upMs: tools.upMs };
  /** @type {Awaited<ReturnType<typeof windowsHost>>} */
  let m;
  /** The task file's path. */
  let xmlFile = "";

  before(() => {
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    // schtasks.exe's stand-in through Node, on any platform; Windows' own System32 never asked.
    tools.spawn = /** @type {any} */ ((/** @type {string} */ file, /** @type {string[]} */ args, /** @type {any} */ o) => spawn(NODE, [m.fake, basename(file), ...args], o));
    Object.assign(tools, { windows: [], stopMs: 10_000, upMs: 15_000 });
  });
  after(() => {
    if (platform) Object.defineProperty(process, "platform", platform);
    Object.assign(tools, own);
    for (const n of NAMES) {
      if (was[n] === undefined) delete process.env[n];
      else process.env[n] = was[n];
    }
  });
  beforeEach(async () => {
    m = await windowsHost();
    xmlFile = serviceFiles(m.data).xml;
    delete process.env.FILAMENT_MACHINE;
    delete process.env.FAKE_RUNNER_LINGER;
    Object.assign(process.env, { PATH: m.bin, ...m.env });
  });
  afterEach(async () => {
    await m.close();
  });

  test("install: the task registered from its task.xml — this checkout's Node and bin/filament.js running `service run` on its data folder — and run; its runner starts Filament, which answers under its task; installed again as it was, nothing restarted", async () => {
    const r = await m.run(["service", "install"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [QUERY, SCHTASKS("/Create", "/TN", TASK, "/XML", xmlFile, "/F"), RUN]);
    const xml = readTaskXml(xmlFile);
    assert.equal(m.read().xml, xml, "registered as written");
    assert.deepEqual(taskOf(xml), { command: ON_NODE.execPath, args: [join(ROOT, "bin", "filament.js"), "--data-dir", m.data, "service", "run"], dataDir: m.data, enabled: true });
    assert.match(xml || "", /<LogonType>S4U<\/LogonType>/);
    const url = `http://127.0.0.1:${m.port}`;
    assert.match(r.out, /It runs this checkout, with this Node/);
    assert.ok(r.out.includes(`Filament 9.9.9 runs at ${url} under its scheduled task (${TASK}): started at boot, with no one logged in, and again 3 s after it ends by itself.`), r.out);
    assert.ok(r.out.includes("It runs as you without your password (Task Scheduler's S4U): it reaches no network share, and Windows' Credential Manager is closed to it."), r.out);
    const first = await runnerOf(m.data);
    assert.ok(first?.server);
    const same = await m.run(["service", "install"]);
    assert.equal(same.code, EXIT.ok, `${same.out}\n${same.err}`);
    assert.match(same.out, /task\.xml \(as it was\)\./);
    assert.deepEqual(m.calls(), [QUERY, SCHTASKS("/Create", "/TN", TASK, "/XML", xmlFile, "/F")], "its runner runs: nothing run again");
    assert.deepEqual(await runnerOf(m.data), first);
    assert.deepEqual(m.stops(), []);
  });

  // (fails before: yes — the runner's task line named the process's own program, not the runtime's, which the app's
  // command line runs as Node: an install of another compared the wrong line)
  test("service run: the runner keeps the task's command line as the runtime's program and these words", async () => {
    const runtime = { electron: false, execPath: join(m.dir, "no-such-node.exe") };
    const ac = new AbortController();
    const done = runService({ words: ["run"], flags: {}, dataDir: m.data, runtime, spawn, term: /** @type {any} */ ({}), out: () => {}, err: () => {}, write: () => {}, signal: ac.signal });
    let r = await runnerOf(m.data);
    for (const end = Date.now() + 10_000; !r && Date.now() < end; r = await runnerOf(m.data)) await new Promise((res) => setTimeout(res, 25));
    ac.abort();
    await done;
    assert.deepEqual(r?.task, [runtime.execPath, ...process.argv.slice(1)]);
  });

  test("install again with --port: the task registered with it, and the Filament it runs stopped once idle and started on it", async () => {
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    m.calls();
    const port = await freePort();
    m.set({ busy: true });
    const busy = await m.run(["service", "install", "--port", String(port)]);
    assert.equal(busy.code, EXIT.busy, `${busy.out}\n${busy.err}`);
    assert.match(busy.err, /The task is registered; the Filament it runs goes on with the old one, as 1 turn running in “Fix the build” \(HTTP 409\) — filament restart, once it ends, starts it on the new one\./);
    assert.ok(!existsSync(serviceFiles(m.data).stop), "the stop asked is taken back: its runner goes on");
    m.set({ busy: false });
    m.calls();
    const r = await m.run(["service", "install", "--port", String(port)]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.match(r.out, /\(as it was\)\. It runs .*, its port \d+\./, "the task.xml the refused install wrote stands");
    assert.deepEqual(m.calls(), [QUERY, SCHTASKS("/Create", "/TN", TASK, "/XML", xmlFile, "/F"), RUN]);
    assert.deepEqual(taskOf(m.read().xml)?.args.slice(-2), ["--port", String(port)]);
    assert.ok(r.out.includes(`runs at http://127.0.0.1:${port} under its scheduled task`), r.out);
    assert.deepEqual(m.stops(), [{ ifIdle: true }, { ifIdle: true }]);
  });

  test("status: active and enabled, what it runs and its log's last lines — in words and as JSON with Linux's keys; not installed, said", async () => {
    const none = await m.run(["service", "status", "--json"]);
    assert.equal(none.code, EXIT.ok, none.err);
    assert.equal(JSON.parse(none.out).installed, false);
    assert.equal((await m.run(["service"])).out, `No Filament service is installed here (Task Scheduler has no ${TASK} task): filament service install runs Filament as one — started at boot, and again after a crash.`);
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    const j = JSON.parse((await m.run(["service", "status", "--json"])).out);
    const exec = [ON_NODE.execPath, join(ROOT, "bin", "filament.js"), "--data-dir", m.data, "service", "run"].map(argWord).join(" ");
    assert.deepEqual(
      { ...j, journal: j.journal.length > 0 },
      { installed: true, unit: TASK, active: "active", enabled: "enabled", execStart: exec, dataDir: m.data, linger: true, filament: { version: "9.9.9", url: `http://127.0.0.1:${m.port}`, supervisor: "service" }, journal: true, journalError: null },
    );
    const words = await m.run(["service", "status"]);
    assert.equal(words.code, EXIT.ok, words.err);
    assert.match(words.out, /^Filament's service: active, enabled\n {2}task {5}: \\Filament\\Filament, at boot, as .+ without their password\n {2}runs {5}: .+\n {2}filament : 9\.9\.9 answers at http:\/\/127\.0\.0\.1:\d+\nIts log's last lines \(.*server\.log\):\n {2}\[service\] /);
    m.set({ enabled: false });
    assert.equal(JSON.parse((await m.run(["service", "status", "--json"])).out).enabled, "disabled");
  });

  test("logs: server.log's last lines, then what comes, until Ctrl+C; a log set aside and begun again is read from its start", async () => {
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    const log = serviceFiles(m.data).log;
    const ac = new AbortController();
    let wrote = "";
    const done = runService({ words: ["logs"], flags: {}, dataDir: m.data, runtime: ON_NODE, spawn, term: /** @type {any} */ ({}), out: () => {}, err: () => {}, write: (s) => (wrote += s), signal: ac.signal });
    for (const end = Date.now() + 5000; Date.now() < end && !wrote; ) await new Promise((r) => setTimeout(r, 20));
    assert.equal(wrote, readFileSync(log, "utf8"), "its last lines at once");
    appendFileSync(log, "a line that comes\n");
    for (const end = Date.now() + 5000; Date.now() < end && !wrote.endsWith("a line that comes\n"); ) await new Promise((r) => setTimeout(r, 50));
    assert.ok(wrote.endsWith("a line that comes\n"), wrote);
    renameSync(log, `${log}.1`);
    writeFileSync(log, "begun again\n");
    for (const end = Date.now() + 5000; Date.now() < end && !wrote.endsWith("begun again\n"); ) await new Promise((r) => setTimeout(r, 50));
    assert.ok(wrote.endsWith("a line that comes\nbegun again\n"), wrote);
    ac.abort();
    assert.equal(await done, EXIT.ok);
  });

  test("filament stop, start and restart under the task: stop refused while a turn runs, its stop taken back; else asked once idle, and its runner ends with it; start runs the task; restart's Filament started again by its runner", async () => {
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    m.calls();
    m.set({ busy: true });
    const busy = await m.run(["stop"]);
    assert.equal(busy.code, EXIT.busy, `${busy.out}\n${busy.err}`);
    assert.ok(!existsSync(serviceFiles(m.data).stop), "the stop asked is taken back");
    assert.ok((await runnerOf(m.data))?.server, "it goes on");
    m.set({ busy: false });
    const r = await m.run(["stop"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.equal(r.out, "Filament is stopped, and its scheduled task with it: it starts again at the next boot, or now with filament start.");
    assert.equal(await runnerOf(m.data), null, "its runner ended with it: it starts nothing again");
    assert.deepEqual(m.calls(), [], "Task Scheduler is not asked: the runner's stop file does it");
    assert.deepEqual(m.stops(), [{ ifIdle: true }, { ifIdle: true }]);
    const said = /** @type {string[]} */ ([]);
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: IN_THE_APP, out: (s) => said.push(s) }), false, "the app's command line: the app runs its own Filament, never a service");
    assert.deepEqual([m.calls(), said], [[], []]);
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: ON_NODE, out: (s) => said.push(s) }), true);
    assert.deepEqual(m.calls(), [QUERY, RUN]);
    assert.equal(said.join("\n"), `Filament 9.9.9 runs at http://127.0.0.1:${m.port}, under its scheduled task: filament stop stops it, filament service status says how it runs.`);
    const before = await runnerOf(m.data);
    const again = await m.run(["restart"]);
    assert.equal(again.code, EXIT.ok, `${again.out}\n${again.err}`);
    assert.equal(again.out, `Filament 9.9.9 runs again at http://127.0.0.1:${m.port}, under its scheduled task.`);
    const after_ = await runnerOf(m.data);
    assert.equal(after_?.pid, before?.pid, "the same runner started it again");
    assert.ok(after_?.server && after_.server !== before?.server);
    assert.deepEqual(m.calls(), [], "its runner started it: the task is not run again");
    const forced = await m.run(["restart", "--force"]);
    assert.equal(forced.code, EXIT.ok, `${forced.out}\n${forced.err}`);
    assert.ok((await runnerOf(m.data))?.server !== after_?.server);
    assert.deepEqual(m.stops().slice(-2), [{ ifIdle: true }, {}], "--force asks it to stop now");
  });

  // (fails before: yes — the stop ended once runner.json was gone, which the runner removes a moment before its process
  // ends: Task Scheduler, which runs one of the task at a time, ignored a start in that moment, and said it ran)
  test("filament stop ends once its runner's process has, so a start right after runs the task again", async () => {
    process.env.FAKE_RUNNER_LINGER = "1500";
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    const runner = /** @type {number} */ ((await runnerOf(m.data))?.pid);
    const r = await m.run(["stop"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.ok(!processRuns(runner), "its runner's process ended");
    m.calls();
    const said = /** @type {string[]} */ ([]);
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: ON_NODE, out: (s) => said.push(s) }), true);
    assert.deepEqual(m.calls(), [QUERY, RUN]);
    assert.notEqual((await runnerOf(m.data))?.pid, runner, "a runner of its own runs it");
    assert.equal(said.join("\n"), `Filament 9.9.9 runs at http://127.0.0.1:${m.port}, under its scheduled task: filament stop stops it, filament service status says how it runs.`);
  });

  // (fails before: yes — the stop looked once at what the runner ran, between its starts: the Filament it started just
  // after was never asked to stop — on Windows cut with its runner past the stop's limit, on a Mac left running)
  test("a stop asked as its runner starts Filament: the Filament it starts then is asked to stop too, and nothing of the data folder's runs after", async () => {
    m.set({ xml: taskXml({ argv: [NODE, "filament.js"], dataDir: m.data, user: "ada" }), enabled: true });
    // A runner between its starts, which starts Filament as the stop comes — marked after its own look at the stop file.
    const runner = join(m.dir, "late-runner.cjs");
    const files = serviceFiles(m.data);
    writeFileSync(
      runner,
      [
        'const fs = require("fs");',
        'const { spawn } = require("child_process");',
        `const [runner, stop, filament, data] = ${JSON.stringify([files.runner, files.stop, join(m.dir, "fake-filament.cjs"), m.data])};`,
        "fs.mkdirSync(require('path').dirname(runner), { recursive: true });",
        "fs.writeFileSync(runner, JSON.stringify({ pid: process.pid, server: 0, starts: 1 }));",
        "const look = setInterval(() => {",
        "  if (!fs.existsSync(stop)) return;",
        "  clearInterval(look);",
        '  const child = spawn(process.execPath, [filament, "start", "--data-dir", data], { stdio: "ignore", env: { ...process.env, FILAMENT_SUPERVISOR: "service" } });',
        "  child.once('spawn', () => fs.writeFileSync(runner, JSON.stringify({ pid: process.pid, server: child.pid, starts: 2 })));",
        "  child.once('exit', () => (fs.rmSync(runner, { force: true }), process.exit(0)));",
        "}, 10);",
        "",
      ].join("\n"),
    );
    const late = spawn(NODE, [runner], { stdio: "ignore" });
    /** @type {number | undefined} */
    let server;
    try {
      await new Promise((r) => setTimeout(r, 50));
      for (const end = Date.now() + 10_000; Date.now() < end && (await runnerOf(m.data))?.pid !== late.pid; ) await new Promise((r) => setTimeout(r, 20));
      assert.equal((await runnerOf(m.data))?.server, 0, "between its starts");
      const said = /** @type {string[]} */ ([]);
      const done = runService({ words: ["uninstall"], flags: { force: true }, dataDir: m.data, runtime: ON_NODE, spawn, term: /** @type {any} */ ({}), out: (s) => said.push(s), err: () => {}, write: () => {} });
      for (const end = Date.now() + 10_000; Date.now() < end && !server; ) {
        server = (await runnerOf(m.data))?.server || undefined;
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.ok(server, "its runner started Filament as the stop came");
      await done;
      assert.ok(!processRuns(server), "the Filament it started then ended");
      assert.ok(m.stops().some((b) => b && !b.ifIdle), "asked to stop");
      assert.equal(said.join("\n"), `Removed ${TASK}: Filament is stopped, and starts no more at boot or after a crash. filament start runs it by hand.`);
    } finally {
      for (const pid of [server, late.pid])
        if (pid)
          try {
            process.kill(pid);
          } catch {}
    }
  });

  /**
   * The task registered, its Filament running as its runner started it, and runner.json `row` of a process of the
   * test's own (`row(pid)`), which nothing ends but the test: as a runner that ended left them.
   * @param {(pid: number) => Record<string, unknown>} row
   */
  const leftBehind = async (row) => {
    m.set({ xml: taskXml({ argv: [NODE, "filament.js"], dataDir: m.data, user: "ada" }), enabled: true });
    const other = spawn(NODE, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    const filament = spawn(NODE, [join(m.dir, "fake-filament.cjs"), "start", "--data-dir", m.data], { stdio: "ignore", env: { ...process.env, FILAMENT_SUPERVISOR: "service" } });
    for (const end = Date.now() + 10_000; Date.now() < end && !(existsSync(join(m.data, "listening.json")) && processRuns(Number(other.pid))); ) await new Promise((r) => setTimeout(r, 20));
    const pid = /** @type {number} */ (other.pid);
    mkdirSync(serviceFiles(m.data).dir, { recursive: true });
    writeFileSync(serviceFiles(m.data).runner, JSON.stringify(row(pid)));
    return { pid, end: () => [other, filament].forEach((c) => c.kill()) };
  };

  // (fails before: yes — runner.json was judged by its pid alone: one whose pid another process holds now was taken for
  // its runner, waited on for the stop's limit, and that process then ended)
  test("runner.json whose pid is another process's now names no runner: filament stop neither waits on that process nor ends it, and says so, as status does", { skip: !WIN && "a Windows host's own process table tells it, which one played elsewhere cannot read" }, async () => {
    // Its runner's, which ended a minute ago: its pid another process's since.
    const left = await leftBehind((pid) => ({ pid, server: 0, starts: 1, since: Date.now() - 60_000, startedAt: Date.now() - 60_000, made: "another-boot:1" }));
    const stopMs = tools.stopMs;
    try {
      tools.stopMs = 60_000;
      const from = Date.now();
      const r = await m.run(["stop"]);
      assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
      assert.ok(processRuns(left.pid), "that process runs on");
      assert.ok(Date.now() - from < 30_000, `not waited on: ${Date.now() - from} ms`);
      const words = `${serviceFiles(m.data).runner} names process ${left.pid}, which is another program's now (made after it was written): no runner of Filament's runs, and that process is left alone.`;
      assert.equal(r.out, `${words}\nFilament is stopped, and its scheduled task with it: it starts again at the next boot, or now with filament start.`);
      const status = await m.run(["service", "status"]);
      assert.ok(status.out.startsWith("Filament's service: inactive, enabled\n") && status.out.endsWith(`\n${words}`), status.out);
    } finally {
      tools.stopMs = stopMs;
      left.end();
    }
  });

  // (fails before: yes — what runner.json named and ran on past the stop's limit was ended by its pid alone, which may
  // be another process's by then)
  test("runner.json that says neither its runner's making nor when it was written: filament stop waits on that process for the stop's limit, ends nothing, and says what runs on and how to end it", async () => {
    const left = await leftBehind((pid) => ({ pid, server: 0, starts: 1 }));
    const stopMs = tools.stopMs;
    try {
      tools.stopMs = 1500;
      const from = Date.now();
      const r = await m.run(["stop"]);
      assert.equal(r.code, EXIT.failed, `${r.out}\n${r.err}`);
      assert.ok(processRuns(left.pid), "nothing ended");
      assert.ok(Date.now() - from >= tools.stopMs, `waited on for the stop's limit: ${Date.now() - from} ms`);
      assert.equal(
        r.err,
        `filament stop: The stop's limit passed, and what runner.json names runs on — its runner (process ${left.pid}): nothing tells it from another process given its pid since (its row says neither its making nor when it was written, or the system's process table could not be read). Filament ends no process it cannot tell is the one runner.json names, as its pid may be another's by now: where it is Filament's, end it (taskkill /T /F /PID ${left.pid}); where not, delete ${serviceFiles(m.data).runner}.`,
      );
      const status = await m.run(["service", "status"]);
      assert.ok(status.out.endsWith(`\n${serviceFiles(m.data).runner} names process ${left.pid}, taken for its runner by its pid alone: nothing tells it from another process given its pid since (its row says neither its making nor when it was written, or the system's process table could not be read). Filament waits on it, and never ends it.`), status.out);
    } finally {
      tools.stopMs = stopMs;
      left.end();
    }
  });

  test("uninstall: stopped once idle, the task deleted and its task.xml removed; again, nothing installed is said", async () => {
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    m.calls();
    const r = await m.run(["service", "uninstall"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [QUERY, SCHTASKS("/Delete", "/TN", TASK, "/F")]);
    assert.deepEqual(m.stops(), [{ ifIdle: true }]);
    assert.equal(await runnerOf(m.data), null);
    assert.ok(!existsSync(xmlFile));
    assert.equal(m.read().xml, null);
    assert.equal(r.out, `Removed ${TASK}: Filament is stopped, and starts no more at boot or after a crash. filament start runs it by hand.`);
    const again = await m.run(["service", "uninstall"]);
    assert.equal(again.out, `No Filament service is installed here: Task Scheduler has no ${TASK} task.`);
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: ON_NODE, out: () => {} }), false, "no task: filament start runs Filament itself");
  });

  test("install whose Filament ends as it starts: stopped and disabled — no start again and again —, its task kept and its log said; filament start then runs Filament itself", async () => {
    m.set({ crashes: true });
    const r = await m.run(["service", "install"]);
    assert.equal(r.code, EXIT.failed, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [QUERY, SCHTASKS("/Create", "/TN", TASK, "/XML", xmlFile, "/F"), RUN, SCHTASKS("/Change", "/TN", TASK, "/DISABLE")]);
    assert.equal(m.read().enabled, false);
    assert.equal(await runnerOf(m.data), null, "its runner stopped");
    assert.ok(
      r.err.startsWith(`filament service: Filament's scheduled task started Filament, and it ended as it started — so it is stopped and disabled, and nothing starts it again and again; its task stays (${TASK}). Once its cause is fixed, filament service install starts it again.\nIts log's last lines (${serviceFiles(m.data).log}):\n`),
      r.err,
    );
    assert.match(r.err, /Filament failed to start: the port is taken/);
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: ON_NODE, out: () => {} }), false, "a disabled task: filament start runs Filament itself, its errors in sight");
  });

  test("refused in words: a task another data folder's, registering without an administrator, the Filament app's command line, another machine", async () => {
    const other = join(m.dir, "other data");
    m.set({ xml: taskXml({ argv: [NODE, "filament.js"], dataDir: other, user: "ada" }), enabled: true });
    const theirs = await m.run(["service", "install"]);
    assert.equal(theirs.code, EXIT.failed);
    assert.equal(theirs.err, `filament service: Filament's task runs the data folder ${other}: one task runs one data folder on a machine — filament service uninstall --data-dir "${other}" removes it first.`);
    assert.ok(!existsSync(xmlFile));
    m.set({ xml: null, denied: true });
    m.calls();
    const denied = await m.run(["service", "install"]);
    assert.equal(denied.code, EXIT.failed);
    assert.equal(
      denied.err,
      `filament service: schtasks /Create /TN ${TASK} /XML ${xmlFile} /F failed: ERROR: Access is denied. Registering a task that starts Filament at boot, with no one logged in, takes an administrator: run filament service install in a PowerShell opened as administrator, or over SSH as an administrator (its sessions are elevated).`,
    );
    assert.deepEqual(m.calls(), [QUERY, SCHTASKS("/Create", "/TN", TASK, "/XML", xmlFile, "/F")], "nothing run");
    assert.equal(await runnerOf(m.data), null);
    assert.equal((await m.run(["service", "install", "--machine", "srv"])).code, EXIT.usage);
    assert.match((await m.run(["service", "status"], { runtime: IN_THE_APP })).err, /The Filament app runs Filament on this computer, and starts it at logon/);
  });
});

/**
 * launchd, as launchctl answers: print (a domain, the job in it), print-disabled, enable, disable, bootstrap, bootout and
 * kickstart. Each call is noted in FAKE_LAUNCHD_CALLS's file; its state — whether the user is logged in at the Mac
 * (gui), the domain the job is loaded in and the plist it was loaded from, whether it is disabled — in FAKE_LAUNCHD's.
 * Loading the job, or kickstarting it, runs the runner (FAKE_RUNNER) apart, as RunAtLoad does; booting it out ends the
 * runner and the Filament it runs, as launchd ends a job's process group.
 * @param {any} require
 */
function fakeLaunchctl(require) {
  const fs = require("fs");
  const path = require("path");
  const { spawn } = require("child_process");
  const [tool, ...args] = process.argv.slice(2);
  const file = String(process.env.FAKE_LAUNCHD);
  fs.appendFileSync(String(process.env.FAKE_LAUNCHD_CALLS), `${JSON.stringify([tool, ...args])}\n`);
  const s = JSON.parse(fs.readFileSync(file, "utf8"));
  const save = () => fs.writeFileSync(file, JSON.stringify(s));
  /** @param {string} [out] @param {number} [code] @param {string} [err] */
  const end = (out = "", code = 0, err = "") => {
    if (out) process.stdout.write(`${out}\n`);
    if (err) process.stderr.write(`${err}\n`);
    process.exitCode = code;
  };
  const LABEL = "com.filamentdev.server";
  /** A job's target, split: its domain and label. @param {string} t */
  const job = (t) => ({ dom: t.slice(0, t.lastIndexOf("/")), label: t.slice(t.lastIndexOf("/") + 1) });
  const run = () => spawn(process.execPath, [String(process.env.FAKE_RUNNER)], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  const NONE = (/** @type {string} */ label) => `Could not find service "${label}" in domain for port`;
  const [verb, ...rest] = args;
  if (verb === "print") {
    const t = String(rest[0]);
    if (/^(gui|user)\/\d+$/.test(t)) return t.startsWith("gui/") && !s.gui ? end("", 113, `Bad request.\nCould not find domain for port identifier: ${t}`) : end(`${t} = {\n\ttype = Login\n}`);
    const j = job(t);
    return j.label === LABEL && s.loaded === j.dom ? end(`${t} = {\n\tactive count = 1\n\tstate = running\n}`) : end("", 113, NONE(j.label));
  }
  if (verb === "print-disabled") return end(`disabled services = {\n\t"com.apple.ftpd" => disabled\n\t"${LABEL}" => ${s.disabled ? "disabled" : "enabled"}\n}`);
  if (verb === "enable" || verb === "disable") return (s.disabled = verb === "disable"), save(), end();
  if (verb === "bootstrap") {
    if (String(rest[0]).startsWith("gui/") && !s.gui) return end("", 125, "Bootstrap failed: 125: Domain does not support specified action");
    if (s.disabled || s.loaded) return end("", 5, "Bootstrap failed: 5: Input/output error");
    Object.assign(s, { loaded: rest[0], plist: fs.readFileSync(rest[1], "utf8") });
    return save(), run(), end();
  }
  if (verb === "bootout") {
    if (s.loaded !== job(String(rest[0])).dom) return end("", 3, "Boot-out failed: 3: No such process");
    try {
      const r = JSON.parse(fs.readFileSync(path.join(String(process.env.FAKE_LAUNCHD_DATA), "service", "runner.json"), "utf8"));
      for (const pid of [r.server, r.pid])
        if (pid)
          try {
            process.kill(pid);
          } catch {}
    } catch {}
    return (s.loaded = null), save(), end();
  }
  if (verb === "kickstart") {
    const j = job(String(rest.at(-1)));
    return s.loaded === j.dom ? (run(), end()) : end("", 113, NONE(j.label));
  }
  return end("", 1, `Unrecognized subcommand: ${verb}`);
}

/**
 * A Mac host of the test's own: a HOME (its ~/Library/LaunchAgents), a data folder whose config names a free port,
 * launchctl's stand-in on a PATH of its own, a LaunchDaemons folder, launchd's state, and the runner launchd runs —
 * service-task.js's own, parked when stopped, run apart as launchd runs it from the plist it loaded, starting the
 * Filament stand-in (which reads its busy and crashes from launchd's state).
 */
const macHost = async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-service-mac-"));
  const home = join(dir, "home");
  const data = join(dir, "data");
  const bin = join(dir, "bin");
  const daemons = join(dir, "LaunchDaemons");
  for (const d of [home, data, bin, daemons]) mkdirSync(d, { recursive: true });
  const port = await freePort();
  writeFileSync(join(data, "config.json"), JSON.stringify({ server: { port } }));
  const fake = join(dir, "fake-launchctl.cjs");
  writeFileSync(fake, `(${fakeLaunchctl})(require);\n`);
  writeFileSync(join(bin, "launchctl"), "");
  if (!WIN) chmodSync(join(bin, "launchctl"), 0o755);
  const filament = join(dir, "fake-filament.cjs");
  writeFileSync(filament, `(${fakeFilament})(require);\n`);
  const runner = join(dir, "runner.mjs");
  writeFileSync(
    runner,
    [
      'import { readFileSync } from "node:fs";',
      `import { runRunner } from ${JSON.stringify(new URL("../src/cli/service-task.js", import.meta.url).href)};`,
      `import { plistArgs } from ${JSON.stringify(new URL("../src/cli/service.js", import.meta.url).href)};`,
      'const a = plistArgs(JSON.parse(readFileSync(String(process.env.FAKE_LAUNCHD), "utf8")).plist);',
      "const at = (n) => (a.includes(n) ? a[a.indexOf(n) + 1] : null);",
      "const stop = new AbortController();",
      'process.on("SIGTERM", () => stop.abort());',
      `await runRunner({ dataDir: String(at("--data-dir")), port: at("--port") ? Number(at("--port")) : null, againMs: 100, park: true, signal: stop.signal, task: a, launch: () => ({ command: process.execPath, args: [${JSON.stringify(filament)}] }) });`,
      "",
    ].join("\n"),
  );
  const stateFile = join(dir, "launchd.json");
  const callsFile = join(dir, "calls.jsonl");
  const cameFile = join(dir, "came.jsonl");
  writeFileSync(stateFile, JSON.stringify({ gui: true, loaded: null, plist: null, disabled: false, busy: false, crashes: false }));
  for (const f of [callsFile, cameFile]) writeFileSync(f, "");
  const read = () => JSON.parse(readFileSync(stateFile, "utf8"));
  /** @param {string} f */
  const lines = (f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return {
    dir,
    home,
    data,
    bin,
    daemons,
    fake,
    port,
    env: { HOME: home, FAKE_LAUNCHD: stateFile, FAKE_LAUNCHD_CALLS: callsFile, FAKE_LAUNCHD_DATA: data, FAKE_TASKS: stateFile, FAKE_TASKS_CAME: cameFile, FAKE_RUNNER: runner },
    read,
    /** @param {Record<string, any>} change */
    set: (change) => writeFileSync(stateFile, JSON.stringify({ ...read(), ...change })),
    /** launchctl's calls, in order, each noted from here on. */
    calls: () => {
      const all = lines(callsFile);
      writeFileSync(callsFile, "");
      return /** @type {string[][]} */ (all);
    },
    /** What the Filament stand-ins were asked to stop with: each /api/shutdown's body. */
    stops: () => lines(cameFile).filter((c) => c.path === "/api/shutdown").map((c) => c.body),
    /** Until the data folder's runner has ended (launchd's job booted out, or its process ended). */
    async ended() {
      for (const end = Date.now() + 5000; Date.now() < end && (await runnerOf(data)); ) await new Promise((res) => setTimeout(res, 50));
      return (await runnerOf(data)) === null;
    },
    /** On Node, as a server runs Filament, unless `o` says otherwise. @param {string[]} argv @param {{ runtime?: import("../src/core/runtime.js").Runtime }} [o] */
    async run(argv, o = {}) {
      /** @type {{ out: string[], err: string[], wrote: string }} */
      const said = { out: [], err: [], wrote: "" };
      const term = /** @type {any} */ ({ input: Readable.from([]), output: new PassThrough(), tty: false });
      const code = await runCli(argv, { dataDir: data, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s), write: (s) => (said.wrote += s), runtime: ON_NODE, ...o });
      return { code, out: said.out.join("\n"), err: said.err.join("\n"), wrote: said.wrote };
    },
    async close() {
      const r = await runnerOf(data);
      for (const pid of [r?.server, r?.pid])
        if (pid)
          try {
            process.kill(pid);
          } catch {}
      for (const end = Date.now() + 5000; Date.now() < end && (await runnerOf(data)); ) await new Promise((res) => setTimeout(res, 50));
      await removeDirs(dir);
    },
  };
};

// (fails before: yes — filament service on a Mac was refused in words, the app said to run Filament there: no
// LaunchAgent, and no runner that parks)
const LAUNCHCTL = (/** @type {string[]} */ ...args) => ["launchctl", ...args];
const PRINT_GUI = LAUNCHCTL("print", "gui/501");
const BOOTOUTS = [LAUNCHCTL("bootout", `gui/501/${LABEL}`), LAUNCHCTL("bootout", `user/501/${LABEL}`)];
/** A word as a POSIX shell reads it back, as service.js says the sudo line. @param {string} s */
const shWord = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);

describe("filament service, on a Mac host with launchd", () => {
  /** @type {PropertyDescriptor | undefined} */
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const NAMES = ["PATH", "HOME", "FAKE_LAUNCHD", "FAKE_LAUNCHD_CALLS", "FAKE_LAUNCHD_DATA", "FAKE_TASKS", "FAKE_TASKS_CAME", "FAKE_RUNNER", "FILAMENT_MACHINE"];
  /** @type {Record<string, string | undefined>} */
  const was = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
  const own = { spawn: tools.spawn, system: tools.system, stopMs: tools.stopMs, upMs: tools.upMs, uid: tools.uid, daemons: tools.daemons };
  const user = userInfo().username;
  /** @type {Awaited<ReturnType<typeof macHost>>} */
  let m;
  /** The LaunchAgent's plist, and where the LaunchDaemon's goes. */
  let agent = "";
  let daemon = "";

  before(() => {
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
    // launchctl's stand-in through Node, on any platform; a Mac's own /bin never asked.
    tools.spawn = /** @type {any} */ ((/** @type {string} */ file, /** @type {string[]} */ args, /** @type {any} */ o) => spawn(NODE, [m.fake, basename(file), ...args], o));
    Object.assign(tools, { system: [], stopMs: 10_000, upMs: 15_000, uid: () => 501 });
  });
  after(() => {
    if (platform) Object.defineProperty(process, "platform", platform);
    Object.assign(tools, own);
    for (const n of NAMES) {
      if (was[n] === undefined) delete process.env[n];
      else process.env[n] = was[n];
    }
  });
  beforeEach(async () => {
    m = await macHost();
    tools.daemons = m.daemons;
    agent = join(m.home, "Library", "LaunchAgents", `${LABEL}.plist`);
    daemon = join(m.daemons, `${LABEL}.plist`);
    delete process.env.FILAMENT_MACHINE;
    Object.assign(process.env, { PATH: m.bin, ...m.env });
  });
  afterEach(async () => {
    await m.close();
  });

  test("install: the LaunchAgent written — this checkout's Node and bin/filament.js running `service run` on its data folder, run at load and again after a failure — and loaded in the login session's domain; its runner starts Filament, which answers under launchd; the LaunchDaemon's sudo line said; installed again as it was, nothing restarted", async () => {
    const r = await m.run(["service", "install"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [PRINT_GUI, ...BOOTOUTS, LAUNCHCTL("enable", `gui/501/${LABEL}`), LAUNCHCTL("bootstrap", "gui/501", agent)]);
    const text = readFileSync(agent, "utf8");
    assert.equal(m.read().plist, text, "loaded as written");
    assert.deepEqual(plistArgs(text), [ON_NODE.execPath, join(ROOT, "bin", "filament.js"), "--data-dir", m.data, "service", "run"]);
    assert.match(text, /<key>RunAtLoad<\/key>\n {2}<true\/>/);
    assert.match(text, /<key>KeepAlive<\/key>\n {2}<dict>\n {4}<key>SuccessfulExit<\/key>\n {4}<false\/>/, "started again where it fails, never where it ends as asked");
    assert.match(text, /<key>ExitTimeOut<\/key>\n {2}<integer>\d+<\/integer>/, "how long: its own test's");
    assert.match(text, /<key>PATH<\/key>\n {4}<string>[^<]*:\/opt\/homebrew\/bin:\/opt\/homebrew\/sbin:/);
    assert.ok(text.includes(`<key>StandardOutPath</key>\n  <string>${serviceFiles(m.data).runnerLog}</string>`));
    assert.doesNotMatch(text, /UserName/);
    const copy = serviceFiles(m.data).daemon;
    assert.ok(readFileSync(copy, "utf8").includes(`<key>UserName</key>\n  <string>${user}</string>\n  <key>GroupName</key>\n  <string>staff</string>`), "the LaunchDaemon's runs as the user");
    const url = `http://127.0.0.1:${m.port}`;
    assert.match(r.out, /It runs this checkout, with this Node/);
    assert.ok(r.out.includes(`Filament 9.9.9 runs at ${url} under launchd (its LaunchAgent, ${LABEL}): started as ${user} logs in, and again 3 s after it ends by itself.`), r.out);
    assert.ok(
      r.out.includes(
        `Filament starts as ${user} logs in at this Mac, not at boot. To start it at boot with no one logged in, run: sudo launchctl bootout system/${LABEL} 2>/dev/null; sudo install -m 644 -o root -g wheel ${shWord(copy)} ${shWord(daemon)} && sudo launchctl bootstrap system ${shWord(daemon)} (its LaunchDaemon, which runs as ${user}).`,
      ),
      r.out,
    );
    const first = await runnerOf(m.data);
    assert.ok(first?.server);
    const same = await m.run(["service", "install"]);
    assert.equal(same.code, EXIT.ok, `${same.out}\n${same.err}`);
    assert.match(same.out, /\.plist \(as it was\)\./);
    assert.deepEqual(m.calls(), [PRINT_GUI], "its runner runs: launchd loads nothing again");
    assert.deepEqual(await runnerOf(m.data), first);
    assert.deepEqual(m.stops(), []);
  });

  // (fails before: yes — filament service install alone wrote the plists: a LaunchAgent an install from before wrote kept
  // ExitTimeOut 90 through every update, and its LaunchDaemon too, with no word of the sudo line that brings it up)
  test("a LaunchAgent an older install wrote, its stop limit lower: brought up as its runner starts, from launchd's next load; its LaunchDaemon's copy too, and the installed one, root's, said with its sudo line until it is run", async () => {
    const agentText = plistText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: m.data });
    const daemonText = plistText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: m.data, user });
    const exit = Number(/<key>ExitTimeOut<\/key>\s*<integer>(\d+)/.exec(agentText)?.[1]);
    /** @param {string} t */
    const older = (t) => t.replace(/(<key>ExitTimeOut<\/key>\s*<integer>)\d+/, "$190");
    const copy = serviceFiles(m.data).daemon;
    mkdirSync(dirname(agent), { recursive: true });
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(agent, older(agentText));
    writeFileSync(copy, older(daemonText));
    writeFileSync(daemon, older(daemonText));
    const said = await raiseStopLimit(m.data);
    assert.deepEqual(said, [
      `Filament's LaunchAgent (${agent}) gave its stop 90 s, less than it may take: it gives ${exit} s from launchd's next load of it — the next login, or filament service install now.`,
      `Its LaunchDaemon (${daemon}) gives its stop 90 s, less than it may take, and is root's: to give it ${exit} s, run: sudo launchctl bootout system/${LABEL} 2>/dev/null; sudo install -m 644 -o root -g wheel ${shWord(copy)} ${shWord(daemon)} && sudo launchctl bootstrap system ${shWord(daemon)}.`,
    ]);
    assert.equal(readFileSync(agent, "utf8"), agentText, "its stop line alone changed");
    assert.equal(readFileSync(copy, "utf8"), daemonText, "the copy its sudo line installs");
    assert.equal(readFileSync(daemon, "utf8"), older(daemonText), "root's: left as it is");
    assert.deepEqual(m.calls(), [], "launchd asked nothing");
    assert.deepEqual(await raiseStopLimit(m.data), [said[1]], "the LaunchDaemon's line, until it is run");
    writeFileSync(daemon, daemonText);
    assert.deepEqual(await raiseStopLimit(m.data), []);
  });

  test("install over SSH with no one logged in at the Mac: loaded in the user's own domain; again with --port, refused while a turn runs and its runner left as it was; once idle, its Filament ended, its runner parked and the LaunchAgent loaded again on the new one", async () => {
    m.set({ gui: false });
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    assert.deepEqual(m.calls(), [PRINT_GUI, ...BOOTOUTS, LAUNCHCTL("enable", `user/501/${LABEL}`), LAUNCHCTL("bootstrap", "user/501", agent)]);
    assert.equal(m.read().loaded, "user/501");
    const port = await freePort();
    m.set({ busy: true });
    const busy = await m.run(["service", "install", "--port", String(port)]);
    assert.equal(busy.code, EXIT.busy, `${busy.out}\n${busy.err}`);
    assert.match(busy.err, /The LaunchAgent is written; the Filament launchd runs goes on with the one before, as 1 turn running in “Fix the build” \(HTTP 409\) — filament service install, once it ends, starts it on the new one\./);
    assert.ok(!existsSync(serviceFiles(m.data).stop), "the stop asked is taken back: its runner goes on");
    assert.ok((await runnerOf(m.data))?.server);
    m.set({ busy: false });
    m.calls();
    const r = await m.run(["service", "install", "--port", String(port)]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.match(r.out, /\(as it was\)\. It runs .*, its port \d+\./, "the plist the refused install wrote stands, and the runner that started before it is the one loaded again");
    assert.deepEqual(m.calls(), [PRINT_GUI, ...BOOTOUTS, LAUNCHCTL("enable", `user/501/${LABEL}`), LAUNCHCTL("bootstrap", "user/501", agent)]);
    assert.deepEqual(plistArgs(m.read().plist).slice(-2), ["--port", String(port)]);
    assert.ok(r.out.includes(`runs at http://127.0.0.1:${port} under launchd`), r.out);
    assert.deepEqual(m.stops(), [{ ifIdle: true }, { ifIdle: true }]);
  });

  test("status: active and enabled, what it runs, whether it starts at boot, and its log's last lines — in words and as JSON with Linux's keys; not installed, said; disabled; its LaunchDaemon installed: lingering, and install says it starts at boot", async () => {
    const none = await m.run(["service", "status", "--json"]);
    assert.equal(none.code, EXIT.ok, none.err);
    assert.equal(JSON.parse(none.out).installed, false);
    assert.equal((await m.run(["service"])).out, `No Filament service is installed here (no ${agent}): filament service install runs Filament under launchd — started as you log in, or at boot with its LaunchDaemon, and again after a crash.`);
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    const j = JSON.parse((await m.run(["service", "status", "--json"])).out);
    const exec = [ON_NODE.execPath, join(ROOT, "bin", "filament.js"), "--data-dir", m.data, "service", "run"].map(shWord).join(" ");
    // (fails before: yes — status said no line, and the desk's setup over SSH had none to offer)
    // (fails before: yes — the desk's setup ran the line it said: the plist it installs is said apart, for the desk to
    // make its own line of)
    const atBoot = (/** @type {string} */ out) => (({ linger, bootLine, bootPlist }) => ({ linger, bootLine, bootPlist }))(JSON.parse(out));
    const bootPlist = serviceFiles(m.data).daemon;
    const bootLine = `sudo launchctl bootout system/${LABEL} 2>/dev/null; sudo install -m 644 -o root -g wheel ${shWord(bootPlist)} ${shWord(daemon)} && sudo launchctl bootstrap system ${shWord(daemon)}`;
    assert.deepEqual(
      { ...j, journal: j.journal.length > 0 },
      { installed: true, unit: agent, active: "active", enabled: "enabled", execStart: exec, dataDir: m.data, linger: false, bootLine, bootPlist, filament: { version: "9.9.9", url: `http://127.0.0.1:${m.port}`, supervisor: "service" }, journal: true, journalError: null },
    );
    const words = await m.run(["service", "status"]);
    assert.equal(words.code, EXIT.ok, words.err);
    // The runner notes Filament's start as its process spawns, and Filament's own first line goes to the same log from
    // that process: on a busy machine either lands first.
    // (fails before: yes — a covering run under load read Filament's own line first, where the runner's was expected)
    assert.match(words.out, /^Filament's service: active, enabled\n {2}agent {4}: .+, in gui\/501\n {2}runs {5}: .+\n {2}filament : 9\.9\.9 answers at http:\/\/127\.0\.0\.1:\d+\n {2}at boot {2}: no — it starts as .+ logs in \(filament service install says the sudo line for its LaunchDaemon\)\nIts log's last lines \(.*server\.log\):\n(?: {2}.*\n)*? {2}\[service\] \S+ Filament started \(process \d+\)/);
    m.set({ disabled: true });
    assert.equal(JSON.parse((await m.run(["service", "status", "--json"])).out).enabled, "disabled");
    m.set({ disabled: false });
    // its LaunchDaemon, as the sudo line installs it
    writeFileSync(daemon, readFileSync(serviceFiles(m.data).daemon));
    assert.deepEqual(atBoot((await m.run(["service", "status", "--json"])).out), { linger: true, bootLine: null, bootPlist: null });
    assert.match((await m.run(["service", "status"])).out, /\n {2}at boot {2}: yes — its LaunchDaemon \(/);
    const again = await m.run(["service", "install"]);
    assert.equal(again.code, EXIT.ok, `${again.out}\n${again.err}`);
    assert.ok(again.out.includes(`under launchd (its LaunchAgent, ${LABEL}): started at boot, and again 3 s after it ends by itself.\nIts LaunchDaemon (${daemon}) starts Filament at boot, with no one logged in.`), again.out);
    // one another install wrote: the line that replaces it
    writeFileSync(daemon, "<plist>another</plist>\n");
    assert.match((await m.run(["service", "install"])).out, /Its LaunchDaemon \(.+\) is not the one written now: to start this one at boot, run: sudo launchctl bootout system\/com\.filamentdev\.server 2>\/dev\/null; sudo install /);
    assert.deepEqual(atBoot((await m.run(["service", "status", "--json"])).out), { linger: true, bootLine, bootPlist }, "another's: the line that replaces it, and its plist");
  });

  test("filament stop, start and restart under launchd: stop refused while a turn runs, its stop taken back; else asked once idle, and its runner parks — launchd asked nothing; start takes the stop back and the same runner starts Filament; restart's Filament started again by it; with no runner, start kickstarts the LaunchAgent", async () => {
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    m.calls();
    m.set({ busy: true });
    const busy = await m.run(["stop"]);
    assert.equal(busy.code, EXIT.busy, `${busy.out}\n${busy.err}`);
    assert.ok(!existsSync(serviceFiles(m.data).stop), "the stop asked is taken back");
    assert.ok((await runnerOf(m.data))?.server, "it goes on");
    m.set({ busy: false });
    const r = await m.run(["stop"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.equal(r.out, "Filament is stopped, and its launchd service with it: it starts again at the next boot or login, or now with filament start.");
    const parked = await runnerOf(m.data);
    assert.equal(parked?.parked, true, "its runner parks: launchd would start one that ended again");
    assert.equal(parked?.server, 0);
    assert.deepEqual(m.calls(), [], "launchd is not asked: the runner's stop file does it");
    assert.equal(JSON.parse((await m.run(["service", "status", "--json"])).out).active, "inactive");
    m.calls();
    const said = /** @type {string[]} */ ([]);
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: IN_THE_APP, out: (s) => said.push(s) }), false, "the app's command line: the app runs its own Filament, never a service");
    assert.deepEqual([m.calls(), said], [[], []]);
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: ON_NODE, out: (s) => said.push(s) }), true);
    assert.deepEqual(m.calls(), [PRINT_GUI, LAUNCHCTL("print-disabled", "gui/501")], "its LaunchAgent read, and nothing asked of launchd: the parked runner starts it");
    assert.equal(said.join("\n"), `Filament 9.9.9 runs at http://127.0.0.1:${m.port}, under launchd: filament stop stops it, filament service status says how it runs.`);
    const before = await runnerOf(m.data);
    assert.equal(before?.pid, parked?.pid, "the same runner");
    assert.equal(before?.parked, false);
    const again = await m.run(["restart"]);
    assert.equal(again.code, EXIT.ok, `${again.out}\n${again.err}`);
    assert.equal(again.out, `Filament 9.9.9 runs again at http://127.0.0.1:${m.port}, under launchd.`);
    const after_ = await runnerOf(m.data);
    assert.equal(after_?.pid, before?.pid, "the same runner started it again");
    assert.ok(after_?.server && after_.server !== before?.server);
    assert.deepEqual(m.calls(), [], "its runner started it: launchd is not asked");
    const forced = await m.run(["restart", "--force"]);
    assert.equal(forced.code, EXIT.ok, `${forced.out}\n${forced.err}`);
    assert.ok((await runnerOf(m.data))?.server !== after_?.server);
    assert.deepEqual(m.stops().slice(-2), [{ ifIdle: true }, {}], "--force asks it to stop now");
    // the runner gone, as a job ends where nothing loads it again: start kickstarts the LaunchAgent
    const gone = await runnerOf(m.data);
    for (const pid of [gone?.server, gone?.pid]) if (pid) process.kill(pid);
    assert.ok(await m.ended());
    m.calls();
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: ON_NODE, out: () => {} }), true);
    assert.deepEqual(m.calls(), [PRINT_GUI, LAUNCHCTL("print-disabled", "gui/501"), PRINT_GUI, LAUNCHCTL("print", `gui/501/${LABEL}`), LAUNCHCTL("kickstart", `gui/501/${LABEL}`)]);
    assert.ok((await runnerOf(m.data))?.server);
  });

  test("uninstall: stopped once idle, the LaunchAgent booted out of the user's domains and its plist removed, with the LaunchDaemon's copy; an installed LaunchDaemon said, with how sudo removes it; again, nothing installed is said", async () => {
    assert.equal((await m.run(["service", "install"])).code, EXIT.ok);
    writeFileSync(daemon, readFileSync(serviceFiles(m.data).daemon));
    m.calls();
    const r = await m.run(["service", "uninstall"]);
    assert.equal(r.code, EXIT.ok, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), BOOTOUTS);
    assert.deepEqual(m.stops(), [{ ifIdle: true }]);
    assert.ok(await m.ended(), "its runner ended with its job");
    assert.equal(m.read().loaded, null);
    assert.ok(!existsSync(agent));
    assert.ok(!existsSync(serviceFiles(m.data).daemon));
    assert.equal(
      r.out,
      `Removed ${agent}: Filament is stopped, and starts no more at login or after a crash. filament start runs it by hand.\nIts LaunchDaemon (${daemon}) still starts Filament at boot: sudo launchctl bootout system/${LABEL}; sudo rm ${shWord(daemon)} removes it.`,
    );
    const again = await m.run(["service", "uninstall"]);
    assert.equal(again.out, `No Filament service is installed here: there is no ${agent}.`);
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: ON_NODE, out: () => {} }), false, "no LaunchAgent: filament start runs Filament itself");
  });

  test("install whose Filament ends as it starts: stopped, booted out and disabled — no start again and again —, its plist kept and its log said; filament start then runs Filament itself", async () => {
    m.set({ crashes: true });
    const r = await m.run(["service", "install"]);
    assert.equal(r.code, EXIT.failed, `${r.out}\n${r.err}`);
    assert.deepEqual(m.calls(), [PRINT_GUI, ...BOOTOUTS, LAUNCHCTL("enable", `gui/501/${LABEL}`), LAUNCHCTL("bootstrap", "gui/501", agent), ...BOOTOUTS, LAUNCHCTL("disable", `gui/501/${LABEL}`)]);
    assert.equal(m.read().disabled, true);
    assert.equal(m.read().loaded, null);
    assert.ok(await m.ended(), "its runner ended");
    assert.ok(existsSync(agent));
    assert.ok(
      r.err.startsWith(`filament service: launchd started Filament, and it ended as it started — so it is stopped and disabled, and nothing starts it again and again; its plist stays (${agent}). Once its cause is fixed, filament service install starts it again.\nIts log's last lines (${serviceFiles(m.data).log}):\n`),
      r.err,
    );
    assert.match(r.err, /Filament failed to start: the port is taken/);
    assert.equal(await startUnit({ dataDir: m.data, flags: {}, runtime: ON_NODE, out: () => {} }), false, "a disabled LaunchAgent: filament start runs Filament itself, its errors in sight");
  });

  test("refused in words: no launchctl, the Filament app's command line, another machine", async () => {
    process.env.PATH = m.home;
    const bare = await m.run(["service", "install"]);
    assert.equal(bare.code, EXIT.failed);
    assert.equal(bare.err, "filament service: There is no launchctl here (macOS's own, in /bin) to load Filament's LaunchAgent with.");
    process.env.PATH = m.bin;
    assert.equal((await m.run(["service", "install", "--machine", "srv"])).code, EXIT.usage);
    assert.match((await m.run(["service", "status"], { runtime: IN_THE_APP })).err, /The Filament app runs Filament on this Mac, and starts it at logon/);
    assert.deepEqual(m.calls(), [], "launchd is not asked");
    assert.ok(!existsSync(agent));
  });
});

test("the unit's words as systemd reads them: quoted where a space is, % and $ doubled — and read back whole", () => {
  const unit = unitText({ argv: ["/opt/my filament/bin/filament"], nodeBin: "/opt/my filament/node/bin", dataDir: "/srv/100%/$HOME", port: 20555 });
  const exec = /^ExecStart=(.*)$/m.exec(unit)?.[1] || "";
  assert.equal(exec, '"/opt/my filament/bin/filament" start --data-dir /srv/100%%/$$HOME --port 20555');
  assert.deepEqual(unitWords(exec), ["/opt/my filament/bin/filament", "start", "--data-dir", "/srv/100%/$HOME", "--port", "20555"]);
  assert.match(unit, /^Environment="PATH=[^"\n]*:\/opt\/my filament\/node\/bin:/m);
});

// (fails before: yes — a line break in a path ended the unit's line there, and the rest of the path was a line of the
// unit's own: `ExecStartPre=` of whoever named the folder; the task's XML and a plist took it, and a NUL, as they came)
test("a path a service's file cannot hold — a line break, a NUL, another control character — is refused in words, never written; a tab is held", () => {
  const unit = (/** @type {Partial<Parameters<typeof unitText>[0]>} */ o) => unitText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: "/srv/data", ...o });
  const plist = (/** @type {Partial<Parameters<typeof plistText>[0]>} */ o) => plistText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: "/srv/data", ...o });
  const task = (/** @type {Partial<Parameters<typeof taskXml>[0]>} */ o) => taskXml({ argv: ["C:\\filament\\node\\node.exe", "C:\\filament\\bin\\filament.js"], dataDir: "D:\\data", user: "HOST\\ada", ...o });
  const refused = { code: EXIT.usage, message: /cannot hold .*: it holds a control character \(a line break, say\)/ };
  assert.throws(() => unit({ dataDir: "/srv/data\nExecStartPre=/bin/sh -c id" }), refused);
  for (const bad of ["/srv/a\rb", "/srv/a\0b", "/srv/a\x1bb"]) {
    assert.throws(() => unit({ dataDir: bad }), refused, JSON.stringify(bad));
    assert.throws(() => plist({ dataDir: bad }), refused, JSON.stringify(bad));
    assert.throws(() => task({ dataDir: bad }), refused, JSON.stringify(bad));
  }
  assert.throws(() => unit({ argv: ["/opt/fil\nament/bin/filament"] }), refused, "where Filament is");
  assert.throws(() => plist({ user: "ada\n<key>Evil</key>" }), refused, "the user a LaunchDaemon runs as");
  assert.throws(() => task({ argv: ["C:\\f\r\n\\node.exe", "f.js"] }), refused);
  assert.deepEqual(unitWords(/^ExecStart=(.*)$/m.exec(unit({ dataDir: "/srv/a\tb" }))?.[1] || ""), ["/opt/filament/bin/filament", "start", "--data-dir", "/srv/a\tb"]);
  assert.deepEqual(plistArgs(plist({ dataDir: "/srv/a\tb" })).slice(-3), ["/srv/a\tb", "service", "run"]);
});

// (fails before: yes — an entry of this shell's PATH that held a line break went into the unit's Environment= line whole:
// the rest of it was a line of the unit's own)
test("the unit's PATH leaves out an entry this shell's PATH or the manager's holds with a control character: noise, never refused", () => {
  const was = process.env.PATH;
  process.env.PATH = ["/opt/tools/bin", "/opt/noise\nExecStartPre=/bin/sh -c id", "/opt/bell\x07"].join(delimiter);
  try {
    const text = unitText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: "/srv/data", env: { HOME: "/home/ada", PATH: "/usr/bin:/snap/x\r:/snap/bin" } });
    assert.doesNotMatch(text, /^ExecStartPre=/m, text);
    const path = /^Environment=(.*PATH=.*)$/m.exec(text)?.[1] || "";
    assert.deepEqual(unitWords(path)[0].slice("PATH=".length).split(":").slice(0, 4), [join("/home/ada", ".local", "bin"), "/opt/filament/node/bin", "/opt/tools/bin", "/usr/bin"]);
    assert.doesNotMatch(path, /noise|bell|\/snap\/x/);
    assert.match(plistText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: "/srv/data" }), /<key>PATH<\/key>\n {4}<string>[^<\n]*\/opt\/tools\/bin:[^<\n]*<\/string>/);
  } finally {
    process.env.PATH = was;
  }
});

// (fails before: yes — systemd killed Filament 60 s into its stop and launchd 90 s in, where its stop may take 85 s, or
// 125 s on Windows (core/stop-limits.js): what it was ending then lived on, cut)
test("each service gives Filament's stop its longest, and more, before it kills what is left: systemd's TimeoutStopSec, launchd's ExitTimeOut", () => {
  const unit = unitText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: "/srv/data" });
  const stopSec = Number(/^TimeoutStopSec=(\d+)$/m.exec(unit)?.[1]);
  assert.ok(stopSec * 1000 > STOP_WAIT_MS, unit);
  const exit = Number(/<key>ExitTimeOut<\/key>\n {2}<integer>(\d+)<\/integer>/.exec(plistText({ argv: ["/opt/filament/bin/filament"], nodeBin: "/opt/filament/node/bin", dataDir: "/srv/data" }))?.[1]);
  assert.ok(exit >= stopSec, `launchd's ExitTimeOut ${exit} s, systemd's ${stopSec} s`);
});

test("what the unit runs: the installed Filament by its stable path (current), known by its layout wherever XDG_DATA_HOME put it; a server build elsewhere, its own launcher; a checkout, its Node and bin/filament.js", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-service-roots-"));
  const was = process.env.XDG_DATA_HOME;
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  try {
    /** A server build's folder, as dist-server.mjs makes it. @param {string} root */
    const build = (root) => {
      mkdirSync(join(root, "bin"), { recursive: true });
      writeFileSync(join(root, "build-info.json"), JSON.stringify({ kind: "server", version: "0.9.6" }));
      writeFileSync(join(root, "bin", "filament"), "#!/bin/sh\n");
      return root;
    };
    // Installed with an XDG_DATA_HOME of that shell's alone: neither this shell nor systemd's manager names its folder,
    // and filament update finds it all the same, by current beside it.
    process.env.XDG_DATA_HOME = join(dir, "shell-share");
    const base = join(dir, "once", "filament");
    const installed = build(join(base, "0.9.6"));
    symlinkSync(WIN ? installed : "0.9.6", join(base, "current"), "junction");
    assert.deepEqual(launcherOf(installed), {
      argv: [join(base, "current", "bin", "filament")],
      nodeBin: join(base, "current", "node", "bin"),
      words: `the installed Filament, by its stable path (${join(base, "current")}): an update points it at the new version, which starts at the next restart`,
    });
    // A version's folder current does not point at is run where it is: a restart would run the other one.
    const kept = build(join(base, "0.9.5"));
    assert.deepEqual(launcherOf(kept).argv, [join(kept, "bin", "filament")]);
    const elsewhere = build(join(dir, "opt", "filament"));
    assert.deepEqual(launcherOf(elsewhere).argv, [join(elsewhere, "bin", "filament")]);
    assert.match(launcherOf(elsewhere).words, /install\.sh did not install it, so an update does not reach it/);
    const checkout = join(dir, "checkout");
    mkdirSync(join(checkout, ".git"), { recursive: true });
    assert.deepEqual(launcherOf(checkout, { runtime: ON_NODE }).argv, [ON_NODE.execPath, join(checkout, "bin", "filament.js")]);
    assert.match(launcherOf(checkout, { runtime: ON_NODE }).words, /^this checkout, with this Node/);
  } finally {
    if (platform) Object.defineProperty(process, "platform", platform);
    if (was === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = was;
    await removeDirs(dir);
  }
});

test("what a Windows host's task runs: the build's own Node and bin\\filament.js by current (install.ps1's), never filament.cmd; after an update, by current all the same; a build elsewhere, where it is", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-service-roots-win-"));
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  try {
    /** A win32-x64 server build's folder, as dist-server.mjs lays one out. @param {string} root */
    const build = (root) => {
      mkdirSync(join(root, "bin"), { recursive: true });
      mkdirSync(join(root, "node"), { recursive: true });
      writeFileSync(join(root, "build-info.json"), JSON.stringify({ kind: "server", version: "0.9.6", target: "win32-x64" }));
      writeFileSync(join(root, "node", "node.exe"), "");
      writeFileSync(join(root, "bin", "filament.js"), "");
      writeFileSync(join(root, "bin", "filament.cmd"), "");
      return root;
    };
    const base = join(dir, "filament");
    const installed = build(join(base, "0.9.6"));
    symlinkSync(WIN ? installed : "0.9.6", join(base, "current"), "junction");
    const current = join(base, "current");
    assert.deepEqual(launcherOf(installed), {
      argv: [join(current, "node", "node.exe"), join(current, "bin", "filament.js")],
      nodeBin: join(current, "node"),
      words: `the installed Filament, by its stable path (${current}): an update points it at the new version, which starts at the next restart`,
    });
    // An update pointed current at another version: the runner that runs the one before starts the new one by current.
    const next = build(join(base, "0.9.7"));
    if (WIN) rmdirSync(current);
    else unlinkSync(current);
    symlinkSync(WIN ? next : "0.9.7", current, "junction");
    assert.deepEqual(launcherOf(installed).argv, [join(installed, "node", "node.exe"), join(installed, "bin", "filament.js")], "a version current does not lead to is run where it is");
    assert.deepEqual(launcherOf(installed, { moved: true }).argv, [join(current, "node", "node.exe"), join(current, "bin", "filament.js")]);
    const elsewhere = build(join(dir, "opt", "filament"));
    assert.match(launcherOf(elsewhere).words, /install\.ps1 did not install it, so an update does not reach it/);
  } finally {
    if (platform) Object.defineProperty(process, "platform", platform);
    await removeDirs(dir);
  }
});

test("Settings › About: systemd starts Filament again after a stop, as the app does, a Windows host's scheduled task and a Mac's launchd — its row restarts", () => {
  assert.deepEqual(restartWords("systemd"), { label: "Restart Filament", button: "Restart Filament", desc: "Filament stops and systemd starts it again, in a few seconds. Refused while a turn runs, so nothing is cut." });
  assert.equal(restartWords("service").desc, "Filament stops and its scheduled task starts it again, in a few seconds. Refused while a turn runs, so nothing is cut.");
  assert.equal(restartWords("service", "Windows 11 Pro").desc, "Filament stops and its scheduled task starts it again, in a few seconds. Refused while a turn runs, so nothing is cut.");
  assert.equal(restartWords("service", "macOS 15.1").desc, "Filament stops and launchd starts it again, in a few seconds. Refused while a turn runs, so nothing is cut.");
  assert.equal(restartWords("desktop").desc, "Filament stops and the Filament app starts it again, in a few seconds. Refused while a turn runs, so nothing is cut.");
  assert.equal(restartWords("plugin").desc, "Filament stops and your JetBrains IDE's Filament plugin starts it again, in a few seconds. Refused while a turn runs, so nothing is cut.");
  assert.equal(restartWords(null).label, "Stop Filament");
});

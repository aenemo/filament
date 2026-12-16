// @ts-check
// `filament service` (the remote plan's sv-service): Filament for servers run by systemd's user manager — a unit in the
// user's own folder, no root —, started at boot where lingering is on, and started again 3 s after it ends by itself:
// a crash, or a stop that asks to be restarted (Settings › About's Restart). `filament stop` and `filament restart`
// go through systemctl while it runs Filament, so systemd never starts again what was stopped; with its unit installed,
// `filament start` (and `filament restart`, nothing running) starts it through systemctl too. On a Windows host
// (s3f4) Task Scheduler's task does it instead: at boot with no one logged in, its runner starting Filament again as
// systemd does (service-task.js), stop and restart through the runner's stop file. On a Mac host (s3e3) launchd runs the
// same runner, from the user's LaunchAgent (com.filamentdev.server): as they log in, or at boot with no one logged in
// once its LaunchDaemon is installed (one sudo line, said); stopped, the runner stays parked, so start, stop and
// restart go through its stop file alone, the LaunchDaemon's too, with no root.
import { removeFileSync } from "../files/remove-tree.js";
import { spawn } from "node:child_process";
import { accessSync, closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir, userInfo } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { isCheckout, portOption } from "../services/config/store.js";
import { CliError, EXIT, clientAt, connect, whereFilament } from "./client.js";
import { MADE_SLACK_MS, holderOf, listeningUrl, writeWhole } from "./listening.js";
import { TASKKILL_MS } from "../adapters/tools/kill-tree.js";
import { endTrees } from "../adapters/tools/proc-tree.js";
import { ownerHeaders } from "../services/owner.js";
import { pause } from "./flows.js";
import { RUNTIME } from "../core/runtime.js";
import { STOP_WAIT_MS } from "../core/stop-limits.js";
import { AGAIN_MS, CONTROL, SUPERVISOR as TASK_SUPERVISOR, TASK, argWord, askStop, fitFor, logTail, readTaskXml, runRunner, runnerAt, runnerOf, serviceFiles, taskOf, taskXml, unaskStop, writeTaskXml } from "./service-task.js";

/** launchd's label for Filament's job on a Mac: its LaunchAgent's, and its LaunchDaemon's. */
export const LABEL = "com.filamentdev.server";

/** The unit's name, as `systemctl --user … filament` names it. */
export const UNIT = "filament";

/** Filament's own folder: a server build's (its build-info.json says so), a checkout, or the app's. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * How long systemd lets a stop take before it kills what is left, and launchd its runner's: Filament's stop at its
 * longest, with room to spare (core/stop-limits.js STOP_WAIT_MS), and 10 s more — a kill sooner cuts what its stop was
 * ending.
 */
const STOP_SEC = Math.ceil(STOP_WAIT_MS / 1000) + 10;
/** launchd's: its runner's end after Filament's, with room. */
const EXIT_SEC = STOP_SEC + 30;

/** The folders a PATH holds at least: systemd's own for a user's service. */
const SYSTEM_PATH = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"];

/** Homebrew's folders on a Mac with Apple silicon, which launchd's own PATH leaves out: where coding agents often are. */
const HOMEBREW_PATH = "/opt/homebrew/bin:/opt/homebrew/sbin";

/**
 * How a systemd tool runs: Node's spawn — a test runs its stand-ins through its own, where the OS runs no script by its
 * name —, and the system's own folders it is looked for in after the PATH (`system`; Windows' `windows`, where
 * schtasks is): a PATH cut short — cron's, sudo's, a script's — leaves out where systemctl is. `stopMs`: how long a
 * Filament asked to stop is waited for to end — as long as its stop can take (core/stop-limits.js STOP_WAIT_MS). `upMs`: how long one
 * systemd started is waited for to answer — the minute its words say. `againMs`: how long the Windows task's runner
 * waits to start Filament again (systemd's RestartSec). `platform`: the platform whose service runs Filament, where it
 * is not this one's — filament update's tests play Linux's systemd on Windows, whose links stay Windows' own. `uid`:
 * the user's id, which a Mac's launchd domains are named by. `daemons`: where a Mac keeps its LaunchDaemons.
 */
export const tools = {
  spawn,
  system: SYSTEM_PATH,
  windows: [join(process.env.SystemRoot || "C:\\Windows", "System32")],
  stopMs: STOP_WAIT_MS,
  upMs: 60_000,
  againMs: AGAIN_MS,
  platform: /** @type {NodeJS.Platform | ""} */ (""),
  uid: () => (typeof process.getuid === "function" ? process.getuid() : 0),
  daemons: "/Library/LaunchDaemons",
};

/** The platform whose service runs Filament here (read at each call: a test plays another). */
const platform = () => tools.platform || process.platform;

/** Whether this is a Windows host, whose service is Task Scheduler's task. */
export const onWindows = () => platform() === "win32";

/** Whether this is a Mac host, whose service is launchd's LaunchAgent. */
export const onMac = () => platform() === "darwin";

/** Whether the runner (service-task.js) runs Filament here, as Windows' task and a Mac's launchd run it, not systemd. */
const byRunner = () => onWindows() || onMac();

/** What Filament's state says started it where its service runs it here: systemd, or the runner of Windows' task or a Mac's launchd. */
export const serviceSupervisor = () => (byRunner() ? TASK_SUPERVISOR : "systemd");

/** Where its service runs Filament, in words: "under systemd", under the Windows task, or under launchd. */
const underWords = () => (onWindows() ? "under its scheduled task" : onMac() ? "under launchd" : "under systemd");

/** What starts Filament where its service runs it, named: systemd, Windows' scheduled task, or launchd. */
const serviceWho = () => (onWindows() ? "Filament's scheduled task" : onMac() ? "launchd" : "systemd");

/** What the service is installed as, named: systemd's unit, Windows' task, or the Mac's LaunchAgent. */
const serviceKind = () => (onWindows() ? "task" : onMac() ? "LaunchAgent" : "unit");

/** What started a Filament its service does not run, as its state says (`supervisor`), named: hand where nothing says. @param {unknown} supervisor */
const startedBy = (supervisor) => (supervisor === "plugin" ? "the JetBrains plugin" : typeof supervisor === "string" && supervisor ? supervisor : "hand");

/** The user's home folder, as HOME says. */
const home = () => process.env.HOME || homedir();

/** A tool's first line of words. @param {string} s */
const firstLine = (s) => String(s || "").trim().split("\n")[0].trim();

/** A folder's path to compare by: its real one, links followed; null where there is none. @param {string} p */
const realOf = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

/**
 * A program on the PATH, as a shell finds it, then in the system's own folders: the first folder's that holds it,
 * runnable; null where none does.
 * @param {string} name
 */
export function onPath(name) {
  for (const dir of [...String(process.env.PATH || "").split(delimiter), ...(onWindows() ? tools.windows : tools.system)]) {
    if (!dir) continue;
    const file = join(dir, name);
    try {
      if (!statSync(file).isFile()) continue;
      accessSync(file, constants.X_OK);
      return file;
    } catch {}
  }
  return null;
}

/**
 * A systemd tool run to its end: its exit code and what it said. One not on the PATH is code 127, as a shell says.
 * @param {string} name @param {string[]} args @param {AbortSignal} [signal]
 * @returns {Promise<{ code: number, out: string, err: string }>}
 */
export function runTool(name, args, signal) {
  const file = onPath(name);
  if (!file) return Promise.resolve({ code: 127, out: "", err: `${name}: not found` });
  return new Promise((res, rej) => {
    let out = "";
    let err = "";
    const child = tools.spawn(file, args, { stdio: ["ignore", "pipe", "pipe"], signal, windowsHide: true });
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", (e) => (e?.name === "AbortError" ? rej(new CliError("Stopped.", EXIT.interrupted)) : res({ code: 127, out, err: e.message })));
    child.on("close", (code) => res({ code: code ?? 1, out: out.trim(), err: err.trim() }));
  });
}

/**
 * `systemctl --user <args>`: its answer, or a CliError in its own words where it fails.
 * @param {string[]} args @param {AbortSignal} [signal]
 */
async function systemctl(args, signal) {
  const done = await runTool("systemctl", ["--user", ...args], signal);
  if (done.code !== 0) throw new CliError(`systemctl --user ${args.join(" ")} failed: ${firstLine(done.err || done.out) || `exit ${done.code}`}`, EXIT.failed);
  return done;
}

/**
 * systemd's user manager, where it answers here: its environment (`systemctl --user show-environment`), which the unit's
 * folder is found by. Refused in words elsewhere: another system than Linux (Windows and a Mac have services of their
 * own), the Filament app's own command line, no systemctl, and a manager that does not answer — WSL without systemd, a
 * container, a login with no user session.
 * @param {import("./commands.js").Run} r
 * @returns {Promise<Record<string, string>>}
 */
async function manager(r) {
  if (r.flags.machine || r.flags.url) throw new CliError("service runs on the machine Filament runs on: run it there (ssh <machine> filament service …)", EXIT.usage);
  if (platform() !== "linux") throw new CliError("systemd runs Filament on a Linux server: here, run `filament start` under a supervisor of your own.", EXIT.failed);
  if (r.runtime.electron) throw new CliError("The Filament app runs Filament on this computer, and starts it again itself: a systemd service runs Filament for servers, which install.sh installs.", EXIT.failed);
  if (!onPath("systemctl")) throw new CliError("There is no systemctl here, so no systemd to run Filament: run `filament start` under a supervisor of your own (a container's restart policy, tmux).", EXIT.failed);
  const env = await runTool("systemctl", ["--user", "show-environment"], r.signal);
  if (env.code !== 0)
    throw new CliError(
      `systemd's user manager does not answer here (systemctl --user: ${firstLine(env.err || env.out) || `exit ${env.code}`}) — WSL without systemd, a container, or a login with no user session has none. On WSL, [boot] systemd=true in /etc/wsl.conf and \`wsl --shutdown\` turn it on; elsewhere run \`filament start\` under a supervisor of your own.`,
      EXIT.failed,
    );
  return varsOf(env.out);
}

/**
 * Task Scheduler, where it runs Filament's service on a Windows host: refused in words for another machine, the
 * Filament app's own command line (the app starts its Filament at logon), and a Windows with no schtasks.
 * @param {import("./commands.js").Run} r
 */
function scheduler(r) {
  if (r.flags.machine || r.flags.url) throw new CliError("service runs on the machine Filament runs on: run it there (ssh <machine> filament service …)", EXIT.usage);
  if (r.runtime.electron) throw new CliError("The Filament app runs Filament on this computer, and starts it at logon (Start at logon, in its tray's menu): a service runs Filament for Windows hosts, which install.ps1 installs.", EXIT.failed);
  if (!onPath("schtasks.exe")) throw new CliError("There is no schtasks.exe here (Windows' own, in System32) to register Filament's task with.", EXIT.failed);
}

/** `schtasks <args>`: its answer, or a CliError in its own words where it fails. @param {string[]} args @param {AbortSignal} [signal] @param {string} [more] */
async function schtasks(args, signal, more = "") {
  const done = await runTool("schtasks.exe", args, signal);
  if (done.code !== 0) throw new CliError(`schtasks ${args.join(" ")} failed: ${(firstLine(done.err || done.out) || `exit ${done.code}`).replace(/\.$/, "")}${more || "."}`, EXIT.failed);
  return done;
}

/** The task as Task Scheduler has it registered: what it runs, the data folder and whether it is enabled; null where none is. @param {AbortSignal} [signal] */
async function taskNow(signal) {
  const q = await runTool("schtasks.exe", ["/Query", "/TN", TASK, "/XML"], signal);
  return q.code === 0 ? taskOf(q.out) : null;
}

/**
 * launchd, where it runs Filament's service on a Mac host: refused in words for another machine, the Filament app's own
 * command line (the app starts its Filament at logon), and a Mac with no launchctl.
 * @param {import("./commands.js").Run} r
 */
function launchdHere(r) {
  if (r.flags.machine || r.flags.url) throw new CliError("service runs on the machine Filament runs on: run it there (ssh <machine> filament service …)", EXIT.usage);
  if (r.runtime.electron) throw new CliError("The Filament app runs Filament on this Mac, and starts it at logon (Start at logon, in its tray's menu): a service runs Filament for servers, which install.sh installs.", EXIT.failed);
  if (!onPath("launchctl")) throw new CliError("There is no launchctl here (macOS's own, in /bin) to load Filament's LaunchAgent with.", EXIT.failed);
}

/** `launchctl <args>`: its answer, or a CliError in its own words where it fails. @param {string[]} args @param {AbortSignal} [signal] */
async function launchctl(args, signal) {
  const done = await runTool("launchctl", args, signal);
  if (done.code !== 0) throw new CliError(`launchctl ${args.join(" ")} failed: ${firstLine(done.err || done.out) || `exit ${done.code}`}`, EXIT.failed);
  return done;
}

/** The LaunchAgent's plist: the user's own, which launchd loads as they log in. */
export const agentFile = () => join(home(), "Library", "LaunchAgents", `${LABEL}.plist`);

/** The LaunchDaemon's plist, which sudo installs: launchd loads it at boot, and runs the runner as the user. */
export const daemonFile = () => join(tools.daemons, `${LABEL}.plist`);

/**
 * The launchd domain the LaunchAgent loads in: the user's login session's (gui/<uid>) while they are logged in at the
 * Mac, else their own (user/<uid>) — over SSH with no one logged in at it.
 * @param {AbortSignal} [signal]
 */
async function domainOf(signal) {
  const uid = tools.uid();
  return (await runTool("launchctl", ["print", `gui/${uid}`], signal)).code === 0 ? `gui/${uid}` : `user/${uid}`;
}

/** Whether launchd keeps Filament's job disabled in `dom` (launchctl disable): one it loads no more. @param {string} dom @param {AbortSignal} [signal] */
async function disabledIn(dom, signal) {
  const p = await runTool("launchctl", ["print-disabled", dom], signal);
  return p.code === 0 && new RegExp(`"${LABEL.replace(/\./g, "\\.")}" => (?:true|disabled)`).test(p.out);
}

/** The user's two domains, with Filament's job named in each: the job is booted out of both. */
const agentTargets = () => [`gui/${tools.uid()}/${LABEL}`, `user/${tools.uid()}/${LABEL}`];

/**
 * The LaunchAgent loaded in `dom` as its plist is now: what launchd had loaded, in either of the user's domains, booted
 * out first — its runner ends with it, its Filament asked to end and waited for —, then enabled and bootstrapped, which
 * starts its runner (RunAtLoad). A runner that runs on is the LaunchDaemon's, which sudo alone boots out: it goes on,
 * its stop taken back. → whether the LaunchAgent was loaded.
 * @param {string} dom @param {string} dataDir @param {AbortSignal} [signal]
 */
async function loadAgent(dom, dataDir, signal) {
  for (const t of agentTargets()) await runTool("launchctl", ["bootout", t], signal);
  // A parked runner ends at once: one that still runs a few seconds on, parked, is not the LaunchAgent's.
  for (const from = Date.now(); (await runnerOf(dataDir)) && Date.now() - from < tools.stopMs; await pause(100, signal)) {
    if (Date.now() - from > 3000 && (await runnerOf(dataDir))?.parked) break;
  }
  if (await runnerOf(dataDir)) return (unaskStop(dataDir), false);
  await launchctl(["enable", `${dom}/${LABEL}`], signal);
  await launchctl(["bootstrap", dom, agentFile()], signal);
  return true;
}

/** Text as a plist's string: refused where it holds a control character (service-task.js `fitFor`). @param {string} s */
const plistString = (s) => `<string>${fitFor(s, "launchd's plist").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</string>`;

/**
 * The LaunchAgent's plist, or with `user` the LaunchDaemon's, which runs as them at boot: launchd runs the runner —
 * `filament service run` on the data folder, with the port where one was given — as it loads it, and again where it
 * ends in failure; never after it ends as asked (another runner runs the data folder already: the LaunchAgent's at a
 * login, where the LaunchDaemon's runs). Its PATH is the unit's on Linux, with Homebrew's; its own output goes to
 * runner.log, Filament's to server.log (the runner's). A stop's SIGTERM gives Filament its stop's limit, and a little
 * more, to end.
 * @param {{ argv: string[], nodeBin: string, dataDir: string, port?: number | null, user?: string }} o
 */
export function plistText({ argv, nodeBin, dataDir, port = null, user = "" }) {
  const args = [...argv, "--data-dir", dataDir, "service", "run", ...(port != null ? ["--port", String(port)] : [])];
  const h = home();
  const log = serviceFiles(dataDir).runnerLog;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    `<!-- Filament, run by launchd${user ? " at boot" : ""}: written by filament service install, removed by filament service uninstall. -->`,
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  ${plistString(LABEL)}`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...args.map((a) => `    ${plistString(a)}`),
    "  </array>",
    ...(user ? ["  <key>UserName</key>", `  ${plistString(user)}`, "  <key>GroupName</key>", "  <string>staff</string>", "  <key>InitGroups</key>", "  <true/>"] : []),
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    "    <key>HOME</key>",
    `    ${plistString(h)}`,
    "    <key>PATH</key>",
    `    ${plistString(pathFor(nodeBin, { HOME: h, PATH: HOMEBREW_PATH }))}`,
    "  </dict>",
    "  <key>WorkingDirectory</key>",
    `  ${plistString(h)}`,
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <dict>",
    "    <key>SuccessfulExit</key>",
    "    <false/>",
    "  </dict>",
    "  <key>ProcessType</key>",
    "  <string>Standard</string>",
    "  <key>ExitTimeOut</key>",
    `  <integer>${EXIT_SEC}</integer>`,
    "  <key>StandardOutPath</key>",
    `  ${plistString(log)}`,
    "  <key>StandardErrorPath</key>",
    `  ${plistString(log)}`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/** The words a plist's ProgramArguments holds; [] where it holds none. @param {string | null} text */
export function plistArgs(text) {
  const array = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(String(text || ""))?.[1] || "";
  return [...array.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
}

/** The data folder a plist's ProgramArguments names; null where it names none. @param {string | null} text */
const plistDataDir = (text) => {
  const words = plistArgs(text);
  const i = words.indexOf("--data-dir");
  return i >= 0 && words[i + 1] ? words[i + 1] : null;
};

/** A word as a POSIX shell reads it back: in single quotes where it holds anything but a path's plain characters. @param {string} s */
const shWord = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);

/** The one sudo line that installs the LaunchDaemon written beside the data folder's runner, as launchd takes it (root's, 644), and loads it in place of one there. @param {string} copy */
const daemonLine = (copy) => `sudo launchctl bootout system/${LABEL} 2>/dev/null; sudo install -m 644 -o root -g wheel ${shWord(copy)} ${shWord(daemonFile())} && sudo launchctl bootstrap system ${shWord(daemonFile())}`;

/** A file's text; null where it cannot be read. @param {string} file */
const textOf = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** When a file was last written; 0 where there is none. @param {string} file */
const writtenAt = (file) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/** The user the task runs as: DOMAIN\name, as Windows says the one logged in here. */
const taskUser = () => {
  let name = process.env.USERNAME || "";
  try {
    name = userInfo().username || name;
  } catch {}
  return process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${name}` : name;
};

/** The variables `systemctl --user show-environment` says, one NAME=value a line. @param {string} out */
const varsOf = (out) => {
  /** @type {Record<string, string>} */
  const vars = {};
  for (const line of out.split("\n")) {
    const eq = line.indexOf("=");
    if (eq > 0) vars[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return vars;
};

/**
 * Where the unit goes: the user's systemd folder, as the manager reads it — under its XDG_CONFIG_HOME where it has one,
 * else its HOME's .config.
 * @param {Record<string, string>} env  the manager's environment
 */
export const unitFile = (env) => join(env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(env.HOME || home(), ".config"), "systemd", "user", `${UNIT}.service`);

/**
 * What the unit runs, its words, and the folder its Node is in. The installed Filament by its stable path — `current`,
 * which an update points at its new version, so a restart runs that — where this is one install.sh installed, known by
 * its layout as filament update knows it (update.js `installOf`): `current` beside its version's folder, pointing at it,
 * wherever XDG_DATA_HOME put it; else this server build's own launcher, where it is; else this Node with this Filament's
 * bin/filament.js (a checkout: its code as it stands). On a Windows host the task runs Node itself, the build's
 * node\node.exe with its bin\filament.js (install.ps1's, by `current`), never filament.cmd: no console is opened for it.
 * `moved`: current may point at another server build of its versions — an update's, which the task's runner starts
 * next. `runtime`: the one this Filament runs on, whose Node runs a checkout.
 * @param {string} [root]  Filament's own folder @param {{ moved?: boolean, runtime?: import("../core/runtime.js").Runtime }} [o]
 * @returns {{ argv: string[], nodeBin: string, words: string }}
 */
export function launcherOf(root = ROOT, { moved = false, runtime = RUNTIME } = {}) {
  const win = onWindows();
  /** The build's command line in the folder `at`: its launcher, or on Windows its Node and filament.js. @param {string} at */
  const argvAt = (at) => (win ? [join(at, "node", "node.exe"), join(at, "bin", "filament.js")] : [join(at, "bin", "filament")]);
  /** @param {string} at */
  const nodeBinAt = (at) => (win ? join(at, "node") : join(at, "node", "bin"));
  const own = argvAt(root)[0];
  let server = false;
  try {
    server = JSON.parse(readFileSync(join(root, "build-info.json"), "utf8"))?.kind === "server" && existsSync(own);
  } catch {}
  if (server) {
    const base = dirname(resolve(root));
    const current = join(base, "current");
    const here = realOf(root);
    const at = realOf(current);
    if (here && at && (at === here || (moved && dirname(at) === realOf(base))) && existsSync(argvAt(current)[0]))
      return { argv: argvAt(current), nodeBin: nodeBinAt(current), words: `the installed Filament, by its stable path (${current}): an update points it at the new version, which starts at the next restart` };
    return { argv: argvAt(root), nodeBin: nodeBinAt(root), words: `this Filament's launcher, where it is (${own}): ${win ? "install.ps1" : "install.sh"} did not install it, so an update does not reach it` };
  }
  const node = runtime.execPath;
  return {
    argv: [node, join(root, "bin", "filament.js")],
    nodeBin: dirname(node),
    words: isCheckout(root) ? `this checkout, with this Node (${node}): its code as it stands — git pull, then filament restart, updates it` : `this Filament, with this Node (${node})`,
  };
}

/**
 * A word of a unit's line in quotes, where it holds a space, a quote, a backslash or a semicolon; refused where it holds
 * a control character, which no quote keeps on its line (service-task.js `fitFor`). @param {string} s
 */
const quoted = (s) => (fitFor(s, "systemd's unit"), !s || /[\s"'\\;]/.test(s) ? `"${s.replace(/[\\"]/g, "\\$&")}"` : s);
/** A word of ExecStart as systemd reads it back: `%` (a specifier) and `$` (a variable) doubled. @param {string} w */
export const execWord = (w) => quoted(w.replace(/%/g, "%%").replace(/\$/g, "$$$$"));
/** An Environment= assignment as systemd reads it back: `%` doubled; `$` means nothing there. @param {string} w */
const envWord = (w) => quoted(w.replace(/%/g, "%%"));

/**
 * The words of a unit's line as systemd reads them: quoted or not, its escapes and doubled `%` and `$` taken back.
 * @param {string} line
 */
export function unitWords(line) {
  /** @type {string[]} */
  const words = [];
  let w = "";
  let quote = "";
  let any = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && i + 1 < line.length) {
      w += line[++i];
      any = true;
    } else if (quote ? c === quote : c === '"' || c === "'") {
      quote = quote ? "" : c;
      any = true;
    } else if (!quote && /\s/.test(c)) {
      if (any) words.push(w);
      w = "";
      any = false;
    } else {
      w += c;
      any = true;
      if ((c === "%" || c === "$") && line[i + 1] === c) i++;
    }
  }
  if (any) words.push(w);
  return words;
}

/**
 * The unit's PATH, which takes the place of the manager's: ~/.local/bin (where install.sh puts `filament`, and many a
 * tool its own) in the manager's HOME, the folder Filament's Node is in (an npm there installs coding agents that need
 * it), then this shell's PATH — what finds a coding agent here finds it there too —, the manager's own PATH (what its
 * environment.d adds, /snap/bin) and systemd's folders. An entry that holds a control character, which no unit's line
 * nor plist holds, is left out: a PATH's noise, never a folder the service needs.
 * @param {string} nodeBin @param {Record<string, string | undefined>} env  the manager's environment
 */
const pathFor = (nodeBin, env) =>
  [...new Set([join(env.HOME || home(), ".local", "bin"), nodeBin, ...String(process.env.PATH || "").split(delimiter), ...String(env.PATH || "").split(":"), ...SYSTEM_PATH].filter((d) => d && !CONTROL.test(d)))].join(":");

/**
 * The unit's text. It starts Filament with the data folder always — the manager's environment is not this shell's:
 * FILAMENT_DATA_DIR or XDG_CONFIG_HOME set here would not reach it — and the port where one was given.
 * @param {{ argv: string[], nodeBin: string, dataDir: string, port?: number | null, env?: Record<string, string | undefined> }} o  `env`: the manager's
 */
export function unitText({ argv, nodeBin, dataDir, port = null, env = {} }) {
  const exec = [...argv, "start", "--data-dir", dataDir, ...(port != null ? ["--port", String(port)] : [])];
  return [
    "# Filament, run by systemd's user manager: written by `filament service install`, removed by `filament service uninstall`.",
    "[Unit]",
    "Description=Filament",
    "",
    "[Service]",
    `ExecStart=${exec.map(execWord).join(" ")}`,
    "Environment=FILAMENT_SUPERVISOR=systemd",
    `Environment=${envWord(`PATH=${pathFor(nodeBin, env)}`)}`,
    "# Started again 3 s after it ends by itself - a crash, or a stop that asks for a restart (Settings › About's Restart);",
    "# never after a stop of systemctl's (filament stop).",
    "Restart=always",
    "RestartSec=3",
    "# SIGTERM to Filament alone: it ends what is in flight (up to 20 s), stops its agents and shells, then exits.",
    "KillMode=mixed",
    "KillSignal=SIGTERM",
    `TimeoutStopSec=${STOP_SEC}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

/** The ExecStart line of a unit's text, as written; "" where it has none. @param {string | null} text */
const execLine = (text) => /^ExecStart=(.*)$/m.exec(String(text || ""))?.[1] || "";

/** The data folder a unit's ExecStart names; null where it names none. @param {string | null} text */
const dataDirOf = (text) => {
  const words = unitWords(execLine(text));
  const i = words.indexOf("--data-dir");
  return i >= 0 && words[i + 1] ? words[i + 1] : null;
};

/** Whether systemd keeps the user's manager with no one logged in — what starts Filament at boot; null where loginctl cannot say. @param {string} user @param {AbortSignal} [signal] */
async function lingerOf(user, signal) {
  const l = await runTool("loginctl", ["show-user", user, "-p", "Linger"], signal);
  const m = l.code === 0 ? /^Linger=(yes|no)$/m.exec(l.out) : null;
  return m ? m[1] === "yes" : null;
}

/** Lingering, in words: on, it starts at boot; off or not read, how to turn it on. @param {boolean | null} on @param {string} user */
const lingerWords = (on, user) =>
  on
    ? `Lingering is on for ${user}: Filament starts at boot, with no one logged in.`
    : `${on === false ? `Lingering is off for ${user}` : `loginctl could not say whether lingering is on for ${user}`}: Filament starts as ${user} logs in, and stops as their last session ends (the last SSH session, or WSL's last window, closed), a turn that runs then with it. To start it at boot with no one logged in, run: loginctl enable-linger ${user} (some systems ask for sudo: sudo loginctl enable-linger ${user}).`;

/** Who the unit is for: the manager's user, as its environment says. @param {Record<string, string>} env */
const userOf = (env) => {
  if (env.USER) return env.USER;
  try {
    return userInfo().username;
  } catch {
    return process.env.USER || "";
  }
};

/** A path to compare by: on Windows, in any case. @param {string} p */
const pathKey = (p) => (onWindows() ? resolve(p).toLowerCase() : resolve(p));

/** The stop limit's line in a unit, and in a plist. */
const UNIT_STOP = /^(TimeoutStopSec=)(\d+)()$/m;
const PLIST_STOP = /(<key>ExitTimeOut<\/key>\s*<integer>)(\d+)(<\/integer>)/;

/**
 * A service file's stop limit, as `re` finds it, where it is below `want`: the limit it gives, and its text with `want`
 * in its place; null where it gives as much, or none Filament wrote. @param {string | null} text @param {RegExp} re @param {number} want
 */
const lowLimit = (text, re, want) => {
  const m = text === null ? null : re.exec(text);
  return m && Number(m[2]) < want ? { was: Number(m[2]), text: String(text).replace(re, `$1${want}$3`) } : null;
};

/** A file written whole: "" where it was, else why not. @param {string} file @param {string} text */
const wrote = (file, text) => {
  try {
    writeWhole(file, text);
    return "";
  } catch (/** @type {any} */ e) {
    return String(e?.message || e);
  }
};

/**
 * Filament's own service for `dataDir`, its stop limit brought up to this build's where it gives less: a unit or plist
 * an older install wrote, which `filament service install` alone writes — systemd kills a Filament 60 s into a stop
 * that may take 85 s. Only that line changes, and only where lower: the systemd unit's TimeoutStopSec, the user's own, which its manager
 * reads again at once; the LaunchAgent's ExitTimeOut, which launchd reads at its next load — a login, or `filament
 * service install`, which loads it again, as a runner that began before it was written runs the job loaded before —;
 * and the LaunchDaemon's copy beside the data folder, the one installed being root's: its sudo line is said. Windows'
 * task has no limit of its own. → what it did or could not, a line each; none where nothing was lower.
 * @param {string} dataDir @param {AbortSignal} [signal]
 * @returns {Promise<string[]>}
 */
export async function raiseStopLimit(dataDir, signal) {
  /** Whether a service file names this data folder. @param {string | null} dir */
  const ours = (dir) => !!dir && pathKey(dir) === pathKey(dataDir);
  if (onWindows()) return [];
  if (!onMac()) {
    // The manager's environment: systemd started this process with it.
    const file = unitFile(/** @type {Record<string, string>} */ (process.env));
    const text = textOf(file);
    const low = ours(dataDirOf(text)) ? lowLimit(text, UNIT_STOP, STOP_SEC) : null;
    if (!low) return [];
    const not = wrote(file, low.text);
    if (not) return [`Filament's unit (${file}) gives its stop ${low.was} s, less than it may take, and could not be written (${not}): filament service install writes it anew.`];
    const reload = await runTool("systemctl", ["--user", "daemon-reload"], signal).catch((/** @type {any} */ e) => ({ code: 1, out: "", err: String(e?.message || e) }));
    return [`Filament's unit (${file}) gave its stop ${low.was} s, less than it may take: it gives ${STOP_SEC} s ${reload.code === 0 ? "now" : `once systemd reads it again (systemctl --user daemon-reload: ${firstLine(reload.err || reload.out) || `exit ${reload.code}`})`}.`];
  }
  /** @type {string[]} */
  const said = [];
  const agent = agentFile();
  const text = textOf(agent);
  const low = ours(plistDataDir(text)) ? lowLimit(text, PLIST_STOP, EXIT_SEC) : null;
  const not = low ? wrote(agent, low.text) : "";
  if (low)
    said.push(
      not
        ? `Filament's LaunchAgent (${agent}) gives its stop ${low.was} s, less than it may take, and could not be written (${not}): filament service install writes it anew.`
        : `Filament's LaunchAgent (${agent}) gave its stop ${low.was} s, less than it may take: it gives ${EXIT_SEC} s from launchd's next load of it — the next login, or filament service install now.`,
    );
  const copy = serviceFiles(dataDir).daemon;
  const kept = lowLimit(textOf(copy), PLIST_STOP, EXIT_SEC);
  if (kept) wrote(copy, kept.text);
  const there = textOf(daemonFile());
  const installed = ours(plistDataDir(there)) ? lowLimit(there, PLIST_STOP, EXIT_SEC) : null;
  // The copy, brought up, is what its sudo line installs.
  const ready = textOf(copy) !== null && !lowLimit(textOf(copy), PLIST_STOP, EXIT_SEC);
  if (installed)
    said.push(`Its LaunchDaemon (${daemonFile()}) gives its stop ${installed.was} s, less than it may take, and is root's: ${ready ? `to give it ${EXIT_SEC} s, run: ${daemonLine(copy)}` : "filament service install writes its copy anew, and says the sudo line that installs it"}.`);
  return said;
}

/**
 * The Filament at `url`, where one answers: its /api/state, asked with `dataDir`'s owner key where its Filament listens there (services/owner.js); null
 * where none does. @param {string} url @param {string} dataDir
 */
async function stateAt(url, dataDir) {
  try {
    const res = await fetch(`${url}/api/state`, { headers: { "x-filament-ui": "1", ...ownerHeaders(dataDir, url) }, signal: AbortSignal.timeout(1500) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** A client of the Filament at `url`, with `dataDir`'s owner key where its Filament listens there, read at each call. @param {string} url @param {any} state @param {string} dataDir */
const ownClient = (url, state, dataDir) => clientAt(url, state, fetch, undefined, { headers: () => ownerHeaders(dataDir, url) });

/**
 * The service's Filament now: its pid, 0 where none runs, null where systemd cannot say — systemd's unit's main process,
 * or on Windows and a Mac the one the runner for `dataDir` runs (0 while it waits to start it again, or runs none).
 * @param {AbortSignal} [signal] @param {string} [dataDir]
 */
export const mainPid = async (signal, dataDir = "") => {
  if (byRunner()) return (await runnerOf(dataDir))?.server ?? 0;
  const p = await runTool("systemctl", ["--user", "show", UNIT, "-p", "MainPID", "--value"], signal);
  return p.code === 0 && /^\d+$/.test(p.out) ? Number(p.out) : null;
};

/**
 * The service's Filament and its state, as systemd's ActiveState says it: active, activating while it starts again
 * after one ended, failed once it ended too often, inactive once stopped; "" where systemd cannot say. On Windows and a
 * Mac: the runner runs one (active), waits to start it again (activating), or runs none (inactive) — a Mac's parked.
 * @param {AbortSignal} [signal] @param {string} [dataDir] @returns {Promise<{ pid: number, active: string }>}
 */
export async function serviceNow(signal, dataDir = "") {
  if (byRunner()) {
    const run = await runnerOf(dataDir);
    return { pid: run?.server || 0, active: runnerActive(run) };
  }
  if (!onPath("systemctl")) return { pid: 0, active: "" };
  const p = await runTool("systemctl", ["--user", "show", UNIT, "-p", "MainPID", "-p", "ActiveState"], signal);
  if (p.code !== 0) return { pid: 0, active: "" };
  const v = Object.fromEntries(p.out.split("\n").map((l) => /** @type {[string, string]} */ (l.trim().split("=", 2))));
  return { pid: Number(v.MainPID) || 0, active: String(v.ActiveState || "") };
}

/** What a runner's Filament is doing, as systemd's ActiveState says it: runs (active), waits to start again (activating), or none, or a Mac's parked (inactive). @param {import("./service-task.js").Runner | null} run */
const runnerActive = (run) => (!run ? "inactive" : run.server ? "active" : run.parked ? "inactive" : "activating");

/** Why a process runner.json names was not ended where nothing tells it from another given its pid since. */
const UNSURE_WHY = "nothing tells it from another process given its pid since (its row says neither its making nor when it was written, or the system's process table could not be read)";

/**
 * A process runner.json names, ended only where it is surely that one: never another's given its pid since, nor one
 * nothing tells from such — its pid alone is no proof. On Windows through its own handle, checked to have been made
 * before the row was written (proc-tree.js `endTrees`, with what it started under it), so no pid is read and then
 * ended once given to another; elsewhere, and where that type cannot run, once its making or the system's table read
 * now says it is (listening.js `holderOf`). → "" where it is ended or gone, else why not, in words.
 * @param {import("./service-task.js").Named} named
 * @returns {Promise<string>}
 */
async function endNamed(named) {
  const written = typeof named.startedAt === "number" && Number.isFinite(named.startedAt) && named.startedAt > 0 ? named.startedAt : 0;
  if (onWindows() && written) {
    const r = await endTrees([{ pid: named.pid, notAfter: written + MADE_SLACK_MS }], { waitMs: TASKKILL_MS });
    if (r.ran) return r.through || r.ended ? "" : r.why;
  }
  const who = await holderOf(named.pid, named, { fresh: true });
  if (who === "unsure") return UNSURE_WHY;
  if (who === "holder")
    try {
      process.kill(named.pid);
    } catch {}
  return "";
}

/** What a command says of the service's runner (`taskAct`'s words), each line once. @param {Pick<import("./commands.js").Run, "out">} r */
const sayOnce = (r) => {
  /** @type {Set<string>} */
  const heard = new Set();
  return (/** @type {string[]} */ lines) => {
    for (const l of lines)
      if (!heard.has(l)) {
        heard.add(l);
        r.out(l);
      }
  };
};

/** runner.json where the pid it names is another's now, in words: no runner, and that process left alone. @param {string} dataDir @param {number} pid */
const otherWords = (dataDir, pid) => `${serviceFiles(dataDir).runner} names process ${pid}, which is another program's now (made after it was written): no runner of Filament's runs, and that process is left alone.`;

/**
 * What a status says of runner.json beside its state: one whose pid is another's now (`otherWords`), or a runner taken
 * by its pid alone, which Filament waits on and never ends.
 * @param {string} dataDir @param {Awaited<ReturnType<typeof runnerAt>>} at
 */
const runnerWords = (dataDir, at) =>
  at.other ? [otherWords(dataDir, at.other)] : at.run && !at.sure ? [`${serviceFiles(dataDir).runner} names process ${at.run.pid}, taken for its runner by its pid alone: ${UNSURE_WHY}. Filament waits on it, and never ends it.`] : [];

/**
 * The runner (Windows' task's, or a Mac's LaunchAgent's) told to `verb` the data folder's Filament, as systemctl is told
 * on Linux. start: the task run where no runner runs — on a Mac, the LaunchAgent kickstarted, or loaded where launchd
 * has it not. stop: the stop file left, each Filament the runner runs while it is waited for asked to stop (its turns
 * get what a stop gives them) — one it started as the stop came too —, and the runner waited for to end (a Mac's to
 * park), a Windows runner's process to end as well — `ran`, where its caller read it before the stop was asked, as
 * runner.json may be gone by now; what is left after the stop's limit is ended, where it is surely what runner.json
 * names (`endNamed`): one nothing tells from another process given its pid since is waited for, never ended, and
 * refused in words (exit 1). restart: the stop file taken back, the Filament that runs asked to stop, and the runner
 * starts it again. Each start waited for until the runner runs a Filament other than `old`, so a look that follows sees
 * it start or end. A runner.json whose pid is another's now names no runner: nothing of it is waited on or signalled.
 * → what to say of it: such a runner.json, in words.
 * @param {"start" | "stop" | "restart"} verb @param {string} dataDir @param {AbortSignal} [signal] @param {number | null} [old]
 * @param {import("./service-task.js").Named | null} [ran]  the runner, as runner.json named it before the stop was asked
 * @returns {Promise<string[]>}
 */
async function taskAct(verb, dataDir, signal, old = null, ran = null) {
  /** What runner.json names that a stop left running, by pid, with why it was not ended. @type {Map<number, string>} */
  const left = new Map();
  /** @param {string} what @param {import("./service-task.js").Named | null} named */
  const ending = async (what, named) => {
    const why = named ? await endNamed(named) : "";
    if (named && why) left.set(named.pid, `${what} (process ${named.pid}): ${why}`);
  };
  /** The stop refused in words where it left running what it could not end. */
  const leftOver = () => {
    if (!left.size) return;
    const many = left.size > 1;
    const pids = [...left.keys()];
    throw new CliError(
      `The stop's limit passed, and what runner.json names runs on — ${[...left.values()].join("; ")}. Filament ends no process it cannot tell is the one runner.json names, as its pid may be another's by now: where ${many ? "they are" : "it is"} Filament's, end ${many ? "them" : "it"} (${onWindows() ? `taskkill /T /F ${pids.map((p) => `/PID ${p}`).join(" ")}` : `kill ${pids.join(" ")}`}); where not, delete ${serviceFiles(dataDir).runner}.`,
      EXIT.failed,
    );
  };
  /**
   * The Filament that runs asked to stop, and waited for: ended past the stop's limit, where it is surely runner.json's.
   * One that does not answer yet — just started, before it listens — is asked again until it does.
   * @param {number} pid
   */
  const end = async (pid) => {
    let asked = false;
    for (const until = Date.now() + tools.stopMs; Date.now() < until && (await runnerOf(dataDir))?.server === pid; await pause(250, signal)) {
      if (asked) continue;
      const url = whereFilament(dataDir).url;
      asked = await ownClient(url, null, dataDir)
        .post("/shutdown", {})
        .then(
          () => true,
          (/** @type {any} */ e) => e?.status != null,
        );
    }
    const now = await runnerAt(dataDir);
    if (now.run?.server === pid) await ending("its Filament", now.serverNamed);
  };
  const at = await runnerAt(dataDir);
  const said = at.other ? [otherWords(dataDir, at.other)] : [];
  if (verb === "stop") {
    askStop(dataDir);
    const runner = at.named ?? ran;
    if (!runner) return said;
    // A Mac's runner parks: launchd would start one that ended again.
    const going = async () => {
      const run = await runnerOf(dataDir);
      return onMac() ? run?.parked === false : !!run;
    };
    // runner.json read at each look: a Filament the runner started as the stop came is in it only after the first. The
    // stop stands meanwhile — a runner that starts takes back one asked before it.
    const until = Date.now() + tools.stopMs;
    while (Date.now() < until && (await going())) {
      if (!existsSync(serviceFiles(dataDir).stop)) askStop(dataDir);
      const server = (await runnerOf(dataDir))?.server;
      if (server) await end(server);
      else await pause(250, signal);
    }
    if (onMac()) return (leftOver(), said);
    // Its process too, which ends a moment after runner.json goes: Task Scheduler runs one of the task at a time, and a
    // start while it runs would be ignored, said as run all the same. Waited for while it is the runner it was: with
    // runner.json gone, its pid may be another's by now.
    while (Date.now() < until && (await holderOf(runner.pid, runner)) !== "gone") await pause(50, signal);
    // What is left, ended where it is surely runner.json's: its Filament, then the runner.
    const rest = await runnerAt(dataDir);
    if (rest.run?.server) await ending("its Filament", rest.serverNamed);
    if (rest.run) await ending("its runner", rest.named);
    leftOver();
    return said;
  }
  unaskStop(dataDir);
  const run = at.run;
  // The runner's starts so far: one more, or a new runner's first, is the start waited for — whether its Filament runs
  // on or ended at once (which upOf then says).
  const from = { pid: run?.pid ?? 0, starts: run?.starts ?? 0 };
  if (verb === "restart" && run?.server) {
    old = run.server;
    await end(run.server);
    leftOver();
  }
  if (!(await runnerOf(dataDir))) {
    if (!onMac()) await schtasks(["/Run", "/TN", TASK], signal);
    else {
      const dom = await domainOf(signal);
      if ((await runTool("launchctl", ["print", `${dom}/${LABEL}`], signal)).code === 0) await launchctl(["kickstart", `${dom}/${LABEL}`], signal);
      else await loadAgent(dom, dataDir, signal);
    }
  }
  await startOf(dataDir, from, old, signal);
  return said;
}

/**
 * A runner's next start of Filament, waited for: within its wait to start again, and the moment Node takes to start —
 * one more of `from`'s starts, or a new runner's first, whether its Filament runs on or ended at once (which upOf then
 * says), or a Filament other than `old` running.
 * @param {string} dataDir @param {{ pid: number, starts: number }} from @param {number | null} old @param {AbortSignal} [signal]
 */
async function startOf(dataDir, from, old, signal) {
  for (const until = Date.now() + tools.againMs + 15_000; Date.now() < until; await pause(100, signal)) {
    const run = await runnerOf(dataDir);
    if (run?.server && run.server !== old) return;
    if (run && (run.pid !== from.pid ? run.starts > 0 : run.starts > from.starts)) return;
  }
}

/**
 * The service told to `verb` the data folder's Filament: systemctl, or the runner of Windows' task or a Mac's launchd
 * (`taskAct`). → what to say of it (`taskAct`'s).
 * @param {"start" | "stop" | "restart"} verb @param {string} dataDir @param {AbortSignal} [signal] @param {number | null} [old]  the Filament that ran before
 * @param {import("./service-task.js").Named | null} [ran]  the runner, as runner.json named it before the stop was asked
 * @returns {Promise<string[]>}
 */
const act = async (verb, dataDir, signal, old = null, ran = null) => (byRunner() ? taskAct(verb, dataDir, signal, old, ran) : (await systemctl([verb, UNIT], signal), []));

/**
 * Whether something takes a connection at `url`'s address within 1.5 s — a program of any kind, HTTP or not.
 * @param {string} url
 * @returns {Promise<boolean>}
 */
const listensAt = (url) =>
  new Promise((res) => {
    const u = new URL(url);
    const socket = createConnection({ host: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port) });
    const done = (/** @type {boolean} */ v) => (socket.destroy(), res(v));
    socket.setTimeout(1500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });

/**
 * Filament under systemd asked to stop once no turn runs (/api/shutdown's ifIdle: refused while one runs, said, exit 5),
 * and waited for until its process has ended — the moment systemd would start it again, 3 s on. → whether it ended: one
 * whose stop hangs runs on past the wait, and systemd takes a start of its unit as done. Where systemd cannot say its
 * process, nothing shows it ended: not ended, so it is restarted, which starts one that has ended too.
 * @param {import("./commands.js").Run} r @param {import("./client.js").Client} client
 */
async function endWhenIdle(r, client) {
  const dataDir = String(client.state?.dataDir || r.dataDir);
  const pid = await mainPid(r.signal, dataDir);
  await client.post("/shutdown", { ifIdle: true });
  for (const end = Date.now() + tools.stopMs; pid && Date.now() < end; await pause(250, r.signal)) {
    const now = await mainPid(r.signal, dataDir);
    if (now !== null && now !== pid) return true;
  }
  return pid === 0;
}

/**
 * The Filament systemd runs, once it has started it, waited for up to a minute: `client` where it answers; else `ended`
 * where it ended by itself as it started — its main process gone, or another in its place: systemd starts it again
 * every 3 s, and it ends again —, or neither, where it runs and did not answer in that minute.
 * @param {Pick<import("./commands.js").Run, "signal">} r @param {string} dataDir
 * @returns {Promise<{ client: import("./client.js").Client | null, ended: boolean }>}
 */
async function upOf(r, dataDir) {
  /** @type {number | null} */
  let first = null;
  for (const end = Date.now() + tools.upMs; Date.now() < end; ) {
    try {
      const client = await connect(dataDir, { timeoutMs: 1500, signal: r.signal });
      // One started by hand answers in its place where systemd's could not take the port: not it.
      if (client.state?.supervisor === serviceSupervisor()) return { client, ended: false };
    } catch (/** @type {any} */ e) {
      if (e?.code === EXIT.interrupted || r.signal?.aborted) throw e;
    }
    const pid = await mainPid(r.signal, dataDir);
    if (pid === 0 || (pid && first && pid !== first)) return { client: null, ended: true };
    first ||= pid;
    await pause(500, r.signal);
  }
  return { client: null, ended: false };
}

/** What a Filament systemd (or the Windows task, or launchd) started did, where it did not come up: ended as it started, or no answer in a minute. @param {boolean} ended */
export const upWords = (ended) => `${serviceWho()} started Filament, and it ${ended ? "ended as it started" : "did not answer within a minute"}`;

/**
 * A start or restart whose Filament did not come up, refused in words; the unit stays as it is — systemd starts one that
 * ended again every 3 s, as after a crash, which may pass (a port free again, `filament update --back`, which its words
 * name). Its `notUp` says which of the two it was (`upWords`), for a caller that does more than say it: filament update
 * goes back to the version before.
 * @param {boolean} ended
 */
const notUp = (ended) =>
  Object.assign(
    new CliError(
      `${upWords(ended)}: ${ended ? (byRunner() ? "it starts it again, less and less often — filament service status shows its log, filament stop stops it" : `systemd starts it again every 3 s — filament service status shows its log, systemctl --user stop ${UNIT} stops it`) : "filament service status shows its log"}; after an update, filament update --back goes back to the version before.`,
      EXIT.failed,
    ),
    { notUp: upWords(ended) },
  );

/**
 * `filament stop` and `filament restart` where systemd runs this machine's Filament: through systemctl, so systemd never
 * starts again what was stopped. Once no turn runs, unless --force: Filament is asked to stop where it is idle, and once
 * its process has ended systemd stops the unit (which also takes back the start Restart= would make) or starts it now.
 * --force: `systemctl --user stop|restart filament` at once — SIGTERM, and what is in flight gets up to 20 s.
 * `version`: the one a restart is to bring up (filament update's, which `current` points at now) — another that answers
 * in its place is refused in words, its `another` that version: the unit starts a Filament `current` does not lead to.
 * `between`: what a restart does once its Filament has ended and before it starts again (filament update's, on the data
 * folder): the service is stopped, that done, then started, so nothing starts meanwhile.
 * @param {import("./commands.js").Run} r @param {import("./client.js").Client} client @param {"stop" | "restart"} verb
 * @param {string} [version] @param {() => void | Promise<void>} [between]
 */
export async function underSystemd(r, client, verb, version, between) {
  const win = byRunner();
  const tool = onWindows() ? "schtasks.exe" : onMac() ? "launchctl" : "systemctl";
  if (!onPath(tool)) throw new CliError(`${serviceWho()} runs this Filament, and there is no ${tool} here to ${verb} it with.`, EXIT.failed);
  const dataDir = String(client.state?.dataDir || r.dataDir);
  // The runner's Filament before: its start after this one is the one waited for (systemctl waits by itself).
  const before = win ? await mainPid(r.signal, dataDir) : null;
  // Its runner, read before a stop is asked: one that ends on it takes runner.json with it.
  const ran = win ? (await runnerAt(dataDir)).named : null;
  const hear = sayOnce(r);
  /** The service told to `how` its Filament: with `between`, a start or a restart is a stop, that, then a start. @param {"start" | "stop" | "restart"} how */
  const tell = async (how) => {
    if (!between || how === "stop") return hear(await act(how, dataDir, r.signal, before, ran));
    hear(await act("stop", dataDir, r.signal, before, ran));
    await between();
    hear(await act("start", dataDir, r.signal, before));
  };
  if (r.flags.force === true) await tell(verb);
  else {
    // The task's runner starts Filament again as it ends unless a stop was asked: asked first, taken back where refused.
    if (win && verb === "stop") askStop(dataDir);
    /** @type {boolean} */
    let ended;
    try {
      ended = await endWhenIdle(r, client);
    } catch (e) {
      if (win && verb === "stop") unaskStop(dataDir);
      throw e;
    }
    // Idle, and its stop hung: restarted as --force would (SIGTERM), where a start would leave it running.
    await tell(verb === "stop" ? "stop" : ended ? "start" : "restart");
  }
  if (verb === "stop")
    return void r.out(
      onWindows()
        ? "Filament is stopped, and its scheduled task with it: it starts again at the next boot, or now with filament start."
        : `Filament is stopped, and its ${onMac() ? "launchd" : "systemd"} service with it: it starts again at the next boot or login, or now with filament start.`,
    );
  const again = await upOf(r, dataDir);
  if (!again.client) throw notUp(again.ended);
  if (version && again.client.version && again.client.version !== version)
    throw Object.assign(
      new CliError(
        `${serviceWho()} started Filament again, and Filament ${again.client.version} answers at ${again.client.url}, not ${version}: its ${serviceKind()} starts another than current leads to — filament service install writes it again, and starts ${version}.`,
        EXIT.failed,
      ),
      { another: again.client.version },
    );
  r.out(`Filament ${again.client.version} runs again at ${again.client.url}, ${underWords()}.`);
}

/**
 * The unit `filament service install` wrote for the data folder `dataDir`, where systemd's user manager runs here and
 * has it enabled (Windows' task, a Mac's LaunchAgent, where those run it); null elsewhere — the app's command line, no
 * systemctl or no manager, no unit, another data folder's, or one disabled (an install whose Filament did not come up
 * leaves it so).
 * @param {string} dataDir @param {AbortSignal} [signal] @param {import("../core/runtime.js").Runtime} [runtime]
 */
async function unitFor(dataDir, signal, runtime = RUNTIME) {
  if (onWindows()) {
    if (runtime.electron || !onPath("schtasks.exe")) return null;
    const task = await taskNow(signal);
    return task?.enabled && task.dataDir && pathKey(task.dataDir) === pathKey(dataDir) ? { file: TASK, dataDir: task.dataDir } : null;
  }
  if (onMac()) {
    if (runtime.electron || !onPath("launchctl")) return null;
    const file = agentFile();
    const dir = plistDataDir(textOf(file));
    if (!dir || pathKey(dir) !== pathKey(dataDir)) return null;
    return (await disabledIn(await domainOf(signal), signal)) ? null : { file, dataDir: dir };
  }
  if (platform() !== "linux" || runtime.electron || !onPath("systemctl")) return null;
  const env = await runTool("systemctl", ["--user", "show-environment"], signal);
  if (env.code !== 0) return null;
  const file = unitFile(varsOf(env.out));
  const dir = dataDirOf(existsSync(file) ? readFileSync(file, "utf8") : null);
  if (!dir || pathKey(dir) !== pathKey(dataDir)) return null;
  return (await runTool("systemctl", ["--user", "is-enabled", UNIT], signal)).out === "enabled" ? { file, dataDir: dir } : null;
}

/**
 * `filament start`, and `filament restart` with nothing running, where systemd's unit runs this data folder's Filament:
 * `systemctl --user start filament`, and its answer waited for — so the one that runs is the one systemd runs, its
 * restart after a crash and its stop with it, never one by hand beside it. → false where no such unit is here: the
 * caller starts Filament its own way.
 * @param {Pick<import("./commands.js").Run, "dataDir" | "flags" | "out" | "signal"> & { runtime?: import("../core/runtime.js").Runtime }} r
 * @returns {Promise<boolean>}
 */
export async function startUnit(r) {
  const unit = await unitFor(resolve(r.dataDir), r.signal, r.runtime);
  if (!unit) return false;
  for (const l of await act("start", unit.dataDir, r.signal)) r.out(l);
  const up = await upOf(r, unit.dataDir);
  if (!up.client) throw notUp(up.ended);
  r.out(`Filament ${up.client.version} runs at ${up.client.url}, ${underWords()}: filament stop stops it, filament service status says how it runs.`);
  if (r.flags.port !== undefined || r.flags.host !== undefined) r.out(`Its port and host are its ${serviceKind()}'s (${unit.file}): filament service install --port <n> writes it again with another.`);
  return true;
}

/**
 * The way cleared for the service: the Filament this data folder runs now, and the one at the port the service listens
 * on. One systemd runs stays (a new unit restarts it); one run by hand is stopped once no turn runs; the app's, another
 * data folder's at that port, or a program other than Filament listening there, is refused in words. → the client of the
 * one systemd runs, where it does.
 * @param {import("./commands.js").Run} r @param {string} dataDir @param {number | null} port
 */
async function clearWay(r, dataDir, port) {
  const where = whereFilament(dataDir);
  const own = where.url;
  const at = port != null ? listeningUrl("", port) : own;
  /** @type {import("./client.js").Client | null} */
  let systemd = null;
  for (const url of [...new Set([at, own])]) {
    const state = await stateAt(url, dataDir);
    if (!state) {
      // No Filament answers at the service's port, and something listens there all the same — not this data folder's own
      // Filament, whose listening.json says its live process listens there: the service would fail at each start, and
      // systemd start it again every 3 s.
      if (url === at && !(where.from === "listening" && at === own) && (await listensAt(at)))
        throw new CliError(`Something other than this data folder's Filament listens at ${at} — another program, or a Filament that refuses this folder's owner key —: the service would find its port taken, and fail at each start. Stop it, or give --port with a port nothing holds.`, EXIT.failed);
      continue;
    }
    if (typeof state.dataDir === "string" && pathKey(state.dataDir) !== pathKey(dataDir)) {
      if (url !== at) continue;
      throw new CliError(`The Filament at ${url} runs from ${state.dataDir}, and the service would find its port taken: stop that one, or give --port.`, EXIT.failed);
    }
    if (state.supervisor === serviceSupervisor()) {
      systemd = ownClient(url, state, dataDir);
      continue;
    }
    if (state.supervisor === "desktop") throw new CliError(`The Filament app runs this data folder's Filament (at ${url}), and starts it again when it stops: quit the app (its tray's Quit) first.`, EXIT.failed);
    // One run by hand — `filament start` in a terminal, tmux: the service takes its place, once no turn runs.
    await ownClient(url, state, dataDir).post("/shutdown", { ifIdle: true });
    for (const end = Date.now() + STOP_WAIT_MS; Date.now() < end && (await stateAt(url, dataDir)); ) await pause(500, r.signal);
    if (await stateAt(url, dataDir)) throw new CliError(`The Filament at ${url} was asked to stop, and still answers: stop it (filament stop --force), then run this again.`, EXIT.failed);
    r.out(`Stopped the Filament that ran at ${url}, started by hand: ${onWindows() ? "its scheduled task" : onMac() ? "launchd" : "systemd"} runs it from now on.`);
  }
  return systemd;
}

/** The service's port, --port's: null where none is given; refused where it is no port, or 0. @param {import("./commands.js").Run} r */
function portOf(r) {
  if (r.flags.port === undefined) return null;
  /** @type {number | null | undefined} */
  let port;
  try {
    port = portOption(r.flags.port === true ? undefined : r.flags.port);
  } catch (/** @type {any} */ e) {
    throw new CliError(e.message, EXIT.usage);
  }
  if (!port) throw new CliError("--port 0 picks another port at each start: a service takes one from 1 to 65535.", EXIT.usage);
  return port;
}

/** `filament service install`. @param {import("./commands.js").Run} r */
async function install(r) {
  if (onWindows()) return installTask(r);
  const env = await manager(r);
  const port = portOf(r);
  const dataDir = resolve(r.dataDir);
  const file = unitFile(env);
  const launcher = launcherOf(ROOT, { runtime: r.runtime });
  const text = unitText({ ...launcher, dataDir, port, env });
  const was = existsSync(file) ? readFileSync(file, "utf8") : null;
  const running = await clearWay(r, dataDir, port);
  const active = (await runTool("systemctl", ["--user", "is-active", UNIT], r.signal)).out === "active";
  mkdirSync(dirname(file), { recursive: true });
  writeWhole(file, text);
  r.out(`Wrote ${file}${was === null ? "" : was === text ? " (as it was)" : " (in place of the one there)"}. It runs ${launcher.words}; its data folder is ${dataDir}${port != null ? `, its port ${port}` : ""}.`);
  await systemctl(["daemon-reload"], r.signal);
  await systemctl(["enable", "--now", UNIT], r.signal);
  if (active && was !== text) {
    // The one systemd runs goes on with the unit it started with: restarted on the new one, once no turn runs.
    const old = running || (await connect(dataDirOf(was) || dataDir, { timeoutMs: 1500 }).catch(() => null));
    if (!old) await systemctl(["restart", UNIT], r.signal);
    else
      try {
        await systemctl([(await endWhenIdle(r, old)) ? "start" : "restart", UNIT], r.signal);
      } catch (/** @type {any} */ e) {
        if (e?.code !== EXIT.busy) throw e;
        throw new CliError(`The unit is written; the Filament systemd runs goes on with the old one, as ${e.message.replace(/^not stopped: /, "")} — filament restart, once it ends, starts it on the new one.`, EXIT.busy);
      }
  }
  const { client, ended } = await upOf(r, dataDir);
  if (!client) {
    // Left enabled, systemd would start it again every 3 s from now on, and at each boot: stopped and disabled, its unit
    // kept for status to show, and its log said.
    await systemctl(["disable", "--now", UNIT], r.signal);
    const journal = await runTool("journalctl", ["--user", "-u", UNIT, "-n", "10", "--no-pager"], r.signal);
    const log = journal.code === 0 && journal.out ? `\nIts log's last lines (journalctl --user -u ${UNIT}):\n${journal.out.split("\n").map((l) => `  ${l}`).join("\n")}` : "";
    throw new CliError(`${upWords(ended)} — so it is stopped and disabled, and systemd does not start it again and again; its unit stays in ${file}. Once its cause is fixed, filament service install starts it again.${log}`, EXIT.failed);
  }
  const user = userOf(env);
  // At boot where lingering is on alone: off, the last session's end stops it (the sv-live hunt's).
  const linger = await lingerOf(user, r.signal);
  r.out(`Filament ${client.version} runs at ${client.url} under systemd: started ${linger ? "at boot" : `as ${user} logs in`}, and again 3 s after it ends by itself.`);
  r.out(lingerWords(linger, user));
  r.out("filament service status says how it runs, filament service logs follows its log, filament service uninstall removes it.");
}

/**
 * `filament service uninstall`: stopped as `filament stop` stops it, then disabled and its unit removed. A Filament of
 * its data folder's that still answers then — started by hand, or by the app — is said, with how it stops.
 * @param {import("./commands.js").Run} r
 */
async function uninstall(r) {
  const file = unitFile(await manager(r));
  if (!existsSync(file)) return void r.out(`No Filament service is installed here: there is no ${file}.`);
  const dataDir = dataDirOf(readFileSync(file, "utf8")) || r.dataDir;
  const url = whereFilament(dataDir).url;
  const state = r.flags.force === true ? null : await stateAt(url, dataDir);
  if (state?.supervisor === "systemd") await endWhenIdle(r, ownClient(url, state, dataDir));
  await systemctl(["disable", "--now", UNIT], r.signal);
  removeFileSync(file);
  await systemctl(["daemon-reload"], r.signal);
  const at = whereFilament(dataDir).url;
  const still = await stateAt(at, dataDir);
  if (!still || (typeof still.dataDir === "string" && pathKey(still.dataDir) !== pathKey(dataDir)))
    return void r.out(`Removed ${file}: Filament is stopped, and starts no more at boot or after a crash. filament start runs it by hand.`);
  const by =
    still.supervisor === "desktop"
      ? "run by the Filament app: quit the app (its tray's Quit) to stop it"
      : still.supervisor === "systemd"
        ? "run by systemd from a unit not this one: systemctl status (or systemctl --user status) says which"
        : `started by ${startedBy(still.supervisor)}: filament stop stops it`;
  r.out(`Removed ${file}: systemd starts Filament no more, at boot or after a crash. A Filament of its data folder still runs at ${at}, ${by}.`);
}

/** `filament service status`. @param {import("./commands.js").Run} r */
async function status(r) {
  const env = await manager(r);
  const file = unitFile(env);
  const text = existsSync(file) ? readFileSync(file, "utf8") : null;
  const user = userOf(env);
  const [active, enabled, linger, journal] = await Promise.all([
    runTool("systemctl", ["--user", "is-active", UNIT], r.signal),
    runTool("systemctl", ["--user", "is-enabled", UNIT], r.signal),
    lingerOf(user, r.signal),
    runTool("journalctl", ["--user", "-u", UNIT, "-n", "20", "--no-pager"], r.signal),
  ]);
  const dataDir = dataDirOf(text) || r.dataDir;
  const answers = text ? await connect(dataDir, { timeoutMs: 1500 }).catch(() => null) : null;
  const s = {
    installed: !!text,
    unit: file,
    active: active.out || "unknown",
    enabled: enabled.out || "unknown",
    execStart: execLine(text) || null,
    dataDir: text ? dataDir : null,
    linger,
    filament: answers ? { version: answers.version, url: answers.url, supervisor: answers.state?.supervisor ?? null } : null,
    journal: journal.code === 0 ? journal.out.split("\n").filter(Boolean) : [],
    journalError: journal.code === 0 ? null : firstLine(journal.err || journal.out) || `exit ${journal.code}`,
  };
  if (r.flags.json === true) return void r.out(JSON.stringify(s, null, 2));
  if (!s.installed) {
    r.out(`No Filament service is installed here (no ${file}): filament service install runs Filament under systemd — started at boot, and again after a crash.`);
    if (s.active === "active") r.out(`systemd runs a ${UNIT} unit from elsewhere all the same: systemctl --user status ${UNIT} says which.`);
    return;
  }
  r.out(
    [
      `Filament's service: ${s.active}, ${s.enabled}`,
      `  unit     : ${file}`,
      `  runs     : ${s.execStart}`,
      `  filament : ${s.filament ? `${s.filament.version} answers at ${s.filament.url}${s.filament.supervisor === "systemd" ? "" : `, started by ${startedBy(s.filament.supervisor)}, not by systemd`}` : "does not answer"}`,
      `  linger   : ${linger === null ? "not read (loginctl)" : linger ? "on — it starts at boot" : `off — it starts as ${user} logs in (loginctl enable-linger ${user} starts it at boot)`}`,
    ].join("\n"),
  );
  r.out(s.journalError ? `Its log could not be read (journalctl: ${s.journalError}).` : s.journal.length ? `Its log's last lines (journalctl --user -u ${UNIT}):\n${s.journal.map((l) => `  ${l}`).join("\n")}` : "Its log holds nothing yet.");
}

/** `filament service logs`: the unit's log followed (journalctl -f) until Ctrl+C. @param {import("./commands.js").Run} r */
async function logs(r) {
  await manager(r);
  const file = onPath("journalctl");
  if (!file) throw new CliError("There is no journalctl here to read Filament's log with.", EXIT.failed);
  return new Promise((res, rej) => {
    const child = tools.spawn(file, ["--user", "-u", UNIT, "-f"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const stop = () => child.kill("SIGTERM");
    r.signal?.addEventListener("abort", stop, { once: true });
    child.stdout?.on("data", (d) => r.write(String(d)));
    child.stderr?.on("data", (d) => r.err(String(d).trimEnd()));
    child.on("error", (e) => rej(new CliError(`journalctl: ${e.message}`, EXIT.failed)));
    child.on("close", (code) => {
      r.signal?.removeEventListener("abort", stop);
      if (code && !r.signal?.aborted) rej(new CliError(`journalctl ended: exit ${code}`, EXIT.failed));
      else res(EXIT.ok);
    });
  });
}

/** Whether two command lines are the same, in any case (Windows' paths). @param {string[] | null} a @param {string[]} b */
const sameWords = (a, b) => !!a && a.length === b.length && a.every((w, i) => w.toLowerCase() === b[i].toLowerCase());

/** What a task that runs as the user without their password cannot reach, said where it is installed and in its status. */
const S4U_WORDS = "It runs as you without your password (Task Scheduler's S4U): it reaches no network share, and Windows' Credential Manager is closed to it.";

/**
 * `filament service install` on a Windows host: the task \Filament\Filament registered from <data>\service\task.xml —
 * at boot as this user, without their password — and started; its runner runs the installed Filament by `current`. A
 * task another data folder's is refused (one task a machine); the way is cleared as on Linux (`clearWay`); a runner
 * that runs the task as it was is stopped once no turn runs and started on the new one. Registering a task that starts
 * at boot takes an administrator: its refusal says how. One whose Filament does not come up is stopped and disabled,
 * its log said.
 * @param {import("./commands.js").Run} r
 */
async function installTask(r) {
  scheduler(r);
  const port = portOf(r);
  const dataDir = resolve(r.dataDir);
  const f = serviceFiles(dataDir);
  const there = await taskNow(r.signal);
  if (there?.dataDir && pathKey(there.dataDir) !== pathKey(dataDir))
    throw new CliError(`Filament's task runs the data folder ${there.dataDir}: one task runs one data folder on a machine — filament service uninstall --data-dir "${there.dataDir}" removes it first.`, EXIT.failed);
  const launcher = launcherOf(ROOT, { runtime: r.runtime });
  const user = taskUser();
  const xml = taskXml({ argv: launcher.argv, dataDir, port, user });
  const was = readTaskXml(f.xml);
  const running = await clearWay(r, dataDir, port);
  mkdirSync(f.dir, { recursive: true });
  writeTaskXml(f.xml, xml);
  r.out(`Wrote ${f.xml}${was === null ? "" : was === xml ? " (as it was)" : " (in place of the one there)"}. It runs ${launcher.words}; its data folder is ${dataDir}${port != null ? `, its port ${port}` : ""}.`);
  await schtasks(["/Create", "/TN", TASK, "/XML", f.xml, "/F"], r.signal, ". Registering a task that starts Filament at boot, with no one logged in, takes an administrator: run filament service install in a PowerShell opened as administrator, or over SSH as an administrator (its sessions are elevated).");
  const want = taskOf(xml);
  const at = await runnerAt(dataDir);
  const ran = at.run;
  const say = sayOnce(r);
  if (at.other) say([otherWords(dataDir, at.other)]);
  if (ran && !sameWords(ran.task, want ? [want.command, ...want.args] : [])) {
    // The runner goes on with the task as it started it — the one before, or one an install refused while a turn ran
    // left registered —: ended once no turn runs, and the task started on the new one.
    askStop(dataDir);
    try {
      if (running) await endWhenIdle(r, running);
    } catch (/** @type {any} */ e) {
      unaskStop(dataDir);
      if (e?.code !== EXIT.busy) throw e;
      throw new CliError(`The task is registered; the Filament it runs goes on with the old one, as ${e.message.replace(/^not stopped: /, "")} — filament restart, once it ends, starts it on the new one.`, EXIT.busy);
    }
    say(await taskAct("stop", dataDir, r.signal, null, at.named));
  }
  say(await taskAct("start", dataDir, r.signal));
  const { client, ended } = await upOf(r, dataDir);
  if (!client) {
    // Left enabled, its runner would start it again and again, and at each boot: stopped and disabled, its task kept
    // for status to show, and its log said.
    say(await taskAct("stop", dataDir, r.signal));
    await schtasks(["/Change", "/TN", TASK, "/DISABLE"], r.signal);
    const tail = logTail(dataDir, 10);
    const log = tail.length
      ? `\nIts log's last lines (${f.log}):\n${tail.map((l) => `  ${l}`).join("\n")}`
      : `\nIts log holds nothing: its runner did not start, and Task Scheduler's history of ${TASK} (taskschd.msc) says why.`;
    throw new CliError(`${upWords(ended)} — so it is stopped and disabled, and nothing starts it again and again; its task stays (${TASK}). Once its cause is fixed, filament service install starts it again.${log}`, EXIT.failed);
  }
  r.out(`Filament ${client.version} runs at ${client.url} under its scheduled task (${TASK}): started at boot, with no one logged in, and again 3 s after it ends by itself.`);
  r.out(S4U_WORDS);
  r.out("filament service status says how it runs, filament service logs follows its log, filament service uninstall removes it.");
}

/**
 * `filament service uninstall` on a Windows host: stopped as `filament stop` stops it, then the task deleted and its
 * task.xml removed. A Filament of its data folder's that still answers then is said, with how it stops.
 * @param {import("./commands.js").Run} r
 */
async function uninstallTask(r) {
  scheduler(r);
  const task = await taskNow(r.signal);
  if (!task) return void r.out(`No Filament service is installed here: Task Scheduler has no ${TASK} task.`);
  const dataDir = task.dataDir || resolve(r.dataDir);
  const url = whereFilament(dataDir).url;
  const state = r.flags.force === true ? null : await stateAt(url, dataDir);
  if (state?.supervisor === TASK_SUPERVISOR) {
    askStop(dataDir);
    try {
      await endWhenIdle(r, ownClient(url, state, dataDir));
    } catch (e) {
      unaskStop(dataDir);
      throw e;
    }
  }
  for (const l of await taskAct("stop", dataDir, r.signal)) r.out(l);
  await schtasks(["/Delete", "/TN", TASK, "/F"], r.signal, ". Removing Filament's task takes an administrator, as registering it did: run filament service uninstall in a PowerShell opened as administrator, or over SSH as an administrator.");
  removeFileSync(serviceFiles(dataDir).xml);
  const still = await stateAt(whereFilament(dataDir).url, dataDir);
  if (!still || (typeof still.dataDir === "string" && pathKey(still.dataDir) !== pathKey(dataDir)))
    return void r.out(`Removed ${TASK}: Filament is stopped, and starts no more at boot or after a crash. filament start runs it by hand.`);
  const by = still.supervisor === "desktop" ? "run by the Filament app: quit the app (its tray's Quit) to stop it" : `started by ${startedBy(still.supervisor)}: filament stop stops it`;
  r.out(`Removed ${TASK}: its task starts Filament no more, at boot or after a crash. A Filament of its data folder still runs at ${whereFilament(dataDir).url}, ${by}.`);
}

/** `filament service status` on a Windows host: the keys Linux's --json has, each the task's. @param {import("./commands.js").Run} r */
async function statusTask(r) {
  scheduler(r);
  const task = await taskNow(r.signal);
  const dataDir = task?.dataDir || r.dataDir;
  const at = await runnerAt(dataDir);
  const run = at.run;
  const answers = task ? await connect(dataDir, { timeoutMs: 1500 }).catch(() => null) : null;
  const s = {
    installed: !!task,
    unit: TASK,
    active: !run ? "inactive" : run.server ? "active" : "activating",
    enabled: !task ? "not-found" : task.enabled ? "enabled" : "disabled",
    execStart: task ? [task.command, ...task.args].map(argWord).join(" ") : null,
    dataDir: task ? dataDir : null,
    // The task starts at boot, with no one logged in: what lingering is on Linux.
    linger: task ? true : null,
    filament: answers ? { version: answers.version, url: answers.url, supervisor: answers.state?.supervisor ?? null } : null,
    journal: task ? logTail(dataDir, 20) : [],
    journalError: null,
  };
  if (r.flags.json === true) return void r.out(JSON.stringify(s, null, 2));
  if (!s.installed) {
    r.out(`No Filament service is installed here (Task Scheduler has no ${TASK} task): filament service install runs Filament as one — started at boot, and again after a crash.`);
    return;
  }
  r.out(
    [
      `Filament's service: ${s.active}, ${s.enabled}`,
      `  task     : ${TASK}, at boot, as ${taskUser()} without their password`,
      `  runs     : ${s.execStart}`,
      `  filament : ${s.filament ? `${s.filament.version} answers at ${s.filament.url}${s.filament.supervisor === TASK_SUPERVISOR ? "" : `, started by ${startedBy(s.filament.supervisor)}, not by its task`}` : "does not answer"}`,
    ].join("\n"),
  );
  r.out(s.journal.length ? `Its log's last lines (${serviceFiles(dataDir).log}):\n${s.journal.map((l) => `  ${l}`).join("\n")}` : "Its log holds nothing yet.");
  for (const l of runnerWords(dataDir, at)) r.out(l);
}

/**
 * What a Mac's LaunchDaemon does for the plist `copy` holds (the LaunchAgent's, with the user to run as): its words,
 * and whether it starts Filament at boot — the one installed is it. Not installed, or another: the sudo line that
 * installs it.
 * @param {string} copy @param {string} user
 */
function daemonWords(copy, user) {
  const there = textOf(daemonFile());
  if (there !== null && there === textOf(copy)) return { boot: true, words: `Its LaunchDaemon (${daemonFile()}) starts Filament at boot, with no one logged in.` };
  if (there !== null) return { boot: true, words: `Its LaunchDaemon (${daemonFile()}) is not the one written now: to start this one at boot, run: ${daemonLine(copy)}` };
  return {
    boot: false,
    words: `Filament starts as ${user} logs in at this Mac, not at boot. To start it at boot with no one logged in, run: ${daemonLine(copy)} (its LaunchDaemon, which runs as ${user}).`,
  };
}

/**
 * `filament service install` on a Mac host: the LaunchAgent written to ~/Library/LaunchAgents — launchd's runner on its
 * data folder — and loaded in the user's domain, its runner starting Filament; the LaunchDaemon's plist written beside
 * the runner's files, and the one sudo line that installs it said. The way is cleared as on Linux (`clearWay`). A
 * runner that started before the plist was written runs the job as launchd loaded it before: ended once no turn runs,
 * and the LaunchAgent loaded again. One whose Filament does not come up is stopped, booted out and disabled, its log said.
 * @param {import("./commands.js").Run} r
 */
async function installAgent(r) {
  launchdHere(r);
  const port = portOf(r);
  const dataDir = resolve(r.dataDir);
  const f = serviceFiles(dataDir);
  const file = agentFile();
  const launcher = launcherOf(ROOT, { runtime: r.runtime });
  const text = plistText({ ...launcher, dataDir, port });
  const user = userOf({});
  const daemonText = plistText({ ...launcher, dataDir, port, user });
  const was = textOf(file);
  const running = await clearWay(r, dataDir, port);
  const dom = await domainOf(r.signal);
  // Written where it changed alone: when it was written says which runners run it as it is.
  if (was !== text) {
    mkdirSync(dirname(file), { recursive: true });
    writeWhole(file, text);
  }
  mkdirSync(f.dir, { recursive: true });
  writeWhole(f.daemon, daemonText);
  r.out(`Wrote ${file}${was === null ? "" : was === text ? " (as it was)" : " (in place of the one there)"}. It runs ${launcher.words}; its data folder is ${dataDir}${port != null ? `, its port ${port}` : ""}.`);
  const at = await runnerAt(dataDir);
  const ran = at.run;
  const say = sayOnce(r);
  if (at.other) say([otherWords(dataDir, at.other)]);
  const stale = !!ran && ran.since < writtenAt(file);
  if (stale) {
    askStop(dataDir);
    try {
      if (running) await endWhenIdle(r, running);
    } catch (/** @type {any} */ e) {
      unaskStop(dataDir);
      if (e?.code !== EXIT.busy) throw e;
      throw new CliError(`The LaunchAgent is written; the Filament launchd runs goes on with the one before, as ${e.message.replace(/^not stopped: /, "")} — filament service install, once it ends, starts it on the new one.`, EXIT.busy);
    }
    say(await taskAct("stop", dataDir, r.signal));
  }
  if (stale || !ran) {
    const parked = await runnerOf(dataDir);
    await loadAgent(dom, dataDir, r.signal);
    await startOf(dataDir, { pid: parked?.pid ?? 0, starts: parked?.starts ?? 0 }, null, r.signal);
  } else say(await taskAct("start", dataDir, r.signal));
  const { client, ended } = await upOf(r, dataDir);
  if (!client) {
    // Left loaded, its runner would start it again and again, and at each login: stopped, booted out and disabled, its
    // plist kept for status to show, and its log said.
    say(await taskAct("stop", dataDir, r.signal));
    for (const t of agentTargets()) await runTool("launchctl", ["bootout", t], r.signal);
    await launchctl(["disable", `${dom}/${LABEL}`], r.signal);
    const tail = logTail(dataDir, 10);
    const log = tail.length ? `\nIts log's last lines (${f.log}):\n${tail.map((l) => `  ${l}`).join("\n")}` : `\nIts log holds nothing: its runner did not start, and ${f.runnerLog} says why.`;
    throw new CliError(`${upWords(ended)} — so it is stopped and disabled, and nothing starts it again and again; its plist stays (${file}). Once its cause is fixed, filament service install starts it again.${log}`, EXIT.failed);
  }
  const daemon = daemonWords(f.daemon, user);
  r.out(`Filament ${client.version} runs at ${client.url} under launchd (its LaunchAgent, ${LABEL}): started ${daemon.boot ? "at boot" : `as ${user} logs in`}, and again 3 s after it ends by itself.`);
  r.out(daemon.words);
  r.out("filament service status says how it runs, filament service logs follows its log, filament service uninstall removes it.");
}

/**
 * `filament service uninstall` on a Mac host: stopped as `filament stop` stops it, then the LaunchAgent booted out of
 * the user's domains and its plist removed, with the LaunchDaemon's copy. An installed LaunchDaemon, which sudo alone
 * removes, is said with its line; so is a Filament of its data folder's that still answers.
 * @param {import("./commands.js").Run} r
 */
async function uninstallAgent(r) {
  launchdHere(r);
  const file = agentFile();
  const text = textOf(file);
  if (text === null) return void r.out(`No Filament service is installed here: there is no ${file}.`);
  const dataDir = plistDataDir(text) || resolve(r.dataDir);
  const url = whereFilament(dataDir).url;
  const state = r.flags.force === true ? null : await stateAt(url, dataDir);
  if (state?.supervisor === TASK_SUPERVISOR) {
    askStop(dataDir);
    try {
      await endWhenIdle(r, ownClient(url, state, dataDir));
    } catch (e) {
      unaskStop(dataDir);
      throw e;
    }
  }
  for (const l of await taskAct("stop", dataDir, r.signal)) r.out(l);
  for (const t of agentTargets()) await runTool("launchctl", ["bootout", t], r.signal);
  removeFileSync(file);
  removeFileSync(serviceFiles(dataDir).daemon);
  const still = await stateAt(whereFilament(dataDir).url, dataDir);
  const by = !still || (typeof still.dataDir === "string" && pathKey(still.dataDir) !== pathKey(dataDir)) ? "" : still.supervisor === "desktop" ? "run by the Filament app: quit the app (its tray's Quit) to stop it" : `started by ${startedBy(still.supervisor)}: filament stop stops it`;
  r.out(by ? `Removed ${file}: launchd starts Filament no more, at login or after a crash. A Filament of its data folder still runs at ${whereFilament(dataDir).url}, ${by}.` : `Removed ${file}: Filament is stopped, and starts no more at login or after a crash. filament start runs it by hand.`);
  if (existsSync(daemonFile())) r.out(`Its LaunchDaemon (${daemonFile()}) still starts Filament at boot: sudo launchctl bootout system/${LABEL}; sudo rm ${shWord(daemonFile())} removes it.`);
}

/** `filament service status` on a Mac host: the keys Linux's --json has, each the LaunchAgent's. @param {import("./commands.js").Run} r */
async function statusAgent(r) {
  launchdHere(r);
  const file = agentFile();
  const text = textOf(file);
  const dataDir = plistDataDir(text) || r.dataDir;
  const dom = await domainOf(r.signal);
  const disabled = text !== null && (await disabledIn(dom, r.signal));
  const answers = text !== null ? await connect(dataDir, { timeoutMs: 1500 }).catch(() => null) : null;
  const at = text !== null ? await runnerAt(dataDir) : null;
  const boot = existsSync(daemonFile());
  const copy = serviceFiles(dataDir).daemon;
  const bootWanted = text !== null && existsSync(copy) && textOf(daemonFile()) !== textOf(copy);
  const s = {
    installed: text !== null,
    unit: file,
    active: runnerActive(at?.run ?? null),
    enabled: text === null ? "not-found" : disabled ? "disabled" : "enabled",
    execStart: text !== null ? plistArgs(text).map(shWord).join(" ") : null,
    dataDir: text !== null ? dataDir : null,
    // Its LaunchDaemon starts it at boot, with no one logged in: what lingering is on Linux.
    linger: text !== null ? boot : null,
    // The sudo line that installs the LaunchDaemon its install wrote, where the one installed is none or another, and
    // that plist: the desk's setup over SSH makes its own line from the path, never runs this one.
    bootLine: bootWanted ? daemonLine(copy) : null,
    bootPlist: bootWanted ? copy : null,
    filament: answers ? { version: answers.version, url: answers.url, supervisor: answers.state?.supervisor ?? null } : null,
    journal: text !== null ? logTail(dataDir, 20) : [],
    journalError: null,
  };
  if (r.flags.json === true) return void r.out(JSON.stringify(s, null, 2));
  if (!s.installed) return void r.out(`No Filament service is installed here (no ${file}): filament service install runs Filament under launchd — started as you log in, or at boot with its LaunchDaemon, and again after a crash.`);
  const user = userOf({});
  r.out(
    [
      `Filament's service: ${s.active}, ${s.enabled}`,
      `  agent    : ${file}, in ${dom}`,
      `  runs     : ${s.execStart}`,
      `  filament : ${s.filament ? `${s.filament.version} answers at ${s.filament.url}${s.filament.supervisor === TASK_SUPERVISOR ? "" : `, started by ${startedBy(s.filament.supervisor)}, not by launchd`}` : "does not answer"}`,
      `  at boot  : ${boot ? `yes — its LaunchDaemon (${daemonFile()})` : `no — it starts as ${user} logs in (filament service install says the sudo line for its LaunchDaemon)`}`,
    ].join("\n"),
  );
  r.out(s.journal.length ? `Its log's last lines (${serviceFiles(dataDir).log}):\n${s.journal.map((l) => `  ${l}`).join("\n")}` : "Its log holds nothing yet.");
  if (at) for (const l of runnerWords(dataDir, at)) r.out(l);
}

/** `filament service logs` on a Windows host or a Mac: server.log's last lines, then what comes, until Ctrl+C. @param {import("./commands.js").Run} r */
async function logsTask(r) {
  let dataDir = r.dataDir;
  if (onMac()) {
    launchdHere(r);
    dataDir = plistDataDir(textOf(agentFile())) || dataDir;
  } else {
    scheduler(r);
    dataDir = (await taskNow(r.signal))?.dataDir || dataDir;
  }
  const file = serviceFiles(dataDir).log;
  for (const l of logTail(dataDir, 20)) r.write(`${l}\n`);
  const look = () => {
    try {
      const s = statSync(file);
      return { size: s.size, ino: s.ino };
    } catch {
      return { size: 0, ino: 0 };
    }
  };
  let { size: at, ino } = look();
  // A character a read ends inside of is said whole with the next.
  const words = new StringDecoder("utf8");
  try {
    for (;;) {
      await pause(500, r.signal);
      // The file opened is the one read, by its own size: one set aside and begun again meanwhile is never read at the
      // other's place, and one not begun again yet is none for now.
      /** @type {number} */
      let fd;
      try {
        fd = openSync(file, "r");
      } catch (/** @type {any} */ e) {
        if (e?.code === "ENOENT") continue;
        throw e;
      }
      try {
        const now = fstatSync(fd);
        // Set aside as server.log.1 and begun again: read from its start.
        if (now.ino !== ino || now.size < at) (at = 0), (ino = now.ino);
        while (at < now.size) {
          const b = Buffer.alloc(now.size - at);
          const n = readSync(fd, b, 0, b.length, at);
          if (!n) break;
          r.write(words.write(b.subarray(0, n)));
          at += n;
        }
      } finally {
        closeSync(fd);
      }
    }
  } catch (/** @type {any} */ e) {
    if (e?.code === EXIT.interrupted) return EXIT.ok;
    throw e;
  }
}

/**
 * `filament service run`: what Filament's task runs on a Windows host, and launchd on a Mac (service-task.js
 * `runRunner`), the installed Filament started by `current` at each start. On a Mac it parks when stopped, and
 * launchd's SIGTERM (a boot-out, the Mac shutting down) asks its Filament to end and waits for it. Not a command a
 * person types: filament service install registers it.
 * @param {import("./commands.js").Run} r
 */
async function runTask(r) {
  if (!byRunner()) throw new CliError("filament service run is what Filament's service runs on a Windows host or a Mac: on Linux, systemd runs filament start (filament service install).", EXIT.usage);
  const port = portOf(r);
  const term = new AbortController();
  const onTerm = () => term.abort();
  if (onMac()) process.on("SIGTERM", onTerm);
  try {
    const running = runRunner({
      dataDir: resolve(r.dataDir),
      port,
      againMs: tools.againMs,
      signal: r.signal ? AbortSignal.any([r.signal, term.signal]) : term.signal,
      park: onMac(),
      // The task's command line, as Task Scheduler ran it: an install of another starts this runner again.
      task: [r.runtime.execPath, ...process.argv.slice(1)],
      launch: () => {
        const { argv } = launcherOf(ROOT, { moved: true, runtime: r.runtime });
        return { command: argv[0], args: argv.slice(1) };
      },
    });
    // Its plist's stop limit brought up once the runner began (its `since`): one written since says this runner runs the
    // job launchd loaded before, which filament service install loads again.
    if (onMac()) for (const l of await raiseStopLimit(resolve(r.dataDir), r.signal).catch(() => [])) r.out(l);
    await running;
  } finally {
    process.off("SIGTERM", onTerm);
  }
}

/** `filament service <install | uninstall | status | logs>`. @param {import("./commands.js").Run} r @returns {Promise<number | void>} */
export async function runService(r) {
  const [sub = "status"] = r.words;
  if (sub === "install") return onMac() ? installAgent(r) : install(r);
  if (sub === "uninstall") return onWindows() ? uninstallTask(r) : onMac() ? uninstallAgent(r) : uninstall(r);
  if (sub === "status") return onWindows() ? statusTask(r) : onMac() ? statusAgent(r) : status(r);
  if (sub === "logs") return byRunner() ? logsTask(r) : logs(r);
  if (sub === "run") return runTask(r);
  throw new CliError(`no service command "${sub}" — filament help service`, EXIT.usage);
}

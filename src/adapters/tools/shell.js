// @ts-check
// The shells the agent's command tools run (HarnessV3-Tools TL-D1–D4): which one, how a command reaches it byte for
// byte, and how a running command is stopped with everything it started.
//
// On Windows the `bash` tool runs Git Bash: every model writes bash, and cmd.exe under a tool called "bash" had the
// agent writing grep, ls and /h/ paths into a shell that has none of them (HarnessV3-SystemPrompt). cmd.exe is the
// fallback on a machine without Git for Windows. The `powershell` tool runs PowerShell (pwsh when it is on the PATH,
// else Windows PowerShell 5.1) for what is PowerShell's on Windows: processes, services, the registry, .NET.
// Elsewhere `bash` is /bin/bash, or /bin/sh where there is none.
import { removeFileSync } from "../../files/remove-tree.js";
import { readFileSync, statSync, writeFileSync, utimesSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { win32, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { SHELL_STOP_MS } from "../../core/stop-limits.js";
import { TASKKILL_MS, endWindowsTrees, keepEnding, killTree } from "./kill-tree.js";
import { LIST_WAIT_MS, listProcesses, orphansOf } from "../agents/left-running.js";
import { RUNTIME } from "../../core/runtime.js";

/**
 * @typedef {object} Shell
 * @property {"git-bash" | "cmd" | "bash" | "sh"} kind
 * @property {string} name  as the tool's description and the Environment name it
 * @property {string} file  the program spawned
 */
/**
 * @typedef {object} PowerShell
 * @property {"pwsh" | "powershell"} kind  PowerShell 7 (pwsh), or Windows PowerShell 5.1
 * @property {string} name
 * @property {string} file
 */

const isFileAt = (/** @type {string} */ p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};
/** A variable as Windows reads it: its names are case-insensitive, a plain object's keys are not. */
const winEnv = (/** @type {Record<string, string | undefined>} */ env, /** @type {string} */ name) => {
  const k = Object.keys(env).find((x) => x.toUpperCase() === name);
  return k ? env[k] : undefined;
};
const winPath = (/** @type {Record<string, string | undefined>} */ env) =>
  String(winEnv(env, "PATH") || "")
    .split(";")
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);

/**
 * Git for Windows' bash launcher, `<Git>\bin\bash.exe`: it sets MSYSTEM and the PATH as Git means them. Found from the
 * first git on the PATH (Git keeps git in `<Git>\cmd`, `<Git>\bin` or `<Git>\mingw64\bin`), then in the usual install
 * folders. Never WSL's `System32\bash.exe`, which runs Linux.
 * @param {{ env?: Record<string, string | undefined>, isFile?: (path: string) => boolean }} [o]
 * @returns {string | null}
 */
export function findGitBash({ env = process.env, isFile = isFileAt } = {}) {
  /** @type {string[]} */
  const tops = [];
  const gitDir = winPath(env).find((d) => isFile(win32.join(d, "git.exe")));
  if (gitDir) tops.push(win32.dirname(gitDir), win32.dirname(win32.dirname(gitDir)));
  for (const [name, under] of /** @type {const} */ ([["PROGRAMFILES", "Git"], ["PROGRAMW6432", "Git"], ["LOCALAPPDATA", "Programs\\Git"]])) {
    const base = winEnv(env, name);
    if (base) tops.push(win32.join(base, under));
  }
  for (const top of tops) {
    const launcher = win32.join(top, "bin", "bash.exe");
    if (isFile(launcher)) return launcher;
  }
  return null;
}

/**
 * The shell the `bash` tool runs (TL-D1): Git Bash, else cmd.exe, on Windows; /bin/bash, else /bin/sh, elsewhere.
 * @param {{ platform?: string, env?: Record<string, string | undefined>, isFile?: (path: string) => boolean }} [o]
 * @returns {Shell}
 */
export function resolveShell({ platform = process.platform, env = process.env, isFile = isFileAt } = {}) {
  if (platform === "win32") {
    const gitBash = findGitBash({ env, isFile });
    if (gitBash) return { kind: "git-bash", name: "Git Bash", file: gitBash };
    return cmdShell(env);
  }
  if (isFile("/bin/bash")) return { kind: "bash", name: "bash", file: "/bin/bash" };
  return { kind: "sh", name: "sh", file: "/bin/sh" };
}

/** Windows' cmd.exe, from its system folder. @param {Record<string, string | undefined>} env @returns {Shell} */
const cmdShell = (env) => ({ kind: "cmd", name: "cmd.exe", file: win32.join(winEnv(env, "SYSTEMROOT") || "C:\\Windows", "System32", "cmd.exe") });

/**
 * The PowerShell the `powershell` tool runs (TL-D4), on Windows only: pwsh when it is on the PATH, else Windows
 * PowerShell 5.1 from System32. Null elsewhere, and on a Windows without either.
 * @param {{ platform?: string, env?: Record<string, string | undefined>, isFile?: (path: string) => boolean }} [o]
 * @returns {PowerShell | null}
 */
export function resolvePowerShell({ platform = process.platform, env = process.env, isFile = isFileAt } = {}) {
  if (platform !== "win32") return null;
  const pwshDir = winPath(env).find((d) => isFile(win32.join(d, "pwsh.exe")));
  if (pwshDir) return { kind: "pwsh", name: "PowerShell 7 (pwsh)", file: win32.join(pwshDir, "pwsh.exe") };
  const legacy = win32.join(winEnv(env, "SYSTEMROOT") || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return isFile(legacy) ? { kind: "powershell", name: "Windows PowerShell 5.1", file: legacy } : null;
}

/** The shell this Filament's `bash` tool runs. */
export const SHELL = Object.freeze(resolveShell());
/** The PowerShell this Filament's `powershell` tool runs; null where there is no such tool. */
export const POWERSHELL = (() => {
  const ps = resolvePowerShell();
  return ps ? Object.freeze(ps) : null;
})();
/**
 * The shell a coding agent runs a command of the `bash` hand's in, where it is not that hand's own (turn-bridge.js
 * LoopCall's `shell`: Grok Build's, acp/grok-shell.js): Git Bash or cmd.exe as this Windows has them; null where it may
 * be any of them or a PowerShell (`any`), or is Git Bash on a Windows Filament finds none on. Left out, the hand's own
 * (`SHELL`).
 * @param {"git-bash" | "cmd" | "any" | undefined} shell
 * @returns {Shell | null}
 */
export function callShell(shell) {
  if (shell === undefined) return SHELL;
  if (shell === "cmd") return SHELL.kind === "cmd" ? SHELL : cmdShell(process.env);
  if (shell !== "git-bash") return null;
  if (SHELL.kind === "git-bash") return SHELL;
  const file = findGitBash();
  return file ? { kind: "git-bash", name: "Git Bash", file } : null;
}
/** The Git Bash a stop scans with (TL-D3) — whichever shell ran the command, since any of them may have started bash. */
const GIT_BASH = SHELL.kind === "git-bash" ? SHELL.file : null;

/**
 * A command as one argument the MSYS runtime reads back exactly (TL-D2). Node leaves an argument without a space
 * unquoted, and MSYS then globs it, expands its braces and `~`, strips its single quotes and splits it at a newline
 * (probed 2026-10-02). In double quotes with every `\` and `"` escaped, 28 hostile strings round-tripped exactly.
 * @param {string} s
 */
export const msysQuote = (s) => `"${String(s).replace(/[\\"]/g, "\\$&")}"`;

/**
 * One word on a POSIX shell's line, as the shell gives it back: as it is when nothing in it is special, else in single
 * quotes.
 * @param {unknown} s
 */
export function shellQuote(s) {
  const v = String(s ?? "");
  return /^[A-Za-z0-9_\/.:=@%+-]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`;
}

/**
 * A program and its arguments as one POSIX shell line, each word as the shell gives it back: what a person is asked
 * about for a terminal an agent wants, and the line such a shell runs (`terminalSpawn`).
 * @param {string} command @param {readonly string[]} args
 */
export const terminalLine = (command, args) => [command, ...args].map(shellQuote).join(" ");

/** cmd.exe's metacharacters, each escaped with a caret (cross-spawn's set). */
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
/** An argument quoted as the C runtime splits a line: backslashes before a quote, and before the closing one, doubled. */
const crtQuoted = (/** @type {string} */ arg) =>
  `"${String(arg)
    .replace(/(?=(\\+?)?)\1"/g, '$1$1\\"')
    .replace(/(?=(\\+?)?)\1$/, "$1$1")}"`;
/**
 * One argument on a cmd.exe line that runs a batch file (TL-D22): quoted as the C runtime splits it — backslashes
 * before a quote, and before the closing one, doubled (cross-spawn's patterns, https://qntm.org/cmd) — then every
 * metacharacter escaped twice: once for the /c line, once for the batch file's own `%*` or `%1`, which cmd parses
 * again. cross-spawn escapes twice only for shims under node_modules\.bin, but npx.cmd and every global npm shim
 * forward `%*` too: escaped once, an `x&y` ran `y` as a second command there (probed 2026-10-02, 16 hostile
 * arguments through a shim in each place; twice, all 16 arrived exactly).
 * @param {string} arg
 */
export const cmdArgument = (arg) => crtQuoted(arg).replace(CMD_META, "^$1").replace(CMD_META, "^$1");
/** One argument of a command cmd.exe runs itself: as it is when plain, else quoted and its metacharacters escaped once. */
const cmdWord = (/** @type {string} */ arg) => (/^[\w@+:./\\-]+$/.test(arg) ? arg : crtQuoted(arg).replace(CMD_META, "^$1"));
/**
 * cmd.exe's arguments for one line, for a spawn with windowsVerbatimArguments (r-hands, 11-12): `/d` — no AutoRun —,
 * then `/s /c` and the line inside the pair of quotes /s strips, so the line's own quotes stay. Without /s cmd.exe
 * keeps a line's quotes only where it holds exactly two: one that starts with a quoted program and quotes an argument
 * too lost its first quote and its last — `"C:\Program Files\nodejs\node.exe" "my script.js"` ran `C:\Program`
 * (probed 11-12: the loop's own cmd.exe and a hook's were started with `/c` alone; the terminal's had the pair). One
 * way for every line Filament hands cmd.exe.
 * @param {string} line
 */
export const cmdLine = (line) => ["/d", "/s", "/c", `"${line}"`];
/**
 * Windows' switch against the folder-first search, by its name (own-programs.js `FOLDER_SWITCH`; not imported from
 * there: that module sets the switch for the process that imports it), set ahead of a batch file's line.
 */
const PATH_ONLY = "set NoDefaultCurrentDirectoryInExePath=1&";
/** cmd.exe's own commands: it runs them itself, before any program of the same name. */
const CMD_BUILTINS = new Set(
  "assoc break call cd chdir cls color copy date del dir dpath echo endlocal erase exit for ftype goto if md mkdir mklink move path pause popd prompt pushd rd rem ren rename rmdir set setlocal shift start time title type ver verify vol".split(
    " ",
  ),
);

/**
 * `base` with `over` laid on it, as the platform reads names: on Windows a name in `over` replaces the one in `base`
 * in any case, so a server's `PATH` replaces the inherited `Path` instead of standing beside it, where which one the
 * lookup or the child read was down to key order.
 * @param {Record<string, string | undefined>} base @param {Record<string, string | undefined> | null | undefined} over
 * @param {string} [platform]
 */
export function withEnv(base, over, platform = process.platform) {
  const out = { ...base };
  if (platform === "win32")
    for (const name of Object.keys(over || {})) for (const k of Object.keys(out)) if (k !== name && k.toUpperCase() === name.toUpperCase()) delete out[k];
  return { ...out, ...(over || {}) };
}

/**
 * How to start a program a settings file names — an MCP server's `command` (TL-D22) — the way a shell finds it. On
 * Windows a bare name is looked up on the PATH with each of PATHEXT's extensions, so `npx` is npx.cmd: Node's spawn
 * tries only .exe and .com, and "command": "npx" from any README failed to start. A batch file (.cmd, .bat) runs
 * through cmd.exe with its arguments escaped for it (`cmdArgument`); `shell: true` would join them unquoted. The
 * folder the program runs in is not searched, as cmd.exe would: a folder Filament opens may be anyone's, so a program
 * in it is named by its path (`./tools/server.cmd`). Not found, the name is spawned as given and fails in Node's
 * words: Node's own search would look in that folder for `<name>.exe`, and does not in a process that has Windows'
 * switch against it, which Filament sets at its start (own-programs.js). Nor does the batch file's own cmd.exe look
 * there for what the file starts by a bare name (`startFound`, `own`). Elsewhere it is spawned as given.
 * @param {string} command @param {readonly string[]} args
 * @param {{ cwd: string, env?: Record<string, string | undefined>, platform?: string, isFile?: (path: string) => boolean }} o
 * @returns {{ file: string, args: string[], verbatim: boolean }}  `verbatim`: spawn with windowsVerbatimArguments
 */
export function programSpawn(command, args, { cwd, env = process.env, platform = process.platform, isFile = isFileAt }) {
  const plain = { file: command, args: [...args], verbatim: false };
  if (platform !== "win32" || !command) return plain;
  const file = findProgram(command, { cwd, env, isFile });
  return file ? startFound(file, args, env, { own: true }) : plain;
}

/**
 * The file `programSpawn` starts for a program's name, or null where nothing answers to it: on Windows as a shell
 * finds it (`findProgram`); elsewhere a path where it points, a bare name on the PATH.
 * @param {string} command
 * @param {{ cwd: string, env?: Record<string, string | undefined>, platform?: string, isFile?: (path: string) => boolean }} o
 * @returns {string | null}
 */
export function programFile(command, { cwd, env = process.env, platform = process.platform, isFile = isFileAt }) {
  if (!command) return null;
  if (platform === "win32") return findProgram(command, { cwd, env, isFile });
  if (command.startsWith("/")) return isFile(command) ? command : null;
  for (const dir of command.includes("/") ? [cwd] : String(env.PATH || "").split(":").filter(Boolean)) {
    const file = join(dir, command);
    if (isFile(file)) return file;
  }
  return null;
}

/**
 * How a terminal an agent asks for starts (ACP's `terminal/create` with arguments, the bug report's H16): each argument
 * arrives as it was sent. Elsewhere than Windows a POSIX shell runs `terminalLine`, so a builtin runs too. On Windows
 * one of cmd.exe's own commands (`echo`, `dir`) runs on a cmd.exe line, its arguments quoted and escaped once; any
 * other name starts as `programSpawn` starts it, found on the PATH, then in the folder it runs in, where cmd.exe would
 * find it too (a project's `gradlew`). Not found, it is spawned as given and fails in Node's words.
 * @param {string} command @param {readonly string[]} args
 * @param {{ cwd: string, env?: Record<string, string | undefined>, platform?: string, isFile?: (path: string) => boolean }} o
 * @returns {{ file: string, args: string[], verbatim: boolean }}  `verbatim`: spawn with windowsVerbatimArguments
 */
export function terminalSpawn(command, args, { cwd, env = process.env, platform = process.platform, isFile = isFileAt }) {
  if (platform !== "win32") return { file: "/bin/sh", args: ["-c", terminalLine(command, args)], verbatim: false };
  if (CMD_BUILTINS.has(command.toLowerCase())) {
    const line = [command, ...args.map(cmdWord)].join(" ");
    return { file: winEnv(env, "COMSPEC") || "cmd.exe", args: cmdLine(line), verbatim: true };
  }
  const file = command ? findProgram(command, { cwd, env, isFile, here: true }) : null;
  return file ? startFound(file, args, env) : { file: command, args: [...args], verbatim: false };
}

/**
 * The file a program's name opens on Windows, as a shell finds it: a bare name on the PATH with each of PATHEXT's
 * extensions (then in the folder it runs in, with `here`), a path where it points. Null when nothing answers to it.
 * @param {string} command
 * @param {{ cwd: string, env: Record<string, string | undefined>, isFile: (path: string) => boolean, here?: boolean }} o
 * @returns {string | null}
 */
function findProgram(command, { cwd, env, isFile, here = false }) {
  const exts = String(winEnv(env, "PATHEXT") || ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const names = exts.includes(win32.extname(command).toLowerCase()) ? [command] : exts.map((e) => command + e);
  const where = /[\\/:]/.test(command) ? [win32.resolve(cwd)] : [...winPath(env), ...(here ? [win32.resolve(cwd)] : [])];
  for (const dir of where)
    for (const name of names) {
      const file = win32.resolve(dir, name);
      if (isFile(file)) return file;
    }
  return null;
}

/**
 * A program found on Windows, as it starts: an .exe as itself, a batch file through cmd.exe with its arguments escaped
 * for it (`cmdArgument`).
 * `own`: one of Filament's own programs — an MCP server, a language server, a dashboard's command, a script watcher's
 * (`programSpawn`) —, whose cmd.exe sets Windows' switch before the file runs (r-hands, 11-12). cmd.exe looks for a
 * bare name in the folder it runs in before the PATH, and a shim starts its interpreter by one: npm's, with no
 * node.exe beside it, runs `node`. In a project's folder that started the folder's own `node.cmd` as the person
 * (probed 11-12: a shim calling `node`, a `node.cmd` in the folder that wrote a file — written; with the switch, not,
 * and the PATH's node ran). The switch Filament sets for its own process (own-programs.js) never reached this cmd.exe:
 * the hands' environment is a list of names (hands.js `safeEnv`) and the switch is not on it. cmd.exe reads it from
 * its own environment at each search, so the line sets it first, here, for every caller; the batch file's exit code
 * and its arguments come through as they did (probed with `exit /b`, a last command's code, npm's own shim and 16
 * hostile arguments). What the file starts inherits it, as Filament's own process has it. An agent's terminal
 * (`terminalSpawn`) goes without: its command is a shell's, which finds a folder's program as the person's does.
 * @param {string} file @param {readonly string[]} args @param {Record<string, string | undefined>} env
 * @param {{ own?: boolean }} [o]
 * @returns {{ file: string, args: string[], verbatim: boolean }}
 */
function startFound(file, args, env, { own = false } = {}) {
  if (!/\.(cmd|bat)$/i.test(file)) return { file, args: [...args], verbatim: false };
  const line = [file.replace(CMD_META, "^$1"), ...args.map(cmdArgument)].join(" ");
  return { file: winEnv(env, "COMSPEC") || "cmd.exe", args: cmdLine(`${own ? PATH_ONLY : ""}${line}`), verbatim: true };
}

/**
 * The variable that marks a shell started on Windows and everything it starts (TL-D3): `FILAMENT_SHELL_<16 hex>=1`.
 * A shell started inside another keeps the outer's tag beside its own (hands' `safeEnv` lets the tags through), so
 * stopping the outer one stops the inner one's processes too — an agent running Filament's own tests is that case.
 */
export const SHELL_TAG = /^FILAMENT_SHELL_[0-9a-f]{16}$/;

/** A PowerShell script's temporary file: `filament-ps-<base36 time>-<4 chars>.ps1`, in the system's temp folder. */
export const PS_SCRIPT_NAME = /^filament-ps-[0-9a-z]+-[0-9a-z]+\.ps1$/;
const PS_ARGS = Object.freeze(["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"]);
/**
 * The fixed command a PowerShell script runs under (TL-D4, probed 2026-10-02). The script is dot-sourced from a file:
 * `-EncodedCommand` writes errors as `#< CLIXML` and repeats the whole script in each Write-Error, and `-Command -`
 * reads stdin in the OEM code page and line by line. From a file, errors are plain text with the script's own line
 * numbers, and `using` may open it. Output is UTF-8, progress records are off. The exit code is `-Command`'s: `exit N`
 * gives N, a script whose last command failed gives 1 (the file's last line records that `$?`), else 0.
 * @param {string} file
 */
const psCommand = (file) =>
  [
    "$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; $OutputEncoding = [Text.Encoding]::UTF8; $FILAMENT_OK = $null",
    `. '${file.replaceAll("'", "''")}'; $FILAMENT_RAN = $?`,
    "if ($FILAMENT_OK -eq $false) { exit 1 } elseif ($null -ne $FILAMENT_OK) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } elseif (-not $FILAMENT_RAN) { exit 1 } else { exit 0 }",
  ].join("\n");
/**
 * The script as its file holds it: a BOM (5.1 reads a file without one in the ANSI code page), then a blank line — a
 * trailing backtick continues onto it, not onto the record — and the line that records the last command's `$?`.
 * @param {string} script
 */
export const psScriptText = (script) => `\uFEFF${script}\n\n$FILAMENT_OK = $?\n`;

/**
 * How a command is spawned in `shell`. Windows gets the command line verbatim: cmd.exe does not read the C runtime's
 * `\"` quoting Node would add — it gets the line as every cmd.exe of Filament's does (`cmdLine`) —, and Git Bash gets
 * `msysQuote`'s; `argv0` keeps the launcher's own path (it has a space) out of the line. POSIX shells lead a process
 * group, so a stop takes the group.
 * @param {Shell | PowerShell} shell @param {string} command @param {string | null} scriptFile  PowerShell's
 * @returns {{ args: string[], options: import("node:child_process").SpawnOptions }}
 */
function invocation(shell, command, scriptFile) {
  switch (shell.kind) {
    case "git-bash":
      return { args: ["-c", msysQuote(command)], options: { windowsVerbatimArguments: true, argv0: "bash" } };
    case "cmd":
      return { args: cmdLine(command), options: { windowsVerbatimArguments: true } };
    case "pwsh":
    case "powershell":
      return { args: [...PS_ARGS, psCommand(/** @type {string} */ (scriptFile))], options: {} };
    default:
      return { args: ["-c", command], options: { detached: true } };
  }
}

/** The watcher that ends Filament's commands where Filament ends without stopping them (shell-reaper.js). */
export const REAPER_SCRIPT = fileURLToPath(new URL("./shell-reaper.js", import.meta.url));
/**
 * What the watcher is told: a command started, done with, or its shell ended; and the file it says what it stopped in.
 * @typedef {{ add: object } | { drop: string } | { ended: string, at: number } | { report: string }} WatchLine
 */
/** The data folder's file the watcher says in what it stopped (server.js `watcherReports`, `reapedWords`). */
export const SHELLS_REAPED = "shells-reaped.json";
/** How long a watcher that ended by itself is not started again: one that cannot run is not started at every command. */
const WATCHER_RETRY_MS = 60_000;
/**
 * The watcher, once started; the commands it holds; the file it reports in and what hears of its faults (`watcherReports`).
 * `retryAt`: no watcher is started before this. `script`: its program.
 * @type {{ proc: import("node:child_process").ChildProcess | null, listed: Map<string, any>, report: string, log: (level: string, text: string) => void, retryAt: number, script: string }}
 */
const watcher = { proc: null, listed: new Map(), report: "", log: () => {}, retryAt: 0, script: REAPER_SCRIPT };
/**
 * How the watcher is started: Filament's own program as Node — the desktop app's told so — on its script.
 * @param {string} script @param {import("../../core/runtime.js").Runtime} [runtime] @param {NodeJS.ProcessEnv} [env]
 */
export const watcherLaunch = (script, runtime = RUNTIME, env = process.env) => ({
  command: runtime.execPath,
  args: [script],
  options: {
    detached: true,
    stdio: /** @type {import("node:child_process").StdioOptions} */ (["pipe", "ignore", "pipe"]),
    windowsHide: true,
    env: runtime.electron ? { ...env, ELECTRON_RUN_AS_NODE: "1" } : env,
  },
});
/** A line to the watcher that runs, if one does. @param {WatchLine} line */
const send = (line) => {
  try {
    watcher.proc?.stdin?.write(`${JSON.stringify(line)}\n`);
  } catch {}
};
/**
 * The watcher started: once for each Filament, detached, so no end of Filament's ends it (the desktop app's too: probed
 * 11-27, the main process killed, a detached child of its server lived on and heard its stdin end), and never what keeps
 * Filament running; told where it reports and every command listed. It ends only once Filament has, so one that ends
 * while Filament runs is a fault: said in Filament's log with what it printed, and started again no sooner than
 * WATCHER_RETRY_MS on. → whether one runs.
 */
function startWatcher() {
  if (Date.now() < watcher.retryAt) return false;
  let proc;
  try {
    const { command, args, options } = watcherLaunch(watcher.script);
    proc = spawn(command, args, options);
  } catch (/** @type {any} */ e) {
    watcher.retryAt = Date.now() + WATCHER_RETRY_MS;
    watcher.log("warn", `shells: the watcher that ends Filament's commands where Filament ends without stopping them could not start (${String(e?.message || e).slice(0, 200)})`);
    return false;
  }
  let said = "";
  proc.stderr?.on("data", (d) => (said = `${said}${d}`.slice(-600)));
  proc.on("error", () => {});
  proc.stdin?.on("error", () => {});
  proc.once("exit", (code, signal) => {
    if (watcher.proc !== proc) return;
    watcher.proc = null;
    watcher.retryAt = Date.now() + WATCHER_RETRY_MS;
    const words = said.trim().replace(/\s+/g, " ").slice(-300);
    watcher.log(
      "warn",
      `shells: the watcher that ends Filament's commands where Filament ends without stopping them ended by itself (${signal || `code ${code}`})${words ? `: ${words}` : ""}; it starts again at a command from ${WATCHER_RETRY_MS / 1000} s on`,
    );
  });
  proc.unref();
  for (const s of [proc.stdin, proc.stderr]) /** @type {any} */ (s)?.unref?.();
  watcher.proc = proc;
  if (watcher.report) send({ report: watcher.report });
  for (const add of watcher.listed.values()) send({ add });
  return true;
}
/**
 * A line to the watcher, started where none runs and a command is listed: where none can be, the commands are
 * Filament's own stop's alone to end, and those still listed are told the next one. With nothing listed none is
 * started: a watcher starts knowing only what is listed, so a drop is nothing to it.
 * @param {WatchLine} line
 */
function toWatcher(line) {
  const p = watcher.proc;
  if (!p || p.exitCode !== null || p.signalCode !== null || p.stdin?.destroyed) {
    watcher.proc = null;
    if (!watcher.listed.size || !startWatcher()) return;
  }
  send(line);
}
/**
 * Where the watcher says what it stopped at an end of Filament's that did not stop them, for the next start to tell
 * (`reapedWords`), and what hears of its faults. `script`: its program, for its own tests.
 * @param {{ file?: string, log?: (level: string, text: string) => void, script?: string }} o
 */
export function watcherReports({ file, log, script }) {
  if (log) watcher.log = log;
  if (script) watcher.script = script;
  if (file === undefined) return;
  watcher.report = file;
  if (watcher.proc) send({ report: file });
}
/**
 * What the watcher said it stopped at Filament's last end, in words for its log; the report is gone once read. Null
 * where there is none.
 * @param {string} file @returns {string | null}
 */
export function reapedWords(file) {
  let r;
  try {
    r = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  } finally {
    try {
      removeFileSync(file);
    } catch {}
  }
  const n = Number(r?.commands) || 0;
  const k = Number(r?.processes) || 0;
  const when = Number.isFinite(r?.at) ? new Date(r.at).toISOString() : "at its last end";
  const left = typeof r?.left === "string" && r.left ? `; it could not tell whether all of them ended: ${r.left.slice(0, 300)}` : "";
  return `shells: Filament ended ${when} without stopping ${n} command${n === 1 ? "" : "s"}; the watcher it leaves for that stopped them${k ? `, with ${k} process${k === 1 ? "" : "es"} they left running` : ""}${left}`;
}
/**
 * What Filament told the watcher, written through, for Filament's stop to wait for before its process ends: a line
 * still on its way then never reaches it, and a command a stop ended was looked for again. → once written, or after `ms`.
 * @param {number} [ms]
 */
export function flushWatcher(ms = 1_000) {
  const stdin = watcher.proc?.stdin;
  if (!stdin || stdin.destroyed) return Promise.resolve();
  return new Promise((done) => {
    const t = setTimeout(done, ms);
    t.unref?.();
    try {
      // An empty line, which it skips: written once all before it are.
      stdin.write("\n", () => {
        clearTimeout(t);
        done(undefined);
      });
    } catch {
      done(undefined);
    }
  });
}
/** How many listings with the watcher there have been: each one's key ends with its own count. */
let listings = 0;
/**
 * A command started, listed with the watcher, which ends it where Filament ends without stopping it (shell-reaper.js):
 * its tag and its shell's id on Windows, its process group elsewhere, and when it started. Its key is `key` and a
 * count of its own: a process group's id may be a later command's once the group is empty, and a drop of the earlier
 * one never lets the later one go. → `ended` (its shell ended: when, kept, so no process given its id since is taken
 * for it), `stopping` (a stop of it begins: it is listed again where it was let go) and `done` (it needs no more
 * stopping).
 * @param {{ key: string, tag?: string, pid?: number, group?: number, at: number }} add
 */
export function listWithWatcher(add) {
  /** @type {typeof add & { ended?: number }} */
  const e = { ...add, key: `${add.key}#${++listings}` };
  const list = () => {
    watcher.listed.set(e.key, e);
    toWatcher({ add: e });
  };
  list();
  return {
    ended: () => {
      e.ended ??= Date.now();
      if (watcher.listed.has(e.key)) toWatcher({ ended: e.key, at: e.ended });
    },
    stopping: () => {
      if (!watcher.listed.has(e.key)) list();
    },
    done: () => {
      if (watcher.listed.delete(e.key)) toWatcher({ drop: e.key });
    },
  };
}

/**
 * Start `command` in `shell`, in `cwd`, stdin closed and both output streams piped. Answers the process and `stop`,
 * which stops it with everything it started, kept among the ends under way until it is carried out (kill-tree.js
 * `endsCarriedOut`): a command whose stop a chat's delete, a kill, its turn's stop or its ceiling began has often left
 * Filament's lists already, and Filament's stop waits for it all the same (t-idle-eperm). A PowerShell script goes
 * through a temporary file, removed when the process exits. Throws when the shell cannot be spawned at all.
 * @param {Shell | PowerShell} shell @param {string} command
 * @param {{ cwd: string, env: Record<string, string | undefined>, platform?: string }} o
 */
export function startCommand(shell, command, { cwd, env, platform = process.platform }) {
  const tag = platform === "win32" ? `FILAMENT_SHELL_${randomBytes(8).toString("hex")}` : null;
  const ps = shell.kind === "pwsh" || shell.kind === "powershell";
  const scriptFile = ps ? join(tmpdir(), `filament-ps-${Date.now().toString(36)}-${randomBytes(3).toString("hex").slice(0, 4)}.ps1`) : null;
  const removeScript = () => {
    if (scriptFile)
      try {
        removeFileSync(scriptFile);
      } catch {}
  };
  // Its owner's alone (pwsh runs on Linux too, whose temp folder is every account's): the script is the command.
  if (scriptFile) writeFileSync(scriptFile, psScriptText(command), { encoding: "utf8", mode: 0o600 });
  const { args, options } = invocation(shell, command, scriptFile);
  let proc;
  const at = Date.now();
  try {
    proc = spawn(shell.file, args, { cwd, env: tag ? { ...env, [tag]: "1" } : env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, ...options });
  } catch (e) {
    removeScript();
    throw e;
  }
  // Listed with the watcher while a stop of Filament's would end it: until its shell ends with no stop under way (what
  // it left running then is no stop's but one Filament may begin later, which lists it again), or a stop ended it all.
  // A stop that could not tell leaves it for the watcher.
  const watched = proc.pid ? listWithWatcher({ key: tag || `group-${proc.pid}`, at, pid: proc.pid, ...(tag ? { tag } : { group: proc.pid }) }) : null;
  // Elsewhere than Windows its shell leads a process group, which a stop signals while it is the command's.
  const group = platform !== "win32" && proc.pid ? commandGroup(proc.pid) : null;
  let stopping = false;
  /** When its shell was seen to end. @type {number | null} */
  let exitedAt = null;
  proc.once("exit", () => {
    exitedAt = Date.now();
    group?.shellEnded();
    watched?.ended();
    if (!stopping) watched?.done();
  });
  proc.once("error", () => watched?.done());
  if (scriptFile) {
    proc.once("exit", removeScript);
    proc.once("error", removeScript);
  }
  // A stopped command's output pipes are let go once the stop's first kill has run: a process no stop reaches (one that
  // cleared its environment, so carries no tag, or left the process group) holds no Filament handle open, and its next
  // write fails on the broken pipe — while the passes after it, longer under load, still look for what lives on. It
  // answers what the stop could not tell it ended ("" for nothing), for its caller's log.
  const letGo = () => {
    proc.stdout?.destroy();
    proc.stderr?.destroy();
  };
  // Kept among the ends under way until carried out, for Filament's own stop to wait on (kill-tree.js `endsCarriedOut`).
  /** @returns {Promise<string>} */
  const stop = () => keepEnding(carry());
  /** @returns {Promise<string>} */
  const carry = async () => {
    stopping = true;
    // Elsewhere than Windows, its process group at once, while it is the command's (`commandGroup`): one seen empty
    // since its shell ended may be another's by now, and is signalled no more.
    if (platform !== "win32") {
      group?.kill("SIGKILL");
      letGo();
      watched?.done();
      return "";
    }
    // A stop after its shell ended (exec's at every end, a kept background shell's at the shutdown, bash_kill's) ends
    // what the shell left: Filament's end meanwhile leaves that to the watcher.
    watched?.stopping();
    // A Windows shell outside MSYS leaves what it started nobody's child once it ends, carrying a tag MSYS cannot read (a
    // program PowerShell's Start-Process or cmd's start ran): its children made while it ran are looked for in Windows'
    // table once its end is seen, whenever that comes (`stopTree`). A Git Bash's are MSYS's, which its tag finds.
    const outside = shell.kind !== "git-bash" && proc.pid ? () => ({ pid: Number(proc.pid), at, ended: Number(exitedAt) }) : null;
    const left = await stopTree(proc, tag, at, letGo, outside);
    letGo();
    if (!left) watched?.done();
    return left;
  };
  return { proc, stop };
}

/** How often a POSIX command's process group is looked at once its shell has ended, until it is seen empty. */
const GROUP_LOOK_MS = 500;

/**
 * A POSIX command's process group, led by its shell `pid` (spawned `detached`), as a stop signals it: the command's
 * while Node has not seen the shell end — Node holds the shell's id until then —; from that end, only while the group
 * has held a process at every look — as the shell ends, every GROUP_LOOK_MS after, and just before a signal. The system
 * gives no group's id to another while the group holds a process; once seen empty it may, a later command's among
 * them, so the group is never signalled again. `signal`: the system's kill (`process.kill`), for tests.
 * @param {number} pid @param {{ signal?: (pid: number, sig: NodeJS.Signals | 0) => unknown, every?: number }} [o]
 */
export function commandGroup(pid, { signal = (p, sig) => process.kill(p, sig), every = GROUP_LOOK_MS } = {}) {
  /** "runs" while its shell is not seen to end; "held" while the group has held a process at every look since. */
  let state = /** @type {"runs" | "held" | "gone"} */ ("runs");
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let timer;
  const holds = () => {
    try {
      signal(-pid, 0);
      return true;
    } catch (/** @type {any} */ e) {
      // One the system refuses to signal holds a process all the same.
      return e?.code === "EPERM";
    }
  };
  const look = () => {
    if (state !== "held" || holds()) return;
    state = "gone";
    clearInterval(timer);
  };
  return {
    /** Its shell's end, seen. */
    shellEnded: () => {
      if (state !== "runs") return;
      state = "held";
      look();
      if (state !== "held") return;
      timer = setInterval(look, every);
      timer.unref?.();
    },
    /** `sig` sent to the group where it is the command's. → whether it was. @param {NodeJS.Signals} sig */
    kill: (sig) => {
      look();
      if (state === "gone") return false;
      try {
        signal(-pid, sig);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/**
 * One pass of the stop (TL-D3), in bash builtins only (no PATH is needed): every process MSYS knows whose environment
 * carries the tag `$1`. One that runs the MSYS runtime is killed there and then the MSYS way — kill -9 waits out a
 * fork in progress, where taskkill killed the parent mid-fork and left the half-born child running for good, invisible
 * to MSYS and lost to Windows' tree (probed: 2 of 8 stops of a forking loop leaked one; none this way). A Windows
 * program a bash started (node, npm) is not killed here but named by its Windows id, for its tree's end (kill-tree.js
 * `endWindowsTrees`) to take with the processes it started, which MSYS never sees. Which of the two a process is, its
 * open files say first: only a process of the MSYS runtime lists them (MSYS asks the process itself, and refuses the
 * question for a Windows program: msys2-runtime 3.4.10's `commune_request`). One that lists none — a Windows program, or
 * an MSYS process with nothing open — is told by its maps, which hold msys-2.0.dll where it runs the runtime: MSYS takes
 * some 0.25 s to write a process's maps (it walks the process's heaps and threads; measured 12-02, the same with any
 * environment), against under a millisecond for its open files, so a pass through a loop that forks as fast as it can
 * would spend a second on each four forks it found, while the loop forked on.
 *
 * A process MSYS made before the time of the file `$2` is passed over unread: the command's start made the tag, so no
 * process older than it carries it. MSYS reads another MSYS process's environment and open files by asking the process
 * itself, and gives up on one that does not answer only after a second (msys2-runtime 3.4.10's `commune_request`, its
 * 1000 ms `ReadPipeOverlapped`) — longer under load —, leaving one more of its threads waiting there: an MSYS `sh` wedged
 * since 11-23, one thread spinning and every answer waiting on its process lock, took 1 s of each pass (1.15 s idle,
 * 12-02) and held 64,033 such threads. The age is its /proc folder's time, the start MSYS gave it in whole seconds, which
 * no question to the process reads. With no file at `$2`, none is passed over. The MSYS ids in `$3`, a pass cut while
 * on each (`Scan`), are looked at last, in their order, so a process that never answers holds up none after it.
 * ".<id>" begins the look at each process, by its MSYS id, so a pass that goes quiet is stuck on the one it named last
 * or on its own start, never one still walking a long table; "msys<id>" stands for each killed; "end", its last line,
 * says the pass looked through every process (one whose bash never started prints nothing).
 */
const TAG_STOP =
  'l() { echo ".${d#/proc/}"; [ "$d" -ot "$2" ] && return; while IFS= read -r -d "" v; do if [ "$v" = "$1=1" ]; then rt=; for f in "$d"/fd/[0-9]*; do [ "$f" != "$d/fd/[0-9]*" ] && rt=1; break; done; [ -n "$rt" ] || while read -r m; do case "$m" in *msys-2.0.dll*) rt=1; break;; esac; done 2>/dev/null < "$d/maps"; if [ -n "$rt" ]; then kill -9 "${d#/proc/}" 2>/dev/null; echo "msys${d#/proc/}"; else read -r w < "$d/winpid"; echo "$w"; fi; break; fi; done 2>/dev/null < "$d/environ"; }; for d in /proc/[0-9]*; do case " $3 " in *" ${d#/proc/} "*) ;; *) l "$@";; esac; done; for p in $3; do d=/proc/$p; [ -d "$d" ] && l "$@"; done; echo end';
/**
 * How long the first pass of TAG_STOP may go quiet; each pass after it may go this much longer (a machine under load
 * starts Git Bash slowly). A pass says each process it begins to look at and each it kills — one through a loop that
 * forked as fast as it could killed 67 in 1.2 s (12-02) —, so it goes quiet only for its Git Bash's start or its look
 * at one process, and one silent this long is taken for hung, and the next round looks again. A pass still walking or
 * still killing goes on, however long the walk: under 128 CPU-bound processes on 32 cores (12-02) Git Bash took 1.6 to
 * 6.7 s to start and a pass 2.7 to 6 s to walk 40 processes, up to 4.5 s of it on one MSYS process that never answers
 * (1 s idle; TAG_STOP passes over one older than the command, and looks last at one a pass was cut on, `stuck`); a
 * pass that said nothing until it found the tag was cut there in three stops of five before it reached the forks,
 * which lived 7 to 17 s into the stop where they otherwise ended within 4 s. A cut ends the pass's tree, Git Bash's
 * launcher with the bash under it (`stopTagged`), beside the next pass.
 */
const SCAN_QUIET_MS = 5_000;
/** How long the stop waits, after its kill, to see the shell it spawned end. */
const GONE_MS = 2_000;
/** The longest a stop of a command takes (TL-D3): on Windows its passes' time and the last one's kill; elsewhere a moment. */
export const STOP_MS = SHELL_STOP_MS;
/**
 * How long a Windows stop's passes go on: those through a loop that forked as fast as it could took 3.5 s idle (12-02),
 * the rest is a loaded machine's. The last pass's kill (TASKKILL_MS), its wait for the shell's end and the wait after
 * its direct kill (GONE_MS each) end by STOP_MS.
 */
const PASSES_MS = STOP_MS - TASKKILL_MS - 2 * GONE_MS;
/** How many rounds of a pass and its kill a Windows stop takes at most: that forking loop's took three. */
const STOP_ROUNDS = 5;

/**
 * One pass's look: each tagged process it found (`seen`: "msys<id>" for one it killed the MSYS way, the Windows id of
 * a program), the Windows programs among them — each by its Windows id and, where the look named it, the moment it
 * did (`notAfter`: a process under that id made later is another) —, and whether it can be believed (`sure`: its
 * "end" came through; false where the pass was cut — it went quiet, or ran into the passes' end —, or its bash could
 * not start or died before its end, so finding nothing says nothing of what still runs), and, where it was cut while
 * looking at one process, that process's MSYS id (`stuck`), for the passes after it to look at last.
 * @typedef {{ seen: string[], programs: import("./proc-tree.js").Root[], sure: boolean, stuck?: string }} Scan
 */

/** A file TAG_STOP's age test reads its time from: `filament-since-<8 hex>`, in the system's temp folder. */
export const SINCE_FILE_NAME = /^filament-since-[0-9a-f]{8}$/;

/**
 * A file whose time is `since` (ms since the epoch) in the whole seconds MSYS gives a process's start, for TAG_STOP's
 * age test while a pass runs: "" where there is no `since` or the file cannot be made — then no process is passed over.
 * @param {number | undefined} since @returns {string}
 */
const sinceFile = (since) => {
  if (!since || since <= 0) return "";
  const file = join(tmpdir(), `filament-since-${randomBytes(4).toString("hex")}`);
  try {
    writeFileSync(file, "", { flag: "wx" });
    const s = Math.floor(since / 1000);
    utimesSync(file, s, s);
    return file;
  } catch {
    try {
      removeFileSync(file);
    } catch {}
    return "";
  }
};

/**
 * Run one pass of TAG_STOP for `tag`, cut where it goes quiet for `quietMs`, or at `until`, the passes' end (on
 * performance.now()'s clock, which no change of the system's time moves): what it found (`Scan`). `named` is handed
 * the Windows ids each piece of its output names, as it comes. No process MSYS made before `since` (ms since the epoch)
 * is looked at; those whose MSYS ids are in `last` are looked at after every other. A cut pass answers at once, its
 * tree — Git Bash's launcher and the bash under it — ended beside what comes next, kept among the ends under way.
 * @param {string} tag @param {string} gitBash @param {number} until @param {number} [quietMs]
 * @param {(pids: string[]) => void} [named] @param {{ since?: number, last?: string[] }} [o]
 * @returns {Promise<Scan>}
 */
export const stopTagged = (tag, gitBash, until, quietMs = SCAN_QUIET_MS, named, { since, last = [] } = {}) =>
  new Promise((done) => {
    let out = "";
    /** Where the output not yet handed to `named` starts: a line may come in two pieces. */
    let told = 0;
    let over = false;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const age = sinceFile(since);
    /** @param {boolean} closed  the pass ended by itself */
    const finish = (closed) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      if (age)
        try {
          removeFileSync(age);
        } catch {}
      const lines = out.split(/\s+/).filter(Boolean);
      const seen = lines.filter((w) => w !== "end" && !w.startsWith("."));
      // Cut, it was stuck on the process it named last, where its last line names one.
      const on = closed ? "" : lines.at(-1) || "";
      done({ seen, programs: seen.filter((w) => /^\d+$/.test(w)).map((w) => ({ pid: Number(w) })), sure: closed && lines.includes("end"), ...(on.startsWith(".") ? { stuck: on.slice(1) } : {}) });
    };
    const cutPass = () => {
      // Its tree is ended, not the launcher alone, which leaves the bash it started running: one blocked on its question
      // to an MSYS process that never answers stays as long as that process, a thread of MSYS's waiting there for each.
      // The end goes on beside the round, kept among the ends under way (kill-tree.js `killTree`, KILL_MS at most): one
      // begun at the passes' end is over by STOP_MS.
      if (scan) void killTree(scan);
      // Its output pipe is let go at once: the bash held it, and the process of Filament, or of a test, with it, while it
      // scanned on (11-11) — until its end, or, where its end could not run, until its next line met the pipe let go.
      scan?.stdout?.destroy();
      finish(false);
    };
    const quiet = () => {
      clearTimeout(timer);
      if (!over) timer = setTimeout(cutPass, Math.max(0, Math.min(quietMs, until - performance.now())));
    };
    quiet();
    /** @type {import("node:child_process").ChildProcess | undefined} */
    let scan;
    try {
      // spawn, not execFile: execFile passes on neither argv0 nor the verbatim line's need for it.
      scan = spawn(gitBash, ["-c", msysQuote(TAG_STOP), "_", tag, msysQuote(age.replace(/\\/g, "/")), msysQuote(last.join(" "))], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, windowsVerbatimArguments: true, argv0: "bash" });
      scan.stdout?.on("data", (d) => {
        out += d;
        const whole = out.lastIndexOf("\n") + 1;
        if (named && whole > told) {
          const pids = out.slice(told, whole).split(/\s+/).filter((w) => /^\d+$/.test(w));
          told = whole;
          if (pids.length) named(pids);
        }
        quiet();
      });
      // Ended by itself, it is believed where its "end" came through: its exit is its last read's, which a process
      // gone meanwhile fails.
      scan.on("close", () => finish(true));
      scan.on("error", () => finish(false));
    } catch {
      finish(false);
    }
  });

/** @typedef {import("./kill-tree.js").Kill} Kill */

/**
 * Each Windows id ended with its tree (kill-tree.js `endWindowsTrees`), given `waitMs` (TASKKILL_MS).
 * @param {import("./proc-tree.js").Root[]} roots @param {number} [waitMs] @returns {Promise<Kill>}
 */
export const endTreesOf = (roots, waitMs = TASKKILL_MS) => endWindowsTrees(roots, { waitMs });

/** The least time a tree's end during a pass is begun with: one with less is left to the round's kill. */
const PASS_END_MS = 1_000;
/**
 * How long before its command began a process may seem made, by the system's clock, and still carry its tag: the clock
 * set back while the command runs (a sync after sleep, a hand) sets its forks' starts back with it.
 */
const CLOCK_SLACK_MS = 10 * 60_000;

/**
 * A round's look for `tag` (`stopTagged`, given longer to go quiet each round), each Windows program it names
 * ended with its tree soon after it is named, as the moment it was named: one ended only at the pass's end — up to
 * PASSES_MS later — may have ended meanwhile, its id another process's by then. One tree's end runs at a time: those
 * named while it runs go to the next, together. Each is given no more than the passes have left (`until`, on
 * performance.now()'s clock): past it, the round's kill takes them, with the time kept for it. `at`, when the command
 * began (ms since the epoch): no process made a CLOCK_SLACK_MS or more before it is looked at; `last`, the MSYS ids
 * looked at after every other. → the look, its `programs` the ones whose end did not run through, for the round's kill
 * to take again.
 * @param {string} tag @param {string} gitBash @param {number} round @param {number} until
 * @param {{ at?: number, last?: string[] }} [o]
 * @returns {Promise<Scan>}
 */
export async function tagRound(tag, gitBash, round, until, { at, last } = {}) {
  /** @type {import("./proc-tree.js").Root[]} */
  let named = [];
  /** @type {import("./proc-tree.js").Root[]} */
  const missed = [];
  let ending = Promise.resolve();
  const next = async () => {
    const roots = named;
    named = [];
    if (!roots.length) return;
    const left = until - performance.now();
    if (left < PASS_END_MS || !(await endTreesOf(roots, Math.min(TASKKILL_MS, left))).through) missed.push(...roots);
  };
  const look = await stopTagged(
    tag,
    gitBash,
    until,
    SCAN_QUIET_MS * (round + 1),
    (pids) => {
      const now = Date.now();
      named.push(...pids.map((p) => ({ pid: Number(p), notAfter: now })));
      ending = ending.then(next);
    },
    { since: at ? at - CLOCK_SLACK_MS : undefined, last },
  );
  await ending;
  return { ...look, programs: missed };
}

/** Whether the process Node spawned has ended. @param {import("node:child_process").ChildProcess} proc */
const ended = (proc) => proc.pid == null || proc.exitCode !== null || proc.signalCode !== null;

/**
 * Whether `proc` ends within `ms` (at once where it has). @param {import("node:child_process").ChildProcess} proc
 * @param {number} ms @returns {Promise<boolean>}
 */
const goneWithin = (proc, ms) =>
  ended(proc)
    ? Promise.resolve(true)
    : new Promise((done) => {
        const on = () => {
          clearTimeout(timer);
          done(true);
        };
        const timer = setTimeout(() => {
          proc.off("exit", on);
          done(ended(proc));
        }, ms);
        proc.once("exit", on);
      });

/**
 * The Windows stop's rounds (TL-D3), each with what it is given: `scan` looks for the tagged processes, killing the
 * MSYS ones (TAG_STOP), handed its round, the passes' end and the MSYS ids to look at last — each a look before it was
 * cut on (`stuck`), the one cut on most lately last of all, so one that never answers holds up neither the processes
 * after it nor another put last before it, and one merely slow is still looked at, given the round's longer quiet;
 * `kill` ends the tagged Windows programs and the shell
 * while it lives, each with its tree (`endTreesOf`); `gone` waits to see the shell end. A round is made again:
 * - while its look still finds any (a fork that kill -9 waited out is the next pass's);
 * - while its look could not be believed (it was cut or ran out of time under load: finding nothing there said
 *   nothing — the 11-26 full suite's copies-route, whose shell, bash and node lived on);
 * - while its kill did not run through (one cut while it walked the shell's tree leaves what it had not reached,
 *   which carries the tag for the next look);
 * - while its look began before the shell ended: what the shell started once the look had passed is the next look's
 *   (a command still coming up as its stop begins, as one under load is at its timeout, forks while the first look
 *   walks; the processes it forked are no longer under it in Windows' tree for its kill to reach);
 * - and while the shell outlives the kill, which is then ended directly (`direct`) so the next look finds what it
 *   started.
 * None begun past PASSES_MS (`now`: performance.now()), so the last one's kill and waits end by STOP_MS. A round whose
 * believed look found what no look before it had and whose kill ran through is getting somewhere: rounds go on while
 * there is time for one (t-wmi-stop: copies-route's stop gave up 5.7 s in, its five rounds spent, its forks still
 * turning up). STOP_ROUNDS of the others at most — one that finds only what its kill could not end before stalls. The
 * shell is named to its tree's end with the moment it was: Node may let go of it as it ends meanwhile, its id another
 * process's by then. `killed` is told once the first round's kill has run. → what it could not tell ended, in words
 * ("" for nothing).
 * @param {import("node:child_process").ChildProcess} proc
 * @param {{ scan: (round: number, until: number, last: string[]) => Promise<Scan>, kill: (roots: import("./proc-tree.js").Root[]) => Promise<Kill>, gone: (proc: import("node:child_process").ChildProcess) => Promise<boolean>, direct?: () => void, killed?: () => void, now?: () => number }} io
 * @returns {Promise<string>}
 */
export async function stopRounds(proc, io) {
  const now = io.now || (() => performance.now());
  const until = now() + PASSES_MS;
  /** @type {Scan | null} */
  let look = null;
  /** @type {Kill} */
  let kill = { through: true, why: "" };
  /** What the looks so far found. */
  const before = new Set();
  /** The MSYS ids the next look takes last. @type {string[]} */
  let last = [];
  /** Whether the shell still ran as the last look began. */
  let ranAtLook = false;
  for (let round = 0, stalled = 0; stalled < STOP_ROUNDS && now() < until; round++) {
    ranAtLook = !ended(proc);
    look = await io.scan(round, until, last);
    const stuck = look.stuck;
    if (stuck) last = [...last.filter((id) => id !== stuck), stuck];
    const fresh = look.seen.some((w) => !before.has(w));
    for (const w of look.seen) before.add(w);
    const live = !ended(proc);
    const roots = [...(live && proc.pid ? [{ pid: proc.pid, notAfter: Date.now() }] : []), ...look.programs];
    kill = roots.length ? await io.kill(roots) : { through: true, why: "" };
    let shellLives = false;
    if (live && !(await io.gone(proc))) {
      shellLives = true;
      try {
        (io.direct || (() => proc.kill()))();
      } catch {}
    }
    // The pipes go once the first round has seen the shell end, or ended it directly: what the processes it killed
    // wrote just before has come through.
    if (round === 0) io.killed?.();
    if (!look.seen.length && look.sure && kill.through && !shellLives && !ranAtLook) return "";
    if (!(fresh && look.sure && kill.through)) stalled++;
  }
  // The last round's direct kill is waited for, as each before it was by the next round's look.
  if (!ended(proc)) await io.gone(proc);
  const left = [
    !ended(proc) ? `its shell (${proc.pid}) still runs after its tree's end and a direct kill${kill.why ? ` (${kill.why})` : ""}` : !kill.through ? `what the last tree's end was given may still run (${kill.why})` : "",
    look && !look.sure ? "the look for what it started did not finish" : look?.seen.length ? "what it started was still being found on the last pass" : ranAtLook && ended(proc) ? "no look began after its shell ended" : "",
  ].filter(Boolean);
  return left.join("; ");
}

/**
 * Stop a started command on Windows with everything it started (TL-D3), within STOP_MS: `stopRounds` — first every
 * MSYS process carrying its tag, killed the MSYS way (TAG_STOP): Git Bash's forks are orphaned in Windows' process
 * tree, so a tree's end from the shell alone misses them; then the tagged Windows programs and the shell itself, each
 * with its tree (`endTreesOf`). Beside them, for a shell outside MSYS (`outside`: its id, its spawn and its end as
 * seen), what it left (`leftByShell`): its children made while it ran, with all under them, read from Windows' table
 * once its end is seen — before the stop, while a look runs, or as its tree's end begins, which then finds it gone and
 * walks nothing under it —; never where it outlives the rounds, which say so. Only the process Filament spawned — while
 * Node still holds it, so its id cannot have been reused —, processes carrying its random tag, and those Windows says
 * that shell made between its spawn and its end are ever stopped. `at`: when it was spawned (ms since the epoch).
 * `killed`: told once its first kill has run. → what it could not tell ended ("" for nothing).
 * @param {import("node:child_process").ChildProcess} proc @param {string | null} tag @param {number} at
 * @param {() => void} [killed] @param {(() => { pid: number, at: number, ended: number }) | null} [outside]
 * @returns {Promise<string>}
 */
async function stopTree(proc, tag, at, killed, outside = null) {
  const by = Date.now() + STOP_MS;
  const rounds = stopRounds(proc, {
    scan: (round, until, last) => (GIT_BASH && tag ? tagRound(tag, GIT_BASH, round, until, { at, last }) : Promise.resolve({ seen: [], programs: [], sure: true })),
    kill: endTreesOf,
    gone: (p) => goneWithin(p, GONE_MS),
    killed,
  });
  const left = outside ? onceEnded(proc, rounds, () => leftByShell(outside(), by)) : "";
  return (await Promise.all([rounds, left])).filter(Boolean).join("; ");
}

/**
 * `then`'s answer once `proc` is seen to end, at once where it has; "" where it outlives `rounds`, which say so.
 * @param {import("node:child_process").ChildProcess} proc @param {Promise<string>} rounds
 * @param {() => Promise<string>} then @returns {Promise<string>}
 */
async function onceEnded(proc, rounds, then) {
  if (!ended(proc)) {
    /** @type {() => void} */
    let on = () => {};
    await Promise.race([new Promise((r) => proc.once("exit", (on = () => r(undefined)))), rounds]);
    proc.off("exit", on);
  }
  return ended(proc) ? then() : "";
}

/** The least time Windows' table is waited for near a stop's end: with less, what a shell left is not looked for. */
const TABLE_LEAST_MS = 1_000;

/**
 * What a shell that ended left running, stopped (`endOrphans`) by `by` (ms since the epoch), the stop's end: Windows'
 * table is waited for LIST_WAIT_MS at most, and no longer than leaves the end of what it holds its TASKKILL_MS. → what
 * could not be told ended ("" for nothing).
 * @param {{ pid: number, at: number, ended: number }} shell @param {number} by
 * @returns {Promise<string>}
 */
async function leftByShell(shell, by) {
  const waitMs = Math.min(LIST_WAIT_MS, by - Date.now() - TASKKILL_MS);
  if (waitMs < TABLE_LEAST_MS) return "no time was left to look in Windows' table for what its shell left running";
  return (await endOrphans([shell], Date.now(), { waitMs })).left;
}

/**
 * What shells of Filament's that ended left running, stopped: each one's children made while it ran, with all under
 * them, read from Windows' table (left-running.js `orphansOf`, within `waitMs`), each ended as the table saw it — one
 * made under its id later is another (kill-tree.js `Root`'s `notAfter`). `endedAt`: the latest any of them can have
 * made a process. `list` reads the table and `end` ends the trees: the system's, for tests. → how many it found to
 * end, and what could not be told ended ("" for nothing).
 * @param {{ pid?: number, at: number, ended?: number }[]} shells @param {number} endedAt
 * @param {{ waitMs?: number, list?: typeof listProcesses, end?: typeof endTreesOf }} [o]
 * @returns {Promise<{ processes: number, left: string }>}
 */
export async function endOrphans(shells, endedAt, { waitMs = LIST_WAIT_MS, list = listProcesses, end = endTreesOf } = {}) {
  /** @type {string[]} */
  const unread = [];
  const table = await list({ waitMs, log: (_l, t) => unread.push(t) });
  const pids = orphansOf(table, shells, endedAt);
  const made = new Map(table.map((r) => [r.pid, r.startedAt]));
  // To the millisecond each table says it, the one read through WMI rounded its own way.
  const kill = pids.length ? await end(pids.map((pid) => ({ pid, notAfter: Number(made.get(pid)) + 1 }))) : { through: true, why: "" };
  return { processes: pids.length, left: [...unread, kill.through ? "" : kill.why].filter(Boolean).join("; ") };
}

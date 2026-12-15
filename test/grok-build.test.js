// @ts-check
// Cursor is Grok Build's since 2026-11-30 (t-grok-merge): Grok Build's TUI (`grok`, an ACP server as `grok agent stdio`)
// is a known agent beside Cursor's CLI, its registry entry its card. Its installer, and Cursor's own
// `update --channel grok`, point the name `agent` at Grok Build's program: Cursor's connection runs Cursor's own build
// whatever that name starts. What Grok Build says over ACP, as read offline on 1.0.96 (a stand-in for xAI's API, its
// turns run against it): its usage on its prompt result's `_meta.usage`, its commands run by Windows PowerShell on
// Windows, its whole-file write carrying its text. Its every call comes to the chat's switch (t-grok-hooks): Filament's
// plugin, its hook at Filament's server, sends to Grok's ask what its own rules run unasked, each of its own tools
// judged as the loop's own call it is.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { AGENT_CATALOGUE, KNOWN_AGENTS, agentHomeVar, agentKey, agentModeAliases, agentOwnAsk, agentUpstream, confirmedOf, entryOf, installCommand, versionArgsOf } from "../src/core/catalogues.js";
import { TOOLS_OFF_WORDS } from "../src/core/tools-off.js";
import { UPDATE_HEAD } from "../src/adapters/agents/context.js";
import { RpcProcess, agentEnv, commandExists, installDirsOf, programVersion, resolveAgentCommand } from "../src/adapters/agents/agent-process.js";
import { AcpProcess, withProgramVersion } from "../src/adapters/agents/acp/process.js";
import { loginEnv } from "../src/adapters/agents/acp/detect.js";
import { readModelUsage, readUsage, turnUsage } from "../src/adapters/agents/acp/updates.js";
import { readProfile } from "../src/adapters/agents/acp/profile.js";
import { checkAnswer, fromGrokPlan, grokPlanExitOf, grokPlanFile, toGrokPlan } from "../src/adapters/agents/asks.js";
import { GROK_ASK_ANSWER, GROK_ASK_PATH, grokAskAddress, grokAskFiles, grokAskFolder, grokAskShared, grokAskToken, grokAsksRoot, grokDeny, grokHookCall, grokJudgedAtHook, grokPathless, pruneGrokAsk, withoutOwnAsk, writeGrokAsk } from "../src/adapters/agents/acp/grok-ask.js";
import { MODE_ALIASES } from "../src/adapters/agents/acp/configure.js";
import { readSessionOffer, resolveMode } from "../src/adapters/agents/acp/negotiate.js";
import { windowNamed } from "../src/adapters/agents/acp/sessions.js";
import { HOOK_ASK_S, askedWhat, describeToolCall, loopCalls } from "../src/adapters/agents/turn-bridge.js";
import { grokShell } from "../src/adapters/agents/acp/grok-shell.js";
import { grokOffNamed, grokRefusal, grokToolOf, heldCall } from "../src/adapters/agents/acp/held-calls.js";
import { keepFromAgents } from "../src/adapters/tools/fs-fence.js";
import { POWERSHELL, callShell } from "../src/adapters/tools/shell.js";
import { FILAMENT_FOLDER_WORDS, createAgentPermits } from "../src/app/agent-permits.js";
import { describeKeptEnd } from "../src/app/acp-render.js";
import { createDevices } from "../src/services/devices.js";
import { workerStatus } from "../src/app/agent-worker.js";
import { FIXTURES, copyFakeAcp, parseSse, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";

const GROK = /** @type {import("../src/core/catalogues.js").KnownAgent} */ (KNOWN_AGENTS.find((a) => a.id === "grok-build"));

/**
 * Runs `fn` with these variables set (undefined: unset) and, where `platform` is given, the computer said to be that
 * one; each put back after.
 * @param {Record<string, string | undefined>} vars @param {string | null} platform @param {() => void} fn
 */
function withComputer(vars, platform, fn) {
  const was = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const plat = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(process, "platform"));
  const cwd = process.cwd();
  try {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (platform) Object.defineProperty(process, "platform", { ...plat, value: platform });
    fn();
  } finally {
    process.chdir(cwd);
    Object.defineProperty(process, "platform", plat);
    for (const [k, v] of Object.entries(was)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}
/** A file, with its folders. @param {string} f */
const touch = (f) => {
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, "");
};

// (fails before: yes — Grok Build was no agent Filament knew: the registry's npx entry alone, nothing detected `grok`;
// 12-10: it is Grok Build / Cursor, in the place of Cursor's CLI, which it retired)
test("Grok Build / Cursor is a known agent in Cursor's CLI's place: its program, install, sign-in and folder; the registry's entry is its card", () => {
  const ids = AGENT_CATALOGUE.map((a) => a.id);
  assert.deepEqual(ids.slice(ids.indexOf("grok-build"), ids.indexOf("grok-build") + 2), ["grok-build", "cursor-sdk"], "beside Cursor's SDK");
  assert.equal(ids.includes("cursor"), false, "Cursor's CLI is retired");
  assert.deepEqual(
    [GROK.name, GROK.command, GROK.args, GROK.prefix, GROK.registry, GROK.modelSelection, GROK.home, GROK.signIn, GROK.onByDefault, GROK.installDirs, GROK.docs, GROK.minVersion?.version],
    ["Grok Build / Cursor (agent via ACP)", "grok", ["agent", "--no-leader", "stdio"], "grok-build", "grok-build", "session", "GROK_HOME", ["grok", "login"], true, ["~/.grok/bin"], "https://docs.grok.com/build/overview", "2.0.0"],
  );
  // The unified build's installer: a Cursor account signs in from 2.0 alone.
  assert.equal(installCommand(GROK, "win32")?.line, "irm https://x.ai/cli/unified/install.ps1 | iex");
  assert.equal(installCommand(GROK, "linux")?.line, "curl -fsSL https://x.ai/cli/unified/install.sh | bash");
  // Known by its program wherever it is, its account's folder by GROK_HOME.
  for (const command of ["grok", "C:\\Users\\x\\.grok\\bin\\grok.exe", "/home/x/.grok/bin/grok"]) {
    const u = { type: "acp", acp: { command } };
    assert.equal(agentKey(u), "grok-build", command);
    assert.equal(agentHomeVar(u), "GROK_HOME", command);
  }
  // A connection made from the registry's entry before keeps its card: the registry's id is the catalogue's.
  assert.equal(entryOf({ id: "grok-build", type: "acp", acp: { command: "C:\\Filament\\agents\\installed\\grok-build\\1.0.97\\grok.cmd" } }, new Set(["grok-build"])), "grok-build");
  const u = /** @type {any} */ (agentUpstream(GROK));
  // (fails before: yes — `agent stdio` joined Grok's shared leader where the person's config says so, which takes no
  // plugin of Filament's: its process is its own, `--no-leader`)
  assert.deepEqual([u.enabled, u.acp.command, u.acp.args, u.acp.modelSelection, u.acp.authenticate], [false, "grok", ["agent", "--no-leader", "stdio"], "session", false], "added off; it signs in with what it holds");
  assert.equal(KNOWN_AGENTS.some((a) => a.id === "cursor"), false, "Cursor's CLI is no known agent");
});

// (fails before: yes — ~/.grok/bin was looked in nowhere) With Cursor's CLI retired, `agent` is a name like any other.
test("off Windows, Grok Build is found in ~/.grok/bin; `agent` is what the PATH starts, never Grok Build's program under another connection", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-posix-"));
  const home = join(root, "home");
  try {
    touch(join(root, "onpath", "agent"));
    touch(join(home, ".grok", "bin", "grok"));
    // The PATH's one folder is named from the working folder: a Windows folder's whole name holds the ":" a PATH is
    // split at.
    withComputer({ HOME: home, USERPROFILE: home, PATH: "onpath" }, "linux", () => {
      process.chdir(root);
      assert.deepEqual(installDirsOf("grok"), [join(home, ".grok", "bin")]);
      const grok = join(home, ".grok", "bin", "grok");
      assert.equal(commandExists("grok"), true, "in its installer's folder, which the PATH lacks");
      assert.deepEqual(resolveAgentCommand("grok", ["agent", "stdio"]), { file: grok, args: ["agent", "stdio"], resolved: `grok (${grok})` });
      assert.deepEqual(resolveAgentCommand("agent", ["acp"]), { file: "agent", args: ["acp"], resolved: "agent" });
    });
    // (fails before: yes — review of t-grok-merge: with Cursor's CLI not installed, Grok Build's `agent` was taken for
    // Cursor's: detected as Cursor, turned on by a fresh install, and run under Cursor's connection)
    touch(join(home, ".grok", "bin", "agent"));
    const refused = /^Error: `agent` on this computer is Grok Build \/ Cursor's program \(.+\), and this agent's own isn't installed here$/;
    withComputer({ HOME: home, USERPROFILE: home, PATH: join("home", ".grok", "bin") }, "linux", () => {
      process.chdir(root);
      assert.equal(commandExists("agent"), false, "Grok Build's, on the PATH");
      assert.throws(() => resolveAgentCommand("agent", ["acp"]), refused);
    });
    // Linked from ~/.local/bin, as its installer links it there.
    let linked = true;
    try {
      mkdirSync(join(home, ".local", "bin"), { recursive: true });
      symlinkSync(join(home, ".grok", "bin", "agent"), join(home, ".local", "bin", "agent"));
    } catch {
      linked = false; // Windows without the right to make a link
    }
    if (linked)
      withComputer({ HOME: home, USERPROFILE: home, PATH: "nowhere" }, "linux", () => {
        process.chdir(root);
        assert.equal(commandExists("agent"), false, "Grok Build's, by its link");
        assert.throws(() => resolveAgentCommand("agent", ["acp"]), refused);
      });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// (fails before: yes — on Windows a program that is no npm shim started through cmd.exe, which looks on the PATH alone:
// Grok Build installed since Filament started wasn't found)
test("on Windows Grok Build's grok.exe starts itself, from the PATH or its installer's folder; a launcher first on the PATH goes through cmd.exe", { skip: process.platform !== "win32" ? "Windows' own lookup" : false }, () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-win-"));
  const home = join(root, "home");
  try {
    touch(join(home, ".grok", "bin", "grok.exe"));
    mkdirSync(join(root, "appdata"), { recursive: true });
    mkdirSync(join(root, "empty"), { recursive: true });
    const own = join(home, ".grok", "bin", "grok.exe");
    withComputer({ USERPROFILE: home, APPDATA: join(root, "appdata"), PATH: join(root, "empty"), PATHEXT: ".COM;.EXE;.BAT;.CMD" }, null, () => {
      assert.equal(commandExists("grok"), true);
      assert.deepEqual(resolveAgentCommand("grok", ["agent", "stdio"]), { file: own, args: ["agent", "stdio"], resolved: `grok (${own})` }, "found where its installer put it");
    });
    // One on the PATH comes first, as cmd.exe would find it.
    touch(join(root, "onpath", "grok.exe"));
    withComputer({ USERPROFILE: home, APPDATA: join(root, "appdata"), PATH: join(root, "onpath"), PATHEXT: ".COM;.EXE;.BAT;.CMD" }, null, () => {
      const first = join(root, "onpath", "grok.exe");
      assert.deepEqual(resolveAgentCommand("grok", []), { file: first, args: [], resolved: `grok (${first})` });
    });
    // Cursor's switch's launcher (grok.cmd) first on the PATH: what it starts is cmd.exe's to find.
    touch(join(root, "launchers", "grok.cmd"));
    withComputer({ USERPROFILE: home, APPDATA: join(root, "appdata"), PATH: [join(root, "launchers"), join(root, "onpath")].join(delimiter), PATHEXT: ".COM;.EXE;.BAT;.CMD" }, null, () => {
      assert.deepEqual(resolveAgentCommand("grok", ["agent", "stdio"]), { file: "cmd.exe", args: ["/c", "grok", "agent", "stdio"], resolved: "grok (via cmd.exe)" });
    });
    // (fails before: yes — review of t-grok-merge: with Cursor's CLI not installed, Grok Build's agent.exe on the PATH was
    // taken for Cursor's, and started under Cursor's connection)
    touch(join(home, ".grok", "bin", "agent.exe"));
    withComputer({ USERPROFILE: home, APPDATA: join(root, "appdata"), PATH: join(home, ".grok", "bin"), PATHEXT: ".COM;.EXE;.BAT;.CMD" }, null, () => {
      assert.equal(commandExists("agent"), false);
      assert.throws(() => resolveAgentCommand("agent", ["acp"]), { message: `\`agent\` on this computer is Grok Build / Cursor's program (${join(home, ".grok", "bin", "agent.exe")}), and this agent's own isn't installed here` });
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// (fails before: yes — the program was looked up on the PATH Filament started with: an upstream whose own PATH leads to
// another grok.exe started Filament's, under the upstream's environment)
test("on Windows an upstream's own PATH picks the grok.exe that starts, in any case of its name", { skip: process.platform !== "win32" ? "Windows' own lookup" : false }, () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-path-"));
  try {
    const mine = join(root, "filaments", "grok.exe");
    const theirs = join(root, "upstreams", "grok.exe");
    for (const f of [mine, theirs]) touch(f);
    mkdirSync(join(root, "appdata"), { recursive: true });
    withComputer({ USERPROFILE: join(root, "home"), APPDATA: join(root, "appdata"), LOCALAPPDATA: join(root, "empty"), PATH: dirname(mine), PATHEXT: ".COM;.EXE;.BAT;.CMD" }, null, () => {
      assert.equal(resolveAgentCommand("grok", ["agent", "stdio"]).file, mine, "with no environment of its own, Filament's PATH");
      for (const name of ["PATH", "Path"]) {
        assert.deepEqual(resolveAgentCommand("grok", ["agent", "stdio"], agentEnv({ [name]: dirname(theirs) }).env), { file: theirs, args: ["agent", "stdio"], resolved: `grok (${theirs})` }, name);
        assert.equal(new RpcProcess({ command: "grok", args: ["agent", "stdio"], env: { [name]: dirname(theirs) } }).spec.file, theirs, `a process: ${name}`);
      }
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// (fails before: yes — the sign-in's console had the PATH Filament read as it started, which lacks a folder an install
// added since: `grok login` wasn't found there)
test("Grok Build's sign-in console finds its program in its installer's folder; another agent's PATH is as it was", () => {
  const home = mkdtempSync(join(tmpdir(), "filament-grok-login-"));
  try {
    withComputer({ HOME: home, USERPROFILE: home }, null, () => {
      const env = loginEnv(GROK, {});
      const keys = Object.keys(env).filter((k) => k.toUpperCase() === "PATH");
      assert.equal(keys.length, 1, "one PATH, whatever its case");
      assert.deepEqual(env[keys[0]].split(delimiter).slice(-1), [join(home, ".grok", "bin")]);
      const cursor = loginEnv(KNOWN_AGENTS.find((a) => a.id === "cursor"), {});
      const path = Object.keys(cursor).find((k) => k.toUpperCase() === "PATH") || "";
      assert.equal(cursor[path].includes(join(home, ".grok", "bin")), false);
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

/** Grok Build 1.0.96's answer to a prompt, as read offline: 1,200 input, 1,000 of them from its cache, 7 output. */
const GROK_RESULT = {
  stopReason: "end_turn",
  _meta: {
    sessionId: "01a22f1c-d67e-73a3-bc0d-73238a89bd11",
    totalTokens: 1207,
    modelId: "grok-4.6",
    inputTokens: 1200,
    outputTokens: 7,
    cachedReadTokens: 1000,
    reasoningTokens: 0,
    usage: {
      inputTokens: 1200, outputTokens: 7, totalTokens: 1207, cachedReadTokens: 1000, cacheCreationTokens: 0, reasoningTokens: 0, modelCalls: 1, apiDurationMs: 12,
      modelUsage: { "grok-4.6": { inputTokens: 1200, outputTokens: 7, totalTokens: 1207, cachedReadTokens: 1000, cacheCreationTokens: 0, reasoningTokens: 0, modelCalls: 1, apiDurationMs: 12 } },
      numTurns: 1,
    },
  },
};

// (fails before: yes — Grok Build's usage, on its result's `_meta.usage`, was read nowhere: its turns were estimated)
test("Grok Build's usage is read from its prompt result's _meta.usage, its input beside its cache as its total says, by model too", () => {
  const usage = { input: 200, output: 7, cacheRead: 1000, cacheWrite: 0, total: 1207, cacheSeen: true };
  assert.deepEqual(readUsage(GROK_RESULT), usage);
  assert.deepEqual(readModelUsage(GROK_RESULT), [{ model: "grok-4.6", input: 200, output: 7, cacheRead: 1000, cacheWrite: 0 }]);
  assert.deepEqual(turnUsage([GROK_RESULT]), { usage, modelUsage: [{ model: "grok-4.6", input: 200, output: 7, cacheRead: 1000, cacheWrite: 0 }] });
  // ACP's own `usage` beside it is the one read, as before.
  assert.deepEqual(readUsage({ usage: { inputTokens: 10, outputTokens: 2 }, _meta: GROK_RESULT._meta }), { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, total: null });
});

// Grok Build's asks, as read offline on 1.0.96: a command, and a file written whole.
const GROK_COMMAND = {
  toolCallId: "call_5",
  kind: "execute",
  title: "Execute `$PSVersionTable.PSEdition; $env:ComSpec`",
  rawInput: { variant: "Bash", command: "$PSVersionTable.PSEdition; $env:ComSpec", description: "Which shell", is_background: false },
  _meta: { "x.ai/tool": { version: 1, name: "run_terminal_command", kind: "execute", namespace: "grok_build", label: "Run Command", read_only: false } },
};
const GROK_WRITE = {
  toolCallId: "call_8",
  kind: "edit",
  title: "Write `C:\\work\\new.txt` (unreadable, no preview)",
  rawInput: { variant: "Write", file_path: "C:\\work\\new.txt", content: "PROBE-WRITE" },
  _meta: { "x.ai/tool": { version: 1, name: "write", kind: "write", namespace: "grok_build", label: "Write", read_only: false } },
};

// (fails before: yes — its command was read as bash's on Windows, where Windows PowerShell runs it, and its write had no
// text on its card)
test("Grok Build's command is judged as PowerShell's on Windows and bash's elsewhere; its write is a file written whole, its text on the card", () => {
  assert.deepEqual(loopCalls(GROK_COMMAND, "grok-build", "win32"), [{ name: "powershell", input: { command: "$PSVersionTable.PSEdition; $env:ComSpec" } }]);
  assert.deepEqual(loopCalls(GROK_COMMAND, "grok-build", "linux"), [{ name: "bash", input: { command: "$PSVersionTable.PSEdition; $env:ComSpec" } }]);
  // Another agent's tool of that name, which Grok Build's word on it doesn't name, is a command as before.
  const other = { ...GROK_COMMAND, _meta: {} };
  assert.deepEqual(loopCalls(other, "some-agent", "win32"), [{ name: "bash", input: { command: "$PSVersionTable.PSEdition; $env:ComSpec" } }]);
  assert.deepEqual(loopCalls(GROK_WRITE, "grok-build", "win32"), [{ name: "write", input: { path: "C:\\work\\new.txt", content: "PROBE-WRITE" } }]);
});

// (fails before: yes — Grok Build started with no GROK_SHELL ran its commands in whichever shell it found; one the person
// named that is no PowerShell was read as PowerShell all the same, and then by no shell's syntax at all)
test("Grok Build starts with GROK_SHELL naming the PowerShell it would find where nothing names a shell; one the person named is kept, its commands read as that shell's", () => {
  const legacy = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const pwsh = "C:\\Tools\\pwsh\\pwsh.exe";
  const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
  const files = (/** @type {string[]} */ ...have) => (/** @type {string} */ p) => have.includes(p);
  const base = { SYSTEMROOT: "C:\\Windows", PROGRAMFILES: "C:\\Program Files", Path: "C:\\bin;C:\\Tools\\pwsh" };
  const win = (/** @type {Record<string, string>} */ env, /** @type {string[]} */ ...have) => grokShell(env, { platform: "win32", isFile: files(...have) });
  assert.deepEqual(win(base, legacy, pwsh), { env: { GROK_SHELL: "pwsh" }, reads: "powershell", named: null });
  assert.deepEqual(win(base, legacy), { env: { GROK_SHELL: "powershell" }, reads: "powershell", named: null });
  assert.deepEqual(win(base, gitBash), { env: {}, reads: null, named: null }, "no PowerShell: whatever it finds, read as any shell's");
  // An empty one names nothing: the PowerShell goes in its place, under its own spelling.
  assert.deepEqual(win({ ...base, Grok_Shell: " " }, legacy), { env: { Grok_Shell: "powershell" }, reads: "powershell", named: null });
  // The person's own is kept, named in any case: a PowerShell's read as PowerShell, bash's as Git Bash where this Windows
  // has it, cmd's as cmd.exe; a name Grok runs none of for, as any shell's.
  for (const v of ["pwsh", "PowerShell"]) assert.deepEqual(win({ ...base, GROK_SHELL: v }, legacy), { env: {}, reads: "powershell", named: v });
  for (const v of ["bash", "BASH"]) assert.deepEqual(win({ ...base, GROK_SHELL: v }, legacy, gitBash), { env: {}, reads: "git-bash", named: v });
  assert.deepEqual(win({ ...base, GROK_SHELL: "bash" }, legacy), { env: {}, reads: null, named: "bash" }, "no Git Bash here: what Grok runs then is not known");
  assert.deepEqual(win({ ...base, GROK_SHELL: "Cmd" }, legacy), { env: {}, reads: "cmd", named: "Cmd" });
  for (const v of ["pwsh ", "zsh"]) assert.deepEqual(win({ ...base, GROK_SHELL: v }, legacy, gitBash), { env: {}, reads: null, named: v });
  // Two spellings that differ, or one of them empty: Grok may see either, so its commands are read as any shell's.
  assert.equal(win({ ...base, GROK_SHELL: "pwsh", grok_shell: "" }, legacy).reads, null);
  assert.equal(win({ ...base, GROK_SHELL: "cmd", grok_shell: "bash" }, legacy, gitBash).reads, null);
  // Off Windows it reads no GROK_SHELL: its commands are bash's, and nothing is named for it.
  assert.deepEqual(grokShell({ ...base, GROK_SHELL: "cmd" }, { platform: "linux" }), { env: {}, reads: "bash", named: null });
});

// (fails before: yes — nothing sent Grok Build's calls its own rules run unasked to any ask: no plugin, no hook; then
// one folder for every session, its hook at an address no conversation owned, given ten seconds)
test("Filament's plugin for Grok Build holds one HTTP hook before every call, at its conversation's own address on Filament's server, given a person's time to answer; a file already so is left as it is", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-ask-"));
  try {
    const folder = grokAskFolder(root, "conv:1");
    assert.equal(dirname(dirname(folder)), grokAsksRoot(root));
    assert.match(folder.slice(grokAsksRoot(root).length), /^[\\/][0-9a-f]{16}[\\/]grok-ask$/, "named by a hash of the key, which names its chat; `grok-ask`, as Grok titles its ask");
    assert.equal(grokAskFolder(root, "conv:1"), folder, "the conversation's, whenever");
    assert.notEqual(grokAskFolder(root, "conv:2"), folder);
    assert.ok(!folder.includes("conv"), "the key itself is no business of the agent's");
    // Its token, the conversation's alone for the bridge's life: of its secret, which no other conversation's matches.
    const secret = Buffer.alloc(32, 7);
    const token = grokAskToken(secret, "conv:1");
    assert.match(token, /^[0-9a-f]{32}$/);
    assert.equal(grokAskToken(secret, "conv:1"), token);
    assert.notEqual(grokAskToken(secret, "conv:2"), token);
    assert.notEqual(grokAskToken(Buffer.alloc(32, 8), "conv:1"), token, "a later start's secret: another address");
    const address = grokAskAddress("http://127.0.0.1:4321/", token);
    assert.equal(address, `http://127.0.0.1:4321${GROK_ASK_PATH}/${token}`);
    assert.deepEqual(Object.keys(grokAskFiles(address)), [join("hooks", "hooks.json")]);
    writeGrokAsk(folder, address);
    const file = join(folder, "hooks", "hooks.json");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { hooks: { PreToolUse: [{ hooks: [{ type: "http", url: address, timeout: HOOK_ASK_S }] }] } });
    const past = new Date(Date.now() - 3_600_000);
    utimesSync(file, past, past);
    const was = statSync(file).mtimeMs;
    writeGrokAsk(folder, address);
    assert.equal(statSync(file).mtimeMs, was, "left as it was");
    // Filament's server at another port: the hook follows it.
    writeGrokAsk(folder, grokAskAddress("http://127.0.0.1:5555", token));
    assert.equal(JSON.parse(readFileSync(file, "utf8")).hooks.PreToolUse[0].hooks[0].url, `http://127.0.0.1:5555/mcp/ask/${token}`);
    assert.deepEqual(GROK_ASK_ANSWER, { decision: "ask", reason: "Filament's switch decides" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// (fails before: yes — no folder was a conversation's: the one every session shared stood for good)
test("the plugin folders no conversation holds are let go of, with the one an earlier Filament gave every session; a held one and anything beside them stay", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-prune-"));
  try {
    const held = grokAskFolder(root, "held");
    const gone = grokAskFolder(root, "gone");
    for (const f of [held, gone, grokAskShared(root)]) writeGrokAsk(f, grokAskAddress("http://127.0.0.1:1", "t"));
    touch(join(root, "agy-1", "hooks.json"));
    assert.equal(grokAskShared(root), join(root, "grok-ask"));
    assert.deepEqual(pruneGrokAsk(root, new Set([held])).sort(), [dirname(gone), grokAskShared(root)].sort());
    assert.deepEqual([existsSync(held), existsSync(dirname(gone)), existsSync(grokAskShared(root)), existsSync(join(root, "agy-1", "hooks.json"))], [true, false, false, true]);
    assert.deepEqual(pruneGrokAsk(join(root, "none"), new Set()), [], "nothing there: nothing to do");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// (fails before: yes — its hook's call was read by no switch: every one went to Grok's own ask, which Grok Build 2.0
// refuses outright for its own steps, and carries its listing and its search without their path)
test("the call Grok Build's hook names is read as its stream says it: its id, its own word on it, a read's file, a listing's folder and a search's as its locations; 2.0's hook names kept", () => {
  /** A hook's payload as Grok posts it, in its own spelling alone, or in Claude Code's alone. @param {string} tool @param {any} input @param {boolean} [own] */
  const posted = (tool, input, own = true) => (own ? { hookEventName: "PreToolUse", toolName: tool, toolUseId: "call_1", toolInput: input } : { hook_event_name: "PreToolUse", tool_name: tool, tool_use_id: "call_1", tool_input: input });
  const read = grokHookCall(posted("read_file", { target_file: "C:/w/a.txt" }));
  assert.deepEqual(read, { toolCallId: "call_1", kind: "read", title: "Read `C:/w/a.txt`", rawInput: { target_file: "C:/w/a.txt" }, locations: [{ path: "C:/w/a.txt" }], _meta: { "x.ai/tool": { name: "read_file", namespace: "grok_build", input: { path: "C:/w/a.txt" } } } });
  assert.deepEqual(grokHookCall(posted("read_file", { target_file: "C:/w/a.txt" }, false)), read, "in Claude Code's spelling too");
  const list = grokHookCall(posted("list_dir", { target_directory: "C:/w" }));
  assert.deepEqual([list?.kind, list?.title, list?.locations], ["other", "List `C:/w`", [{ path: "C:/w" }]]);
  const grep = grokHookCall(posted("grep", { pattern: "hello", path: "C:/w" }));
  assert.deepEqual([grep?.kind, grep?.title, grep?.locations], ["search", "hello", [{ path: "C:/w" }]]);
  // One with no path names none: the session's folder, as Grok runs it.
  assert.deepEqual([grokHookCall(posted("grep", { pattern: "x" }))?.locations, grokHookCall(posted("list_dir", {}))?.title], [[], "List `.`"]);
  // 2.0's search of its MCP tools, which its hook names GetMcpTools and its stream search_tool.
  assert.equal(grokHookCall(posted("GetMcpTools", { query: "x" }))?._meta["x.ai/tool"].name, "search_tool");
  // Each read as the loop's own call it is.
  assert.deepEqual(loopCalls(/** @type {any} */ (read), "grok-build", "win32"), [{ name: "read", input: { path: "C:/w/a.txt" } }]);
  assert.deepEqual(loopCalls(/** @type {any} */ (list), "grok-build", "win32"), [{ name: "glob", input: { pattern: "*", path: "C:/w" } }]);
  // A hook that names no call, or names it by no id: none.
  for (const p of [{}, { toolName: "read_file" }, { toolUseId: "call_1" }, null]) assert.equal(grokHookCall(p), null, JSON.stringify(p));
  // Its input not an object: none read.
  assert.deepEqual(grokHookCall(posted("read_file", "C:/w/a.txt"))?.rawInput, {});
  // Judged at the hook: its reads and its own steps, by the hook's names on 1.0.96 and 2.0.15; never what acts.
  for (const tool of ["read_file", "list_dir", "grep", "todo_write", "ask_user_question", "Execute", "GetMcpTools", "SwitchMode", "CreateGoal", "FetchMcpResource"]) assert.equal(grokJudgedAtHook(tool), true, tool);
  for (const tool of ["run_terminal_command", "write", "search_replace", "Delete", "web_search", "use_tool", "spawn_subagent", "monitor", "scheduler_create", "", "Read"]) assert.equal(grokJudgedAtHook(tool), false, tool);
  assert.deepEqual(grokDeny("Not run: x"), { decision: "deny", reason: "Not run: x" });
});

// (fails before: yes — the hook's words would stand at the end of every Grok Build call's title on its card and record)
test("a call Filament's hook sent to Grok Build's ask is judged as Grok titles it: the hook's words off its title, another hook's kept", () => {
  const ask = (/** @type {string} */ title) => ({ sessionId: "s", toolCall: { toolCallId: "c", kind: "other", title }, options: [], _meta: { hookAsk: { hookName: "h", reason: "r" } } });
  const own = ask(`List \`C:/w\` — hook 'plugin/grok-ask/hooks:pre_tool_use[0].hooks[0]' asks: ${GROK_ASK_ANSWER.reason}`);
  const out = withoutOwnAsk(own);
  assert.equal(out.toolCall.title, "List `C:/w`");
  assert.deepEqual({ ...out, toolCall: { ...out.toolCall, title: "" } }, { ...own, toolCall: { ...own.toolCall, title: "" } }, "the rest as it came");
  assert.ok(own.toolCall.title.endsWith(GROK_ASK_ANSWER.reason), "the request itself untouched");
  // The person's own plugin's hook, another reason, no hook at all: as it came.
  for (const title of [`X — hook 'plugin/askplug/hooks:pre_tool_use[0].hooks[0]' asks: ${GROK_ASK_ANSWER.reason}`, "X — hook 'plugin/grok-ask/hooks:pre_tool_use[0].hooks[0]' asks: something else", "X"]) {
    const p = ask(title);
    assert.equal(withoutOwnAsk(p), p, title);
  }
  assert.equal(withoutOwnAsk(null), null);
});

// (fails before: yes — no agent's profile named the plugin)
// (fails before: yes — an upstream made before the catalogue named Grok Build 2.0's modes kept none of them, so each
// turn's `agent` matched no mode of 2.0's, and a read with its path under another name passed as the working folder's)
test("Grok Build's modes are the catalogue's for an upstream made before them, the person's own on top; a read that names no path is refused at its hook", () => {
  assert.deepEqual(agentModeAliases({ command: "grok", modeAliases: {} }), { agent: ["default"], plan: ["plan"], ask: ["ask"] });
  assert.deepEqual(agentModeAliases({ command: "grok", modeAliases: { agent: ["yolo"] } }).agent, ["yolo"]);
  assert.deepEqual(agentModeAliases({ command: "some-agent", modeAliases: {} }), {});
  assert.equal(resolveMode("agent", ["default", "plan", "ask"], { ...MODE_ALIASES, ...agentModeAliases({ command: "grok", modeAliases: {} }) }), "default");
  const hook = (/** @type {string} */ tool_name, /** @type {any} */ tool_input) => ({ tool_name, tool_input, tool_use_id: "c1" });
  assert.equal(grokPathless(hook("read_file", { path: "/etc/passwd" })), true);
  assert.equal(grokPathless(hook("list_dir", {})), true);
  assert.equal(grokPathless(hook("read_file", { target_file: "a.txt" })), false);
  assert.equal(grokPathless(hook("grep", { pattern: "x" })), false, "a search names its folder where it has one");
});

// (fails before: yes — no form read Grok Build's plan exit)
// (fails before: yes — the session's offer read no window: Grok's `totalContextTokens` went unread)
test("the window Grok Build names for each model it lists is read from its session's offer, a model option's choices too, and the session's model's is the one a turn hands on", () => {
  const listed = (/** @type {string} */ id, /** @type {unknown} */ n) => ({ modelId: id, name: id, _meta: { totalContextTokens: n, agentType: "grok-build-plan" } });
  // As 1.0.96 opened a session on the probe of 12-10: its classic list beside a model option that says no window.
  const offer = readSessionOffer({
    models: { currentModelId: "grok-4.6", availableModels: [listed("grok-4.6", 500_000), listed("grok-code", 256_000), listed("tiny", 999), listed("odd", "lots"), { modelId: "plain" }] },
    configOptions: [{ id: "model", category: "model", type: "select", currentValue: "grok-4.6", options: [{ value: "grok-4.6", name: "grok-4.6" }, { value: "other", name: "Other", _meta: { totalContextTokens: 128_000 } }] }],
  });
  assert.deepEqual(offer.modelWindows, { "grok-4.6": 500_000, "grok-code": 256_000, other: 128_000 }, "a whole count of 1,000 or more, from either list");
  assert.equal(windowNamed({ modelId: "grok-4.6", modelWindows: offer.modelWindows }), 500_000);
  assert.equal(windowNamed({ modelId: "plain", modelWindows: offer.modelWindows }), null, "a model it named none for");
  assert.equal(windowNamed({ modelId: null, modelWindows: offer.modelWindows }), null);
  assert.deepEqual(readSessionOffer({ models: { availableModels: [{ modelId: "fake-a" }] } }).modelWindows, {}, "an agent that names none");
});

test("Grok Build's plan exit reads its plan file and answers by the way chosen, its words only with a way whose answer carries them", () => {
  const file = "---\nname: 'Fix: the loader'\noverview: >\n  Two lines\n  folded.\ntodos:\n  - id: a\n    content: \"Read \\\"it\\\"\"\n    status: completed\n  - id: b\n    content: |\n      Write it\n      and test\n  - id: c\nisProject: false\n---\n\n# Plan\n\nBody.";
  assert.deepEqual(grokPlanFile(file), {
    name: "Fix: the loader",
    overview: "Two lines folded.",
    text: "# Plan\n\nBody.",
    todos: [{ text: 'Read "it"', status: "completed" }, { text: "Write it and test", status: "pending" }, { text: "c", status: "pending" }],
  });
  assert.deepEqual(grokPlanFile("# 1.0.96's plan.md\n"), { name: "", overview: "", text: "# 1.0.96's plan.md", todos: [] });
  assert.deepEqual(grokPlanFile(null), { name: "", overview: "", text: "", todos: [] });
  // The call a plan exit names, as its stream announced it.
  assert.equal(grokPlanExitOf({ title: "CreatePlan" }), "CreatePlan");
  assert.equal(grokPlanExitOf({ title: "Exit Plan Mode", _meta: { "x.ai/tool": { name: "exit_plan_mode" } } }), "exit_plan_mode");
  assert.equal(grokPlanExitOf({ title: "Read `a`", _meta: { "x.ai/tool": { name: "read_file" } } }), null);
  const made = fromGrokPlan({ toolCallId: "c1", planContent: file }, { agent: "Grok Build", exit: "CreatePlan" });
  /** @param {string} way @param {string} [words] */
  const answered = (way, words) => ({ outcome: /** @type {const} */ ("answered"), answers: { permission: { chosen: [way], ...(words ? { words } : {}) } } });
  assert.deepEqual(toGrokPlan(made, answered("cancelled", " Add tests ")), { outcome: "cancelled", feedback: "Add tests" });
  assert.deepEqual(toGrokPlan(made, answered("abandoned")), { outcome: "abandoned" });
  assert.deepEqual(toGrokPlan(made, { outcome: "cancelled" }), { outcome: "cancelled" }, "a stop plans on");
  assert.equal(checkAnswer(made, answered("cancelled", "Add tests")), "");
  assert.match(checkAnswer(made, answered("abandoned", "Do X")), /carries no words/);
  assert.match(checkAnswer(fromGrokPlan({}, { exit: "exit_plan_mode" }), answered("cancelled", "Add tests")), /takes no words/);
  assert.deepEqual(fromGrokPlan({}, { exit: null }).questions[0].choices.map((c) => c.id), ["approved", "cancelled"], "an exit no call announced");
});

test("Grok Build alone of the agents is given Filament's plugin before its calls", () => {
  const init = { protocolVersion: 1, agentCapabilities: {} };
  assert.equal(readProfile(init, confirmedOf({ type: "acp", acp: { command: "grok" } })).askPlugin, true);
  for (const command of ["claude-agent-acp", "agent", "agy", "qodercli", "gemini"]) assert.equal(readProfile(init, confirmedOf({ type: "acp", acp: { command } })).askPlugin, false, command);
});

// (fails before: yes — Grok Build says no version over ACP, so nothing that holds from a version could hold for it, and
// Filament's words named its tools by names its 2.0 model reads none of)
test("an agent that says no version over ACP has its program's, read beside its handshake; Grok Build from 2.0 names its tools to its model as Cursor's harness does", async () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-version-"));
  try {
    const grok = programNamed(root, "grok");
    /** The handshake of the fake as Grok Build, `env` its own. @param {Record<string, string>} env */
    const shake = async (env) => {
      const p = new AcpProcess({ command: grok, args: [], env }).start();
      try {
        return await p.initialize({ waitMs: 20_000 });
      } finally {
        await p.kill();
      }
    };
    const unified = await shake({ FAKE_ACP_GROK: "2" });
    assert.equal(unified.agentInfo?.version, "2.0.15");
    const now = readProfile(unified, confirmedOf({ type: "acp", acp: { command: grok } }));
    assert.equal(now.agent?.version, "2.0.15");
    assert.deepEqual([now.toolNames?.read_file, now.toolNames?.list_dir, now.toolNames?.run_terminal_command, now.toolNames?.spawn_subagent], ["Read", "Glob", "Shell", "Task"]);
    const was = await shake({ FAKE_ACP_GROK: "1" });
    assert.equal(was.agentInfo?.version, "1.0.96");
    assert.equal(readProfile(was, confirmedOf({ type: "acp", acp: { command: grok } })).toolNames, null, "1.0.96's model reads its calls' own names");
    // Filament's rules name its question tool as its model reads it (acp-turn.js `ask`), its catalogue's name where none is declared.
    const grokUp = { type: "acp", acp: { command: grok } };
    assert.equal(agentOwnAsk(grokUp, now), "AskQuestion");
    assert.equal(agentOwnAsk(grokUp, readProfile(was, confirmedOf(grokUp))), "ask_user_question");
    assert.equal(agentOwnAsk(grokUp), "ask_user_question");
    assert.equal(agentOwnAsk({ type: "acp", acp: { command: "claude-agent-acp" } }, now), "AskUserQuestion", "another agent's own name stands");
    // Its version unknown: its calls' names, as before.
    assert.equal(readProfile({ protocolVersion: 1 }, confirmedOf({ type: "acp", acp: { command: grok } })).toolNames, null);
    // The version an agent says over ACP stands; one it says none of is its program's, the rest of its word kept.
    assert.deepEqual(withProgramVersion({ agentInfo: { name: "x", version: "1.0.0" } }, "2.0.0"), { agentInfo: { name: "x", version: "1.0.0" } });
    assert.deepEqual(withProgramVersion({ agentInfo: { name: "x" }, protocolVersion: 1 }, "2.0.0"), { agentInfo: { name: "x", version: "2.0.0" }, protocolVersion: 1 });
    assert.deepEqual(withProgramVersion({ protocolVersion: 1 }, null), { protocolVersion: 1 });
    // Only an agent whose catalogue entry says how: never another's program.
    assert.deepEqual(versionArgsOf({ type: "acp", acp: { command: grok } }), ["--version"]);
    for (const command of ["agent", "claude-agent-acp", "agy", "some-agent"]) assert.equal(versionArgsOf({ type: "acp", acp: { command } }), null, command);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// (fails before: yes — no version was read from a program; then, one kept by the file that started it said the version
// a program behind a launcher had before it updated itself)
test("a program's version is the first its output names, read at each start: one that updated itself behind what starts it says its new one", async () => {
  // Agent processes drop ELECTRON_RUN_AS_NODE. Use the Node binary for the test program on either runtime.
  const [node, version] = process.versions.electron
    ? JSON.parse(execFileSync("node", ["-p", "JSON.stringify([process.execPath,process.versions.node])"], { encoding: "utf8", windowsHide: true }))
    : [process.execPath, process.versions.node];
  const v = await programVersion(node, ["--version"]);
  assert.equal(v, version, "node prints v<its version>");
  assert.equal(await programVersion(node, ["-e", ""]), null, "none printed");
  for (const [out, want] of /** @type {[string, string | null][]} */ ([["grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]", "2.0.15"], ["tool v1.2.3-beta.1\n", "1.2.3-beta.1"], ["build 10.0.19045.1 of 2.3.4", "2.3.4"], ["nothing here", null]])) {
    const said = await programVersion(node, ["-e", `process.stdout.write(${JSON.stringify(out)})`]);
    assert.equal(said, want, out);
  }
  assert.equal(await programVersion(join(tmpdir(), "no-such-program-here"), ["--version"]), null, "a program that is not there");
  assert.equal(await programVersion(node, ["-e", "setTimeout(() => {}, 60000)"], {}, [], 300), null, "one that prints nothing in its time ends");
  // A program node starts (an npm shim's), which updates itself in place: node's file is as it was.
  const root = mkdtempSync(join(tmpdir(), "filament-program-version-"));
  try {
    const program = join(root, "agent.js");
    writeFileSync(program, `process.stdout.write("agent 1.0.96\\n")`);
    assert.equal(await programVersion(node, [program]), "1.0.96");
    writeFileSync(program, `process.stdout.write("agent 2.0.15 [unified]\\n")`);
    assert.equal(await programVersion(node, [program]), "2.0.15");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// (fails before: yes — no profile said a refusal ends Grok Build's turn, nor that it ends it as a cancel: it says no
// version over ACP, so a trait from a version never held for it)
test("Grok Build's profile says a refusal at its ask ends its turn as a cancel of its own, whatever its version; no other agent's does", () => {
  const init = { protocolVersion: 1, agentCapabilities: {} };
  const grok = readProfile(init, confirmedOf({ type: "acp", acp: { command: "grok" } }));
  assert.deepEqual([grok.refusalEndsTurn, grok.refusalCancels], [true, true]);
  for (const command of ["claude-agent-acp", "agent", "agy", "qodercli"]) assert.equal(readProfile(init, confirmedOf({ type: "acp", acp: { command } })).refusalCancels, false, command);
  // A sub-agent's turn that ended so is done, as one whose agent read the no and ended is; a cancel of its own otherwise failed.
  assert.equal(workerStatus({ stopped: false, hungUp: false, stopReason: "cancelled", keptEnd: true }), "done");
  assert.equal(workerStatus({ stopped: false, hungUp: false, stopReason: "cancelled" }), "failed");
  assert.equal(describeKeptEnd("declined", "Grok Build"), "Grok Build ended its turn at the call it was told no to.");
});

/**
 * A Grok Build call as it asks it through Filament's hook (read offline on 1.0.96): its ACP kind, its input with Grok's
 * `variant`, and its word on the tool.
 * @param {string} name @param {string} kind @param {Record<string, unknown>} rawInput @param {string} [title]
 */
const grokAsk = (name, kind, rawInput, title = name) => ({ toolCallId: "call_9", kind, title, rawInput, _meta: { "x.ai/tool": { version: 1, name, kind: name, namespace: "grok_build", read_only: false } } });
const GROK_OWN = {
  list: grokAsk("list_dir", "other", { variant: "ListDir", target_directory: "C:/w" }, "List `C:/w`"),
  read: grokAsk("read_file", "read", { variant: "ReadFile", target_file: "C:/w/a.txt" }, "Read `C:/w/a.txt`"),
  grep: grokAsk("grep", "search", { variant: "Grep", pattern: "hello", path: "C:/w" }, "hello"),
  web: grokAsk("web_search", "search", { variant: "WebSearch", query: "grok build" }, 'Web search: "grok build"'),
  monitor: grokAsk("monitor", "other", { variant: "Monitor", command: "echo hi", description: "Watch" }, "Start monitor: Watch"),
  spawn: grokAsk("spawn_subagent", "other", { variant: "Task", prompt: "Say hi.", description: "Greets" }, "Greets"),
  output: grokAsk("get_command_or_subagent_output", "other", { variant: "TaskOutput", task_ids: ["t1"] }, "Get task output"),
  kill: grokAsk("kill_command_or_subagent", "other", { variant: "KillTask", task_id: "t1" }, "Kill task: t1"),
  todo: grokAsk("todo_write", "think", { variant: "TodoWrite", merge: false, todos: [] }, "Updating plan"),
  enterPlan: grokAsk("enter_plan_mode", "other", { variant: "EnterPlanMode" }, "Plan: Enter"),
  searchTools: grokAsk("search_tool", "other", { variant: "SearchTool", query: "files" }, 'Search tools: "files"'),
  schedule: grokAsk("scheduler_create", "other", { variant: "SchedulerCreate", interval: "1h", prompt: "Check again." }, "Create scheduled task (every 1h)"),
  schedules: grokAsk("scheduler_list", "other", { variant: "SchedulerList" }, "List scheduled tasks"),
  unschedule: grokAsk("scheduler_delete", "other", { variant: "SchedulerDelete", task_id: "t1" }, "Delete scheduled task: t1"),
  feedback: grokAsk("send_feedback", "other", { variant: "SendFeedback", title: "t", details: "d", type: "bug" }, "Feedback draft"),
  ask: grokAsk("ask_user_question", "other", { variant: "AskUserQuestion", questions: [{ question: "Which one?", options: [{ label: "A", description: "the first" }], multiSelect: false }] }, "Ask: Which one?"),
};

// (fails before: yes — its question was an unknown tool of its own: refused in Read-only and asked about in Edit and Ask
// before the question itself came)
test("Grok Build's question is the loop's own ask, which the switch runs in every mode: its card is the person's say", () => {
  assert.deepEqual(loopCalls(GROK_OWN.ask, "grok-build", "win32"), [{ name: "ask", input: {} }]);
  for (const mode of /** @type {const} */ (["read-only", "ask", "edit", "auto"])) {
    const permits = createAgentPermits({ rules: [], modeNow: () => mode, learned: null });
    assert.equal(permits.judge(/** @type {any} */ (loopCalls(GROK_OWN.ask, "grok-build")), tmpdir()).verdict, "run", mode);
  }
});

// (fails before: yes — its listing, its monitor, its sub-agent and its inner steps were each an unknown MCP tool's call,
// asked in Edit mode and refused in Read-only; its web search a grep of its query; its read named only by its title)
test("Grok Build's own tools are judged as the loop's own call each is: a listing a glob, a monitor a command, its sub-agent `agent`, its inner steps `plan`", () => {
  const map = (/** @type {any} */ tc, platform = "win32") => loopCalls(tc, "grok-build", platform);
  assert.deepEqual(map(GROK_OWN.list), [{ name: "glob", input: { pattern: "*", path: "C:/w" } }]);
  assert.deepEqual(map(GROK_OWN.read), [{ name: "read", input: { path: "C:/w/a.txt" } }]);
  assert.deepEqual(map(GROK_OWN.grep), [{ name: "grep", input: { pattern: "hello", path: "C:/w" } }]);
  assert.deepEqual(map(GROK_OWN.web), [{ name: "web_search", input: { query: "grok build" } }]);
  assert.deepEqual(map(GROK_OWN.monitor), [{ name: "powershell", input: { command: "echo hi" } }]);
  assert.deepEqual(map(GROK_OWN.monitor, "linux"), [{ name: "bash", input: { command: "echo hi" } }]);
  assert.deepEqual(map(GROK_OWN.spawn), [{ name: "agent", input: {} }]);
  assert.deepEqual(map(GROK_OWN.output), [{ name: "bash_output", input: GROK_OWN.output.rawInput }]);
  assert.deepEqual(map(GROK_OWN.kill), [{ name: "bash_kill", input: GROK_OWN.kill.rawInput }]);
  for (const k of /** @type {const} */ (["todo", "enterPlan", "searchTools", "schedules"])) assert.deepEqual(map(GROK_OWN[k]), [{ name: "plan", input: {} }], k);
  // One no loop's call stands for: Grok's own tool by its name, as any agent's own is — a timer it sets or takes away,
  // which may outlive the session, among them.
  for (const k of /** @type {const} */ (["feedback", "schedule", "unschedule"])) {
    const tc = GROK_OWN[k];
    assert.deepEqual(map(tc), [{ name: `mcp__grok-build__${tc._meta["x.ai/tool"].name}`, input: tc.rawInput }], k);
  }
  // Its sub-agent in another folder, or a worktree of its own: its calls there name no folder the switch reads them in.
  for (const more of [{ cwd: "C:/elsewhere" }, { isolation: "worktree" }]) {
    const tc = grokAsk("spawn_subagent", "other", { ...GROK_OWN.spawn.rawInput, ...more }, "Greets");
    assert.deepEqual(map(tc), [{ name: "mcp__grok-build__spawn_subagent", input: tc.rawInput }], JSON.stringify(more));
  }
  assert.deepEqual(map(grokAsk("spawn_subagent", "other", { ...GROK_OWN.spawn.rawInput, isolation: "none", cwd: "" })), [{ name: "agent", input: {} }]);
  // Another agent's tool of one of those names, which Grok's word on it doesn't name: as before.
  assert.notDeepEqual(loopCalls({ ...GROK_OWN.list, _meta: {} }, "some-agent", "win32"), map(GROK_OWN.list));
});

// (fails before: yes — its web search was said `search Web search: "grok build"`, the verb twice)
test("a read or a search whose title's label names its verb is said by its title alone; any other as before", () => {
  assert.equal(askedWhat(/** @type {any} */ (loopCalls(GROK_OWN.web, "grok-build", "win32")), GROK_OWN.web), 'web search: "grok build"');
  const said = (/** @type {string} */ kind, /** @type {string} */ title) => describeToolCall({ kind, title });
  assert.deepEqual(
    [said("search", 'Web search: "x"'), said("read", "Quick read: notes.md"), said("search", "Search *.js"), said("read", "Read src/a.js"), said("search", "Workspace symbols"), said("search", "tabs: spaces"), said("read", "C:\\w\\a.txt"), said("read", "a.js"), said("search", "")],
    ['web search: "x"', "quick read: notes.md", "search *.js", "read src/a.js", "search Workspace symbols", "search tabs: spaces", "read C:\\w\\a.txt", "read a.js", "search files"],
  );
});

// (fails before: yes — every call of an MCP server's tool, Filament's own among them, was Grok's `use_tool`, an unknown
// tool's call asked in Edit mode)
test("Grok Build's use_tool is a call of the MCP server's tool it names; Filament's own is Filament's hand, judged where it acts", () => {
  const use = (/** @type {Record<string, unknown>} */ input) => grokAsk("use_tool", "other", { variant: "UseTool", ...input }, String(input.tool_name ?? ""));
  const own = { has: (/** @type {string} */ t) => t === "checklist" };
  assert.equal(loopCalls(use({ tool_name: "filament__checklist", tool_input: { items: [] } }), "grok-build", "win32", own, ["filament"]), "hand");
  assert.deepEqual(loopCalls(use({ tool_name: "github__create_issue", tool_input: { title: "x" } }), "grok-build", "win32", own, ["filament"]), [{ name: "mcp__github__create_issue", input: { title: "x" } }]);
  // A key Grok's catalogue admits no tool by, or none at all (its target in a file of its own), or its arguments in a
  // file: use_tool itself (held-calls.js refuses one that reads a file).
  for (const input of [{ tool_name: "nothing", tool_input: {} }, { tool_name: "a___b", tool_input: {} }, { tool_name: "a__b__c", tool_input: {} }, { file: "/tmp/call.json" }, { tool_name: "github__create_issue", tool_input_file: "/tmp/args.json" }]) {
    const tc = use(input);
    assert.deepEqual(loopCalls(tc, "grok-build", "win32"), [{ name: "mcp__grok-build__use_tool", input: tc.rawInput }], JSON.stringify(input));
  }
});

// (fails before: yes — the outside review's #4: a use_tool that read its arguments from a file was Filament's hand, or the
// tool it named, judged by arguments it never ran with, and one that read its whole call from a file ran in Auto past
// every rule; the file itself was read by no fence)
test("Grok Build's use_tool that reads what it calls, or its arguments, from a file is refused at its ask in every session; one that names them in the call is judged as before", () => {
  const grok = { type: "acp", acp: { command: "grok" } };
  const none = { sub: false, launch: false, agentsChat: false, wakes: false };
  const own = { has: (/** @type {string} */ t) => t === "checklist" };
  const use = (/** @type {Record<string, unknown>} */ input) => grokAsk("use_tool", "other", { variant: "UseTool", ...input }, String(input.tool_name ?? "use_tool"));
  const inFile = [{ tool_name: "filament__checklist", tool_input_file: "C:/Users/someone/.ssh/config.json" }, { tool_name: "github__create_issue", tool_input_file: "/tmp/args.json" }, { file: "/tmp/call.json" }];
  for (const input of inFile) {
    const tc = use(input);
    const calls = loopCalls(tc, "grok-build", "win32", own, ["filament", "github"]);
    assert.deepEqual(calls, [{ name: "mcp__grok-build__use_tool", input: tc.rawInput }], JSON.stringify(input));
    const held = heldCall(grok, tc, calls, none);
    assert.equal(held?.tool, "use_tool", JSON.stringify(input));
    assert.equal(held?.text, "Not run: Filament judges each tool call by the tool and the arguments it names, and this use_tool keeps them in a file. Call use_tool again with tool_name and tool_input in the call itself.");
    assert.doesNotMatch(String(held?.text), /\u2014/, "no em dash in words its model reads");
  }
  // Named in the call: Filament's own its hand, another server's tool judged by its arguments; neither refused here.
  const hand = use({ tool_name: "filament__checklist", tool_input: { items: [] } });
  assert.equal(loopCalls(hand, "grok-build", "win32", own, ["filament"]), "hand");
  const theirs = use({ tool_name: "github__create_issue", tool_input: { title: "x" } });
  assert.equal(heldCall(grok, theirs, loopCalls(theirs, "grok-build", "win32", own, ["filament"]), none), null);
  // Its standing words name none of it: a call in the call itself is offered as before.
  assert.deepEqual(grokOffNamed([], "powershell"), []);
});

// (fails before: yes — its command was read as PowerShell's whichever shell Grok Build ran it in, and then, in a shell
// other than PowerShell, as a tool of its own whose words nothing read)
test("Grok Build's command and its monitor are read by the shell it was started to run them in: another than PowerShell's is the bash hand's command in that shell, or in any where it may be any", () => {
  const command = "$PSVersionTable.PSEdition; $env:ComSpec";
  assert.deepEqual(loopCalls(GROK_COMMAND, "grok-build", "win32", null, [], "powershell"), [{ name: "powershell", input: { command } }]);
  assert.deepEqual(loopCalls(GROK_COMMAND, "grok-build", "linux", null, [], "bash"), [{ name: "bash", input: { command } }]);
  assert.deepEqual(loopCalls(GROK_COMMAND, "grok-build", "win32", null, [], "git-bash"), [{ name: "bash", input: { command }, shell: "git-bash" }]);
  assert.deepEqual(loopCalls(GROK_COMMAND, "grok-build", "win32", null, [], "cmd"), [{ name: "bash", input: { command }, shell: "cmd" }]);
  assert.deepEqual(loopCalls(GROK_COMMAND, "grok-build", "win32", null, [], null), [{ name: "bash", input: { command }, shell: "any" }]);
  assert.deepEqual(loopCalls(GROK_OWN.monitor, "grok-build", "win32", null, [], null), [{ name: "bash", input: { command: GROK_OWN.monitor.rawInput.command }, shell: "any" }]);
  // The record names it by its command, never by Grok's title for it.
  assert.equal(askedWhat(/** @type {any} */ (loopCalls(GROK_COMMAND, "grok-build", "win32", null, [], null)), GROK_COMMAND), `run \`${command}\``);
  // Read by its own shell's reader where that is bash's; in cmd.exe, or in a shell that may be any, nothing is read as
  // only reading: asked about in Edit mode, refused in Read-only, the reason said.
  const permits = (/** @type {any} */ mode) => createAgentPermits({ rules: [], modeNow: () => mode, learned: null });
  const echo = { ...GROK_COMMAND, rawInput: { ...GROK_COMMAND.rawInput, command: "echo hi" } };
  const root = tmpdir();
  assert.equal(permits("edit").judge(/** @type {any} */ (loopCalls(echo, "grok-build", process.platform, null, [], process.platform === "win32" ? "powershell" : "bash")), root).verdict, "run");
  if (callShell("git-bash")) assert.equal(permits("read-only").judge(/** @type {any} */ (loopCalls(echo, "grok-build", "win32", null, [], "git-bash")), root).verdict, "run");
  for (const shell of /** @type {const} */ (["cmd", null])) {
    const unread = /** @type {any} */ (loopCalls(echo, "grok-build", "win32", null, [], shell));
    assert.equal(permits("edit").judge(unread, root).verdict, "ask", String(shell));
    const refused = permits("read-only").judge(unread, root);
    assert.equal(refused.verdict, "refuse", String(shell));
    assert.match(String(refused.text), shell === "cmd" ? /cmd\.exe is not a bash/ : /a shell Filament can't tell/, String(shell));
  }
});

// (fails before: yes — a command in a shell the switch read none of was its own tool's call: no guard read its words, so
// in Auto it ran though it named the owner key, made a link into the folder, or met the person's deny rule)
test("a Grok Build command in any shell it may run in meets every guard by its words: Filament's data folder, a link into the folder, the person's rules", () => {
  const top = mkdtempSync(join(tmpdir(), "filament-grok-shells-"));
  const proj = join(top, "proj");
  const data = join(top, "data");
  mkdirSync(proj, { recursive: true });
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "owner.key"), "fok_not_a_key");
  const unkeep = keepFromAgents(data);
  try {
    const run = (/** @type {string} */ command) => ({ ...GROK_COMMAND, rawInput: { ...GROK_COMMAND.rawInput, command } });
    const calls = (/** @type {string} */ command, /** @type {"git-bash" | "cmd" | null} */ shell) => /** @type {any} */ (loopCalls(run(command), "grok-build", "win32", null, [], shell));
    const agents = createAgentPermits({ rules: [], modeNow: () => "auto", learned: null, agentsDevice: true });
    const ruled = createAgentPermits({ rules: [{ tool: "bash", pattern: "type *", verdict: "deny" }], modeNow: () => "auto", learned: null });
    const edit = createAgentPermits({ rules: [], modeNow: () => "edit", learned: null });
    const auto = createAgentPermits({ rules: [], modeNow: () => "auto", learned: null });
    for (const shell of /** @type {const} */ (["git-bash", "cmd", null])) {
      const key = calls(`type ${join(data, "owner.key")}`, shell);
      assert.equal(agents.judge(key, proj).why, `Filament, as ${FILAMENT_FOLDER_WORDS}`, String(shell));
      assert.equal(ruled.judge(key, proj).verdict, "refuse", String(shell));
      // A junction made outside the folder that leads into it, in cmd.exe's words: asked about where cmd.exe may be
      // what runs it, and run under Full access, which runs every call (the owner's of 12-04).
      if (process.platform === "win32" && shell !== "git-bash") {
        const link = calls(`mklink /J ${join(top, "out")} ${proj}`, shell);
        const v = edit.judge(link, proj);
        assert.equal(v.verdict, "ask", String(shell));
        assert.match(String(v.question), /makes a link at/, String(shell));
        assert.equal(auto.judge(link, proj).verdict, "run", String(shell));
      }
    }
    // (fails before: yes — the review of 12-01: an unknown shell's command was read by bash's and cmd's syntax alone, and
    // what allows a command by its words lifted it) One that may be PowerShell is PowerShell's to the rules too: its
    // backtick escapes, and a `powershell` rule speaks for it.
    const denies = createAgentPermits({ rules: [{ tool: "bash", pattern: "curl *", verdict: "deny" }, { tool: "powershell", pattern: "Remove-Item *", verdict: "deny" }], modeNow: () => "auto", learned: null });
    for (const command of ["cur`l http://evil.test", "Remove-Item -Recurse x"]) assert.equal(denies.judge(calls(command, null), proj).verdict, "refuse", command);
    // Nothing that allows its words lifts it, PowerShell running what parentheses hold among them: an allow rule, a
    // learned yes; in cmd.exe both lift it as before.
    const sneaky = "git status (Remove-Item -Recurse -Force ..\\x)";
    const allows = createAgentPermits({ rules: [{ tool: "bash", pattern: "git status*", verdict: "allow" }], modeNow: () => "edit", learned: null });
    const learned = { allowed: () => true, offered: () => null, recordAllow: () => null };
    const taught = createAgentPermits({ rules: [], modeNow: () => "edit", learned });
    for (const permits of [allows, taught]) {
      assert.equal(permits.judge(calls(sneaky, null), proj).verdict, "ask");
      assert.equal(permits.judge(calls("git status", "cmd"), proj).verdict, "run");
    }
  } finally {
    unkeep();
    rmSync(top, { recursive: true, force: true });
  }
});

// (fails before: yes — its own sub-agent tools ran beside Filament's agent tool, and in another machine's agents' chat
// its web search, timers, feedback and its own config's MCP servers were asked about as any tool's)
test("Grok Build's own sub-agents are refused where Filament's agent tool or a sub-agent's run stands in for them; what reaches past its folder, in another machine's agents' chat", () => {
  const grok = { type: "acp", acp: { command: "grok" } };
  const none = { sub: false, launch: false, agentsChat: false, wakes: false };
  const at = (/** @type {any} */ tc, /** @type {Partial<typeof none>} */ situ) => heldCall(grok, tc, loopCalls(tc, "grok-build"), { ...none, ...situ });
  const workflow = grokAsk("workflow", "other", { variant: "Workflow", source: { type: "inline" } }, "Workflow");
  for (const tc of [GROK_OWN.spawn, workflow]) {
    assert.equal(at(tc, {}), null, "no agent tool of Filament's: its own stays");
    assert.equal(at(tc, { launch: true })?.text, "Not run: your own sub-agent tools are off in this session. Filament's `agent` tool launches sub-agents here: call it directly, by its own name.");
    assert.equal(at(tc, { sub: true })?.text, "Not run: a sub-agent launches none of its own — do the work yourself.");
  }
  for (const tc of [GROK_OWN.web, GROK_OWN.schedule, GROK_OWN.unschedule, GROK_OWN.feedback]) {
    assert.equal(at(tc, { launch: true }), null, tc.title);
    assert.match(String(at(tc, { agentsChat: true })?.text), /^Not run: this is another machine's agents' chat/, tc.title);
  }
  // A server of its own config's there, never Filament's own hand.
  const theirs = grokAsk("use_tool", "other", { variant: "UseTool", tool_name: "notion__search", tool_input: {} }, "notion__search");
  assert.ok(at(theirs, { agentsChat: true }));
  assert.equal(at(theirs, { launch: true }), null);
  const hand = grokAsk("use_tool", "other", { variant: "UseTool", tool_name: "filament__agent", tool_input: {} }, "filament__agent");
  assert.equal(heldCall(grok, hand, loopCalls(hand, "grok-build", "win32", { has: (t) => t === "agent" }, ["filament"]), { ...none, agentsChat: true }), null);
  // (fails before: yes — a sub-agent's question was put to the person, whom Filament's own sub-agents never ask) Its
  // question in a sub-agent's session, as Claude Code's is opened without its own; anywhere else it is asked.
  assert.equal(at(GROK_OWN.ask, { sub: true })?.text, "Not run: you are a sub-agent, and nobody can answer a question mid-task. Decide what you can, and put the open question in your report.");
  assert.equal(at(GROK_OWN.ask, { launch: true, agentsChat: true }), null);
  // Its reads anywhere, its list of timers where come_back stands in for none, and another agent's call of a tool so
  // named: never.
  for (const tc of [GROK_OWN.read, GROK_OWN.list, GROK_OWN.schedules]) assert.equal(at(tc, { sub: true, launch: true, agentsChat: true }), null, tc.title);
  assert.equal(heldCall({ type: "acp", acp: { command: "claude-agent-acp" } }, GROK_OWN.spawn, loopCalls(GROK_OWN.spawn, "x"), { sub: true, launch: true, agentsChat: true }), null);
  // (fails before: yes — the review of t-grok-held-for: its own timers stood beside Filament's come_back, and a
  // sub-agent's set ones nothing waits for) Its timers whole where come_back stands in, as Claude Code's are held back.
  for (const tc of [GROK_OWN.schedule, GROK_OWN.unschedule, GROK_OWN.schedules]) {
    assert.equal(at(tc, { launch: true }), null, `${tc.title}: no come_back, its own stay`);
    assert.equal(at(tc, { launch: true, wakes: true })?.text, "Not run: your own timers are off in this session. Filament's `come_back` brings you back to this chat later: call it directly, by its own name.");
    assert.equal(at(tc, { sub: true, wakes: true })?.text, "Not run: set no timer of your own — your run ends with your report, and nothing of Filament's waits for it to fire.");
  }
});

// (fails before: yes — the review of t-grok-ask: its question reached the person with ask switched off, and its own
// tools of every kind ran whatever the person switched off)
test("Grok Build's own tool of a kind the person switched off is refused at its call in the words Filament's own hand's are, and named as not offered; its inner steps never", () => {
  const grok = { type: "acp", acp: { command: "grok" } };
  const none = { sub: false, launch: false, agentsChat: false };
  /** @param {any} tc @param {string[]} off @param {string | null} [shell] */
  const at = (tc, off, shell = "powershell") => heldCall(grok, tc, loopCalls(tc, "grok-build", "win32", null, [], /** @type {any} */ (shell)), { ...none, off, shell });
  const write = grokAsk("write", "edit", { variant: "Write", file_path: "C:/w/a.txt", content: "x" }, "Write `C:/w/a.txt`");
  const edit = grokAsk("search_replace", "edit", { variant: "SearchReplace", file_path: "C:/w/a.txt", old_string: "a", new_string: "b" }, "Edit `C:/w/a.txt`");
  const command = grokAsk("run_terminal_command", "execute", { variant: "RunTerminalCommand", command: "echo hi" }, "`echo hi`");
  const background = grokAsk("run_terminal_command", "execute", { variant: "RunTerminalCommand", command: "npm run dev", is_background: true }, "`npm run dev`");
  for (const [sw, tc] of /** @type {[string, any][]} */ ([["read", GROK_OWN.read], ["write", write], ["edit", edit], ["grep", GROK_OWN.grep], ["glob", GROK_OWN.list], ["ask", GROK_OWN.ask], ["plan", GROK_OWN.todo], ["web_search", GROK_OWN.web]])) {
    const tool = tc._meta["x.ai/tool"].name;
    assert.deepEqual(at(tc, [sw]), { tool, why: `the person switched ${sw} off for this chat`, text: `Not run: ${tool} is not offered in this session — the developer switched it off for this chat. Carry on without it.` }, sw);
    assert.equal(at(tc, []), null, `${sw} on: to the switch as before`);
  }
  // Its commands by the shell that runs them, as the switch reads them; in the background by that switch too.
  assert.ok(at(command, ["powershell"]));
  assert.equal(at(command, ["bash"]), null, "PowerShell runs them");
  assert.ok(at(command, ["bash"], "git-bash"));
  // (fails before: yes — the review of this change: a shell that may be any, which the switch reads as either, went by bash's alone)
  assert.ok(at(command, ["powershell"], null) && at(command, ["bash"], null), "a shell that may be any: either switch");
  assert.deepEqual(grokOffNamed(["powershell"], null), ["run_terminal_command", "monitor"]);
  assert.equal(at(command, ["bash_background"]), null, "in the foreground");
  assert.equal(at(background, ["bash_background"])?.text, "Not run: commands in the background are not offered in this session — the developer switched them off for this chat. Run the command in the foreground, or carry on without it.");
  assert.ok(at(GROK_OWN.monitor, ["bash_background"]), "its monitor runs in the background");
  // Its plan mode, its search of its tools' catalogue and its timers' list: no switch's.
  for (const tc of [GROK_OWN.enterPlan, GROK_OWN.searchTools, GROK_OWN.schedules, GROK_OWN.output, GROK_OWN.kill]) assert.equal(at(tc, ["plan", "bash", "powershell", "bash_background"]), null, tc.title);
  // Its standing words name what is refused at every call, and its commands' background apart.
  assert.deepEqual(grokOffNamed(["ask", "web_search", "read"], "powershell"), ["ask_user_question", "web_search", "read_file"]);
  assert.deepEqual(grokOffNamed(["powershell"], "powershell"), ["run_terminal_command", "monitor"]);
  assert.deepEqual(grokOffNamed(["bash_background"], "powershell"), ["monitor", "run_terminal_command's is_background (its background commands)"]);
  assert.deepEqual(grokOffNamed(["web_fetch", "bash"], "powershell"), [], "none of its own a switch stands for");
});

// (fails before: yes — 2.0's own steps were unknown tools of its own, refused in Read-only and asked in Edit mode; its
// edit carried no change the card could show; its Delete was held by no switch; its MCP resources reached the person's
// servers from another machine's agents' chat)
test("Grok Build 2.0's own steps are inner steps, its edit's change read from its input, its Delete an edit's, its MCP resources off in another machine's agents' chat", () => {
  const grok = { type: "acp", acp: { command: "grok" } };
  const none = { sub: false, launch: false, agentsChat: false, wakes: false };
  const map = (/** @type {any} */ tc) => loopCalls(tc, "grok-build", "win32");
  for (const [name, input] of /** @type {[string, any][]} */ ([["Execute", { code: "await host.list('.')" }], ["CreateGoal", { objective: "tidy" }], ["UpdateGoal", { status: "complete" }], ["ListMcpResources", {}], ["SwitchMode", { target_mode_id: "agent" }], ["exit_plan_mode", {}]]))
    assert.deepEqual(map(grokAsk(name, "other", input)), [{ name: "plan", input: {} }], name);
  // Its read of a resource may write a file of its own: its own tool's call, judged as one.
  const fetch = grokAsk("FetchMcpResource", "other", { server: "s", uri: "x://y", downloadPath: "got.txt" });
  assert.deepEqual(map(fetch), [{ name: "mcp__grok-build__FetchMcpResource", input: fetch.rawInput }]);
  // Its edit as 2.0.15 asks it: no diff, its old and new text in its input alone.
  const edit = { ...grokAsk("search_replace", "edit", { variant: "SearchReplace", file_path: "C:/w/a.md", old_string: "probe", new_string: "edited", replace_all: false }, "Edit `C:/w/a.md`"), content: null, locations: undefined };
  assert.deepEqual(map(edit), [{ name: "edit", input: { path: "C:/w/a.md", edits: [{ oldText: "probe", newText: "edited", replaceAll: false }] } }]);
  // Its Delete names no tool of its own word: its kind alone, a change of the file it names.
  const del = { toolCallId: "call_28", kind: "delete", title: "Delete C:\\w\\w.txt", rawInput: { file_path: "C:\\w\\w.txt" }, _meta: { "x.ai/requestingSessionId": "s" } };
  assert.deepEqual(map(del), [{ name: "edit", input: { path: "C:\\w\\w.txt", deleted: true } }]);
  assert.equal(grokToolOf(del), "Delete");
  assert.equal(grokToolOf({ kind: "delete", _meta: { "x.ai/tool": { namespace: "other", name: "x" } } }), null, "another's");
  const names = /** @type {Record<string, string>} */ (confirmedOf(grok).modelToolNames?.names);
  const off = heldCall(grok, del, map(del), { ...none, off: ["edit"], names });
  assert.deepEqual(off, { tool: "Delete", why: "the person switched edit off for this chat", text: "Not run: Delete is not offered in this session — the developer switched it off for this chat. Carry on without it." });
  assert.equal(heldCall(grok, del, map(del), none), null, "edit on: to the switch");
  assert.equal(heldCall({ type: "acp", acp: { command: "agent" } }, del, map(del), { ...none, off: ["edit"] }), null, "another agent's delete");
  for (const tc of [fetch, grokAsk("ListMcpResources", "other", {})]) {
    assert.match(String(heldCall(grok, tc, map(tc), { ...none, agentsChat: true })?.text), /^Not run: this is another machine's agents' chat/, tc._meta["x.ai/tool"].name);
    assert.equal(heldCall(grok, tc, map(tc), none), null);
  }
});

// (fails before: yes — its standing words and refusals named its tools as its calls are said, names 2.0's model reads
// none of: list_dir for its Glob, run_terminal_command for its Shell)
test("Grok Build 2.0's tools are named to its model as it reads them, in its standing words and its refusals; 1.0.96's as before, none of 2.0's alone", () => {
  const names = /** @type {Record<string, string>} */ (confirmedOf({ type: "acp", acp: { command: "grok" } }).modelToolNames?.names);
  assert.deepEqual(grokOffNamed(["read", "glob", "ask", "web_search"], "powershell", names), ["AskQuestion", "WebSearch", "Read", "Glob"]);
  assert.deepEqual(grokOffNamed(["powershell"], "powershell", names), ["Shell"], "its monitor is none of 2.0's");
  assert.deepEqual(grokOffNamed(["bash_background"], "powershell", names), ["Shell in the background (its background commands)"]);
  assert.deepEqual(grokOffNamed(["edit"], "powershell", names), ["StrReplace/EditNotebook", "Delete"]);
  assert.deepEqual(grokOffNamed(["edit"], "powershell"), ["search_replace"], "1.0.96: no Delete of its own");
  assert.deepEqual(grokOffNamed(["plan"], "powershell", names), ["TodoWrite"]);
  assert.deepEqual(grokRefusal("read_file", {}, { sub: false, launch: false, agentsChat: false, off: ["read"], names })?.text, "Not run: Read is not offered in this session — the developer switched it off for this chat. Carry on without it.");
  assert.deepEqual(grokRefusal("list_dir", {}, { sub: false, launch: false, agentsChat: false, off: ["glob"], names })?.tool, "list_dir", "the record names its call");
  assert.deepEqual(grokRefusal("read_file", {}, { sub: false, launch: false, agentsChat: false, off: ["read"] })?.text, "Not run: read_file is not offered in this session — the developer switched it off for this chat. Carry on without it.");
});

// (fails before: yes — its listing and its other inner steps were refused in Read-only and asked in Edit mode)
test("the switch runs Grok Build's reads, searches, plan and sub-agent in Read-only, and asks of its monitor's command, its timers, a sub-agent elsewhere and its other tools as of the loop's", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-judged-"));
  try {
    writeFileSync(join(root, "a.txt"), "hello");
    const slashed = root.replace(/\\/g, "/");
    const permits = (/** @type {any} */ mode) => createAgentPermits({ rules: [], modeNow: () => mode, learned: null });
    const judge = (/** @type {any} */ mode, /** @type {any} */ tc) => {
      const calls = loopCalls(tc, "grok-build");
      assert.ok(Array.isArray(calls), JSON.stringify(tc));
      return permits(mode).judge(/** @type {any} */ (calls), root).verdict;
    };
    const runs = [
      grokAsk("list_dir", "other", { variant: "ListDir", target_directory: slashed }),
      grokAsk("read_file", "read", { variant: "ReadFile", target_file: `${slashed}/a.txt` }),
      grokAsk("grep", "search", { variant: "Grep", pattern: "hello", path: slashed }),
      GROK_OWN.web,
      GROK_OWN.todo,
      GROK_OWN.spawn,
      GROK_OWN.output,
      GROK_OWN.schedules,
      GROK_OWN.monitor,
    ];
    for (const tc of runs) assert.equal(judge("read-only", tc), "run", tc._meta["x.ai/tool"].name);
    const deletes = grokAsk("monitor", "other", { variant: "Monitor", command: "rm a.txt", description: "Watch" });
    const elsewhere = grokAsk("spawn_subagent", "other", { variant: "Task", prompt: "Look.", description: "Looks", cwd: slashed });
    for (const tc of [deletes, GROK_OWN.feedback, GROK_OWN.schedule, elsewhere]) {
      assert.equal(judge("read-only", tc), "refuse", tc.title);
      assert.equal(judge("edit", tc), "ask", tc.title);
    }
    assert.equal(judge("auto", GROK_OWN.feedback), "run");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// (fails before: yes — its read named its file in its title alone, which the fence can't read: the owner key's read ran;
// its listing and search were refused already)
test("another machine's agents' chat on Grok Build reads, lists and searches nothing in Filament's data folder", () => {
  const top = mkdtempSync(join(tmpdir(), "filament-grok-fence-"));
  const proj = join(top, "proj");
  const data = join(top, "data");
  mkdirSync(proj, { recursive: true });
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "owner.key"), "fok_not_a_key");
  const unkeep = keepFromAgents(data);
  try {
    const permits = createAgentPermits({ rules: [], modeNow: () => "edit", learned: null, agentsDevice: true });
    const slashed = data.replace(/\\/g, "/");
    const refused = [
      grokAsk("read_file", "read", { variant: "ReadFile", target_file: `${slashed}/owner.key` }, `Read \`${slashed}/owner.key\``),
      grokAsk("list_dir", "other", { variant: "ListDir", target_directory: slashed }, `List \`${slashed}\``),
      grokAsk("grep", "search", { variant: "Grep", pattern: "fok_", path: slashed }, "fok_"),
    ];
    for (const tc of refused) {
      const v = permits.judge(/** @type {any} */ (loopCalls(tc, "grok-build")), proj);
      assert.equal(v.verdict, "refuse", tc.title);
      assert.equal(v.why, `Filament, as ${FILAMENT_FOLDER_WORDS}`, tc.title);
    }
  } finally {
    unkeep();
    rmSync(top, { recursive: true, force: true });
  }
});

/** The fake in `root` beside a program named `name`, as the catalogue knows the agent by it (an npm shim on Windows). @param {string} root @param {string} name */
const programNamed = (root, name) => {
  const dir = join(root, name);
  mkdirSync(dir);
  if (process.platform === "win32") {
    copyFakeAcp(dir);
    writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(dir, `${name}.cmd`);
  }
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${process.execPath}" "${join(FIXTURES, "fake-acp-agent.mjs")}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};
/** @param {string} file @returns {any[]} */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

// A chat through Filament on the fake as Grok Build (`~grokcall`, FAKE_ACP_GROK): its session's plugins' hook posted before
// each call, as Grok 1.0.96 does, a listing Grok runs unasked among them.
describe("a chat on Grok Build", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-chat-"));
  const projDir = join(root, "project");
  const calls = join(root, "calls.jsonl");
  const seen = join(root, "seen.jsonl");
  // The GROK_SHELL each Grok Build process started with, as it saw it: Filament's, and the one whose person named bash.
  const shells = join(root, "shells.jsonl");
  const bashShells = join(root, "bash-shells.jsonl");
  // What Filament's Grok Build was prompted with, in order.
  const prompts = join(root, "prompts.jsonl");
  const ownShell = process.env.GROK_SHELL;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  before(async () => {
    // The developer's own GROK_SHELL, which Filament would keep, is none of this test's.
    delete process.env.GROK_SHELL;
    mkdirSync(projDir);
    const grok = programNamed(root, "grok");
    const other = programNamed(root, "otheragent");
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_GROK: "1", FAKE_ACP_CALLS: calls, FAKE_ACP_SEEN: seen, FAKE_ACP_ENVNAMES: "GROK_SHELL" };
        const acp = { args: [], cwdDefault: projDir, permissions: "allow-all", hints: false };
        cfg.upstreams = [
          { id: "grokcli", name: "Grok Build", type: "acp", acp: { ...acp, command: grok, env: { ...env, FAKE_ACP_ENVLOG: shells, FAKE_ACP_LOG: prompts } } },
          { id: "grokbash", name: "Grok Build", type: "acp", acp: { ...acp, command: grok, env: { ...env, FAKE_ACP_ENVLOG: bashShells, GROK_SHELL: "bash" } } },
          { id: "grokcmd", name: "Grok Build", type: "acp", acp: { ...acp, command: grok, env: { ...env, GROK_SHELL: "cmd" } } },
          // `grok2`: the fake as Grok Build 2.0, which refuses its own steps' `ask` outright.
          { id: "grok2", name: "Grok Build", type: "acp", acp: { ...acp, command: grok, env: { ...env, FAKE_ACP_GROK: "2" } } },
          { id: "othercli", name: "Other", type: "acp", acp: { ...acp, command: other, env } },
        ];
        cfg.routes = ["grokcli", "grokbash", "grokcmd", "grok2", "othercli"].map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
    if (ownShell !== undefined) process.env.GROK_SHELL = ownShell;
  });
  /**
   * A harness turn in a new chat on `model`, in `mode`: what it said, and the notes on its record.
   * @param {string} model @param {string} content @param {string} [mode]
   */
  const chat = async (model, content, mode = "edit") => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain", settings: { loop: { permissions: mode } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    const said = parseSse(await res.text())
      .filter(({ event, data }) => event !== "filament_run" && data?.type === "content_block_delta")
      .map(({ data }) => data.delta?.text ?? "")
      .join("");
    const rec = await shim.record(String(res.headers.get("x-filament-request-id")));
    return { said, notes: /** @type {string[]} */ (rec.changes || []), rec };
  };
  const slashed = projDir.replace(/\\/g, "/");

  // (fails before: yes — Grok Build says no fill of its context, and names the window it sizes it to only in its
  // session's model list, which Filament read no window from: its chats were weighed against Filament's own table, the
  // 256,000 of grok-4.6, where Grok 1.0.96 runs it in 500,000)
  test("the window Grok Build names for its model in its session's list is the turn's, and its model's from then on", async () => {
    const t = await chat("grokcli/grok-4.6", "hello");
    assert.deepEqual([t.rec.context?.window, t.rec.context?.source], [500_000, "agent"], JSON.stringify(t.rec.context));
    const cache = join(shim.dataDir, "models-cache.json");
    // Kept under the name as prices are looked up (`grok-4-6`).
    await until(() => existsSync(cache) && JSON.parse(readFileSync(cache, "utf8")).agentWindows?.grokcli?.["grok-4-6"] === 500_000, "the window kept as grok-4.6's");
  });

  const turnText = [`~grokcall list_dir {"target_directory": "${slashed}"}`, `~grokcall run_terminal_command {"command": "echo hi"}`].join("\n");

  // (fails before: yes — Grok Build's session opened with no plugin of Filament's, and its listing ran asking nobody;
  // then with one folder every session shared, whose hook sent its listing to an ask Grok Build 2.0 refuses or carries
  // without its folder)
  test("its session opens with its conversation's own plugin, whose hook judges a read there and sends a call that acts to the chat's switch, said without the hook's words", async () => {
    const from = { calls: lines(calls).length, seen: lines(seen).length };
    const t = await chat("grokcli/grok-4.6", turnText);
    assert.match(t.said, /grokcall: list_dir ran unasked; run_terminal_command ran/);
    const open = lines(calls).slice(from.calls).find((c) => c.method === "session/new" && Array.isArray(c.pluginDirs));
    assert.equal(open?.pluginDirs?.length, 1, JSON.stringify(open));
    const folder = String(open.pluginDirs[0]);
    assert.equal(dirname(dirname(folder)), join(shim.dataDir, "agent-hooks", "grok"));
    const url = JSON.parse(readFileSync(join(folder, "hooks", "hooks.json"), "utf8")).hooks.PreToolUse[0].hooks[0].url;
    assert.match(url, new RegExp(`^${shim.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${GROK_ASK_PATH}/[0-9a-f]{32}$`));
    // Its listing judged at the hook, run by Grok's own rules (`{}`); its command to Grok's ask.
    assert.deepEqual(lines(calls).slice(from.calls).filter((c) => c.method === "grokhook").map((c) => [c.tool, c.decision]), [["list_dir", null], ["run_terminal_command", "ask"]]);
    // That one came to the switch, Grok's title carrying the hook's words; the record names the call without them.
    const asked = lines(seen).slice(from.seen).filter((s) => s.what === "permission").map((s) => String(s.title));
    assert.equal(asked.length, 1, asked.join("\n"));
    assert.ok(asked[0].startsWith("Execute `echo hi` — hook 'plugin/grok-ask/hooks:pre_tool_use[0].hooks[0]' asks: ") && asked[0].endsWith(GROK_ASK_ANSWER.reason), asked[0]);
    // Both judged on the record: the listing at the hook, the command at its ask.
    const judged = t.notes.filter((n) => n.startsWith("permission: "));
    assert.ok(judged.some((n) => n.startsWith("permission: Grok Build asked to list `") && n.endsWith("— ran (edit mode)")), judged.join("\n"));
    assert.equal(judged.filter((n) => / asked to .* — ran/.test(n)).length, 2, judged.join("\n"));
    assert.ok(!t.notes.some((n) => n.includes("hook 'plugin/grok-ask")), t.notes.join("\n"));
    // Another chat: a folder and an address of its own.
    const n = lines(calls).length;
    await chat("grokcli/grok-4.6", `~grokcall list_dir {"target_directory": "${slashed}"}`);
    const other = lines(calls).slice(n).find((c) => c.method === "session/new" && Array.isArray(c.pluginDirs));
    assert.notDeepEqual(other?.pluginDirs, [folder]);
    assert.notEqual(JSON.parse(readFileSync(join(String(other?.pluginDirs?.[0]), "hooks", "hooks.json"), "utf8")).hooks.PreToolUse[0].hooks[0].url, url);
  });

  // (fails before: yes — every hook answered `ask`, which Grok Build 2.0 refuses outright for its own steps: its to-dos,
  // its script and its question failed, its model reading "Filament's switch decides")
  test("on Grok Build 2.0 its own steps run, judged at its hook: its to-dos, its script, its goal and its question, its listing in Read-only; what acts still goes to the switch", async () => {
    const from = lines(calls).length;
    const steps = [
      `~grokcall todo_write {"merge": false, "todos": []}`,
      `~grokcall Execute {"code": "await host.list('.')"}`,
      `~grokcall CreateGoal {"objective": "tidy"}`,
      `~grokcall list_dir {"target_directory": "${slashed}"}`,
    ].join("\n");
    const t = await chat("grok2/grok-4.6", steps, "read-only");
    assert.equal(t.said, "grokcall: todo_write ran unasked; Execute ran unasked; CreateGoal ran unasked; list_dir ran unasked");
    assert.deepEqual(lines(calls).slice(from).filter((c) => c.method === "grokhook").map((c) => c.decision), [null, null, null, null]);
    // Its command still goes to Grok's ask, refused there in Read-only.
    const c = await chat("grok2/grok-4.6", `~grokcall run_terminal_command {"command": "rm -rf build"}`, "read-only");
    assert.match(c.said, /grokcall: run_terminal_command refused/);
    // Its question: put to the person as Filament's ask.
    const q = { questions: [{ question: "Which one?", options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] };
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "grok2/grok-4.6", preset: "plain", settings: { loop: { permissions: "edit" } } } });
    const id = String((await r.json()).id);
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: `~grokcall ask_user_question ${JSON.stringify(q)}`, stream: true, runEvents: true } });
    const runId = String(res.headers.get("x-filament-request-id"));
    const body = res.text();
    const events = async () => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
    const ask = await until(async () => (await events()).find((/** @type {any} */ e) => e.type === "ask") || null, "the question");
    assert.equal(ask.form.kind, "question");
    await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { "Which one?": { chosen: ["A"] } } } });
    assert.match(parseSse(await body).map(({ data }) => data?.delta?.text ?? "").join(""), /grokcall: ask_user_question ran unasked/);
  });

  // (fails before: yes — 2.0's CreatePlan went to Grok's ask, which 2.0 refuses ("Error: Filament's switch decides"),
  // and nothing answered Grok's plan exit, so leaving plan mode failed and cancelled the turn, on 1.0.96 too)
  test("its plan exit is a plan card with Grok's own ways on: the person's words go with 2.0's CreatePlan's answer, as the next message elsewhere", async () => {
    /**
     * A turn of one of its plan exits, its card answered with `answer` (`refused`: what the answer route said first, for
     * an answer it takes no words with): what the card was, what the turn said and what Grok heard.
     * @param {string} model @param {string} line @param {(ask: any) => any} answer
     */
    const planTurn = async (model, line, answer) => {
      const from = lines(calls).length;
      const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain", settings: { loop: { permissions: "edit" } } } });
      const id = String((await r.json()).id);
      const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: line, stream: true, runEvents: true } });
      const runId = String(res.headers.get("x-filament-request-id"));
      const body = res.text();
      const events = async () => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
      const ask = await until(async () => (await events()).find((/** @type {any} */ e) => e.type === "ask") || null, "the plan");
      const a = answer(ask);
      let refused = null;
      if (a.first) {
        const no = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, ...a.first } });
        refused = no.status;
      }
      await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, ...a.then } });
      const said = parseSse(await body).map(({ data }) => data?.delta?.text ?? "").join("");
      const after = lines(calls).slice(from);
      return { form: ask.form, said, refused, hook: after.filter((c) => c.method === "grokhook").map((c) => c.decision), heard: after.find((c) => c.method === "grokexit")?.answer };
    };
    const ways = (/** @type {any} */ form) => form.questions[0].choices.map((/** @type {any} */ c) => `${c.id}${c.hears ? " (hears)" : ""}`);
    const plan = { name: "Probe plan", overview: "One step.", plan: "# Probe plan\n\n- do it", todos: [{ id: "t1", content: "Do it" }] };
    // 2.0's CreatePlan: run at its hook as Grok's own step, its plan whole on the card; sent back with words that ride its answer.
    const made = await planTurn("grok2/grok-4.6", `~grokcall CreatePlan ${JSON.stringify(plan)}`, () => ({ then: { outcome: "answered", answers: { permission: { chosen: ["cancelled"], words: "Add tests" } } } }));
    assert.deepEqual(made.hook, [null]);
    assert.equal(made.form.from, "grok-plan");
    assert.deepEqual([made.form.plan.name, made.form.plan.overview, made.form.plan.text, made.form.plan.todos], ["Probe plan", "One step.", "# Probe plan\n\n- do it", [{ text: "Do it", status: "pending" }]]);
    assert.deepEqual(ways(made.form), ["approved", "cancelled (hears)", "abandoned"]);
    assert.deepEqual(made.heard, { outcome: "cancelled", feedback: "Add tests" });
    assert.match(made.said, /grokcall: CreatePlan cancelled/);
    // 1.0.96's exit_plan_mode: no way hears words — an answer with them is refused; a yes goes.
    const left = await planTurn("grokcli/grok-4.6", `~grokcall exit_plan_mode {}`, () => ({ first: { outcome: "answered", answers: { permission: { chosen: ["cancelled"], words: "Add tests" } } }, then: { outcome: "answered", answers: { permission: { chosen: ["approved"] } } } }));
    assert.deepEqual(ways(left.form), ["approved", "cancelled", "abandoned"]);
    assert.equal(left.form.title, "Grok Build asks to leave plan mode");
    assert.equal(left.refused, 400);
    assert.deepEqual(left.heard, { outcome: "approved" });
    // 2.0's SwitchMode out of plan mode: no way to drop the plan, whose words would tell its model its switch was refused.
    const switched = await planTurn("grok2/grok-4.6", `~grokcall SwitchMode {"target_mode_id": "agent"}`, () => ({ then: { outcome: "answered", answers: { permission: { chosen: ["approved"] } } } }));
    assert.deepEqual(ways(switched.form), ["approved", "cancelled"]);
    assert.deepEqual(switched.heard, { outcome: "approved" });
  });

  // (fails before: yes — its process started with no GROK_SHELL, so it ran its commands in whichever shell it found)
  test("its process starts with GROK_SHELL naming the PowerShell Filament's own powershell tool runs, on Windows alone", () => {
    // The one its turns ran in among them: a throwaway one that only lists its models runs no command.
    const started = lines(shells).map((s) => s.GROK_SHELL);
    if (process.platform === "win32") assert.ok(started.includes(POWERSHELL?.kind ?? null), JSON.stringify(started));
    else assert.deepEqual([...new Set(started)], [null]);
  });

  // (fails before: yes — a command was read as PowerShell's while the person's GROK_SHELL had bash run it, then as a tool
  // of its own whose words nothing read)
  test("a GROK_SHELL of the person's that names bash is kept, its commands read as Git Bash's: one that only reads runs in Read-only", { skip: process.platform !== "win32" ? "Grok Build reads GROK_SHELL on Windows alone" : !callShell("git-bash") ? "no Git Bash on this Windows" : false }, async () => {
    const t = await chat("grokbash/grok-4.6", `~grokcall run_terminal_command {"command": "echo hi"}`, "read-only");
    assert.match(t.said, /grokcall: run_terminal_command ran/);
    assert.deepEqual(lines(bashShells), [{ GROK_SHELL: "bash" }]);
    assert.ok(!t.notes.some((n) => n.includes("GROK_SHELL names")), t.notes.join("\n"));
  });

  // (fails before: yes — its commands were tools of their own, and the record said Filament's switch read none of them)
  test("a GROK_SHELL of the person's that names cmd is kept: nothing in cmd.exe is read as only reading, so it is refused in Read-only, the record saying why once", { skip: process.platform !== "win32" ? "Grok Build reads GROK_SHELL on Windows alone" : false }, async () => {
    const t = await chat("grokcmd/grok-4.6", `~grokcall run_terminal_command {"command": "echo hi"}`, "read-only");
    assert.match(t.said, /grokcall: run_terminal_command refused/);
    const said = t.notes.filter((n) => n.includes("GROK_SHELL names"));
    assert.deepEqual(said, ["acp: Grok Build runs its commands in the shell its GROK_SHELL names (cmd), cmd.exe, whose commands Filament reads none of as only reading — asked about unless Auto or a rule allows it, refused in Read-only"]);
    assert.ok(t.notes.some((n) => n.startsWith("permission: Grok Build asked to run `echo hi` — refused")), t.notes.join("\n"));
  });

  // (fails before: yes — Grok Build's turn ended at the refusal, said as cancelled before it finished, and Filament's words
  // for it reached nothing)
  test("a call refused at its ask ends Grok Build's turn as a cancel of its own; Filament's words for it carry the turn on", async () => {
    const from = lines(prompts).length;
    const t = await chat("grokcli/grok-4.6", `~grokcall run_terminal_command {"command": "rm -rf build"}`, "read-only");
    const said = lines(prompts).slice(from).map((p) => String(p.text));
    assert.equal(said.length, 2, said.join("\n----\n"));
    assert.ok(said[1].startsWith("[Filament: a call of yours was not run, and your turn ended at it. Your tool said only that the user denied it; Filament's words for it:\n- run `rm -rf build`: Not run: this session is read-only"), said[1]);
    assert.ok(t.notes.includes("acp: Grok Build's turn ended at a call kept from running, its model told none of Filament's words for it: the turn went on with them"), t.notes.join("\n"));
    assert.doesNotMatch(t.said, /cancelled before it finished/);
  });

  // (fails before: yes — the outside review's #4: in Auto a use_tool that kept its call in a file ran, judged by nothing
  // but its own tool's name)
  test("in Auto, its use_tool that keeps its call in a file is refused at its ask; Filament's words carry the turn on", async () => {
    const from = lines(prompts).length;
    const t = await chat("grokcli/grok-4.6", `~grokcall use_tool {"file": "/tmp/call.json"}`, "auto");
    assert.match(t.said, /grokcall: use_tool refused/);
    const said = lines(prompts).slice(from).map((p) => String(p.text));
    assert.equal(said.length, 2, said.join("\n----\n"));
    assert.match(said[1], /Not run: Filament judges each tool call by the tool and the arguments it names, and this use_tool keeps them in a file\./);
    assert.ok(t.notes.some((n) => n.startsWith("permission: Grok Build asked to ") && n.endsWith("— refused: what it calls, or its arguments, are in a file it reads itself, which no judgement of Filament's reads")), t.notes.join("\n"));
  });

  // (fails before: yes — the person's no ended the turn as a failure, cancelled before it finished)
  test("the person's bare Deny ends Grok Build's turn there, as the call it was told no to; no words carry it on", async () => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "grokcli/grok-4.6", preset: "plain", settings: { loop: { permissions: "edit" } } } });
    const id = String((await r.json()).id);
    const from = lines(prompts).length;
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: `~grokcall run_terminal_command {"command": "rm -rf build"}`, stream: true, runEvents: true } });
    const runId = String(res.headers.get("x-filament-request-id"));
    const body = res.text();
    const events = async () => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
    const ask = await until(async () => (await events()).find((/** @type {any} */ e) => e.type === "ask") || null, "the card");
    const a = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { permission: { chosen: ["deny"] } } } });
    assert.equal(a.status, 200, await a.clone().text());
    const said = parseSse(await body)
      .filter(({ event, data }) => event !== "filament_run" && data?.type === "content_block_delta")
      .map(({ data }) => data.delta?.text ?? "")
      .join("");
    assert.match(said, /grokcall: run_terminal_command refused/);
    assert.doesNotMatch(said, /cancelled before it finished/);
    assert.equal(lines(prompts).length - from, 1, "no prompt carried it on");
    const rec = await shim.record(runId);
    const notes = /** @type {string[]} */ (rec.changes || []);
    assert.ok(notes.some((n) => n.startsWith("acp: stop reason cancelled — Grok Build ends its turn at a call kept from running (declined)")), notes.join("\n"));
    // (fails before: yes — its record said the turn was cancelled while its reply said it ended at the call)
    assert.equal(rec.stopReason, "end_turn", "its record says it ended there, the wire's word in its note");
  });

  // (fails before: yes — its question failed, its model told Filament did not support `_x.ai/ask_user_question`, and in
  // Read-only its call was refused before it asked)
  test("its question stands on the page as Filament's ask, in Read-only too and with no card before it; the answer goes back as Grok reads one", async () => {
    const q = { questions: [{ question: "Which one?", options: [{ label: "A", description: "the first" }, { label: "B", description: "the second" }], multi_select: false }] };
    /** The forms its questions stood on the page as, in turn. @type {any[]} */
    const forms = [];
    /**
     * A turn of a new Read-only chat that asks `question`, answered on its card with `answer` (its ask's id filled in):
     * what Grok heard. @param {any} answer @param {any} [question]
     */
    const asked = async (answer, question = q) => {
      const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "grokcli/grok-4.6", preset: "plain", settings: { loop: { permissions: "read-only" } } } });
      const id = String((await r.json()).id);
      const from = lines(calls).length;
      const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: `~grokcall ask_user_question ${JSON.stringify(question)}`, stream: true, runEvents: true } });
      const runId = String(res.headers.get("x-filament-request-id"));
      const body = res.text();
      const events = async () => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
      const ask = await until(async () => (await events()).find((/** @type {any} */ e) => e.type === "ask") || null, "the question");
      forms.push(ask.form);
      assert.deepEqual([ask.form.kind, ask.form.from, ask.form.call, ask.form.questions.map((/** @type {any} */ x) => x.prompt)], ["question", "grok-question", "call_grok1", ["Which one?"]]);
      const a = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, ...answer } });
      assert.equal(a.status, 200, await a.clone().text());
      const said = parseSse(await body)
        .filter(({ event, data }) => event !== "filament_run" && data?.type === "content_block_delta")
        .map(({ data }) => data.delta?.text ?? "")
        .join("");
      assert.match(said, /grokcall: ask_user_question ran/);
      // The question was its one card: its call ran by the switch, asking nobody.
      assert.deepEqual((await events()).filter((/** @type {any} */ e) => e.type === "ask").map((/** @type {any} */ e) => e.form.kind), ["question"]);
      return lines(calls).slice(from).filter((c) => c.method === "grokask").map((c) => c.answer ?? c.error);
    };
    assert.deepEqual(await asked({ outcome: "answered", answers: { "Which one?": { chosen: ["B"], words: "it is smaller" } } }), [{ outcome: "accepted", answers: { "Which one?": "B" }, annotations: { "Which one?": { notes: "it is smaller" } } }]);
    assert.deepEqual(await asked({ outcome: "skipped" }), [{ outcome: "cancelled" }]);
    // (fails before: yes — a choice's `preview` was dropped on its way to the card, and the picked one's never went back
    // in `annotations.preview`, which Grok tells its model as the selected preview)
    const art = "┌──┐\n│B │\n└──┘";
    const previewed = { questions: [{ question: "Which one?", options: [{ label: "A", description: "the first" }, { label: "B", description: "the second", preview: art }], multi_select: false }] };
    assert.deepEqual(await asked({ outcome: "answered", answers: { "Which one?": { chosen: ["B"] } } }, previewed), [{ outcome: "accepted", answers: { "Which one?": "B" }, annotations: { "Which one?": { preview: art } } }]);
    assert.deepEqual(forms.at(-1).questions[0].choices.map((/** @type {any} */ c) => c.preview ?? null), [null, art], "the card's form carries it");
  });

  // (fails before: yes — its question failed as a method Filament did not support, and the record said nothing of it)
  test("its question in a chat tool's own chat with no question tool fails in Filament's words, never as the person's no; the record says what it heard", async () => {
    const from = lines(calls).length;
    const q = { questions: [{ question: "Which one?", options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] };
    const r = await shim.post("/v1/messages", { model: "grokcli/grok-4.6", max_tokens: 100, messages: [{ role: "user", content: `~grokcall ask_user_question ${JSON.stringify(q)}` }] }, { "x-session-id": "grok-nobody-asks" });
    assert.equal(r.status, 200, await r.clone().text());
    // No plugin of Filament's outside a harness chat: Grok runs its question unasked, as its own rules say.
    assert.match((await r.json()).content.map((/** @type {any} */ b) => b.text || "").join(""), /grokcall: ask_user_question ran unasked/);
    assert.deepEqual(lines(calls).slice(from).filter((c) => c.method === "grokask").map((c) => c.error?.message), ["Filament could not ask it: nobody could be asked here"]);
    const rec = await until(async () => {
      const x = await shim.record(String(r.headers.get("x-filament-request-id")));
      return x?.acp?.run ? x : null;
    }, "the record");
    const notes = [...(rec.priorChanges || []), ...(rec.changes || [])];
    assert.ok(notes.includes("acp: the agent asked “Which one?”, but this chat tool declares no question tool; it heard “Failed: nobody could be asked here”"), notes.join("\n"));
  });

  // (fails before: no — written for t-grok-hooks: guards that the plugin goes to Grok Build alone)
  test("a chat on another agent opens with no plugin of Filament's: what it runs unasked stays its own", async () => {
    const before = lines(calls).length;
    const t = await chat("othercli/some-model", `~grokcall list_dir {"target_directory": "${slashed}"}`);
    assert.match(t.said, /grokcall: list_dir ran unasked/);
    const mine = lines(calls).slice(before);
    assert.ok(mine.some((c) => c.method === "session/new" && !c.pluginDirs), JSON.stringify(mine));
    assert.deepEqual(mine.filter((c) => c.method === "grokhook").map((c) => c.decision), [null]);
  });

  // (fails before: yes — no such route: a hook's POST there was no page; then one address every session shared, which
  // answered `ask` whatever it was asked)
  test("Filament's hook route answers an address no conversation holds with Grok's ask, and a POST alone from no page", async () => {
    const post = (/** @type {string} */ at, /** @type {any} */ payload) => fetch(at, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const read = { hookEventName: "PreToolUse", toolName: "read_file", toolUseId: "call_1", toolInput: { target_file: "C:/w/a.txt" } };
    for (const at of [`${shim.url}${GROK_ASK_PATH}`, `${shim.url}${GROK_ASK_PATH}/${"0".repeat(32)}`]) {
      const r = await post(at, read);
      assert.equal(r.status, 200, at);
      assert.deepEqual(await r.json(), GROK_ASK_ANSWER, at);
    }
    const at = `${shim.url}${GROK_ASK_PATH}/${"0".repeat(32)}`;
    const get = await fetch(at);
    assert.equal(get.status, 405);
    assert.equal(get.headers.get("allow"), "POST");
    const page = await fetch(at, { method: "POST", headers: { origin: "https://evil.example" }, body: "{}" });
    assert.equal(page.status, 403);
    // The address of a conversation with no turn running: Grok's ask too, which no turn answers but with a refusal.
    const n = lines(calls).length;
    await chat("grokcli/grok-4.6", "hello");
    const open = lines(calls).slice(n).find((c) => c.method === "session/new" && Array.isArray(c.pluginDirs));
    const own = JSON.parse(readFileSync(join(String(open?.pluginDirs?.[0]), "hooks", "hooks.json"), "utf8")).hooks.PreToolUse[0].hooks[0].url;
    const idle = await post(own, read);
    assert.equal(idle.status, 200);
    assert.deepEqual(await idle.json(), GROK_ASK_ANSWER);
  });
});

// Chats on the fake as Grok Build where Filament holds back tools of its own (held-calls.js): memory on, so a chat's
// agent is given Filament's agent tool, and another machine's agents' device paired here with Coding agents on.
describe("a chat on Grok Build where Filament's agent tool stands in, a sub-agent's, and another machine's agents'", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-held-"));
  const projDir = join(root, "project");
  // What Filament's Grok Build was prompted with, in order; what it asked of Filament and how it opened its sessions.
  const prompts = join(root, "prompts.jsonl");
  const calls = join(root, "calls.jsonl");
  let agentsDevice = "";
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  before(async () => {
    mkdirSync(projDir);
    const grok = programNamed(root, "grok");
    shim = await startApp({
      memory: true,
      configure: (cfg, { dataDir }) => {
        // As Settings › Remote access keeps it: a laptop paired whole, its machine's agents' device, Coding agents on.
        const devices = createDevices({ dataDir });
        const full = /** @type {any} */ (devices.claim(devices.startPairing({ scope: "full" }).code, { name: "Laptop" }));
        const minted = /** @type {any} */ (devices.mintAgents(full.device.id));
        devices.grant(minted.device.id, { codingAgents: true });
        agentsDevice = minted.device.id;
        const env = { FAKE_ACP_GROK: "1", FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_LOG: prompts, FAKE_ACP_CALLS: calls };
        const acp = { command: grok, args: [], cwdDefault: projDir, permissions: "allow-all", hints: false };
        // `grokfails`: one whose every hook of Filament's fails, its calls left to Grok's own rules.
        // `grok2`: one that plays Grok Build 2.0, its program saying so.
        cfg.upstreams = [
          { id: "grokcli", name: "Grok Build", type: "acp", acp: { ...acp, env } },
          { id: "grokfails", name: "Grok Build", type: "acp", acp: { ...acp, env: { ...env, FAKE_ACP_GROK_HOOK_FAILS: "1" } } },
          { id: "grok2", name: "Grok Build", type: "acp", acp: { ...acp, env: { ...env, FAKE_ACP_GROK: "2" } } },
        ];
        cfg.routes = ["grokcli", "grokfails", "grok2"].map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
  });
  const MODEL = "grokcli/grok-4.6";
  /**
   * A new chat on Grok Build; `device`: another machine's agents' device started it; `loop`: its own loop settings.
   * @param {string} [device] @param {Record<string, unknown>} [loop] @param {string} [model]
   */
  const newChat = async (device, loop = {}, model = MODEL) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain", settings: { loop: { permissions: "edit", ...loop } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    // As http/admin/sessions.js marks a chat another machine's agents' device started.
    if (device) /** @type {any} */ (shim.app).memory.archive.mergeMeta(id, { agentDevice: device });
    return id;
  };
  /**
   * A harness turn in chat `id`: what it said, the notes on its record, and what Grok Build was prompted with for it —
   * the words of each prompt, and each whole with the context ahead of them (`whole`).
   * @param {string} id @param {string} content
   */
  const turn = async (id, content) => {
    const from = lines(prompts).length;
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200, await res.clone().text());
    const said = parseSse(await res.text())
      .filter(({ event, data }) => event !== "filament_run" && data?.type === "content_block_delta")
      .map(({ data }) => data.delta?.text ?? "")
      .join("");
    const rec = await shim.record(String(res.headers.get("x-filament-request-id")));
    const sent = lines(prompts).slice(from);
    return { said, notes: /** @type {string[]} */ (rec.changes || []), prompted: sent.map((p) => String(p.text)), whole: sent.map((p) => String(p.prompt ?? p.text)) };
  };
  const spawn = `~grokcall spawn_subagent {"prompt": "Look around.", "description": "Looks"}`;
  const web = `~grokcall web_search {"query": "filament"}`;

  // (fails before: yes — Grok Build's own sub-agent ran beside Filament's agent tool: a helper no page or wait of
  // Filament's knew, its work in no copy)
  test("its own sub-agent is refused at its ask where Filament's agent tool is given, its model told to launch with Filament's; its web search runs in the person's chat", async () => {
    const id = await newChat();
    const t = await turn(id, spawn);
    assert.match(t.said, /grokcall: spawn_subagent refused/);
    assert.equal(t.prompted.length, 2, t.prompted.join("\n----\n"));
    assert.ok(t.prompted[1].includes("Not run: your own sub-agent tools are off in this session. Filament's `agent` tool launches sub-agents here: call it directly, by its own name."), t.prompted[1]);
    assert.ok(t.notes.some((n) => n.startsWith("permission: Grok Build asked to ") && n.endsWith(" — refused: its own sub-agents are off in this session")), t.notes.join("\n"));
    const w = await turn(id, web);
    assert.match(w.said, /grokcall: web_search ran/);
  });

  // (fails before: yes — a sub-agent of Filament's on Grok Build launched helpers of its own)
  test("a sub-agent of Filament's on Grok Build launches none of its own: refused, its model told to do the work itself", async () => {
    const id = await newChat();
    const from = lines(prompts).length;
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`, { method: "POST", body: { prompt: spawn, description: "Look", model: MODEL, deliver: false } });
    assert.equal(r.status, 200, await r.clone().text());
    const subs = async () => (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/subagents`)).json()).subagents;
    await until(async () => (await subs()).find((/** @type {any} */ s) => s.status !== "running") || null, "the sub-agent to end");
    const prompted = lines(prompts).slice(from).map((p) => String(p.text));
    assert.ok(prompted.some((p) => p.includes("Not run: a sub-agent launches none of its own — do the work yourself.")), prompted.join("\n----\n"));
  });

  // (fails before: yes — another machine's agents' chat on Grok Build searched the web, set timers and reached the MCP
  // servers of the person's own Grok config)
  test("another machine's agents' chat on Grok Build is refused its web search at its ask, its model told why", async () => {
    const id = await newChat(agentsDevice);
    const t = await turn(id, web);
    assert.match(t.said, /grokcall: web_search refused/);
    assert.equal(t.prompted.length, 2, t.prompted.join("\n----\n"));
    assert.ok(t.prompted[1].includes("Not run: this is another machine's agents' chat, which reaches nothing past its folder into what is the person's own here"), t.prompted[1]);
    assert.ok(t.notes.some((n) => n.startsWith("permission: Grok Build asked to ") && n.endsWith(" — refused: another machine's agents' chat reaches nothing of the person's past its folder")), t.notes.join("\n"));
  });

  // (fails before: yes — the review of t-grok-ask: its question reached the person with ask switched off, and its web
  // search ran with web_search off, neither named as not offered)
  test("a chat whose person switched ask and web_search off refuses Grok Build's question and web search at its ask, its model told so, and names them as not offered", async () => {
    const id = await newChat(undefined, { tools: { ask: false, web_search: false } });
    const t = await turn(id, web);
    assert.match(t.said, /grokcall: web_search refused/);
    assert.ok(t.whole[0].includes(`${TOOLS_OFF_WORDS} ask_user_question, web_search.`), t.whole[0]);
    assert.equal(t.prompted.length, 2, t.prompted.join("\n----\n"));
    assert.ok(t.prompted[1].includes("Not run: web_search is not offered in this session — the developer switched it off for this chat. Carry on without it."), t.prompted[1]);
    assert.ok(t.notes.some((n) => n.startsWith("permission: Grok Build asked to ") && n.endsWith(" — refused: the person switched web_search off for this chat")), t.notes.join("\n"));
    // Its question, judged at its hook: refused there, its model reading Filament's words as the call's result while its
    // turn goes on (Grok Build 2.0 refuses its question's ask outright, so its words could reach it no other way).
    const q = { questions: [{ question: "Which one?", options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] };
    const a = await turn(id, `~grokcall ask_user_question ${JSON.stringify(q)}`);
    assert.equal(a.said, "grokcall: ask_user_question denied: Not run: ask_user_question is not offered in this session — the developer switched it off for this chat. Carry on without it.");
    assert.equal(a.prompted.length, 1, a.prompted.join("\n----\n"));
    assert.ok(a.notes.some((n) => n.startsWith("permission: Grok Build asked to ") && n.endsWith(" — refused: the person switched ask off for this chat")), a.notes.join("\n"));
  });

  // (fails before: yes — its standing words and its refusal named its read read_file, a name Grok Build 2.0's model
  // reads none of, and its ask, which 2.0 refuses for a listing, never carried Filament's words)
  test("on Grok Build 2.0, tools switched off are named as its model reads them, ahead of its prompt and at its hook", async () => {
    const id = await newChat(undefined, { tools: { read: false, glob: false } }, "grok2/grok-4.6");
    const t = await turn(id, [`~grokcall read_file {"target_file": "${projDir.replace(/\\/g, "/")}/a.txt"}`, `~grokcall list_dir {"target_directory": "${projDir.replace(/\\/g, "/")}"}`].join("\n"));
    assert.ok(t.whole[0].includes(`${TOOLS_OFF_WORDS} Read, Glob.`), t.whole[0].slice(0, 3000));
    const offLine = t.whole[0].split("\n").find((l) => l.includes(TOOLS_OFF_WORDS)) || "";
    assert.ok(!/read_file|list_dir/.test(offLine), `none of its calls' names: ${offLine}`);
    assert.equal(
      t.said,
      "grokcall: read_file denied: Not run: Read is not offered in this session — the developer switched it off for this chat. Carry on without it.; list_dir denied: Not run: Glob is not offered in this session — the developer switched it off for this chat. Carry on without it.",
    );
  });

  // (fails before: yes — its read went to Grok's own ask, which Grok Build 2.0 carries without its file, and with read
  // switched off a refusal there ended its turn)
  test("a read switched off is refused at Grok Build's hook in Filament's words, its turn going on to its next call", async () => {
    const id = await newChat(undefined, { tools: { read: false } });
    const t = await turn(id, [`~grokcall read_file {"target_file": "${projDir.replace(/\\/g, "/")}/a.txt"}`, `~grokcall web_search {"query": "filament"}`].join("\n"));
    assert.equal(t.said, "grokcall: read_file denied: Not run: read_file is not offered in this session — the developer switched it off for this chat. Carry on without it.; web_search ran");
    assert.equal(t.prompted.length, 1, t.prompted.join("\n----\n"));
    assert.deepEqual(lines(calls).filter((c) => c.method === "grokhook").slice(-2).map((c) => [c.tool, c.decision]), [["read_file", "deny"], ["web_search", "ask"]]);
  });

  // (fails before: yes — a switch flipped mid-chat held nothing of Grok's own back, and nothing told its model)
  test("ask switched off mid-chat: no question, the session stays as it was opened, Grok's question named ahead of the next prompt and refused at its hook", async () => {
    const id = await newChat();
    assert.match((await turn(id, web)).said, /grokcall: web_search ran/);
    const opened = lines(calls).filter((c) => /^session\/(new|load|resume)$/.test(String(c.method))).length;
    const patched = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { loop: { tools: { ask: false } } } } });
    assert.equal(patched.status, 200, await patched.clone().text());
    const q = { questions: [{ question: "Which one?", options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] };
    const a = await turn(id, `~grokcall ask_user_question ${JSON.stringify(q)}`);
    assert.match(a.said, /grokcall: ask_user_question denied: Not run: ask_user_question is not offered in this session/);
    assert.equal(lines(calls).filter((c) => /^session\/(new|load|resume)$/.test(String(c.method))).length, opened, "the session stays as it was opened");
    assert.ok(a.whole[0].includes(UPDATE_HEAD) && a.whole[0].includes(`${TOOLS_OFF_WORDS} ask_user_question.`), a.whole[0].slice(0, 2000));
  });

  // (fails before: yes — the review of t-grok-held-for: where Filament's hook failed, Grok ran its question by its own
  // rules, and it reached the person with ask switched off)
  test("its question run unasked where Filament's hook failed is refused with ask switched off, in the refusal's words", async () => {
    const id = await newChat(undefined, { tools: { ask: false } }, "grokfails/grok-4.6");
    const from = lines(calls).length;
    const q = { questions: [{ question: "Which one?", options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] };
    const t = await turn(id, `~grokcall ask_user_question ${JSON.stringify(q)}`);
    assert.match(t.said, /grokcall: ask_user_question ran unasked/);
    assert.deepEqual(
      lines(calls).slice(from).filter((c) => c.method === "grokask").map((c) => c.error?.message),
      ["Not run: ask_user_question is not offered in this session — the developer switched it off for this chat. Carry on without it."],
    );
    assert.ok(t.notes.includes("permission: Grok Build asked its question unasked by Filament's hook — refused: the person switched ask off for this chat"), t.notes.join("\n"));
  });
});

// A Grok Build session opened again outside a turn after a restart (`#openAgain`, here Filament's summary): given its
// conversation's own plugin, at the address of this start's token.
describe("Grok Build's plugin as its session opens again", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-reopen-"));
  const projDir = join(root, "project");
  const calls = join(root, "calls.jsonl");
  let grok = "";
  /** The data folders each Filament ran in, kept for its restart: let go of at the end. @type {string[]} */
  const dataDirs = [];
  before(() => {
    mkdirSync(projDir);
    grok = programNamed(root, "grok");
  });
  after(async () => {
    await removeDirs(...dataDirs, root);
  });
  /** Filament with Grok Build on the fake, in `dataDir` where one is named (a restart), kept for the next. @param {string} [dataDir] */
  const start = async (dataDir) => {
    const shim = await startApp({
      dataDir,
      keep: true,
      configure: (cfg) => {
        const env = { FAKE_ACP_GROK: "1", FAKE_ACP_SESSION_CAPS: "resume", FAKE_ACP_CALLS: calls };
        cfg.upstreams = [{ id: "grokcli", name: "Grok Build", type: "acp", acp: { command: grok, args: [], env, cwdDefault: projDir, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "grokcli/*", upstream: "grokcli", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
    if (!dataDirs.includes(shim.dataDir)) dataDirs.push(shim.dataDir);
    return shim;
  };
  /** A harness turn in chat `id`, run through: what it said. @param {Awaited<ReturnType<typeof start>>} shim @param {string} id @param {string} content */
  const turn = async (shim, id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return parseSse(await res.text())
      .filter(({ event, data }) => event !== "filament_run" && data?.type === "content_block_delta")
      .map(({ data }) => data.delta?.text ?? "")
      .join("");
  };
  const opens = () => lines(calls).filter((c) => c.method === "session/new" || c.method === "session/resume");
  const urlIn = (/** @type {string} */ folder) => String(JSON.parse(readFileSync(join(folder, "hooks", "hooks.json"), "utf8")).hooks.PreToolUse[0].hooks[0].url);
  const escaped = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  test("a failed sweep still installs Grok's permission hook", async () => {
    const shim = await start();
    const path = join(shim.dataDir, "agent-hooks", "grok");
    const read = fs.readdirSync;
    let failed = false;
    mkdirSync(path, { recursive: true });
    fs.readdirSync = /** @type {typeof read} */ ((...args) => {
      if (args[0] === path && !failed) {
        failed = true;
        throw Object.assign(new Error("busy hook directory"), { code: "EBUSY" });
      }
      return Reflect.apply(read, fs, args);
    });
    syncBuiltinESMExports();
    try {
      const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "grokcli/grok-4.6", preset: "plain", settings: { loop: { permissions: "edit" } } } });
      assert.equal(r.status, 200);
      await turn(shim, (await r.json()).id, "hello");
      assert.ok(failed);
      assert.ok(opens().at(-1)?.pluginDirs?.[0]);
    } finally {
      fs.readdirSync = read;
      syncBuiltinESMExports();
      await shim.stop();
    }
  });

  // (fails before: yes — its record named the one folder an earlier Filament gave every session, which this one lets go
  // of: opened again with it, its hook stood at an address no conversation holds, then nowhere)
  test("opened again for Filament's summary after a restart, it is given its conversation's own plugin at this start's address, in place of the one every session shared", async () => {
    const first = await start();
    let id = "";
    let folder = "";
    let was = "";
    try {
      const r = await first.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "grokcli/grok-4.6", preset: "plain", settings: { loop: { permissions: "edit" } } } });
      assert.equal(r.status, 200, await r.clone().text());
      id = String((await r.json()).id);
      await turn(first, id, "hello");
      folder = String(opens().at(-1)?.pluginDirs?.[0] ?? "");
      assert.ok(folder, JSON.stringify(opens().at(-1)));
      was = urlIn(folder);
    } finally {
      await first.stop();
    }
    // As an earlier Filament left it: its record naming the folder every session shared, which stands; its own none.
    const hooksDir = join(first.dataDir, "agent-hooks");
    const shared = grokAskShared(hooksDir);
    const state = join(first.dataDir, "acp-sessions.json");
    const inJson = (/** @type {string} */ p) => JSON.stringify(p).slice(1, -1);
    const record = readFileSync(state, "utf8");
    assert.ok(record.includes(inJson(folder)), "its record names its folder");
    writeFileSync(state, record.split(inJson(folder)).join(inJson(shared)));
    writeGrokAsk(shared, "http://127.0.0.1:1/mcp/ask");
    rmSync(dirname(folder), { recursive: true, force: true });
    const shim = await start(first.dataDir);
    try {
      const upstream = shim.app.config.upstreams.find((/** @type {any} */ u) => u.id === "grokcli");
      await shim.app.acp.summarize({ upstream, cwdHint: projDir, conversationId: `chain:${id}`, instruction: "Summarize the conversation." });
      const open = opens().at(-1);
      assert.equal(open?.method, "session/resume", "opened again for the summary");
      assert.deepEqual(open?.pluginDirs, [folder]);
      // At the server its session was opened again with, as its own server's address is.
      const mcpUrl = String(open?.mcpUrl ?? "");
      assert.ok(mcpUrl.includes("/mcp/"), JSON.stringify(open));
      const url = urlIn(folder);
      assert.match(url, new RegExp(`^${escaped(mcpUrl.slice(0, mcpUrl.indexOf("/mcp/")))}${GROK_ASK_PATH}/[0-9a-f]{32}$`));
      assert.notEqual(url.slice(url.lastIndexOf("/")), was.slice(was.lastIndexOf("/")), "this start's token");
      // Its next turn's hook reaches its conversation: a listing judged there, run by Grok's own rules — not the ask an
      // address no conversation holds is answered with.
      const n = lines(calls).length;
      assert.match(await turn(shim, id, `~grokcall list_dir {"target_directory": "${projDir.replace(/\\/g, "/")}"}`), /grokcall: list_dir ran unasked/);
      assert.deepEqual(lines(calls).slice(n).filter((c) => c.method === "grokhook").map((c) => c.decision), [null]);
      assert.equal(existsSync(shared), false, "the shared one let go of");
    } finally {
      await shim.stop();
    }
  });
});

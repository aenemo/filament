// @ts-check
// The variables passed to commands and their values (tools/passed-env.js; the owner's of 12-19: "we added a secret tool
// in filament where i could secretly paste keys, why have you never used that tool to ask me for secrets"): a name's
// value is the one pasted on the agent's card or in Settings, sealed in Filament; else Filament's own environment's;
// else the person's own as it stands now (Windows' user then system variables, macOS launchd's). Commands and coding
// agents' processes get it; a pasted one is hidden wherever a command says it; a name taken off the list forgets it.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { FRESH_MS, envPassFrom, hiveValues, passedOf, personEnv, personEnvFresh, said, sealedFrom, sealedHider } from "../src/adapters/tools/passed-env.js";
import { pressClass } from "../src/http/admin/press.js";
import { runHand, safeEnv } from "../src/adapters/tools/hands.js";
import { agentEnv } from "../src/adapters/agents/agent-process.js";
import { hiddenFrom, redactorOf, redactsNow } from "../src/core/redact.js";
import { runActionCommand, runCommand } from "../src/adapters/tools/source-command.js";
import { createCommandSecrets, COMMAND_SECRETS_FILE } from "../src/services/app-secrets.js";
import { createSecretAsks } from "../src/app/secret-asks.js";
import { PassThrough, Readable } from "node:stream";
import { runDoctor } from "../src/cli/doctor.js";
import { EXIT } from "../src/cli/client.js";
import { runCli } from "../src/cli/main.js";
import { startApp } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

/** A value long enough to be hidden, and one of each form a test tells apart. */
const KEY = "sk-shimtest-pasted-0123456789";
const OTHER = "sk-shimtest-other-9876543210";
/** A person's environment that holds what `vars` says, and records each name it is asked. @param {Record<string, { value: string, from: "user" | "system" | "launchd" }>} vars */
const personOf = (vars) => {
  /** @type {string[]} */
  const asked = [];
  /** @type {import("../src/adapters/tools/passed-env.js").PersonEnv} */
  const person = (name) => (asked.push(name), vars[name] ?? null);
  return { person, asked };
};
/** A keeper's signal that never aborts. */
const LIVE = new AbortController().signal;

describe("where a passed name's value comes from (passedOf)", () => {
  // (fails before: yes — a name passed Filament's own environment's value alone; one set since, or pasted, passed nothing)
  test("pasted first, then Filament's own environment, then the person's now; a name with none says so", () => {
    const { person, asked } = personOf({ SHIMTEST_USER: { value: "u", from: "user" }, SHIMTEST_OWN: { value: "never", from: "system" } });
    const out = passedOf({
      env: { SHIMTEST_OWN: "own", SHIMTEST_PASTED: "from-filament" },
      names: ["SHIMTEST_PASTED", "SHIMTEST_OWN", "SHIMTEST_USER", "SHIMTEST_NONE"],
      sealed: { SHIMTEST_PASTED: KEY },
      platform: "linux",
      person,
    });
    assert.deepEqual(out, [
      { name: "SHIMTEST_PASTED", listed: "SHIMTEST_PASTED", value: KEY, from: "sealed" },
      { name: "SHIMTEST_OWN", listed: "SHIMTEST_OWN", value: "own", from: "filament" },
      { name: "SHIMTEST_USER", listed: "SHIMTEST_USER", value: "u", from: "user" },
      { name: "SHIMTEST_NONE", listed: "SHIMTEST_NONE", value: null, from: null },
    ]);
    assert.deepEqual(asked, ["SHIMTEST_USER", "SHIMTEST_NONE"], "the person's environment is asked only for what Filament lacks");
  });

  test("never one of Filament's own; a name listed twice is one; on Windows in any case, the environment's spelling kept", () => {
    const { person } = personOf({});
    const win = passedOf({ env: { Shimtest_Own: "own" }, names: ["SHIMTEST_OWN", "shimtest_own", "FILAMENT_HOME", "filament_press_key"], sealed: {}, platform: "win32", person });
    assert.deepEqual(win, [{ name: "Shimtest_Own", listed: "SHIMTEST_OWN", value: "own", from: "filament" }]);
    const posix = passedOf({ env: { Shimtest_Own: "own" }, names: ["SHIMTEST_OWN", "Shimtest_Own"], sealed: { shimtest_own: KEY }, platform: "linux", person });
    assert.deepEqual(posix, [{ name: "SHIMTEST_OWN", listed: "SHIMTEST_OWN", value: null, from: null }, { name: "Shimtest_Own", listed: "Shimtest_Own", value: "own", from: "filament" }]);
  });

  test("the names and the sealed values are read where the composition root says, and from nowhere once taken back", () => {
    const stopNames = envPassFrom(() => ["SHIMTEST_PASTED", 7]);
    const stopSealed = sealedFrom(() => ({ SHIMTEST_PASTED: KEY, SHIMTEST_UNLISTED: OTHER, BAD: 3 }));
    try {
      assert.deepEqual(passedOf({ env: {}, platform: "linux" }), [{ name: "SHIMTEST_PASTED", listed: "SHIMTEST_PASTED", value: KEY, from: "sealed" }]);
      assert.equal(sealedHider({ platform: "linux" }).text(`${KEY} ${OTHER}`), `[SHIMTEST_PASTED hidden] ${OTHER}`, "a value whose name is not listed is not passed, and so not hidden");
    } finally {
      stopSealed();
      stopNames();
    }
    assert.deepEqual(passedOf({ env: {}, platform: "linux" }), []);
    assert.equal(sealedHider({ platform: "linux" }).any, false);
    const failing = sealedFrom(() => {
      throw new Error("not read yet");
    });
    try {
      assert.deepEqual(passedOf({ env: {}, names: ["SHIMTEST_PASTED"], platform: "linux", person: () => null }), [{ name: "SHIMTEST_PASTED", listed: "SHIMTEST_PASTED", value: null, from: null }]);
    } finally {
      failing();
    }
  });
});

describe("the person's own environment, read without blocking (hiveValues, personEnv, personEnvFresh)", () => {
  /** A hive as `reg export` writes it: its header, its key, then its values' lines. @param {string[]} lines */
  const exported = (lines) => ["\uFEFFWindows Registry Editor Version 5.00", "", "[HKEY_CURRENT_USER\\Environment]", ...lines, "", ""].join("\r\n");
  /** A REG_EXPAND_SZ value as `reg export` writes it: UTF-16 bytes, ended by a nought, over lines that end in `\`. @param {string} s */
  const hex2 = (s) => {
    const bytes = [...Buffer.from(`${s}\0`, "utf16le")].map((b) => b.toString(16).padStart(2, "0"));
    const rows = [];
    for (let i = 0; i < bytes.length; i += 20) rows.push(bytes.slice(i, i + 20).join(","));
    return `hex(2):${rows.join(",\\\r\n  ")}`;
  };
  // (fails before: yes — `reg query` says a value in the console's code page: José came back as Jos�)
  test("what reg export writes: a user's value before the system's, every letter kept, %NAME% read, quotes read back, an empty one none", () => {
    const was = process.env.SHIMTEST_HOME;
    process.env.SHIMTEST_HOME = "C:\\shim";
    try {
      const found = hiveValues([
        exported([
          '"Shimtest_Key"="user-value"',
          `"SHIMTEST_BIN"=${hex2("%SHIMTEST_HOME%\\bin;%SHIMTEST_UNSET%;C:\\Users\\José\\ü€✓ and a long enough tail to take three lines")}`,
          '"SHIMTEST_EMPTY"=""',
          '"SHIMTEST_NUM"=dword:00000001',
          '"SHIMTEST_QUOTED"="C:\\\\Users\\\\José \\"q\\" €"',
        ]),
        exported(['"SHIMTEST_KEY"="system-value"', '"SHIMTEST_SYS"="with  two   spaces"']),
      ]);
      assert.deepEqual(Object.fromEntries(found), {
        SHIMTEST_KEY: { value: "user-value", from: "user" },
        SHIMTEST_BIN: { value: "C:\\shim\\bin;%SHIMTEST_UNSET%;C:\\Users\\José\\ü€✓ and a long enough tail to take three lines", from: "user" },
        SHIMTEST_QUOTED: { value: 'C:\\Users\\José "q" €', from: "user" },
        SHIMTEST_SYS: { value: "with  two   spaces", from: "system" },
      });
      assert.equal(hiveValues([null, null]).size, 0, "a hive that could not be read, and none before it, holds nothing");
      // (fails before: yes — a read that failed was taken for an environment with nothing set)
      assert.deepEqual(Object.fromEntries(hiveValues([null, exported(['"SHIMTEST_SYS"="new"'])], found)), {
        SHIMTEST_KEY: { value: "user-value", from: "user" },
        SHIMTEST_BIN: found.get("SHIMTEST_BIN"),
        SHIMTEST_QUOTED: found.get("SHIMTEST_QUOTED"),
        SHIMTEST_SYS: { value: "new", from: "system" },
      }, "a hive that could not be read keeps what the read before found there");
    } finally {
      if (was === undefined) delete process.env.SHIMTEST_HOME;
      else process.env.SHIMTEST_HOME = was;
    }
  });

  // (fails before: yes — a program that never ended held its read, and every command after it, for good)
  test("a program that hangs is stopped past its time, and answers none", async () => {
    const started = Date.now();
    assert.equal(await said(NODE, ["-e", "setTimeout(() => {}, 60000)"], 300), null);
    assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
    assert.equal(await said(NODE, ["-e", "console.log('ok')"]), "ok\n");
    assert.equal(await said(NODE, ["-e", "process.exit(3)"]), null, "one that fails answers none");
    // One the kill does not end (a SIGTERM it ignores, where a system has signals): the read ends on its time all the same.
    const held = Date.now();
    assert.equal(await said(NODE, ["-e", "process.on('SIGTERM', () => {}); setTimeout(() => {}, 6000)"], 300), null);
    assert.ok(Date.now() - held < 3000, `a program the kill does not end holds no read: ${Date.now() - held} ms`);
  });

  test("a system that keeps no environment to read (Linux) answers none, at once", async () => {
    assert.equal(personEnv("SHIMTEST_KEY", { platform: "linux" }), null);
    await personEnvFresh({ platform: "linux", names: ["SHIMTEST_KEY"] });
    assert.equal(personEnv("not a name", { platform: "win32" }), null);
  });

  // (fails before: yes — no such read: a variable set after Filament started reached no command)
  test("on Windows, the registry as it stands: the system's own variables found, a name set nowhere not", { skip: process.platform !== "win32" }, async () => {
    await personEnvFresh({ names: ["OS"] });
    assert.deepEqual(personEnv("os"), { value: "Windows_NT", from: "system" });
    assert.equal(personEnv("SHIMTEST_SET_NOWHERE_0451"), null);
  });

  // (fails before: yes — a variable set after Filament started reached no command until Filament started again)
  // A throwaway user variable of the test's, taken out again whatever happens: set in the registry as the System
  // Properties dialog sets one, read by the next command once the read before it is older than FRESH_MS.
  test("on Windows, a user variable set while Filament runs reaches the next command, with no restart", { skip: process.platform !== "win32", timeout: 60_000 }, async () => {
    const NAME = "SHIMTEST_SET_WHILE_RUNNING";
    const reg = join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");
    const drop = () => spawnSync(reg, ["delete", "HKCU\\Environment", "/v", NAME, "/f"], { windowsHide: true, stdio: "ignore" });
    const stopNames = envPassFrom(() => [NAME]);
    try {
      drop();
      await personEnvFresh();
      assert.equal(personEnv(NAME), null);
      assert.equal(spawnSync(reg, ["add", "HKCU\\Environment", "/v", NAME, "/t", "REG_SZ", "/d", "set-later", "/f"], { windowsHide: true, stdio: "ignore" }).status, 0);
      await new Promise((r) => setTimeout(r, FRESH_MS + 200));
      const said = String(await runHand("bash", { command: `node -e "console.log('[' + process.env.${NAME} + ']')"` }, { root: tmpdir() }));
      assert.match(said, /\[set-later\]/);
      assert.deepEqual(passedOf({ env: {} }), [{ name: NAME, listed: NAME, value: "set-later", from: "user" }]);
    } finally {
      drop();
      stopNames();
    }
  });
});

describe("commands and coding agents get the values, and a pasted one is hidden wherever it is said", () => {
  // (fails before: yes — a name with no value in Filament's own environment passed nothing)
  test("a command's environment: each name's value from where it comes, nothing for a name with none", () => {
    const { person } = personOf({ SHIMTEST_USER: { value: "u", from: "user" } });
    const env = safeEnv({ env: { SHIMTEST_OWN: "own", PATH: "/bin" }, pass: ["SHIMTEST_PASTED", "SHIMTEST_OWN", "SHIMTEST_USER", "SHIMTEST_NONE"], platform: "linux", sealed: { SHIMTEST_PASTED: KEY }, person });
    assert.deepEqual(
      Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith("SHIMTEST_"))),
      { SHIMTEST_PASTED: KEY, SHIMTEST_OWN: "own", SHIMTEST_USER: "u" },
    );
    const over = safeEnv({ env: { SHIMTEST_PASTED: "from-filament" }, pass: ["SHIMTEST_PASTED"], platform: "linux", sealed: { SHIMTEST_PASTED: KEY }, person });
    assert.equal(over.SHIMTEST_PASTED, KEY, "the value pasted stands before Filament's own");
  });

  test("a coding agent's process: the values Filament's own environment lacks or the person pasted, under its upstream's own", () => {
    const passed = /** @type {const} */ ([
      { name: "SHIMTEST_PASTED", listed: "SHIMTEST_PASTED", value: KEY, from: "sealed" },
      { name: "SHIMTEST_USER", listed: "SHIMTEST_USER", value: "u", from: "user" },
      { name: "SHIMTEST_OWN_ONLY", listed: "SHIMTEST_OWN_ONLY", value: "own", from: "filament" },
      { name: "SHIMTEST_NONE", listed: "SHIMTEST_NONE", value: null, from: null },
    ]);
    const { env } = agentEnv({ SHIMTEST_USER: "upstream" }, ["SHIMTEST_PASTED"], { passed: [...passed] });
    assert.equal(env.SHIMTEST_USER, "upstream", "the upstream's own env wins");
    assert.equal("SHIMTEST_PASTED" in env, false, "a name the upstream removes stays out");
    assert.equal("SHIMTEST_OWN_ONLY" in env, false, "Filament's own value is the process's own, not given again");
    assert.equal("SHIMTEST_NONE" in env, false);
    assert.equal(agentEnv({}, [], { passed: [...passed] }).env.SHIMTEST_PASTED, KEY);
  });

  // (fails before: yes — a key pasted for commands reached every coding agent's process: an ANTHROPIC_API_KEY moved
  // Claude Code off the person's plan onto the API's bill, an OPENAI_API_KEY Codex)
  test("no value passed to commands reaches an agent's process under a name its vendor signs in or routes by, nor one that runs code", () => {
    const names = ["ANTHROPIC_API_KEY", "anthropic_base_url", "CLAUDE_CONFIG_DIR", "OPENAI_API_KEY", "CODEX_HOME", "GEMINI_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "CURSOR_API_KEY", "XAI_API_KEY", "GROK_HOME", "QODERCLI_SITE", "GIT_SSH_COMMAND", "PAGER", "LD_PRELOAD", "ELECTRON_RUN_AS_NODE", "SHIMTEST_PASTED"];
    const passed = names.map((name) => ({ name, listed: name, value: "v", from: /** @type {const} */ ("sealed") }));
    const { env } = agentEnv({}, [], { passed });
    assert.deepEqual(names.filter((n) => env[n] === "v"), ["SHIMTEST_PASTED"]);
    assert.equal(safeEnv({ env: {}, pass: names, platform: "linux", sealed: Object.fromEntries(names.map((n) => [n, "v"])), person: () => null }).OPENAI_API_KEY, "v", "Filament's own commands get it all the same");
  });

  // (fails before: yes — nothing was sealed for commands, and nothing hid it)
  test("a command that prints a pasted value: it ran with it, and its result and its live text say it hidden", async () => {
    const stopNames = envPassFrom(() => ["SHIMTEST_PASTED_KEY"]);
    const stopSealed = sealedFrom(() => ({ SHIMTEST_PASTED_KEY: KEY }));
    try {
      /** @type {string[]} */
      const live = [];
      const said = String(await runHand("bash", { command: `node -e "console.log('[' + process.env.SHIMTEST_PASTED_KEY + ']')"` }, { root: tmpdir(), onOutput: (t) => void live.push(t) }));
      assert.match(said, /\[\[SHIMTEST_PASTED_KEY hidden\]\]/);
      assert.equal(said.includes(KEY), false);
      assert.equal(live.join("").includes(KEY), false, live.join(""));
      assert.match(live.join(""), /SHIMTEST_PASTED_KEY hidden/);
    } finally {
      stopSealed();
      stopNames();
    }
  });

  test("every chat's redaction hides a pasted value as it stands; with nothing pasted and no pattern there is none", () => {
    assert.equal(redactorOf([]), null);
    const stopNames = envPassFrom(() => ["SHIMTEST_PASTED"]);
    const stopSealed = sealedFrom(() => ({ SHIMTEST_PASTED: KEY }));
    const stopHiding = hiddenFrom(() => sealedHider());
    try {
      const r = /** @type {(t: string) => string} */ (redactorOf(["secret-\\d+"]));
      assert.equal(r(`a ${KEY} and secret-42`), "a [SHIMTEST_PASTED hidden] and [redacted]");
      const alone = redactorOf([]);
      assert.equal(alone?.(`a ${KEY}`), "a [SHIMTEST_PASTED hidden]", "a chat with no pattern of its own hides it too");
    } finally {
      stopHiding();
      stopSealed();
      stopNames();
    }
  });

  // (fails before: yes — a chat with no pattern of its own built its redaction as none while nothing was pasted and kept
  // it so for the turn: a value pasted meanwhile went out bare in a background command's read, a terminal's, a door's)
  test("a redaction built before a value is pasted hides it from then on, and holds no unfinished line back till then", async () => {
    /** @type {Record<string, string>} */
    let values = {};
    const stopNames = envPassFrom(() => ["SHIMTEST_PASTED"]);
    const stopSealed = sealedFrom(() => values);
    const stopHiding = hiddenFrom(() => sealedHider());
    const root = tmpdir();
    const owner = { session: "c-envpass", agent: null };
    /** @type {string[]} */
    const ids = [];
    const idOf = (/** @type {string} */ t) => {
      const id = (/bg_[0-9a-z]+/.exec(t) || [""])[0];
      if (id) ids.push(id);
      return id;
    };
    try {
      const redact = redactorOf([]);
      assert.equal(typeof redact, "function", "while a hider is set, a chat with no pattern has a redaction");
      assert.deepEqual([redactsNow(redact), redactsNow(redactorOf(["secret-\\d+"])), redactsNow(null)], [false, true, false]);
      const start = String(await runHand("bash_background", { command: `node -e "process.stdout.write('half');setTimeout(()=>{},8000)"`, grace: 0.1 }, { root, redact, owner }));
      const id = idOf(start);
      let out = start;
      for (let i = 0; i < 20 && !/half/.test(out); i++) out += String(await runHand("bash_output", { id, wait: 1 }, { root, redact, owner }));
      assert.match(out, /half/);
      assert.doesNotMatch(out, /unfinished line/, "with nothing to hide, nothing is held back");
      // A read that waits ends on the unfinished line as it lands, and shows it.
      const later = idOf(String(await runHand("bash_background", { command: `node -e "setTimeout(()=>process.stdout.write('later'),800);setTimeout(()=>{},8000)"`, grace: 0.1 }, { root, redact, owner })));
      const t0 = Date.now();
      const read = String(await runHand("bash_output", { id: later, wait: 8 }, { root, redact, owner }));
      assert.match(read, /later/);
      assert.doesNotMatch(read, /unfinished line/);
      assert.ok(Date.now() - t0 < 5000, `the read ended on the line: ${Date.now() - t0} ms`);
      // A command past its timeout, moved to the background, shows what it said so far.
      const moved = String(await runHand("bash", { command: `node -e "process.stdout.write('early');setTimeout(()=>{},8000)"`, timeout: 2 }, { root, redact, owner }));
      idOf(moved);
      assert.match(moved, /early/);
      assert.doesNotMatch(moved, /unfinished line/);
      values = { SHIMTEST_PASTED: KEY };
      assert.equal(redactsNow(redact), true);
      assert.equal(redact?.(`a ${KEY}`), "a [SHIMTEST_PASTED hidden]");
    } finally {
      for (const id of ids) await runHand("bash_kill", { id }, { root, owner }).catch(() => {});
      stopHiding();
      stopSealed();
      stopNames();
    }
  });

  // (fails before: yes — a dashboard's commands got every value pasted for the agents' commands)
  test("a dashboard's source and button commands get no value pasted for the agents' commands, their app's own secrets alone", async () => {
    const stopNames = envPassFrom(() => ["SHIMTEST_PASTED"]);
    const stopSealed = sealedFrom(() => ({ SHIMTEST_PASTED: KEY }));
    try {
      const said = JSON.stringify(await runCommand(["node", "-e", "process.stdout.write(String(process.env.SHIMTEST_PASTED) + ' ' + process.env.SHIMTEST_APP)"], tmpdir(), undefined, { SHIMTEST_APP: "app-own" }));
      assert.match(said, /undefined app-own/, said);
      assert.equal(said.includes(KEY), false);
      const button = JSON.stringify(await runActionCommand(["node", "-e", "process.stdout.write(String(process.env.SHIMTEST_PASTED) + ' ' + process.env.SHIMTEST_APP)"], tmpdir(), undefined, () => {}, { SHIMTEST_APP: "app-own" }));
      assert.match(button, /undefined \[SHIMTEST_APP hidden\]/, "a button's says its app's own hidden: " + button);
      assert.equal(button.includes(KEY), false);
    } finally {
      stopSealed();
      stopNames();
    }
  });
});

describe("the values pasted, kept sealed (createCommandSecrets)", () => {
  /** @type {string[]} */
  const dirs = [];
  after(() => removeDirs(...dirs));
  // (fails before: yes — no such store)
  test("sealed on disk, its name joining the list; a name no variable's, or one commands need of Filament, is refused", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "filament-cmdsec-"));
    dirs.push(dataDir);
    /** @type {string[]} */
    const passed = [];
    const store = createCommandSecrets({ dataDir, now: () => 7, pass: (n) => void passed.push(n) });
    assert.deepEqual(store.set("SHIMTEST_PASTED", KEY), { ok: true, at: 7 });
    assert.deepEqual(passed, ["SHIMTEST_PASTED"]);
    assert.deepEqual(store.list(), { SHIMTEST_PASTED: { at: 7 } });
    assert.equal(readFileSync(join(dataDir, COMMAND_SECRETS_FILE), "utf8").includes(KEY), false, "sealed, never as typed");
    assert.deepEqual(createCommandSecrets({ dataDir }).values(), { SHIMTEST_PASTED: KEY }, "opened again from the disk");
    assert.match(/** @type {any} */ (store.set("lower_case", KEY)).error, /is no variable's name for a pasted value/);
    assert.match(/** @type {any} */ (store.set("PATH", KEY)).error, /PATH is what commands need from Filament's own environment/);
    // (fails before: yes — a value an agent asked for under BASH_ENV ran a script before every command, in every chat)
    for (const name of ["BASH_ENV", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "PYTHONSTARTUP", "JAVA_TOOL_OPTIONS", "GIT_SSH_COMMAND", "GIT_CONFIG_GLOBAL", "PSMODULEPATH", "PAGER", "ELECTRON_RUN_AS_NODE"])
      assert.equal(/** @type {any} */ (store.set(name, KEY)).error, `${name} has programs run what its value names, which is no secret: set it in your environment instead`, name);
    assert.match(/** @type {any} */ (store.set("SHIMTEST_SHORT", "ab")).error, /./, "a value too short to hide is refused");
    assert.deepEqual(passed, ["SHIMTEST_PASTED"], "nothing refused joins the list");
    assert.equal(store.clear("SHIMTEST_PASTED"), true);
    assert.deepEqual(createCommandSecrets({ dataDir }).values(), {});
  });

  // (fails before: yes — a name with no value passed nothing, and nothing said so)
  test("filament doctor names each variable with no value anywhere, and never says a value", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "filament-cmdsec-doctor-"));
    dirs.push(dataDir);
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ server: { port: 1 }, agentLoop: { envPass: ["SHIMTEST_PASTED", "SHIMTEST_SET_NOWHERE_0451"] } }));
    createCommandSecrets({ dataDir }).set("SHIMTEST_PASTED", KEY);
    /** @param {any} report */
    const lineOf = (report) => report.sections.flatMap((/** @type {any} */ s) => s.items).find((/** @type {any} */ i) => /^Variables passed to commands/.test(i.what));
    const report = await runDoctor({ dataDir, agentFilter: "no-such-agent" });
    assert.deepEqual(lineOf(report), { level: "warn", what: "Variables passed to commands: SHIMTEST_SET_NOWHERE_0451 has no value", detail: "commands get nothing for it", fix: "paste a value in Settings › Agent loop › Variables passed to commands, or set it in your environment" });
    assert.equal(JSON.stringify(report).includes(KEY), false);
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ server: { port: 1 }, agentLoop: { envPass: ["SHIMTEST_PASTED"] } }));
    assert.deepEqual(lineOf(await runDoctor({ dataDir, agentFilter: "no-such-agent" })), { level: "ok", what: "Variables passed to commands: each has a value (1)", detail: "" });
  });

  test("a list that cannot take the name keeps nothing", () => {
    const store = createCommandSecrets({ dataDir: null, pass: () => { throw new Error("disk full"); } });
    assert.deepEqual(store.set("SHIMTEST_PASTED", KEY), { ok: false, error: "SHIMTEST_PASTED could not join Variables passed to commands: nothing was kept" });
    assert.deepEqual(store.values(), {});
  });
});

describe("the agent's secret card, its place command (secret-asks.js)", () => {
  const AT = { chain: "c1", turn: "t1", agent: "", own: null, fenced: false };
  /** @param {any} commands */
  const asksOf = (commands) => createSecretAsks({ config: /** @type {any} */ ({ get: () => ({ upstreams: [] }), version: () => 1 }), providers: /** @type {any} */ ({}), test: async () => ({ ok: true, status: 200 }), logins: null, commands });

  // (fails before: yes — "for is where the secret goes: provider, agent, app")
  test("the card names the variable; the value is sealed and the name listed; the agent hears how it went, never the value", async () => {
    /** @type {string[]} */
    const passed = [];
    const store = createCommandSecrets({ dataDir: null, pass: (n) => void passed.push(n) });
    const asks = asksOf(store);
    const c = /** @type {any} */ (await asks.card({ for: "command", id: "OPENAI_API_KEY", why: "To run the live checks." }, AT));
    assert.equal(c.ok, true, c.error);
    assert.deepEqual(c.form.secret, {
      for: "command",
      id: "OPENAI_API_KEY",
      name: null,
      label: "OPENAI_API_KEY, for commands",
      host: null,
      note: "Paste a secret only: every command Filament runs on this computer gets it, and it is hidden wherever it appears, in every chat (a command written to show it another way could). No coding agent's own process gets it: coding agents sign in by such a name.",
      replaces: false,
      why: "To run the live checks.",
    });
    assert.deepEqual(await c.keep("ab", LIVE), { kept: false, said: `${/** @type {any} */ (store.set("X_Y", "ab")).error}. Type it again, or press Not now` });
    const kept = await c.keep(KEY, LIVE);
    assert.deepEqual(kept, { kept: true, works: null, said: "Filament's commands get it from their next one; no coding agent's own process does, as coding agents sign in by such a name" });
    assert.equal(JSON.stringify(kept).includes(KEY), false);
    assert.deepEqual([store.values(), passed], [{ OPENAI_API_KEY: KEY }, ["OPENAI_API_KEY"]]);
    c.ended(null);
    assert.equal(/** @type {any} */ (await asks.card({ for: "command", id: "OPENAI_API_KEY", why: "again" }, AT)).form.secret.replaces, true);
  });

  // (fails before: yes — the card said a coding agent's own shell got every value and hid what it printed)
  test("a name no coding agent signs in by: the card says its shell gets it too, and what that shell prints may reach the agent", async () => {
    const asks = asksOf(createCommandSecrets({ dataDir: null, pass: () => {} }));
    const c = /** @type {any} */ (await asks.card({ for: "command", id: "NPM_TOKEN", why: "To publish." }, AT));
    assert.equal(c.form.secret.note, "Paste a secret only: every command Filament runs on this computer gets it, and it is hidden wherever it appears, in every chat (a command written to show it another way could). A coding agent's own shell gets it too once its process starts again, and what that shell prints may reach the agent unhidden.");
    assert.deepEqual(await c.keep(KEY, LIVE), { kept: true, works: null, said: "Filament's commands get it from their next one, and a coding agent's own shell once its process starts again" });
    c.ended(null);
  });

  test("a name no variable's, one commands need of Filament, or a Filament that keeps none is refused in words", async () => {
    const asks = asksOf(createCommandSecrets({ dataDir: null }));
    assert.match(/** @type {any} */ (await asks.card({ for: "command", id: "openai key", why: "w" }, AT)).error, /^Not asked: "openai key" is no variable's name/);
    assert.match(/** @type {any} */ (await asks.card({ for: "command", id: "NODE_OPTIONS", why: "w" }, AT)).error, /^Not asked: NODE_OPTIONS is what commands need/);
    assert.equal(/** @type {any} */ (await asksOf(null).card({ for: "command", id: "OPENAI_API_KEY", why: "w" }, AT)).error, "Not asked: this Filament keeps no values for the variables passed to commands.");
  });
});

describe("through the app: Settings' routes, and a name taken off the list forgets its value", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let s;
  before(async () => {
    s = await startApp();
  });
  after(async () => {
    await s?.stop();
  });
  /** @param {string} path @param {any} [init] */
  const call = async (path, init) => {
    const r = await s.api(path, init);
    return { status: r.status, json: await r.json() };
  };

  // (fails before: yes — 404, no such route)
  test("a value pasted is listed as pasted and passed, never said back; forgotten, the name stays; taken off, it is gone", async () => {
    assert.deepEqual([pressClass("GET /env-pass").press, pressClass("PUT /env-pass/:name").press, pressClass("DELETE /env-pass/:name").press], ["no", "always", "no"], "a value pasted is the person's press: it lets every command read it");
    assert.deepEqual((await call("/api/env-pass")).json, { names: [] });
    const bad = await call("/api/env-pass/lower", { method: "PUT", body: { value: KEY } });
    assert.equal(bad.status, 400);
    assert.equal((await call("/api/env-pass/SHIMTEST_PASTED", { method: "PUT", body: {} })).status, 400);
    const put = await call("/api/env-pass/SHIMTEST_PASTED", { method: "PUT", body: { value: KEY } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.equal(JSON.stringify(put.json).includes(KEY), false);
    assert.deepEqual(put.json.names.map((/** @type {any} */ n) => [n.name, n.from, typeof n.at]), [["SHIMTEST_PASTED", "sealed", "number"]]);
    const state = (await call("/api/state")).json;
    assert.deepEqual(state.config.agentLoop.envPass, ["SHIMTEST_PASTED"], "its name joined the list");
    assert.equal(JSON.stringify(state).includes(KEY), false);
    assert.equal(safeEnv({ env: {} }).SHIMTEST_PASTED, KEY, "the next command gets it");
    const forgot = await call("/api/env-pass/SHIMTEST_PASTED", { method: "DELETE" });
    assert.deepEqual(forgot.json.names, [{ name: "SHIMTEST_PASTED", from: null, at: null, pastes: true }]);
    await call("/api/env-pass/SHIMTEST_PASTED", { method: "PUT", body: { value: KEY } });
    const off = await call("/api/config/fields", { method: "PATCH", body: { set: { "agentLoop.envPass": [] } } });
    assert.equal(off.status, 200, JSON.stringify(off.json));
    await call("/api/config/fields", { method: "PATCH", body: { set: { "agentLoop.envPass": ["SHIMTEST_PASTED"] } } });
    assert.deepEqual((await call("/api/env-pass")).json.names, [{ name: "SHIMTEST_PASTED", from: null, at: null, pastes: true }], "the value went with its name");
    assert.equal("SHIMTEST_PASTED" in safeEnv({ env: {} }), false);
  });

  // (fails before: yes — usage: no settings env)
  test("filament settings env says where each value comes from, never a value", async () => {
    /** @param {string[]} argv */
    const cli = async (argv) => {
      /** @type {string[]} */
      const out = [];
      const term = /** @type {any} */ ({ input: Readable.from([]), output: new PassThrough(), tty: false });
      const code = await runCli(argv, { dataDir: s.dataDir, term, out: (t) => void out.push(t), err: (t) => void out.push(t) });
      return { code, text: out.join("\n") };
    };
    await call("/api/config/fields", { method: "PATCH", body: { set: { "agentLoop.envPass": [] } } });
    assert.deepEqual(await cli(["settings", "env"]), { code: EXIT.ok, text: "No variable is passed to commands beside what Filament passes by itself: add one in Settings › Agent loop › Variables passed to commands." });
    await call("/api/env-pass/SHIMTEST_PASTED", { method: "PUT", body: { value: KEY } });
    await call("/api/config/fields", { method: "PATCH", body: { set: { "agentLoop.envPass": ["SHIMTEST_PASTED", "SHIMTEST_SET_NOWHERE_0451", "shimtest_lower_0451"] } } });
    const said = await cli(["settings", "env"]);
    assert.deepEqual(said, {
      code: EXIT.ok,
      text: "SHIMTEST_PASTED: pasted in Filament, sealed\nSHIMTEST_SET_NOWHERE_0451: not set — paste a value in Settings › Agent loop › Variables passed to commands, or set it in your environment\nshimtest_lower_0451: not set — set it in your environment",
    });
    assert.deepEqual((await call("/api/env-pass")).json.names.map((/** @type {any} */ n) => [n.name, n.pastes]), [["SHIMTEST_PASTED", true], ["SHIMTEST_SET_NOWHERE_0451", true], ["shimtest_lower_0451", false]], "no value is pasted for a lowercase name");
    assert.equal((await cli(["settings", "env", "--json"])).text.includes(KEY), false);
  });
});

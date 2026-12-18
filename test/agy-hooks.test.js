// @ts-check
import { projectOf } from "../src/services/memory/brain.js";
// Antigravity's own file tools — write_file, edit_file, read_file — run asking nobody in every mode agy 1.5.15 has, so a
// chat's switch never met them (t-agy-own-edits). Its hooks before a call do meet them: Filament gives each
// conversation a folder of its own among its session's folders (ACP's `additionalDirectories`), whose
// `.agents/hooks.json` relays every call to the session's hook door (acp/agy-hooks.js, acp/agy-hook-relay.js), the
// chat's switch answering it (acp/bridge.js `#agyHookAnswer`) — as probed offline on agy 1.5.15 (scripts/parity-probe.mjs
// `agyHooks`): a deny keeps its turn going, its model reading the reason; an allow leaves its own ask for a command
// standing, which takes the judgement made at the hook. The fake plays agy's hooks under FAKE_ACP_AGY_HOOKS
// (fixtures/fake-acp-agent.mjs `~agyfile`, `~agyrun`), through a program named agy.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import fs, { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { FIXTURES, anthropicReply, copyFakeAcp, fakeUpstream, parseSse, startApp } from "./helpers/app.js";
import { removeDirs, scaledMs, until } from "./helpers/wait.js";
import { FILAMENT_HEAD } from "../src/core/relay-words.js";
import { readProfile } from "../src/adapters/agents/acp/profile.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { QUIET_MARK, quietWords } from "../src/core/quiet.js";
import { HOOK_ASK_S, HOOK_WORK_S, loopCalls } from "../src/adapters/agents/turn-bridge.js";
import { addressFileOf, agyFileOf, agyHookCall, agyHookFiles, agyHooksFolder, agyOwnArtifact, insideOf, pruneAgyHooks, writeAgyHooks } from "../src/adapters/agents/acp/agy-hooks.js";
import { AGY_ALLOW, answerFor, relayHook } from "../src/adapters/agents/acp/agy-hook-relay.js";
import { NODE } from "./helpers/runtime.js";

const FAKE_ACP = join(FIXTURES, "fake-acp-agent.mjs");
const HOOK = `node "${fileURLToPath(new URL("./fixtures/hook.mjs", import.meta.url))}"`;

/** The fake in `root` beside a program named `name`, as the catalogue knows the agent by it (an npm shim on Windows). @param {string} root @param {string} name */
const programNamed = (root, name) => {
  const dir = join(root, name);
  mkdirSync(dir);
  if (process.platform === "win32") {
    copyFakeAcp(dir);
    writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(dir, `${name}.cmd`);
  }
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${NODE}" "${FAKE_ACP}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};
/** @param {string} file @returns {any[]} */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** The text a turn's reply said. @param {string} body */
const replyOf = (body) =>
  parseSse(body)
    .filter(({ event, data }) => event !== "filament_run" && data?.type === "content_block_delta")
    .map(({ data }) => data.delta?.text ?? "")
    .join("");

describe("Filament's hooks folder for Antigravity", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-agy-hooks-unit-"));
  after(() => removeDirs(root));

  // (fails before: yes — on Windows the hook ran a batch file, which cmd reads in the console's code page: a path's
  // letters outside it were lost, and every hook failed)
  test("its hook runs the relay for every call, given a day for the person's answer, and before each model call and as its turn would end, given the door's time for those — on Windows its whole command line, elsewhere a launcher —; the address sits beside the folder", () => {
    const folder = join(root, "a b");
    const win = agyHookFiles(folder, { address: "http://127.0.0.1:5/mcp/tok", execPath: "C:\\Program Files\\Filament\\Filament.exe", electron: true, platform: "win32", relay: "C:\\Program Files\\Filament\\relay.js" });
    assert.ok(!("why" in win));
    assert.equal(win.launcher, null);
    const hooks = JSON.parse(win.files[join(folder, ".agents", "hooks.json")]);
    const command = `set "ELECTRON_RUN_AS_NODE=1"&& "C:\\Program Files\\Filament\\Filament.exe" "C:\\Program Files\\Filament\\relay.js" "${addressFileOf(folder)}"`;
    const relayed = (/** @type {number} */ timeout) => ({ type: "command", command, timeout });
    // None after a call: nothing of its answer reaches agy's model (the probe's `hooks.postToolContextReachesModel`).
    assert.deepEqual(hooks, { filament: { PreToolUse: [{ matcher: "*", hooks: [relayed(HOOK_ASK_S)] }], PreInvocation: [relayed(HOOK_WORK_S)], Stop: [relayed(HOOK_WORK_S)] } });
    assert.deepEqual(Object.keys(win.files).sort(), [join(folder, ".agents", "hooks.json"), addressFileOf(folder)].sort());
    // Filament on Node itself: the same line, led by its `set`, so it never begins with a quote `cmd /s` would take off.
    const plain = agyHookFiles(folder, { address: "x", execPath: "C:\\Program Files\\nodejs\\node.exe", electron: false, platform: "win32", relay: "C:\\r.js" });
    assert.ok(!("why" in plain));
    assert.equal(JSON.parse(plain.files[join(folder, ".agents", "hooks.json")]).filament.PreToolUse[0].hooks[0].command, `set "ELECTRON_RUN_AS_NODE=1"&& "C:\\Program Files\\nodejs\\node.exe" "C:\\r.js" "${addressFileOf(folder)}"`);
    // The address — the session's token in it — is in a file outside the folder agy is given, never on a command line.
    assert.equal(win.files[addressFileOf(folder)], "http://127.0.0.1:5/mcp/tok\n");
    assert.ok(!addressFileOf(folder).startsWith(join(folder, "/")));
    const sh = agyHookFiles("/data/agent-hooks/abc", { address: "http://x", execPath: "/opt/it's/filament", electron: false, platform: "linux", relay: "/opt/relay.js" });
    assert.ok(!("why" in sh) && sh.launcher);
    assert.equal(sh.files[sh.launcher], `#!/bin/sh\nexec '/opt/it'\\''s/filament' '/opt/relay.js' '/data/agent-hooks/abc.address'\n`);
    assert.match(JSON.parse(sh.files[join("/data/agent-hooks/abc", ".agents", "hooks.json")]).filament.PreToolUse[0].hooks[0].command, /^'.*filament-hook\.sh'$/);
    // A path cmd cannot take quoted is refused, never half-named.
    assert.match(String(/** @type {any} */ (agyHookFiles("C:\\Users\\a%b\\hooks", { address: "x", execPath: "C:\\f.exe", platform: "win32", relay: "C:\\r.js" })).why), /cannot take quoted/);
  });

  // (fails before: yes — the batch file's paths came out as "J├│zef", and node found no relay)
  test("on Windows its command runs as agy runs it — `cmd /s /c`, in its `.agents` folder, the line quoted whole or not — from folders named with a space and letters outside the console's code page", { skip: process.platform !== "win32" }, async () => {
    const odd = join(root, "Józef Ünïcode");
    const folder = join(odd, "agent-hooks", "abc");
    mkdirSync(odd, { recursive: true });
    const relay = join(odd, "agy-hook-relay.js");
    copyFileSync(fileURLToPath(new URL("../src/adapters/agents/acp/agy-hook-relay.js", import.meta.url)), relay);
    writeFileSync(join(odd, "package.json"), `{"type":"module"}`);
    const server = createServer((req, res) => {
      req.resume();
      req.on("end", () => res.end(JSON.stringify({ decision: "deny", reason: `reached ${req.url}` })));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    try {
      // Filament on Node itself, the program's path quoted as one with a space would be.
      writeAgyHooks(folder, { address: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/mcp/tok`, electron: false, relay });
      const command = JSON.parse(readFileSync(join(folder, ".agents", "hooks.json"), "utf8")).filament.PreToolUse[0].hooks[0].command;
      for (const line of [`"${command}"`, command]) {
        const out = await new Promise((resolve, reject) => {
          const child = spawn("cmd.exe", ["/s", "/c", line], { cwd: join(folder, ".agents"), windowsVerbatimArguments: true, windowsHide: true });
          let text = "";
          let err = "";
          child.stdout.on("data", (d) => (text += d));
          child.stderr.on("data", (d) => (err += d));
          child.on("error", reject);
          child.on("close", (code) => (code === 0 ? resolve(text) : reject(new Error(`exit ${code}: ${err}`))));
          child.stdin.end(JSON.stringify({ hookEventName: "PreToolUse", toolCall: { id: "c", name: "write_file", args: {} } }));
        });
        assert.deepEqual(JSON.parse(String(out)), { decision: "deny", reason: "reached /mcp/tok/hooks/PreToolUse" }, line);
      }
    } finally {
      await new Promise((r) => server.close(() => r(undefined)));
    }
  });

  test("written where a file differs — the address follows the token, a changed hooks file is put back — and folders no conversation holds are let go of", () => {
    const hooksRoot = join(root, "agent-hooks");
    const folder = agyHooksFolder(hooksRoot, "chat-1|agy");
    assert.equal(agyHooksFolder(hooksRoot, "chat-1|agy"), folder, "the same folder for the conversation's life");
    assert.ok(!folder.includes("chat-1"), "named by a hash, not the chat");
    const o = { address: "http://127.0.0.1:5/mcp/one" };
    assert.equal(writeAgyHooks(folder, o).written.length, process.platform === "win32" ? 2 : 3);
    assert.deepEqual(writeAgyHooks(folder, o).written, []);
    assert.deepEqual(writeAgyHooks(folder, { address: "http://127.0.0.1:5/mcp/two" }).written, [addressFileOf(folder)]);
    writeFileSync(join(folder, ".agents", "hooks.json"), "{}");
    assert.deepEqual(writeAgyHooks(folder, { address: "http://127.0.0.1:5/mcp/two" }).written, [join(folder, ".agents", "hooks.json")]);
    const other = agyHooksFolder(hooksRoot, "chat-gone|agy");
    writeAgyHooks(other, o);
    assert.deepEqual(pruneAgyHooks(hooksRoot, new Set([folder])), [other]);
    assert.deepEqual(readdirSync(hooksRoot).sort(), [`${folder.split(/[\\/]/).pop()}`, `${folder.split(/[\\/]/).pop()}.address`].sort());
  });

  test("agy's call as the switch reads it: a command, a file written whole or added to, a text replaced, a file read, a web search", () => {
    const payload = (/** @type {string} */ name, /** @type {any} */ args) => ({ hookEventName: "PreToolUse", toolCall: { id: "c1", name, args } });
    const read = (/** @type {string} */ name, /** @type {any} */ args) => loopCalls(agyHookCall(payload(name, args)), "agy", "win32");
    assert.deepEqual(read("run_command", { CommandLine: "npm test", WaitMsBeforeAsync: 500, toolSummary: "t" }), [{ name: "powershell", input: { command: "npm test" } }]);
    assert.deepEqual(read("write_file", { Path: "C:\\p\\a.txt", Content: "hi", Overwrite: true }), [{ name: "write", input: { path: "C:\\p\\a.txt", content: "hi" } }]);
    assert.deepEqual(read("write_file", { Path: "C:\\p\\a.txt", Content: "more", Append: true }), [{ name: "edit", input: { path: "C:\\p\\a.txt" } }]);
    assert.deepEqual(read("edit_file", { Path: "C:\\p\\a.txt", Target: "x", Replacement: "y" }), [{ name: "edit", input: { path: "C:\\p\\a.txt", edits: [{ oldText: "x", newText: "y", replaceAll: false }] } }]);
    assert.deepEqual(read("read_file", { Path: "C:\\p\\a.txt", StartLine: 1 }), [{ name: "read", input: { path: "C:\\p\\a.txt" } }]);
    assert.deepEqual(read("search_web", { query: "acp", domain: "" }), [{ name: "web_search", input: { query: "acp" } }]);
    assert.equal(agyHookCall(payload("manage_task", {})), null, "its own tasks are nobody's to judge");
    assert.equal(agyHookCall({ hookEventName: "PreToolUse", toolCall: { name: "write_file" } }), null, "no call without its id");
  });

  test("the relay: Filament's decision as it is; none, or Filament unreachable, refuses agy's own file tools in Filament's words and lets anything else go on to agy's ask", async () => {
    const write = { toolCall: { id: "c", name: "write_file", args: {} } };
    const run = { toolCall: { id: "c", name: "run_command", args: {} } };
    assert.deepEqual(answerFor(write, { body: { decision: "deny", reason: "Not run: read-only." }, why: "" }), { decision: "deny", reason: "Not run: read-only." });
    assert.deepEqual(answerFor(write, { body: { decision: "allow" }, why: "" }), AGY_ALLOW);
    assert.deepEqual(answerFor(run, { body: {}, why: "" }), AGY_ALLOW);
    assert.match(String(/** @type {any} */ (answerFor(write, { body: null, why: "no turn" })).reason), /^Not run: Filament could not judge this call \(no turn\).* Try it again in a moment/);
    // The door's `{}`, said for what it is, never as empty words.
    assert.match(String(/** @type {any} */ (answerFor(write, { body: {}, why: "" })).reason), /\(it said nothing of it: no turn of this chat was running to judge it, or Filament faulted\)/);
    // One too large for the door is no better a moment later.
    assert.match(String(/** @type {any} */ (answerFor(write, { body: null, why: "too large", again: false })).reason), /Do it in smaller parts/);
    // Over the wire: its payload posted to the address its file names, under the event's hook.
    /** @type {any[]} */
    const posted = [];
    let tooLarge = false;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        if (tooLarge) return void ((res.statusCode = 413), res.end("{}"));
        posted.push({ url: req.url, body: JSON.parse(body) });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ decision: "deny", reason: "Not run: this session is read-only." }));
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    const address = join(root, "relay.address");
    writeFileSync(address, `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/mcp/tok\n`);
    const said = async (/** @type {string} */ file, /** @type {any} */ payload) => {
      const input = new PassThrough();
      const output = new PassThrough();
      let out = "";
      output.on("data", (d) => (out += d));
      input.end(JSON.stringify(payload));
      await relayHook(file, input, output);
      return JSON.parse(out);
    };
    assert.deepEqual(await said(address, { hookEventName: "PreToolUse", ...write }), { decision: "deny", reason: "Not run: this session is read-only." });
    assert.equal(posted[0].url, "/mcp/tok/hooks/PreToolUse");
    assert.equal(posted[0].body.toolCall.name, "write_file");
    tooLarge = true;
    assert.match((await said(address, { hookEventName: "PreToolUse", ...write })).reason, /\(the call is larger than Filament's hook takes\).* Do it in smaller parts/);
    await new Promise((r) => server.close(() => r(undefined)));
    assert.match((await said(address, { hookEventName: "PreToolUse", ...write })).reason, /^Not run: Filament could not judge this call \(Filament could not be reached/);
    assert.deepEqual(await said(address, { hookEventName: "PreToolUse", ...run }), AGY_ALLOW);
    assert.match((await said(join(root, "none.address"), { hookEventName: "PreToolUse", ...write })).reason, /its address could not be read/);
  });

  // (fails before: yes — every hook was answered as one before a call: agy's hook before a model call and its Stop were
  // answered `allow`, carrying none of Filament's words)
  test("the relay before a model call and as agy's turn would end: Filament's words as agy takes them, else nothing; nothing after a call", async () => {
    const pre = { hookEventName: "PreInvocation", invocationNum: 1 };
    const stop = { hookEventName: "Stop", executionNum: 0 };
    const injected = { injectSteps: [{ systemMessage: { systemMessage: "Filament: the words" } }] };
    assert.deepEqual(answerFor(pre, { body: injected, why: "" }), injected);
    // Only words: a step of another shape, or none, injects nothing; Filament unreachable refuses nothing either.
    assert.deepEqual(answerFor(pre, { body: { injectSteps: [{ systemMessage: { systemMessage: "" } }, { other: 1 }] }, why: "" }), {});
    assert.deepEqual(answerFor(pre, { body: {}, why: "" }), {});
    assert.deepEqual(answerFor(pre, { body: null, why: "Filament could not be reached" }), {});
    assert.deepEqual(answerFor(stop, { body: { decision: "continue", reason: "Filament: more" }, why: "" }), { decision: "continue", reason: "Filament: more" });
    assert.deepEqual(answerFor(stop, { body: { decision: "continue", reason: "" }, why: "" }), {});
    assert.deepEqual(answerFor(stop, { body: { decision: "block", reason: "Claude's shape" }, why: "" }), {});
    assert.deepEqual(answerFor(stop, { body: null, why: "no turn" }), {});
    assert.deepEqual(answerFor({ hookEventName: "PostToolUse", toolCall: { id: "c", name: "write_file", args: {} } }, { body: null, why: "no turn" }), {});
  });

  // (fails before: yes — agy's plans and notes in its own app-data were judged as the project's files: refused in a
  // Read-only chat, a card for each in an Ask one)
  test("a file tool's place read whole; agy's own artifacts are its own, in the folder its hook names and never one of the session's", () => {
    const proj = join(root, "proj");
    const brain = join(root, "gemini", "brain", "conv-1");
    const p = (/** @type {string} */ name, /** @type {string} */ Path, /** @type {any} */ more = {}) => ({ cwd: proj, artifactDirectoryPath: brain, conversationId: "conv-1", toolCall: { id: "c", name, args: { Path } }, ...more });
    assert.equal(agyFileOf(p("write_file", "a.txt")), join(proj, "a.txt"));
    assert.equal(agyFileOf(p("read_file", join(root, "b.txt"))), join(root, "b.txt"));
    assert.equal(agyFileOf(p("run_command", "a.txt")), null);
    assert.equal(agyFileOf({ toolCall: { id: "c", name: "write_file", args: { Path: "a.txt" } } }), null, "a relative path with no cwd to read it from");
    assert.equal(agyOwnArtifact(p("write_file", join(brain, "task.md")), [proj]), true);
    assert.equal(agyOwnArtifact(p("edit_file", join(brain, "notes", "plan.md")), [proj]), true);
    assert.equal(agyOwnArtifact(p("write_file", join(proj, "task.md")), [proj]), false);
    assert.equal(agyOwnArtifact(p("write_file", join(brain, "..", "conv-2", "task.md")), [proj]), false, "out of its folder by `..`");
    assert.equal(agyOwnArtifact(p("write_file", brain), [proj]), false, "the folder itself is no file of it");
    assert.equal(agyOwnArtifact(p("write_file", join(proj, "x.md"), { artifactDirectoryPath: proj }), [proj]), false, "a session's folder is never agy's own");
    assert.equal(agyOwnArtifact(p("write_file", join(proj, "sub", "x.md"), { artifactDirectoryPath: join(proj, "sub") }), [proj]), false, "nor one inside one");
    assert.equal(agyOwnArtifact(p("write_file", join(root, "x.md"), { artifactDirectoryPath: root }), [proj]), false, "nor one holding one");
    assert.equal(agyOwnArtifact(p("write_file", join(brain, "x.md"), { artifactDirectoryPath: "brain" }), [proj]), false, "a folder not named whole");
    assert.equal(agyOwnArtifact(p("write_file", join(root, "elsewhere", "x.md"), { artifactDirectoryPath: join(root, "elsewhere") }), [proj]), false, "a folder not its brain/<conversation>");
    assert.equal(agyOwnArtifact(p("write_file", join(brain, "x.md"), { conversationId: "conv-2" }), [proj]), false, "another conversation's");
    if (process.platform === "win32") assert.ok(insideOf("C:\\Data\\Brain", "c:\\data\\brain\\x.md"), "Windows compares paths without case");
    // A link in its folder that leads into the project leads no write there as agy's own.
    mkdirSync(join(proj, "src"), { recursive: true });
    mkdirSync(brain, { recursive: true });
    symlinkSync(join(proj, "src"), join(brain, "into-project"), "junction");
    assert.equal(agyOwnArtifact(p("write_file", join(brain, "into-project", "main.js")), [proj]), false);
    assert.ok(insideOf(proj, join(brain, "into-project", "not-yet", "x.md")), "followed as far as the path exists");
  });

  test("its profile says its session runs an added folder's hooks from 1.5.15, as probed; no other agent's does", () => {
    const agy = { type: "acp", acp: { command: "agy" } };
    const init = (/** @type {string} */ version) => ({ agentInfo: { name: "Antigravity ACP Server", version } });
    assert.deepEqual(["1.5.15", "1.6.0", "1.5.14", ""].map((v) => readProfile(init(v), confirmedOf(agy)).toolHooks), [true, true, false, false]);
    assert.equal(readProfile(init("1.5.15"), confirmedOf({ type: "acp", acp: { command: "claude-agent-acp" } })).toolHooks, false);
  });
});

describe("Antigravity's own file tools and commands are judged by the chat's switch at its hook before them", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-agy-hooks-"));
  const projDir = join(root, "project");
  /** Where agy keeps each conversation's artifacts, as its hook names the folder (its app-data's brain). */
  const brainDir = join(root, "gemini", "brain");
  /** Where the fake's model proposes a call it was told to hold (`~tick`), once its file is there. */
  const ticks = join(root, "ticks");
  const logs = { prompts: join(root, "agy-prompts.jsonl"), seen: join(root, "agy-seen.jsonl"), calls: join(root, "agy-calls.jsonl") };
  before(async () => {
    mkdirSync(projDir);
    mkdirSync(ticks);
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        const agy = programNamed(root, "agy");
        // Its session's capabilities as agy 1.5.15 declares them (the parity probe's `init`): added folders among them.
        const env = { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_AGY_HOOKS: "1", FAKE_ACP_SESSION_CAPS: "additionalDirectories,close,list,resume", FAKE_ACP_AGY_BRAIN: brainDir, FAKE_ACP_TICK_DIR: ticks, FAKE_ACP_LOG: logs.prompts, FAKE_ACP_SEEN: logs.seen, FAKE_ACP_CALLS: logs.calls };
        cfg.upstreams = [{ id: "agycli", name: "Antigravity", type: "acp", acp: { command: agy, args: [], env, cwdDefault: projDir, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "agycli/*", upstream: "agycli", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /** A harness session on Antigravity, Read-only unless another mode is named. @param {string} [mode] @param {Record<string, unknown>} [more] */
  const session = async (mode = "read-only", more = {}) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "agycli/gemini-3.8-flash-high", preset: "plain", settings: { loop: { permissions: mode }, ...more } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** A harness turn: its run's id, and its reply's text to come. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { runId: String(res.headers.get("x-filament-request-id")), body: res.text() };
  };
  /** @param {string} runId */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** The page's answer on the run's card. @param {string} runId @param {"allow" | "deny"} chosen @param {string} [words] */
  const answer = async (runId, chosen, words = "") => {
    const ask = await until(async () => (await runEvents(runId)).find((/** @type {any} */ e) => e.type === "ask") || null, "the card");
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { permission: { chosen: [chosen], ...(words ? { words } : {}) } } } });
    assert.equal(r.status, 200, await r.clone().text());
    return ask;
  };
  /** What Antigravity was prompted with, from `from` on. @param {number} from */
  const prompts = (from) => lines(logs.prompts).slice(from).map((p) => String(p.text));
  /** What Antigravity was answered when it asked, from `from` on. @param {number} from */
  const answers = (from) => lines(logs.seen).slice(from).filter((l) => l.what === "permission");

  // (fails before: yes — agy's write_file ran unasked, a Read-only chat's file changed)
  test("a Read-only chat's write: refused at the hook in Filament's words, the file untouched, its turn going on, nothing carried on after", async () => {
    const id = await session();
    const from = lines(logs.prompts).length;
    const t = await turn(id, "~agyfile write notes.txt hello");
    const said = replyOf(await t.body);
    assert.ok(!existsSync(join(projDir, "notes.txt")), `not written: ${JSON.stringify({ said, hooks: lines(logs.seen).filter((l) => l.what === "agy hook"), opened: lines(logs.calls).filter((c) => c.method === "session/new").at(-1)?.dirs ?? null })}`);
    assert.match(said, /agyfile: refused: tool call denied by pre-tool hook: Not run: this session is read-only/);
    assert.equal(prompts(from).length, 1, "its model read Filament's words in the call's result: no prompt carries the turn on");
    // Its session opened with Filament's folder among its folders, one of the data folder's.
    const opened = lines(logs.calls).filter((c) => c.method === "session/new").at(-1);
    assert.ok(opened.dirs?.some((/** @type {string} */ d) => d.startsWith(join(shim.dataDir, "agent-hooks"))), JSON.stringify(opened));
  });

  test("a Read-only chat's read runs; Auto's write runs", async () => {
    writeFileSync(join(projDir, "readme.txt"), "the readme");
    const ro = await session();
    assert.match(replyOf(await (await turn(ro, "~agyfile read readme.txt")).body), /agyfile: read readme\.txt: the readme/);
    const auto = await session("auto");
    assert.match(replyOf(await (await turn(auto, "~agyfile write written.txt by agy")).body), /agyfile: wrote written\.txt/);
    assert.equal(readFileSync(join(projDir, "written.txt"), "utf8"), "by agy");
  });

  // (fails before: yes — nobody was asked, the edit made)
  test("an Ask chat's edit puts the card up from the hook, which holds for the answer: Deny with words refuses it in them, Allow makes it", async () => {
    writeFileSync(join(projDir, "todo.txt"), "do TODO now");
    const id = await session("ask");
    const denied = await turn(id, "~agyfile edit todo.txt done");
    const card = await answer(denied.runId, "deny", "leave it for me");
    assert.match(replyOf(await denied.body), /agyfile: refused: tool call denied by pre-tool hook: Not run: the developer declined — "leave it for me"/);
    assert.equal(readFileSync(join(projDir, "todo.txt"), "utf8"), "do TODO now");
    assert.ok(JSON.stringify(card).includes("todo.txt"), "the card names the file");
    const allowed = await turn(id, "~agyfile edit todo.txt done");
    await answer(allowed.runId, "allow");
    assert.match(replyOf(await allowed.body), /agyfile: edited todo\.txt/);
    assert.equal(readFileSync(join(projDir, "todo.txt"), "utf8"), "do done now");
  });

  // (fails before: yes — the refusal came at agy's ask, which ended its turn, carried on by a prompt of Filament's)
  test("a Read-only chat's command is refused at the hook, agy's ask never made, its turn going on with Filament's words", async () => {
    const id = await session();
    const from = lines(logs.prompts).length;
    const asked = lines(logs.seen).length;
    const t = await turn(id, "~agyrun");
    assert.match(replyOf(await t.body), /agyrun: refused: tool call denied by pre-tool hook: Not run: this session is read-only/);
    assert.deepEqual(answers(asked), [], "agy asked nothing");
    assert.equal(prompts(from).length, 1);
  });

  test("a command the switch runs: allowed at the hook, and agy's ask after takes that judgement, no card", async () => {
    const id = await session("auto");
    const asked = lines(logs.seen).length;
    const t = await turn(id, "~agyrun");
    assert.match(replyOf(await t.body), /agyrun: ran rm -rf build/);
    assert.deepEqual(answers(asked).map((a) => a.outcome?.optionId), ["allow"]);
    assert.ok(!(await runEvents(t.runId)).some((/** @type {any} */ e) => e.type === "ask"), "no card");
  });

  // (fails before: yes — the person's hooks before a call ran on none of agy's own file tools)
  test("the person's pre-tool hook blocks agy's write at the hook, in the loop's words", async () => {
    const id = await session("auto", { hooks: [{ on: "pre-tool", tool: "write", command: `${HOOK} block not that file` }] });
    const t = await turn(id, "~agyfile write blocked.txt no");
    assert.match(replyOf(await t.body), /agyfile: refused: tool call denied by pre-tool hook: .*blocked Write — not that file/);
    assert.ok(!existsSync(join(projDir, "blocked.txt")));
  });

  // (fails before: no — a guard: the rules met at the hook are not met again at agy's ask for the same call)
  test("the person's pre-tool hook runs once for a command agy then asks about: at the hook, not again at its ask", async () => {
    const ran = join(root, "pre-tool-runs.jsonl");
    const shell = process.platform === "win32" ? "powershell" : "bash";
    const id = await session("auto", { hooks: [{ on: "pre-tool", tool: shell, command: `${HOOK} record "${ran}" allow` }] });
    const asked = lines(logs.seen).length;
    const t = await turn(id, "~agyrun");
    assert.match(replyOf(await t.body), /agyrun: ran rm -rf build/);
    assert.deepEqual(answers(asked).map((a) => a.outcome?.optionId), ["allow"], "agy asked, and was allowed");
    assert.equal(lines(ran).length, 1, "the person's hook ran once");
  });

  // (fails before: no — a guard: the card put up at the hook is the call's one card)
  test("an Ask chat's command: the card goes up from the hook, and agy's ask after takes the person's Allow, no second card", async () => {
    const id = await session("ask");
    const asked = lines(logs.seen).length;
    const t = await turn(id, "~agyrun");
    await answer(t.runId, "allow");
    assert.match(replyOf(await t.body), /agyrun: ran rm -rf build/);
    assert.deepEqual(answers(asked).map((a) => a.outcome?.optionId), ["allow"]);
    assert.equal((await runEvents(t.runId)).filter((/** @type {any} */ e) => e.type === "ask").length, 1, "one card");
  });

  // (fails before: no — a guard: the person's hook is stopped with the turn, which refuses the call; past it, a turn
  // that ended before the switch judged a call refuses it too)
  test("the turn stopped while the person's pre-tool hook runs on agy's write: the call is refused, the file untouched", async () => {
    const ran = join(root, "slow-pre-tool-runs.jsonl");
    const id = await session("auto", { hooks: [{ on: "pre-tool", tool: "write", command: `${HOOK} record "${ran}" sleep 2500` }] });
    const seenFrom = lines(logs.seen).length;
    const t = await turn(id, "~agyfile write slow.txt not now");
    await until(() => (lines(ran).length ? true : null), "the person's hook running");
    const stop = await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    await t.body;
    const refused = await until(() => lines(logs.seen).slice(seenFrom).find((l) => l.what === "hook" && l.tool === "write_file") || null, "the hook's refusal", { timeoutMs: 15_000 });
    assert.match(String(refused.text), /tool call denied by pre-tool hook: Not run: .*(stopped with the turn|the turn ended before this call was judged)/);
    assert.ok(!existsSync(join(projDir, "slow.txt")));
  });

  // (fails before: no — a guard: a card still up as the turn stops is no answer)
  test("the turn stopped while the hook holds for the person's answer: the call is refused, the file untouched", async () => {
    const id = await session("ask");
    const seenFrom = lines(logs.seen).length;
    const t = await turn(id, "~agyfile write held.txt not now");
    await until(async () => (await runEvents(t.runId)).find((/** @type {any} */ e) => e.type === "ask") || null, "the card");
    const stop = await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    await t.body;
    const refused = await until(() => lines(logs.seen).slice(seenFrom).find((l) => l.what === "hook" && l.tool === "write_file") || null, "the hook's refusal");
    assert.match(String(refused.text), /tool call denied by pre-tool hook: Not run: /);
    assert.ok(!existsSync(join(projDir, "held.txt")));
  });

  // (fails before: yes — the call was marked met at the hook under agy's own name, which the person's hooks never see,
  // and its ask, where they did, was skipped)
  test("agy's call to an MCP server's tool goes on to its ask, where the person's pre-tool hook meets it under the server's name", async () => {
    const ran = join(root, "mcp-pre-tool-runs.jsonl");
    const id = await session("auto", { hooks: [{ on: "pre-tool", tool: "mcp__github__list_issues", command: `${HOOK} record "${ran}" block not that server` }] });
    const asked = lines(logs.seen).length;
    const t = await turn(id, "~agymcp github_list_issues");
    const said = replyOf(await t.body);
    assert.match(said, /agymcp: refused at its ask:.*not that server/, JSON.stringify({ asked: answers(asked), ran: lines(ran), events: (await runEvents(t.runId)).filter((/** @type {any} */ e) => /tool|note|ask/.test(e.type)).map((/** @type {any} */ e) => ({ type: e.type, name: e.name, text: e.text })) }));
    assert.equal(lines(ran).length, 1, "the person's hook ran once");
    const auto = await session("auto");
    assert.match(replyOf(await (await turn(auto, "~agymcp github_list_issues")).body), /agymcp: ran mcp_github_list_issues/);
  });

  // (fails before: yes — the objection reached agy's command only at its ask, which ended its turn, carried on by a
  // prompt of Filament's)
  test("the person's objection refuses agy's next command at the hook, in their words, its turn going on, agy asking nothing", async () => {
    const id = await session("auto");
    const from = lines(logs.prompts).length;
    const asked = lines(logs.seen).length;
    const t = await turn(id, "~agyrun ~tick");
    await until(() => prompts(from).length > 0, "agy's prompt");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "veto", text: "keep the build", from: "chat" } });
    assert.equal(r.status, 200, await r.clone().text());
    writeFileSync(join(ticks, "agyrun"), "");
    assert.match(replyOf(await t.body), /agyrun: refused: tool call denied by pre-tool hook: Not run: the developer objected before it ran — "keep the build"/);
    assert.deepEqual(answers(asked), [], "agy asked nothing");
    assert.equal(prompts(from).length, 1, "its model read their words in the call's result: no prompt carries the turn on");
  });

  // (fails before: yes — a call the hook could not read went on to agy's ask unrefused by it, and to none where agy asks nothing)
  test("the person's objection refuses agy's call to an MCP server's tool at the hook too", async () => {
    const id = await session("auto");
    const from = lines(logs.prompts).length;
    const t = await turn(id, "~agymcp github_list_issues ~tick");
    await until(() => prompts(from).length > 0, "agy's prompt");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "veto", text: "not the issues", from: "chat" } });
    assert.equal(r.status, 200, await r.clone().text());
    writeFileSync(join(ticks, "agymcp"), "");
    assert.match(replyOf(await t.body), /agymcp: refused at its hook: tool call denied by pre-tool hook: Not run: the developer objected before it ran — "not the issues"/);
  });

  // (fails before: yes — a Read-only chat refused agy's own plan, kept in its app-data)
  test("agy's own artifacts are its own: a Read-only chat lets it write its plan in the folder its hook names", async () => {
    const id = await session();
    assert.match(replyOf(await (await turn(id, "~agyfile write ~brain/task.md the plan")).body), /agyfile: wrote ~brain\/task\.md/);
    const conv = readdirSync(brainDir);
    assert.equal(conv.length, 1);
    assert.equal(readFileSync(join(brainDir, conv[0], "task.md"), "utf8"), "the plan");
  });

  // (fails before: yes — in Auto, agy could write Filament's hooks file blank, and its calls went unjudged after)
  test("Filament's own hooks folder is never agy's to change, whatever the mode", async () => {
    const id = await session("auto");
    await (await turn(id, "~agyfile read readme.txt")).body;
    const folder = lines(logs.calls).filter((c) => c.method === "session/new").at(-1)?.dirs?.find((/** @type {string} */ d) => d.startsWith(join(shim.dataDir, "agent-hooks")));
    assert.ok(folder, "its session holds the folder");
    const hooksFile = join(folder, ".agents", "hooks.json");
    const had = readFileSync(hooksFile, "utf8");
    assert.match(replyOf(await (await turn(id, `~agyfile write ${hooksFile} {}`)).body), /agyfile: refused: .*is in Filament's own folder of hooks, which judges your calls/);
    assert.equal(readFileSync(hooksFile, "utf8"), had);
  });
});

// A session's hooks folder as it is opened again (t-agy-hooks-reopen): given where it was opened without one, owed while
// it stays open without it, and its address at the token it is opened again with — a turn's (`#establish`) or a way of
// its agent's own after a restart (`#openAgain`, here Filament's summary), over HTTP or through the relay over stdio.
describe("Antigravity's hooks folder as its session opens again", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-agy-reopen-"));
  const projDir = join(root, "project");
  /** @type {string} */
  let agy;
  /** The data folders each test's Filaments ran in, kept for its restart: let go of at the end. @type {string[]} */
  const dataDirs = [];
  before(() => {
    mkdirSync(projDir);
    agy = programNamed(root, "agy");
  });
  after(async () => {
    await removeDirs(...dataDirs, root);
  });

  /**
   * Filament with Antigravity on the fake, its session methods as agy 1.5.15 declares them: in `dataDir` where one is
   * named (a restart), kept for the next. `env` is more of the fake's.
   * @param {string} calls @param {{ dataDir?: string, env?: Record<string, string> }} [o]
   */
  const start = async (calls, { dataDir, env = {} } = {}) => {
    const shim = await startApp({
      dataDir,
      keep: true,
      configure: (cfg) => {
        const all = { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_AGY_HOOKS: "1", FAKE_ACP_SESSION_CAPS: "additionalDirectories,close,list,resume", FAKE_ACP_CALLS: calls, ...env };
        cfg.upstreams = [{ id: "agycli", name: "Antigravity", type: "acp", acp: { command: agy, args: [], env: all, cwdDefault: projDir, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "agycli/*", upstream: "agycli", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
    if (!dataDirs.includes(shim.dataDir)) dataDirs.push(shim.dataDir);
    return shim;
  };
  /** A Read-only harness session on Antigravity. @param {Awaited<ReturnType<typeof start>>} shim */
  const session = async (shim) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "agycli/gemini-3.8-flash-high", preset: "plain", settings: { loop: { permissions: "read-only" } } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** A harness turn run through: what it said, and the notes on its record. @param {Awaited<ReturnType<typeof start>>} shim @param {string} id @param {string} content */
  const turn = async (shim, id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    const said = replyOf(await res.text());
    const rec = await shim.record(String(res.headers.get("x-filament-request-id")));
    return { said, notes: /** @type {string[]} */ (rec.changes || []) };
  };
  /** The session's opens the fake was sent, `session/new` and `session/resume`, in order. @param {string} calls */
  const opens = (calls) => lines(calls).filter((c) => c.method === "session/new" || c.method === "session/resume");
  /** The hooks folder among what an open was given. @param {any} open @param {string} dataDir @returns {string | null} */
  const hooksIn = (open, dataDir) => (open?.dirs || []).find((/** @type {string} */ d) => d.startsWith(join(dataDir, "agent-hooks"))) ?? null;
  const ADDED = /^acp: session \w{8} was opened before Filament judged Antigravity's own file tools: opened again now, it is given Filament's hooks before its calls/;
  const OWED = /^acp: session \w{8} was opened before Filament judged Antigravity's own file tools \(write_file, edit_file, read_file\): they run as its own settings let them until it is next opened/;
  const count = (/** @type {string[]} */ notes, /** @type {RegExp} */ re) => notes.filter((n) => re.test(n)).length;

  // (fails before: no — written for t-agy-hooks-reopen; fails with the reopen's `hooksAdded` off: the note missing)
  test("a session opened by an agy that ran no folder's hooks is given Filament's as it opens again on one that does: said once, its own write judged from then on", async () => {
    const calls = join(root, "added-calls.jsonl");
    const first = await start(calls, { env: { FAKE_ACP_AGY_VERSION: "1.5.14" } });
    let id = "";
    try {
      id = await session(first);
      await turn(first, id, "hello");
      assert.equal(hooksIn(opens(calls).at(-1), first.dataDir), null, "agy 1.5.14 runs none: its session opens without them");
    } finally {
      await first.stop();
    }
    // agy updated itself: Filament starts again on 1.5.15.
    const shim = await start(calls, { dataDir: first.dataDir });
    try {
      const t = await turn(shim, id, "~agyfile write notes.txt hello");
      const open = opens(calls).at(-1);
      assert.equal(open.method, "session/resume");
      assert.ok(hooksIn(open, shim.dataDir), `opened again with the folder: ${JSON.stringify(open.dirs)}`);
      assert.equal(count(t.notes, ADDED), 1, t.notes.join("\n"));
      assert.match(t.said, /agyfile: refused: tool call denied by pre-tool hook: Not run: this session is read-only/);
      assert.ok(!existsSync(join(projDir, "notes.txt")));
      const next = await turn(shim, id, "again");
      assert.equal(count(next.notes, ADDED), 0, "said once");
      assert.deepEqual(opens(calls).at(-1), open, "open as it was opened: not opened again");
    } finally {
      await shim.stop();
    }
  });

  test("a failed sweep still installs Antigravity's permission hooks", async () => {
    const calls = join(root, "prune-calls.jsonl");
    const shim = await start(calls);
    const path = join(shim.dataDir, "agent-hooks");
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
      const id = await session(shim);
      await turn(shim, id, "hello");
      assert.ok(failed);
      assert.ok(hooksIn(opens(calls).at(-1), shim.dataDir));
    } finally {
      fs.readdirSync = read;
      syncBuiltinESMExports();
      await shim.stop();
    }
  });

  // (fails before: no — written for t-agy-hooks-reopen; fails with the `hooksOwed` mark off: the note at every turn)
  test("a session opened while Filament's hooks could not be written goes on without them while it stays open, said once; opened again, it is given them", async () => {
    const calls = join(root, "owed-calls.jsonl");
    const shim = await start(calls);
    const hooksDir = join(shim.dataDir, "agent-hooks");
    let id = "";
    try {
      // A file where the folder of Filament's hooks goes: none of it can be written.
      writeFileSync(hooksDir, "");
      id = await session(shim);
      const one = await turn(shim, id, "hello");
      assert.ok(one.notes.some((n) => /^acp: Antigravity's own file tools \(write_file, edit_file, read_file\) go judged by nobody in this turn: Filament's hooks before its calls could not be written/.test(n)), one.notes.join("\n"));
      assert.equal(hooksIn(opens(calls).at(-1), shim.dataDir), null);
      rmSync(hooksDir);
      const two = await turn(shim, id, "two");
      const three = await turn(shim, id, "three");
      assert.deepEqual([count(two.notes, OWED), count(three.notes, OWED)], [1, 0], [...two.notes, "--", ...three.notes].join("\n"));
      assert.equal(opens(calls).length, 1, "open as it was opened: not opened again for them");
    } finally {
      await shim.stop();
    }
    const again = await start(calls, { dataDir: shim.dataDir });
    try {
      const t = await turn(again, id, "~agyfile write owed.txt hello");
      assert.ok(hooksIn(opens(calls).at(-1), again.dataDir), "opened again with the folder");
      assert.equal(count(t.notes, ADDED), 1, t.notes.join("\n"));
      assert.match(t.said, /agyfile: refused: .*this session is read-only/);
      assert.ok(!existsSync(join(projDir, "owed.txt")));
    } finally {
      await again.stop();
    }
  });

  for (const [over, caps] of /** @type {const} */ ([["over HTTP", "http"], ["through the relay over stdio", "none"]])) {
    // (fails before: through the relay, yes — its address file kept the token Filament's last start had given; over
    // HTTP, no: fails with `#openAgain`'s write off)
    test(`opened again outside a turn after a restart, for Filament's summary, its hook door's address is the one the session was opened again at, ${over}`, async () => {
      const calls = join(root, `summary-${caps}-calls.jsonl`);
      const env = { FAKE_ACP_MCP_CAPS: caps };
      const first = await start(calls, { env });
      let id = "";
      let folder = "";
      try {
        id = await session(first);
        await turn(first, id, "hello");
        folder = hooksIn(opens(calls).at(-1), first.dataDir) || "";
        assert.ok(folder, "its session holds the folder");
        assert.equal(readFileSync(addressFileOf(folder), "utf8"), `${opens(calls).at(-1).mcpUrl}\n`, "a turn's: the session's address");
      } finally {
        await first.stop();
      }
      const shim = await start(calls, { dataDir: first.dataDir, env });
      try {
        const had = readFileSync(addressFileOf(folder), "utf8");
        const upstream = shim.app.config.upstreams.find((/** @type {any} */ u) => u.id === "agycli");
        await shim.app.acp.summarize({ upstream, cwdHint: projDir, conversationId: `chain:${id}`, instruction: "Summarize the conversation." });
        const open = opens(calls).at(-1);
        assert.equal(open.method, "session/resume", "opened again for the summary");
        assert.ok(open.mcpUrl && `${open.mcpUrl}\n` !== had, "at a new token");
        assert.equal(readFileSync(addressFileOf(folder), "utf8"), `${open.mcpUrl}\n`);
      } finally {
        await shim.stop();
      }
    });
  }
});

for (const hooks of [true, false]) test(hooks ? "repository status reaches Antigravity only on the first PreInvocation at a head" : "repository status reaches Antigravity through the prompt without hooks", async t => {
  const root = mkdtempSync(join(tmpdir(), "filament-agy-repo-"));
  const cwd = join(root, "project");
  const seen = join(root, "seen.jsonl"), prompts = join(root, "prompts.jsonl"), calls = join(root, "calls.jsonl");
  mkdirSync(cwd);
  const git = (/** @type {string[]} */ args) => execFileSync("git", args, { cwd, windowsHide: true });
  git(["init", "-q", "-b", "main"]);
  git(["-c", "user.name=Test", "-c", "user.email=test", "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-qm", "example"]);
  const writer = await fakeUpstream(() => anthropicReply("Summary of the project."));
  const shim = await startApp({ memory: true, configure: cfg => {
    cfg.memory.autopilot = { enabled: true };
    const env = { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_VERSION: "1.5.29", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_AGY_HOOKS: "1",
      FAKE_ACP_SESSION_CAPS: hooks ? "additionalDirectories,close,list,resume" : "close,list,resume", FAKE_ACP_LOG: prompts, FAKE_ACP_SEEN: seen, FAKE_ACP_CALLS: calls };
    cfg.upstreams = [{ id: "agycli", name: "Antigravity", type: "acp", acp: { command: programNamed(root, "agy"), args: [], env, cwdDefault: cwd, permissions: "allow-all", hints: false } }];
    cfg.upstreams.push({ id: "writer", name: "writer", type: "anthropic", baseUrl: writer.url, apiKey: "s", enabled: true });
    cfg.routes = [{ match: "agycli/*", upstream: "agycli", upstreamModel: "{1}", enabled: true }];
    cfg.routes.push({ match: "m-1", upstream: "writer", upstreamModel: "{model}", enabled: true });
    cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
  } });
  t.after(async () => { await shim.stop(); await writer.close(); await removeDirs(root); });
  const chat = await shim.post("/api/sessions", { cwd, model: "agycli/gemini-3.8-flash-high", settings: { context: { compaction: { model: "m-1" } } } });
  assert.equal(chat.status, 200, await chat.clone().text());
  const path = "/api/sessions/" + (await chat.json()).id;
  const send = async (/** @type {string} */ content) => {
    const res = await shim.post(path + "/turns", { content, stream: false });
    assert.equal(res.status, 200, await res.text());
    return String(res.headers.get("x-filament-request-id"));
  };
  const count = () => lines(seen).filter(e => e.what === "hook" && e.event === "PreInvocation" && e.text.includes("Where things stand")).length;
  await send("Read the project. " + "words ".repeat(2400));
  if (!hooks) {
    assert.ok(JSON.stringify(lines(prompts)).includes("Where things stand"));
    assert.equal(count(), 0);
    return;
  }
  assert.equal(count(), 1);
  const memory = /** @type {any} */ (shim.app.memory);
  const rule = "Always collect the cerulean smoke test results before shipping.";
  const scope = memory.scope({ role: "owner", project: projectOf({ cwdHint: cwd }).id });
  await scope.remember(rule, { kind: "rule" });
  await memory.brain.outbox.drain();
  const bridge = shim.app.acp;
  const run = bridge.run;
  let lost = false;
  bridge.run = async (/** @type {any} */ request) => {
    const answer = request.toolsAt.hookAnswer;
    request.toolsAt.hookAnswer = async (/** @type {string} */ event, /** @type {any} */ payload, /** @type {any} */ hold) => {
      if (event === "PreInvocation" && !lost) {
        const missed = await answer(event, payload, { ...hold, sent: Promise.resolve(false) });
        assert.ok(missed.hookSpecificOutput.additionalContext.includes(rule));
        lost = true;
      }
      return answer(event, payload, hold);
    };
    return run.call(bridge, request);
  };
  const requestId = await send("What about the cerulean smoke test?");
  bridge.run = run;
  assert.ok(lost, "the first hook response did not reach the agent");
  const record = await shim.record(requestId);
  assert.equal(record.memory.injected, 0);
  assert.ok([...(record.changes || []), ...(record.priorChanges || [])].some(line => String(line).includes("1 change since the briefing")));
  await send("Carry on.");
  assert.equal(count(), 1);
  assert.equal(lines(seen).filter(e => e.what === "hook" && e.event === "PreInvocation" && e.text.includes(rule)).length, 1);
  assert.ok(!JSON.stringify(lines(prompts)).includes(rule), "the rule travels only in the hook");
  const fold = await shim.post(path + "/compact", { method: "summary" });
  assert.equal(fold.status, 200, await fold.text());
  await send("Read the project again.");
  assert.equal(count(), 2);
  for (const file of [prompts, calls]) assert.ok(!JSON.stringify(lines(file)).includes("Where things stand"));
});

// Antigravity's hooks before its model calls and as its turn would end carry Filament's words (t-agy-turn-hooks), as
// probed offline on agy 1.5.15 (scripts/parity-probe.mjs `agyTurnHooks`): its hook after a call carries nothing to its
// model, so what the turn owes after its calls goes with its hook before its next model call (a system message it
// reads after their results), and what keeps its turn going with its Stop (`continue`, the reason read the same way);
// the person's words as it wrote its last reply go in as a prompt while that Stop runs, which agy takes once the hook
// lets the turn end. Each hook is answered once what agy wrote before it was read (bridge.js `#readUp`). The fake plays
// them under FAKE_ACP_AGY_HOOKS (fixtures/fake-acp-agent.mjs `agyBeforeModel`, `agyAtStop`).
describe("Antigravity's hooks before its model calls and as its turn would end carry Filament's words", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-agy-turn-hooks-"));
  const projDir = join(root, "project");
  const ticks = join(root, "ticks");
  const logs = { prompts: join(root, "agy-prompts.jsonl"), seen: join(root, "agy-seen.jsonl"), calls: join(root, "agy-calls.jsonl") };
  before(async () => {
    mkdirSync(projDir);
    mkdirSync(ticks);
    writeFileSync(join(projDir, "readme.txt"), "the readme");
    shim = await startApp({
      configure: (cfg) => {
        const agy = programNamed(root, "agy");
        const env = { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_AGY_HOOKS: "1", FAKE_ACP_SESSION_CAPS: "additionalDirectories,close,list,resume", FAKE_ACP_TICK_DIR: ticks, FAKE_ACP_LOG: logs.prompts, FAKE_ACP_SEEN: logs.seen, FAKE_ACP_CALLS: logs.calls };
        const upstream = (/** @type {string} */ id, /** @type {Record<string, string>} */ more = {}) => ({ id, name: "Antigravity", type: "acp", acp: { command: agy, args: [], env: { ...env, ...more }, cwdDefault: projDir, permissions: "allow-all", hints: false } });
        // `agyslow`: one that answers a request it has no method for only past Filament's wait for it.
        cfg.upstreams = [upstream("agycli"), upstream("agyslow", { FAKE_ACP_UNKNOWN_LATE_MS: "2500" })];
        cfg.routes = ["agycli", "agyslow"].map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /** An Auto harness session on Antigravity. @param {Record<string, unknown>} [settings] @param {string} [upstream] */
  const session = async (settings = {}, upstream = "agycli") => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: `${upstream}/gemini-3.8-flash-high`, preset: "plain", settings: { loop: { permissions: "auto" }, ...settings } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** A harness turn: its run's id, and its reply's text to come. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { runId: String(res.headers.get("x-filament-request-id")), said: res.text().then(replyOf) };
  };
  /** @param {string} runId */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** Where the logs stand now. */
  const mark = () => ({ prompts: lines(logs.prompts).length, seen: lines(logs.seen).length });
  /** What agy was prompted with since `from`. @param {{ prompts: number }} from */
  const prompts = (from) => lines(logs.prompts).slice(from.prompts).map((p) => String(p.text));
  /** What Filament's hooks gave agy's model since `from`, by event. @param {{ seen: number }} from */
  const hooksSaid = (from) => lines(logs.seen).slice(from.seen).filter((l) => l.what === "hook");
  /** The hooks of `event` agy ran since `from`, with what each answered. @param {{ seen: number }} from @param {string} event */
  const hooksRan = (from, event) => lines(logs.seen).slice(from.seen).filter((l) => l.what === "agy hook" && l.event === event);
  /** The notes on a turn's record, once written. @param {string} runId @returns {Promise<string[]>} */
  const notesOf = async (runId) => {
    const rec = await until(async () => {
      const r = await shim.record(runId);
      return r?.acp?.run ? r : null;
    }, "the turn's record");
    return [...(rec.changes || []), ...(rec.priorChanges || [])].map(String);
  };
  /** `text` as a pattern of itself. @param {string} text */
  const literally = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  // (fails before: yes — agy was given no hook before its model calls: the third failure's line waited for Filament's
  // next tool answer to it, or for the prompt its turn's end sent, which its model read as the person's)
  test("a command failing a third time: Filament's line goes with agy's hook before its next model call, right after that call, once, and no prompt carries it", async () => {
    const id = await session();
    const from = mark();
    const t = await turn(id, "~threefails");
    await t.said;
    const told = hooksSaid(from);
    assert.deepEqual(told.map((h) => h.event), ["PreInvocation"], JSON.stringify(told));
    assert.match(told[0].text, /`npm test` failed a third time in a row/);
    // Its hook before each model call — its first, then one after each command — and the line with the one after the third.
    assert.deepEqual(hooksRan(from, "PreInvocation").map((h) => /failed a third time/.test(h.out)), [false, false, false, true]);
    assert.equal(prompts(from).length, 1, "its model read the line before its next step: no prompt carries it");
    assert.ok((await notesOf(t.runId)).some((n) => /with its hook before its next model call/.test(n)));
  });

  // (fails before: yes — Filament's line its hook carried was a turn its session never saw: the next message handed agy
  // its own turn back as "another assistant's", from that line on)
  test("Filament's line agy's hook before its next model call carried is its session's: the next message goes alone, its own turn never handed back as missed", async () => {
    // Whole: the line rides Filament's copy as a message of its own.
    const id = await session({ context: { carry: "plain" } });
    await (await turn(id, "~threefails")).said;
    const from = mark();
    const next = await turn(id, "and now the docs");
    await next.said;
    const sent = lines(logs.prompts).slice(from.prompts);
    assert.deepEqual(sent.map((p) => p.text), ["and now the docs"], "the message alone");
    assert.ok(!String(sent[0].prompt).includes("Meanwhile"), String(sent[0].prompt));
    const notes = await notesOf(next.runId);
    assert.ok(!notes.some((n) => n.includes("handled elsewhere")), notes.join("\n"));
  });

  // (fails before: yes — t-coder-quiet: agy's steps with no words to the person were counted nowhere, and MT-23's line
  // never reached it)
  test("a stretch of agy's steps with no words to the person: Filament's line goes with its hook before its next model call, once, and no prompt carries it", async () => {
    const id = await session();
    const from = mark();
    const t = await turn(id, "~quietruns 6");
    await t.said;
    const told = hooksSaid(from).filter((h) => String(h.text).includes(QUIET_MARK));
    assert.deepEqual(told.map((h) => h.event), ["PreInvocation"], JSON.stringify(hooksSaid(from)));
    assert.ok(told[0].text.includes(quietWords(5)), told[0].text);
    assert.equal(prompts(from).length, 1, "its model read the line before its next step: no prompt carries it");
    assert.ok((await notesOf(t.runId)).some((n) => n.startsWith("acp: Antigravity went a stretch of steps with no words to the person — Filament asked it to say where things stand")));
  });

  // (fails before: yes — the review of t-coder-quiet, sa_70497b0b: a call announced done counted its end before its
  // start, so the call after it was taken for the same step, and six steps counted three)
  test("agy's calls announced already done count a step each, as those it starts and ends", async () => {
    const id = await session();
    const from = mark();
    const t = await turn(id, "~quietruns 6 ~quietdone");
    await t.said;
    const told = hooksSaid(from).filter((h) => String(h.text).includes(QUIET_MARK));
    assert.deepEqual(told.map((h) => h.event), ["PreInvocation"], JSON.stringify(hooksSaid(from)));
  });

  // (fails before: yes — the person's post-tool hooks never ran on agy's calls, whose hook after a call reaches no model)
  test("the person's post-tool hook sees agy's command by Filament's names, and what it says goes with agy's hook before its next model call", async () => {
    const ran = join(root, "post-seen.jsonl");
    const cmd = `${HOOK} record "${ran}" note`;
    const from = mark();
    const t = await turn(await session({ hooks: [{ on: "post-tool", tool: "bash", command: cmd }] }), "~agyrun echo hi");
    assert.match(await t.said, /agyrun: ran echo hi/);
    assert.deepEqual(lines(ran).map((e) => [e.event, e.tool, e.input?.command]), [["post-tool", "bash", "echo hi"]]);
    const told = hooksSaid(from).filter((h) => h.event === "PreInvocation");
    assert.equal(told.length, 1, JSON.stringify(hooksSaid(from)));
    assert.match(told[0].text, literally(`[hook ${cmd}: saw post-tool of bash]`));
  });

  // (fails before: yes — agy's turn ended, and the block went with a prompt Filament sent after it, its model reading
  // it as the person's)
  test("a turn-end hook that blocks keeps agy's turn going with its words, by its Stop, once a turn", async () => {
    const cmd = `${HOOK} block run the tests first`;
    const from = mark();
    const t = await turn(await session({ hooks: [{ on: "turn-end", command: cmd }] }), "~agyfile read readme.txt");
    const blocked = `[Filament turn-end hook \`${cmd}\` → block, exit 0]\nrun the tests first`;
    assert.equal(await t.said, `agyfile: read readme.txt: the readmestop:${blocked} `);
    assert.deepEqual(hooksSaid(from).map((h) => [h.event, h.text]), [["Stop", blocked]]);
    assert.equal(hooksRan(from, "Stop").length, 2, "asked again once it went on, and let it end");
    assert.equal(prompts(from).length, 1, "no prompt after its turn");
  });

  // (fails before: yes — TE-02: an objection that came as agy wrote its last reply waited for a next call that never
  // came, and went as a prompt after its turn)
  test("the person's objection as agy wrote its last reply goes into its turn while its Stop runs, which agy takes as theirs once that hook lets the turn end", async () => {
    const from = mark();
    const t = await turn(await session(), "~agyrun echo renamed ~done");
    await until(async () => (await runEvents(t.runId)).some((/** @type {any} */ e) => e.type === "tool-end"), "its command's end");
    await until(() => hooksRan(from, "PreInvocation").length >= 2, "its hook before the model call after its command");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "veto", text: "keep the old name", from: "chat" } });
    assert.equal(r.status, 200, await r.clone().text());
    writeFileSync(join(ticks, "agydone"), "");
    const said = await t.said;
    assert.match(said, /agyrun: ran echo renamed.*heard:\(objection, arrived after your reply\) keep the old name/s);
    const sent = lines(logs.seen).slice(from.seen).filter((l) => l.what === "prompt");
    assert.deepEqual(sent.map((p) => p.running), [false, true], "sent while its turn ran: at its Stop");
    assert.match(sent[1].text, /^\(objection, arrived after your reply\) keep the old name/);
    assert.ok((await notesOf(t.runId)).some((n) => /their words went into its turn before its Stop hook let it end/.test(n)));
  });

  // (fails before: no — it guards the bound of `#readUp`: fails with its `readUpMissed` mark off, said at every hook)
  test("an agy that answers Filament's read-up late: its hook is answered after the wait all the same, said once on the record, its later hooks waiting no more", async () => {
    const from = mark();
    const t = await turn(await session({}, "agyslow"), "~agyfile read readme.txt");
    assert.match(await t.said, /^agyfile: read readme\.txt: the readme$/);
    assert.ok(hooksRan(from, "PreInvocation").length >= 2 && hooksRan(from, "Stop").length === 1);
    const notes = (await notesOf(t.runId)).filter((n) => /did not answer within 2000 ms as one of its hooks came/.test(n));
    assert.equal(notes.length, 1, notes.join("\n"));
  });

  // (fails before: yes — the review sa_fe020f30: agy's first hook of a prompt comes ahead of any word or call of its,
  // by which alone the prompt is taken as read, so the files it named as changed were named again in that hook's
  // system message; that hook now carries nothing)
  test("files agy read that changed since are named once, with its prompt, never again by its hook before that prompt's first model call", async () => {
    writeFileSync(join(projDir, "news.txt"), "first");
    const id = await session();
    await (await turn(id, "~agyfile read news.txt")).said;
    writeFileSync(join(projDir, "news.txt"), "changed by the person");
    const from = mark();
    await (await turn(id, "hello")).said;
    assert.match(String(lines(logs.prompts).slice(from.prompts)[0]?.prompt), /news\.txt/, "its prompt names the file");
    assert.deepEqual(hooksSaid(from).filter((h) => /news\.txt/.test(h.text)), [], "no hook names it again");
  });

  // (fails before: yes — the review sa_fe020f30: a hook of another conversation's was answered as the turn's: its Stop
  // ran the person's turn-end hooks, keeping that conversation going with their block, which the turn's own end then
  // never carried)
  test("a hook of another conversation's than the turn's session — one of agy's own sub-agents' — is answered with nothing, and the turn's own Stop still carries what keeps it going", async () => {
    const cmd = `${HOOK} block run the tests first`;
    const id = await session({ hooks: [{ on: "turn-end", command: cmd }] });
    const from = mark();
    const t = await turn(id, "~agyrun echo hi ~tick");
    await until(() => prompts(from).length > 0, "agy's prompt");
    const folder = lines(logs.calls).filter((c) => c.method === "session/new").at(-1)?.dirs?.find((/** @type {string} */ d) => d.startsWith(join(shim.dataDir, "agent-hooks")));
    assert.ok(folder, "its session holds Filament's folder");
    const door = readFileSync(addressFileOf(folder), "utf8").trim();
    const stranger = async (/** @type {string} */ event) => {
      const r = await fetch(`${door}/hooks/${event}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hookEventName: event, conversationId: "a-sub-agent-of-its-own", invocationNum: 0, executionNum: 0 }) });
      return r.json();
    };
    assert.deepEqual(await stranger("PreInvocation"), {});
    assert.deepEqual(await stranger("Stop"), {});
    writeFileSync(join(ticks, "agyrun"), "");
    assert.match(await t.said, /agyrun: ran echo hi.*stop:\[Filament turn-end hook/s);
  });

  // (fails before: yes — the review sa_fe020f30 and the probe's `hooks.stopAfterAskRefused`: agy runs no Stop where a
  // refusal at its own ask ends its turn, and a session given Filament's hooks folder was taken to have run it: the
  // person's turn-end hooks never ran)
  test("a turn agy ends at a call refused at its own ask, which runs no Stop, has the person's turn-end hooks by Filament's prompt after it", async () => {
    const ran = join(root, "turn-end-seen.jsonl");
    const cmd = `${HOOK} record "${ran}" block run the tests first`;
    const id = await session({ loop: { permissions: "ask" }, hooks: [{ on: "turn-end", command: cmd }] });
    const from = mark();
    const t = await turn(id, "~agymcp github_list_issues");
    const ask = await until(async () => (await runEvents(t.runId)).find((/** @type {any} */ e) => e.type === "ask") || null, "the card");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { permission: { chosen: ["deny"] } } } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.match(await t.said, /agymcp: refused at its ask/);
    assert.equal(hooksRan(from, "Stop").length, 1, "none as the refusal ended its turn: one, for Filament's prompt after it");
    assert.equal(lines(ran).length, 1, "the person's turn-end hook ran once");
    const sent = prompts(from);
    assert.equal(sent.length, 2, JSON.stringify(sent));
    assert.match(String(lines(logs.prompts).slice(from.prompts)[1]?.prompt), /\[Filament turn-end hook `[^`]+` → block, exit 0\]\nrun the tests first/);
  });

  // (fails before: yes — the review sa_fe020f30: whether agy's Stop came was the run's first prompt's to say, so a prompt
  // that took the turn over at that Stop and ended at a refusal of its own ask was taken to have run it: the person's
  // turn-end hooks never ran)
  test("a prompt that took agy's turn over at its Stop and ends at a call refused at its own ask has the person's turn-end hooks by Filament's prompt after it", async () => {
    const ran = join(root, "overtaken-turn-end-seen.jsonl");
    const cmd = `${HOOK} record "${ran}" block run the tests first`;
    const id = await session({ loop: { permissions: "ask" }, hooks: [{ on: "turn-end", command: cmd }] });
    const from = mark();
    const t = await turn(id, "~agyrun echo hi ~done");
    /** The run's `n`th card, answered `chosen`. @param {number} n @param {"allow" | "deny"} chosen */
    const card = async (n, chosen) => {
      const ask = await until(async () => (await runEvents(t.runId)).filter((/** @type {any} */ e) => e.type === "ask")[n] || null, `card ${n + 1}`);
      const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { permission: { chosen: [chosen] } } } });
      assert.equal(r.status, 200, await r.clone().text());
    };
    // Its command reads nothing it may not and writes nothing: Ask runs it unasked, so the one card is the MCP tool's.
    await until(() => hooksRan(from, "PreInvocation").length >= 2, "its hook before the model call after its command");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "veto", text: "~agymcp github_list_issues", from: "chat" } });
    assert.equal(r.status, 200, await r.clone().text());
    writeFileSync(join(ticks, "agydone"), "");
    await card(0, "deny");
    const said = await t.said;
    assert.match(said, /heard:\(objection, arrived after your reply\) ~agymcp github_list_issues.*agymcp: refused at its ask/s);
    assert.equal(hooksRan(from, "Stop").length, 2, "its first prompt's, none as the refusal ended the prompt that took it over, and Filament's prompt's after it");
    assert.equal(lines(ran).length, 1, "the person's turn-end hook ran once");
    assert.match(String(lines(logs.prompts).slice(from.prompts).at(-1)?.prompt), /\[Filament turn-end hook `[^`]+` → block, exit 0\]\nrun the tests first/);
  });
});

// Two chats that went on in one Antigravity session run it in one agy process (acp/bridge.js `#homeOf`), whose every
// hooks folder agy 1.5.22 runs at each of its events (the probe's `hooks.sessionsShareHooks`), each hook naming the
// session whose event it is (`hooks.callNamesItsSession`): each reaches the turn on that session (`#hookAt`), which
// answers the event once, at the first to come (`#agyAnswered`). The fake plays that agy under
// FAKE_ACP_AGY_SHARED_HOOKS.
describe("two chats in one Antigravity session: each call is judged once", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-agy-shared-hooks-"));
  const projDir = join(root, "project");
  const logs = { seen: join(root, "agy-seen.jsonl"), calls: join(root, "agy-calls.jsonl") };
  const UPSTREAMS = ["agycli", "agyheard", "agyleft", "agynew", "agysub", "agysubask", "agysubnested", "agysubdeep", "agysuborphan"];
  /** A file of the project's, by its whole path: a session resumed by its id works where its agent lists it. */
  const readme = join(projDir, "readme.txt");
  before(async () => {
    mkdirSync(projDir);
    writeFileSync(readme, "the readme");
    shim = await startApp({
      configure: (cfg) => {
        const agy = programNamed(root, "agy");
        // The sessions it lists to resume (the fake's `sess_old1`, `sess_old2`).
        const env = { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_AGY_HOOKS: "1", FAKE_ACP_AGY_SHARED_HOOKS: "1", FAKE_ACP_ALLOW_LOAD: "1", FAKE_ACP_SESSION_CAPS: "additionalDirectories,close,list,resume", FAKE_ACP_SEEN: logs.seen, FAKE_ACP_CALLS: logs.calls };
        // One upstream a test, so each test's chats share an agy process of their own, its folders theirs alone.
        cfg.upstreams = UPSTREAMS.map((id) => ({ id, name: "Antigravity", type: "acp", acp: { command: agy, args: [], env, cwdDefault: projDir, permissions: "allow-all", hints: false } }));
        cfg.routes = UPSTREAMS.map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /**
   * A harness session on Antigravity that goes on in its session `sess_old1` (`#id`), in Ask unless another mode is
   * named. @param {string} [mode] @param {string} [upstream]
   */
  const session = async (mode = "ask", upstream = "agycli") => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: `${upstream}/gemini-3.8-flash-high#sess_old1`, preset: "plain", settings: { loop: { permissions: mode } } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** A turn's record, once written. @param {string} runId @returns {Promise<any>} */
  const recordOf = (runId) =>
    until(async () => {
      const r = await shim.record(runId);
      return r?.acp?.run ? r : null;
    }, "the turn's record");
  /** agy's hooks before its calls since `from`, with what each answered. @param {number} from */
  const preTool = (from) => lines(logs.seen).slice(from).filter((l) => l.what === "agy hook" && l.event === "PreToolUse");
  /** A harness turn: its run's id, and its reply's text to come. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { runId: String(res.headers.get("x-filament-request-id")), said: res.text().then(replyOf) };
  };
  /** @param {string} runId */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;

  // (fails before: yes — each chat's hook before the call put a card up for it, so the person was asked twice)
  test("a command in a session two chats went on in meets both chats' hooks before it, and asks the person once", async () => {
    const one = await session();
    await (await turn(one, "hello")).said;
    const two = await session();
    const seenFrom = lines(logs.seen).length;
    const t = await turn(two, "~agyrun");
    // Every card the turn puts up is allowed as it comes, until its reply.
    /** @type {Set<string>} */
    const cards = new Set();
    let ended = false;
    const said = t.said.finally(() => (ended = true));
    while (!ended) {
      for (const ask of (await runEvents(t.runId)).filter((/** @type {any} */ e) => e.type === "ask" && !cards.has(e.id))) {
        cards.add(ask.id);
        const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { permission: { chosen: ["allow"] } } } });
        assert.equal(r.status, 200, await r.clone().text());
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.match(await said, /agyrun: ran rm -rf build/);
    const opened = lines(logs.calls).filter((c) => c.method === "session/resume" && c.sessionId === "sess_old1");
    assert.deepEqual([opened.length, new Set(opened.map((c) => c.pid)).size], [2, 1], "both chats in the one process that holds it");
    const hooked = lines(logs.seen).slice(seenFrom).filter((l) => l.what === "agy hook" && l.event === "PreToolUse");
    assert.equal(hooked.length, 2, "both chats' hooks before the call ran");
    assert.deepEqual(hooked.map((h) => JSON.parse(h.out)), [{ decision: "allow" }, { decision: "allow" }], "each answered as the first was");
    assert.equal(cards.size, 1, "one card");
  });

  // (fails before: yes — each chat's folder's hook of one model call and of the turn's end reached the turn, which
  // counted each twice and was asked twice what its model should read, and what keeps it going)
  test("a turn in a session two chats went on in hears each of its model calls and its end once, both chats' hooks run", async () => {
    const one = await session("ask", "agyheard");
    await (await turn(one, "hello")).said;
    const two = await session("ask", "agyheard");
    const seenFrom = lines(logs.seen).length;
    const t = await turn(two, "hello there");
    await t.said;
    const ran = (/** @type {string} */ event) => lines(logs.seen).slice(seenFrom).filter((l) => l.what === "agy hook" && l.event === event);
    assert.ok(ran("PreInvocation").length >= 2 && ran("Stop").length === 2, "both chats' folders ran at each");
    assert.deepEqual((await recordOf(t.runId)).acp?.hooks, { PreInvocation: ran("PreInvocation").length / 2, Stop: 1 }, "each event heard once");
  });

  // (fails before: yes — the review sa_42b9efba's: the chat that left still had its folder run there, whose hook reached
  // that chat's turn, ended, and agy's read was refused as a call Filament could not judge)
  test("a chat that goes on in another session leaves its hooks folder running in the one it shared: those hooks reach the turn on the session they name", async () => {
    const one = await session("auto", "agyleft");
    await (await turn(one, "hello")).said;
    const two = await session("auto", "agyleft");
    await (await turn(two, "hello there")).said;
    const set = await shim.api(`/api/sessions/${encodeURIComponent(one)}/settings`, { method: "PATCH", body: { patch: { model: { name: "agyleft/gemini-3.8-flash-high#sess_old2" } } } });
    assert.equal(set.status, 200, await set.clone().text());
    await (await turn(one, "on another")).said;
    const opened = lines(logs.calls).filter((c) => c.method === "session/resume");
    assert.notEqual(opened.findLast((c) => c.sessionId === "sess_old2")?.pid, opened.findLast((c) => c.sessionId === "sess_old1")?.pid, "the first chat went on in another process");
    const seenFrom = lines(logs.seen).length;
    assert.match(await (await turn(two, `~agyfile read ${readme}`)).said, /^agyfile: read .*readme\.txt: the readme$/);
    assert.deepEqual(preTool(seenFrom).map((h) => JSON.parse(h.out)), [{ decision: "allow" }, { decision: "allow" }], "both chats' folders ran before it, each allowed");
  });

  // (fails before: yes — the sub-agent's hooks named a conversation no chat holds, so each folder's own chat answered
  // them: the chat that went on elsewhere, idle, answered {}, which agy takes as a refusal, and the write was refused)
  test("a call of agy's own sub-agent is judged by the turn that launched it, through the folder of a chat that went on elsewhere too", async () => {
    const one = await session("auto", "agysub");
    await (await turn(one, "hello")).said;
    const two = await session("auto", "agysub");
    await (await turn(two, "hello there")).said;
    const set = await shim.api(`/api/sessions/${encodeURIComponent(one)}/settings`, { method: "PATCH", body: { patch: { model: { name: "agysub/gemini-3.8-flash-high#sess_old2" } } } });
    assert.equal(set.status, 200, await set.clone().text());
    await (await turn(one, "on another")).said;
    const seenFrom = lines(logs.seen).length;
    const t = await turn(two, `~agysub ${join(projDir, "sub-wrote.txt")} from the sub-agent`);
    assert.match(await t.said, /agysub: wrote .*sub-wrote\.txt/);
    assert.equal(readFileSync(join(projDir, "sub-wrote.txt"), "utf8"), "from the sub-agent");
    const subs = lines(logs.seen)
      .slice(seenFrom)
      .filter((l) => l.what === "agy hook" && /-sub\d+$/.test(String(l.sessionId)));
    assert.deepEqual(
      subs.filter((h) => h.event === "PreToolUse").map((h) => JSON.parse(h.out)),
      [{ decision: "allow" }, { decision: "allow" }],
      "both chats' folders ran before the sub-agent's write, each answered by the turn that launched it",
    );
    assert.deepEqual(
      subs.filter((h) => h.event !== "PreToolUse").map((h) => [h.event, JSON.parse(h.out)]),
      [
        ["PreInvocation", {}],
        ["PreInvocation", {}],
        ["Stop", {}],
        ["Stop", {}],
      ],
      "its model call carries nothing of the turn's, and its end keeps nothing going",
    );
    const own = lines(logs.seen)
      .slice(seenFrom)
      .filter((l) => l.what === "agy hook" && l.event === "PreInvocation" && !/-sub\d+$/.test(String(l.sessionId)));
    assert.equal((await recordOf(t.runId)).acp?.hooks?.PreInvocation, own.length / 2, "the turn heard its own model calls, not its sub-agent's");
  });

  // (fails before: yes — the hook judged the sub-agent's call by the id its hook names, and agy's ask names it after
  // the sub-agent's conversation, so the ask met the chat's rules and its switch again: a second card)
  test("a call of agy's own sub-agent in an Ask chat puts up one card, which its ask takes", async () => {
    const id = await session("ask", "agysubask");
    await (await turn(id, "hello")).said;
    const t = await turn(id, `~agysub ${join(projDir, "sub-asked.txt")} asked once`);
    // Every card the turn puts up is allowed as it comes, until its reply.
    /** @type {Set<string>} */
    const cards = new Set();
    let ended = false;
    const said = t.said.finally(() => (ended = true));
    while (!ended) {
      for (const ask of (await runEvents(t.runId)).filter((/** @type {any} */ e) => e.type === "ask" && !cards.has(e.id))) {
        cards.add(ask.id);
        const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { permission: { chosen: ["allow"] } } } });
        assert.equal(r.status, 200, await r.clone().text());
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.match(await said, /agysub: wrote .*sub-asked\.txt/);
    assert.equal(readFileSync(join(projDir, "sub-asked.txt"), "utf8"), "asked once");
    assert.equal(cards.size, 1, "one card");
  });

  /**
   * A turn of an Ask chat whose cards are each allowed as they come, until its reply: the reply and the cards.
   * @param {string} id @param {string} content
   */
  const allowing = async (id, content) => {
    const t = await turn(id, content);
    /** @type {Set<string>} */
    const cards = new Set();
    let ended = false;
    const said = t.said.finally(() => (ended = true));
    while (!ended) {
      for (const ask of (await runEvents(t.runId)).filter((/** @type {any} */ e) => e.type === "ask" && !cards.has(e.id))) {
        cards.add(ask.id);
        const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { permission: { chosen: ["allow"] } } } });
        assert.equal(r.status, 200, await r.clone().text());
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return { said: await said, cards };
  };

  // (fails before: yes — a sub-agent's hook whose root named its own sub-agent reached no chat's session, and was
  // refused as a call nobody judged)
  test("a call of a sub-agent that agy's own sub-agent launched is judged by the chat at the top, with one card", async () => {
    const id = await session("ask", "agysubnested");
    await (await turn(id, "hello")).said;
    const { said, cards } = await allowing(id, `~agysub ${join(projDir, "sub-nested.txt")} ~nested two down`);
    assert.match(said, /agysub: wrote .*sub-nested\.txt/);
    assert.equal(readFileSync(join(projDir, "sub-nested.txt"), "utf8"), "two down");
    assert.equal(cards.size, 1, "one card");
  });

  // (fails before: yes — the roots agy's sub-agents' hooks named were followed at most 16 deep: a call of a sub-agent
  // twenty levels down reached no chat's session, and was refused as a call nobody judged)
  test("a call of a sub-agent twenty levels below agy's own is judged by the chat at the top, with one card", async () => {
    const id = await session("ask", "agysubdeep");
    await (await turn(id, "hello")).said;
    const { said, cards } = await allowing(id, `~agysub ${join(projDir, "sub-deep.txt")} ~nested=20 far down`);
    assert.match(said, /agysub: wrote .*sub-deep\.txt/);
    assert.equal(readFileSync(join(projDir, "sub-deep.txt"), "utf8"), "far down");
    assert.equal(cards.size, 1, "one card");
  });

  // (fails before: yes — a sub-agent's hook whose root no chat here holds went to the folder's own chat, whose turn
  // judged it as its own call: a card for a call of another session's)
  test("a call of a sub-agent whose session no chat here holds is judged by no chat's turn: refused, no card", async () => {
    const id = await session("ask", "agysuborphan");
    await (await turn(id, "hello")).said;
    const { said, cards } = await allowing(id, `~agysub ${join(projDir, "sub-orphan.txt")} ~orphan nobody's`);
    assert.match(said, /agysub: refused: .*Filament could not judge this call/);
    assert.equal(existsSync(join(projDir, "sub-orphan.txt")), false, "not written");
    assert.equal(cards.size, 0, "no card");
  });

  // (fails before: yes — the chat let go of left its folder running there, posting to an address no conversation held,
  // and agy's read was refused as a call Filament could not judge)
  test("a chat let go of (`/new`) leaves no hook of its own in the session another chat goes on in", async () => {
    const one = await session("auto", "agynew");
    await (await turn(one, "hello")).said;
    const two = await session("auto", "agynew");
    await (await turn(two, "hello there")).said;
    await (await turn(one, "/new")).said;
    const seenFrom = lines(logs.seen).length;
    assert.match(await (await turn(two, `~agyfile read ${readme}`)).said, /^agyfile: read .*readme\.txt: the readme$/);
    assert.deepEqual(preTool(seenFrom).map((h) => JSON.parse(h.out)), [{ decision: "allow" }], "the other chat's folder alone ran before it");
  });
});

describe("Antigravity idle on an earlier-round backgrounded command wakes for reports, notes, and developer steers", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let subUp;
  /** @type {{ release: (() => void) | null }} */
  const subGate = { release: null };
  const releaseSub = () => subGate.release?.();
  let subStarted = false;
  const root = mkdtempSync(join(tmpdir(), "filament-agy-bg-idle-"));
  const projDir = join(root, "project");
  const logs = { prompts: join(root, "agy-bg-prompts.jsonl"), seen: join(root, "agy-bg-seen.jsonl"), calls: join(root, "agy-bg-calls.jsonl") };
  /** Resolves `p` within `scaledMs(ms)`, clearing its timer cleanly on settle. @template T @param {Promise<T>} p @param {number} ms @param {string} label */
  const within = (p, ms, label) => {
    /** @type {ReturnType<typeof setTimeout>} */
    let timer;
    return Promise.race([
      p,
      new Promise((_, rej) => (timer = setTimeout(() => rej(new Error(`timed out after ${scaledMs(ms)} ms waiting for ${label}`)), scaledMs(ms)))),
    ]).finally(() => clearTimeout(timer));
  };
  before(async () => {
    mkdirSync(projDir);
    subUp = await fakeUpstream(async () => {
      subStarted = true;
      await new Promise((r) => (subGate.release = () => r(undefined)));
      return anthropicReply("Reviewer found zero blockers.");
    });
    shim = await startApp({
      memory: true,
      overrides: { bgTaskIdleMs: 450 },
      configure: (cfg) => {
        const agy = programNamed(root, "agy");
        const env = { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_AGY_HOOKS: "1", FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SESSION_CAPS: "additionalDirectories,close,list,resume", FAKE_ACP_LOG: logs.prompts, FAKE_ACP_SEEN: logs.seen, FAKE_ACP_CALLS: logs.calls };
        cfg.upstreams = [
          { id: "agycli", name: "Antigravity", type: "acp", acp: { command: agy, args: [], env, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "sub", name: "Sub", type: "anthropic", baseUrl: subUp.url, apiKey: "test-key", models: ["claude-sub"] },
        ];
        cfg.routes = [
          { match: "agycli/*", upstream: "agycli", upstreamModel: "{1}", enabled: true },
          { match: "sub/*", upstream: "sub", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  });
  after(async () => {
    subGate.release?.();
    await shim.stop();
    await subUp.close();
    await removeDirs(root);
  });

  const session = async () => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "agycli/gemini-3.8-flash-high", preset: "plain", settings: { loop: { permissions: "auto" } } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { runId: String(res.headers.get("x-filament-request-id")), said: res.text().then(replyOf) };
  };
  /** @param {string} runId */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** The notes on a turn's record, once written. @param {string} runId @returns {Promise<string[]>} */
  const notesOf = async (runId) => {
    const rec = await until(async () => {
      const r = await shim.record(runId);
      return r?.acp?.run ? r : null;
    }, "the turn's record");
    return [...(rec.changes || []), ...(rec.priorChanges || [])].map(String);
  };
  /** @param {string} id */
  const transcript = async (id) => (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json();
  /** The chat once it holds `n` finished turns and none runs. @param {string} id @param {number} n */
  const settled = (id, n) =>
    until(async () => {
      const t = await transcript(id);
      return t.turns.length >= n && t.turns.every((/** @type {any} */ x) => x.final) && !t.live ? t : null;
    }, `${n} finished turns`, { timeoutMs: 30_000 });
  /** The words of a turn's final. @param {any} t */
  const finalSaid = (t) => (t.final?.content || []).filter((/** @type {any} */ b) => b.type === "text").map((/** @type {any} */ b) => b.text).join("");

  // (fails before: yes — the chat's turn stood under Working while the command ran, forever for a command that never ends
  // (thread "Review last commit work" of 12-07: an `rg` waiting on the input agy keeps open), where Claude Code's turn ends
  // with its answer and its background command runs on)
  test("a chat's turn ends with Antigravity's answer while its background command runs on, and the next message takes its held prompt over", async () => {
    const id = await session();
    const t = await turn(id, "~agybg");
    assert.match(await within(t.said, 5000, "the turn's end with its answer"), /waiting silently/);
    const states = (await runEvents(t.runId)).filter((/** @type {any} */ e) => e.type === "turn-state").map((/** @type {any} */ e) => e.to);
    assert.equal(states.includes("waiting"), false, `never shown waiting on its own command: ${JSON.stringify(states)}`);
    assert.equal(states.at(-1), "done", JSON.stringify(states));
    assert.ok((await notesOf(t.runId)).some((n) => /ended with its answer while Antigravity's background command “rg foo src\/” runs on in its session/.test(n)), "the record says what runs on");
    const seenFrom = lines(logs.seen).length;
    const next = await turn(id, "carry on");
    assert.match(await within(next.said, 5000, "the next message"), /heard:carry on/);
    const sent = lines(logs.seen).slice(seenFrom).filter((l) => l.what === "prompt");
    assert.deepEqual(sent.map((l) => l.running), [true], "the next message went into the same session, taking the held prompt over");
  });

  // (fails before: yes — the command's end and what agy's model said of it were no turn's: the bridge held between turns
  // only what Claude's raw messages mark, so agy's words were let go of)
  test("what Antigravity says as its background command ends, its turn let go of, comes as a turn of its own that names the command", async () => {
    const id = await session();
    const t = await turn(id, "~agybg ~bgend 1500");
    assert.match(await within(t.said, 5000, "the turn's end with its answer"), /waiting silently/);
    const tr = await settled(id, 2);
    const own = tr.turns[1];
    assert.deepEqual(own.own, { agent: "Antigravity", tasks: [{ id: "call_bg1", status: "completed", summary: "rg foo src/" }] });
    assert.match(finalSaid(own), /bg done: rg foo src\//);
    assert.equal(tr.turns.length, 2, "one turn for the command's end");
  });

  // (fails before: yes — agy's words with no prompt open were let go of: the chat's next prompt had taken the held one
  // over, the command still running, and it ended after that turn)
  test("a background command that ends after the next message took its turn over is shown with the chat's next turn", async () => {
    const id = await session();
    const t = await turn(id, "~agybg ~bgend 1500");
    await within(t.said, 5000, "the turn's end with its answer");
    const two = await turn(id, "meanwhile");
    assert.match(await within(two.said, 5000, "the message that took the held prompt over"), /heard:meanwhile/);
    await new Promise((r) => setTimeout(r, 2000));
    assert.equal((await transcript(id)).turns.length, 2, "no turn of its own: no prompt of its is open to end one");
    const three = await turn(id, "and now");
    assert.match(await within(three.said, 5000, "the chat's next turn"), /bg done: rg foo src\/.*and now/s);
  });

  /** The record of the chat's second turn, once it ended. @param {string} id */
  const ownRecord = (id) =>
    until(async () => {
      const tr = await transcript(id);
      const rid = tr.live ? null : tr.turns[1]?.requestIds?.at(-1);
      const rec = rid ? await shim.record(rid) : null;
      return rec?.acp?.run ? rec : null;
    }, "the turn of its own's record", { timeoutMs: 30_000 });

  // (fails before: yes — the review of 12-07: a failure of the held prompt read as its answer, and the turn of its own
  // ended done, the agent's words of what failed lost)
  test("Antigravity's held prompt failing after its command ended fails the turn of its own, in its words", async () => {
    const id = await session();
    const t = await turn(id, "~agybg ~bgend 1500 ~bgfail");
    await within(t.said, 5000, "the turn's end with its answer");
    const rec = await ownRecord(id);
    assert.equal(rec.status, "error", JSON.stringify([rec.status, rec.error]));
    assert.match(String(rec.error), /quota/i);
  });

  // (fails before: yes — the review of 12-07: the turn of its own read agy's session as Claude's, whose calls wait for
  // the raw messages agy never sends: a call agy made there was drawn only as it ended, never as it started)
  test("a call Antigravity makes in the turn of its own is shown as it starts", async () => {
    const id = await session();
    const t = await turn(id, "~agybg ~bgend 1500 ~bgcall");
    await within(t.said, 5000, "the turn's end with its answer");
    const tr = await settled(id, 2);
    const evs = await runEvents(tr.turns[1].requestIds.at(-1));
    const of = (/** @type {string} */ type) => evs.find((/** @type {any} */ e) => e.type === type && /notes\.txt|call_wake1/.test(JSON.stringify(e)));
    const [start, end] = [of("tool-start"), of("tool-end")];
    assert.ok(start && end, JSON.stringify(evs.map((/** @type {any} */ e) => e.type)));
    assert.ok(end.ts - start.ts >= 300, `drawn as it started, 400 ms before its end: ${end.ts - start.ts} ms`);
  });

  // (fails before: yes — the review of 12-07: what agy said the held prompt spent came as the next message took it
  // over, and no turn booked it)
  test("what Antigravity says a prompt it held spent is booked with the chat's next turn", async () => {
    const id = await session();
    const t = await turn(id, "~agybg");
    await within(t.said, 5000, "the turn's end with its answer");
    const next = await turn(id, "carry on");
    await within(next.said, 5000, "the next message");
    assert.ok(
      (await notesOf(next.runId)).some((n) => /said a prompt spent as it ended, past the turn that let it go with its own background commands running/.test(n)),
      "the next turn booked it, and said so",
    );
  });

  // (fails before: yes — the review of 12-07: an agent's own command waits queued for the turn's end, and was counted as
  // words on their way to it: the turn never let go, and stood waiting on the command for good)
  test("an agent's own command typed while Antigravity's turn runs waits for its end, and the turn still ends with its answer", async () => {
    const id = await session();
    const t = await turn(id, "~agybg");
    await until(async () => (await runEvents(t.runId)).some((/** @type {any} */ e) => e.type === "held" && Number(e.tokens) === 15000) || null, "its model call's end");
    const s = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "note", text: "/review", from: "chat" } });
    assert.equal(s.status, 200, await s.clone().text());
    assert.match(await within(t.said, 5000, "the turn's end with its answer"), /waiting silently/);
  });

  // (fails before: yes — the review of 12-07: the turn of its own was asked while the chat's turn still waited on its
  // sub-agent; once that turn was stopped the held prompt had ended, and the ask again found no chat: agy's words were
  // lost, and the chat stood under Working)
  test("what Antigravity says as its command ends while the chat's turn waits on its sub-agent comes as a turn of its own once that turn ends", async () => {
    subStarted = false;
    subGate.release = null;
    const id = await session();
    const call = JSON.stringify({ description: "Slow review", prompt: "Inspect changes.", subagent_type: "reviewer", model: "sub/claude-sub", run_in_background: true });
    const t = await turn(id, `~agybg ~bgend 2000 ~call agent ${call}`);
    try {
      await until(() => (subStarted ? true : null), "the sub-agent to start");
      await until(async () => (await runEvents(t.runId)).find((/** @type {any} */ e) => e.type === "turn-state" && e.to === "waiting") || null, "the turn waiting on its sub-agent", { timeoutMs: 4000 });
      // The command ends and agy says its words while the chat's turn still runs.
      await new Promise((r) => setTimeout(r, scaledMs(2500)));
      const stop = await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
      assert.equal(stop.status, 200, await stop.clone().text());
      await within(t.said, 5000, "the stopped turn");
      const tr = await until(async () => {
        const x = await transcript(id);
        return x.turns[1]?.own && x.turns[1].final && !x.live ? x : null;
      }, "the turn of its own", { timeoutMs: 15_000 });
      assert.match(finalSaid(tr.turns[1]), /bg done: rg foo src\//);
    } finally {
      releaseSub();
    }
  });

  // (fails before: yes — Antigravity stayed in planning forever while waiting on its earlier backgrounded command, and
  // the Reviewer's completion parked in hookWords waiting for a PreInvocation/Stop hook that never fired)
  test("a sub-agent finishing after Antigravity goes idle on an earlier-round backgrounded command wakes it via takeOver, the turn waiting on its sub-agent, not the command", async () => {
    subStarted = false;
    subGate.release = null;
    const id = await session();
    const call = JSON.stringify({ description: "Strict review", prompt: "Inspect changes.", subagent_type: "reviewer", model: "sub/claude-sub", run_in_background: true });
    const t = await turn(id, `~agybg ~call agent ${call}`);
    await until(() => (subStarted ? true : null), "the sub-agent to start");
    // The command holds the turn no more: its prompt is let go of with the answer, and the turn waits for what it owes —
    // its sub-agent's report — as after any answer.
    const waiting = await until(async () => (await runEvents(t.runId)).find((/** @type {any} */ e) => e.type === "turn-state" && e.to === "waiting") || null, "the turn to report waiting on its sub-agent", { timeoutMs: 4000 });
    assert.match(String(waiting.why), /its sub-agent “Strict review” to report/);
    releaseSub();
    const said = await within(t.said, 5000, "sub-agent wake");
    assert.match(said, /heard:.*Strict review/s);
    const states = (await runEvents(t.runId)).filter((/** @type {any} */ e) => e.type === "turn-state").map((/** @type {any} */ e) => e.to);
    const wIdx = states.indexOf("waiting");
    assert.ok(wIdx >= 0 && states.slice(wIdx + 1).includes("planning"), `leaves waiting back to planning: ${JSON.stringify(states)}`);
    assert.equal(states.at(-1), "done", JSON.stringify(states));
  });

  // (fails before: yes — a sub-agent report arriving before bgTaskIdleMs parked inside hookWords and stayed wedged even
  // after the idle timer fired)
  test("a sub-agent report arriving before bgTaskIdleMs is unparked once the idle timer fires and delivered once", async () => {
    subStarted = false;
    subGate.release = null;
    const id = await session();
    const seenFrom = lines(logs.seen).length;
    const call = JSON.stringify({ description: "Quick review", prompt: "Check it.", subagent_type: "reviewer", model: "sub/claude-sub", run_in_background: true });
    const t = await turn(id, `~agybg ~call agent ${call}`);
    await until(() => (subStarted ? true : null), "the sub-agent to start");
    // Wait until the silent model call emits its held usage_update (before the 450 ms idle timer fires), then finish the sub-agent immediately.
    await until(async () => (await runEvents(t.runId)).some((/** @type {any} */ e) => e.type === "held" && Number(e.tokens) === 15000) || null, "silent round usage_update");
    assert.equal((await runEvents(t.runId)).some((/** @type {any} */ e) => e.type === "turn-state" && e.to === "waiting"), false, "not waiting yet when sub-agent finishes");
    releaseSub();
    await until(async () => (await runEvents(t.runId)).some((/** @type {any} */ e) => e.type === "subagent-end") || null, "subagent-end before waiting");
    const said = await within(t.said, 5000, "unparked sub-agent wake");
    assert.match(said, /heard:.*Quick review/s);
    const evs = await runEvents(t.runId);
    const endIdx = evs.findIndex((/** @type {any} */ e) => e.type === "subagent-end");
    const waitIdx = evs.findIndex((/** @type {any} */ e) => e.type === "turn-state" && e.to === "waiting");
    assert.ok(endIdx >= 0 && waitIdx > endIdx, `sub-agent finished before waiting fired (end=${endIdx}, wait=${waitIdx})`);
    const takeOvers = lines(logs.seen).slice(seenFrom).filter((l) => l.what === "prompt" && l.running);
    assert.equal(takeOvers.length, 1, `delivered exactly once: ${JSON.stringify(takeOvers)}`);
  });

  // (fails before: yes — a developer steer sent while Antigravity sat idle waited forever in C34 holds(); a Filament
  // note parked in hookWords also wedged forever, and when sent as a prompt it must carry FILAMENT_HEAD)
  test("developer steers and Filament notes sent before or after bgTaskIdleMs wake Antigravity, with Filament notes framed under FILAMENT_HEAD", async () => {
    // Case A: nothing on its way as it goes idle: the turn ends with its answer, and the developer's words are the
    // chat's next message, which takes the held prompt over.
    const idA = await session();
    const tA = await turn(idA, "~agybg");
    await within(tA.said, 5000, "turn A's end with its answer");
    const tA2 = await turn(idA, "why are u stuck");
    assert.match(await within(tA2.said, 5000, "the next message"), /heard:why are u stuck/);

    // Case B: developer steer sent BEFORE bgTaskIdleMs (held in C34 holds) is released once idle timer fires.
    const idB = await session();
    const tB = await turn(idB, "~agybg");
    await until(async () => (await runEvents(tB.runId)).some((/** @type {any} */ e) => e.type === "held" && Number(e.tokens) === 15000) || null, "turn B usage_update");
    const sB = await shim.api(`/api/runs/${encodeURIComponent(tB.runId)}/steer`, { method: "POST", body: { kind: "note", text: "still there?", from: "chat" } });
    assert.equal(sB.status, 200, await sB.clone().text());
    assert.equal((await runEvents(tB.runId)).some((/** @type {any} */ e) => e.type === "turn-state" && e.to === "waiting"), false, "steer queued before waiting fired");
    const saidB = await within(tB.said, 5000, "developer steer before waiting");
    assert.match(saidB, /heard:still there\?/);

    // Case C: FILAMENT note sent BEFORE bgTaskIdleMs (parked in hookWords inside deliver) is unparked once idle timer fires and wrapped under FILAMENT_HEAD.
    const idC = await session();
    const tC = await turn(idC, "~agybg");
    await until(async () => (await runEvents(tC.runId)).some((/** @type {any} */ e) => e.type === "held" && Number(e.tokens) === 15000) || null, "turn C usage_update");
    const sC = await shim.api(`/api/runs/${encodeURIComponent(tC.runId)}/steer`, { method: "POST", body: { kind: "note", text: "filament ping", from: "filament" } });
    assert.equal(sC.status, 200, await sC.clone().text());
    assert.equal((await runEvents(tC.runId)).some((/** @type {any} */ e) => e.type === "turn-state" && e.to === "waiting"), false, "Filament note parked before waiting fired");
    const saidC = await within(tC.said, 5000, "FILAMENT note before waiting");
    assert.ok(saidC.includes(FILAMENT_HEAD) && saidC.includes("filament ping"), `framed as Filament's, never bare user words: ${saidC}`);
  });

  // (fails before: yes — trailing text after usage_update cleared the timer without re-arming, and a second idle wait
  // after a wake or a refused takeover left the turn wedged)
  test("trailing text after usage, a second idle wait after a wake, and a refused takeover all keep the idle wake working", async () => {
    // Trailing text after usage_update re-arms cleanly: the turn ends with all it said.
    const idT = await session();
    const tT = await turn(idT, "~agybg ~aftertext 80");
    assert.match(await within(tT.said, 5000, "the turn's end after trailing text"), /waiting silently.*still waiting/s);

    // Second idle wait after a wake (`~again`): the developer's words, sent before it went idle, wake it there; idle
    // again with nothing on its way, the turn ends with its answer.
    const id2 = await session();
    const t2 = await turn(id2, "~agybg");
    await until(async () => (await runEvents(t2.runId)).some((/** @type {any} */ e) => e.type === "held" && Number(e.tokens) === 15000) || null, "the silent round's usage_update");
    await shim.api(`/api/runs/${encodeURIComponent(t2.runId)}/steer`, { method: "POST", body: { kind: "note", text: "first ~again", from: "chat" } });
    const said2 = await within(t2.said, 5000, "the turn's end after its second idle wait");
    assert.match(said2, /heard:first ~again/);
    const states2 = (await runEvents(t2.runId)).filter((/** @type {any} */ e) => e.type === "turn-state").map((/** @type {any} */ e) => e.to);
    assert.equal(states2.at(-1), "done", JSON.stringify(states2));

    // Refused takeover (`~agyrefuse`) does not clear waiting or bgWait: a sub-agent report finishing after still wakes it.
    // The words go before it goes idle, so it waits for them there and takes them over its held prompt; sent once the
    // turn let go of that prompt, they would be its next prompt of their own.
    subStarted = false;
    subGate.release = null;
    const idR = await session();
    const call = JSON.stringify({ description: "After refusal", prompt: "Inspect.", subagent_type: "reviewer", model: "sub/claude-sub", run_in_background: true });
    const tR = await turn(idR, `~agybg ~call agent ${call}`);
    await until(() => (subStarted ? true : null), "sub-agent for refusal test");
    await until(async () => (await runEvents(tR.runId)).some((/** @type {any} */ e) => e.type === "held" && Number(e.tokens) === 15000) || null, "the silent round's usage_update");
    await shim.api(`/api/runs/${encodeURIComponent(tR.runId)}/steer`, { method: "POST", body: { kind: "note", text: "~agyrefuse", from: "chat" } });
    await until(() => lines(logs.calls).some((c) => c.method === "agy refused") || null, "agy refusal logged");
    const statesBefore = (await runEvents(tR.runId)).filter((/** @type {any} */ e) => e.type === "turn-state").map((/** @type {any} */ e) => e.to);
    assert.equal(statesBefore.at(-1), "waiting", `stays waiting after refused takeover: ${JSON.stringify(statesBefore)}`);
    releaseSub();
    assert.match(await within(tR.said, 5000, "sub-agent wake after refused takeover"), /heard:.*After refusal/s);
  });

  // (fails before: no — guards against false positives during long tool-argument generation after text before usage_update)
  test("long tool-argument generation after text before usage_update never falsely triggers waiting", async () => {
    const id = await session();
    const t = await turn(id, "~agybg ~slowgen 650");
    const said = await within(t.said, 5000, "slowgen reply");
    assert.match(said, /slowgen: done/);
    const waits = (await runEvents(t.runId)).filter((/** @type {any} */ e) => e.type === "turn-state" && e.to === "waiting");
    assert.deepEqual(waits, [], `must not mark waiting mid-generation: ${JSON.stringify(waits)}`);
  });
});

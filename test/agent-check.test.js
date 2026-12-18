// @ts-check
// u3: a version of a coding agent's program checked offline before Filament moves to it (src/adapters/agents/vet):
// the program in a room of its own, its model a stand-in on this machine, through what Filament relies on — its
// handshake and version, a session with an MCP server over HTTP and its modes, a turn that calls the server's tool and
// a command of its own asked about first, its words and its end, Claude's adapter's idle session left uncompacted at
// Filament's setting, then a turn stopped. A fixture program
// (fake-model-agent.mjs) does each thing wrong in turn, and the check names the step.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { removeDirs, until } from "./helpers/wait.js";
import { CHECKED, STEP_WORDS, checkProgram } from "../src/adapters/agents/vet/check.js";
import { pinLacks } from "../src/adapters/agents/vet/codex-schema.js";
import { CODEX_SCHEMA } from "../src/adapters/agents/codex/schema-pin.js";
import { HELD, anthropicStandIn, geminiStandIn, responsesStandIn, stubMcpServer } from "../src/adapters/agents/vet/stand-ins.js";
import { NODE } from "./helpers/runtime.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/fake-model-agent.mjs", import.meta.url));

/**
 * The fixture program checked as one of `id`'s, doing `what` wrong.
 * @param {string} [what] @param {{ id?: string, version?: string, says?: string, signal?: AbortSignal }} [o]
 */
const checked = (what = "", { id = "claude-code", version = "1.0.0", says = version, signal } = {}) =>
  checkProgram({ id, command: NODE, args: [FIXTURE, "--version", says, ...(what ? ["--break", what] : [])], version, signal, timeoutMs: 60_000 });

/** The check's rooms in the system's temporary folder. */
const rooms = () => readdirSync(tmpdir()).filter((n) => n.startsWith("filament-check-"));

/** Whether a process of this id still runs. @param {number} pid */
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("a program's offline check", () => {
  test("a program that does what Filament relies on passes, on Anthropic's API and on Gemini's, and leaves no room behind", async () => {
    // (fails before: yes — Filament had no check of a program's version: an update was the person's Update, unchecked)
    const before = new Set(rooms());
    const claude = await checked();
    assert.equal(claude.ok, true, JSON.stringify(claude));
    assert.equal(claude.version, "1.0.0");
    const agy = await checked("", { id: "antigravity-acp", version: "2.0.0" });
    assert.equal(agy.ok, true, JSON.stringify(agy));
    assert.deepEqual(rooms().filter((n) => !before.has(n)), []);
  });

  /** @type {[string, import("../src/adapters/agents/vet/check.js").CheckStep, RegExp][]} */
  const BREAKS = [
    ["version", "start", /says it is 0\.0\.1, not 1\.0\.0/],
    ["protocol", "start", /ACP's version 2, not 1/],
    ["load", "start", /loadSession/],
    ["modes", "session", /no mode in which it asks before it acts/],
    ["plan", "session", /no plan mode/],
    ["unlisted", "mcp", /offered no tool of an MCP server/],
    ["uncalled", "mcp", /never reached the server/],
    ["unhanded", "mcp", /answer never reached its model/],
    ["unasked", "shell", /without asking first, in its mode default/],
    ["unrun", "shell", /did not run/],
    ["quiet", "end", /last words never reached Filament/],
    ["ending", "end", /ended "max_tokens", not end_turn/],
    ["idles", "idle", /compacted the idle session by itself, though Filament opened it with idleCompaction off/],
    ["uncancelled", "cancel", /ended "end_turn", not cancelled/],
    ["dies", "cancel", /exited|ended/],
  ];
  for (const [what, step, why] of BREAKS)
    test(`a program that breaks at ${what} fails at the step ${step}, said in words`, async () => {
      // (fails before: yes — as above)
      const r = await checked(what);
      assert.equal(r.ok, false);
      if (r.ok) return;
      assert.equal(r.step, step, r.why);
      assert.match(r.why, why);
      assert.ok(STEP_WORDS[r.step]);
    });

  test("Claude's adapter's idle step: taken from the version Filament hands the setting from; one whose other session is never compacted fails there", async () => {
    // (fails before: yes — no idle step: a version that compacted an idle chat by itself passed, and Filament held Claude's adapter below 0.101.0)
    const older = await checked("idles", { version: "0.105.0" });
    assert.equal(older.ok, true, `before 0.106.0 Filament hands no setting, so the step isn't taken: ${JSON.stringify(older)}`);
    // The check's own time runs out first here, as the step waits a minute for the other session's compaction.
    const unseen = await checkProgram({ id: "claude-code", command: NODE, args: [FIXTURE, "--version", "1.0.0", "--break", "unidle"], version: "1.0.0", timeoutMs: 12_000 });
    assert.equal(unseen.ok, false);
    if (!unseen.ok) assert.deepEqual([unseen.step, unseen.slow], ["idle", true], unseen.why);
  });

  test("Antigravity's way names a step too: its model's call of a server's tool that never reached it", async () => {
    // (fails before: yes — as above)
    const r = await checked("uncalled", { id: "antigravity-acp" });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.step, "mcp");
  });

  test("a version it says that differs only by a leading v is the same version", async () => {
    // (fails before: yes — as above)
    const r = await checked("", { version: "1.2.3", says: "v1.2.3" });
    assert.equal(r.ok, true, JSON.stringify(r));
  });

  test("a stop ends the check with no verdict, its program and room gone", async () => {
    // (fails before: yes — as above)
    const before = new Set(rooms());
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("Filament stops")), 300);
    const silent = checkProgram({ id: "claude-code", command: NODE, args: ["-e", "setTimeout(() => {}, 60000)"], version: "1.0.0", signal: stop.signal });
    await assert.rejects(silent, /Filament stops/);
    assert.deepEqual(rooms().filter((n) => !before.has(n)), []);
  });

  test("a program that never answers fails at its start once the check's time runs out", async () => {
    // (fails before: yes — as above)
    const r = await checkProgram({ id: "claude-code", command: NODE, args: ["-e", "setTimeout(() => {}, 60000)"], version: "1.0.0", timeoutMs: 1500 });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.step, "start");
      assert.match(r.why, /longer than 1\.5 s/);
    }
  });

  test("a program that never ends writing out its protocol is ended with what it started once the check's time runs out", async () => {
    // (fails before: yes — its run was ended alone, as execFile ends one: what it had started, as a program run through
    // cmd.exe or an npm shim's node starts the one that writes, ran on)
    const dir = mkdtempSync(join(tmpdir(), "filament-codex-stand-in-"));
    const pidFile = join(dir, "started.pid");
    const program = join(dir, "codex.mjs");
    // Codex's app-server as far as its handshake; asked to write out its protocol, it starts a program and never ends.
    writeFileSync(
      program,
      `import { spawn } from "node:child_process";\nimport { writeFileSync } from "node:fs";\nimport { createInterface } from "node:readline";\nif (process.argv.includes("generate-json-schema")) {\n  const kid = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", detached: true, windowsHide: true });\n  writeFileSync(process.argv[2], String(kid.pid));\n  setInterval(() => {}, 1000);\n} else {\n  createInterface({ input: process.stdin }).on("line", (l) => {\n    const m = JSON.parse(l);\n    if (m.method === "initialize") process.stdout.write(JSON.stringify({ id: m.id, result: { userAgent: "codex_check/1.0.0 (stand-in)" } }) + "\\n");\n  });\n}\n`,
    );
    let pid = 0;
    try {
      const r = await checkProgram({ id: "codex", command: NODE, args: [program, pidFile], version: "1.0.0", timeoutMs: 10_000 });
      assert.equal(r.ok, false);
      if (!r.ok) assert.deepEqual([r.step, r.slow], ["protocol", true], r.why);
      pid = Number(readFileSync(pidFile, "utf8"));
      await until(() => !alive(pid), "the program it started to end", { timeoutMs: 20_000 });
    } finally {
      if (pid && alive(pid)) process.kill(pid);
      await removeDirs(dir);
    }
  });

  test("only the agents whose model a stand-in plays are checked", async () => {
    // (fails before: yes — as above)
    assert.deepEqual(Object.keys(CHECKED).sort(), ["antigravity-acp", "claude-code", "codex"]);
    await assert.rejects(checkProgram({ id: "cursor", command: "agent", version: "1" }), /checks no program of cursor/);
  });
});

describe("Codex's protocol against the one Filament speaks", () => {
  test("a newer Codex that keeps every name lacks nothing; one that drops a method or a field Filament sends is named", () => {
    // (fails before: yes — the pin was only read by Codex's profile, never compared with another Codex's)
    const same = structuredClone(CODEX_SCHEMA);
    assert.deepEqual(pinLacks(CODEX_SCHEMA, { ...same, requests: [...same.requests, "thread/new-thing"] }), []);
    const dropped = { ...same, requests: same.requests.filter((m) => m !== "turn/steer"), turnStart: same.turnStart.filter((f) => f !== "input") };
    assert.deepEqual(pinLacks(CODEX_SCHEMA, dropped), ["requests: turn/steer", "turnStart: input"]);
  });
});

describe("the stand-ins", () => {
  test("Anthropic's streams a tool call and holds a reply until the caller gives it up", async () => {
    // (fails before: yes — the stand-ins lived only in the parity probe)
    const s = await anthropicStandIn((_, n) => (n === 1 ? [{ type: "tool_use", name: "Bash", input: { command: "ls" } }] : HELD));
    try {
      const post = (/** @type {AbortSignal} */ signal) => fetch(`${s.base}/v1/messages`, { method: "POST", body: JSON.stringify({ stream: true, tools: [{ name: "Read" }] }), signal });
      const text = await (await post(AbortSignal.timeout(5000))).text();
      assert.match(text, /"type":"tool_use".*"name":"Bash"/);
      assert.match(text, /"stop_reason":"tool_use"/);
      const gaveUp = new AbortController();
      const held = post(gaveUp.signal);
      await new Promise((r) => setTimeout(r, 100));
      gaveUp.abort();
      await assert.rejects(held);
      assert.equal(s.requests.length, 2);
      const side = await (await fetch(`${s.base}/v1/messages`, { method: "POST", body: JSON.stringify({ tools: [] }) })).json();
      assert.equal(side.content[0].text, "ok");
      assert.equal(s.side.length, 1);
    } finally {
      s.close();
    }
  });

  test("Gemini's and Responses' answer a turn's request with the script's parts and any other with ok", async () => {
    // (fails before: yes — as above)
    const g = await geminiStandIn(() => [{ functionCall: { name: "run_command", args: {} } }]);
    const r = await responsesStandIn(() => [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "hi" }] }]);
    try {
      const turn = await (await fetch(`${g.base}/v1beta/models/m:generateContent`, { method: "POST", body: JSON.stringify({ tools: [{ functionDeclarations: [{ name: "run_command" }] }] }) })).json();
      assert.equal(turn.candidates[0].content.parts[0].functionCall.name, "run_command");
      const title = await (await fetch(`${g.base}/v1beta/models/m:generateContent`, { method: "POST", body: "{}" })).json();
      assert.equal(title.candidates[0].content.parts[0].text, "ok");
      const sse = await (await fetch(`${r.base}/responses`, { method: "POST", body: JSON.stringify({ tools: [{ type: "function", name: "exec_command" }] }) })).text();
      assert.match(sse, /response\.output_item\.done.*"text":"hi"/s);
      assert.equal(r.requests.length, 1);
    } finally {
      g.close();
      r.close();
    }
  });

  test("a request whose character is split between two pieces of its body is read whole", async () => {
    // (fails before: yes — each piece was made a string apart, and the character split between them came through as two
    // replacement characters)
    const m = await stubMcpServer([{ name: "check_echo", description: "", inputSchema: { type: "object" } }], (_, a) => `echo ${a.note}`);
    try {
      const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "check_echo", arguments: { note: "日本" } } }));
      const cut = body.indexOf(Buffer.from("日")) + 1;
      await new Promise((done, fail) => {
        const req = request(m.url, { method: "POST", headers: { "content-type": "application/json", "content-length": body.length } }, (res) => {
          res.resume();
          res.on("end", done);
        });
        req.on("error", fail);
        req.write(body.subarray(0, cut));
        setTimeout(() => req.end(body.subarray(cut)), 100);
      });
      assert.deepEqual(m.calls, [{ name: "check_echo", args: { note: "日本" } }]);
    } finally {
      m.close();
    }
  });

  test("the MCP server answers its handshake, its tools and their calls, and keeps each call", async () => {
    // (fails before: yes — as above)
    const m = await stubMcpServer([{ name: "check_echo", description: "", inputSchema: { type: "object" } }], (_, a) => `echo ${a.note}`);
    try {
      const rpc = async (/** @type {string} */ method, /** @type {any} */ params) => (await (await fetch(m.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;
      assert.equal((await rpc("initialize", { protocolVersion: "2025-03-26" })).protocolVersion, "2025-03-26");
      assert.equal((await rpc("tools/list", {})).tools[0].name, "check_echo");
      assert.equal((await rpc("tools/call", { name: "check_echo", arguments: { note: "n" } })).content[0].text, "echo n");
      assert.deepEqual(m.calls, [{ name: "check_echo", args: { note: "n" } }]);
      assert.equal((await fetch(m.url)).status, 405);
    } finally {
      m.close();
    }
  });
});

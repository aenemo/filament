// @ts-check
// The command line that drives a running Filament (the owner's of 11-05: "a full Filament CLI that drives and controls
// Filament... setup, connecting API keys, helping noob users"): where it finds Filament, how it reads a command line, a
// stream and a refusal, and what each exit code says.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LISTENING_FILE, START_LOCK, STARTED_ALREADY, listeningUrl, processMade, readListening, removeListening, takeStartLock, writeListening } from "../src/cli/listening.js";
import { CliError, EXIT, busyOf, clientAt, connect, readEvents, refusalWords, whereFilament } from "../src/cli/client.js";
import { limitOf, limitsOf, signedInWords } from "../src/cli/flows.js";
import http from "node:http";
import net from "node:net";
import { parseArgs, runCli } from "../src/cli/main.js";
import { agentVersion, updatesLine, valueOf } from "../src/cli/commands.js";
import { askSecret } from "../src/cli/ask.js";
import { startApp, fakeUpstream } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { IN_THE_APP, ON_NODE, NODE, SELF, selfEnv } from "./helpers/runtime.js";
import { PassThrough, Readable } from "node:stream";

describe("where Filament listens", () => {
  test("listening.json: written as it listens, read while its process runs, taken away by its own process alone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-listen-"));
    try {
      assert.equal(readListening(dir), null);
      const row = writeListening(dir, { host: "0.0.0.0", port: 20300, pid: process.pid, version: "9.9.9", startedAt: 1 });
      assert.equal(row.url, "http://127.0.0.1:20300", "a wildcard host is this machine's loopback");
      assert.deepEqual(readListening(dir), row);
      assert.equal(readListening(dir, { alive: () => false }), null, "a Filament that was killed is none");
      removeListening(dir, process.pid + 1);
      assert.ok(existsSync(join(dir, LISTENING_FILE)), "another process's stop leaves it");
      removeListening(dir, process.pid);
      assert.equal(existsSync(join(dir, LISTENING_FILE)), false);
      writeFileSync(join(dir, LISTENING_FILE), "{ not json");
      assert.equal(readListening(dir), null, "a file that does not read is none");
    } finally {
      await removeDirs(dir);
    }
  });

  // (fails before: yes — the hunt on x46: nothing kept a second start off a data folder whose Filament still opened
  // memory, before it listened: both opened its config, devices and archive)
  test("the start lock: one process holds it, a second is refused while that one runs, a gone one's is taken over", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-lock-"));
    const file = join(dir, START_LOCK);
    /** @type {Set<number>} */
    const running = new Set([10, 20]);
    const alive = (/** @type {number} */ pid) => running.has(pid);
    try {
      const first = await takeStartLock(dir, { pid: 10, alive, now: () => 5 });
      assert.ok(first.ok);
      assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { pid: 10, startedAt: 5 });
      assert.deepEqual(await takeStartLock(dir, { pid: 20, alive }), { ok: false, pid: 10, startedAt: 5, file });
      const other = await takeStartLock(dir, { pid: 20, alive: () => false });
      assert.ok(other.ok, "its process gone: taken over");
      if (first.ok) first.release();
      assert.equal(JSON.parse(readFileSync(file, "utf8")).pid, 20, "a release lets go of its own lock alone");
      if (other.ok) other.release();
      assert.equal(existsSync(file), false);
      // A lock just made, its words not yet written: read again a moment later before it is taken over.
      writeFileSync(file, "");
      /** @type {number[]} */
      const paused = [];
      const late = await takeStartLock(dir, { pid: 20, alive, pause: (ms) => (paused.push(ms), paused.length === 2 && writeFileSync(file, JSON.stringify({ pid: 10, startedAt: 7 }))) });
      assert.deepEqual([late.ok, paused], [false, [100, 100]]);
      rmSync(file);
      writeFileSync(file, `${JSON.stringify({ pid: 30, startedAt: 1 })}\n`);
      assert.ok((await takeStartLock(dir, { pid: 30, alive: () => true })).ok, "one with this very process's pid is a gone one's, its pid used again");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // (fails before: yes — two starts that found the same gone lock each removed what was there: the second removed the lock
  // the first had just taken over, and took it too, so both started on the folder)
  test("the start lock: a gone one's lock that another start takes over first is never removed in its place — the late one is refused, the first's lock stands", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-lock-race-"));
    const file = join(dir, START_LOCK);
    try {
      writeFileSync(file, `${JSON.stringify({ pid: 10, startedAt: 1 })}\n`);
      // 10 is gone. As the late start (30) looks at it, the first start (20) takes it over: it removes it and takes its own.
      let looked = false;
      const alive = (/** @type {number} */ p) => {
        if (p === 10 && !looked) {
          looked = true;
          rmSync(file);
          writeFileSync(file, `${JSON.stringify({ pid: 20, startedAt: 2 })}\n`, { flag: "wx" });
        }
        return p === 20;
      };
      assert.deepEqual(await takeStartLock(dir, { pid: 30, alive, pause: () => {} }), { ok: false, pid: 20, startedAt: 2, file });
      assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { pid: 20, startedAt: 2 }, "the first's lock stands");
      assert.deepEqual(readdirSync(dir), [START_LOCK], "nothing left beside it");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // (fails before: yes — of three starts that met one gone lock, the late one moved aside the lock the first had just
  // taken over, a third took its place meanwhile, and the late one removed the first's: two held it)
  test("the start lock: three starts that meet one gone lock — one holds it, its lock stands, nothing is left beside it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-lock-three-"));
    const file = join(dir, START_LOCK);
    try {
      writeFileSync(file, `${JSON.stringify({ pid: 10, startedAt: 1 })}\n`);
      const runs = (/** @type {number} */ p) => p !== 10;
      /** @type {Map<number, { ok: boolean }>} */
      const took = new Map();
      // As the late start (30) judges the gone lock, the first (20) takes it over whole; as it judges the first's, a
      // third (40) starts.
      const asked = new Set();
      const alive = async (/** @type {number} */ p) => {
        if (!asked.has(p)) {
          asked.add(p);
          if (p === 10) took.set(20, await takeStartLock(dir, { pid: 20, alive: runs, pause: () => {} }));
          if (p === 20) took.set(40, await takeStartLock(dir, { pid: 40, alive: runs, pause: () => {} }));
        }
        return runs(p);
      };
      took.set(30, await takeStartLock(dir, { pid: 30, alive, pause: () => {} }));
      assert.deepEqual([...took].filter(([, l]) => l.ok).map(([p]) => p), [20], "the first alone holds it");
      assert.equal(JSON.parse(readFileSync(file, "utf8")).pid, 20, "its lock stands");
      assert.deepEqual(readdirSync(dir), [START_LOCK], "nothing left beside it");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // (fails before: yes — a lock was judged by its pid alone: one whose process was gone, its pid another's since — Windows
  // gives one again soon, a boot after a power loss its first processes the last's —, was never taken over)
  test("the start lock: one whose pid another process holds now — made after the lock was written, or in another boot — is taken over; its holder's own is not", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-lock-again-"));
    const file = join(dir, START_LOCK);
    const other = spawn(NODE, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
    try {
      const pid = /** @type {number} */ (other.pid);
      const made = processMade(pid);
      writeFileSync(file, `${JSON.stringify({ pid, startedAt: Date.now(), ...(made ? { made } : {}) })}\n`);
      assert.deepEqual(await takeStartLock(dir), { ok: false, pid, startedAt: JSON.parse(readFileSync(file, "utf8")).startedAt, file }, "its holder's own");
      writeFileSync(file, `${JSON.stringify({ pid, startedAt: Date.now() - 60_000, made: "a-boot-before:1" })}\n`);
      const lock = await takeStartLock(dir);
      assert.ok(lock.ok, "taken over");
      assert.equal(JSON.parse(readFileSync(file, "utf8")).pid, process.pid);
      assert.deepEqual(readdirSync(dir), [START_LOCK], "nothing left beside it");
    } finally {
      other.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // (fails before: yes — listening.json was written in place: a read meanwhile found it cut short, and took Filament for
  // none)
  test("listening.json is written whole: beside it first, then renamed over it", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-listen-whole-"));
    try {
      writeListening(dir, { host: "127.0.0.1", port: 20301, pid: process.pid, version: "9.9.9", startedAt: 1 });
      const fs = createRequire(import.meta.url)("node:fs");
      const own = fs.writeFileSync;
      /** @type {string[]} */
      const wrote = [];
      fs.writeFileSync = (/** @type {any} */ f, /** @type {any} */ ...rest) => (wrote.push(String(f)), own(f, ...rest));
      syncBuiltinESMExports();
      try {
        writeListening(dir, { host: "127.0.0.1", port: 20302, pid: process.pid, version: "9.9.9", startedAt: 2 });
      } finally {
        fs.writeFileSync = own;
        syncBuiltinESMExports();
      }
      assert.ok(wrote.length > 0 && !wrote.includes(join(dir, LISTENING_FILE)), `never written in place: ${wrote.join(", ")}`);
      assert.equal(readListening(dir)?.port, 20302);
      assert.deepEqual(readdirSync(dir), [LISTENING_FILE], "nothing left beside it");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("filament start on a folder whose lock a running process holds: refused in words, exit 6, before it opens anything", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-locked-"));
    try {
      writeFileSync(join(dir, START_LOCK), `${JSON.stringify({ pid: process.pid, startedAt: Date.now() })}\n`);
      const r = spawnSync(SELF, ["bin/filament.js", "--data-dir", dir, "start"], { encoding: "utf8", timeout: 60_000, env: selfEnv({ ...process.env, FILAMENT_SUPERVISOR: "test" }) });
      assert.equal(r.status, STARTED_ALREADY, r.stderr);
      assert.equal(r.status, EXIT.startedAlready);
      assert.match(r.stderr, new RegExp(`another Filament of this data folder \\(pid ${process.pid}\\) is starting or runs, so this one does not start`));
      assert.deepEqual(readdirSync(dir), [START_LOCK], "no config, no archive, no listening.json");
      assert.equal(JSON.parse(readFileSync(join(dir, START_LOCK), "utf8")).pid, process.pid, "the lock stays its holder's");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("its URL: a wildcard is 127.0.0.1, an IPv6 address bracketed, a host as it is", () => {
    assert.equal(listeningUrl("", 1), "http://127.0.0.1:1");
    assert.equal(listeningUrl("::", 1), "http://127.0.0.1:1");
    assert.equal(listeningUrl("::1", 1), "http://[::1]:1");
    assert.equal(listeningUrl("localhost", 2), "http://localhost:2");
  });

  test("whereFilament: its listening.json, else its config's port — read, never written —, else the folder's default", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-where-"));
    try {
      const none = whereFilament(dir);
      assert.equal(none.from, "default");
      assert.match(none.url, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.equal(existsSync(join(dir, "config.json")), false, "nothing written");
      writeFileSync(join(dir, "config.json"), JSON.stringify({ server: { host: "127.0.0.1", port: 4555 } }));
      assert.deepEqual([whereFilament(dir).from, whereFilament(dir).url], ["config", "http://127.0.0.1:4555"]);
      writeListening(dir, { host: "127.0.0.1", port: 4666, pid: process.pid, version: "1.2.3", startedAt: 1 });
      assert.deepEqual([whereFilament(dir).from, whereFilament(dir).url, whereFilament(dir).version], ["listening", "http://127.0.0.1:4666", "1.2.3"]);
    } finally {
      await removeDirs(dir);
    }
  });

  test("no Filament answers: exit 3, in words that say where it looked and how to start one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-none-"));
    try {
      writeFileSync(join(dir, "config.json"), JSON.stringify({ server: { host: "127.0.0.1", port: 1 } }));
      const e = await connect(dir, { timeoutMs: 500 }).then(() => null, (x) => x);
      assert.ok(e instanceof CliError);
      assert.equal(e.code, EXIT.noFilament);
      assert.match(e.message, /^No Filament answers at http:\/\/127\.0\.0\.1:1 \(its config's port\): start it with `filament start` or open the Filament app\./);
      // (fails before: yes — a data folder that held nothing reached the default port's Filament, another folder's)
      const other = /** @type {any} */ (async () => new Response(JSON.stringify({ version: "1", dataDir: join(dir, "elsewhere") }), { status: 200 }));
      const not = await connect(dir, { fetchImpl: other }).then(() => null, (x) => x);
      assert.deepEqual([not?.code, not?.message.startsWith("The Filament at http://127.0.0.1:1 runs from ")], [EXIT.noFilament, true]);
      const same = /** @type {any} */ (async () => new Response(JSON.stringify({ version: "1", dataDir: process.platform === "win32" ? dir.toUpperCase() : dir }), { status: 200 }));
      assert.equal((await connect(dir, { fetchImpl: same })).version, "1", "the same folder, however its letters are cased on Windows");
      // (fails before: yes — s0c: a Filament that refused this folder's owner key read as none, and setup offered to start one)
      const keyed = /** @type {any} */ (async () => new Response(JSON.stringify({ error: "…", ownerKey: true, pair: "/ui/pair.html" }), { status: 403 }));
      const taken = await connect(dir, { fetchImpl: keyed }).then(() => null, (x) => x);
      assert.deepEqual([taken?.code, taken?.body?.taken], [EXIT.noFilament, true]);
      assert.match(String(taken?.message), /^The Filament at http:\/\/127\.0\.0\.1:1 \(its config's port\) did not take the owner key in .+: it runs from another data folder/);
    } finally {
      await removeDirs(dir);
    }
  });
});

describe("a command line, a stream, a refusal", () => {
  test("parseArgs: words, --name value, --name=value, the flags that stand alone, -h, and -- ends the flags", () => {
    const b = new Set(["json", "yes"]);
    assert.deepEqual(parseArgs(["keys", "add", "anthropic", "--json", "--prefix", "work", "--name=Mine"], b), { words: ["keys", "add", "anthropic"], flags: { json: true, prefix: "work", name: "Mine" } });
    assert.deepEqual(parseArgs(["chat", "--yes", "hello", "-h"], b), { words: ["chat", "hello"], flags: { yes: true, help: true } });
    assert.deepEqual(parseArgs(["chat", "--model"], b), { words: ["chat"], flags: { model: true } }, "a value missing is the flag alone");
    assert.deepEqual(parseArgs(["chat", "--", "--not-a-flag"], b), { words: ["chat", "--not-a-flag"], flags: {} });
  });

  test("readEvents: events whole across chunks, named or not, JSON where it is, the tail", async () => {
    const enc = new TextEncoder();
    async function* chunks() {
      yield enc.encode('event: message_start\ndata: {"a":');
      yield enc.encode('1}\r\n\r\ndata: plain\n\n: a comment\n\nevent: end\ndata: {"b":2}');
    }
    /** @type {any[]} */
    const got = [];
    await readEvents(chunks(), (e, d) => got.push([e, d]));
    assert.deepEqual(got, [["message_start", { a: 1 }], ["message", "plain"], ["end", { b: 2 }]]);
  });

  test("a refusal in the server's words; 409 is busy (exit 5)", async () => {
    assert.equal(refusalWords({ error: "no such session" }, 404), "no such session (HTTP 404)");
    assert.equal(refusalWords({ errors: ["a", "b"] }, 400), "a; b (HTTP 400)");
    assert.equal(refusalWords(null, 500), "Filament refused it (HTTP 500)");
    const fake = /** @type {any} */ (async () => new Response(JSON.stringify({ error: "a turn runs", requestId: "r1" }), { status: 409 }));
    const c = clientAt("http://x", {}, fake);
    const e = await c.post("/sessions/s/turns", {}).then(() => null, (x) => x);
    assert.deepEqual([e?.code, e?.message], [EXIT.busy, "a turn runs (HTTP 409)"]);
  });

  test("runCli: no such command is null — bin says so, exit 2 —; help names one", async () => {
    /** @type {string[]} */
    const out = [];
    assert.equal(await runCli(["nope"], { dataDir: tmpdir(), out: (s) => out.push(s), err: () => {} }), null);
    assert.equal(await runCli(["help", "status"], { dataDir: tmpdir(), out: (s) => out.push(s), err: () => {} }), EXIT.ok);
    assert.match(out.join("\n"), /^Usage: filament status/);
  });

  test("chat help explains how to check the Goal before accepting and how to request a copyable draft", async () => {
    /** @type {string[]} */
    const out = [];
    assert.equal(await runCli(["chat", "--help"], { dataDir: tmpdir(), out: (s) => out.push(s), err: () => {} }), EXIT.ok);
    assert.match(out.join("\n"), /filament chat --chat <id> "\/goal status"[\s\S]*\/goal accept/);
    assert.match(out.join("\n"), /draft fence.*terminal prints Markdown.*Copy draft and Wrap lines/);
  });

  test("settings help points to the local animation preference and explains off-screen motion", async () => {
    /** @type {string[]} */
    const out = [];
    assert.equal(await runCli(["settings", "--help"], { dataDir: tmpdir(), out: (s) => out.push(s), err: () => {} }), EXIT.ok);
    assert.match(out.join("\n"), /Appearance › Animations[\s\S]*offscreen[\s\S]*work continues/i);
  });

  test("the exit codes, as --help says them", () => {
    assert.deepEqual(EXIT, { ok: 0, failed: 1, usage: 2, noFilament: 3, needsPerson: 4, busy: 5, startedAlready: 6, interrupted: 130 });
    const bin = readFileSync("bin/filament.js", "utf8");
    assert.match(bin, /Exit codes: 0 done, 1 failed, 2 typed wrong, 3 no Filament answers, 4 needs you \(a terminal, a browser\),\n5 busy \(a turn runs\), 6 another Filament of the data folder starts or runs \(filament start\), 130 stopped\./);
  });
});

/**
 * A terminal a person answers at: each question, as it waits at the end of what was written, gets `answer(question,
 * all)` — "n" where that says nothing. A secret's raw mode is a no-op here.
 * @param {(q: string, all: string) => string | undefined} answer
 */
const person = (answer) => {
  const input = /** @type {any} */ (new PassThrough());
  input.setRawMode = () => {};
  const output = new PassThrough();
  let all = "";
  let at = 0;
  /** @type {string[]} */
  const asked = [];
  output.on("data", (c) => {
    all += String(c);
    if (!/(\] |: )$/.test(all.slice(at))) return;
    const q = all.slice(at).split("\n").at(-1) || "";
    at = all.length;
    asked.push(q);
    const a = answer(q, all) ?? "n";
    setImmediate(() => input.write(`${a}\n`));
  });
  return { term: /** @type {any} */ ({ input, output, tty: true }), asked };
};

/**
 * A spawn that starts nothing: each call kept, with whether its child was let go; the child one that ended at once.
 * @returns {{ calls: { command: string, args: readonly string[], options: any, unref: boolean }[], spawn: any }}
 */
const recorded = () => {
  /** @type {{ command: string, args: readonly string[], options: any, unref: boolean }[]} */
  const calls = [];
  const spawn = (/** @type {string} */ command, /** @type {readonly string[]} */ args, /** @type {any} */ options) => {
    const call = { command, args, options, unref: false };
    calls.push(call);
    return { exitCode: 0, unref: () => void (call.unref = true) };
  };
  return { calls, spawn };
};

describe("the commands, against a running Filament", () => {
  /** @type {string} */
  let root;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-cli-root-"));
    up = await fakeUpstream(() => undefined);
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-model", upstream: "m", upstreamModel: "brain-model", enabled: true }, { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  /**
   * A command run as an agent or a script runs it: no terminal, stdin `input` — what it said, on each stream, and its code.
   * @param {string[]} argv @param {string} [input]
   */
  const run = async (argv, input = "") => {
    /** @type {{ out: string[], err: string[], written: string }} */
    const said = { out: [], err: [], written: "" };
    const term = /** @type {any} */ ({ input: Readable.from(input ? [input] : []), output: new PassThrough(), tty: false });
    const code = await runCli(argv, { dataDir: shim.dataDir, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s), write: (s) => (said.written += s) });
    return { code, ...said };
  };

  test("status: where it runs and what answers — in words, and as JSON", async () => {
    const j = await run(["status", "--json"]);
    assert.equal(j.code, EXIT.ok, j.err.join("\n"));
    const s = JSON.parse(j.out.join("\n"));
    assert.equal(s.running, true);
    assert.equal(s.url, shim.url, "found by the listening.json it wrote as it started");
    assert.ok(s.models.answering >= 1, JSON.stringify(s.models));
    assert.deepEqual(s.keys.map((/** @type {any} */ k) => k.id), ["m"]);
    // Its ways in over https as they stand (the hunt on s3b: a setup over SSH reads what listens, not what was asked).
    assert.deepEqual(s.network, { on: false, listening: null, error: null });
    assert.equal(s.tailnet?.on, false);
    assert.equal(s.tailnet?.served, false);
    const w = (await run(["status"])).out.join("\n");
    assert.ok(w.startsWith(`Filament ${s.version} at ${shim.url} — up `), w);
    assert.match(w, /\n {2}keys {4}: m \(/);
  });

  test("keys add: the key piped in, never on the command line nor said back; list masks it; remove asks, or --yes", async () => {
    const secret = "sk-ant-cli-test-0123456789abcdef";
    const add = await run(["keys", "add", "anthropic", "--key-stdin", "--prefix", "work", "--no-test"], secret);
    assert.equal(add.code, EXIT.ok, add.err.join("\n"));
    assert.deepEqual(add.out, ['Added Anthropic as "work": the model picker shows it as "Anthropic", its models as work/<model>.']);
    /** @type {any} */
    const u = ((await (await shim.api("/api/upstreams")).json()).upstreams || []).find((/** @type {any} */ x) => x.id === "work");
    assert.equal(u?.key?.stored, true);
    const list = await run(["keys", "--json"]);
    assert.ok(!list.out.join("").includes(secret), "the list masks it");
    assert.equal(JSON.parse(list.out.join("\n")).find((/** @type {any} */ k) => k.id === "work")?.key, "set", "no part of it, to a run that is no person's terminal");
    const typed = await run(["keys", "add", "anthropic", "--prefix", "work2"]);
    assert.equal(typed.code, EXIT.needsPerson, "a key is typed at a terminal, or piped in");
    assert.match(typed.err.join("\n"), /--key-stdin/);
    assert.equal((await run(["keys", "remove", "work"])).code, EXIT.needsPerson, "a removal asks first");
    const gone = await run(["keys", "remove", "work", "--yes"]);
    assert.equal(gone.code, EXIT.ok, gone.err.join("\n"));
    assert.equal(((await (await shim.api("/api/upstreams")).json()).upstreams || []).some((/** @type {any} */ x) => x.id === "work"), false);
  });

  test("chat: a new chat's reply streamed as it comes, its id said after; --chat goes on with it, its message on stdin", async () => {
    const first = await run(["chat", "--model", "brain-model", "--folder", root, "say", "hello"]);
    assert.equal(first.code, EXIT.ok, first.err.join("\n"));
    assert.equal(first.written, "MODEL ANSWER\n");
    const id = first.err.join("\n").match(/\(chat (\S+) — filament chat --chat \1 <message> goes on with it\)/)?.[1];
    assert.ok(id, first.err.join("\n"));
    const piped = await run(["chat", "--chat", String(id)], "and again");
    assert.equal(piped.code, EXIT.ok, piped.err.join("\n"));
    assert.equal(piped.written, "MODEL ANSWER\n");
    // (fails before: yes — the CLI posted /btw to the main turns route and recorded the question there.)
    const side = await run(["chat", "--chat", String(id), "/btw model=other what changed?"]);
    assert.equal(side.code, EXIT.ok, side.err.join("\n"));
    assert.equal(side.written, "MODEL ANSWER\n");
    assert.match(side.err.join("\n"), /Side question.*brain-model/);
    /** @type {any} */
    const t = await (await shim.api(`/api/sessions/${encodeURIComponent(String(id))}/transcript`)).json();
    assert.equal((t.turns || []).length, 2);
  });

  // (fails before: yes — there was no setup: a person new to Filament had the console's pages alone)
  test("setup at a terminal: the agents' step, a key typed with nothing shown and added, memory left as it is, where it stands", async () => {
    const secret = "sk-ant-setup-test-abcdef0123456789";
    const { term, asked } = person((q, all) => {
      if (/^Add a provider's API key\?/.test(q)) return "y";
      // Anthropic itself, not Anthropic Compatible before it (the owner's of 12-05)
      if (/^Number/.test(q) && /Which provider is your key for\?/.test(all.slice(-4000))) return all.match(/ {2}(\d+)\. Anthropic:/)?.[1];
      if (/^Paste your Anthropic key/.test(q)) return secret;
      if (/^Keep memory on\?/.test(q)) return "n";
      return undefined;
    });
    /** @type {string[]} */
    const out = [];
    const code = await runCli(["setup", "--no-test", "--no-open"], { dataDir: shim.dataDir, term, out: (s) => out.push(s), err: (s) => out.push(`ERR ${s}`) });
    const said = out.join("\n");
    assert.equal(code, EXIT.ok, said);
    assert.match(said, /^Filament setup — every step can be skipped/);
    assert.match(said, /\n1\. Coding agents\n[\s\S]*\n2\. API keys \(optional\)\n[\s\S]*Added Anthropic as "anthropic"[\s\S]*\n3\. Memory\n[\s\S]*Memory is off: filament memory on turns it on\.[\s\S]*\n4\. Ready\n/);
    assert.ok(!said.includes(secret) && !String(term.output.read() || "").includes(secret), "the key is never shown");
    assert.ok(asked.some((q) => q.startsWith("Add another?")), asked.join(" | "));
    /** @type {any} */
    const u = ((await (await shim.api("/api/upstreams")).json()).upstreams || []).find((/** @type {any} */ x) => x.id === "anthropic");
    assert.equal(u?.key?.stored, true);
    await shim.api("/api/upstreams/anthropic", { method: "DELETE" });
  });

  // (fails before: yes — keys add had no --name: a second key of a provider took the provider's name, and the model
  // picker showed both alike)
  test("keys add --name: what the model picker shows it as; one another has is refused with a free one, taken at a terminal", async () => {
    const secret = "sk-ant-cli-name-test-0123456789";
    const named = await run(["keys", "add", "anthropic", "--key-stdin", "--prefix", "home", "--name", "Anthropic home", "--no-test"], secret);
    assert.equal(named.code, EXIT.ok, named.err.join("\n"));
    assert.deepEqual(named.out, ['Added Anthropic as "home": the model picker shows it as "Anthropic home", its models as home/<model>.']);
    const taken = await run(["keys", "add", "anthropic", "--key-stdin", "--prefix", "home2", "--name", "anthropic HOME", "--no-test"], secret);
    assert.equal(taken.code, EXIT.usage);
    assert.match(taken.err.join("\n"), /another provider is named "anthropic HOME": give --name "anthropic HOME 2", or another/);
    const { term, asked } = person((q) => (/^Paste your Anthropic key/.test(q) ? secret : /^Another provider is named "anthropic HOME"\. Name it "anthropic HOME 2"\?/.test(q) ? "y" : undefined));
    /** @type {string[]} */
    const out = [];
    const code = await runCli(["keys", "add", "anthropic", "--prefix", "home2", "--name", "anthropic HOME", "--no-test"], { dataDir: shim.dataDir, term, out: (s) => out.push(s), err: (s) => out.push(`ERR ${s}`) });
    assert.equal(code, EXIT.ok, out.join("\n"));
    assert.equal(out.at(-1), 'Added Anthropic as "home2": the model picker shows it as "anthropic HOME 2", its models as home2/<model>.');
    assert.equal(asked.filter((q) => q.startsWith("Another provider")).length, 1, asked.join(" | "));
    for (const id of ["home", "home2"]) assert.equal((await run(["keys", "remove", id, "--yes"])).code, EXIT.ok);
  });

  // (fails before: yes — the owner's of 12-05: an address of one's own was hard to find; keys add took the catalogue's
  // providers alone, so a server that speaks OpenAI's or Anthropic's API could not be added from a shell)
  test("keys add openai-compatible / anthropic-compatible: first of the choices; the address, its key only where given, its host's prefix", async () => {
    const none = await run(["keys", "add", "openai-compatible", "--no-test"]);
    assert.equal(none.code, EXIT.usage);
    assert.match(none.err.join("\n"), /OpenAI Compatible needs its address: give --address/);
    const local = await run(["keys", "add", "openai-compatible", "--address", "http://localhost:11434/v1", "--no-test"]);
    assert.equal(local.code, EXIT.ok, local.err.join("\n"));
    assert.deepEqual(local.out, ['Added OpenAI Compatible as "local": the model picker shows it as "local", its models as local/<model>.']);
    const secret = "gw-cli-test-0123456789abcdef";
    const gw = await run(["keys", "add", "anthropic-compatible", "--address", "https://api.example.com", "--key-stdin", "--no-test"], secret);
    assert.equal(gw.code, EXIT.ok, gw.err.join("\n"));
    /** @type {any[]} */
    const ups = (await (await shim.api("/api/upstreams")).json()).upstreams || [];
    const [l, g] = ["local", "example"].map((id) => ups.find((x) => x.id === id));
    assert.deepEqual([l?.type, l?.baseUrl, !!l?.key?.stored], ["openai-compatible", "http://localhost:11434/v1", false], "a server that asks no key gets none");
    assert.deepEqual([g?.type, g?.baseUrl, !!g?.key?.stored], ["anthropic-compatible", "https://api.example.com", true]);
    // At a terminal: the choices in Add a provider's order, the address asked, Enter for no key.
    let shown = "";
    const { term, asked } = person((q, all) => {
      shown = all;
      return /^Number/.test(q) ? all.match(/ {2}(\d+)\. Anthropic Compatible\b/)?.[1] : /^Its address/.test(q) ? "http://127.0.0.1:8000/v1" : /^Its key, if it asks for one/.test(q) ? "" : undefined;
    });
    /** @type {string[]} */
    const out = [];
    const code = await runCli(["keys", "add", "--prefix", "box", "--no-test"], { dataDir: shim.dataDir, term, out: (s) => out.push(s), err: (s) => out.push(`ERR ${s}`) });
    assert.equal(code, EXIT.ok, out.join("\n"));
    const listed = [...shown.matchAll(/ {2}\d+\. ([^:\n]+)/g)].map((m) => m[1]).slice(0, 5);
    assert.deepEqual(listed, ["OpenAI Compatible", "Anthropic Compatible", "OpenAI", "Anthropic", "Google Gemini"], asked.join(" | "));
    assert.equal(out.at(-1), 'Added Anthropic Compatible as "box": the model picker shows it as "box", its models as box/<model>.');
    for (const id of ["local", "example", "box"]) assert.equal((await run(["keys", "remove", id, "--yes"])).code, EXIT.ok);
  });

  test("settings: get by its path, set typed; models; a usage error is exit 2; setup asks at a terminal (exit 4)", async () => {
    assert.deepEqual([valueOf("true"), valueOf("12"), valueOf('["a"]'), valueOf("plan")], [true, 12, ["a"], "plan"]);
    const set = await run(["settings", "set", "agentLoop.permissions", "ask"]);
    assert.equal(set.code, EXIT.ok, set.err.join("\n"));
    assert.deepEqual((await run(["settings", "get", "agentLoop.permissions"])).out, ["ask"]);
    const models = JSON.parse((await run(["models", "--json"])).out.join("\n"));
    assert.ok(models.some((/** @type {any} */ m) => m.upstream === "m"), JSON.stringify(models));
    assert.equal((await run(["keys", "nope"])).code, EXIT.usage);
    const setup = await run(["setup"]);
    assert.equal(setup.code, EXIT.needsPerson);
    assert.match(setup.err.join("\n"), /filament keys add <provider> --key-stdin/);
  });
});

describe("the review of 9fc83b83a, against a Filament that answers as told", () => {
  /**
   * A Filament of the test's own on a port of its own, its listening.json in a folder of its own: its /api/state, and
   * each other call's answer by method and path; what came, kept.
   * @param {Record<string, (body: any, res: import("node:http").ServerResponse) => any>} routes @param {any} [state]
   */
  const fakeFilament = async (routes, state = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-fake-"));
    /** @type {{ method: string, path: string, body: any }[]} */
    const came = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const path = String(req.url || "").replace(/^\/api/, "");
        const body = raw ? JSON.parse(raw) : null;
        came.push({ method: String(req.method), path, body });
        if (path === "/state") return void res.end(JSON.stringify({ version: "9.9.9", dataDir: dir, ...state }));
        const route = routes[`${req.method} ${path}`];
        if (!route) {
          res.statusCode = 404;
          return void res.end(JSON.stringify({ error: `no ${req.method} ${path}` }));
        }
        const out = route(body, res);
        if (out !== undefined) res.end(JSON.stringify(out));
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
    writeListening(dir, { host: "127.0.0.1", port, pid: process.pid, version: "9.9.9", startedAt: 1 });
    return {
      dir,
      came,
      async close() {
        server.closeAllConnections();
        await new Promise((r) => server.close(() => r(undefined)));
        await removeDirs(dir);
      },
    };
  };
  /**
   * A command, run as an agent runs it: on the runtime and with the spawn `o` names, else the process's own.
   * @param {string} dir @param {string[]} argv @param {{ runtime?: import("../src/core/runtime.js").Runtime, spawn?: any }} [o]
   */
  const run = async (dir, argv, o = {}) => {
    /** @type {{ out: string[], err: string[], written: string }} */
    const said = { out: [], err: [], written: "" };
    const term = /** @type {any} */ ({ input: Readable.from([]), output: new PassThrough(), tty: false });
    const code = await runCli(argv, { dataDir: dir, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s), write: (s) => (said.written += s), ...o });
    return { code, ...said };
  };

  test("a saved model is idle when Memory is disabled", async () => {
    const f = await fakeFilament({
      "GET /memory/status": () => ({ enabled: false }),
      "GET /memory/models": () => ({ models: { now: "p/test", summarizer: "p/test", from: "memory" } }),
    });
    try {
      const status = (await run(f.dir, ["memory"])).out[0];
      assert.match(status, /Memory is off.*p\/test/);
      assert.doesNotMatch(status, /learns with/);
      const saved = JSON.parse((await run(f.dir, ["memory", "--json"])).out[0]);
      assert.deepEqual([saved.enabled, saved.learnsWith, saved.summarizer], [false, null, "p/test"]);
    } finally {
      await f.close();
    }
  });

  test("memory lists eligible models and asks before using quota, including a backup", async () => {
    const target = { kind: "provider", destinations: ["Provider", "Codex · Work"], agents: ["Codex · Work"], upstreams: ["p", "cx"], problem: null };
    const pick = "p/fast";
    const f = await fakeFilament({
      "GET /models?all=1&memory=1": () => ({ models: [{ id: pick, memory: target }] }),
      "GET /memory/models?preview=p%2Ffast": () => ({ target }),
      "GET /memory/models?preview=old": () => ({ models: {} }),
      "GET /memory/models?preview=gone": () => ({ target: { problem: "Work is signed out." } }),
      "GET /memory/models": () => ({ models: { now: null, summarizer: "gone", whyNone: "Work is signed out." } }),
      "GET /memory/status": () => ({ enabled: true }),
      "POST /memory/models": (body) => ({ models: { summarizer: body.summarizer, now: body.summarizer === pick ? pick : null } }),
    });
    try {
      const posts = () => f.came.filter((r) => r.method === "POST").map((r) => r.body);
      const list = await run(f.dir, ["memory", "models", "--json"]);
      assert.equal(list.code, EXIT.ok);
      assert.deepEqual(JSON.parse(list.out[0]), [{ id: pick, ...target }]);
      const show = await run(f.dir, ["memory"]);
      assert.equal(show.code, EXIT.ok);
      assert.match(show.out.join(" "), /gone.*Work is signed out/);
      assert.match(show.out.join(" "), /standing memory.*Git status.*first message/);
      assert.match(show.out.join(" "), /Other open chats.*300 tokens per turn beside recall.*Codex.*Copilot/);
      const wait = await run(f.dir, ["memory", "model", pick]);
      assert.equal(wait.code, EXIT.needsPerson);
      assert.match(wait.out.join(" "), /chat text.*Codex · Work.*quota.*--yes/i);
      for (const name of ["old", "gone"]) assert.equal((await run(f.dir, ["memory", "model", name, "--yes"])).code, EXIT.failed);
      assert.deepEqual(posts(), []);
      const set = await run(f.dir, ["memory", "model", pick, "--yes", "--json"]);
      assert.equal(set.code, EXIT.ok);
      assert.equal(JSON.parse(set.out[0]).summarizer, pick);
      assert.match((await run(f.dir, ["memory", "model", "off"])).out[0], /learning is off/i);
      assert.equal((await run(f.dir, ["memory", "model", "auto"])).code, EXIT.ok);
      assert.deepEqual(posts(), [{ summarizer: pick, reviewed: target }, { summarizer: "off" }, { summarizer: "auto" }]);
    } finally {
      await f.close();
    }
  });

  test("chats move never gives an older server a request it would apply immediately", async () => {
    let moved = false;
    const f = await fakeFilament({
      "GET /memory/projects": () => ({ projects: [{ id: "p2", name: "Studio" }] }),
      "POST /memory/sessions/c1/move": (body, res) => {
        if (body.project) {
          moved = true;
          return { id: "c1", to: body.project };
        }
        res.statusCode = 400;
        return { error: "project is required" };
      },
    });
    try {
      for (const args of [[], ["--confirm", "stale"]]) {
        const result = await run(f.dir, ["chats", "move", "c1", "--project", "Studio", ...args]);
        assert.equal(result.code, EXIT.failed);
        assert.match(result.err.join("\n"), /project is required/);
        assert.equal(moved, false);
      }
      assert.deepEqual(f.came.filter((c) => c.method === "POST").map((c) => c.body), [
        { to: "p2", preview: true }, { to: "p2", version: "stale" },
      ]);
    } finally {
      await f.close();
    }
  });

  // (fails before: yes — /btw could create a new chat or send a main turn.)
  test("chat: a side question needs a chat and a refused fork sends no other request", async () => {
    const f = await fakeFilament({
      "POST /sessions/c1/btw": (_b, res) => {
        res.statusCode = 409;
        return { ok: false, error: "No current request to fork." };
      },
    });
    try {
      for (const args of [["/btw why?"], ["--chat", "c1", "/btw"]]) {
        assert.equal((await run(f.dir, ["chat", ...args])).code, EXIT.usage);
      }
      const reply = await run(f.dir, ["chat", "--chat", "c1", "/btw", "model=other", "why?"]);
      assert.notEqual(reply.code, EXIT.ok);
      assert.match(reply.err.join("\n"), /No current request to fork/);
      assert.deepEqual(f.came.filter((c) => c.method === "POST"), [
        { method: "POST", path: "/sessions/c1/btw", body: { prompt: "model=other why?" } },
      ]);
    } finally {
      await f.close();
    }
  });

  test("chats context reports the post-compaction measure or an agent's silence", async () => {
    const current = { compactedSince: true, whole: 34567 };
    const f = await fakeFilament({
      "GET /memory/sessions?client=harness&outside=1&ids=c1": () => ({ sessions: [{ id: "c1" }] }),
      "GET /sessions/c1/compose?dry=1&compaction=1": () => ({ current }),
    });
    try {
      const read = async () => (await run(f.dir, ["chats", "context", "c1"])).out.join(" ");
      assert.match(await read(), /After compaction.*34,567 tokens/);
      current.agentHeld = { held: 12345 };
      assert.match(await read(), /After compaction.*12,345 tokens/);
      current.agentHeld = { held: null };
      assert.match(await read(), /did not report a count/);
      current.agentHeld = null;
      assert.match(await read(), /about 34,567 tokens/);
      current.compactedSince = false;
      assert.doesNotMatch(await read(), /After compaction/);
    } finally {
      await f.close();
    }
  });

  // (fails before: yes — the copy's start after an agent's own compaction with no summary was said only on the page)
  test("chats context says where the copy starts after a coding agent compacted its own context and handed no summary over", async () => {
    /** @type {any} */
    const current = { head: { fromTurn: 1, toTurn: 7, kind: "plain", during: 8, pointer: true, by: "Codex", pointed: { by: "Codex", from: 1, to: 7, during: 8 } } };
    const f = await fakeFilament({
      "GET /memory/sessions?client=harness&outside=1&ids=c1": () => ({ sessions: [{ id: "c1" }] }),
      "GET /sessions/c1/compose?dry=1&compaction=1": () => ({ current }),
    });
    try {
      const read = async (/** @type {string[]} */ ...more) => (await run(f.dir, ["chats", "context", "c1", ...more])).out.join(" ");
      // (fails before: yes — X12 A's M10: it said nothing of the work of the turn the cut fell in, and of a pointer in turn
      // 1 whose cut is not known, that "the turns before it" were compacted)
      assert.match(await read(), /Filament's copy starts in turn 8: Codex compacted its own context and handed no summary over; turns 1–7 and the work of turn 8 up to its cut are not in the copy\./);
      assert.deepEqual(JSON.parse(await read("--json")).head, current.head);
      // (fails before: yes — the lead's X12 D4: the range the active window holds, said where the copy starts)
      assert.doesNotMatch(await read(), /active window/);
      current.range = "turns 8–12, since Codex compacted its own context during turn 8; turns 1–7 are in the archive";
      assert.match(await read(), /The active window holds turns 8–12, since Codex compacted its own context during turn 8; turns 1–7 are in the archive\./);
      assert.equal(JSON.parse(await read("--json")).range, current.range);
      delete current.range;
      current.head = { fromTurn: 1, toTurn: 0, kind: "plain", during: 1, pointer: true, by: "Codex" };
      assert.match(await read(), /Filament's copy starts in turn 1: Codex compacted its own context and handed no summary over; the copy holds that turn whole\./);
      current.head = { fromTurn: 1, toTurn: 5, kind: "plain", pointer: true, by: "Codex", pointed: { by: "Codex", from: 1, to: 5 } };
      assert.match(await read(), /Filament's copy starts after turn 5: Codex compacted its own context and handed no summary over; turns 1–5 are not in the copy\./);
      current.head = { fromTurn: 1, toTurn: 5, kind: "plain" };
      assert.doesNotMatch(await read(), /Filament's copy starts/);
      assert.equal(JSON.parse(await read("--json")).head, undefined, "a summary's head is the composition's to show");
    } finally {
      await f.close();
    }
  });

  test("chats context distinguishes one folded call from a slice pass", async () => {
    let reads = "folded";
    /** @type {number | null} */
    let folds = null;
    const f = await fakeFilament({
      "GET /memory/sessions?client=harness&outside=1&ids=c1": () => ({ sessions: [{ id: "c1" }] }),
      "GET /sessions/c1/compose?dry=1&compaction=1": () => ({ compaction: {
        writers: { chosen: { model: "side" } }, instantTokens: 20000,
        methods: { summary: { reads, slices: reads === "slices" ? 3 : 1, sliceBudget: 100000 }, ...(folds == null ? {} : { fold: { possible: true, earlier: folds, instant: folds <= 20000 } }) },
      } }),
    });
    try {
      const context = async () => {
        const r = await run(f.dir, ["chats", "context", "c1"]);
        assert.equal(r.code, EXIT.ok, r.err.join("\n"));
        return r.out.join(" ");
      };
      assert.match(await context(), /side.*folded turns in one call/i);
      assert.doesNotMatch(await context(), /A fold leaves/, "no fold weighed: no figure");
      // (fails before: yes — the lead's X12 C2: the figure the instant line is held against was said nowhere)
      folds = 31000;
      assert.match(await context(), /A fold leaves 31,000 tokens of the turns it folds, over the 20,000-token instant line\./);
      folds = 1200;
      assert.match(await context(), /A fold leaves 1,200 tokens of the turns it folds, within the 20,000-token instant line\./);
      folds = null;
      reads = "slices";
      assert.match(await context(), /about 3 calls.*100,000 tokens per slice/i);
      reads = "instant";
      assert.match(await context(), /instant fold.*no model call/i);
    } finally {
      await f.close();
    }
  });

  test("chats context explains a local fold after multiple side writers decline", async () => {
    const f = await fakeFilament({
      "GET /memory/sessions?client=harness&outside=1&ids=c1": () => ({ sessions: [{ id: "c1" }] }),
      "GET /sessions/c1/compose?dry=1&compaction=1": () => ({ compaction: {
        writers: { refused: { model: "side-one", others: ["side-two"] }, chosen: null },
      } }),
    });
    try {
      const r = await run(f.dir, ["chats", "context", "c1"]);
      assert.equal(r.code, EXIT.ok, r.err.join("\n"));
      assert.match(r.out.join(" "), /side-one, side-two declined.*context c1 retry.*Local fold/);
    } finally {
      await f.close();
    }
  });

  test("chats context explains a refused writer and only resets it on retry", async () => {
    const f = await fakeFilament({
      "GET /memory/sessions?client=harness&outside=1&ids=c1": () => ({ sessions: [{ id: "c1" }] }),
      "GET /sessions/c1/compose?dry=1&compaction=1": () => ({ compaction: {
        writers: { refused: { model: "first" }, chosen: { model: "other" } }, methods: { summary: { cost: 0.04 } },
      } }),
      "POST /sessions/c1/compact/reset-writer": () => ({ ok: true }),
    });
    try {
      const r = await run(f.dir, ["chats", "context", "c1"]);
      assert.equal(r.code, EXIT.ok, r.err.join("\n"));
      assert.match(r.out.join(" "), /first declined.*other.*0\.04/);
      assert.equal((await run(f.dir, ["chats", "context", "c1", "other"])).code, EXIT.usage);
      assert.ok(f.came.every(c => c.method === "GET"));
      assert.equal((await run(f.dir, ["chats", "context", "c1", "retry"])).code, EXIT.ok);
      assert.equal(f.came.filter(c => c.method === "POST").length, 1);
    } finally {
      await f.close();
    }
  });

  test("chats tools warns when a busy turn ends between pages and never sends work", async () => {
    let ended = false;
    const f = await fakeFilament({
      "GET /memory/sessions?client=harness&outside=1&ids=c1": () => ({ sessions: [{ id: "c1" }] }),
      "GET /sessions/c1/live-state": () => ({ live: !ended }),
      "GET /sessions/c1/turns/1/work?from=0": () => ({ next: 2, total: 4, work: [{ tools: [{ name: "bash", result: "" }] }] }),
      "GET /sessions/c1/turns/1/work?from=2": () => {
        ended = true;
        return { next: null, work: [{ tools: [{ name: "grep", isError: true, result: "error", commandNote: "no-match", exitCode: 2 }] }] };
      },
    });
    try {
      const r = await run(f.dir, ["chats", "tools", "c1", "1", "--json"]);
      assert.equal(r.code, EXIT.ok, r.err.join("\n"));
      const { busy, tools } = JSON.parse(r.out.join("\n"));
      assert.deepEqual(tools.map((/** @type {any} */ t) => t.status), ["returned", "failed"]);
      assert.equal(busy, true);
      assert.ok(f.came.every(c => c.method === "GET"));
    } finally {
      await f.close();
    }
  });

  test("chat prints command outcomes on stderr and preserves the answer", async () => {
    const f = await fakeFilament({
      "POST /sessions/c1/turns": (_b, res) => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (const part of [{ commandNote: "no-match", exitCode: 1 }, { commandNote: "limited", exitCode: 1 }, { exitCode: 2 }]) {
          const event = { type: "tool-end", name: "bash", ok: false, preview: "violet", ...part };
          res.write(`event: filament_run\ndata: ${JSON.stringify({ type: "filament_run", event })}\n\n`);
        }
        for (const event of [
          { type: "compaction", fromRound: 1, toRound: 4, summary: "violet" },
          { type: "compaction", earlier: true, together: true, fromTurn: 1, toTurn: 2, fromRound: 5, toRound: 8, summary: "violet" },
          { type: "compaction", fromRound: 9, toRound: 11, by: "helper", refusal: { message: "first declined the summary (declined), billed $0.02" } },
          { type: "compaction", result: "empty", error: "max_tokens" },
          { type: "compaction", result: "cleared", cleared: 3 },
          { type: "compaction", method: "fold", fromRound: 12, toRound: 15, reason: "the writer failed twice", summary: "violet", saved: false, costUsd: 0 },
          { type: "compaction", method: "fold", instant: true, fromRound: 16, toRound: 19, summary: "violet", saved: true, costUsd: 0 },
          { type: "compaction", result: "held", instant: true, tokensAfter: 9 },
        ]) res.write(`event: filament_run\ndata: ${JSON.stringify({ type: "filament_run", event })}\n\n`);
        res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Done"}}\n\n');
        res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
      },
    });
    try {
      const r = await run(f.dir, ["chat", "--chat", "c1", "check"]);
      assert.equal(r.code, EXIT.ok, r.err.join("\n"));
      assert.equal(r.written, "Done\n");
      assert.match(r.err.join("\n"), /No matches.*exit 1[\s\S]*Results limited.*exit 1[\s\S]*Failed.*exit 2/);
      assert.doesNotMatch(r.err.join("\n"), /violet/);
      assert.match(r.err.join("\n"), /Summarized rounds 1–4[\s\S]*max_tokens[\s\S]*Cleared 3 older tool results/);
      assert.match(r.err.join("\n"), /Summarized turns 1–2 and rounds 5–8/);
      assert.match(r.err.join("\n"), /Rounds 12–15 folded without a model: the writer failed twice/);
      assert.match(r.err.join("\n"), /originals not saved · fold cost \$0/);
      // An Instant-fold chat's own fold and its line held (I2 J8). (fails before: yes — "folded without a model: undefined")
      assert.match(r.err.join("\n"), /Rounds 16–19 folded, no model call: tool results removed, text kept whole/);
      assert.match(r.err.join("\n"), /Still at the compaction line: Instant fold keeps every text and the newest round whole/);
      assert.match(r.err.join("\n"), /rounds 9–11 by helper[\s\S]*first declined the summary .*\$0\.02/);
    } finally {
      await f.close();
    }
  });

  test("an account interruption points to the receipt before another message", async () => {
    const f = await fakeFilament({
      "POST /sessions/c1/turns": (_b, res) => {
        const error = { message: "Plan limit", accountRecovery: { state: "paused", from: "work" } };
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(`event: error\ndata: ${JSON.stringify({ type: "error", error })}\n\n`);
      },
    });
    try {
      const r = await run(f.dir, ["chat", "--chat", "c1", "edit"]);
      assert.equal(r.code, EXIT.failed);
      assert.match(r.err.join("\n"), /filament chats recovery c1/);
      assert.doesNotMatch(r.err.join("\n"), /goes on with it/);
      assert.equal(f.came.filter((c) => c.path.endsWith("/turns")).length, 1);
    } finally {
      await f.close();
    }
  });

  // (fails before: yes — the sv-live hunt's: a stream that dropped mid-reply ended the command in the network's bare words,
  // "terminated", and never said the turn goes on there)
  test("chat: a stream that drops mid-reply says the turn goes on in Filament, and how to go on with it", async () => {
    const f = await fakeFilament({
      "POST /sessions/c1/turns": (_b, res) => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Running the tests" } })}\n\n`);
        // …and the connection is gone: the laptop asleep, the network down.
        setTimeout(() => res.socket?.destroy(), 50);
      },
    });
    try {
      const r = await run(f.dir, ["chat", "--chat", "c1", "run", "the", "tests"]);
      assert.equal(r.code, EXIT.failed, r.err.join("\n"));
      assert.equal(r.written, "Running the tests\n", "its line ended before the words");
      assert.match(r.err.join("\n"), /^filament chat: The connection dropped mid-reply \([^)]+\): the turn goes on in Filament \(chat c1\)\. filament chat --chat c1 <message> goes on with it once it ends\.$/m);
    } finally {
      await f.close();
    }
  });

  // (fails before: yes — a stream that went silent with its socket open, no words and no ping, held the command for ever:
  // the swarm's review of 11-10)
  test("chat: a reply that says nothing past the quiet limit, no ping either, ends the command, saying the turn may go on", async () => {
    const f = await fakeFilament({
      "POST /sessions/c1/turns": (_b, res) => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Running the tests" } })}\n\n`);
      },
    });
    try {
      /** @type {{ out: string[], err: string[], written: string }} */
      const said = { out: [], err: [], written: "" };
      const term = /** @type {any} */ ({ input: Readable.from([]), output: new PassThrough(), tty: false });
      const started = Date.now();
      const code = await runCli(["chat", "--chat", "c1", "run", "the", "tests"], { dataDir: f.dir, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s), write: (s) => (said.written += s), quietMs: 600 });
      assert.equal(code, EXIT.failed, said.err.join("\n"));
      assert.ok(Date.now() - started < 10_000, "ended at the quiet limit");
      assert.equal(said.written, "Running the tests\n");
      assert.match(said.err.join("\n"), /^filament chat: Nothing came from Filament for 1 s: the connection went quiet, and the turn may go on there \(chat c1\)\. filament chat --chat c1 <message> goes on with it once it ends\.$/m);
    } finally {
      await f.close();
    }
  });

  test("chat preserves multiword provider and model arguments before a sub-agent task", async () => {
    const f = await fakeFilament({
      "POST /sessions/c1/turns": (_b, res) => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
      },
    });
    try {
      const r = await run(f.dir, ["chat", "--chat", "c1", "/subagent", "as=reviewer", "provider=Claude Code · Work", "model=Opus 5.5", "effort=high", "Check", "model=old label"]);
      assert.equal(r.code, EXIT.ok, r.err.join("\n"));
      assert.equal(f.came.find((c) => c.path === "/sessions/c1/turns")?.body.content,
        '/subagent as=reviewer provider="Claude Code · Work" model="Opus 5.5" effort=high Check model=old label');
    } finally {
      await f.close();
    }
  });

  test("chat: sent as typed, past a cold cache's question; a coding agent's question that waits is said, and the command ends (exit 4)", async () => {
    const f = await fakeFilament({
      "POST /sessions/c1/turns": (_b, res) => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Running the tests." } })}\n\n`);
        res.write(`event: filament_run\ndata: ${JSON.stringify({ type: "filament_run", event: { type: "ask", id: "q1", waits: true, form: { title: "May Claude Code run npm test?" } } })}\n\n`);
        // …and the reply stays open, as a turn that waits for the person does.
      },
    });
    try {
      const r = await run(f.dir, ["chat", "--chat", "c1", "run", "the", "tests"]);
      assert.equal(r.code, EXIT.needsPerson, r.err.join("\n"));
      assert.equal(r.written, "Running the tests.\n");
      assert.match(r.err.join("\n"), /the agent asks you: May Claude Code run npm test\? — answer it in the harness \(filament open\), where its turn waits/);
      assert.deepEqual(f.came.find((c) => c.path === "/sessions/c1/turns")?.body, { content: "run the tests", stream: true, runEvents: true, sendAsIs: true });
      assert.ok(!f.came.some((c) => c.path === "/keys"), "a turn needs no inbound key: none is read (the owner's remote Filament of 11-06)");
    } finally {
      await f.close();
    }
  });

  // (fails before: yes — setup's start read the program it runs on off the process, so a test run under Electron as Node
  // started the app itself)
  test("setup starts Filament on the program it runs on: the app, hidden; else Filament's own start on Node — one that ends at once said in its words", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-cli-setup-"));
    // A port nothing listens on: never the default one, where this computer's own Filament may answer.
    const port = await new Promise((done) => {
      const held = net.createServer().listen(0, "127.0.0.1", () => {
        const { port: free } = /** @type {import("node:net").AddressInfo} */ (held.address());
        held.close(() => done(free));
      });
    });
    writeFileSync(join(dir, "config.json"), JSON.stringify({ server: { port } }));
    const bin = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "filament.js");
    try {
      for (const [runtime, args, words] of /** @type {const} */ ([
        [IN_THE_APP, ["--hidden", "--data-dir", dir], /The Filament app runs already, and its Filament does not answer/],
        [ON_NODE, [bin, "start", "--data-dir", dir], /Filament did not start: `filament start` in a terminal shows why/],
      ])) {
        const started = recorded();
        const { term, asked } = person((q) => (/^Filament is not running\. Start it now\?/.test(q) ? "y" : undefined));
        /** @type {string[]} */
        const err = [];
        const code = await runCli(["setup"], { dataDir: dir, term, out: () => {}, err: (s) => err.push(s), runtime, spawn: started.spawn });
        assert.equal(code, EXIT.failed, err.join("\n"));
        assert.match(err.join("\n"), words);
        assert.equal(asked.filter((q) => /Start it now\?/.test(q)).length, 1);
        assert.deepEqual(started.calls.map((c) => [c.command, c.args, c.options.detached, c.unref]), [[runtime.execPath, args, true, true]]);
      }
    } finally {
      await removeDirs(dir);
    }
  });

  test("stop: the Filament app's is quit by the app, never stopped to come back; a busy shutdown is exit 5", async () => {
    const app = await fakeFilament({}, { supervisor: "desktop" });
    const asNode = process.env.ELECTRON_RUN_AS_NODE;
    try {
      // A command line on Node cannot quit the app: it says how, and starts nothing.
      const plain = recorded();
      const r = await run(app.dir, ["stop"], { runtime: ON_NODE, spawn: plain.spawn });
      assert.equal(r.code, EXIT.failed);
      assert.match(r.err.join("\n"), /The Filament app runs this Filament, and starts it again when it stops: quit it from its tray/);
      assert.deepEqual(plain.calls, []);
      // The app's own command line asks the app to quit, as its tray's Quit does: the app, never as Node.
      process.env.ELECTRON_RUN_AS_NODE = "1";
      const inApp = recorded();
      const q = await run(app.dir, ["stop"], { runtime: IN_THE_APP, spawn: inApp.spawn });
      assert.equal(q.code, EXIT.ok, q.err.join("\n"));
      assert.deepEqual(q.out, ["Asked the Filament app to quit: it asks you first where a turn runs."]);
      assert.deepEqual(inApp.calls.map((c) => [c.command, c.args, c.options.detached, c.options.stdio, c.options.env.ELECTRON_RUN_AS_NODE, c.options.env.PATH === process.env.PATH, c.unref]), [[IN_THE_APP.execPath, ["--quit"], true, "ignore", undefined, true, true]]);
      assert.ok(!app.came.some((c) => c.path === "/shutdown"), "nothing asked to stop");
    } finally {
      if (asNode === undefined) delete process.env.ELECTRON_RUN_AS_NODE;
      else process.env.ELECTRON_RUN_AS_NODE = asNode;
      await app.close();
    }
    const busy = await fakeFilament({
      "POST /shutdown": (_b, res) => {
        res.statusCode = 409;
        return { ok: false, note: "A turn runs in 1 chat: stop it first, or --force", turns: 1 };
      },
    });
    try {
      const r = await run(busy.dir, ["stop"]);
      assert.deepEqual([r.code, r.err.join("\n")], [EXIT.busy, "filament stop: A turn runs in 1 chat: stop it first, or --force (HTTP 409)"]);
    } finally {
      await busy.close();
    }
  });

  test("a 409 is busy unless it says a name is taken, routes name it, or the chat asks first", () => {
    assert.equal(busyOf({ error: "a turn runs", turns: 1 }, 409), true);
    assert.equal(busyOf({ error: "signed in while a turn runs" }, 409), true);
    for (const j of [{ free: "x-2" }, { routes: [] }, { resumeQuestion: {} }, { switchQuestion: {} }]) assert.equal(busyOf(j, 409), false, JSON.stringify(j));
    assert.equal(busyOf({ turns: 1 }, 400), false);
  });

  test("signed in as nobody said whom is signed in; signed out, or none, is not", () => {
    assert.equal(signedInWords({ account: { identity: null, identitySource: "turn" } }), "whom it did not say");
    assert.equal(signedInWords({ account: { identity: { kind: "account", label: "ada@x", plan: "max" } } }), "ada@x · max");
    assert.equal(signedInWords({ account: { identity: { kind: "account", label: "ada@x" }, signedOut: true } }), "");
    assert.equal(signedInWords({ account: { identity: { kind: "none" } } }), "");
    assert.equal(signedInWords({ account: null }), "");
  });

  test("Filament's own updates of an agent, in a line of `filament agents`, in its card's order: its move before its chats go on; checking, for this Filament or the next; waiting; asked; its Update's that failed; unread; then readied for the next", () => {
    // (fails before: yes — the command line said nothing of them)
    const none = { checking: null, checkingFor: null, waiting: null, ahead: null, failed: null };
    /** @param {Record<string, any> | null} u @param {string | null} [update] */
    const say = (u, update = "0.100.0") => updatesLine({ name: "Codex", update, updates: u && { ...none, ...u } });
    assert.equal(say({ checking: "0.100.0" }), "Codex: checking 0.100.0 before it moves to it.");
    assert.equal(say({ waiting: { version: "0.100.0", asked: true } }), "Codex: 0.100.0 passed Filament's check: it moves to it once no turn runs on it.");
    assert.equal(say({ ahead: { version: "0.101.0", for: "0.9.88" } }), "Codex: 0.101.0, which Filament 0.9.88 was tested with, passed Filament's check: it moves to it as Filament 0.9.88 starts, before its chats go on.");
    // (fails before: yes — the command line said nothing of an agent's move its chats wait for at this Filament's first start)
    const before = (/** @type {string} */ step) => say({ beforeTurns: { version: "0.100.0", step }, checking: "0.100.0", waiting: { version: "0.99.0", asked: false } });
    assert.deepEqual(
      [before("waiting"), before("installing"), before("checking"), before("moving")],
      [
        "Codex: getting 0.100.0 ready, the version this Filament was tested with, before its chats go on.",
        "Codex: installing 0.100.0, the version this Filament was tested with, before its chats go on.",
        "Codex: checking 0.100.0, the version this Filament was tested with, before its chats go on.",
        "Codex: moving to 0.100.0, the version this Filament was tested with, before its chats go on.",
      ],
    );
    const failed = { version: "0.100.0", step: "mcp", why: "its model never heard the tool's answer", at: 1, again: true };
    assert.equal(say({ failed }), "Codex: 0.100.0 didn't pass Filament's check (its model never heard the tool's answer): Filament tries it again later.");
    assert.equal(say({ failed: { ...failed, again: false } }), "Codex: 0.100.0 didn't pass Filament's check (its model never heard the tool's answer).");
    assert.equal(say({ failed }, "0.101.0"), null, "a failure of an older version than its Update's is past");
    assert.equal(say({ failed, checking: "0.100.0" }), "Codex: checking 0.100.0 before it moves to it.", "checked again: the check under way alone");
    // As its card says them: one thing under way or waiting, in the card's order, then what waits for the next Filament.
    assert.equal(say({ failed, waiting: { version: "0.99.0", asked: false }, ahead: { version: "0.101.0", for: "0.9.88" } }), "Codex: 0.99.0 passed Filament's check: it moves to it once nobody has used it for an hour; 0.101.0, which Filament 0.9.88 was tested with, passed Filament's check: it moves to it as Filament 0.9.88 starts, before its chats go on.");
    assert.equal(say({ failed, asked: true }), "Codex: looking for a newer version.");
    assert.equal(say({ unread: "npm answered 503" }), "Codex: Filament couldn't look for a newer version (npm answered 503).");
    assert.deepEqual([say({}), say(null)], [null, null]);
  });

  test("an agent's version in `filament agents`: what runs, one that changed under Filament's install before its receipt's; none for one not here", () => {
    // (fails before: yes — the list said no version)
    assert.deepEqual(
      [
        agentVersion({ state: "connected", runs: "0.93.0", installed: null }),
        agentVersion({ state: "ready", runs: null, installed: { version: "1.5.15", at: 1 }, changed: null }),
        agentVersion({ state: "connected", runs: null, installed: { version: "1.5.15", at: 1 }, changed: { runs: "1.5.20", at: null } }),
        agentVersion({ state: "off", runs: null, installed: null }),
        agentVersion({ state: "missing", runs: "0.93.0" }),
      ],
      ["0.93.0", "1.5.15", "1.5.20", null, null],
    );
  });

  test("a coding agent's accounts: status, the list and check read each one on, a Default turned off is no sign-in missing; sign-in and sign-out name one (the owner's of 11-05)", async () => {
    const work = { upstream: "claude-code-work", name: "Claude Code · Work", label: "Work", off: false, account: { identity: { kind: "account", label: "Claude Team", plan: "team" } } };
    // A label with a space, signed out: said quoted wherever a line names it to run.
    const spare = { upstream: "claude-code-spare", name: "Claude Code · Api Key", label: "Api Key", off: false, account: { signedOut: true, identity: { kind: "none" } } };
    const f = await fakeFilament({
      "GET /start": () => ({ connected: { ok: true, models: 3 }, memory: { enabled: false } }),
      "GET /upstreams": () => ({ upstreams: [] }),
      "GET /coding-agents": () => ({
        entries: [
          {
            id: "claude-code", name: "Claude Code", state: "connected", primary: "claude-code-work", upstreams: ["claude-code", "claude-code-work", "claude-code-spare"],
            // Its version here, the one this Filament was tested with, and a check readying that one for the next Filament.
            runs: "0.93.0", tested: "0.99.0", update: "0.100.0",
            updates: { checking: "0.100.0", checkingFor: "0.9.88", waiting: { version: "0.99.0", asked: false }, ahead: null, failed: null },
            // What of a change of a chat's model or effort its running turn follows (coding-agents.js `inTurn`).
            inTurn: ["model", "effort"],
          },
          // Every account of it off: the agent is off itself (coding-agents.js `stateOf`).
          { id: "codex", name: "Codex", state: "off", primary: "codex", upstreams: ["codex"] },
        ],
      }),
      "GET /agent-accounts": () => ({
        agents: [
          // Its Default, turned off and signed out: first in the list, as Settings has it.
          { upstream: "claude-code", name: "Claude Code", label: "Default", off: true, account: { signedOut: true, identity: { kind: "none", label: "Not logged in" } } },
          work,
          spare,
          { upstream: "codex", name: "Codex", label: "Default", off: true, account: { identity: { kind: "account", label: "bo@x" } } },
        ],
      }),
      "POST /agent-accounts/claude-code-work/check": () => ({ agent: work }),
      "POST /agent-accounts/claude-code-spare/check": () => ({ agent: spare }),
      "POST /agent-accounts/claude-code-work/sign-out": () => ({ ok: true }),
    });
    try {
      const st = (await run(f.dir, ["status"])).out.join("\n");
      assert.match(st, /\n {2}agents {2}: Claude Code — signed in: Work \(Claude Team · team\) · Default off · Api Key not signed in; Codex — off\n/);
      const list = await run(f.dir, ["agents"]);
      assert.equal(list.code, EXIT.ok);
      assert.match(list.out.join("\n"), /claude-code {2}Claude Code {2}connected {2}0\.93\.0 \(tested: 0\.99\.0\) {2}model, effort {2}Work \(Claude Team · team\) · Default off · Api Key not signed in\n/);
      // (fails before: yes — nothing said what of a change of a chat's model or effort an agent's running turn follows)
      assert.match(list.out.join("\n"), /\ncodex +Codex +off +next turn\n/, "an entry that says none: its next turn");
      // (fails before: yes — the list said no version, and nothing of Filament's own updates of an agent)
      assert.match(list.out.join("\n"), /\nClaude Code: checking 0\.100\.0, which Filament 0\.9\.88 was tested with, for when that Filament runs\.\n/);
      assert.match(list.out.join("\n"), /Claude Code's accounts — --account <name> picks one for sign-in, check and sign-out:\n {2}Default {2}off — Filament does not use it\n {2}Work {5}Claude Team · team\n {2}Api Key {2}not signed in/);
      assert.doesNotMatch(list.out.join("\n"), /sign-in claude-code/, "no sign-in asked of an agent with an account on signed in");
      const listed = JSON.parse((await run(f.dir, ["agents", "--json"])).out.join("\n"));
      assert.deepEqual(listed.find((/** @type {any} */ x) => x.id === "claude-code").accounts.map((/** @type {any} */ a) => [a.label, a.off, a.signedIn]), [["Default", true, ""], ["Work", false, "Claude Team · team"], ["Api Key", false, ""]]);
      const cc = listed.find((/** @type {any} */ x) => x.id === "claude-code");
      assert.deepEqual([cc.version, cc.tested, cc.update, cc.updates.checkingFor], ["0.93.0", "0.99.0", "0.100.0", "0.9.88"]);
      const check = await run(f.dir, ["agents", "check", "claude-code"]);
      assert.equal(check.code, EXIT.ok, check.err.join("\n"));
      assert.deepEqual(check.out, ["Claude Code · Default is off: Filament does not use it (Settings › Coding agents turns it on).", "Claude Code · Work is signed in: Claude Team · team.", 'Claude Code · Api Key is not signed in: filament agents sign-in claude-code --account "Api Key".']);
      // One account named keeps its name in the line to run (the review of b416debc8), and one off is never read.
      const one = await run(f.dir, ["agents", "check", "claude-code", "--account", "api key"]);
      assert.deepEqual([one.code, one.out], [EXIT.needsPerson, ['Claude Code · Api Key is not signed in: filament agents sign-in claude-code --account "Api Key".']]);
      const off = await run(f.dir, ["agents", "check", "claude-code", "--account", "default"]);
      assert.deepEqual([off.code, off.out], [EXIT.ok, ["Claude Code · Default is off: Filament does not use it (Settings › Coding agents turns it on)."]]);
      assert.deepEqual((await run(f.dir, ["agents", "check", "codex"])).out, ["Codex is off: Filament does not use it (Settings › Coding agents turns it on)."]);
      assert.ok(!f.came.some((c) => c.path === "/agent-accounts/claude-code/check" || c.path === "/agent-accounts/codex/check"), "an account turned off is not read");
      // One account to sign out or in, named — never one guessed among several, nor one turned off signed in.
      const out = await run(f.dir, ["agents", "sign-out", "claude-code"]);
      assert.deepEqual([out.code, out.err.join("\n")], [EXIT.usage, 'filament agents: Claude Code has 3 accounts: name one with --account Default | Work | "Api Key"']);
      const into = await run(f.dir, ["agents", "sign-in", "claude-code"]);
      assert.deepEqual([into.code, into.err.join("\n")], [EXIT.usage, 'filament agents: Claude Code has 2 accounts on: name one with --account Work | "Api Key"'], "a sign-in is for one of those on");
      const intoOff = await run(f.dir, ["agents", "sign-in", "claude-code", "--account", "Default"]);
      assert.deepEqual([intoOff.code, intoOff.err.join("\n")], [EXIT.needsPerson, "filament agents: Claude Code · Default is off: Filament does not use it — Settings › Coding agents turns one on, then sign it in"]);
      assert.ok(!f.came.some((c) => /sign-(in|out)$/.test(c.path)), "nothing signed in or out");
      const named = await run(f.dir, ["agents", "sign-out", "claude-code", "--account", "work"]);
      assert.deepEqual([named.code, named.out], [EXIT.ok, ["Claude Code · Work is signed out."]]);
      assert.ok(f.came.some((c) => c.method === "POST" && c.path === "/agent-accounts/claude-code-work/sign-out"));
    } finally {
      await f.close();
    }
  });

  test("agents order reviews local account changes without clearing paid blocks or granting payment", async () => {
    const old = { order: ["home", "office"], monthlyLimitCents: 0, onPaymentDenied: "stop" };
    let policy = old;
    const writes = /** @type {any[]} */ ([]);
    const f = await fakeFilament({
      "GET /agent-accounts": () => ({ agents: ["home", "office", "retired"].map((upstream) => ({
        agent: "codex", upstream, off: upstream !== "home", priority: { policy, failover: false, askHandoff: true, payment: { review: "private-handle" } },
      })) }),
      "PUT /account-priorities/codex": (body) => {
        writes.push(body);
        policy = body.policy;
        return { agent: "codex", policy };
      },
    });
    try {
      /** @param {...string} args */
      const order = (...args) => run(f.dir, ["agents", "order", "codex", ...args, "--json"]);
      const current = await order();
      assert.equal(current.code, EXIT.ok, current.err.join("\n"));
      assert.equal(JSON.parse(current.out[0]).paidBlocked, true);
      assert.doesNotMatch(current.out[0], /private-handle/);
      const limits = await run(f.dir, ["agents", "limits", "--json"]);
      assert.equal(JSON.parse(limits.out[0]).priorities[0].paidBlocked, true);
      const review = await order("set", "office", "home");
      assert.equal(review.code, EXIT.needsPerson);
      assert.equal(JSON.parse(review.out[0]).needsPerson, true);
      for (const invalid of [["set", "home", "home"], ["set", "unknown"], ["set", "retired"], ["paid", "allow"], ["set"], ["disable", "office"]])
        assert.notEqual((await order(...invalid, "--yes")).code, EXIT.ok);
      assert.equal(writes.length, 0);
      const next = { ...old, order: ["office", "home"] };
      assert.equal((await order("set", ...next.order, "--yes")).code, EXIT.ok);
      assert.deepEqual(writes[0], { was: old, policy: next });
      assert.equal((await order("paid", "review", "--yes")).code, EXIT.ok);
      const changed = { order: next.order, onPaymentDenied: "stop", blockPaid: false };
      assert.deepEqual(writes[1], { was: next, policy: changed });
      assert.equal((await order("paid", "block", "--yes")).code, EXIT.ok);
      assert.equal((await order("denied", "skip", "--yes")).code, EXIT.ok);
      assert.equal((await order("return", "on", "--yes")).code, EXIT.ok);
      assert.deepEqual(writes[4].policy, { ...changed, blockPaid: true, onPaymentDenied: "skip", returnToPrimary: true });
      assert.equal((await order("disable", "--yes")).code, EXIT.ok);
      assert.equal(writes[5].policy, null);
    } finally {
      await f.close();
    }
  });

  test("agents order respects a desktop decision and never retries a stale order", async () => {
    for (const status of [403, 409]) {
      const f = await fakeFilament({
        "GET /agent-accounts": () => ({ agents: [{ agent: "codex", upstream: "work", priority: { policy: null } }] }),
        "PUT /account-priorities/codex": (body, res) => {
          res.statusCode = status;
          return { error: "Check your order.", press: status === 403 };
        },
      });
      try {
        const result = await run(f.dir, ["agents", "order", "codex", "set", "work", "--yes", "--json"]);
        if (status === 403) {
          assert.equal(result.code, EXIT.needsPerson);
          const review = JSON.parse(result.out[0]);
          assert.equal(review.applied, false);
          assert.match(review.review, /Accounts & limits/);
        } else assert.notEqual(result.code, EXIT.ok);
        assert.equal(f.came.filter((c) => c.method === "PUT").length, 1);
      } finally {
        await f.close();
      }
    }
  });

  test("agents revoke-paid uses the exact connection, verifies the result and keeps review details private", async () => {
    const payment = { billing: "extra", until: Date.now() + 60_000, busy: true, review: "private-handle" };
    const f = await fakeFilament({
      "GET /agent-accounts": () => ({ agents: [
        { agent: "codex", upstream: "home", priority: { payment } },
        { agent: "codex", upstream: "office", priority: { payment } },
      ] }),
      "DELETE /agent-accounts/office/payment": () => ({ payment: { ...payment, until: null } }),
      "DELETE /agent-accounts/home/payment": () => ({ payment }),
    });
    try {
      /** @param {...string} args */
      const revoke = (...args) => run(f.dir, ["agents", "revoke-paid", ...args, "--json"]);
      for (const args of [[], ["codex"], ["off"], ["office", "home"], ["home", "--account", "Work"]])
        assert.equal((await revoke(...args)).code, EXIT.usage);
      assert.equal(f.came.filter((r) => r.method === "DELETE").length, 0);
      const result = await revoke("office");
      assert.equal(result.code, EXIT.ok, result.err.join("\n"));
      assert.deepEqual(JSON.parse(result.out.join("")), { upstream: "office", until: null, busy: true });
      assert.doesNotMatch(result.out.join(""), /private-handle/);
      assert.equal((await revoke("home")).code, EXIT.failed);
      const human = await run(f.dir, ["agents", "revoke-paid", "office"]);
      assert.match(human.out.join("\n"), /office.*paid turn is still active.*already.*cost/i);
      assert.equal(f.came.filter((r) => r.method === "DELETE").length, 3);
      assert.ok(f.came.every((r) => ["GET", "DELETE"].includes(r.method)));
    } finally {
      await f.close();
    }
  });

  test("agents limits and preview show the route, including payment status, without exposing the approval handle", async () => {
    const policy = { order: ["home", "office"], returnToPrimary: true, onPaymentDenied: "stop" };
    const priority = { policy, failover: true, askHandoff: true };
    const calls = /** @type {any[]} */ ([]);
    const until = Date.now() - 120000;
    const f = await fakeFilament({
      "GET /agent-accounts": () => ({ agents: [
        { agent: "codex", upstream: "home", priority: { ...priority, payment: { billing: "plan" } } },
        { agent: "codex", upstream: "office", priority: { ...priority, payment: { billing: "metered", until, remainingMs: 120000, review: "private-handle" } } },
      ] }),
      "POST /account-priorities/codex/preview": (body) => {
        calls.push(body);
        const chosen = { upstream: "office", billing: "metered" };
        return { model: "codex/test", active: false, current: "home", backup: "second",
          rows: [{ upstream: "home", reason: "Plan spent" }, chosen, { upstream: "second", billing: "plan" }], chosen };
      },
    });
    try {
      const limits = await run(f.dir, ["agents", "limits", "--json"]);
      assert.doesNotMatch(limits.out.join(""), /private-handle/);
      const order = JSON.parse(limits.out.join("")).priorities[0];
      assert.deepEqual(order.order, policy.order);
      assert.equal(order.accounts[1].until, until);
      assert.match((await run(f.dir, ["agents", "limits"])).out.join("\n"), /home → office[\s\S]*metered.*approved/i);
      const preview = await run(f.dir, ["agents", "preview", "codex", "chat", "session-1"]);
      assert.equal(preview.code, EXIT.ok, preview.err.join("\n"));
      assert.match(preview.out.join("\n"), /manual[\s\S]*would use office[\s\S]*Plan spent/i);
      assert.match(preview.out.join("\n"), /Current account · home[\s\S]*Next eligible backup now · second/);
      const json = await run(f.dir, ["agents", "preview", "codex", "model", "codex/test", "--json"]);
      assert.equal(JSON.parse(json.out.join("")).chosen.upstream, "office");
      assert.equal((await run(f.dir, ["agents", "preview", "codex", "chat"])).code, EXIT.usage);
      assert.deepEqual(calls, [{ session: "session-1" }, { model: "codex/test" }]);
    } finally {
      await f.close();
    }
  });

  test("agents limits: every account on, where its plan stands and what moves it on, and how many can run a turn now", async () => {
    const now = Date.now();
    const win = (/** @type {any} */ o) => ({ id: "five", kind: "session", label: "5-hour", usedPercent: 40, resetsAt: now + 2 * 3_600_000 + 60_000, state: "ok", ...o });
    const id = (/** @type {string} */ label) => ({ kind: "account", label, plan: "max" });
    const rows = [
      { upstream: "claude-code", agent: "claude-code", name: "Claude Code", label: "Default", account: { identity: id("ada@x"), windows: [win({ id: "opus", label: "Weekly · Opus", usedPercent: 81, state: "warning", resetsAt: now + 3 * 86_400_000 })], fullest: "opus", spent: false } },
      { upstream: "claude-code-work", agent: "claude-code", name: "Claude Code · Work", label: "Work", added: true, account: { identity: id("ada@n"), windows: [win({ usedPercent: 100, state: "spent", resetsAt: now + 39 * 60_000 })], fullest: "five", spent: true, freeAt: now + 39 * 60_000 } },
      { upstream: "claude-code-spare", agent: "claude-code", name: "Claude Code · Api Key", label: "Api Key", added: true, account: { signedOut: true, identity: { kind: "none" } } },
      { upstream: "codex", agent: "codex", name: "Codex", label: "Default", account: { identity: id("bo@x"), windows: [win({ id: "primary", usedPercent: 22 })], fullest: "primary", spent: false } },
      { upstream: "cursor-sdk", agent: "cursor", name: "Cursor", label: "Default", account: { identity: id("bo@x"), windows: [], fullest: null, spent: false, noWindows: "Cursor doesn't publish its plan's limits" } },
      { upstream: "ag", agent: "antigravity-acp", name: "Antigravity", label: "Default", account: { identity: id("bo@g"), windows: [win({ id: "pro", label: "Gemini Pro", usedPercent: 100, state: "spent", models: ["gemini-3.1-pro"] })], fullest: "pro", spent: false } },
      { upstream: "grok", agent: "grok-build", name: "Grok Build", label: "Default", account: null },
      { upstream: "qoder", agent: "qoder", name: "Qoder", label: "Default", off: true, account: { identity: id("q@x"), windows: [], spent: true } },
      // (fails before: yes — the review of x106: an account whose agent's program isn't on this computer could run, it said)
      { upstream: "kiro", agent: "kiro", name: "Kiro", label: "Default", here: false, account: { identity: id("k@x"), windows: [win({ usedPercent: 10 })], fullest: "five", spent: false } },
    ];
    const f = await fakeFilament({ "GET /agent-accounts": () => ({ agents: rows }) });
    try {
      const r = await run(f.dir, ["agents", "limits"]);
      assert.equal(r.code, EXIT.ok, r.err.join("\n"));
      assert.deepEqual(r.out.join("\n").split("\n").map((l) => l.replace(/ {2,}/g, " | ")), [
        "ACCOUNT | NOW | PLAN",
        "Claude Code | can run, near its limit | Weekly · Opus 81%, near its limit, resets in 3 days",
        "Claude Code · Work | spent | 5-hour spent: free again in 39 min",
        'Claude Code · Api Key | signed out | nobody is signed in: filament agents sign-in claude-code --account "Api Key"',
        "Codex | can run | 5-hour 22%, resets in 2 h 1 min",
        "Cursor | can run | Cursor doesn't publish its plan's limits",
        "Antigravity | can run, near its limit | Gemini Pro spent for gemini-3.1-pro, the others have room, resets in 2 h 1 min",
        "Grok Build | nothing said yet: filament agents check grok-build reads it",
        "Kiro | not installed here | its program isn't on this computer: filament agents install kiro",
        "",
        "4 of 7 accounts can run a turn now.",
      ], "Qoder, turned off, is no account on; Grok, not heard from, counts in none; Kiro, its program gone, in the count and not among those that can run");
      const j = JSON.parse((await run(f.dir, ["agents", "limits", "--json"])).out.join("\n"));
      assert.deepEqual([j.ready, j.on], [4, 7]);
      assert.deepEqual(j.accounts.map((/** @type {any} */ x) => [x.upstream, x.state]), [["claude-code", "near"], ["claude-code-work", "spent"], ["claude-code-spare", "out"], ["codex", "ready"], ["cursor-sdk", "ready"], ["ag", "near"], ["grok", "unknown"], ["kiro", "gone"]]);
      assert.deepEqual(j.accounts[1].freeAt, now + 39 * 60_000);
      assert.deepEqual(j.accounts[3].window, { label: "5-hour", usedPercent: 22, resetsAt: now + 2 * 3_600_000 + 60_000 });
    } finally {
      await f.close();
    }
    // A plan the agent said stopped, no window to show it, nothing frees it at a time; extra usage that pays past a spent window.
    assert.deepEqual(limitOf({ upstream: "codex", account: { identity: id("bo@x"), windows: [], spent: true, freeAt: null, reached: "credits_depleted" } }, { several: false, now }), { state: "spent", window: null, freeAt: null, words: "the plan stopped its turns" });
    assert.equal(limitOf({ upstream: "cc", account: { identity: id("a@x"), windows: [win({ usedPercent: 100, state: "spent" })], fullest: "five", spent: false, extraCovers: true } }, { several: false, now }).words, "5-hour spent, extra usage pays past it, resets in 2 h 1 min");
    // Antigravity's groups each spent, where they bound every model it runs: no one window says it.
    const groupsSpent = { identity: id("bo@g"), windows: [win({ id: "pro", label: "Gemini Pro", usedPercent: 100, state: "spent", models: ["gemini-*"], resetsAt: now + 60 * 60_000 }), win({ id: "3p", label: "Claude and GPT", usedPercent: 100, state: "spent", models: ["claude-*", "gpt-*"] })], fullest: "3p", spent: true, freeAt: now + 60 * 60_000 };
    assert.deepEqual(limitOf({ upstream: "ag", account: groupsSpent }, { several: false, now }).words, "every model group spent: one has room again in 1 h");
    assert.deepEqual(limitsOf([{ upstream: "x", off: true }]), { accounts: [], ready: 0, on: 0 });
    // (fails before: yes — the outside review of 12-03: an agent never installed and never heard from was told to run
    // `agents check`, which reads nothing of a program that isn't here)
    assert.deepEqual(limitOf({ upstream: "kiro", agent: "kiro", here: false, account: { identity: null, identitySource: null } }, { several: false, now }), { state: "gone", window: null, freeAt: null, words: "its program isn't on this computer: filament agents install kiro" });
    assert.equal(limitOf({ upstream: "kiro", agent: "kiro", here: false }, { several: false, now }).state, "gone", "no account read at all");
    const none = await fakeFilament({ "GET /agent-accounts": () => ({ agents: [] }) });
    try {
      assert.deepEqual((await run(none.dir, ["agents", "limits"])).out, ["No coding agent account is on: filament agents lists the agents, and agents connect <id> lets Filament run one."]);
    } finally {
      await none.close();
    }
  });

  // (fails before: yes — over SSH the command offered Codex's page way first, whose page comes back to Filament's own
  // computer alone: the swarm's review of 11-10)
  test("agents sign-in where no page comes back here (SSH): a way that finishes from a browser elsewhere comes first", async () => {
    const codex = { upstream: "codex", name: "Codex", label: "Default", off: false, account: { signedOut: true, identity: { kind: "none" } } };
    const ways = [
      { id: "chatgpt", name: "ChatGPT", description: "in this computer's browser", kind: "browser" },
      { id: "chatgpt-code", name: "ChatGPT on another device", description: "type the code", kind: "browser", far: true },
      { id: "api-key", name: "OpenAI API key", description: "paste a key", kind: "key", label: "OpenAI API key" },
    ];
    const f = await fakeFilament({
      "GET /coding-agents": () => ({ entries: [{ id: "codex", name: "Codex", state: "connected", primary: "codex", upstreams: ["codex"] }] }),
      "GET /agent-accounts": () => ({ agents: [codex] }),
      "POST /agent-accounts/codex/sign-in": () => ({ choose: ways }),
    });
    const was = process.env.SSH_CONNECTION;
    try {
      process.env.SSH_CONNECTION = "10.0.0.2 50000 10.0.0.1 22";
      const far = await run(f.dir, ["agents", "sign-in", "codex"]);
      assert.deepEqual([far.code, far.err.join("\n")], [EXIT.needsPerson, "filament agents: Codex signs in more than one way: give --way, one of chatgpt-code, chatgpt, api-key"]);
      delete process.env.SSH_CONNECTION;
      if (process.platform === "win32" || process.platform === "darwin") {
        const here = await run(f.dir, ["agents", "sign-in", "codex"]);
        assert.equal(here.err.join("\n"), "filament agents: Codex signs in more than one way: give --way, one of chatgpt, chatgpt-code, api-key", "with a screen here, as the agent lists them");
      }
    } finally {
      if (was === undefined) delete process.env.SSH_CONNECTION;
      else process.env.SSH_CONNECTION = was;
      await f.close();
    }
  });

  test("an agent's run sees no part of a key: status and keys say set, settings get leaves the masked ones out", async () => {
    const f = await fakeFilament(
      {
        "GET /start": () => ({ connected: { ok: true, models: 1 }, memory: { enabled: true, installed: true, summarizer: "auto", learnsWith: null, whyNone: "no model can answer" } }),
        "GET /upstreams": () => ({ upstreams: [{ id: "anthropic", name: "Anthropic", enabled: true, key: { stored: true, masked: "sk-a…vwAA" }, provider: { keyless: false } }] }),
      },
      { config: { server: { port: 1, inboundKeysMasked: ["fil-…9f2c"] }, upstreams: [{ id: "anthropic", apiKeyMasked: "sk-a…vwAA" }] } },
    );
    try {
      const st = await run(f.dir, ["status"]);
      const all = [st.out.join("\n"), (await run(f.dir, ["keys", "--json"])).out.join("\n"), (await run(f.dir, ["settings", "get", "server"])).out.join("\n"), (await run(f.dir, ["settings", "get", "upstreams"])).out.join("\n")].join("\n");
      assert.ok(!/vwAA|9f2c|Masked/.test(all), all);
      assert.match(st.out.join("\n"), /\n {2}keys {4}: anthropic \(set\)\n/);
      assert.match(st.out.join("\n"), /\n {2}memory {2}: on, learning with no model \(no model can answer\)$/, "auto is no model it learns with");
    } finally {
      await f.close();
    }
  });

  // (fails before: yes — the review of m1: with memory's model not set, status named the newest chat's model as the one
  // memory learns with, though each chat learns on its own)
  test("status: memory's model not set says each chat's own; one set is named", async () => {
    let memory = { enabled: true, installed: true, summarizer: "", learnsWith: "glm-5.3", chosen: true, whyNone: null };
    const f = await fakeFilament({ "GET /start": () => ({ connected: { ok: true, models: 1 }, memory }), "GET /upstreams": () => ({ upstreams: [] }) }, { config: { server: { port: 1 } } });
    try {
      assert.match((await run(f.dir, ["status"])).out.join("\n"), /\n {2}memory {2}: on, automatic learning through eligible providers \(glm-5\.3 outside a chat\)$/);
      memory = { ...memory, summarizer: "grok-4.6", learnsWith: "grok-4.6", chosen: false };
      assert.match((await run(f.dir, ["status"])).out.join("\n"), /\n {2}memory {2}: on, learning with grok-4\.6$/);
    } finally {
      await f.close();
    }
  });

  test("help: alone, the commands; a key piped in at a terminal is refused, as it would show", async () => {
    /** @type {string[]} */
    const out = [];
    assert.equal(await runCli(["help"], { dataDir: tmpdir(), out: (s) => out.push(s), err: () => {} }), EXIT.ok);
    assert.match(out.join("\n"), /^Usage: filament <command>[\s\S]*\n {2}keys /);
    // (fails before: yes — fxsi's left: the key's question prints a star for each character, and the words said
    // "typed with nothing shown")
    assert.match(out.join("\n"), /add one \(typed as stars\)/);
    assert.ok(!out.join("\n").includes("nothing shown"), out.join("\n"));
    const f = await fakeFilament({ "GET /providers": () => ({ providers: [{ id: "anthropic", name: "Anthropic", prefix: "anthropic", plans: [] }] }) });
    try {
      /** @type {string[]} */
      const err = [];
      const input = /** @type {any} */ (Readable.from([]));
      input.isTTY = true;
      const code = await runCli(["keys", "add", "anthropic", "--key-stdin"], { dataDir: f.dir, term: /** @type {any} */ ({ input, output: new PassThrough(), tty: false }), out: () => {}, err: (s) => err.push(s) });
      assert.equal(code, EXIT.usage);
      assert.match(err.join("\n"), /--key-stdin reads a key piped in[^\n]*: at a terminal, leave it out and type the key: it shows as stars$/);
    } finally {
      await f.close();
    }
  });
});

// (fails before: yes — a secret's question at a terminal that closed never settled, and the command waited on nothing:
// the swarm's review of 11-10)
test("a secret's question ends the command (Stopped., exit 130) where the terminal goes before an answer, as a line's does", async () => {
  const input = /** @type {any} */ (new PassThrough());
  input.setRawMode = () => input;
  const term = /** @type {any} */ ({ input, output: new PassThrough(), tty: true });
  const asked = askSecret(term, "OpenAI API key:");
  input.write("sk-par");
  input.end();
  const out = await Promise.race([asked.then(() => "answered", (/** @type {any} */ e) => e), new Promise((r) => setTimeout(() => r("still waiting"), 2000))]);
  assert.ok(out instanceof CliError, String(out));
  assert.deepEqual([out.message, out.code], ["Stopped.", EXIT.interrupted]);
});

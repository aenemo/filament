// @ts-check
// What keeps a coding agent's turn going as it would end, for an agent whose session runs no hook of Filament's then
// (s4-turnend): the person's turn-end hooks (TE-06) and its tasks left running with nothing at work on them (TE-07) go
// with the prompt its turn's end sends, in the same turn, as Claude's Stop hook's block says them (app/acp-turn.js
// `EndSaid`, `owed`) — each once a turn. And the chat's background news (MT-06) rides Filament's next tool answer to an
// agent whose words ride that answer's end, as Claude's hook after a call carries it. Antigravity: the fake through a
// program named agy (fixtures/fake-acp-agent.mjs under FAKE_ACP_AGY); Codex without hooks: fixtures/fake-codex-app-
// server.mjs under FAKE_CODEX_HOOKS=0.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURES, parseSse, startApp, copyFakeAcp } from "./helpers/app.js";
import { CHECK_WAKE_LINE } from "../src/app/sessions/wake.js";
import { besideIn } from "./helpers/fake-calls.js";
import { removeDirs, until } from "./helpers/wait.js";
import { idleAtEndLine } from "../src/core/task-graph.js";
import { keepComeBack, peekShellExits, runningShellsOf, stopShell } from "../src/adapters/tools/hands.js";
import { NODE } from "./helpers/runtime.js";

const FAKE_ACP = join(FIXTURES, "fake-acp-agent.mjs");
const FAKE_CODEX = join(FIXTURES, "fake-codex-app-server.mjs");
/** The test hook, its words after it. @param {string} args */
const hook = (args) => `node "${join(FIXTURES, "hook.mjs")}" ${args}`;
const LEXER = { action: "add", goal: "Ship the lexer", tasks: [{ id: "t1", name: "Write the lexer" }] };

describe("a turn that would end keeps going for an agent with no Stop hook (s4-turnend)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-turn-end-"));
  const projDir = join(root, "project");
  const ticks = join(root, "ticks");
  const logs = { agy: join(root, "agy-prompts.jsonl"), codex: join(root, "codex-calls.jsonl") };
  /** The fake beside a program named `name`, as the catalogue knows the agent by it (an npm shim on Windows). @param {string} name */
  const programNamed = (name) => {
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
  before(async () => {
    mkdirSync(projDir);
    mkdirSync(ticks);
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "agycli", name: "Antigravity", type: "acp", acp: { command: programNamed("agy"), args: [], env: { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_TICK_DIR: ticks, FAKE_ACP_LOG: logs.agy }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "plain", name: "Codex", type: "codex", acp: { command: NODE, args: [FAKE_CODEX], env: { FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_CALLS: logs.codex, FAKE_CODEX_HOOKS: "0", FAKE_CODEX_TICK_DIR: ticks }, cwdDefault: projDir, permissions: "allow-all" } },
        ];
        cfg.routes = ["agycli", "plain"].map((u) => ({ match: `${u}/*`, upstream: u, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /** A harness session on a model. @param {string} model @param {any} [settings] */
  const session = async (model, settings) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain", ...(settings ? { settings } : {}) } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** A harness turn, as the page sends one: its run's id and its reply, to come. @param {string} id @param {string} content @param {string} [model] */
  const turn = async (id, content, model) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, ...(model ? { sendAsIs: true, settingsPatch: { model: { name: model } } } : {}), stream: true, runEvents: true } });
    if (res.status !== 200) assert.fail(`${res.status}: ${await res.text()}`);
    return { runId: String(res.headers.get("x-filament-request-id")), body: res.text() };
  };
  /** A turn that must end: its run's id, once it did. @param {string} id @param {string} content @param {string} [model] */
  const ended = async (id, content, model) => {
    const t = await turn(id, content, model);
    await t.body;
    return t.runId;
  };
  /** The turn's record notes, once written. @param {string} runId @returns {Promise<string[]>} */
  const notesOf = async (runId) => {
    const rec = await until(async () => {
      const r = await shim.record(runId);
      return r?.acp?.run ? r : null;
    }, "the turn's record");
    return [...(rec.changes || []), ...(rec.priorChanges || [])].map(String);
  };
  /** @param {string} file @returns {any[]} */
  const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  /** What Antigravity was prompted with, in order, from `from` on. @param {number} from */
  const agyPrompts = (from) => lines(logs.agy).slice(from).map((p) => String(p.text));
  /** What Codex was prompted with, a turn of its thread each, from `from` on. @param {number} from */
  const codexPrompts = (from) =>
    lines(logs.codex)
      .slice(from)
      .filter((c) => c.method === "turn/start")
      .map((c) => (c.params?.input || []).filter((/** @type {any} */ i) => i.type === "text").map((/** @type {any} */ i) => i.text).join(""));
  /** The agent's next call: made once the file is gone. */
  const tick = async () => {
    writeFileSync(join(ticks, "tick"), "");
    await until(() => !existsSync(join(ticks, "tick")) || null, "the agent's next call");
  };
  /** The words of a reply's text blocks, rebuilt from its stream. @param {string} body */
  const wordsOf = (body) => {
    /** @type {string[]} */
    const texts = [];
    for (const { event, data } of parseSse(body)) {
      if (event === "filament_run") continue;
      if (data?.type === "content_block_start" && data.content_block.type === "text") texts[data.index] = data.content_block.text || "";
      else if (data?.type === "content_block_delta" && data.delta.type === "text_delta") texts[data.index] += data.delta.text;
    }
    return texts.filter((t) => t !== undefined).join("");
  };

  // (fails before: yes — TE-06: the person's turn-end hooks ran only by a Stop hook, which agy takes none of)
  test("Antigravity: a turn-end hook that blocks keeps its turn going with its words, with the prompt its turn's end sends, once a turn", async () => {
    const cmd = hook("block run the tests first");
    const id = await session("agycli/gemini-3.8-flash-high", { hooks: [{ on: "turn-end", command: cmd }] });
    const from = lines(logs.agy).length;
    const runId = await ended(id, "hello");
    const said = agyPrompts(from);
    assert.equal(said.length, 2, said.join("\n----\n"));
    assert.ok(said[1].includes(`[Filament turn-end hook \`${cmd}\` → block, exit 0]\nrun the tests first`), said[1]);
    assert.ok((await notesOf(runId)).includes("acp: Antigravity's turn went on with Filament's prompt as its turn ended (1 turn-end hook block)"));
    // Once a turn: the next turn's end blocks once more, and no more.
    const again = lines(logs.agy).length;
    await ended(id, "two");
    assert.equal(agyPrompts(again).length, 2);
  });

  // (fails before: yes — TE-07: tasks left running with nothing at work on them were said only by a Stop hook)
  test("Antigravity: its task left running with nothing at work on it is told with the prompt its turn's end sends, once", async () => {
    const id = await session("agycli/gemini-3.8-flash-high");
    await ended(id, `~mcpcall tasks ${JSON.stringify(LEXER)}`);
    const from = lines(logs.agy).length;
    const runId = await ended(id, `~mcpcall tasks ${JSON.stringify({ action: "start", ids: ["t1"] })}`);
    const said = agyPrompts(from);
    assert.equal(said.length, 2, said.join("\n----\n"));
    assert.ok(said[1].includes(idleAtEndLine([{ id: "t1", name: "Write the lexer" }])), said[1]);
    assert.ok((await notesOf(runId)).includes("acp: Antigravity's tasks of its own were left running with nothing at work on them as its turn would end (t1) — told with Filament's prompt as its turn ended, once"));
    const again = lines(logs.agy).length;
    await ended(id, "two");
    assert.equal(agyPrompts(again).length, 1, "once a task");
  });

  // (fails before: yes — MT-06: agy takes no hook after a call, and the chat's background news waited for its turn's end)
  test("Antigravity: the lines a command's watch caught and the time it set to come back, while it works, go with Filament's next tool answer to it", async () => {
    const id = await session("agycli/gemini-3.8-flash-high");
    const owner = { session: id, agent: null };
    // A server that prints its ready line once the test lets it, and runs on: started a turn before, with its watch.
    const go = join(root, "ready-gate");
    const start = { command: `node -e "const f=require('fs');const t=setInterval(()=>{if(f.existsSync(process.argv[1])){clearInterval(t);console.log('SERVER READY');setInterval(()=>{},1000)}},20)" "${go.replace(/\\/g, "/")}"`, description: "Serve it", watch: "SERVER READY" };
    const started = wordsOf(await (await turn(id, `~mcpcall background_command ${JSON.stringify(start)}`)).body);
    assert.match(started, /mcp:[^]*bg_/, started);
    try {
      const t = await turn(id, `~agysteer ~agycall tasks ${JSON.stringify({ action: "show" })}`);
      await until(async () => (await (await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/events?since=0&limit=5000`)).json()).events.some((/** @type {any} */ e) => e.type === "round-start") || null, "agy to work");
      keepComeBack(id, { id: "te-mt06", at: Date.now() + 50, setAt: Date.now() - 10 * 60_000, note: "look at the build" });
      writeFileSync(go, "");
      await until(() => ["lines", "wake"].every((k) => peekShellExits(owner).some((x) => x.kind === k)) || null, "the watched line and the come-back");
      await tick();
      const stop = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "note", text: "then stop", from: "harness" } });
      assert.equal(stop.status, 200, await stop.clone().text());
      await tick();
      const words = wordsOf(await t.body);
      const answer = /mcp:No graph yet[^]*?(?= heard:| mcp:|$)/.exec(words)?.[0] || "";
      assert.match(answer, /printed a line you watch for[^]*SERVER READY/, words);
      assert.match(answer, /\[Filament: the time you set has come[^]*look at the build/, words);
      assert.deepEqual(peekShellExits(owner), [], "told: nothing waits for the chat's next turn");
      assert.ok((await notesOf(t.runId)).some((n) => /^acp: .* told to Antigravity with Filament's next tool answer to it$/.test(n)));
    } finally {
      for (const r of runningShellsOf(id)) await stopShell(r.id, owner).catch(() => {});
    }
  });

  test("Codex receives a queued report before the person's words and a wake with no user input", async () => {
    const id = await session("plain/gpt-6-astra");
    const tell = (text, wakes) => /** @type {any} */ (shim.app).subagents.tell(id, {
      text, from: "", description: "the task graph", spends: [], wrote: false, wakes, about: "check",
    });
    await ended(id, "start");
    const from = lines(logs.codex).length;
    const person = "[Filament: a background command has ended] is what I wrote";
    const report = "the first report";
    const literal = '<filament-memory kind="turn">a report quoting memory markup</filament-memory>';
    tell(literal, false);
    tell(report, false);
    await ended(id, person);
    assert.deepEqual(codexPrompts(from), [person]);
    const before = besideIn(logs.codex).at(-1);
    assert.ok(before && before.includes(report) && before.includes(literal) && !before.includes(person));
    const verdict = "the second report";
    tell(verdict, true);
    await until(() => codexPrompts(from).length >= 2 && !shim.app.sessions.running().includes(id), "the check's wake to finish");
    assert.deepEqual(codexPrompts(from), [person, ""]);
    const notice = besideIn(logs.codex).at(-1);
    assert.ok(notice && notice.indexOf(verdict) >= 0 && notice.indexOf(CHECK_WAKE_LINE) > notice.indexOf(verdict), notice);
  });

  // (fails before: yes — the lead's carry budget (lt_bbfca196 1(b)): one message carried all that waited; and its line is
  // Filament's own words, which ride Codex's developer items as the reports do, never the person's user input)
  test("Codex: what waits past one message's budget is said in Filament's line beside the reports, never as the person's words, and the next turn carries it", async () => {
    const id = await session("plain/gpt-6-astra", { context: { compaction: { thresholdPercent: 10 } } });
    await ended(id, "start");
    const big = (/** @type {string} */ k) => `[Filament: ${k} is done]\n${Array.from({ length: 1200 }, (_, i) => `${k} line ${i}: ${"abcdefghij".repeat(3)}`).join("\n")}`;
    for (const k of ["CA", "CB"]) /** @type {any} */ (shim.app).subagents.tell(id, { text: big(k), from: "", description: "the task graph", spends: [], wrote: false, wakes: false });
    const from = lines(logs.codex).length;
    await ended(id, "first");
    await ended(id, "second");
    assert.deepEqual(codexPrompts(from), ["first", "second"], "the person's words alone ride the user input");
    const [one, two] = besideIn(logs.codex).slice(-2);
    assert.ok(one.includes("CA line 0:") && !one.includes("CB line 0:"), one.slice(0, 200));
    assert.ok(one.endsWith("[Filament: 1 more report waits; your next turn carries it.]"), one.slice(-200));
    assert.ok(two.includes("CB line 0:") && !two.includes("more report"), two.slice(-200));
  });

  test("when Codex ends before a replayed notice can wake it, the next sample gets no second notice", async () => {
    const id = await session("plain/gpt-6-astra");
    await ended(id, "begin");
    const from = lines(logs.codex).length;
    const text = "~compact ~finishnow the build is done";
    /** @type {any} */ (shim.app).subagents.tell(id, {
      text, from: "", description: "the task graph", spends: [], wrote: false, wakes: true, about: "check",
    });
    await until(() => codexPrompts(from).length >= 2 && !shim.app.sessions.running().includes(id), "the missing wake to finish");
    const away = "a different agent handled this";
    const other = await ended(id, away, "agycli/gemini-3.8-flash-high");
    assert.ok(agyPrompts(0).some(prompt => prompt.includes(away)), other);
    await ended(id, "continue with review", "plain/gpt-6-astra");
    const calls = lines(logs.codex).slice(from);
    const notices = calls.filter(c => c.method === "thread/inject_items" && JSON.stringify(c.params.items).includes(text));
    assert.equal(notices.length, 2, "the original and the replay after compaction");
    assert.deepEqual(codexPrompts(from), ["", "", "continue with review"]);
    assert.equal(calls.filter(c => c.method === "turn/steer").length, 1);
    assert.equal(calls.filter(c => c.method === "thread/inject_items" && JSON.stringify(c.params.items).includes(away)).length, 1, "the turn on another model is handed back once");
  });

  // (fails before: yes — TE-06: a Codex whose hooks are off heard nothing of the person's turn-end hooks)
  test("Codex without hooks: a turn-end hook that blocks keeps its turn going with its words, as the next turn of its thread, once a turn", async () => {
    const cmd = hook("block run the tests first");
    const id = await session("plain/gpt-6-astra", { hooks: [{ on: "turn-end", command: cmd }] });
    const from = lines(logs.codex).length;
    const runId = await ended(id, "hello");
    assert.deepEqual(codexPrompts(from), ["hello", ""]);
    const beside = besideIn(logs.codex).slice(-2);
    assert.doesNotMatch(beside[0], /run the tests first/);
    assert.ok(beside[1].includes(`[Filament turn-end hook \`${cmd}\` → block, exit 0]\nrun the tests first`), beside[1]);
    assert.ok((await notesOf(runId)).includes("acp: Codex's turn went on with Filament's prompt as its turn ended (1 turn-end hook block)"));
  });
});

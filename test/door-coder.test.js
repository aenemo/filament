// @ts-check
// s6 g-door end to end: a coding agent's session given a chat's MCP server at Filament's MCP door has Filament's door,
// `mcp`, on Filament's own server. Its words in the session's context name the server; a load hands a tool's words
// whole; a call runs the tool on the chat's connection, judged as its own call — the person's hooks for its real name
// run, the run's card names it, and a Read-only chat refuses a tool that writes in Read-only's words (TL-17). A call the
// agent makes itself of a chat's server, handed back past its clock (s6 g-time), has the person's post-tool hooks read
// its real answer once, as the door's wait hands it over. Fake: fixtures/fake-acp-agent.mjs `~mcpcall`, which calls a
// tool of Filament's server and says its answer back, and `~servercall`, which calls a chat's server's.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, copyFakeAcp, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { readOnlyRefusal } from "../src/app/agent/tools.js";
import { CORE_TOOLS } from "../src/app/agent-tools.js";
import { MCP_TOOLS } from "../src/http/mcp.js";

const FIXTURES = join(import.meta.dirname, "fixtures");
const MCP_FIXTURE = join(FIXTURES, "mcp-server.mjs");
const HOOK_JS = join(FIXTURES, "hook.mjs");
/** The test hook, its words after it. @param {string} args */
const hook = (args) => `node "${HOOK_JS}" ${args}`;
/** @param {string} file @returns {any[]} */
const linesOf = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

describe("Filament's door for a coding agent, end to end (s6 g-door)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-door-coder-"));
  const folder = join(root, "project");
  /** What reached the fake's program: its prompts, and each answer of Filament's tools. */
  const seen = join(root, "seen.jsonl");
  const pre = join(root, "pre.jsonl");
  const post = join(root, "post.jsonl");
  /** The chat's server: a real one over stdio, started at Filament's MCP door in the chat's folder. */
  const FILES = { name: "files", command: process.execPath, args: [MCP_FIXTURE] };
  before(async () => {
    mkdirSync(folder);
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        /** @param {Record<string, string>} more */
        const acp = (more) => ({ command: process.execPath, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_SEEN: seen, FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_ALLOW_LOAD: "1", FILAMENT_AGENT_ONLY: "1", ...more }, cwdDefault: folder, permissions: "allow-all", hints: false });
        // A plain agent, whose own hooks carry none of Filament's words, and a Claude-shaped one, which names each call's tool.
        cfg.upstreams = [
          { id: "coder", name: "coder", type: "acp", acp: acp({}) },
          { id: "cc", name: "cc", type: "acp", acp: acp({ FAKE_ACP_CLAUDE: "1" }) },
        ];
        cfg.routes = ["coder", "cc"].map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}", enabled: true }));
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root, shim.dataDir);
  });

  /** A harness session with settings of its own. @param {any} settings @param {string} [model] */
  const session = async (settings, model = "coder/fake-a") => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model, preset: "plain", settings } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /**
   * A harness turn as the page sends one — the session's switch judges a coding agent's requests only then —, ended:
   * the answer of Filament's tool the fake said back, and its run's events. @param {string} id @param {string} content
   */
  const turn = async (id, content) => {
    const before = linesOf(seen).filter((l) => l.what === "answer").length;
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(r.status, 200, await r.clone().text());
    const runId = String(r.headers.get("x-filament-request-id"));
    await r.text();
    const answer = await until(async () => linesOf(seen).filter((l) => l.what === "answer")[before] ?? null, "the answer of Filament's tool");
    const events = /** @type {any[]} */ ((await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events);
    return { answer, events };
  };
  /** The card of the run's call recorded by `name`: Filament's door's own (find, load), or the tool a call through it runs. @param {any[]} events @param {string} [name] */
  const doorCard = (events, name = "mcp") => events.find((e) => e.type === "tool-start" && e.name === name)?.card;

  // (fails before: yes — no door was on Filament's server for a coding agent, and a call of a chat server's tool went
  // past the person's hooks and the session's switch, which saw only Filament's own tool)
  test("a coding agent loads a tool through the door, its words whole, and calls it: the person's hooks for its name run, whatever its own hooks carry", { timeout: 90_000 }, async () => {
    const id = await session({
      plugins: { mcp: [FILES] },
      hooks: [
        { on: "pre-tool", tool: "mcp__files__echo", command: hook(`record "${pre}" allow`) },
        { on: "post-tool", tool: "mcp__files__echo", command: hook(`record "${post}" note`) },
      ],
    });
    const loaded = await turn(id, '~mcpcall mcp {"action":"load","tools":["mcp__files__echo"]}');
    assert.equal(loaded.answer.error, null);
    assert.equal(
      loaded.answer.text,
      ["## mcp__files__echo (reads only)", "Echo the text back.", 'Input (JSON Schema): {"type":"object","required":["text"],"properties":{"text":{"type":"string"}}}', "Call it: mcp with action call, tool mcp__files__echo, args as above."].join("\n"),
      "word for word, as the server gave them",
    );
    const prompt = linesOf(seen).filter((l) => l.what === "prompt").map((l) => String(l.text)).join("\n");
    assert.match(prompt, /<filament-context kind="mcp">\nFilament's `mcp` tool reaches every tool of this session's MCP servers[^]*\n- files: \d+ tools\n<\/filament-context>/, "its words in the session's context");
    const called = await turn(id, '~mcpcall mcp {"action":"call","tool":"mcp__files__echo","args":{"text":"hi"}}');
    assert.equal(called.answer.error, null);
    assert.match(called.answer.text, /^echo: hi/, "run on the chat's server");
    assert.match(called.answer.text, /saw post-tool of mcp__files__echo/, "the person's post-tool hook's note goes with it");
    assert.deepEqual(linesOf(pre).map((e) => [e.event, e.tool, e.input?.text]), [["pre-tool", "mcp__files__echo", "hi"]], "their pre-tool hook, by its real name");
    assert.deepEqual(linesOf(post).map((e) => [e.event, e.tool]), [["post-tool", "mcp__files__echo"]]);
  });

  // (fails before: yes — the run drew a door call as Filament's own tool, whatever it ran)
  // (fails before: yes — TL-21: the run recorded a call through the door by the door's name, `mcp`, and its input the
  // door's, where the loop records the tool it runs)
  test("the run records a call through the door as the tool it runs: its name, its input, the server's own card", { timeout: 90_000 }, async () => {
    const id = await session({ plugins: { mcp: [FILES] } }, "cc/fake-a");
    const loaded = await turn(id, '~mcpcall mcp {"action":"load","tools":["mcp__files__echo"]}');
    assert.equal(doorCard(loaded.events)?.title, "Load tools", "a load is the door's own");
    const called = await turn(id, '~mcpcall mcp {"action":"call","tool":"mcp__files__echo","args":{"text":"hi"}}');
    assert.match(called.answer.text, /^echo: hi/);
    const start = called.events.find((e) => e.type === "tool-start" && e.card?.kind === "mcp");
    assert.deepEqual([start?.name, start?.args], ["mcp__files__echo", '{"text":"hi"}'], "by the tool's own name, its own input its line");
    const card = doorCard(called.events, "mcp__files__echo");
    assert.ok(card && /echo/.test(JSON.stringify(card)) && /files/.test(JSON.stringify(card)), `the card names the real tool: ${JSON.stringify(card)}`);
    assert.equal(called.events.find((e) => e.type === "tool-end" && e.id === start?.id)?.name, "mcp__files__echo", "and its end");
  });

  // (fails before: yes — the session's switch never saw a call through the door, and permit's refusal lost its words)
  test("a Read-only chat refuses a tool that writes through the door in Read-only's words, and it never runs", { timeout: 90_000 }, async () => {
    const id = await session({ plugins: { mcp: [FILES] }, loop: { permissions: "read-only" } }, "cc/fake-a");
    const r = await turn(id, '~mcpcall mcp {"action":"call","server":"files","tool":"write_note","args":{"name":"x","text":"y"}}');
    assert.equal(r.answer.text, readOnlyRefusal("mcp__files__write_note"));
    assert.equal(existsSync(join(folder, "x.txt")), false, "nothing written");
    const card = doorCard(r.events, "mcp__files__write_note");
    assert.ok(card && /write_note/.test(JSON.stringify(card)), `the card names the real tool, named with its server: ${JSON.stringify(card)}`);
  });

  // (fails before: yes — the review of the p8/p9 fixes: the door refused the call only after the person's pre-tool hooks
  // had run on it, where the loop refuses it before them)
  test("under an orchestrator that goes without MCP, a call through the door is refused in its words before the person's hooks see it", { timeout: 90_000 }, async () => {
    const made = await shim.api("/api/agents", { method: "POST", body: { meta: true, tag: "quiet", name: "Quiet", goodFor: "leads with no MCP", thinks: "Lead.", may: "edit", toolsOff: ["mcp"] } });
    assert.equal(made.status, 200, await made.clone().text());
    const preOff = join(root, "pre-off.jsonl");
    const id = await session({ plugins: { mcp: [FILES] }, model: { meta: "quiet" }, hooks: [{ on: "pre-tool", tool: "mcp__files__echo", command: hook(`record "${preOff}" allow`) }] });
    const r = await turn(id, '~mcpcall mcp {"action":"call","tool":"mcp__files__echo","args":{"text":"hi"}}');
    assert.equal(r.answer.text, "Not run: Quiet goes without this tool; the developer switched it off on its card. Carry on without it.");
    assert.deepEqual(linesOf(preOff), [], "no hook of the person's ran on it");
    // (fails before: yes — the review of 12-07: a server named as the agent's upstream, left to the door so the agent's
    // own tools stay, was refused by the door only after the person's hooks had run on the call)
    const preTwin = join(root, "pre-twin.jsonl");
    const twin = await session({ plugins: { mcp: [{ ...FILES, name: "coder" }] }, model: { meta: "quiet" }, hooks: [{ on: "pre-tool", tool: "mcp__coder__echo", command: hook(`record "${preTwin}" allow`) }] });
    const t = await turn(twin, '~mcpcall mcp {"action":"call","tool":"mcp__coder__echo","args":{"text":"hi"}}');
    assert.equal(t.answer.text, "Not run: Quiet goes without this tool; the developer switched it off on its card. Carry on without it.");
    assert.deepEqual(linesOf(preTwin), [], "no hook of the person's ran on it either");
  });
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
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${process.execPath}" "${FAKE_ACP_AGENT}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};

describe("Antigravity at Filament's door, end to end: its door calls, and its own calls of a chat's server handed back past its clock (s6 g-agy, g-time)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-door-handed-"));
  const folder = join(root, "project");
  const seen = join(root, "seen.jsonl");
  const post = join(root, "post.jsonl");
  const FILES = { name: "files", command: process.execPath, args: [MCP_FIXTURE] };
  before(async () => {
    mkdirSync(folder);
    shim = await startApp({
      memory: true,
      // Its clock on a call, short: past 1.5 s a call is handed back, whatever the agent.
      overrides: { callClock: () => ({ beatMs: null, patienceMs: 4_000, handBackMs: 1_500 }) },
      configure: (cfg) => {
        const agy = programNamed(root, "agy");
        const env = { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_AGY_HOOKS: "1", FAKE_ACP_SESSION_CAPS: "additionalDirectories,close,list,resume", FAKE_ACP_SEEN: seen, FAKE_ACP_SERVED: "1", FILAMENT_AGENT_ONLY: "1" };
        cfg.upstreams = [{ id: "agycli", name: "Antigravity", type: "acp", acp: { command: agy, args: [], env, cwdDefault: folder, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "agycli/*", upstream: "agycli", upstreamModel: "{1}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root, shim.dataDir);
  });

  /** A harness turn, ended: the fake's log line of `what` it added, and the run's events. @param {string} id @param {string} content @param {string} what */
  const turn = async (id, content, what) => {
    const before = linesOf(seen).filter((l) => l.what === what).length;
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(r.status, 200, await r.clone().text());
    const runId = String(r.headers.get("x-filament-request-id"));
    await r.text();
    const line = await until(async () => linesOf(seen).filter((l) => l.what === what)[before] ?? null, `the fake's ${what}`);
    const events = /** @type {any[]} */ ((await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events);
    return { ...line, events };
  };

  // (fails before: yes — the person's post-tool hooks ran twice: at the call's end on the hand-back's words, and again on
  // its answer as the door's wait handed it over, under the wait's call)
  // (fails before: yes — the fake announced Antigravity's calls of Filament's tools by Claude's name, which agy never
  // says, so its door call was drawn as a call of nothing; agy 1.5 names it `mcp_filament_mcp`)
  test("its door call is drawn as Claude Code's and Codex's are: as the tool it runs, on that tool's card", { timeout: 120_000 }, async () => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "agycli/gemini-3.8-flash-high", preset: "plain", settings: { plugins: { mcp: [FILES] } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    const called = await turn(id, '~mcpcall mcp {"action":"call","tool":"mcp__files__echo","args":{"text":"hi"}}', "answer");
    assert.match(String(called.text), /^echo: hi/);
    const start = called.events.find((e) => e.type === "tool-start" && e.id === "mcp_1");
    assert.deepEqual([start?.name, start?.card], ["mcp__files__echo", { kind: "mcp", title: "mcp__files__echo", subject: "mcp__files__echo" }]);
  });

  test("the person's post-tool hooks read its real answer once, as the door's wait hands it over, and nothing at the call's end", { timeout: 120_000 }, async () => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "agycli/gemini-3.8-flash-high", preset: "plain", settings: { plugins: { mcp: [FILES] }, hooks: [{ on: "post-tool", tool: "mcp__files__slow", command: hook(`record "${post}" note`) }] } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    const served = await turn(id, '~servercall files slow {"ms":3000}', "served-answer");
    const call = /call: "(c:[0-9a-f]{8})"/.exec(String(served.text))?.[1];
    assert.ok(call, `handed back: ${served.text} ${served.error}`);
    // The hooks at its end would have run by the time the turn ended.
    assert.deepEqual(linesOf(post), [], "no hook reads the hand-back's words");
    /** @type {any} */
    let waited = null;
    for (let i = 0; i < 8 && !/slow done/.test(String(waited?.text)); i++) waited = await turn(id, `~mcpcall mcp {"action":"wait","call":"${call}"}`, "answer");
    assert.match(String(waited?.text), /^slow done/, "its answer, through the wait");
    assert.match(String(waited?.text), /saw post-tool of mcp__files__slow/, "the hook's note goes with it");
    assert.deepEqual(linesOf(post).map((e) => [e.event, e.tool, e.result]), [["post-tool", "mcp__files__slow", "slow done"]], "once, on its real answer");
  });

  // (fails before: yes — the offline check of 11-28 on agy 1.5.15: the list its agent took as the session opened was
  // Filament's core set alone, the session's split not yet the context's, so its share of Filament's other tools was
  // neither declared nor named at the door; and its first prompt said Filament's context had changed, in door words
  // taken before its turn held the session, which named 12 of Filament's 27 tools)
  test("its session opens with its split's share of Filament's tools, the rest named at the door, and its first prompt says nothing changed", { timeout: 120_000 }, async () => {
    // Beside a server past its budget (64 tools, some 89 KB), so the split leaves some of Filament's own to the door.
    const planted = { name: "planted", command: process.execPath, args: [join(FIXTURES, "mcp-bulk-server.mjs")] };
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "agycli/gemini-3.8-flash-high", preset: "plain", settings: { plugins: { mcp: [FILES, planted] } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    const prompted = await turn(id, "hello", "prompt");
    const opened = linesOf(seen).filter((l) => l.what === "open" && l.sessionId === prompted.sessionId).at(-1);
    const served = linesOf(seen).filter((l) => l.what === "served" && l.sessionId === prompted.sessionId).at(-1);
    const listed = (/** @type {any[]} */ (served?.servers || []).find((s) => s.name === "filament")?.tools || []).map((t) => String(t.name));
    const core = new Set([...CORE_TOOLS, ...MCP_TOOLS.map((t) => t.name)]);
    assert.ok(listed.includes("mcp") && listed.some((n) => !core.has(n)), `its share, past the core set: ${listed.join(", ")}`);
    // Each of Filament's tools it was not given is named in the door's words it opened with.
    const words = /<filament-context kind="mcp">\n([\s\S]*?)\n<\/filament-context>/.exec(String(opened?.system ?? ""))?.[1] ?? "";
    const held = /** @type {any[]} */ (shim.app.mcp.heldFor(new URL(String(served?.servers.find((/** @type {any} */ s) => s.name === "filament")?.address)).pathname.split("/").pop()) || []).map((t) => String(t.name));
    const unseen = held.filter((n) => !listed.includes(n));
    assert.ok(unseen.length, "some of Filament's tools left to its door");
    assert.deepEqual(unseen.filter((n) => !words.includes(`mcp__filament__${n}:`)), [], `named at the door: ${words}`);
    assert.doesNotMatch(String(prompted.text), /context for this session changed/, "nothing said changed at its first prompt");
  });

  // (fails before: yes — s6 g-ui: a server that did not start was said on the record alone, and the chat's MCP servers
  // panel said nothing of how Antigravity was given each server)
  test("the chat's panel says how Antigravity was given each server, every tool's way in; one that does not start is said on the chat's page, once", { timeout: 120_000 }, async () => {
    const planted = { name: "planted", command: process.execPath, args: [join(FIXTURES, "mcp-bulk-server.mjs")] };
    const broken = { name: "broken", command: process.execPath, args: [MCP_FIXTURE, "--crash"] };
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "agycli/gemini-3.8-flash-high", preset: "plain", settings: { plugins: { mcp: [FILES, planted, broken] } } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    const first = await turn(id, "hello", "prompt");
    const notices = first.events.filter((e) => e.type === "agent-notice");
    assert.deepEqual(notices.map((e) => [e.severity, e.title]), [["warning", "MCP server broken could not be reached: Antigravity has none of its tools"]], JSON.stringify(notices));
    assert.match(String(notices[0].description), /exited \(code 3\)/);
    assert.deepEqual(notices[0].connector, { server: "broken" });
    assert.doesNotMatch(JSON.stringify(notices), /mcp-server\.mjs|--crash/);
    const panel = await (await shim.api(`/api/mcp-servers?scope=${encodeURIComponent(`chat:${id}`)}`)).json();
    const reachOf = (/** @type {string} */ name) => panel.servers.find((/** @type {any} */ s) => s.name === name)?.reach;
    const files = reachOf("files");
    assert.deepEqual([files?.agent, files?.problem, files?.left, files?.direct + files?.door], ["Antigravity", null, 0, files?.tools], JSON.stringify(files));
    const bulk = reachOf("planted");
    assert.deepEqual([bulk?.tools, bulk?.left, bulk?.direct + bulk?.door], [64, 0, 64], `every tool's way in: ${JSON.stringify(bulk)}`);
    assert.ok(bulk.door > 0 && bulk.direct > 0, `past its budget, the rest through Filament's lookup: ${JSON.stringify(bulk)}`);
    assert.deepEqual([reachOf("broken")?.tools, reachOf("broken")?.stale], [null, false]);
    assert.match(String(reachOf("broken")?.problem), /exited \(code 3\)/);
    const second = await turn(id, "again", "prompt");
    assert.equal(second.events.filter((e) => e.type === "agent-notice").length, 0, "said once while it stays down for the same reason");
  });
});

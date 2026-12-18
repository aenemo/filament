// @ts-check
// A coding agent's own tools that Filament's stand in for, off in the processes Filament starts for it where the agent
// takes that switch only as it starts (own-agents.js): Qoder's own sub-agents by its `--disallowed-tools`, in a process
// of its own for the turns that hand it Filament's agent tool (the owner's of 11-10: "have other agents stop from
// spawning their sub agents"); Copilot CLI's own sub-agents, checklist and memory, and those of its own a switch the
// person turned off stands for, by its `--excluded-tools` (scripts/parity-probe.mjs `copilotHeld`).
import "./helpers/clean-env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AcpBridge } from "../src/acp.js";
import { COPILOT_HELD, COPILOT_HELD_FOR, heldAtStart, heldOpened, heldUnknownSaid, heldWanted, ownOffAtStart, switchesAtStart } from "../src/adapters/agents/acp/own-agents.js";
import { acpSessionSwitches } from "../src/adapters/agents/acp/toolset.js";
import { removeDirs } from "./helpers/wait.js";
import { copyFakeAcp } from "./helpers/app.js";
import { NODE } from "./helpers/runtime.js";

const FAKE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-acp-agent.mjs");
const lines = (/** @type {string} */ f) => (existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

/**
 * The fake agent under a program's name in `dir`, by its path: a bare name would find the person's own agent first, in
 * npm's folder (agent-process.js `npmShim`).
 * @param {string} dir @returns {(name: string) => string}
 */
const fakeIn = (dir) => {
  const win = process.platform === "win32";
  if (win) {
    copyFakeAcp(dir);
  }
  return (name) => {
    if (win) writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    else {
      writeFileSync(join(dir, name), `#!/bin/sh\nexec "${NODE}" "${FAKE}" "$@"\n`);
      chmodSync(join(dir, name), 0o755);
    }
    return win ? join(dir, `${name}.cmd`) : join(dir, name);
  };
};

const COPILOT = { id: "github-copilot-cli", type: "acp", acp: { command: "C:\\data\\agents\\installed\\github-copilot-cli\\1.0.114\\copilot.cmd", args: ["--acp"] } };
/** Every name of Copilot CLI's own that the kinds Filament's stand in for hold, as one list. */
const KINDS_HELD = [...COPILOT_HELD.subagents, ...COPILOT_HELD.checklist, ...COPILOT_HELD.memory];

// (fails before: yes — no module said how an agent's own sub-agents go off; then only Qoder's, by a turn's agent tool)
test("the switch for each agent: Qoder's sub-agent tools, Copilot CLI's by kind and by switch, none for the rest", () => {
  const all = { subagents: true, checklist: true, memory: true };
  const qoder = heldAtStart({ id: "qoder", type: "acp", acp: { command: "qodercli", args: ["--acp"] } }, all);
  assert.deepEqual([qoder.held, qoder.kinds, qoder.args, qoder.env], [true, ["subagents"], ["--disallowed-tools", "Agent", "--disallowed-tools", "Workflow"], {}], "Qoder holds its sub-agent tools alone");
  assert.equal(qoder.words, "acp: Qoder's own sub-agent tools (Agent, Workflow) are off in this process: Filament's agent tool stands in for them where the chat offers it");
  assert.equal(heldAtStart({ id: "q-cn", type: "acp", acp: { command: "C:\\npm\\qodercli.cmd", env: { QODERCLI_SITE: "cn" } } }, all).held, true, "Qoder CN, its command by its path");
  assert.equal(heldAtStart({ id: "qoder", type: "acp", acp: { command: "qodercli" } }, { checklist: true, memory: true, off: ["glob"] }).key, "", "Qoder takes nothing else at its start");

  const copilot = heldAtStart(COPILOT, all);
  assert.deepEqual([copilot.held, copilot.kinds, copilot.names, copilot.switched], [true, ["subagents", "checklist", "memory"], KINDS_HELD, []]);
  assert.deepEqual(copilot.args, [`--excluded-tools=${KINDS_HELD.join(",")}`], "one list, one argument: wherever it stands among the others");
  assert.equal(copilot.words, "acp: Copilot CLI's own sub-agent tools (task, read_agent, write_agent, list_agents, run_dynamic_workflow, dynamic_workflows_manage), checklist (sql) and memory (session_store_sql, store_memory) are off in this process: Filament's agent tool, checklist and memory stand in for them where the chat offers them");
  // The person's switches: each stands for the tools its program knows by that hand, a name shared once.
  const off = heldAtStart(COPILOT, { off: ["glob", "write", "edit", "web_search"] });
  assert.deepEqual([off.held, off.kinds, off.names, off.switched], [false, [], ["apply_patch", "create", "edit", "glob"], ["apply_patch", "create", "edit", "glob"]], "web_search stands for no tool its program knows");
  assert.equal(off.words, "acp: Copilot CLI's own apply_patch, create, edit and glob are off in this process, for the switches the person turned off");
  const both = heldAtStart(COPILOT, { checklist: true, off: ["plan", "glob"] });
  assert.deepEqual([both.names, both.switched], [["sql", "glob"], ["glob", "sql"]]);
  assert.equal(both.words, "acp: Copilot CLI's own checklist (sql) is off in this process: Filament's checklist stands in for it where the chat offers it; and its glob and sql, for the switches the person turned off");
  assert.equal(heldAtStart(COPILOT, { memory: true }).words, "acp: Copilot CLI's own memory (session_store_sql, store_memory) is off in this process: Filament's memory stands in for it where the chat offers it");
  // One process a held set: the key names it whatever order the wants came in, and nothing held is no key.
  assert.equal(heldAtStart(COPILOT, { memory: true, subagents: true }).key, heldAtStart(COPILOT, { subagents: true, memory: true }).key);
  assert.notEqual(heldAtStart(COPILOT, { subagents: true }).key, heldAtStart(COPILOT, { subagents: true, off: ["glob"] }).key);
  assert.deepEqual(heldAtStart(COPILOT, {}), { held: false, kinds: [], names: [], switched: [], args: [], env: {}, words: "", key: "" });
  assert.deepEqual(heldAtStart(COPILOT, null).args, []);
  assert.deepEqual(switchesAtStart(COPILOT), Object.keys(COPILOT_HELD_FOR));
  // Its program's word of a name its process was started without that it knows no tool by: the record's line, for a
  // chunk of that word alone.
  const said = (/** @type {string} */ text, kind = "agent_message_chunk") => ({ sessionId: "s", update: { sessionUpdate: kind, content: { type: "text", text } } });
  const unknownOf = (/** @type {string} */ name) => `Info: Unknown tool name in the tool excludedlist: "${name}"`;
  assert.equal(heldUnknownSaid(COPILOT, said(unknownOf("store_memory")), KINDS_HELD), 'acp: Copilot CLI knows no tool "store_memory" of those its process was started without: its version names its own otherwise than own-agents.js, and holds back none by that name');
  assert.notEqual(heldUnknownSaid(COPILOT, said(`${unknownOf("sql")}\n`), KINDS_HELD), "", "its line's end");
  assert.equal(heldUnknownSaid(COPILOT, said(unknownOf("other")), KINDS_HELD), "", "a name the process was not started without");
  assert.equal(heldUnknownSaid(COPILOT, said(`It said: ${unknownOf("sql")}`), KINDS_HELD), "", "words around it are its model's");
  assert.equal(heldUnknownSaid(COPILOT, said(unknownOf("sql"), "agent_thought_chunk"), KINDS_HELD), "", "its model's thinking");
  assert.equal(heldUnknownSaid(COPILOT, said(unknownOf("sql")), []), "", "a process started holding nothing");
  assert.equal(heldUnknownSaid({ id: "qoder", type: "acp", acp: { command: "qodercli" } }, said(unknownOf("Agent")), ["Agent"]), "", "Qoder says no such word");

  const others = [
    { id: "claude-code", type: "acp", acp: { command: "claude-agent-acp" } },
    { id: "cursor", type: "acp", acp: { command: "agent", args: ["acp"] } },
    { id: "cx", type: "codex", acp: { command: "codex" } },
    { id: "antigravity-acp", type: "acp", acp: { command: "C:\\data\\agents\\installed\\antigravity-acp\\1.4.5\\agy_acp_server.exe" } },
    { id: "gemini", type: "acp", acp: { command: "gemini", args: ["--acp"] } },
    { id: "grok-build", type: "acp", acp: { command: "grok", args: ["agent", "stdio"] } },
  ];
  for (const u of others) {
    assert.deepEqual(heldAtStart(u, { ...all, off: ["glob"] }).args, [], `${u.id}: no switch at its start`);
    assert.equal(ownOffAtStart(u), false);
    assert.deepEqual(switchesAtStart(u), []);
  }
  assert.equal(ownOffAtStart(COPILOT), true);
});

// (fails before: yes — a turn wanted only its agent's own sub-agents off, and only where it handed Filament's agent
// tool or its team: a sub-agent's run kept them, and no kind else was weighed)
test("what a turn wants held: sub-agents for the agent tool, a team or a sub-agent's run; the checklist for the graph or a sub-agent; memory where Filament's works or the chat is fenced", () => {
  assert.deepEqual(heldWanted({}), { subagents: false, checklist: false, memory: false, off: [] });
  assert.deepEqual(heldWanted(undefined), { subagents: false, checklist: false, memory: false, off: [] });
  assert.equal(heldWanted({ launch: "agent" }).subagents, true);
  assert.equal(heldWanted({ team: true }).subagents, true);
  assert.deepEqual(heldWanted({ by: { id: "s1" } }), { subagents: true, checklist: true, memory: false, off: [] }, "a sub-agent launches none and keeps no checklist");
  assert.equal(heldWanted({ graph: true }).checklist, true);
  assert.equal(heldWanted({ memoryWorks: true }).memory, true);
  assert.equal(heldWanted({ memoryWorks: true, none: true }).memory, false, "a call of Filament's own");
  assert.equal(heldWanted({ agentsChat: true }).memory, true, "another machine's agents' chat reads none of the person's past");
  assert.deepEqual(heldWanted({ off: ["glob", "web_search"] }).off, ["glob", "web_search"]);
  // A session's record: what it was opened wanting; a record from before kept whether its sub-agents were off alone.
  assert.deepEqual(heldOpened({ held: { checklist: true } }), { checklist: true });
  assert.deepEqual(heldOpened({ own: true }), { subagents: true });
  assert.equal(heldOpened({}), null);
  // A switch that moves what Copilot CLI starts with opens its session again, as the print weighs it.
  const reopens = acpSessionSwitches({ atStart: switchesAtStart(COPILOT) });
  for (const sw of ["glob", "read", "powershell", "web_fetch"]) assert.ok(reopens.includes(sw), sw);
  assert.equal(acpSessionSwitches({}).includes("glob"), false);
});

// (fails before: yes — Qoder started with its own sub-agents on, beside Filament's agent tool; then, the second read of
// 11-10, without them in every process, a chat with no agent tool of Filament's too)
test("Qoder starts without its own sub-agents where a turn hands it Filament's, and the turn's record says so", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-own-agents-"));
  const argv = join(dir, "argv.jsonl");
  const shim = fakeIn(dir);
  const env = { FAKE_ACP_ARGV: argv };
  const up = (/** @type {string} */ id, /** @type {string} */ command) => ({ id, name: id, type: "acp", acp: { command: shim(command), args: ["--acp"], env, modelSelection: "none", cwdDefault: dir, permissions: "allow-all" } });
  const bridge = new AcpBridge({ log: () => {}, stateFile: join(dir, "acp-sessions.json") });
  try {
    const turn = (/** @type {any} */ u, launch = true) => bridge.run({ upstream: u, modelId: "auto", format: "anthropic", body: { model: "m", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, conversationId: u.id, onEvent: () => {}, ...(launch ? { toolsAt: { launch: "agent" } } : {}) });
    // A chat that hands it no agent tool of Filament's: Qoder keeps its own, said nowhere.
    const plain = await turn(up("qoder", "qodercli"), false);
    assert.equal(plain.stopReason, "end_turn");
    assert.deepEqual(lines(argv).at(-1), ["--acp"]);
    assert.equal(plain.notes.some((/** @type {string} */ n) => n.includes("own sub-agent")), false);
    const q = await turn(up("qoder", "qodercli"));
    assert.equal(q.stopReason, "end_turn");
    assert.deepEqual(lines(argv).at(-1), ["--acp", "--disallowed-tools", "Agent", "--disallowed-tools", "Workflow"], "its own process, started without them");
    assert.ok(q.notes.some((/** @type {string} */ n) => /^acp: Qoder's own sub-agent tools \(Agent, Workflow\) are off in this process/.test(n)), q.notes.join("\n"));
    // Said once a process: its next turn says nothing of it.
    const again = await turn(up("qoder", "qodercli"));
    assert.equal(again.notes.some((/** @type {string} */ n) => n.includes("own sub-agent")), false);
    // Anyone else starts as before.
    const other = await turn(up("argv", "argv-agent"));
    assert.equal(other.stopReason, "end_turn");
    assert.deepEqual(lines(argv).at(-1), ["--acp"]);
  } finally {
    bridge.shutdown();
    await removeDirs(dir);
  }
});

// (fails before: yes — the bug hunt of r-map: a chat at rest holds no process, and its token had gone from the pending
// ones, so the words Filament's agent tool gave its agent said its own sub-agent tool stood beside it, while the
// process its session opens in again starts without it)
test("a chat at rest: Filament's words still say Qoder's own sub-agents are off, as the process it opens in again starts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-own-rest-"));
  const u = { id: "qoder", name: "qoder", type: "acp", acp: { command: fakeIn(dir)("qodercli"), args: ["--acp"], env: { FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SESSION_CAPS: "close", FAKE_ACP_ALLOW_LOAD: "1" }, modelSelection: "none", cwdDefault: dir, permissions: "allow-all" } };
  const bridge = new AcpBridge({ log: () => {}, stateFile: join(dir, "acp-sessions.json") });
  const at = { upstream: u, format: "anthropic", conversationId: "qoder", body: { model: "m", max_tokens: 50, messages: [{ role: "user", content: "hi" }] } };
  try {
    const q = await bridge.run({ ...at, modelId: "auto", onEvent: () => {}, mcpBase: "http://127.0.0.1:9", toolsAt: { launch: "agent" } });
    assert.equal(q.stopReason, "end_turn");
    const conv = /** @type {any} */ ([...bridge.convs.values()].find((c) => c.upstreamId === "qoder"));
    assert.ok(conv?.mcpToken, "Filament's server offered");
    assert.equal(bridge.contextForMcpToken(conv.mcpToken)?.held, true, "while its process holds the session");
    await bridge.restByRequest(at);
    assert.equal(conv.procKey, null, "at rest");
    assert.equal(bridge.contextForMcpToken(conv.mcpToken)?.held, true, "at rest, as its next process starts");
  } finally {
    bridge.shutdown();
    await removeDirs(dir);
  }
});

// (fails before: yes — Copilot CLI started with its own task, sql and session store beside Filament's agent tool,
// checklist and memory in every process, and a switch the person turned off left its own tool of that hand standing)
test("Copilot CLI starts without its own sub-agents, checklist and memory where Filament's stand in, and without what a switch turned off; its session moves with them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-own-copilot-"));
  const argv = join(dir, "argv.jsonl");
  const calls = join(dir, "calls.jsonl");
  const u = { id: "copilot", name: "copilot", type: "acp", acp: { command: fakeIn(dir)("copilot"), args: ["--acp"], env: { FAKE_ACP_ARGV: argv, FAKE_ACP_CALLS: calls, FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_ALLOW_LOAD: "1" }, modelSelection: "none", cwdDefault: dir, permissions: "allow-all" } };
  const bridge = new AcpBridge({ log: () => {}, stateFile: join(dir, "acp-sessions.json") });
  /** @param {string} id @param {any} toolsAt */
  const turn = (id, toolsAt) => bridge.run({ upstream: u, modelId: "auto", format: "anthropic", body: { model: "m", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, conversationId: id, onEvent: () => {}, mcpBase: "http://127.0.0.1:9", toolsAt });
  try {
    // A chat whose agent is handed nothing of Filament's that stands in: its own stand, its process started plainly.
    const plain = await turn("bare", {});
    assert.equal(plain.stopReason, "end_turn");
    assert.deepEqual(lines(argv).at(-1), ["--acp"]);
    // A harness chat's agent: Filament's agent tool, its checklist with the graph, its memory at work.
    const chat = await turn("chat", { launch: "agent", graph: true, memoryWorks: true });
    assert.equal(chat.stopReason, "end_turn");
    assert.deepEqual(lines(argv).at(-1), ["--acp", `--excluded-tools=${KINDS_HELD.join(",")}`]);
    assert.ok(chat.notes.some((/** @type {string} */ n) => n.startsWith("acp: Copilot CLI's own sub-agent tools (task,")), chat.notes.join("\n"));
    // A sub-agent's run in that chat holds the same, in the same process: nothing started anew.
    const started = lines(argv).length;
    const sub = await turn("sub", { by: { id: "s1", exchange: 1, name: "helper" }, memoryWorks: true });
    assert.equal(sub.stopReason, "end_turn");
    assert.equal(lines(argv).length, started, "the sub-agent's session opens in the chat's process");
    // The person switches glob off: the chat's session moves to a process started without its glob too, opened again
    // there (session/load), and what went is named as its standing words name it (toolsOffBlocks).
    const flipped = await turn("chat", { launch: "agent", graph: true, memoryWorks: true, off: ["glob"] });
    assert.equal(flipped.stopReason, "end_turn");
    assert.deepEqual(lines(argv).at(-1), ["--acp", `--excluded-tools=${[...KINDS_HELD, "glob"].join(",")}`]);
    const conv = /** @type {any} */ ([...bridge.convs.values()].find((c) => c.procKey?.includes("glob")));
    assert.ok(conv, "the chat's session is held by the process started without glob");
    assert.ok(lines(calls).some((c) => c.method === "session/load" && c.sessionId === conv.sessionId), "opened again there, not begun anew");
    assert.deepEqual(conv.toolsOffNamed, ["glob"]);
    assert.deepEqual(conv.opened?.held?.off, ["glob"], "its record keeps what it was opened wanting, for a process it opens in again");
  } finally {
    bridge.shutdown();
    await removeDirs(dir);
  }
});

// (fails before: yes — what a switch stood for was the process's, read as it started: a turn that switched the plan back
// on, in the process the task graph's checklist holds sql in either way, still named sql to its session as switched
// off; and Copilot's word of a held name its program knew no tool by went into the reply)
test("Copilot CLI: sql is named off for the plan switch only on the turns it is off; its word of a held name it knows no tool by is the record's, not the reply's", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-own-copilot-said-"));
  const argv = join(dir, "argv.jsonl");
  const u = { id: "copilot", name: "copilot", type: "acp", acp: { command: fakeIn(dir)("copilot"), args: ["--acp"], env: { FAKE_ACP_ARGV: argv, FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_ALLOW_LOAD: "1", FAKE_ACP_UNKNOWN_HELD: "store_memory" }, modelSelection: "none", cwdDefault: dir, permissions: "allow-all" } };
  /** @type {string[]} */
  const logged = [];
  const bridge = new AcpBridge({ log: (/** @type {string} */ level, /** @type {string} */ msg) => void logged.push(`${level} ${msg}`), stateFile: join(dir, "acp-sessions.json") });
  /** @param {string} id @param {any} toolsAt */
  const turn = async (id, toolsAt) => {
    /** @type {any[]} */
    const events = [];
    const at = { upstream: u, format: "anthropic", body: { model: "m", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, conversationId: id, cwdHint: undefined };
    const r = await bridge.run({ ...at, modelId: "auto", onEvent: (/** @type {any} */ ev) => events.push(ev), mcpBase: "http://127.0.0.1:9", toolsAt });
    assert.equal(r.stopReason, "end_turn");
    return { r, conv: /** @type {any} */ (bridge.peekByRequest(at)), text: events.filter((e) => e.type === "text").map((e) => e.text).join("") };
  };
  try {
    const off = await turn("plan", { graph: true, off: ["plan"] });
    assert.ok(off.conv.toolsOffNamed.includes("sql"), off.conv.toolsOffNamed.join(", "));
    const key = off.conv.procKey;
    const on = await turn("plan", { graph: true });
    assert.equal(on.conv.procKey, key, "one process: the task graph's checklist holds sql either way");
    assert.equal(lines(argv).length, 1);
    assert.equal(on.conv.toolsOffNamed.includes("sql"), false, on.conv.toolsOffNamed.join(", "));
    // Memory at work holds its store_memory, which this program knows no tool by.
    const mem = await turn("mem", { memoryWorks: true });
    assert.deepEqual(lines(argv).at(-1), ["--acp", `--excluded-tools=${COPILOT_HELD.memory.join(",")}`]);
    assert.ok(mem.text.length > 0, "its reply came");
    assert.equal(mem.text.includes("Unknown tool name"), false, mem.text);
    const line = 'acp: Copilot CLI knows no tool "store_memory" of those its process was started without: its version names its own otherwise than own-agents.js, and holds back none by that name';
    assert.ok(mem.r.notes.includes(line), mem.r.notes.join("\n"));
    assert.ok(logged.includes(`warn [acp] ${line}`));
  } finally {
    bridge.shutdown();
    await removeDirs(dir);
  }
});

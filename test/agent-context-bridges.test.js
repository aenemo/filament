// @ts-check
// HarnessV3-ACP AC4 through each bridge, against the fakes: Filament's standing context in the agent's own channel —
// Claude's system prompt, Codex's developer instructions, ahead of the first prompt elsewhere — and what changed since
// ahead of the next prompt, said again after the agent's compaction; memory's recall after the person's words — both
// beside the prompt for Codex, which keeps a user's messages whole through its compactions; one briefing a session, and
// the one memory rebuilt on the agent's own compaction said once with its next prompt;
// Filament's own tools where the session stands, the task graph coming or going reopening a session; the bare retry.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { copyFakeAcp, FIXTURES } from "./helpers/app.js";
import { besideAgainIn, besideIn } from "./helpers/fake-calls.js";
import { removeDirs, until } from "./helpers/wait.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { DOOR_BLOCK, DOOR_GONE, doorBlocks } from "../src/adapters/agents/acp/prompt.js";
import { CodexBridge } from "../src/adapters/agents/codex/bridge.js";
import { CursorSdkBridge } from "../src/adapters/agents/cursor-sdk.js";
import { TurnBridge, WAKE_IMAGES } from "../src/adapters/agents/turn-bridge.js";
import { CONTEXT_HEAD, PROMPT_AGAIN_HEAD, PROMPT_HEAD, UPDATE_HEAD, standingText } from "../src/adapters/agents/context.js";
import { COMPACTED_WORDS, COMPACTION_HEADER, LINE_HEADER } from "../src/adapters/agents/compactions.js";
import { agentContext, CODER_GRAPH_TEXT } from "../src/app/agent-context.js";
import { world } from "./fixtures/memory-world.mjs";
import { createAgentPermits } from "../src/app/agent-permits.js";
import { createAgentTools } from "../src/app/agent-tools.js";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { isMemoryTool } from "../src/app/memory-tools.js";
import { applyTasks } from "../src/core/task-graph.js";
import { McpToolServer } from "../src/http/mcp.js";
import { ADDED_GONE, ADDED_WORDS } from "../src/core/added-folders.js";
import { READ_ONLY_LIFTED_WORDS, READ_ONLY_TEXT } from "../src/core/mode-words.js";
import { goalBlockText, newGoal, rewriteGoal } from "../src/services/memory/goal.js";
import { NODE } from "./helpers/runtime.js";

const quiet = () => {};
const MCP_BASE = "http://127.0.0.1:9";
/** Filament's door, which a session of a program no probe measured lists beside its tools (http/mcp.js): the fake's. */
const DOOR = 1;
/** A block as memory places it. @param {string} kind @param {string} text */
const block = (kind, text) => `<filament-memory kind="${kind}">\n${text}\n</filament-memory>`;
const RECALL = block("recall", "R");
/**
 * @param {(text: string, opts: {goal: string | null}) => Promise<any>} turn @param {() => string} latest  what Filament said with the newest prompt
 * @param {(() => string) | null} [rebuilt]  an agent that rebuilds its instructions as it compacts (Codex): what its newest
 *   open named, which holds the goal through a compaction, so it is not said again
 */
async function editedGoal(turn, latest, rebuilt = null) {
  const original = newGoal("Check these fixtures. ".repeat(140) + "\nNever publish. 測試", { now: 1 });
  const first = goalBlockText(rewriteGoal(original, "Check the parser"));
  const goal = goalBlockText(rewriteGoal(original, "Check the lexer. ".repeat(41) + "\nKeep all files."));
  const once = (/** @type {string} */ text) => {
    assert.equal(text.split(block("goal", goal)).length, 2);
    assert.ok(!text.includes("Check the parser"));
  };
  await turn("begin", { goal: null });
  await turn("accepted", { goal: first });
  assert.ok(latest().includes(block("goal", first)));
  await turn("changed", { goal });
  once(latest());
  await turn("~compact", { goal });
  assert.ok(!latest().includes(goal));
  await turn("continue", { goal });
  if (rebuilt) assert.ok(!latest().includes(goal), "its rebuilt instructions hold it");
  once(rebuilt ? rebuilt() : latest());
  await turn("next", { goal });
  assert.ok(!latest().includes(goal));
}
/** JSON lines of a file, oldest first. @param {string} file */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** The fake in `root` beside a program named `name`, as the catalogue knows the agent by it (an npm shim on Windows). @param {string} root @param {string} name */
const programNamed = (root, name) => {
  const at = join(root, name);
  mkdirSync(at, { recursive: true });
  if (process.platform === "win32") {
    copyFakeAcp(at);
    writeFileSync(join(at, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(at, `${name}.cmd`);
  }
  writeFileSync(join(at, name), `#!/bin/sh\nexec "${NODE}" "${join(FIXTURES, "fake-acp-agent.mjs")}" "$@"\n`);
  chmodSync(join(at, name), 0o755);
  return join(at, name);
};

/**
 * One turn's request as memory prepared it, and its context as the agent path lifts it (app/acp-turn.js).
 * @param {string} text @param {{ briefing?: string, goal?: string | null, graph?: boolean, history?: any[], repo?: string, prep?: any, memory?: any }} [o]
 *   `memory`: the agent's memory channel where no `prep` gives it, as one memory knows
 */
function prepared(text, { briefing = "B1", goal = null, graph = false, history = [], repo = "", prep = null, memory = null } = {}) {
  if (prep) briefing = prep.briefingInForce;
  const body = {
    model: "m",
    max_tokens: 100,
    system: [...(briefing ? [block("briefing", briefing)] : []), ...(goal ? [block("goal", goal)] : [])].join("\n\n"),
    messages: [...history, { role: "user", content: [text, RECALL, repo && block("repo", repo)].filter(Boolean).join("\n\n") }],
  };
  const context = agentContext({ format: "anthropic", body, graph, briefingIdentity: prep?.briefingIdentity });
  if (prep) context.memory = prep.agentMemory;
  else if (memory) context.memory = memory;
  return { body, context };
}
/** A memory channel with no changes to say, as memory gives a coding agent whose compaction it measured. */
const measured = { ids: [], cursor: { project: "p", epoch: "e", after: 0, at: 0 }, changes: () => ({ text: "", said: [], record: () => {} }) };

const newRule = "Always archive the blue receipts before launch.";

/** @param {any} w @param {string} project */
const decisions = (w, project) => {
  for (let i = 0; i < 10; i++) w.svc.archive.items.add({ projectId: project, kind: "decision", origin: "person", status: "confirmed", text: `Permit cyan run ${i} for preview.` });
};
/** @param {string} text */
const countDecisions = text => (text.match(/Permit cyan run/g) || []).length;
/** @param {any} w @param {string} channel @param {(text: string, o: any) => Promise<any>} run */
function changesChat(w, channel, run) {
  const y = w.session("reader", { memoryChannel: channel });
  return async (/** @type {string} */ text) => {
    const { prep } = await y.send(text);
    await run(text, { prep });
    if (text === "first") await w.session("writer").remember(newRule, { kind: "rule" });
    if (text === "~compact") {
      if (channel === "renew") prep.agentMemory?.compacted?.();
      else w.svc.archive.addCompaction(prep.chain, { fromTurn: 1, toTurn: prep.turnN, summaryText: "the archive", kind: "client", method: "summary" });
    }
    return prep;
  };
}
/** The chat so far: each message, then its echo. @param {string[]} said */
const echoed = (...said) => said.flatMap((t) => [{ role: "user", content: t }, { role: "assistant", content: `Echo: ${t}` }]);

/** Filament's own tools, as the server builds them: memory's on for the bridges, the graph's through a runner. */
const tools = {
  ...createAgentTools({
    memory: null,
    memoryToolsOn: () => false,
    turns: createAgentTurns(),
    subagents: () => null,
    graphs: () => ({
      apply: (/** @type {string} */ _chain, /** @type {any} */ input, /** @type {any} */ opts) => {
        const r = applyTasks(null, input, { at: 1, ...opts });
        return r.ok ? { ok: true, text: r.text, view: { goal: r.graph?.goal } } : { ok: false, error: r.error };
      },
    }),
  }),
  memoryOn: () => true,
};
/** Filament's own tools with memory on and open: a chat memory works in lists memory's tools. */
const withMemory = createAgentTools({ memory: { enabled: () => true, isOpen: () => true }, memoryToolsOn: () => true, turns: createAgentTurns(), subagents: () => null, graphs: () => null });

let dir = "";
before(() => {
  dir = mkdtempSync(join(tmpdir(), "filament-agent-context-"));
});
after(async () => {
  await removeDirs(dir);
});

describe("an ACP agent (AC4-1, AC4-4, AC4-5)", () => {
  /** @type {AcpBridge} */ let bridge;
  before(() => {
    bridge = new AcpBridge({ log: quiet });
    bridge.agentTools = tools;
  });
  after(() => bridge.shutdown());
  /** @param {string} id @param {Record<string, string>} [env] */
  const upstream = (id, env = {}) => ({
    id,
    name: id,
    type: "acp",
    acp: { command: NODE, args: [join(FIXTURES, "fake-acp-agent.mjs")], env: { FAKE_ACP_CALLS: join(dir, `${id}-calls.jsonl`), FAKE_ACP_LOG: join(dir, `${id}-prompts.jsonl`), ...env }, cwdDefault: dir, permissions: "allow-all" },
  });
  /** @param {any} up @param {string} text @param {any} [o] @param {boolean} [graph] */
  async function turn(up, text, o = {}, graph = false) {
    const { body, context: preparedContext } = prepared(text, o);
    const context = o.context || preparedContext;
    /** @type {any[]} */
    const events = [];
    const out = await bridge.run({ upstream: up, modelId: o.model || "fake-a", format: "anthropic", body, conversationId: o.chat || "chat", signal: o.signal, onEvent: (/** @type {any} */ ev) => events.push(ev), mcpBase: o.mcpBase || MCP_BASE, context, toolsAt: { chain: "ch_1", turn: "t_1", graph, ...(o.at || {}) }, ...(o.reseed ? { reseed: o.reseed } : {}) });
    return { out, events, context };
  }

  for (const [what, cue] of [["compacts", "~compact"], ["fails", "~failonce recall"], ["is stopped", "~steerable"]]) {
    test("Claude's recall stays on the record when the turn " + what + " after the prompt", () =>
      world({}, async w => {
        const up = upstream("claude-recall-" + what, { FAKE_ACP_CLAUDE: "1" });
        const reader = w.session("reader", { memoryChannel: "prompt" });
        const { prep: first } = await reader.send("hello");
        await turn(up, "hello", { prep: first });
        // Fill the change allowance so the answer has to come through recall.
        for (let i = 0; i < 14; i++) w.svc.archive.items.add({ projectId: first.project, kind: "rule", origin: "person", status: "confirmed", text: "Check region " + i + " against the archive. " + "Always compare all receipts. ".repeat(5) });
        const answer = "VermilionAster runs the onboarding queue synchronizer every forty seconds.";
        const { item } = await w.session("writer").remember(answer, { kind: "rule" });
        const question = cue + " When does VermilionAster run the onboarding queue synchronizer?";
        const { prep, r, requestId } = await reader.send(question);
        const context = agentContext({ format: "anthropic", body: r.body, graph: false, briefing: prep.briefingInForce, briefingIdentity: prep.briefingIdentity });
        context.memory = prep.agentMemory;
        const stop = new AbortController();
        const run = turn(up, question, { context, signal: stop.signal });
        if (what === "fails") await assert.rejects(run, /overloaded|Internal error/);
        else if (what === "is stopped") {
          try { await until(() => lines(join(dir, up.id + "-prompts.jsonl")).some(m => m.prompt.includes(cue)), "the prompt with recall"); }
          finally { stop.abort(); }
          assert.equal((await run).out.stopReason, "cancelled");
        } else await run;
        const prompt = lines(join(dir, up.id + "-prompts.jsonl")).at(-1).prompt;
        assert.equal(prompt.split(answer).length, 2);
        const log = w.svc.archive.injections.forRequest(requestId);
        assert.deepEqual(log.filter((/** @type {any} */ e) => e.ids.includes(item.id)).map((/** @type {any} */ e) => e.kind), ["turn"]);
        assert.ok(prep.injected > 0);
      }));
  }

  test("Claude that compacts before acknowledging a changed rule still gets it in the next context", () =>
    world({}, async w => {
      const up = upstream("claude-unheard", { FAKE_ACP_CLAUDE: "1" });
      const send = changesChat(w, "prompt", (text, o) => turn(up, text, o));
      for (const text of ["first", "~compact", "again", "done"]) await send(text);
      const prompts = lines(join(dir, "claude-unheard-prompts.jsonl")).map(p => p.prompt);
      assert.deepEqual(prompts.map(t => t.split(newRule).length - 1), [0, 1, 1, 0]);
    }));

  // (fails before: yes — the owner's of 12-19, Gap 1: after Claude's compaction only the changes since its opening
  // briefing were said; the briefing memory rebuilt on it never was)
  test("Claude hears changed rules once per compaction: after its own, in the briefing memory rebuilt, in place of the changes since its opening one", () =>
    world({}, async w => {
      const up = upstream("claude-changes", { FAKE_ACP_CLAUDE: "1" });
      const send = changesChat(w, "prompt", (text, o) => turn(up, text, o));
      for (const text of ["first", "yes", "~compact", "next", "done"]) await send(text);
      const prompts = lines(join(dir, "claude-changes-prompts.jsonl")).map(p => p.prompt);
      assert.deepEqual(prompts.map(t => t.split(newRule).length - 1), [0, 1, 0, 1, 0]);
      assert.ok(prompts[3].startsWith(`${UPDATE_HEAD}\n\n<filament-memory kind="briefing">`), prompts[3]);
      assert.ok(!prompts[3].includes('<filament-memory kind="changes">'));
      assert.ok(!prompts[4].includes('<filament-memory kind="briefing">'), "once");
    }));

  // (fails before: yes — the owner's of 12-19, Gap 1: after the compaction the correction was said again against the
  // briefing Claude opened with, which stayed the one in force)
  test("a correction lost to compaction: the briefing memory rebuilt after it holds the replacement, said once in place of the one with the retired rule Claude's system prompt still holds", () =>
    world({}, async w => {
      const up = upstream("claude-errata", { FAKE_ACP_CLAUDE: "1" });
      const x = w.session("writer"), y = w.session("reader", { memoryChannel: "prompt" });
      await x.remember(newRule, { kind: "rule" });
      const send = async (/** @type {string} */ text) => {
        const { prep, r } = await y.send(text);
        const context = agentContext({ format: "anthropic", body: r.body, graph: false, briefing: prep.briefingInForce, briefingIdentity: prep.briefingIdentity });
        context.memory = prep.agentMemory;
        await turn(up, text, { context });
        return prep;
      };
      await send("hello");
      const replacement = "Always archive the orange receipts before launch.";
      await x.correct(replacement, { of: newRule });
      await send("yes");
      const prep = await send("~compact");
      w.svc.archive.addCompaction(prep.chain, { fromTurn: 1, toTurn: 3, summaryText: "archive", kind: "client", method: "summary" });
      await send("next");
      await send("ok");
      const sent = lines(join(dir, "claude-errata-prompts.jsonl")).map(p => p.prompt);
      assert.deepEqual(sent.map(p => p.split("Memory correction:").length - 1), [0, 1, 0, 0, 0]);
      assert.deepEqual(sent.map(p => p.split(replacement).length - 1), [0, 1, 0, 1, 0]);
      assert.ok(sent[3].startsWith(`${UPDATE_HEAD}\n\n<filament-memory kind="briefing">`) && !sent[3].includes(newRule), sent[3]);
    }));

  test("Claude gets repository status with the prompt, outside its fixed system instructions", async () => {
    const up = upstream("claude-repo", { FAKE_ACP_CLAUDE: "1" });
    await turn(up, "first", { repo: "git-first" });
    await turn(up, "~compact");
    await turn(up, "next", { repo: "git-next" });
    for (const open of lines(join(dir, "claude-repo-calls.jsonl"))) assert.doesNotMatch(open.system || "", /git-first|git-next/);
    const prompts = lines(join(dir, "claude-repo-prompts.jsonl")).map(p => p.prompt);
    assert.deepEqual(prompts, [`first\n\n${RECALL}\n\n${block("repo", "git-first")}`, `~compact\n\n${RECALL}`, `next\n\n${RECALL}\n\n${block("repo", "git-next")}`]);
  });

  test("Claude's system prompt carries it as each session opens; a change goes ahead of the next prompt; the graph's switch reopens the session", async () => {
    const up = upstream("claudeish", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    const calls = () => lines(join(dir, "claudeish-calls.jsonl"));
    const sent = () => lines(join(dir, "claudeish-prompts.jsonl")).map((p) => p.prompt);
    const first = await turn(up, "hello");
    const [open] = calls().filter((c) => c.method === "session/new");
    assert.equal(open.system, standingText(first.context.standing));
    assert.match(open.mcpUrl, /^http:\/\/127\.0\.0\.1:9\/mcp\/[0-9a-f]{24}$/, "memory's tools over Filament's MCP server");
    assert.equal(sent().at(-1), `hello\n\n${RECALL}`, "nothing ahead: the system prompt has it; the recall after the words");
    assert.deepEqual([first.out.given.system, first.out.given.said, first.out.given.recall], [["briefing"], undefined, ["recall"]]);
    assert.ok(first.out.notes.some((/** @type {string} */ n) => /^acp: Filament's context — briefing in Claude's system prompt; memory's recall after the person's words/.test(n)), first.out.notes.join("\n"));

    const renewed = await turn(up, "again", { briefing: "B2" });
    assert.equal(sent().at(-1), `again\n\n${RECALL}`, "a renewed briefing is never said beside the one its system prompt holds");
    assert.equal(renewed.out.given.said, undefined);

    const onGraph = await turn(up, "plan it", { briefing: "B2", graph: true }, true);
    const reopened = calls().filter((c) => c.method === "session/resume").at(-1);
    assert.equal(reopened?.sessionId, onGraph.out.sessionId, "the same session, opened again");
    assert.notEqual(reopened.mcpUrl, open.mcpUrl, "at a new MCP address");
    assert.ok(reopened.system.includes(CODER_GRAPH_TEXT), "the graph's words in the system prompt it reopened with");
    assert.ok(reopened.system.includes(block("briefing", "B2")) && !reopened.system.includes(block("briefing", "B1")), "the renewed briefing takes the old one's place there");
    assert.equal(sent().at(-1), `plan it\n\n${RECALL}`);
    const token = String(reopened.mcpUrl).split("/").pop();
    const ctx = bridge.contextForMcpToken(token);
    assert.deepEqual([ctx?.chain, ctx?.graph, ctx?.native], ["ch_1", true, false]);
    assert.equal(bridge.contextForMcpToken(String(open.mcpUrl).split("/").pop()), null, "the old address stands for nothing");

    await turn(up, "set a goal", { briefing: "B2", graph: true, goal: "Ship v2" }, true);
    assert.match(String(sent().at(-1)), /^Filament's context for this session changed since your last message:\n\n<filament-memory kind="goal">/);
    await turn(up, "~compact", { briefing: "B2", graph: true, goal: "Ship v2" }, true);
    await turn(up, "go on", { briefing: "B2", graph: true, goal: "Ship v2" }, true);
    assert.equal(sent().at(-1), `${UPDATE_HEAD}\n\n${block("goal", "Ship v2")}\n\n---\ngo on\n\n${RECALL}`, "the goal said again after Claude compacted; the system prompt's stays");
  });

  // (fails before: yes — the trial of 11-11 with Antigravity 1.4.5 signed in: it declares a system channel of its own,
  // `_meta.antigravity.systemPrompt.append`, and takes Claude's shape nowhere, so Filament's context went ahead of its
  // first prompt, as for an agent with no channel)
  test("Antigravity's own system channel carries it as each session opens, never in Claude's shape; a session opened again with the same tools keeps it", async () => {
    const up = upstream("agyish", { FAKE_ACP_AGY_PROMPT: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    const calls = () => lines(join(dir, "agyish-calls.jsonl"));
    const sent = () => lines(join(dir, "agyish-prompts.jsonl")).map((p) => p.prompt);
    const first = await turn(up, "hello", { chat: "agy" });
    const [open] = calls().filter((c) => c.method === "session/new");
    assert.deepEqual([open.agySystem, open.system, open.agySnapshot], [standingText(first.context.standing), undefined, undefined], "its own channel alone, with no `snapshot`, which is Claude's");
    assert.equal(sent().at(-1), `hello\n\n${RECALL}`, "nothing ahead: its system prompt has it");
    assert.deepEqual([first.out.given.system, first.out.given.said], [["briefing"], undefined]);
    assert.ok(first.out.notes.some((/** @type {string} */ n) => /^acp: Filament's context — briefing in Antigravity's system prompt/.test(n)), first.out.notes.join("\n"));
    await turn(up, "on another model", { chat: "agy", briefing: "B2", goal: "Ship v2", model: "fake-b" });
    const reopened = calls().filter((c) => /^session\/(resume|load)$/.test(c.method)).at(-1);
    assert.equal(reopened?.sessionId, first.out.sessionId, "the same session, opened again in the other model's process");
    assert.deepEqual([reopened.agySystem, reopened.system], [open.agySystem, undefined], "the words it was opened with, in its own channel");
    assert.equal(sent().at(-1), `${UPDATE_HEAD}\n\n${block("goal", "Ship v2")}\n\n---\non another model\n\n${RECALL}`, "the goal set since, ahead of the prompt; the briefing its system prompt holds stays the session's one");
  });

  // (fails before: yes — the owner's of 11-25: Filament's tools shortened to Antigravity's budget said their first
  // sentence alone, and what they left out reached the agent nowhere; s6 g-agy: none is shortened, and the session is
  // split as it opens — its share declared, the rest at Filament's door, named in the door's words)
  test("Antigravity's session is split by its MCP token as it opens, and what its list leaves to the door stands in its context: in its system channel as it opens, a change ahead of the prompt, its end said", async () => {
    const base = upstream("splitish", { FAKE_ACP_AGY_PROMPT: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    const up = { ...base, acp: { ...base.acp, command: programNamed(dir, "agy"), args: [] } };
    const calls = () => lines(join(dir, "splitish-calls.jsonl"));
    const sent = () => lines(join(dir, "splitish-prompts.jsonl")).map((p) => p.prompt);
    let words = /** @type {string | null} */ ("- filament: 2 tools, 1 of them not among yours, reached here alone:\n  - mcp__filament__artifact: Make a page.");
    /** @type {any} */
    let split = { key: "k1", declared: { filament: ["mcp"] }, door: {}, bytes: 10, room: 100, over: false };
    /** @type {string[]} */
    const splitAsked = [];
    /** @type {(string | null | undefined)[]} */
    const doorAsked = [];
    bridge.toolSplitFor = async (token) => (splitAsked.push(token), split instanceof Error ? Promise.reject(split) : split);
    bridge.toolDoorFor = async (_door, token) => (doorAsked.push(token), words);
    try {
      const first = await turn(up, "hello", { chat: "split" });
      const [open] = calls().filter((c) => c.method === "session/new");
      assert.equal(splitAsked.length, 1);
      const [token] = splitAsked;
      assert.match(token, /^[0-9a-f]{24}$/, "by the session's MCP token");
      assert.equal(bridge.contextForMcpToken(token)?.split?.key, "k1", "the session holds it: Filament's server lists its share");
      assert.ok(doorAsked.includes(token));
      assert.equal(open.agySystem, standingText([...first.context.standing, doorBlocks(words)[0]]), "the door's words in Antigravity's system prompt as the session opens");
      assert.equal(sent().at(-1), `hello\n\n${RECALL}`, "nothing ahead: its system prompt has it");
      assert.deepEqual(first.out.given.system, ["briefing", DOOR_BLOCK]);
      // A turn that opens nothing weighs a split it never hands over: the session goes on with the one it opened with.
      split = { ...split, key: "k9" };
      await turn(up, "again", { chat: "split" });
      assert.equal(sent().at(-1), `again\n\n${RECALL}`, "said once");
      assert.equal(bridge.contextForMcpToken(token)?.split?.key, "k1", "the split it opened with");
      split = { ...split, key: "k1" };
      words = "- filament: 3 tools, 2 of them not among yours, reached here alone:\n  - mcp__filament__artifact: Make a page.\n  - mcp__filament__flow: Design a flow.";
      await turn(up, "changed", { chat: "split" });
      assert.equal(sent().at(-1), `${UPDATE_HEAD}\n\n${doorBlocks(words)[0].text}\n\n---\nchanged\n\n${RECALL}`, "the words that changed, ahead of the prompt");
      words = null;
      await turn(up, "whole", { chat: "split" });
      assert.ok(sent().at(-1).startsWith(`${UPDATE_HEAD}\n\n`) && sent().at(-1).includes(DOOR_GONE), sent().at(-1));
      // Filament's core set alone past the budget: its lightest declared, said.
      split = { ...split, key: "k2", over: true };
      const over = await turn(up, "hello", { chat: "split-over" });
      assert.ok(over.out.notes.some((/** @type {string} */ n) => /^acp: Filament's core tools alone pass .+'s budget for its servers' tools \(100 bytes\): the lightest of them are declared/.test(n)), over.out.notes.join("\n"));
      // None made: the session still opens, its core set alone listed, and the door's words still asked for.
      split = new Error("the connector is down");
      words = "- filament: 2 tools, 1 of them not among yours, reached here alone:\n  - mcp__filament__artifact: Make a page.";
      const failed = await turn(up, "hello", { chat: "split-failed" });
      assert.ok(failed.out.notes.some((/** @type {string} */ n) => /^acp: Filament could not weigh .+ \(the connector is down\): its core tools alone are declared/.test(n)), failed.out.notes.join("\n"));
      const failedToken = String(splitAsked.at(-1));
      assert.equal(bridge.contextForMcpToken(failedToken)?.split ?? null, null);
      assert.ok(doorAsked.includes(failedToken), "its words still say what the door holds");
    } finally {
      bridge.toolSplitFor = async () => null;
      bridge.toolDoorFor = async () => null;
    }
  });

  // (fails before: yes — the cache audit's sa_e6d289ec: every open again wrote Claude's system prompt from the context
  // as it stood, so a session reopened with the same tools — Filament restarted, another model's process, a session its
  // agent lost — sent its agent a system prompt other than the one its cache was written with)
  test("a session opened again with the same tools keeps the system prompt it was opened with; what changed goes ahead of the prompt", async () => {
    const up = upstream("keptish", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    const calls = () => lines(join(dir, "keptish-calls.jsonl"));
    const sent = () => lines(join(dir, "keptish-prompts.jsonl")).map((p) => p.prompt);
    const first = await turn(up, "hello", { chat: "kept" });
    const [open] = calls().filter((c) => c.method === "session/new");
    const moved = await turn(up, "on another model", { chat: "kept", briefing: "B2", goal: "Ship v2", model: "fake-b" });
    const reopened = calls().filter((c) => /^session\/(resume|load)$/.test(c.method)).at(-1);
    assert.equal(reopened?.sessionId, first.out.sessionId, "the same session, opened again in the other model's process");
    assert.equal(reopened.system, open.system, "the system prompt it was opened with");
    assert.equal(reopened.snapshot, false);
    assert.equal(sent().at(-1), `${UPDATE_HEAD}\n\n${block("goal", "Ship v2")}\n\n---\non another model\n\n${RECALL}`, "the goal set since, ahead of the prompt; no second briefing beside the one its system prompt holds");
    assert.deepEqual([moved.out.given.system, moved.out.given.said?.added], [undefined, ["goal"]], "nothing new in the system prompt; the goal said");
    await turn(up, "and back", { chat: "kept", briefing: "B2", goal: "Ship v2" });
    assert.equal(calls().filter((c) => /^session\/(resume|load)$/.test(c.method)).at(-1).system, open.system, "and so again, back in the first model's");
    assert.equal(sent().at(-1), `and back\n\n${RECALL}`, "said once");
  });

  // (fails before: no — a guard the review of b1f4c556b asked for: a failed turn tells a prompt that failed before its
  // session began from one that failed in it by the facts each prompt handed back, the object its session event carried)
  test("a turn's result is the facts its session event carried, the object itself", async () => {
    const { out, events } = await turn(upstream("factsacp"), "hello", { chat: "facts" });
    assert.equal(events.find((e) => e.type === "session")?.facts, out);
  });

  // (fails before: yes — the review of 21d92f3df: a session kept the tools it opened with when Memory settings came to
  // leave its chat out: the agent was offered memory's tools there, and told by Filament's server as it connected that it
  // has them, on every request; and a chat taken back in was offered none of them until a new session)
  test("a session whose chat Memory settings come to leave out opens again without memory's tools; taken back in, it opens again with them", async () => {
    const b = new AcpBridge({ log: quiet });
    b.agentTools = withMemory;
    const mcp = new McpToolServer({ bridge: b, tools: withMemory });
    /** What Filament's server told the agent of itself as it connected, oldest first. @type {string[]} */
    const told = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const end = res.end.bind(res);
        /** @type {any} */ (res).end = (/** @type {any} */ s) => {
          const words = JSON.parse(String(s ?? "null"))?.result?.instructions;
          if (typeof words === "string") told.push(words);
          return end(s);
        };
        void mcp.handle(req, res, String(req.url).split("/").pop(), raw);
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    const mcpBase = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
    const up = upstream("memout", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    /** A turn of the chat, its task graph on. `leftOut`: Memory settings leave the chat out now. @param {string} text @param {boolean} leftOut */
    const say = (text, leftOut) => {
      const { body, context } = prepared(text, { graph: true });
      return b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body, conversationId: "memout", onEvent: () => {}, mcpBase, context, toolsAt: { chain: "ch_1", turn: "t_1", graph: true, leftOut } });
    };
    /** How many of Filament's tools such a session lists. @param {boolean} leftOut */
    const listing = (leftOut) => withMemory.list({ cwd: "", upstream: "", chain: "ch_1", turn: null, graph: true, leftOut }).length + DOOR;
    try {
      const first = await say("hello", false);
      const out = await say("left out", true);
      const still = await say("still out", true);
      const back = await say("taken back in", false);
      const opens = lines(join(dir, "memout-calls.jsonl")).filter((c) => /^session\/(new|resume|load)$/.test(c.method));
      assert.deepEqual(opens.map((c) => [c.method, c.sessionId]), [["session/new", first.sessionId], ["session/resume", first.sessionId], ["session/resume", first.sessionId]], "the same session, opened again as memory left the chat out and as it took it back in, and not in between");
      assert.equal(new Set(opens.map((c) => c.mcpUrl)).size, 3, "each time at a new MCP address");
      assert.ok(listing(false) > listing(true), "memory's tools are among those a chat memory works in lists");
      assert.deepEqual(lines(join(dir, "memout-prompts.jsonl")).map((p) => p.mcpTools), [listing(false), listing(true), listing(true), listing(false)], "what the agent listed as its session opened");
      assert.deepEqual(told.map((w) => /its memory tools search and keep/.test(w)), [true, false, true], "what Filament's server told it as it connected");
      for (const r of [out, back]) assert.ok(r.notes.some((/** @type {string} */ n) => n.endsWith("resumed again: the task graph, memory's tools, what Filament's agent tool offers it, or the project's Space, changed the tools it takes")), r.notes.join("\n"));
      assert.equal(still.notes.some((/** @type {string} */ n) => / again: /.test(n)), false, still.notes.join("\n"));
    } finally {
      b.shutdown();
      await new Promise((r) => server.close(() => r(undefined)));
    }
  });

  // (fails before: yes — the cache audit's sa_e6d289ec: Filament's server read the sub-agent a session is, and a card
  // without the Space, from its turn alone, and the agent lists its tools as its session opens, before the turn is the
  // session's: a sub-agent's first list had no envelope to its lead, and the Space its card leaves out)
  test("a sub-agent's session lists, as it opens, the tools its turns list: its envelope to its lead, and no Space where its card has none", async () => {
    const b = new AcpBridge({ log: quiet });
    b.agentTools = withMemory;
    const mcp = new McpToolServer({ bridge: b, tools: withMemory });
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => void mcp.handle(req, res, String(req.url).split("/").pop(), raw));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    const mcpBase = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
    const up = upstream("subish", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    const by = { id: "sa_00000001", exchange: 1, name: "Audit" };
    try {
      const { body, context } = prepared("look into it");
      await b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body, conversationId: "subish", onEvent: () => {}, mcpBase, context, toolsAt: { chain: "ch_1", turn: "t_1", graph: false, by, space: false } });
      const names = withMemory.list({ cwd: "", upstream: "", chain: "ch_1", turn: null, graph: false, by, space: false }).map((t) => t.name);
      assert.ok(names.includes("envelope") && !withMemory.list({ cwd: "", upstream: "", chain: "ch_1", turn: null, graph: false }).some((t) => t.name === "envelope"), names.join(", "));
      assert.deepEqual(lines(join(dir, "subish-prompts.jsonl")).map((p) => p.mcpTools), [names.length + DOOR], "what it listed as its session opened");
    } finally {
      b.shutdown();
      await new Promise((r) => server.close(() => r(undefined)));
    }
  });

  // (fails before: yes — the bug hunt of 11-08: who the session is and its card's want of the Space were read off the
  // token the session opened with alone, which the sweep lets go of 30 minutes on — a sub-agent's turn running longer
  // lost them: its background_command refused, its envelope to its lead gone, and the Space its card has none of given)
  test("a sub-agent's turn that runs past the 30 minutes its opening token is kept stays its own: who it is, and no Space where its card has none", async () => {
    const b = new AcpBridge({ log: quiet });
    b.agentTools = tools;
    const up = upstream("longish", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SLOW_MS: "4000" });
    const by = { id: "sa_00000002", exchange: 1, name: "Builder" };
    try {
      const { body, context } = prepared("~slowstart build it");
      const running = b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body, conversationId: "longish", onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_1", turn: "t_1", graph: false, by, space: false } });
      const conv = /** @type {any} */ (await until(() => [...b.convs.values()].find((c) => c.mcpToken && c.upstreamId === "longish") || null, "its session"));
      b.sweep(Date.now() + 31 * 60_000);
      const ctx = b.contextForMcpToken(conv.mcpToken);
      assert.deepEqual([ctx?.chain, ctx?.by, ctx?.space], ["ch_1", by, false], "its turn runs: the session is still the sub-agent's");
      await running;
    } finally {
      b.shutdown();
    }
  });

  // (fails before: yes — sa_b28facdc's lead of 11-01: a session opened again with none of Filament's servers — memory's
  // tools its only ones, its chat come to be left out — kept its old token, so Filament's server still answered at the
  // old address as the session's. Since a18 an agent that keeps the tool definitions it first read, as this one does,
  // holds memory's still, gone: a fresh session starts in its place, with no server of Filament's)
  test("a session whose chat now gives it none of Filament's servers: a fresh one starts with none, and the old address stands for nothing", async () => {
    const b = new AcpBridge({ log: quiet });
    b.agentTools = withMemory;
    // What the session read of Filament's tools as it opened: memory's alone.
    b.toolsReadFor = async () => ({ read: { filament: { filament_memory_search: { k: { t: "object" }, p: { query: { t: "string" } }, r: ["query"] } } }, unknown: [] });
    const up = upstream("memonly", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    const calls = () => lines(join(dir, "memonly-calls.jsonl"));
    /** A turn of the chat, no tool of Filament's but memory's. @param {string} text @param {boolean} leftOut */
    const say = (text, leftOut) => {
      const { body, context } = prepared(text);
      return b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body, conversationId: "memonly", onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_1", turn: "t_1", graph: false, leftOut } });
    };
    try {
      const first = await say("hello", false);
      const [open] = calls().filter((c) => c.method === "session/new");
      const token = String(open.mcpUrl).split("/").pop();
      assert.equal(b.contextForMcpToken(token)?.chain, "ch_1", "memory's tools at its address");
      const went = await say("left out", true);
      assert.ok(went.notes.some((/** @type {string} */ n) => /keeps the tool definitions session \w{8} first read, and Filament's filament_memory_search is gone since: the session was let go/.test(n)), went.notes.join("\n"));
      const fresh = calls().filter((c) => c.method === "session/new").at(-1);
      assert.deepEqual([went.sessionId !== first.sessionId, fresh?.sessionId, fresh?.mcpUrl ?? null], [true, went.sessionId, null], "a fresh session, opened with no server of Filament's");
      assert.equal(b.contextForMcpToken(token), null, "its old address stands for nothing");
    } finally {
      b.shutdown();
    }
  });

  // (fails before: no — a guard the mutation pass asked for: an agent that connected as its session reopened at the
  // address it had was listed no team tools, and passed every test; driven by the visuals' switch since Teams went, the
  // plan's p8)
  test("a session reopened in a process of its own — a model switch, or Filament's restart — as its chat's tools change lists them as it connects", async () => {
    const mcp = new McpToolServer({ bridge, tools });
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => void mcp.handle(req, res, String(req.url).split("/").pop(), raw));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    const mcpBase = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
    try {
      const up = upstream("redraw", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
      const calls = () => lines(join(dir, "redraw-calls.jsonl"));
      await turn(up, "plan it", { chat: "redraw", mcpBase }, true);
      await turn(up, "draw it", { chat: "redraw", mcpBase, at: { visuals: true }, model: "fake-b" }, true);
      const [open] = calls().filter((c) => c.method === "session/new");
      const reopened = calls().filter((c) => c.method === "session/resume").at(-1);
      assert.deepEqual([reopened?.sessionId, reopened?.mcpUrl, reopened?.pid === open.pid], [open.sessionId, open.mcpUrl, false], "the same session at the same address, in another process");
      const listed = lines(join(dir, "redraw-prompts.jsonl")).map((p) => p.mcpTools);
      assert.deepEqual(listed, [2 + DOOR, 4 + DOOR], "the graph's tool and the checklist; then those and the two visual tools; each beside the door");
    } finally {
      await new Promise((r) => server.close(() => r(undefined)));
    }
  });

  // (fails before: yes — after Filament's restart no turn of the session is held while it opens again, and its list went
  // out without the tools that need the chat: the graph's, a plain chat's agent and wait. Seen live once Claude Code read
  // its tools as they stand, AG-77: a chat resumed after a restart had no agent tool. Its address is a new one: the
  // session map keeps no token on disk, the bug hunt of 10-30)
  test("after Filament's restart a session opens again at a new address and lists its chat's tools as it connects", async () => {
    const stateFile = join(dir, "restarted-state.json");
    /** @type {McpToolServer | null} */
    let mcp = null;
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => void mcp?.handle(req, res, String(req.url).split("/").pop(), raw));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
    const mcpBase = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
    const up = upstream("restarted", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    /** Filament, started: its bridge on the state file, its tools on the address the sessions were given. */
    const started = () => {
      const b = new AcpBridge(/** @type {any} */ ({ log: quiet, stateFile }));
      b.agentTools = tools;
      mcp = new McpToolServer({ bridge: b, tools });
      return b;
    };
    /** @param {AcpBridge} b @param {string} text */
    const say = (b, text) => {
      const { body, context } = prepared(text, { graph: true });
      return b.run({ upstream: up, modelId: "fake-a", format: "anthropic", body, conversationId: "restarted", onEvent: () => {}, mcpBase, context, toolsAt: { chain: "ch_1", turn: "t_1", graph: true } });
    };
    const one = started();
    /** @type {AcpBridge | null} */
    let two = null;
    try {
      const first = await say(one, "plan it");
      await until(() => existsSync(stateFile) && readFileSync(stateFile, "utf8").includes(String(first.sessionId)), "the chat saved, for a restart to read");
      one.shutdown();
      two = started();
      const second = await say(two, "go on");
      const calls = lines(join(dir, "restarted-calls.jsonl"));
      const [open] = calls.filter((c) => c.method === "session/new");
      const reopened = calls.filter((c) => c.method === "session/resume").at(-1);
      const token = (/** @type {any} */ c) => String(c?.mcpUrl).split("/").pop() || "";
      assert.deepEqual([second.sessionId, reopened?.sessionId, reopened?.pid === open.pid], [first.sessionId, open.sessionId, false], "the same session, in another process");
      assert.notEqual(token(reopened), token(open), "at a new address: no token was kept on disk");
      assert.deepEqual([two.contextForMcpToken(token(reopened))?.conv?.sessionId, two.contextForMcpToken(token(open))], [open.sessionId, null], "the new token stands for the chat's session, the old for nothing");
      assert.deepEqual(lines(join(dir, "restarted-prompts.jsonl")).map((p) => p.mcpTools), [2 + DOOR, 2 + DOOR], "the graph's tool and the checklist beside the door, as it opened and as it opened again");
    } finally {
      one.shutdown();
      two?.shutdown();
      await new Promise((r) => server.close(() => r(undefined)));
    }
  });

  // (fails before: no — a guard the mutation pass asked for: no test sent a turn after a compaction Filament asked for)
  test("after its own compaction asked for (Compact now under the way own, AC5-5), what was said ahead of the prompts is said again", async () => {
    const up = upstream("ownc", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_OWN_COMPACT: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    const sent = () => lines(join(dir, "ownc-prompts.jsonl")).map((p) => p.prompt);
    await turn(up, "hello");
    await turn(up, "set a goal", { goal: "Ship v2" });
    await turn(up, "and on", { goal: "Ship v2" });
    assert.equal(sent().at(-1), `and on\n\n${RECALL}`, "said once");
    await bridge.compactOwn({ upstream: up, conversationId: "chat", keep: "", fork: false, record: () => 1 });
    await turn(up, "go on", { goal: "Ship v2" });
    assert.equal(sent().at(-1), `${UPDATE_HEAD}\n\n${block("goal", "Ship v2")}\n\n---\ngo on\n\n${RECALL}`, "the goal said again; the system prompt's stays");
  });

  // (fails before: yes — the review of 60ee29c40: a cycle the agent began by itself handed Filament no `again`, so its
  // own compaction in that cycle took a role chosen since its session opened until the chat's next prompt)
  test("a cycle of the agent's own in which it compacts its context: what steers it, said ahead of its last prompt, comes back right after", async () => {
    const ROLE = "You run as the Lead: plan, then hand the work out.";
    const up = upstream("cyclec", { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SESSION_CAPS: "resume,close" });
    const sent = () => lines(join(dir, "cyclec-prompts.jsonl")).map((p) => p.prompt);
    /** @type {any[]} */
    const asked = [];
    bridge.onOwnCycle = (/** @type {any} */ cycle) => void asked.push(cycle);
    /** A turn of a harness chat, run as `role`. @param {string} text @param {string | null} role */
    const chatTurn = (text, role) => {
      const { body } = prepared(text);
      const context = agentContext({ format: "anthropic", body, graph: false, role });
      return bridge.run({ upstream: up, modelId: "fake-a", format: "anthropic", body, conversationId: "cyc", chain: "cyc", headers: { [COMPACTION_HEADER]: "0" }, onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "cyc", turn: "t_1", graph: false } });
    };
    try {
      const first = await chatTurn("hello", null);
      await chatTurn("~wake-compact", ROLE);
      const ahead = String(sent().at(-1));
      assert.ok(ahead.includes(`\n\n${ROLE}\n\n---\n~wake-compact`), `said ahead of the prompt: ${ahead}`);
      await until(() => asked.length > 0 || null, "the cycle's ask");
      /** @type {any[]} */
      const events = [];
      await bridge.listen({ upstream: up, sessionId: first.sessionId, onEvent: (/** @type {any} */ ev) => void events.push(ev) });
      assert.ok(events.some((e) => e.type === "compaction" && e.state === "completed"), JSON.stringify(events.map((e) => e.type)));
      const steer = events.find((e) => e.type === "session")?.steer;
      const again = steer?.again?.();
      assert.equal(again?.text, ROLE, "the role, as its last prompt said it");
      again?.mark();
      assert.equal(steer.again(), null, "said once");
    } finally {
      bridge.onOwnCycle = null;
    }
  });

  test("ACP carries the edited Goal intact across compaction", async () => {
    const up = upstream("goal-acp", { FAKE_ACP_CLAUDE: "1" });
    await editedGoal((text, opts) => turn(up, text, opts), () => lines(join(dir, "goal-acp-prompts.jsonl")).at(-1).prompt);
  });

  test("a bounded agent with no summary starts each renewed briefing at its own section cap", () =>
    world({}, async w => {
      const up = upstream("bounded-cap");
      const reader = w.session("reader", { memoryChannel: "renew" });
      for (const text of ["hello", "ok", "~compact", "again", "~compact", "done"]) {
        const { prep } = await reader.send(text);
        await turn(up, text, { prep });
        if (text === "hello") decisions(w, prep.project);
        if (text === "~compact") prep.agentMemory.compacted();
      }
      const prompts = lines(join(dir, "bounded-cap-prompts.jsonl")).map(p => p.prompt);
      assert.deepEqual(prompts.map(countDecisions), [0, 10, 0, 6, 0, 6]);
      for (const i of [3, 5]) assert.ok(!prompts[i].includes('<filament-memory kind="changes">'));
    }));

  test("a bounded prompt history hears a rule once between compactions, then in each renewed briefing", () =>
    world({}, async w => {
      const up = upstream("bounded-changes");
      const send = changesChat(w, "renew", (text, o) => turn(up, text, o));
      for (const text of ["first", "yes", "~compact", "next", "~compact", "done"]) await send(text);
      const prompts = lines(join(dir, "bounded-changes-prompts.jsonl")).map(p => p.prompt);
      assert.deepEqual(prompts.map(t => t.split(newRule).length - 1), [0, 1, 0, 1, 0, 1]);
      for (const i of [3, 5]) {
        assert.ok(prompts[i].includes('<filament-memory kind="briefing">'));
        assert.ok(!prompts[i].includes('<filament-memory kind="changes">'));
      }
    }));

  // (fails before: yes — the owner's of 12-19, Gap 1: only a bounded prompt history (Copilot's) had memory rebuild its
  // briefing on the agent's own compaction; Claude's and Codex's waited for a row in the chat's record to move its head,
  // which a compaction with neither a summary nor a cut leaves none of)
  test("Claude's own compaction has memory rebuild its briefing where it left the chat no row: said once with the next prompt, in place of the changes", () =>
    world({}, async w => {
      const up = upstream("claude-no-row", { FAKE_ACP_CLAUDE: "1" });
      const reader = w.session("reader", { memoryChannel: "prompt" });
      for (const text of ["hello", "ok", "~compact", "again", "done"]) {
        const { prep } = await reader.send(text);
        await turn(up, text, { prep });
        if (text === "hello") decisions(w, prep.project);
        if (text === "~compact") prep.agentMemory.compacted();
      }
      const prompts = lines(join(dir, "claude-no-row-prompts.jsonl")).map(p => p.prompt);
      assert.deepEqual(prompts.map(countDecisions), [0, 10, 0, 6, 0], "ten changes, then the rebuilt briefing at its section cap, once");
      assert.ok(prompts[3].startsWith(`${UPDATE_HEAD}\n\n<filament-memory kind="briefing">`) && !prompts[3].includes('<filament-memory kind="changes">'), prompts[3]);
      // Each coding agent's turn tells memory of the agent's own compaction, whatever its channel (app/acp-turn.js).
      const acpTurn = readFileSync(new URL("../src/app/acp-turn.js", import.meta.url), "utf8");
      assert.match(acpTurn, /if \(!host && !ownCall && channel\) mem\?\.prep\?\.agentMemory\?\.compacted\?\.\(\);/);
    }));

  test("an agent with no system channel hears it whole ahead of its first prompt, once", async () => {
    const up = upstream("plain");
    const sent = () => lines(join(dir, "plain-prompts.jsonl")).map((p) => p.prompt);
    const first = await turn(up, "hello");
    assert.equal(lines(join(dir, "plain-calls.jsonl")).find((c) => c.method === "session/new")?.system, undefined);
    assert.equal(sent().at(-1), `${CONTEXT_HEAD}\n\n${block("briefing", "B1")}\n\n---\nhello\n\n${RECALL}`);
    assert.deepEqual(first.out.given.said, { added: ["briefing"], removed: [], whole: true });
    await turn(up, "again");
    assert.equal(sent().at(-1), `again\n\n${RECALL}`);
  });

  test("the bare retry: a seeded first prompt refused for its size goes once more without the earlier conversation, in a new session", async () => {
    const up = upstream("tight", { FAKE_ACP_OVERFLOW_SEEDED: "1", FAKE_ACP_SESSION_CAPS: "close" });
    const r = await turn(up, "two", { history: echoed("one"), chat: "tight" });
    const opened = lines(join(dir, "tight-calls.jsonl")).filter((c) => c.method === "session/new").map((c) => c.sessionId);
    assert.equal(opened.length, 2, "a fresh session");
    assert.ok(lines(join(dir, "tight-calls.jsonl")).some((c) => c.method === "session/close" && c.sessionId === opened[0]), "the refused one let go");
    assert.equal(r.out.sessionId, opened[1]);
    assert.equal(r.out.seeded, false);
    assert.ok(r.events.some((e) => e.type === "text" && e.own && /the earlier conversation was too long for .* so it goes on without it, in a new session\./.test(e.text)), JSON.stringify(r.events.filter((e) => e.type === "text")));
    assert.ok(r.out.notes.includes("acp: the earlier conversation was too long for the agent (overflow): this new session goes on without it"), r.out.notes.join("\n"));
    assert.ok(!String(lines(join(dir, "tight-prompts.jsonl")).at(-1)?.prompt).includes("Earlier conversation"));
  });

  // (fails before: yes — words sent as the session opened went to the agent ahead of the turn's prompt; Claude ran them
  // as its first prompt)
  test("words into the turn wait for its prompt: a turn stopped before its prompt went out hands them back, never sent", async () => {
    const up = upstream("before-prompt", { FAKE_ACP_STEERING: "1" });
    const ac = new AbortController();
    /** @type {Promise<any> | null} */
    let sent = null;
    const { body, context } = prepared("hello");
    const out = await bridge.run({
      upstream: up, modelId: "fake-a", format: "anthropic", body, conversationId: "before-prompt", signal: ac.signal, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_1", turn: "t_1", graph: false },
      onEvent: (/** @type {any} */ ev) => {
        if (ev.type !== "session" || !ev.steer) return;
        sent = ev.steer.send("one more thing");
        ac.abort();
      },
    });
    assert.equal(out.stopReason, "cancelled");
    assert.equal(await sent, false, "handed back: it goes as the next message");
    assert.ok(!lines(join(dir, "before-prompt-calls.jsonl")).some((c) => c.method === "_session/steering"), "never sent to the agent");
  });

  // (fails before: yes — a harness chat's refused seed went bare too: HarnessV3-FailurePoints D9)
  test("a harness chat's refused seed: Filament compacts its copy, and a new session starts from that — or, refused again, goes bare", async () => {
    const up = upstream("reseeds", { FAKE_ACP_OVERFLOW_SEEDED: "1", FAKE_ACP_SESSION_CAPS: "close" });
    const opened = () => lines(join(dir, "reseeds-calls.jsonl")).filter((c) => c.method === "session/new").map((c) => c.sessionId);
    const said = (/** @type {any} */ r) => r.events.filter((/** @type {any} */ e) => e.type === "text" && e.own).map((/** @type {any} */ e) => e.text);
    // The compacted chat as Filament composes it: the compaction's id rides the request, and the seed says so.
    let asked = 0;
    const compacted = (/** @type {string} */ id) => async () => {
      asked++;
      return { body: prepared("two", { history: echoed("one, briefly") }).body, headers: { [COMPACTION_HEADER]: id } };
    };
    const r = await turn(up, "two", { history: echoed("one"), chat: "reseeds-a", reseed: compacted("7") });
    assert.equal(asked, 1);
    assert.equal(opened().length, 2, "the refused session, then a fresh one");
    assert.equal(r.out.sessionId, opened()[1]);
    assert.equal(r.out.seeded, true);
    assert.deepEqual(said(r), ["_filament: the earlier conversation was too long for reseeds to take in, so Filament compacts its copy of it, and a new session starts from that._\n\n"]);
    const seed = String(lines(join(dir, "reseeds-prompts.jsonl")).at(-1)?.prompt);
    assert.ok(seed.includes(`${COMPACTED_WORDS}:`) && seed.includes("one, briefly"), seed.slice(0, 300));
    // A compaction the agent refuses too: the message goes bare.
    const again = await turn(up, "two", { history: echoed("one"), chat: "reseeds-b", reseed: compacted("0") });
    assert.equal(opened().length, 5, "the refused session, the refused compaction's, then a bare one");
    assert.equal(again.out.seeded, false);
    assert.deepEqual(said(again).slice(1), ["_filament: compacted, the earlier conversation was still too long for reseeds to take in, so it goes on without it, in a new session._\n\n"]);
  });
});

describe("Codex (AC4-1, AC4-2, AC4-4, AC4-5)", () => {
  /** @type {CodexBridge} */ let bridge;
  before(() => {
    bridge = new CodexBridge({ log: quiet, stateFile: join(dir, "codex-sessions.json") });
    bridge.agentTools = tools;
  });
  after(() => bridge.shutdown());
  /** @param {string} id @param {Record<string, string>} [env] */
  const upstream = (id, env = {}) => ({
    id,
    name: id,
    type: "codex",
    acp: { command: NODE, args: [join(FIXTURES, "fake-codex-app-server.mjs")], env: { FAKE_CODEX_CALLS: join(dir, `${id}.jsonl`), ...env }, cwdDefault: dir, permissions: "allow-all" },
  });
  /** @param {string} id @param {string} method */
  const heard = (id, method) => lines(join(dir, `${id}.jsonl`)).filter((m) => m.method === method);
  /** @param {any} up @param {string} text @param {any} [o] @param {boolean} [graph] */
  async function turn(up, text, o = {}, graph = false) {
    const { body, context: preparedContext } = prepared(text, o);
    const context = o.context || preparedContext;
    if (o.authored) context.authored = o.authored;
    /** @type {any[]} */
    const events = [];
    const out = await bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: o.chat || "chat", onEvent: (/** @type {any} */ ev) => events.push(ev), mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_2", turn: "t_2", graph }, ...(o.reseed ? { reseed: o.reseed } : {}) });
    return { out, events, context };
  }
  /** The text of the newest turn/start: the user's message as Codex keeps it. @param {string} id */
  const said = (id) => heard(id, "turn/start").at(-1)?.params.input[0].text;
  /** What Filament said beside the newest prompt. @param {string} id */
  const beside = (id) => besideIn(join(dir, `${id}.jsonl`)).at(-1) ?? "";
  /** The chat's history as a thread was handed it: each call that carried more than Filament's own words. @param {string} id */
  const seeds = (id) => heard(id, "thread/inject_items").filter((m) => m.params.items.some((/** @type {any} */ i) => i.role !== "developer"));
  /** A prompt's recall, as it goes beside the prompt. */
  const BESIDE = `${PROMPT_HEAD}\n\n${RECALL}`;

  test("Codex uses the briefing of its newest open after each compaction, including its section cap", () =>
    world({}, async w => {
      const up = upstream("cx-cap");
      const reader = w.session("reader", { memoryChannel: "developer" });
      const counts = [];
      for (const text of ["hello", "ok", "~compact", "again", "resume", "~compact", "more", "resume", "~compact", "done"]) {
        if (text === "resume") bridge.letGo(up.id);
        const { prep } = await reader.send(text);
        await turn(up, text, { prep });
        if (text === "hello") decisions(w, prep.project);
        if (text === "~compact") w.svc.archive.addCompaction(prep.chain, { fromTurn: 1, toTurn: prep.turnN, summaryText: "the archive", kind: "client", method: "summary" });
        counts.push(countDecisions(beside(up.id)));
      }
      assert.deepEqual(heard(up.id, "thread/resume").map(m => countDecisions(m.params.developerInstructions)), [6, 6]);
      // After the first compaction, the briefing memory rebuilt beside the prompt, at its section cap, in place of the ten
      // changes since the opening one (the owner's of 12-19); an open names it after, and a compaction then takes none.
      assert.deepEqual(counts, [0, 10, 0, 6, 0, 0, 0, 0, 0, 0]);
    }));

  test("Codex counts an accepted early replay of changes once", () =>
    world({}, async w => {
      const up = upstream("cx-early-changes");
      const send = changesChat(w, "developer", (text, o) => turn(up, text, o));
      await send("first");
      await send("~compact");
      const again = () => besideAgainIn(join(dir, `${up.id}.jsonl`));
      await until(() => again().length === 1, "the replay");
      assert.ok(again()[0].includes(newRule));
      await send("next");
      // The briefing memory rebuilt after the compaction holds the rule; it is never said again as a change.
      assert.ok(beside(up.id).includes('<filament-memory kind="briefing">') && !beside(up.id).includes('<filament-memory kind="changes">'), beside(up.id));
      assert.equal(beside(up.id).split(newRule).length - 1, 1);
    }));

  test("Codex keeps a refused change due without copying it into the person's prompt", () =>
    world({}, async w => {
      const up = upstream("cx-refused-changes", { FAKE_CODEX_INJECT_FAIL: "1" });
      const send = changesChat(w, "developer", (text, o) => turn(up, text, o));
      for (const text of ["first", "second", "third"]) {
        await send(text);
        assert.ok(!said(up.id).includes(newRule));
      }
      const attempts = heard(up.id, "thread/inject_items").map(m => JSON.stringify(m.params.items).includes(newRule));
      assert.deepEqual(attempts, [false, true, true]);
    }));

  // (changed in the open: the owner's of 12-20 — Filament's words never go in a Codex user's message, which Codex keeps
  // whole through its compactions; the recall used to go there once, where Codex refused it as a developer item)
  test("a refused Codex update puts none of recall in the person's prompt, and the turn says it was not given", () =>
    world({}, async w => {
      const up = upstream("cx-refused-recall", { FAKE_CODEX_INJECT_FAIL: "1" });
      const reader = w.session("reader", { memoryChannel: "developer" });
      await turn(up, "hello", { prep: (await reader.send("hello")).prep });
      const { item } = await w.session("writer").remember(newRule, { kind: "rule" });
      const question = "How should I archive the blue receipts before launch?";
      const { prep, r, requestId } = await reader.send(question);
      const context = agentContext({ format: "anthropic", body: r.body, graph: false, briefing: prep.briefingInForce, briefingIdentity: prep.briefingIdentity });
      context.memory = prep.agentMemory;
      assert.ok(context.prompt.some(b => b.text.includes(newRule)));
      const { out } = await turn(up, question, { context });
      assert.equal(said(up.id), question);
      assert.ok(heard(up.id, "thread/inject_items").at(-1).params.items.some((/** @type {any} */ i) => JSON.stringify(i).includes(newRule)), "it was tried beside the prompt");
      assert.ok(out.notes.some((/** @type {string} */ n) => n.startsWith("codex: Filament's context was not given this turn: Codex refused it as a developer item (")), out.notes.join("\n"));
      assert.equal(out.given?.recall, undefined, "the turn's record does not say the recall was given");
      assert.ok(w.svc.archive.injections.forRequest(requestId).some((/** @type {any} */ e) => e.kind === "turn" && e.ids.includes(item.id)));
    }));

  test("Codex hears changes beside the prompt until compaction takes the resumed briefing", () =>
    world({}, async w => {
      const up = upstream("cx-changes");
      const send = changesChat(w, "developer", (text, o) => turn(up, text, o));
      const counts = [];
      for (const text of ["first", "yes", "~compact", "next", "resumed", "~compact", "done"]) {
        if (text === "resumed") bridge.letGo(up.id);
        await send(text);
        assert.equal(said(up.id), text);
        counts.push(beside(up.id).split(newRule).length - 1);
      }
      assert.deepEqual(counts, [0, 1, 0, 1, 0, 0, 0]);
      assert.ok(heard(up.id, "thread/resume").at(-1).params.developerInstructions.includes(newRule));
    }));

  test("a refused empty start gets one fixed line with Speed preserved, an unprobed version gets the line directly", async () => {
    for (const version of ["0.177.1", "0.154.0"]) {
      const up = upstream("cx-blank-" + version, { FAKE_CODEX_VERSION: version, FAKE_CODEX_EMPTY_FAIL: "1", FAKE_CODEX_TIERS: "1" });
      const message = "The verification completed";
      const { body, context } = prepared(message);
      const authored = { filament: [message], person: "" };
      const out = await bridge.run({
        upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: up.id, context: { ...context, authored },
        ...(version === "0.177.1" ? { codexSpeed: "fast" } : {}), onEvent: () => {}, mcpBase: MCP_BASE,
      });
      const starts = heard(up.id, "turn/start");
      assert.equal(starts.length, version === "0.177.1" ? 2 : 1);
      assert.equal(said(up.id), "Continue.");
      assert.equal(heard(up.id, "thread/inject_items").length, 1);
      assert.match(out.notes.join("\n"), /empty input/);
      if (version === "0.177.1") {
        assert.deepEqual(starts[0].params.input, []);
        assert.ok(starts.every(m => m.params.serviceTierForTurn === "priority"));
      }
    }
  });

  test("a Speed refusal on an empty turn does not retry it as a refusal of the input", async () => {
    const up = upstream("cx-no-fast", { FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_TIERS: "refuse" });
    const { body, context } = prepared("notice");
    await assert.rejects(bridge.run({
      upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: up.id,
      context: { ...context, authored: { filament: ["notice"], person: "" } }, codexSpeed: "fast", onEvent: () => {},
    }), { code: "CODEX_SPEED_UNAVAILABLE", message: /Fast unavailable/ });
    assert.deepEqual(heard(up.id, "turn/start").map(m => m.params.input), [[]]);
  });

  test("Stop between an empty start and the retry keeps its own reason with Fast on", async () => {
    const up = upstream("cx-blank-stop", { FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_TIERS: "1", FAKE_CODEX_EMPTY_FAIL: "1" });
    const { body, context } = prepared("notice");
    const stop = new AbortController();
    const tried = bridge.run({
      upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: up.id, signal: stop.signal,
      context: { ...context, authored: { filament: ["notice"], person: "" } }, codexSpeed: "fast",
      onEvent: e => { if (e.type === "step" && e.step === "sent") stop.abort(); },
    });
    assert.equal((await tried).stopReason, "cancelled");
    assert.equal(heard(up.id, "turn/start").length, 1);
  });

  test("a wake without a message leaves the next archived turn due for catch-up", async () => {
    const up = upstream("cx-no-message-wake", { FAKE_CODEX_VERSION: "0.177.1" });
    const history = [{ role: "user", content: "start" }, { role: "assistant", content: "working" }];
    await turn(up, "start");
    await turn(up, "", { history, authored: { person: "", filament: [], wakeOnly: true } });
    const away = "the other route took this";
    await turn(up, "now here", { history: [...history, { role: "user", content: away }, { role: "assistant", content: "done" }] });
    const catchUp = heard(up.id, "thread/inject_items").filter(m => JSON.stringify(m.params.items).includes(away));
    assert.equal(catchUp.length, 1);
    assert.deepEqual(catchUp[0].params.items.map(i => i.content[0].text), [away, "done"]);
    assert.equal(said(up.id), "now here");
  });

  test("the account and the worker profile are checked between history and the current notice without a refresh hook", async () => {
    for (const worker of [false, true]) {
      const up = upstream("cx-after-history-" + worker, { FAKE_CODEX_VERSION: "0.177.1" });
      if (worker) up.acp.shareWorkerHistory = true;
      const historyWent = () => heard(up.id, "thread/inject_items").length > 0;
      const checked = new CodexBridge({ log: quiet, upstreams: () => historyWent() ? [] : [up] });
      const { body, context } = prepared("notice", { history: [{ role: "user", content: "prior" }, { role: "assistant", content: "answer" }] });
      try {
        await assert.rejects(checked.run({
          upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: up.id, onEvent: () => {},
          context: { ...context, authored: { filament: ["notice"], person: "" } },
          ...(worker ? { sessionPurpose: "worker" } : { beforePrompt: () => {
            if (historyWent()) throw new Error("account gone");
          } }),
        }), worker ? /profile.*changed/i : /account gone/);
        const sent = heard(up.id, "thread/inject_items");
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0].params.items.map(item => item.content[0].text), ["prior", "answer"]);
        assert.equal(heard(up.id, "turn/start").length, 0);
      } finally {
        await checked.shutdown();
      }
    }
  });

  test("Filament turns start with empty input, and reports stay beside the person's literal words", async () => {
    const up = upstream("cx-authored", { FAKE_CODEX_VERSION: "0.177.1" });
    const report = "The background job completed.";
    const user = "[Filament: a background command has ended] is the text I typed";
    for (const kind of ["wake", "resume", "goal", "sync", "beside", "thread", "watch", "recovery", "follow-up"]) {
      const notice = "The next step for " + kind;
      await turn(up, report + "\n" + notice, { authored: { filament: [report, notice], person: "" } });
      assert.deepEqual(heard(up.id, "turn/start").at(-1).params.input, []);
      assert.ok(!beside(up.id).includes("message that follows"));
      assert.ok(beside(up.id).includes(report + "\n\n" + notice));
    }
    await turn(up, report + "\n" + user, { authored: { filament: [report], person: user } });
    assert.equal(said(up.id), user);
    assert.ok(beside(up.id).includes(report) && !beside(up.id).includes(user));
    await turn(up, user);
    assert.equal(said(up.id), user);
    assert.equal(beside(up.id), BESIDE);
  });

  // (changed in the open: the owner's of 12-20 — a refused notice went in the user's message, which Codex keeps whole
  // through its compactions)
  test("a refused developer notice never goes in the person's message: with their words the turn goes without it, with none it does not start", async () => {
    const up = upstream("cx-no-message", { FAKE_CODEX_INJECT_FAIL: "1" });
    const notice = "The command finished in the background.";
    await assert.rejects(
      turn(up, notice + "\n", { authored: { filament: [notice], person: "" } }),
      /^Error: Codex refused Filament's message for this turn as a developer item \(invalid items\), and Filament puts none of its words in your messages: the turn did not start$/,
    );
    assert.equal(heard(up.id, "turn/start").length, 0, "nothing was sent");
    const person = "review this result";
    const { out } = await turn(up, notice + "\n" + person, { authored: { filament: [notice], person } });
    assert.equal(said(up.id), person);
    assert.match(out.notes.join("\n"), /codex: Filament's context was not given this turn: Codex refused it as a developer item \(invalid items\), and none of it goes in the user role; what changed stays owed/);
    assert.equal(heard(up.id, "turn/start").length, 1);
    assert.equal(heard(up.id, "thread/inject_items").length, 2);
  });

  test("an unread developer notice goes again on compact", async () => {
    const up = upstream("cx-unread");
    const notice = "The command finished in the background.";
    const authored = { filament: [notice], person: "~compact" };
    await turn(up, notice + "\n~compact", { authored });
    assert.equal(said(up.id), "~compact");
    assert.equal(besideAgainIn(join(dir, up.id + ".jsonl")).filter(t => t.includes(notice)).length, 1);
  });

  test("an inputless start steers once after its unread notice is replayed, even if the turn has ended", async () => {
    for (const ended of [true, false]) {
      const up = upstream("cx-blank-replay-" + ended, { FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_HOOKS: "0" });
      const notice = ended ? "~compact ~finishnow" : "~steer ~compactfirst";
      const { body, context } = prepared(notice);
      const out = await bridge.run({
        upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: up.id, signal: AbortSignal.timeout(6000),
        context: { ...context, authored: { filament: [notice], person: "" } }, onEvent: () => {}, mcpBase: MCP_BASE,
      });
      assert.deepEqual(heard(up.id, "turn/start")[0].params.input, []);
      assert.equal(besideAgainIn(join(dir, up.id + ".jsonl")).filter(t => t.includes(notice)).length, 1);
      const steers = heard(up.id, "turn/steer");
      assert.equal(steers.length, 1);
      assert.deepEqual(steers[0].params.input, [{ type: "text", text: "", text_elements: [] }]);
      assert.equal(!!out.wakeOwed, ended);
    }
  });

  test("an accepted notice whose blank steer is refused leaves only a wake due", async () => {
    const up = upstream("cx-ended-steer", { FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_HOOKS: "0" });
    const { body, context } = prepared("~finishnow");
    const report = "The build passed";
    let steer, sent;
    const out = await bridge.run({
      upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: up.id, context, mcpBase: MCP_BASE,
      onEvent: (/** @type {any} */ e) => {
        if (e.type === "session") steer = e.steer;
        if (e.type === "text" && !sent) sent = steer.send(report, report, [], "filament").catch(() => false);
      },
    });
    assert.equal(await sent, true);
    assert.ok(out.wakeOwed);
    assert.equal(heard(up.id, "thread/inject_items").filter(c => JSON.stringify(c).includes(report)).length, 1);
  });

  test("a refused steer leaves an accepted frame in place and only the unaccepted part due", async () => {
    for (const by of /** @type {const} */ (["person", "filament"])) {
      const up = upstream("cx-ended-frame-" + by, { FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_HOOKS: "0" });
      const { body, context } = prepared("~finishnow");
      const pictures = [{ name: "frame.png", mediaType: "image/png", data: "iVBORw0KGgo=" }];
      const frame = "This is a frame from Filament";
      /** @type {import("../src/adapters/agents/turn-bridge.js").Steer | undefined} */
      let steer;
      let sent, accepted = 0;
      const out = await bridge.run({
        upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: up.id, context, mcpBase: MCP_BASE,
        onEvent: (/** @type {any} */ e) => {
          if (e.type === "session") steer = e.steer;
          if (e.type === "text" && !sent && steer) sent = steer.send(frame, "mine", pictures, by, [frame], () => accepted++).catch(() => false);
        },
      });
      assert.equal(await sent, by === "filament");
      assert.equal(accepted, by === "person" ? 1 : 0);
      if (by === "person") assert.equal(heard(up.id, "turn/steer").length, 0);
      assert.equal(heard(up.id, "thread/inject_items").filter(c => JSON.stringify(c).includes(frame)).length, 1);
      assert.equal(out.wakeOwed, by === "filament");
      if (by === "filament") {
        assert.deepEqual(out[WAKE_IMAGES], pictures);
        assert.ok(!JSON.stringify(out).includes(pictures[0].data));
      }
      assert.ok(steer);
      assert.equal(await steer.send(frame, frame, [], "filament"), false);
    }
  });

  test("a cancelled picture steer keeps only the picture pending after the notice was accepted", { timeout: 6000 }, async () => {
    const up = upstream("cx-stop-picture", { FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_HOOKS: "0", FAKE_CODEX_STEER_HANG: "1" });
    const pictures = [{ name: "frame.png", mediaType: "image/png", data: "iVBORw0KGgo=" }];
    const report = "Build passed with screenshot";
    const stop = new AbortController();
    const opts = { upstream: up, modelId: "gpt-6-astra", format: "anthropic", conversationId: up.id, mcpBase: MCP_BASE };
    let steer, sent;
    const run = bridge.run({
      ...opts, ...prepared("~steer"), signal: stop.signal,
      onEvent: (/** @type {any} */ e) => {
        if (e.type === "session") steer = e.steer;
        if (e.type === "text" && !sent) sent = steer.send(report, report, pictures, "filament");
      },
    });
    await until(() => heard(up.id, "turn/steer").length > 0, "the picture steer");
    stop.abort();
    const out = await run;
    assert.equal(await sent, true);
    assert.equal(out.stopReason, "cancelled");
    assert.equal(out.wakeOwed, true);
    assert.deepEqual(out[WAKE_IMAGES], pictures);
    assert.ok(!JSON.stringify(out).includes(pictures[0].data));
    await bridge.run({ ...opts, ...prepared("go"), onEvent: () => {} });
    await bridge.run({ ...opts, ...prepared("next"), onEvent: () => {} });
    assert.deepEqual(heard(up.id, "turn/start").map(m => m.params.input.filter((/** @type {any} */ i) => i.type === "image").length), [0, 1, 0]);
    assert.equal(heard(up.id, "thread/inject_items").filter(m => JSON.stringify(m).includes(report)).length, 1);
  });

  test("a stop releases a notice whose injection has not answered by the end of the turn", { timeout: 4500 }, async () => {
    const up = upstream("cx-unanswered-note", { FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_HOOKS: "0", FAKE_CODEX_INJECT_FAIL: "hang-notice" });
    const { body, context } = prepared("~finishnow");
    const stop = new AbortController();
    let steer, sent;
    const report = "The build passed";
    const run = bridge.run({
      upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: up.id, context, signal: stop.signal, mcpBase: MCP_BASE,
      onEvent: (/** @type {any} */ e) => {
        if (e.type === "session") steer = e.steer;
        if (e.type === "text" && !sent) sent = steer.send(report, report, [], "filament").catch(() => false);
      },
    });
    await until(() => heard(up.id, "thread/inject_items").some(c => JSON.stringify(c).includes(report)), "the unanswered notice");
    stop.abort();
    await run;
    assert.equal(await sent, false);
  });

  test("Codex steers with the person's words alone and wakes with no Filament words in user input", async () => {
    const up = upstream("cx-live-note", { FAKE_CODEX_VERSION: "0.177.1" });
    const report = "job 73 is complete";
    const frame = "the next message arrived after your reply";
    for (const person of ["", "keep the old name"]) {
      const { body, context } = prepared("~steer");
      let steer;
      let sent;
      await bridge.run({
        upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: up.id, context, mcpBase: MCP_BASE,
        onEvent: (/** @type {any} */ e) => {
          if (e.type === "session") steer = e.steer;
          if (e.type === "text" && !sent) sent = person ? steer.send(frame + " " + person, person, [], "person", [frame]) : steer.send(report, report, [], "filament");
        },
      });
      assert.equal(await sent, true);
      const note = heard(up.id, "thread/inject_items").at(-1).params.items;
      assert.equal(note.length, 1);
      assert.equal(note[0].role, "developer");
      assert.ok(note[0].content[0].text.includes(person ? frame : report));
      const { input, expectedTurnId } = heard(up.id, "turn/steer").at(-1).params;
      assert.ok(expectedTurnId);
      assert.deepEqual(input, [{ type: "text", text: person, text_elements: [] }]);
    }
  });

  test("Codex gets repository status only in the developer item beside each opening prompt", async () => {
    const up = upstream("cx-repo");
    for (const text of ["first", "~compact", "next"]) {
      const repo = text === "~compact" ? "" : "git-" + text;
      await turn(up, text, { repo });
      assert.equal(said(up.id), text);
      assert.equal(beside(up.id), repo ? BESIDE + "\n\n" + block("repo", repo) : BESIDE);
    }
    assert.doesNotMatch(heard(up.id, "thread/start")[0].params.developerInstructions, /git-first/);
  });

  // (fails before: yes — the owner's of 12-14: each briefing memory renewed as a thread compacted went ahead of a prompt,
  // in the user's message, and Codex keeps a thread's user messages whole through its compactions: a thread of 133 held
  // 16 briefings, 108K tokens the moment it had compacted. The owner's of 12-19 has the one memory rebuilt on the
  // thread's compaction said once beside its next prompt, a developer item, which Codex's next compaction drops)
  test("a thread holds its instructions' briefing and at most the one memory rebuilt since its newest compaction, and nothing of Filament's rides a user's message", async () => {
    const up = upstream("cx-one-briefing", { FAKE_CODEX_VERSION: "0.177.1" });
    await turn(up, "first", { memory: measured });
    assert.deepEqual([said(up.id), beside(up.id)], ["first", BESIDE], "the prompt alone is the user's message; its recall beside it");
    for (let i = 0; i < 4; i++) {
      const compacting = await turn(up, "~compact", { briefing: `renewed ${i}`, memory: measured });
      assert.equal(compacting.out.given.said, undefined, "no briefing before the compaction it is rebuilt on");
      const line = "[Filament: a background command has ended] " + i;
      const { out } = await turn(up, line, { briefing: "renewed " + i, authored: { filament: [line], person: "" }, memory: measured });
      assert.deepEqual([out.given.system, out.given.said], [undefined, { added: ["briefing"], removed: [], whole: false }]);
      assert.ok(beside(up.id).includes(line) && beside(up.id).includes(RECALL) && beside(up.id).includes(block("briefing", `renewed ${i}`)));
      assert.deepEqual(heard(up.id, "turn/start").at(-1).params.input, []);
    }
    assert.ok(heard(up.id, "turn/start").every(m => !/Filament|<filament-/.test(JSON.stringify(m.params.input))));
    const renewed = heard(up.id, "thread/inject_items").filter((m) => JSON.stringify(m.params.items).includes("renewed"));
    assert.deepEqual(renewed.map((m) => [m.params.items.map((/** @type {any} */ it) => it.role), JSON.stringify(m.params.items).match(/renewed \d/g)]), [0, 1, 2, 3].map((i) => [["developer"], [`renewed ${i}`]]), "each rebuilt one once, beside a prompt");
    assert.equal(heard(up.id, "thread/resume").length, 0, "nor is the thread opened again for one");
    // (fails before: no — a guard for the rebuilt briefing; changed in the open: the owner's of 12-20 — where Codex
    // refuses the developer item, none of Filament's context goes in the user's message, which Codex keeps whole)
    const refusing = upstream("cx-one-briefing-refused", { FAKE_CODEX_INJECT_FAIL: "1" });
    await turn(refusing, "first", { memory: measured });
    await turn(refusing, "~compact", { briefing: "renewed", memory: measured });
    const owed = await turn(refusing, "next", { briefing: "renewed", goal: "Ship v2", memory: measured });
    assert.equal(said(refusing.id), "next", "neither the rebuilt briefing nor what else changed goes in the user's message");
    assert.equal(owed.out.given?.said, undefined, "what changed stays owed");
    bridge.letGo(up.id);
    const { out } = await turn(up, "resumed", { briefing: "renewed 3", memory: measured });
    assert.ok(heard(up.id, "thread/resume").at(-1).params.developerInstructions.includes(block("briefing", "renewed 3")), "an open names the briefing in force: Codex rebuilds the thread's instructions from it as it next compacts");
    assert.deepEqual([out.given.system, out.given.said, beside(up.id)], [["briefing"], undefined, BESIDE]);
  });

  // (fails before: yes — a goal set since the thread opened was said in a user's message, and again in the middle of each
  // turn that compacted, since the instructions Codex rebuilt held none)
  test("a goal set since the thread opened is said beside its next prompt once, and an open names it: no compaction takes it", async () => {
    const up = upstream("cx-steers");
    const goal = { goal: "Finish this" };
    await turn(up, "first");
    const set = await turn(up, "new", goal);
    assert.deepEqual([said(up.id), beside(up.id)], ["new", `${UPDATE_HEAD}\n\n${block("goal", "Finish this")}\n\n${BESIDE}`]);
    assert.deepEqual(heard(up.id, "thread/resume").map((m) => m.params.developerInstructions.includes(block("goal", "Finish this"))), [true], "the thread opened again, its instructions naming the goal");
    assert.ok(set.out.notes.some((/** @type {string} */ n) => n.includes("opened again: what steers it changed")), set.out.notes.join("\n"));
    assert.ok(set.out.notes.some((/** @type {string} */ n) => /^codex: Filament's context — .*in a developer item ahead of the prompt: goal new or changed; memory's recall in a developer item ahead of the prompt/.test(n)), set.out.notes.join("\n"));
    await turn(up, "same", goal);
    assert.equal(beside(up.id), BESIDE, "said once");
    await turn(up, "~compact", goal);
    await turn(up, "after", goal);
    assert.deepEqual([beside(up.id), heard(up.id, "thread/resume").length], [BESIDE, 1], "its rebuilt instructions hold the goal: neither said nor opened again");
    await turn(up, "done");
    assert.ok(beside(up.id).startsWith(`${UPDATE_HEAD}\n\nThe session's goal no longer stands`), beside(up.id));
    assert.equal(heard(up.id, "thread/resume").length, 2, "an open names its going too");
  });

  test("a briefing that leaves is said gone beside the prompt, again once Codex rebuilt the instructions that hold it; one that returns is said whole", async () => {
    const up = upstream("cx-briefing-gone");
    await turn(up, "hello");
    await turn(up, "forget", { briefing: "" });
    assert.ok(beside(up.id).startsWith(`${UPDATE_HEAD}\n\nMemory's briefing no longer stands for this session.`), beside(up.id));
    await turn(up, "still off", { briefing: "" });
    assert.equal(beside(up.id), BESIDE, "said once");
    await bridge.compactOwn({ upstream: up, conversationId: "chat", base: 0, keep: "", fork: false, record: () => 5 });
    await turn(up, "after", { briefing: "" });
    assert.ok(beside(up.id).includes("Memory's briefing no longer stands"), "the instructions Codex rebuilt as it compacted hold the briefing");
    await turn(up, "restore", { briefing: "B5" });
    assert.equal(beside(up.id).split(block("briefing", "B5")).length, 2, "the thread has none: the one in force, whole");
  });

  // (changed in the open: the owner's of 12-20 — Filament's context went in the user's message once, which Codex keeps
  // whole through its compactions)
  test("where Codex refuses a developer item, none of Filament's context goes in the prompt: what changed stays owed, the thread's next open names it, and the turn's record says so", async () => {
    const up = upstream("cx-no-items", { FAKE_CODEX_INJECT_FAIL: "1" });
    await turn(up, "first");
    assert.equal(said(up.id), "first");
    const { out } = await turn(up, "second", { goal: "Finish this" });
    assert.equal(said(up.id), "second");
    assert.ok(out.notes.some((/** @type {string} */ n) => n.startsWith("codex: Filament's context was not given this turn: Codex refused it as a developer item (")), out.notes.join("\n"));
    assert.ok(!out.notes.some((/** @type {string} */ n) => /ahead of the prompt/.test(n)), out.notes.join("\n"));
    await turn(up, "third", { goal: "Finish this" });
    assert.equal(said(up.id), "third");
    assert.ok(JSON.stringify(heard(up.id, "thread/inject_items").at(-1).params.items).includes("Finish this"), "still owed: tried beside the next prompt");
    bridge.letGo(up.id);
    await turn(up, "resumed", { goal: "Finish this" });
    assert.ok(heard(up.id, "thread/resume").at(-1).params.developerInstructions.includes(block("goal", "Finish this")), "the open names what stands");
    assert.equal(said(up.id), "resumed");
  });

  test("a turn that failed after Filament's context went beside its prompt does not say it again", async () => {
    const up = upstream("cx-failed");
    await turn(up, "first");
    await assert.rejects(turn(up, "~fail", { goal: "Finish this" }), /limit/i);
    assert.ok(beside(up.id).includes(block("goal", "Finish this")));
    await turn(up, "retry", { goal: "Finish this" });
    assert.equal(beside(up.id), BESIDE, "the thread holds it since the try that failed");
  });

  // (fails before: yes — the review of 12-14: Codex compacts a thread as its turn begins, before it records the turn's
  // message, and lets go of the developer item that went ahead of it: its model read the message without Filament's
  // context for it)
  test("a compaction before Codex's first word takes what went beside the prompt: said again in the turn, once; one after its words takes nothing unread", async () => {
    const up = upstream("cx-again");
    const again = () => besideAgainIn(join(dir, `${up.id}.jsonl`));
    /** @param {string} text @param {string[]} dirs */
    const run = (text, dirs) => {
      const { body, context } = prepared(text);
      return bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: "again", onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_a", turn: "t_a", dirs } });
    };
    const notes = join(dir, "notes");
    await run("first", []);
    const late = await run("~compact ~afterwords", [notes]);
    assert.deepEqual(again(), [], "its model read what went beside the prompt before the compaction");
    assert.ok(!late.notes.some((/** @type {string} */ n) => n.includes("said again in the turn")), late.notes.join("\n"));
    const folders = `<filament-context kind="folders">\n${ADDED_WORDS} ${notes}.\n</filament-context>`;
    const early = await run("~compact ~twice", [notes]);
    await until(() => early.notes.some((/** @type {string} */ n) => n === "codex: Codex compacted the thread before its model read Filament's context for this message: said again in the turn, for its next step"), "the turn's note");
    assert.deepEqual(again(), [`${PROMPT_AGAIN_HEAD}\n\n${RECALL}\n\n${UPDATE_HEAD}\n\n${folders}`], "the prompt's blocks, with what the compacted thread lacks of the standing context: once a turn");
    assert.deepEqual([said(up.id), beside(up.id)], ["~compact ~twice", `${UPDATE_HEAD}\n\n${folders}\n\n${BESIDE}`], "as it went beside the prompt; the user's message is the prompt alone");
    await run("after", [notes]);
    assert.deepEqual([again().length, beside(up.id)], [1, `${UPDATE_HEAD}\n\n${folders}\n\n${BESIDE}`], "none for a turn without a compaction; what was said again counts as unsaid, so the next prompt says it");
    await run("on", [notes]);
    assert.equal(beside(up.id), BESIDE, "once");
    /** A turn whose prompt has no block of its own. @param {string} text @param {any} toolsAt */
    const bare = (text, toolsAt) => {
      const body = { model: "m", max_tokens: 100, system: block("briefing", "B1"), messages: [{ role: "user", content: text }] };
      return bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: "again", onEvent: () => {}, mcpBase: MCP_BASE, context: agentContext({ format: "anthropic", body, graph: false }), toolsAt: { chain: "ch_a", turn: "t_a", ...toolsAt } });
    };
    const more = join(dir, "more");
    await bare("~compact", { dirs: [notes, more] });
    await until(() => again().length === 2, "the update said again");
    assert.equal(again()[1], `${PROMPT_AGAIN_HEAD}\n\n${UPDATE_HEAD}\n\n<filament-context kind="folders">\n${ADDED_WORDS} ${notes}, ${more}.\n</filament-context>`, "the update alone");
    bridge.letGo(up.id);
    const handed = heard(up.id, "thread/inject_items").length;
    await bare("~compact", { dirs: [notes] });
    await bare("after", { dirs: [notes] });
    assert.deepEqual([heard(up.id, "thread/inject_items").length - handed, again().length], [1, 2], "the open named what went beside the prompt, and the instructions Codex rebuilt hold it: nothing to say again");
  });

  test("what Codex refuses said again in a turn, the turn's record notes; the change of the chat's MCP servers it carried goes with the next prompt", async () => {
    const up = upstream("cx-again-refused", { FAKE_CODEX_INJECT_FAIL: "running" });
    /** @param {string} text @param {any[]} mcp */
    const run = (text, mcp) => {
      const { body, context } = prepared(text);
      return bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: "refused", onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_r", turn: "t_r", mcp } });
    };
    await run("first", [{ name: "web", url: "http://127.0.0.1:9/mcp" }]);
    const out = await run("~compact", []);
    await until(() => out.notes.some((/** @type {string} */ n) => n.startsWith("codex: Codex compacted the thread before its model read Filament's context for this message, and refused it again (invalid items")), "the turn's note");
    assert.equal(besideAgainIn(join(dir, `${up.id}.jsonl`)).length, 1, "asked once");
    await run("after", []);
    assert.ok(beside(up.id).includes("- web was switched off or removed: its tools are gone.]"), beside(up.id));
    await run("on", []);
    assert.equal(beside(up.id), BESIDE, "once it went");
  });

  // (fails before: yes — the review of 12-14: an open that names no instructions leaves Codex the last it was named, so a
  // thread whose one block went kept it in the instructions Codex rebuilds, and was opened again at every turn)
  test("a thread whose every block went is opened again once, naming empty instructions: Codex lets go of the last named", async () => {
    const up = upstream("cx-unnamed");
    /** @param {string} text @param {string} mode */
    const run = (text, mode) => {
      const { body, context } = prepared(text, { briefing: "" });
      return bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: "unnamed", onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_u", turn: "t_u" }, permits: createAgentPermits({ rules: [], modeNow: () => /** @type {any} */ (mode), learned: null }) });
    };
    await run("hello", "read-only");
    assert.ok(String(heard(up.id, "thread/start")[0].params.developerInstructions).includes(READ_ONLY_TEXT));
    await run("lifted", "edit");
    assert.deepEqual(heard(up.id, "thread/resume").map((m) => m.params.developerInstructions), [""], "opened again, naming none");
    assert.equal(beside(up.id), `${UPDATE_HEAD}\n\n${READ_ONLY_LIFTED_WORDS}\n\n${BESIDE}`);
    await run("on", "edit");
    await run("still", "edit");
    assert.deepEqual([heard(up.id, "thread/resume").length, beside(up.id)], [1, BESIDE], "once");
    await run("~compact", "edit");
    await run("after", "edit");
    assert.deepEqual([heard(up.id, "thread/resume").length, beside(up.id)], [1, BESIDE], "the instructions Codex rebuilt hold no mode: its going is not said again");
  });

  // (fails before: yes — the review of 12-14: with Codex's feature on in the person's own config, a thread kept each
  // developer item through its compactions, as it keeps a user's messages)
  test("a thread given Filament's context holds Codex's feature that keeps a client's developer items off; a thread given none is left as the person set it", async () => {
    const up = upstream("cx-feature");
    await turn(up, "hello");
    assert.equal(heard(up.id, "thread/start")[0].params.config["features.retain_client_developer_messages"], false);
    bridge.letGo(up.id);
    await turn(up, "again");
    assert.equal(heard(up.id, "thread/resume")[0].params.config["features.retain_client_developer_messages"], false, "an open again too");
    const bare = upstream("cx-feature-bare");
    await bridge.run({ upstream: bare, modelId: "gpt-6-astra", format: "anthropic", body: { model: "m", max_tokens: 100, messages: [{ role: "user", content: "hello" }] }, conversationId: "bare", onEvent: () => {} });
    assert.ok(!("features.retain_client_developer_messages" in (heard(bare.id, "thread/start")[0].params.config || {})));
  });

  test("Codex carries the edited Goal intact across compaction", async () => {
    const up = upstream("goal-cx");
    await editedGoal((text, opts) => turn(up, text, opts), () => beside("goal-cx"), () => heard("goal-cx", "thread/resume").at(-1).params.developerInstructions);
    assert.ok(heard("goal-cx", "turn/start").every((m) => !m.params.input[0].text.includes("Check the")), "never in a user's message");
  });

  test("the developer instructions carry it as the thread opens, Filament's MCP server rides its config; a change goes beside the next prompt; the switch opens it again", async () => {
    const up = upstream("cx");
    const first = await turn(up, "hello");
    const [start] = heard("cx", "thread/start");
    assert.equal(start.params.developerInstructions, standingText(first.context.standing));
    const url = start.params.config["mcp_servers.filament"].url;
    assert.match(url, /^http:\/\/127\.0\.0\.1:9\/mcp\/[0-9a-f]{24}$/);
    assert.equal(start.params.config["mcp_servers.filament"].default_tools_approval_mode, "approve", "Filament's tools run without Codex asking the person first");
    // (fails before: yes — t-codex-upfront: Codex left every one of Filament's tools to its tool search)
    assert.deepEqual(start.params.config["mcp_servers.filament"].omit_tools_from, ["deferred"], "and loads them up front");
    assert.deepEqual([said("cx"), beside("cx")], ["hello", BESIDE], "what it opened with is not said again; the recall beside the prompt");
    assert.ok(first.out.notes.some((/** @type {string} */ n) => /^codex: Filament's context — briefing in Codex's developer instructions; memory's recall in a developer item ahead of the prompt/.test(n)), first.out.notes.join("\n"));
    assert.deepEqual(first.out.given.system, ["briefing"]);
    const ctx = bridge.contextForMcpToken(url.split("/").pop());
    assert.deepEqual([ctx?.native, ctx?.chain, ctx?.graph, ctx?.cwd], [false, "ch_2", false, first.out.cwd], "Filament's own tools, never the file tools");

    await turn(up, "again", { briefing: "B2" });
    assert.deepEqual([said("cx"), beside("cx")], ["again", BESIDE], "a renewed briefing is never said beside the one its instructions hold");
    assert.equal(heard("cx", "thread/resume").length, 0);

    await turn(up, "plan it", { briefing: "B2", graph: true }, true);
    assert.equal(heard("cx", "thread/unsubscribe").length, 1, "let go of first");
    const [resume] = heard("cx", "thread/resume");
    const url2 = resume.params.config["mcp_servers.filament"].url;
    assert.notEqual(url2, url);
    assert.ok(resume.params.developerInstructions.includes(CODER_GRAPH_TEXT) && resume.params.developerInstructions.includes(block("briefing", "B2")), "the open names the graph's words and the briefing in force");
    assert.match(beside("cx"), /^Filament's context for this session changed since your last message:\n\n<filament-context kind="tasks">/, "a resumed thread keeps the instructions its model reads until it compacts: the change goes beside the prompt too");
    assert.ok(!beside("cx").includes(block("briefing", "B2")), "the briefing waits for the compaction that rebuilds them");
    assert.deepEqual([bridge.contextForMcpToken(url2.split("/").pop())?.graph, bridge.contextForMcpToken(url.split("/").pop())], [true, null]);

    await turn(up, "~compact", { briefing: "B2", graph: true }, true);
    await turn(up, "go on", { briefing: "B2", graph: true }, true);
    assert.deepEqual([said("cx"), beside("cx")], ["go on", BESIDE], "Codex rebuilt its instructions from the resumed open's: nothing is said again");
  });

  // (fails before: yes — s4-standing, SS-29 and SS-02: a Codex thread never heard that its chat runs in Read-only mode, nor
  // the folders the chat adds for reading, which no field of a thread takes)
  test("the thread opens with the chat's Read-only mode and its added folders in its developer instructions; a folder added later goes beside the next prompt, again after a compaction until an open names it", async () => {
    const base = upstream("cxdirs");
    const up = { ...base, acp: { ...base.acp, permissions: "read-only" } };
    /** @param {string} text @param {string[]} dirs */
    const run = (text, dirs) => {
      const { body, context } = prepared(text);
      return bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: "dirs", onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_d", turn: "t_d", dirs } });
    };
    const notes = join(dir, "notes");
    await run("hello", [notes]);
    const [start] = heard("cxdirs", "thread/start");
    const dev = String(start.params.developerInstructions);
    assert.ok(dev.includes(READ_ONLY_TEXT), dev);
    assert.ok(dev.includes(`<filament-context kind="folders">\n${ADDED_WORDS} ${notes}.\n</filament-context>`), dev);
    assert.deepEqual([said("cxdirs"), beside("cxdirs")], ["hello", BESIDE], "what it opened with is not said again");
    const more = join(dir, "more");
    const both = `${UPDATE_HEAD}\n\n<filament-context kind="folders">\n${ADDED_WORDS} ${notes}, ${more}.\n</filament-context>\n\n${BESIDE}`;
    await run("again", [notes, more]);
    assert.equal(heard("cxdirs", "thread/resume").length, 0, "the same thread");
    assert.deepEqual([said("cxdirs"), beside("cxdirs")], ["again", both]);
    await run("~compact", [notes, more]);
    await run("after", [notes, more]);
    assert.equal(beside("cxdirs"), both, "said again: Codex rebuilt its instructions from the open's, which named the one folder");
    bridge.letGo("cxdirs");
    await run("resumed", [notes, more]);
    await run("~compact", [notes, more]);
    await run("on", [notes, more]);
    assert.equal(beside("cxdirs"), BESIDE, "an open named both since: the instructions Codex rebuilt hold them");
    await run("none", []);
    assert.ok(beside("cxdirs").includes(ADDED_GONE), beside("cxdirs"));
  });

  // (fails before: yes — the bug hunt of 11-08: once its thread had opened, a call's place was read off the thread
  // alone, which kept neither who the session is nor its card's want of the Space: a sub-agent's background_command and
  // envelope to its lead were refused, and the Space its card has none of was given)
  test("a sub-agent's thread stays its own once it has opened: who it is, and no Space where its card has none", async () => {
    const up = upstream("cx-sub");
    const by = { id: "sa_00000003", exchange: 1, name: "Builder" };
    const { body, context } = prepared("build it");
    await bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: "subagent:sa_00000003", headers: { "x-filament-subagent": "sa_00000003" }, onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_2", turn: "t_2", by, space: false } });
    const url = String(heard("cx-sub", "thread/start").at(-1)?.params.config["mcp_servers.filament"].url);
    const ctx = bridge.contextForMcpToken(url.split("/").pop() || "");
    assert.deepEqual([ctx?.conv?.sessionId != null, ctx?.chain, ctx?.by, ctx?.space], [true, "ch_2", by, false]);
  });

  // The owner's word of 11-02: a sub-agent compacts at the lower of 400K and 85% of its window. Codex takes it as its own
  // auto-compact limit, so it makes room in the middle of a turn, as Claude Code does with its auto-compact window.
  // (fails before: yes — Codex was handed no line: a sub-agent on it compacted at a point of its own)
  test("a sub-agent's thread opens with its compaction line as Codex's auto-compact limit; a main chat's line is not handed", async () => {
    const up = upstream("cx-line");
    /** @param {string} conversationId @param {Record<string, string>} headers */
    const open = async (conversationId, headers) => {
      const { body, context } = prepared("look", {});
      const out = await bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId, headers, onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_2", turn: "t_2" } });
      return { config: heard("cx-line", "thread/start").at(-1)?.params.config || {}, out };
    };
    const side = await open("subagent:sa_00000001", { "x-filament-subagent": "sa_00000001", [LINE_HEADER]: "400000" });
    assert.equal(side.config.model_auto_compact_token_limit, 400_000);
    // (fails before: yes — its turn's facts said nothing of where Codex makes room, so a running sub-agent's card had no
    // line to draw: the owner's of 11-12)
    assert.deepEqual(side.out.point, { at: 400_000, line: 400_000 }, "its facts say where it makes room by itself, as Claude Code's do");
    const main = await open("chain:ch_line", { [LINE_HEADER]: "850000" });
    assert.equal(main.config.model_auto_compact_token_limit, undefined, "a main chat's line is weighed by Filament between turns");
    assert.equal(main.out.point, undefined, "and its facts name no point of Codex's");
  });

  // (fails before: yes — the bug hunt of 11-02: a sub-agent's thread opened while nobody knew its window took no line,
  // and its follow-up, the line known by then, went on in the loaded thread as it was: Codex compacted at a point of its own)
  test("a sub-agent's thread opened with no line opens again with its line once the line is known; the same line leaves it as it is", async () => {
    const up = upstream("cx-line-late");
    /** A turn of the sub-agent, with the line its request names, if any. @param {string} text @param {string | null} line */
    const say = (text, line) => {
      const { body, context } = prepared(text, {});
      const headers = { "x-filament-subagent": "sa_00000002", ...(line ? { [LINE_HEADER]: line } : {}) };
      return bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: "subagent:sa_00000002", headers, onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_2", turn: "t_2" } });
    };
    const first = await say("look", null);
    assert.equal(heard("cx-line-late", "thread/start")[0].params.config.model_auto_compact_token_limit, undefined, "nobody knows its window yet");
    const out = await say("go on", "400000");
    assert.equal(heard("cx-line-late", "thread/unsubscribe").length, 1, "let go of the thread opened without a line");
    assert.deepEqual(heard("cx-line-late", "thread/resume").map((m) => [m.params.threadId, m.params.config.model_auto_compact_token_limit]), [[first.sessionId, 400_000]], "the same thread, opened again with its line");
    assert.ok(out.notes.some((/** @type {string} */ n) => n.endsWith("opened again: it opened with no compaction line, and Codex keeps a loaded thread's auto-compact limit as it opened")), out.notes.join("\n"));
    await say("and on", "400000");
    assert.deepEqual([heard("cx-line-late", "thread/unsubscribe").length, heard("cx-line-late", "thread/resume").length, heard("cx-line-late", "thread/start").length], [1, 1, 1], "the same line leaves the thread as it is");
  });

  // (fails before: no — a guard the review of b1f4c556b asked for: Codex's thread hands back its facts as its result, and a
  // failed turn tells a prompt that failed before its session began by that object)
  test("a turn's result is the facts its session event carried, the object itself", async () => {
    const { out, events } = await turn(upstream("cx-facts"), "hello", { chat: "facts" });
    assert.equal(events.find((e) => e.type === "session")?.facts, out);
  });

  // A team's lead's half, its server carrying the team's tools, went with Teams (the plan's p8).
  test("Codex lets one of Filament's calls run 600 s", async () => {
    const up = upstream("cx-wait");
    await turn(up, "hello", { chat: "wait" });
    const [start] = heard("cx-wait", "thread/start");
    const server = start.params.config["mcp_servers.filament"];
    assert.equal(server.tool_timeout_sec, 600, "the agent's wait for its sub-agents, and a call waiting for the developer, may hold a call that long");
    assert.equal(bridge.contextForMcpToken(server.url.split("/").pop())?.patienceMs, 600_000);
  });

  // (fails before: yes — the review of 21d92f3df: a thread kept the MCP server it opened with when Memory settings came to
  // leave its chat out, and Codex the memory's tools it listed from it; a chat taken back in was given none of them until a
  // new thread)
  test("a thread whose chat Memory settings come to leave out opens again without memory's tools; taken back in, it opens again with them", async () => {
    const up = upstream("cx-memout");
    /** A turn of the chat, its task graph on. `leftOut`: Memory settings leave the chat out now. @param {string} text @param {boolean} leftOut */
    const say = (text, leftOut) => {
      const { body, context } = prepared(text, { graph: true });
      return bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: "memout", onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_2", turn: "t_2", graph: true, leftOut } });
    };
    /** The token of Filament's server each open gave the thread, oldest first. */
    const tokens = () => [...heard("cx-memout", "thread/start"), ...heard("cx-memout", "thread/resume")].map((m) => String(m.params.config["mcp_servers.filament"].url).split("/").pop() || "");
    const said = "opened again: the task graph, memory's tools, what Filament's agent tool offers it, the project's Space, or the visuals' or the artifacts' switch, changed the tools it takes";
    const first = await say("hello", false);
    const out = await say("left out", true);
    assert.equal(heard("cx-memout", "thread/unsubscribe").length, 1, "let go of the thread given memory's tools");
    assert.deepEqual(heard("cx-memout", "thread/resume").map((m) => m.params.threadId), [first.sessionId], "the same thread, opened again");
    const [given, outAt] = tokens();
    assert.notEqual(outAt, given, "at a new address");
    assert.deepEqual([bridge.contextForMcpToken(outAt)?.leftOut, bridge.contextForMcpToken(given)], [true, null], "the new address stands for the chat memory leaves out, the old for nothing");
    assert.ok(out.notes.some((/** @type {string} */ n) => n.endsWith(said)), out.notes.join("\n"));
    await say("still out", true);
    assert.equal(heard("cx-memout", "thread/resume").length, 1, "the same status leaves the thread as it is");
    const back = await say("taken back in", false);
    assert.equal(heard("cx-memout", "thread/unsubscribe").length, 2);
    assert.equal(heard("cx-memout", "thread/resume").length, 2, "opened again as memory takes the chat back in");
    const backAt = tokens()[2];
    assert.deepEqual([bridge.contextForMcpToken(backAt)?.leftOut, bridge.contextForMcpToken(outAt)], [false, null]);
    assert.ok(back.notes.some((/** @type {string} */ n) => n.endsWith(said)), back.notes.join("\n"));
  });

  // (fails before: yes — the review of be487d62e: a load at the confined caller's thread's address while the thread opened
  // was handed no `confined`, nor one at an address whose turn was forgotten)
  test("a thread's address keeps memory's tools to the project for a caller that reaches no other sessions while the thread opens, and wherever no turn places the caller", async () => {
    const up = upstream("cx-confined", { FAKE_CODEX_SLOW_START_MS: "1500" });
    /** What each call of memory's tools at a thread's address was handed. @type {any[]} */
    const handed = [];
    const mcp = new McpToolServer({ bridge, tools: { ...withMemory, call: async (/** @type {string} */ _name, /** @type {any} */ _args, /** @type {any} */ ctx) => (handed.push(ctx), { text: "ok" }) } });
    /** Whether a load at a token's address, as Codex makes one, keeps to the project. @param {string} token */
    const keptAt = async (token) => {
      const res = { writeHead: () => {}, end: () => {}, on: () => {}, writableEnded: true };
      await mcp.handle({ method: "POST" }, res, token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "filament_memory_load", arguments: { session: "s_other" } } });
      return handed.at(-1)?.confined === true;
    };
    /** A new chat's turn, a load made at its thread's address while the thread opens. @param {string} chat @param {boolean} confined */
    const whileOpening = async (chat, confined) => {
      const before = heard("cx-confined", "thread/start").length;
      const { body, context } = prepared("hello");
      const run = bridge.run({ upstream: up, modelId: "gpt-6-astra", format: "anthropic", body, conversationId: chat, onEvent: () => {}, mcpBase: MCP_BASE, context, toolsAt: { chain: "ch_2", turn: "t_2", graph: false, ...(confined ? { confined: true } : {}) } });
      await until(() => heard("cx-confined", "thread/start").length > before, "its thread to open");
      const token = String(heard("cx-confined", "thread/start").at(-1).params.config["mcp_servers.filament"].url).split("/").pop() || "";
      const kept = await keptAt(token);
      assert.ok(bridge.pendingMcp.has(token), "the load was answered while the thread opened");
      await run;
      return { token, kept };
    };
    const away = await whileOpening("cx-away", true);
    const here = await whileOpening("cx-here", false);
    assert.deepEqual([away.kept, here.kept], [true, false], "as the turn opening each thread says");
    assert.deepEqual([await keptAt(away.token), await keptAt(here.token)], [true, false], "as each thread's turn says");
    // Turns that ended long ago are forgotten, the threads open still.
    bridge.sweepTurns(Date.now() + 31 * 60_000);
    assert.deepEqual([await keptAt(away.token), await keptAt(here.token)], [true, true], "an address no turn speaks for keeps to the project");
  });

  test("the bare retry: a seeded thread refused for its size, and the message goes again in a new one", async () => {
    const up = upstream("cx-tight", { FAKE_CODEX_OVERFLOW_SEEDED: "1" });
    const r = await turn(up, "two", { history: echoed("one"), chat: "tight" });
    assert.deepEqual([heard("cx-tight", "thread/start").length, seeds("cx-tight").length], [2, 1]);
    assert.equal(r.out.text, "Echo: two");
    assert.equal(r.out.seeded, false);
    assert.ok(r.events.some((e) => e.type === "text" && e.own && /so it goes on without it, in a new thread\./.test(e.text)));
    assert.ok(r.out.notes.includes("codex: the earlier conversation was too long for Codex (overflow): this new thread goes on without it"), r.out.notes.join("\n"));
  });

  test("a harness chat's refused seed is compacted and handed to a new thread; refused again, the message goes bare", async () => {
    const up = upstream("cx-reseed", { FAKE_CODEX_OVERFLOW_SEEDED: "1" });
    const reseed = async () => ({ body: prepared("two", { history: echoed("one, briefly") }).body, headers: { [COMPACTION_HEADER]: "7" } });
    const r = await turn(up, "two", { history: echoed("one"), chat: "reseed", reseed });
    const injected = seeds("cx-reseed");
    assert.deepEqual([heard("cx-reseed", "thread/start").length, injected.length], [3, 2], "the refused thread, the compaction's, then a bare one");
    assert.ok(JSON.stringify(injected[1].params).includes("one, briefly"), "the compacted history went to the second");
    assert.equal(r.out.text, "Echo: two");
    assert.ok(r.events.some((e) => e.type === "text" && e.own && /so Filament compacts its copy of it, and a new thread starts from that\./.test(e.text)));
    assert.ok(r.events.some((e) => e.type === "text" && e.own && /compacted, the earlier conversation was still too long for .* in a new thread\./.test(e.text)));
  });
});

describe("Cursor's SDK (AC4-1, AC4-5)", () => {
  /** @type {CursorSdkBridge} */ let bridge;
  const log = () => lines(join(dir, "sdk.jsonl"));
  before(() => {
    process.env.FAKE_SDK_LOG = join(dir, "sdk.jsonl");
    bridge = new CursorSdkBridge(/** @type {any} */ ({ log: quiet, loader: () => import(pathToFileURL(join(FIXTURES, "fake-cursor-sdk.mjs")).href) }));
    bridge.agentTools = tools;
  });
  after(() => {
    bridge.shutdown();
    delete process.env.FAKE_SDK_LOG;
  });
  const up = { id: "csdk", name: "csdk", type: "cursor-sdk", apiKey: "ck-test", acp: { cwdDefault: "" } };
  /** @param {string} text @param {any} [o] @param {boolean} [graph] */
  async function turn(text, o = {}, graph = false) {
    const { body, context } = prepared(text, o);
    /** @type {any[]} */
    const events = [];
    const out = await bridge.run({ upstream: { ...up, acp: { cwdDefault: dir } }, modelId: "grok-4.6", format: "anthropic", body, conversationId: "sdk-chat", onEvent: (/** @type {any} */ ev) => events.push(ev), context, toolsAt: { chain: "ch_3", turn: "t_3", graph } });
    return { out, events };
  }

  test("the context ahead of the first prompt; the graph's tool goes with each message once the switch is on, its calls Filament's own", async () => {
    await turn("hello");
    const first = log().filter((e) => e.event === "send").at(-1);
    assert.equal(first.prompt, `${CONTEXT_HEAD}\n\n${block("briefing", "B1")}\n\n---\nhello\n\n${RECALL}`);
    assert.equal(first.customTools.includes("tasks"), false);
    const on = await turn("~graph", { graph: true }, true);
    const sent = log().filter((e) => e.event === "send").at(-1);
    assert.ok(sent.customTools.includes("tasks"), JSON.stringify(sent.customTools));
    assert.ok(!sent.customTools.includes("agent"), "no agent tool where the session launches none");
    assert.match(sent.prompt, /^Filament's context for this session changed since your last message:\n\n<filament-context kind="tasks">/);
    assert.match(on.out.text, /graph:Added a\./);
    assert.deepEqual(on.out.tools.map((/** @type {any} */ t) => [t.title, t.routed]), [["tasks", false]], "a call to Filament's own tool is no file tool's routed call");
  });

  // (fails before: no — a guard the review of b1f4c556b asked for: as Codex's and the ACP agents')
  test("a turn's result is the facts its session event carried, the object itself", async () => {
    const { out, events } = await turn("hello");
    assert.equal(events.find((e) => e.type === "session")?.facts, out);
  });

  // (fails before: no — HarnessV4_Tasks B5: Cursor's refused seed ran in no test, its fake SDK refusing none)
  test("a harness chat's refused seed: Filament compacts its copy, and a new agent starts from that — or, refused again, goes bare", async () => {
    process.env.FAKE_SDK_OVERFLOW_SEEDED = "1";
    try {
      /** @param {string} chat @param {string} id  the compaction the remade request stands on */
      const tried = async (chat, id) => {
        const { body, context } = prepared("two", { history: echoed("one") });
        /** @type {any[]} */
        const events = [];
        let asked = 0;
        const reseed = async () => (asked++, { body: prepared("two", { history: echoed("one, briefly") }).body, headers: { [COMPACTION_HEADER]: id } });
        const before = log().filter((e) => e.event === "create").length;
        const out = await bridge.run({ upstream: { ...up, acp: { cwdDefault: dir } }, modelId: "grok-4.6", format: "anthropic", body, conversationId: chat, onEvent: (/** @type {any} */ ev) => events.push(ev), context, toolsAt: { chain: "ch_3", turn: "t_3", graph: false }, reseed });
        return { out, asked, made: log().filter((e) => e.event === "create").length - before, said: events.filter((e) => e.type === "text" && e.own).map((e) => e.text) };
      };
      const r = await tried("sdk-reseed-a", "7");
      assert.deepEqual([r.asked, r.made, r.out.seeded], [1, 2, true], "the refused agent, then a fresh one from the compaction");
      assert.deepEqual(r.said, ["_filament: the earlier conversation was too long for csdk to take in, so Filament compacts its copy of it, and a new agent starts from that._\n\n"]);
      const seed = String(log().filter((e) => e.event === "send").at(-1).prompt);
      assert.ok(seed.includes(`${COMPACTED_WORDS}:`) && seed.includes("one, briefly"), seed.slice(0, 300));
      // A compaction the agent refuses too: the message goes bare.
      const again = await tried("sdk-reseed-b", "0");
      assert.deepEqual([again.asked, again.made, again.out.seeded], [1, 3, false], "the refused agent, the refused compaction's, then a bare one");
      assert.deepEqual(again.said.slice(1), ["_filament: compacted, the earlier conversation was still too long for csdk to take in, so it goes on without it, in a new agent._\n\n"]);
    } finally {
      delete process.env.FAKE_SDK_OVERFLOW_SEEDED;
    }
  });

  // (fails before: no — a guard the mutation pass asked for: the agent's compaction left Filament's context counted as
  // said, so the agent never heard it again)
  test("once the agent compacts its context, the next prompt says Filament's context whole again", async () => {
    await turn("~compact");
    await turn("after");
    const sent = log().filter((e) => e.event === "send").at(-1);
    assert.ok(sent.prompt.startsWith(`${CONTEXT_HEAD}\n\n${block("briefing", "B1")}`), sent.prompt.slice(0, 300));
  });

  test("Cursor SDK carries the edited Goal intact across compaction", async () => {
    await editedGoal(turn, () => log().filter((e) => e.event === "send").at(-1).prompt);
  });
});

// (fails before: no — a guard the mutation pass asked for: an overflow of a turn that carried nothing, or a seeded
// turn's other failure, went again bare)
test("the bare retry is for a seeded turn refused for its size alone, not stopped", async () => {
  const bridge = new TurnBridge();
  const upstream = { id: "u", name: "u", type: "acp" };
  /** @param {any} e @param {any} [signal] */
  const tried = async (e, signal) => {
    let dropped = 0;
    /** @type {any[]} */
    const said = [];
    const turn = /** @type {any} */ ({ emit: (/** @type {any} */ ev) => said.push(ev) });
    const r = await bridge
      .retrySeed(e, { upstream, signal }, turn, { session: "session", drop: () => dropped++, again: async (/** @type {any} */ o) => (o.bare ? "again" : "reseeded") })
      .catch((/** @type {any} */ x) => (x === e ? "thrown" : x));
    return [r, dropped, said.length];
  };
  /** @param {string} errorKind @param {boolean} seeded */
  const failure = (errorKind, seeded) => Object.assign(new Error("refused"), { data: { errorKind }, ...(seeded ? { seededUnanswered: true } : {}) });
  assert.deepEqual(await tried(failure("contextWindowExceeded", true)), ["again", 1, 1]);
  assert.deepEqual(await tried(failure("contextWindowExceeded", false)), ["thrown", 0, 0], "a turn that carried nothing is the turn's failure");
  assert.deepEqual(await tried(failure("authentication_failed", true)), ["thrown", 0, 0], "a seeded turn's other failure is the turn's");
  assert.deepEqual(await tried(failure("contextWindowExceeded", true), { aborted: true }), ["thrown", 0, 0], "a stopped turn goes no further");
});

// (fails before: yes — a refused seed always went bare: HarnessV3-FailurePoints D9)
test("a refused seed with a way to fit it: compacted and sent again; no room made, refused again or a failure of its own, as each says", async () => {
  const bridge = new TurnBridge();
  const upstream = { id: "u", name: "Agent U", type: "acp" };
  const refusal = () => Object.assign(new Error("refused"), { data: { errorKind: "contextWindowExceeded" }, seededUnanswered: true });
  const MADE = { body: { messages: [] }, headers: { "x-filament-compaction": "7" } };
  // (fails before: yes — HarnessV4_Tasks B5: the way to fit the seed was told nothing of what the agent said it takes)
  {
    /** @type {any[]} */
    const heard = [];
    const turn = /** @type {any} */ ({ emit: () => {} });
    const reseed = async (/** @type {any} */ said) => (heard.push(said), MADE);
    const numbered = Object.assign(new Error("Internal error: Prompt is too long: 212000 tokens > 200000 maximum"), { seededUnanswered: true });
    for (const e of [numbered, refusal()]) await bridge.retrySeed(e, { upstream, reseed }, turn, { session: "thread", drop: () => {}, again: async () => "reseeded" });
    assert.deepEqual(heard, [{ max: 200000, counted: 212000 }, { max: null, counted: null }]);
  }
  /**
   * @param {() => Promise<any>} reseed @param {(o: any) => Promise<any>} again @param {{ aborted: boolean }} [signal]
   */
  const tried = async (reseed, again, signal) => {
    let dropped = 0;
    /** @type {any[]} */
    const runs = [];
    /** @type {string[]} */
    const said = [];
    const turn = /** @type {any} */ ({ emit: (/** @type {any} */ ev) => said.push(String(ev.text).replace(/^_filament: |\._\n\n$/g, "")) });
    const e = refusal();
    const r = await bridge
      .retrySeed(e, { upstream, signal, reseed }, turn, { session: "thread", drop: () => dropped++, again: async (/** @type {any} */ o) => (runs.push(o), again(o)) })
      .catch((/** @type {any} */ x) => (x === e ? "thrown" : x.message));
    return { r, dropped, runs, said };
  };
  const ok = async (/** @type {any} */ o) => (o.bare ? "bare" : "reseeded");
  const first = "the earlier conversation was too long for Agent U to take in, so Filament compacts its copy of it, and a new thread starts from that";
  assert.deepEqual(await tried(async () => MADE, ok), { r: "reseeded", dropped: 1, runs: [MADE], said: [first] });
  assert.deepEqual(await tried(async () => ({ error: "nothing can make room: no finished turn to fold, digest or summarize" }), ok), {
    r: "bare", dropped: 1, runs: [{ bare: true }],
    said: [first, "the compaction made no room (nothing can make room: no finished turn to fold, digest or summarize), so it goes on without the earlier conversation, in a new thread"],
  });
  assert.deepEqual((await tried(async () => { throw new Error("the writer broke"); }, ok)).said[1], "the compaction made no room (the writer broke), so it goes on without the earlier conversation, in a new thread");
  assert.deepEqual(await tried(async () => ({ error: "the transfer changed", stop: true }), ok), {
    r: "thrown", dropped: 1, runs: [], said: [first, "the transfer changed"],
  });
  const refusedAgain = async (/** @type {any} */ o) => { if (o.bare) return "bare"; throw refusal(); };
  assert.deepEqual(await tried(async () => MADE, refusedAgain), {
    r: "bare", dropped: 2, runs: [MADE, { bare: true }],
    said: [first, "compacted, the earlier conversation was still too long for Agent U to take in, so it goes on without it, in a new thread"],
  });
  const broke = async (/** @type {any} */ o) => { throw new Error(o.bare ? "bare broke" : "it broke otherwise"); };
  assert.deepEqual((await tried(async () => MADE, broke)).r, "it broke otherwise", "another failure of the compacted seed's is the turn's");
  // Stopped while Filament compacted: the turn goes no further.
  const stop = { aborted: false };
  assert.deepEqual(await tried(async () => ((stop.aborted = true), MADE), ok, stop), { r: "thrown", dropped: 1, runs: [], said: [first] });
});

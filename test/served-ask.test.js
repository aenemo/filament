// @ts-check
// Filament's ask, served to a coding agent whose program has no question tool of its own (SS-08, catalogues.js
// `agentServedAsk`: Copilot CLI, GLM Agent, Cursor's SDK route): listed to the chat's own agent alone, its question put on the
// turn's card and the person's answer its result — held within the agent's patience, and waited on again by number.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyFakeAcp, FIXTURES, startApp, parseSse } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { agentOwnAsk, agentServedAsk } from "../src/core/catalogues.js";
import { createHeldAsks, NOBODY_TO_ASK } from "../src/app/agent/held-asks.js";
import { createAgentTools } from "../src/app/agent-tools.js";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { agentContext } from "../src/app/agent-context.js";
import { NODE } from "./helpers/runtime.js";

/** A question's answer once its test gives it, and the forms it was asked with. */
const asker = () => {
  /** @type {any[]} */
  const forms = [];
  /** @type {(a: any) => void} */
  let settle = () => {};
  return {
    forms,
    answer: (/** @type {any} */ a) => settle(a),
    ask: (/** @type {any} */ form) => (forms.push(form), new Promise((r) => (settle = r))),
  };
};
const CHOICES = { question: "Which database?", options: [{ label: "SQLite (recommended)", description: "one file" }, { label: "Postgres" }] };

describe("Filament's ask, served where the agent's program has none (SS-08)", () => {
  // (fails before: yes — the catalogue said nothing of Cursor's CLI asking, so it was served no ask and told no line)
  test("the catalogue serves it to Cursor's SDK and to the probed agents that have none: never an agent with its own, nor one unprobed", () => {
    assert.equal(agentServedAsk({ type: "cursor-sdk" }), true, "Cursor's SDK route, whose SDK refuses its own");
    assert.equal(agentServedAsk({ type: "acp", acp: { command: "C:\\Users\\x\\AppData\\Roaming\\npm\\glm-acp-agent.cmd" } }), true, "GLM Agent, by its program's name");
    // Cursor's retired CLI is an agent made by hand now, unprobed.
    for (const command of ["agy", "claude-code-acp", "some-acp-agent", "agent", "cursor-agent"]) assert.equal(agentServedAsk({ type: "acp", acp: { command } }), false, command);
    assert.equal(agentServedAsk({ type: "codex" }), false, "Codex has its own");
    // (fails before: yes — Copilot CLI's ACP sessions never offer its ask_user, and the catalogue served it nothing)
    assert.equal(agentServedAsk({ type: "acp", acp: { command: "copilot" } }), true, "Copilot CLI, whose ask_user its ACP sessions leave out");
    assert.equal(agentServedAsk({ type: "acp", acp: { command: "grok" } }), false, "Grok Build has its own");
    assert.ok(agentOwnAsk({ type: "acp", acp: { command: "agy" } }), "agy's own is named instead");
    const standing = (/** @type {any} */ o) => agentContext({ format: "anthropic", body: { model: "m", messages: [{ role: "user", content: "hi" }] }, graph: false, ...o }).standing;
    const rule = standing({ work: "main", asks: true }).find((b) => b.id === "ask");
    assert.ok(rule, "the main agent's rule");
    assert.equal(rule.tool, "ask", "standing only where its session lists the tool");
    assert.match(rule.text, /- Use Filament's ask when the decision is genuinely the developer's/);
    assert.equal(standing({ work: "part", asks: true }).some((b) => b.id === "ask"), false, "a sub-agent's none");
    assert.equal(standing({ work: "main", asks: true, ask: "AskUserQuestion" }).some((b) => b.id === "ask"), false, "an agent with its own: its own named");
  });

  // (fails before: yes — Filament's server listed no ask to any coding agent)
  test("listed to a harness chat's own agent that is served it, never a sub-agent", async () => {
    const tools = createAgentTools({ memory: null, memoryToolsOn: () => false, turns: createAgentTurns(), subagents: () => null, graphs: () => null });
    const base = { cwd: "/p", upstream: "copilot", chain: "c1", graph: false };
    const has = (/** @type {any} */ ctx) => tools.list(/** @type {any} */ ({ ...base, ...ctx })).some((t) => t.name === "ask");
    assert.equal(has({ ask: true }), true, "the chat's own agent");
    assert.equal(has({}), false, "an agent not served it");
    assert.equal(has({ ask: true, chain: null }), false, "no chat");
    assert.equal(has({ ask: true, by: { id: "sa_1", exchange: 1 } }), false, "a sub-agent");
    assert.equal(has({ ask: true, report: true }), false, "a graph task's");
    const refused = await tools.call("ask", CHOICES, /** @type {any} */ ({ ...base, askPerson: async () => ({ outcome: "skipped" }) }));
    assert.equal(refused.isError, true);
    assert.match(refused.text, /^Not run: Filament's ask is not served in this session/);
  });

  // (fails before: yes — no held ask: a question outlived no call)
  test("the person's answer within the call is its result, their pick and words in their own terms", async () => {
    const held = createHeldAsks();
    const a = asker();
    const call = held.call(CHOICES, { chain: "c1", withinMs: 5_000, askPerson: a.ask });
    await until(() => a.forms.length === 1, "the question asked");
    const [form] = a.forms;
    assert.deepEqual([form.kind, form.from, form.questions.length], ["question", "filament-ask", 1]);
    const [q] = form.questions;
    assert.deepEqual([q.prompt, q.choices.map((/** @type {any} */ c) => [c.id, c.label, c.description]), q.words, q.several], ["Which database?", [["SQLite (recommended)", "SQLite (recommended)", "one file"], ["Postgres", "Postgres", ""]], "text", false]);
    a.answer({ outcome: "answered", answers: { answer: { chosen: ["Postgres"], words: "with pgvector" } } });
    assert.deepEqual(await call, { text: 'The developer answered your question (ask 1): "Postgres — with pgvector"' });
    const words = held.call({ question: "Name it?" }, { chain: "c1", withinMs: 5_000, askPerson: a.ask });
    await until(() => a.forms.length === 2, "the second asked");
    assert.deepEqual(a.forms[1].questions[0].choices, [], "no choices: words alone");
    a.answer({ outcome: "answered", answers: { answer: { chosen: [], words: "orders" } } });
    assert.deepEqual(await words, { text: 'The developer answered your question (ask 2): "orders"' }, "numbered on in its chat");
  });

  // (fails before: yes — a question past the agent's patience had no way to go on waiting)
  test("past the call's patience it says so, the question stays asked, and ask alone waits on to read the answer", async () => {
    const held = createHeldAsks();
    const a = asker();
    const at = { chain: "c1", withinMs: 30, askPerson: a.ask };
    const first = await held.call(CHOICES, at);
    assert.match(first.text, /^No answer yet \(ask 1, 1 s so far\): the question stays on the developer's page\. Call ask again with ask 1 alone to go on waiting/);
    assert.equal(a.forms.length, 1);
    const again = await held.call({ question: "Something else?" }, at);
    assert.deepEqual(again, { text: "your question waiting is ask 1: call ask with ask 1 alone to go on waiting for its answer", isError: true }, "one waits at a time");
    assert.deepEqual(await held.call({ ask: 2 }, at), { text: "you asked no ask 2: your question waiting is ask 1", isError: true });
    assert.deepEqual(await held.call({ ask: 1, question: "x" }, at), { text: "ask goes alone, to go on waiting for a question you asked — a new question takes question", isError: true });
    const waiting = held.call({ ask: 1 }, { ...at, withinMs: 5_000 });
    a.answer({ outcome: "answered", answers: { answer: { chosen: ["SQLite (recommended)"] } } });
    assert.deepEqual(await waiting, { text: 'The developer answered your question (ask 1): "SQLite (recommended)"' });
    assert.deepEqual(await held.call({ ask: 1 }, at), { text: "ask 1 is settled: you have no question waiting now", isError: true }, "read once");
    assert.equal(a.forms.length, 1, "never asked twice");
  });

  // (fails before: yes — as above)
  test("an answer that came between calls is read by ask alone, and a new question waits for it to be read", async () => {
    const held = createHeldAsks();
    const a = asker();
    const at = { chain: "c1", withinMs: 20, askPerson: a.ask };
    await held.call(CHOICES, at);
    a.answer({ outcome: "answered", answers: { answer: { chosen: ["Postgres"] } } });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(await held.call({ question: "Next?" }, at), { text: "the developer answered ask 1: call ask with ask 1 alone to read their answer", isError: true });
    assert.deepEqual(await held.call({ ask: 1 }, at), { text: 'The developer answered your question (ask 1): "Postgres"' });
  });

  // (fails before: yes — an answer that landed between calls was kept for a call that might never come)
  test("an answer that lands while no call waits reaches the agent as a note of Filament's, and ask alone says so", async () => {
    const held = createHeldAsks();
    const a = asker();
    /** @type {string[]} */
    const told = [];
    const at = { chain: "c1", withinMs: 20, askPerson: a.ask, tell: (/** @type {string} */ t) => void told.push(t), callOf: async () => ({ id: "call_7", round: 2 }) };
    assert.match((await held.call(CHOICES, at)).text, /^No answer yet \(ask 1/);
    assert.equal(a.forms[0].call, "call_7", "on the agent's own call: one card");
    a.answer({ outcome: "answered", answers: { answer: { chosen: ["Postgres"] } } });
    await until(() => told.length === 1, "told");
    assert.deepEqual(told, ['The developer answered your question (ask 1): "Postgres"']);
    assert.deepEqual(await held.call({ ask: 1 }, at), { text: "ask 1 is settled: its answer reached you as a note of Filament's: you have no question waiting now", isError: true });
    const b = asker();
    const next = held.call(CHOICES, { ...at, askPerson: b.ask, withinMs: 5_000 });
    await until(() => b.forms.length === 1, "a new question asked at once");
    b.answer({ outcome: "answered", answers: { answer: { chosen: ["SQLite (recommended)"] } } });
    assert.deepEqual(await next, { text: 'The developer answered your question (ask 2): "SQLite (recommended)"' });
    assert.equal(told.length, 1, "read by its call: told nothing");
  });

  // (fails before: yes — as above)
  test("a skip, nobody to ask, the turn's stop and the call's own end each say so; one its run let go of lets the next be asked", async () => {
    const held = createHeldAsks();
    const nobody = await held.call(CHOICES, { chain: "c1", withinMs: 1_000, askPerson: async () => ({ outcome: "skipped", reason: "nobody could be asked here" }) });
    assert.deepEqual(nobody, { text: "Not answered (ask 1): nobody could be asked here. Go on with your recommendation, and say which you took." });
    const skipped = await held.call(CHOICES, { chain: "c1", withinMs: 1_000, askPerson: async () => ({ outcome: "skipped" }) });
    assert.deepEqual(skipped, { text: "The developer skipped your question (ask 2). Go on with your recommendation, and say which you took." });
    const stopped = await held.call(CHOICES, { chain: "c1", withinMs: 1_000, askPerson: async () => ({ outcome: "cancelled" }) });
    assert.deepEqual(stopped, { text: "No answer (ask 3): the turn is being stopped." });
    assert.deepEqual(await held.call(CHOICES, { chain: "c1", withinMs: 1_000, askPerson: null }), { text: NOBODY_TO_ASK, isError: true });
    const a = asker();
    const cut = new AbortController();
    const call = held.call(CHOICES, { chain: "c1", withinMs: 5_000, askPerson: a.ask, signal: cut.signal });
    await until(() => a.forms.length === 1, "asked");
    cut.abort();
    assert.deepEqual(await call, { text: "No answer (ask 4): the call was stopped before the developer answered.", isError: true });
    assert.deepEqual(await held.call(CHOICES, { chain: "c1", withinMs: 20, askPerson: a.ask }), { text: "your question waiting is ask 4: call ask with ask 4 alone to go on waiting for its answer", isError: true }, "a cut call leaves its question asked");
    a.answer({ outcome: "cancelled" });
    await new Promise((r) => setTimeout(r, 0));
    // Its run's end settles a question between calls: the next one is asked afresh.
    const ended = asker();
    await held.call(CHOICES, { chain: "c1", withinMs: 20, askPerson: ended.ask });
    ended.answer({ outcome: "cancelled" });
    await new Promise((r) => setTimeout(r, 0));
    const b = asker();
    const fresh = held.call(CHOICES, { chain: "c1", withinMs: 5_000, askPerson: b.ask });
    await until(() => b.forms.length === 1, "the next question asked");
    b.answer({ outcome: "answered", answers: { answer: { chosen: ["Postgres"] } } });
    assert.deepEqual(await fresh, { text: 'The developer answered your question (ask 6): "Postgres"' });
  });
});

describe("Filament's ask through the app, to an agent served it (SS-08)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-served-ask-"));
  const projDir = join(root, "project");
  const seenLog = join(root, "seen.jsonl");
  // Opened once the person answered: the clocked agent's next call goes then (the fake's FAKE_ACP_MCP_GATE).
  const gate = join(root, "mcp-gate");
  /** The fake in `dir` beside a program named `name`, as the catalogue knows the agent by it. @param {string} dir @param {string} name */
  const programNamed = (dir, name) => {
    const at = join(root, dir, name);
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
  before(async () => {
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    const env = { FAKE_ACP_SEEN: seenLog };
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "copilot", name: "Copilot CLI", type: "acp", acp: { command: programNamed("copilot", "copilot"), args: [], env, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          // The agent's own clock on a call, played fast: its first call of ask ends before the person answers.
          { id: "clocked", name: "Copilot CLI", type: "acp", acp: { command: programNamed("clocked", "copilot"), args: [], env: { ...env, FAKE_ACP_MCP_GATE: gate, FAKE_CALL_CLOCK: JSON.stringify({ silentMs: 60_000, progressMs: 60_000, scale: 0.02 }) }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "plain", name: "plain", type: "acp", acp: { command: NODE, args: [join(FIXTURES, "fake-acp-agent.mjs")], env, cwdDefault: projDir, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = ["copilot", "clocked", "plain"].map((id) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /** @param {string} model */
  const session = async (model) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain" } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { res, runId: String(res.headers.get("x-filament-request-id")) };
  };
  /** @param {string} runId @returns {Promise<any[]>} */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** @param {Response} res */
  const words = async (res) => {
    let said = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") said += data.delta?.text ?? "";
    return said;
  };
  /** What the fakes saw, a JSON line each. @returns {any[]} */
  const seen = () => (existsSync(seenLog) ? readFileSync(seenLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

  // (fails before: yes — Cursor's CLI's session listed no ask, its rules named none, and its call was refused as no tool)
  test("its session lists Filament's ask and its rules name it; its question goes on the card, the answer comes back", async () => {
    const { res, runId } = await turn(await session("copilot/fake-a"), `~mcpcall ask ${JSON.stringify(CHOICES)}`);
    const ask = await until(async () => (await runEvents(runId)).find((e) => e.type === "ask") || null, "the question on the card");
    assert.deepEqual([ask.kind, ask.waits, ask.form.from, ask.form.questions[0].prompt], ["question", true, "filament-ask", "Which database?"]);
    assert.ok(ask.call, "on the agent's own call");
    assert.equal((await runEvents(runId)).some((e) => e.type === "tool-start" && e.id === `ask:${ask.id}`), false, "one card: the agent's own call's");
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { answer: { chosen: ["Postgres"] } } } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.match(await words(res), /mcp:The developer answered your question \(ask 1\): "Postgres"/);
    const opened = seen().filter((s) => s.what === "open");
    const askOpen = opened.find((s) => s.tools?.some((/** @type {any} */ t) => t.name === "ask"));
    assert.ok(askOpen, `its session lists ask as it opens: ${JSON.stringify(opened.map((s) => s.tools?.map((/** @type {any} */ t) => t.name)))}`);
    assert.match(String(askOpen.mcpInstructions || ""), /Its `ask` puts a question to the person on their page/);
    const prompt = seen().find((s) => s.what === "prompt" && s.sessionId === askOpen.sessionId);
    assert.match(String(prompt?.text || ""), /- Use Filament's ask when the decision is genuinely the developer's/, "its standing rules name it");
  });

  // (fails before: yes — an answer that landed after the agent's own clock ended its call reached the agent nowhere)
  test("an answer after the agent's own clock ended its call reaches the agent as Filament's note", async () => {
    const { res, runId } = await turn(await session("clocked/fake-a"), `~clocked ~thengate
~mcpcall ask ${JSON.stringify(CHOICES)}
~mcpthen ask {"ask":1}`);
    const ask = await until(async () => (await runEvents(runId)).find((e) => e.type === "ask") || null, "the question on the card");
    await until(() => seen().some((x) => x.what === "answer" && x.tool === "ask" && x.error), "its own clock ended the call");
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { answer: { chosen: ["Postgres"] } } } });
    assert.equal(r.status, 200, await r.clone().text());
    writeFileSync(gate, "");
    const said = await words(res);
    assert.match(said, /ask 1 is settled: its answer reached you as a note of Filament's/, "its next call reads that it was told");
    assert.match(said, /The developer answered your question \(ask 1\): "Postgres"/, "told it in its turn");
  });

  // (fails before: no — an agent the catalogue serves no ask was never given one; held here)
  test("an agent the catalogue serves none is listed no ask and told no line", async () => {
    const before = seen().length;
    const { res } = await turn(await session("plain/fake-a"), "hello");
    await words(res);
    const mine = seen().slice(before);
    const open = mine.find((s) => s.what === "open");
    assert.ok(open, "its session opened");
    assert.equal(open.tools.some((/** @type {any} */ t) => t.name === "ask"), false);
    const prompt = mine.find((s) => s.what === "prompt");
    assert.doesNotMatch(String(prompt?.text || ""), /Use Filament's ask/);
  });
});

// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { runCli } from "../src/cli/main.js";
import { EXIT } from "../src/cli/client.js";
import { estimateTokens } from "../src/core/tokens.js";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { createAgentTools } from "../src/app/agent-tools.js";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { agentToolFor, TASKS_TOOL } from "../src/app/agent/tools.js";
import { THREAD_TOOL_THERE } from "../src/app/agent/thread-tool.js";
import { ARTIFACT_GUIDE, ARTIFACT_TOOL } from "../src/app/agent/artifacts.js";
import { BROWSER_TOOL } from "../src/app/agent/browser-tool.js";

const loop = [agentToolFor(true), TASKS_TOOL, ARTIFACT_TOOL, BROWSER_TOOL, THREAD_TOOL_THERE];
const ctx = /** @type {any} */ ({ chain: "chat", cwd: tmpdir(), launch: true, graph: true, browser: true, artifacts: true, thread: true, held: true });
const tools = createAgentTools(/** @type {any} */ ({
  memory: null, memoryToolsOn: () => false, turns: createAgentTurns(),
  graphs: () => ({}), subagents: () => ({ offer: () => ({ asks: [] }) }),
  machines: { list: () => [{ device: { scope: "agent" } }] },
  thread: { starts: () => true, on: () => true }, artifacts: {}, browsers: () => ({}),
}));
const coding = tools.list(ctx).filter((t) => loop.some((u) => u.name === t.name));

test("tool-guide prints the same local help, including the native and artifact variants", async () => {
  /** @param {string[]} words @param {number} [expected] */
  const read = async (words, expected = EXIT.ok) => {
    /** @type {string[]} */
    const out = [];
    const code = await runCli(["tool-guide", ...words], { dataDir: tmpdir(), out: (s) => out.push(s), err: (s) => out.push(s) });
    assert.equal(code, expected, out.join("\n"));
    return out.join("\n");
  };
  for (const tool of coding) {
    const { text } = await tools.call(tool.name, { action: "guide" }, ctx);
    const json = JSON.parse(await read([tool.name, "--json"]));
    assert.equal(json.tool, tool.name);
    assert.equal(json.text, tool.name === "artifact" ? ARTIFACT_GUIDE.page : text);
  }
  assert.match(await read(["tasks", "--engine", "loop"]), /\{item\}/);
  assert.equal(await read(["artifact", "doc"]), ARTIFACT_GUIDE.doc);
  assert.match(await read(["artifact", "toString"], EXIT.usage), /artifact type/);
  assert.match(await read(["agent", "--engine", "bad"], EXIT.usage), /engine/);
  assert.match(await read(["bogus"], EXIT.usage), /Choose agent/);
});

// (a18b) A plain chat's tool takes machine whatever is paired, so its guide says how; another machine's agents' chat
// takes none, and its guide says nothing of machines.
test("a guide cannot turn on a disabled tool, and speaks of machines only where the tool takes machine", async () => {
  for (const name of ["agent", "tasks", "thread", "browser"]) {
    const off = await tools.call(name, { action: "guide" }, { ...ctx, launch: false, graph: false, thread: false, browser: false });
    assert.ok(off.isError);
    assert.match(off.text, /not available/);
  }
  const of = (/** @type {any} */ memory) => createAgentTools(/** @type {any} */ ({
    memory, memoryToolsOn: () => false, turns: createAgentTurns(), graphs: () => null,
    subagents: () => ({ offer: () => ({ asks: [] }) }), thread: { starts: () => true, on: () => true },
  }));
  const theirs = of({ archive: { metaOf: () => ({ agentDevice: "dev-1" }) } });
  for (const name of ["agent", "thread"]) {
    const plain = await of(null).call(name, { action: "guide" }, ctx);
    assert.ok(!plain.isError, plain.text);
    assert.match(plain.text, /list_machines/);
    const agents = await theirs.call(name, { action: "guide" }, ctx);
    assert.ok(!agents.isError, agents.text);
    assert.doesNotMatch(agents.text, /list_machines|100 MB/);
  }
});

test("a first launch explains the worker's context and model choices before the guide is opened", () => {
  const agent = coding.find(t => t.name === "agent");
  assert.ok(agent);
  for (const fields of [agent.inputSchema.properties, loop[0].input_schema.properties]) {
    assert.match(fields.prompt.description, /whole task.*no chat history by default/i);
    assert.match(fields.saved_agent.description, /whole task.*no chat history by default/i);
    assert.match(fields.model.description, /person's name for it or one from list_models/);
    assert.match(fields.effort.description, /list sets the effort/);
    assert.doesNotMatch(fields.apply_changes.description, /agent_id alone/);
  }
  assert.match(TASKS_TOOL.description, /task graph/i);
});

test("the browser keeps sign-ins in one profile and tabs in each chat", async () => {
  const { text } = await tools.call("browser", { action: "guide" }, ctx);
  assert.match(text, /share one browser profile and its sign-ins/);
  assert.match(text, /Each chat has its own tabs/);
  for (const s of [text, BROWSER_TOOL.description]) assert.match(s, /secret the person did not give for this page/);
});

test("all five tools fit with parameter help, including the paired machine fields", () => {
  assert.equal(coding.length, 5);
  const chars = JSON.stringify(coding).length;
  assert.ok(chars <= 14400, `MCP schemas cost ${chars} characters`);
  const fixed = estimateTokens(JSON.stringify(loop));
  assert.ok(fixed < 5300, `loop fixed weight is ${fixed}`);
  for (const t of coding) {
    assert.match(t.description, /guide/i);
    const native = loop.find((u) => u.name === t.name);
    assert.ok(native);
    assert.equal(t.description, native.description);
    if (!["tasks", "agent"].includes(t.name)) {
      assert.deepEqual(t.inputSchema, native.input_schema);
    }
    for (const [key, p] of Object.entries(t.inputSchema.properties)) {
      assert.match(p.description, /^[^\n]+$/, `${t.name}.${key}`);
    }
  }
});

const rules = {
  agent: [/stop: true/, /overlap/, /send_back/, /100 MB/, /3.75 MB/, /twice/, /list_models/, /saved_agent/, /commit/, /sync/, /under its name/],
  tasks: [/200,000/, /10 MB/, /acceptance/, /reopen/, /parallel/, /checkpoint/, /under/, /found_by/, /side_by_side/, /names what can run together/],
  thread: [/last commit/, /uncommitted/, /folder/, /notify/, /you can track/, /2 levels/, /first copy/, /standard agent/, /this chat's mode/, /this chat's model/],
  browser: [/ref/, /snapshot/, /20 steps/, /read-only/i, /1280/, /390/, /sign-ins/, /secret/, /scaled/, /resizes/],
};

for (const [name, expected] of Object.entries(rules)) {
  test(`${name} guide is read-only on both paths before any real call`, async () => {
    const input = { action: "guide" };
    const def = coding.find((t) => t.name === name);
    assert.ok(def);
    assert.ok(def.inputSchema.properties.action.enum.includes("guide"));
    assert.ok((def.inputSchema.required || []).every((key) => key in input));
    const mcp = await tools.call(name, input, ctx);
    assert.ok(!mcp.isError, mcp.text);
    /** @type {string[]} */
    const starts = [];
    let calls = 0;
    const out = await runAgentTurn(/** @type {any} */ ({
      model: "m", system: "s", messages: [{ role: "user", content: "go" }], tools: loop, modeNow: () => "read-only",
      thread: { asks: () => starts.push("asks"), refusal: async () => starts.push("refusal") },
      root: tmpdir(), maxTokens: 100, mailbox: { read: () => [] }, costOf: () => 0, onEvent() {},
      sink: { text() {}, thinking() {}, signThinking() {}, endBlock() {}, count: () => 0 },
      call: async () => ({ ok: true, status: 200, json: { content: ++calls === 1
        ? [{ type: "tool_use", id: "g", name, input }] : [{ type: "text", text: "Done." }], usage: { input_tokens: 10, output_tokens: 5 } } }),
    }));
    assert.equal(out.status, "done");
    assert.deepEqual(starts, [], "help must never check a thread destination or a launch limit");
    const text = String(out.work[1].content[0].content);
    for (const match of expected) {
      assert.match(mcp.text, match);
      assert.match(text, match);
    }
    if (name === "tasks") {
      assert.match(text, /\{item\}/);
      assert.doesNotMatch(mcp.text, /\{item\}/);
    } else if (name === "agent") {
      assert.match(text, /fork/);
      assert.doesNotMatch(mcp.text, /fork/);
    } else assert.equal(text, mcp.text);
  });
}

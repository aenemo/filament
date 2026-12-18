// @ts-check
// A coding agent asks the language server as the loop's agent does (k14, the parity contract's TL-07): Filament's lsp
// tool, among the tools its MCP server lists a harness chat's agent, answered by the chat's language servers kept warm
// for the loop's — inside the folder it works in, judged by the session's switch as a read is, so it runs in Read-only
// too. Listed whatever the chat's lsp switch says, as come_back is: switched off, a call says so, and no session opens
// again for it. Claude-shaped fake: fixtures/fake-acp-agent.mjs `~mcpcall`; the chat's server, fixtures/fake-lsp.mjs.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { FAKE_ACP_AGENT, FIXTURES, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { createAgentTools } from "../src/app/agent-tools.js";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { createLspPool } from "../src/adapters/lsp/pool.js";
import { languageServers } from "../src/adapters/lsp/servers.js";
import { NODE } from "./helpers/runtime.js";

/** The chat's language server: the test's own, which finds an error on each line that says ERROR:. */
const LSP = { servers: [{ name: "fake", command: NODE, args: [join(FIXTURES, "fake-lsp.mjs")], extensionToLanguage: { ".js": "javascript" } }] };
const BAD = "bad(); // ERROR: bad is not defined\n";

describe("Filament's lsp tool for any coding agent", () => {
  const folder = mkdtempSync(join(tmpdir(), "filament-agent-lsp-unit-"));
  const pool = createLspPool();
  /** The chat as the server reads it at a call: null where its settings could not be read. @type {any} */
  let chat = null;
  const tools = createAgentTools({ memory: null, memoryToolsOn: () => false, graphs: () => null, turns: createAgentTurns(), subagents: () => null, lsp: { pool: () => pool, at: () => chat }, redactOf: () => chat?.redact ?? null });
  /** A call's place: the chat's own agent, its permit saying yes, or as `more` says. @param {Record<string, any>} [more] */
  const ctxOf = (more = {}) => /** @type {any} */ ({ chain: "c1", cwd: folder, upstream: "codex", launch: "k", permit: async () => ({ asked: false }), ...more });
  before(() => {
    writeFileSync(join(folder, "bad.js"), BAD);
  });
  after(async () => {
    await pool.closeAll();
    await removeDirs(folder);
  });

  // (fails before: yes — k14: no coding agent was given it)
  test("listed for a harness chat's own agent and a sub-agent, each in its folder; never for a call of no chat's seat", () => {
    const has = (/** @type {any} */ ctx) => tools.list(ctx).some((t) => t.name === "lsp");
    assert.deepEqual([has(ctxOf()), has(ctxOf({ launch: "", by: { id: "sa_1", name: "Reviewer" } })), has(ctxOf({ launch: "" })), has(ctxOf({ cwd: "" }))], [true, true, false, false]);
    assert.ok(tools.has("lsp"));
  });

  // (fails before: yes — as above)
  test("asked as the chat stands at the call: settings unread, switched off, no turn to judge it, or refused by its rules, it runs nothing; its words and an error's are redacted as the chat redacts", async () => {
    const call = (/** @type {any} */ input, /** @type {any} */ ctx = ctxOf()) => tools.call("lsp", input, ctx);
    chat = null;
    assert.deepEqual(await call({ action: "diagnostics", path: "bad.js" }), { text: "Not run: Filament could not read this chat's settings now. Use grep and read instead.", isError: true });
    chat = { on: false, servers: languageServers(LSP), redact: null };
    assert.match((await call({ action: "diagnostics", path: "bad.js" })).text, /^Not run: the developer switched the lsp tool off/);
    chat = { on: true, servers: languageServers(LSP), redact: (/** @type {string} */ t) => t.replaceAll("bad is not defined", "[hidden]").replaceAll("secret", "[hidden]") };
    assert.match((await call({ action: "diagnostics", path: "bad.js" }, ctxOf({ permit: null }))).text, /^Not run: no turn of this chat runs now/);
    const refused = await call({ action: "diagnostics", path: "bad.js" }, ctxOf({ permit: async () => { throw new Error("the rule read(bad.js) deny refused it"); } }));
    assert.deepEqual(refused, { text: "Not run: the rule read(bad.js) deny refused it.", isError: true });
    /** @type {any[]} */
    const judged = [];
    const ran = await call({ action: "diagnostics", path: "bad.js" }, ctxOf({ permit: async (/** @type {any[]} */ calls, /** @type {string} */ what) => (judged.push([calls, what]), { asked: false }) }));
    assert.match(ran.text, /bad\.js:1:\d+: error: \[hidden\]/, ran.text);
    assert.equal(ran.isError, undefined);
    assert.deepEqual(judged[0][0], [{ name: "lsp", input: { action: "diagnostics", path: "bad.js" } }], "judged by its file, as the loop's call is");
    const outside = await call({ action: "diagnostics", path: "../secret.js" });
    assert.equal(outside.isError, true);
    assert.ok(!outside.text.includes("secret"), outside.text);
  });

  // (fails before: yes — t-lsp-fence, the k14 reviewer's finding 4: in another machine's agents' chat its answer named and
  // quoted places in a credentials folder, which their search leaves out)
  test("in another machine's agents' chat without Full control, an answer leaves out places in a credentials folder, but under Auto; the person's chat as before", async () => {
    mkdirSync(join(folder, ".ssh"), { recursive: true });
    writeFileSync(join(folder, "app.js"), "helper();\n");
    writeFileSync(join(folder, "util.js"), "function helper() {}\n");
    writeFileSync(join(folder, ".ssh", "keys.js"), "function helper() { return 'tok-91'; }\n");
    chat = { on: true, servers: languageServers(LSP), redact: null };
    const refs = async (/** @type {any} */ more) => (await tools.call("lsp", { action: "references", path: "app.js", line: 1, symbol: "helper" }, ctxOf(more))).text;
    const theirs = await refs({ fenced: true, modeNow: () => "edit" });
    assert.ok(/util\.js:1:10/.test(theirs) && !/ssh|tok-91/.test(theirs), theirs);
    for (const more of [{ fenced: true, modeNow: () => "auto" }, {}]) assert.match(await refs(more), /\.ssh\/keys\.js:1:10/, JSON.stringify(Object.keys(more)));
  });
});

describe("a Claude Code chat's lsp tool", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const folder = mkdtempSync(join(tmpdir(), "filament-agent-lsp-"));
  const logs = mkdtempSync(join(tmpdir(), "filament-agent-lsp-logs-"));
  const prompts = join(logs, "prompts.jsonl");
  before(async () => {
    writeFileSync(join(folder, "bad.js"), BAD);
    writeFileSync(join(folder, "notes.md"), "# notes\n");
    shim = await startApp({
      configure: (cfg, { dataDir }) => {
        const env = { FAKE_ACP_CLAUDE: "1", FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SESSION_CAPS: "resume,close", FAKE_ACP_LOG: prompts, FAKE_ACP_CALLS: join(logs, "calls.jsonl") };
        cfg.upstreams = [{ id: "cli", name: "cli", type: "acp", enabled: true, acp: { command: NODE, args: [FAKE_ACP_AGENT], env, cwdDefault: dataDir, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "coder-*", upstream: "cli", upstreamModel: "{model}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [folder], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(folder, logs);
  });
  /** @param {any} settings */
  const chat = async (settings) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model: "coder-1", preset: "plain", settings } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** The agent's words back: `mcp:` and the call's answer. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    return ((await r.json()).content || []).map((/** @type {any} */ b) => b.text || "").join("");
  };
  /** @param {any} input */
  const ask = (input) => `~mcpcall lsp ${JSON.stringify(input)}`;
  /** The names of the tools at the address the agent's newest prompt was given. */
  const listed = async () => {
    const at = readFileSync(prompts, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).at(-1)?.mcpUrl;
    const r = await fetch(at, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
    return (/** @type {any} */ (await r.json())).result.tools.map((/** @type {any} */ t) => t.name);
  };

  // (fails before: yes — k14, TL-07: Filament's MCP server listed no lsp, and a call to it was an unknown tool)
  test("listed for the chat's agent and answered by the chat's language server, in the folder it works in and nowhere else", async () => {
    const id = await chat({ lsp: LSP });
    const said = await turn(id, ask({ action: "diagnostics", path: "bad.js" }));
    assert.match(said, /mcp:.*bad\.js:1:\d+: error: bad is not defined/s, said);
    assert.ok((await listed()).includes("lsp"));
    assert.match(await turn(id, ask({ action: "diagnostics", path: "../elsewhere.js" })), /mcp:error:/, "a file outside its folder is no file of its");
    assert.match(await turn(id, ask({ action: "symbols", path: "notes.md" })), /mcp:\(no matches\) .*Use grep and read for this file\./s, "a file no server serves says so");
  });

  // (fails before: yes — as above)
  test("judged as a read: it runs in Read-only; switched off, a call says so, and the session is not opened again for it", async () => {
    const id = await chat({ lsp: LSP, loop: { permissions: "read-only" } });
    assert.match(await turn(id, ask({ action: "diagnostics", path: "bad.js" })), /mcp:.*error: bad is not defined/s);
    const opens = () => readFileSync(join(logs, "calls.jsonl"), "utf8").split("\n").filter((l) => /"session\/(new|resume|load)"/.test(l)).length;
    const was = opens();
    const patched = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { loop: { tools: { lsp: false } } } } });
    assert.equal(patched.status, 200, await patched.clone().text());
    assert.match(await turn(id, ask({ action: "diagnostics", path: "bad.js" })), /mcp:error:Not run: the developer switched the lsp tool off for this chat\. Use grep and read instead\./);
    assert.equal(opens(), was, "its tools as it opened: no question, no session opened again");
  });

  // (fails before: yes — the chat's settings kept the server's licence key in plain text in the archive)
  test("a credential in the chat's language server's options and settings is sealed at rest, and the server is started with it as it is", async () => {
    const log = join(logs, "licensed-lsp.jsonl");
    const licence = `lic-${randomBytes(12).toString("hex")}`;
    const server = { ...LSP.servers[0], name: "licensed", args: [join(FIXTURES, "fake-lsp.mjs"), `--log=${log}`], initializationOptions: { licenceKey: licence }, settings: { fake: { lint: { licenceKey: licence } } } };
    const id = await chat({ lsp: { servers: [server] } });
    assert.match(await turn(id, ask({ action: "diagnostics", path: "bad.js" })), /mcp:.*error: bad is not defined/s);
    const told = () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    await until(() => told().some((t) => "answer" in t && Array.isArray(t.result)), "its configuration asked for and answered");
    assert.deepEqual(told().find((t) => t.method === "initialize")?.options, { licenceKey: licence }, "its initializationOptions");
    assert.deepEqual(told().find((t) => "answer" in t && Array.isArray(t.result))?.result[0], { licenceKey: licence }, "its settings, by their section");
    /** @param {string} d @returns {string[]} */
    const files = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : [join(d, n)]));
    const archive = files(shim.dataDir).filter((f) => /archive\.db/.test(f));
    assert.ok(archive.length, "the archive was read");
    assert.deepEqual(archive.filter((f) => readFileSync(f).toString("latin1").includes(licence)), [], "no archive file holds it in plain");
  });
});

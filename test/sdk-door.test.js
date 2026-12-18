// @ts-check
// Cursor's SDK ends a call of an MCP server's tool at 60 s, its progress or not (@cursor/sdk 1.0.31: its MCP client
// calls a tool on the MCP SDK's default clock), so a call of a chat's server at Filament's MCP door that runs past it —
// the person's card on it still up — is handed back running, and Filament's own server, holding its door alone for the
// SDK's session, waits for its answer (s6 g-time, t-sdk-door). So is one of any agent no probe measured whose session
// has Filament's door.
import "./helpers/clean-env.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CursorSdkBridge } from "../src/adapters/agents/cursor-sdk.js";
import { serversFor } from "../src/adapters/agents/chat-servers.js";
import { CONNECTOR_PATH, withShape } from "../src/adapters/agents/turn-bridge.js";
import { connectMcp } from "../src/adapters/tools/mcp-client.js";
import { createAgentPermits } from "../src/app/agent-permits.js";
import { DOOR_ALONE_SERVED, MCP_DOOR } from "../src/core/mcp-door.js";
import { createConnectorDoor } from "../src/http/mcp-connector.js";
import { McpToolServer } from "../src/http/mcp.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE = pathToFileURL(join(HERE, "fixtures", "fake-cursor-sdk.mjs")).href;
/** The stand-in server: `write_note` writes <name>.txt in its folder. */
const SERVER = { name: "stand", command: NODE, args: [join(HERE, "fixtures", "mcp-server.mjs")] };
const top = mkdtempSync(join(tmpdir(), "filament-sdk-door-"));
const log = join(top, "sdk.jsonl");
process.env.FAKE_SDK_LOG = log;
after(async () => {
  delete process.env.FAKE_SDK_LOG;
  await removeDirs(top);
});
/** @returns {any[]} */
const lines = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

// (fails before: yes — `door=1` went only with a probed program's shape, so an agent no probe measured was never handed
// back a call of its servers past its clock, though its session had the door)
test("a server at the door is given at an address that says the session has Filament's door, probed or not; one with no door says nothing", () => {
  const base = "http://127.0.0.1:9";
  const chat = [{ name: "board", url: `${base}${CONNECTOR_PATH}chat/board/sig` }];
  const at = (/** @type {any} */ shape) => serversFor({}, chat, { title: "Agent", http: true, cwd: false, shape }).servers[0].url;
  assert.equal(at({ limits: null, base, door: true }), `${chat[0].url}?door=1`);
  assert.equal(at({ limits: null, base, door: false }), chat[0].url);
  assert.equal(at(null), chat[0].url);
  assert.equal(withShape(chat[0].url, null), chat[0].url);
});

// (fails before: yes — Filament's own server holding the door was taken for a server of the person's by that name
// (`mcp__filament-mcp__mcp`): the person's hooks saw its call as one of a server's, and its card was a server's)
test("Cursor's SDK: a call of Filament's own server holding the door is Filament's; where it was not given, a call by that name is a server's", async (t) => {
  const bridge = new CursorSdkBridge(/** @type {any} */ ({ log: () => {}, loader: () => import(FAKE) }));
  t.after(() => bridge.shutdown());
  const folder = mkdtempSync(join(top, "named-"));
  const base = "http://127.0.0.1:9";
  const upstream = { id: "cursor-sdk", name: "Cursor", type: "cursor-sdk", apiKey: "ck-test", acp: { cwdDefault: folder, clientBridge: "prompts", hints: false } };
  const given = { name: "board", url: `${base}${CONNECTOR_PATH}chat/board/sig` };
  /** The tool names its turn's calls were said by. @param {string} conversationId @param {any} toolsAt */
  const named = async (conversationId, toolsAt) => {
    /** @type {string[]} */
    const names = [];
    await bridge.run({
      upstream,
      modelId: "grok-4.6",
      format: "anthropic",
      body: { model: "m", max_tokens: 100, messages: [{ role: "user", content: "~mcpcall filament mcp" }] },
      conversationId,
      onEvent: (/** @type {any} */ ev) => void (ev.type === "tool" && ev.phase === "call" && names.push(String(ev.toolName))),
      permits: createAgentPermits({ rules: [], modeNow: () => "edit", learned: null }),
      toolsAt,
      mcpBase: base,
    });
    return names;
  };
  assert.deepEqual(await named("door-given", { mcp: [given], door: "chat-n", chain: "c2" }), ["mcp__filament__mcp"]);
  assert.ok(lines().find((e) => e.event === "create" && e.mcpUrls?.board && e.mcpUrls?.filament), "given Filament's own server beside the chat's");
  assert.deepEqual(await named("door-not", { chain: "c3" }), ["mcp__filament-mcp__mcp"]);
});

// (fails before: yes — the SDK's servers at the door had no `door=1` and its session no door of Filament's: a card left
// up past its clock was withdrawn with the call the SDK hung up, and its model read a timeout)
test("Cursor's SDK: a call at the door whose card is answered past its clock is handed back, waited on through Filament's server holding the door alone, and run once", async (t) => {
  // The door, its clock on a call scaled down: handed back at 300 ms.
  const door = createConnectorDoor({ clockOf: () => ({ beatMs: null, patienceMs: 600, handBackMs: 300 }) });
  const http = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const p = new URL(String(req.url), "http://door").pathname;
    if (!p.startsWith(CONNECTOR_PATH)) return void res.writeHead(404).end();
    await door.handle(req, res, p.slice(CONNECTOR_PATH.length), body);
  });
  await new Promise((r) => http.listen(0, "127.0.0.1", () => r(undefined)));
  const base = `http://127.0.0.1:${/** @type {any} */ (http.address()).port}`;
  const folder = mkdtempSync(join(top, "chat-"));
  const bridge = new CursorSdkBridge(/** @type {any} */ ({ log: () => {}, loader: () => import(FAKE) }));
  const upstream = { id: "cursor-sdk", name: "Cursor", type: "cursor-sdk", apiKey: "ck-test", acp: { cwdDefault: folder, clientBridge: "prompts", hints: false } };
  /** The person's answers to cards, as they come. @type {((yes: boolean) => void)[]} */
  const cards = [];
  /** @type {any} */ (bridge).askPerson = (/** @type {any} */ _turn, /** @type {any} */ _form, /** @type {any} */ o) =>
    new Promise((answered) => {
      cards.push((yes) => answered({ outcome: "answered", answers: { permission: { chosen: [yes ? "allow" : "deny"] } } }));
      o?.signal?.addEventListener("abort", () => answered({ outcome: "cancelled" }), { once: true });
    });
  const stop = new AbortController();
  t.after(async () => {
    stop.abort();
    bridge.shutdown();
    await door.close();
    http.closeAllConnections();
    await new Promise((r) => http.close(() => r(undefined)));
  });
  /** The calls the person's post-tool hooks read, by the tool's name and the file it named. @type {string[]} */
  const hooked = [];
  const [given] = await door.set(base, "chat-s", [SERVER], { cwd: folder, judge: (calls, what, o) => bridge.permitOn("chat-s", { id: upstream.id, name: "Cursor" }, calls, what, o) });
  // A turn of the chat at work, its switch asking for what writes, held open while its agent waits on its calls.
  const turn = bridge.run({
    upstream,
    modelId: "grok-4.6",
    format: "anthropic",
    body: { model: "m", max_tokens: 100, messages: [{ role: "user", content: "~hang" }] },
    conversationId: "door",
    onEvent: () => {},
    signal: stop.signal,
    permits: createAgentPermits({ rules: [], modeNow: () => "edit", learned: null }),
    toolsAt: { mcp: [given], door: "chat-s", chain: "c1", afterCall: async (/** @type {string} */ _id, /** @type {string} */ name, /** @type {any} */ args) => void hooked.push(`${name}:${args?.name}`) },
    mcpBase: base,
  });
  turn.catch(() => {});
  const opened = await until(() => lines().find((e) => e.event === "create" && e.mcpUrls?.stand), "the agent to open with the chat's server", { timeoutMs: 20_000 });
  // Its server at an address that hands a long call back and has each call judged, and Filament's own holding the door.
  assert.equal(opened.mcpUrls.stand, `${given.url}?door=1&judged=1`);
  const token = /^.+\/mcp\/([0-9a-f]{24})$/.exec(String(opened.mcpUrls.filament))?.[1];
  assert.ok(token && opened.mcpUrls.filament.startsWith(`${base}/mcp/`), JSON.stringify(opened.mcpUrls));
  const srv = new McpToolServer({ bridge: /** @type {any} */ ({ contextForMcpToken: (/** @type {string} */ k) => bridge.contextForMcpToken(k) }), tools: /** @type {any} */ ({ memoryOn: () => false, list: () => [{ name: "tasks" }], has: () => false }), redactOf: null });
  srv.connectors = door;
  let handBackMs = 300;
  srv.clockOf = () => ({ beatMs: null, patienceMs: handBackMs * 2, handBackMs });
  /** A request of Filament's server at the SDK's address: its result, or its error. @param {string} method @param {any} params */
  const ask = async (method, params) => {
    let body = "";
    const res = { writableEnded: false, destroyed: false, on() {}, writeHead() {}, write(/** @type {string} */ b) { body += b; return true; }, end(/** @type {any} */ b) { body += b || ""; this.writableEnded = true; } };
    await srv.handle(/** @type {any} */ ({ method: "POST", headers: { accept: "application/json" } }), /** @type {any} */ (res), String(token), JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
    return JSON.parse(body);
  };
  // Filament's own tools reach it as its custom tools: this address lists the door alone, and runs nothing else.
  const listed = (await ask("tools/list", {})).result.tools;
  assert.deepEqual(listed.map((/** @type {any} */ x) => x.name), [MCP_DOOR]);
  assert.equal(listed[0].description, DOOR_ALONE_SERVED.description, "its words claim no tool of Filament's behind it");
  assert.doesNotMatch(listed[0].description, /Filament's own/);
  assert.match((await ask("initialize", {})).result.instructions, /this server holds its door alone/);
  assert.equal((await ask("tools/call", { name: "tasks", arguments: {} })).error?.code, -32601);
  // The SDK calls the server's tool at its address: the card goes up, and past the clock the call is handed back.
  const conn = await connectMcp({ name: "stand", url: opened.mcpUrls.stand, type: "http" }, { timeoutMs: 20_000 });
  t.after(() => conn.close());
  const handed = (/** @type {any} */ (await conn.call("write_note", { name: "late", text: "x" }, { raw: true })).content || []).map((/** @type {any} */ c) => c.text).join("");
  assert.match(handed, /^\[Filament: stand's write_note has waited 0 s on the person's answer to its permission card, longer than your program lets one call run\. The card stays up; the tool runs once they allow it, and Filament keeps its answer for you: mcp\(\{ action: "wait", call: "c:[0-9a-f]{8}" \}\) waits for it\.\]$/, handed);
  const id = /call: "(c:[0-9a-f]{8})"/.exec(handed)?.[1];
  assert.equal(cards.length, 1, "its card, still up");
  /** The door's wait on a call handed back, through Filament's server at the SDK's address. */
  const wait = async (call = id) => {
    const r = (await ask("tools/call", { name: MCP_DOOR, arguments: { action: "wait", call } })).result;
    return { text: (r.content || []).map((/** @type {any} */ c) => c.text).join(""), failed: r.isError === true };
  };
  assert.match((await wait()).text, /^\[Filament: stand's write_note still waits on the person's answer to its permission card, \d+ s so far\./);
  assert.equal(existsSync(join(folder, "late.txt")), false, "nothing run before the person answers");
  cards[0](true);
  handBackMs = 10_000;
  const got = await wait();
  assert.equal(got.failed, false, got.text);
  assert.ok(existsSync(join(folder, "late.txt")), "run on the person's yes");
  assert.equal(cards.length, 1, "one card, for the one call");
  assert.match((await wait()).text, /^No call c:[0-9a-f]{8} is running for this chat: its answer was handed over already/, "handed over once");
  assert.deepEqual(hooked, ["mcp__stand__write_note:late"], "the person's post-tool hooks read the answer of the call that ran");
  // (fails before: yes — a call handed back and then refused ended in an error no refusal was told from, so the door's
  // wait read it as the server's failure and the person's post-tool hooks ran on a call that never ran)
  handBackMs = 300;
  const again = (/** @type {any} */ (await conn.call("write_note", { name: "refused", text: "x" }, { raw: true })).content || []).map((/** @type {any} */ c) => c.text).join("");
  const second = /call: "(c:[0-9a-f]{8})"/.exec(again)?.[1];
  assert.ok(second, again);
  assert.equal(cards.length, 2, "its card, still up");
  cards[1](false);
  handBackMs = 10_000;
  const no = await wait(second);
  assert.equal(no.failed, true, no.text);
  assert.match(no.text, /^Not run/, "the refusal's words");
  assert.equal(existsSync(join(folder, "refused.txt")), false, "never run");
  assert.deepEqual(hooked, ["mcp__stand__write_note:late"], "no hook reads a call that never ran");
});

// @ts-check
// s6 g-gateway: Filament's MCP door, which a coding agent reaches each of its chat's servers at, under the server's own
// name. The agent here is Filament's own client speaking streamable HTTP to the door; behind the door, the reference
// server (test/fixtures/mcp-reference-server.mjs) over stdio, and over streamable HTTP signed in with Filament's
// sign-in or with a header of its own. What the agent is given carries no secret; what it hears is the server's whole.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { connectMcp, specKey } from "../src/adapters/tools/mcp-client.js";
import { CONNECTOR_PATH, createConnectorDoor } from "../src/http/mcp-connector.js";
import { rootsOf } from "../src/app/agent/mcp-asks.js";
import { withShape, withSplit } from "../src/adapters/agents/turn-bridge.js";
import { toolLimitsAt } from "../src/core/tool-limits.js";
import { DOTTED, LONG_WORDS, LONG_WORDS_TEXT } from "./fixtures/mcp-bulk-server.mjs";
import { REF_TOKEN, asked, serve, theirs } from "./helpers/mcp-ref.js";
import { removeDirs, until } from "./helpers/wait.js";

/**
 * The door behind an HTTP server of its own, as Filament's front door routes it, and closed with the test.
 * @param {import("node:test").TestContext} t @param {Parameters<typeof createConnectorDoor>[0]} [o]
 */
async function hosted(t, o = {}) {
  const door = createConnectorDoor({ ...o });
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const p = new URL(String(req.url), "http://door").pathname;
    if (!p.startsWith(CONNECTOR_PATH)) return void res.writeHead(404).end();
    await door.handle(req, res, p.slice(CONNECTOR_PATH.length), body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
  const folder = mkdtempSync(join(tmpdir(), "filament-mcp-door-"));
  t.after(async () => {
    await door.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(() => r(undefined)));
    await removeDirs(folder);
  });
  return { door, base: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`, folder };
}

/**
 * The agent's connection to a server at the door: Filament's own client, as any agent's speaks streamable HTTP, told
 * what the door pushes. @param {import("node:test").TestContext} t @param {{ name: string, url: string }} given
 */
async function agentAt(t, given) {
  /** @type {string[]} */
  const changed = [];
  /** @type {any[]} */
  const heard = [];
  const conn = await connectMcp({ name: given.name, url: given.url, type: "http" }, { timeoutMs: 20_000, handlers: { listChanged: (w) => void changed.push(w), notification: (m) => void heard.push(m) } });
  t.after(() => conn.close());
  return { conn, changed, heard };
}

/** Whether a process is still there. @param {number} pid */
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** One JSON-RPC request to an address, as an agent sends it, its answer read whole. @param {string} url @param {any} body @param {Record<string, string>} [headers] */
const post = async (url, body, headers = {}) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, sid: r.headers.get("mcp-session-id"), text: await r.text() };
};

/**
 * Filament's relay between an agent over stdio (its lines, `send`; what it hears, `got`) and a fake of the door, which
 * knows one session (`fake.live`), and opens another at initialize — or refuses (`fake.refuse`), or waits first
 * (`fake.hold`); a request's answer, as it was when the request came, is held until its promise in `fake.later`; what
 * it was sent, `seen`. The agent's handshake is done. @param {import("node:test").TestContext} t
 */
async function relayed(t) {
  const { relay } = await import("../src/adapters/agents/acp/mcp-relay.js");
  const { PassThrough } = await import("node:stream");
  /** @type {{ live: string, refuse: boolean, hold: Promise<unknown> | null, later: Map<unknown, Promise<unknown>> }} */
  const fake = { live: "", refuse: false, hold: null, later: new Map() };
  /** @type {{ method: string, id: unknown, session: string }[]} */
  const seen = [];
  let opened = 0;
  const server = createServer((req, res) => {
    if (req.method === "GET") return void res.writeHead(405).end();
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const m = JSON.parse(body);
      const session = String(req.headers["mcp-session-id"] || "");
      seen.push({ method: m.method, id: m.id, session });
      if (m.method === "initialize") {
        if (fake.refuse) return void res.writeHead(503).end();
        const open = () => {
          fake.live = `s-${++opened}`;
          res.writeHead(200, { "content-type": "application/json", "mcp-session-id": fake.live }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "x", version: "1" } } }));
        };
        return void (fake.hold ? fake.hold.then(open) : open());
      }
      const known = session === fake.live;
      const reply = () => {
        if (!known) return void res.writeHead(404).end();
        if (m.id === undefined) return void res.writeHead(202).end();
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": session }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { under: session } }));
      };
      const held = fake.later.get(m.id);
      void (held ? held.then(reply) : reply());
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
  t.after(() => new Promise((r) => (server.closeAllConnections(), server.close(() => r(undefined)))));
  const input = new PassThrough();
  const output = new PassThrough();
  /** @type {any[]} */
  const got = [];
  output.on("data", (c) => {
    for (const l of String(c).split("\n")) if (l.trim()) got.push(JSON.parse(l));
  });
  const done = relay(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/mcp/c/x/y/z`, input, output);
  const send = (/** @type {any} */ m) => input.write(`${JSON.stringify(m)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent", version: "1" } } });
  await until(() => got.find((m) => m.id === 1) || null, "the handshake");
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  await until(() => seen.some((x) => x.method === "notifications/initialized") || null, "the handshake's end");
  return { fake, seen, got, send, end: () => (input.end(), done) };
}

describe("Filament's MCP door", () => {
  // (fails before: yes — the door carried only signed-in remote servers, as bytes; a stdio server went to the agent as
  // its command and env, secrets and all, started wherever the agent started it)
  test("a stdio server reaches the agent under its own name, whole, started in the chat's folder, its env never given", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const spec = { ...ref.spec, env: { ...ref.spec.env, REF_SECRET: "s3cret-env-value" }, note: "said in the standing context" };
    const [given] = await door.set(base, "chat-1", [spec], { cwd: folder });
    assert.equal(given.name, "ref");
    assert.ok(given.url.startsWith(`${base}${CONNECTOR_PATH}chat-1/ref/`), given.url);
    assert.equal(given.note, "said in the standing context");
    assert.deepEqual(Object.keys(given).sort(), ["name", "note", "url"], "an address, and nothing of how the server starts");
    assert.ok(!JSON.stringify(given).includes("s3cret"), "no secret in what the agent is given");

    const { conn } = await agentAt(t, given);
    assert.equal(conn.serverInfo?.name, "reference");
    assert.equal(conn.server?.instructions, "Call report first.");
    const report = conn.tools.find((x) => x.tool === "report");
    assert.ok(report, "its tools, every page of them in one");
    assert.equal(conn.tools.length, 6);
    assert.equal(report.description.length, 5000, "its description whole");
    assert.deepEqual([report.raw.title, report.raw.outputSchema?.properties?.steps, report.raw._meta], ["Report", { type: "number" }, { "reference/kind": "report" }]);

    /** @type {any[]} */
    const progress = [];
    const out = await conn.call("report", { thing: "door" }, { raw: true, onProgress: (p) => void progress.push(p) });
    assert.deepEqual(out.structuredContent, { thing: "door", steps: 3 }, "its result as the server sent it");
    assert.deepEqual(out._meta, { "reference/took": 3 });
    assert.deepEqual(progress.map((p) => [p.progress, p.total, p.message]), [[1, 3, "step 1"], [2, 3, "step 2"], [3, 3, "step 3"]], "its progress, as it came");

    const cwd = await conn.request?.("resources/read", { uri: "ref://cwd" });
    assert.equal(realpathSync(cwd.contents[0].text), realpathSync(folder), "started in the chat's folder");
    const listed = await conn.request?.("prompts/get", { name: "review", arguments: { file: "a.js" } });
    assert.equal(listed.messages[0].content.text, "Review a.js.", "its prompts, as asked");
  });

  // (fails before: yes — the door gave a server with a header of its own to the agent with that header)
  test("a remote server signed in, or with its own header, reaches the agent with neither token nor header given", { timeout: 60_000 }, async (t) => {
    const ref = await serve(t, "http", { auth: true });
    /** @type {import("../src/adapters/tools/mcp-client.js").McpAuth} */
    const auth = { header: async (_url, headers) => (headers?.authorization ? null : `Bearer ${REF_TOKEN}`), renew: async () => ({ ok: false }) };
    const { door, base, folder } = await hosted(t, { auth });
    const given = await door.set(base, "chat-2", [{ ...ref.spec, name: "signed" }, { ...ref.spec, name: "headed", headers: { Authorization: `Bearer ${REF_TOKEN}` } }], { cwd: folder });
    assert.ok(!JSON.stringify(given).includes(REF_TOKEN), "no token in what the agent is given");
    for (const g of given) {
      const { conn } = await agentAt(t, g);
      const out = await conn.call("report", { thing: g.name }, { raw: true });
      assert.equal(out.structuredContent.thing, g.name, `${g.name} answers through the door`);
    }
  });

  // (fails before: yes — a server's question in the middle of a call reached no one through the door, and its roots
  // were the agent's)
  test("a server's question in the middle of a call goes to the chat's turn; its roots are the chat's folder", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    /** @type {any[]} */
    const forms = [];
    /** @type {string[]} */
    const said = [];
    const ask = async (/** @type {any} */ form) => {
      forms.push(form);
      return /** @type {any} */ ({ outcome: "answered", answers: { branch: { chosen: [], words: "main" } } });
    };
    const [given] = await door.set(base, "chat-3", [ref.spec], { cwd: folder, ask, said: (l) => void said.push(l) });
    const { conn } = await agentAt(t, given);
    const out = await conn.call("ask", {}, { raw: true });
    assert.deepEqual([forms.length, forms[0]?.agent, forms[0]?.title], [1, "ref", "Which branch?"]);
    assert.deepEqual(out.structuredContent.elicited, { result: { action: "accept", content: { branch: "main" } } });
    assert.deepEqual(out.structuredContent.roots, { result: rootsOf(folder) });
    assert.equal(out.structuredContent.sampled.error.code, -32601, "sampling is not served");
  });

  // (fails before: yes — nothing but bytes went through, and a change of a stdio server's env opened the agent's session again)
  test("its list's changes reach the agent; an edit that leaves the tools as they were changes nothing it was given", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const spec = (/** @type {string} */ v) => ({ ...ref.spec, env: { ...ref.spec.env, REF_SECRET: v } });
    const [first] = await door.set(base, "chat-4", [spec("one")], { cwd: folder });
    const { conn, changed } = await agentAt(t, first);
    const [same] = await door.set(base, "chat-4", [spec("two")], { cwd: folder });
    assert.deepEqual(same, first, "the same address, nothing more: the tools are as they were");
    await conn.call("add_tool", {});
    await until(() => conn.tools.some((x) => x.tool === "added") || null, "the agent lists the added tool");
    assert.ok(changed.includes("tools"));
    // #31: adding a display label must not restart a live connector and lose its added tool.
    const labelled = { ...spec("two"), launcher: "node" };
    const [kept] = await door.set(base, "chat-4", [labelled], { cwd: folder });
    assert.deepEqual(kept, first);
    // A server started anew lists no added tool: the agent's tools changed with the edit, which its session is told by.
    const [edited] = await door.set(base, "chat-4", [spec("three")], { cwd: folder });
    assert.deepEqual([edited.url, edited.edits], [first.url, 1]);
  });

  // (fails before: yes — the door answered every request at once, and a call the agent let go went on at the server)
  test("a call the agent cancels is cancelled at the server", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const [given] = await door.set(base, "chat-5", [ref.spec], { cwd: folder });
    const { conn } = await agentAt(t, given);
    const ctl = new AbortController();
    const call = conn.call("wait", { ms: -1 }, { signal: ctl.signal });
    await until(() => asked(ref.tap(), "tools/call").some((m) => m.params.name === "wait") || null, "the call reaches the server");
    ctl.abort();
    await assert.rejects(call);
    const waited = asked(ref.tap(), "tools/call").find((m) => m.params.name === "wait");
    await until(() => ref.tap().find((e) => e.dir === "in" && e.msg?.method === "notifications/cancelled" && e.msg.params?.requestId === waited.id) || null, "the server hears the call cancelled");
  });

  test("an address answers only for its chat's server as the chat's last turn gave it, and a session only after initialize", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const [given] = await door.set(base, "chat-6", [ref.spec], { cwd: folder });
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent", version: "1" } } };
    assert.equal((await post(`${given.url.slice(0, -4)}AAAA`, init)).status, 404, "a wrong signature: no server at all");
    assert.equal((await post(given.url.replace("/chat-6/", "/chat-7/"), init)).status, 404, "another chat's address");
    assert.equal((await post(given.url, { jsonrpc: "2.0", id: 2, method: "tools/list" })).status, 400, "no session named");
    assert.equal((await post(given.url, { jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-session-id": "0".repeat(32) })).status, 404, "a session it never made");
    const opened = await post(given.url, init);
    assert.equal(opened.status, 200);
    assert.ok(opened.sid && /"protocolVersion":"2025-06-18"/.test(opened.text), opened.text);
    const ended = await fetch(given.url, { method: "DELETE", headers: { "mcp-session-id": String(opened.sid) } });
    assert.equal(ended.status, 200);
    assert.equal((await post(given.url, { jsonrpc: "2.0", id: 3, method: "tools/list" }, { "mcp-session-id": String(opened.sid) })).status, 404, "an ended session");
    await door.set(base, "chat-6", [], { cwd: folder });
    assert.equal((await post(given.url, init)).status, 404, "a server the chat no longer lists");
  });

  // (fails before: yes — s6 g-agy: an allowance kept each server's smallest tools within an even share of Antigravity's
  // budget, its other tools reached nowhere, and none was weighed against Filament's own or the other servers')
  test("an address naming a session's split lists the server's share of it, fixed as the session opens, and says once what it left to the door", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    /** @type {string[]} */
    const said = [];
    /** @type {import("../src/core/ports.js").McpReach[]} */
    const reached = [];
    const [given] = await door.set(base, "chat-10", [ref.spec], { cwd: folder, said: (l) => void said.push(l), reach: (r) => void reached.push(r) });
    const { conn: whole } = await agentAt(t, given);
    assert.equal(whole.tools.length, 6, "no split: every tool");
    assert.equal(door.holdSplit("chat-10", "k1", { ref: ["ask", "wait"] }), true);
    assert.equal(door.holdSplit("chat-none", "k1", { ref: [] }), false, "no chat at the door, nothing held");
    // A split's session has Filament's door, as an agent's with a budget for its servers' tools is given it.
    const doored = (/** @type {string} */ key) => {
      const u = new URL(withSplit(given.url, key));
      u.searchParams.set("door", "1");
      return u.href;
    };
    const { conn } = await agentAt(t, { name: given.name, url: doored("k1") });
    assert.deepEqual(conn.tools.map((x) => x.tool).sort(), ["ask", "wait"], "its share alone");
    door.holdSplit("chat-10", "k1", { ref: ["ask"] });
    await conn.relist?.();
    assert.deepEqual(conn.tools.map((x) => x.tool).sort(), ["ask", "wait"], "fixed as it opened: a split held again later moves nothing it declares");
    assert.deepEqual(said, ["mcp: 2 of ref's 6 tools declared to the agent; at Filament's door, each reached through its mcp tool: report, add_tool, later, big"], "said once, in the server's own order");
    const { conn: unknown } = await agentAt(t, { name: given.name, url: doored("gone") });
    assert.deepEqual(unknown.tools, [], "a split the chat holds no more (a restart): every tool at the door, none left out unseen");
    // (fails before: yes — s6 g-ui: the chat heard nothing of how its agent was given the server, for its panel)
    assert.deepEqual(reached[0], { server: "ref", identity: specKey(ref.spec), problem: null, stale: false }, "reached, as the first session opened");
    const counts = reached.filter((r) => r.tools != null).map((r) => [r.tools, r.direct, r.door, r.left]);
    assert.deepEqual([counts[0], counts.at(-1)], [[6, 6, 0, 0], [6, 0, 6, 0]], "every tool in its own list with no split; none, at the door, with a split it no longer holds");
    assert.ok(counts.some((c) => c.join() === "6,2,4,0"), JSON.stringify(counts));
    assert.equal(reached.filter((r) => r.tools == null).length, 1, "its reach told once while it answers");
    door.holdSplit("chat-10", "k3", { ref: ["ask", "wait"] });
    const { conn: bare } = await agentAt(t, { name: given.name, url: withSplit(given.url, "k3") });
    assert.equal(bare.tools.length, 2);
    assert.deepEqual(said.at(-1), "mcp: 2 of ref's 6 tools declared to the agent; with no door of Filament's in its session, reached no way: report, add_tool, later, big");
    assert.deepEqual(reached.filter((r) => r.tools != null).at(-1), { server: "ref", tools: 6, direct: 2, door: 0, left: 4, problem: null, stale: false, identity: specKey(ref.spec) });
  });

  // (fails before: yes — a server's tools went to every agent as listed, and each agent's program dropped, cut or renamed
  // them past its own limits: Antigravity left the dotted tool out, Codex's model read no format or pattern; s6 g-shape)
  test("an address that names an agent's probed limits lists the tools shaped for its program, and a call by Filament's name reaches the tool's own", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const bulk = { name: "planted", command: process.execPath, args: [fileURLToPath(new URL("./fixtures/mcp-bulk-server.mjs", import.meta.url))] };
    const [given] = await door.set(base, "chat-shape", [bulk], { cwd: folder });
    const agy = toolLimitsAt("antigravity-acp", "1.5.15");
    const { conn } = await agentAt(t, { name: given.name, url: withShape(given.url, agy) });
    assert.equal(conn.tools.some((x) => x.tool === DOTTED), false, "never by a name its program leaves the tool out for");
    const named = conn.tools.find((x) => x.tool.startsWith("acme_reports_quarterly"));
    assert.ok(named && `mcp_planted_${named.tool}`.length <= 64, named?.tool);
    const out = await conn.call(named.tool, {}, { raw: true });
    assert.equal(out.content[0].text, `${DOTTED}: done`, "called by its own name at the server");
    assert.equal(conn.tools.find((x) => x.tool === LONG_WORDS)?.description, LONG_WORDS_TEXT, "its words whole while the door has no load for them");
    const { conn: codex } = await agentAt(t, { name: given.name, url: withShape(given.url, toolLimitsAt("codex", "0.163.0")) });
    const dated = codex.tools.find((x) => x.tool === "dated");
    assert.equal(dated?.raw.inputSchema.properties.at.description, 'When. (format "date-time")', "a keyword Codex's model never reads, said in words");
    assert.equal(codex.tools.some((x) => x.tool === DOTTED), true, "a dot Codex writes as _ and maps back itself: the tool's own name");
    const { conn: plain } = await agentAt(t, { name: given.name, url: `${given.url}?shape=nobody@1.0.0` });
    assert.equal(plain.tools.find((x) => x.tool === "dated")?.raw.inputSchema.properties.at.description, "When.", "limits no probe measured: as listed");
  });

  // (fails before: yes — with no door on Filament's server, words past a program's cap went whole and its program cut
  // them, and nothing of Filament's could reach a chat's server but the agent; s6 g-door)
  test("a session that has Filament's door is served words past its program's cap as their head and the door's place; Filament reaches the chat's servers through the door", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const bulk = { name: "planted", command: process.execPath, args: [fileURLToPath(new URL("./fixtures/mcp-bulk-server.mjs", import.meta.url))] };
    const [given] = await door.set(base, "chat-door", [bulk], { cwd: folder });
    const claude = toolLimitsAt("claude-code", "0.93.0");
    const { conn } = await agentAt(t, { name: given.name, url: withShape(given.url, claude, true) });
    const words = String(conn.tools.find((x) => x.tool === LONG_WORDS)?.description);
    assert.ok(words.length <= 16_384, `within Claude's cap behind its search: ${words.length}`);
    assert.ok(LONG_WORDS_TEXT.startsWith(words.slice(0, words.indexOf("\n\n[Filament:"))), "its head as the server wrote it");
    assert.match(words, new RegExp(`Filament's mcp tool reads it whole \\(action load, server "planted", tools \\["${LONG_WORDS}"\\]\\)`));
    const { conn: without } = await agentAt(t, { name: given.name, url: withShape(given.url, claude) });
    assert.equal(without.tools.find((x) => x.tool === LONG_WORDS)?.description, LONG_WORDS_TEXT, "without the door, whole: nothing else would reach its model");
    // What Filament's door holds of them, by the same computation as the session's list.
    const [held] = await door.tools("chat-door", { limits: claude, door: true, split: null }, ["planted"]);
    assert.equal(held.server, "planted");
    assert.equal(held.tools.length, conn.tools.length, "every tool, as the server listed it");
    assert.equal(held.listed.has(LONG_WORDS), true);
    assert.equal(held.whole.has(LONG_WORDS), false, "its words reach the agent's model in part");
    assert.equal(held.whole.has(DOTTED), true, "a tool listed under Filament's name is held whole");
    door.holdSplit("chat-door", "k2", { planted: [LONG_WORDS] });
    const [kept] = await door.tools("chat-door", { limits: null, door: true, split: "k2" }, ["planted"]);
    assert.deepEqual(await door.tools("chat-door", { limits: null, door: true, split: null }, ["other"]), [], "only the servers the session was given");
    assert.deepEqual([...kept.listed], [LONG_WORDS], `a split's share alone: ${kept.listed.size} of ${kept.tools.length}`);
    const out = await door.call("chat-door", "planted", DOTTED, {});
    assert.equal(out.content[0].text, `${DOTTED}: done`, "called by its own name, on the chat's connection");
    await assert.rejects(door.call("no-chat", "planted", DOTTED, {}), /no MCP server named planted is at Filament's door for this chat now/);
    assert.deepEqual(await door.tools("no-chat", { limits: null, door: true, split: null }, ["planted"]), []);
  });

  test("a server that does not start is said to the agent in words at initialize", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    /** @type {import("../src/core/ports.js").McpReach[]} */
    const reached = [];
    const [given] = await door.set(base, "chat-8", [{ name: "gone", command: process.execPath, args: ["-e", "process.exit(3)"] }], { cwd: folder, reach: (r) => void reached.push(r) });
    await assert.rejects(connectMcp({ name: "gone", url: given.url, type: "http" }, { timeoutMs: 20_000 }), /MCP server gone did not answer/);
    await assert.rejects(connectMcp({ name: "gone", url: given.url, type: "http" }, { timeoutMs: 20_000 }), /MCP server gone did not answer/);
    // (fails before: yes — s6 g-ui: the chat's turn heard nothing of it, for its page and its panel)
    assert.equal(reached.length, 1, `told once while it stays down: ${JSON.stringify(reached)}`);
    assert.deepEqual([reached[0].server, reached[0].stale, reached[0].tools], ["gone", false, undefined]);
    assert.match(String(reached[0].problem), /exited \(code 3\)/);
    assert.doesNotMatch(String(reached[0].problem), /asked again/, "the same words while it stays down");
    // (fails before: yes — the reviewer's of 11-30: a turn that ended before it could say it left the next none to say)
    await door.set(base, "chat-8", [{ name: "gone", command: process.execPath, args: ["-e", "process.exit(3)"] }], { cwd: folder, reach: (r) => void reached.push(r) });
    assert.deepEqual(reached.slice(1), [{ server: "gone", problem: reached[0].problem, stale: false, identity: specKey({ name: "gone", command: process.execPath, args: ["-e", "process.exit(3)"] }) }], "told again as the next turn begins");
    // (fails before: yes — the door said when it would be asked again, a count of seconds, which a session's context held)
    const as = { limits: null, door: true, split: null };
    const [first] = await door.tools("chat-8", as, ["gone"]);
    await new Promise((r) => setTimeout(r, 1_100));
    const [then] = await door.tools("chat-8", as, ["gone"]);
    assert.ok(first.problem, "named with why");
    assert.equal(then.problem, first.problem, "the same words while it stays down");
    assert.doesNotMatch(String(first.problem), /asked again/);
    // (fails before: #31 — a successful Test replayed the old outage next turn)
    const spec = { name: "gone", command: process.execPath, args: ["-e", "process.exit(3)"] };
    door.tested("chat-8", { ...spec, args: ["another"] });
    const again = () => door.set(base, "chat-8", [spec], { cwd: folder, reach: (r) => void reached.push(r) });
    await again();
    assert.equal(reached.length, 3, "another spec could not clear this outage");
    door.tested("chat-8", spec);
    await again();
    assert.equal(reached.length, 3, "no stale warning");
  });

  // (fails before: yes — the relay read an answer only once it ended, so a call's progress came with its result, and it
  // kept no stream of what the server says by itself: an agent over stdio never heard its list change)
  test("through the relay, an agent over stdio hears a call's progress before its result, and the server's list change", { timeout: 60_000 }, async (t) => {
    const { relay } = await import("../src/adapters/agents/acp/mcp-relay.js");
    const { PassThrough } = await import("node:stream");
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const [given] = await door.set(base, "chat-11", [ref.spec], { cwd: folder });
    const input = new PassThrough();
    const output = new PassThrough();
    /** @type {any[]} */
    const got = [];
    let buf = "";
    output.on("data", (c) => {
      buf += c;
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        got.push(JSON.parse(buf.slice(0, i)));
        buf = buf.slice(i + 1);
      }
    });
    const send = (/** @type {any} */ m) => input.write(`${JSON.stringify(m)}\n`);
    const done = relay(given.url, input, output);
    t.after(() => {
      input.end();
      return done;
    });
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "stdio-agent", version: "1" } } });
    await until(() => got.find((m) => m.id === 1) || null, "the handshake's answer");
    assert.equal(got[0].result.serverInfo.name, "reference");
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "report", arguments: { thing: "relayed" }, _meta: { progressToken: "p-1" } } });
    await until(() => got.find((m) => m.id === 2) || null, "the call's result");
    const ofCall = got.filter((m) => m.id === 2 || m.params?.progressToken === "p-1");
    assert.deepEqual(
      ofCall.map((m) => (m.id === 2 ? "result" : m.params.progress)),
      [1, 2, 3, "result"],
      "its progress as it came, before its result",
    );
    assert.equal(ofCall.at(-1).result.structuredContent.thing, "relayed");
    // A result held back: its progress comes while it is, as it was sent, not with the result.
    send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "report", arguments: { thing: "held", hold: 60_000 }, _meta: { progressToken: "p-2" } } });
    await until(() => got.filter((m) => m.params?.progressToken === "p-2").length === 3 || null, "the held call's progress, before its result");
    send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 5, reason: "seen enough" } });
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "add_tool", arguments: {} } });
    await until(() => got.find((m) => m.method === "notifications/tools/list_changed") || null, "the list's change, on the stream of what the server says by itself");
    send({ jsonrpc: "2.0", id: 4, method: "tools/list" });
    await until(() => got.find((m) => m.id === 4) || null, "the list asked again");
    assert.ok(got.find((m) => m.id === 4).result.tools.some((/** @type {any} */ x) => x.name === "added"));
  });

  // (fails before: yes — a list's change came to the streams open at that moment alone: one said while a relay's stream
  // was between openings never reached its agent)
  test("a list's change said while a session had no stream open is said once one opens, unless it asked the list since", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const [given] = await door.set(base, "chat-12", [ref.spec], { cwd: folder });
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent", version: "1" } } };
    const opened = async () => {
      const { sid } = await post(given.url, init);
      await post(given.url, { jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-session-id": String(sid) });
      return { "mcp-session-id": String(sid) };
    };
    /** A session's stream of what the server says by itself, its methods as they come. @param {Record<string, string>} session */
    const streamOf = async (session) => {
      const ctl = new AbortController();
      t.after(() => ctl.abort());
      const r = await fetch(given.url, { headers: { accept: "text/event-stream", ...session }, signal: ctl.signal });
      assert.equal(r.status, 200);
      /** @type {string[]} */
      const methods = [];
      void (async () => {
        let buf = "";
        try {
          for await (const c of /** @type {any} */ (r.body)) {
            buf += Buffer.from(c).toString("utf8");
            for (let at = buf.indexOf("\n\n"); at >= 0; at = buf.indexOf("\n\n")) {
              const data = buf.slice(0, at).split("\n").find((l) => l.startsWith("data:"));
              buf = buf.slice(at + 2);
              if (data) methods.push(JSON.parse(data.slice(5)).method);
            }
          }
        } catch {}
      })();
      return methods;
    };
    const quiet = await opened();
    const relisted = await opened();
    await post(given.url, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "add_tool", arguments: {} } }, quiet);
    // The door hears of the change once it listed the tools again: a list asked before that is the old one, still owed it.
    await until(async () => (await post(given.url, { jsonrpc: "2.0", id: 2, method: "tools/list" }, relisted)).text.includes('"added"') || null, "the list asked again, with the added tool");
    const owedTo = await streamOf(quiet);
    await until(() => owedTo.length || null, "the change it was owed, once its stream opened");
    assert.deepEqual(owedTo, ["notifications/tools/list_changed"]);
    const paid = await streamOf(relisted);
    await post(given.url, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "add_tool", arguments: {} } }, quiet);
    await until(() => (owedTo.length === 2 && paid.length) || null, "the next change, live, on both");
    assert.deepEqual(paid, ["notifications/tools/list_changed"], "the list asked since: nothing owed, only the change after");
  });

  // (fails before: yes — the bridge put a question only to a turn its agent's session named, which a server at the door
  // knows nothing of; then, by the review of 11-28, the newest turn's, which may still wait on the one at work)
  test("a server's question goes to its chat's turn at work — not the next one waiting, nor another chat's — and to nobody once none runs", async () => {
    const { LiveTurn, TurnBridge } = await import("../src/adapters/agents/turn-bridge.js");
    const bridge = new TurnBridge();
    const { fromElicitation } = await import("../src/adapters/agents/asks.js");
    const form = fromElicitation({ message: "Which branch?", requestedSchema: { type: "object", properties: { branch: { type: "string" } }, required: ["branch"] } }, { agent: "ref" });
    assert.ok(typeof form === "object");
    /** @type {string[]} */
    const askedOn = [];
    /** A turn of a chat at the door, and its end. @param {string} who @param {string} door */
    const turnOf = (who, door) => {
      /** @type {() => void} */
      let end = () => {};
      const turn = new LiveTurn({ toolsAt: /** @type {any} */ ({ chain: null, turn: null, graph: false, door }), asker: async () => (askedOn.push(who), /** @type {any} */ ({ outcome: "answered", answers: { branch: { chosen: [], words: who } } })) });
      void bridge.trackTurn(turn, new Promise((r) => (end = () => r(undefined)))).catch(() => {});
      return { turn, end };
    };
    turnOf("another chat's", "chat-b");
    const atWork = turnOf("at work", "chat-a");
    const waiting = turnOf("waiting", "chat-a");
    assert.equal((await bridge.askOn("chat-a", form)).answers?.branch?.words, "at work");
    atWork.end();
    await until(() => !bridge.live.has(atWork.turn) || null, "the first turn's end");
    assert.equal((await bridge.askOn("chat-a", form)).answers?.branch?.words, "waiting", "the next, once it is the one at work");
    waiting.end();
    await until(() => !bridge.live.has(waiting.turn) || null, "the second turn's end");
    assert.notEqual((await bridge.askOn("chat-a", form)).outcome, "answered", "no turn running: nobody asked");
    assert.deepEqual(askedOn, ["at work", "waiting"]);
  });

  // (fails before: yes — the door's pool closed a server ten minutes after its last call, while the agent still held
  // its session: its next call started it anew, what it held gone; review of 11-28)
  test("a chat's servers stay while its agent may call them — through a long call and past the pool's own clock — and go once it went unasked past its clock", { timeout: 60_000 }, async (t) => {
    let clock = 1_000_000;
    const { door, base, folder } = await hosted(t, { now: () => clock });
    const ref = await serve(t, "stdio");
    const [given] = await door.set(base, "chat-20", [ref.spec], { cwd: folder, idleMs: 60 * 60_000 });
    const { conn } = await agentAt(t, given);
    const pidOf = async () => (await conn.request?.("resources/read", { uri: "ref://pid" })).contents[0].text;
    const pid = await pidOf();
    clock += 11 * 60_000;
    door.sweep();
    assert.equal(await pidOf(), pid, "the same server after eleven quiet minutes");
    const ctl = new AbortController();
    const call = conn.call("wait", { ms: -1 }, { signal: ctl.signal }).catch((e) => e);
    await until(() => asked(ref.tap(), "tools/call").some((m) => m.params.name === "wait") || null, "the long call at the server");
    clock += 2 * 60 * 60_000;
    door.sweep();
    assert.equal((await post(given.url, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 400, "the address still answers: kept through its call");
    ctl.abort();
    await call;
    // Once the cancel has reached the door the call is over there too; each look comes after the chat's clock ran out.
    await until(
      async () => {
        clock += 2 * 60 * 60_000;
        door.sweep();
        return (await post(given.url, { jsonrpc: "2.0", id: 1, method: "ping" })).status === 404 || null;
      },
      "the chat let go of once unasked past its clock",
    );
    await until(() => !alive(Number(pid)) || null, "its server gone with it");
  });

  // (fails before: yes — a sub-agent's servers were let go of without waiting: one still ran in its worktree as the
  // worktree went, which Windows refuses; review of 11-28)
  test("a chat let go of is gone once its drop settles: its server has exited", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const [given] = await door.set(base, "subagent:x", [ref.spec], { cwd: folder });
    const { conn } = await agentAt(t, given);
    const pid = Number((await conn.request?.("resources/read", { uri: "ref://pid" })).contents[0].text);
    assert.equal(alive(pid), true);
    await door.drop("subagent:x", "the sub-agent's exchange ended");
    assert.equal(alive(pid), false, "exited before the drop settled");
  });

  // (fails before: yes — a server still starting as its chat was let go of was left to the pool's clock, and one that
  // started after was kept in a slot nobody held; review of 11-28)
  test("a chat let go of while its server starts is gone once its drop settles: the server it was starting too", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const pidFile = join(folder, "pid");
    const script = `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1e9);`;
    const [given] = await door.set(base, "subagent:y", [{ name: "slow", command: process.execPath, args: ["-e", script] }], { cwd: folder });
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent", version: "1" } } };
    const answered = post(given.url, init);
    const { readFileSync, existsSync } = await import("node:fs");
    const pid = Number(await until(() => (existsSync(pidFile) && readFileSync(pidFile, "utf8")) || null, "the server started, and not answering"));
    assert.equal(alive(pid), true);
    const t0 = Date.now();
    await door.drop("subagent:y", "the sub-agent's exchange ended");
    assert.equal(alive(pid), false, "exited before the drop settled");
    assert.ok(Date.now() - t0 < 10_000, `stopped at once, not at the end of its 15 s to start (${Date.now() - t0} ms)`);
    assert.equal((await answered).sid, null, "the agent's initialize answered, with no session");
  });

  // (fails before: yes — a chat whose turn ran longer than its clock without a call of its servers was let go of in the
  // middle of it, and the agent's next call met a server started anew; review of 11-28)
  test("a chat's servers stay while a turn of it runs, and for ten minutes past its clock, however long unasked", { timeout: 60_000 }, async (t) => {
    let clock = 1_000_000;
    const { door, base, folder } = await hosted(t, { now: () => clock });
    const ref = await serve(t, "stdio");
    let running = false;
    const idleMs = 60 * 60_000;
    const [given] = await door.set(base, "chat-30", [ref.spec], { cwd: folder, idleMs, busy: () => running });
    const answers = async () => (await post(given.url, { jsonrpc: "2.0", id: 1, method: "ping" })).status !== 404;
    clock += idleMs + 5 * 60_000;
    door.sweep();
    assert.equal(await answers(), true, "kept five minutes past its clock, no turn running");
    running = true;
    clock += idleMs + 11 * 60_000;
    door.sweep();
    assert.equal(await answers(), true, "kept past its clock and the ten minutes while its turn runs");
    running = false;
    clock += idleMs + 11 * 60_000;
    door.sweep();
    assert.equal(await answers(), false, "let go of once no turn runs");
  });

  // (fails before: yes — a chat let go of forgot what its agent was served: an edit made while it was gone that changed
  // its tools went unsaid, and the agent's session went on with tools the server no longer had; review of 11-28)
  test("a chat let go of and given again goes on from what its agent was served, and from its edits", { timeout: 60_000 }, async (t) => {
    /** A connection as the pool hands it, listing these tools. @param {string[]} names */
    const connWith = (names) => ({
      alive: () => true,
      tools: names.map((n) => ({ tool: n, raw: { name: n, description: n, inputSchema: { type: "object" } } })),
      server: { capabilities: { tools: {} } },
      serverInfo: { name: "fake", version: "1" },
      call: async () => ({ content: [{ type: "text", text: "ok" }] }),
      request: async () => ({}),
      close: async () => {},
    });
    let now = connWith(["a", "b"]);
    const pool = /** @type {any} */ ({ servers: async () => [{ name: "fake", conn: now, problem: null, ms: 0, fresh: false }], close: async () => {}, closeAll: async () => {} });
    const { door, base, folder } = await hosted(t, { pool });
    const spec = { name: "fake", url: "https://fake.example/mcp" };
    const [given] = await door.set(base, "chat-31", [spec], { cwd: folder });
    await agentAt(t, given);
    await door.drop("chat-31");
    const [same] = await door.set(base, "chat-31", [{ ...spec, url: "https://fake.example/mcp?v=2" }], { cwd: folder });
    assert.equal(same.edits, undefined, "an edit while it was gone that left its tools as served: nothing to say");
    await door.drop("chat-31");
    now = connWith(["a", "b", "c"]);
    const [edited] = await door.set(base, "chat-31", [{ ...spec, url: "https://fake.example/mcp?v=3" }], { cwd: folder });
    assert.equal(edited.edits, 1, "one that changed them, said");
    await door.drop("chat-31");
    const [again] = await door.set(base, "chat-31", [{ ...spec, url: "https://fake.example/mcp?v=3" }], { cwd: folder });
    assert.equal(again.edits, 1, "and still said once it is given again");
  });

  // (fails before: yes — the change was told once a server: of two sessions the door had let go of, the one back first
  // heard it and the other, back later, went on with the tools it held; review of 11-28)
  test("each session the door let go of hears, as it comes back, that the tools changed while it was gone — one that lists them itself, nothing", { timeout: 60_000 }, async (t) => {
    const connWith = (/** @type {string[]} */ names) => ({
      alive: () => true,
      tools: names.map((n) => ({ tool: n, raw: { name: n, description: n, inputSchema: { type: "object" } } })),
      server: { capabilities: { tools: { listChanged: true } } },
      serverInfo: { name: "fake", version: "1" },
      call: async () => ({ content: [{ type: "text", text: "ok" }] }),
      request: async () => ({}),
      close: async () => {},
    });
    let now = connWith(["a", "b"]);
    const pool = /** @type {any} */ ({ servers: async () => [{ name: "fake", conn: now, problem: null, ms: 0, fresh: false }], close: async () => {}, closeAll: async () => {} });
    const { door, base, folder } = await hosted(t, { pool });
    const spec = { name: "fake", url: "https://fake.example/mcp" };
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent", version: "1" } } };
    /** An agent's session at the address: opened, and its tools listed where it lists them itself. @param {string} url @param {boolean} lists */
    const opened = async (url, lists) => {
      const { sid } = await post(url, init);
      const session = { "mcp-session-id": String(sid) };
      await post(url, { jsonrpc: "2.0", method: "notifications/initialized" }, session);
      if (lists) await post(url, { jsonrpc: "2.0", id: 2, method: "tools/list" }, session);
      return session;
    };
    /** What a session's stream says as it opens. @param {string} url @param {Record<string, string>} session */
    const heard = async (url, session) => {
      const ctl = new AbortController();
      t.after(() => ctl.abort());
      const r = await fetch(url, { headers: { accept: "text/event-stream", ...session }, signal: ctl.signal });
      const reader = /** @type {any} */ (r.body).getReader();
      let text = "";
      const end = Date.now() + 500;
      while (Date.now() < end) {
        const next = await Promise.race([reader.read(), new Promise((go) => setTimeout(() => go(null), end - Date.now()))]);
        if (!next || next.done) break;
        text += Buffer.from(next.value).toString("utf8");
      }
      ctl.abort();
      return text.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)).method);
    };
    const [given] = await door.set(base, "chat-32", [spec], { cwd: folder });
    await opened(given.url, true);
    await opened(given.url, true);
    await door.drop("chat-32");
    now = connWith(["a", "b", "c"]);
    const [back] = await door.set(base, "chat-32", [spec], { cwd: folder });
    const first = await opened(back.url, false);
    assert.deepEqual(await heard(back.url, first), ["notifications/tools/list_changed"], "the first back hears it");
    const second = await opened(back.url, false);
    assert.deepEqual(await heard(back.url, second), ["notifications/tools/list_changed"], "and so does the second");
    const fresh = await opened(back.url, true);
    assert.deepEqual(await heard(back.url, fresh), [], "one that listed them itself hears nothing");
  });

  // (fails before: yes — past the most chats the door holds, the one given longest ago went even while its turn ran;
  // review of 11-28)
  test("past the most chats the door holds, the one given longest ago goes — not one at work", { timeout: 60_000 }, async (t) => {
    const pool = /** @type {any} */ ({ servers: async () => [{ name: "fake", conn: null, problem: "down", ms: 0, fresh: false }], close: async () => {}, closeAll: async () => {} });
    const { door, base, folder } = await hosted(t, { pool });
    const spec = { name: "fake", url: "https://fake.example/mcp" };
    const answers = async (/** @type {string} */ url) => (await post(url, { jsonrpc: "2.0", id: 1, method: "ping" })).status !== 404;
    const [atWork] = await door.set(base, "at-work", [spec], { cwd: folder, busy: () => true });
    const [idle] = await door.set(base, "idle", [spec], { cwd: folder });
    for (let i = 0; i < 999; i++) await door.set(base, `chat-${i}`, [spec], { cwd: folder });
    assert.equal(await answers(atWork.url), true, "the chat at work stays");
    assert.equal(await answers(idle.url), false, "the oldest not at work went in its place");
  });

  // (fails before: yes — a door's stdio servers started from the agent's environment whole, Filament's own variables
  // with it, and Codex's from that too, where Codex started its own from a few variables)
  test("an agent's stdio servers start from its environment less Filament's own variables; Codex's from Filament's commands'", async () => {
    const { serverEnvOf } = await import("../src/adapters/agents/agent-process.js");
    assert.equal(serverEnvOf({ type: "codex" }, { PATH: "p" }), null);
    assert.deepEqual(serverEnvOf({ type: "acp" }, { PATH: "p", HOME: "h", FILAMENT_RELAY_ADDRESS: "http://x", Filament_Data_Dir: "d", MY_FILAMENT: "kept" }), { PATH: "p", HOME: "h", MY_FILAMENT: "kept" });
  });

  // (fails before: yes — the door started a coding agent's servers from Filament's own commands' environment, which
  // leaves out what the person's shell gave the agent: a server that reads its key from there failed to start)
  test("a stdio server starts from the environment its agent gives, its own env over it; without one, from Filament's commands'", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const read = async (/** @type {any} */ given) => (await (await agentAt(t, given)).conn.request?.("resources/read", { uri: "ref://env/REF_FROM_AGENT" })).contents[0].text;
    const [agents] = await door.set(base, "chat-21", [ref.spec], { cwd: folder, env: { ...process.env, REF_FROM_AGENT: "from the agent's shell" } });
    assert.equal(await read(agents), "from the agent's shell");
    const [own] = await door.set(base, "chat-22", [{ ...ref.spec, env: { ...ref.spec.env, REF_FROM_AGENT: "its own" } }], { cwd: folder, env: { ...process.env, REF_FROM_AGENT: "from the agent's shell" } });
    assert.equal(await read(own), "its own", "the server's own env stands over the agent's");
    const [plain] = await door.set(base, "chat-23", [ref.spec], { cwd: folder });
    assert.equal(await read(plain), "", "Filament's own commands' environment holds no such variable");
  });

  // (fails before: yes — a call the door stopped was answered as one the agent cancelled, with nothing: the agent waited
  // on it for good; review of 11-28)
  test("a call the door stops — its server let go of — is answered why; a failed initialize leaves no session", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const [given] = await door.set(base, "chat-24", [ref.spec], { cwd: folder });
    const { conn } = await agentAt(t, given);
    const call = conn.call("wait", { ms: -1 }).then(
      () => "answered",
      (/** @type {any} */ e) => String(e?.message || e),
    );
    await until(() => asked(ref.tap(), "tools/call").some((m) => m.params.name === "wait") || null, "the call at the server");
    await door.set(base, "chat-24", [], { cwd: folder });
    assert.match(await call, /MCP server ref: stopped, as the chat no longer lists its MCP servers/);
    const [gone] = await door.set(base, "chat-25", [{ name: "gone", command: process.execPath, args: ["-e", "console.error('key sk-live1234567890abcdefghij'); process.exit(3)"] }], { cwd: folder });
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent", version: "1" } } };
    const r = await post(gone.url, init);
    assert.equal(r.sid, null, "no session for a server that did not answer");
    assert.match(JSON.parse(r.text).error.message, /MCP server gone did not answer/);
    assert.ok(!r.text.includes("sk-live1234567890abcdefghij"), "a secret it said on its way out is redacted");
  });

  // (fails before: yes — a quiet call's stream had nothing on it until its result, which an agent's HTTP client may
  // take for a dead body; a message went to every stream of a session, where MCP sends it on one)
  test("a quiet call's stream hears a comment while it runs; a server's message goes on one stream of each session", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t, { pingMs: 50 });
    const ref = await serve(t, "stdio");
    const [given] = await door.set(base, "chat-26", [ref.spec], { cwd: folder });
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent", version: "1" } } };
    const { sid } = await post(given.url, init);
    const session = { "mcp-session-id": String(sid) };
    await post(given.url, { jsonrpc: "2.0", method: "notifications/initialized" }, session);
    const waited = await post(given.url, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "wait", arguments: { ms: 400 } } }, session);
    assert.match(waited.text, /^: ping$/m, "a comment while the call was quiet");
    assert.match(waited.text, /"waited"/, "then its result");
    /** A stream of the session's own, its messages' methods as they come. */
    const streamOf = async () => {
      const ctl = new AbortController();
      t.after(() => ctl.abort());
      const r = await fetch(given.url, { headers: { accept: "text/event-stream", ...session }, signal: ctl.signal });
      /** @type {string[]} */
      const methods = [];
      void (async () => {
        try {
          for await (const c of /** @type {any} */ (r.body)) for (const l of Buffer.from(c).toString("utf8").split("\n")) if (l.startsWith("data:")) methods.push(JSON.parse(l.slice(5)).method);
        } catch {}
      })();
      return methods;
    };
    const older = await streamOf();
    const newer = await streamOf();
    for (const id of [3, 4]) await post(given.url, { jsonrpc: "2.0", id, method: "tools/call", params: { name: "add_tool", arguments: {} } }, session);
    await until(() => newer.length === 2 || null, "both changes on the newer stream");
    assert.deepEqual(older, [], "none on the other");
  });

  // (fails before: yes — the door told the agent its tools changed only on a connection it made itself; one made behind
  // a server's wait, or by another request, served the old list for good; review of 11-28)
  test("a server's tools are weighed on every connection the door meets, made by it or not, and listed in any order", { timeout: 60_000 }, async (t) => {
    /** A connection as the pool hands it, listing these tools. @param {string[]} names */
    const connWith = (names) => ({
      alive: () => true,
      tools: names.map((n) => ({ tool: n, raw: { name: n, description: n, inputSchema: { type: "object" } } })),
      server: { capabilities: { tools: {} } },
      serverInfo: { name: "fake", version: "1" },
      call: async () => ({ content: [{ type: "text", text: "ok" }] }),
      request: async () => ({}),
      close: async () => {},
    });
    let now = connWith(["a", "b"]);
    const pool = /** @type {any} */ ({ servers: async () => [{ name: "fake", conn: now, problem: null, ms: 0, fresh: false }], close: async () => {}, closeAll: async () => {} });
    const { door, base, folder } = await hosted(t, { pool });
    const [given] = await door.set(base, "chat-27", [{ name: "fake", url: "https://fake.example/mcp" }], { cwd: folder });
    const { conn, changed } = await agentAt(t, given);
    assert.deepEqual(conn.tools.map((x) => x.tool), ["a", "b"]);
    now = connWith(["b", "a"]);
    await conn.call("a", {});
    now = connWith(["a", "b", "c"]);
    await conn.call("a", {});
    await until(() => conn.tools.some((x) => x.tool === "c") || null, "the agent lists the tools again");
    assert.deepEqual(changed, ["tools"], "told once: the reordered list is the same tools");
  });

  // (fails before: yes — the relay went on naming a session Filament no longer held, and every call failed 404 for the
  // rest of the agent's session; review of 11-28)
  test("the relay opens a new session with the agent's own initialize where Filament no longer knows its session", async (t) => {
    const r = await relayed(t);
    r.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    await until(() => r.got.find((m) => m.id === 2) || null, "a request under the first session");
    r.fake.live = "forgotten";
    r.send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    await until(() => r.got.find((m) => m.id === 3) || null, "the request again under a new session");
    await r.end();
    assert.deepEqual(r.got.map((m) => [m.id, m.result?.under ?? null]).filter(([id]) => id !== 1), [[2, "s-1"], [3, "s-2"]], "the agent hears its own answers alone, the last under the new session");
    assert.deepEqual(r.seen.slice(-4).map((x) => [x.method, x.session]), [["tools/list", "s-1"], ["initialize", ""], ["notifications/initialized", "s-2"], ["tools/list", "s-2"]]);
    assert.match(String(r.seen.at(-3)?.id), /^filament-relay-/, "the relay's own id, not one of the agent's");
  });

  // (fails before: yes — a request the agent sent while a new session opened went under the old one or none, and failed;
  // one after a new session failed to open went with no session for the rest of the agent's; review of 11-28)
  test("the relay sends what comes during a new session's opening under it, a cancel there sent nothing, and opens one again after it failed", async (t) => {
    const r = await relayed(t);
    r.fake.live = "forgotten";
    r.fake.refuse = true;
    r.send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    await until(() => r.got.find((m) => m.id === 3) || null, "the request answered");
    assert.match(r.got.find((m) => m.id === 3).error?.message, /answered 503 to a new session/, "a new session that could not be opened, said");
    r.fake.refuse = false;
    r.send({ jsonrpc: "2.0", id: 4, method: "tools/list" });
    await until(() => r.got.find((m) => m.id === 4) || null, "the next request answered");
    assert.equal(r.got.find((m) => m.id === 4).result?.under, "s-2", "a new session opened before it was sent");
    assert.deepEqual(r.seen.filter((x) => x.id === 4).map((x) => x.session), ["s-2"], "sent once, under it");

    r.fake.live = "forgotten";
    /** @type {() => void} */
    let letOpen = () => {};
    r.fake.hold = new Promise((go) => (letOpen = () => go(undefined)));
    const opens = r.seen.filter((x) => x.method === "initialize").length;
    r.send({ jsonrpc: "2.0", id: 5, method: "tools/list" });
    await until(() => r.seen.filter((x) => x.method === "initialize").length > opens || null, "a new session opening");
    r.send({ jsonrpc: "2.0", id: 6, method: "tools/list" });
    r.send({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "x", arguments: {} } });
    r.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 7 } });
    await new Promise((go) => setTimeout(go, 100));
    letOpen();
    await until(() => (r.got.some((m) => m.id === 5) && r.got.some((m) => m.id === 6)) || null, "both answered");
    await r.end();
    assert.deepEqual(r.seen.filter((x) => x.id === 6).map((x) => x.session), ["s-3"], "the request that came meanwhile sent once, under the new session");
    assert.deepEqual([r.got.find((m) => m.id === 5).result?.under, r.got.find((m) => m.id === 6).result?.under], ["s-3", "s-3"]);
    assert.equal(r.seen.some((x) => x.id === 7), false, "the call cancelled before it went is never sent");
    assert.equal(r.got.some((m) => m.id === 7), false, "nor answered");
  });

  // (fails before: yes — a request that met its session's end after another's new session had failed to open went with
  // no session, and failed; an answer under a session since replaced put the next request back under it; review of 11-28)
  test("the relay opens a session again for a request that met its end after another's opening failed, and keeps to the newest", async (t) => {
    const r = await relayed(t);
    /** @type {() => void} */
    let letLate = () => {};
    r.fake.later.set(9, new Promise((go) => (letLate = () => go(undefined))));
    r.fake.live = "forgotten";
    r.fake.refuse = true;
    r.send({ jsonrpc: "2.0", id: 9, method: "tools/list" });
    await until(() => r.seen.some((x) => x.id === 9) || null, "the first at the server, its end held");
    r.send({ jsonrpc: "2.0", id: 8, method: "tools/list" });
    await until(() => r.got.find((m) => m.id === 8) || null, "the second failed with the new session");
    r.fake.refuse = false;
    letLate();
    await until(() => r.got.find((m) => m.id === 9) || null, "the first answered");
    assert.equal(r.got.find((m) => m.id === 9).result?.under, "s-2", "under a session opened for it");

    /** @type {() => void} */
    let letOld = () => {};
    r.fake.later.set(10, new Promise((go) => (letOld = () => go(undefined))));
    r.send({ jsonrpc: "2.0", id: 10, method: "tools/list" });
    await until(() => r.seen.some((x) => x.id === 10) || null, "a request under s-2 at the server, its answer held");
    r.fake.live = "forgotten";
    r.send({ jsonrpc: "2.0", id: 11, method: "tools/list" });
    await until(() => r.got.find((m) => m.id === 11) || null, "the next, under a new session");
    letOld();
    await until(() => r.got.find((m) => m.id === 10) || null, "the held answer, under the old session");
    r.send({ jsonrpc: "2.0", id: 12, method: "tools/list" });
    await until(() => r.got.find((m) => m.id === 12) || null, "a request after it");
    await r.end();
    assert.deepEqual([10, 11, 12].map((id) => r.got.find((m) => m.id === id)?.result?.under), ["s-2", "s-3", "s-3"], "the old session's answer named it, and the next went on under the newest");
    assert.equal(r.seen.filter((x) => x.method === "initialize").length, 4, "no session opened for nothing");
  });

  test("the server is told what the door serves of its requests: its roots and its questions", { timeout: 60_000 }, async (t) => {
    const { door, base, folder } = await hosted(t);
    const ref = await serve(t, "stdio");
    const [given] = await door.set(base, "chat-9", [ref.spec], { cwd: folder });
    const { conn } = await agentAt(t, given);
    await conn.call("report", { thing: "x" });
    const init = ref.tap().find((e) => e.dir === "in" && e.msg?.method === "initialize").msg;
    assert.deepEqual(init.params.capabilities, { roots: { listChanged: true }, elicitation: {} });
    assert.deepEqual(theirs(ref.tap(), "elicitation/create"), [], "nothing asked outside a call");
  });
});

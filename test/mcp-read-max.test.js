// @ts-check
// An MCP server's line or body past what Filament reads of one (core/lines.js: `LINE_MAX`, a test's own most here), as
// test/mcp-event-max.test.js has an event past it: a stdio server's line is dropped, said in its place and the next line
// read; an HTTP answer's body is read no further than the most, a failure's no further than its head; the call it
// answered fails in words, and a request of the server's own it was is refused. The stdio relay does the same for
// Filament's answers' bodies, and for the agent's lines, answering in words the request a line it dropped carried. Fake
// servers only: a process of the test's own, a fetch of the test's own, and one on loopback for the relay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import { createBodyReader, overFields } from "../src/core/lines.js";
import { connectMcp, McpError, MCP_FAILURE_HEAD } from "../src/adapters/tools/mcp-client.js";
import { relay } from "../src/adapters/agents/acp/mcp-relay.js";
import { until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

/** The most characters of a message the readers here hold. */
const MAX = 1000;
/** A dropped line's words, its length any. */
const LINE_PAST = String.raw`a line of [\d,]+ characters, past the 1,000 characters Filament reads of one`;
/** A dropped body's words. */
const BODY_PAST = "a body past the 1,000 characters Filament reads of one";
/** What one piece of a body a fake server sends holds. */
const PIECE = 1024;
const encoder = new TextEncoder();
/** A stream of `text` in pieces, as a server's comes, `tally.pulled` the characters it gave so far. @param {string} text @param {{ pulled: number }} tally */
const piecesOf = (text, tally) => {
  let at = 0;
  return new ReadableStream({
    pull(c) {
      if (at >= text.length) return c.close();
      const piece = text.slice(at, (at += PIECE));
      tally.pulled += piece.length;
      c.enqueue(encoder.encode(piece));
    },
  });
};
/** A tools/call result 64 times the most. @param {unknown} id */
const longAnswer = (id) => JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "x".repeat(64 * MAX) }] } });
const INITIALIZED = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "s" } };
const TOOLS = { tools: ["big", "broken", "small"].map((name) => ({ name, inputSchema: { type: "object" } })) };

/**
 * A stdio server: `big` is answered past the most, its id after its result as the TypeScript SDK writes one, after a
 * question of its own past it; `small`, with what it heard back to that question.
 */
const STDIO_SERVER = `
const out = (text) => { for (let at = 0; at < text.length; at += ${PIECE}) process.stdout.write(text.slice(at, at + ${PIECE})); };
const long = "x".repeat(64 * ${MAX});
let heard = "";
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => {
  buf += c;
  for (let i = buf.indexOf("\\n"); i >= 0; i = buf.indexOf("\\n")) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (m.id === "q1") heard = m.error ? m.error.message : "answered";
    else if (m.method === "initialize") out(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: ${JSON.stringify(INITIALIZED)} }) + "\\n");
    else if (m.method === "tools/list") out(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: ${JSON.stringify(TOOLS)} }) + "\\n");
    else if (m.method === "tools/call" && m.params.name === "big") {
      out(JSON.stringify({ jsonrpc: "2.0", id: "q1", method: "elicitation/create", params: { message: long, requestedSchema: { type: "object" } } }) + "\\n");
      out(JSON.stringify({ result: { content: [{ type: "text", text: long }] }, jsonrpc: "2.0", id: m.id }) + "\\n");
    } else if (m.method === "tools/call") out(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: heard }] } }) + "\\n");
  }
});
`;

// (fails before: no — createBodyReader is the reader the body reads below take; they fail before)
test("a body past the reader's most is let go of as it passes, its start kept: what it holds stays within the most, and a body within it reads whole", () => {
  const body = createBodyReader(MAX);
  assert.equal(body.push('{"jsonrpc":"2.0","id":7,"result":{"text":"'), false);
  let held = 0;
  let past = false;
  for (let i = 0; i < 2000 && !past; i++) {
    past = body.push("x".repeat(97));
    held = Math.max(held, body.held);
  }
  assert.ok(past, "it says it is past the most");
  assert.ok(held > 0 && held <= MAX, `it held ${held} characters at most`);
  assert.deepEqual([body.text, body.held, body.push("more")], ["", 0, true], "nothing of it is held past the most");
  const over = /** @type {import("../src/core/lines.js").Over} */ (body.over);
  assert.ok(over.length > MAX && over.start.startsWith('{"jsonrpc":"2.0","id":7,'), over.start.slice(0, 40));
  assert.deepEqual(overFields(over), { jsonrpc: "2.0", id: 7 }, "its start says what it answered");
  const small = createBodyReader(MAX);
  assert.deepEqual([small.push("ab"), small.push("cd"), small.text, small.over], [false, false, "abcd", null]);
});

// (fails before: yes — the client read a stdio server's stdout through readline with no limit: the question was served
// ("does not support elicitation/create") and the call answered with the whole line)
test("stdio: a line of the server's past the most is dropped and said: the call it answered fails in words, a question of the server's own past it is refused, and the next line reads", async () => {
  /** @type {[string, string][]} */
  const logged = [];
  const c = await connectMcp({ name: "fx", command: NODE, args: ["-e", STDIO_SERVER] }, { timeoutMs: 10_000, log: (level, msg) => void logged.push([level, msg]), eventMax: MAX });
  try {
    await assert.rejects(c.call("big", {}), (e) => {
      assert.ok(e instanceof McpError);
      assert.match(e.message, new RegExp(`^fx: big: the server's answer was ${LINE_PAST}, so Filament dropped it unread$`));
      return true;
    });
    assert.match(String(await c.call("small", {})), new RegExp(`^Filament dropped this elicitation/create request unread: it was ${LINE_PAST}$`), "the refusal reached the server, and the next line reads");
    assert.deepEqual(
      logged.filter(([level]) => level === "warn").map(([, msg]) => msg.replace(/[\d,]+ characters, past/, "N characters, past")),
      [
        "mcp fx: its elicitation/create request was a line of N characters, past the 1,000 characters Filament reads of one: dropped unread, and refused",
        "mcp fx: its answer to tools/call was a line of N characters, past the 1,000 characters Filament reads of one: dropped unread",
      ],
    );
  } finally {
    await c.close();
  }
});

// (fails before: yes — a JSON answer was read whole (res.text()), however long, and its call answered with it)
test("streamable HTTP: a call whose JSON answer passes the most fails in words, its body read no further, the log says it, and the next call answers", async () => {
  const tally = { pulled: 0 };
  /** @type {[string, string][]} */
  const logged = [];
  /** @type {typeof fetch} */
  const fetchImpl = async (_url, init) => {
    const m = JSON.parse(String(init?.body));
    if (m.id === undefined || m.method === undefined) return new Response(null, { status: 202 });
    if (m.method === "initialize") return Response.json({ jsonrpc: "2.0", id: m.id, result: INITIALIZED });
    if (m.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: m.id, result: TOOLS });
    if (m.params.name === "small") return Response.json({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "small" }] } });
    return new Response(piecesOf(longAnswer(m.id), tally), { headers: { "content-type": "application/json" } });
  };
  const c = await connectMcp({ name: "s", url: "http://127.0.0.1:1/mcp" }, { fetchImpl, log: (level, msg) => void logged.push([level, msg]), eventMax: MAX });
  try {
    await assert.rejects(c.call("big", {}), (e) => e instanceof McpError && e.message === `s: big: the server's answer was ${BODY_PAST}, so Filament dropped it unread`);
    // The piece that passed the most, and those the stream readied ahead: none of the rest.
    assert.ok(tally.pulled <= MAX + 4 * PIECE, `${tally.pulled} characters of its ${longAnswer(0).length} were read`);
    assert.deepEqual(logged.filter(([level]) => level === "warn").map(([, msg]) => msg), [`mcp s: its answer to tools/call was ${BODY_PAST}: dropped unread`]);
    assert.equal(await c.call("small", {}), "small", "the next call answers");
  } finally {
    await c.close();
  }
});

// (fails before: yes — a failure's body was read whole (res.text()), however long, to say 200 characters of it)
test("HTTP: a failure's body is read to its head alone, the call failing in its words, and the next call answers", async () => {
  const tally = { pulled: 0 };
  const said = "e".repeat(4 * MCP_FAILURE_HEAD);
  /** @type {typeof fetch} */
  const fetchImpl = async (_url, init) => {
    const m = JSON.parse(String(init?.body));
    if (m.id === undefined || m.method === undefined) return new Response(null, { status: 202 });
    if (m.method === "initialize") return Response.json({ jsonrpc: "2.0", id: m.id, result: INITIALIZED });
    if (m.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: m.id, result: TOOLS });
    if (m.params.name === "small") return Response.json({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "small" }] } });
    return new Response(piecesOf(said, tally), { status: 500, headers: { "content-type": "text/plain" } });
  };
  const c = await connectMcp({ name: "s", url: "http://127.0.0.1:1/mcp" }, { fetchImpl, eventMax: MAX });
  try {
    await assert.rejects(c.call("broken", {}), (e) => e instanceof McpError && e.message === `s: broken: HTTP 500 — ${"e".repeat(200)}`);
    assert.ok(tally.pulled <= MCP_FAILURE_HEAD + 4 * PIECE, `${tally.pulled} characters of its ${said.length} were read`);
    assert.equal(await c.call("small", {}), "small", "the next call answers");
  } finally {
    await c.close();
  }
});

/**
 * A server for the relay on loopback, every message it took in `seen`: `big` answered with a JSON body past the most,
 * `broken` with a failure's, each then held open — read on, the relay would wait on it for ever —, its connection's
 * close before the end in `closedEarly`; any other request answered at once.
 */
async function relayServer() {
  /** @type {any[]} */
  const seen = [];
  /** @type {unknown[]} */
  const closedEarly = [];
  const server = createServer((req, res) => {
    if (req.method === "GET") return void res.writeHead(405, { allow: "POST" }).end();
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      const m = JSON.parse(body);
      seen.push(m);
      if (m.id === undefined || m.method === undefined) return void res.writeHead(202).end();
      if (m.method !== "big" && m.method !== "broken") return void res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "s-1" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { method: m.method } }));
      res.on("close", () => void (res.writableEnded || closedEarly.push(m.id)));
      res.writeHead(m.method === "big" ? 200 : 500, { "content-type": m.method === "big" ? "application/json" : "text/plain", "mcp-session-id": "s-1" });
      const long = m.method === "big" ? longAnswer(m.id) : "e".repeat(64 * MAX);
      for (let at = 0; at < long.length && !res.destroyed; at += PIECE) if (!res.write(long.slice(at, at + PIECE))) await once(res, "drain");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
  return {
    seen,
    closedEarly,
    address: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/mcp/tok`,
    async close() {
      server.closeAllConnections();
      await new Promise((r) => server.close(() => r(undefined)));
    },
  };
}

/** The relay's agent end: what it writes, and what it reads back. */
function agentEnd() {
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
  /** A line in pieces, as an agent's comes. @param {string} line */
  const write = (line) => {
    for (let at = 0; at < line.length; at += PIECE) input.write(line.slice(at, at + PIECE));
    input.write("\n");
  };
  return { input, output, got, write, send: (/** @type {any} */ m) => write(JSON.stringify(m)) };
}

// (fails before: yes — the relay held an answer's body whole until it ended, so the agent's request waited on one that
// never ended)
test("the relay answers in words the agent's request whose answer's body passes the most, or a failure's past its head, closes that call at Filament, and the next request answers", async () => {
  const server = await relayServer();
  try {
    const agent = agentEnd();
    const done = relay(server.address, agent.input, agent.output, { max: MAX });
    agent.send({ jsonrpc: "2.0", id: 1, method: "initialize" });
    await until(() => agent.got.length === 1, "the handshake's answer");
    agent.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    agent.send({ jsonrpc: "2.0", id: 2, method: "big" });
    const answer = await until(() => agent.got.find((m) => m.id === 2), "the big request's answer");
    assert.equal(answer.result, undefined);
    assert.equal(answer.error.message, `Filament's MCP server answered with ${BODY_PAST}: the relay dropped it unread`);
    await until(() => server.closedEarly.includes(2), "the big call closed at Filament");
    agent.send({ jsonrpc: "2.0", id: 3, method: "broken" });
    const failed = await until(() => agent.got.find((m) => m.id === 3), "the broken request's answer");
    assert.equal(failed.error.message, `Filament's MCP server answered 500: ${"e".repeat(200)}`);
    await until(() => server.closedEarly.includes(3), "the broken call closed at Filament");
    agent.send({ jsonrpc: "2.0", id: 4, method: "quick" });
    assert.deepEqual((await until(() => agent.got.find((m) => m.id === 4), "the next answer")).result, { method: "quick" });
    assert.deepEqual(agent.got.map((m) => m.id), [1, 2, 3, 4], "nothing else reached the agent");
    agent.input.end();
    await done;
  } finally {
    await server.close();
  }
});

// (fails before: yes — the relay read the agent's stdin through readline with no limit: each long line was held whole
// and posted, the request answered by the server, the answer taken as given)
test("the relay drops an agent's line past the most: its request is answered in words, its answer to the server's own question goes on as a refusal, and the next line reads", async () => {
  const server = await relayServer();
  try {
    const agent = agentEnd();
    const done = relay(server.address, agent.input, agent.output, { max: MAX });
    agent.send({ jsonrpc: "2.0", id: 1, method: "initialize" });
    await until(() => agent.got.length === 1, "the handshake's answer");
    agent.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    // A request whose id comes first, and an answer whose id comes after its result, as the TypeScript SDK writes one.
    agent.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "write", arguments: { text: "x".repeat(64 * MAX) } } });
    agent.write(`{"result":{"content":[{"type":"text","text":"${"x".repeat(64 * MAX)}"}]},"jsonrpc":"2.0","id":"q1"}`);
    agent.send({ jsonrpc: "2.0", id: 3, method: "quick" });
    const answer = await until(() => agent.got.find((m) => m.id === 2), "the long request's answer");
    assert.equal(answer.result, undefined);
    assert.match(answer.error.message, new RegExp(`^Filament's MCP relay dropped this tools/call request unread: it was ${LINE_PAST}$`));
    const refused = await until(() => server.seen.find((m) => m.id === "q1"), "the answer's refusal at Filament");
    assert.equal(refused.result, undefined);
    assert.match(refused.error.message, new RegExp(`^the agent's answer was ${LINE_PAST}: Filament's MCP relay dropped it unread$`));
    assert.deepEqual((await until(() => agent.got.find((m) => m.id === 3), "the next answer")).result, { method: "quick" });
    assert.ok(!server.seen.some((m) => m.id === 2), "the long request never reached Filament");
    assert.deepEqual(agent.got.map((m) => m.id), [1, 2, 3], "nothing else reached the agent");
    agent.input.end();
    await done;
  } finally {
    await server.close();
  }
});

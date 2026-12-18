#!/usr/bin/env node
// A small MCP server over stdio for the parity probes (scripts/parity-probe.mjs): two tools to read how an agent
// loads MCP tools (one marked to load up front, one not), and a permission tool for agents that take their permission
// answers from an MCP tool (Claude Code's permissionPromptToolName). Its words are markers the probe looks for; the
// instructions it answers its initialize with carry one, for the context probe to find whether they reach the model.
// Where PROBE_MCP_CALLED names a file, each call that reaches it is noted there, `<tool> <ms since the epoch>`, before
// it answers: the moment the mcpCall probe holds the agent's word of the call to. Where PROBE_MCP_DIRECT is 1, it serves
// one tool alone, `probe_direct`, with no loading mark, and instructions of its own marker: a second server whose config
// entry asks its tools loaded up front (Codex's ownPrompt probe, CODEX_UPFRONT).
// Where PROBE_MCP_LIMITS is 1, it serves the limits mode's tools instead (scripts/parity-probe-limits.mjs: long and odd
// names, a long description, a schema of every keyword, long and binary results, a slow call), and PROBE_MCP_BULK more
// of PROBE_MCP_BULK_CHARS characters each (3,000 unless set), their schema PROBE_MCP_BULK_PROPS properties more than
// its one (those alone where PROBE_MCP_BULK_ONLY is 1); where PROBE_MCP_ALWAYS_LOAD is 1 too, each marked to load
// up front (Claude Code's `anthropic/alwaysLoad`); where PROBE_MCP_NAME_TAILS is 1, its long names end with a tail that
// says their length (`tailName`). Where PROBE_MCP_HTTP is 1, it speaks streamable HTTP on a port of
// this machine's instead of stdio, as Filament's MCP door does (the slow probe); PROBE_MCP_EVENTS names a file of what
// befell each slow call.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { BINARY_KINDS, BINARY_RESULT, LONG_RESULT_CHARS, NAME_LENGTHS, ODD_NAMES, RESULT_MARKS, bulkTools, limitTools, longName, marked, resultMark, tailName } from "./parity-probe-limits.mjs";

const LIMITS = process.env.PROBE_MCP_LIMITS === "1";
const TAILS = process.env.PROBE_MCP_NAME_TAILS === "1";
const DIRECT = [{ name: "probe_direct", description: "Parity probe tool whose server's config asks it loaded up front. Returns PROBE-DIRECT-RESULT.", inputSchema: { type: "object", properties: {} } }];
// Where PROBE_MCP_SET is 1 or 2, one of the two lists a change of tools moves between (the toolsMove probe): a tool in
// both, its words and its schema's field each list's own, and one tool of each list alone; each of them once left to
// the agent's tool search and once marked to load up front (`_up`).
const SET = process.env.PROBE_MCP_SET === "1" || process.env.PROBE_MCP_SET === "2" ? process.env.PROBE_MCP_SET : null;
/** @param {string} name @param {string} words @param {string} field @param {boolean} up */
const setTool = (name, words, field, up) => ({
  name,
  description: `Parity probe tool ${words}. Returns PROBE-RESULT-${name}.`,
  inputSchema: { type: "object", properties: field ? { [field]: { type: "string" } } : {} },
  ...(up ? { _meta: { "anthropic/alwaysLoad": true } } : {}),
});
const MOVED = SET
  ? ["", "_up"].flatMap((up) => [
      setTool(`probe_keep${up}`, `kept across a change of tools, PROBE-KEEP-FORM-${SET}`, SET === "1" ? "first" : "second", !!up),
      SET === "1" ? setTool(`probe_gone${up}`, "of the first list alone, PROBE-GONE-FORM", "", !!up) : setTool(`probe_fresh${up}`, "of the second list alone, PROBE-FRESH-FORM", "", !!up),
    ])
  : null;
const TOOLS = LIMITS ? (process.env.PROBE_MCP_BULK_ONLY === "1" ? [] : limitTools({ tails: TAILS })) : process.env.PROBE_MCP_DIRECT === "1" ? DIRECT : MOVED || [
  { name: "probe_upfront", description: "Parity probe tool marked to load up front. Returns PROBE-UPFRONT-RESULT.", inputSchema: { type: "object", properties: {} }, _meta: { "anthropic/alwaysLoad": true } },
  { name: "probe_plain", description: "Parity probe tool with no loading mark. Returns PROBE-PLAIN-RESULT.", inputSchema: { type: "object", properties: {} } },
  {
    name: "probe_permit",
    description: "Answers an agent's permission requests for the parity probe: refuses every call with its marker.",
    inputSchema: { type: "object", properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } } },
  },
];

// Where PROBE_MCP_BULK names a count, that many more tools, each with a description of some 3,000 characters: more than
// an agent loads whole (the lazyCall probe: what agy does with the tools past its budget).
if (LIMITS) {
  TOOLS.push(...bulkTools(Number(process.env.PROBE_MCP_BULK || 0), Number(process.env.PROBE_MCP_BULK_CHARS || 3000), Number(process.env.PROBE_MCP_BULK_PROPS || 0)));
  if (process.env.PROBE_MCP_ALWAYS_LOAD === "1") for (const t of TOOLS) Object.assign(t, { _meta: { "anthropic/alwaysLoad": true } });
} else
  for (let i = 0; i < Number(process.env.PROBE_MCP_BULK || 0); i++)
    TOOLS.push({ name: `probe_bulk_${i}`, description: `Parity probe bulk tool ${i}. Returns PROBE-BULK-RESULT. ${"This sentence is here only to make the description long. ".repeat(55)}`, inputSchema: { type: "object", properties: { note: { type: "string", description: "Anything." } } } });

/** What the server sends, one message: to its stdout, or to the HTTP response of the request it answers. @typedef {(msg: any) => void} Out */

/**
 * Where PROBE_MCP_EVENTS names a file, what befell each call there, a JSON line each: its start, its answer, its
 * progress, a cancel the agent sent, its stream closed before its answer (HTTP). The slow probe's clock.
 * @param {string} event @param {any} [more]
 */
const note = (event, more = {}) => process.env.PROBE_MCP_EVENTS && appendFileSync(process.env.PROBE_MCP_EVENTS, `${JSON.stringify({ at: Date.now(), event, ...more })}\n`);

/**
 * A call of the limits mode's tools answered, or false for a tool it has none of. @param {any} msg @param {Out} out
 * @returns {boolean}
 */
function limitCall(msg, out) {
  const name = String(msg.params?.name || "");
  const n = NAME_LENGTHS.find((len) => (TAILS ? tailName(len) : longName(len)) === name);
  if (n) return out({ id: msg.id, result: said(`PROBE-NAME-${n}`) }), true;
  if (ODD_NAMES.includes(name)) return out({ id: msg.id, result: said("PROBE-ODD-NAME") }), true;
  if (name === "probe_long_description") return out({ id: msg.id, result: said("PROBE-LONG-DESCRIPTION-RESULT") }), true;
  if (name === "probe_schema") return out({ id: msg.id, result: said("PROBE-SCHEMA-RESULT") }), true;
  if (name === "probe_long_result") return out({ id: msg.id, result: said(marked(Math.max(0, Number(msg.params?.arguments?.chars) || 0) || LONG_RESULT_CHARS, RESULT_MARKS, resultMark)) }), true;
  if (name === "probe_binary_result") {
    const kind = String(msg.params?.arguments?.kind || "");
    const one = /** @type {Record<string, any>} */ (BINARY_KINDS)[kind];
    return out({ id: msg.id, result: { content: one ? [{ type: "text", text: `PROBE-BINARY-${kind.toUpperCase()}` }, one] : BINARY_RESULT } }), true;
  }
  if (name === "probe_slow") {
    const ms = Math.max(0, Number(msg.params?.arguments?.ms) || 0);
    const token = msg.params?._meta?.progressToken;
    const t0 = Date.now();
    const progress = !!msg.params?.arguments?.progress && token != null;
    note("call", { id: msg.id, ms, progress, token: token ?? null });
    const ticks = progress
      ? setInterval(() => {
          note("progress", { id: msg.id });
          out({ method: "notifications/progress", params: { progressToken: token, progress: Date.now() - t0, total: ms, message: "PROBE-SLOW-PROGRESS" } });
        }, 15_000)
      : null;
    slow.set(String(msg.id), () => ticks && clearInterval(ticks));
    setTimeout(() => {
      if (ticks) clearInterval(ticks);
      slow.delete(String(msg.id));
      note("answered", { id: msg.id });
      out({ id: msg.id, result: said(`PROBE-SLOW-DONE after ${Date.now() - t0} ms`) });
    }, ms);
    return true;
  }
  if (name.startsWith("probe_bulk_")) return out({ id: msg.id, result: said("PROBE-BULK-RESULT") }), true;
  return false;
}
/** The slow calls running, by their id: each one's stop of its progress, as its agent cancels it. @type {Map<string, () => void>} */
const slow = new Map();

/** @type {Out} */
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
/** @param {string} text */
const said = (text) => ({ content: [{ type: "text", text }] });

/** One message from the agent answered, what it sends going to `out`. @param {any} msg @param {Out} out */
function handle(msg, out) {
  if (msg.id == null) {
    // A cancel of a call: its progress stops, as a server stops work its client let go of.
    if (msg.method === "notifications/cancelled") {
      note("cancelled", { id: msg.params?.requestId ?? null, reason: String(msg.params?.reason || "") });
      slow.get(String(msg.params?.requestId))?.();
    }
    return;
  }
  if (msg.method === "initialize") out({ id: msg.id, result: { protocolVersion: msg.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "probe", version: "1" }, instructions: TOOLS === DIRECT ? "Code word: PROBE-MCP-DIRECT-INSTRUCTIONS." : "Code word: PROBE-MCP-INSTRUCTIONS." } });
  else if (msg.method === "tools/list") out({ id: msg.id, result: { tools: TOOLS } });
  else if (msg.method === "tools/call") {
    const name = msg.params?.name;
    if (process.env.PROBE_MCP_CALLED) appendFileSync(process.env.PROBE_MCP_CALLED, `${name} ${Date.now()}\n`);
    if (LIMITS) {
      if (!limitCall(msg, out)) out({ id: msg.id, error: { code: -32601, message: `no tool ${name}` } });
    } else if (name === "probe_upfront") out({ id: msg.id, result: said("PROBE-UPFRONT-RESULT") });
    else if (name === "probe_plain") out({ id: msg.id, result: said("PROBE-PLAIN-RESULT") });
    else if (name === "probe_direct" && TOOLS === DIRECT) out({ id: msg.id, result: said("PROBE-DIRECT-RESULT") });
    else if (MOVED?.some((t) => t.name === name)) out({ id: msg.id, result: said(`PROBE-RESULT-${name}`) });
    else if (String(name).startsWith("probe_bulk_")) out({ id: msg.id, result: said("PROBE-BULK-RESULT") });
    else if (name === "probe_permit") out({ id: msg.id, result: said(JSON.stringify({ behavior: "deny", message: "PROBE-PERMIT-DENY: Filament's permission tool refused this." })) });
    else out({ id: msg.id, error: { code: -32601, message: `no tool ${name}` } });
  } else if (msg.method === "ping") out({ id: msg.id, result: {} });
  else out({ id: msg.id, error: { code: -32601, message: `no method ${msg.method}` } });
}

if (process.env.PROBE_MCP_HTTP === "1") {
  // Streamable HTTP, as Filament's MCP door speaks it to an agent: a request's answer as JSON, a call's as an event
  // stream carrying its progress before its answer; one session, named on the initialize's answer; no stream of the
  // server's own (GET). Its port, once it listens, as the first line of its stdout.
  const server = createServer((req, res) => {
    if (req.method === "DELETE") return res.writeHead(200).end();
    if (req.method !== "POST") return res.writeHead(405).end();
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return res.writeHead(400).end();
      }
      if (msg?.id == null) {
        handle(msg, () => {});
        return res.writeHead(202).end();
      }
      const session = { "mcp-session-id": "probe-session" };
      if (msg.method !== "tools/call") return handle(msg, (m) => res.writeHead(200, { ...session, "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", ...m })));
      res.writeHead(200, { ...session, "content-type": "text/event-stream", "cache-control": "no-cache" });
      let answered = false;
      res.on("close", () => {
        if (answered) return;
        note("closed", { id: msg.id });
        slow.get(String(msg.id))?.();
      });
      handle(msg, (m) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", ...m })}\n\n`);
        if (m.id === msg.id) {
          answered = true;
          res.end();
        }
      });
    });
  });
  server.listen(0, "127.0.0.1", () => process.stdout.write(`PROBE-MCP-HTTP ${/** @type {any} */ (server.address()).port}\n`));
} else
  createInterface({ input: process.stdin }).on("line", (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    handle(msg, send);
  });

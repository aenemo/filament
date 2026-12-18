// @ts-check
// Filament's door served to a coding agent (s6 g-door): the `mcp` tool on Filament's own MCP server, its index every
// tool of the session's chat servers at Filament's MCP door and Filament's own. find and load answer from it, load
// word for word; a call of a tool the agent's program does not hold whole, not read yet, hands its words first; a call
// is judged under the tool's own name — the turn's rules, then the session's switch, which reads a tool its server says
// only reads as reading — and the person's post-tool hooks read its answer. A chat server's tools and calls go through
// the connector (http/mcp-connector.js `tools`, `call`), a fake of it here.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { McpToolServer } from "../src/http/mcp.js";
import { MCP_DOOR } from "../src/core/mcp-door.js";
import { limitsKey, toolLimitsAt } from "../src/core/tool-limits.js";
import { doorBlocks } from "../src/adapters/agents/acp/prompt.js";
import { TurnBridge, WEIGH_REFUSAL } from "../src/adapters/agents/turn-bridge.js";
import { createAgentPermits } from "../src/app/agent-permits.js";
import { readOnlyRefusal } from "../src/app/agent/tools.js";
import { declinedWords } from "../src/core/refusal-words.js";
import { SETTINGS_UNREAD } from "../src/core/redact.js";

const ECHO = { name: "echo", description: "Echo the text back.\n\nIt says nothing else.", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string", format: "email" } } }, annotations: { readOnlyHint: true } };
const WRITE = { name: "write_note", description: "Write a note.", inputSchema: { type: "object", properties: { name: { type: "string" } } } };
const HIDDEN = { name: "hidden", description: "A tool its program was never given. More words here.", inputSchema: { type: "object" } };
/** Claude Code's probed limits, by name: a program Filament knows. */
const CLAUDE = limitsKey(/** @type {any} */ (toolLimitsAt("claude-code", "0.93.0")));

/**
 * A fake of the connector: one chat's server, `files`, which the session's agent holds as `held` says — `listed` by its
 * own name, `whole` its words whole —, and its calls, as they came.
 * @param {{ listed?: string[], whole?: string[] }} [held]
 */
const connectorOf = ({ listed = ["echo", "write_note"], whole = ["echo", "write_note"] } = {}) => {
  /** @type {any[]} */
  const calls = [];
  /** @type {any[]} */
  const asked = [];
  return {
    calls,
    asked,
    tools: async (/** @type {string} */ chat, /** @type {any} */ as, /** @type {readonly string[]} */ names) => (asked.push({ chat, as, names }), chat === "chat-1" && names.includes("files") ? [{ server: "files", tools: [ECHO, WRITE, HIDDEN], listed: new Set(listed), whole: new Set(whole), problem: null }] : []),
    // What must settle before the server is called (the person's card) first, as the door's connector runs it.
    callHanded: async (/** @type {string} */ chat, /** @type {string} */ server, /** @type {string} */ tool, /** @type {any} */ args, /** @type {any} */ o) => {
      await o?.first?.(new AbortController().signal);
      calls.push({ chat, server, tool, args });
      return { answer: { content: [{ type: "text", text: `${tool} ran${args?.text ? `: ${args.text}` : ""}` }] } };
    },
  };
};

/**
 * A session's context at Filament's server: its door to `chat-1`, a turn whose rules and post-tool hooks the test
 * plays, and the session's switch (`permit`).
 * @param {{ door?: any, permit?: (calls: any[], what: string) => Promise<any>, before?: any, after?: any, weighs?: boolean }} [o]
 */
const sessionOf = ({ door = { chat: "chat-1", servers: ["files"], shape: null, split: null }, permit = async () => ({ asked: false }), before = null, after = null, weighs = false } = {}) => {
  /** @type {any[]} */
  const judged = [];
  /** @type {any[]} */
  const ruled = [];
  /** @type {any[]} */
  const hooked = [];
  /** @type {string[]} */
  const claims = [];
  const turn = {
    done: false,
    over: new AbortController(),
    toolsAt: {
      callOf: async (/** @type {string} */ name) => (claims.push(name), name === MCP_DOOR ? { id: "call-7", round: 1 } : null),
      callIsOwn: async (/** @type {string} */ name) => name === MCP_DOOR,
      beforeCall: async (/** @type {any} */ payload) => (ruled.push(payload), before),
      afterCall: async (/** @type {any[]} */ ...a) => (hooked.push(a), after ?? { text: "", withheld: false }),
    },
  };
  const ctx = { conv: null, turn, cwd: "C:/p", upstream: { id: "coder", acp: {} }, native: false, chain: "c1", graph: false, door, ...(weighs ? { weighs: true } : {}), permit: async (/** @type {any[]} */ calls, /** @type {string} */ what) => (judged.push({ calls, what }), permit(calls, what)) };
  return { ctx, judged, ruled, hooked, claims };
};

/** @param {any} ctx @param {any} connectors @param {{ tools?: any, redactOf?: any }} [o] */
const serverOf = (ctx, connectors, { tools = { memoryOn: () => false, list: () => [], has: () => false }, redactOf = null } = {}) => {
  const srv = new McpToolServer({ bridge: /** @type {any} */ ({ contextForMcpToken: () => ctx }), tools: /** @type {any} */ (tools), redactOf });
  srv.connectors = /** @type {any} */ (connectors);
  return srv;
};

/** One JSON-RPC request to the server, its answer read whole. @param {McpToolServer} srv @param {any} msg */
const ask = async (srv, msg) => {
  const out = { body: "" };
  const res = { writeHead() {}, end(/** @type {any} */ b) { out.body += b || ""; } };
  await srv.handle(/** @type {any} */ ({ method: "POST" }), /** @type {any} */ (res), "tok", JSON.stringify({ jsonrpc: "2.0", id: 1, ...msg }));
  return JSON.parse(out.body);
};
/** A call of the door, its answer's words and whether it failed. @param {McpToolServer} srv @param {any} args */
const door = async (srv, args) => {
  const r = (await ask(srv, { method: "tools/call", params: { name: MCP_DOOR, arguments: args } })).result;
  return { text: (r.content || []).map((/** @type {any} */ c) => c.text).join(""), failed: r.isError === true };
};

describe("Filament's door for a coding agent (s6 g-door)", () => {
  // (fails before: yes — no `mcp` tool was on Filament's server: an agent's program reached a chat's tools as it
  // listed them, or not at all)
  test("the door is listed where the session's chat has servers at Filament's door, named in the instructions, and is none where it has none", async () => {
    const { ctx } = sessionOf();
    const srv = serverOf(ctx, connectorOf());
    const listed = (await ask(srv, { method: "tools/list" })).result.tools;
    const d = listed.find((/** @type {any} */ t) => t.name === MCP_DOOR);
    assert.ok(d && d.inputSchema?.properties?.action, "in MCP's shape");
    assert.equal(d._meta?.["anthropic/alwaysLoad"], true, "loaded up front, as the core set is");
    assert.match((await ask(srv, { method: "initialize", params: {} })).result.instructions, / Its `mcp` reaches every tool of this session's MCP servers under its own name/);
    // A program a probe measured, which cuts none of Filament's own here.
    const probed = sessionOf({ door: null }).ctx;
    /** @type {any} */ (probed).shape = CLAUDE;
    const none = serverOf(probed, connectorOf());
    assert.equal((await ask(none, { method: "tools/list" })).result.tools.some((/** @type {any} */ t) => t.name === MCP_DOOR), false);
    assert.equal((await ask(none, { method: "tools/call", params: { name: MCP_DOOR, arguments: { action: "find", query: "echo" } } })).error?.code, -32601, "unknown where it was never listed");
  });

  // (fails before: yes — an agent no probe measured had the door only where its chat had servers: a tool of Filament's
  // its program left out or cut had no other way to its model)
  test("an agent whose program no probe measured has the door with no chat servers, Filament's own tools whole through it", async () => {
    const VISUAL = { name: "show_visual", description: "Draw a picture.\n\nEvery word of it.", inputSchema: { type: "object", properties: { code: { type: "string" } } } };
    const tools = { memoryOn: () => false, list: () => [VISUAL], has: (/** @type {string} */ n) => n === "show_visual", call: async () => ({ text: "drawn" }) };
    const srv = serverOf(sessionOf({ door: null }).ctx, connectorOf(), { tools });
    const names = (await ask(srv, { method: "tools/list" })).result.tools.map((/** @type {any} */ t) => t.name);
    assert.ok(names.includes("show_visual") && names.includes(MCP_DOOR), names.join(", "));
    assert.match((await ask(srv, { method: "initialize", params: {} })).result.instructions, / Its `mcp` reaches every tool of this session's MCP servers under its own name/);
    assert.ok((await door(srv, { action: "load", tools: ["mcp__filament__show_visual"] })).text.includes(VISUAL.description), "its words whole");
    assert.deepEqual(await door(srv, { action: "call", tool: "mcp__filament__show_visual", args: {} }), { text: "drawn", failed: false });
  });

  // (fails before: yes — nothing of Filament's reached a chat server's tools for an agent)
  test("find names the tools by their whole names; load hands each one's words and schema as its server gave them", async () => {
    const { ctx } = sessionOf();
    const srv = serverOf(ctx, connectorOf());
    const found = await door(srv, { action: "find", query: "echo" });
    assert.match(found.text, /- mcp__files__echo \(reads only\): Echo the text back\./);
    const loaded = await door(srv, { action: "load", tools: ["mcp__files__echo"] });
    assert.equal(loaded.text, ["## mcp__files__echo (reads only)", ECHO.description, `Input (JSON Schema): ${JSON.stringify(ECHO.inputSchema)}`, "Call it: mcp with action call, tool mcp__files__echo, args as above."].join("\n"), "word for word, its format among them");
    assert.equal((await door(srv, { action: "load", tools: ["nope"] })).text, "## nope\nNo tool named nope in this session's MCP servers. find searches them.");
  });

  // (fails before: yes — a call of a server's tool through Filament ran nothing, and was judged as Filament's own)
  test("a call is judged as the tool's own — the turn's rules, then the switch reading what only reads — and the person's post-tool hooks read its answer", async () => {
    const s = sessionOf({ after: { text: "a hook's note", withheld: false } });
    const conn = connectorOf();
    const srv = serverOf(s.ctx, conn);
    const ran = await door(srv, { action: "call", tool: "mcp__files__echo", args: { text: "hi" } });
    assert.deepEqual(ran, { text: "echo ran: hia hook's note", failed: false });
    assert.deepEqual(conn.calls, [{ chat: "chat-1", server: "files", tool: "echo", args: { text: "hi" } }], "on the chat's connection, by its own name");
    assert.deepEqual(s.ruled, [{ tool_use_id: "call-7", tool_name: "mcp__files__echo", tool_input: { text: "hi" } }], "by the call it came in");
    assert.deepEqual(s.judged, [{ calls: [{ name: "mcp__files__echo", input: { text: "hi" }, reads: true }], what: "call mcp__files__echo" }]);
    assert.deepEqual(s.hooked, [["call-7", "mcp__files__echo", { text: "hi" }, "echo ran: hi", true]]);
    // By its server and its own name, a tool that writes: judged as one.
    await door(srv, { action: "call", server: "files", tool: "write_note", args: { name: "x" } });
    assert.deepEqual(s.judged[1].calls, [{ name: "mcp__files__write_note", input: { name: "x" }, reads: false }]);
  });

  // (fails before: yes — the same)
  test("a refusal of the turn's rules, of the switch or of a post-tool hook reaches the agent in its own words, the tool not run or its answer withheld", async () => {
    const ruled = sessionOf({ before: { text: "Not run: the pre-tool hook `x` blocked mcp__files__echo — no.", why: "the pre-tool hook x", how: "refused" } });
    const c1 = connectorOf();
    assert.deepEqual(await door(serverOf(ruled.ctx, c1), { action: "call", tool: "mcp__files__echo", args: { text: "hi" } }), { text: "Not run: the pre-tool hook `x` blocked mcp__files__echo — no.", failed: true });
    assert.deepEqual([c1.calls, ruled.judged], [[], []], "nothing judged further, nothing run");
    const words = "Not run: this session is read-only, so mcp__files__write_note is not available. Say precisely what you would call and why instead.";
    const switched = sessionOf({ permit: async () => Promise.reject(Object.assign(new Error("this session's read-only mode refused it"), { code: -32000, words })) });
    const c2 = connectorOf();
    assert.deepEqual(await door(serverOf(switched.ctx, c2), { action: "call", tool: "mcp__files__write_note", args: {} }), { text: words, failed: true });
    assert.deepEqual(c2.calls, []);
    const withheld = sessionOf({ after: { text: "Withheld: the post-tool hook said no.", withheld: true } });
    assert.deepEqual(await door(serverOf(withheld.ctx, connectorOf()), { action: "call", tool: "mcp__files__echo", args: { text: "s3cret" } }), { text: "Withheld: the post-tool hook said no.", failed: true });
  });

  // (fails before: yes — permitCalls threw the switch's reason alone: Read-only's words, and the person's with a no, were lost)
  test("the session's switch refuses a server's tool that writes in Read-only's words, and a no in the person's, beside its reason", async () => {
    const tb = new TurnBridge();
    let mode = "read-only";
    /** @type {any} */
    let answer = { outcome: "answered", answers: { permission: { chosen: ["deny"], words: "not that note" } } };
    const turn = /** @type {any} */ ({ done: false, conv: { cwd: "." }, emit: () => {}, sayer: () => () => {}, permits: createAgentPermits({ rules: [], modeNow: () => /** @type {any} */ (mode), learned: null }) });
    /** @type {any} */ (tb).askPerson = async () => answer;
    const calls = [{ name: "mcp__files__write_note", input: { name: "x" }, reads: false }];
    await assert.rejects(tb.permitCalls(turn, { id: "coder" }, calls, "call mcp__files__write_note"), { code: -32000, message: "this session's read-only mode refused it", words: readOnlyRefusal("mcp__files__write_note") });
    assert.deepEqual(await tb.permitCalls(turn, { id: "coder" }, [{ ...calls[0], name: "mcp__files__echo", reads: true }], "call mcp__files__echo"), { asked: false }, "one its server says only reads, read");
    mode = "edit";
    await assert.rejects(tb.permitCalls(turn, { id: "coder" }, calls, "call mcp__files__write_note"), { message: "the person declined it", words: declinedWords("not that note") });
    answer = { outcome: "answered", answers: { permission: { chosen: ["deny"] } } };
    await assert.rejects(tb.permitCalls(turn, { id: "coder" }, calls, "call mcp__files__write_note"), { message: "the person declined it", words: "Not run: the person declined it." });
  });

  // (fails before: yes — the same)
  test("a call of a tool its agent does not hold whole, not read yet, hands its words instead of running; then it runs. A weighing fork finds and loads, and calls nothing", async () => {
    const s = sessionOf();
    const conn = connectorOf({ listed: ["echo", "write_note"], whole: ["write_note"] });
    const srv = serverOf(s.ctx, conn);
    const first = await door(srv, { action: "call", tool: "mcp__files__echo", args: { text: "hi" } });
    assert.match(first.text, /^Not run yet: you had not read this tool's words in this session\. Here they are; call it again with args as they say\.\n\n## mcp__files__echo \(reads only\)\nEcho the text back\./);
    assert.equal(first.failed, false);
    assert.deepEqual([conn.calls, s.judged], [[], []], "nothing judged, nothing run");
    assert.equal((await door(srv, { action: "call", tool: "mcp__files__echo", args: { text: "hi" } })).text, "echo ran: hi", "read now: it runs");
    // One loaded first runs at its first call.
    await door(srv, { action: "load", tools: ["hidden"], server: "files" });
    assert.equal((await door(srv, { action: "call", tool: "hidden", server: "files" })).text, "hidden ran");
    assert.equal((await door(srv, { action: "call", tool: "write_note", server: "files", args: {} })).text, "write_note ran", "one held whole runs at once");
    const fork = sessionOf({ weighs: true });
    const forked = serverOf(fork.ctx, connectorOf());
    assert.match((await door(forked, { action: "find", server: "files" })).text, /^files's 3 tools:/);
    const called = await door(forked, { action: "call", tool: "write_note", server: "files" });
    assert.equal(called.failed, true);
    assert.deepEqual(fork.judged, []);
  });

  // (fails before: yes — no words said what of a chat's servers an agent's program was not given)
  test("the door's words name each server and the tools its agent was not given, by whole name and first line, as it is served them", async () => {
    const conn = connectorOf();
    const srv = serverOf(sessionOf().ctx, conn);
    const agy = /** @type {any} */ (toolLimitsAt("antigravity-acp", "1.5.15"));
    const words = await srv.doorWords({ chat: "chat-1", servers: ["files"], shape: limitsKey(agy), split: "k9" });
    assert.equal(words, "Filament's `mcp` tool reaches every tool of this session's MCP servers under its own name, mcp__<server>__<tool>: find searches them, load reads what one does and the input it takes, whole, and call runs one, judged as a call of it would be. Load a tool there before you call it where your own list shows its words cut short, or does not hold it.\n- files: 3 tools, 1 of them not among yours, reached here alone:\n  - mcp__files__hidden: A tool its program was never given.");
    assert.deepEqual(conn.asked.at(-1), { chat: "chat-1", as: { limits: agy, door: true, split: "k9" }, names: ["files"] }, "served as the session's agent is, of the servers it was given");
    assert.equal(await srv.doorWords({ chat: "chat-1", servers: [], shape: null, split: null }), null, "none at the door: no words");
    assert.match(doorBlocks(words)[0].text, /^<filament-context kind="mcp">\nFilament's `mcp` tool/);
    assert.deepEqual(doorBlocks(null), []);
  });

  // (fails before: yes — a door call's answer went to the agent's model and the person's hooks as the server gave it,
  // the text the chat hides in it)
  test("a call's answer leaves through the chat's redaction, as its hooks read it; a chat whose settings cannot be read runs nothing", async () => {
    const s = sessionOf();
    /** @type {any[]} */
    const chains = [];
    const redactOf = (/** @type {string} */ chain) => (chains.push(chain), (/** @type {string} */ t) => t.replaceAll("s3cret", "[hidden]"));
    const srv = serverOf(s.ctx, connectorOf(), { redactOf });
    assert.deepEqual(await door(srv, { action: "call", tool: "mcp__files__echo", args: { text: "s3cret" } }), { text: "echo ran: [hidden]", failed: false });
    assert.deepEqual(s.hooked.map((h) => h[3]), ["echo ran: [hidden]"], "the person's hooks read it as the model does");
    assert.deepEqual(chains, ["c1"], "the chat's own");
    const unread = sessionOf();
    const conn = connectorOf();
    const blind = serverOf(unread.ctx, conn, { redactOf: () => { throw new Error("settings unreadable"); } });
    assert.deepEqual(await door(blind, { action: "call", tool: "mcp__files__echo", args: { text: "hi" } }), { text: SETTINGS_UNREAD, failed: true });
    assert.deepEqual([conn.calls, unread.judged], [[], []], "nothing run");
  });

  // (fails before: yes — a door listed for Filament's own words went where they changed: "unknown tool: mcp" to an agent
  // that held it)
  test("a session whose list held the door keeps it, whatever made it its", async () => {
    const { ctx } = sessionOf();
    /** @type {any} */ (ctx).shape = CLAUDE;
    const srv = serverOf(ctx, connectorOf());
    assert.equal((await ask(srv, { method: "tools/list" })).result.tools.some((/** @type {any} */ t) => t.name === MCP_DOOR), true);
    /** @type {any} */ (ctx).door = null;
    const r = await ask(srv, { method: "tools/call", params: { name: MCP_DOOR, arguments: { action: "find", query: "echo" } } });
    assert.equal(r.error, undefined, JSON.stringify(r.error));
    assert.equal(typeof r.result.content[0].text, "string", "answered from what it reaches now");
  });

  // (fails before: yes — a find and a load claimed no call, so a call beside them could take theirs; one of Filament's
  // own tools through the door looked for its call by its own name, waited, and found none)
  test("each door call claims the agent's call it came in; one of Filament's own tools through it finds that call by its own name", async () => {
    const s = sessionOf();
    /** @type {any[]} */
    const found = [];
    const VISUAL = { name: "show_visual", description: "Draw a picture.", inputSchema: { type: "object" } };
    const tools = {
      memoryOn: () => false,
      list: () => [VISUAL],
      has: (/** @type {string} */ n) => n === "show_visual",
      call: async (/** @type {string} */ name, /** @type {any} */ args, /** @type {any} */ tctx) => (found.push([await tctx.callOf(name), await tctx.callIsOwn(name)]), { text: "drawn" }),
    };
    const srv = serverOf(s.ctx, connectorOf(), { tools });
    await door(srv, { action: "find", query: "echo" });
    await door(srv, { action: "load", tools: ["mcp__files__echo"] });
    assert.deepEqual(s.claims, [MCP_DOOR, MCP_DOOR], "a find's and a load's");
    assert.deepEqual(await door(srv, { action: "call", tool: "mcp__filament__show_visual", args: {} }), { text: "drawn", failed: false });
    assert.deepEqual(found, [[{ id: "call-7", round: 1 }, true]], "the door's call, and whose it is by the door's");
    assert.deepEqual(s.claims, [MCP_DOOR, MCP_DOOR, MCP_DOOR], "claimed once, by the door");
  });

  // (fails before: yes — the range read for 0.9.94: a chat its door let go of after its idle clock read every one of its
  // servers' tools as gone, so the chat's card said them gone and held back its agent's own compaction)
  test("what a session reads of its chat's servers: as they serve it while the door holds the chat; not known, not gone, once the door let go of it between turns", async () => {
    const { ctx } = sessionOf();
    const held = { now: true };
    const door = connectorOf();
    // As the door answers: none for a chat it holds no servers of now.
    const srv = serverOf(ctx, { ...door, holds: (/** @type {string} */ chat) => chat === "chat-1" && held.now, tools: async (/** @type {[string, any, readonly string[]]} */ ...a) => (held.now ? door.tools(...a) : []) });
    const read = await srv.readFor("tok");
    assert.deepEqual([Object.keys(read?.read.files || {}), read?.unknown], [["echo", "write_note"], []]);
    held.now = false;
    const swept = await srv.readFor("tok");
    assert.deepEqual([swept?.read.files, swept?.unknown], [undefined, ["files"]]);
  });
});

describe("a fork of a session at an address of its own is answered what its session was as its agent listed it", () => {
  const VISUAL = { name: "show_visual", description: "Draw a picture.", inputSchema: { type: "object" } };
  const GUIDE = { name: "visual_guide", description: "Filament's rules for a picture.", inputSchema: { type: "object" } };
  /**
   * A bridge's two addresses for one session, as acp/bridge.js gives them: the session's own (`sess`), whose answers
   * it keeps as they went out (`opened`), and its fork's (`fork`), weighing, answered what was kept (`asOpened`) — and a
   * second fork's (`bare`) for a session whose answers nothing kept. Filament's own tools as `on` says now.
   * @param {any} ctx
   */
  const addressesOf = (ctx) => {
    /** @type {Map<string, any>} */
    const kept = new Map();
    const on = { guide: true };
    const tools = { memoryOn: () => false, list: () => [VISUAL, ...(on.guide ? [GUIDE] : [])], has: (/** @type {string} */ n) => n === VISUAL.name || n === GUIDE.name, call: async () => ({ text: "read" }) };
    const at = (/** @type {string} */ token) =>
      token === "sess" ? { ...ctx, opened: (/** @type {string} */ part, /** @type {any} */ answer) => void kept.set("sess", { ...kept.get("sess"), [part]: answer }) }
      : token === "fork" ? { ...ctx, weighs: true, asOpened: kept.get("sess") ?? null }
      : token === "bare" ? { ...ctx, weighs: true, asOpened: kept.get("none") ?? null }
      : null;
    const srv = new McpToolServer({ bridge: /** @type {any} */ ({ contextForMcpToken: at }), tools: /** @type {any} */ (tools) });
    srv.connectors = /** @type {any} */ (connectorOf());
    return { srv, on, kept };
  };
  /** One JSON-RPC request at a token's address, its answer read whole. @param {McpToolServer} srv @param {string} token @param {any} msg */
  const askAt = async (srv, token, msg) => {
    const out = { body: "" };
    const res = { writeHead() {}, end(/** @type {any} */ b) { out.body += b || ""; } };
    await srv.handle(/** @type {any} */ ({ method: "POST" }), /** @type {any} */ (res), token, JSON.stringify({ jsonrpc: "2.0", id: 1, ...msg }));
    return JSON.parse(out.body);
  };
  /** @param {McpToolServer} srv @param {string} token */
  const opens = async (srv, token) => ({
    init: (await askAt(srv, token, { method: "initialize", params: { protocolVersion: "2025-06-18" } })).result,
    tools: (await askAt(srv, token, { method: "tools/list" })).result.tools,
  });

  // (fails before: yes — a fork's initialize and tools/list were built from the settings as they stand at the fork, so a
  // tool switched off since the session opened was missing from the fork's list and its words: its prompt was not the
  // session's, and it read none of the session's cache)
  test("a tool switched off between the session's open and the fork: the fork is listed the session's tools and words as it opened", async () => {
    const { srv, on } = addressesOf(sessionOf({ door: null }).ctx);
    const session = await opens(srv, "sess");
    assert.ok(session.tools.some((/** @type {any} */ t) => t.name === GUIDE.name), "the session was listed it");
    on.guide = false;
    assert.equal(srv.heldFor("sess")?.some((t) => t.name === GUIDE.name), false, "as the settings stand now, it is off");
    const fork = await opens(srv, "fork");
    assert.deepEqual(fork.tools, session.tools, "its session's list, word for word");
    assert.deepEqual(fork.init, session.init, "its session's words");
    // In the protocol's version its program asks for.
    assert.equal((await askAt(srv, "fork", { method: "initialize", params: { protocolVersion: "2025-03-26" } })).result.protocolVersion, "2025-03-26");
    // Where nothing was kept of its session, a fork's list is built as the settings stand.
    const bare = await opens(srv, "bare");
    assert.equal(bare.tools.some((/** @type {any} */ t) => t.name === GUIDE.name), false);
    // Its calls are still a weighing fork's: one that changes something is refused before it runs.
    assert.deepEqual((await askAt(srv, "fork", { method: "tools/call", params: { name: VISUAL.name, arguments: {} } })).result, { content: [{ type: "text", text: WEIGH_REFUSAL }], isError: true });
  });

  // (fails before: yes — the door a session's list held stays the session's by its token (`#doors`), and a fork is served
  // at a token of its own: the fork of a session whose door rested on that alone was listed no `mcp`, its words named
  // none, and a call of it was "unknown tool: mcp")
  test("a session whose list held the door, the door's reason gone since: its fork is listed the door, and its calls of it are answered", async () => {
    const { ctx } = sessionOf();
    /** @type {any} */ (ctx).shape = CLAUDE;
    const { srv } = addressesOf(ctx);
    const session = await opens(srv, "sess");
    assert.ok(session.tools.some((/** @type {any} */ t) => t.name === MCP_DOOR), "listed for the chat's servers at Filament's door");
    /** @type {any} */ (ctx).door = null;
    const fork = await opens(srv, "fork");
    assert.deepEqual(fork.tools.map((/** @type {any} */ t) => t.name), session.tools.map((/** @type {any} */ t) => t.name));
    assert.match(fork.init.instructions, / Its `mcp` reaches every tool of this session's MCP servers under its own name/);
    const found = await askAt(srv, "fork", { method: "tools/call", params: { name: MCP_DOOR, arguments: { action: "find", query: "picture" } } });
    assert.equal(found.error, undefined, JSON.stringify(found.error));
    assert.equal(typeof found.result.content[0].text, "string", "answered from what it reaches now");
  });

  // (fails before: yes — nothing of what a session's address answered was kept)
  test("what a session's address answered is kept as it went out, the newest; a fork writing Filament's summary at the session's own address keeps nothing", async () => {
    const { ctx } = sessionOf({ door: null });
    const { srv, on, kept } = addressesOf(ctx);
    await opens(srv, "sess");
    const first = kept.get("sess");
    assert.deepEqual(first.tools.map((/** @type {any} */ t) => t.name), [VISUAL.name, GUIDE.name, MCP_DOOR]);
    on.guide = false;
    /** @type {any} */ (ctx).writing = true;
    await opens(srv, "sess");
    assert.equal(kept.get("sess"), first, "a summary's fork at the session's address is none of the session's answers");
    /** @type {any} */ (ctx).writing = false;
    await opens(srv, "sess");
    assert.deepEqual(kept.get("sess").tools.map((/** @type {any} */ t) => t.name), [VISUAL.name, MCP_DOOR], "the session's agent listed it again: what its prompt holds now");
  });
});

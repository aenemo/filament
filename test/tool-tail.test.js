// @ts-check
// What a coding agent's turn owes the end of Filament's next tool answer to it (tool-tail.js; checkpoint.js
// "tool-answer"): an agent that takes none of Filament's words while it works — Cursor's CLI, Antigravity without its
// hooks, an ACP agent with no way in — hears what comes mid-turn after the chat's own agent's next answer from
// Filament's server, under Filament's head line — never a sub-agent's, nor another chat's —, said once that answer
// reached the agent, kept where none came; a sub-agent's own turn owes its own tail (`tailOf`), which only its calls'
// answers take. The server takes it as the answer goes (http/mcp.js `#tailed`), outside the cut of an answer past what
// the agent's program reads whole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAgentTools } from "../src/app/agent-tools.js";
import { createAgentTurns } from "../src/app/agent-inbox.js";
import { createAgentRun } from "../src/app/agent-run.js";
import { CUT_LINE, REST_LINE, TAIL_HEAD, createToolTails, cutWords, tailOf } from "../src/app/agent/tool-tail.js";
import { McpToolServer } from "../src/http/mcp.js";
import { limitsKey, toolLimitsAt } from "../src/core/tool-limits.js";
import { resultBudget } from "../src/core/result-fit.js";

/** Filament's tools over a chat's tails, its task graph a fake whose answers say what it did. @param {ReturnType<typeof createToolTails>} tails */
const toolsOf = (tails) => createAgentTools({ memory: null, memoryToolsOn: () => false, graphs: () => /** @type {any} */ ({ apply: () => ({ ok: true, text: "Added t1." }) }), turns: createAgentTurns(), subagents: () => null, tails });
/** Owed words under Filament's head line, as an answer's end carries them. @param {string} words */
const tailed = (words) => `${TAIL_HEAD}\n\n${words}`;
/** What the event loop has queued, run. */
const settle = () => new Promise((r) => setImmediate(r));
/**
 * A call of Filament's tool as its server answers it (http/mcp.js `#tailed`): the tool's words, then what its turn owes
 * the end of them, taken as the answer goes — each said once `sent` says the answer reached the agent.
 * @param {any} tools @param {string} name @param {any} args @param {any} ctx @param {Promise<boolean>} [sent]
 */
const answered = async (tools, name, args, ctx, sent = Promise.resolve(true)) => {
  const r = await tools.call(name, args, ctx);
  const tail = await tools.tail(name, ctx, { sent });
  await settle();
  return tail ? `${r.text}\n\n${tail}` : r.text;
};
const AT = { chain: "c1", turn: null, graph: true, report: false, cwd: "/w", upstream: "cli" };
const ADD = { action: "add", goal: "Ship it", tasks: [{ id: "t1" }] };

// (fails before: yes — the nudge map of 11-10, c-via: a reader whose words wait for a step's end heard nothing of what
// came mid-turn; the loop's own rides its next tool result)
test("owed words ride the end of the chat's own agent's next answer, once, under Filament's head line; a sub-agent's answer and another chat's carry none", async () => {
  const tails = createToolTails();
  const tools = toolsOf(tails);
  /** @type {string[]} */
  const marks = [];
  /** @param {string} m */
  const mark = (m) => () => void marks.push(m);
  tails.owe("c1", { text: "[Filament: plan your steps.]", said: mark("said"), dropped: mark("dropped") });
  assert.equal(await answered(tools, "tasks", ADD, { ...AT, chain: "c2" }), "Added t1.", "another chat's");
  assert.equal(await answered(tools, "tasks", ADD, { ...AT, by: { id: "h1", exchange: 0, name: "helper" } }), "Added t1.", "a sub-agent's");
  assert.deepEqual(marks, []);
  assert.equal((await tools.call("tasks", ADD, AT)).text, "Added t1.", "the tool's own answer carries none: its server's end of it does");
  assert.equal(await answered(tools, "tasks", ADD, AT), `Added t1.\n\n${tailed("[Filament: plan your steps.]")}`);
  assert.deepEqual(marks, ["said"]);
  assert.equal(await answered(tools, "tasks", ADD, AT), "Added t1.", "said once");
  // What no answer carried by the turn's end is let go, its owner told.
  tails.owe("c1", { text: "[Filament: memory says.]", said: mark("said"), dropped: mark("dropped") });
  tails.drop("c1");
  assert.deepEqual(marks, ["said", "dropped"]);
  assert.equal(tails.owes("c1"), false);
});

// (fails before: yes — t-agy-host-tail: a sub-agent's turn owed no tail, and every call that named a sub-agent took none)
test("a sub-agent's own turn owes its own tail: only its calls' answers take it — never the chat's agent's, another sub-agent's, or a task's report that names none", async () => {
  const tails = createToolTails();
  const tools = toolsOf(tails);
  /** @param {string} id */
  const by = (id) => ({ by: { id, exchange: 1, name: id } });
  tails.owe(tailOf("c1", "sa_1"), { text: "[Filament: your background command bg_1 ended.]" });
  tails.owe("c1", { text: "[Filament: the chat's own.]" });
  assert.equal(await answered(tools, "tasks", ADD, { ...AT, ...by("sa_2") }), "Added t1.", "another sub-agent's");
  assert.equal(await answered(tools, "tasks", ADD, { ...AT, report: true }), "Added t1.", "a task's report that names no sub-agent");
  assert.equal(await answered(tools, "tasks", ADD, { ...AT, ...by("sa_1") }), `Added t1.\n\n${tailed("[Filament: your background command bg_1 ended.]")}`, "its own");
  assert.equal(await answered(tools, "tasks", ADD, { ...AT, ...by("sa_1") }), "Added t1.", "once");
  assert.equal(await answered(tools, "tasks", ADD, AT), `Added t1.\n\n${tailed("[Filament: the chat's own.]")}`, "the chat's agent's own, untouched by the sub-agent's call");
  assert.equal(tailOf("c1"), "c1", "the chat's agent's tail is the chat's");
});

// (fails before: yes — the review of bcc37fbb7, sa_ea3782cd: owed words were fixed as they were owed, so an unplanned
// line rode the answer to the very call that planned; and a call given up took them, its answer reaching nobody)
test("owed words judged as the answer goes: what came to nothing is dropped, never said; a call given up takes none", async () => {
  const tails = createToolTails();
  const tools = toolsOf(tails);
  /** @type {string[]} */
  const marks = [];
  /** @param {string} m */
  const mark = (m) => () => void marks.push(m);
  let planned = false;
  tails.owe("c1", { text: () => (planned ? "" : "[Filament: plan your steps.]"), said: mark("said"), dropped: mark("dropped") });
  const given = new AbortController();
  given.abort();
  assert.equal(await answered(tools, "tasks", ADD, { ...AT, signal: given.signal }), "Added t1.", "a call given up");
  assert.deepEqual(marks, []);
  planned = true;
  assert.equal(await answered(tools, "tasks", ADD, AT), "Added t1.", "judged as it goes: planned since");
  assert.deepEqual(marks, ["dropped"]);
  assert.equal(tails.owes("c1"), false);
});

// (fails before: yes — the review of 11-11: the agent's own sub-agent — Cursor's task, Claude Code's Task — calls
// Filament over its agent's session, so its call stood where the agent's does, took the owed words, and the turn marked
// them said where the agent never heard them)
test("the agent's own sub-agent's call carries none: the run says whose call it came in, and the agent's own next one takes them", async () => {
  const tails = createToolTails();
  const tools = toolsOf(tails);
  const run = createAgentRun({ publish: () => {}, sink: { breakBlock: () => 0 } });
  const at = { ...AT, callIsOwn: (/** @type {string} */ name) => run.callIsOwn(name) };
  /** @type {string[]} */
  const marks = [];
  tails.owe("c1", { text: "[Filament: plan your steps.]", said: () => void marks.push("said"), dropped: () => void marks.push("dropped") });
  // The agent's sub-agent at work, as Cursor nests its calls under its task's.
  run.take({ type: "tool", id: "a1", toolName: "task", title: "Explore the repo", kind: "think", status: "pending", rawInput: { _toolName: "task", description: "Explore the repo", prompt: "Look" } });
  run.take({ type: "tool", id: "a1", status: "in_progress" });
  run.take({ type: "tool", id: "s1", toolName: "mcp__filament__tasks", title: "tasks", kind: "other", status: "pending", parentToolCallId: "a1", rawInput: ADD });
  assert.equal(await answered(tools, "tasks", ADD, at), "Added t1.", "the sub-agent's");
  // Its call over MCP before its word of it: the run waits to see whose it is.
  const early = answered(tools, "tasks", ADD, at);
  await settle();
  run.take({ type: "tool", id: "s2", toolName: "mcp__filament__tasks", title: "tasks", kind: "other", status: "pending", parentToolCallId: "a1", rawInput: ADD });
  assert.equal(await early, "Added t1.", "the sub-agent's, said after its call came");
  assert.deepEqual(marks, []);
  for (const id of ["s1", "s2"]) run.take({ type: "tool", id, status: "completed", parentToolCallId: "a1" });
  run.take({ type: "tool", id: "a1", status: "completed", content: [{ type: "content", content: { type: "text", text: "All good." } }] });
  run.take({ type: "tool", id: "m1", toolName: "mcp__filament__tasks", title: "tasks", kind: "other", status: "pending", rawInput: ADD });
  assert.equal(await answered(tools, "tasks", ADD, at), `Added t1.\n\n${tailed("[Filament: plan your steps.]")}`, "the agent's own");
  assert.deepEqual(marks, ["said"]);
  await run.close({ status: "done" });
});

/**
 * Filament's server for one session of chat `c1`, its tools over `tails` — and, where `shape` names an agent's limits,
 * its answers kept whole in a store whose pointers count up, fitted to what the agent's program reads whole. `slow`: a
 * tool of its own whose answer waits for its gate.
 * @param {ReturnType<typeof createToolTails>} tails @param {{ shape?: string | null }} [o]
 */
const serverOf = (tails, { shape = null } = {}) => {
  const tools = toolsOf(tails);
  /** @type {() => void} */
  let open = () => {};
  const gate = new Promise((r) => (open = () => r(undefined)));
  const ctx = { conv: null, turn: null, cwd: "/w", upstream: { id: "cli", acp: {} }, native: false, chain: "c1", graph: true, shape, ...(shape ? { results: "chain:c1" } : {}) };
  const port = {
    ...tools,
    has: (/** @type {string} */ n) => n === "slow" || n === "long" || tools.has(n),
    call: async (/** @type {string} */ n, /** @type {any} */ a, /** @type {any} */ c) => (n === "slow" ? (await gate, { text: "slow done" }) : n === "long" ? { text: `${"a line of a long answer\n".repeat(2000)}the end` } : tools.call(n, a, c)),
  };
  const srv = new McpToolServer({ bridge: /** @type {any} */ ({ contextForMcpToken: () => ctx }), tools: /** @type {any} */ (port) });
  let n = 0;
  srv.results = /** @type {any} */ ({ put: async () => `ref${++n}`, get: () => null, putFile: async () => "", sweep: async () => {}, close: () => {} });
  return { srv, open };
};
/**
 * One request to the server as the agent's client sends it; `hangUp` lets go of it as a client that went away does.
 * @param {McpToolServer} srv @param {any} msg
 */
const posted = (srv, msg) => {
  const out = { body: "" };
  /** @type {() => void} */
  let closed = () => {};
  const res = {
    writableEnded: false,
    on: (/** @type {string} */ ev, /** @type {() => void} */ fn) => void (ev === "close" && (closed = fn)),
    writeHead() {},
    end(/** @type {any} */ b) {
      this.writableEnded = true;
      out.body += b || "";
    },
  };
  const done = srv.handle(/** @type {any} */ ({ method: "POST", headers: {} }), /** @type {any} */ (res), "tok", JSON.stringify(msg)).then(() => (out.body ? JSON.parse(out.body) : null));
  return { done, hangUp: () => closed() };
};
/** A tools/call request. @param {number} id @param {string} name @param {any} [args] */
const callOf = (id, name, args = {}) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
/** An answer's words. @param {any} r */
const textOf = (r) => (r?.result?.content || []).map((/** @type {any} */ c) => c.text).join("");

// (fails before: yes — the tail's map, sa_3edb153b: the words were marked said as the tool's answer took them, before
// the server wrote it — an answer the agent let go of among them — so what it never read was never said again)
test("owed words are said once their answer was written to the agent, and dropped where it let go of the call first", async () => {
  const tails = createToolTails();
  const { srv, open } = serverOf(tails);
  /** @type {string[]} */
  const marks = [];
  let taken = false;
  tails.owe("c1", { text: () => ((taken = true), "[Filament: your build ended.]"), said: () => void marks.push("said"), dropped: () => void marks.push("dropped") });
  // Two calls in one request: the first's answer takes the words, and the agent lets go before both are written.
  const lost = posted(srv, [callOf(1, "tasks", ADD), callOf(2, "slow")]);
  while (!taken) await settle();
  lost.hangUp();
  open();
  await lost.done;
  await settle();
  assert.deepEqual(marks, ["dropped"], "never said: no answer reached the agent");
  tails.owe("c1", { text: "[Filament: your build ended.]", said: () => void marks.push("said"), dropped: () => void marks.push("dropped") });
  const r = await posted(srv, callOf(3, "tasks", ADD)).done;
  await settle();
  assert.equal(textOf(r), `Added t1.\n\n${tailed("[Filament: your build ended.]")}`);
  assert.deepEqual(marks, ["dropped", "said"]);
});

// (fails before: yes — the tail's map, sa_3edb153b: the words were added to the tool's answer before it was fitted to
// what the agent's program reads whole, so an answer past that went as its head and a pointer, the words behind it)
test("an answer past what the agent's program reads whole goes as its head and a pointer, the owed words whole after them, all within its budget", async () => {
  const tails = createToolTails();
  const shape = limitsKey(/** @type {any} */ (toolLimitsAt("antigravity-acp", "1.5.15")));
  const budget = /** @type {number} */ (resultBudget(/** @type {any} */ (toolLimitsAt("antigravity-acp", "1.5.15"))));
  assert.ok(budget > 0);
  const { srv } = serverOf(tails, { shape });
  tails.owe("c1", { text: "[Filament: a file you read changed since.]" });
  const words = textOf(await posted(srv, callOf(1, "long")).done);
  assert.ok(words.endsWith(`\n\n${tailed("[Filament: a file you read changed since.]")}`), words.slice(-400));
  assert.match(words, /r:ref1/, "the head, and the pointer to the whole");
  assert.ok(Buffer.byteLength(words) <= budget, `${Buffer.byteLength(words)} bytes, ${budget} at most`);
  assert.equal(words.split("a file you read changed since").length, 2, "once");
});

test("owed words past the room an answer leaves them go as their head, the rest ahead of what waits for the next answer — never where this one did not reach the agent", async () => {
  const tails = createToolTails();
  const tools = toolsOf(tails);
  const tail = /** @type {NonNullable<typeof tools.tail>} */ (tools.tail);
  const long = Array.from({ length: 40 }, (_, i) => `[Filament: line ${i} of a long report.]`).join("\n\n");
  tails.owe("c1", { text: long });
  tails.owe("c1", { text: "[Filament: later words.]" });
  const room = 600;
  const first = await tail("tasks", AT, { sent: Promise.resolve(true), room });
  assert.ok(Buffer.byteLength(first) <= room, `${Buffer.byteLength(first)} bytes`);
  assert.ok(first.startsWith(`${TAIL_HEAD}\n\n`) && first.endsWith(CUT_LINE), first);
  await settle();
  const rest = await tail("tasks", AT, { sent: Promise.resolve(true) });
  assert.ok(rest.startsWith(`${TAIL_HEAD}\n\n${REST_LINE}`), rest.slice(0, 200));
  assert.ok(rest.endsWith("[Filament: later words.]"), "what was owed already comes after the rest");
  // Where the answer that carried the head never reached the agent, its rest goes no further.
  tails.owe("c1", { text: long });
  await tail("tasks", AT, { sent: Promise.resolve(false), room });
  await settle();
  assert.equal(await tail("tasks", AT, { sent: Promise.resolve(true) }), "", "the rest of words never read");
});

// (fails before: yes — the review of s4r-tail, sa_460e05f5: words cut to an answer's room were all said once its head
// reached the agent, so a report whose rest the turn's end let go was taken for heard; and an answer at once beside the
// head's carried the rest of a head that had not reached the agent)
test("words cut to an answer's room are each said once the whole of them went: the rest waits for the head's answer, and goes no further where the turn ends first", async () => {
  const tails = createToolTails();
  /** @type {string[]} */
  const marks = [];
  /** @param {string} name @param {string} text */
  const owe = (name, text) => tails.owe("c1", { text, said: () => void marks.push(`${name} said`), dropped: () => void marks.push(`${name} dropped`) });
  owe("short", "[Filament: a short line.]");
  owe("long", Array.from({ length: 40 }, (_, i) => `[Filament: line ${i} of a long report.]`).join("\n\n"));
  /** @type {(ok: boolean) => void} */
  let reached = () => {};
  const head = tails.take("c1", new Promise((r) => (reached = r)), 600).text;
  assert.ok(head.startsWith("[Filament: a short line.]\n\n[Filament: line 0") && head.endsWith(CUT_LINE), head);
  assert.equal(tails.take("c1", Promise.resolve(true), 600).text, "", "an answer beside it carries none of the rest before the head reached the agent");
  reached(true);
  await settle();
  assert.deepEqual(marks, ["short said"], "the long one only once all of it went");
  tails.drop("c1");
  assert.deepEqual(marks, ["short said", "long dropped"], "its rest let go with the turn");
  // Where the head never reached the agent, the rest goes no further, and what the cut left any of behind is dropped.
  owe("again", Array.from({ length: 40 }, (_, i) => `[Filament: line ${i} again.]`).join("\n\n"));
  tails.take("c1", Promise.resolve(false), 600);
  await settle();
  assert.deepEqual(marks.slice(2), ["again dropped"]);
  assert.equal(tails.owes("c1"), false);
  // Where it did, the rest goes whole with the next answer, and says it.
  owe("whole", Array.from({ length: 40 }, (_, i) => `[Filament: line ${i} whole.]`).join("\n\n"));
  tails.take("c1", Promise.resolve(true), 600);
  await settle();
  const rest = tails.take("c1", Promise.resolve(true)).text;
  await settle();
  assert.ok(rest.startsWith(REST_LINE) && rest.endsWith("[Filament: line 39 whole.]"), rest.slice(0, 200));
  assert.deepEqual(marks.slice(3), ["whole said"]);
});

/** Numbered blocks of `n` lines each, `blocks` of them, with a character outside the BMP in each line. @param {number} blocks @param {number} n */
const blocksOf = (blocks, n) =>
  Array.from({ length: blocks }, (_, b) => Array.from({ length: n }, (_, l) => `B${b}-L${l} — a line of Filament's words 🧵 ${"w".repeat(40)}`).join("\n")).join("\n\n");
/** The words of cut pieces, the cut's own lines taken out. @param {string[]} pieces */
const wordsOf = (pieces) =>
  pieces
    .join("\n")
    .split("\n")
    .filter((l) => l.trim() && l !== CUT_LINE && l !== REST_LINE);

// (fails before: yes — t-hook-cap: Claude Code shows past 10,000 characters of a hook's words only their first 2 KB,
// and Codex past about 10,000 bytes only their head and tail, the rest in files a fenced chat may not read)
test("words cut to one answer's room: each piece fits, cut where a block ends, the rest under its line; every word once", () => {
  const text = blocksOf(12, 20);
  const size = (/** @type {string} */ s) => Buffer.byteLength(s, "utf8");
  /** The pieces' words. @param {ReturnType<typeof cutWords>} cut */
  const wordsCut = (cut) => ({ now: cut.now.text, rest: cut.rest.text });
  assert.deepEqual(wordsCut(cutWords("short words", 9000)), { now: "short words", rest: "" }, "words that fit go whole");
  assert.deepEqual(wordsCut(cutWords(text, null)), { now: text, rest: "" }, "no room said: whole");
  /** @type {string[]} */
  const pieces = [];
  let left = text;
  while (left) {
    const { now, rest } = wordsCut(cutWords(left, 9000));
    assert.ok(size(now) <= 9000, `a piece of ${size(now)} bytes`);
    pieces.push(now);
    if (rest) {
      assert.ok(now.endsWith(`\n\n${CUT_LINE}`), "says the rest comes next");
      assert.ok(rest.startsWith(`${REST_LINE}\n\n`), "the rest says where it is from");
      // Cut where a block ends: the piece's last line is a block's last.
      assert.match(now.split("\n").at(-3) || "", /-L19 /);
    }
    left = rest;
  }
  assert.ok(pieces.length > 2, `${pieces.length} pieces`);
  assert.deepEqual(wordsOf(pieces), wordsOf([text]), "every line once, in order");
  // One long line with no block or line end in reach: cut where the room ends, never inside a character.
  const line = "🧵".repeat(5000);
  const { now, rest } = wordsCut(cutWords(line, 9000));
  assert.ok(size(now) <= 9000);
  assert.equal(now.replace(`\n\n${CUT_LINE}`, "") + rest.replace(`${REST_LINE}\n\n`, ""), line);
  assert.ok(!/�/.test(Buffer.from(now, "utf8").toString("utf8")));
});

test("the rest of words an answer carried part of goes ahead of what was owed already", () => {
  const tails = createToolTails();
  tails.owe("c1", { text: "later words" });
  tails.owe("c1", { text: "the rest" }, true);
  assert.equal(tails.take("c1").text, "the rest\n\nlater words");
});

// (fails before: yes — owed words waiting on a hook or tail could not be taken back atomically when the agent went
// idle on a backgrounded call, leaving a risk of either stalling forever or double-delivering)
test("cancel takes back one waiting entry without firing said or dropped, and returns false once take or drop took it", () => {
  const tails = createToolTails();
  /** @type {string[]} */
  const marks = [];
  /** @param {string} m */
  const mark = (m) => () => void marks.push(m);
  const first = { text: "first", said: mark("said1"), dropped: mark("drop1") };
  const second = { text: "second", said: mark("said2"), dropped: mark("drop2") };
  tails.owe("c1", first);
  tails.owe("c1", second);
  assert.equal(tails.cancel("c1", first), true, "still queued: removed atomically");
  assert.equal(tails.cancel("c1", first), false, "already removed: false");
  assert.deepEqual(marks, [], "neither said nor dropped fired on cancel");
  assert.equal(tails.owes("c1"), true, "other waiting entries remain");
  assert.equal(tails.take("c1").text, "second");
  assert.deepEqual(marks, ["said2"]);
  assert.equal(tails.cancel("c1", second), false, "already taken: false");
  const third = { text: "third", dropped: mark("drop3") };
  tails.owe("c1", third);
  assert.equal(tails.cancel("c1", third), true);
  assert.equal(tails.owes("c1"), false, "chain cleaned up when last entry cancelled");
  tails.drop("c1");
  assert.deepEqual(marks, ["said2"], "cancelled entry never dropped later");
  // Once take() cut an entry into a head + rest piece, cancelling the original entry returns false.
  const long = { text: "a line of text\n".repeat(120), said: mark("saidLong") };
  tails.owe("c1", long);
  const head = tails.take("c1", null, 300).text;
  assert.ok(head.includes(CUT_LINE), "cut into head + rest");
  assert.equal(tails.cancel("c1", long), false, "already taken into a cut piece: cannot cancel original entry");
  assert.ok(tails.take("c1").text.includes(REST_LINE));
  assert.deepEqual(marks, ["said2", "saidLong"]);
});

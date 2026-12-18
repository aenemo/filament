// @ts-check
// A coding agent whose program calls its servers' tools asking nobody (Cursor's SDK) has each call of one judged at
// Filament's MCP door by the chat's switch, on the chat's turn at work (s6 g-others): its address says so
// (turn-bridge.js `withJudged`), the door chat holds what judges (http/mcp-connector.js `DoorChat.judge`, turn-bridge.js
// `permitOn`), and an address that says so is refused where nothing judges. An agent that asks for its calls itself is
// judged as it asks, not here.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createConnectorDoor } from "../src/http/mcp-connector.js";
import { refusedOf } from "../src/http/handed-calls.js";
import { connectMcp } from "../src/adapters/tools/mcp-client.js";
import { CONNECTOR_PATH, TurnBridge, withJudged } from "../src/adapters/agents/turn-bridge.js";
import { createAgentPermits } from "../src/app/agent-permits.js";
import { removeDirs } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

/** The stand-in server: `write_note` writes <name>.txt in its folder, `echo` reads only; its resources, a note and a picture. */
const SERVER = { name: "stand", command: NODE, args: [fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url)), "--resources"] };

/**
 * The door behind an HTTP server of its own, giving the chat "chat-j" the stand-in server, its calls judged by `bridge`
 * on the chat's turn at work where `judged` (as the turn of an agent that asks nobody gives it); `connect` reaches it
 * at its address as the agent was given it, said `judged` or not; `off`, the words refusing a server its turn goes
 * without (an orchestrator that goes without MCP). Closed with the test.
 * @param {import("node:test").TestContext} t @param {TurnBridge} bridge
 * @param {{ judged?: boolean, off?: ((server: string) => string | null) | null }} [o]
 */
async function hosted(t, bridge, { judged = true, off = null } = {}) {
  const door = createConnectorDoor({});
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const p = new URL(String(req.url), "http://door").pathname;
    if (!p.startsWith(CONNECTOR_PATH)) return void res.writeHead(404).end();
    await door.handle(req, res, p.slice(CONNECTOR_PATH.length), body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
  const folder = mkdtempSync(join(tmpdir(), "filament-door-judge-"));
  t.after(async () => {
    await door.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(() => r(undefined)));
    await removeDirs(folder);
  });
  const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  const judge = (/** @type {any} */ calls, /** @type {string} */ what, /** @type {any} */ o) => bridge.permitOn("chat-j", { id: "cursor-sdk", name: "Cursor" }, calls, what, o);
  /**
   * The chat's turn gives its servers again, its agent one that asks nobody (`asksNobody`) or one that asks for its own.
   * @param {boolean} asksNobody @param {((server: string) => string | null) | null} [goesWithout]
   */
  const give = async (asksNobody, goesWithout = off) => (await door.set(base, "chat-j", [SERVER], { cwd: folder, judge: asksNobody ? judge : null, off: goesWithout }))[0];
  const given = await give(judged);
  /** The agent's connection, at its address as given, said `judged` where `marked`. @param {boolean} marked */
  const connect = async (marked) => {
    const conn = await connectMcp({ name: given.name, url: marked ? withJudged(given.url) : given.url, type: "http" }, { timeoutMs: 20_000 });
    t.after(() => conn.close());
    return conn;
  };
  return { conn: await connect(judged), connect, give, folder, door };
}

/**
 * The chat's turn at work on `bridge`, its switch in `mode` (none: a client's chat, with no switch of Filament's), the
 * person's answer to a card `answer` gives.
 * @param {TurnBridge} bridge @param {string | null} mode @param {(form: any) => any} [answer]
 */
const turnOn = (bridge, mode, answer) => {
  const turn = /** @type {any} */ ({ done: false, conv: { cwd: "." }, emit: () => {}, sayer: () => () => {}, toolsAt: { door: "chat-j" }, permits: mode ? createAgentPermits({ rules: [], modeNow: () => /** @type {any} */ (mode), learned: null }) : null });
  bridge.live.add(turn);
  /** @type {any[]} */
  const asked = [];
  /** @type {any} */ (bridge).askPerson = async (/** @type {any} */ _turn, /** @type {any} */ form) => (asked.push(form), answer ? answer(form) : { outcome: "cancelled" });
  return { turn, asked };
};

/** An answer's words. @param {any} r */
const wordsOf = (r) => (r?.content || []).map((/** @type {any} */ c) => c.text).join("");

describe("a call at Filament's door of an agent that asks nobody (s6 g-others)", () => {
  // (fails before: yes — Cursor's SDK called the person's servers' tools unjudged: in Auto every call ran, and a chat
  // stricter than Auto was given none of its servers)
  test("Read only: a call that writes is refused in Read only's own words, the server never called; one that reads runs", async (t) => {
    const bridge = new TurnBridge();
    turnOn(bridge, "read-only");
    const { conn, folder } = await hosted(t, bridge);
    const refused = await conn.call("write_note", { name: "no", text: "x" }, { raw: true });
    assert.equal(/** @type {any} */ (refused).isError, true);
    assert.equal(wordsOf(refused), "Not run: this session is read-only, so mcp__stand__write_note is not available. Say precisely what you would call and why instead.");
    assert.equal(existsSync(join(folder, "no.txt")), false, "the server never called");
    assert.match(wordsOf(await conn.call("echo", { text: "hi" }, { raw: true })), /hi/, "a tool that reads only runs");
  });

  test("where the switch asks, the person's card waits within the call: their yes runs it, their no answers in their words", async (t) => {
    const bridge = new TurnBridge();
    let yes = true;
    const { asked } = turnOn(bridge, "edit", () => ({ outcome: "answered", answers: { permission: yes ? { chosen: ["allow"] } : { chosen: ["deny"], words: "not that folder" } } }));
    const { conn, folder } = await hosted(t, bridge);
    assert.doesNotMatch(wordsOf(await conn.call("write_note", { name: "allowed", text: "x" }, { raw: true })), /Not run/);
    assert.ok(existsSync(join(folder, "allowed.txt")), "run on the person's yes");
    assert.equal(asked.length, 1, "one card, for the call");
    yes = false;
    const no = await conn.call("write_note", { name: "denied", text: "x" }, { raw: true });
    assert.equal(/** @type {any} */ (no).isError, true);
    assert.match(wordsOf(no), /not that folder/);
    assert.equal(existsSync(join(folder, "denied.txt")), false);
  });

  test("with no turn of the chat at work nothing stands for the person, and the call is refused; a client's chat, with no switch of Filament's, runs it", async (t) => {
    const bridge = new TurnBridge();
    const { conn, folder } = await hosted(t, bridge);
    const none = await conn.call("write_note", { name: "unjudged", text: "x" }, { raw: true });
    assert.equal(/** @type {any} */ (none).isError, true);
    assert.match(wordsOf(none), /^Not run: no turn of the harness chat runs to judge it/);
    assert.equal(existsSync(join(folder, "unjudged.txt")), false);
    turnOn(bridge, null);
    assert.doesNotMatch(wordsOf(await conn.call("write_note", { name: "client", text: "x" }, { raw: true })), /Not run/);
    assert.ok(existsSync(join(folder, "client.txt")));
  });

  // (fails before: yes — the review of 12-01: the chat's newest turn, on an agent that asks for its own calls, cleared
  // what judged, and a Cursor run that went on past its turn then called at its address unjudged)
  test("an address given an agent that asks nobody is refused once the chat's newest turn left nothing to judge it", async (t) => {
    const bridge = new TurnBridge();
    turnOn(bridge, "auto");
    const { conn, give, folder } = await hosted(t, bridge);
    assert.doesNotMatch(wordsOf(await conn.call("write_note", { name: "judged", text: "x" }, { raw: true })), /Not run/, "Auto runs it, judged");
    await give(false);
    const after = await conn.call("write_note", { name: "late", text: "x" }, { raw: true });
    assert.equal(/** @type {any} */ (after).isError, true);
    assert.equal(wordsOf(after), "Not run: nothing stands to judge mcp__stand__write_note for this chat now (its newest turn runs on an agent that asks for its own calls), so Filament did not run it.");
    assert.equal(existsSync(join(folder, "late.txt")), false);
  });

  test("an agent that asks for its calls itself is not judged again at the door, whatever judges the chat's other agent's", async (t) => {
    const bridge = new TurnBridge();
    turnOn(bridge, "read-only");
    const { connect, folder } = await hosted(t, bridge);
    const own = await connect(false);
    assert.doesNotMatch(wordsOf(await own.call("write_note", { name: "asked", text: "x" }, { raw: true })), /Not run/);
    assert.ok(existsSync(join(folder, "asked.txt")), "its own ask judged it, as its bridge answers that ask");
    assert.equal(new TurnBridge().judgesAtDoor, false);
  });
});

describe("a call at Filament's door of a server the chat's orchestrator goes without", () => {
  // (fails before: yes — the review of p8: an orchestrator whose card switched MCP off kept its coding agent's calls of
  // the chat's servers running, directly and through Filament's own mcp tool; only the loop refused them)
  test("each call is refused in its words, directly and through Filament's own door, the server never called and its tools still listed; the next turn without it runs it", async (t) => {
    const bridge = new TurnBridge();
    const words = "Not run: No MCP goes without this tool; the developer switched it off on its card. Carry on without it.";
    const { conn, give, folder, door } = await hosted(t, bridge, { judged: false, off: (server) => (server === "stand" ? words : null) });
    const refused = await conn.call("write_note", { name: "off", text: "x" }, { raw: true });
    assert.equal(/** @type {any} */ (refused).isError, true);
    assert.equal(wordsOf(refused), words);
    await assert.rejects(door.callHanded("chat-j", "stand", "write_note", { name: "off", text: "x" }), (e) => refusedOf(e) === words, "through Filament's own mcp tool too");
    assert.equal(existsSync(join(folder, "off.txt")), false, "the server never called");
    assert.ok((await /** @type {NonNullable<typeof conn.relist>} */ (conn.relist)()).some((/** @type {any} */ x) => x.raw?.name === "write_note"), "its tools listed as they were: the agent's session and cache stay");
    // (fails before: yes — the review of the p8/p9 fixes: a resource read, a prompt and a completion went to the server as
    // asked; its lists, which the agent's session opened with, still come)
    const request = /** @type {NonNullable<typeof conn.request>} */ (conn.request);
    await assert.rejects(request("resources/read", { uri: "note://readme" }), (/** @type {any} */ e) => String(e?.message).includes(words), "nothing of it read");
    assert.equal((await request("resources/list", {})).resources.length, 2, "its list comes");
    await give(false, null);
    assert.doesNotMatch(wordsOf(await conn.call("write_note", { name: "on", text: "x" }, { raw: true })), /Not run/);
    assert.ok(existsSync(join(folder, "on.txt")));
  });
});

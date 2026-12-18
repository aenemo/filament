// @ts-check
// A long call outlives each coding agent's own clock on it (s6 g-time): the clock as each agent's probe measured it
// (core/call-clock.js), Filament's progress where progress holds that clock off, and a call handed back where nothing
// does, running on for the agent to wait on through Filament's door (http/mcp-connector.js, http/mcp.js).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BEAT_MS, UNMEASURED_PATIENCE_MS, UNWATCHED_SILENT_MS, callClock, createProgress, handBackAfter, handedBackWords, stillRunningWords, unwatchedClock } from "../src/core/call-clock.js";
import { toolLimitsAt } from "../src/core/tool-limits.js";
import { createConnectorDoor } from "../src/http/mcp-connector.js";
import { createHandedCalls } from "../src/http/handed-calls.js";
import { McpToolServer } from "../src/http/mcp.js";
import { MCP_DOOR } from "../src/core/mcp-door.js";
import { connectMcp } from "../src/adapters/tools/mcp-client.js";
import { CONNECTOR_PATH, TurnBridge, withShape } from "../src/adapters/agents/turn-bridge.js";
import { createAgentPermits } from "../src/app/agent-permits.js";
import { removeDirs } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const CLAUDE = toolLimitsAt("claude-code", "0.93.0");
const CODEX = toolLimitsAt("codex", "0.163.0");
const AGY = toolLimitsAt("antigravity-acp", "1.5.15");
/** The stand-in server, whose `slow` answers after `ms`. */
const SERVER = { name: "stand", command: NODE, args: [fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url))] };

describe("each agent's clock on a call (s6 g-time)", () => {
  test("progress holds Claude Code's off; Codex's is the entry's where Filament set one; Antigravity's comes whatever is said; an agent no probe measured keeps today's", () => {
    assert.deepEqual(callClock(CLAUDE), { beatMs: BEAT_MS, patienceMs: Infinity, handBackMs: null }, "a beat every 15 s: never handed back");
    assert.deepEqual(callClock(CLAUDE, { beats: false }), { beatMs: null, patienceMs: 60_000, handBackMs: 50_000 }, "a call that cannot say progress meets its 60 s");
    assert.deepEqual(callClock(CODEX, { liftedMs: 86_405_000 }), { beatMs: null, patienceMs: 86_405_000, handBackMs: 86_405_000 - 4_320_250 }, "a day, as its entry says");
    assert.deepEqual(callClock(CODEX), { beatMs: null, patienceMs: 300_000, handBackMs: 285_000 }, "300 s where no entry said otherwise");
    assert.deepEqual(callClock(AGY), { beatMs: null, patienceMs: 180_000, handBackMs: 170_000 }, "180 s, progress or not");
    assert.deepEqual(callClock(AGY, { liftedMs: 86_405_000 }), callClock(AGY), "an entry its probe never saw lift it lifts nothing");
    assert.deepEqual(callClock(null), { beatMs: BEAT_MS, patienceMs: UNMEASURED_PATIENCE_MS, handBackMs: UNMEASURED_PATIENCE_MS - 10_000 });
  });

  test("a call's progress rises, the server's and Filament's beats between; the words name the wait", () => {
    const p = createProgress();
    const seen = [p.said({ progress: 5, total: 10 }).progress, p.beat(15_000).progress, p.said({ progress: 5 }).progress, p.said({ progress: 9 }).progress, p.beat(30_000).progress];
    for (let i = 1; i < seen.length; i++) assert.ok(seen[i] > seen[i - 1], `rising: ${seen.join(", ")}`);
    assert.equal(seen[3], 9, "the server's own value where it rises");
    assert.equal(p.beat(125_000).message, "still running (125 s)");
    assert.equal(handedBackWords("stand", "slow", "0a1b2c3d", 170_400), '[Filament: stand\'s slow is still running after 2 min 50 s, longer than your program lets one call run. It runs on, and Filament keeps its answer for you: mcp({ action: "wait", call: "c:0a1b2c3d" }) waits for it.]');
    assert.match(stillRunningWords("stand", "slow", "0a1b2c3d", 4_000), /still running, 4 s so far\. mcp\(\{ action: "wait", call: "c:0a1b2c3d" \}\) waits on\.\]$/);
  });

  test("a hand-back counts from the agent's request; none comes where the agent's clock never does", () => {
    assert.equal(handBackAfter(170_000), 170_000);
    assert.equal(handBackAfter(170_000, { spentMs: 20_000 }), 150_000, "a server's start counts against the agent's clock");
    assert.equal(handBackAfter(170_000, { spentMs: 200_000 }), 1, "past it: at once");
    assert.equal(handBackAfter(null), null);
    assert.equal(handBackAfter(Infinity), null);
  });

  // (fails before: yes — t-unattended-deadline: a call had no clock but the person's, whoever began its turn)
  test("a turn nobody watches keeps a clock on a call that has none; the person's own turn keeps none", () => {
    assert.equal(unwatchedClock({}), null, "the person's message");
    assert.equal(unwatchedClock({ by: "person" }), null);
    const routine = unwatchedClock({ by: "routine" });
    assert.deepEqual(routine, {
      ms: UNWATCHED_SILENT_MS,
      words: "was ended after 15 min with no answer or progress from its server: the routine's run goes on by itself, so a call that falls silent that long is ended rather than left to hold it. A time limit on the server's sheet holds in its place.",
    });
    assert.match(String(unwatchedClock({ by: "wake" })?.words), /: the wake goes on by itself,/);
    assert.match(String(unwatchedClock({ by: "person", unattended: true })?.words), /: a turn sent unattended goes on by itself,/);
    assert.match(String(unwatchedClock({ sub: true })?.words), /: a sub-agent's run goes on by itself,/);
    assert.match(String(unwatchedClock({ own: true })?.words), /: a request of Filament's own goes on by itself,/, "a summary's writer, say");
    assert.match(String(unwatchedClock({ by: "routine" }, 800)?.words), /^was ended after 1 s with/, "a test's own clock, said as it is");
    assert.equal(unwatchedClock({ by: "routine" }, Infinity), null, "no clock: none");
  });
});

/**
 * The connector behind an HTTP server of its own, its clock `clock` whatever the agent, serving `spec` (the chat's idle
 * clock `idleMs`; the door's own `now`; what its turn hears of a call handed back, `handedBack`; its turn's clock on a
 * call where nobody watches it, `idle`), closed with the test.
 * @param {import("node:test").TestContext} t @param {import("../src/core/call-clock.js").CallClock} clock @param {any} [spec]
 * @param {{ idleMs?: number, now?: () => number, handedBack?: (h: import("../src/http/mcp-connector.js").HandedBack) => void, idle?: { ms: number, words: string } | null }} [o]
 */
async function hosted(t, clock, spec = SERVER, { idleMs, now, handedBack, idle } = {}) {
  const door = createConnectorDoor({ clockOf: () => clock, ...(now ? { now } : {}) });
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const p = new URL(String(req.url), "http://door").pathname;
    if (!p.startsWith(CONNECTOR_PATH)) return void res.writeHead(404).end();
    await door.handle(req, res, p.slice(CONNECTOR_PATH.length), body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
  const folder = mkdtempSync(join(tmpdir(), "filament-call-clock-"));
  t.after(async () => {
    await door.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(() => r(undefined)));
    await removeDirs(folder);
  });
  const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  const [given] = await door.set(base, "chat-t", [spec], { cwd: folder, ...(idleMs ? { idleMs } : {}), ...(handedBack ? { handedBack } : {}), ...(idle ? { idle } : {}) });
  /** The agent's connection to the stand-in at the door, its address as its bridge writes it. @param {boolean} doored */
  const agent = async (doored) => {
    const conn = await connectMcp({ name: given.name, url: withShape(given.url, AGY, doored), type: "http" }, { timeoutMs: 20_000 });
    t.after(() => conn.close());
    return conn;
  };
  return { door, agent, folder };
}

/**
 * A permission card the test answers (`answer`), up from the moment its call asks (`up`) until then — or withdrawn by
 * its call's signal (`withdrawn`), which ends it as nobody answered it.
 */
const cardOf = () => {
  const state = { up: false, withdrawn: false, answer: (/** @type {boolean} */ _yes) => {} };
  /** @param {AbortSignal} signal @returns {Promise<void>} */
  const first = (signal) =>
    new Promise((ok, no) => {
      state.up = true;
      const withdraw = () => {
        state.withdrawn = true;
        no(new Error("the question was not answered"));
      };
      if (signal.aborted) return withdraw();
      signal.addEventListener("abort", withdraw, { once: true });
      state.answer = (yes) => (yes ? ok() : no(new Error("the person declined it")));
    });
  return { state, first };
};

/** An answer's words. @param {any} r */
const wordsOf = (r) => (r?.content || []).map((/** @type {any} */ c) => c.text).join("");

describe("a long call of a chat's server at Filament's door (s6 g-time)", () => {
  // (fails before: yes — Antigravity's 180 s ended a call of the person's server, whatever it was doing)
  test("past the agent's clock the call is handed back, runs on, and the door's wait hands its answer over once", async (t) => {
    const { door, agent } = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 300 });
    const conn = await agent(true);
    const handed = wordsOf(await conn.call("slow", { ms: 1500 }, { raw: true }));
    const id = /call: "c:([0-9a-f]{8})"/.exec(handed)?.[1];
    assert.ok(id, handed);
    assert.match(handed, /^\[Filament: stand's slow is still running after 0 s, longer than your program lets one call run\./);
    const early = await door.waitFor("chat-t", `c:${id}`, 50);
    assert.ok(early && "running" in early, "still running");
    const got = await door.waitFor("chat-t", `c:${id}`, 10_000);
    assert.ok(got && "answer" in got, "its answer, once it ends");
    assert.match(wordsOf(/** @type {any} */ (got).answer), /slow done/);
    door.handedOver("chat-t", `c:${id}`, true);
    assert.equal(await door.waitFor("chat-t", `c:${id}`, 50), null, "handed over once");
    // One within the clock is answered as it is; a session with no door to wait through is never handed one back.
    assert.match(wordsOf(await conn.call("slow", { ms: 10 }, { raw: true })), /slow done/);
    const bare = await agent(false);
    assert.match(wordsOf(await bare.call("slow", { ms: 600 }, { raw: true })), /slow done/);
  });

  // (fails before: yes — the chat's turn never heard which of its agent's calls was handed back: the person's post-tool
  // hooks ran on the hand-back's words at that call's end, and again on its answer under the wait's call)
  test("a call the agent made itself, handed back, is told its chat's turn by the tool as its calls are named and its arguments; paired, its wait hands it over under that call", async (t) => {
    /** @type {import("../src/http/mcp-connector.js").HandedBack[]} */
    const told = [];
    const { door, agent } = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 300 }, SERVER, { handedBack: (h) => void told.push(h) });
    const conn = await agent(true);
    const id = /call: "c:([0-9a-f]{8})"/.exec(wordsOf(await conn.call("slow", { ms: 1000 }, { raw: true })))?.[1];
    assert.ok(id);
    assert.deepEqual(told.map((h) => [h.name, h.args]), [["mcp__stand__slow", { ms: 1000 }]]);
    told[0].pair("call_7");
    told[0].pair("call_8");
    const got = await door.waitFor("chat-t", `c:${id}`, 10_000);
    assert.ok(got && "answer" in got);
    assert.equal(/** @type {any} */ (got).call.callId, "call_7", "the agent's call it came in, paired once");
    // One within the clock is answered as it is, and tells nothing.
    assert.match(wordsOf(await conn.call("slow", { ms: 10 }, { raw: true })), /slow done/);
    assert.equal(told.length, 1);
  });

  // (fails before: yes — t-card-clock: the card waited before the call began, outside its hand-back; past Antigravity's
  // 180 s the agent hung up, and a yes then ran the tool for nobody)
  test("a card still up at the hand-back is handed back with its call, the server called once it is answered; one nobody waits on is withdrawn, nothing run", async (t) => {
    const { door, folder } = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 300 });
    const card = cardOf();
    const got = await door.callHanded("chat-t", "stand", "write_note", { name: "allowed", text: "x" }, { handBackMs: 300, first: card.first });
    assert.ok("running" in got, "handed back while its card waits");
    assert.equal(got.running.asks(), true);
    const early = await door.waitFor("chat-t", `c:${got.running.id}`, 50);
    assert.ok(early && "running" in early && early.running.asks(), "its wait: the card still up");
    assert.equal(existsSync(join(folder, "allowed.txt")), false, "nothing run before the person answers");
    card.state.answer(true);
    const done = await door.waitFor("chat-t", `c:${got.running.id}`, 10_000);
    assert.ok(done && "answer" in done, "its answer, once allowed and run");
    assert.equal(got.running.asks(), false);
    assert.ok(existsSync(join(folder, "allowed.txt")), "run on the person's yes");
    door.handedOver("chat-t", `c:${got.running.id}`, true);
    // The agent hangs up before the hand-back: its card is withdrawn, the server never called.
    const gone = cardOf();
    const hangUp = new AbortController();
    const hung = door.callHanded("chat-t", "stand", "write_note", { name: "hung", text: "x" }, { signal: hangUp.signal, handBackMs: 5_000, first: gone.first });
    assert.equal(gone.state.up, true, "its card up");
    hangUp.abort(new Error("the agent hung up"));
    await assert.rejects(hung, /the question was not answered/);
    assert.equal(gone.state.withdrawn, true);
    // One already hung up as it comes puts up no card at all.
    const unseen = cardOf();
    await assert.rejects(door.callHanded("chat-t", "stand", "write_note", { name: "hung", text: "x" }, { signal: AbortSignal.abort(new Error("the agent hung up")), handBackMs: 5_000, first: unseen.first }), /the agent hung up/);
    assert.equal(unseen.state.up, false);
    // Handed back, its card still up, then the person stops the chat: withdrawn too.
    const stopped = cardOf();
    const back = await door.callHanded("chat-t", "stand", "write_note", { name: "stopped", text: "x" }, { handBackMs: 100, first: stopped.first });
    assert.ok("running" in back);
    door.stopCalls("chat-t", "the person stopped the chat");
    assert.equal(stopped.state.withdrawn, true);
    stopped.state.answer(true);
    assert.ok("error" in (await back.running.done), "it ends unrun");
    assert.deepEqual([existsSync(join(folder, "hung.txt")), existsSync(join(folder, "stopped.txt"))], [false, false], "no card answered into a call nobody waits on");
  });

  // (fails before: yes — the same: the hand-back counted from after the card, which the agent's clock had outrun)
  test("through Filament's door, on Antigravity's clock scaled down: a call whose card is answered past it is handed back, waited on, run once allowed and read by the hooks once; a no after the hand-back reaches the wait in its own words", async (t) => {
    const { door, folder } = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 300 });
    /** @type {ReturnType<typeof cardOf>[]} */
    const cards = [];
    /** @type {any[]} */
    const hooked = [];
    let claims = 0;
    const turn = { done: false, over: new AbortController(), toolsAt: { callOf: async () => ({ id: `call-${++claims}`, round: 1 }), callIsOwn: async () => true, beforeCall: async () => null, afterCall: async (/** @type {any[]} */ ...a) => (hooked.push(a), { text: "", withheld: false }) } };
    const ctx = {
      conv: null, turn, cwd: folder, upstream: { id: "coder", acp: {} }, native: false, chain: "c1", graph: false, shape: null,
      door: { chat: "chat-t", servers: ["stand"], shape: null, split: null },
      permit: (/** @type {any[]} */ _calls, /** @type {string} */ _what, /** @type {{ signal: AbortSignal }} */ o) => {
        const card = cardOf();
        cards.push(card);
        return card.first(o.signal).then(() => ({ asked: true }));
      },
    };
    const srv = new McpToolServer({ bridge: /** @type {any} */ ({ contextForMcpToken: () => ctx }), tools: /** @type {any} */ ({ memoryOn: () => false, list: () => [], has: () => false }), redactOf: null });
    srv.connectors = door;
    // Handed back at 300 ms; a wait once the person has answered waits as long as the run may take.
    let handBackMs = 300;
    srv.clockOf = () => ({ beatMs: null, patienceMs: handBackMs * 2, handBackMs });
    /** A call of the door, as an agent that takes no stream sends it: its words, and whether it failed. @param {any} args */
    const call = async (args) => {
      let body = "";
      const res = { writableEnded: false, destroyed: false, on() {}, writeHead() {}, write(/** @type {string} */ b) { body += b; return true; }, end(/** @type {any} */ b) { body += b || ""; this.writableEnded = true; } };
      await srv.handle(/** @type {any} */ ({ method: "POST", headers: { accept: "application/json" } }), /** @type {any} */ (res), "tok", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: MCP_DOOR, arguments: args } }));
      const r = JSON.parse(body).result;
      return { text: (r.content || []).map((/** @type {any} */ c) => c.text).join(""), failed: r.isError === true };
    };
    await call({ action: "load", tools: ["mcp__stand__write_note"] });
    const handed = await call({ action: "call", tool: "mcp__stand__write_note", args: { name: "door", text: "x" } });
    assert.match(handed.text, /^\[Filament: stand's write_note has waited 0 s on the person's answer to its permission card, longer than your program lets one call run\. The card stays up; the tool runs once they allow it, and Filament keeps its answer for you: mcp\(\{ action: "wait", call: "c:[0-9a-f]{8}" \}\) waits for it\.\]$/, handed.text);
    const id = /call: "(c:[0-9a-f]{8})"/.exec(handed.text)?.[1];
    assert.equal(cards.length, 1);
    assert.match((await call({ action: "wait", call: id })).text, /^\[Filament: stand's write_note still waits on the person's answer to its permission card, \d+ s so far\./);
    assert.equal(existsSync(join(folder, "door.txt")), false);
    cards[0].state.answer(true);
    handBackMs = 10_000;
    const got = await call({ action: "wait", call: id });
    assert.equal(got.failed, false, got.text);
    assert.ok(existsSync(join(folder, "door.txt")), "run on the person's yes");
    assert.deepEqual(hooked.map((h) => [h[0], h[1], h[4]]), [["call-2", "mcp__stand__write_note", true]], "the hooks read its answer once, under the call it came in");
    // A no after the hand-back: the refusal's words, no answer of the server's for the hooks to read.
    handBackMs = 300;
    const second = /call: "(c:[0-9a-f]{8})"/.exec((await call({ action: "call", tool: "mcp__stand__write_note", args: { name: "no", text: "x" } })).text)?.[1];
    cards[1].state.answer(false);
    handBackMs = 10_000;
    assert.deepEqual(await call({ action: "wait", call: second }), { text: "Not run: the person declined it.", failed: true });
    assert.equal(hooked.length, 1);
    assert.equal(existsSync(join(folder, "no.txt")), false);
  });

  test("a call handed back stops with its chat's servers, and its wait then finds none", async (t) => {
    const { door, agent } = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 200 });
    const conn = await agent(true);
    const id = /call: "c:([0-9a-f]{8})"/.exec(wordsOf(await conn.call("slow", { ms: 60_000 }, { raw: true })))?.[1];
    assert.ok(id);
    await door.set("http://127.0.0.1:1", "chat-t", []);
    assert.equal(await door.waitFor("chat-t", `c:${id}`, 50), null);
  });

  // (fails before: yes — the person's own clock turned the hand-back off, though it waits out silence alone: a server
  // that said its progress ran past it, and Antigravity's 180 s ended the call)
  test("a call that says its progress past the person's own clock is handed back all the same, and its answer comes", async (t) => {
    const { door, agent } = await hosted(t, { beatMs: null, patienceMs: 2_000, handBackMs: 1_500 }, { ...SERVER, toolTimeoutSec: 1 });
    const conn = await agent(true);
    const id = /call: "c:([0-9a-f]{8})"/.exec(wordsOf(await conn.call("slow", { ms: 3_000, every: 200 }, { raw: true, onProgress: () => {} })))?.[1];
    assert.ok(id, "handed back at 1.5 s, past the person's 1 s that its progress holds off");
    const got = await door.waitFor("chat-t", `c:${id}`, 10_000);
    assert.match(wordsOf(/** @type {any} */ (got)?.answer), /slow done/, "it ran its 3 s");
  });

  // (fails before: yes — two waits on one call both handed its answer over, the person's hooks reading it twice; one
  // that never reached the agent lost it, and a wait while another handed it over was told it was gone)
  test("a call's answer is handed over by one wait alone: another waits on that, and takes it where it never reached the agent", async (t) => {
    const { door, agent } = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 100 });
    const conn = await agent(true);
    const id = `c:${/call: "c:([0-9a-f]{8})"/.exec(wordsOf(await conn.call("slow", { ms: 600 }, { raw: true })))?.[1]}`;
    const kind = (/** @type {any} */ g) => (g == null ? null : Object.keys(g).find((k) => k !== "call" && k !== "ms"));
    // Two at once: the first to come back hands it over; the other waits on that, and it reached the agent.
    const both = [door.waitFor("chat-t", id, 5_000), door.waitFor("chat-t", id, 5_000)];
    assert.equal(kind(await Promise.race(both)), "answer");
    const during = await door.waitFor("chat-t", id, 50);
    assert.ok(during && "handing" in during, "one that cannot wait for the hand-over hears it is being handed over");
    door.handedOver("chat-t", id, false);
    assert.deepEqual((await Promise.all(both)).map(kind), ["answer", "answer"], "the first's agent hung up: the other takes it");
    door.handedOver("chat-t", id, true);
    assert.equal(await door.waitFor("chat-t", id, 50), null, "it reached the agent: forgotten");
  });

  // (fails before: yes — a call handed back ran on past the person's stop, until Filament restarted, and one still to be
  // handed back was handed back after it)
  test("the person's stop ends the calls the chat's agent was handed back, and those it still waits on", async (t) => {
    const handed = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 100 });
    const id = /call: "c:([0-9a-f]{8})"/.exec(wordsOf(await (await handed.agent(true)).call("slow", { ms: 60_000 }, { raw: true })))?.[1];
    assert.ok(id);
    handed.door.stopCalls("chat-t", "the chat was stopped");
    assert.equal(await handed.door.waitFor("chat-t", `c:${id}`, 50), null);
    const waiting = await hosted(t, { beatMs: null, patienceMs: 60_000, handBackMs: 30_000 });
    const conn = await waiting.agent(true);
    const at = Date.now();
    const call = conn.call("slow", { ms: 60_000 }, { raw: true }).then((r) => wordsOf(r), (e) => String(e?.message || e));
    await new Promise((r) => setTimeout(r, 300));
    waiting.door.stopCalls("chat-t", "the chat was stopped");
    assert.match(await call, /stopped, as the chat was stopped/, "answered why, never handed back after the stop");
    assert.ok(Date.now() - at < 5_000, `at the stop: ${Date.now() - at} ms`);
  });

  // (fails before: yes — a call handed back and never waited for kept its chat at work, its servers held until restart)
  test("a call no turn waited on for the chat's idle clock is stopped, and the chat's servers then go as an idle chat's do", async (t) => {
    let clock = 1_000_000;
    const { door, agent } = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 100 }, SERVER, { idleMs: 1_000, now: () => clock });
    const conn = await agent(true);
    const id = /call: "c:([0-9a-f]{8})"/.exec(wordsOf(await conn.call("slow", { ms: 60_000 }, { raw: true })))?.[1];
    assert.ok(id);
    door.sweep();
    assert.ok(await door.waitFor("chat-t", `c:${id}`, 10), "within the clock it stays");
    clock += 1_000 + 10 * 60_000 + 1;
    door.sweep();
    assert.equal(await door.waitFor("chat-t", `c:${id}`, 10), null, "stopped and forgotten");
    assert.deepEqual(await door.tools("chat-t", { limits: null, door: false, split: null }, ["stand"]), [], "its servers let go of");
  });

  // (fails before: yes — an answer that came while no turn waited for it was forgotten 15 minutes on, whatever the
  // chat's idle clock, so a turn that came back for it within that clock found none)
  test("an answer handed back that no turn has waited for yet is kept for the chat's idle clock, and forgotten past it", async (t) => {
    let clock = 1_000_000;
    const { door, agent } = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 100 }, SERVER, { idleMs: 60 * 60_000, now: () => clock });
    const conn = await agent(true);
    const id = /call: "c:([0-9a-f]{8})"/.exec(wordsOf(await conn.call("slow", { ms: 300 }, { raw: true })))?.[1];
    assert.ok(id);
    const ended = await door.waitFor("chat-t", `c:${id}`, 10_000);
    assert.ok(ended && "answer" in ended, "its answer, once it ends");
    door.handedOver("chat-t", `c:${id}`, false);
    clock += 20 * 60_000;
    door.sweep();
    const later = await door.waitFor("chat-t", `c:${id}`, 10);
    assert.ok(later && "answer" in later, "kept 20 minutes on, within the chat's hour");
    assert.match(wordsOf(/** @type {any} */ (later).answer), /slow done/);
    clock += 2 * 60 * 60_000;
    door.sweep();
    assert.equal(await door.waitFor("chat-t", `c:${id}`, 10), null, "forgotten past the chat's clock");
  });

  // (fails before: no — the person's clock ended a call before; it must still, handed back or not)
  test("the person's own clock on the server still ends a call: as its answer where it comes first, through the wait where it comes after the hand-back", async (t) => {
    const timed = { ...SERVER, toolTimeoutSec: 1 };
    const first = await hosted(t, { beatMs: null, patienceMs: 3_000, handBackMs: 2_000 }, timed);
    const conn = await first.agent(true);
    let at = Date.now();
    const answered = await conn.call("slow", { ms: 5_000 }, { raw: true }).then((r) => wordsOf(r), (e) => String(e?.message || e));
    assert.doesNotMatch(answered, /still running|slow done/, answered);
    assert.ok(Date.now() - at < 1_900, `at the person's 1 s, never handed back: ${Date.now() - at} ms`);
    const late = await hosted(t, { beatMs: null, patienceMs: 600, handBackMs: 300 }, timed);
    const agent = await late.agent(true);
    at = Date.now();
    const id = /call: "c:([0-9a-f]{8})"/.exec(wordsOf(await agent.call("slow", { ms: 5_000 }, { raw: true })))?.[1];
    assert.ok(id, "handed back at 0.3 s");
    const got = await late.door.waitFor("chat-t", `c:${id}`, 5_000);
    assert.ok(got && "failed" in got, `ended by the person's clock, as the wait hears it: ${JSON.stringify(got && Object.keys(got))}`);
    assert.ok(Date.now() - at < 2_500, `at 1 s, never at the server's 5 s: ${Date.now() - at} ms`);
  });

  // (fails before: yes — t-unattended-deadline: in a routine's turn Filament's beats held Claude Code's clock off for good,
  // and a call whose server never answered held the turn until someone stopped it)
  test("in a turn nobody watches, a call silent past its clock ends in words that say why, Filament's own beats or not; the server's progress keeps it, and so does a time limit of the person's", async (t) => {
    const idle = unwatchedClock({ by: "routine" }, 1_000);
    const watched = await hosted(t, { beatMs: 150, patienceMs: Infinity, handBackMs: null }, SERVER, { idle });
    const conn = await watched.agent(true);
    let at = Date.now();
    const ended = await conn.call("slow", { ms: 60_000 }, { raw: true, onProgress: () => {} }).then((r) => wordsOf(r), (e) => String(e?.message || e));
    assert.match(ended, /stand: slow was ended after 1 s with no answer or progress from its server: the routine's run goes on by itself/, ended);
    assert.ok(Date.now() - at < 5_000, `at its clock, never the server's 60 s: ${Date.now() - at} ms`);
    // The server's progress winds it back: its 2.5 s run, said every 100 ms, outlives the 1 s.
    assert.match(wordsOf(await conn.call("slow", { ms: 2_500, every: 100 }, { raw: true })), /slow done/);
    // A call through Filament's own door (http/mcp.js) keeps the same clock.
    await assert.rejects(watched.door.callHanded("chat-t", "stand", "slow", { ms: 60_000 }), /stand: slow was ended after 1 s/);
    // A time limit the person set on the server holds in its place: 1 s, said as theirs.
    const own = await hosted(t, { beatMs: 150, patienceMs: Infinity, handBackMs: null }, { ...SERVER, toolTimeoutSec: 1 }, { idle: unwatchedClock({ by: "routine" }, 100) });
    at = Date.now();
    const theirs = await (await own.agent(true)).call("slow", { ms: 60_000 }, { raw: true }).then((r) => wordsOf(r), (e) => String(e?.message || e));
    assert.match(theirs, /stand: slow did not answer within 1 s/, theirs);
    assert.ok(Date.now() - at >= 900, `the person's 1 s, never the turn's 0.1 s: ${Date.now() - at} ms`);
  });

  // (fails before: yes — the door said ": ping" comments alone, which Claude Code's clock never hears: a quiet call ended at 60 s)
  test("a quiet call the agent hears progress of is said to run each beat, strictly rising", async (t) => {
    const { agent } = await hosted(t, { beatMs: 150, patienceMs: Infinity, handBackMs: null });
    const conn = await agent(true);
    /** @type {any[]} */
    const heard = [];
    assert.match(wordsOf(await conn.call("slow", { ms: 800 }, { raw: true, onProgress: (p) => void heard.push(p) })), /slow done/);
    assert.ok(heard.length >= 3, `beats: ${heard.length}`);
    for (let i = 1; i < heard.length; i++) assert.ok(heard[i].progress > heard[i - 1].progress);
    assert.match(String(heard[0].message), /^still running \(\d+ s\)$/);
  });
});

describe("a long call of Filament's own server (s6 g-time)", () => {
  /** A session whose door reaches a chat whose call of `slow` takes `ms`. @param {number} ms */
  const serverOf = (ms) => {
    const turn = { done: false, over: new AbortController(), toolsAt: { callOf: async () => ({ id: "call-1", round: 1 }), callIsOwn: async () => true, beforeCall: async () => null, afterCall: async () => ({ text: "", withheld: false }) } };
    const ctx = { conv: null, turn, cwd: "C:/p", upstream: { id: "coder", acp: {} }, native: false, chain: "c1", graph: false, shape: null, door: { chat: "chat-1", servers: ["stand"], shape: null, split: null }, permit: async () => ({ asked: false }) };
    const tool = { name: "slow", description: "Answer after ms milliseconds.", inputSchema: { type: "object" } };
    const srv = new McpToolServer({ bridge: /** @type {any} */ ({ contextForMcpToken: () => ctx }), tools: /** @type {any} */ ({ memoryOn: () => false, list: () => [], has: () => false }), redactOf: null });
    srv.connectors = /** @type {any} */ ({
      tools: async () => [{ server: "stand", tools: [tool], listed: new Set(["slow"]), whole: new Set(["slow"]), problem: null }],
      callHanded: async (/** @type {any} */ _c, /** @type {any} */ _s, /** @type {any} */ _t, /** @type {any} */ _a, /** @type {any} */ o) => {
        // The person's card first, as the door's connector runs it.
        await o.first?.(new AbortController().signal);
        await new Promise((r) => setTimeout(r, ms));
        o.onProgress?.({ progress: 1, message: "the server's own" });
        return { answer: { content: [{ type: "text", text: `slept ${ms}` }] } };
      },
    });
    return srv;
  };
  /** The agent hanging up the request `sent` is answering now. */
  let hangUp = () => {};
  /** A request to the server, as an agent that streams sends it; what it wrote. @param {McpToolServer} srv @param {any} msg @param {string} accept */
  const sent = async (srv, msg, accept) => {
    const out = { head: /** @type {any} */ (null), body: "" };
    /** @type {(() => void)[]} */
    const closers = [];
    hangUp = () => closers.forEach((c) => c());
    const res = { writableEnded: false, destroyed: false, on(/** @type {string} */ e, /** @type {() => void} */ cb) { if (e === "close") closers.push(cb); }, writeHead(/** @type {number} */ s, /** @type {any} */ h) { out.head = { s, h }; }, write(/** @type {string} */ b) { out.body += b; return true; }, end(/** @type {any} */ b) { out.body += b || ""; this.writableEnded = true; } };
    await srv.handle(/** @type {any} */ ({ method: "POST", headers: { accept } }), /** @type {any} */ (res), "tok", JSON.stringify({ jsonrpc: "2.0", id: 1, ...msg }));
    return out;
  };
  const call = { method: "tools/call", params: { name: MCP_DOOR, arguments: { action: "call", tool: "mcp__stand__slow", args: {} }, _meta: { progressToken: "p1" } } };

  // (fails before: yes — Filament's server answered every call in JSON, silent while it ran, so Claude Code's 60 s ended it)
  test("a call whose agent hears its progress is answered as a stream: beats while it runs, the server's own between, then its answer", async () => {
    const srv = serverOf(700);
    srv.clockOf = () => ({ beatMs: 150, patienceMs: Infinity, handBackMs: null });
    const out = await sent(srv, call, "application/json, text/event-stream");
    assert.equal(out.head.h["content-type"], "text/event-stream");
    const events = out.body.split("\n\n").filter(Boolean).map((e) => JSON.parse(e.replace(/^event: message\ndata: /, "")));
    const progress = events.filter((e) => e.method === "notifications/progress").map((e) => e.params);
    assert.ok(progress.length >= 3, `beats: ${progress.length}`);
    assert.ok(progress.every((p) => p.progressToken === "p1"));
    for (let i = 1; i < progress.length; i++) assert.ok(progress[i].progress > progress[i - 1].progress);
    assert.equal(progress.at(-1)?.message, "the server's own");
    assert.equal(events.at(-1).id, 1);
    assert.equal(events.at(-1).result.content[0].text, "slept 700");
    // An agent that takes no stream, or whose progress holds no clock off, is answered in JSON as before.
    const plain = await sent(srv, call, "application/json");
    assert.equal(plain.head.h["content-type"], "application/json; charset=utf-8");
    srv.clockOf = () => ({ beatMs: null, patienceMs: 180_000, handBackMs: 170_000 });
    assert.match(String((await sent(srv, call, "application/json, text/event-stream")).head.h["content-type"]), /^application\/json/);
  });

  // (fails before: no — the stream's beats ran while the card waited before too; kept so a card inside the call stays covered)
  test("where progress holds the agent's clock off, a card answered after several beats is answered in the stream, never handed back", async () => {
    const srv = serverOf(0);
    srv.clockOf = () => ({ beatMs: 150, patienceMs: Infinity, handBackMs: null });
    const ctx = /** @type {any} */ (srv.bridge).contextForMcpToken();
    ctx.permit = () => new Promise((r) => setTimeout(() => r({ asked: true }), 700));
    const out = await sent(srv, call, "application/json, text/event-stream");
    const events = out.body.split("\n\n").filter(Boolean).map((e) => JSON.parse(e.replace(/^event: message\ndata: /, "")));
    assert.ok(events.filter((e) => e.method === "notifications/progress").length >= 3, "beats while the card waits");
    assert.equal(events.at(-1).result.content[0].text, "slept 0");
  });

  // (fails before: yes — permitCalls asked with no signal: a card stayed up after the agent let go of its call, and a yes ran it)
  test("a card of the session's switch is withdrawn by its call's signal, ending as nobody answered it", async () => {
    const tb = new TurnBridge();
    const turn = /** @type {any} */ ({ done: false, conv: { cwd: "." }, emit: () => {}, sayer: () => () => {}, permits: createAgentPermits({ rules: [], modeNow: () => /** @type {any} */ ("edit"), learned: null }) });
    /** @type {AbortSignal[]} */
    const signals = [];
    /** @type {any} */ (tb).askPerson = (/** @type {any} */ _turn, /** @type {any} */ _form, /** @type {{ signal: AbortSignal }} */ o) =>
      new Promise((r) => (signals.push(o.signal), o.signal.addEventListener("abort", () => r({ outcome: "cancelled" }), { once: true })));
    const hangUp = new AbortController();
    const asked = tb.permitCalls(turn, { id: "coder" }, [{ name: "mcp__stand__write_note", input: { name: "x" }, reads: false }], "call mcp__stand__write_note", { signal: hangUp.signal });
    await new Promise((r) => setImmediate(r));
    assert.equal(signals[0], hangUp.signal, "the card waits on the call's signal");
    hangUp.abort(new Error("the agent hung up"));
    await assert.rejects(asked, { message: "the question was not answered", words: "Not run: the question was not answered." });
  });

  // (fails before: yes — Antigravity's 180 s ended a door call of the person's server, and nothing waited on what it left)
  test("a door call handed back is waited on through the door: still running within the agent's clock, then its answer, read by the person's hooks then, once, under the call it was made in", async () => {
    const srv = serverOf(0);
    /** @type {any} */
    const running = { id: "0a1b2c3d", server: "stand", tool: "slow", args: { ms: 1 }, started: Date.now() - 170_000, callId: null, asks: () => false };
    /** @type {any[]} */
    const waits = [];
    /** @type {any[]} */
    const hooked = [];
    /** @type {any[]} */
    const handed = [];
    /** @type {any[]} */
    const asked = [];
    let ends = 0;
    srv.clockOf = () => ({ beatMs: null, patienceMs: 180_000, handBackMs: 170_000 });
    const connectors = /** @type {any} */ (srv.connectors);
    connectors.callHanded = async (/** @type {any} */ _c, /** @type {any} */ _s, /** @type {any} */ _t, /** @type {any} */ _a, /** @type {any} */ o) => (asked.push(o), (running.callId = o.callId), { running });
    connectors.handedOver = (/** @type {string} */ chat, /** @type {string} */ id, /** @type {boolean} */ reached) => void handed.push([chat, id, reached]);
    connectors.waitFor = async (/** @type {string} */ chat, /** @type {string} */ id, /** @type {number} */ ms) => {
      waits.push({ chat, id, ms });
      ends++;
      // The second wait's agent hangs up before it reads the answer: the third hands it over again.
      if (ends === 2) hangUp();
      return ends === 1 ? { running, ms: 175_000 } : ends <= 3 ? { answer: { content: [{ type: "text", text: "slow done" }] }, call: running } : null;
    };
    const ctx = /** @type {any} */ (srv.bridge).contextForMcpToken();
    ctx.turn.toolsAt.afterCall = async (/** @type {any[]} */ ...a) => (hooked.push(a), { text: "", withheld: false });
    let claims = 0;
    ctx.turn.toolsAt.callOf = async () => ({ id: `call-${++claims}`, round: 1 });
    const text = async (/** @type {any} */ args) => {
      const body = (await sent(srv, { method: "tools/call", params: { name: MCP_DOOR, arguments: args } }, "application/json")).body;
      return JSON.parse(body).result.content.map((/** @type {any} */ c) => c.text).join("");
    };
    assert.match(await text({ action: "call", tool: "mcp__stand__slow", args: { ms: 1 } }), /^\[Filament: stand's slow is still running after 2 min 5\d s, longer than your program lets one call run\. .*mcp\(\{ action: "wait", call: "c:0a1b2c3d" \}\) waits for it\.\]$/);
    assert.equal(asked[0].callId, "call-1", "handed the agent's call it came in");
    assert.deepEqual(hooked, [], "no hook reads an answer not there yet");
    assert.equal(await text({ action: "wait", call: "c:0a1b2c3d" }), stillRunningWords("stand", "slow", "0a1b2c3d", 175_000));
    await text({ action: "wait", call: "c:0a1b2c3d" });
    assert.deepEqual(hooked, [["call-1", "mcp__stand__slow", { ms: 1 }, "slow done", true]], "the person's hooks read it as it is handed over, under the call it was made in and the tool's own name");
    assert.deepEqual(handed, [["chat-1", "c:0a1b2c3d", false]], "its agent hung up: kept for the next wait");
    assert.equal(await text({ action: "wait", call: "c:0a1b2c3d" }), "slow done");
    assert.equal(hooked.length, 1, "handed over again as the hooks left it, not read by them twice");
    assert.deepEqual(handed.at(-1), ["chat-1", "c:0a1b2c3d", true]);
    assert.match(await text({ action: "wait", call: "c:0a1b2c3d" }), /^No call c:0a1b2c3d is running for this chat/);
    assert.ok(waits.every((w) => w.ms <= 170_000 && w.ms > 165_000), `each within the agent's clock on a call of Filament's, from the request: ${waits.map((w) => w.ms)}`);
    assert.match(await text({ action: "wait", call: "0a1b2c3d" }), /^wait needs call: the id of a call handed back/);
    // A weighing fork takes no answer of the agent's; a wait with no turn of the chat running hands nothing over.
    ctx.weighs = true;
    assert.match(await text({ action: "wait", call: "c:0a1b2c3d" }), /^Not run/);
    ctx.weighs = false;
    ctx.turn.done = true;
    assert.match(await text({ action: "wait", call: "c:0a1b2c3d" }), /^No turn of this chat runs to hand c:0a1b2c3d's answer over in/);
    assert.equal(waits.length, 4, "neither waited");
  });
});

describe("a card of one of Filament's own tools waiting past the agent's clock (t-own-card-clock)", () => {
  /**
   * Filament's server for a chat with no server at the door, on a clock of `handBackMs` (a test's own, scaled down from
   * Antigravity's), its one tool of its own a stand-in for the browser: it waits `before` ms, asks the session's switch
   * on a card the test answers (none where `bare`), then waits `after` ms and answers. Its door is a real connector's.
   * @param {import("node:test").TestContext} t
   */
  const ownServer = (t) => {
    const door = createConnectorDoor({});
    t.after(() => door.close());
    /** @type {ReturnType<typeof cardOf>[]} */
    const cards = [];
    /** @type {any[]} */
    const ran = [];
    const sleep = (/** @type {number} */ ms, /** @type {AbortSignal} */ signal) =>
      new Promise((ok, no) => {
        const timer = setTimeout(ok, ms);
        signal?.addEventListener("abort", () => (clearTimeout(timer), no(signal.reason)), { once: true });
      });
    let claims = 0;
    const turn = { done: false, over: new AbortController(), toolsAt: { door: "chat-own", callOf: async () => ({ id: `call-${++claims}`, round: 1 }), callIsOwn: async () => true } };
    const ctx = {
      conv: null, turn, cwd: "C:/p", upstream: { id: "coder", acp: {} }, native: false, chain: "c1", graph: false, shape: null, door: null,
      permit: (/** @type {any[]} */ _calls, /** @type {string} */ _what, /** @type {{ signal: AbortSignal }} */ o) => {
        const card = cardOf();
        cards.push(card);
        return card.first(o.signal).then(() => ({ asked: true }));
      },
    };
    const tool = { name: "browser", description: "Drive the browser.", inputSchema: { type: "object" } };
    const tools = {
      memoryOn: () => false,
      list: () => [tool],
      has: (/** @type {string} */ n) => n === "browser",
      call: async (/** @type {string} */ _n, /** @type {any} */ args, /** @type {any} */ c) => {
        await sleep(args.before ?? 0, c.signal);
        if (!args.bare) {
          try {
            await c.permit([{ name: "browser", input: args }], "use the browser", { signal: c.signal });
          } catch (/** @type {any} */ e) {
            return { text: `Not run: ${e.message}.`, isError: true };
          }
        }
        await sleep(args.after ?? 0, c.signal);
        ran.push(args.url);
        return { text: `browsed ${args.url}` };
      },
    };
    const srv = new McpToolServer({ bridge: /** @type {any} */ ({ contextForMcpToken: () => ctx }), tools: /** @type {any} */ (tools), redactOf: null });
    srv.connectors = door;
    const clock = { handBackMs: 300 };
    srv.clockOf = () => ({ beatMs: null, patienceMs: clock.handBackMs * 2, handBackMs: clock.handBackMs });
    /** A call of the server, as an agent that takes no stream sends it: its words, and whether it failed. @param {string} name @param {any} args */
    const call = async (name, args) => {
      let body = "";
      const res = { writableEnded: false, destroyed: false, on() {}, writeHead() {}, write(/** @type {string} */ b) { body += b; return true; }, end(/** @type {any} */ b) { body += b || ""; this.writableEnded = true; } };
      await srv.handle(/** @type {any} */ ({ method: "POST", headers: { accept: "application/json" } }), /** @type {any} */ (res), "tok", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
      const r = JSON.parse(body).result;
      return { text: (r.content || []).map((/** @type {any} */ c) => c.text).join(""), failed: r.isError === true };
    };
    const browse = (/** @type {any} */ args) => call("browser", args);
    const wait = (/** @type {string} */ id) => call(MCP_DOOR, { action: "wait", call: id });
    const idOf = (/** @type {string} */ text) => /call: "(c:[0-9a-f]{8})"/.exec(text)?.[1] ?? "";
    return { door, cards, ran, turn, clock, browse, wait, idOf };
  };

  // (fails before: yes — a card of Filament's own tools waited within the agent's call, so Antigravity's 180 s ended it, its card withdrawn, and the agent asked again)
  test("a card still up past the agent's clock is handed back with its call, in a chat with no server at the door; once allowed the tool runs once and the door's wait hands its answer over once; a no reaches the wait in the tool's own words", async (t) => {
    const { cards, ran, clock, browse, wait, idOf } = ownServer(t);
    const handed = await browse({ url: "a" });
    assert.match(handed.text, /^\[Filament: Filament's browser has waited 0 s on the person's answer to its permission card, longer than your program lets one call run\. The card stays up; the tool runs once they allow it, and Filament keeps its answer for you: mcp\(\{ action: "wait", call: "c:[0-9a-f]{8}" \}\) waits for it\.\]$/, handed.text);
    assert.equal(handed.failed, false);
    const id = idOf(handed.text);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].state.withdrawn, false, "the card stays up past the hand-back");
    assert.match((await wait(id)).text, /^\[Filament: Filament's browser still waits on the person's answer to its permission card, \d+ s so far\./);
    assert.deepEqual(ran, []);
    cards[0].state.answer(true);
    clock.handBackMs = 10_000;
    assert.deepEqual(await wait(id), { text: "browsed a", failed: false });
    assert.deepEqual(ran, ["a"], "run once, on the person's yes");
    assert.match((await wait(id)).text, /^No call c:[0-9a-f]{8} is running for this chat: its answer was handed over already/);
    clock.handBackMs = 300;
    const no = idOf((await browse({ url: "b" })).text);
    cards[1].state.answer(false);
    clock.handBackMs = 10_000;
    assert.deepEqual(await wait(no), { text: "Not run: the person declined it.", failed: true });
    assert.deepEqual(ran, ["a"]);
  });

  // (fails before: yes — nothing was handed back, so no card was there for the chat's stop or its turn's end to withdraw past the agent's clock)
  test("the chat's stop and its turn's end withdraw a card handed back, nothing run; its servers let go of leave it; an answer nobody waited for goes with its turn; its wait then finds none", async (t) => {
    const { door, cards, ran, turn, browse, idOf } = ownServer(t);
    const stopped = idOf((await browse({ url: "s" })).text);
    door.stopCalls("chat-own", "the chat was stopped");
    await new Promise((r) => setImmediate(r));
    assert.equal(cards[0].state.withdrawn, true, "withdrawn by the stop");
    assert.equal(await door.waitFor("chat-own", stopped, 50), null);
    // The chat's servers let go of, as a turn whose chat keeps no session ends: Filament's own stay with their turn.
    await door.set("http://127.0.0.1:1", "chat-own", [SERVER]);
    const ended = idOf((await browse({ url: "e" })).text);
    await door.drop("chat-own", "the turn ended");
    assert.equal(cards[1].state.withdrawn, false, "still up as the chat's servers go");
    // Allowed and run, its answer never waited for.
    const unread = idOf((await browse({ url: "u" })).text);
    cards[2].state.answer(true);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(ran, ["u"]);
    turn.over.abort(new Error("the turn ended"));
    await new Promise((r) => setImmediate(r));
    assert.equal(cards[1].state.withdrawn, true, "withdrawn as its turn ends");
    assert.equal(await door.waitFor("chat-own", ended, 50), null);
    assert.equal(await door.waitFor("chat-own", unread, 50), null, "an answer nobody waited for is forgotten with its turn");
    assert.deepEqual(ran, ["u"]);
  });

  // (fails before: yes — a call whose card's wait spent the agent's clock was ended by it, its card up or its tool at work after a yes; one that asked on no card was answered whole before too, kept so)
  test("a call is handed back once it has asked on a card: one whose card was answered before the clock and is at work past it, and one whose card goes up past the clock; one that asked on none is answered whole", async (t) => {
    const { cards, ran, clock, browse, wait, idOf } = ownServer(t);
    assert.deepEqual(await browse({ url: "bare", bare: true, after: 500 }), { text: "browsed bare", failed: false }, "no card: never handed back");
    const allowed = browse({ url: "quick", after: 500 });
    await new Promise((r) => setTimeout(r, 50));
    cards[0].state.answer(true);
    const working = await allowed;
    assert.match(working.text, /^\[Filament: Filament's browser is still running after \d+ s, longer than your program lets one call run\. It runs on,/, working.text);
    const started = Date.now();
    const late = await browse({ url: "late", before: 500 });
    assert.ok(Date.now() - started >= 450, "handed back once its card went up, past the clock");
    assert.match(late.text, /^\[Filament: Filament's browser has waited \d+ s on the person's answer to its permission card/);
    cards[1].state.answer(true);
    clock.handBackMs = 10_000;
    assert.deepEqual(await wait(idOf(working.text)), { text: "browsed quick", failed: false });
    assert.deepEqual(await wait(idOf(late.text)), { text: "browsed late", failed: false });
    assert.deepEqual(ran, ["bare", "quick", "late"]);
  });

  // (fails before: yes — the outside review's "own: true leaks & endsWith race": its turn's end, come before the hand-back,
  // only told its run to stop, so a call still at work as its clock ran out was handed back and kept, with nothing left
  // to stop or forget it — the sweep never visits a chat with no server at the door)
  test("a call whose turn ends before its hand-back fails with the turn's end, kept by nobody: its run told to stop, no wait finds it", async () => {
    const handed = createHandedCalls();
    const over = new AbortController();
    /** @type {AbortSignal[]} */
    const told = [];
    // A tool whose card went up, slow to stop once told, as one at work is.
    const run = (/** @type {AbortSignal} */ sig, /** @type {(up: boolean) => void} */ card) => {
      told.push(sig);
      card(true);
      return new Promise((ok) => setTimeout(() => ok("browsed"), 150));
    };
    const call = { server: "filament", tool: "browser", args: {}, own: true };
    const going = handed.hand("chat-own", call, run, { endsWith: over.signal, handBackMs: 50, onceAsked: true });
    setTimeout(() => over.abort(new Error("the agent's turn ended")), 10);
    await assert.rejects(going, /the agent's turn ended/);
    // One that comes once its turn is over, the same.
    await assert.rejects(handed.hand("chat-own", call, run, { endsWith: over.signal, handBackMs: 50, onceAsked: true }), /the agent's turn ended/);
    assert.deepEqual(told.map((s) => s.aborted), [true, true], "each run told to stop");
    assert.equal(handed.atWork("chat-own"), false, "nothing held at work");
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(handed.atWork("chat-own"), false);
  });
});

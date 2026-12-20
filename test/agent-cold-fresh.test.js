// A coding agent's session whose cache went cold (the owner's of 12-19: "coding agent sessions whose cache has expired
// and needs to be resumed should start a fresh session with instant fold. add a switch for this in experimental and keep
// it on by default. turning it off would keep the current behavior"): with Settings › Experimental › Start fresh after a
// cold cache on, room is made on Filament's copy and the message starts a fresh session from it — after a break, and
// back on an agent whose own session went cold meanwhile; a chat within the instant line whole goes on as it stands. Off,
// the session goes on as it stands.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, startApp } from "./helpers/app.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";
import { removeDirs } from "./helpers/wait.js";

describe("a coding agent's session whose cache went cold", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-agent-cold-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_CALLS: join(root, "calls.jsonl"), FAKE_ACP_LOG: join(root, "prompts.jsonl"), FAKE_ACP_SESSION_CAPS: "resume,close" };
        const agent = (/** @type {string} */ id) => ({ id, name: id, type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env, cwdDefault: projDir, permissions: "allow-all", hints: false } });
        cfg.upstreams = [agent("ag"), agent("bg")];
        cfg.routes = [
          { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
          { match: "bg/*", upstream: "bg", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
  });
  /** A chat of ag's: `instantTokens` its instant line. @param {number} instantTokens */
  const open = async (instantTokens) => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-a", preset: "plain", settings: { context: { compaction: { instantTokens } } } } });
    assert.equal(created.status, 200, await created.clone().text());
    return String((await created.json()).id);
  };
  /** A message as the page sends it — `model`, switched to with it, sent as it is past the switch's card —: its answer
   *  and what its turn noted. @param {string} id @param {string} content @param {string} [model] */
  const send = async (id, content, model) => {
    const body = model ? { stream: false, content, settingsPatch: { model: { name: model } }, sendAsIs: true } : { stream: false, content };
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body });
    const reply = /** @type {any} */ (await r.json().catch(() => null));
    const rid = r.headers.get("x-filament-request-id");
    const rec = r.status === 200 && rid ? await shim.record(rid) : null;
    return { status: r.status, body: reply, notes: /** @type {string[]} */ ([...(rec?.priorChanges || []), ...(rec?.changes || [])]) };
  };
  /** Every turn of the chat ended `minutes` earlier. @param {string} id @param {number} minutes */
  const age = (id, minutes) => /** @type {any} */ (shim.app.memory.archive).db.prepare("UPDATE turns SET started_at = started_at - ?, ended_at = ended_at - ? WHERE chain_id = ?").run(minutes * 60_000, minutes * 60_000, id);
  /** @param {Record<string, boolean>} set */
  const experimental = async (set) => assert.equal((await shim.api("/api/config/fields", { method: "PATCH", body: { set } })).status, 200);
  /** The prompts the agents heard, each with its session. @returns {{ sessionId: string, text: string }[]} */
  const prompts = () => readFileSync(join(root, "prompts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  /** The prompt whose words start so. @param {string} head */
  const heard = (head) => prompts().findLast((p) => String(p.text).startsWith(head)) || null;
  /** A chat whose turns weigh past a 500-token instant line, its agent holding 40,000 tokens, idle 61 minutes. */
  const cooled = async () => {
    const id = await open(500);
    assert.equal((await send(id, `one ~holds 5000 ${"words ".repeat(800)}`)).status, 200);
    assert.equal((await send(id, "two ~holds 40000")).status, 200);
    age(id, 61);
    return id;
  };

  // (fails before: yes — the card recommended Send it as it is, its question no fresh start)
  test("the card asks a fresh start of it, where Ask before compacting is on", async () => {
    const id = await cooled();
    const asked = await send(id, "three");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion;
    assert.deepEqual([q?.why, q?.fresh, q?.small, q?.reads?.from], ["cold", true, false, "session"], JSON.stringify(q));
    assert.ok(q.ways.includes("fold"), JSON.stringify(q.ways));
  });

  // (fails before: yes — the session went on as it stood, writing all it held to the cache again)
  test("Ask before compacting off: Filament folds its copy, and the message starts a fresh session from it", async () => {
    await experimental({ "experimental.askCompaction": false });
    try {
      const id = await cooled();
      const before = heard("two ~holds 40000");
      const went = await send(id, "three");
      assert.equal(went.status, 200, JSON.stringify(went.body));
      assert.ok(went.notes.some((n) => /^compose: asked: room was made by .+, and a fresh session starts from it, as the session's cache went cold, as its card recommends: Settings › Experimental › Ask before compacting is off$/.test(n)), went.notes.join("\n"));
      const three = prompts().at(-1);
      assert.match(String(three?.text), /three$/, "the message went");
      assert.notEqual(three?.sessionId, before?.sessionId, "a fresh session");
    } finally {
      await experimental({ "experimental.askCompaction": true });
    }
  });

  // (fails before: no — it went as it is then too; it guards the switch's off)
  test("Start fresh after a cold cache off: the card recommends Send it as it is, and with no card the session goes on as it stands", async () => {
    await experimental({ "experimental.freshAfterCold": false });
    try {
      const id = await cooled();
      const asked = await send(id, "three");
      const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion;
      assert.deepEqual([asked.status, q?.why, q?.fresh], [409, "cold", undefined], JSON.stringify(asked.body));
      await experimental({ "experimental.askCompaction": false });
      const before = heard("two ~holds 40000");
      const went = await send(id, "three");
      assert.equal(went.status, 200, JSON.stringify(went.body));
      assert.ok(went.notes.includes("compose: asked: the message went as the chat stands after its cache went cold, as its card recommends: Settings › Experimental › Ask before compacting is off"), went.notes.join("\n"));
      assert.equal(prompts().at(-1)?.sessionId, before?.sessionId, "the same session");
      assert.equal(prompts().at(-1)?.text, "three");
    } finally {
      await experimental({ "experimental.freshAfterCold": true, "experimental.askCompaction": true });
    }
  });

  // (fails before: yes — its question said no fresh start; the session went on as it stands then too, which this guards)
  // (changed in the open: the P0 handoff's coldbudget — what the agent says it holds decides, not the copy alone: it
  // holds 15,000 here, within the 20,000 line; 40,000 below)
  test("what the agent holds within the instant line, the session goes on as it stands", async () => {
    const id = await open(20_000);
    assert.equal((await send(id, "one")).status, 200);
    assert.equal((await send(id, "two ~holds 15000")).status, 200);
    age(id, 61);
    const asked = await send(id, "three");
    const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion;
    assert.deepEqual([asked.status, q?.why, q?.fresh, q?.small], [409, "cold", true, true], JSON.stringify(asked.body));
    await experimental({ "experimental.askCompaction": false });
    try {
      const before = heard("two ~holds 15000");
      const went = await send(id, "three");
      assert.equal(went.status, 200, JSON.stringify(went.body));
      assert.ok(went.notes.includes("compose: asked: the session went on as it stands after its cache went cold: what it holds is within the instant line, or no more than a fresh session would write, as its card recommends: Settings › Experimental › Ask before compacting is off"), went.notes.join("\n"));
      assert.equal(prompts().at(-1)?.sessionId, before?.sessionId, "the same session");
    } finally {
      await experimental({ "experimental.askCompaction": true });
    }
  });

  // (fails before: yes — the copy within the instant line whole was all that was weighed: the session went on, reading
  // all 40,000 tokens it held again at the full price, where a fresh one would write the small copy)
  test("what the agent holds past the instant line and more than a fresh session would write: a fresh session starts from the copy", async () => {
    const id = await open(20_000);
    assert.equal((await send(id, "one")).status, 200);
    assert.equal((await send(id, "two ~holds 40000")).status, 200);
    age(id, 61);
    const asked = await send(id, "three");
    const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion;
    assert.deepEqual([asked.status, q?.why, q?.fresh, q?.small], [409, "cold", true, false], JSON.stringify(asked.body));
    await experimental({ "experimental.askCompaction": false });
    try {
      const before = heard("two ~holds 40000");
      const went = await send(id, "three");
      assert.equal(went.status, 200, JSON.stringify(went.body));
      assert.ok(went.notes.some((n) => /^compose: asked: room was made by .+, and a fresh session starts from it, as the session's cache went cold/.test(n)), went.notes.join("\n"));
      assert.notEqual(prompts().at(-1)?.sessionId, before?.sessionId, "a fresh session");
    } finally {
      await experimental({ "experimental.askCompaction": true });
    }
  });

  // (fails before: yes — back on ag, its own session went on, writing all it held to the cache again)
  test("back on an agent whose own session went cold meanwhile: a fresh session from Filament's copy; warm, or with the switch off, its own goes on", async () => {
    /** A chat on ag, then bg; back on ag after `minutes`. @param {number} minutes */
    const back = async (minutes) => {
      const id = await open(20_000);
      assert.equal((await send(id, "one")).status, 200);
      const first = heard("one");
      age(id, minutes);
      assert.equal((await send(id, "two", "bg/fake-a")).status, 200);
      const moved = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { model: { name: "ag/fake-a" } } } });
      assert.equal(moved.status, 200, await moved.clone().text());
      // What the composer says the next turn does, as the send will do it.
      const next = /** @type {any} */ (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/switch/next`)).json()).move;
      const went = await send(id, "three", "ag/fake-a");
      assert.equal(went.status, 200, JSON.stringify(went.body));
      return { first, went, next, last: prompts().at(-1) };
    };
    const cold = await back(61);
    assert.notEqual(cold.last?.sessionId, cold.first?.sessionId, "a fresh session");
    // (fails before: yes — the review of 12-19: the move said ag went on in its session, handed the turns it missed)
    assert.notEqual(cold.next?.way, "resume", JSON.stringify(cold.next));
    assert.ok(cold.went.notes.some((n) => n.includes("and ag's own session of this chat went cold meanwhile (Start fresh after a cold cache is on), so this turn starts a fresh agent session")), cold.went.notes.join("\n"));
    const warm = await back(30);
    assert.equal(warm.last?.sessionId, warm.first?.sessionId, "within the hour: its own session goes on");
    assert.equal(warm.next?.way, "resume", JSON.stringify(warm.next));
    await experimental({ "experimental.freshAfterCold": false });
    try {
      const off = await back(61);
      assert.equal(off.last?.sessionId, off.first?.sessionId, "the switch off: its own session goes on");
      assert.equal(off.next?.way, "resume", JSON.stringify(off.next));
    } finally {
      await experimental({ "experimental.freshAfterCold": true });
    }
  });
});

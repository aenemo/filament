// A coding agent's session going on with another of its models (the owner's of 12-19: "Changing the model on the same
// agent and account (Claude Code Sonnet to Opus, say) is not a handoff today … yeah use the handoff strategy, warm cache
// summary and then fold"): no model reads another's cache, so past the instant line room is made first — the agent's
// own summary while its cache is warm, written on the model the session ran on — and the message goes to a fresh
// session on the new model; within the line the session goes on as it is.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, startApp } from "./helpers/app.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";
import { takeShellExits, tellLater } from "../src/adapters/tools/hands.js";
import { removeDirs, until } from "./helpers/wait.js";

describe("a coding agent's model changed on its session", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-agent-model-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_CALLS: join(root, "calls.jsonl"), FAKE_ACP_LOG: join(root, "prompts.jsonl"), FAKE_ACP_SESSION_CAPS: "resume,close" };
        // An agent whose summary waits for the gate's file.
        const gated = { ...env, FAKE_ACP_SUMMARY_GATE: join(root, "summary-gate") };
        cfg.upstreams = [
          { id: "ag", name: "ag", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "sg", name: "sg", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env: gated, cwdDefault: projDir, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = [
          { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
          { match: "sg/*", upstream: "sg", upstreamModel: "{1}", enabled: true },
          // A route that renders a mode with the model, as a permissions preset does.
          { match: "agm/*", upstream: "ag", upstreamModel: "{1}@ask", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
  });
  /** A chat of the agent's on fake-a: `instantTokens` its instant line. @param {number} instantTokens @param {string} [agent] */
  const open = async (instantTokens, agent = "ag") => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: `${agent}/fake-a`, preset: "plain", settings: { context: { compaction: { instantTokens } } } } });
    assert.equal(created.status, 200, await created.clone().text());
    return String((await created.json()).id);
  };
  /** A message as the page sends it: its answer, and what its turn noted. @param {string} id @param {string} content */
  const send = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, content } });
    const body = /** @type {any} */ (await r.json().catch(() => null));
    const rid = r.headers.get("x-filament-request-id");
    const rec = r.status === 200 && rid ? await shim.record(rid) : null;
    return { status: r.status, body, notes: /** @type {string[]} */ ([...(rec?.priorChanges || []), ...(rec?.changes || [])]) };
  };
  /** @param {string} id @param {any} patch */
  const patch = async (id, patch) => {
    const set = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch } });
    assert.equal(set.status, 200, await set.clone().text());
  };
  /** @param {boolean} on */
  const askHandoff = async (on) => assert.equal((await shim.api("/api/config/fields", { method: "PATCH", body: { set: { "experimental.askHandoff": on } } })).status, 200);
  /** The prompts the agent heard, each with its session and model. @returns {{ sessionId: string, model: string | null, text: string }[]} */
  const prompts = () => readFileSync(join(root, "prompts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  /** The prompt whose words start so. @param {string} head */
  const heard = (head) => prompts().findLast((p) => String(p.text).startsWith(head)) || null;
  /** A chat whose turns since its head weigh past a 500-token instant line, the agent holding 40,000 tokens, its model then changed. */
  const grown = async (agent = "ag") => {
    const id = await open(500, agent);
    assert.equal((await send(id, `one ~holds 5000 ${"words ".repeat(800)}`)).status, 200);
    assert.equal((await send(id, "two ~holds 40000")).status, 200);
    await patch(id, { model: { name: `${agent}/fake-b` } });
    return id;
  };
  /** The chat's wake, as Filament sends it once its command `bg` ended: its answer, and what its turn noted. @param {string} id @param {string} bg */
  const wake = async (id, bg) => {
    tellLater({ session: id, agent: null }, { id: bg, command: "npm test", code: 0, text: `[Filament: your background command ${bg} ended: \`npm test\` exited with code 0 after 1s.]` }, { now: false });
    try {
      const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "", wake: true, stream: false } });
      const body = /** @type {any} */ (await r.json().catch(() => null));
      const rid = r.headers.get("x-filament-request-id");
      const rec = r.status === 200 && rid ? await shim.record(rid) : null;
      return { status: r.status, body, notes: /** @type {string[]} */ ([...(rec?.priorChanges || []), ...(rec?.changes || [])]) };
    } finally {
      takeShellExits({ session: id, agent: null });
    }
  };

  // (fails before: yes — the session went on with the new model, which wrote all it held to its cache, unasked)
  test("past the instant line, Ask before a handoff on: the card asks, naming both models and the agent's own summary", async () => {
    await askHandoff(true);
    const id = await grown();
    const asked = await send(id, "three");
    assert.equal(asked.status, 409, JSON.stringify(asked.body));
    const q = asked.body?.errorBody?.resumeQuestion ?? asked.body?.resumeQuestion;
    assert.deepEqual([q?.why, q?.from, q?.to, q?.reads?.from], ["model", "fake-a", "fake-b", "session"], JSON.stringify(q));
    assert.ok(q.ways.includes("way:self"), JSON.stringify(q.ways));
    assert.match(String(asked.body.error), /^You changed .+'s model from fake-a to fake-b\. A model reads nothing of another's cache, so going on writes all .+ to the new model's cache at a write's price; making room first leaves less to write\..* Send it as it is, or make room first\?$/);
  });

  // (fails before: yes — as above, with nothing chosen in the card's place)
  test("past the instant line, Ask before a handoff off: the agent writes the summary on the model it ran on, and the message starts a fresh session on the new one", async () => {
    await askHandoff(false);
    try {
      const id = await grown();
      const before = heard("two ~holds 40000");
      assert.equal(before?.model, "fake-a", JSON.stringify(before));
      const went = await send(id, "three");
      assert.equal(went.status, 200, JSON.stringify(went.body));
      assert.ok(went.notes.includes("compose: asked: room was made by the agent writing Filament's summary, as its card recommends: Settings › Experimental › Ask before a handoff is off"), went.notes.join("\n"));
      const summary = prompts().findLast((p) => p.sessionId === before?.sessionId && !String(p.text).startsWith("two"));
      assert.equal(summary?.model, "fake-a", `the summary is written on the old model, from its cache: ${JSON.stringify(summary)}`);
      // The fresh session's first prompt carries the copy it is seeded with, the message last.
      const three = prompts().at(-1);
      assert.match(String(three?.text), /three$/, "the message went");
      assert.notEqual(three?.sessionId, before?.sessionId, "a fresh session");
      assert.equal(three?.model, "fake-b");
    } finally {
      await askHandoff(true);
    }
  });

  // (fails before: yes — the review of 12-19: a wake after the change went on in the session, which wrote all it held to
  // the new model's cache)
  test("a wake after the change, past the instant line: room made as its card recommends, whatever Ask before a handoff says, and a fresh session on the new model", async () => {
    await askHandoff(true);
    const id = await grown();
    const before = heard("two ~holds 40000");
    const woke = await wake(id, "bg_m");
    assert.equal(woke.status, 200, JSON.stringify(woke.body));
    assert.ok(woke.notes.includes("compose: asked: room was made by the agent writing Filament's summary, as its card recommends: nobody attends the wake"), woke.notes.join("\n"));
    const summary = prompts().findLast((p) => p.sessionId === before?.sessionId && !String(p.text).startsWith("two"));
    assert.equal(summary?.model, "fake-a", `the summary is written on the old model, from its cache: ${JSON.stringify(summary)}`);
    const woken = prompts().at(-1);
    assert.match(String(woken?.text), /bg_m/, "the wake went");
    assert.notEqual(woken?.sessionId, before?.sessionId, "a fresh session");
    assert.equal(woken?.model, "fake-b");
    // The wake took the room made for it: the next goes, held back by none.
    const again = await wake(id, "bg_m2");
    assert.equal(again.status, 200, JSON.stringify(again.body));
  });

  // (fails before: yes — as above: no room was made, so none could be stopped)
  test("a wake whose room the person stopped: no turn goes, and the wake waits for the chat's next message", async () => {
    const id = await grown("sg");
    const before = heard("two ~holds 40000");
    const going = wake(id, "bg_s");
    await until(() => prompts().some((p) => p.sessionId === before?.sessionId && String(p.text).startsWith("[Filament: this conversation has reached its compaction line.")), "the summary being written");
    const stop = await shim.api(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    // The agent's summary ends; what it wrote after the Stop is not taken.
    writeFileSync(join(root, "summary-gate"), "");
    const woke = await going;
    assert.equal(woke.status, 409, JSON.stringify(woke.body));
    assert.deepEqual([woke.body?.wake, woke.body?.error], ["stopped", "the person stopped the room made for the wake: the chat's next message carries it"], JSON.stringify(woke.body));
    assert.ok(!prompts().some((p) => String(p.text).includes("bg_s")), "the wake did not go");
  });

  // (fails before: yes — the review of 12-19: a person's message while Filament made a wake's room was refused, "another
  // message is already making room in this chat"; and a Stop from the Compaction pane left the room's hold, which asked
  // the wake again once it ended, and made the room again)
  // (changed in the open: a message sent while room is made waits for it, said as compacting, and goes on what it
  // leaves — here the room is stopped from the Compaction pane while it waits, so it is asked its own card)
  test("while a wake's room is made, a person's message waits for it; stopped from the Compaction pane, the message is asked its own card and the next wake goes", async () => {
    rmSync(join(root, "summary-gate"), { force: true });
    await askHandoff(true);
    const id = await grown("sg");
    const before = heard("two ~holds 40000");
    const going = wake(id, "bg_p");
    await until(() => prompts().some((p) => p.sessionId === before?.sessionId && String(p.text).startsWith("[Filament: this conversation has reached its compaction line.")), "the summary being written");
    const typing = send(id, "hello");
    const waits = async () => (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript?limit=1`)).json()).live?.phase?.kind === "compacting";
    await until(waits, "the message waiting, said as compacting");
    const stop = await shim.api(`/api/sessions/${encodeURIComponent(id)}/compact/stop`, { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
    writeFileSync(join(root, "summary-gate"), "");
    const typed = await typing;
    const q = typed.body?.errorBody?.resumeQuestion ?? typed.body?.resumeQuestion;
    assert.deepEqual([typed.status, q?.why], [409, "model"], JSON.stringify(typed.body));
    const woke = await going;
    assert.deepEqual([woke.status, woke.body?.wake], [409, "stopped"], JSON.stringify(woke.body));
    // Nothing holds the room for it: the next wake goes, its room made.
    const again = await wake(id, "bg_p2");
    assert.equal(again.status, 200, JSON.stringify(again.body));
  });

  // (fails before: no — it went as it is then too; it guards the line)
  test("within the instant line the session goes on with the new model as it is, unasked", async () => {
    const id = await open(20_000);
    assert.equal((await send(id, "one ~holds 5000")).status, 200);
    const before = heard("one ~holds 5000");
    await patch(id, { model: { name: "ag/fake-b" } });
    const went = await send(id, "two");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    const two = heard("two");
    assert.equal(two?.sessionId, before?.sessionId, "the same session");
    assert.equal(two?.model, "fake-b");
  });

  // (fails before: yes — the review of 12-19: the mode a model's name carries read as another model, so past the instant
  // line every turn asked, and with the card off made room and started a fresh session)
  test("a model whose name carries a mode is the same model at every turn: nothing asks, and the session goes on", async () => {
    await askHandoff(true);
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "agm/fake-a", preset: "plain", settings: { context: { compaction: { instantTokens: 500 } } } } });
    assert.equal(created.status, 200, await created.clone().text());
    const id = String((await created.json()).id);
    assert.equal((await send(id, `one ~holds 5000 ${"words ".repeat(800)}`)).status, 200);
    const first = prompts().at(-1);
    const went = await send(id, "two");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.equal(prompts().at(-1)?.sessionId, first?.sessionId, "the same session");
  });
});

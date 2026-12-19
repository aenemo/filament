// A coding agent's session going on with another of its models (the owner's of 12-19: "Changing the model on the same
// agent and account (Claude Code Sonnet to Opus, say) is not a handoff today … yeah use the handoff strategy, warm cache
// summary and then fold"): no model reads another's cache, so past the instant line room is made first — the agent's
// own summary while its cache is warm, written on the model the session ran on — and the message goes to a fresh
// session on the new model; within the line the session goes on as it is.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, startApp } from "./helpers/app.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";
import { removeDirs } from "./helpers/wait.js";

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
        cfg.upstreams = [{ id: "ag", name: "ag", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env, cwdDefault: projDir, permissions: "allow-all", hints: false } }];
        cfg.routes = [
          { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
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
  /** A chat of the agent's on fake-a: `instantTokens` its instant line. @param {number} instantTokens */
  const open = async (instantTokens) => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-a", preset: "plain", settings: { context: { compaction: { instantTokens } } } } });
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
  const grown = async () => {
    const id = await open(500);
    assert.equal((await send(id, `one ~holds 5000 ${"words ".repeat(800)}`)).status, 200);
    assert.equal((await send(id, "two ~holds 40000")).status, 200);
    await patch(id, { model: { name: "ag/fake-b" } });
    return id;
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

// Reset (the owner's of 12-19: "a slash command called reset and also a small reset button inside context popover … create
// a handoff with our desired strategies … a new session in coding agents so that the context is not bloated with skills
// that get's reloaded after every compaction"): a coding agent's next turn starts a fresh session from Filament's copy,
// by a handoff's order — the copy whole within the instant line, else the agent's summary from its warm cache, the
// instant fold, the side model's, the fold — with Undo on a compaction it made. Filament's own agent has none.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, startApp } from "./helpers/app.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";
import { removeDirs, until } from "./helpers/wait.js";

describe("a coding agent's session reset", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-agent-reset-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_CALLS: join(root, "calls.jsonl"), FAKE_ACP_LOG: join(root, "prompts.jsonl"), FAKE_ACP_SESSION_CAPS: "resume,close" };
        // An agent that compacts its own session once the gate's file is there.
        const gated = { ...env, FAKE_ACP_CALLS: join(root, "gated-calls.jsonl"), FAKE_ACP_CLAUDE: "1", FAKE_ACP_OWN_COMPACT: "1", FAKE_ACP_OWN_COMPACT_GATE: join(root, "gate") };
        cfg.upstreams = [
          { id: "ag", name: "ag", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "agg", name: "agg", type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env: gated, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "m", name: "m", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: "s", enabled: true },
        ];
        cfg.routes = [
          { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
          { match: "agg/*", upstream: "agg", upstreamModel: "{1}", enabled: true },
          { match: "m-1", upstream: "m", upstreamModel: "{model}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
  });
  /** A chat on `model`: `instantTokens` its instant line. @param {number} instantTokens @param {string} [model] */
  const open = async (instantTokens, model = "ag/fake-a") => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain", settings: { context: { compaction: { instantTokens } } } } });
    assert.equal(created.status, 200, await created.clone().text());
    return String((await created.json()).id);
  };
  /** A message as the page sends it: its answer and what its turn noted. @param {string} id @param {string} content */
  const send = async (id, content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, content } });
    const body = /** @type {any} */ (await r.json().catch(() => null));
    const rid = r.headers.get("x-filament-request-id");
    const rec = r.status === 200 && rid ? await shim.record(rid) : null;
    return { status: r.status, body, notes: /** @type {string[]} */ ([...(rec?.priorChanges || []), ...(rec?.changes || [])]) };
  };
  /** The context popover's Reset, as the page asks it. @param {string} id */
  const reset = async (id) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/reset`, { method: "POST", body: {} });
    return { status: r.status, body: /** @type {any} */ (await r.json()) };
  };
  /** Every turn of the chat ended `minutes` earlier. @param {string} id @param {number} minutes */
  const age = (id, minutes) => /** @type {any} */ (shim.app.memory.archive).db.prepare("UPDATE turns SET started_at = started_at - ?, ended_at = ended_at - ? WHERE chain_id = ?").run(minutes * 60_000, minutes * 60_000, id);
  /** The prompts the agent heard, each with its session. @returns {{ sessionId: string, text: string }[]} */
  const prompts = () => readFileSync(join(root, "prompts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  /** The prompt whose words start so. @param {string} head */
  const heard = (head) => prompts().findLast((p) => String(p.text).startsWith(head)) || null;
  /** A chat whose turns weigh past a 500-token instant line, its agent holding 40,000 tokens. */
  const grown = async () => {
    const id = await open(500);
    assert.equal((await send(id, `one ~holds 5000 ${"words ".repeat(800)}`)).status, 200);
    assert.equal((await send(id, "two ~holds 40000")).status, 200);
    return id;
  };

  // (fails before: yes — /reset went to the agent as typed)
  test("/reset in a small chat: the next turn starts a fresh session from the copy whole, once", async () => {
    const id = await open(20_000);
    assert.equal((await send(id, "one")).status, 200);
    const first = heard("one");
    const typed = await send(id, "/reset");
    assert.equal(typed.status, 200, JSON.stringify(typed.body));
    assert.match(JSON.stringify(typed.body), /\*\*Reset\.\*\* .+'s next turn starts a fresh session from Filament's copy of the chat whole, as it is within your instant line\./);
    assert.equal(heard("/reset"), null, "nothing went to the agent");
    const went = await send(id, "two");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    const two = prompts().at(-1);
    assert.notEqual(two?.sessionId, first?.sessionId, "a fresh session");
    assert.match(String(two?.text), /one[\s\S]*two$/, "the copy whole, the message last");
    assert.ok(went.notes.some((n) => n.includes("you reset ") && n.includes("so this turn starts a fresh agent session from Filament's copy of the chat, earlier turns carried as Whole (a reset starts from the copy whole)")), went.notes.join("\n"));
    assert.equal((await send(id, "three")).status, 200);
    assert.equal(prompts().at(-1)?.sessionId, two?.sessionId, "the mark taken: the fresh session goes on");
  });

  // (fails before: yes — no such route)
  test("past the line with its cache warm: the agent writes Filament's summary from it, and the next turn starts fresh from it; Undo brings the session back", async () => {
    const id = await grown();
    const before = heard("two ~holds 40000");
    const r = await reset(id);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.way, "way:self", JSON.stringify(r.body));
    assert.match(r.body.note, /^room was made by the agent writing Filament's summary, and .+'s next turn starts a fresh session from it; Undo on its row brings the session back$/);
    assert.ok(r.body.boundary, "the compaction's row, for the page to place");
    assert.equal(prompts().findLast((p) => p.sessionId === before?.sessionId && !String(p.text).startsWith("two"))?.sessionId, before?.sessionId, "the summary written in the old session, from its cache");
    assert.equal((await send(id, "three")).status, 200);
    assert.notEqual(prompts().at(-1)?.sessionId, before?.sessionId, "a fresh session");

    const again = await grown();
    const kept = heard("two ~holds 40000");
    const made = await reset(again);
    const undone = await shim.api(`/api/sessions/${encodeURIComponent(again)}/compactions/${made.body.compaction.id}/undo`, { method: "POST", body: {} });
    assert.equal(undone.status, 200, await undone.clone().text());
    assert.equal((await send(again, "three")).status, 200);
    assert.equal(prompts().at(-1)?.sessionId, kept?.sessionId, "undone: the session goes on");
  });

  // (fails before: yes — as above)
  test("past the line with its cache cold: Filament's fold, then a fresh session", async () => {
    const id = await grown();
    age(id, 61);
    const before = heard("two ~holds 40000");
    const r = await reset(id);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.way, "fold", JSON.stringify(r.body));
    assert.equal(r.body.compaction?.method, "fold");
    const went = await send(id, "three");
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.notEqual(prompts().at(-1)?.sessionId, before?.sessionId, "a fresh session");
  });

  // (fails before: yes — as above)
  test("Filament's own agent, and a chat whose agent ran no turn yet, have nothing to reset", async () => {
    const loop = await reset(await open(20_000, "m-1"));
    assert.equal(loop.status, 400);
    assert.match(String(loop.body.error), /^Reset starts a coding agent's session afresh: this chat runs on Filament's own agent/);
    const none = await reset(await open(20_000));
    assert.equal(none.status, 409);
    assert.match(String(none.body.error), /^nothing to reset: .+ has no session of this chat yet/);
  });

  // (fails before: yes — the review of 12-19: a Reset while a compaction was written took that compaction's refusal for a
  // way that failed, struck every way, and left the mark that starts the next turn fresh)
  test("a Reset while a compaction is written is refused, and leaves the session as it was", async () => {
    const id = await open(500, "agg/fake-a");
    assert.equal((await send(id, "one")).status, 200);
    const going = shim.api(`/api/sessions/${encodeURIComponent(id)}/compact`, { method: "POST", body: { way: "own" } });
    const calls = () => readFileSync(join(root, "gated-calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    await until(() => calls().some((c) => c.method === "own compact"), "the agent compacting");
    const r = await reset(id);
    assert.deepEqual([r.status, r.body.error], [409, "a compaction is being written for this session; reset when it ends"]);
    writeFileSync(join(root, "gate"), "");
    assert.equal((await going).status, 200);
    const two = await send(id, "two");
    assert.equal(two.status, 200, JSON.stringify(two.body));
    assert.ok(!two.notes.some((n) => n.includes("you reset ")), `no mark: ${two.notes.join("\n")}`);
  });
});

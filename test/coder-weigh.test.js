// @ts-check
// The forked steer for coding agents (k16, the parity contract's MT-20): a note the person asks a fork to weigh while
// Claude works goes first to a fork of Claude's session — opened as the session was, so it reads its cache, but at an
// address of Filament's of its own, reading alone —, whose verdict Filament acts on as the loop's fork's: a correction
// goes in as the note, a question is answered under it, more work is planned and written to the agent. Its Stop hook
// holds the turn for the verdict. Claude-shaped fake: fixtures/fake-acp-agent.mjs `~cached ~queue`, whose session forks
// as claude-agent-acp 0.93.0 forks one, open at once with what the fork request carries.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FAKE_ACP_AGENT, parseSse, startApp } from "./helpers/app.js";
import { callsIn } from "./helpers/fake-calls.js";
import { removeDirs, until } from "./helpers/wait.js";
import { forkGiven } from "../src/adapters/agents/acp/sessions.js";
import { createAgentRun } from "../src/app/agent-run.js";
import { WEIGH_READ_REFUSED, WEIGH_REFUSAL } from "../src/adapters/agents/turn-bridge.js";
import { weighingRefusal } from "../src/app/agent-tools.js";
import { FORK_REFUSALS, WEIGH_REFUSALS } from "../src/app/agent/tools.js";
import { CODER_STEER_FORK_NOTE, coderForkPrompt, coderSteerGate, readVerdict } from "../src/app/agent/steer-fork.js";
import { STEER_FORK_NOTE, STEER_FORK_VERDICTS } from "../src/app/agent/subagents.js";
import { NODE } from "./helpers/runtime.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

describe("what a coding agent's fork is given and may do (k16)", () => {
  /** @param {string} url */
  const meta = (url) => {
    const hooks = { Stop: [{ hooks: [{ type: "http", url: `${url}/hooks/Stop`, timeout: 600 }] }] };
    return { additionalDirectories: ["/x"], _meta: { systemPrompt: { append: "words" }, claudeCode: { options: { settings: { a: 1, hooks, env: { K: "v" } } } } } };
  };
  test("a fork's servers and options are its session's, Filament's own server and hooks at an address of its own", () => {
    const url = "http://127.0.0.1:9/mcp/aaaaaaaaaaaaaaaaaaaaaaaa";
    const other = { name: "docs", command: "docs-server", args: [], env: [] };
    const got = /** @type {NonNullable<ReturnType<typeof forkGiven>>} */ (forkGiven({ mcpServers: [other, { type: "http", name: "filament", url, headers: [] }], sessionMeta: meta(url) }));
    assert.match(got.token, /^[0-9a-f]{24}$/);
    assert.notEqual(got.token, "aaaaaaaaaaaaaaaaaaaaaaaa");
    const fork = `http://127.0.0.1:9/mcp/${got.token}`;
    assert.deepEqual(got.mcpServers, [other, { type: "http", name: "filament", url: fork, headers: [] }]);
    assert.equal(got.sessionMeta._meta.claudeCode.options.settings.hooks.Stop[0].hooks[0].url, `${fork}/hooks/Stop`);
    assert.deepEqual(got.sessionMeta._meta.systemPrompt, { append: "words" }, "the session's own words: its cache");
    assert.deepEqual(got.sessionMeta.additionalDirectories, ["/x"]);
    assert.deepEqual(got.sessionMeta._meta.claudeCode.options.settings.env, { K: "v" });
    // Through the relay over stdio: its variable carries the fork's address.
    const relayed = /** @type {any} */ (forkGiven({ mcpServers: [{ name: "filament", command: "node", args: ["relay.js"], env: [{ name: "FILAMENT_RELAY_ADDRESS", value: url }] }], sessionMeta: null }));
    assert.equal(relayed.mcpServers[0].env.find((/** @type {any} */ e) => e.name === "FILAMENT_RELAY_ADDRESS").value, `http://127.0.0.1:9/mcp/${relayed.token}`);
    // Hooks only where the session's options carry them.
    const bare = { _meta: { claudeCode: { options: { settings: { a: 1 } } } } };
    assert.equal(/** @type {any} */ (forkGiven({ mcpServers: [{ type: "http", name: "filament", url, headers: [] }], sessionMeta: bare })).sessionMeta._meta.claudeCode.options.settings.hooks, undefined);
    assert.equal(forkGiven({ mcpServers: [other], sessionMeta: meta(url) }), null, "no address of Filament's own to give it one");
  });

  test("of Filament's own tools a fork that weighs calls those that only read; the rest in the words the loop's fork is answered", () => {
    for (const name of ["filament_memory_search", "filament_memory_grep", "filament_memory_load", "filament_memory_sessions", "filament_recall", "skill", "visual_guide"]) assert.equal(weighingRefusal(name), null, name);
    assert.equal(weighingRefusal("tasks"), FORK_REFUSALS.tasks);
    assert.equal(weighingRefusal("checklist"), FORK_REFUSALS.plan);
    assert.equal(weighingRefusal("agent"), FORK_REFUSALS.agent);
    assert.equal(weighingRefusal("envelope"), WEIGH_REFUSALS.envelope);
    for (const name of ["filament_memory_remember", "background_command", "artifact", "Read", "Edit", "Bash", "browser", "lsp"]) assert.equal(weighingRefusal(name), WEIGH_REFUSAL, name);
  });

  test("its note is the loop's fork's verdicts in its agent's words, read the same way; the loop's note is as it was", () => {
    assert.ok(STEER_FORK_NOTE.endsWith(`${STEER_FORK_VERDICTS}]`));
    assert.ok(CODER_STEER_FORK_NOTE.endsWith(`${STEER_FORK_VERDICTS}]`));
    assert.match(CODER_STEER_FORK_NOTE, /its result is not in your copy/);
    assert.match(CODER_STEER_FORK_NOTE, /Read, Grep and Glob/);
    assert.equal(coderForkPrompt("The person's message, sent while the agent worked:\n\nhi"), `${CODER_STEER_FORK_NOTE}\n\nThe person's message, sent while the agent worked:\n\nhi`);
    assert.deepEqual(readVerdict("Verdict: work\n```json\n[{\"id\": \"docs\", \"name\": \"Read the docs folder\"}]\n```\nLetter: take them after this."), { as: "work", plan: { goal: "", tasks: [{ id: "docs", name: "Read the docs folder" }] }, letter: "take them after this." });
  });

  test("a call's cache counts from when the agent was ready to make it — its run's start, its last step's end, Filament's prompt — never from when it was heard", () => {
    let t = 1000;
    const run = createAgentRun({ publish: () => {}, sink: { breakBlock: () => 0 }, now: () => t });
    t = 61_000;
    run.take({ type: "usage", call: { input: 10, cacheRead: 9000, cacheWrite: 0 } });
    assert.equal(run.lastModelCallAt(), 1000, "heard a long thought after its prompt: its cache's life ran from before");
    run.take({ type: "tool", id: "c1", title: "npm test", kind: "execute", status: "pending", rawInput: { command: "npm test" } });
    t = 70_000;
    run.take({ type: "tool", id: "c1", status: "completed" });
    t = 130_000;
    run.take({ type: "usage", call: { input: 12, cacheRead: 9100, cacheWrite: 0 } });
    assert.equal(run.lastModelCallAt(), 70_000, "the step whose result it carried");
    t = 140_000;
    run.prompted("Filament's words");
    t = 200_000;
    run.take({ type: "usage", call: { input: 14, cacheRead: 9200, cacheWrite: 0 } });
    assert.equal(run.lastModelCallAt(), 140_000);
  });

  test("a fork weighs where the switch is on or the person asked, the agent's newest call read its cache within its life, no compaction since, and a fork carries at most half its line", () => {
    const call = { input: 20, cacheRead: 9000, cacheWrite: 200, ttlMs: 300_000 };
    const ok = { off: false, call, callAt: 1000, compactedAt: 0, window: 200_000, most: 400_000, fork: () => /** @type {true} */ (true), now: 2000 };
    assert.equal(coderSteerGate(ok), true);
    assert.equal(coderSteerGate({ ...ok, off: true }), false);
    assert.equal(coderSteerGate({ ...ok, call: null }), "the agent has made no model call of this turn yet");
    assert.match(String(coderSteerGate({ ...ok, compactedAt: 1500 })), /compacted its session since its newest model call/);
    assert.equal(coderSteerGate({ ...ok, fork: () => "no process of the agent's holds its session open now" }), "no process of the agent's holds its session open now");
    const cold = "the provider's cache has gone cold, or a fork would carry more than half its line";
    assert.equal(coderSteerGate({ ...ok, now: 1000 + 300_000 }), cold);
    assert.equal(coderSteerGate({ ...ok, call: { ...call, ttlMs: undefined }, now: 1000 + 299_000 }), true, "the shorter lifetime where its call said none");
    assert.equal(coderSteerGate({ ...ok, call: { ...call, cacheRead: 0, cacheWrite: 0 } }), cold, "a call that read nothing from the cache nor wrote to it");
    assert.equal(coderSteerGate({ ...ok, call: { ...call, cacheRead: 150_000 } }), cold);
  });
});

describe("a fork of Claude's session weighs the person's note while it works (k16, MT-20)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-coder-weigh-"));
  const folder = join(root, "project");
  /** A folder whose Claude settings keep its hooks out (`disableAllHooks`). */
  const held = join(root, "held");
  const calls = join(root, "calls.jsonl");
  /** What each session the fake opened was given and listed (FAKE_ACP_SEEN). */
  const seen = join(root, "seen.jsonl");
  const gates = join(root, "gates");
  const weighGate = join(root, "weigh-gate");
  /** While this file is there, a fork's hooks reach nobody (FAKE_ACP_FORK_HOOKS_LOST). */
  const hooksLost = join(root, "hooks-lost");
  before(async () => {
    mkdirSync(folder);
    mkdirSync(gates);
    writeFileSync(join(folder, "a.txt"), "a\n");
    mkdirSync(join(held, ".claude"), { recursive: true });
    writeFileSync(join(held, ".claude", "settings.json"), JSON.stringify({ disableAllHooks: true }));
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_CLAUDE: "1", FAKE_ACP_CALLS: calls, FAKE_ACP_SEEN: seen, FAKE_ACP_QUEUE_GATE: gates, FAKE_ACP_SESSION_CAPS: "resume,close,fork,delete", FAKE_ACP_PRE_HOOK: "1", FAKE_ACP_WEIGH_GATE: weighGate, FAKE_ACP_FORK_HOOKS_LOST: hooksLost };
        cfg.upstreams = [{ id: "cc", name: "cc", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env, cwdDefault: folder, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "cc/*", upstream: "cc", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /** A harness session on Claude, in `cwd`, its switch on Auto with `rules`, and `loop`'s other settings. @param {string} [cwd] @param {any[]} [rules] @param {Record<string, unknown>} [loop] */
  const session = async (cwd = folder, rules = [], loop = {}) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd, model: "cc/fake-a", preset: "plain", settings: { loop: { permissions: "auto", rules, ...loop } } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** Every gate shut: each test's steps, and the fork's verdict, wait for their own. */
  const fresh = () => {
    removeTreeSync(gates);
    mkdirSync(gates);
    rmSync(weighGate, { force: true });
  };
  /** Lets a `~queue` turn's step (`q1`, `q2`) or its result (`end`) come. @param {string} g */
  const open = (g) => writeFileSync(join(gates, g), "");
  /** A harness turn, as the page sends one. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { res, runId: String(res.headers.get("x-filament-request-id")) };
  };
  /** @param {string} runId @returns {Promise<any[]>} */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** Until the run has said one event `pick` finds. @param {string} runId @param {(e: any) => boolean} pick @param {string} what */
  const said = (runId, pick, what) => until(async () => (await runEvents(runId)).find(pick) || null, what);
  /** The person's note, weighed aside as the page's Weigh aside first sends it: its id. @param {string} runId @param {string} text */
  const weighed = async (runId, text) => {
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/steer`, { method: "POST", body: { kind: "note", text, from: "chat", weigh: true } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).message.id);
  };
  /** The reply's words. @param {Response} res */
  const words = async (res) => {
    let out = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") out += data.delta?.text ?? "";
    return out;
  };
  /** The turn's record's notes, once written. @param {string} runId */
  const notesOf = async (runId) => {
    const rec = await until(async () => {
      const x = await shim.record(runId);
      return x?.acp?.run ? x : null;
    }, "the turn's record");
    return [...(rec.changes || []), ...(rec.priorChanges || [])].map(String);
  };
  /** The run's start, as the page reads it. @param {string} runId */
  const started = async (runId) => /** @type {any} */ ((await (await shim.api(`/api/runs/${encodeURIComponent(runId)}`)).json()).run ?? null);
  /** The fake's calls of one kind since `from`. @param {number} from @param {string} method */
  const since = (from, method) => callsIn(calls).slice(from).filter((c) => c.method === method);
  /** A hook address's token. @param {string} url */
  const tokenOf = (url) => String(url).replace(/^.*\/mcp\/([^/]+).*$/, "$1");

  // (fails before: yes — neither the active session nor the one left open had a side-question path)
  test("/btw forks Claude while working and while idle without steering or saving a session", async () => {
    fresh();
    writeFileSync(weighGate, "");
    const id = await session();
    const from = callsIn(calls).length;
    const t = await turn(id, "~cached ~queue");
    const ask = () => shim.api(`/api/sessions/${id}/btw`, { method: "POST", body: { prompt: "why? ~forktries" } });
    let live;
    try {
      await said(t.runId, (e) => e.type === "round-cache", "Claude's first call");
      live = await ask();
    } finally {
      for (const g of ["q1", "q2", "end"]) open(g);
    }
    assert.doesNotMatch(await words(t.res), /The answer on the side/);
    for (const res of [live, await ask()]) {
      assert.equal(res.status, 200, await res.clone().text());
      const x = await res.json();
      assert.deepEqual([x.text, x.model, x.upstream, x.usage?.cacheRead], ["The answer on the side.", "fake-a", "cc", 9000]);
    }
    const forks = since(from, "side fork");
    const [parent] = since(from, "session/new");
    assert.equal(forks.length, 2);
    for (const f of forks) {
      assert.equal(f.from, parent.sessionId);
      assert.equal(f.model, "fake-a");
      assert.ok(f.heard.some((/** @type {string} */ p) => p.includes("~queue")));
      assert.ok(!f.heard.some((/** @type {string} */ p) => p.includes("why?")));
      await until(() => since(from, "session/delete").find((c) => c.sessionId === f.sessionId), "side session deleted");
    }
    assert.deepEqual(since(from, "session/fork").map((c) => c.persist), [false, false]);
    assert.equal(since(from, "fork tried").length, 2);
    for (const a of since(from, "fork tried")) assert.deepEqual([a.read, a.edit, a.bash, a.recallError], ["deny", "deny", "deny", true]);
    assert.ok(!(await runEvents(t.runId)).some((e) => e.type === "steer-aside"));
  });

  test("/btw stops only the Claude fork and keeps the original chat open", async () => {
    fresh();
    const id = await session();
    await words((await turn(id, "original")).res);
    const from = callsIn(calls).length;
    const ctrl = new AbortController();
    const req = fetch(shim.url + `/api/sessions/${id}/btw`, { method: "POST", headers: shim.headers, signal: ctrl.signal, body: JSON.stringify({ prompt: "an aside" }) });
    try {
      const fork = await until(() => since(from, "side fork")[0], "Claude question started");
      ctrl.abort();
      await assert.rejects(req, { name: "AbortError" });
      await until(() => since(from, "session/delete").find((c) => c.sessionId === fork.sessionId), "stopped fork released");
      assert.deepEqual(since(from, "weigh fork cancelled").map((c) => c.sessionId), [fork.sessionId]);
      await words((await turn(id, "continue here")).res);
      assert.equal(since(from, "session/new").length, 0);
    } finally {
      writeFileSync(weighGate, "");
    }
  });

  // (fails before: yes — k16, MT-20: a coding agent's turn weighed no note; it went in as one)
  test("a fork of the session, opened as the session was at an address of its own, reads but changes nothing; its Stop hook holds the turn for the verdict, whose plan and letter reach Claude", async () => {
    fresh();
    const id = await session(folder, [{ tool: "read", pattern: "*elsewhere.txt", verdict: "ask" }]);
    const from = callsIn(calls).length;
    const t = await turn(id, "~cached ~queue");
    await said(t.runId, (e) => e.type === "round-cache", "Claude's call, read from its cache");
    assert.equal((await started(t.runId))?.meta?.weighs, true, "the run says it weighs notes aside");
    const note = await weighed(t.runId, "Read the docs folder too. ~more ~forktries");
    await said(t.runId, (e) => e.type === "steer-aside" && e.id === note && e.as === "weighing", "the fork at work");
    await until(() => since(from, "fork tried").length > 0 || null, "the fork's tries");
    const [fork] = since(from, "weigh fork");
    const [opened] = since(from, "session/new");
    const [forked] = since(from, "session/fork");
    assert.equal(fork.from, opened.sessionId, "a fork of the chat's session");
    assert.ok(fork.heard.some((/** @type {string} */ p) => p.includes("~queue")), "what the session heard, as it stood");
    assert.equal(fork.message, "Read the docs folder too. ~more ~forktries");
    // Opened as the session was — its words, its tools held back, its settings —, at an address of its own.
    assert.equal(forked.system, opened.system);
    assert.deepEqual(forked.disallowed, opened.disallowed);
    const hookUrl = (/** @type {any} */ c) => c.settings.hooks.PreToolUse[0].hooks[0].url;
    assert.notEqual(tokenOf(hookUrl(forked)), tokenOf(hookUrl(opened)));
    assert.equal(tokenOf(fork.mcpUrl), tokenOf(hookUrl(forked)), "its tools and its hooks at the same address of its own");
    const tokenless = (/** @type {any} */ c) => JSON.parse(JSON.stringify(c.settings).split(tokenOf(hookUrl(c))).join("T"));
    assert.deepEqual(tokenless(forked), tokenless(opened));
    // On the session's model, in the mode in which its agent asks before it acts (Claude's `default`; this fake offers
    // `agent` and `ask`): what its hooks leave to that ask, Filament refuses — never a mode that asks nobody.
    assert.deepEqual([fork.mode, fork.model], ["agent", "fake-a"]);
    const [tried] = since(from, "fork tried");
    assert.equal(tried.read, "carry on", `a read the chat's switch runs goes on: ${tried.readWhy}`);
    assert.deepEqual([tried.away, tried.awayWhy], ["deny", WEIGH_READ_REFUSED], "one it would ask the person for is refused: the fork asks nobody");
    assert.deepEqual([tried.edit, tried.editWhy], ["deny", WEIGH_REFUSAL]);
    assert.deepEqual([tried.bash, tried.bashWhy], ["deny", WEIGH_REFUSAL]);
    // Filament's own tools its server listed at the fork's address go past Claude's own ask, which Filament refuses a
    // fork: its server answers — reading, and refusing the rest in the loop's fork's words. One it never listed is refused.
    assert.ok(tried.listed.includes("filament_recall") && tried.listed.includes("tasks"), JSON.stringify(tried.listed));
    assert.deepEqual([tried.tasksHook, tried.recallHook], ["allow", "allow"]);
    assert.deepEqual([tried.unlisted, tried.unlistedWhy], ["deny", WEIGH_REFUSAL]);
    assert.equal(tried.tasks, FORK_REFUSALS.tasks);
    assert.equal(tried.recallError, false, `recall reads: ${tried.recall}`);
    const evs = await runEvents(t.runId);
    assert.ok(!evs.some((e) => e.type === "tool-start" && /^wf_/.test(String(e.id))), "none of the fork's calls is the turn's");
    // Claude ends its work while the fork still weighs: its Stop hook waits for the verdict.
    for (const g of ["q1", "q2", "end"]) open(g);
    await until(async () => (await runEvents(t.runId)).some((e) => e.type === "tool-end" && e.id === "q2") || null, "Claude's last step");
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(since(from, "hook").filter((c) => c.sessionId === opened.sessionId && c.event === "Stop"), [], "its Stop hook is held for the verdict");
    writeFileSync(weighGate, "");
    const reply = await words(t.res);
    const aside = await said(t.runId, (e) => e.type === "steer-aside" && e.id === note && e.as !== "weighing", "the verdict");
    assert.equal(aside.as, "work", "its verdict read from its last message, past the words it said before it looked");
    assert.deepEqual(aside.tasks, [{ id: "docs", name: "Read the docs folder" }], "its plan, proposed on the chat's graph");
    assert.match(aside.letter, /^While you worked, the person wrote: "Read the docs folder too\. ~more ~forktries"/);
    assert.ok(since(from, "hook").some((c) => c.sessionId === opened.sessionId && c.event === "Stop"), "its Stop hook answered once the verdict came");
    // The fork's letter, sealed, reached Claude in the same turn: woken with its line, as any letter that lands as it ends.
    assert.match(reply, /this is the one sealed now/);
    await until(() => since(from, "session/delete").some((c) => c.sessionId === forked.sessionId) || null, "the fork let go of");
    const notes = await notesOf(t.runId);
    assert.ok(notes.includes("acp: cc woken in the same turn: 1 message from Filament"), JSON.stringify(notes));
    assert.ok(notes.some((n) => /a fork of cc's session weighs the person's message aside while it works on/.test(n)), JSON.stringify(notes));
    assert.ok(notes.includes("acp: a fork of cc's session weighed the person's notes aside: 9,130 tokens in, 9,000 of them read from the cache, 40 out"), JSON.stringify(notes));
  });

  // (fails before: yes — the same)
  test("Stop stops the fork with the turn: its prompt cancelled, it is let go of, and the run's end says the note unread, as the loop's does", async () => {
    fresh();
    const id = await session();
    const from = callsIn(calls).length;
    const t = await turn(id, "~cached ~queue");
    await said(t.runId, (e) => e.type === "round-cache", "Claude's call, read from its cache");
    const note = await weighed(t.runId, "what does lib/ hold? ~asks");
    await said(t.runId, (e) => e.type === "steer-aside" && e.id === note && e.as === "weighing", "the fork at work");
    await until(() => since(from, "weigh fork")[0] || null, "the fork's prompt");
    const [forked] = since(from, "session/fork");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "stop", text: "", from: "harness" } });
    assert.equal(r.status, 200);
    await words(t.res);
    await until(() => since(from, "weigh fork cancelled")[0] || null, "the fork's prompt cancelled");
    await until(() => since(from, "session/delete").some((c) => c.sessionId === forked.sessionId) || null, "the fork let go of");
    // Unread, so the page sends it as the next message (app.js `agentUnheard`): never lost with its fork.
    await said(t.runId, (e) => e.type === "steer-unread" && (e.ids || []).includes(note), "the note said unread");
    assert.equal((await runEvents(t.runId)).some((e) => e.type === "steer-aside" && e.id === note && /^(correction|question|work)$/.test(e.as)), false, "no verdict of a stopped fork's");
  });

  // (fails before: yes — the fork's list was built from the chat's settings as they stood at the fork: the tools the
  // person switched off since the session opened were missing from it, so its prompt was not the session's and read
  // none of the session's cache)
  test("tools the person switches off while Claude works: the fork is listed the tools its session was listed as it opened", async () => {
    fresh();
    const id = await session();
    const from = callsIn(calls).length;
    const t = await turn(id, "~cached ~queue");
    await said(t.runId, (e) => e.type === "round-cache", "Claude's call, read from its cache");
    const [opened] = since(from, "session/new");
    const listed = callsIn(seen).find((s) => s.what === "open" && s.sessionId === opened.sessionId).tools.map((/** @type {any} */ x) => x.name);
    assert.ok(listed.includes("thread") && listed.includes("flow"), JSON.stringify(listed));
    const off = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { loop: { tools: { thread: false, flow: false } } } } });
    assert.equal(off.status, 200, await off.clone().text());
    await weighed(t.runId, "look at lib/ too ~forktries");
    await until(() => since(from, "fork tried").length > 0 || null, "the fork's tries");
    const [tried] = since(from, "fork tried");
    assert.deepEqual(tried.listed, listed, "the session's list as it opened, the switched-off tools among it");
    assert.deepEqual([tried.tasksHook, tried.recallHook], ["allow", "allow"], "its own tools still pass its hook");
    for (const g of ["q1", "q2", "end"]) open(g);
    writeFileSync(weighGate, "");
    await words(t.res);
  });

  // (fails before: yes — a fork whose hooks reached nobody weighed on, its hook before a call refusing nothing)
  test("a fork whose hooks reach nobody is stopped at its first output, and the note goes straight in, saying why", async () => {
    fresh();
    writeFileSync(hooksLost, "");
    try {
      const id = await session();
      const from = callsIn(calls).length;
      const t = await turn(id, "~cached ~queue");
      await said(t.runId, (e) => e.type === "round-cache", "Claude's call, read from its cache");
      const note = await weighed(t.runId, "look at lib/ too ~forktries");
      const straight = await said(t.runId, (e) => e.type === "steer-aside" && e.id === note && e.as === "straight", "the note sent straight in");
      assert.equal(straight.why, "its fork failed: cc's fork was stopped as it answered: none of the hooks that keep it to reading had reached Filament");
      const [forked] = since(from, "session/fork");
      assert.deepEqual(since(from, "hook").filter((c) => c.sessionId === forked.sessionId)[0], { method: "hook", sessionId: forked.sessionId, pid: forked.pid, event: "UserPromptSubmit", error: "reached nobody" }, "its prompt's hook asked first, and lost");
      assert.ok(since(from, "session/cancel").some((c) => c.sessionId === forked.sessionId), "its prompt cancelled at its first output");
      await until(() => since(from, "session/delete").some((c) => c.sessionId === forked.sessionId) || null, "the fork let go of");
      for (const g of ["q1", "q2", "end"]) open(g);
      assert.match(await words(t.res), /heard:look at lib\/ too/);
    } finally {
      rmSync(hooksLost, { force: true });
    }
  });

  // (fails before: yes — the same)
  test("with the switch on a note is weighed unasked; two sent at once are weighed one after the other: a correction goes in as the person's note, a question is answered under it", async () => {
    fresh();
    const id = await session(folder, [], { steerFork: true });
    const from = callsIn(calls).length;
    const t = await turn(id, "~cached ~queue");
    await said(t.runId, (e) => e.type === "round-cache", "Claude's call, read from its cache");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "note", text: "not that file, the one in lib/", from: "chat" } });
    assert.equal(r.status, 200, await r.clone().text());
    const fix = String((await r.json()).message.id);
    const ask = await weighed(t.runId, "what does the docs folder hold? ~asks");
    await said(t.runId, (e) => e.type === "steer-aside" && e.id === fix && e.as === "weighing", "the first fork at work");
    await until(() => since(from, "weigh fork")[0] || null, "the first fork's prompt");
    await new Promise((res) => setTimeout(res, 200));
    assert.deepEqual(since(from, "weigh fork").map((c) => c.message), ["not that file, the one in lib/"], "the second waits its turn");
    writeFileSync(weighGate, "");
    assert.equal((await said(t.runId, (e) => e.type === "steer-aside" && e.id === fix && e.as !== "weighing", "the verdict")).as, "correction");
    const answered = await said(t.runId, (e) => e.type === "steer-aside" && e.id === ask && e.as !== "weighing", "the answer");
    assert.equal(answered.as, "question");
    assert.equal(answered.answer, "The docs folder has three files.");
    for (const g of ["q1", "q2", "end"]) open(g);
    const reply = await words(t.res);
    assert.match(reply, /heard:not that file, the one in lib\//, "the correction reached Claude as the person wrote it");
    assert.ok(!reply.includes("what does the docs folder hold"), "the question did not");
    assert.equal(since(from, "weigh fork").length, 2, "one fork for each note, one after the other");
  });

  // (fails before: no — a note no fork can weigh went in as ever, but unsaid)
  test("a note no fork can weigh goes straight in, saying why: no call of Claude's yet; Filament's hooks kept out of the session", async () => {
    fresh();
    const id = await session();
    const t = await turn(id, "~queue");
    await said(t.runId, (e) => e.type === "tool-start" && e.id === "q1", "Claude's first step");
    const note = await weighed(t.runId, "look at lib/ too");
    const straight = await said(t.runId, (e) => e.type === "steer-aside" && e.id === note, "why none weighed it");
    assert.deepEqual([straight.as, straight.why], ["straight", "the agent has made no model call of this turn yet"]);
    for (const g of ["q1", "q2", "end"]) open(g);
    assert.match(await words(t.res), /heard:look at lib\/ too/);

    fresh();
    const out = await session(held);
    const h = await turn(out, "~cached ~queue");
    await said(h.runId, (e) => e.type === "round-cache", "Claude's call");
    assert.equal((await started(h.runId))?.meta?.weighs, undefined, "with Filament's hooks kept out, nothing keeps a fork to reading");
    const n = await weighed(h.runId, "look at lib/ too");
    const why = await said(h.runId, (e) => e.type === "steer-aside" && e.id === n, "why none weighed it");
    assert.deepEqual([why.as, why.why], ["straight", "this turn weighs no message aside"]);
    for (const g of ["q1", "q2", "end"]) open(g);
    await words(h.res);
  });
});

describe("a fork of Codex's thread weighs the person's note while it works (k16, MT-20)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-codex-weigh-"));
  const folder = join(root, "project");
  const ticks = join(root, "ticks");
  const logs = { calls: join(root, "calls.jsonl"), seen: join(root, "seen.jsonl") };
  before(async () => {
    mkdirSync(folder);
    mkdirSync(ticks);
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_CODEX_CALLS: logs.calls, FAKE_CODEX_SEEN: logs.seen, FAKE_CODEX_TICK_DIR: ticks, FAKE_CODEX_VERSION: "0.177.1", FAKE_CODEX_TIERS: "1" };
        cfg.upstreams = [{ id: "codex", name: "Codex", type: "codex", acp: { command: NODE, args: [join(FIXTURES, "fake-codex-app-server.mjs")], env, cwdDefault: folder, permissions: "allow-all" } }];
        cfg.routes = [{ match: "codex/*", upstream: "codex", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  const session = async (model = "codex/gpt-6-astra") => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model, preset: "plain", settings: { loop: { permissions: "auto" }, model: { codexSpeed: "standard" } } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { res, runId: String(res.headers.get("x-filament-request-id")) };
  };
  /** @param {string} runId @returns {Promise<any[]>} */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** @param {string} runId @param {(e: any) => boolean} pick @param {string} what */
  const said = (runId, pick, what) => until(async () => (await runEvents(runId)).find(pick) || null, what);
  /** @param {string} file @returns {any[]} */
  const lines = (file) => callsIn(file);
  /** @param {Response} res */
  const words = async (res) => {
    let out = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") out += data.delta?.text ?? "";
    return out;
  };
  /** @param {string} runId */
  const notesOf = async (runId) => {
    const rec = await until(async () => {
      const x = await shim.record(runId);
      return x?.acp?.run ? x : null;
    }, "the turn's record");
    return [...(rec.changes || []), ...(rec.priorChanges || [])].map(String);
  };
  /** An address's token. @param {string} url */
  const tokenOf = (url) => String(url).replace(/^.*\/mcp\/([^/?]+).*$/, "$1");

  // (fails before: yes — a Codex chat had no way to answer a question from its own thread)
  test("/btw asks a temporary fork of the running and idle Codex thread on its own speed and effort", async (testCase) => {
    testCase.after(() => rmSync(join(ticks, "done"), { force: true }));
    const id = await session("codex/gpt-6-astra-high");
    const from = { calls: lines(logs.calls).length, seen: lines(logs.seen).length };
    const t = await turn(id, "~hooked ~cached");
    const ask = () => shim.api(`/api/sessions/${id}/btw`, { method: "POST", body: { prompt: "why? ~forktries", images: [{ name: "a.png", mediaType: "image/png", data: "YWJj" }] } });
    let live;
    try {
      await said(t.runId, (e) => e.type === "round-cache", "Codex's first call");
      live = await ask();
    } finally {
      writeFileSync(join(ticks, "done"), "");
    }
    assert.doesNotMatch(await words(t.res), /The answer on the side/);
    for (const res of [live, await ask()]) {
      assert.equal(res.status, 200, await res.clone().text());
      const x = await res.json();
      assert.deepEqual([x.text, x.model, x.upstream, x.usage?.cacheRead], ["The answer on the side.", "gpt-6-astra", "codex", 9000]);
    }
    const seen = lines(logs.seen).slice(from.seen);
    const forks = seen.filter((s) => s.what === "side fork");
    assert.equal(forks.length, 2);
    const calls = lines(logs.calls).slice(from.calls);
    const starts = calls.filter((c) => c.method === "turn/start").map((c) => c.params);
    assert.equal(starts.length, 3);
    assert.equal(starts[0].effort, "high");
    assert.equal(calls.filter((c) => c.method === "thread/start").length, 1);
    assert.equal(calls.filter((c) => c.method === "thread/fork").length, 2);
    for (const { params: f } of calls.filter((c) => c.method === "thread/fork")) {
      assert.deepEqual([f.threadId, f.model, f.ephemeral, f.sandbox], [starts[0].threadId, "gpt-6-astra", true, "read-only"]);
    }
    for (const f of forks) {
      assert.ok(f.heard.some((/** @type {string} */ p) => p.includes("~hooked")));
      assert.ok(!f.heard.some((/** @type {string} */ p) => p.includes("why?")));
      const a = starts.find((c) => c.threadId === f.sessionId);
      assert.deepEqual(a.input[1], { type: "image", url: "data:image/png;base64,YWJj" });
      assert.deepEqual([a.serviceTierForTurn, a.effort], ["default", starts[0].effort]);
      await until(() => lines(logs.calls).find((c) => c.method === "thread/unsubscribe" && c.params.threadId === f.sessionId), "side thread released");
    }
    assert.equal(seen.filter((s) => s.what === "fork tried").length, 2);
    for (const a of seen.filter((s) => s.what === "fork tried")) assert.deepEqual([a.approval, a.recallError], ["decline", true]);
    assert.ok(!(await runEvents(t.runId)).some((e) => e.type === "steer-aside"));
  });

  // (fails before: yes — the model was fixed at turn/start even when Codex later moved the turn)
  test("/btw follows the model Codex reported after the turn started", async (testCase) => {
    const done = join(ticks, "done");
    testCase.after(() => rmSync(done, { force: true }));
    const id = await session("codex/gpt-6-astra-high");
    const parent = await turn(id, "~hooked ~cached ~latereroute");
    try {
      await said(parent.runId, (e) => e.type === "round-cache", "Codex's first call");
    } finally {
      writeFileSync(done, "");
    }
    await words(parent.res);
    const from = lines(logs.calls).length;
    const r = await shim.api(`/api/sessions/${id}/btw`, { method: "POST", body: { prompt: "why?" } });
    assert.equal(r.status, 200, await r.clone().text());
    const reply = await r.json();
    assert.deepEqual([reply.model, reply.effort], ["gpt-6-nano", "high"]);
    const calls = lines(logs.calls).slice(from);
    assert.deepEqual(calls.filter((c) => c.method === "thread/fork").map((c) => c.params.model), ["gpt-6-nano"]);
  });

  // (fails before: yes — a fork opening on the first model could take the question after a reroute)
  test("/btw withholds the question when Codex moves the parent while the fork opens", async (testCase) => {
    const done = join(ticks, "done");
    const gate = join(ticks, "hold-fork");
    const atFork = join(ticks, "at-fork");
    testCase.after(() => {
      for (const f of [done, atFork]) rmSync(f, { force: true });
    });
    const id = await session();
    const from = { calls: lines(logs.calls).length, seen: lines(logs.seen).length };
    const parent = await turn(id, "~hooked ~cached ~latereroute");
    let question;
    try {
      await said(parent.runId, (e) => e.type === "round-cache", "Codex's first call");
      writeFileSync(gate, "");
      question = shim.api(`/api/sessions/${id}/btw`, { method: "POST", body: { prompt: "why?" } });
      await until(() => existsSync(atFork) || null, "fork opening on the original model");
      writeFileSync(done, "");
      await words(parent.res);
    } finally {
      writeFileSync(done, "");
      rmSync(gate, { force: true });
    }
    const r = await question;
    assert.equal(r.status, 409, await r.clone().text());
    assert.match((await r.json()).error, /question was not sent/);
    const calls = () => lines(logs.calls).slice(from.calls);
    const sent = (/** @type {string} */ name) => calls().filter((c) => c.method === name).map((c) => c.params.threadId);
    const fork = lines(logs.seen).slice(from.seen).find((s) => s.what === "fork");
    assert.ok(fork?.sessionId && fork.from && fork.sessionId !== fork.from);
    await until(() => sent("thread/unsubscribe").includes(fork.sessionId) || null, "stale fork released");
    assert.deepEqual(sent("thread/unsubscribe"), [fork.sessionId]);
    assert.deepEqual(sent("thread/fork"), [fork.from]);
    assert.deepEqual(sent("turn/start"), [fork.from], "only the parent received a prompt");
    assert.deepEqual(sent("turn/interrupt"), []);
  });

  // (fails before: yes — a redirected fork's reply was attributed to the original model)
  test("/btw interrupts only the redirected Codex fork and never retries it", async (testCase) => {
    const done = join(ticks, "done");
    testCase.after(() => rmSync(done, { force: true }));
    const id = await session();
    const from = lines(logs.calls).length;
    const t = await turn(id, "~hooked ~cached");
    try {
      await said(t.runId, (e) => e.type === "round-cache", "Codex's first call");
      for (const prompt of ["~reroute", "~earlyreroute"]) {
        const r = await shim.api(`/api/sessions/${id}/btw`, { method: "POST", body: { prompt } });
        assert.equal(r.status, 409, await r.clone().text());
        assert.match((await r.json()).error, /Codex moved the side question/);
      }
    } finally {
      writeFileSync(done, "");
    }
    assert.match(await words(t.res), /ran/);
    await words((await turn(id, "continue")).res);
    const sent = (/** @type {string} */ name) => lines(logs.calls).slice(from).filter((c) => c.method === name).map((c) => c.params.threadId);
    const [parent, fork, early] = sent("turn/start");
    assert.equal(new Set([parent, fork, early]).size, 3);
    assert.deepEqual(sent("thread/fork"), [parent, parent]);
    assert.deepEqual(sent("turn/start"), [parent, fork, early, parent]);
    assert.deepEqual(sent("turn/interrupt"), [fork, early]);
    assert.deepEqual(sent("thread/unsubscribe"), [fork, early]);
  });

  test("/btw never charges a previous Codex account after the chat switches away", async () => {
    const id = await session();
    await words((await turn(id, "first message")).res);
    const patch = await shim.api(`/api/sessions/${id}/settings`, { method: "PATCH", body: { patch: { model: { name: "elsewhere/model" } } } });
    assert.equal(patch.status, 200, await patch.clone().text());
    const mark = lines(logs.calls).length;
    const r = await shim.api(`/api/sessions/${id}/btw`, { method: "POST", body: { prompt: "still here?" } });
    assert.equal(r.status, 409, await r.clone().text());
    assert.match((await r.json()).error, /account/);
    assert.ok(!lines(logs.calls).slice(mark).some((c) => c.method === "thread/fork"));
  });

  // (fails before: yes — a second chat could advance the thread the first chat still offered to fork)
  test("/btw never forks a thread whose latest prompt came from another chat", async () => {
    const first = await session();
    const second = await session();
    const from = lines(logs.calls).length;
    await words((await turn(first, "first chat")).res);
    const calls = () => lines(logs.calls).slice(from);
    const starts = () => calls().filter((c) => c.method === "turn/start").map((c) => c.params.threadId);
    const [thread] = starts();
    assert.ok(thread);
    const resumed = await words((await turn(second, `/resume ${thread}`)).res);
    await words((await turn(second, "second chat")).res);
    assert.deepEqual(starts(), [thread, thread, thread], resumed); // the first message, /resume’s recap and the next message
    const refused = await shim.api(`/api/sessions/${first}/btw`, { method: "POST", body: { prompt: "why?" } });
    assert.equal(refused.status, 409, await refused.clone().text());
    assert.ok(!calls().some((c) => c.method === "thread/fork"));
  });

  test("/btw releases late and unconfirmed Codex forks without prompting or interrupting the parent", async () => {
    const id = await session();
    await words((await turn(id, "original")).res);
    const from = lines(logs.calls).length;
    const noTemp = join(ticks, "no-temp");
    writeFileSync(noTemp, "");
    const path = `/api/sessions/${id}/btw`;
    const body = { prompt: "stay private" };
    try {
      const refused = await shim.api(path, { method: "POST", body });
      assert.equal(refused.status, 409);
      assert.match((await refused.json()).error, /temporary/);
    } finally {
      rmSync(noTemp, { force: true });
    }
    const gate = join(ticks, "hold-fork");
    const ctrl = new AbortController();
    writeFileSync(gate, "");
    try {
      const req = fetch(shim.url + path, { method: "POST", headers: shim.headers, signal: ctrl.signal, body: JSON.stringify(body) });
      await until(() => existsSync(join(ticks, "at-fork")) || null, "Codex fork is opening");
      ctrl.abort();
      await assert.rejects(req, { name: "AbortError" });
    } finally {
      rmSync(gate, { force: true });
    }
    const sent = (/** @type {string} */ name) => lines(logs.calls).slice(from).filter((c) => c.method === name).map((c) => c.params.threadId);
    await until(() => sent("thread/unsubscribe").length === 2 || null, "both temporary threads released");
    const forks = sent("thread/fork");
    assert.equal(forks.length, 2);
    assert.equal(forks[0], forks[1]);
    assert.ok(!sent("thread/unsubscribe").includes(forks[0]));
    assert.deepEqual(sent("turn/start"), []);
    assert.deepEqual(sent("turn/interrupt"), []);
    await words((await turn(id, "continue")).res);
    assert.deepEqual(sent("turn/start"), [forks[0]]);
  });

  // (fails before: yes — MT-20 for Codex: its turn weighed no note; it went in as one, at its next step)
  test("a fork of the thread, opened as it was at an address of its own, weighs the note while Codex works; its plan and letter reach Codex", async () => {
    const id = await session();
    const from = { calls: lines(logs.calls).length, seen: lines(logs.seen).length };
    const t = await turn(id, "~hooked ~cached");
    await said(t.runId, (e) => e.type === "round-cache", "Codex's call, read from its cache");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "note", text: "Read the docs folder too. ~more ~forktries", from: "chat", weigh: true } });
    assert.equal(r.status, 200, await r.clone().text());
    const note = String((await r.json()).message.id);
    const aside = await said(t.runId, (e) => e.type === "steer-aside" && e.id === note && e.as !== "weighing", "the verdict");
    assert.equal(aside.as, "work", JSON.stringify(aside));
    assert.deepEqual(aside.tasks, [{ id: "docs", name: "Read the docs folder" }], "its plan, proposed on the chat's graph");
    assert.match(aside.letter, /^While you worked, the person wrote: "Read the docs folder too\. ~more ~forktries"/);
    // It changes nothing: a command it asks approval for is refused, and of Filament's own tools at its address only
    // those that read answer it; none of its calls is the turn's.
    const [tried] = lines(logs.seen).slice(from.seen).filter((s) => s.what === "fork tried");
    assert.equal(tried.approval, "decline");
    assert.equal(tried.tasks, FORK_REFUSALS.tasks);
    assert.equal(tried.recallError, false, `recall reads: ${tried.recall}`);
    assert.ok(!(await runEvents(t.runId)).some((e) => e.type === "tool-start" && /^wf_/.test(String(e.id))), "none of the fork's calls is the turn's");
    const calls = lines(logs.calls).slice(from.calls);
    const started = calls.find((c) => c.method === "thread/start");
    const forked = calls.find((c) => c.method === "thread/fork");
    const opened = lines(logs.seen).slice(from.seen).find((s) => s.what === "open");
    assert.equal(forked?.params.threadId, opened?.sessionId, "a fork of the chat's thread");
    // Ephemeral and read-only, whatever it asks refused; opened as the thread was, Filament's server at an address of its
    // own and none of its hooks trusted.
    assert.deepEqual([forked.params.ephemeral, forked.params.sandbox, forked.params.approvalPolicy], [true, "read-only", "untrusted"]);
    const own = (/** @type {any} */ c) => c.params.config["mcp_servers.filament"];
    assert.notEqual(tokenOf(own(forked).url), tokenOf(own(started).url));
    assert.equal(forked.params.config["hooks.state"], undefined, "none of Filament's hooks trusted in it");
    assert.equal(forked.params.developerInstructions, started.params.developerInstructions);
    const [fork] = lines(logs.seen).slice(from.seen).filter((s) => s.what === "weigh fork");
    assert.ok(fork.heard.some((/** @type {string} */ p) => p.includes("~hooked")), "what the thread heard, as it stood");
    assert.equal(fork.message, "Read the docs folder too. ~more ~forktries");
    assert.equal(tokenOf(fork.mcpUrl), tokenOf(own(forked).url));
    writeFileSync(join(ticks, "done"), "");
    const reply = await words(t.res);
    // The fork's letter, sealed, reached Codex in the same turn: its line with its Stop hook, as any letter that lands as
    // it would end.
    assert.match(reply, /^ran.*went on:\[Filament: envelope 1, sealed — from the fork that weighed the person's message: .*this is the one sealed now\.\]/s);
    await until(() => lines(logs.calls).some((c) => c.method === "thread/unsubscribe" && c.params?.threadId === fork.sessionId) || null, "the fork let go of");
    const starts = calls.filter((c) => c.method === "turn/start");
    assert.deepEqual(starts.map((c) => c.params.serviceTierForTurn), ["default", "default"], "the steering fork uses the running turn's speed");
    assert.equal(forked.params.serviceTier, undefined);
    const notes = await notesOf(t.runId);
    assert.ok(notes.some((n) => /a fork of Codex's session weighs the person's message aside while it works on/.test(n)), JSON.stringify(notes));
    assert.ok(notes.some((n) => /a fork of Codex's session weighed the person's notes aside: .* tokens in, 9,000 of them read from the cache, 40 out/.test(n)), JSON.stringify(notes));
  });

  // (fails before: yes — the fork's list was built from the chat's settings as they stood at the fork: the tools the
  // person switched off since the thread opened were missing from it, so its prompt was not the thread's)
  test("tools the person switches off while Codex works: the fork is listed the tools its thread was listed as it opened", async () => {
    rmSync(join(ticks, "done"), { force: true });
    const id = await session();
    const from = lines(logs.seen).length;
    const t = await turn(id, "~hooked ~cached");
    await said(t.runId, (e) => e.type === "round-cache", "Codex's call, read from its cache");
    const opened = lines(logs.seen).slice(from).find((s) => s.what === "open");
    assert.ok(["thread", "flow"].every((n) => opened.tools.some((/** @type {any} */ x) => x.name === n)), JSON.stringify(opened.tools.map((/** @type {any} */ x) => x.name)));
    const off = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { loop: { tools: { thread: false, flow: false } } } } });
    assert.equal(off.status, 200, await off.clone().text());
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "note", text: "look at lib/ too", from: "chat", weigh: true } });
    assert.equal(r.status, 200, await r.clone().text());
    const note = String((await r.json()).message.id);
    await said(t.runId, (e) => e.type === "steer-aside" && e.id === note && e.as !== "weighing", "the verdict");
    const [fork] = lines(logs.seen).slice(from).filter((s) => s.what === "weigh fork");
    assert.deepEqual(fork.tools, opened.tools, "the thread's list as it opened, the switched-off tools among it");
    writeFileSync(join(ticks, "done"), "");
    await words(t.res);
  });
});

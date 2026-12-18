// @ts-check
// Issue #24. An app-server's loaded threads and a profile's history have different lifetimes.
// The profile here is empty at the start of each test. These checks never look at a real Codex home.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { conversationKey } from "../src/core/conversation.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { CodexBridge } from "../src/adapters/agents/codex/bridge.js";
import { FAKE_ACP_AGENT, FIXTURES, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

function profile(separate = false) {
  const root = mkdtempSync(join(tmpdir(), "filament-cx-history-"));
  const history = join(root, "history");
  mkdirSync(history);
  const other = join(root, "workers");
  if (separate) mkdirSync(other);
  const calls = join(root, "calls.jsonl");
  const stateFile = join(root, "codex-sessions.json");
  const upstream = {
    id: "cx", name: "cx", type: "codex",
    acp: {
      command: NODE, args: [join(FIXTURES, "fake-codex-app-server.mjs")],
      ...(separate ? { home: other, account: "Workers" } : {}),
      env: { FAKE_CODEX_CALLS: calls, FAKE_CODEX_HISTORY: history, FAKE_CODEX_TEST_HOME: other },
      cwdDefault: root, permissions: "allow-all", sessionIdleMinutes: 60,
    },
  };
  /** @param {string} method */
  const sent = (method) => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.method === method).map((m) => m.params) : []);
  const records = () => readdirSync(history).map((n) => JSON.parse(readFileSync(join(history, n), "utf8")));
  return { root, upstream, stateFile, sent, records, other };
}

/** @param {ReturnType<typeof profile>['upstream']} upstream */
const memoryApp = (upstream, learn = false) => startApp({
  memory: true,
  keep: true,
  configure(cfg) {
    cfg.upstreams = [upstream];
    cfg.routes = [{ match: "cx/*", upstream: "cx", upstreamModel: "{1}", enabled: true }];
    cfg.memory.engine = { ...cfg.memory.engine, autoInstall: false };
    cfg.memory.capture.learn = learn;
    cfg.memory.models = { ...cfg.memory.models, summarizer: "cx/gpt-6-astra" };
  },
});

test("the fixture separates loaded threads, saved history and archives across process restarts", async () => {
  const { root, upstream, records } = profile();
  const seen = join(root, "seen.jsonl");
  Object.assign(upstream.acp.env, { FAKE_CODEX_SEEN: seen });
  const b = new CodexBridge({ log: () => {} });
  try {
    const p = await b.getProcess(upstream);
    /** @param {string} method @param {any} [params] */
    const ask = (method, params = {}) => p.request(method, params, 5000);
    const regular = (await ask("thread/start", { cwd: root })).thread.id;
    const temporary = (await ask("thread/start", { cwd: root, ephemeral: true })).thread.id;
    for (const threadId of [regular, temporary]) {
      const { turn } = await ask("turn/start", { threadId, input: [{ type: "text", text: "cancel me ~slow" }] });
      await ask("turn/interrupt", { threadId, turnId: turn.id });
      await ask("thread/unsubscribe", { threadId });
    }
    const stopped = readFileSync(seen, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((e) => e.what === "interrupted");
    assert.deepEqual(stopped.map((e) => e.sessionId), [regular, temporary]);
    assert.deepEqual((await ask("thread/loaded/list")).data, []);
    assert.deepEqual(records().map((r) => r.id), [regular]);
    await ask("thread/archive", { threadId: regular });
    assert.deepEqual((await ask("thread/list")).data, []);
    const fresh = new CodexBridge({ log: () => {} });
    try {
      const next = await fresh.getProcess(upstream);
      await assert.rejects(next.request("turn/start", { threadId: regular, input: [] }, 5000), /thread not found/);
      for (const method of ["thread/resume", "thread/fork"]) {
        await assert.rejects(next.request(method, { threadId: regular }, 5000), /archived/);
      }
      const archived = await next.request("thread/list", { archived: true }, 5000);
      assert.deepEqual(archived.data.map((/** @type {any} */ t) => t.id), [regular]);
      await next.request("thread/unarchive", { threadId: regular }, 5000);
      assert.deepEqual((await fresh.listSessions(upstream)).sessions.map((t) => t.sessionId), [regular]);
      await assert.rejects(next.request("thread/resume", { threadId: temporary }, 5000), /no rollout/);
    } finally {
      await fresh.shutdown();
    }
  } finally {
    await b.shutdown();
    await removeDirs(root);
  }
});

// (fails before: yes — an unnamed conversation's first line could double as a named session's key)
test("an agent session belongs to one account, host folder and conversation", () => {
  const id = "subagent:sa_00000001";
  const key = conversationKey("cx", "/here", [], id);
  assert.notEqual(conversationKey("cx2", "/here", [], id), key);
  assert.notEqual(conversationKey("cx", "/there", [], id), key);
  assert.notEqual(conversationKey("cx", "/here", [], "chain:sa_00000001"), key);
  assert.notEqual(conversationKey("cx", "/here", [{ role: "user", text: "id:" + id }]), key);
});

// (fails before: yes — no purpose or distinction at the adapter boundary)
test("a client conversation id resembling a worker stays a chat and a memory request starts its own job", async (t) => {
  const { root, upstream } = profile();
  const runs = t.mock.method(CodexBridge.prototype, "run");
  const shim = await memoryApp(upstream);
  try {
    const r = await shim.api("/v1/messages", {
      method: "POST",
      headers: { "x-session-id": "subagent:sa_00000001" },
      body: { model: "cx/gpt-6-astra", messages: [{ role: "user", content: "marker" }], max_tokens: 100 },
    });
    assert.equal(r.status, 200, await r.text());
    await /** @type {any} */ (shim.app.memory).callModel({ system: "Test memory", user: "marker", purpose: "learn", model: "cx/gpt-6-astra-high#3716601d" });
    const calls = runs.mock.calls.map((c) => c.arguments[0]);
    assert.deepEqual(calls.map((o) => o.sessionPurpose), ["chat", "job"]);
    assert.equal(calls[0].conversationId, "client:subagent:sa_00000001");
    assert.match(calls[1].conversationId, /^own:/);
    assert.equal(calls[1].resumeSessionId, null);
    assert.deepEqual([calls[1].modelId, calls[1].effort], ["gpt-6-astra", "high"]);
  } finally {
    await shim.stop();
    await removeDirs(root, shim.dataDir);
  }
});

// (fails before: yes — forgetting the mapping unsubscribed the thread but left every learning call in history)
test("Codex memory work gives Filament the answer without creating a saved thread", async () => {
  const { root, upstream, sent, records } = profile();
  const shim = await memoryApp(upstream);
  try {
    const memory = /** @type {any} */ (shim.app.memory);
    for (const purpose of ["learn", "curate"]) {
      const answer = await memory.callModel({ system: "Test memory", user: "marker-" + purpose, purpose });
      assert.match(answer, new RegExp("marker-" + purpose));
    }
    await until(() => sent("thread/unsubscribe").length === 2, "both memory calls to let go of their threads");
    assert.deepEqual(records().map((t) => t.id), [], "no saved memory jobs");
    assert.deepEqual(sent("thread/start").map((p) => p.ephemeral), [true, true]);
    assert.equal(sent("thread/resume").length, 0);
  } finally {
    await shim.stop();
    await removeDirs(root, shim.dataDir);
  }
});

// (fails before: yes — the learned rule also left a saved conversation in Codex)
test("a temporary Codex learning pass stores a searchable rule in Filament only", async () => {
  const { root, upstream, sent, records } = profile();
  const text = "Always run the lantern checks before publishing this project.";
  Object.assign(upstream.acp.env, { FAKE_CODEX_REPLY: JSON.stringify({ items: [{ text, kind: "rule", importance: 0.9, turn: 1 }] }) });
  const shim = await memoryApp(upstream, true);
  try {
    const { archive, learner, brain } = /** @type {any} */ (shim.app.memory);
    const ch = archive.chainForKey("codex-learn", { cwd: root, client: "filament", model: "cx/gpt-6-astra" });
    const requestId = "history-test";
    const turn = archive.beginTurn(ch.id, { requestId, userMessage: { role: "user", content: text } });
    archive.finishTurn(turn.turnId, { requestId, finalMessage: { role: "assistant", content: "Understood." } });
    const out = await learner.learnChain(ch.id, { reason: "manual" });
    assert.equal(archive.getChain(ch.id).meta.learnedThrough, 1, JSON.stringify(out));
    const hits = await brain.search("lantern checks", { projectId: ch.project_id });
    assert.ok(hits.some((/** @type {any} */ hit) => hit.kind === "rule" && hit.text === text));
    await learner.learnChain(ch.id, { reason: "manual" });
    assert.deepEqual(sent("thread/start").map((p) => p.ephemeral), [true]);
    assert.deepEqual(records(), []);
  } finally {
    await shim.stop();
    await removeDirs(root, shim.dataDir);
  }
});

// (fails before: yes — a fallback opened Codex as a saved chat)
test("a provider's backup receives a temporary job and refusing a saved job charges no backup", async (t) => {
  const attempts = t.mock.method(AcpBridge.prototype, "run");
  const { root, upstream, sent, records } = profile();
  const plain = await fakeUpstream(() => ({ status: 503, json: { error: { message: "unavailable" } } }));
  const shim = await startApp({
    memory: true, keep: true,
    configure(cfg) {
      cfg.upstreams = [upstream,
        { id: "plain", name: "plain", type: "anthropic", baseUrl: plain.url, apiKey: "test", enabled: true },
        { id: "other", name: "other", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], cwdDefault: root } },
      ];
      const fallbacks = [{ upstream: "cx", upstreamModel: "gpt-6-astra" }];
      cfg.routes = ["plain", "other"].map((id) => ({ match: id + "/*", upstream: id, upstreamModel: "{1}", enabled: true, fallbacks }));
      cfg.rules.resilience = { ...cfg.rules.resilience, failover: true };
      cfg.memory.engine = { ...cfg.memory.engine, autoInstall: false };
    },
  });
  try {
    const memory = /** @type {any} */ (shim.app.memory);
    const request = { system: "Test memory", user: "marker", purpose: "learn" };
    assert.match(await memory.callModel({ ...request, model: "plain/test" }), /marker/);
    assert.ok(plain.received.length);
    assert.deepEqual(sent("thread/start").map((p) => p.ephemeral), [true]);
    await assert.rejects(memory.callModel({ ...request, model: "other/test", signal: AbortSignal.timeout(10000) }), /temporary session/i);
    assert.equal(attempts.mock.calls.length, 1);
    assert.equal(sent("turn/start").length, 1);
    assert.deepEqual(records(), []);
  } finally {
    await shim.stop();
    await plain.close();
    await removeDirs(root, shim.dataDir);
  }
});

// (fails before: yes — an interrupted start's late reply was dropped and a missing acknowledgement was ignored)
for (const late of [true, false]) {
  test("a job releases the thread without sending any prompt when " + (late ? "opening times out" : "temporary storage is unconfirmed"), async () => {
    const { root, upstream, sent, records } = profile();
    const gate = join(root, "ready");
    Object.assign(upstream.acp.env, late ? { FAKE_CODEX_START_GATE: gate } : { FAKE_CODEX_NO_TEMP_ACK: "1" });
    const b = new CodexBridge({ log: () => {} });
    const stop = new AbortController();
    try {
      const running = b.run({
        upstream, sessionPurpose: "job", modelId: "gpt-6-astra", format: "anthropic", cwdHint: root,
        conversationId: "own:open", signal: stop.signal, onEvent: () => {},
        body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [{ role: "user", content: "summary" }] },
      });
      if (late) {
        await until(() => sent("thread/start").length > 0, "the job opening");
        stop.abort(new DOMException("Timed out", "TimeoutError"));
        try {
          assert.equal((await running).stopReason, "cancelled");
        } finally {
          writeFileSync(gate, "");
        }
      } else await assert.rejects(running, /temporary session/i);
      await until(() => sent("thread/unsubscribe").length === 1, "the job released");
      assert.equal(sent("turn/start").length, 0);
      assert.deepEqual(records(), []);
      assert.equal(b.convs.size, 0);
    } finally {
      stop.abort();
      await b.shutdown();
      await removeDirs(root);
    }
  });
}

// (fails before: yes — a save triggered by another chat recorded an unfinished helper too)
test("a running job never enters the resume file and cancellation unloads it", async () => {
  const { root, upstream, stateFile, sent, records } = profile();
  const b = new CodexBridge({ stateFile, log: () => {} });
  const stop = new AbortController();
  const job = {
    upstream, sessionPurpose: "job", modelId: "gpt-6-astra", format: "anthropic", cwdHint: root,
    conversationId: "own:cancel", signal: stop.signal, onEvent: () => {},
    body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [{ role: "user", content: "summary ~slow" }] },
  };
  const running = b.run(job);
  try {
    await until(() => sent("turn/start").length > 0, "the job to start");
    const chat = await b.run({ ...job, sessionPurpose: "chat", conversationId: "chain:other", body: { ...job.body, messages: [{ role: "user", content: "chat" }] } });
    await until(() => existsSync(stateFile) && readFileSync(stateFile, "utf8").includes(chat.sessionId), "the chat saved while the job runs");
    const saved = Object.values(JSON.parse(readFileSync(stateFile, "utf8")).conversations);
    assert.deepEqual(saved.map((c) => c.sessionId), [chat.sessionId]);
    stop.abort();
    assert.equal((await running).stopReason, "cancelled");
    await until(() => sent("thread/unsubscribe").some((p) => p.threadId === sent("turn/start")[0].threadId), "the cancelled job unloaded");
    assert.equal(b.peekByRequest(job), null);
    assert.deepEqual(records().map((c) => c.id), [chat.sessionId]);
  } finally {
    stop.abort();
    await running.catch(() => {});
    await b.shutdown();
    await b.finishSaves();
    await removeDirs(root);
  }
});

// (fails before: yes — a job and each of its attempts were saved separately)
test("Codex leaves no thread or resume key after a refused job or a retry", async () => {
  const { root, upstream, stateFile, sent, records } = profile();
  Object.assign(upstream.acp.env, { FAKE_CODEX_OVERFLOW_SEEDED: "1" });
  const b = new CodexBridge({ stateFile, log: () => {} });
  const at = {
    upstream, sessionPurpose: "job", modelId: "gpt-6-astra", format: "anthropic", cwdHint: root, onEvent: () => {},
    conversationId: "own:refusal", body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [{ role: "user", content: "~fail" }] },
  };
  try {
    await assert.rejects(b.run(at), /limit/i);
    const retried = await b.run({ ...at, conversationId: "own:retry", body: { ...at.body, messages: [
      { role: "user", content: "one" }, { role: "assistant", content: "ok" }, { role: "user", content: "two" },
    ] } });
    assert.equal(retried.stopReason, "end_turn");
    assert.deepEqual(sent("thread/start").map((p) => p.ephemeral), [true, true, true]);
    await until(() => sent("thread/unsubscribe").length === 3, "every attempt unloaded");
    assert.deepEqual(records(), []);
    assert.equal(b.convs.size, 0);
    await b.finishSaves();
    if (existsSync(stateFile)) assert.deepEqual(JSON.parse(readFileSync(stateFile, "utf8")).conversations, {});
  } finally {
    await b.shutdown();
    await b.finishSaves();
    await removeDirs(root);
  }
});

// (fails before: yes — an unresolved folder was accepted as a separate profile)
test("an unknown worker profile and a profile shared with Codex are not private", async () => {
  const { root, upstream, other } = profile(true);
  const b = new CodexBridge({ log: () => {} });
  const previous = process.env.CODEX_HOME;
  try {
    process.env.CODEX_HOME = other;
    assert.equal(await b.workerHistory(upstream), "blocked");
    process.env.CODEX_HOME = root;
    assert.equal(await b.workerHistory(upstream), "separate");
    const missing = { ...upstream, acp: { ...upstream.acp, home: join(root, "missing") } };
    assert.equal(await b.workerHistory(missing), "blocked");
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    await b.shutdown();
    await removeDirs(root);
  }
});

// (fails before: yes — a second account pointing at the same history was treated as separate)
test("a private worker profile must stay separate from every configured Codex home", async () => {
  const { root, upstream, other, sent } = profile(true);
  const alias = join(root, "alias");
  symlinkSync(other, alias, process.platform === "win32" ? "junction" : "dir");
  const homeKey = process.platform === "win32" ? "Codex_Home" : "CODEX_HOME";
  const personal = { type: "codex", id: "personal", acp: { env: { [homeKey]: root } } };
  const b = new CodexBridge({ upstreams: () => [upstream, personal] });
  try {
    assert.equal(await b.workerHistory(upstream), "separate");
    personal.acp.env[homeKey] = other;
    assert.equal(await b.workerHistory(upstream), "blocked");
    assert.match(b.workerProblem(upstream) || "", /Share worker history/);
    personal.acp.env[homeKey] = alias;
    assert.equal(await b.workerHistory(upstream), "blocked");
    await assert.rejects(b.run({
      upstream, sessionPurpose: "worker", conversationId: "subagent:sa_00000001",
      modelId: "gpt-6-astra", format: "anthropic", cwdHint: root, onEvent: () => {},
      body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [{ role: "user", content: "one" }] },
    }), { code: "WORKER_HISTORY_BLOCKED" });
    assert.deepEqual(sent("thread/start"), []);
    personal.acp.env[homeKey] = root;
    assert.equal(b.workerProblem(upstream), null);
    assert.equal(await b.workerHistory(upstream), "separate");
  } finally {
    await b.shutdown();
    await removeDirs(root);
  }
});

// (fails before: yes — consent followed an account id to a process started with another profile)
test("sharing a worker profile does not authorize a stale Codex process on a different profile", async () => {
  const { root, upstream, sent, records } = profile(true);
  const b = new CodexBridge({ log: () => {} });
  try {
    const personal = { ...upstream, acp: { ...upstream.acp, home: "" } };
    await b.getProcess(personal);
    const shared = { ...upstream, acp: { ...upstream.acp, shareWorkerHistory: true } };
    await assert.rejects(b.run({
      upstream: shared, sessionPurpose: "worker", conversationId: "subagent:sa_00000001",
      modelId: "gpt-6-astra", format: "anthropic", cwdHint: root, onEvent: () => {},
      body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [{ role: "user", content: "one" }] },
    }), /profile/i);
    assert.equal(sent("thread/start").length, 0);
    assert.deepEqual(records(), []);
  } finally {
    await b.shutdown();
    await removeDirs(root);
  }
});

// (fails before: yes — Codex put workers alongside personal chats with no choice before starting)
test("Codex workers require a separate profile or explicit consent to use personal history", async () => {
  const { root, upstream, stateFile, sent, records } = profile();
  const b = new CodexBridge({ stateFile, log: () => {} });
  const at = {
    upstream, sessionPurpose: "worker", conversationId: "subagent:sa_00000001",
    modelId: "gpt-6-astra", format: "anthropic", cwdHint: root, onEvent: () => {},
    body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [{ role: "user", content: "one" }] },
  };
  try {
    await assert.rejects(b.run(at), /Set up private workers.*Share worker history/i);
    assert.equal(sent("thread/start").length, 0);
    assert.deepEqual(records(), []);
    const shared = { ...upstream, acp: { ...upstream.acp, shareWorkerHistory: true } };
    const w = await b.run({ ...at, upstream: shared });
    assert.deepEqual(records().map((x) => x.id), [w.sessionId]);
    assert.deepEqual((await b.listSessions(shared)).sessions, []);
    await assert.rejects(b.run(at), /Set up private workers.*Share worker history/i);
    assert.equal(sent("turn/start").length, 1);
    assert.equal(b.peekByRequest(at)?.sessionId, w.sessionId);
  } finally {
    await b.shutdown();
    await b.finishSaves();
    await removeDirs(root);
  }
});

for (const change of ["sharing revoked", "profile replaced", "account removed", "folder aliased", "identity changed", "revoked before send"]) {
  test(`Codex refuses a worker when its account changes during startup: ${change}`, async () => {
    const separate = change === "folder aliased" || change === "identity changed";
    const { root, upstream, other, sent, records } = profile(separate);
    if (change === "identity changed") Object.assign(upstream.acp.env, { FAKE_CODEX_TIERS: "change-on-open" });
    const selected = { ...upstream, acp: { ...upstream.acp, shareWorkerHistory: !separate } };
    /** @type {any[]} */
    let configured = [selected];
    const b = new CodexBridge({ upstreams: () => configured });
    try {
      await assert.rejects(b.run({
        upstream: selected, sessionPurpose: "worker", conversationId: "subagent:sa_00000001",
        modelId: "gpt-6-astra", format: "anthropic", cwdHint: root,
        onEvent(/** @type {any} */ event) {
          if (event.type === "session" && change === "revoked before send") configured = [upstream];
          if (event.type !== "step" || event.step !== "opening") return;
          if (change === "sharing revoked") configured = [upstream];
          if (change === "profile replaced") configured = [{ ...selected, acp: { ...selected.acp, home: root } }];
          if (change === "account removed") configured = [];
          if (change === "folder aliased") {
            const alias = join(root, "alias");
            symlinkSync(other, alias, process.platform === "win32" ? "junction" : "dir");
            configured = [selected, { type: "codex", id: "personal", acp: { home: alias } }];
          }
        },
        body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [
          ...(change === "identity changed" ? [{ role: "user", content: "previous task" }, { role: "assistant", content: "previous result" }] : []),
          { role: "user", content: "private task" },
        ] },
      }), { code: change === "identity changed" ? "ACCOUNT_CHANGED" : "WORKER_HISTORY_BLOCKED" });
      const opened = change === "identity changed" || change === "revoked before send";
      assert.equal(sent("thread/start").length, opened ? 1 : 0);
      if (opened) await until(() => sent("thread/unsubscribe").length === 1, "the unused thread to unload");
      assert.equal(b.convs.size, 0);
      assert.deepEqual(sent("thread/inject_items"), []);
      assert.deepEqual(sent("turn/start"), []);
      assert.deepEqual(records(), []);
      if (separate) assert.deepEqual(readdirSync(other), []);
    } finally {
      await b.shutdown();
      await b.finishSaves();
      await removeDirs(root);
    }
  });
}

test("revoking sharing at resume leaves the existing worker intact and sends nothing", async () => {
  const { root, upstream, sent } = profile();
  const shared = { ...upstream, acp: { ...upstream.acp, shareWorkerHistory: true } };
  let current = upstream;
  const b = new CodexBridge({ upstreams: () => [current] });
  const at = {
    upstream: shared, sessionPurpose: "worker", conversationId: "subagent:sa_00000001",
    modelId: "gpt-6-astra", format: "anthropic", cwdHint: root,
    body: { model: "cx/gpt-6-astra", messages: [{ role: "user", content: "first" }] },
  };
  try {
    current = shared;
    const first = await b.run(at);
    await b.restByRequest(at);
    const more = { ...at, body: { ...at.body, messages: [{ role: "user", content: "second" }] } };
    await assert.rejects(b.run({ ...more, onEvent(/** @type {any} */ event) {
      if (event.type === "step" && event.step === "resuming") current = upstream;
    } }), { code: "WORKER_HISTORY_BLOCKED" });
    assert.equal(sent("thread/resume").length, 0);
    assert.equal(sent("turn/start").length, 1);
    assert.equal(b.peekByRequest(at)?.sessionId, first.sessionId);
    current = shared;
    assert.equal((await b.run(more)).sessionId, first.sessionId);
    assert.equal(sent("thread/start").length, 1);
    assert.equal(sent("thread/resume").length, 1);
    assert.equal(sent("turn/start").length, 2);
  } finally {
    await b.shutdown();
    await b.finishSaves();
    await removeDirs(root);
  }
});

// (fails before: yes — the worker was offered as a chat after stopping)
test("a stopped worker and a failed worker stay in their account and out of the personal picker", async () => {
  const { root, upstream, stateFile, sent, records, other } = profile(true);
  const b = new CodexBridge({ stateFile, log: () => {} });
  const stop = new AbortController();
  const task = {
    upstream, sessionPurpose: "worker", modelId: "gpt-6-astra", format: "anthropic", cwdHint: root,
    conversationId: "subagent:sa_00000001", onEvent: () => {},
    body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [{ role: "user", content: "one ~slow" }] },
  };
  const running = b.run({ ...task, signal: stop.signal });
  try {
    await until(() => readdirSync(other).length === 1, "the worker saved in its separate profile");
    assert.deepEqual(records(), []);
    stop.abort();
    assert.equal((await running).stopReason, "cancelled");
    const failed = { ...task, conversationId: "subagent:sa_00000002", body: { ...task.body, messages: [{ role: "user", content: "two ~fail" }] } };
    await assert.rejects(b.run(failed), /limit/i);
    await b.restByRequest(task);
    await b.restByRequest(failed);
    assert.equal(sent("turn/start").length, 2);
    assert.deepEqual(readdirSync(other).sort(), sent("turn/start").map((p) => p.threadId + ".json").sort());
    assert.deepEqual(records(), []);
    const listed = await b.listSessions(upstream);
    assert.equal(listed.ok, true, listed.error);
    assert.deepEqual(listed.sessions, []);
  } finally {
    stop.abort();
    await running.catch(() => {});
    await b.shutdown();
    await b.finishSaves();
    await removeDirs(root);
  }
});

// (fails before: yes — a parked worker disappeared at the outside client's idle timeout)
test("a worker keeps its own thread through an idle sweep and cannot attach to a chat by id", async () => {
  const { root, upstream, sent } = profile(true);
  const b = new CodexBridge({ log: () => {} });
  const at = {
    upstream, modelId: "gpt-6-astra", format: "anthropic", cwdHint: root, onEvent: () => {},
    body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [{ role: "user", content: "one" }] },
  };
  try {
    const chat = await b.run({ ...at, conversationId: "chain:chat" });
    const worker = { ...at, sessionPurpose: "worker", conversationId: "subagent:sa_00000001" };
    const first = await b.run(worker);
    await b.restByRequest(worker);
    b.sweep(Date.now() + 61 * 60000);
    assert.equal(b.peekByRequest(worker)?.sessionId, first.sessionId);
    await assert.rejects(b.run({ ...worker, resumeSessionId: chat.sessionId }), /only a chat/i);
    await assert.rejects(b.run({ ...worker, sessionPurpose: "chat" }), /purpose/i);
    assert.equal(sent("thread/resume").length, 0);
  } finally {
    await b.shutdown();
    await removeDirs(root);
  }
});

// (fails before: yes — the retry left no record of purpose)
test("an overflow retry keeps the worker on its account and a second account has its own worker", async () => {
  const { root, upstream, sent } = profile(true);
  Object.assign(upstream.acp.env, { FAKE_CODEX_OVERFLOW_SEEDED: "1" });
  const b = new CodexBridge({ log: () => {} });
  const at = {
    upstream, sessionPurpose: "worker", conversationId: "subagent:sa_00000001",
    modelId: "gpt-6-astra", format: "anthropic", cwdHint: root, onEvent: () => {},
    body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [{ role: "user", content: "one" }] },
  };
  try {
    const first = await b.run({ ...at, body: { ...at.body, messages: [...at.body.messages, { role: "assistant", content: "Echo: one" }, { role: "user", content: "two" }] } });
    assert.equal(sent("thread/start").length, 2);
    assert.equal(b.peekByRequest(at)?.sessionPurpose, "worker");
    const other = { ...at, upstream: { ...upstream, id: "second" } };
    const second = await b.run(other);
    assert.notEqual(first.sessionId, second.sessionId);
    assert.equal(b.peekByRequest(at)?.sessionId, first.sessionId);
    assert.equal(b.peekByRequest(other)?.sessionId, second.sessionId);
    assert.equal(sent("thread/resume").length, 0);
  } finally {
    await b.shutdown();
    await removeDirs(root);
  }
});

// (fails before: yes — a failed worker resume opened a fresh thread and seeded it again)
test("a missing worker stays attached for recovery and cannot be taken over by a personal chat", async () => {
  const { root, upstream, stateFile, sent } = profile(true);
  const bridge = () => new CodexBridge({ stateFile, log: () => {} });
  let b = bridge();
  const first = { role: "user", content: "one" };
  const at = {
    upstream, modelId: "gpt-6-astra", format: "anthropic", cwdHint: root, onEvent: () => {},
    sessionPurpose: "worker", conversationId: "subagent:sa_00000001",
    body: { max_tokens: 100, model: "cx/gpt-6-astra", messages: [first] },
  };
  try {
    const worker = await b.run(at);
    await b.shutdown();
    await b.finishSaves();
    b = bridge();
    const follow = { ...at, body: { ...at.body, messages: [first, { role: "assistant", content: "Echo: one" }, { role: "user", content: "two" }] } };
    const trouble = { ...upstream, acp: { ...upstream.acp, env: { ...upstream.acp.env, FAKE_CODEX_RESUME_FAIL: "1" } } };
    await assert.rejects(b.run({ ...follow, upstream: trouble }), /worker.*resume|resume.*worker/i);
    assert.equal(b.peekByRequest(at)?.sessionId, worker.sessionId);
    assert.equal(sent("thread/start").length, 1);
    assert.equal(sent("turn/start").length, 1);
    await b.shutdown();
    await b.finishSaves();
    b = bridge();
    const attached = await b.attach({ ...at, conversationId: "chain:chat", sessionId: worker.sessionId });
    assert.equal(attached.ok, false);
    const resumed = await b.run(follow);
    assert.deepEqual([resumed.sessionId, resumed.reused, resumed.seeded], [worker.sessionId, true, false]);
  } finally {
    await b.shutdown();
    await b.finishSaves();
    await removeDirs(root);
  }
});

// (fails before: yes for workers — rest unloaded the thread, but its profile still offered it as a personal chat)
for (const kind of ["chat", "linked", "worker"]) {
  test("Codex history and a follow-up after unloading and restarting a " + kind, async () => {
    const { root, upstream, stateFile, sent, records, other } = profile(kind === "worker");
    const bridge = () => new CodexBridge({ stateFile, log: () => {} });
    let b = bridge();
    const worker = kind === "worker";
    const at = {
      upstream, modelId: "gpt-6-astra", format: "anthropic", cwdHint: root,
      sessionPurpose: worker ? "worker" : "chat",
      conversationId: worker ? "subagent:sa_00000001" : "chain:" + kind,
      headers: worker ? {} : { "x-filament-compaction": "0" },
      onEvent: () => {},
    };
    const first = { role: "user", content: "one" };
    const body = { max_tokens: 100, model: "cx/gpt-6-astra", messages: [first] };
    const listed = async () => {
      const out = await b.listSessions(upstream);
      assert.equal(out.ok, true, out.error);
      return { offered: out.sessions.map((t) => t.sessionId), personal: records().map((t) => t.id) };
    };
    try {
      const start = await b.run({ ...at, body });
      const active = await listed();
      await b.restByRequest({ ...at, body });
      assert.equal(sent("thread/unsubscribe")[0]?.threadId, start.sessionId);
      const idle = await listed();
      await b.shutdown();
      await b.finishSaves();
      b = bridge();
      const reopened = await listed();
      const follow = await b.run({ ...at, body: { ...body, messages: [first, { role: "assistant", content: "Echo: one" }, { role: "user", content: "two" }] } });
      assert.deepEqual([follow.sessionId, follow.reused, follow.seeded], [start.sessionId, true, false]);
      assert.deepEqual(sent("thread/resume").map((p) => p.threadId), [start.sessionId]);
      assert.equal(sent("thread/start").length, 1);
      if (worker) assert.deepEqual(readdirSync(other), [start.sessionId + ".json"]);
      const visible = worker ? [] : [start.sessionId];
      const expected = { offered: visible, personal: visible };
      assert.deepEqual({ active, idle, reopened }, { active: expected, idle: expected, reopened: expected });
    } finally {
      await b.shutdown();
      await b.finishSaves();
      await removeDirs(root);
    }
  });
}

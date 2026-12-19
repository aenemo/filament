// @ts-check
// Account priorities must leave ordinary model picks, custom routes and the handoff boundary intact.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";
import { runningShellsOf, startCommandShell } from "../src/adapters/tools/hands.js";
import { agentCause } from "../src/adapters/agents/acp/failures.js";
import { claudeIdentity, claudeWindow, planStop } from "../src/core/agent-limits.js";
import { chooseModel, effortOf } from "../src/core/model-choice.js";
import { buildFamilies } from "../src/core/model-families.js";
import { defaultsOf, RULES } from "../src/core/schema.js";
import { createAgentAccounts } from "../src/services/agent-accounts.js";
import { goalBlockText, newGoal } from "../src/services/memory/goal.js";
import { Sink } from "../src/memory-import.js";
import { createAnthropicAccumulator } from "../src/ui/harness/lib/stream.js";
import { alternativesOf } from "../src/ui/lib/accounts.js";
import { FIXTURES, parseSse, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const now = 1_800_000_000_000;
const reset = now + 3_600_000;

test("a spent plan, a login under another name, paid overage and a metered login give different evidence", () => {
  const accounts = createAgentAccounts({ now: () => now });
  const identity = claudeIdentity({ kind: "account", label: "Claude Max", account: { email: "dev@example.com", plan: "max" } });
  const window = claudeWindow({ rateLimitType: "five_hour", utilization: 1, resetsAt: reset / 1000, status: "rejected" });
  assert.ok(identity && window);
  const source = "usage_update";
  accounts.report("home", { source, identity, windows: [window] });
  accounts.report("alias", { source, identity: { ...identity, email: "DEV@example.com" } });
  accounts.report("work", { source, identity: { ...identity, email: "ops@example.com" } });
  accounts.report("api", { source, identity: claudeIdentity({ kind: "api_key", label: "Anthropic API key" }) });
  const home = accounts.view("home");
  assert.ok(home);
  const limit = { upstream: "home", account: identity, freeAt: reset, reached: null, windows: [] };
  const rows = ["home", "alias", "work", "api"].map((upstream) => ({ agent: "claude-code", upstream, account: accounts.view(upstream) }));
  const alternatives = alternativesOf(limit, /** @type {any} */ (rows));
  assert.deepEqual(alternatives.same.map((r) => r.upstream), ["work", "api"], "manual choices omit the spent login even when the other reading shows room");
  assert.equal(accounts.view("api")?.identity?.billing, "metered");
  assert.equal(accounts.view("unknown"), null);
  const rate = { code: -32603, message: "Rate limited", data: { errorKind: "rate_limit" } };
  assert.deepEqual(agentCause(rate, home), { kind: "out", resets: reset });
  assert.equal(agentCause(rate, accounts.view("work"))?.kind, "rate");
  const overload = new Error("Overloaded");
  assert.equal(agentCause(overload)?.kind, "busy");
  assert.deepEqual(agentCause(overload, home), { kind: "out", resets: reset }, "a spent plan takes precedence over an overload in the health report");
  assert.equal(agentCause(new Error("Unknown failure"), null)?.kind, "busy");
  assert.equal(agentCause(new Error("model abc is not available to your account"), null)?.kind, "model");
  accounts.report("home", { source, extra: { using: true, status: "allowed" } });
  const paid = accounts.view("home");
  assert.ok(paid);
  assert.deepEqual([paid.identity?.billing, paid.extraCovers, paid.windows[0].state, planStop(paid, "sonnet")], ["plan", true, "spent", null]);
});

test("the worker picker respects pins and a restricted list even when another account offers more", () => {
  const upstreams = ["personal", "work", "other"].map((id) => ({
    id, name: id, type: "codex", enabled: true, acp: { command: "codex" },
    pricing: { "gpt-6-astra": { efforts: id === "work" ? ["low", "medium"] : ["low", "medium", "high"] } },
  }));
  const routes = upstreams.map(({ id }) => ({ match: id + "/*", upstream: id, upstreamModel: "{1}" }));
  const cfg = { rules: defaultsOf(RULES), upstreams, routes };
  const list = upstreams.map(({ id }) => ({ id: id + (id === "other" ? "/gpt-6-nano" : "/gpt-6-astra"), upstream: id, codingAgent: true, source: "discovered" }));
  const personal = "personal/gpt-6-astra";
  const work = "work/gpt-6-astra";
  const spent = new Set(["personal"]);
  /** @type {import("../src/core/model-choice.js").Book} */
  const book = {
    cfg, families: buildFamilies(cfg, list), now, problem: () => null,
    account: (id) => ({ signedOut: false, spent: spent.has(id), freeAt: spent.has(id) ? reset : null }),
  };
  const pinned = chooseModel(personal, null, book, { prefer: "work" });
  assert.ok(!pinned.ok);
  assert.match(pinned.error, /plan is used up/);
  const free = chooseModel("gpt-6-astra", null, book, { prefer: "personal" });
  assert.ok(free.ok);
  assert.equal(free.model, work);
  assert.equal(chooseModel("gpt-6-astra", "other", book).ok, false);
  assert.deepEqual([effortOf(personal, "high", book).level, effortOf(work, "high", book).level], ["high", "medium"], "an ordinary effort pick may round down");
  assert.equal(chooseModel("gpt-6-astra", null, book, { within: [personal] }).ok, false);
  spent.add("work");
  assert.equal(chooseModel("gpt-6-astra", null, book).ok, false);
});

async function chat(t, scenario) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-account-route-")));
  /** @type {(() => Promise<unknown>) | undefined} */
  let stop;
  t.after(async () => {
    try { await stop?.(); } finally { await removeDirs(root); }
  });
  const project = join(root, "project");
  mkdirSync(project);
  if (scenario.edit) execFileSync("git", ["init", "-q"], { cwd: project });
  const accounts = ["Personal", "Work"];
  const logs = accounts.map((label) => join(root, label + ".jsonl"));
  const calls = join(root, "calls.jsonl");
  const gate = join(root, "can-start");
  const app = await startApp({
    memory: true,
    configure: (cfg) => {
      assert.equal(cfg.rules.resilience.failover, false);
      if (scenario.failover) cfg.rules.resilience.failover = true;
      if (scenario.confirm !== undefined) cfg.experimental.askHandoff = scenario.confirm;
      if (scenario.inherited) cfg.sessions.defaults = { model: { codexSpeed: scenario.speed } };
      // The logins in the Fallback order, staying on one that serves until the chat's pick is chosen again.
      if (scenario.order) cfg.sessions.fallbackOrder = { ...cfg.sessions.fallbackOrder, rows: scenario.order.map((upstream) => ({ upstream, model: null })), goBack: false };
      cfg.upstreams = accounts.map((account, i) => {
        const slug = account.toLowerCase();
        const id = "codex-" + slug;
        const home = join(root, id);
        mkdirSync(home);
        writeFileSync(join(home, "fake-auth.json"), JSON.stringify(i && scenario.metered ? { OPENAI_API_KEY: "fixture" } : { email: slug + "@example.com" }));
        const env = {
          FAKE_CODEX_SIGNED_OUT: "home",
          FAKE_CODEX_VERSION: "0.177.1",
          ...(scenario.blocked && i ? { CODEX_HOME: home } : {}),
          FAKE_CODEX_SEEN: logs[i],
          ...(scenario.speed ? {
            FAKE_CODEX_THREAD_TIER: "priority",
            ...(!i || !scenario.noFast ? { FAKE_CODEX_TIERS: "1" } : {}),
            ...(i ? { FAKE_CODEX_CALLS: calls } : {}),
          } : {}),
          ...((scenario.edit || scenario.logReplies) && i ? { FAKE_CODEX_LOG_ACTIONS: "1" } : {}),
          ...(scenario.edit && !i ? { FAKE_CODEX_WRITE_ONCE: join(project, "amber.txt") } : {}),
          ...(scenario.changeOnOpen && i === 1 ? { FAKE_CODEX_TIERS: "change-on-open" } : {}),
          ...(scenario.holdBackup && i === 1 ? { FAKE_CODEX_START_GATE: gate, FAKE_CODEX_CALLS: calls } : {}),
          ...(scenario.holdHistory && i === 1 ? { FAKE_CODEX_TICK_DIR: root, FAKE_CODEX_CALLS: calls } : {}),
          FAKE_CODEX_FAIL_QUIET: i === 0 ? scenario.failure || (scenario.text === "before" ? "1" : "0") : "0",
          ...(scenario.order ? { FAKE_CODEX_SPENT: scenario.spent?.includes(id) ? "1" : "0" } : {}),
        };
        return {
          id, name: "Codex · " + account, type: "codex", enabled: true,
          ...(scenario.workWindow && i === 1 ? { pricing: { "gpt-6-astra": { contextTokens: scenario.workWindow } } } : {}),
          acp: { account, ...(scenario.blocked && i ? {} : { home }), ...(scenario.worker && !i ? { shareWorkerHistory: true } : {}), ...(i === 1 && scenario.noSeed ? { seedHistory: false } : {}), ...(i === 1 && scenario.catchUp === false ? { catchUp: false } : {}), command: NODE, args: [join(FIXTURES, "fake-codex-app-server.mjs")], env, cwdDefault: project, permissions: "allow-all" },
        };
      });
      cfg.routes = [
        { match: "codex-personal/*", upstream: "codex-personal", upstreamModel: "{1}", fallbacks: scenario.backup ? [{ upstream: "codex-work", upstreamModel: "{1}" }] : [] },
        { match: "codex-work/*", upstream: "codex-work", upstreamModel: "{1}" },
      ];
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [project], readerModel: "" };
      cfg.memory.autopilot = { enabled: false };
    },
  });
  stop = () => app.stop();
  // On its own account until a test chooses the Fallback order for it: a new chat starts on the order (sessions `create`).
  const made = await app.api("/api/sessions", { method: "POST", body: { cwd: project, model: "codex-personal/gpt-6-astra", preset: "plain", settings: { model: { fallbackOrder: false } } } });
  assert.equal(made.status, 200, await made.clone().text());
  const { id } = await made.json();
  return { app, id, logs, gate, calls, project, root };
}

for (const scenario of [
  { name: "default failover off", backup: true, failover: false, text: "before", handedOn: false, serves: false },
  { name: "pinned route without backups", backup: false, failover: true, text: "before", handedOn: false, serves: false },
  { name: "a custom backup before output", backup: true, failover: true, text: "before", handedOn: true, serves: true },
  { name: "a scripted limit on both accounts before any work", backup: true, failover: true, text: "~fail", handedOn: true, serves: false },
  { name: "a completed tool before the limit", backup: true, failover: true, text: "~fail-tool", handedOn: false, serves: false },
  { name: "a partial answer before the limit", backup: true, failover: true, text: "~fail-spent", handedOn: false, serves: false },
]) {
  test("Codex account handoff without account priorities: " + scenario.name, async (t) => {
    const { app, id, logs } = await chat(t, scenario);
    const response = await app.api(`/api/sessions/${id}/turns`, { method: "POST", body: { content: scenario.text, stream: true, runEvents: true } });
    const request = String(response.headers.get("x-filament-request-id"));
    const stream = await response.text();
    if (scenario.text === "~fail-spent") assert.match(stream, /Starting on it\./);
    const events = parseSse(stream).filter((f) => f.event === "filament_run").map((f) => f.data.event);
    const rec = await until(async () => {
      const r = await app.record(request);
      return r?.acp?.run && r.status !== "pending" ? r : null;
    }, "the account's final run record");
    const counts = logs.map((file) => !existsSync(file) ? 0 : readFileSync(file, "utf8").trim().split("\n").filter((line) => JSON.parse(line).what === "prompt").length);
    const { handedOn } = scenario;
    assert.deepEqual(counts, [1, handedOn ? 1 : 0]);
    const owner = handedOn ? "work" : "personal";
    assert.deepEqual([rec.status, rec.upstream, rec.attempt], [scenario.serves ? "ok" : "error", "codex-" + owner, handedOn ? 2 : 1]);
    if (handedOn) {
      assert.deepEqual(rec.failover.trail.map((entry) => entry.upstream), ["codex-personal"]);
      if (scenario.serves) assert.equal(rec.failover.servedBy, "codex-work");
    } else assert.equal(rec.failover, undefined, "no backup was attempted, even one that failed before its prompt");
    if (!scenario.serves) assert.equal(rec.failure?.kind, "limit");
    const partial = scenario.text === "~fail-tool" || scenario.text === "~fail-spent";
    const receipt = parseSse(stream).find((f) => f.event === "error")?.data.error?.accountRecovery;
    assert.equal(receipt?.state, partial ? "paused" : undefined);
    if (partial) {
      const tr = await (await app.api("/api/sessions/" + id + "/transcript?work=0")).json();
      assert.deepEqual(tr.turns[0].accountRecovery, receipt);
      assert.equal(receipt.manual, true);
    }
    assert.deepEqual(events.filter((e) => e.type === "tool-end").map((e) => [e.id, e.ok]), scenario.text === "~fail-tool" ? [["cmd_before_limit", true]] : []);
    assert.equal(rec.acp.account.email, owner + "@example.com");
    const attempts = /** @type {any} */ (app.app).usage.records.filter((r) => r.parentRequest === request);
    assert.deepEqual(
      attempts.map((r) => [r.upstream, r.acp.account.email, r.status, r.tokens.input, r.tokens.cacheRead, r.tokens.output]),
      scenario.serves ? [["codex-personal", "personal@example.com", "error", 400, 1000, 50]] : [],
      "a failed model call before handoff is charged once to its own account",
    );
  });
}

for (const part of ["work", "receipt"]) test("a failed " + part + " save cannot restart an interrupted request", async (t) => {
  const { app, id, logs } = await chat(t, { confirm: false, order: priority, backup: true, failover: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const a = app.app.memory.archive;
  assert.ok(a);
  let failed = false;
  const save = a.mergeTurnMeta.bind(a);
  if (part === "work") t.mock.method(a, "addWork", () => {
    failed = true;
    throw new Error("simulated write failure");
  });
  else t.mock.method(a, "mergeTurnMeta", (turn, patch) => {
    if (!failed && patch?.accountRecovery) {
      failed = true;
      throw new Error("simulated receipt failure");
    }
    return save(turn, patch);
  });
  const response = await app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    content: "~fail-read check", stream: true, runEvents: true,
    settingsPatch: { model: { fallbackOrder: true, accountRecovery: true } },
  } });
  const receipt = parseSse(await response.text()).find((f) => f.event === "error")?.data.error?.accountRecovery;
  assert.equal(failed, true);
  assert.equal(receipt?.state, "paused");
  assert.match(receipt.reason, /could not save/i);
  const row = await until(() => {
    const first = a.turnBodies(id)[0];
    return first?.meta?.settingsHash && first;
  }, "failed turn archived");
  assert.deepEqual(row.meta.accountRecovery, receipt);
  assert.deepEqual(promptCounts(logs), [1, 0]);
});

const priority = ["codex-personal", "codex-work"];
const promptCounts = (logs) => logs.map((path) => !existsSync(path) ? 0 : readFileSync(path, "utf8").trim().split("\n").filter((line) => JSON.parse(line).what === "prompt").length);

for (const scenario of [
  { name: "choose work first", order: [...priority].reverse(), counts: [0, 1], owner: "work" },
  { name: "skip a spent plan", spent: priority.slice(0, 1), counts: [0, 1], owner: "work" },
  { name: "refuse two spent plans", spent: priority, counts: [0, 0] },
  // The order itself is the consent to use its rows (the owner's of 12-19): Backups governs a route's own backups alone.
  { name: "Backups off: the order still goes on with the next login", spent: priority.slice(0, 1), off: true, counts: [0, 1], owner: "work" },
  { name: "Backups off: a confirmed limit before output still hands on", failure: "1", off: true, counts: [1, 1], owner: "work" },
  { name: "a confirmed limit before output", failure: "1", counts: [1, 1], owner: "work" },
  { name: "overload is not a quota refusal", failure: "busy", counts: [1, 0], owner: "personal", failed: true },
  { name: "a completed tool", text: "~fail-tool", counts: [1, 0], owner: "personal", failed: true },
  { name: "a partial answer", text: "~fail-spent", counts: [1, 0], owner: "personal", failed: true },
]) {
  test("automatic Codex accounts: " + scenario.name, async (t) => {
    const { app, id, logs } = await chat(t, { ...scenario, backup: true, failover: !scenario.off, order: scenario.order || priority });
    const models = await (await app.api("/api/models?all=1&refresh=1")).json();
    for (const up of priority) assert.ok(models.families.some((f) => f.id === up + "/gpt-6-astra"), up);
    const at = "/api/sessions/" + id;
    const preview = await (await app.api("/api/account-priorities/codex/preview", { method: "POST", body: { session: id } })).json();
    assert.equal(preview.chosen?.upstream ?? null, !scenario.owner ? null : scenario.counts[0] ? priority[0] : priority[1]);
    if (!scenario.owner) assert.equal(preview.backup, null);
    assert.deepEqual(promptCounts(logs), [0, 0]);
    const response = await app.api(at + "/turns", { method: "POST", body: {
      content: scenario.text || "start", stream: true, runEvents: true, settingsPatch: { model: { fallbackOrder: true } },
    } });
    const stream = await response.text();
    if (!scenario.owner) {
      assert.equal(response.status, 409, stream.slice(-500));
      assert.match(stream, /No eligible account/);
      assert.equal(JSON.parse(stream).accountUnavailable, true);
    } else {
      const request = response.headers.get("x-filament-request-id");
      assert.ok(request, stream.slice(-500));
      const rec = await until(async () => {
        const r = await app.record(request);
        return r?.acp?.run && r.status !== "pending" ? r : null;
      }, "automatic account turn");
      const tries = scenario.counts[0] + scenario.counts[1];
      assert.deepEqual([rec.status, rec.upstream, rec.attempt], [scenario.failed ? "error" : "ok", "codex-" + scenario.owner, tries], stream.slice(-500));
      if (tries === 1) assert.equal(rec.failover, undefined);
      else assert.deepEqual(rec.failover.trail.map((entry) => entry.upstream), ["codex-personal"]);
      assert.equal(rec.acp.account.email, scenario.owner + "@example.com");
    }
    assert.deepEqual(promptCounts(logs), scenario.counts);
  });
}

for (const scenario of [
  { name: "inherited Fast after a plan refusal", speed: "fast", inherited: true, failure: "1", tier: "priority" },
  { name: "explicit Standard on a Fast thread after a plan refusal", speed: "standard", failure: "1", tier: "default" },
  { name: "the Fast thread default on a preselected backup", speed: "inherit", spent: [priority[0]], tier: undefined },
  { name: "inherit on an account without Fast", speed: "inherit", spent: [priority[0]], noFast: true, tier: undefined },
  { name: "no Fast offer on the only remaining account", speed: "fast", spent: [priority[0]], noFast: true },
]) test("automatic account Speed: " + scenario.name, async (t) => {
  const { app, id, logs, calls } = await chat(t, { ...scenario, order: priority, backup: true, failover: true, confirm: false });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const at = "/api/sessions/" + id;
  const body = { content: "remember violet", stream: true, runEvents: true, settingsPatch: { model: {
    effort: "high", fallbackOrder: true, ...(!scenario.inherited && { codexSpeed: scenario.speed }),
  } } };
  const res = await app.api(at + "/turns", { method: "POST", body });
  const reply = await res.text();
  const heard = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const starts = heard.filter((c) => c.method === "turn/start");
  if (scenario.noFast && scenario.speed === "fast") {
    assert.equal(res.status, 409, reply.slice(-450));
    assert.match(reply, /speed/i);
    assert.deepEqual(promptCounts(logs), [0, 0]);
    assert.equal(heard.some((c) => ["turn/start", "thread/start", "thread/inject_items"].includes(c.method)), false);
    return;
  }
  assert.equal(res.status, 200, reply.slice(-450));
  assert.deepEqual(promptCounts(logs), [scenario.failure ? 1 : 0, 1]);
  assert.deepEqual(starts.map(({ params: p }) => [p.model, p.effort, p.serviceTierForTurn]), [["gpt-6-astra", "high", scenario.tier]]);
  assert.equal(heard.some((c) => Object.hasOwn(c.params || {}, "serviceTier")), false);
  const receipt = { choice: scenario.speed, thread: scenario.noFast ? null : "fast", served: null };
  const row = await until(async () => {
    const last = (await (await app.api(at + "/transcript?work=0")).json()).turns.at(-1);
    return last?.facts?.codexSpeed && last;
  }, "last speed receipt");
  assert.equal(row.accountChoice.upstream, priority[1]);
  assert.deepEqual(row.facts.codexSpeed, receipt);
  const status = async () => (await (await app.api(at + "/settings?speed=1")).json()).codexSpeed;
  const speed = await status();
  assert.deepEqual(speed.last, receipt);
  assert.equal(speed.offer.fast, !scenario.noFast, "show the answering account's offer");
  const manual = await app.api(at + "/settings", { method: "PATCH", body: { patch: { model: { fallbackOrder: false } } } });
  assert.equal(manual.status, 200, await manual.text());
  assert.equal((await status()).last, null, "the backup's speed does not belong to the manually selected primary");
});

for (const follow of [false, true]) test("an explicit worker decision cannot fail over to a different account " + (follow ? "on a follow-up" : "on launch"), async (t) => {
  const { app, id, logs } = await chat(t, { backup: true, failover: true, blocked: true, worker: true });
  const base = "/api/sessions/" + id;
  const asked = await app.api(base + "/subagents", { method: "POST", body: {
    worker: "reviewer", model: "codex-work/gpt-6-astra", prompt: follow ? "Check it" : "~fail", deliver: false, workerChoices: true,
  } });
  assert.equal(asked.status, 202, await asked.clone().text());
  const { choice } = await asked.json();
  const at = base + "/worker-choices/" + choice.id;
  const model = "codex-personal/gpt-6-astra";
  const { target } = await (await app.api(at + "?model=" + encodeURIComponent(model))).json();
  const answer = await app.api(at, { method: "POST", body: {
    answer: "start", model, version: target.version,
  } });
  assert.equal(answer.status, 200, await answer.clone().text());
  const sid = (await answer.json()).choice.agent;
  const result = () => until(async () => {
    const row = (await (await app.api(base + "/subagents/" + sid)).json()).subagent;
    return row?.status && row.status !== "running" ? row : null;
  }, "the account chosen for the worker");
  if (follow) {
    assert.equal((await result()).status, "done");
    const more = await app.api(base + "/subagents/" + sid + "/follow-up", { method: "POST", body: { prompt: "~fail" } });
    assert.equal(more.status, 200, await more.clone().text());
  }
  const sa = await result();
  assert.equal(sa.model, "codex-personal/gpt-6-astra");
  assert.equal(sa.status, "failed");
  assert.deepEqual(promptCounts(logs), [follow ? 2 : 1, 0]);
});

for (const blocked of [false, true]) test("Same as the main agent uses the answering account with " + (blocked ? "worker history blocked" : "a separate worker profile"), async (t) => {
  const { app, id, logs } = await chat(t, { order: [...priority].reverse(), backup: true, failover: true, worker: true, blocked });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const at = "/api/sessions/" + id;
  const sent = await app.api(at + "/turns", { method: "POST", body: {
    content: "read violet", stream: true, runEvents: true,
    settingsPatch: { model: { fallbackOrder: true }, subagents: { pool: [{ model: "" }] } },
  } });
  assert.equal(sent.status, 200, await sent.text());
  assert.deepEqual(promptCounts(logs), [0, 1]);
  const launch = () => app.api(at + "/subagents", { method: "POST", body: { worker: "reviewer", prompt: "Check indigo", deliver: false } });
  if (blocked) {
    const refused = await launch();
    assert.equal(refused.status, 400, await refused.clone().text());
    assert.match(await refused.text(), /Share worker history/i);
    assert.deepEqual(promptCounts(logs), [0, 1]);
    const share = await app.api("/api/agent-accounts/" + priority[1], { method: "PATCH", body: { shareWorkerHistory: true } });
    assert.equal(share.status, 200, await share.text());
  }
  const res = await launch();
  assert.equal(res.status, 200, await res.clone().text());
  const sid = (await res.json()).subagent.id;
  const worker = await until(async () => {
    const list = (await (await app.api(at + "/subagents")).json()).subagents;
    const row = list.find((s) => s.id === sid);
    return row && row.status !== "running" && row;
  }, "worker on the answering account");
  assert.equal(worker.status, "done", worker.exchanges[0]?.error);
  assert.deepEqual(promptCounts(logs), [0, 2]);
  assert.equal(worker.model, "codex-work/gpt-6-astra");
  const prompts = readFileSync(logs[1], "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((r) => r.what === "prompt");
  assert.notEqual(prompts[0].sessionId, prompts[1].sessionId);
  assert.match(prompts[1].text, /Check indigo/);
  // A side task names its own model in both fields, independently of the chat.
  const side = "codex-personal/gpt-6-astra";
  const explicit = app.app.subagents.launch({ origin: "agent", chainId: id, worker: "reviewer",
    prompt: "Review separately", task: { id: "review", review: false }, parentModel: side, model: side, dry: true });
  if (!explicit.ok) assert.fail(explicit.error);
  assert.equal(explicit.dry?.model, side);
  // A held tool call passes the model shown on the card back to launch at acceptance.
  const delayed = () => app.app.subagents.launch({ origin: "agent", chainId: id, worker: "reviewer",
    prompt: "Recheck indigo", parentModel: worker.model, deliver: false });
  const accounts = app.app.accounts;
  if (blocked) accounts.report(priority[1], { source: "account/rateLimits/read", credits: { has: true, unlimited: false, balance: "5" } });
  else {
    const identity = accounts.view(priority[1])?.identity;
    assert.ok(identity);
    accounts.report(priority[1], { source: "account/read", identity: { ...identity, email: "third@example.org" } });
  }
  const stale = await launch();
  assert.equal(stale.status, 400, (await stale.clone().text()).slice(0, 250));
  assert.match(await stale.text(), /eligible plan account/i);
  const held = delayed();
  assert.equal(held.ok, false, "a held model must be rechecked when the person accepts");
  if (!held.ok) assert.match(held.error, /account/i);
  assert.deepEqual(promptCounts(logs), [0, 2]);
});

test("an Orchestrator keeps the approved Goal and runs the Workflow review on the answering account", async (t) => {
  const { app, id, logs, calls } = await chat(t, {
    order: [...priority].reverse(), failover: true, backup: true, speed: "fast", inherited: true, confirm: false,
  });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const at = "/api/sessions/" + id;
  const goal = { ...newGoal("Review both colors. Keep all files intact.", { now: Date.now() }),
    status: /** @type {const} */ ("active"), acceptedAt: Date.now(), manual: true, slice: "Inspect only the indigo label." };
  app.app.memory.setGoal(id, goal);
  const sent = await app.api(at + "/turns", { method: "POST", body: {
    content: "Read the agreed label.", stream: true, runEvents: true,
    settingsPatch: { model: { meta: "orchestrator", fallbackOrder: true, effort: "high" },
      subagents: { pool: [{ model: "" }] } },
  } });
  assert.equal(sent.status, 200, (await sent.text()).slice(-350));
  assert.deepEqual(promptCounts(logs), [0, 1]);
  const wire = () => readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const scope = wire().flatMap((r) => r.method === "thread/start" ? [r.params.developerInstructions] :
    r.method === "turn/start" ? r.params.input.map((/** @type {any} */ part) => part.text) : []);
  assert.ok(scope.some((text) => text?.includes(goalBlockText(goal))), "send the complete approved Goal");
  const settings = await (await app.api(at + "/settings")).json();
  assert.equal(settings.effective.model.meta, "orchestrator");
  assert.equal(settings.orderAgent, "codex", "the read says whose logins its turns walk, as the model chip shows it");
  const draft = await app.api(at + "/flows", { method: "POST", body: {
    title: "Check the label", goal: goal.slice,
    steps: [
      { why: "Get an independent reading", boxes: [{ id: "inspect", agent: "reviewer", readOnly: true, words: "Check indigo without editing." }] },
      { why: "Wait for approval", boxes: [{ id: "approve", review: true, needs: ["inspect"], words: "Accept the check?" }] },
    ],
  } });
  assert.equal(draft.status, 200, await draft.clone().text());
  const run = at + "/flows/" + (await draft.json()).flow.id;
  const start = await app.api(run + "/start", { method: "POST", body: {} });
  assert.equal(start.status, 200, await start.text());
  const flow = await until(async () => {
    const f = await (await app.api(run)).json();
    return f.state === "holds" || f.steps[1].boxes[0].state === "asking" ? f : null;
  }, "the Workflow's approval step");
  assert.equal(flow.steps[1].boxes[0].state, "asking", JSON.stringify(flow.hold));
  assert.deepEqual(promptCounts(logs), [0, 2]);
  const turns = wire().filter((r) => r.method === "turn/start").map((r) => r.params);
  assert.equal(turns.length, 2);
  assert.notEqual(turns[0].threadId, turns[1].threadId);
  assert.equal(turns[0].effort, "high");
  assert.deepEqual(turns.map((p) => p.serviceTierForTurn), ["priority", "priority"]);
  assert.ok(JSON.stringify(turns[1].input).includes(goal.slice));
  assert.match(JSON.stringify(turns[1].input), /Check indigo without editing/);
});

test("Stop while the backup is opening prevents its first prompt", async (t) => {
  const { app, id, logs, gate, calls } = await chat(t, { order: priority, backup: true, failover: true, failure: "1", holdBackup: true });
  const at = "/api/sessions/" + id;
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const sending = app.api(at + "/turns", { method: "POST", body: {
    content: "start", stream: true, runEvents: true, settingsPatch: { model: { fallbackOrder: true } },
  } });
  try {
    await until(() => existsSync(calls) && readFileSync(calls, "utf8").includes('"thread/start"'), "the backup thread opens");
    assert.deepEqual(promptCounts(logs), [1, 0]);
    const stop = await app.api(at + "/stop", { method: "POST", body: {} });
    assert.equal(stop.status, 200, await stop.clone().text());
  } finally {
    writeFileSync(gate, "");
  }
  const response = await sending;
  await response.text();
  const request = String(response.headers.get("x-filament-request-id"));
  const rec = await until(async () => {
    const r = await app.record(request);
    return r && r.status !== "pending" ? r : null;
  }, "stopped account change");
  assert.equal(rec.acp.run.status, "stopped");
  assert.equal(rec.stopReason, "cancelled");
  assert.deepEqual(promptCounts(logs), [1, 0]);
});

test("an account change in an existing chat asks before migrating and keeps the pending message", async (t) => {
  const { app, id, logs } = await chat(t, { order: [...priority].reverse(), backup: true, failover: true, confirm: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const at = "/api/sessions/" + id;
  const send = (body) => app.api(at + "/turns", { method: "POST", body: { stream: true, runEvents: true, ...body } });
  const first = await send({ content: "remember amber" });
  assert.equal(first.status, 200, await first.text());
  assert.deepEqual(promptCounts(logs), [1, 0]);
  const question = await send({ content: "continue violet", settingsPatch: { model: { fallbackOrder: true } } });
  assert.equal(question.status, 409, await question.clone().text());
  assert.equal((await question.json()).switchQuestion?.to?.upstream, "codex-work");
  assert.deepEqual(promptCounts(logs), [1, 0]);
  for (const origin of [{ by: "flow" }, { unattended: true }]) {
    const held = await send({ content: "background request", ...origin });
    const detail = await held.text();
    assert.equal(held.status, 409, detail.slice(-320));
    assert.match(detail, /confirm the account change/i);
    assert.deepEqual(promptCounts(logs), [1, 0]);
    assert.ok(!existsSync(logs[1]) || !readFileSync(logs[1], "utf8").includes("remember amber"));
  }
  const second = await send({ content: "continue violet", carry: "plain" });
  assert.equal(second.status, 200, await second.text());
  assert.deepEqual(promptCounts(logs), [1, 1]);
  const heard = readFileSync(logs[1], "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const history = heard.find((row) => row.what === "history");
  const prompt = heard.find((row) => row.what === "prompt");
  const receipt = (await (await app.api(at + "/transcript?work=0")).json()).turns.at(-1).accountChoice;
  assert.equal(receipt.from, priority[0]);
  assert.equal(receipt.upstream, priority[1]);
  assert.match(receipt.reason, /order/i);
  assert.match(history?.text || "", /remember amber/);
  assert.equal(history.sessionId, prompt.sessionId);
  assert.doesNotMatch(history.text, /continue violet/);
  assert.equal(prompt.text.match(/continue violet/g)?.length, 1);
  const third = await send({ content: "next" });
  assert.equal(third.status, 200, await third.text());
  assert.deepEqual(promptCounts(logs), [1, 2]);
  const follow = await send({ by: "flow", content: "same account" });
  assert.equal(follow.status, 200, await follow.text());
  assert.deepEqual(promptCounts(logs), [1, 3]);
});

for (const evidence of ["earlier turn", "account receipt", "held session", "unknown"]) {
  test("automatic switch after a restart checks the origin from " + evidence, async (t) => {
    // The chat on Personal walks it first, and its spent plan sends the order on to Work.
    const { app, id, logs } = await chat(t, { order: [priority[1]], spent: [priority[0]], backup: true, failover: true, confirm: true });
    await (await app.api("/api/models?all=1&refresh=1")).text();
    const send = (body) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { stream: true, runEvents: true, ...body } });
    const earlier = evidence === "earlier turn";
    if (earlier) {
      const prior = await send({ content: "first amber" });
      assert.equal(prior.status, 200, await prior.text());
    }
    const archive = app.app.memory.archive;
    assert.ok(archive);
    const { turnId } = archive.beginTurn(id, {
      userMessage: { role: "user", content: "cut short" }, running: true, startedAt: 1, window: "harness",
    });
    if (evidence === "held session") archive.mergeTurnMeta(turnId, { cut: { held: { upstream: priority[0], tokens: 500 } } });
    if (evidence === "account receipt") archive.mergeTurnMeta(turnId, { accountChoice: {
      upstream: priority[0], agent: "codex", model: "codex-personal/gpt-6-astra", at: 1, billing: "plan",
    } });
    const preview = await app.api("/api/account-priorities/codex/preview", { method: "POST", body: { session: id } });
    if (evidence === "unknown") {
      assert.equal(preview.status, 409);
      assert.match(await preview.text(), /previous account/i);
    } else assert.equal((await preview.json()).chosen?.upstream, priority[1]);
    const next = await send({ content: "check progress", settingsPatch: { model: { fallbackOrder: true } } });
    assert.equal(next.status, 409, (await next.clone().text()).slice(-260));
    if (evidence === "unknown") assert.match(await next.text(), /previous account/i);
    else assert.equal((await next.json()).switchQuestion?.to?.upstream, priority[1]);
    const resume = await send({ by: "resume" });
    assert.equal(resume.status, 409, (await resume.clone().text()).slice(-260));
    assert.match(await resume.text(), /confirm the account change|previous account/i);
    assert.deepEqual(promptCounts(logs), [earlier ? 1 : 0, 0]);
  });
}

for (const failed of [false, true]) test("an imported conversation can preview an account and confirm the first local handoff" +
  (failed ? " after a tool completed without a final reply" : ""), async (t) => {
  const { app, id, logs } = await chat(t, { order: [...priority].reverse(), backup: true, failover: true, confirm: true, logReplies: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const archive = app.app.memory.archive;
  assert.ok(archive);
  const sink = new Sink(archive, { agent: "Codex" });
  sink.turns(archive.getChain(id), [{
    user: { role: "user", content: "imported amber" }, model: "external",
    work: failed ? [
      { role: "assistant", content: [{ type: "tool_use", id: "w1", name: "read", input: { path: "project.txt" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "w1", content: "imported indigo" }] },
    ] : [],
    final: failed ? undefined : { role: "assistant", content: "imported violet" },
    meta: { facts: { upstream: null, model: "external" }, ...(failed ? { failed: { cause: "interrupted violet" } } : {}) },
  }]);
  const preview = await app.api("/api/account-priorities/codex/preview", { method: "POST", body: { session: id } });
  assert.equal(preview.status, 200, await preview.clone().text());
  assert.equal((await preview.json()).chosen?.upstream, priority[1]);
  const send = (body) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    stream: true, runEvents: true, content: "next saffron", ...body,
  } });
  const question = await send({ settingsPatch: { model: { fallbackOrder: true } } });
  assert.equal(question.status, 409, (await question.clone().text()).slice(-260));
  const { from, to } = (await question.json()).switchQuestion;
  assert.equal(from.name, "Imported chat");
  assert.equal(from.model, "external");
  assert.equal(to.upstream, priority[1]);
  const background = await send({ by: "flow" });
  assert.equal(background.status, 409, (await background.clone().text()).slice(-260));
  assert.match(await background.text(), /confirm the account change/i);
  assert.deepEqual(promptCounts(logs), [0, 0]);
  const confirmed = await send({ carry: "plain" });
  assert.equal(confirmed.status, 200, (await confirmed.text()).slice(-260));
  assert.deepEqual(promptCounts(logs), [0, 1]);
  const log = readFileSync(logs[1], "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const session = log.find((row) => row.what === "prompt")?.sessionId;
  assert.ok(session);
  const history = log.find((row) => row.what === "history" && row.sessionId === session)?.text || "";
  const replies = log.find((row) => row.what === "actions" && row.sessionId === session)?.text || "";
  assert.match(history, /imported amber/);
  if (failed) {
    assert.match(history, /imported indigo/);
    assert.match(replies, /interrupted violet/);
  } else assert.match(replies, /imported violet/);
  assert.equal(to.model, "gpt-6-astra");
});

test("a local attempt on an imported turn still needs proof of its account after restart", async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: true, confirm: true });
  const archive = app.app.memory.archive;
  assert.ok(archive);
  const userMessage = { role: "user", content: "check amber" };
  const sink = new Sink(archive, { agent: "Codex" });
  sink.turns(archive.getChain(id), [{
    user: userMessage, work: [{ role: "assistant", content: "checking the files" }], meta: { failed: { cause: "interrupted" } },
  }]);
  const { turnId } = archive.turnBodies(id)[0];
  const retry = archive.beginTurn(id, { userMessage, requestId: "local-request", running: true, startedAt: 1 });
  assert.equal(retry.turnId, turnId);
  const preview = await app.api("/api/account-priorities/codex/preview", { method: "POST", body: { session: id } });
  assert.equal(preview.status, 409);
  assert.match(await preview.text(), /previous account/i);
  assert.deepEqual(promptCounts(logs), [0, 0]);
});

test("a first turn interrupted after a tool still needs confirmation to hand off its work", async (t) => {
  const { app, id, logs } = await chat(t, { order: [...priority].reverse(), backup: true, failover: true, confirm: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const send = (body) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { stream: true, runEvents: true, ...body } });
  const first = await send({ content: "~fail-tool interrupted amber" });
  assert.match(await first.text(), /usage limit/i);
  assert.ok(app.app.memory.archive?.turnBodies(id)[0].work.length);
  const next = await send({ content: "check the result", settingsPatch: { model: { fallbackOrder: true } } });
  assert.equal(next.status, 409, (await next.clone().text()).slice(-320));
  assert.equal((await next.json()).switchQuestion?.to?.upstream, "codex-work");
  const resume = await send({ by: "resume" });
  assert.equal(resume.status, 409, (await resume.clone().text()).slice(-320));
  assert.match(await resume.text(), /confirm the account change/i);
  assert.deepEqual(promptCounts(logs), [1, 0]);
});

for (const handoff of [false, true]) test("effort changes during an automatic turn wait for account selection on the next turn" + (handoff ? " after a quota refusal" : ""), async (t) => {
  const { app, id, logs } = await chat(t, { order: handoff ? priority : [...priority].reverse(), failure: handoff ? "1" : "0", backup: true, failover: true, confirm: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const at = "/api/sessions/" + id;
  const response = await app.api(at + "/turns", { method: "POST", body: {
    content: "~slow", stream: true, runEvents: true, settingsPatch: { model: { fallbackOrder: true } },
  } });
  const read = response.text();
  try {
    await until(() => promptCounts(logs)[1] === 1, "the chosen account takes the message");
    assert.equal((await (await app.api(at + "/switch")).json()).switch?.on?.upstream, "codex-work");
    const tuned = await app.api(at + "/settings", { method: "PATCH", body: { patch: { model: { effort: "high" } } } });
    assert.equal(tuned.status, 200, await tuned.clone().text());
    const pending = (await (await app.api(at + "/switch")).json()).switch?.pending;
    assert.ok(pending);
    assert.match(pending.stays || "", /account/i);
    assert.equal((await app.api(at + "/switch", { method: "POST", body: { when: "step", id: pending.id } })).status, 409);
  } finally {
    await app.api(at + "/stop", { method: "POST", body: { force: true } });
    await read;
  }
  assert.deepEqual(promptCounts(logs), handoff ? [1, 1] : [0, 1]);
});

test("a login change while opening Codex stops the handoff before history or a prompt goes out", async (t) => {
  const { app, id, logs } = await chat(t, { order: [...priority].reverse(), backup: true, failover: true, confirm: true, changeOnOpen: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const send = (body) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { stream: true, runEvents: true, ...body } });
  const first = await send({ content: "remember amber" });
  assert.equal(first.status, 200, await first.text());
  const question = await send({ content: "continue violet", settingsPatch: { model: { fallbackOrder: true } } });
  assert.equal(question.status, 409, await question.clone().text());
  assert.equal((await question.json()).switchQuestion?.to?.upstream, "codex-work");
  const second = await send({ content: "continue violet", carry: "plain" });
  const stream = await second.text();
  assert.match(stream, /account changed/i);
  const seen = readFileSync(logs[1], "utf8").trim().split("\n").map((line) => JSON.parse(line).what);
  assert.ok(seen.includes("open"));
  assert.ok(!seen.includes("history"), seen.join(", "));
  assert.deepEqual(promptCounts(logs), [1, 0]);
});

for (const interrupted of [false, true]) test("a successful early handoff stays on the backup for the next send in that chat" + (interrupted ? " after a restart before later work reached the agent" : ""), async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: true, confirm: true, failure: "1" });
  const refresh = async () => (await app.api("/api/models?all=1&refresh=1")).text();
  await refresh();
  const at = "/api/sessions/" + id;
  const send = (body) => app.api(at + "/turns", { method: "POST", body: { stream: true, runEvents: true, ...body } });
  const first = await send({ content: "start amber", settingsPatch: { model: { fallbackOrder: true } } });
  assert.equal(first.status, 200, await first.text());
  assert.deepEqual(promptCounts(logs), [1, 1]);
  const archive = app.app.memory.archive;
  assert.ok(archive);
  assert.equal(archive.turnBodies(id).at(-1).meta.accountChoice.upstream, "codex-work");
  const choice = (await (await app.api(at + "/transcript?work=0")).json()).turns.at(-1).accountChoice;
  assert.deepEqual(choice, { agent: "codex", upstream: "codex-work", from: "codex-personal", billing: "plan", reason: "Plan limit reached." });
  if (!interrupted) {
    const row = archive.turnBodies(id).at(-1);
    archive.mergeTurnMeta(row.turnId, { facts: null });
    const early = (await (await app.api(at + "/transcript?work=0")).json()).turns.at(-1);
    assert.equal(early.facts, null, "an account receipt cannot signal that usage has settled");
    assert.equal(early.accountChoice.upstream, "codex-work");
    archive.mergeTurnMeta(row.turnId, { facts: row.meta.facts });
  }
  if (interrupted) archive.beginTurn(id, {
    requestId: "req-cut", model: "codex-personal/gpt-6-astra", upstream: "codex-work", startedAt: 1000, running: true,
    client: "harness", window: "harness", userMessage: { role: "user", content: [{ type: "text", text: "unconfirmed" }] },
  });
  await refresh();
  const accounts = app.app.accounts;
  const personal = accounts.view(priority[0]);
  assert.ok(personal);
  accounts.report(priority[0], { source: "account/rateLimits/read", identity: personal.identity, reached: null,
    windows: [{ id: "session", kind: "session", label: "Five hours", windowMins: 300, usedPercent: 5, status: "allowed", resetsAt: Date.now() + 300_000 }],
    credits: { has: false, unlimited: false, balance: null } });
  assert.equal(accounts.view(priority[0])?.spent, false);
  if (interrupted) assert.equal(archive.turnBodies(id).at(-1).meta.running, 1000);
  const second = await send({ content: "follow up violet" });
  assert.equal(second.status, 200, (await second.text()).slice(0, 400));
  assert.deepEqual(promptCounts(logs), [1, 2]);
  const prompts = readFileSync(logs[1], "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((row) => row.what === "prompt");
  assert.equal(prompts[1].sessionId, prompts[0].sessionId);
  assert.match(prompts[1].text, /follow up violet/);
});

for (const confirm of [false, true]) test("a quota refusal before work in an existing chat respects Ask before a handoff " + (confirm ? "on" : "off"), async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: true, confirm, failure: "marked" });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const send = (body) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { stream: true, runEvents: true, ...body } });
  const first = await send({ content: "remember amber", settingsPatch: { model: { fallbackOrder: true } } });
  assert.equal(first.status, 200, await first.text());
  assert.deepEqual(promptCounts(logs), [1, 0]);
  const brain = app.app.memory.brain;
  assert.ok(brain);
  brain.setDeferred(id, "pending memory result green");
  const second = await send({ content: "~quota-here continue violet" });
  const stream = await second.text();
  const request = String(second.headers.get("x-filament-request-id"));
  const record = await until(async () => {
    const r = await app.record(request);
    return r?.acp?.run && r.status !== "pending" ? r : null;
  }, "the quota refusal");
  assert.deepEqual(promptCounts(logs), confirm ? [2, 0] : [2, 1], stream.slice(-350));
  const primary = readFileSync(logs[0], "utf8").trim().split("\n").map((line) => JSON.parse(line)).findLast((row) => row.what === "beside");
  assert.equal(primary.text.match(/pending memory result green/g)?.length, 1, "the first attempt got the deferred result, beside its prompt");
  if (confirm) {
    assert.equal(record.status, "error");
    assert.equal(record.failover, undefined);
    assert.equal(existsSync(logs[1]) && readFileSync(logs[1], "utf8").includes('"history"'), false);
  } else {
    assert.equal(record.status, "ok");
    assert.equal(record.upstream, "codex-work");
    assert.equal(record.view.form, "plain");
    const seen = readFileSync(logs[1], "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const history = seen.find((row) => row.what === "history");
    const prompt = seen.find((row) => row.what === "prompt");
    assert.match(history?.text || "", /remember amber/);
    assert.doesNotMatch(history.text, /continue violet/);
    assert.equal(prompt.text.match(/continue violet/g)?.length, 1);
    assert.equal(seen.find((row) => row.what === "beside").text.match(/pending memory result green/g)?.length, 1, "the backup got the deferred result, beside its prompt");
    assert.equal(history.sessionId, prompt.sessionId);
    const third = await send({ content: "and next" });
    assert.equal(third.status, 200, await third.text());
    assert.deepEqual(promptCounts(logs), [2, 2]);
  }
});

for (const fresh of [true, false]) test("a smaller backup window cannot silently truncate " + (fresh ? "the initial message" : "the earlier conversation"), async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: true, confirm: false, failure: "marked", workWindow: 4000 });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const send = (content) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    content, stream: true, runEvents: true, settingsPatch: { model: { fallbackOrder: true } },
  } });
  const words = "remember amber ".repeat(3000);
  if (!fresh) {
    const first = await send(words);
    assert.equal(first.status, 200, (await first.text()).slice(-250));
    assert.deepEqual(promptCounts(logs), [1, 0]);
  }
  const refusal = await send("~quota-here " + (fresh ? words : "continue"));
  const stream = await refusal.text();
  assert.deepEqual(promptCounts(logs), fresh ? [1, 0] : [2, 0], stream.slice(-300));
  assert.match(stream.slice(-1000), /usage limit/);
  assert.equal(existsSync(logs[1]) && readFileSync(logs[1], "utf8").includes('"history"'), false);
});

for (const held of [false, true]) test("automatic selection before dispatch respects disabled " + (held ? "catch-up" : "history seeding"), async (t) => {
  const { app, id, logs } = await chat(t, {
    order: [...priority].reverse(), backup: true, failover: true, confirm: false, noSeed: !held, catchUp: !held,
  });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const send = (content, model) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    stream: true, runEvents: true, content, settingsPatch: { model },
  } });
  if (held) {
    const first = await send("original amber", { name: "codex-work/gpt-6-astra" });
    assert.equal(first.status, 200, await first.text());
  }
  const prior = await send("missed saffron", { name: "codex-personal/gpt-6-astra" });
  assert.equal(prior.status, 200, await prior.text());
  const preview = await app.api("/api/account-priorities/codex/preview", { method: "POST", body: { session: id } });
  assert.equal(preview.status, 409);
  assert.match(await preview.text(), /history|catch-up/i);
  const next = await send("check the result", { fallbackOrder: true });
  const detail = await next.text();
  assert.equal(next.status, 409, detail.slice(-320));
  assert.match(detail, /history|catch-up/i);
  assert.deepEqual(promptCounts(logs), [1, held ? 1 : 0]);
});

for (const { label, catchUp = true, rewind = false } of [
  { label: "receives only the turns it missed" },
  { label: "cannot take over with catch-up off", catchUp: false },
  { label: "is unavailable after its last turn is rewound", rewind: true },
]) test("a backup that already holds this chat " + label, async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: true, confirm: false, failure: "marked", catchUp });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const send = (content, model) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    stream: true, runEvents: true, content, settingsPatch: { model },
  } });
  const first = await send("original amber", { name: "codex-work/gpt-6-astra" });
  assert.equal(first.status, 200, await first.text());
  const second = await send("missed saffron", { name: "codex-personal/gpt-6-astra" });
  assert.equal(second.status, 200, await second.text());
  assert.deepEqual(promptCounts(logs), [1, 1]);
  if (rewind) {
    const archive = app.app.memory.archive;
    assert.ok(archive);
    archive.mergeTurnMeta(archive.turnBodies(id)[0].turnId, { rewound: true });
  }
  const available = catchUp && !rewind;
  const preview = await app.api("/api/account-priorities/codex/preview", { method: "POST", body: { session: id } });
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).backup, available ? priority[1] : null);
  const third = await send("~quota-here continue violet", { fallbackOrder: true });
  const stream = await third.text();
  assert.equal(third.status, 200, stream.slice(-400));
  assert.deepEqual(promptCounts(logs), available ? [2, 2] : [2, 1], stream.slice(-400));
  const seen = readFileSync(logs[1], "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const prompts = seen.filter((row) => row.what === "prompt");
  const history = seen.filter((row) => row.what === "history");
  if (!available) {
    assert.match(stream, /usage limit/);
    assert.equal(history.length, 0);
    return;
  }
  assert.equal(prompts[1].sessionId, prompts[0].sessionId);
  assert.equal(history.length, 1);
  assert.equal(history[0].sessionId, prompts[0].sessionId);
  assert.match(history[0].text, /missed saffron/);
  assert.doesNotMatch(history[0].text, /original amber|continue violet/);
  assert.equal(prompts[1].text.match(/continue violet/g)?.length, 1);
});

for (const scenario of [
  { what: "separate consent is off", script: "~fail-tool", off: true, pause: /turned off/ },
  { what: "the person asks to confirm", script: "~fail-tool", confirm: true, pause: /confirm/i },
  { what: "a command has no outcome", script: "~fail-open", pause: /outcome|unfinished/i },
  { what: "a local edit is complete", script: "~fail-edit", edit: true },
  { what: "a shell command is labelled as a read", script: "~fail-effect", pause: /command|effect/i },
  { what: "the backup refuses history", script: "~fail-read", noSeed: true, pause: /history/i },
  { what: "PowerShell read a file", script: "~fail-ps" },
  { what: "Bash read a file", script: "~fail-bash" },
  { what: "a file read finished", script: "~fail-read" },
]) test("quota recovery when " + scenario.what, async (t) => {
  const { app, id, logs, project } = await chat(t, { order: priority, backup: true, failover: true, confirm: !!scenario.confirm, edit: scenario.edit, noSeed: scenario.noSeed });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const post = (body) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { stream: true, runEvents: true, ...body } });
  const run = await post({ content: scenario.script + " start marigold", settingsPatch: { model: {
    fallbackOrder: true, ...(scenario.off ? {} : { accountRecovery: true }),
  } } });
  const stream = await run.text();
  assert.match(stream, /usage limit/i, stream.slice(-380));
  const archive = app.app.memory.archive;
  assert.ok(archive);
  const turns = () => archive.turnBodies(id);
  const first = await until(() => {
    const row = turns()[0];
    return row?.meta?.settingsHash && row;
  }, "failed turn archived");
  assert.ok(first.meta.failed);
  assert.ok(first.work.length);
  assert.ok(first.meta.accountRecovery, "the interruption must be recorded");
  const acc = createAnthropicAccumulator();
  for (const frame of parseSse(stream)) acc.push(frame.data);
  assert.equal(acc.reply.errorBody?.error?.accountRecovery?.state, "paused", "even before the transcript or switch event arrives");
  if (scenario.pause) {
    if (scenario.noSeed) await until(() => /history/i.test(turns()[0].meta.accountRecovery.reason) || turns().length > 1, "the backup history decision");
    assert.equal(turns().length, 1);
    assert.equal(first.meta.accountRecovery.state, "paused");
    assert.match(turns()[0].meta.accountRecovery.reason, scenario.pause);
    const paused = (await (await app.api("/api/sessions/" + id + "/transcript?work=0")).json()).turns[0].accountRecovery;
    assert.equal(paused.state, "paused");
    assert.match(paused.reason, scenario.pause);
    assert.deepEqual(promptCounts(logs), [1, 0]);
    return;
  }
  if (first.meta.accountRecovery.state === "paused")
    assert.ok(first.meta.accountRecovery.attempted, first.meta.accountRecovery.reason);
  const next = await until(() => {
    const row = turns()[1];
    return row?.finished && turns()[0].meta.accountRecovery?.state === "continued" && row;
  }, "new continuation turn").catch((err) => {
    assert.fail(err.message + " — " + turns()[0].meta.accountRecovery?.reason);
  });
  assert.equal(next.meta.by, "recovery");
  assert.equal(next.meta.accountChoice.upstream, priority[1]);
  assert.equal(turns()[0].meta.accountRecovery.state, "continued");
  const tr = await (await app.api("/api/sessions/" + id + "/transcript?work=0")).json();
  assert.equal(tr.turns[0].accountRecovery.to, priority[1]);
  assert.equal(tr.turns[1].accountRecoveryOf, first.turnId);
  assert.equal(tr.turns[1].accountChoice.from, priority[0]);
  assert.deepEqual(promptCounts(logs), [1, 1]);
  const seen = readFileSync(logs[1], "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const prompt = seen.find((row) => row.what === "prompt");
  const history = seen.find((row) => row.what === "history");
  assert.match(history.text, /start marigold/);
  if (scenario.edit) assert.match(seen.find((row) => row.what === "actions").text, /amber\.txt/);
  else assert.match(history.text, /note amber/);
  assert.doesNotMatch(prompt.text, /start marigold|~fail-/);
  assert.equal(prompt.text, "");
  const continuation = seen.filter(row => row.what === "beside" && /do not repeat/i.test(row.text));
  assert.equal(continuation.length, 1);
  assert.ok(seen.indexOf(history) < seen.indexOf(continuation[0]) && seen.indexOf(continuation[0]) < seen.indexOf(prompt));
  if (scenario.edit) {
    assert.deepEqual(archive.roundChanges(id, { turn: first.n }).flatMap((c) => c.own), ["amber.txt"]);
    assert.equal(readFileSync(join(project, "amber.txt"), "utf8"), "amber\n");
  }
  const duplicate = await post({ by: "recovery", source: first.turnId });
  assert.equal(duplicate.status, 409, await duplicate.text());
  assert.equal(turns().length, 2);
  assert.deepEqual(promptCounts(logs), [1, 1]);
});

test("early account handoff holds history when the backup cannot receive it", async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: true, confirm: false, failure: "marked", noSeed: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const send = (content) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    content, stream: true, runEvents: true, settingsPatch: { model: { fallbackOrder: true } },
  } });
  const first = await send("remember saffron");
  assert.equal(first.status, 200, await first.text());
  const view = await app.api("/api/account-priorities/codex/preview", { method: "POST", body: { session: id } });
  assert.equal(view.status, 200);
  assert.equal((await view.json()).backup, null);
  const refusal = await send("~quota-here continue");
  assert.match((await refusal.text()).slice(-1000), /usage limit/);
  assert.deepEqual(promptCounts(logs), [2, 0]);
});

for (const event of ["Stop", "another file edit", "a pending approval", "a worker", "a running command"]) {
  test("quota recovery pauses when the backup opens during " + event, async (t) => {
    const edit = event === "another file edit";
    const { app, id, logs, gate, calls, project } = await chat(t, { order: priority, backup: true, failover: true, confirm: false, holdBackup: true, edit });
    await (await app.api("/api/models?all=1&refresh=1")).text();
    const at = "/api/sessions/" + id;
    const run = await app.api(at + "/turns", { method: "POST", body: {
      stream: true, runEvents: true, content: edit ? "~fail-edit start" : "~fail-read start",
      settingsPatch: { model: { fallbackOrder: true, accountRecovery: true } },
    } });
    assert.match(await run.text(), /usage limit/i);
    const archive = app.app.memory.archive;
    assert.ok(archive);
    const owner = { session: id, agent: "main" };
    try {
      await until(() => existsSync(calls) && readFileSync(calls, "utf8").includes('"thread/start"'), "the backup thread opens");
      assert.deepEqual(promptCounts(logs), [1, 0]);
      if (edit) writeFileSync(join(project, "amber.txt"), "late edit\n");
      if (event === "a pending approval") archive.mergeMeta(id, { paused: { kind: "ask", requestId: "approval" } });
      if (event === "a worker") t.mock.method(app.app.subagents, "atWork", () => [id]);
      if (event === "a running command") {
        const command = startCommandShell('node -e "setTimeout(()=>{},30000)"', project, owner, { onEnd: () => {} });
        assert.ok(runningShellsOf(id).some((shell) => shell.id === command.id));
      }
      if (event === "Stop") {
        const stop = await app.api(at + "/stop", { method: "POST", body: {} });
        assert.equal(stop.status, 200, await stop.clone().text());
      }
    } finally {
      writeFileSync(gate, "");
    }
    const first = await until(() => {
      const source = archive.turnBodies(id)[0].meta.accountRecovery;
      return source.attempted && !source.reason.includes("is unconfirmed") && source;
    }, "the interrupted turn's decision");
    assert.equal(first.state, "paused");
    assert.ok(first.reason);
    assert.deepEqual(promptCounts(logs), [1, 0]);
    const methods = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line).method);
    assert.ok(!methods.includes("thread/inject_items"), "a refused recovery must not transfer the conversation");
    if (edit) assert.equal(readFileSync(join(project, "amber.txt"), "utf8"), "late edit\n");
  });
}

test("an edit while the backup receives history stops recovery before its first prompt", async (t) => {
  const { app, id, logs, root, calls, project } = await chat(t, {
    order: priority, backup: true, failover: true, confirm: false, holdHistory: true, edit: true,
  });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const archive = app.app.memory.archive;
  assert.ok(archive);
  const gate = join(root, "hold-history");
  const file = join(project, "amber.txt");
  writeFileSync(gate, "");
  try {
    const run = await app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
      stream: true, runEvents: true, content: "~fail-edit start",
      settingsPatch: { model: { fallbackOrder: true, accountRecovery: true } },
    } });
    assert.match(await run.text(), /usage limit/i);
    await until(() => existsSync(join(root, "at-history")), "the backup received the conversation");
    assert.equal(readFileSync(file, "utf8"), "amber\n");
    writeFileSync(file, "changed during handoff\n");
  } finally {
    unlinkSync(gate);
  }
  const decision = await until(() => {
    const saved = archive.turnBodies(id)[0].meta.accountRecovery;
    return saved.attempted && !saved.reason.includes("is unconfirmed") && saved;
  }, "the final recovery check");
  assert.equal(decision.state, "paused");
  const methods = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line).method);
  assert.equal(methods.filter((method) => method === "thread/inject_items").length, 1);
  assert.ok(!methods.includes("turn/start"));
  assert.deepEqual(promptCounts(logs), [1, 0]);
  assert.equal(readFileSync(file, "utf8"), "changed during handoff\n");
});

for (const catchUp of [true, false]) test("interrupted work on a held backup with catch-up " + (catchUp ? "on" : "off"), async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: true, confirm: false, catchUp });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const send = (content, model) => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    stream: true, runEvents: true, content, settingsPatch: { model },
  } });
  const first = await send("original gardenia", { name: "codex-work/gpt-6-astra" });
  assert.equal(first.status, 200, await first.text());
  const second = await send("missed saffron", { name: "codex-personal/gpt-6-astra" });
  assert.equal(second.status, 200, await second.text());
  const third = await send("~fail-read start marigold", { fallbackOrder: true, accountRecovery: true });
  assert.match(await third.text(), /usage limit/i);
  const a = app.app.memory.archive;
  assert.ok(a);
  const decision = await until(() => {
    const saved = a.turnBodies(id)[2]?.meta?.accountRecovery;
    return saved?.attempted && !saved.reason.includes("is unconfirmed") && saved;
  }, "the held account's decision");
  const seen = readFileSync(logs[1], "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const prompts = seen.filter((r) => r.what === "prompt");
  const history = seen.filter((r) => r.what === "history");
  if (!catchUp) {
    assert.match(decision.reason, /history/);
    assert.deepEqual(promptCounts(logs), [2, 1]);
    assert.equal(history.length, 0);
    assert.equal(a.turnBodies(id).length, 3);
    return;
  }
  assert.equal(decision.state, "continued", decision.reason);
  assert.deepEqual(promptCounts(logs), [2, 2]);
  assert.equal(prompts[0].sessionId, prompts[1].sessionId);
  assert.equal(history.length, 1);
  assert.match(history[0].text, /missed saffron[\s\S]*start marigold[\s\S]*note amber/);
  assert.doesNotMatch(history[0].text, /original gardenia/);
  assert.doesNotMatch(prompts[1].text, /~fail-read/);
  assert.equal(prompts[1].text, "");
  const continuation = seen.filter(row => row.what === "beside" && /do not repeat/i.test(row.text));
  assert.equal(continuation.length, 1);
  assert.ok(seen.indexOf(history[0]) < seen.indexOf(continuation[0]) && seen.indexOf(continuation[0]) < seen.indexOf(prompts[1]));
});

test("a partial answer without tool evidence pauses even with recovery on", async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: true, confirm: false });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const response = await app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    stream: true, runEvents: true, content: "~fail-spent start",
    settingsPatch: { model: { fallbackOrder: true, accountRecovery: true } },
  } });
  const stream = await response.text();
  assert.match(stream, /Starting on it\./);
  assert.match(stream, /usage limit/i);
  const archive = app.app.memory.archive;
  assert.ok(archive);
  const saved = await until(() => {
    const row = archive.turnBodies(id)[0];
    return row?.meta?.settingsHash && row.meta.accountRecovery;
  }, "the decision on a partial answer");
  assert.equal(saved.state, "paused");
  assert.match(saved.reason, /complete record/);
  assert.equal(saved.attempted, undefined);
  assert.deepEqual(promptCounts(logs), [1, 0]);
});

test("preview excludes an alias from backups and distinguishes the last account from a manual pick", async (t) => {
  const { app, id, logs } = await chat(t, { order: [...priority].reverse(), backup: true, failover: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const preview = async () => (await app.api("/api/account-priorities/codex/preview", { method: "POST", body: { session: id } })).json();
  const accounts = app.app.accounts;
  const work = accounts.view(priority[1])?.identity;
  assert.ok(work);
  accounts.report(priority[0], { source: "account/rateLimits/read", identity: work,
    windows: [{ id: "session", kind: "session", label: "Five hours", windowMins: 300, usedPercent: 5, status: "allowed", resetsAt: Date.now() + 300_000 }],
    credits: { has: false, unlimited: false, balance: null } });
  const alias = await preview();
  assert.equal(alias.chosen?.upstream, priority[1]);
  assert.equal(alias.backup, null);
  assert.match(alias.rows.find((r) => r.upstream === priority[0]).reason, /different plan/);
  const at = "/api/sessions/" + id;
  const turn = await app.api(at + "/turns", { method: "POST", body: {
    content: "start", stream: true, runEvents: true, settingsPatch: { model: { fallbackOrder: true } },
  } });
  assert.equal(turn.status, 200, await turn.text());
  const manual = await app.api(at + "/settings", { method: "PATCH", body: { patch: { model: { fallbackOrder: false } } } });
  assert.equal(manual.status, 200, await manual.text());
  const result = await preview();
  assert.equal(result.active, false);
  assert.equal(result.current, priority[1]);
  assert.equal(result.pinned, priority[0]);
  assert.deepEqual(promptCounts(logs), [0, 1]);
});

test("account order can be previewed, updated and disabled without changing any chat or authorizing payments", async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: true, confirm: false });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const accounts = async () => (await (await app.api("/api/agent-accounts")).json()).agents;
  const saved = { order: priority, returnToPrimary: false, onPaymentDenied: "skip", blockPaid: false };
  const next = { order: [...priority].reverse(), returnToPrimary: true, onPaymentDenied: "stop", blockPaid: false };
  const path = "/api/account-priorities/codex";
  const put = (was, policy) => app.api(path, { method: "PUT", body: { was, policy } });
  const preview = async () => {
    const res = await app.api(path + "/preview", { method: "POST", body: { session: id, model: "codex-personal/gpt-6-astra" } });
    assert.equal(res.status, 200, await res.clone().text());
    return res.json();
  };
  const row = (await accounts()).find((r) => r.upstream === priority[0]);
  assert.deepEqual(row.priority?.policy, saved);
  assert.equal(row.priority.askHandoff, false);
  assert.equal(row.priority.payment.until, null);
  app.app.accounts.unknown(priority[0], { whoever: true });
  const current = await preview();
  assert.equal(current.chosen?.upstream, priority[0], JSON.stringify(current));
  assert.equal(current.active, false);
  assert.equal(current.current, priority[0]);
  assert.equal(current.backup, priority[1]);
  assert.equal((await app.api(path + "/preview", { method: "POST", body: { session: id, model: "codex-work/gpt-6-astra" } })).status, 409);
  const held = await app.api(path + "/preview", { method: "POST", body: { model: "codex-personal/gpt-6-astra#held" } });
  assert.equal(held.status, 200);
  assert.match((await held.json()).error, /session or mode/);
  assert.equal((await put(saved, { order: ["missing"] })).status, 400);
  assert.equal((await put(saved, next)).status, 200);
  assert.equal((await put(saved, null)).status, 409);
  const stale = await app.api(path + "/preview", { method: "POST", body: { session: id, was: saved } });
  assert.equal(stale.status, 409);
  assert.match(await stale.text(), /order changed/i);
  const checked = await preview();
  assert.deepEqual(checked.rows.map((r) => r.upstream), next.order);
  assert.equal(checked.chosen.upstream, priority[1]);
  assert.equal(checked.current, priority[0]);
  assert.equal(checked.backup, priority[0]);
  assert.doesNotMatch(JSON.stringify(checked), /example\.com|CODEX_HOME|fake-auth/);
  assert.deepEqual((await accounts()).find((r) => r.upstream === priority[0]).priority.policy, next);
  assert.equal((await put(next, null)).status, 200);
  assert.equal((await preview()).chosen, null);
  assert.equal((await accounts()).find((r) => r.upstream === priority[0]).priority.policy, null);
  assert.deepEqual(promptCounts(logs), [0, 0]);
  assert.equal(app.app.memory.archive?.turnBodies(id).length, 0);
});

test("reordering keeps skipped paid use and never changes the chat or global backups", async (t) => {
  const { app, id, logs } = await chat(t, { order: priority, backup: true, failover: false });
  const path = "/api/account-priorities/codex";
  const put = async (was, policy) => {
    const result = await app.api(path, { method: "PUT", body: { was, policy } });
    assert.equal(result.status, 200, await result.clone().text());
    return (await result.json()).policy;
  };
  // An older client's ceiling is read as paid use skipped (fallback-order.js `withAccountOrder`).
  const old = { order: priority, returnToPrimary: true, onPaymentDenied: "stop", blockPaid: true };
  assert.deepEqual(await put({ order: priority, returnToPrimary: false, onPaymentDenied: "skip", blockPaid: false }, { ...old, blockPaid: undefined, monthlyLimitCents: 0 }), old);
  const order = [...priority].reverse();
  const current = await put(old, { order });
  assert.deepEqual(current, { ...old, order });
  const unblocked = await put(current, { order, blockPaid: false });
  assert.deepEqual(unblocked, { order, onPaymentDenied: "stop", returnToPrimary: true, blockPaid: false });
  const blocked = await put(unblocked, { order, blockPaid: true });
  assert.equal((await put(blocked, { order: priority })).blockPaid, true);
  assert.equal(app.app.config.rules.resilience.failover, false);
  const rows = (await (await app.api("/api/agent-accounts")).json()).agents;
  assert.ok(rows.length);
  for (const row of rows) assert.equal(row.priority.payment.until, null);
  const preview = await (await app.api(path + "/preview", { method: "POST", body: { session: id } })).json();
  assert.equal(preview.active, false);
  assert.deepEqual(promptCounts(logs), [0, 0]);
});

describe("Automatic in the message box", { skip: chromeSkip }, () => {
  const { page, send, type } = chromePage("<body>Ready</body>", "document.body?.innerText === 'Ready'");
  const visible = (expr, what) => until(() => page(expr).catch(() => false), what);

  for (const mode of ["manual", "paused", "continued"]) test("an interrupted tool call has no replay actions when " + mode, async (t) => {
    const automatic = mode !== "manual";
    const continued = mode === "continued";
    const { app, id, logs } = await chat(t, {
      order: priority, spent: automatic ? [] : [priority[0]], failover: true, backup: true, confirm: false,
    });
    await (await app.api("/api/models?all=1&refresh=1")).text();
    if (automatic) {
      const settings = await app.api("/api/sessions/" + id + "/settings", {
        method: "PATCH", body: { patch: { model: { fallbackOrder: true, accountRecovery: continued } } },
      });
      assert.equal(settings.status, 200, await settings.text());
    }
    await send("Page.navigate", { url: app.url + "/ui/harness.html#/task/" + id });
    const model = automatic ? "Automatic" : "Astra";
    await visible("document.querySelector('.model-chip')?.innerText.includes(" + JSON.stringify(model) + ")", "model ready");
    await page("document.querySelector('.composer-input').focus()");
    await type(automatic ? "~fail-read examine amber" : "~fail-tool examine amber");
    await page("document.querySelector('.composer-bar .send').click()");
    const status = continued ? "Continued on codex-work" : "Paused on codex-personal";
    for (const reload of [false, true]) {
      if (reload) {
        await page("window.beforeReload = true");
        await send("Page.reload");
      }
      await visible("!window.beforeReload && document.body.innerText.includes(" + JSON.stringify(status) + ")", status);
      if (!automatic) await visible("document.body.innerText.includes('Resume at')", "resume without replay");
      assert.equal(await page("!!document.querySelector('.f-retry,.a-retry')"), false);
      assert.doesNotMatch(await page("document.body.innerText"), /Retry|Switch to|Continue on/);
      const review = "document.querySelector('.a-foot .review-accounts')";
      assert.equal(!!await page(review + "?.offsetWidth"), mode === "paused");
      if (mode === "paused") {
        await page(review + ".focus()");
        await page(review + ".click()");
        await visible("document.querySelector('.acl-sheet .acl-result')?.offsetWidth", "review the current accounts");
        await page("document.querySelector('.acl-sheet .zc-dialog-x').click()");
        await visible("document.activeElement === " + review, "focus back on the paused turn");
      }
      assert.deepEqual(promptCounts(logs), [1, continued ? 1 : 0]);
    }
  });

  for (const away of [false, true]) test("an unavailable order keeps the draft and file " + (away ? "after switching chats" : "while typing"), async (t) => {
    const { app, id, logs, project } = await chat(t, { order: priority, spent: priority, failover: true, backup: true });
    const settings = await app.api("/api/sessions/" + id + "/settings", {
      method: "PATCH", body: { patch: { model: { fallbackOrder: true } } },
    });
    assert.equal(settings.status, 200, await settings.text());
    const box = "document.querySelector('.composer-input')";
    const notice = "document.querySelector('.account-stop')";
    await send("Page.navigate", { url: app.url + "/ui/harness.html#/task/" + id });
    await visible("document.querySelector('.model-chip')?.innerText.includes('Automatic')", "Automatic is ready");
    await page(box + ".focus()");
    await type("check the violet label");
    await page(`(() => {
      const data = new DataTransfer();
      data.items.add(new File(["violet"], "label.txt", { type: "text/plain" }));
      const input = document.querySelector(".composer-shell input[type=file]");
      input.files = data.files;
      input.dispatchEvent(new Event("change"));
    })()`);
    await visible("document.querySelector('.att-name')?.textContent === 'label.txt'", "file ready");
    await page(`(() => {
      const request = window.fetch;
      window.fetch = async (...args) => {
        const response = await request(...args);
        if (response.status === 409 && String(args[0]).endsWith("/turns"))
          await new Promise(resolve => { window.releaseRefusal = resolve; });
        return response;
      };
    })()`);
    await page("document.querySelector('.composer-bar .send').click()");
    await visible("!!window.releaseRefusal", "refusal pending");
    await page(box + ".focus()");
    await type("follow up");
    if (away) {
      const made = await app.api("/api/sessions", { method: "POST", body: { cwd: project, model: "codex-personal/gpt-6-astra", preset: "plain" } });
      assert.equal(made.status, 200, await made.clone().text());
      await page("location.hash = '#/task/" + (await made.json()).id + "'");
      await visible(box + "?.value === ''", "other chat");
    }
    await page("window.releaseRefusal()");
    const draft = "check the violet label\n\nfollow up";
    if (away) {
      await visible("document.querySelector('.zc-toast.has-action')?.innerText.includes('No eligible account')", "notice for the other chat");
      assert.equal(await page(box + ".value"), "");
      assert.equal(await page("document.querySelectorAll('.att-name').length"), 0);
      await page("document.querySelector('.zc-toast-act').click()");
    }
    await visible(notice + "?.offsetWidth", "visible account refusal");
    assert.equal(await page(box + ".value"), draft);
    assert.deepEqual(await page("[...document.querySelectorAll('.att-name')].map(x => x.textContent)"), ["label.txt"]);
    await page(notice + ".querySelector('.review-accounts').click()");
    await visible("document.querySelector('.acl-result')?.innerText.includes('No eligible account')", "review accounts");
    await page("document.querySelector('.acl-sheet .zc-dialog-x').click()");
    await page(notice + ".querySelector('.choose-model').click()");
    await visible("document.querySelector('.mp-account')?.offsetWidth", "model picker");
    await page("document.querySelector('.model-chip').click()");
    await page(notice + ".querySelector('.wait-account').click()");
    assert.ok(!await page(notice + "?.offsetWidth"));
    assert.equal(await page(box + ".value"), draft);
    assert.equal(await page("document.querySelectorAll('.att-name').length"), 1);
    await send("Page.reload");
    await visible("!window.releaseRefusal && " + box + "?.value === " + JSON.stringify(draft), "draft after reload");
    assert.equal(await page("document.querySelectorAll('.att-name').length"), 0);
    assert.deepEqual(promptCounts(logs), [0, 0]);
  });
});

for (const how of ["revoked", "expired"]) test("a metered backup checks permission before its first prompt if approval is " + how, async (t) => {
  const clock = Date.now;
  let offset = 0;
  if (how === "expired") t.mock.method(Date, "now", () => clock() + offset);
  const { app, id, logs, gate, calls } = await chat(t, { order: priority, backup: true, failover: true, spent: [priority[0]], metered: true, holdBackup: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const pay = "/api/agent-accounts/" + priority[1] + "/payment";
  const read = async () => (await (await app.api("/api/agent-accounts")).json()).agents.find((r) => r.upstream === priority[1]).priority.payment;
  const send = () => app.api("/api/sessions/" + id + "/turns", { method: "POST", body: {
    content: "start", stream: true, runEvents: true, settingsPatch: { model: { fallbackOrder: true } },
  } });
  const denied = await send();
  assert.equal(denied.status, 409);
  assert.equal((await denied.json()).accountUnavailable, true);
  assert.deepEqual(promptCounts(logs), [0, 0]);
  const enable = async () => {
    const { review } = await read();
    const result = await app.api(pay, { method: "POST", body: { review, durationMs: 60_000, billing: "metered", uncapped: true } });
    assert.equal(result.status, 200, await result.clone().text());
  };
  await enable();
  const pending = send();
  try {
    await until(() => existsSync(calls) && readFileSync(calls, "utf8").includes('"thread/start"'), "the backup thread opens");
    if (how === "expired") offset = 60_000;
    else assert.equal((await app.api(pay, { method: "DELETE" })).status, 200);
    assert.equal((await read()).until, null);
  } finally {
    writeFileSync(gate, "");
  }
  const paused = await pending;
  assert.equal(paused.status, 400);
  assert.match((await paused.json()).error.message, /approval is required/i);
  assert.deepEqual(promptCounts(logs), [0, 0]);
  await enable();
  const done = await send();
  const stream = await done.text();
  assert.equal(done.status, 200, stream.slice(-500));
  assert.match(stream, /event: message_stop/);
  assert.deepEqual(promptCounts(logs), [0, 1]);
  const transcript = await (await app.api("/api/sessions/" + id + "/transcript?work=0")).json();
  assert.deepEqual(transcript.turns.map((turn) => [turn.n, turn.accountChoice?.upstream, turn.accountChoice?.billing]), [[1, priority[1], "metered"]]);
});

test("payment approval needs the current account review and explicit uncapped consent, and can be revoked", async (t) => {
  const { app, logs } = await chat(t, { order: priority, backup: true, failover: true });
  await (await app.api("/api/models?all=1&refresh=1")).text();
  const id = priority[1];
  const accounts = app.app.accounts;
  const extra = (email) => {
    const prior = accounts.view(id)?.identity;
    assert.ok(prior);
    accounts.report(id, { source: "account/rateLimits/read", identity: { ...prior, email },
      credits: { has: true, unlimited: false, balance: "4" } });
  };
  const read = async () => (await (await app.api("/api/agent-accounts")).json()).agents.find((r) => r.upstream === id).priority.payment;
  const pay = (body) => app.api("/api/agent-accounts/" + id + "/payment", { method: "POST", body });
  extra("first@example.com");
  const first = await read();
  assert.ok(first.review);
  const grant = { durationMs: 60_000, billing: "extra", uncapped: true, review: first.review };
  assert.equal((await pay({ ...grant, durationMs: 3_600_001 })).status, 409);
  assert.equal((await pay({ ...grant, uncapped: false })).status, 409);
  extra("second@example.com");
  assert.equal((await pay(grant)).status, 409);
  const second = await read();
  assert.notEqual(second.review, first.review);
  assert.equal(second.until, null);
  assert.doesNotMatch(JSON.stringify(second), /example\.com|CODEX_HOME/);
  const confirmed = { ...grant, review: second.review };
  const start = Date.now();
  assert.equal((await pay(confirmed)).status, 200);
  const until = (await read()).until;
  assert.ok(until >= start + grant.durationMs && until <= Date.now() + grant.durationMs);
  assert.equal((await app.api("/api/agent-accounts/" + id + "/payment", { method: "DELETE" })).status, 200);
  assert.equal((await read()).until, null);
  assert.equal((await pay(confirmed)).status, 409);
  assert.deepEqual(promptCounts(logs), [0, 0]);
});

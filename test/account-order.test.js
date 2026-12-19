// @ts-check
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { writeWhole } from "../src/adapters/agents/whole-file.js";
import { removeDirs } from "./helpers/wait.js";
import { createAccountRoutes } from "../src/app/sessions/account-route.js";
import { accountChoices, orderFor, orderOf, selectAccount } from "../src/core/account-priority.js";
import { agyIdentity, claudeIdentity, claudeUsageWindows, claudeWindow, codexCredits, codexIdentity, grokUsage, notSignedIn, planStop, statusReading } from "../src/core/agent-limits.js";
import { agentRoute, agentUpstream, KNOWN_AGENTS } from "../src/core/catalogues.js";
import { buildFamilies } from "../src/core/model-families.js";
import { createAccountPayments } from "../src/services/account-payments.js";
import { createAgentAccounts } from "../src/services/agent-accounts.js";
import { withoutUpstreams } from "../src/core/routing.js";
import { accountOrderView, fallbackOrderFrom, withAccountOrder } from "../src/core/fallback-order.js";
import { createConfigStore, normalizeConfig, sparseConfig, validateConfig } from "../src/services/config/store.js";
import { applyPatch, configAsksLess, harnessGlobalLayer, resolveSettings } from "../src/services/session-settings.js";

const order = ["codex-work", "codex"];
const logins = (/** @type {string[]} */ ids) => ids.map((upstream) => ({ upstream, model: null }));
// Saved as each agent's own account order was before 12-19: the config is read into the one Fallback order.
function config() {
  const upstreams = ["codex", "codex-work", "codex-other"].map((id) => ({
    id, type: "codex", enabled: true, acp: { command: "codex", account: id },
  }));
  return normalizeConfig({
    upstreams,
    routes: upstreams.map(({ id }) => ({ match: `${id}/*`, upstream: id, upstreamModel: "{1}" })),
    sessions: { accountPriorities: { codex: { order: [...order] } } },
  });
}
/** Codex's logins in `cfg`'s order set as its account order with `change`, as `/account-priorities` saves it. @param {any} cfg @param {object} change */
const setOrder = (cfg, change) => { cfg.sessions.fallbackOrder = withAccountOrder(cfg, "codex", { ...accountOrderView(cfg, "codex"), ...change }); };

test("each agent's account order is read into the one Fallback order: its logins in order, its rules and paid use", () => {
  assert.deepEqual(config().sessions.fallbackOrder, { rows: logins(order), then: "next", goBack: false, goOn: false, paid: {} });
  const two = fallbackOrderFrom({
    codex: { order: ["codex-work", "codex"], returnToPrimary: true, onPaymentDenied: "stop", blockPaid: true },
    "claude-code": { order: ["claude-code", "codex"], returnToPrimary: true, monthlyLimitCents: 0 },
  });
  assert.deepEqual(two, { rows: logins(["codex-work", "codex", "claude-code"]), then: "ask", goBack: true, goOn: false, paid: { "codex-work": "skip", codex: "skip", "claude-code": "skip" } });
  for (const none of [undefined, null, [], {}, { codex: null }, { codex: { order: [] } }]) assert.equal(fallbackOrderFrom(none), null, JSON.stringify(none));
  // A saved Fallback order is kept as it is; the older one beside it is read no more.
  const saved = { rows: logins(["codex"]), then: "next", goBack: true, goOn: false, paid: {} };
  assert.deepEqual(normalizeConfig({ upstreams: config().upstreams, sessions: { fallbackOrder: saved, accountPriorities: { codex: { order } } } }).sessions.fallbackOrder, saved);
});

test("editing the order through the whole configuration needs the same approval as the account page", () => {
  const cfg = config();
  const off = structuredClone(cfg);
  off.sessions.fallbackOrder.rows = [];
  assert.equal(configAsksLess(off, cfg), true);
  assert.equal(configAsksLess(cfg, off), false);
  const next = structuredClone(cfg);
  assert.equal(configAsksLess(cfg, next), false);
  next.sessions.fallbackOrder.rows.reverse();
  assert.equal(configAsksLess(cfg, next), true, "a row moved up");
  const fewer = structuredClone(cfg);
  fewer.sessions.fallbackOrder.rows.shift();
  assert.equal(configAsksLess(cfg, fewer), false, "a row taken out");
  const asks = structuredClone(cfg);
  asks.sessions.fallbackOrder.then = "ask";
  asks.sessions.fallbackOrder.paid = { codex: "skip" };
  assert.equal(configAsksLess(cfg, asks), false, "asking first, skipping paid use");
  assert.equal(configAsksLess(asks, cfg), true, "going on where it asked, paid use asked about where it was skipped");
  const goes = structuredClone(cfg);
  goes.sessions.fallbackOrder.goOn = true;
  assert.equal(configAsksLess(cfg, goes), true, "going on after a cut");
  const model = structuredClone(cfg);
  model.sessions.fallbackOrder.rows.push({ upstream: "codex-other", model: "codex-other/gpt-6", effort: "high" });
  assert.equal(configAsksLess(cfg, model), true, "a row added");
});

test("an order survives a rename and a restart without changing a chat's settings or routes", () => {
  const cfg = config();
  const before = structuredClone(cfg);
  delete before.sessions.fallbackOrder;
  assert.deepEqual(normalizeConfig(before).sessions.fallbackOrder, { rows: [], then: "next", goBack: true, goOn: false, paid: {} });
  assert.equal(sparseConfig(normalizeConfig(before)).sessions?.fallbackOrder, undefined);
  cfg.upstreams[1].acp.account = "Office";
  assert.deepEqual(validateConfig(cfg).errors, []);
  const reloaded = normalizeConfig(JSON.parse(JSON.stringify(sparseConfig(cfg))));
  assert.deepEqual(reloaded.sessions.fallbackOrder, cfg.sessions.fallbackOrder);
  assert.equal(reloaded.sessions.accountPriorities, undefined);
  assert.deepEqual(reloaded.routes, before.routes);
  const chat = (settings) => resolveSettings({ global: harnessGlobalLayer(settings), session: { model: { name: "codex/gpt-6" } } });
  assert.deepEqual(chat(reloaded), chat(before));
});

test("a row names a connection that exists once with its model, and one that keeps the chat's model a coding agent's own login", () => {
  const cfg = config();
  cfg.upstreams.push({ id: "other", type: "acp", acp: { command: "codex" } });
  cfg.upstreams.push({ id: "elsewhere", type: "filament", machine: "laptop" });
  const good = cfg.sessions.fallbackOrder;
  for (const bad of [
    null, [], false, { ...good, rows: null }, { ...good, rows: "codex" }, { ...good, rows: [null] }, { ...good, rows: [["codex"]] },
    { ...good, rows: [{ upstream: "codex", model: null, pay: true }] }, { ...good, rows: [{ upstream: "codex", model: "" }] },
    { ...good, rows: [{ upstream: "codex", model: 5 }] }, { ...good, rows: [{ upstream: "codex", model: null, effort: "high" }] },
    { ...good, rows: [{ upstream: "codex", model: "codex/gpt-6", effort: "extreme" }] },
    ...["codex", "missing", "elsewhere", "other", "Office", ""].map((upstream) => ({ ...good, rows: logins(["codex", upstream]) })),
    { ...good, then: "maybe" }, { ...good, goBack: "yes" }, { ...good, goOn: 1 },
    { ...good, paid: [] }, { ...good, paid: { missing: "skip" } }, { ...good, paid: { codex: "allow" } },
  ]) {
    cfg.sessions.fallbackOrder = bad;
    assert.ok(validateConfig(cfg).errors.some((e) => e.includes("sessions.fallbackOrder")), JSON.stringify(bad));
  }
  cfg.sessions.fallbackOrder = { ...good, rows: [...logins(["codex"]), { upstream: "codex", model: "codex/gpt-6", effort: "high" }, { upstream: "elsewhere", model: "elsewhere/glm-5" }] };
  assert.deepEqual(validateConfig(cfg).errors, []);
});

test("removing an account revokes its place even if the ID is reused", () => {
  const cfg = config();
  cfg.sessions.fallbackOrder.paid = { "codex-work": "skip" };
  const one = withoutUpstreams(cfg, new Set(["codex-work"]));
  assert.deepEqual([one.sessions.fallbackOrder.rows, one.sessions.fallbackOrder.paid], [logins(["codex"]), {}]);
  one.upstreams.push(cfg.upstreams[1]);
  assert.deepEqual(validateConfig(one).errors, []);
  const none = withoutUpstreams(one, new Set(["codex"]));
  assert.deepEqual(none.sessions.fallbackOrder.rows, []);
  assert.deepEqual(cfg.sessions.fallbackOrder.rows, logins(order));
});

test("a chat on the order walks its own login first where the order does not list it, else the logins as the order lists them", () => {
  const cfg = config();
  assert.deepEqual(orderOf(cfg, "codex-other/gpt-6-astra"), { agent: "codex", order: ["codex-other", ...order] });
  assert.deepEqual(orderOf(cfg, "codex/gpt-6-astra"), { agent: "codex", order });
  assert.deepEqual(orderFor(cfg, { model: { fallbackOrder: true } }, "codex/gpt-6-astra"), { agent: "codex", order });
  assert.equal(orderFor(cfg, { model: { fallbackOrder: false } }, "codex/gpt-6-astra"), null, "a chat on its own pick alone");
  cfg.sessions.fallbackOrder.rows = [];
  assert.equal(orderOf(cfg, "codex/gpt-6-astra"), null, "no login of its agent in the order: it runs on its route");
});

const now = 1_800_000_000_000;
const model = "codex/gpt-6-astra";
const ask = { automatic: "codex", model, effort: "high" };
/** @type {import("../src/core/agent-limits.js").PlanWindow} */
const room = { id: "session", kind: "session", label: "Five hours", windowMins: 300, usedPercent: 5, resetsAt: now + 300_000, status: "allowed" };

const noCredits = { has: false, unlimited: false, balance: null };
const extraOff = { enabled: false, spent: null, limit: null, currency: null };

function setup() {
  const cfg = config();
  let at = now;
  const accounts = createAgentAccounts({ now: () => at });
  const report = (id, email = id + "@example.org", windows = [room]) =>
    accounts.report(id, { source: "account/rateLimits/read", identity: codexIdentity({ type: "chatgpt", planType: "plus", email }, true), windows, credits: noCredits });
  for (const up of cfg.upstreams) {
    up.pricing = { "gpt-6-astra": { efforts: ["low", "medium", "high"] } };
    report(up.id);
  }
  const read = () => ({
    cfg,
    families: buildFamilies(cfg, cfg.upstreams.map(({ id }) => ({ id: id + "/gpt-6-astra", upstream: id, codingAgent: true, source: "discovered" }))),
    account: accounts.view, now: at, problem: () => null,
  });
  return { cfg, read, report, accounts, advance: (ms) => { at += ms; } };
}

test("only an explicit automatic model uses the order, whatever Backups says, within this launch's providers", () => {
  const { cfg, read } = setup();
  const book = read();
  for (const request of [{ model }, { ...ask, pinned: true }, { ...ask, automatic: "" }])
    assert.equal(accountChoices(request, book), null);
  assert.equal(accountChoices(ask, book)?.chosen?.upstream, "codex-work");
  assert.equal(accountChoices({ ...ask, automatic: "claude-code" }, book)?.chosen, null);
  assert.equal(accountChoices({ ...ask, within: [model] }, book)?.chosen?.upstream, "codex");
  assert.equal(accountChoices({ ...ask, within: [] }, book)?.chosen, null);
  assert.equal(accountChoices({ ...ask, within: ["codex-other/gpt-6-astra"] }, book)?.chosen, null);
  // The order itself is the consent to use its rows (the owner's of 12-19): before, Backups off left the model's own
  // account alone. Backups governs a route's own backups only.
  assert.equal(cfg.rules.resilience.failover, false);
  cfg.rules.resilience.failover = true;
  assert.equal(accountChoices(ask, read())?.chosen?.upstream, "codex-work");
  cfg.upstreams[1].enabled = false;
  assert.equal(accountChoices(ask, read())?.chosen?.upstream, "codex");
  cfg.upstreams[0].enabled = false;
  assert.equal(accountChoices(ask, read())?.chosen, null);
  cfg.upstreams[0].enabled = cfg.upstreams[1].enabled = true;
  assert.equal(accountChoices({ ...ask, order: ["codex", "codex-work"] }, read())?.chosen?.upstream, "codex", "an order given for the turn");
  cfg.upstreams.push({ id: "api", type: "openai", enabled: true });
  const api = accountChoices({ ...ask, order: ["api", "codex-other"] }, read());
  assert.deepEqual([api?.rows[0].reason, api?.chosen?.upstream], ["This is not an account of this coding agent.", "codex-other"]);
  cfg.sessions.fallbackOrder.rows = [];
  assert.match(accountChoices(ask, read())?.error || "", /order/);
});

test("a custom route narrows an order to its own destinations and exact model", () => {
  const { cfg, read } = setup();
  const route = { match: "focus", upstream: "codex", upstreamModel: "gpt-6-astra", fallbacks: [{ upstream: "codex-other" }] };
  cfg.routes.unshift(route);
  const choice = () => accountChoices({ ...ask, model: "focus" }, read());
  const restricted = () => accountChoices({ ...ask, model: "focus", within: ["focus"] }, read());
  assert.equal(restricted()?.chosen?.model, "focus");
  assert.equal(choice()?.chosen?.upstream, "codex");
  route.fallbacks.unshift({ upstream: "codex-work", upstreamModel: "gpt-6-nano" });
  assert.equal(choice()?.chosen?.upstream, "codex");
  route.fallbacks[0].upstreamModel = "gpt-6-astra";
  assert.equal(restricted()?.chosen?.upstream, "codex", "a custom name alone does not approve another account");
  const before = structuredClone(cfg);
  assert.equal(choice()?.chosen?.upstream, "codex-work");
  assert.deepEqual(cfg, before);
  cfg.upstreams[0].enabled = cfg.upstreams[1].enabled = false;
  assert.match(choice()?.error || "", /No eligible/);
  assert.deepEqual(choice()?.rows.map((r) => r.upstream), order);
});

test("the same selector refuses a changed route, a rounded effort, a different speed and a change of permission", () => {
  const { cfg, read } = setup();
  const work = cfg.upstreams[1];
  /** @param {import("../src/core/account-priority.js").AccountBook} [book] @param {import("../src/core/account-priority.js").AccountRequest} [request] */
  const why = (book = read(), request = ask) => {
    const result = accountChoices(request, book);
    assert.equal(result?.chosen?.upstream, "codex");
    return result?.rows[0].reason || "";
  };
  assert.match(why({ ...read(), families: read().families.filter((f) => f.upstream !== work.id) }), /model/);
  work.pricing["gpt-6-astra"].efforts = ["low", "medium"];
  assert.match(why(), /effort/);
  work.pricing["gpt-6-astra"].efforts.push("high");
  const book = read();
  for (const f of book.families) f.codexSpeed = { supported: true, fast: f.upstream === "codex", default: f.upstream === "codex" ? "fast" : "standard" };
  assert.match(why(book), /speed/i);
  assert.match(why(book, { ...ask, codexSpeed: "fast" }), /speed/i);
  assert.equal(accountChoices({ ...ask, codexSpeed: "standard" }, book)?.chosen?.upstream, work.id);
  cfg.upstreams[0].acp.permissions = "read-only";
  work.acp.permissions = "allow-all";
  assert.match(why(), /permission/);
  work.acp.permissions = cfg.upstreams[0].acp.permissions;
  assert.match(why({ ...read(), problem: (_, id) => id === work.id ? "Worker history not allowed" : null }), /Worker history/);
  assert.match(why({ ...read(), held: (id) => id === work.id ? "Account is on hold" : null }), /on hold/);
  cfg.routes.unshift({ match: "codex-work/gpt-6-astra", upstream: "codex-other", upstreamModel: "gpt-6-astra" });
  assert.match(why(), /model|route/);
});

test("a spent alias cannot run under a new name, and only relevant windows count", () => {
  const { read, report, accounts } = setup();
  /** @type {import("../src/core/agent-limits.js").PlanWindow} */
  const spent = { ...room, usedPercent: 100, status: "rejected" };
  report("codex", "CODEX-WORK@example.org", [spent]);
  const stopped = accountChoices(ask, read());
  assert.equal(stopped?.chosen, null);
  assert.match(stopped?.rows[0].reason || "", /same plan/);
  assert.doesNotMatch(JSON.stringify(stopped), /example.org/);
  accounts.report("codex", { source: "usage", extra: { enabled: true } });
  assert.equal(accountChoices(ask, read())?.chosen, null, "an alias with paid coverage still has no included usage");
  accounts.report("codex", { source: "usage", extra: { enabled: false } });
  report("codex", "codex-work@example.org", [{ ...spent, id: "special", models: ["other-*"] }, room]);
  assert.equal(accountChoices(ask, read())?.chosen?.upstream, "codex-work");
  report("codex", "codex-work@example.org", [{ ...spent, id: "special", models: ["gpt-6*"] }, room]);
  assert.equal(accountChoices(ask, read())?.chosen, null);
  accounts.report("codex", { identity: notSignedIn(), source: "account/read" });
  assert.match(accountChoices(ask, read())?.rows[1].reason || "", /signed out/);
  const tried = [{ upstream: "codex", identity: codexIdentity({ type: "chatgpt", email: "codex-work@example.org" }, true) }];
  assert.equal(accountChoices({ ...ask, tried }, read())?.chosen, null, "remember the plan at the attempt, even after sign-out");
  assert.equal(accountChoices({ ...ask, tried: [{ upstream: "codex" }] }, read())?.chosen, null, "missing identity cannot prove a different login");
  report("codex", "new@example.org");
  assert.equal(accountChoices({ ...ask, tried }, read())?.chosen, null, "never try the same connection twice");
});

test("a plan reading needs a current identity and positive room for this model", () => {
  const { accounts, report, advance, read } = setup();
  const why = () => accountChoices(ask, read())?.rows[0].reason || "";
  const work = "codex-work";
  report(work, undefined, [{ ...room, models: ["other"] }]);
  assert.match(why(), /usage/);
  report(work, undefined, [{ ...room, resetsAt: now + 600_000, usedPercent: null, status: null }]);
  assert.match(why(), /usage/);
  report(work);
  advance(61_000);
  accounts.report(work, { source: "usage", windows: [room] });
  assert.match(why(), /sign-in/);
  advance(61_000);
  accounts.report(work, { source: "account/read", identity: codexIdentity({ type: "chatgpt", planType: "plus", email: work + "@example.org" }, true) });
  assert.match(why(), /usage/);
  report(work, undefined, [{ ...room, resetsAt: now + 123_000 }]);
  advance(2_000);
  assert.match(why(), /usage/);
  report(work, undefined, [{ ...room, usedPercent: 100 }]);
  accounts.report(work, { source: "usage", extra: { using: true, status: "allowed" } });
  assert.match(why(), /payment/);
  accounts.report(work, { source: "account/read", identity: codexIdentity({ type: "apiKey" }, true) });
  assert.match(why(), /payment/);
  accounts.report(work, { source: "account/read", identity: codexIdentity(null, false) });
  assert.match(why(), /billing/);
});

test("refresh checks only eligible accounts in order, once, re-reading permissions and settings after each wait", async () => {
  const { cfg, read, report, advance } = setup();
  advance(61_000);
  const calls = [];
  const result = await selectAccount(ask, read, async (id) => {
    calls.push(id);
    report(id);
    if (id === "codex-work") setOrder(cfg, { order: ["codex"] });
  });
  assert.deepEqual(calls, order);
  assert.equal(result?.chosen?.upstream, "codex");
  advance(61_000);
  calls.length = 0;
  setOrder(cfg, { order: [...order] });
  let refused = false;
  const worker = () => ({ ...read(), problem: () => refused ? "Worker no longer permitted" : null });
  const lost = await selectAccount(ask, worker, async (id) => {
    calls.push(id);
    report(id);
    refused = true;
  });
  assert.equal(lost?.chosen, null);
  assert.deepEqual(calls, ["codex-work"]);
  assert.match(lost?.error || "", /Worker no longer permitted/);
  advance(61_000);
  calls.length = 0;
  const stale = await selectAccount(ask, read, async (id) => {
    calls.push(id);
    throw new Error("private detail");
  });
  assert.deepEqual(calls, order);
  assert.equal(stale?.chosen, null);
  assert.doesNotMatch(JSON.stringify(stale), /private detail/);
  calls.length = 0;
  const cancelled = new AbortController();
  const stopped = await selectAccount({ ...ask, signal: cancelled.signal }, read, async (id) => {
    calls.push(id);
    report(id);
    cancelled.abort();
  });
  assert.equal(stopped?.chosen, null);
  assert.deepEqual(calls, ["codex-work"]);
  assert.match(stopped?.error || "", /stop/i);
});

test("a later prefix cannot widen an earlier custom route, even with the same pattern", () => {
  const { cfg, read } = setup();
  cfg.routes.unshift({ ...cfg.routes[0], fallbacks: [{ upstream: "codex-other" }] });
  assert.equal(accountChoices(ask, read())?.chosen?.upstream, "codex");
  cfg.routes[0].fallbacks = [];
  cfg.routes[0].rules = { effort: { allowed: ["low"] } };
  assert.equal(accountChoices(ask, read())?.chosen, null, "the actual route's cap applies to high effort");
  cfg.routes[0].match = "my-project/*";
  cfg.routes[0].rules = {};
  assert.equal(accountChoices({ ...ask, model: "my-project/gpt-6-astra" }, read())?.chosen?.upstream, "codex");
});

test("a refresh cannot add a destination or substitute the model behind an alias", async () => {
  for (const change of ["new account", "new model"]) {
    const { cfg, read, report, advance } = setup();
    advance(61_000);
    setOrder(cfg, { order: ["codex"] });
    const route = { match: "focus", upstream: "codex", upstreamModel: "gpt-6-astra" };
    if (change === "new model") cfg.routes.unshift(route);
    const request = change === "new model" ? { ...ask, model: "focus" } : ask;
    const book = () => {
      const b = read();
      if (route.upstreamModel === "gpt-6-nano") {
        for (const family of b.families) for (const m of family.members) m.id = m.id.replace("astra", "nano");
      }
      return b;
    };
    const result = await selectAccount(request, book, async () => {
      if (change === "new model") {
        route.upstreamModel = "gpt-6-nano";
        report("codex");
      } else {
        setOrder(cfg, { order: ["codex-work"] });
        report("codex-work");
      }
    });
    assert.equal(result?.chosen, null, change);
  }
});

test("Claude's named weekly windows stop only the affected models, on events and full usage reads", () => {
  const accounts = createAgentAccounts({ now: () => now });
  const identity = claudeIdentity({ kind: "account", label: "Claude Max", account: { email: "dev@example.org", plan: "max" } });
  const event = claudeWindow({ rateLimitType: "seven_day_opus", utilization: 1, status: "rejected" });
  assert.ok(identity && event);
  accounts.report("claude-code", { source: "rate_limit_event", identity, windows: [room, event] });
  const view = () => accounts.view("claude-code");
  for (const id of ["opus", "claude-opus-4-6", "claude-code/opus[1m]"]) assert.ok(planStop(view(), id));
  assert.equal(planStop(view(), "sonnet"), null);
  assert.ok(planStop(view(), "claude-code/default"), "the selected model might be Opus");
  const limits = ["Opus", "Sonnet"].map((name) => ({ kind: "weekly_scoped", percent: name === "Opus" ? 30 : 100, scope: { model: { display_name: name } } }));
  accounts.report("claude-code", { source: "/usage", windows: claudeUsageWindows({ rate_limits: { limits } }) });
  assert.equal(planStop(view(), "opus"), null);
  assert.ok(planStop(view(), "claude-sonnet-4-6"));
  assert.equal(planStop(view(), "haiku"), null);
});

test("a sparse Claude event in the same week keeps Fable's scope, and a plan list does not erase an overage refusal", () => {
  const accounts = createAgentAccounts({ now: () => now });
  const resetsAt = now + 86_400_000;
  const event = claudeWindow({ rateLimitType: "seven_day_overage_included", status: "rejected", resetsAt: resetsAt / 1000 });
  const overage = claudeWindow({ rateLimitType: "overage", status: "rejected" });
  assert.ok(event && overage);
  const limits = [{ kind: "weekly_scoped", percent: 5, resets_at: new Date(resetsAt).toISOString(), scope: { model: { display_name: "Fable" } } }];
  accounts.report("cl", { source: "rate_limit_event", windows: [overage] });
  accounts.report("cl", { source: "/usage", whole: true, windows: [room, ...claudeUsageWindows({ rate_limits: { limits } })] });
  accounts.report("cl", { source: "rate_limit_event", windows: [event] });
  const windows = accounts.view("cl")?.windows || [];
  const scoped = windows.find((w) => w.id === event.id);
  assert.deepEqual([scoped?.label, scoped?.state, scoped?.models], ["Weekly · Fable", "spent", ["fable*", "claude-fable*"]]);
  assert.equal(windows.find((w) => w.id === "overage")?.state, "spent");
  assert.equal(planStop(accounts.view("cl"), "sonnet"), null, "the included plan still has room");
  assert.deepEqual(planStop(accounts.view("cl"), "fable"), { whole: false, freeAt: resetsAt, models: scoped?.models });
  accounts.report("cl", { source: "/usage", whole: true, windows: [{ ...room, usedPercent: 100 }], extra: { enabled: true } });
  assert.equal(accounts.view("cl")?.extraCovers, false, "the separate refusal still blocks extra usage");
  assert.equal(planStop(accounts.view("cl"), "sonnet")?.freeAt, room.resetsAt);
});

test("refresh a stale refusal once even after a fresh sign-in reading", async () => {
  const { accounts, read, advance, report } = setup();
  const id = "codex-work";
  report(id, undefined, [{ ...room, usedPercent: 100 }]);
  advance(61_000);
  accounts.report(id, { source: "account/read", identity: accounts.view(id)?.identity });
  const calls = [];
  const result = await selectAccount(ask, read, async (up) => {
    calls.push(up);
    accounts.report(up, { source: "usage", whole: true, windows: [room], credits: noCredits });
  });
  assert.deepEqual(calls, [id]);
  assert.equal(result?.chosen?.upstream, id);
});

function oneAccount(agent, name) {
  const known = KNOWN_AGENTS.find((a) => a.id === agent);
  assert.ok(known);
  const cfg = normalizeConfig({
    upstreams: [agentUpstream(known, { enabled: true })],
    routes: [agentRoute(known, { enabled: true })],
    sessions: { fallbackOrder: { rows: logins([agent]) } },
  });
  const model = known.prefix + "/" + name;
  const families = buildFamilies(cfg, [{ id: model, upstream: agent, codingAgent: true, source: "discovered" }]);
  return { cfg, families, model };
}

test("an unnamed weekly refusal requires a reading that names the model before selecting Claude", async () => {
  const agent = "claude-code";
  const { cfg, families, model } = oneAccount(agent, "sonnet");
  const accounts = createAgentAccounts({ now: () => now });
  const identity = claudeIdentity({ kind: "account", label: "Claude Max", account: { email: "dev@example.org", plan: "max" } });
  const event = claudeWindow({ rateLimitType: "seven_day_overage_included", status: "rejected" });
  assert.ok(identity && event);
  accounts.report(agent, { source: "rate_limit_event", identity, windows: [room, event] });
  const read = () => ({ cfg, families, now, account: accounts.view, problem: () => null });
  const request = { automatic: agent, model };
  const calls = [];
  const noAnswer = await selectAccount(request, read, async (id) => { calls.push(id); });
  assert.equal(noAnswer?.chosen, null);
  assert.deepEqual(calls, [agent]);
  const result = await selectAccount(request, read, async (id) => {
    const limits = [{ kind: "weekly_scoped", percent: 100, scope: { model: { display_name: "Fable" } } }];
    accounts.report(id, { source: "/usage", whole: true, extra: extraOff, windows: [room, ...claudeUsageWindows({ rate_limits: { limits } })] });
  });
  assert.equal(result?.chosen?.upstream, agent);
  assert.ok(planStop(accounts.view(agent), "fable"));
});

test("a destination route narrowed after discovery still caps effort", () => {
  const { cfg, read } = setup();
  const book = read();
  cfg.routes[1].rules = { effort: { allowed: ["low"] } };
  assert.equal(accountChoices(ask, book)?.chosen?.upstream, "codex");
  cfg.routes[1].rules = {};
  cfg.routes[1].fallbacks = [{ upstream: "codex-other" }];
  assert.deepEqual(accountChoices(ask, book)?.rows.map((row) => row.upstream), order);
  cfg.upstreams[1].acp.cwdAllowlist = ["another-project"];
  assert.equal(accountChoices(ask, book)?.chosen?.upstream, "codex");
});

test("catalogue ACP accounts keep their own prefix and cannot retry an unidentified plan", () => {
  for (const [agent, name] of [["claude-code", "sonnet"], ["grok-build", "grok-4.6"], ["antigravity-acp", "gemini-3"]]) {
    const known = KNOWN_AGENTS.find((a) => a.id === agent);
    assert.ok(known);
    const second = agent + "-work";
    const entries = [known, { ...known, id: second, prefix: second }];
    const accounts = createAgentAccounts({ now: () => now });
    const cfg = normalizeConfig({
      upstreams: entries.map((a) => agentUpstream(a, { enabled: true })),
      routes: entries.map((a) => agentRoute(a, { enabled: true })),
      sessions: { fallbackOrder: { rows: logins([agent, second]) } },
    });
    assert.deepEqual(validateConfig(cfg).errors, []);
    for (const { id } of entries) {
      const email = id + "@example.org";
      const identity = agent === "grok-build" ? statusReading("cursor", JSON.stringify({ isAuthenticated: true, userInfo: { email } })).identity
        : agent === "antigravity-acp" ? agyIdentity({ tier: "Pro" }) : claudeIdentity({ kind: "account", label: "Claude Max", account: { email, plan: "max" } });
      const usage = grokUsage({ status: "ok", period: "weekly", usedPercent: 1 });
      const windows = agent === "grok-build" && usage && "windows" in usage ? usage.windows : [room];
      accounts.report(id, { identity, windows, source: "check", extra: agent === "antigravity-acp" ? null : extraOff });
    }
    const list = entries.map((a) => ({ id: a.prefix + "/" + name, upstream: a.id, codingAgent: true, source: "discovered" }));
    const book = { cfg, families: buildFamilies(cfg, list), now, account: accounts.view, problem: () => null };
    const request = { automatic: agent, model: list[0].id };
    assert.equal(accountChoices(request, book)?.chosen?.upstream, agent);
    const tried = [{ upstream: agent, identity: accounts.view(agent)?.identity }];
    assert.equal(accountChoices({ ...request, tried }, book)?.chosen?.upstream, agent === "antigravity-acp" ? undefined : second);
  }
});

test("a reset time alone cannot freshen an older Grok quota reading", () => {
  let at = now;
  const accounts = createAgentAccounts({ now: () => at });
  const agent = "grok-build";
  const { cfg, families, model } = oneAccount(agent, "grok-4.6");
  const select = () => accountChoices({ automatic: agent, model }, { cfg, families, now: at, account: accounts.view, problem: () => null });
  const identity = statusReading("cursor", JSON.stringify({ isAuthenticated: true, userInfo: { email: "dev@example.org" } })).identity;
  const update = (usedPercent) => {
    const usage = grokUsage({ status: "ok", period: "weekly", usedPercent, resetsAt: new Date(now + 600_000).toISOString() });
    assert.ok(usage && "windows" in usage);
    accounts.report(agent, { source: "grok usage", identity, whole: true, windows: usage.windows, extra: extraOff });
  };
  update(15);
  assert.equal(select()?.chosen?.upstream, agent);
  at += 61_000;
  update(null);
  assert.equal(select()?.chosen, null);
  assert.equal(select()?.rows[0].refresh, true);
  assert.equal(accounts.view(agent)?.windows[0].at, now);
  update(15);
  assert.equal(select()?.chosen?.upstream, agent, "a repeated share confirms it again");
});

test("Claude extra usage can cover a manual model choice without authorizing an automatic charge", () => {
  const agent = "claude-code";
  const { cfg, families, model } = oneAccount(agent, "sonnet");
  const accounts = createAgentAccounts({ now: () => now });
  const identity = claudeIdentity({ kind: "account", label: "Claude Max", account: { email: "dev@example.org", plan: "max" } });
  const sonnet = claudeWindow({ rateLimitType: "seven_day_sonnet", status: "rejected" });
  assert.ok(identity && sonnet);
  accounts.report(agent, { source: "rate_limit_event", identity, windows: [room, sonnet] });
  const select = () => accountChoices({ automatic: agent, model }, { cfg, families, now, account: accounts.view, problem: () => null });
  assert.ok(planStop(accounts.view(agent), model));
  accounts.report(agent, { source: "/usage", extra: { enabled: true, spent: 90, limit: 100, currency: "USD" } });
  assert.equal(planStop(accounts.view(agent), model), null);
  assert.equal(accounts.view(agent)?.extraCovers, true);
  assert.equal(select()?.chosen, null);
  assert.match(select()?.error || "", /payment/);
  accounts.report(agent, { source: "/usage", extra: { spent: 100 } });
  assert.ok(planStop(accounts.view(agent), model));
  assert.equal(planStop(accounts.view(agent), "opus"), null);
  assert.equal(select()?.chosen, null);
});

test("saving what a chat does when a row has no room, or paid use, never authorizes payment", () => {
  const cfg = config();
  const good = cfg.sessions.fallbackOrder;
  for (const field of [{ then: null }, { then: "allow" }, { paid: { codex: "allow" } }, { paid: { codex: null } }, { paid: { codex: true } }]) {
    cfg.sessions.fallbackOrder = { ...good, ...field };
    assert.ok(validateConfig(cfg).errors.some((e) => e.includes("fallbackOrder")), JSON.stringify(field));
  }
  assert.equal("pay" in normalizeConfig({ ...cfg, sessions: { fallbackOrder: { ...good, pay: true } } }).sessions.fallbackOrder, false, "a key the order does not know is dropped");
  for (const then of ["next", "ask"]) {
    cfg.sessions.fallbackOrder = { ...good, then, paid: { "codex-work": "skip", codex: "ask" } };
    assert.deepEqual(validateConfig(cfg).errors, []);
    const after = normalizeConfig(JSON.parse(JSON.stringify(sparseConfig(cfg))));
    assert.deepEqual(after.sessions.fallbackOrder, cfg.sessions.fallbackOrder);
  }
});

function paidSetup() {
  const s = setup();
  const id = "codex-work";
  const api = codexIdentity({ type: "apiKey" }, true);
  const signIn = (identity = api) => s.accounts.report(id, { source: "account/read", identity });
  signIn();
  const listeners = new Set();
  const config = { get: () => s.cfg, onChange: (fn) => listeners.add(fn) };
  const restart = () => createAccountPayments({ config, accounts: s.accounts, now: () => s.read().now });
  const payments = restart();
  const read = () => ({ ...s.read(), payments });
  const grant = { billing: "metered", uncapped: true, until: now + 50_000 };
  const choose = () => accountChoices(ask, read());
  return { ...s, id, signIn, payments, restart, changed: () => { for (const fn of listeners) fn(s.cfg); }, read, grant, choose };
}

test("blocking paid starts invalidates approval and leaves included plans available", () => {
  const { id, payments, grant, choose, changed, cfg, restart } = paidSetup();
  assert.ok(payments.approve(id, grant));
  const slot = payments.reserve(id, grant.billing);
  assert.ok(slot);
  assert.ok(slot.current());
  setOrder(cfg, { blockPaid: true });
  changed();
  assert.deepEqual(validateConfig(cfg).errors, []);
  assert.equal(slot.current(), false);
  slot.release();
  assert.equal(payments.view(id).until, null);
  assert.equal(payments.view(id).review, null);
  const { reason } = payments.view(id);
  assert.ok(reason);
  assert.match(reason, /skips paid use/i);
  assert.equal(choose()?.chosen?.upstream, "codex");
  assert.equal(restart().approve(id, grant), false);
  setOrder(cfg, { blockPaid: false });
  changed();
  assert.equal(payments.reserve(id, "metered"), null);
  assert.ok(payments.view(id).review);
  assert.equal(choose()?.chosen?.upstream, "codex");
});

test("a saved skip survives config reload, and an older order's ceiling is read as one", () => {
  for (const blockPaid of [true, false]) {
    const cfg = config();
    setOrder(cfg, { blockPaid });
    assert.deepEqual(validateConfig(cfg).errors, []);
    const after = normalizeConfig(JSON.parse(JSON.stringify(sparseConfig(cfg))));
    assert.deepEqual(after.sessions.fallbackOrder, cfg.sessions.fallbackOrder);
    assert.equal(accountOrderView(after, "codex")?.blockPaid, blockPaid);
  }
  for (const monthlyLimitCents of [0, 12000]) {
    const legacy = normalizeConfig({ upstreams: config().upstreams, sessions: { accountPriorities: { codex: { order, monthlyLimitCents } } } });
    assert.deepEqual(legacy.sessions.fallbackOrder.paid, { "codex-work": "skip", codex: "skip" });
  }
});

test("an open payment decision can refresh the same sign-in but cannot follow a different one", () => {
  const { id, payments, advance, signIn } = paidSetup();
  const review = payments.view(id).review;
  assert.ok(review);
  assert.equal(payments.needsCheck(id, review), false);
  advance(60_001);
  assert.equal(payments.needsCheck(id, review), true);
  assert.equal(payments.view(id).review, null);
  signIn();
  assert.equal(payments.view(id).review, review);
  signIn(codexIdentity(null, false));
  signIn();
  assert.notEqual(payments.view(id).review, review);
});

test("only separate current approval admits an API connection with no plan windows, including after a plan failure", () => {
  const { id, accounts, payments, restart, grant, read, choose, signIn, advance, cfg } = paidSetup();
  assert.equal(accounts.view(id)?.windows.length, 0);
  assert.equal(choose()?.chosen?.upstream, "codex");
  assert.match(choose()?.rows[0].reason || "", /payment/i);
  for (const bad of [null, {}, { ...grant, until: now }, { ...grant, until: Infinity }, { ...grant, until: now + 3_600_001 }, { ...grant, uncapped: false }, { ...grant, billing: "extra" }])
    assert.equal(payments.approve(id, bad), false);
  assert.equal(payments.approve("codex-other", grant), false);
  assert.equal(payments.approve(id, grant), true);
  assert.equal(choose()?.chosen?.upstream, id);
  assert.equal(choose()?.chosen?.billing, "metered");
  const tried = [{ upstream: "codex", identity: accounts.view("codex")?.identity }];
  assert.equal(accountChoices({ ...ask, tried }, read())?.chosen?.upstream, id);
  assert.equal(accountChoices(ask, { ...read(), payments: restart() })?.chosen?.upstream, "codex", "restart drops the approval");
  payments.revoke(id);
  assert.equal(choose()?.chosen?.upstream, "codex");
  assert.equal(payments.approve(id, grant), true);
  advance(50_000);
  assert.equal(choose()?.chosen?.upstream, "codex", "expires at the boundary");
  cfg.sessions.fallbackOrder.then = "ask";
  assert.equal(choose()?.chosen, null);
  signIn(codexIdentity(null, false));
  assert.equal(payments.approve(id, { ...grant, until: now + 90_000 }), false);
  assert.equal(choose()?.chosen, null);
  assert.match(choose()?.error || "", /unknown billing/i);
});

test("approvals cannot follow another login or a removed and restored connection", () => {
  const { id, signIn, choose, payments, grant, cfg, changed } = paidSetup();
  for (const change of ["logout", "different billing", "removed", "disabled", "profile"]) {
    assert.ok(payments.approve(id, grant), change);
    if (change === "removed") {
      setOrder(cfg, { order: ["codex"] });
      changed();
      setOrder(cfg, { order: [...order] });
    } else if (change === "disabled") {
      cfg.upstreams[1].enabled = false;
      changed();
      cfg.upstreams[1].enabled = true;
    } else if (change === "profile") {
      const up = cfg.upstreams[1];
      cfg.upstreams[1] = { ...up, acp: { ...up.acp, home: "different" } };
      changed();
      cfg.upstreams[1] = up;
    } else {
      signIn(change === "logout" ? notSignedIn() : codexIdentity({ type: "amazonBedrock" }, true));
      signIn();
    }
    changed();
    assert.equal(choose()?.chosen?.upstream, "codex", change);
  }
});

test("paid use skipped in the order stops all paid starts, even with a reported balance or repeated simultaneous choices", async () => {
  const { id, accounts, read, choose, payments, cfg, grant } = paidSetup();
  assert.ok(payments.approve(id, grant));
  for (const credits of [null, { has: true, unlimited: false, balance: "1000" }]) {
    accounts.report(id, { source: "account/rateLimits/read", credits });
    setOrder(cfg, { blockPaid: true });
    assert.equal(choose()?.chosen?.upstream, "codex");
    assert.match(choose()?.rows[0].reason || "", /skips paid use/i);
    assert.equal(payments.reserve(id, "metered"), null);
    cfg.sessions.fallbackOrder.then = "ask";
    const calls = [];
    const result = await selectAccount(ask, read, async (up) => { calls.push(up); });
    assert.equal(result?.chosen, null);
    assert.match(result?.error || "", /skips paid use/i);
    assert.deepEqual(calls, []);
    cfg.sessions.fallbackOrder.then = "next";
  }
  assert.equal(payments.approve(id, grant), false);
});

test("reserve at most one automatic paid start and recheck permission at the last boundary", async () => {
  const { payments, grant, id, choose, advance } = paidSetup();
  assert.ok(payments.approve(id, grant));
  const attempts = await Promise.all([1, 2].map(async () => {
    const row = choose()?.chosen;
    assert.equal(row?.upstream, id);
    await Promise.resolve();
    return payments.reserve(id, row?.billing);
  }));
  const [first, second] = attempts;
  assert.ok(first);
  assert.ok(first.current());
  assert.equal(second, null);
  assert.equal(choose()?.chosen?.upstream, "codex");
  first.release();
  assert.equal(first.current(), false);
  const held = payments.reserve(id, "metered");
  assert.ok(held);
  assert.ok(held.current());
  first.release();
  assert.equal(payments.reserve(id, "metered"), null, "a late release cannot free another turn");
  payments.revoke(id);
  assert.equal(held.current(), false);
  assert.ok(payments.approve(id, grant));
  assert.equal(held.current(), false);
  assert.equal(payments.reserve(id, "metered"), null, "the prior turn has not finished");
  held.release();
  const expiring = payments.reserve(id, "metered");
  assert.ok(expiring);
  assert.ok(expiring.current());
  advance(49_000);
  assert.equal(payments.view(id).remainingMs, 1_000);
  advance(1_000);
  assert.equal(payments.view(id).until, null);
  assert.equal(expiring.current(), false);
  expiring.release();
});

test("revoke while usage is being checked, stop before any later automatic account", async () => {
  const { payments, grant, cfg, read, id, report, signIn, advance } = paidSetup();
  cfg.sessions.fallbackOrder.then = "ask";
  advance(61_000);
  signIn();
  assert.ok(payments.approve(id, { ...grant, until: now + 120_000 }));
  setOrder(cfg, { order: ["codex", id, "codex-other"] });
  const calls = [];
  const result = await selectAccount(ask, read, async (up) => {
    calls.push(up);
    report(up, undefined, [{ ...room, usedPercent: 100 }]);
    payments.revoke(id);
  });
  assert.deepEqual(calls, ["codex"]);
  assert.equal(result?.chosen, null);
  assert.match(result?.error || "", /payment/i);
});

test("report the source and age of each billing figure without inventing a balance", () => {
  const { id, report, accounts, payments, advance, grant, choose } = paidSetup();
  assert.equal(payments.view(id).credits, null);
  assert.equal(payments.view(id).extra, null);
  report(id);
  accounts.report(id, { source: "account/rateLimits/read", credits: { has: true, unlimited: false, balance: "25.50" } });
  advance(10_000);
  accounts.report(id, { source: "account/read", identity: accounts.view(id)?.identity });
  assert.deepEqual(payments.view(id).credits, { at: now, source: "account/rateLimits/read", has: true, unlimited: false, balance: "25.50" });
  assert.equal(choose()?.chosen?.upstream, "codex");
  assert.equal(payments.approve(id, grant), false);
  assert.equal(payments.approve(id, { ...grant, billing: "extra" }), true);
  assert.equal(choose()?.chosen?.upstream, id);
  assert.doesNotMatch(JSON.stringify(payments.view(id)), /example.org/);
  accounts.report(id, { source: "account/read", identity: notSignedIn() });
  assert.equal(payments.view(id).credits, null);
  assert.equal(payments.view(id).until, null);
});

test("an extra usage event does not redate the last reported spend, and an exhausted extension cannot pay", () => {
  const agent = "claude-code";
  const { cfg, families, model } = oneAccount(agent, "sonnet");
  let at = now;
  const accounts = createAgentAccounts({ now: () => at });
  const payments = createAccountPayments({ config: { get: () => cfg, onChange: () => {} }, accounts, now: () => at });
  const choose = () => accountChoices({ automatic: agent, model }, { cfg, families, now: at, account: accounts.view, payments, problem: () => null });
  const identity = claudeIdentity({ kind: "account", label: "Claude Max", account: { email: "dev@example.org", plan: "max" } });
  const sonnet = claudeWindow({ rateLimitType: "seven_day_sonnet", status: "rejected" });
  assert.ok(identity && sonnet);
  const extra = { enabled: true, spent: 90, limit: 100, currency: "USD" };
  accounts.report(agent, { source: "/usage", identity, windows: [room], extra });
  assert.equal(choose()?.chosen, null, "the agent could use extra even if included usage remains");
  at += 10_000;
  accounts.report(agent, { source: "rate_limit_event", windows: [sonnet], extra: { using: true, status: "allowed" } });
  assert.deepEqual(payments.view(agent).extra, { source: "/usage", at: now, spent: 90, limit: 100, currency: "USD" });
  assert.ok(payments.approve(agent, { billing: "extra", until: now + 60_000, uncapped: true }));
  assert.equal(choose()?.chosen?.upstream, agent);
  accounts.report(agent, { source: "/usage", extra: { ...extra, spent: 100 } });
  assert.equal(choose()?.chosen, null);
  accounts.report(agent, { source: "/usage", whole: true, windows: [] });
  assert.equal(payments.view(agent).extra, null);
});

test("the saved order and original credit reading survive a real restart without payment authority", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "filament-account-priority-"));
  const file = join(dataDir, "agent-accounts.json");
  const id = "codex-work";
  const open = () => {
    const store = createConfigStore({ dataDir });
    const accounts = createAgentAccounts({ file, write: writeWhole, now: () => now });
    const payments = createAccountPayments({ config: store, accounts, now: () => now });
    return { store, accounts, payments };
  };
  const { store, accounts, payments } = open();
  try {
    const cfg = config();
    cfg.sessions.fallbackOrder.then = "ask";
    store.set(cfg);
    store.save();
    const credits = { has: true, unlimited: false, balance: "5" };
    accounts.report(id, { source: "account/read", identity: codexIdentity({ type: "chatgpt", email: "dev@example.org" }, true) });
    accounts.report(id, { source: "account/rateLimits/read", windows: [room], credits });
    await accounts.saved();
    assert.ok(payments.approve(id, { billing: "extra", until: now + 30_000, uncapped: true }));
    const after = open();
    assert.deepEqual(after.store.get().sessions.fallbackOrder, cfg.sessions.fallbackOrder);
    assert.deepEqual(after.payments.view(id).credits, { ...credits, at: now, source: "account/rateLimits/read" });
    assert.equal(after.payments.view(id).until, null);
    assert.equal(after.payments.reserve(id, "extra"), null);
    const next = structuredClone(store.get());
    next.sessions.fallbackOrder.paid = { [id]: "skip" };
    store.set(next);
    store.set(cfg);
    assert.equal(payments.reserve(id, "extra"), null, "asking about paid use again does not restore prior uncapped consent");
  } finally {
    await accounts.saved();
    await removeDirs(dataDir);
  }
});

test("stop on a denied payment also holds when a stale API sign-in cannot be refreshed", async () => {
  const { cfg, id, report, read, advance } = paidSetup();
  setOrder(cfg, { blockPaid: true });
  cfg.sessions.fallbackOrder.then = "ask";
  advance(61_000);
  report("codex");
  const calls = [];
  const check = async (up) => { calls.push(up); };
  const result = await selectAccount(ask, read, check);
  assert.deepEqual(calls, [id]);
  assert.equal(result?.chosen, null);
  assert.match(result?.error || "", /sign-in/);
  cfg.sessions.fallbackOrder.then = "next";
  assert.equal((await selectAccount(ask, read, check))?.chosen?.upstream, "codex");
  cfg.sessions.fallbackOrder.then = "ask";
  const exhausted = await selectAccount(ask, read, async (up) => {
    report(up, undefined, [{ ...room, usedPercent: 100 }]);
  });
  assert.equal(exhausted?.chosen?.upstream, "codex", "a refreshed subscription can be skipped for a non-payment reason");
});

test("a paid login with no own windows cannot mask an exhausted alias or a provider stop", () => {
  const { payments, grant, accounts, id, choose } = paidSetup();
  assert.ok(payments.approve(id, grant));
  accounts.report(id, { source: "account/rateLimits/read", reached: "workspace_owner_credits_depleted" });
  assert.notEqual(choose()?.chosen?.upstream, id);
  accounts.report(id, { source: "account/rateLimits/read", reached: null });
  assert.equal(choose()?.chosen?.upstream, id);
  accounts.report("codex-other", { source: "account/read", identity: codexIdentity({ type: "apiKey" }, true), reached: "workspace_owner_credits_depleted" });
  assert.notEqual(choose()?.chosen?.upstream, id, "the API login does not identify which key is exhausted");
});

test("a missing or malformed Codex credit flag does not prove that paid credits are off", () => {
  for (const credits of [{}, { balance: "25" }, { hasCredits: "true" }, { hasCredits: false, unlimited: 1 }])
    assert.equal(codexCredits({ credits }), null);
});

test("current quota without current proof of the extra spending setting cannot authorize a plan", () => {
  for (const [agent, name] of [["codex", "gpt-6-astra"], ["claude-code", "sonnet"], ["grok-build", "grok-4.6"]]) {
    const { cfg, families, model } = oneAccount(agent, name);
    let at = now;
    const accounts = createAgentAccounts({ now: () => at });
    const payments = createAccountPayments({ config: { get: () => cfg, onChange: () => {} }, accounts, now: () => at });
    const select = () => accountChoices({ automatic: agent, model }, { cfg, families, now: at, account: accounts.view, problem: () => null });
    const email = "dev@example.org";
    const identity = agent === "codex" ? codexIdentity({ type: "chatgpt", email }, true)
      : agent === "grok-build" ? statusReading("cursor", JSON.stringify({ isAuthenticated: true, userInfo: { email } })).identity
      : claudeIdentity({ kind: "account", label: "Claude Max", account: { email, plan: "max" } });
    const quota = () => accounts.report(agent, { source: "usage", identity, windows: [room] });
    const off = () => accounts.report(agent, agent === "codex"
      ? { source: "account/rateLimits/read", credits: noCredits }
      : { source: "/usage", extra: extraOff });
    for (const time of [now, now + 61_000]) {
      at = time;
      quota();
      assert.equal(select()?.chosen, null, agent);
      assert.equal(select()?.rows[0].refresh, true);
      assert.equal(payments.view(agent).billing, null, "do not present an unverified connection as included");
      off();
      assert.equal(select()?.chosen?.upstream, agent);
      assert.equal(payments.view(agent).billing, "plan");
    }
  }
});

test("a working account stays selected until an opted-in return has new evidence of room", () => {
  const { read, advance, report, cfg } = setup();
  const request = { ...ask, previous: { upstream: "codex", at: now } };
  const chosen = () => accountChoices(request, read())?.chosen?.upstream;
  assert.equal(chosen(), "codex");
  cfg.sessions.fallbackOrder.goBack = "yes";
  assert.ok(validateConfig(cfg).errors.some((s) => s.includes("fallbackOrder")));
  cfg.sessions.fallbackOrder.goBack = true;
  assert.deepEqual(validateConfig(cfg).errors, []);
  advance(10);
  assert.equal(chosen(), "codex", "the old reading is not a reset");
  report("codex-work", undefined, [{ ...room, usedPercent: 100 }]);
  assert.equal(chosen(), "codex");
  report("codex-work");
  assert.equal(chosen(), "codex-work");
  cfg.sessions.fallbackOrder.goBack = false;
  assert.equal(chosen(), "codex");
});

// (fails before: yes — the owner's of 12-19, one Fallback order for every chat: a model picked cleared Automatic)
test("a model picked keeps the Fallback order, with no change to the settings hash; Automatic of before reads as on", () => {
  const original = { model: { name: model } };
  const on = applyPatch(original, { patch: { model: { fallbackOrder: true } } });
  assert.deepEqual(on.errors, []);
  assert.equal(on.layer.model.fallbackOrder, true);
  assert.equal(resolveSettings({ session: on.layer }).hash, resolveSettings({ session: original }).hash);
  assert.deepEqual(applyPatch(on.layer, { patch: { model: { name: "codex/gpt-6" } } }).layer.model, { name: "codex/gpt-6", fallbackOrder: true });
  const old = { model: { name: model, accountPriority: "codex" } };
  assert.equal(resolveSettings({ session: old }).effective.model.fallbackOrder, true);
  assert.equal(resolveSettings({ session: old }).hash, resolveSettings({ session: original }).hash);
  assert.equal(resolveSettings({ session: { model: { ...old.model, fallbackOrder: false } } }).effective.model.fallbackOrder, false, "one set alone since stays alone");
  assert.match(applyPatch(original, { patch: { model: { accountPriority: "codex" } } }).errors.join(" "), /retired.*fallbackOrder/);
});

test("continuation consent goes with the Fallback order and leaves the prompt hash alone", () => {
  const original = { model: { name: model } };
  const choice = { fallbackOrder: true, accountRecovery: true };
  const picked = applyPatch(original, { patch: { model: choice } });
  assert.deepEqual(picked.errors, []);
  assert.deepEqual(picked.layer.model, { name: model, ...choice });
  assert.equal(resolveSettings({ session: picked.layer }).hash, resolveSettings({ session: original }).hash);
  assert.deepEqual(applyPatch(picked.layer, { patch: original }).layer, picked.layer);
  assert.deepEqual(applyPatch(picked.layer, { unset: ["model.fallbackOrder"] }).layer, original);
  assert.deepEqual(applyPatch(picked.layer, { patch: { model: { fallbackOrder: false } } }).layer.model, { name: model, fallbackOrder: false });
});

test("the automatic account reservation belongs to this prompt and cannot survive a changed decision", async () => {
  for (const reason of ["revoked", "stopped", "different login", "changed settings", "expired", "replaced grant"]) {
    const { read, payments, grant, id, advance, report } = paidSetup();
    const ctl = new AbortController();
    let current = true;
    assert.ok(payments.approve(id, grant));
    const prepare = createAccountRoutes({ read, payments, fresh: async () => {}, refresh: async () => {} });
    const { route, error } = await prepare({ ...ask, signal: ctl.signal, current: () => current, wire: model });
    assert.ok(route, error || reason);
    assert.equal(route.upstream, id);
    assert.equal(route.begin(id, model), null);
    assert.equal(route.eligible(), null);
    assert.equal(payments.reserve(id, "metered"), null);
    assert.equal(route.workerModel(), "", "a paid start authorizes only the main turn");
    if (reason === "stopped") ctl.abort();
    if (reason === "expired") advance(50_000);
    if (reason === "different login") report(id, "new@example.org");
    if (reason === "changed settings") current = false;
    if (reason === "revoked" || reason === "replaced grant") payments.revoke(id);
    if (reason === "replaced grant") assert.ok(payments.approve(id, grant));
    assert.throws(() => route.beforePrompt(read().account(id)?.identity), { code: "ACCOUNT_CHANGED" }, reason);
    route.release();
    assert.equal(payments.view(id).busy, false);
  }
});

test("blocking paid use mid-turn stops follow-ups even if the block is then lifted", async () => {
  const { read, payments, grant, id, cfg, changed } = paidSetup();
  assert.ok(payments.approve(id, grant));
  const prepare = createAccountRoutes({ read, payments, fresh: async () => {}, refresh: async () => {} });
  const { route } = await prepare({ ...ask, current: () => true, wire: model });
  assert.ok(route);
  assert.equal(route.begin(id, model), null);
  const send = () => route.beforePrompt(read().account(id)?.identity);
  send();
  setOrder(cfg, { blockPaid: true });
  changed();
  assert.throws(send, { code: "ACCOUNT_CHANGED" });
  setOrder(cfg, { blockPaid: false });
  changed();
  assert.throws(send, { code: "ACCOUNT_CHANGED" });
  route.release();
  assert.equal(payments.view(id).busy, false);
  assert.equal(payments.view(id).until, null);
});

test("an inherited worker needs a confirmed plan on this host and a current reading", async () => {
  const { report, advance, payments, read, id, cfg } = paidSetup();
  report(id);
  const host = () => createAccountRoutes({ read, payments, fresh: async () => {}, refresh: async () => {} });
  const prepare = host();
  const { route } = await prepare({ ...ask, current: () => true, wire: model });
  assert.ok(route);
  assert.equal(route.workerModel(), "", "a preview cannot authorize a worker");
  assert.equal(route.begin(id, model), null);
  route.beforePrompt(read().account(id)?.identity);
  const choice = JSON.parse(JSON.stringify(route.receipt()));
  const work = "codex-work/gpt-6-astra";
  assert.equal(prepare.workerModel(choice), work);
  assert.equal(host().workerModel(choice), "", "a restart needs a new main turn");
  advance(61_000);
  assert.equal(prepare.workerModel(choice), "");
  report(id);
  assert.equal(prepare.workerModel(choice), work);
  setOrder(cfg, { order: ["codex"] });
  assert.equal(prepare.workerModel(choice), "", "the saved order no longer allows Work");
  setOrder(cfg, { order: [...order] });
  const other = join(tmpdir(), "other-profile");
  cfg.upstreams[1].acp.home = other;
  assert.equal(prepare.workerModel(choice), "", "the same account name cannot move to a new profile");
  delete cfg.upstreams[1].acp.home;
  cfg.upstreams[1].acp.env = { CODEX_HOME: other };
  assert.equal(prepare.workerModel(choice), "", "a profile specified through the launch environment also counts");
});

test("a follow-up in the same active turn never reroutes when a plan reading ages", async () => {
  const { report, advance, payments, read, id } = paidSetup();
  report(id);
  const prepare = createAccountRoutes({ read, payments, fresh: async () => {}, refresh: async () => {} });
  const { route } = await prepare({ ...ask, current: () => true, wire: model });
  assert.ok(route);
  assert.equal(route.begin(id, model), null);
  let copies = 0;
  route.allowTransfer(async () => { copies++; return null; });
  assert.equal(route.more, true);
  route.beforePrompt(read().account(id)?.identity);
  advance(61_000);
  route.beforePrompt(read().account(id)?.identity);
  assert.equal(await route.handOn({ data: { errorKind: "usageLimitExceeded" } }), false);
  assert.equal(copies, 0);
  assert.equal(route.upstream, id);
  report(id, "different@example.org");
  assert.throws(() => route.beforePrompt(read().account(id)?.identity), { code: "ACCOUNT_CHANGED" });
});

test("a return to the primary checks its stale plan once, only when the person opted in", async () => {
  for (const enabled of [false, true]) {
    const { read, advance, report, cfg } = setup();
    cfg.sessions.fallbackOrder.goBack = enabled;
    const request = { ...ask, previous: { upstream: "codex", at: now } };
    report("codex-work", undefined, [{ ...room, usedPercent: 100 }]);
    advance(61_000);
    report("codex");
    const checks = [];
    const result = await selectAccount(request, read, async (id) => {
      checks.push(id);
      report(id);
    });
    assert.deepEqual(checks, enabled ? ["codex-work"] : []);
    assert.equal(result?.chosen?.upstream, enabled ? "codex-work" : "codex");
  }
});

test("a slow launch refreshes only the selected plan, and cannot send after a login change", async () => {
  for (const changed of [false, true]) {
    const { report, advance, payments, read, id } = paidSetup();
    report(id);
    const checks = [];
    const prepare = createAccountRoutes({
      read, payments, fresh: async () => {},
      refresh: async (up) => {
        checks.push(up);
        report(up, changed ? "different@example.org" : undefined);
      },
    });
    const { route } = await prepare({ ...ask, current: () => true, wire: model });
    assert.ok(route);
    assert.equal(route.begin(id, model), null);
    await route.refreshAccount();
    assert.deepEqual(checks, []);
    advance(61_000);
    await route.refreshAccount();
    assert.deepEqual(checks, [id]);
    const send = () => route.beforePrompt(read().account(id)?.identity);
    if (changed) assert.throws(send, { code: "ACCOUNT_CHANGED" });
    else {
      send();
      advance(61_000);
      await route.refreshAccount();
      assert.deepEqual(checks, [id]);
    }
  }
});

test("a different account must receive the history before the first automatic prompt", async () => {
  const { report, payments, read, id } = paidSetup();
  report(id);
  const prepare = createAccountRoutes({ read, payments, fresh: async () => {}, refresh: async () => {} });
  const { route } = await prepare({ ...ask, from: "codex", current: () => true, wire: model });
  assert.ok(route);
  assert.notEqual(id, "codex");
  assert.equal(route.begin(id, model), null);
  await route.refreshAccount();
  await assert.rejects(route.refreshAccount(false), /history/);
  await route.refreshAccount(true);
  route.beforePrompt(read().account(id)?.identity);
  await route.refreshAccount(false);
  route.release();
});

test("the last recovery check distinguishes missing history, a changed file and Stop", async () => {
  for (const reason of ["missing", "changed", "stopped"]) {
    const { report, payments, read, id } = paidSetup();
    report(id);
    const stop = new AbortController();
    const prepare = createAccountRoutes({ read, payments, fresh: async () => {}, refresh: async () => {} });
    let checks = 0;
    const { route } = await prepare({
      ...ask, current: () => true, wire: model, signal: stop.signal,
      verify: async () => {
        checks++;
        if (reason === "stopped") stop.abort();
        return "The file changed.";
      },
    });
    assert.ok(route);
    assert.equal(route.begin(id, model), null);
    await route.refreshAccount();
    assert.equal(checks, 0);
    if (reason === "stopped") {
      await route.refreshAccount(true);
      assert.throws(() => route.beforePrompt(read().account(id)?.identity), /Stopped before sending/);
    } else {
      await assert.rejects(route.refreshAccount(reason !== "missing"), reason === "missing" ? /history/ : /file changed/);
    }
    assert.equal(checks, reason === "missing" ? 0 : 1);
    route.release();
  }
});

test("Stop while preparing an account handoff cancels the change before the backup starts", async () => {
  const { report, payments, read, id } = paidSetup();
  report(id);
  const stop = new AbortController();
  const prepare = createAccountRoutes({ read, payments, fresh: async () => {}, refresh: async () => {} });
  const { route } = await prepare({ ...ask, current: () => true, wire: model, signal: stop.signal });
  assert.ok(route);
  assert.equal(route.begin(id, model), null);
  route.beforePrompt(read().account(id)?.identity);
  let copying = "";
  route.allowTransfer(async (upstream) => {
    copying = upstream;
    stop.abort();
    return { body: {}, composition: {}, handover: null, line: null };
  });
  assert.equal(await route.handOn({ data: { errorKind: "usageLimitExceeded" } }), false);
  assert.equal(copying, "codex");
  assert.equal(route.upstream, id);
  assert.equal(route.transfer, null);
});

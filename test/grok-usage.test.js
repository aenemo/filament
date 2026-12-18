// @ts-check
// HarnessV3-ACP AC3-6: Grok Build's plan's usage, which it says nothing of over ACP, as grok's own `grok usage --json`
// reports it from 2.0 (adapters/agents/grok-usage.js): its one window by its period, its pay-as-you-go spend as extra
// usage, an account it reports no plan's usage for by its status (core/agent-limits.js `grokUsage`); the plan's name
// laid on whoever its `whoami` says is signed in (services/agent-accounts.js); the report run against the fake grok
// 2.0 — its answer with the account's variables, nobody signed in, a team's limits, a background service too old —; and
// the whole path through the app: Check now, nobody signed in and a team's limits each taking the windows kept before
// with them, a report that names its spend alone, Check now once someone signed in, a grok before 2.0, an account with
// a folder of its own, a profile kept before Filament knew grok's report, and the plan read again at a turn's end.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { grokUsage } from "../src/core/agent-limits.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { GROK_USAGE_ARGS, createGrokUsage } from "../src/adapters/agents/grok-usage.js";
import { readProfile } from "../src/adapters/agents/acp/profile.js";
import { upstreamLogin } from "../src/adapters/agents/acp/detect.js";
import { createAgentAccounts } from "../src/services/agent-accounts.js";
import { checkWords, notYetWords } from "../src/ui/lib/accounts.js";
import { FIXTURES, copyFakeAcp, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const WEEK_MINS = 7 * 24 * 60;
const MONTH_MINS = 30 * 24 * 60;
const DAY = 86_400_000;

/** grok 2.0.15's answer, as it printed it signed in with a Cursor account on its Plus plan (12-10). */
const LIVE = { status: "ok", plan: "Plus", period: "weekly", usedPercent: 1.0576923076923077, resetsAt: "2026-12-15T20:58:51Z", payAsYouGo: { mode: "unlimited", usedCents: 0 }, partialFailure: null };
/** The window LIVE names, as Filament reads it. @type {import("../src/core/agent-limits.js").PlanWindow} */
const LIVE_WINDOW = { id: "weekly", kind: "weekly", label: "Weekly", windowMins: WEEK_MINS, usedPercent: 1.1, resetsAt: Date.parse("2026-12-15T20:58:51Z"), status: null };

const NONE = "Grok Build's own report found nobody signed in to read a plan's usage for.";
const TEAM = "Grok Build says your team manages its usage limits: it reports no plan's usage for this account.";
const OLDER = "Grok Build 2.0.0 or later reports its plan's usage: Update on its card brings it.";

/** The fake in `root` beside a program named `name`, as the catalogue knows the agent by it (an npm shim on Windows). @param {string} root @param {string} name */
const programNamed = (root, name) => {
  const dir = join(root, name);
  mkdirSync(dir);
  if (process.platform === "win32") {
    copyFakeAcp(dir);
    writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
    return join(dir, `${name}.cmd`);
  }
  writeFileSync(join(dir, name), `#!/bin/sh\nexec "${NODE}" "${join(FIXTURES, "fake-acp-agent.mjs")}" "$@"\n`);
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};
/** The lines a log the fake keeps holds, each read as JSON. @param {string} file @returns {any[]} */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

describe("grok's own report, read (core/agent-limits.js grokUsage)", () => {
  // (fails before: yes — nothing read Grok Build's plan: grok's report was run nowhere, and Accounts & limits showed none)
  test("its live answer: its weekly window, its pay-as-you-go on without a cap, in US cents, and the plan's name", () => {
    assert.deepEqual(grokUsage(LIVE), { plan: "Plus", windows: [LIVE_WINDOW], extra: { enabled: true, spent: 0, limit: null, currency: "USD" } });
  });

  test("each pay-as-you-go mode its program names, a monthly plan, another period, and a read of its own that failed", () => {
    /** @param {any} p */
    const extraOf = (p) => /** @type {any} */ (grokUsage({ ...LIVE, payAsYouGo: p })).extra;
    assert.deepEqual(extraOf({ mode: "limited", usedCents: 1250, limitCents: 5000 }), { enabled: true, spent: 1250, limit: 5000, currency: "USD" });
    assert.deepEqual(extraOf({ mode: "noPersonalLimit", usedCents: 600 }), { enabled: true, spent: 600, limit: null, currency: "USD" });
    assert.deepEqual(extraOf({ mode: "disabled" }), { enabled: false, spent: null, limit: null, currency: "USD" });
    assert.equal(extraOf({ mode: "something-new" }), null, "a mode it doesn't know says nothing");
    assert.equal(extraOf(null), null);
    assert.deepEqual(/** @type {any} */ (grokUsage({ ...LIVE, period: "monthly" })).windows, [{ ...LIVE_WINDOW, id: "monthly", kind: "monthly", label: "Monthly", windowMins: MONTH_MINS }]);
    assert.deepEqual(/** @type {any} */ (grokUsage({ ...LIVE, period: "daily" })).windows, [{ ...LIVE_WINDOW, id: "daily", kind: "other", label: "Daily", windowMins: null }]);
    assert.deepEqual(grokUsage({ ...LIVE, usedPercent: null, resetsAt: null, payAsYouGo: null, partialFailure: "account usage summary left out a read that failed" }), { plan: "Plus", windows: [], extra: null });
    assert.deepEqual(/** @type {any} */ (grokUsage({ ...LIVE, usedPercent: 140 })).windows[0].usedPercent, 100, "kept to 100");
  });

  test("an account it reports no plan's usage for, by its status", () => {
    for (const status of ["managedByTeam", "apiKey", "modelEndpoint", "selfMetered", "noBillingData"]) assert.deepEqual(grokUsage({ status }), { none: status });
  });

  // (fails before: yes — any status but "ok" read as an account with no plan, its windows taken and the card saying so)
  test("a status it doesn't know, or none, says nothing of the plan", () => {
    for (const answer of [{ status: "somethingNew", plan: "Plus" }, { status: 3 }, {}, null]) assert.equal(grokUsage(answer), null, JSON.stringify(answer));
  });

  // (fails before: yes — Check now and an account with no window yet said Grok Build's windows come with its turns)
  test("the words Check now and an account with no window yet say for Grok Build: its own report", () => {
    const row = /** @type {any} */ ({ type: "acp", agent: "grok-build", home: null });
    assert.equal(checkWords(row), "Ask Grok Build who is signed in and how much of its plan is used now: its own report says it");
    assert.equal(notYetWords(row), "Grok Build reports its plan's usage after its turns: Check now reads it.");
  });

  // (fails before: yes — the catalogue named agy's report alone, and no reader of its words)
  test("the catalogue names grok's report from 2.0, and whose words it is in", () => {
    const grok = confirmedOf({ type: "acp", acp: { command: "grok" } });
    assert.deepEqual([grok.usageCommandFrom, grok.usageReads], ["2.0.0", "grok"]);
    const agy = confirmedOf({ type: "acp", acp: { command: "agy" } });
    assert.deepEqual([agy.usageCommandFrom, agy.usageReads], ["1.5.22", "agy"]);
  });
});

describe("a plan's name a usage report gives, in the accounts' store", () => {
  const who = /** @type {import("../src/core/agent-limits.js").Identity} */ ({ kind: "account", label: "Some One", plan: null, email: "someone@example.com", organization: null, detail: null, billing: "plan" });

  // (fails before: yes — a report's plan was dropped: the account showed the identity its whoami gave, with no plan)
  test("laid on whoever is signed in, kept through their identity's reports, gone with another login", () => {
    const accounts = createAgentAccounts();
    accounts.report("g", { source: "grok usage", windows: [LIVE_WINDOW], whole: true, plan: "Plus" });
    assert.equal(accounts.view("g")?.identity, null, "nobody named yet: the plan waits for them");
    accounts.report("g", { source: "grok whoami", identity: who });
    assert.deepEqual([accounts.view("g")?.identity?.plan, accounts.view("g")?.windows.length], ["Plus", 1]);
    accounts.report("g", { source: "grok whoami", identity: who });
    assert.deepEqual([accounts.view("g")?.identity?.plan, accounts.view("g")?.windows.length], ["Plus", 1], "the same login's word again keeps both");
    accounts.report("g", { source: "grok whoami", identity: { ...who, email: "other@example.com" } });
    assert.deepEqual([accounts.view("g")?.identity?.plan, accounts.view("g")?.windows.length], [null, 0], "another login's");
    accounts.report("g", { source: "grok usage", windows: [], whole: true, plan: null });
    accounts.report("g", { source: "grok usage", windows: [LIVE_WINDOW], whole: true, plan: "Pro" });
    accounts.report("g", { source: "grok whoami", identity: { ...who, email: "other@example.com", plan: "Ultra" } });
    assert.equal(accounts.view("g")?.identity?.plan, "Ultra", "an identity that names its plan keeps its own");
  });

  // (fails before: yes — why the login before had no windows (a team's limits) stayed on the next one's card)
  test("another login takes why there were no windows with it; one whose own word says why keeps that", () => {
    const accounts = createAgentAccounts();
    accounts.report("g", { source: "grok whoami", identity: who });
    accounts.report("g", { source: "grok usage", windows: [], whole: true, noWindows: TEAM, plan: null });
    assert.equal(accounts.view("g")?.noWindows, TEAM);
    accounts.report("g", { source: "grok whoami", identity: { ...who, email: "other@example.com" } });
    assert.equal(accounts.view("g")?.noWindows, null);
    accounts.report("g", { source: "_auth/status_update", identity: { ...who, kind: "api-key", email: null }, noWindows: "An API key has no plan windows" });
    assert.equal(accounts.view("g")?.noWindows, "An API key has no plan windows");
    // (fails before: yes — a key kept in its place, which nothing has tried, left the words on the card)
    accounts.unknown("g", { whoever: true });
    assert.deepEqual([accounts.view("g")?.identity, accounts.view("g")?.noWindows], [null, null]);
  });

  // (fails before: yes — the pay-as-you-go spend read before stayed on an account its report then had no plan's usage for)
  test("a whole reading that names no window takes the extra usage kept; one that names the window alone, or the spend alone, keeps the other", () => {
    const accounts = createAgentAccounts();
    const spend = { enabled: true, spent: 1250, limit: 5000, currency: "USD" };
    accounts.report("g", { source: "grok usage", windows: [LIVE_WINDOW], extra: spend, whole: true });
    accounts.report("g", { source: "grok usage", windows: [LIVE_WINDOW], extra: null, whole: true });
    assert.deepEqual(accounts.view("g")?.extra, spend, "the window alone");
    accounts.report("g", { source: "grok usage", windows: [], extra: { ...spend, spent: 1300 } });
    assert.deepEqual([accounts.view("g")?.windows.length, accounts.view("g")?.extra?.spent], [1, 1300], "the spend alone");
    accounts.report("g", { source: "grok usage", windows: [], whole: true, noWindows: TEAM });
    assert.deepEqual([accounts.view("g")?.windows, accounts.view("g")?.extra], [[], null]);
  });
});

describe("grok's own report, run (adapters/agents/grok-usage.js)", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-usage-"));
  const usageFile = join(root, "usage.json");
  const argv = join(root, "argv.jsonl");
  const envLog = join(root, "env.jsonl");
  const home = join(root, "work-home");
  /** @type {string} */
  let grok = "";
  const reader = createGrokUsage({ dir: join(root, "usage") });
  before(() => {
    grok = programNamed(root, "grok");
  });
  after(async () => {
    await removeDirs(root);
  });
  const env = () => ({ FAKE_ACP_GROK: "2", FAKE_ACP_GROK_USAGE: usageFile, FAKE_ACP_ARGV: argv, FAKE_ACP_ENVLOG: envLog, FAKE_ACP_ENVNAMES: "GROK_HOME", GROK_HOME: home });

  // (fails before: yes — grok-usage.js did not exist)
  test("its answer, run as `usage --json` with the account's variables: its folder among them", async () => {
    writeFileSync(usageFile, JSON.stringify(LIVE, null, 2) + "\n");
    assert.deepEqual(await reader.read({ command: grok, env: env() }), { signedIn: true, plan: "Plus", windows: [LIVE_WINDOW], extra: { enabled: true, spent: 0, limit: null, currency: "USD" } });
    assert.deepEqual(lines(argv).at(-1), [...GROK_USAGE_ARGS]);
    assert.deepEqual(lines(envLog).at(-1), { GROK_HOME: home }, "the account's own sign-in is what it reads");
  });

  test("nobody signed in, a team's limits, an account it has no plan for, a background service too old to report", async () => {
    writeFileSync(usageFile, "signed-out");
    assert.deepEqual(await reader.read({ command: grok, env: env() }), { signedIn: false });
    writeFileSync(usageFile, "team");
    assert.deepEqual(await reader.read({ command: grok, env: env() }), { signedIn: true, none: "managedByTeam" });
    writeFileSync(usageFile, JSON.stringify({ status: "apiKey" }));
    assert.deepEqual(await reader.read({ command: grok, env: env() }), { signedIn: true, none: "apiKey" });
    writeFileSync(usageFile, "old");
    await assert.rejects(reader.read({ command: grok, env: env() }), /^Error: grok usage failed \(exit code 1\): Grok's background service can't report usage yet$/);
    writeFileSync(usageFile, "Plan: Plus\n");
    await assert.rejects(reader.read({ command: grok, env: env() }), /^Error: grok usage's answer wasn't JSON$/);
    // (fails before: yes — it read as an account with no plan)
    writeFileSync(usageFile, JSON.stringify({ status: "somethingNew" }));
    await assert.rejects(reader.read({ command: grok, env: env() }), /^Error: grok usage's answer named no plan's usage \(somethingNew\)$/);
  });
});

describe("Grok Build's plan through the app (the fake grok 2.0, its own report)", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-grok-usage-app-"));
  const projDir = join(root, "project");
  const work = join(root, "work-account");
  const usageFile = join(root, "usage.json");
  const envLog = join(root, "grokwork.env.jsonl");
  /** grokswitch's sign-in as its `whoami` says it (FAKE_ACP_GROK_WHO), and its report. */
  const whoFile = join(root, "switch-who");
  const switchUsage = join(root, "switch-usage.json");
  /** What each upstream's program was run with, a line a start (FAKE_ACP_ARGV). */
  const argvOf = { grok: join(root, "grok.argv"), grokwork: join(root, "grokwork.argv"), grokold: join(root, "grokold.argv"), grokkept: join(root, "grokkept.argv"), grokswitch: join(root, "grokswitch.argv") };
  /** @type {any} */
  let shim;
  /** How many reports an upstream's program ran. @param {keyof typeof argvOf} id */
  const reports = (id) => lines(argvOf[id]).filter((a) => JSON.stringify(a) === JSON.stringify(GROK_USAGE_ARGS)).length;
  /** LIVE with its reset ahead of the clock, as a live one's is (a window past its reset reads as reset). */
  const ahead = () => JSON.stringify({ ...LIVE, resetsAt: new Date(Date.now() + 5 * DAY).toISOString().replace(/\.\d+Z$/, "Z") });
  before(async () => {
    mkdirSync(projDir);
    mkdirSync(work);
    writeFileSync(usageFile, ahead());
    writeFileSync(whoFile, "");
    writeFileSync(switchUsage, ahead());
    const grok = programNamed(root, "grok");
    /** @param {keyof typeof argvOf} id @param {Record<string, any>} [env] @param {Record<string, any>} [more] */
    const acp = (id, env = {}, more = {}) => ({ command: grok, args: [], env: { FAKE_ACP_GROK: "2", FAKE_ACP_GROK_USAGE: usageFile, FAKE_ACP_ARGV: argvOf[id], ...env }, cwdDefault: projDir, permissions: "allow-all", hints: false, ...more });
    // What grok 2.0.15 declared, kept by a Filament that knew no report of grok's.
    const kept = { ...readProfile({ agentInfo: { name: "grok", version: "2.0.15" } }, confirmedOf({ acp: { command: "grok" } })), usageCommand: null };
    shim = await startApp({
      // Its sign-in read as Filament reads it, by its `whoami`: the fake grok's.
      overrides: { signInOf: upstreamLogin },
      configure: (cfg, { dataDir }) => {
        writeFileSync(join(dataDir, "acp-profiles.json"), JSON.stringify({ version: 1, profiles: { grokkept: { ...kept, at: Date.now() } } }));
        cfg.upstreams = [
          { id: "grok", name: "Grok Build", type: "acp", acp: acp("grok") },
          { id: "grokwork", name: "Grok Build (Work)", type: "acp", acp: acp("grokwork", { FAKE_ACP_ENVLOG: envLog, FAKE_ACP_ENVNAMES: "GROK_HOME" }, { home: work, account: "Work" }) },
          { id: "grokold", name: "Grok Build (1.0.96)", type: "acp", acp: acp("grokold", { FAKE_ACP_GROK: "1" }) },
          { id: "grokkept", name: "Grok Build (kept)", type: "acp", acp: acp("grokkept") },
          { id: "grokswitch", name: "Grok Build (switch)", type: "acp", acp: acp("grokswitch", { FAKE_ACP_GROK_WHO: whoFile, FAKE_ACP_GROK_USAGE: switchUsage }) },
        ];
        cfg.routes = cfg.upstreams.map((/** @type {any} */ u) => ({ match: `${u.id}/*`, upstream: u.id, upstreamModel: "{1}", enabled: true }));
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
  });
  /** Check now on one upstream: the route's answer. @param {string} id @returns {Promise<any>} */
  const check = async (id) => (await shim.api(`/api/agent-accounts/${id}/check`, { method: "POST" })).json();
  /** @param {string} id @returns {Promise<any>} */
  const row = async (id) => (await (await shim.api("/api/agent-accounts")).json()).agents.find((/** @type {any} */ r) => r.upstream === id);

  // (fails before: yes — Grok Build's plan was read nowhere: Check now said nothing of it, and no window showed)
  test("Check now reads the plan's window and its pay-as-you-go from grok's own report, the plan's name on whoever whoami names; the same again says so", async () => {
    const r = await check("grok");
    assert.deepEqual(r.checked, { read: true, said: null });
    const a = r.agent.account;
    assert.deepEqual(a.windows.map((/** @type {any} */ w) => [w.id, w.label, w.usedPercent, w.state, w.windowMins]), [["weekly", "Weekly", 1.1, "ok", WEEK_MINS]]);
    assert.deepEqual(a.extra, { enabled: true, spent: 0, limit: null, currency: "USD" });
    assert.deepEqual([a.identity.label, a.identity.email, a.identity.plan], ["Some One", "someone@example.com", "Plus"]);
    assert.equal(reports("grok"), 1);
    assert.deepEqual((await check("grok")).checked, { read: true, said: "Checked just now: Grok Build's plan is as it was." });
  });

  test("nobody signed in, and a team's limits: said, each taking the windows read before with it, the card saying why in their place", async () => {
    try {
      writeFileSync(usageFile, "signed-out");
      let r = await check("grok");
      assert.deepEqual(r.checked, { read: false, said: NONE });
      assert.deepEqual([r.agent.account.windows, r.agent.account.noWindows], [[], NONE]);
      writeFileSync(usageFile, ahead());
      assert.equal((await check("grok")).agent.account.windows.length, 1, "read again once someone is");
      writeFileSync(usageFile, "team");
      r = await check("grok");
      assert.deepEqual(r.checked, { read: false, said: TEAM });
      assert.deepEqual([r.agent.account.windows, r.agent.account.noWindows, r.agent.account.identity.plan], [[], TEAM, null]);
    } finally {
      writeFileSync(usageFile, ahead());
    }
    // (fails before: yes — a reading kept why an earlier one had no window, which the card said once its windows went)
    const a = (await check("grok")).agent.account;
    assert.deepEqual([a.identity.plan, a.windows.length, a.noWindows], ["Plus", 1, null], "a reading takes the team's words with it");
  });

  // (fails before: yes — a report that named its spend and no window took the window read before with it; a team's
  // limits left the spend read before; and the spend read after them left the team's words on the card)
  test("a report that names its spend and no window keeps the window read before; a team's limits take the spend too, and the spend read after them their words", async () => {
    const spendOnly = JSON.stringify({ ...LIVE, usedPercent: null, resetsAt: null, payAsYouGo: { mode: "limited", usedCents: 1250, limitCents: 5000 }, partialFailure: "account usage summary left out a read that failed" });
    const spend = { enabled: true, spent: 1250, limit: 5000, currency: "USD" };
    try {
      assert.equal((await check("grok")).agent.account.windows.length, 1);
      writeFileSync(usageFile, spendOnly);
      let r = await check("grok");
      assert.deepEqual(r.checked, { read: true, said: null });
      assert.deepEqual([r.agent.account.windows.length, r.agent.account.extra], [1, spend]);
      writeFileSync(usageFile, "team");
      r = await check("grok");
      assert.deepEqual([r.agent.account.windows, r.agent.account.extra, r.agent.account.noWindows], [[], null, TEAM]);
      writeFileSync(usageFile, spendOnly);
      r = await check("grok");
      assert.deepEqual([r.agent.account.windows, r.agent.account.extra, r.agent.account.noWindows], [[], spend, null]);
    } finally {
      writeFileSync(usageFile, ahead());
    }
  });

  // (fails before: yes — Check now read the plan, then who is signed in: another login since the last reading took the
  // plan just read, theirs, away with the login before)
  test("Check now once another person signed in reads who it is first: the plan it reads is theirs", async () => {
    let a = (await check("grokswitch")).agent.account;
    assert.deepEqual([a.identity?.label, a.identity?.plan, a.windows.length], ["Some One", "Plus", 1]);
    writeFileSync(whoFile, "other@example.com");
    writeFileSync(switchUsage, JSON.stringify({ ...JSON.parse(ahead()), plan: "Pro", usedPercent: 40 }));
    const r = await check("grokswitch");
    assert.deepEqual(r.checked, { read: true, said: null });
    a = r.agent.account;
    assert.deepEqual([a.identity?.label, a.identity?.plan, a.windows.map((/** @type {any} */ w) => w.usedPercent)], ["Other Person", "Pro", [40]]);
  });

  test("a grok before 2.0 is not asked: its card says Update brings its report", async () => {
    const r = await check("grokold");
    assert.deepEqual(r.checked, { read: false, said: OLDER });
    assert.deepEqual([r.agent.account?.windows, r.agent.account?.noWindows], [[], OLDER]);
    assert.equal(reports("grokold"), 0);
  });

  // (fails before: yes — nothing read an added account's plan)
  test("an account with a folder of its own reports its own sign-in's plan: its GROK_HOME reaches the report", async () => {
    const r = await check("grokwork");
    assert.deepEqual(r.checked, { read: true, said: null });
    assert.equal(reports("grokwork"), 1);
    assert.ok(lines(envLog).some((e) => e.GROK_HOME === work), "the report ran with the account's folder");
  });

  // (fails before: yes — a profile kept before Filament knew grok's report kept saying it had none, until grok started again)
  test("a profile kept before Filament knew grok's report is read from the version it kept: Check now reads the plan before anything starts grok", async () => {
    const r = await check("grokkept");
    assert.deepEqual(r.checked, { read: true, said: null });
    // Check now asks for its models too, which starts it over ACP once the plan is read.
    assert.deepEqual(lines(argvOf.grokkept).filter((a) => a[0] !== "whoami")[0], [...GROK_USAGE_ARGS], "its report first: no session over ACP to learn what it kept");
  });

  test("a turn's end reads the plan again once it is due", async () => {
    const bridge = shim.app.acp;
    const [every, retry] = [bridge.usageEveryMs, bridge.usageRetryMs];
    bridge.usageEveryMs = 0;
    bridge.usageRetryMs = 0;
    try {
      const was = reports("grok");
      const res = await shim.post("/v1/messages", { model: "grok/grok-4.6", max_tokens: 100, system: `Working directory: ${projDir}`, messages: [{ role: "user", content: "say hello" }] }, { "x-session-id": "grok-usage-1" });
      assert.equal(res.status, 200, await res.text());
      await until(async () => reports("grok") > was || null, "the plan read again");
      await until(async () => (await row("grok")).account.windows.length === 1 || null, "its window, once read");
    } finally {
      // Read again at their usual pace: a report under way would join the next Check now.
      bridge.usageEveryMs = every;
      bridge.usageRetryMs = retry;
    }
  });
});

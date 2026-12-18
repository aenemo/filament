// @ts-check
// `filament agents account …` and `filament space …` (x81f): a coding agent's accounts added, switched, renamed and
// removed as Settings › Coding agents does, and the model a Space's agents and a routine run on as Settings › Space, a
// Space's settings and a routine's sheet set it, from the command line, through the routes those pages write with.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { EXIT } from "../src/cli/client.js";
import { setPressKey } from "../src/http/guards.js";
import { runCli } from "../src/cli/main.js";
import { runSpace } from "../src/cli/space-tools.js";
import { routineFields } from "../src/core/routines.js";
import { FAKE_ACP_AGENT, FIXTURES, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

describe("filament agents account and filament space, against a running Filament", () => {
  /** @type {string} */
  let root;
  /** @type {string} */
  let projDir;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-cli-space-"));
    projDir = join(root, "proj");
    for (const d of ["proj", "bin", "default-home"]) mkdirSync(join(root, d));
    // Claude's adapter, as the fake plays it, under the name detection knows it by.
    const exe = join(root, "bin", process.platform === "win32" ? "claude-agent-acp.exe" : "claude-agent-acp");
    if (process.platform === "win32") copyFileSync(NODE, exe);
    else symlinkSync(NODE, exe);
    up = await fakeUpstream(() => undefined);
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "codex", name: "Codex", type: "codex", enabled: true, acp: { command: NODE, args: [join(FIXTURES, "fake-codex-app-server.mjs")], cwdDefault: projDir } },
          { id: "claude-code", name: "Claude Code (agent via ACP)", type: "acp", acp: { command: exe, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_HOME_LOGIN: "1", CLAUDE_CONFIG_DIR: join(root, "default-home"), MY_SERVICE_TOKEN: "tok-default", MAX_THINKING_TOKENS: "32000" }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
        ];
        cfg.routes = [
          { match: "codex/*", upstream: "codex", upstreamModel: "{1}", enabled: true },
          { match: "claude-code/*", upstream: "claude-code", upstreamModel: "{1}", enabled: true },
          { match: "brain-model", upstream: "m", upstreamModel: "brain-model", enabled: true },
          { match: "other-model", upstream: "m", upstreamModel: "other-model", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  /** A command as an agent runs it: no terminal, stdin `input`. @param {string[]} argv @param {string} [input] */
  const run = async (argv, input = "") => {
    /** @type {{ out: string[], err: string[] }} */
    const said = { out: [], err: [] };
    const term = /** @type {any} */ ({ input: Readable.from(input ? [input] : []), output: new PassThrough(), tty: false });
    const code = await runCli(argv, { dataDir: shim.dataDir, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s) });
    return { code, ...said, text: [...said.out, ...said.err].join("\n") };
  };
  /** @param {string} id */
  const account = async (id) => /** @type {any} */ ((await (await shim.api("/api/agent-accounts")).json()).agents.find((/** @type {any} */ a) => a.upstream === id));

  test("chats workers previews one launch, respects desktop confirmation and cancels without sharing", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "brain-model", preset: "plain" } });
    const { id } = await made.json();
    const path = "/api/sessions/" + id + "/subagents";
    const ask = async () => {
      const r = await shim.api(path, { method: "POST", body: {
        workerChoices: true, worker: "reviewer", prompt: "Read the build file", model: "codex/gpt-6-astra", deliver: false,
      } });
      assert.equal(r.status, 202, await r.clone().text());
      return (await r.json()).choice.id;
    };
    const first = await ask();
    const second = await ask();
    const cmd = ["chats", "workers", id];
    const rows = await run([...cmd, "--json"]);
    assert.equal(rows.code, 0, rows.text);
    assert.deepEqual(JSON.parse(rows.text).map((/** @type {any} */ c) => c.id), [first, second]);
    assert.match((await run(cmd)).text, /Read the build file/);
    for (const args of [["--cancel"], [first, "--cancel", "--model", "brain-model"], [first, "--model"], [first, "--confirm", "bad"], ["..", "--cancel"]])
      assert.equal((await run([...cmd, ...args])).code, EXIT.usage);
    const pick = [...cmd, first, "--model", "brain-model", "--json"];
    const seen = await run(pick);
    assert.equal(seen.code, 0, seen.text);
    const { target } = JSON.parse(seen.text);
    assert.equal(target.model, "brain-model");
    assert.ok(target.version);
    const other = await run([...cmd, second, "--model", "brain-model", "--json"]);
    assert.notEqual(JSON.parse(other.text).target.version, target.version);
    const start = [...pick, "--confirm", target.version];
    setPressKey("test-worker");
    try {
      const held = await run(start);
      assert.equal(held.code, EXIT.needsPerson, held.text);
      assert.equal(JSON.parse(held.text).needsPerson, true);
      const cancelled = await run([...cmd, second, "--cancel", "--json"]);
      assert.equal(cancelled.code, 0, cancelled.text);
      assert.equal(JSON.parse(cancelled.text).choice.state, "cancelled");
    } finally {
      setPressKey("");
    }
    assert.deepEqual((await (await shim.api(path)).json()).subagents, []);
    const accepted = await run(start);
    assert.equal(accepted.code, 0, accepted.text);
    const { choice } = JSON.parse(accepted.text);
    assert.deepEqual([choice.state, choice.model, choice.upstream], ["started", "brain-model", "m"]);
    assert.ok(choice.agent);
    assert.notEqual((await run(start)).code, 0);
    assert.equal((await account("codex")).workerHistory, "blocked");
  });

  // (fails before: yes — every worker saved to the Default account and there was no way to choose)
  test("agents account workers: sharing is explicit, reversible and stays on the chosen Codex account", async () => {
    assert.equal((await account("codex")).workerHistory, "blocked");
    const change = ["agents", "account", "workers", "codex", "--account", "Default"];
    assert.equal((await run(change)).code, EXIT.usage);
    const bad = await shim.api("/api/agent-accounts/codex", { method: "PATCH", body: { shareWorkerHistory: "true" } });
    assert.equal(bad.status, 400);
    assert.equal((await account("codex")).workerHistory, "blocked");
    const yes = await run([...change, "share"]);
    assert.equal(yes.code, 0, yes.text);
    assert.equal((await account("codex")).workerHistory, "shared");
    const add = await run(["agents", "account", "add", "codex", "Workers"]);
    assert.equal(add.code, 0, add.text);
    assert.equal((await account("codex-workers")).workerHistory, "separate");
    const list = await run(["agents"]);
    assert.match(list.text, /Codex worker history.*Default.*shared.*Workers.*separate/i);
    const rows = JSON.parse((await run(["agents", "--json"])).text);
    const cx = rows.find((/** @type {any} */ a) => a.id === "codex");
    assert.deepEqual(cx.accounts.map((/** @type {any} */ a) => [a.label, a.workerHistory]), [["Default", "shared"], ["Workers", "separate"]]);
    assert.equal((await run([...change, "block"])).code, 0);
    assert.match((await run(["agents"])).text, /Codex worker history.*Default.*blocked/i);
    assert.equal((await account("codex")).workerHistory, "blocked");
    assert.equal((await account("codex-workers")).workerHistory, "separate");
    assert.equal((await run(["agents", "account", "workers", "claude-code", "share"])).code, EXIT.usage);
  });

  test("private Codex setup is repeatable and routes new workers without a history decision", async () => {
    const cmd = ["agents", "account", "workers", "codex", "private", "--account", "Default"];
    const made = await run(cmd);
    assert.equal(made.code, 0, made.text);
    const list = async () => (await (await shim.api("/api/agent-accounts")).json()).agents;
    const profiles = async () => (await list()).filter((/** @type {any} */ r) => r.workerFor === "codex");
    const [profile] = await profiles();
    assert.ok(profile?.added && profile.workerHistory === "separate");
    assert.match(made.text, /sign-in codex/);
    assert.equal((await run(cmd)).code, 0);
    assert.deepEqual((await profiles()).map((/** @type {any} */ r) => r.upstream), [profile.upstream]);
    assert.equal((await account("codex")).workerHistory, "blocked");
    const check = await shim.api("/api/agent-accounts/" + profile.upstream + "/check", { method: "POST" });
    assert.equal(check.status, 200, await check.clone().text());
    const chat = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "brain-model", preset: "plain" } });
    const { id } = await chat.json();
    const path = "/api/sessions/" + id + "/subagents";
    const ask = () => shim.api(path, { method: "POST", body: {
      workerChoices: true, worker: "reviewer", prompt: "Read the build file", model: "codex/gpt-6-astra", deliver: false,
    } });
    const first = await ask();
    assert.equal(first.status, 200, await first.clone().text());
    const sid = (await first.json()).subagent.id;
    const finished = async (/** @type {string} */ worker, /** @type {number} */ n, /** @type {string} */ expected) => {
      const sa = await until(async () => {
        const rows = (await (await shim.api(path)).json()).subagents;
        const row = rows.find((/** @type {any} */ r) => r.id === worker);
        return row && row.exchanges.length === n && row.status !== "running" ? row : null;
      }, "private worker result");
      assert.equal(sa.status, "done", sa.exchanges.at(-1).error);
      const req = await (await shim.api("/api/requests/" + sa.exchanges.at(-1).runId)).json();
      assert.equal((req.request || req).upstream, expected);
    };
    await finished(sid, 1, profile.upstream);
    assert.equal((await run(["agents", "account", "workers", "codex", "share", "--account", "Default"])).code, 0);
    const again = await shim.api(path + "/" + sid + "/follow-up", { method: "POST", body: { prompt: "Check the same file again" } });
    assert.equal(again.status, 200, await again.clone().text());
    await finished(sid, 2, profile.upstream);
    const personal = (await (await ask()).json()).subagent.id;
    await finished(personal, 1, "codex");
    assert.equal((await run(cmd)).code, 0);
    assert.equal((await account("codex")).workerHistory, "blocked");
    const refused = await shim.api(path + "/" + personal + "/follow-up", { method: "POST", body: { prompt: "Check again" } });
    assert.equal(refused.status, 400, "personal history cannot be resumed through the linked worker account");
    assert.match(await refused.text(), /Shared Codex history/);
    assert.equal((await run(["agents", "account", "off", "codex", "--account", profile.label])).code, 0);
    assert.equal((await ask()).status, 202, "an unavailable profile does not fall back to personal history");
    assert.equal((await run(cmd)).code !== 0, true, "setup does not re-enable a disabled profile");
  });

  // (fails before: yes — an account beside an agent's Default was Settings › Coding agents' alone)
  test("agents account: one added beside the Default, turned off and on, renamed, and removed with its folder; the Default stays", async () => {
    assert.equal((await run(["agents", "account", "add", "claude-code"])).code, EXIT.usage, "name the account");
    const add = await run(["agents", "account", "add", "claude-code", "Work"]);
    assert.equal(add.code, EXIT.ok, add.text);
    assert.equal(add.out[0], "Added Claude Code · Work, not signed in yet: filament agents sign-in claude-code --account Work signs it in.");
    const folder = (await account("claude-code-work"))?.home;
    assert.ok(folder && existsSync(folder), "its own folder");
    // (fails before: yes — the second read of x89: a key set by hand in the Default's environment, under a name no
    // sign-in way reports, went with the copy, which then ran as the Default)
    const env = (/** @type {any} */ (shim.app).config.upstreams.find((/** @type {any} */ u) => u.id === "claude-code-work")).acp.env;
    assert.deepEqual(["MY_SERVICE_TOKEN" in env, env.FAKE_ACP_CLAUDE], [false, "1"], JSON.stringify(Object.keys(env)));
    // (fails before: yes — the second read of x90: every name holding "token" went, a setting among them)
    assert.equal(env.MAX_THINKING_TOKENS, "32000", "a setting named for tokens goes with the copy");
    const off = await run(["agents", "account", "off", "claude-code", "--account", "Work"]);
    assert.equal(off.code, EXIT.ok, off.text);
    assert.match(off.out[0], /^Claude Code · Work is off: Filament runs nothing on it/);
    assert.equal((await account("claude-code-work")).off, true);
    assert.equal((await run(["agents", "account", "on", "claude-code", "--account", "Work"])).code, EXIT.ok);
    assert.equal((await account("claude-code-work")).off, false);
    assert.equal((await run(["agents", "account", "on", "claude-code"])).code, EXIT.usage, "two accounts: --account names one");
    const renamed = await run(["agents", "account", "rename", "claude-code", "--account", "Work", "Side", "jobs"]);
    assert.equal(renamed.code, EXIT.ok, renamed.text);
    assert.equal(renamed.out[0], "Claude Code · Work is named Side jobs now.");
    assert.equal((await account("claude-code-work")).label, "Side jobs");
    assert.equal((await run(["agents", "account", "remove", "claude-code", "--account", "Side jobs"])).code, EXIT.needsPerson, "a removal asks first");
    const fixed = await run(["agents", "account", "remove", "claude-code", "--account", "Default", "--yes"]);
    assert.notEqual(fixed.code, EXIT.ok);
    assert.match(fixed.text, /is the agent's Default account: turn the agent off instead/);
    const gone = await run(["agents", "account", "remove", "claude-code", "--account", "Side jobs", "--yes"]);
    assert.equal(gone.code, EXIT.ok, gone.text);
    assert.match(gone.out[0], /^Removed Claude Code · Side jobs, and its folder /);
    assert.equal(await account("claude-code-work"), undefined);
    assert.ok(!existsSync(folder), "its folder went with it");

    // (fails before: yes — the second read of x81f) One name picks one account: Default and a second account's name
    // are refused, an account's id names it before another's label, and --account typed bare is refused.
    assert.equal((await run(["agents", "account", "add", "claude-code", "Work"])).code, EXIT.ok);
    const twice = await run(["agents", "account", "add", "claude-code", "work"]);
    // (fails before: yes — the second read of x90: a name refused came back as busy, exit 5, "(HTTP 409)")
    assert.equal(twice.code, EXIT.usage, twice.text);
    assert.match(twice.text, /already has an account named Work$/m);
    assert.match((await run(["agents", "account", "add", "claude-code", "default"])).text, /Default is Claude Code's own account: name this one another way/);
    assert.equal((await run(["agents", "account", "add", "claude-code", "claude-code-work"])).code, EXIT.ok, "a name like another account's id");
    const exact = await run(["agents", "account", "off", "claude-code", "--account", "claude-code-work"]);
    assert.equal(exact.code, EXIT.ok, exact.text);
    assert.deepEqual([(await account("claude-code-work")).off, (await account("claude-code-claude-code-work")).off], [true, false], "the id names its own account");
    assert.equal((await run(["agents", "account", "on", "claude-code", "--account", "claude-code-claude-code-work"])).out[0], "Claude Code · claude-code-work is on already.");
    const renamed2 = await run(["agents", "account", "rename", "claude-code", "--account", "claude-code-claude-code-work", "Work"]);
    assert.notEqual(renamed2.code, EXIT.ok);
    assert.match(renamed2.text, /already has an account named Work/);
    const bare = await run(["agents", "account", "off", "claude-code", "--account"]);
    assert.equal(bare.code, EXIT.usage);
    assert.match(bare.text, /--account takes an account's name or id/);
    // (fails before: yes — the second read of x89: sign-out, sign-in and check read a bare --account as none given,
    // and took the agent's only account on, or every one)
    for (const verb of ["sign-out", "sign-in", "check"]) {
      const said = await run(["agents", verb, "claude-code", "--account"]);
      assert.deepEqual([said.code, /--account takes an account's name or id/.test(said.text)], [EXIT.usage, true], `${verb}: ${said.text}`);
    }
    // (fails before: yes — the second read of x89: an account added from one named Home skipped that one's own name)
    assert.equal((await run(["agents", "account", "rename", "claude-code", "--account", "claude-code-claude-code-work", "Home"])).code, EXIT.ok);
    const fromHome = await shim.api("/api/agent-accounts", { method: "POST", body: JSON.stringify({ from: "claude-code-claude-code-work", name: "home" }), headers: { "content-type": "application/json" } });
    assert.deepEqual([fromHome.status, (/** @type {any} */ (await fromHome.json())).error], [409, "Claude Code already has an account named Home"]);
    assert.equal((await run(["agents", "account", "rename", "claude-code", "--account", "Home", "home"])).code, EXIT.ok, "a rename keeps its own name in another case");
    assert.equal((await account("claude-code")).off, false, "the Default stays on");
    // An agent turned off takes no account: the page offers none, and the copy would turn it partly on. The server says
    // so, on the command line as on the route.
    assert.equal((await run(["agents", "off", "claude-code"])).code, EXIT.ok);
    const offAdd = await run(["agents", "account", "add", "claude-code", "Later"]);
    assert.equal(offAdd.code, EXIT.usage, offAdd.text);
    assert.match(offAdd.text, /Claude Code is off: filament agents connect claude-code first/);
    const route = await shim.api("/api/agent-accounts", { method: "POST", body: JSON.stringify({ from: "claude-code", name: "Later" }), headers: { "content-type": "application/json" } });
    assert.deepEqual([route.status, (/** @type {any} */ (await route.json())).error], [409, "Claude Code is off: Connect turns it on, then add an account"]);
  });

  // (fails before: yes — Settings › Space, a Space's settings and a routine's model were their pages' alone)
  test("space: every Space's model and effort set, one Space's read, a routine listed and its model picked, then its Space's again", async () => {
    /** @type {any} */
    const made = await (await shim.api("/api/sessions", { method: "POST", body: JSON.stringify({ cwd: projDir, model: "brain-model" }), headers: { "content-type": "application/json" } })).json();
    const app = /** @type {any} */ (shim.app);
    const project = String(app.memory.archive?.getChain(String(made.id))?.project_id || "");
    assert.ok(project, "the chat is of a project");
    assert.equal((await run(["space", "routines", "--project", project])).code, EXIT.usage, "no Space is made yet");
    app.spaces.make(project);
    const f = routineFields({ title: "Brief", when: "daily 08:00", text: "Read the news." }, { create: true });
    assert.ok(f.ok, JSON.stringify(f));
    const id = app.spaces.routinePropose(project, f.fields, { chain: String(made.id), byName: "Lead", model: "brain-model", nameOf: () => "Lead" }).id;

    assert.match((await run(["space"])).out[0], /^Every Space \(Settings › Space\): none of its own\n/);
    // A model and its effort in one write.
    const model = await run(["space", "set", "model", "brain-model", "--effort", "high"]);
    assert.equal(model.code, EXIT.ok, model.text);
    assert.equal(model.out[0], "Every Space: model brain-model, effort high.");
    const huge = await run(["space", "set", "effort", "huge"]);
    assert.notEqual(huge.code, EXIT.ok);
    assert.match(huge.text, /effort is one of low, medium, high, xhigh, max/);
    assert.equal((await run(["space", "set", "asks", "chat", "--effort", "low"])).code, EXIT.usage, "--effort goes with a model");
    assert.equal((await run(["space", "set", "colour", "red"])).code, EXIT.usage);
    assert.equal((await run(["space", "set", "asks"])).code, EXIT.usage, "a value, or --unset");
    assert.equal((await run(["space", "bogus"])).code, EXIT.usage);
    assert.equal((await run(["space", "set", "asks", "chat"])).code, EXIT.ok);
    // (fails before: yes — the second read of x81f: an empty --project changed every Space's settings)
    const empty = await run(["space", "set", "model", "other-model", "--project", ""]);
    assert.equal(empty.code, EXIT.usage);
    assert.equal((/** @type {any} */ (await (await shim.api("/api/spaces/settings")).json())).settings.model, "brain-model", "every Space's stays");
    const one = await run(["space", "settings", "--project", project]);
    assert.equal(one.code, EXIT.ok, one.text);
    assert.match(one.out[0], /: none of its own\n {2}its agents run on: brain-model at high effort \(Settings › Space's\)\n {2}an app's ask: chat$/);
    // One Space's own, over every Space's.
    const own = await run(["space", "set", "model", "other-model", "--project", project]);
    assert.equal(own.code, EXIT.ok, own.text);
    assert.match(own.out[0], /^The Space of [^:]+: model other-model\.$/);
    assert.match((await run(["space", "settings", "--project", project])).out[0], /\n {2}its agents run on: other-model \(this Space's own\)\n/);
    assert.match((await run(["space"])).out[0], new RegExp(`\\nSpaces with settings of their own:\\nPROJECT +NAME +SETTINGS\\n${project} +[^\\n]* +model other-model\\n`));

    const list = await run(["space", "routines", "--project", project]);
    assert.equal(list.code, EXIT.ok, list.text);
    assert.match(list.out[0], new RegExp(`\\n${id} +Brief +proposed +[^\\n]+ +other-model$`));
    const picked = await run(["space", "routine", id, "model", "brain-model", "--effort", "low", "--project", project]);
    assert.equal(picked.code, EXIT.ok, picked.text);
    assert.equal(picked.out[0], "Brief runs on brain-model at low effort (the person's choice for it).");
    assert.match((await run(["space", "routine", id, "--project", project])).out[0], /\n {2}runs on: brain-model at low effort \(the person's choice for it\)$/);
    assert.equal((await run(["space", "routine", id, "model", "--unset", "--effort", "low", "--project", project])).code, EXIT.usage, "the Space's model runs at the Space's effort");
    const back = await run(["space", "routine", id, "model", "--unset", "--project", project]);
    assert.equal(back.code, EXIT.ok, back.text);
    assert.equal(back.out[0], "Brief runs on other-model (this Space's).");
    assert.equal((await run(["space", "routine", "nope", "--project", project])).code, EXIT.usage);
    // Its last run, as its row says it: a problem its run reported (the harness article audit of 12-10) too.
    // (fails before: yes — the command said no run of it)
    app.spaces.routineOn(project, id);
    const ran = Date.now();
    app.spaces.routineStarted(project, id, { at: ran, chain: "run1", by: "you" });
    app.spaces.routineProblem(project, { chain: "run1", text: "the feed answers 401" });
    app.spaces.routineEnded(project, id, { at: ran, chain: "run1", by: "you", state: "done", said: "Nothing read." });
    assert.match((await run(["space", "routine", id, "--project", project])).out[0], /\n {2}when: daily at 08:00\n {2}last: [^\n]+ \(Run now\) · needs you: the feed answers 401\n {2}runs on: /);
    assert.equal((await run(["space", "set", "asks", "--unset"])).code, EXIT.ok);
  });
});

test("space issues scopes the read and distinguishes missing, stale, reading and empty results", async () => {
  const calls = /** @type {string[]} */ ([]);
  let page = /** @type {any} */ ({});
  const client = { get: async (/** @type {string} */ path) => {
    calls.push(path);
    return path === "/memory/projects" ? { projects: [{ id: "p1" }, { id: "p2" }] } : page;
  } };
  const read = () => runSpace(client, { words: ["issues"], flags: { project: "p2" } });
  await assert.rejects(runSpace(client, { words: ["issues"], flags: {} }), /name the Space/);
  assert.deepEqual(calls, []);
  await assert.rejects(read(), /did not report/);
  assert.deepEqual(calls, ["/memory/projects", "/space/p2"]);
  page = { pulled: { tasks: [], counts: [] } };
  assert.deepEqual((await read()).lines, ["No pulled issues on this board."]);
  page.pulled.counts.push({ title: "Linear", reading: true }, { title: "GitHub", more: 3, error: "offline" });
  page.pulled.tasks.push({ title: "GitHub", keyWords: "#9", task: "Bug\n\x1b[31mreport", state: "", column: "doing", stale: true });
  const out = (await read()).lines.join("\n");
  assert.match(out, /#9.*Status unavailable.*doing.*last read failed.*Bug report/);
  assert.match(out, /Linear — reading/);
  assert.match(out, /GitHub — last read failed/);
  assert.match(out, /GitHub — 3 more off the board/);
});

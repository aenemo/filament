// @ts-check
// plug-twice: a plugin on both in Claude Code's own settings and in Filament runs once. Claude Code runs its hooks,
// offers its skills and starts its connectors itself, so a Claude chat's settings leave out what Filament would join
// of it a second time (app/agent-plugins.js), said on the turn's record; the same plugin on in Filament alone is
// Filament's to run, as before.
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudePluginsOn } from "../src/adapters/agents/acp/toolset.js";
import { agentOwnPlugins, ownPluginsOf, readsOwnPlugins, samePlugins, withoutPlugins } from "../src/app/agent-plugins.js";
import { FAKE_ACP_AGENT, startApp, copyFakeAcp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";

const HOOK = fileURLToPath(new URL("./fixtures/claude-hook.mjs", import.meta.url));
/** @type {string[]} */
const made = [];
after(() => removeDirs(...made));
/** @param {string} tag */
const fresh = (tag) => {
  const d = mkdtempSync(join(tmpdir(), `filament-agent-plugins-${tag}-`));
  made.push(d);
  return d;
};
/** @param {string} path @param {unknown} body */
const put = (path, body) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body, null, 2));
};
/** A Claude Code account's folder: its settings turning plugins on, and those it installed. @param {string} dir @param {Record<string, boolean>} enabled @param {string[]} installed */
const account = (dir, enabled, installed) => {
  put(join(dir, "settings.json"), { enabledPlugins: enabled });
  put(join(dir, "plugins", "installed_plugins.json"), { version: 2, plugins: Object.fromEntries(installed.map((id) => [id, [{ scope: "user", installPath: join(dir, "plugins", "cache", id), version: "1.0.0" }]])) });
  return dir;
};

describe("which plugins Claude Code has on (toolset.js claudePluginsOn)", () => {
  // (fails before: yes — Filament read no plugin Claude Code had on, and ran one on in both a second time)
  test("enabledPlugins across the person's, the folder's and the organization's settings, each over the one before, of those its account installed", () => {
    const home = join(tmpdir(), "acct");
    const cwd = join(tmpdir(), "work");
    const managed = "/managed.json";
    /** @type {Record<string, unknown>} */
    const files = {
      [join(home, "settings.json")]: { enabledPlugins: { "a@m": true, "b@m": true, "c@m": true, "gone@m": true } },
      [join(cwd, ".claude", "settings.json")]: { enabledPlugins: { "b@m": false, "d@m": true, bare: true } },
      [join(cwd, ".claude", "settings.local.json")]: { enabledPlugins: { "b@m": true, "e@m": "yes" } },
      [managed]: { enabledPlugins: { "c@m": false } },
      [join(home, "plugins", "installed_plugins.json")]: { version: 2, plugins: { "a@m": [{}], "b@m": [{}], "c@m": [{}], "d@m": [{}], "e@m": [{}] } },
    };
    const read = (/** @type {string} */ f) => {
      if (!(f in files)) throw new Error("ENOENT");
      return JSON.stringify(files[f]);
    };
    const on = (/** @type {any} */ o = {}) => claudePluginsOn({ cwd, env: { CLAUDE_CONFIG_DIR: home }, read, platform: "linux", ...o });
    // managed.json stands in for the organization's file by its own path: read through `read` as Claude's own is.
    const managedAt = (/** @type {string} */ f) => (f === "/etc/claude-code/managed-settings.json" ? read(managed) : read(f));
    assert.deepEqual(on({ read: managedAt }), { on: ["a@m", "b@m", "d@m"], hooks: true }, "b turned off by the project, on again by the local file; c off by the organization; gone not installed; no id or no boolean, nothing");
    assert.deepEqual(on({ read: managedAt, user: false }).on, ["b@m", "d@m"], "a session opened without the person's settings reads none of theirs");
    assert.deepEqual(on({ read: managedAt, cwd: null }).on, ["a@m", "b@m"], "no folder: the person's and the organization's");
    assert.deepEqual(claudePluginsOn({ cwd, env: { CLAUDE_CONFIG_DIR: home }, read: (f) => (f.endsWith("installed_plugins.json") ? "not json" : read(f)), platform: "linux" }).on, [], "installed unread: none");
    assert.deepEqual(claudePluginsOn({ env: { CLAUDE_CONFIG_DIR: home }, read: () => "{", platform: "linux" }), { on: [], hooks: true }, "nothing readable: none");
  });

  // (fails before: yes — a plugin's hooks were left to a Claude that runs no plugin's hooks, and ran nowhere)
  test("its plugins' hooks it runs unless a file it reads turns every hook off, or the organization's allows only its own", () => {
    const home = join(tmpdir(), "acct");
    const cwd = join(tmpdir(), "work");
    const managed = "/etc/claude-code/managed-settings.json";
    const installed = { [join(home, "plugins", "installed_plugins.json")]: { plugins: { "a@m": [{}] } } };
    /** @param {Record<string, unknown>} files */
    const hooksOf = (files, user = true) =>
      claudePluginsOn({
        cwd,
        env: { CLAUDE_CONFIG_DIR: home },
        user,
        platform: "linux",
        read: (f) => {
          const all = /** @type {Record<string, unknown>} */ ({ [join(home, "settings.json")]: { enabledPlugins: { "a@m": true } }, ...installed, ...files });
          if (!(f in all)) throw new Error("ENOENT");
          return JSON.stringify(all[f]);
        },
      });
    assert.deepEqual(hooksOf({}), { on: ["a@m"], hooks: true });
    assert.equal(hooksOf({ [join(cwd, ".claude", "settings.local.json")]: { disableAllHooks: true } }).hooks, false, "the folder's local file");
    assert.equal(hooksOf({ [join(home, "settings.json")]: { enabledPlugins: { "a@m": true }, disableAllHooks: true } }).hooks, false, "the person's own");
    assert.equal(hooksOf({ [join(home, "settings.json")]: { disableAllHooks: true } }, false).hooks, true, "the person's own, unread where the session opens without them");
    assert.equal(hooksOf({ [managed]: { allowManagedHooksOnly: true } }).hooks, false, "the organization's: its own hooks alone");
    assert.equal(hooksOf({ [join(cwd, ".claude", "settings.json")]: { allowManagedHooksOnly: true } }).hooks, true, "allowManagedHooksOnly anywhere else is no policy");
  });

  test("an agent's own plugins: Claude Code's read where its process reads them, its account's folder; another agent's none", () => {
    const acct = account(fresh("acct"), { "x@m": true }, ["x@m"]);
    const claude = { id: "cc", type: "acp", acp: { command: "claude-agent-acp", env: { CLAUDE_CONFIG_DIR: acct } } };
    assert.deepEqual(agentOwnPlugins(claude, { cwd: fresh("work") }), { ids: ["x@m"], hooks: true });
    assert.equal(readsOwnPlugins(claude), true);
    const none = { ids: [], hooks: true };
    assert.deepEqual(agentOwnPlugins({ id: "codex", type: "codex" }, {}), none);
    assert.deepEqual(agentOwnPlugins({ id: "g", type: "acp", acp: { command: "gemini", env: { CLAUDE_CONFIG_DIR: acct } } }, {}), none);
    assert.deepEqual(agentOwnPlugins(null), none);
  });

  test("what a chat kept of them is read back for its own agent alone, and whole", () => {
    assert.deepEqual(ownPluginsOf({ agent: "cc", ids: ["x@m"], hooks: false }, "cc"), { ids: ["x@m"], hooks: false });
    assert.equal(ownPluginsOf({ agent: "cc", ids: ["x@m"], hooks: false }, "other"), null, "another agent's");
    assert.equal(ownPluginsOf({ agent: "cc", ids: ["x@m"] }, "cc"), null, "half of it");
    assert.equal(ownPluginsOf(undefined, "cc"), null);
    assert.equal(samePlugins({ ids: ["a@m"], hooks: true }, { ids: ["a@m"], hooks: true }), true);
    assert.equal(samePlugins({ ids: ["a@m"], hooks: true }, { ids: ["a@m"], hooks: false }), false);
    assert.equal(samePlugins(null, { ids: [], hooks: true }), false);
  });
});

describe("a chat's settings without a plugin the agent runs itself (agent-plugins.js withoutPlugins)", () => {
  // (fails before: yes)
  test("its hooks, connectors and language servers by its id, its skills, commands and prompt line by its name, left out; another's kept; the document given untouched", () => {
    const doc = {
      plugins: { on: [{ id: "x@m", hooks: true }, { id: "y@m", hooks: true }], mcp: [{ name: "mine", command: "a" }, { name: "x-notes", command: "b", plugin: "x@m" }, { name: "y", command: "c", plugin: "y@m" }], notes: [] },
      hooks: [{ on: "prompt-submit", command: "mine" }, { on: "prompt-submit", command: "x", plugin: "x@m" }, { on: "pre-tool", command: "y", plugin: "y@m" }],
      lsp: { servers: [], plugins: [{ name: "x-ts", plugin: "x@m" }, { name: "y-py", plugin: "y@m" }] },
      skills: { yours: [], plugins: [{ plugin: "x", kind: "skill", path: "/x/SKILL.md" }, { plugin: "y", kind: "command", path: "/y/c.md" }], pluginsOn: [{ name: "x", title: "X", description: "", servers: ["x-notes"] }, { name: "y", title: "Y", description: "", servers: ["y"] }] },
      model: { name: "m" },
    };
    const copy = structuredClone(doc);
    const { doc: got, left } = withoutPlugins(doc, { ids: ["x@m", "z@m"], hooks: true });
    assert.deepEqual(left, ["x@m"], "one Filament has not on here is none of its to leave out");
    assert.deepEqual(got.plugins.mcp.map((/** @type {any} */ m) => m.name), ["mine", "y"]);
    assert.deepEqual(got.hooks.map((/** @type {any} */ h) => h.command), ["mine", "y"]);
    assert.deepEqual(got.lsp.plugins.map((/** @type {any} */ s) => s.name), ["y-py"]);
    assert.deepEqual(got.skills.plugins.map((/** @type {any} */ s) => s.plugin), ["y"]);
    assert.deepEqual(got.skills.pluginsOn.map((/** @type {any} */ p) => p.name), ["y"]);
    assert.deepEqual([got.plugins.on, got.model], [doc.plugins.on, doc.model], "the rest as it was");
    assert.deepEqual(doc, copy, "the document given is untouched");
    const none = withoutPlugins(doc, { ids: ["z@m"], hooks: true });
    assert.equal(none.doc, doc, "none of them on here: the document given");
    assert.deepEqual(Object.keys(withoutPlugins({ plugins: { on: [{ id: "x@m" }] } }, { ids: ["x@m"], hooks: true }).doc), ["plugins"], "no key it did not have");
    // An agent that runs no plugin's hooks: Filament runs them, the rest left to it as before.
    const hooksKept = withoutPlugins(doc, { ids: ["x@m"], hooks: false }).doc;
    assert.equal(hooksKept.hooks, doc.hooks);
    assert.deepEqual(hooksKept.plugins.mcp.map((/** @type {any} */ m) => m.name), ["mine", "y"]);
  });
});

/**
 * A program named as Claude Code's adapter is, so Filament takes it for Claude Code (catalogues.js `agentKey`), as
 * adds-nothing.test.js makes it. → its command. @param {string} dir
 */
function fakeClaude(dir) {
  const win = process.platform === "win32";
  if (win) {
    copyFakeAcp(dir);
    writeFileSync(join(dir, "claude-agent-acp.cmd"), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
  } else {
    writeFileSync(join(dir, "claude-agent-acp"), `#!/bin/sh\nexec "${process.execPath}" "${FAKE_ACP_AGENT}" "$@"\n`);
    chmodSync(join(dir, "claude-agent-acp"), 0o755);
  }
  return join(dir, win ? "claude-agent-acp.cmd" : "claude-agent-acp");
}

/** A local marketplace in a temporary profile. @param {import("node:test").TestContext} t */
function localMarket(t) {
  const home = fresh("home");
  const dir = join(home, ".claude", "plugins", "marketplaces", "acme");
  put(join(home, ".claude", "plugins", "known_marketplaces.json"), { acme: { source: { source: "github", repo: "acme/plugins" }, installLocation: dir } });
  const was = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME };
  process.env.USERPROFILE = home;
  process.env.HOME = home;
  /** @type {Awaited<ReturnType<typeof startApp>> | undefined} */
  let app;
  t.after(async () => {
    try {
      await app?.stop();
    } finally {
      for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  /** @param {Parameters<typeof startApp>[0]} options */
  async function start(options) {
    app = await startApp(options);
    return app;
  }
  return { dir, start };
}

// (fails before: #31 — a disabled launcher reached Codex and host-only connectors stalled startup)
test("Codex lists and calls just the healthy sibling and gets one warning per unavailable connector", async (t) => {
  const { dir, start } = localMarket(t);
  put(join(dir, ".claude-plugin", "marketplace.json"), { name: "acme", plugins: [{ name: "suite", source: "./suite" }] });
  put(join(dir, "suite", ".codex-plugin", "plugin.json"), { name: "suite", version: "1.0.0", mcpServers: {
    healthy: { command: process.execPath, args: ["${PLUGIN_ROOT}/helper.mjs"] },
    disabled: { command: "node", enabled: false },
    desktop: { command: process.execPath, env_vars: ["CODEX_APP_TOOLS_PIPE_PATH"] },
    absent: { command: "./bin/missing.cmd" },
  } });
  copyFileSync(join(dirname(HOOK), "mcp-server.mjs"), join(dir, "suite", "helper.mjs"));
  const work = fresh("codex-work");
  const seen = join(work, "seen.jsonl");
  const calls = join(work, "calls.jsonl");
  const shim = await start({
    configure: (cfg) => {
      cfg.upstreams = [{ id: "codex", name: "Codex", type: "codex", acp: { home: fresh("codex"), command: process.execPath, args: [join(dirname(HOOK), "fake-codex-app-server.mjs")],
        env: { FAKE_CODEX_SERVED: "1", FAKE_CODEX_SEEN: seen, FAKE_CODEX_CALLS: calls }, cwdDefault: work, permissions: "allow-all" } }];
      cfg.routes = [{ match: "codex/*", upstream: "codex", upstreamModel: "{1}", enabled: true }];
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [work], readerModel: "" };
    },
  });
  const installed = await shim.api("/api/plugins/install", { method: "POST", body: { from: "claude/acme", name: "suite" } });
  assert.equal(installed.status, 200, await installed.clone().text());
  const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: work, model: "codex/gpt-6-astra", preset: "plain", settings: { plugins: { on: [{ id: "suite@acme", hooks: false }] } } } });
  assert.equal(created.status, 200, await created.clone().text());
  const id = String((await created.json()).id);
  for (const n of [1, 2]) {
    const res = await shim.api(`/api/sessions/${id}/turns`, { method: "POST", body: { content: `~servercall suite-healthy echo {"text":"check${n}"}`, stream: false } });
    assert.equal(res.status, 200);
    await res.text();
    const log = await (await shim.api(`/api/runs/${res.headers.get("x-filament-request-id")}/events?limit=500`)).json();
    const warnings = log.events.filter((/** @type {any} */ e) => e.type === "agent-notice" && e.connector);
    assert.deepEqual(warnings.map((/** @type {any} */ e) => e.connector.server).sort(), n === 1 ? ["suite-absent", "suite-desktop"] : []);
  }
  const rows = readFileSync(seen, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const opened = rows.filter((x) => x.what === "served");
  const methods = readFileSync(calls, "utf8").trim().split("\n").map((l) => JSON.parse(l).method);
  assert.deepEqual(methods.filter((m) => ["thread/start", "thread/resume", "thread/fork"].includes(m)), ["thread/start"]);
  assert.equal(opened.length, 1);
  const suite = opened[0].servers.filter((/** @type {any} */ s) => s.name.startsWith("suite-"));
  assert.deepEqual(suite.map((/** @type {any} */ s) => s.name), ["suite-healthy"]);
  assert.equal(suite[0].problem, undefined);
  assert.ok(suite[0].tools.some((/** @type {any} */ tool) => tool.name === "echo"));
  const replies = rows.filter((x) => x.what === "served-answer");
  assert.deepEqual(replies.map((x) => x.sessionId), [opened[0].sessionId, opened[0].sessionId]);
  assert.deepEqual(replies.map((x) => x.text), ["echo: check1", "echo: check2"]);
});

describe("through Claude chats", () => {
  // (fails before: yes — its prompt-submit hook ran in Filament too, and its skills came through Filament's skill tool
  // beside Claude's own Skill)
  test("a plugin on in Claude Code's account runs nothing of Filament's in that chat, said on the record; on in Filament alone, Filament runs it", async (t) => {
    const { dir: market, start } = localMarket(t);
    put(join(market, ".claude-plugin", "marketplace.json"), { name: "acme", plugins: [{ name: "nudge", source: "./plugins/nudge" }] });
    const dir = join(market, "plugins", "nudge");
    put(join(dir, ".claude-plugin", "plugin.json"), { name: "nudge", version: "1.0.0", description: "Context on each message" });
    copyFileSync(HOOK, join(dir, "hook.mjs"));
    put(join(dir, ".mcp.json"), { mcpServers: {
      stopped: { command: "./private-folder/runner", args: ["private-argument"] },
      disabled: { command: "node", enabled: false },
    } });
    put(join(dir, "hooks", "hooks.json"), { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: 'node "${CLAUDE_PLUGIN_ROOT}/hook.mjs"' }] }] } });
    put(join(dir, "skills", "greet", "SKILL.md"), "---\nname: greet\ndescription: Greet the developer\n---\nSay hello from the plugin.");
    const work = fresh("work");
    const prompts = join(work, "prompts.jsonl");
    const command = fakeClaude(fresh("bin"));
    // Claude Code's own: one account with the plugin on, one with it on and every hook off, one with none.
    const own = account(fresh("own"), { "nudge@acme": true }, ["nudge@acme"]);
    const hooksOff = account(fresh("hooks-off"), { "nudge@acme": true }, ["nudge@acme"]);
    put(join(hooksOff, "settings.json"), { enabledPlugins: { "nudge@acme": true }, disableAllHooks: true });
    const bare = account(fresh("bare"), {}, []);
    const acp = (/** @type {string} */ folder) => ({ command, args: [], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_LOG: prompts, CLAUDE_CONFIG_DIR: folder }, cwdDefault: work, permissions: "allow-all", hints: false });
    const shim = await start({
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "co", name: "co", type: "acp", acp: acp(own) },
          { id: "ch", name: "ch", type: "acp", acp: acp(hooksOff) },
          { id: "cb", name: "cb", type: "acp", acp: acp(bare) },
        ];
        cfg.routes = ["co", "ch", "cb"].map((u) => ({ match: `${u}/*`, upstream: u, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [work], readerModel: "" };
      },
    });
    const ins = await shim.api("/api/plugins/install", { method: "POST", body: { from: "claude/acme", name: "nudge" } });
    assert.equal(ins.status, 200, await ins.clone().text());
    const plugin = (await ins.json()).plugin;
    const seen = join(plugin.data, "seen.jsonl");
    const hooksRun = () => (existsSync(seen) ? readFileSync(seen, "utf8").trim().split("\n").length : 0);
    /** A message to a chat; its run's id. @param {string} id */
    const say = async (id) => {
      const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "hello there", stream: false } });
      assert.equal(r.status, 200, await r.clone().text());
      await r.text();
      return String(r.headers.get("x-filament-request-id"));
    };
    /** A Claude chat with the plugin on in Filament, its hooks too; its first turn. @param {string} model */
    const chat = async (model) => {
      const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: work, model, preset: "plain", settings: { plugins: { on: [{ id: "nudge@acme", hooks: true }] } } } });
      assert.equal(created.status, 200, await created.clone().text());
      const id = String((await created.json()).id);
      return { id, run: await say(id) };
    };
    const sent = () => readFileSync(prompts, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    /** What Filament's skill tool offers a chat's agent, as its calls ask (server.js `skills`). @param {string} id @param {string} upstream */
    const offered = (id, upstream) => (shim.app.sessions.skillsOf(id, shim.app.config.upstreams.find((/** @type {any} */ u) => u.id === upstream))?.skills || []).map((/** @type {any} */ s) => s.name);
    /** What a run's record says of the plugins Filament left out (`changes` is copied from `priorChanges` as the turn resolves). @param {string} run */
    const leftSaid = async (run) => {
      const rec = await until(async () => {
        const x = await shim.record(run);
        return x?.acp ? x : null;
      }, `run ${run}'s record`);
      return [...new Set([...(rec.changes || []), ...(rec.priorChanges || [])].map(String))].filter((n) => n.startsWith("acp: plugins —"));
    };

    // On in Claude Code's own account too: Claude runs it; Filament's run of its hook is left out, and its skills.
    const { id: leftId, run: leftRun } = await chat("co/fake-a");
    const [left] = sent();
    assert.equal(hooksRun(), 0, "its hook did not run in Filament");
    assert.ok(!left.text.includes("[prompt-submit hook of the plugin nudge@acme]"), left.text);
    assert.ok(!left.text.includes("nudge"), `its line and its skills are not Filament's to offer: ${left.text}`);
    assert.deepEqual(await leftSaid(leftRun), ["acp: plugins — the plugin nudge@acme is on in Claude Code's own settings too, which runs its hooks, skills and connectors itself: Filament joins none of it in this chat"]);
    assert.ok(!offered(leftId, "co").includes("nudge:greet"), `Claude's own Skill offers it: ${offered(leftId, "co")}`);

    // Turned off in Claude's settings while its session is open: Claude holds what it read as the session opened, so the
    // chat goes by that until its session opens again — its print and its skill tool too.
    put(join(own, "settings.json"), { enabledPlugins: { "nudge@acme": false } });
    const heldRun = await say(leftId);
    assert.equal(hooksRun(), 0, "still Claude's to run: its session read it on");
    assert.equal((await leftSaid(heldRun)).length, 1);
    assert.ok(!offered(leftId, "co").includes("nudge:greet"), "the skill tool goes by the session too");

    // On in Claude Code's account with every hook off there: Claude offers its skills and starts its connectors, and
    // Filament runs its hook.
    const { id: hookedId, run: hookedRun } = await chat("ch/fake-a");
    assert.match(sent().at(-1).text, /\[prompt-submit hook of the plugin nudge@acme\]\nToday is the 27th\./);
    assert.equal(hooksRun(), 1, "Filament's run, once");
    assert.deepEqual(await leftSaid(hookedRun), ["acp: plugins — the plugin nudge@acme is on in Claude Code's own settings too, which offers its skills and starts its connectors itself but runs no plugin's hooks (its settings turn them off): Filament runs its hooks alone in this chat"]);
    assert.ok(!offered(hookedId, "ch").includes("nudge:greet"));

    // On in Filament alone: Filament runs its hook, and offers its skills by its own tool.
    const { id: ranId, run: ranRun } = await chat("cb/fake-a");
    const ran = sent().at(-1);
    // #31: warn once, only for a connector Filament itself was to start.
    const warnings = async (/** @type {string} */ run) => {
      const log = await (await shim.api(`/api/runs/${encodeURIComponent(run)}/events?limit=500`)).json();
      return log.events.filter((/** @type {any} */ e) => e.type === "agent-notice" && e.connector);
    };
    for (const run of [leftRun, heldRun, hookedRun]) assert.deepEqual(await warnings(run), []);
    const notices = await warnings(ranRun);
    assert.deepEqual(notices.map((/** @type {any} */ n) => n.connector), [{ server: "nudge-stopped", plugin: "nudge@acme" }]);
    assert.match(notices[0].description, /runner/);
    assert.doesNotMatch(JSON.stringify(notices), /private-folder|private-argument/);
    assert.match(ran.text, /\[prompt-submit hook of the plugin nudge@acme\]\nToday is the 27th\./, ran.text);
    assert.equal(hooksRun(), 2);
    assert.ok(offered(ranId, "cb").includes("nudge:greet"), String(offered(ranId, "cb")));
    assert.deepEqual(await leftSaid(ranRun), [], "nothing left out to say");
    assert.deepEqual(await warnings(await say(ranId)), []);
  });
});

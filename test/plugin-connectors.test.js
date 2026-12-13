// @ts-check
// A plugin's connectors in your Connectors (the Designer's of 10-26, approved by the owner): a place's list shows the MCP
// servers its plugins on bring, after yours, each marked with its plugin and shown as its plugin writes it; one waiting
// for a value says so, and one of yours that takes its name says which plugin's it keeps out. Test, sign-in, Always
// loaded and a switch work on its row as on an inherited one of yours, and a turn takes the place's picks for it
// (app/sessions/mcp-servers.js, app/plugins.js `serversAt`, `into`).
// (fails before: yes — a plugin's servers were in no list, could not be signed in to, and always loaded on demand)
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPlugins } from "../src/app/plugins.js";
import { createPluginPlaces } from "../src/app/plugin-places.js";
import { createMcpServers } from "../src/app/sessions/mcp-servers.js";
import { connectMcp, createMcpPool } from "../src/adapters/tools/mcp-client.js";
import { removeDirs } from "./helpers/wait.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));
/** @type {string[]} */
const made = [];
after(() => removeDirs(...made));
/** @param {string} tag */
const fresh = (tag) => {
  const d = mkdtempSync(join(tmpdir(), `filament-plugin-connectors-${tag}-`));
  made.push(d);
  return d;
};
/** @param {string} path @param {unknown} body */
const put = (path, body) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body, null, 2));
};

/**
 * A plugin, "fixture": a server started from its own folder, given a value it asks for (a token, required and secret),
 * and a remote one that signs in; with `skill`, a skill beside them, so it brings more than connectors.
 * @param {string} dir @param {{ skill?: boolean }} [o]
 */
function pluginAt(dir, { skill = false } = {}) {
  put(join(dir, ".claude-plugin", "plugin.json"), { name: "fixture", version: "1.0.0", description: "A plugin for tests", userConfig: { token: { type: "string", title: "Token", required: true, sensitive: true } } });
  copyFileSync(FIXTURE, join(dir, "server.mjs"));
  put(join(dir, ".mcp.json"), {
    mcpServers: {
      notes: { command: process.execPath, args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs", "--token", "${user_config.token}"] },
      remote: { type: "http", url: "https://mcp.example.test/mcp" },
    },
  });
  if (skill) put(join(dir, "skills", "triage", "SKILL.md"), "---\nname: triage\ndescription: Triage a bug report\n---\nRead it, then sort it.\n");
}

/**
 * Your defaults, a project "Work" and a chat in it, each layer written as its writer writes; the plugin installed, and
 * the list wired as server.js wires it. @param {{ skill?: boolean, write?: (dir: string) => void, space?: boolean, agentPath?: string, noFolder?: boolean }} [o]
 */
async function setup(o = {}) {
  /** @type {{ defaults: any, projects: Record<string, any>, chats: Record<string, any> }} */
  const st = { defaults: {}, projects: { p1: {} }, chats: { c1: {} } };
  if (o.space) st.projects.w1 = {};
  /** @param {any} layer @param {any} change */
  const apply = (layer, change) => {
    for (const k of change.unset || []) delete layer[k];
    Object.assign(layer, change.patch || {});
  };
  const sessions = {
    patchDefaults: (/** @type {any} */ c) => apply(st.defaults, c),
    patchProjectSettings: (/** @type {string} */ id, /** @type {any} */ c) => apply(st.projects[id], c),
    patchSettings: (/** @type {string} */ id, /** @type {any} */ c) => apply(st.chats[id], c),
    launchInfo: (/** @type {string} */ id) => (st.chats[id] ? { projectId: "p1", cwd: o.noFolder ? "" : "/w/work", model: o.agentPath ? "cc/local" : "" } : null),
  };
  const archive = {
    spaceOf: (/** @type {string} */ id) => o.space && id === "p1" ? "w1" : null,
    getProject: (/** @type {string} */ id) => (st.projects[id] ? { id, name: "work-folder", cwd: "/w/work" } : null),
    projectSettings: (/** @type {string} */ id) => st.projects[id],
    chainSettings: (/** @type {string} */ id) => st.chats[id],
    projects: () => Object.keys(st.projects).map((id) => ({ id, name: "work-folder" })),
    projectLayers: () => Object.keys(st.projects).map((id) => ({ id, cwd: "/w/work", name: "work-folder", archived: false, settings: st.projects[id] })),
  };
  const memory = { archive };
  const config = { get: () => ({ sessions: { defaults: st.defaults }, routes: [{ match: "cc/*", upstream: "cc" }],
    upstreams: [{ id: "cc", type: "acp", acp: { env: { PATH: o.agentPath, FIXTURE_ONLY: "agent-only" } } }] }) };
  const folder = fresh("src");
  if (o.write) o.write(folder);
  else pluginAt(folder, o);
  const sources = { entry: (/** @type {string} */ _id, /** @type {string} */ name) => ({ market: { id: _id, name: _id.split("/")[1], title: "Acme" }, entry: { name, title: name, description: "", version: "", category: "", author: "", homepage: "", source: { kind: /** @type {const} */ ("path"), path: folder } } }) };
  /** @type {any} */
  let servers = null;
  const dataDir = fresh("data");
  const reopen = () => createPlugins({ dataDir, sources, config, mcpLayers: (w) => servers.layersAt(w), spaceOf: archive.spaceOf, env: {} });
  const plugins = reopen();
  const v = await plugins.install({ from: "claude/acme", name: "fixture" });
  const places = createPluginPlaces({ sessions, memory, config });
  /** @type {any[]} */
  const connects = [];
  /** @type {any[]} */
  const started = [];
  /** @type {string[]} */
  const probes = [];
  const signIns = /** @type {any} */ ({
    stateOf: () => null,
    answered: () => {},
    look: async (/** @type {string} */ url) => { probes.push(url); return false; },
    start: (/** @type {any} */ o) => { started.push(o); return { id: "s1", page: "https://login.example.test" }; },
    backAt: () => "http://127.0.0.1:20300/api/mcp-servers/sign-in/back",
  });
  servers = createMcpServers({
    sessions, memory, config, home: "/home/me", signIns,
    connect: /** @type {any} */ (async (/** @type {any} */ spec, /** @type {any} */ o) => { connects.push({ spec, cwd: o?.cwd, env: o?.env }); return { tools: [{ tool: "read_note", readOnly: true }], close: async () => {} }; }),
    pluginDefaults: plugins.serverDefaults,
    pluginServers: (p) => plugins.serversAt(places.onAt(p.scope), { project: p.projectId, chat: p.chainId, cwd: p.cwd, model: p.model }),
    pluginsOff: (p) => plugins.serversOff(places.onAt(p.scope), { project: p.projectId, chat: p.chainId, cwd: p.cwd }).map((s) => ({ ...s, offHere: places.at(s.plugin, p.scope).here })),
  });
  return { st, plugins, places, servers, v, connects, started, probes, folder, dataDir, reopen };
}

/** The effective document a turn of the chat reads, as resolveSettings leaves it: the plugin on, your servers. @param {any[]} mcp */
const docWith = (mcp = []) => ({ plugins: { on: [{ id: "fixture@acme", hooks: false }], mcp } });

/** @param {string} dir @param {boolean} inline @param {Record<string, any>} servers @param {string} [version] */
function codexAt(dir, inline, servers, version = "1.0.0") {
  put(join(dir, ".codex-plugin", "plugin.json"), { name: "fixture", version, mcpServers: inline ? servers : "./.mcp.json" });
  if (!inline) put(join(dir, ".mcp.json"), { mcpServers: servers });
  copyFileSync(FIXTURE, join(dir, "helper.mjs"));
}

/** Count attempts at the pool's connect boundary, before a server could return tools.
 * @param {any[]} specs */
async function attempted(specs) {
  /** @type {string[]} */
  const starts = [];
  const pool = createMcpPool({
    connect: /** @type {any} */ (async (/** @type {any} */ spec) => {
      starts.push(spec.name);
      return { name: spec.name, tools: [], alive: () => true, close: async () => {} };
    }),
  });
  try {
    await pool.servers("c1", specs);
    return starts.sort();
  } finally {
    await pool.closeAll();
  }
}

// (fails before: #31 — two source names could share one switch after normalization)
test("a disabled connector cannot inherit its sibling's launcher or switch", async () => {
  const declarations = {
    "helper.one": { command: "node", enabled: false },
    "helper_one": { command: process.execPath, args: ["${PLUGIN_ROOT}/helper.mjs"] },
  };
  const { plugins, places, servers, folder, v, reopen } = await setup({ write: (dir) => codexAt(dir, true, declarations) });
  places.turn("fixture@acme", { place: "all", on: true });
  const rows = servers.list("chat:c1").servers;
  assert.equal(rows.length, 2);
  const off = rows.find((/** @type {any} */ s) => s.spec.command === "node");
  const healthy = rows.find((/** @type {any} */ s) => s.spec.command === process.execPath);
  assert.deepEqual(v.parts.servers.map((s) => [s.name, s.as]), [["helper.one", off.name], ["helper_one", healthy.name]]);
  assert.notEqual(off.name, healthy.name);
  assert.deepEqual([off.on, healthy.on], [false, true]);
  const turn = () => plugins.into(docWith(), { project: "p1", chat: "c1" }).plugins.mcp;
  assert.deepEqual(await attempted(turn()), [healthy.name]);
  servers.put("chat:c1", healthy.name, { enabled: false, owner: "fixture@acme" });
  assert.deepEqual(await attempted(turn()), []);
  codexAt(folder, true, Object.fromEntries(Object.entries(declarations).reverse()), "2.0.0");
  if (!(await plugins.check("fixture@acme")).applied) plugins.update("fixture@acme");
  assert.deepEqual(reopen().get("fixture@acme").parts.servers.map((s) => [s.name, s.as]), [["helper_one", healthy.name], ["helper.one", off.name]]);
  assert.deepEqual(await attempted(turn()), []);
  assert.equal(servers.list("all").servers.find((/** @type {any} */ s) => s.name === healthy.name)?.on, true);
});

// (fails before: #31 — a new sibling that normalizes to the same name took away a saved Off switch)
test("adding and removing a namesake preserves each connector's picks across upgrades", async () => {
  const original = { url: "https://original.example.test/mcp" };
  const extra = { url: "https://extra.example.test/mcp" };
  const id = "fixture@acme";
  const { plugins, places, servers, folder, reopen } = await setup({ write: (dir) => codexAt(dir, false, { helper_one: original }) });
  places.turn(id, { place: "all", on: true });
  const name = "fixture-helper-one";
  servers.put("chat:c1", name, { enabled: false });
  servers.put("chat:c1", name, { account: "work" });
  servers.put("chat:c1", name, { note: "Private" });
  servers.put("chat:c1", name, { load: "core" });
  const change = async (/** @type {string} */ version, /** @type {Record<string, any>} */ declarations) => {
    codexAt(folder, false, declarations, version);
    if (!(await plugins.check(id)).applied) plugins.update(id);
    return reopen().get(id).parts.servers.map((s) => s.as);
  };
  const turn = () => reopen().into(docWith(), { project: "p1", chat: "c1" }).plugins.mcp;
  const [second, first] = await change("2.0.0", { "helper.one": extra, helper_one: original });
  assert.equal(first, name);
  assert.notEqual(second, first);
  assert.deepEqual(await attempted(turn()), [second]);
  assert.equal(turn()[0].url, extra.url);
  assert.notEqual(turn()[0].account, "work");
  servers.put("chat:c1", second, { enabled: false });
  assert.deepEqual(await change("3.0.0", { "helper.one": extra }), [second]);
  assert.deepEqual(turn(), []);
  assert.deepEqual(await change("4.0.0", { helper_one: original, "helper.one": extra }), [first, second]);
  servers.put("chat:c1", name, { enabled: null });
  assert.deepEqual(turn().map((/** @type {any} */ s) => [s.url, s.note, s.account, s.load]), [[original.url, "Private", "work", "core"]]);
});

// (fails before: #31 — Test and chat could pick different owners of the same connector)
test("two marketplaces keep independent switches, Test targets and turn names", async () => {
  const url = "https://first.example.test/mcp";
  const other = "https://second.example.test/mcp";
  const { plugins, places, servers, connects, folder, reopen } = await setup({ write: (dir) => codexAt(dir, true, { read: { url } }) });
  codexAt(folder, true, { read: { url: other } });
  const source = { from: "codex/other", name: "fixture" };
  const preview = await plugins.preview(source);
  const installed = await plugins.install(source);
  const second = installed.parts.servers[0].as;
  const first = "fixture-read";
  assert.notEqual(second, first);
  assert.equal(preview.parts.servers[0].as, second);
  places.turn("fixture@acme", { place: "all", on: true });
  places.turn(installed.id, { place: "all", on: true });
  const doc = docWith();
  doc.plugins.on.unshift({ id: installed.id, hooks: false });
  const turn = () => reopen().into(doc, { project: "p1", chat: "c1" }).plugins.mcp;
  assert.deepEqual(await attempted(turn()), [first, second].sort());
  servers.put("chat:c1", first, { enabled: false, owner: "fixture@acme" });
  await servers.test("chat:c1", { name: second, owner: installed.id, plugin: true, ifOn: true });
  assert.equal(connects[0].spec.url, other);
  assert.deepEqual(turn().map((/** @type {any} */ s) => [s.name, s.url]), [[second, other]]);
  plugins.uninstall("fixture@acme");
  assert.equal(reopen().get(installed.id).parts.servers[0].as, second);
});

// (fails before: #31 — an incomplete name index broke the Plugins list when the manifest became readable)
test("a readable connector keeps its unambiguous name and switches even with no saved allocation", async () => {
  const { dataDir, reopen, st } = await setup({ write: (dir) => codexAt(dir, false, {
    notes: { url: "https://notes.example.test" }, search: { url: "https://search.example.test" },
  }) });
  const index = join(dataDir, "plugins", "installed.json");
  const { plugins } = JSON.parse(readFileSync(index, "utf8"));
  st.defaults["plugins.mcp"] = [{ name: "fixture-search", enabled: false }];
  for (const saved of [{ version: 1, plugins }, { version: 1, plugins, connectors: {} }]) {
    put(index, saved);
    const app = reopen();
    assert.deepEqual(app.list()[0].parts.servers.map((x) => x.as), ["fixture-notes", "fixture-search"]);
    assert.deepEqual(await attempted(app.into(docWith(), { chat: "c1" }).plugins.mcp), ["fixture-notes"]);
  }
});

// (fails before: #31 — an old switch with two possible owners could silently turn on either)
test("an existing install with an ambiguous switch needs an explicit choice per connector", async () => {
  const { st, dataDir, reopen } = await setup({ write: (dir) => codexAt(dir, true, {
    "helper.one": { url: "https://one.example.test" }, helper_one: { url: "https://two.example.test" },
  }) });
  const index = join(dataDir, "plugins", "installed.json");
  const { plugins } = JSON.parse(readFileSync(index, "utf8"));
  put(index, { version: 1, plugins });
  st.defaults["plugins.mcp"] = [{ name: "fixture-helper-one", enabled: true, account: "work" }];
  const app = reopen();
  const turn = () => app.into(docWith(), { project: "p1", chat: "c1" }).plugins.mcp;
  assert.deepEqual(await attempted(turn()), []);
  assert.match(app.into(docWith(), { chat: "c1" }).plugins.notes.join(" "), /shared a switch/);
  const [a, b] = app.get("fixture@acme").parts.servers;
  assert.notEqual(a.as, b.as);
  st.chats.c1["plugins.mcp"] = [{ name: b.as, enabled: true }];
  assert.deepEqual(await attempted(turn()), [b.as]);
  assert.notEqual(turn()[0].account, "work");
});

// (fails before: yes — #31, both plugin formats discarded connector switches before the first turn)
for (const inline of [true, false]) test(`Codex plugin switches survive ${inline ? "inline" : "file"} import, chat startup and background checks`, async () => {
  const { plugins, places, servers, probes } = await setup({ write: (dir) => codexAt(dir, inline, {
    repl: { command: "node", enabled: false },
    desktop: { command: ".\\bin\\host.cmd", disabled: true },
    private: { url: "https://off.example.test/mcp", enabled: false },
    stream: { url: "https://off.example.test/sse", type: "sse", disabled: true },
    healthy: { command: process.execPath, args: ["${PLUGIN_ROOT}/helper.mjs"], enabled: true },
    public: { url: "https://on.example.test/mcp" },
  }) });
  places.turn("fixture@acme", { place: "all", on: true });
  const view = await servers.look("chat:c1");
  const turn = plugins.into(docWith(), { project: "p1", chat: "c1" });
  const starts = await attempted(turn.plugins.mcp);
  assert.deepEqual(turn.plugins.notes, [], "a declaration that starts off needs no warning");
  const on = Object.fromEntries(view.servers.map((/** @type {any} */ row) => [row.name, row.on]));
  assert.deepEqual({ starts, probes, on }, {
    starts: ["fixture-healthy", "fixture-public"], probes: ["https://on.example.test/mcp"],
    on: { "fixture-repl": false, "fixture-desktop": false, "fixture-private": false, "fixture-stream": false, "fixture-healthy": true, "fixture-public": true },
  });
});

// (fails before: yes — #31, relative launchers resolved against the place or the process folder)
test("a relative plugin launcher and working folder use the same base in Test and chat", async () => {
  const file = process.platform === "win32" ? "start here.cmd" : "start here";
  const log = join(fresh("launcher"), "started.log");
  const { plugins, places, servers, v, connects } = await setup({ write: (dir) => {
    codexAt(dir, true, { local: { command: "./" + file, args: ["two words"], cwd: "./a folder",
      env: { FIXTURE_NODE: process.execPath, MCP_FIXTURE_LOG: log, MCP_FIXTURE_ECHO: "PLUGIN_ROOT" } } });
    const script = join(dir, "a folder", file);
    put(join(dir, "a folder", "check.mjs"), 'if (process.argv.length !== 3 || process.argv[2] !== "two words") process.exit(1);\nawait import("../helper.mjs");\n');
    put(script, process.platform === "win32"
      ? '@"%FIXTURE_NODE%" check.mjs %*\r\n'
      : '#!/bin/sh\nexec "$FIXTURE_NODE" check.mjs "$@"\n');
    chmodSync(script, 0o755);
  } });
  places.turn("fixture@acme", { place: "all", on: true });
  const folder = join(v.root, "a folder");
  const launched = plugins.into(docWith(), { project: "p1", chat: "c1", cwd: "/w/work" }).plugins.mcp[0];
  await servers.test("all", { name: "fixture-local", plugin: true });
  for (const s of [launched, connects[0].spec]) {
    assert.deepEqual([s.command, s.cwd, s.args], [join(folder, file), folder, ["two words"]]);
  }
  assert.equal(launched.load, "on-demand");
  assert.equal(existsSync(log), false, "discovery never starts the launcher");
  const connection = await connectMcp(launched, { cwd: tmpdir() });
  try {
    assert.equal(existsSync(log), true);
    assert.equal(await connection.call("echo", { text: "it works" }), "echo: it works");
  } finally {
    await connection.close();
  }
});

// (fails before: yes — #31, known startup failures were advertised, tested and sent with every turn)
test("unavailable plugin launchers never start and recheck after a repair", async () => {
  const file = process.platform === "win32" ? "missing.cmd" : "missing";
  const { plugins, places, servers, connects, v } = await setup({ write: (dir) => codexAt(dir, false, {
    absent: { command: "./bin/" + file, args: ["do-not-print-this"] },
    folder: { command: process.execPath, cwd: "./absent-folder" },
    desktop: { command: process.execPath, env_vars: ["CODEX_APP_TOOLS_PIPE_PATH"] },
    unknown: { command: process.execPath },
    healthy: { command: process.execPath, args: ["${PLUGIN_ROOT}/helper.mjs"] },
    disabled: { command: "./bin/off", disabled: true },
  }) });
  places.turn("fixture@acme", { place: "all", on: true });
  const turn = () => plugins.into(docWith(), { project: "p1", chat: "c1" }).plugins;
  const view = () => servers.list("chat:c1").servers;
  const first = turn();
  assert.deepEqual(await attempted(first.mcp), ["fixture-healthy", "fixture-unknown"]);
  assert.equal(first.notes.length, 3);
  assert.deepEqual(first.blocked.map((/** @type {any} */ b) => [b.server, b.plugin]).sort(),
    ["absent", "desktop", "folder"].map((name) => ["fixture-" + name, "fixture@acme"]));
  assert.doesNotMatch(JSON.stringify(first.blocked), /do-not-print-this|absent-folder|fixture-disabled|filament-plugin-connectors/);
  assert.doesNotMatch(first.notes.join(" "), /do-not-print-this|absent-folder|fixture-disabled|filament-plugin-connectors/);
  const rows = new Map(view().map((/** @type {any} */ s) => [s.name, s]));
  for (const [name, kind] of [["fixture-absent", "launcher"], ["fixture-folder", "folder"], ["fixture-desktop", "host"]]) {
    const row = rows.get(name);
    assert.equal(row.readiness.kind, kind);
    assert.deepEqual(plugins.setupAt("fixture@acme", "all").readiness.get(name.slice("fixture-".length)), row.readiness);
    assert.equal(row.readiness.blocked, true);
    const answer = await servers.test("chat:c1", { name, plugin: true });
    assert.equal(answer.ok, false);
    assert.equal(answer.words, row.readiness.words);
    assert.equal(servers.serverFor("p1", name).ok, false);
  }
  assert.equal(connects.length, 0);
  assert.equal(rows.get("fixture-disabled").on, false);
  assert.equal(rows.get("fixture-unknown").readiness.blocked, false);
  const owner = "fixture@acme";
  const on = () => view().find((/** @type {any} */ b) => b.name === "fixture-absent").selected;
  assert.throws(() => servers.put("chat:c1", "fixture-absent", { enabled: false, owner: "other@source" }), { status: 409 });
  await assert.rejects(servers.test("chat:c1", { name: "fixture-healthy", plugin: true, owner: "other@source" }), { status: 409 });
  assert.equal(connects.length, 0);
  assert.equal(on(), true);
  servers.put("chat:c1", "fixture-absent", { enabled: false, owner });
  assert.equal(on(), false);
  assert.ok(!turn().blocked.some((/** @type {any} */ x) => x.server === "fixture-absent"));
  assert.equal(servers.list("all").servers.find((/** @type {any} */ b) => b.name === "fixture-absent").selected, true);
  servers.put("chat:c1", "fixture-absent", { enabled: null });
  assert.equal(on(), true);
  const path = join(v.root, "bin", file);
  put(path, "");
  chmodSync(path, 0o755);
  assert.equal((await servers.test("chat:c1", { name: "fixture-absent", plugin: true })).ok, true);
  assert.equal(connects.length, 1);
  assert.deepEqual(await attempted(turn().mcp), ["fixture-absent", "fixture-healthy", "fixture-unknown"]);
});

// (fails before: yes — #31, a manifest change alone turned connectors on without a review)
test("a plugin update keeps the old default until accepted and retains the place's choices across reset", async () => {
  const id = "fixture@acme";
  const name = "fixture-service";
  const service = { url: "https://example.test/service" };
  const { places, servers, plugins, folder, connects } = await setup({ write: (dir) => codexAt(dir, false, { service: { ...service, enabled: false } }) });
  places.turn(id, { place: "all", on: true });
  const row = (/** @type {string} */ scope) => servers.list(scope).servers[0];
  const turn = () => plugins.into(docWith(), { project: "p1", chat: "c1" }).plugins.mcp;
  assert.equal(row("all").on, false);
  assert.deepEqual(turn(), []);
  await assert.rejects(servers.test("all", { name, plugin: true, ifOn: true }), { status: 409 });
  assert.equal(connects.length, 0, "setup cannot test a row switched off since it opened");
  assert.equal((await servers.test("all", { name, plugin: true })).ok, true);
  assert.equal(connects.length, 1);
  assert.equal(row("all").on, false, "testing once leaves the switch untouched");
  servers.put("all", name, { enabled: true });
  servers.put("project:p1", name, { enabled: false });
  servers.put("chat:c1", name, { account: "work" });
  servers.put("chat:c1", name, { load: "core" });
  servers.put("chat:c1", name, { note: "Only for work" });
  servers.put("chat:c1", name, { enabled: true });
  const picks = () => turn().map((/** @type {any} */ m) => [m.name, m.account, m.load, m.note]);
  assert.deepEqual(picks(), [[name, "work", "core", "Only for work"]]);
  codexAt(folder, false, { service }, "2.0.0");
  const check = await plugins.check(id);
  assert.equal(check.applied, false);
  assert.match(check.words, /on by default/);
  servers.put("all", name, { enabled: null });
  assert.equal(row("all").on, false);
  plugins.update(id);
  assert.equal(row("all").on, true);
  assert.equal(row("project:p1").on, false);
  assert.deepEqual(servers.whereAll().pluginStates?.[name]?.["project:p1"], { plugin: id, on: false, set: false });
  assert.deepEqual(picks(), [[name, "work", "core", "Only for work"]]);
  servers.put("chat:c1", name, { enabled: null });
  assert.deepEqual(turn(), []);
  servers.put("project:p1", name, { enabled: null });
  assert.deepEqual(picks(), [[name, "work", "core", "Only for work"]]);
});

// (fails before: yes — #31, an unrelated language server made chat disagree with Library)
test("a language server's missing variable holds back just that server", async () => {
  const { plugins, places, servers } = await setup({ write: (dir) => {
    put(join(dir, ".claude-plugin", "plugin.json"), { name: "fixture", version: "1.0.0" });
    put(join(dir, ".mcp.json"), { free: { url: "https://example.test/free" } });
    put(join(dir, ".lsp.json"), {
      needs: { command: "${FIXTURE_COMPILER}", extensionToLanguage: { ".cpp": "cpp" } },
      other: { command: "other", extensionToLanguage: { ".js": "javascript" } },
    });
  } });
  places.turn("fixture@acme", { place: "all", on: true });
  assert.equal(servers.serverFor("p1", "fixture-free").ok, true);
  const turn = plugins.into(docWith(), { project: "p1", chat: "c1" });
  assert.deepEqual(await attempted(turn.plugins.mcp), ["fixture-free"]);
  assert.deepEqual(turn.lsp.plugins.map((/** @type {any} */ x) => x.name), ["fixture-other"]);
  assert.match(turn.plugins.notes.join(" "), /language server needs waits for Compiler/);
});

// (fails before: yes — #31, an unreadable switch layer let the plugin's default turn a connector on)
test("a chat cannot silently use a plugin default when its own switches cannot be read", async () => {
  const { plugins, servers } = await setup({ write: (dir) => codexAt(dir, true, { news: { url: "https://example.test/news" } }) });
  servers.layersAt = () => { throw new Error("unavailable"); };
  const turn = plugins.into(docWith(), { project: "p1", chat: "c1" });
  assert.deepEqual(await attempted(turn.plugins.mcp), []);
  assert.match(turn.plugins.notes.join(" "), /could not be read/);
});

// (fails before: yes — #31, an off connector was still asking for the plugin's required setup)
test("a plugin with only disabled connectors never asks the chat for its required value", async () => {
  const { plugins, places, servers } = await setup({ write: (dir) => {
    pluginAt(dir);
    put(join(dir, ".mcp.json"), { mcpServers: { notes: { command: "node", enabled: false } } });
  } });
  places.turn("fixture@acme", { place: "all", on: true });
  const notes = () => plugins.into(docWith(), { project: "p1", chat: "c1" }).plugins.notes;
  assert.deepEqual(notes(), []);
  servers.put("project:p1", "fixture-notes", { enabled: true });
  assert.match(notes().join(" "), /connectors wait for Token/);
});

// (fails before: #31 — a configured file could disappear between setup and launch)
test("a required file is checked only for the server that references it, and can be repaired", async () => {
  const id = "fixture@acme";
  const { plugins, places, servers, connects } = await setup({ write: (dir) => {
    put(join(dir, ".claude-plugin", "plugin.json"), {
      name: "fixture", version: "1.0.0", userConfig: { source: { title: "Source file", required: true, type: "file" } },
    });
    put(join(dir, ".mcp.json"), { mcpServers: {
      reads: { command: process.execPath, args: ["run", "${user_config.source}"] },
      ready: { command: process.execPath, args: ["other"] },
    } });
  } });
  const source = join(fresh("private"), "private-filename.txt");
  places.turn(id, { place: "all", on: true });
  plugins.setValues(id, "all", { source });
  const turn = () => plugins.into(docWith(), { project: "p1", chat: "c1" }).plugins;
  assert.deepEqual(await attempted(turn().mcp), ["fixture-ready"]);
  const failing = await servers.test("all", { name: "fixture-reads", plugin: true });
  assert.equal(failing.ok, false);
  assert.match(failing.words, /Source file/);
  assert.doesNotMatch(failing.words, /private/);
  assert.equal(connects.length, 0);
  put(source, "fixture");
  assert.equal((await servers.test("all", { name: "fixture-reads", plugin: true })).ok, true);
  assert.deepEqual(await attempted(turn().mcp), ["fixture-reads", "fixture-ready"]);
});

// (fails before: #31 — Where considered only plugins enabled for all chats)
test("Where includes a plugin selected only in a project, with its own switch", async () => {
  const id = "fixture@acme";
  const { places, servers } = await setup({ write: (dir) => codexAt(dir, true, {
    optional: { url: "https://example.test/optional", disabled: true },
  }) });
  places.turn(id, { place: "project:p1", on: true });
  servers.put("project:p1", "fixture-optional", { enabled: true });
  const states = servers.whereAll().pluginStates?.["fixture-optional"];
  assert.deepEqual(states?.["project:p1"], { plugin: id, on: true, set: true });
  assert.equal(states.all.plugin, null);
});

// (fails before: #31 — discovery dropped the coding agent’s own PATH)
test("a chat checks its launch environment without changing another chat or the library", async () => {
  const bin = fresh("bin");
  const file = join(bin, process.platform === "win32" ? "portable.cmd" : "portable");
  put(file, "");
  chmodSync(file, 0o755);
  const { places, servers, plugins, connects } = await setup({ agentPath: bin, write: (dir) => codexAt(dir, true, {
    local: { command: "portable", args: ["an argument"] },
    relative: { command: "./test", cwd: "${CLAUDE_PROJECT_DIR}/tools" },
  }) });
  places.turn("fixture@acme", { place: "all", on: true });
  const rows = servers.list("all").servers;
  assert.equal(rows.find((/** @type {any} */ s) => s.name === "fixture-relative").readiness.kind, "project");
  const agent = plugins.into({ ...docWith(), model: { name: "cc/local" } });
  assert.deepEqual(await attempted(agent.plugins.mcp), ["fixture-local"]);
  assert.equal(servers.list("chat:c1").servers.find((/** @type {any} */ s) => s.name === "fixture-local").on, true);
  assert.equal((await servers.test("chat:c1", { name: "fixture-local", plugin: true })).ok, true);
  assert.equal(connects[0].env.PATH, bin);
  assert.equal(connects[0].env.FIXTURE_ONLY, undefined);
  assert.equal(plugins.setupAt("fixture@acme", "chat:c1", "p1", "", { model: "cc/local" }).readiness.get("local"), null);
  assert.deepEqual(plugins.into(docWith()).plugins.mcp, []);
  assert.equal(rows.find((/** @type {any} */ s) => s.name === "fixture-local").readiness.kind, "launcher");
});

// (fails before: #31 — the home directory was substituted for an absent project folder)
test("a folderless chat and a launcher requiring a plugin option explain the missing input", async () => {
  const { places, plugins, servers } = await setup({ noFolder: true, write: (dir) => {
    put(join(dir, ".claude-plugin", "plugin.json"), {
      name: "fixture", version: "1.0.0", userConfig: { launch: { type: "file", title: "Launcher" }, other: { type: "string" } },
    });
    put(join(dir, ".mcp.json"), { mcpServers: {
      local: { command: "${user_config.launch}" },
      relative: { command: "${CLAUDE_PROJECT_DIR}/test" },
    } });
  } });
  places.turn("fixture@acme", { place: "all", on: true });
  const rows = servers.list("chat:c1").servers;
  assert.equal(rows.find((/** @type {any} */ s) => s.name === "fixture-relative").readiness.kind, "project");
  assert.deepEqual(plugins.setupAt("fixture@acme", "chat:c1", "p1", "fixture-local").needs.map((a) => a.key), ["launch"]);
  assert.deepEqual(rows.find((/** @type {any} */ s) => s.name === "fixture-local").waits, ["Launcher"]);
});

// (fails before: yes — #31, a missing value for an off connector held back a working sibling)
test("only selected connectors ask for setup and each sibling can start independently", async () => {
  const { places, plugins, servers, reopen } = await setup({ write: (dir) => codexAt(dir, true, {
    optional: { url: "https://example.test/optional", headers: { X: "${FIXTURE_EXTRA}" }, disabled: true },
    free: { url: "https://example.test/free" },
  }) });
  const id = "fixture@acme";
  places.turn(id, { place: "all", on: true });
  const current = () => reopen().into(docWith(), { project: "p1", chat: "c1" }).plugins;
  assert.deepEqual(plugins.setupAt(id, "all").needs, []);
  assert.deepEqual([...plugins.setupAt(id, "all").on], ["fixture-free"]);
  const optional = () => servers.list("project:p1").servers.find((/** @type {any} */ r) => r.name === "fixture-optional");
  assert.deepEqual([optional().individual, optional().switchedAt, optional().waits], [true, "plugin", []]);
  assert.equal(servers.where("fixture-optional").at.all.plugin, id);
  assert.deepEqual(current().notes, []);
  assert.deepEqual(await attempted(current().mcp), ["fixture-free"]);
  assert.equal(servers.serverFor("p1", "fixture-free").ok, true);
  servers.put("project:p1", "fixture-optional", { enabled: true });
  assert.deepEqual([optional().switchedHere, optional().waits], [true, ["Extra"]]);
  assert.equal(servers.where("fixture-optional").at["project:p1"].set, true);
  assert.deepEqual(servers.whereAll().pluginStates?.["fixture-optional"]?.["project:p1"], { plugin: id, on: true, set: true });
  assert.deepEqual(plugins.setupAt(id, "project:p1").needs.map((a) => a.key), ["FIXTURE_EXTRA"]);
  assert.deepEqual(await attempted(current().mcp), ["fixture-free"]);
  assert.equal(servers.serverFor("p1", "fixture-optional").ok, false);
  plugins.setValues(id, "project:p1", { FIXTURE_EXTRA: "filled" });
  assert.deepEqual(await attempted(current().mcp), ["fixture-free", "fixture-optional"]);
  assert.equal(servers.serverFor("p1", "fixture-optional").ok, true);
});

// (fails before: yes — #31, Save and test asked for other servers' values and tested whichever came first)
test("Finish setup selects only that connector and never substitutes a sibling", async () => {
  const { places, plugins } = await setup({ write: (dir) => codexAt(dir, true, {
    free: { url: "https://example.test/free" },
    one: { url: "https://example.test/one", headers: { X: "${FIXTURE_ONE}" } },
    two: { url: "https://example.test/two", headers: { X: "${FIXTURE_TWO}" } },
  }) });
  const id = "fixture@acme";
  places.turn(id, { place: "all", on: true });
  const target = plugins.setupAt(id, "all", null, "fixture-two");
  assert.deepEqual([...target.on], ["fixture-two"]);
  assert.deepEqual(target.needs.map((a) => a.key), ["FIXTURE_TWO"]);
  assert.deepEqual([...plugins.setupAt(id, "all", null, "fixture-gone").on], []);
});

// (fails before: yes — #31, switches matching a plugin default were forgotten on update)
test("Space and chat switches survive a change to a matching plugin default until reset", async () => {
  const name = "fixture-news";
  const id = "fixture@acme";
  const news = { url: "https://example.test/news" };
  const { places, servers, plugins, folder, reopen } = await setup({ space: true, write: (dir) => codexAt(dir, false, { news }) });
  places.turn(id, { place: "all", on: true });
  servers.put("project:w1", name, { enabled: true });
  servers.put("chat:c1", name, { load: "core" });
  servers.put("chat:c1", name, { enabled: true });
  codexAt(folder, false, { news: { ...news, disabled: true } }, "2.0.0");
  assert.equal((await plugins.check(id)).applied, false);
  plugins.update(id);
  const current = () => reopen().into(docWith(), { project: "p1", chat: "c1" }).plugins.mcp;
  assert.equal(servers.list("all").servers[0].on, false);
  assert.equal(servers.serverFor("p1", name).ok, true);
  servers.put("project:w1", name, { enabled: null });
  assert.equal(servers.serverFor("p1", name).ok, false);
  assert.equal(current()[0].load, "core");
  servers.put("chat:c1", name, { enabled: null });
  assert.deepEqual(current(), []);
});

describe("a plugin's connectors in your Connectors", () => {
  // (changed with the owner's of 12-10: a plugin that brings connectors alone stands for them under Connectors, so it is
  // listed where it is off, off, as an installed plugin is under Plugins)
  test("listed after yours where the plugin is on, as its plugin writes them; waiting for a value until it is set", async () => {
    const { st, plugins, places, servers } = await setup();
    st.defaults["plugins.mcp"] = [{ name: "github", url: "https://api.example.test/mcp" }];
    const named = (/** @type {string} */ scope) => servers.list(scope).servers.map((/** @type {any} */ r) => [r.name, r.on]);
    assert.deepEqual(named("all"), [["github", true], ["fixture-notes", false], ["fixture-remote", false]], "off everywhere: its servers stand for it, off");
    places.turn("fixture@acme", { place: "project:p1", on: true });
    assert.deepEqual(named("all"), [["github", true], ["fixture-notes", false], ["fixture-remote", false]], "on for Work only: off in the list for all chats");
    // On for Work, its token not set: its rows wait for it.
    let rows = servers.list("project:p1").servers;
    assert.deepEqual(rows.map((/** @type {any} */ r) => [r.name, r.plugin || null, r.waits || null, r.on]), [["github", null, null, true], ["fixture-notes", "fixture@acme", ["Token"], false], ["fixture-remote", "fixture@acme", ["Token"], false]]);
    // Set: its rows are on, shown as the plugin writes them — the token never in them —, nothing of yours to edit.
    plugins.setValues("fixture@acme", "project:p1", { token: "s3cret-token" });
    rows = servers.list("project:p1").servers;
    const notes = rows.find((/** @type {any} */ r) => r.name === "fixture-notes");
    assert.deepEqual([notes.plugin, notes.pluginTitle, notes.from, notes.on, notes.own, notes.load, notes.waits], ["fixture@acme", "fixture", "plugin", true, false, "on-demand", undefined]);
    assert.deepEqual(notes.spec.args, ["${CLAUDE_PLUGIN_ROOT}/server.mjs", "--token", "${user_config.token}"]);
    assert.ok(!JSON.stringify(rows).includes("s3cret-token"), "no value of the plugin's reaches the page");
    assert.equal(rows.find((/** @type {any} */ r) => r.name === "fixture-remote").kind, "http");
  });

  // (fails before: yes — the owner's of 12-10: a plugin that brings connectors alone, switched off for a project, left
  // that project's list, where its row had been its only way back on)
  test("a plugin that brings connectors alone, off at a place, stays in its list off, saying whether the place turned it off; one that brings more is under Plugins", async () => {
    const { plugins, places, servers } = await setup();
    places.turn("fixture@acme", { place: "all", on: true });
    plugins.setValues("fixture@acme", "all", { token: "t" });
    /** @param {string} scope */
    const rows = (scope) => servers.list(scope).servers.map((/** @type {any} */ r) => [r.name, r.on, !!r.pluginOff, r.offHere ?? null, r.plugin, r.pluginOnly]);
    assert.deepEqual(rows("project:p1"), [["fixture-notes", true, false, null, "fixture@acme", true], ["fixture-remote", true, false, null, "fixture@acme", true]]);
    // Its switch for Work, set while it was on, then the plugin off for Work: the rows stand, off, Work's own word.
    servers.put("project:p1", "fixture-remote", { enabled: false });
    places.turn("fixture@acme", { place: "project:p1", on: false });
    assert.deepEqual(rows("project:p1"), [["fixture-notes", false, true, true, "fixture@acme", true], ["fixture-remote", false, true, true, "fixture@acme", true]], "off, said here, the switch no row of its own");
    const off = servers.list("project:p1").servers[0];
    assert.deepEqual([off.from, off.own, off.waits, off.spec.args, off.kind], ["plugin", false, [], ["${CLAUDE_PLUGIN_ROOT}/server.mjs", "--token", "${user_config.token}"], "stdio"], "shown as its plugin writes it, nothing waits");
    assert.deepEqual(rows("chat:c1").map((r) => r.slice(0, 4)), [["fixture-notes", false, true, false], ["fixture-remote", false, true, false]], "a chat in Work: off, as Work has it");
    assert.deepEqual(rows("all").map((r) => r.slice(0, 2)), [["fixture-notes", true], ["fixture-remote", true]], "all chats keep it");
    // On for Work alone, then off there: nothing beneath turns it on, so Work's word goes; its rows still stand, off.
    places.turn("fixture@acme", { place: "all", on: null });
    places.turn("fixture@acme", { place: "project:p1", on: true });
    places.turn("fixture@acme", { place: "project:p1", on: false });
    assert.deepEqual(rows("project:p1").map((r) => r.slice(0, 4)), [["fixture-notes", false, true, false], ["fixture-remote", false, true, false]]);
    // A plugin that brings a skill as well is under Plugins: off, it is in no list of connectors.
    const more = await setup({ skill: true });
    assert.deepEqual(more.servers.list("project:p1").servers, [], "off: under Plugins alone");
    more.places.turn("fixture@acme", { place: "project:p1", on: true });
    assert.deepEqual(more.servers.list("project:p1").servers.map((/** @type {any} */ r) => [r.name, r.pluginOnly]), [["fixture-notes", false], ["fixture-remote", false]], "on: its connectors listed");
  });

  test("one of yours of its name keeps the name, and its row says which plugin's it keeps out", async () => {
    const { st, plugins, places, servers } = await setup();
    places.turn("fixture@acme", { place: "all", on: true });
    plugins.setValues("fixture@acme", "all", { token: "t" });
    st.defaults["plugins.mcp"] = [{ name: "fixture-notes", command: "mine" }];
    const rows = servers.list("all").servers;
    assert.deepEqual(rows.map((/** @type {any} */ r) => [r.name, r.from, r.plugin || null]), [["fixture-notes", "global", null], ["fixture-remote", "plugin", "fixture@acme"]]);
    assert.deepEqual([rows[0].hides, rows[0].own, rows[0].spec.command], [{ plugin: "fixture@acme", title: "fixture" }, true, "mine"]);
    const got = plugins.into(docWith([{ name: "fixture-notes", command: "mine" }]), {});
    assert.deepEqual(got.plugins.mcp.map((/** @type {any} */ m) => [m.name, m.command || m.url]), [["fixture-notes", "mine"], ["fixture-remote", "https://mcp.example.test/mcp"]]);
    assert.ok(got.plugins.notes.includes("fixture's connector notes is left out: one of yours is named fixture-notes"), got.plugins.notes.join("\n"));
  });

  test("Always loaded and a switch on its row are the place's picks, and a turn there takes them", async () => {
    const { st, plugins, places, servers } = await setup();
    places.turn("fixture@acme", { place: "all", on: true });
    plugins.setValues("fixture@acme", "all", { token: "t" });
    // Always loaded for all chats: a pick beside your servers, its row says so.
    const row = servers.put("all", "fixture-notes", { load: "core" }).servers.find((/** @type {any} */ r) => r.name === "fixture-notes");
    assert.deepEqual(st.defaults["plugins.mcp"], [{ name: "fixture-notes", load: "core" }]);
    assert.deepEqual([row.load, row.loadHere, row.plugin], ["core", true, "fixture@acme"]);
    let got = plugins.into(docWith(), { project: "p1", chat: "c1" });
    assert.deepEqual(got.plugins.mcp.map((/** @type {any} */ m) => [m.name, m.load, m.plugin]), [["fixture-notes", "core", "fixture@acme"], ["fixture-remote", "on-demand", "fixture@acme"]]);
    // Switched off for Work: its chats leave it out, said; others still have it.
    servers.put("project:p1", "fixture-remote", { enabled: false });
    assert.deepEqual(st.projects.p1["plugins.mcp"], [{ name: "fixture-remote", enabled: false }]);
    got = plugins.into(docWith(), { project: "p1", chat: "c1" });
    assert.deepEqual(got.plugins.mcp.map((/** @type {any} */ m) => m.name), ["fixture-notes"]);
    assert.ok(got.plugins.notes.includes("fixture's connector remote is switched off here (Library › Plugins & Connectors)"), got.plugins.notes.join("\n"));
    assert.deepEqual(plugins.into(docWith(), {}).plugins.mcp.map((/** @type {any} */ m) => m.name), ["fixture-notes", "fixture-remote"]);
    // Its spec stays the plugin's: Remove refuses where the place holds nothing of it, in words; where it holds a pick,
    // the pick goes and the row is the plugin's as written again.
    // (changed with the bug hunt of 12-10: a project is said by its name alone)
    assert.throws(() => servers.remove("project:p1", "fixture-notes"), /^Error: work-folder holds no server named fixture-notes/);
    const back = servers.remove("all", "fixture-notes").servers.find((/** @type {any} */ r) => r.name === "fixture-notes");
    assert.deepEqual([back.load, back.plugin, "plugins.mcp" in st.defaults], ["on-demand", "fixture@acme", false]);
  });

  // (fails before: yes — the owner's of 12-10: a plugin's connector stood nowhere in the read of every place, so its
  // Details could not say which project signs in as which account)
  test("every place's read of one of its connectors: on where the plugin is, with the account each place picks for it", async () => {
    const { plugins, places, servers } = await setup();
    places.turn("fixture@acme", { place: "all", on: true });
    plugins.setValues("fixture@acme", "all", { token: "t" });
    servers.put("project:p1", "fixture-remote", { account: "work" });
    const w = servers.where("fixture-remote");
    const at = (/** @type {string} */ place) => (({ on, set, from, pickedHere, account }) => ({ on, set, from, pickedHere, account }))(w.at[place]);
    assert.deepEqual(at("all"), { on: true, set: null, from: null, pickedHere: false, account: "main" });
    assert.deepEqual(at("project:p1"), { on: true, set: null, from: null, pickedHere: true, account: "work" }, "Work signs in as work");
    // Off for Work with its plugin: it stands there no more.
    places.turn("fixture@acme", { place: "project:p1", on: false });
    assert.equal(servers.where("fixture-remote").at["project:p1"].on, false);
    // A server of yours reads as it did: no plugin's beneath it.
    assert.deepEqual(servers.whereAll().states["fixture-remote"], undefined, "the list's read of every server leaves the plugins' to their plugin");
  });

  test("Test starts it as the place would, by its name; Sign in reaches its remote one", async () => {
    const { plugins, places, servers, v, connects, started } = await setup();
    places.turn("fixture@acme", { place: "project:p1", on: true });
    plugins.setValues("fixture@acme", "project:p1", { token: "s3cret-token" });
    const r = await servers.test("project:p1", { name: "fixture-notes", plugin: true });
    assert.deepEqual([r.ok, r.words], [true, "1 tool: 1 only read"]);
    assert.deepEqual([connects[0].spec.args, connects[0].cwd], [[`${v.root}/server.mjs`, "--token", "s3cret-token"], "/w/work"]);
    assert.equal(connects[0].spec.env.CLAUDE_PLUGIN_ROOT, v.root);
    // Its row shows that test's dot.
    assert.equal(servers.list("project:p1").servers.find((/** @type {any} */ x) => x.name === "fixture-notes").test.ok, true);
    await assert.rejects(servers.test("all", { name: "fixture-notes", plugin: true }), { status: 404, message: "no plugin's connector named fixture-notes reaches all chats" });
    await servers.signIn("project:p1", "fixture-remote");
    assert.deepEqual([started[0].name, started[0].url, started[0].from], ["fixture-remote", "https://mcp.example.test/mcp", "project:p1"]);
  });
});

// (fails before: yes — the review of 12-10: a place whose plugins could not be read lost their connectors from its list
// with no word anywhere)
test("a place whose plugins cannot be read: its list goes on with yours, and the log says why, once however often it is read", () => {
  const st = { defaults: { "plugins.mcp": [{ name: "linear", url: "https://l.example/mcp" }] }, projects: /** @type {Record<string, any>} */ ({ p1: {} }) };
  const archive = {
    getProject: (/** @type {string} */ id) => (st.projects[id] ? { id, name: "work-folder", cwd: "/w/work" } : null),
    projectSettings: (/** @type {string} */ id) => st.projects[id],
    chainSettings: () => ({}),
    projects: () => Object.keys(st.projects).map((id) => ({ id, name: "work-folder" })),
    projectLayers: () => Object.keys(st.projects).map((id) => ({ id, cwd: "/w/work", name: "work-folder", archived: false, settings: st.projects[id] })),
  };
  /** @type {[string, string][]} */
  const logs = [];
  const unreadable = () => { throw new Error("plugins/places.json is not JSON"); };
  const servers = createMcpServers({
    sessions: { patchDefaults() {}, patchProjectSettings() {}, patchSettings() {}, launchInfo: () => null }, memory: { archive },
    config: { get: () => ({ sessions: { defaults: st.defaults } }) }, home: "/home/me",
    pluginServers: unreadable, pluginsOff: unreadable, log: (level, msg) => void logs.push([level, msg]),
  });
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(servers.list("project:p1").servers.map((/** @type {any} */ r) => r.name), ["linear"]);
    assert.equal(servers.where("linear").at["project:p1"].on, true);
  }
  assert.deepEqual(logs, [
    ["warn", "mcp-servers: the plugins on at project:p1 could not be read (plugins/places.json is not JSON); its list goes on without them"],
    ["warn", "mcp-servers: the plugins off at project:p1 could not be read (plugins/places.json is not JSON); its list goes on without them"],
    ["warn", "mcp-servers: the plugins on at all could not be read (plugins/places.json is not JSON); its list goes on without them"],
  ]);
});

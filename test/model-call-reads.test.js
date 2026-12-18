// @ts-check
// A model call reads nothing it read before unchanged (pf-ttft, the perf audit of 11-29): every round of a turn is a
// request of its own, and each read again every SKILL.md of the Library and of Filament's own, the plugins installed,
// their values and the secret key, and the instruction files — a file whose stat stands is now read once
// (services/kept-reads.js), a file changed just before its read is never kept, and a file rewritten at the same size
// with its written time put back is read anew. The session's Environment is captured while its MCP servers connect,
// where no hook of the chat runs first.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs, { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RACY_MS, keptReads } from "../src/services/kept-reads.js";
import { createSkillStore } from "../src/app/skill-store.js";
import { createPlugins } from "../src/app/plugins.js";
import { loadKey } from "../src/services/config/secrets.js";
import { loadSkills } from "../src/app/agent/skills.js";
import { instructionsBlock } from "../src/app/agent/instructions.js";
import { startApp, fakeUpstream, anthropicReply, TEST_ENVIRONMENT } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const MCP_FIXTURE = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));
const HOOK = `node "${fileURLToPath(new URL("./fixtures/hook.mjs", import.meta.url))}"`;
/** @type {string[]} */
const made = [];
after(() => removeDirs(...made));
/** @param {string} tag */
const fresh = (tag) => {
  const d = mkdtempSync(join(tmpdir(), `filament-reads-${tag}-`));
  made.push(d);
  return d;
};
/** @param {string} path @param {unknown} body */
const put = (path, body) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body, null, 2));
};
/** A written time well past, in whole seconds, so a file put back to it has the same stat's time to the digit. */
const LONG_AGO = Math.floor(Date.now() / 1000) - 3600;

/**
 * The files `fn` opens whole, by path (`readFileSync` as every module imports it).
 * @template T @param {() => T} fn @returns {{ value: T, read: string[], stats: string[] }}
 */
function opened(fn) {
  /** @type {string[]} */
  const read = [];
  const was = fs.readFileSync;
  /** @type {string[]} */
  const stats = [];
  const stat = fs.statSync;
  Object.assign(fs, { statSync: (/** @type {any} */ p, /** @type {any[]} */ ...rest) => (stats.push(String(p)), stat(p, ...rest)) });
  fs.readFileSync = /** @type {any} */ ((/** @type {any} */ p, /** @type {any[]} */ ...rest) => (read.push(String(p)), was(p, ...rest)));
  syncBuiltinESMExports();
  try {
    return { value: fn(), read, stats };
  } finally {
    fs.readFileSync = was;
    Object.assign(fs, { statSync: stat });
    syncBuiltinESMExports();
  }
}

describe("a file's reading kept while it stands (services/kept-reads.js)", () => {
  // (fails before: yes — there was no such reader; each caller opened its file at every read)
  test("read once while its stat stands; read anew once it changes, once it is forgotten, and always while it was just changed", () => {
    const dir = fresh("kept");
    const file = join(dir, "a.txt");
    writeFileSync(file, "one");
    utimesSync(file, LONG_AGO, LONG_AGO);
    let parsed = 0;
    let clock = Date.now() + RACY_MS + 1000;
    const kept = keptReads((text) => (parsed++, text.toUpperCase()), { now: () => clock });
    assert.equal(kept.read(file), "ONE");
    assert.equal(kept.read(file), "ONE");
    assert.equal(parsed, 1, "its stat stood: not opened again");
    // Written again later, at the same size.
    writeFileSync(file, "two");
    clock = Date.now() + RACY_MS + 1000;
    assert.equal(kept.read(file), "TWO", "a change of the same size is seen");
    assert.equal(parsed, 2);
    kept.forget(file);
    assert.equal(kept.read(file), "TWO");
    assert.equal(parsed, 3, "forgotten: read anew");
    // Read within RACY_MS of its last change: a second write in the same tick of a coarse clock could keep the stat.
    clock = Date.now();
    kept.forget(file);
    kept.read(file);
    kept.read(file);
    assert.equal(parsed, 5, "a file just changed is read every time");
    assert.equal(kept.size, 0);
    assert.throws(() => kept.read(join(dir, "gone.txt")), { code: "ENOENT" });
  });

  // (fails before: yes — as above)
  test("at most `max` files and `total` bytes are kept, the oldest let go first; a file past `bytes` is never kept", () => {
    const dir = fresh("budget");
    const files = [0, 1, 2, 3].map((i) => join(dir, `${i}.txt`));
    for (const f of files) writeFileSync(f, "x".repeat(100));
    const big = join(dir, "big.txt");
    writeFileSync(big, "y".repeat(1000));
    const later = () => Date.now() + RACY_MS + 1000;
    const byCount = keptReads((t) => t, { max: 2, now: later });
    for (const f of files) byCount.read(f);
    assert.equal(byCount.size, 2);
    const byBytes = keptReads((t) => t, { total: 250, now: later });
    for (const f of files) byBytes.read(f);
    assert.equal(byBytes.size, 2, "two files of 100 bytes within 250");
    const bySize = keptReads((t) => t, { bytes: 500, now: later });
    bySize.read(big);
    assert.equal(bySize.size, 0);
    // What a reading holds may be weighed otherwise than its file: a head of a long SKILL.md, say.
    const byWeight = keptReads((t) => t.slice(0, 1), { total: 3, weigh: (v) => v.length, now: later });
    for (const f of [...files, big]) byWeight.read(f);
    assert.equal(byWeight.size, 3);
  });

  // (fails before: yes — as above)
  test("a reading read again is the last let go", () => {
    const dir = fresh("lru");
    const [a, b, c] = ["a", "b", "c"].map((n) => join(dir, `${n}.txt`));
    for (const f of [a, b, c]) writeFileSync(f, "x");
    let parsed = 0;
    const kept = keptReads((t) => (parsed++, t), { max: 2, now: () => Date.now() + RACY_MS + 1000 });
    kept.read(a);
    kept.read(b);
    kept.read(a);
    kept.read(c);
    assert.equal(parsed, 3);
    kept.read(a);
    assert.equal(parsed, 3, "a, read again, was kept over b");
    kept.read(b);
    assert.equal(parsed, 4, "b was let go");
  });
});

describe("what a model round reads again", () => {
  /** @type {string} */ let root;
  /** @type {string} */ let dataDir;
  /** @type {any} */ let store;
  /** @type {any} */ let plugins;
  /** @type {string} */ let skillFile;
  /** @type {string} */ let ownSkill;
  /** @type {string} */ let agents;
  before(async () => {
    root = fresh("round");
    dataDir = join(root, "data");
    // Library: a skill found on this computer, beside a folder of Filament's own skills.
    const shipped = join(root, "shipped");
    put(join(shipped, "filament-a", "SKILL.md"), "---\nname: filament-a\ndescription: One Filament ships\n---\nIts body.");
    const found = join(root, "found", "lint");
    skillFile = join(found, "SKILL.md");
    put(skillFile, "---\nname: lint\ndescription: aaaa\n---\nRun the linter.");
    utimesSync(skillFile, LONG_AGO, LONG_AGO);
    // A Library of 300 more: more than a store's readings were once kept of, so each round let go of the one it read next.
    const many = Array.from({ length: 300 }, (_, i) => {
      const dir = join(root, "found", `s-${i}`);
      put(join(dir, "SKILL.md"), `---\nname: s-${i}\ndescription: Skill ${i}\n---\nIts body.`);
      return { name: `s-${i}`, kind: "linked", from: "folder", path: dir, at: 1 };
    });
    put(join(dataDir, "skills", "skills.json"), { version: 1, skills: [{ name: "lint", kind: "linked", from: "folder", path: found, at: 1 }, ...many] });
    store = createSkillStore({ dataDir, shippedDir: shipped });
    // A plugin with a server that needs a value and a secret one.
    const src = join(root, "plugin-src");
    put(join(src, ".claude-plugin", "plugin.json"), { name: "fixture", version: "1.0.0", description: "A plugin", userConfig: { flag: { type: "string", title: "Flag", required: true }, token: { type: "string", title: "Token", sensitive: true } } });
    copyFileSync(MCP_FIXTURE, join(src, "server.mjs"));
    put(join(src, ".mcp.json"), { mcpServers: { notes: { command: NODE, args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs"], env: { FIXTURE_FLAG: "${user_config.flag}", FIXTURE_TOKEN: "${user_config.token}" } } } });
    /** @type {any} */
    const sources = { entry: (/** @type {string} */ _id, /** @type {string} */ name) => ({ market: { id: "claude/acme", name: "acme", title: "Acme" }, entry: { name, title: name, description: "", version: "", category: "", author: "", homepage: "", source: { kind: "path", path: src } } }) };
    plugins = createPlugins({ dataDir, sources });
    await plugins.install({ from: "claude/acme", name: "fixture" });
    plugins.setValues("fixture@acme", "all", { flag: "aaaa", token: "tok-1" });
    // A skill the loop's loader lists, and a project's instructions.
    ownSkill = join(root, "own", "SKILL.md");
    put(ownSkill, "---\nname: own\ndescription: aaaa\n---\nIts body.");
    utimesSync(ownSkill, LONG_AGO, LONG_AGO);
    agents = join(root, "work", "AGENTS.md");
    put(agents, "# Agents\nUse tabs.\n");
    // Every file stands as a data folder's does: changed longer ago than a stat is trusted for.
    await new Promise((r) => setTimeout(r, RACY_MS + 200));
  });

  // (fails before: yes — every look opened each skill's SKILL.md and skills.json again)
  test("Library › Skills at a chat's place: a look opens no file it read before; a SKILL.md rewritten at its size, its written time put back, is seen at the next", () => {
    const doc = { skills: { on: [{ name: "lint" }] } };
    const first = store.into(doc);
    assert.deepEqual(first.skills.yours.map((/** @type {any} */ y) => y.name), ["lint"]);
    assert.equal(first.skills.library.length, 301, "the 300 and Filament's own, off here");
    assert.deepEqual(first.skills.library.filter((/** @type {any} */ l) => l.name === "filament-a").map((/** @type {any} */ l) => l.description), ["One Filament ships"]);
    const again = opened(() => store.into(doc));
    assert.deepEqual(again.read, [], "nothing opened again");
    assert.deepEqual(again.value, first);
    writeFileSync(skillFile, "---\nname: lint\ndescription: bbbb\n---\nRun the linter.");
    utimesSync(skillFile, LONG_AGO, LONG_AGO);
    assert.equal(store.list().find((/** @type {any} */ s) => s.name === "lint").description, "bbbb");
  });

  // (fails before: yes — each round opened installed.json, values.json and secret.key for every value it opened)
  test("the plugins on at a chat's place: a round opens none of their lists nor the key again; a value set at its length is seen at once", () => {
    const doc = { plugins: { on: [{ id: "fixture@acme", hooks: false }], mcp: [] } };
    const env = () => plugins.into(doc, { project: "p1", chat: "c1", cwd: root }).plugins.mcp.find((/** @type {any} */ m) => m.name === "fixture-notes")?.env;
    assert.deepEqual([env().FIXTURE_FLAG, env().FIXTURE_TOKEN], ["aaaa", "tok-1"]);
    const again = opened(env);
    assert.equal(again.stats.filter((p) => p.endsWith("installed.json")).length, 1, "the round reads the plugin index once, including connector names");
    assert.deepEqual(again.read, [], "nothing opened again");
    plugins.setValues("fixture@acme", "all", { flag: "bbbb", token: "tok-2" });
    assert.deepEqual([env().FIXTURE_FLAG, env().FIXTURE_TOKEN], ["bbbb", "tok-2"], "its own write is read at once");
    assert.equal(loadKey(dataDir)?.length, 32);
    assert.deepEqual(opened(() => loadKey(dataDir)).read, [], "the key, read once while it stands");
  });

  // (fails before: yes — a SKILL.md whose size and written time stood was not read again, though it had changed)
  test("the loop's skills: a SKILL.md rewritten at its size, its written time put back, is read anew", () => {
    const doc = { skills: { yours: [{ name: "own", path: ownSkill }] } };
    assert.equal(loadSkills(doc).skills[0].description, "aaaa");
    assert.equal(loadSkills(doc).skills[0].description, "aaaa");
    writeFileSync(ownSkill, "---\nname: own\ndescription: bbbb\n---\nIts body.");
    utimesSync(ownSkill, LONG_AGO, LONG_AGO);
    assert.equal(statSync(ownSkill).mtimeMs, LONG_AGO * 1000, "its written time is the one it had");
    assert.equal(loadSkills(doc).skills[0].description, "bbbb");
  });

  // (fails before: yes — a turn read each instruction file again for its block, its change check and its patch)
  test("instruction files: a block built again opens none it read before; a change is read", () => {
    const work = join(root, "work");
    const doc = { instructions: { files: ["AGENTS.md"] } };
    const home = fresh("home");
    const first = instructionsBlock(doc, work, { home });
    assert.match(first.text, /Use tabs/);
    const again = opened(() => instructionsBlock(doc, work, { home }));
    assert.equal(again.read.filter((p) => p === agents).length, 0, again.read.join("\n"));
    assert.equal(again.value.hash, first.hash);
    writeFileSync(agents, "# Agents\nUse spaces.\n");
    assert.match(instructionsBlock(doc, work, { home }).text, /Use spaces/);
  });
});

describe("the session's Environment, captured beside its MCP servers' connect", () => {
  /** @type {any} */ let up;
  /** @type {any} */ let shim;
  /** @type {string} */ let base;
  /** Each capture, as it was asked: its folder, whether the MCP fixture had been asked anything yet, and whether the hook had run. @type {{ root: string, mcpAsked: boolean, hookRan: boolean }[]} */
  const captures = [];
  /** @type {Map<string, { log: string, hook: string }>} */
  const folders = new Map();
  before(async () => {
    base = fresh("env");
    up = await fakeUpstream((/** @type {any} */ call) => (call.kind === "anthropic" ? anthropicReply("ok", { model: String(call.body?.model || "") }) : undefined));
    shim = await startApp({
      memory: true,
      environment: async (/** @type {string} */ root) => {
        const f = folders.get(root);
        captures.push({ root, mcpAsked: !!f && existsSync(f.log) && readFileSync(f.log, "utf8").trim().length > 0, hookRan: !!f && existsSync(f.hook) });
        return TEST_ENVIRONMENT(root);
      },
      configure: (/** @type {any} */ cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "brain-model": { input: 1, output: 1, contextTokens: 200000 } } }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [base], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
  });

  /**
   * A chat's first turn in a folder of its own, with an MCP server that logs what it is asked: the turn's capture, the
   * last of its folder's (the sessions service weighs the loop's part with one of its own before the turn).
   * @param {string} tag @param {any} [settings]
   */
  const firstTurn = async (tag, settings = {}) => {
    const cwd = join(base, tag);
    mkdirSync(cwd, { recursive: true });
    const f = { log: join(cwd, "mcp.log"), hook: join(cwd, "hook.log") };
    folders.set(cwd, f);
    const mcp = [{ name: "notes", command: NODE, args: [MCP_FIXTURE], env: { MCP_FIXTURE_LOG: f.log }, load: "core" }];
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd, model: "agent/brain-model", preset: "plain", settings: { plugins: { mcp }, ...settings } } });
    assert.equal(r.status, 200, await r.clone().text());
    const id = String((await r.json()).id);
    const t = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "hello", stream: false } });
    assert.equal(t.status, 200, await t.clone().text());
    const turns = captures.filter((c) => c.root === cwd);
    assert.ok(turns.length >= 1, "the turn captured its folder");
    return /** @type {(typeof captures)[number]} */ (turns.at(-1));
  };

  // (fails before: yes — the capture waited for the servers to connect: they had been asked by then)
  test("a chat with no hook before its message: captured while its servers connect", async () => {
    const seen = await firstTurn("plain");
    assert.equal(seen.mcpAsked, false, "captured before the server was asked anything");
  });

  // (fails before: no — a pin: a hook that runs before the message may move what the capture reads)
  test("a chat whose prompt-submit hook runs first: captured after it, as before", async () => {
    const cwd = join(base, "hooked");
    const seen = await firstTurn("hooked", { hooks: [{ on: "prompt-submit", command: `${HOOK} record "${join(cwd, "hook.log")}"` }] });
    assert.equal(seen.hookRan, true, "the hook ran before the capture");
  });
});

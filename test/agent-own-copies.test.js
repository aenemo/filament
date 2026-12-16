// @ts-check
// u3-own: Filament's own copies of the catalogue's npm agents (Claude Code's adapter, Codex), which its updates move
// them to: a version installed into Filament's folder with no terminal (`installQuietly`, npm's stand-in on the test's
// PATH), its failure and its stop in words; the folders an update keeps (a version checked and waiting, the one moved
// from) surviving every sweep; and the card of an agent whose program is Filament's copy, here though no PATH has it.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInstalls } from "../src/adapters/agents/installs.js";
import { readTested, testedInstallable } from "../src/adapters/agents/tested.js";
import { createCodingAgents } from "../src/app/coding-agents.js";
import { npmOnPath } from "./helpers/npm-on-path.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const win = process.platform === "win32";
const CLAUDE_PKG = "@agentclientprotocol/claude-agent-acp";

/** Claude's adapter at a version, as an update installs it. @param {string} version @returns {import("../src/adapters/agents/installs.js").Installable} */
const claudeAt = (version) => ({ id: "claude-code", version, npx: { name: CLAUDE_PKG, version, args: [], env: {} }, uvx: null, binary: null });

/** @type {string} */
let root;
/** @type {() => void} */
let putBack = () => {};

before(() => {
  root = mkdtempSync(join(tmpdir(), "filament-own-copies-"));
  putBack = npmOnPath(root);
});
after(() => {
  putBack();
  removeTreeSync(root);
});

/** A throwaway installs folder. */
const fresh = () => mkdtempSync(join(root, "installed-"));
const io = (/** @type {AbortSignal} */ signal = new AbortController().signal) => ({ say: () => {}, signal });

describe("an update's install, with no terminal", () => {
  test("a catalogue agent's npm package installs quietly into a folder of its own, its command found and its receipt settled", async () => {
    // (fails before: yes — an npm install ran only in a terminal the person saw, and a catalogue agent's only for the whole computer)
    const dir = fresh();
    const ins = createInstalls({ dir });
    const p = ins.plan(claudeAt("0.100.0"));
    assert.ok(p);
    assert.equal(p.folder, join(dir, "claude-code", "0.100.0"));
    const command = await ins.installQuietly(p, io());
    assert.equal(command, win ? join(p.folder, "claude-agent-acp.cmd") : join(p.folder, "bin", "claude-agent-acp"));
    assert.equal(ins.receipt("claude-code"), null, "installed aside, nothing names it yet");
    const r = ins.settle(p);
    assert.deepEqual([r.version, r.way, r.package, r.command], ["0.100.0", "npx", CLAUDE_PKG, command]);
    assert.deepEqual(ins.receipt("claude-code")?.version, "0.100.0");
  });

  test("a failed install says npm's own words; a stopped one ends with its stop", async () => {
    // (fails before: yes — as above)
    const ins = createInstalls({ dir: fresh() });
    const p = ins.plan(claudeAt("9.9.9"));
    assert.ok(p);
    process.env.FAKE_NPM_FAIL = "1";
    try {
      await assert.rejects(ins.installQuietly(p, io()), /couldn't install it: npm ERR! 404 Not Found - GET https:\/\/registry\.npmjs\.org\/@agentclientprotocol\/claude-agent-acp/);
    } finally {
      delete process.env.FAKE_NPM_FAIL;
    }
    process.env.FAKE_NPM_WAIT = "1";
    try {
      const stop = new AbortController();
      const run = ins.installQuietly(p, io(stop.signal));
      setTimeout(() => stop.abort(new Error("Filament stops")), 600);
      await assert.rejects(run, /Filament stops/);
    } finally {
      delete process.env.FAKE_NPM_WAIT;
    }
  });
});

describe("a tested program's install, from its tree", () => {
  const SHA = (/** @type {string} */ c) => `sha512-${c.repeat(86)}==`;
  /** Claude's adapter as a release's set names it: its tree with a dependency, one nested under it, and a peer. */
  const tested = () =>
    readTested({
      agents: {
        "claude-code": {
          version: "0.114.0",
          at: "2026-12-03",
          npm: {
            package: CLAUDE_PKG,
            lock: {
              [`node_modules/${CLAUDE_PKG}`]: { version: "0.114.0", resolved: `https://registry.npmjs.org/${CLAUDE_PKG}/-/claude-agent-acp-0.114.0.tgz`, integrity: SHA("A"), dependencies: { "@anthropic-ai/claude-agent-sdk": "0.3.114" }, bin: { "claude-agent-acp": "dist/index.js" } },
              "node_modules/@anthropic-ai/claude-agent-sdk": { version: "0.3.114", resolved: "https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/claude-agent-sdk-0.3.114.tgz", integrity: SHA("B"), peerDependencies: { "@anthropic-ai/sdk": ">=0.93.0" } },
              "node_modules/@anthropic-ai/sdk": { version: "0.93.1", resolved: "https://registry.npmjs.org/@anthropic-ai/sdk/-/sdk-0.93.1.tgz", integrity: SHA("C"), peer: true },
              "node_modules/@anthropic-ai/claude-agent-sdk/node_modules/zod": { version: "3.25.76", resolved: "https://registry.npmjs.org/zod/-/zod-3.25.76.tgz", integrity: SHA("D") },
            },
          },
        },
      },
    }).agents["claude-code"];

  test("installs the tree it was tested with, by npm's ci with no scripts, its command in the folder's own node_modules", async () => {
    // (fails before: yes — a version installed with npm's `install --global <package>@<version>`, which resolves its
    // dependencies anew at each install: Claude's adapter's SDK took its peers at the newest that matched, never the
    // tree a release was tested with)
    const dir = fresh();
    const ins = createInstalls({ dir });
    const t = tested();
    const p = ins.plan(/** @type {any} */ (testedInstallable(t)), { scripts: false });
    assert.ok(p);
    const folder = join(dir, "claude-code", "0.114.0");
    // (fails before: yes — the review of 0.9.87: the person's own `legacy-peer-deps` or `omit` reached npm's `ci`, which
    // could leave the tree's peers or optional packages out of what was tested whole)
    const whole = ["--legacy-peer-deps=false", "--include=optional", "--include=peer"];
    assert.deepEqual([p.folder, p.argv], [folder, ["npm", "ci", "--prefix", folder, "--ignore-scripts", "--no-audit", "--no-fund", ...whole]], "its folder named, so its line installs there from any shell");
    const log = join(root, "npm-ci.jsonl");
    process.env.FAKE_NPM_LOG = log;
    /** @type {string} */
    let command;
    try {
      command = await ins.installQuietly(p, io());
    } finally {
      delete process.env.FAKE_NPM_LOG;
    }
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((r) => [r.argv, r.cwd]), [[p.argv.slice(1), p.folder]]);
    const wrote = JSON.parse(readFileSync(join(p.folder, "package-lock.json"), "utf8"));
    assert.deepEqual(wrote.packages[""], { name: "filament-agent-claude-code", version: "0.0.0", dependencies: { [CLAUDE_PKG]: "0.114.0" } });
    assert.deepEqual(Object.fromEntries(Object.entries(wrote.packages).filter(([k]) => k)), t.npm?.lock, "the tree whole, as the set names it");
    for (const folder of Object.keys(wrote.packages).filter(Boolean)) assert.ok(existsSync(join(p.folder, folder, "package.json")), folder);
    assert.equal(command, join(p.folder, "node_modules", ".bin", win ? "claude-agent-acp.cmd" : "claude-agent-acp"));
    assert.equal(ins.found(p), command, "a look finds it there too");
    const r = ins.settle(p);
    assert.deepEqual([r.version, r.way, r.package, r.command], ["0.114.0", "npx", CLAUDE_PKG, command]);
  });

  test("a tested tree's failed install says npm's own words", async () => {
    // (fails before: yes — as above)
    const ins = createInstalls({ dir: fresh() });
    const p = ins.plan(/** @type {any} */ (testedInstallable(tested())));
    assert.ok(p);
    process.env.FAKE_NPM_FAIL = "1";
    try {
      await assert.rejects(ins.installQuietly(p, io()), /couldn't install it: npm ERR! 404 Not Found - GET https:\/\/registry\.npmjs\.org\/@agentclientprotocol\/claude-agent-acp\/-\/claude-agent-acp-0\.114\.0\.tgz/);
    } finally {
      delete process.env.FAKE_NPM_FAIL;
    }
  });
});

describe("the folders an update keeps", () => {
  test("a version waiting and the one moved from survive dropOthers and the start's sweep; the rest go", async () => {
    // (fails before: yes — every folder but the receipt's went at the next start or install, a checked update's and the
    // one to put back among them)
    const dir = fresh();
    /** @type {Record<string, string[]>} */
    const keeps = { "claude-code": ["0.100.0", "0.93.0"], codex: ["0.172.0"] };
    const ins = createInstalls({ dir, kept: (id) => keeps[id] || [] });
    for (const f of ["claude-code/0.93.0", "claude-code/0.99.0", "claude-code/0.100.0", "claude-code/0.101.0", "codex/0.172.0", "codex/0.170.0", "ghost/1.0.0"]) mkdirSync(join(dir, f), { recursive: true });
    const command = join(dir, "claude-code", "0.101.0", "claude-agent-acp.cmd");
    writeFileSync(command, "");
    writeFileSync(join(dir, "claude-code", "install.json"), JSON.stringify({ id: "claude-code", version: "0.101.0", way: "npx", package: CLAUDE_PKG, command, args: [], env: {}, at: 1 }));
    assert.deepEqual(await ins.dropOthers("claude-code"), []);
    assert.deepEqual(readdirSync(join(dir, "claude-code")).sort(), ["0.100.0", "0.101.0", "0.93.0", "install.json"]);
    // Codex has no receipt yet: its first update waits in its folder, which the start keeps; a stray version goes.
    await ins.sweep();
    assert.deepEqual([existsSync(join(dir, "codex", "0.172.0")), existsSync(join(dir, "codex", "0.170.0")), existsSync(join(dir, "ghost"))], [true, false, false]);
    keeps.codex = [];
    await ins.sweep();
    assert.equal(existsSync(join(dir, "codex")), false, "kept no more: an agent with no receipt goes whole");
  });
});

describe("the card of an agent run from Filament's own copy", () => {
  test("Claude Code with no adapter on the PATH is here where its program is Filament's copy", () => {
    // (fails before: yes — the card read the PATH alone, so an agent moved to Filament's copy read missing once its
    // global install went)
    const dir = fresh();
    const ins = createInstalls({ dir });
    const noop = () => {};
    const agents = createCodingAgents({
      config: /** @type {any} */ ({ get: () => ({ upstreams: [] }) }),
      destinationFor: () => ({ agent: { running: () => false } }),
      terminal: { create: () => ({ id: "t" }), kill: () => true },
      registry: /** @type {any} */ ({ view: () => ({ agents: [], at: 0, asking: false, error: null }), iconOf: () => null, stale: () => false, refresh: async () => {} }),
      installs: ins,
      models: { askAgent: async () => {}, listed: () => null, discoveryOf: () => null },
      logins: { cancelSignIn: async () => false },
      profileOf: () => null,
      publish: noop,
      log: noop,
    });
    const claude = () => agents.list().entries.find((e) => e.id === "claude-code");
    assert.equal(claude()?.state, "missing");
    const command = join(dir, "claude-code", "0.100.0", "claude-agent-acp.cmd");
    mkdirSync(join(dir, "claude-code", "0.100.0"), { recursive: true });
    writeFileSync(command, "");
    writeFileSync(join(dir, "claude-code", "install.json"), JSON.stringify({ id: "claude-code", version: "0.100.0", way: "npx", package: CLAUDE_PKG, command, args: [], env: {}, at: 1 }));
    assert.equal(claude()?.state, "ready");
  });
});

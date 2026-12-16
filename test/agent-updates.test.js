// @ts-check
// u3-updater: Filament's vetted updates of its agents' programs (app/agent-updates.js). A newer release — npm's latest
// below the catalogue's hold, never a pre-release or a deprecated one; Google's feed's for Antigravity —, known for two
// days, installed aside with no terminal and no install scripts (npm's stand-in on the PATH, a download from a fetch of
// the test's own), checked (a stand-in for the offline check, which test/agent-check.test.js holds to its steps), and
// moved to only once no turn runs on the agent and nobody has used it for an hour; a move that can't be made undone; a
// version that failed kept so — tried again where it may pass at another try —; the switch and FILAMENT_AGENT_UPDATES=0
// keeping the looks off while the card's Update still runs; an install from the card and an update never at once; an
// account on a program the person named left alone; what waits surviving a restart — checked again under another
// Filament —, its folder every sweep; Filament's stop; and the bridges saying when an agent was last used. u3-rollback:
// a version moved to that fails to start twice before its first good start put back once no turn runs, never moved to
// again; the card's Put back; the accounts moved back; and the bridges saying how each start went.
import "./helpers/clean-env.js";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultConfig } from "../src/config.js";
import { KNOWN_AGENTS, agentTitle, catalogueUpstream, installCommand } from "../src/core/catalogues.js";
import { createInstalls } from "../src/adapters/agents/installs.js";
import { NPM_REGISTRY, newestRelease } from "../src/adapters/agents/npm-versions.js";
import { platformTarget } from "../src/adapters/agents/registry.js";
import { readTested, testedHash } from "../src/adapters/agents/tested.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { CodexBridge } from "../src/adapters/agents/codex/bridge.js";
import { createAgyFeed, feedTarget, withAgyFeed } from "../src/adapters/agents/agy-feed.js";
import { LOOK_EVERY_MS, QUIET_MS, READ_AGAIN_MS, SETTLE_MS, TRIES, createAgentUpdates } from "../src/app/agent-updates.js";
import { createCodingAgents } from "../src/app/coding-agents.js";
import { npmOnPath } from "./helpers/npm-on-path.js";
import { until } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const win = process.platform === "win32";
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const CLAUDE_PKG = "@agentclientprotocol/claude-agent-acp";
const LATEST_URL = `${NPM_REGISTRY}/@agentclientprotocol%2Fclaude-agent-acp/latest`;
const DOC_URL = `${NPM_REGISTRY}/@agentclientprotocol%2Fclaude-agent-acp`;
const SHORT_DOC = "application/vnd.npm.install-v1+json";
/** Claude's adapter's releases as npm lists them: its latest past the hold (`HOLD`), previews among them. */
const VERSIONS = ["0.93.0", "0.99.0", "0.100.0", "0.100.1-preview.1", "0.101.0", "0.113.0", "0.113.1-preview.3"];
const AGY_ARGS = KNOWN_AGENTS.find((a) => a.id === "antigravity-acp")?.args || [];
/**
 * A hold on Claude's adapter, as the catalogue holds an agent's program past a change of it Filament doesn't handle
 * yet: none is held today, so this file's catalogue holds Claude's from 0.101.0 for its tests of the hold.
 */
const HOLD = { from: "0.101.0", why: "a change of it Filament doesn't handle yet" };
const CLAUDE_AGENT = /** @type {any} */ (KNOWN_AGENTS.find((a) => a.id === "claude-code"));
/** Claude's hold as the catalogue has it, before this file's. */
const HELD_AT_LOAD = CLAUDE_AGENT.updateHold ?? null;

/** @type {string} */
let root;
/** @type {() => void} */
let putBack = () => {};
before(() => {
  root = mkdtempSync(join(tmpdir(), "filament-agent-updates-"));
  putBack = npmOnPath(root);
  CLAUDE_AGENT.updateHold = HOLD;
});
after(() => {
  if (HELD_AT_LOAD) CLAUDE_AGENT.updateHold = HELD_AT_LOAD;
  else delete CLAUDE_AGENT.updateHold;
  putBack();
  removeTreeSync(root);
});

/**
 * An updater over a folder of its own, with Settings › Coding agents' entry for one agent (its account running
 * `command`), npm's registry and Google's bucket stood in for by a fetch that keeps what it was asked (`gate`: npm's
 * answer waits for it), and a check that passes or fails as `verdict` says. `make` starts another Filament on the same
 * folder. `registry`: the registry read, in place of one that lists `feed` as it stands. `newest`: the second switch,
 * on unless said (the tests of a newer release past the tested one); `tested`: the agents' programs this Filament was
 * tested with (none unless said, whatever the build's own set names), `state.tested` from then on.
 * @param {{ id?: string, runs?: string, installed?: string | null, command?: string, latest?: string, feed?: any[],
 *   files?: Record<string, Buffer>, verdict?: (v: string) => any, auto?: boolean, newest?: boolean, env?: Record<string, string>,
 *   gate?: Promise<void>, registry?: any, tested?: import("../src/adapters/agents/tested.js").TestedSet }} [o]
 */
function setup({ id = "claude-code", runs = "0.93.0", installed = null, command = "claude-agent-acp", latest = "0.113.0", feed = [], files = {}, verdict = () => ({ ok: true }), auto = true, newest = true, env = {}, gate = Promise.resolve(), registry = null, tested = { agents: {} } } = {}) {
  const dir = mkdtempSync(join(root, "agents-"));
  /** @type {ReturnType<typeof createAgentUpdates>} */
  let updates;
  const cfg = { codingAgents: { autoUpdate: auto, newest }, upstreams: [{ id, type: id === "codex" ? "codex" : "acp", acp: { command } }] };
  const state = { runs, installed, latest, running: false, lastUsed: 0, installing: false, verdict, failMove: false, failBack: false, was: "", npmDown: false, tested, moveGate: Promise.resolve() };
  /** @type {{ id: string, version: string, command: string }[]} */
  const moves = [];
  /** @type {{ id: string, receipt: string | null, from: string | null, upstreams: any }[]} */
  const backs = [];
  /** @type {{ version: string, command: string, args: string[] }[]} */
  const checks = [];
  /** @type {{ url: string, accept: string | null }[]} */
  const asked = [];
  /** What the updater said in the log. @type {string[]} */
  const logs = [];
  let clock = 1_800_000_000_000;
  /** @param {any} url @param {any} [init] */
  const get = async (url, init = {}) => {
    const u = String(url);
    asked.push({ url: u, accept: init.headers?.accept ?? null });
    if (state.npmDown && u.startsWith(NPM_REGISTRY)) return new Response("down", { status: 503 });
    if (u === LATEST_URL) {
      await gate;
      return new Response(JSON.stringify({ name: CLAUDE_PKG, version: state.latest }));
    }
    if (u === DOC_URL) return new Response(JSON.stringify({ name: CLAUDE_PKG, "dist-tags": { latest: state.latest }, versions: Object.fromEntries(VERSIONS.map((v) => [v, {}])) }));
    const body = files[u];
    return body ? new Response(new Uint8Array(body)) : new Response("not found", { status: 404 });
  };
  const installs = createInstalls({ dir: join(dir, "installed"), fetch: /** @type {any} */ (get), kept: (x) => updates.kept(x) });
  const agents = {
    entry: (/** @type {string} */ x) =>
      x === id
        ? /** @type {any} */ ({ id, name: agentTitle(KNOWN_AGENTS.find((a) => a.id === id)), upstreams: [id], state: "connected", gone: false, runs: id === "antigravity-acp" ? null : state.runs, installed: state.installed ? { version: state.installed, at: 1 } : null, changed: null })
        : null,
    installing: () => state.installing,
    // As app/coding-agents.js moves them: the folders of its versions nothing keeps deleted.
    moveTo: async (/** @type {string} */ x, /** @type {any} */ r) => {
      await state.moveGate;
      if (state.failMove) throw new Error("the change would leave an invalid configuration");
      moves.push({ id: x, version: r.version, command: r.command });
      cfg.upstreams[0].acp.command = r.command;
      state.was = id === "antigravity-acp" ? String(state.installed) : state.runs;
      if (id === "antigravity-acp") state.installed = r.version;
      else state.runs = r.version;
      await installs.dropOthers(x);
    },
    moveBack: async (/** @type {string} */ x, /** @type {any} */ back) => {
      if (state.failBack) throw new Error("the change would leave an invalid configuration");
      backs.push({ id: x, receipt: back.receipt?.version ?? null, from: back.from.version, upstreams: back.upstreams });
      if (cfg.upstreams[0].acp.command === back.from.command) cfg.upstreams[0].acp.command = back.upstreams[id]?.command ?? back.receipt?.command;
      if (id === "antigravity-acp") state.installed = state.was;
      else state.runs = state.was;
    },
  };
  const make = (filament = "0.9.86") =>
    (updates = createAgentUpdates({
      dir,
      config: /** @type {any} */ ({ get: () => cfg }),
      destinationFor: () => ({ agent: { running: () => state.running, lastUsedOf: () => state.lastUsed } }),
      installs,
      registry: registry || { view: () => ({ agents: feed }), refresh: async () => {} },
      agents,
      check: /** @type {any} */ (async (/** @type {any} */ o) => {
        checks.push({ version: o.version, command: o.command, args: o.args });
        return { version: o.version, ms: 1, ...state.verdict(o.version) };
      }),
      fetch: /** @type {any} */ (get),
      tested: () => state.tested,
      filament,
      publish: () => {},
      log: (_level, msg) => void logs.push(msg),
      env,
      now: () => clock,
    }));
  make();
  const t = {
    dir,
    installs,
    cfg,
    state,
    moves,
    backs,
    checks,
    asked,
    logs,
    make,
    get updates() {
      return updates;
    },
    now: () => clock,
    /** @param {number} ms */
    advance: (ms) => void (clock += ms),
    /** A look that first sees a release, and the one two days on that may install it. */
    async lookSettled() {
      await updates.lookAll();
      clock += SETTLE_MS;
      await updates.lookAll();
    },
  };
  return t;
}
/** Where npm's stand-in puts Claude's adapter's command in a version's folder. @param {string} dir @param {string} version */
const claudeAt = (dir, version) => join(dir, "installed", "claude-code", version, win ? "claude-agent-acp.cmd" : join("bin", "claude-agent-acp"));

describe("a newer release, installed aside, checked, moved to at a quiet hour", () => {
  test("Claude's adapter: the newest release below the hold, never a preview, known two days, moves once no turn runs and nobody used it for an hour", async () => {
    // (fails before: yes — no updater: an agent's program changed only at the person's Update, unchecked, for the whole computer)
    const t = setup();
    await t.updates.lookAll();
    assert.deepEqual(t.asked, [{ url: LATEST_URL, accept: null }, { url: DOC_URL, accept: SHORT_DOC }], "npm's short document read only as its latest is past the hold");
    assert.deepEqual(t.checks, [], "first seen now: not installed yet");
    t.advance(SETTLE_MS - 60_000);
    await t.updates.lookAll();
    assert.deepEqual(t.checks, [], "not two days yet");
    t.advance(60_000);
    t.state.lastUsed = t.now() - 10 * 60_000;
    await t.updates.lookAll();
    assert.deepEqual(t.checks, [{ version: "0.100.0", command: claudeAt(t.dir, "0.100.0"), args: [] }]);
    assert.deepEqual(t.updates.of("claude-code")?.waiting, { version: "0.100.0", asked: false });
    assert.equal(t.installs.receipt("claude-code"), null, "installed aside: nothing runs it yet");
    assert.deepEqual(t.moves, [], "used ten minutes ago: its chats' prompt caches still stand");
    t.advance(49 * 60_000);
    await t.updates.moveWaiting();
    assert.deepEqual(t.moves, [], "fifty-nine minutes");
    t.advance(2 * 60_000);
    t.state.running = true;
    await t.updates.moveWaiting();
    assert.deepEqual(t.moves, [], "never under a running turn");
    t.state.running = false;
    await t.updates.moveWaiting();
    assert.deepEqual(t.moves, [{ id: "claude-code", version: "0.100.0", command: claudeAt(t.dir, "0.100.0") }]);
    assert.equal(t.installs.receipt("claude-code")?.version, "0.100.0");
    const v = t.updates.of("claude-code");
    assert.deepEqual([v?.waiting, v?.moved, v?.previous], [null, { version: "0.100.0", from: "0.93.0", at: t.now(), command: claudeAt(t.dir, "0.100.0"), proven: false, failures: 0, why: null, due: false }, "0.93.0"]);
    // What its account ran is kept to put back: the program installed for the whole computer, by its name.
    const kept = JSON.parse(readFileSync(join(t.dir, "updates.json"), "utf8")).agents["claude-code"].previous;
    assert.deepEqual(kept, { version: "0.93.0", receipt: null, upstreams: { "claude-code": { command: "claude-agent-acp", args: null } } });
    await t.updates.lookAll();
    assert.equal(t.checks.length, 1, "nothing newer below the hold: nothing more installed");
  });

  test("as the catalogue stands, Claude's adapter is held nowhere: its newest release is npm's latest, its idle compaction kept off from 0.106.0", async () => {
    // (fails before: yes — u3-claude-idle: the catalogue held it below 0.101.0, whose idle compaction Filament couldn't keep off)
    assert.deepEqual([HELD_AT_LOAD, CLAUDE_AGENT.idleOffFrom], [null, "0.106.0"]);
    delete CLAUDE_AGENT.updateHold;
    try {
      const t = setup();
      await t.lookSettled();
      assert.deepEqual([t.asked.every((a) => a.url === LATEST_URL), t.checks.map((c) => c.version)], [true, ["0.113.0"]]);
    } finally {
      CLAUDE_AGENT.updateHold = HOLD;
    }
  });

  test("a version that fails its check is said and left; tried again only by another Filament or the card's Update", async () => {
    // (fails before: yes — as above)
    const t = setup({ latest: "0.100.0", verdict: () => ({ ok: false, step: "mcp", why: "its model never heard the tool's answer", slow: false }) });
    await t.lookSettled();
    assert.ok(t.asked.every((a) => a.url === LATEST_URL), "a latest below the hold is the one: no short document read");
    assert.deepEqual(t.updates.of("claude-code")?.failed, { version: "0.100.0", step: "mcp", why: "its model never heard the tool's answer", at: t.now(), again: false });
    assert.equal(t.updates.of("claude-code")?.waiting, null);
    assert.equal(existsSync(join(t.dir, "installed", "claude-code", "0.100.0")), false, "its folder goes");
    await t.updates.lookAll();
    assert.equal(t.checks.length, 1, "not again under the same Filament");
    t.make("0.9.87");
    await t.updates.lookAll();
    assert.equal(t.checks.length, 2, "another Filament checks it again");
    // The card's Update checks it again whatever came before, and moves at once where no turn runs.
    t.state.verdict = () => ({ ok: true });
    await t.updates.update("claude-code");
    assert.equal(t.checks.length, 3);
    assert.deepEqual(t.moves.map((m) => m.version), ["0.100.0"]);
    assert.equal(t.updates.of("claude-code")?.failed, null);
  });

  test("an install that fails, and a check that runs out of time, are tried again at later looks, three times under one Filament", async () => {
    // (fails before: yes — as above)
    const t = setup({ latest: "0.100.0" });
    const npmLog = join(t.dir, "npm.jsonl");
    process.env.FAKE_NPM_LOG = npmLog;
    process.env.FAKE_NPM_FAIL = "1";
    try {
      await t.lookSettled();
      const failed = t.updates.of("claude-code")?.failed;
      assert.deepEqual([failed?.step, failed?.again], ["install", true]);
      assert.match(String(failed?.why), /couldn't install it: npm ERR! 404 Not Found/);
      for (let i = 0; i < TRIES; i++) await t.updates.lookAll();
    } finally {
      delete process.env.FAKE_NPM_FAIL;
      delete process.env.FAKE_NPM_LOG;
    }
    const runs = readFileSync(npmLog, "utf8").trim().split("\n").map((l) => JSON.parse(l).argv);
    assert.equal(runs.length, TRIES, "tried again at the next looks, then no more under this Filament");
    assert.ok(runs.every((argv) => argv.includes("--ignore-scripts")), "none of the packages' own install scripts runs");
    assert.equal(t.updates.of("claude-code")?.failed?.again, false);
    assert.deepEqual(t.checks, []);
    const slow = setup({ latest: "0.100.0", verdict: () => ({ ok: false, step: "session", why: "its session took longer than 120 s", slow: true }) });
    await slow.lookSettled();
    assert.equal(slow.updates.of("claude-code")?.failed?.again, true);
    await slow.updates.lookAll();
    await slow.updates.lookAll();
    await slow.updates.lookAll();
    assert.equal(slow.checks.length, TRIES);
  });

  test("a move the configuration refuses leaves the receipt and the accounts as they were, and is tried again", async () => {
    // (fails before: yes — as above)
    const t = setup({ latest: "0.100.0" });
    t.state.failMove = true;
    await t.lookSettled();
    assert.equal(t.installs.receipt("claude-code"), null, "no receipt names a version its accounts don't run");
    assert.deepEqual([t.updates.of("claude-code")?.failed?.step, t.updates.of("claude-code")?.failed?.again, t.updates.of("claude-code")?.waiting], ["move", true, null]);
    t.state.failMove = false;
    await t.updates.lookAll();
    assert.deepEqual(t.moves.map((m) => m.version), ["0.100.0"]);
    assert.equal(t.installs.receipt("claude-code")?.version, "0.100.0");
  });

  test("Filament's stop ends an install under way, and keeps a look that was still asking npm from starting one", async () => {
    // (fails before: yes — as above)
    const s = setup({ latest: "0.100.0" });
    process.env.FAKE_NPM_WAIT = "1";
    try {
      await s.updates.lookAll();
      s.advance(SETTLE_MS);
      const look = s.updates.lookAll();
      await new Promise((r) => setTimeout(r, 600));
      assert.equal(s.updates.of("claude-code")?.checking, "0.100.0");
      s.updates.stop();
      await look;
    } finally {
      delete process.env.FAKE_NPM_WAIT;
    }
    const v = s.updates.of("claude-code");
    assert.deepEqual([v?.checking, v?.failed, v?.waiting, s.checks.length], [null, null, null, 0]);
    /** @type {() => void} */
    let answer = () => {};
    const t = setup({ latest: "0.100.0", gate: new Promise((r) => (answer = () => r())) });
    const asked = t.updates.update("claude-code");
    await new Promise((r) => setTimeout(r, 50));
    t.updates.stop();
    answer();
    await asked;
    assert.deepEqual([t.updates.of("claude-code")?.checking, t.checks.length, existsSync(join(t.dir, "installed", "claude-code", "0.100.0"))], [null, 0, false]);
  });
});

describe("what keeps the looks off, and what Filament leaves alone", () => {
  test("the switch off, or FILAMENT_AGENT_UPDATES=0: nothing looked for and what waited forgotten; the card's Update runs and moves as soon as no turn runs", async () => {
    // (fails before: yes — as above)
    const off = setup({ auto: false });
    await off.updates.lookAll();
    const envOff = setup({ env: { FILAMENT_AGENT_UPDATES: "0" } });
    await envOff.updates.lookAll();
    assert.deepEqual([off.asked, envOff.asked], [[], []]);
    off.state.running = true;
    await off.updates.update("claude-code");
    assert.deepEqual(off.updates.of("claude-code")?.waiting, { version: "0.100.0", asked: true }, "asked: taken however new");
    assert.equal(off.moves.length, 0, "a turn runs");
    off.state.running = false;
    off.state.lastUsed = off.now();
    await off.updates.moveWaiting();
    assert.deepEqual(off.moves.map((m) => m.version), ["0.100.0"], "asked for: no quiet hour, whatever the switch");
    // A version that waits by the looks' own find is forgotten once the switch goes off, its folder with it.
    const t = setup({ latest: "0.100.0" });
    t.state.lastUsed = t.now() + SETTLE_MS;
    await t.lookSettled();
    assert.equal(t.updates.of("claude-code")?.waiting?.version, "0.100.0");
    t.cfg.codingAgents.autoUpdate = false;
    await t.updates.moveWaiting();
    assert.deepEqual([t.updates.of("claude-code")?.waiting, existsSync(join(t.dir, "installed", "claude-code", "0.100.0")), t.moves.length], [null, false, 0]);
  });

  test("an install from the agent's card and an update never run at once", async () => {
    // (fails before: yes — as above)
    const t = setup({ latest: "0.100.0" });
    t.state.installing = true;
    t.state.lastUsed = t.now() + SETTLE_MS;
    await t.lookSettled();
    assert.deepEqual([t.checks.length, t.updates.of("claude-code")?.checking], [0, null], "no update beside the card's install");
    t.state.installing = false;
    await t.updates.lookAll();
    assert.equal(t.updates.of("claude-code")?.waiting?.version, "0.100.0");
    t.state.installing = true;
    t.state.lastUsed = 0;
    await t.updates.moveWaiting();
    assert.equal(t.moves.length, 0, "nor a move");
    // And the card refuses its install while Filament checks a newer version.
    const dir = mkdtempSync(join(root, "card-"));
    let view = viewOf({ checking: "0.100.0" });
    const agents = cardAgents(createInstalls({ dir }), { updates: { of: () => view, update: async () => {} } });
    await assert.rejects(agents.install("claude-code"), /Filament is checking a newer version of Claude Code: install it once that ends/);
    // (fails before: yes — a check readying the next Filament's program was said as this one's)
    view = viewOf({ checking: "0.100.0", checkingFor: "0.9.88" });
    await assert.rejects(agents.install("claude-code"), /Filament is checking a newer version of Claude Code for Filament 0\.9\.88: install it once that ends/);
  });

  test("an account running a program the person named themselves is left as it is", async () => {
    // (fails before: yes — as above)
    const t = setup({ command: win ? "D:\\tools\\claude-agent-acp.cmd" : "/opt/tools/claude-agent-acp" });
    await t.lookSettled();
    await t.updates.update("claude-code");
    assert.deepEqual([t.asked, t.checks, t.moves], [[], [], []]);
  });

  test("a version waiting survives a restart — not past an hour from the start —, and its folder every sweep; under another Filament it is checked again", async () => {
    // (fails before: yes — as above)
    const t = setup();
    t.state.lastUsed = t.now() + SETTLE_MS;
    await t.lookSettled();
    t.state.lastUsed = 0;
    t.make();
    assert.deepEqual(t.updates.of("claude-code")?.waiting, { version: "0.100.0", asked: false });
    await t.installs.sweep();
    assert.ok(existsSync(claudeAt(t.dir, "0.100.0")));
    await t.updates.moveWaiting();
    assert.equal(t.moves.length, 0, "a chat used before the start may hold its cache still");
    t.make("0.9.87");
    assert.equal(t.updates.of("claude-code")?.waiting, null, "passed under another Filament: checked again by this one");
    await t.installs.sweep();
    assert.equal(existsSync(join(t.dir, "installed", "claude-code", "0.100.0")), false);
  });
});

describe("Antigravity, from Google's feed", () => {
  test("its newer release is downloaded aside, checked and moved to; the version it ran is kept to put back", async () => {
    // (fails before: yes — as above)
    const target = platformTarget(process.platform, process.arch);
    assert.ok(target);
    const cmd = win ? "agy.exe" : "antigravity";
    const bytes = Buffer.from("agy 1.5.18");
    const archive = `https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.18/${target}/${cmd}`;
    const program = { archive, cmd, args: [...AGY_ARGS], env: { AGY_CLI_DISABLE_AUTO_UPDATE: "1" }, sha256: null, sha512: createHash("sha512").update(bytes).digest("hex"), from: "Google's release feed" };
    const feed = [{ id: "antigravity-acp", name: "Google Antigravity", version: "1.5.18", description: "", authors: [], npx: null, uvx: null, binary: { [target]: program } }];
    const t = setup({ id: "antigravity-acp", runs: "", installed: "1.5.15", feed, files: { [archive]: bytes } });
    // What Filament installed of it before: 1.5.15, its account running it.
    const was = join(t.dir, "installed", "antigravity-acp", "1.5.15", "program", cmd);
    mkdirSync(join(was, ".."), { recursive: true });
    writeFileSync(was, "agy 1.5.15");
    writeFileSync(join(t.dir, "installed", "antigravity-acp", "install.json"), JSON.stringify({ id: "antigravity-acp", version: "1.5.15", way: "binary", package: "x", command: was, args: [...AGY_ARGS], env: {}, at: 1 }));
    t.cfg.upstreams[0].acp.command = was;
    await t.lookSettled();
    assert.equal(t.updates.of("antigravity-acp")?.failed, null);
    const now = join(t.dir, "installed", "antigravity-acp", "1.5.18", "program", cmd);
    assert.deepEqual(t.checks, [{ version: "1.5.18", command: now, args: [...AGY_ARGS] }]);
    assert.deepEqual(t.moves, [{ id: "antigravity-acp", version: "1.5.18", command: now }], "nobody used it since the start, two days ago");
    assert.equal(t.updates.of("antigravity-acp")?.previous, "1.5.15");
    // The version moved from stays, to put back; another goes.
    mkdirSync(join(t.dir, "installed", "antigravity-acp", "1.5.10"));
    await t.installs.dropOthers("antigravity-acp");
    assert.deepEqual(readdirSync(join(t.dir, "installed", "antigravity-acp")).sort(), ["1.5.15", "1.5.18", "install.json"]);
    // Put back on its card: refused where that program is gone, or where the configuration refuses the change — the
    // receipt then the moved-to version's still —; else its receipt as it was, its account on it, 1.5.18's folder gone.
    // (fails before: yes — nothing put a version back)
    rmSync(was);
    await assert.rejects(t.updates.putBack("antigravity-acp"), (/** @type {any} */ e) => e.status === 400 && e.message === "Antigravity 1.5.15 isn't on this computer any more");
    writeFileSync(was, "agy 1.5.15");
    t.state.failBack = true;
    await assert.rejects(t.updates.putBack("antigravity-acp"), /invalid configuration/);
    assert.equal(t.installs.receipt("antigravity-acp")?.version, "1.5.18");
    t.state.failBack = false;
    await t.updates.putBack("antigravity-acp");
    assert.equal(t.installs.receipt("antigravity-acp")?.command, was);
    assert.deepEqual(t.backs, [{ id: "antigravity-acp", receipt: "1.5.15", from: "1.5.18", upstreams: { "antigravity-acp": { command: was, args: null } } }]);
    assert.equal(t.cfg.upstreams[0].acp.command, was);
    assert.deepEqual(readdirSync(join(t.dir, "installed", "antigravity-acp")).sort(), ["1.5.15", "install.json"]);
  });

  // (fails before: yes — the outside review's #23: a read of Google's feed that failed was swallowed, and its stale
  // copy's version kept as just read: the card said nothing of it, and it was not read again for six hours)
  test("a read of Google's feed that fails is said on the card, the last newest kept as read when it was, and read again ten minutes on", async () => {
    const release = { version: "1.5.18", url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.18/agy.exe", sha512: "a".repeat(128) };
    /** @type {any} */
    let answer = release;
    /** @type {string[]} */
    const asked = [];
    /** @type {ReturnType<typeof setup>} */
    let t;
    const feed = createAgyFeed({
      dir: mkdtempSync(join(root, "feed-")),
      fetch: /** @type {any} */ (async (/** @type {any} */ url) => (asked.push(String(url)), typeof answer === "number" ? new Response("no", { status: answer }) : new Response(JSON.stringify(answer)))),
      now: () => t.now(),
    });
    const registry = withAgyFeed({ view: () => ({ at: 1, agents: [], asking: false, error: null }), refresh: async () => {}, stale: () => false, iconOf: () => null }, feed);
    t = setup({ id: "antigravity-acp", runs: "", installed: "1.5.15", command: "agy", registry, auto: false });
    const id = "antigravity-acp";
    await t.updates.readIfStale();
    const readAt = t.updates.of(id)?.readAt;
    assert.deepEqual([t.updates.of(id)?.newest, t.updates.of(id)?.unread, readAt, asked.length], ["1.5.18", null, t.now(), 1]);
    t.advance(LOOK_EVERY_MS);
    answer = 503;
    await t.updates.readIfStale();
    const v = t.updates.of(id);
    assert.deepEqual([v?.newest, v?.readAt, v?.unread, asked.length], ["1.5.18", readAt, "Google's release feed couldn't be read (it answered 503)", 2]);
    t.advance(READ_AGAIN_MS - 1000);
    await t.updates.readIfStale();
    assert.equal(asked.length, 2, "not ten minutes yet");
    t.advance(1000);
    answer = { ...release, version: "1.5.20" };
    await t.updates.readIfStale();
    assert.deepEqual([t.updates.of(id)?.newest, t.updates.of(id)?.unread, asked.length], ["1.5.20", null, 3]);
  });

  // (fails before: yes — the outside review's #10: the programs kept with a version waiting were taken as written)
  test("a version waiting, read back, is kept only where each of its programs is at an https address", () => {
    const t = setup({ id: "antigravity-acp", runs: "", installed: "1.5.15", command: "agy" });
    /** @param {string} archive */
    const waiting = (archive) => {
      const binary = { [String(platformTarget(process.platform, process.arch))]: { archive, cmd: "agy.exe", args: [], env: {}, sha256: null, sha512: "a".repeat(128) } };
      const next = { version: "1.5.18", installable: { id: "antigravity-acp", version: "1.5.18", npx: null, uvx: null, binary }, asked: false };
      writeFileSync(join(t.dir, "updates.json"), JSON.stringify({ agents: { "antigravity-acp": { checked: { "1.5.18": { ok: true, at: 1, filament: "0.9.86" } }, next } } }));
      t.make();
      return t.updates.of("antigravity-acp")?.waiting;
    };
    assert.deepEqual(waiting("https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.18/agy.exe"), { version: "1.5.18", asked: false });
    assert.equal(waiting("http://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.18/agy.exe"), null);
  });
});

describe("a version moved to that fails to start, put back", () => {
  test("two failed starts before its first good one put it back once no turn runs, across a restart; never moved to again", async () => {
    // (fails before: yes — a moved-to version whose program never started stayed, each chat on it failing)
    const t = setup({ latest: "0.100.0" });
    await t.lookSettled();
    const command = claudeAt(t.dir, "0.100.0");
    assert.deepEqual(t.moves.map((m) => m.version), ["0.100.0"]);
    t.updates.started("claude-code", { ok: false, command: "claude-agent-acp", why: "spawn ENOENT" });
    t.updates.started("claude-code", { ok: false, command: "claude-agent-acp", why: "spawn ENOENT" });
    assert.equal(t.updates.of("claude-code")?.moved?.failures, 0, "another program's starts count nothing");
    t.updates.started("claude-code", { ok: false, command, why: "the agent's process exited during initialize" });
    t.make();
    assert.deepEqual([t.updates.of("claude-code")?.moved?.failures, t.updates.of("claude-code")?.moved?.why], [1, "the agent's process exited during initialize"], "kept across a restart");
    t.state.running = true;
    t.updates.started("claude-code-2", { ok: false, command, why: "Invalid params" });
    await t.updates.moveWaiting();
    assert.deepEqual(t.backs, [], "never under a running turn");
    t.state.running = false;
    await t.updates.moveWaiting();
    assert.deepEqual(t.backs, [{ id: "claude-code", receipt: null, from: "0.100.0", upstreams: { "claude-code": { command: "claude-agent-acp", args: null } } }]);
    assert.equal(t.installs.receipt("claude-code"), null, "the program installed for the whole computer, as before");
    assert.equal(t.cfg.upstreams[0].acp.command, "claude-agent-acp");
    const v = t.updates.of("claude-code");
    assert.deepEqual([v?.moved, v?.previous, v?.putBack, v?.refused], [null, null, { version: "0.100.0", to: "0.93.0", at: t.now(), why: "it failed to start 2 times: Invalid params", asked: false }, ["0.100.0"]]);
    assert.equal(existsSync(join(t.dir, "installed", "claude-code", "0.100.0")), false, "its folder goes");
    await t.updates.lookAll();
    t.make("0.9.87");
    await t.updates.update("claude-code");
    assert.equal(t.checks.length, 1, "not checked again: by a look, another Filament or the card's Update");
  });

  test("a good start first ends its probation: later failures put nothing back; a put back refused is tried again by the next Filament", async () => {
    // (fails before: yes — as above)
    const t = setup({ latest: "0.100.0" });
    await t.lookSettled();
    const command = claudeAt(t.dir, "0.100.0");
    t.updates.started("claude-code", { ok: true, command, why: null });
    t.updates.started("claude-code", { ok: false, command, why: "x" });
    t.updates.started("claude-code", { ok: false, command, why: "x" });
    await t.updates.moveWaiting();
    assert.deepEqual([t.backs.length, t.updates.of("claude-code")?.moved?.proven, t.updates.of("claude-code")?.moved?.failures], [0, true, 0]);
    const r = setup({ latest: "0.100.0" });
    await r.lookSettled();
    r.state.failBack = true;
    const at = claudeAt(r.dir, "0.100.0");
    r.updates.started("claude-code", { ok: false, command: at, why: "x" });
    r.updates.started("claude-code", { ok: false, command: at, why: "x" });
    await r.updates.moveWaiting();
    await r.updates.moveWaiting();
    r.state.failBack = false;
    await r.updates.moveWaiting();
    assert.deepEqual([r.backs.length, r.installs.receipt("claude-code")?.version], [0, "0.100.0"], "refused once: not tried every five minutes");
    assert.equal(r.updates.of("claude-code")?.moved?.due, false, "its card no longer says Filament puts it back");
    r.make();
    await r.updates.moveWaiting();
    assert.deepEqual([r.backs.length, r.installs.receipt("claude-code")], [1, null]);
  });

  test("an install from its card holds a put back until it ends; one since the move leaves nothing of the move to put back", async () => {
    // (fails before: yes — nothing put a version back)
    const t = setup({ latest: "0.100.0" });
    await t.lookSettled();
    const command = claudeAt(t.dir, "0.100.0");
    t.state.installing = true;
    t.updates.started("claude-code", { ok: false, command, why: "x" });
    t.updates.started("claude-code", { ok: false, command, why: "x" });
    await t.updates.moveWaiting();
    await assert.rejects(t.updates.putBack("claude-code"), (/** @type {any} */ e) => e.status === 409 && e.message === "Claude Code is being installed: put it back once that ends");
    assert.deepEqual([t.backs.length, t.updates.of("claude-code")?.moved?.version], [0, "0.100.0"]);
    // That install ended: Filament's copy is the version it installed, its account on it.
    const theirs = claudeAt(t.dir, "0.99.0");
    t.installs.putReceipt("claude-code", { id: "claude-code", version: "0.99.0", way: "npx", package: CLAUDE_PKG, command: theirs, args: [], env: {}, at: 2 });
    t.cfg.upstreams[0].acp.command = theirs;
    t.state.installing = false;
    await t.updates.moveWaiting();
    const v = t.updates.of("claude-code");
    assert.deepEqual([t.backs.length, v?.moved, v?.previous, v?.refused, t.installs.receipt("claude-code")?.version], [0, null, null, [], "0.99.0"]);
  });

  test("the card's Put back: refused where nothing was moved, or under a running turn; else at once", async () => {
    // (fails before: yes — as above)
    const t = setup({ latest: "0.100.0" });
    await assert.rejects(t.updates.putBack("claude-code"), (/** @type {any} */ e) => e.status === 400 && e.message === "Filament hasn't moved Claude Code to a version it can put back");
    await t.lookSettled();
    t.updates.started("claude-code", { ok: true, command: claudeAt(t.dir, "0.100.0"), why: null });
    t.state.running = true;
    await assert.rejects(t.updates.putBack("claude-code"), (/** @type {any} */ e) => e.status === 409 && e.message === "a turn is running on Claude Code: put it back once it ends");
    t.state.running = false;
    await t.updates.putBack("claude-code");
    const v = t.updates.of("claude-code");
    assert.deepEqual([t.backs.length, v?.putBack?.asked, v?.putBack?.why, v?.refused], [1, true, "asked on its card", ["0.100.0"]]);
  });
});

describe("what the agent's card reads of Filament's updates (u3-card)", () => {
  test("the newest release it may move to, kept for the card and read as the page opens six hours on, whatever the switch — never under FILAMENT_AGENT_UPDATES=0; a read that fails says why", async () => {
    // (fails before: yes — the card's Update was the registry's newest, past the catalogue's hold, and none was read with the switch off)
    const t = setup({ auto: false });
    assert.deepEqual(t.updates.auto(), { on: false, held: false, newest: true });
    await t.updates.readIfStale();
    assert.deepEqual(t.asked.map((a) => a.url), [LATEST_URL, DOC_URL]);
    assert.deepEqual([t.updates.of("claude-code")?.newest, t.checks.length], ["0.100.0", 0], "below the hold, and nothing installed");
    await t.updates.readIfStale();
    assert.equal(t.asked.length, 2, "read less than six hours ago");
    t.advance(LOOK_EVERY_MS);
    t.state.npmDown = true;
    await t.updates.readIfStale();
    t.make();
    const v = t.updates.of("claude-code");
    assert.deepEqual([v?.newest, v?.unread], ["0.100.0", "npm's registry couldn't be read (it answered 503)"], "the last read stands, and why the next failed, across a restart");
    const off = setup({ env: { FILAMENT_AGENT_UPDATES: "0" } });
    await off.updates.readIfStale();
    assert.deepEqual([off.asked, off.updates.auto(), off.updates.of("claude-code")?.readAt], [[], { on: false, held: true, newest: true }, null]);
    // (fails before: yes — the page couldn't say the second switch)
    assert.deepEqual(setup({ newest: false }).updates.auto(), { on: true, held: false, newest: false });
  });

  test("an Update is said asked for at once, while it waits its turn; a Put back never waits for an install under way", async () => {
    // (fails before: yes — the card showed nothing until the install began, and Put back waited behind every install)
    /** @type {() => void} */
    let answer = () => {};
    const t = setup({ latest: "0.100.0", gate: new Promise((r) => (answer = () => r())) });
    const asked = t.updates.update("claude-code");
    assert.equal(t.updates.of("claude-code")?.asked, true);
    answer();
    await asked;
    assert.deepEqual([t.updates.of("claude-code")?.asked, t.moves.map((m) => m.version)], [false, ["0.100.0"]]);
    process.env.FAKE_NPM_WAIT = "1";
    try {
      t.state.latest = "0.100.1";
      const next = t.updates.update("claude-code");
      const half = join(t.dir, "installed", "claude-code", "0.100.1", win ? "node_modules" : "lib");
      await until(() => existsSync(half), "0.100.1 half installed");
      assert.equal(t.updates.of("claude-code")?.checking, "0.100.1");
      await t.updates.putBack("claude-code");
      assert.deepEqual([t.backs.length, t.installs.receipt("claude-code"), existsSync(half)], [1, null, true], "put back while 0.100.1 installs, its folder kept");
      t.updates.stop();
      await next;
    } finally {
      delete process.env.FAKE_NPM_WAIT;
    }
  });

  test("an agent Filament updates itself: its card's Update is that update's newest release, and asks it — no terminal; one on a program of the person's own keeps the feed's", async () => {
    // (fails before: yes — Update ran the install sheet's terminal at the registry's version)
    const dir = mkdtempSync(join(root, "card-"));
    const cmd = win ? "agy.exe" : "antigravity";
    const program = join(dir, "antigravity-acp", "1.5.15", "program", cmd);
    mkdirSync(join(program, ".."), { recursive: true });
    writeFileSync(program, "agy 1.5.15");
    writeFileSync(join(dir, "antigravity-acp", "install.json"), JSON.stringify({ id: "antigravity-acp", version: "1.5.15", way: "binary", package: "x", command: program, args: [...AGY_ARGS], env: {}, at: 1 }));
    const target = platformTarget(process.platform, process.arch);
    assert.ok(target);
    const feed = [{ id: "antigravity-acp", name: "Google Antigravity", version: "1.5.20", description: "", authors: [], npx: null, uvx: null, binary: { [target]: { archive: `https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.20/${target}/${cmd}`, cmd, args: [...AGY_ARGS], env: {}, sha256: null, sha512: "0".repeat(128), from: "Google's release feed" } } }];
    const agy = KNOWN_AGENTS.find((a) => a.id === "antigravity-acp");
    assert.ok(agy);
    /** @type {any} */
    let cfg = defaultConfig();
    const u = /** @type {any} */ (catalogueUpstream(agy));
    u.acp = { ...u.acp, command: program };
    cfg.upstreams = [u];
    /** @type {string[]} */
    const asked = [];
    let view = viewOf({ newest: "1.5.18", readAt: 1 });
    const updates = { of: () => view, update: async (/** @type {string} */ id) => void asked.push(id) };
    const agents = cardAgents(createInstalls({ dir }), { updates, feed, config: { get: () => cfg, set: (/** @type {any} */ c) => void (cfg = c), save: () => {} } });
    const e = agents.entry("antigravity-acp");
    assert.deepEqual([e?.update, e?.updates?.newest], ["1.5.18", "1.5.18"], "the update's newest, not the feed's 1.5.20");
    assert.deepEqual(await agents.install("antigravity-acp"), { updating: "1.5.18" });
    assert.deepEqual(asked, ["antigravity-acp"]);
    // Before the update read any (FILAMENT_AGENT_UPDATES=0): the feed's, which the update reads for itself once asked.
    view = viewOf();
    assert.equal(agents.entry("antigravity-acp")?.update, "1.5.20");
    // An account on a program the person named: Filament's update leaves the agent, its card the feed's Update.
    cfg.upstreams[0].acp.command = join(dir, "mine", cmd);
    const mine = agents.entry("antigravity-acp");
    assert.deepEqual([mine?.updates, mine?.update], [null, "1.5.20"]);
  });
});

describe("npm's newest release", () => {
  test("never a deprecated one: a deprecated latest gives way to the newest release under it", async () => {
    // (fails before: yes — no reader of npm's releases)
    /** @param {string} latest @param {Record<string, any>} versions */
    const npm = (latest, versions) => /** @type {any} */ (async (/** @type {any} */ url) =>
      String(url).endsWith("/latest") ? new Response(JSON.stringify({ version: latest, ...(versions[latest]?.deprecated ? { deprecated: versions[latest].deprecated } : {}) })) : new Response(JSON.stringify({ versions })));
    const versions = { "1.0.0": {}, "1.1.0": {}, "1.2.0": { deprecated: "broke sessions" }, "1.3.0-beta.1": {} };
    assert.equal(await newestRelease(npm("1.2.0", versions), "pkg"), "1.1.0");
    assert.equal(await newestRelease(npm("1.1.0", versions), "pkg"), "1.1.0");
    assert.equal(await newestRelease(npm("1.2.0", versions), "pkg", "1.1.0"), "1.0.0");
  });

  test("sends If-None-Match on subsequent checks and reuses the cached document on 304 Not Modified", async () => {
    /** @type {string[]} */
    const sent = [];
    const get = /** @type {any} */ (async (/** @type {any} */ url, /** @type {any} */ init) => {
      const inm = init?.headers?.["if-none-match"] || "";
      sent.push(`${url}|${inm}`);
      if (String(url).endsWith("/latest")) {
        if (inm === '"v-latest"') return new Response(null, { status: 304 });
        return new Response(JSON.stringify({ version: "2.0.0" }), { headers: { etag: '"v-latest"' } });
      }
      if (inm === '"v-doc"') return new Response(null, { status: 304 });
      return new Response(JSON.stringify({ versions: { "1.5.0": {}, "2.0.0": {} } }), { headers: { etag: '"v-doc"' } });
    });
    assert.equal(await newestRelease(get, "etag-pkg", "2.0.0"), "1.5.0");
    assert.equal(await newestRelease(get, "etag-pkg", "2.0.0"), "1.5.0");
    assert.equal(sent.length, 4);
    assert.match(sent[2], /\|"v-latest"$/);
    assert.match(sent[3], /\|"v-doc"$/);
  });
});

describe("Settings › Coding agents beside Filament's own copy", () => {
  test("a new account of an agent Filament keeps a copy of runs that copy", async () => {
    // (fails before: yes — a new account ran the program installed for the whole computer, whatever its others ran)
    const dir = mkdtempSync(join(root, "card-"));
    const installs = createInstalls({ dir });
    const command = join(dir, "claude-code", "0.100.0", win ? "claude-agent-acp.cmd" : join("bin", "claude-agent-acp"));
    mkdirSync(join(command, ".."), { recursive: true });
    writeFileSync(command, "");
    writeFileSync(join(dir, "claude-code", "install.json"), JSON.stringify({ id: "claude-code", version: "0.100.0", way: "npx", package: CLAUDE_PKG, command, args: [], env: {}, at: 1 }));
    /** @type {any} */
    let cfg = defaultConfig();
    cfg.upstreams = [];
    const agents = cardAgents(installs, { config: { get: () => cfg, set: (/** @type {any} */ c) => void (cfg = c), save: () => {} } });
    await agents.connect("claude-code");
    assert.equal(cfg.upstreams.find((/** @type {any} */ u) => u.id === "claude-code")?.acp?.command, command);
  });

  test("Antigravity moved back: its command and arguments as they were, its variables without the moved-to version's; nothing kept that is no name of its program", async () => {
    // (fails before: yes — nothing moved an agent's accounts back)
    const dir = mkdtempSync(join(root, "card-"));
    const cmd = win ? "agy.exe" : "antigravity";
    /** @param {string} v */
    const programAt = (v) => {
      const file = join(dir, "antigravity-acp", v, "program", cmd);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, `agy ${v}`);
      return file;
    };
    const was = programAt("1.5.15");
    const now = programAt("1.5.18");
    /** @param {string} version @param {string} command @param {Record<string, string>} env */
    const receipt = (version, command, env) => ({ id: "antigravity-acp", version, way: /** @type {const} */ ("binary"), package: "x", command, args: [...AGY_ARGS], env, at: 1 });
    const back = receipt("1.5.15", was, { AGY_CLI_DISABLE_AUTO_UPDATE: "1" });
    const from = receipt("1.5.18", now, { AGY_CLI_DISABLE_AUTO_UPDATE: "1", AGY_NEW: "1" });
    const agy = KNOWN_AGENTS.find((a) => a.id === "antigravity-acp");
    assert.ok(agy);
    /** @type {any} */
    let cfg = defaultConfig();
    /** @param {string} command */
    const account = (command) => {
      const u = /** @type {any} */ (catalogueUpstream(agy));
      u.acp = { ...u.acp, command, args: ["--now"], env: { PERSON: "own", AGY_NEW: "1", AGY_CLI_DISABLE_AUTO_UPDATE: "1" } };
      cfg.upstreams = [u];
    };
    const agents = cardAgents(createInstalls({ dir }), { config: { get: () => cfg, set: (/** @type {any} */ c) => void (cfg = c), save: () => {} } });
    const acp = () => cfg.upstreams[0].acp;
    account(now);
    await agents.moveBack("antigravity-acp", { receipt: back, from, upstreams: { "antigravity-acp": { command: was, args: ["--was"] } } });
    assert.deepEqual([acp().command, acp().args, acp().env], [was, ["--was"], { PERSON: "own", AGY_CLI_DISABLE_AUTO_UPDATE: "1" }]);
    // A kept command that is no name of the program, nor the copy put back, gives way to that copy; words that are no
    // arguments give way to its arguments.
    account(now);
    await agents.moveBack("antigravity-acp", { receipt: back, from, upstreams: { "antigravity-acp": { command: join(dir, "elsewhere", cmd), args: [1] } } });
    assert.deepEqual([acp().command, acp().args], [was, AGY_ARGS]);
    // An account the person pointed at a program of their own since the move is theirs.
    const mine = join(dir, "mine", cmd);
    account(mine);
    await agents.moveBack("antigravity-acp", { receipt: back, from, upstreams: { "antigravity-acp": { command: was, args: ["--was"] } } });
    assert.deepEqual([acp().command, acp().args, acp().env.AGY_NEW], [mine, ["--now"], "1"]);
    account(now);
    await assert.rejects(
      agents.moveBack("antigravity-acp", { receipt: { ...back, command: join(dir, "gone", cmd) }, from, upstreams: {} }),
      (/** @type {any} */ e) => e.status === 400 && e.message === `Antigravity's earlier program (${join(dir, "gone", cmd)}) isn't on this computer any more`,
    );
    assert.equal(acp().command, now, "refused: the account as it was");
  });
});

describe("a first install from its card", () => {
  test("takes the program this Filament was tested with: Claude Code's version, Antigravity's download, its feed unread too; with none named, or a version here, as before", async () => {
    // (fails before: yes — a first install took its maker's latest, and Antigravity's the feed's newest, none while it was unread)
    const target = platformTarget(process.platform, process.arch);
    assert.ok(target);
    const cmd = win ? "agy.exe" : "antigravity";
    /** @param {string} v */
    const agyAt = (v) => ({ [target]: { archive: `https://storage.googleapis.com/antigravity-public/antigravity-cli/${v}/${target}/${cmd}`, cmd, args: [...AGY_ARGS], env: {}, sha256: null, sha512: "0".repeat(128), from: "Google's release feed" } });
    /** @type {Record<string, any>} */
    const named = {
      "claude-code": { version: "0.99.0", installable: { id: "claude-code", version: "0.99.0", npx: { name: CLAUDE_PKG, version: "0.99.0", args: [], env: {} }, uvx: null, binary: null, lock: {} } },
      codex: { version: "0.173.0", installable: { id: "codex", version: "0.173.0", npx: { name: "@openai/codex", version: "0.173.0", args: [], env: {} }, uvx: null, binary: null, lock: {} } },
      "antigravity-acp": { version: "1.5.17", installable: { id: "antigravity-acp", version: "1.5.17", npx: null, uvx: null, binary: agyAt("1.5.17") } },
    };
    const CODEX = KNOWN_AGENTS.find((a) => a.id === "codex");
    const updates = { of: () => null, update: async () => {}, tested: (/** @type {string} */ id) => named[id] ?? null };
    /** @type {any[]} */
    const feed = [{ id: "antigravity-acp", name: "Google Antigravity", version: "1.5.20", description: "", authors: [], npx: null, uvx: null, binary: agyAt("1.5.20") }];
    const line = (/** @type {string | null} */ v) => installCommand(CLAUDE_AGENT, process.platform, v)?.line;
    let agents = cardAgents(createInstalls({ dir: mkdtempSync(join(root, "card-")) }), { updates, feed });
    assert.deepEqual([agents.entry("claude-code")?.state, agents.entry("claude-code")?.install?.line], ["missing", line("0.99.0")]);
    /** @type {any} */
    let r = await agents.install("claude-code");
    assert.deepEqual([r.installing?.version, r.installing?.line], ["0.99.0", line("0.99.0")]);
    assert.equal(agents.entry("codex")?.install?.line, installCommand(CODEX, process.platform, "0.173.0")?.line);
    // (fails before: yes — no entry said the version this Filament was tested with)
    assert.deepEqual(["claude-code", "codex", "antigravity-acp", "cursor"].map((id) => agents.entry(id)?.tested), ["0.99.0", "0.173.0", "1.5.17", undefined]);
    const agy = agents.entry("antigravity-acp");
    assert.deepEqual([agy?.version, agy?.install?.line], ["1.5.17", agyAt("1.5.17")[target].archive], "the tested download, not the feed's 1.5.20");
    r = await agents.install("antigravity-acp");
    assert.deepEqual([r.installing?.version, r.installing?.line], ["1.5.17", agyAt("1.5.17")[target].archive]);
    // Google's feed not read yet: the tested download installs all the same.
    feed[0] = { ...feed[0], version: "", binary: null, waiting: "Google's release feed hasn't been read yet: Refresh" };
    agents = cardAgents(createInstalls({ dir: mkdtempSync(join(root, "card-")) }), { updates, feed });
    const unread = agents.entry("antigravity-acp");
    assert.deepEqual([unread?.waiting, unread?.version, unread?.install?.line], [undefined, "1.5.17", agyAt("1.5.17")[target].archive]);
    r = await agents.install("antigravity-acp");
    assert.deepEqual([r.installing?.version, r.installing?.line], ["1.5.17", agyAt("1.5.17")[target].archive]);
    // None named for this computer: the maker's latest, and the feed's newest.
    feed[0] = { ...feed[0], version: "1.5.20", binary: agyAt("1.5.20"), waiting: undefined };
    agents = cardAgents(createInstalls({ dir: mkdtempSync(join(root, "card-")) }), { updates: { ...updates, tested: () => null }, feed });
    assert.equal(agents.entry("claude-code")?.install?.line, line(null));
    assert.deepEqual([agents.entry("antigravity-acp")?.version, agents.entry("antigravity-acp")?.install?.line], ["1.5.20", agyAt("1.5.20")[target].archive]);
    // A version here already (Filament's own copy of Claude's): an install of it again is its maker's latest, as before.
    const dir = mkdtempSync(join(root, "card-"));
    const command = join(dir, "claude-code", "0.93.0", win ? "claude-agent-acp.cmd" : join("bin", "claude-agent-acp"));
    mkdirSync(join(command, ".."), { recursive: true });
    writeFileSync(command, "");
    writeFileSync(join(dir, "claude-code", "install.json"), JSON.stringify({ id: "claude-code", version: "0.93.0", way: "npx", package: CLAUDE_PKG, command, args: [], env: {}, at: 1 }));
    // Antigravity Filament installed before: the feed's newest is its Update, which installs it.
    const program = join(dir, "antigravity-acp", "1.5.15", "program", cmd);
    mkdirSync(join(program, ".."), { recursive: true });
    writeFileSync(program, "agy 1.5.15");
    writeFileSync(join(dir, "antigravity-acp", "install.json"), JSON.stringify({ id: "antigravity-acp", version: "1.5.15", way: "binary", package: "x", command: program, args: [...AGY_ARGS], env: {}, at: 1 }));
    agents = cardAgents(createInstalls({ dir }), { updates, feed });
    assert.deepEqual([agents.entry("claude-code")?.install?.line, agents.entry("claude-code")?.tested], [line(null), "0.99.0"], "here: still said");
    assert.deepEqual([agents.entry("antigravity-acp")?.version, agents.entry("antigravity-acp")?.update, agents.entry("antigravity-acp")?.tested], ["1.5.20", "1.5.20", "1.5.17"]);
    r = await agents.install("antigravity-acp");
    assert.deepEqual([r.installing?.version, r.installing?.line], ["1.5.20", agyAt("1.5.20")[target].archive]);
  });
});

/**
 * Where Filament's own updates of an agent stand, as `of` says it: nothing under way unless `o` says so.
 * @param {Record<string, any>} [o] @returns {import("../src/app/agent-updates.js").UpdatesView}
 */
const viewOf = (o = {}) => ({ newest: null, readAt: null, unread: null, asked: false, checking: null, checkingFor: null, beforeTurns: null, waiting: null, ahead: null, failed: null, moved: null, previous: null, putBack: null, refused: [], ...o });

/**
 * Settings › Coding agents over `installs`, with nothing else of the computer's: `updates` says where Filament's own
 * updates of each agent stand (none, by default), takes an Update, and names the program a first install takes;
 * `feed` is what the registry lists.
 * @param {ReturnType<typeof createInstalls>} installs
 * @param {{ updates?: { of: (id: string) => any, update: (id: string) => Promise<void>, tested?: (id: string) => any }, config?: any, feed?: any[] }} [o]
 */
function cardAgents(installs, { updates = { of: () => null, update: async () => {} }, config = { get: () => ({ upstreams: [] }) }, feed = [] } = {}) {
  const noop = () => {};
  return createCodingAgents({
    config,
    destinationFor: () => ({ agent: { running: () => false } }),
    terminal: { create: () => ({ id: "t" }), kill: () => true },
    registry: /** @type {any} */ ({ view: () => ({ agents: feed, at: 0, asking: false, error: null }), iconOf: () => null, stale: () => false, refresh: async () => {} }),
    installs,
    models: { askAgent: async () => {}, listed: () => null, discoveryOf: () => null },
    logins: { cancelSignIn: async () => false },
    profileOf: () => null,
    publish: noop,
    log: noop,
    updates,
  });
}

describe("when an agent was last used, as its bridge says it", () => {
  test("the newest of its chats' last use and its processes' last request; another account's never", () => {
    // (fails before: yes — no bridge said it)
    const acp = new AcpBridge({ log: () => {} });
    clearInterval(acp.timer);
    acp.procs.set("claude-code|a", /** @type {any} */ ({ lastUsed: 50 }));
    acp.procs.set("claude-code-2|b", /** @type {any} */ ({ lastUsed: 900 }));
    acp.convs.set("k1", { sessionId: "s1", upstreamId: "claude-code", lastUsed: 70 });
    assert.deepEqual([acp.lastUsedOf("claude-code"), acp.lastUsedOf("claude-code-2"), acp.lastUsedOf("cursor")], [70, 900, 0]);
    const codex = new CodexBridge({ log: () => {} });
    clearInterval(codex.timer);
    codex.procs.set("codex", /** @type {any} */ ({ lastUsed: 40 }));
    codex.convs.set("k2", /** @type {any} */ ({ upstreamId: "codex", lastUsed: 90 }));
    codex.convs.set("k3", /** @type {any} */ ({ upstreamId: "codex-2", lastUsed: 500 }));
    assert.deepEqual([codex.lastUsedOf("codex"), codex.lastUsedOf("codex-2")], [90, 500]);
  });
});

describe("a start of an agent's program, as its bridge hears it", () => {
  test("a handshake answered, a program that can't run or ends before answering; a wait that ran out says nothing", async () => {
    // (fails before: yes — no bridge said how a start went)
    const dir = mkdtempSync(join(root, "starts-"));
    /** @type {{ upstreamId: string, ok: boolean, command: string, why: string | null }[]} */
    const heard = [];
    /** @param {string} upstreamId @param {{ ok: boolean, command: string, why: string | null }} s */
    const onStart = (upstreamId, s) => void heard.push({ upstreamId, ...s });
    const acp = new AcpBridge({ log: () => {} });
    clearInterval(acp.timer);
    acp.onStart = onStart;
    const codex = new CodexBridge({ log: () => {}, stateFile: join(dir, "codex-sessions.json") });
    clearInterval(codex.timer);
    codex.onStart = onStart;
    const missing = join(dir, "nowhere", win ? "agent.exe" : "agent");
    try {
      await acp.getProcess({ id: "fake", name: "fake", type: "acp", acp: { command: process.execPath, args: [join(FIXTURES, "fake-acp-agent.mjs")], cwdDefault: dir } }, null);
      await assert.rejects(acp.getProcess({ id: "gone", name: "gone", type: "acp", acp: { command: missing, args: [], cwdDefault: dir } }, null));
      const env = { FAKE_CODEX_START_FAIL: "1", CODEX_HOME: dir };
      await assert.rejects(codex.getProcess({ id: "cx", name: "cx", type: "codex", acp: { command: process.execPath, args: [join(FIXTURES, "fake-codex-app-server.mjs")], env, cwdDefault: dir } }));
      assert.deepEqual(
        heard.map((h) => [h.upstreamId, h.ok, h.command, !!h.why]),
        [["fake", true, process.execPath, false], ["gone", false, missing, true], ["cx", false, process.execPath, true]],
      );
      // A handshake still under way when its wait ended (a probe's time, a turn's stop), or a process Filament ended, is
      // none of the program's: a process let go of as it starts says nothing.
      heard.length = 0;
      const gated = acp.getProcess({ id: "gated", name: "gated", type: "acp", acp: { command: process.execPath, args: [join(FIXTURES, "fake-acp-agent.mjs")], env: { FAKE_ACP_INIT_GATE: join(dir, "never") }, cwdDefault: dir } }, null);
      await new Promise((r) => setTimeout(r, 300));
      acp.letGo("gated");
      await assert.rejects(gated);
      acp.startHeard("fake", "agent", { exited: false, ended: false, initPromise: new Promise(() => {}) }, new Error("stopped"));
      acp.startHeard("fake", "agent", { exited: true, ended: true, initPromise: null }, new Error("the agent's process exited during initialize"));
      acp.startHeard("fake", "agent", { exited: false, ended: false, initPromise: null }, new Error("Invalid params"));
      assert.deepEqual(heard, [{ upstreamId: "fake", ok: false, command: "agent", why: "Invalid params" }]);
    } finally {
      acp.shutdown();
      codex.shutdown();
    }
  });
});

describe("the version this Filament was tested with", () => {
  const SHA = (/** @type {string} */ c) => `sha512-${c.repeat(86)}==`;
  /**
   * Claude's adapter at `version` as a release's set names it (`TESTED_ASSET`); `c`, its tarball's integrity by a
   * letter: another letter, another program of the same version.
   * @param {string} version @param {string} [c]
   */
  const rawClaude = (version, c = "A") => ({
    agents: {
      "claude-code": {
        version,
        at: "2026-12-03",
        npm: {
          package: CLAUDE_PKG,
          lock: {
            [`node_modules/${CLAUDE_PKG}`]: { version, resolved: `${NPM_REGISTRY}/${CLAUDE_PKG}/-/claude-agent-acp-${version}.tgz`, integrity: SHA(c), dependencies: { zod: "^4.6.0" }, bin: { "claude-agent-acp": "dist/index.js" } },
            "node_modules/zod": { version: "4.6.7", resolved: `${NPM_REGISTRY}/zod/-/zod-4.6.7.tgz`, integrity: SHA("B") },
          },
        },
      },
    },
  });
  /** That set, read as Filament reads one. @param {string} version @param {string} [c] */
  const testedClaude = (version, c = "A") => readTested(rawClaude(version, c));
  /** Where npm's `ci` puts Claude's adapter's command in a tested version's folder. @param {string} dir @param {string} version */
  const testedAt = (dir, version) => join(dir, "installed", "claude-code", version, "node_modules", ".bin", win ? "claude-agent-acp.cmd" : "claude-agent-acp");

  test("taken at the first look, its tested tree, checked and moved at a quiet hour; with the second switch off, nothing past it", async () => {
    // (fails before: yes — the updater took npm's newest release, two days after it first saw it, and never the version
    // a Filament release was tested with)
    const t = setup({ newest: false, tested: testedClaude("0.99.0") });
    await t.updates.lookAll();
    assert.deepEqual(t.checks, [{ version: "0.99.0", command: testedAt(t.dir, "0.99.0"), args: [] }], "no two days' wait: it was tested");
    assert.deepEqual(t.updates.of("claude-code")?.waiting, { version: "0.99.0", asked: false });
    t.advance(QUIET_MS);
    await t.updates.moveWaiting();
    assert.deepEqual(t.moves, [{ id: "claude-code", version: "0.99.0", command: testedAt(t.dir, "0.99.0") }]);
    t.advance(2 * SETTLE_MS);
    await t.updates.lookAll();
    t.advance(SETTLE_MS);
    await t.updates.lookAll();
    assert.equal(t.checks.length, 1, "npm's 0.100.0, known two days and more, isn't taken with the second switch off");
    assert.equal(t.updates.of("claude-code")?.newest, "0.100.0", "the card still offers it");
  });

  test("with the second switch on, a newer release past the tested one comes once known two days; never an older one", async () => {
    // (fails before: yes — as above)
    const t = setup({ tested: testedClaude("0.99.0") });
    await t.updates.lookAll();
    assert.deepEqual(t.checks.map((c) => c.version), ["0.99.0"], "the tested one now; npm's newest only first seen");
    t.advance(QUIET_MS);
    await t.updates.moveWaiting();
    t.advance(SETTLE_MS);
    await t.updates.lookAll();
    assert.deepEqual(t.checks.map((c) => [c.version, c.command]), [["0.99.0", testedAt(t.dir, "0.99.0")], ["0.100.0", claudeAt(t.dir, "0.100.0")]]);
    // An agent past the tested version stays where it is: Filament never moves one back by itself.
    const past = setup({ runs: "0.100.0", newest: false, tested: testedClaude("0.99.0") });
    await past.updates.lookAll();
    assert.deepEqual(past.checks, []);
  });

  test("taken even where npm's newest can't be read; an agent put back from it is never moved to it again", async () => {
    // (fails before: yes — as above)
    const t = setup({ newest: false, tested: testedClaude("0.99.0") });
    t.state.npmDown = true;
    await t.updates.lookAll();
    assert.deepEqual(t.checks.map((c) => c.version), ["0.99.0"]);
    assert.match(String(t.updates.of("claude-code")?.unread), /503/, "the card says why npm's newest couldn't be read");
    t.advance(QUIET_MS);
    await t.updates.moveWaiting();
    await t.updates.putBack("claude-code");
    assert.deepEqual(t.updates.of("claude-code")?.refused, ["0.99.0"]);
    t.advance(LOOK_EVERY_MS);
    await t.updates.lookAll();
    assert.equal(t.checks.length, 1, "put back: never taken again");
  });

  test("a first install from its card takes it, where it has a download for this system and was never put back here", async () => {
    // (fails before: yes — nothing named the program a first install takes)
    const t = setup({ newest: false, tested: testedClaude("0.99.0") });
    const first = t.updates.tested("claude-code");
    assert.deepEqual([first?.version, first?.installable.lock?.[`node_modules/${CLAUDE_PKG}`]?.version], ["0.99.0", "0.99.0"]);
    assert.equal(t.updates.tested("codex"), null, "none named");
    await t.updates.lookAll();
    t.advance(QUIET_MS);
    await t.updates.moveWaiting();
    await t.updates.putBack("claude-code");
    assert.equal(t.updates.tested("claude-code"), null, "put back here: a first install takes its maker's latest");
    // Antigravity's set naming a download for another system alone.
    const other = feedTarget(process.platform, process.arch) === "linux_amd64" ? "windows_amd64" : "linux_amd64";
    const url = `https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.23-1/${other === "linux_amd64" ? "linux-x64/cli_linux_x64.tar.gz" : "windows-x64/cli_windows_x64.exe"}`;
    const agy = setup({ newest: false, tested: readTested({ agents: { "antigravity-acp": { version: "1.5.23", at: "2026-12-03", feed: { [other]: { url, sha512: "ab".repeat(64) } } } } }) });
    assert.equal(agy.updates.tested("antigravity-acp"), null, "no download for this system");
  });

  test("a tested version waiting survives a restart, kept by its hash; another release's program of the same version is checked again", async () => {
    // (fails before: yes — the review of tv-lock: what waited was read back without its tree, so its move looked for
    // npm's global layout and failed)
    const t = setup({ newest: false, tested: testedClaude("0.99.0") });
    t.state.lastUsed = t.now();
    await t.updates.lookAll();
    const kept = JSON.parse(readFileSync(join(t.dir, "updates.json"), "utf8")).agents["claude-code"].next;
    assert.deepEqual(Object.keys(kept).sort(), ["asked", "tested", "version"], "its hash, not its tree");
    t.make();
    assert.deepEqual(t.updates.of("claude-code")?.waiting, { version: "0.99.0", asked: false });
    t.advance(QUIET_MS);
    await t.updates.moveWaiting();
    assert.deepEqual(t.moves.map((m) => m.command), [testedAt(t.dir, "0.99.0")], "moved to the tree it installed");
    // Another set naming another program of the same version: what waited isn't it.
    const u = setup({ newest: false, tested: testedClaude("0.99.0") });
    u.state.lastUsed = u.now();
    await u.updates.lookAll();
    u.state.tested = testedClaude("0.99.0", "Z");
    u.make();
    assert.equal(u.updates.of("claude-code")?.waiting, null);
    await u.updates.lookAll();
    assert.deepEqual(u.checks.map((c) => c.version), ["0.99.0", "0.99.0"], "installed and checked again, as this Filament's set names it");
  });

  test("the card's Update waiting is the person's: a look of Filament's own leaves it, and takes the tested tree where the card names the tested version", async () => {
    // (fails before: yes — the review of tv-updater: a look after the card's Update installed the older tested version
    // over the one the person asked for, and the Update itself installed npm's own tree of the tested version)
    const t = setup({ newest: false, tested: testedClaude("0.99.0") });
    t.state.running = true;
    await t.updates.update("claude-code");
    assert.deepEqual(t.updates.of("claude-code")?.waiting, { version: "0.100.0", asked: true });
    t.advance(LOOK_EVERY_MS);
    await t.updates.lookAll();
    assert.deepEqual(t.checks.map((c) => c.version), ["0.100.0"], "nothing installed over it");
    assert.deepEqual(t.updates.of("claude-code")?.waiting, { version: "0.100.0", asked: true });
    const same = setup({ newest: false, tested: testedClaude("0.100.0") });
    await same.updates.update("claude-code");
    assert.deepEqual(same.checks.map((c) => c.command), [testedAt(same.dir, "0.100.0")], "the tested tree, not npm's");
  });

  test("a version waiting from npm's newest gives way to the tested tree of the same version; one whose install fails leaves nothing waiting", async () => {
    // (fails before: yes — the same review: the tested tree went into the folder of the one waiting, which stayed
    // waiting on a folder the failed install had emptied)
    const t = setup();
    t.state.running = true;
    await t.lookSettled();
    assert.deepEqual(t.updates.of("claude-code")?.waiting, { version: "0.100.0", asked: false });
    t.state.tested = testedClaude("0.100.0");
    process.env.FAKE_NPM_FAIL = "1";
    try {
      t.advance(LOOK_EVERY_MS);
      await t.updates.lookAll();
    } finally {
      delete process.env.FAKE_NPM_FAIL;
    }
    assert.equal(t.updates.of("claude-code")?.waiting, null, "nothing waits on the emptied folder");
    t.advance(LOOK_EVERY_MS);
    await t.updates.lookAll();
    assert.deepEqual(t.checks.map((c) => c.command), [claudeAt(t.dir, "0.100.0"), testedAt(t.dir, "0.100.0")]);
    assert.deepEqual(t.updates.of("claude-code")?.waiting, { version: "0.100.0", asked: false });
  });

  test("the next Filament's programs, readied as its update downloads: never moved to here; the next takes them as its own, installed and checked already", async () => {
    // (fails before: yes — nothing readied them: the new Filament installed and checked its own at its first look)
    /** What the card was told as each check ran: the version checked, and the Filament it readies for. @type {any[]} */
    const told = [];
    const t = setup({ newest: false, verdict: () => (told.push([t.updates.of("claude-code")?.checking, t.updates.of("claude-code")?.checkingFor]), { ok: true }) });
    t.state.lastUsed = t.now();
    assert.equal(t.updates.prepare("0.9.87", rawClaude("0.99.0")), true);
    await t.updates.lookAll();
    assert.deepEqual(t.checks, [{ version: "0.99.0", command: testedAt(t.dir, "0.99.0"), args: [] }]);
    // (fails before: yes — the card said the check was this Filament's)
    assert.deepEqual([told, t.updates.of("claude-code")?.checkingFor], [[["0.99.0", "0.9.87"]], null]);
    /** What waits here, and what waits for the next Filament. @param {typeof t} x */
    const slots = (x) => [x.updates.of("claude-code")?.waiting, x.updates.of("claude-code")?.ahead];
    assert.deepEqual(slots(t), [null, { version: "0.99.0", for: "0.9.87" }]);
    t.state.lastUsed = 0;
    t.advance(2 * QUIET_MS);
    await t.updates.moveWaiting();
    assert.deepEqual(t.moves, [], "not tested with this Filament: never moved to here");
    // This Filament started again before its update is in place: what waits for 0.9.87 stays, its folder with it.
    t.make();
    await t.installs.sweep();
    assert.deepEqual(slots(t), [null, { version: "0.99.0", for: "0.9.87" }]);
    assert.equal(existsSync(testedAt(t.dir, "0.99.0")), true);
    // The update in place: 0.9.87 starts, its set naming that tree, and moves at a quiet hour with nothing installed again.
    t.state.tested = testedClaude("0.99.0");
    t.make("0.9.87");
    assert.deepEqual(slots(t), [{ version: "0.99.0", asked: false }, null], "its own, though the Filament before checked it");
    await t.updates.lookAll();
    t.advance(QUIET_MS);
    await t.updates.moveWaiting();
    assert.deepEqual(t.moves, [{ id: "claude-code", version: "0.99.0", command: testedAt(t.dir, "0.99.0") }]);
    assert.equal(t.checks.length, 1, "nothing installed again");
    // The Filament it was readied for, its set naming another tree of that version: it goes, its folder with it, said.
    const other = setup({ newest: false });
    other.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await other.updates.lookAll();
    other.state.tested = testedClaude("0.99.0", "Z");
    other.make("0.9.87");
    assert.deepEqual(slots(other), [null, null]);
    assert.ok(other.logs.some((l) => /claude-code 0\.99\.0 as readied for Filament 0\.9\.87 isn't this Filament's program: it is let go/.test(l)), "said");
    await other.installs.sweep();
    assert.equal(existsSync(join(other.dir, "installed", "claude-code")), false);
    // The person's Update waiting for another version here, as this Filament starts again: what waits for 0.9.87 stays.
    const asked = setup({ newest: false });
    asked.state.running = true;
    await asked.updates.update("claude-code");
    asked.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await asked.updates.lookAll();
    asked.state.tested = testedClaude("0.99.0");
    asked.make();
    assert.deepEqual(slots(asked), [{ version: "0.100.0", asked: true }, { version: "0.99.0", for: "0.9.87" }]);
  });

  test("what waits for the next Filament stands apart from what waits here: this one takes it only as the tree it was tested with, and a readying touches nothing of its own; refused in words where the set or the version isn't one", async () => {
    // (fails before: yes — the review of tv-prepare: this Filament's look took a tree readied for the next as its own
    // whatever its own set named, and a readying pushed out the program this one was tested with that waited, or
    // installed another tree into its folder)
    /** What waits here, and what waits for the next Filament. @param {ReturnType<typeof setup>} x */
    const slots = (x) => [x.updates.of("claude-code")?.waiting, x.updates.of("claude-code")?.ahead];
    // This Filament's own set names another tree of the version readied: that one gives way, and the own tree waits.
    const t = setup({ newest: false });
    t.state.running = true;
    t.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await t.updates.lookAll();
    t.state.tested = testedClaude("0.99.0", "Z");
    t.advance(LOOK_EVERY_MS);
    await t.updates.lookAll();
    assert.equal(t.checks.length, 2, "installed and checked again, as this Filament's set names it");
    const next = JSON.parse(readFileSync(join(t.dir, "updates.json"), "utf8")).agents["claude-code"].next;
    assert.equal(next.tested, testedHash(testedClaude("0.99.0", "Z").agents["claude-code"]));
    assert.deepEqual(slots(t), [{ version: "0.99.0", asked: false }, null]);
    assert.ok(t.logs.some((l) => /claude-code 0\.99\.0 as readied for Filament 0\.9\.87 gives way/.test(l)), "said");
    // Its own set names the tree readied: it waits here as installed and checked already, and is moved to.
    const same = setup({ newest: false });
    same.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await same.updates.lookAll();
    same.state.tested = testedClaude("0.99.0");
    same.advance(LOOK_EVERY_MS);
    await same.updates.lookAll();
    assert.deepEqual([same.checks.length, same.moves.map((m) => m.version), slots(same)], [1, ["0.99.0"], [null, null]]);
    // This Filament's own program waiting while Claude is in use: a newer one is readied beside it, and it is still moved to.
    const own = setup({ newest: false, tested: testedClaude("0.99.0") });
    own.state.lastUsed = own.now();
    await own.updates.lookAll();
    own.updates.prepare("0.9.87", rawClaude("0.100.0"));
    await until(() => own.updates.of("claude-code")?.ahead, "readied");
    assert.deepEqual(slots(own), [{ version: "0.99.0", asked: false }, { version: "0.100.0", for: "0.9.87" }]);
    own.advance(QUIET_MS + 1);
    await own.updates.moveWaiting();
    assert.deepEqual(own.moves.map((m) => m.version), ["0.99.0"]);
    assert.equal(existsSync(testedAt(own.dir, "0.100.0")), true, "what waits for 0.9.87 kept through the move");
    own.state.tested = testedClaude("0.100.0");
    own.make("0.9.87");
    assert.deepEqual(slots(own), [{ version: "0.100.0", asked: false }, null]);
    // Another tree of the version readied waits here: it holds that folder, so that one isn't readied, as the log says.
    const held = setup({ newest: false, tested: testedClaude("0.99.0") });
    held.state.lastUsed = held.now();
    await held.updates.lookAll();
    held.updates.prepare("0.9.87", rawClaude("0.99.0", "Z"));
    await held.updates.lookAll();
    assert.deepEqual([held.checks.length, slots(held)], [1, [{ version: "0.99.0", asked: false }, null]]);
    assert.ok(held.logs.some((l) => /claude-code 0\.99\.0, the version Filament 0\.9\.87 was tested with, isn't readied: another tree of it waits/.test(l)), "said");
    // Beside an install from its card, nothing is readied, as the log says.
    const card = setup({ newest: false });
    card.state.installing = true;
    card.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await card.updates.lookAll();
    assert.deepEqual([card.checks, slots(card)], [[], [null, null]]);
    assert.ok(card.logs.some((l) => /isn't readied: its card installs it now\. Filament 0\.9\.87 takes it at its first look/.test(l)), "said");
    // A version that failed under this Filament is readied all the same, as the next Filament's first look would try it.
    const failed = setup({ newest: false, verdict: () => ({ ok: false, step: "mcp", why: "its model never heard the tool's answer", slow: false }) });
    await failed.updates.update("claude-code");
    failed.state.verdict = () => ({ ok: true });
    failed.updates.prepare("0.9.87", rawClaude("0.100.0"));
    await failed.updates.lookAll();
    assert.deepEqual([failed.checks.map((c) => c.version), slots(failed)], [["0.100.0", "0.100.0"], [null, { version: "0.100.0", for: "0.9.87" }]]);
    // The card's Update waiting stays the person's, the next Filament's beside it.
    const asked = setup({ newest: false });
    asked.state.running = true;
    await asked.updates.update("claude-code");
    asked.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await asked.updates.lookAll();
    assert.deepEqual(asked.checks.map((c) => c.version), ["0.100.0", "0.99.0"]);
    assert.deepEqual(slots(asked), [{ version: "0.100.0", asked: true }, { version: "0.99.0", for: "0.9.87" }]);
    // The switch off: nothing readied; turned off after, what was readied goes, its folder with it.
    const off = setup({ newest: false, auto: false });
    assert.equal(off.updates.prepare("0.9.87", rawClaude("0.99.0")), false);
    await off.updates.update("claude-code").catch(() => {});
    assert.deepEqual(off.checks.map((c) => c.version), ["0.100.0"], "the card's Update alone");
    const later = setup({ newest: false });
    later.state.lastUsed = later.now();
    later.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await later.updates.lookAll();
    later.cfg.codingAgents.autoUpdate = false;
    await later.updates.moveWaiting();
    assert.deepEqual(slots(later), [null, null]);
    assert.equal(existsSync(join(later.dir, "installed", "claude-code", "0.99.0")), false);
    // Refused in words, nothing installed: a Filament not newer, a set it can't vouch for, one past its size.
    const n = setup({ newest: false });
    /** @param {unknown} e @param {RegExp} words */
    const said = (e, words) => /** @type {any} */ (e).status === 400 && words.test(/** @type {any} */ (e).message);
    assert.throws(() => n.updates.prepare("0.9.86", rawClaude("0.99.0")), (e) => said(e, /^Filament 0\.9\.86 isn't newer than this one \(0\.9\.86\)$/));
    const elsewhere = rawClaude("0.99.0");
    elsewhere.agents["claude-code"].npm.lock[`node_modules/${CLAUDE_PKG}`].resolved = "https://example.com/claude-agent-acp-0.99.0.tgz";
    assert.throws(() => n.updates.prepare("0.9.87", elsewhere), (e) => said(e, /^Filament 0\.9\.87's tested-agents\.json: claude-code: .* doesn't come from npm's registry/));
    assert.throws(() => n.updates.prepare("0.9.87", { agents: {}, pad: "x".repeat(1024 * 1024) }), (e) => said(e, /^Filament 0\.9\.87's tested-agents\.json is more than 1 MB: it was not read$/));
    await n.updates.lookAll();
    assert.deepEqual(n.checks, []);
  });

  test("a readying's check is kept apart from this Filament's; one readied again names the later Filament; taken as this one's own while a move is under way, it waits for that move's end", async () => {
    // (fails before: yes — the review of the two slots: a readying's failure was filed as this Filament's, said on the
    // card and keeping its own look from that version; and taking it as its own beside a move under way, the move's end
    // forgot it)
    /** What waits here, and what waits for the next Filament. @param {ReturnType<typeof setup>} x */
    const slots = (x) => [x.updates.of("claude-code")?.waiting, x.updates.of("claude-code")?.ahead];
    // A readying that fails its check: said, the next Filament's to check again, nothing of it this Filament's.
    const t = setup({ newest: false, verdict: () => ({ ok: false, step: "mcp", why: "its model never heard the tool's answer", slow: false }) });
    t.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await t.updates.lookAll();
    assert.deepEqual([t.checks.length, slots(t), t.updates.of("claude-code")?.failed], [1, [null, null], null]);
    assert.equal(JSON.parse(readFileSync(join(t.dir, "updates.json"), "utf8")).agents["claude-code"].checked["0.99.0"], undefined);
    assert.ok(t.logs.some((l) => /claude-code 0\.99\.0, the version Filament 0\.9\.87 was tested with, did not .*: its model never heard the tool's answer\. Filament 0\.9\.87 checks it again at its first look/.test(l)), "said");
    // The same tree readied again for a later Filament: nothing installed again, and it waits for that one.
    const again = setup({ newest: false });
    again.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await again.updates.lookAll();
    again.updates.prepare("0.9.88", rawClaude("0.99.0"));
    await again.updates.lookAll();
    assert.deepEqual([again.checks.length, slots(again)], [1, [null, { version: "0.99.0", for: "0.9.88" }]]);
    // A move to this Filament's own program under way as its look takes the readied tree as its own too.
    const m = setup({ newest: false, tested: testedClaude("0.99.0") });
    await m.updates.lookAll();
    m.updates.prepare("0.9.87", rawClaude("0.100.0"));
    await until(() => m.updates.of("claude-code")?.ahead, "readied");
    /** @type {() => void} */
    let open = () => {};
    m.state.moveGate = new Promise((r) => (open = () => r(undefined)));
    m.advance(QUIET_MS);
    const moving = m.updates.moveWaiting();
    m.state.tested = testedClaude("0.100.0");
    const looking = m.updates.lookAll();
    await new Promise((r) => setTimeout(r, 50));
    open();
    await moving;
    await looking;
    assert.deepEqual([m.moves.map((x) => x.version), m.checks.length], [["0.99.0", "0.100.0"], 2], "the readied tree waited, then was moved to, nothing installed again");
    // Taken as this Filament's own, it waits through a restart, its check with it.
    const kept = setup({ newest: false });
    kept.state.running = true;
    kept.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await kept.updates.lookAll();
    kept.state.tested = testedClaude("0.99.0");
    await kept.updates.lookAll();
    kept.make();
    assert.deepEqual([kept.checks.length, slots(kept)], [1, [{ version: "0.99.0", asked: false }, null]]);
    // A version put back isn't readied, as the log says.
    const back = setup({ newest: false, tested: testedClaude("0.99.0") });
    await back.updates.lookAll();
    back.advance(QUIET_MS);
    await back.updates.moveWaiting();
    await back.updates.putBack("claude-code");
    back.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await back.updates.lookAll();
    assert.deepEqual([back.checks.length, slots(back)], [1, [null, null]]);
    assert.ok(back.logs.some((l) => /claude-code 0\.99\.0, the version Filament 0\.9\.87 was tested with, isn't readied: it was put back/.test(l)), "said");
  });

  test("at a release's first start, the program the Filament before readied is moved to before its turns go on, whoever used it last: a turn on its account waits for it, said on its card; a start of the same Filament holds nothing", async () => {
    // (fails before: yes — the owner's of 12-03: Filament went on with the chats a restart cut at once, on the program
    // that ran, and moved to the new one only once nobody had used it for an hour)
    const t = setup({ newest: false });
    t.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await t.updates.lookAll();
    t.state.tested = testedClaude("0.99.0");
    t.state.lastUsed = t.now();
    t.make("0.9.87");
    assert.equal(t.updates.heldFor("claude-code"), null, "nothing holds a turn before the start's work begins");
    const going = t.updates.beforeTurns();
    assert.equal(t.updates.beforeTurns(), going, "begun once");
    const held = t.updates.heldFor("claude-code");
    /** The steps its turn was told of. @type {string[]} */
    const steps = [];
    held?.on(() => steps.push(held.step()));
    assert.deepEqual([held?.agent, held?.version, held?.step()], ["Claude Code", "0.99.0", "waiting"]);
    assert.deepEqual(t.updates.of("claude-code")?.beforeTurns, { version: "0.99.0", step: "waiting" });
    assert.equal(t.updates.heldFor("codex"), null, "another agent's account");
    await held?.done;
    await going;
    assert.deepEqual(t.moves, [{ id: "claude-code", version: "0.99.0", command: testedAt(t.dir, "0.99.0") }], "used a moment ago, and moved");
    assert.deepEqual([steps, t.checks.length], [["moving"], 1], "nothing installed again");
    assert.deepEqual([t.updates.heldFor("claude-code"), t.updates.of("claude-code")?.beforeTurns], [null, null]);
    assert.equal(JSON.parse(readFileSync(join(t.dir, "updates.json"), "utf8")).filament, "0.9.87", "the next start of 0.9.87 is no release's first");
    // A turn's Send without it over a move under way waits it out.
    const m = setup({ newest: false });
    m.updates.prepare("0.9.87", rawClaude("0.99.0"));
    await m.updates.lookAll();
    m.state.tested = testedClaude("0.99.0");
    /** @type {() => void} */
    let open = () => {};
    m.state.moveGate = new Promise((r) => (open = () => r(undefined)));
    m.make("0.9.87");
    const moving = m.updates.beforeTurns();
    const h = m.updates.heldFor("claude-code");
    await until(() => h?.step() === "moving", "moving");
    let past = false;
    const skipped = h?.skip().then(() => (past = true));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(past, false, "the move under way is waited out");
    open();
    await skipped;
    await moving;
    assert.deepEqual(m.moves.map((x) => x.version), ["0.99.0"]);
    // The same Filament started again, a tested version waiting: nothing holds its turns; it moves at a quiet hour.
    const same = setup({ newest: false, tested: testedClaude("0.99.0") });
    same.state.lastUsed = same.now();
    await same.updates.lookAll();
    same.make();
    const again = same.updates.beforeTurns();
    assert.equal(same.updates.heldFor("claude-code"), null);
    await again;
    assert.deepEqual([same.moves, same.updates.of("claude-code")?.waiting], [[], { version: "0.99.0", asked: false }]);
  });

  test("at a release's first start with nothing readied, its program is installed and checked first, once the start's sweep is done, each step said; one that fails its check lets its turns go on with the program that ran", async () => {
    // (fails before: yes — as above; and the review of tv-restart: the install began beside the start's sweep of the
    // agents' folders, which could take the folder it wrote into)
    const t = setup({ newest: false });
    await t.updates.lookAll();
    t.state.tested = testedClaude("0.99.0");
    t.state.lastUsed = t.now();
    t.make("0.9.87");
    /** What the card said at each step. @type {any[]} */
    const said = [];
    /** @type {() => void} */
    let swept = () => {};
    const going = t.updates.beforeTurns(new Promise((r) => (swept = () => r(undefined))));
    const held = t.updates.heldFor("claude-code");
    held?.on(() => said.push([held.step(), t.updates.of("claude-code")?.beforeTurns?.step]));
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual([said, t.checks, held?.step()], [[], [], "waiting"], "nothing installed while the sweep runs");
    swept();
    await going;
    assert.deepEqual(said, [["installing", "installing"], ["checking", "checking"], ["moving", "moving"]]);
    assert.deepEqual([t.checks.map((c) => c.command), t.moves.map((x) => x.version)], [[testedAt(t.dir, "0.99.0")], ["0.99.0"]]);
    // Its check fails: said on its card, and its turns go on with the program that ran.
    const failing = setup({ newest: false, verdict: () => ({ ok: false, step: "mcp", why: "its model never heard the tool's answer", slow: false }) });
    await failing.updates.lookAll();
    failing.state.tested = testedClaude("0.99.0");
    failing.make("0.9.87");
    const f = failing.updates.beforeTurns();
    const fh = failing.updates.heldFor("claude-code");
    await fh?.done;
    await f;
    assert.deepEqual([failing.moves, failing.updates.of("claude-code")?.failed?.version, failing.updates.heldFor("claude-code")], [[], "0.99.0", null]);
    // Sent without it before its install began: the turn goes on with the program that runs, and so does every turn
    // that waited beside it; the install is left to the first look, and the move to a quiet hour.
    // (fails before: yes — the review of tv-restart: the other turns waited out the install and check for no move, and
    // the install held up the next agent's turns)
    const s = setup({ newest: false });
    await s.updates.lookAll();
    s.state.tested = testedClaude("0.99.0");
    s.state.lastUsed = s.now();
    s.make("0.9.87");
    const sent = s.updates.beforeTurns();
    const beside = s.updates.heldFor("claude-code");
    await s.updates.heldFor("claude-code")?.skip();
    assert.equal(await beside?.done.then(() => s.checks.length), 0, "the turn waiting beside it goes on at once, before any install or check");
    assert.deepEqual([s.updates.heldFor("claude-code"), s.updates.of("claude-code")?.beforeTurns], [null, null], "no other turn waits");
    await sent;
    assert.deepEqual([s.checks.length, s.moves], [0, []], "nothing installed at the start");
    await s.updates.lookAll();
    assert.deepEqual([s.checks.length, s.updates.of("claude-code")?.waiting], [1, { version: "0.99.0", asked: false }], "the first look takes it");
    s.advance(QUIET_MS);
    await s.updates.moveWaiting();
    assert.deepEqual(s.moves.map((x) => x.version), ["0.99.0"]);
  });

  test("the private worker notice is for upgrades across 0.9.94, including skipped releases", () => {
    const fresh = setup({ newest: false });
    fresh.make("0.9.94");
    assert.equal(fresh.updates.upgradedPast("0.9.94"), false);
    for (const [from, to, expected] of /** @type {const} */ ([
      ["0.9.92", "0.9.93", false], ["0.9.93", "0.9.94", true], ["0.9.91", "0.10.0", true],
      ["0.9.94", "0.9.94", false], ["0.9.94", "0.10.0", false], ["0.10.0", "0.9.94", false],
    ])) {
      const t = setup({ newest: false });
      writeFileSync(join(t.dir, "updates.json"), JSON.stringify({ filament: from, agents: {} }));
      t.make(to);
      assert.equal(t.updates.upgradedPast("0.9.94"), expected, from + " to " + to);
    }
  });

  test("what makes a release's first start: an updates.json another Filament wrote, or one written before it named any; none at all is none, and the switch off holds only the person's own Update", async () => {
    // (fails before: yes — as above)
    /** @param {ReturnType<typeof setup>} x */
    const holds = async (x) => {
      const going = x.updates.beforeTurns();
      const said = x.updates.heldFor("claude-code")?.version ?? null;
      await going;
      return said;
    };
    // No updates.json: Filament's first start here; its first look takes what it was tested with.
    const fresh = setup({ newest: false, tested: testedClaude("0.99.0") });
    assert.equal(await holds(fresh), null);
    // One a Filament before this record wrote, which names none.
    const older = setup({ newest: false });
    writeFileSync(join(older.dir, "updates.json"), JSON.stringify({ agents: {} }));
    older.state.tested = testedClaude("0.99.0");
    older.make("0.9.87");
    assert.equal(await holds(older), "0.99.0");
    // The switch off: this Filament's own program isn't taken; the person's Update that waits is moved to.
    const off = setup({ newest: false, auto: false });
    writeFileSync(join(off.dir, "updates.json"), JSON.stringify({ filament: "0.9.86", agents: {} }));
    off.state.tested = testedClaude("0.99.0");
    off.make("0.9.87");
    assert.equal(await holds(off), null);
    assert.deepEqual([off.checks, off.moves], [[], []]);
    assert.equal(JSON.parse(readFileSync(join(off.dir, "updates.json"), "utf8")).filament, "0.9.87", "nothing moved: its next start is no release's first all the same");
    const asked = setup({ newest: false, auto: false, tested: testedClaude("0.100.0") });
    asked.state.running = true;
    await asked.updates.update("claude-code");
    asked.state.running = false;
    asked.make("0.9.87");
    assert.equal(await holds(asked), "0.100.0");
    assert.deepEqual(asked.moves.map((x) => x.version), ["0.100.0"]);
  });

  test("a release's first start cut short is its first again; an agent that can't be read holds nothing, said in the log", async () => {
    // (fails before: yes — the review of tv-restart: every write of updates.json named this Filament, so a stop before
    // the move made the next start no release's first; and a throw while reading an agent left its turns waiting)
    const t = setup({ newest: false });
    await t.updates.lookAll();
    t.state.tested = testedClaude("0.99.0");
    t.make("0.9.87");
    /** @type {() => void} */
    let swept = () => {};
    const going = t.updates.beforeTurns(new Promise((r) => (swept = () => r(undefined))));
    const held = t.updates.heldFor("claude-code");
    t.updates.stop();
    await held?.done;
    swept();
    await going;
    /** The Filament updates.json is written under. @param {ReturnType<typeof setup>} x */
    const writtenAs = (x) => JSON.parse(readFileSync(join(x.dir, "updates.json"), "utf8")).filament;
    assert.deepEqual([t.moves, writtenAs(t)], [[], "0.9.86"]);
    t.make("0.9.87");
    const again = t.updates.beforeTurns();
    assert.equal(t.updates.heldFor("claude-code")?.version, "0.99.0", "its first start again");
    await again;
    assert.deepEqual([t.moves.map((x) => x.version), writtenAs(t)], [["0.99.0"], "0.9.87"]);
    // Installed and checked, its move not made yet: what was kept meanwhile is still under the Filament before.
    const m = setup({ newest: false });
    await m.updates.lookAll();
    m.state.tested = testedClaude("0.99.0");
    m.make("0.9.87");
    /** @type {() => void} */
    let open = () => {};
    m.state.moveGate = new Promise((r) => (open = () => r(undefined)));
    const moving = m.updates.beforeTurns();
    const h = m.updates.heldFor("claude-code");
    await until(() => h?.step() === "moving", "installed, checked, moving");
    assert.deepEqual([m.checks.length, m.updates.of("claude-code")?.waiting?.version, writtenAs(m)], [1, "0.99.0", "0.9.86"]);
    m.updates.stop();
    open();
    await moving;
    assert.equal(writtenAs(m), "0.9.86", "stopped before its end");
    // Its receipt unreadable as the start reads it: said, and nothing held.
    const r = setup({ newest: false });
    await r.updates.lookAll();
    r.state.tested = testedClaude("0.99.0");
    r.make("0.9.87");
    const receipt = r.installs.receipt;
    r.installs.receipt = () => {
      throw new Error("its receipt can't be read");
    };
    let read;
    try {
      read = r.updates.beforeTurns();
    } finally {
      r.installs.receipt = receipt;
    }
    assert.equal(r.updates.heldFor("claude-code"), null);
    await read;
    assert.ok(r.logs.some((l) => /claude-code could not be read at Filament 0\.9\.87's first start here \(its receipt can't be read\): its turns go on as they are/.test(l)), "said");
  });
});

// @ts-check
// The pin script (scripts/pin-agents.mjs; the owner's of 12-03: each update of Filament brings the agents' programs it
// was tested with): an npm agent's tree from npm's lock, made a tested tree and refused in words where the set can't
// vouch for a package by its own tarball; Antigravity's downloads of one version from Google's feed, each other system
// said; each agent installed and checked before it is written, one that fails keeping its entry; a version past the
// catalogue's hold refused; `--check`, the release's gate, refusing a set a Filament can't read or one that leaves out
// an agent or a system Filament's builds run on; and the real steps, through npm's stand-in.
import "./helpers/clean-env.js";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KNOWN_AGENTS, TESTED_MAX_BYTES } from "../src/core/catalogues.js";
import { AGY_FEED_URL, feedTarget } from "../src/adapters/agents/agy-feed.js";
import { readTested } from "../src/adapters/agents/tested.js";
import { checkSet, downloadsOf, FEED_SYSTEMS, lockOf, pinAgents, readFeed, realSteps, SET_FILE, setText, SHIPPED_SYSTEMS } from "../scripts/pin-agents.mjs";
import { CHECKED } from "../src/adapters/agents/vet/check.js";
import { SERVER_TARGETS } from "../scripts/dist-server.mjs";
import { npmOnPath } from "./helpers/npm-on-path.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const CLAUDE_PKG = "@agentclientprotocol/claude-agent-acp";
const CODEX_PKG = "@openai/codex";
const SHA = (/** @type {string} */ c) => `sha512-${c.repeat(86)}==`;
const HEX = "ab".repeat(64);
const BUCKET = "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.23-1/";
const TODAY = "2026-12-03";

/** @param {string} pkg @param {string} v */
const tarball = (pkg, v) => `https://registry.npmjs.org/${pkg}/-/${pkg.split("/").pop()}-${v}.tgz`;

/**
 * npm's package-lock.json for a project that asks for `pkg` at `version`, as `npm install --package-lock-only` writes
 * it: the project's own entry, the package with its command and the descriptive fields npm keeps, and a dependency.
 * @param {string} pkg @param {string} version @param {Record<string, any>} [more]  more packages by folder
 * @returns {any}
 */
const lockfile = (pkg, version, more = {}) => ({
  name: "filament-pin",
  version: "0.0.0",
  lockfileVersion: 3,
  requires: true,
  packages: {
    "": { name: "filament-pin", version: "0.0.0", dependencies: { [pkg]: version } },
    [`node_modules/${pkg}`]: { version, resolved: tarball(pkg, version), integrity: SHA("A"), license: "Apache-2.0", funding: { url: "https://example.com/fund" }, dependencies: { zod: "^4.0.0" }, bin: { [pkg.split("/").pop() || pkg]: "dist/index.js" }, engines: { node: ">=22" } },
    "node_modules/zod": { version: "4.6.7", resolved: tarball("zod", "4.6.7"), integrity: SHA("B"), license: "MIT", deprecated: "use zod 5" },
    ...more,
  },
});

/** Google's feed's answer for a system, at a version. @param {string} system @param {string} [version] */
const release = (system, version = "1.5.23") => ({ version, url: `${BUCKET.replace("1.5.23", version)}${system}/cli_${system}`, sha512: HEX });

/**
 * A stand-in for Google's feed: each system's answer (a release, or a status), each ask kept.
 * @param {(system: string) => any} answer
 */
function feedFetch(answer) {
  /** @type {string[]} */
  const asked = [];
  /** @param {any} url */
  const get = async (url) => {
    asked.push(String(url));
    const a = answer(String(url).slice(`${AGY_FEED_URL}/`.length, -".json".length));
    return typeof a === "number" ? new Response("no", { status: a }) : new Response(JSON.stringify(a));
  };
  return { asked, get: /** @type {any} */ (get) };
}

/** Every system's answer at one version, as the feed's reader gives them. */
const allAt = (/** @type {string} */ version) => Object.fromEntries(FEED_SYSTEMS.map((s) => [s, release(s, version)]));

/**
 * A whole set as the script writes it: Claude's adapter and Codex at their versions, Antigravity on every system.
 * @param {{ claude?: string, codex?: string, agy?: string, at?: string }} [v] @returns {any}
 */
const fullSet = ({ claude = "0.114.0", codex = "0.173.0", agy = "1.5.23", at = TODAY } = {}) => ({
  agents: {
    "claude-code": { version: claude, at, npm: { package: CLAUDE_PKG, lock: lockOf(lockfile(CLAUDE_PKG, claude), CLAUDE_PKG) } },
    "antigravity-acp": { version: agy, at, feed: Object.fromEntries(FEED_SYSTEMS.map((s) => [s, { url: release(s, agy).url, sha512: HEX }])) },
    codex: { version: codex, at, npm: { package: CODEX_PKG, lock: lockOf(lockfile(CODEX_PKG, codex), CODEX_PKG) } },
  },
});

/**
 * Stand-ins for a pin's steps, each call kept: npm's newest release, the resolve, the feed, the install and the check;
 * `fail` names the agents whose check fails.
 * @param {{ newest?: Record<string, string>, feed?: Record<string, any>, fail?: string[], resolve?: (pkg: string, v: string) => any }} [o]
 */
function stand({ newest = { [CLAUDE_PKG]: "0.114.0", [CODEX_PKG]: "0.173.0" }, feed = allAt("1.5.23"), fail = [], resolve } = {}) {
  /** @type {{ newest: [string, string | null][], resolve: [string, string][], installed: any[], checked: [string, string][] }} */
  const calls = { newest: [], resolve: [], installed: [], checked: [] };
  /** @type {import("../scripts/pin-agents.mjs").PinSteps} */
  const steps = {
    newest: async (pkg, below) => (calls.newest.push([pkg, below]), newest[pkg] ?? null),
    resolve: (pkg, v) => (calls.resolve.push([pkg, v]), resolve ? resolve(pkg, v) : lockOf(lockfile(pkg, v), pkg)),
    feed: async () => feed,
    install: async (t) => (calls.installed.push(t), `/programs/${t.id}/${t.version}`),
    check: async (t, command) => {
      calls.checked.push([t.id, command]);
      return fail.includes(t.id) ? { ok: false, version: t.version, step: "mcp", why: "its model never heard the tool's answer", slow: false, ms: 900 } : { ok: true, version: t.version, ms: 1200 };
    },
  };
  return { calls, steps };
}

/** What a run of the script said, on each of its outputs. */
const said = () => {
  const o = { out: "", err: "" };
  return { o, out: (/** @type {string} */ t) => void (o.out += t), err: (/** @type {string} */ t) => void (o.err += t) };
};

let root = "";
before(() => {
  root = mkdtempSync(join(tmpdir(), "filament-pin-test-"));
});
after(() => removeTreeSync(root));
let n = 0;
/** A set's file in a folder of its own, holding `set`. @param {any} set */
const setFile = (set) => {
  const file = join(mkdtempSync(join(root, `set-${n++}-`)), "tested-agents.json");
  writeFileSync(file, typeof set === "string" ? set : `${JSON.stringify(set, null, 2)}\n`);
  return file;
};

describe("an npm agent's tree, from npm's lock", () => {
  test("made a tested tree: the project's own entry and the fields that only describe a package left out, as a Filament reads it", () => {
    // (fails before: yes — there was no pin script: the build's set stayed empty, and no release brought its agents' programs)
    const lock = lockOf(lockfile(CLAUDE_PKG, "0.114.0"), CLAUDE_PKG);
    assert.deepEqual(Object.keys(lock), [`node_modules/${CLAUDE_PKG}`, "node_modules/zod"]);
    assert.equal(lock[`node_modules/${CLAUDE_PKG}`].license, undefined);
    assert.equal(lock[`node_modules/${CLAUDE_PKG}`].funding, undefined);
    assert.equal(lock["node_modules/zod"].deprecated, undefined);
    assert.deepEqual(lock[`node_modules/${CLAUDE_PKG}`].bin, { "claude-agent-acp": "dist/index.js" });
    const t = readTested({ agents: { "claude-code": { version: "0.114.0", at: TODAY, npm: { package: CLAUDE_PKG, lock } } } }).agents["claude-code"];
    assert.equal(Object.keys(t.npm?.lock || {}).length, 2);
  });

  test("a tree the set can't vouch for package by package is refused in words that name the package, never trimmed to fit", () => {
    // (fails before: yes — the review of tv-lock: a bundled tree was to be said in words by the pin script; without it
    // the set would hold a package whose bundled ones it names no tarball of)
    const top = `node_modules/${CLAUDE_PKG}`;
    assert.throws(() => lockOf({ ...lockfile(CLAUDE_PKG, "0.114.0"), lockfileVersion: 1 }, CLAUDE_PKG), /isn't npm's, of lockfileVersion 2 or 3/);
    assert.throws(() => lockOf(lockfile(CLAUDE_PKG, "0.114.0"), CODEX_PKG), /the tree doesn't hold @openai\/codex/);
    const inBundle = lockfile(CLAUDE_PKG, "0.114.0", { [`${top}/node_modules/left-pad`]: { version: "1.3.0", inBundle: true, license: "MIT" } });
    assert.throws(() => lockOf(inBundle, CLAUDE_PKG), new RegExp(`${top}/node_modules/left-pad comes inside another package's tarball \\(bundled\\): a tested tree names each package by its own tarball`));
    const bundles = lockfile(CLAUDE_PKG, "0.114.0");
    bundles.packages[top].bundleDependencies = ["left-pad"];
    assert.throws(() => lockOf(bundles, CLAUDE_PKG), new RegExp(`${top} bundles packages inside its own tarball`));
    // An empty list bundles nothing.
    bundles.packages[top].bundleDependencies = [];
    assert.ok(lockOf(bundles, CLAUDE_PKG)[top]);
    const shrinkwrap = lockfile(CLAUDE_PKG, "0.114.0");
    shrinkwrap.packages["node_modules/zod"].hasShrinkwrap = true;
    assert.throws(() => lockOf(shrinkwrap, CLAUDE_PKG), /node_modules\/zod carries a shrinkwrap of its own/);
    const link = lockfile(CLAUDE_PKG, "0.114.0", { "node_modules/local": { resolved: "../local", link: true } });
    assert.throws(() => lockOf(link, CLAUDE_PKG), /node_modules\/local is a link to a folder/);
  });
});

describe("Antigravity's downloads, from Google's feed", () => {
  test("every system read; the downloads of one version kept, each system that names another or can't be read said", async () => {
    // (fails before: yes — no reader of the feed for other systems than this computer's)
    const f = feedFetch((s) => (s === "darwin_amd64" ? release(s, "1.5.22") : s === "linux_arm64" ? 404 : s === "linux_amd64" ? { ...release(s), sha512: "short" } : release(s)));
    const answers = await readFeed(f.get);
    assert.deepEqual([...f.asked].sort(), FEED_SYSTEMS.map((s) => `${AGY_FEED_URL}/${s}.json`).sort());
    const { feed, left } = downloadsOf(answers, "1.5.23");
    assert.deepEqual(Object.keys(feed), ["darwin_arm64", "windows_amd64", "windows_arm64"]);
    assert.deepEqual(feed.windows_amd64, { url: release("windows_amd64").url, sha512: HEX });
    assert.deepEqual(left, [
      "darwin_amd64: the feed names 1.5.22",
      "linux_amd64: the feed couldn't be read (its checksum isn't a SHA-512)",
      "linux_arm64: the feed couldn't be read (it answered 404)",
    ]);
  });

  test("the systems a release's Antigravity must name are those Filament's own builds run on", () => {
    // (fails before: yes — new; a system dropped from SHIPPED_SYSTEMS, or a build added without it, fails here)
    const built = SERVER_TARGETS.map((t) => {
      const [platform, arch] = t.split("-");
      return feedTarget(platform, arch);
    });
    assert.deepEqual([...SHIPPED_SYSTEMS].sort(), [...built].sort());
    for (const s of SHIPPED_SYSTEMS) assert.ok(FEED_SYSTEMS.includes(s), s);
  });
});

describe("--check, the release's gate", () => {
  test("a set a release can take passes and says each agent; each it can't is refused in words", async () => {
    // (fails before: yes — no gate: a release could carry a set a Filament can't read, or one that leaves an agent out)
    const good = setText(readTested(fullSet()));
    assert.equal(Object.keys(checkSet(good).agents).length, 3);
    assert.throws(() => checkSet("{"), /it isn't JSON/);
    const address = fullSet();
    address.agents["claude-code"].npm.lock["node_modules/zod"].dependencies = { evil: "https://example.com/evil.tgz" };
    assert.throws(() => checkSet(JSON.stringify(address)), /claude-code: node_modules\/zod's dependencies asks for something other than npm's registry's packages/);
    const noCodex = fullSet();
    delete noCodex.agents.codex;
    assert.throws(() => checkSet(JSON.stringify(noCodex)), /it names no tested program of codex: `npm run pin:agents` pins them/);
    const noMac = fullSet();
    delete noMac.agents["antigravity-acp"].feed.darwin_arm64;
    assert.throws(() => checkSet(JSON.stringify(noMac)), /antigravity-acp 1\.5\.23 names no download for darwin_arm64, which Filament's builds run on/);
    // One a Filament wouldn't read, as fetchTested refuses it: past TESTED_MAX_BYTES.
    assert.throws(() => checkSet(good + " ".repeat(TESTED_MAX_BYTES)), new RegExp(`past the ${TESTED_MAX_BYTES} a Filament reads`));

    const s = said();
    assert.equal(await pinAgents({ args: ["--check"], file: setFile(good), ...s }), 0);
    assert.match(s.o.out, /^claude-code 0\.114\.0, checked 2026-12-03: 2 packages$/m);
    assert.match(s.o.out, /^antigravity-acp 1\.5\.23, checked 2026-12-03: downloads for darwin_amd64, darwin_arm64, linux_amd64, linux_arm64, windows_amd64, windows_arm64$/m);
    const bad = said();
    assert.equal(await pinAgents({ args: ["--check"], file: setFile(noCodex), ...bad }), 1);
    assert.match(bad.o.err, /tested-agents\.json can't go into a release: it names no tested program of codex/);
  });

  test("the set this build ships passes the gate a release's tag runs", () => {
    // (fails before: yes — the build shipped an empty set, which the gate refuses: no tested program of claude-code,
    // antigravity-acp, codex)
    assert.deepEqual(Object.keys(checkSet(readFileSync(SET_FILE, "utf8")).agents).sort(), Object.keys(CHECKED).sort());
  });
});

describe("a pin", () => {
  test("every agent: its newest release resolved, installed and checked, then written as a Filament reads it, with the day", async () => {
    // (fails before: yes — no pin script)
    const file = setFile({ agents: {} });
    const { calls, steps } = stand();
    const s = said();
    assert.equal(await pinAgents({ args: [], file, steps, today: TODAY, system: "windows_amd64", ...s }), 0);
    assert.deepEqual(calls.newest, [[CLAUDE_PKG, null], [CODEX_PKG, null]]);
    assert.deepEqual(calls.resolve, [[CLAUDE_PKG, "0.114.0"], [CODEX_PKG, "0.173.0"]]);
    // Each installed as tested.js reads it, then checked by the command its install answered.
    assert.deepEqual(calls.installed.map((t) => [t.id, t.version, !!t.npm, !!t.feed]), [["claude-code", "0.114.0", true, false], ["antigravity-acp", "1.5.23", false, true], ["codex", "0.173.0", true, false]]);
    assert.deepEqual(calls.checked, [["claude-code", "/programs/claude-code/0.114.0"], ["antigravity-acp", "/programs/antigravity-acp/1.5.23"], ["codex", "/programs/codex/0.173.0"]]);
    const text = readFileSync(file, "utf8");
    const set = checkSet(text);
    assert.equal(text, setText(set), "written in its own shape, agents by id");
    assert.deepEqual(Object.keys(JSON.parse(text).agents), ["antigravity-acp", "claude-code", "codex"]);
    assert.deepEqual(Object.values(set.agents).map((t) => [t.id, t.version, t.at]), [["antigravity-acp", "1.5.23", TODAY], ["claude-code", "0.114.0", TODAY], ["codex", "0.173.0", TODAY]]);
    assert.deepEqual(Object.keys(set.agents["antigravity-acp"].feed || {}), [...FEED_SYSTEMS].sort());
    assert.match(s.o.out, /^codex 0\.173\.0: pinned$/m);
    assert.match(s.o.err, /^claude-code 0\.114\.0: passed the offline check in 1\.2 s$/m);
    assert.doesNotMatch(s.o.out + s.o.err, /—/, "no em dash in what it says");
  });

  test("an agent that fails keeps the entry it had and says why; the rest are written, and the run ends with 1; none pinned writes nothing", async () => {
    // (fails before: yes — no pin script)
    const old = fullSet({ claude: "0.113.0", codex: "0.170.0", agy: "1.5.22", at: "2026-11-01" });
    const file = setFile(old);
    const { steps } = stand({ fail: ["codex"] });
    const s = said();
    assert.equal(await pinAgents({ args: [], file, steps, today: TODAY, system: "windows_amd64", ...s }), 1);
    const set = readTested(JSON.parse(readFileSync(file, "utf8")));
    assert.equal(set.agents["claude-code"].version, "0.114.0");
    assert.equal(set.agents["antigravity-acp"].version, "1.5.23");
    assert.deepEqual([set.agents.codex.version, set.agents.codex.at], ["0.170.0", "2026-11-01"]);
    assert.match(s.o.err, /^codex: not pinned \(its check failed: it did not call an MCP server's tool and hand its model the answer \(mcp\): its model never heard the tool's answer\); it stays at 0\.170\.0, checked 2026-11-01$/m);

    const before = readFileSync(file, "utf8");
    const none = stand({ fail: ["claude-code", "codex", "antigravity-acp"] });
    assert.equal(await pinAgents({ args: [], file, steps: none.steps, today: "2026-12-04", system: "windows_amd64", ...said() }), 1);
    assert.equal(readFileSync(file, "utf8"), before, "nothing written");
  });

  test("a version asked for is pinned at it and the others stay; one past the catalogue's hold, or an Antigravity the feed doesn't name for this computer, is refused in words", async () => {
    // (fails before: yes — no pin script)
    const old = fullSet({ claude: "0.112.0", codex: "0.170.0", agy: "1.5.22", at: "2026-11-01" });
    const file = setFile(old);
    const one = stand();
    assert.equal(await pinAgents({ args: ["claude-code@0.113.0"], file, steps: one.steps, today: TODAY, system: "windows_amd64", ...said() }), 0);
    assert.deepEqual([one.calls.newest, one.calls.resolve], [[], [[CLAUDE_PKG, "0.113.0"]]]);
    const set = readTested(JSON.parse(readFileSync(file, "utf8")));
    assert.deepEqual(Object.values(set.agents).map((t) => [t.id, t.version]), [["antigravity-acp", "1.5.22"], ["claude-code", "0.113.0"], ["codex", "0.170.0"]]);

    // A hold: npm's newest is asked for below it, and a version at it is refused before anything is installed.
    const held = KNOWN_AGENTS.map((a) => (a.id === "codex" ? { ...a, updateHold: { from: "0.172.0", why: "its protocol changed" } } : a));
    const h = stand({ newest: { [CODEX_PKG]: "0.171.0" } });
    assert.equal(await pinAgents({ args: ["codex"], file, steps: h.steps, agents: held, today: TODAY, system: "windows_amd64", ...said() }), 0);
    assert.deepEqual(h.calls.newest, [[CODEX_PKG, "0.172.0"]]);
    const past = stand();
    const s = said();
    assert.equal(await pinAgents({ args: ["codex@0.172.0"], file, steps: past.steps, agents: held, today: TODAY, system: "windows_amd64", ...s }), 1);
    assert.match(s.o.err, /codex: not pinned \(the catalogue holds it below 0\.172\.0 \(its protocol changed\)\); it stays at 0\.171\.0/);
    assert.deepEqual(past.calls.installed, []);

    // Antigravity: only the release the feed names for this computer has a SHA-512 to pin.
    const agy = said();
    assert.equal(await pinAgents({ args: ["antigravity-acp@1.5.22"], file, steps: stand().steps, today: TODAY, system: "windows_amd64", ...agy }), 1);
    assert.match(agy.o.err, /Google's feed names 1\.5\.23 for windows_amd64: only the release it names has a SHA-512 to pin/);
    const nowhere = said();
    assert.equal(await pinAgents({ args: ["antigravity-acp"], file, steps: stand().steps, today: TODAY, system: null, ...nowhere }), 1);
    assert.match(nowhere.o.err, /Google's feed names no release for this computer, where the check runs/);
    const unread = said();
    assert.equal(await pinAgents({ args: ["antigravity-acp"], file, steps: stand({ feed: { ...allAt("1.5.23"), windows_amd64: { error: "it answered 503" } } }).steps, today: TODAY, system: "windows_amd64", ...unread }), 1);
    assert.match(unread.o.err, /Google's feed for windows_amd64 couldn't be read \(it answered 503\)/);
    // Each other system that names another version is said, and the set keeps the systems that name this one.
    const some = said();
    assert.equal(await pinAgents({ args: ["antigravity-acp"], file, steps: stand({ feed: { ...allAt("1.5.23"), darwin_amd64: release("darwin_amd64", "1.5.24") } }).steps, today: TODAY, system: "windows_amd64", ...some }), 0);
    assert.match(some.o.err, /^antigravity-acp 1\.5\.23: no download for darwin_amd64: the feed names 1\.5\.24$/m);
    assert.equal(readTested(JSON.parse(readFileSync(file, "utf8"))).agents["antigravity-acp"].feed?.darwin_amd64, undefined);
    // (fails before: yes — the review of tv-script: a system Filament's builds run on, left out as Google's release reached
    // it later, replaced a whole entry with one the release's gate refuses) One of those keeps the entry it had.
    const before = readTested(JSON.parse(readFileSync(file, "utf8"))).agents["antigravity-acp"];
    const staged = said();
    const rollout = { ...allAt("1.5.25"), linux_arm64: release("linux_arm64", "1.5.24"), darwin_arm64: { error: "it answered 503" } };
    assert.equal(await pinAgents({ args: ["antigravity-acp"], file, steps: stand({ feed: rollout }).steps, today: "2026-12-05", system: "windows_amd64", ...staged }), 1);
    assert.match(staged.o.err, /antigravity-acp: not pinned \(Google's feed names 1\.5\.25 for none of darwin_arm64, linux_arm64 yet, which Filament's builds run on: pin it again once it does\); it stays at 1\.5\.23, checked 2026-12-03/);
    assert.deepEqual(readTested(JSON.parse(readFileSync(file, "utf8"))).agents["antigravity-acp"], before);
  });

  test("an entry that no longer reads is pinned anew where it is asked for, and keeps the set from being written where it isn't; one Filament no longer checks is left out; 0 means ready for a release", async () => {
    // (fails before: yes — the review of tv-script: one entry the reader had grown stricter for kept every agent from
    // being pinned again, and the file as git had it failed the same way)
    const stale = fullSet({ claude: "0.112.0", at: "2026-11-01" });
    stale.agents["claude-code"].npm.lock["node_modules/zod"].license = "MIT";
    stale.agents["cursor-agent"] = stale.agents.codex;
    const file = setFile(stale);
    const anew = said();
    assert.equal(await pinAgents({ args: ["claude-code"], file, steps: stand().steps, today: TODAY, system: "windows_amd64", ...anew }), 0);
    assert.match(anew.o.err, /^claude-code: node_modules\/zod has "license", which a tested tree doesn't hold \(its entry no longer reads as a Filament reads it: it is pinned anew\)$/m);
    assert.match(anew.o.err, /^cursor-agent: Filament checks no program of it, so its entry is left out$/m);
    assert.match(anew.o.out, /^It can go into a release\.$/m);
    const set = readTested(JSON.parse(readFileSync(file, "utf8")));
    assert.deepEqual(Object.values(set.agents).map((t) => [t.id, t.version]), [["antigravity-acp", "1.5.23"], ["claude-code", "0.114.0"], ["codex", "0.173.0"]]);

    stale.agents.codex.npm.lock["node_modules/zod"].license = "MIT";
    const held = setFile(stale);
    const whole = said();
    assert.equal(await pinAgents({ args: ["claude-code"], file: held, steps: stand().steps, today: TODAY, system: "windows_amd64", ...whole }), 1);
    assert.match(whole.o.err, /can't be written whole: codex: node_modules\/zod has "license".*Pin it too \(npm run pin:agents -- codex\), or put the file back as git has it/);
    assert.equal(readFileSync(held, "utf8"), `${JSON.stringify(stale, null, 2)}\n`, "nothing written");

    // Pinned as asked, into a set a release can't take yet: said, and 1.
    const first = setFile({ agents: {} });
    const one = said();
    assert.equal(await pinAgents({ args: ["codex"], file: first, steps: stand().steps, today: TODAY, system: "windows_amd64", ...one }), 1);
    assert.match(one.o.out, /^codex 0\.173\.0: pinned$/m);
    assert.match(one.o.err, /^It can't go into a release yet: it names no tested program of claude-code, antigravity-acp/m);
  });

  test("words it doesn't know end with 2; a set's file it can't read is left as it is, with 1; a set past what a Filament reads is not written", async () => {
    // (fails before: yes — no pin script)
    for (const args of [["nope"], ["codex@latest"], ["claude-code@0.114"]]) {
      const s = said();
      assert.equal(await pinAgents({ args, file: setFile({ agents: {} }), steps: stand().steps, ...s }), 2, args.join(" "));
      assert.match(s.o.err, /^usage: node scripts\/pin-agents\.mjs/);
    }
    const broken = setFile("{ not a set");
    const s = said();
    assert.equal(await pinAgents({ args: [], file: broken, steps: stand().steps, ...s }), 1);
    assert.match(s.o.err, /can't be read as a set \(.*\): put it right, or back as git has it, before pinning/);
    assert.equal(readFileSync(broken, "utf8"), "{ not a set");

    // A tree of thousands of packages: the set would be past TESTED_MAX_BYTES, which a Filament refuses whole.
    const many = Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`node_modules/p${i}`, { version: "1.0.0", resolved: tarball(`p${i}`, "1.0.0"), integrity: SHA("C") }]));
    const file = setFile({ agents: {} });
    const big = said();
    assert.equal(await pinAgents({ args: ["claude-code"], file, steps: stand({ resolve: (pkg, v) => lockOf(lockfile(pkg, v, many), pkg) }).steps, today: TODAY, ...big }), 1);
    assert.match(big.o.err, new RegExp(`the set would be \\d+ bytes, past the ${TESTED_MAX_BYTES} a Filament reads \\(TESTED_MAX_BYTES\\): nothing written`));
    assert.equal(readFileSync(file, "utf8"), `${JSON.stringify({ agents: {} }, null, 2)}\n`);
  });
});

describe("the real steps, through npm's stand-in", () => {
  /** @type {() => void} */
  let putBack = () => {};
  let home = "";
  before(() => {
    home = mkdtempSync(join(root, "npm-"));
    putBack = npmOnPath(home);
    process.env.FAKE_NPM_LOG = join(home, "npm.jsonl");
  });
  after(() => {
    putBack();
    delete process.env.FAKE_NPM_LOG;
  });

  test("npm resolves the tree against npm's own registry with no package's scripts and every peer, and it installs as a person's Filament installs it, in a folder gone after", async () => {
    // (fails before: yes — no pin script)
    const file = setFile(fullSet({ claude: "0.113.0" }));
    /** @type {string[]} */
    const commands = [];
    const s = said();
    const steps = {
      ...realSteps({ log: () => {}, say: s.err }),
      newest: async () => "0.114.0",
      /** @type {import("../scripts/pin-agents.mjs").PinSteps["check"]} */
      check: async (t, command) => {
        commands.push(command);
        assert.ok(existsSync(command), `${command} is there as it is checked`);
        return { ok: true, version: t.version, ms: 5 };
      },
    };
    assert.equal(await pinAgents({ args: ["claude-code"], file, steps, today: TODAY, ...s }), 0, s.o.err);
    const runs = readFileSync(join(home, "npm.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    // (fails before: yes — the review of tv-script: `legacy-peer-deps` in the person's own npm settings left the peers out)
    assert.deepEqual(runs[0].argv, ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", "--legacy-peer-deps=false", "--registry", "https://registry.npmjs.org/"]);
    assert.deepEqual(runs[1].argv.filter((/** @type {string} */ a) => a.startsWith("--") || a === "ci"), ["ci", "--prefix", "--ignore-scripts", "--no-audit", "--no-fund", "--legacy-peer-deps=false", "--include=optional", "--include=peer"]);
    const t = readTested(JSON.parse(readFileSync(file, "utf8"))).agents["claude-code"];
    assert.deepEqual(Object.keys(t.npm?.lock || {}), [`node_modules/${CLAUDE_PKG}`]);
    assert.equal(/** @type {any} */ (t.npm?.lock[`node_modules/${CLAUDE_PKG}`]).license, undefined);
    assert.match(commands[0], /claude-agent-acp(\.cmd)?$/);
    assert.ok(!existsSync(commands[0]), "the throwaway folder is gone");
  });

  test("npm's failure to resolve is said in npm's words, and the set stays as it was", async () => {
    // (fails before: yes — no pin script)
    const file = setFile({ agents: {} });
    process.env.FAKE_NPM_FAIL = "1";
    const s = said();
    try {
      assert.equal(await pinAgents({ args: ["codex@0.173.0"], file, steps: { ...realSteps({ log: () => {}, say: s.err }), check: async () => assert.fail("nothing to check") }, today: TODAY, ...s }), 1);
    } finally {
      delete process.env.FAKE_NPM_FAIL;
    }
    // npm's error lines, whole, and none of its progress.
    assert.match(s.o.err, /codex: not pinned \(npm couldn't resolve @openai\/codex 0\.173\.0: npm ERR! code ETARGET npm ERR! notarget No matching version found for @openai\/codex@0\.173\.0\.\)/);
    assert.doesNotMatch(s.o.err, /http fetch/);
    assert.equal(readFileSync(file, "utf8"), `${JSON.stringify({ agents: {} }, null, 2)}\n`);
  });
});

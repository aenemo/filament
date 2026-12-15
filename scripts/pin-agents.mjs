#!/usr/bin/env node
// @ts-check
// `npm run pin:agents`: the coding agents' programs this Filament release is tested with, pinned in the build's set
// (src/adapters/agents/tested-agents.json, read by tested.js; the owner's of 12-03: each update of Filament brings the
// agents' programs it was tested with, rather than leaving each person to update them). For each agent Filament checks
// offline (vet/check.js `CHECKED`), the version is resolved, installed exactly as a person's Filament will install it,
// in a throwaway folder, and passed through the same offline check an update passes before Filament moves to it; only
// a version that passes is written, with the day it was checked.
//   node scripts/pin-agents.mjs                         every agent, at its newest release Filament may take
//   node scripts/pin-agents.mjs claude-code@0.114.0 codex   these alone, the first at that version; the rest stay
//   node scripts/pin-agents.mjs --check                 the set as a release takes it, or why not (build.yml's gate)
//
// An npm agent's whole tree is pinned, as npm resolves it for the version (`npm install --package-lock-only` against
// npm's own registry, whatever registry this computer's npm is set to): its package-lock.json's packages, each with its
// tarball's address and SHA-512, the descriptive fields npm's `ci` doesn't read (license, funding, deprecated) left
// out. A tree the set can't vouch for package by package is refused in words, never trimmed to fit: a package that
// comes inside another's tarball (bundled), one that carries a shrinkwrap of its own, a link to a folder. The lock
// holds every system's optional packages (Codex's program for each), so one resolve serves every system; the check
// runs on this computer's.
// Antigravity's program is pinned from Google's release feed, which names only its newest release with a SHA-512:
// the version the feed names for this computer, with the download of every system that names the same version. A
// system that names another, or can't be read, is said; where it is one Filament's own builds run on
// (`SHIPPED_SYSTEMS`), Antigravity keeps the entry it had, as `--check` refuses a set without a download for each.
// A version past the catalogue's `updateHold` (a change of the agent Filament doesn't handle yet) is refused. An agent
// that fails anywhere keeps the entry it had and says why; the set is written with the rest. The script ends with 0
// only where every agent asked for was pinned and the set, as written, can go into a release.
import { removeTree } from "../src/files/remove-tree.js";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KNOWN_AGENTS, TESTED_ASSET, TESTED_MAX_BYTES } from "../src/core/catalogues.js";
import { newerVersion } from "../src/core/util.js";
import { resolveAgentCommand } from "../src/adapters/agents/agent-process.js";
import { AGY_FEED_URL, AGY_ID, checkRelease, FEED_MAX_BYTES, feedTarget } from "../src/adapters/agents/agy-feed.js";
import { createInstalls } from "../src/adapters/agents/installs.js";
import { NPM_REGISTRY, newestRelease } from "../src/adapters/agents/npm-versions.js";
import { fetchText } from "../src/adapters/agents/registry.js";
import { readTested, testedInstallable } from "../src/adapters/agents/tested.js";
import { CHECKED, checkProgram, STEP_WORDS } from "../src/adapters/agents/vet/check.js";
import { isMain } from "./check-memory-bundle.mjs";

/** The build's set, which a release carries as its asset of the same name (build.yml). */
export const SET_FILE = fileURLToPath(new URL(`../src/adapters/agents/${TESTED_ASSET}`, import.meta.url));
/** Every system Google's feed names a release for (agy-feed.js `feedTarget`'s names). */
export const FEED_SYSTEMS = Object.freeze(["windows_amd64", "windows_arm64", "darwin_amd64", "darwin_arm64", "linux_amd64", "linux_arm64"]);
/**
 * The systems Filament's own builds run on (build.yml; scripts/dist-server.mjs `SERVER_TARGETS`, which
 * test/pin-agents.test.js keeps these the same as): a release's Antigravity names a download for each.
 */
export const SHIPPED_SYSTEMS = Object.freeze(["windows_amd64", "darwin_arm64", "linux_amd64", "linux_arm64"]);
/** A release, as the agents name theirs: three numbers. */
const RELEASE = /^\d{1,6}\.\d{1,6}\.\d{1,9}$/;
/** Fields of a lock's package that only describe it, which npm's `ci` doesn't read: left out of a tested tree. */
const DESCRIBES = new Set(["license", "funding", "deprecated"]);
/** Fields that mark a package a tested tree can't name by its own tarball, and why, in words. */
const UNPINNABLE = Object.freeze({
  inBundle: "comes inside another package's tarball (bundled)",
  bundleDependencies: "bundles packages inside its own tarball",
  hasShrinkwrap: "carries a shrinkwrap of its own, which npm installs past the tree",
  link: "is a link to a folder, not a package of npm's registry",
});

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
/** A field that says something: present, and neither false nor an empty list. @param {unknown} v */
const says = (v) => v !== undefined && v !== null && v !== false && !(Array.isArray(v) && !v.length);
/** @param {unknown} err */
const words = (err) => String(/** @type {any} */ (err)?.message || err);

/**
 * A package's tree as npm's package-lock.json holds it, made a tested tree (tested.js `LockEntry`s by folder): the
 * project's own entry left out, the descriptive fields too. Throws, in words, where the lock isn't npm's of version 2
 * or 3, doesn't hold the package, or holds one the set can't vouch for by its own tarball (`UNPINNABLE`).
 * @param {unknown} lockfile  package-lock.json, parsed @param {string} pkg  the agent's package
 * @returns {Record<string, Record<string, unknown>>}
 */
export function lockOf(lockfile, pkg) {
  const l = /** @type {any} */ (lockfile);
  if (!isObject(l) || ![2, 3].includes(l.lockfileVersion) || !isObject(l.packages)) throw new Error("package-lock.json isn't npm's, of lockfileVersion 2 or 3");
  /** @type {Record<string, Record<string, unknown>>} */
  const lock = {};
  for (const [folder, raw] of Object.entries(l.packages)) {
    if (folder === "") continue;
    if (!isObject(raw)) throw new Error(`${folder} isn't a package`);
    const why = Object.entries(UNPINNABLE).find(([k]) => says(raw[k]));
    if (why) throw new Error(`${folder} ${why[1]}: a tested tree names each package by its own tarball, so this tree can't be pinned`);
    lock[folder] = Object.fromEntries(Object.entries(raw).filter(([k]) => !DESCRIBES.has(k)));
  }
  if (!lock[`node_modules/${pkg}`]) throw new Error(`the tree doesn't hold ${pkg}`);
  return lock;
}

/**
 * Each system's answer from Google's feed: its release as checked (agy-feed.js `checkRelease`), or why it couldn't be
 * read.
 * @param {typeof fetch} get @param {readonly string[]} [systems]
 * @returns {Promise<Record<string, import("../src/adapters/agents/agy-feed.js").AgyRelease | { error: string }>>}
 */
export async function readFeed(get, systems = FEED_SYSTEMS) {
  /** @type {Record<string, any>} */
  const out = {};
  await Promise.all(
    systems.map(async (s) => {
      try {
        out[s] = checkRelease(JSON.parse(await fetchText(get, `${AGY_FEED_URL}/${s}.json`, FEED_MAX_BYTES)));
      } catch (err) {
        out[s] = { error: words(err) };
      }
    }),
  );
  return out;
}

/**
 * The feed's downloads of one version: every system that names it, and in words each that doesn't (`left`).
 * @param {Record<string, import("../src/adapters/agents/agy-feed.js").AgyRelease | { error: string }>} answers
 * @param {string} version
 */
export function downloadsOf(answers, version) {
  /** @type {Record<string, { url: string, sha512: string }>} */
  const feed = {};
  /** @type {string[]} */
  const left = [];
  for (const [s, a] of Object.entries(answers).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
    if ("error" in a) left.push(`${s}: the feed couldn't be read (${a.error})`);
    else if (a.version !== version) left.push(`${s}: the feed names ${a.version}`);
    else feed[s] = { url: a.url, sha512: a.sha512 };
  }
  return { feed, left };
}

/**
 * A set's text checked as a release takes it: no larger than Filament reads (`TESTED_MAX_BYTES`), read whole by
 * tested.js `readTested`, naming a program for every agent Filament checks, and Antigravity's for every system
 * Filament's builds run on. Throws, in words, at the first thing wrong.
 * @param {string} text @returns {import("../src/adapters/agents/tested.js").TestedSet}
 */
export function checkSet(text) {
  const size = Buffer.byteLength(text);
  if (size > TESTED_MAX_BYTES) throw new Error(`it is ${size} bytes, past the ${TESTED_MAX_BYTES} a Filament reads (TESTED_MAX_BYTES)`);
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`it isn't JSON (${words(err)})`);
  }
  const set = readTested(raw);
  const missing = Object.keys(CHECKED).filter((id) => !set.agents[id]);
  if (missing.length) throw new Error(`it names no tested program of ${missing.join(", ")}: \`npm run pin:agents\` pins them`);
  const agy = set.agents[AGY_ID];
  const lacking = agy ? SHIPPED_SYSTEMS.filter((s) => !agy.feed?.[s]) : [];
  if (lacking.length) throw new Error(`${AGY_ID} ${agy.version} names no download for ${lacking.join(", ")}, which Filament's builds run on`);
  return set;
}

/**
 * One agent's entry as the set's file holds it: its version, the day, and its tree or downloads (tested.js reads
 * `npm` and `feed` as one or the other, never both).
 * @param {import("../src/adapters/agents/tested.js").TestedAgent} t
 */
const entryOf = (t) => (t.npm ? { version: t.version, at: t.at, npm: t.npm } : { version: t.version, at: t.at, feed: t.feed });

/**
 * A set as its file is written: agents by id, two spaces, a newline at its end, so a pin's diff shows what moved.
 * @param {import("../src/adapters/agents/tested.js").TestedSet} set
 */
export const setText = (set) => `${JSON.stringify({ agents: Object.fromEntries(Object.keys(set.agents).sort().map((id) => [id, entryOf(set.agents[id])])) }, null, 2)}\n`;

/**
 * The work a pin does that reaches out of this process, each a step a test gives in its place.
 * @typedef {{
 *   newest: (pkg: string, below: string | null) => Promise<string | null>,
 *   resolve: (pkg: string, version: string, dir: string) => Record<string, Record<string, unknown>>,
 *   feed: () => ReturnType<typeof readFeed>,
 *   install: (t: import("../src/adapters/agents/tested.js").TestedAgent, dir: string) => Promise<string>,
 *   check: (t: import("../src/adapters/agents/tested.js").TestedAgent, command: string) => Promise<import("../src/adapters/agents/vet/check.js").CheckResult>,
 * }} PinSteps
 */

/**
 * What npm said as it failed: its error lines (`npm error`, `npm ERR!` before npm 10), else all it said.
 * @param {string} text
 */
export const npmWords = (text) => {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errors = lines.filter((l) => /^npm (?:error|ERR!)/.test(l));
  return (errors.length ? errors : lines).join(" ");
};

/**
 * npm's tree of `pkg` at `version`, resolved in `dir` against npm's own registry, with no package's scripts run and
 * nothing installed (`--package-lock-only`), and every peer a package asks for in it whatever this computer's npm is set
 * to (`legacy-peer-deps` would leave them out). Throws, in npm's words, where npm fails.
 * @param {string} pkg @param {string} version @param {string} dir
 */
export function resolveTree(pkg, version, dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "filament-pin", version: "0.0.0", private: true, dependencies: { [pkg]: version } }, null, 2));
  const run = resolveAgentCommand("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", "--legacy-peer-deps=false", "--registry", `${NPM_REGISTRY}/`], process.env);
  const r = spawnSync(run.file, run.args, { cwd: dir, encoding: "utf8", windowsHide: true, maxBuffer: Infinity });
  if (r.error || r.status !== 0) throw new Error(`npm couldn't resolve ${pkg} ${version}: ${r.error ? words(r.error) : npmWords(`${r.stdout || ""}\n${r.stderr || ""}`) || `it ended with ${r.status}`}`);
  return lockOf(JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")), pkg);
}

/**
 * The steps as a pin takes them: npm's registry and Google's feed read, the tree resolved by npm, the program installed
 * as a person's Filament installs it (installs.js, with no package's scripts), and Filament's offline check.
 * @param {{ log: (level: string, msg: string) => void, say: (text: string) => void }} o @returns {PinSteps}
 */
export const realSteps = ({ log, say }) => ({
  newest: (pkg, below) => newestRelease(globalThis.fetch, pkg, below),
  resolve: resolveTree,
  feed: () => readFeed(globalThis.fetch),
  async install(t, dir) {
    const installs = createInstalls({ dir, log });
    const installable = testedInstallable(t);
    const p = installable && installs.plan(installable, { scripts: false });
    if (!p) throw new Error("it has no install for this computer");
    return installs.installQuietly(p, { say: (text) => say(text.replace(/\r\n/g, "\n")), signal: new AbortController().signal });
  },
  check(t, command) {
    const a = KNOWN_AGENTS.find((x) => x.id === t.id);
    return checkProgram({ id: t.id, command, args: [...(a?.args || [])], version: t.version, log });
  },
});

/**
 * The version an agent is pinned at, and its tree or downloads: the one asked for, else its newest release Filament
 * may take. Throws, in words, where it can't be pinned.
 * @param {import("../src/core/catalogues.js").KnownAgent} a @param {string | null} asked @param {string} at
 * @param {{ steps: PinSteps, dir: string, system: string | null, say: (text: string) => void }} o
 * @returns {Promise<import("../src/adapters/agents/tested.js").TestedAgent>}
 */
async function pinOne(a, asked, at, { steps, dir, system, say }) {
  const hold = a.updateHold?.from || null;
  /** @param {string} v */
  const held = (v) => {
    if (hold && !newerVersion(hold, v)) throw new Error(`the catalogue holds it below ${hold} (${a.updateHold?.why})`);
  };
  /** @type {unknown} */
  let raw;
  if (a.install && "npm" in a.install) {
    const pkg = a.install.npm;
    const version = asked || (await steps.newest(pkg, hold));
    if (!version) throw new Error(`npm names no release of ${pkg} Filament may take`);
    held(version);
    const lock = steps.resolve(pkg, version, join(dir, "resolve", a.id));
    say(`${a.id} ${version}: ${Object.keys(lock).length} packages in its tree\n`);
    raw = { version, at, npm: { package: pkg, lock } };
  } else if (a.id === AGY_ID) {
    if (!system) throw new Error("Google's feed names no release for this computer, where the check runs");
    const answers = await steps.feed();
    const here = answers[system];
    if (!here || "error" in here) throw new Error(`Google's feed for ${system} couldn't be read (${here && "error" in here ? here.error : "not asked"})`);
    if (asked && asked !== here.version) throw new Error(`Google's feed names ${here.version} for ${system}: only the release it names has a SHA-512 to pin`);
    held(here.version);
    const { feed, left } = downloadsOf(answers, here.version);
    for (const l of left) say(`${a.id} ${here.version}: no download for ${l}\n`);
    // Google ships a release to its systems a few at a time: one Filament's builds run on without this version keeps
    // the entry that names a download for each, until the feed names one version for all of them.
    const lacking = SHIPPED_SYSTEMS.filter((s) => !feed[s]);
    if (lacking.length) throw new Error(`Google's feed names ${here.version} for none of ${lacking.join(", ")} yet, which Filament's builds run on: pin it again once it does`);
    raw = { version: here.version, at, feed };
  } else throw new Error("Filament doesn't keep its program itself");
  // As a Filament reads it: anything the set can't vouch for is refused here, before the install.
  const t = readTested({ agents: { [a.id]: raw } }).agents[a.id];
  const command = await steps.install(t, join(dir, "installed"));
  const r = await steps.check(t, command);
  if (!r.ok) throw new Error(`its check failed: it did not ${STEP_WORDS[r.step]} (${r.step}): ${r.why}`);
  say(`${a.id} ${t.version}: passed the offline check in ${(r.ms / 1000).toFixed(1)} s\n`);
  return t;
}

/**
 * The script: `--check` checks the set's file (`checkSet`) and says what it names; else pins the agents asked for
 * (`<id>` or `<id>@<version>`; none: every agent Filament checks) and writes the set. Answers the exit code: 0, 1 where
 * the set can't be taken or an agent failed, 2 for words it doesn't know.
 * `agents`: the catalogue's entries the agents are pinned by (their package, their hold).
 * @param {{ args: string[], file?: string, today?: string, steps?: PinSteps, system?: string | null,
 *   agents?: readonly import("../src/core/catalogues.js").KnownAgent[], out?: (text: string) => void, err?: (text: string) => void }} o
 */
export async function pinAgents({ args, file = SET_FILE, today = new Date().toISOString().slice(0, 10), steps, system = feedTarget(process.platform, process.arch), agents = KNOWN_AGENTS, out = (t) => process.stdout.write(t), err = (t) => process.stderr.write(t) }) {
  if (args.includes("--check")) {
    try {
      const set = checkSet(readFileSync(file, "utf8"));
      for (const t of Object.values(set.agents))
        out(`${t.id} ${t.version}, checked ${t.at}: ${t.npm ? `${Object.keys(t.npm.lock).length} packages` : `downloads for ${Object.keys(t.feed || {}).sort().join(", ")}`}\n`);
      return 0;
    } catch (e) {
      err(`${TESTED_ASSET} can't go into a release: ${words(e)}\n`);
      return 1;
    }
  }
  /** @type {Map<string, string | null>} */
  const wanted = new Map();
  for (const arg of args) {
    const [id, version = null] = arg.split("@");
    if (!Object.hasOwn(CHECKED, id) || (version !== null && !RELEASE.test(version))) {
      err(`usage: node scripts/pin-agents.mjs [--check] [<${Object.keys(CHECKED).join(" | ")}>[@<version>] ...]\n`);
      return 2;
    }
    wanted.set(id, version);
  }
  if (!wanted.size) for (const id of Object.keys(CHECKED)) wanted.set(id, null);
  /** @type {any} */
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
    if (!isObject(raw?.agents)) throw new Error("it lists no agents");
  } catch (e) {
    err(`${file} can't be read as a set (${words(e)}): put it right, or back as git has it, before pinning\n`);
    return 1;
  }
  // Each agent's entry read as a Filament reads it. One that no longer reads (the reader has grown stricter since it
  // was pinned) is pinned anew where it is asked for; one Filament no longer checks is left out; any other keeps the
  // set from being written whole.
  /** @type {import("../src/adapters/agents/tested.js").TestedSet} */
  const set = { agents: {} };
  for (const [id, entry] of Object.entries(raw.agents)) {
    try {
      Object.assign(set.agents, readTested({ agents: { [id]: entry } }).agents);
    } catch (e) {
      if (!Object.hasOwn(CHECKED, id)) err(`${id}: Filament checks no program of it, so its entry is left out\n`);
      else if (wanted.has(id)) err(`${words(e)} (its entry no longer reads as a Filament reads it: it is pinned anew)\n`);
      else {
        err(`${file} can't be written whole: ${words(e)}. Pin it too (npm run pin:agents -- ${id}), or put the file back as git has it\n`);
        return 1;
      }
    }
  }
  const dir = mkdtempSync(join(tmpdir(), "filament-pin-"));
  /** @param {string} level @param {string} msg */
  const log = (level, msg) => level !== "debug" && err(`${level}: ${msg}\n`);
  const run = steps || realSteps({ log, say: err });
  let failed = 0;
  try {
    for (const [id, asked] of wanted) {
      const a = agents.find((x) => x.id === id);
      try {
        if (!a) throw new Error("the catalogue doesn't name it");
        set.agents[id] = await pinOne(a, asked, today, { steps: run, dir: join(dir, id), system, say: err });
        out(`${id} ${set.agents[id].version}: pinned\n`);
      } catch (e) {
        failed++;
        const was = set.agents[id];
        err(`${id}: not pinned (${words(e)}); ${was ? `it stays at ${was.version}, checked ${was.at}` : "the set still names none"}\n`);
      }
    }
  } finally {
    // Tried again for a while: a program the check just ended may hold its folder a moment longer.
    await removeTree(dir, { tries: 5, delayMs: 200 }).catch((e) => err(`the throwaway folder ${dir} couldn't be removed (${words(e)}): remove it yourself\n`));
  }
  if (failed === wanted.size) return 1;
  const text = setText(set);
  const size = Buffer.byteLength(text);
  if (size > TESTED_MAX_BYTES) {
    err(`the set would be ${size} bytes, past the ${TESTED_MAX_BYTES} a Filament reads (TESTED_MAX_BYTES): nothing written\n`);
    return 1;
  }
  writeFileSync(file, text);
  out(`${file}: written\n`);
  // Whether a release takes it as it now stands (`--check`): 0 means pinned and ready.
  try {
    checkSet(text);
    out("It can go into a release.\n");
  } catch (e) {
    err(`It can't go into a release yet: ${words(e)}\n`);
    return 1;
  }
  return failed ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = await pinAgents({ args: process.argv.slice(2) });

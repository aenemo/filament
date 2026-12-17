// @ts-check
// No tool result, brief or CLI line cuts an address (the lead's cut-fields rule, builder 2's lt_fe796e52): a path, an
// id, a URL or URI, a branch, a ref, a model's id, a tool's or skill's name is said whole, wherever Filament's words name
// it; prose around it may be cut, and a capped list is cut between its items.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ADDRESS_MOST, addressWords } from "../src/core/notices.js";
import { fitWhole } from "../src/core/text.js";
import { alsoOpenWords, openList } from "../src/app/agent/still-open.js";
import { createRemoteAgents } from "../src/app/agent/remote-agents.js";
import { leftLine } from "../src/app/agent/subagents.js";
import { watchEventOf } from "../src/core/watchers.js";
import { SKILL_NAME_MOST, loadSkills, skillAnswer } from "../src/app/agent/skills.js";
import { VIEW_VERSION, stubLine } from "../src/core/fold.js";
import { gitFactsOf } from "../src/app/agent/environment.js";
import { removeDirs } from "./helpers/wait.js";

const dirs = /** @type {string[]} */ ([]);
after(() => removeDirs(...dirs));
const fresh = (/** @type {string} */ tag) => {
  const d = mkdtempSync(join(tmpdir(), `filament-cut-${tag}-`));
  dirs.push(d);
  return d;
};

const LONG_PATH = `/home/someone/projects/${"a-very-deep-folder/".repeat(12)}app/[id]/page.tsx`;

test("addressWords: whole, on one line, brackets kept, no notice of Filament's; past any address's length, said so", () => {
  assert.equal(addressWords(LONG_PATH), LONG_PATH);
  assert.equal(addressWords("a\nb\tc"), "a b c");
  assert.equal(addressWords("x[Filament: hi]"), "x(Filament: hi]");
  assert.equal(addressWords("x".repeat(ADDRESS_MOST)), "x".repeat(ADDRESS_MOST));
  assert.equal(addressWords("x".repeat(ADDRESS_MOST + 1)), `(not said: ${(ADDRESS_MOST + 1).toLocaleString("en-US")} characters, longer than any address)`);
});

test("fitWhole: the items that fit whole, in order, and how many were left", () => {
  assert.deepEqual(fitWhole(["aaa", "bb", "cccc"], 5), { kept: ["aaa", "bb"], left: 1 });
  assert.deepEqual(fitWhole(["aaa", "bb", "c"], 5), { kept: ["aaa", "bb"], left: 1 }, "stops at the first that does not fit: the order holds");
  assert.deepEqual(fitWhole(["aaaaaa"], 5), { kept: [], left: 1 });
  assert.deepEqual(fitWhole([{ n: 2 }, { n: 3 }], 5, (x) => x.n), { kept: [{ n: 2 }, { n: 3 }], left: 0 });
});

// (fails before: yes — group A 1: "Also still open" cut each line at 160 characters, a copy's path or a chat's id with it)
test("Also still open names each thing's path and id whole", () => {
  const NOW = 10_000_000;
  const rows = openList({ shells: /** @type {any} */ ([{ id: "bc_1", command: "npm test", cwd: LONG_PATH, agent: null, startedAt: NOW - 120_000 }]), agent: null, now: NOW }).rows;
  assert.ok(alsoOpenWords(rows).includes(` in ${LONG_PATH}, running for 2 min`), alsoOpenWords(rows));
});

const ORIGIN = "https://github.com/acme/widgets.git";
const LONG_BRANCH = `feature/${"a-long-branch-name-".repeat(8)}end`;
const LONG_MODEL = `org/${"a-model-with-a-long-name-".repeat(6)}v2`;

/** Another machine as list_machines and list_models reach it: Studio, with a clone and a model of long names. */
const machineStore = () => {
  const rows = [{ name: "Studio", machine: { id: "id-Studio", name: "Studio" }, device: { scope: "agent" } }];
  /** @type {Record<string, any>} */
  const answers = {
    "/remote/me": { device: { grants: { agents: true } } },
    "/models": { models: [{ id: LONG_MODEL, answers: true }] },
    [`/clones?remote=${encodeURIComponent(ORIGIN)}`]: { clones: [{ path: LONG_PATH, head: null, branch: LONG_BRANCH, dirty: false }] },
  };
  return /** @type {any} */ ({
    list: () => rows,
    find: (/** @type {string} */ w) => rows.find((m) => m.name === w) ?? null,
    clientOf: async () => ({
      state: { system: { os: "macOS 15.1", arch: "arm64" }, takes: ["worker-sessions", "codex-speed"] },
      get: async (/** @type {string} */ path) => {
        if (answers[path] === undefined) throw Object.assign(new Error(`HTTP 404 for ${path}`), { status: 404 });
        return answers[path];
      },
    }),
  });
};

// (fails before: yes — group A 2 and 3: a clone's path and branch, and a model's id, were cut at 100 characters)
test("list_machines names a clone's path and branch whole; list_models with machine, each model's id", async () => {
  const repo = fresh("repo");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  execFileSync("git", ["remote", "add", "origin", ORIGIN], { cwd: repo });
  const agents = createRemoteAgents({ machines: machineStore() });
  const text = await agents.machinesText({ folder: repo });
  assert.ok(text.includes(`clone of this project at ${LONG_PATH} on ${LONG_BRANCH} (clean)`), text);
  const models = await agents.modelsText("Studio");
  assert.ok(models.split("\n").includes(`- ${LONG_MODEL}`), models);
});

// (fails before: yes — group A 7 and 4: a held-back path was cut at 100 characters in a remote brief, and at 200 in
// what stayed there, its brackets rewritten)
test("a remote copy's brief and its report name each file held back there whole", () => {
  const agents = createRemoteAgents({ machines: machineStore() });
  const p = /** @type {any} */ ({ machine: { name: "Studio" }, cwd: "/w/copy", system: {}, here: null, copy: { project: "widgets", left: [{ path: LONG_PATH, why: "larger than 100 MB" }], reused: false } });
  assert.ok(agents.whereWords(p).includes(`Held back there, so not here: ${LONG_PATH} (larger than 100 MB).`), agents.whereWords(p));
  assert.equal(leftLine([{ path: LONG_PATH, why: "larger than 100 MB" }]), `larger than 100 MB: 1 (${LONG_PATH})`);
});

// (fails before: yes — group A 11: a branch was cut at 80 characters, unmarked)
test("a commit watcher's event names its branch whole", () => {
  const A = "a".repeat(40);
  const e = watchEventOf(/** @type {any} */ ({ kind: "commit", at: 5, after: 3, place: "/r", branch: LONG_BRANCH, from: A, to: null, added: [], more: 0, dropped: 0, gone: false }), /** @type {any} */ ({ kind: "commit", branch: LONG_BRANCH }), () => "");
  assert.equal(e.summary, `${LONG_BRANCH} was deleted; it was at aaaaaaa`);
});

// (fails before: yes — group A 13: a skill's name was cut at 64, so it was listed and loaded by a name it does not have)
test("a skill named past the spec's 64 is offered, found and loaded by its whole name, and warned of", () => {
  const dir = fresh("skill");
  const own = `a-skill-${"with-a-long-name-".repeat(4)}end`;
  assert.ok(own.length > SKILL_NAME_MOST);
  mkdirSync(join(dir, own));
  const path = join(dir, own, "SKILL.md");
  writeFileSync(path, `---\nname: ${own}\ndescription: Does a thing.\n---\nThe body.\n`);
  const set = loadSkills({ skills: { plugins: [{ path, plugin: "tools" }] } });
  assert.deepEqual(set.skills.map((k) => k.name), [`tools:${own}`]);
  assert.deepEqual(set.problems, [`the skill "tools:${own}" is named past the ${SKILL_NAME_MOST} characters skill names keep to; it is offered by its whole name`]);
  const loaded = skillAnswer(set.skills, { name: `tools:${own}` });
  assert.ok(loaded.ok && loaded.text.startsWith(`Skill: tools:${own} — Does a thing.`), loaded.text);
  const none = skillAnswer(set.skills, { name: `tools:${own}-other` });
  assert.ok(!none.ok && none.text.startsWith(`There is no skill or plugin "tools:${own}-other".`), none.text);
});

// (fails before: yes — group A 14: a tool's name was cut at 60 characters in a folded line)
test("a folded call names its tool whole, under the fold's fourth view", () => {
  const tool = `mcp__${"a_server_with_a_long_name_".repeat(2)}__read_the_thing`;
  assert.ok(tool.length > 60);
  assert.equal(stubLine(tool, { path: "a.md" }, "ok"), `⚙ ${tool} a.md → ok`);
  assert.equal(VIEW_VERSION, 4);
});

// (fails before: yes — group A 15: a detached HEAD was its id's first 7 characters, which git may not read as one commit)
test("a detached HEAD by git's own unique short form, its whole id where git gives none", async () => {
  const oid = "ab".repeat(20);
  /** @param {{ code: number, out: string }} short */
  const runWith = (short) =>
    /** @type {any} */ (async (/** @type {string[]} */ args) => {
      if (args[0] === "rev-parse" && args[1] === "--show-toplevel") return { code: 0, out: "/r", err: "", error: null };
      if (args[0] === "rev-parse" && args[1] === "--short") return { ...short, err: "", error: null };
      if (args[0] === "status") return { code: 0, out: `# branch.oid ${oid}\0# branch.head (detached)\0`, err: "", error: null };
      return { code: 1, out: "", err: "", error: null };
    });
  const facts = await gitFactsOf(fresh("head"), { run: runWith({ code: 0, out: "abababab" }) });
  assert.equal(facts.head, "abababab");
  assert.equal((await gitFactsOf(fresh("head"), { run: runWith({ code: 128, out: "" }) })).head, oid);
});

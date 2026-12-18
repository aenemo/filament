// @ts-check
// The skills an agent's card carries, read from the Library where the agent starts and said in its own instructions
// (the owner's words of 12-11: "i attach skills to that agent … that are always available to them when those agents are
// invoked", and "a switch … on each skill asking load on demand vs load full in prompt").
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cardSkillsText, libraryFinder, readCardSkills } from "../src/app/agent/card-skills.js";
import { SKILL_BODY_CAP } from "../src/app/agent/skills.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** A Library of skill folders, each a SKILL.md with its front matter and its text. @param {Record<string, { description: string, body: string }>} skills */
function library(skills) {
  const root = mkdtempSync(join(tmpdir(), "filament-card-skills-"));
  /** @type {Map<string, { name: string, path: string }>} */
  const byName = new Map();
  for (const [name, s] of Object.entries(skills)) {
    const dir = join(root, name);
    mkdirSync(dir);
    writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${s.description}\n---\n${s.body}`);
    byName.set(name.toLowerCase(), { name, path: dir });
  }
  return { root, find: (/** @type {string} */ n) => byName.get(n.toLowerCase()) ?? null, done: () => removeTreeSync(root) };
}

// (fails before: yes — no card carried a skill)
describe("an agent's own skills", () => {
  test("read from the Library in the card's order: Full and On demand apart, a name it no longer holds said missing", () => {
    const lib = library({ "Unity-Rules": { description: "How this studio writes Unity code", body: "Use PLUM-OTTER prefabs." }, "test-first": { description: "Tests before code", body: "Write the failing test: CEDAR-KITE." } });
    try {
      const read = readCardSkills([{ name: "unity-rules", load: "full" }, { name: "gone", load: "full" }, { name: "test-first", load: "demand" }], lib.find);
      assert.deepEqual(read?.full.map((s) => [s.name, s.description, s.text]), [["Unity-Rules", "How this studio writes Unity code", "Use PLUM-OTTER prefabs."]]);
      assert.equal(read?.full[0].folder, join(lib.root, "Unity-Rules"));
      assert.deepEqual(read?.demand.map((s) => s.name), ["test-first"]);
      assert.deepEqual(read?.missing, ["gone"]);
      assert.equal(readCardSkills([], lib.find), null, "a card with none reads none");
      assert.equal(readCardSkills(undefined, lib.find), null);
    } finally {
      lib.done();
    }
  });

  test("said in its instructions: Full whole with its folder, On demand a line to load, missing named; with no skill tool, On demand whole too", () => {
    const lib = library({ "unity-rules": { description: "Unity code", body: "Use PLUM-OTTER prefabs." }, "test-first": { description: "Tests before code", body: "CEDAR-KITE." } });
    try {
      const read = readCardSkills([{ name: "unity-rules", load: "full" }, { name: "test-first", load: "demand" }, { name: "gone", load: "demand" }], lib.find);
      const text = cardSkillsText(read, { name: "Security", tool: true });
      assert.match(text, /^# Your skills\nThe skills on your card as Security, from the person's Library/);
      assert.match(text, /## unity-rules: Unity code\nIts folder: .+unity-rules\n\nUse PLUM-OTTER prefabs\./);
      assert.match(text, /Load this one with the skill tool, by its name, before the work it fits, and follow it:\n- test-first: Tests before code/);
      assert.doesNotMatch(text, /CEDAR-KITE/, "an On demand skill's text waits for its load");
      assert.match(text, /Not in the Library now, so not given: gone\./);
      const coder = cardSkillsText(read, { name: "Security", tool: true, coder: true });
      assert.match(coder, /with Filament's `skill` tool \(not your own Skill tool\), by its name/);
      const none = cardSkillsText(read, { name: "Security", tool: false });
      assert.match(none, /## test-first: Tests before code\nIts folder: .+\n\nCEDAR-KITE\./, "no skill tool: given whole");
      assert.doesNotMatch(none, /Load (this one|each of these)/);
      assert.equal(cardSkillsText(null, { name: "x", tool: true }), "");
    } finally {
      lib.done();
    }
  });

  test("a long skill is cut as a load cuts one, with where its file goes on", () => {
    const body = Array.from({ length: 3000 }, (_, i) => `line ${i} ${"x".repeat(20)}`).join("\n");
    const lib = library({ big: { description: "Big", body } });
    try {
      const read = readCardSkills([{ name: "big", load: "full" }], lib.find);
      const text = read?.full[0].text || "";
      assert.ok(text.length < SKILL_BODY_CAP + 400, `cut (${text.length})`);
      assert.match(text, /…\[Filament: the first [\d,]+ of the skill's [\d,]+ characters, a page's worth; read the rest with the skill tool: action read, name big, path SKILL\.md, from \d+\.\]$/);
    } finally {
      lib.done();
    }
  });

  // (fails before: yes — the review of 12-11: each name walked the whole Library, every orchestrator turn)
  test("the Library's own lookup: by name without case, the list read once for every name; a skill it does not hold, or no Library, finds none", () => {
    let walks = 0;
    const store = { list: () => (walks++, [{ name: "Alpha", path: "/x" }, { name: "beta", path: "/y" }]) };
    const find = libraryFinder(store);
    assert.deepEqual([find("alpha"), find("BETA"), find("gamma")], [{ name: "Alpha", path: "/x" }, { name: "beta", path: "/y" }, null]);
    assert.equal(walks, 1, "one walk of the Library for every name it is asked");
    assert.equal(libraryFinder(null)("a"), null);
  });
});

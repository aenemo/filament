// @ts-check
// HarnessV4_Skills_Plan S1-6 — a skill on per place: `skills.on` adds up by name across your defaults, a Space of your
// own that shows the project, the project and the chat, as `plugins.on` does; a narrower layer turns one off. The
// skill store then hands the document the files of those on, and the loader names them.
// (fails before: there was one switch, skills.enabled, and a list of folders; no skill was on at a place)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KNOBS, SKILLS_ON_SHIPPED, SPACE_KNOBS, mergeSkillsOn, resolveSettings, skillOnProblem, validateLayer } from "../src/services/session-settings.js";
import { createSkillStore } from "../src/app/skill-store.js";
import { calledNotes, loadSkills, skillAnswer, skillLines, taggedSkills } from "../src/app/agent/skills.js";
import { libraryFinder, readCardSkills } from "../src/app/agent/card-skills.js";
import { loopPrint } from "../src/app/agent/prefix.js";

test("mergeSkillsOn: by name without case, broadest first; enabled false turns one off, a later entry back on", () => {
  assert.deepEqual(mergeSkillsOn([[{ name: "pdf" }, { name: "books" }], [{ name: "PDF", enabled: false }], [{ name: "books", enabled: true }]]), [{ name: "books" }]);
  assert.deepEqual(mergeSkillsOn([[{ name: "pdf" }], [{ name: "pdf", enabled: false }], [{ name: "Pdf", enabled: true }]]), [{ name: "pdf" }], "the broadest layer's spelling stays");
  assert.deepEqual(mergeSkillsOn([[{ name: "pdf" }], [{ name: "pdf", enabled: false }], [{ name: "pdf" }]]), [], "an entry that only names it keeps what is beneath, as plugins.on's does");
  assert.deepEqual(mergeSkillsOn([[{ name: "a:b" }, "x", null, { name: "ok", enabled: "yes" }]]), [], "an entry it refuses is skipped");
  assert.equal(skillOnProblem({ name: "linear:triage" }), "needs the skill's name, as Library › Skills gives it");
  assert.deepEqual(validateLayer({ skills: { on: [{ name: "pdf" }, { name: "PDF", enabled: false }] } }).errors, ['"skills.on" names the skill pdf twice']);
  assert.ok(!("skills.enabled" in KNOBS) && !("skills.folders" in KNOBS), "the master switch and the folder list are gone");
  assert.ok(SPACE_KNOBS.includes("skills.on"), "a Space of your own passes its skills to the projects it shows");
});

test("resolved through the layers: on for all chats, off in a project, back on in a chat; a Space's reach its projects", () => {
  const global = { skills: { on: [{ name: "pdf" }, { name: "books" }] } };
  const project = { skills: { on: [{ name: "pdf", enabled: false }] } };
  const space = { skills: { on: [{ name: "linear-notes" }] } };
  const at = (/** @type {any} */ layers) => resolveSettings(layers).effective.skills.on.map((/** @type {any} */ s) => s.name);
  assert.deepEqual(at({ global }), ["filament-skill", "pdf", "books"]);
  assert.deepEqual(at({ global, space, project }), ["filament-skill", "books", "linear-notes"]);
  assert.deepEqual(at({ global, space, project, session: { skills: { on: [{ name: "pdf", enabled: true }] } } }), ["filament-skill", "pdf", "books", "linear-notes"]);
  assert.deepEqual(resolveSettings({}).effective.skills.on, [{ name: "filament-skill" }]);
});

// (fails before: yes — the owner's word of 11-26: no skill was on with nothing set, so no agent knew Filament's own
// skills were there to read)
test("filament-skill is on from Filament with nothing set, under every layer; turned off at your defaults, a project or a chat it stays off there", () => {
  assert.deepEqual(SKILLS_ON_SHIPPED, [{ name: "filament-skill" }]);
  const at = (/** @type {any} */ layers) => resolveSettings(layers).effective.skills.on.map((/** @type {any} */ s) => s.name);
  const off = { skills: { on: [{ name: "filament-skill", enabled: false }] } };
  assert.deepEqual(at({}), ["filament-skill"], "with nothing set");
  assert.deepEqual(at({ global: { skills: { on: [{ name: "pdf" }] } } }), ["filament-skill", "pdf"], "beneath a list of your own, not hidden by it");
  assert.deepEqual(at({ global: off }), [], "off at your defaults");
  assert.deepEqual(at({ project: off }), [], "off in a project");
  assert.deepEqual(at({ session: off }), [], "off in a chat");
  assert.deepEqual(at({ global: off, session: { skills: { on: [{ name: "filament-skill", enabled: true }] } } }), ["filament-skill"], "on again in a chat");
});

test("the store hands the loader the files of those on; a skill on that is gone is said", () => {
  const root = mkdtempSync(join(tmpdir(), "skills-on-"));
  mkdirSync(join(root, "mine", "books"), { recursive: true });
  writeFileSync(join(root, "mine", "books", "SKILL.md"), "---\nname: books\ndescription: What the books say\ntriggers: [chapter]\n---\nLook in references/.");
  const store = createSkillStore({ dataDir: join(root, "data"), home: join(root, "home"), env: {} });
  store.addPaths({ paths: [join(root, "mine", "books")] });
  const eff = resolveSettings({ global: { skills: { on: [{ name: "books" }, { name: "gone" }] } } }).effective;
  const set = loadSkills(store.into(eff));
  assert.deepEqual(set.skills.map((s) => [s.name, s.description, s.triggers, s.plugin]), [["books", "What the books say", ["chapter"], ""]]);
  assert.deepEqual(set.problems, ["the skill gone is on here but is not in Library › Skills, or its folder is gone"]);
  assert.deepEqual(loadSkills(store.into(resolveSettings({}).effective)).skills, [], "none on: none offered, whatever the Library holds");
  rmSync(root, { recursive: true, force: true });
});

const former = "filament-flows";
const current = "filament-workflows";
const shippedDir = join(import.meta.dirname, "..", "src", "skills");

test("the retired regression skill is absent on install and old selections still resolve personal copies", (t) => {
  const name = "filament_regression";
  const dataDir = mkdtempSync(join(tmpdir(), "skills-retired-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const open = () => createSkillStore({ dataDir, shippedDir, home: dataDir, env: {} });
  const store = open();
  assert.equal(store.has(name), false);
  assert.ok(!store.get("filament-skill").text.includes(name));
  const fresh = loadSkills(store.into(resolveSettings({}).effective));
  assert.equal(skillAnswer(fresh.skills, { name }, null, fresh.library).ok, false);
  const card = [{ name, load: "full" }];
  assert.deepEqual(readCardSkills(card, libraryFinder(store))?.missing, [name]);
  const pin = { skills: { on: [{ name }, { name: "also-missing" }] } };
  for (const layer of ["global", "project", "session"]) {
    const doc = resolveSettings({ [layer]: pin }).effective;
    const upgraded = store.into(doc);
    assert.deepEqual(upgraded.skills.gone, [name, "also-missing"]);
    assert.deepEqual(loadSkills(upgraded).skills.map((s) => s.name), ["filament-skill"]);
  }
  const previous = createSkillStore({ dataDir, home: dataDir, env: {} });
  previous.make({ name });
  previous.writeFile(name, "SKILL.md", `---\nname: ${name}\n---\nPersonal notes.`);
  const reopened = open();
  const personal = reopened.into(resolveSettings({ global: pin }).effective);
  assert.deepEqual(personal.skills.gone, ["also-missing"]);
  assert.deepEqual(loadSkills(personal).skills.map((s) => s.name), ["filament-skill", name]);
  assert.match(readCardSkills(card, libraryFinder(reopened))?.full[0].text || "", /Personal notes/);
});

test("the Workflow skill has one entry, both spellings, and the original cached listing for an enabled chat", (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "skills-workflow-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const store = createSkillStore({ dataDir, shippedDir, home: dataDir, env: {} });
  assert.deepEqual(store.list().filter((s) => [former, current].includes(s.name)).map((s) => s.name), [current]);
  assert.equal(store.get(former).path, store.get(current).path);
  assert.ok(store.has(former) && store.has(current));
  const find = libraryFinder(store);
  for (const name of [former, current]) {
    assert.throws(() => store.remove(name), { status: 409, message: name + " comes with Filament: turn it off where it is on instead." });
    const card = readCardSkills([{ name, load: "demand" }], find);
    assert.deepEqual(card?.missing, []);
    assert.match(card?.demand[0].text || "", /GitLab milestone/);
  }
  const enabled = store.into({ skills: { on: [{ name: former }] } });
  const before = join(dataDir, "SKILL.md");
  writeFileSync(before, "---\nname: " + former + "\ndescription: " + "Load it when the person asks about a flow or wants work run in steps by several agents or orchestrators, or when you draft or drive one. Flows in Filament are the person's saved agents and orchestrators run in steps beside a chat (plan, build, check, hunt), drafted by the agent with /flow and the `flow` tool, started only by the person, beside the chat or in place, with gates, reviews, a worktree of its own and saved flows; it says how to make, start, drive, stop or save one." + "\n---\nOld body.");
  const original = { skills: { yours: [{ name: former, path: before }] } };
  assert.deepEqual(loopPrint(enabled), loopPrint(original));
  assert.deepEqual(skillLines(loadSkills(enabled).skills), skillLines(loadSkills(original).skills));
  for (const names of [[], [former], [current], [former, current]]) {
    const set = loadSkills(store.into({ skills: { on: names.map((name) => ({ name })) } }));
    assert.deepEqual(set.problems, []);
    assert.equal(set.skills.length, names.length ? 1 : 0);
    if (names.length) assert.match(skillAnswer(set.skills, { action: "list" }, null, set.library).text, /^- filament-workflows .*GitLab milestone/m);
    assert.equal([...set.skills, ...set.library].filter((s) => [former, current].includes(s.name)).length, 1);
    for (const name of [former, current]) {
      const got = skillAnswer(set.skills, { name }, null, set.library);
      assert.ok(got.ok, got.text);
      assert.match(got.text, /^Skill: filament-workflows /);
      assert.match(got.text, /recipe:gitlab-milestone/);
      assert.ok(skillAnswer(set.skills, { name, action: "list" }, null, set.library).ok);
      for (const call of ["$" + name, "/" + name.toUpperCase()]) {
        assert.equal(taggedSkills(set, call).length, 1);
        assert.match(calledNotes(set, call)[0]?.text || "", /recipe:single-issue/);
      }
    }
    assert.equal(calledNotes(set, "$" + former + " $" + current).length, 1);
    for (const words of ["GitLab milestone", "independent review", "paused Goal"]) {
      const found = skillAnswer(set.skills, { action: "find", words }, null, set.library);
      assert.match(found.text, /^- filament-workflows /m, words);
    }
  }
});

test("enabling a renamed default leaves an already enabled project's prompt and fingerprint unchanged", (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "skills-default-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const store = createSkillStore({ dataDir, shippedDir, home: dataDir, env: {} });
  const skillAliases = store.aliases();
  const global = { skills: { on: [{ name: current }] } };
  const project = { skills: { on: [{ name: "filament-chats" }, { name: former }] } };
  for (const layers of [
    { project },
    { space: project },
    { session: project },
    { project: { skills: { on: [{ name: former, enabled: false }] } }, session: { skills: { on: [{ name: former, enabled: true }] } } },
  ]) {
    const before = resolveSettings({ ...layers, skillAliases });
    const after = resolveSettings({ global, ...layers, skillAliases });
    const previous = store.into(before.effective);
    const next = store.into(after.effective);
    assert.deepEqual(skillLines(loadSkills(next).skills), skillLines(loadSkills(previous).skills));
    assert.deepEqual(loopPrint(next), loopPrint(previous));
    assert.deepEqual(after.flat["skills.on"], before.flat["skills.on"]);
    assert.equal(after.hash, before.hash);
  }
  assert.deepEqual(resolveSettings({ global, skillAliases }).effective.skills.on, [{ name: "filament-skill" }, { name: current }]);
});

test("the Library applies narrower switches across a rename before selecting the chat's skills", (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "skills-layered-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const store = createSkillStore({ dataDir, shippedDir, home: dataDir, env: {} });
  for (const [broad, narrow] of [[former, current], [current, former]]) {
    const global = { skills: { on: [{ name: broad }] } };
    const project = { skills: { on: [{ name: narrow, enabled: false }] } };
    const session = { skills: { on: [{ name: narrow, enabled: true }] } };
    const at = (/** @type {any} */ layers) => loadSkills(store.into(resolveSettings({ ...layers, skillAliases: store.aliases() }).effective)).skills.map((s) => s.name);
    assert.deepEqual(at({ global }), ["filament-skill", broad]);
    assert.deepEqual(at({ global, project }), ["filament-skill"]);
    assert.deepEqual(at({ global, project, session }), ["filament-skill", former], "keep the name in use before the rename, whichever layer holds it");
  }
});

test("an existing personal skill owns its spelling when a shipped skill changes names", (t) => {
  for (const mine of [former, current]) {
    const dataDir = mkdtempSync(join(tmpdir(), "skills-personal-"));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    createSkillStore({ dataDir, home: dataDir, env: {} }).make({ name: mine, description: "Personal notes." });
    const store = createSkillStore({ dataDir, shippedDir, home: dataDir, env: {} });
    const other = mine === former ? current : former;
    assert.equal(store.get(mine).kind, "made");
    assert.equal(store.get(other).kind, "shipped");
    const both = resolveSettings({ skillAliases: store.aliases(), global: { skills: { on: [{ name: mine }, { name: other }] } }, session: { skills: { on: [{ name: mine, enabled: false }] } } });
    assert.deepEqual(loadSkills(store.into(both.effective)).skills.map((s) => s.name), ["filament-skill", other]);
    const set = loadSkills(store.into({ skills: { on: [{ name: other }] } }));
    assert.deepEqual(taggedSkills(set, "$" + mine), [mine]);
    assert.deepEqual(taggedSkills(set, "$" + other), [other]);
    assert.match(skillAnswer(set.skills, { name: mine }, null, set.library).text, /Personal notes/);
    assert.match(skillAnswer(set.skills, { name: other }, null, set.library).text, /GitLab milestone/);
    const before = store.aliases();
    assert.equal(before.get(former), undefined);
    assert.equal(store.aliases(), before);
    store.remove(mine);
    assert.equal(store.aliases().get(former), current);
    assert.equal(before.get(former), undefined);
  }
});

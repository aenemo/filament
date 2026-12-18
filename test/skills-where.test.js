// @ts-check
// Where a skill stands at every place, for the Where popover (the owner's Library redesign of 12-10): your defaults,
// each Space of your own and each project, each layer read once, Filament's own beneath your defaults, and the chats
// that turn it on or off themselves. Library › Skills' list reads a place's layers once for every skill, and a switch
// settles a skill's name without reading its SKILL.md whole.
// (fails before: yes — the bug hunt of 12-10: nothing said where a skill stood at every place; the list read the
// place's layers once per skill; and a skill named `found` could not be opened, its page answered by the found list)
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSkillPlaces } from "../src/app/skill-places.js";
import { startApp } from "./helpers/app.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

describe("where a skill stands at every place", () => {
  /**
   * Your defaults turn pdf on; Work, a Space of yours (p1), shows api and turns Books on; api turns pdf off; two chats
   * with their own switches, one dotted and one nested. Every read the places make is counted.
   */
  function world() {
    /** @type {{ defaults: any, projects: Record<string, any>, chats: Record<string, any> }} */
    const st = {
      defaults: { "skills.on": [{ name: "pdf" }] },
      projects: { p1: { "skills.on": [{ name: "Books" }] }, api: { "skills.on": [{ name: "pdf", enabled: false }] } },
      chats: { c1: { "skills.on": [{ name: "books" }] }, c2: { skills: { on: [{ name: "PDF", enabled: false }, { name: "no good" }] } } },
    };
    /** @type {Record<string, number>} */
    const reads = {};
    const count = (/** @type {string} */ k) => (reads[k] = (reads[k] || 0) + 1);
    const sessions = { patchDefaults: () => {}, patchProjectSettings: () => {}, patchSettings: () => {}, launchInfo: (/** @type {string} */ id) => (st.chats[id] ? { projectId: "api" } : null) };
    const archive = {
      getProject: (/** @type {string} */ id) => (count("getProject"), st.projects[id] ? { id, name: id, cwd: `/w/${id}` } : null),
      projectSettings: (/** @type {string} */ id) => (count("projectSettings"), st.projects[id]),
      chainSettings: (/** @type {string} */ id) => (count("chainSettings"), st.chats[id]),
      projectLayers: () => (count("projectLayers"), Object.keys(st.projects).map((id) => ({ id, name: id, cwd: `/w/${id}`, archived: false, settings: st.projects[id] }))),
      chainLayers: (/** @type {{ has?: string }} */ o) => (count(`chainLayers:${o?.has}`), Object.entries(st.chats).map(([id, settings]) => ({ id, settings }))),
      spaceOf: (/** @type {string} */ id) => (id === "api" ? "p1" : null),
    };
    const places = createSkillPlaces({ sessions, memory: { archive }, config: { get: () => ({ sessions: { defaults: st.defaults } }) }, ownName: (id) => (id === "p1" ? "Work" : null) });
    return { reads, places };
  }

  test("each place with what it says, where it inherits from, Filament's own beneath your defaults, and the chats; each layer read once", () => {
    const { reads, places } = world();
    const pdf = places.where("PDF");
    assert.deepEqual(pdf.places, [
      { place: "all", label: "all chats", kind: "all" },
      { place: "project:p1", label: "Work", kind: "space", shows: 1 },
      { place: "project:api", label: "api", kind: "project", space: "project:p1" },
    ]);
    assert.deepEqual(pdf.at, {
      all: { on: true, set: true, from: null },
      "project:p1": { on: true, set: null, from: "all" },
      "project:api": { on: false, set: false, from: null },
    }, "by its name without case");
    assert.deepEqual(pdf.chats, { on: 0, off: 1 }, "an entry the merge skips is not counted");
    assert.deepEqual(reads, { projectLayers: 1, "chainLayers:skills": 1 });
    assert.deepEqual(places.where("filament-skill").at, {
      all: { on: true, set: null, from: "filament" },
      "project:p1": { on: true, set: null, from: "filament" },
      "project:api": { on: true, set: null, from: "filament" },
    });
    const books = places.where("books");
    assert.deepEqual(books.at["project:api"], { on: true, set: null, from: "project:p1" }, "from the Space that shows it");
    assert.deepEqual(books.chats, { on: 1, off: 0 });
  });

  test("where each is turned on or off, for a skill's page: the places that say so, Filament's own on for all chats; each layer read once for all", () => {
    const { reads, places } = world();
    // (changed with the owner's of 12-10: Library redesign — each place says its kind, for a Where button's words)
    assert.deepEqual(places.everywhere(), {
      "filament-skill": [{ place: "all", label: "all chats", kind: "all", on: true }],
      pdf: [{ place: "all", label: "all chats", kind: "all", on: true }, { place: "project:api", label: "api", kind: "project", on: false }],
      books: [{ place: "project:p1", label: "Work", kind: "space", on: true }],
    });
    assert.deepEqual(reads, { projectLayers: 1, "chainLayers:skills": 1 });
  });

  test("every skill at one place, the place's layers read once", () => {
    const { reads, places } = world();
    const at = places.atPlace("project:api");
    const before = { ...reads };
    assert.deepEqual(at("pdf"), { place: "project:api", label: "api", on: false, here: true, from: null });
    assert.deepEqual(at("Books"), { place: "project:api", label: "api", on: true, here: false, from: "project:p1" });
    assert.deepEqual(at("filament-skill"), { place: "project:api", label: "api", on: true, here: false, from: "filament" });
    assert.deepEqual(reads, before, "asking of more skills reads nothing more");
    assert.deepEqual(places.at("pdf", "project:api"), at("pdf"), "one skill's read answers as the list's");
  });
});

describe("a skill's where and its name through Filament", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-skills-where-"));
    for (const name of ["found", "where"]) {
      mkdirSync(join(root, "mine", name), { recursive: true });
      writeFileSync(join(root, "mine", name, "SKILL.md"), `---\nname: ${name}\ndescription: A skill named ${name}\n---\nBody of ${name}.`);
    }
    shim = await startApp({ memory: true, keep: true });
  });
  after(async () => {
    await shim.stop();
    for (const dir of [shim.dataDir, root])
      try {
        removeTreeSync(dir);
      } catch {}
  });

  test("a skill named found opens as itself; what the agents keep answers beside; a skill's where says every place", async () => {
    const add = await (await shim.api("/api/skills", { method: "POST", body: { paths: [join(root, "mine")], place: "all" } })).json();
    assert.deepEqual(add.added.map((/** @type {any} */ s) => s.name).sort(), ["found", "where"]);
    const page = await (await shim.api("/api/skills/found")).json();
    assert.deepEqual([page.name, page.text.includes("Body of found.")], ["found", true]);
    const found = await (await shim.api("/api/skills-found")).json();
    assert.deepEqual(found.agents.map((/** @type {any} */ a) => a.agent), ["claude-code", "codex", "cursor"]);
    const where = await (await shim.api("/api/skills/Where/where")).json();
    assert.deepEqual([where.places[0], where.at.all, where.chats], [{ place: "all", label: "all chats", kind: "all" }, { on: true, set: true, from: null }, { on: 0, off: 0 }]);
    assert.deepEqual((await (await shim.api("/api/skills/filament-skill/where")).json()).at.all, { on: true, set: null, from: "filament" });
    assert.equal((await shim.api("/api/skills/nope/where")).status, 404);
    assert.deepEqual(await (await shim.api("/api/skills/found/on?place=all")).json(), { place: "all", label: "all chats", on: true, here: true, from: null });
    const off = await (await shim.api("/api/skills/FOUND/on", { method: "POST", body: { place: "all", on: null } })).json();
    assert.deepEqual([off.ok, off.on, off.here], [true, false, false], "settled by its name without case, back to what it inherits");
    assert.equal((await shim.api("/api/skills/nope/on", { method: "POST", body: { place: "all", on: true } })).status, 404);
    assert.equal((await shim.api("/api/plugins/installed/none@here/where")).status, 404, "a plugin not installed has no where");
  });
});

// @ts-check
// Where a plugin stands at every place, for the Where popover (the owner's Library redesign of 12-10): your defaults,
// each Space of your own and each project, each layer read once, with its hooks as they run there and the chats that
// turn it on or off themselves. Turning one on or off keeps the hooks that run there unless told, and `on: null` takes
// a place's own word back.
// (fails before: yes — the bug hunt of 12-10: a plugin on only in chats read "On nowhere yet"; a project that named a
// plugin whose hooks ran from All chats said its hooks were off, and "Run its hooks" took the project's row away;
// turning one on where it was off stopped the hooks that ran beneath; nothing reset a place to inherit; and the page
// read every project's settings once per plugin)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPluginPlaces } from "../src/app/plugin-places.js";
import { Archive } from "../src/services/memory/archive.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/**
 * Your defaults with a@m on and its hooks running; Work, a Space of yours (p1), shows api; lone stands alone; old is
 * archived; three chats with their own switches. Every read the places make is counted.
 */
function world() {
  /** @type {{ defaults: any, projects: Record<string, any>, chats: Record<string, any> }} */
  const st = {
    defaults: { "plugins.on": [{ id: "a@m", hooks: true }] },
    projects: { p1: { "plugins.on": [{ id: "b@m" }] }, api: { "plugins.on": [{ id: "a@m" }] }, lone: { "plugins.on": [{ id: "a@m", enabled: false }] }, old: {} },
    chats: { c1: { "plugins.on": [{ id: "c@m" }] }, c2: { plugins: { on: [{ id: "c@m" }] } }, c3: { "plugins.on": [{ id: "a@m", enabled: false }, { id: "nope" }] } },
  };
  /** @type {Record<string, number>} */
  const reads = {};
  const count = (/** @type {string} */ k) => (reads[k] = (reads[k] || 0) + 1);
  const apply = (/** @type {any} */ layer, /** @type {any} */ change) => {
    for (const k of change.unset || []) delete layer[k];
    Object.assign(layer, change.patch || {});
  };
  const sessions = {
    patchDefaults: (/** @type {any} */ c) => apply(st.defaults, c),
    patchProjectSettings: (/** @type {string} */ id, /** @type {any} */ c) => apply(st.projects[id], c),
    patchSettings: (/** @type {string} */ id, /** @type {any} */ c) => apply(st.chats[id], c),
    launchInfo: (/** @type {string} */ id) => (st.chats[id] ? { projectId: "api" } : null),
  };
  const archive = {
    getProject: (/** @type {string} */ id) => (count("getProject"), st.projects[id] ? { id, name: id, cwd: `/w/${id}` } : null),
    projectSettings: (/** @type {string} */ id) => (count("projectSettings"), st.projects[id]),
    chainSettings: (/** @type {string} */ id) => st.chats[id],
    projects: () => (count("projects"), Object.keys(st.projects).map((id) => ({ id, name: id }))),
    projectLayers: () => (count("projectLayers"), Object.keys(st.projects).map((id) => ({ id, name: id, cwd: `/w/${id}`, archived: id === "old", settings: st.projects[id] }))),
    chainLayers: (/** @type {{ has?: string }} */ o) => (count(`chainLayers:${o?.has}`), Object.entries(st.chats).map(([id, settings]) => ({ id, settings }))),
    spaceOf: (/** @type {string} */ id) => (id === "api" ? "p1" : null),
  };
  const places = createPluginPlaces({ sessions, memory: { archive }, config: { get: () => ({ sessions: { defaults: st.defaults } }) }, ownName: (id) => (id === "p1" ? "Work" : null) });
  return { st, reads, places };
}

test("where a plugin stands at every place: on, set here, inherited from, its hooks as they run; the chats' own switches; each layer read once", () => {
  const { reads, places } = world();
  const a = places.where("a@m");
  assert.deepEqual(a.places, [
    { place: "all", label: "all chats", kind: "all" },
    { place: "project:p1", label: "Work", kind: "space", shows: 1 },
    { place: "project:api", label: "api", kind: "project", space: "project:p1" },
    { place: "project:lone", label: "lone", kind: "project" },
    { place: "project:old", label: "old", kind: "project", archived: true },
  ]);
  assert.deepEqual(a.at, {
    all: { on: true, set: true, from: null, hooks: true },
    "project:p1": { on: true, set: null, from: "all", hooks: true },
    "project:api": { on: true, set: true, from: null, hooks: true },
    "project:lone": { on: false, set: false, from: null, hooks: false },
    "project:old": { on: true, set: null, from: "all", hooks: true },
  }, "api names it with no hooks of its own: they run there, from All chats");
  assert.deepEqual(a.chats, { on: 0, off: 1 });
  assert.deepEqual(reads, { projectLayers: 1, "chainLayers:plugins": 1 }, "one read of the projects and one of the chats");
  const b = places.where("b@m");
  assert.deepEqual(b.at["project:api"], { on: true, set: null, from: "project:p1", hooks: false }, "from the Space that shows it");
  assert.deepEqual(b.at["project:lone"], { on: false, set: null, from: null, hooks: false });
  const c = places.where("c@m");
  assert.deepEqual(Object.values(c.at).map((s) => s.on), [false, false, false, false, false], "on in chats alone");
  assert.deepEqual(c.chats, { on: 2, off: 0 }, "dotted and nested alike");
  assert.deepEqual(places.where("z@m").at.all, { on: false, set: null, from: null, hooks: false }, "named nowhere: off at every place, said");
  assert.deepEqual(places.where("nope").chats, { on: 0, off: 0 }, "an entry the merge skips is not counted");
});

test("where each is on, for the Plugins page: the places that say so, hooks as they run, and the chats; each layer read once for all", () => {
  const { reads, places } = world();
  const { on, chats } = places.everywhere();
  assert.deepEqual(reads, { projectLayers: 1, "chainLayers:plugins": 1 });
  // (changed with the owner's of 12-10: Library redesign — each place says its kind, for a Where button's words)
  assert.deepEqual(on["a@m"], [
    { place: "all", label: "all chats", kind: "all", on: true, hooks: true },
    { place: "project:api", label: "api", kind: "project", on: true, hooks: true },
    { place: "project:lone", label: "lone", kind: "project", on: false, hooks: false },
  ]);
  assert.equal(on["c@m"], undefined);
  assert.deepEqual(chats["c@m"], { on: 2, off: 0 }, "on in two chats: no longer nowhere");
});

test("turned on with its hooks unsaid, the hooks that run there stay; on: null takes a place's own word back", () => {
  const { st, places } = world();
  // On again where lone turned it off: the hooks beneath run there too, so lone's word goes and it inherits.
  assert.deepEqual(places.turn("a@m", { place: "project:lone", on: true }), { place: "project:lone", label: "lone", on: true, hooks: true, here: false });
  assert.equal("plugins.on" in st.projects.lone, false);
  // On where it is on, its hooks unsaid: as they run.
  assert.equal(places.turn("a@m", { place: "project:api", on: true }).hooks, true);
  // Its hooks stopped in Work, then Work back to what it inherits.
  places.turn("a@m", { place: "project:p1", on: true, hooks: false });
  assert.deepEqual(st.projects.p1["plugins.on"], [{ id: "b@m" }, { id: "a@m", hooks: false }]);
  assert.deepEqual(places.turn("a@m", { place: "project:p1", on: null }), { place: "project:p1", label: "Work", on: true, hooks: true, here: false });
  assert.deepEqual(st.projects.p1["plugins.on"], [{ id: "b@m" }], "the rest of Work's word stays");
  places.turn("b@m", { place: "project:p1", on: null });
  assert.equal("plugins.on" in st.projects.p1, false, "nothing left: the layer inherits");
  assert.throws(() => places.turn("a@m", { place: "all", on: "yes" }), { status: 400, message: "say on: true, false, or null for what it inherits" });
});

test("the archive's projects with their own layers in one read, newest first, archived said", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-place-grid-"));
  const a = new Archive({ file: join(dir, "a.db") });
  after(() => {
    a.close();
    removeTreeSync(dir);
  });
  const one = a.ensureProject(join(dir, "one"));
  const two = a.ensureProject(join(dir, "two"), { name: "Two" });
  a.setProjectSettings(one.id, { "plugins.on": [{ id: "a@m" }] });
  a.setProjectSettings(two.id, { display: { archived: true } });
  const rows = a.projectLayers();
  assert.deepEqual(rows.map((r) => [r.id, r.name, r.archived, r.settings["plugins.on"] ?? null]).sort((x, y) => String(x[1]).localeCompare(String(y[1]))), [
    [one.id, "one", false, [{ id: "a@m" }]],
    [two.id, "Two", true, null],
  ]);
  assert.deepEqual(rows.map((r) => r.cwd).sort(), [join(dir, "one"), join(dir, "two")].map((p) => p.replace(/[\\/]+$/, "")).sort());
});

// @ts-check
// The Where button and its popover (lib/where.js, the owner's of 12-10: Library redesign): an item's state in words on
// its row, and every place with its switch, what it follows or says itself, and Reset, read through the per-entry where
// routes and written place by place, on the fake DOM.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { KIND_WORDS, connectorItem, foldedWords, openWhere, placeStateWords, pluginItem, skillItem, whereButton, whereButtonWords } from "../src/ui/harness/lib/where.js";
import { placesFrom, showFor, stripWords } from "../src/ui/harness/lib/show-for.js";
import { fakeH, recordingPopover, textOf, buttonsOf } from "./helpers/fake-dom.js";
import { stubDocument } from "./helpers/dom-stub.js";
import { h as domH, morphChildren } from "../src/ui/lib/dom.js";

/** Every place a where route answers: All chats, two Spaces, three projects (one in no Space, one archived). */
const PLACES = [
  { place: "all", label: "all chats", kind: "all" },
  { place: "project:w", label: "Work", kind: "space", shows: 2 },
  { place: "project:p", label: "Personal", kind: "space", shows: 1 },
  { place: "project:n", label: "Northwind Shop", kind: "project", space: "project:w" },
  { place: "project:l", label: "Lumen", kind: "project", space: "project:p" },
  { place: "project:s", label: "Scratch", kind: "project" },
  { place: "project:old", label: "Old", kind: "project", archived: true },
];
const off = { on: false, set: null, from: null };

/** A recording server for one item's where and writes. @param {any} where */
function serverWith(where) {
  /** @type {{ path: string, method: string, body: any }[]} */
  const calls = [];
  let now = where;
  /** @type {Error | null} */
  let refuse = null;
  const call = async (/** @type {string} */ path, /** @type {any} */ o = {}) => {
    const method = o.method || "GET";
    calls.push({ path, method, body: o.body });
    if (method !== "GET" && refuse) throw refuse;
    if (/where/.test(path)) return now;
    return { ok: true };
  };
  return { calls, call, set: (/** @type {any} */ w) => { now = w; }, refuse: (/** @type {Error | null} */ e) => { refuse = e; } };
}

/** A popover opened over an item, with what it said. @param {any} item @param {{ shown?: string }} [o] */
async function opened(item, o = {}) {
  const { popover, pops } = recordingPopover();
  /** @type {[string, string | undefined][]} */
  const toasts = [];
  let changed = 0;
  await openWhere(item, { anchor: fakeH("button"), shown: o.shown, onToast: (msg, kind) => toasts.push([msg, kind]), onChange: () => changed++ }, { h: fakeH, popover });
  const body = pops[0].body;
  /** The place rows by their key. */
  const rows = () => Object.fromEntries((body.kids || []).filter((/** @type {any} */ k) => k?.attrs?.["data-key"]).map((/** @type {any} */ k) => [k.attrs["data-key"], k]));
  return { body, pops, toasts, rows, changed: () => changed };
}
/** A row's switch. @param {any} row */
const switchOf = (row) => buttonsOf(row).find((b) => b.attrs.role === "switch");
/** A row's Reset, or undefined. @param {any} row */
const resetOf = (row) => buttonsOf(row).find((b) => String(b.attrs.class).includes("lib-place-reset"));
/** Press a button and let its writes and reads land. @param {any} b */
const press = async (b) => {
  b.dispatch("click");
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

describe("the words (pure)", () => {
  // (fails before: yes — the owner's of 12-10: a bare switch whose place a picker set said nothing of the other places)
  test("a button says the state in words: on everywhere, but somewhere, somewhere only, nowhere, here, and with its plugin", () => {
    const work = { label: "Work", kind: "space", on: false };
    const lumen = { label: "Lumen", kind: "project", on: false };
    const shop = { label: "Northwind Shop", kind: "project", on: false };
    assert.deepEqual(whereButtonWords("skill", { on: true }), { words: "Always on", cls: "on", here: false });
    assert.deepEqual(whereButtonWords("skill", { on: true, filament: true }), { words: "Always on · Filament's default", cls: "on", here: false });
    assert.deepEqual(whereButtonWords("skill", { on: true, others: [lumen] }), { words: "Always on · off in Lumen", cls: "some", here: false });
    assert.deepEqual(whereButtonWords("skill", { on: true, others: [lumen, shop] }), { words: "Always on · off in 2 projects", cls: "some", here: false });
    assert.equal(whereButtonWords("connector", { on: true, others: [lumen, work] }).words, "On · not in 2 places");
    assert.equal(whereButtonWords("connector", { on: true, others: [{ ...lumen, on: true }] }).words, "On", "a place that says what All chats says is no exception");
    assert.deepEqual(whereButtonWords("skill", { on: false, others: [{ ...lumen, on: true }] }), { words: "Always on in Lumen", cls: "some", here: false });
    assert.equal(whereButtonWords("plugin", { on: false, others: [{ ...work, on: true }] }).words, "On in Work");
    assert.equal(whereButtonWords("skill", { on: false }).words, "When tagged");
    assert.equal(whereButtonWords("connector", { on: false }).words, "Off");
    assert.equal(whereButtonWords("plugin", { on: false }).words, "On nowhere yet");
    // (fails before: yes — a plugin on only in chats that turned it on themselves read "On nowhere yet")
    assert.deepEqual(whereButtonWords("plugin", { on: false, chats: 2 }), { words: "On in 2 chats", cls: "some", here: false });
    assert.equal(whereButtonWords("plugin", { on: false, chats: 1, others: [{ ...work, on: true }] }).words, "On in Work", "a place named first");
    assert.deepEqual(whereButtonWords("skill", { on: false, set: false }, "project:n"), { words: "When tagged here", cls: "", here: true });
    assert.deepEqual(whereButtonWords("skill", { on: true, set: null }, "project:n"), { words: "Always on here", cls: "on", here: false });
    assert.deepEqual(whereButtonWords("connector", { on: false, set: false }, "project:n"), { words: "Off here", cls: "", here: true });
    assert.deepEqual(whereButtonWords("connector", { on: true, via: "Sentry tools" }), { words: "On with Sentry tools", cls: "on", here: false });
  });

  test("a place's state: All chats on or off, its own word set here, or the place it follows", () => {
    const nameOf = (/** @type {string} */ k) => ({ "project:w": "Work" })[k] || k;
    const all = /** @type {any} */ (PLACES[0]);
    const shop = /** @type {any} */ (PLACES[3]);
    assert.equal(placeStateWords({ on: true, set: true, from: null }, all, nameOf), "On");
    assert.equal(placeStateWords({ on: false, set: null, from: null }, all, nameOf), "Off");
    assert.equal(placeStateWords({ on: true, set: null, from: "filament" }, all, nameOf), "On · Filament's default");
    assert.equal(placeStateWords({ on: false, set: false, from: "project:w" }, shop, nameOf), "Off · set here");
    assert.equal(placeStateWords({ on: true, set: null, from: "project:w" }, shop, nameOf), "as Work");
    assert.equal(placeStateWords({ on: true, set: null, from: "all" }, shop, nameOf), "as all", "a key with no place listed is said as it is");
    assert.equal(placeStateWords({ on: false, set: null, from: null }, shop, nameOf), "as All chats");
    assert.equal(placeStateWords({ on: true, set: null, from: "filament" }, shop, nameOf), "as All chats");
    assert.equal(KIND_WORDS.skill.head("pr-review"), "Where $pr-review is always on");
  });

  // (fails before: yes — Product's redesign 04–05 of 12-10: a skill's page shows its places folded, which nothing could)
  test("a fold's line: every place following All chats, or the others counted by kind", () => {
    const space = { place: "space:w", label: "Work", kind: /** @type {const} */ ("space") };
    const project = { place: "project:l", label: "Lumen", kind: /** @type {const} */ ("project") };
    assert.equal(foldedWords([space, project], false), "Every Space and project follows All chats.");
    assert.equal(foldedWords([project, project], false), "Every project follows All chats.");
    assert.equal(foldedWords([space, project, project, project], true), "The other 4 Spaces and projects follow what they inherit.");
    assert.equal(foldedWords([project], true), "The other project follows what it inherits.");
    assert.equal(foldedWords([space, space], true), "The other 2 Spaces follow what they inherit.");
  });
});

describe("the popover", () => {
  // (fails before: yes — the owner's of 12-10: each place's switch, what it follows and Reset were nowhere on one card)
  test("every place: All chats, then each Space and each project, what each follows or says itself, Reset where it says so", async () => {
    const srv = serverWith({
      places: PLACES,
      at: { all: { on: true, set: true, from: null }, "project:w": { on: true, set: null, from: "all" }, "project:p": { on: true, set: null, from: "all" }, "project:n": { on: false, set: false, from: "project:w" }, "project:l": { on: true, set: null, from: "all" }, "project:s": { on: true, set: null, from: "all" }, "project:old": off },
      chats: { on: 0, off: 2 },
    });
    const pop = await opened(skillItem("pr-review", { call: srv.call }), { shown: "project:n" });
    assert.deepEqual(srv.calls.map((c) => [c.method, c.path]), [["GET", "/skills/pr-review/where"]]);
    assert.match(textOf(pop.body), /^\|?Where \$pr-review is always on\|All chats\|On\|Spaces\|Work\|2 projects\|as All chats\|Personal\|1 project\|as All chats\|Projects\|Northwind Shop\|in Work\|Reset\|Off · set here\|Lumen\|in Personal\|as All chats\|Scratch\|as All chats\|/);
    assert.match(textOf(pop.body), /Everywhere it's off, it still works when you tag it: \$pr-review\. A chat can also turn it off for itself, in its settings\. Now 2 chats turn it off for themselves\.$/);
    const rows = pop.rows();
    assert.ok(!("project:old" in rows), "an archived project that says nothing is left out");
    assert.equal(rows["project:n"].attrs.class, "lib-place cur", "the place the page shows is lit");
    assert.equal(resetOf(rows["project:n"])?.attrs.title, "Back to what it inherits from All chats", "its Space says nothing itself");
    assert.equal(resetOf(rows.all), undefined, "All chats has nothing beneath a skill of yours to go back to");
    assert.equal(resetOf(rows["project:l"]), undefined, "a place that says nothing itself has no Reset");
    assert.equal(switchOf(rows["project:l"]).attrs.class, "set-switch on inh", "an inherited switch is drawn as such");
    assert.equal(switchOf(rows["project:l"]).attrs["aria-label"], "$pr-review in Lumen");

    // A switch writes that place's word, then the popover reads again and the page hears it changed.
    srv.set({ ...(await srv.call("/skills/pr-review/where")), at: { ...(await srv.call("/skills/pr-review/where")).at, "project:l": { on: false, set: false, from: "project:p" } } });
    srv.calls.length = 0;
    await press(switchOf(rows["project:l"]));
    assert.deepEqual(srv.calls.map((c) => [c.method, c.path, c.body]), [["POST", "/skills/pr-review/on", { place: "project:l", on: false }], ["GET", "/skills/pr-review/where", undefined]]);
    assert.deepEqual(pop.toasts.at(-1), ["$pr-review is on only when tagged in Lumen, from each chat's next message.", undefined]);
    assert.equal(pop.changed(), 1);
    assert.match(textOf(pop.rows()["project:l"]), /Off · set here/, "drawn again from what was read");

    // Reset takes the place's word back.
    srv.calls.length = 0;
    await press(resetOf(pop.rows()["project:n"]));
    assert.deepEqual(srv.calls[0], { path: "/skills/pr-review/on", method: "POST", body: { place: "project:n", on: null } });
    assert.deepEqual(pop.toasts.at(-1), ["Back to what Northwind Shop inherits from All chats for $pr-review, from each chat's next message.", undefined]);
  });

  test("one of Filament's own skills: All chats has a Reset back to Filament's default", async () => {
    const srv = serverWith({ places: PLACES.slice(0, 1), at: { all: { on: false, set: false, from: null } }, chats: { on: 0, off: 0 } });
    const pop = await opened(skillItem("filament-guide", { shipped: true, call: srv.call }));
    assert.equal(resetOf(pop.rows().all)?.attrs.title, "Back to what it inherits from Filament's default");
    assert.match(textOf(pop.body), /A chat can also turn it off for itself, in its settings\.$/, "no count where no chat says its own");
  });

  // (fails before: yes — #31, a default-off connector had no switch to press, or Reset at All chats)
  test("a plugin's individual connector resets to its default and leaves a namesake alone", async () => {
    const plugin = "fixture@acme";
    const srv = serverWith({ places: PLACES.slice(0, 3), chats: { on: 0, off: 0 }, at: {
      all: { on: true, set: true, from: null, plugin },
      "project:w": { on: false, set: null, from: null, plugin },
      "project:p": { on: true, set: true, from: null, own: true },
    } });
    const pop = await opened(connectorItem("fixture-service", { call: srv.call, plugin }));
    const rows = pop.rows();
    assert.equal("disabled" in switchOf(rows["project:w"]).attrs, false);
    assert.equal("disabled" in switchOf(rows["project:p"]).attrs, true);
    assert.equal(resetOf(rows.all)?.attrs.title, "Back to what it inherits from its plugin");
    await press(resetOf(rows.all));
    assert.deepEqual(srv.calls.find((c) => c.method !== "GET"), { path: "/mcp-servers/all/fixture-service", method: "PUT", body: { enabled: null } });
  });

  test("a connector: no switch where nothing holds it, no Reset where a place holds it itself, its picks said; Reset takes back the switch alone", async () => {
    const srv = serverWith({
      places: PLACES.slice(0, 6),
      at: {
        all: { on: false, set: null, from: null, own: false },
        "project:w": { on: true, set: true, from: null, own: true },
        "project:p": { on: false, set: null, from: null, own: false },
        "project:n": { on: false, set: false, from: "project:w", own: false, switchedHere: true, pickedHere: true },
        "project:l": { on: false, set: null, from: null, own: false },
        "project:s": { on: false, set: null, from: null, own: false, unread: true },
      },
      chats: { on: 1, off: 0 },
    });
    const pop = await opened(connectorItem("staging-db", { call: srv.call }));
    const rows = pop.rows();
    assert.equal(switchOf(rows.all).attrs.title, "Nothing here or beneath holds it: add it here to use it");
    assert.ok("disabled" in switchOf(rows.all).attrs);
    assert.ok(!("disabled" in switchOf(rows["project:n"]).attrs), "beneath, the Space holds it");
    assert.equal(resetOf(rows["project:w"]), undefined, "the Space holds it itself: nothing to go back to");
    assert.match(textOf(rows["project:w"]), /On · set here\| · its own here/);
    assert.match(textOf(rows["project:n"]), /Reset\|Off · set here\| · account picked here/);
    assert.match(textOf(rows["project:s"]), /its list here is not read/);
    assert.match(textOf(pop.body), /A chat can also switch it off for itself, in its settings\. Now 1 chat turns it on for themselves\.$/);
    assert.equal(resetOf(rows["project:n"])?.attrs.title, "Back to what it inherits from Work", "its Space says so itself");
    assert.ok(Object.values(rows).every((r) => !String(r.attrs.class).includes("cur")), "All chats shown: no place is lit");
    await press(resetOf(rows["project:n"]));
    assert.deepEqual(srv.calls.find((c) => c.method !== "GET"), { path: "/mcp-servers/project%3An/staging-db", method: "PUT", body: { enabled: null } });
  });

  // (fails before: yes — the foot spoke of hooks for every plugin, a connector's plugin with none among them)
  test("a plugin: its switch at a place, its hooks unsaid; the foot says where its hooks run, for one that has some", async () => {
    const srv = serverWith({ places: PLACES.slice(0, 2), at: { all: off, "project:w": off }, chats: { on: 0, off: 0 }, hooks: 2 });
    const pop = await opened(pluginItem("review@acme", "Code review kit", { call: srv.call }));
    assert.match(textOf(pop.body), /^\|?Where Code review kit is on\|/);
    assert.match(textOf(pop.body), /its hooks run there as they do in the place beneath/);
    const bare = await opened(pluginItem("github@official", "GitHub", { call: serverWith({ places: PLACES.slice(0, 1), at: { all: off }, chats: { on: 0, off: 0 }, hooks: 0 }).call }));
    assert.doesNotMatch(textOf(bare.body), /hooks/);
    await press(switchOf(pop.rows()["project:w"]));
    assert.deepEqual(srv.calls.find((c) => c.method !== "GET"), { path: "/plugins/installed/review%40acme/on", method: "POST", body: { place: "project:w", on: true } });
    assert.deepEqual(pop.toasts.at(-1), ["Code review kit is on in Work, from each chat's next message.", undefined]);
  });

  test("a write refused is said, and what stands is read again; a read that fails is said in the popover", async () => {
    const srv = serverWith({ places: PLACES.slice(0, 1), at: { all: off }, chats: { on: 0, off: 0 } });
    srv.refuse(new Error("turning it on starts a program: press it in the desktop app"));
    const pop = await opened(pluginItem("x@y", "X", { call: srv.call }));
    await press(switchOf(pop.rows().all));
    assert.deepEqual(pop.toasts, [["turning it on starts a program: press it in the desktop app", "err"]]);
    assert.equal(pop.changed(), 0);
    assert.equal(srv.calls.filter((c) => c.method === "GET").length, 2, "read again after the refusal");
    const broken = await opened({ ...skillItem("gone"), read: async () => { throw new Error("no skill named gone"); } });
    assert.match(textOf(broken.body), /Where \$gone is always on\|no skill named gone/);
  });
});

describe("the button", () => {
  test("its words and look, a key that keeps it through a list's draw in place, and its popover on a press", async () => {
    const { popover, pops } = recordingPopover();
    const srv = serverWith({ places: PLACES.slice(0, 1), at: { all: { on: true, set: true, from: null } }, chats: { on: 0, off: 0 } });
    const b = whereButton(skillItem("pr-review", { call: srv.call }), whereButtonWords("skill", { on: false, set: false }, "project:n"), { shown: "project:n" }, { h: fakeH, popover });
    assert.equal(b.attrs.class, "lib-where here");
    assert.equal(b.attrs["data-key"], "where:skill:pr-review");
    assert.match(textOf(b), /When tagged here/);
    await press(b);
    assert.equal(pops.length, 1);
    assert.equal(pops[0].anchor, b);
    assert.equal(pops[0].o.width, 400);
  });

  // (fails before: yes — a list drawn in place gave the button that stood the new one's handler, which opened the
  // popover at the new button, never on the page: it stood in the window's corner)
  test("drawn in place, the button that stood opens its popover at itself", async () => {
    const doc = stubDocument();
    try {
      const { popover, pops } = recordingPopover();
      const srv = serverWith({ places: PLACES.slice(0, 1), at: { all: { on: true, set: true, from: null } }, chats: { on: 0, off: 0 } });
      const make = (/** @type {boolean} */ on) => whereButton(skillItem("pr-review", { call: srv.call }), whereButtonWords("skill", { on, set: true }, "all"), {}, { h: domH, popover });
      const list = domH("div", {});
      doc.document.body.append(list);
      morphChildren(list, [make(true)]);
      const stood = list.firstChild;
      const next = make(false);
      morphChildren(list, [next]);
      assert.equal(list.firstChild, stood, "the button that stood");
      assert.notEqual(next, stood);
      stood.dispatch("click");
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
      assert.equal(pops.length, 1);
      assert.equal(pops[0].anchor, stood, "the popover hangs off the button on the page");
    } finally {
      doc.restore();
    }
  });
});

describe("Show for", () => {
  /** What `/memory/projects` and `/spaces/own` answer: two Spaces, four projects, one archived. */
  const PROJECTS = { projects: [{ id: "w", name: "Work" }, { id: "p", name: "Personal" }, { id: "n", name: "Northwind Shop" }, { id: "h", name: "Harbor API" }, { id: "s", cwd: "C:/scratch" }, { id: "old", name: "Old", archived: true }] };
  const OWN = { spaces: [{ project: "w", name: "Work", shows: ["n", "h", "old"] }, { project: "p", name: "Personal", shows: [] }] };

  test("the places: your Spaces with the projects they show, then the other projects with their Space, archived ones left out", () => {
    assert.deepEqual(placesFrom(PROJECTS, OWN), {
      spaces: [{ id: "w", name: "Work", space: true, shows: 2 }, { id: "p", name: "Personal", space: true, shows: 0 }],
      projects: [{ id: "n", name: "Northwind Shop", in: "w" }, { id: "h", name: "Harbor API", in: "w" }, { id: "s", name: "C:/scratch" }],
    });
    assert.deepEqual(placesFrom(PROJECTS, null).spaces, [], "no Spaces where Filament keeps none");
    const space = { id: "w", name: "Work", space: true, shows: 2 };
    assert.equal(stripWords("what's always on", { id: "n", name: "Northwind Shop", in: "w" }, space), "gets what's always on for All chats and for its Space, Work, plus the changes made for it.");
    assert.equal(stripWords("your connectors", { id: "s", name: "Scratch" }, null), "gets your connectors for All chats, plus the changes made for it.");
    assert.equal(stripWords("your plugins", space, null), "gets your plugins for All chats, plus the changes made for it; its 2 projects start from what it gets.");
    assert.equal(stripWords("your plugins", { ...space, shows: 1 }, null), "gets your plugins for All chats, plus the changes made for it; its 1 project starts from what it gets.");
    assert.equal(stripWords("your plugins", { ...space, shows: 0 }, null), "gets your plugins for All chats, plus the changes made for it.");
  });

  // (fails before: yes — the owner's of 12-10: the place picker was where a switch wrote, and read as a filter)
  test("a menu of every place picks what the list shows; the strip says what that place gets, what changed, and the way back", async () => {
    /** @type {any[]} */
    const menus = [];
    /** @type {[string, any][]} */
    const picks = [];
    const call = async (/** @type {string} */ path) => (path === "/memory/projects" ? PROJECTS : path === "/spaces/own" ? OWN : null);
    const sf = showFor({ gets: "what's always on", onPick: (place, p) => picks.push([place, p]) }, { h: fakeH, api: call, menu: /** @type {any} */ ((/** @type {any[]} */ items, /** @type {any} */ o) => menus.push({ items, o })) });
    sf.start(null);
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
    assert.deepEqual(picks, [["all", null]]);
    assert.equal(sf.shown(), "all");
    assert.ok("hidden" in sf.strip.attrs, "no strip for All chats");
    assert.match(textOf(sf.el), /^Show for\|All chats$/);
    const btn = buttonsOf(sf.el)[0];
    btn.dispatch("click");
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
    const items = menus[0].items;
    assert.equal(menus[0].o.anchor, btn);
    assert.deepEqual(items.map((/** @type {any} */ x) => [x.type, x.label, x.note ?? null, x.checked ?? null]), [
      ["label", "What chats get in", null, null],
      ["radio", "All chats", "every chat", true],
      ["separator", undefined, null, null],
      ["label", "Spaces", null, null],
      ["radio", "Work", "2 projects", false],
      ["radio", "Personal", "0 projects", false],
      ["separator", undefined, null, null],
      ["label", "Projects", null, null],
      ["radio", "Northwind Shop", "in Work", false],
      ["radio", "Harbor API", "in Work", false],
      ["radio", "C:/scratch", "", false],
    ]);
    items[8].onClick();
    assert.deepEqual(picks.at(-1), ["project:n", { id: "n", name: "Northwind Shop", in: "w" }]);
    assert.equal(btn.attrs.class, "lib-lens-btn");
    assert.ok(btn.classList.contains("picked"));
    assert.ok(!("hidden" in sf.strip.attrs));
    assert.match(textOf(sf.strip), /Northwind Shop\| gets what's always on for All chats and for its Space, Work, plus the changes made for it\.\|Back to All chats$/);
    const undo = fakeH("button", {}, "Undo Northwind Shop's changes…");
    sf.say("1 change: $pr-review is off here.", [undo]);
    assert.match(textOf(sf.strip), /plus the changes made for it\.\| \|1 change: \$pr-review is off here\.\|Undo Northwind Shop's changes…\|Back to All chats$/);
    // Back to All chats: the list shows All chats again, and what was said of the place goes with it.
    buttonsOf(sf.strip).find((b) => textOf(b) === "Back to All chats").dispatch("click");
    assert.deepEqual(picks.at(-1), ["all", null]);
    assert.ok("hidden" in sf.strip.attrs);
    assert.doesNotMatch(textOf(sf.strip), /Undo/);
  });

  test("it opens on a place a door gave (a Space's ⋯ › Skills…), All chats where none of that id is left, and says a read that failed", async () => {
    /** @type {[string, any][]} */
    const picks = [];
    /** @type {[string, string | undefined][]} */
    const toasts = [];
    let fail = false;
    const call = async (/** @type {string} */ path) => {
      if (fail) throw new Error("the projects could not be read");
      return path === "/memory/projects" ? PROJECTS : OWN;
    };
    const io = { h: fakeH, api: call, menu: /** @type {any} */ (() => {}) };
    const settle = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); };
    const sf = showFor({ gets: "your connectors", onPick: (place, p) => picks.push([place, p]), onToast: (m, k) => toasts.push([m, k]) }, io);
    sf.start("w");
    await settle();
    assert.deepEqual(picks, [["project:w", { id: "w", name: "Work", space: true, shows: 2 }]]);
    assert.match(textOf(sf.strip), /Work\| gets your connectors for All chats, plus the changes made for it; its 2 projects start from what it gets\./);
    const gone = showFor({ gets: "your connectors", onPick: (place) => picks.push([place, null]) }, io);
    gone.start("missing");
    await settle();
    assert.deepEqual(picks.at(-1), ["all", null]);
    fail = true;
    const broken = showFor({ gets: "your connectors", onPick: () => {}, onToast: (m, k) => toasts.push([m, k]) }, io);
    buttonsOf(broken.el)[0].dispatch("click");
    await settle();
    assert.deepEqual(toasts, [["the projects could not be read", "err"]]);
  });

  // (fails before: yes — the places were read once, at the page's start, so a project made while the page stood never
  // reached the menu)
  test("the menu reads the places again at each open: a project made since is in it, and a read that fails keeps the last", async () => {
    /** @type {any[][]} */
    const menus = [];
    /** @type {[string, string | undefined][]} */
    const toasts = [];
    let projects = PROJECTS;
    let fail = false;
    const call = async (/** @type {string} */ path) => {
      if (fail) throw new Error("the projects could not be read");
      return path === "/memory/projects" ? projects : OWN;
    };
    const settle = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)); };
    const sf = showFor({ gets: "what's always on", onPick: () => {}, onToast: (m, k) => toasts.push([m, k]) }, { h: fakeH, api: call, menu: /** @type {any} */ ((/** @type {any[]} */ items) => menus.push(items)) });
    sf.start(null);
    await settle();
    const names = () => menus.at(-1)?.filter((/** @type {any} */ x) => x.type === "radio").map((/** @type {any} */ x) => x.label);
    const open = async () => {
      buttonsOf(sf.el)[0].dispatch("click");
      await settle();
    };
    projects = { projects: [...PROJECTS.projects, { id: "lu", name: "Lumen" }] };
    await open();
    assert.deepEqual(names(), ["All chats", "Work", "Personal", "Northwind Shop", "Harbor API", "C:/scratch", "Lumen"]);
    fail = true;
    await open();
    assert.equal(menus.length, 2, "the menu opens on the places read before");
    assert.deepEqual(names(), ["All chats", "Work", "Personal", "Northwind Shop", "Harbor API", "C:/scratch", "Lumen"]);
    assert.deepEqual(toasts, [], "nothing said where the places read before stand");
  });
});

// @ts-check
// HarnessV4_Skills_Plan S1-6, the page half (the Designer's of 10-27; Product's Library redesign of 12-10): Library ›
// Skills on the fake DOM — the words a row, a toast and a confirm say; the list as Show for shows a place, each row with
// its Where button, a plugin's skills and commands under it, Filament's own, the search over all of them; a first
// visit's ways to add a skill; Add a skill as the page opens it (the dialog's own tests are add-skill.test.js); a
// skill's own page. The server half is in skills-api.test.js.
// (fails before: Library › Abilities stood here; skills were a switch and a folder list in Settings › Instructions)
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { agentsCard, bringsWords, metaWords, overWords, removeWords, renderSkills, shippedHint, skillsPlace, updatedWords, whereWords } from "../src/ui/harness/library/skills.js";
import { bookLine, filesShown, noTextLine, pageSpans, partsWords, readOnlyWords, renderSkillPage, sourceLine, webOf } from "../src/ui/harness/library/skill-page.js";
import { openAddToSkill } from "../src/ui/harness/library/skill-add.js";
import { LIBRARY_PAGES, parseRoute, routeFor } from "../src/ui/harness/lib/router.js";
import { changeWords } from "../src/ui/harness/lib/show-for.js";
import { leaveHeld, mayLeave } from "../src/ui/harness/lib/leave-guard.js";
import { fakeDrawIn, fakeH, recordingPopover, textOf, buttonsOf, writesOf } from "./helpers/fake-dom.js";
import { stubDocument } from "./helpers/dom-stub.js";
import { takeJump } from "../src/ui/harness/settings/search.js";

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const button = (/** @type {any} */ el, /** @type {string} */ words) => {
  const b = buttonsOf(el).find((x) => textOf(x) === words);
  assert.ok(b, `a button "${words}" in: ${textOf(el)}`);
  return b;
};
/** Every node under `el` named `label` for a screen reader. @param {any} el @param {string} label */
const labelled = (el, label) => {
  /** @type {any[]} */
  const out = [];
  const walk = (/** @type {any} */ n) => {
    if (!n || typeof n !== "object") return;
    if (n.attrs?.["aria-label"] === label) out.push(n);
    for (const k of n.kids || []) walk(k);
  };
  walk(el);
  return out;
};
/** The first node under `el` drawn for `key` (its `data-key`), or null. @param {any} el @param {string} key @returns {any} */
const keyed = (el, key) => {
  if (!el || typeof el !== "object") return null;
  if (el.attrs?.["data-key"] === key) return el;
  for (const k of el.kids || []) {
    const got = keyed(k, key);
    if (got) return got;
  }
  return null;
};
/** The names of a plugin's skills and commands as their rows show them. @param {any} el @returns {string[]} */
const partNames = (el) => (!el || typeof el !== "object" ? [] : [...(el.attrs?.class === "skl-part-name" ? [textOf(el)] : []), ...(el.kids || []).flatMap(partNames)]);

/** A skill as the list answers it. @param {Record<string, any>} [o] */
const skill = (o = {}) => ({ name: "unity-cli", kind: "linked", from: "codex", fromWords: "Codex", path: "C:/u/.agents/skills/unity-cli", description: "Run Unity from the command line", there: true, at: 1, on: { place: "all", label: "all chats", on: true, here: true, from: null }, places: [{ place: "all", label: "all chats", on: true }], ...o });
const listOf = (/** @type {Record<string, any>} */ o = {}) => ({ place: { place: "all", label: "all chats", projectId: null, chainId: null }, skills: [skill()], plugins: [], count: 1, most: 64, ...o });

/** The page on the fake DOM with a recording server, menu, popover, dialog, confirm and clipboard, on a first visit. @param {{ reply?: (path: string, method: string, body: any) => any, start?: string | null, confirm?: boolean }} [o] */
function pageWith(o = {}) {
  /** @type {{ path: string, method: string, body: any }[]} */
  const calls = [];
  /** @type {[string, string | undefined][]} */
  const toasts = [];
  /** @type {any[]} */
  const menus = [];
  /** @type {any[]} */
  const dialogs = [];
  /** @type {any[]} */
  const asks = [];
  /** @type {string[]} */
  const went = [];
  /** @type {string[]} */
  const copied = [];
  /** @type {Record<string, string>} */
  const kept = {};
  const { popover, pops } = recordingPopover();
  const api = async (/** @type {string} */ path, /** @type {any} */ opts = {}) => {
    const method = opts.method || "GET";
    calls.push({ path, method, body: opts.body });
    const r = o.reply ? await o.reply(path, method, opts.body) : undefined;
    if (r instanceof Error) throw r;
    if (r !== undefined) return r;
    if (path.startsWith("/memory/projects")) return { projects: [{ id: "p1", name: "Unity Game" }] };
    if (path.startsWith("/spaces/own")) return { spaces: [] };
    if (path.startsWith("/skills?")) return listOf();
    // (changed with the bug hunt of 12-10: found answers at /skills-found, beside /skills/:name)
    if (path.startsWith("/skills-found")) return { agents: [] };
    return { ok: true };
  };
  const body = fakeH("div");
  const acts = fakeH("span");
  const io = /** @type {any} */ ({
    h: fakeH, api,
    menu: (/** @type {any[]} */ items, /** @type {any} */ mo) => menus.push({ items, o: mo }),
    dialog: (/** @type {any} */ d) => { const rec = { ...d, closed: false, close() { if (rec.closed) return; rec.closed = true; d.onClose?.(); } }; dialogs.push(rec); return rec; },
    confirm: async (/** @type {any} */ q) => { asks.push(q); return o.confirm ?? true; },
    go: (/** @type {string} */ hash) => went.push(hash),
    popover, drawIn: fakeDrawIn,
    copy: async (/** @type {string} */ t) => { copied.push(t); },
    store: { getItem: (/** @type {string} */ k) => kept[k] ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => { kept[k] = v; } },
  });
  return { body, acts, io, calls, toasts, menus, dialogs, asks, went, copied, pops, onToast: (/** @type {string} */ msg, /** @type {string | undefined} */ kind) => toasts.push([msg, kind]) };
}

describe("the words (pure)", () => {
  // (changed with the owner's of 12-10: Library redesign — a row says where it came from and, for a place shown, where
  // its state there comes from; where it is on is its Where button's, lib/where.js)
  test("a row's line, a git address, what a plugin brings, the strip's changes, the agents' card, Filament's own; a toast, Remove's warning by source, the page's line, over the most", () => {
    // the agents' names are the server's (fromWords): the page holds no table of them (FB 6)
    const came = [["linked", "claude-code", "Claude Code"], ["linked", "codex", "Codex"], ["linked", "folder", "a folder"], ["git", "git", "git"], ["made", "made", "made in Filament"], ["shipped", "filament", "Filament"]];
    assert.deepEqual(came.map(([kind, from, fromWords]) => metaWords({ kind, from, fromWords, path: "D:/notes/x", url: "https://github.com/ana-ruiz/agent-skills.git" })), [["From Claude Code's folder"], ["From Codex's folder"], ["From a folder", "D:/notes/x"], ["From git", "ana-ruiz/agent-skills"], ["Made in Filament"], ["Comes with Filament"]]);
    const at = (/** @type {any} */ on, /** @type {any[]} */ places = []) => metaWords({ kind: "made", from: "made", path: "x", on, places }, "project:shop");
    assert.deepEqual(at({ on: true, here: false, from: "all" }, [{ place: "all", label: "all chats", kind: "all", on: true }]), ["Made in Filament", "as All chats"]);
    assert.deepEqual(at({ on: true, here: false, from: "project:work" }, [{ place: "project:work", label: "Work", kind: "space", on: true }]), ["Made in Filament", "as Work"]);
    assert.deepEqual(at({ on: true, here: false, from: "filament" }), ["Made in Filament", "Filament's default"]);
    assert.deepEqual(at({ on: false, here: true, from: null }), ["Made in Filament"], "its own word here is the row's chip");
    assert.deepEqual(at({ on: false, here: false, from: null }, [{ place: "project:lumen", label: "Lumen", kind: "project", on: true }]), ["Made in Filament", "always on in Lumen"]);
    assert.deepEqual(at({ on: false, here: false, from: null }, [{ place: "project:a", label: "A", on: true }, { place: "project:b", label: "B", on: true }]), ["Made in Filament", "always on in 2 places"]);
    assert.deepEqual(at({ on: false, here: false, from: null }), ["Made in Filament"], "on nowhere is no fault: a tag loads it");
    assert.equal(whereWords([{ label: "all chats", on: true }, { label: "Unity Game", on: true }, { label: "Work", on: false }]), "on for all chats, Unity Game · off for Work");
    assert.equal(whereWords([{ label: "Work", on: false }]), "", "off where nothing beneath turns it on says nothing more");
    assert.equal(bringsWords({ skills: ["a", "b"], commands: ["c"] }), "brings 2 skills and a command");
    assert.equal(bringsWords({ skills: ["a"], commands: [] }), "brings 1 skill");
    assert.equal(bringsWords({ skills: [], commands: ["c", "d"] }), "brings 2 commands");
    assert.equal(changeWords([]), "Nothing is changed for it yet.");
    assert.equal(changeWords([{ name: "pr-review", on: false }]), "1 change: $pr-review is off here.");
    assert.equal(changeWords([{ name: "pr-review", on: true }, { name: "Code review kit", on: true, plugin: true }]), "2 changes: $pr-review is always on here, Code review kit is on here.");
    assert.equal(changeWords([{ name: "a", on: true }, { name: "b", on: false }, { name: "c", on: true }]), "3 changes: $a, $b and 1 more are set here.");
    const free = { added: false, clash: null };
    assert.deepEqual(agentsCard([{ label: "Claude Code", skills: [free, free] }, { label: "Codex", skills: [free, { added: true }] }, { label: "Cursor", skills: [] }]), { n: 3, words: "Claude Code and Codex keep 3 skills on this computer, each for itself. Bring them in and every agent gets them." });
    assert.equal(agentsCard([{ label: "Codex", skills: [free] }])?.words, "Codex keeps 1 skill on this computer, each for itself. Bring them in and every agent gets them.");
    assert.equal(agentsCard([{ label: "Codex", skills: [{ added: true }, { added: false, clash: "x" }] }]), null, "none to add: no card");
    const guide = { name: "filament-guide", on: { on: true, from: "filament" } };
    const memory = { name: "filament-memory", on: { on: false, from: null } };
    assert.equal(shippedHint([guide, memory]), "$filament-guide is always on by Filament's default; the rest work when you tag them. Open one to read it or change where it's on.");
    assert.equal(shippedHint([memory]), "Each works when you tag it. Open one to read it or change where it's on.");
    assert.equal(shippedHint([{ ...memory, on: { on: true, from: null } }, guide], "project:shop"), "$filament-memory and $filament-guide are always on here. Open one to read it or change where it's on.");
    assert.equal(updatedWords("alpha", { changed: true, before: "aaa", now: "bbb", added: [{ name: "gamma" }, { name: "delta" }] }), "alpha is up to date: aaa → bbb. New in it: gamma, delta.");
    assert.equal(updatedWords("alpha", { changed: false, before: "aaa", now: "aaa" }), "alpha was up to date already.");
    assert.equal(removeWords({ kind: "linked", from: "codex", fromWords: "Codex" }), "The files stay in Codex's folder; Codex keeps loading it.");
    assert.equal(removeWords({ kind: "linked", from: "folder" }), "The folder stays; Filament stops reading it.");
    assert.equal(removeWords({ kind: "git", from: "git" }), "Filament's copy goes.");
    assert.equal(overWords("Unity Game", 70, 64), "Unity Game has 70 skills on: its chats get the first 64, and 6 are left out.");
  });

  // (changed with the owner's of 12-10: Library redesign — a skill's page says where it came from under its words, and a
  // file it cannot write here says why in the viewer's head; a switch's toast is the Where card's, lib/where.js)
  test("a skill's page: where it came from, a git address's web page, why a file is read-only", () => {
    const git = { kind: "git", from: "git", url: "https://github.com/ana-ruiz/agent-skills.git", sha: "a71b0d4", path: "x" };
    assert.deepEqual(sourceLine(git), { words: "Yours · from", where: "github.com/ana-ruiz/agent-skills", href: "https://github.com/ana-ruiz/agent-skills", at: "a71b0d4", note: "Filament keeps a copy; Update fetches it again" });
    assert.deepEqual(sourceLine({ kind: "made", from: "made", path: "x" }), { words: "Yours · made in Filament, written here", where: "", href: "", at: "", note: "" });
    assert.deepEqual(sourceLine({ kind: "linked", from: "codex", fromWords: "Codex", path: "C:/u/.agents/skills/ui" }), { words: "Yours · from Codex's folder", where: "C:/u/.agents/skills/ui", href: "", at: "", note: "Codex loads it itself; Filament gives it to your other agents" });
    assert.equal(sourceLine({ kind: "linked", from: "folder", path: "D:/notes" }).note, "Filament reads it there, so your edits show");
    assert.equal(sourceLine({ kind: "shipped", from: "filament", path: "x" }).words, "Comes with Filament");
    assert.deepEqual([webOf("git@github.com:o/r.git"), webOf("ssh://git@host.example/o/r"), webOf("https://gitlab.com/o/r/"), webOf("C:/skills")], ["https://github.com/o/r", "https://host.example/o/r", "https://gitlab.com/o/r", ""]);
    // (fails before: yes — the review of 12-10: a token typed into the address stood in the link and its words)
    assert.deepEqual([webOf("https://ghp_secret@github.com/o/r.git"), webOf("https://user:pw@gitlab.com/o/r")], ["https://github.com/o/r", "https://gitlab.com/o/r"]);
    assert.equal(readOnlyWords(git, "SKILL.md"), "Read-only: Filament's copy of the git repository. Change it there, then Update.");
    assert.equal(readOnlyWords({ kind: "linked", from: "codex", fromWords: "Codex" }, "SKILL.md"), "Read-only: it lives in Codex's folder. Change it there; this page shows your edits.");
    assert.equal(readOnlyWords({ kind: "shipped", from: "filament" }, "SKILL.md"), "Read-only: it comes with Filament, and updates with it.");
    assert.equal(readOnlyWords({ kind: "made", from: "made" }, "SKILL.md"), "", "written here");
    assert.equal(readOnlyWords({ kind: "made", from: "made" }, "references/INDEX.md"), "Read-only: Filament writes it from its books.");
  });

  test("Skills takes Abilities' place in the Library, and a skill has an address of its own", () => {
    // Connectors is a part of Plugins & Connectors since the owner's of 11-09 (test/library-plugins-connectors.test.js).
    assert.deepEqual(LIBRARY_PAGES, ["agents", "skills", "memory", "plugins", "accounts"]);
    assert.equal(routeFor("library", { page: "skills", scope: "unity-cli" }), "#/library/skills/unity-cli");
    assert.deepEqual(parseRoute("#/library/skills/unity-cli"), { kind: "library", page: "skills", scope: "unity-cli" });
    // (fails before: yes — Hunter's find: an old bookmark of Abilities opened Agents and teams)
    assert.deepEqual(parseRoute("#/library/abilities"), { kind: "library", page: "skills", scope: "" }, "the old page's address opens what took its place");
    assert.deepEqual(parseRoute("#/library/nope"), { kind: "library", page: "agents", scope: "" }, "an unknown page, the first");
  });
});

// (changed with the owner's of 12-10: Library redesign — one Add skill, Show for in place of Always on in, a Where
// button in place of a switch, Copy always shown, three groups and a search over all of them)
describe("the list", () => {
  test("a row: its tag opens it, Copy beside it, its words and where it came from; its Where button says where it is always on and opens every place; one Add skill in the title row", async () => {
    const p = pageWith({ reply: (path) => (path === "/skills/unity-cli/where" ? { places: [{ place: "all", label: "all chats", kind: "all" }], at: { all: { on: true, set: true, from: null } }, chats: { on: 0, off: 0 } } : undefined) });
    renderSkills(p.body, { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    assert.equal(textOf(p.acts), "Add skill");
    const row = keyed(p.body, "skill:unity-cli");
    assert.match(textOf(row), /^\$unity-cli\|Run Unity from the command line\|From Codex's folder\|Always on$/);
    button(row, "$unity-cli").dispatch("click");
    assert.deepEqual(p.went, ["#/library/skills/unity-cli"]);
    labelled(row, "Copy $unity-cli")[0].dispatch("click");
    await flush();
    assert.deepEqual(p.copied, ["$unity-cli"]);
    keyed(row, "where:skill:unity-cli").dispatch("click");
    await flush();
    assert.equal(p.pops.length, 1);
    assert.match(textOf(p.pops[0].body), /Where \$unity-cli is always on\|All chats\|On/);
    labelled(p.pops[0].body, "$unity-cli in All chats")[0].dispatch("click");
    await flush();
    assert.deepEqual(p.calls.find((c) => c.method === "POST"), { path: "/skills/unity-cli/on", method: "POST", body: { place: "all", on: false } });
    assert.deepEqual(p.toasts.at(-1), ["$unity-cli is on only when tagged in All chats, from each chat's next message.", undefined]);
    assert.ok(p.calls.filter((c) => c.path.startsWith("/skills?")).length >= 2, "the list read again after the write");
  });

  // (fails before: yes — the review of 12-10: the list read after each switch drew whichever answer came last, the
  // first switch's over the second's)
  test("switched twice quickly, the list read after the first answering last draws nothing: the second's stands", async () => {
    /** @type {(v: any) => void} */
    let landFirst = () => {};
    let lists = 0;
    const p = pageWith({
      reply: (path) => {
        if (path === "/skills/unity-cli/where") return { places: [{ place: "all", label: "all chats", kind: "all" }], at: { all: { on: true, set: true, from: null } }, chats: { on: 0, off: 0 } };
        if (!path.startsWith("/skills?")) return undefined;
        lists++;
        if (lists === 2) return new Promise((r) => { landFirst = r; });
        return lists === 3 ? listOf({ skills: [skill({ description: "As the second switch left it" })] }) : undefined;
      },
    });
    renderSkills(p.body, { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    keyed(keyed(p.body, "skill:unity-cli"), "where:skill:unity-cli").dispatch("click");
    await flush();
    labelled(p.pops[0].body, "$unity-cli in All chats")[0].dispatch("click");
    await flush();
    labelled(p.pops[0].body, "$unity-cli in All chats")[0].dispatch("click");
    await flush();
    assert.equal(lists, 3);
    assert.match(textOf(keyed(p.body, "skill:unity-cli")), /As the second switch left it/);
    landFirst(listOf({ skills: [skill({ description: "As the first switch left it" })] }));
    await flush();
    assert.match(textOf(keyed(p.body, "skill:unity-cli")), /As the second switch left it/);
  });

  test("a project shown: Set for it on a skill it says itself, the strip says what changed, a plugin's skills and commands with their words, its Where button; over the most, said", async () => {
    const p = pageWith({
      reply: (path) =>
        path.startsWith("/skills?place=project")
          ? listOf({
              place: { place: "project:p1", label: "Unity Game" },
              skills: [skill({ on: { place: "project:p1", label: "Unity Game", on: false, here: true, from: null }, places: [{ place: "all", label: "all chats", kind: "all", on: true }, { place: "project:p1", label: "Unity Game", kind: "project", on: false }] })],
              plugins: [{ id: "linear@m", name: "linear", title: "Linear", skills: ["linear:triage"], commands: ["linear:standup"], about: { skills: { "linear:triage": "Triage Linear issues" }, commands: { "linear:standup": "Write the standup" } }, on: true, places: [{ place: "all", label: "all chats", kind: "all", on: true }] }],
              count: 70,
            })
          : undefined,
    });
    renderSkills(p.body, { onToast: p.onToast, start: "project:p1" }, p.io);
    await flush();
    assert.match(textOf(p.body), /Unity Game has 70 skills on: its chats get the first 64, and 6 are left out\./);
    assert.match(textOf(p.body), /Show for\|Unity Game\|Unity Game\| gets what's always on for All chats, plus the changes made for it\.\| \|1 change: \$unity-cli is off here\.\|Back to All chats/);
    const row = keyed(p.body, "skill:unity-cli");
    assert.match(textOf(row), /^\$unity-cli\|Set for Unity Game\|Run Unity from the command line\|From Codex's folder\|When tagged here$/);
    assert.match(String(keyed(row, "where:skill:unity-cli").attrs.class), /\bhere\b/, "its own word here, marked");
    const plugin = keyed(p.body, "plugin:linear@m");
    assert.match(textOf(plugin), /^Linear\|plugin\|brings 1 skill and a command\|On here\|Open plugin ›\|\$linear:triage\|Triage Linear issues\|\/linear:standup\|Write the standup\|A command: type it in a message$/);
    assert.equal(labelled(plugin, "Copy $linear:triage").length, 1);
    assert.equal(labelled(plugin, "Copy /linear:standup").length, 0, "a command is typed, not tagged");
    button(plugin, "Open plugin ›").dispatch("click");
    assert.deepEqual(p.went, ["#/library/plugins/linear%40m"]);
    keyed(plugin, "where:plugin:Linear").dispatch("click");
    await flush();
    assert.ok(p.calls.some((c) => c.path === "/plugins/installed/linear%40m/where"), "the whole plugin's places");
  });

  test("⋯: Copy, Open, Update from git for a git one, Remove from Filament… with its source's words; Filament's own has no Remove", async () => {
    const p = pageWith({ reply: (path) => (path.startsWith("/skills?") ? listOf({ skills: [skill({ kind: "git", from: "git", name: "pack", url: "https://github.com/o/pack.git" }), skill({ kind: "shipped", from: "filament", name: "filament-guide" })] }) : undefined) });
    renderSkills(p.body, { onToast: p.onToast }, p.io);
    await flush();
    assert.match(textOf(keyed(p.body, "skill:pack")), /From git\|·\|o\/pack/);
    labelled(p.body, "More for pack")[0].dispatch("click");
    assert.deepEqual(p.menus[0].items.map((/** @type {any} */ i) => i.label || i.type), ["Copy $pack", "Open", "Update from git", "separator", "Remove from Filament…"]);
    p.menus[0].items[4].onClick();
    await flush();
    assert.deepEqual(p.asks[0], { title: "Remove pack from Filament?", description: "It goes off every chat. Filament's copy goes.", confirmLabel: "Remove", destructive: true });
    assert.ok(p.calls.some((c) => c.method === "DELETE" && c.path === "/skills/pack"));
    button(p.body, "Show as a list").dispatch("click");
    labelled(p.body, "More for filament-guide")[0].dispatch("click");
    assert.deepEqual(p.menus.at(-1).items.map((/** @type {any} */ i) => i.label || i.type), ["Copy $filament-guide", "Open"]);
  });

  // (fails before: yes — the review of 12-10: ⋯'s Update from git said nothing while it fetched, and pressed again
  // fetched again over it)
  test("⋯'s Update from git, under way: it says so and takes no second press", async () => {
    let land = () => {};
    const p = pageWith({ reply: (path) => (path.startsWith("/skills?") ? listOf({ skills: [skill({ kind: "git", from: "git", name: "pack", url: "https://github.com/o/pack.git" })] }) : path === "/skills/pack/update" ? new Promise((r) => { land = () => r({ changed: false, added: [] }); }) : undefined) });
    renderSkills(p.body, { onToast: p.onToast }, p.io);
    await flush();
    labelled(p.body, "More for pack")[0].dispatch("click");
    p.menus.at(-1).items.find((/** @type {any} */ i) => i.label === "Update from git").onClick();
    await flush();
    labelled(p.body, "More for pack")[0].dispatch("click");
    const busy = p.menus.at(-1).items.find((/** @type {any} */ i) => i.icon === "refreshCw");
    assert.deepEqual([busy.label, busy.disabled], ["Updating…", true]);
    busy.onClick();
    await flush();
    assert.equal(p.calls.filter((c) => c.path === "/skills/pack/update").length, 1);
    land();
    await flush();
    labelled(p.body, "More for pack")[0].dispatch("click");
    assert.deepEqual(p.menus.at(-1).items.find((/** @type {any} */ i) => i.icon === "refreshCw").label, "Update from git");
    assert.deepEqual(p.toasts.at(-1), ["pack was up to date already.", undefined]);
  });

  // (fails before: yes — $filament_notes stood before $filament-agents, `_` sorting before
  // `-`, and the page kept whatever order the server read the folders in)
  test("yours and Filament's own are listed by their names' words, the marks between them read alike", async () => {
    const names = (/** @type {string[]} */ ns, /** @type {string} */ kind) => ns.map((name) => skill({ name, kind, from: kind === "shipped" ? "filament" : "codex" }));
    const p = pageWith({ reply: (path) => (path.startsWith("/skills?") ? listOf({ skills: [...names(["filament_notes", "filament-tools", "filament-agents"], "shipped"), ...names(["zeta", "game_rules", "game-art"], "linked")] }) : undefined) });
    renderSkills(p.body, { onToast: p.onToast }, p.io);
    await flush();
    const order = (/** @type {any} */ el) => textOf(el).match(/\$[\w-]+/g);
    assert.deepEqual(order(keyed(p.body, "yours")), ["$game-art", "$game_rules", "$zeta"]);
    assert.deepEqual(order(keyed(p.body, "shipped").querySelector("skl-tags")), ["$filament-agents", "$filament_notes", "$filament-tools"]);
  });

  // (fails before: yes — Hunter's finds: a place whose list could not be read kept the last place's switches, which
  // then wrote to the new place from the old place's state; and Back to Skills had no place to come back to)
  test("a place that can't be read says why, with no Where buttons of another place's; the place shown is kept for Back to Skills", async () => {
    const p = pageWith({ reply: (path) => (path.startsWith("/skills?place=project") ? new Error("the project's settings can't be read") : undefined) });
    renderSkills(p.body, { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    assert.ok(keyed(p.body, "where:skill:unity-cli"));
    button(p.body, "All chats").dispatch("click");
    await flush();
    p.menus.at(-1).items.find((/** @type {any} */ i) => i.label === "Unity Game").onClick();
    await flush();
    assert.match(textOf(p.body), /the project's settings can't be read/);
    assert.equal(keyed(p.body, "where:skill:unity-cli"), null, "no Where button from another place");
    assert.equal(skillsPlace(), "project:p1");
    button(p.body, "Back to All chats").dispatch("click");
    await flush();
    assert.equal(skillsPlace(), "all");
  });

  // (fails before: yes — the search went over your skills alone: Filament's own and your plugins' were never found;
  // and, Hunter's find, each letter painted the list again, field and all, so the field lost the focus)
  test("the search goes over every skill, yours, your plugins' by their words and Filament's own; the field stays the one typed in", async () => {
    const many = Array.from({ length: 13 }, (_, i) => skill({ name: `skill-${i}`, description: i === 3 ? "Ship a build" : "Other work" }));
    const plugins = [{ id: "linear@m", name: "linear", title: "Linear", skills: ["linear:triage", "linear:cycle"], commands: ["linear:standup"], about: { skills: { "linear:triage": "Sort the inbox", "linear:cycle": "Plan a cycle" }, commands: { "linear:standup": "Write the standup" } }, on: true, places: [] }];
    const p = pageWith({ reply: (path) => (path.startsWith("/skills?") ? listOf({ skills: [...many, skill({ kind: "shipped", from: "filament", name: "filament-memory", description: "What memory keeps" })], plugins, count: many.length }) : undefined) });
    renderSkills(p.body, { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    const field = p.body.querySelector("skl-filter");
    assert.ok(field);
    assert.equal(field.attrs.placeholder, "Search all 17 skills");
    const names = () => [...buttonsOf(p.body).filter((b) => b.attrs.class === "skl-name").map((b) => textOf(b)), ...partNames(p.body)];
    field.dispatch("input", { target: { value: "ship" } });
    assert.equal(p.body.querySelector("skl-filter"), field, "the same field, still in the page");
    assert.deepEqual(names(), ["$skill-3"]);
    field.dispatch("input", { target: { value: "$filament-memory" } });
    assert.deepEqual(names(), ["$filament-memory"], "Filament's own, as a row");
    field.dispatch("input", { target: { value: "inbox" } });
    assert.deepEqual(names(), ["$linear:triage"], "a plugin's skill by its words");
    field.dispatch("input", { target: { value: "linear" } });
    assert.deepEqual(names(), ["$linear:triage", "$linear:cycle", "/linear:standup"], "a plugin's name finds all it brings");
    field.dispatch("input", { target: { value: "nothing like it" } });
    assert.match(textOf(p.body), /No skill holds those words\./);
    assert.equal(p.body.querySelector("skl-filter"), field);
  });

  test("none of yours: three ways to add one, the agents' card counting what they keep; How skills work after them on the first visit", async () => {
    const p = pageWith({ reply: (path) => (path.startsWith("/skills?") ? listOf({ skills: [] }) : path.startsWith("/skills-found") ? { agents: [{ agent: "codex", label: "Codex", folders: ["C:/h/.agents/skills"], skills: [{ name: "ui", added: false, clash: null }, { name: "unity-cli", added: false, clash: null }] }] } : undefined) });
    renderSkills(p.body, { onToast: p.onToast }, p.io);
    await flush();
    const yours = keyed(p.body, "yours");
    assert.match(textOf(yours), /^Yours\|none yet\|A skill someone sent you\|.*\|Add from a link or folder\|Your agents' skills\|Codex keeps 2 skills on this computer, each for itself\. Bring them in and every agent gets them\.\|Choose from 2…\|Write your own\|.*\|New skill…$/);
    const sections = p.body.querySelector("skl").kids.map((/** @type {any} */ k) => k.attrs["data-key"]);
    assert.deepEqual(sections, ["ao", "yours", "how"], "How skills work after the ways to add one");
    assert.match(textOf(keyed(p.body, "how")), /^How skills work\|shown on your first visit; the link at the top opens it again\|Hide\|/);
    // (changed with the owner's of 12-10: Library redesign — each card opens Add a skill on its own tab)
    /** The tab Add a skill opened on. */
    const tabShown = () => textOf(buttonsOf(p.dialogs.at(-1).body).find((b) => b.attrs.role === "tab" && b.attrs["aria-selected"] === "true"));
    button(yours, "New skill…").dispatch("click");
    await flush();
    assert.deepEqual([p.dialogs.at(-1).title, tabShown()], ["Add a skill", "Write a new one"]);
    button(yours, "Add from a link or folder").dispatch("click");
    await flush();
    assert.deepEqual([p.dialogs.at(-1).title, tabShown()], ["Add a skill", "From a link or folder"]);
    button(yours, "Choose from 2…").dispatch("click");
    await flush();
    assert.deepEqual([p.dialogs.at(-1).title, tabShown()], ["Add a skill", "From your agents · 2"]);
  });
});

// (changed with the owner's of 12-10: Library redesign — Add skills… is Add a skill, whose own tests are
// add-skill.test.js: here, what the page hands it and hears back)
describe("Add a skill, from the page", () => {
  test("opens on its link tab; what it adds goes on nowhere, the toast is the page's, and the list is read again", async () => {
    const found = { agents: [{ agent: "codex", label: "Codex", folders: ["C:/Users/a/.codex/skills"], where: ["~/.agents/skills"], skills: [{ name: "ui", description: "Unity UI", path: "C:/x/ui", added: false, clash: null }] }] };
    const p = pageWith({ reply: (path, method) => (path.startsWith("/skills-found") ? found : path === "/skills" && method === "POST" ? { ok: true, added: [{ name: "ui" }], skipped: [] } : undefined) });
    renderSkills(p.body, { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    button(p.acts, "Add skill").dispatch("click");
    await flush();
    const d = p.dialogs[0];
    assert.deepEqual([d.title, d.description, d.wide], ["Add a skill", "A skill works as soon as it's here: tag it in a message. Make it always on from its row.", true]);
    const reads = () => p.calls.filter((c) => c.path.startsWith("/skills?")).length;
    const before = reads();
    button(d.body, "From your agents · 1").dispatch("click");
    labelled(d.body, "Add ui")[0].dispatch("change", { target: { checked: true } });
    button(d.body, "Add").dispatch("click");
    await flush();
    assert.deepEqual(p.calls.filter((c) => c.method === "POST" && c.path === "/skills").map((c) => c.body), [{ paths: ["C:/x/ui"], place: "all", on: false }], "turned on nowhere: what it adds is tagged when needed");
    assert.equal(d.closed, true);
    assert.deepEqual(p.toasts[0], ["ui is added: tag it as $ui when you need it.", undefined]);
    assert.ok(reads() > before, "the list is read again");
  });
});

/** A tab of a skill's page, by the words it starts with. @param {any} el @param {string} words */
const tabOf = (el, words) => {
  const t = buttonsOf(el).find((b) => b.attrs.role === "tab" && textOf(b).startsWith(words));
  assert.ok(t, `a tab "${words}" in: ${textOf(el)}`);
  return t;
};
/** Every place a skill can be on, as GET /skills/:name/where answers: All chats, the Space Work, its project Northwind Shop, and Lumen and Scratch. @param {Record<string, any>} at */
const whereOf = (at) => ({
  places: [{ place: "all", label: "all chats", kind: "all" }, { place: "space:work", label: "Work", kind: "space", shows: 1 }, { place: "project:shop", label: "Northwind Shop", kind: "project", space: "space:work" }, { place: "project:lumen", label: "Lumen", kind: "project" }, { place: "project:scratch", label: "Scratch", kind: "project" }],
  at: { all: { on: true, set: true, from: "all" }, ...at },
  chats: { on: 0, off: 0 },
});

describe("a skill's page", () => {
  // (changed with the owner's of 12-10: Library redesign — its tag is its title with Copy beside it, Where it's always on
  // is a card of places, a made skill's contents and books are tabs, and ⋯ holds Copy and Remove from Filament…)
  test("its tag as its title, Copy beside it; where it came from; Where it's always on with what it costs; its files beside SKILL.md; another file read; a made one edited and saved", async () => {
    const page = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "---\nname: game-rules\n---\n# Rules\nPlay fair.", files: [{ path: "references", dir: true, size: 0 }, { path: "references/01.md", dir: false, size: 9 }, { path: "SKILL.md", dir: false, size: 40 }], more: false, places: [{ place: "all", label: "all chats", on: true }], lineTokens: 12, books: [] };
    const p = pageWith({ reply: (path, method) => (path === "/skills/game-rules" ? page : path === "/skills/game-rules/where" ? whereOf({}) : path.startsWith("/skills/game-rules/file?") ? { path: "references/01.md", text: "# One\nThe board.", size: 16 } : method === "PUT" ? { ok: true } : undefined) });
    /** @type {any[]} */
    const head = [];
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts, head: (t, l, o) => head.push(t, l, o) }, p.io);
    await flush();
    assert.deepEqual(head.slice(0, 2), ["$game-rules", "Run Unity from the command line"]);
    assert.equal(head[2].after.attrs["aria-label"], "Copy $game-rules", "Copy beside its tag");
    head[2].after.dispatch("click");
    await flush();
    assert.deepEqual(p.copied, ["$game-rules"]);
    const text = textOf(p.body);
    assert.match(text, /^Yours · made in Filament, written here\|/);
    assert.match(text, /Where it's always on\|about 12 tokens in every message where it's on\|All chats\|On\|Every Space and project follows All chats\.\|Show every place\|Everywhere it's off, it still works when you tag it: \$game-rules\. A chat can also turn it off for itself, in its settings\./);
    assert.match(text, /Contents\|Books\|Files\|references\/\|01\.md\|SKILL\.md/, "a made one's tabs, Contents shown");
    assert.match(text, /SKILL\.md · 40 B\|Edit/, "its size on disk, as its folder lists it");
    assert.deepEqual(buttonsOf(p.acts).map((b) => b.attrs["aria-label"] || textOf(b)), ["More for game-rules"], "no Craft where the page was given no crafter");
    buttonsOf(p.acts)[0].dispatch("click");
    assert.deepEqual(p.menus.at(-1).items.map((/** @type {any} */ i) => i.label || i.type), ["Copy $game-rules", "separator", "Remove from Filament…"]);
    button(p.body, "01.md").dispatch("click");
    await flush();
    assert.ok(p.calls.some((c) => c.path === "/skills/game-rules/file?path=references%2F01.md"));
    assert.match(textOf(p.body), /references\/01\.md · 16 B\|Read-only: Filament writes it from its books\./, "why it is not written here, in the viewer's head");
    button(p.body, "SKILL.md").dispatch("click");
    await flush();
    button(p.body, "Edit").dispatch("click");
    const area = labelled(p.body, "game-rules's SKILL.md")[0];
    area.value = "---\nname: game-rules\n---\nPlay fairer.";
    button(p.body, "Save").dispatch("click");
    await flush();
    // (changed with the review of 12-10: the write says what it started from, so a SKILL.md changed since is not written over)
    assert.deepEqual(p.calls.find((c) => c.method === "PUT"), { path: "/skills/game-rules/file", method: "PUT", body: { path: "SKILL.md", text: "---\nname: game-rules\n---\nPlay fairer.", was: page.text } });
    assert.deepEqual(p.toasts.at(-1), ["game-rules's SKILL.md is saved. Chats where it's on get it from their next message.", undefined]);
  });

  // (fails before: yes — the plan's bug list: the SKILL.md editor dropped what was written on Cancel, on a file clicked,
  // and whenever the page was read again, unasked; the editor at d881abe4e went straight to the file)
  test("what is written is never dropped unasked: Cancel and another file ask first, Keep editing keeps it; the page read again leaves it; nothing changed goes at once", async () => {
    const book = { id: "rules", title: "rules", name: "rules.md", kind: "md", pages: null, split: "headings", parts: [{ file: "references/rules/01.md", title: "x", pages: null, chars: 5 }], noText: [], at: 1 };
    const page = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "---\nname: game-rules\n---\nRules.", files: [{ path: "a.md", dir: false, size: 5 }, { path: "SKILL.md", dir: false, size: 30 }], places: [], lineTokens: 9, books: [book] };
    const p = pageWith({ reply: (path, method) => (path === "/skills/game-rules" ? page : path === "/skills/game-rules/file?path=a.md" ? { text: "Ay.", size: 3 } : method === "DELETE" ? { ok: true } : undefined) });
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    const written = "---\nname: game-rules\n---\nRules, and more.";
    button(p.body, "Edit").dispatch("click");
    labelled(p.body, "game-rules's SKILL.md")[0].value = written;
    button(p.body, "Cancel").dispatch("click");
    await flush();
    assert.match(textOf(p.body), /Discard your changes to SKILL\.md\?\|Keep editing\|Discard/);
    button(p.body, "Keep editing").dispatch("click");
    await flush();
    assert.doesNotMatch(textOf(p.body), /Discard your changes/);
    assert.equal(labelled(p.body, "game-rules's SKILL.md")[0].value, written, "kept");
    button(p.body, "a.md").dispatch("click");
    await flush();
    assert.ok(!p.calls.some((c) => c.path.endsWith("path=a.md")), "not read before the answer");
    assert.match(textOf(p.body), /Discard your changes to SKILL\.md\?/);
    button(p.body, "Keep editing").dispatch("click");
    await flush();
    // The page read again (a book taken out, on Books) leaves the editor as it is.
    tabOf(p.body, "Books").dispatch("click");
    labelled(p.body, "Remove rules.md…")[0].dispatch("click");
    await flush();
    assert.ok(p.calls.some((c) => c.method === "DELETE"));
    tabOf(p.body, "Contents").dispatch("click");
    assert.equal(labelled(p.body, "game-rules's SKILL.md")[0]?.value, written, "still there after the page was read again");
    button(p.body, "Cancel").dispatch("click");
    button(p.body, "a.md").dispatch("click");
    await flush();
    assert.equal(textOf(p.body).split("Discard your changes").length - 1, 1, "asked once: the newer question answers the older");
    button(p.body, "Discard").dispatch("click");
    await flush();
    assert.match(textOf(p.body.querySelector("skl-view")), /a\.md · 3 B/, "Discard goes on to the file");
    assert.equal(labelled(p.body, "game-rules's SKILL.md").length, 0);
    // Nothing changed: Cancel goes back at once.
    button(p.body, "SKILL.md").dispatch("click");
    await flush();
    button(p.body, "Edit").dispatch("click");
    button(p.body, "Cancel").dispatch("click");
    await flush();
    assert.doesNotMatch(textOf(p.body), /Discard your changes/);
    assert.match(textOf(p.body.querySelector("skl-view")), /SKILL\.md · 30 B\|Edit/);
  });

  // (fails before: yes — the owner's of 12-10: leaving a skill's page — the left bar, Back, another page — or closing the
  // window threw away a SKILL.md being written, unasked)
  test("leaving the page asks first while what is written differs: the page's own question, on Contents, Keep editing stays; Save, Discard, nothing changed or the page drawn over hold nothing", async () => {
    const page = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "---\nname: game-rules\n---\nRules.", files: [{ path: "SKILL.md", dir: false, size: 30 }], places: [], lineTokens: 9, books: [] };
    const p = pageWith({ reply: (path, method) => (path === "/skills/game-rules" ? page : method === "PUT" ? { ok: true } : undefined) });
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    assert.equal(leaveHeld(), false, "nothing written yet");
    button(p.body, "Edit").dispatch("click");
    assert.equal(leaveHeld(), false, "opened, nothing changed");
    const area = labelled(p.body, "game-rules's SKILL.md")[0];
    area.value = "---\nname: game-rules\n---\nRules, and more.";
    assert.equal(leaveHeld(), true);
    // A route away, asked from Books: the editor is shown again with the page's question; Keep editing stays.
    tabOf(p.body, "Books").dispatch("click");
    let answer = mayLeave();
    await flush();
    assert.match(textOf(p.body), /Discard your changes to SKILL\.md\?\|Keep editing\|Discard/);
    assert.equal(labelled(p.body, "game-rules's SKILL.md")[0], area, "on Contents, the editor as it was");
    button(p.body, "Keep editing").dispatch("click");
    assert.equal(await answer, false);
    assert.equal(leaveHeld(), true, "still held");
    // Discard lets it go.
    answer = mayLeave();
    await flush();
    button(p.body, "Discard").dispatch("click");
    assert.equal(await answer, true);
    assert.equal(leaveHeld(), false);
    // Saved, nothing is held (the route Discard let go would have drawn another page: the file is shown again here).
    button(p.body, "SKILL.md").dispatch("click");
    await flush();
    button(p.body, "Edit").dispatch("click");
    labelled(p.body, "game-rules's SKILL.md")[0].value = "---\nname: game-rules\n---\nRules, kept.";
    assert.equal(leaveHeld(), true);
    button(p.body, "Save").dispatch("click");
    await flush();
    assert.equal(leaveHeld(), false, "saved");
    // The Library drew another page over it: nothing it could ask on is held.
    button(p.body, "Edit").dispatch("click");
    labelled(p.body, "game-rules's SKILL.md")[0].value = "changed";
    assert.equal(leaveHeld(), true);
    p.body.isConnected = false;
    assert.equal(leaveHeld(), false, "a page no longer shown holds nothing");
  });

  // (fails before: yes — the review of 12-10: a read again that failed put its failure in the editor's place, what was
  // written lost, and its hold left asking where no question could show)
  test("a page read again that fails stands as it was, what is written with it, and says why", async () => {
    const book = { id: "rules", title: "rules", name: "rules.md", kind: "md", pages: null, split: "headings", parts: [{ file: "references/rules/01.md", title: "x", pages: null, chars: 5 }], noText: [], at: 1 };
    const page = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "---\nname: game-rules\n---\nRules.", files: [{ path: "SKILL.md", dir: false, size: 30 }], places: [], lineTokens: 9, books: [book] };
    let reads = 0;
    const p = pageWith({ reply: (path, method) => (path === "/skills/game-rules" ? (reads++ ? Object.assign(new Error("Filament did not answer"), { status: 502 }) : page) : method === "DELETE" ? { ok: true } : undefined) });
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    button(p.body, "Edit").dispatch("click");
    const written = "---\nname: game-rules\n---\nRules, and more.";
    labelled(p.body, "game-rules's SKILL.md")[0].value = written;
    tabOf(p.body, "Books").dispatch("click");
    labelled(p.body, "Remove rules.md…")[0].dispatch("click");
    await flush();
    assert.equal(reads, 2, "read again, and it failed");
    assert.deepEqual(p.toasts.at(-1), ["Filament did not answer", "err"]);
    tabOf(p.body, "Contents").dispatch("click");
    assert.equal(labelled(p.body, "game-rules's SKILL.md")[0]?.value, written, "the editor as it was");
    assert.equal(leaveHeld(), true);
    const answer = mayLeave();
    await flush();
    assert.match(textOf(p.body), /Discard your changes to SKILL\.md\?/, "its question shows");
    button(p.body, "Discard").dispatch("click");
    assert.equal(await answer, true);
  });

  // (fails before: yes — Hunter's finds: a slow file read landed over the one picked after it; a SKILL.md past what the
  // page reads was edited from its start and saved as the whole)
  test("a file read late does not cover the one picked after it; a SKILL.md longer than the page reads is not edited here", async () => {
    /** @type {(v: any) => void} */
    let release = () => {};
    const slow = new Promise((r) => { release = r; });
    const page = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "---\nname: game-rules\n---\nRules.", files: [{ path: "a.md", dir: false, size: 5 }, { path: "b.md", dir: false, size: 5 }, { path: "SKILL.md", dir: false, size: 30 }], places: [], lineTokens: 9 };
    const p = pageWith({ reply: (path) => (path === "/skills/game-rules" ? page : path.endsWith("path=a.md") ? slow : path.endsWith("path=b.md") ? { path: "b.md", text: "Bee.", size: 4 } : undefined) });
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    button(p.body, "a.md").dispatch("click");
    button(p.body, "b.md").dispatch("click");
    await flush();
    release({ path: "a.md", text: "Ay.", size: 3 });
    await flush();
    const view = p.body.querySelector("skl-view");
    assert.match(textOf(view), /b\.md · 4 B/);
    assert.doesNotMatch(textOf(view), /a\.md/, "the late one is not shown");

    const long = { ...page, cut: true, files: [{ path: "SKILL.md", dir: false, size: 1_400_000 }] };
    const q = pageWith({ reply: (path) => (path === "/skills/game-rules" ? long : undefined) });
    renderSkillPage(q.body, "game-rules", { onToast: q.onToast, acts: q.acts }, q.io);
    await flush();
    assert.match(textOf(q.body), /SKILL\.md · 1\.3 MB\|It is longer than the page reads: its start is shown, and it is edited in its folder/);
    assert.equal(buttonsOf(q.body).filter((b) => textOf(b) === "Edit").length, 0, "no Edit");
  });

  // (changed with the owner's of 12-10: Library redesign — Change… and Turn on for… opened a dialog of switches; the
  // page's Where it's always on card is every place's, folded to those that say their own word, each with its Reset)
  test("a git one: where it came from and at which commit, Update from git, the viewer saying why it is read-only; Where it's always on folded to the places set here, Reset, Show every place", async () => {
    const page = { ...skill({ name: "pr-review", kind: "git", from: "git", url: "https://github.com/ana-ruiz/agent-skills.git", sha: "a71b0d4" }), text: "---\nname: pr-review\n---\nRisk first.", files: [{ path: "SKILL.md", dir: false, size: 1843 }], places: [], lineTokens: 70 };
    const off = { on: false, set: false, from: null };
    const p = pageWith({ reply: (path) => (path === "/skills/pr-review" ? page : path === "/skills/pr-review/where" ? whereOf({ "project:shop": off, "project:lumen": off, "space:work": { on: true, set: null, from: "all" }, "project:scratch": { on: true, set: null, from: "all" } }) : path === "/skills/pr-review/update" ? { changed: true, before: "3f9c2e1", now: "a71b0d4", added: [{ name: "test-plan" }] } : undefined) });
    renderSkillPage(p.body, "pr-review", { onToast: p.onToast, acts: p.acts, onCrafter: () => {} }, p.io);
    await flush();
    const text = textOf(p.body);
    assert.match(text, /^Yours · from\| \|github\.com\/ana-ruiz\/agent-skills\| at \|a71b0d4\|Filament keeps a copy; Update fetches it again\|/);
    assert.match(text, /All chats\|On\|Northwind Shop\|in Work\|Reset\|Off · set here\|Lumen\|Reset\|Off · set here\|The other 2 Spaces and projects follow what they inherit\.\|Show every place\|/, "folded: All chats and the places set here");
    assert.match(text, /SKILL\.md · 1\.8 KB\|Read-only: Filament's copy of the git repository\. Change it there, then Update\./);
    assert.equal(buttonsOf(p.body).filter((b) => b.attrs.role === "tab" || textOf(b) === "Edit").length, 0, "no tabs and no Edit");
    assert.deepEqual(buttonsOf(p.acts).map((b) => b.attrs["aria-label"] || textOf(b)), ["Update from git", "More for pr-review"], "no Craft: only a made one is crafted");
    const card = p.body.querySelector("skl-where-card");
    const reset = buttonsOf(card).filter((b) => textOf(b) === "Reset")[0];
    reset.dispatch("click");
    await flush();
    assert.deepEqual(p.calls.filter((c) => c.method === "POST").at(-1), { path: "/skills/pr-review/on", method: "POST", body: { place: "project:shop", on: null } });
    assert.deepEqual(p.toasts.at(-1), ["Back to what Northwind Shop inherits from All chats for $pr-review, from each chat's next message.", undefined]);
    button(card, "Show every place").dispatch("click");
    assert.match(textOf(card), /All chats\|On\|Spaces\|Work\|1 project\|as All chats\|Projects\|Northwind Shop\|in Work\|.*\|Scratch\|as All chats\|Show fewer\|/);
    button(card, "Show fewer").dispatch("click");
    assert.match(textOf(card), /Show every place/);
    button(p.acts, "Update from git").dispatch("click");
    await flush();
    assert.deepEqual(p.toasts.at(-1), ["pr-review is up to date: 3f9c2e1 → a71b0d4. New in it: test-plan.", undefined]);
  });

  // (fails before: yes — the review of 12-10: Update from git said nothing while it fetched, and a second press fetched
  // again over the first)
  test("Update from git says it updates while it does, and takes no second press", async () => {
    const page = { ...skill({ name: "pr-review", kind: "git", from: "git", url: "https://github.com/ana-ruiz/agent-skills.git", sha: "a71b0d4" }), text: "x", files: [{ path: "SKILL.md", dir: false, size: 1 }], places: [], lineTokens: 1 };
    let land = () => {};
    let reading = true;
    const p = pageWith({ reply: (path) => (path === "/skills/pr-review" ? (reading ? page : new Error("the skill can't be read now")) : path === "/skills/pr-review/update" ? new Promise((r) => { land = () => r({ changed: false, before: "a71b0d4", now: "a71b0d4", added: [] }); }) : undefined) });
    renderSkillPage(p.body, "pr-review", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    button(p.acts, "Update from git").dispatch("click");
    await flush();
    const busy = button(p.acts, "Updating…");
    assert.ok("disabled" in busy.attrs);
    busy.dispatch("click");
    await flush();
    assert.equal(p.calls.filter((c) => c.path === "/skills/pr-review/update").length, 1);
    land();
    await flush();
    assert.ok(!("disabled" in button(p.acts, "Update from git").attrs));
    assert.deepEqual(p.toasts.at(-1), ["pr-review was up to date already.", undefined]);
    // The page read after it fails: its button stands again all the same.
    reading = false;
    button(p.acts, "Update from git").dispatch("click");
    await flush();
    land();
    await flush();
    assert.ok(!("disabled" in button(p.acts, "Update from git").attrs));
    assert.deepEqual(p.toasts.at(-1), ["the skill can't be read now", "err"]);
  });

  // (fails before: yes — the review of 12-10: a tab pressed drew the page anew and the focus fell to its top; the arrow
  // keys moved nothing, every tab a Tab stop; the Files list's buttons were list items, no buttons to a screen reader)
  test("a made skill's tabs: one Tab stop, the arrow keys and Home and End move it, the focus kept on the tab shown; Files a list of buttons", async () => {
    const page = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "x", files: [{ path: "a.md", dir: false, size: 3 }, { path: "SKILL.md", dir: false, size: 1 }], places: [], lineTokens: 1, books: [] };
    const p = pageWith({ reply: (path) => (path === "/skills/game-rules" ? page : path.startsWith("/skills/game-rules/file?") ? { text: "x", size: 1 } : undefined) });
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    /** @param {any} el @param {string} role @returns {any[]} */
    const withRole = (el, role) => [...(el?.attrs?.role === role ? [el] : []), ...(el?.kids || []).flatMap((/** @type {any} */ k) => (k && typeof k === "object" ? withRole(k, role) : []))];
    const tabs = () => withRole(p.body, "tab").map((t) => [textOf(t), t.attrs["aria-selected"], t.attrs.tabindex, !!t.focused]);
    assert.deepEqual(tabs(), [["Contents", "true", "0", false], ["Books", "false", "-1", false]]);
    const list = () => withRole(p.body, "tablist")[0];
    list().dispatch("keydown", { key: "ArrowRight" });
    assert.deepEqual(tabs(), [["Contents", "false", "-1", false], ["Books", "true", "0", true]]);
    list().dispatch("keydown", { key: "ArrowRight" });
    assert.deepEqual(tabs(), [["Contents", "true", "0", true], ["Books", "false", "-1", false]], "wrapping");
    list().dispatch("keydown", { key: "End" });
    list().dispatch("keydown", { key: "Home" });
    assert.equal(tabs()[0][3], true);
    withRole(p.body, "tab")[1].dispatch("click");
    assert.deepEqual(tabs()[1], ["Books", "true", "0", true], "pressed: the tab drawn for it has the focus");
    withRole(p.body, "tab")[0].dispatch("click");
    const files = withRole(p.body, "list")[0];
    assert.equal(files.attrs["aria-label"], "Files");
    const items = withRole(files, "listitem");
    assert.deepEqual(items.map((i) => [i.kids[0].tag, textOf(i)]), [["button", "a.md"], ["button", "SKILL.md"]]);
    assert.equal(items[1].kids[0].attrs["aria-current"], "true", "the file shown");
  });

  // (fails before: yes — the review of 12-10: a file's link to one of its own headings set the window's address to
  // #skill:…, which the harness read as a route: the Library gave way to a new chat)
  test("a file's link to one of its headings stays on the page", async () => {
    const page = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "# Rules\n\nSee [scoring](#scoring).\n\n## Scoring\n", files: [{ path: "SKILL.md", dir: false, size: 1 }], places: [], lineTokens: 1, books: [] };
    const p = pageWith({ reply: (path) => (path === "/skills/game-rules" ? page : undefined) });
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    const viewer = p.body.querySelector("skl-view");
    assert.match(viewer.querySelector("skl-md").attrs.html, /<a href="#skill:scoring" data-doc-link="skill-scoring">scoring<\/a>/);
    let kept = 0;
    viewer.dispatch("click", { target: { closest: () => ({ getAttribute: () => "skill-scoring" }) }, preventDefault: () => { kept++; } });
    assert.equal(kept, 1);
    assert.deepEqual(p.went, []);
  });

  // (fails before: yes — the review of 12-10: Save wrote over a SKILL.md a crafter chat had written since Edit, unasked)
  test("Save over a SKILL.md changed since Edit: said, then saved over it, or what was written let go and the file read again", async () => {
    let text = "---\nname: game-rules\n---\nRules.";
    const page = () => ({ ...skill({ name: "game-rules", kind: "made", from: "made" }), text, files: [{ path: "SKILL.md", dir: false, size: 1 }], places: [], lineTokens: 1, books: [] });
    const p = pageWith({
      reply: (path, method, body) => {
        if (path === "/skills/game-rules") return page();
        if (method !== "PUT") return undefined;
        if (body.was !== undefined && body.was !== text) return Object.assign(new Error("SKILL.md changed since it was read: read it again before writing over it."), { body: { changed: true } });
        text = body.text;
        return { ok: true };
      },
    });
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    const write = async (/** @type {string} */ words) => {
      button(p.body, "Edit").dispatch("click");
      labelled(p.body, "game-rules's SKILL.md")[0].value = words;
      text = `${text}\nThe crafter's line.`;
      button(p.body, "Save").dispatch("click");
      await flush();
    };
    await write("Mine.");
    assert.match(textOf(p.body), /SKILL\.md changed since you pressed Edit: a crafter chat or another window wrote it\./);
    assert.equal(text, "---\nname: game-rules\n---\nRules.\nThe crafter's line.", "not written over");
    assert.ok(leaveHeld(), "what was written is still held");
    button(p.body, "Save over it").dispatch("click");
    await flush();
    assert.deepEqual([text, p.calls.filter((c) => c.method === "PUT").at(-1)?.body], ["Mine.", { path: "SKILL.md", text: "Mine." }]);
    assert.equal(leaveHeld(), false);
    await write("Mine again.");
    button(p.body, "Discard mine and read it again").dispatch("click");
    await flush();
    assert.equal(text, "Mine.\nThe crafter's line.");
    assert.equal(labelled(p.body, "game-rules's SKILL.md").length, 0, "no longer edited");
    assert.equal(leaveHeld(), false);
    assert.equal(p.calls.filter((c) => c.method === "PUT").length, 3);
  });

  // (fails before: yes — the review of 12-10: Remove, and Back to Skills on a page that could not be read, went to All
  // chats whichever place the list showed; the title's Back to Skills went to it)
  test("Remove, and Back to Skills on a page that could not be read, go back the way the Library gives: to the place the list showed", async () => {
    const page = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "x", files: [{ path: "SKILL.md", dir: false, size: 1 }], places: [], lineTokens: 1, books: [] };
    const p = pageWith({ reply: (path, method) => (path === "/skills/game-rules" ? page : method === "DELETE" ? { ok: true } : undefined) });
    let backs = 0;
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts, back: () => { backs++; } }, p.io);
    await flush();
    buttonsOf(p.acts).find((b) => b.attrs["aria-label"] === "More for game-rules").dispatch("click");
    p.menus.at(-1).items.find((/** @type {any} */ i) => i.label === "Remove from Filament…").onClick();
    await flush();
    assert.deepEqual([backs, p.went], [1, []]);
    // The Library's: the list showed Unity Game, and a skill's page there could not be read.
    const list = pageWith();
    renderSkills(list.body, { onToast: list.onToast, acts: list.acts }, list.io);
    await flush();
    button(list.body, "All chats").dispatch("click");
    await flush();
    list.menus.at(-1).items.find((/** @type {any} */ i) => i.label === "Unity Game").onClick();
    await flush();
    assert.equal(skillsPlace(), "project:p1");
    const doc = stubDocument();
    const g = /** @type {any} */ (globalThis);
    const had = { fetch: g.fetch, location: g.location };
    g.fetch = async () => ({ ok: false, status: 404, json: async () => ({ error: "There is no skill named gone in your skills." }) });
    g.location = { hash: "#/library/skills/gone", protocol: "http:", hostname: "127.0.0.1", port: "1" };
    try {
      const { renderLibrary } = await import("../src/ui/harness/library/page.js");
      const host = /** @type {any} */ (document.createElement("div"));
      document.body.append(host);
      renderLibrary(host, /** @type {any} */ (parseRoute("#/library/skills/gone")), { onClose() {}, onToast() {} });
      await flush();
      /** @param {any} el @returns {any[]} */
      const buttons = (el) => [...(el.tagName === "BUTTON" ? [el] : []), ...[...(el.children || [])].flatMap(buttons)];
      const failed = buttons(host).filter((b) => b.textContent === "Back to Skills");
      assert.equal(failed.length, 2, "the title's, and the failed page's");
      failed[1].dispatch("click");
      assert.equal(g.location.hash, "#/library/skills");
      assert.deepEqual(takeJump((s) => s === "skills"), { section: "skills", start: "project:p1" });
    } finally {
      Object.assign(g, had);
      doc.restore();
      // The list shows All chats again, for the tests after.
      button(list.body, "Unity Game").dispatch("click");
      await flush();
      list.menus.at(-1).items.find((/** @type {any} */ i) => i.label === "All chats").onClick();
      await flush();
    }
  });

  // (fails before: yes — the plan's bug list: Craft it in a chat… took the folder, the model and the chat of whichever
  // chat was shown last, app.js openCrafter at d881abe4e; its crafter chat, where it stood, was asked for a folder first)
  test("Craft in a chat…: the project and the model picked in its panel, no chat named; its crafter chat, where it stands, opens as it is", async () => {
    const page = { ...skill({ name: "release", kind: "made", from: "made" }), text: "x", files: [{ path: "SKILL.md", dir: false, size: 1 }], places: [], lineTokens: 9, books: [], crafter: null };
    const made = { id: "c-1", title: "Crafting release", skill: "release", draft: "Craft the skill release…" };
    const p = pageWith({ reply: (path, method, body) => (path === "/skills/release" ? page : path === "/memory/projects" ? { projects: [{ id: "u", name: "Unity Game", cwd: "C:/u" }, { id: "l", name: "Lumen", cwd: "D:/lumen" }, { id: "x", name: "Old", cwd: "E:/old", archived: true }] } : path === "/models?all=1" ? { models: [{ id: "sonnet" }], families: [] } : path === "/skills/craft" && method === "POST" ? (body.cwd ? made : { id: "c-1", title: "Crafting release", skill: "release", reused: true }) : undefined) });
    /** @type {any} */
    const picker = { cur: "", models: [] };
    p.io.modelSelect = (/** @type {any} */ o) => { picker.pick = o.onChange; return { el: fakeH("span", { class: "model-chip" }), set: (/** @type {string} */ n) => { picker.cur = n; }, setModels: (/** @type {any[]} */ l) => { picker.models = l; }, setFamilies: () => {}, name: () => picker.cur }; };
    p.io.lastModel = () => "";
    /** @type {[any, string][]} */
    const went = [];
    renderSkillPage(p.body, "release", { onToast: p.onToast, acts: p.acts, onCrafter: (r, cwd) => void went.push([r, cwd]) }, p.io);
    await flush();
    button(p.acts, "Craft in a chat…").dispatch("click");
    await flush();
    const d = p.dialogs.at(-1);
    assert.equal(d.title, "Craft $release in a chat");
    assert.match(textOf(d.body), /Works in\|Unity Game ▾\|Model\|.*Choose the model it runs on/, "the first project; no model yet");
    assert.deepEqual(picker.models, [{ id: "sonnet" }], "the models offered are the pickers'");
    const open = button(d.body, "Open the crafter chat");
    assert.ok("disabled" in open.attrs);
    button(d.body, "Unity Game ▾").dispatch("click");
    const m = p.menus.at(-1);
    assert.deepEqual(m.items.map((/** @type {any} */ i) => i.label), ["Unity Game", "Lumen"], "archived ones left out");
    m.items[1].onClick();
    picker.pick("sonnet");
    assert.match(textOf(d.body), /Lumen ▾.*Its brief waits in its box: nothing runs until you press Send/);
    open.dispatch("click");
    await flush();
    assert.deepEqual(p.calls.filter((c) => c.path === "/skills/craft").map((c) => c.body), [{ skill: "release", cwd: "D:/lumen", model: "sonnet" }], "no chat named: none is taken from the chat shown last");
    assert.deepEqual([d.closed, went], [true, [[made, "D:/lumen"]]]);
    // Its crafter chat stands: it opens as it is, nothing asked.
    page.crafter = /** @type {any} */ ({ id: "c-1", title: "Crafting release" });
    const q = pageWith({ reply: (path, method, body) => (path === "/skills/release" ? page : path === "/skills/craft" && method === "POST" ? { id: "c-1", title: "Crafting release", skill: body.skill, reused: true } : undefined) });
    renderSkillPage(q.body, "release", { onToast: q.onToast, acts: q.acts, onCrafter: (r, cwd) => void went.push([r, cwd]) }, q.io);
    await flush();
    button(q.acts, "Open its crafter chat").dispatch("click");
    await flush();
    assert.deepEqual(q.calls.filter((c) => c.path === "/skills/craft").map((c) => c.body), [{ skill: "release" }]);
    assert.deepEqual([q.dialogs.length, went.at(-1)], [0, [{ id: "c-1", title: "Crafting release", skill: "release", reused: true }, ""]]);
  });
});

// (fails before: yes — HarnessV4_Skills_Plan step 2, the Designer's of 10-27: a made skill carried no books, and nothing
// on the page made a skill)
describe("a made skill's Books, and New skill…", () => {
  const part = (/** @type {[number, number] | null} */ pages) => ({ file: "references/x/01.md", title: "x", pages, chars: 10 });
  const book = (/** @type {Record<string, any>} */ o = {}) => ({ id: "release-it", title: "release-it", name: "release-it.pdf", source: "sources/release-it.pdf", kind: "pdf", pages: 312, files: 1, split: "chapters", parts: Array.from({ length: 24 }, () => part([1, 2])), noText: [], at: 1, ...o });

  test("the words: how a book was split, its pages with no text, the files folded, Remove naming the books", () => {
    assert.equal(bookLine(book()), "312 pages · 24 parts, one per chapter");
    assert.equal(bookLine(book({ split: "pages", pages: 96, parts: Array.from({ length: 5 }, () => part([1, 20])) })), "96 pages · 5 parts of 20 pages — it has no chapters to split by");
    assert.equal(bookLine(book({ kind: "md", pages: null, split: "headings", parts: [part(null), part(null)] })), "2 parts, one per heading");
    assert.equal(bookLine(book({ kind: "txt", pages: null, split: "whole", parts: [part(null)] })), "1 part — it has no headings to split by");
    assert.equal(bookLine(book({ kind: "folder", pages: null, files: 37, split: "files", parts: Array.from({ length: 52 }, () => part(null)) })), "37 files · 52 parts, one per file and heading");
    assert.equal(partsWords(book({ pages: 1, parts: [part([1, 1])] })), "1 part, one per chapter");
    assert.equal(pageSpans([180, 140, 141, 142, 7]), "7, 140–142, 180");
    assert.equal(noTextLine(book({ noText: [140, 141, 142] })), "No text on pages 140–142 — blank, or scans: agents can't look up what is on them.");
    assert.equal(noTextLine(book()), "");
    const files = [
      { path: "references", dir: true, size: 0 }, { path: "references/INDEX.md", dir: false, size: 9 },
      { path: "references/release-it", dir: true, size: 0 }, ...Array.from({ length: 9 }, (_, i) => ({ path: `references/release-it/0${i}.md`, dir: false, size: 1 })),
      { path: "SKILL.md", dir: false, size: 40 },
    ];
    assert.deepEqual(filesShown(files, new Set()).map((f) => `${f.path}${f.folded ? ` · ${f.folded}` : ""}`), ["references", "references/INDEX.md", "references/release-it · 9", "SKILL.md"]);
    assert.equal(filesShown(files, new Set(["references/release-it"])).length, files.length, "opened: every file");
    assert.equal(removeWords({ kind: "made", from: "made", books: [book(), book()] }), "Its folder in Filament goes with everything in it: its SKILL.md and its 2 books.");
  });

  // (changed with the owner's of 12-10: Library redesign — Books is a tab of the page, its count on it; a book by its
  // title, its file and split under it; Craft in a chat… stands in the title row, its own test above)
  test("Books on its page: a row a book, its split and its pages with no text; one taken out after a confirm; a book's name shows its parts", async () => {
    const page = { ...skill({ name: "release", kind: "made", from: "made" }), text: "---\nname: release\n---\nShip.", files: [{ path: "references", dir: true, size: 0 }, { path: "references/INDEX.md", dir: false, size: 9 }, { path: "SKILL.md", dir: false, size: 30 }], places: [], lineTokens: 9, books: [book({ noText: [140, 141] })], readsPdf: true, pagesPerPart: 20 };
    const p = pageWith({ reply: (path, method) => (path === "/skills/release" ? page : path.startsWith("/skills/release/file?") ? { text: "# release's library\n\n## release-it\n", size: 30 } : method === "DELETE" ? { ok: true, removed: "release-it.pdf", books: [] } : undefined) });
    renderSkillPage(p.body, "release", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    assert.match(textOf(p.body), /Yours · made in Filament, written here\|1 book\|/, "its books counted under its words");
    tabOf(p.body, "Books|1").dispatch("click");
    const text = textOf(p.body);
    assert.match(text, /1 book · 24 parts · agents search them by words and read only the passage they need, with its book, chapter and page\|Add books…\|release-it\|release-it\.pdf\|·\|312 pages · 24 parts, one per chapter\|No text on pages 140–141/);
    assert.match(text, /Drop PDF, Markdown or text files here to add them as books\. A book costs nothing until an agent looks something up in it\./);
    assert.equal(p.body.querySelector("is-warn"), null, "two blank pages of 312 are any book's: said, not in the warning's colour");
    button(p.body, "release-it").dispatch("click");
    await flush();
    assert.ok(p.calls.some((c) => c.path === "/skills/release/file?path=references%2FINDEX.md"), "its name shows the table of contents");
    assert.equal(tabOf(p.body, "Contents").attrs["aria-selected"], "true", "on Contents");
    tabOf(p.body, "Books").dispatch("click");
    labelled(p.body, "Remove release-it.pdf…")[0].dispatch("click");
    await flush();
    assert.deepEqual(p.asks[0], { title: "Remove release-it.pdf?", description: "Its 24 parts and Filament's copy of it go; agents can no longer look anything up in it. Your own file stays where it is.", confirmLabel: "Remove", destructive: true });
    assert.ok(p.calls.some((c) => c.method === "DELETE" && c.path === "/skills/release/books/release-it"));
    assert.deepEqual(p.toasts.at(-1), ["release-it.pdf is removed from release's books.", undefined]);
  });

  test("Add books…: files dropped on Books are picked, one of another kind said; each sent on its own; all added, a toast; some not, the dialog says which", async () => {
    const page = { ...skill({ name: "release", kind: "made", from: "made" }), text: "x", files: [], places: [], lineTokens: 9, books: [], readsPdf: false, pagesPerPart: 20 };
    /** @type {any[]} */
    let answers = [];
    const p = pageWith({ reply: (path, method) => (path === "/skills/release" ? page : method === "POST" && path === "/skills/release/books" ? answers.shift() : undefined) });
    p.io.base64 = async (/** @type {any} */ f) => `b64:${f.name}`;
    renderSkillPage(p.body, "release", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    // (changed with the owner's of 12-10: Library redesign — Books is a tab; Add books… names the skill by its tag)
    tabOf(p.body, "Books").dispatch("click");
    assert.match(textOf(p.body), /No books yet\|Add books…\|Add a PDF, a Markdown or text file, or a folder of them/);
    assert.doesNotMatch(textOf(p.acts), /Craft in a chat…/, "no crafter where the page was given none");
    const books = p.body.querySelector("skl-books");
    books.dispatch("drop", { dataTransfer: { files: [{ name: "guide.md", size: 2048 }, { name: "notes.txt", size: 10 }, { name: "photo.png", size: 5 }] } });
    const d = p.dialogs[0];
    assert.deepEqual([d.title, d.description], ["Add books to $release", "PDFs, Markdown or text files the agents look things up in."]);
    const sheet = textOf(d.body);
    assert.match(sheet, /This computer has no pdftotext, so PDFs can't be added/);
    assert.match(sheet, /guide\.md\|Markdown · 2\.0 KB\|notes\.txt\|Text · 10 B\|photo\.png\|Filament reads PDF, Markdown and text files only\./);
    assert.match(sheet, /2 books to add/);
    assert.match(sheet, /a PDF without them, every 20 pages/);
    answers = [{ added: [book({ name: "guide.md", id: "guide", kind: "md", pages: null, split: "headings", parts: [part(null), part(null)] })], skipped: [] }, { added: [book({ name: "notes.txt", id: "notes", kind: "txt", pages: null, split: "whole", parts: [part(null)] })], skipped: [] }];
    button(d.body, "Add").dispatch("click");
    await flush();
    const posts = p.calls.filter((c) => c.method === "POST").map((c) => c.body);
    assert.deepEqual(posts, [{ files: [{ name: "guide.md", data: "b64:guide.md" }] }, { files: [{ name: "notes.txt", data: "b64:notes.txt" }] }], "one file a request: the count is true");
    assert.equal(d.closed, true);
    assert.deepEqual(p.toasts.at(-1), ["Added 2 books to release: 3 parts.", undefined]);

    // Some not added: the dialog stays and says which.
    renderSkillPage(p.body, "release", { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    tabOf(p.body, "Books").dispatch("click");
    button(p.body.querySelector("skl-books"), "Add books…").dispatch("click");
    const d2 = p.dialogs.at(-1);
    const path = labelled(d2.body, "A file or folder on this computer")[0];
    path.value = "C:\\Books";
    path.dispatch("input");
    answers = [{ added: [book({ name: "a.pdf", id: "a" })], skipped: [{ name: "scan.pdf", why: "no text: a scanned PDF needs OCR, which Filament does not do" }] }];
    button(d2.body, "Add").dispatch("click");
    await flush();
    assert.deepEqual(p.calls.filter((c) => c.method === "POST").at(-1)?.body, { paths: ["C:\\Books"] });
    assert.equal(d2.closed, false);
    assert.match(textOf(d2.body), /Added 1 of 2\|a\.pdf\|312 pages · 24 parts, one per chapter\|scan\.pdf\|Not added: no text: a scanned PDF needs OCR, which Filament does not do\|+Done/);
  });

  // (changed with the owner's of 12-10: Library redesign — New skill… is a first visit's card, opening Add a skill on
  // Write a new one, whose hint follows the name typed)
  test("New skill…: a name and what it is for; made on nowhere, its page opened", async () => {
    const p = pageWith({ reply: (path, method) => (method === "POST" && path === "/skills" ? { ok: true, added: [{ name: "release-checks" }], skipped: [], place: null } : path.startsWith("/skills?") ? listOf({ skills: [] }) : undefined) });
    renderSkills(p.body, { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    button(p.body, "New skill…").dispatch("click");
    await flush();
    const d = p.dialogs[0];
    assert.equal(d.title, "Add a skill");
    assert.equal(textOf(buttonsOf(d.body).find((b) => b.attrs.role === "tab" && b.attrs["aria-selected"] === "true")), "Write a new one");
    const make = buttonsOf(d.body).find((b) => textOf(b) === "Make skill");
    assert.ok("disabled" in make.attrs, "no name, nothing to make");
    const name = labelled(d.body, "Name")[0];
    name.value = "release-checks";
    name.dispatch("input");
    assert.match(textOf(d.body), /You'll tag it as \|\$release-checks\|\./);
    labelled(d.body, "What it is for")[0].value = "How a release is checked, from the release book";
    make.dispatch("click");
    await flush();
    assert.deepEqual(p.calls.filter((c) => c.method === "POST").at(-1)?.body, { make: "release-checks", description: "How a release is checked, from the release book" }, "no place: it starts on nowhere");
    assert.deepEqual([d.closed, p.went.at(-1), p.toasts.at(-1)], [true, "#/library/skills/release-checks", ["release-checks is made. It is on nowhere: a message that tags it as $release-checks has the agent load it.", undefined]]);
  });
});

// (fails before: yes — the review of 12-10: no press of the Skills pages carried the mark, so a page whose device was
// made view-only while it was open kept Add skill, Remove, the switches, Edit and Save, each refused by the server)
describe("on a view-only device's page", () => {
  /** A menu's items as a view-only page lists them: its label, and whether it writes. @param {any[]} items */
  const menuMarks = (items) => items.filter((i) => i.label).map((i) => [i.label, !!i.writes]);

  test("the list: Add skill, the ways to add one, ⋯'s Update and Remove, a place's switch and Reset are hidden; the tags, Copy, Open, ⋯ and Where are offered", async () => {
    const off = { on: false, set: false, from: null };
    const p = pageWith({ reply: (path) => (path.startsWith("/skills?") ? listOf({ skills: [skill({ kind: "git", from: "git", name: "pack", url: "https://github.com/o/pack.git" })] }) : path === "/skills/pack/where" ? whereOf({ "project:lumen": off }) : undefined) });
    renderSkills(p.body, { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    assert.deepEqual(writesOf(p.acts), { hidden: ["Add skill"], offered: [] });
    const row = keyed(p.body, "skill:pack");
    assert.deepEqual(writesOf(row), { hidden: [], offered: ["$pack", "Copy $pack", "Always on", "More for pack"] });
    labelled(row, "More for pack")[0].dispatch("click");
    assert.deepEqual(menuMarks(p.menus[0].items), [["Copy $pack", false], ["Open", false], ["Update from git", true], ["Remove from Filament…", true]]);
    keyed(row, "where:skill:pack").dispatch("click");
    await flush();
    assert.deepEqual(writesOf(p.pops[0].body), { hidden: ["$pack in All chats", "$pack in Work", "$pack in Northwind Shop", "Reset", "$pack in Lumen", "$pack in Scratch"], offered: [] });
    // None of yours: each way to add one opens what adds it.
    const none = pageWith({ reply: (path) => (path.startsWith("/skills?") ? listOf({ skills: [] }) : path.startsWith("/skills-found") ? { agents: [{ agent: "codex", label: "Codex", folders: ["C:/h/.agents/skills"], skills: [{ name: "ui", added: false, clash: null }] }] } : undefined) });
    renderSkills(none.body, { onToast: none.onToast }, none.io);
    await flush();
    assert.deepEqual(writesOf(keyed(none.body, "yours")).hidden, ["Add from a link or folder", "Choose from 1…", "New skill…"]);
  });

  test("a skill's page: Craft, ⋯'s Remove, Edit and its Save, Add books… and a book's Remove, a place's switch are hidden; Copy, the tabs, the files, Cancel and Show every place are offered", async () => {
    const book = { id: "rules", title: "rules", name: "rules.md", kind: "md", pages: null, split: "headings", parts: [{ file: "references/rules/01.md", title: "x", pages: null, chars: 5 }], noText: [], at: 1 };
    const page = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "---\nname: game-rules\n---\nRules.", files: [{ path: "SKILL.md", dir: false, size: 30 }], places: [], lineTokens: 9, books: [book] };
    const p = pageWith({ reply: (path) => (path === "/skills/game-rules" ? page : path === "/skills/game-rules/where" ? whereOf({}) : undefined) });
    /** @type {any[]} */
    const head = [];
    renderSkillPage(p.body, "game-rules", { onToast: p.onToast, acts: p.acts, onCrafter: () => {}, head: (t, l, o) => head.push(t, l, o) }, p.io);
    await flush();
    assert.equal("data-writes" in head[2].after.attrs, false, "Copy beside its tag");
    assert.deepEqual(writesOf(p.acts), { hidden: ["Craft in a chat…"], offered: ["More for game-rules"] });
    labelled(p.acts, "More for game-rules")[0].dispatch("click");
    assert.deepEqual(menuMarks(p.menus.at(-1).items), [["Copy $game-rules", false], ["Remove from Filament…", true]]);
    assert.deepEqual(writesOf(p.body), { hidden: ["$game-rules in All chats", "Edit"], offered: ["Show every place", "Contents", "Books1", "SKILL.md"] });
    button(p.body, "Edit").dispatch("click");
    assert.deepEqual(writesOf(p.body.querySelector("skl-view")), { hidden: ["Save"], offered: ["Cancel"] });
    button(p.body, "Cancel").dispatch("click");
    await flush();
    tabOf(p.body, "Books").dispatch("click");
    await flush();
    const books = p.body.querySelector("skl-books");
    assert.deepEqual(writesOf(books), { hidden: ["Add books…", "Remove rules.md…"], offered: ["rules"] });
    assert.ok("data-writes" in books.querySelector("skl-dropzone").attrs, "Drop … here: the drop zone's line");
  });

  test("Add a skill's Add and Make skill, and Add to skill's Add and New skill…, are hidden; the tabs, Browse… and Cancel are offered", async () => {
    const p = pageWith();
    renderSkills(p.body, { onToast: p.onToast, acts: p.acts }, p.io);
    await flush();
    button(p.acts, "Add skill").dispatch("click");
    await flush();
    assert.deepEqual(writesOf(p.dialogs.at(-1).body), { hidden: ["Add", "Make skill"], offered: ["From a link or folder", "From your agents", "Write a new one", "Browse…", "Plugins & Connectors", "Cancel"] });
    // A memory's words into a skill made in Filament (Library › Memory's Add to skill…).
    const made = { ...skill({ name: "game-rules", kind: "made", from: "made" }), text: "---\nname: game-rules\n---\n## Rules\n- Play fair." };
    const q = pageWith({ reply: (path) => (path.startsWith("/skills?") ? listOf({ skills: [made] }) : path === "/skills/game-rules" ? made : undefined) });
    openAddToSkill({ id: "i7", kind: "rule", text: "Keep turns short." }, { toast: () => {} }, { h: fakeH, api: q.io.api, dialog: q.io.dialog });
    await flush();
    assert.deepEqual(writesOf(q.dialogs[0].body), { hidden: ["New skill…", "Add to game-rules"], offered: ["Cancel"] });
  });
});

// @ts-check
// Library › Agents (HarnessV4_Tasks E15 steps 2 and 4; proposal_ux §4.15, phase 7; U13, "Agents, one thing";
// HarnessV4_OneAgent_Plan OA1, one kind of agent; the plan's p6 and p8, Teams became orchestrators): one page — the
// Orchestrators, then the Agents, yours first, with their New agent… — and New orchestrator… and New agent… at its
// head. Each card's face opens it to its whole: how it thinks, what it may do, its model, what it sees, what
// asking it or a job does, who uses it, Make a copy and Delete; its foot holds its one tick, "Your agent may use it"
// (step 3) — none on Helper and Scout, which your agent can always use: the ticks are the list of whom a chat's main
// agent may ask or give a job by itself, written whole. Beside them, How you use them: in a chat, never from here. Yours
// carry Edit, Make a copy and Delete, the shipped ones Edit and Make a copy; the editor, where a copy needs a tag of its
// own and a refusal comes in the server's words; Delete asked first on the sheet. Its reads and writes go through the
// admin routes, here a thin stand-in over the real card store. The editor's Listed under and May do, an agent's words
// left out, a model checked as it is picked. Under the Agents, Every sub-agent: how soon each compacts, one of
// Filament's settings. Then where the page is reached: Settings keeps a link to it, apart from Coding agents.
// DOM-free: the fake `h`, a stand-in model picker and sheet (helpers/agents-page.js).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { libraryOf } from "../src/ui/harness/lib/router.js";
import { LIBRARY_HITS, SECTIONS, PAGE_ROWS } from "../src/ui/harness/settings/page.js";
import { schemaHits, findHits } from "../src/ui/harness/settings/search.js";
import { schemaAsJson } from "../src/core/schema.js";
import { defaultConfig } from "../src/config.js";
import { seesWords, leadingTags, addressed, listed, usedByWords, cardIcon, cardTone, toolsOffWords, agentsCount, COPY_HOLDS, RUNS_HINT, TOOL_WORDS, createAgentCardList } from "../src/ui/harness/lib/agent-cards.js";
import { prettyModel } from "../src/ui/harness/lib/families.js";
import { AGENT_CARDS_FILE, CARD_LIMITS, SHIPPED_CARDS, shippedCard } from "../src/services/agent-cards.js";
import { fakeH, textOf, buttonsOf, writesOf } from "./helpers/fake-dom.js";
import { all, every, one, btn, field, type, pick, settle, openAgents as open } from "./helpers/agents-page.js";

/** An agent's card. @param {any} n @param {string} tag */
const cardOf = (n, tag) => all(n, (x) => x.attrs?.["data-tag"] === tag)[0];
/** A card's face: the press that opens and folds it. @param {any} n @param {string} tag */
const faceOf = (n, tag) => one(cardOf(n, tag), "lib-card-face");
/** A card's foot: its tick, or that your agent can always use it, and its Edit. @param {any} n @param {string} tag */
const footOf = (n, tag) => one(cardOf(n, tag), "lib-card-bar");
/** The chips on a card's face. @param {any} n @param {string} tag */
const chipsOf = (n, tag) => every(faceOf(n, tag), "lib-chip").map((c) => textOf(c));
/** A card opened to its whole, where it is folded. @param {any} n @param {string} tag */
const openCard = (n, tag) => {
  if (!one(cardOf(n, tag), "lib-card-detail")) faceOf(n, tag).dispatch("click");
  return cardOf(n, tag);
};
/** The facts of a card's whole, opened. @param {any} n @param {string} tag */
const factsOf = (n, tag) => every(one(openCard(n, tag), "tset-detail"), "aset-fact").map((f) => textOf(f));
/** The tags of the cards under a node. @param {any} n */
const tagsIn = (n) => every(n, "lib-card").map((c) => c.attrs["data-tag"]).filter(Boolean);

/** What asking an agent does, as its whole says it, by its level (OA1). */
const ASKED = (/** @type {string} */ does) => `it answers, ${does}; its answer comes to you, and stays with you until you send it on; one your agent asks reports to your agent`;
const ASKED_EDIT = ASKED("or does the work in its own copy of the project, and what it changes waits there for you to apply");
const ASKED_READ = "it answers, and changes nothing; its answer comes to you, and stays with you until you send it on; one your agent asks reports to your agent";
const SECURITY = { tag: "security", name: "Security", goodFor: "What an attacker would try first", thinks: "You read a change as someone who wants to break it." };
/** What a card that names no model runs on, in its whole. */
const NO_MODEL = "Same as the main agent, unless this chat sets its own";

describe("Library › Agents", () => {
  // (fails before: yes — phase 7: the page was Settings › Agents; team_v2_plan §10 O5: it opened on four ways; the
  // owner's 10-20: two tabs, Teams and Agents, the leads of the teams that ship as chips, Catch me up a tile — U13-D4:
  // one page)
  // (OA1, fails before: yes — Advisors and Doers, two lists of one kind of thing)
  // (fails before: yes — the owner's word of 11-05: Models for agents stood beside them, a model's limit set there)
  // (fails before: yes — the owner's of 11-09, "a lot of space is wasted": how you use them stood open in a column
  // beside the Teams and the Agents, cut off at the window's edge)
  // (the plan's p8: Teams became orchestrators, the Orchestrators first and no Teams)
  test("one page, one column: the Orchestrators and the Agents; How to use them at its head opens how you use them in a chat and the coding agents' own, closed until it is pressed; New orchestrator… and New agent… beside it", async () => {
    const p = await open({ saved: [SECURITY] });
    assert.deepEqual(p.calls.map(([m, path]) => `${m} ${path}`).sort(), ["GET /agents", "GET /models?all=1", "GET /schema", "GET /state"], "each asked once: the catalogue only draws it again");
    const page = () => one(p.body, "lib-ag");
    assert.deepEqual(page().kids.map((/** @type {any} */ k) => k.attrs.class), ["lib-ag-bar", "lib-sec aset-orchestrators", "lib-sec aset-agents", "lib-sec aset-every"], "one column: nothing beside them");
    assert.deepEqual(buttonsOf(one(page(), "lib-ag-bar")).map(textOf), ["How to use them", "New orchestrator…", "New agent…"]);
    assert.equal(all(page(), (x) => x.attrs?.role === "tab").length, 0, "no tabs");
    // How to use them: closed until it is pressed; pressed, its guide stands over the Orchestrators.
    const how = () => /** @type {any} */ (btn(one(p.body, "lib-ag-bar"), "How to use them"));
    assert.equal(how().attrs["aria-expanded"], "false");
    assert.equal(one(p.body, "lib-guide"), undefined, "closed at first");
    how().dispatch("click");
    assert.equal(how().attrs["aria-expanded"], "true");
    const uses = one(p.body, "lib-guide");
    assert.equal(page().kids[1], uses, "between the head and the Orchestrators");
    assert.equal(how().attrs["aria-controls"], uses.attrs.id);
    // How you use them: in a chat, never from here — words, each way where it is done.
    assert.equal(textOf(one(uses, "lib-panel-h")), "How you use them — in a chat");
    const lines = every(uses, "lib-where-line");
    assert.deepEqual(lines.map((l) => textOf(l.kids[0])), ["Pick an orchestrator", "Run a chat as one", "Ask", "Start one beside you", "Pick its model", "Your agent by itself", "Coding agents' own"]);
    assert.equal(textOf(lines[1]), "Run a chat as one| |— choose it under the model picker's Custom tab: the chat's own agent takes its words and skills, on its models, and your permission mode decides what it may change. Standard agent there leaves it.");
    assert.equal(textOf(lines[2]), "Ask| |— start a message with |@product is this worth it?| and the answer is yours alone. Name it later in a message to your agent, and the answer goes to your agent too. The line over the box says who gets it, and on which model, before you send.");
    assert.equal(textOf(lines[0]), "Pick an orchestrator| |— choose one under the model picker's Orchestrators tab to lead a chat or a thread, keep your context lean, and delegate to workers.");
    assert.equal(textOf(lines[5]), "Your agent by itself| |— only what you let it use: Builder and Reviewer always. Ticks here count in every chat; a chat can change its own on its Agents tab.");
    // The coding agents' own: shown when they run, never kept here — the guide's last word.
    assert.equal(textOf(one(uses, "lib-own")), "Coding agents' own| — Claude Code starts sub-agents of its own: general-purpose, Explore, Plan. They show in a chat's Agents tab tagged |Claude Code's own|, with Stop; Filament keeps none of them and cannot change them.");
    assert.deepEqual(buttonsOf(uses).map((b) => b.attrs["aria-label"]), ["Close how to use them"], "nothing in it is pressed but its ×");
    // Its × closes it, the keys back on How to use them; pressed again, it closes too.
    /** @type {any} */ (buttonsOf(uses)[0]).dispatch("click");
    assert.deepEqual([one(p.body, "lib-guide"), how().attrs["aria-expanded"], how().focused], [undefined, "false", true]);
    how().dispatch("click");
    how().dispatch("click");
    assert.equal(one(p.body, "lib-guide"), undefined);
    assert.deepEqual(p.writes(), [], "nothing of it is written");
    // Orchestrators section: shipped Orchestrator and Bug Hunter in their own section.
    const orchs = p.part("Orchestrators");
    assert.equal(textOf(one(orchs, "lib-sec-h")), "Orchestrators|2|pick one in a chat's model picker to lead work and delegate");
    assert.deepEqual(tagsIn(orchs), ["orchestrator", "bughunter"]);
    // Worker agents: yours first, then those that ship — every worker card; orchestrators live in Orchestrators above.
    const agents = p.part("Worker agents");
    assert.equal(textOf(one(agents, "lib-sec-h")), "Worker agents|5|any of them can be asked or delegated to");
    assert.deepEqual(tagsIn(agents), ["security", "product", "enduser", "builder", "reviewer"]);
    assert.deepEqual(tagsIn(one(agents, "lib-grid")), tagsIn(agents), "one grid, no groups");
    // (fails before: yes — the owner's of 11-09: a dashed New agent… ended them, beside the head's) One of them is yours:
    // New agent… is the head's alone.
    assert.equal(one(agents, "lib-new"), undefined);
    const main = page();
    // (the plan's p8) The Leads of the teams that shipped went with Teams: no card, no seat.
    for (const tag of ["buildlead", "huntlead"]) assert.equal(cardOf(main, tag), undefined, `${tag}: gone with its team`);
    // (the plan's p6) The four build teams' Leads are gone: no card, no row of theirs.
    for (const tag of ["tenx", "methodical", "architect", "oneshot"]) assert.equal(cardOf(main, tag), undefined, `${tag}: Builders does its work, no card of its own`);
    // (the plan's p6) The Verifier's Lead is gone with its team, into BugHunters: no card, no seat of its own.
    assert.equal(cardOf(main, "verifylead"), undefined, "verifylead: part of BugHunters now, no card of its own");
    assert.equal(textOf(faceOf(p.body, "security")), "Security|@security|yours|What an attacker would try first|Reads only|Sees what it is asked");
    assert.equal(textOf(footOf(p.body, "security")), "Your agent may use it|Edit");
    // (fails before: yes — OA1: PM read only, as every lead did; Product edits in its own copy as PM did)
    assert.equal(textOf(faceOf(p.body, "product")), "Product|@product|Is it worth building, its smallest version, and where it lives on the page|Changes files|Sees what it is asked");
    assert.deepEqual(["builder", "reviewer", "enduser"].map((t) => chipsOf(p.body, t)), [
      ["Changes files", "Sees what it is asked"],
      ["Reads only", "Sees what it is asked"],
      ["Runs in its own copy", "Sees what it is asked"],
    ]);
    assert.deepEqual(every(faceOf(p.body, "reviewer"), "lib-chip").map((c) => c.attrs.title), ["Read only: it changes nothing", "Your question alone"]);
    // Builder and Reviewer: your agent can always use them — in grey, nothing to tick.
    assert.deepEqual(["builder", "reviewer", "product"].map((t) => textOf(footOf(p.body, t))), ["Your agent can always use it|Edit", "Your agent can always use it|Edit", "Your agent may use it|Edit"]);
    // (fails before: yes — the owner's word of 11-05: On their own held Explainer and Watcher, which started by
    // themselves) Catch me up is a ready start in a chat, not an agent.
    assert.equal(textOf(p.body).includes("On their own"), false);
    assert.equal(textOf(p.body).includes("Catch me up"), false);
    // Each card wears its agent's tone; yours its place's, or its source's.
    assert.ok(String(one(faceOf(p.body, "product"), "lib-tile").attrs.class).includes("is-pink"));
    assert.ok(String(one(cardOf(p.body, "security"), "lib-tile").attrs.class).includes("is-blue"), "one tone for any agent of yours");
    assert.deepEqual([cardTone({ tag: "x", from: "product" }), cardTone({ tag: "y" })], ["pink", "blue"]);
  });

  // (fails before: yes — U13-D4: New agent… and New team… stood by the tabs, one on each)
  test("New orchestrator… and New agent… stand at the page's head — beside its title where it has one —; New agent… opens the editor in a sheet over the page, which stays behind it; nothing is written", async () => {
    const head = fakeH("span", {});
    const p = await open({ acts: head });
    assert.deepEqual(buttonsOf(head).map(textOf), ["How to use them", "New orchestrator…", "New agent…"]);
    assert.equal(one(p.body, "lib-ag-bar"), undefined, "no bar of its own");
    /** @type {any} */ (btn(head, "New agent…")).dispatch("click");
    const ed = p.editor();
    assert.equal(textOf(one(ed, "zc-dialog-title")), "New agent");
    assert.equal(one(ed, "aset-place-line"), undefined, "no list to choose: one kind of agent (OA1)");
    // (fails before: yes — the owner's 10-21, "it could have been a popup": the editor took the page's place)
    assert.deepEqual([head.kids.length, !!p.part("Worker agents")], [3, true], "the page and its head stay behind the editor's sheet");
    /** @type {any} */ (btn(ed, "Cancel")).dispatch("click");
    assert.ok(/** @type {any} */ (btn(head, "New agent…")).focused);
    // How to use them, in the head: its guide opens over the page's Orchestrators.
    /** @type {any} */ (btn(head, "How to use them")).dispatch("click");
    assert.deepEqual([btn(head, "How to use them")?.attrs["aria-expanded"], one(p.body, "lib-ag").kids[0]?.attrs.class], ["true", "lib-panel lib-guide"]);
    assert.deepEqual(p.writes(), [], "nothing is written to Filament");
  });

  // (fails before: yes — phase 7: the leads folded after six; team_v2_plan §10 O5: a lead was made by New agent alone;
  // OA1: an agent in charge of a team stood apart, after those asked for a view)
  test("every agent shown; the Agents' New agent… opens the editor; a card opened stays in sight", async () => {
    const p = await open();
    const agents = () => p.part("Worker agents");
    assert.deepEqual(tagsIn(agents()).slice(0, 2), ["product", "enduser"], "none of yours: those that ship");
    /** @type {any} */ (btn(agents(), "New agent…")).dispatch("click");
    const ed = p.editor();
    assert.equal(textOf(one(ed, "zc-dialog-title")), "New agent");
    /** @type {any} */ (btn(ed, "Cancel")).dispatch("click");
    assert.ok(/** @type {any} */ (btn(agents(), "New agent…")).focused, "Cancel gives the keys back to it");
    assert.deepEqual(p.writes(), []);
    // (fails before: yes — the owner's of 11-09: a dashed tile among the cards) None of them yours: New agent… ends
    // them, a line under the grid; one of yours, and the head's New agent… takes the keys back from a new agent's editor.
    assert.equal(textOf(one(agents(), "lib-new-row")), "New agent…|None of these is yours yet: make one, or Edit one that ships.");
    assert.equal(buttonsOf(one(agents(), "lib-grid")).filter((b) => textOf(b) === "New agent…").length, 0, "not a tile among the cards");
    const r = await open({ saved: [SECURITY], start: "new" });
    assert.equal(one(r.part("Worker agents"), "lib-new-row"), undefined);
    /** @type {any} */ (btn(r.editor(), "Cancel")).dispatch("click");
    assert.ok(/** @type {any} */ (btn(one(r.body, "lib-ag-bar"), "New agent…")).focused);
    // A card opened stays in sight, however far down a new card of yours pushes it.
    const q = await open({ saved: [SECURITY] });
    openCard(q.body, "reviewer");
    /** @type {any} */ (btn(openCard(q.body, "product"), "Make a copy")).dispatch("click");
    const copy = q.editor();
    type(field(copy, "Tag"), "pm-two");
    type(field(copy, "How it thinks"), "Another view.");
    /** @type {any} */ (btn(copy, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(tagsIn(q.part("Worker agents")).slice(0, 3), ["pm-two", "security", "product"], "a copy of Product is yours: first among yours");
    assert.ok(one(cardOf(q.body, "reviewer"), "lib-card-detail"), "the card opened is still open");
  });

  // (fails before: yes — there was no Agents page; phase 7: the face opens the card; U13: what asking it or a job does;
  // OA1: one way to ask any agent, at its level)
  test("a card's face opens it to its whole: how it thinks, what it may do, its model, what it sees, what asking it does, who uses it; Make a copy and Delete are there", async () => {
    const p = await open({ saved: [{ ...SECURITY, model: "grok-4.6", sees: { view: "folded", running: false, changes: "uncommitted" } }, { from: "product", tag: "pm2" }] });
    assert.equal(one(cardOf(p.body, "product"), "tset-detail"), undefined, "closed at first");
    assert.equal(faceOf(p.body, "product").attrs["aria-expanded"], "false");
    assert.equal(btn(cardOf(p.body, "product"), "Make a copy"), undefined, "Make a copy is in its whole");
    faceOf(p.body, "product").dispatch("click");
    const pm = cardOf(p.body, "product");
    assert.equal(faceOf(p.body, "product").attrs["aria-expanded"], "true");
    assert.ok(pm.classList.contains("is-open"), "it spans its row");
    const facts = every(one(pm, "tset-detail"), "aset-fact").map((f) => textOf(f));
    assert.ok(facts[0].startsWith("Thinks|You think as the product's owner and its designer."), facts[0]);
    assert.equal(facts[1], "May do|Edits in its own copy, you apply| — one ask may lower it, never raise it");
    assert.equal(facts[2], `Model|${NO_MODEL}`);
    // (fails before: yes — the owner's words of 10-19: a lead that saw the session gave the main agent's view back)
    assert.equal(facts[3], "Sees|Your question alone");
    assert.equal(facts[4], `Asked|${ASKED_EDIT}`);
    assert.equal(facts.length, 5, "no start launches it");
    assert.deepEqual(buttonsOf(one(pm, "lib-card-more")).map(textOf), ["Make a copy"], "a shipped card has no Delete");
    // (fails before: yes — step 4) Reviewer's whole: what it may do, that it sees its question alone, what asking it
    // does and who uses it — three starts.
    assert.deepEqual(factsOf(p.body, "reviewer"), [
      `Thinks|${SHIPPED_CARDS.reviewer.thinks}`,
      "May do|Read only: it changes nothing| — one ask may lower it, never raise it",
      `Model|${NO_MODEL}| — a different model family from your agent's gives a more independent view`,
      "Sees|Your question alone",
      `Asked|${ASKED_READ}`,
      "Used by|/subagent start=ask · /subagent start=review · /subagent start=catchup",
    ]);
    const builder = factsOf(p.body, "builder");
    assert.deepEqual([builder[0], builder[1], builder.at(-1)], [`Thinks|${SHIPPED_CARDS.builder.thinks}`, "May do|Edits in its own copy, you apply| — one ask may lower it, never raise it", "Used by|/subagent start=job"]);
    // Yours: the model it names, what it sees, and what it was copied from.
    const mine = factsOf(p.body, "security");
    assert.equal(mine[2], "Model|Grok 4.6", "named as the model picker names it");
    assert.equal(mine[3], "Sees|This session folded, and the uncommitted change");
    assert.deepEqual(chipsOf(p.body, "security"), ["Reads only", "Sees the chat folded + a patch", "Grok 4.6"]);
    assert.deepEqual(buttonsOf(one(cardOf(p.body, "security"), "lib-card-more")).map(textOf), ["Make a copy", "Delete"]);
    assert.equal(textOf(one(openCard(p.body, "pm2"), "tset-from")), "A copy of Product");
    // Folding it again.
    faceOf(p.body, "product").dispatch("click");
    assert.equal(one(cardOf(p.body, "product"), "tset-detail"), undefined);
  });

  // (fails before: yes — there was no Agents page)
  test("Make a copy: the copy needs a tag of its own, Save says why it waits, and the copy lands among yours", async () => {
    const p = await open();
    /** @type {any} */ (btn(openCard(p.body, "product"), "Make a copy")).dispatch("click");
    const ed = p.editor();
    assert.equal(textOf(one(ed, "zc-dialog-title")), "A copy of Product");
    assert.equal(textOf(one(ed, "zc-dialog-desc")), "From Product: it needs a tag of its own. Saving starts nothing.", "its line under the title");
    const save = /** @type {any} */ (btn(ed, "Save"));
    assert.ok("disabled" in save.attrs);
    assert.equal(textOf(one(ed, "tset-why")), "A copy of Product needs a tag of its own: what you will type after @");
    assert.equal(field(ed, "Name").value, "Product", "the copy starts as the card it copies");
    assert.ok(field(ed, "Tag").focused, "the editor opens on the one thing a copy must have");
    type(field(ed, "Tag"), "product");
    assert.equal(textOf(one(ed, "tset-why")), "@product is taken by Product");
    type(field(ed, "Tag"), "9lives");
    assert.equal(textOf(one(ed, "tset-why")), "A tag is 2 to 24 letters, digits and dashes, and starts with a letter");
    type(field(ed, "Tag"), "@Strict-PM");
    assert.equal(textOf(one(ed, "tset-why")), "", "a tag is taken with or without its @, in any case");
    assert.ok(!("disabled" in save.attrs));
    type(field(ed, "How it thinks"), "You say no unless the case is made.");
    save.dispatch("click");
    await settle();
    const [method, path, sent] = p.writes()[0];
    assert.equal(`${method} ${path}`, "POST /agents");
    assert.deepEqual(sent, {
      from: "product", tag: "strict-pm", name: "Product", goodFor: "Is it worth building, its smallest version, and where it lives on the page", thinks: "You say no unless the case is made.",
      may: "edit", models: [], sees: { view: "none", running: false, changes: null }, mayRun: [], toolsOff: [],
    });
    assert.equal(p.editor(), undefined, "back on the page");
    const made = cardOf(p.body, "strict-pm");
    assert.equal(tagsIn(p.part("Worker agents"))[0], "strict-pm", "yours lead the agents");
    assert.deepEqual(buttonsOf(one(made, "lib-card-bar")).map(textOf), ["Edit"]);
    assert.ok(/** @type {any} */ (btn(made, "Edit")).focused, "focus lands on the agent the save made");
    assert.deepEqual(p.toasts.at(-1), ["Product is saved: start a message with @strict-pm to ask it, or tick “Your agent may use it” for your agent to use it", undefined]);
    assert.equal(p.changed(), 1);
  });

  // (fails before: yes — there was no Agents page)
  test("New agent: a tag, a name, what it is good for and how it thinks; its model and what it sees are the editor's to set", async () => {
    const p = await open({ start: "new" });
    const ed = p.editor();
    assert.equal(textOf(one(ed, "zc-dialog-title")), "New agent", "`start: new` opens on a new agent's editor");
    assert.equal(textOf(one(ed, "tset-why")), "An agent needs a tag: what you type after @");
    type(field(ed, "Tag"), "security");
    assert.equal(textOf(one(ed, "tset-why")), "An agent needs a name and what it is good for");
    type(field(ed, "Name"), "Security");
    type(field(ed, "Good for"), "What an attacker would try first");
    // (fails before: yes — U13-D1: a lead needed its paragraph before it could be saved)
    assert.equal(textOf(one(ed, "tset-why")), "", "no paragraph is asked for: with none, Filament's own words frame its view");
    type(field(ed, "How it thinks"), "x".repeat(CARD_LIMITS.thinks + 1));
    assert.ok(one(ed, "tset-count").classList.contains("is-over"), "the count says the paragraph is too long");
    type(field(ed, "How it thinks"), "You read a change as someone who wants to break it.");
    assert.equal(textOf(one(ed, "tset-count")), `51 / ${CARD_LIMITS.thinks.toLocaleString("en-US")}`);
    // The model: the chip's pick; what it sees: the view, the running turn, a change.
    const chip = p.chipIn(p.editor());
    assert.deepEqual(chip.models, [{ id: "glm-5.3" }, { id: "grok-4.6" }]);
    chip.o.onChange("grok-4.6");
    const view = field(ed, "What it sees of the session");
    assert.deepEqual(view.kids.map((/** @type {any} */ k) => k.attrs.value), ["none", "folded", "window"], "every view a card may hold, the live copy apart");
    assert.equal(view.value, "none", "a new advisor starts apart, as the shipped ones do");
    // (fails before: yes — there was no context window) The window holds the running turn: its box asks nothing.
    view.value = "window";
    view.dispatch("change");
    const running = field(ed, "And the turn running now");
    assert.deepEqual([running.checked, running.disabled, running.title], [false, true, "The context window has the turn running now in it"]);
    view.value = "folded";
    view.dispatch("change");
    assert.deepEqual([running.checked, running.disabled], [false, false], "a new agent sees no running turn until you say so");
    const change = field(ed, "And a change, as a patch");
    change.value = "uncommitted";
    change.dispatch("change");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[0], ["POST", "/agents", {
      tag: "security", name: "Security", goodFor: "What an attacker would try first", thinks: "You read a change as someone who wants to break it.",
      may: "read", models: ["grok-4.6"], sees: { view: "folded", running: false, changes: "uncommitted" }, mayRun: [], toolsOff: [],
    }]);
    assert.deepEqual(p.store.find("security")?.sees, { view: "folded", running: false, changes: "uncommitted" });
    // (fails before: yes — the owner's 10-19 list: a card named one model) A second model is its fallback; taken
    // out, none is left: the chat's list.
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    const again = p.editor();
    assert.deepEqual(every(again, "tset-model-row").map((r) => textOf(one(r, "tset-model-n"))), ["first", "then"], "its model first, then a row to add one");
    p.chipIn(again).o.onChange("glm-5.3");
    assert.deepEqual(every(again, "tset-model-row").map((r) => r.attrs["data-model"] || "add"), ["grok-4.6", "glm-5.3", "add"]);
    /** @type {any} */ (btn(again, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[1], ["PUT", "/agents/security", { models: ["grok-4.6", "glm-5.3"] }]);
    assert.ok(textOf(faceOf(p.body, "security")).endsWith(`${prettyModel("grok-4.6")}, then 1 more`), textOf(faceOf(p.body, "security")));
    assert.ok(factsOf(p.body, "security").some((f) => f.startsWith(`Model|${prettyModel("grok-4.6")}, then ${prettyModel("glm-5.3")}| — the next takes over`)), factsOf(p.body, "security").join("\n"));
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    const third = p.editor();
    /** @type {any} */ (buttonsOf(third).find((b) => b.attrs["aria-label"] === `Take ${prettyModel("grok-4.6")} out`)).dispatch("click");
    /** @type {any} */ (buttonsOf(third).find((b) => b.attrs["aria-label"] === `Take ${prettyModel("glm-5.3")} out`)).dispatch("click");
    /** @type {any} */ (btn(third, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[2], ["PUT", "/agents/security", { models: [] }]);
  });

  // (fails before: yes — the owner's word of 11-05: a card's rows named its models alone, and an edit or a copy that sent
  // its models without their efforts left none)
  test("a card's models each say how hard it thinks on them; a model added keeps the others' efforts, and Make a copy keeps them", async () => {
    const p = await open({ saved: [{ ...SECURITY, models: ["grok-4.6", "glm-5.3"], efforts: { "grok-4.6": "high" } }] });
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    const ed = p.editor();
    assert.deepEqual(every(ed, "ec").map((c) => [c.attrs["aria-label"], c.querySelector(".ec-words").textContent]), [
      [`How hard it thinks on ${prettyModel("grok-4.6")}`, "High"],
      [`How hard it thinks on ${prettyModel("glm-5.3")}`, "The main agent's"],
    ]);
    p.chipIn(ed).o.onChange("kimi-k2");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes().at(-1), ["PUT", "/agents/security", { models: ["grok-4.6", "glm-5.3", "kimi-k2"], efforts: { "grok-4.6": "high" } }]);
    assert.deepEqual(p.store.find("security")?.efforts, { "grok-4.6": "high" });
    /** @type {any} */ (btn(openCard(p.body, "security"), "Make a copy")).dispatch("click");
    type(field(p.editor(), "Tag"), "security-two");
    /** @type {any} */ (btn(p.editor(), "Save")).dispatch("click");
    await settle();
    const [method, path, sent] = p.writes().at(-1) || [];
    assert.deepEqual([method, path, sent.from, sent.efforts], ["POST", "/agents", "security", { "grok-4.6": "high" }]);
    assert.deepEqual(p.store.find("security-two")?.efforts, { "grok-4.6": "high" });
  });

  // (fails before: yes — there was no Agents page)
  test("Edit: the tag stays, only what changed is sent, and Cancel and Escape leave the agent as it was", async () => {
    const p = await open({ saved: [SECURITY] });
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    let ed = p.editor();
    assert.equal(textOf(one(ed, "zc-dialog-title")), "Edit Security");
    assert.equal(field(ed, "Tag"), undefined, "an agent's tag does not change: answers already in your chats name it");
    assert.ok(textOf(ed).includes("@security"));
    assert.equal(textOf(one(ed, "tset-why")), "Nothing has changed yet");
    assert.ok(field(ed, "Name").focused);
    type(field(ed, "Good for"), "Where a change could be abused");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes(), [["PUT", "/agents/security", { goodFor: "Where a change could be abused" }]]);
    assert.ok(textOf(cardOf(p.body, "security")).includes("Where a change could be abused"));
    assert.ok(/** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).focused, "focus is back on what opened the editor");
    // Cancel, and Escape in a field, write nothing. Cancel asks nothing; Escape with a change asks before it throws the
    // change away (fails before: yes — the owner's 10-21: the editor was no sheet, and Escape asked nothing).
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    ed = p.editor();
    type(field(ed, "Name"), "Sec");
    /** @type {any} */ (btn(ed, "Cancel")).dispatch("click");
    assert.deepEqual([p.editor(), p.sheets.length], [undefined, 0], "Cancel closes it at once");
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    ed = p.editor();
    type(field(ed, "Name"), "Sec");
    field(ed, "Name").dispatch("keydown", { key: "Escape" });
    await settle();
    assert.deepEqual(p.sheets.at(-1), { title: "Discard the changes?", description: "What you changed here is not saved.", confirmLabel: "Discard", destructive: true });
    assert.equal(p.editor(), undefined, "discarded on the person's word");
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    p.dismiss();
    assert.deepEqual([p.editor(), p.sheets.length], [undefined, 1], "nothing changed: Esc closes it without asking");
    assert.equal(p.writes().length, 1);
    assert.equal(p.store.find("security")?.name, "Security");
    // Ctrl+Enter saves from a field.
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    ed = p.editor();
    type(field(ed, "Name"), "Sec");
    field(ed, "Name").dispatch("keydown", { key: "Enter", ctrlKey: true });
    await settle();
    assert.deepEqual(p.writes()[1], ["PUT", "/agents/security", { name: "Sec" }]);
  });

  // (fails before: yes — there was no Agents page)
  test("a refusal is said in the server's words at the editor's foot, and Save can be pressed again", async () => {
    let refuse = true;
    const p = await open({ saved: [SECURITY], refuse: (method) => (refuse && method === "PUT" ? { status: 400, error: "An agent's name is at most 40 characters." } : null) });
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    const ed = p.editor();
    type(field(ed, "Name"), "Security review");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.equal(textOf(one(ed, "tset-error")), "An agent's name is at most 40 characters.");
    assert.ok(p.editor(), "the editor stays, with what was typed");
    assert.equal(field(ed, "Name").value, "Security review");
    assert.ok(!("disabled" in /** @type {any} */ (btn(ed, "Save")).attrs));
    assert.equal(p.changed(), 0);
    refuse = false;
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.equal(p.store.find("security")?.name, "Security review");
  });

  // (fails before: yes — there was no Agents page)
  test("Delete asks first on the sheet, from the card's whole: a no changes nothing, a yes removes the agent and says its answers stay", async () => {
    const no = await open({ saved: [SECURITY], confirm: false });
    /** @type {any} */ (btn(openCard(no.body, "security"), "Delete")).dispatch("click");
    await settle();
    assert.equal(no.sheets[0].title, "Delete Security (@security)?");
    // (fails before: yes — the Custom tab of 12-11: a chat that runs as a worker card only reads once it is gone, unsaid)
    assert.equal(no.sheets[0].description, "Answers it already gave stay in their chats under its name; a chat that runs as it (Custom) only reads from its next turn, until it picks another. This cannot be undone.");
    // (fails before: yes — the review of p8: it said chats fall back to their backing model; a chat whose orchestrator is
    // gone only reads until it picks another, as the server holds it)
    const lead = await open({ saved: [{ ...SECURITY, tag: "lead", name: "Lead", meta: true }], confirm: false });
    /** @type {any} */ (btn(openCard(lead.body, "lead"), "Delete")).dispatch("click");
    await settle();
    assert.equal(lead.sheets[0].description, "Chats already using it keep their history and only read from their next turn, until each picks another orchestrator, a Custom agent or Standard agent. This cannot be undone.");
    assert.equal(no.sheets[0].destructive, true);
    assert.deepEqual(no.writes(), []);
    assert.ok(cardOf(no.body, "security"));
    const yes = await open({ saved: [SECURITY] });
    /** @type {any} */ (btn(openCard(yes.body, "security"), "Delete")).dispatch("click");
    await settle();
    assert.deepEqual(yes.writes(), [["DELETE", "/agents/security", undefined]]);
    assert.equal(cardOf(yes.body, "security"), undefined);
    assert.deepEqual(yes.toasts.at(-1), ["Security is deleted", undefined]);
    assert.ok(faceOf(yes.body, "product").focused, "focus goes to the card that stood after it");
    assert.equal(yes.changed(), 1);
    // A shipped agent has no Delete to press, and the server would refuse one.
    assert.equal(btn(openCard(yes.body, "product"), "Delete"), undefined);
  });

  /** A card's tick, in its foot. @param {any} n @param {string} tag */
  const tickOf = (n, tag) => all(footOf(n, tag), (x) => x.tag === "input" && x.attrs?.type === "checkbox")[0];
  /** Tick or untick it as a person does. @param {any} n @param {string} tag @param {boolean} on */
  const tick = async (n, tag, on) => {
    const t = tickOf(n, tag);
    t.checked = on;
    t.dispatch("change");
    await settle();
  };

  // (fails before: yes — HarnessV4_Tasks E15 step 3, AG-44: a card had no tick; U13-D9: it was in the card's whole, as
  // "The main agent may ask it" on a lead and "may call it" on a worker)
  test("each card's foot carries one tick, “Your agent may use it”: a tick writes the list whole, says what it means, and keeps the keys", async () => {
    const p = await open({ saved: [SECURITY], ask: ["product"] });
    assert.deepEqual(["product", "enduser", "security"].map((t) => [tickOf(p.body, t).checked, tickOf(p.body, t).attrs["aria-label"]]), [[true, "Your agent may use Product"], [false, "Your agent may use End user"], [false, "Your agent may use Security"]]);
    assert.equal(tickOf(p.body, "builder"), undefined, "Builder is your agent's in every chat: no tick");
    assert.equal(textOf(one(footOf(p.body, "product"), "lib-tick")), "Your agent may use it", "the same words on every card");
    await tick(p.body, "security", true);
    assert.deepEqual(p.writes(), [["PUT", "/subagents/ask", { tags: ["product", "security"] }]]);
    assert.deepEqual([tickOf(p.body, "security").checked, tickOf(p.body, "security").focused], [true, true], "the list is drawn again, and the keys stay on the tick");
    assert.deepEqual(p.toasts.at(-1), ["Your agent may use Security, in every chat that chose no list of its own", undefined]);
    assert.equal(p.changed(), 1);
    await tick(p.body, "product", false);
    assert.deepEqual(p.writes().at(-1), ["PUT", "/subagents/ask", { tags: ["security"] }]);
    assert.deepEqual(p.toasts.at(-1), ["Your agent no longer uses Product by itself", undefined]);
    assert.deepEqual(["product", "security"].map((t) => tickOf(p.body, t).checked), [false, true]);
  });

  // (fails before: yes — step 3)
  test("a refused tick is said in the server's words and the tick goes back; a tag whose agent is gone is never written; a deleted agent leaves the list", async () => {
    const no = await open({ ask: ["product"], refuse: (method, path) => (method === "PUT" && path === "/subagents/ask" ? { status: 400, error: "the config could not be saved" } : null) });
    await tick(no.body, "enduser", true);
    assert.deepEqual(no.toasts.at(-1), ["the config could not be saved", "err"]);
    assert.deepEqual([tickOf(no.body, "enduser").checked, tickOf(no.body, "product").checked, no.changed()], [false, true, 0], "the page shows the list as it is");
    // A list that names an agent nobody holds any more: a tick writes the list without it.
    const stale = await open({ ask: ["product", "ghost"] });
    await tick(stale.body, "enduser", true);
    assert.deepEqual(stale.writes(), [["PUT", "/subagents/ask", { tags: ["product", "enduser"] }]]);
    // A deleted agent: the answer carries the list after it.
    const del = await open({ saved: [SECURITY], ask: ["security", "product"] });
    /** @type {any} */ (btn(openCard(del.body, "security"), "Delete")).dispatch("click");
    await settle();
    await tick(del.body, "enduser", true);
    assert.deepEqual(del.writes().at(-1), ["PUT", "/subagents/ask", { tags: ["product", "enduser"] }]);
  });

  /** The editor's three levels of "May do". @param {any} ed */
  const levelsOf = (ed) => all(ed, (x) => x.tag === "input" && x.attrs?.type === "radio");

  // (fails before: yes — step 4: an agent was a lead; U13-D1: Kind had two choices, a lead only read and needed its
  // paragraph; OA1: Listed under, Advisors or Doers, and an advisor asked for its view read only)
  test("New agent: no kind and no list to choose; May do has three levels, the only limit, whoever asks it; its words may be left out, and it sees what it is asked until you choose", async () => {
    const p = await open({ start: "new" });
    const ed = p.editor();
    assert.equal(all(ed, (x) => x.tag === "button" && x.attrs?.role === "radio").length, 0, "no Kind");
    assert.deepEqual([one(ed, "aset-place-line"), btn(ed, "move to Doers"), btn(ed, "move to Advisors")], [undefined, undefined, undefined], "no list to choose");
    const levels = one(ed, "aset-levels");
    assert.ok(!("hidden" in levels.attrs));
    assert.deepEqual(every(levels, "aset-check").map(textOf), ["Read only: it changes nothing", "Runs in its own copy, nothing kept", "Edits in its own copy, you apply"]);
    assert.deepEqual(levelsOf(ed).map((r) => [r.attrs.value, r.checked]), [["read", true], ["copy", false], ["edit", false]]);
    assert.ok(every(ed, "ed-part-foot").some((x) => textOf(x) === "Whoever asks it. One ask may lower it, never raise it."));
    type(field(ed, "Tag"), "translator");
    type(field(ed, "Name"), "Translator");
    type(field(ed, "Good for"), "Puts strings into German");
    assert.equal(textOf(one(ed, "tset-why")), "", "no paragraph is asked for");
    const holds = every(ed, "tset-hint").find((x) => textOf(x) === COPY_HOLDS);
    assert.match(textOf(one(ed, "aset-access")), /Git history and diffs/);
    assert.match(textOf(one(ed, "aset-access")), /assigned task check in a separate copy/);
    assert.match(textOf(one(ed, "aset-access")), /Shared dependency folders can change/);
    assert.match(textOf(holds), /Writes to shared node_modules and virtual environments affect your project/);
    assert.match(textOf(holds), /ignored files, links and known secrets/);
    assert.ok("hidden" in holds.attrs, "what a copy holds is said once a level runs in one");
    assert.deepEqual([field(ed, "What it sees of the session").value, field(ed, "And the turn running now").checked], ["none", false], "untouched, it sees what it is asked (the owner's words of 10-19)");
    const copy = levelsOf(ed)[1];
    copy.checked = true;
    copy.dispatch("change");
    assert.deepEqual(levelsOf(ed).map((r) => r.checked), [false, true, false]);
    assert.ok(!("hidden" in holds.attrs));
    assert.match(textOf(one(ed, "aset-access")), /tests and builds/);
    assert.match(textOf(holds), /Without a Git commit/);
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[0], ["POST", "/agents", {
      tag: "translator", name: "Translator", goodFor: "Puts strings into German", thinks: "",
      may: "copy", models: [], sees: { view: "none", running: false, changes: null }, mayRun: [], toolsOff: [],
    }], "no kind is sent");
    assert.deepEqual(p.toasts.at(-1), ["Translator is saved: start a message with @translator to ask it, or tick “Your agent may use it” for your agent to use it", undefined]);
    assert.deepEqual(chipsOf(p.body, "translator"), ["Runs in its own copy", "Sees what it is asked"]);
    assert.equal(tagsIn(p.part("Worker agents"))[0], "translator", "yours lead the agents");
    await tick(p.body, "translator", true);
    assert.deepEqual(p.toasts.at(-1), ["Your agent may use Translator, in every chat that chose no list of its own", undefined]);
    const facts = factsOf(p.body, "translator");
    assert.deepEqual([facts[0], facts[1], facts[4], facts.length], ["Thinks|No words of its own: it works as the main agent would, on the one task it is given", "May do|Runs in its own copy, nothing kept| — one ask may lower it, never raise it", `Asked|${ASKED("or does the work in its own copy of the project, and nothing it changes there is kept")}`, 5], "nobody uses it yet");
    // Edited, it opens on its level; nothing changed, nothing is sent.
    /** @type {any} */ (btn(cardOf(p.body, "translator"), "Edit")).dispatch("click");
    const again = p.editor();
    assert.deepEqual(levelsOf(again).map((r) => r.checked), [false, true, false], "the editor opens on the card as it is");
    assert.equal(textOf(one(again, "tset-why")), "Nothing has changed yet");
    assert.equal("kind" in /** @type {any} */ (p.store.find("translator")), false);
  });

  // (fails before: yes — HarnessV4_Tasks decision 21, AG-267: what a card runs without asking could be set nowhere)
  test("Runs without asking: an agent in its own copy lists its commands, one a line; one that only reads has none, and the whole card says them", async () => {
    const p = await open({ start: "new" });
    const ed = p.editor();
    const box = one(ed, "aset-runs-box");
    assert.ok("hidden" in box.attrs, "one that only reads runs nothing of its own");
    type(field(ed, "Tag"), "runner");
    type(field(ed, "Name"), "Checker");
    type(field(ed, "Good for"), "Runs the tests");
    const edits = levelsOf(ed)[2];
    edits.checked = true;
    edits.dispatch("change");
    assert.ok(!("hidden" in box.attrs), "one that works in its own copy may");
    assert.equal(textOf(box), `Runs without asking|${RUNS_HINT}`);
    type(field(ed, "Runs without asking"), "  npm test \n\nnode --test test/money.test.js\nnpm test");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[0][2].mayRun, ["npm test", "node --test test/money.test.js"], "trimmed, blank lines dropped, each once");
    const facts = () => factsOf(p.body, "runner");
    assert.equal(facts()[2], "Runs without asking|npm test|node --test test/money.test.js| — in its own copy only", "after what it may do");
    // An edit sends the list only when it changed; lowered to read only, the list goes with the level.
    /** @type {any} */ (btn(cardOf(p.body, "runner"), "Edit")).dispatch("click");
    let again = p.editor();
    assert.equal(field(again, "Runs without asking").value, "npm test\nnode --test test/money.test.js", "the editor opens on the card as it is");
    type(field(again, "Name"), "Checker two");
    /** @type {any} */ (btn(again, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes().at(-1), ["PUT", "/agents/runner", { name: "Checker two" }]);
    /** @type {any} */ (btn(cardOf(p.body, "runner"), "Edit")).dispatch("click");
    again = p.editor();
    type(field(again, "Runs without asking"), "npm test");
    /** @type {any} */ (btn(again, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes().at(-1), ["PUT", "/agents/runner", { mayRun: ["npm test"] }]);
    /** @type {any} */ (btn(cardOf(p.body, "runner"), "Edit")).dispatch("click");
    again = p.editor();
    const reads = levelsOf(again)[0];
    reads.checked = true;
    reads.dispatch("change");
    assert.ok("hidden" in one(again, "aset-runs-box").attrs);
    /** @type {any} */ (btn(again, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes().at(-1), ["PUT", "/agents/runner", { may: "read", mayRun: [] }]);
    assert.equal(facts().some((f) => f.startsWith("Runs without asking|")), false, "one that only reads says no commands");
  });

  // (fails before: yes — AG-267) A refusal of a command comes back in the server's words, and what was typed stays.
  test("a command the server refuses is said at the editor's foot, and the box keeps what was typed", async () => {
    const WHY = "`npm install left-pad` installs packages, and a worker's worktree uses your folder's installed ones: leave it out — what the task needs installed, the developer installs.";
    const p = await open({ saved: [{ tag: "runner", name: "Checker", goodFor: "Runs the tests", may: "edit" }], refuse: (method, _path, body) => (method === "PUT" && body?.mayRun?.some((/** @type {string} */ c) => c.includes("install")) ? { status: 400, error: WHY } : null) });
    /** @type {any} */ (btn(cardOf(p.body, "runner"), "Edit")).dispatch("click");
    const ed = p.editor();
    type(field(ed, "Runs without asking"), "npm test\nnpm install left-pad");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.equal(textOf(one(ed, "tset-error")), WHY);
    assert.equal(field(ed, "Runs without asking").value, "npm test\nnpm install left-pad");
    assert.deepEqual(p.store.find("runner")?.mayRun, []);
  });

  // (fails before: yes — step 4, AG-80: nothing on the page said that Builder and Reviewer are the main agent's in every
  // session, or that your copy of one takes its place)
  test("Builder and Reviewer carry no tick: your agent can always use them; a copy of Reviewer says whose place it takes where it is ticked", async () => {
    const p = await open({ ask: ["product"] });
    for (const tag of ["builder", "reviewer"]) {
      assert.equal(tickOf(p.body, tag), undefined, tag);
      assert.equal(textOf(one(footOf(p.body, tag), "lib-always")), "Your agent can always use it", tag);
    }
    assert.deepEqual(["enduser"].map((t) => [tickOf(p.body, t).checked, tickOf(p.body, t).attrs["aria-label"]]), [[false, "Your agent may use End user"]]);
    await tick(p.body, "enduser", true);
    assert.deepEqual(p.writes(), [["PUT", "/subagents/ask", { tags: ["product", "enduser"] }]], "advisors and doers are one list");
    /** @type {any} */ (btn(openCard(p.body, "reviewer"), "Make a copy")).dispatch("click");
    const ed = p.editor();
    assert.deepEqual([levelsOf(ed).map((r) => r.checked), field(ed, "What it sees of the session").value], [[true, false, false], "none"], "the copy starts as the card it copies");
    type(field(ed, "Tag"), "reviewer-fast");
    type(field(ed, "Name"), "Reviewer, fast");
    p.chipIn(p.editor()).o.onChange("glm-5.3");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes().at(-1), ["POST", "/agents", {
      from: "reviewer", tag: "reviewer-fast", name: "Reviewer, fast", goodFor: SHIPPED_CARDS.reviewer.goodFor, thinks: SHIPPED_CARDS.reviewer.thinks,
      may: "read", models: ["glm-5.3"], sees: { view: "none", running: false, changes: null }, mayRun: [], toolsOff: [],
    }]);
    assert.equal(textOf(one(openCard(p.body, "reviewer-fast"), "aset-place")), "A copy of Reviewer: where your agent may use it, it takes Reviewer's place");
    await tick(p.body, "reviewer-fast", true);
    assert.deepEqual(p.toasts.at(-1), ["Your agent may use Reviewer, fast, in every chat that chose no list of its own: there it takes Reviewer's place", undefined]);
    assert.equal(one(cardOf(p.body, "reviewer-fast"), "tset-from"), undefined, "said once, in its whole");
  });

  // (fails before: yes — step 4, cases 19 and 20: a model that cannot run an agent was found out at the launch alone)
  test("a model is checked as it is picked: why an agent cannot run on it stands under it before Save, the save is taken, and the card says it", async () => {
    const WHY = 'no route matches model "nowhere-9". Add one on the Routes page.';
    const p = await open({ saved: [SECURITY], problems: { "nowhere-9": WHY } });
    assert.equal(one(cardOf(p.body, "security"), "aset-problem"), undefined);
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    const ed = p.editor();
    const chip = p.chipIn(p.editor());
    chip.o.onChange("grok-4.6");
    await settle();
    assert.equal(textOf(one(ed, "aset-problem")), "", "a model that runs says nothing");
    chip.o.onChange("nowhere-9");
    await settle();
    assert.deepEqual(p.calls.at(-1), ["GET", "/subagents/model-problem?model=nowhere-9", undefined]);
    assert.equal(textOf(one(ed, "aset-problem")), `An agent cannot run on “${prettyModel("nowhere-9")}” now: ${WHY}| — it can still be saved; its card says this until the model can run one.`);
    assert.ok(!("disabled" in /** @type {any} */ (btn(ed, "Save")).attrs), "it may run tomorrow: the save is not refused");
    /** @type {any} */ (buttonsOf(ed).find((b) => b.attrs["aria-label"] === `Take ${prettyModel("nowhere-9")} out`)).dispatch("click");
    assert.equal(one(ed, "aset-problem"), undefined, "the session's model is checked where it is set");
    p.chipIn(ed).o.onChange("nowhere-9");
    await settle();
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.equal(textOf(one(cardOf(p.body, "security"), "aset-problem")), `Security cannot run on “${prettyModel("nowhere-9")}” now: ${WHY}`, "on the card, without opening it");
    // Opened again on such a card, the editor says it at once; a model of the list that runs is its fallback: the
    // card says the one it runs on meanwhile, and no longer that it cannot run.
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    await settle();
    assert.ok(textOf(one(p.editor(), "aset-problem")).startsWith("An agent cannot run on"));
    p.chipIn(p.editor()).o.onChange("grok-4.6");
    await settle();
    assert.ok(textOf(one(p.editor(), "aset-problem")).endsWith("— it can still be saved; the next on the list runs meanwhile."), "the next on the list is said");
    /** @type {any} */ (btn(p.editor(), "Save")).dispatch("click");
    await settle();
    assert.equal(one(cardOf(p.body, "security"), "aset-problem"), undefined);
    assert.equal(textOf(one(cardOf(p.body, "security"), "lib-card-fallback")), `${prettyModel("nowhere-9")} cannot run now (${WHY}): Security runs on ${prettyModel("grok-4.6")} meanwhile`);
    assert.ok(textOf(faceOf(p.body, "security")).endsWith(`${prettyModel("grok-4.6")} for now`));
    // A check that cannot be made says so, and holds nothing up.
    const q = await open({ saved: [SECURITY], refuse: (method, path) => (path.startsWith("/subagents/model-problem") ? { status: 0, error: "Filament is not answering" } : null) });
    /** @type {any} */ (btn(cardOf(q.body, "security"), "Edit")).dispatch("click");
    q.chipIn(q.editor()).o.onChange("grok-4.6");
    await settle();
    assert.equal(textOf(one(q.editor(), "aset-problem")), "Whether an agent can run on “Grok 4.6” could not be checked: Filament is not answering");
    assert.ok(!("disabled" in /** @type {any} */ (btn(q.editor(), "Save")).attrs));
  });

  /** The parts of a shipped agent's editor marked "changed", each by the name its Put back says. @param {any} ed */
  const changedIn = (ed) => every(ed, "ed-mine").filter((s) => !("hidden" in s.attrs)).map((s) => String(buttonsOf(s)[0].attrs["aria-label"]).replace(/^Put back /, ""));
  /** Press a radio or switch as a person does. @param {any} x @param {boolean} on */
  const press = (x, on) => {
    x.checked = on;
    x.dispatch("change");
  };

  // (HarnessV4_ShippedAgents_Plan SA4, fails before: yes — a shipped card's Edit set its models and what it sees alone;
  // the rest was a copy's to change — the owner's 10-23: "i mean everything")
  test("a shipped agent's Edit opens every part of it, its tag fixed: what you change is marked, with Put back; its card says “changed by you”, and Put back as it ships, asked first, gives it back whole", async () => {
    const p = await open();
    /** @type {any} */ (btn(cardOf(p.body, "reviewer"), "Edit")).dispatch("click");
    let ed = p.editor();
    assert.equal(textOf(one(ed, "zc-dialog-title")), "Edit Reviewer");
    assert.equal(textOf(one(ed, "zc-dialog-desc")), "@reviewer ships with Filament: every part of it is yours to change, and Put back gives Filament's again");
    assert.equal(field(ed, "Tag"), undefined, "its tag stays: chats, teams and flows name it");
    assert.deepEqual([field(ed, "Name").value, field(ed, "Good for").value, field(ed, "How it thinks").value], ["Reviewer", SHIPPED_CARDS.reviewer.goodFor, SHIPPED_CARDS.reviewer.thinks]);
    assert.ok(field(ed, "Name").focused);
    assert.deepEqual([changedIn(ed), textOf(one(ed, "tset-why"))], [[], "Nothing has changed yet"], "as it ships, nothing is marked");
    assert.ok("disabled" in /** @type {any} */ (btn(ed, "Put back all")).attrs, "nothing to put back");
    // The stock Reviewer has instructions for a verification copy. Editing the project still needs a review of its words.
    press(levelsOf(ed)[2], true);
    assert.equal(textOf(one(ed, "aset-raised")), "How it thinks was written for an agent that changes nothing: change its words too?");
    press(levelsOf(ed)[1], true);
    assert.deepEqual(changedIn(ed), ["May do"]);
    assert.ok("hidden" in one(ed, "aset-raised").attrs);
    assert.match(textOf(one(ed, "aset-access")), /tests and builds/);
    type(field(ed, "How it thinks"), `${SHIPPED_CARDS.reviewer.thinks} Run it before you judge it.`);
    assert.ok("hidden" in one(ed, "aset-raised").attrs, "its words changed too: asked no more");
    assert.deepEqual(changedIn(ed), ["How it thinks", "May do"]);
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[0], ["PUT", "/agents/reviewer", { thinks: `${SHIPPED_CARDS.reviewer.thinks} Run it before you judge it.`, may: "copy" }]);
    assert.deepEqual(p.toasts.at(-1), ["Reviewer is saved", undefined]);
    assert.ok(/** @type {any} */ (btn(cardOf(p.body, "reviewer"), "Edit")).focused, "the keys are back on Edit");
    const mark = one(faceOf(p.body, "reviewer"), "lib-mark");
    assert.deepEqual([textOf(mark), mark.attrs.title], ["changed by you", "It ships with Filament; you changed how it thinks and what it may do"]);
    assert.equal(chipsOf(p.body, "reviewer")[0], "Runs in its own copy");
    const facts = factsOf(p.body, "reviewer");
    assert.ok(facts[0].endsWith("| — changed by you"), facts[0]);
    assert.equal(facts[1], "May do|Runs in its own copy, nothing kept| — one ask may lower it, never raise it| — changed by you");
    assert.ok(!facts.some((f) => f.startsWith("Sees|") && f.includes("changed by you")), "what it sees is as it ships");
    assert.deepEqual(buttonsOf(one(cardOf(p.body, "reviewer"), "lib-card-more")).map(textOf), ["Make a copy", "Put back as it ships"], "no Delete: Put back is the way back");
    // (case 9) One part put back in the editor: its mark goes; Save sends it as put back.
    /** @type {any} */ (btn(cardOf(p.body, "reviewer"), "Edit")).dispatch("click");
    ed = p.editor();
    assert.deepEqual(changedIn(ed), ["How it thinks", "May do"]);
    assert.ok(textOf(ed).includes("What you changed of it — how it thinks and what it may do — put back"));
    /** @type {any} */ (buttonsOf(ed).find((b) => b.attrs["aria-label"] === "Put back May do")).dispatch("click");
    assert.deepEqual([levelsOf(ed).map((r) => r.checked), changedIn(ed)], [[true, false, false], ["How it thinks"]]);
    assert.ok(levelsOf(ed)[0].focused, "the keys go to the part put back");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[1], ["PUT", "/agents/reviewer", { may: null }]);
    assert.deepEqual([p.store.find("reviewer")?.may, p.store.find("reviewer")?.set], ["read", ["thinks"]]);
    // (case 10) Put back as it ships, from its whole: asked first, then nothing of it is left yours.
    /** @type {any} */ (btn(openCard(p.body, "reviewer"), "Put back as it ships")).dispatch("click");
    await settle();
    assert.deepEqual(p.sheets.at(-1), { title: "Put back Reviewer as it ships?", description: "What you changed of it goes: how it thinks. This cannot be undone.", confirmLabel: "Put back", destructive: true });
    assert.deepEqual(p.writes()[2], ["PUT", "/agents/reviewer", { reset: true }]);
    assert.deepEqual([p.store.find("reviewer")?.thinks, p.store.find("reviewer")?.set, p.toasts.at(-1)], [SHIPPED_CARDS.reviewer.thinks, [], ["Reviewer is as it ships", undefined]]);
    assert.equal(one(faceOf(p.body, "reviewer"), "lib-mark"), undefined);
    assert.ok(faceOf(p.body, "reviewer").focused, "the keys stay on the card");
    assert.deepEqual(buttonsOf(one(cardOf(p.body, "reviewer"), "lib-card-more")).map(textOf), ["Make a copy"]);
  });

  // (SA2, SA4, fails before: yes — an agent had no tools of its own: what it had was its level's and the chat's)
  test("Its tools: six switches on every agent, each on until switched off; what is off is sent and its card says so; a read-only agent's shell and browser say what its level leaves them", async () => {
    const p = await open({ saved: [SECURITY] });
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    const ed = p.editor();
    const names = ["Shell", "The browser", "Web", "Your connectors", "Visuals and artifacts", "The Space"];
    assert.deepEqual(names.map((n) => field(ed, n)?.checked), [true, true, true, true, true, true]);
    const tools = all(ed, (x) => x.tag === "section" && x.attrs?.["aria-label"] === "Its tools")[0];
    const lines = () => every(tools, "ed-row-sub").map(textOf).slice(0, 2);
    assert.deepEqual(lines(), [TOOL_WORDS.shell.read, TOOL_WORDS.browser.read], "it only reads: its shell runs only the commands that read (SA-D10)");
    assert.equal(textOf(one(tools, "ed-part-foot")), "A switch takes a tool away, never gives one: where a chat switches one off, it is off there too. Writing files is its level's — May do. On a coding agent these reach the tools Filament hands it, and its own shell and web calls it asks before making.");
    press(levelsOf(ed)[2], true);
    assert.deepEqual(lines(), [TOOL_WORDS.shell.line, TOOL_WORDS.browser.line]);
    press(levelsOf(ed)[0], true);
    press(field(ed, "Web"), false);
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[0], ["PUT", "/agents/security", { toolsOff: ["web"] }]);
    assert.deepEqual(chipsOf(p.body, "security"), ["Reads only", "Sees what it is asked", "Web off"]);
    assert.ok(factsOf(p.body, "security").includes("Goes without|Web| — switched off on its card"), factsOf(p.body, "security").join("\n"));
    // Two more off: sent in the server's order, and the chip counts them.
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    const again = p.editor();
    assert.equal(field(again, "Web").checked, false, "the editor opens on the card as it is");
    press(field(again, "The Space"), false);
    press(field(again, "Shell"), false);
    /** @type {any} */ (btn(again, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[1], ["PUT", "/agents/security", { toolsOff: ["shell", "web", "space"] }]);
    assert.equal(chipsOf(p.body, "security").at(-1), "3 tools off");
    assert.deepEqual([toolsOffWords(["shell", "web"]), toolsOffWords([])], ["Shell and Web off", ""]);
    // A shipped agent's tools are set in place too, marked, with Put back.
    /** @type {any} */ (btn(cardOf(p.body, "builder"), "Edit")).dispatch("click");
    const b = p.editor();
    press(field(b, "Your connectors"), false);
    assert.deepEqual(changedIn(b), ["Its tools"]);
    /** @type {any} */ (btn(b, "Save")).dispatch("click");
    await settle();
    assert.deepEqual([p.writes()[2], p.store.find("builder")?.set], [["PUT", "/agents/builder", { toolsOff: ["mcp"] }], ["toolsOff"]]);
  });

  /** The Library's skills the tests attach. */
  const LIBRARY = [
    { name: "release-checks", description: "Checklist before tagging a release" },
    { name: "pr-review", description: "Review a pull request the way the team does" },
  ];
  /** A skill's row in an editor, by its name. @param {any} ed @param {string} name */
  const skillRow = (ed, name) => every(ed, "aset-skill").find((r) => textOf(one(r, "ed-row-label")) === name);
  /** A skill's load buttons in its row: their words, and the one on. @param {any} ed @param {string} name */
  const loadOf = (ed, name) => every(skillRow(ed, name), "set-seg-btn").filter((b) => b.classList.contains("on")).map(textOf)[0];

  // (fails before: yes — the owner's 12-11: "i open the Agents tab and i attach skills to that agent", with "a switch
  // … on each skill asking load on demand vs load full in prompt")
  test("Skills: the Library's, added one by one, each In full until switched On demand, as many as it holds; sent with Save, in the card's order, and said on its card; Take out sends what is left", async () => {
    const p = await open({ saved: [SECURITY], library: LIBRARY });
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    const ed = p.editor();
    const part = all(ed, (x) => x.tag === "section" && x.attrs?.["aria-label"] === "Skills")[0];
    assert.ok(part, "a Skills part in its editor");
    assert.ok(textOf(one(part, "ed-part-foot")).startsWith("Skills from your Library that come with it wherever it runs"));
    const add = field(ed, "Add a skill");
    assert.deepEqual(add.kids.map((/** @type {any} */ o) => textOf(o)), ["Add a skill…", "release-checks — Checklist before tagging a release", "pr-review — Review a pull request the way the team does"]);
    pick(add, "release-checks");
    assert.equal(loadOf(ed, "release-checks"), "In full", "a skill added starts in full");
    assert.ok(every(skillRow(ed, "release-checks"), "set-seg-btn").find((b) => textOf(b) === "In full").focused, "the keys go to how it loads");
    assert.equal(textOf(one(skillRow(ed, "release-checks"), "aset-skill-desc")), "Checklist before tagging a release");
    pick(add, "pr-review");
    every(skillRow(ed, "pr-review"), "set-seg-btn").find((b) => textOf(b) === "On demand").dispatch("click");
    assert.equal(loadOf(ed, "pr-review"), "On demand");
    assert.ok("hidden" in add.attrs, "nothing left to add");
    assert.ok(textOf(part).includes("Every skill in your Library is attached."));
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[0], ["PUT", "/agents/security", { skills: [{ name: "release-checks", load: "full" }, { name: "pr-review", load: "demand" }] }]);
    assert.deepEqual(p.store.find("security")?.skills, [{ name: "release-checks", load: "full" }, { name: "pr-review", load: "demand" }]);
    assert.deepEqual(chipsOf(p.body, "security"), ["Reads only", "Sees what it is asked", "2 skills"]);
    assert.ok(factsOf(p.body, "security").includes("Skills|release-checks in full and pr-review on demand"), factsOf(p.body, "security").join("\n"));
    // Opened again on what it carries: one taken out, the keys go to the row that took its place.
    /** @type {any} */ (btn(cardOf(p.body, "security"), "Edit")).dispatch("click");
    const again = p.editor();
    assert.deepEqual([loadOf(again, "release-checks"), loadOf(again, "pr-review")], ["In full", "On demand"]);
    /** @type {any} */ (buttonsOf(again).find((b) => b.attrs["aria-label"] === "Take release-checks out")).dispatch("click");
    assert.ok(buttonsOf(again).find((b) => b.attrs["aria-label"] === "Take pr-review out").focused);
    /** @type {any} */ (btn(again, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[1], ["PUT", "/agents/security", { skills: [{ name: "pr-review", load: "demand" }] }]);
    assert.equal(chipsOf(p.body, "security").at(-1), "pr-review", "one skill: its name");
    // A new agent sends its skills where it carries some, and none where it carries none.
    /** @type {any} */ (btn(p.body, "New agent…")).dispatch("click");
    const made = p.editor();
    type(field(made, "Tag"), "docs");
    type(field(made, "Name"), "Docs");
    type(field(made, "Good for"), "Writing the docs");
    pick(field(made, "Add a skill"), "pr-review");
    /** @type {any} */ (btn(made, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[2][2].skills, [{ name: "pr-review", load: "full" }]);
  });

  // (fails before: yes — the same: an orchestrator carries skills too, and a skill the Library let go of was nowhere said)
  test("a saved card with a renamed skill still has that skill exactly once", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "filament-card-workflow-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const library = [{ name: "filament-workflows", previous: "filament-flows", description: "Workflows" }];
    const skills = [{ name: "filament-flows", load: "demand" }];
    writeFileSync(join(dir, AGENT_CARDS_FILE), JSON.stringify({ version: 1, agents: { lead: { name: "Lead", goodFor: "Leads the work", thinks: "You plan.", may: "edit", meta: true, skills } } }));
    const p = await open({ dataDir: dir, library });
    assert.doesNotMatch(factsOf(p.body, "lead").join("\n"), /not in your Library/i);
    /** @type {any} */ (btn(cardOf(p.body, "lead"), "Edit")).dispatch("click");
    const ed = p.editor();
    assert.equal(loadOf(ed, "filament-workflows"), "On demand");
    assert.ok("hidden" in field(ed, "Add a skill").attrs);
    type(field(ed, "Name"), "Lead two");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[0], ["PUT", "/agents/lead", { name: "Lead two" }]);
    assert.deepEqual(p.store.find("lead")?.skills, skills);
  });

  test("Skills on an orchestrator, and one the Library no longer holds: kept and said so on its card and in its editor until taken out; a shipped agent's skills are marked and put back", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-agents-skills-"));
    try {
      writeFileSync(join(dir, AGENT_CARDS_FILE), JSON.stringify({ version: 1, agents: { lead: { name: "Lead", goodFor: "Leads the work", thinks: "You plan.", may: "edit", meta: true, skills: [{ name: "gone-skill", load: "full" }, { name: "pr-review", load: "demand" }] } } }));
      const p = await open({ dataDir: dir, library: LIBRARY });
      const chip = every(faceOf(p.body, "lead"), "lib-chip").find((c) => textOf(c) === "2 skills");
      assert.ok(chip && chip.attrs.class.includes("is-warn"), "amber: one of them is gone");
      assert.equal(chip.attrs.title, "It carries gone-skill in full and pr-review on demand · not in your Library now: gone-skill");
      assert.ok(factsOf(p.body, "lead").includes("Skills|gone-skill in full and pr-review on demand| — not in your Library now, so left out: gone-skill"), factsOf(p.body, "lead").join("\n"));
      /** @type {any} */ (btn(cardOf(p.body, "lead"), "Edit")).dispatch("click");
      const ed = p.editor();
      assert.ok(textOf(one(all(ed, (x) => x.tag === "section" && x.attrs?.["aria-label"] === "Skills")[0], "ed-part-foot")).includes("Its workers carry their own cards' skills"));
      assert.ok(skillRow(ed, "gone-skill").attrs.class.includes("is-missing"));
      assert.ok(textOf(skillRow(ed, "gone-skill")).includes("Not in your Library now: left out where it runs, until it is back"));
      // Another change keeps it; taken out, it goes.
      type(field(ed, "Name"), "Lead two");
      /** @type {any} */ (btn(ed, "Save")).dispatch("click");
      await settle();
      assert.deepEqual(p.writes()[0], ["PUT", "/agents/lead", { name: "Lead two" }]);
      assert.deepEqual(p.store.find("lead")?.skills, [{ name: "gone-skill", load: "full" }, { name: "pr-review", load: "demand" }]);
      /** @type {any} */ (btn(cardOf(p.body, "lead"), "Edit")).dispatch("click");
      const again = p.editor();
      /** @type {any} */ (buttonsOf(again).find((b) => b.attrs["aria-label"] === "Take gone-skill out")).dispatch("click");
      /** @type {any} */ (btn(again, "Save")).dispatch("click");
      await settle();
      assert.deepEqual(p.writes()[1], ["PUT", "/agents/lead", { skills: [{ name: "pr-review", load: "demand" }] }]);
      // A shipped agent's skills: set in place, marked, and put back as it ships.
      /** @type {any} */ (btn(cardOf(p.body, "reviewer"), "Edit")).dispatch("click");
      const r = p.editor();
      pick(field(r, "Add a skill"), "release-checks");
      assert.deepEqual(changedIn(r), ["Skills"]);
      /** @type {any} */ (btn(r, "Save")).dispatch("click");
      await settle();
      assert.deepEqual([p.writes()[2], p.store.find("reviewer")?.set], [["PUT", "/agents/reviewer", { skills: [{ name: "release-checks", load: "full" }] }], ["skills"]]);
      assert.ok(textOf(cardOf(p.body, "reviewer")).includes("changed by you"));
      /** @type {any} */ (btn(cardOf(p.body, "reviewer"), "Edit")).dispatch("click");
      const back = p.editor();
      /** @type {any} */ (buttonsOf(back).find((b) => b.attrs["aria-label"] === "Put back Skills")).dispatch("click");
      assert.deepEqual(every(back, "aset-skill"), [], "as it ships: none");
      assert.ok(field(back, "Add a skill").focused, "the keys go to Add a skill");
      /** @type {any} */ (btn(back, "Save")).dispatch("click");
      await settle();
      assert.deepEqual(p.writes()[3], ["PUT", "/agents/reviewer", { skills: null }]);
      assert.deepEqual(p.store.find("reviewer")?.skills, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // (SA-D3, fails before: yes — nothing told you that Filament's words for a part you changed had moved since)
  test("Filament's later words for a part you changed: its card and its editor say so, Show gives Filament's words, Take Filament's puts them back; Put back all asks first", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-agents-page-"));
    try {
      writeFileSync(join(dir, AGENT_CARDS_FILE), JSON.stringify({ version: 1, agents: {}, shipped: { product: { thinks: "Mine.", name: "Boss", was: { thinks: "000000000000" } } } }));
      const p = await open({ dataDir: dir, confirm: false });
      assert.equal(textOf(one(openCard(p.body, "product"), "lib-card-moved")), "Filament's words for how it thinks changed since you changed it: Edit shows Filament's");
      /** @type {any} */ (btn(cardOf(p.body, "product"), "Edit")).dispatch("click");
      const ed = p.editor();
      assert.deepEqual(changedIn(ed), ["Name", "How it thinks"]);
      const shown = every(ed, "ed-moved").filter((l) => !("hidden" in l.attrs));
      assert.equal(shown.length, 1, "only the part whose shipped words moved: its name was kept without a hash");
      const line = shown[0];
      assert.equal(textOf(one(line, "ed-moved-line")), "Filament's words for this changed since you changed it — |Show| · |Take Filament's");
      const was = one(line, "ed-moved-was");
      assert.ok("hidden" in was.attrs);
      /** @type {any} */ (btn(line, "Show")).dispatch("click");
      assert.deepEqual(["hidden" in was.attrs, textOf(was), !!btn(line, "Hide")], [false, SHIPPED_CARDS.product.thinks, true]);
      // Put back all asks first: a no keeps everything, and the editor stays.
      /** @type {any} */ (btn(ed, "Put back all")).dispatch("click");
      await settle();
      assert.deepEqual(p.sheets.at(-1), { title: "Put back Boss as it ships?", description: "What you changed of it goes: its name and how it thinks. This cannot be undone.", confirmLabel: "Put back", destructive: true });
      assert.deepEqual([p.writes(), !!p.editor()], [[], true]);
      /** @type {any} */ (btn(line, "Take Filament's")).dispatch("click");
      assert.equal(field(ed, "How it thinks").value, SHIPPED_CARDS.product.thinks);
      assert.deepEqual([changedIn(ed), "hidden" in line.attrs], [["Name"], true]);
      /** @type {any} */ (btn(ed, "Save")).dispatch("click");
      await settle();
      assert.deepEqual(p.writes()[0], ["PUT", "/agents/product", { thinks: null }]);
      assert.deepEqual([p.store.find("product")?.set, p.store.find("product")?.moved], [["name"], undefined]);
      assert.equal(one(openCard(p.body, "product"), "lib-card-moved"), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // (fails before: yes — there was no Agents page)
  test("a list that cannot be read says so, with Try again", async () => {
    const p = await open({ failRead: true });
    assert.equal(textOf(one(p.body, "set-error")), "The agents could not be read: Filament is not answering");
    p.heal();
    /** @type {any} */ (btn(p.body, "Try again")).dispatch("click");
    await settle();
    assert.ok(cardOf(p.body, "product"));
  });

  // (fails before: yes — Settings had no Agents section; phase 7: it was the page itself; the owner's word of 10-23
  // took its link and Abilities' off Settings' list: the left bar's Library holds them; the owner's word of 10-26 took
  // MCP servers too, Library › Plugins & Connectors now)
  test("Settings lists neither Agents, Skills nor MCP servers — the Library holds them, and the search still finds them; Teams is no entry of its own", () => {
    const ids = SECTIONS.map((s) => s.id);
    assert.equal(ids.includes("saved-agents"), false);
    assert.equal(ids.includes("skills"), false);
    assert.equal(ids.includes("mcp-servers"), false);
    assert.deepEqual(LIBRARY_HITS.map((s) => [s.id, s.group, s.label]), [["saved-agents", "Library", "Agents"], ["skills", "Library", "Skills"], ["mcp-servers", "Library", "Connectors"]]);
    assert.deepEqual(LIBRARY_HITS.map((s) => libraryOf(s.id)?.page), ["agents", "skills", "connectors"], "a result opens the Library there");
    const page = readFileSync("src/ui/harness/settings/page.js", "utf8");
    assert.match(page, /sections: \[\.\.\.SECTIONS, \.\.\.LIBRARY_HITS\],/);
    assert.doesNotMatch(page, /is-library|settings-item-go|drawMoved/);
    assert.equal(SECTIONS[ids.indexOf("agents")].label, "Coding agents");
    // (fails before: yes — step 6: Teams stood beside Agents, a second place for who works on a session)
    assert.equal(ids.includes("teams"), false);
    assert.equal(SECTIONS.some((s) => s.label === "Teams"), false);
  });

  // (fails before: yes — phase 7: a worker was made by New agent and then Kind; U13-D4: by New worker…; OA1: by the
  // Doers' own New agent…)
  test("the Agents' New agent… opens the editor; an agent saved stands first among the agents, with no kind", async () => {
    const p = await open();
    /** @type {any} */ (btn(p.part("Worker agents"), "New agent…")).dispatch("click");
    const ed = p.editor();
    type(field(ed, "Tag"), "linter");
    type(field(ed, "Name"), "Linter");
    type(field(ed, "Good for"), "Runs the linter and says what it found");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.equal("kind" in p.writes()[0][2], false);
    assert.deepEqual(tagsIn(p.part("Worker agents")).slice(0, 3), ["linter", "product", "enduser"]);
  });
});


describe("the shipped agents on the page (the design pass of 10-24, UX6; the plan's p6 and p8)", () => {
  // (fails before: yes — the Library and the menus drew the four teams that build as four teams; the plan's p8: no
  // team ships, and two orchestrators do)
  test("each shipped agent wears its glyph and tone; an orchestrator of yours the crown, an agent of yours the bot", () => {
    assert.deepEqual([cardIcon({ tag: "reviewer" }), cardIcon({ tag: "builder" }), cardTone({ tag: "reviewer" }), cardTone({ tag: "builder" })], ["eye", "hammer", "indigo", "orange"]);
    assert.deepEqual([cardIcon({ tag: "orchestrator" }), cardIcon({ tag: "bughunter" }), cardTone({ tag: "orchestrator" }), cardTone({ tag: "bughunter" })], ["crown", "bug", "purple", "teal"]);
    assert.deepEqual([cardIcon({ tag: "mine", meta: true }), cardTone({ tag: "mine", meta: true }), cardIcon({ tag: "tenx" }), cardTone({ tag: "architect" })], ["crown", "purple", "bot", "blue"], "a gone Lead's tag wears an agent's");
  });

  // (fails before: yes — the left bar said 26: each shipped team's own Lead counted twice, as a card and in its team)
  test("the left bar's count: each agent and each orchestrator once, the cards a team held not at all", () => {
    const shipped = Object.keys(SHIPPED_CARDS).map((tag) => shippedCard(tag));
    assert.equal(agentsCount({ shipped, saved: [] }), 6, "Product, End user, Builder, Reviewer, Orchestrator, Bug Hunter");
    assert.equal(agentsCount({ shipped, saved: [SECURITY] }), 7, "yours too");
    assert.equal(agentsCount(null), null, "the agents unread: no count");
  });

  // (case 6) A shipped card you changed stays where it stood, marked, its Put back in its whole.
  test("a shipped card you changed stands where it stood, its card marked", async () => {
    const p = await open();
    /** @type {any} */ (btn(cardOf(p.body, "reviewer"), "Edit")).dispatch("click");
    type(field(p.editor(), "Name"), "Doubter");
    /** @type {any} */ (btn(p.editor(), "Save")).dispatch("click");
    await settle();
    const agents = p.part("Worker agents");
    assert.deepEqual(tagsIn(agents).slice(0, 4), ["product", "enduser", "builder", "reviewer"]);
    assert.equal(textOf(faceOf(agents, "reviewer")).split("|").slice(0, 3).join("|"), "Doubter|@reviewer|changed by you");
    assert.ok(btn(openCard(p.body, "reviewer"), "Put back as it ships"));
  });
});

describe("a saved agent's words on the page", () => {
  // (fails before: yes — the page had no words for what a card sees)
  test("what a card sees, in a line", () => {
    assert.equal(seesWords({ view: "folded", running: true, changes: null }), "This session folded, and the turn running now");
    assert.equal(seesWords({ view: "none", running: false, changes: null }), "Your question alone");
    assert.equal(seesWords({ view: "none", running: true, changes: "turn" }), "Your question alone, and the turn running now and the last turn's change");
    assert.equal(seesWords({ view: "window", running: true, changes: "uncommitted" }), "The main agent's context window, the turn running now in it, and the uncommitted change");
    assert.equal(seesWords({ view: "folded", running: false, changes: null }), "This session folded");
    assert.equal(seesWords(null), "Your question alone");
    assert.equal(seesWords({ view: "moderate", running: false, changes: null }), "Your question alone", "a view no longer offered reads as none");
  });

  // (fails before: yes — step 4, case 15: a card did not say who uses it)
  test("who uses a card, in a line: the starts that launch it", () => {
    assert.equal(usedByWords({ starts: [{ id: "review" }] }), "/subagent start=review");
    assert.equal(usedByWords({ starts: [{ id: "ask" }, { id: "review" }] }), "/subagent start=ask · /subagent start=review");
    assert.deepEqual([usedByWords({ starts: [] }), usedByWords(null), usedByWords(undefined)], ["", "", ""]);
  });

  // (fails before: yes — a draft was never read for whom it is for)
  test("the tags a draft starts with, and whom it is for", () => {
    assert.deepEqual(leadingTags("@pm should a fifth launch queue or fail?"), { words: ["pm"], question: "should a fifth launch queue or fail?" });
    assert.deepEqual(leadingTags("  @PM @designer, @enduser: is the card clear?"), { words: ["PM", "designer", "enduser"], question: "is the card clear?" });
    assert.deepEqual(leadingTags("@pm @pm twice"), { words: ["pm"], question: "twice" }, "each once");
    assert.deepEqual(leadingTags("@pm"), { words: ["pm"], question: "" });
    assert.deepEqual(leadingTags("ask @pm about it"), { words: [], question: "ask @pm about it" }, "a tag later in a message is the message's own text");
    assert.deepEqual(leadingTags("@src/app.js is slow"), { words: [], question: "@src/app.js is slow" }, "a path has a slash");
    assert.deepEqual(leadingTags("@package.json has a typo"), { words: [], question: "@package.json has a typo" }, "a file's name has a dot");
    assert.deepEqual(leadingTags("@pm\nsecond line"), { words: ["pm"], question: "second line" });
    const cards = /** @type {any[]} */ ([{ tag: "pm", name: "PM" }, { tag: "designer", name: "Designer" }]);
    assert.deepEqual(addressed("@pm @Designer go", cards).to.map((c) => c.name), ["PM", "Designer"]);
    assert.deepEqual(addressed("@pm @Designer go", cards).question, "go");
    // One word that names no agent, and the message is not the agents': the page asks before it goes anywhere.
    assert.deepEqual(addressed("@pm @pn go", cards), { to: [], unknown: ["pn"], question: "go", changes: null });
    assert.deepEqual(addressed("@Makefile is broken", cards), { to: [], unknown: ["Makefile"], question: "is broken", changes: null });
    assert.deepEqual(addressed("plain words", cards), { to: [], unknown: [], question: "plain words", changes: null });
    // (fails before: yes — step 4, AG-81: a range was the question's own words)
    assert.deepEqual(addressed("@pm since:v1.2 what broke?", cards), { to: [cards[0]], unknown: [], question: "what broke?", changes: "since:v1.2" });
    assert.deepEqual(addressed("@pn since:v1.2 what broke?", cards), { to: [], unknown: ["pn"], question: "since:v1.2 what broke?", changes: null }, "a draft that is not the agents' keeps its words");
    assert.equal(listed(["PM"]), "PM");
    assert.equal(listed(["PM", "Designer"]), "PM and Designer");
    assert.equal(listed(["PM", "Designer", "End user"]), "PM, Designer and End user");
  });
});

// (fails before: yes — the review of 11-03: a card of yours under a tag a card that ships took was shown nowhere, and
// the next save of any card took it out of agents.json)
describe("your agents that cannot be used now", () => {
  const keptPart = (/** @type {any} */ p) => all(p.body, (x) => x.attrs?.["aria-label"] === "Your agents that cannot be used now")[0];
  test("each with why; Make a copy opens the editor on what it holds under a tag of its own; Delete asks first and leaves the card that ships", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-agents-kept-"));
    try {
      const mine = { name: "My product", goodFor: "Says what to build first", thinks: "You weigh it.", may: "read" };
      writeFileSync(join(dir, AGENT_CARDS_FILE), JSON.stringify({ version: 1, agents: { product: mine } }));
      const p = await open({ dataDir: dir });
      assert.deepEqual(every(keptPart(p), "lib-held-row").map((r) => textOf(r)), ["My product (@product)|Product ships under `@product` now: make your card again under another tag|Make a copy|Delete"]);
      /** @type {any} */ (btn(keptPart(p), "Make a copy")).dispatch("click");
      const ed = p.editor();
      assert.deepEqual([field(ed, "Tag").value, field(ed, "Name").value, field(ed, "Good for").value, field(ed, "How it thinks").value], ["", "My product", "Says what to build first", "You weigh it."]);
      type(field(ed, "Tag"), "my-product");
      /** @type {any} */ (btn(ed, "Save")).dispatch("click");
      await settle();
      const [method, path, sent] = p.writes()[0];
      assert.deepEqual([method, path, sent.tag, sent.name, "from" in sent], ["POST", "/agents", "my-product", "My product", false], "made from what it holds, never a copy of the card that ships");
      assert.ok(cardOf(p.body, "my-product"), "among your agents");
      /** @type {any} */ (btn(keptPart(p), "Delete")).dispatch("click");
      await settle();
      assert.equal(p.sheets.at(-1)?.title, "Delete My product (@product)?");
      assert.deepEqual(p.writes().at(-1), ["DELETE", "/agents/product", undefined]);
      assert.equal(keptPart(p), undefined);
      assert.deepEqual([p.store.find("product")?.shipped, JSON.parse(readFileSync(join(dir, AGENT_CARDS_FILE), "utf8")).agents.product], [true, undefined]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// GitHub #7: how soon every sub-agent compacts, set under the Agents (`agentLoop.subagents.lineMost`).
describe("Every sub-agent: Sub-agents compact by", () => {
  const PATH = "agentLoop.subagents.lineMost";
  /** The row, by the path Settings search finds it by. @param {any} p */
  const rowOf = (p) => all(p.part("Every sub-agent"), (x) => x.attrs?.["data-path"] === PATH)[0];
  /** @param {any} p */
  const amount = (p) => field(rowOf(p), "Sub-agents compact by, in thousands of tokens");
  /** @param {any} p */
  const noCeiling = (p) => field(rowOf(p), "No ceiling");
  /** Where its value comes from, and its Reset. @param {any} p */
  const from = (p) => textOf(one(rowOf(p), "nset-from"));
  /** The page's writes of Filament's settings, each as it was sent. @param {any} p */
  const lineWrites = (p) => p.writes().filter((/** @type {any[]} */ [, path]) => path === "/config/fields").map((/** @type {any[]} */ [, , b]) => ({ set: b.set, unset: b.unset }));
  /** Kept as a person keeps it: typed, then Enter. @param {any} f @param {string} v */
  const keep = (f, v) => {
    f.value = v;
    f.onkeydown({ key: "Enter", preventDefault() {} });
  };

  // (fails before: yes — the ceiling was a constant of the code, 400,000 tokens, with no setting and no row anywhere)
  test("under the Agents, at Filament's default: 400 thousand, what it does, and where its value comes from; a number kept is saved in tokens and read back as set by you, and Reset puts the default back", async () => {
    const p = await open();
    const row = rowOf(p);
    assert.ok(row, "its row, under Every sub-agent, carries its path");
    assert.equal(textOf(one(row, "settings-row-label")), "Sub-agents compact by");
    const desc = textOf(one(row, "settings-row-desc"));
    assert.match(desc, /85% of its model's window where that is less/);
    assert.match(desc, /A change holds for the sub-agents started after it; one already running keeps its own\. Filament's default: 400K tokens\.$/);
    assert.deepEqual([amount(p).value, noCeiling(p).attrs.checked, from(p)], ["400", undefined, "Filament's default"]);
    keep(amount(p), "250");
    await settle();
    assert.deepEqual(lineWrites(p), [{ set: { [PATH]: 250_000 }, unset: undefined }], "in tokens");
    assert.equal(p.config().agentLoop.subagents.lineMost, 250_000, "saved");
    assert.deepEqual([amount(p).value, from(p)], ["250", "Set by you|Reset"], "read back");
    assert.deepEqual(p.toasts.at(-1), ["Sub-agents compact by: 250K tokens", undefined]);
    /** @type {any} */ (btn(rowOf(p), "Reset")).dispatch("click");
    await settle();
    assert.deepEqual(lineWrites(p).at(-1), { set: undefined, unset: [PATH] });
    assert.deepEqual([p.config().agentLoop.subagents.lineMost, amount(p).value, from(p)], [400_000, "400", "Filament's default"]);
  });

  // (fails before: yes — no row: nothing to refuse, and no way to lift the ceiling)
  test("under the least the setting takes, refused in words and nothing written; No ceiling sets 0 and takes the number away, unticked it puts the default back", async () => {
    const p = await open({ config: (c) => { c.agentLoop.subagents.lineMost = 300_000; } });
    assert.deepEqual([amount(p).value, from(p)], ["300", "Set by you|Reset"], "as saved");
    keep(amount(p), "19.9");
    await settle();
    assert.deepEqual(p.toasts.at(-1), ["Sub-agents compact by: 20K tokens or more, or No ceiling", "err"], "the least is the setting's own, from its schema");
    keep(amount(p), "many");
    await settle();
    assert.deepEqual([lineWrites(p), amount(p).value, p.config().agentLoop.subagents.lineMost], [[], "300", 300_000], "nothing written, the field put back");
    noCeiling(p).dispatch("change");
    await settle();
    assert.deepEqual(lineWrites(p), [{ set: { [PATH]: 0 }, unset: undefined }]);
    assert.deepEqual([p.config().agentLoop.subagents.lineMost, amount(p), noCeiling(p).attrs.checked, from(p)], [0, undefined, "", "Set by you|Reset"], "no number while there is no ceiling");
    assert.deepEqual(p.toasts.at(-1), ["Sub-agents compact by: no ceiling, 85% of the window", undefined]);
    noCeiling(p).dispatch("change");
    await settle();
    assert.deepEqual(lineWrites(p).at(-1), { set: undefined, unset: [PATH] });
    assert.deepEqual([p.config().agentLoop.subagents.lineMost, amount(p).value, noCeiling(p).attrs.checked, from(p)], [400_000, "400", undefined, "Filament's default"]);
  });

  // (fails before: yes — nothing to find: the Library's page drew no setting)
  test("Settings search finds it by its words and its path, and opens the Library at its row", () => {
    const hits = schemaHits(SECTIONS, PAGE_ROWS, schemaAsJson(), { config: defaultConfig() });
    for (const q of ["compact by", PATH]) assert.deepEqual(findHits(hits, q).map((x) => x.go), [{ section: "saved-agents", selector: `[data-path="${PATH}"]` }], q);
    assert.equal(libraryOf("saved-agents")?.page, "agents");
  });
});

describe("Library › Agents: Orchestrators", () => {
  test("Orchestrators section shows Orchestrator and Bug Hunter with model-picker footers, no ask tick, and expanded worker/backing facts", async () => {
    const p = await open();
    const orchs = p.part("Orchestrators");
    assert.deepEqual(tagsIn(orchs), ["orchestrator", "bughunter"]);
    assert.deepEqual([cardIcon({ tag: "orchestrator", meta: true }), cardTone({ tag: "orchestrator", meta: true }), cardIcon({ tag: "bughunter", meta: true }), cardTone({ tag: "bughunter", meta: true }), cardIcon({ tag: "custom-lead", meta: true }), cardTone({ tag: "custom-lead", meta: true })], ["crown", "purple", "bug", "teal", "crown", "purple"]);
    assert.deepEqual(chipsOf(orchs, "orchestrator"), ["Follows chat mode", "Chat's model", "Parallel workers"]);
    // One that only reads runs no parallel editing workers, its switch on or not (the review of 12-07).
    assert.deepEqual(chipsOf(orchs, "bughunter"), ["Reads only", "Chat's model"]);
    assert.equal(textOf(footOf(orchs, "orchestrator")), "In model picker|Edit");
    assert.equal(all(footOf(orchs, "orchestrator"), (x) => x.tag === "input" && x.attrs?.type === "checkbox").length, 0, "no ask checkbox on orchestrators");
    const facts = factsOf(p.body, "orchestrator");
    assert.ok(facts.some((f) => f.startsWith("Permissions|Follows the chat's permission mode")), facts.join("\n"));
    assert.ok(facts.some((f) => f.startsWith("Backing model|Use the chat's current model")), facts.join("\n"));
    assert.ok(facts.some((f) => f.startsWith("Workers|Each worker's card, else the chat's list · uses chat's worker list · parallel edits on")), facts.join("\n"));
    assert.ok(facts.some((f) => f.startsWith("Used in|Model picker › Orchestrators")), facts.join("\n"));
  });

  test("New orchestrator… saves backing models, worker defaults, per-worker overrides (including Same as backing model), ask subset, parallel switch, and filters meta models from pickers", async () => {
    const p = await open({
      start: "new-orchestrator",
      catalogue: [{ id: "glm-5.3" }, { id: "grok-4.6" }, { id: "meta:orchestrator", meta: true }],
    });
    const ed = p.editor();
    assert.equal(textOf(one(ed, "zc-dialog-title")), "New orchestrator");
    assert.equal(textOf(one(ed, "tset-why")), "An orchestrator needs a tag");
    // Backing and worker model pickers exclude meta orchestrator entries.
    const backingSec = all(ed, (x) => x.tag === "section" && x.attrs?.["aria-label"] === "Backing model")[0];
    const workersSec = all(ed, (x) => x.tag === "section" && x.attrs?.["aria-label"] === "Workers")[0];
    const backingChip = p.chipIn(backingSec);
    assert.deepEqual(backingChip.models, [{ id: "glm-5.3" }, { id: "grok-4.6" }], "meta models excluded from backing picker");
    backingChip.o.onChange("grok-4.6");

    type(field(ed, "Tag"), "architect");
    type(field(ed, "Name"), "Architect");
    type(field(ed, "Good for"), "Designs systems and delegates implementation");
    type(field(ed, "How it thinks"), "Plan carefully and delegate.");

    // Default worker model
    const workerDefaultChip = p.pickers.made.find((c) => all(workersSec, (x) => x === c.el).length > 0);
    assert.deepEqual(workerDefaultChip.models, [{ id: "glm-5.3" }, { id: "grok-4.6" }], "meta models excluded from worker picker");
    workerDefaultChip.o.onChange("glm-5.3");

    // Per-worker override: add Builder -> starts as Same as backing model (""), pick concrete model, add backing fallback
    const addBy = field(workersSec, "Add a worker override");
    assert.equal(addBy.kids.some((/** @type {any} */ k) => k.attrs?.value === "orchestrator" || k.attrs?.value === "bughunter"), false, "orchestrators not offered as worker overrides");
    addBy.value = "builder";
    addBy.dispatch("change");
    const builderCard = all(workersSec, (x) => x.attrs?.["data-worker"] === "builder")[0];
    assert.ok(builderCard, "Builder override card rendered");
    const builderFirstChip = p.pickers.made.find((c) => all(builderCard, (x) => x === c.el).length > 0 && c.o.blank === "Same as backing model");
    builderFirstChip.o.onChange("glm-5.3");
    const builderCardAfter = all(workersSec, (x) => x.attrs?.["data-worker"] === "builder")[0];
    /** @type {any} */ (btn(builderCardAfter, "+ Backing model")).dispatch("click");

    // Askable worker subset
    const askMode = field(workersSec, "Worker agents it may use");
    askMode.value = "custom";
    askMode.dispatch("change");
    const prodBox = field(workersSec, "May use Product");
    prodBox.checked = true;
    prodBox.dispatch("change");

    // Parallel toggle
    const par = field(workersSec, "Run parallel file-editing workers");
    assert.equal(par.checked, false, "new custom orchestrator defaults parallel edits off");
    par.checked = true;
    par.dispatch("change");

    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    const [method, path, sent] = p.writes()[0];
    assert.equal(`${method} ${path}`, "POST /agents");
    assert.deepEqual(sent, {
      meta: true,
      tag: "architect",
      name: "Architect",
      goodFor: "Designs systems and delegates implementation",
      thinks: "Plan carefully and delegate.",
      may: "edit",
      models: ["grok-4.6"],
      toolsOff: [],
      workers: {
        models: ["glm-5.3"],
        efforts: {},
        byCard: { builder: [{ model: "glm-5.3" }, { model: "" }] },
        ask: ["product"],
        parallelize: true,
      },
    });
    assert.deepEqual(tagsIn(p.part("Orchestrators")).slice(0, 2), ["architect", "orchestrator"]);
    assert.deepEqual(p.toasts.at(-1), ["Architect is saved: pick it in a chat or thread's model picker under Orchestrators", undefined]);
    assert.equal(tagsIn(p.part("Worker agents")).includes("architect"), false, "orchestrators stay out of worker Agents section");
  });

  // (fails before: yes — the editor checked only chat availability for every row)
  test("worker-only refusals stay on worker rows when the orchestrator uses the same model", async () => {
    const p = await open({ workerProblems: { "m-1": "Share worker history" } });
    /** @type {any} */ (btn(cardOf(p.part("Orchestrators"), "orchestrator"), "Edit")).dispatch("click");
    const ed = p.editor();
    const workers = all(ed, (x) => x.tag === "section" && x.attrs?.["aria-label"] === "Workers")[0];
    const lead = p.pickers.made.find((c) => all(ed, (x) => x === c.el).length && !all(workers, (x) => x === c.el).length);
    lead.o.onChange("m-1");
    await settle();
    assert.equal(one(ed, "aset-problem"), undefined);
    p.pickers.made.find((c) => all(workers, (x) => x === c.el).length).o.onChange("m-1");
    await settle();
    assert.match(textOf(one(workers, "aset-problem")), /Share worker history/);
    assert.equal(every(ed, "aset-problem").length, 1);
  });

  test("shipped Orchestrator: editing workers marks changed, Put back Workers sends workers: null, and worker model problems/fallbacks show on card", async () => {
    const WHY = 'no route matches model "nowhere-9"';
    const p = await open({ problems: { "nowhere-9": WHY } });
    /** @type {any} */ (btn(cardOf(p.part("Orchestrators"), "orchestrator"), "Edit")).dispatch("click");
    let ed = p.editor();
    const workersSec = all(ed, (x) => x.tag === "section" && x.attrs?.["aria-label"] === "Workers")[0];
    const workerDefaultChip = p.pickers.made.find((c) => all(workersSec, (x) => x === c.el).length > 0);
    workerDefaultChip.o.onChange("nowhere-9");
    await settle();
    assert.ok(textOf(one(ed, "aset-problem")).includes("nowhere-9"), "health problem checked live for worker model");
    const par = field(workersSec, "Run parallel file-editing workers");
    assert.equal(par.checked, true, "shipped Orchestrator starts with parallel workers on");
    par.checked = false;
    par.dispatch("change");
    const changed = every(ed, "ed-mine").filter((s) => !("hidden" in s.attrs)).map((s) => String(buttonsOf(s)[0].attrs["aria-label"]));
    assert.deepEqual(changed, ["Put back Workers"]);
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[0], ["PUT", "/agents/orchestrator", {
      workers: { models: ["nowhere-9"], efforts: {}, byCard: {}, ask: null, parallelize: false },
    }]);
    assert.ok(textOf(one(cardOf(p.part("Orchestrators"), "orchestrator"), "aset-problem")).includes(`Default worker models cannot run now: ${WHY}`));

    // Re-open Edit and click Put back Workers -> sends { workers: null }
    /** @type {any} */ (btn(cardOf(p.part("Orchestrators"), "orchestrator"), "Edit")).dispatch("click");
    ed = p.editor();
    /** @type {any} */ (buttonsOf(ed).find((b) => b.attrs["aria-label"] === "Put back Workers")).dispatch("click");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes()[1], ["PUT", "/agents/orchestrator", { workers: null }]);
    assert.equal(one(cardOf(p.part("Orchestrators"), "orchestrator"), "aset-problem"), undefined);
    assert.deepEqual(p.store.find("orchestrator")?.set, []);
  });

  test("createAgentCardList excludes orchestrators from all() and exposes them via orchestrators()", async () => {
    const list = createAgentCardList({
      call: async () => ({
        shipped: [
          { tag: "builder", name: "Builder", goodFor: "builds", thinks: "", may: "edit", model: null, sees: { view: "none", running: false, changes: null }, shipped: true, meta: false },
          { tag: "orchestrator", name: "Orchestrator", goodFor: "leads", thinks: "", may: "edit", model: null, sees: { view: "none", running: false, changes: null }, shipped: true, meta: true },
        ],
        saved: [
          { tag: "custom-orch", name: "Custom", goodFor: "custom", thinks: "", may: "read", model: null, sees: { view: "none", running: false, changes: null }, shipped: false, meta: true },
        ],
        always: ["builder"],
        ask: [],
      }),
      bus: () => {},
    });
    // Before the first read a tag it lacks may only be unread: the page must not take an orchestrator for gone.
    assert.equal(list.read(), false);
    await list.load();
    assert.equal(list.read(), true);
    assert.deepEqual(list.all().map((c) => c.tag), ["builder"]);
    assert.deepEqual(list.orchestrators().map((c) => c.tag), ["orchestrator", "custom-orch"]);
    assert.equal(list.find("orchestrator")?.name, "Orchestrator");
  });

  test("uninstalled/missing worker tags in workers.ask and workers.byCard render as no longer available and can be removed to save", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-orch-missing-"));
    try {
      writeFileSync(join(dir, AGENT_CARDS_FILE), JSON.stringify({
        version: 1,
        agents: {
          lead: {
            name: "Lead",
            goodFor: "Leads work",
            thinks: "Lead carefully.",
            may: "edit",
            models: [],
            meta: true,
            workers: {
              models: [],
              efforts: {},
              byCard: { "goneplug:scout": [{ model: "glm-5.3" }] },
              ask: ["goneplug:scout", "product"],
              parallelize: false,
            },
          },
        },
      }));
      const p = await open({ dataDir: dir });
      /** @type {any} */ (btn(cardOf(p.part("Orchestrators"), "lead"), "Edit")).dispatch("click");
      const ed = p.editor();
      const workersSec = all(ed, (x) => x.tag === "section" && x.attrs?.["aria-label"] === "Workers")[0];
      // Missing byCard entry is clearly marked and removable
      const goneCard = all(workersSec, (x) => x.attrs?.["data-worker"] === "goneplug:scout")[0];
      assert.ok(goneCard && textOf(goneCard).includes("(no longer available)"), "missing byCard worker labelled");
      /** @type {any} */ (btn(goneCard, "Remove")).dispatch("click");
      // Missing ask entry is rendered as a ticked checkbox so it can be unticked
      const missingAsk = field(workersSec, "Remove unavailable worker @goneplug:scout");
      assert.ok(missingAsk && missingAsk.checked, "missing ask tag rendered as ticked checkbox");
      missingAsk.checked = false;
      missingAsk.dispatch("change");
      /** @type {any} */ (btn(ed, "Save")).dispatch("click");
      await settle();
      assert.equal(p.editor(), undefined, "saved cleanly after removing missing tags");
      assert.deepEqual(p.writes().at(-1), ["PUT", "/agents/lead", {
        workers: { models: [], efforts: {}, byCard: {}, ask: ["product"], parallelize: false },
      }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // (fails before: yes — saving a worker override dropped all Codex speeds on the orchestrator)
  test("Codex speed on a saved worker can change alone and leaves the other overrides intact", async () => {
    const p = await open({
      families: [{ id: "cx/m", kind: "model", members: [{ id: "cx/m" }], codexSpeed: { supported: true, fast: true } }],
      saved: [{
        tag: "lead", name: "Lead", goodFor: "Test speed", thinks: "Delegate.", may: "edit", meta: true, models: ["cx/m"],
        workers: { models: [], efforts: {}, byCard: { builder: [{ model: "cx/m", effort: "high", codexSpeed: "standard" }], reviewer: [{ model: "", codexSpeed: "inherit" }] }, ask: null, parallelize: false },
      }],
    });
    /** @type {any} */ (btn(cardOf(p.part("Orchestrators"), "lead"), "Edit")).dispatch("click");
    const ed = p.editor();
    const card = all(ed, (x) => x.attrs?.["data-worker"] === "builder")[0];
    one(card, "worker-speed").dispatch("click");
    const items = p.menus.at(-1);
    assert.equal(items?.find((/** @type {any} */ it) => it.checked)?.label, "Standard");
    items?.find((/** @type {any} */ it) => it.label === "Fast")?.onClick();
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    assert.deepEqual(p.writes().at(-1)?.[2].workers.byCard, {
      builder: [{ model: "cx/m", effort: "high", codexSpeed: "fast" }], reviewer: [{ model: "", codexSpeed: "inherit" }],
    });
  });

  test("override effort clears on model change and Use backing, Take out removes a fallback row, custom ask with none ticked sends [], and worker fallback notes render", async () => {
    const WHY = "upstream offline";
    const p = await open({
      problems: { "nowhere-9": WHY },
      families: [
        { id: "glm", kind: "model", members: [{ id: "glm-5.3" }], effort: { levels: ["low", "high"] } },
        { id: "grok", kind: "model", members: [{ id: "grok-4.6" }], effort: { levels: ["low", "high"] } },
      ],
      saved: [{
        tag: "orch-x",
        name: "Orch X",
        goodFor: "Tests overrides",
        thinks: "Delegate.",
        may: "edit",
        meta: true,
        models: ["grok-4.6"],
        workers: {
          models: ["nowhere-9", "glm-5.3"],
          efforts: { "glm-5.3": "high" },
          byCard: { builder: [{ model: "grok-4.6", effort: "high" }, { model: "glm-5.3" }] },
          ask: null,
          parallelize: false,
        },
      }],
    });
    // Fallback note shows on the orchestrator card when first worker model fails and second can run
    const card = cardOf(p.part("Orchestrators"), "orch-x");
    assert.ok(textOf(card).includes("default workers run on"), "worker fallback note shown on card");
    /** @type {any} */ (btn(card, "Edit")).dispatch("click");
    const ed = p.editor();
    const workersSec = all(ed, (x) => x.tag === "section" && x.attrs?.["aria-label"] === "Workers")[0];
    // Changing the first override row's model clears its previous effort ("high" -> "") and deduplicates the second row
    let bCard = all(workersSec, (x) => x.attrs?.["data-worker"] === "builder")[0];
    const bFirstChip = p.pickers.made.filter((c) => all(bCard, (x) => x === c.el).length > 0 && c.o.blank === "Same as backing model")[0];
    bFirstChip.o.onChange("glm-5.3");
    bCard = all(workersSec, (x) => x.attrs?.["data-worker"] === "builder")[0];
    assert.equal(all(bCard, (x) => "data-model" in (x.attrs || {})).length, 1, "duplicate model deduplicated");
    assert.equal(every(bCard, "ec")[0].querySelector(".ec-words").textContent, "The backing model's", "effort cleared on model change");
    // Add a second row, press Take out to remove it, set effort on remaining row, then Use backing clears effort too
    const addBackup = p.pickers.made.findLast((c) => all(bCard, (x) => x === c.el).length > 0 && c.o.blank === "Add a backup");
    addBackup.o.onChange("grok-4.6");
    bCard = all(workersSec, (x) => x.attrs?.["data-worker"] === "builder")[0];
    assert.equal(all(bCard, (x) => "data-model" in (x.attrs || {})).length, 2);
    /** @type {any} */ (buttonsOf(bCard).find((b) => textOf(b) === "Take out")).dispatch("click");
    bCard = all(workersSec, (x) => x.attrs?.["data-worker"] === "builder")[0];
    assert.equal(all(bCard, (x) => "data-model" in (x.attrs || {})).length, 1);
    // Open effort chip menu on the remaining row and pick "high", then click Use backing
    every(bCard, "ec")[0].dispatch("click");
    p.menus.at(-1)?.find((/** @type {any} */ it) => it.label === "High")?.onClick();
    /** @type {any} */ (btn(bCard, "Use backing")).dispatch("click");
    bCard = all(workersSec, (x) => x.attrs?.["data-worker"] === "builder")[0];
    assert.equal(every(bCard, "ec")[0].querySelector(".ec-words").textContent, "The backing model's", "effort cleared on Use backing");
    // Switch ask to custom with nothing ticked -> sends ask: []
    const askMode = field(workersSec, "Worker agents it may use");
    askMode.value = "custom";
    askMode.dispatch("change");
    /** @type {any} */ (btn(ed, "Save")).dispatch("click");
    await settle();
    const sent = p.writes().at(-1)?.[2];
    assert.deepEqual(sent.workers.byCard.builder, [{ model: "" }], "Use backing sets empty model with no lingering effort");
    assert.deepEqual(sent.workers.ask, [], "custom ask with nothing ticked sends empty list, not null");
    assert.deepEqual(sent.workers.efforts, { "glm-5.3": "high" }, "default worker effort preserved");
  });

  test("Make a copy of Orchestrator, card-level Put back as it ships, orchestrator a11y labels, and Delete/removeKept refreshing shipped", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-orch-ops-"));
    try {
      // Seed a kept card (`ghost`) that fails validation AND a shipped orchestrator override referencing `ghost`
      writeFileSync(join(dir, AGENT_CARDS_FILE), JSON.stringify({
        version: 1,
        agents: {
          ghost: { name: "Ghost", goodFor: "Invalid", thinks: "", may: "bogus-level" },
          customw: { name: "Custom Worker", goodFor: "Does things", thinks: "Work.", may: "read" },
        },
        shipped: {
          orchestrator: {
            may: "read",
            models: ["glm-5.3"],
            workers: { models: [], efforts: {}, byCard: { ghost: [{ model: "glm-5.3" }], customw: [{ model: "glm-5.3" }] }, ask: null, parallelize: true },
          },
        },
      }));
      const p = await open({ dataDir: dir });
      // Accessibility labels in shipped orchestrator editor use "Permissions" and "Backing model"
      /** @type {any} */ (btn(cardOf(p.part("Orchestrators"), "orchestrator"), "Edit")).dispatch("click");
      const ed = p.editor();
      assert.ok(all(ed, (x) => x.attrs?.role === "radiogroup" && x.attrs?.["aria-label"] === "Permissions")[0], "radiogroup labelled Permissions");
      const changed = every(ed, "ed-mine").filter((s) => !("hidden" in s.attrs)).map((s) => String(buttonsOf(s)[0].attrs["aria-label"]));
      assert.deepEqual(changed, ["Put back Permissions", "Put back Backing model", "Put back Workers"]);
      /** @type {any} */ (btn(ed, "Cancel")).dispatch("click");

      // Deleting a kept card refreshes st.data.shipped (ghost pruned from Orchestrator's workers.byCard)
      const keptPart = all(p.body, (x) => x.attrs?.["aria-label"] === "Your agents that cannot be used now")[0];
      /** @type {any} */ (btn(keptPart, "Delete")).dispatch("click");
      await settle();
      assert.equal(factsOf(p.body, "orchestrator").some((f) => f.includes("ghost")), false, "removeKept refreshed shipped orchestrator");

      // Deleting a saved worker refreshes st.data.shipped too (customw pruned)
      /** @type {any} */ (btn(openCard(p.body, "customw"), "Delete")).dispatch("click");
      await settle();
      assert.equal(factsOf(p.body, "orchestrator").some((f) => f.includes("Custom Worker")), false, "remove refreshed shipped orchestrator");

      // Make a copy of Orchestrator sends meta: true, from, workers, and omits sees/mayRun
      /** @type {any} */ (btn(openCard(p.body, "orchestrator"), "Make a copy")).dispatch("click");
      const copyEd = p.editor();
      type(field(copyEd, "Tag"), "orch-copy");
      /** @type {any} */ (btn(copyEd, "Save")).dispatch("click");
      await settle();
      const [method, path, copyBody] = p.writes().at(-1) || [];
      assert.equal(`${method} ${path}`, "POST /agents");
      assert.equal(copyBody.from, "orchestrator");
      assert.equal(copyBody.meta, true);
      assert.equal("sees" in copyBody, false);
      assert.equal("mayRun" in copyBody, false);
      assert.ok(cardOf(p.part("Orchestrators"), "orch-copy"));

      // Card-level Put back as it ships resets Orchestrator whole
      /** @type {any} */ (btn(openCard(p.body, "orchestrator"), "Put back as it ships")).dispatch("click");
      await settle();
      assert.deepEqual(p.writes().at(-1), ["PUT", "/agents/orchestrator", { reset: true }]);
      assert.deepEqual(p.store.find("orchestrator")?.set, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// (fails before: yes — the review of 12-10: no press of the page carried the mark, so a page whose device was made
// view-only while it was open kept New agent…, Edit, Make a copy, Delete, Put back and the editor's Save, each refused by
// the server, and Every sub-agent's Reset)
describe("on a view-only device's page", () => {
  test("New orchestrator…, New agent…, each card's Edit, Make a copy, Delete, a held card's, Every sub-agent's Reset and the editor's Save are hidden; How to use them, the faces and the editor's Cancel are offered; the tick stays, its state", async () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-agents-view-"));
    try {
      writeFileSync(join(dir, AGENT_CARDS_FILE), JSON.stringify({ version: 1, agents: { product: { name: "My product", goodFor: "Says what to build first", thinks: "You weigh it.", may: "read" } } }));
      const p = await open({ dataDir: dir, saved: [SECURITY], config: (c) => { c.agentLoop.subagents.lineMost = 300_000; } });
      openCard(p.body, "security");
      const { hidden, offered } = writesOf(p.body);
      assert.deepEqual(hidden, ["New orchestrator…", "New agent…", "Edit", "Edit", "Make a copy", "Delete Security", "Edit", "Edit", "Edit", "Edit", "Edit", "Make a copy", "Delete My product, kept as saved", "Reset"]);
      assert.equal(offered[0], "How to use them");
      assert.deepEqual(offered.slice(1).map((s) => s.split("@")[0]), ["Orchestrator", "Bug Hunter", "Security", "Product", "End user", "Builder", "Reviewer"], "each card's face, which opens it");
      // The tick says whether your agent may use it: it stays, and the page's client refuses its write in its own words.
      assert.ok(field(footOf(p.body, "security"), "Your agent may use Security"), "the tick stands");
      /** @type {any} */ (btn(footOf(p.body, "security"), "Edit")).dispatch("click");
      assert.deepEqual(writesOf(p.editor()), { hidden: ["Save"], offered: ["Cancel"] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

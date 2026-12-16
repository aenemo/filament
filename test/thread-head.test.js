// @ts-check
// Inside a thread (core/threads.js; the owner's design of 12-01, "Left bar, limits and threads", screen 7): its header
// tags it Thread after its name and says the model it runs on and the plan window its account spends; its brief's card
// ends with how it asks, its branch and that it writes to its lead by letter; its box, while nothing runs, says the
// person's words come before the brief. A chat that is no thread says none of it (lib/thread-head.js, header.js,
// turn.js, composer.js, app.js `paintThreadHead`; the transcript names its lead's mode).
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stubDocument } from "./helpers/dom-stub.js";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { briefBlock } from "../src/core/threads.js";
import { transcriptTurns } from "../src/ui/harness/conversation/history.js";
import { briefRow } from "../src/ui/harness/conversation/turn.js";
import { createHeader } from "../src/ui/harness/header.js";
import { createComposer } from "../src/ui/harness/composer/composer.js";
import { THREAD_HINT, THREAD_LETTERS, THREAD_TAG, standInWords, threadAsksWords, threadHeadOf } from "../src/ui/harness/lib/thread-head.js";
import { threadsChip, threadsUnder } from "../src/ui/harness/lib/threads-pane.js";
import { ICONS } from "../src/ui/harness/lib/icons.js";
import { fromAgentsWords, threadsLinked } from "../src/ui/harness/lib/labels.js";
import { openChatThere, setThereWay } from "../src/ui/harness/lib/chat-open.js";
import { createModeSwitch } from "../src/ui/harness/composer/mode.js";
import { fakeDrawIn, fakeH, textOf } from "./helpers/fake-dom.js";

/** A thread's inputs as app.js `paintThreadHead` reads them: in Edit as its lead is, on its own branch. @param {any} [over] */
const inputs = (over = {}) => ({ from: { id: "lead" }, mode: "edit", lead: "edit", branch: "thread/owner-gate", ...over });

describe("what a thread says of itself, as lib/thread-head.js words it", () => {
  // (fails before: yes — no lib/thread-head.js: a thread's header, brief and box said what any chat's say.) Its model and
  // account are the box's to say, as in any chat (the owner's of 12-16): the head holds none of them.
  test("a thread: its tag, how it asks, its branch, its letters; a chat that is no thread, none", () => {
    const head = threadHeadOf(inputs());
    assert.equal(THREAD_TAG, "Thread");
    assert.deepEqual(head, { asks: "Edit, same as its lead", branch: "thread/owner-gate", letters: "Writes to the lead by letter" }, "no model or account of its own");
    assert.equal(THREAD_LETTERS, "Writes to the lead by letter");
    assert.equal(THREAD_HINT, "Write in this thread. What you write counts before the lead's brief.");
    assert.equal(threadHeadOf(inputs({ from: null })), null, "a chat that is no thread says none of it");
    assert.equal(threadHeadOf(inputs({ branch: "" }))?.branch, "", "git names no branch: none said");
  });

  // (fails before: yes — the remote threads plan's rt3a: a thread on another machine's stand-in said this page's model
  // and account as its own, and its box offered a turn here)
  test("a thread on another machine's stand-in: where it runs, the branch its work comes onto here, its letters; its box's words", () => {
    const head = threadHeadOf({ ...inputs({ branch: "main" }), there: { machine: { name: "Mac" }, branch: "thread/hello" } });
    assert.deepEqual([head?.there, head?.asks, head?.branch, head?.letters], ["Runs on Mac", "", "thread/hello", THREAD_LETTERS], "its branch here, not the folder's");
    assert.equal(threadHeadOf({ ...inputs(), there: { machine: { name: "Mac" }, branch: null } })?.branch, "", "no branch kept here: none said");
    const words = (/** @type {string} */ state, /** @type {string | null} */ why = null) => standInWords({ machine: { name: "Mac" }, state, why });
    assert.equal(words("rests"), "This thread runs on Mac. Write in it there; its lead's agent writes to it by letter.");
    assert.equal(words("works"), "This thread runs on Mac; it is at work there. Write in it there; its lead's agent writes to it by letter.");
    assert.equal(words("asks"), "This thread runs on Mac; it asks you there. Write in it there; its lead's agent writes to it by letter.");
    assert.equal(words("away", "connection refused"), "This thread runs on Mac; Mac does not answer now (connection refused). Write in it there; its lead's agent writes to it by letter.");
    assert.equal(words("ended", "this device was revoked there"), "This thread runs on Mac; it is out of reach: this device was revoked there. Write in it there; its lead's agent writes to it by letter.");
  });

  // (fails before: yes — no words for a thread's mode beside its lead's)
  test("how it asks: 'same as its lead' only while its lead's mode in force is the same", () => {
    assert.equal(threadAsksWords("edit", "edit"), "Edit, same as its lead");
    assert.equal(threadAsksWords("ask", "edit"), "Ask", "the person changed one of the two: the thread's own alone");
    assert.equal(threadAsksWords("read-only", null), "Read-only", "its lead's not known (deleted): the thread's own alone");
    assert.equal(threadAsksWords("auto", "auto"), "Full access, same as its lead");
    assert.deepEqual([threadAsksWords(null, "edit"), threadAsksWords("sideways", "sideways")], ["", ""], "a mode not known says nothing");
  });
});

describe("the page draws a thread's words, and a chat that is no thread's none", () => {
  /** @type {ReturnType<typeof stubDocument>} */
  let doc;
  beforeEach(() => { doc = stubDocument(); });
  afterEach(() => doc.restore());
  const noop = () => {};
  const header = () => /** @type {any} */ (createHeader({ onFork: noop, onReload: noop, onRenamed: noop, onArchived: noop, onToast: noop, getChat: () => null }));
  /** @param {any} el @param {string} sel */
  const texts = (el, sel) => Array.from(/** @type {any[]} */ (el.querySelectorAll(sel))).map((x) => x.textContent);
  /** @param {any} el */
  const hidden = (el) => el.classList.contains("hidden");

  // (fails before: yes — header.js had no setThreadHead: no tag, no brief's foot.) No pill at the header's end repeats the
  // model and account the box shows (the owner's of 12-16: "we don't need to show these two widgets when agent spawns a
  // thread. this information is already present in composer").
  test("the header: the tag after the chat's name, the brief's foot, no model or account pill; all gone for a chat that is no thread", () => {
    const hd = header();
    const tag = hd.el.querySelector(".c-thread-tag");
    const crumb = Array.from(/** @type {any[]} */ (hd.el.querySelector(".c-crumb").children)).map((x) => String(x.getAttribute("class")).split(" ")[0]);
    assert.deepEqual(crumb.slice(2, 4), ["c-title-btn", "c-thread-tag"], "the tag right after the chat's name");
    const left = Array.from(/** @type {any[]} */ (hd.el.querySelector(".c-left").children)).map((x) => String(x.getAttribute("class")).split(" ")[0]);
    assert.equal(left.at(-1), "c-thread", "the linked chats' chip ends the conversation's header");
    assert.deepEqual([hidden(tag), hidden(hd.briefFoot)], [true, true], "a chat that is no thread: none of it");

    hd.setThreadHead(threadHeadOf(inputs()));
    assert.equal(tag.textContent, "Thread");
    assert.deepEqual([hidden(tag), hidden(hd.briefFoot)], [false, false]);
    assert.deepEqual([hd.el.querySelector(".c-run"), hd.el.querySelector(".c-run-pill")], [null, null], "no model or account pill: the box says them");
    assert.deepEqual(texts(hd.briefFoot, ".brief-fact"), ["Edit, same as its lead", "thread/owner-gate", "Writes to the lead by letter"]);

    hd.setThreadHead(threadHeadOf(inputs({ branch: "", lead: "ask" })));
    assert.deepEqual(texts(hd.briefFoot, ".brief-fact"), ["Edit", "Writes to the lead by letter"], "no branch, and its lead's mode differs");

    hd.setThreadHead(threadHeadOf(inputs({ from: null })));
    assert.deepEqual([hidden(tag), hidden(hd.briefFoot)], [true, true]);
    assert.deepEqual(texts(hd.briefFoot, ".brief-fact"), [], "nothing left behind");
    const app = readFileSync(new URL("../src/ui/harness/app.js", import.meta.url), "utf8");
    assert.doesNotMatch(app, /onRunModel|onRunAccount/, "nor does the app hand the header a pill's press");
  });

  // (fails before: yes — rt3a: a stand-in's header said this page's model and account)
  test("the header of a thread on another machine's stand-in: its tag, its foot saying where it runs first", () => {
    const hd = header();
    hd.setThreadHead(threadHeadOf({ ...inputs(), there: { machine: { name: "Mac" }, branch: "thread/hello" } }));
    assert.deepEqual([hidden(hd.el.querySelector(".c-thread-tag")), hidden(hd.briefFoot)], [false, false]);
    assert.deepEqual(texts(hd.briefFoot, ".brief-fact"), ["Runs on Mac", "thread/hello", "Writes to the lead by letter"]);
  });

  // (fails before: yes — the chip's menu went to the starter and to each thread alone: nothing in it led to the Threads
  // pane, whose header button shows only while the pane lists one. Its chip's new shape, `archived` and `of`: fails
  // before: no — none archived, the rows it pins are the same)
  test("the linked chats' chip: its menu ends with Show in the Threads pane while the pane lists one of the chat's threads, which opens it; the starter stays the way up", () => {
    /** @type {string[]} */
    const pressed = [];
    let listed = true;
    const hd = /** @type {any} */ (createHeader({ onFork: noop, onReload: noop, onRenamed: noop, onArchived: noop, onToast: noop, getChat: () => null, threadsListed: () => listed, onShowThreads: () => pressed.push("threads") }));
    doc.document.body.append(hd.el);
    const chip = hd.el.querySelector(".c-thread");
    /** The chip's menu, opened: its rows by their kind and words, and the last row's icon; closed again by a second press. */
    const opened = () => {
      chip.dispatch("click");
      const menus = doc.document.body.querySelectorAll(".zc-menu");
      const m = menus[menus.length - 1];
      const rows = (m?.children || []).map((/** @type {any} */ r) => (r.classList.contains("zc-menu-sep") ? "—" : r.classList.contains("zc-menu-label") ? `[${r.textContent}]` : String(r.querySelector(".zc-menu-text")?.textContent)));
      const last = m?.children[m.children.length - 1];
      return { rows, last };
    };
    const close = () => chip.dispatch("click");

    hd.setThreads({ from: { id: "lead", title: "Ship remote access v2" }, started: [{ id: "t1", title: "Owner gate", of: "" }, { id: "t2", title: "Pairing sheet", of: "" }], archived: [] });
    const m = opened();
    assert.deepEqual(m.rows, ["[Thread of]", "Ship remote access v2", "—", "[Its threads]", "Owner gate", "Pairing sheet", "—", "Show in the Threads pane"]);
    assert.equal(String(m.last.querySelector(".zc-menu-ic")?.innerHTML), ICONS.panelRight, "the side pane's mark");
    m.last.dispatch("click");
    assert.deepEqual(pressed, ["threads"], "it opens the pane");

    listed = false;
    assert.deepEqual(opened().rows, ["[Thread of]", "Ship remote access v2", "—", "[Its threads]", "Owner gate", "Pairing sheet"], "the pane lists none of them (all archived): not offered");
    close();
    listed = true;
    hd.setThreads({ from: { id: "lead", title: "Ship remote access v2" }, started: [], archived: [] });
    assert.deepEqual(opened().rows, ["[Thread of]", "Ship remote access v2"], "a thread with no threads of its own: only the way up");
    close();
    const app = readFileSync(new URL("../src/ui/harness/app.js", import.meta.url), "utf8");
    assert.match(app, /\n    threadsListed: \(\) => !!paneButtons\?\.offers\("threads"\),\n    onShowThreads: \(\) => rail\.openTab\("threads"\),\n/, "offered as the pane's header button shows; the pane opened");
  });

  // (fails before: yes — the chip counted every thread the chat's agent started, archived ones too, and named them among
  // the live ones: "3 threads" while the pane listed 2; no threadsChip)
  test("the linked chats' chip counts what the Threads pane lists; its menu keeps the archived ones under their own label; a thread whose own are all archived says only whose thread it is", () => {
    const hd = /** @type {any} */ (createHeader({ onFork: noop, onReload: noop, onRenamed: noop, onArchived: noop, onToast: noop, getChat: () => null, threadsListed: () => true, onShowThreads: noop }));
    doc.document.body.append(hd.el);
    const chip = hd.el.querySelector(".c-thread");
    const words = () => hd.el.querySelector(".c-thread-words").textContent;
    /** @param {any} r  a menu's row, by its words: an item's label alone, without its desc */
    const wordsOf = (r) => (r.classList.contains("zc-menu-sep") ? "—" : r.classList.contains("zc-menu-label") ? `[${r.textContent}]` : String(r.querySelector(".zc-menu-label-line")?.textContent ?? r.querySelector(".zc-menu-text")?.textContent));
    /** The chip's menu, opened: its rows by their kind and words, and its items by their words; `close` presses the chip again. */
    const opened = () => {
      chip.dispatch("click");
      const menus = doc.document.body.querySelectorAll(".zc-menu");
      /** @type {any[]} */
      const kids = menus[menus.length - 1]?.children || [];
      return { rows: kids.map(wordsOf), item: (/** @type {string} */ label) => kids.find((r) => wordsOf(r) === label), close: () => chip.dispatch("click") };
    };
    // A lead: Owner gate and Pairing sheet live, Pairing sheet's own Pairing copy under it; Old spike archived.
    /** @type {Record<string, Partial<import("../src/ui/harness/lib/threads-pane.js").ChatNow>>} */
    const chats = {
      lead: { title: "Ship remote access v2", threads: ["t1", "t2", "t3"] },
      t1: { title: "Owner gate", threadOf: "lead", at: 3 },
      t2: { title: "Pairing sheet", threadOf: "lead", at: 2, threads: ["g1"] },
      g1: { title: "Pairing copy", threadOf: "t2", at: 1, ofWords: "Thread of Pairing sheet" },
      t3: { title: "Old spike", threadOf: "lead", archived: true },
    };
    /** @param {string} c */
    const now = (c) => (chats[c] ? /** @type {any} */ ({ listed: true, archived: false, state: "done", threads: [], at: 0, ...chats[c] }) : null);
    const read = { started: [{ id: "t1" }, { id: "t2" }, { id: "t3", archived: true }] };
    const linked = { from: null, started: [{ id: "t1", title: "Owner gate" }, { id: "t2", title: "Pairing sheet" }, { id: "t3", title: "Old spike" }] };
    const chipOf = threadsChip("lead", read, now, linked);
    assert.deepEqual(chipOf.started.map((t) => t.id), threadsUnder("lead", read, now).map((t) => t.id), "what the pane lists, in its order");
    hd.setThreads(chipOf);
    assert.equal(words(), "3 threads", "the pane's three cards, the archived one not counted");
    const m = opened();
    assert.deepEqual(m.rows, ["[Its threads]", "Owner gate", "Pairing sheet", "Pairing copy", "—", "[Archived]", "Old spike", "—", "Show in the Threads pane"]);
    assert.equal(m.item("Pairing copy")?.querySelector(".zc-menu-desc")?.textContent, "Thread of Pairing sheet", "one whose starter is not this chat says whose it is");
    assert.equal(m.item("Owner gate")?.querySelector(".zc-menu-desc"), null);
    assert.equal(String(m.item("Old spike")?.querySelector(".zc-menu-ic")?.innerHTML), ICONS.archive);
    const g = /** @type {any} */ (globalThis);
    const was = g.location;
    g.location = { hash: "" };
    try {
      m.item("Old spike").dispatch("click");
      assert.equal(g.location.hash, "#/task/t3", "an archived one still opens its chat");
    } finally {
      g.location = was;
    }

    // Pairing sheet shown, a thread whose one thread is archived: it says only whose thread it is, its menu only the way up.
    chats.g1.archived = true;
    const fromLead = { from: { id: "lead", title: "Ship remote access v2" }, started: [{ id: "g1", title: "Pairing copy" }] };
    hd.setThreads(threadsChip("t2", { started: [{ id: "g1", archived: true }] }, now, fromLead));
    assert.equal(words(), "Thread of Ship remote access v2");
    const up = opened();
    assert.deepEqual(up.rows, ["[Thread of]", "Ship remote access v2"], "as a thread's with no threads of its own");
    up.close();
    // A lead whose threads are all archived: no chip.
    hd.setThreads(threadsChip("t2", { started: [{ id: "g1", archived: true }] }, now, { from: null, started: fromLead.started }));
    assert.equal(chip.classList.contains("hidden"), true);
  });

  // (fails before: yes — the brief's card ended with its words)
  test("the brief's card ends with the thread's facts; the timeline gives every drawing of it the header's foot, the shown chat's row wearing it", () => {
    const hd = header();
    hd.setThreadHead(threadHeadOf(inputs()));
    const turn = { n: 1, turnId: 1, by: "thread", brief: { from: "lead" }, user: { role: "user", content: [briefBlock({ from: "lead", title: "Ship remote access v2", brief: "Put the owner gate on every path." })] }, final: { role: "assistant", content: [{ type: "text", text: "On it." }] } };
    const [t] = transcriptTurns({ turns: [turn] });
    const row = /** @type {any} */ (briefRow(t, { onCopy: noop, foot: hd.briefFoot }));
    const card = row.querySelector(".brief-card");
    assert.equal(card.lastElementChild, hd.briefFoot, "under the brief's words");
    assert.deepEqual(texts(card, ".brief-fact"), ["Edit, same as its lead", "thread/owner-gate", "Writes to the lead by letter"]);
    assert.equal(/** @type {any} */ (briefRow(t, { onCopy: noop })).querySelector(".brief-foot"), null, "none handed, none drawn");
    const tl = readFileSync(new URL("../src/ui/harness/conversation/timeline.js", import.meta.url), "utf8");
    assert.match(tl, /turn\.brief \? briefRow\(turn, \{ onCopy: [^\n]*, foot: cb\.briefFoot\?\.\(\) \?\? null \}\)/);
    assert.match(tl, /placeChildren\(inner, rows\);[^]{0,300}?letStripsGo\(\);\n\s+wearFoot\(\);/, "a row back from the shelf takes it again");
  });

  // (fails before: yes — a thread's box said "Ask for follow-up changes", as any chat's)
  test("the box: the thread's words while nothing runs, the running turn's while one does; a chat that is no thread's own", () => {
    const host = /** @type {any} */ (doc.document.createElement("div"));
    const c = /** @type {any} */ (createComposer(host, { onSend: () => true, onStop: noop, getChat: () => ({ chainId: "t1", turns: [{ n: 1 }] }) }));
    c.setThread(true);
    assert.equal(c.box.placeholder, THREAD_HINT);
    c.setLive(true, { kind: "loop" });
    assert.notEqual(c.box.placeholder, THREAD_HINT, "what a send does while a turn runs stays said");
    c.setLive(false, null, "done");
    assert.equal(c.box.placeholder, THREAD_HINT);
    c.setThread(false);
    assert.equal(c.box.placeholder, "Ask for follow-up changes");
  });

  // (fails before: yes — app.js painted a thread's chip alone; and painted the chip from threadsLinked, every thread
  // started counted, archived ones too)
  test("the app paints them with the linked chats, and again as the chat's settings and its place move — not the accounts or the model, the box's", () => {
    const app = readFileSync(new URL("../src/ui/harness/app.js", import.meta.url), "utf8");
    assert.match(app, /headerModule\.setThreads\(threadsChip\(String\(chat\?\.chainId \|\| ""\), chat\?\.threads, \(c\) => sidebar\.chatNow\(c\), linked\)\);\n\s+paintThreadHead\(chat\);/);
    assert.match(app, /lead: chat\?\.threads\?\.from\?\.permissions \?\? null,/, "its lead's mode, as the transcript names it");
    assert.match(app, /mode: chat\?\.view\?\.settings\?\.effective\?\.loop\?\.permissions \?\? null,/);
    // A thread on another machine's stand-in: its box says where it runs (paintStandIn), not the thread's words.
    assert.match(app, /headerModule\.setThreadHead\(head\);\n\s+composer\.setThread\(!!head && !chat\?\.remote\);\n\s+paintStandIn\(chat\);/);
    assert.match(app, /meterFollows\(chat\); paintThreadHead\(chat\);/, "the chat's settings moved: its mode");
    assert.match(app, /composer\.setAccounts\(state\.accounts\);\n\s+accountsHeard\.hand\(undefined\);/, "the accounts or the model moved: nothing of the thread's head is theirs");
    assert.match(app, /rail\.refreshInPlace\(\);\n\s+paintThreadHead\(chatOf\(state\.currentId\)\);/, "its place read: its branch");
    assert.match(app, /briefFoot: \(\) => headerModule\.briefFoot,/);
  });
});

describe("a thread of a chat on another machine, on the machine it runs on (the remote threads plan's rt3b)", () => {
  /** @type {ReturnType<typeof stubDocument>} */
  let doc;
  beforeEach(() => { doc = stubDocument(); });
  afterEach(() => {
    setThereWay(null);
    doc.restore();
  });
  const noop = () => {};
  /** The lead's machine's Filament's id, as that machine said it. */
  const MAC = "0b7e4c1a-2f3d-4e5a-9b8c-7d6e5f4a3b2c";
  /** The transcript's `threads` of a thread whose lead is on the Mac, as this machine's server names it (`threadsNamed`). */
  const read = { from: { id: "lead0001", title: "Ship remote access v2", machine: "Mac", machineId: MAC.toUpperCase() }, started: [] };
  /** Its row in the sessions list (brain.js `leadFromAgents`). */
  const row = { id: "t1", title: "Owner gate", fromAgents: { name: "Mac", lead: { chat: "lead0001", title: "Ship remote access v2" }, machineId: MAC } };
  const lead = { id: "lead0001", title: "Ship remote access v2", machine: { id: MAC, name: "Mac" } };
  /** @param {any} el @param {string} sel */
  const all = (el, sel) => /** @type {any[]} */ (Array.from(el.querySelectorAll(sel)));

  // (fails before: yes — its row and its header said "From Mac's agents", and its transcript named no lead: no Thread tag)
  test("its words: the left bar's and the header's 'Thread of <lead> on <machine>'; its linked chats name that lead there, from the read or from the list, and it is a thread here", () => {
    assert.equal(fromAgentsWords(row), "Thread of Ship remote access v2 on Mac");
    assert.equal(fromAgentsWords({ fromAgents: { name: null, lead: { chat: "x", title: "" } } }), "Thread of a chat on another machine");
    assert.equal(fromAgentsWords({ fromAgents: { name: "Mac" } }), "From Mac's agents", "their chat started with no lead");
    assert.deepEqual(threadsLinked("t1", read, [row]).from, lead, "from the transcript's read");
    assert.deepEqual(threadsLinked("t1", null, [row]).from, lead, "from the list's row, before the read");
    assert.deepEqual(threadsLinked("t1", { from: { id: "lead0001", title: "", machine: "" } }, []).from, { id: "lead0001", title: "a chat", machine: { id: "", name: "another machine" } }, "none named: said so");
    // A thread here: its tag, how it asks — no lead's mode is read here.
    const head = threadHeadOf(inputs({ from: lead, lead: null }));
    assert.deepEqual([head?.asks, head?.there], ["Edit", undefined]);
  });

  // (fails before: yes — the header's chip said nothing of it, or opened its lead's id as a chat of this machine's)
  test("the header's chip: 'Thread of <lead> on <machine>'; its row says where and opens it there through the page's way, never here; greyed where the page has none", async () => {
    const hd = /** @type {any} */ (createHeader({ onFork: noop, onReload: noop, onRenamed: noop, onArchived: noop, onToast: noop, getChat: () => null }));
    doc.document.body.append(hd.el);
    const chip = hd.el.querySelector(".c-thread");
    hd.setThreads(threadsChip("t1", read, () => null, threadsLinked("t1", read, [row])));
    assert.equal(hd.el.querySelector(".c-thread-words").textContent, "Thread of Ship remote access v2 on Mac");
    assert.equal(chip.title, "A thread the agent of “Ship remote access v2” on Mac started: open one");
    /** The chip's menu, opened: the lead's row. */
    const leadRow = () => {
      chip.dispatch("click");
      const menus = all(doc.document.body, ".zc-menu");
      return /** @type {any[]} */ (menus[menus.length - 1]?.children || []).find((r) => r.querySelector(".zc-menu-desc")?.textContent === "On Mac");
    };
    assert.equal(leadRow()?.hasAttribute("disabled"), true, "no way to the Mac from this page: named, greyed");
    chip.dispatch("click");
    /** @type {any[]} */
    const went = [];
    setThereWay((m, chat) => (went.push([m, chat]), true));
    const g = /** @type {any} */ (globalThis);
    const was = g.location;
    g.location = { hash: "" };
    try {
      const r = leadRow();
      assert.equal(r?.hasAttribute("disabled"), false);
      r.dispatch("click");
      await new Promise((ok) => setImmediate(ok));
      assert.deepEqual(went, [[{ id: MAC, name: "Mac" }, "lead0001"]], "opened on the Mac");
      assert.equal(g.location.hash, "", "never as a chat of this machine's");
    } finally {
      g.location = was;
    }
  });

  // (fails before: yes — the brief's card linked its lead's id as a chat here, which greyed as not kept once pressed)
  test("the brief's card names its lead with its machine: a press opens it there through the page's way, said where it did not; where the page has none, its name says where it is; never a link to a chat here", async () => {
    const turn = { n: 1, turnId: 1, by: "thread", brief: { from: "lead0001" }, user: { role: "user", content: [briefBlock({ from: "lead0001", title: "Ship remote access v2", brief: "Say hello." })] } };
    const [t] = transcriptTurns({ turns: [turn], threads: read });
    assert.deepEqual(/** @type {any} */ (t).brief, { from: "lead0001", title: "Ship remote access v2", text: "Say hello.", machine: { id: MAC, name: "Mac" } });
    const words = /** @type {any} */ (briefRow(t, { onCopy: noop }));
    assert.equal(words.querySelector("a.ref-chip"), null, "no link to a chat of this machine's");
    assert.deepEqual([".brief-who", ".is-there", ".brief-on"].map((s) => words.querySelector(s)?.textContent), ["Brief from", "Ship remote access v2", "on Mac"], "Brief from <lead> on <machine>");
    const named = words.querySelector(".is-there");
    assert.deepEqual([named.tagName, named.textContent, named.getAttribute("title")], ["SPAN", "Ship remote access v2", "Ship remote access v2 is a chat on Mac: open it there"]);
    /** @type {any[]} */
    const went = [];
    let opens = true;
    setThereWay((m, chat) => (went.push([m.id, chat]), opens));
    const link = /** @type {any} */ (briefRow(t, { onCopy: noop })).querySelector(".is-there");
    assert.deepEqual([link.tagName, link.querySelector("a"), link.getAttribute("title")], ["BUTTON", null, "Open Ship remote access v2 on Mac, where it is"]);
    link.dispatch("click");
    await new Promise((ok) => setImmediate(ok));
    assert.deepEqual(went, [[MAC, "lead0001"]]);
    // The window keeps no Mac: the toast says so.
    /** @type {string[]} */
    const said = [];
    opens = false;
    await openChatThere(lead.machine, "lead0001", "Ship remote access v2", { say: (m) => void said.push(m) });
    assert.deepEqual(said, ["Mac is not in this window: Ship remote access v2 did not open. Open it on Mac"]);
    // Its machine's id not known (a machine that said none): its name alone, whatever the page's way.
    const unknown = transcriptTurns({ turns: [turn], threads: { from: { ...read.from, machineId: undefined } } })[0];
    assert.equal(/** @type {any} */ (briefRow(unknown, { onCopy: noop })).querySelector(".is-there").tagName, "SPAN");
  });

  // (fails before: yes — a rule its lead keeps it to said "lead" and offered a Forget the server refuses)
  test("the permission switch names a rule its lead keeps it to as kept by its lead on that machine, with no Forget", () => {
    /** @type {any[][]} */
    const menus = [];
    const sw = createModeSwitch({ onForget: noop }, { h: /** @type {any} */ (fakeH), drawIn: fakeDrawIn, menu: /** @type {any} */ ((/** @type {any[]} */ items) => { menus.push(items); return { el: fakeH("div"), close() {} }; }) });
    sw.setRules([
      { tool: "bash", pattern: "rm *", verdict: "deny", from: "lead", on: "Mac" },
      { tool: "bash", pattern: "git push", verdict: "ask", from: "lead", on: "" },
      { tool: "bash", pattern: "npm test", verdict: "allow", from: "session" },
    ]);
    /** @type {any} */ (sw.el).dispatch("click");
    const items = menus.at(-1) || [];
    const drawn = items.slice(items.findIndex((i) => i.type === "label" && i.label === "Remembered rules") + 1).map((i) => i.node);
    assert.deepEqual(drawn.map((n) => textOf(n)), [
      "Never runs |rm *|Kept by its lead on Mac",
      "Asks before running |git push|Kept by its lead on another machine",
      "Runs |npm test| without asking|Set for this session|Forget",
    ]);
  });
});

describe("a thread's lead's mode in a running Filament", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-thread-head-"));
  before(async () => {
    up = await fakeUpstream(async () => anthropicReply("ON IT", { model: "brain-model" }));
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  // (fails before: yes — the transcript named a thread's lead by its id and title alone)
  test("the transcript names its lead's permission mode in force, as it stands at each read; its lead's own names none", async () => {
    const sessions = /** @type {any} */ (shim.app).sessions;
    const lead = sessions.create({ cwd: root, model: "agent/brain-model", title: "Ship remote access v2", preset: "plain", settings: { loop: { permissions: "ask" } } });
    const t = sessions.create({ cwd: root, model: "agent/brain-model", title: "Owner gate", preset: "plain", settings: { loop: { permissions: "ask" } }, thread: lead.id });
    const read = async (/** @type {string} */ id) => (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json());
    assert.deepEqual((await read(t.id)).threads?.from, { id: lead.id, title: "Ship remote access v2", permissions: "ask" });
    const r = await shim.api(`/api/sessions/${encodeURIComponent(lead.id)}/settings`, { method: "PATCH", body: { patch: { loop: { permissions: "edit" } } }, headers: { "content-type": "application/json" } });
    assert.equal(r.status, 200);
    assert.equal((await read(t.id)).threads?.from?.permissions, "edit", "its lead's mode moved: the next read says so");
    assert.equal("permissions" in ((await read(lead.id)).threads?.from || {}), false, "the lead is no thread: no starter, no mode");
  });
});

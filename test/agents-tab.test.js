// @ts-check
// The Agents tab (HarnessV4_Tasks U13-D5, W2): one list of everyone working for the chat — your agents and its flows,
// Done newest first with Earlier folding the oldest, the threads this chat started as a line — and one badge for
// everyone working for the chat. Teams became orchestrators (the plan's p8): an older chat's team on the side stays a
// row under its chat in the sidebar.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Archive } from "../src/services/memory/archive.js";
import { MemoryBrain } from "../src/memory-brain.js";
import { SIDE_ROWS_MOST, sideChatsUnder } from "../src/ui/harness/lib/labels.js";
import { localDay } from "../src/services/daily-usage.js";
import { agentsBadge, mineAtWork, sideGroups, withTeams } from "../src/ui/harness/lib/side.js";
import { createSideView, LIST_LINE, NO_THREADS } from "../src/ui/harness/views/side.js";
import { fakeH, textOf } from "./helpers/fake-dom.js";
import { agentRow, menuRows, NOW, sideIO, sideSeams } from "./helpers/side-view.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** Every node under `n` that `pred` picks. @param {any} n @param {(x: any) => boolean} pred @param {any[]} [out] @returns {any[]} */
const all = (n, pred, out = []) => {
  if (n && typeof n === "object") {
    if (pred(n)) out.push(n);
    for (const k of n.kids || []) all(k, pred, out);
  }
  return out;
};
/** @param {any} n @param {string} cls */
const byClass = (n, cls) => all(n, (x) => String(x.attrs?.class || "").split(/\s+/).includes(cls));
/** @param {any} n @param {string} cls @returns {any} */
const one = (n, cls) => byClass(n, cls)[0];
/** The list's rows in order: each one's id, or a part's title. @param {any} el */
const listOf = (el) => all(one(el, "sd-groups"), (x) => !!x.attrs?.["data-id"] || String(x.attrs?.class || "").includes("sd-group ")).map((x) => x.attrs["data-id"] || `# ${textOf(one(x, "sd-group-title"))} ${textOf(one(x, "sd-group-n"))}`.trimEnd());

describe("the Agents tab's badge", () => {
  // (fails before: yes — U13-D5: two tabs, two badges: the Sub Agents tab's count of your agents, the Team tab's of its crew)
  test("one badge: your agents at work and the chat's flows — orange while any asks you; else the answers not yet opened", () => {
    const none = { works: 0, asks: 0 };
    assert.equal(agentsBadge(null, none), null);
    assert.deepEqual(agentsBadge({ text: "2", dot: "works", words: "2 new answers" }, none), { text: "2", dot: "works", words: "2 new answers" }, "nobody at work: the answers you have not opened");
    assert.deepEqual(agentsBadge(null, { works: 2, asks: 1 }), { text: "2", dot: "asks", words: "an agent asks you · 1 working" });
    assert.deepEqual(agentsBadge(null, { works: 1, asks: 0 }, { works: 1, asks: 1 }), { text: "3", dot: "asks", words: "1 working · a workflow waits for you · a workflow runs" });
    const asking = { progress: { asking: { kind: "question", question: "Which?" } } };
    assert.deepEqual(mineAtWork([
      agentRow("a1", { status: "running" }),
      agentRow("a2", { status: "running", origin: "agent" }),
      agentRow("a3", { status: "running", origin: "self" }),
      agentRow("a4", { status: "running", origin: "self", ...asking }),
      agentRow("a5", { status: "running", ...asking }),
      agentRow("w1", { status: "running", team: { key: "builders", team: "builders", role: "builder" } }),
      agentRow("a6"),
    ]), { works: 3, asks: 2 }, "yours at work, and one that started by itself only while it asks you; none of your agent's own, nor an older chat's team crew");
  });
});

describe("the Agents tab: the list", () => {
  /** @param {Record<string, any>} [over] */
  function viewOf(over = {}) {
    const io = sideIO({ ...over });
    const s = sideSeams();
    const view = createSideView(/** @type {any} */ (io), { h: fakeH, place: (p, k) => p.replaceChildren(...k), ...s.seams });
    const chat = /** @type {any} */ ({ id: "chat-1", chainId: "c1", turns: [] });
    return { io, view, chat, ...s, el: view.el };
  }

  // (fails before: yes — U13-D5: the list had no head; the owner's of 12-04, design artifact agents-tab-redrawn-bryh: its
  // title was a sentence over a line of its own, now Agents, both in its tooltip)
  test("the list's head says who it is; nobody yet, New agent", () => {
    const { view, chat, el } = viewOf();
    view.paint(chat);
    assert.deepEqual([textOf(one(el, "sd-list-title")), one(el, "sd-list-title").attrs.title, textOf(one(el, "sd-list-sum"))], ["Agents", LIST_LINE, ""], "nobody: no count beside it");
    assert.equal(LIST_LINE, "The agents you or your agent asked, and those on their own.");
    assert.deepEqual([textOf(one(el, "sd-none")), listOf(el)], [NO_THREADS, []]);
  });

  // (fails before: yes — the owner's 10-24: "the sorting order of the agents … is not right, i ran an agent few hours
  // ago … hard to find even though that was the last agent i ran": nine older teams stood at the head of Done, and
  // only the agents folded under Earlier, so the newest agent was the tenth row)
  test("Done is newest first, agents and flows together; Earlier folds the oldest of them", () => {
    const H = 3_600_000;
    const ran = (/** @type {number} */ ago) => [{ description: "asked", startedAt: NOW - ago, endedAt: NOW - ago + 60_000, spentUsd: 0.02, delivery: "held" }];
    const older = Array.from({ length: 9 }, (_, i) => agentRow(`a${i + 1}`, { startedAt: NOW - (6 + i) * H, exchanges: ran((6 + i) * H) }));
    const rows = [...older, agentRow("old", { startedAt: NOW - 30 * H, exchanges: ran(30 * H) }), agentRow("designer", { startedAt: NOW - 3 * H, exchanges: ran(3 * H) }), agentRow("asked-again", { startedAt: NOW - 40 * H, exchanges: [...ran(40 * H), ...ran(6.5 * H)] })];
    const { view, chat, el, menus } = viewOf({ rows: () => rows });
    view.paint(chat);
    assert.deepEqual(listOf(el), ["# Done 12", "designer", "a1", "asked-again", "a2", "a3", "a4"],
      "the agent run last on top; one asked again by its newest question; six shown, the oldest six under Earlier");
    assert.equal(textOf(one(el, "sd-earlier")), "Earlier · 6");
    one(el, "sd-earlier").dispatch("click");
    assert.deepEqual(listOf(el).slice(7), ["a5", "a6", "a7", "a8", "a9", "old"]);
    one(el, "sd-threads").dispatch("click");
    assert.deepEqual(menuRows(menus.at(-1)).slice(0, 3).map((r) => r[1]), ["New agent", "Done", "Builder: asked"], "narrow, the bar's menu in the same order");
    // The groups' order alone, with a flow: by when it started, else when it was drawn.
    const two = [rows.find((r) => r.id === "designer"), rows.find((r) => r.id === "asked-again")];
    const groups = withTeams(sideGroups(two, []), [{ id: "team:flow:f1", way: "flow", group: "done", key: "", name: "Flow", tag: "flow", task: "a flow", fact: "", tone: "ok", at: NOW - 2 * H, crew: [], crewIds: [], look: { icon: "waypoints", tone: "cyan" } }], (r) => String(r.id));
    assert.deepEqual(groups[0].entries.map((e) => ("item" in e ? e.item.id : e.row.id)), ["team:flow:f1", "designer", "asked-again"]);
  });

  // (fails before: yes — the owner's of 12-02: threads stay chats of their own, and the tab that lists everyone working
  // for the chat said nothing of the threads its agent started)
  test("the threads this chat started: a quiet line under the list's words while nobody works here, at the foot after the rows otherwise; pressed, it opens the Threads pane; it follows the page's count and goes with the last thread", () => {
    const TIP = "The Threads pane beside the chat: a card for each thread, with its state and its last letter";
    /** @type {{ words: string, title: string } | null} */
    let line = { words: "This chat also has 3 threads · 1 needs you", title: `${TIP}. Tests needs you` };
    /** @type {any[]} */
    let rows = [];
    /** @type {string[]} */
    const opened = [];
    const { view, chat, el, menus } = viewOf({ rows: () => rows, chatThreads: () => line, openChatThreads: () => void opened.push("threads") });
    /** The list's parts in order: a row by its id, else by its class. */
    const parts = () => one(el, "sd-groups").kids.map((/** @type {any} */ k) => k.attrs?.["data-id"] || k.attrs?.class);
    view.paint(chat);
    assert.deepEqual(parts(), ["sd-none", "sd-chat-threads"], "nobody at work here: under the list's words");
    const pointer = one(el, "sd-chat-threads");
    assert.deepEqual([pointer.tag, pointer.attrs.type, textOf(pointer), pointer.attrs.title], ["button", "button", "This chat also has 3 threads · 1 needs you", `${TIP}. Tests needs you`],
      "a line, keyboard-reachable, its tip saying what it opens");
    pointer.dispatch("click");
    assert.deepEqual(opened, ["threads"]);

    rows = [agentRow("a1")];
    line = { words: "This chat also has 4 threads", title: TIP };
    view.paint(chat);
    assert.deepEqual(parts(), ["sd-group is-done", "a1", "sd-chat-threads"], "after the rows");
    assert.equal(one(el, "sd-chat-threads"), pointer, "the same line, drawn again in place");
    assert.deepEqual([textOf(pointer), pointer.attrs.title], ["This chat also has 4 threads", TIP]);
    // Narrow, the list's menu ends with it.
    one(el, "sd-threads").dispatch("click");
    assert.deepEqual(menuRows(menus.at(-1)).slice(-2), [["separator", ""], ["item", "This chat also has 4 threads"]]);
    assert.equal(menus.at(-1).items.at(-1).desc, TIP);
    menus.at(-1).items.at(-1).onClick();
    assert.deepEqual(opened, ["threads", "threads"]);

    line = null;
    view.paint(chat);
    assert.deepEqual(parts(), ["sd-group is-done", "a1"], "its last thread gone, archived or detached: no line");
    one(el, "sd-threads").dispatch("click");
    assert.deepEqual(menuRows(menus.at(-1)).at(-1), ["radio", "Builder: Job a1", false], "the menu ends with the list's last row");
  });

  // (fails before: no — a host that opens no Threads pane is offered no line, which it never was)
  test("a host that opens no Threads pane draws no line, whatever it counts", () => {
    const { view, chat, el } = viewOf({ chatThreads: () => ({ words: "This chat also has 1 thread", title: "" }) });
    view.paint(chat);
    assert.equal(one(el, "sd-chat-threads"), undefined);
  });
});

// An older chat's team on the side stays under its chat's row, read-only, its chat kept (the plan's p8, Teams became
// orchestrators: no chat a person had disappears).
describe("the sidebar: an older chat's team on the side under its chat's row", () => {
  // (fails before: yes — U13-D5: a team's chat was in no list of the sidebar; the sessions list said nothing of the
  // chat it works for)
  test("a team chat's row names its team and the chat it works for; a chat of yours has no such field", () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-sidechats-"));
    const archive = new Archive({ file: join(dir, "a.db") });
    try {
      /** @type {any} */
      const brain = new MemoryBrain(/** @type {any} */ ({ archive, getConfig: () => ({}) }));
      const main = archive.chainForKey("main", { cwd: "H:\\p", client: "harness" });
      const team = archive.chainForKey("team", { cwd: "H:\\p", client: "harness", kind: "team" });
      archive.link(team.id, main.id, "beside");
      archive.mergeMeta(team.id, { beside: { team: "bug-hunter", name: "Bug Hunter", ask: "find bugs" } });
      const loose = archive.chainForKey("loose", { cwd: "H:\\p", client: "harness", kind: "team" });
      const rows = brain.sessions("", { limit: 20, kinds: ["team"] });
      assert.deepEqual(rows.find((r) => r.id === team.id).beside, { main: main.id, name: "Bug Hunter" });
      assert.equal(rows.find((r) => r.id === loose.id).beside, null, "a team chat with no word of where it works");
      assert.equal(Object.hasOwn(brain.sessions("", { limit: 20 }).find((r) => r.id === main.id), "beside"), false);
      brain.stop();
    } finally {
      archive.close();
      removeTreeSync(dir);
    }
  });

  // (fails before: yes — U13-D5)
  test("under each chat: its teams at work or asking first, then the newest; one that ended stays the day it ran; three at most", () => {
    const today = localDay();
    const row = (/** @type {string} */ id, /** @type {string} */ main, /** @type {string} */ name, when = today) => ({ id, kind: "team", when, beside: { main, name } });
    const marks = { running: new Set(["t2"]), paused: new Set(["t3"]), errored: new Set(["t4"]) };
    const under = sideChatsUnder([row("t1", "c1", "Verifier"), row("t2", "c1", "Bug Hunter"), row("t3", "c1", "Architect"), row("t4", "c1", "Methodical"), row("t5", "c2", "Bug Hunter", "2020-01-01"), row("t6", "c2", "Verifier", "2020-01-01"), { id: "t7", kind: "team", beside: null }], { ...marks, running: new Set(["t2", "t6"]) });
    assert.deepEqual((under.get("c1") || []).map((x) => [x.s.id, x.name, x.state, x.words]), [["t2", "Bug Hunter", "works", "working"], ["t3", "Architect", "asks", "asks you"], ["t1", "Verifier", "done", "done"]],
      `${SIDE_ROWS_MOST} at most: the stopped one of today gives way`);
    assert.deepEqual((under.get("c2") || []).map((x) => [x.s.id, x.state]), [["t6", "works"]], "an old one stays while it works");
    assert.equal(SIDE_ROWS_MOST, 3);
    const stopped = sideChatsUnder([row("t4", "c3", "Methodical")], marks).get("c3");
    assert.deepEqual(stopped?.map((x) => [x.state, x.words]), [["stopped", "stopped"]]);
    // (fails before: yes — a team whose lead a restart cut off, or the person stopped, said done)
    const cut = sideChatsUnder([row("t8", "c4", "Bug Hunter")], { ...marks, stopped: new Set(["t8"]) }).get("c4");
    assert.deepEqual(cut?.map((x) => [x.state, x.words]), [["stopped", "stopped"]]);
  });

  // (fails before: yes — U13-D5; the sidebar draws with the page's own document, so its wiring is read from its source)
  test("the sidebar reads the team chats beside its list and draws each chat's under its row, in every layout", () => {
    const src = readFileSync(new URL("../src/ui/harness/sidebar.js", import.meta.url), "utf8");
    // Kept to the one project of an IDE's window (`inScopeRead`), its teams alone.
    assert.match(src, /q \|\| showArchived \? null : api\(inScopeRead\("\/memory\/sessions\?limit=100&kind=team"\)\)\.catch\(\(\) => null\),/);
    // One whose lead asks you stands in Now instead (the Designer's of 10-27: one chat, one place).
    // Its threads follow (thread-ui.test.js), each a chat's rows of its own.
    assert.match(src, /const rowsOf = \(s, o = \{\}\) => \{\n\s*const id = String\(s\.id\);\n(?:\s*const [^\n]*\n)*\s*return \[\n\s*sessionRow\(s, o\),\n\s*\.\.\.\(under\.get\(id\) \|\| \[\]\)\.filter\(\(x\) => !now\.stands\(String\(x\.s\.id\)\)\)\.map\(sideRow\),\n\s*\.\.\.\(!threads\.length/);
    assert.equal((src.match(/\.flatMap\(\(s\) => rowsOf\(s/g) || []).length, 4, "pinned and the timeline, in both layouts");
    assert.match(src, /h\("span", \{ class: "sess-title" \}, `↳ \$\{x\.name\}`\), h\("span", \{ class: "row-side" \}, "side"\)/);
    // Its handlers are its draw's, which the sidebar drawn again in place carries (the owner's of 11-01).
    assert.match(src, /if \(chat\) cb\.onSelectChat\(chat\.id\); else cb\.onOpen\(s\);\n\s*\},\n\s*onkeydown: [^]*?\n\s*\},\n\s*h\("span", \{ class: "row-lead" \}, lead\)/, "pressed, the team's own chat opens");
  });
});

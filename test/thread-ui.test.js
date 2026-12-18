// @ts-check
// A thread in the page (core/threads.js; the plan of 11-11, its th4): the brief its starter's agent wrote stands as a card
// of its own under who wrote it, with the way to that chat — never the person's bubble; the sidebar draws each thread
// under the chat that started it, or with its byline where it stands apart; the header's pill names the linked chats and
// opens each; the thread call's row names the thread, its model and where it works, its link opening it.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stubDocument } from "./helpers/dom-stub.js";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { BRIEF_HEAD as CORE_BRIEF_HEAD, BRIEF_END as CORE_BRIEF_END, briefBlock, briefWords } from "../src/core/threads.js";
import { askLine } from "../src/core/messages.js";
import { argSummary } from "../src/app/agent/tools.js";
import { BRIEF_HEAD, BRIEF_END, transcriptTurns } from "../src/ui/harness/conversation/history.js";
import { againOf, firstMessageName, threadOfWords, threadParent, threadPlaces, threadsLinked, threadsNested, wordsAgain } from "../src/ui/harness/lib/labels.js";
import { personTextAt } from "../src/services/memory/brain.js";
import { briefRow } from "../src/ui/harness/conversation/turn.js";
import { threadRow, threadWhere } from "../src/ui/harness/conversation/tools/render.js";
import { startedWords } from "../src/app/agent/thread-tool.js";

const ids = (/** @type {any[]} */ rows) => rows.map((r) => r.id);

describe("the sidebar's threads, as labels.js places them", () => {
  // (fails before: yes — labels.js had no threadsNested; a thread stood as any chat, by its time alone)
  test("each thread under the chat that started it, in the list's order; one whose starter the list lacks stands apart", () => {
    const rows = [
      { id: "readme" },
      { id: "tokens", threadOf: "login" },
      { id: "login" },
      { id: "advisor", threadOf: "login" },
      { id: "second", threadOf: "advisor" },
      { id: "far", threadOf: "elsewhere" },
    ];
    const { top, under } = threadsNested(rows);
    assert.deepEqual(ids(top), ["readme", "login", "far"], "a thread drawn before its starter by time goes under it all the same");
    assert.deepEqual(ids(under.get("login") || []), ["tokens", "advisor"]);
    assert.deepEqual(ids(under.get("advisor") || []), ["second"], "a thread's thread under the thread");
    assert.equal(under.has("elsewhere"), false);
  });

  // (fails before: yes — no nesting at all)
  test("a loop of links never hides its chats: each stands in the list", () => {
    const { top, under } = threadsNested([{ id: "a", threadOf: "b" }, { id: "b", threadOf: "a" }, { id: "c", threadOf: "c" }]);
    assert.deepEqual(ids(top), ["a", "b", "c"]);
    assert.equal(under.size, 0);
  });

  // (fails before: yes — a thread whose starter was archived alone stood on its own at the list's top, "Thread of another
  // chat", away from the lead it works for; the list said nothing of the chat above it)
  test("a thread whose starter is archived stands under the nearest chat above it the list holds, its byline naming the starter; with none held, on its own", () => {
    const rows = [
      { id: "lead", title: "Ship remote access v2" },
      { id: "kid", threadOf: "mid", threadUnder: "lead", threadOfName: "Pairing" },
      { id: "grand", threadOf: "kid" },
      { id: "far", threadOf: "gone", threadUnder: "also-gone", threadOfName: "Old work" },
    ];
    const holds = (/** @type {string} */ id) => rows.some((r) => r.id === id);
    assert.deepEqual([threadParent(rows[1], holds), threadParent(rows[2], holds), threadParent(rows[3], holds), threadParent(rows[0], holds)], ["lead", "kid", null, null]);
    assert.equal(threadParent({ threadOf: "mid", threadUnder: "lead" }, (id) => id === "mid"), "mid", "its starter held: under it, whatever is above");
    const { top, under } = threadsNested(rows);
    assert.deepEqual(ids(top), ["lead", "far"]);
    assert.deepEqual(ids(under.get("lead") || []), ["kid"], "under the lead, its starter archived");
    assert.deepEqual(ids(under.get("kid") || []), ["grand"], "and its own under it");
    const at = threadPlaces(top, under);
    assert.deepEqual([at.get("kid"), at.get("grand")], [{ lead: "lead", step: 1, deep: true }, { lead: "lead", step: 2, deep: false }], "its byline shows: drawn under another chat than its starter");
    assert.equal(threadOfWords(rows[1], rows), "Thread of Pairing", "its archived starter named, as the list's row names it");
    assert.equal(threadOfWords(rows[3], rows), "Thread of Old work");
    assert.equal(threadOfWords({ threadOf: "lead", threadOfName: "Stale" }, rows), "Thread of Ship remote access v2", "a chat the list holds is named as the list names it");
    const bar = readFileSync(new URL("../src/ui/harness/sidebar.js", import.meta.url), "utf8");
    assert.match(bar, /const standsUnder = \(s\) => threadParent\(s, \(id\) => listedWhole\.has\(id\)\);/, "the left bar's index of each chat's threads, Now's groups and the pane's by the same rule");
    assert.match(bar, /const up = s \? standsUnder\(s\) : null;/);
  });

  // (fails before: yes — labels.js had no threadOfWords)
  test("a thread apart says whose, named as the list names that chat; any other chat says nothing", () => {
    const sessions = [{ id: "login", title: "Build the login flow" }, { id: "untitled", title: null, preview: "Fix the tests" }];
    assert.equal(threadOfWords({ threadOf: "login" }, sessions), "Thread of Build the login flow");
    assert.equal(threadOfWords({ threadOf: "untitled" }, sessions), "Thread of Fix the tests");
    assert.equal(threadOfWords({ threadOf: "gone" }, sessions), "Thread of another chat");
    assert.deepEqual([threadOfWords({}, sessions), threadOfWords(null, sessions)], ["", ""]);
  });

  // (fails before: yes — sidebar.js drew every chat by its time, its threads among them)
  test("the bar nests a list's threads in each of its lists, and the row knows how deep it stands", () => {
    const bar = readFileSync(new URL("../src/ui/harness/sidebar.js", import.meta.url), "utf8");
    assert.match(bar, /nestThreads\(home\)\.flatMap\(\(s\) => rowsOf\(s\)\)/, "a project's chats at home");
    assert.match(bar, /nestThreads\(pinned\)/, "Pinned");
    assert.match(bar, /for \(const s of nestThreads\(rest\)\) \{/, "the list by time");
    assert.match(bar, /const threads = threadsUnder\.get\(id\) \|\| \[\];/, "a chat's rows end with its threads'");
    assert.match(bar, /const at = threadAt\.get\(String\(s\.id\)\) \|\| null;/, "a row's patch keeps its step");
    // (fails before: yes — the review of th4: a nested row had no name of what it is, and a deep thread's row ran off the
    // bar) Its steps stand in a group named for whose threads they are, two steps at most (thread-fold.test.js).
    assert.match(bar, /class: `row-threads\$\{step \? " is-step2" : ""\}`, "data-key": `threads:\$\{id\}`, role: "group", "aria-label": `Threads of \$\{labelOf\(s, chatFor\(s\)\)\}`/);
    assert.match(readFileSync(new URL("../src/ui/harness.css", import.meta.url), "utf8"), /\.row-threads\.is-step2 > \.sess-row\.is-thread \{ padding-left: 54px; \}/);
  });
});

describe("the header's chip of linked chats", () => {
  // (fails before: yes — the review of th4: the chip read the sessions list alone, which holds the newest 100 chats that
  // a search or Show archived narrows, so a thread's starter beyond them read "another chat" and its threads none. Its
  // pin of the paint: fails before: yes — the chip took threadsLinked whole, archived threads counted)
  test("from the transcript's threads, the list adding a thread started since and naming each as it is now", () => {
    const read = { from: { id: "login", title: "Build the login flow" }, started: [{ id: "old", title: "An old thread" }] };
    assert.deepEqual(threadsLinked("advisor", read, []), { from: { id: "login", title: "Build the login flow" }, started: [{ id: "old", title: "An old thread" }] }, "the list holds none of them");
    const sessions = [{ id: "new", threadOf: "advisor", title: "Started since" }, { id: "login", title: "Login, renamed" }, { id: "old", title: null, preview: "Its first words" }];
    assert.deepEqual(threadsLinked("advisor", read, sessions), {
      from: { id: "login", title: "Login, renamed" },
      started: [{ id: "new", title: "Started since" }, { id: "old", title: "Its first words" }],
    });
    assert.deepEqual(threadsLinked("t", null, [{ id: "t", threadOf: "s" }]), { from: { id: "s", title: "another chat" }, started: [] }, "no read yet: the list's word");
    assert.deepEqual(threadsLinked(null, read, sessions), { from: null, started: [] });
    const app = readFileSync(new URL("../src/ui/harness/app.js", import.meta.url), "utf8");
    assert.match(app, /chat\.threads = tr\.threads \|\| null;/);
    assert.match(app, /const linked = threadsLinked\(chat\?\.chainId, chat\?\.threads, state\.sessions \|\| \[\]\);\n\s+headerModule\.setThreads\(threadsChip\(String\(chat\?\.chainId \|\| ""\), chat\?\.threads, \(c\) => sidebar\.chatNow\(c\), linked\)\);/);
  });

  // (fails before: yes — the review of th4: beside the views, whose box never gives up its width, the chip cut the title)
  test("its own item after the views, a menu button named by its words", () => {
    const header = readFileSync(new URL("../src/ui/harness/header.js", import.meta.url), "utf8");
    assert.match(header, /class: "c-thread hidden", type: "button", "aria-haspopup": "menu",/);
    assert.match(header, /threadEl\.setAttribute\("aria-label", said\);/);
  });
});

describe("a thread's brief in its chat", () => {
  const brief = "You review each diff I send.\n\n- correctness first\n- then tests";
  const turn = {
    n: 1,
    turnId: 1,
    user: { role: "user", content: [briefBlock({ from: "b1lct1fa", title: "Build the login flow", brief })] },
    by: "thread",
    brief: { from: "b1lct1fa" },
    final: { role: "assistant", content: [{ type: "text", text: "Ready." }] },
  };

  // (fails before: yes — the page drew the brief as the person's own message, Filament's block and all)
  test("the turn carries the brief: who sent it, that chat's title as the block named it, and the agent's words alone", () => {
    assert.equal(BRIEF_HEAD, CORE_BRIEF_HEAD, "the page reads the head the server writes");
    const [t] = transcriptTurns({ turns: [turn] });
    assert.deepEqual(t.brief, { from: "b1lct1fa", title: "Build the login flow", text: brief });
    assert.equal(firstMessageName([t], () => true), "", "a brief names no chat");
    // (fails before: yes — the review of th4, and the demo's card that said "Brief from untitled": the block names the
    // starter as it was when its agent wrote the brief)
    const now = transcriptTurns({ turns: [turn], threads: { from: { id: "b1lct1fa", title: "Login, renamed" }, started: [] } })[0];
    assert.equal(now.brief?.title, "Login, renamed", "named as it is now");
    const blank = { ...turn, user: { role: "user", content: [briefBlock({ from: "b1lct1fa", title: "", brief })] } };
    assert.equal(transcriptTurns({ turns: [blank] })[0].brief?.title, "", "never the block's 'untitled': the card says 'another chat'");
  });

  // (fails before: yes — turn.js had no briefRow)
  test("drawn as a card of its own: 'Brief from' the starter's link, the words read as a reply's, Copy and no Rewind", () => {
    const doc = stubDocument();
    try {
      let copied = 0;
      const [t] = transcriptTurns({ turns: [turn] });
      const row = /** @type {any} */ (briefRow(t, { onCopy: () => copied++ }));
      assert.equal(row.classList.contains("is-brief"), true);
      assert.equal(row.querySelector(".u-bubble"), null, "never the person's bubble");
      assert.equal(row.querySelector(".brief-who")?.textContent, "Brief from");
      const link = row.querySelector("a.ref-chip");
      assert.deepEqual([link?.getAttribute("data-chat"), link?.textContent], ["b1lct1fa", "Build the login flow"]);
      assert.match(String(row.querySelector(".brief-text")?.innerHTML), /<li>correctness first<\/li>/, "its list drawn as a list");
      assert.equal(row.querySelector(".u-rewind"), null);
      row.querySelector(".u-act")?.dispatch("click");
      assert.equal(copied, 1);
    } finally {
      doc.restore();
    }
  });

  // (fails before: yes — the timeline drew every message it did not know with userRow)
  test("the timeline draws the brief's row, and clamps a long one as a long message", () => {
    const tl = readFileSync(new URL("../src/ui/harness/conversation/timeline.js", import.meta.url), "utf8");
    assert.match(tl, /turn\.brief \? briefRow\(turn, /);
    assert.match(tl, /querySelector\?\.\("\.u-bubble, \.brief-text"\)/);
    // (fails before: yes — the review of th4: the rail's preview of the turn opened with Filament's block)
    assert.match(tl, /query: \(t\.brief \? String\(t\.brief\.text \|\| ""\) : t\.userText \|\| ""\)\.slice\(0, 160\)/);
  });

  // (fails before: yes — Retry sent the brief's words as the person's message: `wordsAgain` gave them, and the send
  // posted them as any message typed in the box)
  test("Retry sends the brief again as the brief it was — Filament's one block, no words of the person's — and only from its failure", () => {
    assert.equal(BRIEF_END, CORE_BRIEF_END, "the page reads the end the server writes");
    const sent = briefBlock({ from: "b1lct1fa", title: "Build the login flow", brief });
    assert.ok(sent.text.endsWith(`${CORE_BRIEF_END}\n\n${brief}`), "the words after the head's end, in its block");
    const [t] = transcriptTurns({ turns: [{ ...turn, final: null, open: true, facts: { error: "the model answered 400" } }] });
    assert.equal(t.status, "error");
    assert.equal(wordsAgain(t), "", "no words of the person's to send");
    assert.deepEqual(againOf(t), { text: "", attachments: [], brief: sent.text }, "the block as it was posted");
    assert.equal(personTextAt({ messages: [{ role: "user", content: [{ type: "text", text: String(againOf(t).brief) }] }] }, 0).trim(), "", "which memory reads none of as the person's");
    assert.equal(wordsAgain({ userText: "hello" }), "hello", "anyone else's turn as before");
    assert.deepEqual(againOf({ userText: "hello", sent: [] }), { text: "hello", attachments: [] });
    // A chat started before the words rode in the head's block: its brief goes again as one block all the same.
    const old = [{ type: "text", text: sent.text.slice(0, sent.text.indexOf(CORE_BRIEF_END) + CORE_BRIEF_END.length) }, { type: "text", text: brief }];
    const [o] = transcriptTurns({ turns: [{ ...turn, user: { role: "user", content: old } }] });
    assert.equal(againOf(o).brief, sent.text);
    // A brief whose head cannot be read goes again as nothing, never as words.
    assert.deepEqual(againOf({ brief: { from: null, title: "", text: "Review it." }, userText: "Review it." }), { text: "", attachments: [] });
    const app = readFileSync(new URL("../src/ui/harness/app.js", import.meta.url), "utf8");
    assert.match(app, /if \(again\.brief\) return sendMessage\("", \[\], "normal", \{ \.\.\.o, replaces: turn, \.\.\.sendsIn\(chat\), brief: \{ block: again\.brief, view: turn\.brief \} \}\);/, "sent with no words for the page to read");
    assert.match(app, /const content = messageContent\(text, attachments, brief\?\.block \?\? null\);/, "the block is the message");
    assert.match(readFileSync(new URL("../src/ui/harness/composer/attachments.js", import.meta.url), "utf8"), /if \(brief\) content\.push\(\{ type: "text", text: brief \}\);/);
    assert.match(app, /\n      thread: !!brief,\n/, "posted as a thread's brief");
    assert.match(app, /if \(brief && \(chat\.live \|\| chat\.waiting \|\| compactingBetween\(chat\)\)\) return refuse\(BRIEF_AGAIN_LATER, !away\);/, "no note into a turn, and in no queue");
    assert.match(app, /if \(again\.brief && chat\.live\) \{\n    refuse\(BRIEF_AGAIN_LATER, /, "nor queued by a card's answer");
    assert.match(app, /else if \(holder && !brief\) \{/, "nor left waiting on a row, which sends words");
    assert.match(readFileSync(new URL("../src/ui/harness/lib/api.js", import.meta.url), "utf8"), /\.\.\.\(thread \? \{ by: "thread" \} : \{\}\),/);
    // A brief that was answered has no Retry: the reply's row offers none.
    assert.match(readFileSync(new URL("../src/ui/harness/conversation/turn.js", import.meta.url), "utf8"), /turn\.own \|\| turn\.brief \|\| waiting \? null : act\("retry", "Retry /);
  });

  // (fails before: yes — a title's brackets stood in the head as written; they are written as others, so the head's
  // first "]" is its own end)
  test("a title holding brackets cuts none of the brief's words", () => {
    const odd = briefBlock({ from: "b1lct1fa", title: "Fix [the] login", brief: "Review it." });
    const [s] = transcriptTurns({ turns: [{ ...turn, user: { role: "user", content: [odd] } }] });
    assert.deepEqual([s.brief?.title, s.brief?.text], ["Fix (the) login", "Review it."]);
    assert.equal(briefWords({ content: [odd] }), "Review it.");
    // As a chat started before holds one: the title as written then, the words after the head's end.
    const was = `${odd.text.slice(0, odd.text.indexOf(CORE_BRIEF_END) + CORE_BRIEF_END.length).replace("Fix (the) login", "Fix [the] login")}\n\nReview it.`;
    const [w] = transcriptTurns({ turns: [{ ...turn, user: { role: "user", content: was } }] });
    assert.deepEqual([w.brief?.title, w.brief?.text], ["Fix [the] login", "Review it."]);
    assert.equal(briefWords({ content: was }), "Review it.");
  });
});

describe("the thread call's row", () => {
  // (fails before: yes — the call was drawn as any tool's, its subject empty)
  test("named by its thread, with the way to it, the model and where it works; a refusal says why", () => {
    assert.equal(argSummary("thread", { title: "Advisor", brief: "Review my diffs." }), "Advisor");
    assert.equal(argSummary("thread", { brief: "Review my diffs.\nEach one." }), "Review my diffs.");
    const doc = stubDocument();
    try {
      const base = { id: "c1", status: "done" };
      const said = 'Started the thread "Advisor: login reviews" (b1lcicap) on agent/brain-opus at high effort in C:\\work\\site: it reads your brief now. Write it with Filament\'s envelope tool, to: "b1lcicap". Nothing comes back by itself: it writes you when its brief says to. Go on with your work.';
      const row = /** @type {any} */ (threadRow({ name: "thread", state: "done", preview: said, args: "Advisor: login reviews" }, base, {}, ""));
      const text = String(row.textContent);
      assert.match(text, /Started a thread/);
      const link = row.querySelector("a.ref-chip");
      assert.deepEqual([link?.getAttribute("data-chat"), link?.textContent], ["b1lcicap", "Advisor: login reviews"]);
      assert.match(text, /agent\/brain-opus · high effort · in site/);
      // (fails before: yes — th-worktree: a thread on a branch of its own, or sharing the chat's files, said more than the
      // row read, and it drew no model, no place, no link)
      const onBranch = said.replace("in C:\\work\\site:", "in C:\\work\\site-thread-advisor-login-reviews, on its own branch thread/advisor-login-reviews made from this folder's last commit:");
      const own = /** @type {any} */ (threadRow({ name: "thread", state: "done", preview: onBranch, args: "Advisor: login reviews" }, base, {}, ""));
      assert.equal(own.querySelector("a.ref-chip")?.getAttribute("data-chat"), "b1lcicap");
      assert.match(String(own.textContent), /agent\/brain-opus · high effort · on thread\/advisor-login-reviews/, "the branch says where it works");
      const sharing = said.replace("in C:\\work\\site:", "in C:\\work\\site, sharing this chat's files as it is not in a git repository:");
      const shared = /** @type {any} */ (threadRow({ name: "thread", state: "done", preview: sharing, args: "Advisor: login reviews" }, base, {}, ""));
      assert.equal(shared.querySelector("a.ref-chip")?.getAttribute("data-chat"), "b1lcicap");
      assert.match(String(shared.textContent), /agent\/brain-opus · high effort · in site/);
      // (fails before: yes — the plan's p9: a thread an orchestrator leads is started "as Bug Hunter", which the row did not
      // read, so it drew no link, no model and no place)
      const led = said.replace("(b1lcicap) on", "(b1lcicap) as Bug Hunter (@bughunter) on");
      const asLead = /** @type {any} */ (threadRow({ name: "thread", state: "done", preview: led, args: "Advisor: login reviews" }, base, {}, ""));
      assert.equal(asLead.querySelector("a.ref-chip")?.getAttribute("data-chat"), "b1lcicap");
      assert.match(String(asLead.textContent), /as Bug Hunter · agent\/brain-opus · high effort · in site/);
      const onDuty = /** @type {any} */ (threadRow({ name: "thread", state: "done", preview: said.replace("(b1lcicap) on", "(b1lcicap) as Eyes on Code (@eyes) on"), args: "Advisor: login reviews" }, base, {}, ""));
      assert.equal(onDuty.querySelector(".tool-secondary")?.textContent, "as Eyes on Code · agent/brain-opus · high effort · in site");
      // (fails before: yes — the review of p9: a thread on another machine said where in words the row did not read, so it
      // drew no link; started as an orchestrator, its name took the model's words up to the machine's)
      /** @type {import("../src/app/threads.js").ThreadStarted} */
      const there = { id: "th1remot", title: "GPU job", model: "claude-opus-5", effort: "high", meta: null, folder: "/home/me/proj", branch: null, shares: null, made: false, asked: false, notify: false, machine: { name: "big rig", chat: "c9", mode: "edit", sent: "auto", copy: false, stays: { allows: 2, folders: 0 } } };
      /** @param {import("../src/app/threads.js").ThreadStarted} t */
      const remoteRow = (t) => /** @type {any} */ (threadRow({ name: "thread", state: "done", preview: `${startedWords(t)}: it reads your brief now. Nothing comes back by itself.`, args: t.title }, base, {}, ""));
      for (const [t, words] of /** @type {[import("../src/app/threads.js").ThreadStarted, string][]} */ ([
        [there, "claude-opus-5 · high effort · on big rig · in proj"],
        [{ ...there, meta: { tag: "orchestrator", name: "Orchestrator" } }, "as Orchestrator · claude-opus-5 · high effort · on big rig · in proj"],
        [{ ...there, branch: "thread/gpu-job", asked: true, machine: { ...there.machine, mode: null, copy: true } }, "claude-opus-5 · high effort · on big rig · in proj"],
        // (fails before: yes — the review of the p8/p9 fixes: an orchestrator whose name holds " on " took the model's
        // place, and a machine whose name holds a comma read as no where)
        [{ ...there, meta: { tag: "duty", name: "Lead on Duty" } }, "as Lead on Duty · claude-opus-5 · high effort · on big rig · in proj"],
        [{ ...there, machine: { ...there.machine, name: "Mac Studio, Office" } }, "claude-opus-5 · high effort · on Mac Studio, Office · in proj"],
      ])) {
        const r = remoteRow(t);
        assert.equal(r.querySelector("a.ref-chip")?.getAttribute("data-chat"), "th1remot", startedWords(t));
        assert.equal(r.querySelector(".tool-secondary")?.textContent, words, startedWords(t));
      }
      assert.equal(threadWhere(" somewhere new"), null, "words neither way are no where");
      const unread = /** @type {any} */ (threadRow({ name: "thread", state: "done", preview: said.replace(" in C:\\work\\site:", " somewhere new:"), args: "Advisor" }, base, {}, ""));
      assert.equal(unread.querySelector("a.ref-chip")?.getAttribute("data-chat"), "b1lcicap", "the link and model stay");
      assert.equal(unread.querySelector(".tool-secondary")?.textContent, "agent/brain-opus · high effort");
      const no = /** @type {any} */ (threadRow({ name: "thread", state: "failed", preview: "Not started: the model can't run here.", args: "Advisor" }, base, {}, ""));
      assert.match(String(no.textContent), /Thread not started/);
      assert.match(String(no.textContent), /the model can't run here/);
      assert.equal(no.querySelector("a.ref-chip"), null);
      // As the loop hands a refusal back: its "Error: " and the tool's "Not started: " said once, by the row.
      const looped = /** @type {any} */ (threadRow({ name: "thread", state: "failed", preview: "Error: Not started: brain-opus cannot run now.", args: "Advisor" }, base, {}, ""));
      assert.equal(looped.querySelector(".tool-secondary")?.textContent, "brain-opus cannot run now.");
      // A coding agent's call over Filament's MCP server, its input whole: the brief it gave behind the row.
      const mcp = /** @type {any} */ (threadRow({ name: "mcp__filament__thread", state: "done", preview: said, args: { title: "Advisor", brief: "Review my diffs." } }, base, { title: "Advisor", brief: "Review my diffs." }, ""));
      assert.match(String(mcp.textContent), /Its brief/);
      // (fails before: yes — the review of th4: a call still running, its args not yet a line, drew no name)
      const running = /** @type {any} */ (threadRow({ name: "thread", state: "running", preview: "", card: { kind: "thread", title: "Start a thread", subject: "Advisor" } }, base, {}, ""));
      assert.match(String(running.textContent), /Starting a thread[\s\S]*Advisor/);
    } finally {
      doc.restore();
    }
  });
});

describe("linked chats in a running Filament", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-thread-ui-"));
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

  // (fails before: yes — the sessions list said nothing of a thread's starter)
  test("the sessions list names each thread's starter, which the bar and the header read", async () => {
    const sessions = /** @type {any} */ (shim.app).sessions;
    const starter = sessions.create({ cwd: root, model: "agent/brain-model", title: "Build the login flow", preset: "plain" });
    const t = sessions.create({ cwd: root, model: "agent/brain-model", title: "Advisor", preset: "plain", thread: starter.id });
    const second = sessions.create({ cwd: root, model: "agent/brain-model", title: "Reviewer", preset: "plain", thread: t.id });
    const r = await shim.api("/api/memory/sessions?limit=50");
    const rows = /** @type {any[]} */ ((await r.json()).sessions);
    const of = (/** @type {string} */ id) => rows.find((s) => s.id === id);
    assert.equal(of(t.id)?.threadOf, starter.id);
    assert.equal(of(second.id)?.threadOf, t.id);
    assert.equal("threadOf" in (of(starter.id) || {}), false, "a chat that is no thread has no key");
  });

  // (fails before: yes — the review of th4: the brief was read from the message's first block, which is the ask line
  // where a saved agent may be asked, so it was drawn as the person's; and any turn that opened as a brief would, in
  // any chat, was drawn as one, its starter whatever its words named)
  test("the transcript marks the first turn's brief alone, read past what rode ahead of it, naming its real starter; and names the linked chats", async () => {
    const sessions = /** @type {any} */ (shim.app).sessions;
    const archive = /** @type {any} */ (shim.app).memory.archive;
    const starter = sessions.create({ cwd: root, model: "agent/brain-model", title: "Build the login flow", preset: "plain" });
    const t = sessions.create({ cwd: root, model: "agent/brain-model", title: "Advisor", preset: "plain", thread: starter.id });
    const loose = sessions.create({ cwd: root, model: "agent/brain-model", title: "Loose", preset: "plain" });
    // The head alone, its words in a block after it: as a chat started before the words rode in the head's holds one.
    const head = briefBlock({ from: starter.id, title: "Build the login flow", brief: "" });
    /** @param {string} chain @param {any[]} content @param {any} [meta] */
    const said = (chain, content, meta) => {
      const { turnId } = archive.beginTurn(chain, { requestId: `r-${chain}-${Math.random()}`, model: "brain-model", userMessage: { role: "user", content } });
      if (meta) archive.mergeTurnMeta(turnId, meta);
      archive.finishTurn(turnId, { finalMessage: { role: "assistant", content: [{ type: "text", text: "Ready." }] } });
    };
    said(t.id, [{ type: "text", text: askLine(["pm"]) }, head, { type: "text", text: "Review each diff." }], { deliveries: 1, asking: 1 });
    said(t.id, [head, { type: "text", text: "My own words, pasted." }]);
    said(loose.id, [head, { type: "text", text: "Not a thread at all." }]);
    const read = async (/** @type {string} */ id) => (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/transcript`)).json());
    const tr = await read(t.id);
    assert.deepEqual(tr.turns.map((/** @type {any} */ x) => x.brief || null), [{ from: starter.id }, null], "the first turn's, past the ask line; a later one is the person's");
    assert.equal(transcriptTurns(tr)[0].brief?.text, "Review each diff.");
    // (fails before: yes — a brief was drawn only while a link named its starter: a fork of a thread, or a thread whose
    // starter was deleted, drew the same first turn as the person's bubble)
    assert.deepEqual((await read(loose.id)).turns[0].brief, { from: starter.id }, "a first turn that opens with a brief's block is one, whatever the links say: named as its block names it");
    assert.deepEqual(tr.threads, { from: { id: starter.id, title: "Build the login flow", permissions: "edit" }, started: [] }, "its starter's mode in force too (thread-head.test.js)");
    assert.deepEqual((await read(starter.id)).threads, { from: null, started: [{ id: t.id, title: "Advisor" }] });
    assert.equal("threads" in (await read(loose.id)), false);
  });

  // (fails before: yes — a lead's transcript named an archived thread as any other, so its Threads pane drew it again at
  // the next read, after its Archive)
  test("a lead's transcript says which of its threads are archived, as the pane's Archive leaves one; the others say nothing of it", async () => {
    const sessions = /** @type {any} */ (shim.app).sessions;
    const lead = sessions.create({ cwd: root, model: "agent/brain-model", title: "Ship remote access", preset: "plain" });
    const kept = sessions.create({ cwd: root, model: "agent/brain-model", title: "Tests", preset: "plain", thread: lead.id });
    const done = sessions.create({ cwd: root, model: "agent/brain-model", title: "Docs", preset: "plain", thread: lead.id });
    const set = await shim.api(`/api/sessions/${encodeURIComponent(done.id)}/settings`, { method: "PATCH", body: { patch: { display: { archived: true } } } });
    assert.equal(set.status, 200, await set.clone().text());
    const tr = await (await shim.api(`/api/sessions/${encodeURIComponent(lead.id)}/transcript`)).json();
    const started = /** @type {any[]} */ (tr.threads.started);
    assert.deepEqual(started.find((x) => x.id === done.id), { id: done.id, title: "Docs", archived: true });
    assert.deepEqual(started.find((x) => x.id === kept.id), { id: kept.id, title: "Tests" }, "a thread not archived: no key");
  });
});

// @ts-check
// The words of archiving a chat whose agent started threads (lib/thread-archive.js; the owner's design of 11-30, "Left
// bar, limits and threads", screen 8, and the owner's answers of 12-02): the dialog's title, sentence and choices, a
// line for each folder that stays, the toast after, and what the page says when a chat comes back with its threads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { archiveAsk, archivedWords, threadsBackWords, folderKeptWords } from "../src/ui/harness/lib/thread-archive.js";

/** A chat of the plan. @param {string} id @param {any} [o] */
const row = (id, o = {}) => ({ id, title: id, branch: null, base: null, ahead: null, folder: null, ...o });
const lead = row("lead", { title: "Ship remote access v2" });

// (fails before: yes — there were no such words: archiving took the chat alone)
test("the design's sentence: how many threads go, their branches kept, and each branch with commits not on its base", () => {
  const plan = {
    lead,
    threads: [
      row("a", { branch: "thread/owner-gate", base: "main", ahead: 2, folder: { away: true } }),
      row("b", { branch: "thread/pairing-ui", base: "main", ahead: 0, folder: { away: true } }),
      row("c", { title: "Docs: remote access guide" }),
    ],
  };
  assert.deepEqual(archiveAsk("Ship remote access v2", plan), {
    title: "Archive Ship remote access v2?",
    text: "Its 3 threads are archived with it. Their branches are kept; thread/owner-gate has 2 commits not on main.",
    kept: [],
    only: "Only this chat",
    all: "Archive all 4",
  });
});

// (fails before: yes — as above)
test("with no branch ahead of its base it ends at “Their branches are kept.”; several are named in one sentence; one commit is one", () => {
  const even = { lead, threads: [row("a", { branch: "thread/a", base: "main", ahead: 0 }), row("b", { branch: "thread/b", base: "main", ahead: null })] };
  assert.equal(archiveAsk("X", even)?.text, "Its 2 threads are archived with it. Their branches are kept.");
  const three = {
    lead,
    threads: [row("a", { branch: "thread/a", base: "main", ahead: 1 }), row("b", { branch: "thread/b", base: "main", ahead: 3 }), row("c", { branch: "thread/c", base: "develop", ahead: 2 })],
  };
  assert.equal(archiveAsk("X", three)?.text, "Its 3 threads are archived with it. Their branches are kept; thread/a has 1 commit not on main, thread/b has 3 commits not on main and thread/c has 2 commits not on develop.");
  assert.equal(archiveAsk("X", { lead, threads: [row("a", { branch: "thread/a", base: "main", ahead: 4 })] })?.text, "Its thread is archived with it. Its branch is kept; thread/a has 4 commits not on main.");
  assert.equal(archiveAsk("X", { lead, threads: [row("a"), row("b")] })?.text, "Its 2 threads are archived with it.", "no thread on a branch of its own: no word of branches");
});

// (fails before: yes — as above)
test("a chat with no threads asks nothing; a folder that stays is said beside its branch, the lead's own too", () => {
  assert.equal(archiveAsk("X", { lead, threads: [] }), null);
  const plan = {
    lead: row("lead", { branch: "thread/lead", folder: { away: false, why: "1 file uncommitted", uncommitted: true } }),
    threads: [
      row("a", { branch: "thread/a", folder: { away: false, why: "2 files uncommitted", uncommitted: true } }),
      row("b", { branch: "thread/b", folder: { away: false, why: "“Reviewer” works in it", uncommitted: false } }),
      row("c", { branch: "thread/c", folder: { away: true } }),
    ],
  };
  assert.deepEqual(archiveAsk("X", plan)?.kept, [
    "thread/lead has uncommitted changes: its folder is kept",
    "thread/a has uncommitted changes: its folder is kept",
    "thread/b's folder is kept: “Reviewer” works in it",
  ]);
  assert.equal(folderKeptWords(row("d", { title: "Untitled work", folder: { away: false, why: "locked", uncommitted: false } })), "“Untitled work”'s folder is kept: locked");
});

// (fails before: yes — as above)
test("the toast after: the archive keeps it, or how many went, and each folder that stayed", () => {
  assert.equal(archivedWords({ archived: ["lead"], folders: [] }), "Chat archived. The archive keeps it");
  const plan = { lead, threads: [row("a", { branch: "thread/a" }), row("b", { branch: "thread/b" })] };
  assert.equal(
    archivedWords({ archived: ["lead", "a", "b"], folders: [{ id: "a", branch: "thread/a", away: true }, { id: "b", branch: "thread/b", away: false, why: "1 file uncommitted", uncommitted: true }] }, plan),
    "3 chats archived. The archive keeps them. thread/b has uncommitted changes: its folder is kept",
  );
});

// (fails before: yes — X6: a press of Archive on a chat archived already said "Chat archived" of nothing done)
test("a chat archived already says so, and which of its threads went now", () => {
  assert.equal(archivedWords({ archived: [], folders: [], already: true }), "This chat was archived already. Unarchive brings it back");
  assert.equal(archivedWords({ archived: ["a"], folders: [], already: true }), "This chat was archived already, and its thread is archived now. Unarchive brings it back");
  assert.equal(archivedWords({ archived: ["a", "b"], folders: [], already: true }), "This chat was archived already, and 2 of its threads are archived now. Unarchive brings it back");
});

// (fails before: yes — a chat brought back came back alone, with nothing to say what came with it)
test("a chat brought back with the threads Archive all archived with it: its name and how many are back", () => {
  assert.equal(threadsBackWords("Ship remote access v2", 2), "Ship remote access v2 and its 2 threads are back");
  assert.equal(threadsBackWords("Ship remote access v2", 1), "Ship remote access v2 and its thread are back");
  assert.equal(threadsBackWords("", 3), "This chat and its 3 threads are back");
  assert.equal(threadsBackWords("Ship remote access v2", 0), null, "none came back with it: nothing more to say");
  // The left bar's Unarchive says them where any came back; Settings › Archived's toast (harness-archived.test.js).
  const bar = readFileSync(new URL("../src/ui/harness/sidebar.js", import.meta.url), "utf8");
  assert.match(bar, /const back = threadsBackWords\(labelOf\(s, chatFor\(s\)\), Array\.isArray\(r\?\.threadsBack\) \? r\.threadsBack\.length : 0, Array\.isArray\(r\?\.foldersNotMade\) \? r\.foldersNotMade : \[\]\);\s*if \(back\) cb\.onToast\?\.\(back\);/);
});

// (fails before: yes — a thread whose folder git did not make again came back said as every other: "Offline mode and its
// 2 threads are back")
test("a folder git did not make again as its chat came back: said by its name and branch, with git's words; the chat is back all the same", () => {
  const sync = { folder: "C:\\work\\app-thread-sync", branch: "thread/sync", error: "fatal: invalid reference: thread/sync" };
  const banner = { folder: "/work/app-thread-banner", branch: "thread/banner", error: "something is at /work/app-thread-banner again" };
  assert.equal(threadsBackWords("Offline mode", 2, [sync]), "Offline mode and its 2 threads are back, but git did not make a folder again — app-thread-sync on thread/sync (fatal: invalid reference: thread/sync): a message there tries again");
  assert.equal(
    threadsBackWords("Offline mode", 2, [sync, banner]),
    "Offline mode and its 2 threads are back, but git did not make 2 folders again — app-thread-sync on thread/sync (fatal: invalid reference: thread/sync); app-thread-banner on thread/banner (something is at /work/app-thread-banner again): a message there tries again",
  );
  assert.equal(threadsBackWords("Sync", 0, [sync]), "Sync is back, but git did not make a folder again — app-thread-sync on thread/sync (fatal: invalid reference: thread/sync): a message there tries again", "a thread brought back on its own");
  assert.equal(threadsBackWords("Sync", 0, []), null);
});

// @ts-check
// A new chat set up and left before its first send stands as it was left when New chat brings the person back (the
// owner's of 11-25: the worktree's name, the model, the effort and the compaction line reset on coming back from another
// chat; only the box's words stayed, kept by their folder). (fails before: yes — every New chat made another chat, its
// choices the defaults again, and the chat left behind kept them where nothing showed it again.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parkedNewChat, putChat, state } from "../src/ui/harness/state.js";
import { lift } from "./helpers/app-lift.js";
import { sessionStartBody } from "../src/ui/harness/session-start.js";
import * as drafts from "../src/ui/harness/state.js";

/** @param {any} c */
const chat = (c) => putChat({ id: `c${Math.random().toString(36).slice(2, 8)}`, cwd: "H:/work/proj", ...c });

/** @param {string} previous @param {string} [host] */
function startFrom(previous, host = "") {
  state.chats.clear();
  state.outsideProject = state.projects.find((p) => p.outside) || null;
  const folderIn = { value: previous, dispatchEvent() {} };
  const asked = /** @type {string[]} */ ([]);
  const made = /** @type {string[]} */ ([]);
  const page = lift(["newChat", "readySession", "ensureSession", "makeSession"], {
    state, parkedNewChat, putChat, folderIn, startFolder: drafts.startFolder, sessionStartBody,
    startChoiceOf: (/** @type {any} */ c) => c,
    headerModule: { setChat: (/** @type {any} */ c) => { folderIn.value = c.cwd; } },
    hostFolder: () => host,
    newChatId: () => "start-" + state.chats.size,
    newChatModel: () => "m-1",
    selectChat: (/** @type {string} */ id) => { state.currentId = id; },
    chatOf: (/** @type {string} */ id) => state.chats.get(id),
    composer: { modelName: () => "m-1", effortValue: () => "", heldSettings: () => ({}) },
    api: async (/** @type {string} */ path, /** @type {any} */ opts) => {
      if (path === "/sessions") {
        made.push(opts.body.cwd);
        return { id: "created", cwd: opts.body.cwd };
      }
      asked.push(path);
      return path === "/memory/projects/everything" ? { cwd: "H:/managed/Everything", project: "home" } : { ok: [true] };
    },
  });
  return { newChat: page.newChat, readySession: page.readySession, asked, made, folderIn };
}

// (fails before: yes — New chat selected the preceding project's folder and could reopen a parked project draft)
test("general New chat after a project or worktree starts in No Project through first send", async () => {
  for (const folder of ["H:/work/proj", "H:/work/proj-wt"]) {
    const page = startFrom(folder);
    const left = chat({ startWords: "project draft", shownAt: 1 });
    const fresh = page.newChat();
    assert.notEqual(fresh.id, left.id);
    assert.deepEqual([fresh.cwd, page.folderIn.value], ["", ""]);
    assert.deepEqual(page.asked, [], "the previous folder is never looked up");
    await page.readySession(fresh, { opens: true });
    assert.deepEqual(page.asked, ["/memory/projects/everything"]);
    assert.deepEqual(page.made, ["H:/managed/Everything"]);
    assert.equal(page.folderIn.value, "H:/managed/Everything");
    assert.equal(left.startWords, "project draft");
  }
});

// (fails before: yes — a slow folder creation borrowed the new box's tuning and left files on No Project)
test("a No Project send owns its draft, attachments and settings while its folder is made", async (t) => {
  const store = new Map();
  const was = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: store.get.bind(store), setItem: store.set.bind(store), removeItem: store.delete.bind(store),
  } });
  t.after(() => {
    if (was) Object.defineProperty(globalThis, "sessionStorage", was);
    else delete /** @type {any} */ (globalThis).sessionStorage;
  });
  const first = chat({ cwd: "" });
  state.currentId = first.id;
  const folderIn = { value: "", dispatchEvent() {} };
  const homes = Promise.withResolvers();
  const posted = /** @type {any[]} */ ([]);
  const { readySession, setChooserFolder } = lift(["readySession", "ensureSession", "makeSession", "setChooserFolder"], {
    ...drafts, folderIn, sessionStartBody,
    startChoiceOf: (/** @type {any} */ c) => c,
    composer: { modelName: () => "m-1", effortValue: () => "", heldSettings: () => ({ "model.fast": state.currentId === first.id }) },
    api: async (/** @type {string} */ path, /** @type {any} */ options) => {
      if (path === "/memory/projects/everything") return homes.promise;
      posted.push(options.body);
      return { id: "s-made", cwd: options.body.cwd };
    },
    applySessionView() {}, rememberModel() {}, rememberFolder() {},
  });
  const sending = readySession(first);
  assert.ok(first.making);
  assert.notEqual(parkedNewChat(state.chats.values(), ""), first);
  setChooserFolder("H:/wrong");
  assert.deepEqual([first.cwd, folderIn.value], ["", ""]);
  drafts.saveDraftFiles(first, [{ name: "held.txt" }]);
  drafts.saveDraftSoon(first, "follow up");
  const second = chat({ cwd: "" });
  const readBySecond = drafts.draftFor(second);
  drafts.saveDraft(second, "");
  const keptWhileSending = drafts.startKept();
  drafts.saveDraftSoon(second, "second draft");
  state.currentId = "other";
  folderIn.value = "H:/other";
  homes.resolve({ cwd: "H:/managed/Everything", project: "home" });
  await sending;
  try {
    assert.deepEqual(posted, [{ cwd: "H:/managed/Everything", model: "m-1", autoTitle: true, settings: { model: { fast: true } } }]);
    assert.equal(first.chainId, "s-made");
    assert.equal(folderIn.value, "H:/other");
    assert.deepEqual(drafts.draftFilesFor(first), [{ name: "held.txt" }]);
    assert.deepEqual(drafts.draftFilesFor({ cwd: "" }), []);
    assert.equal(first.startWords, "");
    assert.equal(drafts.draftFor(first), "follow up");
    assert.equal(readBySecond, "", "a second Start never reads the first chat's follow-up");
    assert.deepEqual(keptWhileSending, { text: "follow up", cwd: "" });
    assert.deepEqual(drafts.startKept(), { text: "second draft", cwd: "" }, "creating the first session leaves the new draft for a refresh");
  } finally {
    drafts.saveDraftFiles(first, []);
    drafts.saveDraftFiles({ cwd: "" }, []);
  }
});

test("a refused No Project first send keeps its attachments and retries in the same place", async () => {
  const first = chat({ cwd: "" });
  const calls = /** @type {string[]} */ ([]);
  const shown = { currentId: first.id };
  const why = { said: "", again: true };
  const { readySession } = lift(["readySession", "ensureSession", "makeSession", "refuserOf"], {
    ...drafts, state: shown, folderIn: { value: "" }, sessionStartBody,
    startChoiceOf: () => ({}), applySessionView() {}, rememberModel() {}, rememberFolder() {},
    composer: { modelName: () => "m-1", effortValue: () => "", heldSettings: () => ({}) },
    errText: (/** @type {Error} */ e) => e.message,
    api: async (/** @type {string} */ path, /** @type {any} */ o) => {
      calls.push(path);
      if (calls.length === 1) throw new Error("folder unavailable");
      if (path === "/memory/projects/everything") return { cwd: "H:/managed/Everything", project: "home" };
      return { id: "s-retry", cwd: o.body.cwd };
    },
  });
  drafts.saveDraftFiles(first, [{ name: "notes.txt" }]);
  try {
    assert.equal(await readySession(first, { why }), null);
    assert.match(why.said, /No Project.*folder unavailable/);
    assert.deepEqual([first.cwd, first.chainId, first.making], ["", null, null]);
    assert.deepEqual(drafts.draftFilesFor(first), [{ name: "notes.txt" }]);
    await readySession(first, { why });
    assert.deepEqual(calls, ["/memory/projects/everything", "/memory/projects/everything", "/sessions"]);
    assert.deepEqual([first.cwd, first.chainId], ["H:/managed/Everything", "s-retry"]);
    assert.deepEqual(drafts.draftFilesFor(first), [{ name: "notes.txt" }]);
  } finally {
    drafts.saveDraftFiles(first, []);
  }
});

// (fails before: yes — a start from Everything's project row and a general start opened two different drafts)
test("an explicit start in the managed folder shares the No Project draft", () => {
  const home = { id: "home", name: "Everything", cwd: "H:/managed/Everything", outside: true };
  state.projects = [home];
  try {
    const page = startFrom("H:/work");
    const fresh = page.newChat();
    assert.equal(page.newChat({ cwd: home.cwd }), fresh);
    assert.equal(page.folderIn.value, "");
  } finally {
    state.projects = [];
    state.outsideProject = null;
  }
});

// (fails before: yes — /craft in an unscoped chat silently used the most recent project)
test("/craft in No Project never starts a chat in the previous project", async () => {
  const calls = /** @type {string[]} */ ([]);
  const { openCrafter } = lift(["openCrafter"], {
    chatOf: () => ({ cwd: "", model: "m-1" }),
    folderIn: { value: "" },
    recentFolders: () => ["H:/old"],
    refuse: () => false,
    api: async (/** @type {string} */ path) => { calls.push(path); return {}; },
  });
  assert.equal(await openCrafter({ words: "a recipe" }), false);
  assert.deepEqual(calls, []);
});

test("an IDE, a named project and its parked draft retain their own destination", async () => {
  const folder = "H:/work/proj-wt";
  const ide = startFrom("H:/other", folder);
  const scoped = ide.newChat();
  assert.deepEqual([scoped.cwd, ide.folderIn.value], [folder, folder]);
  await ide.readySession(scoped);
  assert.deepEqual(ide.made, [folder]);
  const page = startFrom("H:/other");
  const draft = chat({ startWords: "project draft", shownAt: 1 });
  assert.equal(page.newChat({ cwd: draft.cwd }), draft);
  assert.equal(page.folderIn.value, draft.cwd);
  const explicit = page.newChat({ cwd: folder });
  assert.deepEqual([explicit.cwd, page.folderIn.value], [folder, folder]);
  await page.readySession(explicit);
  assert.deepEqual(page.made, [folder]);
  assert.deepEqual(page.asked, []);
});

test("New chat shows the chat set up in its folder again, the one shown last where several wait", () => {
  state.chats.clear();
  const older = chat({ shownAt: 1, worksIn: { folder: "H:/work/proj", name: "fix-login", make: true } });
  const left = chat({ shownAt: 2, model: "glm-5.3", held: { "compaction.line": 0.6 } });
  assert.equal(parkedNewChat(state.chats.values(), "H:/work/proj"), left);
  assert.equal(parkedNewChat(state.chats.values(), "h:\\work\\proj\\"), left, "the same folder however it is written");
  assert.equal(parkedNewChat(state.chats.values(), "H:/work/other"), null, "another folder's New chat is its own");
  left.shownAt = 0;
  assert.equal(parkedNewChat(state.chats.values(), "H:/work/proj"), older);
});

test("never a chat with a session, one being made, one with turns, or one a Space's task or another chat started", () => {
  state.chats.clear();
  for (const c of [{ chainId: "s1" }, { making: Promise.resolve("s2") }, { turns: [{ id: "t" }] }, { spaceTask: { project: "p", id: "t1" } }, { from: { space: "me" } }, { kind: "open" }, { load: { id: "s3" } }, { forkedFrom: { from: "s4", fromTitle: null, atTurn: 1 } }])
    chat(c);
  assert.equal(parkedNewChat(state.chats.values(), "H:/work/proj"), null);
});

// (fails before: yes — the review of 11-25: a Space's Start a chat on this took the chat set up and left in its folder,
// its worktree, held changes and mode with it)
test("the page brings it back, keeps the model picked on it, and a Space's task or words take a chat of their own", () => {
  const app = readFileSync(new URL("../src/ui/harness/app.js", import.meta.url), "utf8");
  assert.match(app, /const parked = fresh \|\| model \|\| worksIn \|\| held \? null : parkedNewChat\(state\.chats\.values\(\), into\);\s*if \(parked\) \{\s*selectChat\(parked\.id\);/);
  // A model picked over an orchestrator's own list is the person's (`backingTouched`); Use the default goes back to it.
  assert.match(app, /if \(path === "model\.name"\) \{\s+if \(value === null\) \{[\s\S]{0,400}?\} else \{\s+chat\.backingTouched = true;\s+chat\.model = composer\.modelName\(\) \|\| chat\.model;\s+\}/);
  // (changed with the review of 12-10: the act is done inside `leaving`, which asks a page that holds unsaved work first)
  assert.ok(app.includes("const chat = newChat({ cwd, fresh: true, ...(model ? { model } : {}) });\n    chat.spaceTask = { project, id: task.id };"), "Start a chat on this");
  assert.ok(app.includes("const chat = newChat({ cwd, fresh: true, ...(model ? { model } : {}), ...(lane ?"), "Catch me up, a pulled issue");
});

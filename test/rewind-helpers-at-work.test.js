// @ts-check
// A rewind of the files, and its Undo, wait for the chat's helpers that write where they would (the review of X4 group
// A, A2): one at work in a place the plan touches refuses them in words, which the preview says too (`blocked`), and the
// conversation alone still goes back; a helper that only reads, or one in a copy of its own, refuses nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { wireChat, signed, use, text } from "./helpers/loop-wire.js";
import { until } from "./helpers/wait.js";

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV, windowsHide: true }).trim();

/**
 * A chat in a repository whose turn 1 wrote b.txt, and a helper of it launched as `launch` says, held at its first
 * call while `check` runs; `first` runs before the helper is launched.
 * @param {Record<string, unknown>} launch
 * @param {(chat: any) => Promise<void>} check
 * @param {(chat: any) => Promise<void>} [first]
 */
const withHelper = (launch, check, first) => {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((done) => (release = () => done(undefined)));
  let held = false;
  return wireChat({
    answer: async (b) => {
      const last = JSON.stringify(b.messages.at(-1));
      if (last.includes("hold the folder")) {
        held = true;
        await gate;
        return signed(b, text("Held."));
      }
      return last.includes("make b") ? signed(b, use("w", "write", { path: "b.txt", content: "made\n" })) : signed(b, text());
    },
  }, async (chat) => {
    git(chat.root, ["init", "-q", "-b", "main"]);
    git(chat.root, ["add", "a.txt"]);
    git(chat.root, ["commit", "-q", "-m", "init"]);
    await chat.send("make b");
    assert.equal(readFileSync(join(chat.root, "b.txt"), "utf8"), "made\n");
    await first?.(chat);
    try {
      const spawn = await chat.app.api(chat.api + "/subagents", { method: "POST", body: { prompt: "hold the folder", description: "Holder", deliver: false, ...launch } });
      assert.equal(spawn.status, 200, await spawn.clone().text());
      await until(() => held, "the helper at its first call");
      await check(chat);
    } finally {
      release();
    }
  });
};
/**
 * The chat's helpers as its registry tells them, its next answer as though none had started yet: a helper launched
 * between a rewind's first check and its write. → what puts the registry back. @param {any} chat
 */
const unseenOnce = (chat) => {
  const registry = chat.app.app.subagents;
  const real = registry.writingIn;
  let seen = false;
  registry.writingIn = (/** @type {string} */ id) => (seen ? real(id) : ((seen = true), []));
  return () => (registry.writingIn = real);
};
/** @param {any} chat @param {string} what */
const rewind = (chat, what) => chat.app.api(chat.api + "/rewind", { method: "POST", body: { turn: 1, what } });
/** @param {any} chat */
const preview = async (chat) => (await chat.app.api(chat.api + "/rewind?turn=1")).json();

// (fails before: yes — the review of group A, A2: a rewind asked of a running turn and a compaction alone, and put a
// file back under the helper still writing it)
test("a helper at work in the folder holds the files back in words, the preview saying so; the conversation alone goes", () => withHelper({ may: "edit", worktree: false }, async (chat) => {
  const p = await preview(chat);
  assert.match(String(p.blocked), /^The helper "Holder" \(sa_[0-9a-f]+\) is still working in this folder: stop it or wait for it\.$/);
  assert.equal(p.busy, undefined, "the conversation is not held");
  for (const what of ["files", "both"]) {
    const r = await rewind(chat, what);
    assert.equal(r.status, 409, await r.clone().text());
    assert.equal((await r.json()).error, p.blocked, what);
  }
  assert.equal(readFileSync(join(chat.root, "b.txt"), "utf8"), "made\n", "nothing moved");
  const conversation = await rewind(chat, "conversation");
  assert.equal(conversation.status, 200, await conversation.clone().text());
}));

// (fails before: yes — the same: Undo put the files forward under the helper)
test("Undo of a rewind's files waits for a helper at work in the folder, in the same words", () => withHelper({ may: "edit", worktree: false }, async (chat) => {
  const undo = await chat.app.api(chat.api + "/rewind/undo", { method: "POST", body: {} });
  assert.equal(undo.status, 409, await undo.clone().text());
  assert.match((await undo.json()).error, /^The helper "Holder" \(sa_[0-9a-f]+\) is still working in this folder: stop it or wait for it\.$/);
  assert.equal(existsSync(join(chat.root, "b.txt")), false, "the rewind stands");
}, async (chat) => {
  const r = await rewind(chat, "files");
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(existsSync(join(chat.root, "b.txt")), false);
}));

// (fails before: yes — the lead's owed test for A2 (H1): the check just before anything moves refused in no helper's
// words, only that the chat or its files' ownership changed)
test("a helper launched between a rewind's check and its write holds the files back in its words, nothing moved", () => withHelper({ may: "edit", worktree: false }, async (chat) => {
  const seen = unseenOnce(chat);
  try {
    const r = await rewind(chat, "files");
    assert.equal(r.status, 409, await r.clone().text());
    assert.match((await r.json()).error, /^The helper "Holder" \(sa_[0-9a-f]+\) is still working in this folder: stop it or wait for it\. Nothing moved\.$/);
  } finally {
    seen();
  }
  assert.equal(readFileSync(join(chat.root, "b.txt"), "utf8"), "made\n", "nothing moved");
}));

// (fails before: yes — the same for Undo (H3))
test("a helper launched between Undo's check and its write holds it back in its words, the rewind standing", () => withHelper({ may: "edit", worktree: false }, async (chat) => {
  const seen = unseenOnce(chat);
  try {
    const undo = await chat.app.api(chat.api + "/rewind/undo", { method: "POST", body: {} });
    assert.equal(undo.status, 409, await undo.clone().text());
    assert.match((await undo.json()).error, /^the rewind stands: The helper "Holder" \(sa_[0-9a-f]+\) is still working in this folder: stop it or wait for it\. Nothing moved\.$/);
  } finally {
    seen();
  }
  assert.equal(existsSync(join(chat.root, "b.txt")), false, "the rewind stands");
}, async (chat) => {
  const r = await rewind(chat, "files");
  assert.equal(r.status, 200, await r.clone().text());
}));

// (fails before: no — pins the other side: a helper that writes nothing holds nothing back)
test("a helper that only reads holds no file back", () => withHelper({ may: "read" }, async (chat) => {
  assert.equal((await preview(chat)).blocked, undefined);
  const r = await rewind(chat, "files");
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(existsSync(join(chat.root, "b.txt")), false);
}));

// (fails before: no — pins the other side: a helper's own copy is no place of the plan)
test("a helper at work in a copy of its own holds no file back", () => withHelper({ may: "edit", worktree: true }, async (chat) => {
  assert.equal((await preview(chat)).blocked, undefined);
  const r = await rewind(chat, "files");
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(existsSync(join(chat.root, "b.txt")), false);
}));

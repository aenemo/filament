// @ts-check
// GitHub issue #10: a worker in its own worktree, briefed in the developer's folder's paths, named them, was refused,
// and named its worktree's after, a model call each. On Filament's own loop a file tool's path in the developer's
// folder runs on the same path in the worker's worktree where its copy holds it — a patch's files in the commit it lies
// over included —, its result saying so; one its copy lacks is refused, naming the twin and why. A worker that shares
// the folder keeps its paths. The commands Filament starts for a worker in its worktree are given both folders by name
// (FILAMENT_WORKTREE, FILAMENT_PROJECT), and a chat's own are not; its note names both folders and the mapping.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAgentTurn } from "../src/app/agent/loop.js";
import { toolSetFor } from "../src/app/agent/tools.js";
import { strayWords, twinWords, worktreeEnv } from "../src/app/agent-permits.js";
import { openPatch } from "../src/adapters/git/patch.js";
import { patchHand, patchHolds } from "../src/adapters/tools/patch-hands.js";
import { disposeBackgroundShells, runHand, startCommandShell } from "../src/adapters/tools/hands.js";
import { LocalHands } from "../src/adapters/tools/local-hands.js";
import { SUBAGENT_NOTES } from "../src/app/agent/subagents.js";
import { removeTree } from "../src/files/remove-tree.js";

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
/** @param {string} cwd @param {string[]} args */
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV, windowsHide: true }).trim();
/** @type {string[]} */
const made = [];
after(async () => {
  await disposeBackgroundShells();
  for (const d of made.reverse()) await removeTree(d).catch(() => {});
});
/** A folder of the test's own. @param {string} name */
const dirOf = (name) => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `filament-twin-${name}-`)));
  made.push(dir);
  return dir;
};
/** The developer's folder: a repository with src/main.js committed, its build output ignored and present. */
const repo = () => {
  const dir = join(dirOf("repo"), "proj");
  mkdirSync(join(dir, "src"), { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "core.autocrlf", "false");
  writeFileSync(join(dir, ".gitignore"), "dist/\n");
  writeFileSync(join(dir, "src", "main.js"), "export const two = 2;\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "dist", "out.js"), "built\n");
  return dir;
};
/** A worktree of the developer's folder as a checkout holds it: its tracked files, nothing git ignores. @param {string} folder */
const worktreeOf = (folder) => {
  const wt = dirOf("wt");
  mkdirSync(join(wt, "src"), { recursive: true });
  writeFileSync(join(wt, "src", "main.js"), "export const two = 2;\n");
  return wt;
};

/**
 * One turn on Filament's loop in `root` that makes `calls`, one a round, under Full access. `fence`: the developer's
 * folder a worker in its own worktree is held off, with whether its copy holds a path, or none for a worker that shares
 * the folder. `hand`: what runs a call that passed, the recording stand-in by default. What its hands ran, each call's
 * answer and the record's notes.
 * @param {{ name: string, input: any }[]} calls
 * @param {{ root: string, fence: { folder: string, holds?: (abs: string) => Promise<boolean> } | null, hand?: (name: string, input: any, o: any) => Promise<any> }} o
 */
const turn = async (calls, { root, fence, hand }) => {
  /** @type {[string, string][]} */
  const ran = [];
  /** @type {{ text: string, error: boolean }[]} */
  const answers = [];
  let n = 0;
  const out = await runAgentTurn(
    /** @type {any} */ ({
      model: "m",
      messages: [{ role: "user", content: "fix it" }],
      system: "s",
      tools: toolSetFor({ delegateRead: true }),
      modeNow: () => "auto",
      root,
      readerModel: "",
      maxTokens: 100,
      unattended: "worker",
      call: async (/** @type {any} */ { body }) => {
        const last = body?.messages?.at(-1);
        for (const b of Array.isArray(last?.content) ? last.content : []) if (b.type === "tool_result") answers.push({ text: String(typeof b.content === "string" ? b.content : JSON.stringify(b.content)), error: !!b.is_error });
        const c = calls[n++];
        const content = c ? [{ type: "tool_use", id: `b${n}`, name: c.name, input: c.input }] : [{ type: "text", text: "Done." }];
        return { ok: true, status: 200, json: { content, usage: { input_tokens: 10, output_tokens: 5 } }, id: null };
      },
      costOf: () => 0,
      runHand: async (/** @type {string} */ name, /** @type {any} */ input, /** @type {any} */ o) => {
        ran.push([name, String(input.command ?? input.path ?? "")]);
        return hand ? hand(name, input, o) : "ok";
      },
      delegateRead: async () => ({ text: "ok", requestId: null }),
      mailbox: null,
      permissions: null,
      rules: [],
      grants: null,
      fence,
      hooks: null,
      tree: null,
      onEvent: () => {},
      previewChars: 0,
      sink: { blocks: 0, text() {}, thinking() {}, signThinking() {}, endBlock() {}, count() { return 0; } },
      signal: null,
      resume: null,
    }),
  );
  return { out, ran, answers };
};

// (fails before: yes — each call was refused, saying where the same file is, and the worker named that path in a
// second call: GitHub issue #10)
test("a worker on the loop in its own worktree: its read, search, edit and write of a path in the developer's folder run on the same path in its worktree, each result saying so", async () => {
  const folder = repo();
  const worktree = worktreeOf(folder);
  const main = join(folder, "src", "main.js");
  const calls = [
    { name: "read", input: { path: main } },
    { name: "grep", input: { pattern: "two", path: folder } },
    { name: "edit", input: { path: main, edits: [{ oldText: "2", newText: "3" }] } },
    { name: "write", input: { path: join(folder, "src", "made.js"), content: "export const three = 3;\n" } },
  ];
  const { out, ran, answers } = await turn(calls, { root: worktree, fence: { folder } });
  assert.deepEqual(ran, [
    ["read", join(worktree, "src", "main.js")],
    ["grep", worktree],
    ["edit", join(worktree, "src", "main.js")],
    ["write", join(worktree, "src", "made.js")],
  ]);
  assert.deepEqual(answers.map((a) => a.error), [false, false, false, false]);
  const twins = [
    { from: main, to: join(worktree, "src", "main.js") },
    { from: folder, to: worktree },
    { from: main, to: join(worktree, "src", "main.js") },
    { from: join(folder, "src", "made.js"), to: join(worktree, "src", "made.js") },
  ];
  calls.forEach((c, i) => assert.equal(answers[i].text, `${twinWords(c.name, twins[i], worktree)}\n\nok`));
  assert.equal(answers[0].text, `[Filament: this read ran on ${twins[0].to}, the same path in your worktree, not on ${main} in the developer's folder. Your worktree holds the project's files at the same paths, with your own changes: name paths under ${worktree}.]\n\nok`);
  for (const [i, c] of calls.entries()) assert.ok(out.notes.includes(`agent: ${c.name} of ${twins[i].from}, in the developer's folder, ran on ${twins[i].to}, the same path in its worktree`), out.notes.join("\n"));
  assert.ok(!out.notes.some((x) => x.includes(" refused")), out.notes.join("\n"));
});

// (fails before: yes — the same: a builder in a patch workspace, whose files are in the commit it lies over until it
// reads them, was refused each path of the developer's)
test("a worker in a patch workspace: a path of the developer's folder its commit holds runs on the patch's twin, read through the patch", async () => {
  const folder = repo();
  const o = await openPatch(folder, { id: "sa_0000ee01" });
  assert.ok(o.ok, o.ok ? "" : o.error);
  if (!o.ok) return;
  const ws = o.wt;
  const hold = { now: () => ws, settled: async () => {}, move: async () => ({ ok: /** @type {const} */ (false), error: "not in this test" }) };
  assert.deepEqual(await Promise.all([join(ws.workdir, "src", "main.js"), join(ws.workdir, "src"), join(ws.workdir, "src", "gone.js"), join(ws.workdir, "dist", "out.js")].map((p) => patchHolds(ws, p))), [true, true, false, false], "the commit's files and folders, not what it lacks or git ignores");
  const { ran, answers } = await turn([{ name: "read", input: { path: join(folder, "src", "main.js") } }], {
    root: ws.workdir,
    fence: { folder, holds: (abs) => patchHolds(ws, abs) },
    hand: (name, input, opts) => patchHand(name, input, hold, { root: ws.workdir, ...opts }),
  });
  assert.deepEqual(ran, [["read", join(ws.workdir, "src", "main.js")]]);
  assert.equal(answers[0].error, false, answers[0].text);
  assert.ok(answers[0].text.startsWith(twinWords("read", { from: join(folder, "src", "main.js"), to: join(ws.workdir, "src", "main.js") }, ws.workdir)), answers[0].text);
  assert.match(answers[0].text, /export const two = 2;/);
});

// (fails before: yes — the refusal said "The same file is <its twin> — read that one", which its copy did not hold)
test("a path whose twin the worker's copy lacks is refused, naming the twin and why: git ignores it, it came after the copy, neither folder has it; a write whose folder only the developer's has too", async () => {
  const folder = repo();
  writeFileSync(join(folder, "fresh.js"), "new since the copy\n");
  const worktree = worktreeOf(folder);
  const calls = [
    { name: "read", input: { path: join(folder, "dist", "out.js") } },
    { name: "read", input: { path: join(folder, "fresh.js") } },
    { name: "read", input: { path: join(folder, "gone.js") } },
    { name: "write", input: { path: join(folder, "dist", "more.js"), content: "x\n" } },
    { name: "grep", input: { pattern: "built", path: join(folder, "dist") } },
  ];
  const { ran, answers } = await turn(calls, { root: worktree, fence: { folder } });
  assert.deepEqual(ran, [], "nothing ran");
  assert.deepEqual(answers.map((a) => a.error), [true, true, true, true, true]);
  const said = answers.map((a) => a.text);
  assert.equal(said[0], strayWords({ path: join(folder, "dist", "out.js"), read: "file", missing: { at: join(worktree, "dist", "out.js"), why: "ignored" } }, worktree, folder));
  assert.equal(said[0], `Filament refused your read of ${join(folder, "dist", "out.js")}: that is the developer's folder, and you work in your own worktree, where your own changes are. Your worktree has no ${join(worktree, "dist", "out.js")}: git ignores it in the developer's folder, so it was not copied into your worktree. Make it there if your task needs it.`);
  assert.equal(said[1], strayWords({ path: join(folder, "fresh.js"), read: "file", missing: { at: join(worktree, "fresh.js"), why: "new" } }, worktree, folder));
  assert.match(said[1], /came to the developer's folder after your worktree was made/);
  assert.equal(said[2], strayWords({ path: join(folder, "gone.js"), read: "file", missing: { at: join(worktree, "gone.js"), why: "none" } }, worktree, folder));
  assert.match(said[2], /Neither folder has it: in your worktree it would be .*gone\.js\.$/);
  assert.equal(said[3], strayWords({ path: join(folder, "dist", "more.js"), missing: { at: join(worktree, "dist"), why: "ignored" } }, worktree, folder));
  assert.match(said[3], /^Filament refused your change to .*more\.js: that is the developer's folder, and you work in your own worktree\. Your worktree has no .*dist: git ignores it/);
  assert.equal(said[4], strayWords({ path: join(folder, "dist"), read: "search", missing: { at: join(worktree, "dist"), why: "ignored" } }, worktree, folder));
});

// (fails before: no — a worker that shares the folder was never fenced; this guards that the mapping stays with a
// worker in a worktree of its own)
test("a worker that shares the developer's folder keeps its paths: nothing is mapped, nothing is said of a worktree", async () => {
  const folder = repo();
  const main = join(folder, "src", "main.js");
  const { ran, answers, out } = await turn([{ name: "read", input: { path: main } }, { name: "write", input: { path: join(folder, "src", "made.js"), content: "x\n" } }], { root: folder, fence: null });
  assert.deepEqual(ran, [["read", main], ["write", join(folder, "src", "made.js")]]);
  assert.deepEqual(answers.map((a) => a.text), ["ok", "ok"]);
  assert.ok(!out.notes.some((x) => x.includes("the same path in its worktree")), out.notes.join("\n"));
});

// (fails before: yes — a worker's commands were given the hands' environment alone, which passes no FILAMENT_ name)
test("a worker's commands get FILAMENT_WORKTREE and FILAMENT_PROJECT, by every road Filament starts one; a chat's own get neither, whatever Filament's own environment holds", async () => {
  const folder = repo();
  const worktree = worktreeOf(folder);
  const env = worktreeEnv({ workdir: worktree, folder });
  assert.deepEqual(env, { FILAMENT_WORKTREE: worktree, FILAMENT_PROJECT: folder });
  assert.equal(worktreeEnv(null), null, "a chat's own run");
  assert.equal(worktreeEnv({ workdir: null, folder }), null, "a worker that shares the folder");
  const print = `node -e "process.stdout.write(String(process.env.FILAMENT_WORKTREE) + '|' + String(process.env.FILAMENT_PROJECT))"`;
  const both = `${worktree}|${folder}`;
  const was = process.env.FILAMENT_WORKTREE;
  process.env.FILAMENT_WORKTREE = "filament's own";
  try {
    assert.equal(String(await runHand("bash", { command: print }, { root: worktree, env })).trim(), both, "the bash hand");
    assert.equal(String(await runHand("bash", { command: print }, { root: folder })).trim(), "undefined|undefined", "a chat's own command");
    const bg = String(await runHand("bash_background", { command: print, grace: 5 }, { root: worktree, env, owner: { session: "s1", agent: "subagent:sa_1" } }));
    assert.ok(bg.includes(both), bg);
    /** @type {any} */
    const term = { output: "", exit: null };
    await new LocalHands().runTerminal(/** @type {any} */ ({ command: print, cwd: worktree, env: [{ name: "FILAMENT_PROJECT", value: "the agent's" }] }), term, { env });
    assert.equal(String(term.output).trim(), both, "a coding agent's terminal: Filament's over the agent's own");
    const ended = await new Promise((done) => startCommandShell(print, worktree, { session: "s1", agent: "subagent:sa_1" }, { onEnd: done, env }));
    assert.ok(String(/** @type {any} */ (ended).out).includes(both), "a coding agent's background_command");
  } finally {
    if (was === undefined) delete process.env.FILAMENT_WORKTREE;
    else process.env.FILAMENT_WORKTREE = was;
  }
});

// (fails before: yes — a worker on the loop was told neither folder by name, a coding agent's note named no variable)
test("a worker's worktree note names both folders, the mapping and the variables, on either engine", () => {
  const loop = SUBAGENT_NOTES.loopWorktree("W:/t", "P:/proj");
  assert.equal(
    loop,
    "[Filament: your worktree is W:/t. It holds the project's files at the same paths as the developer's folder, P:/proj: where the conversation above or your brief names a file there, the one you read, change and run things on is at the same path under your worktree. Your read, grep, glob, write and edit take a path in the developer's folder to the same path in your worktree where your worktree holds it, and say so; one it does not hold is refused, saying why. A change outside your worktree is refused (the system temp folder aside, for scratch files of your own), and so is a command that reaches the developer's folder. Your commands get FILAMENT_WORKTREE and FILAMENT_PROJECT, these two folders, in their environment.]",
  );
  const acp = SUBAGENT_NOTES.agentWorktree("W:/t", "P:/proj");
  for (const note of [loop, acp]) for (const word of ["W:/t", "P:/proj", "FILAMENT_WORKTREE", "FILAMENT_PROJECT"]) assert.ok(note.includes(word), `${word} in ${note}`);
  assert.ok(!/—|--/.test(loop) && !/—|--/.test(acp), "no em dash in an agent's words");
});

// @ts-check
// Exercise the real session route and a new turn with two independent repositories and a fake model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import fs, { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { PassThrough, Readable } from "node:stream";
import { runCli } from "../src/cli/main.js";
import { connectMcp } from "../src/adapters/tools/mcp-client.js";
import { createTurnTree } from "../src/app/turn-tree.js";
import { createWorktreeSets } from "../src/app/worktree-sets.js";
import { planFiles, putBack } from "../src/app/sessions/rewind.js";
import { stageRewind } from "../src/app/worktree-apply.js";
import { normalizeCwd, projectIdOf } from "../src/core/project-id.js";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE, SELF, selfEnv } from "./helpers/runtime.js";

/** @param {string} cwd @param {string[]} args */
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", windowsHide: true }).trim();
const hasGit = (() => {
  try { return !!git(tmpdir(), "--version"); } catch { return false; }
})();

/** @param {import("node:test").TestContext} t @param {{agent?: boolean | "codex" | "cursor-sdk", restricted?: boolean, tools?: boolean | (() => string), hold?: Promise<unknown> | (() => Promise<unknown> | null) | null, foldersOf?: (home: string, base: string) => string[], script?: { name: string, input: object }[]}} [options]  `hold`: what each model call waits for, or what says it as each comes */
async function fixture(t, { agent = false, restricted = false, tools = false, hold = null, foldersOf, script } = {}) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-multi-")));
  /** @type {(() => Promise<unknown>)[]} */
  const cleanup = [];
  t.after(async () => {
    try { for (const close of cleanup.reverse()) await close(); }
    finally { await removeDirs(base); }
  });
  const seen = join(base, "seen.jsonl");
  if (agent === "cursor-sdk") {
    const previous = process.env.FAKE_SDK_LOG;
    process.env.FAKE_SDK_LOG = seen;
    t.after(() => {
      if (previous === undefined) delete process.env.FAKE_SDK_LOG;
      else process.env.FAKE_SDK_LOG = previous;
    });
  }
  const home = join(base, "project");
  const folders = foldersOf?.(home, base) ?? [join(home, "game"), join(base, "tools")];
  for (const [i, cwd] of folders.entries()) {
    mkdirSync(cwd, { recursive: true });
    git(cwd, "init", "-q", "-b", "main");
    writeFileSync(join(cwd, "version.txt"), "base-" + i);
    git(cwd, "add", "-f", "version.txt");
    git(cwd, "commit", "-qm", "initial");
  }
  /** @type {any[]} */
  const calls = [];
  const up = await fakeUpstream(async (call) => {
    calls.push(call.body);
    if (hold) await (typeof hold === "function" ? hold() : hold);
    if (script?.length && call.kind === "anthropic" && call.body.tools?.some((/** @type {any} */ tool) => tool.name === script[0].name)) {
      const blocks = script.splice(0).map((tool, i) => ({ type: "tool_use", id: "op" + calls.length + "_" + i, ...tool }));
      return anthropicReply("", { model: "brain-model", stop: "tool_use", blocks });
    }
    if (tools && calls.length === 1) return anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [
      { type: "tool_use", id: "r1", name: "read", input: { path: "game/version.txt" } },
      { type: "tool_use", id: "r2", name: "read", input: { path: typeof tools === "function" ? tools() : "tools/version.txt" } },
      { type: "tool_use", id: "w1", name: "write", input: { path: "tools/new.txt", content: "made" } },
    ] });
    return anthropicReply("Done.", { model: "brain-model" });
  });
  cleanup.push(async () => up.close());
  /** @param {string} [dataDir] */
  const start = (dataDir) => startApp({
    dataDir, keep: true,
    memory: true,
    ...(agent === "cursor-sdk" ? { overrides: { cursorSdkLoader: () => import(pathToFileURL(join(import.meta.dirname, "fixtures", "fake-cursor-sdk.mjs")).href) } } : {}),
    configure(cfg) {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
      cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      if (agent) {
        const common = { cwdDefault: home, cwdAllowlist: [restricted ? home : base], permissions: "allow-all", hints: false };
        cfg.upstreams.push({ id: "fixture", name: "fixture", ...(agent === "cursor-sdk"
          ? { type: agent, apiKey: "ck-test", acp: { ...common, clientBridge: "prompts" } }
          : agent === "codex"
          ? { type: agent, acp: { ...common, home: base, command: NODE, args: [join(import.meta.dirname, "fixtures", "fake-codex-app-server.mjs")], env: { FAKE_CODEX_CALLS: seen } } }
          : { type: "acp", acp: {
          command: NODE, args: [join(import.meta.dirname, "fixtures", "fake-acp-agent.mjs")],
          env: { FAKE_ACP_SEEN: seen, FAKE_ACP_CALLS: join(base, "calls.jsonl"), FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SESSION_CAPS: "additionalDirectories,resume" },
          ...common,
        } }) });
        cfg.routes.push({ match: "fixture/*", upstream: "fixture", upstreamModel: "{1}", enabled: true });
      }
      cfg.memory.autopilot = { enabled: false };
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [base], readerModel: "" };
    },
  });
  let shim = await start();
  cleanup.push(async () => {
    await shim.stop();
    await removeDirs(shim.dataDir);
  });
  const restart = async () => {
    await shim.stop();
    shim = await start(shim.dataDir);
    return shim;
  };
  const route = "/api/git/repositories";
  const first = await (await shim.api(route + "?cwd=" + encodeURIComponent(home))).json();
  const saved = await shim.post(route, { cwd: home, folders, revision: first.revision });
  assert.equal(saved.status, 200, await saved.clone().text());
  const selected = await saved.json();
  const repositories = { revision: selected.revision, ids: selected.members.map((/** @type {any} */ m) => m.id) };
  /** @param {any} [over] */
  const create = (over = {}) => shim.post("/api/sessions", {
    model: agent === "codex" ? "fixture/gpt-6-astra" : agent === "cursor-sdk" ? "fixture/grok-4.6" : agent ? "fixture/fake-a" : "agent/brain-model",
    cwd: home, worktree: { name: "feature", repositories, ...over },
    settings: {
      loop: { addedFolders: [home, folders[1]] },
      ...(agent && tools ? { plugins: { mcp: [{ name: "ref", command: NODE, args: [join(import.meta.dirname, "fixtures", "mcp-reference-server.mjs")], cwd: folders[1] }] } } : {}),
    },
  });
  /** @param {string} id */
  const send = (id) => shim.post("/api/sessions/" + id + "/turns", { content: "hello", stream: false });
  const archive = /** @type {import("../src/services/memory/archive.js").Archive} */ (shim.app.memory.archive);
  return { shim, restart, base, home, folders, repositories, create, send, calls, archive, seen };
}

test("inventory changes stay together across four repositories, a pinned submodule and restart", { skip: !hasGit }, async (t) => {
  const dirs = ["UnityClient", "GameServer", "AdminDashboard", "SharedContracts"];
  const paths = dirs.map((dir) => dir + "/inventory.txt");
  /** @type {{ name: string, input: object }[]} */
  const script = paths.map((path) => ({ name: "write", input: { path, content: path } }));
  const f = await fixture(t, {
    foldersOf: (home, base) => dirs.map((dir) => join(dir === "SharedContracts" ? base : home, dir)),
    script,
  });
  for (const dir of f.folders) {
    writeFileSync(join(dir, ".gitignore"), "!inventory.txt\n");
    git(dir, "add", "-f", ".gitignore");
    git(dir, "commit", "-qm", "Include inventory files");
  }
  const [client, server, , contracts] = f.folders;
  const pin = git(contracts, "rev-parse", "HEAD");
  git(client, "-c", "protocol.file.allow=always", "submodule", "add", "-q", contracts, "lib/contracts");
  git(client, "commit", "-qm", "Pin contracts");
  writeFileSync(join(contracts, "version.txt"), "new contracts");
  git(contracts, "commit", "-qam", "Advance contracts");
  for (const dir of f.folders) writeFileSync(join(dir, "version.txt"), "local");
  git(server, "add", "version.txt");
  writeFileSync(join(server, "version.txt"), "after staging");
  const sources = () => [...f.folders, join(client, "lib", "contracts")].map((dir) => [
    git(dir, "rev-parse", "HEAD"), git(dir, "ls-files", "--stage"), git(dir, "status", "--short", "--branch"),
    readFileSync(join(dir, "version.txt"), "utf8"), existsSync(join(dir, "inventory.txt")),
  ]);
  const before = sources();
  const name = "inventory-system";
  const planned = await f.shim.post("/api/git/repositories/preview", { cwd: f.home, name, repositories: f.repositories });
  assert.equal(planned.status, 200, await planned.clone().text());
  const plan = await planned.json();
  assert.equal(plan.members.length, 4);
  assert.equal(plan.members[0].submodules, 1);
  assert.ok(plan.members.every((/** @type {any} */ m) => m.uncommitted));
  const res = await f.create({ name, preview: plan.preview });
  assert.equal(res.status, 200, await res.clone().text());
  const chat = await res.json();
  const copies = dirs.map((dir) => join(chat.cwd, dir));
  const inventory = () => paths.map((file) => existsSync(join(chat.cwd, file)));
  const checkPin = (/** @type {string} */ root) => {
    const sub = join(root, dirs[0], "lib", "contracts");
    assert.equal(git(sub, "rev-parse", "HEAD"), pin);
    assert.equal(git(sub, "branch", "--show-current"), "");
    assert.equal(readFileSync(join(sub, "version.txt"), "utf8"), "base-3");
    assert.equal(readFileSync(join(root, dirs[3], "version.txt"), "utf8"), "new contracts");
  };
  const checkCopies = (/** @type {string[]} */ tips) => {
    checkPin(chat.cwd);
    for (const [i, dir] of copies.entries()) {
      assert.equal(git(dir, "rev-parse", "HEAD"), tips[i]);
      assert.equal(git(dir, "branch", "--show-current"), name);
      assert.equal(git(dir, "status", "--porcelain"), "");
    }
  };
  const initial = f.folders.map((dir) => git(dir, "rev-parse", "HEAD"));
  checkCopies(initial);
  const registry = f.shim.app.subagents;
  const launch = registry.launch({ origin: "owner", chainId: chat.id, prompt: "Add inventory.", worker: "builder", worktree: true });
  if (!launch.ok) assert.fail(launch.error);
  await launch.done;
  const [builder] = registry.list(chat.id);
  assert.equal(builder.status, "done");
  assert.ok(builder.work?.folder);
  assert.notEqual(normalizeCwd(builder.work.folder), normalizeCwd(chat.cwd));
  checkPin(builder.work.folder);
  assert.deepEqual(inventory(), dirs.map(() => false));
  assert.deepEqual(sources(), before);

  const reopened = await f.restart();
  const workers = reopened.app.subagents;
  const review = await workers.changes(launch.id, chat.id);
  if (!review.ok) assert.fail(review.error);
  assert.deepEqual(review.files.map((file) => file.path).sort(), [...paths].sort());
  script.push({ name: "agent", input: { description: "Apply inventory", agent_id: launch.id, apply_changes: true } });
  const first = await f.send(chat.id);
  assert.equal(first.status, 200, await first.clone().text());
  assert.equal(script.length, 0);
  const { archive } = reopened.app.memory;
  assert.ok(archive);
  const [turn] = archive.getTurns(chat.id);
  const changes = await (await reopened.api("/api/git/changes?cwd=" + encodeURIComponent(chat.cwd) + "&chain=" + chat.id + "&fresh=1")).json();
  for (const [i, dir] of copies.entries()) {
    assert.equal(readFileSync(join(dir, "inventory.txt"), "utf8"), paths[i]);
    const place = changes.places.find((/** @type {any} */ p) => normalizeCwd(p.place) === normalizeCwd(dir));
    const file = place.files.find((/** @type {any} */ f) => f.path === "inventory.txt");
    assert.equal(file.by[0]?.agent, launch.id);
    const snapshot = turn.meta?.worktreeSnapshot?.[dirs[i]];
    assert.equal(snapshot?.head, initial[i]);
    assert.equal(git(dir, "show", snapshot.at + ":inventory.txt"), paths[i]);
  }
  assert.deepEqual(sources(), before);
  const released = await workers.forget(launch.id, chat.id);
  if (!released.ok) assert.fail(released.error);
  const rewind = "/api/sessions/" + chat.id + "/rewind";
  const rolled = await reopened.post(rewind, { turn: 1, what: "both" });
  assert.equal(rolled.status, 200, await rolled.clone().text());
  assert.deepEqual(inventory(), dirs.map(() => false));
  assert.ok(archive.getTurns(chat.id)[0].meta?.rewound?.line);
  let next = await f.restart();
  const undo = await next.post(rewind + "/undo", {});
  assert.equal(undo.status, 200, await undo.clone().text());
  assert.ok(next.app.memory.archive);
  assert.equal(next.app.memory.archive.getTurns(chat.id)[0].meta?.rewound, undefined);
  const sets = "/api/git/worktree-sets";
  const manage = async (/** @type {string} */ action) => {
    const [set] = (await (await next.api(sets + "?chain=" + chat.id + "&details=1")).json()).sets;
    return next.post(sets, { cwd: f.home, id: set.id, version: set.version, action });
  };
  const dirty = await manage("archive");
  assert.equal(dirty.status, 409, await dirty.clone().text());
  assert.match((await dirty.json()).error, /still has changes/);
  for (const [i, dir] of copies.entries()) {
    assert.equal(readFileSync(join(dir, "inventory.txt"), "utf8"), paths[i]);
    git(dir, "add", "inventory.txt");
    git(dir, "commit", "-qm", "Keep inventory");
  }
  const saved = copies.map((dir) => git(dir, "rev-parse", "HEAD"));
  const archived = await manage("archive");
  assert.equal(archived.status, 200, await archived.clone().text());
  assert.equal(existsSync(chat.cwd), false);
  next = await f.restart();
  const restored = await manage("restore");
  assert.equal(restored.status, 200, await restored.clone().text());
  checkCopies(saved);
  for (const file of paths) assert.equal(readFileSync(join(chat.cwd, file), "utf8"), file);
  assert.deepEqual(sources(), before);
});

test("the CLI freezes a project selection and starts only its reviewed worktrees", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  /** @param {string[]} args @param {number} [expected] @param {string} [folder] */
  const run = async (args, expected = 0, folder = f.home) => {
    const out = [], err = [];
    const code = await runCli([...args, "--folder", folder, "--json"], {
      dataDir: f.shim.dataDir, term: /** @type {any} */ ({ input: Readable.from([]), output: new PassThrough(), tty: false }),
      out: (s) => out.push(s), err: (s) => err.push(s), write: () => {},
    });
    assert.equal(code, expected, err.join(" "));
    return expected || args[0] === "chat" ? err.join(" ") : JSON.parse(out.join(""));
  };
  const before = await run(["repositories"]);
  assert.deepEqual(before.members.map((/** @type {any} */ m) => m.folder), f.folders);
  // (fails before: yes — the range read for 0.9.94: a relative --folder went as typed, and the server takes only an
  // absolute folder, though `chat --folder` resolves the same flag)
  assert.deepEqual(await run(["repositories"], 0, relative(process.cwd(), f.home)), before, "a folder relative to this one");
  const saved = await run(["repositories", "save", "--revision", before.revision, "--folders", JSON.stringify(f.folders)]);
  const ids = saved.members.map((/** @type {any} */ m) => m.id);
  const flags = ["--repositories", ids.join(","), "--revision", saved.revision, "--branch", "from-cli", "--bases", JSON.stringify({ [ids[1]]: "main" })];
  const plan = await run(["repositories", "preview", ...flags]);
  assert.equal(plan.members[1].from, "main");
  const send = ["chat", "--model", "agent/brain-model", ...flags, "go"];
  assert.match(await run(send, 2), /preview/);
  assert.equal(f.archive.worktreeSets().length, 0);
  await run([...send, "--preview", plan.preview]);
  const [set] = (await run(["repositories", "status"])).sets;
  assert.equal(set.root, plan.root);
  assert.equal(set.members.length, 2);
  assert.equal(f.calls.length, 1);
  await run(["repositories", "archive", set.id, "--version", String(set.version)]);
  assert.equal(existsSync(set.root), false);
  const [archived] = (await run(["repositories", "status"])).sets;
  await promisify(execFile)(SELF, ["bin/filament.js", "--data-dir", f.shim.dataDir,
    "repositories", "restore", set.id, "--version", String(archived.version), "--folder", f.home, "--json"], { env: selfEnv(), windowsHide: true });
  assert.equal(existsSync(set.root), true);
});

test("the repository preview selects local bases, offers a common free name and binds what Start showed", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const [game, tools] = f.folders;
  const [id] = f.repositories.ids;
  const at = git(game, "rev-parse", "HEAD");
  git(game, "branch", "release/demo");
  git(game, "commit", "--allow-empty", "-qm", "new");
  git(tools, "branch", "feature");
  writeFileSync(join(tools, "draft"), "stay");
  const path = "/api/git/repositories";
  const inspect = async () => (await f.shim.api(path + "?details=1&cwd=" + encodeURIComponent(f.home))).json();
  const info = await inspect();
  assert.deepEqual(info.members[0].branches, ["main", "release/demo"]);
  assert.equal(info.members[0].current, "main");
  const repositories = { ...f.repositories, bases: { [id]: "release/demo" } };
  const preview = (name = "feature", choice = repositories) => f.shim.post(path + "/preview", { cwd: f.home, name, repositories: choice });
  const planned = await preview();
  assert.equal(planned.status, 200, await planned.clone().text());
  const p = await planned.json();
  assert.equal(p.name, "feature-2");
  assert.equal(p.members[0].base, at);
  assert.equal(p.members[0].from, "release/demo");
  assert.equal(p.members[1].uncommitted, 1);
  assert.equal(p.members[1].conflict, true);
  assert.equal(p.members[1].dest, join(p.root, "tools"));
  assert.ok(p.preview);
  assert.equal(existsSync(p.root), false);
  assert.equal(f.archive.worktreeSets().length, 0);
  assert.equal((await preview("free", { ...repositories, bases: { [id]: "HEAD~1" } })).status, 409);
  assert.equal((await f.create({ repositories, preview: p.preview })).status, 409, "typed name taken");
  git(game, "branch", "-f", "release/demo", "main");
  const stale = await f.create({ name: p.name, repositories, preview: p.preview });
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /preview/i);
  assert.equal(existsSync(p.root), false);
  git(game, "branch", "-f", "release/demo", at);
  const made = await f.create({ name: p.name, repositories, preview: (await (await preview(p.name)).json()).preview });
  assert.equal(made.status, 200, await made.clone().text());
  assert.equal(git(p.members[0].dest, "rev-parse", "HEAD"), at);
  assert.equal(git(game, "branch", "--show-current"), "main");
  assert.notEqual(git(game, "rev-parse", "HEAD"), at);
  assert.equal(existsSync(join(p.members[1].dest, "draft")), false);
  renameSync(tools, tools + "-away");
  assert.match((await inspect()).members[1].error, /missing/);
  assert.equal((await preview()).status, 404);
});

test("two simultaneous starts from the same preview create just one complete chat", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const planned = await f.shim.post("/api/git/repositories/preview", { cwd: f.home, name: "feature", repositories: f.repositories });
  assert.equal(planned.status, 200, await planned.clone().text());
  const { preview, root } = await planned.json();
  const start = () => f.create({ preview, made: true });
  const results = await Promise.all([start(), start()]);
  const [winner, other] = results.sort((a, b) => a.status - b.status);
  assert.equal(winner.status, 200, await winner.clone().text());
  assert.equal(other.status, 409, await other.clone().text());
  const chat = await winner.json();
  assert.equal(chat.cwd, root);
  const sets = f.archive.worktreeSets();
  assert.equal(sets.length, 1);
  assert.equal(sets[0].owner, chat.id);
  assert.equal(sets[0].phase, "ready");
  for (const [i, dir] of f.folders.entries()) {
    assert.equal(git(dir, "branch", "--format=%(refname:short)", "--list", "feature*"), "feature");
    assert.equal(git(dir, "branch", "--show-current"), "main");
    assert.equal(git(dir, "status", "--porcelain"), "");
    const copy = join(root, ["game", "tools"][i]);
    assert.equal(git(copy, "branch", "--show-current"), "feature");
    assert.equal(git(copy, "rev-parse", "HEAD"), git(dir, "rev-parse", "HEAD"));
  }
});

test("the repository preview reports a coding agent that cannot open the planned root", { skip: !hasGit }, async (t) => {
  const f = await fixture(t, { agent: true, restricted: true });
  const res = await f.shim.post("/api/git/repositories/preview", { cwd: f.home, repositories: f.repositories, name: "task", model: "fixture/fake-a" });
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /allowed folders/);
  assert.deepEqual(f.archive.worktreeSets(), []);
});

test("worktree set progress belongs to a project and archive, restore and retry use its checked version", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const path = "/api/git/worktree-sets";
  const list = async (cwd = f.home) => {
    const r = await f.shim.api(path + "?cwd=" + encodeURIComponent(cwd));
    assert.equal(r.status, 200, await r.clone().text());
    return (await r.json()).sets;
  };
  assert.deepEqual(await list(), []);
  const chat = await (await f.create()).json();
  const [run] = await list();
  assert.equal(run.id, chat.worktree.setId);
  assert.deepEqual(run.members.map((/** @type {any} */ m) => m.state), ["ready", "ready"]);
  assert.equal(run.members[0].common, undefined);
  assert.equal(run.members[0].identity, undefined);
  assert.deepEqual(await list(f.folders[1]), []);
  const members = async () => (await (await f.shim.api(path + "?chain=" + chat.id + "&details=1")).json()).sets[0];
  /** @param {string} action @param {any} set @param {string} [cwd] */
  const change = (action, set, cwd = f.home) => f.shim.post(path, { cwd, id: set.id, version: set.version, action });
  assert.equal((await change("discard", run)).status, 400);
  assert.equal((await change("archive", run, f.folders[1])).status, 404);
  const [game, tools] = run.members;
  renameSync(tools.dest, tools.dest + "-away");
  const partial = await members();
  assert.equal(partial.members[0].state, "ready");
  assert.ok(partial.members[1].error);
  assert.equal((await change("archive", run)).status, 409);
  renameSync(tools.dest + "-away", tools.dest);
  const draft = join(game.dest, "edit");
  writeFileSync(draft, "kept");
  assert.equal((await change("archive", run)).status, 409);
  assert.equal(readFileSync(draft, "utf8"), "kept");
  git(game.dest, "add", "edit");
  git(game.dest, "commit", "-qm", "keep changes");
  const res = await change("archive", run);
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(existsSync(run.root), false);
  const saved = await members();
  assert.equal(saved.phase, "archived");
  assert.equal((await change("restore", run)).status, 409);
  assert.equal((await change("restore", saved)).status, 200);
  assert.equal(readFileSync(draft, "utf8"), "kept");
  assert.equal((await members()).phase, "ready");
  // The same journal survives a failed cleanup when the original picker has since changed.
  const row = f.archive.worktreeSets(run.id)[0];
  f.archive.keepWorktreeSet({ ...row, phase: "archiving", error: "checkout busy" });
  const edited = await f.shim.post("/api/git/repositories", { cwd: f.home, revision: f.repositories.revision, folders: [] });
  assert.equal(edited.status, 200);
  assert.equal(readFileSync(draft, "utf8"), "kept");
  const [failed] = await list();
  assert.equal(failed.error, "checkout busy");
  assert.equal((await change("recover", failed)).status, 200);
  assert.equal((await members()).phase, "archived");
  assert.equal(git(f.folders[0], "show", "feature:edit"), "kept");
});

test("a builder sees uncommitted inputs in both repositories and keeps its own edits separate", { skip: !hasGit }, async (t) => {
  let path = "";
  const f = await fixture(t, { tools: () => path });
  const chat = await (await f.create()).json();
  path = join(chat.cwd, "tools", "version.txt");
  for (const dir of ["game", "tools"]) writeFileSync(join(chat.cwd, dir, "version.txt"), "mine-" + dir);
  writeFileSync(join(chat.cwd, "game", "extra.txt"), "extra");
  writeFileSync(join(chat.cwd, "game", ".gitignore"), "node_modules/\n");
  mkdirSync(join(chat.cwd, "game", "node_modules"));
  writeFileSync(join(chat.cwd, "game", "node_modules", "dependency.txt"), "private");
  const registry = f.shim.app.subagents;
  const launched = registry.launch({ origin: "owner", chainId: chat.id, prompt: "Work in your copy.", worker: "builder", worktree: true });
  if (!launched.ok) assert.fail(launched.error);
  await launched.done;
  const row = registry.list(chat.id).find((r) => r.id === launched.id);
  assert.ok(row?.work?.folder, JSON.stringify([row?.status, row?.shares, row?.noCopy, row?.work]));
  assert.notEqual(row.work.folder, chat.cwd);
  assert.equal(await launched.tree, true);
  assert.equal(readFileSync(join(row.work.folder, "game", "extra.txt"), "utf8"), "extra");
  assert.equal(existsSync(join(row.work.folder, "game", "node_modules")), false);
  for (const dir of ["game", "tools"]) {
    assert.equal(git(join(row.work.folder, dir), "branch", "--show-current"), "");
    assert.match(JSON.stringify(f.calls.at(-1)?.messages), new RegExp("mine-" + dir));
  }
  assert.equal(readFileSync(join(row.work.folder, "tools", "new.txt"), "utf8"), "made");
  assert.equal(existsSync(join(chat.cwd, "tools", "new.txt")), false);
  assert.deepEqual(row.work.files.map((file) => file.path), ["tools/new.txt"]);
  for (const folder of f.folders) assert.equal(git(folder, "status", "--porcelain"), "");
  const restored = (await f.restart()).app.subagents;
  const [kept] = restored.list(chat.id);
  assert.equal(kept.work?.folder, row.work.folder);
  assert.deepEqual(kept.work?.files.map((file) => file.path), ["tools/new.txt"]);
  const again = restored.followUp(launched.id, { chainId: chat.id, prompt: "Check it again." });
  if (!again.ok) assert.fail(again.error);
  await again.done;
  const after = restored.list(chat.id).find((r) => r.id === launched.id);
  assert.equal(after?.status, "done");
  assert.equal(after?.work?.folder, row.work.folder);
  assert.deepEqual(after?.work?.files.map((file) => file.path), ["tools/new.txt"]);
});

/** @param {import("node:test").TestContext} t @param {string} [first] */
async function pendingBuilder(t, first = "") {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const registry = f.shim.app.subagents;
  const launch = registry.launch({ origin: "owner", chainId: chat.id, prompt: "Read.", worker: "builder", worktree: true });
  if (!launch.ok) assert.fail(launch.error);
  await launch.done;
  const worker = registry.list(chat.id)[0].work?.folder;
  assert.ok(worker);
  const paths = ["game/version.txt", "tools/version.txt"];
  for (const name of paths) writeFileSync(join(worker, name), name === paths[0] && first ? first : "worker-" + name);
  const follow = registry.followUp(launch.id, { chainId: chat.id, prompt: "Report the edits." });
  if (!follow.ok) assert.fail(follow.error);
  await follow.done;
  assert.deepEqual(registry.list(chat.id)[0].work?.files.map((x) => x.path), paths);
  return { ...f, chat, worker, paths, registry, id: launch.id };
}

// (fails before: no — the lead's owed test for A3 (P2, P3, P3b): every Apply reads the rounds' clock before its first
// write, through the one helper they share; this one a set's, each copy's record handed that moment)
test("a set's Apply reads the rounds' clock before its first write, and hands that moment on for each copy", { skip: !hasGit }, async (t) => {
  const f = await pendingBuilder(t);
  const memory = f.shim.app.memory;
  const archive = /** @type {NonNullable<typeof memory.archive>} */ (memory.archive);
  const [clock, record] = [archive.roundsNow, memory.recordApplied];
  const first = join(f.chat.cwd, f.paths[0]);
  /** Each moment the rounds' clock handed out, and whether the worker's first file was in the chat's folder then. */
  const read = new Map();
  /** @type {number[]} */
  const since = [];
  archive.roundsNow = () => {
    const at = clock();
    read.set(at, readFileSync(first, "utf8") !== "base-0");
    return at;
  };
  memory.recordApplied = (/** @type {any} */ id, /** @type {any} */ o) => (since.push(o.since), record.call(memory, id, o));
  /** @type {any} */
  let applied;
  try {
    applied = await f.registry.apply(f.id, f.chat.id, "owner");
  } finally {
    archive.roundsNow = clock;
    memory.recordApplied = record;
  }
  assert.equal(applied.ok, true, applied.error);
  assert.equal(readFileSync(first, "utf8"), "worker-" + f.paths[0]);
  assert.deepEqual(since.map((at) => read.get(at)), [false, false], "each copy's record holds a moment before the first write");
});

test("a deleted chat's remaining builder can be released only after saving and clearing its changes", { skip: !hasGit }, async (t) => {
  const f = await pendingBuilder(t);
  const path = "/api/git/worktree-sets";
  const list = async () => (await (await f.shim.api(path + "?cwd=" + encodeURIComponent(f.home))).json()).sets;
  assert.equal((await list()).length, 1);
  assert.equal((await f.shim.post("/api/memory/sessions/" + f.chat.id + "/delete", {})).status, 200);
  const copy = (await list()).find((/** @type {any} */ s) => s.root === f.worker);
  assert.equal(copy?.action, "discard");
  const discard = () => f.shim.post(path, { cwd: f.home, id: copy.id, version: copy.version, action: "discard" });
  assert.equal((await discard()).status, 409);
  for (const name of f.paths) {
    const file = join(f.worker, name);
    assert.equal(readFileSync(file, "utf8"), "worker-" + name);
    writeFileSync(join(f.chat.cwd, name), readFileSync(file));
    git(join(f.worker, name.split("/")[0]), "restore", "version.txt");
  }
  assert.equal((await discard()).status, 200);
  assert.equal(existsSync(f.worker), false);
  for (const name of f.paths) assert.equal(readFileSync(join(f.chat.cwd, name), "utf8"), "worker-" + name);
});

test("a running builder's diff comes from its own confirmed checkout", { skip: !hasGit }, async (t) => {
  let release = () => {};
  const hold = new Promise((resolve) => { release = () => resolve(null); });
  const f = await fixture(t, { hold });
  const chat = await (await f.create()).json();
  const registry = f.shim.app.subagents;
  const launch = registry.launch({ origin: "owner", chainId: chat.id, prompt: "Read.", worker: "builder", worktree: true });
  if (!launch.ok) assert.fail(launch.error);
  try {
    await until(() => f.calls.length, "the worker awaiting an answer");
    const worker = registry.list(chat.id)[0].work?.folder;
    assert.ok(worker);
    const copy = f.archive.worktreeSets().find((s) => s.root === worker);
    assert.deepEqual(registry.usingSet(copy.id), [chat.id]);
    const tools = join(worker, "tools");
    writeFileSync(join(tools, "version.txt"), "worker edit");
    const where = "?cwd=" + encodeURIComponent(chat.cwd) + "&chain=" + chat.id;
    const changes = async () => (await (await f.shim.api("/api/git/changes" + where + "&fresh=1")).json()).places.find((/** @type {any} */ p) => p.sub === launch.id);
    const p = await changes();
    assert.equal(p.ok, true, p.error);
    assert.equal(p.files[0].path, "tools/version.txt");
    const diff = () => f.shim.api("/api/git/branch" + where + "&worker=" + launch.id + "&place=" + encodeURIComponent(p.files[0].place) + "&path=version.txt");
    assert.match((await (await diff()).json()).patch, /worker edit/);
    const away = join(worker, "away");
    renameSync(tools, away);
    try {
      mkdirSync(tools);
      git(tools, "init", "-q");
      writeFileSync(join(tools, "version.txt"), "other text");
      assert.equal((await diff()).status, 409);
      assert.equal((await changes()).ok, false);
    } finally {
      renameSync(tools, join(f.base, "replacement"));
      renameSync(away, tools);
    }
  } finally {
    release();
    await launch.done;
  }
});

test("a large first repository cannot obscure another repository's pending diff", { skip: !hasGit }, async (t) => {
  const { chat, shim, id, registry, paths } = await pendingBuilder(t, "one long addition\n".repeat(25000));
  const all = await registry.changes(id, chat.id);
  if (!all.ok) assert.fail(all.error);
  assert.match(all.diff, /the diff is cut/);
  assert.ok(!all.diff.includes("worker-" + paths[1]));
  const url = "/api/sessions/" + chat.id + "/subagents/" + id + "/changes?path=";
  const file = await (await shim.api(url + encodeURIComponent(paths[1]))).json();
  assert.ok(file.diff.includes("worker-" + paths[1]));
  assert.deepEqual(file.files.map((/** @type {any} */ f) => f.path), [paths[1]]);
});

test("review and apply a builder's matching filenames by repository after restart", { skip: !hasGit }, async (t) => {
  const { chat, paths, restart, id, folders, worker } = await pendingBuilder(t);
  const [a, b] = paths;
  const reopened = await restart();
  const registry = reopened.app.subagents;
  const changesUrl = "/api/git/changes?cwd=" + encodeURIComponent(chat.cwd) + "&chain=" + chat.id + "&fresh=1";
  const overview = await (await reopened.api(changesUrl)).json();
  const copies = overview.places.filter((/** @type {any} */ p) => p.sub === id);
  assert.equal(copies.length, 1);
  assert.equal(copies[0].ok, true, copies[0].error);
  assert.deepEqual(copies[0].files.map((/** @type {any} */ f) => f.path), paths);
  writeFileSync(join(chat.cwd, b), "mine");
  const review = await registry.changes(id, chat.id);
  if (!review.ok) assert.fail(review.error);
  for (const name of paths) assert.ok(review.diff.includes("diff --git a/" + name + " b/" + name), review.diff);
  const url = "/api/sessions/" + chat.id + "/subagents/" + id + "/changes?path=";
  const file = await (await reopened.api(url + encodeURIComponent(b))).json();
  assert.ok(file.diff.includes("worker-" + b) && !file.diff.includes(a), file.diff);
  assert.equal((await reopened.api(url + "unknown")).status, 404);
  const filtered = await registry.changes(id, chat.id, {
    held: async (repo) => repo === join(chat.cwd, "tools") ? [{ path: "version.txt", why: "held" }] : [],
  });
  if (!filtered.ok) assert.fail(filtered.error);
  assert.deepEqual(filtered.held.map((x) => x.path), [b]);
  assert.ok(filtered.diff.includes(a) && !filtered.diff.includes(b));
  const preview = await registry.preview(id, chat.id);
  if (!preview.ok) assert.fail(preview.error);
  assert.equal(preview.folder, worker);
  assert.deepEqual(preview.conflicts.map((x) => x.path), [b]);
  const detail = await registry.compare(id, chat.id, b);
  if (!detail.ok) assert.fail(detail.error);
  assert.equal(detail.path, b);
  assert.equal(detail.kind, "lines");
  assert.equal((await registry.apply(id, chat.id)).ok, false);
  assert.equal(readFileSync(join(chat.cwd, a), "utf8"), "base-0");
  const accepted = await registry.apply(id, chat.id, "owner", { choices: { [b]: "yours" }, yours: preview.yours });
  if (!accepted.ok) assert.fail(accepted.error);
  assert.equal(readFileSync(join(chat.cwd, a), "utf8"), "worker-" + a);
  assert.equal(readFileSync(join(chat.cwd, b), "utf8"), "mine");
  const applied = await (await reopened.api(changesUrl)).json();
  const game = applied.places.find((/** @type {any} */ p) => normalizeCwd(p.place) === normalizeCwd(join(chat.cwd, "game")));
  assert.equal(game.files[0].by[0]?.agent, id);
  assert.equal(registry.list(chat.id)[0].work?.pending, 0);
  const after = (await restart()).app.subagents;
  const changes = await after.changes(id, chat.id);
  if (!changes.ok) assert.fail(changes.error);
  assert.deepEqual(changes.files, []);
  assert.equal(changes.diff, "");
  for (const folder of folders) assert.equal(git(folder, "status", "--porcelain"), "");
});

test("marking a set applied and undoing it after restart preserves both versions", { skip: !hasGit }, async (t) => {
  const { chat, paths, registry, id, restart } = await pendingBuilder(t);
  const mark = await registry.markTaken(id, chat.id);
  if (!mark.ok) assert.fail(mark.error);
  assert.deepEqual(mark.files.map((x) => x.path), paths);
  const next = (await restart()).app.subagents;
  const undo = await next.unmarkTaken(id, chat.id);
  if (!undo.ok) assert.fail(undo.error);
  assert.deepEqual(undo.files.map((x) => x.path), paths);
  assert.equal(next.list(chat.id)[0].work?.pending, 2);
  assert.deepEqual(paths.map((name) => readFileSync(join(chat.cwd, name), "utf8")), ["base-0", "base-1"]);
});

test("a graph merge checks both repositories before exposing either edit", { skip: !hasGit }, async (t) => {
  const { chat, paths, registry, id, archive } = await pendingBuilder(t);
  const read = () => paths.map((name) => readFileSync(join(chat.cwd, name), "utf8"));
  const original = read();
  const target = paths.map((p) => "worker-" + p);
  const checker = join(chat.cwd, "game", "check.cjs");
  const code = `
    const fs = require("node:fs"), assert = require("node:assert/strict");
    const paths = ${JSON.stringify(paths)};
    const read = (cwd) => paths.map(p => fs.readFileSync(require("node:path").join(cwd, p), "utf8"));
    assert.deepEqual(read(${JSON.stringify(chat.cwd)}), ${JSON.stringify(original)});
    const here = read(".");
    if (here[0] === "base-0") assert.deepEqual(here, ${JSON.stringify(original)});
    else {
      assert.deepEqual(here, ${JSON.stringify(target)});
      console.log("combined result");
      if (!fs.existsSync("tools/allowed.txt")) process.exitCode = 1;
    }
  `;
  writeFileSync(checker, code);
  registry.guard(chat.id, ["node game/check.cjs"]);
  const first = await registry.mergeTask(id, chat.id);
  assert.equal(first.ok, false);
  assert.equal(first.check?.kind, "undone", JSON.stringify(first));
  if (first.check?.kind !== "undone") assert.fail("Expected a refused merge");
  assert.match(first.check.broke.after.output, /combined result/);
  assert.equal(first.check.broke.before?.exit, 0);
  assert.deepEqual(read(), original);
  assert.equal(registry.list(chat.id)[0].work?.pending, 2);
  writeFileSync(join(chat.cwd, "tools", "allowed.txt"), "yes");
  const second = await registry.mergeTask(id, chat.id);
  if (!second.ok) assert.fail(second.error);
  assert.equal(second.check?.kind, "passed");
  assert.deepEqual(read(), target);
  assert.equal(registry.list(chat.id)[0].work?.pending, 0);
  assert.equal(archive.worktreeSets().length, 2);
});

test("a sync refuses the whole follow-up on overlap and brings both repositories in on retry", { skip: !hasGit }, async (t) => {
  const { chat, worker, registry, id, paths } = await pendingBuilder(t);
  const door = registry.openTurn({ chainId: chat.id, runId: "sync", cwd: chat.cwd, mode: "edit", model: "agent/brain-model", thinking: null, fork: null });
  t.after(() => door.close());
  const sync = (/** @type {string} */ call) => door.subagents.run({
    id: call, input: { agent_id: id, description: "Review", prompt: "Review both files.", sync: true, run_in_background: false }, emit: () => {}, signal: null,
  });
  writeFileSync(join(chat.cwd, paths[1]), "overlap");
  for (const name of paths) writeFileSync(join(chat.cwd, name + ".new"), "local");
  await assert.rejects(sync("first"), /tools\/version.txt/);
  for (const name of paths) assert.equal(existsSync(join(worker, name + ".new")), false);
  writeFileSync(join(chat.cwd, paths[1]), "base-1");
  const result = await sync("again");
  for (const name of paths) {
    assert.equal(readFileSync(join(worker, name + ".new"), "utf8"), "local", result.text);
    assert.equal(readFileSync(join(worker, name), "utf8"), "worker-" + name);
  }
  assert.deepEqual(registry.list(chat.id)[0].work?.files.map((x) => x.path), paths);
});

test("a builder cannot begin a new report while Apply is consuming the previous one", { skip: !hasGit }, async (t) => {
  const { chat, registry, id } = await pendingBuilder(t);
  const applying = registry.apply(id, chat.id);
  const follow = registry.followUp(id, { chainId: chat.id, prompt: "Do more." });
  const result = await applying;
  if (follow.ok) await follow.done;
  assert.equal(follow.ok, false);
  if (!follow.ok) assert.match(follow.error, /appl/i);
  if (!result.ok) assert.fail(result.error);
});

test("a builder which restored its original files can release its clean copies", { skip: !hasGit }, async (t) => {
  const { chat, registry, worker, id, paths } = await pendingBuilder(t);
  for (const [i, path] of paths.entries()) writeFileSync(join(worker, path), "base-" + i);
  const follow = registry.followUp(id, { chainId: chat.id, prompt: "Report again." });
  if (!follow.ok) assert.fail(follow.error);
  await follow.done;
  assert.equal(registry.list(chat.id)[0].work?.pending, 0);
  const result = await registry.forget(id, chat.id);
  if (!result.ok) assert.fail(result.error);
  assert.equal(existsSync(worker), false);
});

test("sending a builder back merges the whole set into its copies and keeps the chat intact", { skip: !hasGit }, async (t) => {
  const { chat, worker, registry, id, paths } = await pendingBuilder(t);
  writeFileSync(join(chat.cwd, paths[1]), "my change");
  writeFileSync(join(chat.cwd, "game", "extra.txt"), "new input");
  const r = await registry.rebase(id, chat.id);
  if (!r.ok) assert.fail(r.error);
  assert.deepEqual(r.marked, [paths[1]]);
  await until(() => registry.list(chat.id)[0]?.status === "done", "rebased builder", { timeoutMs: 10000 });
  assert.equal(readFileSync(join(chat.cwd, paths[1]), "utf8"), "my change");
  assert.match(readFileSync(join(worker, paths[1]), "utf8"), /<<<<<<<[\s\S]*=======/);
  assert.equal(readFileSync(join(worker, "game", "extra.txt"), "utf8"), "new input");
  assert.equal(readFileSync(join(worker, paths[0]), "utf8"), "worker-" + paths[0]);
  const changes = await registry.changes(id, chat.id);
  if (!changes.ok) assert.fail(changes.error);
  assert.deepEqual(changes.files.map((f) => f.path), paths);
  const preview = await registry.preview(id, chat.id);
  if (!preview.ok) assert.fail(preview.error);
  assert.deepEqual(preview.came.filter((c) => c.how === "markers").map((c) => c.path), [paths[1]]);
});

test("an applied builder can be released unless someone edited its copies after capture", { skip: !hasGit }, async (t) => {
  const { chat, worker, registry, id, paths, archive } = await pendingBuilder(t);
  const applied = await registry.apply(id, chat.id);
  if (!applied.ok) assert.fail(applied.error);
  const file = join(worker, paths[1]);
  writeFileSync(file, "late edit");
  assert.equal((await registry.forget(id, chat.id)).ok, false);
  assert.equal(readFileSync(file, "utf8"), "late edit");
  assert.equal(readFileSync(join(worker, paths[0]), "utf8"), "worker-" + paths[0]);
  writeFileSync(file, "worker-" + paths[1]);
  const released = await registry.forget(id, chat.id);
  if (!released.ok) assert.fail(released.error);
  assert.equal(existsSync(worker), false);
  assert.equal(archive.worktreeSets().length, 1);
  for (const name of paths) assert.equal(readFileSync(join(chat.cwd, name), "utf8"), "worker-" + name);
});

test("an interrupted builder's files return to the pending list after restart", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const registry = f.shim.app.subagents;
  const launch = registry.launch({ origin: "owner", chainId: chat.id, prompt: "Check.", worktree: true });
  if (!launch.ok) assert.fail(launch.error);
  await launch.done;
  const [thread] = f.shim.app.sessions.loadSubagentThreads(chat.id);
  assert.ok(thread.work?.set);
  const root = thread.work.set.root;
  // The worker wrote after its last saved report. Its new exchange never finished.
  const last = thread.exchanges.at(-1);
  assert.ok(last);
  last.outcome = null;
  f.shim.app.sessions.saveSubagentThread(chat.id, thread, 30);
  writeFileSync(join(root, "game", "unfinished.txt"), "mine");
  const restored = (await f.restart()).app.subagents;
  await until(() => restored.list(chat.id)[0]?.work?.pending === 1, "the interrupted edit", { timeoutMs: 6000 });
  assert.equal(restored.list(chat.id)[0].work?.files[0].path, "game/unfinished.txt");
  const refused = await restored.forget(launch.id, chat.id);
  assert.equal(refused.ok, false);
  assert.equal(readFileSync(join(root, "game", "unfinished.txt"), "utf8"), "mine");
  assert.equal(restored.list(chat.id).length, 1);
});

test("a reviewer reads the selected set without editing it or making a third copy", { skip: !hasGit }, async (t) => {
  const f = await fixture(t, { tools: true });
  const chat = await (await f.create()).json();
  writeFileSync(join(chat.cwd, "game", "version.txt"), "review input");
  const registry = f.shim.app.subagents;
  const launch = registry.launch({ origin: "owner", chainId: chat.id, prompt: "Review.", worker: "reviewer" });
  if (!launch.ok) assert.fail(launch.error);
  await launch.done;
  const [row] = registry.list(chat.id);
  assert.equal(row.may, "read");
  assert.equal(row.work, null);
  assert.match(JSON.stringify(f.calls.at(-1)?.messages), /review input/);
  assert.equal(existsSync(join(chat.cwd, "tools", "new.txt")), false);
  assert.equal(f.archive.worktreeSets().length, 1);
  renameSync(join(chat.cwd, "tools"), join(chat.cwd, "missing"));
  const count = f.calls.length;
  const missing = registry.launch({ origin: "owner", chainId: chat.id, prompt: "Review.", worker: "reviewer" });
  if (missing.ok) await missing.done;
  assert.equal(f.calls.length, count);
});

test("graph checks and command lanes see the edited set in detached copies", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const registry = f.shim.app.subagents;
  const version = join(chat.cwd, "game", "version.txt");
  writeFileSync(version, "changed");
  writeFileSync(join(chat.cwd, "tools", "new.txt"), "new");
  writeFileSync(join(chat.cwd, "game", "check.cjs"), `
    const fs = require("node:fs"), assert = require("node:assert/strict");
    assert.notEqual(fs.realpathSync("."), ${JSON.stringify(chat.cwd)});
    assert.equal(fs.readFileSync("game/version.txt", "utf8"), "changed");
    assert.equal(fs.readFileSync("tools/new.txt", "utf8"), "new");
    for (const dir of ["game", "tools"]) {
      assert.equal(require("node:child_process").execFileSync("git", ["branch", "--show-current"], { cwd: dir, encoding: "utf8" }).trim(), "");
    }
    fs.writeFileSync("game/version.txt", "only in the copy");
    console.log("checked both");
  `);
  const command = "node game/check.cjs";
  const check = await registry.checkFolder(chat.id, [command], { id: "check-1" });
  if (!check.ran) assert.fail(check.words);
  assert.equal(check.runs[0].exit, 0, check.runs[0].output);
  assert.match(check.runs[0].output, /checked both/);
  assert.equal(readFileSync(version, "utf8"), "changed");
  assert.equal(f.archive.worktreeSets().length, 1);
  const jobs = ["a", "b", "c"].map((item) => ({ item, steps: [{ command, invert: false }] }));
  const runs = await registry.runCommands(chat.id, jobs, {
    id: "cmd-1", lanes: 2, progress: () => writeFileSync(version, "user typed"),
  });
  if (!runs.ran) assert.fail(runs.words);
  assert.equal(runs.lanes, 2);
  assert.equal(runs.runs.length, 3);
  for (const run of runs.runs) assert.equal(run.exit, 0, run.output);
  assert.equal(readFileSync(version, "utf8"), "user typed");
  assert.equal(f.archive.worktreeSets().length, 1);
  const refused = await registry.checkFolder(chat.id, [command], { id: "check-2", mode: "read-only" });
  assert.equal(refused.ran, false);
  assert.match(refused.words, /read-only/);
  assert.equal(f.archive.worktreeSets().length, 1);
});

test("a replay from the first turn keeps the original project and set", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const turn = await f.send(chat.id);
  assert.equal(turn.status, 200, await turn.clone().text());
  const r = await f.shim.post("/api/sessions/" + chat.id + "/replay-compare", { turns: 1 });
  assert.equal(r.status, 202, await r.clone().text());
  const { forkId } = await r.json();
  await until(() => f.archive.getTurns(forkId).at(-1)?.ended_at, "replay finished");
  assert.equal(f.archive.worktreeSetOf(forkId), chat.worktree.setId);
  assert.equal(f.archive.getChain(forkId)?.project_id, chat.projectId);
  assert.equal(f.archive.projects().length, 1);
});

test("a historical file fork checks out both snapshots, including a member untouched by the agent", { skip: !hasGit }, async (t) => {
  const f = await fixture(t, { tools: true });
  const chat = await (await f.create()).json();
  const game = join(chat.cwd, "game", "version.txt");
  writeFileSync(game, "uncommitted input");
  const first = await f.send(chat.id);
  assert.equal(first.status, 200, await first.clone().text());
  assert.equal(readFileSync(join(chat.cwd, "tools", "new.txt"), "utf8"), "made");
  const snapshot = f.archive.getTurns(chat.id)[0].meta?.worktreeSnapshot;
  assert.ok(snapshot?.tools);
  assert.equal(git(join(chat.cwd, "tools"), "show", snapshot.tools.at + ":new.txt"), "made");
  writeFileSync(game, "later edit");
  writeFileSync(join(chat.cwd, "tools", "new.txt"), "later tool");
  const next = await f.restart();
  const result = await next.post("/api/sessions/" + chat.id + "/fork", { atTurn: 1, worktree: true });
  assert.equal(result.status, 200, await result.clone().text());
  const fork = await result.json();
  const root = fork.tree.worktree;
  assert.ok(root && root !== chat.cwd);
  assert.equal(readFileSync(join(root, "game", "version.txt"), "utf8"), "uncommitted input");
  assert.equal(readFileSync(join(root, "tools", "new.txt"), "utf8"), "made");
  for (const dir of ["game", "tools"]) {
    const at = join(root, dir);
    assert.equal(git(at, "rev-parse", "HEAD"), git(join(chat.cwd, dir), "rev-parse", "HEAD"));
    assert.equal(git(at, "diff", "--cached", "--name-only"), "");
    assert.ok(git(at, "status", "--porcelain"));
  }
  assert.ok(next.app.memory.archive);
  const forkSet = next.app.memory.archive.worktreeSetOf(fork.chainId);
  assert.ok(forkSet && forkSet !== chat.worktree.setId);
  const second = await f.send(fork.chainId);
  assert.equal(second.status, 200, await second.clone().text());
  assert.equal(readFileSync(game, "utf8"), "later edit");
  assert.equal(readFileSync(join(chat.cwd, "tools", "new.txt"), "utf8"), "later tool");
  assert.equal(f.folders.some((p) => git(p, "status", "--porcelain")), false);
});

test("a historical fork keeps the actual commit even when it has the previous snapshot's files", { skip: !hasGit }, async (t) => {
  const f = await fixture(t, { tools: true });
  const chat = await (await f.create()).json();
  const cwd = join(chat.cwd, "tools");
  assert.equal((await f.send(chat.id)).status, 200);
  git(cwd, "add", "new.txt");
  git(cwd, "commit", "-qm", "Keep the change");
  const commit = git(cwd, "rev-parse", "HEAD");
  assert.equal((await f.send(chat.id)).status, 200);
  git(cwd, "commit", "--allow-empty", "-qm", "Later");
  const r = await f.shim.post("/api/sessions/" + chat.id + "/fork", { atTurn: 2, worktree: true });
  assert.equal(r.status, 200, await r.clone().text());
  const fork = await r.json();
  const other = join(fork.tree.worktree, "tools");
  assert.equal(git(other, "rev-parse", "HEAD"), commit);
  assert.equal(git(other, "status", "--porcelain"), "");
  const rewound = await f.shim.post("/api/sessions/" + fork.chainId + "/rewind", { turn: 1, what: "both" });
  assert.equal(rewound.status, 409, await rewound.clone().text());
  assert.match((await rewound.json()).error, /inherited/);
  assert.equal(readFileSync(join(other, "new.txt"), "utf8"), "made");
});

test("a failed final snapshot save blocks a stale fork and a partial set rewind", { skip: !hasGit }, async (t) => {
  const f = await fixture(t, { tools: true });
  const chat = await (await f.create()).json();
  const record = f.archive.mergeTurnMeta.bind(f.archive);
  let saved = 0;
  f.archive.mergeTurnMeta = (id, patch) => {
    if (patch.worktreeSnapshot && ++saved > 1) throw new Error("could not record final snapshot");
    return record(id, patch);
  };
  assert.equal((await f.send(chat.id)).status, 200);
  assert.ok(saved > 1);
  const url = "/api/sessions/" + chat.id;
  const fork = await f.shim.post(url + "/fork", { atTurn: 1, worktree: true });
  assert.equal(fork.status, 409, await fork.clone().text());
  const rewind = await f.shim.post(url + "/rewind", { turn: 1, what: "both" });
  assert.equal(rewind.status, 409, await rewind.clone().text());
  assert.match((await rewind.json()).error, /snapshot/);
  assert.equal(f.archive.getTurns(chat.id)[0].meta?.rewound, undefined);
  assert.equal(readFileSync(join(chat.cwd, "tools", "new.txt"), "utf8"), "made");
});

test("a conversation fork keeps the same set and an unavailable historical checkout never becomes a shared fork", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const first = await f.send(chat.id);
  assert.equal(first.status, 200, await first.clone().text());
  const path = "/api/sessions/" + chat.id + "/fork";
  const r = await f.shim.post(path, { atTurn: 1 });
  assert.equal(r.status, 200, await r.clone().text());
  const fork = await r.json();
  assert.equal(f.archive.worktreeSetOf(fork.chainId), chat.worktree.setId);
  const next = await f.send(fork.chainId);
  assert.equal(next.status, 200, await next.clone().text());
  // Simulate an older chat whose turn never held one of the members.
  const [turn] = f.archive.getTurns(chat.id);
  f.archive.mergeTurnMeta(turn.id, { worktreeSnapshot: { game: turn.meta?.worktreeSnapshot?.game } });
  const files = await f.shim.post(path, { atTurn: 1, worktree: true });
  assert.equal(files.status, 409, await files.clone().text());
  assert.match((await files.json()).error, /snapshot/i);
  const rewind = await f.shim.post("/api/sessions/" + chat.id + "/rewind", { turn: 1, what: "both" });
  assert.equal(rewind.status, 409, await rewind.clone().text());
  assert.match((await rewind.json()).error, /snapshot/i);
  assert.equal(f.archive.getTurns(chat.id)[0].meta?.rewound, undefined);
  renameSync(join(chat.cwd, "game"), join(chat.cwd, "away"));
  assert.equal((await f.send(fork.chainId)).status, 409);
});

/** @param {Awaited<ReturnType<typeof fixture>>} f */
async function newChild(f) {
  const chat = await (await f.create()).json();
  const child = await (await f.shim.post("/api/sessions", { cwd: f.home, model: "agent/brain-model" })).json();
  const sets = createWorktreeSets({ memory: { archive: f.archive }, config: { get: () => ({ agentLoop: { roots: [f.base] } }) }, inUse: () => null });
  const run = await sets.derive(chat.worktree.setId, chat.cwd, "thread/check", { owner: child.id });
  f.archive.mergeMeta(child.id, { cwd: run.root, worktreeSet: run.id });
  return { chat, child, run };
}

test("a flow reader holds the writer's worktrees until it finishes under the lead chat", { skip: !hasGit }, async (t) => {
  let release = () => {};
  const hold = new Promise((resolve) => { release = () => resolve(null); });
  const f = await fixture(t, { hold });
  const { chat, child, run } = await newChild(f);
  const launch = f.shim.app.subagents.launch({ origin: "flow", chainId: chat.id, prompt: "Review.", worker: "reviewer",
    may: "read", cwd: run.root, worktreeSet: run.id });
  if (!launch.ok) assert.fail(launch.error);
  try {
    await until(() => f.calls.length, "flow reader awaiting an answer");
    assert.equal((await f.shim.post("/api/memory/sessions/" + child.id + "/delete", {})).status, 200);
    assert.equal(f.archive.worktreeSets(run.id)[0].phase, "ready");
    assert.equal((await f.shim.post("/api/git/worktree-sets", { cwd: f.home, id: run.id, version: run.version, action: "archive" })).status, 409);
  } finally {
    release();
    await launch.done;
  }
  await until(() => f.archive.worktreeSets(run.id)[0].phase === "archived", "last reader released the set");
});

test("a shared turn holds a deleted thread's set until the turn lets go", { skip: !hasGit }, async (t) => {
  let release = () => {};
  const hold = new Promise((resolve) => { release = () => resolve(null); });
  const f = await fixture(t, { hold });
  const { child, run } = await newChild(f);
  const sibling = await (await f.shim.post("/api/sessions", { cwd: f.home, model: "agent/brain-model" })).json();
  f.archive.mergeMeta(sibling.id, { cwd: run.root, worktreeSet: run.id, worktreeSetOwner: child.id });
  const sent = f.send(sibling.id);
  try {
    await until(() => f.calls.length, "shared turn in flight");
    for (const id of [child.id, sibling.id]) assert.equal((await f.shim.post("/api/memory/sessions/" + id + "/delete", {})).status, 200);
    assert.equal(f.archive.worktreeSets(run.id)[0].phase, "ready");
  } finally {
    release();
    await sent;
  }
  await until(() => f.archive.worktreeSets(run.id)[0].phase === "archived", "shared turn let go");
});

test("a thread whose brief never ran gives its branch back during restart", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const { chat, child, run } = await newChild(f);
  f.archive.mergeMeta(child.id, { threadStart: { starter: chat.id, title: "Check", notify: false,
    tree: { main: chat.cwd, folder: run.root, branch: run.branch, setId: run.id } } });
  const next = await f.restart();
  await until(() => !next.app.memory.archive?.hasChain(child.id) && !existsSync(run.root), "start rolled back");
  await until(() => !next.app.memory.archive?.worktreeSets(run.id).length, "branch released");
  for (const folder of f.folders) assert.equal(git(folder, "branch", "--list", run.name), "");
});

test("a deletion interrupted before cleanup is retried once, leaving a later restore alone", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const { child, run } = await newChild(f);
  f.archive.deleteChain(child.id);
  const next = await f.restart();
  await until(() => next.app.memory.archive?.worktreeSets(run.id)[0].phase === "archived", "deleted chat cleaned up");
  const saved = next.app.memory.archive?.worktreeSets(run.id)[0];
  assert.equal((await next.post("/api/git/worktree-sets", { cwd: f.home, id: run.id, version: saved.version, action: "restore" })).status, 200);
  const again = await f.restart();
  assert.equal(again.app.memory.archive?.worktreeSets(run.id)[0].phase, "ready");
  assert.ok(existsSync(run.root));
});

test("deleting a thread releases clean checkouts and leaves edited copies visible for recovery", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const path = "/api/git/worktree-sets";
  const list = async () => (await (await f.shim.api(path + "?cwd=" + encodeURIComponent(f.home))).json()).sets;
  /** @param {string} title */
  const start = async (title) => {
    const r = await f.shim.post("/api/sessions/" + chat.id + "/threads", { title, brief: "Check the versions." });
    const { started } = await r.json();
    await until(() => f.archive.getTurns(started.id).at(-1)?.ended_at, "thread finished");
    return started;
  };
  const clean = await start("Clean");
  const dirty = await start("Edited");
  const file = join(dirty.folder, "game", "mine.txt");
  writeFileSync(file, "keep");
  assert.equal((await f.shim.post("/api/memory/sessions/" + clean.id + "/delete", {})).status, 200);
  assert.equal((await f.shim.post("/api/memory/sessions/" + dirty.id + "/delete", {})).status, 200);
  const rows = await list();
  assert.ok(rows.some((/** @type {any} */ s) => s.root === clean.folder && s.phase === "archived"));
  const parent = rows.find((/** @type {any} */ s) => s.id === chat.worktree.setId);
  const edited = rows.find((/** @type {any} */ s) => s.root === dirty.folder);
  /** @param {any} set */
  const discard = (set) => f.shim.post(path, { cwd: f.home, id: set.id, version: set.version, action: "discard" });
  const saved = rows.find((/** @type {any} */ s) => s.root === clean.folder);
  assert.equal((await f.shim.post(path, { cwd: f.home, id: saved.id, version: saved.version, action: "restore" })).status, 200);
  const restored = (await list()).find((/** @type {any} */ s) => s.id === saved.id);
  assert.equal(restored.discardable, true);
  await promisify(execFile)(SELF, ["bin/filament.js", "--data-dir", f.shim.dataDir,
    "repositories", "discard", restored.id, "--version", String(restored.version), "--folder", f.home, "--json"], { env: selfEnv(), windowsHide: true });
  assert.equal(f.archive.worktreeSets(saved.id).length, 0);
  for (const folder of f.folders) assert.equal(git(folder, "branch", "--list", clean.branch), "");
  assert.equal(edited?.action, "archive");
  assert.equal(existsSync(clean.folder), false);
  /** @param {any} set */
  const archive = (set) => f.shim.post(path, { cwd: f.home, id: set.id, version: set.version, action: "archive" });
  assert.equal((await archive(parent)).status, 409);
  assert.equal((await archive(edited)).status, 409);
  assert.equal((await discard(edited)).status, 409);
  assert.equal(readFileSync(file, "utf8"), "keep");
  const game = join(dirty.folder, "game");
  git(game, "add", "mine.txt");
  git(game, "commit", "-qm", "keep");
  assert.equal((await discard(edited)).status, 409);
  assert.equal((await archive(edited)).status, 200);
  assert.equal((await archive(parent)).status, 200);
  assert.equal(git(f.folders[0], "show", dirty.branch + ":mine.txt"), "keep");
});

test("an editing thread takes each active branch's latest commit, a named shared thread keeps the original set", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const game = join(chat.cwd, "game");
  writeFileSync(join(game, "version.txt"), "newer");
  git(game, "commit", "-am", "feature");
  writeFileSync(join(game, "version.txt"), "pending");
  const path = "/api/sessions/" + chat.id + "/threads";
  const r = await f.shim.post(path, { title: "Helper", brief: "Check the versions." });
  assert.equal(r.status, 200, await r.clone().text());
  const thread = (await r.json()).started;
  assert.equal(thread.branch, "thread/helper");
  assert.notEqual(thread.folder, chat.cwd);
  assert.equal(readFileSync(join(thread.folder, "game", "version.txt"), "utf8"), "newer");
  assert.equal(readFileSync(join(thread.folder, "tools", "version.txt"), "utf8"), "base-1");
  assert.equal(f.archive.getChain(thread.id)?.project_id, chat.projectId);
  const run = f.archive.worktreeSets(f.archive.worktreeSetOf(thread.id) || "")[0];
  assert.equal(run.owner, thread.id);
  for (const dir of ["game", "tools"]) assert.equal(git(join(thread.folder, dir), "branch", "--show-current"), thread.branch);
  const shared = await f.shim.post(path, { title: "Shared", brief: "Check the edits.", folder: chat.cwd });
  assert.equal(shared.status, 200, await shared.clone().text());
  const same = (await shared.json()).started;
  assert.equal(f.archive.worktreeSetOf(same.id), chat.worktree.setId);
  assert.equal(f.archive.projects().length, 1);
  assert.equal(readFileSync(join(game, "version.txt"), "utf8"), "pending");
  const url = "/api/sessions/" + thread.id + "/archive";
  const tool = join(thread.folder, "tools", "version.txt");
  writeFileSync(tool, "uncommitted");
  const plan = await (await f.shim.api(url)).json();
  assert.equal(plan.lead.folder?.uncommitted, true);
  const kept = await (await f.shim.post(url, {})).json();
  assert.equal(kept.folders[0].away, false);
  assert.equal(readFileSync(tool, "utf8"), "uncommitted");
  const back = await f.send(thread.id);
  assert.equal(back.status, 200, await back.clone().text());
  git(join(thread.folder, "tools"), "commit", "-am", "tools update");
  const forked = await f.shim.post("/api/sessions/" + thread.id + "/fork", { atTurn: 1 });
  assert.equal(forked.status, 200, await forked.clone().text());
  const { chainId } = await forked.json();
  const away = await f.shim.post("/api/sessions/" + chainId + "/archive", {});
  assert.equal(away.status, 200, await away.clone().text());
  const archived = await (await f.shim.post(url, {})).json();
  assert.equal(archived.folders[0].away, true);
  assert.equal(existsSync(thread.folder), false);
  // A shared fork can be the first chat to need the copies again.
  const restored = await f.send(chainId);
  assert.equal(restored.status, 200, await restored.clone().text());
  assert.equal(readFileSync(tool, "utf8"), "uncommitted");
  assert.equal(readFileSync(join(thread.folder, "game", "version.txt"), "utf8"), "newer");
  const original = await f.send(thread.id);
  assert.equal(original.status, 200, await original.clone().text());
  assert.equal((await f.shim.post("/api/memory/sessions/" + thread.id + "/delete", {})).status, 200);
  const set = f.archive.worktreeSets(f.archive.worktreeSetOf(chainId))[0];
  assert.equal(set.phase, "ready");
  assert.equal((await f.shim.post("/api/git/worktree-sets", { cwd: f.home, id: set.id, version: set.version, action: "discard" })).status, 409);
  assert.ok(existsSync(thread.folder));
  assert.equal((await f.shim.post("/api/memory/sessions/" + chainId + "/delete", {})).status, 200);
  assert.equal(f.archive.worktreeSets(set.id)[0].phase, "archived");
});

test("a flow counts and brings both members' uncommitted files to one coordinated branch", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const path = "/api/sessions/" + chat.id + "/flows";
  writeFileSync(join(chat.cwd, "game", "version.txt"), "next");
  writeFileSync(join(chat.cwd, "tools", "new.txt"), "new");
  const r = await f.shim.post(path, { goal: "Check both versions", title: "Versions", steps: [
    { boxes: [{ agent: "orchestrator", id: "build", words: "Check versions." }] },
    { boxes: [{ agent: "orchestrator", id: "review", words: "Read the edits.", readOnly: true, needs: ["build"] }] },
  ] });
  assert.equal(r.status, 200, await r.clone().text());
  const url = path + "/" + (await r.json()).flow.id;
  const count = await (await f.shim.api(path + "/uncommitted")).json();
  const bring = await f.shim.api(url, { method: "PUT", body: { bring: true } });
  assert.equal(bring.status, 200, await bring.clone().text());
  // A restart can adopt the first durable box marker, even before the turn starts.
  const merge = f.archive.mergeMeta.bind(f.archive);
  /** @type {(number | undefined)[]} */
  const marks = [];
  f.archive.mergeMeta = (id, patch) => {
    if (patch.flowBox?.place) marks.push(patch.flowBox.place.brought?.files);
    return merge(id, patch);
  };
  const start = await f.shim.post(url + "/start", {});
  assert.equal(start.status, 200, await start.clone().text());
  const flow = await until(async () => {
    const result = await (await f.shim.api(url)).json();
    return result.end?.sent || result.end?.missed || result.steps.some((/** @type {any} */ s) => s.boxes[0].error) ? result : null;
  }, "the two flow boxes", { timeoutMs: 30000 });
  assert.equal(flow.state, "done", flow.steps.map((/** @type {any} */ s) => s.boxes[0].error).join(" "));
  assert.equal(flow.end.sent?.how, "sent", flow.end.missed);
  assert.equal(count.uncommitted, 2);
  assert.equal(flow.place.kind, "worktree");
  assert.equal(flow.place.brought.files, 2);
  assert.equal(marks[0], 2);
  assert.notEqual(flow.place.cwd, chat.cwd);
  assert.equal(readFileSync(join(flow.place.cwd, "game", "version.txt"), "utf8"), "next");
  assert.equal(readFileSync(join(flow.place.cwd, "tools", "new.txt"), "utf8"), "new");
  for (const dir of ["game", "tools"]) {
    const folder = join(flow.place.cwd, dir);
    assert.equal(git(folder, "branch", "--show-current"), flow.place.branch);
    assert.ok(git(folder, "status", "--porcelain"));
    assert.equal(git(folder, "rev-parse", "HEAD"), git(join(chat.cwd, dir), "rev-parse", "HEAD"));
  }
  for (const [index, step] of flow.steps.entries()) {
    const row = f.archive.getChain(step.boxes[0].run.thread);
    assert.equal(row?.meta.cwd, flow.place.cwd);
    assert.equal(row?.meta.worktreeSet, flow.place.setId);
    assert.equal(!!row?.meta.readOnlyMeta, index === 1);
  }
});

/** @param {import("node:test").TestContext} t @param {Parameters<typeof fixture>[1]} [options] */
async function turnAcrossCopies(t, options) {
  const f = await fixture(t, options);
  const chat = await (await f.create()).json();
  const first = await f.send(chat.id);
  assert.equal(first.status, 200, await first.clone().text());
  const copies = ["game", "tools"].map((dir) => join(chat.cwd, dir));
  const [turn] = f.archive.getTurns(chat.id);
  const tree = createTurnTree({ memory: f.shim.app.memory, chainId: chat.id, root: chat.cwd, turnId: turn.id, turnNo: 1 });
  await tree.begin();
  await tree.before(1, { command: true });
  for (const copy of copies) writeFileSync(join(copy, "version.txt"), "changed");
  const result = await tree.take(1, { command: true });
  assert.equal(result.rows.length, 2);
  const read = () => copies.map((cwd) => readFileSync(join(cwd, "version.txt"), "utf8"));
  return { ...f, copies, chat, read, tree, path: "/api/sessions/" + chat.id + "/rewind" };
}

test("Changes reads every selected repository, its own commits and identical file names", { skip: !hasGit }, async (t) => {
  const { shim, copies, chat, repositories } = await turnAcrossCopies(t);
  /** @param {string} what */
  const get = async (what) => {
    const r = await shim.api("/api/git/" + what + "?cwd=" + encodeURIComponent(chat.cwd) + "&chain=" + chat.id + "&fresh=1");
    assert.equal(r.status, 200, await r.clone().text());
    return r.json();
  };
  const changes = await get("changes");
  assert.equal(changes.ok, true, changes.error);
  assert.equal(changes.places.length, 2);
  const diff = () => shim.api("/api/git/branch?cwd=" + encodeURIComponent(chat.cwd) + "&chain=" + chat.id +
    "&place=" + encodeURIComponent(copies[0]) + "&part=uncommitted&path=version.txt");
  assert.match((await (await diff()).json()).patch, /changed/);
  for (const [i, cwd] of copies.entries()) {
    const p = changes.places[i];
    assert.equal(p.repository, repositories.ids[i]);
    assert.deepEqual(p.feeds, []);
    assert.equal(normalizeCwd(p.place), normalizeCwd(cwd));
    assert.equal(p.files[0].path, "version.txt");
    assert.equal(p.kind, "folder");
  }
  const status = await get("status");
  assert.deepEqual(status.files.map((/** @type {any} */ f) => f.path), ["game/version.txt", "tools/version.txt"]);
  assert.equal(status.files[1].gitPath, "version.txt");
  assert.equal(normalizeCwd(status.files[1].place), normalizeCwd(copies[1]));
  git(copies[1], "commit", "-am", "Update tools");
  const branches = await get("branch");
  assert.equal(branches.places.length, 2);
  assert.equal(branches.places[0].commits.length, 0);
  assert.match(JSON.stringify(branches.places[1].commits), /Update tools/);
  const header = await get("place");
  assert.equal(normalizeCwd(header.place), normalizeCwd(copies[0]));
  assert.equal(normalizeCwd(header.also[0].place), normalizeCwd(copies[1]));
  renameSync(copies[0], join(chat.cwd, "away"));
  const partial = await get("changes");
  assert.equal(partial.places.length, 2);
  assert.equal(partial.places[0].ok, false);
  assert.match(partial.places[0].error, /gone|exist/);
  assert.equal(partial.places[1].ok, true);
  const missing = await get("status");
  assert.equal(missing.errors[0].prefix, "game");
  assert.equal(missing.errors[0].error, "the folder is gone");
  mkdirSync(copies[0]);
  git(copies[0], "init", "-q", "-b", "feature");
  writeFileSync(join(copies[0], "other.txt"), "unrelated");
  git(copies[0], "add", ".");
  git(copies[0], "commit", "-qm", "Replacement");
  writeFileSync(join(copies[0], "other.txt"), "edited");
  writeFileSync(join(copies[0], "version.txt"), "unrelated");
  const stale = await diff();
  assert.equal(stale.status, 409, await stale.clone().text());
  for (const what of ["changes", "branch", "place", "status"]) {
    const reply = await get(what);
    const first = what === "place" ? reply : what === "status" ? reply.errors[0] : reply.places[0];
    assert.equal(first?.ok, false, what);
    assert.match(first.error, /changed|different/, what);
    assert.doesNotMatch(JSON.stringify(reply), /other\.txt|Replacement/, what);
  }
});

test("a set rewind refuses a missing repository before moving files or marking the conversation", { skip: !hasGit }, async (t) => {
  const { shim, copies, path, chat, archive, read } = await turnAcrossCopies(t);
  const away = join(chat.cwd, "away");
  renameSync(copies[1], away);
  const result = await shim.post(path, { turn: 1, what: "both" });
  renameSync(away, copies[1]);
  assert.equal(result.status, 409, await result.clone().text());
  assert.deepEqual(read(), ["changed", "changed"]);
  assert.equal(archive.getTurns(chat.id)[0].meta?.rewound, undefined);
});

test("set rewind leaves every copy and the conversation intact after a newer edit", { skip: !hasGit }, async (t) => {
  const { archive, shim, copies, path, chat, read } = await turnAcrossCopies(t);
  writeFileSync(join(copies[1], "version.txt"), "newer");
  // (fails before: yes — the review of ea5e73420, finding 10.4: the preview listed a file to go back and the page
  // offered Rewind, which the server refused whole; the preview now says why, in the refusal's own words)
  const preview = await (await shim.api(path + "?turn=1")).json();
  const result = await shim.post(path, { turn: 1, what: "both" });
  assert.equal(result.status, 409, await result.clone().text());
  const refused = (await result.json()).error;
  assert.match(refused, /another chat|newer|changed/);
  assert.equal(preview.blocked, refused);
  assert.deepEqual(read(), ["changed", "newer"]);
  assert.equal(archive.getTurns(chat.id)[0].meta?.rewound, undefined);
});

// (fails before: no — a guard the review of group A's test table asked for: a file a set's rewind cannot put back, and
// one outside git, each refuse it whole, the preview saying so in the refusal's words)
for (const [what, make, words] of /** @type {const} */ ([
  ["a file it cannot put back", (/** @type {any} */ f) => linkSync(join(f.copies[0], "version.txt"), join(f.copies[0], "version-too.txt")), /another name on disk is the same file/],
  ["a file outside git", async (/** @type {any} */ f) => {
    const notes = join(f.chat.cwd, "notes.txt");
    await f.tree.before(2, { paths: [notes] });
    writeFileSync(notes, "notes");
    await f.tree.take(2, { own: [notes] });
  }, /notes\.txt/],
])) {
  test(`set rewind refuses ${what} whole, the preview saying so in the same words`, { skip: !hasGit }, async (t) => {
    const f = await turnAcrossCopies(t);
    await make(f);
    const preview = await (await f.shim.api(f.path + "?turn=1")).json();
    const result = await f.shim.post(f.path, { turn: 1, what: "both" });
    assert.equal(result.status, 409, await result.clone().text());
    const refused = (await result.json()).error;
    assert.match(refused, words);
    assert.equal(preview.blocked, refused);
    assert.deepEqual(f.read(), ["changed", "changed"]);
    assert.equal(f.archive.getTurns(f.chat.id)[0].meta?.rewound, undefined);
  });
}

test("set rewind refuses edits made while reading the saved files", { skip: !hasGit }, async (t) => {
  const { archive, shim, copies, chat, read } = await turnAcrossCopies(t);
  const plan = await planFiles(shim.app.memory.roundsOf(chat.id).rounds, { alone: new Set(copies) });
  assert.equal(plan.files.length, 2);
  const run = archive.worktreeSets(chat.worktree.setId)[0];
  const heads = Object.fromEntries(copies.map((cwd) => [cwd, git(cwd, "rev-parse", "HEAD")]));
  const { stage } = stageRewind(run, heads);
  const preparing = putBack(plan, { name: chat.id + "/while-reading", stage });
  writeFileSync(join(copies[1], "version.txt"), "newer");
  const result = await preparing;
  assert.ok(!result.ok);
  assert.match(result.error, /changed/);
  assert.deepEqual(read(), ["changed", "newer"]);
});

// (fails before: yes — the review of group A, A11: a set's rewind kept the execute bit a file had on disk where git's
// mode had none, which a folder's rewind clears; a disk that keeps no such bit, Windows's, is told the files have one)
test("set rewind clears the execute bit where git's mode has none, as a folder's rewind does", { skip: !hasGit }, async (t) => {
  const { archive, shim, copies, chat, path } = await turnAcrossCopies(t);
  const files = new Set(copies.map((cwd) => join(cwd, "version.txt")));
  const lstat = fs.lstatSync;
  /** @type {any} */ (fs).lstatSync = (/** @type {any[]} */ ...args) => {
    const st = /** @type {any} */ (lstat)(...args);
    return st && files.has(String(args[0])) ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { mode: st.mode | 0o111 }) : st;
  };
  syncBuiltinESMExports();
  /** @type {any[]} */
  const kept = [];
  const keep = archive.keepWorktreeEdits.bind(archive);
  archive.keepWorktreeEdits = (/** @type {any} */ id, /** @type {any[]} */ originals) => (kept.push(...originals), keep(id, originals));
  try {
    const result = await shim.post(path, { turn: 1, what: "both" });
    assert.equal(result.status, 200, await result.clone().text());
  } finally {
    /** @type {any} */ (fs).lstatSync = lstat;
    syncBuiltinESMExports();
    archive.keepWorktreeEdits = keep;
  }
  assert.deepEqual(kept.map((o) => o.permissions & 0o111), [0, 0], "the set's write sets none");
  assert.deepEqual(archive.getChain(chat.id).meta.rewind.spots.map((/** @type {any} */ s) => s.mode & 0o111), [0, 0], "nor does Undo's record of it");
});

test("set rewind restores both files and the conversation if recording it fails", { skip: !hasGit }, async (t) => {
  const { archive, shim, path, chat, read } = await turnAcrossCopies(t);
  const merge = archive.mergeMeta.bind(archive);
  archive.mergeMeta = (id, patch) => {
    if (patch.rewind) throw new Error("cannot record rewind");
    return merge(id, patch);
  };
  const result = await shim.post(path, { turn: 1, what: "both" });
  assert.equal(result.status, 409, await result.clone().text());
  assert.match((await result.json()).error, /cannot record rewind/);
  assert.deepEqual(read(), ["changed", "changed"]);
  assert.equal(archive.getTurns(chat.id)[0].meta?.rewound, undefined);
  assert.equal(archive.worktreeSets(chat.worktree.setId)[0].phase, "ready");
});

// (fails before: yes — the review of group A, the reviewer's second unconfirmed finding: a set's rewind whose commit
// failed and put its files back kept each copy's snapshot from before, though nothing had moved)
test("set rewind put back whole after its commit failed leaves no snapshot of its own behind", { skip: !hasGit }, async (t) => {
  const { archive, shim, copies, path, chat, read } = await turnAcrossCopies(t);
  const merge = archive.mergeMeta.bind(archive);
  archive.mergeMeta = (id, patch) => {
    if (patch.rewind) throw new Error("cannot record rewind");
    return merge(id, patch);
  };
  const result = await shim.post(path, { turn: 1, what: "both" });
  assert.equal(result.status, 409, await result.clone().text());
  assert.deepEqual(read(), ["changed", "changed"]);
  assert.deepEqual(copies.map((cwd) => git(cwd, "for-each-ref", `refs/filament/snapshots/${chat.id}/rewind-*`)), ["", ""]);
});

test("set rewind whose roll-back could not finish keeps each copy's snapshot from before, to check against", { skip: !hasGit }, async (t) => {
  const { archive, shim, copies, path, chat } = await turnAcrossCopies(t);
  const files = copies.map((cwd) => join(cwd, "version.txt"));
  const write = fs.writeFileSync;
  /** @type {string[]} */
  const written = [];
  // The second file's write fails after someone wrote the first again, so the roll-back leaves that one alone.
  /** @type {any} */ (fs).writeFileSync = (/** @type {any[]} */ ...args) => {
    const at = String(args[0]);
    if (!files.includes(at)) return /** @type {any} */ (write)(...args);
    if (written.length) {
      write(written[0], "someone's");
      throw Object.assign(new Error("the file is busy"), { code: "EBUSY" });
    }
    written.push(at);
    return /** @type {any} */ (write)(...args);
  };
  syncBuiltinESMExports();
  /** @type {any} */
  let result;
  try {
    result = await shim.post(path, { turn: 1, what: "both" });
  } finally {
    /** @type {any} */ (fs).writeFileSync = write;
    syncBuiltinESMExports();
  }
  assert.equal(result.status, 409, await result.clone().text());
  assert.match((await result.json()).error, /could not be restored safely/);
  assert.equal(archive.worktreeSets(chat.worktree.setId)[0].phase, "applying");
  assert.deepEqual(copies.map((cwd) => git(cwd, "for-each-ref", `refs/filament/snapshots/${chat.id}/rewind-*`) !== ""), [true, true]);
});

// (fails before: no — the lead's owed test for A2 (H7): a set's copies lie inside its folder, where a helper of the chat
// works, so the helper's folder holds each place)
test("set rewind waits for a helper at work in the set's folder, in its words, the preview saying so", { skip: !hasGit }, async (t) => {
  /** @type {Promise<unknown> | null} */
  let held = null;
  let release = () => {};
  const { shim, calls, path, chat, read } = await turnAcrossCopies(t, { hold: () => held });
  held = new Promise((resolve) => (release = () => resolve(null)));
  const before = calls.length;
  const launch = shim.app.subagents.launch({ origin: "agent", chainId: chat.id, prompt: "Hold the folder.", description: "Holder", may: "edit", worktree: false, cwd: chat.cwd, parentModel: "brain-model", deliver: false });
  if (!launch.ok) assert.fail(launch.error);
  try {
    await until(() => calls.length > before, "the helper at its first call");
    const preview = await (await shim.api(path + "?turn=1")).json();
    assert.match(String(preview.blocked), /^The helper "Holder" \(sa_[0-9a-f]+\) is still working in this folder: stop it or wait for it\.$/);
    const r = await shim.post(path, { turn: 1, what: "files" });
    assert.equal(r.status, 409, await r.clone().text());
    assert.equal((await r.json()).error, preview.blocked);
    assert.deepEqual(read(), ["changed", "changed"]);
  } finally {
    release();
    await launch.done;
  }
});

test("set rewind refuses an ignored file that Undo could not recover", { skip: !hasGit }, async (t) => {
  const { shim, copies, path, read } = await turnAcrossCopies(t);
  git(copies[1], "rm", "--cached", "-q", "version.txt");
  writeFileSync(join(copies[1], ".gitignore"), "version.txt\n");
  git(copies[1], "add", ".gitignore");
  git(copies[1], "commit", "-qm", "Ignore versions");
  writeFileSync(join(copies[1], "version.txt"), "my ignored version");
  const r = await shim.post(path, { turn: 1, what: "both" });
  assert.equal(r.status, 409, await r.clone().text());
  assert.match((await r.json()).error, /snapshot|undo/i);
  assert.deepEqual(read(), ["changed", "my ignored version"]);
});

test("set rewind and undo survive restart and never replace an intervening edit", { skip: !hasGit }, async (t) => {
  const { shim, copies, path, read, restart } = await turnAcrossCopies(t);
  const result = await shim.post(path, { turn: 1, what: "both" });
  assert.equal(result.status, 200, await result.clone().text());
  assert.deepEqual(read(), ["base-0", "base-1"]);
  const next = await restart();
  const file = join(copies[1], "version.txt");
  writeFileSync(file, "later");
  const conflict = await next.post(path + "/undo", {});
  assert.equal(conflict.status, 409, await conflict.clone().text());
  assert.deepEqual(read(), ["base-0", "later"]);
  writeFileSync(file, "base-1");
  const restored = await next.post(path + "/undo", {});
  assert.equal(restored.status, 200, await restored.clone().text());
  assert.deepEqual(read(), ["changed", "changed"]);
});

// (fails before: yes — finding 6, reopened by the review of group A: a set's stage read a name by case alone as the
// file under its twin's, and wrote the old name before it removed the new, on a disk that ignores case the same file)
test("a set rewind names back a file its command renamed by case alone, and Undo renames it again", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const first = await f.send(chat.id);
  assert.equal(first.status, 200, await first.clone().text());
  const copy = join(chat.cwd, "game");
  const [turn] = f.archive.getTurns(chat.id);
  const tree = createTurnTree({ memory: f.shim.app.memory, chainId: chat.id, root: chat.cwd, turnId: turn.id, turnNo: 1 });
  await tree.begin();
  await tree.before(1, { command: true });
  git(copy, "mv", "version.txt", "Version.txt");
  await tree.take(1, { command: true });
  const names = () => readdirSync(copy).filter((n) => n.toLowerCase() === "version.txt");
  const path = "/api/sessions/" + chat.id + "/rewind";
  const back = await f.shim.post(path, { turn: 1, what: "both" });
  assert.equal(back.status, 200, await back.clone().text());
  assert.deepEqual([names(), readFileSync(join(copy, "version.txt"), "utf8")], [["version.txt"], "base-0"]);
  const undo = await f.shim.post(path + "/undo", {});
  assert.equal(undo.status, 200, await undo.clone().text());
  assert.deepEqual(names(), ["Version.txt"]);
});

test("a sibling chat in the same set prevents exclusive attribution of command edits", { skip: !hasGit }, async (t) => {
  const { shim, chat, copies } = await turnAcrossCopies(t);
  const alone = () => shim.app.memory.placesAlone(chat.id, copies);
  assert.equal(alone().size, 2);
  const sibling = await shim.post("/api/sessions/" + chat.id + "/fork", { atTurn: 1 });
  assert.equal(sibling.status, 200, await sibling.clone().text());
  assert.equal(alone().size, 0);
});

test("a command's first round snapshots both repositories even without named file edits", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const chat = await (await f.create()).json();
  const copies = ["game", "tools"].map((dir) => join(chat.cwd, dir));
  const tree = createTurnTree({ memory: f.shim.app.memory, chainId: chat.id, root: chat.cwd, turnId: 1, turnNo: 1 });
  await tree.begin();
  await tree.before(1, { command: true });
  for (const copy of copies) writeFileSync(join(copy, "version.txt"), "changed");
  const result = await tree.take(1, { command: true });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.snapshots.map((s) => s.place).sort(), copies.sort());
  assert.equal(result.rows.length, 2);
});

test("a connector starts in the corresponding member and sees both checkout roots", { skip: !hasGit }, async (t) => {
  const f = await fixture(t, { agent: true, tools: true });
  const chat = await (await f.create()).json();
  const turn = await f.send(chat.id);
  assert.equal(turn.status, 200, await turn.clone().text());
  const opened = readFileSync(join(f.base, "calls.jsonl"), "utf8").trim().split("\n").map((s) => JSON.parse(s)).find((r) => r.method === "session/new");
  const conn = await connectMcp({ name: "ref", url: opened.doors[0], type: "http" }, { timeoutMs: 20_000 });
  try {
    const cwd = await conn.request?.("resources/read", { uri: "ref://cwd" });
    assert.equal(cwd.contents[0].text, join(chat.cwd, "tools"));
    const reply = await conn.call("ask", {}, { raw: true });
    const expected = ["game", "tools"].map((name) => ({ name, uri: pathToFileURL(join(chat.cwd, name)).href }));
    assert.deepEqual(reply.structuredContent.roots.result.roots, expected);
  } finally { await conn.close(); }
});

test("a failed owner write rolls the chat and both checkouts back together", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const before = f.archive.projects().length;
  const save = f.archive.keepWorktreeSet.bind(f.archive);
  let chat = "";
  f.archive.keepWorktreeSet = (run, keys) => {
    if ("phase" in run && run.phase === "ready" && "owner" in run) {
      chat = String(run.owner);
      assert.ok(f.archive.getChain(chat));
      throw new Error("owner write failed");
    }
    save(run, keys);
  };
  const r = await f.create();
  assert.equal(r.status, 409, await r.clone().text());
  assert.match((await r.json()).error, /owner write failed/);
  assert.ok(chat);
  assert.ok(!f.archive.getChain(chat));
  assert.equal(f.archive.projects().length, before);
  assert.deepEqual(f.archive.worktreeSets(), []);
  assert.equal(existsSync(join(f.base, "project-feature")), false);
  for (const cwd of f.folders) assert.equal(git(cwd, "branch", "--list", "feature"), "");
});

test("native tools use the two copies, including the external member", { skip: !hasGit }, async (t) => {
  const f = await fixture(t, { tools: true });
  const chat = await (await f.create()).json();
  for (const dir of ["game", "tools"]) writeFileSync(join(chat.cwd, dir, "version.txt"), "copy-" + dir);
  const turn = await f.send(chat.id);
  assert.equal(turn.status, 200, await turn.clone().text());
  const messages = JSON.stringify(f.calls.at(-1).messages);
  assert.match(messages, /copy-game/);
  assert.match(messages, /copy-tools/);
  assert.equal(readFileSync(join(chat.cwd, "tools", "new.txt"), "utf8"), "made");
  const changes = await (await f.shim.api("/api/git/changes?cwd=" + encodeURIComponent(chat.cwd) + "&chain=" + chat.id)).json();
  const added = changes.places[1].files.find((/** @type {any} */ file) => file.path === "new.txt");
  assert.equal(added.by[0]?.chain, chat.id);
  for (const cwd of f.folders) assert.equal(git(cwd, "status", "--porcelain"), "");
  assert.ok(!JSON.stringify(f.calls[0].system).includes(JSON.stringify(f.folders[1]).slice(1, -1)));
});

test("a coding agent opens at the set root without read access added back to the source folders", { skip: !hasGit }, async (t) => {
  const f = await fixture(t, { agent: true });
  const chat = await (await f.create()).json();
  const turn = await f.send(chat.id);
  assert.equal(turn.status, 200, await turn.clone().text());
  const open = readFileSync(f.seen, "utf8").trim().split("\n").map((s) => JSON.parse(s)).find((r) => r.what === "open");
  assert.equal(open.cwd, chat.cwd);
  assert.deepEqual(open.dirs, []);
});

for (const agent of /** @type {const} */ (["codex", "cursor-sdk"])) {
  test(agent + " starts at the set root and its builder opens in a separate set", { skip: !hasGit }, async (t) => {
    const f = await fixture(t, { agent });
    const chat = await (await f.create()).json();
    const turn = await f.send(chat.id);
    assert.equal(turn.status, 200, await turn.clone().text());
    const opened = () => readFileSync(f.seen, "utf8").trim().split("\n").map((s) => JSON.parse(s))
      .filter((r) => agent === "codex" ? r.method === "thread/start" : r.event === "create")
      .map((r) => agent === "codex" ? r.params.cwd : r.cwd);
    assert.ok(opened().includes(chat.cwd), JSON.stringify(opened()));
    const registry = f.shim.app.subagents;
    const launch = registry.launch({ origin: "owner", chainId: chat.id, prompt: "Read the copies.", worker: "builder", worktree: true });
    if (!launch.ok) assert.fail(launch.error);
    await launch.done;
    const [row] = registry.list(chat.id);
    assert.equal(row.status, "done", JSON.stringify([row.status, row.noCopy, row.work?.error]));
    assert.ok(row.work?.folder);
    assert.notEqual(row.work.folder, chat.cwd);
    assert.ok(opened().includes(row.work.folder), JSON.stringify(opened()));
    assert.ok(!opened().includes(f.home));
    const forgotten = await registry.forget(launch.id, chat.id);
    assert.ok(forgotten.ok);
    assert.equal(existsSync(row.work.folder), false);
    assert.equal(f.archive.worktreeSets().length, 1);
  });
}

test("a coding agent cannot fall back to the source folder when its allowlist excludes the set", { skip: !hasGit }, async (t) => {
  const f = await fixture(t, { agent: true, restricted: true });
  const chat = await (await f.create()).json();
  const turn = await f.send(chat.id);
  assert.equal(existsSync(f.seen), false);
  assert.match(await turn.text(), /worktree set/i);
});

test("an isolated chat belongs to its original project and runs only in the complete set", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const r = await f.create();
  assert.equal(r.status, 200, await r.clone().text());
  const chat = await r.json();
  const root = join(f.base, "project-feature");
  assert.equal(chat.cwd, root);
  assert.equal(chat.projectId, projectIdOf(f.home));
  const row = f.archive.getChain(chat.id);
  assert.equal(row?.meta.cwd, root);
  const run = f.archive.worktreeSets(row?.meta.worktreeSet)[0];
  assert.equal(run.id, chat.worktree.setId);
  assert.equal(run.owner, chat.id);
  assert.equal(run.phase, "ready");
  assert.equal(f.archive.projects().length, 1);
  assert.deepEqual(run.members.map((/** @type {any} */ m) => m.dest), [join(root, "game"), join(root, "tools")]);
  writeFileSync(join(root, "tools", "version.txt"), "my edit");
  const turn = await f.send(chat.id);
  assert.equal(turn.status, 200, await turn.clone().text());
  const system = f.calls.at(-1).system;
  assert.deepEqual(f.archive.projects().map((p) => p.id), [chat.projectId]);
  const words = Array.isArray(system) ? system.map((b) => b.text).join("") : String(system);
  assert.ok(normalizeCwd(words).includes(normalizeCwd(root)));
  assert.equal(readFileSync(join(f.folders[1], "version.txt"), "utf8"), "base-1");
  const before = f.calls.length;
  renameSync(join(root, "tools"), join(root, "gone"));
  mkdirSync(join(root, "tools"));
  const refused = await f.send(chat.id);
  assert.equal(refused.status, 409, await refused.clone().text());
  assert.match((await refused.json()).error, /worktree|checkout/i);
  assert.equal(f.calls.length, before);
});

test("stale membership and a taken manual name cannot silently change what a chat uses", { skip: !hasGit }, async (t) => {
  const f = await fixture(t);
  const bad = await f.create({ repositories: { ...f.repositories, revision: "old" } });
  assert.equal(bad.status, 409, await bad.clone().text());
  assert.match((await bad.json()).error, /repositories changed/);
  git(f.folders[0], "branch", "feature");
  const taken = await f.create();
  assert.equal(taken.status, 409, await taken.clone().text());
  assert.equal((await taken.json()).free, "feature-2");
  assert.equal(existsSync(join(f.base, "project-feature-2")), false);
  assert.deepEqual(f.archive.worktreeSets(), []);
  const made = await f.create({ made: true });
  assert.equal(made.status, 200, await made.clone().text());
  assert.equal((await made.json()).worktree.branch, "feature-2");
  assert.equal(git(f.folders[1], "branch", "--list", "feature"), "");
});

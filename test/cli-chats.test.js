// @ts-check
// `filament chats` (x81d): a chat stopped, archived and back, pinned and let go, and renamed from the command line, through
// the routes the sidebar and the Stop button write with; deleting one stays the harness's. Threads (t-cli-threads): the
// list marks a thread and a lead, archive goes as the page's Archive does — Archive all with --threads, Only this chat
// without —, unarchive says the threads that came back with it, and detach makes a thread a chat of its own.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { ownWorktree } from "../src/adapters/git/places.js";
import { EXIT } from "../src/cli/client.js";
import { cacheLine, savedCache } from "../src/cli/chat-cache.js";
import { runCli } from "../src/cli/main.js";
import { PRESS_HEADER, setPressKey } from "../src/http/guards.js";
import { startApp, fakeUpstream } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV, windowsHide: true }).trim();

describe("filament chats, against a running Filament", () => {
  /** @type {string} */
  let root;
  /** @type {string} */
  let repo;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-cli-chats-"));
    repo = join(root, "repo");
    git(root, ["init", "-q", "-b", "main", repo]);
    writeFileSync(join(repo, "a.txt"), "one\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "init"]);
    up = await fakeUpstream(() => undefined);
    shim = await startApp({
      configure: (cfg, { dataDir }) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-model", upstream: "m", upstreamModel: "brain-model", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root, dataDir], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  /** A command as an agent runs it: no terminal. @param {string[]} argv */
  const run = async (argv) => {
    /** @type {{ out: string[], err: string[], written: string }} */
    const said = { out: [], err: [], written: "" };
    const term = /** @type {any} */ ({ input: Readable.from([]), output: new PassThrough(), tty: false });
    const code = await runCli(argv, { dataDir: shim.dataDir, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s), write: (s) => (said.written += s) });
    return { code, ...said, text: [...said.out, ...said.err].join("\n") };
  };
  /** @param {string} path */
  const read = async (path) => /** @type {any} */ (await (await shim.api(`/api${path}`)).json());
  /** @returns {any} */
  const sessions = () => /** @type {any} */ (shim.app).sessions;
  /** A chat of its own in the repository's folder. @param {string} title @returns {{ id: string }} */
  const chat = (title) => ({ id: String(sessions().create({ cwd: repo, model: "brain-model", title, preset: "plain" }).id) });
  /** A thread of `lead` in its lead's folder: none of Filament's to put away. @param {{ id: string }} lead @param {string} title */
  const threadSharing = (lead, title) => ({ id: String(sessions().create({ cwd: repo, model: "brain-model", title, preset: "plain", thread: lead.id }).id) });
  /**
   * A thread of `lead` in a worktree of its own on `branch`, kept on its chat as app/threads.js keeps it as it starts.
   * @param {{ id: string }} lead @param {string} title @param {string} branch
   */
  const threadOn = async (lead, title, branch) => {
    const made = await ownWorktree(repo, branch);
    if (!made.ok || !("folder" in made)) throw new Error(`no worktree: ${JSON.stringify(made)}`);
    const t = sessions().create({ cwd: made.cwd, model: "brain-model", title, preset: "plain", thread: lead.id });
    /** @type {any} */ (shim.app).memory.archive.mergeMeta(t.id, { threadTree: { main: made.main, folder: made.folder, branch: made.branch, place: made.place } });
    return { id: String(t.id), folder: made.folder, branch: made.branch };
  };
  /** @param {string} id */
  const archivedOf = (id) => !!(/** @type {any} */ (shim.app).memory.archive.metaOf(id, ["archived"])?.archived);
  /** A chat's line of the list. @param {string} said @param {string} id */
  const lineOf = (said, id) => said.split("\n").find((l) => l.startsWith(`${id} `)) || "";

  test("chats cache reads the native loop's last request through its saved run", async () => {
    const { id } = sessions().create({ cwd: repo, model: "agent/brain-model", preset: "plain" });
    const sent = await shim.api("/api/sessions/" + id + "/turns", { method: "POST", body: { content: "violet", stream: false } });
    assert.equal(sent.status, 200, await sent.text());
    const saved = await run(["chats", "cache", id, "--json"]);
    assert.equal(saved.code, EXIT.ok, saved.text);
    assert.doesNotMatch(saved.text, /violet|MODEL ANSWER/);
    const { turn, partial, events } = JSON.parse(saved.text);
    assert.equal(turn, 1);
    assert.equal(partial, false);
    assert.deepEqual(events.map(e => [e.type, e.cacheRead, e.cacheWrite]), [["round-cache", 3, 2]]);
  });

  test("chats cache shows counts and refusal addresses without chat or provider text", async () => {
    const { id } = chat("Cache");
    const command = ["chats", "cache", id];
    const inspect = async () => {
      const r = await run([...command, "--json"]);
      assert.equal(r.code, EXIT.ok, r.text);
      assert.doesNotMatch(r.text, /violet/);
      return JSON.parse(r.out.join("\n"));
    };
    assert.deepEqual(await inspect(), { id, turn: null, busy: false, partial: false, events: [] });
    const { memory, runs, events } = shim.app;
    const archive = memory.archive;
    assert.ok(archive);
    const start = (requestId, kind) => {
      const { turnId } = archive.beginTurn(id, { requestId, userMessage: { role: "user", content: "violet" } });
      archive.finishTurn(turnId, { finalMessage: { role: "assistant", content: "violet" } });
      runs.startRun({ id: requestId, kind, meta: { chain: id } });
      return event => events.publish("run:" + requestId, event);
    };
    const emit = start("main-cache", "agent-turn");
    emit({ type: "round-text", round: 1, text: "violet" });
    emit({ type: "round-cache", round: 1, input: 100, cacheRead: 0, cacheWrite: 220 });
    emit({ type: "prompt-rewrite", event: "update", round: 1, removed: 3, changed: "tools.4", cacheRead: 0, cacheWrite: 220 });
    emit({ type: "thinking-refusal", reason: "violet", round: 2, verified: true, at: "messages.5.content.0", changed: "messages.2.content.1",
      removed: 2, cost: 0.1, writeCost: 0.03, retry: "retry1", cacheRead: 210, cacheWrite: 35 });
    emit({ type: "round-cache", round: 2, input: 2, cacheRead: 210, cacheWrite: 35 });
    emit({ type: "thinking-refusal", round: 3, at: "messages.99.content.0", verified: false, changed: "violet", removed: 1 });
    const addresses = ["thinking", "tool_choice", "output_config.effort", "input.8.content.0"];
    for (const changed of addresses) emit({ type: "prompt-rewrite", event: "effort", round: 4, changed, cost: 0.1 + 0.2 });
    runs.endRun("main-cache", { status: "done" });
    const filtered = await read("/runs/main-cache/events?cache=1");
    assert.deepEqual(filtered.events.map(e => e.type), ["round-cache", "prompt-rewrite", "thinking-refusal", "round-cache", "thinking-refusal",
      ...addresses.map(() => "prompt-rewrite")]);
    const saved = await inspect();
    assert.equal(saved.turn, 1);
    assert.equal(saved.events.length, 5 + addresses.length);
    assert.deepEqual(saved.events.slice(5).map(e => e.changed), addresses);
    assert.deepEqual(saved.events[0], { type: "round-cache", round: 1, input: 100, cacheRead: 0, cacheWrite: 220 });
    assert.equal(saved.events[1].event, "update");
    assert.equal(saved.events[2].at, "messages.5.content.0");
    assert.equal(saved.events[2].changed, "messages.2.content.1");
    assert.equal(saved.events[2].cost, 0.1);
    assert.equal(saved.events[2].writeCost, 0.03);
    assert.equal(saved.events[2].retry, "accepted");
    assert.equal(saved.events[4].retry, "failed");
    assert.equal(saved.events[4].verified, false);
    const human = (await run(command)).text;
    assert.doesNotMatch(human, /violet/);
    assert.match(human, /messages\.5\.content\.0.*messages\.2\.content\.1/);
    assert.match(human, /210 read.*35 written/);
    assert.match(human, /unverified.*retry failed/i);
    assert.match(human, /effort.*output_config\.effort.*\$0\.30* request total/);
    const agent = start("agent-cache", "coding-agent");
    for (let round = 1; round <= 502; round++) agent({ type: "round-cache", round, input: 3, cacheRead: 300, cacheWrite: 0 });
    runs.endRun("agent-cache", { status: "done" });
    const counts = (await inspect()).events;
    assert.equal(counts.length, 502);
    assert.deepEqual(counts[501], { type: "round-cache", round: 502, input: 3, cacheRead: 300, cacheWrite: 0 });
    start("quiet-agent", "coding-agent");
    runs.endRun("quiet-agent", { status: "done" });
    assert.match((await run(command)).text, /no per-request cache counts/i);
    assert.equal((await run([...command, "unexpected"])).code, EXIT.usage);
    archive.beginTurn(id, { requestId: "no-longer-held", userMessage: { role: "user", content: "violet" } });
    assert.equal((await inspect()).partial, true);
    assert.equal(archive.turnBodies(id).length, 4);
  });

  test("chats changes separates named writes from uncertain edits and never reads file contents into the answer", async () => {
    const dir = join(root, "separate");
    git(root, ["init", "-q", "-b", "main", dir]);
    writeFileSync(join(dir, "mine.txt"), "before\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-q", "-m", "begin"]);
    const first = git(dir, ["rev-parse", "HEAD"]);
    const { id } = sessions().create({ cwd: dir, model: "brain-model", preset: "plain" });
    const command = ["chats", "changes", id];
    assert.match((await run(command)).text, /no turns/i);
    for (const bad of [["1", "2"], ["0"], ["x"]]) assert.equal((await run([...command, ...bad])).code, EXIT.usage);
    const archive = /** @type {any} */ (shim.app).memory.archive;
    const { turnId } = archive.beginTurn(id, { userMessage: { role: "user", content: "violet" } });
    writeFileSync(join(dir, "mine.txt"), "violet\n");
    writeFileSync(join(dir, "shared.txt"), "violet\n");
    git(dir, ["add", "."]);
    git(dir, ["commit", "-q", "-m", "changes"]);
    const last = git(dir, ["rev-parse", "HEAD"]);
    archive.addRoundChange(turnId, { place: dir, round: 1, base: "last", own: ["mine.txt"], command: true, before: first, after: last });
    archive.finishTurn(turnId, { finalMessage: { role: "assistant", content: "done" } });
    const plain = await run(command);
    assert.equal(plain.code, EXIT.ok, plain.text);
    assert.match(plain.text, /Turn 1.*1 file/);
    assert.match(plain.text, /mine\.txt/);
    assert.match(plain.text, /unclear.*shared\.txt/i);
    const json = await run([...command, "1", "--json"]);
    assert.equal(json.code, EXIT.ok, json.text);
    const got = JSON.parse(json.out.join("\n"));
    assert.deepEqual(got.files.map((f) => f.path), ["mine.txt"]);
    assert.deepEqual(got.during.map((f) => f.path), ["shared.txt"]);
    assert.doesNotMatch(json.text + plain.text, /violet/);
  });

  test("chats tools reports a saved turn without disclosing arguments, replies or results", async () => {
    const { id } = chat("Tools");
    const command = ["chats", "tools", id];
    const inspect = async (/** @type {string[]} */ ...args) => {
      const result = await run([...command, ...args, "--json"]);
      assert.equal(result.code, EXIT.ok, result.text);
      assert.doesNotMatch(result.text, /violet/);
      return JSON.parse(result.out.join("\n"));
    };
    assert.deepEqual(await inspect(), { id, turn: null, busy: false, tools: [] });
    const archive = /** @type {any} */ (shim.app).memory.archive;
    const userMessage = { role: "user", content: "violet" };
    const { turnId } = archive.beginTurn(id, { userMessage });
    const use = (/** @type {string} */ id) => ({ type: "tool_use", name: "bash", id, input: { command: "violet" } });
    const result = (/** @type {string} */ id, is_error = true) => ({ type: "tool_result", tool_use_id: id, content: "violet", is_error });
    archive.addWork(turnId, [
      { role: "assistant", content: [use("a"), use("b"), use("c"), use("d")] },
      { role: "user", content: [result("a"), result("b"), result("c"), result("d", false)] },
      { role: "assistant", content: [use("e")] },
    ]);
    archive.mergeTurnMeta(turnId, { format: "anthropic", commandEnds: [
      { id: "a", exitCode: 1, commandNote: "no-match" }, { id: "b", exitCode: 1, commandNote: "limited" }, { id: "c", exitCode: 2 },
    ] });
    archive.finishTurn(turnId, { finalMessage: { role: "assistant", content: "violet" } });
    const saved = await inspect();
    assert.equal(saved.turn, 1);
    assert.deepEqual(saved.tools.map((/** @type {any} */ t) => [t.name, t.status, t.exitCode, t.isError]), [
      ["bash", "no-match", 1, true], ["bash", "limited", 1, true], ["bash", "failed", 2, true],
      ["bash", "returned", undefined, false], ["bash", "unavailable", undefined, false],
    ]);
    const human = (await run(command)).text;
    assert.match(human, /No matches.*exit 1/);
    assert.match(human, /Results limited.*exit 1/);
    assert.match(human, /Failed.*exit 2/);
    assert.doesNotMatch(human, /violet/);
    archive.beginTurn(id, { userMessage: { ...userMessage, content: "another violet turn" } });
    assert.equal((await inspect()).turn, 2);
    assert.deepEqual(await inspect("1"), saved);
    for (const bad of [["0"], ["1.2"], ["2x"], ["1", "2"]]) assert.equal((await run([...command, ...bad])).code, EXIT.usage);
    assert.equal(archive.turnBodies(id).length, 2);
  });

  test("account recovery lookup follows a continuation without printing messages or starting work", async () => {
    const { id } = chat("Recovery");
    const command = ["chats", "recovery", id];
    const receipt = async () => {
      const result = await run([...command, "--json"]);
      assert.equal(result.code, EXIT.ok, result.text);
      assert.doesNotMatch(result.text, /violet/);
      return JSON.parse(result.out.join("\n"));
    };
    assert.equal((await receipt()).recovery, null);
    const archive = /** @type {any} */ (shim.app).memory.archive;
    const userMessage = { role: "user", content: "violet" };
    const first = archive.beginTurn(id, { userMessage });
    const paused = { state: "paused", from: "personal", tools: 1, reason: "Check the edits." };
    archive.mergeTurnMeta(first.turnId, { accountRecovery: paused, accountChoice: { agent: "codex", upstream: "personal", billing: "plan" } });
    assert.deepEqual((await receipt()).recovery, paused);
    assert.equal((await receipt()).agent, "codex");
    assert.match((await run(command)).text, /filament agents order codex/);
    assert.match((await run(command)).text, /Paused.*personal.*Check the edits/);
    const next = archive.beginTurn(id, { userMessage: { role: "user", content: "continue the violet task" }, by: "recovery" });
    archive.mergeTurnMeta(next.turnId, { accountRecoveryOf: first.turnId });
    archive.finishTurn(next.turnId, { finalMessage: { role: "assistant", content: "violet" } });
    archive.mergeTurnMeta(first.turnId, { accountRecovery: { ...paused, state: "continued", to: "work", turn: 2, reason: "" } });
    assert.equal((await receipt()).recovery.to, "work");
    assert.equal((await receipt()).agent, "codex");
    assert.match((await run(command)).text, /Continued on work in turn 2/);
    assert.equal(archive.turnBodies(id).length, 2);
    archive.beginTurn(id, { userMessage });
    assert.equal((await receipt()).recovery, null);
    assert.equal((await receipt()).agent, null);
    assert.equal((await run([...command, "again"])).code, EXIT.usage);
  });

  test("chats search passes complete phrases to the same search as Ctrl+K", async () => {
    const named = chat("Command & control");
    const body = chat("Session with a matching turn");
    const archive = /** @type {any} */ (shim.app).memory.archive;
    const { turnId } = archive.beginTurn(body.id, { userMessage: { role: "user", content: "Set up command & control" } });
    archive.finishTurn(turnId, { finalMessage: { role: "assistant", content: "done" } });
    chat("command or control");
    const query = '"command & control"';
    const result = await run(["chats", "search", query, "--json"]);
    assert.equal(result.code, EXIT.ok, result.text);
    const ids = JSON.parse(result.out.join("\n")).map((/** @type {any} */ row) => row.id);
    assert.deepEqual(ids, [named.id, body.id]);
    const list = await read(`/memory/sessions?limit=20&q=${encodeURIComponent(query)}`);
    assert.deepEqual(list.sessions.map((/** @type {any} */ row) => row.id), ids);
    assert.equal((await run(["chats", "search"])).code, EXIT.usage);
    assert.match((await run(["chats", "search", "nomatchxyz"])).text, /No chats matched/);
  });
  /** A chat's row of the list as --json gives it. @param {string[]} argv @param {string} id */
  const rowOf = async (argv, id) => JSON.parse((await run([...argv, "--json"])).out.join("\n")).find((/** @type {any} */ c) => c.id === id);

  // (fails before: yes — an ordinary chat used the shell's folder, and the list called No Project Everything)
  test("a plain chat starts in No Project even after a chat in a repository", async () => {
    const previous = chat("In the repository");
    const said = await run(["chat", "--model", "brain-model", "hello"]);
    assert.equal(said.code, EXIT.ok, said.text);
    const id = /\(chat (\S+) —/.exec(said.err.join("\n"))?.[1];
    assert.ok(id, said.text);
    const rows = (await read("/memory/sessions?client=harness")).sessions;
    assert.equal(rows.find((/** @type {any} */ s) => s.id === id).cwd, join(realpathSync.native(shim.dataDir), "Everything"));
    assert.equal((await rowOf(["chats"], id)).project, "No Project");
    assert.match(lineOf((await run(["chats"])).text, id), /No Project/);
    assert.equal((await rowOf(["chats"], previous.id)).project, "repo");
    assert.equal((await run(["chat", "hello", "--folder"])).code, EXIT.usage);
  });

  test("an agent can prepare a desktop move, check the exact chat and offer Undo without applying either", async () => {
    const { id } = chat("Review my move");
    const move = ["chats", "move", id];
    const show = ["chats", "show", id, "--json"];
    const readChat = async () => {
      const result = await run(show);
      assert.equal(result.code, EXIT.ok, result.text);
      return JSON.parse(result.out.join("\n"));
    };
    const path = `/api/memory/sessions/${id}/move`;
    const headers = { [PRESS_HEADER]: "test-move" };
    setPressKey("test-move");
    try {
      const before = await readChat();
      assert.equal(before.title, "Review my move");
      assert.equal(before.canUndo, false);
      const projects = await run(["chats", "projects", "--json"]);
      assert.equal(projects.code, EXIT.ok, projects.text);
      assert.ok(JSON.parse(projects.out.join("\n")).some((/** @type {any} */ p) => p.id === before.projectId && p.name === "repo"));
      const request = await run([...move, "--outside", "--json"]);
      assert.equal(request.code, EXIT.needsPerson, request.text);
      const link = JSON.parse(request.out.join("\n"));
      assert.equal(link.review, `[Review move](move:${id}/${before.projectId}/outside)`);
      assert.equal(link.applied, false);
      const preview = await shim.api(path, { method: "POST", headers, body: { outside: true, preview: true } });
      assert.equal(preview.status, 200);
      const { version } = /** @type {any} */ (await preview.json());
      const refused = await run([...move, "--outside", "--confirm", version]);
      assert.equal(refused.code, EXIT.needsPerson, refused.text);
      assert.equal((await readChat()).projectId, before.projectId);
      const moved = await shim.api(path, { method: "POST", headers, body: { outside: true, version } });
      assert.equal(moved.status, 200);
      const { undo, to } = /** @type {any} */ (await moved.json());
      const after = await readChat();
      assert.equal(after.projectId, to);
      assert.equal(after.project, "No Project");
      assert.equal(after.outside, true);
      assert.equal(after.previousProject, before.projectId);
      assert.equal(after.canUndo, true);
      const back = await run([...move, "--undo"]);
      assert.equal(back.code, EXIT.needsPerson);
      assert.ok(back.text.includes(`[Review Undo](move:${id}/${to}/undo-${undo})`), back.text);
      const named = await run([...move, "--project", "repo"]);
      assert.equal(named.code, EXIT.needsPerson);
      assert.ok(named.text.includes(`[Review move](move:${id}/${to}/to-${before.projectId})`), named.text);
      assert.equal((await readChat()).projectId, to);
      assert.equal((await shim.api(path, { method: "POST", headers, body: { undo } })).status, 200);
      assert.equal((await readChat()).projectId, before.projectId);
      const byId = await run([...move, "--project", to, "--json"]);
      assert.equal(byId.code, EXIT.needsPerson, byId.text);
      assert.equal(JSON.parse(byId.out.join("\n")).review, link.review);
      assert.equal((await run([...move, "--undo"])).code, EXIT.busy);
    } finally {
      setPressKey("");
    }
  });

  test("a move in progress holds Undo and a completed turn offers a separate move back", async () => {
    const { id } = chat("Check my move");
    const move = ["chats", "move", id];
    const readChat = async () => JSON.parse((await run(["chats", "show", id, "--json"])).out.join("\n"));
    const before = await readChat();
    const preview = await run([...move, "--outside", "--json"]);
    assert.equal(preview.code, EXIT.ok, preview.text);
    const { version } = JSON.parse(preview.out.join("\n"));
    const moved = await run([...move, "--outside", "--confirm", version, "--json"]);
    assert.equal(moved.code, EXIT.ok, moved.text);
    const { to, undo } = JSON.parse(moved.out.join("\n"));
    setPressKey("test-move");
    try {
      const turns = /** @type {any} */ (shim.app.sessionTurns);
      const key = /** @type {any} */ (shim.app.memory.archive).getChain(id).key;
      const held = turns.acquire(key, { window: "harness", client: "harness" });
      assert.ok(held.ok);
      try {
        const interrupted = await run([...move, "--undo"]);
        assert.equal(interrupted.code, EXIT.busy, interrupted.text);
        assert.match(interrupted.text, /turn.*move back/i);
        assert.match(interrupted.text, /Undo expires when/);
        assert.ok(interrupted.text.includes(`filament chats move ${id} --project ${before.projectId}`));
        assert.doesNotMatch(interrupted.text, /\(move:/);
        assert.equal((await readChat()).canUndo, false);
      } finally {
        turns.release(key, held.token);
      }
      for (const projectMove of [true, false]) {
        const moving = turns.acquire(key, { window: "move", projectMove });
        assert.ok(moving.ok);
        try {
          const wait = await run([...move, "--undo"]);
          assert.equal(wait.code, EXIT.busy, wait.text);
          assert.match(wait.text, /move in progress/);
          assert.doesNotMatch(wait.text, /turn|\(move:|--project/);
          assert.equal((await readChat()).canUndo, false);
        } finally {
          turns.release(key, moving.token);
        }
      }
      assert.equal((await readChat()).canUndo, true);
      const archive = /** @type {any} */ (shim.app.memory.archive);
      const { turnId } = archive.beginTurn(id, { userMessage: { role: "user", content: "Hello" } });
      archive.finishTurn(turnId, { finalMessage: { role: "assistant", content: "Done" } });
      const expired = await run([...move, "--undo", "--json"]);
      assert.equal(expired.code, EXIT.busy, expired.text);
      const alternative = JSON.parse(expired.out.join("\n"));
      assert.equal(alternative.applied, false);
      assert.equal(alternative.reviewMoveBack, `[Review move](move:${id}/${to}/to-${before.projectId})`);
      assert.equal(alternative.review, undefined);
      const stale = await run([...move, "--undo", "--confirm", undo]);
      assert.equal(stale.code, EXIT.busy, stale.text);
      assert.doesNotMatch(stale.text, /\(move:/);
      assert.equal((await readChat()).projectId, to);
    } finally {
      setPressKey("");
    }
  });

  test("a folder called No Project is distinct from the built-in destination", async () => {
    const cwd = join(root, "No Project");
    mkdirSync(cwd);
    const { id } = sessions().create({ cwd, model: "brain-model", preset: "plain" });
    const show = await run(["chats", "show", id, "--json"]);
    assert.equal(show.code, EXIT.ok, show.text);
    const info = JSON.parse(show.out.join("\n"));
    assert.equal(info.project, "No Project");
    assert.equal(info.outside, false);
    setPressKey("test-move");
    try {
      const same = await run(["chats", "move", id, "--project", info.projectId]);
      assert.equal(same.code, EXIT.busy);
      const outside = await run(["chats", "move", id, "--outside"]);
      assert.equal(outside.code, EXIT.needsPerson, outside.text);
      assert.ok(outside.text.includes(`move:${id}/${info.projectId}/outside`));
    } finally {
      setPressKey("");
    }
  });

  // (fails before: yes — chats had no move, preview or undo)
  test("chats move previews each direction, requires its confirmation and undoes only the move shown", async () => {
    const { id } = chat("Move this chat");
    const move = ["chats", "move", id];
    const outside = [...move, "--outside"];
    const preview = await run(outside);
    assert.equal(preview.code, EXIT.ok, preview.text);
    assert.match(preview.text, /repo → No Project/);
    assert.ok(preview.text.includes("Everything"));
    assert.match(preview.text, /Approvals/);
    assert.match(preview.text, /Permission mode/);
    assert.match(preview.text, /earlier turns in their original project/);
    const version = /--confirm ([a-f0-9]+)/.exec(preview.text)?.[1];
    assert.ok(version, preview.text);
    assert.equal((await rowOf(["chats"], id)).project, "repo");
    for (const args of [[], ["--project"], ["--outside", "--undo"], ["--project", repo, "--outside"], ["--undo=now"], ["--outside", "another"], ["--outside", "--confirm"]])
      assert.equal((await run([...move, ...args])).code, EXIT.usage, args.join(" "));
    assert.equal((await run([...outside, "--confirm", "stale"])).code, EXIT.busy);
    assert.equal((await rowOf(["chats"], id)).project, "repo");
    const moved = await run([...outside, "--confirm", version, "--json"]);
    assert.equal(moved.code, EXIT.ok, moved.text);
    const { undo, from } = JSON.parse(moved.out.join("\n"));
    assert.ok(undo);
    assert.equal((await rowOf(["chats"], id)).project, "No Project");
    const back = await run([...move, "--undo"]);
    assert.ok(back.text.includes("--confirm " + undo), back.text);
    assert.equal((await rowOf(["chats"], id)).project, "No Project");
    assert.equal((await run([...move, "--undo", "--confirm", undo])).code, EXIT.ok);
    assert.equal((await rowOf(["chats"], id)).project, "repo");
    const next = JSON.parse((await run([...outside, "--json"])).out.join("\n"));
    assert.equal((await run([...outside, "--confirm", next.version])).code, EXIT.ok);
    assert.equal((await run([...move, "--undo", "--confirm", undo])).code, EXIT.busy);
    const plan = await run([...move, "--project", "repo", "--json"]);
    assert.equal(plan.code, EXIT.ok, plan.text);
    const named = JSON.parse(plan.out.join("\n"));
    assert.equal(named.to, from);
    assert.equal((await rowOf(["chats"], id)).project, "No Project");
    const applied = await run([...move, "--project", repo, "--confirm", named.version]);
    assert.equal(applied.code, EXIT.ok, applied.text);
    assert.match(applied.text, /0 memories moved/);
    assert.equal((await rowOf(["chats"], id)).project, "repo");
  });

  // (fails before: yes — no command stopped, archived, pinned or renamed a chat: an agent asked to tidy the list could not)
  test("a chat renamed, pinned and let go, archived and back, and its turn stopped where one runs", async () => {
    const said = await run(["chat", "--model", "brain-model", "--folder", root, "hello"]);
    assert.equal(said.code, EXIT.ok, said.text);
    const id = /** @type {string} */ (/\(chat (\S+) —/.exec(said.err.join("\n"))?.[1]);
    assert.ok(id, said.text);
    const renamed = await run(["chats", "rename", id, "Parser", "work"]);
    assert.equal(renamed.code, EXIT.ok, renamed.text);
    assert.deepEqual(renamed.out, [`Chat ${id} is named "Parser work".`]);
    assert.equal((await read(`/sessions/${encodeURIComponent(id)}/settings`)).flat["display.title"], "Parser work");
    assert.equal((await run(["chats", "rename", id])).code, EXIT.usage, "a rename says the name");
    assert.equal((await run(["chats", "pin", id])).code, EXIT.ok);
    assert.equal((await read(`/sessions/${encodeURIComponent(id)}/settings`)).flat["display.pinned"], true);
    const list = await run(["chats"]);
    assert.match(list.out.join("\n"), new RegExp(`\\n${id} +\\S.*\\(pinned\\) `));
    assert.equal(JSON.parse((await run(["chats", "--json"])).out.join("\n")).find((/** @type {any} */ c) => c.id === id)?.pinned, true);
    await run(["chats", "unpin", id]);
    assert.equal((await read(`/sessions/${encodeURIComponent(id)}/settings`)).flat["display.pinned"], false);
    const archived = await run(["chats", "archive", id]);
    assert.equal(archived.code, EXIT.ok, archived.text);
    assert.match(archived.out[0], /is archived: filament chats archived lists it/);
    // (fails before: yes — X6: a chat archived already was said archived again, of nothing done)
    const again = await run(["chats", "archive", id]);
    assert.equal(again.code, EXIT.ok, again.text);
    assert.deepEqual(again.out, [`Chat ${id} was archived already: filament chats unarchive ${id} brings it back.`]);
    assert.deepEqual(JSON.parse((await run(["chats", "archive", id, "--json"])).out.join("\n")), { archived: [], folders: [], already: true });
    assert.doesNotMatch((await run(["chats"])).out.join("\n"), new RegExp(id), "left out of the list");
    assert.match((await run(["chats", "archived"])).out.join("\n"), new RegExp(`\\n${id} `));
    await run(["chats", "unarchive", id]);
    assert.match((await run(["chats"])).out.join("\n"), new RegExp(`\\n${id} `));
    const stop = await run(["chats", "stop", id]);
    assert.equal(stop.code, EXIT.ok, stop.text);
    assert.deepEqual(stop.out, [`Chat ${id} has no turn running.`]);
    assert.equal((await run(["chats", "delete", id])).code, EXIT.usage, "deleting one stays the harness's");
  });

  // (fails before: yes — the list said nothing of threads: a thread read as a chat of its own, and nothing named the
  // chat that started it or how many a lead started)
  test("the list marks a thread by its lead's id and a lead by how many threads it started, the marks kept whole in a long title; --json carries both", async () => {
    const lead = chat("Ship remote access v2");
    const gate = threadSharing(lead, "Owner gate on every path");
    const docs = threadSharing(lead, "Docs: remote access guide");
    const deep = threadSharing(gate, "Gate tests");
    const long = chat("A very long title for a chat that goes on well past the sixty characters the column holds");
    threadSharing(long, "Its one thread");

    const said = (await run(["chats"])).out.join("\n");
    assert.match(lineOf(said, lead.id), / Ship remote access v2 · 2 threads( |$)/, "a lead's count is of the threads its own agent started");
    assert.match(lineOf(said, gate.id), new RegExp(` \\(thread of ${lead.id}\\) Owner gate on every path · 1 thread( |$)`), "a thread that started its own is both");
    assert.match(lineOf(said, docs.id), new RegExp(` \\(thread of ${lead.id}\\) Docs: remote access guide( |$)`));
    assert.match(lineOf(said, deep.id), new RegExp(` \\(thread of ${gate.id}\\) Gate tests( |$)`), "a thread of a thread names the thread");
    const title = /** @type {string} */ (/ (A very long title.* · 1 thread)/.exec(lineOf(said, long.id))?.[1]);
    assert.equal(title.length, 60, "the name is cut, never the mark");

    assert.deepEqual([(await rowOf(["chats"], lead.id))?.threadOf, (await rowOf(["chats"], lead.id))?.threads], [null, 2]);
    assert.deepEqual([(await rowOf(["chats"], gate.id))?.threadOf, (await rowOf(["chats"], gate.id))?.threads], [lead.id, 1]);
    assert.deepEqual([(await rowOf(["chats"], docs.id))?.threadOf, (await rowOf(["chats"], docs.id))?.threads], [lead.id, 0]);
  });

  // (fails before: yes — `chats archive` wrote the display flag alone: --threads took no thread with it, nothing said the
  // threads that stayed nor what became of a thread's folder, and unarchive said nothing of the threads that came back)
  test("archive goes as the page's Archive: alone, its threads stay and it says how to take them; --threads takes them, folders put away and branches kept, one with uncommitted work kept; unarchive names those that came back", async () => {
    const lead = chat("Offline mode");
    const sync = await threadOn(lead, "Offline sync", "thread/offline-sync");
    const banner = await threadOn(lead, "Offline banner", "thread/offline-banner");
    writeFileSync(join(banner.folder, "banner.js"), "untracked work\n");

    // Only this chat.
    const alone = await run(["chats", "archive", lead.id]);
    assert.equal(alone.code, EXIT.ok, alone.text);
    assert.deepEqual(alone.out, [
      `Chat ${lead.id} is archived: filament chats archived lists it; filament chats unarchive ${lead.id} brings it back.\nIts 2 threads stay as they are: filament chats archive ${lead.id} --threads takes them too.`,
    ]);
    assert.deepEqual([archivedOf(lead.id), archivedOf(sync.id), archivedOf(banner.id), existsSync(sync.folder)], [true, false, false, true]);

    // Archive all, the flag before the id: the threads it left go now, as the page's Archive all takes them; the chat
    // itself was archived already, which is said (X6).
    const all = await run(["chats", "archive", "--threads", lead.id]);
    assert.equal(all.code, EXIT.ok, all.text);
    const said = all.out.join("\n");
    assert.match(said, new RegExp(`^Chat ${lead.id} was archived already, and 2 of its threads are archived now: filament chats unarchive ${lead.id} brings it back\\.`));
    assert.match(said, /\n {2}thread\/offline-sync's folder is put away, its branch kept(\n|$)/);
    assert.match(said, /\n {2}thread\/offline-banner has uncommitted changes: its folder is kept(\n|$)/);
    assert.doesNotMatch(said, /stay as they are/);
    assert.deepEqual([archivedOf(sync.id), archivedOf(banner.id), existsSync(sync.folder), existsSync(join(banner.folder, "banner.js"))], [true, true, false, true]);
    assert.equal(git(repo, ["branch", "--list", "--format=%(refname:short)", "thread/offline-sync"]), "thread/offline-sync", "its branch kept");
    const archived = (await run(["chats", "archived"])).out.join("\n");
    assert.match(lineOf(archived, sync.id), new RegExp(` \\(thread of ${lead.id}\\) Offline sync( |$)`), "the archived list marks them too");
    assert.match(lineOf(archived, lead.id), / Offline mode · 2 threads( |$)/);

    // Unarchive brings back the threads Archive all took, their folders made again by the time it answers.
    const back = await run(["chats", "unarchive", lead.id]);
    assert.equal(back.code, EXIT.ok, back.text);
    assert.match(back.out.join("\n"), new RegExp(`^Chat ${lead.id} and its 2 threads archived with it are back in the list \\((${sync.id}, ${banner.id}|${banner.id}, ${sync.id})\\)\\.$`));
    assert.deepEqual([archivedOf(lead.id), archivedOf(sync.id), archivedOf(banner.id), existsSync(sync.folder)], [false, false, false, true]);

    // --json: the route's answer.
    const one = await run(["chats", "archive", sync.id, "--json"]);
    assert.equal(one.code, EXIT.ok, one.text);
    assert.deepEqual(JSON.parse(one.out.join("\n")), { archived: [sync.id], folders: [{ id: sync.id, branch: "thread/offline-sync", away: true }] });
    const again = JSON.parse((await run(["chats", "unarchive", sync.id, "--json"])).out.join("\n"));
    assert.deepEqual([again.archived, again.threadsBack], [false, undefined], "a thread brought back on its own brings none");
  });

  // (fails before: yes — the route's answer said nothing of a folder not made again, so unarchive said "Chat … is back in
  // the list." alone)
  test("unarchive of a thread whose folder git does not make again says it is back, and the folder, its branch and git's words", async () => {
    const lead = chat("Pairing qr");
    const t = await threadOn(lead, "Pairing qr codes", "thread/pairing-qr-codes");
    const away = await run(["chats", "archive", t.id]);
    assert.equal(away.code, EXIT.ok, away.text);
    assert.equal(existsSync(t.folder), false, "its folder put away");
    git(repo, ["branch", "-D", "thread/pairing-qr-codes"]);
    const back = await run(["chats", "unarchive", t.id]);
    assert.equal(back.code, EXIT.ok, back.text);
    const [said, folder, ...more] = back.out.join("\n").split("\n");
    assert.deepEqual([said, more], [`Chat ${t.id} is back in the list.`, []]);
    assert.ok(folder.startsWith(`git did not make the folder of ${t.id} again (${t.folder} on thread/pairing-qr-codes: `), folder);
    assert.match(folder, /thread\/pairing-qr-codes.*\); a message there tries again\.$/);
    assert.equal(archivedOf(t.id), false, "back all the same");

    git(repo, ["branch", "thread/pairing-qr-codes", "main"]);
    assert.equal((await run(["chats", "archive", t.id])).code, EXIT.ok);
    git(repo, ["branch", "-D", "thread/pairing-qr-codes"]);
    const json = JSON.parse((await run(["chats", "unarchive", t.id, "--json"])).out.join("\n"));
    assert.deepEqual(json.foldersNotMade.map((/** @type {any} */ f) => [f.id, f.folder, f.branch]), [[t.id, t.folder, "thread/pairing-qr-codes"]], "--json: the route's answer");
  });

  // (fails before: yes — no command detached a thread, and the route's refusal of a chat that is no thread came as a busy
  // chat's 409, which a command line ends on with exit 5)
  test("detach makes a thread a chat of its own and says its folder and branch stay; a chat that is no thread is refused in words, exit 2; help names it all", async () => {
    const lead = chat("Pairing");
    const t = await threadOn(lead, "Pairing tests", "thread/pairing-tests");
    const done = await run(["chats", "detach", t.id]);
    assert.equal(done.code, EXIT.ok, done.text);
    assert.deepEqual(done.out, [`Chat ${t.id} is detached from its lead ${lead.id}: a chat of its own now, letters between them stop. It keeps its folder and its branch.`]);
    assert.equal(existsSync(t.folder), true);
    assert.deepEqual([(await rowOf(["chats"], t.id))?.threadOf, (await rowOf(["chats"], lead.id))?.threads], [null, 0], "its link gone, and its lead's count with it");
    assert.doesNotMatch(lineOf((await run(["chats"])).out.join("\n"), t.id), /thread of/);

    const again = await run(["chats", "detach", t.id]);
    assert.equal(again.code, EXIT.usage, again.text);
    assert.match(again.err.join("\n"), new RegExp(`^filament chats: chat ${t.id} is no thread: it has no lead to detach from`));
    const other = threadSharing(lead, "Pairing docs");
    assert.deepEqual(JSON.parse((await run(["chats", "detach", other.id, "--json"])).out.join("\n")), { id: other.id, lead: lead.id }, "--json: the route's answer");

    const help = (await run(["help", "chats"])).out.join("\n");
    for (const w of ["chats stop|reset|archive|unarchive|detach|pin|unpin <id>", "filament chats reset <id>", "--threads", "filament chats detach <id>", "(thread of <its lead's id>)"]) assert.ok(help.includes(w), w);
  });

  // (fails before: yes — the owner's of 12-19, "drag another threads into any other thread which will just make it a
  // child of that thread": no chat became another's thread once made, and no command did it)
  test("attach makes a chat a thread of another, its old link giving way; refused in words past two levels or onto its own thread, exit 2; another project's is told the move", async () => {
    const lead = chat("Attach lead");
    const other = chat("Attach me");
    const done = await run(["chats", "attach", other.id, "--to", lead.id]);
    assert.equal(done.code, EXIT.ok, done.text);
    assert.deepEqual(done.out, [`Chat ${other.id} is a thread of ${lead.id} now: letters between them flow, and its agent is told with its next message. It keeps its folder.`]);
    assert.deepEqual([(await rowOf(["chats"], other.id))?.threadOf, (await rowOf(["chats"], lead.id))?.threads], [lead.id, 1]);
    assert.deepEqual((await run(["chats", "attach", other.id, "--to", lead.id])).out, [`Chat ${other.id} is a thread of ${lead.id} already.`]);
    // Onto another lead: its link to the first gives way.
    const second = chat("Second lead");
    const moved = JSON.parse((await run(["chats", "attach", other.id, "--to", second.id, "--json"])).out.join("\n"));
    assert.deepEqual(moved, { id: other.id, lead: second.id, from: lead.id });
    assert.deepEqual([(await rowOf(["chats"], lead.id))?.threads, (await rowOf(["chats"], second.id))?.threads], [0, 1]);
    /** A refused attach: exit 2 and its words. @param {string} id @param {string} to */
    const refusedOf = async (id, to) => {
      const r = await run(["chats", "attach", id, "--to", to]);
      assert.equal(r.code, EXIT.usage, r.text);
      return r.err.join("\n");
    };
    assert.equal(await refusedOf(second.id, other.id), `filament chats: chat ${second.id}: it cannot be made a thread of that chat: its new lead is a thread under it`);
    // Two levels deep: a thread's thread takes none, and a chat with threads goes under a thread not at all.
    const deep = chat("Deep");
    assert.equal((await run(["chats", "attach", deep.id, "--to", other.id])).code, EXIT.ok);
    assert.match(await refusedOf(chat("Deeper").id, deep.id), /threads go 2 levels deep: under its new lead, it would go 3$/);
    const mid = chat("Mid");
    assert.equal((await run(["chats", "attach", mid.id, "--to", lead.id])).code, EXIT.ok);
    assert.match(await refusedOf(other.id, mid.id), /it cannot be made a thread of that chat: threads go 2 levels deep: under its new lead, it and its threads would go 3$/);
    assert.match(await refusedOf(lead.id, lead.id), /a chat cannot be a thread of itself$/);
    // Another project's: the move that names its lead makes it the thread.
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere, { recursive: true });
    const far = String(sessions().create({ cwd: elsewhere, model: "brain-model", title: "Far", preset: "plain" }).id);
    const across = await run(["chats", "attach", far, "--to", lead.id]);
    assert.equal(across.code, EXIT.usage, across.text);
    const project = String(/** @type {any} */ (shim.app).memory.archive.chainHead(lead.id).project_id);
    assert.equal(across.err.join("\n"), `filament chats: Chat ${far} is in another project than ${lead.id}: filament chats move ${far} --project ${project} --lead ${lead.id} moves it there and makes it the thread.`);
    assert.equal((await rowOf(["chats"], far))?.threadOf, null, "nothing changed");
    const help = (await run(["help", "chats"])).out.join("\n");
    for (const w of ["chats attach <id> --to <lead>", "filament chats attach <id> --to <lead>", "--lead <lead>"]) assert.ok(help.includes(w), w);
  });
});

test("chat cache filters unknown reasons and reports failed and declined retry attempts", async () => {
  const events = [
    { type: "prompt-rewrite", event: "private payload", changed: "messages.2", cost: 0.05 },
    { type: "thinking-refusal", retry: "private id", retryStatus: "declined", removed: 1, cost: 0.12 },
    { type: "thinking-refusal", retry: "private id", retryStatus: "failed", removed: 2 },
    { type: "thinking-refusal", removed: 0 },
  ];
  const client = { get: async path => path.startsWith("/sessions/") ? { turns: [{ n: 1, requestIds: ["main"] }] } : { events } };
  const saved = await savedCache(client, "sample");
  assert.doesNotMatch(JSON.stringify(saved), /private/);
  assert.deepEqual(saved.events.slice(1).map(e => e.retry), ["declined", "failed", "none"]);
  assert.match(cacheLine(saved.events[1]), /Retry declined.*0\.120000/);
  assert.match(cacheLine(saved.events[2]), /Retry failed/);
  assert.match(cacheLine(saved.events[3]), /No retry/);
});

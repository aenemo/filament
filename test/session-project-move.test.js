// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { folderThere } from "../src/adapters/git/folder-there.js";
import { createProjectMove } from "../src/app/sessions/project-move.js";
import { createSessions } from "../src/app/sessions/service.js";
import { Sink } from "../src/services/memory/import/sink.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";

// (fails before: yes — moving a chat changed project_id while the loop still read files in meta.cwd)
test("moving a chat changes both its listed project and the folder its next tool reads", async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-project-move-")));
  t.after(() => removeDirs(root));
  const [from, to] = ["old", "new"].map((name) => {
    const cwd = join(root, name);
    mkdirSync(cwd);
    writeFileSync(join(cwd, "place.txt"), name + "-project-file");
    return cwd;
  });
  const up = await fakeUpstream((call) => {
    const last = call.body?.messages?.at(-1)?.content;
    if (Array.isArray(last) && last.some((/** @type {any} */ b) => b.type === "tool_result"))
      return anthropicReply("Read the file.", { model: "m-1" });
    return anthropicReply("", { model: "m-1", stop: "tool_use", blocks: [{ type: "tool_use", id: "toolu_place", name: "read", input: { path: "place.txt" } }] });
  });
  t.after(() => up.close());
  const shim = await startApp({
    memory: true,
    configure: (cfg, { dataDir }) => {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
      cfg.routes = [{ match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root, dataDir], readerModel: "" };
    },
  });
  t.after(() => shim.stop());
  /** @param {string} path @param {any} body */
  const post = async (path, body) => {
    const r = await shim.api("/api/" + path, { method: "POST", body });
    assert.equal(r.status, 200, await r.clone().text());
    return r.json();
  };
  const chat = await post("sessions", { cwd: from, model: "m-1", title: "Stay here", preset: "plain" });
  const project = await post("memory/projects", { cwd: to });
  assert.ok(project.id && project.id !== chat.projectId);
  writeFileSync(join(to, "DEST.md"), "indigo-destination-instructions");
  writeFileSync(join(from, "OLD.md"), "ochre-source-instructions");
  const a = /** @type {any} */ (shim.app.memory.archive);
  a.setProjectSettings(project.id, { instructions: { files: ["DEST.md"] } });
  a.setChainSettings(chat.id, { ...a.chainSettings(chat.id), instructions: { files: ["OLD.md"] } });
  const path = `memory/sessions/${chat.id}/move`;
  const outside = await post(path, { outside: true, preview: true });
  const there = await post(path, { outside: true, version: outside.version });
  assert.equal(there.from, chat.projectId);
  assert.equal(there.cwd, join(realpathSync.native(shim.dataDir), "Everything"));
  const mixed = await shim.api("/api/" + path, { method: "POST", body: { to: project.id, project: project.id, preview: true } });
  assert.equal(mixed.status, 400);
  const { version } = await post(path, { to: project.id, preview: true });
  const moved = await post(path, { to: project.id, version });
  assert.deepEqual([moved.id, moved.from, moved.to], [chat.id, there.to, project.id]);
  const rows = (await (await shim.api("/api/memory/sessions?limit=50")).json()).sessions;
  const row = rows.find((/** @type {any} */ s) => s.id === chat.id);
  assert.equal(row?.project, project.id);
  assert.equal(row.native, true);
  assert.equal(row.projectMove, moved.undo);
  assert.equal(row.title, "Stay here");
  const settings = await (await shim.api(`/api/sessions/${chat.id}/settings`)).json();
  assert.equal(settings.projectId, project.id);
  assert.equal(settings.effective.model.name, "m-1");
  await post(`sessions/${chat.id}/turns`, { content: "read place.txt", stream: false });
  const result = JSON.stringify(up.received.at(-1)?.body?.messages?.at(-1)?.content);
  assert.match(result, /new-project-file/);
  const system = JSON.stringify(up.received[0].body.system);
  assert.match(system, /indigo-destination-instructions/);
  assert.doesNotMatch(system, /ochre-source-instructions/);
  assert.doesNotMatch(result, /old-project-file/);
  assert.equal(row.cwd, to);
  assert.equal(readFileSync(join(from, "place.txt"), "utf8"), "old-project-file");
  assert.equal(readFileSync(join(to, "place.txt"), "utf8"), "new-project-file");
});

// (fails before: yes — even asking for a project move preview immediately committed it)
test("preview binds a move to the destination and the exact memories shown", async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-preview-")));
  const old = join(root, "here"), dest = join(root, "there");
  mkdirSync(old);
  mkdirSync(dest);
  const shim = await startApp({ memory: true, configure: (cfg) => { cfg.agentLoop = { enabled: true, roots: [root] }; } });
  t.after(async () => { await shim.stop(); await removeDirs(root); });
  const a = /** @type {any} */ (shim.app).memory.archive;
  const chain = a.chainForKey("n:one", { cwd: old, meta: { native: true, cwd: old } });
  const project = a.ensureProject(dest).id;
  const path = `/api/memory/sessions/${chain.id}/move`;
  /** @param {any} body @param {number} [status] */
  const move = async (body, status = 200) => {
    const r = await shim.post(path, body);
    assert.equal(r.status, status, await r.clone().text());
    return r.json();
  };
  // (fails before: yes — an empty list on an exposed listener was reported as a folder outside the list)
  const exposed = createProjectMove({
    memory: { archive: a }, config: { get: () => ({ server: { host: "0.0.0.0" }, agentLoop: { roots: [] } }) },
    cwdOf: () => old, ownChat: () => chain, busyOf: () => null,
  });
  await assert.rejects(() => exposed(chain.id, { project, preview: true }, /** @type {any} */ ({ projectId: () => "outside" })), /roots is empty.*0\.0\.0\.0/);
  const preview = await move({ project, preview: true });
  assert.equal(a.getChain(chain.id).project_id, chain.project_id);
  assert.equal(preview.cwd, dest);
  assert.deepEqual(preview.memories, []);
  await move({ project }, 409);
  await move({ project: "missing", preview: true }, 404);
  await move({ project, outside: true, preview: true }, 400);
  await move({ project: chain.project_id, preview: true }, 409);
  await move({ project: a.ensureProject(shim.dataDir).id, preview: true }, 403);
  // (fails before: yes — the move asked the server thread to look even when the drive had stopped answering)
  /** @param {string} folder @param {string} version */
  const delayed = async (folder, version) => {
    let release = () => {};
    const wait = new Promise((r) => (release = () => r(undefined)));
    try {
      assert.equal(await folderThere(folder, { ms: 40, statOf: async (p) => p === folder ? wait : {} }), null);
      assert.match((await move({ project, preview: true }, 409)).error, /can't reach/);
      assert.match((await move({ project, version }, 409)).error, /can't reach/);
      assert.equal(a.getChain(chain.id).project_id, chain.project_id);
    } finally {
      release();
    }
  };
  await delayed(dest, preview.version);
  const alias = join(root, "alias");
  symlinkSync(dest, alias, "junction");
  const via = a.ensureProject(alias).id;
  const linkedPlan = await move({ project: via, preview: true });
  assert.equal(linkedPlan.cwd, alias, "the imported spelling is the one that names the project");
  assert.equal(linkedPlan.resolvedCwd, dest);
  renameSync(alias, join(root, "previous-alias"));
  symlinkSync(old, alias, "junction");
  await move({ project: via, version: linkedPlan.version }, 409);
  const claim = a.items.add({ chainId: chain.id, projectId: chain.project_id, kind: "fact", text: "Blue canvas." }).id;
  /** @param {string} project */
  const recalled = async (project) => (await shim.app.memory.scope({ role: "owner", project }).search("Blue canvas")).some((/** @type {any} */ hit) => hit.id === "i" + claim);
  assert.equal(await recalled(chain.project_id), true);
  assert.equal(await recalled(project), false);
  const changed = await move({ project, version: preview.version }, 409);
  assert.match(changed.error, /preview/i);
  const current = await move({ project, preview: true });
  assert.deepEqual(current.memories, [{ id: claim, kind: "fact", text: "Blue canvas." }]);
  a.setProjectArchived(project, true);
  await move({ project, version: current.version }, 409);
  a.setProjectArchived(project, false);
  renameSync(dest, join(root, "gone"));
  await move({ project, version: current.version }, 409);
  mkdirSync(dest);
  await move({ project, version: current.version }, 409);
  assert.equal(a.getChain(chain.id).project_id, chain.project_id);
  assert.equal(a.items.get(claim).project_id, chain.project_id);
  const plain = await move({ project, preview: true });
  const linked = join(root, "linked");
  mkdirSync(linked);
  writeFileSync(join(linked, "commondir"), join(old, ".git"));
  writeFileSync(join(dest, ".git"), "gitdir: " + linked);
  // (fails before: yes — a local worktree could lead a move onto a stalled repository drive)
  await delayed(linked, plain.version);
  await delayed(old, plain.version);
  assert.match((await move({ project, version: plain.version }, 409)).error, /another project/);
  assert.equal(a.getChain(chain.id).project_id, chain.project_id);
  // (fails before: yes — a dangling Git record was reported as a missing project folder)
  const gone = join(root, "removed-record");
  renameSync(linked, gone);
  const dangling = await move({ project, preview: true }, 409);
  assert.match(dangling.error, /Git.*missing/);
  assert.ok(dangling.error.includes(linked));
  renameSync(gone, linked);
  writeFileSync(join(linked, "commondir"), join(root, "removed-main", ".git"));
  assert.match((await move({ project, version: plain.version }, 409)).error, /Git.*missing.*removed-main/);
  assert.equal(a.getChain(chain.id).project_id, chain.project_id);
  renameSync(join(dest, ".git"), join(linked, "gitfile"));
  const last = await move({ project, preview: true });
  assert.equal((await move({ project, version: last.version })).items, 1);
  assert.equal(a.items.get(claim).project_id, project);
  assert.equal(await recalled(chain.project_id), false);
  assert.equal(await recalled(project), true);
});

// (fails before: yes — the managed folder was unavailable as a destination until its first use)
test("an imported chat moves through No Project, survives restart and still syncs by its original key", async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-move-sync-")));
  const old = join(root, "here"), dataDir = join(root, "app");
  mkdirSync(old);
  mkdirSync(dataDir);
  const open = () => startApp({ memory: true, keep: true, dataDir, configure: (cfg) => { cfg.agentLoop = { enabled: true, roots: [root] }; } });
  let shim = await open();
  t.after(async () => { await shim.stop(); await removeDirs(root); });
  const archive = () => /** @type {any} */ (shim.app).memory.archive;
  const attachment = { type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.alloc(900, 7).toString("base64") } };
  /** @param {number} count */
  function sync(count) {
    const sink = new Sink(archive(), { agent: "Codex" });
    const chain = sink.chain("cx:fixture", { cwd: old, title: "Chartreuse", meta: { import: "codex", sessionId: "fixture" } });
    sink.turns(chain, Array.from({ length: count }, (_, i) => ({
      user: { role: "user", content: [{ type: "text", text: "chartreuse palette " + i }, attachment] }, work: [],
      final: { role: "assistant", content: [{ type: "text", text: "swatch " + i }] },
      at: 1700000000000 + i * 1000, endAt: 1700000000500 + i * 1000,
    })));
    sink.close(chain, { at: 1700000001000 + count * 1000, mark: count });
    return chain;
  }
  const chat = sync(1);
  const a = archive();
  const original = a.getTurns(chat.id)[0];
  const edited = shim.app.memory.patchSessionSettings(chat.id, { patch: { display: { title: "My chartreuse notes", pinned: true } } });
  assert.deepEqual(edited.errors, []);
  assert.equal(a.getChain(chat.id).title, "My chartreuse notes");
  const path = `/api/memory/sessions/${chat.id}/move`;
  /** @param {any} body */
  const post = async (body) => {
    const r = await shim.post(path, body);
    assert.equal(r.status, 200, await r.clone().text());
    return r.json();
  };
  /** @param {string} project */
  const search = async (project) => (await (await shim.api(`/api/memory/sessions?q=chartreuse&project=${project}`)).json()).sessions.map((/** @type {any} */ row) => row.id);
  assert.deepEqual(await search(chat.project_id), [chat.id]);
  a.mergeMeta(chat.id, { alwaysRun: [{ folder: old }] });
  const preview = await post({ outside: true, preview: true });
  assert.equal(preview.cwd, join(dataDir, "Everything"));
  assert.ok(!existsSync(preview.cwd));
  assert.ok(!a.getProject(preview.to));
  const moved = await post({ outside: true, version: preview.version });
  assert.equal(moved.to, preview.to);
  assert.deepEqual(await search(chat.project_id), []);
  assert.deepEqual(await search(moved.to), [chat.id]);
  await shim.stop();
  shim = await open();
  assert.equal(shim.app.memory.session(chat.id)?.projectMove, moved.undo);
  for (const query of ["q=chartreuse", "ids=" + chat.id, "limit=1&offset=0"]) {
    const listed = (await (await shim.api("/api/memory/sessions?" + query)).json()).sessions[0];
    assert.equal(listed.id, chat.id);
    assert.equal(listed.native, true);
    assert.equal(listed.projectMove, moved.undo);
    assert.equal(listed.previousProject, chat.project_id);
  }
  const ready = await post({ undo: true, preview: true });
  assert.ok(moved.undo && ready.undo === moved.undo);
  assert.deepEqual(ready.originalReset, ["Always run"]);
  const returned = await post({ undo: moved.undo });
  assert.equal(returned.cwd, old);
  assert.ok(!shim.app.memory.session(chat.id)?.projectMove);
  assert.equal((await (await shim.api("/api/memory/sessions?ids=" + chat.id)).json()).sessions[0].projectMove, undefined);
  const next = await post({ outside: true, preview: true });
  assert.ok(!next.reset.includes("Always run"));
  await post({ outside: true, version: next.version });
  const again = sync(2);
  assert.equal(again.id, chat.id);
  assert.equal(again.project_id, moved.to);
  assert.equal(again.meta.cwd, preview.cwd);
  assert.equal(again.meta.sessionId, "fixture");
  assert.equal(again.meta.pinned, true);
  assert.equal(archive().getChain(chat.id).title, "My chartreuse notes");
  assert.equal(archive().getTurns(chat.id).length, 2);
  const back = await post({ project: chat.project_id, preview: true });
  await post({ project: chat.project_id, version: back.version });
  assert.deepEqual(await search(chat.project_id), [chat.id]);
  assert.deepEqual(await search(moved.to), []);
  assert.equal(archive().getChain(chat.id).meta.cwd, old);
  assert.equal(sync(2).id, chat.id);
  assert.equal(archive().getTurns(chat.id).length, 2);
  const first = archive().getTurns(chat.id)[0];
  assert.deepEqual([first.id, first.user_hash, first.final_hash], [original.id, original.user_hash, original.final_hash]);
  assert.deepEqual(archive().getMessage(first.user_hash).message.content[1], attachment);
  await shim.stop();
  renameSync(preview.cwd, join(dataDir, "moved-aside"));
  shim = await open();
  const recreate = await post({ outside: true, preview: true });
  assert.ok(!existsSync(preview.cwd));
  assert.equal(recreate.make, true);
  assert.equal((await post({ outside: true, version: recreate.version })).to, moved.to);
  assert.ok(existsSync(preview.cwd));
});

/** @param {import("node:test").TestContext} t */
async function moveRoom(t, learn = false) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-move-safety-")));
  const old = join(root, "start"), dest = join(root, "finish");
  mkdirSync(old);
  mkdirSync(dest);
  const shim = await startApp({ memory: true, configure: (cfg) => {
    cfg.agentLoop = { enabled: true, roots: [root] };
    cfg.memory.capture.learn = learn;
    if (learn) {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: "http://127.0.0.1:1", enabled: true }];
      cfg.routes = [{ match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
    }
  } });
  t.after(async () => { await shim.stop(); await removeDirs(root); });
  const app = /** @type {any} */ (shim.app);
  const a = app.memory.archive;
  const create = (name = "one", meta = {}) => a.chainForKey("n:" + name, { cwd: old, meta: { native: true, cwd: old, ...meta } });
  const chat = create();
  const project = a.ensureProject(dest).id;
  /** @param {any} body */
  const move = async (body, status = 200, id = chat.id) => {
    const r = await shim.post(`/api/memory/sessions/${id}/move`, body);
    const json = await r.json();
    assert.equal(r.status, status, JSON.stringify(json));
    return json;
  };
  return { shim, app, a, chat, project, old, dest, create, move };
}

for (const withItem of [true, false]) {
  test(withItem ? "idle learning after a move files the fact in its source project" : "idle learning with no new facts leaves Undo available", async (t) => {
    const { app, a, chat, project, move } = await moveRoom(t, true);
    const { id } = chat;
    const { learner } = app.memory;
    const at = Date.now() - 10 * 60_000;
    const text = "The source project draws the menus in amber.";
    a.now = () => at;
    learner.now = () => at + 35 * 60_000;
    learner.model = () => "m-1";
    learner.callModel = async () => JSON.stringify({ items: withItem ? [{ kind: "fact", importance: 0.85, turn: 1, text }] : [] });
    const requestId = "before-move";
    const { turnId } = a.beginTurn(id, { requestId, userMessage: { role: "user", content: text } });
    app.memory.afterReply({ chainId: id, turnId, requestId, finalMessage: { role: "assistant", content: "Understood." },
      replyText: "Understood.", injectedIds: [], outputChars: 11 });
    a.mergeTurnMeta(turnId, { facts: { model: "m-1", upstream: "agent-loop", tokens: { cacheWrite: 128 } } });
    assert.ok(learner.pending.has(id));
    const preview = await move({ project, preview: true });
    assert.deepEqual(preview.memories, []);
    const { undo } = await move({ project, version: preview.version });
    assert.equal((await move({ undo: true, preview: true })).undo, undo);
    await learner.tick();
    assert.equal(a.getChain(id).meta.learnedThrough, 1);
    assert.deepEqual(a.items.list({ projectId: project }).map((i) => i.text), []);
    assert.deepEqual(a.items.list({ projectId: chat.project_id }).map((i) => i.text), withItem ? [text] : []);
    assert.equal((await move({ undo: true, preview: true })).undo, undo);
    assert.equal((await move({ undo })).items, 0);
    assert.equal(a.getChain(id).project_id, chat.project_id);
  });
}

// (fails before: yes — a send or a new link could change the chat after the last check)
test("a project move takes the turn lock and checks the current chat again inside it", async (t) => {
  const { app, a, chat, project, create, move } = await moveRoom(t);
  const turns = app.sessionTurns;
  const { version } = await move({ project, preview: true });
  const held = turns.acquire(chat.key, { window: "harness" });
  assert.ok(held.ok);
  try {
    await move({ project, version }, 409);
    assert.equal(turns.holder(chat.key).window, "harness");
  } finally {
    turns.release(chat.key, held.token);
  }
  const other = create("linked");
  const acquire = turns.acquire.bind(turns);
  turns.acquire = (key, opts) => {
    const lock = acquire(key, opts);
    if (lock.ok && key === chat.key) a.link(other.id, chat.id, "thread");
    return lock;
  };
  try {
    assert.match((await move({ project, version }, 409)).error, /thread/i);
  } finally {
    turns.acquire = acquire;
  }
  assert.equal(a.getChain(chat.id).project_id, chat.project_id);
  assert.equal(turns.holder(chat.key), null);
  a.unlink(other.id, chat.id, "thread");
  const write = a.moveChain.bind(a);
  let heldAtWrite = false;
  a.moveChain = (...args) => {
    const held = turns.holder(chat.key);
    heldAtWrite = held?.window === "move" && held.projectMove === true;
    return write(...args);
  };
  await move({ project, version });
  assert.ok(heldAtWrite);
  assert.equal(turns.holder(chat.key), null);
});

// (fails before: yes — child threads, planned work and a queued result were absent from the move gate)
test("project moves protect both ends of links and work that can still run in the old project", async (t) => {
  const { a, chat, project, create, move } = await moveRoom(t);
  const child = create("child");
  const preview = { project, preview: true };
  const { version } = await move(preview);
  for (const type of ["thread", "beside", "continues"]) {
    a.link(child.id, chat.id, type);
    await move(preview, 409, child.id);
    await move({ project, version }, 409);
    a.unlink(child.id, chat.id, type);
  }
  a.setParent(child.id, chat.id);
  await move(preview, 409);
  await move(preview, 409, child.id);
  a.setParent(child.id, null);
  for (const [key, value] of Object.entries({
    paused: { kind: "permission" }, agentDevice: "box", remoteThread: { chat: "x" }, copy: "copy", worktreeSet: "checkout",
    tree: { worktree: "here" }, routine: { id: "task" }, goal: { status: "active", drive: { on: true } }, archived: true,
  })) {
    a.mergeMeta(chat.id, { [key]: value });
    await move(preview, 409);
    a.mergeMeta(chat.id, { [key]: undefined });
  }
  await move(preview);
  assert.equal(a.getChain(chat.id).project_id, chat.project_id);
});

// (fails before: yes — the owner's of 12-19: a chat dropped on a chat of another project moves there first, then becomes
// its thread; a thread could not move at all, its link holding it)
test("a move that names a lead makes the chat its thread in the same step: its old link gives way, no Undo is kept; a lead elsewhere, too deep or under it is refused", async (t) => {
  const { a, chat, project, create, move, dest } = await moveRoom(t);
  const there = (/** @type {string} */ name) => a.chainForKey("n:" + name, { cwd: dest, meta: { native: true, cwd: dest } });
  const old = create("old-lead");
  a.link(chat.id, old.id, "thread");
  // Archived with its old lead once, by an Archive all: its own again as it leaves it.
  a.mergeMeta(chat.id, { archivedWith: old.id });
  const lead = there("lead");
  await move({ project, preview: true }, 409);
  const plan = await move({ project, lead: lead.id, preview: true });
  assert.deepEqual([plan.lead, plan.leaves], [{ id: lead.id, title: "" }, old.id]);
  await move({ project, lead: lead.id, version: "stale" }, 409);
  const done = await move({ project, lead: lead.id, version: plan.version });
  assert.deepEqual([done.relinked, done.undo, done.to], [{ id: chat.id, lead: lead.id, from: old.id }, null, project]);
  assert.deepEqual([a.threadsOf(chat.id).from, a.threadsOf(old.id).started, a.getChain(chat.id).project_id], [lead.id, [], project]);
  assert.ok(!a.projectMove(chat.id), "no Undo: a thread moves with its lead");
  assert.equal(a.metaOf(chat.id, ["archivedWith"])?.archivedWith, undefined);
  const other = create("other");
  await move({ project, lead: create("here").id, preview: true }, 409, other.id);
  await move({ project, lead: "nobody", preview: true }, 404, other.id);
  await move({ outside: true, lead: lead.id, preview: true }, 400, other.id);
  await move({ undo: true, lead: lead.id, preview: true }, 400, other.id);
  // Its own threads would stay behind in its project: it does not move.
  const kid = create("kid");
  a.link(kid.id, other.id, "thread");
  await move({ project, lead: lead.id, preview: true }, 409, other.id);
  a.unlink(kid.id, other.id, "thread");
  // Under a thread of a thread it would stand three levels down.
  const mid = there("mid");
  const deep = there("deep");
  a.link(mid.id, lead.id, "thread");
  a.link(deep.id, mid.id, "thread");
  assert.match((await move({ project, lead: deep.id, preview: true }, 409, other.id)).error, /^It cannot become a thread of that chat: threads go 2 levels deep: under its new lead, it would go 3\.$/);
  assert.equal(a.getChain(other.id).project_id, a.getChain(old.id).project_id, "nothing moved");
});

// (fails before: yes — a project move would discard a usable prompt prefix or strand a coding agent's own session)
test("a cached turn and a coding agent session stay in their working folder", async (t) => {
  const { a, chat, project, move } = await moveRoom(t);
  const turn = a.beginTurn(chat.id, { userMessage: { role: "user", content: "Look" } });
  a.finishTurn(turn.turnId, { finalMessage: { role: "assistant", content: "Done" } });
  const preview = { project, preview: true };
  const facts = { model: "m-1", upstream: "agent-loop", tokens: { cacheWrite: 128 } };
  a.mergeTurnMeta(turn.turnId, { facts });
  assert.match((await move(preview, 409)).error, /cache/i);
  a.mergeTurnMeta(turn.turnId, { facts: { upstream: "cx", agentSession: true } });
  assert.match((await move(preview, 409)).error, /coding agent/i);
  assert.equal(a.getChain(chat.id).project_id, chat.project_id);
});

// (fails before: yes — finished helpers' changes were missed, and a draft that had never run blocked a move)
test("a project move waits for a helper's changes and for started work only", async (t) => {
  const { app, a, chat, project, old } = await moveRoom(t);
  let pending = 1, state = "done", held = true;
  const sessions = createSessions(/** @type {any} */ ({
    memory: app.memory, config: { get: () => app.config }, log() {}, ops: { record() {} },
    subagents: { list: () => [{ work: { pending } }], peekQueued: () => [], cacheOf: () => null },
    flows: () => ({ list: () => [{ state }] }),
    agentSelf: { holds(/** @type {any} */ ref) {
      assert.equal(ref.upstream, "cx");
      assert.equal(ref.chainId, chat.id);
      assert.equal(ref.cwd, old);
      return held;
    } },
    now: () => Date.now() + 7200000,
  }));
  const preview = () => sessions.moveProject(chat.id, { project, preview: true }, /** @type {any} */ ({ projectId: () => "outside" }));
  await assert.rejects(preview, /changes/i);
  pending = 0;
  for (state of ["cut", "running", "holds"]) await assert.rejects(preview, /flow/i);
  state = "draft";
  await preview();
  const turn = a.beginTurn(chat.id, { userMessage: { role: "user", content: "Look" } });
  a.finishTurn(turn.turnId, { finalMessage: { role: "assistant", content: "Done" } });
  a.mergeTurnMeta(turn.turnId, { facts: { upstream: "cx", agentSession: true } });
  await assert.rejects(preview, /coding agent/i);
  held = false;
  await preview();
});

// (fails before: yes — session grants, hooks and the old project's memory and instructions were reused)
test("the new project supplies its permissions, tools, hook and instruction files on the first turn", async (t) => {
  const { app, a, chat, project, old, dest, move } = await moveRoom(t);
  const { id } = chat;
  const rule = { tool: "bash", pattern: "npm *", verdict: "deny" };
  a.setProjectSettings(project, {
    loop: { rules: [rule], verify: { afterEdits: "destination-check" } },
    instructions: { files: ["DEST.md"] }, privacy: { learn: false },
  });
  a.setChainSettings(id, {
    loop: { permissions: "auto", rules: [{ ...rule, verdict: "allow" }], addedFolders: [old], verify: { afterEdits: "old-check" } },
    hooks: [{ event: "session-start", command: "old-hook" }],
    plugins: { mcp: [{ name: "old", command: "old-tool" }] },
    instructions: { files: ["OLD.md"] }, privacy: { learn: true, index: false },
    display: { pinned: true }, model: { name: "m-1", effort: "high" },
  });
  const stale = {
    hooksStarted: true, hooksSaid: ["old hook"], instructionsRead: { root: old }, instructionsTold: { head: 1 },
    briefingSeat: { main: {} }, briefingHead: 1, briefingIds: ["1"], briefingListed: ["2"], briefingTries: 1, briefingIdentity: "old",
    environment: { root: old }, mcpSeen: ["old"], mcpWeight: [{ key: "old" }], agentPlugins: { agent: "old" },
    alwaysRun: [{ folder: old }], from: { space: "there" },
  };
  a.mergeMeta(id, { ...stale, pinned: true });
  a.setBriefing(id, "personal briefing");
  for (const kind of ["turn", "rule", "briefing", "repo", "tool", "load", "goal"]) a.setBlock(id, kind, kind, 1, kind);
  const preview = await move({ project, preview: true });
  assert.ok(preview.reset.includes("loop.rules") && preview.reset.includes("plugins.mcp"));
  assert.doesNotMatch(JSON.stringify(preview), /old-tool|old-hook|old-check|personal briefing/);
  assert.equal(a.getChain(id).meta.hooksStarted, true);
  assert.equal(app.memory.docFor(id).effective.loop.permissions, "auto");
  assert.equal(preview.fromPermissions, "auto");
  await move({ project, version: preview.version });
  const ch = a.getChain(id);
  assert.equal(ch.meta.cwd, dest);
  for (const key of Object.keys(stale)) assert.ok(!Object.hasOwn(ch.meta, key), key);
  assert.equal(ch.briefing, null);
  assert.deepEqual(Object.keys(a.blocksFor(id)).sort(), ["goal", "load", "tool"]);
  assert.equal(ch.meta.pinned, true);
  assert.equal(ch.meta.noLearn, true);
  assert.equal(ch.meta.noIndex, true);
  const eff = app.memory.docFor(id).effective;
  assert.notEqual(eff.loop.permissions, "auto");
  assert.equal(preview.permissions, eff.loop.permissions);
  assert.deepEqual(eff.loop.rules, [rule]);
  assert.equal(eff.loop.verify.afterEdits, "destination-check");
  assert.deepEqual(eff.loop.addedFolders, []);
  assert.deepEqual(eff.plugins.mcp, []);
  assert.deepEqual(eff.hooks, []);
  assert.deepEqual(eff.instructions.files, ["DEST.md"]);
  assert.equal(eff.model.name, "m-1");
  assert.equal(eff.model.effort, "high");
  a.setChainSettings(id, { loop: { permissions: "read-only" }, privacy: { learn: false } });
  const back = await move({ project: chat.project_id, preview: true });
  await move({ project: chat.project_id, version: back.version });
  assert.equal(app.memory.docFor(id).effective.loop.permissions, "read-only");
  assert.equal(a.getChain(id).meta.noLearn, true);
});

// (fails before: yes — a reverse move also carried memories that were already in the destination)
test("undo returns this move's memories once and leaves approvals behind", async (t) => {
  const { app, a, chat, project, old, dest, move } = await moveRoom(t);
  const { id } = chat;
  const claim = (/** @type {string} */ projectId, /** @type {string} */ text) =>
    a.items.add({ projectId, chainId: id, kind: "fact", text }).id;
  const carried = claim(chat.project_id, "The pages are small.");
  const already = claim(project, "Use thin lines.");
  a.mergeMeta(id, { alwaysRun: [{ folder: old }] });
  a.setProjectSettings(project, { privacy: { index: false } });
  a.setChainSettings(id, { loop: { permissions: "auto" }, display: { pinned: true } });
  const preview = await move({ project, preview: true });
  const { undo } = await move({ project, version: preview.version });
  assert.ok(undo);
  assert.equal(a.getChain(id).meta.noIndex, true);
  assert.equal(a.getChain(id).meta.cwd, dest);
  await move({ undo: "not-the-move" }, 409);
  await move({ undo, project: chat.project_id }, 400);
  const check = await move({ undo: true, preview: true });
  assert.equal(check.undo, undo);
  assert.deepEqual(check.originalReset, preview.reset);
  assert.ok(check.originalReset.includes("Always run"));
  assert.deepEqual(check.memories.map((m) => m.id), [carried]);
  assert.equal(check.cwd, old);
  const lock = app.sessionTurns.acquire(chat.key, { window: "harness" });
  try {
    await move({ undo }, 409);
    assert.equal(a.getChain(id).project_id, project);
  } finally {
    app.sessionTurns.release(chat.key, lock.token);
  }
  const back = await move({ undo });
  assert.deepEqual([back.from, back.to, back.cwd, back.items], [project, chat.project_id, old, 1]);
  assert.equal(a.getChain(id).meta.noIndex, undefined);
  assert.equal(a.getChain(id).meta.alwaysRun, undefined);
  assert.notEqual(app.memory.docFor(id).effective.loop.permissions, "auto");
  assert.equal(a.items.get(carried).project_id, chat.project_id);
  assert.equal(a.items.get(already).project_id, project);
  await move({ undo }, 409);
  const next = await move({ project, preview: true });
  const again = await move({ project, version: next.version });
  assert.notEqual(again.undo, undo);
  assert.deepEqual((await move({ undo: again.undo, preview: true })).originalReset, next.reset);
  await move({ undo }, 409);
  assert.equal(a.items.get(carried).project_id, project);
});

test("Undo survives a memory mirror write but refuses a change to the carried memory", async (t) => {
  const { a, chat, project, move } = await moveRoom(t);
  const claim = a.items.add({ projectId: chat.project_id, chainId: chat.id, kind: "fact", text: "Use amber menus." }).id;
  const { version } = await move({ project, preview: true });
  const { undo } = await move({ project, version });
  a.now = () => Date.now() + 1000;
  a.items.setMemoryId(claim, "engine-1");
  assert.equal((await move({ preview: true, undo })).undo, undo);
  a.items.setStatus(claim, "confirmed", { by: "owner" });
  assert.match((await move({ undo }, 409)).error, /memor/i);
  assert.equal(a.items.get(claim).project_id, project);
});

test("learning cannot hide a chat edit or confirm an outdated move preview", async (t) => {
  const { a, chat, project, move } = await moveRoom(t);
  const preview = await move({ project, preview: true });
  a.mergeMeta(chat.id, { lastLearn: { items: 0 } });
  await move({ project, version: preview.version }, 409);
  const { version } = await move({ project, preview: true });
  const { undo } = await move({ project, version });
  a.setTitle(chat.id, "A new title");
  a.mergeMeta(chat.id, { lastLearn: { items: 1 }, learnedAt: Date.now() });
  assert.match((await move({ undo }, 409)).error, /chat/i);
  assert.equal(a.getChain(chat.id).title, "A new title");
});

// (fails before: yes — a move had no record to check what changed after it)
test("undo refuses a changed chat, memory scope, source or destination folder", async (t) => {
  const { a, chat, project, old, dest, move, create } = await moveRoom(t);
  for (const change of ["turn", "memory", "settings", "folder", "old", "link"]) {
    const { id } = create(change);
    const { version } = await move({ project, preview: true }, 200, id);
    const { undo } = await move({ project, version }, 200, id);
    assert.ok(undo);
    if (change === "turn") {
      const turn = a.beginTurn(id, { userMessage: { role: "user", content: "A question" } });
      a.finishTurn(turn.turnId, { finalMessage: { role: "assistant", content: "An answer" } });
      assert.deepEqual(a.projectMoves([id]).get(id), { previousProject: chat.project_id });
    } else if (change === "memory") {
      a.items.add({ projectId: project, chainId: id, kind: "fact", text: "The label is red." });
    } else if (change === "settings") {
      a.setProjectSettings(chat.project_id, { instructions: { files: ["CHANGED.md"] } });
    } else if (change === "link") {
      a.link(chat.id, id, "thread");
    } else {
      const path = change === "old" ? old : dest;
      renameSync(path, path + "-original");
      mkdirSync(path);
    }
    const reply = await move({ undo }, 409, id);
    assert.match(reply.error, /move|chat/i);
    assert.equal(a.getChain(id).project_id, project, change);
    assert.equal(a.getChain(id).meta.cwd, dest, change);
  }
});

// (fails before: yes — no undo record was written with the chat and its claims)
test("a failed write of the undo record rolls back settings, blocks, memories and project", async (t) => {
  const { a, chat, project, move } = await moveRoom(t);
  const { id } = chat;
  a.setChainSettings(id, { loop: { permissions: "auto" } });
  a.setBlock(id, "k", "a suggestion");
  const claim = a.items.add({ projectId: chat.project_id, chainId: id, kind: "fact", text: "Use panels." }).id;
  const before = a.getChain(id);
  const { version } = await move({ project, preview: true });
  const keep = a.keepProjectMove;
  a.keepProjectMove = () => { throw new Error("record unavailable"); };
  try {
    await move({ project, version }, 500);
  } finally {
    a.keepProjectMove = keep;
  }
  assert.deepEqual(a.getChain(id), before);
  assert.equal(a.items.get(claim).project_id, chat.project_id);
  assert.equal(a.blocksFor(id).k.text, "a suggestion");
  const moved = await move({ project, version });
  await move({ undo: moved.undo });
});

// (fails before: yes — resetting a layer lost its refusals and could index a chat the source kept private)
test("moving keeps chat restrictions and respects the new project's refusals too", async (t) => {
  const { a, app, chat, project, move } = await moveRoom(t);
  const { id } = chat;
  const deny = { tool: "bash", pattern: "npm *", verdict: "deny" };
  const ask = { ...deny, pattern: "*", verdict: "ask" };
  a.setProjectSettings(chat.project_id, { privacy: { index: false, learn: false } });
  a.setProjectSettings(project, {
    loop: { rules: [deny] }, privacy: { bashDeny: ["git *"], redact: ["blue"] },
    plugins: { mcp: [{ name: "paint", command: "paint" }] },
  });
  a.setChainSettings(id, {
    loop: { tools: { bash: false, read: true }, rules: [{ ...deny, verdict: "allow" }, ask] },
    privacy: { bashDeny: ["tar *"], redact: ["orange"] },
    skills: { on: [{ name: "a", enabled: false }] },
    plugins: { mcp: [{ name: "paint", enabled: false }] },
  });
  const { version } = await move({ project, preview: true });
  const { undo } = await move({ project, version });
  const doc = app.memory.docFor(id).effective;
  assert.equal(doc.loop.tools?.bash, false);
  assert.deepEqual(doc.loop.rules, [deny, ask]);
  assert.deepEqual(new Set(doc.privacy.bashDeny), new Set(["tar *", "git *"]));
  assert.deepEqual(new Set(doc.privacy.redact), new Set(["blue", "orange"]));
  assert.deepEqual(doc.plugins.mcp, []);
  assert.deepEqual(a.chainSettings(id).skills.on, [{ name: "a", enabled: false }]);
  assert.equal(doc.privacy.index, false);
  assert.equal(doc.privacy.learn, false);
  assert.equal(a.getChain(id).meta.noIndex, true);
  await move({ undo });
  const back = app.memory.docFor(id).effective;
  assert.deepEqual(back.loop.rules, [ask]);
  assert.deepEqual(back.privacy.redact, ["orange"]);
  assert.deepEqual(back.privacy.bashDeny, ["tar *"]);
  assert.equal(back.privacy.index, false);
});

// (fails before: yes — a changed default and a move undone could each make an old confirmation valid again)
test("a move preview expires on a change of defaults and after a round trip", async (t) => {
  const { app, a, chat, project, move } = await moveRoom(t);
  const preview = { project, preview: true };
  const before = await move(preview);
  const cfg = app.config;
  cfg.sessions.defaults = { ...cfg.sessions.defaults, loop: { permissions: "auto" } };
  assert.match((await move({ project, version: before.version }, 409)).error, /preview/i);
  const { version } = await move(preview);
  const moved = await move({ project, version });
  const defaults = cfg.sessions.defaults;
  cfg.sessions.defaults = { ...defaults, loop: { tools: { write: false } } };
  await move({ undo: moved.undo }, 409);
  assert.equal(a.getChain(chat.id).project_id, project);
  cfg.sessions.defaults = defaults;
  await move({ undo: moved.undo });
  await move({ project, version }, 409);
  assert.equal(a.getChain(chat.id).project_id, chat.project_id);
});

// (fails before: yes — only the forward move checked the folder again at the end of the transaction)
test("undo rolls back if the destination folder changes at the write", async (t) => {
  const { a, chat, project, move, old } = await moveRoom(t);
  const { version } = await move({ project, preview: true });
  const { undo } = await move({ project, version });
  const write = a.moveChain.bind(a);
  a.moveChain = (...args) => {
    const result = write(...args);
    renameSync(old, old + "-gone");
    mkdirSync(old);
    return result;
  };
  try {
    await move({ undo }, 409);
  } finally {
    a.moveChain = write;
  }
  assert.equal(a.getChain(chat.id).project_id, project);
  assert.equal(a.projectMove(chat.id).receipt, undo);
});

// (fails before: yes — undo compared the registered project's path with the chat's own spelling)
test("undo restores the chat's working folder exactly when the registered project spells it differently", async (t) => {
  const { a, chat, old, project, move } = await moveRoom(t);
  const cwd = old + "/";
  a.mergeMeta(chat.id, { cwd });
  assert.notEqual(a.getProject(chat.project_id).cwd, cwd);
  const preview = await move({ project, preview: true });
  assert.equal(preview.fromCwd, cwd);
  const { undo } = await move({ project, version: preview.version });
  const back = await move({ undo, preview: true });
  assert.equal(back.cwd, cwd);
  await move({ undo });
  assert.equal(a.getChain(chat.id).meta.cwd, cwd);
  assert.equal(a.getProject(chat.project_id).cwd, old);
});

// (fails before: even the page's own “Chat moved” notice made Undo expire)
test("move and undo keep page notices without accepting other chat changes", async (t) => {
  const { shim, chat, a, project, move } = await moveRoom(t);
  const say = async (/** @type {string} */ text) => {
    const r = await shim.post(`/api/sessions/${chat.id}/page`, { lines: [{ kind: "note", text }] });
    assert.deepEqual(await r.json(), { kept: 1 });
  };
  const { version } = await move({ project, preview: true });
  await say("Preview ready.");
  const { undo } = await move({ project, version });
  await say("Chat moved to finish.");
  assert.equal((await move({ undo, preview: true })).to, chat.project_id);
  await say("Ready.");
  await move({ undo });
  assert.equal(a.getChain(chat.id).meta.pageSaid.length, 3);
  const again = await move({ project, preview: true });
  const moved = await move({ project, version: again.version });
  a.mergeMeta(chat.id, { alwaysRun: [{ folder: moved.cwd }] });
  await move({ undo: moved.undo }, 409);
});

// (fails before: opening a moved chat marked it read, then Undo treated that as new work)
test("opening an unread chat after a move keeps Undo and the latest read mark", async (t) => {
  const { shim, a, chat, project, move } = await moveRoom(t);
  const patch = async (/** @type {any} */ patch) => {
    const r = await shim.api(`/api/sessions/${chat.id}/settings`, { method: "PATCH", body: { patch } });
    assert.equal(r.status, 200, await r.text());
  };
  await patch({ display: { unread: true, pinned: true } });
  assert.equal(a.getChain(chat.id).meta.unread, true);
  const { version } = await move({ project, preview: true });
  const { undo } = await move({ project, version });
  await patch({ display: { unread: false } });
  assert.equal(a.getChain(chat.id).meta.unread, undefined);
  assert.equal(a.getChain(chat.id).settings.display.unread, false);
  await move({ undo });
  assert.deepEqual(a.getChain(chat.id).settings.display, { unread: false, pinned: true });
  const again = await move({ project, preview: true });
  const moved = await move({ project, version: again.version });
  assert.equal(a.getChain(chat.id).meta.unread, undefined);
  await patch({ model: { effort: "high" } });
  assert.equal(a.getChain(chat.id).settings.model.effort, "high");
  await move({ undo: moved.undo }, 409);
});

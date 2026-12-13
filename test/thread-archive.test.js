// @ts-check
// A thread archived, brought back or detached (app/thread-archive.js; the owner's design of 11-30, "Left bar, limits
// and threads", screen 8, and the owner's answers of 12-02), over a running Filament and a real repository: archiving a
// chat asks what goes with it — Archive all takes every thread under it, threads of threads too; Only this chat leaves
// them —; an archived thread's own worktree is put away and its branch kept, unless it holds uncommitted work, which the
// dialog says beforehand; brought back, by Unarchive or a message of the person's, its folder is made again on its
// branch, and a lead brings back with it the threads its Archive all archived with it; Detach makes a thread a chat of
// its own, its link, its byline and its lead's count gone, its folder kept.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { madeFrom, ownWorktree } from "../src/adapters/git/places.js";
import { archiveAsk, threadsBackWords } from "../src/ui/harness/lib/thread-archive.js";
import { threadOfWords, threadParent, threadsLinked, threadsNested } from "../src/ui/harness/lib/labels.js";
import { threadsUnder } from "../src/ui/harness/lib/threads-pane.js";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { gitFaultsHere } from "./helpers/git-fault.js";
import { removeDirs, scaledMs, until } from "./helpers/wait.js";

// A git call of the running Filament's held where it ends. Git starts on the spawn pool's threads, which this file arms
// before any starts (`gitFaultsHere`).
const faults = gitFaultsHere();

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV, windowsHide: true }).trim();

describe("a thread archived, brought back or detached", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-thread-archive-"));
  const repo = join(root, "repo");
  const S = (/** @type {string} */ id) => `/api/sessions/${encodeURIComponent(id)}`;
  /** @param {string} path @param {any} [body] @param {string} [method] */
  const call = async (path, body, method = body === undefined ? "GET" : "POST") => {
    const r = await shim.api(path, { method, ...(body === undefined ? {} : { body }) });
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: r.status, json, text };
  };
  /** @returns {any} */
  const sessions = () => /** @type {any} */ (shim.app).sessions;
  /** @returns {any} */
  const archive = () => /** @type {any} */ (shim.app).memory.archive;
  /** A chat of its own in the repository's folder. @param {string} title */
  const chat = (title) => sessions().create({ cwd: repo, model: "agent/brain-model", title, preset: "plain" });
  /**
   * A thread of `lead` in a worktree of its own on `branch`, kept on its chat as app/threads.js keeps it as it starts.
   * @param {{ id: string }} lead @param {string} title @param {string} branch
   */
  const threadOn = async (lead, title, branch) => {
    const made = await ownWorktree(repo, branch);
    assert.ok(made.ok, JSON.stringify(made));
    if (!made.ok || !("folder" in made)) throw new Error("no worktree");
    const t = sessions().create({ cwd: made.cwd, model: "agent/brain-model", title, preset: "plain", thread: lead.id });
    archive().mergeMeta(t.id, { threadTree: { main: made.main, folder: made.folder, branch: made.branch, place: made.place } });
    return { id: String(t.id), folder: made.folder, branch: made.branch };
  };
  /** A thread of `lead` in the lead's own folder: none of Filament's to put away. @param {{ id: string }} lead @param {string} title */
  const threadSharing = (lead, title) => ({ id: String(sessions().create({ cwd: repo, model: "agent/brain-model", title, preset: "plain", thread: lead.id }).id) });
  /** @param {string} id */
  const archivedOf = (id) => !!archive().metaOf(id, ["archived"])?.archived;
  /** The branches of the repository named so. @param {string} name */
  const branched = (name) => git(repo, ["branch", "--list", "--format=%(refname:short)", name]);
  /** The sessions list as the left bar reads it, archived ones too. */
  const rows = async () => /** @type {any[]} */ ((await call("/api/memory/sessions?limit=200&archived=all")).json.sessions);

  before(async () => {
    git(root, ["init", "-q", "-b", "main", repo]);
    writeFileSync(join(repo, "a.txt"), "one\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "init"]);
    up = await fakeUpstream(async () => anthropicReply("ON IT", { model: "brain-model" }));
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  // (fails before: yes — archiving a chat took it alone, with nothing to ask what went with it and no route to say it)
  test("Archive all archives the chat and every thread under it, threads of threads too; Only this chat leaves them; the dialog's words read the plan", async () => {
    const lead = chat("Ship remote access v2");
    const shared = threadSharing(lead, "Docs: remote access guide");
    const gate = await threadOn(lead, "Owner gate on every path", "thread/owner-gate");
    writeFileSync(join(gate.folder, "gate.js"), "export {};\n");
    git(gate.folder, ["add", "."]);
    git(gate.folder, ["commit", "-q", "-m", "gate"]);
    git(gate.folder, ["commit", "-q", "--allow-empty", "-m", "gate tests"]);
    const pairing = await threadOn(lead, "Pairing sheet UI", "thread/pairing-ui");
    const icons = await threadOn({ id: pairing.id }, "Pairing: icon set", "thread/pairing-icons");

    const plan = await call(`${S(lead.id)}/archive`);
    assert.equal(plan.status, 200, plan.text);
    assert.deepEqual(new Set(plan.json.threads.map((/** @type {any} */ t) => t.id)), new Set([shared.id, gate.id, pairing.id, icons.id]), "threads of threads too");
    const row = (/** @type {string} */ id) => plan.json.threads.find((/** @type {any} */ t) => t.id === id);
    assert.deepEqual([row(gate.id).branch, row(gate.id).base, row(gate.id).ahead], ["thread/owner-gate", "main", 2], "how far its branch is ahead of its base, as the header reads it");
    assert.equal(row(shared.id).branch, null, "a thread in its lead's folder has no branch of its own");
    assert.equal(row(shared.id).folder, null, "nor a folder of Filament's to put away");
    const ask = archiveAsk("Ship remote access v2", plan.json);
    assert.deepEqual(ask && [ask.title, ask.text, ask.only, ask.all], [
      "Archive Ship remote access v2?",
      "Its 4 threads are archived with it. Their branches are kept; thread/owner-gate has 2 commits not on main.",
      "Only this chat",
      "Archive all 5",
    ]);

    // Only this chat, on another lead: its thread stays as it is.
    const alone = chat("Release checklist");
    const kept = await threadOn(alone, "Changelog", "thread/changelog");
    const one = await call(`${S(alone.id)}/archive`, { threads: false });
    assert.equal(one.status, 200, one.text);
    assert.deepEqual(one.json.archived, [alone.id]);
    assert.deepEqual([archivedOf(alone.id), archivedOf(kept.id), existsSync(kept.folder)], [true, false, true]);

    const all = await call(`${S(lead.id)}/archive`, { threads: true });
    assert.equal(all.status, 200, all.text);
    assert.deepEqual(new Set(all.json.archived), new Set([lead.id, shared.id, gate.id, pairing.id, icons.id]));
    for (const id of [lead.id, shared.id, gate.id, pairing.id, icons.id]) assert.equal(archivedOf(id), true, id);
    const listed = await rows();
    assert.ok(listed.every((s) => s.id !== lead.id || s.archived), "the list says it");
  });

  // (fails before: yes — an archived thread's worktree stayed on disk for good, and nothing read what it held)
  test("an archived thread's worktree is put away and its branch kept; one with uncommitted or untracked files is kept, said in the dialog first and in the answer", async () => {
    const lead = chat("Settings search");
    const clean = await threadOn(lead, "Search index", "thread/search-index");
    git(clean.folder, ["commit", "-q", "--allow-empty", "-m", "index"]);
    const head = git(clean.folder, ["rev-parse", "HEAD"]);
    const dirty = await threadOn(lead, "Search box", "thread/search-box");
    writeFileSync(join(dirty.folder, "box.js"), "untracked work\n");

    const plan = (await call(`${S(lead.id)}/archive`)).json;
    const fate = (/** @type {string} */ id) => plan.threads.find((/** @type {any} */ t) => t.id === id).folder;
    assert.deepEqual(fate(clean.id), { away: true });
    assert.deepEqual([fate(dirty.id).away, fate(dirty.id).uncommitted], [false, true]);
    assert.deepEqual(archiveAsk("Settings search", plan)?.kept, ["thread/search-box has uncommitted changes: its folder is kept"]);

    const done = (await call(`${S(lead.id)}/archive`, { threads: true })).json;
    const said = (/** @type {string} */ id) => done.folders.find((/** @type {any} */ f) => f.id === id);
    assert.deepEqual(said(clean.id), { id: clean.id, branch: "thread/search-index", away: true });
    assert.deepEqual([said(dirty.id).away, said(dirty.id).uncommitted], [false, true]);
    assert.equal(existsSync(clean.folder), false, "its folder put away");
    assert.equal(branched("thread/search-index"), "thread/search-index", "its branch kept");
    assert.equal(git(repo, ["rev-parse", "thread/search-index"]), head, "with its commits");
    assert.ok(!git(repo, ["worktree", "list", "--porcelain"]).includes("search-index"), "git's record of it gone too");
    assert.equal(existsSync(join(dirty.folder, "box.js")), true, "the untracked work stays where it was");
  });

  // (fails before: yes — nothing made an archived thread's folder again)
  test("brought back, by Unarchive or by the person's message, its folder is made again on its branch before it is used", async () => {
    const lead = chat("Fix SSE reconnect");
    const t = await threadOn(lead, "Stream tests", "thread/stream-tests");
    git(t.folder, ["commit", "-q", "--allow-empty", "-m", "tests"]);
    const head = git(t.folder, ["rev-parse", "HEAD"]);
    assert.equal(madeFrom(t.folder), "main");

    assert.equal((await call(`${S(t.id)}/archive`, { threads: false })).status, 200);
    assert.equal(existsSync(t.folder), false);
    const back = await call(`${S(t.id)}/settings`, { patch: { display: { archived: false } } }, "PATCH");
    assert.equal(back.status, 200, back.text);
    assert.equal(existsSync(t.folder), true, "made again by the time Unarchive answers");
    assert.deepEqual([git(t.folder, ["rev-parse", "--abbrev-ref", "HEAD"]), git(t.folder, ["rev-parse", "HEAD"])], ["thread/stream-tests", head]);
    assert.equal(madeFrom(t.folder), "main", "the branch it was made from kept with it");

    // Archived through the settings patch (as Settings' auto-archive writes it), then written in: the turn finds its folder.
    assert.equal((await call(`${S(t.id)}/settings`, { patch: { display: { archived: true } } }, "PATCH")).status, 200);
    assert.equal(existsSync(t.folder), false, "put away by the time Archive answers");
    const sent = await call(`${S(t.id)}/turns`, { content: "Carry on.", stream: false });
    assert.equal(sent.status, 200, sent.text);
    assert.equal(archivedOf(t.id), false, "the person's message brought it back");
    assert.equal(existsSync(t.folder), true, "and its folder with it, before its turn ran");
    assert.equal(git(t.folder, ["rev-parse", "HEAD"]), head);
  });

  // (fails before: yes — a lead brought back came back alone: the threads Archive all archived with it stayed archived,
  // their folders away, and nothing said which came back)
  test("a lead brought back brings back the threads its Archive all archived with it, their folders made again; one archived on its own stays", async () => {
    const lead = chat("Offline mode");
    const sync = await threadOn(lead, "Offline sync", "thread/offline-sync");
    const queue = await threadOn({ id: sync.id }, "Sync queue", "thread/sync-queue");
    const alone = await threadOn(lead, "Offline banner", "thread/offline-banner");
    const withOf = (/** @type {string} */ id) => archive().metaOf(id, ["archivedWith"])?.archivedWith ?? null;
    const unarchive = (/** @type {string} */ id) => call(`${S(id)}/settings`, { patch: { display: { archived: false } } }, "PATCH");

    // One archived on its own first: Archive all leaves it as it is.
    assert.equal((await call(`${S(alone.id)}/archive`, { threads: false })).status, 200);
    const all = await call(`${S(lead.id)}/archive`, { threads: true });
    assert.equal(all.status, 200, all.text);
    assert.deepEqual(new Set(all.json.archived), new Set([lead.id, sync.id, queue.id]));
    assert.deepEqual([withOf(lead.id), withOf(sync.id), withOf(queue.id), withOf(alone.id)], [null, lead.id, lead.id, null], "Archive all marks the threads it took, threads of threads too");
    assert.deepEqual([existsSync(sync.folder), existsSync(queue.folder), existsSync(alone.folder)], [false, false, false]);

    // Unarchive, as the left bar and Settings › Archived write it.
    const back = await unarchive(lead.id);
    assert.equal(back.status, 200, back.text);
    assert.deepEqual(new Set(back.json.threadsBack), new Set([sync.id, queue.id]), "the answer names the threads that came back");
    assert.equal(threadsBackWords("Offline mode", back.json.threadsBack.length), "Offline mode and its 2 threads are back");
    assert.deepEqual([archivedOf(lead.id), archivedOf(sync.id), archivedOf(queue.id)], [false, false, false]);
    assert.deepEqual([existsSync(sync.folder), existsSync(queue.folder)], [true, true], "their folders made again by the time it answers");
    assert.deepEqual([git(sync.folder, ["rev-parse", "--abbrev-ref", "HEAD"]), git(queue.folder, ["rev-parse", "--abbrev-ref", "HEAD"])], ["thread/offline-sync", "thread/sync-queue"]);
    assert.deepEqual([withOf(sync.id), withOf(queue.id)], [null, null], "each its own again");
    assert.deepEqual([archivedOf(alone.id), existsSync(alone.folder)], [true, false], "the one archived on its own stays archived, its folder away");

    // Archived with the lead again; one of them brought back and archived again on its own: the lead's coming back —
    // by the person's message this time — brings the other alone.
    assert.equal((await call(`${S(lead.id)}/archive`, { threads: true })).status, 200);
    assert.deepEqual([withOf(sync.id), withOf(queue.id)], [lead.id, lead.id]);
    assert.equal((await unarchive(queue.id)).json.threadsBack, undefined);
    assert.equal(withOf(queue.id), null, "brought back on its own, it is its own");
    assert.equal((await call(`${S(queue.id)}/archive`, { threads: false })).status, 200);
    assert.equal(withOf(queue.id), null, "and archived again on its own");
    const sent = await call(`${S(lead.id)}/turns`, { content: "Pick this up again.", stream: false });
    assert.equal(sent.status, 200, sent.text);
    // (fails before: yes, under the covering run's load — the server brings a lead's threads back beside its turn, never
    // holding the turn for them (thread-archive.js `unarchived`), and this read them as soon as the turn answered)
    await until(() => !archivedOf(sync.id) && existsSync(sync.folder), "the thread archived with the lead to come back with it");
    assert.deepEqual([archivedOf(lead.id), archivedOf(sync.id), existsSync(sync.folder)], [false, false, true], "the thread archived with it came back with it");
    assert.deepEqual([archivedOf(queue.id), existsSync(queue.folder)], [true, false], "not the one archived again on its own");
    assert.equal(archivedOf(alone.id), true);
  });

  // (fails before: yes — the folders of one repository's threads were put away and made again side by side, each its own
  // step: with the first's git held, the other's folder went meanwhile (0, not 1) and was made meanwhile (2, not 1);
  // unheld, a `git worktree add` read the record the other was writing half written and stopped — "fatal: failed to read
  // .git/worktrees/repo-thread-offline-sync/commondir", the test above in the covering run of 12-02 —, and the thread of
  // a thread had no folder when Unarchive answered)
  test("a lead's threads archived and brought back with it have their folders put away and made again one at a time in their repository", async () => {
    const lead = chat("Sync engine");
    const outer = await threadOn(lead, "Sync transport", "thread/sync-transport");
    const inner = await threadOn({ id: outer.id }, "Sync retries", "thread/sync-retries");
    const there = () => [outer.folder, inner.folder].filter((f) => existsSync(f)).length;
    /**
     * `go`'s call, the git call `held` names held where it ends: how many of the two folders are there a stretch after
     * that git has ended, and the call's answer once its end is told.
     * @param {{ reached: Promise<void>, go: () => void }} held @param {() => Promise<any>} go
     */
    const heldWhile = async (held, go) => {
      const answer = go();
      let during = -1;
      try {
        await held.reached;
        await new Promise((r) => setTimeout(r, scaledMs(300)));
        during = there();
      } finally {
        held.go();
      }
      return { during, answer: await answer };
    };

    const all = await heldWhile(faults.arm({ match: { has: ["worktree", "remove"] }, hold: true }), () => call(`${S(lead.id)}/archive`, { threads: true }));
    assert.equal(all.during, 1, "the other's folder stays while the first's removal is under way");
    assert.equal(all.answer.status, 200, all.answer.text);
    assert.equal(there(), 0, "both put away by the time Archive all answers");

    const back = await heldWhile(faults.arm({ match: { has: ["worktree", "add"] }, hold: true }), () => call(`${S(lead.id)}/settings`, { patch: { display: { archived: false } } }, "PATCH"));
    assert.equal(back.during, 1, "the other's folder is made once the first's is");
    assert.equal(back.answer.status, 200, back.answer.text);
    assert.deepEqual(new Set(back.answer.json.threadsBack), new Set([outer.id, inner.id]));
    assert.equal(there(), 2, "both made again by the time Unarchive answers");
    assert.deepEqual([git(outer.folder, ["rev-parse", "--abbrev-ref", "HEAD"]), git(inner.folder, ["rev-parse", "--abbrev-ref", "HEAD"])], ["thread/sync-transport", "thread/sync-retries"]);
  });

  // (fails before: yes — the answer named the thread among those back and said nothing of its folder: `foldersNotMade`
  // undefined, and the page said "Pairing and its thread are back")
  test("a lead brought back with a thread whose folder git does not make again: the thread is back, and the answer says its folder was not made, where and why; its next message makes it", async () => {
    const lead = chat("Pairing");
    const t = await threadOn(lead, "Pairing: QR codes", "thread/pairing-qr");
    const archived = await call(`${S(lead.id)}/archive`, { threads: true });
    assert.equal(archived.status, 200, archived.text);
    assert.equal(existsSync(t.folder), false, "put away");
    // Its branch gone meanwhile: git does not make its folder again on it.
    const at = git(repo, ["rev-parse", "thread/pairing-qr"]);
    git(repo, ["branch", "-D", "thread/pairing-qr"]);
    const back = await call(`${S(lead.id)}/settings`, { patch: { display: { archived: false } } }, "PATCH");
    assert.equal(back.status, 200, back.text);
    assert.deepEqual(back.json.threadsBack, [t.id], "it is back all the same");
    const [f] = back.json.foldersNotMade || [];
    assert.deepEqual([back.json.foldersNotMade?.length, f?.id, f?.folder, f?.branch], [1, t.id, t.folder, "thread/pairing-qr"], JSON.stringify(back.json));
    assert.match(f.error, /thread\/pairing-qr/, "git's words");
    assert.equal(archivedOf(t.id), false);
    assert.equal(existsSync(t.folder), false);
    assert.equal(
      threadsBackWords("Pairing", back.json.threadsBack.length, back.json.foldersNotMade),
      `Pairing and its thread are back, but git did not make a folder again — ${basename(t.folder)} on thread/pairing-qr (${f.error}): a message there tries again`,
    );
    // Its branch there again, the thread's next message makes its folder first.
    git(repo, ["branch", "thread/pairing-qr", at]);
    const sent = await call(`${S(t.id)}/turns`, { content: "Go on.", stream: false });
    assert.equal(sent.status, 200, sent.text);
    assert.equal(git(t.folder, ["rev-parse", "--abbrev-ref", "HEAD"]), "thread/pairing-qr");
  });

  // (fails before: no for the reloads — sessions/service.js `threadsNamed` reads the `archived` mark that th-archive's
  // route writes, alone or with Archive all, so this pins that the two agree; yes for the feed — its `settings` word said
  // the chat and its hash alone, so a page held a thread archived or brought back elsewhere as it last read its lead)
  test("a thread archived alone, or with its lead, stays off the lead's Threads pane after a reload and shows again once brought back; the feed says each move as it goes", async () => {
    const lead = chat("Billing export");
    const solo = await threadOn(lead, "CSV writer", "thread/csv-writer");
    const docs = await threadOn(lead, "Export docs", "thread/export-docs");
    const shots = await threadOn({ id: docs.id }, "Docs screenshots", "thread/docs-shots");
    /** @type {any[]} */
    const heard = [];
    const off = /** @type {any} */ (shim.app).events.subscribe("settings", (/** @type {any} */ p) => void heard.push(p));
    /**
     * The lead's Threads pane after a reload: its transcript's threads, and the left bar's list — archived ones not in
     * it —, as the page's `chatNow` reads them.
     */
    const pane = async () => {
      const read = (await call(`${S(lead.id)}/transcript?work=0&limit=1`)).json.threads;
      const listed = /** @type {any[]} */ ((await call("/api/memory/sessions?limit=200")).json.sessions);
      const now = (/** @type {string} */ id) => /** @type {any} */ ({ archived: false, state: "done", at: 0, threads: listed.filter((s) => s.threadOf === id).map((s) => String(s.id)) });
      return threadsUnder(lead.id, read, now).map((t) => t.id).sort();
    };
    /** What the feed said of a chat's place in the archive, in order. @param {string} id */
    const moves = (id) => heard.filter((p) => p.chainId === id && (p.archived || p.unarchived)).map((p) => (p.archived ? "archived" : "unarchived"));
    const unarchive = (/** @type {string} */ id) => call(`${S(id)}/settings`, { patch: { display: { archived: false } } }, "PATCH");
    try {
      const all3 = [solo.id, docs.id, shots.id].sort();
      assert.deepEqual(await pane(), all3);

      // Alone, as the pane's Archive asks it: off the pane after a reload; brought back, on it again.
      assert.equal((await call(`${S(solo.id)}/archive`, { threads: false })).status, 200);
      assert.deepEqual(await pane(), [docs.id, shots.id].sort(), "archived alone: off the pane");
      assert.equal((await unarchive(solo.id)).status, 200);
      assert.deepEqual(await pane(), all3, "brought back: on it again");
      assert.deepEqual(moves(solo.id), ["archived", "unarchived"], "the feed said both as they went");

      // With its lead (Archive all), the lead opened from the archive: its threads off its pane, threads of threads too;
      // the lead brought back brings them back, on its pane again.
      assert.equal((await call(`${S(lead.id)}/archive`, { threads: true })).status, 200);
      assert.deepEqual(await pane(), [], "archived with its lead: off the pane");
      const back = await unarchive(lead.id);
      assert.deepEqual(new Set(back.json.threadsBack), new Set(all3));
      assert.deepEqual(await pane(), all3, "brought back with its lead: on it again");
      for (const id of [lead.id, docs.id, shots.id]) assert.deepEqual(moves(id), ["archived", "unarchived"], id);
      assert.ok(heard.every((p) => p.type === "settings" && typeof p.chainId === "string" && "hash" in p), "the word's own shape stands");
      assert.ok(!heard.some((p) => p.archived && p.unarchived));
    } finally {
      off();
    }
  });

  // (fails before: yes — the sessions list said only a thread's starter, so one whose starter was archived alone stood at
  // the left bar's top as "Thread of another chat", and left its lead's Threads pane with its starter)
  test("Only this chat on a thread with threads of its own: they stay, the list hanging them under the nearest chat above not archived and naming their starter; the lead's pane lists them", async () => {
    const lead = chat("Audit log");
    const mid = await threadOn(lead, "Audit storage", "thread/audit-storage");
    const kid = await threadOn({ id: mid.id }, "Audit retention", "thread/audit-retention");
    const grand = threadSharing({ id: kid.id }, "Retention docs");
    const ask = archiveAsk("Audit storage", (await call(`${S(mid.id)}/archive`)).json);
    assert.deepEqual(ask && [ask.only, ask.all], ["Only this chat", "Archive all 3"], "asked, as its threads are not archived");
    assert.equal((await call(`${S(mid.id)}/archive`, { threads: false })).status, 200);
    assert.deepEqual([archivedOf(mid.id), archivedOf(kid.id), archivedOf(grand.id)], [true, false, false]);

    const listed = /** @type {any[]} */ ((await call("/api/memory/sessions?limit=200")).json.sessions);
    const row = (/** @type {string} */ id) => listed.find((s) => s.id === id);
    assert.equal(row(mid.id), undefined, "archived: off the list");
    assert.deepEqual([row(kid.id).threadOf, row(kid.id).threadUnder, row(kid.id).threadOfName], [mid.id, lead.id, "Audit storage"]);
    assert.deepEqual([row(grand.id).threadOf, "threadUnder" in row(grand.id), "threadOfName" in row(grand.id)], [kid.id, false, false], "its starter listed: nothing more said");
    const { top, under } = threadsNested(listed);
    assert.ok(!top.some((s) => s.id === kid.id), "not on its own at the top");
    assert.deepEqual((under.get(lead.id) || []).map((s) => s.id), [kid.id], "under the lead");
    assert.deepEqual((under.get(kid.id) || []).map((s) => s.id), [grand.id], "its own under it");
    assert.equal(threadOfWords(row(kid.id), listed), "Thread of Audit storage", "its byline names its archived starter");

    // The lead's pane after a reload, the list's links as the page's `chatNow` reads them.
    const read = (await call(`${S(lead.id)}/transcript?work=0&limit=1`)).json.threads;
    const holds = (/** @type {string} */ id) => !!row(id);
    const now = (/** @type {string} */ id) => /** @type {any} */ ({ archived: false, state: "done", at: 0, threadOf: row(id)?.threadOf, threads: listed.filter((s) => threadParent(s, holds) === id).map((s) => String(s.id)) });
    assert.deepEqual(threadsUnder(lead.id, read, now).map((t) => [t.id, t.step, t.parent, t.under]), [[kid.id, 1, mid.id, lead.id], [grand.id, 2, kid.id, kid.id]]);

    // Brought back: its own stand under it again, nothing more said of them.
    assert.equal((await call(`${S(mid.id)}/settings`, { patch: { display: { archived: false } } }, "PATCH")).status, 200);
    const again = /** @type {any[]} */ ((await call("/api/memory/sessions?limit=200")).json.sessions);
    const kidAgain = again.find((s) => s.id === kid.id);
    assert.deepEqual([kidAgain.threadOf, "threadUnder" in kidAgain], [mid.id, false]);
    assert.deepEqual((threadsNested(again).under.get(mid.id) || []).map((s) => s.id), [kid.id]);
  });

  // (fails before: yes — a thread stayed its lead's for good; only deleting either took the link away)
  test("Detach makes a thread a chat of its own: its link, its byline and its lead's count go, letters stop, its folder stays", async () => {
    const lead = chat("Pairing");
    const t = await threadOn(lead, "Pairing tests", "thread/pairing-tests");
    const other = await threadOn(lead, "Pairing docs", "thread/pairing-docs");
    const readT = (await call(`${S(t.id)}/transcript`)).json.threads;
    const before = await rows();
    assert.equal(threadsNested(before).under.get(lead.id)?.length, 2);
    assert.equal(threadsLinked(t.id, readT, before).from?.id, lead.id);

    /** @type {string[][]} */
    const moved = [];
    const off = /** @type {any} */ (shim.app).events.subscribe("turns", (/** @type {any} */ p) => void (p?.type === "sessions-moved" && Array.isArray(p.chainIds) && moved.push(p.chainIds.map(String))));
    const done = await call(`${S(t.id)}/detach`, {});
    off();
    assert.equal(done.status, 200, done.text);
    assert.deepEqual(done.json, { id: t.id, lead: lead.id });
    assert.deepEqual(archive().threadsOf(t.id), { from: null, started: [] });
    assert.deepEqual(archive().threadsOf(lead.id).started, [other.id]);
    const after = await rows();
    const row = after.find((s) => s.id === t.id);
    assert.equal(row.threadOf, undefined);
    assert.equal(threadOfWords(row, after), "", "no “Thread of …” under its name");
    assert.deepEqual(threadsNested(after).under.get(lead.id)?.map((s) => s.id), [other.id], "its lead's count drops");
    // The header's chip, its chat's links read again as the page does on the move the server says of both: no lead,
    // and its lead's threads without it.
    assert.deepEqual(moved.filter((m) => m.includes(t.id)), [[t.id, lead.id]], "the move names the thread and its lead");
    const linksOf = async (/** @type {string} */ id) => (await call(`${S(id)}/transcript?work=0&limit=1`)).json.threads;
    assert.equal(threadsLinked(t.id, await linksOf(t.id), after).from, null);
    assert.deepEqual(threadsLinked(lead.id, await linksOf(lead.id), after).started.map((x) => x.id), [other.id]);
    // As read before, the chip would hold both still: the read is what moves it.
    assert.equal(threadsLinked(t.id, readT, after).from?.id, lead.id);
    const page = readFileSync(new URL("../src/ui/harness/app.js", import.meta.url), "utf8");
    assert.match(page, /if \(msg\?\.type !== "sessions-moved" \|\| !Array\.isArray\(msg\.chainIds\)\) return;/);
    assert.match(page, /transcript\?work=0&limit=1`\)\s*\.then\(\(\/\*\* @type \{any\} \*\/ head\) => \{\s*if \(read !== chat\.projectRead\) return;\s*projectMoved\(chat, head\?\.projectId, head\?\.cwd\);\s*chat\.threads = head\?\.threads \|\| null;\s*if \(chatOf\(state\.currentId\) === chat\) \{\s*paintThreads\(chat\);/);
    const letter = /** @type {any} */ (shim.app).letters.send(lead.id, { to: t.id, subject: "A note", text: "Still there?" });
    assert.equal(letter.ok, false, "letters between them stop");
    assert.equal(existsSync(t.folder), true, "its folder stays: it works there still");
    assert.equal(archivedOf(t.id), false);

    const again = await call(`${S(t.id)}/detach`, {});
    assert.deepEqual([again.status, again.json?.error], [409, "this chat is no thread: it has no lead to detach from"]);
  });
});

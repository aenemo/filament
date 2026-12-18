// @ts-check
// Phase 0 of the owner's 11-09 plan for big repos: builders launched together share one snapshot of the folder, where
// each took its own — n scans of a folder of 100,000 files for one state of it. A batch is the launches asked in one
// pass (a task graph's side run), or the agent calls the loop runs side by side in a round (its run and
// round). Its asker opens it and ends it: each launch counted in it shares its snapshot, whenever it comes, and it goes
// once each has its copy — or at once, as its turn ends. A launch of a batch not open — one its turn let go before it
// came — takes a snapshot of its own. Each keeps its own base ref. No test here waits on how fast git runs.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endBatch, joinBatch, liveBatches, openBatch, openTaskWorktree, releaseTaskWorktree } from "../src/adapters/git/worktree.js";
import { createSubagentRegistry } from "../src/app/agent/subagents.js";
import { until } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** @type {string[]} */
const made = [];
after(() => {
  for (const d of made)
    try {
      removeTreeSync(d);
    } catch {}
});
/** @param {string} cwd @param {string[]} args */
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
/** A repository with a commit, and an edit in the folder not committed: a snapshot of it is a commit of its own. */
const repo = () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-batch-"));
  made.push(dir);
  git(dir, "init", "-q");
  git(dir, "config", "core.autocrlf", "false");
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  writeFileSync(join(dir, "a.txt"), "edited, not committed\n");
  return dir;
};
/** @param {string} p */
const read = (p) => readFileSync(p, "utf8");
/** A sub-agent's base ref. @param {string} dir @param {string} id */
const baseOf = (dir, id) => git(dir, "rev-parse", "--verify", "-q", `refs/filament/subagents/${id}/base`);
/** Whether a sub-agent's base ref is there yet. @param {string} dir @param {string} id */
const hasBase = (dir, id) => {
  try {
    return !!baseOf(dir, id);
  } catch {
    return false;
  }
};
const WORK = { timeoutMs: 60_000 };
/**
 * Launches of an open batch, as the registry makes them: each counted in it as it is asked, the batch ended once all
 * are, each leaving it once it has its copy or none (worktree.js `openBatch`).
 * @template T @param {string} batch @param {(() => Promise<T>)[]} opens
 */
const ofBatch = (batch, opens) => {
  openBatch(batch);
  const asked = opens.map((open) => {
    const leave = joinBatch(batch);
    return open().finally(() => leave?.());
  });
  endBatch(batch);
  return Promise.all(asked);
};

// ---- worktree.js: openTaskWorktree's batch ---------------------------------------------------------------------------

// (fails before: yes — each launch took a snapshot of its own: three commits of one folder)
test("three launches of one batch share one snapshot, each with its own base ref; three with none take three", async () => {
  const dir = repo();
  const head = git(dir, "rev-parse", "HEAD");
  const ids = ["sa_b1", "sa_b2", "sa_b3"];
  const os = await ofBatch("turn-1:2", ids.map((id) => () => openTaskWorktree(dir, { id, batch: "turn-1:2" })));
  for (const o of os) assert.ok(o.ok, !o.ok ? o.error : "");
  const bases = os.map((o) => (o.ok ? o.wt.base : ""));
  assert.equal(new Set(bases).size, 1, "one snapshot");
  assert.notEqual(bases[0], head, "of the folder's edit");
  assert.deepEqual(ids.map((id) => baseOf(dir, id)), bases, "each its own base ref");
  for (const o of os) if (o.ok) assert.equal(read(join(o.wt.dest, "a.txt")), "edited, not committed\n");
  assert.equal(liveBatches().includes("turn-1:2"), false, "the batch went with its last launch's copy");
  for (const o of os) if (o.ok) await releaseTaskWorktree(o.wt, "parked");
  const alone = await Promise.all(["sa_n1", "sa_n2", "sa_n3"].map((id) => openTaskWorktree(dir, { id })));
  assert.equal(new Set(alone.map((o) => (o.ok ? o.wt.base : ""))).size, 3, "without a batch, a snapshot each");
  for (const o of alone) if (o.ok) await releaseTaskWorktree(o.wt, "parked");
});

// (fails before: yes — two side by side shared the snapshot of a batch nobody opened while it was being taken)
test("a launch of a batch not open — its turn let it go — takes a snapshot of its own: two side by side take two, one after a change holds it", async () => {
  const dir = repo();
  const [first, beside] = await Promise.all(["sa_l1", "sa_l3"].map((id) => openTaskWorktree(dir, { id, batch: "turn-2:1" })));
  assert.ok(first.ok && beside.ok);
  assert.notEqual(first.wt.base, beside.wt.base, "side by side, a snapshot each");
  writeFileSync(join(dir, "a.txt"), "changed again\n");
  const late = await openTaskWorktree(dir, { id: "sa_l2", batch: "turn-2:1" });
  assert.ok(late.ok);
  assert.notEqual(late.wt.base, first.wt.base);
  assert.equal(read(join(late.wt.dest, "a.txt")), "changed again\n", "its copy holds the folder as it is now");
  assert.equal(liveBatches().includes("turn-2:1"), false, "nothing kept of it");
  for (const o of [first, beside, late]) await releaseTaskWorktree(o.wt, "parked");
});

test("a launch of the batch stopped while the shared snapshot is taken leaves nothing, and the others get theirs", async () => {
  const dir = repo();
  const stop = new AbortController();
  const [a, b, c] = await ofBatch("turn-3:1", [
    () => openTaskWorktree(dir, { id: "sa_s1", batch: "turn-3:1" }),
    () => {
      const p = openTaskWorktree(dir, { id: "sa_s2", batch: "turn-3:1", signal: stop.signal });
      stop.abort();
      return p;
    },
    () => openTaskWorktree(dir, { id: "sa_s3", batch: "turn-3:1" }),
  ]);
  assert.ok(a.ok && c.ok, "the others have their copies");
  assert.equal(a.ok && c.ok && a.wt.base === c.wt.base, true);
  assert.deepEqual(b, { ok: false, error: "it was stopped while its copy was made", kind: "failed" });
  assert.equal(hasBase(dir, "sa_s2"), false, "no base ref for the stopped one");
  if (a.ok) await releaseTaskWorktree(a.wt, "parked");
  if (c.ok) await releaseTaskWorktree(c.wt, "parked");
});

// ---- the registry: a pass of launches, one round's agent calls --------------------------------------------------------

/**
 * A registry over a real repository whose front door is a scripted host: each exchange ends with a report once the
 * test lets it (`release`), so every launch's copy is made while none has ended.
 * @param {string} dir
 */
const registryOver = (dir) => {
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => (release = () => r(undefined)));
  let n = 0;
  /** @type {ReturnType<typeof createSubagentRegistry>} */
  const registry = createSubagentRegistry({
    config: () => ({ agentLoop: {} }),
    log: () => {},
    events: { publish: () => {} },
    runs: null,
    context: {
      settings: () => ({ subagents: {}, loop: { permissions: "edit" } }),
      session: () => ({ cwd: dir, model: "m", projectId: null }),
      view: async () => null,
      brief: async () => null,
      modelProblem: () => null,
      mark: () => null,
      folderProblem: () => null,
    },
    call: async ({ body, headers = {} }) => {
      const id = headers["x-filament-subagent"];
      const runId = `run-${++n}`;
      registry.attach(id, runId);
      await held;
      registry.finish(id, { status: "done", error: null, report: "Done.", convo: [...body.messages, { role: "assistant", content: [{ type: "text", text: "Done." }] }], rounds: 1, toolCalls: 1, tokensIn: 1, tokensOut: 1, spentUsd: 0, roundIds: [runId] });
      return { ok: true, status: 200, json: { content: [{ type: "text", text: "Done." }] }, id: runId, upstream: "m", retryAfter: null, shouldRetry: null };
    },
  });
  return { registry, release };
};
/** The builders' base refs once each has its copy, in launch order. @param {any} registry @param {string} dir @param {number} count */
const basesOf = async (registry, dir, count) => {
  await until(() => registry.list("c1").length === count && registry.list("c1").every((/** @type {any} */ s) => hasBase(dir, s.id)), `${count} base refs`, WORK);
  return registry.list("c1").map((/** @type {any} */ s) => baseOf(dir, s.id));
};
/** @type {any} */
const BUILDER = { origin: "agent", chainId: "c1", prompt: "change a.txt", description: "builder", worker: "builder", background: true, mode: "edit" };

// (fails before: yes — a task graph's side run launches its tasks in one pass, a snapshot each)
test("launches asked in one pass share a snapshot; launches a pass apart take their own", async () => {
  const dir = repo();
  const { registry, release } = registryOver(dir);
  for (let k = 0; k < 3; k++) assert.ok(registry.launch({ ...BUILDER, cwd: dir }).ok);
  assert.equal(new Set(await basesOf(registry, dir, 3)).size, 1, "one pass, one snapshot");
  release();
  const other = registryOver(dir);
  for (let k = 0; k < 2; k++) {
    assert.ok(other.registry.launch({ ...BUILDER, cwd: dir }).ok);
    await null;
  }
  assert.equal(new Set(await basesOf(other.registry, dir, 2)).size, 2, "two passes, two snapshots");
  other.release();
});

// (fails before: yes — consecutive agent calls of one round each took a snapshot; loop.js passes its round as `batch`)
test("two agent calls of one round through the turn's door share a snapshot; calls of two rounds do not", async () => {
  const dir = repo();
  const { registry, release } = registryOver(dir);
  const door = registry.openTurn({ chainId: "c1", runId: "turn-1", cwd: dir, mode: "edit", model: "m", thinking: null, fork: null });
  /** @param {string} id @param {number} batch */
  const call = (id, batch) => /** @type {any} */ (door.subagents).run({ id, input: { run_in_background: true, description: "builder", prompt: "change a.txt" }, emit: () => {}, signal: null, batch });
  const rs = await Promise.all([call("toolu_1", 4), call("toolu_2", 4)]);
  for (const r of rs) assert.ok(r.ok, r.text);
  assert.equal(new Set(await basesOf(registry, dir, 2)).size, 1, "one round, one snapshot");
  release();
  const other = registryOver(dir);
  const door2 = other.registry.openTurn({ chainId: "c1", runId: "turn-2", cwd: dir, mode: "edit", model: "m", thinking: null, fork: null });
  /** @param {string} id @param {number} batch */
  const call2 = (id, batch) => /** @type {any} */ (door2.subagents).run({ id, input: { run_in_background: true, description: "builder", prompt: "change a.txt" }, emit: () => {}, signal: null, batch });
  await Promise.all([call2("toolu_3", 5), call2("toolu_4", 6)]);
  assert.equal(new Set(await basesOf(other.registry, dir, 2)).size, 2, "two rounds, two snapshots");
  other.release();
});

// ---- a round's batch kept for each of its launches, whenever it comes, until its round or its turn ends --------------

/** Agent calls through a turn's door, each numbered with its batch as the loop numbers them. @param {any} door */
const callsOf = (door) => (/** @type {string} */ id, /** @type {number} */ batch) => door.subagents.run({ id, input: { run_in_background: true, description: "builder", prompt: "change a.txt" }, emit: () => {}, signal: null, batch });
/** A turn's batches live now. @param {string} runId */
const batchesOf = (runId) => liveBatches().filter((b) => b.startsWith(`${runId}:`));
/** a.txt as a commit holds it. @param {string} dir @param {string} commit */
const shown = (dir, commit) => git(dir, "show", `${commit}:a.txt`);

// (fails before: yes — a batch's snapshot was shared only while it was being taken: the round's call that came once it
// was taken took its own, of the folder as it stood then — two snapshots for one round, as when a call's own git ran
// late under load)
test("a call of the round that comes once the round's snapshot is taken shares it, as the folder stood when asked; calls of two rounds do not", async () => {
  const dir = repo();
  const { registry, release } = registryOver(dir);
  const call = callsOf(registry.openTurn({ chainId: "c1", runId: "turn-3", cwd: dir, mode: "edit", model: "m", thinking: null, fork: null }));
  assert.ok((await call("toolu_5", 7)).ok);
  // The seam: the round's second call comes only once the first launch's snapshot is taken and its base ref written,
  // and the folder changed meanwhile.
  await basesOf(registry, dir, 1);
  writeFileSync(join(dir, "a.txt"), "changed after the reply\n");
  assert.ok((await call("toolu_6", 7)).ok);
  const bases = await basesOf(registry, dir, 2);
  assert.equal(new Set(bases).size, 1, `one round, one snapshot: ${bases.join(", ")}`);
  assert.equal(shown(dir, bases[0]), "edited, not committed", "the folder as the round's calls were asked");
  release();
  const other = registryOver(dir);
  const call2 = callsOf(other.registry.openTurn({ chainId: "c1", runId: "turn-4", cwd: dir, mode: "edit", model: "m", thinking: null, fork: null }));
  assert.ok((await call2("toolu_7", 8)).ok);
  await basesOf(other.registry, dir, 1);
  assert.ok((await call2("toolu_8", 9)).ok);
  assert.equal(new Set(await basesOf(other.registry, dir, 2)).size, 2, "two rounds, two snapshots");
  other.release();
});

// (fails before: yes — the door had no end of the loop's batch, and nothing of a batch was kept past its snapshot)
test("the loop's end of a batch lets it go once each launch of it has its copy; a call of that round after the end takes its own", async () => {
  const dir = repo();
  const { registry, release } = registryOver(dir);
  const door = registry.openTurn({ chainId: "c1", runId: "turn-5", cwd: dir, mode: "edit", model: "m", thinking: null, fork: null });
  const call = callsOf(door);
  const { batchOver } = door.subagents;
  assert.ok(batchOver, "the turn's door ends the loop's batch");
  await Promise.all([call("toolu_9", 11), call("toolu_10", 11)]);
  const bases = await basesOf(registry, dir, 2);
  assert.equal(new Set(bases).size, 1, "one batch, one snapshot");
  assert.equal(batchesOf("turn-5").length, 1, "kept while the loop has not ended it");
  batchOver(11);
  await until(() => batchesOf("turn-5").length === 0, "the batch to go once ended", WORK);
  // A call of the round past its batch's end, past a call that changed the folder, is a batch of its own.
  writeFileSync(join(dir, "a.txt"), "changed past the batch\n");
  assert.ok((await call("toolu_11", 11)).ok);
  const all = await basesOf(registry, dir, 3);
  const own = all.filter((b) => b !== bases[0]);
  assert.equal(own.length, 1, `the call past the batch's end took its own: ${all.join(", ")}`);
  assert.equal(shown(dir, own[0]), "changed past the batch");
  batchOver(11);
  await until(() => batchesOf("turn-5").length === 0, "its batch to go too", WORK);
  release();
});

// (fails before: yes — nothing of a batch was kept, nor let go at the turn's end)
test("a turn cut mid-round lets its batch go at once; its launch still to come takes its own snapshot, and nothing of the batch stays", async () => {
  const dir = repo();
  const { registry, release } = registryOver(dir);
  const door = registry.openTurn({ chainId: "c1", runId: "turn-6", cwd: dir, mode: "edit", model: "m", thinking: null, fork: null });
  // The call answers at once, its launch's copy still to be made.
  assert.ok((await callsOf(door)("toolu_12", 13)).ok);
  assert.equal(batchesOf("turn-6").length, 1, "the round's batch is open");
  door.close();
  assert.deepEqual(batchesOf("turn-6"), [], "the turn's end let it go");
  const [base] = await basesOf(registry, dir, 1);
  assert.equal(shown(dir, base), "edited, not committed");
  await until(() => batchesOf("turn-6").length === 0, "nothing of the batch to stay", WORK);
  release();
});

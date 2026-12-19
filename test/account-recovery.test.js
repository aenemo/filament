// @ts-check
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { snapshotTree } from "../src/adapters/git/snapshot.js";
import { createAccountRecovery, filesProblem, recoveryChanged, workProblem } from "../src/app/sessions/account-recovery.js";
import { removeDirs } from "./helpers/wait.js";

const call = { type: "tool_use", id: "one" };
const result = { type: "tool_result", tool_use_id: "one" };
const turn = { turnId: 14, n: 3, meta: { failed: { cause: "limit" } }, work: [{ content: [call] }, { content: [result] }] };
const work = { completed: ["one"], commands: 0, files: [], reason: "" };
const step = { source: 14, n: 3, from: "a", tried: [{ upstream: "a" }], cfg: {}, cwd: "project", hash: "settings", graph: { rev: 1 }, goal: { status: "active" }, work };

test("only the matching completed calls in a failed turn permit continuation", () => {
  assert.equal(workProblem(turn, work), null);
  for (const content of [[call], [result], [result, call], [call, result, result], [call, { ...result, is_error: true }], [call, result, { ...call, id: "late" }]]) {
    assert.match(workProblem({ ...turn, work: [{ content }] }, work) || "", /outcome/);
  }
  for (const completed of [[], ["two"], ["one", "one"]]) assert.ok(workProblem(turn, { ...work, completed }));
  for (const meta of [{}, { ...turn.meta, rewound: true }, { ...turn.meta, refused: true }]) assert.ok(workProblem({ ...turn, meta }, work));
  assert.ok(workProblem({ ...turn, finished: true }, work));
  assert.equal(workProblem(turn, { ...work, reason: "external effect" }), "external effect");
});

test("a new goal, task update, account choice, folder or revocation cancels pending recovery", () => {
  const meta = { graph: structuredClone(step.graph), goal: structuredClone(step.goal) };
  const model = { fallbackOrder: true, accountRecovery: true };
  const settings = { layers: { session: { model } }, hash: step.hash };
  assert.equal(recoveryChanged(step, { meta }, step.cwd, step.cfg, settings), false);
  for (const change of [{ graph: { rev: 2 } }, { goal: { status: "done" } }])
    assert.ok(recoveryChanged(step, { meta: { ...meta, ...change } }, step.cwd, step.cfg, settings));
  for (const change of [{ fallbackOrder: false }, { accountRecovery: false }])
    assert.ok(recoveryChanged(step, { meta }, step.cwd, step.cfg, { ...settings, layers: { session: { model: { ...model, ...change } } } }));
  // The Fallback order's own Go on stands for the chat's consent.
  const goOn = { sessions: { fallbackOrder: { goOn: true } } };
  assert.equal(recoveryChanged({ ...step, cfg: goOn }, { meta }, step.cwd, goOn, { ...settings, layers: { session: { model: { fallbackOrder: true } } } }), false);
  assert.ok(recoveryChanged(step, { meta }, "other", step.cfg, settings));
  assert.ok(recoveryChanged(step, { meta }, step.cwd, {}, settings));
  assert.ok(recoveryChanged(step, { meta }, step.cwd, step.cfg, { ...settings, hash: "changed" }));
});

test("one durable decision for duplicate notifications, a lost response and a restart", async () => {
  /** @type {any} */
  const saved = { accountRecovery: { state: "paused" } };
  const archive = () => ({ turnMeta: () => saved, mergeTurnMeta: (id, patch) => {
    assert.equal(id, step.source);
    Object.assign(saved, patch);
  } });
  let posts = 0;
  const start = () => createAccountRecovery({ archive, post: async () => {
    posts++;
    assert.equal(saved.accountRecovery.attempted, true);
    throw Error("lost response");
  } });
  const pending = start();
  const updates = /** @type {any[]} */ ([]);
  const observed = { ...step, changed: (receipt) => updates.push(receipt) };
  const first = pending.start("chat", observed);
  assert.equal(pending.take("other", step.source), null);
  assert.equal(pending.take("chat", 13), null);
  assert.equal(pending.take("chat", step.source), observed);
  assert.equal(pending.take("chat", step.source), null);
  await Promise.all([first, pending.start("chat", step), start().start("chat", step)]);
  assert.equal(posts, 1);
  assert.equal(saved.accountRecovery.state, "paused");
  const next = { finished: true, n: 4, meta: { accountChoice: { upstream: "b" } } };
  pending.ended(step, next);
  assert.equal(saved.accountRecovery.state, "paused", "an unrelated turn is no receipt");
  pending.ended(observed, { ...next, meta: { ...next.meta, accountRecoveryOf: step.source } });
  pending.pause(step.source, "late", observed.changed);
  assert.deepEqual(updates.map((r) => [r.state, r.attempted]), [["paused", true], ["paused", true], ["continued", true]]);
  assert.equal(updates.at(-1).to, "b");
  assert.deepEqual(updates.map((r) => r.revision), [1, 2, 4]);
  await start().start("chat", step);
  assert.equal(posts, 1);
  assert.deepEqual(saved.accountRecovery, { state: "continued", attempted: true, to: "b", turn: 4, reason: "", revision: 4 });
});

test("the actual changed files must agree with every recorded round, including both sides of a move", async (t) => {
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-recovery-")));
  t.after(() => removeDirs(cwd));
  execFileSync("git", ["init", "-q"], { cwd });
  const from = join(cwd, "before.txt");
  const to = join(cwd, "after.txt");
  writeFileSync(from, "amber\n");
  const before = (await snapshotTree(cwd, { name: "before" })).commit;
  assert.ok(before);
  renameSync(from, to);
  const after = (await snapshotTree(cwd, { name: "after", previous: before })).commit;
  assert.ok(after);
  const row = { place: cwd, before, after, own: ["after.txt"] };
  const archive = {
    turnBodies: () => [{ ...turn, meta: { ...turn.meta, tree: { commit: row.after } } }],
    roundChanges: () => [row],
  };
  const recovery = (files) => ({ ...step, cwd, work: { ...work, files } });
  const check = (attempt) => filesProblem(attempt, archive, "chat", new AbortController().signal);
  assert.ok(await check(recovery([to])), "the source was removed without being reported");
  row.own.push("before.txt");
  const pending = recovery([to, from]);
  assert.equal(await check(pending), null);
  row.own = ["after.txt"];
  assert.ok(await check(pending), "the credited paths changed under the same commit");
  row.own.push("before.txt");
  assert.equal(await check(pending), null);
  const stop = new AbortController();
  const checking = filesProblem(pending, archive, "chat", stop.signal);
  stop.abort();
  assert.match((await checking) || "", /stopped/i);
  writeFileSync(to, "changed later\n");
  assert.ok(await check(pending), "the working tree changed");
  const later = (await snapshotTree(cwd, { name: "later", previous: after })).commit;
  assert.ok(later);
  row.after = later;
  assert.equal(await check(recovery([to, from])), null, "the new record and files agree");
  assert.ok(await check(pending), "the saved record changed after the first check");
});

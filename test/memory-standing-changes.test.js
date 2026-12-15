// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./fixtures/memory-world.mjs";
import { estimateTokens } from "../src/core/tokens.js";
import { liftMemoryBlocks } from "../src/services/memory/brain.js";
import { agentContext } from "../src/app/agent-context.js";
import { compacted, contextState, memoryChanges, openedWith, promptFor, stateOf } from "../src/adapters/agents/context.js";

/** @param {any} result */
const newest = result => JSON.stringify(result.r.body.messages.at(-1).content);
const rule = "Always run the cerulean smoke test before shipping.";
const preference = "I prefer compact annotations with the build number.";

/** @param {any} turn */
const changesOf = turn => liftMemoryBlocks("anthropic", turn.r.body).newest.find(b => b.kind === "changes")?.text || "";

test("a renewed briefing starts a new change list even when the section cap leaves decisions out", () =>
  world({}, async w => {
    let reader = w.session("reader");
    const { prep } = await reader.send("hello");
    const a = w.svc.archive;
    for (let i = 0; i < 10; i++) a.items.add({ projectId: prep.project, kind: "decision", origin: "person", status: "confirmed", text: `Permit cyan run ${i} for preview.` });
    for (let head = 0; head < 3; head++) {
      const counts = [];
      for (let i = 0; i < 5; i++) {
        const turn = await reader.send(`yes ${head} ${i}`);
        if (head) assert.equal((turn.prep.briefingInForce.match(/Permit cyan run/g) || []).length, 6);
        counts.push((changesOf(turn).match(/Permit cyan run/g) || []).length);
      }
      assert.deepEqual(counts, [head ? 0 : 10, 0, 0, 0, 0]);
      if (head) assert.deepEqual(a.metaOf(prep.chain, ["briefingChanges"]).briefingChanges.ids, []);
      if (head === 2) break;
      a.addCompaction(prep.chain, { fromTurn: 1, toTurn: 6 + head * 5, summaryText: "working on previews", kind: "client", method: "summary" });
      reader = w.session("reader");
    }
    await w.session("writer").remember(rule, { kind: "rule" });
    assert.ok(changesOf(await reader.send("ok")).includes(rule));
  }));

test("losing the message with a change on rewind or fork makes the line due again, once", () =>
  world({}, async w => {
    const reader = w.session("reader");
    const { prep } = await reader.send("hello");
    await w.session("writer").remember(rule, { kind: "rule" });
    assert.ok(changesOf(await reader.send("yes")).includes(rule));
    const fork = w.svc.archive.forkChain(prep.chain, { atTurn: 1, key: "h:fork-of-reader" });
    w.svc.markRewound(prep.chain, { from: 2, by: "harness", what: "messages" });
    for (const [name, id] of [["reader", prep.chain], ["fork", fork.id]]) {
      const branch = w.session(name);
      const options = { headers: { "x-filament-chain": id } };
      const first = await branch.send("continue", options);
      assert.equal(first.prep.chain, id);
      assert.ok(changesOf(first).includes(rule), name);
      assert.ok(!changesOf(await branch.send("next", options)).includes(rule), name);
    }
  }));

test("a chat with no saved cursor starts at today and an old project's cursor cannot stop a save", () =>
  world({}, async w => {
    const reader = w.session("reader");
    const { prep } = await reader.send("hello");
    const a = w.svc.archive;
    const writer = w.session("writer");
    await writer.remember(rule, { kind: "rule" });
    a.mergeMeta(prep.chain, { briefingCursor: undefined, briefingChanges: undefined });
    assert.equal(changesOf(await reader.send("yes")), "");
    const now = a.metaOf(prep.chain, ["briefingChanges"]).briefingChanges;
    a.mergeMeta(prep.chain, { briefingChanges: { ...now, project: "old", after: now.after + 100 } });
    await writer.remember(preference, { kind: "preference" });
    const heard = changesOf(await reader.send("ok"));
    assert.ok(heard.includes(preference) && !heard.includes(rule), heard);
    assert.equal(a.metaOf(prep.chain, ["briefingChanges"]).briefingChanges.project, prep.project);
  }));

test("an older window with a pinned briefing starts its own change list on upgrade", () =>
  world({}, async w => {
    const reader = w.session("reader");
    const { prep } = await reader.send("hello");
    const a = w.svc.archive;
    const { briefingSeat } = a.metaOf(prep.chain, ["briefingSeat"]);
    const window = Object.keys(briefingSeat)[0];
    const old = { ...briefingSeat[window], text: "Earlier project briefing" };
    a.mergeMeta(prep.chain, { briefingSeat: { [window]: old } });
    const writer = w.session("writer");
    await writer.remember(rule, { kind: "rule" });
    const first = await reader.send("yes");
    assert.equal(first.prep.briefingInForce, old.text);
    assert.equal(changesOf(first), "");
    await writer.remember(preference, { kind: "preference" });
    const next = await reader.send("go on");
    assert.ok(changesOf(next).includes(preference));
    assert.ok(!changesOf(next).includes(rule));
  }));

test("a window carrying its briefing in a message keeps that baseline when the harness renews", () =>
  world({}, async w => {
    const reader = w.session("reader");
    const { prep } = await reader.send("hello");
    const a = w.svc.archive;
    const { briefingSeat, briefingCursor } = a.metaOf(prep.chain, ["briefingSeat", "briefingCursor"]);
    const window = Object.keys(briefingSeat)[0];
    a.mergeMeta(prep.chain, { briefingSeat: { [window]: { ...briefingSeat[window], system: false } } });
    const original = await reader.send("carrying");
    assert.ok(newest(original).includes("briefing"));
    const harness = w.session("other");
    const headers = { "x-filament-chain": prep.chain, "x-filament-client": "harness" };
    assert.equal((await harness.send("start", { headers })).prep.chain, prep.chain);
    await w.session("writer").remember(rule, { kind: "rule" });
    a.addCompaction(prep.chain, { fromTurn: 1, toTurn: 2, summaryText: "other", kind: "autofit", method: "summary", window: "harness" });
    const renewed = await harness.send("renew", { headers });
    assert.ok(renewed.prep.briefingInForce.includes(rule));
    const next = await reader.send("yes");
    assert.equal(next.prep.briefingInForce, original.prep.briefingInForce);
    assert.ok(changesOf(next).includes(rule), changesOf(next));
    assert.deepEqual(a.metaOf(prep.chain, ["briefingSeat"]).briefingSeat[window].cursor, briefingCursor);
    assert.equal(changesOf(await reader.send("more")), "");
  }));

test("a pinned seat without item ids can borrow them only from the same briefing", () =>
  world({}, async w => {
    const { item } = await w.session("writer").remember(rule, { kind: "rule" });
    const reader = w.session("reader", { memoryChannel: "prompt" });
    const { prep } = await reader.send("hello");
    const a = w.svc.archive;
    const { briefingSeat, briefingIdentity, briefingCursor } = a.metaOf(prep.chain, ["briefingSeat", "briefingIdentity", "briefingCursor"]);
    const window = Object.keys(briefingSeat)[0];
    assert.ok(briefingIdentity && prep.agentMemory.ids.includes(item.id));
    for (const identity of [briefingIdentity, "unrelated"]) {
      const pinned = { ...briefingSeat[window], text: prep.briefingInForce, cursor: briefingCursor, identity };
      a.mergeMeta(prep.chain, { briefingSeat: { [window]: pinned } });
      const next = await reader.send("go");
      assert.equal(next.prep.agentMemory.ids.includes(item.id), identity === briefingIdentity);
    }
  }));

test("a saved cursor for another project is replaced before reading the current project's changes", () =>
  world({}, async w => {
    const reader = w.session("reader");
    const { prep } = await reader.send("hello");
    const a = w.svc.archive;
    const { briefingCursor } = a.metaOf(prep.chain, ["briefingCursor"]);
    a.mergeMeta(prep.chain, { briefingCursor: { ...briefingCursor, project: "another" } });
    await w.session("writer").remember(rule, { kind: "rule" });
    const next = await reader.send("go");
    assert.equal(changesOf(next), "");
    const cursor = a.metaOf(prep.chain, ["briefingCursor"]).briefingCursor;
    assert.equal(cursor.project, prep.project);
    assert.ok(cursor.after > briefingCursor.after);
  }));

test("two briefing cursors share a chat without rescanning or rewriting it for another project's changes", t =>
  world({}, async w => {
    const reader = w.session("reader", { memoryChannel: "prompt" });
    const { prep } = await reader.send("hello");
    const a = w.svc.archive;
    const first = prep.agentMemory.cursor;
    await w.session("writer").remember(rule, { kind: "rule" });
    const second = { ...first, after: a.feed.position().last };
    const scan = t.mock.method(a.feed, "after");
    const check = async () => {
      const { prep } = await reader.send("go");
      assert.ok(prep.agentMemory.changes([], [], first).text.includes(rule));
      assert.equal(prep.agentMemory.changes([], [], second).text, "");
    };
    await check();
    const scanned = scan.mock.callCount();
    assert.ok(scanned > 0);
    await check();
    assert.equal(scan.mock.callCount(), scanned);
    const before = a.metaOf(prep.chain, ["briefingChanges"]);
    a.items.add({ projectId: "elsewhere", kind: "rule", origin: "person", status: "confirmed", text: "Foreign rule" });
    await check();
    assert.deepEqual(a.metaOf(prep.chain, ["briefingChanges"]), before);
  }));

for (const expired of [false, true]) test(`an agent drains a long queue with bounded receipts, including after restart (expired feed: ${expired})`, () =>
  world({}, async w => {
    const reader = w.session("reader", { memoryChannel: "prompt" });
    const { prep } = await reader.send("hello");
    const memory = prep.agentMemory;
    const a = w.svc.archive;
    const standing = [{ id: "briefing", text: "initial", seated: true, memoryCursor: memory.cursor, memoryIds: memory.ids }];
    const context = { standing, prompt: [], memory };
    let state = contextState();
    openedWith(state, standing);
    const add = (/** @type {number} */ i) => a.items.add({ projectId: prep.project, kind: "rule", origin: "person", status: "confirmed", text: `Check job ${i}.` });
    for (let i = 0; i < 280; i++) add(i);
    if (expired) a.feed.prune(Date.now() + 86400000);
    const send = () => {
      const next = memoryChanges(context, state, standing, null);
      assert.ok(next);
      next.mark();
      state = stateOf(JSON.parse(JSON.stringify(state)));
      return next.blocks.map(b => b.text).join("\n");
    };
    const heard = [];
    let peak = 0;
    for (let i = 0; i < 100; i++) {
      const part = send();
      if (i === 1) add(280);
      if (!part && heard.length >= 281) break;
      for (const m of part.matchAll(/Check job (\d+)\./g)) heard.push(Number(m[1]));
      peak = Math.max(peak, state.changes?.length || 0);
    }
    assert.deepEqual(heard.sort((a, b) => a - b), Array.from({ length: 281 }, (_, i) => i));
    assert.ok(peak <= 256, `kept ${peak} receipts`);
    assert.ok((a.metaOf(prep.chain, ["briefingChanges"]).briefingChanges?.ids?.length || 0) <= 256);
    assert.equal(send(), "");
    compacted(state);
    assert.match(send(), /Check job 0\./);
    openedWith(state, [{ ...standing[0], memoryCursor: { ...memory.cursor, after: a.feed.position().last } }]);
    assert.equal(send(), "");
  }));

test("the same cursor with different briefing items replays only the retirements each session needs", () =>
  world({}, async w => {
    const reader = w.session("reader", { memoryChannel: "prompt" });
    const a = w.svc.archive;
    const { prep } = await reader.send("hello");
    const item = a.items.add({ projectId: prep.project, kind: "rule", origin: "person", status: "confirmed", text: rule });
    a.items.setStatus(item.id, "dismissed", { by: "person" });
    for (const held of [[], ["i" + item.id], []]) {
      const { prep: next } = await reader.send("yes");
      const part = next.agentMemory.changes([], held, prep.agentMemory.cursor);
      assert.equal(part.text.includes(rule), !!held.length);
    }
  }));

test("the 300-token allowance and ten-correction ceiling defer only the remaining lines", () =>
  world({}, async w => {
    const reader = w.session("reader", { memoryChannel: "prompt" });
    const { prep } = await reader.send("hello");
    const a = w.svc.archive;
    const held = [];
    const add = (/** @type {string} */ text) => a.items.add({ projectId: prep.project, kind: "rule", origin: "person", status: "confirmed", text });
    for (let i = 0; i < 11; i++) {
      const item = add(String(i));
      a.items.setStatus(item.id, "dismissed", { by: "person" });
      held.push("i" + item.id);
    }
    add("Read me.");
    for (const count of [9, 10, 11]) {
      const part = prep.agentMemory.changes([], held.slice(0, count), prep.agentMemory.cursor);
      assert.equal((part.text.match(/Memory correction/g) || []).length, Math.min(count, 10));
      assert.ok(estimateTokens(part.text) <= 300);
      assert.equal(part.text.includes("Read me."), count === 9);
      const next = prep.agentMemory.changes(part.said, held.slice(0, count), prep.agentMemory.cursor);
      assert.equal((next.text.match(/Memory correction/g) || []).length, Math.max(0, count - 10));
      assert.equal(next.text.includes("Read me."), count > 9);
    }
  }));

for (const sample of [
  { text: rule, question: "What about the cerulean smoke test?", tokens: [67, 35, 102, 35] },
  { text: "VermilionAster runs the onboarding queue synchronizer every forty seconds.", question: "When does VermilionAster run the onboarding queue synchronizer?", tokens: [75, 43, 118, 43] },
]) test(`a change that matches recall is sent and counted once in the agent's request (${sample.tokens[1]} tokens)`, () =>
  world({}, async w => {
    const reader = w.session("reader", { memoryChannel: "prompt" });
    const { prep } = await reader.send("hello");
    const { item } = await w.session("writer").remember(sample.text, { kind: "rule" });
    const turn = await reader.send(sample.question);
    assert.ok(newest(turn).includes(sample.text));
    const context = agentContext({ format: "anthropic", body: turn.r.body, graph: false });
    const changes = turn.prep.agentMemory.changes([], [], prep.agentMemory.cursor);
    const blocks = promptFor(context, () => true, false, changes.turn);
    assert.ok(changes.text.includes(sample.text));
    assert.ok(!blocks.some(b => b.text.includes(sample.text)));
    const before = turn.prep.tokens;
    changes.record();
    const log = w.svc.archive.injections.forRequest(turn.requestId);
    assert.deepEqual(log.filter((/** @type {any} */ e) => e.ids.includes(item.id)).map((/** @type {any} */ e) => e.kind), ["changes"]);
    assert.equal(turn.prep.injected, 0);
    const total = log.find((/** @type {any} */ e) => e.kind === "changes").tokens;
    assert.deepEqual([before, total, before + total, turn.prep.tokens], sample.tokens);
  }));

test("an explicit question recalls a change that does not fit this turn's allowance", () =>
  world({}, async w => {
    const reader = w.session("reader", { memoryChannel: "prompt" });
    const { prep } = await reader.send("hello");
    for (let i = 0; i < 14; i++) w.svc.archive.items.add({ projectId: prep.project, kind: "rule", origin: "person", status: "confirmed", text: `Check region ${i} against the archive. ` + "Always compare all receipts. ".repeat(5) });
    const answer = "VermilionAster runs the onboarding queue synchronizer every forty seconds.";
    const { item } = await w.session("writer").remember(answer, { kind: "rule" });
    const turn = await reader.send("When does VermilionAster run the onboarding queue synchronizer?");
    const changes = turn.prep.agentMemory.changes([], [], prep.agentMemory.cursor);
    assert.ok(!changes.text.includes(answer));
    assert.ok(newest(turn).includes(answer));
    assert.ok(changes.said.includes(item.id));
  }));

test("a fixed agent briefing replays corrections in bounded batches without repeating their replacements", () =>
  world({}, async w => {
    const reader = w.session("reader", { memoryChannel: "prompt" });
    const writer = await w.session("writer").send("hello");
    for (let i = 0; i < 18; i++) w.svc.archive.items.add({ projectId: writer.prep.project, kind: ["rule", "decision", "preference"][i % 3], origin: "person", status: "confirmed", text: `Precise entry ${i} ` + "sample ".repeat(13) });
    const { prep } = await reader.send("hello");
    const { ids, cursor } = prep.agentMemory;
    assert.equal(ids.length, 13);
    for (const id of ids) await w.svc.brain.correct(id, { text: `Corrected entry ${id} ` + "after ".repeat(27), by: "person", chainId: writer.prep.chain, turnId: writer.prep.turn, reason: "user corrected" });
    await reader.send("ok");
    /** @type {string[]} */
    let prior = [];
    let heard = "";
    for (let i = 0; i <= ids.length; i++) {
      const next = await reader.send("yes " + i);
      const block = next.prep.agentMemory.changes(prior, ids, cursor);
      prior = block.said;
      if (!block.text) break;
      assert.ok(estimateTokens(block.text) <= 300);
      assert.ok((block.text.match(/Memory correction/g) || []).length <= 10);
      heard += block.text;
    }
    assert.equal((heard.match(/Memory correction/g) || []).length, 13);
    for (const id of ids) assert.equal(heard.split(`Corrected entry ${id} `).length - 1, 1, id);
    assert.ok(w.svc.archive.metaOf(prep.chain, ["briefingChanges"]).briefingChanges.retired.length <= ids.length);
  }));

test("a project move clears the old change cursor and only brings later changes from the destination", () =>
  world({}, async w => {
    const { prep } = await w.session("reader").send("hello");
    await w.session("writer").remember(rule, { kind: "rule" });
    const dest = { cwd: "/another" };
    const writer = w.session("other", dest);
    const here = await writer.send("hello");
    const a = w.svc.archive;
    assert.equal(a.moveChain(prep.chain, here.prep.project, dest).to, here.prep.project);
    assert.ok(!a.metaOf(prep.chain, ["briefingCursor"]).briefingCursor);
    const moved = w.session("moved", dest);
    const options = { headers: { "x-filament-chain": prep.chain } };
    const first = await moved.send("continue", options);
    assert.equal(first.prep.chain, prep.chain);
    assert.equal(changesOf(first), "");
    await writer.remember(preference, { kind: "preference" });
    const received = changesOf(await moved.send("yes", options));
    assert.ok(received.includes(preference) && !received.includes(rule));
    assert.equal(a.metaOf(prep.chain, ["briefingCursor"]).briefingCursor.project, here.prep.project);
  }));

test("a new project rule reaches an open chat once, even on a greeting, and joins the next briefing", () =>
  world({}, async w => {
    const x = w.session("author"), y = w.session("reader"), z = w.session("elsewhere", { cwd: "/other" });
    const initial = await y.send("hello");
    await z.send("hello");
    const { item } = await x.remember(rule, { kind: "rule" });
    const sent = await y.send("yes");
    assert.ok(newest(sent).includes(rule), newest(sent));
    assert.ok(!newest(await x.send("yes")).includes(rule));
    assert.ok(!newest(await z.send("yes")).includes(rule));
    assert.deepEqual(sent.r.body.system, initial.r.body.system);
    const again = await y.send("what about the cerulean smoke test?");
    assert.ok(!newest(again).includes(rule));
    assert.ok(again.seen.includes(rule), "the original message still carries it");
    assert.ok(sent.prep.ids.includes(item.id));
    w.svc.archive.addCompaction(sent.prep.chain, { fromTurn: 1, toTurn: 3, summaryText: "reviewing the exports", kind: "client", method: "summary" });
    const head = await w.session("reader").send("continue");
    assert.ok(head.prep.briefingInForce.includes(rule));
    assert.ok(!newest(head).includes(rule));
  }));

test("a rule shown as a change gets its correction once without repeating its replacement", () =>
  world({}, async w => {
    const x = w.session("author"), y = w.session("reader");
    await y.send("hello");
    await x.remember(rule, { kind: "rule" });
    await y.send("yes");
    const replacement = "Always run the emerald acceptance test before shipping.";
    await x.correct(replacement, { of: rule });
    const fixed = newest(await y.send("ok"));
    assert.match(fixed, /Memory correction/);
    assert.equal(fixed.split(replacement).length, 2);
    assert.ok(!newest(await y.send("yes please")).includes(replacement));
  }));

test("global preferences cross projects, while local decisions and rules stay in their own project", () =>
  world({}, async w => {
    const y = w.session("reader"), z = w.session("elsewhere", { cwd: "/other" });
    await y.send("hello");
    await z.send("hello");
    const decision = "The release build uses the south coast mirror.";
    const x = await w.session("author").remember(decision, { kind: "decision" });
    await w.svc.brain.remember(preference, { projectId: null, kind: "preference", by: "person", chainId: x.prep.chain });
    const own = newest(await y.send("ok")), other = newest(await z.send("ok"));
    assert.ok(own.includes(preference) && own.includes(decision), own);
    assert.ok(other.includes(preference) && !other.includes(decision), other);
  }));

test("the change allowance queues overflow and gives the user's rules priority over project claims", () =>
  world({}, async w => {
    const y = w.session("reader");
    const { prep } = await y.send("hello");
    const items = Array.from({ length: 17 }, (_, i) => `Check region ${i} against the daily archive before release. ${"Always compare all the dated receipts. ".repeat(4)}`);
    for (const [i, text] of items.entries())
      w.svc.archive.items.add({ projectId: prep.project, kind: i < 5 ? "decision" : "rule", origin: "person", status: "confirmed", text });
    const turns = [];
    for (let i = 0; i < items.length; i++) {
      const next = await y.send("ok " + i);
      turns.push(newest(next));
      const changes = liftMemoryBlocks("anthropic", next.r.body).newest.find(b => b.kind === "changes");
      if (changes) assert.ok(estimateTokens(changes.text) <= 300);
    }
    assert.ok(turns[0].includes("Check region 5 ") && !turns[0].includes("Check region 0 "), turns[0]);
    assert.ok(turns[1].includes("Check region "));
    for (let i = 0; i < items.length; i++) assert.equal(turns.filter(t => t.includes(`Check region ${i} `)).length, 1, String(i));
  }));

test("leaving memory out and replaying earlier messages do not consume a change", () =>
  world({}, async w => {
    const y = w.session("reader");
    await y.send("ok");
    await w.session("author").remember(rule, { kind: "rule" });
    const settings = { memory: { enabled: true, briefing: false, turnBlock: false, tools: true, learn: true, index: true }, privacy: { learn: true, index: true } };
    assert.ok(!newest(await y.send("ok", { settings })).includes(rule));
    assert.ok(!newest(await y.send("ok", { headers: { "x-filament-memory": "off" } })).includes(rule));
    const a = await y.send("ok");
    assert.ok(newest(a).includes(rule));
    const b = await y.send("ok");
    assert.ok(!newest(b).includes(rule));
    assert.deepEqual(b.r.body.messages.at(-3), a.r.body.messages.at(-1));
  }));

test("a turn Filament begins without search words hears the rule even after feed expiry", () =>
  world({}, async w => {
    const y = w.session("reader");
    const first = await y.send("hello");
    await w.session("author").remember(rule, { kind: "rule" });
    const archive = w.svc.archive;
    archive.feed.prune(Date.now() + 86400000);
    assert.ok(archive.feed.position().pruned > 0);
    const sit = w.svc.situate({ ...first.r, body: { ...first.r.body, messages: [{ role: "user", content: "Task finished." }] } });
    sit.ownCycle = { agent: "helper", tasks: [] };
    const prep = await w.svc.prepare(sit, { requestId: "scheduled", upstream: "anthropic" });
    assert.equal(prep.chain, first.prep.chain);
    assert.ok(newest({ r: sit }).includes(rule));
  }));

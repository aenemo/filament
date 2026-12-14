// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./fixtures/memory-world.mjs";
import { estimateTokens } from "../src/core/tokens.js";
import { liftMemoryBlocks } from "../src/services/memory/brain.js";

/** @param {any} result */
const newest = result => JSON.stringify(result.r.body.messages.at(-1).content);
const rule = "Always run the cerulean smoke test before shipping.";
const preference = "I prefer compact annotations with the build number.";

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

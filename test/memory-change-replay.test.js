// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./fixtures/memory-world.mjs";
import { estimateTokens } from "../src/core/tokens.js";
import { contextState, openedWith, memoryChanges, compacted } from "../src/adapters/agents/context.js";

/** @param {any} w */
async function setup(w, initial = "") {
  const writer = await w.session("writer").send("hello");
  const a = w.svc.archive;
  const add = (/** @type {string} */ text, kind = "rule") => a.items.add({ projectId: writer.prep.project, kind, origin: "person", status: "confirmed", text }).id;
  const old = initial ? add(initial) : null;
  const reader = w.session("reader", { memoryChannel: "prompt" });
  const { prep } = await reader.send("hi");
  const { ids, cursor } = prep.agentMemory;
  const standing = [{ id: "briefing", text: "initial", seated: true, memoryCursor: cursor, memoryIds: ids }];
  const state = contextState();
  openedWith(state, standing);
  const prepare = (memory = prep.agentMemory) => {
    const next = memoryChanges({ standing, prompt: [], memory }, state, standing, null);
    assert.ok(next);
    return { ...next, text: next.blocks.map(b => b.text).join("\n") };
  };
  const send = (memory = prep.agentMemory) => {
    const next = prepare(memory);
    next.sent();
    next.mark();
    return next.text;
  };
  const status = async (/** @type {number} */ id, value = "dismissed", /** @type {number | null} */ replacement = null) => {
    const result = await w.svc.brain.setItemStatus(id, value, { by: "person", chainId: writer.prep.chain, replacement });
    assert.ok(result.ok, result.error);
  };
  return { old, add, prepare, send, status, reader, state };
}

test("a seed retried with the same preparation still carries its unacknowledged rule", () =>
  world({}, async w => {
    const { add, prepare, send } = await setup(w);
    add("Verify the launch checklist.");
    const failed = prepare();
    assert.match(failed.text, /launch checklist/);
    failed.sent();
    assert.equal(send(), failed.text);
    assert.equal(send(), "");
  }));

test("an oversized first rule fits its notice and leaves room on a later turn for its successor", () =>
  world({}, async w => {
    const { add, send } = await setup(w);
    add("测".repeat(260), "preference");
    add("Use the blue key.");
    const first = send();
    assert.match(first, /测/);
    assert.ok(estimateTokens(first) <= 300);
    assert.equal(((first + send()).match(/Use the blue key/g) || []).length, 1);
    assert.equal(send(), "");
  }));

test("dismissals of changes survive a full errata queue and a lost request", () =>
  world({}, async w => {
    const { add, send, status, reader } = await setup(w);
    const ids = Array.from({ length: 11 }, (_, i) => add("Step " + i));
    const delivered = send() + send();
    for (const id of ids) assert.ok(delivered.includes("[i" + id + " "));
    for (const id of ids) await status(id);
    await reader.send("dropped before acknowledgement");
    let heard = "";
    for (let i = 0; i < 5; i++) {
      const { prep } = await reader.send("ok " + i);
      heard += send(prep.agentMemory);
    }
    for (const id of ids) assert.equal(heard.split("Memory correction: [i" + id + "]").length, 2, String(id));
  }));

test("a withdrawn replacement is never presented as current in a correction or replay", () =>
  world({}, async w => {
    const { add, old, status, reader, send, state } = await setup(w, "Use version one.");
    const next = add("Use version two.");
    await status(old, "superseded", next);
    await status(next);
    const { prep, r } = await reader.send("go");
    const received = JSON.stringify(r.body.messages.at(-1)) + send(prep.agentMemory);
    assert.match(received, /no longer holds/);
    assert.doesNotMatch(received, /now \[i\d+\].*Use version two/);
    compacted(state);
    assert.doesNotMatch(send(), /Use version two/);
  }));

test("a briefing rule restored after a correction reaches the agent again", () =>
  world({}, async w => {
    const { old, status, send } = await setup(w, "Check the front door.");
    await status(old);
    assert.match(send(), /no longer holds/);
    await status(old, "confirmed");
    assert.match(send(), /Check the front door/);
    assert.equal(send(), "");
  }));

test("expiry after the first page cannot replay items with the same timestamp", () =>
  world({}, async w => {
    const { add, send, state } = await setup(w);
    for (let i = 0; i < 280; i++) add("Gate " + i);
    let heard = "";
    for (let i = 0; !state.changeCursor && i < 40; i++) heard += send();
    assert.ok(state.changeCursor);
    w.svc.archive.feed.prune(Date.now() + 86400000);
    for (let i = 0; i < 40; i++) heard += send();
    assert.equal((heard.match(/Gate \d+/g) || []).length, 280);
  }));

test("a replay from page two stays heard after starting over on page one", () =>
  world({}, async w => {
    const { add, send, prepare, state } = await setup(w);
    for (let i = 0; i < 280; i++) add("Gate " + i);
    for (let i = 0; !state.changeCursor && i < 40; i++) send();
    assert.ok(state.changeCursor);
    const second = prepare();
    assert.match(second.text, /Gate 256/);
    compacted(state);
    second.replayed();
    let heard = second.text;
    for (let i = 0; i < 40; i++) heard += send();
    assert.equal((heard.match(/Gate \d+/g) || []).length, 280);
  }));

test("a correction that arrives ahead of a change page includes its replacement just once", () =>
  world({}, async w => {
    const { old, add, reader, send } = await setup(w, "Retire this rule.");
    for (let i = 0; i < 256; i++) add("Gate " + i);
    const newer = add("Check the new gate.");
    await w.svc.brain.setItemStatus(old, "superseded", { by: "person", replacement: newer });
    const { prep, r } = await reader.send("continue");
    let heard = JSON.stringify(r.body.messages.at(-1)) + send(prep.agentMemory);
    for (let i = 0; i < 40; i++) heard += send();
    assert.equal((heard.match(/Check the new gate/g) || []).length, 1);
    assert.equal((heard.match(/no longer holds/g) || []).length, 1);
  }));

test("a restoration that did not fit the first request stays pending", () =>
  world({}, async w => {
    const { old, add, status, send } = await setup(w, "Check the front door.");
    await status(old);
    assert.match(send(), /no longer holds/);
    for (let i = 0; i < 4; i++) add("Step " + i + ". " + "Check the gate. ".repeat(16));
    await status(old, "confirmed");
    assert.doesNotMatch(send(), /Check the front door/);
    assert.equal((Array.from({ length: 5 }, () => send()).join("\n").match(/Check the front door/g) || []).length, 1);
  }));

test("an identical later message leaves its predecessor's correction on the original message alone", () =>
  world({}, async w => {
    const { old, status, reader, send } = await setup(w, "Check the front door.");
    const ok = async () => {
      const { prep, r } = await reader.send("ok");
      const messages = r.body.messages;
      return { text: JSON.stringify(messages.at(-1)) + send(prep.agentMemory), messages };
    };
    await status(old);
    const first = await ok();
    assert.match(first.text, /no longer holds/);
    await status(old, "confirmed");
    const second = await ok();
    assert.match(second.text, /Check the front door/);
    const third = await ok();
    assert.deepEqual(third.messages.slice(0, first.messages.length), first.messages);
    assert.doesNotMatch(second.text + third.text, /no longer holds/);
    assert.doesNotMatch(third.text, /Check the front door/);
  }));

test("a correction queued during a change page survives the page boundary just once", () =>
  world({}, async w => {
    const { old, add, status, reader, send } = await setup(w, "Check the front door.");
    for (let i = 0; i < 280; i++) add("Gate " + i);
    let heard = send();
    const next = add("Check the new gate.");
    await status(old, "superseded", next);
    const { prep, r } = await reader.send("continue");
    heard += JSON.stringify(r.body.messages.at(-1)) + send(prep.agentMemory);
    for (let i = 0; i < 40; i++) heard += send();
    assert.equal((heard.match(/Gate \d+/g) || []).length, 280);
    assert.equal((heard.match(/no longer holds/g) || []).length, 1);
    assert.equal((heard.match(/Check the new gate/g) || []).length, 1);
  }));

test("a rule retired twice before the reader returns needs one current correction", () =>
  world({}, async w => {
    const { old, status, reader, send } = await setup(w, "Check the front door.");
    await status(old);
    await status(old, "confirmed");
    await status(old);
    const { prep, r } = await reader.send("continue");
    const heard = JSON.stringify(r.body.messages.at(-1)) + send(prep.agentMemory) + send();
    assert.equal((heard.match(/no longer holds/g) || []).length, 1);
  }));

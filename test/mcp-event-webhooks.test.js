// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as next } from "node:timers/promises";
import { turnEvent } from "../src/core/mcp-events.js";
import { createEventJournal } from "../src/services/mcp-event-journal.js";
import { createEventWebhooks } from "../src/services/mcp-event-webhooks.js";
import { mockTimers } from "./helpers/clock.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const url = "https://receiver.example.org/changes?a=4";
const name = "turn.settled";
const chatId = "abcd1234";
const projectId = "work";
const secret = (size = 32) => "whsec_" + randomBytes(size).toString("base64");
const request = () => ({ name, delivery: { mode: "webhook", url, secret: secret() } });
const remove = { name, delivery: { url } };
const settle = async () => { await next(); await next(); };

/** @typedef {import("../src/services/mcp-event-webhooks.js").WebhookPost} Post */
/** @param {import("node:test").TestContext} t */
function setup(t, capacity = 4096) {
  mockTimers(t.mock.timers, { apis: ["Date", "setTimeout"], now: 1800000000000 });
  const dir = mkdtempSync(join(tmpdir(), "filament-hook-"));
  const file = join(dir, "events.db");
  /** @type {{headers: Record<string,string>, body: string}[]} */
  const sent = [];
  const hidden = new Set();
  const io = {
    /** @type {Post} */
    post: async (to, signal, prepare) => {
      const message = prepare();
      if (message) sent.push(message);
      return 204;
    },
  };
  function open() {
    const journal = createEventJournal({
      file, capacity, projectAllowed: (p) => p === projectId,
      audience: (id) => hidden.has(id) ? null : { chatId: id, projectId, child: false },
      changed: (id, reason) => hooks.change(id, reason),
    });
    const hooks = createEventWebhooks({ read: journal.read, post: (...args) => io.post(...args) });
    return { journal, hooks, close() { hooks.close(); journal.close(); } };
  }
  let current = open();
  t.after(() => { current.close(); removeTreeSync(dir); });
  const selection = { chatId: null, projectId, events: [name], lifetimeMs: 3600000 };
  const make = () => {
    const draft = current.journal.prepare({ ...selection, callbackUrl: url });
    current.journal.activate(draft.grant.id);
    return draft;
  };
  const { grant, token } = make();
  return {
    grant, io, hidden, sent, make, selection,
    get hooks() { return current.hooks; }, get journal() { return current.journal; },
    restart() { current.close(); current = open(); return current.journal.authenticate(token); },
    capture: (/** @type {number} */ turn, id = chatId) => current.journal.capture(turnEvent(id, { turn })),
  };
}

test("only the exact approved callback, event and grant identify a renewable subscription", async (t) => {
  const f = setup(t);
  const { hooks, grant, journal } = f;
  const p = request();
  const plain = journal.prepare(f.selection);
  journal.activate(plain.grant.id);
  assert.throws(() => hooks.subscribe(plain.grant, p), /access/i);
  assert.throws(() => hooks.subscribe(grant, { ...p, name: "flow.changed" }), /access/i);
  assert.throws(() => hooks.subscribe(grant, { ...p, arguments: { project: "other" } }), /parameters/i);
  assert.throws(() => hooks.subscribe(grant, { ...p, id: "sub_1" }), /parameters/i);
  assert.throws(() => hooks.subscribe(grant, { ...p, delivery: { ...p.delivery, url: url + "1" } }), /access/i);
  assert.throws(() => hooks.subscribe(grant, { ...p, ttlMs: -1 }), /parameters/i);
  assert.throws(() => hooks.subscribe(grant, { ...p, ttlMs: 0 }), /parameters/i);
  assert.throws(() => hooks.subscribe(grant, { ...p, delivery: { ...p.delivery, mode: null } }), /parameters/i);
  for (const bad of [undefined, "bad", secret(23), secret(65), secret() + "!", secret(24) + "=="]) {
    assert.throws(() => hooks.subscribe(grant, { ...p, delivery: { ...p.delivery, secret: bad } }), /parameters/i);
  }
  assert.deepEqual(hooks.list(grant.id), []);
  const first = hooks.subscribe(grant, p);
  const second = f.make().grant;
  assert.notEqual(first.id, hooks.subscribe(second, p).id);
  const specific = hooks.subscribe(grant, { ...p, arguments: { chatId } });
  assert.notEqual(first.id, specific.id);
  const renewed = hooks.subscribe(grant, { ...p, ttlMs: 60000, arguments: {} });
  assert.equal(first.id, renewed.id);
  assert.equal(Date.parse(renewed.refreshBefore), Date.now() + 60000);
  assert.equal(hooks.list(grant.id).length, 2);
  const publicText = JSON.stringify([first, renewed, hooks.list(grant.id)]);
  assert.ok(!publicText.includes(p.delivery.secret) && !publicText.includes(url));
  assert.throws(() => hooks.unsubscribe(grant, { ...remove, id: first.id }), /parameters/i);
  hooks.unsubscribe(grant, remove);
  assert.throws(() => hooks.unsubscribe(grant, remove), /not found/i);
  assert.deepEqual(hooks.list(grant.id).map((s) => s.id), [specific.id]);
  journal.revoke(second.id);
  assert.deepEqual(hooks.list(second.id), []);
  f.capture(1);
  await settle();
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].headers["x-mcp-subscription-id"], specific.id);
});

test("restart drops signing keys and refresh replays the stable event once from the saved cursor", async (t) => {
  const f = setup(t);
  const p = request();
  const before = f.hooks.subscribe(f.grant, { ...p, ttlMs: null });
  assert.equal(Date.parse(before.refreshBefore), Date.now() + 300000);
  const grant = f.restart();
  assert.ok(grant);
  f.capture(1);
  f.capture(1);
  await settle();
  assert.equal(f.sent.length, 0);
  const { event } = f.journal.read(grant.id, name, { cursor: before.cursor }).events[0];
  const after = f.hooks.subscribe(grant, { ...p, cursor: before.cursor, ttlMs: 12000 });
  assert.equal(after.id, before.id);
  assert.equal(after.cursor, before.cursor);
  await settle();
  assert.equal(f.sent.length, 1);
  const received = JSON.parse(f.sent[0].body);
  assert.equal(received.eventId, event.eventId);
  const renewal = f.hooks.subscribe(grant, { ...p, cursor: before.cursor, ttlMs: 10000 });
  assert.equal(renewal.cursor, received.cursor);
  t.mock.timers.tick(10000);
  f.capture(2);
  await settle();
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.hooks.list(grant.id), []);
  f.hooks.subscribe(grant, { ...p, cursor: renewal.cursor });
  await settle();
  assert.deepEqual(f.sent.map((m) => JSON.parse(m.body).data.turn), [1, 2]);
});

/** @param {{headers: Record<string,string>, body: string}} message @param {string} key */
function signature(message, key) {
  const { headers, body } = message;
  const bytes = Buffer.from(key.slice(6), "base64");
  const signed = [headers["webhook-id"], headers["webhook-timestamp"], body].join(".");
  return "v1," + createHmac("sha256", bytes).update(signed).digest("base64");
}

test("a renewal during backoff preserves the watermark, message and retries with a fresh timestamp and keys", async (t) => {
  const f = setup(t);
  const p = request();
  const first = f.hooks.subscribe(f.grant, p);
  const send = f.io.post;
  f.io.post = async (...args) => { await send(...args); return 503; };
  f.capture(1);
  await settle();
  const [failed] = f.sent;
  assert.equal(failed.headers["webhook-signature"], signature(failed, p.delivery.secret));
  assert.equal(failed.headers["content-type"], "application/json");
  assert.match(failed.headers["webhook-id"], /^msg_[a-zA-Z0-9_-]+$/);
  assert.ok(!failed.headers["webhook-id"].includes(JSON.parse(failed.body).eventId));
  f.capture(2);
  const rotated = request();
  const refreshed = f.hooks.subscribe(f.grant, rotated);
  assert.equal(refreshed.cursor, first.cursor);
  assert.equal(refreshed.deliveryStatus.lastError, "http_5xx");
  assert.ok(refreshed.deliveryStatus.failedSince);
  f.io.post = send;
  t.mock.timers.tick(1999);
  await settle();
  assert.equal(f.sent.length, 1);
  t.mock.timers.tick(1);
  await settle();
  const [, retry, next] = f.sent;
  assert.equal(failed.body, retry.body);
  assert.equal(failed.headers["webhook-id"], retry.headers["webhook-id"]);
  assert.notEqual(failed.headers["webhook-timestamp"], retry.headers["webhook-timestamp"]);
  assert.equal(retry.headers["webhook-signature"], signature(retry, rotated.delivery.secret) + " " + signature(retry, p.delivery.secret));
  assert.equal(JSON.parse(next.body).data.turn, 2);
  assert.notEqual(next.headers["webhook-id"], retry.headers["webhook-id"]);
  assert.equal(f.hooks.subscribe(f.grant, rotated).cursor, JSON.parse(next.body).cursor);
  assert.equal(f.hooks.list(f.grant.id)[0].deliveryStatus.lastError, null);
  t.mock.timers.tick(30000);
  f.capture(3);
  await settle();
  assert.equal(f.sent[3].headers["webhook-signature"], signature(f.sent[3], rotated.delivery.secret));
});

test("stop retrying after the fourth failure, skip 410 and 413 immediately and continue to the next event", async (t) => {
  const f = setup(t);
  f.hooks.subscribe(f.grant, request());
  const responses = [500, 500, 500, 500, 410, 413, 200];
  const send = f.io.post;
  f.io.post = async (...args) => { await send(...args); return responses.shift() ?? 500; };
  for (let i = 1; i <= 4; i++) f.capture(i);
  await settle();
  for (const delay of [2000, 8000, 32000]) {
    t.mock.timers.tick(delay);
    await settle();
  }
  for (let i = 0; i < 3; i++) await next();
  assert.deepEqual(f.sent.map((m) => JSON.parse(m.body).data.turn), [1, 1, 1, 1, 2, 3, 4]);
  const sub = f.hooks.list(f.grant.id)[0];
  assert.equal(sub.abandoned, 3);
  assert.equal(sub.deliveryStatus.lastError, null);
});

test("a slow receiver sees a signed gap when retention overtakes a retry", async (t) => {
  const f = setup(t, 2);
  const p = request();
  f.hooks.subscribe(f.grant, p);
  const send = f.io.post;
  f.io.post = async (...args) => { await send(...args); return 500; };
  f.capture(1);
  await settle();
  f.capture(2);
  f.capture(3);
  f.io.post = send;
  t.mock.timers.tick(2000);
  await settle();
  await settle();
  const [, gap, two, three] = f.sent;
  assert.equal(JSON.parse(gap.body).type, "gap");
  assert.match(gap.headers["webhook-id"], /^msg_gap_/);
  assert.equal(gap.headers["webhook-signature"], signature(gap, p.delivery.secret));
  const replay = f.journal.read(f.grant.id, name, { cursor: JSON.parse(gap.body).cursor });
  assert.deepEqual(replay.events.map((e) => e.event.eventId), [two, three].map((m) => JSON.parse(m.body).eventId));
});

test("an in-flight send rechecks visibility after lookup and another visible chat still delivers", async (t) => {
  const f = setup(t);
  f.hooks.subscribe(f.grant, request());
  const send = f.io.post;
  f.io.post = async (...args) => {
    f.hidden.add(chatId);
    return send(...args);
  };
  f.capture(1);
  f.capture(2, "abcd5678");
  await settle();
  assert.equal(f.sent.length, 1);
  assert.equal(JSON.parse(f.sent[0].body).data.chatId, "abcd5678");
});

for (const reason of ["revoke", "unsubscribe", "shutdown", "expire"]) {
  test(reason + " stops work even while waiting for a connection", async (t) => {
    const f = setup(t);
    const p = request();
    f.hooks.subscribe(f.grant, { ...p, ttlMs: 10000 });
    const send = f.io.post;
    let cancelled = false;
    f.io.post = async (...args) => {
      if (reason === "revoke") f.journal.revoke(f.grant.id);
      if (reason === "unsubscribe") f.hooks.unsubscribe(f.grant, remove);
      if (reason === "shutdown") f.hooks.close();
      if (reason === "expire") t.mock.timers.tick(10000);
      cancelled = args[1].aborted;
      return send(...args);
    };
    f.capture(1);
    await settle();
    assert.equal(cancelled, true);
    assert.equal(f.sent.length, 0);
    assert.equal(f.hooks.list(f.grant.id).length, 0);
  });
}

test("limits are scoped to one grant and a renewal never consumes a second slot", (t) => {
  const f = setup(t);
  for (let i = 0; i < 8; i++) f.hooks.subscribe(f.grant, { ...request(), arguments: { chatId: "abcd123" + i } });
  const extra = { ...request(), arguments: { chatId: "abcd1238" } };
  assert.throws(() => f.hooks.subscribe(f.grant, extra), /too many/i);
  f.hooks.subscribe(f.grant, { ...request(), arguments: { chatId: "abcd1230" } });
  f.hooks.subscribe(f.make().grant, extra);
  assert.equal(f.hooks.list(f.grant.id).length, 8);
});

test("a moving retention floor cannot cancel the same gap on every connection", async (t) => {
  const f = setup(t, 2);
  f.hooks.subscribe(f.grant, request());
  let calls = 0;
  const send = f.io.post;
  f.io.post = async (...args) => {
    if (++calls < 5) f.capture(calls + 3);
    return send(...args);
  };
  for (let i = 1; i <= 3; i++) f.capture(i);
  await next();
  assert.equal(f.sent.length, 1);
  assert.equal(JSON.parse(f.sent[0].body).type, "gap");
  await settle();
  assert.ok(f.sent.length >= 2);
});

test("a tentative change of the next visible chat cannot give a retry a new message id", async (t) => {
  const f = setup(t);
  const send = f.io.post;
  f.hooks.subscribe(f.grant, request());
  f.io.post = async (...args) => { await send(...args); return 500; };
  f.capture(1);
  f.capture(2, "abcd5678");
  await settle();
  f.hidden.add(chatId);
  f.io.post = async (...args) => {
    f.hidden.delete(chatId);
    return send(...args);
  };
  t.mock.timers.tick(2000);
  await settle();
  assert.equal(f.sent[0].body, f.sent[1].body);
  assert.equal(f.sent[0].headers["webhook-id"], f.sent[1].headers["webhook-id"]);
});

test("the client can recover a lost refresh response that announced a gap", (t) => {
  const f = setup(t, 2);
  const p = request();
  const first = f.hooks.subscribe(f.grant, p);
  const renew = { ...p, cursor: first.cursor };
  for (let i = 1; i <= 3; i++) f.capture(i);
  const lost = f.hooks.subscribe(f.grant, renew);
  assert.ok(lost.truncated);
  const again = f.hooks.subscribe(f.grant, renew);
  assert.equal(again.cursor, lost.cursor);
  assert.ok(again.truncated);
  assert.equal(f.hooks.subscribe(f.grant, { ...p, cursor: again.cursor }).truncated, false);
});

test("cleanup from an expired lease cannot stop a replacement with the same id", async (t) => {
  const f = setup(t);
  const p = { ...request(), arguments: { chatId }, ttlMs: 1000 };
  const initial = f.hooks.subscribe(f.grant, p);
  const send = f.io.post;
  f.io.post = async (to, signal, prepare) => {
    f.hidden.add(chatId);
    try { prepare(); } finally {
      t.mock.timers.tick(1000);
      f.hidden.delete(chatId);
      f.io.post = send;
      f.hooks.subscribe(f.grant, p);
    }
    return 204;
  };
  f.capture(1);
  await settle();
  assert.equal(f.hooks.list(f.grant.id)[0]?.id, initial.id);
  f.capture(2);
  await settle();
  assert.equal(f.sent.length, 1);
});

test("a lease that expires during the final visibility check no longer signs", async (t) => {
  const f = setup(t);
  const now = Date.now();
  const read = f.journal.read;
  let advance = false;
  const hooks = createEventWebhooks({
    read: (...args) => {
      const page = read(...args);
      if (advance) t.mock.timers.setTime(now + 1001);
      return page;
    },
    post: async (...args) => { advance = true; return f.io.post(...args); },
  });
  t.after(() => hooks.close());
  hooks.subscribe(f.grant, { ...request(), ttlMs: 1000 });
  f.capture(1);
  await settle();
  assert.equal(f.sent.length, 0);
});

test("a project reader can cancel a chat subscription after the chat becomes hidden", async (t) => {
  const f = setup(t);
  const args = { chatId };
  f.hooks.subscribe(f.grant, { ...request(), arguments: args });
  await settle();
  f.hidden.add(chatId);
  f.hooks.unsubscribe(f.grant, { ...remove, arguments: args });
  f.hidden.delete(chatId);
  f.capture(1);
  await settle();
  assert.equal(f.sent.length, 0);
});

for (const action of ["list", "renew"]) {
  test(action + " retires an idle chat subscription that lost access", async (t) => {
    const f = setup(t);
    const p = { ...request(), arguments: { chatId } };
    f.hooks.subscribe(f.grant, p);
    await settle();
    f.hidden.add(chatId);
    if (action === "list") assert.deepEqual(f.hooks.list(f.grant.id), []);
    else assert.throws(() => f.hooks.subscribe(f.grant, p), /access/i);
    f.hidden.delete(chatId);
    f.capture(1);
    await settle();
    assert.equal(f.sent.length, 0);
  });
}

test("a failed handover to another chat cannot restart retries for the skipped chat", async (t) => {
  const f = setup(t);
  f.hooks.subscribe(f.grant, request());
  const send = f.io.post;
  f.io.post = async (...args) => { await send(...args); return 503; };
  f.capture(1);
  f.capture(2, "abcd5678");
  await settle();
  f.hidden.add(chatId);
  t.mock.timers.tick(2000);
  await settle();
  f.hidden.delete(chatId);
  t.mock.timers.tick(2000);
  await settle();
  assert.deepEqual(f.sent.map((m) => JSON.parse(m.body).data.turn), [1, 2, 2]);
  assert.equal(f.sent[1].headers["webhook-id"], f.sent[2].headers["webhook-id"]);
});

test("a renewal grants its lifetime after the final read", (t) => {
  const f = setup(t);
  const now = Date.now();
  let reads = 0;
  const hooks = createEventWebhooks({
    read: (...args) => {
      const page = f.journal.read(...args);
      if (++reads === 3) t.mock.timers.setTime(now + 1001);
      return page;
    },
    post: f.io.post,
  });
  t.after(() => hooks.close());
  const p = request();
  hooks.subscribe(f.grant, p);
  const refreshed = hooks.subscribe(f.grant, { ...p, ttlMs: 1000 });
  assert.equal(Date.parse(refreshed.refreshBefore), Date.now() + 1000);
  assert.equal(hooks.list(f.grant.id).length, 1);
});

test("a blocked redirect is distinct from a 4xx response and clears on success", async (t) => {
  const f = setup(t);
  const send = f.io.post;
  f.io.post = async (...args) => { await send(...args); return 307; };
  f.hooks.subscribe(f.grant, request());
  f.capture(1);
  await settle();
  const [status] = f.hooks.list(f.grant.id);
  assert.equal(status.deliveryStatus.lastError, "connection_refused");
  assert.equal(status.lastHttpStatus, 307);
  f.io.post = send;
  t.mock.timers.tick(2000);
  await settle();
  assert.equal(f.hooks.list(f.grant.id)[0].lastHttpStatus, undefined);
});

// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { mockTimers } from "./helpers/clock.js";
import { eventCallback, flowEvent, inputEvent, turnEvent } from "../src/core/mcp-events.js";
import { createEventJournal } from "../src/services/mcp-event-journal.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const projectId = "42c0ffee1234";
const chatId = "abcd1234";
const other = "efgh5678";
const name = "turn.settled";
const names = [name, "flow.changed", "input.needed", "input.resolved"];
const start = 1800000000000;

/** @param {import("node:test").TestContext} t */
function fixture(t, capacity = 10, retentionMs = 10000) {
  const dir = mkdtempSync(join(tmpdir(), "filament-events-"));
  const file = join(dir, "events.db");
  const state = { now: start, visible: true, child: false, projectId };
  const open = () => createEventJournal({
    file, capacity, retentionMs, now: () => state.now,
    projectAllowed: (id) => id === projectId,
    audience: (id) => state.visible ? { chatId: id, projectId: state.projectId, child: state.child } : null,
  });
  let journal = open();
  t.after(() => {
    journal.close();
    removeTreeSync(dir);
  });
  const scope = { projectId, chatId: null, events: names, expiresAt: start + 100000 };
  return {
    file, state, scope, get journal() { return journal; },
    restart() { journal.close(); journal = open(); return journal; },
  };
}

test("webhook consent is explicit, exact and survives restart without keeping the callback path", (t) => {
  const f = fixture(t);
  const pick = { chatId, projectId, events: [name], lifetimeMs: 3600000 };
  const callbackUrl = "https://hooks.example.org/events/receiver-A?channel=review";
  for (const bad of [null, 3, "", "//hooks.example.org", "https:///hooks.example.org", "http://hooks.example.org", "https://a@hooks.example.org", callbackUrl + "#", callbackUrl + "\n", callbackUrl + "\\"]) {
    assert.throws(() => f.journal.prepare({ ...pick, callbackUrl: bad }), /parameters/);
  }
  const plain = f.journal.prepare(pick);
  assert.equal(f.journal.activate(plain.grant.id)?.webhook, undefined);
  const made = f.journal.prepare({ ...pick, callbackUrl });
  assert.equal(f.journal.authenticate(made.token), null);
  assert.equal(made.grant.webhook?.origin, "https://hooks.example.org");
  assert.doesNotMatch(JSON.stringify(made.grant), /receiver-A|channel=review/);
  const approved = eventCallback(callbackUrl);
  assert.ok(approved);
  assert.notDeepEqual(eventCallback(callbackUrl + "s"), approved);
  assert.notDeepEqual(eventCallback(callbackUrl.replace("receiver-A", "receiver-B")), approved);
  assert.deepEqual(f.journal.activate(made.grant.id)?.webhook, approved);
  const journal = f.restart();
  assert.deepEqual(journal.authenticate(made.token)?.webhook, approved);
  assert.equal(journal.authenticate(plain.token)?.webhook, undefined);
  const db = new DatabaseSync(f.file, { readOnly: true });
  try {
    assert.doesNotMatch(JSON.stringify(db.prepare("SELECT scope FROM grants").all()), /receiver-A|channel=review/);
  } finally { db.close(); }
  journal.revoke(made.grant.id);
  assert.equal(journal.authenticate(made.token), null);
});

test("an unused reader creates no database and a grant can only read its own future events", (t) => {
  const { file, journal, scope, state } = fixture(t);
  assert.deepEqual(journal.list(), []);
  journal.capture(turnEvent(chatId, { turn: 1 }));
  assert.equal(existsSync(file), false);
  assert.throws(() => journal.issue({ ...scope, events: [] }));
  assert.throws(() => journal.issue({ ...scope, events: [name, "tool.output"] }));
  assert.throws(() => journal.issue({ ...scope, projectId: "none" }));
  assert.throws(() => journal.issue({ ...scope, expiresAt: state.now }));
  assert.throws(() => journal.issue({ ...scope, chatId, projectId: "another" }));
  const { grant, token } = journal.issue({ ...scope, events: [name] });
  assert.deepEqual(journal.list(), [grant]);
  assert.deepEqual(journal.authenticate(token), grant);
  assert.equal(journal.authenticate(grant.id), null);
  assert.equal(JSON.stringify(journal.list()).includes(token), false);
  assert.throws(() => journal.read(grant.id, "flow.changed"), /access/i);
  const first = journal.read(grant.id, name);
  assert.deepEqual(first.events, []);
  assert.ok(first.cursor && !first.truncated && !first.hasMore);
  journal.capture(turnEvent(chatId, { turn: 2 }));
  assert.equal(journal.read(grant.id, name, { cursor: null }).events.length, 0);
  assert.equal(journal.read(grant.id, name, { cursor: first.cursor }).events.length, 1);
  state.now = scope.expiresAt;
  assert.equal(journal.authenticate(token), null);
  assert.throws(() => journal.read(grant.id, name), /access/i);
  assert.deepEqual(journal.list(), []);
});

test("idle journals remove aged history and expired grants even without another request", (t) => {
  mockTimers(t.mock.timers, { apis: ["setInterval"] });
  const f = fixture(t);
  f.journal.issue(f.scope);
  f.journal.capture(turnEvent(chatId, { turn: 1 }));
  const db = new DatabaseSync(f.file, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM occurrences").get()?.n, 1);
    f.state.now += 60000;
    t.mock.timers.tick(60000);
    assert.equal(db.prepare("SELECT count(*) AS n FROM occurrences").get()?.n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM grants").get()?.n, 1);
    f.state.now += 60000;
    t.mock.timers.tick(60000);
    assert.equal(db.prepare("SELECT count(*) AS n FROM grants").get()?.n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM transitions").get()?.n, 0);
  } finally { db.close(); }
});

test("failure while saving one grant does not advance any grant or suppress a retry", (t) => {
  const f = fixture(t);
  const a = f.journal.issue(f.scope).grant;
  const b = f.journal.issue(f.scope).grant;
  const left = f.journal.read(a.id, name).cursor;
  const right = f.journal.read(b.id, name).cursor;
  const db = new DatabaseSync(f.file);
  const turn = turnEvent(chatId, { turn: 1 });
  try {
    db.exec(`CREATE TRIGGER abort_second BEFORE INSERT ON occurrences
      WHEN (SELECT COUNT(*) FROM occurrences) = 1 BEGIN SELECT RAISE(ABORT, 'second write'); END;`);
    assert.throws(() => f.journal.capture(turn), /second write/);
    db.exec("DROP TRIGGER abort_second");
  } finally { db.close(); }
  const journal = f.restart();
  assert.equal(journal.read(a.id, name).cursor, left);
  assert.equal(journal.read(b.id, name).cursor, right);
  journal.capture(turn);
  assert.equal(journal.read(a.id, name, { cursor: left }).events.length, 1);
  assert.equal(journal.read(b.id, name, { cursor: right }).events.length, 1);
});

test("two readers see the same occurrence and cannot exchange their cursors or widen a filter", (t) => {
  const f = fixture(t);
  const a = f.journal.issue(f.scope);
  const b = f.journal.issue({ ...f.scope, chatId });
  const args = { chatId };
  const head = f.journal.read(a.grant.id, name, { args }).cursor;
  const one = f.journal.read(b.grant.id, name).cursor;
  f.journal.capture(turnEvent(other, { turn: 1 }));
  f.journal.capture(turnEvent(chatId, { turn: 2 }));
  const journal = f.restart();
  assert.deepEqual(journal.authenticate(a.token), a.grant);
  const left = journal.read(a.grant.id, name, { args, cursor: head });
  const right = journal.read(b.grant.id, name, { cursor: one });
  assert.equal(left.events.length, 1);
  assert.deepEqual(left.events[0].event, right.events[0].event);
  assert.equal(left.events[0].cursor, left.cursor);
  assert.throws(() => journal.read(b.grant.id, name, { cursor: head }), /cursor/i);
  assert.throws(() => journal.read(a.grant.id, name, { cursor: head }), /cursor/i);
  assert.throws(() => journal.read(a.grant.id, name, { args, cursor: head + "x" }), /cursor/i);
  assert.throws(() => journal.read(a.grant.id, "flow.changed", { args, cursor: head }), /cursor/i);
  assert.throws(() => journal.read(b.grant.id, name, { args: { chatId: other } }), /access/i);
  assert.throws(() => journal.read(a.grant.id, name, { args: { projectId } }), /access/i);
  assert.ok(journal.revoke(b.grant.id));
  assert.equal(journal.authenticate(b.token), null);
  assert.throws(() => journal.read(b.grant.id, name, { cursor: one }), /access/i);
  const after = f.restart();
  assert.equal(after.authenticate(b.token), null);
  assert.deepEqual(after.read(a.grant.id, name, { args, cursor: head }), left);
});

test("a page preserves observation order through duplicate saves, equal timestamps, gaps and restart", (t) => {
  const f = fixture(t, 3);
  const id = f.journal.issue(f.scope).grant.id;
  const cursor = f.journal.read(id, name).cursor;
  for (const turn of [1, 2, 2, 3]) f.journal.capture(turnEvent(chatId, { turn }));
  const journal = f.restart();
  journal.capture(turnEvent(chatId, { turn: 3 }));
  const page = journal.read(id, name, { cursor, maxEvents: 2 });
  assert.deepEqual(page.events.map((e) => e.event.data), [1, 2].map((turn) => ({ chatId, turn, outcome: "done" })));
  assert.ok(page.hasMore && !page.truncated);
  const last = journal.read(id, name, { cursor: page.cursor });
  assert.equal(last.events.length, 1);
  assert.ok(!last.hasMore && !last.truncated);
  journal.capture(turnEvent(chatId, { turn: 4 }));
  const gap = journal.read(id, name, { cursor });
  assert.ok(gap.truncated && gap.hasMore);
  assert.deepEqual(gap.events, []);
  const retained = journal.read(id, name, { cursor: gap.cursor });
  assert.equal(retained.events.length, 3);
  assert.equal(retained.events[0].event.eventId, page.events[1].event.eventId);
  assert.equal(retained.truncated, false);
  assert.throws(() => journal.read(id, name, { maxEvents: 0 }));
  assert.throws(() => journal.read(id, name, { cursor: "", maxAgeMs: -1 }));
});

test("each distinct settled turn is recorded once, in arrival order even when numbers go backwards", (t) => {
  const { journal, scope } = fixture(t);
  const id = journal.issue(scope).grant.id;
  const cursor = journal.read(id, name).cursor;
  for (const turn of [3, 2, 3, 4, 2]) journal.capture(turnEvent(chatId, { turn }));
  const page = journal.read(id, name, { cursor });
  assert.deepEqual(page.events.map(({ event }) => event.data), [3, 2, 4].map((turn) => ({ chatId, turn, outcome: "done" })));
});

test("a clock rollback cannot advance a cursor past a committed occurrence", (t) => {
  const { journal, scope, state } = fixture(t);
  const id = journal.issue(scope).grant.id;
  const cursor = journal.read(id, name).cursor;
  state.now += 100;
  journal.capture(turnEvent(chatId, { turn: 1 }));
  state.now -= 50;
  const page = journal.read(id, name, { cursor });
  assert.equal(page.events.length, 1);
  state.now += 50;
  assert.equal(journal.read(id, name, { cursor: page.cursor }).events.length, 0);
});

test("moving out of scope invalidates transitions without disclosing the intermediate change", (t) => {
  const { journal, scope, state } = fixture(t);
  const id = journal.issue(scope).grant.id;
  const cursor = journal.read(id, "flow.changed").cursor;
  const running = flowEvent(chatId, { id: "fl-11112222", state: "running" });
  journal.capture(running);
  state.projectId = "elsewhere";
  journal.capture(flowEvent(chatId, { id: "fl-11112222", state: "holds" }));
  state.projectId = projectId;
  journal.capture(running);
  const page = journal.read(id, "flow.changed", { cursor });
  assert.deepEqual(page.events.map(({ event }) => event.data), [running?.data, running?.data]);
});

test("transition bookkeeping stays bounded per grant even with abandoned inputs and removed flows", (t) => {
  const f = fixture(t, 4);
  const id = f.journal.issue(f.scope).grant.id;
  for (let i = 0; i < 12; i++) {
    f.journal.capture(inputEvent(chatId, { id: String(i), open: true }));
    f.journal.capture(flowEvent(chatId, { id: "fl-" + String(i).padStart(8, "0"), state: "removed" }));
  }
  const db = new DatabaseSync(f.file, { readOnly: true });
  try {
    assert.ok(Number(db.prepare("SELECT COUNT(*) AS n FROM transitions").get()?.n) <= 4);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM occurrences").get()?.n, 4);
    const cursor = f.journal.read(id, "input.resolved").cursor;
    f.journal.capture(inputEvent(chatId, { id: "11", open: false }));
    assert.equal(f.journal.read(id, "input.resolved", { cursor }).events.length, 1);
  } finally { db.close(); }
});

test("changes to flows cannot evict an outstanding request for input", (t) => {
  const f = fixture(t, 2);
  const id = f.journal.issue(f.scope).grant.id;
  f.journal.capture(inputEvent(chatId, { id: "question", open: true }));
  for (let i = 0; i < 10; i++)
    f.journal.capture(flowEvent(chatId, { id: "fl-" + String(i).padStart(8, "0"), state: "removed" }));
  const journal = f.restart();
  const cursor = journal.read(id, "input.resolved").cursor;
  journal.capture(inputEvent(chatId, { id: "question", open: false }));
  assert.equal(journal.read(id, "input.resolved", { cursor }).events.length, 1);
});

test("flow changes cannot evict a reply that still needs recovery", (t) => {
  const f = fixture(t, 2);
  const id = f.journal.issue(f.scope).grant.id;
  const ask = inputEvent(chatId, { id: "question", open: true });
  f.journal.capture(ask);
  f.journal.capture(inputEvent(chatId, { id: "question", open: false }), "replying");
  for (let i = 0; i < 5; i++)
    f.journal.capture(flowEvent(chatId, { id: "fl-" + String(i).padStart(8, "0"), state: "removed" }));
  const journal = f.restart();
  const cursor = journal.read(id, "input.needed").cursor;
  journal.capture(ask, "recover");
  assert.equal(journal.read(id, "input.needed", { cursor }).events.length, 1);
});

test("more simultaneous questions than the bound signal a resolution gap if an unknown one closes", (t) => {
  const f = fixture(t, 2);
  const id = f.journal.issue(f.scope).grant.id;
  for (const question of ["one", "two", "three"]) f.journal.capture(inputEvent(chatId, { id: question, open: true }));
  const journal = f.restart();
  const cursor = journal.read(id, "input.resolved").cursor;
  const turns = journal.read(id, name).cursor;
  journal.capture(inputEvent(chatId, { id: "one", open: false }));
  const gap = journal.read(id, "input.resolved", { cursor });
  assert.ok(gap.truncated);
  assert.deepEqual(gap.events, []);
  assert.notEqual(gap.cursor, cursor);
  assert.equal(journal.read(id, name, { cursor: turns }).truncated, false);
  journal.capture(inputEvent(chatId, { id: "three", open: false }));
  const resumed = journal.read(id, "input.resolved", { cursor: gap.cursor });
  assert.equal(resumed.truncated, false);
  assert.equal(resumed.events.length, 1);
});

test("age bounds return a fresh position, including when the entire history expired", (t) => {
  const { journal, scope, state } = fixture(t, 6, 200);
  const id = journal.issue(scope).grant.id;
  const cursor = journal.read(id, name).cursor;
  journal.capture(turnEvent(chatId, { turn: 1 }));
  state.now += 100;
  journal.capture(turnEvent(chatId, { turn: 2 }));
  const gap = journal.read(id, name, { cursor, maxAgeMs: 50 });
  assert.ok(gap.truncated && gap.hasMore);
  assert.equal(journal.read(id, name, { cursor: gap.cursor, maxAgeMs: 50 }).events.length, 1);
  state.now += 201;
  const empty = journal.read(id, name, { cursor: gap.cursor });
  assert.ok(empty.truncated && !empty.hasMore);
  assert.deepEqual(empty.events, []);
  assert.equal(journal.read(id, name, { cursor: empty.cursor }).truncated, false);
});

test("visibility is required at both ends and a project filter cannot opt into a child", (t) => {
  const { journal, scope, state } = fixture(t);
  const id = journal.issue(scope).grant.id;
  const cursor = journal.read(id, name).cursor;
  state.child = true;
  assert.throws(() => journal.read(id, name, { args: { chatId } }), /access/i);
  const single = journal.issue({ ...scope, chatId }).grant.id;
  const explicit = journal.read(single, name).cursor;
  journal.capture(turnEvent(chatId, { turn: 1 }));
  assert.equal(journal.read(single, name, { cursor: explicit }).events.length, 1);
  state.child = false;
  state.projectId = "elsewhere";
  journal.capture(turnEvent(chatId, { turn: 2 }));
  assert.throws(() => journal.read(single, name), /access/i);
  state.projectId = projectId;
  state.visible = false;
  journal.capture(turnEvent(chatId, { turn: 3 }));
  state.visible = true;
  journal.capture(turnEvent(chatId, { turn: 4 }));
  assert.equal(journal.read(id, name, { cursor }).events.length, 1);
  state.visible = false;
  const denied = journal.read(id, name, { cursor });
  assert.equal(denied.events.length, 0);
  assert.equal(denied.hasMore, false);
  assert.throws(() => journal.read(single, name), /access/i);
});

test("open inputs and flow changes survive restart independently of replay history", (t) => {
  const f = fixture(t);
  const id = f.journal.issue({ ...f.scope, events: ["input.resolved", "flow.changed"] }).grant.id;
  const cursor = f.journal.read(id, "input.resolved").cursor;
  const flow = f.journal.read(id, "flow.changed").cursor;
  const ask = { id: "not public", open: true };
  const running = flowEvent(chatId, { id: "fl-11112222", state: "running" });
  f.journal.capture(inputEvent(chatId, { ...ask, open: false }));
  f.journal.capture(inputEvent(chatId, ask));
  f.journal.capture(running);
  const journal = f.restart();
  journal.capture(running);
  for (let i = 0; i < 2; i++) journal.capture(inputEvent(chatId, { ...ask, open: false }));
  journal.capture(flowEvent(chatId, { id: "fl-11112222", state: "cut" }));
  assert.equal(journal.read(id, "input.resolved", { cursor }).events.length, 1);
  assert.equal(journal.read(id, "flow.changed", { cursor: flow }).events.length, 2);
  const db = new DatabaseSync(f.file, { readOnly: true });
  try {
    const saved = db.prepare("SELECT * FROM occurrences").all();
    assert.equal(saved.length, 3);
    assert.doesNotMatch(JSON.stringify(saved), /not public|input.needed/);
    journal.revoke(id);
    assert.equal(db.prepare("SELECT count(*) AS n FROM occurrences").get()?.n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM transitions").get()?.n, 0);
  } finally { db.close(); }
});

test("a moving retention floor cannot trap a reader in empty gap pages", (t) => {
  const { journal, scope } = fixture(t, 3);
  const id = journal.issue(scope).grant.id;
  let cursor = journal.read(id, name).cursor;
  for (let turn = 1; turn <= 4; turn++) journal.capture(turnEvent(chatId, { turn }));
  for (let attempt = 0; attempt < 3; attempt++) {
    const page = journal.read(id, name, { cursor });
    if (page.events.length) {
      assert.ok(!page.truncated);
      assert.deepEqual(page.events.at(-1)?.event.data, { chatId, turn: 4 + attempt, outcome: "done" });
      return;
    }
    assert.ok(page.truncated);
    cursor = page.cursor;
    journal.capture(turnEvent(chatId, { turn: 5 + attempt }));
  }
  assert.fail("no retained turn reached the reader");
});

for (const burst of [3, 4]) test(`a second gap recovers with ${burst} writes per poll in a four-entry journal`, (t) => {
  const { journal, scope } = fixture(t, 4);
  const id = journal.issue(scope).grant.id;
  let cursor = journal.read(id, name).cursor;
  let turn = 0;
  function write(count) {
    for (let i = 0; i < count; i++) journal.capture(turnEvent(chatId, { turn: ++turn }));
  }
  write(5);
  for (let i = 0; i < 2; i++) {
    const gap = journal.read(id, name, { cursor });
    assert.ok(gap.truncated);
    assert.deepEqual(gap.events, []);
    cursor = gap.cursor;
    write(burst);
  }
  const page = journal.read(id, name, { cursor });
  assert.equal(page.truncated, false);
  assert.deepEqual(page.events.map(({ event }) => event.data),
    Array.from({ length: burst }, (_, i) => ({ chatId, turn: turn - burst + i + 1, outcome: "done" })));
});

test("a retry changing a turn's outcome survives restart, with duplicate notifications suppressed", (t) => {
  const f = fixture(t);
  const id = f.journal.issue(f.scope).grant.id;
  const cursor = f.journal.read(id, name).cursor;
  for (const failed of [true, true]) f.journal.capture(turnEvent(chatId, { turn: 3, failed }));
  const journal = f.restart();
  for (const failed of [false, false]) journal.capture(turnEvent(chatId, { turn: 3, failed }));
  const seen = journal.read(id, name, { cursor }).events;
  assert.deepEqual(seen.map((item) => item.event.data), ["failed", "done"].map((outcome) => ({ chatId, turn: 3, outcome })));
  assert.notEqual(seen[0].event.eventId, seen[1].event.eventId);
});

test("an uncopied token cannot read, collect events, outlive its deadline or follow a chat between projects", (t) => {
  const f = fixture(t);
  const { journal, state, file } = f;
  const scope = { projectId, chatId, events: names, lifetimeMs: 3600000 };
  const first = journal.prepare(scope);
  journal.capture(turnEvent(chatId, { turn: 1 }));
  assert.equal(journal.authenticate(first.token), null);
  assert.equal(existsSync(file), false);
  state.projectId = "elsewhere";
  assert.throws(() => journal.activate(first.grant.id), /access/i);
  state.projectId = projectId;
  assert.equal(journal.activate(first.grant.id), null);
  const late = journal.prepare(scope);
  state.now = late.activateBy;
  assert.equal(journal.activate(late.grant.id), null);
  assert.equal(existsSync(file), false);
  const next = journal.prepare(scope);
  const after = f.restart();
  assert.equal(after.activate(next.grant.id), null);
  assert.equal(after.authenticate(next.token), null);
  const done = after.prepare(scope);
  state.now += 240000;
  const active = after.activate(done.grant.id);
  assert.ok(active && active.id === done.grant.id);
  assert.equal(active.issuedAt, state.now);
  assert.equal(active.expiresAt, state.now + 3600000);
  assert.deepEqual(after.authenticate(done.token), active);
  assert.deepEqual(after.activate(active.id), active);
  assert.equal(after.list().length, 1);
  assert.ok(after.revoke(active.id));
  assert.equal(after.activate(active.id), null);
});

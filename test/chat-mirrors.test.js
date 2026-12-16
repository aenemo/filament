// @ts-check
// A chat's knobs mirrored onto its row (session-settings.js `MIRRORS`; X10 of 12-16, the owner's words: "i was trying
// to Pin your chat and tried many times but it is not pinning"): the row's flags are what the chat's own layer says on
// every path that makes or writes a chat — a fork starts without its source's pin, archive and unread marks and name —,
// and a file 0.9.93 wrote with the two apart is brought to one as it opens.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { Archive } from "../src/services/memory/archive.js";
import { MIRRORS, flagsOf } from "../src/services/session-settings.js";
import { removeTree } from "../src/files/remove-tree.js";
import { countedUpstream } from "./helpers/counted-upstream.js";
import { startApp, anthropicReply } from "./helpers/app.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** The row's flags a layer decides. */
const FLAGS = MIRRORS.flatMap((m) => ("meta" in m ? [m.meta] : []));
const dir = mkdtempSync(join(tmpdir(), "filament-mirrors-"));
let seq = 0;
/** @type {Archive[]} */
const opened = [];
let clock = 1_758_000_000_000;
const now = () => (clock += 1000);
/** @param {string} [file] */
const open = (file = join(dir, `m${++seq}.db`)) => {
  const a = new Archive({ file, now });
  opened.push(a);
  return a;
};
after(async () => {
  for (const a of opened) a.close();
  await removeTree(dir, { tries: 10 });
});

/** @param {string} text */
const user = (text) => ({ role: "user", content: [{ type: "text", text }] });
/** A finished turn. @param {Archive} a @param {string} chainId @param {string} text */
function turn(a, chainId, text) {
  const req = `r${++seq}`;
  const { turnId } = a.beginTurn(chainId, { requestId: req, model: "m", upstream: "u", userMessage: user(text) });
  a.finishTurn(turnId, { finalMessage: { role: "assistant", content: [{ type: "text", text: `on ${text}` }] }, requestId: `${req}c` });
  return turnId;
}
/** The row's flags that are set. @param {Archive} a @param {string} id */
const flagsSet = (a, id) => Object.fromEntries(Object.entries(a.metaOf(id, FLAGS) || {}).filter(([, v]) => v));
/** Every chat of the archive whose row and layer say two things of a flag, with what each says. @param {Archive} a */
const apart = (a) =>
  a.chainIds().flatMap((id) => {
    const want = flagsOf(a.chainSettings(id));
    const had = a.metaOf(id, FLAGS) || {};
    const off = FLAGS.filter((k) => !!had[k] !== !!want[k]);
    return off.length ? [`${id}: ${off.map((k) => `${k} in the layer ${!!want[k]}, in the row ${!!had[k]}`).join("; ")}`] : [];
  });
/** A chat of two turns whose layer pins, archives, marks unread, names and mutes it. @param {Archive} a @param {string} key */
function marked(a, key) {
  const c = a.chainForKey(key, { cwd: "C:\\proj", client: "test", model: "m" });
  turn(a, c.id, "one");
  turn(a, c.id, "two");
  a.setChainSettings(c.id, { display: { pinned: true, archived: true, unread: true, title: "Mine" }, memory: { enabled: false }, context: { strategy: "fold" } });
  // Its name's column, as the settings writer's change of display.title writes it (memory/index.js `#mirrorSession`).
  a.setTitle(c.id, "Mine");
  return c.id;
}

describe("the archive keeps a chat's row with its layer", () => {
  // (fails before: yes — X10: forkChain copied the layer whole and built the row's meta from a list of its own, so the
  // fork's layer said pinned, archived and unread and its row none of them, and a press of Pin, already true in the
  // layer, changed nothing; the source's own row took no flag from a layer written but through the settings writer)
  test("a fork of a pinned, archived, unread, named and muted chat starts unpinned, unarchived and read, with its source's other choices: its layer and row say so alike", () => {
    const a = open();
    const src = marked(a, "h:src");
    assert.deepEqual(flagsSet(a, src), { pinned: true, archived: true, unread: true, muted: true }, "the source's row says what its layer does");
    const f = a.forkChain(src, { atTurn: 2, key: "h:fork" });
    assert.ok(!f.error, f.error);
    assert.deepEqual(a.chainSettings(f.id), { memory: { enabled: false }, context: { strategy: "fold" } }, "its layer: the source's choices, not its pin, marks or name");
    assert.deepEqual(flagsSet(a, f.id), { muted: true }, "its row: muted as its layer says, and nothing more");
    assert.equal(a.getChain(f.id).title, "Mine (fork at turn 2)", "named as a fork of it, a name of its own");
    assert.deepEqual(apart(a), []);
  });

  // (fails before: yes — a layer written but through the settings writer left the row as it was: a move's settings, a
  // line's fork, a fork of a fork)
  test("every writer of a layer writes the row's flags with it: a set and a clear, a move's settings, a line's fork, a fork of a fork", () => {
    const a = open();
    const c = a.chainForKey("h:plain", { cwd: "C:\\proj", client: "test", model: "m" });
    turn(a, c.id, "one");
    a.setChainSettings(c.id, { display: { pinned: true } });
    assert.deepEqual(flagsSet(a, c.id), { pinned: true });
    a.setChainSettings(c.id, { display: { unread: true } });
    assert.deepEqual(flagsSet(a, c.id), { unread: true }, "a layer replaced whole: the pin it no longer holds goes");
    a.setChainSettings(c.id, null);
    assert.deepEqual(flagsSet(a, c.id), {});
    const p = a.ensureProject("C:\\elsewhere").id;
    const moved = a.moveChain(c.id, p, { settings: { display: { archived: true } } });
    assert.ok(!moved.error, moved.error);
    assert.deepEqual(flagsSet(a, c.id), { archived: true }, "a move to another project writes its settings through the same door");
    const lines = marked(a, "h:lines");
    turn(a, lines, "three, on the line");
    const three = a.getTurns(lines).find((/** @type {any} */ x) => x.n === 3);
    a.mergeTurnMeta(three.id, { rewound: { line: "L1", by: "test", at: now() } });
    const line = a.forkLine(lines, "L1");
    assert.ok(!line.error, line.error);
    assert.deepEqual([a.chainSettings(line.id), flagsSet(a, line.id)], [{ memory: { enabled: false }, context: { strategy: "fold" } }, { muted: true }], "a rewound line opened as a chat is a fork");
    const again = a.forkChain(line.id, { atTurn: 1, key: "h:again" });
    assert.deepEqual(flagsSet(a, again.id), { muted: true });
    assert.deepEqual(apart(a), []);
  });

  // (fails before: yes — 0.9.93 wrote forks whose layer held their source's pin and marks, and side chats archived
  // with their chat in the row alone: nothing brought either to one)
  test("a file whose layers and rows say two things is brought to one once as it opens: a mark to what the row showed, memory's switch to the layer", () => {
    const file = join(dir, "old.db");
    const a = open(file);
    const fork = a.chainForKey("h:old-fork", { cwd: "C:\\proj", client: "test", model: "m" });
    const side = a.chainForKey("h:old-side", { cwd: "C:\\proj", client: "test", model: "m" });
    const quiet = a.chainForKey("h:old-quiet", { cwd: "C:\\proj", client: "test", model: "m" });
    const agree = a.chainForKey("h:agree", { cwd: "C:\\proj", client: "test", model: "m" });
    a.setChainSettings(agree.id, { display: { pinned: true }, context: { strategy: "fold" } });
    // As 0.9.93 left them: the layers and rows written apart.
    const raw = (/** @type {string} */ id, /** @type {any} */ settings, /** @type {any} */ meta) =>
      a.db.prepare("UPDATE chains SET settings_json = ?, meta_json = ? WHERE id = ?").run(settings ? JSON.stringify(settings) : null, JSON.stringify(meta), id);
    raw(fork.id, { display: { pinned: true, archived: true, unread: true }, context: { strategy: "fold" } }, { fork: { from: agree.id, atTurn: 1 } });
    raw(side.id, null, { archived: true });
    raw(quiet.id, { memory: { enabled: false } }, { native: true });
    a.schemaMetaSet("mirrorsAligned", 0);
    a.close();
    const b = open(file);
    assert.deepEqual([b.chainSettings(fork.id), flagsSet(b, fork.id)], [{ context: { strategy: "fold" } }, {}], "the fork as its row showed it: unpinned, unarchived, read");
    assert.deepEqual([b.chainSettings(side.id), flagsSet(b, side.id)], [{ display: { archived: true } }, { archived: true }], "the side chat archived, as its row had it");
    assert.deepEqual([b.chainSettings(quiet.id), flagsSet(b, quiet.id)], [{ memory: { enabled: false } }, { muted: true }], "muted, as its layer says its turns went");
    assert.deepEqual([b.chainSettings(agree.id), flagsSet(b, agree.id)], [{ display: { pinned: true }, context: { strategy: "fold" } }, { pinned: true }], "one that agreed, as it was");
    assert.deepEqual(apart(b), []);
    assert.equal(b.schemaMetaGet("mirrorsAligned"), 1);
    // Once: a later disagreement is no file of 0.9.93's — the review of 816e892fd's mutation M5, the mark dropped, read
    // the row alone, which a mark's walk leaves as it was. Each way of the walk is read here.
    b.db.prepare("UPDATE chains SET meta_json = ? WHERE id = ?").run(JSON.stringify({ pinned: true }), side.id);
    b.db.prepare("UPDATE chains SET meta_json = ? WHERE id = ?").run(JSON.stringify({ native: true }), quiet.id);
    b.close();
    const c = open(file);
    assert.deepEqual([c.chainSettings(side.id), flagsSet(c, side.id)], [{ display: { archived: true } }, { pinned: true }], "a mark's layer not written from its row again");
    assert.deepEqual([c.chainSettings(quiet.id), flagsSet(c, quiet.id)], [{ memory: { enabled: false } }, {}], "memory's row not written from its layer again");
  });
});

// A layer is written by the archive alone, and the row's flags only where it writes one: a path that writes either on
// its own is one a new chat could take apart.
describe("ratchet: no writer of a chat's layer or flags but the archive's", () => {
  /** @param {string} d @returns {string[]} */
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "vendor" ? [] : walk(join(d, e.name))) : /\.m?js$/.test(e.name) ? [join(d, e.name)] : []));
  const files = walk(join(ROOT, "src")).map((f) => ({ name: relative(ROOT, f).split("\\").join("/"), text: readFileSync(f, "utf8") }));

  test("a chain's settings_json is written in the archive's setChainSettings and forkChain alone", () => {
    const writes = files.flatMap((f) =>
      [...f.text.matchAll(/UPDATE\s+chains\s+SET[^"'`]*\bsettings_json\b|INSERT\s+(?:OR\s+\w+\s+)?INTO\s+chains\s*\([^)]*\bsettings_json\b/g)].map((m) => {
        const before = f.text.slice(0, m.index);
        const fn = [...before.matchAll(/^ {2}(?:#)?([A-Za-z]\w*)\([^)]*\)\s*\{$/gm)].at(-1)?.[1] || "?";
        return `${f.name} ${fn}`;
      }),
    );
    assert.deepEqual(writes.sort(), ["src/services/memory/archive.js forkChain", "src/services/memory/archive.js setChainSettings"]);
  });

  // A meta write names a flag as a key of the patch it merges (`mergeMeta(id, { pinned: … })`, `setMeta`), or as what its
  // change sets or deletes on the meta it is handed (`updateMeta(id, (m) => { m.pinned = … })`).
  test("a row's mirrored flag is written by no meta write of its own", () => {
    /** @param {import("typescript").Node} n @param {import("typescript").SourceFile} sf */
    const named = (n, sf) => FLAGS.includes(n.getText(sf).replace(/^["']|["']$/g, ""));
    const found = files.flatMap((f) => {
      const sf = ts.createSourceFile(f.name, f.text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
      /** @type {string[]} */
      const at = [];
      const visit = (/** @type {import("typescript").Node} */ n) => {
        if (ts.isCallExpression(n)) {
          const callee = n.expression;
          const fn = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";
          const arg = n.arguments[1];
          const keyed = (fn === "mergeMeta" || fn === "setMeta") && arg && ts.isObjectLiteralExpression(arg) && arg.properties.some((p) => !!p.name && named(p.name, sf));
          /** The meta an updateMeta's change is handed, and whether the change sets or deletes a flag on it. */
          const meta = fn === "updateMeta" && arg && (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) ? arg.parameters[0]?.name.getText(sf) : null;
          let changed = false;
          const inChange = (/** @type {import("typescript").Node} */ x) => {
            const target = ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken ? x.left : ts.isDeleteExpression(x) ? x.expression : null;
            if (target && ts.isPropertyAccessExpression(target) && target.expression.getText(sf) === meta && named(target.name, sf)) changed = true;
            ts.forEachChild(x, inChange);
          };
          if (meta && arg) inChange(arg);
          if (keyed || changed) at.push(`${f.name}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
      return at;
    });
    assert.deepEqual(found, [], "each flag follows its layer (archive.js `#mirrorFlags`): write the layer");
  });
});

describe("through the app: every path that makes a chat leaves its row and layer agreeing", () => {
  /** @type {Awaited<ReturnType<typeof countedUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-mirrors-app-"));
    up = await countedUpstream(async () => anthropicReply("done", { model: "brain-model" }));
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await up?.close();
    await removeTree(root, { tries: 10 });
  });
  /** @param {string} path @param {any} [body] @param {string} [method] */
  const call = async (path, body = undefined, method = body === undefined ? "GET" : "POST") => {
    const r = await shim.api(path, { method, ...(body === undefined ? {} : { body }) });
    const text = await r.text();
    assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  /** @param {any} body */
  const create = async (body) => (await call("/api/sessions", { cwd: root, model: "brain-model", ...body })).id;
  /** @param {string} id @param {string} content */
  const send = (id, content) => call(`/api/sessions/${encodeURIComponent(id)}/turns`, { content, stream: false });
  /** Whether the chat's row is pinned, as the lists read it. @param {string} id */
  const pinned = async (id) => (await call(`/api/sessions/${encodeURIComponent(id)}/goal`)).pinned;
  const archive = () => /** @type {any} */ (shim.app).memory.archive;

  // (fails before: yes — X10 live: the fork of a pinned chat drew unpinned, its layer said pinned, and Pin, sent as
  // pinned, was a write of nothing)
  test("the fork of a pinned chat starts unpinned, and Pin pins it: in its row and its settings alike", async () => {
    const id = await create({ title: "pinned source", settings: { display: { pinned: true } } });
    await send(id, "first");
    assert.equal(await pinned(id), true);
    const fork = (await call(`/api/sessions/${encodeURIComponent(id)}/fork`, { atTurn: 1 })).chainId;
    assert.equal(await pinned(fork), false, "the fork's row: unpinned");
    assert.equal((await call(`/api/sessions/${encodeURIComponent(fork)}/settings`)).flat["display.pinned"], false, "and its settings say so");
    const r = await call(`/api/sessions/${encodeURIComponent(fork)}/settings`, { patch: { display: { pinned: true } } }, "PATCH");
    assert.equal(r.flat["display.pinned"], true);
    assert.equal(await pinned(fork), true, "a press of Pin pins it");
    assert.equal(await pinned(id), true, "its source as it was");
  });

  // (fails before: yes — a fork under the project's settings alone kept its source's muted row; the side chats a chat
  // archives went in their row alone)
  test("create, thread, fork under either layer and replay: no chat of the archive is left with its row apart from its layer", async () => {
    const id = await create({ title: "source", settings: { display: { pinned: true, unread: true }, memory: { enabled: false } } });
    await send(id, "first");
    await send(id, "second");
    // A thread its agent starts is made as app/threads.js makes one.
    /** @type {any} */ (shim.app).sessions.create({ cwd: root, model: "brain-model", title: "a thread", thread: id, settings: { display: { pinned: true } } });
    await call(`/api/sessions/${encodeURIComponent(id)}/fork`, { atTurn: 1 });
    const bare = (await call(`/api/sessions/${encodeURIComponent(id)}/fork`, { atTurn: 2, settings: "project" })).chainId;
    assert.deepEqual(flagsSet(archive(), bare), {}, "a fork under the project's settings alone: no muted row its layer does not hold");
    const replay = await call(`/api/sessions/${encodeURIComponent(id)}/replay-compare`, { settings: { memory: { enabled: true } }, turns: 1 });
    for (let i = 0; i < 200; i++) {
      const run = await call(`/api/runs/${encodeURIComponent(replay.runId)}`);
      if ((run?.status || run?.run?.status) !== "running") break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await call(`/api/sessions/${encodeURIComponent(id)}/settings`, { patch: { display: { archived: true } } }, "PATCH");
    assert.deepEqual(apart(archive()), []);
  });

  // (fails before: no — held, and nothing held it: the review of 816e892fd's mutation M12. No chat is made beside another
  // any more, Teams having given way to orchestrators, but an archive keeps those made before)
  test("a chat an older Filament made beside another goes to the archive with it and comes back with it, its row and layer alike", async () => {
    const main = await create({ title: "the chat" });
    const team = await create({ title: "its team" });
    archive().link(team, main, "beside");
    const archivedNow = async () => [!!archive().metaOf(team, ["archived"])?.archived, (await call(`/api/sessions/${encodeURIComponent(team)}/settings`)).flat["display.archived"]];
    await call(`/api/sessions/${encodeURIComponent(main)}/settings`, { patch: { display: { archived: true } } }, "PATCH");
    assert.deepEqual(await archivedNow(), [true, true]);
    await call(`/api/sessions/${encodeURIComponent(main)}/settings`, { unset: ["display.archived"] }, "PATCH");
    assert.deepEqual(await archivedNow(), [false, false]);
    assert.deepEqual(apart(archive()), []);
  });
});

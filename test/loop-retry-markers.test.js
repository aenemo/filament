// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { invalidAt, reply, signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";

const marks = body => body.messages.flatMap((m, i) => m.content?.some?.(b => b.cache_control) ? [i] : []);
const error = (status, message) => ({ status, json: { type: "error", error: { type: status === 429 ? "rate_limit_error" : "invalid_request_error", message } } });

test("a settings change marks the user before the first retired signature, even after unsigned messages", () => wireChat({
  strict: true, settings: { model: { thinking: { keepInHistory: true } } },
  answer: (body, n) => n === 1 ? reply([text()]) : signed(body, n < 6 ? use("r" + n) : text()),
}, async chat => {
  await chat.send("first");
  await chat.send("read");
  const sent = await chat.send("continue", { settingsPatch: { loop: { tools: { bash: false } } }, sendAsIs: true });
  const change = ticks(chat).at(-1).promptChecks[0].changes.find(c => c.at.startsWith("messages."));
  assert.match(change.at, /^messages\.3\./);
  assert.equal(change.event, "settings");
  assert.ok(marks(sent).includes(2), "expected a marker at message 2, got " + marks(sent));
}));

for (const results of ["line", "status", "view"]) test("a " + results + " change after twelve reads marks the last user message before it", () => {
  const view = results === "view";
  const path = "a".repeat(68) + ".txt";
  let reads = 0;
  return wireChat({
    strict: true,
    settings: { context: { results: view ? "keep" : results } },
    answer: (b, n) => signed(b, reads-- > 0 ? use("r" + n, "read", { path: n === 1 ? path : "a.txt" }) : text()),
  }, async chat => {
    writeFileSync(join(chat.root, path), "a b c d e f g h i j k l m n o p q r s t u v w x y z\n".repeat(results === "line" ? 1200 : 1));
    if (view) {
      reads = 1;
      await chat.send("first");
      chat.archive.mergeTurnMeta(chat.archive.getTurns(chat.id)[0].id, { compacted: { shape: "fold" } });
      chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: null, method: "fold", kind: "autofit", window: "harness" });
    }
    reads = 12;
    await chat.send("read twelve times");
    const start = chat.rounds.length;
    const body = await chat.send("next", view ? { settingsPatch: { context: { view: { stubChars: 60 } } }, sendAsIs: true } : {});
    assert.equal(chat.rounds.length, start + 1, "one request reached the provider");
    assert.ok(body.messages.length > 24);
    const check = ticks(chat)[start].promptChecks[0];
    const change = check.changes[0];
    assert.equal(change?.event, view ? "view" : "results");
    assert.match(change.at, view ? /^messages\.1\./ : /^messages\.2\./);
    assert.ok(marks(body).includes(0), "expected a marker at message 0, got " + marks(body));
    assert.equal(invalidAt(body), -1);
  });
});

for (const status of [429, 503, 400]) test("the first round keeps its earlier cache marker when retrying a " + status, () => wireChat({
  strict: true,
  settings: { model: { thinking: { keepInHistory: false } } },
  answer: (b, n) => {
    if (n === 5) return error(status, status === 400 ? "invalid image" : "try again");
    if (n === 2) return signed(b, use("two", "read", { path: status === 400 ? "shot.png" : "a.txt" }));
    if (n === 3) return signed(b, use("three"));
    return signed(b, text());
  },
}, async chat => {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  writeFileSync(join(chat.root, "shot.png"), Buffer.concat([png, Buffer.alloc(80, 7)]));
  await chat.send("first");
  await chat.send("second");
  const retry = await chat.send("third");
  assert.equal(chat.rounds.length, 6);
  const attempt = chat.rounds[4];
  assert.deepEqual(marks(attempt), [2, 6, 8]);
  assert.deepEqual(marks(retry), marks(attempt));
  if (status === 400) {
    assert.equal(attempt.messages[4].content[0].content[1].type, "image");
    assert.match(JSON.stringify(retry.messages[4]), /the image was not sent/);
    assert.deepEqual(retry.messages.slice(0, 4), attempt.messages.slice(0, 4));
  } else assert.equal(JSON.stringify(retry), JSON.stringify(attempt));
  assert.equal(invalidAt(retry), -1);
  assert.equal(ticks(chat).at(-1).promptChecks.at(-1).unexplained, 0);
}));

for (const drift of [false, true]) test("a fold before the first request of a continued turn starts at its work" + (drift ? " even if an earlier message changed" : ""), () => wireChat({
  strict: !drift,
  settings: { context: { compaction: { method: "summary", instantTokens: 0, writer: "session", mode: "auto", thresholdPercent: 50 } } },
  answer: (b, n) => {
    if (n === 11) return error(400, "simulated failure");
    if (n > 11 && b.messages.length === 1) return reply([text("<summary>Read some files.</summary>")]);
    return signed(b, n >= 2 && n < 11 ? use("r" + n, "read", { path: n + ".txt" }) : text());
  },
}, async chat => {
  for (let i = 2; i < 11; i++) writeFileSync(join(chat.root, i + ".txt"), "round " + i + " " + "k".repeat(15000));
  await chat.send("first");
  const send = extra => chat.app.api(chat.api + "/turns", { method: "POST", body: { content: "continue", stream: false, ...extra } });
  const failed = await send({});
  assert.equal(failed.status, 502, await failed.text());
  assert.equal(chat.rounds.length, 11);
  const { config } = await (await chat.app.api("/api/state")).json();
  config.upstreams[0].pricing["brain-model"].contextTokens = 81000;
  const change = await chat.app.api("/api/config", { method: "PUT", body: config });
  assert.equal(change.status, 200);
  if (drift) {
    const { hash } = chat.archive.putMessage("user", { role: "user", content: [text("different first message")] });
    chat.archive.db.prepare("UPDATE turns SET user_hash = ? WHERE chain_id = ? AND n = 1").run(hash, chat.id);
  }
  const response = await send({ continues: 2 });
  assert.equal(response.status, 200, await response.text());
  assert.equal(response.headers.get("x-filament-goes-on"), "2");
  const sent = chat.rounds[11];
  assert.match(JSON.stringify(sent.messages.slice(3, 5)), /compacted rounds/);
  assert.ok(marks(sent).includes(2));
  assert.equal(invalidAt(sent), -1);
  const check = ticks(chat).at(-1).promptChecks.at(-1);
  assert.equal(check.unexplained, drift ? 1 : 0);
  if (drift) assert.deepEqual(check.changes.filter(c => !c.event).map(c => c.at), ["messages.0.content.0"]);
  assert.equal(check.changes.find(c => c.event === "rounds").at, "messages.3.content.0");
}));

test("trimming a prior image moves the marker before it even without any reasoning to strip", () => wireChat({
  strict: true,
  configure: cfg => { cfg.server.maxBodyBytes = 1024 * 1024; },
  answer: (b, n) => n < 4 ? reply([use("r" + n, "read", { path: n === 1 ? "a.txt" : "p" + n + ".png" })], "tool_use") : reply([text()]),
}, async chat => {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  for (const n of [2, 3]) writeFileSync(join(chat.root, "p" + n + ".png"), Buffer.concat([png, Buffer.alloc(485_000, n)]));
  await chat.send("two pictures");
  const [, , first, trimmed] = chat.rounds;
  const images = b => b.messages.flatMap((m, i) => m.content?.some?.(x => x.content?.some?.(v => v.type === "image")) ? [i] : []);
  assert.deepEqual(images(first), [4]);
  assert.deepEqual(images(trimmed), [6]);
  assert.deepEqual(marks(trimmed), [0, 2, 6]);
  const check = ticks(chat).at(-1).promptChecks.at(-1);
  assert.deepEqual(check.changes.map(c => [c.at, c.event]), [["messages.4.content.0", "media"]]);
}));

for (const signature of [true, false]) test("a refusal with a picture withdraws only the " + (signature ? "rejected reasoning" : "picture and later reasoning"), () => wireChat({
  strict: true,
  answer: (b, n) => {
    if (n === 4) return error(400, signature
      ? "messages.5.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation." : "unsupported image");
    if (n === 2) return signed(b, use("picture", "read", { path: "shot.png" }));
    return signed(b, n === 1 || n === 3 ? use("read" + n) : text());
  },
}, async chat => {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  writeFileSync(join(chat.root, "shot.png"), Buffer.concat([png, Buffer.alloc(80, 7)]));
  const b = await chat.send("read");
  assert.equal(chat.rounds.length, 5);
  assert.equal(b.messages[4].content[0].content[1].type, signature ? "image" : "text");
  assert.equal(invalidAt(b), -1);
  assert.equal(b.messages[1].content[0].type, "thinking");
  assert.equal(b.messages[3].content[0].type, "thinking");
  assert.equal(b.messages[5].content[0].type, "tool_use");
  assert.deepEqual(marks(b), signature ? [0, 4, 6] : [0, 2, 6]);
  const rec = chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf);
  assert.equal(rec.thinkingRefusals?.length || 0, signature ? 1 : 0);
  assert.deepEqual((rec.promptRewrites || []).map(r => [r.event, r.from, r.removed]), signature ? [] : [["media", 4, 1]]);
}));

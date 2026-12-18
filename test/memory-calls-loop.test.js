// Filament's own loop answers memory's calls in its own rounds (n-memrounds): a tick's reply goes to the loop as the
// model wrote it, memory's calls in view, and Filament runs them as the reply ends and tells the loop what each returned,
// which its next round hands the model whole. No count of rounds hidden inside one call ends the turn, and no result is
// cut or squashed. A client of Filament's that gets memory's results on its next request gets them whole too.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeUpstream, startApp, anthropicReply } from "./helpers/app.js";
import { deferMemoryResults } from "../src/app/memory-tools.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
let up;
/** @type {Awaited<ReturnType<typeof startApp>>} */
let shim;
/** @type {string} */
let root;
/** @type {(call: any) => any} */
let brain = () => undefined;

/** A note longer than the 6,000 characters a deferred result was once cut to, its lines its own. */
const LONG = Array.from({ length: 300 }, (_, i) => `long note line ${i}: words to keep`).join("\n");
/** Lines of it that a squash or a cut would lose. */
const KEPT = ["long note line 150: words to keep\nlong note line 151: words to keep", "long note line 299: words to keep"];

before(async () => {
  root = mkdtempSync(join(tmpdir(), "filament-memory-calls-loop-"));
  writeFileSync(join(root, "a.txt"), "the file's words\n");
  up = await fakeUpstream(async (call) => brain(call));
  shim = await startApp({
    memory: true,
    keep: true,
    configure: (cfg) => {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
      cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.memory.autopilot = { enabled: false };
      cfg.memory.capture = { turns: true, learn: false };
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
    },
  });
});
after(async () => {
  await shim.stop();
  await up.close();
  for (const dir of [shim.dataDir, root]) {
    try {
      removeTreeSync(dir);
    } catch {}
  }
});

/** A message's words. @param {any} m */
const wordsOf = (m) => (typeof m?.content === "string" ? m.content : (m?.content || []).map((/** @type {any} */ b) => b?.text || "").join(""));
/** The results a body carries, by the call they answer. @param {any} body @returns {Map<string, any>} */
const resultsIn = (body) =>
  new Map(
    body.messages
      .flatMap((/** @type {any} */ m) => (Array.isArray(m.content) ? m.content : []))
      .filter((/** @type {any} */ b) => b?.type === "tool_result")
      .map((/** @type {any} */ b) => [String(b.tool_use_id), b]),
  );
/** A result's words. @param {any} r */
const textOf = (r) => (typeof r?.content === "string" ? r.content : (r?.content || []).map((/** @type {any} */ b) => b?.text || "").join(""));
const reply = (/** @type {string} */ text) => anthropicReply(text, { model: "brain-small", usage: { input_tokens: 5, output_tokens: 3 } });
const calling = (/** @type {any[]} */ blocks) => anthropicReply("", { model: "brain-small", stop: "tool_use", blocks, usage: { input_tokens: 5, output_tokens: 3 } });

/** A chat on the loop, and its turns' words as the page reads a JSON reply's. */
async function chat() {
  const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-small", preset: "plain" } });
  if (made.status !== 200) assert.fail(await made.text());
  const id = (await made.json()).id;
  return async (/** @type {string} */ content) => {
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    if (r.status !== 200) assert.fail(`HTTP ${r.status}: ${await r.text()}`);
    return wordsOf(await r.json());
  };
}

// (fails before: yes — the loop's tick ran memory's calls in rounds hidden inside it, four at most: the fifth recall in a
// row was run and its result left for the tick after, cut to 6,000 characters, and the loop, shown a reply with no call
// and no words, ended the turn there; the model was asked five times and never answered)
test("a model that calls filament_recall six times in a row goes on to its words, every result whole, the tools as they were", async () => {
  const say = await chat();
  brain = () => reply(LONG);
  await say("write the long note");
  /** @type {any[]} */
  const bodies = [];
  brain = (call) => {
    bodies.push(call.body);
    const read = [...resultsIn(call.body).keys()].filter((id) => id.startsWith("rc-")).length;
    return read < 6 ? calling([{ type: "tool_use", id: `rc-${read + 1}`, name: "filament_recall", input: { turn: 1 } }]) : reply("All six read.");
  };
  const words = await say("read the note back six times");
  assert.match(words, /All six read\.$/, `the turn ends on the model's words: ${JSON.stringify(words.slice(-200))}`);
  assert.equal(bodies.length, 7, "each recall a round of the loop's own, and the round that answers");
  const last = resultsIn(bodies.at(-1));
  for (let k = 1; k <= 6; k++) {
    const r = last.get(`rc-${k}`);
    assert.ok(r, `recall ${k} is answered as its call`);
    for (const lines of KEPT) assert.ok(textOf(r).includes(lines), `recall ${k} comes back whole, its lines its own: ${JSON.stringify(textOf(r).slice(0, 300))}`);
  }
  const tools = JSON.stringify(bodies[0].tools);
  assert.ok(bodies.every((b) => JSON.stringify(b.tools) === tools), "every round offers the same tools");
});

// (fails before: yes — the fifth recall in a row ended the turn wordless: the part it asked for was left for a tick that
// never came, cut to 6,000 characters, its line naming the next part's call lost with the cut)
test("an answer kept whole is read back part by part through filament_recall, every part whole, to its end", async () => {
  // About 200 KB: seven parts or so of the 30,000 bytes recall hands at a time.
  const big = Array.from({ length: 6000 }, (_, i) => `row ${i}: a line of the long answer`).join("\n");
  const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-small", preset: "plain" } });
  if (made.status !== 200) assert.fail(await made.text());
  const id = String((await made.json()).id);
  // Kept as a chat server's answer past the result budget is (app/result-store.js), under the chat recall reads it by.
  const ref = await shim.app.memory.results.put(`chain:${id}`, big);
  /** The recall parts the model was handed, in order. @type {string[]} */
  const parts = [];
  brain = (call) => {
    const results = resultsIn(call.body);
    const n = [...results.keys()].filter((k) => k.startsWith("pg-")).length;
    if (!n) return calling([{ type: "tool_use", id: "pg-1", name: "filament_recall", input: { result: `r:${ref}` } }]);
    const last = textOf(results.get(`pg-${n}`));
    parts.push(last);
    if (/the answer's end\]$/.test(last)) return reply("Read it all.");
    // The call the part's last line names.
    const next = /filament_recall\(\{ result: "(r:[0-9a-f]{8})", from: (\d+) \}\) reads the next part\]$/.exec(last);
    if (!next) return reply(`No next part named: ${JSON.stringify(last.slice(-300))}`);
    return calling([{ type: "tool_use", id: `pg-${n + 1}`, name: "filament_recall", input: { result: next[1], from: Number(next[2]) } }]);
  };
  const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "read the kept answer whole", stream: false } });
  if (r.status !== 200) assert.fail(`HTTP ${r.status}: ${await r.text()}`);
  assert.match(wordsOf(await r.json()), /Read it all\.$/);
  assert.ok(parts.length >= 5, `more parts than the four rounds a request may hide: ${parts.length}`);
  // Each part comes under the answer's name and ends on its line (the next part's call, or the end): without them,
  // joined, they are the answer whole.
  const whole = parts.map((p) => p.slice(0, Math.max(p.lastIndexOf("\n…[Filament: "), p.lastIndexOf("\n[Filament: characters "))).replace(/^Result r:[0-9a-f]{8}[^\n]*:\n/, "")).join("");
  assert.ok(whole === big, `the parts, joined, are the answer whole: ${whole.length} characters of ${big.length}, first difference at ${[...whole].findIndex((c, i) => c !== big[i])}`);
});

// (fails before: yes — a recall beside one of the loop's own calls was run and its result left for the next request,
// cut to 6,000 characters and squashed onto one line; the round carried the read's result alone)
test("a recall beside one of the loop's own calls is answered in the same round, whole", async () => {
  const say = await chat();
  brain = () => reply(LONG);
  await say("write the long note");
  /** @type {any[]} */
  const bodies = [];
  brain = (call) => {
    bodies.push(call.body);
    return resultsIn(call.body).has("rd-1")
      ? reply("Both read.")
      : calling([
          { type: "tool_use", id: "rc-m", name: "filament_recall", input: { turn: 1 } },
          { type: "tool_use", id: "rd-1", name: "read", input: { path: "a.txt" } },
        ]);
  };
  const words = await say("read the note and a.txt");
  assert.match(words, /Both read\.$/);
  assert.equal(bodies.length, 2);
  const got = resultsIn(bodies[1]);
  assert.ok(textOf(got.get("rd-1")).includes("the file's words"), "the read is answered");
  const recalled = textOf(got.get("rc-m"));
  for (const lines of KEPT) assert.ok(recalled.includes(lines), `the recall is answered beside it, whole: ${JSON.stringify(recalled.slice(0, 300))}`);
});

// (fails before: yes — each deferred result was squashed onto one line and cut at 6,000 characters)
test("a memory result left for a client's next request goes whole, in its own layout", async () => {
  /** @type {string[]} */
  const deferred = [];
  const ctx = { scope: { conversation: "c1", isOpen: () => true, defer: (/** @type {string} */ text) => void deferred.push(text) }, trace: null };
  const calls = [{ id: "m1", name: "filament_memory_load", input: { session: "s1" } }];
  await deferMemoryResults(calls, ctx, { run: async () => [{ id: "m1", name: "filament_memory_load", output: LONG }], because: "mixed" });
  assert.equal(deferred.length, 1);
  assert.equal(deferred[0], `Result of filament_memory_load({"session":"s1"}):\n${LONG}`);
});

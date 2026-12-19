// @ts-check
// A window learned while a turn runs (the P0 review of 12-19, item 5): a model nobody knew the window of, its window
// saved on its row (the Tune sheet's Save, `PUT /sessions/:id/window`) while a long turn ran. The turn read its window
// once as it began: its line, its rounds' room and its stop stayed off for the rest of it, the meter fell back to the
// figure before the turn and drew the settings' new line, which nothing held. Now the round after the save weighs by
// the window, says it, and keeps the prompt's bytes; a run with no window known still says what each round sends.
import { countedUpstream } from "./helpers/counted-upstream.js";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, anthropicReply, TEST_ENVIRONMENT } from "./helpers/app.js";
import { until, gate, removeDirs } from "./helpers/wait.js";
import { windowFacts } from "../src/ui/harness/widgets/context.js";

/** @param {any} b */
const sysOf = (b) => (Array.isArray(b?.system) ? b.system.map((/** @type {any} */ x) => x?.text ?? "").join("\n") : String(b?.system || ""));
/** @param {any} m */
const lastText = (m) => (typeof m?.content === "string" ? m.content : (m?.content || []).filter((/** @type {any} */ c) => c?.type === "text").map((/** @type {any} */ c) => c.text).join("\n"));
/** @param {any[]} blocks @param {string} [stop] */
const answer = (blocks, stop = "end_turn", model = "mystery-live") => anthropicReply("", { model, stop, blocks, usage: { input_tokens: 30, output_tokens: 7 } });
/** @param {string} id @param {string} path */
const read = (id, path) => ({ type: "tool_use", id, name: "read", input: { path } });

/** @type {Awaited<ReturnType<typeof countedUpstream>>} */
let up;
/** @type {Awaited<ReturnType<typeof startApp>>} */
let shim;
let root = "";
/** @type {any[]} */
const rounds = [];
let summarized = 0;
const hold = gate();
/** The rounds of the session whose window is saved just past what it sends (`mystery-room`). @type {any[]} */
const roomRounds = [];
const roomHold = gate();

before(async () => {
  root = mkdtempSync(join(tmpdir(), "filament-window-live-"));
  for (const f of ["a", "b", "c"]) writeFileSync(join(root, `${f}.txt`), `MARKER-${f.toUpperCase()} ${"words ".repeat(3000)}`);
  writeFileSync(join(root, "tiny.txt"), "tiny");
  up = await countedUpstream(async (call) => {
    const b = call.body || {};
    if (sysOf(b).includes("compaction summaries") || /^\[Filament: this turn has reached the compaction line\./.test(lastText(b.messages?.at(-1)))) {
      summarized++;
      return answer([{ type: "text", text: "<summary>\nSUMMARY-OF-EARLIER-ROUNDS\n</summary>" }]);
    }
    if (b.model === "mystery-room") {
      roomRounds.push(b);
      const n = roomRounds.length;
      if (n === 1) return answer([read("q1", "a.txt")], "tool_use", b.model);
      if (n === 2) return answer([read("q2", "b.txt")], "tool_use", b.model);
      if (n === 3) {
        await roomHold.promise;
        return answer([read("q3", "tiny.txt")], "tool_use", b.model);
      }
      return answer([{ type: "text", text: "Done." }], "end_turn", b.model);
    }
    rounds.push(b);
    const n = rounds.length;
    if (n === 1) return answer([read("r1", "a.txt")], "tool_use");
    if (n === 2) return answer([read("r2", "b.txt")], "tool_use");
    if (n === 3) {
      await hold.promise; // the person saves the model's window while round 3 is being decided
      return answer([read("r3", "c.txt")], "tool_use");
    }
    return answer([{ type: "text", text: "Done." }]);
  });
  shim = await startApp({
    memory: true,
    // The Environment section names the model and its window: the prompt whose bytes a learned window must keep.
    environment: TEST_ENVIRONMENT,
    configure: (/** @type {any} */ cfg) => {
      // No window anywhere: no row's contextTokens, no catalogue entry for the name.
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "mystery-live": { input: 1, output: 1 }, "mystery-room": { input: 1, output: 1 } } }];
      cfg.routes = [{ match: "mystery-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      cfg.memory.autopilot = { enabled: false };
    },
  });
});
after(async () => {
  hold.open();
  roomHold.open();
  await shim.stop();
  await up.close();
  await removeDirs(root);
});

// (fails before: yes — the turn kept the unknown window it began with: no line, no summary, no window said, and no
// round said what it sends)
test("a window saved while the turn runs is the one its next round weighs by, its prompt's bytes kept", async () => {
  const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "mystery-live", preset: "plain", settings: { context: { compaction: { thresholdPercent: 10 } } } } });
  assert.equal(made.status, 200, await made.clone().text());
  const id = String((await made.json()).id);
  const sent = shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "read a, b and c", stream: false } });
  await until(() => rounds.length === 3, "round 3's model call to be in flight");
  assert.equal(summarized, 0, "no window known: no line, nothing folds");
  // 10% of 100,000 is 10,000 tokens: the system prompt, the tools and two files read are past it.
  const saved = await shim.api(`/api/sessions/${encodeURIComponent(id)}/window`, { method: "PUT", body: { tokens: 100_000 } });
  assert.equal(saved.status, 200, await saved.clone().text());
  hold.open();
  const r = await sent;
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(rounds.length, 4);
  assert.equal(summarized, 1, "one summary, written as round 4 began at the learned window's line");
  assert.ok(JSON.stringify(rounds[3].messages).includes("SUMMARY-OF-EARLIER-ROUNDS"), "round 4 carries it");
  assert.match(sysOf(rounds[0]), /- Model: mystery-live, through Filament\n/, "the prompt names no window: none was known as it was written");
  assert.equal(sysOf(rounds[3]), sysOf(rounds[0]), "the prompt keeps its bytes");

  const rec = (await shim.records(12)).find((x) => x.view?.composed);
  const full = await shim.record(rec.id);
  assert.deepEqual([full.context?.window, full.context?.source], [100_000, "operator"], "the turn ends in the window in force");
  assert.ok((full.changes || []).includes("agent: mystery-live's context window is 100,000 tokens from round 4, as it stands now"), JSON.stringify(full.changes));
  const events = (await (await shim.api(`/api/runs/${rec.id}/events?since=0&limit=500`)).json()).events;
  const windows = events.filter((/** @type {any} */ e) => e.type === "window").map((/** @type {any} */ e) => e.window);
  assert.deepEqual(windows, [null, 100_000], "its start said no window, round 4 the learned one");
  const starts = events.filter((/** @type {any} */ e) => e.type === "round-start");
  assert.equal(starts.length, 4);
  for (const s of starts) assert.ok(Number(s.context) > 0, `round ${s.round} says what it sends, a window known or not: ${JSON.stringify(s)}`);
});

// (fails before: yes — while the turn ran with no window, the meter drew the settings' window and line, which the turn
// did not hold)
test("while a turn runs with no window known, the meter shows its tokens and no line", () => {
  const view = { settings: { window: { tokens: 258_000, source: "operator" } }, facts: { context: { window: null, usable: null } } };
  assert.deepEqual(windowFacts(view, { streaming: true, runWindow: { window: null, source: null, usable: null } }), { window: null, source: null, usable: null, verdict: null });
  assert.equal(windowFacts(view, { streaming: true, runWindow: { window: 258_000, source: "operator", usable: 239_940 } }).usable, 239_940, "the run's window once it says one");
  assert.equal(windowFacts(view, { streaming: false, runWindow: null }).window, 258_000, "between turns, the settings'");
});

// (fails before: yes — the round's room stayed the model's whole output, the window it was saved past unheeded)
test("a window saved just past what the turn sends: its next round stays under the line, its reply's room clamped to what is left", async () => {
  const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "mystery-room", preset: "plain", settings: { context: { compaction: { thresholdPercent: 95 } } } } });
  assert.equal(made.status, 200, await made.clone().text());
  const id = String((await made.json()).id);
  const sent = shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "read a, b and tiny", stream: false } });
  await until(() => roomRounds.length === 3, "round 3's model call to be in flight");
  // What round 3 sends, as its run says it: the window saved is that and 3,000 tokens more.
  const run = (await (await shim.api("/api/runs?limit=20")).json()).runs.find((/** @type {any} */ x) => x.kind === "agent-turn" && x.status === "running") || null;
  assert.ok(run, "the turn's run is listed while it runs");
  const evs = (await (await shim.api(`/api/runs/${run.id}/events?since=0&limit=500`)).json()).events;
  const held = Number(evs.filter((/** @type {any} */ e) => e.type === "round-start").at(-1)?.context);
  assert.ok(held > 0 && held < 50_000, `round 3 says what it sends: ${held}`);
  const window = held + 3_000;
  assert.equal((await shim.api(`/api/sessions/${encodeURIComponent(id)}/window`, { method: "PUT", body: { tokens: window } })).status, 200);
  roomHold.open();
  const r = await sent;
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(roomRounds.length, 4, "under the line: no summary, round 4 goes out");
  assert.ok(roomRounds[3].max_tokens < roomRounds[0].max_tokens && roomRounds[3].max_tokens <= 3_000, `round 4's room is what the window leaves: ${roomRounds[0].max_tokens} then ${roomRounds[3].max_tokens}`);
  assert.equal(sysOf(roomRounds[3]), sysOf(roomRounds[0]), "the prompt keeps its bytes");
});

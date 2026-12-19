// @ts-check
// The end-of-turn size cards of 12-19 (the P0 handoff's `replay`): a short follow-up to a turn on an OpenAI Responses
// model was refused as past the compaction line, twice, where the chat was well under it; a compaction's figures read
// the chat at over twice its size. Each piece of the cause is replayed here on a provider whose count is known
// (helpers/response-rounds.js), with a fitting and a truly oversize control.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, fakeUpstream } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";
import { estimateTokens } from "../src/core/tokens.js";
import { answer, isRound, providerCount, resultsIn, seedCalibration } from "./helpers/response-rounds.js";

/** A folder of files a turn reads: `n` of them, each about `tokens` tokens. @param {number} n @param {number} tokens */
const filesDir = (n, tokens) => {
  const root = mkdtempSync(join(tmpdir(), "filament-post-turn-room-"));
  for (let i = 0; i < n; i++) writeFileSync(join(root, `f${i}.txt`), `FILE-${i} ${"lorem ipsum dolor sit amet ".repeat(Math.round(tokens / 6))}`);
  return root;
};

// (fails before: yes — on the Responses wire the sample weighed the repacked body, whose words Filament's estimator
// does not read: the tools alone, so the factor learned was the request over its tools)
test("a Responses round teaches calibration what its words weigh, as a Chat Completions round does", async () => {
  const density = 1.25;
  const root = filesDir(3, 1500);
  const up = await fakeUpstream(({ body }) =>
    isRound(body) ? answer(body, { density, read: resultsIn(body) < 3 ? `f${resultsIn(body)}.txt` : null }) : answer(body, { density, text: "A title" }));
  const shim = await startApp({
    memory: true,
    configure(cfg) {
      cfg.upstreams = [
        { id: "cc", name: "cc", type: "openai-compatible", baseUrl: up.url, apiKey: "s", enabled: true, wireApi: "chat-completions", pricing: { "cal-chat": { input: 1, output: 1, contextTokens: 400000 } } },
        { id: "rs", name: "rs", type: "openai-compatible", baseUrl: up.url, apiKey: "s", enabled: true, wireApi: "responses", pricing: { "cal-resp": { input: 1, output: 1, contextTokens: 400000 } } },
      ];
      cfg.routes = [
        { match: "cal-chat", upstream: "cc", upstreamModel: "{model}", enabled: true },
        { match: "cal-resp", upstream: "rs", upstreamModel: "{model}", enabled: true },
      ];
      cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      cfg.memory.autopilot = { enabled: false };
    },
  });
  try {
    for (const model of ["cal-chat", "cal-resp"]) {
      const { id } = await (await shim.post("/api/sessions", { cwd: root, model, preset: "plain" })).json();
      const r = await shim.post(`/api/sessions/${id}/turns`, { content: "read f0, f1 and f2", stream: false });
      assert.equal(r.status, 200, await r.text());
    }
    assert.ok(up.received.some((c) => c.kind === "responses") && up.received.some((c) => c.kind === "openai"), "each wire was sent its rounds");
    const rows = /** @type {any[]} */ (await (await shim.api("/api/token-calib")).json());
    const row = (/** @type {string} */ key) => rows.find((x) => x.key === key) || null;
    const chat = row("cc::cal-chat");
    assert.ok(chat && chat.n >= 3 && Math.abs(chat.f - density) < 0.06, `Chat Completions learns the provider's density: ${JSON.stringify(chat)}`);
    const resp = row("rs::cal-resp");
    assert.ok(resp && resp.n >= 3 && Math.abs(resp.f - density) < 0.06, `Responses learns the same: ${JSON.stringify(resp)}`);
  } finally {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  }
});

// (fails before: yes — the send names the model with its effort (`-xhigh`), the turn's receipt with it; the preview and
// the compaction's measure named it without, found no receipt and weighed the chat by the estimate alone)
for (const effort of [null, "xhigh"])
  test(`the preview weighs the next message as its send does${effort ? `, at effort ${effort}` : ""}`, async () => {
    const root = filesDir(1, 1500);
    // The provider counts 150,000 for every round: a receipt the estimate is nowhere near.
    const counted = (/** @type {any} */ r) => {
      const usage = r.json.usage;
      if (usage.input_tokens != null) usage.input_tokens = 150000;
      else usage.prompt_tokens = 150000;
      return r;
    };
    const up = await fakeUpstream(({ body }) =>
      isRound(body) ? counted(answer(body, { density: 1, read: resultsIn(body) < 1 ? "f0.txt" : null })) : answer(body, { density: 1, text: "A title" }));
    const shim = await startApp({
      memory: true,
      configure(cfg) {
        cfg.upstreams = [{ id: "rs", name: "rs", type: "openai-compatible", baseUrl: up.url, apiKey: "s", enabled: true, wireApi: "responses", pricing: { "brain-model": { input: 1, output: 1, contextTokens: 400000 } } }];
        cfg.routes = [{ match: "brain-*", upstream: "rs", upstreamModel: "{model}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
        cfg.memory.autopilot = { enabled: false };
      },
    });
    try {
      const { id } = await (await shim.post("/api/sessions", { cwd: root, model: "brain-model", preset: "plain", ...(effort ? { settings: { model: { effort } } } : {}) })).json();
      const send = async (/** @type {string} */ content) => {
        const r = await shim.post(`/api/sessions/${id}/turns`, { content, stream: false });
        assert.equal(r.status, 200, await r.text());
        return shim.record(String(r.headers.get("x-filament-request-id")));
      };
      const first = await send("read f0");
      const receipt = first.context?.last?.receipt;
      assert.ok(receipt, "turn 1 left a receipt");
      if (effort) assert.match(String(receipt.model), new RegExp(`-${effort}$`), "the receipt names the model as it was sent");
      const { current } = await (await shim.api(`/api/sessions/${id}/compose?dry=1&prompt=1&text=next`)).json();
      const plan = await (await shim.api(`/api/sessions/${id}/compose?dry=1&compaction=1`)).json();
      const next = await send("next");
      const { events } = await (await shim.api(`/api/runs/${next.id}/events?since=0&limit=100`)).json();
      const start = events.find((/** @type {any} */ e) => e.type === "round-start");
      assert.equal(current.whole, start.context, "the preview reuses the receipt the send does");
      // The compaction's figure weighs the chat with an empty draft: the send's, less the word "next".
      assert.ok(Math.abs(plan.compaction.now - start.context) < 20, `the compaction weighs the chat as the send does: ${plan.compaction.now} against ${start.context}`);
      // Made now, the compaction starts from the provider's count, and says so: no ≈ before it.
      const folded = await (await shim.api(`/api/sessions/${id}/compact`, { method: "POST", body: { method: "fold" } })).json();
      assert.equal(folded.compaction?.method, "fold", JSON.stringify(folded));
      const { detail } = folded.compaction;
      assert.ok(detail?.before > 0 && detail.beforeEstimated === undefined, `the figure before it is a count: ${JSON.stringify(detail)}`);
    } finally {
      await shim.stop();
      await up.close();
      await removeDirs(root);
    }
  });

/** @typedef {{ up: Awaited<ReturnType<typeof fakeUpstream>>, sent: any[], summaries: { n: number, asked: string[] }, root: string, dataDir: string, configure: (cfg: any) => void, shim: Awaited<ReturnType<typeof startApp>>, id: string, receipt: any }} SizedChat */

/**
 * A chat on a Responses model whose provider counts at `density`, as the owner's of 12-19 went: the model's window not
 * known while turn 1 reads two files, then saved (100,000, the line at 40% of it), which writes the window into the
 * prompt — the figure beside the history moves. `between` runs before the window is saved: a restart onto the
 * calibration as it then stood, a factor forgotten. `ask: false` is Settings › Experimental › Ask before compacting off,
 * `mode: "auto"` the chat's own way past its line (context.compaction.mode): either way no card asks, and Filament makes
 * room by itself.
 * @param {{ density: number, seed?: Record<string, { f: number, n: number }>, between?: (ctx: SizedChat) => Promise<void>, ask?: boolean, mode?: string }} o
 * @returns {Promise<SizedChat>}
 */
async function sizedChat({ density, seed, between, ask = true, mode }) {
  const root = filesDir(2, 15000);
  const dataDir = mkdtempSync(join(tmpdir(), "filament-post-turn-room-data-"));
  if (seed) seedCalibration(dataDir, seed);
  /** @type {any[]} */
  const sent = [];
  const summaries = { n: 0, asked: /** @type {string[]} */ ([]) };
  const up = await fakeUpstream(({ body }) => {
    // A summary's request is a writer's, or the turn's own forked from its cache with its tools.
    const all = JSON.stringify(body);
    if (!isRound(body) || /compaction summary/i.test(all)) {
      if (/summar/i.test(all)) (summaries.n++, summaries.asked.push(`${body.model}: ${all.slice(-300)}`));
      // A summary as long as a writer's: one far under the floor (a share of what it read) is read again in slices.
      return answer(body, { density, text: `<summary>\n${"The person had f0 and f1 read; both files are in the notes kept. ".repeat(60)}\n</summary>` });
    }
    sent.push(body);
    return answer(body, { density, read: resultsIn(body) < 2 && JSON.stringify(body).includes("read f0 and f1") ? `f${resultsIn(body)}.txt` : null });
  });
  const configure = (/** @type {any} */ cfg) => {
    cfg.upstreams = [{ id: "rs", name: "rs", type: "openai-compatible", baseUrl: up.url, apiKey: "s", enabled: true, wireApi: "responses", pricing: { "brain-model": { input: 1, output: 1 } } }];
    cfg.routes = [{ match: "brain-*", upstream: "rs", upstreamModel: "{model}", enabled: true }];
    cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
    cfg.memory.autopilot = { enabled: false };
    if (!ask) cfg.experimental.askCompaction = false;
  };
  const shim = await startApp({ memory: true, dataDir, keep: true, configure });
  const id = String((await (await shim.post("/api/sessions", { cwd: root, model: "brain-model", preset: "plain", settings: { context: { compaction: { thresholdPercent: 40, ...(mode ? { mode } : {}) } } } })).json()).id);
  const r = await shim.post(`/api/sessions/${id}/turns`, { content: "read f0 and f1", stream: false });
  assert.equal(r.status, 200, await r.text());
  const receipt = (await shim.record(String(r.headers.get("x-filament-request-id")))).context?.last?.receipt;
  assert.ok(receipt, "turn 1 left its receipt");
  /** @type {SizedChat} */
  const chat = { up, sent, summaries, root, dataDir, configure, shim, id, receipt };
  if (between) await between(chat);
  const saved = await chat.shim.api(`/api/sessions/${id}/window`, { method: "PUT", body: { tokens: 100000 } });
  assert.equal(saved.status, 200, await saved.clone().text());
  return chat;
}

/** Stop the chat's Filament and start it again on its data folder, `change` made to it meanwhile. @param {SizedChat} chat @param {() => void} change */
async function restart(chat, change) {
  await chat.shim.stop();
  change();
  chat.shim = await startApp({ memory: true, dataDir: chat.dataDir, keep: true, configure: chat.configure });
}

/** @param {SizedChat} chat */
async function close(chat) {
  await chat.shim.stop();
  await chat.up.close();
  await removeDirs(chat.root, chat.dataDir);
}

/** A picture some 200 KB long: it weighs as a picture, never as its base64 read as words. */
const PICTURE = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo".repeat(18000) } };

/**
 * The follow-ups: the truly oversize one, words that take what the provider counts of the chat past the 40,000-token
 * line by 8,000 tokens of its count, and two that fit with room to spare, one after the other — a short question, and a
 * picture with its words. The oversize one goes first (`overFirst`): asked about, it writes nothing, and the fitting
 * ones read the turn before it as it was. Where it would make room by itself, it goes last, so that no room it made
 * stands in front of the fitting ones. Each says what came of it.
 * @param {SizedChat} chat @param {number} density @param {{ overFirst?: boolean }} [o]
 */
async function followUps(chat, density, { overFirst = true } = {}) {
  const held = chat.receipt.input;
  const want = Math.round((40000 - held + 8000) / density);
  let paste = "";
  while (estimateTokens(paste) < want) paste += "the quick brown fox jumps over the lazy dog. ".repeat(200);
  /** @param {any} content */
  const send = async (content) => {
    const [sent, summaries] = [chat.sent.length, chat.summaries.n];
    const r = await chat.shim.post(`/api/sessions/${chat.id}/turns`, { content, stream: false });
    const body = await r.json();
    const rec = r.status === 200 ? await chat.shim.record(String(r.headers.get("x-filament-request-id"))) : null;
    return { status: r.status, body, sent: chat.sent.length - sent, summaries: chat.summaries.n - summaries, estimate: rec?.context?.estimate ?? null, counted: chat.sent.length > sent ? providerCount(chat.sent.at(-1), density) : null };
  };
  const oversize = () => send(`Keep this in mind:\n${paste}`);
  const early = overFirst ? await oversize() : null;
  const fits = [await send("Which file is longer?"), await send([{ type: "text", text: "And what does this picture show of them?" }, PICTURE])];
  const over = early ?? (await oversize());
  return { held, over, fits, asked: chat.summaries.asked };
}

/**
 * What the follow-ups must come to: the oversize one asks how to make room and sends nothing — or, where no card asks
 * (`asks: false`), makes room by itself with one summary at most and goes out once; each fitting one goes out once, no
 * summary written for it, its start weighed near what the provider counts.
 * @param {Awaited<ReturnType<typeof followUps>>} f @param {{ asks?: boolean }} [o]
 */
function judged(f, { asks = true } = {}) {
  if (asks) {
    assert.equal(f.over.status, 409, `the oversize follow-up asks first: ${JSON.stringify(f.over.body).slice(0, 300)}`);
    assert.equal(f.over.sent, 0, "and sends nothing");
  } else {
    assert.equal(f.over.status, 200, `the oversize follow-up makes room and goes: ${JSON.stringify(f.over.body).slice(0, 300)}`);
    assert.equal(f.over.sent, 1, "it goes out once");
    assert.ok(f.over.summaries <= 1, `one summary at most: ${f.over.summaries}\n${f.asked.join("\n")}`);
  }
  for (const [i, fit] of f.fits.entries()) {
    const which = i ? "the picture after it" : "the short follow-up";
    assert.equal(fit.status, 200, `${which} fits (the chat held ${f.held.toLocaleString()} of a 40,000-token line): ${JSON.stringify(fit.body).slice(0, 400)}`);
    assert.equal(fit.sent, 1, `${which} goes out once`);
    assert.equal(fit.summaries, 0, `no summary is written for ${which}`);
    assert.ok(fit.counted && Math.abs(Number(fit.estimate) - fit.counted) / fit.counted < 0.15, `${which}: its start is weighed near what the provider counts: ${fit.estimate} against ${fit.counted}`);
  }
}

// (fails before: yes — the factor rose between the turns (×2.27, as the Responses sample taught it), the window saved
// moved the prompt's figure so the receipt was not read, and the chat weighed (prompt + history × 2.27) × the ratio
// turn 1 learned at ×1: half as much again as the provider counts, past the line)
test("a factor that rose between the turns leaves a fitting follow-up fitting", async () => {
  const chat = await sizedChat({ density: 1, between: (c) => restart(c, () => seedCalibration(c.dataDir, { "rs::brain-model": { f: 2.27, n: 18 } })) });
  try {
    judged(await followUps(chat, 1));
  } finally {
    await close(chat);
  }
});

// (fails before: yes — at ×2.27 the turn learned a ratio under the 0.34 a ratio may be, which read as 1: the chat
// weighed (prompt + history × 2.27), over three times what the provider counts)
test("a ratio learned under a high factor is not read as 1", async () => {
  // The factor as it stood at both turns: turn 1's own samples move it no more (the Responses sample above is its own test).
  const seed = { "rs::brain-model": { f: 2.27, n: 18 } };
  const chat = await sizedChat({ density: 0.45, seed, between: (c) => restart(c, () => seedCalibration(c.dataDir, seed)) });
  try {
    // Turn 1 learned its ratio at ×2.27 and keeps that factor with it: under the 0.34 a ratio of the plain estimate may
    // be, and kept all the same.
    assert.equal(chat.receipt.factor, 2.27, JSON.stringify(chat.receipt));
    assert.ok(chat.receipt.ratio < 0.34, JSON.stringify(chat.receipt));
    judged(await followUps(chat, 0.45));
  } finally {
    await close(chat);
  }
});

// (fails before: yes — the factor was forgotten between the turns (×2.27 → none), and the ratio turn 1 learned under
// it (≈0.7) still scaled the estimate: the chat weighed about two thirds of what the provider counts, and the oversize
// follow-up went out past the line)
test("a factor that fell between the turns still finds an oversize follow-up oversize", async () => {
  const chat = await sizedChat({
    density: 1,
    seed: { "rs::brain-model": { f: 2.27, n: 18 } },
    between: async (c) => {
      const r = await c.shim.api("/api/token-calib", { method: "DELETE", body: { key: "rs::brain-model" } });
      assert.equal(r.status, 200, await r.clone().text());
    },
  });
  try {
    judged(await followUps(chat, 1));
  } finally {
    await close(chat);
  }
});

// (fails before: yes — with no card to ask, a false size made room by itself: a summary written for a fitting
// follow-up)
for (const [where, o] of /** @type {[string, { ask?: boolean, mode?: string }][]} */ ([["Ask before compacting off", { ask: false }], ["the chat's compaction set to auto", { mode: "auto" }]]))
  test(`with ${where}, the oversize follow-up makes room by itself and goes once, and the fitting ones go as they are`, async () => {
    const chat = await sizedChat({ density: 1, ...o, between: (c) => restart(c, () => seedCalibration(c.dataDir, { "rs::brain-model": { f: 2.27, n: 18 } })) });
    try {
      judged(await followUps(chat, 1, { overFirst: false }), { asks: false });
    } finally {
      await close(chat);
    }
  });

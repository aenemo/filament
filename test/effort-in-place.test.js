// @ts-check
// A chat's level changed while its turn runs and between its turns, on a model that takes a level inside the
// conversation (the owner's of 12-05: "i should be able to switch models and efforts in a running turn", no switch
// rewriting a cache it need not; core/effort-marks.js): every request the provider receives agrees byte for byte with
// the one before on all that one sent, so its whole cache is read — each change an entry where it came, the request's own
// level where the cache was written, the person's message keeping its entry turn after turn. On a model that takes none
// the level rides the request, as before, and nothing of the marks reaches the wire; a chat whose level never changes
// sends none and asks no beta.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { switchedLine } from "../src/app/agent/loop.js";
import { startApp, fakeUpstream, anthropicReply, TEST_ENVIRONMENT } from "./helpers/app.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const BETA = "mid-conversation-output-config-2026-07-01";
const entry = (/** @type {string} */ effort) => ({ role: "system", content: [], output_config: { effort } });
const bare = (/** @type {any} */ v) => JSON.parse(JSON.stringify(v, (k, x) => (k === "cache_control" ? undefined : x)));
const toolUse = (/** @type {string} */ id) => ({ type: "tool_use", id, name: "read", input: { path: "small.txt" } });
const PRICE = { input: 1, output: 1, contextTokens: 200000 };

describe("a level changed in a chat, through the app", () => {
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  before(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "filament-effort-in-place-")));
    writeFileSync(join(root, "small.txt"), "a small file\n");
    up = await fakeUpstream(async (call) => brain(call));
    shim = await startApp({
      memory: true,
      environment: TEST_ENVIRONMENT,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, pricing: { "claude-opus-5-5": PRICE, "claude-sonnet-5-5": PRICE, "claude-haiku-5-5": PRICE } }];
        cfg.routes = [
          // A route whose rules set a default level (not the model's own, high): a chat on the model's own level is sent it.
          { match: "claude-sonnet-5-5", upstream: "m", upstreamModel: "{model}", enabled: true, rules: { effort: { default: "xhigh" } } },
          { match: "claude-*", upstream: "m", upstreamModel: "{model}", enabled: true },
        ];
        cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    removeTreeSync(root);
  });
  /** A loop chat on `model` at `effort`. @param {string} model @param {string} effort */
  const chat = async (model, effort) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: `agent/${model}`, preset: "plain", settings: { model: { effort } } } });
    assert.equal(r.status, 200, await r.clone().text());
    return `/api/sessions/${encodeURIComponent(String((await r.json()).id))}`;
  };
  /** The chat's level set between its turns. @param {string} at @param {string} effort */
  const setEffort = async (at, effort) => {
    const r = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { effort } } } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  /** The loop's own requests as the provider received them (a title's has no tools). */
  const rounds = () => up.received.filter((x) => x.kind === "anthropic" && (x.body.tools || []).length);
  /** A turn: `content` sent, its requests as the provider received them. @param {string} at @param {string} content */
  const turn = async (at, content) => {
    up.reset();
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content, stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    await r.json();
    return rounds();
  };
  /** A turn answered in words. @param {string} at @param {string} content */
  const said = async (at, content) => {
    brain = (call) => anthropicReply("", { model: call.body.model, blocks: [{ type: "text", text: "ok" }] });
    return (await turn(at, content))[0];
  };
  const betas = (/** @type {any} */ call) => String(call.headers["anthropic-beta"] || "").split(",").map((s) => s.trim());
  /** Whether the later request sends all the earlier sent, byte for byte. @param {any} later @param {any} earlier */
  const holds = (later, earlier) => {
    assert.deepEqual(bare(later.body.messages.slice(0, earlier.body.messages.length)), bare(earlier.body.messages));
    assert.equal(JSON.stringify(bare(later.body.system)), JSON.stringify(bare(earlier.body.system)));
    assert.equal(later.body.output_config?.effort, earlier.body.output_config?.effort);
  };

  // (fails before: yes — the switch went on the request's own level: the second round went at low, its prefix the
  // first's but its cache written again from the first reply that thought, and so every turn after)
  test("Opus 5.5: a switch inside a turn, then one between turns: every request reads all the one before sent; each change an entry where it came", async () => {
    const at = await chat("claude-opus-5-5", "high");
    let calls = 0;
    brain = async (call) => {
      calls++;
      if (calls === 1) {
        await setEffort(at, "low");
        const pending = (await (await shim.api(`${at}/switch`)).json()).switch?.pending;
        assert.deepEqual([pending?.kind, pending?.cache], ["effort", "keeps"], "the card says the cache is kept");
        assert.equal((await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: pending.id } })).status, 200);
        return anthropicReply("", { model: call.body.model, stop: "tool_use", blocks: [toolUse("r1")] });
      }
      return anthropicReply("", { model: call.body.model, blocks: [{ type: "text", text: "Done." }] });
    };
    const [one, two] = await turn(at, "read small.txt");
    assert.equal(one.body.output_config?.effort, "high");
    assert.ok(!JSON.stringify(one.body.messages).includes('"system"') && !betas(one).includes(BETA), "nothing changed yet: no entry, no beta");
    holds(two, one);
    assert.deepEqual(bare(two.body.messages.at(-1)), entry("low"), "the switch an entry after the results it came with");
    assert.deepEqual(two.body.messages.at(-2).content.map((/** @type {any} */ b) => b.type === "text" ? b.text : b.type), ["tool_result", switchedLine("the effort from high to low")]);
    assert.ok(betas(two).includes(BETA));
    assert.ok(!JSON.stringify(two.body).includes("filament_effort"), "the mark itself never reaches the provider");

    // The next turn at low: all of turn 1 as it went, its entry where it came, none after the new message.
    const three = await said(at, "again");
    holds(three, two);
    assert.equal(three.body.messages.filter((/** @type {any} */ m) => m.role === "system").length, 1);
    assert.equal(three.body.messages.at(-1).role, "user");

    // Max between turns: an entry after the person's message, the request's own level as the cache was written.
    await setEffort(at, "max");
    const four = await said(at, "and again");
    holds(four, three);
    assert.deepEqual(bare(four.body.messages.at(-1)), entry("max"));
    assert.ok(betas(four).includes(BETA));

    // …and that entry stays after that message every turn after: what the turn's start said on it is kept.
    const five = await said(at, "once more");
    holds(five, four);
    assert.equal(five.body.messages.at(-1).role, "user");
    assert.deepEqual(five.body.messages.filter((/** @type {any} */ m) => m.role === "system").map((/** @type {any} */ m) => m.output_config.effort), ["low", "max"]);

    // Back to high, the level the cache was written at: an entry still, which says the level from here.
    await setEffort(at, "high");
    const six = await said(at, "last");
    holds(six, five);
    assert.deepEqual(bare(six.body.messages.at(-1)), entry("high"));
  });

  // (fails before: no — the level rode the request before too, and the card said the cache is written again; pinned
  // beside the model that takes it inside)
  test("Haiku 5.5, which takes no level inside the conversation: the change rides the request, the card says so, and no mark, entry or beta reaches the wire", async () => {
    const at = await chat("claude-haiku-5-5", "high");
    /** @type {any} */
    let pending = null;
    brain = async (call) => {
      await setEffort(at, "low");
      pending = (await (await shim.api(`${at}/switch`)).json()).switch?.pending;
      return anthropicReply("", { model: call.body.model, blocks: [{ type: "text", text: "ok" }] });
    };
    const [one] = await turn(at, "hello");
    assert.deepEqual([pending?.kind, pending?.cache], ["effort", "rewrites"]);
    const two = await said(at, "again");
    assert.deepEqual([one.body.output_config?.effort, two.body.output_config?.effort], ["high", "low"]);
    for (const c of [one, two]) {
      assert.ok(!JSON.stringify(c.body).includes("filament_effort") && !c.body.messages.some((/** @type {any} */ m) => m.role === "system"));
      assert.ok(!betas(c).includes(BETA));
    }
  });

  // (fails before: yes — with no earlier mark, nothing held the level the previous turn went at: the change rode the
  // request, which wrote the cache again)
  test("Opus 5.5: a first change of level between turns is an entry after the person's message, the request at the level the previous turn went at", async () => {
    const at = await chat("claude-opus-5-5", "high");
    const one = await said(at, "hello");
    await setEffort(at, "low");
    const two = await said(at, "again");
    holds(two, one);
    assert.deepEqual(bare(two.body.messages.at(-1)), entry("low"));
    assert.equal(two.body.output_config?.effort, "high");
    assert.ok(betas(two).includes(BETA));
  });

  // (fails before: yes — a chat on the model's own level was read as asking none, while its requests went at the route's
  // default: the first change dropped the request's level, which wrote the cache again)
  test("Sonnet 5.5 on a route whose rules default its level: a chat on the model's own level that picks one keeps the level its cache was written at", async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/claude-sonnet-5-5", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    const at = `/api/sessions/${encodeURIComponent(String((await made.json()).id))}`;
    const one = await said(at, "hello");
    assert.equal(one.body.output_config?.effort, "xhigh", "the route's default");
    await setEffort(at, "low");
    const two = await said(at, "again");
    holds(two, one);
    assert.deepEqual(bare(two.body.messages.at(-1)), entry("low"));
    // Back to the model's own level: the route's default from here, never the model's own high.
    const unset = await shim.api(`${at}/settings`, { method: "PATCH", body: { unset: ["model.effort"] } });
    assert.equal(unset.status, 200, await unset.clone().text());
    const three = await said(at, "and again");
    holds(three, two);
    assert.deepEqual(bare(three.body.messages.at(-1)), entry("xhigh"));
  });

  // (fails before: yes — the level the old model's requests went at held on the new one: its first request carried an
  // entry, and went at the old model's level)
  test("a switch to another model inside a turn holds no level of the old model's: the new model's request goes at its own level, no entry, no beta", async () => {
    const at = await chat("claude-opus-5-5", "high");
    let calls = 0;
    brain = async (call) => {
      calls++;
      if (calls === 1) {
        const r = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { name: "agent/claude-sonnet-5-5", effort: "low" } } } });
        assert.equal(r.status, 200, await r.clone().text());
        const pending = (await (await shim.api(`${at}/switch`)).json()).switch?.pending;
        assert.equal(pending?.kind, "model");
        assert.equal((await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: pending.id } })).status, 200);
        return anthropicReply("", { model: call.body.model, stop: "tool_use", blocks: [toolUse("r1")] });
      }
      return anthropicReply("", { model: call.body.model, blocks: [{ type: "text", text: "Done." }] });
    };
    const [one, two] = await turn(at, "read small.txt");
    assert.deepEqual([one.body.model, one.body.output_config?.effort], ["claude-opus-5-5", "high"]);
    assert.deepEqual([two.body.model, two.body.output_config?.effort], ["claude-sonnet-5-5", "low"]);
    assert.ok(!two.body.messages.some((/** @type {any} */ m) => m.role === "system") && !betas(two).includes(BETA));
  });

  // (fails before: yes — the old model's marks were sent to the new one: Sonnet's first request went at Opus's level,
  // high, with Opus's entry for low and one for max after it)
  test("a switch to another model inside a turn, after a change of level the conversation keeps: the new model starts its own levels; back on the old one, its own stand as it left them", async () => {
    const at = await chat("claude-opus-5-5", "high");
    await said(at, "hello");
    await setEffort(at, "low");
    const kept = await said(at, "again");
    assert.deepEqual(kept.body.messages.filter((/** @type {any} */ m) => m.role === "system").map((/** @type {any} */ m) => m.output_config.effort), ["low"], "Opus keeps an entry for low");
    let calls = 0;
    brain = async (call) => {
      calls++;
      if (calls === 1) {
        const r = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { name: "agent/claude-sonnet-5-5", effort: "max" } } } });
        assert.equal(r.status, 200, await r.clone().text());
        const pending = (await (await shim.api(`${at}/switch`)).json()).switch?.pending;
        assert.equal(pending?.kind, "model");
        assert.equal((await shim.api(`${at}/switch`, { method: "POST", body: { when: "step", id: pending.id } })).status, 200);
        return anthropicReply("", { model: call.body.model, stop: "tool_use", blocks: [toolUse("r2")] });
      }
      return anthropicReply("", { model: call.body.model, blocks: [{ type: "text", text: "Done." }] });
    };
    const [onOpus, onSonnet] = await turn(at, "read small.txt");
    assert.deepEqual([onOpus.body.model, onOpus.body.output_config?.effort], ["claude-opus-5-5", "high"], "Opus's requests at the level its cache was written at");
    assert.deepEqual([onSonnet.body.model, onSonnet.body.output_config?.effort], ["claude-sonnet-5-5", "max"]);
    assert.ok(!onSonnet.body.messages.some((/** @type {any} */ m) => m.role === "system") && !betas(onSonnet).includes(BETA), "none of Opus's levels on Sonnet: no entry, no beta");
    assert.ok(!JSON.stringify(onSonnet.body).includes("filament_effort"), "nor its marks");

    // Sonnet's next turn reads all its first request sent.
    const next = await said(at, "and on");
    holds(next, onSonnet);

    // Back on Opus at high: its own entry for low where it came, all Opus was sent before as it was, an entry for high.
    const back = await shim.api(`${at}/settings`, { method: "PATCH", body: { patch: { model: { name: "agent/claude-opus-5-5", effort: "high" } } } });
    assert.equal(back.status, 200, await back.clone().text());
    const again = await said(at, "back on opus");
    assert.equal(again.body.model, "claude-opus-5-5");
    holds(again, onOpus);
    assert.deepEqual(again.body.messages.filter((/** @type {any} */ m) => m.role === "system").map((/** @type {any} */ m) => m.output_config.effort), ["low", "high"]);
    assert.deepEqual(bare(again.body.messages.at(-1)), entry("high"));
  });

  // (fails before: yes — a block list was taken as sent: the client's mark was kept with the person's message, and the
  // turn after went at the level it named as the conversation's, max)
  test("a mark a client sends in its message is Filament's alone to put there: it is dropped, and the level stays the chat's", async () => {
    const at = await chat("claude-opus-5-5", "medium");
    brain = (call) => anthropicReply("", { model: call.body.model, blocks: [{ type: "text", text: "ok" }] });
    up.reset();
    const r = await shim.api(`${at}/turns`, { method: "POST", body: { content: [{ type: "text", text: "hello" }, { type: "filament_effort", effort: "low", top: "max" }], stream: false } });
    assert.equal(r.status, 200, await r.clone().text());
    await r.json();
    const [one] = rounds();
    const two = await said(at, "again");
    holds(two, one);
    for (const c of [one, two]) {
      assert.equal(c.body.output_config?.effort, "medium");
      assert.ok(!c.body.messages.some((/** @type {any} */ m) => m.role === "system") && !betas(c).includes(BETA));
    }
  });

  // (fails before: no — no change, no mark: pinned, so a chat that never changes its level depends on no beta)
  test("a chat whose level never changes sends no entry and asks no beta", async () => {
    const at = await chat("claude-opus-5-5", "medium");
    const one = await said(at, "hello");
    const two = await said(at, "again");
    holds(two, one);
    for (const c of [one, two]) {
      assert.equal(c.body.output_config?.effort, "medium");
      assert.ok(!c.body.messages.some((/** @type {any} */ m) => m.role === "system") && !betas(c).includes(BETA));
    }
  });
});

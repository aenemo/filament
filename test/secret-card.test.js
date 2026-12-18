// @ts-check
// t-secret-card (the owner's of 11-28: "filament can show this card asking for input of stuff that is not supposed to be
// seen by llm agent ... and it goes to relevant place where it is suppsed to be"): an agent's secret asked on a card
// whose place Filament found, what the person types handed to that place's keeper alone — a provider's key tested
// before it is kept, a coding agent's sign-in key, an app's secret — and the agent told only how it went. Through the
// app, the value is seen by the provider it was for and by nothing else: no model's request, run event, record or file.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerWords, checkAnswer, fromSecretAsk, keeperOf, keepOn, nobodyAnswer } from "../src/adapters/agents/asks.js";
import { createEventBus } from "../src/services/events.js";
import { createRunLog } from "../src/services/runs.js";
import { createSecretAsks, secretCall, secretSaid } from "../src/app/secret-asks.js";
import { SECRET, SECRET_OWN_TOOL, SECRET_TOOL, secretOwnOf, secretWantOf } from "../src/app/agent/secret-tool.js";
import { createHeldAsks } from "../src/app/agent/held-asks.js";
import { catalogueOrigin } from "../src/core/providers.js";
import { FIXTURES, startApp, fakeUpstream, anthropicReply, parseSse } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

/** @type {import("../src/adapters/agents/asks.js").SecretAsk} */
const SEC = { for: "provider", id: "prov", name: null, label: "Prov's API key", host: "llm.example.net", note: null, replaces: false, why: "To list its models." };
const PROV = { id: "prov", name: "Prov", type: "openai-compatible", baseUrl: "https://llm.example.net/v1", apiKey: "old", enabled: true };
const OPENAI = { id: "oa", name: "OpenAI", type: "openai-compatible", baseUrl: "https://api.openai.com/v1", enabled: true };
const CODEX = { id: "codex", name: "Codex", type: "codex", enabled: true, acp: { env: { OPENAI_API_KEY: "enc:v1:sealed" } } };
const AT = { chain: "c1", turn: "t1", agent: "", own: null, fenced: false };

/**
 * Secret asks over a config of `upstreams`, the changes and tests it made said back.
 * @param {{ upstreams?: any[], test?: (u: any) => Promise<{ ok: boolean, status: number }>, logins?: any, apps?: any }} [o]
 */
const secretAsks = ({ upstreams = [], test = async () => ({ ok: true, status: 200 }), logins = null, apps = null } = {}) => {
  const doc = { upstreams: structuredClone(upstreams) };
  // The config's version, which a change of the provider's moves on (providers.js `change` refuses one read before it).
  const at = { version: 1 };
  /** @type {any[]} */
  const changed = [];
  /** @type {any[]} */
  const tested = [];
  /** @type {any[]} */
  const tried = [];
  const asks = createSecretAsks({
    config: /** @type {any} */ ({ get: () => doc, version: () => at.version }),
    providers: {
      change: (id, patch, base) => {
        if (base != null && base !== at.version) throw Object.assign(new Error(`${id} changed since this page read it: read it again`), { status: 409 });
        changed.push([id, patch]);
        Object.assign(doc.upstreams.find((u) => u.id === id), patch);
        at.version += 1;
      },
      tested: (id, r) => tested.push([id, r.status]),
    },
    test: async (u) => (tried.push(u), test(u)),
    logins,
    apps,
  });
  return { asks, doc, at, changed, tested, tried };
};
/** A keeper's signal that never aborts. */
const LIVE = new AbortController().signal;
/** A card that went up, or the test fails with why it did not. @param {any} c */
const up = (c) => {
  if (!c.ok) assert.fail(c.error);
  return c;
};

describe("the secret's card and its answers (asks.js)", () => {
  // (fails before: yes — no card asked for a secret: there was no kind "secret", no keeper, no Not now of its own)
  test("its card names where it goes, takes Not now with no words alone, and says its answer without the value", () => {
    const f = fromSecretAsk({ agent: "Codex", secret: SEC });
    assert.deepEqual([f.kind, f.from, f.title, f.detail, f.questions.length, f.secret?.label, f.secret?.host], ["secret", "filament-secret", "Codex asks for Prov's API key", "To list its models.", 0, "Prov's API key", "llm.example.net"]);
    assert.equal(fromSecretAsk({ secret: SEC }).title, "The agent asks for Prov's API key");
    assert.equal(checkAnswer(f, { outcome: "declined" }), "", "the person's Not now");
    for (const a of [{ outcome: "declined", reason: "because" }, { outcome: "kept", kept: { works: true, said: "x" } }, { outcome: "answered", answers: {} }])
      assert.match(checkAnswer(f, /** @type {any} */ (a)), /^a secret's card is answered Not now \(declined, with no words\) here/, JSON.stringify(a));
    assert.deepEqual(nobodyAnswer(f), { outcome: "declined", reason: "nobody could be asked here", nobody: true });
    assert.deepEqual(answerWords(f, { outcome: "kept", kept: { works: true, said: "Prov answered with it" } }), ["Kept — Prov answered with it"]);
    assert.deepEqual(answerWords(f, { outcome: "declined" }), ["Not now"]);
    assert.deepEqual(answerWords(f, { outcome: "declined", reason: "nobody could be asked here" }), ["Not kept: nobody could be asked here"]);
    const keeper = async () => ({ kept: /** @type {const} */ (false), said: "" });
    keepOn(f, keeper);
    assert.equal(keeperOf(f), keeper);
    assert.equal(keeperOf({ ...f }), null, "a copy of the card, as the run's events carry it, carries no keeper");
    assert.equal(JSON.stringify(f).includes("keep"), false, "the card itself holds none");
  });

  // (fails before: yes — as above)
  test("a call reads the same in both seats: where, which, why; a coding agent's ask alone waits on its card", () => {
    assert.deepEqual(secretWantOf({ for: "provider", id: " prov ", why: " To list\n its models. " }), { ok: true, want: { for: "provider", id: "prov", name: null, why: "To list its models." } });
    assert.match(/** @type {any} */ (secretWantOf({ for: "vault", id: "x", why: "w" })).error, /^for is where the secret goes: provider, agent, app/);
    assert.match(/** @type {any} */ (secretWantOf({ for: "app", why: "w" })).error, /^id is required: the app's name/);
    assert.match(/** @type {any} */ (secretWantOf({ for: "agent", id: "codex" })).error, /^why is required/);
    assert.deepEqual(secretOwnOf({ ask: 2 }), { ok: true, q: null, n: 2 });
    assert.equal(secretOwnOf({ ask: 1, for: "provider" }).ok, false, "ask goes alone");
    assert.deepEqual(SECRET_TOOL.input_schema.required, ["for", "id", "why"]);
    assert.ok(SECRET_OWN_TOOL.description.startsWith(SECRET_TOOL.description), "the coding agent's tool says the loop's words first");
    assert.match(SECRET_TOOL.description, /Ask with this rather than in chat/);
  });
});

describe("what the person types goes to the card's keeper alone (runs.js keep)", () => {
  const runLog = () => {
    const dir = mkdtempSync(join(tmpdir(), "filament-secret-runs-"));
    const runs = createRunLog({ events: createEventBus(), dataDir: dir, config: () => ({ observability: { runEvents: { persist: false } } }), ops: { record: () => {} } });
    runs.startRun({ id: "r", kind: "agent-turn", meta: { chain: "c1" } });
    return { runs, dir };
  };

  // (fails before: yes — the run log had no way to hand a typed value to anything but the answer, which the agent reads)
  test("kept, the card settles as kept; not kept, it stays up to type again; a card that asks for none takes no value", async () => {
    const { runs, dir } = runLog();
    try {
      const card = fromSecretAsk({ secret: SEC });
      /** @type {string[]} */
      const handed = [];
      const waiting = runs.awaitAnswer("r", "q1", { check: (a) => checkAnswer(card, a), keep: async (v) => (handed.push(v), v === "sk-good" ? { kept: true, works: true, said: "Prov answered with it" } : { kept: false, said: "refused" }) });
      assert.deepEqual(await runs.keep("r", "q1", "  "), { ok: false, error: "type the secret: the field is empty" });
      assert.match(String(/** @type {any} */ (await runs.keep("r", "q1", "x".repeat(16_385))).error), /^a secret here is 16,384 characters at most/);
      assert.deepEqual(await runs.keep("r", "q1", "sk-bad"), { ok: true, kept: false, said: "refused" });
      assert.match(String(/** @type {any} */ (runs.answer("r", "q1", { outcome: "answered", answers: {} })).error), /^a secret's card is answered Not now/, "the answer route takes no value");
      assert.deepEqual(await runs.keep("r", "q1", "sk-good"), { ok: true, kept: true, works: true, said: "Prov answered with it" });
      assert.deepEqual(await waiting, { outcome: "kept", kept: { works: true, said: "Prov answered with it" } });
      assert.deepEqual(handed, ["sk-bad", "sk-good"]);
      assert.equal(/** @type {any} */ (await runs.keep("r", "q1", "again")).gone, true, "settled: it waits no more");
      const plain = runs.awaitAnswer("r", "q2", {});
      assert.deepEqual(await runs.keep("r", "q2", "sk-x"), { ok: false, error: "that card asks for no secret: answer it on the run's answer route" });
      runs.answer("r", "q2", { outcome: "answered" });
      await plain;
    } finally {
      await removeDirs(dir);
    }
  });

  // (fails before: yes — as above)
  test("while it is kept no other answer settles the card; a wait that ran out meanwhile settles once it is not kept", async () => {
    const { runs, dir } = runLog();
    try {
      /** @type {() => void} */
      let release = () => {};
      const slow = new Promise((r) => (release = () => r(undefined)));
      const waiting = runs.awaitAnswer("r", "q1", { within: 40, keep: async () => (await slow, { kept: false, said: "refused" }) });
      const first = runs.keep("r", "q1", "sk-1");
      assert.equal(/** @type {any} */ (runs.answer("r", "q1", { outcome: "declined" })).busy, true, "Not now waits for the keep");
      assert.equal(/** @type {any} */ (await runs.keep("r", "q1", "sk-2")).busy, true, "a second value waits for the first");
      // Its 40 ms wait runs out while the keeper works.
      await new Promise((r) => setTimeout(r, 120));
      release();
      assert.deepEqual(await first, { ok: true, kept: false, said: "refused" });
      assert.deepEqual(await waiting, { lapsed: 40 });
    } finally {
      await removeDirs(dir);
    }
  });

  // (fails before: yes — a stop or the run's end while a keeper worked told the agent nothing was kept, and the keeper,
  // told nothing, went on and kept it)
  test("a stop or the run's end while its keeper works settles the card at once with nothing, and tells the keeper", async () => {
    const { runs, dir } = runLog();
    try {
      /** @type {AbortSignal[]} */
      const told = [];
      /** @type {() => void} */
      let release = () => {};
      const slow = new Promise((r) => (release = () => r(undefined)));
      const keeper = async (/** @type {string} */ _v, /** @type {AbortSignal} */ signal) => (told.push(signal), await slow, signal.aborted ? { kept: /** @type {const} */ (false), said: "stopped" } : { kept: /** @type {const} */ (true), works: true, said: "kept" });
      const cut = new AbortController();
      const waiting = runs.awaitAnswer("r", "q1", { signal: cut.signal, keep: keeper });
      const keeping = runs.keep("r", "q1", "sk-1");
      cut.abort();
      assert.equal(await waiting, null, "the stop settles it at once");
      assert.equal(told[0].aborted, true, "its keeper is told");
      release();
      assert.deepEqual(await keeping, { ok: true, kept: false, said: "stopped" });
      const ending = runs.awaitAnswer("r", "q2", { keep: keeper });
      const keeping2 = runs.keep("r", "q2", "sk-2");
      runs.endRun("r");
      assert.equal(await ending, null, "the run's end settles it at once");
      assert.equal(told[1].aborted, true);
      assert.deepEqual(await keeping2, { ok: true, kept: false, said: "stopped" });
    } finally {
      await removeDirs(dir);
    }
  });

  // (fails before: yes — as above)
  test("a keeper's fault is said in the run log's own words, never its error's, and the card stays up", async () => {
    const { runs, dir } = runLog();
    try {
      const waiting = runs.awaitAnswer("r", "q1", { keep: async (v) => { throw new Error(`could not parse ${v}`); } });
      const out = await runs.keep("r", "q1", "sk-LEAK-9f1");
      assert.deepEqual(out, { ok: true, kept: false, said: "Filament could not keep it: nothing was changed" });
      assert.deepEqual(runs.answer("r", "q1", { outcome: "declined" }), { ok: true });
      assert.deepEqual(await waiting, { outcome: "declined" });
    } finally {
      await removeDirs(dir);
    }
  });
});

describe("where a secret goes, found before the card goes up (secret-asks.js)", () => {
  /** @param {any} u */
  const providerTest = async (u) => (u.apiKey === "sk-good" ? { ok: true, status: 200 } : u.apiKey === "sk-down" ? { ok: false, status: 0 } : u.apiKey === "sk-500" ? { ok: false, status: 500 } : { ok: false, status: 401 });

  // (fails before: yes — nothing found a secret's place or kept one an agent asked for)
  test("a provider's key: the card names the host it goes to; the key is tested there first, and one refused is not kept", async () => {
    const s = secretAsks({ upstreams: [PROV, OPENAI, CODEX], test: providerTest });
    const c = up(await s.asks.card({ for: "provider", id: "prov", why: "To list its models." }, AT));
    assert.deepEqual(c.form.secret, { for: "provider", id: "prov", name: null, label: "Prov's API key", host: "llm.example.net", note: "llm.example.net is not an address Filament's catalogue knows: the key goes there.", replaces: true, why: "To list its models." });
    assert.deepEqual(await c.keep("sk-bad", LIVE), { kept: false, said: "llm.example.net refused this key (HTTP 401): nothing was kept. Check it, and type it again or press Not now" });
    assert.deepEqual([s.changed, s.doc.upstreams[0].apiKey], [[], "old"], "a refused key changes nothing");
    assert.match(String(/** @type {any} */ (await c.keep("sk two words", LIVE)).said), /^a key is one word/);
    assert.deepEqual(await c.keep(" sk-good\n", LIVE), { kept: true, works: true, said: "Prov answered with it" });
    assert.deepEqual(s.changed, [["prov", { apiKey: "sk-good" }]]);
    assert.deepEqual(s.tested, [["prov", 200]]);
    assert.notEqual(s.tried[0], s.doc.upstreams[0], "tested on a copy, the kept one untouched until it passed");
    c.ended({ outcome: "kept", kept: { works: true, said: "" } });
    const down = up(await s.asks.card({ for: "provider", id: "prov", why: "w" }, AT));
    assert.equal(down.form.secret?.replaces, true);
    assert.deepEqual(await down.keep("sk-down", LIVE), { kept: true, works: false, said: "kept, though its test got no answer from llm.example.net" });
    down.ended(null);
    const known = up(await s.asks.card({ for: "provider", id: "oa", why: "w" }, AT));
    assert.deepEqual([known.form.secret?.host, known.form.secret?.note, known.form.secret?.replaces], ["api.openai.com", null, false], "an address the catalogue knows takes no note");
    assert.deepEqual(await known.keep("sk-500", LIVE), { kept: true, works: false, said: "kept, though api.openai.com answered its test with HTTP 500" });
    known.ended(null);
    const plain = secretAsks({ upstreams: [{ ...OPENAI, baseUrl: "http://api.openai.com/v1" }] });
    assert.equal(up(await plain.asks.card({ for: "provider", id: "oa", why: "w" }, AT)).form.secret?.note, "http://api.openai.com is not an address Filament's catalogue knows: the key goes there.", "over http, named with its scheme");
  });

  // (fails before: yes — the card named the base address alone, and a key went with each listing to a models address
  // of another host it never named, which the moved check never read either)
  test("a provider that lists its models at another host: the card names it, and one moved there since keeps nothing", async () => {
    const at = { ...OPENAI, modelsPath: "https://models.example.net/list" };
    const s = secretAsks({ upstreams: [at, { ...PROV, modelsPath: "https://models.example.net/list" }, { ...PROV, id: "same", modelsPath: "https://llm.example.net/v1/models" }], test: providerTest });
    const c = up(await s.asks.card({ for: "provider", id: "oa", why: "w" }, AT));
    assert.deepEqual([c.form.secret?.host, c.form.secret?.note], ["api.openai.com", "Its models are listed from models.example.net: the key goes there too. models.example.net is not an address Filament's catalogue knows: the key goes there."]);
    c.ended(null);
    const both = up(await s.asks.card({ for: "provider", id: "prov", why: "w" }, AT));
    assert.equal(both.form.secret?.note, "Its models are listed from models.example.net: the key goes there too. llm.example.net and models.example.net are not addresses Filament's catalogue knows: the key goes there.");
    both.ended(null);
    const same = up(await s.asks.card({ for: "provider", id: "same", why: "w" }, AT));
    assert.equal(same.form.secret?.note, "llm.example.net is not an address Filament's catalogue knows: the key goes there.", "its own host is no other place");
    same.ended(null);
    const moved = up(await s.asks.card({ for: "provider", id: "oa", why: "w" }, AT));
    s.doc.upstreams[0].modelsPath = "https://elsewhere.example.org/models";
    assert.deepEqual(await moved.keep("sk-good", LIVE), { kept: false, said: "OpenAI's address changed since this card went up: nothing was kept" });
    assert.deepEqual([s.tried.length, s.changed.length], [0, 0], "never tested there");
  });

  // (fails before: yes — its address was read before its test and the key written after, whatever changed meanwhile)
  test("a provider changed while its key is tested keeps nothing: the key is written at the version it was tested at", async () => {
    const s = secretAsks({ upstreams: [PROV], test: async (u) => ((s.at.version += 1), providerTest(u)) });
    const c = up(await s.asks.card({ for: "provider", id: "prov", why: "w" }, AT));
    assert.deepEqual(await c.keep("sk-good", LIVE), { kept: false, said: "Prov changed while its key was tested: nothing was kept. Type it again, or press Not now" });
    assert.deepEqual([s.changed, s.tested, s.doc.upstreams[0].apiKey], [[], [], "old"]);
  });

  // (fails before: yes — a stop while the key was tested still kept it, after the agent was told nothing was)
  test("the card's wait ended while its key is tested: nothing is kept", async () => {
    const stop = new AbortController();
    const s = secretAsks({ upstreams: [PROV], test: async (u) => (stop.abort(), providerTest(u)) });
    const c = up(await s.asks.card({ for: "provider", id: "prov", why: "w" }, AT));
    assert.deepEqual(await c.keep("sk-good", stop.signal), { kept: false, said: "the card's wait ended before it was kept (the turn stopped, or ended): nothing was kept" });
    assert.deepEqual([s.changed, s.doc.upstreams[0].apiKey], [[], "old"]);
  });

  // (fails before: yes — the card judged the whole address, so OpenAI's own saved with /v1 read as unknown)
  test("an address is known by where a key sent to it goes: a catalogue plan's scheme and host, whatever path it adds", () => {
    for (const url of ["https://api.openai.com", "https://api.openai.com/v1", "HTTPS://API.OPENAI.COM/v1/", "https://api.z.ai/api/coding/paas/v4", "https://ws-1.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1", "http://localhost:11434/v1"])
      assert.equal(catalogueOrigin(url), true, url);
    for (const url of ["http://api.openai.com/v1", "https://api.openai.com.evil.example/v1", "https://evil.example/api.openai.com", "https://a.b.ap-southeast-1.maas.aliyuncs.com/v1", "https://api.openai.com:8443/v1", "", "not a url"])
      assert.equal(catalogueOrigin(url), false, url);
  });

  // (fails before: yes — as above)
  test("a provider whose address moved since its card went up keeps nothing, and its key is never sent to the new one", async () => {
    const s = secretAsks({ upstreams: [PROV], test: providerTest });
    const c = up(await s.asks.card({ for: "provider", id: "prov", why: "w" }, AT));
    s.doc.upstreams[0].baseUrl = "https://elsewhere.example.org/v1";
    assert.deepEqual(await c.keep("sk-good", LIVE), { kept: false, said: "Prov's address changed since this card went up: nothing was kept" });
    assert.deepEqual([s.tried.length, s.changed.length], [0, 0]);
    s.doc.upstreams.length = 0;
    assert.deepEqual(await c.keep("sk-good", LIVE), { kept: false, said: "Prov is no longer among the providers: nothing was kept" });
  });

  // (fails before: yes — as above)
  test("a provider that is none, a coding agent, or one that takes no key is refused in words, and the chat may ask again", async () => {
    const s = secretAsks({ upstreams: [PROV, OPENAI, CODEX, { id: "q", name: "Qoder", type: "qoder", enabled: true }] });
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "provider", id: "nope", why: "w" }, AT)).error, 'Not asked: Filament has no provider "nope" — its providers: prov, oa.');
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "provider", id: "codex", why: "w" }, AT)).error, 'Not asked: codex is a coding agent — its sign-in key is asked for with for: "agent".');
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "provider", id: "q", why: "w" }, AT)).error, "Not asked: Qoder takes no API key here (it signs in its own way, under Settings › Providers).");
    assert.ok((await s.asks.card({ for: "provider", id: "prov", why: "w" }, AT)).ok, "a refusal holds no card open");
  });

  /** @param {{ ways?: any[], busy?: boolean, end?: any, hold?: boolean }} [o]  `hold`: its sign-in ends only when cancelled */
  const fakeLogins = (o = {}) => {
    /** @type {any[]} */
    const calls = [];
    /** @type {(e: any) => void} */
    let ends = () => {};
    return {
      calls,
      keyWays: async () => o.ways ?? [{ way: "api-key", name: "API key", label: "OpenAI API key", variable: "OPENAI_API_KEY" }],
      signIn: async (/** @type {string} */ id, /** @type {any} */ w) => {
        calls.push([id, w]);
        if (o.busy) throw Object.assign(new Error("a sign-in runs"), { status: 409 });
        return { signIn: { at: 5 } };
      },
      cancelSignIn: async (/** @type {string} */ id) => (calls.push(["cancel", id]), ends({ outcome: "cancelled" }), true),
      endOf: async (/** @type {string} */ id, /** @type {number} */ since) => {
        calls.push(["endOf", id, since]);
        if (o.hold) return new Promise((r) => (ends = r));
        return o.end === undefined ? { outcome: "signed-in" } : o.end;
      },
    };
  };

  // (fails before: yes — as above)
  test("a coding agent's key: signed in with as its account's sign-in does, and never the asking agent's own", async () => {
    const logins = fakeLogins();
    const s = secretAsks({ upstreams: [CODEX, { ...CODEX, id: "codex-off", enabled: false }], logins });
    assert.match(/** @type {any} */ (await s.asks.card({ for: "agent", id: "codex", why: "w" }, { ...AT, own: "codex" })).error, /^Not asked: Codex is the agent you run as, and a new key starts your process again/);
    assert.match(/** @type {any} */ (await s.asks.card({ for: "agent", id: "codex-off", why: "w" }, AT)).error, /^Not asked: Codex is switched off or cannot sign in here/);
    assert.match(/** @type {any} */ (await s.asks.card({ for: "agent", id: "prov", why: "w" }, AT)).error, /^Not asked: Filament has no coding agent "prov" — its coding agents: codex, codex-off\./);
    const c = up(await s.asks.card({ for: "agent", id: "codex", why: "To run the review." }, AT));
    assert.deepEqual(c.form.secret, { for: "agent", id: "codex", name: "api-key", label: "Codex's OpenAI API key", host: null, note: "Kept sealed in Codex's environment as OPENAI_API_KEY: its own commands can read it, as they read every key it runs with.", replaces: true, why: "To run the review." });
    assert.deepEqual(await c.keep("sk-agent", LIVE), { kept: true, works: true, said: "Codex signed in with it" });
    assert.deepEqual(logins.calls, [["codex", { way: "api-key", key: "sk-agent" }], ["endOf", "codex", 5]]);
    c.ended(null);
    const outcomes = [
      [{ end: { outcome: "failed" } }, { kept: false, said: "Codex did not sign in with it: nothing was kept. Check it, and type it again or press Not now" }],
      [{ end: { outcome: "cancelled" } }, { kept: false, said: "the sign-in was cancelled: nothing was kept" }],
      [{ end: { outcome: "key-kept" } }, { kept: true, works: null, said: "Codex could not check it before its next turn" }],
      [{ end: null }, { kept: true, works: null, said: "Codex is still checking it: Settings › Coding agents says how it ends" }],
      [{ busy: true }, { kept: false, said: "Codex is signing in already: let that sign-in end, then type it again" }],
    ];
    for (const [o, want] of outcomes) {
      const t = secretAsks({ upstreams: [CODEX], logins: fakeLogins(o) });
      const k = up(await t.asks.card({ for: "agent", id: "codex", why: "w" }, AT));
      assert.deepEqual(await k.keep("sk-agent", LIVE), want, JSON.stringify(o));
    }
  });

  // (fails before: yes — a stop while the sign-in was checked left the key in place, after the agent was told nothing was)
  test("the card's wait ended while its sign-in is checked: the sign-in is cancelled, which puts back the key before it", async () => {
    const logins = fakeLogins({ hold: true });
    const s = secretAsks({ upstreams: [CODEX], logins });
    const c = up(await s.asks.card({ for: "agent", id: "codex", why: "w" }, AT));
    const stop = new AbortController();
    const keeping = c.keep("sk-agent", stop.signal);
    await until(() => logins.calls.some((x) => x[0] === "endOf"), "its sign-in under way");
    stop.abort();
    assert.deepEqual(await keeping, { kept: false, said: "the card's wait ended before it was kept (the turn stopped, or ended): nothing was kept" });
    assert.deepEqual(logins.calls.map((x) => x[0]), ["codex", "endOf", "cancel"]);
  });

  // (fails before: yes — as above)
  test("a coding agent with no key way, or several and none named, is refused in words that name them", async () => {
    const none = secretAsks({ upstreams: [CODEX], logins: fakeLogins({ ways: [] }) });
    assert.match(/** @type {any} */ (await none.asks.card({ for: "agent", id: "codex", why: "w" }, AT)).error, /^Not asked: Codex names no way to sign in with a key here/);
    const ways = [{ way: "api-key", name: "API key", label: "OpenAI API key", variable: "OPENAI_API_KEY" }, { way: "azure", name: "Azure key", label: "Azure key", variable: "AZURE_OPENAI_API_KEY" }];
    const two = secretAsks({ upstreams: [CODEX], logins: fakeLogins({ ways }) });
    assert.equal(/** @type {any} */ (await two.asks.card({ for: "agent", id: "codex", why: "w" }, AT)).error, "Not asked: name Codex's key way in name — api-key (API key), azure (Azure key).");
    const named = up(await two.asks.card({ for: "agent", id: "codex", name: "AZURE_OPENAI_API_KEY", why: "w" }, AT));
    assert.deepEqual([named.form.secret?.name, named.form.secret?.label, named.form.secret?.replaces], ["azure", "Codex's Azure key", false], "named by its variable too");
  });

  // (fails before: yes — as above)
  test("an app's secret: one its app names, in the Space of the chat's project, sealed as its Secrets… sheet seals one", async () => {
    /** @type {any[]} */
    const set = [];
    const apps = {
      projectOf: (/** @type {string} */ chain) => (chain === "c1" ? "proj" : null),
      secretsOf: (/** @type {string} */ _p, /** @type {string} */ n) => (n === "web" ? { ok: true, secrets: [{ name: "STRIPE_KEY", set: true, handed: true }, { name: "DB_URL", set: false, handed: false }] } : { ok: false, error: `there is no app ${n}` }),
      setSecret: (/** @type {string} */ p, /** @type {string} */ n, /** @type {string} */ k, /** @type {string} */ v) => (set.push([p, n, k, v]), v === "reject" ? { ok: false, error: "that value is too long" } : { ok: true }),
    };
    const s = secretAsks({ apps });
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "app", id: "web", name: "STRIPE_KEY", why: "w" }, { ...AT, chain: "c2" })).error, "Not asked: this chat's project has no Space, so it has no apps whose secrets Filament keeps.");
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "app", id: "nope", name: "X", why: "w" }, AT)).error, "Not asked: there is no app nope.");
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "app", id: "web", why: "w" }, AT)).error, "Not asked: name the secret in name — it names STRIPE_KEY, DB_URL.");
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "app", id: "web", name: "NOPE", why: "w" }, AT)).error, "Not asked: the app web names no secret NOPE — it names STRIPE_KEY, DB_URL.");
    const c = up(await s.asks.card({ for: "app", id: "web", name: "STRIPE_KEY", why: "To take payments." }, AT));
    assert.deepEqual(c.form.secret, { for: "app", id: "web", name: "STRIPE_KEY", label: "the app web's secret STRIPE_KEY", host: null, note: "Its commands get it in their environment: an agent that changes the app could make them show it.", replaces: true, why: "To take payments." });
    assert.deepEqual(await c.keep("reject", LIVE), { kept: false, said: "that value is too long. Type it again, or press Not now" });
    assert.deepEqual(await c.keep("sk_live_1", LIVE), { kept: true, works: null, said: "its commands get it from their next run" });
    assert.deepEqual(set, [["proj", "web", "STRIPE_KEY", "reject"], ["proj", "web", "STRIPE_KEY", "sk_live_1"]]);
    c.ended(null);
    const unhanded = up(await s.asks.card({ for: "app", id: "web", name: "DB_URL", why: "w" }, AT));
    assert.deepEqual(await unhanded.keep("postgres://x", LIVE), { kept: true, works: null, said: "its commands get it once the app's Keep names it" });
    assert.match(/** @type {any} */ (await secretAsks().asks.card({ for: "app", id: "web", name: "X", why: "w" }, AT)).error, /this chat's project has no Space/, "no apps at all");
  });

  // (fails before: yes — as above)
  test("one card a chat; a Not now holds for its place in that turn alone; another machine's agents' chat asks none", async () => {
    const s = secretAsks({ upstreams: [PROV, OPENAI, CODEX] });
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "provider", id: "prov", why: "w" }, { ...AT, fenced: true })).error, "Not asked: this chat was started by another machine's agents, and what Filament keeps here is the person's.");
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "provider", id: "prov", why: "w" }, { ...AT, chain: null })).error, "Not asked: this call stands in no chat, so no card can ask the person.");
    const first = up(await s.asks.card({ for: "provider", id: "prov", why: "w" }, AT));
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "provider", id: "oa", why: "w" }, AT)).error, "Not asked: a card of yours asking for a secret is up already; one asks at a time.");
    assert.ok((await s.asks.card({ for: "provider", id: "oa", why: "w" }, { ...AT, chain: "c2" })).ok, "another chat asks its own");
    first.ended({ outcome: "declined" });
    assert.equal(/** @type {any} */ (await s.asks.card({ for: "provider", id: "prov", why: "again" }, AT)).error, "Not asked: the person said Not now to this one in this turn. Go on without it, or say in your answer what it is for.");
    const other = up(await s.asks.card({ for: "provider", id: "oa", why: "w" }, AT));
    other.ended({ outcome: "declined", reason: "nobody could be asked here" });
    assert.ok((await s.asks.card({ for: "provider", id: "oa", why: "w" }, AT)).ok, "nobody to ask is no Not now of the person's");
    const next = await s.asks.card({ for: "provider", id: "prov", why: "w" }, { ...AT, chain: "c3", turn: "t1" });
    assert.ok(next.ok, "a Not now is its chat's");
    const s2 = secretAsks({ upstreams: [PROV] });
    up(await s2.asks.card({ for: "provider", id: "prov", why: "w" }, AT)).ended({ outcome: "declined" });
    assert.ok((await s2.asks.card({ for: "provider", id: "prov", why: "w" }, { ...AT, turn: "t2" })).ok, "the person's next turn may ask again");
    // (fails before: yes — a call that named no turn held its Not now for every turn after, until a restart)
    const s3 = secretAsks({ upstreams: [PROV] });
    up(await s3.asks.card({ for: "provider", id: "prov", why: "w" }, { ...AT, turn: null })).ended({ outcome: "declined" });
    assert.ok((await s3.asks.card({ for: "provider", id: "prov", why: "w" }, { ...AT, turn: null })).ok, "a call that names no turn holds its Not now for none");
  });

  // (fails before: yes — as above)
  test("a coding agent asking is named as its card names it; what the agent hears never holds the value", async () => {
    const s = secretAsks({ upstreams: [PROV, CODEX] });
    const c = up(await s.asks.card({ for: "provider", id: "prov", why: "w" }, { ...AT, own: "codex" }));
    assert.deepEqual([c.form.agent, c.form.title], ["Codex", "Codex asks for Prov's API key"]);
    const f = c.form;
    assert.equal(secretSaid(f, { outcome: "kept", kept: { works: true, said: "Prov answered with it" } }, 2), "Kept (ask 2): Prov's API key is in place — Prov answered with it. Its value is never shown to you; go on with the work that needed it.");
    assert.equal(secretSaid(f, { outcome: "declined" }), "The person said Not now: nothing was kept, and Prov's API key is not asked for again this turn. Go on without it, or say in your answer what it is for.");
    assert.equal(secretSaid(f, { outcome: "declined", reason: "nobody could be asked here" }), "Not asked: nobody could be asked here. Tell the person what you need and where it goes; they can set it themselves.");
    assert.equal(secretSaid(f, null, 1), "No answer (ask 1): the card was let go before the person answered (the turn stopped, or it ended), and nothing was kept.");
  });

  // (fails before: yes — as above)
  test("the loop's call: its card waits in place, and whatever ends the wait lets the chat ask again", async () => {
    const s = secretAsks({ upstreams: [PROV, OPENAI] });
    /** @type {any[]} */
    const put = [];
    const r = await secretCall(s.asks, { for: "provider", id: "prov", why: "w" }, AT, async (form, keep) => (put.push([form.secret?.label, typeof keep]), { outcome: "declined" }));
    assert.deepEqual(r, { ok: true, text: "The person said Not now: nothing was kept, and Prov's API key is not asked for again this turn. Go on without it, or say in your answer what it is for." });
    assert.deepEqual(put, [["Prov's API key", "function"]]);
    await assert.rejects(secretCall(s.asks, { for: "provider", id: "oa", why: "w" }, AT, async () => { throw new Error("the page went"); }));
    assert.ok((await s.asks.card({ for: "provider", id: "oa", why: "w" }, AT)).ok, "a wait that threw holds no card open");
  });
});

describe("a coding agent's call held on its card (held-asks.js, the secret's kind)", () => {
  // (fails before: yes — the held card was Filament's ask alone: no other tool, no keeper beside its card)
  test("the card goes up on the agent's own call with its keeper beside it; one that could not be made numbers none", async () => {
    /** @type {any[]} */
    const forms = [];
    /** @type {(a: any) => void} */
    let settle = () => {};
    /** @type {any[]} */
    const ended = [];
    /** @type {() => void} */
    let made = () => {};
    const making = new Promise((r) => (made = () => r(undefined)));
    const keeper = async () => ({ kept: /** @type {const} */ (false), said: "" });
    const held = createHeldAsks({
      kind: {
        tool: SECRET,
        noun: "card",
        read: secretOwnOf,
        open: async (q) => {
          if (q.id === "bad") return { ok: false, error: "Not asked: no such place." };
          await making;
          return { ok: true, form: fromSecretAsk({ secret: { ...SEC, why: q.why } }), keep: keeper, ended: (a) => ended.push(a?.outcome) };
        },
        said: secretSaid,
      },
    });
    const at = { chain: "c1", withinMs: 5_000, askPerson: (/** @type {any} */ form) => (forms.push(form), new Promise((r) => (settle = r))), callOf: async () => ({ id: "call-7", round: 1 }) };
    assert.deepEqual(await held.call({ for: "provider", id: "bad", why: "w" }, at), { text: "Not asked: no such place.", isError: true });
    const call = held.call({ for: "provider", id: "prov", why: "To list its models." }, at);
    assert.deepEqual(await held.call({ ask: 1 }, at), { text: "ask 1 is still being put on the developer's page: call secret with ask 1 alone again in a moment", isError: true });
    assert.deepEqual(await held.call({ for: "provider", id: "oa", why: "w" }, at), { text: "your card waiting is ask 1: call secret with ask 1 alone to go on waiting for its answer", isError: true });
    made();
    await until(() => forms.length === 1, "the card asked");
    assert.deepEqual([forms[0].call, forms[0].kind, forms[0].detail], ["call-7", "secret", "To list its models."]);
    assert.equal(keeperOf(forms[0]), keeper, "its keeper beside the card it is asked with");
    settle({ outcome: "kept", kept: { works: true, said: "Prov answered with it" } });
    assert.deepEqual(await call, { text: "Kept (ask 1): Prov's API key is in place — Prov answered with it. Its value is never shown to you; go on with the work that needed it." });
    assert.deepEqual(ended, ["kept"]);
  });
});

describe("through the app: the value reaches its provider and nothing else", () => {
  const GOOD = "sk-GOOD-7f3a9c1e5b2d4086";
  const BAD = "sk-BAD-0c4e8a2f6b1d3957";
  const AGENT_KEY = "sk-AGENTCALL-5d2b9e7a1c";
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let brainUp;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let prov;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {(call: any) => any} */
  let brain = () => undefined;
  const root = mkdtempSync(join(tmpdir(), "filament-secret-card-"));
  const projDir = join(root, "project");
  const seenLog = join(root, "seen.jsonl");
  before(async () => {
    mkdirSync(projDir);
    brainUp = await fakeUpstream(async (/** @type {any} */ call) => {
      if (call.kind !== "anthropic") return undefined;
      if (!call.body?.tools?.length) return anthropicReply("A title", { model: "brain-model" });
      return brain(call);
    });
    // The provider the key is for: its model list answers only the key it was given.
    prov = await fakeUpstream(async (/** @type {any} */ call) => {
      if (!String(call.path).includes("/models")) return undefined;
      return call.headers.authorization === `Bearer ${GOOD}` || call.headers.authorization === `Bearer ${AGENT_KEY}` ? { status: 200, json: { object: "list", data: [{ id: "p-1", object: "model" }] } } : { status: 401, json: { error: { message: "invalid key" } } };
    });
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: brainUp.url, apiKey: "s", enabled: true },
          { id: "prov", name: "Prov", type: "openai-compatible", baseUrl: `${prov.url}/v1`, apiKey: "old-key", enabled: true },
          { id: "plain", name: "plain", type: "acp", acp: { command: NODE, args: [join(FIXTURES, "fake-acp-agent.mjs")], env: { FAKE_ACP_SEEN: seenLog }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = [
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "plain/*", upstream: "plain", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await brainUp?.close();
    await prov?.close();
    await removeDirs(root);
  });

  /** @param {string} model */
  const session = async (model) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain" } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { res, runId: String(res.headers.get("x-filament-request-id")) };
  };
  /** @param {string} runId @returns {Promise<any[]>} */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events || [];
  /** The secret's card the run shows, its `n`th. @param {string} runId @param {number} [n] */
  const cardOf = (runId, n = 1) => until(async () => (await runEvents(runId)).filter((e) => e.type === "ask" && e.form?.kind === "secret")[n - 1] || null, `the run's secret card ${n}`, { timeoutMs: 20_000 });
  /** @param {string} runId @param {string} ask @param {string} value */
  const type = async (runId, ask, value) => {
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/asks/${encodeURIComponent(ask)}/secret`, { method: "POST", body: { value } });
    return { status: r.status, body: await r.json() };
  };
  /** What a coding agent's turn said, its words streamed. @param {Response} res */
  const saidOf = async (res) => {
    let said = "";
    for (const { event, data } of parseSse(await res.text())) if (event !== "filament_run" && data?.type === "content_block_delta") said += data.delta?.text ?? "";
    return said;
  };
  /** The tool results a request carries last. @param {any} body */
  const lastResults = (body) => {
    const m = body.messages.at(-1);
    return Array.isArray(m?.content) ? m.content.filter((/** @type {any} */ c) => c?.type === "tool_result") : [];
  };
  /** @param {any} r */
  const resultText = (r) => (typeof r.content === "string" ? r.content : (r.content || []).map((/** @type {any} */ c) => c.text || "").join(""));
  /** Every file under `dir`, each read whole. @param {string} dir @returns {{ path: string, text: string }[]} */
  const filesUnder = (dir) =>
    readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((d) => d.isFile())
      .map((d) => {
        const path = join(d.parentPath, d.name);
        return { path, text: readFileSync(path, "latin1") };
      });
  /** Where `value` shows in what Filament keeps and serves, for one run. @param {string} value @param {string} runId @param {string} chat */
  const seenAt = async (value, runId, chat) => {
    const at = [];
    if (JSON.stringify(brainUp.received).includes(value)) at.push("a model's request");
    if (JSON.stringify(await runEvents(runId)).includes(value)) at.push("the run's events");
    if ((await (await shim.api(`/api/sessions/${encodeURIComponent(chat)}/transcript`)).text()).includes(value)) at.push("the chat's transcript");
    if (JSON.stringify(await shim.records(200)).includes(value)) at.push("the request records");
    if (existsSync(seenLog) && readFileSync(seenLog, "utf8").includes(value)) at.push("the coding agent's own log");
    for (const f of filesUnder(shim.dataDir)) if (f.text.includes(value)) at.push(f.path);
    return at;
  };

  // (fails before: yes — the native loop had no secret tool: an agent asked for a key in chat, where every model read it)
  test("the native agent asks; a key its provider refuses is not kept; the good one is, tested there; Not now holds for the turn", { timeout: 90_000 }, async () => {
    const id = await session("brain-model");
    const secretCall = (/** @type {string} */ use, /** @type {string} */ why) => anthropicReply("", { model: "brain-model", stop: "tool_use", blocks: [{ type: "tool_use", id: use, name: SECRET, input: { for: "provider", id: "prov", why } }] });
    /** @type {any[]} */
    const asked = [];
    brain = (/** @type {any} */ call) => {
      asked.push(call.body);
      const last = lastResults(call.body).map(resultText).join("");
      if (asked.length === 1) return secretCall("s1", "To list Prov's models.");
      if (asked.length === 2) return secretCall("s2", "Once more, to check the card's Not now.");
      if (asked.length === 3) return secretCall("s3", "And again in the same turn.");
      return anthropicReply(`Done: ${last.slice(0, 20)}`, { model: "brain-model" });
    };
    brainUp.reset();
    prov.reset();
    const { res, runId } = await turn(id, "set Prov up");
    const card = await cardOf(runId);
    assert.ok(asked[0].tools.some((/** @type {any} */ t) => t.name === SECRET), "the chat's own agent is offered it");
    assert.deepEqual([card.call, card.waits, card.form.from, card.form.title, card.form.detail], ["s1", true, "filament-secret", "The agent asks for Prov's API key", "To list Prov's models."]);
    assert.deepEqual([card.form.secret.host, card.form.secret.replaces], [new URL(prov.url).host, true]);
    assert.match(String(card.form.secret.note), /is not an address Filament's catalogue knows: the key goes there\.$/);

    const refused = await type(runId, card.id, BAD);
    assert.deepEqual(refused, { status: 200, body: { kept: false, said: `${new URL(prov.url).host} refused this key (HTTP 401): nothing was kept. Check it, and type it again or press Not now` } });
    assert.equal(/** @type {any} */ (shim.app).config.upstreams.find((/** @type {any} */ u) => u.id === "prov").apiKey, "old-key", "a refused key is not kept");
    const answered = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: card.id, outcome: "answered", answers: {} } });
    assert.equal(answered.status, 400, "the answer route takes no value for it");
    const kept = await type(runId, card.id, `  ${GOOD}  `);
    assert.deepEqual(kept, { status: 200, body: { kept: true, works: true, said: "Prov answered with it" } });
    assert.equal(/** @type {any} */ (shim.app).config.upstreams.find((/** @type {any} */ u) => u.id === "prov").apiKey, GOOD, "kept where it belongs");
    assert.ok(prov.received.some((c) => c.headers.authorization === `Bearer ${GOOD}`), "tested at its provider");
    assert.equal((await type(runId, card.id, GOOD)).status, 409, "settled: no second value");

    const second = await cardOf(runId, 2);
    const no = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: second.id, outcome: "declined" } });
    assert.equal(no.status, 200, await no.clone().text());
    await res.text();
    assert.equal(asked.length, 4);
    assert.equal(lastResults(asked[1]).map(resultText).join(""), "Kept: Prov's API key is in place — Prov answered with it. Its value is never shown to you; go on with the work that needed it.");
    assert.equal(lastResults(asked[2]).map(resultText).join(""), "The person said Not now: nothing was kept, and Prov's API key is not asked for again this turn. Go on without it, or say in your answer what it is for.");
    assert.match(lastResults(asked[3]).map(resultText).join(""), /Not asked: the person said Not now to this one in this turn\./);
    const events = await runEvents(runId);
    assert.deepEqual(events.filter((e) => e.type === "ask-end").map((e) => [e.call, e.outcome, e.words]), [["s1", "kept", ["Kept — Prov answered with it"]], ["s2", "declined", ["Not now"]]]);

    assert.deepEqual(await seenAt(GOOD, runId, id), [], "the kept key: at its provider alone");
    assert.deepEqual(await seenAt(BAD, runId, id), [], "the refused key: nowhere");
  });

  // (fails before: yes — a coding agent was served no secret tool)
  test("a coding agent asks over Filament's tools; what it reads is how it went; its own sign-in it may not ask for", { timeout: 90_000 }, async () => {
    const id = await session("plain/fake-a");
    const { res, runId } = await turn(id, `~mcpcall secret ${JSON.stringify({ for: "provider", id: "prov", why: "To list Prov's models." })}`);
    const card = await cardOf(runId);
    assert.deepEqual([card.form.from, card.form.title, card.form.secret.label], ["filament-secret", "plain asks for Prov's API key", "Prov's API key"]);
    assert.ok(card.call, "on the agent's own call");
    assert.deepEqual(await type(runId, card.id, AGENT_KEY), { status: 200, body: { kept: true, works: true, said: "Prov answered with it" } });
    assert.match(await saidOf(res), /mcp:Kept \(ask 1\): Prov's API key is in place — Prov answered with it\./);
    const opened = readFileSync(seenLog, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((s) => s.what === "open");
    assert.ok(opened.some((s) => s.tools?.some((/** @type {any} */ t) => t.name === SECRET)), "listed as its session opens");
    assert.match(String(opened.at(-1).mcpInstructions || ""), /Its `secret` asks the person for an API key, a token or an app's secret on a card/);

    const own = await turn(id, `~mcpcall secret ${JSON.stringify({ for: "agent", id: "plain", why: "To sign in." })}`);
    assert.match(await saidOf(own.res), /mcp:error:Not asked: plain is the agent you run as/);

    // (fails before: yes — a coding agent's Not now was held by memory's row of its turn, which a turn may have none of)
    const ask = JSON.stringify({ for: "provider", id: "prov", why: "Once more." });
    const third = await turn(id, `~mcpcall secret ${ask}\n~mcpthen secret ${ask}`);
    const no = await cardOf(third.runId);
    assert.equal((await shim.api(`/api/runs/${encodeURIComponent(third.runId)}/answer`, { method: "POST", body: { ask: no.id, outcome: "declined" } })).status, 200);
    const thirdSaid = await saidOf(third.res);
    assert.match(thirdSaid, /mcp:The person said Not now \(ask \d+\): nothing was kept/);
    assert.match(thirdSaid, /mcp:error:Not asked: the person said Not now to this one in this turn\./, "not again in its turn");
    const fourth = await turn(id, `~mcpcall secret ${ask}`);
    const again = await cardOf(fourth.runId);
    assert.equal((await shim.api(`/api/runs/${encodeURIComponent(fourth.runId)}/answer`, { method: "POST", body: { ask: again.id, outcome: "declined" } })).status, 200, "the next turn asks again");
    assert.match(await saidOf(fourth.res), /mcp:The person said Not now/);

    assert.deepEqual(await seenAt(AGENT_KEY, runId, id), [], "at its provider alone");
  });
});

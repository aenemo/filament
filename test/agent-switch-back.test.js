// Back on a coding agent whose own session of the chat is up and warm (the owner's of 12-19: "let's decide a budget for
// it, if we go back and the budget is around 20K tokens then we come back otherwise create a new session"; the budget
// the instant line): the turns it missed, weighed Whole, within the instant line and, with what its session holds,
// within its line — it goes on in it, handed them Whole; past either, the switch starts a fresh session by the order.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAKE_ACP_AGENT, startApp } from "./helpers/app.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";
import { takeShellExits, tellLater } from "../src/adapters/tools/hands.js";
import { removeDirs } from "./helpers/wait.js";

describe("back on a coding agent whose own session is up", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  let projDir = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-agent-back-"));
    projDir = join(root, "project");
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    shim = await startApp({
      configure: (cfg) => {
        const env = { FAKE_ACP_CALLS: join(root, "calls.jsonl"), FAKE_ACP_LOG: join(root, "prompts.jsonl"), FAKE_ACP_SESSION_CAPS: "resume,close" };
        const agent = (/** @type {string} */ id) => ({ id, name: id, type: "acp", acp: { command: scriptNode(), args: [FAKE_ACP_AGENT], env, cwdDefault: projDir, permissions: "allow-all", hints: false } });
        cfg.upstreams = [agent("ag"), agent("bg")];
        cfg.routes = [
          { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
          { match: "bg/*", upstream: "bg", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
  });
  /** A message as the page sends it — on `model`, switched to with it, sent as it is past the switch's card —: its answer
   *  and what its turn noted. @param {string} id @param {string} content @param {string} [model] */
  const send = async (id, content, model) => {
    const body = model ? { stream: false, content, settingsPatch: { model: { name: model } }, sendAsIs: true } : { stream: false, content };
    const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body });
    const reply = /** @type {any} */ (await r.json().catch(() => null));
    const rid = r.headers.get("x-filament-request-id");
    const rec = r.status === 200 && rid ? await shim.record(rid) : null;
    return { status: r.status, body: reply, notes: /** @type {string[]} */ ([...(rec?.priorChanges || []), ...(rec?.changes || [])]) };
  };
  /** The prompts the agents heard, each with its session. @returns {{ sessionId: string, text: string }[]} */
  const prompts = () => readFileSync(join(root, "prompts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  /**
   * A chat of ag's on fake-a (`instantTokens` its instant line) whose turns say `ones`, then bg's that says `two`, then
   * back on ag, on `to`: what the composer said the turn would do, what it did — the person's message, or Filament's
   * wake (`woken`) —, and the session of ag's first and last prompts.
   * @param {number} instantTokens @param {string[]} ones @param {string} two @param {{ to?: string, woken?: boolean }} [o]
   */
  const back = async (instantTokens, ones, two, { to = "ag/fake-a", woken = false } = {}) => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "ag/fake-a", preset: "plain", settings: { context: { compaction: { instantTokens } } } } });
    assert.equal(created.status, 200, await created.clone().text());
    const id = String((await created.json()).id);
    for (const one of ones) assert.equal((await send(id, one)).status, 200);
    const first = prompts().at(-1);
    const away = await send(id, two, "bg/fake-a");
    assert.equal(away.status, 200, JSON.stringify(away.body));
    const moved = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { model: { name: to } } } });
    assert.equal(moved.status, 200, await moved.clone().text());
    const next = /** @type {any} */ (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/switch/next`)).json()).move;
    const went = woken ? await wake(id) : await send(id, "three", to);
    assert.equal(went.status, 200, JSON.stringify(went.body));
    return { next, went, first, last: prompts().at(-1) };
  };

  /** The chat's wake, as Filament sends it once its command ended: its answer, and what its turn noted. @param {string} id */
  const wake = async (id) => {
    tellLater({ session: id, agent: null }, { id: "bg_back", command: "npm test", code: 0, text: "[Filament: your background command bg_back ended: `npm test` exited with code 0 after 1s.]" }, { now: false });
    try {
      const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "", wake: true, stream: false } });
      const body = /** @type {any} */ (await r.json().catch(() => null));
      const rid = r.headers.get("x-filament-request-id");
      const rec = r.status === 200 && rid ? await shim.record(rid) : null;
      return { status: r.status, body, notes: /** @type {string[]} */ ([...(rec?.priorChanges || []), ...(rec?.changes || [])]) };
    } finally {
      takeShellExits({ session: id, agent: null });
    }
  };

  // (fails before: yes — what it missed was handed Folded, however small)
  test("what it missed within the instant line, the chat before it past it: it goes on in its session, handed the turns it missed Whole", async () => {
    const { next, went, first, last } = await back(2_000, [`one ${"words ".repeat(2500)}`], `two ${"words ".repeat(40)}`);
    assert.equal(next?.way, "resume", JSON.stringify(next));
    assert.equal(last?.sessionId, first?.sessionId, "its own session goes on");
    assert.match(String(last?.text), new RegExp(`two ${"words ".repeat(40).trim()}[^]*three$`), "the turn it missed, whole");
    assert.ok(went.notes.some((n) => n.includes("ag's own session of this chat is still up: it goes on in it, handed the turns it missed from Filament's copy as Whole (what a session missed within the instant line goes whole)")), went.notes.join("\n"));
  });

  // (fails before: yes — it went on in its session, handed them all)
  test("what it missed past the instant line: a fresh session from Filament's copy", async () => {
    const { next, went, first, last } = await back(500, ["one"], `two ${"words ".repeat(800)}`);
    assert.notEqual(next?.way, "resume", JSON.stringify(next));
    assert.notEqual(last?.sessionId, first?.sessionId, "a fresh session");
    assert.ok(went.notes.some((n) => n.includes("and ag's own session of this chat is let go: the turns it missed meanwhile weigh past the instant line, so this turn starts a fresh agent session")), went.notes.join("\n"));
  });

  // (fails before: yes — as above)
  test("within the instant line, but past its line with what its session holds: a fresh session from Filament's copy", async () => {
    // Its line is 170,000 tokens of fake-a's 200,000; what it holds at its first turn would read as its prompt and tools.
    const { next, went, first, last } = await back(20_000, ["one", "again ~holds 169500"], `two ${"words ".repeat(800)}`);
    assert.notEqual(next?.way, "resume", JSON.stringify(next));
    assert.notEqual(last?.sessionId, first?.sessionId, "a fresh session");
    assert.ok(went.notes.some((n) => n.includes("and ag's own session of this chat is let go: with the turns it missed it would be past its line, so this turn starts a fresh agent session")), went.notes.join("\n"));
  });

  // (fails before: no — it went on in its session then too, handed them Folded; it guards the line off, and the review of
  // 12-19: unweighed, they went Whole however big)
  test("with the instant line off, it goes on in its session, handed what it missed in the chat's form, as before", async () => {
    const { next, went, first, last } = await back(0, ["one"], `two ${"words ".repeat(800)}`);
    assert.equal(next?.way, "resume", JSON.stringify(next));
    assert.equal(last?.sessionId, first?.sessionId, "its own session goes on");
    assert.ok(went.notes.some((n) => n.includes("handed the turns it missed from Filament's copy as Folded (a switch starts from Folded where no form was chosen)")), went.notes.join("\n"));
    // A wake takes the form the card suggests: the chat's too.
    const woken = await back(0, ["one"], `two ${"words ".repeat(800)}`, { woken: true });
    assert.ok(woken.went.notes.some((n) => n.includes("handed the turns it missed from Filament's copy as Folded")), woken.went.notes.join("\n"));
  });

  // (fails before: yes — the review of 12-19: back on another of its models, it went on in its session, which wrote all
  // it held to the new model's cache)
  test("back on another of its models: what its session holds with what it missed weighs against the instant line too", async () => {
    const big = await back(20_000, ["one", "again ~holds 40000"], "two", { to: "ag/fake-b" });
    assert.notEqual(big.next?.way, "resume", JSON.stringify(big.next));
    assert.notEqual(big.last?.sessionId, big.first?.sessionId, "a fresh session");
    assert.ok(big.went.notes.some((n) => n.includes("and ag's own session of this chat is let go: it ran on fake-a, and going on in it on fake-b would write all it holds to the new model's cache")), big.went.notes.join("\n"));
    const small = await back(20_000, ["one"], "two", { to: "ag/fake-b" });
    assert.equal(small.next?.way, "resume", JSON.stringify(small.next));
    assert.equal(small.last?.sessionId, small.first?.sessionId, "its own session goes on");
  });

  // (fails before: yes — a wake back on it went on in its session, handed what it missed Folded)
  test("a wake back on it takes the same: within the line it goes on in its session, handed what it missed Whole", async () => {
    const { went, first, last } = await back(20_000, ["one"], `two ${"words ".repeat(40)}`, { woken: true });
    assert.equal(went.status, 200, JSON.stringify(went.body));
    assert.equal(last?.sessionId, first?.sessionId, "its own session goes on");
    assert.match(String(last?.text), /bg_back/, "the wake went");
    assert.ok(went.notes.some((n) => n.includes("handed the turns it missed from Filament's copy as Whole")), went.notes.join("\n"));
  });
});

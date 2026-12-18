// @ts-check
// A call Filament refuses at Antigravity's ask ends agy's turn there, its model handed nothing of it until its next
// prompt, and then in agy's own words as the user's denial, whatever the answer carried — its reject with Filament's
// reason in `_meta`, or the ask failing in Filament's words (agy 1.5.15, probed offline: scripts/parity-probe.mjs
// `refusalOutcome`, the traits `refusal.rejectGoesOn`, `refusal.errorGoesOn`, `refusal.keptWords`). The turn goes on
// with Filament's words for the call as its next prompt (acp/bridge.js, refusal-words.js `refusedPrompt`), as the
// loop's model reads them in the call's result (TL-17): each refusal once a turn. agy asks before every command it runs
// (the traits `permission.asksSleep`, `permission.asksRead`), and its session runs no hook of Filament's before its
// calls: the turn's own rules before a call — the person's objection (MT-19), their pre-tool hooks (k8), the sleep rule
// (MT-15) — answer at its ask (app/acp-turn.js `toolsAt.askAnswer`), carried on the same way. The fake plays agy through
// a program named agy (fixtures/fake-acp-agent.mjs under FAKE_ACP_AGY_STEER, `~agyrun`).
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FIXTURES, parseSse, startApp, copyFakeAcp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { readProfile } from "../src/adapters/agents/acp/profile.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { refusedPrompt } from "../src/core/refusal-words.js";
import { NODE } from "./helpers/runtime.js";

const FAKE_ACP = join(FIXTURES, "fake-acp-agent.mjs");
const HOOK = `node "${fileURLToPath(new URL("./fixtures/hook.mjs", import.meta.url))}"`;

describe("Antigravity's turn goes on past a call Filament refused, with Filament's words for it (TL-17)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-agy-refusal-"));
  const projDir = join(root, "project");
  // Where the fake's model proposes a command it was told to hold (`~agyrun ~tick`), once a file `agyrun` is there.
  const ticks = join(root, "ticks");
  const logs = { prompts: join(root, "agy-prompts.jsonl"), seen: join(root, "agy-seen.jsonl"), plain: join(root, "plain-prompts.jsonl") };
  /** The fake beside a program named `name`, as the catalogue knows the agent by it (an npm shim on Windows). @param {string} name */
  const programNamed = (name) => {
    const dir = join(root, name);
    mkdirSync(dir);
    if (process.platform === "win32") {
      copyFakeAcp(dir);
      writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
      return join(dir, `${name}.cmd`);
    }
    writeFileSync(join(dir, name), `#!/bin/sh\nexec "${NODE}" "${FAKE_ACP}" "$@"\n`);
    chmodSync(join(dir, name), 0o755);
    return join(dir, name);
  };
  before(async () => {
    mkdirSync(projDir);
    mkdirSync(ticks);
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        const agy = programNamed("agy");
        const env = { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_LOG: logs.prompts, FAKE_ACP_SEEN: logs.seen, FAKE_ACP_TICK_DIR: ticks };
        cfg.upstreams = [
          { id: "agycli", name: "Antigravity", type: "acp", acp: { command: agy, args: [], env, cwdDefault: projDir, permissions: "allow-all", hints: false } },
          // Its upstream's policy refuses whatever it asks: an outside client's turn, which no switch of a chat judges.
          { id: "agyref", name: "Antigravity", type: "acp", acp: { command: agy, args: [], env, cwdDefault: projDir, permissions: "reject", hints: false } },
          { id: "plain", name: "Coder", type: "acp", acp: { command: NODE, args: [FAKE_ACP], env: { FAKE_ACP_LOG: logs.plain }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = ["agycli", "agyref", "plain"].map((u) => ({ match: `${u}/*`, upstream: u, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /**
   * A harness session on Antigravity, Read-only unless another mode is named, with more of its settings where given.
   * @param {string} [mode] @param {string} [model] @param {Record<string, unknown>} [more]
   */
  const session = async (mode = "read-only", model = "agycli/gemini-3.8-flash-high", more = {}) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain", settings: { loop: { permissions: mode }, ...more } } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** A harness turn: its run's id, and its reply's text to come. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { runId: String(res.headers.get("x-filament-request-id")), body: res.text() };
  };
  /** A harness turn that must end: its run's id, once it did. @param {string} id @param {string} content */
  const ended = async (id, content) => {
    const t = await turn(id, content);
    await t.body;
    return t.runId;
  };
  /** @param {string} runId */
  const runEvents = async (runId) => (await (await shim.api(`/api/runs/${encodeURIComponent(runId)}/events?since=0&limit=5000`)).json()).events;
  /** The page's Deny on the run's card, with the person's words where they gave some. @param {string} runId @param {string} [words] */
  const deny = async (runId, words = "") => {
    const ask = await until(async () => (await runEvents(runId)).find((/** @type {any} */ e) => e.type === "ask") || null, "the card");
    const r = await shim.api(`/api/runs/${encodeURIComponent(runId)}/answer`, { method: "POST", body: { ask: ask.id, outcome: "answered", answers: { permission: { chosen: ["deny"], ...(words ? { words } : {}) } } } });
    assert.equal(r.status, 200, await r.clone().text());
  };
  /** The turn's record notes, once written. @param {string} runId @returns {Promise<string[]>} */
  const notesOf = async (runId) => {
    const rec = await until(async () => {
      const r = await shim.record(runId);
      return r?.acp?.run ? r : null;
    }, "the turn's record");
    return [...new Set([...(rec.changes || []), ...(rec.priorChanges || [])].map(String))];
  };
  /** @param {string} file @returns {any[]} */
  const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  /** What Antigravity was prompted with, in order, from `from` on. @param {number} from */
  const prompts = (from) => lines(logs.prompts).slice(from).map((p) => String(p.text));
  /** What Antigravity was answered when it asked, from `from` on. @param {number} from */
  const answers = (from) => lines(logs.seen).slice(from).filter((l) => l.what === "permission");

  // (fails before: yes — its turn ended at the refusal, its model told only "user denied permission", and Filament's
  // words for it reached nothing)
  test("a Read-only chat's command that changes something: refused at its ask, the turn goes on with Filament's words for it", async () => {
    const id = await session();
    const from = lines(logs.prompts).length;
    const asked = lines(logs.seen).length;
    const runId = await ended(id, "~agyrun");
    const said = prompts(from);
    assert.equal(said.length, 2, said.join("\n----\n"));
    assert.ok(said[1].startsWith("[Filament: a call of yours was not run, and your turn ended at it. Your tool said only that the user denied it; Filament's words for it:\n- run `rm -rf build`: Not run: this session is read-only"), said[1]);
    assert.ok(said[1].endsWith("\nGo on with your task from where you left off, as they say.]"), said[1]);
    // Its reject, Filament's reason in its `_meta` as for any agent that reads it.
    assert.deepEqual(answers(asked).map((a) => a.outcome?.optionId), ["deny"]);
    const notes = await notesOf(runId);
    assert.ok(notes.includes("acp: Antigravity's turn ended at a call kept from running, its model told none of Filament's words for it: the turn went on with them"), notes.join("\n"));
  });

  // (fails before: yes — nothing carried the turn on)
  test("a call refused again for the same reason after Filament's words for it ends the turn there: each reason carries it on once", async () => {
    const id = await session();
    const from = lines(logs.prompts).length;
    const asked = lines(logs.seen).length;
    const runId = await ended(id, "~agyrun ~again");
    assert.equal(prompts(from).length, 2, "the prompt that carried it on, and no other");
    assert.deepEqual(answers(asked).map((a) => a.outcome?.optionId), ["deny", "deny"], "asked twice, refused twice");
    assert.equal((await notesOf(runId)).filter((n) => n.includes("the turn went on with them")).length, 1);
  });

  // (fails before: yes — the reviewer's: the person's words with their Deny reached nothing, agy's model reading only that
  // the user denied it)
  test("the person's Deny with their words carries the turn on with them; a bare Deny ends it, as agy's own words say", async () => {
    const id = await session("ask");
    let from = lines(logs.prompts).length;
    const worded = await turn(id, "~agyrun");
    await deny(worded.runId, "keep the build");
    await worded.body;
    const said = prompts(from);
    assert.equal(said.length, 2, said.join("\n----\n"));
    assert.ok(said[1].includes('\n- run `rm -rf build`: Not run: the developer declined — "keep the build". Weigh that before proposing it again.\n'), said[1]);
    from = lines(logs.prompts).length;
    const bare = await turn(id, "~agyrun");
    await deny(bare.runId);
    await bare.body;
    assert.equal(prompts(from).length, 1, "nothing to add to agy's own words for a no");
  });

  // (fails before: yes — the run took no objection for Antigravity's turn, its asks reaching none of the turn's rules)
  test("the person's objection refuses the next command agy asks to run, in their words, read once the prompt that carried its turn on took them", async () => {
    const id = await session("auto");
    const from = lines(logs.prompts).length;
    const asked = lines(logs.seen).length;
    const t = await turn(id, "~agyrun ~tick");
    await until(() => prompts(from).length > 0, "agy's prompt");
    const r = await shim.api(`/api/runs/${encodeURIComponent(t.runId)}/steer`, { method: "POST", body: { kind: "veto", text: "keep the build", from: "chat" } });
    assert.equal(r.status, 200, await r.clone().text());
    writeFileSync(join(ticks, "agyrun"), "");
    await t.body;
    const said = prompts(from);
    assert.equal(said.length, 2, said.join("\n----\n"));
    assert.ok(said[1].includes('\n- run `rm -rf build`: Not run: the developer objected before it ran — "keep the build". Weigh that before proposing it again.\n'), said[1]);
    // Refused by the objection, never put to the switch, which in Full access would have run it.
    assert.deepEqual(answers(asked).map((a) => a.outcome?.optionId), ["deny"]);
    const events = await runEvents(t.runId);
    assert.ok(events.some((/** @type {any} */ e) => e.type === "steer-read" && e.kinds?.includes("veto")), "the objection read, its words having reached agy's model");
    // (fails before: yes — the review of t-codex-hook-cards, sa_05cc015a: its card ended refused, not vetoed as the loop's)
    const ends = events.filter((/** @type {any} */ e) => e.type === "tool-end" && (e.vetoed || e.refused));
    assert.deepEqual(ends.map((/** @type {any} */ e) => [e.ok, !!e.vetoed, !!e.refused]), [[false, true, false]], "its card vetoed, as the loop's");
    const notes = await notesOf(t.runId);
    assert.ok(notes.some((n) => n.includes("the developer objected to Antigravity's calls before they ran")), notes.join("\n"));
  });

  // (fails before: yes — the person's hooks before a call ran on none of agy's)
  test("the person's pre-tool hook blocks a command agy asks to run, at its ask, in the loop's words", async () => {
    const shell = process.platform === "win32" ? "powershell" : "bash";
    const id = await session("auto", undefined, { hooks: [{ on: "pre-tool", tool: shell, command: `${HOOK} block not the build` }] });
    const from = lines(logs.prompts).length;
    const asked = lines(logs.seen).length;
    await ended(id, "~agyrun");
    const said = prompts(from);
    assert.equal(said.length, 2, said.join("\n----\n"));
    assert.ok(said[1].includes(` blocked ${shell === "powershell" ? "PowerShell" : "Bash"} — not the build. Take that into account before proposing it again.`), said[1]);
    assert.deepEqual(answers(asked).map((a) => a.outcome?.optionId), ["deny"]);
  });

  // (fails before: no — a guard the reviewer asked for: an outside client's turn has no switch of a chat's, and what its
  // policy refuses is the client's to say, which a carried prompt would say past it)
  test("an outside client's policy refusal is not carried on", async () => {
    const from = lines(logs.prompts).length;
    const r = await shim.post("/v1/messages", { model: "agyref/gemini-3.8-flash-high", max_tokens: 100, messages: [{ role: "user", content: "~agyrun" }] }, { "x-session-id": "agy-outside" });
    assert.equal(r.status, 200, await r.clone().text());
    await r.text();
    assert.equal(prompts(from).length, 1);
  });

  // (fails before: yes — the reviewer's: the request failed in words of its own, "Not run: read-only mode refused it.")
  test("a refusal where the agent offers no reject fails its ask in the loop's words for it", async () => {
    const id = await session("read-only", "plain/fake-a");
    const t = await turn(id, "~permnoreject");
    const body = await t.body;
    const said = parseSse(body).filter(({ event, data }) => event !== "filament_run" && data?.type === "content_block_delta").map(({ data }) => data.delta?.text ?? "").join("");
    assert.match(said, /permnoreject: failed: Not run: this session is read-only/);
  });

  // (fails before: yes — no profile said it)
  test("its profile says a refusal ends its turn from 1.5.15, as probed; no other agent's does", () => {
    const agy = { type: "acp", acp: { command: "agy" } };
    const init = (/** @type {string} */ version) => ({ agentInfo: { name: "Antigravity ACP Server", version } });
    assert.deepEqual(["1.5.15", "1.6.0", "1.5.14", ""].map((v) => readProfile(init(v), confirmedOf(agy)).refusalEndsTurn), [true, true, false, false]);
    assert.equal(readProfile(init("1.5.15")).refusalEndsTurn, false, "nothing seen of it: not taken");
    assert.equal(readProfile(init("1.5.15"), confirmedOf({ type: "acp", acp: { command: "claude-agent-acp" } })).refusalEndsTurn, false);
  });

  test("Filament's words for several calls, each under what it was", () => {
    const text = refusedPrompt([
      { what: "run `rm -rf build`", text: "Not run: this session is read-only." },
      { what: "edit README.md", text: "Not run: the developer objected before it ran." },
    ]);
    assert.equal(
      text,
      "[Filament: 2 calls of yours were not run, and your turn ended at them. Your tool said only that the user denied them; Filament's words for each:\n- run `rm -rf build`: Not run: this session is read-only.\n- edit README.md: Not run: the developer objected before it ran.\nGo on with your task from where you left off, as each says.]",
    );
  });
});

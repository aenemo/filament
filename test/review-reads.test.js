// @ts-check
// The owner's of 11-26: "i spawned a sub agent myself so that main agent is not disturbed, i went into agents tab and
// fired a review agent but for some reason it could not read files outside it's working directory which totally
// defeats [the purpose]". A sub-agent that may only read was held as if its chat were in Read-only: its file tools to
// its folder, its commands that only read refused past it, whatever the chat's own mode let its agent read. It runs
// read-only still, and reads where the mode it reads under lets a read land (turn.js `sessionMode`'s `readsAs`): its
// launching turn's where that turn fixed one, else the chat's as it stands. The readers' `anywhere` and the gate's `held`
// are read-only-commands.test.js's and read-only-powershell.test.js's; here, the mode it reads under, and a Reviewer
// fired from the page's launch route and by the chat's agent, on Filament's own loop and on a coding agent. An
// orchestrator that changes no file reads so too, held to reading for what it changes alone: it and the workers it launches.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionMode } from "../src/app/agent/turn.js";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE = join(HERE, "fixtures", "fake-acp-agent.mjs");
/** A path as a bash command names it: forward slashes. */
const fw = (/** @type {string} */ p) => p.replaceAll("\\", "/");

describe("sessionMode: the mode a run held to reading reads under", () => {
  /** @param {string} chat @param {unknown} header @param {string | null | undefined} readsAs @param {{ device?: string | null, unasked?: boolean }} [o] */
  const of = (chat, header, readsAs, { device = null, unasked = false } = {}) =>
    sessionMode({ config: () => ({ agentLoop: { permissions: "edit" } }), archive: null, chain: null, sit: { settings: { loop: { permissions: chat } } }, header, readsAs, device, devices: /** @type {any} */ ({ get: () => ({ grants: { unasked } }) }) });

  // (fails before: yes — there was no such mode: a run held to reading read under read-only)
  test("held to reading: read-only for what it does, its reads under its launching turn's mode, else the chat's as it stands", () => {
    const full = of("auto", "read-only", null);
    assert.deepEqual([full.modeNow(), full.readsNow(), full.held], ["read-only", "auto", true]);
    assert.equal(of("edit", "read-only", null).readsNow(), "edit");
    assert.equal(of("read-only", "read-only", null).readsNow(), "read-only", "a chat in Read-only keeps its reads inside");
    assert.equal(of("auto", "read-only", "edit").readsNow(), "edit", "its launching turn's mode before the chat's");
    assert.equal(of("auto", "read-only", "read-only").readsNow(), "read-only", "a launch from a turn held to reading reads no further than it");
    assert.equal(of("auto", "read-only", null, { device: "d1", unasked: false }).readsNow(), "edit", "another machine's agents' chat runs Full access as Edit, its reads too");
  });

  // (fails before: no — pinned: a run nothing holds reads under its own mode)
  test("a run its launch does not hold — a turn that names read-only itself, one whose mode is not read-only — reads under its own mode", () => {
    const named = of("auto", "read-only", undefined);
    assert.deepEqual([named.readsNow(), named.held], ["read-only", false]);
    const edits = of("auto", "edit", null);
    assert.deepEqual([edits.readsNow(), edits.held], ["edit", false]);
    assert.equal(of("auto", "", undefined).readsNow(), "auto");
  });
});

describe("through the app: a Reviewer reads where its chat reads (the owner's of 11-26)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  const top = realpathSync(mkdtempSync(join(tmpdir(), "filament-review-reads-")));
  const folder = join(top, "project");
  /** A folder of the person's outside the chat's, and outside every root Filament lists. */
  const away = realpathSync(mkdtempSync(join(tmpdir(), "filament-review-away-")));
  const notes = join(away, "notes.txt");
  /** A key there, in a credentials folder by its name: what a read past the folder reaches only in Full access. */
  const key = join(away, ".ssh", "id_test");
  /** What each run's calls got back, by the mark its task carries, then by call. @type {Map<string, Record<string, any>>} */
  const got = new Map();
  /** The calls each run makes first, by the mark its task carries. @type {Map<string, any[]>} */
  const plans = new Map();
  const toolUse = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id, name, input });
  const reply = (/** @type {any[]} */ blocks, stop = "end_turn") => anthropicReply("", { model: "brain-model", stop, blocks, usage: { input_tokens: 30, output_tokens: 7 } });
  /** @param {any} c */
  const resultText = (c) => (typeof c?.content === "string" ? c.content : (c?.content || []).map((/** @type {any} */ b) => b.text || "").join(""));
  /** The text of a request's first message, where its task stands. @param {any} call */
  const opening = (call) => {
    const m = call.body?.messages?.[0];
    return typeof m?.content === "string" ? m.content : (m?.content || []).map((/** @type {any} */ b) => b.text || "").join("\n");
  };

  before(async () => {
    mkdirSync(folder);
    writeFileSync(join(folder, "a.txt"), "the project's note\n");
    writeFileSync(notes, "the far note\n");
    mkdirSync(join(away, ".ssh"));
    writeFileSync(key, "the key\n");
    up = await fakeUpstream(async (call) => {
      const first = opening(call);
      // The newest mark first: a sub-agent's task may show it the words of the turn that launched it.
      const mark = [...plans.keys()].reverse().find((k) => first.includes(k));
      if (!mark) return reply([{ type: "text", text: "Heard." }]);
      const last = call.body.messages.at(-1);
      const results = (Array.isArray(last?.content) ? last.content : []).filter((/** @type {any} */ c) => c?.type === "tool_result");
      // An agent woken by its worker's report goes on in the conversation its mark opened: it has made its calls.
      if (!results.length && got.has(mark)) return reply([{ type: "text", text: `Looked (${mark}).` }]);
      if (!results.length) return reply(/** @type {any[]} */ (plans.get(mark)), "tool_use");
      got.set(mark, { ...(got.get(mark) || {}), ...Object.fromEntries(results.map((/** @type {any} */ c) => [c.tool_use_id, c])) });
      return reply([{ type: "text", text: `Looked (${mark}).` }]);
    });
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "claudeish", name: "claudeish", type: "acp", acp: { command: NODE, args: [FAKE], env: {}, cwdDefault: folder, permissions: "allow-all", hints: false } },
          // A coding agent run as an orchestrator: Filament's agent tool reaches it over the MCP server it is given.
          { id: "leadish", name: "leadish", type: "acp", acp: { command: NODE, args: [FAKE], env: { FAKE_ACP_MCP_CAPS: "http" }, cwdDefault: folder, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = [
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "claudeish/*", upstream: "claudeish", upstreamModel: "{1}", enabled: true },
          { match: "leadish/*", upstream: "leadish", upstreamModel: "{1}", enabled: true },
        ];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [top], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(top, away, shim.dataDir);
  });

  const at = (/** @type {string} */ id, rest = "") => `/api/sessions/${encodeURIComponent(id)}${rest}`;
  /** A harness chat in the project folder, in a mode. @param {string} model @param {string} mode */
  const chat = async (model, mode) => {
    const res = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model, preset: "plain", settings: { loop: { permissions: mode } } } });
    assert.equal(res.status, 200, await res.clone().text());
    return String((await res.json()).id);
  };
  /** Its sub-agents' rows. @param {string} id @returns {Promise<any[]>} */
  const rows = async (id) => (await (await shim.api(at(id, "/subagents"))).json()).subagents;
  /** A Reviewer fired from the page's launch route, as the Agents tab fires one. @param {string} id @param {string} prompt */
  const fire = async (id, prompt) => {
    const res = await shim.api(at(id, "/subagents"), { method: "POST", body: { worker: "reviewer", prompt, description: "Look further" } });
    assert.equal(res.status, 200, await res.clone().text());
    const row = await until(async () => (await rows(id)).find((r) => r.card?.tag === "reviewer") || null, "the Reviewer's row");
    assert.equal(row.may, "read", "it only reads");
    assert.equal(row.origin, "owner");
    return String(row.id);
  };
  /** Its row once its run ended. @param {string} id @param {string} sid */
  const ended = (id, sid) => until(async () => (await rows(id)).find((r) => r.id === sid && r.status !== "running") || null, "the Reviewer's end", { timeoutMs: 20_000 });
  /** Its calls, each meant to read past the folder or to change something. @param {string} mark */
  const looks = (mark) => {
    plans.set(mark, [
      toolUse("rd", "read", { path: notes }),
      toolUse("gp", "grep", { pattern: "far note", path: fw(away), output: "files" }),
      toolUse("ct", "bash", { command: `cat ${fw(notes)}` }),
      toolUse("wr", "write", { path: join(folder, "made.txt"), content: "x\n" }),
      toolUse("ec", "bash", { command: "echo made > made2.txt" }),
    ]);
  };
  const nothingMade = () => {
    for (const f of ["made.txt", "made2.txt"]) assert.equal(existsSync(join(folder, f)), false, `${f} was made`);
  };

  // (fails before: yes — its read and grep were refused "outside the allowed task folder" and its cat "is outside the
  // working folder", in a chat whose agent reads anywhere)
  test("Filament's agent in Full access, from the Agents tab: its read, grep and cat of a file outside its folder run; its write and its command that writes do not, and nothing is made", async () => {
    const id = await chat("agent/brain-model", "auto");
    looks("MARK-FULL");
    const sid = await fire(id, "MARK-FULL: read the far notes too.");
    const row = await ended(id, sid);
    assert.equal(row.status, "done", JSON.stringify(row));
    const byId = /** @type {Record<string, any>} */ (got.get("MARK-FULL"));
    assert.match(resultText(byId.rd), /the far note/);
    assert.ok(resultText(byId.gp).includes("notes.txt"), resultText(byId.gp));
    assert.match(resultText(byId.ct), /the far note/);
    assert.match(resultText(byId.wr), /^Not run: this session is read-only/);
    assert.match(resultText(byId.ec), /^Not run: this session is read-only, and Filament cannot tell that this command only reads inside the working folder: output into a file/);
    nothingMade();
  });

  // (fails before: yes — read-only refused its cat flatly, so the person was never asked; changed with the owner's of
  // 12-19: its read and its cat land anywhere, as the chat's agent's do, and a key's file past the folder is what asks;
  // and with the review of 12-19: its read of one asks as its cat does)
  test("in Edit, from the Agents tab: its read and cat outside run; its cat and its read of a key's file there each ask the person, and their yes runs each", async () => {
    const id = await chat("agent/brain-model", "edit");
    plans.set("MARK-EDIT", [toolUse("ct", "bash", { command: `cat ${fw(notes)}` }), toolUse("rd", "read", { path: notes }), toolUse("kc", "bash", { command: `cat ${fw(key)}` }), toolUse("kr", "read", { path: key })]);
    const sid = await fire(id, "MARK-EDIT: read the far notes too.");
    /** @type {any[]} */
    const asked = [];
    for (;;) {
      const now = /** @type {{ asking?: any, row?: any }} */ (await until(async () => {
        const row = (await rows(id)).find((r) => r.id === sid);
        const asking = row?.progress?.asking;
        if (asking && !asked.some((a) => a.n === asking.n)) return { asking };
        return row && row.status !== "running" ? { row } : null;
      }, "its question or its end", { timeoutMs: 20_000 }));
      if (now.row) {
        assert.equal(now.row.status, "done");
        break;
      }
      asked.push(now.asking);
      const yes = await shim.api(at(id, `/subagents/${sid}/answer`), { method: "POST", body: { answer: "yes", allow: true, ask: now.asking.n } });
      assert.equal(yes.status, 200, await yes.clone().text());
    }
    assert.equal(asked.length, 2, JSON.stringify(asked));
    for (const a of asked) assert.match(String(a.question), /a credentials folder \(\.ssh\), which a read past the working folder reaches only in Full access or with the person's yes/, JSON.stringify(a));
    const byId = /** @type {Record<string, any>} */ (got.get("MARK-EDIT"));
    assert.match(resultText(byId.ct), /the far note/);
    assert.match(resultText(byId.rd), /the far note/);
    assert.match(resultText(byId.kc), /the key/);
    assert.match(resultText(byId.kr), /the key/);
  });

  // (fails before: yes — its refusal said the session was read-only, not that the command reads outside the folder
  // and needs the person's yes; changed with the owner's of 12-19: its cat outside runs, of a key's file there it does
  // not)
  test("in Edit, launched by the chat's agent: its cat outside runs; its cat of a key's file there is refused with why, for the agent that launched it to run", async () => {
    const id = await chat("agent/brain-model", "edit");
    plans.set("MARK-LAUNCH", [toolUse("ag", "agent", { subagent_type: "reviewer", description: "Look further", prompt: "MARK-AGENTREV: read the far notes too.", run_in_background: false })]);
    plans.set("MARK-AGENTREV", [toolUse("nt", "bash", { command: `cat ${fw(notes)}` }), toolUse("ct", "bash", { command: `cat ${fw(key)}` })]);
    const res = await shim.api(at(id, "/turns"), { method: "POST", body: { content: "MARK-LAUNCH: have a Reviewer look further.", stream: false } });
    assert.equal(res.status, 200, await res.clone().text());
    await res.json();
    const byId = /** @type {Record<string, any>} */ (await until(() => got.get("MARK-AGENTREV") || null, "the Reviewer's results"));
    assert.match(resultText(byId.nt), /the far note/);
    assert.match(resultText(byId.ct), /^Not run: .*a credentials folder \(\.ssh\), which a read past the working folder reaches only in Full access.* a sub-agent cannot ask for it\. Say in your report exactly what you would have run and why — the agent that launched you can do it\./s);
    nothingMade();
  });

  // (fails before: no — pinned: one launched from a turn that names read-only reads no further than that turn, though
  // the chat is in Full access: the launch's mode reaches its run as the mode it reads under, `hostOf`'s `readsAs`;
  // changed with the owner's of 12-19: that turn reads anywhere but a key's file past the folder, and so does its run)
  test("in Full access, launched by a turn that names read-only: its cat and read outside run, of a key's file there they are refused, as that turn's own would be", async () => {
    const id = await chat("agent/brain-model", "auto");
    plans.set("MARK-HELDLAUNCH", [toolUse("ag", "agent", { subagent_type: "reviewer", description: "Look further", prompt: "MARK-HELDREV: read the far notes too.", run_in_background: false })]);
    plans.set("MARK-HELDREV", [toolUse("ct", "bash", { command: `cat ${fw(notes)}` }), toolUse("rd", "read", { path: notes }), toolUse("kc", "bash", { command: `cat ${fw(key)}` }), toolUse("kr", "read", { path: key })]);
    const res = await shim.api(at(id, "/turns"), { method: "POST", body: { content: "MARK-HELDLAUNCH: have a Reviewer look further.", stream: false, permissions: "read-only" } });
    assert.equal(res.status, 200, await res.clone().text());
    await res.json();
    const byId = /** @type {Record<string, any>} */ (await until(() => got.get("MARK-HELDREV") || null, "the Reviewer's results"));
    assert.match(resultText(byId.ct), /the far note/);
    assert.match(resultText(byId.rd), /the far note/);
    assert.match(resultText(byId.kc), /^Not run: this session is read-only, and Filament cannot tell that this command only reads inside the working folder: .+ is in a credentials folder \(\.ssh\)/);
    assert.match(resultText(byId.kr), /is in a credentials folder \(\.ssh\), which a read past the working folder reaches only in Full access/);
  });

  // (fails before: yes — a coding agent's sub-agent that may only read was judged as a Read-only chat: Claude's `cat` of
  // a file outside its folder was refused in a chat in Full access)
  test("a coding agent in Full access, from the Agents tab: its command that reads outside its folder runs without asking", async () => {
    const id = await chat("claudeish/fake-a", "auto");
    const command = `cat ${fw(notes)}`;
    const sid = await fire(id, `~permbash ${command}`);
    const row = await ended(id, sid);
    const rec = await until(async () => {
      const x = await shim.record(String(row.runId));
      return Array.isArray(x?.changes) ? x : null;
    }, "its run's record");
    const judged = /** @type {string[]} */ (rec.changes).filter((c) => c.startsWith("permission: "));
    assert.ok(judged.includes(`permission: claudeish asked to run \`${command}\` — ran without asking: it only reads`), judged.join("\n"));
  });

  // An orchestrator that changes no file (Bug Hunter) in charge of a chat reads as a Reviewer does: its own reads, and
  // those of the worker it launches, under the chat's mode, while its turn stays held to reading for what it changes.
  /** A chat run as the Bug Hunter, in a mode. @param {string} model @param {string} mode @param {any} [more] */
  const ledChat = async (model, mode, more = {}) => {
    const res = await shim.api("/api/sessions", { method: "POST", body: { cwd: folder, model, preset: "plain", settings: { loop: { permissions: mode }, model: { meta: "bughunter" }, ...more } } });
    assert.equal(res.status, 200, await res.clone().text());
    return String((await res.json()).id);
  };
  /** A harness turn, answered whole: its run's id. @param {string} id @param {string} content @param {string} [permissions] */
  const ledTurn = async (id, content, permissions) => {
    const res = await shim.api(at(id, "/turns"), { method: "POST", body: { content, stream: false, ...(permissions ? { permissions } : {}) } });
    assert.equal(res.status, 200, await res.clone().text());
    await res.json();
    return String(res.headers.get("x-filament-request-id"));
  };
  /** Its calls: a read and a cat of a file outside the folder, a write and a command that writes. */
  const reach = () => [
    toolUse("rd", "read", { path: notes }),
    toolUse("ct", "bash", { command: `cat ${fw(notes)}` }),
    toolUse("wr", "write", { path: join(folder, "made.txt"), content: "x\n" }),
    toolUse("ec", "bash", { command: "echo made > made2.txt" }),
  ];
  /** The orchestrator's launch of a Reviewer, whose prompt carries its mark. @param {string} mark */
  const hunt = (mark) => ({ subagent_type: "reviewer", description: "Look further", prompt: `${mark}: read the far notes too.`, run_in_background: false });
  /** What a run's calls got back. @param {string} mark */
  const results = async (mark) => /** @type {Record<string, any>} */ (await until(() => got.get(mark) || null, `${mark}'s results`, { timeoutMs: 20_000 }));
  /** The chat's Reviewer, a worker that may only read. @param {string} id */
  const hunter = async (id) => {
    const row = (await rows(id)).find((r) => r.card?.tag === "reviewer");
    assert.deepEqual([row?.may, row?.card?.tag], ["read", "reviewer"], JSON.stringify(row));
  };

  // (fails before: yes — a team that changes no file held its turn to reading whole: its lead read under read-only, and
  // the Hunter it launched carried read-only as the mode it reads under: each one's read was refused "outside the
  // allowed task folder" and its cat "is outside the working folder", in a chat whose agent reads anywhere; the
  // orchestrator that took its place is held to the same)
  test("a chat in Full access run as an orchestrator that changes no file: it and the worker it launches each read and cat a file outside the folder; neither writes, and nothing is made", async () => {
    const id = await ledChat("agent/brain-model", "auto");
    plans.set("MARK-LEADALL", [...reach(), toolUse("ag", "agent", hunt("MARK-HUNTALL"))]);
    plans.set("MARK-HUNTALL", reach());
    await ledTurn(id, "MARK-LEADALL: have a Hunter read the far notes too.");
    for (const mark of ["MARK-LEADALL", "MARK-HUNTALL"]) {
      const byId = await results(mark);
      assert.match(resultText(byId.rd), /the far note/, mark);
      assert.match(resultText(byId.ct), /the far note/, mark);
      assert.match(resultText(byId.wr), /^Not run: this session is read-only/, mark);
      assert.match(resultText(byId.ec), /^Not run: this session is read-only/, mark);
    }
    await hunter(id);
    nothingMade();
  });

  // (fails before: no — pinned: in a chat in Read-only, or under a turn that names read-only in a chat in Full access,
  // the orchestrator and its worker read inside the folder alone, as the chat's agent would; changed with the owner's of
  // 12-19: they read anywhere but a key's file past the folder, as the chat's agent does)
  test("run as that orchestrator in Read-only, and under a turn that names read-only in Full access: its own and its worker's read and cat outside the folder run, of a key's file there they are refused; neither writes", async () => {
    const keyed = () => [...reach(), toolUse("kc", "bash", { command: `cat ${fw(key)}` }), toolUse("kr", "read", { path: key })];
    for (const [mode, named, lead, worker] of [["read-only", undefined, "MARK-LEADIN", "MARK-HUNTIN"], ["auto", "read-only", "MARK-LEADNAMED", "MARK-HUNTNAMED"]]) {
      const id = await ledChat("agent/brain-model", String(mode));
      plans.set(String(lead), [...keyed(), toolUse("ag", "agent", hunt(String(worker)))]);
      plans.set(String(worker), keyed());
      await ledTurn(id, `${lead}: have a Hunter read the far notes too.`, named);
      for (const mark of [String(lead), String(worker)]) {
        const byId = await results(mark);
        assert.match(resultText(byId.rd), /the far note/, mark);
        assert.match(resultText(byId.ct), /the far note/, mark);
        assert.match(resultText(byId.kc), /^Not run: this session is read-only, and Filament cannot tell that this command only reads inside the working folder: .+ is in a credentials folder \(\.ssh\)/, mark);
        assert.match(resultText(byId.kr), /is in a credentials folder \(\.ssh\), which a read past the working folder reaches only in Full access/, mark);
        assert.match(resultText(byId.wr), /^Not run: this session is read-only/, mark);
      }
      await hunter(id);
    }
    nothingMade();
  });

  // (fails before: yes — a coding agent leading a team that changes no file was judged as a Read-only chat's: its own
  // cat of a file outside the folder was refused in a chat in Full access, and its Hunter, launched over Filament's
  // tools, read under read-only too)
  test("a coding agent in Full access run as that orchestrator: its own command that reads outside the folder runs without asking, and its worker reads and cats there; in Read-only its command that reads a key's file there is refused", async () => {
    const pool = { subagents: { pool: [{ model: "brain-model", seats: 4 }] } };
    const command = `cat ${fw(notes)}`;
    /** Its run's judged permissions. @param {string} runId */
    const judged = async (runId) => {
      const rec = await until(async () => {
        const x = await shim.record(runId);
        return Array.isArray(x?.changes) ? x : null;
      }, "its run's record");
      return /** @type {string[]} */ (rec.changes).filter((c) => c.startsWith("permission: "));
    };
    const id = await ledChat("leadish/fake-a", "auto", pool);
    const own = await judged(await ledTurn(id, `~permbash ${command}`));
    assert.ok(own.includes(`permission: leadish asked to run \`${command}\` — ran without asking: it only reads`), own.join("\n"));
    plans.set("MARK-AGENTHUNT", reach());
    await ledTurn(id, `~mcpcall agent ${JSON.stringify(hunt("MARK-AGENTHUNT"))}`);
    const byId = await results("MARK-AGENTHUNT");
    assert.match(resultText(byId.rd), /the far note/);
    assert.match(resultText(byId.ct), /the far note/);
    assert.match(resultText(byId.wr), /^Not run: this session is read-only/);
    assert.match(resultText(byId.ec), /^Not run: this session is read-only/);
    await hunter(id);
    nothingMade();
    // (changed with the owner's of 12-19: in Read-only its read outside runs too, and a key's file there is what it is
    // refused)
    const keyCommand = `cat ${fw(key)}`;
    const inside = await judged(await ledTurn(await ledChat("leadish/fake-a", "read-only", pool), `~permbash ${keyCommand}`));
    assert.ok(inside.some((l) => l.startsWith(`permission: leadish asked to run \`${keyCommand}\` — refused`)), inside.join("\n"));
  });
});

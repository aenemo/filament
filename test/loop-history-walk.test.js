// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REMOTES_FILE } from "../src/services/machines/remotes.js";
import { newGoal } from "../src/services/memory/goal.js";
import { LETTER_WAKE_LINE } from "../src/app/sessions/wake.js";
import { reply, signed, text, use, wireChat } from "./helpers/loop-wire.js";

// Keep the draw order stable so a failing seed can be replayed.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const original = ["new", "new", "same", "same", "wake", "wake", "restart", "card", "keep", "rewind-undo", "rewind",
  "compaction", "effort", "budget", "tools", "build", "move", "upgrade", "briefing", "overlay"];
const extended = [...original, "fork", "connector", "global-briefing", "file", "memory-tools", "aside", "results", "reader", "parallel"];
const model = process.env.WALK_MODEL || "claude-fable-5-2";
const fixture = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));
const server = { name: "sample", command: process.versions.electron ? "node" : process.execPath, args: [fixture], load: "core" };

function walk(seed, choices, script = /** @type {string[]} */ ([])) {
  const rand = random(seed);
  const pick = list => list[Math.floor(rand() * list.length)];
  let memory = true, globalBriefing = true, connector = true, tool = "", uses = 0;
  const mcp = choices.includes("connector") || script.includes("connector");
  /** @type {string[]} */
  const trace = [];
  return wireChat({
    model,
    strict: true,
    settings: { model: { name: model, thinking: { keepInHistory: true } }, instructions: { files: ["AGENTS.md"], userFiles: [] } },
    configure: cfg => {
      cfg.memory.autopilot.tools = memory;
      cfg.sessions = { ...cfg.sessions, defaults: { memory: { briefing: globalBriefing }, plugins: { mcp: mcp ? [server] : [] } } };
    },
    answer: b => {
      if (!tool) return signed(b, text("Answer " + b.messages.length));
      const op = tool;
      tool = "";
      const id = "w" + seed + "u" + ++uses;
      switch (op) {
        case "lookup": {
          const name = b.tools.find(t => t.name.endsWith("memory_search"))?.name;
          assert.ok(name);
          return signed(b, use(id, name, { query: "grammar" }));
        }
        case "question": return signed(b, use(id, "ask", { question: "Which approach?" }));
        case "worker": return signed(b, use(id, "agent", { description: "Inspect", prompt: "Check this file", context: "fork", run_in_background: false }));
        case "graph": return signed(b, use(id, "tasks", { action: "show" }));
        case "memo": return signed(b, use(id, "skill", { action: "list" }));
        case "unsigned": return reply([{ type: "thinking", thinking: "temporary" }, text()]);
        default: return signed(b, use(id));
      }
    },
  }, async chat => {
    let id = chat.id, folder = chat.root;
    const request = async (path, body = {}, method = "POST") => {
      const r = await chat.app.api(path, { method, body });
      assert.equal(r.status, 200, r.ok ? path : await r.text());
      return r;
    };
    const post = (path, body = {}) => request("/api/sessions/" + id + path, body);
    /** @param {any} content @param {any} [settingsPatch] @param {string} [forced] */
    const send = async (content, settingsPatch, forced) => {
      tool = forced ?? (rand() < 0.7 ? "read" : "");
      const n = chat.rounds.length;
      await post("/turns", { stream: false, content, ...(settingsPatch && { settingsPatch, sendAsIs: true }) });
      assert.ok(chat.rounds.length > n, "a turn should reach the provider");
      if (forced && !["question", "unsigned"].includes(forced)) {
        const last = chat.rounds.at(-1).messages.at(-1);
        assert.ok(last.content.some?.(b => b.type === "tool_result" && !b.is_error), forced);
        if (forced === "worker") assert.equal(chat.rounds.length - n, 3);
      }
    };
    const change = patch => send("continue", patch);
    const last = () => chat.archive.getTurns(id).filter(t => !t.meta?.hidden && !t.meta?.rewound).at(-1)?.n || 0;
    let keep = true, briefing = true, bash = true, copy = false, parallel = false;
    let compacted = 0, moved = 0, upgraded = false;
    const steps = script.length || Number(process.env.WALK_STEPS || 32);
    assert.ok(Number.isSafeInteger(steps) && steps > 0);
    for (let step = 0; step < steps; step++) {
      const op = script[step] ?? (step < 2 ? "new" : pick(choices));
      trace.push(op);
      switch (op) {
        case "machine": {
          const machine = { id: "other", name: "Other" };
          const device = { id: "test", name: "Test", scope: "agent" };
          const remote = { url: "https://127.0.0.1:1", token: "", name: machine.name, machine, device };
          writeFileSync(join(chat.app.dataDir, REMOTES_FILE), JSON.stringify({ remotes: [remote] }), { flag: "wx" });
          const before = chat.rounds.at(-1);
          await send("check available tools");
          assert.deepEqual(chat.rounds.at(-1).tools, before.tools);
          await change({ loop: { tools: { write: false } } });
          const tool = chat.rounds.at(-1).tools.find(t => t.name === "agent");
          assert.ok(tool.input_schema.properties.machine);
          break;
        }
        case "goal":
          chat.app.app.memory.setGoal(id, { ...newGoal("Finish the parser " + step, { now: Date.now() }), status: "active", acceptedAt: Date.now() });
          break;
        case "recall":
          await chat.app.app.memory.store.remember({ content: "Parser grammar is stored in syntax.peg", source: "fact", importance: 0.9, metadata: { kind: "fact" } });
          await send("Review the parser grammar");
          break;
        case "load": await change({ memory: { loads: ["a.txt"] } }); break;
        case "user-file": await change({ instructions: { userFiles: [join(folder, "a.txt")] } }); break;
        case "library": await change({ skills: { on: [{ name: "filament-skill", enabled: false }] } }); break;
        case "web": await change({ plugins: { web: { fetch: false, search: false }, browser: false } }); break;
        case "hands": await change({ loop: { tools: { show_visual: false, artifact: false, space: false, flow: false, thread: false, come_back: false, secret: false } } }); break;
        case "agents": await change({ subagents: { pool: [{ model }] } }); break;
        case "mode": await change({ loop: { permissions: "read-only" } }); break;
        case "hook": await change({ hooks: [{ on: "pre-tool", command: 'node -e "process.exit(0)"' }] }); break;
        case "cap": await change({ loop: { resultCapChars: 4000 } }); break;
        case "attachment": await send([text("attached"), { type: "image", source: { type: "base64", media_type: "image/png", data: "YWJj" } }]); break;
        case "question":
          await send("check first", undefined, op);
          assert.equal(chat.archive.getChain(id).meta.paused?.kind, "ask");
          await chat.restart();
          await send("first");
          break;
        case "lookup": case "read": case "worker": case "graph": case "memo": case "unsigned":
          await send("check " + op, undefined, op);
          break;
        case "new": await send("fresh words " + step); break;
        case "same": await send("continue"); break;
        case "wake": await send(LETTER_WAKE_LINE); break;
        case "restart": await chat.restart(); break;
        case "card":
          copy = !copy;
          await request("/api/agents/reviewer", { may: copy ? "copy" : "read" }, "PUT");
          break;
        case "keep":
          keep = !keep;
          await change({ model: { thinking: { keepInHistory: keep } } });
          break;
        case "effort": await change({ model: { effort: pick(["low", "medium", "high"]) } }); break;
        case "budget": await change({ model: { thinking: { budget: pick([2048, 4096, 8192]) } } }); break;
        case "tools":
          bash = !bash;
          await change({ loop: { tools: { bash } } });
          break;
        case "briefing":
          briefing = !briefing;
          await change({ memory: { briefing } });
          break;
        case "overlay": {
          const { config } = await (await chat.app.api("/api/state")).json();
          await request("/api/config", { ...config, agentLoop: { ...config.agentLoop, systemPrompt: "operator words " + step } }, "PUT");
          break;
        }
        case "build": {
          const pin = chat.archive.getChain(id).meta.loopPrefix;
          if (pin) chat.archive.mergeMeta(id, { loopPrefix: { ...pin, build: "old" + step } });
          break;
        }
        case "move":
          folder = join(chat.root, "other" + ++moved);
          mkdirSync(folder);
          writeFileSync(join(folder, "a.txt"), "alpha");
          chat.archive.moveChain(id, chat.archive.ensureProject(folder).id);
          break;
        case "upgrade":
          if (upgraded) break;
          upgraded = true;
          chat.archive.db.prepare("DELETE FROM last_prompts WHERE chain_id = ?").run(id);
          chat.archive.mergeMeta(id, { loopPrefix: undefined, openingUpgrade: undefined });
          for (const t of chat.archive.getTurns(id)) chat.archive.mergeTurnMeta(t.id, { opening: undefined });
          await chat.restart();
          break;
        case "rewind-undo":
        case "rewind": {
          const turn = last();
          if (turn <= compacted + 1) break;
          await post("/rewind", { turn, what: "conversation" });
          if (op === "rewind-undo") await post("/rewind/undo");
          break;
        }
        case "compaction": {
          const to = last() - 1;
          if (to <= compacted + 1) break;
          compacted = to;
          chat.archive.addCompaction(id, { fromTurn: 1, toTurn: compacted, summaryText: "Earlier work " + step, kind: "autofit", method: "summary", window: "harness" });
          break;
        }
        case "fork":
          id = (await (await post("/fork", { atTurn: last() })).json()).chainId;
          assert.ok(id);
          break;
        case "connector":
          connector = !connector;
          await change({ plugins: { mcp: [{ name: server.name, enabled: connector }] } });
          break;
        case "global-briefing":
          globalBriefing = !globalBriefing;
          await chat.restart();
          break;
        case "file": writeFileSync(join(folder, "AGENTS.md"), "New local instructions " + step); break;
        case "memory-tools":
          memory = !memory;
          await chat.restart();
          break;
        case "aside": {
          await send("side question next");
          const n = chat.rounds.length;
          await post("/btw", { prompt: "aside" });
          assert.ok(chat.rounds.length > n, "the side question reached the provider");
          break;
        }
        case "results": await change({ context: { results: pick(["status", "keep", "pointer", "dedupe-to-tail", "line"]) } }); break;
        case "reader": await change({ loop: { readerModel: "unavailable" + step } }); break;
        case "parallel":
          parallel = !parallel;
          await change({ subagents: { parallelize: parallel } });
          break;
        default: assert.fail("unknown operation " + op);
      }
    }
    await send("the last one");
    if (process.env.WALK_SEEDS) console.log("WALK", seed, chat.rounds.length);
  }).catch(error => {
    error.message += " (seed " + seed + ", " + trace.join(" ") + ")";
    throw error;
  });
}

// WALK_SEEDS=601-680 with optional WALK_OPS, WALK_MODEL and WALK_STEPS replays a longer batch.
if (process.env.WALK_SEEDS) {
  const [lo, hi = lo] = process.env.WALK_SEEDS.split("-").map(Number);
  assert.ok(Number.isSafeInteger(lo) && Number.isSafeInteger(hi) && hi >= lo);
  const ops = process.env.WALK_OPS ? process.env.WALK_OPS.split(",") : extended;
  for (let seed = lo; seed <= hi; seed++) test("signed history " + seed, () => walk(seed, ops));
} else {
  test("signed history across recall, pending loads, tool and permission changes", () => walk(13, [], [
    "new", "machine", "goal", "recall", "lookup", "load", "user-file", "graph", "memo", "restart", "unsigned", "attachment", "worker",
    "question", "web", "hands", "agents", "library", "hook", "cap", "read", "mode", "fork", "same", "restart", "same",
  ]));
  for (const seed of [608, 627]) test("replay a build, compaction and reasoning changes " + seed, () => walk(seed, original));
  test("signed history across project, connector, file and global changes", () => walk(44, extended, [
    "file", "new", "same", "memory-tools", "aside", "file", "fork", "global-briefing", "wake", "connector", "results", "move",
    "file", "reader", "parallel", "connector", "restart", "same", "compaction", "fork", "same", "rewind-undo", "same",
  ]));
  for (const seed of [612, 1001]) test("mixed settings and forks " + seed, () => walk(seed, extended));
}

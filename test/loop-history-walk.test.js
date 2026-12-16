// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REMOTES_FILE } from "../src/services/machines/remotes.js";
import { newGoal } from "../src/services/memory/goal.js";
import { LETTER_WAKE_LINE } from "../src/app/sessions/wake.js";
import { reply, signed, text, use, upgradeWorker, wireChat } from "./helpers/loop-wire.js";
import { matrix } from "./helpers/loop-matrix.js";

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
const deeper = [...extended, "rewind-fork", "fork-before", "held-edit", "held-connector"];
const recovery = ["tool-start", "tool-end", "provider-error", "ask-fork", "ask-rewind", "permission-fork", "permission-rewind",
  "worker-summary", "worker-error", "worker-file", "rule", "parallel-fork"];
const model = process.env.WALK_MODEL || "claude-fable-5-2";
const fixture = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));
const server = { name: "sample", command: process.versions.electron ? "node" : process.execPath, args: [fixture], load: "core" };

const system = b => typeof b.system === "string" ? b.system : b.system.map(p => p.text).join("\n");
const hasTool = (b, name) => b.tools.some(t => t.name === name);

function explicit(body, patch) {
  for (const [name, on] of Object.entries(patch?.loop?.tools || {}))
    assert.equal(hasTool(body, name), on, "explicit tool " + name);
  for (const { name, enabled } of patch?.plugins?.mcp || []) {
    if (name === server.name) assert.equal(hasTool(body, "mcp__sample__echo"), enabled, "explicit core connector");
    else assert.equal(hasTool(body, "mcp") && system(body).includes(name), enabled, "explicit on-demand connector");
  }
  if (patch?.memory?.briefing != null) {
    const enabled = patch.memory.briefing;
    // A chat whose system was already warm can carry its briefing with an earlier turn.
    const briefing = 'filament-memory kind="briefing"';
    const messages = enabled ? body.messages : body.messages.slice(-1);
    const present = system(body).includes(briefing) || messages.some(m => m.content?.some?.(b => b.text?.includes(briefing)));
    assert.equal(present, enabled, "explicit briefing choice");
  }
  if (patch?.model?.maxTokens) assert.equal(body.max_tokens, patch.model.maxTokens);
}

// Synthetic replies have unique text or tool ids. Their identity survives a fork, a restart and a change of index.
function verify(body, record, turn, seen, answer) {
  // A request the provider refused was never accepted: it carries no rows, and the next accepted request reports.
  if (record.httpStatus >= 400) return;
  const check = record.promptChecks?.[0];
  const changed = check?.changes.find(c => c.at.startsWith("messages."));
  if (changed) {
    const at = Number(changed.at.split(".")[1]);
    const prior = body.messages.findLastIndex((m, i) => i < at && m.role === "user");
    if (prior >= 0) {
      const marks = body.messages.flatMap((m, i) => m.content?.some?.(b => b.cache_control) ? [i] : []);
      assert.ok(marks.includes(prior), "before " + changed.at + " (" + changed.event + ") expected " + prior + ", marked " + marks);
    }
  }
  const key = blocks => blocks.find(b => b.type === "tool_use")?.id ?? blocks.find(b => b.type === "text")?.text;
  const signed = blocks => blocks.some(b => b.type === "thinking" && b.signature);
  const rows = (turn?.promptRewrites || []).filter(r => r.request === record.id && r.removed > 0);
  const available = rows.map(r => ({ ...r, left: r.removed }));
  for (const [at, m] of body.messages.entries()) {
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    const id = key(m.content);
    if (!id) continue;
    if (signed(m.content)) seen.add(id);
    else if (seen.has(id)) {
      const row = available.find(r => r.left && r.from <= at && Number(/^messages\.(\d+)/.exec(r.changed)?.[1] || 0) <= at);
      assert.ok(row, "omitted reasoning at " + at + ", reported " + JSON.stringify(rows.map(r => [r.event, r.from, r.changed, r.removed])));
      row.left--;
      if (!record.forkFor) seen.delete(id);
    }
  }
  // Only tool replies carry signed blocks into history. A closing reply is archived as text.
  if (answer?.some(b => b.type === "tool_use") && signed(answer) && !record.forkFor) seen.add(key(answer));
}

function walk(seed, choices, script = /** @type {string[]} */ ([])) {
  const rand = random(seed);
  const pick = list => list[Math.floor(rand() * list.length)];
  let memory = true, globalBriefing = true, connector = true, tool = "", uses = 0;
  const mcp = choices.includes("connector") || script.includes("connector");
  const extras = [];
  /** @type {string[]} */
  const trace = [];
  return wireChat({
    model,
    strict: true,
    settings: { model: { name: model, thinking: { keepInHistory: true } }, instructions: { files: ["AGENTS.md"], userFiles: [] } },
    configure: cfg => {
      cfg.routes = [{ match: "*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      if (seed % 2) cfg.routes.unshift({ match: model, upstream: "m", upstreamModel: model, enabled: true });
      cfg.memory.autopilot.tools = memory;
      cfg.sessions = { ...cfg.sessions, defaults: { memory: { briefing: globalBriefing }, plugins: { mcp: [...(mcp ? [server] : []), ...extras] } } };
    },
    answer: (b, n) => {
      if (!tool) return signed(b, text("Answer " + n));
      const op = tool;
      tool = "";
      const id = "w" + seed + "u" + ++uses;
      switch (op) {
        case "fail": return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Could not continue" } } };
        case "read-error": tool = "fail"; return signed(b, use(id));
        case "long-review": tool = "report"; return signed(b, use(id));
        case "report": return signed(b, text("The report covers the file and the outcomes of the checks on the project. ".repeat(10700)));
        case "permission": return signed(b, use(id, "bash", { command: 'node -e "console.log(42)"' }));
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
    // Give every project something to brief, even when the memory tools are turned off.
    const seedRule = () => chat.archive.items.add({ projectId: chat.archive.getChain(id).project_id, kind: "rule", origin: "person", status: "confirmed", text: "Use parser mode when exporting." });
    seedRule();
    const request = async (path, body = {}, method = "POST", status = 200) => {
      const r = await chat.app.api(path, { method, body });
      assert.equal(r.status, status, r.ok ? path : await r.text());
      return r;
    };
    const seen = new Set();
    const checked = async (run, history) => {
      const usage = chat.app.app.usage;
      const start = usage.records.length, n = chat.rounds.length;
      const result = await run();
      const records = usage.records.slice(start);
      const missing = records.flatMap(r => r.promptRewrites || []).filter(r => r.event === "unexplained" || r.event === "history missing");
      assert.deepEqual(missing, []);
      assert.ok(!records.some(r => r.promptRewrites?.some(w => w.event === "destination")), "the walk stays on one provider and model");
      const attempts = records.filter(r => r.agentOf || r.forkFor);
      assert.equal(attempts.length, chat.rounds.length - n, "one usage record for each request");
      attempts.forEach((r, i) => verify(chat.rounds[n + i], r, usage.byId.get(r.agentOf || r.forkFor), history, chat.replies[n + i]));
      return result;
    };
    const post = (path, body = {}, status = 200) => checked(() => request("/api/sessions/" + id + path, body, "POST", status), seen);
    /** @param {any} content @param {any} [settingsPatch] @param {string} [forced] */
    const send = async (content, settingsPatch, forced) => {
      tool = forced ?? (rand() < 0.7 ? "read" : "");
      const n = chat.rounds.length;
      await post("/turns", { stream: false, content, ...(settingsPatch && { settingsPatch, sendAsIs: true }) });
      assert.ok(chat.rounds.length > n, "a turn should reach the provider");
      explicit(chat.rounds[n], settingsPatch);
      if (forced && !["question", "permission", "unsigned"].includes(forced)) {
        const last = chat.rounds.at(-1).messages.at(-1);
        assert.ok(last.content.some?.(b => b.type === "tool_result" && !b.is_error), forced);
        if (forced === "worker") assert.equal(chat.rounds.length - n, 3);
      }
      return chat.rounds[n];
    };
    const change = patch => send("continue", patch);
    const active = () => chat.archive.getTurns(id).filter(t => !t.meta?.hidden && !t.meta?.rewound);
    const last = () => active().at(-1)?.n || 0;
    let keep = true, briefing = true, bash = true, copy = false, parallel = false;
    let moved = 0, upgraded = false;
    const compacted = () => chat.archive.getCompactions(id).at(-1)?.to_turn || 0;
    const summarize = toTurn => chat.archive.addCompaction(id, { fromTurn: 1, toTurn, summaryText: "Earlier work " + toTurn, kind: "autofit", method: "summary", window: "harness" });
    const steps = script.length || Number(process.env.WALK_STEPS || 32);
    assert.ok(Number.isSafeInteger(steps) && steps > 0);
    for (let step = 0; step < steps; step++) {
      const op = script[step] ?? (step < 2 ? "new" : pick(choices));
      trace.push(op);
      switch (op) {
        case "tool-start": case "tool-end": case "provider-error": {
          const { events, runs } = chat.app.app;
          const n = chat.rounds.length;
          const failing = op === "provider-error";
          const read = "w" + seed + "u" + (uses + 1);
          let stopped = false;
          const off = events.subscribe("*", (e, { topic }) => {
            if (!failing && e.type === op && e.id === read && topic.startsWith("run:"))
              stopped = runs.steer(topic.slice(4), { kind: "stop" }).ok;
          });
          try {
            tool = failing ? "read-error" : "read";
            await post("/turns", { stream: false, content: "read before interruption" }, failing ? 502 : 200);
          } finally { off(); }
          assert.equal(stopped, !failing);
          assert.equal(chat.rounds.length - n, failing ? 2 : 1);
          await send("continue after interruption");
          break;
        }
        case "ask-fork": case "ask-rewind": case "permission-fork": case "permission-rewind": {
          const permission = op.startsWith("permission");
          if (permission) bash = true;
          await send("check before proceeding", permission ? { loop: { permissions: "edit", tools: { bash: true } } } : undefined, permission ? "permission" : "question");
          assert.equal(chat.archive.getChain(id).meta.paused?.kind, permission ? "permission" : "ask");
          const paused = last();
          await send("no", undefined, "");
          const answered = last();
          await send("after the answer");
          if (op.endsWith("fork")) id = (await (await post("/fork", { atTurn: paused })).json()).chainId;
          else await post("/rewind", { turn: answered, what: "conversation" });
          await send("take the other path");
          break;
        }
        case "rule": {
          const { config } = await (await chat.app.api("/api/state")).json();
          const { rules } = config;
          const mode = rules.thinking.mode === "disabled" ? "pass" : "disabled";
          await request("/api/config", { ...config, rules: { ...rules, thinking: { ...rules.thinking, mode } } }, "PUT");
          await send("after the rule change");
          break;
        }
        case "parallel-fork":
          await change({ subagents: { parallelize: true } });
          id = (await (await post("/fork", { atTurn: last() })).json()).chainId;
          assert.equal(chat.archive.chainSettings(id)?.subagents?.parallelize, undefined);
          parallel = false;
          await send("continue after the parallel setting reset");
          break;
        case "worker-summary": case "worker-error": case "worker-file": case "worker-upgrade": {
          const earlier = new Set();
          const read = op === "worker-file" || op === "worker-upgrade";
          const follow = async (worker = "", fail = false) => {
            const agent = chat.app.app.subagents;
            tool = fail ? "fail" : worker ? "" : read ? "read" : "long-review";
            const status = await checked(async () => {
              const sent = worker
                ? agent.followUp(worker, { prompt: "Check again", chainId: id, deliver: false })
                : agent.launch({ origin: "agent", chainId: id, worker: "reviewer", may: "read", cwd: folder, parentModel: model, deliver: false, prompt: "Review a.txt" });
              if (!sent.ok) assert.fail(sent.error);
              const result = await sent.done;
              return { id: sent.id, status: result.status };
            }, earlier);
            assert.equal(status.status, fail ? "failed" : "done");
            return status.id;
          };
          const first = await follow();
          if (op === "worker-error") await follow(first, true);
          if (read) writeFileSync(join(folder, "AGENTS.md"), "Review changes in a.txt " + step);
          if (op === "worker-upgrade") await upgradeWorker(chat, id, first);
          const n = chat.rounds.length;
          await follow(first);
          if (!read) assert.equal(chat.rounds[n].messages.length, 3);
          await follow(first);
          break;
        }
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
          seedRule();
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
          if (turn <= compacted() + 1) break;
          await post("/rewind", { turn, what: "conversation" });
          if (op === "rewind-undo") await post("/rewind/undo");
          break;
        }
        case "compaction": {
          const to = last() - 1;
          if (to > compacted() + 1) summarize(to);
          break;
        }
        case "rewind-fork": {
          await send("alternate path", undefined, "read");
          const turn = last();
          await post("/rewind", { turn, what: "conversation" });
          await send("replacement");
          const line = chat.archive.getTurns(id).find(t => t.n === turn)?.meta.rewound?.line;
          assert.ok(line);
          id = (await (await post("/lines/" + encodeURIComponent(line) + "/fork")).json()).id;
          assert.ok(id);
          await send("continue the earlier line");
          break;
        }
        case "fork-before": {
          await send("keep this", undefined, "read");
          const cut = last();
          await send("after cut");
          summarize(last());
          await send("after summary");
          id = (await (await post("/fork", { atTurn: cut })).json()).chainId;
          assert.ok(id);
          await send("continue before summary");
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
        case "held-edit": {
          const before = await send("before defaults change");
          globalBriefing = !globalBriefing;
          await chat.restart();
          const after = await change({ model: { maxTokens: 16384 + step } });
          assert.ok(system(before) === system(after), "an unrelated chat edit released a global change");
          break;
        }
        case "held-connector": {
          const name = "extra" + step;
          await send("before a new connector");
          extras.push({ ...server, name, args: [fixture, "--echo-name", "echo"], load: "on-demand", enabled: true });
          await chat.restart();
          const held = await send("after global opt-in");
          assert.ok(!system(held).includes(name));
          await change({ plugins: { mcp: [{ name, enabled: true }] } });
          break;
        }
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
    if (error.stack) error.stack = error.message + "\n" + error.stack;
    throw error;
  });
}

// WALK_SEEDS=601-680 with optional WALK_OPS, WALK_MODEL and WALK_STEPS replays a longer batch.
if (!process.env.WALK_OPS) matrix(model, verify);

if (process.env.WALK_SEEDS) {
  const [lo, hi = lo] = process.env.WALK_SEEDS.split("-").map(Number);
  assert.ok(Number.isSafeInteger(lo) && Number.isSafeInteger(hi) && hi >= lo);
  const ops = process.env.WALK_OPS ? process.env.WALK_OPS.split(",") : [...deeper, ...recovery];
  for (let seed = lo; seed <= hi; seed++) test("signed history " + seed, () => walk(seed, ops));
} else {
  test("signed history across interruptions, answered pauses, continued workers, rules and fork settings", () => walk(36, [], [
    "new", "read", ...recovery, "worker-upgrade", "restart", "same",
  ]));
  test("signed history across recall, pending loads, tool and permission changes", () => walk(13, [], [
    "new", "machine", "goal", "recall", "lookup", "load", "user-file", "graph", "memo", "restart", "unsigned", "attachment", "worker",
    "question", "web", "hands", "agents", "library", "hook", "cap", "read", "mode", "fork", "same", "restart", "same",
  ]));
  for (const seed of [608, 627]) test("replay a build, compaction and reasoning changes " + seed, () => walk(seed, original));
  test("signed history across project, connector, file and global changes", () => walk(44, extended, [
    "file", "new", "same", "memory-tools", "aside", "file", "fork", "global-briefing", "wake", "connector", "results", "move",
    "file", "reader", "parallel", "connector", "restart", "same", "compaction", "fork", "same", "rewind-undo", "same",
  ]));
  test("signed history across reopened lines, older summaries and held changes", () => walk(17, deeper, [
    "read", "held-edit", "held-connector", "rewind-fork", "fork-before", "restart", "same", "tools", "briefing", "connector",
  ]));
  for (const seed of [612, 1001]) test("mixed settings and forks " + seed, () => walk(seed, extended));
}

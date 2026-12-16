// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { promptChoice } from "../../src/services/memory/prompt-settings.js";
import { estimateBodyTokens, estimateTokens } from "../../src/core/tokens.js";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { EARLIER_FORK_INSTRUCTION } from "../../src/app/sessions/compactor.js";
import { KNOBS, flatten, unflatten } from "../../src/services/session-settings.js";
import { chatToResponse } from "../../src/core/wire/responses.js";
import { openaiReply } from "./app.js";
import { callsOn, signed, text, use, wireChat } from "./loop-wire.js";

const states = ["idle", "ask", "permission", "stopped", "failed", "worker-ok", "worker-failed", "worker-summary", "declined"];
const formats = ["anthropic", "openai", "responses"];
const knobs = Object.keys(KNOBS).filter(path => KNOBS[path].prompt);
const actions = [
  "send", "retype", "answer", "stop", "rewind", "undo-rewind", "fork", "line", "fold", "summary", "undo-summary", "late-undo",
  "effort", "step-window", "room", "overflow", "rules", "model", "upstream", "launch", "follow", "stop-worker",
  ...["set", "same", "unset"].flatMap(mode => knobs.map(path => mode + " " + path)),
];

// The parent owns the conversation actions even between worker exchanges. A worker is addressed by its id.
const paused = ["ask", "permission"];
const unavailable = {
  answer: { states: states.filter(s => !paused.includes(s)), status: 409 },
  // A failed or declined turn stays open: no fork is made at it.
  fork: { states: ["failed", "declined"], status: 409 },
  line: { states: ["failed", "declined"], status: 404 },
  fold: { states: paused, status: 409 },
  summary: { states: paused, status: 409 },
  "undo-summary": { states: paused, status: 409 },
  "late-undo": { states, status: 409 },
};
const pairs = actions.flatMap(action => states.map(state => ({ state, action })));

function sample(path, root) {
  const values = {
    "model.window": 100_000, "loop.tools": { write: false }, "loop.addedFolders": [join(root, "extra")],
    "loop.readerModel": "brain-reader", "subagents.ask": ["reviewer"], "subagents.parallelize": true,
    "memory.enabled": false, "memory.briefing": false, "memory.tools": false,
    "instructions.files": ["GUIDE.md"], "instructions.userFiles": [join(root, "personal.md")],
    "instructions.session": "Use the parser in the example project.", "skills.on": [{ name: "filament-skill", enabled: false }],
    "plugins.mcp": [{ name: "sample", enabled: false }], "plugins.web.fetch": false, "plugins.web.search": false,
    "plugins.browser": false, "plugins.on": [{ id: "docs@local", enabled: false }],
  };
  assert.deepEqual(Object.keys(values).sort(), [...knobs].sort());
  return values[path];
}

function prefix(body) {
  const header = body.system ?? body.instructions ?? body.messages?.filter(m => ["system", "developer"].includes(m.role));
  return JSON.stringify([header, body.tools]);
}

const STEER = "Also check the second file.";
// A fork of the turn that writes the summary of the turns before it.
const summaryAsk = body => JSON.stringify((body.messages ?? body.input).at(-1)).includes(EARLIER_FORK_INSTRUCTION.slice(0, 40));

const effortOf = body => body.messages?.findLast(m => m.role === "system" && m.output_config?.effort)?.output_config.effort
  ?? body.output_config?.effort ?? body.reasoning?.effort ?? body.reasoning_effort;

function axes(seed) {
  // The stride across actions (nine states plus two) must be coprime to the 24 format and setting combinations.
  const index = seed % pairs.length, pass = Math.floor(seed / pairs.length);
  const action = Math.floor(index / states.length);
  const n = index + 2 * action + pass;
  const phase = (index + action + Math.floor((action + pass) / (formats.length * 8))) % 4;
  return { wire: formats[n % formats.length], keep: !!(n & 1), exact: !!(n & 2), listed: !!(n & 4), phase };
}

function answer(body, blocks) {
  if (!body.input && body.tools?.[0]?.input_schema) return signed(body, ...blocks);
  // Every reply counts its prompt, as a provider's does: the loop's line weighs by it.
  const prompt_tokens = estimateTokens(JSON.stringify(body));
  const completion_tokens = estimateBodyTokens({ messages: [{ role: "assistant", content: blocks[0].type === "tool_use" ? blocks : blocks[0].text }] });
  const usage = { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens };
  if (blocks[0].type === "tool_use") return callsOn(body, blocks, usage);
  const chat = openaiReply(blocks[0].text, { model: body.model, usage });
  return body.input ? { json: chatToResponse(chat.json, body, { id: "resp_matrix", created: 1700000000 }) } : chat;
}

/** A refusal for size, in the wire's own words. */
function tooLong(body) {
  if (!body.input && body.tools?.[0]?.input_schema) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 250000 tokens > 200000 maximum" } } };
  return { status: 400, json: { error: { message: "This model's maximum context length is 200000 tokens; the messages hold 250000.", type: "invalid_request_error", code: "context_length_exceeded" } } };
}

/** The provider's refusal, in the wire's own words. */
function refused(body) {
  if (!body.input && body.tools?.[0]?.input_schema) return { json: { ...signed(body, text("Cannot help with that.")).json, stop_reason: "refusal" } };
  const chat = openaiReply("Cannot help with that.", { model: body.model, finish: "content_filter" });
  return body.input ? { json: chatToResponse(chat.json, body, { id: "resp_matrix", created: 1700000000 }) } : chat;
}

function run(seed, state, action, model, verify) {
  const { wire, keep, exact, listed, phase } = axes(seed);
  let step = 0, next = "", switchWindow, stopWorker;
  const trace = [];
  const respond = async (body, n) => {
    if (summaryAsk(body)) return answer(body, [text("<summary>Earlier work on the project.</summary>")]);
    const op = next;
    next = "";
    const id = "step" + n;
    if (op === "error") return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Controlled failure" } } };
    if (op === "ask") return answer(body, [use(id, "ask", { question: "Proceed?" })]);
    if (op === "permission") return answer(body, [use(id, "bash", { command: 'node -e "console.log(42)"' })]);
    if (op === "step-window") await switchWindow();
    if (op === "stop-worker") stopWorker();
    if (op === "fail-after") next = "error";
    if (op === "decline") next = "refuse";
    if (op === "too-long") return tooLong(body);
    if (op === "read-too-long") next = "too-long";
    // Two rounds, then a refusal for size: the first round folds to make room, and the request sent again fails.
    if (op === "fold-fail") next = "fold-fail-2";
    if (op === "fold-fail-2") next = "too-long-fail";
    if (op === "too-long-fail") {
      next = "error";
      return tooLong(body);
    }
    if (op === "refuse") return refused(body);
    if (op === "page") {
      next = "read";
      return answer(body, ["page1.txt", "page2.txt"].map((path, i) => use(id + "p" + i, "read", { path })));
    }
    if (op === "long") next = "report";
    if (op === "detailed") return answer(body, [text("Walk through each step, its result and the notes from the project. ".repeat(1800))]);
    if (op === "report") return answer(body, [text("The report covers the file and the outcomes of the checks on the project. ".repeat(10700))]);
    return answer(body, [op ? use(id) : text("Answer " + n)]);
  };
  return wireChat({
    model, strict: true,
    settings: { model: { name: model, ...(action === "model" && { effort: "high" }), thinking: { keepInHistory: keep } }, loop: { permissions: "edit" } },
    configure(cfg) {
      const up = cfg.upstreams[0];
      if (wire !== "anthropic") Object.assign(up, { type: "openai", wireApi: wire === "openai" ? "chat-completions" : wire });
      up.pricing[model].windows = [100_000, 200_000];
      cfg.routes = [{ match: "*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      if (exact) {
        cfg.upstreams.push({ ...up, id: "backup", name: "backup" });
        cfg.routes[0].upstream = "backup";
        cfg.routes.unshift({ match: model, upstream: "m", upstreamModel: model, enabled: true });
      }
      cfg.rules = { ...cfg.rules, effort: { ...cfg.rules?.effort, inPlaceModels: listed ? "^" + model + "$" : "^never$" } };
    },
    answer: respond, translated: respond,
  }, async chat => {
    let id = chat.id, worker, lastParent;
    const session = () => "/api/sessions/" + id;
    const chain = () => chat.archive.getChain(id);
    const api = async (path, body, method = "POST", status = 200) => {
      const reply = await chat.app.api(path, { method, body });
      assert.equal(reply.status, status, reply.ok ? path : (await reply.clone().text()).slice(0, 200));
      return reply.json();
    };
    const post = (path, body = {}, status = 200) => api(session() + path, body, "POST", status);
    const histories = new Map();
    const checked = async (name, act, key = () => id) => {
      trace.push(name);
      const { usage } = chat.app.app;
      const start = usage.records.length, first = chat.rounds.length;
      const result = await act();
      const records = usage.records.slice(start);
      const requests = records.filter(r => r.agentOf || r.forkFor);
      assert.equal(requests.length, chat.rounds.length - first, "one record per attempt");
      const owner = key();
      const seen = histories.get(owner) || new Set();
      histories.set(owner, seen);
      for (const r of records) {
        const rows = r.promptRewrites || [];
        assert.deepEqual(rows.filter(w => ["unexplained", "history missing", "destination"].includes(w.event)), []);
      }
      for (const [i, r] of requests.entries()) {
        const body = chat.rounds[first + i];
        assert.ok(Array.isArray(wire === "responses" ? body.input : body.messages));
        assert.equal(r.upstream, "m", "own route");
        const check = r.promptChecks?.[0];
        if (check) {
          assert.equal(check.wire, wire);
          assert.equal(check.unexplained, 0, JSON.stringify(check.changes.map(c => [c.at, c.event])));
          assert.ok(!check.changes.some(c => c.event === "destination"), "same destination");
        }
        if (wire === "anthropic") verify(body, r, usage.byId.get(r.agentOf || r.forkFor), seen, chat.replies[first + i]);
      }
      return result;
    };
    const restart = async () => {
      if ((phase + step++) % 4 === 0) {
        trace.push("restart");
        await chat.restart();
      }
    };
    let said = "";
    const send = async (op = "", content = "continue", extra = {}) => {
      said = content;
      const n = chat.rounds.length;
      next = op;
      const failing = op === "fail-after" || op === "decline" || op === "fold-fail";
      await checked(op || "send", () => post("/turns", { content, stream: false, sendAsIs: true, ...extra }, failing ? 502 : 200));
      assert.ok(chat.rounds.length > n, "no provider request");
      lastParent = failing ? chat.rounds[n] : chat.rounds.at(-1);
      await restart();
      return chat.rounds[n];
    };
    const startWorker = async (op = "", follow = false) => {
      next = op;
      const agents = chat.app.app.subagents;
      const before = chat.app.app.usage.records.length;
      const report = await checked("worker " + (op || (follow ? "follow" : "start")), async () => {
        const sent = follow ? agents.followUp(worker, { chainId: id, prompt: "Check again", deliver: false })
          : agents.launch({ origin: "agent", chainId: id, worker: "reviewer", may: "read", cwd: chat.root,
            parentModel: model, deliver: false, prompt: "Review a.txt" });
        if (!sent.ok) assert.fail(sent.error);
        worker = sent.id;
        stopWorker = () => assert.ok(agents.stop(worker).ok);
        return sent.done;
      }, () => worker);
      assert.equal(report.status, op === "error" ? "failed" : op === "stop-worker" ? "stopped" : "done");
      const events = chat.app.app.usage.records.slice(before).flatMap(r => r.promptRewrites || []);
      await restart();
      return events;
    };
    const stopRead = async () => {
      let stopped = false;
      const { events, runs } = chat.app.app;
      const off = events.subscribe("*", (event, { topic }) => {
        if (event.type === "tool-start" && topic.startsWith("run:"))
          stopped = runs.steer(topic.slice(4), { kind: "stop" }).ok;
      });
      try { await send("read", "read before stop"); } finally { off(); }
      assert.ok(stopped);
    };
    /** @param {string} path @param {unknown} [value] */
    const edits = async (path, value = undefined) => {
      const body = value === undefined ? { unset: [path] } : { patch: unflatten({ [path]: value }) };
      await api(session() + "/settings", body, "PATCH");
    };
    const [mode, path] = action.split(" ");
    const value = path && sample(path, chat.root);
    if (path) {
      mkdirSync(join(chat.root, "extra"));
      writeFileSync(join(chat.root, "GUIDE.md"), "Follow the alternate project guide.");
      writeFileSync(join(chat.root, "personal.md"), "Follow the alternate personal guide.");
      chat.archive.items.add({ projectId: chain().project_id, kind: "rule", origin: "person", status: "confirmed", text: "Use parser mode when exporting." });
      if (mode !== "set") await edits(path, value);
    }
    const compacting = ["fold", "summary", "undo-summary", "late-undo"].includes(action);
    if (compacting) writeFileSync(join(chat.root, "a.txt"), Array.from({ length: 1500 }, (_, i) => "Check the project line " + i + " and its result.").join("\n"));
    if (action === "room" || action === "overflow") {
      // A repository whose reading memory says again as the compaction renews the briefing.
      const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: chat.root });
      git("init", "-q");
      git("add", "a.txt");
      git("commit", "-q", "-m", "start");
      chat.archive.items.add({ projectId: chain().project_id, kind: "rule", origin: "person", status: "confirmed", text: "Use parser mode when exporting." });
      for (const page of ["page1.txt", "page2.txt"])
        writeFileSync(join(chat.root, page), Array.from({ length: 290 }, (_, i) => page + " line " + i + " The parser reads each row to its end and keeps a comma inside quotes.").join("\n"));
    }
    if (action === "rules") await edits("model.effort", "low");
    await send("read", "first");
    await send(action === "fold" ? "read" : compacting || action === "room" || action === "overflow" ? "detailed" : "", "second");
    if (action === "rules") await edits("model.effort", "high");
    if (paused.includes(state)) {
      await send(state, "ask before continuing");
      assert.equal(chain().meta.paused?.kind, state);
    } else if (state === "stopped") await stopRead();
    else if (state === "failed") await send("fail-after");
    else if (state === "declined") await send("decline", "try this");
    else if (state.startsWith("worker-")) {
      await startWorker(state === "worker-failed" ? "error" : state === "worker-summary" ? "long" : "read");
      if (state === "worker-summary") {
        const rows = await startWorker("", true);
        const last = chat.rounds.at(-1);
        assert.ok(!JSON.stringify(last).includes("The report covers the file and the outcomes of the checks on the project. ".repeat(6)), "the earlier exchange did not give way");
        assert.ok(rows.some(r => r.event === "compaction"), "the worker explained the summary");
      }
    } else await send("", "third");
    const target = chat.archive.getTurns(id).at(-1).n;
    const block = unavailable[action];
    const blocked = block?.states?.includes(state);
    const refusedWith = blocked ? block.status : 200;
    const fork = async turn => (await post("/fork", { atTurn: turn })).chainId;
    // A summary covers a prefix. A fold can start anywhere after an earlier summary.
    const ranges = async method => {
      const parent = id;
      const end = state === "failed" || state === "declined" ? target - 1 : target;
      for (let toTurn = 1; toTurn <= end; toTurn++) {
        for (let fromTurn = 1; fromTurn <= (method === "fold" ? toTurn : 1); fromTurn++) {
          id = await fork(end);
          assert.ok(id);
          histories.set(id, new Set(histories.get(parent)));
          const span = { fromTurn, toTurn, method, kind: "manual", window: "harness" };
          const summary = n => chat.archive.addCompaction(id, {
            ...span, fromTurn: 1, toTurn: n, method: "summary", summaryText: "Earlier work through " + n,
          });
          if (method === "summary") summary(toTurn);
          else {
            if (fromTurn > 1) summary(fromTurn - 1);
            const turnIds = chat.archive.getTurns(id).filter(t => t.n >= fromTurn && t.n <= toTurn).map(t => t.id);
            assert.equal(chat.archive.compactTurns(id, { ...span, turnIds }).marked, toTurn - fromTurn + 1);
          }
          await restart();
          await send("", "after " + method + " " + fromTurn + "-" + toTurn);
          id = parent;
        }
      }
    };
    switch (action) {
      case "send": break;
      case "retype": await send("read", said); break;
      case "answer": {
        const card = chain().meta.paused?.pending?.id;
        if (blocked) await post("/turns", { stream: false, content: "no", allow: false, card: "expired" }, refusedWith);
        else {
          assert.ok(card);
          await send("", "no", state === "permission" ? { allow: false, card } : {});
          assert.ok(!chain().meta.paused);
        }
        break;
      }
      case "stop":
        assert.equal((await post("/stop")).stopped, null);
        if (chain().meta.paused) await send("", "no");
        await stopRead();
        break;
      case "rewind": case "undo-rewind": case "line": {
        let cut = target;
        if (action === "line" && paused.includes(state)) {
          await send("", "no");
          cut = chat.archive.getTurns(id).at(-1).n;
          assert.ok(cut > target);
        }
        await post("/rewind", { turn: cut, what: "conversation" });
        await restart();
        if (action === "undo-rewind") await post("/rewind/undo");
        if (action === "line") {
          const line = chat.archive.getTurns(id).find(t => t.n === cut)?.meta?.rewound?.line;
          assert.ok(line);
          await send("", "replacement");
          const child = await post("/lines/" + encodeURIComponent(line) + "/fork", {}, refusedWith);
          if (!blocked) {
            assert.ok(child.id);
            histories.set(child.id, new Set(histories.get(id)));
            id = child.id;
          }
        }
        break;
      }
      case "fork": {
        const parent = id;
        for (const turn of chat.archive.getTurns(parent)) {
          if (blocked && turn.n === target) {
            await post("/fork", { atTurn: turn.n }, refusedWith);
            continue;
          }
          id = await fork(turn.n);
          assert.ok(id);
          histories.set(id, new Set(histories.get(parent)));
          await send("", "from turn " + turn.n);
          id = parent;
        }
        break;
      }
      case "fold": case "summary": case "undo-summary": case "late-undo": {
        const method = action === "fold" ? "fold" : "summary";
        if (action === method) await ranges(method);
        const waiting = paused.includes(state);
        await checked("compact", () => post("/compact", { method }, waiting ? 409 : 200));
        if (waiting && action === method) {
          // A fold can land while the question waits even though a new manual compaction is refused.
          chat.archive.addCompaction(id, { fromTurn: 1, toTurn: target, method, kind: "autofit", summaryText: "Earlier work", window: "harness" });
          await send("", "answer after compaction");
          const parent = id;
          id = await fork(target);
          histories.set(id, new Set(histories.get(parent)));
          const request = await send("", "on the other line");
          assert.ok(!JSON.stringify(request).includes("answer after compaction"));
          id = parent;
          break;
        }
        if (waiting) chat.archive.addCompaction(id, { fromTurn: 1, toTurn: 1, method, kind: "manual", summaryText: "Earlier work", window: "harness" });
        const head = chat.archive.getCompactions(id).at(-1);
        assert.ok(head);
        await restart();
        if (action === "late-undo" && !waiting) await send("", "past the summary");
        if (action.endsWith("undo") || action === "undo-summary")
          await post("/compactions/" + head.id + "/undo", {}, refusedWith);
        break;
      }
      case "effort":
        for (const level of ["low", "high", undefined]) {
          await edits("model.effort", level);
          const sent = await send("", "choose effort");
          const effort = effortOf(sent);
          if (level) assert.equal(effort, level);
          else assert.equal(flatten(chat.archive.chainSettings(id))["model.effort"], undefined);
        }
        break;
      case "step-window": {
        switchWindow = async () => {
          await edits("model.window", 100_000);
          const { pending } = (await (await chat.app.api(session() + "/switch")).json()).switch;
          assert.deepEqual(pending.changed, ["window"]);
          await post("/switch", { when: "step", id: pending.id });
        };
        const before = await send("step-window");
        assert.match(JSON.stringify(before), /context window 200,000 tokens/);
        assert.match(JSON.stringify(chat.rounds.at(-1)), /context window 100,000 tokens/);
        await edits("model.window");
        assert.match(JSON.stringify(await send()), /context window 200,000 tokens/);
        break;
      }
      case "room": {
        if (chain().meta.paused) await send("", "no");
        // The next turn's first results cross the line: the earlier turns give way while a steer waits.
        const { events, runs } = chat.app.app;
        // The line a little past the session's own weight of the next message: its first results cross it.
        const { current } = await api(session() + "/compose?prompt=1&text=past%20the%20line", undefined, "GET");
        const thresholdPercent = Math.ceil((current.whole + 3_000) * 100 / current.window);
        await api(session() + "/settings", { patch: { context: { compaction: { thresholdPercent } } } }, "PATCH");
        const said = [];
        const off = events.subscribe("*", (e, { topic }) => {
          if (!topic.startsWith("run:")) return;
          if (e.type === "compacting") said.push(runs.steer(topic.slice(4), { kind: "note", text: STEER, from: "harness" }).ok);
          if (e.type === "compaction") said.push(e);
        });
        try { await send("page", "past the line"); } finally { off(); }
        assert.equal(said.shift(), true, "steered while the summary was written");
        assert.deepEqual(said.map(e => [!!e.earlier, e.toTurn > 0]), [[true, true]], "the earlier turns gave way in the turn");
        assert.ok(JSON.stringify(chat.rounds.at(-1)).includes(STEER), "the steer rode the round after");
        break;
      }
      case "overflow": {
        if (chain().meta.paused) await send("", "no");
        // Refused for size on a turn's first request, then on a later round: room is made and the request goes again.
        const goesAgain = async (op, content) => {
          let again = 0;
          // A send may restart the app after its turn: each listens on the app its turn runs on.
          const off = chat.app.app.events.subscribe("*", (e, { topic }) => void (topic.startsWith("run:") && e.why === "overflow-refusal" && again++));
          const n = chat.rounds.length;
          try { await send(op, content); } finally { off(); }
          assert.deepEqual([again, chat.rounds.length >= n + 2], [1, true], op + ": room made and the request sent again");
        };
        await goesAgain("too-long", "past the window");
        await goesAgain("read-too-long", "and again in a later round");
        // A rewrite of the turn's work no request accepted: the next send carries it as the archive keeps it.
        await goesAgain("fold-fail", "and once more, failing after room is made");
        break;
      }
      case "rules": case "model": case "upstream": {
        const { config } = await (await chat.app.api("/api/state")).json();
        const up = config.upstreams[0];
        if (action === "rules") config.rules.effort.inPlaceModels = listed ? "^never$" : "^" + model + "$";
        if (action === "model") up.pricing[model].efforts = ["low", "medium"];
        if (action === "upstream") up.rules = { params: { stripRules: [{ match: ".*", strip: ["system"] }] } };
        await api("/api/config", config, "PUT");
        const sent = await send("", "changed " + action);
        if (action === "model") assert.equal(effortOf(sent), "medium");
        if (action === "rules") {
          assert.equal(effortOf(sent), "high");
          config.rules.thinking.mode = "disabled";
          await api("/api/config", config, "PUT");
          const off = await send("", "without thinking");
          if (wire === "anthropic") assert.equal(off.thinking?.type, model === "claude-fable-5-2" ? undefined : "disabled");
        }
        break;
      }
      case "launch": await startWorker("read"); break;
      case "follow": case "stop-worker":
        if (!worker) await startWorker("read");
        await startWorker(action === "follow" ? "read" : "stop-worker", true);
        await startWorker("", true);
        break;
      default: {
        assert.ok(knobs.includes(path));
        const before = chat.archive.getChain(id).meta.loopPrefix;
        const was = prefix(lastParent);
        await edits(path, mode === "unset" ? undefined : value);
        const wanted = flatten(chat.archive.chainSettings(id))[path];
        if (mode === "unset") assert.equal(wanted, undefined);
        else assert.deepEqual(wanted, value);
        await restart();
        const sent = await send("", "apply the setting");
        const after = chain().meta.loopPrefix;
        const own = promptChoice(chat.archive.chainSettings(id));
        assert.deepEqual(after.choice, own, "first accepted choice");
        const changed = was !== prefix(sent);
        assert.equal(changed, before.sent !== after.sent, "the request matches the accepted tools and system");
        if (path === "memory.enabled") assert.equal(!!chain().meta.muted, mode !== "unset");
        if (path === "memory.briefing" && mode === "unset") {
          // A briefing first built after the chat opened rides the next regular user message.
          const eligible = paused.includes(state) ? await send("", "first regular message") : sent;
          assert.ok(JSON.stringify(eligible).includes('filament-memory kind=\\"briefing\\"'));
          assert.ok(!changed);
        } else if (mode === "same" || ["plugins.mcp", "plugins.on"].includes(path) || (path === "memory.enabled" && mode === "set"))
          assert.ok(!changed, "no change to the standing instructions or tools");
        else assert.ok(changed, "the first request reflects " + action);
        if (path === "loop.tools") assert.equal(sent.tools.some(t => (t.name || t.function?.name) === "write"), mode === "unset");
        if (path === "model.window") assert.ok(prefix(sent).includes(mode === "unset" ? "200,000" : "100,000"));
        if (path === "instructions.session") assert.equal(prefix(sent).includes(value), mode !== "unset");
        break;
      }
    }
    await send("", "after " + action);
    if (worker && state.startsWith("worker-") && id === chat.id) await startWorker("", true);
  }).catch(error => {
    const where = [seed, state, action, model, wire, keep, exact, listed, ...trace].join(" ");
    error.message += " (" + where + ")";
    error.stack = error.message + "\n" + error.stack;
    throw error;
  });
}

export function matrix(model, verify) {
  const add = (seed, { state, action }) => test("history matrix " + state + " " + action + " " + seed, () => run(seed, state, action, model, verify));
  if (process.env.WALK_SEEDS) {
    const [lo, hi = lo] = process.env.WALK_SEEDS.split("-").map(Number);
    assert.ok(Number.isSafeInteger(lo) && Number.isSafeInteger(hi) && hi >= lo);
    for (let seed = lo; seed <= hi; seed++) add(seed, pairs[seed % pairs.length]);
  } else {
    test("every history pair rotates through all formats, settings and restart positions", () => {
      const count = formats.length * 8 * 4;
      for (const i of pairs.keys()) {
        const draws = Array.from({ length: count }, (_, j) => axes(i + j * pairs.length));
        assert.equal(new Set(draws.map(d => JSON.stringify(d))).size, count);
      }
    });
    test("each state sees every format and setting combination within one pass", () => {
      for (const state of states) {
        const draws = pairs.flatMap((pair, i) => pair.state === state ? [axes(i)] : []);
        assert.equal(new Set(draws.map(({ wire, keep, exact, listed }) => [wire, keep, exact, listed].join())).size, formats.length * 8);
        assert.equal(new Set(draws.map(d => d.phase)).size, 4);
      }
    });
    const sample = ["fork", "rules", "set loop.readerModel", "model", "rules", "effort", "follow", "line", "retype"];
    for (const [i, state] of states.entries()) {
      const seed = pairs.findIndex(p => p.state === state && p.action === sample[i]);
      assert.ok(seed >= 0);
      add(seed, pairs[seed]);
    }
    for (const action of ["room", "overflow"]) {
      const seed = pairs.findIndex(p => p.state === "idle" && p.action === action);
      add(seed, pairs[seed]);
    }
  }
}

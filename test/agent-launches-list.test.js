// @ts-check
// a18b, the lead's conditions of 12-18: who Filament's agent tool launches is said beside the tool, never in it. Each
// fact that names it — whom a chat's agent may ask (the chat's own list or the default), a named card's line, Builder's
// and Reviewer's levels, a machine paired for Filament's agents — moves neither a loop chat's request as sent nor a coding
// agent's tools: one note says the new list, a compaction takes the list with no note, and the list back as it was sent
// says so. A call is judged by the list as it stands when it is made.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentsMachines, launchKey } from "../src/app/agent/tools.js";
import { launchesWords } from "../src/app/agent-launch.js";
import { PROMPT } from "../src/app/agent/prompt.js";
import { createMachines } from "../src/services/machines/index.js";
import { signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";

const HELD = "The descriptions above stay as sent until the next rewrite.";
const AGAIN = "Filament: the tools and instructions match the descriptions above again.";
const LIST = "Who Filament's agent tool launches now (subagent_type)";
const GOOD_FOR = "Finding where the parser drops a line.";
/** A row of remotes.json for a machine paired for Filament's agents. */
const MAC = { name: "Mac", url: "https://127.0.0.1:1", token: "tok-mac", machine: { id: "id-mac", name: "Mac" }, device: { id: "dev-mac", name: "here", scope: "agent" }, connectedAt: 1 };

/** @param {any} chat */
const doors = (chat) => {
  const call = async (/** @type {string} */ method, /** @type {string} */ path, /** @type {any} */ body) => {
    const r = await chat.app.api(path, { method, body });
    assert.equal(r.status, 200, `${method} ${path}: ${await r.clone().text()}`);
  };
  return {
    ask: (/** @type {string[]} */ tags) => call("PUT", "/api/subagents/ask", { tags }),
    chatAsks: (/** @type {string[]} */ tags) => call("PATCH", chat.api + "/settings", { patch: { subagents: { ask: tags } } }),
    card: (/** @type {string} */ tag, /** @type {any} */ fields) => call("PUT", "/api/agents/" + tag, fields),
    paired: (/** @type {any[]} */ rows) => writeFileSync(join(chat.app.dataDir, "remotes.json"), `${JSON.stringify({ remotes: rows }, null, 2)}\n`),
  };
};

// (fails before: yes — the names, levels and machines stood in the agent tool's own schema and words, so each of these
// changes rewrote a running chat's tools and with them every cached token after them)
test("every fact of who the agent tool launches moves neither a loop chat's request nor a coding agent's tools: one note each", () => wireChat({ strict: true }, async chat => {
  const { app, archive, id, root } = chat;
  const door = doors(chat);
  const machines = createMachines({ dataDir: app.dataDir });
  let turns = 0;
  const send = (/** @type {string} */ words) => (turns++, chat.send(words));
  const rewrites = () => (/** @type {any} */ (app.app).usage.byId.get(ticks(chat).at(-1).agentOf).promptRewrites || []).map((/** @type {any} */ r) => r.event);
  const prefix = (/** @type {any} */ b) => JSON.stringify([b.system, b.tools]);
  // A coding agent's side of the same chat: its Filament tools as tools/list gives them, the word its session opens on,
  // and the list its standing block says, each from the offer as it stands now.
  const coder = () => {
    const launch = { .../** @type {any} */ (app.app).subagents.offer(id, { meta: false }), machines: true, paired: agentsMachines(machines) };
    const tools = /** @type {any} */ (app.app).acp.agentTools.list({ cwd: root, upstream: "claude-code", chain: id, turn: null, graph: false, launch });
    assert.ok(tools.some((/** @type {any} */ t) => t.name === "agent"), "the coding agent is given the agent tool");
    return { tools: JSON.stringify(tools), key: launchKey(launch), words: launchesWords(launch) };
  };

  const first = await send("start");
  assert.ok(JSON.stringify(first.system).includes(LIST), "the system says the list");
  assert.ok(JSON.stringify(first.system).includes("No machine is paired for Filament's agents now."));
  const own = coder();
  let words = own.words;
  /** @type {[string, () => Promise<void> | void, RegExp][]} */
  const flips = [
    ["the default whom a chat's agent may ask", () => door.ask(["product"]), /Saved agents you may ask, by tag: `product` \(Product\): /],
    ["the chat's own list", () => door.chatAsks(["enduser"]), /Saved agents you may ask, by tag: `enduser` \(End user\): /],
    ["a named card's line", () => door.card("enduser", { goodFor: GOOD_FOR }), /`enduser` \(End user\): Finding where the parser drops a line \(runs things in its own copy, keeps nothing\)\./],
    ["Reviewer's level", () => door.card("reviewer", { may: "copy" }), /reviewer: [^.]* in its own copy of the project/],
    ["a machine paired for Filament's agents", () => door.paired([MAC]), /Machines paired for Filament's agents \(machine\): Mac\./],
  ];
  for (const [what, flip, says] of flips) {
    await flip();
    const after = await send("continue");
    assert.equal(prefix(after), prefix(first), what + ": the system as sent and the tools, byte for byte");
    assert.deepEqual(rewrites(), [], what + ": no rewrite");
    const note = JSON.stringify(after.messages.at(-1));
    assert.ok(note.includes(HELD) && note.includes(LIST), what + ": one note says the list as it stands");
    assert.match(note, says, what);
    // (fails before: yes — the review of 12-18: the prompt's lines on asking a saved agent stand only where one is named,
    // so a chat that named none when its prompt was sent heard the tags but not when to ask one)
    for (const line of [PROMPT.askFirst, PROMPT.agentAsk]) assert.ok(note.includes(JSON.stringify(line).slice(1, -1)), what + ": and when to ask one");
    const quiet = await send("quiet");
    assert.equal(prefix(quiet), prefix(first), what);
    assert.ok(!JSON.stringify(quiet.messages.at(-1)).includes(LIST), what + ": said once");
    const now = coder();
    assert.equal(now.tools, own.tools, what + ": a coding agent's tools, byte for byte");
    assert.equal(now.key, own.key, what + ": the word its session opens on");
    assert.notEqual(now.words, words, what + ": its list said again");
    assert.match(now.words, says, what);
    words = now.words;
  }

  // Each back as it was sent: the note says the descriptions above hold again.
  await door.ask([]);
  await door.chatAsks([]);
  await door.card("enduser", { goodFor: null });
  await door.card("reviewer", { may: null });
  door.paired([]);
  const back = await send("back");
  assert.equal(prefix(back), prefix(first));
  assert.deepEqual(rewrites(), []);
  assert.ok(JSON.stringify(back.messages.at(-1)).includes(AGAIN), "the list as sent stands again");
  assert.equal(coder().words, own.words);

  // A compaction sends the list as it is, with no note on it.
  door.paired([MAC]);
  const told = await send("paired again");
  assert.ok(JSON.stringify(told.messages.at(-1)).includes(LIST));
  archive.addCompaction(id, { fromTurn: 1, toTurn: turns, summaryText: "Earlier work", kind: "manual", method: "fold", window: "harness" });
  const compacted = await send("after the compaction");
  assert.equal(JSON.stringify(compacted.tools), JSON.stringify(first.tools), "the tools held across the compaction too");
  assert.ok(JSON.stringify(compacted.system).includes("Machines paired for Filament's agents (machine): Mac."), "the rewrite carries the list as it is");
  assert.ok(!JSON.stringify(compacted.messages).includes(HELD), "no note after the compaction");
  const settled = await send("settled");
  assert.equal(prefix(settled), prefix(compacted));
  assert.deepEqual(rewrites(), []);
  assert.ok(!JSON.stringify(settled.messages.at(-1)).includes(LIST));
}));

// (fails before: no — it pins that a call is judged by the list as it stands: the tool names no tag, so a tag named
// since launches with no tool's change, and one nobody named, or a machine none is paired as, is refused in words that
// say who or what there is)
test("a loop chat's agent call is judged by who it launches now, its tools the same throughout", () => {
  /** @type {Record<string, any>} */
  const calls = {
    "ask nobody": { subagent_type: "nobody", description: "Check it", prompt: "Read a.txt", run_in_background: false },
    "ask product": { subagent_type: "product", description: "Check it", prompt: "Read a.txt", run_in_background: false },
    "on the Mac": { machine: "Mac", description: "Check it", prompt: "Read a.txt", run_in_background: false },
    "list the machines": { list_machines: true },
  };
  /** The sub-agents' requests, apart from the chat's: a sub-agent is never given the agent tool (tools.js `SUBAGENT_OFF`). */
  const subs = new WeakSet();
  return wireChat({
    answer: (body, n) => {
      if (!body.tools.some((/** @type {any} */ t) => t.name === "agent")) return (subs.add(body), signed(body, text("The file reads alpha.")));
      const last = body.messages.at(-1);
      const words = Array.isArray(last.content) ? last.content.filter((/** @type {any} */ b) => b.type === "text").map((/** @type {any} */ b) => b.text).join("\n") : String(last.content);
      const asked = Object.keys(calls).find(k => words.includes(k));
      return signed(body, asked && !last.content.some?.((/** @type {any} */ b) => b.type === "tool_result") ? use("call" + n, "agent", calls[asked]) : text());
    },
  }, async chat => {
    const door = doors(chat);
    const result = async (/** @type {string} */ words) => {
      const at = chat.rounds.length;
      await chat.send(words);
      const back = chat.rounds.slice(at).find(b => !subs.has(b) && JSON.stringify(b.messages.at(-1)).includes("tool_result"));
      assert.ok(back, words + ": the call was answered");
      return { said: JSON.stringify(back.messages.at(-1)), rounds: chat.rounds.slice(at) };
    };
    const start = await result("ask nobody");
    assert.match(start.said, /`nobody` names nothing you can launch: the developer named no saved agent this session's agent may ask\. You can launch a builder or a reviewer sub-agent\./);
    const tools = JSON.stringify(start.rounds[0].tools);
    await door.chatAsks(["product"]);
    const named = await result("ask product");
    assert.ok(!named.said.includes("names nothing you can launch") && !named.said.includes("is not one you may ask"), named.said);
    assert.ok(named.said.includes("The file reads alpha."), "product ran and answered: " + named.said);
    const unnamed = await result("ask nobody");
    assert.match(unnamed.said, /`nobody` is not one you may ask\. This session's agent may ask: `product` \(Product\) — or launch a builder or a reviewer sub-agent\./);
    const machine = await result("on the Mac");
    assert.match(machine.said, /no machine \\"Mac\\" for this Filament's agents — no machine is kept for this Filament's agents: pair one in Settings › Remote access/);
    const listed = await result("list the machines");
    assert.ok(listed.said.includes("No machine is kept for this Filament's agents: pair one in Settings › Remote access, and let its agents work there."), listed.said);
    assert.ok(chat.rounds.some(b => subs.has(b)), "a sub-agent ran");
    const main = chat.rounds.filter(b => !subs.has(b));
    assert.deepEqual([...new Set(main.map(b => JSON.stringify(b.tools)))], [tools], "the chat's tools the same throughout");
  });
});

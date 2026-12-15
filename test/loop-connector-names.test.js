// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { invalidAt, signed, text, ticks, use, wireChat } from "./helpers/loop-wire.js";

const fixture = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));
const server = (name, load = "core", echo = "echo") => ({
  name, load, command: process.versions.electron ? "node" : process.execPath, args: [fixture, "--echo-name", echo],
});
const connectors = list => cfg => {
  cfg.sessions = { ...cfg.sessions, defaults: { plugins: { mcp: list() } } };
};
const results = b => b.messages.at(-1).content.filter(r => r.type === "tool_result").map(r => [r.tool_use_id, r.content]);
const check = chat => {
  for (const r of chat.rounds) assert.equal(invalidAt(r), -1);
  for (const r of ticks(chat)) {
    assert.ok(!r.promptCheckFailed);
    for (const c of r.promptChecks) assert.equal(c.unexplained, 0);
  }
};

test("per-chat connector switches remove the disabled tools and let the next request call the new ones", () => wireChat({
  configure: connectors(() => [server("sample"), { ...server("extra"), enabled: false }]),
  answer: (b, n) => signed(b, n === 3 ? use("now", "mcp__extra__echo", { text: "new" }) : text()),
}, async chat => {
  const names = body => body.tools.map(t => t.name).filter(n => n.startsWith("mcp__"));
  const choose = (...mcp) => chat.send("switch", { settingsPatch: { plugins: { mcp } }, sendAsIs: true });
  const off = { name: "sample", enabled: false };
  const before = names(await chat.send("first"));
  assert.ok(before.includes("mcp__sample__echo"));
  assert.deepEqual(names(await choose(off)), []);
  const on = await choose(off, { name: "extra", enabled: true });
  assert.deepEqual(names(chat.rounds[2]), before.map(n => n.replace("__sample__", "__extra__")));
  assert.deepEqual(results(on), [["now", "echo: new"]]);
  for (const tick of ticks(chat).slice(1, 3)) assert.ok(tick.promptChecks[0].changes.some(c => c.event === "settings" && c.at.startsWith("tools.")));
  check(chat);
}));

test("an explicit connector switch accepts a previously deferred connector", async () => {
  let available = false;
  await wireChat({
    configure: connectors(() => [{ ...server("extra"), enabled: available }]),
    answer: (body, n) => signed(body, n === 1 ? use("first") : text()),
  }, async chat => {
    const initial = await chat.send("first");
    assert.ok(!initial.tools.some(t => t.name === "mcp__extra__echo"));
    available = true;
    await chat.restart();
    assert.deepEqual((await chat.send("again")).tools, initial.tools);
    const after = await chat.send("enable", { settingsPatch: { plugins: { mcp: [{ name: "extra", enabled: true }] } }, sendAsIs: true });
    assert.ok(after.tools.some(t => t.name === "mcp__extra__echo"));
    check(chat);
  });
});

for (const spare of [true, false]) test("declared tools still run on demand " + (spare ? "directly and through lookup" : "without an earlier lookup tool"), async () => {
  let load = "core";
  await wireChat({
    configure: connectors(() => [server("sample", load), ...(spare ? [server("spare", "on-demand")] : [])]),
    answer: (b, n) => n === 2 ? signed(b,
      use("direct", "mcp__sample__echo", { text: "one" }),
      use("alias", "mcp__sample__odd_name_v2", {}),
      ...(spare ? [use("lookup", "mcp", { action: "call", tool: "echo", server: "sample", args: { text: "two" } })] : []),
    ) : signed(b, text()),
  }, async chat => {
    const first = await chat.send("one");
    assert.equal(first.tools.some(t => t.name === "mcp"), spare);
    load = "on-demand";
    await chat.restart();
    const b = await chat.send("two");
    assert.deepEqual(b.tools, first.tools);
    const answers = results(b);
    assert.deepEqual(answers[0], ["direct", "echo: one"]);
    assert.deepEqual(answers[1], ["alias", "odd ok"]);
    if (spare) assert.deepEqual(answers[2], ["lookup", "echo: two"]);
    const notice = JSON.stringify(chat.rounds[1].messages.at(-1));
    assert.doesNotMatch(notice, /Unavailable now: mcp__sample|MCP servers changed/);
    assert.match(notice, /Still callable under the original names: mcp__sample/);
    check(chat);
  });
});

for (const change of ["unchanged", "renamed", "on-demand"]) test("a restarted permission answer runs only its original connector tool, " + change, async () => {
  const name = "mcp__sample__old_call";
  let sample = server("sample", "core", "old_call");
  await wireChat({
    settings: { loop: { permissions: "edit", rules: [{ tool: name, pattern: "*", verdict: "ask" }] } },
    configure: connectors(() => [sample]),
    answer: (b, n) => signed(b, n === 1 ? use("pending", name, { text: "approved" }) : text()),
  }, async chat => {
    await chat.send("ask first");
    assert.equal(chat.archive.getChain(chat.id).meta.paused.kind, "permission");
    if (change === "renamed") sample = server("sample", "core", "old.call");
    if (change === "on-demand") sample.load = "on-demand";
    await chat.restart();
    const b = await chat.send("/allow");
    if (change === "renamed") {
      assert.match(results(b)[0][1], /no longer available/);
      assert.doesNotMatch(JSON.stringify(b), /echo: approved/);
    } else assert.deepEqual(results(b), [["pending", "echo: approved"]]);
    check(chat);
  });
});
test("a queued connector call cannot turn into another tool's alias during a pause", async () => {
  let echo = "old_call";
  await wireChat({
    configure: connectors(() => [server("sample", "core", echo)]),
    answer: (b, n) => n === 1 ? signed(b,
      use("ask", "ask", { question: "Ready?" }),
      use("queued", "mcp__sample__old_call", { text: "waiting" }),
    ) : signed(b, text()),
  }, async chat => {
    await chat.send("check");
    const { paused } = chat.archive.getChain(chat.id).meta;
    assert.equal(paused.kind, "ask");
    assert.equal(paused.remaining[0].id, "queued");
    echo = "old.call";
    await chat.restart();
    const b = await chat.send("yes", { settingsPatch: { loop: { tools: { write: false } } }, sendAsIs: true });
    assert.match(results(b).find(([id]) => id === "queued")[1], /no longer available/);
    assert.doesNotMatch(JSON.stringify(b), /echo: waiting/);
    check(chat);
  });
});

test("disabling the connector while permission waits refuses the old request", async () => {
  await wireChat({
    configure: connectors(() => [server("sample")]),
    settings: { loop: { permissions: "edit", rules: [{ tool: "mcp__sample__echo", pattern: "*", verdict: "ask" }] } },
    answer: (b, n) => signed(b, n === 1 ? use("pending", "mcp__sample__echo", { text: "waiting" }) : text()),
  }, async chat => {
    await chat.send("check");
    assert.equal(chat.archive.getChain(chat.id).meta.paused.kind, "permission");
    const b = await chat.send("/allow", { settingsPatch: { plugins: { mcp: [{ name: "sample", enabled: false }] } }, sendAsIs: true });
    assert.equal(b.messages.at(-1).content[0].is_error, true);
    assert.doesNotMatch(JSON.stringify(b), /echo: waiting/);
    check(chat);
  });
});

test("a global connector replacement cannot announce a tool list the request did not send", async () => {
  let service = "sample";
  await wireChat({
    configure: connectors(() => [server(service)]),
    answer: (b, n) => signed(b, n === 2 ? use("old", "mcp__sample__echo", { text: "gone" }) : text()),
  }, async chat => {
    const first = await chat.send("first");
    service = "other";
    await chat.restart();
    const second = await chat.send("next");
    assert.deepEqual(second.tools, first.tools);
    const note = JSON.stringify(chat.rounds[1].messages.at(-1));
    assert.doesNotMatch(note, /MCP servers changed since your last turn|offered from this turn/);
    assert.match(note, /Unavailable now: mcp__sample__echo/);
    assert.match(note, /New for the next tool list: mcp__other__echo/);
    assert.match(results(second)[0][1], /no longer available/);
    const rec = chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf);
    assert.ok(!rec.changes.some(x => x.includes("newest message carries the note in this request alone")));
    check(chat);
  });
});

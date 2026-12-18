// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { promptChoice } from "../src/app/agent/warm-prefix.js";
import { sha256 } from "../src/core/hash.js";
import { wireChat, invalidAt, text, use, signed, reply, ticks } from "./helpers/loop-wire.js";
import { NODE } from "./helpers/runtime.js";

for (const kind of ["ask", "permission"]) for (const active of [false, true])
test("the resumed reader follows an explicit " + (active ? "unset" : "selection") + " at a " + kind + " pause", () => wireChat({
  strict: true, settings: { loop: { permissions: "edit", ...(active && { readerModel: "brain-reader" }) } },
  answer: (body, n) => signed(body, n !== 1 ? text() : kind === "ask"
    ? use("ask", "ask", { question: "Proceed?" }) : use("permission", "bash", { command: 'node -e "console.log(42)"' })),
}, async chat => {
  const offered = body => body.tools.some(t => t.name === "delegate_read");
  assert.equal(offered(await chat.send("start")), active);
  assert.equal(chat.archive.getChain(chat.id).meta.paused?.kind, kind);
  const edit = active ? { unset: ["loop.readerModel"] } : { patch: { loop: { readerModel: "brain-reader" } } };
  assert.equal((await chat.app.api(chat.api + "/settings", { method: "PATCH", body: edit })).status, 200);
  if (kind === "ask") await chat.restart();
  const resumed = await chat.send("no", { sendAsIs: true });
  const next = await chat.send("continue");
  assert.deepEqual([offered(resumed), offered(next)], [!active, !active]);
  assert.deepEqual(chat.app.app.usage.records.flatMap(r => (r.promptRewrites || []).map(w => w.event)), ["settings"]);
}));

test("a chat can reselect the held reader while paused with another default", async () => {
  let reader = "brain-first";
  await wireChat({
    strict: true,
    configure: cfg => { cfg.agentLoop.readerModel = reader; },
    answer: (body, n) => signed(body, n === 1 ? text() : use("ask" + n, "ask", { question: "Proceed?" })),
  }, async chat => {
    await chat.send("first");
    const pinned = chat.archive.getChain(chat.id).meta.loopPrefix;
    reader = "brain-second";
    await chat.restart();
    await chat.send("ask");
    assert.equal(chat.archive.getChain(chat.id).meta.paused?.readerModel, reader);
    assert.equal(chat.archive.getChain(chat.id).meta.loopPrefix.values["loop.readerModel"], pinned.values["loop.readerModel"]);
    const edit = { patch: { loop: { readerModel: "brain-first" } } };
    assert.equal((await chat.app.api(chat.api + "/settings", { method: "PATCH", body: edit })).status, 200);
    await chat.send("yes");
    assert.equal(chat.archive.getChain(chat.id).meta.paused?.readerModel, "brain-first");
  });
});

test("a reader default changed during a pause does not release held tools", async () => {
  let enabled = false;
  await wireChat({
    strict: true,
    configure: cfg => { if (enabled) cfg.agentLoop.readerModel = "brain-reader"; },
    answer: (body, n) => signed(body, n === 1 ? use("ask", "ask", { question: "Continue?" }) : text()),
  }, async chat => {
    const first = await chat.send("ask");
    assert.ok(!first.tools.some(t => t.name === "delegate_read"));
    enabled = true;
    await chat.restart();
    const resumed = await chat.send("yes");
    assert.deepEqual(resumed.tools, first.tools);
    assert.doesNotMatch(JSON.stringify(resumed.messages), /current tools and permissions|delegate_read/);
    assert.deepEqual((await chat.send("continue")).tools, first.tools);
  });
});

test("a Reviewer edit between turns leaves the warm tool list alone and tells the model once", () => wireChat({}, async chat => {
  const change = async may => {
    const set = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may } });
    assert.equal(set.status, 200);
    return chat.send("check " + may);
  };
  const before = await change("copy");
  const after = await change("read");
  const changed = after.tools.flatMap((t, i) => JSON.stringify(t) === JSON.stringify(before.tools[i]) ? [] : [t.name]);
  assert.deepEqual(changed, []);
  assert.deepEqual(after.system, before.system);
  assert.match(JSON.stringify(after.messages.at(-1)), /reviewer/i);
  const next = await chat.send("go on");
  assert.doesNotMatch(JSON.stringify(next.messages.at(-1)), /reviewer/i);
  assert.deepEqual(next.tools, before.tools);
  assert.deepEqual(ticks(chat).flatMap(r => r.promptChecks || []).filter(c => c.unexplained), []);
  const restricted = await chat.send("review only", { settingsPatch: { loop: { permissions: "read-only" } } });
  assert.deepEqual(restricted.tools, before.tools, "a permission check alone does not rewrite descriptions");
  const edited = await chat.send("continue without the shell", { settingsPatch: { loop: { tools: { bash: false } } }, sendAsIs: true });
  assert.ok(before.tools.some(t => t.name === "bash"));
  assert.ok(!edited.tools.some(t => t.name === "bash"));
  assert.deepEqual(ticks(chat).at(-1).promptChecks.map(c => c.unexplained), [0]);
}));

test("a tool disabled in global defaults stays in the warm description but cannot run, including after restart", () => {
  let disabled = false;
  return wireChat({
    configure: cfg => { if (disabled) cfg.sessions = { ...cfg.sessions, defaults: { loop: { tools: { write: false } } } }; },
    answer: (body, n) => n === 2 ? signed(body, use("blocked", "write", { path: "a.txt", content: "replaced" })) : signed(body, text()),
  }, async chat => {
    const before = await chat.send("start");
    assert.ok(before.tools.some(t => t.name === "write"));
    disabled = true;
    await chat.restart();
    const preview = await chat.app.app.sessions.preview(chat.id, {});
    assert.deepEqual(preview.current.printChanged, [], "the warm prefix does not need a rewrite");
    const { loopPrefix } = chat.archive.getChain(chat.id).meta;
    chat.archive.mergeMeta(chat.id, { loopPrefix: { ...loopPrefix, remoteAccess: "fenced" } });
    const changed = await chat.app.app.sessions.preview(chat.id, {});
    assert.ok(changed.current.printChanged.length, "a different machine grant releases the old tool list");
    chat.archive.mergeMeta(chat.id, { loopPrefix });
    const result = await chat.send("make a change");
    const asked = chat.rounds[1];
    assert.deepEqual(asked.tools, before.tools);
    assert.deepEqual(asked.system, before.system);
    assert.match(JSON.stringify(asked.messages.at(-1)), /Unavailable now: write/);
    assert.match(JSON.stringify(result.messages.at(-1)), /not available/);
    assert.equal(readFileSync(join(chat.root, "a.txt"), "utf8"), "alpha");
    await chat.restart();
    const next = await chat.send("one more");
    assert.deepEqual(next.tools, before.tools);
    assert.doesNotMatch(JSON.stringify(next.messages.at(-1)), /Unavailable now/);
    assert.deepEqual(ticks(chat).flatMap(r => r.promptChecks || []).filter(c => c.unexplained), []);
  });
});

test("only a switch for the newly available tool releases its deferred description", async () => {
  let enabled = false;
  await wireChat({
    configure: cfg => { cfg.sessions = { ...cfg.sessions, defaults: { loop: { tools: { write: enabled } } } }; },
    answer: (body, n) => signed(body, n === 1 ? use("initial") : text()),
  }, async chat => {
    const change = tools => chat.send("continue", { settingsPatch: { loop: { tools } }, sendAsIs: true });
    const before = await chat.send("start");
    assert.ok(!before.tools.some(t => t.name === "write"));
    enabled = true;
    await chat.restart();
    assert.deepEqual((await chat.send("next")).tools, before.tools);
    assert.deepEqual((await change({ read: true })).tools, before.tools);
    await chat.restart();
    const after = await change({ write: true });
    assert.ok(after.tools.some(t => t.name === "write"));
    assert.equal(invalidAt(after), -1);
    const [check] = ticks(chat).at(-1).promptChecks;
    assert.equal(check.unexplained, 0);
    assert.ok(check.changes.some(c => c.event === "settings" && c.at.startsWith("tools.")));
  });
});

for (const change of ["another tool", "fenced memory", "browser back", "web_search", "delegate_read", "space", "Space created", "write"])
test("the update question agrees with the tool list after " + change, async () => {
  let enabled = false;
  await wireChat({
    strict: true,
    configure: cfg => { cfg.sessions = { ...cfg.sessions, defaults: { plugins: { web: { search: false } }, loop: { tools: { write: enabled } } } }; },
  }, async chat => {
    const fence = () => {
      if (change !== "fenced memory") return;
      const fenced = chat.archive.fenced.bind(chat.archive);
      chat.archive.fenced = id => id === chat.id || fenced(id);
    };
    fence();
    const first = await chat.send("first");
    assert.ok(!first.tools.some(t => t.name === "write"));
    const name = change === "Space created" ? "space" : change;
    if (["delegate_read", "web_search", "space"].includes(name)) assert.ok(!first.tools.some(t => t.name === name));
    enabled = true;
    await chat.restart();
    fence();
    if (change === "Space created") {
      const project = chat.archive.getChain(chat.id).project_id;
      assert.equal((await chat.app.api("/api/space/" + project, { method: "POST" })).status, 200);
    }
    const patch = async patch => {
      const result = await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch } });
      assert.equal(result.status, 200);
    };
    if (change === "browser back") {
      await patch({ plugins: { browser: false } });
      await patch({ plugins: { browser: true } });
    } else if (change === "delegate_read" || change === "web_search") {
      await patch({ loop: { tools: { [change]: false } } });
    } else if (change !== "fenced memory") {
      await patch({ loop: { tools: { [name === "write" || name === "space" ? name : "read"]: true } } });
    }
    const preview = await chat.app.app.sessions.preview(chat.id, {});
    const released = change === "write" || change === "Space created";
    assert.deepEqual(preview.current.printChanged, released ? ["tools switched on: write"] : []);
    const request = await chat.send("continue", { sendAsIs: released });
    assert.equal(request.tools.some(t => t.name === "write"), released);
    if (name === "space") assert.equal(request.tools.some(t => t.name === "space"), released);
    if (!released) assert.deepEqual(request.tools, first.tools);
    assert.deepEqual(ticks(chat).at(-1).promptChecks[0].changes.some(c => c.event === "settings"), released);
  });
});

test("the preview and the loop both ignore a compaction record outside the visible history", () => wireChat({}, async chat => {
  const before = await chat.send("start");
  chat.archive.addCompaction(chat.id, { fromTurn: 1, toTurn: 1, summaryText: null, method: "fold", window: "harness", detail: { door: "now" } });
  const r = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may: "copy" } });
  assert.equal(r.status, 200);
  const preview = await chat.app.app.sessions.preview(chat.id, {});
  assert.deepEqual(preview.current.printChanged, []);
  const after = await chat.send("continue");
  assert.deepEqual(after.tools, before.tools, "an inactive row did not adopt new tools");
  assert.equal(chat.archive.getChain(chat.id).meta.loopPrefix.head, 0);
}));

test("a fork sharing the parent's warm descriptions cannot use a disabled tool", async () => {
  let disabled = false;
  let attempted = false;
  let result;
  await wireChat({
    configure: cfg => {
      if (!disabled) return;
      cfg.memory.autopilot.tools = false;
      cfg.sessions = { ...cfg.sessions, defaults: { loop: { tools: { write: false } } } };
    },
    answer: (body, n) => {
      const { messages } = body;
      if (n === 2) return signed(body, use("fork", "agent", {
        run_in_background: false, description: "Test the copy", prompt: "Check the test file.", context: "fork",
      }));
      if (JSON.stringify(messages).includes("from here on you are a sub-agent")) {
        if (!attempted) {
          attempted = true;
          return signed(body, use("disabled", "write", { path: "a.txt", content: "changed" }));
        }
        result = messages.at(-1).content.find?.(b => b.tool_use_id === "disabled");
      }
      return signed(body, text());
    },
  }, async chat => {
    const first = await chat.send("start");
    disabled = true;
    await chat.restart();
    await chat.send("check again");
    assert.ok(attempted, "the fork attempted the call");
    assert.deepEqual(chat.rounds[2].tools, first.tools);
    assert.match(JSON.stringify(result), /not available/);
    assert.equal(readFileSync(join(chat.root, "a.txt"), "utf8"), "alpha");
  });
});

test("/btw inherits the sent system and tools across an external memory-tools switch", async () => {
  let tools = true;
  await wireChat({
    configure: cfg => { cfg.memory.autopilot.tools = tools; },
    answer: (body, n) => signed(body, n === 3 ? use("read") : text()),
  }, async chat => {
    const first = await chat.send("start");
    assert.ok(first.tools.some(t => t.name.endsWith("memory_search")));
    tools = false;
    await chat.restart();
    await chat.send("next");
    const main = await chat.send("check", { settingsPatch: { model: { name: "brain-model" } }, sendAsIs: true });
    assert.equal(JSON.stringify(main.tools) === JSON.stringify(first.tools), true, "an unrelated edit keeps the accepted tools");
    const answer = await chat.app.api(chat.api + "/btw", { method: "POST", body: { prompt: "aside" } });
    assert.equal(answer.status, 200, await answer.clone().text());
    const side = chat.rounds.at(-1);
    assert.notEqual(side, main);
    assert.equal(JSON.stringify(side.tools) === JSON.stringify(main.tools), true, "same tool list on the fork");
    assert.equal(JSON.stringify(side.system) === JSON.stringify(main.system), true, "same system on the fork");
    assert.equal(invalidAt(side), -1);
  });
});

test("memory tools keep their warm descriptions but respect an external opt-out", async () => {
  let enabled = true;
  let recall = "";
  await wireChat({
    configure: cfg => { cfg.memory.autopilot.tools = enabled; },
    answer: (body, n) => n === 2 ? signed(body, use("recall", recall, { query: "project" })) : signed(body, text()),
  }, async chat => {
    const first = await chat.send("start");
    recall = first.tools.find(t => t.name.endsWith("memory_search"))?.name;
    assert.ok(recall);
    enabled = false;
    await chat.restart();
    const last = await chat.send("look for an answer");
    assert.deepEqual(last.tools.map(t => t.name), first.tools.map(t => t.name));
    assert.match(JSON.stringify(last.messages.at(-1)), /memory.+(off|unavailable|disabled|not available)/i);
    assert.deepEqual(ticks(chat).flatMap(r => r.promptChecks || []).filter(c => c.unexplained), []);
  });
});

test("a connector cannot redirect a saved tool name to a different command on reconnect", async () => {
  const fixture = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));
  let tool = "old.call";
  const name = "mcp__sample__old_call";
  await wireChat({
    configure: cfg => {
      const server = { name: "sample", command: NODE, args: [fixture, "--echo-name", tool], load: "core" };
      const lazy = { ...server, name: "spare", load: "on-demand" };
      cfg.sessions = { ...cfg.sessions, defaults: { plugins: { mcp: [server, lazy] } } };
    },
    answer: (body, n) => n === 2 ? signed(body,
      use("renamed", name, { text: "wrong command" }),
      use("door", "mcp", { action: "call", tool: name, args: { text: "wrong command" } }),
      use("short", "mcp", { action: "call", tool: "sample__old_call", args: { text: "wrong command" } }),
    ) : signed(body, text()),
  }, async chat => {
    const before = await chat.send("start");
    assert.ok(before.tools.some(t => t.name === name), JSON.stringify(before.tools.filter(t => t.name.startsWith("mcp__")).map(t => t.name)));
    tool = "old+call";
    await chat.restart();
    const after = await chat.send("use the saved name");
    assert.deepEqual(after.tools, before.tools);
    assert.deepEqual(after.messages.at(-1).content.map(b => b.tool_use_id), ["renamed", "door", "short"]);
    assert.doesNotMatch(JSON.stringify(after.messages.at(-1)), /echo: wrong command/);
    for (const b of after.messages.at(-1).content) assert.match(JSON.stringify(b), /no longer available/);
  });
});

test("an accepted round still completes if its tool list cannot be saved", () => wireChat({}, async chat => {
  const archive = chat.archive;
  const save = archive.keepLoopPrefix.bind(archive);
  let attempts = 0;
  archive.keepLoopPrefix = () => {
    attempts++;
    throw new Error("simulated failure");
  };
  try {
    await chat.send("answer once");
  } finally {
    archive.keepLoopPrefix = save;
  }
  assert.equal(attempts, 1);
  assert.equal(chat.rounds.length, 1);
  const next = await chat.send("continue");
  assert.ok(JSON.stringify(next.messages).includes("answer once"));
  assert.ok(archive.getChain(chat.id).meta.loopPrefix.hash);
}));

for (const fault of ["lost", "corrupt"]) test("a " + fault + " tool list discloses the affected prompt and saves the new descriptions once", () => wireChat({}, async chat => {
  const change = async may => {
    const set = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may } });
    assert.equal(set.status, 200);
  };
  await change("copy");
  await chat.send("start");
  const archive = chat.archive;
  const pin = archive.getChain(chat.id).meta.loopPrefix;
  const read = archive.readLoopPrefix.bind(archive);
  archive.readLoopPrefix = (id, hash) => {
    if (hash !== pin.hash) return read(id, hash);
    if (fault === "lost") return null;
    return { ...read(id, hash), system: "modified in storage" };
  };
  let changed;
  try {
    await change("read");
    changed = await chat.send("read");
  } finally {
    archive.readLoopPrefix = read;
  }
  const check = ticks(chat).at(-1).promptChecks[0];
  // Reviewer's level is said in the system's list of who the agent tool launches (a18b), never in the tools.
  assert.match(check.changes[0].at, /^system\./);
  assert.equal(check.changes[0].event, "prefix missing");
  const rows = chat.app.app.usage.byId.get(ticks(chat).at(-1).agentOf).promptRewrites;
  assert.deepEqual(rows.map(r => r.event), ["prefix missing"]);
  assert.ok(!JSON.stringify(changed.system).includes("modified in storage"));
  assert.match(JSON.stringify(changed.messages.at(-1)), /could not restore/i);
  assert.notEqual(archive.getChain(chat.id).meta.loopPrefix.hash, pin.hash);
  const after = await chat.send("continue");
  assert.deepEqual(after.tools, changed.tools);
  assert.doesNotMatch(JSON.stringify(after.messages.at(-1)), /could not restore/i);
}));

for (const action of ["same value", "change back", "inherit on", "inherit off", "project on", "project off"])
test("pending defaults survive unchanged chat settings and explain fork resets, " + action, async () => {
  let update = false;
  const fork = action.startsWith("inherit") || action.startsWith("project");
  const reset = action.endsWith(" off");
  await wireChat({
    strict: true,
    settings: fork ? { subagents: { parallelize: true } } : {},
    configure: cfg => {
      if (action.startsWith("project"))
        cfg.sessions = { ...cfg.sessions, defaults: { model: { thinking: { keepInHistory: true } } } };
      if (update) cfg.agentLoop.systemPrompt = "pending instructions";
      if (action.endsWith(" on")) cfg.experimental = { ...cfg.experimental, parallelizeTasks: true };
    },
    answer: (body, n) => signed(body, n === 1 ? use("check") : text()),
  }, async chat => {
    const first = await chat.send("first");
    const pin = id => chat.archive.getChain(id).meta.loopPrefix;
    update = true;
    await chat.restart();
    const held = await chat.send("wait");
    assert.equal(JSON.stringify(held.system) === JSON.stringify(first.system), true);
    let id = chat.id;
    if (fork) {
      const result = await chat.app.api(chat.api + "/fork", { method: "POST", body: { atTurn: 2, settings: action.split(" ")[0] } });
      assert.equal(result.status, 200);
      id = (await result.json()).chainId;
      assert.equal(chat.archive.chainSettings(id)?.subagents?.parallelize, undefined);
    } else {
      for (const browser of action === "same value" ? [true] : [false, true]) {
        const result = await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch: { plugins: { browser } } } });
        assert.equal(result.status, 200);
      }
    }
    await chat.restart();
    const n = chat.rounds.length;
    const result = await chat.app.api("/api/sessions/" + id + "/turns", { method: "POST", body: { content: "continue", stream: false } });
    assert.equal(result.status, 200);
    const next = chat.rounds[n];
    assert.equal(JSON.stringify(next.system).includes("pending instructions"), reset);
    assert.equal(JSON.stringify(next.system) === JSON.stringify(first.system), !reset);
    assert.equal(invalidAt(next), -1);
    assert.equal(next.messages.some(m => m.content.some?.(b => b.type === "thinking")), !reset);
    const rows = () => chat.app.app.usage.records.flatMap(r => r.promptRewrites || []).map(r => [r.event, r.removed, r.changed]);
    assert.deepEqual(rows(), reset ? [["fork settings", 1, "system.0"]] : []);
    assert.equal(pin(id).choice.settings, promptChoice(chat.archive.chainSettings(id)).settings);
    const again = await chat.send("continue in the original chat");
    assert.equal(JSON.stringify(again.system) === JSON.stringify(first.system), true);
    assert.equal(rows().length, Number(reset));
  });
});

test("an edit while a request is in flight survives acceptance of the older choice", async () => {
  let edit;
  await wireChat({
    strict: true,
    answer: (body, n) => {
      if (n === 2) edit();
      return signed(body, text());
    },
  }, async chat => {
    const browser = body => body.tools.some(t => t.name === "browser");
    const first = await chat.send("first");
    assert.ok(browser(first));
    edit = () => {
      const result = chat.app.app.memory.patchSessionSettings(chat.id, { patch: { plugins: { browser: true } } });
      assert.deepEqual(result.errors, []);
    };
    const second = await chat.send("turn it off", { settingsPatch: { plugins: { browser: false } }, sendAsIs: true });
    assert.equal(browser(second), false);
    assert.equal(chat.archive.chainSettings(chat.id).plugins.browser, true);
    const third = await chat.send("continue", { sendAsIs: true });
    assert.ok(browser(third));
    assert.deepEqual(ticks(chat).at(-1).promptChecks[0].changes.map(c => [c.at.split(".")[0], c.event]), [
      ["tools", "settings"], ["system", "settings"],
    ]);
  });
});

test("a change to the global system prompt waits for a chat edit", () => wireChat({}, async chat => {
  const before = await chat.send("start");
  const { config } = await (await chat.app.api("/api/state")).json();
  const update = await chat.app.api("/api/config", { method: "PUT", body: {
    ...config, agentLoop: { ...config.agentLoop, systemPrompt: "fresh-system-example" },
  } });
  assert.equal(update.status, 200);
  const pinned = await chat.send("same chat");
  assert.deepEqual(pinned.system, before.system);
  assert.match(JSON.stringify(pinned.messages.at(-1)), /fresh-system-example/);
  const edited = await chat.send("change the tools", { settingsPatch: { loop: { tools: { bash: false } } }, sendAsIs: true });
  assert.match(JSON.stringify(edited.system), /fresh-system-example/);
  assert.deepEqual(ticks(chat).at(-1).promptChecks[0].changes.map(c => c.event), ["settings", "settings"]);
}));

test("a global briefing switch leaves the warm system alone, even across a later unrelated chat edit", async () => {
  let briefing = true;
  await wireChat({
    configure: cfg => { cfg.sessions = { ...cfg.sessions, defaults: { memory: { briefing } } }; },
    answer: (body, n) => signed(body, n === 1 ? use("initial") : text()),
  }, async chat => {
    const before = await chat.send("start");
    assert.ok(JSON.stringify(before.system).includes("filament-memory"));
    briefing = false;
    await chat.restart();
    const after = await chat.send("second");
    const edited = await chat.send("change reply length", { settingsPatch: { model: { maxTokens: 8000 } }, sendAsIs: true });
    for (const body of [after, edited]) {
      assert.equal(JSON.stringify(body.system) === JSON.stringify(before.system), true);
      assert.equal(invalidAt(body), -1);
    }
    assert.ok(ticks(chat).flatMap(r => r.promptChecks).every(c => !c.unexplained));
  });
});

test("clearing a window chosen at the next step restores the standard window once", async () => {
  let change = async () => {};
  await wireChat({
    strict: true,
    configure(cfg) { cfg.upstreams[0].pricing["brain-model"].windows = [100_000, 200_000]; },
    async answer(body, n) {
      if (n === 2) {
        await change();
        return signed(body, use("step"));
      }
      return signed(body, text());
    },
  }, async chat => {
    change = async () => {
      const patch = { model: { window: 100_000 } };
      assert.equal((await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { patch } })).status, 200);
      const pending = (await (await chat.app.api(chat.api + "/switch")).json()).switch.pending;
      assert.deepEqual(pending.changed, ["window"]);
      assert.equal((await chat.app.api(chat.api + "/switch", { method: "POST", body: { when: "step", id: pending.id } })).status, 200);
    };
    const window = body => JSON.stringify(body.system).match(/context window ([\d,]+) tokens/)?.[1];
    assert.equal(window(await chat.send("first")), "200,000");
    assert.equal(window(await chat.send("second")), "100,000");
    assert.equal(window(chat.rounds[1]), "200,000");
    assert.equal(chat.archive.getChain(chat.id).meta.loopPrefix.choice.window, 100_000);
    await chat.restart();
    const unset = await chat.app.api(chat.api + "/settings", { method: "PATCH", body: { unset: ["model.window"] } });
    assert.equal(unset.status, 200);
    assert.equal(window(await chat.send("third", { sendAsIs: true })), "200,000");
    assert.equal(window(await chat.send("fourth")), "200,000");
    assert.deepEqual(chat.app.app.usage.records.flatMap(r => (r.promptRewrites || []).map(w => w.event)), ["settings"]);
  });
});

for (const [name, model] of [["reply limit", { maxTokens: 8000 }], ["effort", { effort: "low" }], ["standard window", { window: 200_000 }]]) {
  test("a global briefing change and a " + name + " edit before the same request keep its prefix", async () => {
    let briefing = true;
    await wireChat({
      strict: true,
      configure: cfg => {
        cfg.sessions = { ...cfg.sessions, defaults: { memory: { briefing } } };
        cfg.upstreams[0].pricing["brain-model"].windows = [100_000, 200_000];
      },
      answer: (body, n) => signed(body, n === 1 ? use("initial") : text()),
    }, async chat => {
      const before = await chat.send("start");
      briefing = false;
      await chat.restart();
      const after = await chat.send("second", { settingsPatch: { model }, sendAsIs: true });
      assert.ok(JSON.stringify(after.system) === JSON.stringify(before.system), "an unrelated edit released a held global change");
      assert.ok(after.messages[1].content.some(b => b.type === "thinking"));
      assert.deepEqual(ticks(chat).at(-1).promptChecks[0].changes.filter(c => c.event === "settings"), []);
    });
  });
}

for (const load of ["on-demand", "core"]) test("choosing a held " + load + " connector in the chat takes it once", async () => {
  let enabled = false;
  const server = { name: "extra", command: NODE,
    args: [fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url)), "--echo-name", "echo"], load };
  await wireChat({
    strict: true,
    configure: cfg => { cfg.sessions = { ...cfg.sessions, defaults: { plugins: { mcp: [{ ...server, enabled }] } } }; },
    answer: (body, n) => signed(body, n === 1 ? use("first") : text()),
  }, async chat => {
    const names = b => b.tools.map(t => t.name).filter(n => n === "mcp" || n.startsWith("mcp__"));
    const before = await chat.send("start");
    enabled = true;
    await chat.restart();
    const held = await chat.send("second");
    assert.deepEqual(names(held), names(before));
    const after = await chat.send("choose", { settingsPatch: { plugins: { mcp: [{ name: "extra", enabled: true }] } }, sendAsIs: true });
    assert.ok(names(after).length > names(before).length);
    assert.match(JSON.stringify(after.system), /extra/);
    const next = await chat.send("next");
    assert.deepEqual(names(next), names(after));
    assert.deepEqual(ticks(chat).map(t => t.promptChecks[0].changes.some(c => c.event === "settings")), [false, true, false]);
  });
});

test("the chat's briefing setting changes the system once and names the change", () => wireChat({
  answer: (body, n) => signed(body, n === 1 ? use("initial") : text()),
}, async chat => {
  const before = await chat.send("start");
  const off = await chat.send("disable the briefing", { settingsPatch: { memory: { briefing: false } }, sendAsIs: true });
  const next = await chat.send("next");
  const carries = body => /filament-memory kind="briefing"/.test(typeof body.system === "string" ? body.system : body.system.map(b => b.text).join("\n"));
  assert.ok(carries(before));
  assert.equal(carries(off), false);
  assert.equal(invalidAt(off), -1);
  assert.equal(JSON.stringify(next.system) === JSON.stringify(off.system), true);
  const checks = ticks(chat).flatMap(r => r.promptChecks);
  assert.deepEqual(checks.flatMap(c => c.changes.filter(x => x.at.startsWith("system.")).map(x => x.event)), ["settings"]);
  assert.ok(checks.every(c => !c.unexplained));
}));

for (const answering of [false, true])
test("a mid-turn fold records the rebuilt positions" + (answering ? " while answering a question" : ""), () => wireChat({
  strict: true,
  settings: { context: { compaction: { method: "fold", instantTokens: 0, mode: "auto", thresholdPercent: 50 } } },
  configure: cfg => { cfg.upstreams[0].pricing["brain-model"].contextTokens = 81_000; },
  answer: body => {
    const last = body.messages.at(-1).content;
    const result = last?.find?.(b => b.type === "tool_result");
    if (result?.tool_use_id === "ask") return signed(body, use("read-three", "read", { path: "three.txt" }));
    if (result) return signed(body, text());
    if (JSON.stringify(last).includes("ask now")) return signed(body, use("ask", "ask", { question: "Continue?" }));
    const file = /read (one|two|three)\.txt/.exec(JSON.stringify(last))?.[1];
    return signed(body, file ? use("read-" + file, "read", { path: file + ".txt" }) : text());
  },
}, async chat => {
  for (const name of ["one", "two", "three"])
    writeFileSync(join(chat.root, name + ".txt"), Array.from({ length: 2400 }, (_, i) => name + " line " + i + ": some words to read").join("\n"));
  await chat.send("read one.txt");
  await chat.send("read two.txt");
  if (answering) {
    await chat.send("ask now");
    assert.equal(chat.archive.getChain(chat.id).meta.paused?.kind, "ask");
  }
  assert.equal(chat.archive.getCompactions(chat.id).length, 0);
  const boundary = await chat.send(answering ? "yes" : "read three.txt");
  const head = chat.archive.getCompactions(chat.id).at(-1);
  assert.equal(head?.method, "fold");
  const pin = () => chat.archive.lastPrompt(chat.id, "harness");
  const cuts = pin().cuts;
  assert.equal(pin().head, head.id);
  const next = await chat.send("continue");
  assert.equal(pin().head, head.id);
  assert.equal(invalidAt(boundary), -1);
  assert.equal(invalidAt(next), -1);
  assert.deepEqual(cuts, pin().cuts.slice(0, -1));
}));

for (const mode of ["retry", "fold", "summary", "fold with excluded client", "instructions", "first briefing", "deferred briefing", "summary tools", "changed agents", "window change"]) {
  test("one briefing and instruction set across a warm " + mode, async () => {
    let file = "";
    let step = 0;
    let failed, retry, summary, changeWindow;
    let memory = true;
    const instructions = mode === "instructions" || mode === "retry";
    const excluded = mode === "fold with excluded client";
    await wireChat({
      strict: true,
      settings: {
        ...(instructions && { instructions: { files: ["AGENTS.md"], userFiles: [] } }),
        context: { compaction: { method: "summary", instantTokens: 0, writer: "session", mode: "auto", thresholdPercent: 50 } },
      },
      configure: cfg => {
        cfg.memory.autopilot.tools = memory;
        if (excluded) cfg.memory.capture = { ...cfg.memory.capture, excludeClients: ["unknown", "node", "undici"] };
        cfg.upstreams[0].pricing["brain-model"].contextTokens = excluded ? 78_000 : 81_000;
        if (mode === "window change") cfg.upstreams[0].pricing["brain-model"].windows = [78_000, 81_000];
      },
      answer: async (body) => {
        const { messages } = body;
        const last = messages.at(-1).content?.find?.(b => b.type === "tool_result");
        step++;
        if (mode === "window change" && file === "three" && step === 1) await changeWindow();
        if (file === "three" && step > 1 && !last) {
          summary = body;
          return mode === "summary" ? reply([text("<summary>\nThese are earlier turns.\n</summary>")]) : reply([text("decline")], "refusal");
        }
        if (mode === "retry" && file === "three" && last?.tool_use_id === "r-three" && !failed) {
          failed = body;
          return { status: 503, json: { type: "error", error: { type: "overloaded_error", message: "simulated overload" } } };
        }
        if (mode === "retry" && failed && last?.tool_use_id === "r-three") retry = body;
        if (file === "three" && last?.tool_use_id === "r-three") return signed(body, use("post"));
        return last ? signed(body, text()) : signed(body, use("r-" + file, "read", { path: file + ".txt" }));
      },
    }, async chat => {
      const { root, id, rounds, send } = chat;
      changeWindow = async () => {
        const { api, app } = chat;
        const patch = { model: { window: 78_000 } };
        assert.equal((await app.api(api + "/settings", { method: "PATCH", body: { patch } })).status, 200);
        const pending = (await (await app.api(api + "/switch")).json()).switch.pending;
        assert.deepEqual(pending.changed, ["window"]);
        assert.equal((await app.api(api + "/switch", { method: "POST", body: { when: "step", id: pending.id } })).status, 200);
      };
      const seed = s => chat.archive.items.add({ projectId: chat.archive.getChain(id).project_id, kind: "rule", origin: "person", status: "confirmed", text: "When reading files use " + s + " mode for all exports." });
      if (mode === "deferred briefing") chat.archive.mergeMeta(id, { briefingSeat: { harness: { head: 0, system: false } } });
      if (mode !== "first briefing") seed("cyan");
      if (instructions) writeFileSync(join(root, "AGENTS.md"), "Keep this instruction in v-one.");
      for (const name of ["one", "two", "three"]) {
        file = name;
        step = 0;
        if (mode === "changed agents" && name !== "two") {
          const r = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may: name === "one" ? "copy" : "read" } });
          assert.equal(r.status, 200);
        }
        if (mode === "summary tools" && name === "three") {
          memory = false;
          await chat.restart();
        }
        if (name === "three") {
          seed("post-fold-omega");
          if (instructions) writeFileSync(join(root, "AGENTS.md"), "Keep this instruction in v-two.");
        }
        writeFileSync(join(root, name + ".txt"), Array.from({ length: 2400 }, (_, i) => name + " line " + i + ": some words to read").join("\n"));
        await send("read " + file + ".txt");
      }
      assert.equal(chat.archive.getCompactions(id).at(-1).method, mode === "summary" ? "summary" : "fold");
      if (mode === "window change") assert.equal(chat.archive.getChain(id).meta.loopPrefix.choice.window, 78_000);
      const boundary = rounds.at(-1);
      if (mode === "deferred briefing") {
        assert.ok(!JSON.stringify(rounds[0].system).includes("filament-memory"));
        // Seated after the standing prompt, in a block of its own, which leaves the standing prompt's mark where it was.
        assert.equal(boundary.system.length, 2);
        assert.deepEqual(boundary.system[0], rounds[0].system[0]);
        assert.match(boundary.system[1].text.slice(0, 48), /^\n\n<filament-memory kind="briefing">/);
      }
      if (mode === "summary tools") {
        assert.ok(summary);
        assert.ok(rounds[0].tools.some(t => t.name.endsWith("memory_search")));
        assert.equal(JSON.stringify(summary.tools) === JSON.stringify(rounds[0].tools), true);
        assert.equal(JSON.stringify(summary.system) === JSON.stringify(rounds[0].system), true);
        assert.equal(invalidAt(summary), -1);
        assert.ok(!boundary.tools.some(t => t.name.endsWith("memory_search")));
      }
      if (mode === "retry") {
        assert.ok(failed && retry);
        assert.ok(JSON.stringify(failed.system).includes("v-two"));
        assert.equal(JSON.stringify(retry.system) === JSON.stringify(failed.system), true, "renewed instructions on the retry");
        assert.equal(JSON.stringify(retry.tools) === JSON.stringify(failed.tools), true);
        assert.equal(invalidAt(boundary), -1);
      }
      const at = rounds.length;
      file = "four";
      await send("read four.txt");
      const next = rounds[at];
      assert.deepEqual(boundary.tools, next.tools);
      if (mode === "changed agents") {
        // Reviewer's level moves the system's list of who the agent tool launches (a18b), never the tools: held while
        // warm, taken at the fold.
        assert.equal(JSON.stringify(boundary.tools), JSON.stringify(rounds[0].tools));
        assert.notEqual(JSON.stringify(boundary.system), JSON.stringify(rounds[0].system));
        assert.ok(ticks(chat).some(r => r.promptChecks?.some(c => c.changes.some(x => x.at.startsWith("system.") && x.event === "compaction"))));
      }
      assert.deepEqual(Object.keys(chat.archive.getChain(id).meta.briefingSeat), ["harness"]);
      assert.equal(JSON.stringify(boundary.system) === JSON.stringify(next.system), true, "the first warm turn after the fold keeps the system sent at the fold");
      assert.equal(JSON.stringify(boundary.system).includes("post-fold-omega"), true);
      if (instructions) assert.equal(JSON.stringify(boundary.system).includes("v-two"), true);
      assert.deepEqual(ticks(chat).flatMap(r => r.promptChecks || []).filter(c => c.unexplained), []);
    });
  });
}


const UPDATED = "Filament was updated: what it tells the agent, or its tools, changed";
// R2/X13: memory's part moved behind the standing prompt. A chat whose last request went out in the layout before
// (memory's part first, one text) writes its history again once, as an update, asked first, its reasoning bound to the
// old prompt left out; a chat with no memory part sends the same bytes, and nothing is said.
for (const briefing of [true, false]) {
  /** The system as the layout before sent it: memory's part, then the standing prompt, one text. @param {any} body */
  const asBefore = body => body.system.length === 2 ? { ...body, system: body.system[1].text.slice(2) + "\n\n" + body.system[0].text } : body;
  test("a chat whose last request went out in the layout before memory's part followed the standing prompt " + (briefing ? "is asked, then written again once as an update" : "with memory off moves nothing"), () => wireChat({
    strict: true,
    ...(!briefing && { settings: { memory: { enabled: false } } }),
    answer: (body, n) => signed(n === 1 ? asBefore(body) : body, text()),
  }, async chat => {
    const { archive, id } = chat;
    const first = await chat.send("one " + "words ".repeat(800));
    assert.equal(first.system.length, briefing ? 2 : 1, "memory's part rides a block of its own after the standing prompt");
    assert.ok(first.system[0].cache_control && !first.system[1]?.cache_control, "the standing prompt holds the system's mark");
    if (briefing) assert.match(first.system[1].text, /^\n\n<filament-memory kind="briefing">/);
    const pin = archive.getChain(id).meta.loopPrefix;
    assert.equal(pin.layout, 2);
    // What the build before kept: its prefix with no layout, the system's bytes as one text, and the request's print.
    const held = archive.readLoopPrefix(id, pin.hash);
    const { layout: _, ...before } = pin;
    archive.mergeMeta(id, { loopPrefix: { ...before, sent: sha256(JSON.stringify([held.request + held.system, [...held.tools, ...held.memory]])) } });
    const old = JSON.stringify({ type: "text", text: held.request + held.system });
    const print = archive.lastPrompt(id, "harness");
    archive.keepPrompt(id, "harness", { ...print, system: { chars: 2 + old.length, blocks: ["system:" + createHash("sha256").update(old).digest("base64url").slice(0, 24)] } });
    assert.deepEqual((await chat.app.app.sessions.preview(id, {})).current.printChanged, briefing ? [UPDATED] : []);
    const asked = await chat.app.api(chat.api + "/turns", { method: "POST", body: { stream: false, content: "two" } });
    if (briefing) {
      assert.equal(asked.status, 409);
      const body = await asked.json();
      const q = body?.errorBody?.resumeQuestion ?? body?.resumeQuestion;
      assert.deepEqual([q?.why, q?.changes], ["changed", [UPDATED]]);
      await chat.send("two", { sendAsIs: true });
    } else assert.equal(asked.status, 200, await asked.text());
    assert.equal(archive.getChain(id).meta.loopPrefix.layout, 2, "the prefix is kept in the layout it went out in");
    await chat.send("three");
    const checks = ticks(chat).flatMap(r => r.promptChecks || []);
    assert.deepEqual(checks.filter(c => c.unexplained), []);
    const changes = checks.slice(1).flatMap(c => c.changes);
    assert.deepEqual([...new Set(changes.filter(c => c.at.startsWith("system")).map(c => c.event))], briefing ? ["update"] : [], JSON.stringify(changes));
    assert.equal(checks.at(-1).changed, 0, "the message after goes on the cache it wrote");
  }));
}

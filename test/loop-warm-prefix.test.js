// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { wireChat, text, use, signed, reply, ticks } from "./helpers/loop-wire.js";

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
    answer: ({ messages }, n) => n === 2 ? signed(messages, use("blocked", "write", { path: "a.txt", content: "replaced" })) : signed(messages, text()),
  }, async chat => {
    const before = await chat.send("start");
    assert.ok(before.tools.some(t => t.name === "write"));
    disabled = true;
    await chat.restart();
    const preview = await chat.app.app.sessions.preview(chat.id, {});
    assert.deepEqual(preview.current.printChanged, [], "the warm prefix does not need a rewrite");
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
    configure: cfg => { if (disabled) cfg.sessions = { ...cfg.sessions, defaults: { loop: { tools: { write: false } } } }; },
    answer: ({ messages }, n) => {
      if (n === 2) return signed(messages, use("fork", "agent", {
        run_in_background: false, description: "Test the copy", prompt: "Check the test file.", context: "fork",
      }));
      if (JSON.stringify(messages).includes("from here on you are a sub-agent")) {
        if (!attempted) {
          attempted = true;
          return signed(messages, use("disabled", "write", { path: "a.txt", content: "changed" }));
        }
        result = messages.at(-1).content.find?.(b => b.tool_use_id === "disabled");
      }
      return signed(messages, text());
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

test("memory tools keep their warm descriptions but respect an external opt-out", async () => {
  let enabled = true;
  let recall = "";
  await wireChat({
    configure: cfg => { cfg.memory.autopilot.tools = enabled; },
    answer: ({ messages }, n) => n === 2 ? signed(messages, use("recall", recall, { query: "project" })) : signed(messages, text()),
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
      const server = { name: "sample", command: process.versions.electron ? "node" : process.execPath, args: [fixture, "--echo-name", tool], load: "core" };
      const lazy = { ...server, name: "spare", load: "on-demand" };
      cfg.sessions = { ...cfg.sessions, defaults: { plugins: { mcp: [server, lazy] } } };
    },
    answer: ({ messages }, n) => n === 2 ? signed(messages,
      use("renamed", name, { text: "wrong command" }),
      use("door", "mcp", { action: "call", tool: name, args: { text: "wrong command" } }),
      use("short", "mcp", { action: "call", tool: "sample__old_call", args: { text: "wrong command" } }),
    ) : signed(messages, text()),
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
  const save = archive.putMessage.bind(archive);
  let attempts = 0;
  archive.putMessage = (role, body) => {
    if (role === "system" && Array.isArray(body?.tools)) {
      attempts++;
      throw new Error("simulated failure");
    }
    return save(role, body);
  };
  try {
    await chat.send("answer once");
  } finally {
    archive.putMessage = save;
  }
  assert.equal(attempts, 1);
  assert.equal(chat.rounds.length, 1);
  const next = await chat.send("continue");
  assert.ok(JSON.stringify(next.messages).includes("answer once"));
  assert.ok(archive.getChain(chat.id).meta.loopPrefix.hash);
}));

test("a lost tool list discloses the affected prompt and saves the new descriptions once", () => wireChat({}, async chat => {
  const change = async may => {
    const set = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may } });
    assert.equal(set.status, 200);
  };
  await change("copy");
  await chat.send("start");
  const archive = chat.archive;
  const pin = archive.getChain(chat.id).meta.loopPrefix;
  const read = archive.getMessage.bind(archive);
  archive.getMessage = hash => hash === pin.hash ? null : read(hash);
  let changed;
  try {
    await change("read");
    changed = await chat.send("read");
  } finally {
    archive.getMessage = read;
  }
  const check = ticks(chat).at(-1).promptChecks[0];
  assert.match(check.changes[0].at, /^tools\./);
  assert.equal(check.changes[0].event, "prefix missing");
  assert.match(JSON.stringify(changed.messages.at(-1)), /could not restore/i);
  assert.notEqual(archive.getChain(chat.id).meta.loopPrefix.hash, pin.hash);
  const after = await chat.send("continue");
  assert.deepEqual(after.tools, changed.tools);
  assert.doesNotMatch(JSON.stringify(after.messages.at(-1)), /could not restore/i);
}));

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

for (const mode of ["fold", "summary", "fold with excluded client", "instructions", "first briefing", "changed tools"]) {
  test("one briefing and instruction set across a warm " + mode, async () => {
    let file = "";
    let step = 0;
    const excluded = mode === "fold with excluded client";
    await wireChat({
      settings: {
        ...(mode === "instructions" && { instructions: { files: ["AGENTS.md"], userFiles: [] } }),
        context: { compaction: { method: "summary", instantTokens: 0, writer: "session", mode: "auto", thresholdPercent: 50 } },
      },
      configure: cfg => {
        if (excluded) cfg.memory.capture = { ...cfg.memory.capture, excludeClients: ["unknown", "node", "undici"] };
        cfg.upstreams[0].pricing["brain-model"].contextTokens = excluded ? 78_000 : 81_000;
      },
      answer: ({ messages }) => {
        const last = messages.at(-1).content?.find?.(b => b.type === "tool_result");
        step++;
        if (file === "three" && step > 1 && !last)
          return mode === "summary" ? reply([text("<summary>\nThese are earlier turns.\n</summary>")]) : reply([text("decline")], "refusal");
        if (file === "three" && last?.tool_use_id === "r-three") return signed(messages, use("post"));
        return last ? signed(messages, text()) : signed(messages, use("r-" + file, "read", { path: file + ".txt" }));
      },
    }, async chat => {
      const { root, archive, id, rounds, send } = chat;
      const seed = s => archive.items.add({ projectId: archive.getChain(id).project_id, kind: "rule", origin: "person", status: "confirmed", text: "When reading files use " + s + " mode for all exports." });
      if (mode !== "first briefing") seed("cyan");
      if (mode === "instructions") writeFileSync(join(root, "AGENTS.md"), "Keep this instruction in v-one.");
      for (const name of ["one", "two", "three"]) {
        file = name;
        step = 0;
        if (mode === "changed tools" && name !== "two") {
          const r = await chat.app.api("/api/agents/reviewer", { method: "PUT", body: { may: name === "one" ? "copy" : "read" } });
          assert.equal(r.status, 200);
        }
        if (name === "three") {
          seed("post-fold-omega");
          if (mode === "instructions") writeFileSync(join(root, "AGENTS.md"), "Keep this instruction in v-two.");
        }
        writeFileSync(join(root, name + ".txt"), Array.from({ length: 2400 }, (_, i) => name + " line " + i + ": some words to read").join("\n"));
        await send("read " + file + ".txt");
      }
      assert.equal(archive.getCompactions(id).at(-1).method, mode === "summary" ? "summary" : "fold");
      const boundary = rounds.at(-1);
      const at = rounds.length;
      file = "four";
      await send("read four.txt");
      const next = rounds[at];
      assert.deepEqual(boundary.tools, next.tools);
      if (mode === "changed tools") {
        assert.notEqual(JSON.stringify(boundary.tools), JSON.stringify(rounds[0].tools));
        assert.ok(ticks(chat).some(r => r.promptChecks?.some(c => c.changes.some(x => x.at.startsWith("tools.") && x.event === "compaction"))));
      }
      assert.deepEqual(Object.keys(archive.getChain(id).meta.briefingSeat), ["harness"]);
      assert.equal(JSON.stringify(boundary.system) === JSON.stringify(next.system), true, "the first warm turn after the fold keeps the system sent at the fold");
      assert.equal(JSON.stringify(boundary.system).includes("post-fold-omega"), true);
      if (mode === "instructions") assert.equal(JSON.stringify(boundary.system).includes("v-two"), true);
      assert.deepEqual(ticks(chat).flatMap(r => r.promptChecks || []).filter(c => c.unexplained), []);
    });
  });
}

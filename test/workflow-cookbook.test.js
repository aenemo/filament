// @ts-check
// The cookbook's offline milestone. Restart only the temporary host while it waits for the person's review.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runCli } from "../src/cli/main.js";
import { SHIPPED_FLOWS } from "../src/services/saved-flows.js";
import { anthropicReply, fakeUpstream, startApp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";

const cookbook = () => readFileSync(new URL("../docs/WORKFLOWS.md", import.meta.url), "utf8");
const drafts = () => [...cookbook().matchAll(/^filament library workflows draft (\S+) --chat CHAT_ID "([^"\r\n]+)"\r?$/gm)];

test("the cookbook's CLI examples draft the shipped workflows", () => {
  const keys = Object.keys(SHIPPED_FLOWS).sort();
  assert.deepEqual(drafts().map((m) => m[1]).sort(), keys);
  assert.deepEqual([...cookbook().matchAll(/^filament library workflows show (\S+)\r?$/gm)].map((m) => m[1]).sort(), keys);
  const skill = readFileSync(new URL("../src/skills/filament-workflows/SKILL.md", import.meta.url), "utf8");
  const commands = (/** @type {string} */ text) => text.match(/^filament library workflows (?:show|draft) .+$/gm);
  assert.deepEqual(commands(skill), commands(cookbook()));
  assert.match(readFileSync(new URL("../docs/GUIDE.md", import.meta.url), "utf8"), /\]\(WORKFLOWS\.md\)/);
});

for (const [, key, goal] of drafts()) {
  const title = key === "plan-check-build-hunt" ? "opens a draft" : "waits for acceptance across a restart";
  test(`the cookbook example for ${key} ${title}`, (t) => tryRecipe(t, key, goal));
}

/** @param {import("node:test").TestContext} t @param {string} key @param {string} goal */
async function tryRecipe(t, key, goal) {
  const milestone = key === "recipe:gitlab-milestone";
  const offset = milestone ? 2 : 0;
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-milestone-")));
  const path = join(root, "empty.txt");
  writeFileSync(path, "Queue\n");
  /** @type {string[]} */
  const actions = [];
  const reply = (/** @type {string} */ text) => anthropicReply(text, { model: "m-1" });
  const up = await fakeUpstream((c) => {
    if (c.kind !== "anthropic") return undefined;
    if (!c.body?.tools?.length) return reply("A title");
    const messages = JSON.stringify(c.body.messages);
    if (messages.includes("a flow beside this chat finished") && messages.includes(goal)) {
      actions.push("reported");
      return reply("Issue 37 is ready for integration.");
    }
    if (milestone && messages.includes("You are Product, in step 1") && messages.includes(goal)) {
      actions.push("triage");
      return reply("Issue 37 is ready. Issue 38 waits for 37.");
    }
    const build = messages.includes("You are Orchestrator, in step " + (offset + 1));
    const review = messages.includes("You are Reviewer, in step " + (offset + 2));
    const verify = messages.includes("You are Builder, in step " + (offset + 3));
    if (!build && !review && !verify) {
      actions.push("unexpected");
      return reply("Noted.");
    }
    if (!messages.includes(goal) || (milestone && (!messages.includes("Only 37. Keep Queue.") || !messages.includes("Issue 38 waits for 37.")))) return reply("Verdict: not yet — missing scope");
    if (build && !messages.includes("tu_before")) {
      actions.push("tu_before");
      return anthropicReply("", { model: "m-1", stop: "tool_use", blocks: [{ type: "tool_use", id: "tu_before", name: "read", input: { path: "empty.txt" } }] });
    }
    const id = build ? "tu_build" : review ? "tu_review" : "tu_verify";
    if (!messages.includes(id)) {
      actions.push(id);
      const input = build ? { path: "empty.txt", content: "Queue\nNo jobs\n" } : { path: "empty.txt" };
      return anthropicReply("", { model: "m-1", stop: "tool_use", blocks: [{ type: "tool_use", id, name: build ? "write" : "read", input }] });
    }
    actions.push(build ? "built" : review ? "reviewed" : "verified");
    const result = c.body.messages.at(-1)?.content?.find((/** @type {any} */ b) => b.type === "tool_result" && b.tool_use_id === id);
    if (!result || result.is_error) return reply("Verdict: not yet — " + (result?.content || "missing " + id));
    if (build) return reply(readFileSync(path, "utf8") === "Queue\nNo jobs\n" ? "Changed only empty.txt." : "File did not change as expected.");
    const ok = JSON.stringify(result).includes("No jobs") && JSON.stringify(result).includes("Queue");
    return reply(ok ? "Verdict: go\nBoth lines are present." : "Verdict: not yet — check both lines");
  });
  /** @type {Awaited<ReturnType<typeof startApp>> | undefined} */
  let host;
  /** @type {string | undefined} */
  let data;
  t.after(async () => {
    await host?.stop();
    await up.close();
    await removeDirs(root, data);
  });
  const open = () => startApp({
    dataDir: data, keep: true, memory: true,
    configure: (cfg) => {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true, models: ["m-1"] }];
      cfg.routes = [{ match: "m-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "auto", roots: [root], readerModel: "" };
    },
  });
  host = await open();
  data = host.dataDir;
  const api = async (/** @type {string} */ path, /** @type {any} */ body = undefined) => {
    assert.ok(host);
    const res = await host.api("/api" + path, body === undefined ? {} : { method: "POST", body });
    const json = /** @type {any} */ (await res.json());
    assert.equal(res.status, 200, JSON.stringify(json));
    return json;
  };
  const cli = async (/** @type {string[]} */ args) => {
    /** @type {string[]} */
    const output = [];
    const code = await runCli(["library", "workflows", ...args], {
      dataDir: data, out: (s) => output.push(s), err: (s) => output.push(s),
    });
    assert.equal(code, 0, output.join("\n"));
    return output.join("\n");
  };
  const recipe = Object.entries(SHIPPED_FLOWS).find(([id]) => id === key)?.[1];
  assert.ok(recipe);
  assert.ok((await cli(["show", key])).includes(recipe.name));
  const chat = await api("/sessions", { cwd: root, model: "m-1", preset: "plain" });
  const collection = `/sessions/${chat.id}/flows`;
  await cli(["draft", key, "--chat", chat.id, goal]);
  const [draft] = (await api(collection)).flows;
  assert.deepEqual([draft.state, draft.drawn, draft.title, draft.goal, draft.problem], ["draft", "saved", recipe.name, goal, null]);
  assert.deepEqual(draft.steps.map((/** @type {any} */ s) => s.boxes.map((/** @type {any} */ b) => b.id)), recipe.steps.map((s) => s.boxes.map((b) => b.id)));
  assert.deepEqual(actions, []);
  if (key === "plan-check-build-hunt") return;
  const scope = milestone ? ["triage", "scope"] : [];
  const boxes = draft.steps.flatMap((/** @type {any} */ step) => step.boxes);
  assert.deepEqual(boxes.map((/** @type {any} */ b) => [b.id, b.kind, b.agent, !!b.meta, b.readOnly, b.gate, b.needs]), [
    ...(milestone ? [
      ["triage", "agent", "product", false, true, false, []],
      ["scope", "review", "", false, false, false, ["triage"]],
    ] : []),
    ["build", "agent", "orchestrator", true, false, false, scope],
    ["review", "agent", "reviewer", false, true, true, [...scope, "build"]],
    ["verify", "agent", "builder", false, true, true, [...scope, "build", "review"]],
    ["accept", "review", "", false, false, false, [...scope, "build", "review", "verify"]],
  ]);
  const run = collection + "/" + draft.id;
  const asking = (/** @type {number} */ step) => until(async () => {
    const f = await api(run);
    if (f.state === "holds") assert.fail(JSON.stringify({ hold: f.hold, actions, file: readFileSync(path, "utf8"), results: f.steps.map((/** @type {any} */ s) => s.boxes[0].result?.text) }));
    return f.steps[step].boxes[0].state === "asking" ? f : null;
  }, "the person's review", { timeoutMs: 30000 });
  await api(run + "/start", {});
  if (milestone) {
    await asking(1);
    assert.deepEqual(actions, ["triage"]);
    assert.equal(readFileSync(path, "utf8"), "Queue\n");
    await api(run + "/decide", { action: "on", box: "scope", line: "Only 37. Keep Queue." });
  }
  await asking(offset + 3);
  assert.equal(readFileSync(path, "utf8"), "Queue\nNo jobs\n");
  const completed = [
    ...(milestone ? ["triage"] : []),
    "tu_before", "tu_build", "built", "tu_review", "reviewed", "tu_verify", "verified",
  ];
  assert.deepEqual(actions, completed);
  await host.stop();
  host = undefined;
  host = await open();
  const restored = await api(run);
  if (milestone) {
    assert.match(restored.steps[0].boxes[0].result.text, /Issue 38 waits for 37/);
    assert.match(restored.steps[1].boxes[0].result.text, /Only 37/);
  }
  const [build, review, verify, accept] = restored.steps.slice(offset).map((/** @type {any} */ s) => s.boxes[0]);
  assert.equal(accept.state, "asking");
  assert.equal(build.result.text, "Changed only empty.txt.");
  assert.deepEqual([review.verdict.go, verify.verdict.go], [true, true]);
  assert.equal(readFileSync(path, "utf8"), "Queue\nNo jobs\n");
  await api(run + "/decide", { action: "on", box: "accept" });
  assert.equal((await api(run)).state, "done");
  // The workflow ends before its report has reached the chat and the lead has answered.
  const turn = await until(async () => {
    const last = (await api(`/sessions/${chat.id}/transcript`)).turns.at(-1);
    return last?.final ? last : null;
  }, "the lead's answer after acceptance", { timeoutMs: 30_000 });
  assert.match(JSON.stringify(turn), /Issue 37 is ready for integration\./);
  assert.equal((await api(run)).end.sent.how, "sent");
  assert.deepEqual(actions, [...completed, "reported"]);
}

// @ts-check
// What a coding agent's own program leaves out of its session's start, Filament gives in its standing context
// (s4-standing): the loop's care with actions (SS-14) and the environment Filament captured as the chat began (SS-16),
// where the catalogue says its program gives neither (catalogues.js `agentOwnContext`) — Codex and Antigravity —,
// nothing of either where its own program says them (Claude Code), and the environment alone where it says care alone
// (GLM Agent, a registry agent probed: `PROBED_AGENTS`). The environment is captured once a chat and kept on its chain:
// its bytes hold across turns and a restart. And how to keep a replacement's blanks, where the catalogue says the
// agent's own Edit and Write drop them (Claude Code's: `agentOwnEditTrims`), outside native mode alone, whose edits are
// Filament's. Codex: fixtures/fake-codex-app-server.mjs; the others:
// fixtures/fake-acp-agent.mjs through a program of each one's name, as the catalogue knows them by it.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURES, TEST_ENVIRONMENT, startApp, copyFakeAcp } from "./helpers/app.js";
import { besideIn } from "./helpers/fake-calls.js";
import { removeDirs } from "./helpers/wait.js";
import { PROMPT } from "../src/app/agent/prompt.js";
import { CODER_EDITS_TEXT } from "../src/app/agent-context.js";
import { agentOwnContext, agentOwnInstructions, agentServedAsk } from "../src/core/catalogues.js";
import { NODE } from "./helpers/runtime.js";

const FAKE_ACP = join(FIXTURES, "fake-acp-agent.mjs");
const FAKE_CODEX = join(FIXTURES, "fake-codex-app-server.mjs");

describe("care with actions and the environment for an agent whose own program leaves them out (s4-standing)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-coder-standing-"));
  const projDir = join(root, "project");
  const dataDir = join(root, "data");
  const glmDir = join(root, "glm-project");
  const logs = { codex: join(root, "codex-calls.jsonl"), agy: join(root, "agy-seen.jsonl"), claude: join(root, "claude-seen.jsonl"), claudeNative: join(root, "claude-native-seen.jsonl"), glm: join(root, "glm-seen.jsonl") };
  /** The captures made, by folder, in order: each one's clock says which it was. @type {string[]} */
  const captures = [];
  /** A capture that says which it was in its time: one taken again would read another. @param {string} folder */
  const capture = async (folder) => {
    captures.push(folder);
    const facts = await TEST_ENVIRONMENT(folder);
    return { ...facts, clock: { ...facts.clock, time: `09:${String(29 + captures.length).padStart(2, "0")}` } };
  };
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
  /** @type {any[]} */
  let upstreams = [];
  /** The app on `dataDir`, kept for the next. */
  const start = () =>
    startApp({
      memory: true,
      dataDir,
      keep: true,
      environment: capture,
      configure: (cfg) => {
        cfg.upstreams = upstreams;
        cfg.routes = ["cx", "agycli", "claude", "claudenat", "glm"].map((u) => ({ match: `${u}/*`, upstream: u, upstreamModel: "{1}", enabled: true }));
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
      },
    });
  before(async () => {
    mkdirSync(projDir);
    mkdirSync(dataDir);
    mkdirSync(glmDir);
    writeFileSync(join(glmDir, "AGENTS.md"), "agents rules\n");
    writeFileSync(join(glmDir, "CLAUDE.md"), "claude rules\n");
    const claudeProgram = programNamed("claude-agent-acp");
    upstreams = [
      { id: "cx", name: "Codex", type: "codex", acp: { command: NODE, args: [FAKE_CODEX], env: { FAKE_CODEX_CALLS: logs.codex, FAKE_CODEX_HOOKS: "0" }, cwdDefault: projDir, permissions: "allow-all" } },
      { id: "agycli", name: "Antigravity", type: "acp", acp: { command: programNamed("agy"), args: [], env: { FAKE_ACP_AGY: "1", FAKE_ACP_SEEN: logs.agy }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
      { id: "claude", name: "Claude", type: "acp", acp: { command: claudeProgram, args: [], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_SEEN: logs.claude }, cwdDefault: projDir, permissions: "allow-all", hints: false } },
      // Claude Code in native mode: its own tools off, Filament's file tools in their place.
      { id: "claudenat", name: "Claude", type: "acp", acp: { command: claudeProgram, args: [], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_MCP_CAPS: "http", FAKE_ACP_SEEN: logs.claudeNative }, cwdDefault: projDir, permissions: "allow-all", hints: false, clientBridge: "native", nativeTools: true } },
      { id: "glm", name: "GLM Agent", type: "acp", acp: { command: programNamed("glm-acp-agent"), args: [], env: { FAKE_ACP_SEEN: logs.glm }, cwdDefault: glmDir, permissions: "allow-all", hints: false } },
    ];
    shim = await start();
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
  });

  /** A harness session on a model. @param {string} model @param {string} [cwd] */
  const session = async (model, cwd = projDir) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd, model, preset: "plain" } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** A harness turn, ended. @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: false } });
    assert.equal(res.status, 200, await res.clone().text());
    await res.json();
  };
  /** @param {string} file @returns {any[]} */
  const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  /** Codex's opens (thread/start, thread/resume), in order. */
  const codexOpens = () => lines(logs.codex).filter((c) => c.method === "thread/start" || c.method === "thread/resume");
  /** What Codex was prompted with, a turn each: its prompt, then what Filament said beside it. */
  const codexPrompts = () => {
    const beside = besideIn(logs.codex);
    return lines(logs.codex).filter((c) => c.method === "turn/start").map((c, n) => `${(c.params?.input || []).map((/** @type {any} */ i) => i.text || "").join("")}\n\n${beside[n] ?? ""}`);
  };
  /** What reached an ACP fake's model: its system prompt where its session took one, and each prompt. @param {string} file */
  const acpSeen = (file) => lines(file).map((c) => String(c.text ?? c.system ?? ""));
  /** The block of a kind in a text, or null. @param {string} text @param {string} kind */
  const blockOf = (text, kind) => text.match(new RegExp(`<filament-context kind="${kind}">\\n[^]*?\\n</filament-context>`))?.[0] ?? null;

  // (fails before: yes — Codex's thread opened with neither: SS-14 and SS-16 "never sent")
  test("a Codex thread opens with the loop's care and the environment; the next turn says neither again, and a restart's thread holds the same bytes", async () => {
    const id = await session("cx/gpt-6-astra");
    await turn(id, "hello");
    const [first] = codexOpens();
    const dev = String(first?.params?.developerInstructions);
    const care = blockOf(dev, "care");
    assert.equal(care, `<filament-context kind="care">\n${PROMPT.headCare}\n${PROMPT.careLook}\n${PROMPT.careAsk}\n${PROMPT.care}\n</filament-context>`, dev);
    const env = blockOf(dev, "environment");
    assert.match(String(env), /^<filament-context kind="environment">\n# Environment\nCaptured when this session started: Monday 2026-01-05, 09:\d\d /);
    assert.ok(env?.includes("for the time now, ask your shell;"), "its shell is its own");
    assert.ok(!env?.includes("the bash tool runs") && !env?.includes("Filament, the harness you run in:"), "nothing of Filament's own shell tools or harness line");
    assert.ok(env?.includes(`- Working folder: ${projDir}`), String(env));

    await turn(id, "again");
    assert.ok(!codexPrompts().at(-1)?.includes('kind="environment"') && !codexPrompts().at(-1)?.includes('kind="care"'), "the same bytes: nothing said again");

    // Every capture reads a later time: one taken again for the chat would read another.
    await shim.stop();
    shim = await start();
    await turn(id, "after a restart");
    const opened = codexOpens().at(-1);
    assert.ok(opened && codexOpens().length > 1, "the thread opened again in Codex's new process");
    assert.equal(blockOf(String(opened.params?.developerInstructions), "environment"), env, "the chat's capture, kept on its chain: none taken again");
    assert.ok(!codexPrompts().at(-1)?.includes('kind="environment"'), "nothing changed to say");
  });

  // (fails before: yes — the same, for Antigravity)
  test("Antigravity's session opens with both; Claude Code's own program says them, and it is given neither", async () => {
    const agy = await session("agycli/gemini-test-high");
    await turn(agy, "hello");
    const heard = acpSeen(logs.agy).join("\n");
    assert.ok(blockOf(heard, "care")?.includes("stash only when the developer asks"), heard.slice(0, 2000));
    assert.ok(blockOf(heard, "environment")?.includes("Captured when this session started"), heard.slice(0, 2000));

    const claude = await session("claude/sonnet");
    await turn(claude, "hello");
    const told = acpSeen(logs.claude).join("\n");
    assert.ok(told.includes('<filament-context kind="work">'), "the working rules stand: the fake saw Filament's context");
    assert.equal(blockOf(told, "care"), null);
    assert.equal(blockOf(told, "environment"), null);
  });

  // (fails before: yes — GLM Agent's probed traits acted nowhere: it was told care and AGENTS.md its own program says,
  // and served no ask though it has none)
  test("GLM Agent, by its program's name, is given the environment and CLAUDE.md, never care or AGENTS.md, and is served Filament's ask", async () => {
    const u = { type: "acp", acp: { command: "C:\\Users\\x\\AppData\\Roaming\\filament\\agents\\installed\\glm-acp-agent\\glm-acp-agent.cmd" } };
    assert.equal(agentServedAsk(u), true);
    assert.deepEqual(agentOwnContext(u), { care: true, environment: false, dateChange: false });
    assert.deepEqual(agentOwnInstructions(u)?.own, { files: ["AGENTS.md"] });
    assert.equal(agentServedAsk({ type: "openai", acp: { command: "glm-acp-agent" } }), false, "over ACP alone");
    assert.equal(agentOwnInstructions({ type: "acp", acp: { command: "glm" } }), null, "by its whole name: another program is unprobed");

    const glm = await session("glm/glm-test", glmDir);
    await turn(glm, "hello");
    const heard = lines(logs.glm);
    const prompts = acpSeen(logs.glm).join("\n");
    assert.ok(blockOf(prompts, "environment")?.includes("Captured when this session started"), prompts.slice(0, 2000));
    assert.equal(blockOf(prompts, "care"), null, "its own program says care");
    assert.ok(prompts.includes("# Project instructions: CLAUDE.md\nclaude rules"), prompts.slice(0, 2000));
    assert.ok(!prompts.includes("agents rules"), "its own program reads AGENTS.md");
    const opened = heard.find((c) => c.what === "open");
    assert.ok(opened?.tools?.some((/** @type {any} */ t) => t.name === "ask"), `its session lists Filament's ask: ${JSON.stringify(opened?.tools?.map((/** @type {any} */ t) => t.name))}`);
    assert.match(prompts, /- Use Filament's ask when the decision is genuinely the developer's/, "its standing rules name it");
  });

  // (fails before: yes — found live 12-02: Claude Code's own Edit and Write drop the blanks that end each line they
  // write, a new_string's last too, and its session was told nothing of it; a builder's edits lost 67 blanks)
  test("a Claude Code session that keeps its own Edit and Write opens told how to keep a replacement's blanks; one in native mode, and a Codex thread, are not", async () => {
    const claude = await session("claude/sonnet");
    await turn(claude, "hello");
    await turn(claude, "again");
    const opens = lines(logs.claude).filter((c) => c.what === "open");
    assert.ok(opens.length && opens.every((c) => c.disableBuiltInTools === false), "its own tools on");
    assert.equal(blockOf(String(opens.at(-1).system), "edits"), CODER_EDITS_TEXT, "in the system prompt it opened with");
    assert.ok(!lines(logs.claude).filter((c) => c.what === "prompt").some((c) => String(c.text).includes('kind="edits"')), "said once, as the session opened: no prompt says it again");

    const native = await session("claudenat/sonnet");
    await turn(native, "hello");
    const opened = lines(logs.claudeNative).find((c) => c.what === "open");
    assert.equal(opened?.disableBuiltInTools, true, "its own tools off: Filament's edit is its");
    assert.ok(String(opened?.system).includes('<filament-context kind="work">'), "the fake saw Filament's context");
    assert.equal(blockOf(acpSeen(logs.claudeNative).join("\n"), "edits"), null);

    const cx = await session("cx/gpt-6-astra");
    await turn(cx, "hello");
    assert.ok(codexOpens().length && !codexOpens().some((c) => String(c.params?.developerInstructions).includes('kind="edits"')), "Codex's own edits keep them");
    assert.ok(!codexPrompts().some((p) => p.includes('kind="edits"')));
  });
});

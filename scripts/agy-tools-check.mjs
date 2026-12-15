#!/usr/bin/env node
// @ts-check
// Antigravity's tools, end to end and offline (s6 g-agy): Filament runs agy — its own copy, in ACP mode only — for a
// chat with a stdio server of 60 tools, a remote server over streamable HTTP (fixtures/mcp-reference-server.mjs) and a
// workspace skill of some 2 KB, agy's model a stand-in for Gemini's API on this machine, which answers its first request
// with a load through Filament's door of a tool left to it. Held to:
//   - every tool of Filament's and of both servers reaches agy's model: declared whole — its words and its schema as
//     its server listed them, beside what agy adds of its own (`toolSummary`, its "This is a tool from" line) — or
//     named in Filament's words for the session's door;
//   - none of what Filament declared is left out by agy's budget for its servers' tools and its skills;
//   - Filament's door declared, the skill listed whole, the door's load handing the tool's words whole;
//   - a second turn, and neither says Filament's context changed.
// No model is called and nothing of the person's is read or written: agy runs in a --gemini-dir of the check's own,
// signed in with a key that is none, the keyring's Google sign-in kept out as an added account's is (catalogues.js
// `folderEnv`). Run it on each version of agy Filament takes:
//   node scripts/agy-tools-check.mjs [--version 1.5.15]   the newest Filament installed, unless named
// Exits 1 where one is not met, saying which. (`--serve-sixty`: the stdio server it gives the chat.)
import { removeTree } from "../src/files/remove-tree.js";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const ROOT = join(SELF, "..", "..");

/** The stdio server's tools: words from 150 to some 1,850 characters, schemas of 2 to 7 properties, as a large server lists them. */
const VERBS = ["list", "get", "create", "update", "delete", "search", "merge", "close", "assign", "label"];
const NOUNS = ["issue", "pull_request", "branch", "commit", "release", "workflow"];
const SENTENCE = "Works on the repository's records as the person's account may, and answers with what changed. ";
const SIXTY = [...Array(60).keys()].map((i) => {
  const name = `${VERBS[i % VERBS.length]}_${NOUNS[Math.floor(i / VERBS.length)]}`;
  const length = 150 + ((i * 97) % 1700);
  const description = `${`${name.replaceAll("_", " ")}: ${SENTENCE.repeat(Math.ceil(length / SENTENCE.length))}`.slice(0, length).trimEnd()} [end of ${name}]`;
  const extra = Object.fromEntries([...Array(i % 6).keys()].map((k) => [`field_${k}`, { type: k % 2 ? "integer" : "string", description: `Field ${k} of ${name}.` }]));
  return { name, description, inputSchema: { type: "object", properties: { owner: { type: "string", description: "The repository's owner." }, repo: { type: "string", description: "The repository's name." }, ...extra }, required: ["owner", "repo"] } };
});

/** The stdio server (newline JSON-RPC): its list, and a call answered with its tool's name and input. */
function serveSixty() {
  const out = (/** @type {any} */ m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  createInterface({ input: process.stdin }).on("line", (line) => {
    /** @type {any} */
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m?.id === undefined) return;
    if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "sixty", version: "1.0" } } });
    if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: SIXTY } });
    if (m.method === "tools/call") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: `${m.params?.name} ${JSON.stringify(m.params?.arguments ?? {})}` }] } });
    if (m.method === "ping") return out({ jsonrpc: "2.0", id: m.id, result: {} });
    out({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `no ${m.method}` } });
  });
}

/** The program of the version asked, or Filament's newest copy. @param {string | null} version */
function agyProgram(version) {
  const base = join(process.env.APPDATA || join(process.env.HOME || "", ".config"), "Filament", "agents", "installed", "antigravity-acp");
  const v = version || (existsSync(base) ? readdirSync(base).filter((n) => /^\d/.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() : null);
  const exe = v ? join(base, v, "program", process.platform === "win32" ? "agy.exe" : "agy") : "";
  if (!exe || !existsSync(exe)) throw new Error(`no copy of Antigravity's program ${v ? `${v} ` : ""}in ${base}: Settings › Coding agents installs it`);
  return exe;
}

/** @param {any} body */
const systemOf = (body) => (Array.isArray(body?.systemInstruction?.parts) ? body.systemInstruction.parts : []).map((/** @type {any} */ p) => String(p?.text || "")).join("\n");
/** @param {any} body @returns {any[]} */
const declsOf = (body) => (Array.isArray(body?.tools) ? body.tools : []).flatMap((/** @type {any} */ t) => (Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : []));
/** What the model's calls gave back in a request: each functionResponse's response, as JSON. @param {any} body @returns {string[]} */
const outcomesOf = (body) =>
  (Array.isArray(body?.contents) ? body.contents : [])
    .flatMap((/** @type {any} */ c) => (Array.isArray(c?.parts) ? c.parts : []))
    .filter((/** @type {any} */ p) => p?.functionResponse)
    .map((/** @type {any} */ p) => JSON.stringify(p.functionResponse.response ?? {}));
/**
 * Filament's words for the session's door in a request: as the session opened with them, in its system prompt
 * (Antigravity's own channel), or said since, in its messages. @param {any} body @returns {string}
 */
const doorWordsIn = (body) => {
  const text = JSON.stringify(body?.contents ?? []);
  const since = /<filament-context kind=\\"mcp\\">\\n([\s\S]*?)\\n<\/filament-context>/.exec(text);
  if (since) return JSON.parse(`"${since[1]}"`);
  return /<filament-context kind="mcp">\n([\s\S]*?)\n<\/filament-context>/.exec(systemOf(body))?.[1] ?? "";
};

/** @returns {Promise<number>} */
async function check() {
  const { startApp } = await import("../test/helpers/app.js");
  const { scratchDir } = await import("../test/helpers/scratch.js");
  const { AcpProcess } = await import("../src/adapters/agents/acp/process.js");
  const { KNOWN_AGENTS } = await import("../src/core/catalogues.js");
  const { connectMcp } = await import("../src/adapters/tools/mcp-client.js");
  const at = process.argv.indexOf("--version");
  const exe = agyProgram(at >= 0 ? process.argv[at + 1] || null : null);
  const say = (/** @type {string} */ s) => process.stdout.write(`${s}\n`);
  let failed = 0;
  const met = (/** @type {boolean} */ ok, /** @type {string} */ what) => {
    if (!ok) failed++;
    say(`${ok ? "met " : "NOT "} ${what}`);
  };

  const root = scratchDir("filament-agy-tools-");
  const project = join(root, "project");
  const home = join(root, "gemini-home");
  mkdirSync(join(home, "antigravity-acp"), { recursive: true });
  mkdirSync(join(project, ".agents", "skills", "release-notes"), { recursive: true });
  writeFileSync(join(home, "antigravity-acp", "settings.json"), JSON.stringify({ modelProvider: "gemini" }));
  writeFileSync(join(project, "README.md"), "agy tools check\n");
  const skillWords = `Writes release notes for a version of the project: reads the commits since the last tag, groups them by area, and says each change in the words its users would. ${"Keeps every note to one sentence a person reads at a glance, and names what changed for them, not how. ".repeat(18)}`.trim();
  writeFileSync(join(project, ".agents", "skills", "release-notes", "SKILL.md"), `---\nname: release-notes\ndescription: ${skillWords}\n---\n# Release notes\n\nSteps.\n`);

  // The stand-in: the turn's first request answered with a load through Filament's door of a tool of sixty's its words
  // name, the rest with words that end the turn.
  /** @type {any[]} */
  const requests = [];
  /** @type {string | null} */
  let loaded = null;
  const stand = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const url = String(req.url || "");
      if (req.method !== "POST" || !/:(streamGenerateContent|generateContent)\b/.test(url)) {
        res.writeHead(404);
        return res.end();
      }
      /** @type {any} */
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {}
      requests.push(body);
      /** @type {any[]} */
      let parts = [{ text: "CHECK-DONE" }];
      if (loaded === null && systemOf(body).includes("<user_information>") && !outcomesOf(body).length) {
        loaded = /^ {2}- mcp__sixty__(\S+): /m.exec(doorWordsIn(body))?.[1] ?? "";
        if (loaded) parts = [{ functionCall: { name: "mcp_filament_mcp", args: { action: "load", tools: [`mcp__sixty__${loaded}`], toolSummary: "Tool loading" } } }];
      }
      const chunk = { candidates: [{ content: { role: "model", parts }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } };
      if (/[?&]alt=sse\b/.test(url)) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        return res.end(`data: ${JSON.stringify(chunk)}\r\n\r\n`);
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(url.includes(":streamGenerateContent") ? [chunk] : chunk));
    });
  });
  await new Promise((r) => stand.listen(0, "127.0.0.1", () => r(null)));
  const env = { ...(KNOWN_AGENTS.find((/** @type {any} */ a) => a.id === "antigravity-acp")?.folderEnv || {}), GEMINI_API_KEY: "agy-tools-check-no-key", GOOGLE_API_KEY: "agy-tools-check-no-key", GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${/** @type {any} */ (stand.address()).port}` };
  const args = ["acp", "--app-data-dir", "antigravity-acp", "--gemini-dir", home, "--disable-telemetry"];
  const remote = spawn(process.execPath, [join(ROOT, "test", "fixtures", "mcp-reference-server.mjs"), "--http", "0"], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  /** @type {any} */
  let shim = null;
  try {
    const port = await new Promise((resolve, reject) => {
      let out = "";
      remote.stdout.on("data", (d) => {
        out += d;
        const m = /listening (\d+)/.exec(out);
        if (m) resolve(Number(m[1]));
      });
      remote.on("exit", (c) => reject(new Error(`the remote server ended (${c})`)));
    });
    const remoteUrl = `http://127.0.0.1:${port}/mcp`;
    const conn = await connectMcp({ name: "remote", url: remoteUrl, type: "http" }, { timeoutMs: 10_000 });
    const remoteTools = conn.tools.map((t) => ({ name: String(t.name).replace(/^mcp__remote__/, ""), description: String(t.description ?? ""), inputSchema: t.input_schema ?? { type: "object" } }));
    await conn.close();

    // The model agy names first, for the chat's route.
    const first = new AcpProcess({ command: exe, args, env: { ...process.env, ...env }, cwd: project, log: () => {} });
    first.start();
    /** @type {string} */
    let model;
    try {
      await first.initialize();
      const s = await first.request("session/new", { cwd: project, mcpServers: [] }, 60_000);
      model = String(s?.models?.currentModelId || s?.models?.availableModels?.[0]?.modelId || "");
      say(`agy ${first.initResult?.agentInfo?.version ?? "?"} (${exe}), model ${model}`);
    } finally {
      first.kill();
    }
    requests.length = 0;

    shim = await startApp({
      memory: true,
      configure: (/** @type {any} */ cfg) => {
        cfg.upstreams = [{ id: "agy", name: "Antigravity", type: "acp", acp: { command: exe, args, env, cwdDefault: project, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "agy/*", upstream: "agy", upstreamModel: "{1}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.memory.capture = { turns: true, learn: false };
        cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
    // The session's split as Filament made it, and what it holds of its own tools for the session.
    const mcp = shim.app.mcp;
    /** @type {{ token: string, split: any }[]} */
    const splits = [];
    const splitFor = mcp.splitFor.bind(mcp);
    mcp.splitFor = async (/** @type {string} */ token) => {
      const split = await splitFor(token);
      splits.push({ token, split });
      return split;
    };
    const servers = [{ name: "sixty", command: process.execPath, args: [SELF, "--serve-sixty"] }, { name: "remote", url: remoteUrl }];
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: project, model: `agy/${model}`, preset: "plain", settings: { plugins: { mcp: servers } } } });
    if (r.status !== 200) throw new Error(`the chat did not open (${r.status}): ${await r.text()}`);
    const id = String((await r.json()).id);
    for (const words of ["AGY-TOOLS-CHECK", "AGY-TOOLS-AGAIN"]) {
      const t = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: words, stream: true } });
      await t.text();
      if (t.status !== 200) throw new Error(`a turn failed (${t.status})`);
    }

    const main = requests.filter((b) => systemOf(b).includes("<user_information>"));
    const opened = main[0];
    if (!opened) throw new Error(`agy made no request of its turn to the stand-in (${requests.length} in all)`);
    const decls = new Map(declsOf(opened).map((d) => [String(d.name), d]));
    const named = new Set([...doorWordsIn(opened).matchAll(/^ {2}- (mcp__\S+?): /gm)].map((m) => m[1]));
    const split = splits[0]?.split;
    const held = splits[0] ? /** @type {any[]} */ (mcp.heldFor(splits[0].token) || []) : [];
    say(split ? `split: ${Object.entries(split.declared).map(([s, n]) => `${s} ${/** @type {any[]} */ (n).length}`).join(", ")} declared, ${split.bytes} of ${split.room} bytes` : "no split made");

    /** Whether agy declared a tool whole: its words, and its schema's properties beside its own toolSummary. @param {any} d @param {any} t */
    const whole = (d, t) => {
      const props = (/** @type {any} */ s) => Object.keys(s?.properties ?? {}).filter((k) => k !== "toolSummary").sort().join(",");
      return String(d?.description ?? "").includes(String(t.description ?? "").trim()) && props(d?.parametersJsonSchema ?? d?.parameters) === props(t.inputSchema);
    };
    const all = [...held.map((t) => ({ server: "filament", t })), ...SIXTY.map((t) => ({ server: "sixty", t })), ...remoteTools.map((t) => ({ server: "remote", t }))];
    /** @type {string[]} */
    const missing = [];
    /** @type {string[]} */
    const cut = [];
    let declared = 0;
    let door = 0;
    for (const { server, t } of all) {
      const d = decls.get(`mcp_${server}_${t.name}`);
      if (d && whole(d, t)) declared++;
      else if (d) cut.push(`${server}/${t.name}`);
      else if (named.has(`mcp__${server}__${t.name}`)) door++;
      else missing.push(`${server}/${t.name}`);
    }
    met(!!split && held.length > 0, "Filament split the session's budget, and holds its own tools");
    met(decls.has("mcp_filament_mcp"), "Filament's door declared");
    met(!missing.length, `every one of the ${all.length} tools reaches agy's model: ${declared} declared whole, ${door} named at the door${missing.length ? `; neither: ${missing.join(", ")}` : ""}`);
    met(!cut.length, `none declared cut${cut.length ? `: ${cut.join(", ")}` : ""}`);
    const skills = systemOf(opened).match(/<skills>[\s\S]*?<\/skills>/)?.[0] ?? "";
    met(skills.includes("- release-notes (") && skills.includes(skillWords.slice(0, 200)), "the workspace's skill listed whole");
    const asked = SIXTY.find((t) => t.name === loaded);
    if (asked) met(main.flatMap(outcomesOf).join("\n").includes(JSON.stringify(asked.description).slice(1, -1)), `the door's load of sixty/${asked.name} hands its ${asked.description.length} characters whole`);
    else say("(no tool of sixty's left to the door: no load asked)");
    const changed = main.filter((b) => JSON.stringify(b.contents ?? []).includes("context for this session changed")).length;
    met(!changed, `two turns, and neither said Filament's context changed${changed ? ` (${changed} did)` : ""}`);
  } catch (/** @type {any} */ e) {
    failed++;
    say(`NOT  the check ran: ${e?.stack || e}`);
  } finally {
    await shim?.stop().catch(() => {});
    remote.kill();
    stand.close();
    // agy's process lets go of its folder a moment after it ends: the removal is tried again until it does, 7.5 s at
    // most (remove-tree.js).
    await removeTree(root, { tries: 5, delayMs: 500 });
  }
  say(failed ? `${failed} not met` : "all met");
  return failed ? 1 : 0;
}

if (process.argv.includes("--serve-sixty")) serveSixty();
else process.exitCode = await check();

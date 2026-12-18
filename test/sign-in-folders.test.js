// @ts-check
// Where each coding agent of the catalogue keeps its sign-in (core/catalogues.js `signInFolders`), and the credentials
// folders built from it (core/secret-files.js `CREDENTIAL_FOLDERS`): every door that reads that list keeps an agent's
// folder as it keeps `.ssh` — a command read as only reading (bash's reader and PowerShell's), the file route and the
// folder fence of another machine's agents, a coding agent's read or search judged by the session's switch, the loop's
// read, grep, glob and lsp, Filament's MCP Glob and Grep, an attachment, a copy sent to another machine, a patch handed
// to an agent and a file watcher's words. Grok Build's, Copilot's and GLM Agent's folders stand for the agents the list
// written by hand missed; a project's own settings folder of an agent (`.grok/config.toml`) goes as before.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CURSOR_SDK, KNOWN_AGENTS, PROBED_AGENTS, RETIRED_SEEDS } from "../src/core/catalogues.js";
import { CREDENTIAL_FOLDERS, secretFileOf } from "../src/core/secret-files.js";
import { SHELL } from "../src/adapters/tools/shell.js";
import { readOnlyCommand } from "../src/adapters/tools/read-only-commands.js";
import { readOnlyPowerShell } from "../src/adapters/tools/read-only-powershell.js";
import { runHand } from "../src/adapters/tools/hands.js";
import { agentFileRefusal, agentFolderRefusal } from "../src/http/admin/remote.js";
import { McpToolServer } from "../src/http/mcp.js";
import { createAgentPermits } from "../src/app/agent-permits.js";
import { runLsp } from "../src/app/agent/lsp-tool.js";
import { attachments, readJudge } from "../src/app/agent/attach.js";
import { bundleSnapshot, leftOutWhy } from "../src/adapters/git/send.js";
import { heldBack } from "../src/app/sessions/changes-view.js";
import { triggerFields, watchEventOf } from "../src/core/watchers.js";
import { removeDirs } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const BASH = ["git-bash", "bash", "sh"].includes(SHELL.kind);
/** The PATH a command is read with: the system's own folders, none relative to the folder it runs in. */
const ENV = process.platform === "win32" ? {} : { PATH: "/usr/local/bin:/usr/bin:/bin" };
/** What a sign-in file holds, and no agent of another machine is to see. */
const TOKEN = "tok-sign-in-47";
const CRED = /credentials folder/;

let base = "";
/** The chat's folder: Grok Build's, Copilot's and GLM Agent's folders in it, and its own files. */
let root = "";

before(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-sign-ins-")));
  root = join(base, "project");
  for (const d of [join(root, ".grok"), join(root, ".copilot"), join(root, ".config", "glm-acp-agent"), join(root, "src")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(root, ".grok", "auth.json"), `{"token":"${TOKEN}"}\n`);
  writeFileSync(join(root, ".copilot", "config.json"), `{"token":"${TOKEN}"}\n`);
  writeFileSync(join(root, ".config", "glm-acp-agent", "credentials.json"), `{"key":"${TOKEN}"}\n`);
  writeFileSync(join(root, "src", "a.js"), "export const a = 1; // needle\n");
});

after(async () => {
  if (base) await removeDirs(base);
});

/** A credentials folder as its names, as `CREDENTIAL_FOLDERS` holds them. @param {readonly string[]} names */
const named = (names) => names.join("/");

// (fails before: yes — no agent of the catalogue said where it keeps its sign-in: the list was written by hand, with
// Claude Code's and Codex's folders alone)
test("every agent of the catalogue declares where it keeps its sign-in, or why in no folder; the credentials folders hold each, beside those of no agent", () => {
  const agents = [...KNOWN_AGENTS, CURSOR_SDK, ...PROBED_AGENTS, ...Object.values(RETIRED_SEEDS)];
  const listed = CREDENTIAL_FOLDERS.map(named);
  for (const a of agents) {
    const s = a.signInFolders;
    assert.ok(s && Array.isArray(s.folders), `${a.id} declares where it keeps its sign-in`);
    assert.ok(s.folders.length > 0 || !!s.none?.trim(), `${a.id}: a folder, or why none`);
    for (const f of s.folders) {
      assert.match(f, /^~\/[^\\]+[^/]$/, `${a.id}: ${f} from the home folder, with /`);
      assert.ok(listed.includes(f.slice(2).toLowerCase()), `${a.id}: ${f} is a credentials folder`);
    }
    for (const p of s.projects || []) assert.ok(s.folders.includes(`~/${p}`), `${a.id}: ${p}, a project's settings folder, is one of its own`);
  }
  for (const f of ["~/.claude", "~/.codex", "~/.cursor", "~/.grok", "~/.gemini", "~/.copilot", "~/.qoder", "~/.config/glm-acp-agent"])
    assert.ok(agents.some((a) => a.signInFolders.folders.includes(f)), `an agent of the catalogue declares ${f}`);
  // What is no agent's stays: keys, the clouds', the forges', the registries', the hosts', the keyrings and the browsers.
  for (const f of [".ssh", ".gnupg", ".password-store", ".aws", ".azure", ".config/gcloud", "appdata/roaming/gcloud", ".kube", ".docker", "appdata/roaming/docker", "appdata/roaming/docker desktop", ".terraform.d", ".oci", ".config/doctl", ".config/gh", "appdata/roaming/github cli", "appdata/roaming/gh", ".config/git", ".config/configstore", ".gem", ".cargo", ".m2", ".gradle", "appdata/roaming/nuget", ".fly", ".wrangler", ".supabase", ".config/op", ".local/share/keyrings", "library/keychains", "microsoft/credentials", "microsoft/protect", "google/chrome", ".config/google-chrome", ".config/chromium", "microsoft/edge", ".mozilla", "mozilla/firefox"])
    assert.ok(listed.includes(f), `${f} stays a credentials folder`);
  assert.equal(new Set(listed).size, listed.length, "each folder once");
});

// (fails before: yes — `cat .grok/auth.json` and a search of a folder holding .copilot read as only reading for another
// machine's agents: their exec ran it unasked in Ask mode, and their chat's gate in every mode)
test("a command that names an agent's sign-in folder, or searches a folder that holds one, is no read for another machine's agents; the person's reads stay reads", { skip: BASH ? false : `${SHELL.name} is not a bash` }, () => {
  /** @param {string} c @param {boolean} agentsDevice */
  const reads = (c, agentsDevice) => readOnlyCommand(c, { root, shell: SHELL, env: ENV, agentsDevice });
  for (const c of ["cat .grok/auth.json", "head -n 1 .copilot/config.json", "grep token .config/glm-acp-agent/credentials.json", "ls .copilot", "grep -rn token .", "rg --hidden token"]) {
    const theirs = reads(c, true);
    assert.equal(theirs.ok, false, `theirs: ${c}`);
    assert.match(/** @type {{ why: string }} */ (theirs).why, CRED, c);
    assert.deepEqual(reads(c, false), { ok: true }, `the person's: ${c}`);
  }
  for (const c of ["cat src/a.js", "grep -rn needle src"]) assert.deepEqual(reads(c, true), { ok: true }, c);
});

// (fails before: yes — `Get-Content .grok/auth.json` ran unasked in another machine's agents' chat)
test("PowerShell's reader keeps an agent's sign-in folder from another machine's agents, named or below a listing piped on", () => {
  /** @param {string} s @param {boolean} agentsDevice */
  const reads = (s, agentsDevice) => readOnlyPowerShell(s, { root, env: {}, agentsDevice });
  for (const s of ["Get-Content .grok/auth.json", "Get-Content -Path .copilot/config.json", "Get-ChildItem .config/glm-acp-agent", "Get-ChildItem -Recurse -Force | Select-String token"]) {
    const theirs = reads(s, true);
    assert.equal(theirs.ok, false, `theirs: ${s}`);
    assert.match(/** @type {{ why: string }} */ (theirs).why, CRED, s);
    assert.deepEqual(reads(s, false), { ok: true }, `the person's: ${s}`);
  }
  assert.deepEqual(reads("Get-Content src/a.js", true), { ok: true });
});

// (fails before: yes — with the home folder a root, a chat of another machine's agents started in ~/.grok, and the file
// route read .copilot/config.json in their folder)
test("another machine's agents start no chat in an agent's sign-in folder, and the file route reads none of its files", () => {
  const home = join(base, "users", "me");
  const folders = [join(home, ".grok"), join(home, ".copilot"), join(home, ".qoder"), join(home, ".config", "glm-acp-agent"), join(home, ".config", "cursor"), join(home, "AppData", "Roaming", "Anthropic")];
  for (const d of [...folders, join(home, "code")]) mkdirSync(d, { recursive: true });
  const o = { dataDir: join(base, "data"), home, roots: [home], folders: [] };
  for (const cwd of folders) assert.match(String(agentFolderRefusal(cwd, o)), /a credentials folder/, cwd);
  assert.equal(agentFolderRefusal(join(home, "code"), o), null, "a folder of the person's beside them");
  assert.match(agentFileRefusal(root, ".grok/auth.json"), /never read a credentials folder; \.grok\/auth\.json is in \.grok/);
  assert.match(agentFileRefusal(root, ".copilot/config.json"), /never read a credentials folder; \.copilot\/config\.json is in \.copilot/);
  assert.match(agentFileRefusal(root, ".config/glm-acp-agent/credentials.json"), /is in \.config\/glm-acp-agent/);
  assert.equal(agentFileRefusal(root, "src/a.js"), "");
});

// (fails before: yes — a coding agent's Read of .grok/auth.json in another machine's agents' chat ran, and so did its
// search of .copilot)
test("a coding agent's read, search or lsp of an agent's sign-in folder in another machine's agents' chat is refused; under Auto, and in the person's chat, it runs", () => {
  const theirs = (/** @type {any} */ mode = "edit") => createAgentPermits({ rules: [], modeNow: () => mode, learned: null, agentsDevice: true, reads: [] });
  for (const [call, why] of /** @type {[any, RegExp][]} */ ([
    [{ name: "read", input: { path: ".grok/auth.json" } }, /credentials folder \(\.grok\)/],
    [{ name: "grep", input: { pattern: "token", path: ".copilot" } }, /credentials folder \(\.copilot\)/],
    [{ name: "glob", input: { pattern: ".config/glm-acp-agent/*" } }, /credentials folder \(\.config\/glm-acp-agent\)/],
    [{ name: "lsp", input: { action: "symbols", path: ".copilot/config.json" } }, /credentials folder \(\.copilot\)/],
  ])) {
    const v = theirs().judge([call], root);
    assert.equal(v.verdict, "refuse", JSON.stringify(call));
    assert.match(String(v.why), why, JSON.stringify(call));
    assert.equal(theirs("auto").judge([call], root).verdict, "run", `Auto: ${JSON.stringify(call)}`);
    assert.equal(createAgentPermits({ rules: [], modeNow: () => /** @type {const} */ ("edit"), learned: null }).judge([call], root).verdict, "run", `the person's: ${JSON.stringify(call)}`);
  }
  assert.equal(theirs().judge([{ name: "read", input: { path: "src/a.js" } }], root).verdict, "run");
});

// (fails before: yes — the loop's read hand read .grok/auth.json in another machine's agents' chat, its grep found the
// token in .copilot, and its lsp asked of a file there)
test("the loop's read, grep, glob and lsp in another machine's agents' chat keep an agent's sign-in folder, and a search finds none of its files; the person's as before", async () => {
  for (const [name, input] of /** @type {[string, any][]} */ ([
    ["read", { path: ".grok/auth.json" }],
    ["read", { path: ".config/glm-acp-agent/credentials.json" }],
    ["grep", { pattern: "token", path: ".copilot" }],
    ["glob", { pattern: "*", path: ".grok" }],
  ])) {
    await assert.rejects(() => runHand(name, input, { root, theirs: true }), (/** @type {any} */ e) => CRED.test(e.message) && /another machine's agents/.test(e.message), `${name} ${JSON.stringify(input)}`);
    assert.ok(String(await runHand(name, input, { root })).length > 0, `the person's ${name} ${JSON.stringify(input)}`);
  }
  for (const noRg of [false, true]) {
    const found = String(await runHand("grep", { pattern: TOKEN, output: "files" }, { root, theirs: true, noRg }));
    assert.ok(!/auth|config\.json|credentials/.test(found), `theirs (noRg ${noRg}): ${found}`);
    assert.match(String(await runHand("grep", { pattern: TOKEN, path: ".grok", output: "files" }, { root, noRg })), /auth\.json/, `the person's (noRg ${noRg})`);
  }
  const listed = String(await runHand("glob", { pattern: "**/*" }, { root, theirs: true }));
  assert.match(listed, /src\/a\.js/);
  assert.ok(!/auth|config\.json|credentials/.test(listed), listed);
  await assert.rejects(
    () => runLsp({ action: "symbols", path: ".grok/auth.json" }, { root, servers: [], pool: /** @type {any} */ (null), theirs: true }),
    (/** @type {any} */ e) => CRED.test(e.message),
  );
});

// (fails before: yes — Filament's MCP Glob listed .grok's files and its Grep searched .copilot in another machine's
// agents' chat)
test("Filament's MCP Glob and Grep in another machine's agents' chat keep an agent's sign-in folder; the person's chats search it", async () => {
  const srv = new McpToolServer({ bridge: { askClient: async () => "", permitLocal: async () => null, contextForMcpToken: () => null } });
  /** @param {boolean} theirs */
  const at = (theirs) => ({ turn: { done: false, clientTools: { has: () => false }, toolsAt: { ...(theirs ? { agentsChat: true } : {}), dirs: [] } }, conv: { opened: theirs ? { fenced: true } : {} }, cwd: root, upstream: { id: "u", acp: {} }, native: true });
  for (const [name, args] of /** @type {[string, any][]} */ ([
    ["Glob", { pattern: "*", path: join(root, ".grok") }],
    ["Grep", { pattern: "token", path: join(root, ".copilot") }],
  ])) {
    await assert.rejects(() => srv.call(name, args, at(true), {}), CRED, `${name} ${JSON.stringify(args)}`);
    const mine = String(await srv.call(name, args, at(false), {}));
    assert.ok(mine && mine !== "No files found", `the person's ${name}: ${mine}`);
  }
  const listed = String(await srv.call("Glob", { pattern: "**/*" }, at(true), {}));
  assert.ok(listed.includes(join(root, "src", "a.js")), listed);
  assert.ok(!/auth|config\.json|credentials/.test(listed), listed);
});

// (fails before: yes — .copilot/config.json and a .grok folder's file outside the chat's folder attached, whoever asked)
test("an attachment from an agent's sign-in folder is kept whoever asks; a project's own .grok settings attach", async () => {
  const home = join(base, "attach-home");
  mkdirSync(join(home, ".grok"), { recursive: true });
  writeFileSync(join(home, ".grok", "config.toml"), "[model]\n");
  mkdirSync(join(root, ".grok"), { recursive: true });
  writeFileSync(join(root, ".grok", "config.toml"), "[mcp]\n");
  /** @param {boolean} theirs */
  const from = (theirs) => ({ judge: readJudge({ root, rules: [], fenced: !!theirs, reads: [], theirs }), redact: null, pictures: () => [], folders: [root], dataDir: null });
  /** @param {string} item @param {boolean} theirs */
  const refusal = async (item, theirs) => {
    try {
      await attachments([item], from(theirs));
    } catch (/** @type {any} */ e) {
      return String(e.message);
    }
    return "";
  };
  assert.match(await refusal(join(home, ".grok", "config.toml"), false), /in a credentials folder \(\.grok\), which is kept from attachments/);
  assert.match(await refusal(".copilot/config.json", false), /in a credentials folder \(\.copilot\), which is kept from attachments/);
  assert.equal((await attachments([".grok/config.toml"], from(false)))?.files[0].text, "[mcp]\n", "a project's settings attach");
  assert.match(await refusal(".grok/config.toml", true), /another machine's agents never read a credentials folder; "\.grok\/config\.toml" is in \.grok/);
});

/** @param {string} cwd @param {...string} args */
const gitIn = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

// (fails before: yes — a copy sent to another machine took .copilot/config.json and GLM Agent's key, and a repository
// whose top is ~/.copilot was sent whole)
test("a copy sent to another machine leaves an agent's sign-in folder here, and never sends a repository whose top is one; a project's own agent settings go", async (t) => {
  for (const p of [".copilot/config.json", ".config/glm-acp-agent/credentials.json", "home/.qoder-cn/state.json", "AppData/Roaming/Anthropic/configs/default.json", ".config/cursor/cli.json"])
    assert.match(leftOutWhy({ mode: "100644", path: p }), /^in a credentials folder/, p);
  for (const p of [".grok/config.toml", ".cursor/rules/a.mdc", ".qoder/settings.json", ".gemini/settings.json", ".claude/settings.json"]) assert.equal(secretFileOf(p), "", p);
  assert.equal(secretFileOf(".grok/auth.json"), "a secret's file by its name", "a secret's file in a project's settings stays by its name");
  for (const top of [".copilot", join(".config", "glm-acp-agent")]) {
    const dir = join(base, "dots", top);
    mkdirSync(join(dir, "x"), { recursive: true });
    gitIn(dir, "init", "-q");
    writeFileSync(join(dir, "x", "state.json"), "{}\n");
    gitIn(dir, "add", "-A");
    gitIn(dir, "commit", "-q", "-m", "first");
    const b = await bundleSnapshot(dir, { machine: "m", project: "dots" });
    t.after(() => b.ok && b.dir && removeTreeSync(b.dir));
    assert.equal(b.ok, false, top);
    assert.match(b.ok ? "" : b.error, /a credentials folder, or holds one: no copy of it is sent$/, top);
  }
});

// (fails before: yes — a patch handed to an agent showed .copilot/config.json's change, and a file watcher named it)
test("a patch handed to an agent holds back a file in an agent's sign-in folder, and a file watcher counts it unnamed; a project's own agent settings are shown and named", async () => {
  const files = [{ path: ".copilot/config.json" }, { path: ".config/glm-acp-agent/credentials.json" }, { path: ".grok/config.toml" }, { path: "src/a.js" }];
  const held = await heldBack(files, async () => new Map());
  assert.deepEqual([...held].map(([f, why]) => [f.path, why]), [
    [".copilot/config.json", "in a credentials folder (.copilot)"],
    [".config/glm-acp-agent/credentials.json", "in a credentials folder (.config/glm-acp-agent)"],
  ]);
  const r = triggerFields({ kind: "file", glob: "**/*" });
  assert.ok(r.ok);
  const T = new Date(2026, 9, 26, 9).getTime();
  /** @param {string} where @param {string[]} changed */
  const said = (where, changed) => watchEventOf(/** @type {any} */ ({ kind: "file", at: T, after: T - 60_000, place: join(root, where), glob: "**/*", where, added: [], changed, removed: [], away: false }), /** @type {any} */ (r).trigger, () => "Lead").summary;
  assert.equal(said(".copilot", ["config.json"]), "1 file changed in .copilot: 1 file not named");
  assert.equal(said(".config/glm-acp-agent", ["credentials.json"]), "1 file changed in .config/glm-acp-agent: 1 file not named");
  assert.equal(said(".grok", ["config.toml"]), "1 file changed in .grok: config.toml");
});

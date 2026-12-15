// @ts-check
// Add a connector (the owner's word of 10-26: "some well know connectors like github, linear … should be easy like
// Claude code to add … maybe sync with claude code or codex … keeping the maintenence in mind"; the Designer's of
// 10-26): the connectors the marketplaces Filament reads list, nothing kept by hand. The words a row and the second step
// say; the catalogue — a folder's plugin read at once, a repository's looked at in the background and kept by its
// commit, one row per service, Add installing and turning it on with its hooks off —; a look at a real repository that
// fetches its JSON files alone; a marketplace's name to show from its own words; and the sheet on the fake DOM.
// (fails before: yes — Add connector offered only the hand-made form: a command or an address to know)
import { tryRemoveTreeSync } from "../src/files/remove-tree.js";
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { envAsksOf, envTitle } from "../src/core/plugin-parts.js";
import { createConnectorCatalogue, hostOf, programOf } from "../src/app/connector-catalogue.js";
import { createPlugins } from "../src/app/plugins.js";
import { createPluginPlaces } from "../src/app/plugin-places.js";
import { namedIn } from "../src/app/plugin-sources.js";
import {
  BY_HAND, ELSEWHERE_HINT, GET_LIST, GROUPS, IMPORT_WAY, KINDS, LATER, NO_LIST, SEALED, SEARCH_HINT, connectorWelcome, countWords, detailWords, elsewhereWords, isOnline, kindOf, metaWords, moreWords, needWords, needsStep, notYetWords,
  openConnectorPick, readingWords, rowWords, serverWords, setupWords, suggestWords, suggestedOf, testedWords,
} from "../src/ui/harness/lib/connector-pick.js";
import { fakeH, textOf, buttonsOf, writesOf } from "./helpers/fake-dom.js";

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
/** Linear's sign-in step's fold (Product's mock 16), folded, as its words read. */
const OWN_CLIENT = [
  "mcp.linear.app lets no app sign in by itself? Use an app you made there",
  "Return address", "Give it to the app you make on mcp.linear.app's site.",
  "Client ID", "Client secret", "Kept sealed with the sign-in, never shown again.",
  "When the service refuses Filament, this opens by itself, with what it said and a link to its guide.",
].join("|");
/** @type {string[]} */
const made = [];
const tmp = (/** @type {string} */ tag) => {
  const d = mkdtempSync(join(tmpdir(), `filament-cpick-${tag}-`));
  made.push(d);
  return d;
};
// git's read-only packs among them, which the desktop app's Node will not delete as they are.
after(() => { for (const d of made) tryRemoveTreeSync(d); });

/** A value a server reads, as the look gives it. @param {string} key @param {string} title @param {Record<string, any>} [o] */
const ask = (key, title, o = {}) => ({ key, type: /** @type {const} */ ("string"), title, description: "", default: null, options: [], sensitive: true, required: true, env: true, ...o });
/** A look. @param {Record<string, any>} [o] */
const lookOf = (o = {}) => ({ title: "", description: "", servers: [], asks: [], lsp: 0, skills: 0, hooks: 0, commands: 0, agents: 0, ...o });
/** A marketplace as the sources list it. @param {string} id @param {"claude" | "codex" | "added"} from @param {string} name */
const market = (id, from, name) => ({ id, from, name, title: name, description: "", owner: "", root: "", origin: "", updated: "2026-10-20", count: 0, error: "" });

describe("the words", () => {
  test("a row: only what a person must bring, else nothing; where it connects or what it runs on its title's hover (the Designer's of 10-26)", () => {
    const github = { servers: [{ remote: true, host: "api.githubcopilot.com", runs: "", program: "", missing: false }], needs: ["Personal access token"], more: { skills: 0, hooks: 0, commands: 0, agents: 0 }, marketFrom: "claude", market: "claude-plugins-official" };
    assert.deepEqual([rowWords(github), detailWords(github), isOnline(github)], ["Needs a personal access token", "Connects to api.githubcopilot.com", true]);
    const play = { servers: [{ remote: false, host: "", runs: "npx @playwright/mcp", program: "Node.js", missing: false }], needs: [], more: { skills: 2, hooks: 1, commands: 0, agents: 0 }, marketFrom: "codex", market: "openai" };
    assert.deepEqual([rowWords(play), detailWords(play), isOnline(play)], ["", "Runs on this computer: npx @playwright/mcp · also adds 2 skills and a hook · from Codex's marketplace", false]);
    const boost = { servers: [{ remote: false, host: "", runs: "php artisan boost:mcp", program: "PHP", missing: true }], needs: ["Tfe token"], more: { skills: 0, hooks: 0, commands: 0, agents: 0 }, marketFrom: "claude" };
    assert.equal(rowWords(boost), "Needs PHP (not found on this computer) and a tfe token");
    assert.equal(serverWords({ servers: [{ remote: true, host: "", runs: "${ENDPOINT}/mcp" }, { remote: true, host: "", runs: "" }] }), "Connects to an address you give");
    assert.deepEqual([needWords([]), needWords(["API key"]), needWords(["Endpoint", "Access token"]), needWords(["a", "b", "c"]), needWords([], ["uv", "uv"])], ["", "Needs an API key", "Needs an endpoint and an access token", "Needs 3 values", "Needs uv (not found on this computer)"]);
    // (changed with the owner's of 12-10: Library redesign — the catalogue's kind filter names those that run here "On
    // this computer", and its groups say the same)
    assert.deepEqual(GROUPS, { mine: "Already in Claude Code", online: "Online services", local: "On this computer" });
    // A row's line under its words (mock 14): what it needs, then what else its plugin adds, which its sheet shows first.
    assert.deepEqual([metaWords(github), metaWords(play), metaWords({ ...boost, more: { skills: 1, hooks: 0, commands: 1, agents: 0 } }), metaWords({ servers: [], needs: [], more: { skills: 0, hooks: 0, commands: 0, agents: 0 } })], [
      "Needs a personal access token",
      "Comes with 2 skills and a hook: you'll see everything it adds first",
      "Needs PHP (not found on this computer) and a tfe token · comes with a skill and a command: you'll see everything it adds first",
      "",
    ]);
    assert.deepEqual([kindOf({ ...github, installedIn: ["Claude Code"] }), kindOf(github), kindOf(play), kindOf({ servers: [], installedIn: [] })], ["mine", "online", "local", "local"]);
    assert.deepEqual(KINDS.map(([k, w]) => `${k}:${w}`), ["all:All", "online:Online services", "local:On this computer", "mine:Already in Claude Code"]);
    assert.equal(moreWords({ skills: 1, hooks: 0, commands: 3, agents: 1 }), "also adds a skill, 3 commands and an agent");
    assert.deepEqual([countWords({ claude: 52, codex: 4, added: 0 }), countWords({ claude: 0, codex: 1, added: 2 })], ["52 connectors from Claude Code's marketplace · 4 from Codex's", "1 connector from Codex's marketplace · 2 from marketplaces you added"]);
    assert.deepEqual([readingWords(87, 312), readingWords(1, 312)], ["Reading plugins: 225 of 312 done — more connectors appear as they're read.", "Reading plugins: 311 of 312 done — more connectors appear as they're read."]);
    assert.equal(notYetWords("figma"), `Nothing is named like "figma" yet — it may still turn up as the plugins are read.`);
    assert.deepEqual(LATER, { reading: "Checking…", failed: "Couldn't be read" });
    assert.equal(SEARCH_HINT, "Search by name, like GitHub or Linear");
  });

  // (changed with the owner's of 12-10: Library redesign — the setup is a sheet of its own, Finish setting up <it>, whose
  // description says where it was added: its words say what it needs and where it works, no longer that it was added)
  test("the setup's words: a token, a sign-in, one that runs here; the strip's step for what it needs; a test's answer", () => {
    const s = { title: "GitHub", servers: [{ remote: true, host: "api.githubcopilot.com", runs: "" }], needs: [ask("GITHUB_PERSONAL_ACCESS_TOKEN", "Personal access token")] };
    assert.equal(setupWords(s, "all chats", "token"), "GitHub needs your personal access token before it works.");
    assert.equal(setupWords({ ...s, title: "Linear", servers: [{ remote: true, host: "mcp.linear.app", runs: "" }], needs: [] }, "all chats", "sign-in"), "Sign in on mcp.linear.app so its tools can reach your account. Filament signs in once, for every chat that has Linear.");
    assert.equal(setupWords({ title: "Playwright", servers: [{ remote: false, host: "", runs: "npx @playwright/mcp" }], needs: [] }, "Work", "local"), "Playwright runs on this computer when a chat uses it. Test starts it, as a chat would, then stops it.");
    const linear = { title: "Linear", servers: [{ remote: true, host: "mcp.linear.app", runs: "" }], needs: [] };
    assert.deepEqual([setupWords(linear, "all chats", "waiting"), setupWords(linear, "all chats", "testing"), setupWords(linear, "all chats", "signed", 23), setupWords(linear, "all chats", "connecting")], [
      "Waiting for you on mcp.linear.app…",
      "Signed in on mcp.linear.app: testing…",
      "Signed in on mcp.linear.app · 23 tools. Tested just now.",
      "Connecting to mcp.linear.app…",
    ]);
    assert.deepEqual([setupWords(linear, "all chats", "connected"), setupWords(linear, "Work", "connected")], ["Linear works in every chat from its next message.", "Linear works in every chat in Work from its next message."]);
    assert.deepEqual([needsStep(s), needsStep({ needs: [ask("WORKSPACE", "Workspace", { sensitive: false })] }), needsStep({ needs: [ask("A", "A"), ask("B", "B")] })], ["Your token", "Its workspace", "Its values"]);
    assert.deepEqual([testedWords({ ok: true, tools: [{}, {}] }), testedWords({ ok: true, tools: [{ readOnly: true }, {}, {}] }), testedWords({ ok: false, words: "The server refused: 401." })],
      ["Connected · 2 tools", "Connected · 3 tools: 1 only read", "The server refused: 401."]);
  });

  // (fails before: #31 — setup promised a local launch even for a Desktop-only connector)
  test("the picker and setup explain a host requirement before Test", () => {
    const words = "Requires the desktop host.";
    const servers = [{ remote: false, host: "", runs: "node", readiness: { blocked: true, kind: "host", words } }];
    const item = { title: "Notes", needs: [], servers };
    assert.equal(rowWords(item), words);
    assert.equal(setupWords(item, "all chats", "local"), words);
  });

  test("an address's host: a default read in, one a value you give makes said as none; a name from its marketplace's own words", () => {
    assert.deepEqual([hostOf("https://mcp.linear.app/mcp"), hostOf("${LOGFIRE_URL:-https://logfire-us.pydantic.dev/mcp}"), hostOf("${SOURCEGRAPH_ENDPOINT}/.api/mcp"), hostOf("not an address")],
      ["mcp.linear.app", "logfire-us.pydantic.dev", "", ""]);
    assert.deepEqual([namedIn("Official GitHub MCP server for repositories", "github"), namedIn("Laravel Boost's MCP server", "laravel-boost"), namedIn("a server for sentry", "sentry"), namedIn("nothing here", "linear")],
      ["GitHub", "Laravel Boost", "", ""]);
  });
});

describe("the catalogue", () => {
  /**
   * The catalogue over stand-ins: two marketplaces, a folder's plugin and a repository's, what is installed and on;
   * more entries of Claude Code's after them (`more`), Anthropic's directory's listings (`directory`), which the picker
   * does not read, and how many looks run at once.
   * @param {{ dataDir?: string, installed?: any[], on?: Record<string, { on: boolean, here: boolean, from?: string }>, env?: Record<string, string>, more?: any[], directory?: any[], atOnce?: number }} [o]
   */
  const withCatalogue = (o = {}) => {
    const dataDir = o.dataDir || tmp("cat");
    const claude = market("claude/official", "claude", "claude-plugins-official");
    const codex = market("codex/openai", "codex", "openai-curated");
    const entries = [
      { market: claude, installedIn: ["Claude Code"], entry: { name: "github", title: "GitHub", description: "Official GitHub MCP server", version: "", category: "", author: "", homepage: "", source: { kind: "path", path: "/m/github" } } },
      { market: claude, installedIn: [], entry: { name: "linear", title: "Linear", description: "Linear issues", version: "", category: "", author: "", homepage: "", source: { kind: "github", repo: "acme/linear", ref: "", sha: "abc123", path: "" } } },
      { market: claude, installedIn: [], entry: { name: "code-review", title: "Code review", description: "Reviews code", version: "", category: "", author: "", homepage: "", source: { kind: "path", path: "/m/review" } } },
      { market: codex, installedIn: ["Codex"], entry: { name: "github", title: "GitHub", description: "Codex's GitHub", version: "", category: "", author: "", homepage: "", source: { kind: "path", path: "/x/github" } } },
      { market: codex, installedIn: [], entry: { name: "figma", title: "Figma", description: "Design files", version: "", category: "", author: "", homepage: "", source: { kind: "path", path: "/x/figma" } } },
      ...(o.more || []).map((entry) => ({ market: claude, installedIn: [], entry: { version: "", category: "", author: "", homepage: "", ...entry } })),
    ];
    /** @type {{ entry: any, kind: string }[]} */
    const looked = [];
    /** @type {((v: any) => void)[]} */
    const remote = [];
    const looks = /** @type {Record<string, any>} */ ({
      "/m/github": lookOf({ servers: [{ name: "github", spec: { url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}" } } }], asks: [ask("GITHUB_PERSONAL_ACCESS_TOKEN", "Personal access token")] }),
      "/m/review": lookOf({ skills: 2 }),
      "/x/github": lookOf({ servers: [{ name: "github", spec: { url: "https://other.example/mcp" } }] }),
      "/x/figma": lookOf({ servers: [{ name: "figma", spec: { command: "npx", args: ["figma-mcp"] } }], skills: 3, hooks: 1 }),
    });
    /** @type {any[]} */
    const installs = [];
    /** @type {any[]} */
    const turns = [];
    const installed = o.installed || [];
    const plugins = {
      look: async (/** @type {any} */ entry, /** @type {any} */ kind) => {
        looked.push({ entry, kind });
        if (entry.source.kind === "path") return looks[entry.source.path];
        return new Promise((r) => remote.push(r));
      },
      list: () => installed,
      get: (/** @type {string} */ id) => ({ id, title: "Linear", parts: { servers: [{ name: "linear", as: "linear", runs: "https://mcp.linear.app/mcp", remote: true }] } }),
      install: async (/** @type {any} */ x) => { installs.push(x); installed.push({ id: `${x.name}@claude-plugins-official`, name: x.name, parts: { servers: [{}] } }); return { id: `${x.name}@claude-plugins-official` }; },
      setupAt: () => ({ on: new Set(["linear"]), needs: [] }),
    };
    const places = {
      turn: (/** @type {string} */ id, /** @type {any} */ x) => { turns.push({ id, ...x }); return {}; },
      at: (/** @type {string} */ id, /** @type {string} */ place) => ({ place, label: place === "all" ? "all chats" : "Work", on: !!o.on?.[id]?.on, here: !!o.on?.[id]?.here }),
      placeOn: (/** @type {string} */ id) => o.on?.[id]?.from ?? (o.on?.[id]?.on ? "all" : null),
    };
    const sources = {
      allEntries: () => ({ markets: [claude, codex], entries }),
      entry: (/** @type {string} */ from, /** @type {string} */ name) => ({ market: from === "claude/official" ? claude : codex, entry: entries.find((e) => e.market.id === from && e.entry.name === name)?.entry }),
      add: async () => ({}),
      // Get plugins' page of a marketplace or of the directory, and what the apps here have: Claude Code's Code review,
      // Codex's Figma.
      entries: (/** @type {string} */ id) => {
        if (id === "directory") return { market: { id: "directory", name: "anthropic-plugin-directory", updated: "2026-12-01T00:00:00Z" }, total: o.directory?.length || 0, plugins: o.directory || [] };
        const of = entries.filter((e) => e.market.id === id);
        return { market: of[0].market, total: of.length, plugins: of.map((e) => ({ ...e.entry, where: "", installedIn: e.installedIn })) };
      },
      found: () => ({
        claude: { installed: [{ name: "code-review", title: "Code review", description: "", version: "1", marketplace: "claude-plugins-official", path: "/m/review", from: "claude", enabled: null, error: "", addFrom: "claude/official" }] },
        codex: { installed: [{ name: "figma", title: "Figma", description: "", version: "1", marketplace: "openai-curated", path: "/x/figma", from: "codex", enabled: true, error: "", addFrom: "codex/openai" }] },
      }),
    };
    const cat = createConnectorCatalogue({ dataDir, sources: /** @type {any} */ (sources), plugins: /** @type {any} */ (plugins), places: /** @type {any} */ (places), env: o.env || {}, ...(o.atOnce ? { atOnce: o.atOnce } : {}) });
    return { cat, dataDir, looked, remote, installs, turns };
  };

  test("a folder's plugin is read at once, a repository's in the background and kept by its commit; one row per service, Claude Code's first", async () => {
    const t = withCatalogue();
    const first = await t.cat.list({});
    assert.deepEqual(first.connectors.map((r) => `${r.title}@${r.marketFrom}`), ["Figma@codex", "GitHub@claude"], "Codex's GitHub is the same service; Code review brings no connector");
    assert.deepEqual([first.reading, first.counts], [1, { claude: 1, codex: 1, added: 0 }]);
    const gh = first.connectors.find((r) => r.name === "github");
    assert.deepEqual([gh?.servers, gh?.needs, gh?.installedIn, gh?.on, gh?.plugin], [[{ name: "github", remote: true, host: "api.githubcopilot.com", runs: "https://api.githubcopilot.com/mcp/", program: "", missing: false }], ["Personal access token"], ["Claude Code"], null, null]);
    assert.deepEqual(first.connectors.find((r) => r.name === "figma")?.more, { skills: 3, hooks: 1, commands: 0, agents: 0 });
    assert.deepEqual(first.connectors.find((r) => r.name === "figma")?.servers.map((s) => [s.program, s.missing]), [["Node.js", true]], "npx on no PATH: Node.js not found here");
    // The repository's look comes in; the next list has it, and it is kept for a catalogue started again.
    t.remote[0](lookOf({ servers: [{ name: "linear", spec: { url: "https://mcp.linear.app/mcp" } }] }));
    await flush();
    await new Promise((r) => setTimeout(r, 600));
    const next = await t.cat.list({});
    assert.deepEqual([next.reading, next.connectors.map((r) => r.title)], [0, ["Figma", "GitHub", "Linear"]]);
    assert.ok(existsSync(join(t.dataDir, "plugins", "looks.json")));
    assert.match(readFileSync(join(t.dataDir, "plugins", "looks.json"), "utf8"), /github:acme\/linear#@abc123/);
    const again = withCatalogue({ dataDir: t.dataDir });
    const kept = await again.cat.list({});
    assert.deepEqual([kept.reading, kept.connectors.map((r) => r.title), again.looked.filter((l) => l.entry.source.kind !== "path").length], [0, ["Figma", "GitHub", "Linear"], 0], "kept: not looked at again");
  });

  // A fresh failure in the current format still delays a retry even when older looks are discarded.
  test("a failed look waits an hour, then is looked at again", async () => {
    const withFailed = (/** @type {number} */ ago) => {
      const dataDir = tmp("looks-failed");
      mkdirSync(join(dataDir, "plugins"), { recursive: true });
      writeFileSync(join(dataDir, "plugins", "looks.json"), JSON.stringify({ version: 3, looks: { "github:acme/linear#@abc123": { at: Date.now() - ago, error: "It could not be fetched: timed out" } } }));
      return withCatalogue({ dataDir });
    };
    const fresh = withFailed(30 * 60_000);
    const held = await fresh.cat.list({});
    assert.deepEqual([held.reading, held.failed, fresh.looked.filter((l) => l.entry.source.kind !== "path").length], [0, 1, 0], "half an hour on: still failed");
    const stale = withFailed(61 * 60_000);
    const read = await stale.cat.list({});
    assert.deepEqual([read.reading, read.failed, stale.looked.filter((l) => l.entry.source.kind !== "path").length], [1, 0, 1], "an hour on: looked at again");
  });

  // (fails before: yes — a search answered nothing of the plugins not read yet, so "figma" read as no connector for the
  // minutes the hundreds queued before it took, and the one looked for waited behind them; the review of 10-31: those it
  // names were read in their marketplace's order, a name that only mentions it before the one named so)
  test("a search names the plugins not read yet and those that could not be; those it names are read next, as their rows stand; how many of how many are read", async () => {
    const repo = (/** @type {string} */ name, /** @type {string} */ title, /** @type {string} */ description) => ({ name, title, description, source: { kind: "github", repo: `acme/${name}`, ref: "", sha: `${name}1`, path: "" } });
    const t = withCatalogue({ atOnce: 1, more: [repo("asana", "Asana", "Asana tasks"), repo("box", "Box", "Box files"), repo("notes", "Notes", "Notes kept in Notion"), repo("notion", "Notion", "Notion pages"), { name: "notion-sync", title: "Notion sync", description: "Syncs Notion", source: { kind: "npm", package: "notion-sync", version: "" } }] });
    const first = await t.cat.list({});
    assert.deepEqual([first.readable, first.reading, first.pending], [5, 5, []], "five read from a repository, none read yet; nothing searched, nothing pending");
    assert.deepEqual(t.looked.filter((l) => l.entry.source.kind !== "path").map((l) => l.entry.name), ["linear"], "one at a time: Linear first, in the marketplace's order");
    const searched = await t.cat.list({ q: "notion" });
    const row = (/** @type {Record<string, any>} */ o) => ({ from: "claude/official", market: "claude-plugins-official", marketFrom: "claude", ...o });
    assert.deepEqual([searched.connectors, searched.pending], [[], [
      row({ name: "notion", title: "Notion", line: "Notion pages", state: "reading" }),
      row({ name: "notion-sync", title: "Notion sync", line: "Syncs Notion", state: "failed", why: "Filament does not fetch it" }),
      row({ name: "notes", title: "Notes", line: "Notes kept in Notion", state: "reading" }),
    ]], "a name that starts with the search first");
    // Linear's look comes in: Notion is read next — ahead of Notes, which only mentions it, and of Asana and Box, queued
    // before them both.
    t.remote[0](lookOf());
    await flush();
    assert.deepEqual(t.looked.filter((l) => l.entry.source.kind !== "path").map((l) => l.entry.name), ["linear", "notion"]);
    t.remote[1](lookOf({ servers: [{ name: "notion", spec: { url: "https://mcp.notion.com/mcp" } }] }));
    await flush();
    assert.deepEqual(t.looked.filter((l) => l.entry.source.kind !== "path").map((l) => l.entry.name), ["linear", "notion", "notes"]);
    const found = await t.cat.list({ q: "notion" });
    assert.deepEqual([found.connectors.map((r) => r.title), found.pending.map((p) => p.name), found.readable, found.reading], [["Notion"], ["notion-sync", "notes"], 5, 3], "read: a connector, no longer pending");
  });

  test("found by name, a name that starts with the search first; a value Filament's environment holds is not needed; where each is on", async () => {
    const t = withCatalogue({ env: { GITHUB_PERSONAL_ACCESS_TOKEN: "x" }, installed: [{ id: "figma@openai-curated", name: "figma", parts: { servers: [{}] } }], on: { "figma@openai-curated": { on: true, here: false } } });
    assert.deepEqual((await t.cat.list({ q: "git" })).connectors.map((r) => r.title), ["GitHub"]);
    assert.deepEqual((await t.cat.list({ q: "design" })).connectors.map((r) => r.title), ["Figma"]);
    const all = await t.cat.list({ place: "project:p1" });
    assert.deepEqual(all.connectors.find((r) => r.name === "github")?.needs, [], "its token is in Filament's environment");
    assert.deepEqual([all.connectors.find((r) => r.name === "figma")?.plugin, all.connectors.find((r) => r.name === "figma")?.on], ["figma@openai-curated", "all"], "on from your defaults, seen from a project");
    const here = withCatalogue({ installed: [{ id: "figma@openai-curated", name: "figma", parts: { servers: [{}] } }], on: { "figma@openai-curated": { on: true, here: true } } });
    assert.equal((await here.cat.list({ place: "project:p1" })).connectors.find((r) => r.name === "figma")?.on, "here");
    // On for Work, the Space of yours that shows the project: by its name.
    const space = withCatalogue({ installed: [{ id: "figma@openai-curated", name: "figma", parts: { servers: [{}] } }], on: { "figma@openai-curated": { on: true, here: false, from: "project:w1" } } });
    const figma = (await space.cat.list({ place: "project:p1" })).connectors.find((r) => r.name === "figma");
    assert.deepEqual([figma?.on, figma?.onIn], ["all", "Work"]);
    // The program a server runs, found where the PATH Filament starts it with has it.
    const bin = tmp("bin");
    const file = join(bin, process.platform === "win32" ? "npx.cmd" : "npx");
    const found = withCatalogue({ env: { PATH: bin, PATHEXT: ".EXE;.CMD" } });
    const missing = (await found.cat.list({})).connectors.find((r) => r.name === "figma")?.servers[0];
    assert.equal(missing?.missing, true);
    assert.equal(missing?.readiness?.kind, "launcher");
    writeFileSync(file, "");
    chmodSync(file, 0o755);
    assert.deepEqual((await found.cat.list({})).connectors.find((r) => r.name === "figma")?.servers.map((s) => [s.program, s.missing]), [["Node.js", false]]);
  });

  test("a server's program by the name a person knows; a path or a value in it is not looked for", () => {
    const none = { env: { PATH: "/bin" }, isFile: () => false };
    const programs = [programOf({ command: "uvx", args: [] }, none), programOf({ command: "php" }, none), programOf({ command: "C:\\tools\\x.exe" }, none), programOf({ command: "${CLAUDE_PLUGIN_ROOT}/run" }, none), programOf({ url: "https://x.dev" }, none), programOf({ command: "cmd.exe" }, { ...none, isFile: () => true })];
    assert.deepEqual(programs.map((p) => p.readiness?.kind), ["launcher", "launcher", "unknown", "unknown", undefined, "unknown"]);
    assert.deepEqual(programs.map(({ program, missing }) => ({ program, missing })), [
      { program: "uv", missing: true }, { program: "PHP", missing: true }, { program: "x", missing: false }, { program: "run", missing: false }, { program: "", missing: false }, { program: "cmd", missing: false },
    ]);
  });

  test("Add installs the plugin where it is not yet, turns it on at the place with its hooks off, and answers its setup; installed already, it only turns it on", async () => {
    const t = withCatalogue();
    const s = await t.cat.add({ from: "claude/official", name: "linear", place: "all" });
    assert.deepEqual(t.installs, [{ from: "claude/official", name: "linear" }]);
    assert.deepEqual(t.turns, [{ id: "linear@claude-plugins-official", place: "all", on: true, hooks: false }]);
    assert.deepEqual(s, { plugin: "linear@claude-plugins-official", title: "Linear", place: "all", label: "all chats", on: false, servers: [{ name: "linear", remote: true, host: "mcp.linear.app", runs: "https://mcp.linear.app/mcp", program: "", missing: false }], needs: [] });
    await t.cat.add({ from: "claude/official", name: "linear", place: "project:p1" });
    assert.equal(t.installs.length, 1, "installed once");
    assert.deepEqual(t.turns.at(-1), { id: "linear@claude-plugins-official", place: "project:p1", on: true, hooks: false });
  });

  // (fails before: yes — Product's Library redesign of 12-10, mock 20: Get plugins' cards had no way to say what a plugin
  // brings, nor that it is installed here)
  // (changed with the owner's of 12-10: a card's repository not looked at yet is looked at in the background — before,
  // none was fetched for a card, and Anthropic's directory's, which the picker never reads, said nothing)
  test("Get plugins' cards: what each brings, read in its folder, a repository's looked at in the background and said once in; the plugin installed that each is, by its id or its name", async () => {
    const t = withCatalogue({ installed: [{ id: "github@claude-plugins-official", name: "github", parts: { servers: [{}] } }, { id: "figma@elsewhere", name: "figma", parts: {} }] });
    const brings = (/** @type {Record<string, number>} */ o) => ({ servers: 0, lsp: 0, skills: 0, hooks: 0, commands: 0, agents: 0, ...o });
    const card = (/** @type {any} */ p) => [p.name, p.installed, p.brings, !!p.reading];
    const first = await t.cat.entries("claude/official");
    assert.deepEqual([first.reading, first.plugins.map(card)], [1, [
      ["github", "github@claude-plugins-official", brings({ servers: 1 }), false],
      ["linear", "", null, true],
      ["code-review", "", brings({ skills: 2 }), false],
    ]]);
    assert.deepEqual([t.looked.filter((l) => l.entry.source.kind !== "path").map((l) => l.entry.name), t.cat.busy()], [["linear"], 1], "Linear's repository is looked at for its card");
    // Its look comes in: the card has it, and the picker reads it from what was kept, not again.
    t.remote[0](lookOf({ servers: [{ name: "linear", spec: { url: "https://mcp.linear.app/mcp" } }], hooks: 1 }));
    await flush();
    const next = await t.cat.entries("claude/official");
    assert.deepEqual([next.reading, next.plugins.map(card)[1]], [0, ["linear", "", brings({ servers: 1, hooks: 1 }), false]]);
    assert.deepEqual([(await t.cat.list({})).reading, t.looked.filter((l) => l.entry.source.kind !== "path").length], [0, 1]);
    // What the apps here have, read in the folders they keep them in: Figma installed here from another source.
    const found = await t.cat.found();
    assert.deepEqual([...found.claude.installed, ...found.codex.installed].map(card), [
      ["code-review", "", brings({ skills: 2 }), false],
      ["figma", "figma@elsewhere", brings({ servers: 1, skills: 3, hooks: 1 }), false],
    ]);
    assert.deepEqual([...new Set(t.looked.filter((l) => l.entry.source.kind === "path" && l.entry.source.path === "/x/figma").map((l) => l.kind))], ["codex"], "Codex's read in Codex's format");
  });

  // (fails before: yes — the review of 12-10: the directory's cards were keyed by looks nothing ever made, as the picker
  // reads no directory, so each said nothing of what it brings)
  test("Anthropic's directory's cards: their repositories looked at in Claude Code's format, the page shown before those the picker queued", async () => {
    const repo = (/** @type {string} */ name) => ({ name, title: name, description: "", source: { kind: "github", repo: `acme/${name}`, ref: "", sha: `${name}1`, path: "" } });
    const listing = (/** @type {string} */ name) => ({ name, title: name, summary: "", version: "", source: { kind: "git", url: `https://github.com/someone/${name}`, ref: "", sha: `${name}-reviewed`, path: "" } });
    const t = withCatalogue({ atOnce: 1, more: [repo("asana"), repo("box")], directory: [listing("superpowers"), listing("frontend-design")] });
    await t.cat.list({});
    const remotes = () => t.looked.filter((l) => l.entry.source.kind !== "path").map((l) => l.entry.name);
    assert.deepEqual(remotes(), ["linear"], "the picker's first, one at a time");
    const page = await t.cat.entries("directory");
    assert.deepEqual([page.reading, page.plugins.map((/** @type {any} */ p) => [p.name, p.brings, p.reading])], [2, [["superpowers", null, true], ["frontend-design", null, true]]]);
    t.remote[0](lookOf());
    await flush();
    assert.deepEqual(remotes(), ["linear", "superpowers"], "the page shown next, ahead of Asana and Box");
    t.remote[1](lookOf({ skills: 14, hooks: 1 }));
    await flush();
    assert.deepEqual(remotes(), ["linear", "superpowers", "frontend-design"]);
    assert.equal(t.looked.find((l) => l.entry.name === "superpowers")?.kind, "claude");
    const again = await t.cat.entries("directory");
    assert.deepEqual([again.reading, again.plugins.map((/** @type {any} */ p) => [p.name, p.brings?.skills ?? null, !!p.reading])], [1, [["superpowers", 14, false], ["frontend-design", null, true]]]);
  });

  // (fails before: yes — #31, a pinned look that lost a switch was trusted indefinitely)
  for (const version of [1, 2]) test(`a look in format ${version} is looked at again`, async () => {
    const dataDir = tmp("looks-old");
    mkdirSync(join(dataDir, "plugins"), { recursive: true });
    writeFileSync(join(dataDir, "plugins", "looks.json"), JSON.stringify({ version, looks: { "github:acme/linear#@abc123": { at: Date.now(), look: lookOf({ hooks: 3 }) } } }));
    const t = withCatalogue({ dataDir });
    const read = await t.cat.list({});
    assert.deepEqual([read.reading, t.looked.filter((l) => l.entry.source.kind !== "path").length], [1, 1]);
  });
});

describe("a look at a repository", () => {
  const git = (/** @type {string} */ cwd, /** @type {string[]} */ args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" }).toString();

  test("its files listed at the commit, its JSON fetched alone, its Markdown counted: servers, the values they read, skills and commands", async () => {
    const src = tmp("repo");
    const at = join(src, "plugins", "demo");
    for (const d of [join(at, ".claude-plugin"), join(at, "skills", "one"), join(at, "commands"), join(src, "big")]) mkdirSync(d, { recursive: true });
    writeFileSync(join(at, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "demo", description: "A demo" }));
    writeFileSync(join(at, ".mcp.json"), JSON.stringify({ demo: { type: "http", url: "https://demo.example/mcp", headers: { Authorization: "Bearer ${DEMO_API_KEY}" } } }));
    writeFileSync(join(at, "skills", "one", "SKILL.md"), "---\nname: one\ndescription: x\n---\nbody");
    writeFileSync(join(at, "commands", "go.md"), "go");
    writeFileSync(join(src, "big", "data.bin"), "x".repeat(200_000));
    git(src, ["init", "-q"]);
    git(src, ["add", "-A"]);
    git(src, ["commit", "-q", "-m", "one"]);
    // A server that hands out a filtered fetch and a blob by its id, as GitHub does.
    git(src, ["config", "uploadpack.allowFilter", "true"]);
    git(src, ["config", "uploadpack.allowAnySHA1InWant", "true"]);
    const sha = git(src, ["rev-parse", "HEAD"]).trim();
    const dataDir = tmp("look");
    const plugins = createPlugins({ dataDir, sources: /** @type {any} */ ({}), key: () => null });
    const url = `file://${src.replace(/\\/g, "/")}`;
    const look = await plugins.look(/** @type {any} */ ({ name: "demo", title: "Demo", description: "", source: { kind: "git", url, ref: "", sha, path: "plugins/demo" } }), "claude");
    assert.deepEqual(look.servers, [{ name: "demo", spec: { url: "https://demo.example/mcp", headers: { Authorization: "Bearer ${DEMO_API_KEY}" } } }]);
    assert.deepEqual(look.asks.map((a) => [a.key, a.title, a.sensitive, a.required]), [["DEMO_API_KEY", "API key", true, true]]);
    assert.deepEqual([look.title, look.skills, look.commands, look.hooks, look.agents], ["Demo", 1, 1, 0, 0]);
    assert.equal(existsSync(join(dataDir, "plugins", "tmp")) ? (await import("node:fs")).readdirSync(join(dataDir, "plugins", "tmp")).length : 0, 0, "its folder let go");
    await assert.rejects(plugins.look(/** @type {any} */ ({ name: "x", source: { kind: "git", url, ref: "", sha, path: "plugins/none" } }), "claude"), /holds no folder plugins\/none/);
  });

  // The desktop app's Node (Electron 45's) refuses to delete a read-only file on Windows, which plain Node does: there
  // every look failed on its cleanup and its folder stayed (10-26). Checked by hand under Electron's Node; here, that
  // the removal clears them and a start with such folders left goes on.
  test("a folder of git's read-only packs is removed whole; a start with such folders left in tmp removes them and starts", () => {
    const packOf = (/** @type {string} */ dir) => {
      const pack = join(dir, ".git", "objects", "pack");
      mkdirSync(pack, { recursive: true });
      writeFileSync(join(pack, "p.pack"), "x");
      chmodSync(join(pack, "p.pack"), 0o444);
      return dir;
    };
    const d = tmp("ro");
    assert.equal(tryRemoveTreeSync(packOf(join(d, "look-1"))), true);
    assert.equal(existsSync(join(d, "look-1")), false);
    assert.equal(tryRemoveTreeSync(join(d, "never-there")), true, "nothing there: gone");
    const dataDir = tmp("ro-start");
    packOf(join(dataDir, "plugins", "tmp", "look-2"));
    createPlugins({ dataDir, sources: /** @type {any} */ ({}), key: () => null });
    assert.equal(existsSync(join(dataDir, "plugins", "tmp")), false);
  });
});

describe("a value a server reads", () => {
  test("titled in words, the service's name dropped; a secret by its name; one with a default not needed", () => {
    assert.deepEqual([envTitle("GITHUB_PERSONAL_ACCESS_TOKEN", "github"), envTitle("API_KEY", "pinecone"), envTitle("SOURCEGRAPH_ENDPOINT", "sourcegraph")], ["Personal access token", "API key", "Endpoint"]);
    const asks = envAsksOf([{ spec: { url: "${HOST:-https://x.dev}/mcp", headers: { Authorization: "Bearer ${ACME_TOKEN}" }, env: { ROOT: "${CLAUDE_PLUGIN_ROOT}" } } }], "acme", [ask("ACME_TOKEN", "Token", { env: false })]);
    assert.deepEqual(asks.map((a) => [a.key, a.title, a.sensitive, a.required, a.default]), [["HOST", "Host", false, false, "https://x.dev"]], "Filament's own names and the plugin's own asks are not asked again");
  });

  test("its plugin's server waits for it, Filament's environment fills it, a value set at the place fills it over that", async () => {
    const folder = tmp("gh");
    mkdirSync(join(folder, ".claude-plugin"), { recursive: true });
    writeFileSync(join(folder, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "github", description: "Official GitHub MCP server" }));
    writeFileSync(join(folder, ".mcp.json"), JSON.stringify({ github: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}" } } }));
    const sources = { entry: (/** @type {string} */ _f, /** @type {string} */ name) => ({ market: { id: "claude/official", name: "official", title: "Official" }, entry: { name, title: "GitHub", description: "", version: "", category: "", author: "", homepage: "", source: { kind: /** @type {const} */ ("path"), path: folder } } }) };
    const dataDir = tmp("ghdata");
    const key = randomBytes(32);
    /** @type {Record<string, string | undefined>} */
    const env = {};
    const plugins = createPlugins({ dataDir, sources, key: () => key, env });
    const p = await plugins.install({ from: "claude/official", name: "github" });
    const one = () => plugins.serversAt([{ id: p.id }])[0];
    assert.deepEqual([one().spec, one().waits, one().only], [null, ["Personal access token"], true]);
    assert.deepEqual(plugins.setupAt(p.id, "all").needs.map((a) => a.key), ["GITHUB_PERSONAL_ACCESS_TOKEN"]);
    env.GITHUB_PERSONAL_ACCESS_TOKEN = "from-env";
    assert.equal(one().spec?.headers?.Authorization, "Bearer from-env");
    assert.deepEqual(plugins.setupAt(p.id, "all").needs, []);
    plugins.setValues(p.id, "all", { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_set" });
    assert.equal(one().spec?.headers?.Authorization, "Bearer ghp_set");
    assert.equal(plugins.valuesAt(p.id, "all").values.GITHUB_PERSONAL_ACCESS_TOKEN, "__SECRET__", "a secret never goes back to the page");
    assert.doesNotMatch(readFileSync(join(dataDir, "plugins", "values.json"), "utf8"), /ghp_set/, "kept sealed");
  });
});

describe("where a plugin is on, for Finish setup…", () => {
  test("the narrowest place a chat reads whose own list turns it on; none where a narrower one turns it off", () => {
    /** @type {{ defaults: any, projects: Record<string, any>, chats: Record<string, any> }} */
    const st = { defaults: { plugins: { on: [{ id: "github@o" }, { id: "linear@o" }] } }, projects: { p1: { plugins: { on: [{ id: "linear@o" }, { id: "figma@o" }] } } }, chats: { c1: { plugins: { on: [{ id: "github@o", enabled: false }] } } } };
    const places = createPluginPlaces({
      sessions: { launchInfo: (/** @type {string} */ id) => (st.chats[id] ? { projectId: "p1", cwd: "/work/chat" } : null) },
      memory: { archive: { getProject: (/** @type {string} */ id) => (st.projects[id] ? { id, name: "Work", cwd: "/work" } : null), projectSettings: (/** @type {string} */ id) => st.projects[id], chainSettings: (/** @type {string} */ id) => st.chats[id] } },
      config: { get: () => ({ sessions: { defaults: st.defaults } }) },
    });
    assert.deepEqual(["github@o", "linear@o", "figma@o", "none@o"].map((id) => places.placeOn(id, "chat:c1")), [null, "project:p1", "project:p1", null]);
    assert.deepEqual(["github@o", "linear@o"].map((id) => places.placeOn(id, "project:p1")), ["all", "project:p1"]);
    assert.deepEqual(["chat:c1", "project:p1", "all"].map((p) => places.contextOf(p)), [
      { project: "p1", cwd: "/work/chat" }, { project: "p1", cwd: "/work" }, { project: null, cwd: "" },
    ], "a chat reads its project’s values and uses its own folder");
  });
});

describe("the sheet on the fake DOM", () => {
  /**
   * The sheet with a recording server, dialog and menu.
   * @param {{ answer?: any, reply?: (path: string, method: string, body: any) => any, at?: string, finish?: string, server?: string, rows?: any[], start?: any, move?: boolean, setUp?: boolean, q?: string,
   *   refuse?: (client: any) => Error | undefined, h?: typeof fakeH }} [o]  `refuse`: the list's sign-in throws back what it answers;
   *   `h`: the page's elements made another way (one that keeps where the focus is)
   */
  const sheetWith = (o = {}) => {
    /** @type {{ path: string, method: string, body: any }[]} */
    const calls = [];
    /** What the list hands the sheet each time it draws its rows, and the sign-ins cancelled. @type {Set<(rows: any[]) => void>} */
    const watchers = new Set();
    /** @type {any[]} */
    const cancelled = [];
    /** @type {any[]} */
    const dialogs = [];
    /** @type {[string, string | undefined][]} */
    const toasts = [];
    /** @type {any[]} */
    const sheets = [];
    /** @type {any[]} */
    const signIns = [];
    /** The client each sign-in was handed, and the pages opened. @type {any[]} */
    const clients = [];
    /** @type {string[]} */
    const opened = [];
    /** @type {any[]} */
    const pasted = [];
    /** @type {{ items: any[], opts: any }[]} */
    const menus = [];
    /** @type {[string, string][]} */
    const moves = [];
    /** @type {[string, string, string][]} */
    const setUps = [];
    let manual = 0;
    let imports = 0;
    let refreshed = 0;
    /** What the sheet asked to do later, run by hand. @type {(() => void)[]} */
    const timers = [];
    const api = async (/** @type {string} */ path, /** @type {any} */ x = {}) => {
      const method = x.method || "GET";
      calls.push({ path, method, body: x.body });
      const r = o.reply ? await o.reply(path, method, x.body) : undefined;
      if (r instanceof Error) throw r;
      return r !== undefined ? r : o.answer;
    };
    openConnectorPick(
      { scope: o.at === "project" ? "project:p1" : "all", at: o.at || "global", label: o.at === "project" ? "Work" : "all chats", onToast: (m, k) => toasts.push([m, k]), onManual: () => { manual++; }, onImport: () => { imports++; },
        rows: () => o.rows || [], refresh: async () => { refreshed++; }, cancelSignIn: async (row) => { cancelled.push(row); }, paste: (row) => { pasted.push(row); },
        signIn: async (row, client) => {
          signIns.push(row);
          clients.push(client);
          const no = o.refuse?.(client);
          if (no) throw no;
        },
        backAt: () => "http://127.0.0.1:20300/api/mcp-servers/sign-in/back", open: (url) => void opened.push(url),
        watch: (fn) => { watchers.add(fn); return () => void watchers.delete(fn); }, ...(o.finish ? { finish: o.finish, finishTitle: "GitHub", server: o.server } : {}), ...(o.start ? { start: o.start } : {}), ...(o.q ? { q: o.q } : {}),
        ...(o.move ? { movePlace: (scope, q) => void moves.push([scope, q]) } : {}), ...(o.setUp ? { setUp: (place, plugin, title) => void setUps.push([place, plugin, title]) } : {}) },
      /** @type {any} */ ({ h: o.h || fakeH, api, dialog: (/** @type {any} */ x) => { const rec = { ...x, closed: false, close() { rec.closed = true; } }; dialogs.push(rec); return rec; }, menu: (/** @type {any[]} */ items, /** @type {any} */ opts) => void menus.push({ items, opts }),
        pluginSheet: (/** @type {any} */ x) => sheets.push(x), later: (/** @type {() => void} */ fn) => { timers.push(fn); return {}; }, now: () => 1_000_000 }),
    );
    /** The list draws its rows: the sheet hears them. @param {any[]} rows */
    const draw = (rows) => { for (const fn of [...watchers]) fn(rows); };
    return { calls, dialogs, toasts, sheets, signIns, clients, opened, cancelled, pasted, menus, moves, setUps, watchers, draw, timers, body: () => dialogs[0].body, top: () => dialogs.at(-1).body, manual: () => manual, imports: () => imports, refreshed: () => refreshed };
  };
  const button = (/** @type {any} */ el, /** @type {string} */ words) => {
    const b = buttonsOf(el).find((x) => textOf(x) === words);
    assert.ok(b, `a button "${words}" in: ${textOf(el)}`);
    return b;
  };
  /** Every input under a node, in order. @param {any} el @returns {any[]} */
  const inputsOf = (el) => (el && typeof el === "object" ? [...(el.tag === "input" ? [el] : []), ...(el.kids || []).flatMap(inputsOf)] : []);
  /** A row as the catalogue answers it. @param {Record<string, any>} [o] */
  const crow = (o = {}) => ({ from: "claude/official", market: "claude-plugins-official", marketFrom: "claude", name: "linear", title: "Linear", line: "Linear issues", installedIn: [], plugin: null, on: null, servers: [{ name: "linear", remote: true, host: "mcp.linear.app", runs: "https://mcp.linear.app/mcp" }], needs: [], more: { skills: 0, hooks: 0, commands: 0, agents: 0 }, ...o });
  const listAnswer = (/** @type {any[]} */ connectors, o = {}) => ({ none: false, markets: [], counts: { claude: connectors.length, codex: 0, added: 0 }, reading: 0, readable: 0, failed: 0, total: connectors.length, connectors, pending: [], ...o });
  const linearSetup = { plugin: "linear@official", title: "Linear", place: "all", label: "all chats", on: true, servers: [{ name: "linear", remote: true, host: "mcp.linear.app", runs: "" }], needs: [] };

  // (changed with the owner's of 12-10: Library redesign — mock 14: the head says what the sheet does and the place it
  // adds for; a kind filter with its counts; each row a letter tile, and what else its plugin adds said on it; the count
  // and the ways to the form and to Import in the foot)
  test("before typing: For the place in its head, the search, the kinds with their counts, then those Claude Code has installed, the online services, those that run here; each row's tile, words, what it needs or adds, and its button", async () => {
    const rows = [
      crow({ name: "github", title: "GitHub", installedIn: ["Claude Code"], servers: [{ name: "github", remote: true, host: "api.githubcopilot.com", runs: "" }], needs: ["Personal access token"] }),
      crow({ name: "boost", title: "Laravel boost", line: "Laravel tools", servers: [{ name: "boost", remote: false, host: "", runs: "php artisan boost:mcp", program: "PHP", missing: true }] }),
      crow(),
      crow({ name: "figma", title: "Figma", more: { skills: 2, hooks: 0, commands: 0, agents: 0 } }),
      crow({ name: "notion", title: "Notion", on: "here" }),
    ];
    const t = sheetWith({ answer: listAnswer(rows) });
    await flush();
    assert.deepEqual([t.dialogs[0].title, t.dialogs[0].description, textOf(t.dialogs[0].aside)], ["Add a connector", "Pick a service and your agents can use it from their next message.", "For|All chats"]);
    assert.equal(textOf(t.body().querySelector("cpick-kinds")), "All|5|Online services|3|On this computer|1|Already in Claude Code|1");
    const text = textOf(t.body());
    assert.match(text, /Already in Claude Code\|GH\|GitHub\|Linear issues\|Needs a personal access token\|Add\|Online services\|Li\|Linear\|Linear issues\|Add\|Fi\|Figma\|Linear issues\|Comes with 2 skills: you'll see everything it adds first\|Add…\|No\|Notion\|Linear issues\|Added\|On this computer\|LB\|Laravel boost\|Laravel tools\|Needs PHP \(not found on this computer\)\|Add\|/);
    assert.match(text, /\|5 connectors from Claude Code's marketplace\|Not listed\? Set one up by hand…\|·\|Import from other apps…\|Cancel$/);
    assert.doesNotMatch(text, /Connects to|Runs on this computer:|also adds/, "no host or command on the rows");
    assert.equal(t.body().querySelector("mcps-name").attrs.title, "Connects to api.githubcopilot.com", "on its title's hover");
    assert.deepEqual(t.calls[0], { path: "/plugins/connectors?q=&place=all", method: "GET", body: undefined });
    // A kind picked: its own alone, in one list; the filter says which.
    button(t.body(), "On this computer|1").dispatch("click");
    assert.equal(textOf(t.body().querySelector("cpick-list")), "LB|Laravel boost|Laravel tools|Needs PHP (not found on this computer)|Add");
    // (changed with the owner's of 12-10: one choice of several is a radio group, one stop for Tab)
    const group = () => t.body().querySelector("cpick-kinds");
    assert.equal(group().attrs.role, "radiogroup");
    assert.deepEqual(group().kids.map((/** @type {any} */ b) => [b.attrs.role, b.attrs["aria-checked"], b.attrs.tabindex]), [["radio", "false", "-1"], ["radio", "false", "-1"], ["radio", "true", "0"], ["radio", "false", "-1"]]);
    // (fails before: yes — the owner's of 12-10: the arrow keys did nothing in the filter)
    group().dispatch("keydown", { key: "ArrowRight" });
    assert.deepEqual(group().kids.map((/** @type {any} */ b) => b.attrs["aria-checked"]), ["false", "false", "false", "true"], "the arrow moves the choice");
    assert.equal(group().kids[3].focused, true, "and the focus with it");
    assert.match(textOf(t.body().querySelector("cpick-list")), /^GH\|GitHub/, "its kind's rows");
    group().dispatch("keydown", { key: "ArrowRight" });
    assert.equal(group().kids[0].attrs["aria-checked"], "true", "past the last, the first");
    group().dispatch("keydown", { key: "ArrowLeft" });
    group().dispatch("keydown", { key: "ArrowLeft" });
    assert.equal(group().kids[2].attrs["aria-checked"], "true");
    button(t.body(), "All|5").dispatch("click");
    assert.match(textOf(t.body().querySelector("cpick-list")), /^Already in Claude Code\|GH\|GitHub/);
    button(t.body(), BY_HAND).dispatch("click");
    assert.deepEqual([t.manual(), t.dialogs[0].closed], [1, true], "the hand-made form, the sheet closed");
    const imp = sheetWith({ answer: listAnswer(rows) });
    await flush();
    button(imp.body(), IMPORT_WAY).dispatch("click");
    assert.deepEqual([imp.imports(), imp.dialogs[0].closed], [1, true], "Import, the sheet closed");
  });

  // (fails before: yes — the owner's of 12-10: the sheet said "Into all chats" in its quiet description, and to add one
  // for another place the person had to close it, find Show for, pick the place and open it again)
  test("For ▾ names the place it adds for; another picked moves the page there with the search typed so far; the catalogue opened there starts on it; with no way to move, the place is words", async () => {
    const t = sheetWith({ move: true, reply: (p) => (p === "/memory/projects" ? { projects: [{ id: "p1", name: "Work" }, { id: "p2", name: "Lumen" }] } : p === "/spaces/own" ? { spaces: [{ project: "p1", name: "Work", shows: ["p2"] }] } : p.startsWith("/plugins/connectors?") ? listAnswer([crow()]) : undefined) });
    await flush();
    const [lens] = buttonsOf(t.dialogs[0].aside);
    assert.equal(textOf(lens), "All chats");
    t.body().querySelector("cpick-search").value = " lin ";
    lens.dispatch("click");
    await flush();
    const items = t.menus[0].items;
    assert.deepEqual(items.map((/** @type {any} */ i) => [i.type, i.label ?? "", i.note ?? "", !!i.checked]), [
      ["label", "Add it for", "", false], ["radio", "All chats", "every chat", true],
      ["separator", "", "", false], ["label", "Spaces", "", false], ["radio", "Work", "1 project", false],
      ["separator", "", "", false], ["label", "Projects", "", false], ["radio", "Lumen", "in Work", false],
    ]);
    items[1].onClick();
    assert.deepEqual([t.dialogs[0].closed, t.moves], [false, []], "the place it is: nothing moves");
    items.find((/** @type {any} */ i) => i.label === "Lumen").onClick();
    assert.deepEqual([t.dialogs[0].closed, t.moves], [true, [["project:p2", "lin"]]]);
    const there = sheetWith({ q: "lin", answer: listAnswer([crow()]) });
    await flush();
    assert.deepEqual([there.calls[0].path, there.body().querySelector("cpick-search").value], ["/plugins/connectors?q=lin&place=all", "lin"]);
    assert.equal(buttonsOf(there.dialogs[0].aside).length, 0, "no way to move: the place in words");
  });

  // (fails before: yes — the review of 12-10: a kind pressed, or a count read meanwhile, drew the filter anew and dropped
  // the focus on the page)
  test("the kind filter keeps the focus on its kind as it is drawn anew: a kind pressed, a count read meanwhile; the one picked where its own is shown no more", async () => {
    const g = /** @type {any} */ (globalThis);
    const hadDoc = g.document;
    // The page's focus as a browser keeps it: on the element last focused, or pressed.
    /** @type {any} */
    let active = null;
    g.document = { get activeElement() { return active; } };
    const h = /** @type {typeof fakeH} */ ((/** @type {any[]} */ ...a) => {
      const n = /** @type {any} */ (fakeH)(...a);
      const was = n.focus;
      n.focus = () => { was(); active = n; };
      return n;
    });
    const local = crow({ name: "boost", title: "Laravel boost", servers: [{ name: "boost", remote: false, host: "", runs: "php artisan boost:mcp" }] });
    let reads = 0;
    const answers = [[crow(), local], [crow(), local, crow({ name: "figma", title: "Figma" })], [local]];
    try {
      const t = sheetWith({ h, reply: (p) => (p.startsWith("/plugins/connectors?") ? listAnswer(answers[Math.min(reads++, 2)], { reading: 3 }) : undefined) });
      await flush();
      const kindBtn = (/** @type {string} */ k) => t.body().querySelector("cpick-kinds").kids.find((/** @type {any} */ b) => b.attrs["data-kind"] === k);
      const pressed = kindBtn("local");
      active = pressed;
      pressed.dispatch("click");
      assert.ok(kindBtn("local") !== pressed && active === kindBtn("local"), "the kind pressed, drawn anew, has it");
      t.timers.shift()?.();
      await flush();
      assert.equal(textOf(t.body().querySelector("cpick-kinds")), "All|3|Online services|2|On this computer|1");
      assert.equal(active, kindBtn("local"), "a count read meanwhile: still on its kind");
      // On a kind whose count goes to none, not the one picked: it is shown no more, and the one picked has it.
      active = kindBtn("online");
      t.timers.shift()?.();
      await flush();
      assert.equal(textOf(t.body().querySelector("cpick-kinds")), "All|1|On this computer|1");
      assert.equal(active, kindBtn("local"));
    } finally {
      if (hadDoc === undefined) delete g.document;
      else g.document = hadDoc;
    }
  });

  test("read again while plugins are still read: a row that stands keeps its button, so no press is lost under it; one that changes is drawn anew", async () => {
    let reads = 0;
    const t = sheetWith({ reply: (p) => (p.startsWith("/plugins/connectors?") ? listAnswer(++reads < 3 ? [crow()] : [crow({ on: "here" })], { reading: 3 }) : undefined) });
    await flush();
    const add = button(t.body(), "Add");
    assert.equal(t.timers.length, 1, "read again 3 s on");
    t.timers.shift()?.();
    await flush();
    assert.equal(reads, 2);
    assert.equal(button(t.body(), "Add"), add, "the same button, never replaced");
    t.timers.shift()?.();
    await flush();
    assert.match(textOf(t.body()), /Linear\|Linear issues\|Added/);
  });

  // (fails before: yes — the reading said itself only in the count line's faint words, a search that found nothing yet
  // said "No connector is named like", and a plugin the search names that was not read yet was not shown)
  test("while plugins are read: a spinner and how far it has got; a search's plugins not read yet say Checking…, or that they could not be; none is said only once all are read", async () => {
    const figma = { from: "claude/official", market: "claude-plugins-official", marketFrom: "claude", name: "figma", title: "Figma", line: "Design files", state: "reading" };
    const figjam = { ...figma, name: "figjam", title: "FigJam", line: "Whiteboards", state: "failed", why: "It could not be fetched: timed out" };
    let reads = 0;
    const t = sheetWith({ reply: (p) => {
      if (!p.startsWith("/plugins/connectors?")) return undefined;
      reads++;
      if (p.includes("q=figma")) return reads < 3 ? listAnswer([], { reading: 40, readable: 120, pending: [figma, figjam] }) : listAnswer([crow({ name: "figma", title: "Figma", line: "Design files" })], { reading: 12, readable: 120, pending: [figjam] });
      if (p.includes("q=zeplin")) return listAnswer([], { reading: reads < 5 ? 12 : 0, readable: 120 });
      return listAnswer([], { reading: 40, readable: 120 });
    } });
    await flush();
    const progress = t.body().querySelector("cpick-progress");
    const spinner = progress.kids[0];
    assert.equal(spinner.attrs.class, "tk-spin");
    assert.equal(progress.hasAttribute("hidden"), false, "shown while plugins are read");
    assert.equal(textOf(progress), "Reading plugins: 80 of 120 done — more connectors appear as they're read.");
    assert.equal(textOf(t.body().querySelector("cpick-count")), "", "the count says only what is found");
    const typed = (/** @type {string} */ q) => { const s = t.body().querySelector("cpick-search"); s.value = q; s.dispatch("input"); t.timers.pop()?.(); };
    typed("figma");
    await flush();
    // (changed with the owner's of 12-10: Library redesign — each row has its letter tile)
    assert.equal(textOf(t.body().querySelector("cpick-list")), "Fi|Figma|Design files|Checking…|FJ|FigJam|Whiteboards|Couldn't be read", "named before it is read; never said as none");
    const failed = t.body().querySelector("is-failed");
    assert.equal(failed.querySelector("cpick-state").attrs.title, "It could not be fetched: timed out", "why, on hover");
    // Read again 3 s on: Figma's look is in, its row adds it; the spinner the same one, still turning.
    t.timers.pop()?.();
    await flush();
    assert.match(textOf(t.body().querySelector("cpick-list")), /^Fi\|Figma\|Design files\|Add\|FJ\|FigJam\|Whiteboards\|Couldn't be read$/);
    assert.equal(t.body().querySelector("cpick-progress").kids[0], spinner);
    assert.equal(textOf(progress), "Reading plugins: 108 of 120 done — more connectors appear as they're read.");
    // A search that finds nothing while plugins are still read says so; once all are read, that there is none.
    typed("zeplin");
    await flush();
    assert.equal(textOf(t.body().querySelector("cpick-list")), notYetWords("zeplin"));
    const left = t.timers.length;
    t.timers.pop()?.();
    await flush();
    assert.equal(textOf(t.body().querySelector("cpick-list")), `No connector is named like "zeplin".`);
    assert.equal(progress.hasAttribute("hidden"), true, "all read: no spinner");
    assert.equal(t.timers.length, left - 1, "nothing more to read: not read again");
  });

  test("Add… opens its plugin's sheet with the place picked; with no marketplace, one press gets Anthropic's", async () => {
    const t = sheetWith({ at: "project", answer: listAnswer([crow({ name: "figma", title: "Figma", from: "codex/openai", more: { skills: 2, hooks: 1, commands: 0, agents: 0 } }), crow({ on: "all" }), crow({ name: "slack", title: "Slack", line: "Slack messages", on: "all", onIn: "Work" })]) });
    await flush();
    assert.match(textOf(t.body()), /Linear\|Linear issues\|On for all chats/);
    assert.match(textOf(t.body()), /Slack\|Slack messages\|On for Work/, "on for the Space that shows the project: by its name");
    button(t.body(), "Add…").dispatch("click");
    assert.deepEqual([t.sheets[0].from, t.sheets[0].name, t.sheets[0].place], ["codex/openai", "figma", "project:p1"]);
    const none = sheetWith({ answer: listAnswer([], { none: true }), reply: (p) => (p === "/plugins/connectors/anthropic" ? { ok: true } : undefined) });
    await flush();
    assert.match(textOf(none.body()), new RegExp(NO_LIST.replace(/[.']/g, ".")));
    button(none.body(), GET_LIST).dispatch("click");
    await flush();
    assert.deepEqual(none.calls.filter((c) => c.method === "POST").map((c) => c.path), ["/plugins/connectors/anthropic"]);
    assert.equal(none.calls.filter((c) => c.path.startsWith("/plugins/connectors?")).length, 2, "the list read again");
  });

  // (fails before: yes — Add… opened its plugin's sheet and stopped there: installed, its connector was never set up — no
  // token asked, no sign-in, no test — unless the person found Finish setup… on its row afterwards)
  test("Add… installed goes on to its connector's setup: the page's way where it gives one, else this sheet's own, for the place it was installed for", async () => {
    const figma = crow({ name: "figma", title: "Figma", from: "codex/openai", more: { skills: 2, hooks: 0, commands: 0, agents: 0 } });
    const setup = { plugin: "figma@openai", title: "Figma", place: "project:p1", label: "Work", on: true, servers: [{ name: "figma", remote: true, host: "mcp.figma.com", runs: "" }], needs: [] };
    const t = sheetWith({ at: "project", answer: listAnswer([figma]), reply: (p) => (p.startsWith("/plugins/connectors/setup") ? setup : p === "/mcp-servers/test" ? { ok: true, tools: [{}] } : undefined) });
    await flush();
    button(t.body(), "Add…").dispatch("click");
    assert.equal(typeof t.sheets[0].onSetUp, "function", "its plugin's sheet is told where its setup goes on");
    t.sheets[0].onSetUp("project:p1", "figma@openai", "Figma");
    await flush();
    assert.ok(t.calls.some((c) => c.path === "/plugins/connectors/setup?id=figma%40openai&place=project%3Ap1"), "what it still needs, read for that place");
    assert.deepEqual([t.dialogs.at(-1).title, t.dialogs.at(-1).description], ["Finish setting up Figma", "Added for Work · each chat in it has it from its next message"]);
    assert.deepEqual(t.calls.find((c) => c.path === "/mcp-servers/test")?.body, { scope: "project:p1", server: { name: "figma", plugin: true, owner: "figma@openai", ifOn: true } });
    assert.match(textOf(t.top()), /^Added\|›\|Tested\|Connected · 1 tool\|\. Figma works in every chat in Work from its next message\.\|Done$/);
    const paged = sheetWith({ setUp: true, answer: listAnswer([figma]) });
    await flush();
    button(paged.body(), "Add…").dispatch("click");
    paged.sheets[0].onSetUp("all", "figma@openai", "Figma");
    await flush();
    assert.deepEqual([paged.setUps, paged.dialogs.length], [[["all", "figma@openai", "Figma"]], 1], "the page's way: no setup of the sheet's own");
  });

  // (changed with the owner's of 12-10: Library redesign — mock 15: the setup is a sheet of its own, Finish setting up
  // <it>, with a strip of where it stands; a needed field is starred)
  test("Add one that needs a token: Finish setting up it, its field starred and sealed; Save and test keeps it with the place's values and tests it by name", async () => {
    const setup = { plugin: "github@official", title: "GitHub", place: "all", label: "all chats", on: true, servers: [{ name: "github", remote: true, host: "api.githubcopilot.com", runs: "" }], needs: [ask("GITHUB_PERSONAL_ACCESS_TOKEN", "Personal access token")] };
    const t = sheetWith({
      answer: listAnswer([crow({ name: "github", title: "GitHub" })]),
      reply: (p, m) => (p === "/plugins/connectors/add" ? setup : p.endsWith("/values?place=all") ? { values: { OTHER: "__SECRET__" } } : m === "POST" && p.endsWith("/values") ? { ok: true } : p === "/mcp-servers/test" ? { ok: true, tools: [{}, {}, { readOnly: true }] } : undefined),
    });
    await flush();
    button(t.body(), "Add").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.find((c) => c.path === "/plugins/connectors/add")?.body, { from: "claude/official", name: "github", place: "all" });
    assert.deepEqual(t.toasts[0], ["GitHub added for all chats", undefined]);
    assert.deepEqual([t.dialogs[0].closed, t.dialogs.length, t.dialogs[1].title, t.dialogs[1].description, textOf(t.dialogs[1].glyph)], [true, 2, "Finish setting up GitHub", "Added for all chats · each chat has it from its next message", "GH"]);
    const text = textOf(t.top());
    assert.match(text, /^Added\|›\|2\. Your token\|›\|3\. Tested\|GitHub needs your personal access token before it works\.\|Personal access token\| \*\|GITHUB_PERSONAL_ACCESS_TOKEN/);
    assert.ok(text.includes(SEALED));
    button(t.top(), "Save and test").dispatch("click");
    await flush();
    assert.match(textOf(t.top()), /Give personal access token/, "nothing typed: said, nothing sent");
    const [input] = inputsOf(t.top());
    assert.equal(input.attrs.type, "password");
    input.value = " ghp_x ";
    button(t.top(), "Save and test").dispatch("click");
    await flush();
    assert.deepEqual(t.calls.find((c) => c.method === "POST" && c.path === "/plugins/installed/github%40official/values")?.body, { place: "all", values: { OTHER: "__SECRET__", GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_x" } });
    assert.deepEqual(t.calls.find((c) => c.path === "/mcp-servers/test")?.body, { scope: "all", server: { name: "github", plugin: true, owner: "github@official", ifOn: true } });
    assert.match(textOf(t.top()), /^Added\|›\|Your token\|›\|Tested\|/);
    assert.match(textOf(t.top()), /Connected · 3 tools: 1 only read\|\. GitHub works in every chat from its next message\.\|Done$/);
  });

  // (changed with the owner's of 12-10: Library redesign — mock 16: a sign-in is the sheet's big button, its wait offers
  // Open the page again, Paste the address… and Cancel, with what to do from another computer; signed in, it is tested)
  test("Add one over the web: tested at once; connected says so, one that asks hands Sign in to the list's row", async () => {
    const ok = sheetWith({ answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup : p === "/mcp-servers/test" ? { ok: true, tools: [{}] } : undefined) });
    await flush();
    button(ok.body(), "Add").dispatch("click");
    await flush();
    assert.equal(textOf(ok.top()), "Added|›|Tested|Connected · 1 tool|. Linear works in every chat from its next message.|Done");
    const failing = sheetWith({ answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup : p === "/mcp-servers/test" ? { ok: false, words: "It did not answer in 15 s" } : undefined) });
    await flush();
    button(failing.body(), "Add").dispatch("click");
    await flush();
    assert.equal(textOf(failing.top()), "Added|›|2. Tested|It did not answer in 15 s|Test again|Done");
    button(failing.top(), "Test again").dispatch("click");
    await flush();
    assert.equal(failing.calls.filter((c) => c.path === "/mcp-servers/test").length, 2, "tested again");
    const row = { name: "linear", plugin: "linear@official" };
    let signedIn = false;
    const asks = sheetWith({ rows: [row], answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup
      : p === "/mcp-servers/test" ? (signedIn ? { ok: true, words: "23 tools", tools: Array.from({ length: 23 }, () => ({})) } : { ok: false, signIn: true, words: "It needs you to sign in" })
        : undefined) });
    await flush();
    button(asks.body(), "Add").dispatch("click");
    await flush();
    // (changed with the owner's of 12-10: mock 16's fold for an app made on the service's site stands under Sign in)
    assert.equal(textOf(asks.top()), `Added|›|2. Sign in|›|3. Tested|Sign in on mcp.linear.app so its tools can reach your account. Filament signs in once, for every chat that has Linear.|Sign in on mcp.linear.app|${OWN_CLIENT}|${ELSEWHERE_HINT}|Finish later`);
    button(asks.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    assert.deepEqual(asks.signIns, [row], "its own press, handed to the list: it opens the page and follows it");
    assert.deepEqual(asks.clients, [{}], "no client of its own: Filament registers itself");
    // (fails before: yes, found by the Designer — the sheet said "Finish signing in on …'s page" to a person the page
    // had just told to come back, and the toast that said it was done fired in a hidden tab)
    assert.equal(asks.watchers.size, 1, "the sheet hears the list's rows; it follows nothing itself");
    asks.draw([{ ...row, signIn: { state: "waiting", page: "https://mcp.linear.app/authorize" } }]);
    assert.equal(textOf(asks.top()), `Added|›|2. Sign in|›|3. Tested|Waiting for you on mcp.linear.app…| Its page opened in your browser. This waits until you finish there, or you cancel.|Open the page again|Paste the address…|Cancel|${ELSEWHERE_HINT}|Finish later`);
    button(asks.top(), "Paste the address…").dispatch("click");
    assert.deepEqual(asks.pasted.map((r) => r.name), ["linear"], "the list's paste sheet, for its row");
    // (changed with the review of 12-10: signed in, the sheet tests it itself and says its own answer — the row's test
    // after the sign-in, told apart by the page's clock against Filament's, never came where the two differ)
    signedIn = true;
    const refreshed = asks.refreshed();
    asks.draw([{ ...row, signIn: { state: "in" }, test: { ok: true, at: 500_000, tools: [{}] } }]);
    assert.match(textOf(asks.top()), /Signed in on mcp\.linear\.app: testing…/, "the row's test is not its own");
    assert.equal(asks.watchers.size, 0, "signed in: it hears no more");
    await flush();
    assert.deepEqual(asks.calls.filter((c) => c.path === "/mcp-servers/test").at(-1)?.body, { scope: "all", server: { name: "linear", plugin: true, owner: "linear@official", ifOn: true } });
    assert.equal(textOf(asks.top()), "Added|›|Sign in|›|Tested|Signed in on mcp.linear.app · 23 tools. Tested just now.| Linear works in every chat from its next message.|Done");
    assert.equal(asks.refreshed(), refreshed + 1, "the list read again, its row with the test");
    // (fails before: yes — the review of 12-10: where no test followed the sign-in, it said "testing…" for good)
    const refused = sheetWith({ rows: [row], answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup
      : p === "/mcp-servers/test" ? (signedIn ? new Error("no plugin's connector named linear reaches all chats") : { ok: false, signIn: true }) : undefined) });
    signedIn = false;
    await flush();
    button(refused.body(), "Add").dispatch("click");
    await flush();
    button(refused.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    signedIn = true;
    refused.draw([{ ...row, signIn: { state: "in" } }]);
    await flush();
    assert.equal(textOf(refused.top()), "Added|›|Sign in|›|3. Tested|Signed in on mcp.linear.app|: no plugin's connector named linear reaches all chats|Done");
    // Cancel ends the sign-in and asks again.
    const again = sheetWith({ rows: [row], answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup : p === "/mcp-servers/test" ? { ok: false, signIn: true } : undefined) });
    await flush();
    button(again.body(), "Add").dispatch("click");
    await flush();
    button(again.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    again.draw([{ ...row, signIn: { state: "waiting", page: "p" } }]);
    button(again.top(), "Cancel").dispatch("click");
    await flush();
    assert.deepEqual(again.cancelled.map((r) => r.name), ["linear"]);
    assert.ok(textOf(again.top()).endsWith(`|Sign in on mcp.linear.app|${OWN_CLIENT}|${ELSEWHERE_HINT}|Finish later`), "asked again");
  });

  // (fails before: yes — the review of 12-10: each press watched the list's rows anew, the one before left hearing them)
  test("Sign in pressed again — the one before started nothing, as a far sheet closed — hears the list's rows once", async () => {
    const row = { name: "linear", plugin: "linear@official" };
    const s = sheetWith({ rows: [row], answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup : p === "/mcp-servers/test" ? { ok: false, signIn: true } : undefined) });
    await flush();
    button(s.body(), "Add").dispatch("click");
    await flush();
    button(s.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    button(s.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    assert.deepEqual([s.signIns.length, s.watchers.size], [2, 1]);
  });

  // (fails before: yes — the owner's of 12-10, Product's mock 16: an app made on a service's site was asked for only after
  // a refusal, in a sheet over the setup, and its return address was shown nowhere before)
  test("Sign in's fold: the return address before any sign-in; a client ID given goes with Sign in; a refusal opens it by itself, saying it; a row refused before opens it at once", async () => {
    const row = { name: "linear", plugin: "linear@official" };
    const asking = (/** @type {any} */ o = {}) => sheetWith({ rows: [row], answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup : p === "/mcp-servers/test" ? { ok: false, signIn: true } : undefined), ...o });
    const refusal = (/** @type {any} */ body) => Object.assign(new Error("linear: refused"), { body });
    const opening = async (/** @type {any} */ s) => {
      await flush();
      button(s.body(), "Add").dispatch("click");
      await flush();
      return s.top().querySelector("cpick-own");
    };
    const s = asking();
    const fold = await opening(s);
    assert.equal(fold.tag, "details");
    assert.equal("open" in fold.attrs, false, "folded until it is needed");
    const [back, id, secret] = inputsOf(fold);
    assert.deepEqual([back.value, "readonly" in back.attrs, back.attrs["aria-label"]], ["http://127.0.0.1:20300/api/mcp-servers/sign-in/back", true, "Return address"]);
    // A secret with no ID is not a client: said, nothing starts.
    secret.value = "s3";
    button(s.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    assert.deepEqual([s.signIns.length, textOf(s.top().querySelector("mcps-error"))], [0, "Give the client ID its site showed"]);
    id.value = " cid ";
    button(s.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    assert.deepEqual(s.clients, [{ clientId: "cid", clientSecret: "s3" }], "the app made on its site goes with Sign in");

    // One that lets no app register: the fold opens with what to do, the ID's field focused; nothing waits.
    const needs = asking({ refuse: (/** @type {any} */ c) => (c.clientId ? undefined : refusal({ needsClient: true, host: "mcp.linear.app", redirectUri: "x" })) });
    const nf = await opening(needs);
    button(needs.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    assert.equal("open" in nf.attrs, true, "opened by itself");
    assert.equal(textOf(nf.querySelector("cpick-said")), "mcp.linear.app lets no app register itself. Make an app on its site (an OAuth app) with this return address, then give its client ID.");
    assert.equal(inputsOf(nf)[1].focused, true);
    const quiet = nf.kids.at(-1);
    assert.deepEqual([textOf(quiet), "hidden" in quiet.attrs], [OWN_CLIENT.split("|").at(-1), true], "its quiet line gives way to what was said");
    assert.equal(needs.watchers.size, 0, "a refusal leaves nothing waiting");
    needs.draw([{ ...row, signIn: { state: "waiting", page: "p" } }]);
    assert.match(textOf(needs.top()), /Sign in on mcp\.linear\.app so its tools/, "a row drawn after it is not taken for its wait");
    inputsOf(nf)[1].value = "made";
    button(needs.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    assert.deepEqual(needs.clients, [{}, { clientId: "made" }]);
    assert.equal(textOf(needs.top().querySelector("mcps-error")), "", "it went through");

    // One that turns Filament down: what it answered, and its guide.
    const turned = asking({ refuse: () => refusal({ needsClient: true, host: "mcp.linear.app", turnedDown: { said: "Only approved clients", status: 403 }, docs: "https://linear.app/docs/mcp" }) });
    const tf = await opening(turned);
    button(turned.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    assert.equal(textOf(tf.querySelector("cpick-said")), "Linear may let only apps it has approved sign in.| Linear answered: “Only approved clients”|Open Linear's guide");
    button(tf, "Open Linear's guide").dispatch("click");
    assert.deepEqual(turned.opened, ["https://linear.app/docs/mcp"]);
    // Any other refusal is said under Sign in, the fold left shut.
    const other = asking({ refuse: () => refusal({ none: true }) });
    const of = await opening(other);
    button(other.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    assert.deepEqual([textOf(other.top().querySelector("mcps-error")), "open" in of.attrs], ["linear: refused", false]);

    // A row its service refused before: the fold opens as the step does, with what it answered.
    const kept = asking({ rows: [{ ...row, signIn: { state: "refused", host: "mcp.linear.app", why: "HTTP 403" } }] });
    const kf = await opening(kept);
    assert.equal("open" in kf.attrs, true);
    assert.equal(textOf(kf.querySelector("cpick-said")), "Linear may let only apps it has approved sign in.| Linear answered: “HTTP 403”");
  });

  // (fails before: yes — #31, setup offered Test even with every connector off)
  test("Add leaves a plugin with no selected connector idle", async () => {
    const t = sheetWith({ start: crow(), answer: listAnswer([crow()]), reply: (p) => p === "/plugins/connectors/add" ? { ...linearSetup, servers: [] } : undefined });
    await flush();
    assert.equal(t.calls.some((c) => c.path === "/mcp-servers/test"), false);
    assert.match(textOf(t.top()), /no connector is on/i);
  });

  // (fails before: yes — Product's redesign of 12-10: a suggested service's Add on the first visit had no sheet to start in)
  test("started on a row already picked: added at once, as its own Add would, the list read behind it; one that brings more opens its plugin's sheet", async () => {
    const t = sheetWith({ start: crow(), answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup : p === "/mcp-servers/test" ? { ok: true, tools: [{}] } : undefined) });
    await flush();
    assert.deepEqual(t.calls.find((c) => c.path === "/plugins/connectors/add")?.body, { from: "claude/official", name: "linear", place: "all" });
    assert.match(textOf(t.top()), /Connected · 1 tool\|\. Linear works in every chat from its next message\./);
    const more = sheetWith({ start: crow({ name: "sentry", title: "Sentry", more: { skills: 2, hooks: 0, commands: 0, agents: 0 } }), answer: listAnswer([]) });
    await flush();
    assert.deepEqual([more.sheets.length, more.sheets[0]?.name, more.dialogs[0].closed], [1, "sentry", true]);
  });

  // (fails before: yes — #31, the first remote connector could answer for an unrelated sibling)
  test("Finish setup sends the selected server to setup and tests it alone", async () => {
    const t = sheetWith({ at: "project", finish: "sample@official", server: "sample-second", reply: (p) => {
      if (p.startsWith("/plugins/connectors/setup")) {
        const name = new URL(p, "http://local").searchParams.get("server") || "sample-first";
        return { plugin: "sample@official", title: "Sample", place: "project:p1", label: "Work", on: true,
          servers: [{ name, remote: true, host: "example.test", runs: "" }], needs: [] };
      }
      if (p === "/mcp-servers/test") return { ok: true, tools: [] };
    } });
    await flush();
    assert.deepEqual(t.calls.filter((c) => c.path === "/mcp-servers/test").map((c) => c.body),
      [{ scope: "project:p1", server: { name: "sample-second", plugin: true, owner: "sample@official", ifOn: true } }]);
  });

  // (changed with the owner's of 12-10: Library redesign — Finish setup… opens the same sheet as Add's setup, once what
  // it needs is read; a failed read is said in a toast, with no empty sheet left open)
  test("Finish setup… opens the setup alone, titled for it, for the place its plugin is on; Save and test works there", async () => {
    const t = sheetWith({ finish: "github@official", reply: (p, m) => (p.startsWith("/plugins/connectors/setup") ? { plugin: "github@official", title: "GitHub", place: "all", label: "all chats", on: true, servers: [{ name: "github", remote: true, host: "x", runs: "" }], needs: [ask("GITHUB_PERSONAL_ACCESS_TOKEN", "Personal access token")] }
      : p.includes("/values?") ? { values: {} } : m === "POST" && p.endsWith("/values") ? { ok: true } : p === "/mcp-servers/test" ? { ok: true, tools: [{}] } : undefined) });
    await flush();
    assert.deepEqual([t.dialogs.length, t.dialogs[0].title, t.dialogs[0].description], [1, "Finish setting up GitHub", "Added for all chats · each chat has it from its next message"]);
    assert.equal(t.calls[0].path, "/plugins/connectors/setup?id=github%40official&place=all");
    assert.match(textOf(t.body()), /^Added\|›\|2\. Your token\|›\|3\. Tested\|GitHub needs your personal access token before it works\./);
    inputsOf(t.body())[0].value = "ghp_y";
    button(t.body(), "Save and test").dispatch("click");
    await flush();
    assert.match(textOf(t.body()), /Connected · 1 tool\|\. GitHub works in every chat from its next message\.\|Done$/);
    const gone = sheetWith({ finish: "github@official", reply: () => new Error("github@official is not installed") });
    await flush();
    assert.deepEqual([gone.dialogs.length, gone.toasts], [0, [["github@official is not installed", "err"]]]);
  });

  // (fails before: yes — the review of 12-10: no press of the sheet carried the mark, so a page whose device was made
  // view-only while it was open kept Add, Get the list, Save and test, Sign in and Cancel, each refused by the server)
  test("on a view-only device's page: each Add, Get the list and the ways to the form and Import are hidden, the kinds and Cancel offered; the setup's Save and test, Test again, Sign in, Paste and Cancel hidden", async () => {
    const t = sheetWith({ answer: listAnswer([crow(), crow({ name: "figma", title: "Figma", more: { skills: 2, hooks: 0, commands: 0, agents: 0 } }), crow({ name: "notion", title: "Notion", on: "here" })]) });
    await flush();
    assert.deepEqual(writesOf(t.body()), { hidden: ["Add Linear", "Add Figma…", "Not listed? Set one up by hand…", "Import from other apps…"], offered: ["All3", "Online services3", "Cancel"] });
    const none = sheetWith({ answer: listAnswer([], { none: true }) });
    await flush();
    assert.deepEqual(writesOf(none.body()), { hidden: [GET_LIST, "Not listed? Set one up by hand…", "Import from other apps…"], offered: ["Cancel"] });
    const setup = { plugin: "github@official", title: "GitHub", place: "all", label: "all chats", on: true, servers: [{ name: "github", remote: true, host: "x", runs: "" }], needs: [ask("GITHUB_PERSONAL_ACCESS_TOKEN", "Personal access token")] };
    const token = sheetWith({ finish: "github@official", reply: (p) => (p.startsWith("/plugins/connectors/setup") ? setup : p.includes("/values?") ? { values: {} } : p === "/mcp-servers/test" ? { ok: false, words: "It did not answer in 15 s" } : undefined) });
    await flush();
    assert.deepEqual(writesOf(token.body()), { hidden: ["Save and test"], offered: ["Later"] });
    const failing = sheetWith({ answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup : p === "/mcp-servers/test" ? { ok: false, words: "It did not answer in 15 s" } : undefined) });
    await flush();
    button(failing.body(), "Add").dispatch("click");
    await flush();
    assert.deepEqual(writesOf(failing.top()), { hidden: ["Test again"], offered: ["Done"] });
    const row = { name: "linear", plugin: "linear@official" };
    const web = sheetWith({ rows: [row], answer: listAnswer([crow()]), reply: (p) => (p === "/plugins/connectors/add" ? linearSetup : p === "/mcp-servers/test" ? { ok: false, signIn: true } : undefined) });
    await flush();
    button(web.body(), "Add").dispatch("click");
    await flush();
    assert.deepEqual(writesOf(web.top()), { hidden: ["Sign in on mcp.linear.app"], offered: ["Finish later"] });
    button(web.top(), "Sign in on mcp.linear.app").dispatch("click");
    await flush();
    web.draw([{ ...row, signIn: { state: "waiting", page: "https://mcp.linear.app/authorize" } }]);
    assert.deepEqual(writesOf(web.top()), { hidden: ["Paste the address…", "Cancel"], offered: ["Open the page again", "Finish later"] });
  });
});

// Product's redesign of 12-10 (09): a list with no connector yet shows how to connect one in its place.
// (fails before: yes — the owner's of 12-10: people shown the page could not tell how to start; it said "No connectors
// yet" over a quiet Add)
describe("the first visit", () => {
  /** A row as the catalogue answers it. @param {Record<string, any>} [o] */
  const crow = (o = {}) => ({ from: "claude/official", name: "linear", title: "Linear", line: "", installedIn: [], on: null, servers: [{ name: "linear", remote: true, host: "mcp.linear.app", runs: "" }], needs: [], more: { skills: 0, hooks: 0, commands: 0, agents: 0 }, ...o });
  const local = { servers: [{ name: "pw", remote: false, host: "", runs: "npx @playwright/mcp" }] };

  test("the services it suggests, in its order, the first of each name; how each connects and what else it brings; what the other apps keep", () => {
    const rows = [crow({ name: "zed", title: "Zed" }), crow(), crow({ name: "github", title: "GitHub", needs: ["Personal access token"] }), crow({ from: "codex/x" }), crow({ name: "playwright", title: "Playwright", ...local }), crow({ name: "sentry-tools", title: "Sentry", more: { skills: 2, hooks: 0, commands: 0, agents: 0 } })];
    assert.deepEqual(suggestedOf(rows).map((r) => [r.title, r.from]), [["GitHub", "claude/official"], ["Linear", "claude/official"], ["Sentry", "claude/official"], ["Playwright", "claude/official"]], "by name or title; the first marketplace's");
    assert.deepEqual(suggestedOf(rows).map(suggestWords), ["Paste a personal access token", "Online service", "Online service · 2 skills too", "Runs on this computer"]);
    assert.equal(suggestWords(crow({ needs: ["A", "B"], more: { skills: 1, hooks: 1, commands: 0, agents: 0 } })), "Paste 2 values · a skill and a hook too");
    const found = { sources: [{ label: "Claude Desktop", servers: [{ mark: "new" }, { mark: "new" }, { mark: "taken" }, { mark: "same" }] }, { label: "Cursor", servers: [{ mark: "new" }] }, { label: "Codex", servers: [] }] };
    assert.equal(elsewhereWords(found), "Claude Desktop has 3 connectors and Cursor has 1. Bring them over.");
    assert.equal(elsewhereWords({ sources: [{ label: "Cursor", servers: [{ mark: "new" }] }] }), "Cursor has 1 connector. Bring it over.");
    assert.equal(elsewhereWords({ sources: [{ label: "Claude Desktop", servers: [] }, { label: "Cursor", servers: [{ mark: "same" }] }] }), "Claude Desktop and Cursor can keep connectors of their own: bring them over.");
    assert.equal(elsewhereWords(null), "Other apps can keep connectors of their own: bring them over.");
  });

  /** The block on the fake DOM with a recording server. @param {(path: string, method: string) => any} reply */
  const welcomeWith = (reply) => {
    /** @type {string[]} */
    const calls = [];
    /** @type {any[]} */
    const said = [];
    /** @type {(() => void)[]} */
    const timers = [];
    const api = async (/** @type {string} */ path, /** @type {any} */ x = {}) => {
      calls.push(`${x.method || "GET"} ${path}`);
      const r = await reply(path, x.method || "GET");
      if (r instanceof Error) throw r;
      return r;
    };
    const el = connectorWelcome({ scope: "all", onAdd: (row) => said.push(["add", row.name]), onBrowse: () => said.push(["browse"]), onImport: () => said.push(["import"]), onManual: () => said.push(["manual"]) },
      /** @type {any} */ ({ h: fakeH, api, later: (/** @type {() => void} */ fn) => { timers.push(fn); return {}; } }));
    return { el: /** @type {any} */ (el), calls, said, timers };
  };

  test("Connect your first service: the suggested the marketplaces list, each with Add; Browse all of them; then from another app, and by hand", async () => {
    const t = welcomeWith((p) => (p.startsWith("/plugins/connectors?") ? { connectors: [crow(), crow({ name: "github", title: "GitHub", needs: ["Personal access token"] }), crow({ name: "zed", title: "Zed" })], reading: 0 }
      : p.startsWith("/mcp-servers/import?") ? { sources: [{ label: "Cursor", servers: [{ mark: "new" }] }] } : undefined));
    await flush();
    assert.deepEqual(t.calls, ["GET /plugins/connectors?q=&place=all", "GET /mcp-servers/import?scope=all"]);
    assert.equal(textOf(t.el), "Connect your first service|Your agents can then read and act in it: open issues, query a database, search your docs.|Suggested|GH|GitHub|Paste a personal access token|Add|Li|Linear|Online service|Add|Browse all 3 connectors…|From the marketplaces Claude Code and Codex use|Already set up in another app?|Cursor has 1 connector. Bring it over.|Import…|Not in the list?|Set up any MCP server by hand: a program on this computer or an online address.|Set up by hand…");
    const press = (/** @type {string} */ words, n = 0) => buttonsOf(t.el).filter((b) => textOf(b) === words)[n].dispatch("click");
    press("Add", 1);
    press("Browse all 3 connectors…");
    press("Import…");
    press("Set up by hand…");
    assert.deepEqual(t.said, [["add", "linear"], ["browse"], ["import"], ["manual"]]);
    assert.equal(t.timers.length, 0, "nothing more to read");
  });

  test("read again while the marketplaces are read; with none on this computer, Get the list; a failed read said", async () => {
    let reads = 0;
    const t = welcomeWith((p, m) => (p.startsWith("/plugins/connectors?") ? (++reads === 1 ? { connectors: [], reading: 4 } : { connectors: [crow()], reading: 0 }) : p.startsWith("/mcp-servers/import") ? new Error("no") : undefined));
    await flush();
    assert.match(textOf(t.el), /Suggested\|Reading the marketplaces' plugins…\|Browse all 0 connectors…/);
    assert.match(textOf(t.el), /Other apps can keep connectors of their own/, "a failed read of the other apps leaves its words");
    t.timers.shift()?.();
    await flush();
    assert.match(textOf(t.el), /Suggested\|Li\|Linear\|Online service\|Add\|Browse all 1 connectors…/);
    let fetched = false;
    const none = welcomeWith((p, m) => (p.startsWith("/plugins/connectors?") ? (fetched ? { connectors: [crow()], reading: 0 } : { none: true }) : p === "/plugins/connectors/anthropic" && m === "POST" ? ((fetched = true), {}) : { sources: [] }));
    await flush();
    assert.match(textOf(none.el), new RegExp(`Suggested\\|${NO_LIST}\\|${GET_LIST}\\|`));
    buttonsOf(none.el).find((b) => textOf(b) === GET_LIST).dispatch("click");
    await flush();
    assert.ok(none.calls.includes("POST /plugins/connectors/anthropic"));
    assert.match(textOf(none.el), /\|Li\|Linear\|/);
    const failed = welcomeWith(() => new Error("the catalogue could not be read"));
    await flush();
    assert.match(textOf(failed.el), /Suggested\|the catalogue could not be read\|Browse all connectors…/);
  });

  // (fails before: yes — the review of 12-10: the block's Add, Get the list, Import… and Set up by hand… carried no mark)
  test("on a view-only device's page: each Add, Get the list, Import… and Set up by hand… are hidden; Browse all offered", async () => {
    const t = welcomeWith((p) => (p.startsWith("/plugins/connectors?") ? { connectors: [crow(), crow({ name: "github", title: "GitHub" })], reading: 0 } : { sources: [] }));
    await flush();
    assert.deepEqual(writesOf(t.el), { hidden: ["Add GitHub", "Add Linear", "Import…", "Set up by hand…"], offered: ["Browse all 2 connectors…"] });
    const none = welcomeWith((p) => (p.startsWith("/plugins/connectors?") ? { none: true } : { sources: [] }));
    await flush();
    assert.deepEqual(writesOf(none.el), { hidden: [GET_LIST, "Import…", "Set up by hand…"], offered: ["Browse all connectors…"] });
  });
});

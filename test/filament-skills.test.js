// @ts-check
// Filament's own skills (the owner's word of 11-26): filament-skill, an index on in every chat, and one skill per part
// of Filament that an agent loads from it on demand, so it configures, controls and explains Filament without guessing.
// These tests hold the skills to what Filament is: each skill the index names ships, each command, setting path, agent
// field and Space action a skill names exists, so a command renamed or a setting moved fails here, not in a person's
// chat.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseSkillFile, skillLines } from "../src/app/agent/skills.js";
import { COMMANDS } from "../src/cli/commands.js";
import { FIELD_SECTIONS, fieldLeaf } from "../src/app/config-fields.js";
import { ACP, CONFIG_SCHEMA } from "../src/core/schema.js";
import { KNOBS, SKILLS_ON_SHIPPED } from "../src/services/session-settings.js";
import { loopToolArgs } from "../src/app/agent/tools.js";
import { SPACE_ACTIONS } from "../src/app/agent/space.js";
import { FLOW_ACTIONS, FLOW_BOX_DOES, FLOW_TOOL } from "../src/app/agent/flow-tool.js";
import { FLOW_LIMITS } from "../src/core/flow.js";
import { MAY_WORDS, TOOL_WORDS } from "../src/ui/harness/lib/agent-cards.js";
import { CARD_LIMITS, CARD_VIEWS } from "../src/services/agent-cards.js";
import { SUBAGENT_VIEW_WORDS } from "../src/core/context-words.js";
import { PAGE_ROWS, SECTIONS } from "../src/ui/harness/settings/page.js";
import { THREAD_SWITCHED_OFF, THREAD_TOOL_THERE } from "../src/app/agent/thread-tool.js";
import { THREAD_LIMITS } from "../src/core/threads.js";
import { SUBAGENT_EFFORTS } from "../src/core/schema.js";
import { LETTER_CHARS, OUTBOX_MOST } from "../src/app/letters.js";
import { THREADS_USAGE } from "../src/cli/thread-tools.js";
import { AGENT_CATALOGUE } from "../src/core/catalogues.js";
import { FAILURE_KINDS } from "../src/adapters/agents/acp/failures.js";
import { PLUGIN_TABS } from "../src/ui/harness/library/plugins.js";
import { ADD_TABS } from "../src/ui/harness/library/add-skill.js";

const SHIPPED = join(import.meta.dirname, "..", "src", "skills");
const names = readdirSync(SHIPPED, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
/** @param {string} name */
const skillOf = (name) => parseSkillFile(readFileSync(join(SHIPPED, name, "SKILL.md"), "utf8"));
/** The skills this work wrote: the index and the parts it names. */
const OURS = names.filter((n) => n.startsWith("filament-"));
/** Every `code` span of a skill's body. @param {string} body */
const spans = (body) => [...body.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);

// (fails before: yes — Filament shipped no index, and no skill but filament-setup said how any part of it works)
test("the index ships, is on from Filament, and names every skill Filament ships; each skill it names ships", () => {
  assert.deepEqual(SKILLS_ON_SHIPPED.map((s) => s.name), ["filament-skill"]);
  const { meta, body } = skillOf("filament-skill");
  assert.equal(meta.name, "filament-skill");
  assert.match(String(meta.description), /Load it whenever something about Filament is unclear to you/);
  assert.equal(meta.triggers, undefined, "loaded by its description and its line, never by the person's words");
  const named = [...body.matchAll(/\*\*([A-Za-z0-9_-]+)\*\*/g)].map((m) => m[1]).filter((n) => n.startsWith("filament") || n === "run-everywhere");
  for (const n of named) assert.ok(names.includes(n), `the index names ${n}, which ships`);
  for (const n of names.filter((x) => x !== "filament-skill")) assert.ok(named.includes(n), `the index names ${n}`);
});

// (fails before: yes — the review of 263db2d93: the line cut the description at its first sentence, the list of parts,
// and the words that say when to load it never reached the agent)
test("the index's line in every chat says when to load it, whole", () => {
  const { meta } = skillOf("filament-skill");
  const skill = /** @type {import("../src/app/agent/skills.js").Skill} */ ({ name: "filament-skill", description: String(meta.description), triggers: [], path: "", folder: "", body: "", chars: 0, plugin: "", kind: "skill" });
  const [line] = skillLines([skill]);
  assert.equal(line, "- filament-skill — Load it whenever something about Filament is unclear to you, the person asks how a part of it works, or something in Filament needs setting up or changing.");
});

test("each skill Filament ships: its folder's name, a description that says when to load it, no trigger words, a page an agent reads at once", () => {
  for (const name of OURS) {
    const { meta, body } = skillOf(name);
    assert.equal(meta.name, name);
    assert.match(String(meta.description), /Load it (when|whenever)/, `${name} says when to load it`);
    assert.equal(meta.triggers, undefined, `${name} has no trigger words`);
    // 21,000 since the owner's of 12-19, for the settings skill's row of Start fresh after a cold cache.
    assert.ok(body.length > 1500 && body.length < 21000, `${name}: ${body.length} characters`);
    assert.doesNotMatch(body, /[​-‍⁠﻿]/, `${name} holds no invisible characters`);
  }
});

// (fails before: yes — the bug hunt of 12-10: a skill's line in a chat is its description's first sentence, cut at 160
// characters, and sixteen of the eighteen opened on a list of what they cover: the words that say when to load one
// reached no agent, nor the 300 characters a description is kept to)
test("every skill Filament ships opens on when to load it: its line in a chat says it whole, and no dash", () => {
  for (const name of names) {
    const { meta } = skillOf(name);
    const description = String(meta.description);
    const skill = /** @type {import("../src/app/agent/skills.js").Skill} */ ({ name, description, triggers: [], path: "", folder: "", body: "", chars: 0, plugin: "", kind: "skill" });
    const [line] = skillLines([skill]);
    assert.match(line, new RegExp(`^- ${name} — Load it (when|whenever) [^…]+[.!?]$`), `${name}'s line: ${line}`);
    assert.ok(description.startsWith(line.slice(`- ${name} — `.length)), `${name}: the line is the description's opening sentence`);
    assert.doesNotMatch(description, /[–—]/, `${name}'s description holds no dash`);
  }
});

test("every `filament <command>` a skill names is a command, and its subcommand one the command takes", () => {
  const own = new Set(["start", "print-key", "where", "doctor", "help"]);
  /** @type {Map<string, string>} */
  const usage = new Map(COMMANDS.map((c) => [c.name, `${c.usage} ${c.more || ""}`]));
  let seen = 0;
  for (const name of OURS)
    for (const span of spans(skillOf(name).body)) {
      const m = /^filament\s+(\S+)(?:\s+(\S+))?/.exec(span);
      if (!m || m[1].startsWith("<") || m[1].startsWith("-")) continue;
      seen++;
      assert.ok(own.has(m[1]) || usage.has(m[1]), `${name}: \`${span}\` names a command`);
      const sub = m[2];
      if (!sub || !usage.has(m[1]) || /^[-<[]/.test(sub) || /[A-Z]/.test(sub)) continue;
      for (const word of sub.split("|")) if (/^[a-z][a-z-]*$/.test(word) && ["service", "update", "keys", "agents", "memory", "devices", "settings", "workspace", "threads"].includes(m[1])) assert.ok(String(usage.get(m[1])).includes(word), `${name}: \`${span}\`: ${m[1]} takes ${word}`);
    }
  assert.ok(seen > 60, `the skills name commands: ${seen}`);
});

/** Whether the configuration's schema has a setting at a dotted path. @param {string} path */
function inSchema(path) {
  try {
    fieldLeaf(path);
    return true;
  } catch (e) {
    if (/holds credentials/.test(String(/** @type {any} */ (e).message))) return true;
  }
  // A coding agent's own settings: its upstream's `acp` block, said as `acp.<key>` as the guide says them.
  if (path.startsWith("acp.")) return Object.hasOwn(/** @type {any} */ (ACP), path.slice(4));
  /** @type {any} */
  let node = CONFIG_SCHEMA;
  for (const k of path.split(".")) node = node && typeof node === "object" ? node[k] : undefined;
  return !!node;
}

/**
 * Whether a chat's settings have a knob at a dotted path, or knobs under it (`context.compaction.*`). A path inside a
 * knob's own value is none (the audit of 11-27: `loop.tools.come_back` read as a setting, though `/set` takes only the
 * map `loop.tools`, and a skill told agents to set it). @param {string} path
 */
function inKnobs(path) {
  const p = path.replace(/\.\*$/, "");
  return Object.hasOwn(KNOBS, p) || Object.keys(KNOBS).some((k) => k.startsWith(`${p}.`));
}

test("every setting path a skill names is a setting: Filament's configuration or a chat's knob", () => {
  const FILE = /\.(json|jsonl|key|db|log|lock|yml|sh|ps1|js|mjs|md|plist|service|toml|ipynb|exe|com|localhost|internal|net|io|zip)$/;
  let seen = 0;
  for (const name of OURS)
    for (const span of spans(skillOf(name).body)) {
      if (!/^[a-z][A-Za-z]*(\.[A-Za-z_]+)+$/.test(span) || FILE.test(span)) continue;
      seen++;
      assert.ok(inSchema(span) || inKnobs(span), `${name}: \`${span}\` is a setting`);
    }
  assert.ok(seen > 40, `the skills name settings: ${seen}`);
});

// (fails before: yes — the audit of 11-27: the help named five of the eight sections settings set takes, and the index
// tells an agent to trust a command's help over a skill)
test("settings' help names every section settings set takes, and each single path it names is one it takes", () => {
  const more = String(COMMANDS.find((c) => c.name === "settings")?.more || "");
  for (const section of FIELD_SECTIONS) assert.match(more, new RegExp(`\\b${section}\\b`), `the help names ${section}`);
  const leaves = [...more.matchAll(/\bsessions\.[A-Za-z]+/g)].map((m) => m[0]);
  assert.ok(leaves.length >= 3, leaves.join(", "));
  for (const leaf of leaves) assert.doesNotThrow(() => fieldLeaf(leaf), leaf);
});

test("the agent tool's fields filament-agents lists are the tool's, and filament-spaces' actions the space tool's", () => {
  const agent = /** @type {any} */ (loopToolArgs({ machines: true }).find((t) => t.name === "agent"));
  const body = skillOf("filament-agents").body;
  const table = body.slice(body.indexOf("| Field |"), body.indexOf("\n\n", body.indexOf("| Field |")));
  const fields = [...table.matchAll(/^\| ([^|]+)\|/gm)].flatMap((m) => [...m[1].matchAll(/`([a-z_]+)`/g)].map((x) => x[1]));
  assert.ok(fields.length > 15, fields.join(", "));
  for (const f of fields) assert.ok(f in agent.input_schema.properties, `the agent tool takes ${f}`);
  const spaces = skillOf("filament-spaces").body;
  const rows = spaces.slice(spaces.indexOf("| Action |"), spaces.indexOf("\n\n", spaces.indexOf("| Action |")));
  const actions = [...rows.matchAll(/^\| ([^|]+)\|/gm)].flatMap((m) => [...m[1].matchAll(/`([a-z]+)`/g)].map((x) => x[1]));
  assert.ok(actions.length >= 12, actions.join(", "));
  for (const a of actions) assert.ok(SPACE_ACTIONS.includes(a), `the space tool takes ${a}`);
});

// (fails before: yes — flows had one paragraph in filament-agents, and no skill said how a person makes, starts or
// drives one)
test("filament-workflows names every action of the flow tool, each field it says, what box does, and the flow's limits", () => {
  const body = skillOf("filament-workflows").body;
  const table = body.slice(body.indexOf("| Action |"), body.indexOf("\n\n", body.indexOf("| Action |")));
  const rows = [...table.matchAll(/^\| `([a-z]+)` \|/gm)].map((m) => m[1]);
  assert.deepEqual(rows, [...FLOW_ACTIONS]);
  const props = FLOW_TOOL.input_schema.properties;
  const box = props.steps.items.properties.boxes.items.properties;
  const said = [...table.matchAll(/^\| `[a-z]+` \| (.*)$/gm)].flatMap((m) => [...m[1].matchAll(/`([a-zA-Z]+)`/g)].map((x) => x[1]));
  for (const f of said) assert.ok(f in props || FLOW_ACTIONS.includes(f), `the flow tool takes ${f}`);
  for (const f of Object.keys(props).filter((f) => f !== "action")) assert.ok(said.includes(f), `the table says ${f}`);
  for (const d of FLOW_BOX_DOES) assert.match(table, new RegExp(`\\b${d}\\b`), `box's ${d} is said`);
  const at = body.indexOf("A box is one of these");
  const boxes = body.slice(body.indexOf("```", at), body.indexOf("```", body.indexOf("```", at) + 3));
  for (const line of boxes.split("\n").slice(1).filter(Boolean)) assert.ok(Object.keys(JSON.parse(line)).every((f) => f in box), line);
  for (const f of Object.keys(box)) assert.ok(boxes.includes(`"${f}"`), `a box's ${f} is said`);
  const lim = /Limits: (\d+) steps, (\d+) boxes a step, (\d+) boxes in all, (\d+) needs a box; the title (\d+) characters, a box's words ([\d,]+),\s+a step's why (\d+)\./.exec(body);
  assert.ok(lim, "the limits line");
  assert.deepEqual(lim.slice(1).map((n) => Number(n.replace(",", ""))), [FLOW_LIMITS.steps, FLOW_LIMITS.boxes, FLOW_LIMITS.total, FLOW_LIMITS.needs, FLOW_LIMITS.title, FLOW_LIMITS.words, FLOW_LIMITS.why]);
});

// (fails before: yes — filament-chats said nothing of a running turn's buttons, the queue, archiving or the panes)
test("filament-chats says a running turn, archiving and the panes by the page's own labels", () => {
  /** Every page file's text under a folder. @param {string} dir @returns {string[]} */
  const ui = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? ui(join(dir, d.name)) : d.name.endsWith(".js") ? [readFileSync(join(dir, d.name), "utf8")] : []));
  const page = ui(join(import.meta.dirname, "..", "src", "ui")).join("\n");
  const body = skillOf("filament-chats").body.replace(/\s+/g, " ");
  assert.match(body, /Full goal instructions/);
  assert.match(body, /`draft` fence.*Copy draft.*Wrap lines/);
  assert.match(body, /\/goal slice <text>.*first step/);
  for (const l of ["Interrupt and send", "Stop and compact", "Weigh aside first", "Force stop", "Run in background", "Remembered rules", "Archive project", "Unarchive", "Show archived", "Compact now…", "Just send from now on", "Send as it is", "Grid as they open", "One column", "Tabs in one pane", "Over the chat", "Hide panes", "Pop out", "In a window of its own"]) {
    assert.ok(page.includes(`"${l}`), `the page says ${l}`);
    assert.ok(body.includes(l), `filament-chats says ${l}`);
  }
});

// (fails before: yes — filament-memory named no row of Settings › Memory, filament-proxy no step of Add a provider)
test("filament-memory names every row of Settings › Memory, and filament-proxy a provider's steps and rows, by the pages' own labels", () => {
  const memory = skillOf("filament-memory").body.replace(/\s+/g, " ");
  const rows = /** @type {readonly any[]} */ (PAGE_ROWS.memory);
  assert.ok(rows.length > 5, "Settings › Memory's rows");
  for (const r of rows) {
    if (r.path) assert.ok(memory.includes(`\`${r.path}\``), `filament-memory names ${r.path}`);
    if (r.label) assert.ok(memory.includes(`**${r.label}**`), `filament-memory names the row ${r.label}`);
  }
  const settings = join(import.meta.dirname, "..", "src", "ui", "harness");
  // The compatible addresses' tiles are the page's shared list's (ui/lib/providers.js `CUSTOM`).
  const page = ["settings/providers.js", "lib/model-rows.js", "../lib/providers.js"].map((f) => readFileSync(join(settings, f), "utf8")).join("\n");
  const proxy = skillOf("filament-proxy").body.replace(/\s+/g, " ");
  assert.doesNotMatch(proxy, /\bAssistant\b|\/api\/assistant\//);
  assert.match(proxy, /\*\*Save changes\*\*/);
  for (const l of ["Add a provider", "Which one", "OpenAI Compatible", "Anthropic Compatible", "Its plan", "Its address needs", "Its address", "The key", "Prefix", "Test", "Filter models", "Remove this provider…", "Agents at once", "Tune ›", "Backups ›", "Hide all", "Add a model by name"]) {
    assert.ok(page.includes(`"${l}"`), `the providers page says ${l}`);
    assert.ok(proxy.includes(`**${l}**`), `filament-proxy says ${l}`);
  }
});

// (fails before: yes — no skill said Settings page by page: an agent asked where a row is guessed)
test("filament-settings names every Settings page, every row its search lists, and the setting behind each schema row", () => {
  const body = skillOf("filament-settings").body.replace(/\s+/g, " ");
  assert.match(body, /KDE X11.*xprop.*work continues/i);
  for (const s of SECTIONS) assert.ok(body.includes(s.label), `the skill names the page ${s.label}`);
  // A project's line in a row's place, and the page's own title: no row of their own to name.
  const notRows = new Set(["Told and given in every chat", "How earlier turns reach the model"]);
  for (const [page, rows] of Object.entries(PAGE_ROWS)) {
    for (const r of /** @type {readonly any[]} */ (rows)) {
      if (r.path) assert.ok(body.includes(`\`${r.path}\``), `${page}: the skill names ${r.path}`);
      else if (r.label && !notRows.has(r.label)) assert.ok(body.includes(`**${r.label}**`), `${page}: the skill names the row ${r.label}`);
    }
  }
});

test("the account skills distinguish a preview, a paid start and a continuation", () => {
  const proxy = skillOf("filament-proxy").body;
  for (const words of ["agents order codex set", "paid block|review", "grants no payment approval", "agents revoke-paid <connection>", "agents preview codex chat", "agents preview codex model", "model.accountPriority --unset --chat", "uncapped", "model.accountRecovery", "Switch to", "Check again", "Save order"])
    assert.ok(proxy.includes(words), words);
  assert.match(skillOf("filament-coding-agents").body, /agents revoke-paid <connection>/);
  assert.match(skillOf("filament-chats").body, /filament agents order <agent>/);
  for (const name of ["filament-chats", "filament-coding-agents"])
    assert.ok(skillOf(name).body.includes("filament chats tools <id> [turn] --json"));
  for (const name of ["filament-chats", "filament-proxy", "filament-coding-agents"])
    assert.match(skillOf(name).body, /filament chats recovery <id> --json/);
  for (const name of ["filament-settings", "filament-chats", "filament-coding-agents"])
    assert.match(skillOf(name).body, /\*\*filament-proxy\*\*/);
});

// (fails before: yes — no guidance on saving a worker separately from personal Codex history)
test("worker and memory skills explain Codex history, consent and remote support", () => {
  const coding = skillOf("filament-coding-agents").body;
  assert.match(coding, /agents account workers codex private --account Default/);
  assert.match(coding, /agents account workers codex share --account Default/);
  assert.match(coding, /agents account workers codex block --account Default/);
  assert.match(coding, /Share worker history/);
  for (const part of ["--model <name>", "--confirm <target.version>", "--cancel", "Exit 4"]) assert.ok(coding.includes(part), part);
  for (const name of ["filament-coding-agents", "filament-agents", "filament-setup"])
    assert.match(skillOf(name).body, /filament chats workers <id> --json/);
  assert.match(coding, /Blocked\*\* is the default/);
  assert.match(coding, /chat's \*\*Agents\*\* tab, pick a model from the new account under \*\*Agents run on/i);
  assert.match(skillOf("filament-agents").body, /Codex Recents/);
  assert.match(skillOf("filament-machines").body, /Codex Recents/);
  assert.match(skillOf("filament-memory").body, /temporary session/);
});

// (fails before: yes — filament-agents said a card's parts in a line, and no step of making one by its labels)
test("filament-agents makes a card by the editor's own labels: its parts, its three levels and its tools", () => {
  const body = skillOf("filament-agents").body;
  const steps = body.slice(body.indexOf("**Make one, step by step**"), body.indexOf("**Change one**"));
  const page = readFileSync(join(import.meta.dirname, "..", "src", "ui", "harness", "library", "agents.js"), "utf8");
  const labels = /const FIELD_LABELS = Object\.freeze\(\{([^}]*)\}\)/.exec(page);
  assert.ok(labels, "the editor's FIELD_LABELS");
  for (const [, l] of labels[1].matchAll(/: "([^"]+)"/g)) assert.ok(steps.includes(`**${l}**`), `the steps name ${l}`);
  for (const l of ["Tag", "Of the chat", "And the turn running now", "And the code changes, as a patch"]) {
    assert.ok(page.includes(`"${l}"`), `the editor says ${l}`);
    assert.ok(steps.includes(`**${l}**`), `the steps name ${l}`);
  }
  for (const w of Object.values(MAY_WORDS)) assert.ok(steps.includes(`**${w}**`), `the steps name the level ${w}`);
  for (const t of Object.values(TOOL_WORDS)) assert.ok(steps.includes(t.name), `the steps name the tool ${t.name}`);
  const sees = /\*\*Of the chat\*\* \(([^)]*)\)/.exec(steps);
  assert.deepEqual(sees?.[1].split(", "), CARD_VIEWS.map((v) => SUBAGENT_VIEW_WORDS.find((w) => w.id === v)?.name));
  const lim = (/** @type {string} */ re) => Number(new RegExp(re).exec(steps)?.[1].replace(",", ""));
  assert.equal(lim("`@qa`, (\\d+) characters at most"), CARD_LIMITS.tag);
  assert.equal(lim("\\*\\*Name\\*\\* \\((\\d+) characters\\)"), CARD_LIMITS.name);
  assert.equal(lim("what to use it for \\((\\d+)\\)"), CARD_LIMITS.goodFor);
  assert.equal(lim("up to ([\\d,]+) characters"), CARD_LIMITS.thinks);
  const most = /\*\*Model\*\*: up to (\w+), \*first\*/.exec(steps)?.[1] ?? "";
  assert.equal(["", "one", "two", "three", "four", "five", "six", "seven", "eight"].indexOf(most), CARD_LIMITS.models);
  assert.ok(page.includes('"New agent…"') && body.includes("**New agent…**"));
  assert.ok(page.includes("Your agent may use it") && body.includes("**Your agent may use it**"));
});

// (fails before: yes — the owner's of 12-02, everything new in Filament covered in its skill: the thread tool's
// `machine` and `filament threads` were in no skill, and filament-agents named six of the tool's fields in a line)
test("filament-threads names every field of the thread tool, its efforts, its limits and letters', and every start flag of filament threads", () => {
  const body = skillOf("filament-threads").body;
  const table = body.slice(body.indexOf("| Field |"), body.indexOf("\n\n", body.indexOf("| Field |")));
  const fields = [...table.matchAll(/^\| ([^|]+)\|/gm)].flatMap((m) => [...m[1].matchAll(/`([a-z_]+)`/g)].map((x) => x[1]));
  assert.deepEqual(fields.toSorted(), Object.keys(THREAD_TOOL_THERE.input_schema.properties).toSorted());
  const effort = /^\| `effort` \| (.*)$/m.exec(table)?.[1] ?? "";
  assert.deepEqual([...effort.matchAll(/`([a-z]+)`/g)].map((m) => m[1]), [...SUBAGENT_EFFORTS]);
  const lim = /Limits: (\d+) starts per message of the person's, (\d+) levels deep, a brief of ([\d,]+) characters, a title of (\d+)\./.exec(body);
  assert.ok(lim, "the limits line");
  assert.deepEqual(lim.slice(1).map((n) => Number(n.replace(",", ""))), [THREAD_LIMITS.perMessage, THREAD_LIMITS.depth, THREAD_LIMITS.brief, THREAD_LIMITS.title]);
  const flat = body.replace(/\s+/g, " ");
  assert.ok(flat.includes(`*${THREAD_SWITCHED_OFF.split(". ")[0]}.*`), "the switch's refusal in the tool's words");
  assert.ok(flat.includes("There is no limit on the number of letters"), "unattended correspondence");
  assert.ok(flat.includes(`${LETTER_CHARS.toLocaleString("en-US")} characters each`), "a letter's length");
  assert.ok(flat.includes(`holds it, ${OUTBOX_MOST} at most`), "the letters held for a machine away");
  const flags = [...THREADS_USAGE.matchAll(/--([a-z-]+)/g)].map((m) => m[1]);
  assert.ok(flags.length >= 10, flags.join(", "));
  for (const f of flags) assert.match(flat, new RegExp(`--${f}\\b`), `the skill says --${f}`);
});

test("chat moves are discoverable from the CLI and both chat and setup skills", () => {
  const help = COMMANDS.find((c) => c.name === "chats")?.more || "";
  const setup = skillOf("filament-setup").body;
  const chats = skillOf("filament-chats").body;
  for (const part of ["chats search", "chats projects", "chats show", "chats move", "--undo", "--outside", "--confirm", "--json"]) {
    assert.ok(help.includes(part), part);
    assert.ok(setup.includes(part), part);
  }
  for (const part of ["filament-setup", "chats move", "chats show", "review"]) assert.ok(chats.includes(part), part);
  for (const field of ["review", "version", "undo", "reviewMoveBack", "previousProject", "projectId"]) assert.ok(setup.includes(`\`${field}\``), field);
});

// (fails before: yes — x99: the coding agents filled filament-setup to its cap, so a new command (`filament desk`) had
// no row in its table; they get a skill of their own, held to the agents Filament knows, its command and their failures)
test("filament-coding-agents names every agent Filament knows by its model names, every agents subcommand, and each kind a failure is said as", () => {
  const body = skillOf("filament-coding-agents").body;
  for (const a of AGENT_CATALOGUE) assert.ok(body.includes(`\`${a.prefix}/`), `the skill names ${a.id}'s models (${a.prefix}/…)`);
  const usage = String(COMMANDS.find((c) => c.name === "agents")?.usage);
  const subs = [...new Set([...usage.matchAll(/\b([a-z][a-z-]+)\b/g)].map((m) => m[1]).filter((w) => !["agents", "id"].includes(w)))];
  assert.ok(subs.length >= 12, subs.join(", "));
  for (const s of subs) assert.match(body, new RegExp(`\`(?:filament )?agents [^\`]*\\b${s}\\b`), `the skill says agents ${s}`);
  const table = body.slice(body.indexOf("| Kind |"), body.indexOf("\n\n", body.indexOf("| Kind |")));
  assert.deepEqual([...table.matchAll(/^\| `([a-z]+)` \|/gm)].map((m) => m[1]), [...FAILURE_KINDS]);
  const setup = skillOf("filament-setup").body;
  assert.match(setup, /Coding agents.*API keys \(optional\).*Default model/);
  assert.match(setup, /Use an API key[\s\S]*filament agents[\s\S]*filament models[\s\S]*filament set model\.name <model> --defaults/);
  assert.match(skillOf("filament-proxy").body, /API keys \(optional\).*Coding agents/);
  assert.match(setup, /skill \*\*filament-coding-agents\*\*/, "filament-setup points to it");
  assert.match(setup, /`filament desk \[list\]`, `desk hide\\\|show <machine>`/, "and has room for filament desk");
});

// (fails before: yes — x112: pairing, the ways in and devices filled filament-machines to its cap; they get a skill of
// their own, held to the Remote access page's rows and to every form and flag of the commands that pair)
test("filament-remote-access names each Remote access row but a machine's card and SSH setup, every pairing command's forms and flags, and the skills around it point to it", () => {
  const body = skillOf("filament-remote-access").body;
  const flat = body.replace(/\s+/g, " ");
  const others = new Set(["Machines", "Set up a machine over SSH"]);
  for (const r of PAGE_ROWS.remote) {
    if (others.has(r.label)) continue;
    if (r.path) assert.ok(body.includes(`\`${r.path}\``), `the skill names ${r.path}`);
    else assert.ok(body.includes(`**${r.label}**`) || body.includes(`**${r.label}…**`), `the skill names the row ${r.label}`);
  }
  for (const name of ["pair", "connect", "disconnect", "devices", "open"]) {
    const usage = String(COMMANDS.find((c) => c.name === name)?.usage);
    for (const flag of usage.match(/--[a-z-]+/g) || []) assert.match(flat, new RegExp(`\`filament ${name} [^\`]*${flag}\\b`), `the skill says filament ${name} ${flag}`);
    // Its forms: split where a bar stands outside the brackets.
    for (const form of usage.split(/ \| (?![^[]*\])/)) assert.ok(flat.includes(`\`filament ${form.replace(/ \[--.*$/, "")}`), `the skill says \`filament ${form}\``);
  }
  for (const name of ["filament-machines", "filament-servers", "filament-settings", "filament-setup"])
    assert.match(skillOf(name).body, /\*\*filament-remote-access\*\*/, `${name} points to it`);
});

// (fails before: yes — the Library redesign of 12-10: filament-tools said the pages Library › Skills and Library ›
// Plugins & Connectors were, Applies to, Add skills…, Run its hooks, a row's ⋯ › Sign in with another account…; the
// new pages' words filled it past its cap, so connectors and plugins got a skill of their own)
test("filament-connectors says Library › Plugins & Connectors, and filament-tools Library › Skills, by the pages' own labels, and none they dropped", () => {
  const harness = join(import.meta.dirname, "..", "src", "ui", "harness");
  /** The pages' files' text. @param {string[]} files */
  const read = (files) => files.map((f) => readFileSync(join(harness, f), "utf8")).join("\n");
  /** Whether a skill's body bolds a label, a menu's ▾ after it or not. @param {string} body @param {string} l */
  const bolds = (body, l) => new RegExp(`\\*\\*${l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( ▾)?\\*\\*`).test(body);
  const pages = [
    {
      skill: "filament-connectors",
      page: read(["library/plugins.js", "library/get-plugins.js", "library/plugin-sheet.js", "lib/mcp-list.js", "lib/mcp-details.js", "lib/connector-pick.js", "lib/show-for.js", "lib/where.js", "settings/mcp-servers.js", "settings/mcp-events.js", "conversation/timeline.js"]),
      labels: [
        ...PLUGIN_TABS.map((t) => t.label),
        "Show for", "Event access…", "Allow webhooks", "Webhook URL", "Refresh", "Grant access", "Copy token", "Revoke", "Back to All chats", "Reset", "Import from other apps…", "Add connector", "Add a connector", "Not listed? Set one up by hand…", "Set up a connector by hand", "Paste JSON…", "More options", "Time limits", "Test", "Save",
        "Open connector", "Disable for", "Test now", "Details…", "Edit…", "Plugin details…", "Undo", "Remove…", "Test again", "Edit its settings…", "Settings for", "Tools for Filament's agent", "On demand", "Always loaded", "Note for agents",
        "Sign in", "Sign in here", "Paste the address…", "Sign in with another account…", "Sign out…", "Forget…", "Finish setup…", "Save and test",
        "On this computer", "See them", "Get plugins", "Refresh its list", "Add a marketplace…", "Add Anthropic's marketplace", "Open", "Add…", "Where it's on", "Turn off", "Turn on for…", "Values for", "Save values", "Check for updates", "Uninstall…", "Details",
      ],
    },
    {
      skill: "filament-tools",
      page: read(["library/skills.js", "library/add-skill.js", "library/skill-page.js", "lib/show-for.js", "lib/where.js"]),
      labels: [...ADD_TABS.map((t) => t.label), "Show for", "Reset", "Add skill", "Add a skill", "How skills work", "Tick all", "Choose a project", "Make skill", "Copy", "Open", "Update from git", "Remove from Filament…", "Where it's always on", "Craft in a chat…", "Open its crafter chat", "Add books…"],
    },
  ];
  for (const { skill, page, labels } of pages) {
    const body = skillOf(skill).body.replace(/\s+/g, " ");
    for (const l of labels) {
      assert.ok(page.includes(`"${l}`) || page.includes(`\`${l}`), `the pages say ${l}`);
      assert.ok(bolds(body, l), `${skill} says ${l}`);
    }
    for (const l of ["Add skills…", "Craft it in a chat…", "Run its hooks", "Add from this computer", "What this project uses…"]) {
      assert.ok(!page.includes(`"${l}`), `the pages no longer say ${l}`);
      assert.ok(!body.includes(l), `${skill} no longer says ${l}`);
    }
    assert.ok(!body.includes("Applies to"), `${skill}: Show for, a view, took Applies to's place on these pages`);
  }
  assert.match(skillOf("filament-tools").body, /\*\*filament-connectors\*\*/, "filament-tools points to it");
  assert.match(skillOf("filament-spaces").body, /\*\*filament-connectors\*\* for connectors/, "and the Space's Connectors… to it");
});

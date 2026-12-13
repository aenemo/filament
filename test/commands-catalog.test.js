// The catalogue of what can be typed into a chat (src/app/commands/registry.js): every group, the configured words, and
// the markdown docs/COMMANDS.md is generated from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { commandCatalog, commandsMarkdown } from "../src/app/commands/registry.js";

// (fails before: yes — the owner's rules of 10-31: the catalogue still listed /turns, a command that chose how earlier
// turns are sent, with its configured word, and /trim, which answered a client's compaction)
test("commands catalog: every group, the configured words, and the markdown", () => {
  const cat = commandCatalog({ rules: { trim: { command: "/trim" }, view: { command: "/ctx", enabled: true } }, memory: { commands: { prefix: "@m" } } });
  assert.deepEqual(cat.words, { goal: "/goal", mem: "@m" }, "an old view rule or trim rule names no word");
  const ids = cat.groups.map((g) => g.id);
  for (const id of ["chat", "goal", "compact", "memory", "agent", "model-name"]) assert.ok(ids.includes(id), id);
  assert.ok(!ids.includes("view") && !ids.includes("trim"), "no group chooses how earlier turns are sent, nor answers a client's compaction");
  assert.ok(!cat.groups.some((g) => g.commands.some((c) => /^\/(ctx|turns|view|trim)\b/.test(c.command))), "nor any command");
  for (const g of cat.groups) for (const c of g.commands) { assert.ok(c.forms.length >= 1, c.command); assert.ok(c.where.length >= 1, c.command); assert.ok(c.summary.length > 20, c.command); }
  const md = commandsMarkdown();
  assert.match(md, /^# Commands you can type into a chat/);
  assert.doesNotMatch(md, /\| `\/(turns|view|trim)\b/); assert.match(md, /\| `\/compact` \|/);
  assert.ok(md.split("\n").length > 40);
  assert.match(md, /\/goal accept.*original (?:requirements|restrictions)/);
  assert.match(md, /\/goal slice <text>.*first step/);
  assert.match(md, /\/goal status.*full instructions/);
});

// (fails before: yes — the owner's rule of 10-31: the catalogue offered `@mem attach`, which filed a client's chat under
// another session, and `@mem new` said it detached an attached chat)
test("commands catalog: memory's commands file no chat under another session", () => {
  const memory = commandCatalog({}).groups.find((g) => g.id === "memory");
  const words = (memory?.commands || []).map((c) => c.command);
  assert.ok(words.includes("@mem load") && words.includes("@mem new"), words.join(", "));
  assert.ok(!words.some((w) => /attach/.test(w)), words.join(", "));
  assert.equal(memory?.commands.find((c) => c.command === "@mem new")?.summary, "Start a fresh memory session in this chat: the next message starts a fresh chain with a fresh briefing, linked to a session of the folder its agent loads in that first turn. A chat of the harness's own goes on as itself; New chat starts fresh.");
  assert.doesNotMatch(commandsMarkdown(), /@mem attach|attached chat/);
});

// (fails before: yes — a form's `|` went into the table bare, `view=<none|folded|window|fork>` and `<n|id>` among
// them, so the rows of `/subagent <task>`, `@mem load` and `@mem attach` had more cells than the header's four)
test("commands markdown: a `|` inside a cell is escaped, so every command's row has its table's four cells", () => {
  const rows = commandsMarkdown()
    .split("\n")
    .filter((l) => l.startsWith("| `"));
  assert.ok(rows.length > 40, `${rows.length} rows`);
  const split = rows.filter((row) => row.replace(/\\\|/g, "").split("|").length - 2 !== 4);
  assert.deepEqual(split, []);
});

// (fails before: yes — with memory off the group came back switched off (`enabled` false), its intro "Memory is off;
// turn it on under Memory to use these", while `@mem` is answered memory on or off)
test("commands catalog: memory's commands are switched off by their own switch alone; with memory off they are still answered", () => {
  const memory = (/** @type {any} */ cfg) => commandCatalog(cfg).groups.find((g) => g.id === "memory");
  const off = memory({ memory: { enabled: false } });
  assert.equal(off?.enabled, true, "memory off leaves its commands on");
  assert.match(off?.intro || "", /in every chat — an outside client's included, memory on or off \(it is off now: nothing is recalled or learned\)/);
  assert.doesNotMatch(off?.intro || "", /turn it on/);
  const switched = memory({ memory: { commands: { enabled: false } } });
  assert.equal(switched?.enabled, false);
  assert.match(switched?.intro || "", /Memory commands are switched off under Memory → Settings → commands\./);
});

// @ts-check
// An agent's recorded traits (src/core/parity/traits.js): versions in number order, the record for a version is the
// newest kept at or below it, and a trait no probe recorded reads as the fallback. The kept records themselves name
// their agent and version as their file does.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trait, versionOrder, withoutPlaces } from "../src/core/parity/traits.js";
import { TRAITS_DIR, recordsOf, traitsOf } from "./parity/records.js";
import { ownTested } from "../src/adapters/agents/tested.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

test("the pinned Claude Code adapter has its own cache lifetime capture", () => {
  const { version } = ownTested().agents["claude-code"];
  const file = join(TRAITS_DIR, `claude-code@${version}.json`);
  const capture = JSON.parse(readFileSync(file, "utf8")).traits["cache.lifetime"];
  assert.ok(capture, "Run node scripts/parity-probe.mjs claude-code --only lifetime --offline --write");
  const long = { option: "1h", markers: ["1h", "1h", "1h"] };
  const short = { option: "5m", markers: [null, null, null] };
  assert.deepEqual(capture.value, {
    "1h": long, "5m": short, unset: { ...short, option: null }, chat: long, worker: short, job: short,
  });
});

test("the tested Codex reaches its model with an empty start and a blank steer", () => {
  const { version } = ownTested().agents.codex;
  const file = join(TRAITS_DIR, `codex@${version}.json`);
  const { traits } = JSON.parse(readFileSync(file, "utf8"));
  for (const name of ["wake.emptyStart", "wake.blankSteer"]) {
    assert.equal(traits[name]?.probe, "retention", "Run node scripts/parity-probe.mjs codex --only retention --offline --write");
    assert.equal(traits[name].value, true, name);
  }
});

test("versions compare as numbers", () => {
  assert.ok(versionOrder("0.93.0", "0.110.0") < 0);
  assert.ok(versionOrder("1.5.15", "1.5.2") > 0);
  assert.equal(versionOrder("1.5", "1.5.0"), 0);
});

test("an agent's traits at a version: the newest record at or below it, the newest with none named", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-traits-"));
  try {
    /** @param {string} version @param {boolean} words */
    const keep = (version, words) =>
      writeFileSync(join(dir, `probe-agent@${version}.json`), JSON.stringify({ agent: "probe-agent", version, model: "m", probedAt: "2026-11-26", traits: { "refusal.metaReachesModel": { value: words, probe: "refusal" } } }));
    keep("0.93.0", false);
    keep("0.110.0", true);
    writeFileSync(join(dir, "other@1.0.0.json"), JSON.stringify({ agent: "other", version: "1.0.0", model: "m", probedAt: "x", traits: {} }));
    assert.deepEqual(recordsOf("probe-agent", dir).map((r) => r.version), ["0.93.0", "0.110.0"]);
    assert.equal(traitsOf("probe-agent", undefined, dir)?.version, "0.110.0");
    assert.equal(traitsOf("probe-agent", "0.100.0", dir)?.version, "0.93.0");
    assert.equal(traitsOf("probe-agent", "0.50.0", dir), null);
    assert.equal(trait(traitsOf("probe-agent", "0.93.0", dir), "refusal.metaReachesModel"), false);
    assert.equal(trait(traitsOf("probe-agent", "0.93.0", dir), "hooks.http", "unprobed"), "unprobed");
    assert.equal(trait(null, "anything", 1), 1);
  } finally {
    removeTreeSync(dir);
  }
});

test("a partial probe changes only its measured traits without moving the version of tool limits", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-traits-"));
  try {
    const base = { agent: "probe", model: "m", probedAt: "2026-12-14" };
    const older = { ...base, version: "1.0", traits: { "hooks.http": { value: true, probe: "hooks" }, "compaction.channels": { value: 1, probe: "retention" } } };
    const newer = { ...base, version: "1.1", partial: true, traits: { "compaction.channels": { value: 2, probe: "retention" } } };
    for (const r of [older, newer]) writeFileSync(join(dir, "probe@" + r.version + ".json"), JSON.stringify(r));
    const [one, two] = recordsOf("probe", dir);
    assert.equal(trait(two, "hooks.http"), true);
    assert.equal(trait(two, "compaction.channels"), 2);
    assert.equal(trait(one, "compaction.channels"), 1);
  } finally {
    removeTreeSync(dir);
  }
});

test("every kept record names its agent and version as its file does, and each trait its probe", () => {
  for (const f of readdirSync(TRAITS_DIR).filter((n) => n.endsWith(".json"))) {
    const r = JSON.parse(readFileSync(join(TRAITS_DIR, f), "utf8"));
    assert.equal(f, `${r.agent}@${r.version}.json`, f);
    assert.ok(r.model && r.probedAt, `${f}: model and date`);
    for (const [name, t] of Object.entries(r.traits)) assert.ok(/** @type {any} */ (t).probe, `${f}: ${name} names its probe`);
  }
});

test("a record fit to keep writes each of the machine's folders as its label, however a trait spells it", () => {
  // (fails before: yes — the probe wrote its records as its agents' words had them, the person's user folder in them)
  const places = /** @type {[string, string][]} */ ([["C:\\Users\\Ada", "<home>"], ["C:\\Users\\Ada\\AppData\\Local\\Temp", "<temp>"]]);
  /** @param {unknown} seen */
  const kept = (seen) => withoutPlaces({ traits: { "probe.trait": { value: true, probe: "p", seen } } }, places).traits["probe.trait"].seen;
  const temp = "C:\\Users\\Ada\\AppData\\Local\\Temp";
  assert.equal(kept(`${temp}\\probe\\a.txt`), "<temp>\\probe\\a.txt");
  assert.equal(kept(JSON.stringify({ Path: `${temp}\\probe` })), JSON.stringify({ Path: "<temp>\\probe" }));
  assert.equal(kept(JSON.stringify(JSON.stringify({ cwd: temp }))), JSON.stringify(JSON.stringify({ cwd: "<temp>" })));
  assert.equal(kept("file:///C:/Users/Ada/AppData/Local/Temp/probe"), "file:///<temp>/probe");
  assert.equal(kept("cd /c/Users/Ada/Documents"), "cd /<home>/Documents");
  assert.equal(kept("<home>/.cursor/projects/C-Users-Ada-AppData-Local-Temp-probe"), "<home>/.cursor/projects/<temp>-probe");
  assert.equal(kept("~/.claude/projects/C--Users-Ada-AppData-Local-Temp-probe"), "~/.claude/projects/<temp>-probe");
  assert.equal(kept("c:\\users\\ada\\appdata\\local\\temp"), "<temp>");
  assert.equal(kept(JSON.stringify(`done\n${temp}`)), JSON.stringify("done\n<temp>"));
  assert.equal(kept("C:\\Users\\Adam\\x and C:\\Users\\Ada2"), "C:\\Users\\Adam\\x and C:\\Users\\Ada2", "another person's folder is not this one");
  const deep = withoutPlaces({ traits: { t: { value: { [`${temp}\\a`]: [temp, 3, null, false] }, probe: "p" } } }, places).traits.t;
  assert.deepEqual(deep, { value: { "<temp>\\a": ["<temp>", 3, null, false] }, probe: "p" });

  const posix = /** @type {[string, string][]} */ ([["/home/ada", "<home>"], ["/tmp", "<temp>"]]);
  /** @param {string} seen */
  const there = (seen) => withoutPlaces({ traits: { t: { value: 0, probe: "p", seen } } }, posix).traits.t.seen;
  assert.equal(there("/home/ada/x and /tmp/y"), "<home>/x and <temp>/y");
  assert.equal(there("~/.claude/projects/-home-ada-x"), "~/.claude/projects/<home>-x");
  assert.equal(there("/home/adam, pre-tmp, /tmpfs"), "/home/adam, pre-tmp, /tmpfs");
});

test("no kept record names a person's folder", () => {
  // (fails before: yes — four records named the user folder of the machine they were probed on)
  const person = /[A-Za-z]:?[\\/-]+Users[\\/-]+(?!(?:Public|Default)(?![\p{L}\p{N}]))[\p{L}\p{N}]|(?<![\p{L}\p{N}])[\\/-]+(?:Users|home)[\\/-]+[\p{L}\p{N}]/u;
  for (const f of readdirSync(TRAITS_DIR).filter((n) => n.endsWith(".json"))) {
    const text = readFileSync(join(TRAITS_DIR, f), "utf8");
    const hit = person.exec(text);
    assert.equal(hit && text.slice(Math.max(0, hit.index - 40), hit.index + 40), null, f);
  }
});

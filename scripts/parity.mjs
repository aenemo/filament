#!/usr/bin/env node
// `npm run parity`: the parity program's score (c4). It runs the conformance harness (test/parity/harness.test.js) —
// every agent Filament runs through every scripted step, every item of the core contract judged —, prints each agent's
// score out of 100 by area with the items it does not meet, writes the whole report (each verdict with its reason) as
// JSON, and holds the run to the recorded baseline (test/fixtures/parity-baseline.json, src/core/parity/ratchet.js): an
// item an agent met there and does not now fails the run, as does a score below its baseline's. What a run meets past
// the baseline is said, for --record to keep: parity only moves up.
//
// The harness runs for minutes: each agent's start and each of its steps is said as it goes, and everything the
// harness printed goes to a log beside the report. Its stage keeps a second Filament as a machine for its agents, whose
// calls come from 127.0.0.2 (test/helpers/two-machines.js): on macOS, `sudo ifconfig lo0 alias 127.0.0.2 up` first.
//
//   node scripts/parity.mjs [--parts start,turns,midturn,memory,wakes,tools] [--agents native,claude-code,codex,
//                           antigravity,grok-build,copilot,glm,acp] [--from <results.json>] [--out <report.json>] [--record]
//
// --parts and --agents run some alone: held to the baseline on the items they judged, with no score and no --record.
// --from reads the results a run wrote, or a report this command wrote, instead of running the harness. --record writes
// the baseline from a whole run that ran through without a fault.
import { removeFileSync } from "../src/files/remove-tree.js";
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { AREAS } from "../src/core/parity/contract.js";
import { AGENTS, unknownNames } from "../src/core/parity/harness.js";
import { baselineOf, ratchet, scoreOfRun } from "../src/core/parity/ratchet.js";
import { sweepScratch } from "../test/helpers/scratch.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HARNESS = join(ROOT, "test", "parity", "harness.test.js");
const BASELINE = join(ROOT, "test", "fixtures", "parity-baseline.json");

/** @param {string} message @returns {never} */
function fail(message) {
  process.stderr.write(`parity: ${message}\n`);
  process.exit(2);
}

/** The command line's options. @param {string[]} argv */
function optionsOf(argv) {
  /** `partial`: the run is of some parts or agents alone. @type {{ parts: string, agents: string, from: string, out: string, record: boolean, partial: boolean }} */
  const o = { parts: "", agents: "", from: "", out: join(tmpdir(), "filament-parity-report.json"), record: false, partial: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--record") o.record = true;
    else if (a === "--parts" || a === "--agents" || a === "--from" || a === "--out") {
      const v = argv[++i];
      if (!v) fail(`${a} takes a value`);
      o[/** @type {"parts" | "agents" | "from" | "out"} */ (a.slice(2))] = a === "--from" || a === "--out" ? resolve(v) : v;
    } else fail(`no option ${a}: node scripts/parity.mjs [--parts …] [--agents …] [--from <results.json>] [--out <report.json>] [--record]`);
  }
  const unknown = unknownNames(o, "--agents", "--parts");
  if (unknown) fail(unknown);
  o.partial = !!(o.parts || o.agents);
  if (o.record && o.partial) fail("--record keeps a whole run's baseline: run every part and agent");
  return o;
}

/**
 * The harness run, its progress said as it goes and everything it printed kept in `log`: its exit code once it ends.
 * @param {{ parts: string, agents: string }} o @param {string} results @param {string} log @returns {Promise<number>}
 */
function runHarness(o, results, log) {
  const out = createWriteStream(log);
  const env = { ...process.env, PARITY_RESULTS: results, PARITY_PARTS: o.parts, PARITY_AGENTS: o.agents };
  const child = spawn(process.execPath, ["--test", "--test-reporter=spec", HARNESS], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  const tty = !!process.stdout.isTTY;
  let open = false;
  /** A progress line: an agent's start on a line of its own, each step over the last where the terminal allows. @param {string} line */
  const progress = (line) => {
    const step = /^parity: \S+ step /.test(line);
    if (tty && step) {
      process.stdout.write(`\r\x1b[2K${line}`);
      open = true;
      return;
    }
    if (open) process.stdout.write("\n");
    open = false;
    process.stdout.write(`${line}\n`);
  };
  for (const stream of [child.stdout, child.stderr])
    createInterface({ input: stream }).on("line", (line) => {
      out.write(`${line}\n`);
      if (line.startsWith("parity: ")) progress(line);
    });
  // Ctrl-C reaches the harness too: this waits for it to end, and the folders it left go as at any of its ends.
  const held = () => {};
  process.on("SIGINT", held);
  return new Promise((done) =>
    child.on("close", async (code, signal) => {
      process.off("SIGINT", held);
      if (open) process.stdout.write("\n");
      // However the harness ended (a stage that never reached its stop: killed on a timeout, stopped), the folders it
      // left go now, its process gone (t-parity-leak).
      for (const dir of await sweepScratch()) out.write(`parity: removed ${dir}, which the harness left\n`);
      out.end(() => done(code ?? (signal ? 130 : 1)));
    }),
  );
}

/** A number in a column of `n`. @param {string | number} v @param {number} n */
const col = (v, n) => String(v).padStart(n);

const o = optionsOf(process.argv.slice(2));
// The report goes where --out names it, and the log beside it: its folder made where it is not there yet.
mkdirSync(dirname(o.out), { recursive: true });
const at = new Date().toISOString();
let harnessExit = 0;
let log = "";
let resultsFile = o.from;
if (!resultsFile) {
  resultsFile = join(tmpdir(), `filament-parity-results-${process.pid}.json`);
  log = o.out.replace(/\.json$/i, "") + ".log";
  process.stdout.write(`parity: running the harness${o.parts ? `, parts ${o.parts}` : ""}${o.agents ? `, agents ${o.agents}` : ""}; its log: ${log}\n`);
  harnessExit = await runHarness(o, resultsFile, log);
}
if (!existsSync(resultsFile)) fail(`the harness wrote no results${log ? `: see ${log}` : ""}`);
const read = JSON.parse(readFileSync(resultsFile, "utf8"));
// --from takes the results a harness run wrote, or a report this command wrote: its verdicts are the run's, and what it
// says of the run holds as a run here would — some parts or agents alone record no baseline, nor does one that faulted.
const report = o.from && read.verdicts && typeof read.verdicts === "object" ? read : null;
if (report) {
  if (report.parts !== "all" || report.agents !== "all") o.partial = true;
  harnessExit = Number(report.harnessExit) || 0;
}
/** @type {import("../src/core/parity/ratchet.js").Run} */
const run = report ? report.verdicts : read;
// The results the harness wrote for this run live on in the report.
if (!o.from) removeFileSync(resultsFile);
const names = Object.fromEntries(AGENTS.map((a) => [a.id, a.name]));

// Each agent's score by area, from a run that judged every item; its counts from any run.
const scores = Object.fromEntries(Object.entries(run).map(([agent, verdicts]) => [agent, scoreOfRun(verdicts)]));
const width = Math.max(...Object.keys(run).map((a) => (names[a] || a).length), 5);
const areaWidth = Math.max(...AREAS.map((a) => a.id.length)) + 2;
process.stdout.write(`\n${"agent".padEnd(width)}  score  met  not  n/a${AREAS.map((a) => a.id.padStart(areaWidth)).join("")}\n`);
for (const [agent, verdicts] of Object.entries(run)) {
  const v = Object.values(verdicts);
  const count = (/** @type {string} */ r) => v.filter((x) => x.result === r).length;
  const s = scores[agent];
  const areas = AREAS.map((a) => {
    const got = s?.areas.find((x) => x.id === a.id);
    return col(got && got.max ? `${Math.round((100 * got.got) / got.max)}%` : "–", areaWidth);
  }).join("");
  process.stdout.write(`${(names[agent] || agent).padEnd(width)}  ${col(s ? s.total : "–", 5)}  ${col(count("met"), 3)}  ${col(count("not met"), 3)}  ${col(count("na"), 3)}${areas}\n`);
}
for (const [agent, verdicts] of Object.entries(run)) {
  const unmet = Object.entries(verdicts).filter(([, v]) => v.result === "not met").map(([id]) => id);
  if (unmet.length) process.stdout.write(`\n${names[agent] || agent} does not meet ${unmet.length}: ${unmet.join(" ")}\n`);
}

// Held to the baseline.
/** @type {import("../src/core/parity/ratchet.js").Baseline | null} */
const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : null;
const held = baseline ? ratchet(baseline, run) : null;
if (!held) process.stdout.write(o.record ? "\n" : `\nNo baseline yet (${BASELINE}): --record keeps one from a whole run.\n`);
else {
  for (const n of held.notes) process.stdout.write(`\nnote: ${n}`);
  if (held.regressions.length) process.stdout.write(`\n\nBelow the baseline of ${baseline?.recorded} (${held.regressions.length}):\n${held.regressions.map((r) => `  ${r}`).join("\n")}\n`);
  else process.stdout.write(`\n\nHeld to the baseline of ${baseline?.recorded}: nothing it met is lost.\n`);
  if (held.improvements.length) process.stdout.write(`Past the baseline (${held.improvements.length}), for --record to keep:\n${held.improvements.map((r) => `  ${r}`).join("\n")}\n`);
}
if (harnessExit) process.stdout.write(`\nThe harness did not run through (exit ${harnessExit}): a step faulted, or the run stopped.${log ? ` Its log: ${log}` : ""}\n`);

writeFileSync(o.out, JSON.stringify({ at, parts: report?.parts ?? (o.parts || "all"), agents: report?.agents ?? (o.agents || "all"), harnessExit, scores, verdicts: run, ratchet: held }, null, 2));
process.stdout.write(`\nThe report: ${o.out}\n`);

if (o.record) {
  if (o.partial) fail("a run of some parts or agents alone records no baseline");
  if (harnessExit) fail("a run that did not run through records no baseline");
  // The baseline only rises: one under it is fixed, or the fixture edited by hand with the reason in the commit.
  if (held?.regressions.length) fail("a run below the baseline records none: fix what it lost, or edit the baseline by hand with the reason in the commit");
  // The day as the person's calendar has it (en-CA writes it YYYY-MM-DD).
  writeFileSync(BASELINE, `${JSON.stringify(baselineOf(run, new Date().toLocaleDateString("en-CA")), null, 2)}\n`);
  process.stdout.write(`The baseline is recorded: ${BASELINE}\n`);
}
process.exit(harnessExit || held?.regressions.length ? 1 : 0);

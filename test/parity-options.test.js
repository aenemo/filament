// @ts-check
// `npm run parity` with some agents or parts alone: a name the harness has none of ran nothing of it, judged nothing and
// said "nothing it met is lost" (`--agents antigravity-acp`, the traits' name of the harness's `antigravity`); it is
// refused with the names it takes (core/parity/harness.js `unknownNames`, t-parity-agent-name).
import "./helpers/clean-env.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENTS, PARTS, unknownNames } from "../src/core/parity/harness.js";
import { removeDirs } from "./helpers/wait.js";
import { scratchDir } from "./helpers/scratch.js";
import { NODE } from "./helpers/runtime.js";

const SCRIPT = fileURLToPath(new URL("../scripts/parity.mjs", import.meta.url));
const top = scratchDir("filament-parity-options-");
after(() => removeDirs(top));
const AGENT_IDS = AGENTS.map((a) => a.id).join(", ");

/** parity.mjs run with `args`: its exit code and what it said. @param {string[]} args */
const parity = (args) => {
  const r = spawnSync(NODE, [SCRIPT, ...args], { encoding: "utf8", timeout: 60_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

// (fails before: yes — an unknown name was handed to the harness, which ran nothing of it)
test("a name of no agent or part is refused with the names it takes; an agent's traits' name is told the agent's", () => {
  assert.equal(unknownNames({ agents: "antigravity-acp" }), `agents has no antigravity-acp (the traits of antigravity): it takes ${AGENT_IDS}`);
  assert.equal(unknownNames({ agents: "codex,nobody", parts: "tools,toolz" }, "--agents", "--parts"), `--agents has no nobody: it takes ${AGENT_IDS}; --parts has no toolz: it takes ${PARTS.join(", ")}`);
  assert.equal(unknownNames({ parts: " , " }), `parts names none: it takes ${PARTS.join(", ")}`);
  assert.equal(unknownNames({ agents: "native, grok-build", parts: "start,tools" }), "");
  assert.equal(unknownNames({}), "");
});

// (fails before: yes — `--agents antigravity-acp` ran the harness for 5 s, judged nothing and said nothing was lost)
test("parity.mjs refuses one before the harness runs, and runs the names it takes", () => {
  const out = join(top, "report.json");
  const refused = parity(["--agents", "antigravity-acp", "--out", out]);
  assert.equal(refused.code, 2, refused.out);
  assert.equal(refused.out, `parity: --agents has no antigravity-acp (the traits of antigravity): it takes ${AGENT_IDS}\n`);
  const parts = parity(["--parts", "tool", "--out", out]);
  assert.equal(parts.code, 2, parts.out);
  assert.equal(parts.out, `parity: --parts has no tool: it takes ${PARTS.join(", ")}\n`);
  assert.equal(existsSync(out), false, "no run, no report");
  // Names it takes go on to the run: here one read from results already written, so the harness need not run.
  const results = join(top, "results.json");
  writeFileSync(results, JSON.stringify({ native: {} }));
  const taken = parity(["--agents", "native", "--parts", "tools", "--from", results, "--out", out]);
  assert.equal(taken.code, 0, taken.out);
  assert.ok(existsSync(out), taken.out);
});

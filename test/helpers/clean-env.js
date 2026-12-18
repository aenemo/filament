// @ts-check
// The environment the tests run in (HarnessV4_Tasks C1). The suite is routinely run from a coding agent's terminal —
// Claude Code's own, or an agent's inside Filament — and that agent's variables then reach every test: the markers an
// agent's environment is scrubbed of (`AGENT_ENV_SCRUB`), and the folder the agent was told to keep its login in
// (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`: an account's, which Filament itself sets for an agent it runs). The app a test
// starts runs in the test's own process and hands that environment on to the agents and login terminals it starts,
// so a test that reads what one of them was given met variables it never set: five tests failed on them, from
// inside Claude Code only. They are taken out here, once, as the module loads; a test that is about one of them
// sets it itself. Each agent's folder variable is then set to an empty folder of the tests' own (`TEST_HOMES`). Every test file that starts a coding agent's fake loads this first, by itself or through helpers/app.js
// (test/acp-env.test.js holds them to it): eleven did not, and failed from a chat's own terminal alone.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { AGENT_ENV_SCRUB, dropElectronVars } from "../../src/adapters/agents/agent-process.js";
import { KNOWN_AGENTS } from "../../src/core/catalogues.js";
import { scratchDir } from "./scratch.js";

/** Each agent's own folder variable (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, …). */
export const AGENT_HOMES = [...new Set(KNOWN_AGENTS.map((/** @type {any} */ a) => a.home).filter(Boolean))];
/** What a coding agent's terminal sets that no test inherits: the markers, and each agent's own folder variable. */
export const AGENT_SET = [...AGENT_ENV_SCRUB, ...AGENT_HOMES];
/**
 * What Claude Code is started with for its model calls, which no test inherits either: the one model Filament names to
 * it for a name typed on its card (bridge.js `#customModel` — a chat on such a name runs the suite with it set, and every
 * fake Claude Code a test starts then offers it as its own), and an Anthropic key with where it is sent (key-models.js
 * asks that address with that key: a test names its own endpoint, never the person's).
 */
export const AGENT_GIVEN = ["ANTHROPIC_CUSTOM_MODEL_OPTION", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS"];
/**
 * What Claude Code sets for the programs it starts, by its names' head: its session's id, socket and token, its effort,
 * its switches (CLAUDE_CODE_DISABLE_…) — more with each of its versions, so they go by the head, not by a list.
 */
export const AGENT_OWN = /^CLAUDE_/i;
for (const name of [...AGENT_SET, ...AGENT_GIVEN, ...Object.keys(process.env).filter((k) => AGENT_OWN.test(k))]) delete process.env[name];

// An Electron program's own variables (the runner's, under Electron: ELECTRON_RUN_AS_NODE) go as Filament's start takes
// them out of its own (bin/filament.js), so the app a test starts in its process has none to hand on or withhold; a
// child of Filament's own code a test starts is told them itself (helpers/runtime.js `selfEnv`).
dropElectronVars(process.env);

/**
 * Each agent's own folder, the tests' own and empty (t-claude-home): what Filament and the fakes read of an agent's
 * account where no test names one — Claude Code's settings (whose `disableAllHooks` or `allowedHttpHookUrls` would keep
 * Filament's hooks from every hook-path test), its CLAUDE.md, its skills and plugins, Codex's config.toml, AGENTS.md and
 * skills — is never the developer's own ~/.claude or ~/.codex. The home folder stays the developer's: Filament's data
 * folder and its guards go by where the system keeps it. A test about a folder sets its own; one about the variable
 * missing takes it out itself. The folders go with the test's process (its scratch folder, helpers/scratch.js).
 */
export const TEST_HOMES = scratchDir("filament-test-homes-");
for (const name of AGENT_HOMES) {
  const dir = join(TEST_HOMES, name.toLowerCase());
  mkdirSync(dir);
  process.env[name] = dir;
}

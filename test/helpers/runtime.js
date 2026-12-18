// @ts-check
// The runtimes a test hands Filament's code in place of the process's own (src/core/runtime.js): Node, as a server or
// a checkout runs Filament — the PATH's node under the desktop app's Electron, whose executable is the app itself —
// and the app, whose executable no test starts. And the programs a test starts itself: a stand-in on `NODE`, Filament's
// own code on `SELF` with `selfEnv`'s variables. A ratchet keeps tests from reading `process.execPath` anywhere else.
import { copyFileSync, existsSync, linkSync, symlinkSync } from "node:fs";
import { join, parse } from "node:path";
import { scriptNode } from "../../src/adapters/agents/agent-process.js";

const node = scriptNode();
if (!node) throw new Error("these tests run Filament on Node: under Electron that is the PATH's node, and the PATH holds none");

/** @type {Readonly<import("../../src/core/runtime.js").Runtime>} */
export const ON_NODE = Object.freeze({ electron: false, execPath: node });

/** @type {Readonly<import("../../src/core/runtime.js").Runtime>} */
export const IN_THE_APP = Object.freeze({ electron: true, execPath: join(parse(process.cwd()).root, "Filament", "Filament.exe") });

/**
 * The Node a stand-in program runs on — a fake agent, an MCP server, a fake npm, a `-e` line that loads nothing of
 * Filament's: this process's own on Node, the PATH's under Electron, whose executable starts the app wherever a
 * program drops `ELECTRON_RUN_AS_NODE` (as Filament does for every program it runs).
 */
export const NODE = node;

/**
 * NODE in `dir`, as `node` (node.exe on Windows): a stand-in's folder on a test's PATH holds the Node its programs run
 * on, as npm's folder holds its own — Filament in the app runs a shim's script on the PATH's node (agent-process.js
 * `scriptNode`), and the computer's own folder of it would bring its npm. Linked, else copied. → its path.
 * @param {string} dir
 */
export function nodeIn(dir) {
  const file = join(dir, process.platform === "win32" ? "node.exe" : "node");
  if (existsSync(file)) return file;
  if (process.platform !== "win32") symlinkSync(NODE, file);
  else
    try {
      linkSync(NODE, file);
    } catch {
      copyFileSync(NODE, file);
    }
  return file;
}

/**
 * The fixtures a test starts as programs on NODE: what they read of the Node they run on is their own (the ratchet in
 * test/ratchets.test.js leaves them).
 */
export const NODE_PROGRAMS = Object.freeze(["test/fixtures/fake-acp-agent.mjs", "test/fixtures/fake-npm.mjs", "test/fixtures/fake-uv.mjs", "test/fixtures/mcp-server.mjs", "test/fixtures/stall/closing.mjs"]);

/**
 * The program Filament's own code runs on in this run: what a test starts its entry or a script that loads src/ on
 * (with `selfEnv`'s variables), and what the product names as its own program where a test cannot hand it a runtime.
 */
export const SELF = process.execPath;

/**
 * `env` for a child on `SELF`: under Electron with `ELECTRON_RUN_AS_NODE`, so that it runs as Node, as the shipped
 * command line does (build/cli), whatever env the test built.
 * @param {NodeJS.ProcessEnv} [env]
 */
export const selfEnv = (env = process.env) => (process.versions.electron ? { ...env, ELECTRON_RUN_AS_NODE: "1" } : env);

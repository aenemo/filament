// @ts-check
// The runtimes a test hands Filament's code in place of the process's own (src/core/runtime.js): Node, as a server or
// a checkout runs Filament — the PATH's node under the desktop app's Electron, whose executable is the app itself —
// and the app, whose executable no test starts. And the programs a test starts itself: a stand-in on `NODE`, Filament's
// own code on `SELF` with `selfEnv`'s variables. A ratchet keeps tests from reading `process.execPath` anywhere else.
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

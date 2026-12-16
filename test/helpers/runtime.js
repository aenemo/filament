// @ts-check
// The runtimes a test hands Filament's code in place of the process's own (src/core/runtime.js): Node, as a server or
// a checkout runs Filament — the PATH's node under the desktop app's Electron, whose executable is the app itself —
// and the app, whose executable no test starts.
import { join, parse } from "node:path";
import { scriptNode } from "../../src/adapters/agents/agent-process.js";

const node = scriptNode();
if (!node) throw new Error("these tests run Filament on Node: under Electron that is the PATH's node, and the PATH holds none");

/** @type {Readonly<import("../../src/core/runtime.js").Runtime>} */
export const ON_NODE = Object.freeze({ electron: false, execPath: node });

/** @type {Readonly<import("../../src/core/runtime.js").Runtime>} */
export const IN_THE_APP = Object.freeze({ electron: true, execPath: join(parse(process.cwd()).root, "Filament", "Filament.exe") });

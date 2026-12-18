// @ts-check
// npm's stand-in (test/fixtures/fake-npm.mjs) on a test's PATH, and nothing of the computer's own in reach: the PATH is
// its folder alone, which holds the Node it runs on as npm's does (runtime.js `nodeIn`), and npm's own folder (Windows'
// APPDATA\npm) and the home folder (~/.local/bin) are the test's, so no agent's program installed for the whole
// computer is found. Undone by the function it answers.
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NODE, nodeIn } from "./runtime.js";

const FAKE_NPM = fileURLToPath(new URL("../fixtures/fake-npm.mjs", import.meta.url));
/** The variables it sets, and those a test of npm's failures sets. */
const SET = ["PATH", "APPDATA", "HOME", "FAKE_NPM_FAIL", "FAKE_NPM_WAIT"];

/**
 * npm's stand-in on the PATH, in `<root>/bin`, as npm's shim on Windows (which Filament reads to run its script), a
 * script elsewhere. → the environment put back.
 * @param {string} root @returns {() => void}
 */
export function npmOnPath(root) {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "npm.mjs"), `import ${JSON.stringify(pathToFileURL(FAKE_NPM).href)};\n`);
  if (process.platform === "win32") writeFileSync(join(bin, "npm.cmd"), `@ECHO off\r\nnode "%dp0%\\npm.mjs" %*\r\n`);
  else {
    writeFileSync(join(bin, "npm"), `#!/bin/sh\nexec "${NODE}" "${join(bin, "npm.mjs")}" "$@"\n`);
    chmodSync(join(bin, "npm"), 0o755);
  }
  /** @type {Record<string, string | undefined>} */
  const was = Object.fromEntries(SET.map((k) => [k, process.env[k]]));
  nodeIn(bin);
  process.env.PATH = bin;
  process.env.APPDATA = join(root, "appdata");
  process.env.HOME = join(root, "home");
  return () => {
    for (const [k, v] of Object.entries(was)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  };
}

// @ts-check
// A process of the test's own that holds a file or a folder, as a process just ended can a moment past its end on
// Windows: the file open as SQLite opens a database (no other process may delete it while it is open), the folder as
// its working directory. It ends when the test says, `ms` after: a removal that starts while it holds and is never tried
// again fails, and one that is tried again until it lets go succeeds.
import { spawn } from "node:child_process";
import { NODE } from "./runtime.js";

/** The holder's own code: it opens what it is given, says so, and ends `ms` after it is told. */
const HOLDER = [
  'const { DatabaseSync } = require("node:sqlite");',
  "const [file, folder] = process.argv.slice(1);",
  "if (file) globalThis.held = new DatabaseSync(file);",
  "if (folder) process.chdir(folder);",
  "process.on('message', (ms) => setTimeout(() => process.exit(0), Number(ms)));",
  "process.send('held');",
].join("\n");

/**
 * Started, and resolved once it holds what it is given; `endIn(ms)` tells it to end `ms` from now, `ended` settles when it
 * has, and `stop()` ends it at once where it still runs (for a test's `finally`).
 * @param {{ file?: string, folder?: string }} o
 */
export async function holdFiles({ file = "", folder = "" }) {
  const child = spawn(NODE, ["--no-warnings", "-e", HOLDER, file, folder], { stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true });
  let said = "";
  child.stderr?.on("data", (d) => (said += d));
  /** @type {Promise<void>} */
  const ended = new Promise((resolve) => child.once("exit", () => resolve()));
  await new Promise((resolve, reject) => {
    child.once("message", resolve);
    child.once("exit", (code) => reject(new Error(`the holder ended (${code}) before it held ${file || folder}: ${said.trim()}`)));
  });
  return {
    /** @param {number} ms */
    endIn: (ms) => void child.send(ms),
    ended,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await ended;
    },
  };
}

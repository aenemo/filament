// @ts-check
// Throwaway folders of a test or a parity run (t-parity-leak). Each process keeps its own under one folder of the
// system's temp, `<tmp>/filament-scratch/<pid>-<random>`: removed as the process exits, and — where it never ran its
// exit (a test file killed on its timeout, a run stopped with Ctrl-C, the machine turned off) — by the next process
// that makes one, which removes every folder there whose process is gone. A folder is never judged by its age: a
// process that lives (or one whose id the system gave again) keeps its own. 36 parity stages had piled up in %TEMP% by
// 11-27, each up to 30 MB, every one from a run that never reached its stop.
// The folders a parity probe's coding agent works in are kept the same way under another base (`WORK_SCRATCH`): a run's
// own folder where one is named, else outside the person's home.
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, parse, relative, sep } from "node:path";
import { removeTreeSync } from "../../src/files/remove-tree.js";

/** Where every process's own folder is. */
export const SCRATCH = join(tmpdir(), "filament-scratch");

/** Whether `dir` is `folder` or lies inside it. @param {string} dir @param {string} folder */
export const insideOf = (dir, folder) => {
  const r = relative(folder, dir);
  return r === "" || (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r));
};

/**
 * Where the folders a coding agent works in are kept, for a parity probe. In `run`, a run's own folder where one is
 * named (FILAMENT_TEST_TMP: scripts/test.mjs names its run's to each test file, and removes it as the run ends), so no
 * run leaves them elsewhere. Else outside the person's home: an agent's own program reads instruction files in the
 * folders above its own — Claude Code its CLAUDE.md, .claude/CLAUDE.md and .claude/rules, Cursor's CLI its AGENTS.md,
 * CLAUDE.md and .cursor/rules, each up to the drive's root, past a repository's (read on 2.1.300 and 2026.09.10) — and
 * on Windows the system's temp lies in the home, so a probe there read the person's own (parity-probe.mjs says what
 * stands above a run's). The system's temp where it lies outside `home`; else the machine's ProgramData on Windows,
 * /tmp elsewhere. @param {string} [home] @param {string} [temp] @param {string} [run]
 */
export function workScratchOf(home = homedir(), temp = tmpdir(), run = process.env.FILAMENT_TEST_TMP) {
  if (run) return join(run, "filament-scratch");
  if (!insideOf(temp, home)) return join(temp, "filament-scratch");
  return join(process.platform === "win32" ? process.env.ProgramData || join(parse(temp).root, "ProgramData") : "/tmp", "filament-scratch");
}

/** Where every process's own folder of the folders its coding agents work in is (`workScratchOf`). */
export const WORK_SCRATCH = workScratchOf();

/** Whether a process with this id runs: one the system refuses to signal runs too. @param {number} pid */
export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (/** @type {any} */ e) {
    return e?.code === "EPERM";
  }
}

/**
 * The folders under `base` of processes that are gone, each tried once: removed, or still held (a program it started
 * may still run). This process's own is never one of them. → the folders removed, and those still held.
 * @param {string} base
 */
function sweepOnce(base) {
  /** @type {string[]} */
  const gone = [];
  /** @type {string[]} */
  const held = [];
  /** @type {string[]} */
  let names = [];
  try {
    names = readdirSync(base);
  } catch {
    return { gone, held };
  }
  for (const name of names) {
    const pid = Number(/^(\d+)-/.exec(name)?.[1]);
    if (!pid || pid === process.pid || alive(pid)) continue;
    try {
      removeTreeSync(join(base, name));
      gone.push(join(base, name));
    } catch {
      held.push(join(base, name));
    }
  }
  return { gone, held };
}

/**
 * The folders under `base` of processes that are gone, removed, at an end that waits for them: on Windows a program a
 * gone process started holds its working folder for a moment after its stop, so one still held is tried again until
 * it goes or `waitMs` has passed (`removeTreeSync` takes one pass); one held past that stays for the
 * next sweep. This process's own is never one of them. → the folders removed.
 * @param {{ waitMs?: number, base?: string }} [o]  how long a held one is tried again, 2 s where none is named; `base`,
 *   SCRATCH where none is named
 * @returns {Promise<string[]>}
 */
export async function sweepScratch({ waitMs = 2_000, base = SCRATCH } = {}) {
  const deadline = Date.now() + waitMs;
  let { gone, held } = sweepOnce(base);
  while (held.length && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 50));
    const again = sweepOnce(base);
    gone = [...gone, ...again.gone];
    held = again.held;
  }
  return gone;
}

/** This process's folder under each base, once made. @type {Map<string, string>} */
const own = new Map();

/**
 * This process's own folder under `base` (SCRATCH where none is named): made, and the gone processes' there swept, at
 * its first use; removed as the process exits. @param {string} [base]
 */
export function scratchRoot(base = SCRATCH) {
  const made = own.get(base);
  if (made) return made;
  mkdirSync(base, { recursive: true });
  sweepOnce(base);
  const root = mkdtempSync(join(base, `${process.pid}-`));
  own.set(base, root);
  process.on("exit", () => {
    try {
      removeTreeSync(root);
    } catch {}
  });
  return root;
}

/**
 * A throwaway folder of this process's under `base` (SCRATCH where none is named), its name after `prefix` (as
 * `mkdtempSync` makes one). @param {string} prefix @param {string} [base]
 */
export const scratchDir = (prefix, base = SCRATCH) => mkdtempSync(join(scratchRoot(base), prefix));

// @ts-check
// HarnessV3-ACP AC3-6: Antigravity's plan quota, which agy says nothing of over ACP, as agy's own `agy usage --json`
// reports it (adapters/agents/agy-usage.js): its groups as windows of model groups (core/agent-limits.js
// `agyQuotaWindows`), a bucket never touched without a reset, one switched off none; the report run by a stand-in — a
// copy of Node that plays agy (a script it runs first, NODE_OPTIONS), or a script of agy's name —: its answer, nobody
// signed in, an agy that has no such command, one that gives no answer or shrugs off its end; run from a name of its
// own — a copy of a program Filament installed in its version's folder, or of the person's own program in a folder of
// Filament's —, made again once agy's updater replaced it, but where Google's release feed says it put Google's own
// release there; what agy started left running, and a folder it holds no read's failure; a program that can't start
// from a name of its own run where it is; a group spent by either of its windows (`modelGroups`: the store, a
// failure's cause and its hold, the route, the command line, a turn's record); and the whole path through the app
// against the fake agy — Check now, the account's plan's tier, an added account, an agy before 1.5.22, nobody signed in
// and a report that names no window each taking the windows kept before with them, a profile kept before its report, a
// program Filament installed, the windows after a turn, and a failed turn's hold.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { accountRecord, agyEveryModel, agyIdentity, agyQuotaWindows, bounds, modelGroups, planStop } from "../src/core/agent-limits.js";
import { wallWords } from "../src/core/provider-cause.js";
import { HealthBoard } from "../src/services/health.js";
import { confirmedOf } from "../src/core/catalogues.js";
import { USAGE_ARGS, createAgyUsage } from "../src/adapters/agents/agy-usage.js";
import { scriptNode } from "../src/adapters/agents/agent-process.js";
import { createInstalls } from "../src/adapters/agents/installs.js";
import { readProfile } from "../src/adapters/agents/acp/profile.js";
import { createAgentAccounts } from "../src/services/agent-accounts.js";
import { agentCause } from "../src/adapters/agents/acp/failures.js";
import { planLimit } from "../src/core/turn-facts.js";
import { limitOf } from "../src/cli/flows.js";
import { checkWords, notYetWords } from "../src/ui/lib/accounts.js";
import { startApp, copyFakeAcp } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";

const FAKE_ACP = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-acp-agent.mjs");
const WEEK_MINS = 7 * 24 * 60;
const DAY = 86_400_000;
const WIN = process.platform === "win32";
const node = scriptNode();
assert.ok(node);
/** agy's name as a program of its own, and as a script. */
const NAME = WIN ? "agy.exe" : "agy";
const SCRIPT_NAME = WIN ? "agy.cmd" : "agy";

/** agy 1.5.22's report, as it printed it signed in (12-03, abridged): Gemini's group used, Claude and GPT's never touched. */
const REPORT = {
  conversation_id: "",
  status: "SUCCESS",
  response: "Gemini Models\tWeekly Limit Remaining\t39%\t2026-12-08T21:31:27Z\n",
  duration_seconds: 0,
  num_turns: 0,
  usage: { input_tokens: 0 },
  command: {
    name: "usage",
    data: {
      description: "Within each group, models share a weekly limit and a 5-hour limit.",
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen",
          buckets: [
            { id: "gemini-weekly", name: "Weekly Limit Remaining", description: "You have used some of your weekly limit, it will fully refresh in 6 days.", window: "weekly", remaining_fraction: 0.38620972633361816, reset_time: "2026-12-08T21:31:27Z" },
            { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 1, reset_time: "2026-12-03T02:29:56Z" },
          ],
        },
        {
          name: "Claude and GPT models",
          description: "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
          buckets: [
            { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
            { id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
          ],
        },
      ],
    },
  },
};
/** @type {import("../src/core/agent-limits.js").PlanWindow} */
const GEMINI = { id: "gemini-weekly", kind: "weekly", label: "Weekly · Gemini", usedPercent: 61.4, resetsAt: Date.parse("2026-12-08T21:31:27Z"), windowMins: WEEK_MINS, status: null, models: ["gemini-*"] };
/** @type {import("../src/core/agent-limits.js").PlanWindow} */
const GEMINI_5H = { id: "gemini-5h", kind: "session", label: "5-hour · Gemini", usedPercent: 0, resetsAt: Date.parse("2026-12-03T02:29:56Z"), windowMins: 300, status: null, models: ["gemini-*"] };
/** @type {import("../src/core/agent-limits.js").PlanWindow} */
const CLAUDE_GPT = { id: "3p-weekly", kind: "weekly", label: "Weekly · Claude and GPT", usedPercent: 0, resetsAt: null, windowMins: WEEK_MINS, status: null, models: ["claude-*", "gpt-*"] };
/** @type {import("../src/core/agent-limits.js").PlanWindow} */
const CLAUDE_GPT_5H = { id: "3p-5h", kind: "session", label: "5-hour · Claude and GPT", usedPercent: 0, resetsAt: null, windowMins: 300, status: null, models: ["claude-*", "gpt-*"] };
const READ = [GEMINI, GEMINI_5H, CLAUDE_GPT, CLAUDE_GPT_5H];
/** The report with every bucket spent, each resetting a day on. */
const SPENT = JSON.parse(JSON.stringify(REPORT).replace(/"remaining_fraction":[\d.]+/g, '"remaining_fraction":0').replace(/"reset_time":"[^"]+"/g, '"reset_time":"2026-12-09T00:00:00Z"'));
const SIGNED_OUT = "Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.";
const ADDED = "Antigravity reports its plan's quota only for this computer's main Google sign-in, so an account added beside it shows none.";
const NONE = "Antigravity's own report found no Google sign-in to read its plan's quota for.";
const EMPTY = "Antigravity named no quota for its plan just now. It's asked again at a turn's end.";

/** Whether two names are of one file. @param {string} f @param {string} g */
const sameFile = (f, g) => {
  const [a, b] = [statSync(f, { bigint: true }), statSync(g, { bigint: true })];
  return a.dev === b.dev && a.ino === b.ino;
};

describe("Antigravity's plan as agy reports it (core/agent-limits.js)", () => {
  // (fails before: yes — the windows were read from Google's own answers, `bucketId` and `remainingFraction`: agy's
  // report gave none)
  test("its groups' buckets as windows: each bounds the models its group names, by the bucket's id, length and share", () => {
    assert.deepEqual(agyQuotaWindows(REPORT.command.data), READ);
  });

  // (fails before: yes — a reset of the epoch's start read as one in 1970: the window read as reset long ago)
  test("a bucket never touched, its reset the epoch's start, has no reset known", () => {
    const [w] = agyQuotaWindows({ groups: [{ name: "Claude and GPT models", buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" }] }] });
    assert.equal(w.resetsAt, null);
    assert.equal(agyQuotaWindows({ groups: [{ name: "Gemini Models", buckets: [{ id: "g", window: "weekly", remaining_fraction: 1, reset_time: "not a time" }] }] })[0].resetsAt, null);
  });

  test("a spent bucket is refused; one without an id or a share is none; a group that names no family bounds every model; nothing from nothing", () => {
    const data = { groups: [{ name: "Models", buckets: [{ id: "all-5h", window: "5h", remaining_fraction: 0, reset_time: "2026-12-03T05:00:00Z" }, { window: "weekly", remaining_fraction: 1 }, { id: "nothing", window: "weekly" }, { id: "odd", window: "daily", remaining_fraction: 0.5 }] }] };
    assert.deepEqual(agyQuotaWindows(data), [
      { id: "all-5h", kind: "session", label: "5-hour · Models", usedPercent: 100, resetsAt: Date.parse("2026-12-03T05:00:00Z"), windowMins: 300, status: "rejected" },
      { id: "odd", kind: "other", label: "Quota · Models", usedPercent: 50, resetsAt: null, windowMins: null, status: null },
    ]);
    assert.deepEqual(agyQuotaWindows(null), []);
    assert.deepEqual(agyQuotaWindows({ groups: "x" }), []);
  });

  // (fails before: yes — a bucket agy says is switched off read as a window like any)
  test("a bucket agy says is switched off is none", () => {
    const data = { groups: [{ name: "Gemini Models", description: "Models within this group: Gemini 4 Neon", buckets: [{ id: "gemini-weekly", window: "weekly", remaining_fraction: 0, reset_time: "2026-12-08T21:31:27Z", disabled: true }, { id: "gemini-5h", window: "5h", remaining_fraction: 1, reset_time: "2026-12-03T02:29:56Z", disabled: false }] }] };
    assert.deepEqual(agyQuotaWindows(data).map((w) => w.id), ["gemini-5h"]);
  });

  test("a window bounds its models alone, by id or the start of it, whatever agent prefix the route gives; one that names none bounds every model", () => {
    assert.equal(bounds(CLAUDE_GPT, "claude-sonnet-4-6"), true);
    assert.equal(bounds(CLAUDE_GPT, "antigravity/GPT-OSS-120B-medium"), true);
    assert.equal(bounds(CLAUDE_GPT, "gemini-3.8-flash-high"), false);
    assert.equal(bounds({ models: ["gemini-3.8-flash-high"] }, "gemini-3.8-flash-high"), true);
    assert.equal(bounds({ models: ["gemini-3.8-flash-high"] }, "gemini-3.8-flash-low"), false);
    assert.equal(bounds(/** @type {any} */ ({ id: "five_hour" }), "anything"), true);
    assert.equal(bounds(CLAUDE_GPT, null), true, "a turn whose model isn't known: every window may be its");
  });

  // (fails before: no — the identity was built from agy's tier alone already, and the sign-in's email was never in it;
  // it guards that it stays so)
  test("who it is: a Google account on the tier agy named, and nothing its report doesn't say", () => {
    assert.deepEqual(agyIdentity({ tier: " Antigravity Starter Quota " }), { kind: "account", label: "Google account", plan: "Antigravity Starter Quota", email: null, organization: null, detail: null, billing: "plan" });
    assert.deepEqual(agyIdentity({ tier: "" }), { kind: "account", label: "Google account", plan: null, email: null, organization: null, detail: null, billing: "plan" });
  });
});

describe("agy's own report, run (adapters/agents/agy-usage.js)", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-agy-usage-"));
  /** Filament's installs, as installs.js lays them out: `<id>/<version>/program/<its name>`. */
  const installedDir = join(root, "installed");
  const installs = createInstalls({ dir: installedDir });
  const agent = join(installedDir, "antigravity-acp");
  /** A program Filament downloaded, a copy of Node that plays agy, and the name of its own a report runs it by. */
  const PROGRAM = join(agent, "1.5.22", "program", NAME);
  const LINK = join(agent, "1.5.22", "usage", NAME);
  /** One Filament installed as a script, which runs through its interpreter wherever its name is. */
  const SCRIPTED = join(agent, "1.5.23", "program", SCRIPT_NAME);
  /** The person's own agy: a program of its own (another copy of Node), and one that is a script. */
  const MINE = join(root, "mine", NAME);
  const MINE_SCRIPT = join(root, "scripts", SCRIPT_NAME);
  /** Where Filament keeps the names the person's own programs run by (`<data dir>/agents/usage`). */
  const dir = join(root, "usage");
  const standIn = join(root, "stand-in.cjs");
  const reportFile = join(root, "report.json");
  const runsFile = join(root, "runs.jsonl");
  /** A copy of Node runs the stand-in first as agy (`agy usage --json`): it says what it is to say and ends there. */
  const EXE = { NODE_OPTIONS: `--require "${standIn.replace(/\\/g, "/")}"` };
  /** A release feed's hash no program here has. */
  const NOT_IT = "0".repeat(128);
  /** The SHA-512 of the person's own program, which plays Google's newer release. */
  let MINE_SHA = "";
  /**
   * The stand-in for agy. It notes what it was run as — its arguments, the file it runs from (the copy of Node's own, or
   * the script's own path its script names, `STAND_IN_SELF`), that file's number, its folder, what it started —, plays
   * agy's updater where asked (the program it runs from moved aside, `STAND_IN_UPDATE` put in its place), and says what
   * `STAND_IN_SAYS` names: the report (after a notice, too), nobody signed in (after the updater's noise, too), another
   * failure to sign in, no such command, no JSON, nothing at all, or nothing while it shrugs off its end. What it starts
   * holds its pipes: one that ends with it (`STAND_IN_CHILD`; Node ends a child of its own with it on Windows), or one
   * that outlives it, as agy's updater does (`STAND_IN_UPDATER`). One that loads a file beside it (`STAND_IN_BESIDE`)
   * that isn't there ends as the system's loader ends it, before it notes anything.
   */
  const STAND_IN = `const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { basename, dirname, join } = require("node:path");
const env = process.env;
const self = env.STAND_IN_SELF || process.execPath;
if (env.STAND_IN_BESIDE && !fs.existsSync(join(dirname(self), env.STAND_IN_BESIDE))) {
  if (process.platform !== "win32") fs.writeSync(2, "agy: error while loading shared libraries: " + env.STAND_IN_BESIDE + ": cannot open shared object file\\n");
  process.exit(process.platform === "win32" ? -1073741515 : 127);
}
const args = env.STAND_IN_SELF ? process.argv.slice(2) : [basename(process.argv[1] || ""), ...process.argv.slice(2)];
const grandchild = env.STAND_IN_CHILD || env.STAND_IN_UPDATER ? spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { env: { PATH: env.PATH || "", SystemRoot: env.SystemRoot || "" }, stdio: "inherit", detached: !!env.STAND_IN_UPDATER && process.platform === "win32" }).pid : null;
fs.appendFileSync(${JSON.stringify(runsFile)}, JSON.stringify({ args, self, ino: String(fs.statSync(self, { bigint: true }).ino), cwd: process.cwd(), off: env.AGY_CLI_DISABLE_AUTO_UPDATE ?? null, pid: process.pid, grandchild }) + "\\n");
if (env.STAND_IN_UPDATE) {
  fs.renameSync(self, join(dirname(self), "." + basename(self) + ".old." + process.pid + ".tmp"));
  fs.linkSync(env.STAND_IN_UPDATE, self);
}
const says = env.STAND_IN_SAYS || "report";
const out = (s) => fs.writeSync(1, s);
const errs = (s) => fs.writeSync(2, s);
const report = () => fs.readFileSync(${JSON.stringify(reportFile)}, "utf8");
if (says === "report") out(report());
else if (says === "notice") out("A newer agy is out: 1.5.24. It is installed as you work.\\n" + report());
else if (says === "signed-out") errs(${JSON.stringify(`${SIGNED_OUT}\n`)});
else if (says === "noisy") errs(${JSON.stringify(`${SIGNED_OUT}\n`)} + "updater: looking for a newer agy...\\n".repeat(400));
else if (says === "network") errs("Error: failed to sign in: network unreachable\\n");
else if (says === "unknown") errs('Error: unknown command "usage" for "agy"\\nRun \\'agy --help\\' for usage.\\n');
else if (says === "garbled") out("Gemini Models 39%");
else {
  if (says === "stubborn") process.on("SIGTERM", () => {});
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}
process.exit(says === "report" || says === "notice" || says === "garbled" ? 0 : 1);
`;
  /** A script of agy's name that runs the stand-in with this Node, naming its own path. */
  const SCRIPT = WIN ? `@set "STAND_IN_SELF=%~f0"\r\n@"${node}" "${standIn}" %*\r\n` : `#!/bin/sh\nSTAND_IN_SELF="$0" exec "${node}" "${standIn}" "$@"\n`;
  /** What the stand-in was run as, a line a run. @returns {any[]} */
  const runs = () => (existsSync(runsFile) ? readFileSync(runsFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  /** @param {string} f */
  const inoOf = (f) => String(statSync(f, { bigint: true }).ino);
  /** A file as compared: where it is, its size and last write. @param {string} f */
  const stateOf = (f) => {
    const s = statSync(f, { bigint: true });
    return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}`;
  };
  /** @param {string} f */
  const real = (f) => realpathSync(f);
  /** @param {number | null} pid */
  const alive = (pid) => {
    if (!pid) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return /** @type {any} */ (e).code === "EPERM";
    }
  };
  /** The reader as the server makes it: Filament's installs found by their path. @param {Partial<Parameters<typeof createAgyUsage>[0]>} [o] */
  const readerOf = (o = {}) => createAgyUsage({ dir, downloaded: (c) => installs.downloaded(c), ...o });
  /**
   * Google's release feed as agy-feed.js keeps it, its release for this computer the program itself (agy.exe), of
   * `sha512`; `stale`, read again to name `then`. @param {string} sha512 @param {{ stale?: boolean, then?: string }} [o]
   */
  const feedOf = (sha512, { stale = false, then = sha512 } = {}) => {
    let release = { version: "1.5.24", url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.24/windows-x64/agy.exe", sha512 };
    let old = stale;
    const feed = {
      refreshed: 0,
      view: () => ({ release }),
      stale: () => old,
      refresh: async () => {
        feed.refreshed++;
        release = { ...release, sha512: then };
        old = false;
      },
    };
    return feed;
  };
  /**
   * The program's name of its own as agy's updater leaves it: `file` in its place. Its folder goes first, once the
   * reports that ran from it have let go of it. @param {string} file
   */
  const updaterPut = async (file) => {
    await removeDirs(dirname(LINK));
    mkdirSync(dirname(LINK), { recursive: true });
    linkSync(file, LINK);
  };
  /** What a run's folder holds once the program in it is the vetted one's copy: its name, and its record of it. */
  const MADE_ONLY = [NAME, "made.json"].sort();

  before(() => {
    for (const f of [PROGRAM, MINE]) {
      mkdirSync(dirname(f), { recursive: true });
      copyFileSync(node, f);
    }
    for (const f of [SCRIPTED, MINE_SCRIPT]) {
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, SCRIPT);
    }
    if (!WIN) for (const f of [PROGRAM, MINE, SCRIPTED, MINE_SCRIPT]) chmodSync(f, 0o755);
    writeFileSync(standIn, STAND_IN);
    writeFileSync(reportFile, JSON.stringify(REPORT));
    MINE_SHA = createHash("sha512").update(readFileSync(MINE)).digest("hex");
  });
  after(() => removeDirs(root));

  // (fails before: yes — it ran in Filament's own working folder; that it runs from its link, not from the vetted
  // program, held before too)
  test("the report's windows, run as `usage --json` with the account's variables from a name of its own, in its folder: that name is what runs", async () => {
    const read = await readerOf().read({ upstream: "agy", command: PROGRAM, env: { ...EXE, AGY_CLI_DISABLE_AUTO_UPDATE: "1" } });
    assert.deepEqual(read, { signedIn: true, windows: READ });
    assert.deepEqual(USAGE_ARGS, ["usage", "--json"]);
    const ran = runs().at(-1);
    assert.deepEqual([ran.args, ran.off, real(ran.self), real(ran.cwd), ran.ino], [["usage", "--json"], "1", real(LINK), real(dirname(LINK)), inoOf(LINK)]);
    assert.notEqual(inoOf(LINK), inoOf(PROGRAM), "a copy of the vetted program, which shares no file with it");
  });

  // (fails before: yes — any "sign in" in its errors' last 4 KB read as nobody signed in: a failure to sign in to the
  // network did, and agy's own words, pushed out by its updater's, did not)
  test("nobody signed in: agy's exit 1 in its own words, found among its updater's noise; a sign-in that failed otherwise is a failure", async () => {
    const reader = readerOf();
    assert.deepEqual(await reader.read({ upstream: "agy", command: PROGRAM, env: { ...EXE, STAND_IN_SAYS: "signed-out" } }), { signedIn: false });
    assert.deepEqual(await reader.read({ upstream: "agy", command: PROGRAM, env: { ...EXE, STAND_IN_SAYS: "noisy" } }), { signedIn: false });
    await assert.rejects(reader.read({ upstream: "agy", command: PROGRAM, env: { ...EXE, STAND_IN_SAYS: "network" } }), /^Error: agy usage failed \(exit code 1\): Error: failed to sign in: network unreachable$/);
  });

  // (fails before: yes — for the notice: the answer was read as JSON whole, and a line before it made it none)
  test("an agy with no such command, or an answer that isn't the report, fails in a short reason; a notice printed before the report is read past", async () => {
    const reader = readerOf();
    await assert.rejects(reader.read({ upstream: "agy", command: PROGRAM, env: { ...EXE, STAND_IN_SAYS: "unknown" } }), /^Error: agy usage failed \(exit code 1\): Error: unknown command "usage" for "agy"$/);
    await assert.rejects(reader.read({ upstream: "agy", command: PROGRAM, env: { ...EXE, STAND_IN_SAYS: "garbled" } }), /^Error: agy usage's answer wasn't JSON$/);
    await assert.rejects(reader.read({ upstream: "nowhere", command: join(root, "nowhere", NAME) }), /^Error: agy couldn't start \(ENOENT\)$/);
    assert.deepEqual(await reader.read({ upstream: "agy", command: PROGRAM, env: { ...EXE, STAND_IN_SAYS: "notice" } }), { signedIn: true, windows: READ });
  });

  // (fails before: yes elsewhere than on Windows — its end reached agy alone, and one that shrugged it off left the read
  // waiting for ever, each later Check now joining it; no on Windows, where its tree's end can't be shrugged off and
  // took what it started with it then too)
  test("one that gives no answer is ended with its time, what it started with it, and the read is over within its bound though it shrugs off its end; one stopped ends with its stop", async () => {
    const reader = readerOf();
    const was = runs().length;
    const began = Date.now();
    const late = reader.read({ upstream: "slow", command: MINE, env: { ...EXE, STAND_IN_SAYS: "stubborn", STAND_IN_CHILD: "1" }, waitMs: 3000 });
    await assert.rejects(late, /^Error: agy usage gave no answer in 3 s$/);
    assert.ok(Date.now() - began < 3000 + 5000 + 1000 + 4000, `over in ${Date.now() - began} ms`);
    assert.equal(runs().length, was + 1, "it ran");
    const ran = runs().at(-1);
    await until(() => (!alive(ran.pid) && !alive(ran.grandchild)) || null, "agy and what it started gone");
    const stop = new AbortController();
    const stopped = reader.read({ upstream: "slow", command: MINE, env: { ...EXE, STAND_IN_SAYS: "hang" }, signal: stop.signal });
    await until(() => runs().length > was + 1 || null, "the stand-in running");
    stop.abort();
    await assert.rejects(stopped, (e) => /** @type {any} */ (e).name === "AbortError");
    await until(() => !alive(runs().at(-1).pid) || null, "agy gone");
  });

  // (fails before: yes — no feed was read, so none gone stale was read again; that the name is made again once the
  // updater replaced it, the vetted program never touched, held before too)
  test("a program Filament installed: made again once agy's updater replaced it with what isn't Google's release, a stale feed read again once first; the vetted program is never touched", async () => {
    const vetted = stateOf(PROGRAM);
    await readerOf({ feed: feedOf(NOT_IT) }).read({ upstream: "agy", command: PROGRAM, env: { ...EXE, STAND_IN_UPDATE: MINE } });
    assert.equal(inoOf(LINK), inoOf(MINE), "the updater put its program in the name's place");
    assert.ok(readdirSync(dirname(LINK)).some((n) => /^\..*\.old\..*\.tmp$/.test(n)), "and moved the name aside");
    const feed = feedOf(NOT_IT, { stale: true });
    await readerOf({ feed }).read({ upstream: "agy", command: PROGRAM, env: EXE });
    assert.equal(feed.refreshed, 1, "the stale feed read again, once");
    const ran = runs().at(-1);
    assert.deepEqual([real(ran.self), ran.ino], [real(LINK), inoOf(LINK)]);
    assert.notEqual(ran.ino, inoOf(MINE), "the vetted program ran, never the updater's");
    assert.deepEqual(readdirSync(dirname(LINK)).sort(), MADE_ONLY, "what the updater left is gone");
    assert.equal(stateOf(PROGRAM), vetted, "the vetted program as it was");
  });

  // (fails before: yes — every read made the name again, so agy's updater downloaded the whole newer program after each,
  // as often as it may (the 12-03 probe))
  test("Google's own release that agy's updater put there stays and runs, checked against the release feed once as it stands — a feed gone stale read again first —, so the updater finds itself current", async () => {
    const vetted = stateOf(PROGRAM);
    await updaterPut(MINE);
    /** @type {string[]} */
    const said = [];
    const log = (/** @type {string} */ _level, /** @type {string} */ msg) => void said.push(msg);
    const reader = readerOf({ feed: feedOf(MINE_SHA), log });
    await reader.read({ upstream: "agy", command: PROGRAM, env: EXE });
    await reader.read({ upstream: "agy", command: PROGRAM, env: EXE });
    await readerOf({ feed: feedOf(MINE_SHA), log }).read({ upstream: "agy", command: PROGRAM, env: EXE });
    assert.deepEqual(runs().slice(-3).map((r) => [real(r.self), r.ino]), Array(3).fill([real(LINK), inoOf(MINE)]), "the release ran, by the name it was put at, each time");
    assert.equal(said.filter((m) => /is Google's own release: it stays$/.test(m)).length, 1, "checked once, a restart too reading its record");
    assert.deepEqual(readdirSync(dirname(LINK)).sort(), ["made.json", NAME].sort());
    rmSync(join(dirname(LINK), "made.json"));
    const stale = feedOf(NOT_IT, { stale: true, then: MINE_SHA });
    await readerOf({ feed: stale }).read({ upstream: "agy", command: PROGRAM, env: EXE });
    assert.equal(stale.refreshed, 1);
    assert.equal(runs().at(-1).ino, inoOf(MINE), "Google's release, as the feed read again names it");
    assert.equal(stateOf(PROGRAM), vetted, "the vetted program as it was");
  });

  // (fails before: yes — the wait on a feed read again left a read that failed unhandled, which ends Node's process)
  test("a feed gone stale that can't be read again: the vetted program runs", async () => {
    await updaterPut(MINE);
    const feed = feedOf(NOT_IT, { stale: true });
    feed.refresh = async () => {
      feed.refreshed++;
      throw new Error("the feed didn't answer");
    };
    assert.deepEqual(await readerOf({ feed }).read({ upstream: "agy", command: PROGRAM, env: EXE }), { signedIn: true, windows: READ });
    assert.equal(feed.refreshed, 1);
    assert.notEqual(runs().at(-1).ino, inoOf(MINE));
  });

  // (fails before: yes on Windows — the name couldn't be replaced while it was held, and each read failed until it was
  // let go; elsewhere a name held open is replaced as any is)
  test("where the name is held — what the updater put there still open —, the read runs from a folder of its own inside, and the name is made again once let go", async () => {
    await updaterPut(MINE);
    const held = openSync(LINK, "r");
    try {
      assert.deepEqual(await readerOf({ feed: feedOf(NOT_IT) }).read({ upstream: "agy", command: PROGRAM, env: EXE }), { signedIn: true, windows: READ });
    } finally {
      closeSync(held);
    }
    const ran = runs().at(-1);
    if (WIN) {
      assert.equal(dirname(dirname(ran.self)), dirname(LINK), `from a folder of its own inside: ${ran.self}`);
      assert.notEqual(ran.ino, inoOf(MINE), "the vetted program's copy, never the updater's");
    } else assert.equal(real(ran.self), real(LINK));
    await readerOf({ feed: feedOf(NOT_IT) }).read({ upstream: "agy", command: PROGRAM, env: EXE });
    assert.equal(real(runs().at(-1).self), real(LINK));
    assert.deepEqual(readdirSync(dirname(LINK)).sort(), MADE_ONLY, "the folder it ran from gone");
  });

  // (fails before: yes — each read made the program as it came: the second took away the one the first had half made,
  // which failed the first)
  for (const briefHold of WIN ? [false, true] : [false]) test("two reads at once make the program once, and both run it" + (briefHold ? " after a brief lock" : ""), async () => {
    await updaterPut(MINE);
    let made = 0;
    /** @type {() => void} */
    let letOn = () => {};
    const on = new Promise((resolve) => (letOn = () => resolve(undefined)));
    // A volume slow to finish a copy: the first read holds there while the second comes.
    const slow = async (/** @type {string} */ from, /** @type {string} */ to) => {
      made++;
      copyFileSync(from, to);
      await on;
      if (briefHold && made === 1) {
        const held = openSync(LINK, "r");
        setTimeout(() => closeSync(held), 40);
      }
    };
    const reader = readerOf({ copy: slow });
    const was = runs().length;
    const first = reader.read({ upstream: "agy", command: PROGRAM, env: EXE });
    await until(() => made > 0 || null, "the first read making the program");
    const second = reader.read({ upstream: "agy", command: PROGRAM, env: EXE });
    await new Promise((resolve) => setTimeout(resolve, 300));
    letOn();
    assert.deepEqual(await Promise.all([first, second]), [{ signedIn: true, windows: READ }, { signedIn: true, windows: READ }]);
    assert.equal(made, 1, "made once");
    assert.deepEqual(runs().slice(was).map((r) => real(r.self)), [real(LINK), real(LINK)]);
  });

  // (fails before: no — the program was started with no wait after its name was made, so no other read's work on the
  // folder could come between as the code stood; it holds that order now that the start is in the folder's turn: two
  // reads at once where the name is held each run from a folder of their own, the first's never taken away first)
  test("two reads at once where the name is held: each runs from a folder of its own, which the other never takes away before it runs", async () => {
    await updaterPut(MINE);
    const held = openSync(LINK, "r");
    const was = runs().length;
    try {
      const reader = readerOf();
      assert.deepEqual(await Promise.all([1, 2].map(() => reader.read({ upstream: "agy", command: PROGRAM, env: EXE }))), [{ signedIn: true, windows: READ }, { signedIn: true, windows: READ }]);
    } finally {
      closeSync(held);
    }
    assert.equal(runs().length, was + 2, "both ran");
  });

  // (fails before: yes on Windows — the name was a hard link of the program, so a write to it in place, as agy's
  // updater's may be once it has moved the name aside and a read has made it again meanwhile, wrote the program; the
  // copy and its record kept across a restart, elsewhere, held before too)
  test("the name a report runs by is a copy on every system: kept while it is the copy made, across a restart too, made again once written over in place; the program it copies untouched", async () => {
    const at = join(agent, "1.5.23", "usage", SCRIPT_NAME);
    const program = readFileSync(SCRIPTED, "utf8");
    await readerOf().read({ upstream: "agy", command: SCRIPTED });
    const ran = runs().at(-1);
    assert.deepEqual([real(ran.self), real(ran.cwd)], [real(at), real(dirname(at))], "the copy is what runs, in its folder");
    assert.equal(readFileSync(at, "utf8"), program);
    assert.equal(sameFile(at, SCRIPTED), false, "a copy, which shares no file with it");
    const made = inoOf(at);
    await readerOf().read({ upstream: "agy", command: SCRIPTED });
    assert.equal(inoOf(at), made, "kept across a restart, by its record beside it");
    writeFileSync(at, "written over in place");
    assert.equal(readFileSync(SCRIPTED, "utf8"), program, "the program it copies untouched");
    await readerOf().read({ upstream: "agy", command: SCRIPTED });
    assert.equal(readFileSync(at, "utf8"), program, "made again");
  });

  // (fails before: yes — the person's own agy ran as it is, so its updater replaced their program under its running ACP
  // session, their own pin of it (AGY_CLI_DISABLE_AUTO_UPDATE) notwithstanding)
  test("the person's own agy runs from a name of its own in a folder of Filament's, by its path or its name on the PATH, made again once its updater replaced it; their program is never touched", async () => {
    const own = join(dir, "agy", NAME);
    const theirs = stateOf(MINE);
    const reader = readerOf();
    await reader.read({ upstream: "agy", command: MINE, env: { ...EXE, STAND_IN_UPDATE: PROGRAM } });
    let ran = runs().at(-1);
    assert.deepEqual([real(ran.self), real(ran.cwd)], [real(own), real(dirname(own))]);
    assert.equal(inoOf(own), inoOf(PROGRAM), "the updater put its program in that name's place");
    assert.equal(stateOf(MINE), theirs, "theirs where it was, as it was");
    const onPath = WIN ? { PATH: dirname(MINE), APPDATA: join(root, "no-npm") } : { PATH: dirname(MINE) };
    await reader.read({ upstream: "agy", command: "agy", env: { ...EXE, ...onPath } });
    ran = runs().at(-1);
    assert.equal(real(ran.self), real(own));
    assert.notEqual(ran.ino, inoOf(PROGRAM), "made again from theirs");
    assert.equal(stateOf(MINE), theirs);
  });

  // (fails before: yes — there was no folder of Filament's for the person's own agy, nor one to let go of)
  test("a script or a shim runs as it is, in a folder of Filament's: the upstream's folder goes once it runs nothing from it, and one no longer configured goes too", async () => {
    const reader = readerOf();
    assert.ok(existsSync(join(dir, "agy")), "the person's own program's folder, from before");
    await reader.read({ upstream: "agy", command: MINE_SCRIPT });
    const ran = runs().at(-1);
    assert.deepEqual([real(ran.self), real(ran.cwd)], [real(MINE_SCRIPT), real(dir)]);
    assert.equal(existsSync(join(dir, "agy")), false);
    await reader.read({ upstream: "other", command: MINE, env: EXE });
    await reader.read({ upstream: "kept", command: MINE, env: EXE });
    assert.ok(existsSync(join(dir, "other", NAME)));
    await reader.retain([{ id: "kept" }]);
    assert.deepEqual(readdirSync(dir), ["kept"]);
  });

  // (fails before: yes on Windows — taking away the upstream's folder failed the read, in the system's own words, while
  // what agy started ran on from it; elsewhere a folder in use is taken away all the same)
  test("what agy starts outlives its report and is left to run; a folder of Filament's it holds stays for a later read, and fails none", async () => {
    const reader = readerOf();
    const own = join(dir, "updating");
    assert.deepEqual(await reader.read({ upstream: "updating", command: MINE, env: { ...EXE, STAND_IN_UPDATER: "1" } }), { signedIn: true, windows: READ });
    const ran = runs().at(-1);
    try {
      assert.equal(real(ran.cwd), real(own));
      assert.ok(alive(ran.grandchild), "what it started runs on, from the upstream's folder");
      assert.deepEqual(await reader.read({ upstream: "updating", command: MINE, env: EXE }), { signedIn: true, windows: READ }, "read again from that folder");
      assert.deepEqual(await reader.read({ upstream: "updating", command: MINE_SCRIPT }), { signedIn: true, windows: READ }, "its folder run from no more, and held");
      assert.deepEqual(await reader.read({ upstream: "updating", command: PROGRAM, env: EXE }), { signedIn: true, windows: READ }, "a program Filament installed: the same");
      await reader.retain([{ id: "kept" }]);
      if (WIN) assert.ok(existsSync(own), "held: it stays");
    } finally {
      if (alive(ran.grandchild)) process.kill(ran.grandchild);
    }
    await until(() => !alive(ran.grandchild) || null, "what agy started ended");
    await until(async () => {
      await reader.read({ upstream: "updating", command: MINE_SCRIPT });
      return !existsSync(own) || null;
    }, "the folder gone at a later read");
  });

  // (fails before: yes — the person's own agy ran from a copy alone, so one that loads files beside it failed every read)
  test("a program that can't start from a name of its own — it loads a file beside it — runs where it is, at once from then on; an exit of agy's own from its name runs nothing again", async () => {
    const bundled = join(root, "bundled", NAME);
    mkdirSync(dirname(bundled), { recursive: true });
    copyFileSync(node, bundled);
    writeFileSync(join(dirname(bundled), "resources.pak"), "");
    const env = { ...EXE, STAND_IN_BESIDE: "resources.pak" };
    /** @type {string[]} */
    const said = [];
    const reader = readerOf({ log: (_level, msg) => void said.push(msg) });
    const was = runs().length;
    assert.deepEqual(await reader.read({ upstream: "bundled", command: bundled, env }), { signedIn: true, windows: READ });
    assert.ok(existsSync(join(dir, "bundled", NAME)), "its name of its own was made, and tried");
    assert.deepEqual(runs().slice(was).map((r) => real(r.self)), [real(bundled)], "it got to be agy where it is alone");
    assert.equal(said.filter((m) => /doesn't start from a name of its own, and runs where it is/.test(m)).length, 1);
    assert.deepEqual(await reader.read({ upstream: "bundled", command: bundled, env }), { signedIn: true, windows: READ });
    assert.deepEqual(runs().slice(was).map((r) => real(r.self)), [real(bundled), real(bundled)], "where it is at once");
    await until(async () => {
      if (!existsSync(join(dir, "bundled"))) return true;
      await reader.read({ upstream: "bundled", command: bundled, env });
      return null;
    }, "its folder let go of at a read");
    const n = runs().length;
    await assert.rejects(readerOf().read({ upstream: "bundled", command: MINE, env: { ...EXE, STAND_IN_SAYS: "network" } }), /network unreachable$/);
    assert.equal(runs().length, n + 1, "run once, from its name");
  });

  // (fails before: yes — only the program a receipt named was found, by reading every receipt at each read: one an
  // update had settled before its upstreams moved to it, or one kept to Put back, ran as the person's own)
  test("the program Filament downloaded that a command names, by its path alone: any version's, its receipt's or not, with its version's folder; any other command is none", () => {
    const at = (/** @type {string[]} */ ...p) => join(agent, ...p);
    assert.deepEqual(installs.downloaded(PROGRAM), { program: PROGRAM, folder: at("1.5.22") });
    assert.deepEqual(installs.downloaded(at("1.5.30", "program", NAME)), { program: at("1.5.30", "program", NAME), folder: at("1.5.30") }, "an update's, settled before its upstreams moved");
    assert.deepEqual(installs.downloaded(at("1.5.15+1733000000000", "program", "bin", NAME)), { program: at("1.5.15+1733000000000", "program", "bin", NAME), folder: at("1.5.15+1733000000000") }, "one kept to Put back");
    if (WIN) assert.equal(installs.downloaded(at("1.5.22", "PROGRAM", NAME))?.folder, at("1.5.22"), "in any case on Windows");
    assert.equal(installs.downloaded(LINK), null, "its name of its own is no program of Filament's");
    assert.equal(installs.downloaded(at("install.json")), null);
    assert.equal(installs.downloaded("agy"), null, "the person's own, on the PATH");
    assert.equal(installs.downloaded(MINE), null);
  });
});

describe("a group's window spent stops its models alone", () => {
  const T0 = Date.UTC(2026, 11, 3, 12, 0, 0);
  const R = T0 + 3 * DAY;
  const spentGroup = { ...CLAUDE_GPT, usedPercent: 100, status: /** @type {const} */ ("rejected"), resetsAt: R };
  const id = agyIdentity({ tier: "Antigravity Starter Quota" });
  const SOURCE = "agy usage";
  const quota = Object.assign(new Error("Internal error"), { code: -32603, data: { details: "RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 2h10m40s." } });
  /** A window spent, free again at `at`. @param {import("../src/core/agent-limits.js").PlanWindow} w @param {number} at */
  const spentAt = (w, at) => ({ ...w, usedPercent: 100, status: /** @type {const} */ ("rejected"), resetsAt: at });

  test("the store: shown spent, and the account not — free of no reset, its other models still with room", () => {
    const s = createAgentAccounts({ now: () => T0, log: () => {} });
    s.report("agy", { source: SOURCE, identity: id, windows: [spentGroup, { ...GEMINI, resetsAt: R }] });
    const v = /** @type {any} */ (s.view("agy"));
    assert.deepEqual(v.windows.map((/** @type {any} */ w) => [w.id, w.state]), [["3p-weekly", "spent"], ["gemini-weekly", "ok"]]);
    assert.deepEqual([v.spent, v.freeAt], [false, null]);
    s.report("cl", { source: "x", identity: id, windows: [{ ...spentGroup, models: undefined }] });
    assert.equal(/** @type {any} */ (s.view("cl")).spent, true, "a window of every model spends the account");
  });

  // (fails before: yes — the review of x105: an Antigravity account whose every group was spent read as having room, so
  // Filament could pick it and its turn fail)
  test("every group spent, where they bound every model agy runs between them: the account has no room, free again as the first resets; a family unread leaves it room", () => {
    assert.equal(agyEveryModel([CLAUDE_GPT, GEMINI]), true);
    assert.equal(agyEveryModel([CLAUDE_GPT]), false, "Gemini's family unread");
    assert.equal(agyEveryModel([{ ...CLAUDE_GPT, models: ["claude-*"] }, GEMINI]), false, "GPT's family unread");
    const s = createAgentAccounts({ now: () => T0, log: () => {} });
    const geminiSpent = spentAt(GEMINI, T0 + 3_600_000);
    s.report("agy", { source: SOURCE, identity: id, windows: [spentGroup, geminiSpent], whole: true, everyModel: true });
    assert.deepEqual([/** @type {any} */ (s.view("agy")).spent, /** @type {any} */ (s.view("agy")).freeAt], [true, T0 + 3_600_000], "free as Gemini's group resets, before Claude's");
    s.report("agy", { source: SOURCE, windows: [spentGroup, { ...GEMINI, resetsAt: R }], whole: true, everyModel: true });
    assert.deepEqual([/** @type {any} */ (s.view("agy")).spent, /** @type {any} */ (s.view("agy")).freeAt], [false, null], "one group with room");
    const other = { ...id, kind: /** @type {const} */ ("api-key"), label: "Gemini API key" };
    s.report("agy", { source: "agy", identity: other, windows: [spentGroup, geminiSpent] });
    assert.equal(/** @type {any} */ (s.view("agy")).spent, false, "another account's reading says nothing of whether its groups bound every model");
    s.report("part", { source: SOURCE, identity: id, windows: [spentGroup], whole: true, everyModel: false });
    assert.equal(/** @type {any} */ (s.view("part")).spent, false, "a family unread may have room still");
  });

  // (fails before: yes — the review of 12-03: a group read as spent only where each of its windows was, so every
  // group's weekly limit spent with its 5-hour one untouched read as room, and Filament could pick the account and its
  // turn fail; and with all four spent the account read free as the first 5-hour limit reset, its weekly one spent for
  // days)
  test("a group is spent where either of its windows is, free as the last of them resets: every group's weekly limit spent leaves the account no room, free as the first group is", () => {
    const weeklies = [spentAt(GEMINI, T0 + 2 * DAY), { ...GEMINI_5H, resetsAt: T0 + 3_600_000 }, spentAt(CLAUDE_GPT, R), CLAUDE_GPT_5H];
    const s = createAgentAccounts({ now: () => T0, log: () => {} });
    s.report("agy", { source: SOURCE, identity: id, windows: weeklies, whole: true, everyModel: true });
    const v = /** @type {any} */ (s.view("agy"));
    assert.deepEqual([v.spent, v.freeAt], [true, T0 + 2 * DAY], "free as Gemini's weekly limit resets");
    assert.deepEqual(modelGroups(v.windows), [
      { models: ["gemini-*"], spent: true, freeAt: T0 + 2 * DAY },
      { models: ["claude-*", "gpt-*"], spent: true, freeAt: R },
    ]);
    assert.equal(limitOf({ agent: "antigravity-acp", upstream: "agy", account: v }, { several: false, now: T0 }).words, "every model group spent: one has room again in 2 days");
    s.report("agy", { source: SOURCE, windows: [spentAt(GEMINI, T0 + 2 * DAY), spentAt(GEMINI_5H, T0 + 3_600_000), spentAt(CLAUDE_GPT, R), spentAt(CLAUDE_GPT_5H, T0 + 7_200_000)], whole: true, everyModel: true });
    const all = /** @type {any} */ (s.view("agy"));
    assert.deepEqual([all.spent, all.freeAt], [true, T0 + 2 * DAY], "every window spent: free as Gemini's weekly limit resets, not as a 5-hour one does");
    const claudeOut = { spent: false, freeAt: null, windows: [{ state: "spent", models: CLAUDE_GPT.models, resetsAt: R }, { state: "spent", models: CLAUDE_GPT_5H.models, resetsAt: T0 + 3_600_000 }, { state: "ok", models: GEMINI.models, resetsAt: null }] };
    assert.deepEqual(agentCause(quota, claudeOut, "claude-sonnet-4-6"), { kind: "out", resets: R }, "a turn of the group: out until its last spent window resets");
    assert.deepEqual(modelGroups([{ models: ["a-*"], state: "spent", resetsAt: null }, { models: ["a-*"], state: "spent", resetsAt: R }, { state: "spent", resetsAt: R }]), [{ models: ["a-*"], spent: true, freeAt: null }], "one of no reset: when is not known; a window of every model is no group");
  });

  // (fails before: yes — a reading that named no window kept the windows read before: Google's, after agy's own report
  // found nobody signed in, or for an added account or an agy too old to report)
  test("a whole reading that names no window takes the windows kept with it, and whether they bound every model; any other reading without windows keeps them", () => {
    const s = createAgentAccounts({ now: () => T0, log: () => {} });
    s.report("agy", { source: SOURCE, identity: id, windows: [spentGroup, spentAt(GEMINI, R)], whole: true, everyModel: true });
    assert.equal(/** @type {any} */ (s.view("agy")).spent, true);
    s.report("agy", { source: "x", windows: [] });
    assert.equal(/** @type {any} */ (s.view("agy")).windows.length, 2, "a reading that isn't the plan's whole set");
    s.report("agy", { source: SOURCE, windows: [], whole: true, noWindows: NONE });
    const v = /** @type {any} */ (s.view("agy"));
    assert.deepEqual([v.windows, v.noWindows, v.spent, v.freeAt], [[], NONE, false, null]);
    s.report("agy", { source: SOURCE, windows: [spentGroup, spentAt(GEMINI, R)], whole: true });
    assert.equal(/** @type {any} */ (s.view("agy")).spent, false, "whether they bound every model went with them, until a reading says it again");
  });

  test("a failure: an out until the group resets for its models; agy's own word on when, for the others; a rate where it said none", () => {
    const account = { spent: false, freeAt: null, windows: [{ state: "spent", models: spentGroup.models, resetsAt: R }] };
    assert.deepEqual(agentCause(quota, account, "claude-sonnet-4-6"), { kind: "out", resets: R });
    const before = Date.now();
    const c = /** @type {any} */ (agentCause(quota, account, "gemini-3.8-flash-high"));
    assert.equal(c.kind, "out");
    assert.ok(c.resets >= before + 7_840_000 && c.resets <= Date.now() + 7_840_000, "in 2 h 10 min 40 s, as agy said");
    assert.deepEqual(agentCause(new Error("Rate limited"), account, "gemini-3.8-flash-high"), { kind: "rate", resets: null });
  });

  // (fails before: yes — the review of 12-03 (2): with every group spent, a failure read the account's time, the first
  // group's to be free, so a Gemini turn said Claude and GPT's 2 h where Gemini's weekly limit had 3 days to go)
  test("every group spent: a failure is out until its own group is free, the agent until the first is (`planStop`)", () => {
    const [geminiFree, othersFree] = [T0 + 3 * DAY, T0 + 2 * 3_600_000];
    const s = createAgentAccounts({ now: () => T0, log: () => {} });
    s.report("agy", { source: SOURCE, identity: id, windows: [spentAt(GEMINI, geminiFree), spentAt(CLAUDE_GPT_5H, othersFree)], whole: true, everyModel: true });
    const v = /** @type {any} */ (s.view("agy"));
    assert.deepEqual([v.spent, v.freeAt], [true, othersFree], "the agent: free as the first group is");
    assert.deepEqual(agentCause(quota, v, "gemini-3.8-flash-high"), { kind: "out", resets: geminiFree });
    assert.deepEqual(agentCause(quota, v, "claude-sonnet-4-6"), { kind: "out", resets: othersFree });
    assert.deepEqual(planStop(v, "antigravity/gemini-3.8-flash-high"), { whole: true, freeAt: geminiFree, models: ["gemini-*"] });
    assert.deepEqual(planStop(v, null), { whole: true, freeAt: othersFree, models: [] }, "no model said: the agent's");
    const part = { spent: false, freeAt: null, windows: [{ state: "spent", models: GEMINI.models, resetsAt: geminiFree }, { state: "ok", models: CLAUDE_GPT.models, resetsAt: null }] };
    assert.deepEqual(planStop(part, "gemini-3.8-flash-high"), { whole: false, freeAt: geminiFree, models: ["gemini-*"] });
    assert.equal(planStop(part, "claude-sonnet-4-6"), null, "its own group has room");
    assert.deepEqual(planStop({ spent: true, freeAt: R, windows: [{ state: "spent", resetsAt: R }] }, "claude-opus-4-6"), { whole: true, freeAt: R, models: [] }, "a plan of one allowance: the account's");
  });

  // (fails before: yes — the review of 12-03 (2): a group's allowance used up held nothing, so the route sent that
  // group's turns to the agent first until each failed)
  test("a group's models held: the route tries the agent last for them alone, until the group is free, a turn of one of them succeeds, or a fix", () => {
    const h = new HealthBoard();
    const at = Date.now();
    h.noteWall("agy", { kind: "out", said: "quota reached", resets: at + DAY, models: ["gemini-*"] }, at);
    assert.equal(h.wallOf("agy"), null, "the agent is not held whole");
    assert.equal(h.wallOf("agy", at, "antigravity/gemini-3.8-flash-high")?.until, at + DAY);
    assert.equal(h.wallOf("agy", at, "claude-sonnet-4-6"), null);
    /** The route's order for `model` at the agent, a provider its backup. @param {string} model */
    const order = (model) => h.order([{ upstream: "agy", upstreamModel: "{1}" }, { upstream: "zai", upstreamModel: "glm-5" }], { modelFor: (c) => (c.upstream === "agy" ? model : c.upstreamModel) }).ordered.map((c) => c.upstream);
    assert.deepEqual(order("gemini-3.8-flash-high"), ["zai", "agy"]);
    assert.deepEqual(order("claude-sonnet-4-6"), ["agy", "zai"]);
    assert.match(wallWords(h.heldApart("agy")[0], "agy", at), /^agy cannot serve gemini-\* now: this account's allowance is used up \("quota reached"\) — for 24 h more, /);
    assert.deepEqual(/** @type {any} */ (h.snapshot(at)).agy.apart.map((/** @type {any} */ w) => [w.models, w.leftMs]), [[["gemini-*"], DAY]], "the health table says it");
    h.recordSuccess("agy", { model: "claude-sonnet-4-6" });
    assert.equal(h.heldApart("agy").length, 1, "another group's turn says nothing of it");
    h.recordSuccess("agy", { model: "gemini-3.8-pro" });
    assert.deepEqual(h.heldApart("agy"), [], "one of its own served");
    h.noteWall("agy", { kind: "out", resets: at + 1000, models: ["gemini-*"] }, at);
    assert.deepEqual(h.heldApart("agy", at + 1000), [], "free again at its time");
    h.noteWall("agy", { kind: "out", resets: at + DAY, models: ["gemini-*"] }, at);
    h.liftApart("agy", ["gpt-*", "claude-*"]);
    assert.equal(h.heldApart("agy").length, 1, "another group's fix");
    h.liftApart("agy", ["gemini-*"]);
    assert.deepEqual(h.heldApart("agy"), []);
  });

  test("a turn's record: its plan stopped it where the spent window bounds its model", () => {
    const rec = (/** @type {string} */ model) => ({ id: "r1", ts: new Date(T0).toISOString(), totalMs: 1000, status: "error", upstream: "agy", upstreamModel: model, failure: { kind: "limit" }, acp: { account: accountRecord(id, [spentGroup, GEMINI], T0) } });
    assert.deepEqual(planLimit(rec("claude-opus-4-6"))?.windows, [{ id: "3p-weekly", label: "Weekly · Claude and GPT", resetsAt: R }]);
    assert.equal(planLimit(rec("gemini-3.8-flash-high")), null, "Gemini's turn: no plan's end");
  });

  // (fails before: yes — they said the quota was read from Google with Antigravity's own sign-in, an added account's too)
  test("the words Check now and an account with no window yet say for Antigravity: agy's own report, the main sign-in's alone", () => {
    const row = /** @type {any} */ ({ type: "acp", agent: "antigravity-acp", home: null });
    assert.equal(checkWords(row), "Ask Antigravity how much of its plan is left now: it reports it for this computer's main Google sign-in");
    assert.equal(notYetWords(row), "Antigravity reports its plan's quota after its turns: Check now reads it.");
    assert.equal(notYetWords({ ...row, home: "/work" }), ADDED);
  });
});

describe("Antigravity's plan through the app (the fake agy, its own report)", () => {
  const root = mkdtempSync(join(tmpdir(), "filament-agy-usage-app-"));
  const projDir = join(root, "project");
  const work = join(root, "work-account");
  const usageFile = join(root, "usage.json");
  /** What each upstream's program was run with, a line a start (FAKE_ACP_ARGV). */
  const argvOf = { agy: join(root, "agy.argv"), agywork: join(root, "agywork.argv"), agyold: join(root, "agyold.argv"), agykept: join(root, "agykept.argv"), agyinst: join(root, "agyinst.argv") };
  /** @type {any} */
  let shim;
  /** The fake agy as Filament installs agy: `<data dir>/agents/installed/antigravity-acp/1.5.22/program/…`. */
  let installed = "";
  /** How many reports an upstream's program ran. @param {keyof typeof argvOf} id */
  const reports = (id) => (existsSync(argvOf[id]) ? readFileSync(argvOf[id], "utf8").split("\n").filter((l) => l === JSON.stringify(USAGE_ARGS)).length : 0);
  /**
   * A report with its resets ahead of the clock, as a live one's are (a window past its reset reads as reset), but a
   * bucket's never touched, which stays the epoch's start. @param {any} report
   */
  const ahead = (report) => JSON.stringify(report).replace(/"reset_time":"(?!1970)[^"]+"/g, () => `"reset_time":"${new Date(Date.now() + 6 * DAY).toISOString().replace(/\.\d+Z$/, "Z")}"`);
  /** The fake as a program the catalogue knows by its name (`agy`): beside a shim of npm's kind on Windows. @param {string} name */
  const programNamed = (name) => {
    const dir = join(root, name);
    mkdirSync(dir);
    if (WIN) {
      copyFakeAcp(dir);
      writeFileSync(join(dir, `${name}.cmd`), `@"%~dp0\\node.exe" "%dp0%\\fake-acp-agent.mjs" %*\r\n`);
      return join(dir, `${name}.cmd`);
    }
    writeFileSync(join(dir, name), `#!/bin/sh\nexec "${node}" "${FAKE_ACP}" "$@"\n`);
    chmodSync(join(dir, name), 0o755);
    return join(dir, name);
  };
  /**
   * An account as Filament kept it while it read Antigravity's quota from Google: the sign-in's email, and a window of
   * Gemini's family by Google's own id. @param {number} at
   */
  const googleEra = (at) => ({
    identity: { kind: "account", label: "Google account", plan: "Google AI Plus", email: "someone@example.com", organization: null, detail: null, billing: "plan" },
    identityAt: at,
    identitySource: "Antigravity",
    windows: [{ id: "gemini-models", kind: "other", label: "Quota · Gemini", usedPercent: 40, resetsAt: at + 3 * DAY, windowMins: null, status: null, models: ["gemini-*"], at, source: "Antigravity", readings: [{ at, usedPercent: 40, resetsAt: at + 3 * DAY }] }],
    extra: null,
    credits: null,
    resetCredits: null,
    reached: null,
    noWindows: null,
    at,
    everyModel: false,
  });
  before(async () => {
    mkdirSync(projDir);
    mkdirSync(work);
    writeFileSync(usageFile, ahead(REPORT));
    const agy = programNamed("agy");
    /** @param {keyof typeof argvOf} id @param {Record<string, any>} [env] @param {Record<string, any>} [more] */
    const acp = (id, env = {}, more = {}) => ({ command: agy, args: [], env: { FAKE_ACP_AGY: "1", FAKE_ACP_AGY_STEER: "1", FAKE_ACP_AGY_USAGE: usageFile, FAKE_ACP_ARGV: argvOf[id], ...env }, cwdDefault: projDir, permissions: "allow-all", hints: false, ...more });
    // What agy 1.5.22 declared, kept before a profile named its report.
    const { usageCommand: _named, ...kept } = readProfile({ agentInfo: { name: "Antigravity ACP Server", version: "1.5.22" }, agentCapabilities: { _meta: { antigravity: { tier: true, systemPrompt: { append: true } } } } }, confirmedOf({ acp: { command: "agy" } }));
    shim = await startApp({
      configure: (cfg, { dataDir }) => {
        const agent = join(dataDir, "agents", "installed", "antigravity-acp");
        installed = join(agent, "1.5.22", "program", WIN ? "agy.cmd" : "agy");
        mkdirSync(dirname(installed), { recursive: true });
        if (WIN) {
          // npm's kind of shim, which names its script two folders up: its name of its own in `usage/` runs the same one.
          copyFakeAcp(agent);
          writeFileSync(installed, `@"%~dp0\\node.exe" "%dp0%\\..\\..\\fake-acp-agent.mjs" %*\r\n`);
        } else {
          writeFileSync(installed, `#!/bin/sh\nexec "${node}" "${FAKE_ACP}" "$@"\n`);
          chmodSync(installed, 0o755);
        }
        writeFileSync(join(agent, "install.json"), JSON.stringify({ id: "antigravity-acp", version: "1.5.22", way: "binary", package: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.22/agy.exe", command: installed, args: [], env: {}, at: 1 }));
        writeFileSync(join(dataDir, "agent-accounts.json"), JSON.stringify({ version: 1, accounts: { agywork: googleEra(Date.now()), agyold: googleEra(Date.now()) } }));
        writeFileSync(join(dataDir, "acp-profiles.json"), JSON.stringify({ version: 1, profiles: { agykept: { ...kept, at: Date.now() } } }));
        cfg.upstreams = [
          { id: "agy", name: "Antigravity", type: "acp", acp: acp("agy", { FAKE_ACP_AGY_VERSION: "1.5.22" }) },
          { id: "agywork", name: "Antigravity (Work)", type: "acp", acp: acp("agywork", { FAKE_ACP_AGY_VERSION: "1.5.22" }, { home: work, account: "Work" }) },
          { id: "agyold", name: "Antigravity (1.5.15)", type: "acp", acp: acp("agyold") },
          { id: "agykept", name: "Antigravity (kept)", type: "acp", acp: acp("agykept", { FAKE_ACP_AGY_VERSION: "1.5.22" }) },
          { id: "agyinst", name: "Antigravity (installed)", type: "acp", acp: acp("agyinst", { FAKE_ACP_AGY_VERSION: "1.5.22" }, { command: installed }) },
        ];
        cfg.routes = cfg.upstreams.map((/** @type {any} */ u) => ({ match: `${u.id}/*`, upstream: u.id, upstreamModel: "{1}", enabled: true }));
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
  });
  /** Check now on one upstream: the route's answer. @param {string} id @returns {Promise<any>} */
  const check = async (id) => (await shim.api(`/api/agent-accounts/${id}/check`, { method: "POST" })).json();
  /** An upstream's health as the Usage page reads it. @param {string} id @returns {Promise<any>} */
  const healthOf = async (id) => (await (await shim.api("/api/usage/upstreams?hours=1")).json()).health[id];
  /** @param {string} id @returns {Promise<any>} */
  const row = async (id) => (await (await shim.api("/api/agent-accounts")).json()).agents.find((/** @type {any} */ r) => r.upstream === id);

  // (fails before: yes — nobody signed in was a sign-in Filament found none of, read from agy's keyring)
  test("nobody signed in with Google, as agy's own report says: said, and no account claimed", async () => {
    writeFileSync(usageFile, "signed-out");
    try {
      const r = await check("agy");
      assert.deepEqual(r.checked, { read: false, said: NONE });
      assert.equal(r.agent.account?.identity ?? null, null);
      assert.equal(reports("agy"), 1);
    } finally {
      writeFileSync(usageFile, ahead(REPORT));
    }
  });

  // (fails before: yes — the plan's windows came from Google's private service, asked with agy's own sign-in)
  test("Check now reads the plan's windows from agy's own report, a bucket never touched without a reset; the same again says so", async () => {
    const r = await check("agy");
    assert.deepEqual(r.checked, { read: true, said: null });
    assert.deepEqual(r.agent.account.windows.map((/** @type {any} */ w) => [w.id, w.label, w.usedPercent, w.state, w.models, w.resetsAt === null]), [
      ["gemini-weekly", "Weekly · Gemini", 61.4, "ok", ["gemini-*"], false],
      ["gemini-5h", "5-hour · Gemini", 0, "ok", ["gemini-*"], false],
      ["3p-weekly", "Weekly · Claude and GPT", 0, "ok", ["claude-*", "gpt-*"], true],
      ["3p-5h", "5-hour · Claude and GPT", 0, "ok", ["claude-*", "gpt-*"], true],
    ]);
    assert.deepEqual([r.agent.account.identity.label, r.agent.account.identity.email], ["Google account", null]);
    assert.equal(reports("agy"), 2);
    assert.deepEqual((await check("agy")).checked, { read: true, said: "Checked just now: Antigravity's plan is as it was." });
  });

  // (fails before: yes — the review of 12-03: a report that found nobody signed in kept the windows read before, which
  // every surface showed in the place of its words)
  test("a report that finds nobody signed in takes the windows read before with it: the card says why in their place", async () => {
    writeFileSync(usageFile, "signed-out");
    try {
      const r = await check("agy");
      assert.deepEqual(r.checked, { read: false, said: NONE });
      assert.deepEqual([r.agent.account.windows, r.agent.account.noWindows], [[], NONE]);
    } finally {
      writeFileSync(usageFile, ahead(REPORT));
    }
    assert.equal((await check("agy")).agent.account.windows.length, 4, "read again once someone is");
  });

  // (fails before: yes — an added account's sign-in was read from the token file in its folder; and the windows Google's
  // answers gave it stayed, its card's words never shown (the review of 12-03))
  test("an added account gets no reading: the windows Google's answers gave it go, and its card says agy reports the main Google sign-in's alone", async () => {
    assert.equal((await row("agywork")).account.windows.length, 1, "Google's, as kept");
    const r = await check("agywork");
    assert.deepEqual(r.checked, { read: false, said: ADDED });
    assert.deepEqual([r.agent.account.windows, r.agent.account.noWindows], [[], ADDED]);
    assert.equal(reports("agywork"), 0, "agy was never asked");
  });

  // (fails before: yes — every agy 1.5 was read, through Google; an agy before 1.5.22 has no report of its own, and the
  // windows Google's answers gave it stayed)
  test("an agy before 1.5.22 is not asked: the windows Google's answers gave it go, and its card says Update brings its report", async () => {
    const r = await check("agyold");
    const older = "Antigravity 1.5.22 or later reports its plan's quota: Update on its card brings it.";
    assert.deepEqual(r.checked, { read: false, said: older });
    assert.deepEqual([r.agent.account.windows, r.agent.account.noWindows], [[], older]);
    assert.equal(reports("agyold"), 0);
  });

  // (fails before: yes — a profile kept before it named agy's report read as no report: Check now started agy over ACP to
  // learn what it kept already)
  test("a profile kept before it named agy's report is read from the version it kept: Check now reads the plan, agy started for nothing else", async () => {
    const r = await check("agykept");
    assert.deepEqual(r.checked, { read: true, said: null });
    assert.deepEqual(readFileSync(argvOf.agykept, "utf8").split("\n").filter(Boolean), [JSON.stringify(USAGE_ARGS)], "its report alone: no session over ACP");
  });

  // (fails before: no — the server wired it before too; it guards that wiring (the review of 12-03): without the server
  // handing the bridge its reader and its installs' lookup, Check now reads nothing, or runs Filament's program as it
  // is, for agy's updater to replace)
  test("an Antigravity Filament installed reports from a name of its own in its version's folder; the person's own, a script, runs as it is", async () => {
    const r = await check("agyinst");
    assert.deepEqual(r.checked, { read: true, said: null });
    assert.equal(reports("agyinst"), 1);
    const at = join(dirname(dirname(installed)), "usage", basename(installed));
    assert.ok(existsSync(at), "its name of its own, in its version's folder");
    assert.equal(readFileSync(at, "utf8"), readFileSync(installed, "utf8"));
    assert.equal(sameFile(at, installed), false, "a copy of it");
    const own = join(shim.dataDir, "agents", "usage");
    assert.equal(existsSync(join(own, "agyinst")), false);
    assert.equal(existsSync(join(own, "agy")), false, "the fake agy is a script: it runs as it is");
  });

  test("a session it opens names the plan's tier, and a turn's end reads the plan again once it is due", async () => {
    const bridge = shim.app.acp;
    const [every, retry] = [bridge.usageEveryMs, bridge.usageRetryMs];
    bridge.usageEveryMs = 0;
    bridge.usageRetryMs = 0;
    try {
      const was = reports("agy");
      const res = await shim.post("/v1/messages", { model: "agy/gemini-3.8-flash-high", max_tokens: 100, system: `Working directory: ${projDir}`, messages: [{ role: "user", content: "say hello" }] }, { "x-session-id": "agy-usage-1" });
      assert.equal(res.status, 200, await res.text());
      const plan = await until(async () => (await row("agy"))?.account?.identity?.plan || null, "the plan's tier");
      assert.equal(plan, "Google AI Plus", "as the fake agy names it");
      await until(async () => reports("agy") > was || null, "the plan read again");
      assert.equal((await row("agy")).account.identity.email, null, "nothing agy didn't say");
      assert.equal((await row("agy")).account.windows.length, 4);
    } finally {
      // Read again at their usual pace: a report under way would join the next Check now.
      bridge.usageEveryMs = every;
      bridge.usageRetryMs = retry;
    }
  });

  /**
   * A turn on `model` that fails as agy says its plan's quota is used up: as an error (`~agyquota`), or as its turn's one
   * reply (`~agyquotasaid`). @param {string} model @param {string} chat @param {string} [how]
   */
  const fail = async (model, chat, how = "~agyquota") => {
    const res = await shim.post("/v1/messages", { model, max_tokens: 100, system: `Working directory: ${projDir}`, messages: [{ role: "user", content: how }] }, { "x-session-id": chat });
    await res.text();
    assert.notEqual(res.status, 200);
  };

  // (fails before: yes — the owner's of 12-09: agy says its quota used up as its turn's one reply now, "⚠ Individual
  // quota reached. … Resets in 86h36m34s.", and the turn ended well: a sub-agent's report was that line, and its list's
  // next model was never tried; a chat's answer was it, and nothing held the agent)
  test("agy's notice of its quota said as its turn's one reply fails the turn as its error does: held until agy's own word", async () => {
    // An Antigravity no other turn here ran on: what holds it is this turn's alone.
    assert.equal((await healthOf("agykept"))?.wall ?? null, null);
    const before = Date.now();
    await fail("agykept/gemini-3.8-flash-high", "agy-usage-said", "~agyquotasaid");
    const h = await healthOf("agykept");
    // The whole agent where no group of its plan was read, else Gemini's models alone, as its error holds them.
    const held = h?.wall || h?.apart?.[0];
    assert.equal(held?.kind, "out");
    assert.ok(held.until >= before + 7_840_000 && held.until <= Date.now() + 7_840_000, `until agy's own word: ${held.until - before}`);
  });

  // (fails before: yes — the review of 12-03 (2): an allowance used up on a model its plan meters apart held nothing, so
  // a route kept sending that group's turns to agy until each failed)
  test("an allowance used up on a model its plan meters apart holds that group's models alone, as agy says; one with no group read yet holds the agent", async () => {
    const before = Date.now();
    await fail("agy/gemini-3.8-flash-high", "agy-usage-2");
    const held = await healthOf("agy");
    assert.equal(held?.wall ?? null, null, "Gemini's group is metered apart: the agent still serves the others'");
    assert.deepEqual(held?.apart?.map((/** @type {any} */ w) => [w.kind, w.models]), [["out", ["gemini-*"]]], "Gemini's models held");
    assert.ok(held.apart[0].until >= before + 7_840_000 && held.apart[0].until <= Date.now() + 7_840_000, `until agy's own word: ${held.apart[0].until - before}`);
    const at = Date.now();
    await fail("agywork/gemini-3.8-flash-high", "agy-usage-3");
    const wall = (await healthOf("agywork"))?.wall;
    assert.equal(wall?.kind, "out", "no group read: the whole agent is held");
    assert.ok(wall.until >= at + 7_840_000 && wall.until <= Date.now() + 7_840_000, `until agy's own word: ${wall.until - at}`);
  });

  // (fails before: yes — the review of x105: every group spent read as room, in the Library's row and the command line)
  test("Check now with every group spent: the account has no room, and is free again as the first group resets", async () => {
    writeFileSync(usageFile, ahead(SPENT));
    try {
      const r = await check("agy");
      assert.equal(r.checked.read, true);
      assert.deepEqual(r.agent.account.windows.map((/** @type {any} */ w) => [w.id, w.state]), [["gemini-weekly", "spent"], ["gemini-5h", "spent"], ["3p-weekly", "spent"], ["3p-5h", "spent"]]);
      assert.equal(r.agent.account.spent, true, "no model of it has room");
      assert.equal(r.agent.account.freeAt, Math.min(...r.agent.account.windows.map((/** @type {any} */ w) => w.resetsAt)));
    } finally {
      writeFileSync(usageFile, ahead(REPORT));
    }
  });

  // (fails before: yes — the review of 12-03 (2): with every group spent, a Gemini turn that failed held nothing, its
  // model metered apart, so the route kept sending agy turns until each failed; and its reset was the first group's)
  test("every group spent: a failed turn holds the whole agent until the first group is free, and its own group's models until theirs is", async () => {
    /** A time as agy's report gives it, to the second. @param {number} t */
    const sec = (t) => Math.floor(t / 1000) * 1000;
    const [geminiFree, othersFree] = [sec(Date.now() + 3 * DAY), sec(Date.now() + 2 * 3_600_000)];
    const report = JSON.parse(JSON.stringify(SPENT));
    const [gemini, others] = report.command.data.groups;
    for (const b of gemini.buckets) b.reset_time = new Date(geminiFree).toISOString().replace(/\.\d+Z$/, "Z");
    for (const b of others.buckets) b.reset_time = new Date(othersFree).toISOString().replace(/\.\d+Z$/, "Z");
    writeFileSync(usageFile, JSON.stringify(report));
    try {
      const r = await check("agy");
      assert.deepEqual([r.agent.account.spent, r.agent.account.freeAt], [true, othersFree], "free again as Claude and GPT's group is");
      await fail("agy/gemini-3.8-flash-high", "agy-usage-4");
      const h = await healthOf("agy");
      assert.deepEqual([h?.wall?.kind, h?.wall?.until], ["out", othersFree], "the whole agent, until the first group is free");
      assert.deepEqual(h?.apart?.map((/** @type {any} */ w) => [w.models, w.until]), [[["gemini-*"], geminiFree]], "Gemini's models until their own group is");
    } finally {
      writeFileSync(usageFile, ahead(REPORT));
    }
  });

  // (fails before: yes — the review of 12-03 (2): a report that named no window kept the windows read before, so an
  // account read spent stayed spent)
  test("a report that names no window — no group, or each bucket switched off — takes the windows read before with it, and says why", async () => {
    const none = JSON.parse(JSON.stringify(REPORT));
    none.command.data.groups = [];
    const off = JSON.parse(JSON.stringify(REPORT));
    for (const g of off.command.data.groups) for (const b of g.buckets) b.disabled = true;
    try {
      for (const report of [none, off]) {
        writeFileSync(usageFile, ahead(SPENT));
        assert.equal((await check("agy")).agent.account.spent, true);
        writeFileSync(usageFile, JSON.stringify(report));
        const r = await check("agy");
        assert.deepEqual(r.checked, { read: false, said: EMPTY });
        assert.deepEqual([r.agent.account.windows, r.agent.account.spent, r.agent.account.noWindows], [[], false, EMPTY]);
      }
    } finally {
      writeFileSync(usageFile, ahead(REPORT));
    }
  });
});

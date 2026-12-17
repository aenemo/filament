#!/usr/bin/env node
// @ts-check
// What adopting the marks of a coding agent's own compaction does to a data folder's chats (the lead's X12 A9 and I4):
// the marks written before Filament's copy followed a compaction that handed no summary over, which the first read of a
// chat on a build that follows them adopts once (sessions/agent-copy.js `adoptOwnMark`). For each chat that has one, it
// says what adoption decides, and why where it adopts nothing, and how large the chat's copy is before and after.
//
// Read-only: nothing in the data folder is written. A folder a Filament holds — one starting or running there — is
// refused. The archive and the agents' maps of the sessions they hold are copied to a scratch folder first and opened
// there, through Filament's own code: the archive, the agents' bridges, and the adoption itself.
//
//   node scripts/own-marks-probe.mjs --data-dir <dir> [--chats <id,id,...>] [--scratch <dir>] [--codex-home <dir>] [--keep]
//
// --chats: only these chats (every chat that has such a mark, else). --scratch: the folder the scratch copy is made in
// (FILAMENT_TEST_TMP, else the system's temporary folder). --codex-home: where Codex's records of its threads (its
// rollouts, which adoption reads) are read from — a copy of a CODEX_HOME —, else the CODEX_HOME each Codex upstream
// reads; they are only read. --keep: the scratch copy stays, its path said.
//
// The copy's size is the turns it starts with on and an estimate of their tokens as the archive keeps them (the head's
// text with them): one measure before and after, not the composer's figure, which shapes each turn by the chat's form.
// The block a pointer carries (files, plan, task graph) is not read: it comes from the project's folder as it is now.
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startLockHeld, readListening } from "../src/cli/listening.js";
import { removeTree } from "../src/files/remove-tree.js";
import { normalizeConfig } from "../src/services/config/store.js";
import { resolveDataDir } from "../src/services/config/paths.js";
import { loadKey } from "../src/services/config/secrets.js";
import { Archive } from "../src/services/memory/archive.js";
import { messageHash } from "../src/services/memory/brain.js";
import { AcpBridge } from "../src/adapters/agents/acp/bridge.js";
import { CodexBridge } from "../src/adapters/agents/codex/bridge.js";
import { CursorSdkBridge } from "../src/adapters/agents/cursor-sdk.js";
import { createAgentSelf } from "../src/app/agent-self.js";
import { adoptOwnMark, readThread } from "../src/app/sessions/agent-copy.js";
import { compactionBases, compactionHead, compactionsInForce, copyTurns, copyWindow, isPointer } from "../src/app/sessions/compaction.js";
import { movedSince } from "../src/app/sessions/move.js";
import { modelTurnsOf } from "../src/app/sessions/shapes.js";
import { marksSure, standsOn } from "../src/adapters/agents/compactions.js";
import { findUpstream } from "../src/core/routing.js";
import { estimateTokens } from "../src/core/tokens.js";

/** @param {string} message @returns {never} */
const fail = (message) => {
  console.error(message);
  process.exit(2);
};
/** @param {string} name */
const arg = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0) return null;
  const next = process.argv[at + 1];
  return next != null && !next.startsWith("--") ? next : true;
};
for (const needs of ["data-dir", "chats", "scratch", "codex-home"]) if (arg(needs) === true) fail(`--${needs} needs a value after it`);
/** Where Codex's records of its threads are read from, for every Codex upstream: the CODEX_HOME given, else each one's own. */
const codexHome = typeof arg("codex-home") === "string" ? resolve(String(arg("codex-home"))) : null;

const dataDir = resolve(resolveDataDir(typeof arg("data-dir") === "string" ? String(arg("data-dir")) : null));
if (!existsSync(join(dataDir, "config.json"))) fail(`no Filament at ${dataDir} (config.json is not there): pass --data-dir`);
if ((await startLockHeld(dataDir)) || readListening(dataDir))
  fail(`refusing: a Filament holds ${dataDir} (it starts or runs there). Run this on a copy no Filament runs on, or once it is quit.`);

const cfg = normalizeConfig(JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8")));
const memoryFolder = String(cfg.memory?.folder || "").trim() ? resolve(String(cfg.memory.folder)) : join(dataDir, "memory");
const archiveFile = join(memoryFolder, "archive.db");
if (!existsSync(archiveFile)) fail(`no archive at ${archiveFile}`);
/** @type {any} */
let manifest = {};
try {
  manifest = JSON.parse(readFileSync(join(memoryFolder, "memory.json"), "utf8"));
} catch {}
const encrypted = !!(manifest.encrypted ?? cfg.memory?.privacy?.encryptArchive !== false);
const key = loadKey(dataDir, { create: false });
if (encrypted && !key) fail(`the archive is encrypted and ${join(dataDir, "secret.key")} is not there`);

const scratchRoot = resolve(typeof arg("scratch") === "string" ? String(arg("scratch")) : process.env.FILAMENT_TEST_TMP || tmpdir());
const scratch = mkdtempSync(join(scratchRoot, "own-marks-"));
/** A file of the data folder copied into the scratch folder, where it is; the copy's path, or null. @param {string} from @param {string} name */
const copied = (from, name) => {
  if (!existsSync(from)) return null;
  copyFileSync(from, join(scratch, name));
  return join(scratch, name);
};
copied(archiveFile, "archive.db");
copied(`${archiveFile}-wal`, "archive.db-wal");
const states = {
  acp: copied(join(dataDir, "acp-sessions.json"), "acp-sessions.json"),
  sdk: copied(join(dataDir, "cursor-sdk-sessions.json"), "cursor-sdk-sessions.json"),
  codex: copied(join(dataDir, "codex-sessions.json"), "codex-sessions.json"),
};

const archive = new Archive({ file: join(scratch, "archive.db"), key: encrypted ? key : null, secretKey: key, index: cfg.memory?.privacy?.searchIndex !== false, blockKeyOf: messageHash });
const quiet = () => {};
const acp = new AcpBridge({ log: quiet, stateFile: states.acp });
const sdk = new CursorSdkBridge({ log: quiet, stateFile: states.sdk });
const codex = new CodexBridge({ log: quiet, stateFile: states.codex, upstreams: () => cfg.upstreams || [] });
for (const b of [acp, sdk, codex]) clearInterval(b.timer);
/** @param {any} u */
const destination = (u) => (u?.type === "codex" ? { agent: codex } : u?.type === "cursor-sdk" ? { agent: sdk } : u?.type === "acp" ? { agent: acp } : null);
const agentSelf = createAgentSelf({ config: { get: () => cfg }, destination: /** @type {any} */ (destination) });

/** The chat's folder, as its turns name it to the agents (sessions/service.js `cwdOf`). @param {any} chain */
const cwdOf = (chain) => {
  if (chain.meta?.tree?.worktree) return String(chain.meta.tree.worktree);
  if (typeof chain.meta?.cwd === "string" && chain.meta.cwd) return chain.meta.cwd;
  return String((chain.project_id ? archive.getProject(chain.project_id) : null)?.cwd || "");
};

/**
 * The copy as it stands: its head, the turn it starts with, how many turns, and their tokens as archived. @param {string} id
 */
function copyOf(id) {
  const turns = modelTurnsOf(archive.turnBodies(id), Date.now());
  const rows = compactionsInForce(archive, id);
  const { head, fromN, inWindow } = copyWindow(turns, rows);
  const held = copyTurns(inWindow, rows);
  let tokens = head?.text ? estimateTokens(String(head.text)) : 0;
  for (const t of held) for (const m of [t.user, ...(t.work || []), t.final]) if (m) tokens += estimateTokens(JSON.stringify(m));
  const kind = !head ? "none" : isPointer(head) ? `pointer by ${head.detail?.by || "the agent"}` : head.method === "own" ? `summary by ${head.detail?.by || "the agent"}` : `summary (${head.method || head.kind})`;
  return { head: kind, from: fromN, turns: held.length, tokens };
}

const wanted = typeof arg("chats") === "string" ? String(arg("chats")).split(",").map((s) => s.trim()).filter(Boolean) : null;
/** @type {string[]} */
const ids = wanted || archive.db.prepare("SELECT DISTINCT chain_id AS id FROM turns WHERE json_valid(meta_json) AND json_extract(meta_json, '$.ownCompaction') IS NOT NULL").all().map((/** @type {any} */ r) => String(r.id));
const tally = { chats: 0, adopted: 0, left: 0, none: 0, decidedBefore: 0, waiting: 0, unread: 0 };
for (const id of ids) {
  const chain = archive.getChain(id);
  if (!chain) {
    console.log(`${id}: no such chat`);
    continue;
  }
  tally.chats++;
  const all = archive.turnBodies(id);
  const marks = all.filter((t) => t.meta?.ownCompaction).length;
  if (chain.meta?.ownMarkUpgrade != null) {
    tally.decidedBefore++;
    console.log(`${id}: decided before — ${JSON.stringify(chain.meta.ownMarkUpgrade)}`);
    continue;
  }
  const before = copyOf(id);
  const rows = compactionsInForce(archive, id);
  const { base, rows: on } = compactionBases(rows, modelTurnsOf(all, Date.now()));
  /** @param {string} upstream */
  const ref = (upstream) => ({ upstream, chainId: id, cwd: cwdOf(chain), base: standsOn(base, on, upstream) });
  // The agent's record of the session is read as Filament reads it, first asked for, then given.
  /** @type {Parameters<typeof readThread>} */
  let asked = [null, { from: 0, to: 0, before: [], turn: null, after: [] }];
  /** @type {Awaited<ReturnType<typeof readThread>> | null} */
  let record = null;
  const decide = () =>
    adoptOwnMark({
      archive, chainId: id, turns: all, compactions: rows, bootAt: Date.now(),
      sure: (upstream) => marksSure(findUpstream(cfg, upstream)),
      moved: (n) => movedSince(chain.meta, n) != null,
      holds: (upstream) => agentSelf.holds(ref(upstream)),
      thread: (upstream, ask) => {
        const at = agentSelf.record(ref(upstream));
        asked = [at && codexHome ? { ...at, folder: join(codexHome, "sessions") } : at, ask];
        return record;
      },
    });
  let decided = decide();
  if (decided && "reads" in decided) {
    record = await readThread(...asked);
    decided = decide();
  }
  const adopted = !!decided && "adopted" in decided && decided.adopted;
  const after = adopted ? copyOf(id) : before;
  if (!decided) tally.none++;
  else if ("wait" in decided) tally.waiting++;
  else if ("unread" in decided) tally.unread++;
  else if (adopted) tally.adopted++;
  else tally.left++;
  const figures = (/** @type {ReturnType<typeof copyOf>} */ c) => `head ${c.head}, from turn ${c.from}, ${c.turns} turns, ≈${c.tokens.toLocaleString("en-US")} tokens`;
  const words = !decided
    ? "no mark written before the copy followed one"
    : "wait" in decided
      ? `nothing yet, turn ${decided.turn}: the turn with id ${decided.wait} has not ended`
      : "unread" in decided
        ? `nothing yet, turn ${decided.turn}: ${decided.unread}`
        : "why" in decided
          ? `left, turn ${decided.turn}: ${decided.why}`
          : `adopted turn ${decided.turn}`;
  console.log(`${id}: ${marks} mark${marks === 1 ? "" : "s"} of the agent's own compaction`);
  console.log(`  decided: ${words}`);
  console.log(`  before:  ${figures(before)}`);
  if (after !== before) console.log(`  after:   ${figures(after)}`);
}
console.log(`\n${tally.chats} chat${tally.chats === 1 ? "" : "s"}: ${tally.adopted} adopted, ${tally.left} left as they were, ${tally.none} with no such mark, ${tally.decidedBefore} decided before${tally.waiting ? `, ${tally.waiting} waiting for a turn to end` : ""}${tally.unread ? `, ${tally.unread} whose agent's record could not be read` : ""}`);

archive.close();
if (arg("keep")) console.log(`scratch copy kept at ${scratch}`);
else await removeTree(scratch, { within: scratchRoot });
